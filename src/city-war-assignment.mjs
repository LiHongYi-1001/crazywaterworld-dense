import { exactAutomationId } from './automation-policy.mjs';

const integer = (value, minimum = 1) => Number.isSafeInteger(value) && value >= minimum;
const fleetId = value => typeof value === 'string' && /^[1-9]\d*远征船$/.test(value);
const targetFields = {
  attack: ['enabled', 'targetMode', 'cityRefs'],
  defence: ['defenceEnabled', 'defenceTargetMode', 'defenceCityRefs'],
};
const directions = Object.keys(targetFields);
const dispatchModes = [...directions, 'follow'];
const scope = ({ worldId, playerId, guildId, scenarioId } = {}) => ({
  worldId: exactAutomationId(worldId), playerId: exactAutomationId(playerId), guildId: exactAutomationId(guildId),
  scenarioId: integer(scenarioId) ? scenarioId : 1,
});

export function normalizeCityWarAssignment(assignment) {
  if (!assignment || !['worldId', 'playerId', 'guildId'].every(key => exactAutomationId(assignment[key]) === assignment[key] && assignment[key]) ||
      !integer(assignment.scenarioId) || !integer(assignment.startTime) || !integer(assignment.endTime, assignment.startTime + 1) ||
      !integer(assignment.expiresAt)) return null;
  const { attack, defence, fleets, ...window } = assignment;
  let entries;
  if (Object.hasOwn(assignment, 'fleets')) {
    if (!fleets || typeof fleets !== 'object' || Array.isArray(fleets)) return null;
    entries = Object.entries(fleets);
  } else {
    entries = [];
    for (const [direction, side] of [['attack', attack], ['defence', defence]]) {
      if (!side) continue;
      if (!Array.isArray(side.fleetIds) || !side.fleetIds.length || side.fleetIds.length > 10) return null;
      for (const id of side.fleetIds) entries.push([id, { direction, cityId: side.cityId, cityName: side.cityName }]);
    }
  }
  if (!entries.length || entries.length > 10 || new Set(entries.map(([id]) => id)).size !== entries.length ||
      !entries.every(([id, order]) => fleetId(id) && directions.includes(order?.direction) && integer(order.cityId) &&
        typeof order.cityName === 'string' && order.cityName.trim().length > 0)) return null;
  return { ...window, fleets: Object.fromEntries(entries) };
}

export function cityWarAssignmentMatchesPlayer(assignment, player) {
  return !!assignment && !!player && Object.entries(scope(player)).every(([key, value]) => assignment[key] === value);
}

export function cityWarAssignmentExpired(assignment, player, client, now = Date.now()) {
  return now >= assignment.expiresAt || (client?.connected && cityWarAssignmentMatchesPlayer(assignment, player) &&
    now + (client.serverClockOffsetMs || 0) >= assignment.endTime * 1000);
}

export function mergeCityWarAssignment(previous, update) {
  if (!cityWarAssignmentMatchesPlayer(previous, update) || previous.startTime !== update.startTime) return update;
  return { ...update, fleets: { ...previous.fleets, ...update.fleets } };
}

const projections = new WeakMap();
// 地图临时指派随城战时段生效，常驻逐队目标随配置保存。
const projectedCityWars = new WeakMap();
export function applyCityWarAssignment(settings, assignment) {
  if (!settings || !assignment) return settings;
  const previous = projections.get(settings);
  if (previous?.assignment === assignment) return previous.settings;
  const base = settings.cityWar;
  const orders = Object.entries(assignment.fleets);
  const cityWar = { ...base, fleetIds: [...new Set([...base.fleetIds, ...orders.map(([id]) => id)])], fleetRoles: { ...base.fleetRoles } };
  const fleetPreferences = new Map();
  for (const direction of directions) {
    const assigned = orders.filter(([, order]) => order.direction === direction);
    if (!assigned.length) continue;
    const [enabled, mode, refs] = targetFields[direction];
    const other = direction === 'attack' ? 'defence' : 'attack';
    const usesBase = base[enabled] && base.fleetIds.some(id => !assignment.fleets[id] && base.fleetRoles[id] !== other);
    const assignedRefs = [];
    for (const [id, order] of assigned) {
      const ref = assignment.scenarioId + ':' + order.cityId;
      assignedRefs.push(ref);
      cityWar.fleetRoles[id] = direction;
      fleetPreferences.set(id, { ...base, enabled: direction === 'attack', defenceEnabled: direction === 'defence',
        [mode]: 'selected', [refs]: [ref], fleetRoles: { [id]: direction } });
    }
    if (base.mode == null || base.mode === 'legacy') cityWar[enabled] = true;
    if ((base.mode == null || base.mode === 'legacy') && (!usesBase || base[mode] === 'selected')) {
      cityWar[mode] = 'selected';
      cityWar[refs] = [...new Set([...(usesBase ? base[refs] : []), ...assignedRefs])];
    }
  }
  const projected = { ...settings, cityWar };
  projectedCityWars.set(cityWar, { assignment, base: settings, fleetPreferences });
  projections.set(settings, { assignment, settings: projected });
  return projected;
}

export function cityWarFleetPreferences(preferences, fleetId) {
  const projected = projectedCityWars.get(preferences);
  const temporary = projected?.fleetPreferences.get(fleetId);
  if (temporary) return temporary;
  const permanent = projected?.base.cityWar ?? preferences;
  const mode = cityWarFleetMode(preferences, fleetId);
  const ownMode = permanent?.fleetModes?.[fleetId];
  if (mode !== 'legacy') {
    const effective = { ...permanent, enabled:mode === 'attack', defenceEnabled:mode === 'defence',
      fleetRoles:{ [fleetId]:mode } };
    if (directions.includes(mode) && ownMode === mode) {
      const [, targetMode, refs] = targetFields[mode];
      const target = permanent.fleetTargets?.[fleetId]?.[mode];
      effective[targetMode] = 'selected';
      effective[refs] = target ? [target] : [];
    }
    return effective;
  }
  if (ownMode === 'inherit') return { ...permanent, fleetRoles:{} };
  const direction = permanent?.fleetRoles?.[fleetId];
  if (!directions.includes(direction)) return permanent;
  const target = permanent.fleetTargets?.[fleetId]?.[direction];
  if (!target) return permanent;
  const [, targetMode, refs] = targetFields[direction];
  return { ...permanent, [targetMode]: 'selected', [refs]: [target] };
}

export function cityWarFleetAssignments(preferences) {
  return projectedCityWars.get(preferences)?.assignment.fleets;
}

export function cityWarFleetMode(preferences, ownFleetId) {
  const order = cityWarFleetAssignments(preferences)?.[ownFleetId];
  if (order) return order.direction;
  const own = preferences?.fleetModes?.[ownFleetId];
  return dispatchModes.includes(own) ? own : preferences?.mode ?? 'legacy';
}

export function cityWarFollowFleet(preferences, ownFleetId) {
  if (!exactAutomationId(preferences?.followPlayerId) ||
      cityWarFleetAssignments(preferences)?.[ownFleetId]) return null;
  const dispatch = cityWarFleetMode(preferences, ownFleetId);
  if (dispatch === 'follow') {
    const selected = preferences.fleetModes?.[ownFleetId] === 'follow'
      ? preferences.fleetFollow?.[ownFleetId] : preferences.followDefault;
    return fleetId(selected) ? selected : ownFleetId;
  }
  if (dispatch !== 'legacy' || !preferences.followEnabled) return null;
  const override = preferences.fleetFollow?.[ownFleetId];
  const mode = preferences.fleetModes?.[ownFleetId] !== 'inherit' && override && override !== 'inherit'
    ? override : preferences.followDefault ?? 'same';
  const target = mode === 'same' ? ownFleetId : mode;
  return fleetId(target) ? target : null;
}

export const usesCityWarModes = preferences => (preferences?.mode ?? 'legacy') !== 'legacy' ||
  (preferences?.fleetIds ?? []).some(id => Boolean(preferences.fleetModes?.[id]));

export const cityWarDirectionEnabled = (preferences, direction) => (preferences?.fleetIds ?? []).some(id => {
  const following = cityWarFollowFleet(preferences, id);
  if (direction === 'follow') return Boolean(following);
  if (following) return false;
  const fleet = cityWarFleetPreferences(preferences, id);
  return direction === 'defence'
    ? fleet.defenceEnabled && fleet.fleetRoles?.[id] !== 'attack'
    : fleet.enabled && fleet.fleetRoles?.[id] !== 'defence';
});

export function cityWarScoringSettings(source, {diamonds}) {
  const projected = projectedCityWars.get(source.cityWar);
  const settings = structuredClone(projected?.base ?? source);
  const cityWar = settings.cityWar;
  settings.loop.world = true;
  settings.resources.allowDiamonds = diamonds;
  if ((cityWar.mode ?? 'legacy') === 'legacy') cityWar.enabled ||= !cityWar.defenceEnabled;
  cityWar.dispatchSpeedUp = diamonds && settings.military.cityDispatchAllowDiamonds === true;
  cityWar.returnSpeedUp = diamonds && settings.military.cityReturnAllowDiamonds === true;
  cityWar.repairSpeedUp = diamonds && settings.military.cityRepairAllowDiamonds === true;
  cityWar.defenceTakeover = false;
  return applyCityWarAssignment(settings, projected?.assignment);
}

export function cityWarSettingsForWindow(settings, snapshot, now = snapshot?.now) {
  const projected = projectedCityWars.get(settings?.cityWar);
  if (!projected) return settings;
  const { assignment, base } = projected;
  return cityWarAssignmentMatchesPlayer(assignment, snapshot) &&
    snapshot.startTime === assignment.startTime && now < assignment.endTime ? settings : base;
}

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

// 配置页读写常驻字段。仍使用临时投影的快捷开关按有效视图比较。
export function saveCityWarAssignmentDraft(input, permanent, assignment, { projected = true } = {}) {
  const next = structuredClone(input), cityWar = next.cityWar;
  const base = permanent.cityWar, view = projected ? applyCityWarAssignment(permanent, assignment).cityWar : base;
  const cleared = !projected && base.fleetIds.length && !cityWar.fleetIds.length;
  const remaining = new Map(cleared ? [] : Object.entries(assignment.fleets));
  if (projected) for (const direction of directions) {
    const assigned = [...remaining].filter(([, order]) => order.direction === direction);
    if (!assigned.length) continue;
    const [, mode, refs] = targetFields[direction];
    let directionEdited = false;
    for (const field of targetFields[direction]) {
      if (same(cityWar[field], view[field])) cityWar[field] = structuredClone(base[field]);
      else directionEdited = true;
    }
    if (directionEdited) for (const [id] of assigned) remaining.delete(id);
    if (!same(input.cityWar[refs], view[refs])) cityWar[mode] = input.cityWar[mode];
  }
  const removed = new Set(view.fleetIds.filter(id => !cityWar.fleetIds.includes(id)));
  const explicitRoles = cityWar.fleetIds.filter(id => (cityWar.fleetRoles[id] ?? 'inherit') !== (view.fleetRoles[id] ?? 'inherit'));
  const explicitModes = cityWar.fleetIds.filter(id => cityWar.fleetModes?.[id] !== base.fleetModes?.[id]);
  const explicitFollowTargets = cityWar.fleetIds.filter(id => cityWar.fleetFollow?.[id] !== base.fleetFollow?.[id]);
  if (projected) {
    const added = cityWar.fleetIds.filter(id => !view.fleetIds.includes(id));
    const explicitTargets = cityWar.fleetIds.filter(id => directions.some(direction =>
      cityWar.fleetTargets?.[id]?.[direction] !== base.fleetTargets?.[id]?.[direction]));
    const roles = Object.fromEntries(Object.entries(base.fleetRoles).filter(([id]) => !removed.has(id)));
    for (const id of explicitRoles) {
      const role = cityWar.fleetRoles[id];
      if (role && role !== 'inherit') roles[id] = role;
      else delete roles[id];
    }
    cityWar.fleetIds = [...new Set([...base.fleetIds.filter(id => !removed.has(id)), ...added, ...explicitRoles, ...explicitModes, ...explicitTargets, ...explicitFollowTargets])];
    cityWar.fleetRoles = roles;
  }
  for (const id of [...removed, ...explicitRoles, ...explicitModes, ...explicitFollowTargets]) remaining.delete(id);
  for (const [id, order] of remaining) {
    if (cityWar.fleetTargets?.[id]?.[order.direction] !== base.fleetTargets?.[id]?.[order.direction]) remaining.delete(id);
  }
  return { settings: next, assignment: remaining.size ? { ...assignment, fleets: Object.fromEntries(remaining) } : null };
}
