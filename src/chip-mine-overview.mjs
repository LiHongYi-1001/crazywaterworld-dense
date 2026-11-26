import { clock, dayOf, natural, positive, read, table } from './activity-actions.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { mineOpeningReason, readOwnMineSlots } from './world-extras.mjs';
import { worldGuildNames } from './world-guild-names.mjs';
import { minePositions, mineSlotReservations, sailingToMine } from './chip-mine-slots.mjs';

const exactPower = value => value === 0 || value === '0' ? '0' : exactAutomationId(value);
const validPair = (used, max) => natural(used) && natural(max);
const knownQuantity = value => natural(value) ? value : null;

function rewardStatus(value, time) {
  if (!validPair(value?.myRewardTimes, value?.maxRewardTimes) || !positive(value?.rewardResetTime) || value.rewardResetTime <= time) return null;
  return { used:value.myRewardTimes, max:value.maxRewardTimes, resetAt:value.rewardResetTime };
}

export async function readChipMineOverview(client, config, player, current = () => true, ledger) {
  const started = clock(client);
  const view = { checkedAt:started, reason:mineOpeningReason(config, player, started), notes:[], reward:null, fights:null, fleets:[], mines:[], dispatches:[] };
  if (view.reason) return view;
  const check = () => { if (!current() || !client.connected) throw Error('账号或区服已变化，请刷新硅矿概览'); };
  const get = async (name, body) => {
    check();
    const result = await read(client, name, body);
    check();
    return result;
  };
  const readSection = async (name, label) => {
    try { return await get(name); }
    catch { check(); view.notes.push(label + '未同步'); return null; }
  };
  const [list, shared, own, guilds] = await Promise.all([
    readSection('ChipMineList', '矿区列表'), readSection('ChipMineReward', '奖励周期'),
    readSection('MyFleets', '舰队状态'), readSection('AllGuildAbstraction', '联盟名称'),
  ]);
  const cityCfg = table(config, (player.scenarioId || 1) + '_CityCfg');
  const resolveGuildName = worldGuildNames(cityCfg, guilds?.guilds);
  const ownGuildId = exactAutomationId(player.guildId);
  const ownGuildIdx = ownGuildId ? Number(BigInt(ownGuildId) % 1000n) : 0;
  const types = new Map(table(config, 'ChipMineCfg').map(row => [row.qualityIndex, row.name]));
  const mineList = (Array.isArray(list?.chipMines) ? list.chipMines : []).filter(mine => positive(mine?.gridId));
  let reward = rewardStatus(shared?.rewardInfo, started), changedCycle = false, fights = null;
  let partial = Array.isArray(list?.chipMines) && mineList.length !== list.chipMines.length;
  const counts = new Map();
  for (const mine of mineList) counts.set(mine.gridId, (counts.get(mine.gridId) ?? 0) + 1);
  const ownSlots = new Map(), ambiguousFleets = new Set();
  for (const raw of mineList.sort((a,b) => a.color - b.color || a.gridId - b.gridId)) {
    if (counts.get(raw.gridId) !== 1 || !types.has(raw.color)) { partial = true; continue; }
    const mine = { id:raw.gridId, quality:raw.color, name:types.get(raw.color), capacity:null, occupied:null, slots:[] };
    view.mines.push(mine);
    // ChipMineResponse 不带矿区编号，逐矿串行读取。
    try {
      const detail = await get('ChipMine', { gridId:raw.gridId });
      const personal = raw.color === 3;
      const positions = Array.isArray(detail?.occupiedPositions) ? minePositions(detail.occupiedPositions, personal) : null;
      const capacity = personal ? 3 : detail?.positionNum;
      if (!positions || !positive(capacity) || capacity > 100 || detail.occupiedNum !== positions.length || positions.length > capacity
        || new Set(positions.map(slot => slot.index)).size !== positions.length
        || positions.some(slot => !natural(slot.index) || raw.color !== 3 && slot.index >= capacity)) throw Error('矿位未同步');
      const foundOwn = readOwnMineSlots(positions, player);
      mine.slotsConfirmed = true;
      mine.slots = positions.map(slot => {
        const row = slot.player, self = !!row.fleetId && foundOwn.get(row.fleetId) === slot;
        const index = slot.index;
        const guild = resolveGuildName(row.guildIdx);
        const position = { index, name:row.nickname || '名称未同步', power:exactPower(row.power), fleetId:self ? row.fleetId : null,
          guild:row.guildIdx === 0 ? '无联盟' : guild.name || (positive(row.guildIdx) ? '阵营 ' + row.guildIdx : '联盟未同步'),
          defaultGuildName:guild.defaultName, times:knownQuantity(row.rewardTimes),
          relation:self ? 'self' : ownGuildIdx > 0 && row.guildIdx === ownGuildIdx ? 'ally' : 'other' };
        if (self) {
          if (ownSlots.has(row.fleetId)) ambiguousFleets.add(row.fleetId);
          ownSlots.set(row.fleetId, { mine, position });
        }
        return position;
      });
      mine.capacity = capacity;
      mine.occupied = positions.length;
      const reported = rewardStatus(detail.rewardInfo, started);
      if (reported) {
        if (reward && reported.resetAt !== reward.resetAt) changedCycle = true;
        else reward = { ...reported, used:Math.max(reward?.used ?? 0, reported.used), max:Math.min(reward?.max ?? reported.max, reported.max) };
      }
      if (validPair(detail.fightTimes, detail.maxFightTimes)) {
        fights = { used:Math.max(fights?.used ?? 0, detail.fightTimes), max:Math.min(fights?.max ?? detail.maxFightTimes, detail.maxFightTimes) };
      } else partial = true;
    } catch { check(); mine.reason = '矿位未同步'; partial = true; }
  }
  check();
  view.checkedAt = clock(client);
  if (reward && !changedCycle && reward.resetAt > view.checkedAt) view.reward = reward;
  else if (!view.notes.includes('奖励周期未同步')) view.notes.push('奖励周期待同步');
  if (!partial && dayOf(started) === dayOf(view.checkedAt)) view.fights = fights;
  if (partial) view.notes.push('部分矿区或次数未同步');
  if (!view.mines.length) view.reason = Array.isArray(list?.chipMines) && !list.chipMines.length ? '当前没有已开放的硅矿' : '矿区列表待同步';

  for (const fleet of Array.isArray(own?.fleets) ? own.fleets : []) {
    if (typeof fleet?.buildingId !== 'string' || !/^[1-9]\d*远征船$/.test(fleet.buildingId)) continue;
    const mineSlot = ambiguousFleets.has(fleet.buildingId) ? null : ownSlots.get(fleet.buildingId);
    const target = view.mines.find(mine => sailingToMine(fleet, mine.id));
    const mining = fleet.state === 5 && positive(fleet.chipWar?.rewardTs);
    const slot = mining && mineSlot?.mine.id === fleet.curGridIdx ? mineSlot : null;
    const status = mining ? '采矿中' : { 1:fleet.curGridIdx ? '驻守中' : '空闲', 2:target ? '前往硅矿' : '行军中', 3:'战斗中', 4:'维修中', 5:'排队中' }[fleet.state] || '状态待同步';
    const timer = mining ? ['下次采集',fleet.chipWar.rewardTs]
      : fleet.state === 2 ? ['抵达',fleet.moveEndTs] : fleet.state === 4 ? ['维修结束',fleet.repairing?.endTs] : null;
    view.fleets.push({ id:fleet.buildingId, status, mine:slot?.mine.name || (fleet.state === 2 ? target?.name : null), mineId:slot?.mine.id ?? null,
      slot:slot ? slot.position.index + 1 : null, times:slot?.position.times ?? null, power:exactPower(fleet.power),
      durability:knownQuantity(fleet.durability), maxDurability:knownQuantity(fleet.maxDura),
      timer:positive(timer?.[1]) ? { label:timer[0], at:timer[1] } : null });
  }
  // 行军状态只确认矿区，具体矿位由本角色的派遣记录关联。
  const world = exactAutomationId(player.worldId), actor = exactAutomationId(player.playerId);
  const dispatches = new Map(), fleets = Array.isArray(own?.fleets) ? own.fleets : [];
  const reserved = mineSlotReservations(ledger?.keyRecords(), {
    world, playerId:actor, fleets, observedFleets:new Set([...ownSlots.keys()].filter(id => !ambiguousFleets.has(id))),
  });
  for (const { grid, index, fleetId, kind, pending } of reserved) {
    if (!view.mines.some(row => row.id === grid && row.slotsConfirmed && index < row.capacity)) continue;
    const key = grid + ':' + index;
    dispatches.set(key, dispatches.has(key) ? { grid, index, fleetId:null, status:'待确认' }
      : { grid, index, fleetId, status:pending ? '待确认' : kind === 'chipMineCombat' ? '抢占中' : '已派遣' });
  }
  view.dispatches = [...dispatches.values()];
  return view;
}
