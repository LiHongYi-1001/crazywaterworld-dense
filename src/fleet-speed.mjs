import { limitOrUnlimited } from './configured-limits.mjs';
import { createHash } from 'node:crypto';
import { exactAutomationId } from './automation-policy.mjs';
import { rewardData } from './missing-rewards.mjs';
import { createCityRepairReports } from './city-war-repair-reports.mjs';
import { CITY_WAR_CONFIRM_MS, CITY_WAR_READ_MS, CITY_WAR_RETRY_MS, cityWarDeadlineError, cityWarReadTimeout } from './city-war-budget.mjs';

const watchers = new WeakMap();
const sending = new WeakSet();
const rejected = new WeakMap();
const rejectionTimers = new WeakMap();
function expireSpeedRejections(failures) {
  if (rejectionTimers.has(failures)) return;
  const now = Date.now();
  let next = Infinity;
  for (const [key, record] of failures) {
    if (record.until <= now) failures.delete(key);
    else next = Math.min(next, record.until);
  }
  if (!Number.isFinite(next)) return;
  const timer = setTimeout(() => {
    rejectionTimers.delete(failures);
    expireSpeedRejections(failures);
  }, Math.max(1, next - now));
  timer.unref?.();
  rejectionTimers.set(failures, timer);
}
const integer = (value, minimum = 0) => Number.isSafeInteger(value) && value >= minimum;
const numberOf = id => /^([1-9]\d*)远征船$/.exec(id ?? '')?.[1];
const zeroId = value => value == null || value === 0 || value === '0' || value.low === 0 && value.high === 0;
const dayOf = seconds => Math.floor((seconds + 28800) / 86400);
const clock = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
const secondsToConfirm = 180;
const requestTimeout = 8000;
const clockMs = ledger => ledger.reservationNow?.() ?? Date.now();

export const inCityWarWindow = ({ startTime, endTime }, now) =>
  integer(startTime, 1) && integer(endTime, startTime + 1) && integer(now, 1) && now >= startTime && now < endTime;

const speedKinds = ['cityWarSpeed', 'treasureSpeed', 'manualFleetSpeed'];
const speedOriginKinds = ['cityRepair', 'cityDispatch', 'treasureRepair', 'treasureDispatch'];
export const isFleetSpeed = kind => speedKinds.includes(kind);
export { speedKinds as fleetSpeedKinds };
const fleetSpeedPrefix = snapshot => 'fleet-speed:' + snapshot.worldId + ':' + snapshot.playerId + ':';
export function fleetSpeedKeySelection(snapshot) {
  return { kinds:speedKinds, prefixes:[fleetSpeedPrefix(snapshot)] };
}

export function fleetSpeedControlKey(activity, { repair, returning }) {
  if (repair) return activity + '.repairSpeedUp';
  if (returning) return activity + '.returnSpeedUp';
  return activity === 'cityWar' ? 'cityWar.dispatchSpeedUp' : 'treasure.marchSpeedUp';
}

function travelTargetSeconds(activity, policy, returning) {
  if (returning) return policy.returnTargetSeconds;
  return activity === 'cityWar' ? policy.dispatchTargetSeconds : policy.marchTargetSeconds;
}

export function watchFleetSpeed(client) {
  if (watchers.has(client)) return watchers.get(client);
  let reported = null, projected = null, unpriced = 0, uncertainBase = false;
  let pricingEpoch = 0, pricingDay = dayOf(clock(client));
  let version = 0, warVersion = 0, windowVersion = 0, cityVersion = 0, unknownFleetVersion = 0;
  const fleetVersions = new Map(), cityVersions = new Map();
  const repairing = new Map();
  const cityRepairFlights = new Map();
  const cityReports = createCityRepairReports(client);
  const observeCityRepair = fleet => {
    const id = fleet?.buildingId;
    if (!numberOf(id)) return;
    const playerId = exactAutomationId(fleet.owner?.playerId ?? fleet.ownerPlayerId);
    const guildId = exactAutomationId(fleet.owner?.guildId);
    if (!playerId || !guildId || fleet.autoFight?.isOn !== true || !zeroId(fleet.treasureLootUid) || fleet.chipWar?.rewardTs > 0) {
      cityRepairFlights.delete(id);
      return;
    }
    const previous = cityRepairFlights.get(id);
    const same = previous?.playerId === playerId && previous.guildId === guildId ? previous : null;
    const { cityId, state, durability, moveStartTs, moveEndTs, targetCityId } = fleet;
    const fromCityId = fleet.startCityId || cityId;
    if ((state === 5 || state === 3) && integer(cityId, 1)) {
      const at = clock(client);
      const previousFight = same?.battle?.cityId === cityId && !same.voyage ? same.battle.fightingSince : null;
      const battle = { cityId, at, fightingSince: state === 3 ? previousFight ?? at : null };
      cityRepairFlights.set(id, { playerId, guildId, battle });
    } else if (state === 2 && integer(fromCityId, 1) && integer(targetCityId, 1) && fromCityId !== targetCityId
      && integer(moveStartTs, 1) && integer(moveEndTs, moveStartTs + 1) && integer(durability)) {
      const sameLeg = !same?.voyage || (same.voyage.moveStartTs === moveStartTs && same.voyage.targetCityId === targetCityId);
      const battle = sameLeg && same?.battle?.cityId === fromCityId ? same.battle : null;
      cityRepairFlights.set(id, { playerId, guildId, battle, voyage: { fromCityId, targetCityId, moveStartTs, moveEndTs, durability } });
    } else {
      // 游戏先推送返抵，随后才推送同一次返航开始的自动维修。
      const voyage = same?.voyage;
      if (voyage && voyage.targetCityId === cityId && voyage.durability === durability
        && (state === 1 || state === 4 && fleet.repairing?.startTs === voyage.moveEndTs)) return;
      cityRepairFlights.delete(id);
    }
  };
  const resetPricing = () => {
    pricingDay = dayOf(clock(client));
    reported = projected = null;
    unpriced = 0;
    uncertainBase = false;
    pricingEpoch++;
  };
  const syncPricingDay = () => { if (pricingDay !== dayOf(clock(client))) resetPricing(); };
  const listeners = new Set();
  const notify = fleets => { for (const listener of listeners) listener(fleets); };
  const watcher = {
    get version() { return version; },
    get warVersion() { return warVersion; },
    get windowVersion() { return windowVersion; },
    get cityVersion() { return cityVersion; },
    cityChangedSince(since, from, to) { return Math.max(cityVersions.get(from) ?? 0, cityVersions.get(to) ?? 0) > since; },
    fleetVersion(id) { return unknownFleetVersion + (fleetVersions.get(id) ?? 0); },
    cityRepairFlights() { return Object.fromEntries(cityRepairFlights); },
    cityReports,
    repairMinutes() { syncPricingDay(); return uncertainBase || unpriced ? null : projected; },
    markUnpriced() { syncPricingDay(); uncertainBase = true; },
    reserveRepair(minutes) {
      syncPricingDay();
      const counted = !uncertainBase && !unpriced && projected !== null && integer(projected + minutes);
      if (counted) projected += minutes;
      else unpriced++;
      return { epoch: pricingEpoch, minutes, counted, cancelled: false };
    },
    cancelRepair(ticket) {
      syncPricingDay();
      if (!ticket || ticket.cancelled || ticket.epoch !== pricingEpoch) return;
      ticket.cancelled = true;
      if (ticket.counted) projected = Math.max(reported ?? 0, projected - ticket.minutes);
      else unpriced--;
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
  client.on?.('message', ({ name, body }) => {
    if (name === 'CampaignReportsResponse') cityReports.observe(body?.reports, body?.total);
    if (name === 'SCNewCampaignReport') {
      cityReports.invalidate();
      if ([...repairing.keys()].some(id => cityRepairFlights.get(id)?.voyage)) notify();
    }
    if ((name === 'SCMyFleetUpdate' || name === 'MyFleetsResponse') && Array.isArray(body?.fleets)) {
      const seen = new Set();
      for (const fleet of body.fleets) {
        observeCityRepair(fleet);
        const id = fleet?.buildingId;
        if (!numberOf(id)) continue;
        seen.add(id);
        const signature = fleet.state === 4 ? JSON.stringify([fleet.repairing?.startTs, fleet.repairing?.endTs,
          fleet.repairing?.endDura, fleet.durability, fleet.maxDura, fleet.cityId, fleet.autoFight?.isOn,
          exactAutomationId(fleet.owner?.playerId ?? fleet.ownerPlayerId), exactAutomationId(fleet.owner?.guildId),
          exactAutomationId(fleet.treasureLootUid), fleet.chipWar?.rewardTs]) : undefined;
        if (name === 'MyFleetsResponse' && signature !== repairing.get(id))
          fleetVersions.set(id, (fleetVersions.get(id) ?? 0) + 1);
        if (signature) repairing.set(id, signature);
        else repairing.delete(id);
      }
      if (name === 'MyFleetsResponse') for (const id of repairing.keys()) {
        if (seen.has(id)) continue;
        repairing.delete(id);
        cityRepairFlights.delete(id);
        fleetVersions.set(id, (fleetVersions.get(id) ?? 0) + 1);
      }
    }
    if (name === 'SCSpeedUp') {
      syncPricingDay();
      const fleet = body?.data?.filter(row => row.type === 4);
      if (fleet?.length === 1 && integer(fleet[0].minutes)) {
        reported = Math.max(reported ?? 0, fleet[0].minutes);
        projected = Math.max(projected ?? 0, reported);
      } else if (fleet?.length) watcher.markUnpriced();
      version++;
    }
    if (name === 'SCMyFleetUpdate') {
      if (Array.isArray(body?.fleets) && body.fleets.every(fleet => fleet?.buildingId)) {
        for (const { buildingId } of body.fleets) fleetVersions.set(buildingId, (fleetVersions.get(buildingId) ?? 0) + 1);
      } else unknownFleetVersion++;
      notify(body?.fleets);
    }
    const guildChanged = name === 'SCJoinGuild' || name === 'SCLeaveGuild';
    const windowChanged = guildChanged || name === 'SCCityWarTime';
    if (guildChanged) { cityRepairFlights.clear(); cityReports.clear(); version++; }
    if (windowChanged) windowVersion++;
    const cities = name === 'SCity' && Array.isArray(body?.cities)
      ? body.cities.filter(city => city && Object.hasOwn(city, 'guildIdx')) : [];
    for (const city of cities) if (integer(city.id, 1)) cityVersions.set(city.id, ++cityVersion);
    // 已知城池只影响经过该城的航程。无法识别城池、宣战和时段变化需要重新检查。
    const warChanged = windowChanged || name === 'SCWarDeclaration' || name === 'SCRemoveDeclaration'
      || cities.some(city => !integer(city.id, 1));
    if (warChanged) warVersion++;
    if (warChanged || cities.length) notify();
    if (['SCServerTimeChanged', 'SCDailyTaskReset'].includes(name)) { syncPricingDay(); version++; }
  });
  client.on?.('close', () => { resetPricing(); repairing.clear(); cityVersions.clear(); cityRepairFlights.clear(); cityReports.clear(); version++; warVersion++; windowVersion++; });
  watchers.set(client, watcher);
  return watcher;
}

export function repairSpeedQuote(config, seconds, usedMinutes = null) {
  const tiers = [...(config?.tables?.SpeedUpRubyCfg?.data ?? [])].sort((a, b) => a.minute - b.minute);
  if (!integer(seconds, 1) || !tiers.length || tiers[0].minute !== 0 || tiers.some((row, index) =>
    !integer(row.minute) || !Number.isFinite(row.fleet) || row.fleet <= 0 || index > 0 && row.minute <= tiers[index - 1].minute)) return null;
  const minutes = Math.ceil(seconds / 60);
  if (usedMinutes === null) return {
    minutes, exact: false,
    minimum: Math.ceil(minutes * Math.min(...tiers.map(row => row.fleet))),
    cost: Math.ceil(minutes * Math.max(...tiers.map(row => row.fleet))),
  };
  if (!integer(usedMinutes)) return null;
  let left = minutes, used = usedMinutes, cost = 0;
  while (left > 0) {
    const index = tiers.findLastIndex(row => row.minute <= used);
    const count = Math.min(left, (tiers[index + 1]?.minute ?? Infinity) - used);
    cost += count * tiers[index].fleet;
    used += count;
    left -= count;
  }
  cost = Math.ceil(cost);
  return integer(cost, 1) ? { minutes, exact: true, minimum: cost, cost } : null;
}


function sameOwner(fleet, playerId) {
  return fleet.owner ? exactAutomationId(fleet.owner.playerId) === playerId
    : !fleet.ownerPlayerId || fleet.ownerPlayerId === playerId;
}

function fleetActivity(details) {
  if (details.kind === 'cityRepair' || details.kind === 'cityDispatch') return 'cityWar';
  if (details.kind === 'treasureRepair' || details.kind === 'treasureDispatch') return 'treasure';
  return null;
}

export function cityDispatchDepartureAt(fleet, details, now) {
  if (!fleet || !details.playerId || fleet.buildingId !== details.buildingId || !sameOwner(fleet, details.playerId)
    || fleet.state !== 2 || !zeroId(fleet.treasureLootUid) || fleet.chipWar?.rewardTs > 0
    || !integer(details.fromCityId, 1) || !integer(details.cityId, 1) || details.fromCityId === details.cityId
    || (fleet.startCityId || fleet.cityId) !== details.fromCityId || fleet.targetCityId !== details.cityId
    || !integer(details.sentAt, 1) || !integer(fleet.moveStartTs, details.sentAt) || !integer(now, fleet.moveStartTs)
    || !integer(fleet.moveEndTs, fleet.moveStartTs + 1)) return null;
  return fleet.moveStartTs;
}

function flightPhase(fleet, details, now) {
  if (fleet.state !== 2 || !integer(details.sentAt, 1) || !integer(fleet.moveStartTs, details.sentAt)
    || !integer(fleet.moveEndTs, fleet.moveStartTs + 1)) return null;
  const departure = integer(details.moveStartTs, details.sentAt);
  const outbound = departure && details.moveStartTs === fleet.moveStartTs;
  if (details.kind === 'cityDispatch') {
    const from = fleet.startCityId || fleet.cityId;
    if (!zeroId(fleet.treasureLootUid) || !integer(details.fromCityId, 1) || !integer(details.cityId, 1)
      || details.fromCityId === details.cityId) return null;
    if (outbound && details.fromCityId === from && details.cityId === fleet.targetCityId) return 'outbound';
    const returning = departure ? fleet.moveStartTs > details.moveStartTs
      : details.moveStartTs == null && integer(details.arrivalConfirmedAt, details.sentAt)
        && fleet.moveStartTs >= details.arrivalConfirmedAt && integer(now, fleet.moveStartTs);
    if (returning && details.cityId === from && details.fromCityId === fleet.targetCityId) return 'return';
  } else if (departure && fleet.moveStartTs >= details.moveStartTs && details.active === true
    && integer(Number(details.uid), 1) && integer(details.targetGridIdx, 1)) {
    const sameShip = Number(details.uid) === fleet.treasureLootUid;
    if (outbound && sameShip && details.targetGridIdx === fleet.targetGridIdx) return 'outbound';
    const toPort = integer(details.startGridIdx, 1) && integer(fleet.targetGridIdx, 1)
      ? details.startGridIdx === fleet.targetGridIdx
      : integer(details.startCityId, 1) && details.startCityId === fleet.targetCityId;
    if (!outbound && (sameShip || zeroId(fleet.treasureLootUid)) && details.targetGridIdx === fleet.startGridIdx
      && fleet.startGridIdx !== fleet.targetGridIdx && toPort) return 'return';
  }
  return null;
}

export function cityRepairReturn(snapshot, fleet) {
  const flight = snapshot.cityRepairFlights?.[fleet.buildingId];
  const voyage = flight?.voyage, repairStart = fleet.repairing?.startTs;
  if (fleet.state !== 4 || !voyage || !snapshot.guildId || flight.playerId !== snapshot.playerId ||
    flight.guildId !== snapshot.guildId || !inCityWarWindow(snapshot, voyage.moveStartTs) ||
    !inCityWarWindow(snapshot, repairStart) || !integer(snapshot.now, repairStart) ||
    !zeroId(fleet.treasureLootUid) || fleet.chipWar?.rewardTs > 0 || fleet.autoFight?.isOn !== true ||
    voyage.targetCityId !== fleet.cityId || voyage.moveEndTs !== repairStart || voyage.durability !== fleet.durability) return null;
  return voyage;
}

export function cityRepairReportStart(snapshot, fleet, voyage) {
  const battle = snapshot.cityRepairFlights[fleet.buildingId].battle;
  return battle?.cityId === voyage.fromCityId && integer(battle.fightingSince, snapshot.startTime)
    ? Math.min(battle.fightingSince, voyage.moveStartTs) : voyage.moveStartTs;
}

export function cityRepairReport(snapshot, fleet, voyage) {
  if (!voyage) return null;
  const earliest = cityRepairReportStart(snapshot, fleet, voyage);
  const reports = (snapshot.cityRepairReports?.[fleet.buildingId] ?? []).filter(r =>
    (!r.scenarioId || r.scenarioId === snapshot.scenarioId) &&
    r.coveredSince <= earliest && r.coveredUntil >= voyage.moveStartTs && integer(r.at, earliest) && r.at <= voyage.moveStartTs);
  // 同一场连续作战可以有多份战报，优先采用服务器在返航出发时结算的那一份。
  const exact = reports.filter(r => r.at === voyage.moveStartTs);
  const candidates = exact.length ? exact : reports;
  return candidates.length === 1 && candidates[0].cityId === voyage.fromCityId ? candidates[0] : null;
}

function cityRepairAfterReturn(snapshot, fleet, details, voyage, report) {
  const flight = snapshot.cityRepairFlights?.[fleet.buildingId];
  const departure = details.moveStartTs ?? details.arrivalConfirmedAt;
  if (!voyage || details.manual || details.worldId !== snapshot.worldId || details.guildId !== snapshot.guildId
    || details.warStartTime !== snapshot.startTime || details.warEndTime !== snapshot.endTime
    || !integer(details.sentAt, snapshot.startTime) || !integer(departure, details.sentAt)
    || voyage.moveStartTs <= departure || (voyage.targetCityId !== details.fromCityId && !report)) return false;
  const battleAt = voyage.targetCityId === details.fromCityId ? flight.battle?.at : flight.battle?.fightingSince;
  return voyage.fromCityId === details.cityId || flight.battle?.cityId === voyage.fromCityId
    && integer(battleAt, departure) && battleAt <= voyage.moveStartTs;
}

// 按原任务记录确认维修、去程或已抵达后的原路返航。
export function fleetSpeedOrigin(snapshot, fleet, keys) {
  if (!snapshot.playerId || !snapshot.worldId || !numberOf(fleet.buildingId) || !sameOwner(fleet, snapshot.playerId)
    || fleet.chipWar?.rewardTs > 0) return null;
  const matches = [], repairsAfterReturn = [];
  const voyage = cityRepairReturn(snapshot, fleet);
  const report = cityRepairReport(snapshot, fleet, voyage);
  for (const [key, record] of Object.entries(keys)) {
    const d = record.details;
    if (key.split(':')[1] !== String(snapshot.worldId) || !record.confirmed || record.expired || !record.id || !d || d.buildingId !== fleet.buildingId
      || d.playerId !== snapshot.playerId || d.worldId != null && String(d.worldId) !== String(snapshot.worldId)
      || d.guildId && d.guildId !== snapshot.guildId) continue;
    const activity = fleetActivity(d);
    if (!activity) continue;
    let phase;
    if (d.kind === 'cityRepair' || d.kind === 'treasureRepair') {
      if (fleet.state === 4 && zeroId(fleet.treasureLootUid) && integer(d.repairStart, 1)
        && integer(d.sentAt, 1) && d.repairStart >= d.sentAt && d.repairStart === fleet.repairing?.startTs) phase = 'repair';
    } else if (d.kind === 'cityDispatch' && cityRepairAfterReturn(snapshot, fleet, d, voyage, report)) {
      repairsAfterReturn.push({ activity, phase:'repair', key, id:record.id, details:d });
    } else phase = flightPhase(fleet, d, snapshot.now);
    if (phase) matches.push({ activity, phase, key, id: record.id, details: d });
  }
  if (matches.length) {
    if ((report || repairsAfterReturn.length) && matches.some(row => row.activity !== 'cityWar')) return null;
    return matches.length === 1 ? matches[0] : null;
  }
  if (repairsAfterReturn.length > 1) return null;
  const origin = repairsAfterReturn[0];
  if (!report) return origin ?? null;
  const reportKey = 'city-war-report:' + snapshot.worldId + ':' + snapshot.playerId + ':' + report.id;
  return { ...(origin ?? { activity:'cityWar', phase:'repair', key:reportKey, id:reportKey, details:{} }),
    repairEvidence:{ reportId:report.id, reportedAt:report.at, fromCityId:voyage.fromCityId,
      cityId:voyage.targetCityId, returnStartedAt:voyage.moveStartTs, repairStartedAt:voyage.moveEndTs } };
}

const attemptStart = d => d.start ?? (d.repair ? d.repairStart : d.moveStartTs);
const attemptEnd = d => d.end ?? d.beforeEnd;
const speedActor = (d, snapshot) => isFleetSpeed(d?.kind) && d.playerId === snapshot.playerId && String(d.worldId) === String(snapshot.worldId);
const activeAttempt = (record, snapshot) => !record.confirmed && !record.expired && speedActor(record.details, snapshot);

function pendingSpeedEntries(ledger, snapshot) {
  return Object.entries(ledger.keyRecords({ kinds:speedKinds, pendingOnly:true }))
    .filter(([, record]) => activeAttempt(record, snapshot));
}

export function hasPendingFleetSpeed(ledger, snapshot) {
  return pendingSpeedEntries(ledger, snapshot).length > 0;
}

export function fleetRepairMinutes(keys, snapshot) {
  const uncertain = Object.values(keys).some(({ confirmed, details: d }) => !confirmed && d?.repair && speedActor(d, snapshot)
    && (!d.sentAt || dayOf(d.sentAt) === dayOf(snapshot.now)));
  return uncertain ? null : snapshot.repairMinutes ?? null;
}

export function planFleetSpeed(snapshot, fleet, origin, config, settings, {
  keys, used, pendingDiamonds, plannedDiamonds = 0, repairMinutes, blocked = '',
}) {
  const { activity, phase, key, id, details } = origin;
  const { resources } = settings, policy = settings[activity];
  const city = activity === 'cityWar', repair = phase === 'repair', returning = phase === 'return';
  const mode = repair ? 'repair' : 'dispatch';
  const start = repair ? fleet.repairing.startTs : fleet.moveStartTs;
  const end = repair ? fleet.repairing.endTs : fleet.moveEndTs;
  const remaining = end - snapshot.now;
  const buildingId = fleet.buildingId, number = numberOf(buildingId);
  const uniqueKey = fleetSpeedPrefix(snapshot) + number + ':' + mode + ':' + start;
  const denied = (reason, setting) => ({ reason, setting });
  const setting = fleetSpeedControlKey(activity, { repair, returning });
  const leg = returning ? '回程' : '去程';
  if (policy[setting.split('.')[1]] !== true) return denied('已关闭' + (repair ? '维修' : leg) + '加速', setting);
  if (!integer(end, start + 1) || repair && (!integer(fleet.durability) ||
    !integer(fleet.repairing.endDura, fleet.durability + 1) || fleet.repairing.endDura > fleet.maxDura || !integer(fleet.maxDura, 1)))
    return denied('本次维修或航程状态未确认');
  if (city && !returning && !inCityWarWindow(snapshot, snapshot.now))
    return denied(repair ? '维修钻石加速等待服务器城战时段' : '城战去程加速等待服务器城战时段');
  const previous = keys[uniqueKey] ?? Object.values(keys).find(record => !record.confirmed && speedActor(record.details, snapshot)
    && record.details.buildingId === buildingId && !!record.details.repair === repair && attemptStart(record.details) === start);
  if (previous) return denied(previous.expired ? '本次加速确认已超时，保留原记录' : '本次加速结果待确认');
  if (Object.values(keys).some(record => activeAttempt(record, snapshot))) return denied('上一笔舰队加速结果待确认');
  if (blocked) return denied(blocked);
  const targetSeconds = travelTargetSeconds(activity, policy, returning);
  if (remaining <= 0 || !repair && (!integer(targetSeconds) || remaining <= targetSeconds))
    return denied(repair ? '当前维修已到期' : leg + '剩余时间已达到保留秒数');
  if (!resources?.allowDiamonds) return denied('等待开启全局钻石权限', 'resources.allowDiamonds');
  const lowerMinute = Math.ceil(remaining / 60) - 1;
  const wait = repair ? (lowerMinute === 0 ? remaining : remaining - lowerMinute * 60 + 1) : remaining - targetSeconds;
  const waitLimit = repair ? (policy.repairSpeedUpWaitSeconds ?? 5)
    : ((city ? policy.dispatchSpeedUpWaitSeconds : policy.marchSpeedUpWaitSeconds) ?? 0);
  if (wait <= waitLimit) return { wait, reason: repair
    ? (lowerMinute === 0 ? '将在 ' + wait + ' 秒后自然修好' : '等待 ' + wait + ' 秒降至下一档维修费用')
    : '等待 ' + wait + ' 秒即可达到' + leg + '保留秒数' };
  const marchCost = config?.tables?.WorldParamCfg?.data?.find(row => row.paramName === '行军加速消耗')?.paramValue;
  const quote = repair ? repairSpeedQuote(config, remaining, repairMinutes)
    : { cost: marchCost, minimum: marchCost, exact: true };
  const cost = quote?.cost, diamonds = snapshot.diamonds;
  if (!integer(cost, 1)) return denied('未取得有效加速费用');
  if (![diamonds, pendingDiamonds, resources.diamondThreshold, limitOrUnlimited(resources.diamondDailyLimit), used.diamonds ?? 0].every(value => integer(value)))
    return denied('钻石余额或额度未确认');
  if (diamonds - pendingDiamonds - plannedDiamonds - cost < resources.diamondThreshold)
    return denied('加速后钻石不足保留量', 'resources.diamondThreshold');
  if ((used.diamonds ?? 0) + plannedDiamonds + cost > limitOrUnlimited(resources.diamondDailyLimit))
    return denied('加速超出每日钻石总额度', 'resources.diamondDailyLimit');

  const diamondCounter = activity + 'Diamonds';
  if (!city && (!integer(limitOrUnlimited(policy.dailyDiamondLimit), 1) || !integer(used[diamondCounter] ?? 0)
    || (used[diamondCounter] ?? 0) + plannedDiamonds + cost > limitOrUnlimited(policy.dailyDiamondLimit)))
    return denied('巨轮今日钻石额度不足', 'treasure.dailyDiamondLimit');
  const fleetCounter = activity + 'Fleet' + number + (repair ? 'RepairDiamonds' : 'DispatchDiamonds');
  const limits = policy.fleetSpeedLimits?.[buildingId], singleLimit = limits?.[mode + 'Single'], fleetLimit = limits?.[mode];
  if (singleLimit != null && cost > limitOrUnlimited(singleLimit))
    return denied('加速受本队单次额度限制', activity + '.fleetSpeedLimits');
  if (!integer(used[fleetCounter] ?? 0) || fleetLimit != null && (used[fleetCounter] ?? 0) + cost > limitOrUnlimited(fleetLimit))
    return denied('加速受本队每日额度限制', activity + '.fleetSpeedLimits');
  const target = repair ? { targetDurability: fleet.repairing.endDura } : city
    ? { fromCityId: fleet.startCityId || fleet.cityId, cityId: fleet.targetCityId }
    : { targetUid: Number(details.uid), uid: Number(details.uid), voyageUid: fleet.treasureLootUid,
        startGridIdx: fleet.startGridIdx, targetGridIdx: fleet.targetGridIdx, targetCityId: fleet.targetCityId };
  return { step: { ...target, kind: activity + 'Speed', activity, phase, originKey: key, originId: id,
    ...(origin.repairEvidence ? { repairEvidence:origin.repairEvidence } : {}),
    buildingId, playerId: snapshot.playerId, worldId: snapshot.worldId, repair, returning, start, end, remaining, uniqueKey,
    ...(city ? { warStartTime:details.warStartTime ?? snapshot.startTime, warEndTime:details.warEndTime ?? snapshot.endTime } : {}),
    fleetCounter, fleetLimit:limitOrUnlimited(fleetLimit), diamondCounter, quote, cost, rubyBefore: diamonds, costs: [{ id: 'RUBY', num: cost }],
    request: repair ? 'SpeedUpRepairRequest' : 'SpeedUpFleetRequest',
    body: { buildingId, ...(repair ? { speedUp: { type: 1, useNum: 0 } } : {}) },
  } };
}

export function sameFleetSpeed(a, b) {
  return a.uniqueKey === b.uniqueKey && a.end === b.end && a.phase === b.phase && a.originId === b.originId
    && a.repairEvidence?.reportId === b.repairEvidence?.reportId
    && a.fromCityId === b.fromCityId && a.cityId === b.cityId && a.targetGridIdx === b.targetGridIdx
    && a.startGridIdx === b.startGridIdx && a.targetCityId === b.targetCityId && a.targetDurability === b.targetDurability;
}

function manualFleetRoute(fleet) {
  return {
    fromCityId: fleet.startCityId || fleet.cityId || 0, targetCityId: fleet.targetCityId ?? 0,
    startGridIdx: fleet.startGridIdx ?? 0, targetGridIdx: fleet.targetGridIdx ?? 0,
    voyageUid: exactAutomationId(fleet.treasureLootUid) ?? null,
  };
}

export function planManualFleetSpeed(snapshot, config, settings, ledger, buildingId) {
  const { playerId, worldId, diamonds, now } = snapshot;
  const number = numberOf(buildingId);
  const matches = snapshot.fleets.filter(fleet => fleet.buildingId === buildingId);
  const fleet = matches.length === 1 ? matches[0] : null;
  const { diamondDailyLimit, diamondThreshold } = settings.resources;
  const diamondQuota = { used:ledger.snapshot({ includeFactoryTasks:false }).counters.diamonds ?? 0, limit:limitOrUnlimited(diamondDailyLimit) };
  const denied = reason => ({ diamondQuota, reason });
  if (!number || !worldId || !playerId || !fleet || !sameOwner(fleet, playerId)) return denied('未确认当前角色的舰队');
  if (fleet.state !== 2 && fleet.state !== 4) return denied('舰队当前没有可加速的行军或维修');
  const repair = fleet.state === 4, phase = repair ? 'repair' : 'march';
  const start = repair ? fleet.repairing?.startTs : fleet.moveStartTs;
  const end = repair ? fleet.repairing?.endTs : fleet.moveEndTs;
  const targetDurability = repair ? fleet.repairing?.endDura : undefined;
  if (!integer(start, 1) || !integer(now, start) || !integer(end, start + 1) || repair && (!integer(fleet.durability)
    || !integer(targetDurability, fleet.durability + 1) || !integer(fleet.maxDura, targetDurability)))
    return denied('舰队行军或维修时间未完整同步');
  if (end <= now) return denied('舰队行军或维修已经到期，请刷新');
  const uniqueKey = fleetSpeedPrefix(snapshot) + number + ':' + (repair ? 'repair' : 'dispatch') + ':' + start;
  const previous = ledger.keyRecord(uniqueKey);
  if (previous || hasPendingFleetSpeed(ledger, snapshot))
    return denied(previous?.expired ? '本次加速确认已超时，保留原记录' : '前次舰队加速结果待确认');
  const marchCost = config?.tables?.WorldParamCfg?.data?.find(row => row.paramName === '行军加速消耗')?.paramValue;
  const remaining = end - now;
  const quote = repair ? repairSpeedQuote(config, remaining, snapshot.repairMinutes ?? null)
    : { cost:marchCost, minimum:marchCost, exact:true };
  const cost = quote?.cost, pending = ledger.pendingCounters().diamonds ?? 0;
  if (!integer(cost, 1)) return denied('舰队加速费用未同步');
  if (![diamondQuota.used, diamondQuota.limit, diamondThreshold, diamonds, pending].every(value => integer(value)))
    return denied('钻石余额或额度未确认');
  if (diamondQuota.used + cost > diamondQuota.limit) return denied('超过今日钻石使用额度');
  if (diamonds - pending - cost < diamondThreshold) return denied('钻石不足或低于保留量');
  const route = repair ? {} : manualFleetRoute(fleet);
  const quoteKey = createHash('sha256').update(JSON.stringify([
    worldId, playerId, buildingId, phase, start, end, targetDurability, route,
  ])).digest('hex');
  return { diamondQuota, step: {
    kind:'manualFleetSpeed', manual:true, phase, buildingId, worldId, playerId, repair, start, end, remaining, targetDurability,
    ...route, uniqueKey, quoteKey, cost, quote, rubyBefore:diamonds, costs:[{ id:'RUBY', num:cost }],
    label:repair ? '维修加速' : '行军加速', request:repair ? 'SpeedUpRepairRequest' : 'SpeedUpFleetRequest',
    body:{ buildingId, ...(repair ? { speedUp:{ type:1, useNum:0 } } : {}) },
  } };
}

function boundedSpeedRead(promise, timeout, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeout);
  })]).finally(() => clearTimeout(timer));
}

export async function readFleetSpeedStatus(client, { deadline = Infinity, timeout = requestTimeout } = {}) {
  const watcher = watchFleetSpeed(client);
  const wait = deadline === Infinity ? timeout : cityWarReadTimeout(deadline, timeout);
  const options = deadline === Infinity ? undefined : { deadline:Math.min(deadline, Date.now() + wait) };
  const [wallet, own] = await boundedSpeedRead(Promise.all([
    client.request('AllResourceRequest', {}, 'AllResourceResponse', wait, options).then(rewardData),
    client.request('MyFleetsRequest', {}, 'MyFleetsResponse', wait, options),
  ]), wait, '舰队与钻石余额读取超时');
  const ruby = wallet.list?.filter(row => row.res === 4);
  if (!Array.isArray(own.fleets) || ruby?.length !== 1 || !integer(ruby[0].amount))
    throw new Error('舰队或钻石余额未完整同步');
  // 保留原生委任字段的回包存在性，避免把协议原型上的 false/0 当作实报。
  const fleets = own.fleets.map(fleet => ({ ...rewardData(fleet), autoFight:fleet.autoFight }));
  return { fleets, diamonds: ruby[0].amount, now: clock(client),
    repairMinutes: watcher.repairMinutes(), cityRepairFlights: watcher.cityRepairFlights(),
    cityRepairReports: watcher.cityReports.snapshot() };
}

function debitObserved(fleet, step, snapshot) {
  if (!fleet || !sameOwner(fleet, step.playerId) || !integer(snapshot.diamonds) || !integer(step.rubyBefore)) return null;
  const debit = step.rubyBefore - snapshot.diamonds, start = attemptStart(step), end = attemptEnd(step);
  const quote = step.quote ?? { minimum: step.cost, cost: step.cost, exact: true };
  if (!integer(debit, 1) || !integer(quote.minimum, 1) || debit < quote.minimum
    || debit > quote.cost || quote.exact && debit !== quote.cost) return null;
  const early = snapshot.now < end;
  if (step.repair) {
    if (fleet.state === 4 && fleet.repairing?.startTs === start && integer(fleet.repairing.endTs, start) && fleet.repairing.endTs < end
      || early && [1, 2, 3, 5].includes(fleet.state) && integer(fleet.durability, step.targetDurability)) return debit;
    return null;
  }
  if (step.kind === 'manualFleetSpeed') {
    if (fleet.state === 2) {
      const route = manualFleetRoute(fleet);
      const sameRoute = Object.entries(route).every(([key, value]) => step[key] === value);
      return sameRoute && fleet.moveStartTs === start && integer(fleet.moveEndTs, start) && fleet.moveEndTs < end ? debit : null;
    }
    if (early && [1, 3, 4, 5].includes(fleet.state) && (step.targetGridIdx > 0 && fleet.curGridIdx === step.targetGridIdx
      || step.targetCityId > 0 && fleet.cityId === step.targetCityId && (!fleet.curGridIdx || fleet.curGridIdx === step.targetGridIdx))) return debit;
    return null;
  }
  const city = step.kind === 'cityWarSpeed';
  if (city && early && [1, 3, 5].includes(fleet.state) && fleet.cityId === step.cityId && zeroId(fleet.treasureLootUid)) return debit;
  if (!city && step.returning && early && fleet.state === 1 && fleet.curGridIdx === 0 && zeroId(fleet.treasureLootUid)
    && (!step.targetCityId || fleet.cityId === step.targetCityId)) return debit;
  const route = city ? fleet.targetCityId === step.cityId && zeroId(fleet.treasureLootUid)
    && (!step.returning || (fleet.startCityId || fleet.cityId) === step.fromCityId)
    : fleet.targetGridIdx === step.targetGridIdx && (step.returning
      ? (zeroId(fleet.treasureLootUid) || fleet.treasureLootUid === step.voyageUid) && fleet.startGridIdx === step.startGridIdx
        && (!step.targetCityId || fleet.targetCityId === step.targetCityId)
      : fleet.treasureLootUid === step.uid);
  return route && fleet.state === 2 && fleet.moveStartTs === start && integer(fleet.moveEndTs, start) && fleet.moveEndTs < end ? debit : null;
}

const confirmationDeadline = (ledger, key, details) => {
  const reservedAt = ledger.reservationTime?.(key);
  if (!integer(reservedAt, 1)) return Infinity;
  return integer(details.confirmBy, reservedAt) ? details.confirmBy : reservedAt + secondsToConfirm * 1000;
};

export function nextFleetSpeedDeadline(ledger, snapshot) {
  if (!ledger?.keyRecords) return Infinity;
  return pendingSpeedEntries(ledger, snapshot).reduce((deadline, [key, record]) =>
    Math.min(deadline, confirmationDeadline(ledger, key, record.details)), Infinity);
}

// 回读和超时共用这条记录。超时解除等待锁，保留扣费疑账和本次操作的防重键。
export function settleFleetSpeeds(ledger, snapshot) {
  const changes = [];
  for (const [key, record] of Object.entries(ledger.keyRecords({ kinds:speedKinds }))) {
    const details = record.details;
    if (!speedActor(details, snapshot) || snapshot.kinds && !snapshot.kinds.includes(details.kind)
      || snapshot.baseline && snapshot.baseline[key]?.id !== record.id) continue;
    if (record.confirmed) {
      if (!details.manualOperation || clockMs(ledger) >= details.confirmBy) ledger.releaseCompletedKey(key);
      continue;
    }
    if (record.expired) continue;
    const fleets = snapshot.fleets?.filter(fleet => fleet.buildingId === details.buildingId) ?? [];
    const now = clockMs(ledger), deadline = confirmationDeadline(ledger, key, details);
    const debit = now < deadline && fleets.length === 1 ? debitObserved(fleets[0], details, snapshot) : null;
    if (debit !== null) {
      const counter = details.diamondCounter ?? (details.kind === 'cityWarSpeed' ? 'cityWarDiamonds' : 'treasureDiamonds');
      const actual = details.kind === 'manualFleetSpeed' ? { diamonds:debit } : { diamonds:debit, [counter]:debit,
        ...(details.fleetCounter ? { [details.fleetCounter]:debit } : {}) };
      if (details.manualOperation && !ledger.updateKeyDetails(key,{...details,observedDiamondDebit:debit},{expectedActivePendingId:record.id})) continue;
      ledger.confirm({ id: record.id }, actual);
      if (!details.manualOperation) ledger.releaseCompletedKey(key);
      changes.push({ key, cost: debit });
    } else if (now >= deadline && ledger.resolveKey(key, false, { ...details, timedOutAt: now }, { expectedPendingId: record.id })) {
      changes.push({ key, timedOut: true, kind: details.kind, repair: details.repair, returning: details.returning, buildingId: details.buildingId,
        reason: '加速结果确认超时，保留原扣费记录' });
    }
  }
  return changes;
}

export async function runFleetSpeed(client, step, { config, settings, snapshot, ledger, allowed, deadline = Infinity, manualOperation, onPending }) {
  const skip = reason => ({ step, status: 'skipped', skipped: true, reason });
  if (sending.has(client)) return skip('其他舰队加速正在发送');
  const failures = rejected.get(client) ?? new Map();
  const failure = failures.get(step.uniqueKey);
  if (failure?.end === step.end && failure.until > Date.now())
    return { ...skip('此前被拒绝，稍后重新核对'), retryAt: failure.until };
  if (!allowed() || hasPendingFleetSpeed(ledger, step))
    return skip('发送条件变化或上一笔加速结果待确认');
  sending.add(client);
  let pricingTicket, ticket, stopped = false;
  const watcher = watchFleetSpeed(client), today = dayOf(snapshot.now);
  const manual = step.kind === 'manualFleetSpeed';
  const deferred = manual && manualOperation && onPending;
  const details = { ...step, sentAt:clock(client), confirmBy:clockMs(ledger)+secondsToConfirm*1000,
    ...(deferred ? {manualOperation} : {}),
  };
  const waiting = {step,status:'unknown',sent:true,note:'加速结果待核验，保留钻石额度'};
  const confirmed = (cost, after) => ({step:{...step,cost,costs:[{id:'RUBY',num:cost}]},ok:true,status:'confirmed',
    note:'已核对加速结果，消耗 '+cost+' 钻石',after,
  });
  const verify = async () => {
    if (!allowed(false)) return waiting;
    const record = deferred && ledger.keyRecord(step.uniqueKey);
    if (record?.id === ticket.id && record.confirmed && integer(record.details.observedDiamondDebit,1)) {
      ledger.releaseCompletedKey(step.uniqueKey,{expectedRecordId:ticket.id});
      return confirmed(record.details.observedDiamondDebit);
    }
    const after = await readFleetSpeedStatus(client,{deadline,timeout:deadline === Infinity ? requestTimeout : CITY_WAR_CONFIRM_MS});
    if (!allowed(false)) return waiting;
    const match = settleFleetSpeeds(ledger,{...after,playerId:step.playerId,worldId:step.worldId,
      baseline:{[step.uniqueKey]:{id:ticket.id}},
    }).find(row=>row.key===step.uniqueKey);
    if (!match?.cost) return waiting;
    if (deferred) ledger.releaseCompletedKey(step.uniqueKey,{expectedRecordId:ticket.id});
    return confirmed(match.cost,after);
  };
  const retryTimeout = reason => ({ ...skip(reason), retryAt:Date.now() + CITY_WAR_RETRY_MS, timedOut:true });
  try {
    const wait = deadline === Infinity ? requestTimeout : cityWarReadTimeout(deadline, CITY_WAR_READ_MS);
    const sendDeadline = Math.min(deadline, Date.now() + wait);
    if (deadline !== Infinity && wait <= 600) return retryTimeout('本轮加速复核时间不足，稍后重新核对');
    const costs = { diamonds:step.cost }, limits = { diamonds:limitOrUnlimited(settings.resources.diamondDailyLimit) };
    if (!manual) {
      const count = step.activity + (step.repair ? 'RepairSpeedUps' : 'DispatchSpeedUps');
      Object.assign(costs, { [step.diamondCounter]:step.cost, [step.fleetCounter]:step.cost, [count]:1 });
      limits[step.diamondCounter] = step.activity === 'treasure' ? limitOrUnlimited(settings.treasure.dailyDiamondLimit) : undefined;
      limits[step.fleetCounter] = step.fleetLimit;
    }
    ticket = ledger.reserve(costs, limits, {}, { uniqueKey:step.uniqueKey, details });
    await boundedSpeedRead(client.sendWatch(step.request, step.body, {
      window:600, ...(deadline === Infinity ? {} : { deadline:sendDeadline }), beforeSend: () => {
      const now = clock(client), remaining = step.end - now;
      if (stopped || Date.now() >= sendDeadline || !allowed() || dayOf(now) !== today || ledger.snapshot().day !== ticket.day || remaining <= 0) return false;
      if (!manual) {
        const policy = settings[step.activity], control = fleetSpeedControlKey(step.activity, step).split('.')[1];
        const goal = travelTargetSeconds(step.activity, policy, step.returning);
        if (policy[control] !== true || !step.repair && (!integer(goal) || remaining <= goal)
          || step.activity === 'cityWar' && !step.returning && !inCityWarWindow(snapshot, now)) return false;
        const fleet = snapshot.fleets.find(row => row.buildingId === step.buildingId);
        const finalSnapshot = step.repair && step.activity === 'cityWar'
          ? { ...snapshot, cityRepairFlights:watcher.cityRepairFlights(), cityRepairReports:watcher.cityReports.snapshot() } : snapshot;
        const origin = fleet && fleetSpeedOrigin(finalSnapshot, fleet, ledger.keyRecords({ kinds:speedOriginKinds }));
        if (!origin || origin.key !== step.originKey || origin.id !== step.originId || origin.phase !== step.phase ||
          origin.repairEvidence?.reportId !== step.repairEvidence?.reportId) return false;
      }
      if (step.repair) {
        watcher.cancelRepair(pricingTicket);
        pricingTicket = null;
        const minutes = step.quote.exact ? watcher.repairMinutes() : null;
        const quote = repairSpeedQuote(config, remaining, minutes);
        if (!quote || quote.cost > step.cost) return false;
        if (quote.minutes !== details.quote.minutes || quote.exact !== details.quote.exact || quote.cost !== details.quote.cost) {
          details.quote = quote;
          if (!ledger.updateKeyDetails(step.uniqueKey, details, { expectedActivePendingId: ticket.id })) return false;
        }
        pricingTicket = watcher.reserveRepair(quote.minutes);
      }
      return true;
    } }), wait, '加速发送确认超时');
    if (deferred) {
      onPending(waiting,verify);
      return waiting;
    }
    return await verify();
  } catch (error) {
    const timedOut = deadline !== Infinity && cityWarDeadlineError(error);
    if (!ticket) return timedOut ? retryTimeout(error.message) : skip(error.message);
    const explicitlyRejected = error.prompt && error.request === step.request;
    if (error.notSent || explicitlyRejected) {
      watcher.cancelRepair(pricingTicket);
      ledger.cancel(ticket);
    }
    if (error.notSent) return timedOut ? retryTimeout('加速发送前复核超时，稍后重新核对')
      : skip(manual ? '发送前舰队状态或钻石报价已变化，请重新查看报价' : '发送前舰队、时段或加速授权已变化');
    if (explicitlyRejected && step.activity === 'cityWar') {
      failures.set(step.uniqueKey, { end: step.end, until: Date.now() + 300000 });
      rejected.set(client, failures);
      expireSpeedRejections(failures);
    }
    if (deferred && !explicitlyRejected) {
      onPending(waiting,verify);
      return waiting;
    }
    return { step, status: explicitlyRejected ? 'rejected' : 'unknown', ok: false, error: error.message,
      ...(timedOut && !explicitlyRejected ? { timedOut:true } : {}) };
  } finally {
    stopped = true;
    sending.delete(client);
  }
}

