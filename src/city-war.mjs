import {watchTreasureTravel} from './treasure-follow.mjs';
import {fleetRecordReason,readFleetPlanRecords,reserveDispatch} from './fleet-availability.mjs';
import { cityWarFuel, readFleetSettlementRecords, recordsInWorld, settleFleetSnapshot } from './fleet-settlement.mjs';
import { cityDispatchDepartureAt, watchFleetSpeed } from './fleet-speed.mjs';
// 进攻按原生额度接续。防守开战接管须单独开启，并逐队核对原生委任。
import { exactAutomationId } from './automation-policy.mjs';
import { cityWarFleetAssignments, cityWarFleetPreferences, cityWarSettingsForWindow } from './city-war-assignment.mjs';
import { loadMapAsset } from './world.mjs';

const rows = (config, name) => config?.tables?.[name]?.data ?? [];
const integer = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const nowOf = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
const day = time => Math.floor((time + 28800) / 86400);
const fleetNo = id => /^([1-9]\d*)远征船$/.exec(id ?? '')?.[1];
const nameOf = id => '远征舰队 ' + (fleetNo(id) || '?') + ' 队';
const stateName = fleet => ({ 1: fleet.curGridIdx > 0 ? '驻守在外' : '空闲', 2: '行军中', 3: '战斗中', 4: '维修中', 5: '排队中' })[fleet.state] || '未知';
const active = new WeakSet();
const rejected = new WeakMap();
const nativeOffAttempts = new WeakMap();
const defenceStateVersions = new WeakMap();
const keyOf = (world, id) => 'cityWar:' + world + ':' + fleetNo(id);
export const cityWarEnabled = settings => settings?.cityWar?.enabled === true || settings?.cityWar?.defenceEnabled === true;
export const cityWarFleetRole = (preferences, id) => preferences?.fleetRoles?.[id] ?? 'inherit';
const canAttack = (p, id) => p.enabled && cityWarFleetRole(p, id) !== 'defence';
const canDefend = (p, id) => p.defenceEnabled && cityWarFleetRole(p, id) !== 'attack';
export const eligibleWarFleets = p => (p?.fleetIds ?? []).filter(id => {
  const fleet = cityWarFleetPreferences(p, id);
  return canAttack(fleet, id) || canDefend(fleet, id);
});

function defenceStateVersion(client) {
  if (!defenceStateVersions.has(client)) {
    const state = { version: 0 };
    client.on?.('message', ({ name, body }) => {
      if (['SCWarDeclaration', 'SCRemoveDeclaration', 'SCCityWarTime'].includes(name)
        || (name === 'SCity' && body?.cities?.some(city => Object.hasOwn(city, 'guildIdx')))) state.version++;
    });
    client.on?.('close', () => state.version++);
    defenceStateVersions.set(client, state);
  }
  return defenceStateVersions.get(client).version;
}

function cityDistance(map, sourceCityId, targetCityId) {
  if (![map?.width, map?.tileWidth, map?.tileHeight].every(n => typeof n === 'number' && n > 0 && Number.isFinite(n))) return null;
  const from = map.cityInfo?.[sourceCityId]?.gridIdx, to = map.cityInfo?.[targetCityId]?.gridIdx;
  if (!integer(from) || !integer(to)) return null;
  const position = idx => {
    const row = Math.floor(idx / map.width), col = idx % map.width;
    return [(col + 0.5 + (row % 2) * 0.5) * map.tileWidth, -row * map.tileHeight / 2];
  };
  const a = position(from), b = position(to);
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function cityPetrolCost(map, sourceCityId, targetCityId, brackets) {
  const distance = cityDistance(map, sourceCityId, targetCityId);
  if (distance === null || !Array.isArray(brackets) || !brackets.length) return null;
  const tiers = [...brackets].sort((x, y) => x.dist - y.dist);
  if (tiers.some(row => !Number.isFinite(row.dist) || row.dist < 0 || !Number.isFinite(row.cost) || row.cost < 0)) return null;
  let unit = tiers[0].cost;
  for (const row of tiers) { if (distance < row.dist) break; unit = row.cost; }
  const cost = Math.ceil(distance * unit);
  return integer(cost) ? cost : null;
}

function alliedAttackQueue(city, attackers, fleets, snapshot, total) {
  if (!Array.isArray(fleets)) return null;
  const ships = new Map(), guilds = new Map([[snapshot.guildIdx, snapshot.guildId]]);
  let attackCount = 0, alliedCount = 0;
  for (const fleet of fleets) {
    if (fleet?.state !== 5 || fleet.cityId !== city.id || exactAutomationId(fleet.treasureLootUid) || fleet.chipWar) continue;
    const guildId = exactAutomationId(fleet.owner?.guildId), playerId = exactAutomationId(fleet.owner?.playerId);
    if (!guildId || !playerId || !fleetNo(fleet.buildingId)) return null;
    const key = playerId + ':' + fleet.buildingId;
    if (ships.has(key)) {
      if (ships.get(key) !== guildId) return null;
      continue;
    }
    ships.set(key, guildId);
    const guildIdx = Number(BigInt(guildId) % 1000n);
    if (!guildIdx) return null;
    if (guildIdx === city.guildIdx) continue;
    if (!attackers.has(guildIdx) || guilds.has(guildIdx) && guilds.get(guildIdx) !== guildId) return null;
    guilds.set(guildIdx, guildId);
    attackCount++;
    if (guildId === snapshot.guildId) alliedCount++;
  }
  // 明细可能只覆盖地图的一部分，必须对齐服务器的普通与优先进攻队列总数。
  return attackCount === total ? alliedCount : null;
}

// 同一玩家的同号舰队只计一次；本人列表优先，可撤销地图里尚未更新的旧行军。
export function alliedCityMarches(client, playerId, guildId, worldFleets, ownFleets, now) {
  if(!Array.isArray(worldFleets)||!Array.isArray(ownFleets)||!playerId||!guildId)return null;
  const watcher=watchTreasureTravel(client);
  watcher.ingest(worldFleets);
  const destinations=new Map();
  for(const f of watcher.cityMarches()){
    if(f.playerId!==playerId && f.guildId===guildId && !exactAutomationId(f.uid))
      destinations.set(f.playerId+':'+f.buildingId,f.targetCityId);
  }
  for(const f of ownFleets){
    if(f.owner?.playerId && exactAutomationId(f.owner.playerId)!==playerId)continue;
    if(f.state===2 && f.targetCityId>0 && f.moveEndTs>now && !exactAutomationId(f.treasureLootUid))
      destinations.set(playerId+':'+f.buildingId,f.targetCityId);
  }
  const counts=new Map();
  for(const id of destinations.values())counts.set(id,(counts.get(id)||0)+1);
  return counts;
}

export async function readCityWar(client, protocol, config, player, preferences, { mapLoader = loadMapAsset, cityId = null, assignmentOnly = false } = {}) {
  const now = nowOf(client), worldId = exactAutomationId(player?.worldId), guildId = exactAutomationId(player?.guildId);
  const scenarioId = integer(player?.scenarioId, 1) ? player.scenarioId : 1;
  const snapshot = { now, worldId, guildId, playerId: exactAutomationId(player?.playerId), scenarioId,
    guildIdx: guildId ? Number(BigInt(guildId) % 1000n) : 0, nativeLimit: null, fuel: null,
    startTime: null, endTime: null, inWindow: false, fleets: [], targets: [], defenceTargets: [], buildings: [], repairs: {}, notes: [], reason: '',
    attackDura: rows(config, 'WorldParamCfg').find(row => row.paramName === '攻城战消耗耐久')?.paramValue };
  const required = rows(config, 'ModuleOpenCfg').find(row => row.moduleId === '世界')?.playerLevel;
  if (!integer(required, 1) || !integer(player?.level, 1) || player.level < required) { snapshot.reason = '尚未满足世界玩法开放等级'; return snapshot; }
  if (!worldId || !snapshot.guildIdx || !snapshot.playerId) { snapshot.reason = '无法确认角色、区服或联盟身份'; return snapshot; }
  const season = Number(BigInt(worldId) / 1000000n % 1000n);
  const days = rows(config, 'GameplayOpenCfg').find(row => row.gameplay === '国战')?.openDays;
  const openDays = Array.isArray(days) && season > 0 ? days[Math.min(season, days.length) - 1] : null;
  const openingReason = !integer(openDays, 1) || !integer(player.worldOpenTime, 1) || player.worldOpenTime > now
    ? '无法确认城战赛季及开服条件'
    : day(now) - day(player.worldOpenTime) + 1 < openDays ? '当前赛季尚未到城战开放日' : '';
  if (openingReason && cityId === null) { snapshot.reason = openingReason; return snapshot; }
  const vip = rows(config, 'VipLevelCfg').find(row => row.level === player.vip?.vipLevel);
  const effect = vip?.effects?.find(row => row[0] === '每日城战委任次数');
  if (vip) snapshot.nativeLimit = effect ? effect[1] : 0;
  const get = async (request, body = {}) => {
    const response = request.replace(/Request$/, 'Response');
    if (!protocol?.[request] || !protocol?.[response]) throw new Error('当前协议缺少' + request);
    return client.request(request, body, response, 8000);
  };
  try {
    const warRead = get('WarDeclarationRequest');
    const optionalCityRead = name => cityId === null ? get(name) : get(name).catch(() => null);
    const [war, world, fleetReply, water, bag, guild, merge] = await Promise.all([
      cityId === null ? warRead : warRead.catch(() => null), get('WorldInfoRequest', { screenCenter: { x: 0, y: 0 } }),
      assignmentOnly ? null : optionalCityRead('MyFleetsRequest'), get('OnWaterRequest'), assignmentOnly ? null : optionalCityRead('AllItemRequest'),
      get('GuildInfoRequest'), get('UniteWorldsPlanRequest'),
    ]);
    if (![world?.cities, water?.building, merge?.worldIds].every(Array.isArray) ||
      cityId === null && ![war?.declarations, fleetReply?.fleets, bag?.items].every(Array.isArray)) throw new Error('城战、城市、舰队、建筑或库存数据不完整');
    if (exactAutomationId(guild.guild?.guildId) !== guildId || exactAutomationId(player.guildId) !== guildId) throw new Error('联盟身份已变化');
    snapshot.fleets = Array.isArray(fleetReply?.fleets) ? fleetReply.fleets : [];
    snapshot.buildings = water.building;
    snapshot.fuel = cityWarFuel(bag);
    snapshot.startTime = war?.startTime ?? null; snapshot.endTime = war?.endTime ?? null;
    const validWindow = integer(snapshot.startTime, 1) && integer(snapshot.endTime, snapshot.startTime + 1);
    snapshot.inWindow = validWindow && now >= snapshot.startTime && now < snapshot.endTime;
    const merging = (merge.matchMaking || (merge.worldIds.length && merge.executeTs > 0))
      && (now >= (merge.executeTs ?? 0) - 3600 || day(now) === day(merge.executeTs));
    const cityTable = scenarioId + '_CityCfg', costTable = scenarioId + '_AttackCityConsumeCfg';
    const cities = rows(config, cityTable), costs = rows(config, costTable);
    const refresh = '请先在游戏中进入对应地图，再同步配置并重启控制台';
    const home = cities.find(row => row.guildIndex === snapshot.guildIdx);
    let map;
    if (cityId !== null) {
      const definition = cities.find(row => row.id === cityId);
      const live = world.cities.filter(row => row.id === cityId);
      if (definition && live.length === 1 && integer(live[0].guildIdx)) {
        if (!assignmentOnly) map = await mapLoader(scenarioId, config?.resources);
        const blackWater = world.blackWaterId && world.blackWaterId !== '0'
          ? map?.pollutionData?.find(row => row.id === world.blackWaterId)?.citys ?? null : [];
        const neighbors = map?.cityInfo?.[cityId]?.neighbors;
        snapshot.mapCity = { id: cityId, name: definition.name || '城市' + cityId, owner: live[0].guildIdx,
          capital: definition.guildIndex > 0, level: definition.level, season, merging: !!merging,
          title: integer(guild.myTitle, 1) ? guild.myTitle : world.myGuildTitle,
          declarations: Array.isArray(war?.declarations) ? war.declarations : null,
          openingReason, blackWater,
          neighbors: Array.isArray(neighbors) ? world.cities.filter(row => neighbors.includes(row.id)) : null };
      }
    }
    if (merging) throw new Error('合服匹配或执行期间暂停城战接续');
    if (openingReason) throw new Error(openingReason);
    if (!Array.isArray(war?.declarations) || !validWindow) throw new Error('服务器未返回有效城战时间');
    if (assignmentOnly) return snapshot;
    if (!Array.isArray(cities) || !cities.length) throw new Error('缺少场景 ' + scenarioId + ' 城市表 ' + cityTable + '。' + refresh);
    if (!Array.isArray(costs) || !costs.length) throw new Error('缺少场景 ' + scenarioId + ' 行军费用表 ' + costTable + '。' + refresh);
    if (!home) throw new Error('场景 ' + scenarioId + ' 的 ' + cityTable + ' 缺少联盟 ' + snapshot.guildIdx + ' 的主城。' + refresh);
    snapshot.homeCityId = home.id;
    map ??= await mapLoader(scenarioId, config?.resources);
    const marches=alliedCityMarches(client,snapshot.playerId,snapshot.guildId,world.fleets,fleetReply?.fleets,now);
    const origins = new Set([home.id, ...snapshot.fleets.map(f => f.cityId).filter(id => integer(id,1))]);
    for (const declaration of war.declarations) {
      if (declaration.attackGuildIdx !== snapshot.guildIdx) continue;
      const live = world.cities.find(row => row.id === declaration.cityId), definition = cities.find(row => row.id === declaration.cityId);
      if (!live || !definition) { snapshot.notes.push('宣战城市' + declaration.cityId + '的状态或场景配置未取得'); continue; }
      if (live.guildIdx === snapshot.guildIdx || live.guildIdx !== declaration.defenceGuildIdx) continue;
      const petrol = cityPetrolCost(map, home.id, live.id, costs);
      if (!integer(petrol, 1)) { snapshot.notes.push((definition.name || '城市' + live.id) + '的行军汽油费用未确认'); continue; }
      const declarations = war.declarations.filter(row => row.cityId === live.id);
      const attackers = new Set(declarations.map(row => row.attackGuildIdx));
      const jointAttack = attackers.size > 1;
      let alliedQueue = null, alliedCount = null, countReason = '';
      if (!integer(live.attackFleetNum) || !integer(live.priorityAtkFleetNum) || !Array.isArray(live.battlePoints)) countReason = '本联盟进攻队列数据未确认';
      else if (jointAttack && declarations.some(row => row.defenceGuildIdx !== live.guildIdx ||
          !integer(row.attackGuildIdx, 1) || row.attackGuildIdx > 999 || row.attackGuildIdx === live.guildIdx)) {
        countReason = '多联盟共同进攻，宣战归属未确认';
      }
      else {
        const total = live.attackFleetNum + live.priorityAtkFleetNum;
        alliedQueue = jointAttack ? alliedAttackQueue(live, attackers, world.fleets, snapshot, total) : total;
        const fighting = live.battlePoints.filter(point => point.leftFighter && !point.leftFighter.isNpc);
        if (alliedQueue === null) countReason = '多联盟共同进攻，排队明细与攻方队列总数无法核对';
        else if (fighting.some(point => !attackers.has(point.leftFighter.guildIdx))) countReason = '进攻方身份已变化，等待重新核对';
        else alliedCount = alliedQueue + fighting.filter(point => point.leftFighter.guildIdx === snapshot.guildIdx).length;
      }
      snapshot.targets.push({ id: live.id, ref: scenarioId + ':' + live.id, name: definition.name || '城市' + live.id,
        queued: alliedCount===null?null:alliedQueue, inbound:marches?(marches.get(live.id)||0):null,
        distanceFrom: Object.fromEntries([...origins].map(id => [id,cityDistance(map,id,live.id)])),
        owner: live.guildIdx, petrol, assemble: war.assembleCityId === live.id, alliedCount, countReason });
    }
    const defenceCities = new Map();
    for (const { attackGuildIdx, defenceGuildIdx, cityId } of war.declarations) {
      if (defenceGuildIdx !== snapshot.guildIdx || attackGuildIdx === snapshot.guildIdx || !integer(attackGuildIdx, 1) || !integer(cityId, 1)) continue;
      if (!defenceCities.has(cityId)) defenceCities.set(cityId, new Set());
      defenceCities.get(cityId).add(attackGuildIdx);
    }
    for (const [id, attackers] of defenceCities) {
      const live = world.cities.find(row => row.id === id), definition = cities.find(row => row.id === id);
      if (!live || !definition) { snapshot.notes.push('受攻城市' + id + '的状态或场景配置未取得'); continue; }
      if (live.guildIdx !== snapshot.guildIdx) continue;
      if (!integer(map.cityInfo?.[id]?.gridIdx)) { snapshot.notes.push('受攻城市' + id + '的地图坐标未同步'); continue; }
      const queued = integer(live.defenceFleetNum) && integer(live.priorityDefFleetNum) ? live.defenceFleetNum + live.priorityDefFleetNum : null;
      const fighters = Array.isArray(live.battlePoints) ? live.battlePoints.filter(point => point.rightFighter && !point.rightFighter.isNpc) : null;
      const alliedCount = queued !== null && fighters?.every(point => point.rightFighter.guildIdx === snapshot.guildIdx) ? queued + fighters.length : null;
      // 游戏客户端到本盟城市的移动不收出征汽油，维修仍计入城战预算。
      snapshot.defenceTargets.push({ id, ref: scenarioId + ':' + id, name: definition.name || '城市' + id, owner: live.guildIdx,
        defence: true, attackers: [...attackers], queued, inbound: marches ? marches.get(id) ?? 0 : null, alliedCount,
        countReason: alliedCount === null ? '本联盟防守队列或交战数据未确认' : '', petrol: 0, assemble: war.assembleCityId === id,
        distanceFrom: Object.fromEntries([...origins].map(origin => [origin, cityDistance(map, origin, id)])) });
    }
    for (const id of preferences?.fleetIds ?? []) {
      const fleet = snapshot.fleets.find(row => row.buildingId === id);
      if (!preferences.autoRepair || !fleet || fleet.state !== 1 || !(fleet.durability < fleet.maxDura)) continue;
      try { snapshot.repairs[id] = await get('FleetRepairParamRequest', { buildingId: id }); }
      catch (error) { snapshot.repairs[id] = { error: error.message }; }
    }
  } catch (error) { snapshot.reason = '城战状态未确认：' + error.message; }
  return snapshot;
}

function fleetGate(fleet, snapshot) {
  const building = snapshot.buildings.find(row => row.buildingId === fleet.buildingId);
  if (!fleetNo(fleet.buildingId) || !(building?.level > 0)) return '远征船尚未建成或无法识别';
  if (!(building.fleet?.formation?.heroPositions ?? []).some(row => row.heroId)) return '请先保存舰队英雄编队';
  if (fleet.owner && exactAutomationId(fleet.owner.playerId) !== snapshot.playerId) return '舰队归属不符';
  if (fleet.state !== 1) return '舰队' + stateName(fleet);
  if (fleet.treasureLootUid > 0) return '舰队正在参与巨轮';
  if (fleet.curGridIdx > 0) return '舰队驻守在外';
  if (fleet.chipWar?.rewardTs > 0) return '舰队仍有矿场任务';
  if (!integer(fleet.durability) || !integer(fleet.maxDura, 1) || fleet.durability > fleet.maxDura) return '无法确认舰队耐久';
  return '';
}

function nativeGate(fleet, snapshot, nativeCount) {
  if (nativeCount === 0) return '';
  // -1 沿用账号 VIP 委任额度：用满后再由工具接续。
  if (nativeCount === -1) {
    if (!fleet.autoFight || !integer(fleet.autoFight.todayTimes)) return '无法确认今日原生委任次数';
    if (!integer(snapshot.nativeLimit, 1)) return snapshot.nativeLimit === 0 ? '原生舰队委任尚未解锁' : '无法确认账号委任额度';
    if (fleet.autoFight.todayTimes < snapshot.nativeLimit) return '原生委任尚余 ' + (snapshot.nativeLimit - fleet.autoFight.todayTimes) + ' 次，暂不接续';
    return '';
  }
  if (!integer(nativeCount,1)) return '原生委任次数设置无效';
  if (!fleet.autoFight || !integer(fleet.autoFight.todayTimes)) return '无法确认今日原生委任次数';
  if (!integer(snapshot.nativeLimit, 1)) return snapshot.nativeLimit === 0 ? '原生舰队委任尚未解锁' : '无法确认账号委任额度';
  if (nativeCount > snapshot.nativeLimit) return '设置的委任次数超过账号额度';
  if (fleet.autoFight.todayTimes < nativeCount) return '原生委任尚余 ' + (nativeCount - fleet.autoFight.todayTimes) + ' 次，暂不接续';
  return '';
}

export function cityWarTargetSelected(preferences, target, fleetId) {
  if (fleetId !== undefined) {
    preferences = cityWarFleetPreferences(preferences, fleetId);
    if (!(target.defence ? canDefend(preferences, fleetId) : canAttack(preferences, fleetId))) return false;
  }
  const mode = target.defence ? preferences.defenceTargetMode : preferences.targetMode;
  const refs = target.defence ? preferences.defenceCityRefs : preferences.cityRefs;
  return (mode ?? 'alliance') === 'alliance' || (mode === 'selected' && !!refs?.includes(target.ref));
}

export function cityWarReservedFleets(snapshot, settings, now = snapshot?.now) {
  settings = cityWarSettingsForWindow(settings, snapshot, now);
  const p = settings?.cityWar;
  if (!cityWarEnabled(settings) || !p.reserveDuringWar || snapshot?.reason || !(snapshot?.startTime <= now && now < snapshot.endTime)) return [];
  return p.fleetIds.filter(id => (snapshot.targets ?? []).some(target => cityWarTargetSelected(p, target, id)) ||
    (snapshot.defenceTargets ?? []).some(target => cityWarTargetSelected(p, target, id)));
}

export function reserveCityWarFleets(client, preferences, snapshot, ids) {
  const expiry = Date.now() + Math.max(60000, (preferences.checkEverySeconds ?? 15) * 2000);
  const end = !snapshot.reason && integer(snapshot.endTime, 1)
    ? snapshot.endTime * 1000 - (client.serverClockOffsetMs || 0) : Infinity;
  const reasons = new Map(ids.map(id => [id, cityWarStandbyReason(snapshot, id)]));
  reserveDispatch(client, 'cityWar', ids, Math.min(expiry, end), reasons);
}

function cityWarStandbyReason(snapshot, id) {
  const reason = snapshot.reason || snapshot.fleets?.find(row => row.buildingId === id)?.reason;
  return reason ? '城战待命 · ' + reason : '舰队预留给城战时段';
}

export async function refreshCityWarReservations(client, protocol, config, player, getSettings) {
  const preferenceStamp = p => JSON.stringify([p, cityWarFleetAssignments(p)]);
  const settings=getSettings(),p=settings?.cityWar,stamp=preferenceStamp(p);
  const actor=[player?.worldId,player?.playerId].map(exactAutomationId),epoch=client.connectionEpoch;
  if(!cityWarEnabled(settings)||!p.reserveDuringWar){reserveDispatch(client,'cityWar',[]);return;}
  const snapshot=await readCityWar(client,protocol,config,player,p);
  if(client.connected===false||client.connectionEpoch!==epoch||preferenceStamp(getSettings()?.cityWar)!==stamp
    ||actor.some((id,i)=>id!==exactAutomationId(i?player?.playerId:player?.worldId)))
    throw Object.assign(new Error('城战预留检查期间状态已变化，取消本次派遣'),{notSent:true});
  const ids = snapshot.reason ? eligibleWarFleets(p) : cityWarReservedFleets(snapshot, settings, nowOf(client));
  reserveCityWarFleets(client, p, snapshot.reason ? snapshot : planCityWar(snapshot, settings), ids);
}

export function readCityWarPlanRecords(ledger, snapshot, settings) {
  const current = cityWarSettingsForWindow(settings, snapshot);
  const fleetIds = snapshot.inWindow && !snapshot.reason && cityWarEnabled(current) ? current.cityWar.fleetIds : [];
  return readFleetPlanRecords(ledger, snapshot.worldId, fleetIds, { prefixes:['cityWar:' + snapshot.worldId + ':'] });
}

export function planCityWar(snapshot, settings, { usage = { counters: {} }, keys = {}, pendingPetrol = 0, fleetBlocker } = {}) {
  keys=recordsInWorld(keys,snapshot.worldId);
  settings = cityWarSettingsForWindow(settings, snapshot);
  const p = settings?.cityWar;
  const plan = { actions: [], nativeOff: [], notes: [], reservedFleetIds: [], fleets: [], targets: snapshot.targets, nativeLimit: snapshot.nativeLimit,
    defenceTargets: snapshot.defenceTargets ?? [], defenceReservedFleetIds: [], startTime: snapshot.startTime, endTime: snapshot.endTime,
    fuel: snapshot.fuel, inWindow: snapshot.inWindow, reason: snapshot.reason };
  const currentKeys = Object.entries(keys).filter(([key, value]) => key.startsWith('cityWar:' + snapshot.worldId + ':') && !value.expired);
  for (const [, record] of currentKeys) if (!record.confirmed && record.details?.buildingId) plan.reservedFleetIds.push(record.details.buildingId);
  if (!p) return plan;
  for (const id of p.fleetIds) {
    const fleet = snapshot.fleets.find(row => row.buildingId === id);
    const native = fleet?.autoFight;
    plan.fleets.push({ buildingId: id, role: cityWarFleetRole(p, id), name: nameOf(id), state: fleet ? stateName(fleet) : '未取得',
      nativeOn: native && Object.hasOwn(native, 'isOn') && typeof native.isOn === 'boolean' ? native.isOn : null,
      used: native && Object.hasOwn(native, 'todayTimes') && integer(native.todayTimes) ? native.todayTimes : null,
      limit: snapshot.nativeLimit, durability: fleet?.durability, maxDura: fleet?.maxDura, reason: fleet ? fleetGate(fleet, snapshot) : '未取得舰队状态' });
  }
  if (!cityWarEnabled(settings)) plan.notes.push('城战接续未开启');
  if (snapshot.reason) plan.notes.push(snapshot.reason);
  plan.notes.push(...snapshot.notes);
  const fleetWait = (view, reason) => {
    view.reason = reason;
    plan.notes.push(view.name + '：' + reason);
  };
  if (!cityWarEnabled(settings) || snapshot.reason) return plan;
  if (!snapshot.inWindow) {
    plan.notes.push('当前不在服务器城战时段');
    for (const view of plan.fleets) view.reason ||= '当前不在服务器城战时段';
    return plan;
  }
  const selectedByFleet = row => p.fleetIds.some(id => cityWarTargetSelected(p, row, id));
  const attackTargets = p.enabled ? snapshot.targets : [];
  const fewest = p.targetPriority === 'fewestAllied';
  plan.defenceTargets = plan.defenceTargets.filter(row => p.defenceEnabled ? selectedByFleet(row) : cityWarTargetSelected(p, row));
  const defenceTargets = p.defenceEnabled ? plan.defenceTargets : [];
  const fewestDefence = p.defenceTargetPriority === 'fewestAllied';
  const targetsByFleet = new Map();
  const countNotes = new Set();
  for (const { buildingId: id } of plan.fleets) {
    const fleet = snapshot.fleets.find(row => row.buildingId === id);
    const origin = fleet?.cityId || snapshot.homeCityId;
    let attack = attackTargets.filter(row => row.id !== fleet?.cityId && cityWarTargetSelected(p, row, id));
    let defence = defenceTargets.filter(row => row.id !== origin && Number.isFinite(row.distanceFrom?.[origin]) && cityWarTargetSelected(p, row, id));
    // 先按每队职责和指定范围收窄，队数只用于同一方向的多个目标之间比较。
    const compareAttack = fewest && new Set(attack.map(row => row.id)).size > 1;
    const compareDefence = fewestDefence && defence.length > 1;
    if (compareAttack) attack = attack.filter(row => {
      if (!integer(row.alliedCount)) countNotes.add(row.name + '：' + (row.countReason || '本联盟进攻/排队数量未确认') + '，按人数比较时跳过此城');
      if (row.inbound === null) countNotes.add('本盟路途舰队未同步，等待重新核对');
      return integer(row.alliedCount) && integer(row.inbound);
    });
    if (compareDefence) defence = defence.filter(row => {
      if (integer(row.alliedCount) && integer(row.inbound)) return true;
      countNotes.add(row.name + '：本盟防守或在途数量未确认，按人数比较时跳过此城');
      return false;
    });
    targetsByFleet.set(id, { fleet, origin, attack, defence, compareAttack, compareDefence });
  }
  plan.notes.push(...countNotes);
  // 把本人已在途和本次已安排的舰队纳入分配，避免同一轮将所有队伍都挤向同一处。
  const assigned = new Map();
  const defenceAssigned = new Map();
  const queue = row => row.alliedCount + row.inbound + (assigned.get(row.id) ?? 0);
  const reservations = cityWarReservedFleets(snapshot, settings);
  plan.reservedFleetIds.push(...reservations);
  plan.reservedFleetIds = [...new Set(plan.reservedFleetIds)];
  plan.defenceReservedFleetIds = reservations.filter(id => targetsByFleet.get(id)?.defence.length);
  if (![...targetsByFleet.values()].some(({ attack, defence }) => attack.length || defence.length)) {
    if (p.enabled) plan.notes.push('没有符合选择的本联盟有效宣战目标');
    if (p.defenceEnabled) plan.notes.push('当前防守范围内没有可执行的受宣战目标');
    for (const view of plan.fleets) view.reason ||= '当前职责没有可执行目标';
    return plan;
  }
  if (!integer(snapshot.fuel) || !integer(pendingPetrol)) {
    plan.notes.push('无法确认汽油及未决预算');
    for (const view of plan.fleets) view.reason ||= '无法确认汽油及未决预算';
    return plan;
  }
  let fuel = snapshot.fuel - pendingPetrol, spent = usage.counters.cityWarPetrol ?? 0, dispatches = usage.counters.cityWarDispatches ?? 0;
  if (![spent, dispatches].every(n => integer(n))) { plan.notes.push('城战当日用量记录异常'); return plan; }
  for (const view of plan.fleets) {
    const id = view.buildingId;
    const { fleet, origin, attack: available, defence, compareAttack, compareDefence } = targetsByFleet.get(id);
    let reason = view.reason || fleetBlocker?.(id);
    if(!reason&&Object.values(keys).some(r=>r.details?.kind==='worldBoss'&&r.details.buildingId===id&&r.details.active!==false))reason='世界Boss挑战尚未结束或结果待确认';
    if (!reason && Object.entries(keys).some(([key,r])=>key.startsWith('radar-send:'+snapshot.worldId+':') && r.details?.buildingId===id && r.details.active!==false)) reason='联盟情报尚在执行或结果待确认';
    if (!reason && Object.entries(keys).some(([key,r])=>key.startsWith('pirate-first:'+snapshot.worldId+':') && !r.expired && r.details?.buildingId===id && r.details.active!==false && !['won','lost'].includes(r.details.outcome))) reason='海盗首杀结果待确认，暂不接续出战或维修';
    if (!reason && Object.hasOwn(keys, keyOf(snapshot.worldId, id))) reason = '前次城战任务尚在执行或待确认';
    if (!reason && Object.entries(keys).some(([key, record]) => key.startsWith('treasure:' + snapshot.worldId + ':') && key.endsWith(':' + fleetNo(id)) && !record.confirmed && !record.expired)) reason = '巨轮派遣结果待确认，暂不接续出战或维修';
    if (!reason && keys['treasureRepair:' + snapshot.worldId + ':' + fleetNo(id)]?.confirmed === false && !keys['treasureRepair:' + snapshot.worldId + ':' + fleetNo(id)]?.expired) reason = '巨轮维修结果待确认，暂不接续出战或维修';
    if (!reason) reason = fleetRecordReason(keys,id);
    if (!reason && dispatches >= p.dailyDispatchLimit) reason = '已达今日工具接续出征上限';
    if (reason) { fleetWait(view, reason); continue; }
    const fleetSettings = cityWarFleetPreferences(p, id);
    const originalOrder = (a,b) => fleetSettings.targetMode === 'selected'
      ? fleetSettings.cityRefs.indexOf(a.ref) - fleetSettings.cityRefs.indexOf(b.ref)
      : Number(b.assemble) - Number(a.assemble) || a.petrol - b.petrol || a.id - b.id;
    let choices = available;
    if (compareAttack && available.length) {
      const minimum = Math.min(...available.map(queue));
      choices = available.filter(row => queue(row) - minimum < 10);
      const distance = row => row.distanceFrom?.[origin] ?? Infinity;
      choices.sort((a,b) => distance(a) - distance(b) || queue(a) - queue(b) || originalOrder(a,b));
    } else choices.sort(originalOrder);
    let defend = defence;
    const defenceOrder = (a, b) => fleetSettings.defenceTargetMode === 'selected'
      ? fleetSettings.defenceCityRefs.indexOf(a.ref) - fleetSettings.defenceCityRefs.indexOf(b.ref)
      : Number(b.assemble) - Number(a.assemble) || a.distanceFrom[origin] - b.distanceFrom[origin] || a.id - b.id;
    if (compareDefence && defend.length) {
      const count = row => row.alliedCount + row.inbound + (defenceAssigned.get(row.id) ?? 0);
      const minimum = Math.min(...defend.map(count));
      defend = defend.filter(row => count(row) - minimum < 10);
      defend.sort((a, b) => a.distanceFrom[origin] - b.distanceFrom[origin] || count(a) - count(b) || defenceOrder(a, b));
    } else defend.sort(defenceOrder);
    const target = choices[0] ?? defend[0];
    if (!target) {
      fleetWait(view, '当前职责没有可执行目标');
      continue;
    }
    const takeOver = target.defence === true && p.defenceTakeover === true;
    const nativeSwitch = fleet.autoFight?.isOn;
    if (!takeOver) reason = nativeGate(fleet, snapshot, p.nativeCount ?? 0);
    else if (snapshot.nativeLimit !== 0 && typeof nativeSwitch !== 'boolean') reason = '原生委任开关未同步，等待确认本队状态';
    if (reason) { fleetWait(view, reason); continue; }
    if (!integer(snapshot.attackDura, 1)) { fleetWait(view, '无法确认城战耐久消耗'); continue; }
    const minimumDurability = Math.max(Math.ceil(fleet.maxDura * p.repairBelowPercent / 100), snapshot.attackDura);
    const durability = '耐久 ' + fleet.durability + '/' + fleet.maxDura + '，出战门槛 ' + minimumDurability;
    const needsRepair = fleet.durability < minimumDurability;
    let cost, request, body, kind;
    if (needsRepair) {
      if (!p.autoRepair) { fleetWait(view, durability + ' · 自动维修已关闭'); continue; }
      const repair = snapshot.repairs[id];
      if (!(Number.isFinite(repair?.unitRepairCost) && repair.unitRepairCost > 0 && Number.isFinite(repair.unitRepairTime) && repair.unitRepairTime > 0)) { fleetWait(view, durability + ' · 未取得有效维修报价'); continue; }
      cost = Math.ceil((fleet.maxDura - fleet.durability) * repair.unitRepairCost);
      if (!integer(cost, 1) || p.maxRepairCost > 0 && cost > p.maxRepairCost) { fleetWait(view, durability + ' · 完整维修费用超过单次上限'); continue; }
      kind = 'cityRepair'; request = 'RepairFleetRequest'; body = { buildingId: id };
    } else { cost = target.petrol; kind = 'cityDispatch'; request = 'MoveFleetsToCityRequest'; body = { buildingId: [id], cityId: target.id }; }
    if (fuel - cost < p.petrolReserve) { fleetWait(view, '汽油不足或会低于保留量'); continue; }
    if (p.dailyPetrolLimit > 0 && spent + cost > p.dailyPetrolLimit) { fleetWait(view, '会超过今日城战汽油预算'); continue; }
    if (takeOver && nativeSwitch === true) {
      plan.nativeOff.push({ buildingId:id, cityId:target.id });
      view.reason = '防守 ' + target.name + ' · 等待关闭原生委任';
      plan.notes.push(view.name + '：' + view.reason);
      continue;
    }
    plan.actions.push({ kind, request, body, buildingId: id, cityId: target.id, cost, ...(target.defence ? { defence: true } : {}),
      uniqueKey: keyOf(snapshot.worldId, id), beforeDurability: fleet.durability,
      label: view.name + (kind === 'cityRepair' ? '维修后继续城战' : (target.defence ? '接续防守' : '接续进攻') + target.name), costs: cost ? [{ id: '汽油', num: cost }] : [] });
    fuel -= cost; spent += cost;
    if (kind === 'cityDispatch') {
      dispatches++;
      const counts = target.defence ? defenceAssigned : assigned;
      counts.set(target.id, (counts.get(target.id) ?? 0) + 1);
    }
  }
  return plan;
}

function reconcile(snapshot,ledger,baseline,cityWarRead,readStartedAt){
 if(!snapshot.reason)settleFleetSnapshot(ledger,{worldId:snapshot.worldId,playerId:snapshot.playerId,guildId:snapshot.guildId,fleets:snapshot.fleets,now:snapshot.now,kinds:['cityRepair','cityDispatch','pirateFirst'],baseline,
  warOver:Number.isFinite(snapshot.endTime)&&snapshot.endTime>0&&snapshot.now>=snapshot.endTime,cityWarRead,readStartedAt});
}

async function closeDefenceNative(client, protocol, snapshot, id, enabled) {
  const request = 'SetFleetAutoFightRequest';
  if (!protocol[request]) return { note:'当前协议无法关闭原生委任' };
  const scope = JSON.stringify([snapshot.worldId, snapshot.playerId, snapshot.guildId, snapshot.startTime]);
  let attempt = nativeOffAttempts.get(client);
  if (attempt?.scope !== scope) {
    attempt = { scope, pending:new Set() };
    nativeOffAttempts.set(client, attempt);
  }
  if (attempt.pending.has(id)) return { note:'本场已尝试关闭原生委任，等待该队回读' };
  attempt.pending.add(id);
  try {
    await client.sendWatch(request, { buildingIds:[id], isOn:false }, { window:600, beforeSend:enabled });
    if (!enabled()) return { note:'关闭请求已发送，等待确认本队状态' };
    const reply = await client.request('MyFleetsRequest', {}, 'MyFleetsResponse', 8000);
    const fleets = reply?.fleets?.filter(row => row.buildingId === id) ?? [];
    if (fleets.length === 1 && fleets[0].autoFight?.isOn === false) return { confirmed:true, note:'已回读确认关闭原生委任' };
    return { note:'已发送关闭原生委任，等待确认本队状态' };
  } catch (error) {
    if (error.notSent) attempt.pending.delete(id);
    return { note:(error.notSent ? '未发送关闭原生委任' : error.prompt && error.request === request
      ? '关闭原生委任被拒绝' : '关闭原生委任结果待核对') + ' · ' + error.message };
  }
}

export async function runCityWar(client, protocol, config, player, { getSettings, ledger, enabled = () => true, mapLoader, onStep, beforeAction, canUseFleet = () => true, fleetBlocker } = {}) {
  if (!cityWarEnabled(getSettings?.()) || !enabled()) return { results: [], reservedFleetIds: [] };
  if (active.has(client)) return { results: [], reservedFleetIds: eligibleWarFleets(getSettings().cityWar), notes: ['城战检查正在进行'] };
  if (!ledger?.updateKeyDetails || !ledger?.releaseCompletedKey) throw new Error('缺少持久城战任务记录');
  active.add(client);
  const results = [];
  try {
    const read = async () => {
      const baseline = readFleetSettlementRecords(ledger, exactAutomationId(player.worldId)),
        readStartedAt = ledger.reservationNow?.(), epoch = client.connectionEpoch;
      const snapshot = await readCityWar(client, protocol, config, player, getSettings()?.cityWar, { mapLoader });
      if (client.connected && epoch === client.connectionEpoch && enabled())
        reconcile(snapshot, ledger, baseline, {client,war:snapshot,fuel:snapshot.fuel}, readStartedAt);
      return snapshot;
    };
    let snapshot = await read();
    const attackDura = rows(config, 'WorldParamCfg').find(row => row.paramName === '攻城战消耗耐久')?.paramValue;
    snapshot.attackDura = attackDura;
    const pending = () => { const p = ledger.pendingCounters(); return (p.cityWarPetrol ?? 0) + (p.treasurePetrol ?? 0) + (p.piratePetrol ?? 0) + (p.radarPetrol ?? 0) + (p.worldBossPetrol ?? 0) + (p.chipMinePetrol ?? 0) + (p.limitedBossPetrol ?? 0) + (p.resourceFieldPetrol ?? 0); };
    const makePlan = (base, settings = getSettings()) => planCityWar(base, settings, {
      usage:ledger.snapshot(), keys:readCityWarPlanRecords(ledger, base, settings), pendingPetrol:pending(), fleetBlocker,
    });
    const fleetAvailable = id => !fleetBlocker?.(id) && canUseFleet(id);
    let plan = makePlan(snapshot), takeoverConfirmed = false;
    const takeoverNotes = [];
    for (const proposed of plan.nativeOff) {
      if (!enabled() || !client.connected) break;
      if (!fleetAvailable(proposed.buildingId)) continue;
      const settings = getSettings(), version = defenceStateVersion(client), epoch = client.connectionEpoch;
      const fresh = await read();
      fresh.attackDura = attackDura;
      const eligible = makePlan(fresh).nativeOff.some(row => row.buildingId === proposed.buildingId && row.cityId === proposed.cityId);
      const allowed = () => client.connected && client.connectionEpoch === epoch && enabled() && getSettings() === settings
        && defenceStateVersion(client) === version && fleetAvailable(proposed.buildingId) && exactAutomationId(player.worldId) === fresh.worldId
        && exactAutomationId(player.playerId) === fresh.playerId && exactAutomationId(player.guildId) === fresh.guildId
        && nowOf(client) >= fresh.startTime && nowOf(client) < fresh.endTime;
      if (!eligible || !allowed()) continue;
      const result = await closeDefenceNative(client, protocol, fresh, proposed.buildingId, allowed);
      takeoverNotes.push(nameOf(proposed.buildingId) + '：' + result.note);
      takeoverConfirmed ||= result.confirmed === true;
    }
    if (takeoverConfirmed) {
      snapshot = await read();
      snapshot.attackDura = attackDura;
      plan = makePlan(snapshot);
    }
    plan.notes.unshift(...takeoverNotes);
    let remainingFuel = snapshot.fuel;
    for (const proposed of plan.actions) {
      if(!fleetAvailable(proposed.buildingId))continue;
      if (!enabled() || !cityWarEnabled(getSettings()) || !client.connected) break;
      const settings = getSettings(), version = defenceStateVersion(client), epoch = client.connectionEpoch;
      const preferences = JSON.stringify(settings.cityWar);
      const fresh = await read(); fresh.attackDura = snapshot.attackDura;
      fresh.fuel = Math.min(fresh.fuel, remainingFuel);
      const reviewedSettings = cityWarSettingsForWindow(settings, fresh);
      const reviewed = makePlan(fresh, reviewedSettings);
      const step = reviewed.actions.find(row => row.uniqueKey === proposed.uniqueKey && row.kind === proposed.kind && row.cityId === proposed.cityId
        && row.defence === proposed.defence && row.cost === proposed.cost);
      if (!step || !fleetAvailable(step.buildingId) || settings !== getSettings() || !enabled() || exactAutomationId(player.guildId) !== fresh.guildId) continue;
      const currentVip = rows(config, 'VipLevelCfg').find(row => row.level === player.vip?.vipLevel);
      const currentLimit = currentVip?.effects?.find(row => row[0] === '每日城战委任次数')?.[1];
      const takeover = step.defence && reviewedSettings.cityWar.defenceTakeover;
      if ((!takeover && settings.cityWar.nativeCount > 0 && currentLimit !== fresh.nativeLimit) || exactAutomationId(player.worldId) !== fresh.worldId ||
          nowOf(client) < fresh.startTime || nowOf(client) >= fresh.endTime) continue;
      const failure = rejected.get(client)?.get(step.uniqueKey);
      if (failure && failure.until > Date.now() && failure.signature === JSON.stringify(step.body)) continue;
      if (beforeAction) {
        await beforeAction(step);
        if (!enabled() || settings !== getSettings() || !client.connected) break;
      }
      const details = { kind: step.kind, buildingId: step.buildingId, cityId: step.cityId, beforeDurability: step.beforeDurability, sentAt: fresh.now,
        playerId: fresh.playerId, worldId: fresh.worldId, guildId: fresh.guildId, warStartTime: fresh.startTime, warEndTime:fresh.endTime,
        ...(step.defence ? { defence: true } : {}) };
      if (step.kind === 'cityDispatch') {
        details.fromCityId = fresh.fleets.find(row => row.buildingId === step.buildingId).cityId || fresh.homeCityId;
      }
      const ticket = ledger.reserve({ cityWarPetrol: step.cost, cityWarDispatches: step.kind === 'cityDispatch' ? 1 : 0, cityWarRepairs: step.kind === 'cityRepair' ? 1 : 0 },
        { cityWarPetrol: settings.cityWar.dailyPetrolLimit || undefined, cityWarDispatches: settings.cityWar.dailyDispatchLimit }, {}, { uniqueKey: step.uniqueKey, details });
      if (!enabled() || settings !== getSettings() || !client.connected) { ledger.cancel(ticket); break; }
      const sameConnection = () => client.connected && client.connectionEpoch === epoch
        && exactAutomationId(player.worldId) === details.worldId && exactAutomationId(player.playerId) === details.playerId
        && exactAutomationId(player.guildId) === details.guildId;
      let sendStartedAt = null, departureAt = null, departureConfirmed = false;
      const unsubscribe = step.kind === 'cityDispatch' ? watchFleetSpeed(client).subscribe(fleets => {
        if (sendStartedAt === null || departureAt !== null && departureAt >= sendStartedAt || !Array.isArray(fleets) || !sameConnection()) return;
        const own = fleets.filter(fleet => fleet?.buildingId === step.buildingId);
        if (own.length === 1) departureAt = cityDispatchDepartureAt(own[0], { ...details, sentAt:sendStartedAt }, nowOf(client));
      }) : null;
      const confirmDeparture = () => departureAt !== null && departureAt >= sendStartedAt && sameConnection()
        && ledger.resolveKey(step.uniqueKey, true, { ...details, moveStartTs:departureAt }, { expectedPendingId:ticket.id });
      let entry;
      try {
        await client.sendWatch(step.request, step.body, { window: 600, beforeSend: () => {
          const now = nowOf(client);
          const allowed = sameConnection() && enabled() && settings === getSettings() &&
            JSON.stringify(settings.cityWar) === preferences &&
            cityWarSettingsForWindow(settings, fresh, now) === reviewedSettings &&
            cityWarTargetSelected(reviewedSettings.cityWar, { ref: fresh.scenarioId + ':' + step.cityId, defence: step.defence }, step.buildingId)
            && now >= fresh.startTime && now < fresh.endTime
            && defenceStateVersion(client) === version && fleetAvailable(step.buildingId);
          if (allowed) sendStartedAt = now;
          return allowed;
        } });
        const baseline = readFleetSettlementRecords(ledger, fresh.worldId);
        const after = await client.request('MyFleetsRequest', {}, 'MyFleetsResponse', 8000);
        if (!sameConnection()) throw Error('连接或角色已变化，等待核对城战派遣状态');
        departureConfirmed = confirmDeparture();
        reconcile({ ...fresh, now: nowOf(client), fleets: after.fleets ?? [], reason: '' }, ledger, baseline);
        const record = ledger.keyRecord(step.uniqueKey);
        const confirmed = !record || record.confirmed;
        entry = { step, ok: confirmed, sent: true, status: confirmed ? 'confirmed' : 'unknown',
          note: confirmed ? (step.kind === 'cityRepair' ? '服务器已确认维修状态或耐久增加' : '服务器已确认舰队前往城战目标') : '请求已发送，结果待确认；保留汽油和舰队锁定' };
      } catch (error) {
        if (error.notSent) { ledger.cancel(ticket); continue; }
        if (error.prompt && error.request === step.request) {
          ledger.cancel(ticket);
          const failures = rejected.get(client) ?? new Map(); rejected.set(client, failures);
          failures.set(step.uniqueKey, { until: Date.now() + 300000, signature: JSON.stringify(step.body) });
          entry = { step, ok: false, status: 'rejected', error: error.message };
        } else if (departureConfirmed || confirmDeparture()) {
          entry = { step, ok:true, sent:true, status:'confirmed', note:'服务器舰队推送已确认出发' };
        } else entry = { step, ok: false, status: 'unknown', error: '结果未知，保留预算与舰队锁定：' + error.message };
      } finally { unsubscribe?.(); }
      results.push(entry); onStep?.(entry);
      if (entry.status !== 'rejected') remainingFuel -= step.cost;
      if (entry.status === 'unknown') break;
    }
    return { ...plan, results, remainingFuel };
  } finally { active.delete(client); }
}
