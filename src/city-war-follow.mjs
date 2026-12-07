import { exactAutomationId } from './automation-policy.mjs';

const watchers = new WeakMap();
const freshnessSeconds = 30;
const followRecheckMs = 1000;
const maxFollowRecheckMs = 8000;
const integer = (value, minimum = 1) => Number.isSafeInteger(value) && value >= minimum;
const nowOf = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
const fleetIdOf = value => typeof value === 'string' && /^[1-9]\d*远征船$/.test(value);

function observeFleet(raw) {
  return {
    guildId: exactAutomationId(raw.owner?.guildId),
    name: typeof raw.owner?.nickname === 'string' ? raw.owner.nickname : '',
    state: raw.state,
    atCity: raw.cityId,
    fromCity: raw.startCityId || raw.cityId,
    toCity: raw.targetCityId,
    startedAt: raw.moveStartTs,
    arrivesAt: raw.moveEndTs,
    otherTask: Boolean(exactAutomationId(raw.treasureLootUid) || raw.chipWar),
  };
}

const signature = row => row && [row.guildId, row.state, row.atCity, row.fromCity,
  row.toCity, row.startedAt, row.arrivesAt, row.otherTask].join(':');
const voyageKey = leg => leg && [leg.fromCity, leg.cityId, leg.startedAt].join(':');

function flight(row, previous, now) {
  if (!integer(row.fromCity) || !integer(row.toCity) || row.fromCity === row.toCity
      || !integer(row.startedAt) || row.startedAt > now || !integer(row.arrivesAt, row.startedAt + 1)) return null;
  const last = previous?.lastLeg;
  const repeated = last?.startedAt === row.startedAt && last.fromCity === row.fromCity && last.cityId === row.toCity;
  // 只按起讫点对调会把返航后的新进攻、盟内调防误判为返航。
  const returning = repeated ? last.returning : Boolean(last && previous.leg === last &&
    [3,5].includes(previous.row?.state) && previous.seenAt + freshnessSeconds > now &&
    row.startedAt > last.startedAt && last.cityId === row.fromCity && last.fromCity === row.toCity);
  return { fromCity: row.fromCity, cityId: row.toCity, startedAt: row.startedAt, arrivesAt: row.arrivesAt, returning };
}

function observedLeg(row, previous, now) {
  if (!row || row.otherTask) return null;
  if (row.state === 2) return flight(row, previous, now);
  if (![3, 5].includes(row.state) || !integer(row.atCity)) return null;
  // 排队或交战的地点须和同一趟已观察的去程对得上。
  const beforeFight = previous?.seenAt + freshnessSeconds > now ? previous.leg : null;
  if (beforeFight?.cityId === row.atCity && (!integer(row.startedAt) || row.startedAt === beforeFight.startedAt)) return beforeFight;
  const onSite = flight(row, previous, now);
  return onSite?.cityId === row.atCity && onSite.arrivesAt <= now ? onSite : null;
}

function watcherFor(client) {
  if (watchers.has(client)) return watchers.get(client);
  const fleets = new Map(), listeners = new Set(), rechecks = new Map();
  let context, epoch, playerId, guildId, startTime, endTime, version = 0;
  let listening = false, order = 0, generation = 0, latestRead = 0;
  let readAllyId, latestRelevantPush = 0;
  const clear = () => { context = undefined; fleets.clear(); rechecks.clear(); };
  const invalidate = () => { generation++; clear(); };

  // 版本还要反映冲突，防止旧计划发包。它不是同一航程持续立即复核的依据。
  function queueRecheck(changed, id, previous, leg, rowSignature) {
    const trip = voyageKey(leg ?? previous?.leg);
    let pending = rechecks.get(id);
    const first = pending?.trip !== trip;
    if (first) {
      pending = { trip, dueAt:0, retryMs:followRecheckMs };
      rechecks.set(id,pending);
    }
    const conflict = previous?.conflicted || pending.pushSignature === rowSignature;
    pending.pushSignature = rowSignature;
    if (first && leg && trip !== voyageKey(previous?.lastLeg)) {
      changed.push({fleetId:id, delayMs:0});
      return;
    }
    const now = Date.now();
    if (now < pending.dueAt) return;
    const delay = conflict ? pending.retryMs : followRecheckMs;
    pending.dueAt = now + delay;
    pending.retryMs = conflict ? Math.min(maxFollowRecheckMs, delay * 2) : followRecheckMs;
    changed.push({fleetId:id, delayMs:delay});
  }

  function confirmRecheck(id, leg, rowSignature) {
    const pending = rechecks.get(id);
    if (pending && pending.trip === voyageKey(leg) && pending.pushSignature === rowSignature)
      pending.retryMs = followRecheckMs;
  }

  function beginRead(allyId) {
    if (!listening) {
      client.on?.('message', ({ name, body } = {}) => {
        if (name === 'SCFleet') {
          const eventOrder = ++order, rows = body?.fleets;
          if (Array.isArray(rows) && rows.some(row => fleetIdOf(row?.buildingId)
            && (!readAllyId || exactAutomationId(row.owner?.playerId) === readAllyId))) latestRelevantPush = eventOrder;
          ingest(rows, nowOf(client), eventOrder, true);
        }
        if (name === 'SCJoinGuild' || name === 'SCLeaveGuild') invalidate();
      });
      client.on?.('close', invalidate);
      listening = true;
    }
    readAllyId = exactAutomationId(allyId);
    latestRead = ++order;
    return { order:latestRead, epoch:client.connectionEpoch, generation };
  }
  function bind(snapshot, allyId, read) {
    if (read.epoch !== client.connectionEpoch || read.generation !== generation) return false;
    const key = [snapshot.worldId, snapshot.playerId, snapshot.guildId, snapshot.scenarioId, snapshot.startTime, snapshot.endTime, allyId].join(':');
    if (context !== key || epoch !== client.connectionEpoch) {
      // 首次或切场景的读回无法与未归属到该场景的在途推送合并。
      if (read.order < latestRead || read.order < latestRelevantPush) return false;
      clear();
    }
    context = key;
    epoch = client.connectionEpoch;
    playerId = allyId;
    guildId = snapshot.guildId;
    startTime = snapshot.startTime;
    endTime = snapshot.endTime;
    return true;
  }
  function ingest(rows, observedAt, eventOrder, push = false) {
    if (!context || epoch !== client.connectionEpoch) return;
    if (push && (observedAt < startTime || observedAt >= endTime)) return;
    const updates = new Map();
    for (const raw of Array.isArray(rows) ? rows : []) {
      if (exactAutomationId(raw?.owner?.playerId) !== playerId || !fleetIdOf(raw.buildingId)) continue;
      const row = observeFleet(raw), id = raw.buildingId;
      updates.set(id, updates.has(id) && signature(updates.get(id)) !== signature(row) ? null : row);
    }
    const changed = [];
    const now = nowOf(client);
    for (const [id, row] of updates) {
      const previous = fleets.get(id);
      const rowSignature = signature(row), sameRow = signature(previous?.row) === rowSignature;
      if (previous?.order > eventOrder) {
        // 查询发出后才收到的推送与回包冲突时，等待下一次有序回读。
        if (previous.push && !previous.conflicted) {
          if (sameRow) confirmRecheck(id, previous.leg, rowSignature);
          else {
            const conflicting = { ...previous, conflicted:true, revision:++version };
            fleets.set(id, conflicting);
            if (conflicting.leg) queueRecheck(changed, id, conflicting, conflicting.leg, signature(conflicting.row));
          }
        }
        continue;
      }
      const leg = row?.guildId === guildId ? observedLeg(row, previous, now) : null;
      const last = previous?.lastLeg;
      // 到港或返航后，迟到的相同行程快照不能让舰队重新变成去程。
      if (leg && last && (leg.startedAt < last.startedAt || leg.startedAt === last.startedAt
        && (!previous.leg || row.state === 2 && previous.row.state !== 2))) continue;
      const different = !previous || previous.conflicted || !sameRow;
      const revision = different ? ++version : previous.revision;
      fleets.set(id, { row, leg, lastLeg: leg ?? last, revision, seenAt:observedAt, order:eventOrder, push });
      if (!push) confirmRecheck(id, leg, rowSignature);
      if (push && different && (leg || previous?.leg)) queueRecheck(changed, id, previous, leg, rowSignature);
    }
    if (!push) {
      // 回读缺少该舰队时暂停跟随。保留近一次航程次序及回读发出后收到的推送。
      for (const [id, entry] of fleets) {
        if (updates.has(id) || entry.order > eventOrder) continue;
        const revision = entry.conflicted || !entry.leg ? entry.revision : ++version;
        fleets.set(id, { ...entry, order:eventOrder, push:false, conflicted:true, revision });
      }
    }
    if (changed.length) for (const listener of listeners) listener({ playerId, guildId,
      fleetIds:changed.map(row=>row.fleetId), rechecks:changed });
  }
  const watcher = {
    beginRead,
    bind,
    ingest,
    fleets,
    get context() { return context; },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
  watchers.set(client, watcher);
  return watcher;
}

export function subscribeCityWarFollow(client, listener) {
  return watcherFor(client).subscribe(listener);
}

export function beginCityWarFollowRead(client, allyId) {
  return watcherFor(client).beginRead(allyId);
}

export function readCityWarFollow(client, worldFleets, worldCities, snapshot, allyId, read) {
  const playerId = exactAutomationId(allyId);
  const result = { playerId, name: '', trips: [], reason: '' };
  if (!playerId || playerId === snapshot.playerId) {
    result.reason = '请选择一位本盟盟友';
    return result;
  }
  const now = nowOf(client);
  if (!snapshot.inWindow || now < snapshot.startTime || now >= snapshot.endTime) {
    result.reason = '当前不在服务器城战时段';
    return result;
  }
  const watcher = watcherFor(client);
  read ??= watcher.beginRead(allyId);
  if (!watcher.bind(snapshot, playerId, read)) {
    result.reason = '盟友舰队状态在读取期间变化，等待重新核对';
    return result;
  }
  watcher.ingest(worldFleets, snapshot.now, read.order);
  result.context = watcher.context;
  result.epoch = client.connectionEpoch;
  const cities = new Map();
  for (const city of worldCities ?? []) cities.set(city.id, cities.has(city.id) ? null : city);
  const attacks = new Map((snapshot.targets ?? []).map(city => [city.id, city.owner]));
  const defences = new Map((snapshot.defenceTargets ?? []).map(city => [city.id, city]));
  for (const [fleetId, entry] of watcher.fleets) {
    const { row, leg, seenAt, revision } = entry;
    if (row?.guildId === snapshot.guildId && row.name) result.name = row.name;
    if (entry.conflicted || !leg || leg.startedAt < snapshot.startTime || seenAt + freshnessSeconds <= now
      || cities.get(leg.fromCity)?.guildIdx !== snapshot.guildIdx) continue;
    const city = cities.get(leg.cityId), owner = city?.guildIdx;
    const attackQueue = integer(city?.attackFleetNum, 0) && integer(city?.priorityAtkFleetNum, 0)
      && city.attackFleetNum + city.priorityAtkFleetNum > 0;
    const fights = Array.isArray(city?.battlePoints) ? city.battlePoints : [];
    const sideFighting = side => fights.some(point => point?.[side]?.guildIdx === snapshot.guildIdx && !point[side].isNpc);
    let direction;
    if (integer(owner, 0) && owner !== snapshot.guildIdx && attacks.get(leg.cityId) === owner
      && (row.state === 2 || row.state === 5 && attackQueue || row.state === 3 && sideFighting('leftFighter'))) direction = 'attack';
    else if (owner === snapshot.guildIdx && !leg.returning && (row.state === 2 || defences.has(leg.cityId)
      && (row.state === 5 && defences.get(leg.cityId).queued > 0 || row.state === 3 && sideFighting('rightFighter')))) direction = 'defence';
    if (!direction) continue;
    const validUntil = Math.min(snapshot.endTime, seenAt + freshnessSeconds, row.state === 2 ? leg.arrivesAt : Infinity);
    if (validUntil <= now) continue;
    result.trips.push({ fleetId, fromCityId: leg.fromCity, cityId: leg.cityId, direction, startedAt: leg.startedAt, validUntil,
      state: row.state === 3 ? '交战中' : row.state === 5 ? '排队中' : '行军中', revision });
  }
  if (!result.trips.length) result.reason = watcher.fleets.size ? '所选盟友尚无可确认的城战行程' : '所选盟友舰队状态未同步';
  return result;
}

export function cityWarFollowCurrent(client, snapshot, trip) {
  const watcher = watchers.get(client);
  return Boolean(client.connected !== false && snapshot?.context && watcher?.context === snapshot.context
    && snapshot.epoch === client.connectionEpoch && trip && nowOf(client) < trip.validUntil
    && watcher.fleets.get(trip.fleetId)?.revision === trip.revision);
}
