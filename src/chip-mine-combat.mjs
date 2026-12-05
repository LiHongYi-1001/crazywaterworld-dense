import {rewardData} from './missing-rewards.mjs';
import {read,clock,dayOf,natural,positive,digest,waiting} from './activity-actions.mjs';import {exactAutomationId,automationWireId} from './automation-policy.mjs';import {worldTimeWindow,powerRatioAllows,mergeDispatchReason} from './world-strategy.mjs';import {fleetAtHome, recordsInWorld} from './fleet-settlement.mjs';
import { dispatchReservationReason, fleetRecordReason, readFleetPlanRecords } from './fleet-availability.mjs';
import { pendingPetrol } from './dispatch-preview.mjs';
import { mineRoleName } from './automation-settings.mjs';
import { mineObservedFleets, mineSlotReservations, sailingToMine } from './chip-mine-slots.mjs';
import { inDailyWindows, nextDailyWindowChange } from './daily-time-windows.mjs';
import { limitOrUnlimited } from './configured-limits.mjs';
export { mineRoleName };
const watches = new WeakMap();
export function watchMineCombat(client) {
  if (!watches.has(client)) {
    const listeners = new Set();
    const state = { revision: 0, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
    client.on?.('message', message => {
      if (!['SCFleet','SCMyFleetUpdate','SCMyFleetPower','SCChipMine','SCChipMineRewardInfo','SCNewCampaignReport'].includes(message?.name)) return;
      state.revision++;
      for (const listener of listeners) listener(message);
    });
    watches.set(client, state);
  }
  return watches.get(client);
}
export function mineMiningWindow(p, time) {
  if (!p?.checkWindowEnabled) return { open:true, nextAt:null };
  const windows = p.checkWindows ?? [];
  return { open:windows.length > 0 && inDailyWindows(windows, time), nextAt:nextDailyWindowChange(windows,time) };
}
export function mineChaseWindow(client,p){return p.chase&&mineMiningWindow(p,clock(client)).open&&worldTimeWindow(clock(client),{windowEnabled:p.chaseWindowEnabled,startMinute:p.chaseStartMinute,endMinute:p.chaseEndMinute}).open;}

export function mineOccupyWindow(p,time) {
  if(!p.occupy)return {open:false,nextAt:null};
  const startMinute=p.occupyStartMinute??1260,endMinute=p.occupyEndMinute??1200;
  const hhmm=minute=>String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');
  const windows=p.occupyWindows?.length?p.occupyWindows:[hhmm(startMinute)+'-'+hhmm(endMinute)];
  return {open:inDailyWindows(windows,time),nextAt:nextDailyWindowChange(windows,time)};
}

export function mineMatchesFleet(mine, preferences, buildingId) {
  if (![3, 4, 5].includes(mine.color) || mine.color < preferences.minQuality) return false;
  const quality = preferences.fleetMineQuality?.[buildingId] ?? 'inherit';
  if (quality === 'inherit') return preferences.gridIds.includes(String(mine.gridId));
  const level = String(mine.color);
  return Array.isArray(quality) ? quality.includes(level) : quality === level;
}

export function mineCombatMode(client, preferences, id) {
  const mode = preferences.fleetModes?.[id] ?? 'inherit';
  if ((mode === 'inherit' || mode === 'chase') && mineChaseWindow(client, preferences)) return 'chase';
  if ((mode === 'inherit' || mode === 'occupy') && mineOccupyWindow(preferences,clock(client)).open) return 'occupy';
  return null;
}

export function mineReturns(records, world, playerId) {
  return Object.entries(records).filter(([, r]) => !r.expired && r.details?.kind === 'chipMineRecall'
    && r.details.world === world && r.details.player === playerId && r.details.active === true);
}

function remainingMineBudget(state, p, ledger) {
  const held = new Map(mineReturns(ledger.keyRecords({kinds:['chipMineRecall']}), state.world, state.actor[1])
    .filter(([, row]) => row.details.intent)
    .map(([key, row]) => [key, Math.max(row.details.intent.cost, state.cost)]));
  const heldFuel = [...held.values()].reduce((sum, cost) => sum + cost, 0);
  const used = ledger.snapshot({includeFactoryTasks:false}).counters;
  const gameAttacks = positive(state.maxFightTimes) && natural(state.fightTimes) ? state.maxFightTimes - state.fightTimes : 0;
  return {
    dispatches:limitOrUnlimited(p.dailyDispatchLimit) - (used.chipMineDispatches ?? 0) - held.size,
    petrol:Math.min(limitOrUnlimited(p.dailyPetrolLimit) - (used.chipMinePetrol ?? 0), state.fuel - pendingPetrol(ledger) - p.petrolReserve) - heldFuel,
    attacks:Math.min(limitOrUnlimited(p.dailyAttackLimit) - (used.chipMineAttacks ?? 0), gameAttacks) - held.size,
    held,
  };
}

function mineBudgetLimit(budget, cost, attack, returnKey) {
  const reused = Number(budget.held.has(returnKey));
  if (!(budget.dispatches + reused >= 1)) return '剩余派遣次数不足';
  if (!(budget.petrol + (budget.held.get(returnKey) ?? 0) >= cost)) return '剩余可用汽油不足';
  if (attack && !(budget.attacks + reused >= 1)) return '剩余矿战次数不足';
  return '';
}

export function mineBudgetAllows(state, p, ledger, { attack = false, returnKey } = {}) {
  if (!state.reward || state.reward.myRewardTimes >= state.reward.maxRewardTimes) return false;
  return !mineBudgetLimit(remainingMineBudget(state, p, ledger), state.cost, attack, returnKey);
}

export function capMinePreview(state, p, ledger) {
  if (state.actions.length < 2) return state;
  const budget = remainingMineBudget(state, p, ledger), actions = [], limits = new Set();
  const plannedFleets = new Set(), plannedSlots = new Set();
  for (const action of state.actions) {
    const slots = [action, action.intent].filter(row => positive(row?.grid) && natural(row.index))
      .map(row => mineSlotKey(row.grid, row.index));
    if (plannedFleets.has(action.buildingId) || slots.some(slot => plannedSlots.has(slot))) continue;
    const attack = action.kind === 'chipMineCombat' || Boolean(action.intent);
    if (action.kind === 'chipMine' || attack) {
      const reason = mineBudgetLimit(budget, state.cost, attack, action.returnKey);
      if (reason) { limits.add('本次预览'+reason); continue; }
      // 已预留的返航额度在对应派遣进入预览时转为本次计划用量。
      const reused = Number(budget.held.has(action.returnKey));
      budget.dispatches += reused - 1;
      budget.petrol += (budget.held.get(action.returnKey) ?? 0) - state.cost;
      if (attack) budget.attacks += reused - 1;
      budget.held.delete(action.returnKey);
    }
    if (action.buildingId) plannedFleets.add(action.buildingId);
    for (const slot of slots) plannedSlots.add(slot);
    actions.push(action);
  }
  return { ...state, actions, notes:[...limits,...state.notes] };
}

const sameMineTarget = (intent, target) => intent.grid === target.grid && intent.index === target.index &&
  intent.targetPlayerId === target.targetPlayerId;
const mineSlotKey = (grid, index) => grid + ':' + index;

function minePowerSkipText(skip, threshold) {
  const { fleet, grid, index, opponentPower, ratio, count } = skip;
  const formatPower = power => positive(power) ? power.toLocaleString('zh-CN') : '待核对';
  const actual = ratio == null ? '待核对' : ratio.toLocaleString('zh-CN', {
    style: 'percent', maximumFractionDigits: 2, roundingMode: 'floor',
  });
  return `${fleet.buildingId} 抢占跳过 · 矿区 ${grid} 槽位 ${index} · ${ratio == null ? '战力待核对' : '战力不足'}` +
    ` · 舰队战力 ${formatPower(fleet.power)} · 对方战力 ${formatPower(opponentPower)} · 实际比例 ${actual} · 设定门槛 ${threshold}%` +
    (count > 1 ? ` · 共 ${count} 个矿位未通过战力核对` : '');
}

export function finishMineReturn(ledger, key) {
  const record = ledger.keyRecord(key);
  if (record?.details?.active) ledger.resolveKey(key, true, { ...record.details, active: false });
}

function mineGuildIndex(value) {
  const id = exactAutomationId(value);
  if (id) return Number(BigInt(id) % 1000n);
  return value === 0 || value === '0' || (value?.low === 0 && value?.high === 0) ? 0 : null;
}

function mineSkinKey(value = 0) {
  // 两份协议的 skinId 都是 int32，省略时默认 0。
  if (natural(value)) return String(value);
  return typeof value === 'string' ? value || '0' : null;
}

const mineSlotSignature = player => digest([mineRoleName(player.nickname), player.power, player.guildIdx, mineSkinKey(player.skinId)]);

function mineNameKey(player) {
  const name = mineRoleName(player?.nickname);
  return name && natural(player.guildIdx) && player.guildIdx < 1000 ? digest([name, player.guildIdx]) : null;
}

function mineBattleKey(player) {
  const name = mineRoleName(player?.nickname), { image, frame = 0 } = player?.avatar ?? {};
  return name && natural(image) && natural(frame) ? digest([name, image, frame]) : null;
}

export function mineOccupantIdentity(mine, position, fleets) {
  const player = position.player, name = mineRoleName(player?.nickname);
  const skin = mineSkinKey(player?.skinId);
  if (!name || !natural(player.power) || !natural(player.guildIdx) || player.guildIdx > 999 || skin === null) return null;
  const expected = mineSlotSignature(player);
  if (mine.occupiedPositions.filter(row => row.player && mineSlotSignature(row.player) === expected).length !== 1) return null;
  const possible = fleets.filter(f => f.curGridIdx === mine.gridId && [1, 3, 5].includes(f.state) &&
    positive(f.chipWar?.rewardTs) && mineRoleName(f.owner?.nickname) === name && f.power === player.power &&
    mineSkinKey(f.skinId) === skin);
  if (possible.some(f => mineGuildIndex(f.owner?.guildId) === null)) return null;
  const matches = possible.filter(f => mineGuildIndex(f.owner.guildId) === player.guildIdx);
  const ids = new Set(matches.map(f => exactAutomationId(f.owner?.playerId)));
  if (ids.size !== 1 || ids.has(null)) return null;
  return { playerId: [...ids][0], signature: expected, source: 'WorldFleet.owner.playerId 与同矿唯一公开快照关联' };
}

function mineProfileKey(player) {
  const name = mineRoleName(player?.nickname), { image, frame } = player?.avatar ?? {};
  return name && natural(player.guildIdx) && player.guildIdx < 1000 && natural(image) && natural(frame)
    ? digest([name, player.guildIdx, image, frame]) : null;
}

function mineIdentityReader(client, player, state) {
  const epoch = client.connectionEpoch;
  const current = () => client.connected && client.connectionEpoch === epoch && exactAutomationId(player.worldId) === state.world
    && exactAutomationId(player.playerId) === state.actor[1];
  return async (name, args) => {
    if (!current()) throw Error('角色连接已变化');
    const request = () => client.request(name + 'Request', args, name + 'Response', 4000, { beforeSend:current });
    const value = rewardData(await (client.interleaveRead ? client.interleaveRead(request, { whileCurrent:current }) : request()));
    if (!current()) throw Error('角色连接已变化');
    return value;
  };
}

function mineOnSiteIds(mine, occupant, fleets) {
  const name = mineRoleName(occupant.nickname);
  const onSite = fleets.filter(fleet => fleet.curGridIdx === mine.gridId && [1,3,5].includes(fleet.state)
    && mineRoleName(fleet.owner?.nickname) === name);
  const ids = new Set(onSite.map(fleet => exactAutomationId(fleet.owner?.playerId)));
  if (ids.size > 1 || ids.has(null) || onSite.some(fleet =>
    mineGuildIndex(fleet.owner.guildId) !== occupant.guildIdx || fleet.power !== occupant.power ||
    mineSkinKey(fleet.skinId) !== mineSkinKey(occupant.skinId))) return null;
  return ids;
}

function mineProfileLookup(client, player, state, prefs, returns, observeIdentity) {
  const protocol = client.protocol;
  if (!protocol?.OtherPlayerInfoRequest || !protocol.OtherPlayerInfoResponse) return null;
  const read = mineIdentityReader(client, player, state);
  const slots = new Map(), profiles = new Map(), rankIds = new Map();
  for (const mine of state.mines) if (mine.occupancyComplete && mine.color >= 4) {
    for (const { player } of mine.occupiedPositions) {
      const key = mineProfileKey(player);
      if (key) slots.set(key, (slots.get(key) ?? 0) + 1);
    }
  }
  const knownIds = [...new Set([...prefs.attackPlayerIds, ...prefs.chasePlayerIds, ...prefs.protectedPlayerIds,
    ...returns.map(([, row]) => row.details.intent?.targetPlayerId)].map(exactAutomationId).filter(Boolean))];
  let requested = 0, failed = false, ranked = false;
  async function profile(id) {
    if (!profiles.has(id)) {
      if (failed || requested >= 12) return undefined;
      requested++;
      try {
        const value = await read('OtherPlayerInfo', { playerId:id });
        const world = exactAutomationId(value?.worldId), name = mineRoleName(value?.nickname);
        if (!world || !name) throw Error('角色资料未完整同步');
        profiles.set(id, { world, name, key:mineProfileKey(value) });
      } catch {
        // 角色资料回包不带请求 ID，超时后结束这轮查找。
        failed = true;
      }
    }
    return profiles.get(id);
  }
  async function rank() {
    if (ranked || !protocol.RankRequest || !protocol.RankResponse || !natural(protocol.RankType?.PLAYER_POWER)) return;
    ranked = true;
    for (let page = 1; page <= 2; page++) {
      let data;
      try { data = await read('Rank', { rankType:protocol.RankType.PLAYER_POWER, page }); }
      catch { rankIds.clear(); return; }
      if (!Array.isArray(data?.rankData)) { rankIds.clear(); return; }
      for (const row of data.rankData) {
        const key = mineProfileKey(row), id = exactAutomationId(row?.playerId);
        if (!id) continue;
        observeIdentity(mineRoleName(row.nickname), id);
        if (!slots.has(key)) continue;
        if (!rankIds.has(key)) rankIds.set(key, new Set());
        rankIds.get(key).add(id);
      }
      if (!positive(data.maxPage) || page >= data.maxPage) return;
    }
  }
  const link = async (mine, position, fleets, discover) => {
    const occupant = position.player, key = mineProfileKey(occupant);
    if (slots.get(key) !== 1 || !natural(occupant.power) || mineSkinKey(occupant.skinId) === null || failed) return null;
    const name = mineRoleName(occupant.nickname);
    const visible = fleets.filter(fleet => mineRoleName(fleet.owner?.nickname) === name);
    // 地图已有驻矿资料时，资料冲突或两个不同角色都指向同一位置均不做补证。
    const onSiteIds = mineOnSiteIds(mine, occupant, visible);
    if (!onSiteIds) return null;
    const candidates = new Set([...knownIds, ...visible.filter(fleet => mineGuildIndex(fleet.owner.guildId) === occupant.guildIdx)
      .map(fleet => exactAutomationId(fleet.owner.playerId)).filter(Boolean)]);
    const matches = new Set();
    async function verify(ids) {
      for (const id of ids) {
        const identity = await profile(id);
        if (!identity || (identity.world === state.world && !identity.key)) return false;
        if (identity.world === state.world && identity.key === key) matches.add(id);
        if (matches.size > 1) return false;
      }
      return true;
    }
    if (!await verify(candidates)) return null;
    if (!matches.size && discover) await rank();
    const listed = rankIds.get(key);
    if (listed?.size > 1 || (listed && !await verify(listed))) return null;
    if (matches.size !== 1) return null;
    const [playerId] = matches;
    if (onSiteIds.size && !onSiteIds.has(playerId)) return null;
    return { playerId, signature:mineSlotSignature(occupant), source:'同服角色资料与唯一矿位关联' };
  };
  async function namesFor(ids) {
    const names = new Set();
    for (const id of ids) {
      const value = await profile(id);
      if (!value) return null;
      names.add(value.name);
    }
    return names;
  }
  return { link, namesFor };
}

async function campaignRows(client){const rows=[];let total=Infinity;for(let pageNo=0;pageNo<200&&rows.length<total;pageNo++){const page=await read(client,'CampaignReports',{pageNo});if(!Array.isArray(page.reports)||!natural(page.total)||page.total>20000)throw Error('本人战报分页未完整返回或超过核验范围');total=page.total;if(!page.reports.length)break;rows.push(...page.reports);}if(rows.length<total||new Set(rows.map(r=>exactAutomationId(r.uid))).size!==rows.length)throw Error('本人战报未读完整或编号重复');return rows;}
export async function planMineCombat(client,config,player,settings,ledger,state,{mapLoader,manual}={}){
 const base = settings.chipMine;
 const p = manual ? { ...base, enabled:true, occupy:true, occupyWindows:[], occupyStartMinute:0, occupyEndMinute:0, chase:false, fleetModes:{}, fleetMineQuality:{},
  fleetIds:state.fleets.map(f=>f.buildingId), gridIds:[String(manual.grid)], attackPlayerNames:[], attackPlayerIds:[], recall:false } : base;
 const actions = [], notes = [];
 if (!mineMiningWindow(p,clock(client)).open) return { actions, notes:['当前不在硅矿时段'] };
 if (p.occupy&&!mineOccupyWindow(p,clock(client)).open) notes.push('当前不在自动抢占时段');
 const self = exactAutomationId(player.playerId), guild = exactAutomationId(player.guildId);
 const guildIdx = guild ? Number(BigInt(guild) % 1000n) : 0;
 if (!p.enabled || !p.fleetIds.some(id => mineCombatMode(client, p, id))) return { actions, notes };
 if (!self || !guildIdx) return { actions, notes: ['矿战未确认本人和本盟身份'] };
 const day = dayOf(state.time);
 const history = readFleetPlanRecords(ledger,state.world,state.fleets.map(f=>f.buildingId), {
   kinds:['chipMine','chipMineCombat','chipMineRecall'],
 });
 const returns = mineReturns(history,state.world,self);
 const targetLosses = new Map(), fleetLosses = new Map();
 const occupyLosses = new Map(), nameBlockedIds = new Set(p.protectedPlayerIds);
 let nameGuardsKnown = true;
 const blockLegacyTarget = ({ targetPlayerId }) => {
   const id = exactAutomationId(targetPlayerId);
   if (id) nameBlockedIds.add(id);
   else nameGuardsKnown = false;
 };
 for (const [, row] of returns) {
   const intent = row.details.intent;
   if (intent && !intent.targetNameKey) blockLegacyTarget(intent);
 }
 for (const { confirmed, expired, details } of Object.values(history)) {
   if (!confirmed || expired || details?.kind !== 'chipMineCombat' || details.world !== state.world ||
       details.player !== self || (details.battleDay ?? details.day) !== day || details.outcome !== 'lost') continue;
   const { targetNameKey, buildingId, grid, index } = details;
   const targetPlayerId = exactAutomationId(details.targetPlayerId);
   if (targetPlayerId) targetLosses.set(targetPlayerId, (targetLosses.get(targetPlayerId) ?? 0) + 1);
   if (positive(grid) && natural(index)) {
     const key = mineSlotKey(grid, index);
     const losses = occupyLosses.get(key) ?? { ids:new Set(), names:new Set(), legacyIds:new Set(), incomplete:false };
     if (targetPlayerId) losses.ids.add(targetPlayerId);
     if (targetNameKey) losses.names.add(targetNameKey);
     else if (targetPlayerId) losses.legacyIds.add(targetPlayerId);
     else losses.incomplete = true;
     occupyLosses.set(key, losses);
   }
   fleetLosses.set(buildingId, (fleetLosses.get(buildingId) ?? 0) + 1);
 }
 const reservations = state.slotReservations ?? mineSlotReservations(history, { world:state.world, playerId:self,
   fleets:state.fleets, observedFleets:mineObservedFleets(state.mines) });
 const fleets = [];
 for (const fleet of state.fleets) {
   const id = fleet.buildingId, mode = mineCombatMode(client, p, id);
   if (!p.fleetIds.includes(id) || !mode || (fleetLosses.get(id) ?? 0) >= limitOrUnlimited(p.perFleetFailureLimit)) continue;
   const pendingReturn = returns.find(([, row]) => row.details.buildingId === id);
   const returnKey = pendingReturn?.[0], intendedTarget = pendingReturn?.[1].details.intent;
   const ownMine = state.mines.find(mine => mine.gridId === fleet.curGridIdx);
   const ownSlot = ownMine?.ownSlots?.get(id);
   const otherRecords = Object.fromEntries(Object.entries(recordsInWorld(history, state.world)).filter(([, row]) =>
     !(row.confirmed && row.details?.kind === 'chipMine' && row.details.grid === ownMine?.gridId &&
       row.details.world === state.world && row.details.player === self)));
   const canRecall = mode === 'chase' && p.recall && p.fleetReturnModes?.[id] === 'onTarget' && !pendingReturn &&
     [1, 5].includes(fleet.state) && positive(fleet.chipWar?.rewardTs) && positive(ownSlot?.player.rewardTimes) &&
     positive(fleet.maxDura) && positive(fleet.durability) && fleet.durability >= fleet.maxDura * p.minDurabilityPercent / 100 &&
     fleet.formed && !dispatchReservationReason(client, settings, 'chipMine', id) &&
     !fleetRecordReason(otherRecords, id, state.world);
   if ((fleet.reason && !canRecall) || (pendingReturn && (!intendedTarget || !fleetAtHome(fleet) ||
       positive(fleet.targetGridIdx) || mode !== 'chase' || !p.recall || p.fleetReturnModes?.[id] !== 'onTarget' ||
       (pendingReturn[1].details.guildId != null && pendingReturn[1].details.guildId !== guild)))) continue;
   if (mineBudgetAllows(state, p, ledger, { attack: true, returnKey }))
     fleets.push({ fleet, mode, startReturn: canRecall, ownSlot, returnKey, intendedTarget });
 }
 if (!fleets.length) return { actions, notes: ['没有符合矿战条件的舰队，检查可用舰队、失败上限及剩余汽油与次数'] };
 const ranks = names => new Map((names ?? []).map((name, index) => [mineRoleName(name), index]));
 const nameRanks = { occupy: ranks(p.attackPlayerNames), chase: ranks(p.chasePlayerNames) };
 const protectedNames = new Set((p.protectedPlayerNames ?? []).map(mineRoleName));
 const observedNames = new Map(), actionNames = new Map(), chaseRanks = new Map();
 const nameCounts = new Map();
 for (const mine of state.mines) if (mine.occupancyComplete && mine.color >= 4) {
   for (const { player } of mine.occupiedPositions) {
     const name = mineRoleName(player?.nickname);
     if (name) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
   }
 }
 const lossNotes = new Set();
 const seenAttackNames=new Set();
  const powerSkips = new Map();
 const observeIdentity = (name, id) => {
   if (!name || !(nameCounts.has(name) || nameRanks.occupy.has(name) || nameRanks.chase.has(name))) return;
   if (!observedNames.has(name)) observedNames.set(name, new Set());
   observedNames.get(name).add(id);
 };
 const profiles = mineProfileLookup(client, player, state, p, returns, observeIdentity);
 const ownBattle = mineBattleKey(player);
 let excludedNames;
 const namesForExclusions = () => excludedNames ??= nameBlockedIds.size ? profiles?.namesFor(nameBlockedIds) ?? Promise.resolve(null)
   : Promise.resolve(new Set());
 const targetsHeld = (target, owner) => returns.some(([key, row]) => key !== owner && row.details.intent &&
   (target.targetPlayerId && row.details.intent.targetPlayerId === target.targetPlayerId ||
     target.targetNameKey && row.details.intent.targetNameKey === target.targetNameKey ||
     (row.details.intent.grid === target.grid && row.details.intent.index === target.index))) ||
   reservations.some(row => row.grid === target.grid && row.index === target.index);
 const map=await mapLoader(player.scenarioId||1,config?.resources);if(!positive(map?.width)||!positive(map.tileWidth)||!positive(map.tileHeight))throw Error('矿战地图坐标未确认');
 for(const mine of state.targetMines){
  if(mine.color<Math.max(p.minQuality,4,p.attackMinQuality))continue;
  const eligibleFleets = fleets.filter(({ fleet }) => mineMatchesFleet(mine, p, fleet.buildingId));
  if (!eligibleFleets.length) continue;
  const row=Math.floor(mine.gridId/map.width),col=mine.gridId%map.width,raw=await client.request('WorldInfoRequest',{screenCenter:{x:Math.round((col+.5+(row%2)*.5)*map.tileWidth),y:Math.round(-row*map.tileHeight/2)}},'WorldInfoResponse'),world=rewardData(raw);if(!Array.isArray(world?.fleets))throw Error('目标矿区世界舰队未完整返回');
  for (let i = 0; i < world.fleets.length; i++) {
   const owner = world.fleets[i].owner;
   if (!owner) continue;
   owner.playerId = exactAutomationId(raw.fleets[i].owner?.playerId);
   owner.guildId = raw.fleets[i].owner?.guildId;
   observeIdentity(mineRoleName(owner.nickname), owner.playerId);
  }
  for(const pos of mine.occupiedPositions){
   const occupant=pos.player;if(!occupant)continue;
   if (manual && (mine.gridId !== manual.grid || pos.index !== manual.index)) continue;
   const targetName = mineRoleName(occupant.nickname);
   if(nameRanks.occupy.has(targetName))seenAttackNames.add(targetName);
   if (protectedNames.has(targetName)) continue;
   if (occupant.fleetId || occupant.guildIdx===guildIdx || p.protectedGuildIndices.includes(String(occupant.guildIdx))) {
     if(nameRanks.occupy.has(targetName))lossNotes.add('「'+targetName+'」属于本人、本盟或保护阵营，不抢占');
     if (nameRanks.occupy.has(targetName) || nameRanks.chase.has(targetName))
       observeIdentity(targetName, mineOccupantIdentity(mine,pos,world.fleets)?.playerId ?? null);
     continue;
   }
   let linked=mineOccupantIdentity(mine,pos,world.fleets);
   const targetNameKey = mineNameKey(occupant), targetBattleKey = mineBattleKey(occupant);
   const slotLosses = occupyLosses.get(mineSlotKey(mine.gridId, pos.index));
   let lostByName = slotLosses?.names.has(targetNameKey) ?? false;
   const modes = eligibleFleets.filter(({ fleet, mode }) => {
     if (nameRanks[mode].size && !nameRanks[mode].has(targetName)) return false;
     if (powerRatioAllows(fleet.power, occupant.power, p.minPowerPercent)) return true;
     if (mode === 'occupy' && (!linked || linked.playerId !== self && !p.protectedPlayerIds.includes(linked.playerId)) &&
         (nameRanks.occupy.size || !p.attackPlayerIds.length || p.attackPlayerIds.includes(linked?.playerId))) {
       const previous = powerSkips.get(fleet.buildingId);
       const ratio = positive(fleet.power) && positive(occupant.power) ? fleet.power / occupant.power : null;
       // 每队只展示最接近门槛的矿位，避免挂机状态逐槽重复。
       if (!previous || (ratio ?? -1) > (previous.ratio ?? -1)) {
         powerSkips.set(fleet.buildingId, { fleet, grid: mine.gridId, index: pos.index, opponentPower: occupant.power,
           ratio, count: (previous?.count ?? 0) + 1 });
       } else previous.count++;
     }
     return false;
   });
   const nameAllowed = modes.some(({ mode }) => mode === 'occupy' &&
     (nameRanks.occupy.size ? nameRanks.occupy.has(targetName) : !p.attackPlayerIds.length));
   let nameProof = false;
   if (!linked && nameAllowed && nameGuardsKnown && ownBattle && targetBattleKey && targetNameKey &&
     ownBattle !== targetBattleKey && nameCounts.get(targetName) === 1 && mineSkinKey(occupant.skinId) !== null &&
     mineOnSiteIds(mine, occupant, world.fleets)) {
     const excluded = await namesForExclusions();
     nameProof = !!excluded && !excluded.has(targetName) && !slotLosses?.incomplete;
     if (nameProof && !lostByName && slotLosses?.legacyIds.size) {
       const legacy = await profiles?.namesFor(slotLosses.legacyIds);
       lostByName = legacy?.has(targetName) ?? false;
       nameProof = !!legacy;
     }
   }
   if (!linked && profiles && modes.length && (!nameProof || modes.some(({ mode }) => mode === 'chase'))) {
     const discover = modes.some(({ mode }) => nameRanks[mode].has(targetName) || mode === 'occupy' && !p.attackPlayerIds.length);
     linked = await profiles.link(mine,pos,world.fleets,discover);
   }
   if (linked || !nameProof) observeIdentity(targetName, linked?.playerId ?? null);
   if (!linked && !nameProof) {
     if (modes.length) notes.push('矿区 '+mine.gridId+' 槽位 '+pos.index+(nameAllowed
       ? ' 名称或保护信息待核对，暂缓抢占' : ' 目标角色 ID 待核对'));
     continue;
   }
   if (linked && (linked.playerId===self || p.protectedPlayerIds.includes(linked.playerId))) continue;
   for (const { fleet, mode, startReturn, ownSlot, returnKey, intendedTarget } of modes) {
     const chase = mode === 'chase', ids = chase ? p.chasePlayerIds : p.attackPlayerIds, id = fleet.buildingId;
     const byName = nameRanks[mode].size > 0;
     const chooseByPower = !chase && !byName && ids.length === 0;
     if (!linked && (chase || !byName && !chooseByPower)) continue;
     const rank = byName ? nameRanks[mode].get(targetName) : ids.indexOf(linked?.playerId);
     if (!chooseByPower && (rank === undefined || rank < 0)) continue;
     const lost = chase ? (targetLosses.get(linked.playerId) ?? 0) >= limitOrUnlimited(p.perTargetFailureLimit)
       : lostByName || slotLosses?.ids.has(linked?.playerId);
     if (lost) {
       lossNotes.add(chase ? '追踪目标本日失败已达上限' : '已跳过本日与该对手确认战败的原矿位');
       continue;
     }
     const target = { grid:mine.gridId, index:pos.index, targetPlayerId:linked?.playerId ?? null, targetNameKey };
     if ((intendedTarget && !sameMineTarget(intendedTarget, target)) || targetsHeld(target, returnKey)) continue;
     const action = startReturn
       ? { kind: 'chipMineRecall', label: id + ' 发现名单目标，撤回后重新核对',
         grid: fleet.curGridIdx, index: ownSlot.index, buildingId: id, rewardTs: fleet.chipWar.rewardTs,
         intent: { ...target, signature: linked.signature, cost: state.cost }, costs: [] }
       : { kind: 'chipMineCombat', ...(manual ? { manual:true } : {}), label: id + (chase ? ' 追踪' : ' 抢占矿位') + (byName || chooseByPower ? '「' + targetName + '」' : ''),
          ...target, color:mine.color, buildingId:id, targetSignature:mineSlotSignature(occupant), targetBattleKey,
          enemyPower:occupant.power, chase, ...(returnKey ? { returnKey } : {}),
          source:linked?.source ?? '完整名称与唯一矿位核对', costs:[{ id:'汽油', num:state.cost }] };
     actions.push(action);
     if (byName || !linked) actionNames.set(action, targetName);
     if (chase || byName) chaseRanks.set(action, rank);
   }
  }
 }
 const priority = a => a.returnKey ? 0 : a.chase ? 1 : a.intent ? 2 : 3;
 const targetRank = a => chaseRanks.get(a) ?? a.enemyPower;
 const ambiguous = new Set();
 const verified = actions.filter(action => {
   const name = actionNames.get(action);
   if (!name) return true;
   const candidates = observedNames.get(name);
   const id = action.intent?.targetPlayerId ?? action.targetPlayerId;
   if (id ? candidates?.size === 1 && candidates.has(id)
     : nameCounts.get(name) === 1 && (candidates?.size ?? 0) <= 1) return true;
   ambiguous.add(name);
   return false;
 });
 for (const name of ambiguous) notes.push('玩家名称「' + name + '」存在同名或身份不完整，暂缓派遣');
 if(mineOccupyWindow(p,clock(client)).open&&nameRanks.occupy.size&&!seenAttackNames.size)
   notes.push('当前所选矿区和矿级未见抢占名单中的昵称');
 notes.push(...lossNotes);
 verified.sort((a, b) => priority(a) - priority(b) || targetRank(a) - targetRank(b)
   || (b.color ?? 0) - (a.color ?? 0) || a.grid - b.grid || a.index - b.index);
  const powerNotes = Array.from(powerSkips.values(), skip => minePowerSkipText(skip, p.minPowerPercent));
  return { actions: verified, notes: [...powerNotes, ...notes] };
}

function reportById(battles, actor, target) {
  return !!target && battles.every(battle => {
    const left = exactAutomationId(battle.leftCamp?.player?.playerId), right = exactAutomationId(battle.rightCamp?.player?.playerId);
    return left === actor && right === target || right === actor && left === target;
  });
}

function reportOpponent(battles, actor, target, ownBattleKey) {
  if (!ownBattleKey) return null;
  let opponent = null;
  for (const battle of battles) {
    const left = battle.leftCamp?.player, right = battle.rightCamp?.player;
    const leftId = exactAutomationId(left?.playerId), rightId = exactAutomationId(right?.playerId);
    const key = mineBattleKey(right);
    if (leftId && leftId !== actor || rightId && (rightId === actor || target && rightId !== target) ||
      mineBattleKey(left) !== ownBattleKey || !key || key === ownBattleKey || opponent && key !== opponent) return null;
    opponent = key;
  }
  return opponent;
}

export async function reconcileMineCombat(client,player,ledger,state,report){
 const actor=exactAutomationId(player.playerId),records=Object.entries(ledger.keyRecords({kinds:['chipMineCombat']})).filter(([,r])=>!r.expired&&r.details?.kind==='chipMineCombat'&&r.details.world===state.world&&r.details.player===actor&&r.details.active!==false);
 if(!records.length)return null;let rows;
 for(const[key,record]of records){const d=record.details,f=state.fleets.find(f=>f.buildingId===d.buildingId);if(['won','lost'].includes(d.outcome)){if(fleetAtHome(f))ledger.updateKeyDetails(key,{...d,active:false});continue;}
  rows??=await campaignRows(client);const candidates=rows.filter(r=>r.type===11&&r.chipWar?.fleetId===d.buildingId&&r.chipWar.color===d.color&&natural(r.createTime)&&r.createTime>=d.sentAt&&!d.reportsBefore.includes(exactAutomationId(r.uid))&&typeof r.win==='boolean');
   const attributed = [], target = exactAutomationId(d.targetPlayerId);
   const ownBattle = d.ownBattleKey ?? mineBattleKey(player);
   let targetBattle = d.targetBattleKey, targetName = d.targetNameKey, checkedLegacy = false;
   for (const row of candidates) {
    const id = exactAutomationId(row.uid);
    if (!id) continue;
    const detail = await read(client,'CampaignReportDetail',{ campaignId:automationWireId(id) });
    if (!Array.isArray(detail.battles) || !detail.battles.length) continue;
    if (reportById(detail.battles, actor, target)) { attributed.push(row); continue; }
    if (row.mySide !== 0) continue;
    const opponent = reportOpponent(detail.battles, actor, target, ownBattle);
    if (!opponent) continue;
    if (!targetBattle && target && !checkedLegacy && client.protocol?.OtherPlayerInfoRequest && client.protocol.OtherPlayerInfoResponse) {
      checkedLegacy = true;
      // 旧未决记录只有目标 ID，用同服角色资料补核昵称和头像。
      try {
        const profile = await mineIdentityReader(client, player, state)('OtherPlayerInfo', { playerId:target });
        if (exactAutomationId(profile?.worldId) === state.world) {
          targetBattle = mineBattleKey(profile);
          targetName ??= mineNameKey(profile);
        }
      } catch { /* 资料不足时保留原未决记录。 */ }
    }
    if (opponent === targetBattle) attributed.push(row);
   }
  if (attributed.length === 1) {
   const row = attributed[0], outcome = row.win ? 'won' : 'lost';
    ledger.resolveKey(key, true, { ...d, ...(targetName ? { targetNameKey:targetName } : {}),
      ...(targetBattle ? { targetBattleKey:targetBattle } : {}), outcome,
      reportId:exactAutomationId(row.uid), battleDay:dayOf(row.createTime), active:!fleetAtHome(f) });
   report({ label:'硅矿矿战', ok:true, status:'confirmed', reason:row.win ? '战报确认获胜' : '战报确认战败，按当日失败记录继续筛选' });
   return outcome;
  }
  report({label:'硅矿矿战',skipped:true,status:'pending',reason:'前次矿战没有唯一匹配本人、目标角色和新战报，暂停新增矿战及采矿'});return 'pending';
 }
 return null;
}
export async function executeMineCombat(client,config,player,{action,state,getSettings,ledger,enabled,report,readState}){
 const settings=getSettings(),p=settings.chipMine,actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)],ctx={report,label:'硅矿矿战'},version=watchMineCombat(client).revision,day=dayOf(clock(client));
 const epoch = client.connectionEpoch, guildId = exactAutomationId(player.guildId), preferences = JSON.stringify(p);
 const allowed=()=>enabled()&&client.connected&&client.connectionEpoch===epoch&&getSettings()===settings&&settings.chipMine===p&&JSON.stringify(p)===preferences&&mineMiningWindow(p,clock(client)).open&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':')&&guildId===exactAutomationId(player.guildId)&&dayOf(clock(client))===day&&(action.manual||p.enabled&&mineCombatMode(client,p,action.buildingId)===(action.chase?'chase':'occupy'))&&!dispatchReservationReason(client,settings,'chipMine',action.buildingId);
 const fresh=await readState();if(!allowed()||watchMineCombat(client).revision!==version||!fresh.actions.some(a=>digest(a)===digest(action)))return waiting(ctx,'矿位、目标身份、编队或设置已变化');
 const before=await campaignRows(client),key='chip-combat:'+actor.join(':')+':'+digest([day,action,ledger.snapshot({includeFactoryTasks:false}).counters.chipMineAttacks??0]);let ticket;
 if (!allowed() || !mineBudgetAllows(fresh, p, ledger, { attack: true, returnKey: action.returnKey }))
   return waiting(ctx, '矿战授权或剩余预算已变化');
  const details = {
   kind:'chipMineCombat', world:actor[0], player:actor[1], day, grid:action.grid, index:action.index, color:action.color,
   targetPlayerId:action.targetPlayerId, targetNameKey:action.targetNameKey, targetBattleKey:action.targetBattleKey,
   ...(action.manual ? { origin:'手动' } : {}),
   ownBattleKey:mineBattleKey(player), buildingId:action.buildingId, returnKey:action.returnKey, sentAt:clock(client),
   reportsBefore:before.map(r=>exactAutomationId(r.uid)), outcome:'sent', active:true, observed:false,
  };
  try {
   ticket = ledger.reserve({chipMinePetrol:fresh.cost,chipMineDispatches:1,chipMineAttacks:1},
    {chipMinePetrol:limitOrUnlimited(p.dailyPetrolLimit),chipMineDispatches:limitOrUnlimited(p.dailyDispatchLimit),chipMineAttacks:limitOrUnlimited(p.dailyAttackLimit)},
    {}, {uniqueKey:key,details});
  } catch(error) { return waiting(ctx,error.message); }
 const beforeSend=()=>{if(!allowed()||clock(client)>=fresh.reward.rewardResetTime||watchMineCombat(client).revision!==version
  ||mergeDispatchReason(fresh.mergePlan,clock(client)))throw Object.assign(Error('矿位、合服时段、奖励周期或授权已变化，未发送'),{notSent:true});return true;};
 try{
  await client.sendWatch('ChipMineSendFleetRequest',{gridId:action.grid,index:action.index,fleetId:action.buildingId},{window:600,beforeSend});
  if(action.returnKey)finishMineReturn(ledger,action.returnKey);
  const own=await read(client,'MyFleets'),fleet=own.fleets?.find(f=>f.buildingId===action.buildingId);
  const outbound=sailingToMine(fleet,action.grid);
  if(!fleet||!(outbound||[1,3,5].includes(fleet.state)&&fleet.curGridIdx===action.grid))throw Error('矿战派遣目标未回读确认');
  ledger.resolveKey(key,true,{...ledger.keyRecord(key).details,...(outbound&&positive(fleet.moveStartTs)?{outboundStartTs:fleet.moveStartTs}:{}),observed:true});
  report({label:action.label,ok:true,status:'confirmed',reason:'已确认向所选矿位派遣，战果仍需本人和目标角色的详细战报'});
 }
 catch(error){const rejected=error.notSent||error.prompt&&error.request==='ChipMineSendFleetRequest';if(rejected)ledger.cancel(ticket);else if(action.returnKey)finishMineReturn(ledger,action.returnKey);report({label:action.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});}
}
