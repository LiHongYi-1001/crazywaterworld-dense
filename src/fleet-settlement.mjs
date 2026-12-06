import { exactAutomationId } from './automation-policy.mjs';
import { pirateFirstWaitMs } from './automation-settings.mjs';
import { normalize } from './worlds.mjs';
import { reconcilePirateFlights } from './pirates.mjs';
import { cityDispatchDepartureAt, fleetSpeedKinds, hasPendingFleetSpeed, isFleetSpeed, settleFleetSpeeds } from './fleet-speed.mjs';

const fleetPrefixes = ['radar-send', 'world-boss', 'world-boss-lineup', 'chip-mine', 'chip-combat', 'mine-recall',
  'limited-boss', 'limited-stage', 'pirate-first', 'pirate-repeat', 'cityWar', 'cityMove', 'city-speed', 'fleet-speed',
  'treasureRepair', 'treasureFollow', 'treasureSpeed', 'treasure', 'resource-field-send', 'resource-field-upgrade'];
const fleetKey = new RegExp('^(?:' + fleetPrefixes.join('|') + '):(\\d+):');
const closedDispatchKinds = ['radarSend', 'worldBoss', 'chipMine', 'chipMineCombat', 'chipMineRecall',
  'limitedBoss', 'limitedBossStage', 'treasureDispatch'];
const pirateKinds = ['pirateFirst', 'pirateRepeat'];
const repairKinds = new Set(['cityRepair', 'treasureRepair']);
const integer = Number.isSafeInteger;
const dayOf = (seconds) => Math.floor((seconds + 28800) / 86400);
const zeroId = (value) =>
  value == null || value === 0 || value === '0' || (value.low === 0 && value.high === 0);
const cityWarIdleReads = new WeakMap();
const cityWarKinds = new Set(['cityDispatch','cityRepair']);

export function recordsInWorld(records, worldId) {
  const selected = {};
  for (const [key, record] of Object.entries(records)) {
    const match = fleetKey.exec(key);
    if (match && worldId && match[1] !== String(worldId)) continue;
    const d = record.details;
    // 早期的货轮和城战用键保存舰队编号。只恢复键能够确定的身份。
    const cargo = /^treasure:(\d+):(\d+):([1-9]\d*)$/.exec(key);
    const pirate = /^pirate-first:(\d+):(\d+):(\d+):(\d+)$/.exec(key);
    const slot = /^(cityWar|treasureRepair):(\d+):([1-9]\d*)$/.exec(key);
    if (cargo && (!d?.kind || !d.buildingId || !d.uid))
      selected[key] = {
        ...record,
        details: { kind: 'treasureDispatch', uid: cargo[2], buildingId: cargo[3] + '远征船', ...d }
      };
    else if (pirate && !d?.kind)
      selected[key] = {
        ...record,
        details: { kind: 'pirateFirst', world: pirate[1], type: Number(pirate[2]), level: Number(pirate[3]), ...d }
      };
    else if (slot && (!d?.kind || !d.buildingId))
      selected[key] = {
        ...record,
        details: {
          kind: slot[1] === 'cityWar' ? 'citySlot' : 'treasureRepair',
          buildingId: slot[3] + '远征船',
          ...d
        }
      };
    else selected[key] = record;
  }
  return selected;
}

export function fleetAtHome(fleet) {
  return (
    fleet?.state === 1 && fleet.curGridIdx === 0 && zeroId(fleet.treasureLootUid) && !fleet.chipWar?.rewardTs
  );
}

// 读到空闲枚举还要核对位置和任务。原生委任开关本身不占用舰队。
export function resourceFieldFleetIdle(fleet) {
  return Number(fleet?.state) === 1 && zeroId(fleet.curGridIdx) && zeroId(fleet.targetGridIdx)
    && zeroId(fleet.treasureLootUid) && !fleet.chipWar?.rewardTs && !fleet.repairing?.endTs;
}

export function resourceFieldFleetActive(fleet, grid) {
  return fleet?.state === 2 && fleet.targetGridIdx === grid ||
    fleet?.state === 3 && (fleet.curGridIdx === grid || fleet.targetGridIdx === grid);
}

export function treasureDeparture(fleet, details) {
  if (fleet?.state !== 2 || fleet.treasureLootUid !== Number(details.uid) || !details.playerId ||
    (fleet.owner && exactAutomationId(fleet.owner.playerId) !== details.playerId) ||
    !integer(details.targetGridIdx) || details.targetGridIdx < 1 || fleet.targetGridIdx !== details.targetGridIdx ||
    !integer(details.sentAt) || !integer(fleet.moveStartTs) || fleet.moveStartTs < details.sentAt ||
    !integer(fleet.moveEndTs) || fleet.moveEndTs <= fleet.moveStartTs) return details;
  const originCity = fleet.startCityId || fleet.cityId;
  return { ...details, active: true, moveStartTs: fleet.moveStartTs,
    ...(integer(fleet.startGridIdx) && fleet.startGridIdx > 0 ? { startGridIdx: fleet.startGridIdx } : {}),
    ...(integer(originCity) && originCity > 0 ? { startCityId: originCity } : {}) };
}

export function limitedBossDeparture(fleet, details) {
  if (details.moveStartTs || fleet?.state !== 2 || fleet.targetGridIdx !== details.grid || !zeroId(fleet.treasureLootUid)
    || fleet.chipWar?.rewardTs || fleet.owner && exactAutomationId(fleet.owner.playerId) !== details.player
    || !integer(details.sentAt) || details.sentAt <= 0 || !integer(fleet.moveStartTs) || fleet.moveStartTs < details.sentAt
    || !integer(fleet.moveEndTs) || fleet.moveEndTs <= fleet.moveStartTs) return details;
  const startCityId = fleet.startCityId || fleet.cityId;
  return { ...details, moveStartTs: fleet.moveStartTs,
    ...(integer(fleet.startGridIdx) && fleet.startGridIdx > 0 && fleet.startGridIdx !== details.grid ? { startGridIdx: fleet.startGridIdx } : {}),
    ...(integer(startCityId) && startCityId > 0 ? { startCityId } : {}) };
}

export function radarEvents(info) {
  if (!Array.isArray(info?.events)) return null;
  const events = info.events.map((e) => ({
    ...normalize(e),
    uid: exactAutomationId(e.uid),
    eventId: e.eventId,
    state: e.state,
    createTime: e.createTime,
    startTime: e.startTime,
    fixed: false
  }));
  if (info.fixedEvent?.eventId > 0) {
    const e = info.fixedEvent;
    events.push({
      ...normalize(e),
      uid: '1',
      eventId: e.eventId,
      state: e.state,
      createTime: e.createTime,
      startTime: e.startTime,
      fixed: true
    });
  }
  if (
    events.some(
      (e) =>
        !e.uid ||
        !integer(e.eventId) ||
        e.eventId <= 0 ||
        !integer(e.createTime) ||
        e.createTime < (e.fixed ? 1 : 0) ||
        ![1, 2, 3, 4].includes(e.state)
    )
  )
    return null;
  if (new Set(events.map(radarKey)).size !== events.length) return null;
  return events;
}

export const radarKey = (e) => (e.fixed ? 'fixed-' + e.eventId + '-' + e.createTime : e.uid);
export const radarDispatchKey = (worldId, event) => 'radar-send:' + worldId + ':' + radarKey(event);
const radarReturnedReason = '情报已退回待处理';
const radarIdleWaitMs = 3 * 60_000;
const radarIdleReadGapMs = 8_000;
const radarIdleReleaseReason = `情报已等待${radarIdleWaitMs / 60_000}分钟，舰队在主城，汽油和材料继续待核对`;
const radarIdleReleaseReasons = [radarIdleReleaseReason, '情报已等待15分钟，舰队在主城，汽油和材料继续待核对'];
export function radarDispatchRetryable(event, record) {
  const details = record?.details;
  return event.state === 1 && record?.confirmed === true && !!record.id &&
    details?.kind === 'radarSend' && details.eventKey === radarKey(event) &&
    details.active === false && details.releaseReason === radarReturnedReason;
}

export function radarDispatchConfirmed(snapshot, event, buildingId) {
  if (!event) return false;
  if (event.state === 3 || event.state === 4) return true;
  if (event.state !== 2 || !integer(event.gridIdx) || event.gridIdx < 0) return false;
  const fleet = snapshot.fleets.find((f) => f.buildingId === buildingId);
  return (
    !!fleet &&
    ((fleet.state === 2 && fleet.targetGridIdx === event.gridIdx) ||
      (fleet.state === 3 && fleet.curGridIdx === event.gridIdx))
  );
}

export function radarAvailableStock(stock, records, worldId) {
  const available = new Map(stock);
  for (const { confirmed, details } of Object.values(recordsInWorld(records, worldId))) {
    if (details?.kind !== 'radarSend' || (confirmed && details.active === false)) continue;
    for (const [id, cap] of Object.entries(details.materialCeilings ?? {})) {
      if (integer(cap) && cap >= 0) available.set(id, Math.min(available.get(id) ?? 0, cap));
    }
  }
  return available;
}

export function outstandingFleets(records, worldId, { reconcileReleasedRadar = false, reconcileExpiredCityWar = false, now } = {}) {
  return Object.entries(recordsInWorld(records, worldId)).filter(([key, r]) => {
    const match = fleetKey.exec(key),
      d = r.details;
    if (!match || match[1] !== String(worldId) || !d?.buildingId) return false;
    if (r.expired) return reconcileExpiredCityWar && !r.confirmed && cityWarKinds.has(d.kind) && integer(d.sentAt ?? d.queuedAt);
    if (d.kind === 'radarSend') return d.active !== false ||
      (reconcileReleasedRadar && !r.confirmed && radarIdleReleaseReasons.includes(d.releaseReason));
    if (d.kind === 'resourceFieldDispatch') return d.active !== false || d.outcome === 'returnChecking' ||
      (d.outcome === 'returned' && integer(d.returnedAt) && integer(now) && dayOf(d.returnedAt) === dayOf(now));
    if (['worldBoss','chipMine','chipMineCombat','limitedBoss','limitedBossStage'].includes(d.kind)) return d.active !== false;
    if (d.kind === 'chipMineRecall') return d.active === true;
    if (['pirateFirst','pirateRepeat'].includes(d.kind)) return !['won', 'lost'].includes(d.outcome);
    return (
      repairKinds.has(d.kind) ||
      d.kind === 'citySlot' ||
      d.kind === 'cityDispatch' ||
      d.kind === 'cityMove' ||
      isFleetSpeed(d.kind) ||
      (d.kind === 'treasureDispatch' && (!r.confirmed || d.active === true))
    );
  });
}

const legacySettlementKeys = { treasureDispatch:'treasure', pirateFirst:'pirate-first', citySlot:'cityWar', treasureRepair:'treasureRepair' };

export function readFleetSettlementRecords(ledger, worldId, kinds) {
  if (kinds?.length === 0) return {};
  const prefixes = kinds ? kinds.map(kind => legacySettlementKeys[kind]).filter(Boolean) : fleetPrefixes;
  return ledger.keyRecords({ prefixes:prefixes.map(prefix => prefix + ':' + worldId + ':'),
    kinds:kinds ?? fleetSpeedKinds, omitClosedKinds:closedDispatchKinds });
}

function personalBattleMatches(details, report) {
  const at = normalize(report?.createTime);
  if (!integer(at)) return false;
  if (details.kind === 'worldBoss')
    return (
      report.type === 5 &&
      report.worldBoss?.bossId === details.bossId &&
      dayOf(at) === details.day &&
      (!details.sentAt || at >= details.sentAt)
    );
  return (
    ['pirateFirst','pirateRepeat'].includes(details.kind) &&
    details.ownBattle === true &&
    integer(details.battleAt) &&
    report.type === 1 &&
    report.scenarioId === details.scenarioId &&
    report.pirate?.type === details.type &&
    report.pirate.level === details.level &&
    Math.abs(at - details.battleAt) <= 1 &&
    typeof report.win === 'boolean'
  );
}

function pastCityWar(details, war, now) {
  // 只有判断旧批次是否可以归档时，才允许使用预留时间。
  const attemptedAt = details.sentAt ?? details.queuedAt;
  if (!integer(attemptedAt) || !integer(details.warStartTime) || !integer(now) || attemptedAt < details.warStartTime) return false;
  const { startTime, endTime } = war ?? {};
  return (integer(startTime) && integer(endTime) && endTime > startTime && startTime > attemptedAt) ||
    (startTime === details.warStartTime && integer(endTime) && endTime > attemptedAt && now >= endTime);
}

const journeyKinds = new Set(['cityMove','cityDispatch','treasureDispatch','resourceFieldDispatch','radarSend',
  'pirateFirst','pirateRepeat','worldBoss','chipMine','chipMineCombat','limitedBoss','limitedBossStage']);

function cityDispatchFleetMatches(details, fleet, worldId, playerId, guildId, scenarioId) {
  return !!playerId && !!guildId && integer(scenarioId) && scenarioId > 0 &&
    details.worldId === worldId && details.playerId === playerId && details.guildId === guildId && details.scenarioId === scenarioId &&
    (!fleet.owner || exactAutomationId(fleet.owner.playerId) === playerId &&
      (zeroId(fleet.owner.guildId) || exactAutomationId(fleet.owner.guildId) === guildId)) &&
    (zeroId(fleet.ownerPlayerId) || exactAutomationId(fleet.ownerPlayerId) === playerId) &&
    zeroId(fleet.treasureLootUid) && !fleet.chipWar?.rewardTs;
}

function cityFollowReturned(details, fleet, now) {
  const departure = details.moveStartTs ?? details.arrivalConfirmedAt;
  if (!integer(details.warStartTime) || !integer(details.sentAt) || details.sentAt < details.warStartTime || !integer(departure) ||
    departure < details.sentAt || !integer(now) || now <= departure || !integer(details.fromCityId) ||
    details.fromCityId <= 0 || !integer(details.cityId) || details.cityId <= 0 ||
    details.fromCityId === details.cityId || fleet.cityId !== details.fromCityId ||
    !zeroId(fleet.targetCityId) || !zeroId(fleet.targetGridIdx) || fleet.moveEndTs > now ||
    fleet.repairing?.endTs > now || (!zeroId(fleet.moveStartTs) && (!integer(fleet.moveStartTs) || fleet.moveStartTs < departure))) return false;
  const returning = details.journey?.returning;
  const reverseArrived = returning?.fromCityId === details.cityId && returning.cityId === details.fromCityId &&
    integer(returning.at) && returning.at > departure && integer(returning.endAt) && returning.endAt > returning.at &&
    now >= Math.min(returning.endAt, fleet.moveStartTs === returning.at && fleet.moveEndTs > returning.at
      ? fleet.moveEndTs : returning.endAt);
  // 瞬间返抵可能缺少反向行军状态。已确认本趟出战且归队耐久下降，也可确认上一趟结束。
  return reverseArrived || integer(fleet.durability) && fleet.durability >= 0 &&
    integer(details.beforeDurability) && fleet.durability < details.beforeDurability;
}

function observeFleetJourney(ledger,key,record,fleet,now,playerId) {
  const d = record.details;
  if (!record.confirmed || !fleet || !journeyKinds.has(d.kind) || d.active===false ||
      d.playerId && playerId && d.playerId!==playerId ||
      playerId && fleet.owner && exactAutomationId(fleet.owner.playerId)!==playerId) return;
  const saved=d.journey??{}, green=integer(now)?now:undefined;
  const positive = value=>integer(value)&&value>0;
  const toGrid = d.targetGridIdx??d.grid??d.expected?.grid;
  const toCity = d.cityId??d.expected?.cityId;
  const actualFromCity = fleet.startCityId||fleet.cityId;
  const onOutbound = positive(toGrid) ? fleet.targetGridIdx===toGrid : positive(toCity)&&fleet.targetCityId===toCity;
  const track = (phase,route) => {
    if (!saved[phase]) ledger.recordJourney?.(key,record.id,phase,route);
  };
  if (fleet.state===2) {
    if (onOutbound && (!positive(d.moveStartTs) || fleet.moveStartTs===d.moveStartTs) &&
        (!positive(d.sentAt) || !positive(fleet.moveStartTs) || fleet.moveStartTs>=d.sentAt)) {
      track('outbound',{fromCityId:actualFromCity,cityId:fleet.targetCityId,
        fromGrid:fleet.startGridIdx,toGrid:fleet.targetGridIdx,at:fleet.moveStartTs??green});
    } else {
      const originalGrid=saved.outbound?.fromGrid??d.startGridIdx;
      const originalCity=saved.outbound?.fromCityId??d.fromCityId;
      const returns=positive(toGrid)&&positive(originalGrid) ? fleet.startGridIdx===toGrid&&fleet.targetGridIdx===originalGrid :
        positive(toCity)&&positive(originalCity)&&actualFromCity===toCity&&fleet.targetCityId===originalCity;
      if (returns && (saved.outbound || positive(d.moveStartTs) || positive(d.arrivalConfirmedAt))) {
        track('returning',{fromCityId:actualFromCity,cityId:fleet.targetCityId,fromGrid:fleet.startGridIdx,
          toGrid:fleet.targetGridIdx,at:fleet.moveStartTs??green,
          ...(d.kind === 'cityDispatch' && d.follow && positive(fleet.moveStartTs) &&
            integer(fleet.moveEndTs) && fleet.moveEndTs > fleet.moveStartTs && {endAt:fleet.moveEndTs})});
      }
    }
  } else if (positive(toGrid) ? fleet.curGridIdx===toGrid : positive(toCity)&&fleet.cityId===toCity) {
    track('arrived',{cityId:fleet.cityId,toGrid:fleet.curGridIdx,at:green});
  } else if (fleetAtHome(fleet) && (saved.returning||saved.arrived||saved.outbound||d.observed||positive(d.moveStartTs))) {
    if (d.kind === 'cityDispatch' && d.follow && !cityFollowReturned(d, fleet, now)) return;
    track('returned',{fromCityId:saved.returning?.fromCityId,cityId:fleet.cityId,
      fromGrid:saved.returning?.fromGrid,toGrid:fleet.curGridIdx,at:green});
  }
}

export function cityWarFuel(bag) {
  if (!Array.isArray(bag?.items)) return null;
  const rows = bag.items.filter(row => row.itemId === '汽油');
  if (!rows.length) return 0;
  const amount = normalize(rows[0].num);
  return rows.length === 1 && integer(amount) && amount >= 0 ? amount : null;
}

function archiveIdleCityWar(ledger, key, row, fleet, { client, war, fuel, now, readStartedAt, worldId, playerId, guildId }) {
  if (!client) return false;
  const epoch = client.connectionEpoch;
  let state = cityWarIdleReads.get(client);
  if (state?.epoch !== epoch || !state) cityWarIdleReads.set(client, state = { epoch, entries:new Map() });
  const d = row.details;
  const ownerMatches = (!fleet.owner || exactAutomationId(fleet.owner.playerId) === playerId &&
    (!exactAutomationId(fleet.owner.guildId) || exactAutomationId(fleet.owner.guildId) === guildId)) &&
    (!exactAutomationId(fleet.ownerPlayerId) || exactAutomationId(fleet.ownerPlayerId) === playerId);
  const idle = fleetAtHome(fleet) && zeroId(fleet.targetGridIdx) && zeroId(fleet.targetCityId) &&
    (!fleet.moveEndTs || fleet.moveEndTs <= now) && (!fleet.repairing?.endTs || fleet.repairing.endTs <= now);
  const reservedAt = ledger.reservationTime?.(key);
  if (!playerId || !guildId || d.playerId !== playerId || d.guildId !== guildId || d.worldId !== worldId ||
      !integer(fuel) || fuel < 0 || !integer(reservedAt) || !integer(readStartedAt) || readStartedAt < reservedAt + 120000 ||
      !pastCityWar(d, war, now) || !ownerMatches || !idle) {
    state.entries.delete(row.id);
    return false;
  }
  const first = state.entries.get(row.id);
  if (first === undefined) {
    state.entries.set(row.id, readStartedAt);
    return false;
  }
  if (readStartedAt - first < 1000) return false;
  const archived = ledger.archiveCityWarHold?.(key, row.id, { fuel, firstReadAt:first, lastReadAt:readStartedAt }) === true;
  if (archived) state.entries.delete(row.id);
  return archived;
}

// 对已有派遣做结算，不发出游戏动作。先按读回前的记录编号限定范围，防止迟到快照释放新占用。
export function settleFleetSnapshot(
  ledger,
  { worldId, playerId, guildId, scenarioId, fleets, events, reports, kills, cargoUids, diamonds, resourceFields, now, readStartedAt,
    readCompletedAt = ledger?.reservationNow?.(), kinds, baseline, warOver = false, releaseMineReturns = false, cityWarRead }
) {
  if (!ledger?.keyRecords || !worldId || !Array.isArray(fleets)) return [];
  const records = readFleetSettlementRecords(ledger, worldId, kinds?.filter(kind => !isFleetSpeed(kind)));
  const changes = !kinds || kinds.some(isFleetSpeed)
    ? settleFleetSpeeds(ledger, { worldId, playerId, fleets, diamonds, now, kinds, baseline }) : [];
  let pirateHistory;
  for (const [key, r] of outstandingFleets(records, worldId, { reconcileReleasedRadar:true, reconcileExpiredCityWar:!!cityWarRead, now })) {
    const d = r.details;
    if (
      isFleetSpeed(d.kind) || (kinds && !kinds.includes(d.kind)) ||
      (baseline && (!baseline[key] || baseline[key].id !== r.id || baseline[key].confirmed !== r.confirmed))
    )
      continue;
    if (d.kind === 'resourceFieldDispatch') {
      if (d.playerId !== playerId || d.scenarioId !== scenarioId || d.guildId && d.guildId !== guildId) continue;
      const matching = fleets.filter(f => f.buildingId === d.buildingId);
      const fleet = matching.length === 1 ? matching[0] : null;
      observeFleetJourney(ledger,key,r,fleet,now,playerId);
      const fieldsKnown = Array.isArray(resourceFields) && resourceFields.every(f => integer(f?.gridIdx) && f.gridIdx >= 0)
        && new Set(resourceFields.map(f => f.gridIdx)).size === resourceFields.length;
      if (fieldsKnown && resourceFields.some(f => f.gridIdx === d.grid)) {
        ledger.resolveKey(key, true, { ...d, active: false, outcome: 'owned' });
        changes.push({ key, reason: '资源田已占领' });
      } else if (d.outcome === 'returnChecking') {
        if (fieldsKnown && integer(now) && now >= d.returnCheckAt) {
          ledger.updateKeyDetails(key, { ...d, outcome: 'returned' });
          changes.push({ key, reason: '复查后仍未确认占领，释放该地块名额' });
        }
      } else if (d.active !== false && resourceFieldFleetActive(fleet, d.grid) && !d.observed) {
        ledger.resolveKey(key, true, { ...d, observed: true });
        changes.push({ key, reason: '资源田舰队已出发' });
      } else if (d.active !== false && fieldsKnown && d.observed && fleetAtHome(fleet) && resourceFieldFleetIdle(fleet)) {
        const review = integer(now) && integer(d.returnCheckSeconds) && d.returnCheckSeconds > 0;
        ledger.resolveKey(key, true, { ...d, active: false, outcome: review ? 'returnChecking' : 'returned',
          ...(review ? { returnedAt: now, returnCheckAt: now + d.returnCheckSeconds } : {}) });
        changes.push({ key, reason: review ? '舰队已返航，保留名额待下轮复查' : '舰队已返航，未新增占领' });
      }
      continue;
    }
    const own = fleets.filter((f) => f.buildingId === d.buildingId);
    if (own.length !== 1) {
      if (cityWarRead && cityWarKinds.has(d.kind)) cityWarIdleReads.get(cityWarRead.client)?.entries.delete(r.id);
      continue;
    }
    const fleet = own[0],
      home = fleetAtHome(fleet);
    if (d.manual && d.playerId && (playerId && d.playerId !== playerId
      || fleet.owner && exactAutomationId(fleet.owner.playerId) !== d.playerId)) continue;
    const following = d.kind === 'cityDispatch' && !!d.follow;
    const timingRequired = cityWarKinds.has(d.kind) && integer(d.queuedAt);
    const exactDispatch = following || d.kind === 'cityDispatch' && timingRequired;
    if (exactDispatch && !cityDispatchFleetMatches(d, fleet, worldId, playerId, guildId, scenarioId)) {
      cityWarIdleReads.get(cityWarRead?.client)?.entries.delete(r.id);
      continue;
    }
    observeFleetJourney(ledger,key,r,fleet,now,playerId);
    if (d.kind === 'chipMineRecall') {
      if (d.player === playerId && home && !fleet.targetGridIdx && (!d.intent || releaseMineReturns)) {
        ledger.resolveKey(key, true, { ...d, active: false });
        changes.push({ key, reason: '硅矿舰队已回港，解除撤回占用' });
      }
      continue;
    }
    if (d.kind === 'radarSend') {
      if (!Array.isArray(events) || !d.eventKey || key !== 'radar-send:' + worldId + ':' + d.eventKey)
        continue;
      if (d.playerId && d.playerId !== playerId || playerId && fleet.owner && exactAutomationId(fleet.owner.playerId) !== playerId)
        continue;
      if (baseline && ['sentAtMs','idleCheckedAt','active'].some(field => baseline[key].details?.[field] !== d[field])) continue;
      const event = events.find((e) => radarKey(e) === d.eventKey);
      if (!r.confirmed && radarDispatchConfirmed({ fleets }, event, d.buildingId)) {
        const resumed = d.active === false && event.state === 2
          ? { ...d, active:true, releaseReason:undefined } : undefined;
        if (ledger.resolveKey(key, true, resumed, { expectedPendingId:r.id }) !== false)
          changes.push({ key, reason: '确认情报派遣' });
      } else if (r.confirmed && home && (!event || event.state === 4 || event.state === 1)) {
        // 同一事件退回待处理、原舰队已经返航，也是这一次派遣的终态。
        const reason = !event ? '事件已离开列表' : event.state === 4 ? '情报可领奖' : radarReturnedReason;
        ledger.updateKeyDetails(key, { ...d, active: false, releaseReason: reason });
        changes.push({ key, reason });
      } else if (!r.confirmed && d.active !== false && playerId && baseline) {
        // 原生委任只是设置。主城位置及真实行军、维修与事件状态才是空闲证据。
        const idle = home && zeroId(fleet.targetGridIdx) && zeroId(fleet.targetCityId) && !fleet.repairing &&
          (zeroId(fleet.moveEndTs) || integer(now) && integer(fleet.moveEndTs) && fleet.moveEndTs <= now) &&
          (!event || event.state === 1 && zeroId(event.startTime));
        const guard = { expectedActivePendingId:r.id };
        if (!idle) {
          if (d.idleCheckedAt != null) ledger.updateKeyDetails(key, { ...d, idleCheckedAt:null }, guard);
          continue;
        }
        const sentAt = d.sentAtMs ?? ledger.reservationTime?.(key);
        if (!integer(readStartedAt) || !integer(readCompletedAt) || readCompletedAt < readStartedAt ||
          !integer(sentAt) || sentAt <= 0 || readStartedAt - sentAt < radarIdleWaitMs) continue;
        if (!integer(d.idleCheckedAt) || d.idleCheckedAt < sentAt) {
          ledger.updateKeyDetails(key, { ...d, idleCheckedAt:readCompletedAt }, guard);
          continue;
        }
        if (readStartedAt - d.idleCheckedAt < radarIdleReadGapMs) continue;
        if (ledger.updateKeyDetails(key, { ...d, active:false, releaseReason:radarIdleReleaseReason }, guard) !== false)
          changes.push({ key, reason:radarIdleReleaseReason });
      }
      continue;
    }
    if(d.kind==='chipMineCombat'){if(r.confirmed&&['won','lost'].includes(d.outcome)&&home){ledger.updateKeyDetails(key,{...d,active:false});changes.push({key,reason:'已核实矿战结果且舰队返航'});}continue;}
    if(d.kind==='limitedBossStage'){const arrived=home&&fleet.cityId===d.cityId;if(arrived||fleet.state===2&&fleet.targetCityId===d.cityId){ledger.resolveKey(key,true,{...d,observed:true,active:!arrived});changes.push({key,reason:arrived?'入侵首领预部署已抵本盟城市':'确认入侵首领预部署行军'});}continue;}
    if (['chipMine','limitedBoss'].includes(d.kind)) {
      const atTarget=integer(d.grid)&&d.grid>0&&((fleet.state===2&&fleet.targetGridIdx===d.grid)||([1,3,5].includes(fleet.state)&&fleet.curGridIdx===d.grid));
      const departure = d.kind === 'limitedBoss' ? limitedBossDeparture(fleet,d) : d;
      if(atTarget&&(!r.confirmed||!d.observed||departure!==d)){ledger.resolveKey(key,true,{...departure,observed:true});changes.push({key,reason:'确认世界专项派遣'});}
      else if(r.confirmed&&d.observed&&home){ledger.updateKeyDetails(key,{...d,active:false});changes.push({key,reason:'世界专项舰队已返航'});}
      continue;
    }
    if (d.kind === 'worldBoss') {
      const atTarget =
        integer(d.grid) &&
        d.grid > 0 &&
        ((fleet.state === 2 && fleet.targetGridIdx === d.grid) ||
          ([3, 5].includes(fleet.state) && fleet.curGridIdx === d.grid));
      if (atTarget && (!r.confirmed || !d.observed)) {
        ledger.resolveKey(key, true, { ...d, observed: true });
        changes.push({ key, reason: '确认首战目标' });
      } else if (r.confirmed && home) {
        const ended = reports?.some((r) => personalBattleMatches(d, r));
        if (d.observed || ended || (integer(d.day) && integer(now) && dayOf(now) > d.day)) {
          ledger.updateKeyDetails(key, { ...d, active: false });
          changes.push({ key, reason: '首战舰队已返航' });
        }
      }
      continue;
    }
    if (['pirateFirst','pirateRepeat'].includes(d.kind)) {
      const first = d.kind === 'pirateFirst';
      const fleetOwner = exactAutomationId(fleet.owner?.playerId);
      if (first && playerId && fleetOwner && fleetOwner !== exactAutomationId(playerId)) continue;
      if (first && kills?.some((k) => k.type === d.type && k.maxKilledLevel >= d.level)) {
        ledger.resolveKey(key, true, { ...d, outcome: 'won' });
        changes.push({ key, reason: '个人首杀等级已确认' });
        continue;
      }
      if (r.confirmed && (home || first && d.active === false) && d.ownBattle && integer(d.battleAt)) {
        const matches = (reports ?? []).filter((report) => personalBattleMatches(d, report));
        if (matches.length === 1) {
          pirateHistory ??= Object.values(recordsInWorld(ledger.keyRecords({ kinds:pirateKinds,
            prefixes:['pirate-first:' + worldId + ':'] }), worldId));
        }
        const competing = pirateHistory?.filter((other) => pirateKinds.includes(other.details?.kind) &&
          other.details.type === d.type && other.details.level === d.level &&
          Math.abs(other.details.battleAt - d.battleAt) <= 2);
        if (
          matches.length === 1 &&
          (d.kind==='pirateRepeat'||!matches[0].win) &&
          competing?.length === 1 &&
          exactAutomationId(matches[0].uid)
        ) {
          ledger.resolveKey(key, true, {
            ...d,
            outcome: matches[0].win?'won':'lost',
            reportId: exactAutomationId(matches[0].uid)
          });
          changes.push({ key, reason: '个人战报确认海盗战果' });
          continue;
        }
      }
      if (first && home && d.active !== false) {
        const sentAt = d.sentAt ?? ledger.reservationTime?.(key);
        const timedOut = integer(sentAt) && sentAt > 0 && integer(now) && now * 1000 - sentAt >= pirateFirstWaitMs(d.resultWaitMinutes);
        if (r.confirmed || timedOut) {
          const reason = r.confirmed ? '首杀舰队已归队，战果继续待核对' : '首杀等待窗口已过且舰队已归队，战果继续待核对';
          ledger.updateKeyDetails(key, { ...d, active: false, releaseReason: reason, releasedAt: now });
          changes.push({ key, reason });
        }
      }
      continue;
    }
    if (d.kind === 'treasureDispatch') {
      if (
        !r.confirmed &&
        d.uid > 0 &&
        exactAutomationId(fleet.treasureLootUid) === exactAutomationId(d.uid)
      ) {
        if (d.playerId && d.playerId !== playerId) continue;
        ledger.resolveKey(key, true, treasureDeparture(fleet, d));
        changes.push({ key, reason: '确认货轮派遣' });
      } else if (
        !r.confirmed &&
        home &&
        exactAutomationId(d.uid) &&
        Array.isArray(cargoUids) &&
        !cargoUids.includes(exactAutomationId(d.uid))
      ) {
        // 已消失的目标无法继续占用归队舰队。是否扣费仍未知，按原规则保留预算。
        ledger.resolveKey(key, false);
        changes.push({ key, reason: '货轮目标消失且舰队已归队' });
      } else if (r.confirmed && d.active === true && d.playerId === playerId && home &&
        (!fleet.owner || exactAutomationId(fleet.owner.playerId) === playerId)) {
        ledger.updateKeyDetails(key, { ...d, active: false });
        changes.push({ key, reason: '巨轮航程已归队' });
      }
      continue;
    }
    if (d.kind === 'citySlot') {
      if (r.confirmed && home) {
        ledger.releaseCompletedKey(key);
        changes.push({ key, reason: '已确认的旧城战槽位已归队' });
      } else if (!r.confirmed && home && warOver) {
        // 城战时段已过、舰队已归队但从未观测到在途：释放槽位；是否扣费未知，按原规则保留预算。
        ledger.resolveKey(key, false);
        changes.push({ key, reason: '城战已结束，未确认槽位随归队释放并保留汽油预算' });
      }
      continue;
    }
    if (d.kind === 'cityMove') {
      const arrived = [1, 3, 5].includes(fleet.state) && fleet.cityId === d.cityId;
      const moving = fleet.state === 2 && fleet.targetCityId === d.cityId;
      if (!r.confirmed && (arrived || moving)) {
        const evidence = moving ? { ...d,moveStartTs:fleet.moveStartTs,
          fromCityId:fleet.startCityId || d.fromCityId } : { ...d,arrivalConfirmedAt:now };
        if (ledger.resolveKey(key, true, evidence, {expectedPendingId:r.id}) === false) continue;
        observeFleetJourney(ledger,key,{...r,confirmed:true,details:evidence},fleet,now,playerId);
        changes.push({ key, reason: '确认舰队派遣' });
      }
      if (arrived || r.confirmed && [1, 3, 4, 5].includes(fleet.state)) {
        ledger.releaseCompletedKey(key);
        changes.push({ key, reason: '派遣已结束，释放舰队槽位' });
      }
      continue;
    }
    if (repairKinds.has(d.kind) || d.kind === 'cityDispatch') {
      if (d.playerId && playerId && d.playerId !== playerId
        || fleet.owner && playerId && exactAutomationId(fleet.owner.playerId) !== playerId) continue;
      let confirmed = r.confirmed;
      if (!confirmed) {
        if (cityWarKinds.has(d.kind) && baseline && cityWarRead && archiveIdleCityWar(ledger, key, r, fleet,
          { ...cityWarRead, now, readStartedAt, worldId, playerId, guildId })) {
          changes.push({ key, reason: '城战旧批次结果未知，已核对舰队归队和汽油库存并解除占用' });
          continue;
        }
        if (r.expired || timingRequired && (!integer(d.sentAt) || d.sentAt < d.queuedAt || !integer(now) || d.sentAt > now)) continue;
        const observed = repairKinds.has(d.kind)
          ? (fleet.state === 4 && fleet.repairing?.endTs > now) ||
            (integer(fleet.durability) &&
              integer(d.beforeDurability) &&
              fleet.durability > d.beforeDurability)
          : (fleet.state === 2 && fleet.targetCityId === d.cityId) ||
            (fleet.cityId === d.cityId &&
              ([3, 5].includes(fleet.state) || (fleet.state === 1 && (fleet.curGridIdx > 0 || d.manual === true || following && d.alliedTransfer === true))));
        if (!observed) continue;
        const repairStart = fleet.repairing?.startTs;
        const observedRepair = repairKinds.has(d.kind) && fleet.state === 4 && integer(d.sentAt)
          && integer(repairStart) && repairStart >= d.sentAt;
        if (timingRequired && d.kind === 'cityRepair' && fleet.state === 4 && integer(repairStart) && !observedRepair) continue;
        const departureAt = d.kind === 'cityDispatch' ? cityDispatchDepartureAt(fleet, { ...d, playerId: d.playerId ?? playerId }, now) : null;
        // 短航程可能首个回包即已到城。只记本次已观察到的抵达时间，供反向航程核对。
        const arrived = d.kind === 'cityDispatch' && d.manual !== true && fleet.state !== 2 && fleet.cityId === d.cityId
          && d.moveStartTs == null && d.playerId && d.playerId === playerId && String(d.worldId) === String(worldId)
          && d.guildId && (!guildId || d.guildId === guildId)
          && (!fleet.ownerPlayerId || exactAutomationId(fleet.ownerPlayerId) === playerId)
          && (!exactAutomationId(fleet.owner?.guildId) || exactAutomationId(fleet.owner.guildId) === d.guildId)
          && zeroId(fleet.treasureLootUid) && !fleet.chipWar?.rewardTs
          && integer(d.fromCityId) && d.fromCityId > 0 && integer(d.cityId) && d.cityId > 0 && d.fromCityId !== d.cityId
          && integer(d.warStartTime) && d.warStartTime > 0 && integer(d.sentAt) && d.sentAt >= d.warStartTime
          && integer(now) && now >= d.sentAt
          && (!timingRequired || [fleet.moveStartTs, fleet.moveEndTs].every(at => zeroId(at) || integer(at) && at >= d.sentAt && at <= now));
        if (exactDispatch && departureAt === null && !arrived) continue;
        const evidence = observedRepair ? { ...d, playerId: d.playerId ?? playerId, repairStart }
          : departureAt !== null ? { ...d, playerId: d.playerId ?? playerId, moveStartTs: departureAt,
            ...(exactDispatch && {moveEndTs:fleet.moveEndTs}) }
          : arrived ? { ...d, arrivalConfirmedAt: now } : undefined;
        if (ledger.resolveKey(key, true, evidence, d.kind === 'cityDispatch' ? { expectedPendingId: r.id } : undefined) === false) continue;
        if (d.kind==='cityDispatch' && (departureAt!==null || arrived))
          observeFleetJourney(ledger,key,{...r,confirmed:true,details:evidence},fleet,now,playerId);
        confirmed = true;
        changes.push({ key, reason: '确认城战或维修' });
      }
      if (confirmed && home) {
        const followReturned = following && cityFollowReturned(d, fleet, now);
        // 行军尚未到达时出现的旧空闲快照，不能切断后续返航证据。
        if (following && !followReturned && integer(now) && (
          now <= (d.moveStartTs ?? d.arrivalConfirmedAt ?? d.sentAt) ||
          now < (d.journey?.returning?.endAt ?? d.moveEndTs)
        )) continue;
        ledger.releaseCompletedKey(key, { expectedRecordId:r.id, followReturned });
        changes.push({ key, reason: followReturned ? '本队已确认归队，可重新核对盟友行程'
          : following ? '本队已空闲，保留原跟随行程凭据' : '已返航，释放舰队槽位' });
      }
    }
  }
  if (changes.length && (!kinds || kinds.includes('worldBoss'))) {
    const updated = ledger.keyRecords({ kinds:['worldBossBatch', 'worldBoss'] });
    for (const [key, record] of Object.entries(updated)) {
      if (record.confirmed || record.details?.kind !== 'worldBossBatch' || !key.startsWith('world-boss:' + worldId + ':')) continue;
      if (Object.values(updated).some(child => child.confirmed && child.details?.kind === 'worldBoss' && child.details.batchKey === key))
        ledger.resolveKey(key, true);
    }
  }
  return changes;
}

// 分轮读取个人战报。海盗战果要求完整且没有重复编号的列表。
const reportCache = new WeakMap();
export function invalidateFleetReports(client) {
  reportCache.delete(client);
}
async function completionReports(client, worldId, records) {
  const signature = JSON.stringify([client.connectionEpoch, worldId, ...records.map((r) => [r.id, r.details.battleAt])]);
  const previous = reportCache.get(client);
  if (previous?.signature === signature && previous.finishedAt !== null && Date.now() - previous.finishedAt < 60000)
    return previous.reports;
  const scan = previous?.signature === signature && previous.finishedAt === null ? previous : {
    signature, pageNo: 0, total: null, received: 0, seenIds: new Set(), found: new Map(),
    consistent: true, complete: false, finishedAt: null, reports: []
  };
  reportCache.set(client, scan);
  const deadline = Date.now() + 8000;
  for (let n = 0; n < 2 && scan.pageNo < 200 && Date.now() < deadline; n++) {
    const page = await client.request('CampaignReportsRequest', { pageNo: scan.pageNo }, 'CampaignReportsResponse',
      Math.max(1, deadline - Date.now()));
    if (reportCache.get(client) !== scan) return [];
    if (!Array.isArray(page?.reports) || !integer(page.total) || page.total < 0 ||
        (scan.total !== null && scan.total !== page.total)) {
      reportCache.delete(client);
      return [];
    }
    scan.total = page.total;
    scan.received += page.reports.length;
    scan.pageNo++;
    for (const report of page.reports) {
      const id = exactAutomationId(report?.uid);
      if (!id || scan.seenIds.has(id)) scan.consistent = false;
      else scan.seenIds.add(id);
      if (records.some((r) => personalBattleMatches(r.details, report))) {
        if (id) scan.found.set(id, report);
        else if (report.type === 5) scan.found.set('boss:' + report.worldBoss.bossId, report);
      }
    }
    if (scan.received >= scan.total) {
      scan.complete = scan.consistent && scan.received === scan.total && scan.seenIds.size === scan.total;
      scan.finishedAt = Date.now();
      break;
    }
    if (!page.reports.length ||
      records.every(
        (r) =>
          r.details.kind === 'worldBoss' &&
          [...scan.found.values()].some((rep) => personalBattleMatches(r.details, rep))
      )
    ) {
      scan.finishedAt = Date.now();
      break;
    }
  }
  if (scan.pageNo >= 200) scan.finishedAt = Date.now();
  scan.reports = [...scan.found.values()].filter((r) => r.type === 5 || scan.complete);
  return scan.reports;
}

const checking = new WeakMap();
export function fleetRecoveryNeeded(ledger, owner) {
  return Object.keys(ledger.keyRecords({ kinds:['worldBossLineup'] })).length > 0 || hasPendingFleetSpeed(ledger, owner);
}

export async function checkFleetSettlement(client, player, ledger, { afterPush = false, releaseMineReturns = false } = {}) {
  const worldId = exactAutomationId(player?.worldId),
    owner = exactAutomationId(player?.playerId),
    guildId = exactAutomationId(player?.guildId),
    scenarioId = player?.scenarioId || 1;
  const epoch = client.connectionEpoch;
  const sameOwner = () =>
    client.connectionEpoch === epoch && exactAutomationId(player.worldId) === worldId && exactAutomationId(player.playerId) === owner &&
    exactAutomationId(player.guildId) === guildId && (player.scenarioId || 1) === scenarioId;
  if (!ledger?.keyRecords || !worldId) return [];
  const active = checking.get(client);
  if (active) {
    if (!afterPush) return active;
    await active;
    return checkFleetSettlement(client, player, ledger, { releaseMineReturns });
  }
  const expiredSpeeds = settleFleetSpeeds(ledger, { worldId, playerId: owner });
  const baseline = readFleetSettlementRecords(ledger, worldId), clock = () => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000),
    outstanding = outstandingFleets(baseline, worldId, { reconcileReleasedRadar:true, reconcileExpiredCityWar:true, now:clock() });
  reconcilePirateFlights(client, ledger.keyRecord, worldId);
  if (!outstanding.length) return expiredSpeeds;
  const job = (async () => {
    const kinds = new Set(outstanding.map(([, record]) => record.details.kind));
    const read = async (name) => {
      try {
        return await client.request(name + 'Request', {}, name + 'Response', 8000);
      } catch {
        return null;
      }
    };
    const readStartedAt = ledger.reservationNow?.();
    const oldCityHolds = outstanding.filter(([key, record]) => {
      const d = record.details, at = ledger.reservationTime?.(key);
      return cityWarKinds.has(d.kind) && !record.confirmed && d.playerId === owner && d.worldId === worldId &&
        d.guildId === guildId && integer(at) && readStartedAt >= at + 120000 &&
        (!integer(d.warEndTime) || d.warEndTime <= clock());
    });
    const [own, radar, pirate, cargo, wallet, war, bag] = await Promise.all([
      read('MyFleets'),
      kinds.has('radarSend') ? read('RadarInfo') : null,
      kinds.has('pirateFirst') ? read('PirateKillRecord') : null,
      kinds.has('treasureDispatch') ? read('TreasureLootList') : null,
      [...kinds].some(isFleetSpeed) ? read('AllResource') : null,
      oldCityHolds.length ? read('WarDeclaration') : null,
      oldCityHolds.length ? read('AllItem') : null,
    ]);
    if (!Array.isArray(own?.fleets) || !sameOwner() || client.connected === false) {
      cityWarIdleReads.delete(client);
      return expiredSpeeds;
    }
    // 返航后的持有列表必须晚于舰队快照，避免拿出发前的列表判定本次未占领。
    const fields = kinds.has('resourceFieldDispatch') ? await read('MyResFields') : null;
    if (!sameOwner() || client.connected === false) return expiredSpeeds;
    const now = clock();
    const cargoIds = Array.isArray(cargo?.treasure)
      ? cargo.treasure.map((t) => exactAutomationId(t.uid))
      : null;
    const ruby = wallet?.list?.filter(row => row.res === 4);
    const snapshot = {
      worldId, playerId: owner, guildId, scenarioId, fleets: own.fleets, events: radarEvents(radar?.radarInfo), kills: pirate?.records,
      resourceFields: fields?.info?.fields,
      diamonds: ruby?.length === 1 ? normalize(ruby[0].amount) : null,
      cargoUids: cargoIds && cargoIds.every(Boolean) && new Set(cargoIds).size === cargoIds.length ? cargoIds : null,
      now, readStartedAt, baseline, releaseMineReturns,
      cityWarRead:{ client, war:Array.isArray(war?.declarations) ? war : null, fuel:cityWarFuel(bag) },
    };
    const changes = [...expiredSpeeds, ...settleFleetSnapshot(ledger, snapshot)];
    reconcilePirateFlights(client, ledger.keyRecord, worldId);
    const needReport = outstanding
      .map(([, r]) => r)
      .filter((r) => {
        const released = r.details.kind === 'pirateFirst' && r.details.active === false;
        if (!r.confirmed || !released && !own.fleets.some((f) => f.buildingId === r.details.buildingId && fleetAtHome(f))) return false;
        if (r.details.kind === 'worldBoss') return !r.details.observed && dayOf(now) === r.details.day;
        return (
          ['pirateFirst','pirateRepeat'].includes(r.details.kind) &&
          r.details.ownBattle &&
          integer(r.details.battleAt) &&
          (r.details.kind==='pirateRepeat'||!pirate?.records?.some((k) => k.type === r.details.type && k.maxKilledLevel >= r.details.level))
        );
      });
    if (!needReport.length) return changes;
    let reports;
    try { reports = await completionReports(client, worldId, needReport); }
    catch { return changes; }
    if (reports.length && sameOwner() && client.connected !== false) {
      changes.push(...settleFleetSnapshot(ledger, { ...snapshot, reports, kinds: ['pirateFirst', 'pirateRepeat', 'worldBoss'] }));
      reconcilePirateFlights(client, ledger.keyRecord, worldId);
    }
    return changes;
  })();
  checking.set(client, job);
  try {
    return await job;
  } finally {
    if (checking.get(client) === job) checking.delete(client);
  }
}
