import { exactAutomationId } from './automation-policy.mjs';
import { fleetRecordReason, readFleetPlanRecords } from './fleet-availability.mjs';
import { recordsInWorld } from './fleet-settlement.mjs';
import { cityWarEnabled, cityWarTargetSelected, eligibleWarFleets, readCityWar } from './city-war.mjs';
import { cityWarSettingsForWindow } from './city-war-assignment.mjs';
import { cityRepairReport, cityRepairReportStart, cityRepairReturn, fleetRepairMinutes, fleetSpeedKeySelection, fleetSpeedOrigin, inCityWarWindow, planFleetSpeed, readFleetSpeedStatus, repairSpeedQuote,
  runFleetSpeed, sameFleetSpeed, settleFleetSpeeds, watchFleetSpeed } from './fleet-speed.mjs';

export { repairSpeedQuote, watchFleetSpeed as watchCityWarSpeed };

const active = new WeakSet();
const clock = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
const dayOf = seconds => Math.floor((seconds + 28800) / 86400);
const actorOf = player => [player?.worldId, player?.playerId, player?.guildId].map(exactAutomationId).join(':');
const fleetName = id => '舰队' + id.replace('远征船', '');

export const cityWarSpeedEnabled = settings => cityWarEnabled(settings)
  && (settings.cityWar.repairSpeedUp === true || settings.cityWar.dispatchSpeedUp === true || settings.cityWar.returnSpeedUp === true);

export async function readCityWarSpeed(client, protocol, config, player, settings, { mapLoader, ledger } = {}) {
  const watcher = watchFleetSpeed(client);
  const { windowVersion, warVersion, cityVersion } = watcher;
  const actor = actorOf(player), epoch = client.connectionEpoch;
  const state = await readCityWar(client, protocol, config, player, settings.cityWar, { mapLoader });
  if (state.reason) return state;
  const current = () => watcher.windowVersion === windowVersion && epoch === client.connectionEpoch && actor === actorOf(player);
  const policy = cityWarSettingsForWindow(settings, state).cityWar;
  if (current() && policy.repairSpeedUp && inCityWarWindow(state, clock(client))) {
    const probe = { ...state, now:clock(client), cityRepairFlights:watcher.cityRepairFlights(), cityRepairReports:watcher.cityReports.snapshot() };
    const ids = eligibleWarFleets(policy);
    const repairs = probe.fleets.filter(fleet => ids.includes(fleet.buildingId) && cityRepairReturn(probe, fleet));
    const keys = repairs.length && ledger ? readFleetPlanRecords(ledger, probe.worldId, repairs.map(f => f.buildingId), fleetSpeedKeySelection(probe)) : {};
    const missing = [];
    for (const fleet of repairs) {
      const voyage = cityRepairReturn(probe, fleet);
      if (!cityRepairReport(probe, fleet, voyage) && fleetSpeedOrigin(probe, fleet, keys)?.activity !== 'cityWar')
        missing.push({ buildingId:fleet.buildingId, earliest:cityRepairReportStart(probe, fleet, voyage), ...voyage });
    }
    if (missing.length) await watcher.cityReports.refresh(missing, probe, () => current() && inCityWarWindow(state, clock(client)));
  }
  if (!current()) return { ...state, reason: '城战状态已变化，等待重新核对' };
  // 战报只确认维修来源。报价使用战报读取结束后的本人舰队、余额及服务器时间。
  const latest = await readFleetSpeedStatus(client);
  const fresh = { ...state, ...latest, inWindow:inCityWarWindow(state, latest.now) };
  if (!current()) return { ...fresh, reason: '城战状态已变化，等待重新核对' };
  return { ...fresh, windowVersion,
    dispatchCurrent: ({ fromCityId, cityId }) => watcher.warVersion === warVersion && !watcher.cityChangedSince(cityVersion, fromCityId, cityId) };
}

export function planCityWarSpeed(state, config, settings, ledger) {
  const plan = { actions: [], notes: [], blockers: [], repairHolds: [], nextAt: null };
  settings = cityWarSettingsForWindow(settings, state);
  if (!cityWarSpeedEnabled(settings)) return plan;
  if (state.reason) { plan.notes.push(state.reason); return plan; }
  const p = settings.cityWar, inWindow = inCityWarWindow(state, state.now);
  const travelSpeed = p.dispatchSpeedUp || p.returnSpeedUp;
  if (p.repairSpeedUp && !inWindow) plan.notes.push('维修钻石加速等待服务器城战时段');
  const fleetIds = eligibleWarFleets(p);
  const keys = recordsInWorld(readFleetPlanRecords(ledger, state.worldId, fleetIds, fleetSpeedKeySelection(state)), state.worldId);
  const used = ledger.snapshot().counters, pendingDiamonds = ledger.pendingCounters().diamonds ?? 0;
  let plannedDiamonds = 0, repairMinutes = fleetRepairMinutes(keys, state);
  for (const id of fleetIds) {
    const matches = state.fleets.filter(row => row.buildingId === id), fleet = matches[0];
    if (matches.length !== 1) continue;
    if (!(fleet.state === 4 && inWindow && p.repairSpeedUp || fleet.state === 2 && travelSpeed)) continue;
    const name = fleetName(id);
    if (fleet.state === 2 && state.dispatchCurrent?.({ fromCityId: fleet.startCityId || fleet.cityId, cityId: fleet.targetCityId }) === false) {
      plan.notes.push(name + '：城战目标状态已变化，等待重新核对行军加速');
      plan.nextAt = Math.min(plan.nextAt ?? Infinity, state.now + 1);
      continue;
    }
    const origin = fleetSpeedOrigin(state, fleet, keys);
    if (origin?.activity !== 'cityWar') {
      if (fleet.state === 4 && !origin) {
        const reason = name + '维修归属未确认 · ' + (cityRepairReturn(state, fleet)
          ? '本次返航与维修已对上，缺少唯一匹配的城战来源'
          : '缺少与本次开修时间和耐久相符的城战维修单或返航记录');
        plan.repairHolds.push({ buildingId:id, start:fleet.repairing?.startTs, reason });
        plan.notes.push(reason);
      } else plan.notes.push(name + (origin ? '由万吨巨轮安排加速' : '的维修或航程归属未确认'));
      continue;
    }
    const target = origin.phase === 'outbound' ? [...state.targets, ...(state.defenceTargets ?? [])]
      .find(row => row.id === fleet.targetCityId && cityWarTargetSelected(p, row, id)) : null;
    if (origin.phase === 'outbound' && (!inWindow || !target
      || origin.details.warStartTime != null && origin.details.warStartTime !== state.startTime)) continue;
    const blocked = fleetRecordReason(Object.fromEntries(Object.entries(keys).filter(([key]) => key !== origin.key)), id, state.worldId);
    const speed = planFleetSpeed(state, fleet, origin, config, settings, { keys, used, pendingDiamonds, plannedDiamonds, repairMinutes, blocked });
    if (speed.wait) plan.nextAt = Math.min(plan.nextAt ?? Infinity, state.now + speed.wait);
    if (speed.reason) {
      const reason = name + '：' + speed.reason;
      plan.notes.push(reason);
      if (speed.setting) plan.blockers.push({ reason, setting: speed.setting });
      continue;
    }
    const step = speed.step;
    const label = name + (step.repair ? '维修钻石加速' : step.returning ? '城战回程加速' : '城战去程加速');
    plan.actions.push({ ...step, label, ...(target?.defence ? { defence: true } : {}) });
    plannedDiamonds += step.cost;
    if (step.repair && repairMinutes !== null) repairMinutes += step.quote.minutes;
    if (!step.quote.exact) plan.notes.push(name + '累计维修加速时长待同步，先按最高费率预留，确认后记录实际扣钻');
  }
  return plan;
}

export async function runCityWarSpeed(client, protocol, config, player, { getSettings, ledger, enabled = () => true, onStep, beforeAction, mapLoader } = {}) {
  const result = { notes: [], results: [], nextCheckAt: null };
  if (!enabled() || !cityWarSpeedEnabled(getSettings()) || active.has(client)) return result;
  active.add(client);
  try {
    const settings = getSettings(), preferences = JSON.stringify([settings.cityWar, settings.resources]);
    const actor = actorOf(player), epoch = client.connectionEpoch, watcher = watchFleetSpeed(client);
    const connected = () => client.connected && client.connectionEpoch === epoch && actorOf(player) === actor;
    const allowed = () => connected() && enabled() && getSettings() === settings
      && JSON.stringify([settings.cityWar, settings.resources]) === preferences && cityWarSpeedEnabled(settings);
    let state = await readCityWarSpeed(client, protocol, config, player, settings, { mapLoader, ledger });
    if (!allowed() || state.reason) { if (state.reason) result.notes.push(state.reason); return result; }
    const { windowVersion, dispatchCurrent } = state, today = dayOf(state.now);
    const windowCurrent = () => watcher.windowVersion === windowVersion;
    const planSpeed = () => planCityWarSpeed(state, config, settings, ledger);
    const maxActions = Math.max(1, eligibleWarFleets(settings.cityWar).length) * 32;
    for (let count = 0; count < maxActions; count++) {
      if (!allowed() || !windowCurrent() || dayOf(clock(client)) !== today) break;
      settleFleetSpeeds(ledger, state);
      const plan = planSpeed(), proposed = plan.actions[0];
      result.notes = plan.notes;
      result.repairHolds = plan.repairHolds;
      if (plan.nextAt) result.nextCheckAt = plan.nextAt * 1000 - (client.serverClockOffsetMs || 0);
      if (!proposed) break;
      const fleetVersion = watcher.fleetVersion(proposed.buildingId);
      state = { ...state, ...await readFleetSpeedStatus(client) };
      if (!allowed() || !windowCurrent()) break;
      if (!proposed.repair && !dispatchCurrent(proposed)) {
        result.nextCheckAt = Date.now() + 1000;
        continue;
      }
      const step = planSpeed().actions.find(row => sameFleetSpeed(row, proposed));
      if (!step || watcher.fleetVersion(step.buildingId) !== fleetVersion) {
        result.nextCheckAt = Date.now() + 1000;
        break;
      }
      const version = watcher.version;
      const repairSourceAvailable = () => {
        if (!step.repairEvidence) return true;
        const keys = readFleetPlanRecords(ledger, state.worldId, [step.buildingId]);
        const { [step.uniqueKey]:ownSpeed, [step.originKey]:ownOrigin, ...other } = keys;
        return !fleetRecordReason(other, step.buildingId, state.worldId);
      };
      if (beforeAction) {
        await beforeAction(step);
        if (!allowed() || !windowCurrent() || watcher.version !== version) break;
      }
      const { after, retryAt, ...entry } = await runFleetSpeed(client, step, { config, settings, snapshot: state, ledger,
        allowed: (sending = true) => connected() && (!sending || allowed() && windowCurrent()
          && (step.repair || dispatchCurrent(step)) && watcher.version === version && watcher.fleetVersion(step.buildingId) === fleetVersion
          && repairSourceAvailable()),
      });
      if (after) state = { ...state, ...after };
      if (entry.skipped) {
        result.notes.push(step.label + '：' + entry.reason);
        if (!step.repair && !dispatchCurrent(step)) continue;
        result.nextCheckAt = retryAt ?? Date.now() + 1000;
        break;
      }
      result.results.push(entry);
      onStep?.(entry);
      if (entry.status !== 'confirmed') break;
      result.nextCheckAt = Date.now() + 1000;
    }
    return result;
  } finally { active.delete(client); }
}
