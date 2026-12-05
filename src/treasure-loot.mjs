import {fleetRecordReason,readFleetPlanRecords,miningFleetCanYield,recordDispatchDemand} from './fleet-availability.mjs';
import { inDailyWindows, nextDailyWindowStart } from './daily-time-windows.mjs';
import { readFleetSettlementRecords, recordsInWorld, settleFleetSnapshot, treasureDeparture } from './fleet-settlement.mjs';
import { fleetRepairMinutes, fleetSpeedKeySelection, fleetSpeedOrigin, planFleetSpeed, runFleetSpeed, sameFleetSpeed, watchFleetSpeed } from './fleet-speed.mjs';
// 万吨巨轮：读取实际状态后规划，派遣前再次核对；保存设置和预览均不发送游戏动作。
import { treasureRewardFilter } from './treasure-reward-filter.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { readGuildMembers } from './guild.mjs';
import { displayMaterial } from './config.mjs';
import {watchTreasureTravel,matchesFollowDeparture} from './treasure-follow.mjs';

const rows = (config, name) => config?.tables?.[name]?.data ?? [];
const integer = (value, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min && value <= max;
const serverNow = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
const dayNumber = seconds => Math.floor((seconds + 28800) / 86400);
const fleetNumber = id => /^([1-9]\d*)远征船$/.exec(id ?? '')?.[1];
const fleetName = id => '远征舰队 ' + (fleetNumber(id) ?? '?') + ' 队';
const requestName = 'TreasureLootSendFleetsRequest';
const inFlight = new WeakSet();

// 汽油与奖励数量在协议中是int64。仅接收可精确表示的非负数量；角色ID继续保留文本。
function exactQuantity(value) {
  if (integer(value)) return value;
  let amount;
  if (typeof value === 'bigint') amount = value;
  else if (typeof value === 'string' && /^\d+$/.test(value)) amount = BigInt(value);
  else if (value && integer(value.low, -2147483648, 4294967295) && integer(value.high, -2147483648, 4294967295)) {
    const bits = (BigInt(value.high >>> 0) << 32n) + BigInt(value.low >>> 0);
    amount = value.unsigned === true ? bits : BigInt.asIntN(64, bits);
  } else return null;
  return amount >= 0n && amount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(amount) : null;
}

export const treasureAutomationEnabled = settings => !!settings?.treasure?.enabled && (settings.treasure.autoJoin || settings.treasure.follow || settings.treasure.fallbackEnabled);
export function treasureCheckWindow(preferences, now) {
  const enabled = preferences?.checkWindowEnabled === true;
  const windows = preferences?.checkWindows ?? [];
  const open = !enabled || (windows.length > 0 && inDailyWindows(windows, now));
  return { enabled, open, nextAt:enabled ? nextDailyWindowStart(windows, now) : null };
}

export const treasureDispatchKey = (worldId, uid, buildingId) => `treasure:${worldId}:${uid}:${fleetNumber(buildingId)}`;
export const treasureFollowKey = (worldId, uid, buildingId) => `treasureFollow:${worldId}:${uid}:${fleetNumber(buildingId)}`;
export const treasureRepairKey = (worldId, buildingId) => `treasureRepair:${worldId}:${fleetNumber(buildingId)}`;
const homeIdle = fleet => fleet?.state === 1 && fleet.treasureLootUid === 0 && fleet.curGridIdx === 0 && !(fleet.chipWar?.rewardTs > 0);
const needsRepair = (fleet, preferences) => fleet.durability === 0 || fleet.durability * 100 < fleet.maxDura * preferences.minDurabilityPercent;
const canRepeat = (record, fleet, preferences) => record?.confirmed === true && !record.expired && preferences.repeatAttack === true && homeIdle(fleet);
const confirmedFollow = record => record?.confirmed === true && !record.expired &&
  ['treasureDispatch', 'treasureFollow'].includes(record.details?.kind) && ['departing', 'defending'].includes(record.details.followPhase);

function sameFollowShip(record, snapshot, target) {
  const details = record?.details;
  return !!details && integer(snapshot.nextRefreshTime, snapshot.now + 1) && integer(target.gridIdx, 1) &&
    details.nextRefreshTime === snapshot.nextRefreshTime && details.targetGridIdx === target.gridIdx &&
    details.treasureColor === target.color && details.playerId === snapshot.playerId && details.guildId === snapshot.guildId;
}

function isPreviousShip(record, snapshot, target) {
  const details = record?.details;
  if (!record?.confirmed || !details) return false;
  return (integer(details.targetGridIdx, 1) && integer(target.gridIdx, 1) && details.targetGridIdx !== target.gridIdx) ||
    (integer(details.treasureColor, 1) && details.treasureColor !== target.color) ||
    (integer(details.nextRefreshTime, 1) && integer(snapshot.nextRefreshTime, snapshot.now + 1) &&
      details.nextRefreshTime < snapshot.nextRefreshTime) ||
    (!integer(details.nextRefreshTime, 1) && integer(snapshot.waveStartedAt, 1) && integer(details.sentAt, 1) &&
      details.sentAt < snapshot.waveStartedAt);
}

function repeatFollowRecord(keys, snapshot, target, fleet, p) {
  if (!p.follow || p.followMode === 'eachTime' || !p.repeatAttack || !homeIdle(fleet)) return null;
  return [keys[treasureFollowKey(snapshot.worldId, target.uid, fleet.buildingId)],
    keys[treasureDispatchKey(snapshot.worldId, target.uid, fleet.buildingId)]]
    .find(record => confirmedFollow(record) && sameFollowShip(record, snapshot, target) && ((p.followPlayerIds ?? []).includes(record.details.followPlayerId) ||
      (p.followNames ?? []).includes(record.details.followName))) ?? null;
}

// 首次确认与每次派遣的占用记录分开，复派失败不会删除首次证据。
function rememberFollow(ledger, snapshot, target, buildingId, record) {
  if (!target || !confirmedFollow(record) || !sameFollowShip(record, snapshot, target)) return;
  const { worldId } = snapshot, { uid } = target;
  const key = treasureFollowKey(worldId, uid, buildingId), existing = ledger.keyRecord(key);
  const details = { ...record.details, kind: 'treasureFollow', worldId, uid, buildingId };
  if (existing?.confirmed) {
    if (!sameFollowShip(existing, snapshot, target) || existing.details.followPlayerId !== details.followPlayerId || existing.details.followName !== details.followName)
      ledger.updateKeyDetails(key, details);
  } else if (existing) ledger.resolveKey(key, true, details);
  else ledger.confirm(ledger.reserve({}, {}, {}, { uniqueKey: key, details }));
}

function treasureTypes(protocol, config) {
  const qualities = ['BLUE', 'PURPLE', 'ORANGE'];
  const colors = qualities.map(quality => protocol?.Color?.[quality]);
  const types = new Map();
  for (const [index, quality] of qualities.entries()) {
    const color = colors[index], configured = rows(config, 'TreasureLootCfg').filter(row => row.quality === quality);
    const name = configured[0]?.name;
    if (integer(color, 1) && colors.filter(value => value === color).length === 1
      && configured.length === 1 && typeof name === 'string' && name.trim()) types.set(color, { quality, name });
  }
  return types;
}

const regularType = (type,prefs) => type && (prefs?.useSelectedTypes ? prefs.shipTypes?.includes(type.quality) :
  prefs?.onlyTenThousand === false || type.quality === 'ORANGE');
const fallbackType = (type,prefs) => type && prefs?.fallbackEnabled && type.quality!=='ORANGE' && prefs.fallbackShipTypes?.includes(type.quality);
const fallbackOpen = (prefs,now) => !prefs.fallbackWindows?.length || inDailyWindows(prefs.fallbackWindows,now);

export function treasureTypeRestriction(type, preferences) {
  if (!type) return '货轮类型未能由游戏协议与配置共同确认';
  if (!regularType(type,preferences) && !fallbackType(type,preferences)) return preferences?.useSelectedTypes ? '货轮类型超出所选范围' : '已开启只抢万吨货轮，此货轮超出参与范围';
  return '';
}

function openingReason(config, player, now) {
  const required = rows(config, 'ModuleOpenCfg').find(row => row.moduleId === '世界宝藏')?.playerLevel;
  const worldId = exactQuantity(player?.worldId);
  const season = integer(worldId, 1) ? Math.floor(worldId / 1e6) % 1000 : 0;
  const days = rows(config, 'GameplayOpenCfg').find(row => row.gameplay === '世界宝藏')?.openDays;
  const openDays = Array.isArray(days) && season > 0 ? days[Math.min(season, days.length) - 1] : null;
  if (!integer(required, 1) || !integer(player?.level, 1)) return '无法确认巨轮的角色等级条件';
  if (player.level < required) return `万吨巨轮在角色 ${required} 级开放`;
  if (!integer(worldId, 1)) return '无法精确确认巨轮所在区服编号';
  if (!integer(season, 1)) return '无法从当前区服编号识别巨轮赛季';
  if (!integer(openDays, 1)) return `未取得第 ${season} 赛季的巨轮开放天数`;
  if (!integer(player?.worldOpenTime, 1)) return '登录信息缺少有效的区服开服时间';
  if (player.worldOpenTime > now) return '区服开服时间晚于服务器当前时间，暂不参与巨轮';
  if (dayNumber(now) - dayNumber(player.worldOpenTime) + 1 < openDays) return `当前赛季开服第 ${openDays} 天开放巨轮`;
  const guildId = exactAutomationId(player?.guildId);
  if (!guildId || BigInt(guildId) % 1000n === 0n) return '请先加入有货轮参与权限的联盟';
  if (!exactAutomationId(player?.playerId)) return '无法精确确认当前角色';
  return '';
}

async function readDiamonds(client) {
  const reply = await client.request('AllResourceRequest', {}, 'AllResourceResponse', 8000);
  const ruby = reply?.list?.filter(row => row.res === 4);
  return ruby?.length === 1 ? exactQuantity(ruby[0].amount) : null;
}

function treasureSnapshotCurrent(client, snapshot) {
  const { nextAt } = watchTreasureTravel(client).treasureWave();
  return nextAt === snapshot.observedRefreshTime && (!nextAt || nextAt > serverNow(client)) &&
    (!integer(snapshot.nextRefreshTime, 1) || snapshot.nextRefreshTime === nextAt);
}

export async function readTreasureLoot(client, protocol, config, player, { targetUid = null, preferences = null, opponentPreview = false } = {}) {
  const now = serverNow(client);
  const snapshot = { now, worldId: exactQuantity(player?.worldId), playerId: exactAutomationId(player?.playerId), nickname: player?.nickname,
    guildId: exactAutomationId(player?.guildId), guildIdx: 0, followMembers: [], targets: [], fleets: [], buildings: [], allUids: [],
    types: new Map(), typeByUid: new Map(),
    fuel: null, fuelPerFleet: null, diamonds: null, marchSpeedReason: '', repairSpeedReason: '', repairMinutes: null,
    todayRewardTimes: null, rewardLimit: null, nextRefreshTime: null, repairs: {}, travelers:[], reason: '', notes: [] };
  snapshot.reason = openingReason(config, player, now);
  if (snapshot.reason) return snapshot;
  snapshot.guildIdx = Number(BigInt(snapshot.guildId) % 1000n);
  const get = async (name, body = {}) => {
    const response = name.replace(/Request$/, 'Response');
    if (!protocol?.[name] || !protocol?.[response]) throw new Error('当前协议缺少 ' + name);
    return client.request(name, body, response, 8000);
  };
  const travel=watchTreasureTravel(client);
  const speedWatcher = preferences?.repairSpeedUp ? watchFleetSpeed(client) : null;
  const previewMarches = opponentPreview && preferences?.chasePreviewNames?.length && inDailyWindows(preferences.chasePreviewWindows, now);
  let stats, list, own, water, bag, guild, merge, world;
  try {
    [stats, list, own, water, bag, guild, merge, world] = await Promise.all([
      get('TreasureLootStatsRequest'), get('TreasureLootListRequest'), get('MyFleetsRequest'),
      get('OnWaterRequest'), get('AllItemRequest'), get('GuildInfoRequest'), get('UniteWorldsPlanRequest'),
      preferences?.follow || previewMarches ? get('WorldInfoRequest',{screenCenter:{x:0,y:0}}).catch(()=>{snapshot.notes.push('出发行军状态未同步，仅核对当前守军');return null;}) : null,
    ]);
  } catch (error) { snapshot.reason = '巨轮状态读取未完成：' + error.message; return snapshot; }
  if (world?.fleets) travel.ingest(world.fleets);
  snapshot.travelers = travel.current();
  if (preferences?.followMode === 'eachTime' || previewMarches) {
    const latest = Array.isArray(world?.fleets) ? world.fleets : [];
    const seenInWorld = snapshot.travelers.filter(fleet => latest.some(row => row.state === 2 &&
      row.buildingId === fleet.buildingId && exactAutomationId(row.owner?.playerId) === fleet.playerId &&
      row.moveStartTs === fleet.startedAt && row.targetGridIdx === fleet.targetGrid));
    if (preferences?.followMode === 'eachTime') snapshot.travelers = seenInWorld;
    if (previewMarches) snapshot.previewTravelers = seenInWorld;
  }
  if (![list?.treasure, own?.fleets, water?.building, bag?.items, merge?.worldIds].every(Array.isArray)) {
    snapshot.reason = '未取得完整的货轮、舰队、建筑、汽油或合服状态'; return snapshot;
  }
  if (exactAutomationId(guild?.guild?.guildId) !== snapshot.guildId || exactAutomationId(player.guildId) !== snapshot.guildId) {
    snapshot.reason = '联盟身份已变化，请稍后重新检查'; return snapshot;
  }
  if (rows(config, 'GuildTitleCfg').find(row => row.title === guild.myTitle)?.treasureLoot !== 1) {
    snapshot.reason = '当前联盟职务没有参与货轮的权限'; return snapshot;
  }
  if ((merge.matchMaking || (merge.worldIds.length && merge.executeTs > 0)) &&
      (now >= (merge.executeTs ?? 0) - 3600 || dayNumber(now) === dayNumber(merge.executeTs))) {
    snapshot.reason = '合服匹配或执行期间暂停巨轮出征'; return snapshot;
  }
  const fuelItem = bag.items.find(item => item.itemId === '汽油');
  snapshot.fuel = fuelItem ? exactQuantity(fuelItem.num) : 0;
  snapshot.fuelPerFleet = rows(config, 'WorldParamCfg').find(row => row.paramName === '进攻宝藏消耗汽油')?.paramValue;
  snapshot.rewardLimit = rows(config, 'TreasureLootParamCfg').find(row => row.paramName === '每日宝藏奖励次数')?.paramValue;
  snapshot.todayRewardTimes = stats?.todayRewardTimes;
  snapshot.nextRefreshTime = stats?.nextRefreshTime;
  const wave = travel.observeTreasureRefresh(snapshot.nextRefreshTime);
  snapshot.observedRefreshTime = wave.nextAt;
  snapshot.waveStartedAt = wave.startedAt;
  if (!treasureSnapshotCurrent(client, snapshot)) {
    snapshot.reason = '货轮正在刷新，等待新一轮状态同步'; return snapshot;
  }
  if (!integer(snapshot.fuel) || !integer(snapshot.fuelPerFleet, 1) || !integer(snapshot.rewardLimit, 1) || !integer(snapshot.todayRewardTimes)) {
    snapshot.reason = '无法确认汽油余额、出征费用或今日领奖次数'; return snapshot;
  }
  if(preferences?.follow && preferences.followPlayerIds?.length) {
    try { const roster=await readGuildMembers(client,config,player);if(roster.state==='member')snapshot.followMembers=roster.members; }
    catch(error){snapshot.notes.push('跟随名单身份补充读取未完成：'+error.message);}
    if(exactAutomationId(player.guildId)!==snapshot.guildId){snapshot.reason='读取跟随名单时联盟已变化';return snapshot;}
  }
  snapshot.buildings = water.building;
  // protobuf默认值可能仅存在于原型上；展开复制后必须显式保留这些状态字段。
  snapshot.fleets = own.fleets.map(fleet => ({ ...fleet, state: fleet.state, durability: fleet.durability, maxDura: fleet.maxDura,
    treasureLootUid: fleet.treasureLootUid, curGridIdx: fleet.curGridIdx,
    moveStartTs: fleet.moveStartTs, moveEndTs: fleet.moveEndTs, targetGridIdx: fleet.targetGridIdx,
    startGridIdx: fleet.startGridIdx, startCityId: fleet.startCityId, targetCityId: fleet.targetCityId, cityId: fleet.cityId,
    repairing: fleet.repairing,
    ownerPlayerId: fleet.owner ? exactAutomationId(fleet.owner.playerId) : null }));
  snapshot.allUids = list.treasure.filter(target => integer(target.uid, 1, 2147483647)).map(target => target.uid);
  snapshot.types = treasureTypes(protocol, config);
  const seen = new Set(), duplicates = new Set();
  for (const uid of snapshot.allUids) { if (seen.has(uid)) duplicates.add(uid); seen.add(uid); }
  // 同名响应不含请求uid，逐艘查询，避免并发串配参与者。
  for (const target of list.treasure) {
    const type = snapshot.types.get(target.color);
    if (seen.has(target.uid) && !duplicates.has(target.uid)) snapshot.typeByUid.set(target.uid, type);
    if (treasureTypeRestriction(type, preferences) || (targetUid !== null && target.uid !== targetUid)) continue;
    const item = { uid: target.uid, color: target.color, ownerGuildIdx: target.ownerGuildIdx, progress: target.progress,
      ownerFleetNum: target.ownerFleetNum,gridIdx:target.gridIdx,
      reward: Array.isArray(target.reward?.asset) ? target.reward.asset.map(asset => ({ id: asset?.id, num: exactQuantity(asset?.num) })) : null,
      defenders: [], rank: [], fighters: [], personalProgress: null, reason: '' };
    snapshot.targets.push(item);
    if (!integer(item.uid, 1, 2147483647) || duplicates.has(item.uid) || !integer(item.ownerGuildIdx, 0, 999) ||
        !integer(item.ownerFleetNum) || !integer(item.progress, 0, 100) || !Array.isArray(item.reward) || !item.reward.length ||
        item.reward.some(asset => typeof asset.id !== 'string' || !integer(asset.num, 1))) {
      item.reason = '货轮状态不完整或目标重复'; continue;
    }
    for (const fighter of [target.battlePoint?.leftFighter, target.battlePoint?.rightFighter]) {
      if (fighter && !fighter.isNpc && typeof fighter.name === 'string') item.fighters.push(fighter);
    }
    try {
      const [defence, ranking] = await Promise.all([
        get('TreasureLootDefenceRequest', { uid: item.uid }), get('TreasureLootRankRequest', { uid: item.uid }),
      ]);
      if (!Array.isArray(defence?.fleets) || !Array.isArray(ranking?.items)) throw new Error('缺少当前守军或排名');
      if (defence.fleets.some(member => !member.isNpc && (typeof member.name !== 'string' || !member.name || !integer(member.guildIdx, 1, 999)))) throw new Error('守军身份不完整');
      item.defenders = defence.fleets.map(member => ({ name: member.name, guildIdx: member.guildIdx, isNpc: member.isNpc === true,
        playerId:exactAutomationId(member.playerId) }));
      item.rank = ranking.items.map(member => ({ playerId: exactAutomationId(member.playerId), name: member.nickname, guildIdx: member.guildIdx, progress: member.progress }));
      if (item.rank.some(member => !member.playerId)) throw new Error('排名中的角色身份无法确认，未确认本人实际进度');
      const personal = item.rank.filter(member => member.playerId === snapshot.playerId);
      if (personal.length > 1 || (personal.length === 1 && !integer(personal[0].progress, 0, 100))) throw new Error('本人实际占领进度无效或重复');
      // RankResponse为该货轮完整排名、无分页；未参与者没有排名。只用实际progress，不用estProgress或联盟进度。
      item.personalProgress = personal.length ? personal[0].progress : 0;
      if (item.ownerGuildIdx > 0 && item.ownerFleetNum > 0 && !item.defenders.some(member => !member.isNpc && member.guildIdx === item.ownerGuildIdx)) throw new Error('占领联盟与当前守军不一致');
    } catch (error) { item.reason = '参与者核对未完成：' + error.message; }
  }
  for (const buildingId of snapshot.targets.some(target => !target.reason) ? preferences?.fleetIds ?? [] : []) {
    const fleet = snapshot.fleets.find(row => row.buildingId === buildingId);
    if (!preferences.autoRepair || !fleet || !homeIdle(fleet) || !integer(fleet.durability) || !integer(fleet.maxDura, 1) || !needsRepair(fleet, preferences)) continue;
    try { snapshot.repairs[buildingId] = await get('FleetRepairParamRequest', { buildingId }); }
    catch (error) { snapshot.repairs[buildingId] = { error: error.message }; }
  }
  if (preferences?.marchSpeedUp || preferences?.returnSpeedUp || preferences?.repairSpeedUp) {
    let walletReason = '';
    if (!protocol?.AllResourceRequest || !protocol?.AllResourceResponse) walletReason = '当前协议缺少钻石余额读取';
    else {
      snapshot.diamonds = await readDiamonds(client).catch(() => null);
      if (!integer(snapshot.diamonds)) walletReason = '钻石余额未同步';
    }
    snapshot.marchSpeedReason = walletReason || (!protocol?.SpeedUpFleetRequest ? '当前协议缺少行军加速' : '');
    snapshot.repairSpeedReason = walletReason || (!protocol?.SpeedUpRepairRequest ? '当前协议缺少维修加速' : '');
    snapshot.repairMinutes = speedWatcher?.repairMinutes() ?? null;
  }
  if (!treasureSnapshotCurrent(client, snapshot)) snapshot.reason = '货轮正在刷新，等待新一轮状态同步';
  return snapshot;
}

export function previewTreasureOpponents(snapshot, preferences, plan) {
  const names = preferences?.chasePreviewNames ?? [];
  if (!names.length) return null;
  const windows = preferences.chasePreviewWindows ?? [];
  const matches = [];
  const view = { windows, matches };
  if (!inDailyWindows(windows, snapshot.now)) return { ...view, reason: '当前不在对手预览时段' };
  if (snapshot.reason) return { ...view, reason: snapshot.reason };

  for (const name of names) {
    if (name === snapshot.nickname) continue;
    const sightings = [];
    for (const target of snapshot.targets) {
      if (target.reason) continue;
      for (const fleet of snapshot.previewTravelers ?? []) {
        if (fleet.name === name && fleet.guildId && fleet.guildId !== snapshot.guildId &&
            fleet.playerId !== snapshot.playerId && fleet.arriveAt > snapshot.now && snapshot.now - fleet.seenAt <= 45 &&
            (!snapshot.waveStartedAt || fleet.startedAt >= snapshot.waveStartedAt) &&
            integer(target.gridIdx, 1) && fleet.targetGrid === target.gridIdx && (!fleet.uid || fleet.uid === target.uid)) {
          sightings.push({ target, id: fleet.playerId, guild: fleet.guildId, phase: '前往货轮' });
        }
      }
      for (const member of target.defenders) {
        if (member.isNpc || member.name !== name || member.guildIdx === snapshot.guildIdx) continue;
        const identities = target.rank.filter(row => row.name === name && row.guildIdx === member.guildIdx);
        if (!identities.length) {
          sightings.push({ target, guild: 'idx:' + member.guildIdx, phase: '当前守军' });
        } else for (const row of identities) {
          if (row.playerId !== snapshot.playerId) sightings.push({ target, id: row.playerId, guild: 'idx:' + member.guildIdx, phase: '当前守军' });
        }
      }
    }
    const ids = new Set(sightings.map(row => row.id).filter(Boolean));
    // 同名无法消歧时仅给提示，不把对手归到某艘货轮。
    const guilds = new Set(sightings.map(row => row.guild.startsWith('idx:') ? row.guild.slice(4) : String(BigInt(row.guild) % 1000n)));
    if (ids.size > 1 || guilds.size > 1) {
      matches.push({ name, reason: '有同名角色，身份待核对' });
      continue;
    }
    for (const sighting of new Map(sightings.map(row => [row.target.uid + ':' + row.phase, row])).values()) {
      const planned = plan.targets.find(row => row.uid === sighting.target.uid);
      const offered = plan.actions.some(action => action.kind === 'treasureDispatch' && action.targetUid === sighting.target.uid);
      const reason = offered ? '符合当前常规派遣条件' :
        planned?.reason || plan.dispatchBlock || plan.fleets.find(row => row.reason)?.reason ||
        (!preferences.enabled ? '万吨巨轮挂机已关闭' : '常规计划本轮未安排该船');
      matches.push({ name, label: planned?.label ?? snapshot.types.get(sighting.target.color)?.name ?? '货轮',
        uid: sighting.target.uid, phase: sighting.phase, fuel: snapshot.fuelPerFleet, reason });
    }
  }
  if (matches.length) return view;
  const incomplete = snapshot.notes?.some(note => note.includes('出发行军状态未同步')) || snapshot.targets.some(target => target.reason);
  return { ...view, reason: incomplete ? '部分参与者或行军状态待同步' : '当前未见名单中的对手' };
}

function following(target, preferences, ownId, ownName, snapshot) {
  if (!preferences.follow) return null;
  const found = [];
  for(const fleet of snapshot?.travelers??[]){
    if(!matchesFollowDeparture(fleet,preferences,ownId,snapshot.travelers)||fleet.arriveAt<=snapshot.now||snapshot.now-fleet.seenAt>45)continue;
    if (integer(snapshot.waveStartedAt, 1) && fleet.startedAt < snapshot.waveStartedAt) continue;
    if(!integer(target.gridIdx,1)||fleet.targetGrid!==target.gridIdx||fleet.uid>0&&fleet.uid!==target.uid)continue;
    const idIndex=preferences.followPlayerIds.indexOf(fleet.playerId),nameIndex=preferences.followNames.indexOf(fleet.name);
    found.push({name:fleet.name,playerId:fleet.playerId,phase:'departing',departedAt:fleet.startedAt,seenAt:fleet.seenAt,priority:idIndex>=0?idIndex:preferences.followPlayerIds.length+nameIndex});
  }
  for (const member of target.defenders) {
    if (member.isNpc || member.guildIdx !== target.ownerGuildIdx) continue;
    const matches = target.rank.filter(row => row.name === member.name && row.guildIdx === member.guildIdx && row.playerId);
    const rosterIds = member.guildIdx===snapshot?.guildIdx ? (snapshot.followMembers??[]).filter(row=>row.name===member.name).map(row=>row.id) : [];
    const identities = [...new Set([...matches.map(row => row.playerId),...rosterIds])];
    if (identities.length > 1 || identities[0] === ownId || (!identities.length && member.name === ownName)) continue;
    const id = identities[0];
    const nameIndex = preferences.followNames.indexOf(member.name), idIndex = preferences.followPlayerIds.indexOf(id);
    if (idIndex >= 0 || nameIndex >= 0) found.push({ name: member.name, playerId: id ?? null,phase:'defending',
      priority: idIndex >= 0 ? idIndex : preferences.followPlayerIds.length + nameIndex });
  }
  return found.sort((a, b) => a.priority - b.priority)[0] ?? null;
}

function fleetReason(fleet, snapshot, preferences, allowRepair = false) {
  if (!fleetNumber(fleet.buildingId)) return '舰队建筑无法识别';
  const building = snapshot.buildings.find(row => row.buildingId === fleet.buildingId);
  if (!(building?.level > 0)) return '远征船尚未建成';
  if (!(building.fleet?.formation?.heroPositions ?? []).some(position => position.heroId)) return '请先为舰队保存英雄编队';
  if (fleet.ownerPlayerId && fleet.ownerPlayerId !== snapshot.playerId) return '舰队归属与当前角色不符';
  // SelectTroopPop._isTroopIdle检查实际Idle状态；autoFight.isOn是偏好开关，不代表正在作战。
  if (fleet.state !== 1) return ({ 2: '舰队行军中', 3: '舰队战斗中', 4: '舰队维修中', 5: '舰队排队中' })[fleet.state] || '无法识别当前舰队状态';
  if (fleet.treasureLootUid > 0) return '舰队正在参与货轮';
  if (fleet.curGridIdx > 0) return '舰队驻守在外，尚未返回主城';
  if (fleet.chipWar?.rewardTs > 0) return '舰队仍有芯片矿场任务';
  if (!integer(fleet.durability) || !integer(fleet.maxDura, 1) || fleet.durability > fleet.maxDura) return '无法确认舰队耐久或耐久上限';
  if (needsRepair(fleet, preferences) && !(allowRepair && preferences.autoRepair)) return preferences.autoRepair ? '耐久不足，需先维修' : '耐久低于阈值，自动维修已关闭';
  return '';
}

function planTreasureSpeed(snapshot, config, settings, fleet, target, keys, used, pricing) {
  const p = settings.treasure, repair = fleet.state === 4;
  const unavailable = repair ? snapshot.repairSpeedReason : snapshot.marchSpeedReason;
  if (unavailable) return { reason: unavailable };
  const origin = fleetSpeedOrigin(snapshot, fleet, keys);
  if (origin?.activity !== 'treasure') return { reason: origin ? '本次维修或航程由城战安排' : '巨轮维修或航程归属未确认' };
  const details = origin.details;
  if (!repair) {
    if (origin.phase === 'outbound' && (target?.uid !== Number(details.uid) || target.gridIdx !== fleet.targetGridIdx
      || details.nextRefreshTime !== snapshot.nextRefreshTime)) return { reason: '当前货轮已不满足参与条件或刷新轮次已变化' };
    if (origin.phase === 'return' && treasureTypeRestriction(snapshot.types?.get(details.treasureColor), p))
      return { reason: '返航货轮类型已不满足参与条件' };
    if (p.follow && !(p.followPlayerIds ?? []).includes(details.followPlayerId) && !(p.followNames ?? []).includes(details.followName))
      return { reason: '这段航程未匹配当前跟随名单' };
  }
  const blocked = fleetRecordReason(keys, fleet.buildingId, snapshot.worldId);
  const result = planFleetSpeed(snapshot, fleet, origin, config, settings, { keys, used, ...pricing, blocked });
  if (!result.step) return result;
  const step = result.step;
  const label = repair ? '巨轮维修钻石加速' : step.returning ? '巨轮回程加速' : '巨轮去程加速';
  return { step: { ...step, label: fleetName(fleet.buildingId) + label } };
}

export function readTreasurePlanRecords(ledger, snapshot, settings) {
  if (snapshot.reason || !treasureAutomationEnabled(settings) || !treasureCheckWindow(settings.treasure, snapshot.now).open) return {};
  const { kinds, prefixes } = fleetSpeedKeySelection(snapshot);
  return readFleetPlanRecords(ledger, snapshot.worldId, settings.treasure.fleetIds,
    { kinds, prefixes:[...prefixes, 'treasureFollow:' + snapshot.worldId + ':'] });
}

export function planTreasureLoot(snapshot, config, settings, { usage = { counters: {} }, keys = {}, pendingFuel = 0,
  pendingDiamonds = 0, reservedFleetIds = [], unavailableFleets = {}, unavailableRepairSpeedFleets = unavailableFleets } = {}) {
  keys=recordsInWorld(keys,snapshot.worldId);
  const p = settings?.treasure;
  const matchesReward = treasureRewardFilter(config, p?.rewardItems, p?.rewardMatchMode, p?.rewardMinHits);
  const inScope = snapshot.targets.filter(target => !treasureTypeRestriction(snapshot.types?.get(target.color), p));
  const window = treasureCheckWindow(p, snapshot.now);
  const plan = { actions: [], notes: [], window, nextAt: null, counts: { treasures: inScope.length, fleets: snapshot.fleets.length },
    targets: [], fleets: (p?.fleetIds ?? []).map(buildingId => {
      const fleet = snapshot.fleets.find(row => row.buildingId === buildingId);
      return { buildingId, name: fleetName(buildingId), state: fleet ? ({ 1: fleet.curGridIdx > 0 ? '驻守在外' : '空闲', 2: '行军中', 3: '战斗中', 4: '维修中', 5: '排队中' })[fleet.state] || '未知' : '未取得',
        autoFight: fleet ? fleet.autoFight?.isOn === true : null, durability: fleet?.durability, maxDura: fleet?.maxDura,
        reason: fleet ? fleetReason(fleet, snapshot, p) : '尚未取得这支舰队状态' };
    }), fuel: snapshot.fuel, fuelPerFleet: snapshot.fuelPerFleet };
  const fallbackWindow = p?.fallbackEnabled && fallbackOpen(p,snapshot.now);
  if (p?.fallbackEnabled) {
    plan.fallback={open:!!fallbackWindow,types:p.fallbackShipTypes ?? []};
    if (!fallbackWindow && window.open) plan.nextAt=nextDailyWindowStart(p.fallbackWindows,snapshot.now);
  }
  if (!treasureAutomationEnabled(settings)) plan.notes.push('巨轮自动化未开启，不安排派遣');
  if (!window.open) plan.notes.push('当前不在万吨巨轮检查时段');
  if (snapshot.reason) plan.notes.push(snapshot.reason);
  const onlyTenThousand = !p?.useSelectedTypes && !p?.fallbackEnabled && p?.onlyTenThousand !== false;
  if (!snapshot.reason && ![...(snapshot.types?.values() ?? [])].some(type => !treasureTypeRestriction(type, p))) {
    plan.notes.push(onlyTenThousand ? '当前协议或配置无法确认万吨货轮类型' : '当前协议或配置无法确认货轮类型');
  }
  if (!snapshot.reason && !inScope.length && snapshot.types?.size)
    plan.notes.push(onlyTenThousand ? '当前没有可读取的万吨货轮' : '当前没有可读取的已确认类型货轮');
  if (!treasureAutomationEnabled(settings) || snapshot.reason || !window.open) return plan;
  const rewardBlocked = snapshot.todayRewardTimes >= snapshot.rewardLimit && p.participationMode !== 'always';
  if (rewardBlocked) {
    plan.dispatchBlock = '已达到游戏今日货轮领奖上限，按“打满就停”停止新派遣和维修';
    plan.notes.push(plan.dispatchBlock);
  }
  else if (snapshot.todayRewardTimes >= snapshot.rewardLimit) plan.notes.push('今日领奖已满，按“每次参与”继续；不会增加游戏奖励次数');
  const candidates = [], speedTargets = new Map();
  for (const target of inScope) {
    let reason = target.reason;
    const follow = following(target, p, snapshot.playerId, snapshot.nickname, snapshot);
    if (!reason && !integer(p.personalProgressLimit, 0, 100)) reason = '个人进度上限未确认，暂不派遣或备战维修';
    if (!reason && !integer(target.personalProgress, 0, 100)) reason = '本人实际占领进度未确认，等待重新核对';
    if (!reason && p.personalProgressLimit>0 && target.personalProgress >= p.personalProgressLimit) reason = `个人进度已达上限（${target.personalProgress}% / ${p.personalProgressLimit}%），被打回后也不再派遣或为该货轮维修`;
    if (!reason && p.maxProgress>0 && target.progress >= p.maxProgress) reason = '占领进度已达到跳过阈值';
    if (!reason && !p.allowHostile && target.ownerGuildIdx !== 0 && target.ownerGuildIdx !== snapshot.guildIdx) reason = '其他联盟正在占领，未允许争夺';
    if (!reason && [...target.defenders, ...target.fighters].some(member => !member.isNpc && p.avoidNames.includes(member.name))) reason = '当前守军或战斗者命中避战名单';
    if (!reason && p.avoidPlayerIds?.length) {
      for (const member of [...target.defenders, ...target.fighters]) {
        if (member.isNpc) continue;
        const id = exactAutomationId(member.playerId);
        const candidates = id ? [id] : target.rank.filter(row => row.name === member.name &&
          (member.guildIdx == null || row.guildIdx === member.guildIdx)).map(row => row.playerId);
        if (!candidates.some(candidate => p.avoidPlayerIds.includes(candidate))) continue;
        reason = candidates.length > 1 ? '当前参与者同名，等待核对避战角色' : '当前守军或战斗者命中所选避战玩家';
        break;
      }
    }
    if (!reason && !matchesReward(target.reward)) reason = p.rewardMatchMode === 'all' ? '未命中全部目标奖励'
      : p.rewardMatchMode === 'multiple' ? '目标奖励需至少命中 ' + p.rewardMinHits + ' 项' : '奖励不在所选范围';
    if (!reason) speedTargets.set(target.uid, target);
    const repeated = snapshot.fleets.filter(fleet => p.fleetIds.includes(fleet.buildingId))
      .map(fleet => repeatFollowRecord(keys, snapshot, target, fleet, p)).find(Boolean);
    const type = snapshot.types.get(target.color);
    const normal = regularType(type,p) && (p.follow ? follow || repeated : p.autoJoin);
    const fallback = fallbackType(type,p) && fallbackWindow && snapshot.todayRewardTimes < snapshot.rewardLimit;
    if (!reason && !normal && !fallback) reason = fallbackType(type,p) && !fallbackWindow ? '等待中小货轮兜底时段'
      : regularType(type,p) && p.follow ? '未匹配指定跟随玩家的已出发舰队或当前守军，等待目标，不参加其他货轮'
      : '无可用常规匹配或已达到兜底奖励上限';
    const reward = (target.reward ?? []).slice(0, 3).map(asset => displayMaterial(config, asset.id)).join('、');
    const label = `${snapshot.types.get(target.color).name}（${reward || '奖励未确认'}，进度 ${target.progress ?? '?'}%）`;
    plan.targets.push({ uid: target.uid, gridIdx: target.gridIdx, label, reason,
      followName: follow?.name ?? null, followPhase: follow?.phase ?? null, repeatFollow: !!repeated,
      repeatFollowName: repeated?.details.followName ?? null,
      followChecked: !target.reason && !snapshot.notes?.some(note => /出发行军状态未同步|跟随名单身份补充读取未完成/.test(note)),
      personalProgress: target.personalProgress, personalProgressLimit: p.personalProgressLimit });
    if (reason) plan.notes.push(label + '：' + reason);
    else {
      if (normal) candidates.push({ target, follow, label, fallback:false });
      if (fallback) candidates.push({ target, follow:null, label, fallback:true });
    }
  }
  candidates.sort((a, b) => Number(a.fallback)-Number(b.fallback) ||
    (a.follow?.priority ?? Infinity) - (b.follow?.priority ?? Infinity) || a.target.progress - b.target.progress || a.target.uid - b.target.uid);
  if (rewardBlocked) return plan;
  const used = usage.counters ?? {};
  let repairMinutes = fleetRepairMinutes(keys, snapshot);
  let fuel = snapshot.fuel - pendingFuel, plannedDiamonds = 0;
  if (!integer(pendingFuel)) {
    plan.dispatchBlock = '未确认派遣的汽油记录异常，停止派遣';
    plan.notes.push(plan.dispatchBlock);
    return plan;
  }
  if (pendingFuel > 0) plan.notes.push(`有 ${pendingFuel} 汽油的出征或维修结果待确认，暂保留同额预算`);
  let count = usage.counters?.treasureDispatches ?? 0, repairPetrol = usage.counters?.treasureRepairPetrol ?? 0;
  if (!integer(count) || !integer(repairPetrol)) {
    plan.dispatchBlock = '今日出征或维修用量记录异常，停止派遣';
    plan.notes.push(plan.dispatchBlock);
    return plan;
  }
  for (const buildingId of p.fleetIds) {
    const fleet = snapshot.fleets.find(row => row.buildingId === buildingId);
    const repairSpeed = p.repairSpeedUp && fleet?.state === 4;
    if (repairSpeed || (p.marchSpeedUp || p.returnSpeedUp) && fleet?.state === 2) {
      const blocked = (repairSpeed ? unavailableRepairSpeedFleets : unavailableFleets)[buildingId] ||
        (reservedFleetIds.includes(buildingId) ? '城战时段保留给城战接续' : '');
      const speed = blocked ? { reason: blocked }
        : planTreasureSpeed(snapshot, config, settings, fleet, speedTargets.get(fleet.treasureLootUid), keys, used,
          { pendingDiamonds, plannedDiamonds, repairMinutes });
      const view = plan.fleets.find(row => row.buildingId === buildingId);
      if (view) view.reason = speed.reason || speed.step.label;
      if (speed.wait) plan.nextAt = Math.min(plan.nextAt ?? Infinity, snapshot.now + speed.wait);
      if (speed.reason) plan.notes.push(fleetName(buildingId) + '：' + speed.reason);
      else {
        plan.actions.push(speed.step);
        plannedDiamonds += speed.step.costs[0].num;
        if (repairSpeed && repairMinutes !== null) repairMinutes += speed.step.quote.minutes;
      }
      continue;
    }
    let reason = fleet ? fleetReason(fleet, snapshot, p, true) : '当前没有这支已出征编队，请先在游戏或舰队编队页完成编队';
    if (!reason && reservedFleetIds.includes(buildingId)) reason = '城战时段保留给城战接续';
    if (!reason) reason = unavailableFleets[buildingId] || '';
    const warRecord = keys['cityWar:' + snapshot.worldId + ':' + fleetNumber(buildingId)];
    if (!reason && warRecord && !warRecord.confirmed && !warRecord.expired) reason = '城战任务结果待确认，暂不派遣巨轮';
    if(!reason&&Object.values(keys).some(r=>r.details?.kind==='worldBoss'&&r.details.buildingId===buildingId&&r.details.active!==false))reason='世界Boss挑战尚未结束或结果待确认';
    if (!reason && Object.entries(keys).some(([key,r])=>key.startsWith('radar-send:'+snapshot.worldId+':') && r.details?.buildingId===buildingId && r.details.active!==false)) reason='联盟情报尚在执行或结果待确认';
    if (!reason && Object.entries(keys).some(([key,r])=>key.startsWith('pirate-first:'+snapshot.worldId+':') && !r.expired && r.details?.buildingId===buildingId && r.details.active!==false && !['won','lost'].includes(r.details.outcome))) reason='海盗首杀结果待确认，暂不派遣或维修';
    const prefix = `treasure:${snapshot.worldId}:`, suffix = ':' + fleetNumber(buildingId);
    if (!reason && Object.entries(keys).some(([key, record]) => key.startsWith(prefix) && key.endsWith(suffix) && !record.confirmed && !record.expired)) reason = '前次巨轮派遣结果尚未确认，暂停这支舰队的新派遣';
    const repairRecord = keys[treasureRepairKey(snapshot.worldId, buildingId)];
    if (!reason && repairRecord && (!repairRecord.confirmed || !homeIdle(fleet))) reason = '前次巨轮维修仍在进行或结果待确认';
    if (!reason) reason = fleetRecordReason(keys, buildingId, snapshot.worldId);
    if (!reason && p.dailyDispatchLimit > 0 && count >= p.dailyDispatchLimit) reason = '已达到每日出征上限';
    if (!reason && fuel - snapshot.fuelPerFleet < p.petrolReserve) reason = '出征后汽油会低于保留量';
    if (reason) { const view = plan.fleets.find(row => row.name === fleetName(buildingId)); if (view) view.reason = reason; plan.notes.push(fleetName(buildingId) + '：' + reason); continue; }
    const blockedCandidates = new Set();
    const chosen = candidates.find(row => {
      const record = keys[treasureDispatchKey(snapshot.worldId, row.target.uid, buildingId)];
      const followed=keys[treasureFollowKey(snapshot.worldId,row.target.uid,buildingId)];
      if (!row.fallback && p.follow && !row.follow && !repeatFollowRecord(keys, snapshot, row.target, fleet, p)) {
        blockedCandidates.add('该舰队本轮尚无已确认的跟随记录');
        return false;
      }
      const current = [record, followed].find(prior => prior && !isPreviousShip(prior, snapshot, row.target));
      if (!current || canRepeat(current, fleet, p)) return true;
      blockedCandidates.add(!current.confirmed ? '前次派遣结果尚未确认'
        : !p.repeatAttack ? '已参与本船，反复攻占未开启' : '前次派遣暂不能接续');
      return false;
    });
    if (!chosen) {
      if (blockedCandidates.size) {
        const reason = [...blockedCandidates].join('、');
        const view = plan.fleets.find(row => row.buildingId === buildingId);
        if (view) view.reason = reason;
        plan.notes.push(fleetName(buildingId) + '：' + reason);
      }
      continue;
    }
    const { target, label, fallback } = chosen;
    const priorFollow=fallback ? null : repeatFollowRecord(keys,snapshot,target,fleet,p),repeatFollow=!!priorFollow;
    const follow=repeatFollow?{name:priorFollow.details.followName??null,playerId:priorFollow.details.followPlayerId??null,phase:'repeat'}:chosen.follow;
    if (needsRepair(fleet, p)) {
      const quote = snapshot.repairs?.[buildingId];
      let repairReason = '';
      if (!(Number.isFinite(quote?.unitRepairCost) && quote.unitRepairCost > 0 && Number.isFinite(quote?.unitRepairTime) && quote.unitRepairTime > 0)) repairReason = '未取得有效普通维修报价';
      const cost = Math.ceil((fleet.maxDura - fleet.durability) * quote?.unitRepairCost);
      if (!repairReason && (!integer(cost, 1) || p.maxRepairCost > 0 && cost > p.maxRepairCost)) repairReason = '完整维修费用超过单次上限';
      if (!repairReason && p.dailyRepairPetrolLimit > 0 && repairPetrol + cost > p.dailyRepairPetrolLimit) repairReason = '会超过今日巨轮维修汽油上限';
      if (!repairReason && fuel - cost - snapshot.fuelPerFleet < p.petrolReserve) repairReason = '维修后不足以保留汽油并完成下一次出征';
      const view = plan.fleets.find(row => row.name === fleetName(buildingId));
      if (repairReason) { if (view) view.reason = repairReason; plan.notes.push(fleetName(buildingId) + '：' + repairReason); continue; }
      if (view) view.reason = '先普通维修，结束后重新检查货轮再派遣';
      plan.actions.push({ kind: 'treasureRepair', request: 'RepairFleetRequest', body: { buildingId }, buildingId, targetUid: target.uid,
         worldId: snapshot.worldId, beforeDurability: fleet.durability, mode: follow ? 'follow' : 'auto',repeatFollow,fallback,
        followName: follow?.name ?? null, followPlayerId: follow?.playerId ?? null,followPhase:follow?.phase??null,followDepartedAt:follow?.departedAt??null,followSeenAt:follow?.seenAt??null,
        uniqueKey: treasureRepairKey(snapshot.worldId, buildingId), costs: [{ id: '汽油', num: cost }],
        label: `${fleetName(buildingId)}普通维修至满耐久，完成后重新检查货轮` });
      fuel -= cost + snapshot.fuelPerFleet; repairPetrol += cost; count++;
      continue;
    }
    plan.actions.push({ kind: 'treasureDispatch', request: requestName,
       body: { uid: target.uid, fleetBuildingIds: [buildingId] }, buildingId, targetUid: target.uid, worldId: snapshot.worldId, mode: follow ? 'follow' : 'auto',repeatFollow,fallback,
      followName: follow?.name ?? null, followPlayerId: follow?.playerId ?? null,followPhase:follow?.phase??null,followDepartedAt:follow?.departedAt??null,followSeenAt:follow?.seenAt??null,
      uniqueKey: treasureDispatchKey(snapshot.worldId, target.uid, buildingId),
      costs: [{ id: '汽油', num: snapshot.fuelPerFleet }],
       label: `${fleetName(buildingId)}${fallback?'兜底参加':repeatFollow?'再次参加（首次跟随已确认）':follow ? '跟随 ' + follow.name + (follow.phase==='departing'?'（已出发）':'（当前守军）') + ' 参加' : '自动参加'}${label}` });
    fuel -= snapshot.fuelPerFleet; count++;
  }
  return plan;
}

function reconcileKeys(snapshot, ledger, baseline) {
  if (snapshot.reason || !ledger?.keyRecords || !ledger.resolveKey) return;
  for (const [key, record] of Object.entries(ledger.keyRecords({ prefixes:['treasure:', 'treasureFollow:'] }))) {
    const followed = /^treasureFollow:(\d+):(\d+):(\d+)$/.exec(key);
    if (followed && Number(followed[1]) === snapshot.worldId && !snapshot.allUids.includes(Number(followed[2]))) {
      if (record.confirmed) ledger.releaseCompletedKey(key);
      else ledger.cancel({ id: record.id });
      continue;
    }
    const match = /^treasure:(\d+):(\d+):(\d+)$/.exec(key);
    if (match && Number(match[1]) === snapshot.worldId) {
      const uid = Number(match[2]), fleet = snapshot.fleets.find(row => row.buildingId === match[3] + '远征船');
      if (!record.confirmed && !record.expired) {
        if (fleet?.treasureLootUid === uid) {
          if (record.details?.playerId && record.details.playerId !== snapshot.playerId) continue;
          record.details = treasureDeparture(fleet, record.details ?? {});
          ledger.resolveKey(key, true, record.details);
          record.confirmed = true;
        }
        else if (homeIdle(fleet) && !snapshot.allUids.includes(uid)) ledger.resolveKey(key, false);
      } else if (record.confirmed && !record.expired && record.details?.active == null &&
        record.details?.moveStartTs === fleet?.moveStartTs && record.details?.playerId === snapshot.playerId &&
        record.details?.guildId === snapshot.guildId) {
        const departure = treasureDeparture(fleet, record.details);
        if (departure !== record.details) ledger.updateKeyDetails(key, departure);
      }
      const target = snapshot.targets.find(row => row.uid === uid && !row.reason);
      rememberFollow(ledger, snapshot, target, match[3] + '远征船', record);
    }
  }
  settleFleetSnapshot(ledger,{worldId:snapshot.worldId,playerId:snapshot.playerId,fleets:snapshot.fleets,diamonds:snapshot.diamonds,now:snapshot.now,
    kinds:['treasureDispatch','treasureRepair','treasureSpeed','cityWarSpeed','pirateFirst'],baseline});
}

export async function runTreasureLoot(client, protocol, config, player, { getSettings, ledger,
  enabled = () => true, onStep, onNotes, onCheck, reservedFleetIds = [], petrolCeiling = null, canUseFleet = () => true } = {}) {
  if (!enabled() || !treasureAutomationEnabled(getSettings?.())) return { results: [], notes: [] };
  const inWindow = () => treasureCheckWindow(getSettings()?.treasure, serverNow(client)).open;
  if (!inWindow()) {
    const notes = ['当前不在万吨巨轮检查时段'];
    onNotes?.(notes);
    return { results:[], notes, scanned:false };
  }
  if (!ledger?.hasKey || !ledger?.reserve || !ledger?.keyRecords || !ledger?.releaseCompletedKey) throw new Error('缺少持久派遣记录，未执行巨轮出征');
  if (inFlight.has(client)) return { results: [], notes: ['巨轮检查正在进行，已合并本次检查'] };
  inFlight.add(client);
  const results = [];
  let check;
  try {
    const baseline = readFleetSettlementRecords(ledger, exactAutomationId(player.worldId));
    const snapshot = await readTreasureLoot(client, protocol, config, player, { preferences: getSettings().treasure });
    if (integer(petrolCeiling)) snapshot.fuel = Math.min(snapshot.fuel, petrolCeiling);
    reconcileKeys(snapshot, ledger, baseline);
    const planFor = (view, settings, yielding = []) => {
      const unavailable = repairSpeed => Object.fromEntries((settings?.treasure?.fleetIds ?? [])
        .filter(id => !canUseFleet(id, repairSpeed)).map(id => [id, '舰队已预留给其他任务']));
      const pending = ledger.pendingCounters?.() ?? {};
      const pendingFuel = (pending.treasurePetrol ?? 0) + (pending.cityWarPetrol ?? 0) + (pending.piratePetrol ?? 0) +
        (pending.radarPetrol ?? 0) + (pending.worldBossPetrol ?? 0) + (pending.chipMinePetrol ?? 0) +
        (pending.limitedBossPetrol ?? 0) + (pending.resourceFieldPetrol ?? 0);
      let keys=readTreasurePlanRecords(ledger, view, settings);
      if(yielding.length)keys=Object.fromEntries(Object.entries(keys).filter(([,r])=>
        !(r.confirmed&&yielding.includes(r.details?.buildingId)&&['chipMine','chipMineCombat'].includes(r.details?.kind))));
      return planTreasureLoot(view, config, settings, {
        usage: ledger.snapshot(), keys, pendingFuel,
        pendingDiamonds: pending.diamonds ?? 0, reservedFleetIds,
        unavailableFleets: unavailable(false), unavailableRepairSpeedFleets: unavailable(true),
      });
    };
    const settings = getSettings();
    const plan = planFor(snapshot, settings);
    const owner=settings.treasure.follow?'follow':'treasure';
    const mining=snapshot.fleets.filter(f=>miningFleetCanYield(settings,owner,f)&&settings.treasure.fleetIds.includes(f.buildingId));
    const need=!plan.actions.some(step=>step.kind==='treasureDispatch')&&mining.length
      ? planFor({...snapshot,fleets:snapshot.fleets.map(f=>mining.includes(f)
        ? {...f,state:1,curGridIdx:0,targetGridIdx:0,chipWar:null} : f)},settings,mining.map(f=>f.buildingId))
        .actions.find(step=>step.kind==='treasureDispatch'&&mining.some(f=>f.buildingId===step.buildingId))
      : null;
    recordDispatchDemand(client,owner,need?[need.buildingId]:[]);
    check = { snapshot, plan, followEnabled: !!settings?.treasure?.follow, results, fleetBlocks: new Map(), interrupted: '' };
    onNotes?.(plan.notes);
    let remainingFuel = snapshot.fuel;
    let nextCheckAt = plan.nextAt == null ? Infinity : plan.nextAt * 1000 - (client.serverClockOffsetMs || 0);
    let mapChecked = false;
    for (const proposed of plan.actions) {
      const speed = proposed.kind === 'treasureSpeed', repairSpeed = speed && proposed.repair;
      const needsTarget = !speed || !proposed.repair && !proposed.returning;
      if (!enabled() || !treasureAutomationEnabled(getSettings()) || !client.connected) {
        check.interrupted = '派遣前连接或巨轮托管状态已变化';
        break;
      }
      if (!inWindow()) {
        check.interrupted = '已离开万吨巨轮检查时段';
        break;
      }
      if (!canUseFleet(proposed.buildingId, repairSpeed)) {
        check.fleetBlocks.set(proposed.buildingId, '舰队派遣前被其他任务预留');
        continue;
      }
      if (!mapChecked) {
        if (!protocol?.WorldInfoRequest || !protocol?.WorldInfoResponse) throw new Error('当前协议无法确认世界地图状态');
        await client.request('WorldInfoRequest', { screenCenter: { x: 0, y: 0 } }, 'WorldInfoResponse', 8000);
        mapChecked = true;
      }
      if (!inWindow()) { check.interrupted = '已离开万吨巨轮检查时段'; break; }
      const watcher = speed ? watchFleetSpeed(client) : null;
      const speedVersion = watcher?.version, epoch = client.connectionEpoch;
      const fleetVersion = watcher?.fleetVersion(proposed.buildingId);
      const freshBaseline = readFleetSettlementRecords(ledger, snapshot.worldId);
       const fresh = await readTreasureLoot(client, protocol, config, player, { targetUid: needsTarget && !proposed.fallback ? proposed.targetUid : null, preferences: getSettings().treasure });
      reconcileKeys(fresh, ledger, freshBaseline);
      fresh.fuel = Math.min(fresh.fuel, remainingFuel);
      const current = getSettings();
      const typeChanged = snapshot.typeByUid.get(proposed.targetUid)?.quality !== fresh.typeByUid.get(proposed.targetUid)?.quality;
      const target = fresh.targets.find(row => row.uid === proposed.targetUid);
      const previousTarget = snapshot.targets.find(row => row.uid === proposed.targetUid);
      const shipChanged = snapshot.nextRefreshTime !== fresh.nextRefreshTime ||
        snapshot.observedRefreshTime !== fresh.observedRefreshTime || previousTarget?.gridIdx !== target?.gridIdx;
      const reviewed = planFor(fresh, current);
      if (reviewed.nextAt != null) nextCheckAt = Math.min(nextCheckAt, reviewed.nextAt * 1000 - (client.serverClockOffsetMs || 0));
      const step = (!needsTarget || !typeChanged && !shipChanged) && reviewed.actions.find(action =>
         action.uniqueKey === proposed.uniqueKey && action.kind === proposed.kind && action.targetUid === proposed.targetUid && action.fallback === proposed.fallback &&
        (!speed || sameFleetSpeed(action, proposed)) &&
        action.returning === proposed.returning && (repairSpeed ? action.costs[0].num <= proposed.costs[0].num : action.costs[0].num === proposed.costs[0].num) &&
        (proposed.mode !== 'follow' || (action.mode === 'follow' && (proposed.repeatFollow?action.repeatFollow:action.followName === proposed.followName && action.followPlayerId === proposed.followPlayerId))));
      if (!step) {
        const entry = { step: proposed, skipped: true, reason: speed ? '加速前货轮、航程或额度已变化' : '出征前目标、玩家或舰队条件已变化，本次不派遣' };
        if (!speed) entry.checkReason = typeChanged || shipChanged ? '出征前货轮已经刷新或变化'
          : reviewed.dispatchBlock || fresh.reason || reviewed.targets.find(row => row.uid === proposed.targetUid)?.reason
            || reviewed.fleets.find(row => row.buildingId === proposed.buildingId)?.reason || entry.reason;
        results.push(entry); onStep?.(entry); continue;
      }
      if (!protocol?.[step.request]) throw new Error('当前协议不支持' + step.request);
      const type = fresh.typeByUid.get(step.targetUid);
      const actualRewards = target?.reward;
      const rewardOptions = prefs => [prefs.rewardItems, prefs.rewardMatchMode, prefs.rewardMinHits];
      const rewardSelection = JSON.stringify(rewardOptions(current.treasure));
      const matchesReward = treasureRewardFilter(config, ...rewardOptions(current.treasure));
      const maySend = () => {
        const latest = getSettings();
        if (!latest?.treasure) return false;
        const liveFollow = latest?.treasure?.followMode !== 'eachTime' || step.followPhase !== 'departing' ||
          watchTreasureTravel(client).current().some(fleet => fleet.playerId === step.followPlayerId &&
            fleet.startedAt === step.followDepartedAt && fleet.targetGrid === target?.gridIdx);
        const validTarget = !needsTarget || rewardSelection === JSON.stringify(rewardOptions(latest.treasure)) &&
          matchesReward(actualRewards) && !treasureTypeRestriction(type, latest.treasure);
        return enabled() && inWindow() && canUseFleet(step.buildingId, repairSpeed) && client.connected && client.connectionEpoch === epoch &&
          liveFollow && treasureSnapshotCurrent(client, fresh) && current === latest && treasureAutomationEnabled(latest) &&
           validTarget && (!step.fallback || fallbackOpen(latest.treasure,serverNow(client))) && exactAutomationId(player.guildId) === fresh.guildId &&
          exactAutomationId(player.playerId) === fresh.playerId && exactQuantity(player.worldId) === fresh.worldId;
      };
      if (!maySend()) {
        if (!canUseFleet(step.buildingId, repairSpeed)) { check.fleetBlocks.set(step.buildingId, '舰队派遣前被其他任务预留'); continue; }
        check.interrupted = '发送前跟随、货轮或出征授权已变化';
        break;
      }
      if (speed) {
        const preferences = JSON.stringify([current.treasure, current.resources]);
        const allowed = (sending = true) => client.connected && client.connectionEpoch === epoch &&
          exactAutomationId(player.playerId) === fresh.playerId && exactQuantity(player.worldId) === fresh.worldId && exactAutomationId(player.guildId) === fresh.guildId &&
          (!sending || maySend() && watcher.version === speedVersion &&
            watcher.fleetVersion(step.buildingId) === fleetVersion &&
            preferences === JSON.stringify([current.treasure, current.resources]));
        const { after: _after, ...entry } = await runFleetSpeed(client, step, { config, settings: current, snapshot: fresh, ledger, allowed });
        results.push(entry); onStep?.(entry);
        if (entry.status === 'confirmed') nextCheckAt = Math.min(nextCheckAt, Date.now() + 1000);
        if (!entry.skipped && entry.status !== 'confirmed') break;
        continue;
      }
      const repair = step.kind === 'treasureRepair';
      const limits = repair ? { treasureRepairPetrol: current.treasure.dailyRepairPetrolLimit || undefined } : current.treasure.dailyDispatchLimit > 0 ? { treasureDispatches: current.treasure.dailyDispatchLimit } : {};
      const counters = repair ? { treasureRepairs: 1, treasureRepairPetrol: step.costs[0].num, treasurePetrol: step.costs[0].num } : { treasureDispatches: 1, treasurePetrol: step.costs[0].num };
      const prior = ledger.keyRecord(step.uniqueKey);
      if (!repair && (isPreviousShip(prior, fresh, target) ||
          canRepeat(prior, fresh.fleets.find(row => row.buildingId === step.buildingId), current.treasure))) ledger.releaseCompletedKey(step.uniqueKey);
      const details = { kind: step.kind, buildingId: step.buildingId, uid: step.targetUid,
        playerId: fresh.playerId, worldId: fresh.worldId, guildId: fresh.guildId, targetGridIdx: target?.gridIdx ?? null,
        nextRefreshTime: fresh.nextRefreshTime ?? null, treasureColor: target?.color ?? null,
        beforeDurability: step.beforeDurability ?? fresh.fleets.find(row => row.buildingId === step.buildingId)?.durability,
        sentAt: fresh.now, followName: step.followName, followPlayerId: step.followPlayerId, followPhase: step.followPhase,
        followDepartedAt: step.followDepartedAt, followSeenAt: step.followSeenAt };
      const ticket = ledger.reserve(counters, limits, {}, { uniqueKey: step.uniqueKey, details });
      if (!maySend()) {
        ledger.cancel(ticket);
        if (!canUseFleet(step.buildingId)) { check.fleetBlocks.set(step.buildingId, '舰队派遣前被其他任务预留'); continue; }
        check.interrupted = '发送前跟随、货轮或出征授权已变化';
        break;
      }
      let entry;
      try {
        await client.sendWatch(step.request, step.body, { window: 600, beforeSend: maySend });
        let confirmedFleet;
        try {
          const after = await client.request('MyFleetsRequest', {}, 'MyFleetsResponse', 8000);
          confirmedFleet = after.fleets?.find(fleet => fleet.buildingId === step.buildingId && (repair
            ? (fleet.state === 4 && fleet.repairing?.endTs > serverNow(client)) || fleet.durability > step.beforeDurability
            : fleet.treasureLootUid === step.targetUid));
        } catch { /* 已发送，无法读取时保留记录，下一轮继续只读确认。 */ }
        if (confirmedFleet) {
          if (!repair) ledger.updateKeyDetails(step.uniqueKey, treasureDeparture(confirmedFleet, details));
          else if (confirmedFleet.state === 4 && integer(confirmedFleet.repairing?.startTs, details.sentAt))
            ledger.updateKeyDetails(step.uniqueKey, { ...details, repairStart: confirmedFleet.repairing.startTs });
          ledger.confirm(ticket);
          if (!repair) rememberFollow(ledger, fresh, target, step.buildingId, ledger.keyRecord(step.uniqueKey));
          entry = { step, ok: true, status: 'confirmed', note: repair ? '服务器已确认普通维修，完成后再检查巨轮' : '服务器已确认舰队前往该巨轮' };
        }
        else entry = { step, ok: true, sent: true, status: 'unknown', note: '请求已发送，结果待确认；保留预算并锁定舰队' };
      } catch (error) {
        if (error.notSent) {
          ledger.cancel(ticket);
          entry = { step, skipped: true, status: 'skipped', reason: '发送前货轮筛选或出征授权已变化' };
        } else if (error.prompt && error.request === step.request) {
          ledger.cancel(ticket);
          entry = { step, ok: false, status: 'rejected', error: (repair ? '服务器拒绝巨轮维修：' : '服务器拒绝巨轮出征：') + error.message };
        } else entry = { step, ok: false, status: 'unknown', error: (repair ? '维修结果未知，保留预算和舰队锁：' : '派遣结果未知，保留次数和防重记录：') + error.message };
      }
      results.push(entry); onStep?.(entry);
      if (!entry.skipped && entry.status !== 'rejected') remainingFuel -= step.costs[0].num;
      if (entry.skipped && !canUseFleet(step.buildingId)) continue;
      if (entry.status !== 'confirmed') {
        check.interrupted = entry.status === 'unknown' ? '前一项结果待确认'
          : ['前一项派遣未完成', entry.reason || entry.error].filter(Boolean).join(' · ');
        break;
      }
    }
    return { results, notes: plan.notes, nextRefreshTime:snapshot.nextRefreshTime, scanned:!snapshot.reason,
      nextCheckAt: Number.isFinite(nextCheckAt) ? nextCheckAt : null };
  } catch (error) {
    if (check) check.interrupted = error.message;
    throw error;
  } finally {
    inFlight.delete(client);
    if (check) onCheck?.(check);
  }
}
