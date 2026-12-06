import { exactAutomationId } from './automation-policy.mjs';
import { readCityWar } from './city-war.mjs';
import { CITY_WAR_CHECK_MS, CITY_WAR_CONFIRM_MS, cityWarDeadlineError, cityWarReadTimeout } from './city-war-budget.mjs';
import { cityWarFleetAssignments, cityWarSettingsForWindow } from './city-war-assignment.mjs';
import { dispatchReservationReason, fleetRecordReason, readFleetOccupancyRecords } from './fleet-availability.mjs';
import { settleFleetSnapshot } from './fleet-settlement.mjs';
import { conclusivelyUnsent,sceneVerification } from './scene-verification.mjs';

export const cityActionNames = { defence: '防守', attack: '攻击', declare: '宣战', move: '派遣' };
const pendingDeclarations = new WeakMap();
const integer = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const clock = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
const fleetNumber = id => /^([1-9]\d*)远征船$/.exec(id ?? '')?.[1];
const actor = player => [player.worldId, player.playerId, player.guildId, player.scenarioId || 1].map(exactAutomationId).join(':');
const read = async (client, name, body, deadline) => client.request(name + 'Request', body, name + 'Response',
  cityWarReadTimeout(deadline), { deadline });
const declarationWindow = state => [state.worldId, state.guildId, state.startTime].join(':');
const declarationJournal = (client,state,cityId) => sceneVerification(client,'declareWar',declarationWindow(state)+':'+cityId,'手动');
const ownDeclaration = (state, { cityId, attackGuildIdx, defenceGuildIdx }) =>
  cityId === state.mapCity.id && attackGuildIdx === state.guildIdx && defenceGuildIdx === state.mapCity.owner;

async function declarationReason(client, protocol, config, state, deadline) {
  const city = state.mapCity, guild = state.guildIdx;
  if (city.owner === guild) return '本盟已占有此城';
  if (city.capital) return '主城不能宣战';
  const titles = protocol.GuildMemberTitle;
  if (!integer(city.title, 1)) return '联盟职位未同步';
  if (!titles || ![titles.PRESIDENT, titles.VICE_PRESIDENT].includes(city.title)) return '需要盟主或副盟主的宣战权限';
  if (!protocol.DeclareWarRequest) return '当前协议未提供宣战';
  if (city.openingReason) return city.openingReason;
  if (!city.declarations || !integer(state.startTime, 1)) return '宣战状态未同步';
  const declared = city.declarations.filter(row => row.attackGuildIdx === guild);
  const journal = declarationJournal(client,state,city.id), saved = journal?.pending()[0];
  if (declared.some(row => row.cityId === city.id)) {
    if (saved && declared.some(row=>ownDeclaration(state,row)))
      await journal.transition(saved,'confirmed',{source:'本盟宣战列表回读'});
    pendingDeclarations.get(client)?.delete(city.id);
    return '本盟已对该城宣战';
  }
  if (new Set(declared.map(row => row.cityId)).size >= 3) return '本盟已达到 3 座宣战城市上限';
  if (saved || pendingDeclarations.get(client)?.get(city.id) === declarationWindow(state)) return '该城的宣战结果待确认';
  if (!Array.isArray(city.blackWater) || !city.neighbors) return '城市相邻关系或黑潮范围未同步';
  if (city.blackWater.includes(city.id)) return '黑潮中的城市不能宣战';
  if (!city.neighbors.some(row => row.guildIdx === guild && !city.blackWater.includes(row.id))) return '需要相邻且未受黑潮影响的本盟城市';
  try {
    const { stage } = await read(client, 'SeasonTaskStage', {}, deadline);
    if (!integer(stage) || !integer(city.level, 1)) return '赛季城市等级未同步';
    if (stage > 0) {
      const stages = config.tables?.[state.scenarioId + '_SeasonTaskCfg']?.data ?? [];
      const rule = [...stages, ...(config.tables?.SeasonTaskCfg?.data ?? [])].find(row => row.season === city.season && row.stage === stage);
      if (!integer(rule?.maxCityLevel, 1)) return '本期可宣战的城市等级未同步';
      if (city.level > rule.maxCityLevel) return '本赛季尚未开放该等级城市';
    }
    const firstFortSeason = config.tables?.FortSeasonUnlockCfg?.data?.[0]?.season;
    if (integer(firstFortSeason, 1) && city.season >= firstFortSeason) {
      const { fort } = await read(client, 'CityFortInfo', { cityId: city.id }, deadline);
      if (fort && fort.cityId !== city.id) return '该城工事信息未同步';
      if (fort?.type === '干扰器' && fort.state === protocol.FortState?.FORT_ACTIVE) return '该城的干扰器正在生效';
    }
  } catch (error) {
    return cityWarDeadlineError(error) ? '宣战条件核对超时，请重新检查' : '赛季开放或城市工事状态未同步';
  }
  return '';
}

function availableFleets(client, state, settings, ledger) {
  const matches = new Map();
  for (const fleet of state.fleets) {
    if (!fleetNumber(fleet.buildingId)) continue;
    const sameId = matches.get(fleet.buildingId) ?? [];
    sameId.push(fleet);
    matches.set(fleet.buildingId, sameId);
  }
  const records = readFleetOccupancyRecords(ledger,state.worldId,[...matches.keys()]);
  return [...matches].map(([id, fleets]) => {
    const fleet = fleets[0], building = state.buildings.find(row => row.buildingId === id);
    let reason = '';
    if (fleets.length !== 1 || fleet.owner && exactAutomationId(fleet.owner.playerId) !== state.playerId) reason = '舰队归属或状态未确认';
    else if (!(building?.level > 0) || !building.fleet?.formation?.heroPositions?.some(row => row.heroId)) reason = '舰队尚未编队';
    else if (fleet.cityId === state.mapCity.id) reason = '舰队已在此城';
    else if (![1, 5].includes(fleet.state) || exactAutomationId(fleet.treasureLootUid) || fleet.chipWar?.rewardTs > 0) reason = '舰队正在执行其他任务';
    else if (!integer(fleet.durability, 1)) reason = '舰队耐久不足或未同步';
    else reason = fleetRecordReason(records, id, state.worldId) || dispatchReservationReason(client, settings, 'cityWar', id);
    return { id, name: '舰队' + fleetNumber(id), power: fleets.length === 1 ? ownFleetPower(fleet, state.playerId) : null,
      durability: fleet.durability ?? null, maxDura: fleet.maxDura ?? null,
      state: fleet.state === 5 ? '排队中' : '', reason };
  });
}

function ownFleetPower(fleet, playerId) {
  if (!fleet || !Object.hasOwn(fleet, 'power') || (fleet.owner && exactAutomationId(fleet.owner.playerId) !== playerId)) return null;
  const power = fleet.power;
  if (power === 0 || power === '0' || power?.low === 0 && power?.high === 0) return '0';
  return exactAutomationId(power);
}

function cityWarFleetChoices(state, assignments) {
  const built = state.buildings.filter(row => fleetNumber(row.buildingId) && integer(row.level, 1));
  return built.filter((row, _, all) => all.filter(other => other.buildingId === row.buildingId).length === 1).map(row => {
    const id = row.buildingId;
    const matches = state.fleets.filter(fleet => fleet.buildingId === id), fleet = matches[0];
    const stateText = { 2: '行军中', 3: '战斗中', 4: '维修中', 5: '排队中' }[fleet?.state];
    return { id, name: '舰队' + fleetNumber(id), power: matches.length === 1 ? ownFleetPower(fleet, state.playerId) : null,
      durability: fleet?.durability ?? null, maxDura: fleet?.maxDura ?? null,
      state: stateText || (!row.fleet?.formation?.heroPositions?.some(hero => hero.heroId) ? '尚未编队' : ''),
      assignment: assignments?.[id] };
  });
}

export async function worldCityCommands(client, protocol, config, state, settings, ledger, {
  checkDeclare = true, onlyAssignment = false, deadline = Date.now() + CITY_WAR_CHECK_MS,
} = {}) {
  const reason = state.reason || (state.timedOut ? '城战复核超时，请重新检查' : '城市归属未同步');
  const commands = Object.fromEntries(Object.keys(cityActionNames).map(action => [action, { reason }]));
  const city = state.mapCity;
  const view = { city: null, commands, fleets: [] };
  if (!city || state.timedOut) return view;
  view.city = { id: city.id, name: city.name,
    key: [state.worldId, state.playerId, state.guildId, state.scenarioId, city.id, city.owner].join(':') };
  if (city.merging) return view;
  const own = city.owner === state.guildIdx;
  const fleets = cityWarFleetChoices(state, cityWarFleetAssignments(cityWarSettingsForWindow(settings, state)?.cityWar));
  const assignment = { fleets, maxFleets: Math.min(10, fleets.length), startTime: state.startTime, endTime: state.endTime };
  const warReason = city.openingReason || (!integer(state.startTime, 1) || !integer(state.endTime, state.startTime + 1)
    ? '城战时段未同步' : state.now >= state.endTime ? '本次城战已结束' : !fleets.length ? '没有已建成可配置的舰队' : '');
  commands.defence = { ...assignment, reason: !own ? '只能防守本盟城市' : !city.declarations ? '宣战状态未同步'
    : !city.declarations.some(row => row.cityId === city.id && row.defenceGuildIdx === state.guildIdx
      && integer(row.attackGuildIdx, 1) && row.attackGuildIdx !== state.guildIdx) ? '此城未受到敌盟宣战' : warReason };
  commands.attack = { ...assignment, reason: own ? '本盟已占有此城' : city.capital ? '主城不能攻击' : !city.declarations ? '宣战状态未同步'
    : !city.declarations.some(row => ownDeclaration(state, row)) ? '本盟尚未对该城有效宣战' : warReason };
  if (onlyAssignment) return view;
  commands.move.reason = own ? '' : '只能派遣至本盟已占有的城市';
  if (checkDeclare) commands.declare.reason = await declarationReason(client, protocol, config, state, deadline);
  view.fleets = availableFleets(client, state, settings, ledger);
  const move = commands.move;
  move.petrolPerFleet = 0;
  move.maxFleets = view.fleets.filter(fleet => !fleet.reason).length;
  if (!move.reason && !protocol.MoveFleetsToCityRequest) move.reason = '当前协议未提供舰队派遣';
  else if (!move.reason && !move.maxFleets) move.reason = '当前没有可用舰队';
  return view;
}

export async function runWorldCityAction(client, protocol, config, player, settings, ledger, payload, {
  enabled, mapLoader, deadline = Date.now() + CITY_WAR_CHECK_MS,
} = {}) {
  const { cityId, cityKey, action, fleetIds = [], maxPetrol, warStartTime } = payload;
  const assignment = action === 'attack' || action === 'defence';
  if (!integer(cityId, 1) || cityId > 2147483647 || typeof cityKey !== 'string' || !Object.hasOwn(cityActionNames, action)
    || !Array.isArray(fleetIds) || fleetIds.length > 10 || !fleetIds.every(fleetNumber) || new Set(fleetIds).size !== fleetIds.length
    || (action === 'declare' ? fleetIds.length !== 0 : !fleetIds.length || (assignment ? !integer(warStartTime, 1) : !integer(maxPetrol))))
    throw new Error('请选择有效的城市操作和舰队');
  const identity = actor(player), epoch = client.connectionEpoch;
  const current = () => enabled() && client.connectionEpoch === epoch && actor(player) === identity;
  if (!current()) throw new Error('账号连接已变化');
  let changed = false;
  const onMessage = ({ name, body }) => {
    if (!assignment && name === 'SCMyFleetUpdate' && body?.fleets?.some(fleet => fleetIds.includes(fleet.buildingId))
      || name === 'SCity' && body?.cities?.some(city => (city.id === cityId || action === 'declare') && Object.hasOwn(city, 'guildIdx'))
      || ['SCWarDeclaration', 'SCRemoveDeclaration', 'SCCityWarTime', 'SCJoinGuild', 'SCLeaveGuild'].includes(name)
      || action === 'declare' && ['SCGuildMemberTitleChange', 'SCBlackWaterId', 'SCFortBuilding', 'SCFortRemoved', 'SCBuildFort'].includes(name)) changed = true;
  };
  client.on?.('message', onMessage);
  try {
    const state = await readCityWar(client, protocol, config, player, settings.cityWar, { cityId, mapLoader, deadline, assignmentOnly: assignment });
    if (state.timedOut) throw Error(state.reason || '城战复核超时，请重新检查');
    if (!current() || changed) throw new Error('城市或舰队状态已变化，请刷新后重选');
    const fleetSnapshot = { worldId: state.worldId, playerId: state.playerId, guildId: state.guildId, scenarioId: state.scenarioId,
      fleets: state.fleets, now: state.now,
      kinds: ['cityMove', 'cityDispatch', 'cityRepair', 'treasureRepair'] };
    if (!assignment) settleFleetSnapshot(ledger, fleetSnapshot);
    const view = await worldCityCommands(client, protocol, config, state, settings, ledger,
      { checkDeclare: action === 'declare', onlyAssignment: assignment, deadline });
    cityWarReadTimeout(deadline);
    if (view.city?.key !== cityKey) throw new Error('城市归属或场景已变化，请刷新后重选');
    const command = view.commands[action];
    if (command.reason) throw new Error(command.reason);
    if (assignment) {
      if (!current() || changed || state.startTime !== warStartTime || clock(client) >= state.endTime)
        throw new Error('城战时段已变化，请刷新后重新设定');
      if (fleetIds.length > command.maxFleets || !fleetIds.every(id => command.fleets.some(row => row.id === id)))
        throw new Error('所选舰队已变化，请刷新后重选');
      return { status: 'confirmed', label: `已设定临时${action === 'attack' ? '进攻' : '防守'} ${view.city.name} · ${fleetIds.length} 队`,
        cityWarAssignment: { worldId: state.worldId, playerId: state.playerId, guildId: state.guildId, scenarioId: state.scenarioId,
          fleets: Object.fromEntries(fleetIds.map(id => [id, { direction: action, cityId, cityName: view.city.name }])),
          startTime: state.startTime, endTime: state.endTime,
          expiresAt: Math.ceil(state.endTime * 1000 - (client.serverClockOffsetMs || 0)) } };
    }
    const beforeSend = () => current() && !changed && Date.now() < deadline;
    const confirmBy = () => Math.min(deadline, Date.now() + CITY_WAR_CONFIRM_MS);
    const label = cityActionNames[action] + ' ' + view.city.name;
    if (action === 'declare') {
      const request = 'DeclareWarRequest';
      const journal = declarationJournal(client,state,cityId);
      const ticket = await journal?.prepare({request,label,cityId,target:view.city.name,warStart:state.startTime,guildId:state.guildId});
      try {
        await client.sendWatch(request, { cityId }, { window: 600, beforeSend, deadline });
        await journal?.transition(ticket,'sent');
      } catch (error) {
        if (conclusivelyUnsent(error,request)) {
          await journal?.transition(ticket,error.notSent?'canceled':'rejected',{source:error.notSent?'发送前取消':'服务器明确拒绝'});
          throw error;
        }
      }
      const reply = current() ? await read(client, 'WarDeclaration', {}, confirmBy()).catch(() => null) : null;
      if (current() && reply?.declarations?.some(row => ownDeclaration(state, row))) {
        await journal?.transition(ticket,'confirmed',{source:'本盟宣战列表回读'});
        return { status:'confirmed', label:label+'已确认' };
      }
      if (journal) await journal.transition(ticket,'unknown',{source:'宣战列表尚未确认'});
      else {
        const pending = pendingDeclarations.get(client) ?? new Map();
        pending.set(cityId,declarationWindow(state));
        pendingDeclarations.set(client,pending);
      }
      return { status: 'pending', label: label + '结果待确认' };
    }
    if (fleetIds.length > command.maxFleets || !fleetIds.every(id => view.fleets.some(row => row.id === id && !row.reason))) {
      throw new Error('所选舰队或出征额度已变化，请刷新后重选');
    }
    const petrol = command.petrolPerFleet * fleetIds.length;
    if (petrol > maxPetrol) throw new Error('汽油费用已变化，请重新确认');
    const tickets = new Map();
    const request = 'MoveFleetsToCityRequest', body = { buildingId: fleetIds, cityId };
    try {
      for (const id of fleetIds) {
        const key = 'cityMove:' + state.worldId + ':' + fleetNumber(id);
        const fleet = state.fleets.find(row=>row.buildingId===id);
        const details = { kind:'cityMove', buildingId:id, cityId, fromCityId:fleet?.cityId || state.homeCityId,
          worldId:state.worldId,playerId:state.playerId,sentAt:state.now,manual:true,quotedPetrol:command.petrolPerFleet };
        tickets.set(key, ledger.reserve({}, {}, {}, { uniqueKey: key, details }));
      }
    } catch (error) {
      for (const ticket of tickets.values()) ledger.cancel(ticket);
      throw error;
    }
    try {
      await client.sendWatch(request, body, { window: 600, beforeSend, deadline });
    } catch (error) {
      if (error.notSent || error.prompt && error.request === request) {
        for (const ticket of tickets.values()) ledger.cancel(ticket);
        throw error;
      }
    }
    const own = current() ? await read(client, 'MyFleets', {}, confirmBy()).catch(() => null) : null;
    if (current() && Array.isArray(own?.fleets)) settleFleetSnapshot(ledger, { ...fleetSnapshot, fleets: own.fleets, now: clock(client) });
    const names = [...tickets.keys()];
    const keys = names.length ? ledger.keyRecords({names}) : {};
    const confirmed = [...tickets.keys()].filter(key => !keys[key] || keys[key].confirmed).length;
    return { status: confirmed === fleetIds.length ? 'confirmed' : 'pending', petrol, confirmed, count: fleetIds.length,
      label: label + (confirmed === fleetIds.length ? '已确认 · ' + confirmed + ' 队' : '已确认 ' + confirmed + ' 队，其余待确认') };
  } finally {
    client.off?.('message', onMessage);
  }
}
