import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { RESOURCE } from './config.mjs';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';
import { usageLedgerContext, usageLedgerScopes } from './usage-ledger-context.mjs';
import { scopedBusinessFile, sqliteMerchantJournal } from './business-ledger-store.mjs';
import { isSQLiteUsageMarker, openSQLiteUsageStorage, sqliteLedgerPath, verifyLegacyUsageAuthority } from './usage-ledger-sqlite.mjs';
import { ensureUsageShardWriter, resolveUsageShardFile } from './usage-ledger-shards.mjs';
import { sqliteWriterRegistered, writeSQLiteSync } from './sqlite-writers.mjs';
import { checkOrderSpendConflict } from './order-material-spends.mjs';

const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const copy = (value) => structuredClone(value);

export function accountKey(accountId) {
  if (typeof accountId !== 'string' || !accountId || accountId.length > 200 || ['__proto__', 'prototype', 'constructor'].includes(accountId)) throw new Error('账号标识不合法');
  return accountId;
}

export function beijingDay(now = Date.now()) { return new Date(now + 8 * 3600_000).toISOString().slice(0, 10); }
export const leagueFightVerificationMs = 5 * 60_000;
export function leagueFightLimitText(used, limit) { return `跨服积分赛今日挑战次数已用完（${used}/${limit}）`; }

// 只读查询共享未变化的磁盘快照，所有写入仍在锁内重新读盘。
let usageReadCache;
export function fileStamp(file) {
  try {
    const stat = fs.statSync(file, { bigint:true, throwIfNoEntry:false });
    return stat ? [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':') : null;
  } catch { return null; }
}
function readUsageSnapshot(file) {
  const resolved = path.resolve(file), stamp = fileStamp(resolved);
  if (stamp !== null && usageReadCache?.file === resolved && usageReadCache.stamp === stamp) return usageReadCache.store;
  usageReadCache = undefined;
  const store = readJson(resolved, { version:1, accounts:{} });
  if (stamp !== null && stamp === fileStamp(resolved)) usageReadCache = { file:resolved, stamp, store };
  return store;
}

// 用量在发送前占用；未收到确定结果时保留额度，避免网络超时或重启造成重复消费。
export const guildAidGiftLimitKey = ({ worldId, playerId, day }) => 'guildAidGiftLimit:' + worldId + ':' + playerId + ':' + day;

export function factorySpeedBatchEnded(evidence, queue, time) {
  const before = evidence?.before;
  const old = Array.isArray(before) ? before.find(job => job?.idx === (evidence.body?.index ?? 0)) : null;
  if (!old?.productId || !Number.isSafeInteger(old.finishTime) || old.finishTime <= 0 || !Array.isArray(queue) ||
      queue.some(job => !job?.productId || !Number.isSafeInteger(job.idx) || !Number.isSafeInteger(job.finishTime) ||
        job.productId === old.productId && (job.idx === old.idx || job.finishTime === old.finishTime))) return false;
  return time >= old.finishTime * 1000 || before.some(job => job?.idx !== old.idx && job?.finishTime === 0 &&
    queue.some(active => active.idx === job.idx && active.productId === job.productId && active.finishTime * 1000 > time));
}

const resourcesExcludedFromPetHandoff = new Set([...Object.values(RESOURCE), '金币', '钻石']);

function petFeedHandoffJob(record, pending) {
  const { details } = record ?? {};
  const evidence = details?.evidence;
  const materials = details?.materials;
  if (record?.confirmed || record?.expired || details?.kind !== 'baseSpend' || evidence?.request !== 'PetFeedRequest'
    || evidence.probe !== 'OnWater' || details.deferredFactoryKey || details.manualFactoryBatch
    || !plain(pending?.counters) || Object.values(pending.counters).some(value => value !== 0)
    || !Array.isArray(materials) || !materials.length || materials.some(id =>
      typeof id !== 'string' || !id.trim() || resourcesExcludedFromPetHandoff.has(id))
    || !Number.isSafeInteger(evidence.body?.jobIdx) || evidence.body.jobIdx < 0
    || !Array.isArray(evidence.before?.jobs) || !Array.isArray(evidence.before?.mature)) return null;
  const matches = evidence.before.jobs.filter(job => job?.idx === evidence.body.jobIdx);
  const [job] = matches;
  if (matches.length !== 1 || typeof job.room !== 'string' || !job.room || typeof job.petId !== 'string' || !job.petId
    || !Number.isSafeInteger(job.startTime) || job.startTime <= 0 || !Number.isSafeInteger(job.finishTime)
    || job.finishTime < job.startTime || job.finishTime !== evidence.verify?.finishTime) return null;
  return job;
}

function fleetOccupancyCandidate(name, record, names, { activeKinds, pirateKinds, finishedOutcomes }) {
  const details = record?.details, kind = details?.kind;
  if (names.includes(name) || kind === 'resourceFieldUpgrade' && details.phase === 'occupying' && !details.dispatchLedger) return true;
  if (record?.expired) return false;
  if (!record?.confirmed || name.startsWith('cityWar:') || kind === 'worldBossLineup') return true;
  if (kind === 'chipMineRecall' && details.active && details.intent) return true;
  if (activeKinds.includes(kind) && details.active !== false) return true;
  return (pirateKinds.includes(kind) || !kind && name.startsWith('pirate-first:')) && !finishedOutcomes.includes(details?.outcome);
}

function homelandContinuationCandidate(name, record, { prefix, orderIds, spaceStamp, rewardStamp }) {
  if (!name.startsWith(prefix) || record.expired) return false;
  const expected = record.details?.expected;
  if (!expected) return false;
  const { spaceRecovery, rewardSpace, order, kind, retained } = expected;
  return (record.confirmed ? spaceRecovery?.after === spaceStamp : !!spaceRecovery)
    || rewardStamp !== undefined && (record.confirmed ? rewardSpace?.after === rewardStamp : !!rewardSpace)
    || orderIds.includes(order) && (kind === 'submitOrders' || Array.isArray(retained));
}

function usageKeyRecords(entry, selectKeys, selection) {
  if (!selection) return selectKeys ? { ...entry.keys } : copy(entry.keys);
  const { kinds = [], prefixes = [], names = [], fleetIds = [], scopes = [], requests = [], scopePrefix,
    pendingOnly = false, unconfirmedOnly = false, confirmedOnly = false,
    details:fields = {}, omitClosedKinds = [], fleetOccupancy, fieldReturnWindow, homelandContinuation } = selection;
  if (selectKeys) return selectKeys({ kinds, prefixes, names, fleetIds, scopes, requests, scopePrefix, pendingOnly, unconfirmedOnly, confirmedOnly,
    details:fields, omitClosedKinds, fleetOccupancy, fieldReturnWindow, homelandContinuation });
  if (homelandContinuation)
    return copy(Object.fromEntries(Object.entries(entry.keys).filter(([name, record]) =>
      homelandContinuationCandidate(name, record, homelandContinuation))));
  const scoped = kinds.length || prefixes.length || names.length || fleetIds.length || scopes.length || requests.length;
  const checks = Object.entries(fields).map(([field, value]) => [field.split('.'), Array.isArray(value) ? value : [value]]);
  return copy(Object.fromEntries(Object.entries(entry.keys).filter(([name, record]) => {
    const details = record?.details, kind = details?.kind;
    if (scoped && !kinds.includes(kind) && !names.includes(name) && !scopes.includes(details?.scope) && !requests.includes(details?.request) &&
        !fleetIds.includes(details?.buildingId) && !fleetIds.includes(details?.fleetId) &&
        !prefixes.some(prefix => name.startsWith(prefix))) return false;
    if (scopePrefix && (typeof details?.scope !== 'string' || !details.scope.startsWith(scopePrefix))) return false;
    if ((pendingOnly || unconfirmedOnly) && record?.confirmed) return false;
    if (confirmedOnly && !record?.confirmed) return false;
    if (pendingOnly && record?.expired) return false;
    if (checks.some(([path, values]) => !values.includes(path.reduce((value, part) => value?.[part], details)))) return false;
    if (fleetOccupancy && !fleetOccupancyCandidate(name, record, names, fleetOccupancy)) return false;
    if (fieldReturnWindow && !names.includes(name) && details?.active !== true && details?.outcome !== 'returnChecking' &&
      !(details?.outcome === 'returned' && Number.isFinite(details.returnedAt) &&
        details.returnedAt >= fieldReturnWindow[0] && details.returnedAt < fieldReturnWindow[1])) return false;
    return !(record?.confirmed && record.details?.active === false && omitClosedKinds.includes(kind));
  })));
}

const usageSummary = entry => ({ day:entry.day, counters:copy(entry.counters), uncertain:Object.keys(entry.pending).length });
const findUsageKeyById = (entry, id) => Object.entries(entry.keys).find(([, record]) => record.id === id) ?? [];

function usagePendingCounters(entry) {
  const totals = {};
  for (const reservation of Object.values(entry.pending)) {
    const record = entry.keys[reservation.uniqueKey];
    // 超时加速留在原日的用量和防重记录内，跨日按新回读的实际余额计算。
    if (record?.expired && record.details?.timedOutAt && ['cityWarSpeed', 'treasureSpeed'].includes(record.details.kind)
      && reservation.day !== entry.day) continue;
    for (const [name, amount] of Object.entries(reservation.counters)) totals[name] = (totals[name] ?? 0) + amount;
  }
  return totals;
}

function usageSnapshot(entry, taskEntries, options) {
  const summary = usageSummary(entry);
  if (options?.shopSweepRetries) summary.shopSweepRetries = copy(entry.shopSweepRetries ?? {});
  if (options?.includeFactoryTasks === false) return summary;
  const records = taskEntries ? taskEntries() : Object.entries(entry.keys);
  const factoryDeferrals = records.flatMap(([key, { confirmed, details }]) => {
    const { kind, evidence, worldId, playerId } = details ?? {};
    if (kind === 'factoryDeferred') return [{ key, confirmed, worldId, playerId, buildingId:details.buildingId, productId:details.productId,
      ...(details.priorityTarget ? { priorityTarget:details.priorityTarget } : {}) }];
    if (kind === 'baseSpend' && evidence?.request === 'CancelFactoryProduceRequest')
      return [{ key, confirmed:false, worldId, playerId, buildingId:evidence.body.buildingId, productId:evidence.verify.productId }];
    return [];
  });
  const factoryBatches = records.flatMap(([, { id, details }]) =>
    details?.kind === 'manualFactoryBatch' ? [{ id, worldId:details.worldId, playerId:details.playerId, buildingId:details.buildingId,
    productId:details.productId, remaining:details.remaining, restore:details.restore.length,
    nextId:details.remaining > 0 ? details.productId : details.restore[0], note:details.note,
    locked:!!(details.flight || details.remove.length || details.anchorPending), inFlight:!!details.flight,
    ...(Array.isArray(details.supplyPlan)?{supplies:details.supplyPlan}:{}) }] : []);
  const factoryRefills = records.flatMap(([, { details }]) =>
    details?.kind === 'factoryRefill' && Array.isArray(details.active) ? [copy(details)] : []);
  return { ...summary, ...(factoryRefills.length ? { factoryRefills } : {}),
    ...(factoryDeferrals.length ? { factoryDeferrals } : {}), ...(factoryBatches.length ? { factoryBatches } : {}) };
}

function petFeedHandoffs(entry, selectKeys, worldId, playerId) {
  const names = [...new Set(Object.values(entry.pending).map(row => row.uniqueKey).filter(Boolean))];
  if (!names.length) return [];
  return Object.entries(usageKeyRecords(entry, selectKeys, { names })).flatMap(([key, record]) => {
    const pending = entry.pending[record.id];
    if (!pending || pending.uniqueKey !== key || record.details?.worldId !== worldId
      || record.details?.playerId !== playerId) return [];
    const job = petFeedHandoffJob(record, pending);
    return job ? [{ key, id: record.id, room: job.room, jobIdx: job.idx }] : [];
  });
}

export function createUsageLedger(accountId, { file, now = Date.now, sqliteStorage }) {
  const key = accountKey(accountId);
  const prepare = original => {
    const day = beijingDay(now());
    let entry = original;
    if (entry && (!plain(entry.counters) || !plain(entry.pending) || !plain(entry.confirmed))) throw new Error('额度账本损坏，已停止消费动作');
    if (entry?.keys != null && !plain(entry.keys)) throw new Error('派遣记录损坏，已停止消费动作');
    if (!entry || entry.day !== day) {
      // 每日统计换日，未决派遣不换日；保留汽油占用与待确认状态，且不计入新一天的出征次数。
      const pending = {};
      for (const [id, reservation] of Object.entries(entry?.pending ?? {})) {
        if (reservation.uniqueKey) pending[id] = { ...reservation, day: reservation.day ?? entry.day };
      }
      entry = { day, counters: {}, pending, confirmed: {}, keys: entry?.keys ?? {} };
    }
    if (!plain(entry.counters) || !plain(entry.pending) || !plain(entry.confirmed) || (entry.keys != null && !plain(entry.keys))) throw new Error('额度账本损坏，已停止消费动作');
    return entry.keys == null ? { ...entry, keys:{} } : entry;
  };
  const legacyEntry = store => {
    if (store.version !== 1 || !plain(store.accounts)) throw new Error('额度账本格式异常，已停止消费动作');
    return prepare(Object.hasOwn(store.accounts, key) ? store.accounts[key] : null);
  };
  const inspect = (visit, readSQLite) => {
    const target = resolveUsageShardFile(file, key);
    if (!target) return visit(prepare(null));
    const store = readUsageSnapshot(target);
    if (isSQLiteUsageMarker(store)) {
      const storage = openSQLiteUsageStorage(target,{readOnly:target !== file,idleClose:true});
      if (readSQLite) return readSQLite(storage, store);
      return storage.read(store, key, (original, taskEntries, selectKeys, hasKey) => visit(prepare(original), taskEntries, selectKeys, hasKey));
    }
    return visit(legacyEntry(store));
  };
  const consumptionReport = ({ limit = 100, scope = null, after } = {}) => {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw Error('流水查询数量无效');
    if (scope !== null && !usageLedgerScopes.includes(scope)) throw Error('流水分类无效');
    const target = resolveUsageShardFile(file, key);
    if (!target) return { backend:'sqlite', events:[] };
    const marker = readUsageSnapshot(target);
    if (!isSQLiteUsageMarker(marker)) {
      legacyEntry(marker);
      return { backend:'json', events:[] };
    }
    return { backend:'sqlite', events:openSQLiteUsageStorage(target,{readOnly:target !== file,idleClose:true}).events(marker, key, limit, scope, after) };
  };
  const mutate = (method, write) => (...args) => {
    const target = resolveUsageShardFile(file, key, {create:true});
    const dbFile = target === file ? sqliteLedgerPath(file) : ensureUsageShardWriter(target);
    if (sqliteWriterRegistered(dbFile)) {
      if (['confirm','cancel','rejectGuildAidGift'].includes(method) && args[0]) {
        const { id, day } = args[0];
        args[0] = { id, day };
      }
      return writeSQLiteSync(dbFile,'usage',{file:target,method,account:key,now:now(),args});
    }
    const marker = fs.existsSync(dbFile) ? readUsageSnapshot(file) : null;
    if (isSQLiteUsageMarker(marker)) {
      const storage = sqliteStorage ? sqliteStorage() : openSQLiteUsageStorage(file);
      return storage.mutate(marker, key, (original, persist, addEvent, selectKeys, lookup) => {
        const entry = prepare(original);
        const save = () => persist(entry);
        const audit = (phase, { id, uniqueKey, reservation, details, settled, actual = null, countedDay = null, observation }) => {
          const reserved = reservation?.counters ?? {};
          const business = usageLedgerContext(details, { phase, reserved, actual, observation });
          addEvent({
            phase, operationId:id, uniqueKey:uniqueKey ?? null, observedAt:now(),
            bookedDay:reservation?.day ?? null, reservedAt:reservation?.at ?? null, countedDay,
            worldId:details?.worldId ?? business?.worldId ?? null, playerId:details?.playerId ?? business?.playerId ?? null,
            kind:typeof details?.kind === 'string' ? details.kind : uniqueKey?.split(':', 1)[0] ?? null,
            reservedCounters:reserved, settledCounters:settled ?? null, actualCounters:actual,
            ...(business ? { business } : {}),
          });
        };
        const findKeyById = id => typeof id === 'string' ? lookup(id) : findUsageKeyById(entry, id);
        return write({ entry, save, audit, selectKeys, findKeyById }, ...args);
      });
    }
    return withFileLock(file, () => {
      const store = readJson(file, { version:1, accounts:{} });
      const entry = legacyEntry(store);
      verifyLegacyUsageAuthority(file);
      Object.defineProperty(store.accounts, key, { value:entry, enumerable:true, writable:true, configurable:true });
      return write({ entry, save:() => atomicJson(file, store), findKeyById:id => findUsageKeyById(entry, id) }, ...args);
    });
  };
  return {
    accountId: key,
    merchantJournal(event, { recent, periodKeys = false } = {}) {
      if (recent !== undefined && (!Number.isSafeInteger(recent) || recent < 1)) throw Error('海商王历史期数无效');
      const target = file + '.merchant.json', database = sqliteMerchantJournal(scopedBusinessFile(target,{account:key}));
      if (database) return database.read(key, event, recent, periodKeys);
      const journals = readJson(target, { version: 1, accounts: {} });
      if (journals.version !== 1 || !plain(journals.accounts)) throw new Error('海商王历史文件格式异常');
      const periods = Object.hasOwn(journals.accounts, key) ? journals.accounts[key] : {};
      if (!plain(periods)) throw new Error('海商王账号历史格式异常');
      if (event) return copy(periods[event] ?? null);
      if (periodKeys) return Object.keys(periods);
      const rows = Object.values(periods);
      return copy(recent === undefined ? rows : rows.sort((a,b) => a.event.startTime - b.event.startTime).slice(-recent));
    },
    saveMerchantJournal(event, journal) {
      if (!/^\d+:\d+$/.test(event) || !plain(journal)) throw new Error('海商王历史期数无效');
      const target = file + '.merchant.json';
      const database = sqliteMerchantJournal(scopedBusinessFile(target,{account:key}));
      if (database) return database.save(key, event, journal);
      withFileLock(target, () => {
        const journals = readJson(target, { version: 1, accounts: {} });
        if (journals.version !== 1 || !plain(journals.accounts)) throw new Error('海商王历史文件格式异常');
        const periods = Object.hasOwn(journals.accounts, key) ? journals.accounts[key] : {};
        if (!plain(periods)) throw new Error('海商王账号历史格式异常');
        Object.defineProperty(journals.accounts, key, { value: { ...periods, [event]: journal }, enumerable: true, configurable: true });
        atomicJson(target, journals);
      });
    },
    todayCounters() {
      const day = beijingDay(now());
      return inspect(entry => ({ day, counters:entry.day === day ? copy(entry.counters) : {} }),
        (storage, marker) => storage.todayCounters(marker, key, day));
    },
    snapshot: options => inspect((entry, taskEntries) => usageSnapshot(entry, taskEntries, options)),
    hasManualFactoryBatch(worldId, playerId) {
      return inspect(entry => Object.values(entry.keys).some(({ details }) =>
        details?.kind === 'manualFactoryBatch' && details.worldId === worldId && details.playerId === playerId),
        (storage, marker) => storage.hasManualFactoryBatch(marker, key, worldId, playerId));
    },
    confirmedCounters() { return inspect(entry => copy(entry.confirmed)); },
    withReadView(work) {
      return inspect((entry, taskEntries, selectKeys, hasKey) => work({
        snapshot:options => usageSnapshot(entry, taskEntries, options),
        confirmedCounters:() => copy(entry.confirmed),
        pendingCounters:() => usagePendingCounters(entry),
        hasKey:hasKey ?? (name => Object.hasOwn(entry.keys, name)),
        keyRecords:selection => usageKeyRecords(entry, selectKeys, selection),
        petFeedHandoffCandidates:(worldId, playerId) => petFeedHandoffs(entry, selectKeys, worldId, playerId),
      }));
    },
    hasDailyCompletion(name) {
      return inspect(entry => entry.dailyCompletions?.[name] === true);
    },
    deferShopSweep: mutate('deferShopSweep', ({ save, entry }, slot, day, retry) => {
      if (!/^shopSweepSlot_[a-f0-9]{32}$/.test(slot) || !Number.isSafeInteger(retry?.failures) || retry.failures < 0 ||
          !Number.isSafeInteger(retry.at) || retry.at < 0 || typeof retry.reason !== 'string') throw Error('商店扫货续查记录无效');
      if (entry.day !== day || entry.counters[slot]) return;
      entry.shopSweepRetries = { ...entry.shopSweepRetries, [slot]:copy(retry) };
      save();
    }),
    markDailyCompletion: mutate('markDailyCompletion', ({ save, entry }, name) => {
      if (typeof name !== 'string' || !/^[a-z][A-Za-z0-9:_-]{1,159}$/.test(name)) throw Error('每日完成标识无效');
      if (entry.dailyCompletions?.[name] === true) return;
      entry.dailyCompletions = { ...entry.dailyCompletions, [name]:true };
      save();
    }),
    recentDiamondCost: request => inspect(entry => {
      const at = now();
      const recent = Object.values(entry.pending).filter(row => row.day === entry.day && row.at <= at && at - row.at <= 5000
        && Number.isSafeInteger(row.counters.diamonds) && row.counters.diamonds > 0
        && (!request || entry.keys[row.uniqueKey]?.details?.request === request));
      return recent.length === 1 ? recent[0].counters.diamonds : null;
    }),
    diamondDebits(firstAt,lastAt) {
      return inspect(() => [], (storage,marker) => storage.diamondDebits(marker,key,firstAt,lastAt));
    },
    hasKey(uniqueKey) { return inspect(entry => Object.hasOwn(entry.keys, uniqueKey)); },
    keyRecord(uniqueKey) {
      return inspect((entry, taskEntries) => {
        if (!Object.hasOwn(entry.keys, uniqueKey)) return undefined;
        return taskEntries ? entry.keys[uniqueKey] : copy(entry.keys[uniqueKey]);
      });
    },
    // 类型、键名、键前缀、舰队、scopes 和 requests 取并集，再按字段、scope 前缀和状态筛选。
    keyRecords(selection) {
      return inspect((entry, _tasks, selectKeys) => usageKeyRecords(entry, selectKeys, selection));
    },
    consumptionReport,
    consumptionEvents: options => consumptionReport(options).events,
    reservationNow() { return now(); },
    reservationTime(uniqueKey) {
      return inspect(entry => entry.pending[entry.keys[uniqueKey]?.id]?.at ?? null);
    },
    petFeedHandoffCandidates(worldId, playerId) {
      return inspect((entry, _tasks, selectKeys) => petFeedHandoffs(entry, selectKeys, worldId, playerId));
    },
    pendingCounters: () => inspect(usagePendingCounters),
    resolveKey: mutate('resolveKey', ({ save, entry, audit }, uniqueKey, confirmed, details,
      { expectedPendingId, expectedRecordId, releaseCompleted = false, observation } = {}) => {
      if (!Object.hasOwn(entry.keys, uniqueKey)) return false;
      const record = entry.keys[uniqueKey];
      if (expectedRecordId !== undefined && record.id !== expectedRecordId) return false;
      if (expectedPendingId !== undefined && (record.id !== expectedPendingId || record.confirmed || record.expired ||
          !Object.hasOwn(entry.pending, record.id))) return false;
      const wasConfirmed = record.confirmed, wasExpired = record.expired;
      const wasActive = record.details?.active !== false || record.details?.outcome === 'returnChecking';
      const pending = entry.pending[record.id];
      if (details !== undefined) {
        if (!plain(details)) throw new Error('任务记录内容不合法');
        record.details = { ...copy(details),...(record.details?.journey ? { journey:record.details.journey } : {}) };
      }
      const auditDetails = record.details;
      if (confirmed) {
        if (pending) {
          if ((pending.day ?? entry.day) === entry.day) for (const [name, amount] of Object.entries(pending.counters)) entry.confirmed[name] = Number(entry.confirmed[name] ?? 0) + amount;
          delete entry.pending[record.id];
        }
        record.confirmed = true;
        const details = record.details;
        if (details?.kind === 'baseSpend' && details.evidence?.request === 'CancelFactoryProduceRequest' && !details.alreadyQueued) {
          record.details = { kind:'factoryDeferred', worldId:details.worldId, playerId:details.playerId,
            buildingId:details.evidence.body.buildingId, productId:details.evidence.verify.productId,
            ...(details.evidence.verify.priorityShift ? { priorityTarget:details.evidence.verify.fastProducts[0] } : {}) };
        } else if (details?.kind === 'baseSpend' && details.evidence?.request === 'StartFactoryProduceRequest' && details.deferredFactoryKey) {
          const deferred = entry.keys[details.deferredFactoryKey];
          const job = deferred?.details;
          if (deferred?.confirmed && job?.kind === 'factoryDeferred' && job.worldId === details.worldId && job.playerId === details.playerId
            && job.buildingId === details.evidence.body.buildingId && job.productId === details.evidence.body.productId) {
            delete entry.keys[details.deferredFactoryKey];
          }
        }
      } else record.expired = true;
      const released = confirmed && releaseCompleted && record.details?.kind !== 'factoryDeferred';
      if (released) delete entry.keys[uniqueKey];
      save();
      if (confirmed && (pending || !wasConfirmed)) {
        audit?.('confirmed', { id:record.id, uniqueKey, reservation:pending, details:auditDetails, settled:pending?.counters, observation,
          countedDay:pending && (pending.day ?? entry.day) === entry.day ? entry.day : null });
      } else if (!confirmed && !wasExpired) {
        audit?.('expired', { id:record.id, uniqueKey, reservation:pending, details:record.details });
      }
      if (released || confirmed && wasConfirmed && wasActive && record.details?.active === false && record.details.outcome !== 'returnChecking')
        audit?.('released', { id:record.id, uniqueKey, details:record.details });
      return true;
    }),
    archiveCityWarHold: mutate('archiveCityWarHold', ({ save, entry, audit }, uniqueKey, expectedId, observation) => {
      const record = entry.keys[uniqueKey], historyKey = 'city-war-history:' + expectedId;
      const pending = entry.pending[expectedId];
      if (!/^cityWar:\d+:[1-9]\d*$/.test(uniqueKey) || record?.id !== expectedId || record.confirmed ||
          !['cityDispatch', 'cityRepair'].includes(record.details?.kind) || pending?.uniqueKey !== uniqueKey ||
          Object.hasOwn(entry.keys, historyKey)) return false;
      entry.keys[historyKey] = { ...record, expired:true, details:{ ...record.details, originalKey:uniqueKey,
        outcome:'unknown', archivedAt:now(), observation:copy(observation) } };
      delete entry.keys[uniqueKey];
      delete entry.pending[expectedId];
      save();
      audit?.('expired', { id:expectedId, uniqueKey, reservation:pending, details:record.details });
      return true;
    }),
    recordJourney: mutate('recordJourney', ({ save, entry, audit }, uniqueKey, expectedId, phase, route) => {
      if (!['outbound','arrived','returning','returned'].includes(phase) || !plain(route)) return false;
      const record = entry.keys[uniqueKey], details=record?.details;
      if (!record?.confirmed || record.id!==expectedId || !plain(details) || details.journey?.[phase] ||
        !audit && !(details.kind === 'cityDispatch' && details.follow)) return false;
      record.details = { ...details,journey:{...details.journey,[phase]:copy(route)} };
      save();
      audit?.(phase,{id:expectedId,uniqueKey,details:{ ...details,observedRoute:route }});
      return true;
    }),
    archiveHomelandDaily: mutate('archiveHomelandDaily', ({ save, entry, audit }, uniqueKey, expectedId, currentDay) => {
      const record = entry.keys[uniqueKey], pending = entry.pending[expectedId], expected = record?.details?.expected;
      if (!uniqueKey.startsWith('homeland:') || record?.id !== expectedId || record.confirmed || record.expired
          || record.details?.kind !== 'homeland' || pending?.uniqueKey !== uniqueKey
          || !['freeStamina', 'freeBox', 'buyStamina'].includes(expected?.kind) || !Number.isSafeInteger(expected.day)
          || !Number.isSafeInteger(currentDay) || expected.day >= currentDay) return false;
      const counters = Object.keys(pending.counters);
      const paid = expected.kind === 'buyStamina';
      if (paid ? (counters.length !== 1 || !Number.isSafeInteger(expected.diamondCost) || expected.diamondCost <= 0
        || pending.counters.diamonds !== expected.diamondCost || pending.day >= entry.day) : counters.length) return false;
      record.expired = true;
      record.details.outcome = 'unknown';
      delete entry.pending[expectedId];
      save();
      if (paid) audit?.('expired', { id:expectedId, uniqueKey, reservation:pending, details:record.details });
      return true;
    }),
    archiveGuildAidAsk: mutate('archiveGuildAidAsk', ({ save, entry, audit }, uniqueKey, expectedId, currentDay) => {
      const record = entry.keys[uniqueKey], pending = entry.pending[expectedId];
      const day = record?.details?.day;
      if (!uniqueKey.startsWith('guildAidAsk:') || record?.id !== expectedId || record.confirmed || record.expired
          || record.details?.kind !== 'guildAidAsk' || pending?.uniqueKey !== uniqueKey
          || entry.day !== currentDay || typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)
          || day >= currentDay || (pending.day ?? day) !== day) return false;
      record.expired = true;
      record.details.outcome = 'unknown';
      delete entry.pending[expectedId];
      save();
      audit?.('expired', { id:expectedId, uniqueKey, reservation:pending, details:record.details });
      return true;
    }),
    archiveLeagueFight: mutate('archiveLeagueFight', ({ save, entry, audit }, uniqueKey, expectedId, reason) => {
      const record = entry.keys[uniqueKey], pending = entry.pending[expectedId], details = record?.details;
      const at = now();
      if (record?.id !== expectedId || record.confirmed || record.expired || details?.kind !== 'fight'
          || typeof details.scope !== 'string' || !details.scope.startsWith('league:') || !uniqueKey.startsWith(details.scope + ':fight:')
          || pending?.uniqueKey !== uniqueKey || pending.counters.leagueFights !== 1
          || !Number.isSafeInteger(pending.at) || pending.at <= 0 || at < pending.at + leagueFightVerificationMs) return false;
      record.expired = true;
      record.details = { ...details, outcome:'unknown', recordedAt:pending.at, verificationTimedOutAt:at, verificationFailure:reason };
      // 原尝试仍计入原日上限，原键保留用于防重。
      delete entry.pending[expectedId];
      save();
      audit?.('expired', { id:expectedId, uniqueKey, reservation:pending, details:record.details });
      return true;
    }),
    reserve: mutate('reserve', ({ save, entry, audit, selectKeys }, counters, limits = {}, minimums = {}, { uniqueKey = null, details = null, replaceCompletedId = null } = {}) => {
      if (uniqueKey !== null) {
        if (typeof uniqueKey !== 'string' || !/^[A-Za-z0-9:_-]{1,160}$/.test(uniqueKey) || ['__proto__', 'constructor', 'prototype'].includes(uniqueKey)) throw new Error('派遣记录标识不合法');
      }
      const hasPrevious = uniqueKey !== null && Object.hasOwn(entry.keys, uniqueKey);
      const previous = hasPrevious ? entry.keys[uniqueKey] : null;
      // 同一账本锁内替换已结清的记录，先前的消费保留在每日用量。
      if (replaceCompletedId !== null) {
        if (previous?.id !== replaceCompletedId || previous.confirmed !== true || previous.details?.active !== false ||
            Object.hasOwn(entry.pending, previous.id)) throw new Error('前次派遣记录已变化，请重新核对');
      } else if (hasPrevious) throw new Error('该目标已有派遣记录，已阻止重复发送');
      if (details !== null && (!uniqueKey || !plain(details))) throw new Error('任务记录内容不合法');
      checkOrderSpendConflict(details,selection=>usageKeyRecords(entry,selectKeys,selection));
      if (details?.welfareSlot) {
        const slot=details.welfareSlot;
        if (typeof slot!=='string' || !/^welfare-slot:\d+:\d+:[a-f0-9]{32}:$/.test(slot) || !uniqueKey.startsWith(slot))
          throw Error('福利领取记录的档位无效');
        if (Object.values(entry.pending).some(item=>item.uniqueKey?.startsWith(slot))) throw Error('对应福利前次领取结果待核实');
        const tiers=details.expected?.eligible;
        if(Array.isArray(tiers)){
          const records=usageKeyRecords(entry,selectKeys,{prefixes:[slot]});
          if(Object.values(records).some(row=>row.details?.expected?.eligible?.some(old=>
            tiers.some(t=>old.id===t.id&&(old.free&&t.free||old.paid&&t.paid)))))
            throw Error('该组福利含有已记账档位，等待领取状态更新');
        }
      }
      if (details?.kind === 'homeland') {
        const scope = details.scope;
        if (typeof scope !== 'string' || !/^homeland:\d+:\d+:$/.test(scope) || !uniqueKey?.startsWith(scope))
          throw Error('无法确认家园角色记录');
        if (Object.values(entry.pending).some(item => item.uniqueKey?.startsWith(scope))) throw Error('前次家园操作待确认');
      }
      for (const [name, amount] of Object.entries(counters)) {
        if (!/^[A-Za-z][A-Za-z0-9_]{0,50}$/.test(name) || ['constructor', 'prototype', '__proto__'].includes(name) || !Number.isSafeInteger(amount) || amount < 0) throw new Error('消费计数不合法');
        const used = Math.max(Number(entry.counters[name] ?? 0), Number(minimums[name] ?? 0));
        if (!Number.isSafeInteger(used) || used < 0) throw new Error('历史消费计数不合法，已停止消费动作');
        if (limits[name] != null && used + amount > limits[name]) throw new Error(name === 'leagueFights' ? leagueFightLimitText(used, limits[name]) : `达到今日上限：${({ diamonds: '钻石', residentOrders: '居民订单', cargoLoads: '贸易港装货', museumGuides: '探险指南', goldPaidTimes: '付费点金次数', treasureDispatches: '巨轮出征次数' })[name] ?? name}`);
      }
      const id = crypto.randomUUID();
      for (const [name, amount] of Object.entries(counters)) entry.counters[name] = Math.max(Number(entry.counters[name] ?? 0), Number(minimums[name] ?? 0)) + amount;
      entry.pending[id] = { at: now(), day: entry.day, counters: copy(counters), ...(uniqueKey ? { uniqueKey } : {}) };
      if (uniqueKey) entry.keys[uniqueKey] = { id, confirmed: false, ...(details ? { details: copy(details) } : {}) };
      save();
      audit?.('reserved', { id, uniqueKey, reservation:entry.pending[id], details, countedDay:entry.day });
      return { id, day: entry.day };
    }),
    rebaseFactoryProduction: mutate('rebaseFactoryProduction', ({ save, entry, audit }, uniqueKey, expectedId, snapshot) => {
      const record = entry.keys[uniqueKey], pending = entry.pending[record?.id];
      if (!record || record.id !== expectedId || record.confirmed || !pending
        || record.details?.kind !== 'baseSpend'
        || record.details.deferredFactoryKey
        || Object.values(pending.counters).some(value => value !== 0)) return false;
      const { evidence, materials, observed } = record.details;
      const originalDetails = record.details;
      if (evidence?.request === 'SpeedUpFactoryProduceRequest') {
        const { buildingId, speedUp } = evidence.body ?? {};
        const stock = snapshot?.stock?.['加速器'];
        if (observed || speedUp?.type !== 2 || !Number.isSafeInteger(speedUp.useNum) || speedUp.useNum <= 0
          || materials?.length !== 1 || materials[0] !== '加速器' || !buildingId
          || !Number.isSafeInteger(pending.at) || now() - pending.at < 120000
          || snapshot?.buildingId !== buildingId || !Number.isSafeInteger(stock) || stock < 0
          || !factorySpeedBatchEnded(evidence, snapshot.queue, now())) return false;
      } else if (!['StartFactoryProduceRequest','CancelFactoryProduceRequest'].includes(evidence?.request)) return false;
      // 以实测队列和库存重新核对；历史请求的结果仍保留为未知。
      record.details = { ...record.details, kind: 'factoryRebased',
        resolution: '历史结果未知，已按当前队列和库存重新核对', rebasedAt: now(), snapshot: copy(snapshot) };
      delete entry.pending[record.id];
      save();
      audit?.('expired', { id:expectedId, uniqueKey, reservation:pending, details:originalDetails });
      return true;
    }),
    archiveEndedFarmSpeedUp: mutate('archiveEndedFarmSpeedUp', ({ save, entry }, uniqueKey, expectedId, snapshot) => {
      if (typeof uniqueKey !== 'string' || !Object.hasOwn(entry.keys, uniqueKey) ||
          typeof expectedId !== 'string' || !Object.hasOwn(entry.pending, expectedId) || !plain(snapshot)) return false;
      const record = entry.keys[uniqueKey], pending = entry.pending[expectedId], details = record?.details;
      if (record?.id !== expectedId || record.confirmed !== false || record.expired || pending?.uniqueKey !== uniqueKey ||
          details?.kind !== 'baseSpend' || details.observed || details.farmSpeedDebit != null ||
          !plain(pending.counters) || Object.values(pending.counters).some(value => value !== 0)) return false;

      const { worldId, playerId, buildingId, farm, accelerators } = snapshot;
      const { evidence, materials } = details;
      const payment = evidence?.body?.param;
      const roleId = value => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) &&
        (value.length < 19 || value <= '9223372036854775807');
      if (!roleId(worldId) || !roleId(playerId) || details.worldId !== worldId || details.playerId !== playerId ||
          typeof buildingId !== 'string' || !/^[1-9]\d*农田$/.test(buildingId) ||
          evidence?.request !== 'FarmSpeedUpRequest' || evidence.body?.buildingId !== buildingId ||
          payment?.type !== 2 || !Number.isSafeInteger(payment.useNum) || payment.useNum <= 0 ||
          !Array.isArray(materials) || materials.length !== 1 || materials[0] !== '加速器' ||
          !Number.isSafeInteger(accelerators) || accelerators < 0) return false;

      const validCrop = crop => plain(crop) && typeof crop.productId === 'string' && crop.productId.trim() !== '' &&
        Number.isSafeInteger(crop.plantTime) && crop.plantTime > 0 &&
        Number.isSafeInteger(crop.ripeTime) && crop.ripeTime >= crop.plantTime;
      const before = evidence.before, rebasedAt = now();
      if (!validCrop(before) || before.ripeTime <= before.plantTime || !Number.isSafeInteger(rebasedAt) ||
          before.plantTime > Math.floor(rebasedAt / 1000) ||
          (farm !== null && (!validCrop(farm) || farm.plantTime <= before.plantTime ||
            farm.plantTime > Math.floor(rebasedAt / 1000)))) return false;

      const { productId, plantTime } = before;
      const batch = { worldId, playerId, buildingId, productId, plantTime };
      const historyKey = 'farmSpeedRebased:' + crypto.createHash('sha256').update(JSON.stringify(batch)).digest('hex');
      if (Object.hasOwn(entry.keys, historyKey)) return false;
      // 归档使用独立编号，迟到的取消或确认仍只针对原活动记录。
      entry.keys[historyKey] = { id:crypto.randomUUID(), confirmed:false, details:{
        ...details, kind:'farmSpeedRebased', outcome:'unknown', originalKey:uniqueKey, originalId:expectedId,
        batch, rebasedAt, resolution:'历史结果未知，已按当前农田和库存重新核对',
        snapshot:copy({ worldId, playerId, buildingId, farm, accelerators }),
      } };
      delete entry.pending[expectedId];
      delete entry.keys[uniqueKey];
      save();
      return true;
    }),
    rebaseProductionAfterHandoff: mutate('rebaseProductionAfterHandoff', ({ save, entry, audit, selectKeys }, worldId, playerId, snapshots, expectedPending = null) => {
      if (!snapshots.length) return 0;
      if (expectedPending) {
        const current = Object.entries(usageKeyRecords(entry, selectKeys, { kinds:['farmPlant', 'museumStart', 'baseSpend'],
          unconfirmedOnly:true, details:{ worldId, playerId } }));
        if (current.length !== expectedPending.size || current.some(([key, record]) => expectedPending.get(key) !== record.id))
          throw Error('同步期间材料占用已变化，请重新同步生产状态');
      }
      let archived = 0;
      for (const { key: uniqueKey, id, snapshot } of snapshots) {
        const record = entry.keys[uniqueKey], pending = entry.pending[record?.id];
        const details = record?.details;
        const farm = details?.kind === 'farmPlant';
        const factory = details?.kind === 'baseSpend' && details.evidence?.request === 'StartFactoryProduceRequest';
        const petJob = petFeedHandoffJob(record, pending);
        const pet = petJob && pending.uniqueKey === uniqueKey && plain(snapshot) && snapshot.buildingId === petJob.room
          && Array.isArray(snapshot.jobs) && Array.isArray(snapshot.mature) && plain(snapshot.stock)
          && details.materials.every(item => Object.hasOwn(snapshot.stock, item)
            && Number.isSafeInteger(snapshot.stock[item]) && snapshot.stock[item] >= 0);
        if ((!farm && !factory && !pet) || details.deferredFactoryKey || details.worldId !== worldId || details.playerId !== playerId
          || record.id !== id || record.confirmed || !pending || Object.values(pending.counters).some(value => value !== 0)) continue;
        record.details = { ...details, kind: pet ? 'petFeedRebased' : farm ? 'farmRebased' : 'factoryRebased',
          ...(pet ? { outcome: 'unknown' } : {}),
          resolution: '恢复托管时已同步生产状态，历史结果未知', rebasedAt: now(), snapshot: copy(snapshot) };
        delete entry.pending[record.id];
        if (factory) audit?.('expired', { id, uniqueKey, reservation:pending, details });
        archived++;
      }
      if (archived) save();
      return archived;
    }),
    archiveForgeAfterHandoff: mutate('archiveForgeAfterHandoff', ({ save, entry }, worldId, playerId, inspections) => {
      for (const { key: uniqueKey, record, batch } of inspections) {
        const current = entry.keys[uniqueKey], details = current?.details;
        const factory = /^([1-9]\d*)装备厂$/.exec(details?.buildingId ?? '');
        const prefix = details?.kind === 'forgeStart' ? 'forge' : details?.kind === 'forgeClaim' ? 'forgeClaim' : null;
        if (!factory || !prefix || uniqueKey !== prefix + ':' + worldId + ':' + factory[1]
          || (details.playerId != null && details.playerId !== playerId) || (details.worldId != null && details.worldId !== worldId)
          || current.id !== record.id || current.confirmed !== record.confirmed
          || JSON.stringify(details) !== JSON.stringify(record.details) || !plain(batch)
          || Object.hasOwn(entry.keys, 'forgeRebased:' + record.id)) throw new Error('旧锻造记录已变化，保留原记录并重新同步');
      }
      for (const { key: uniqueKey, record, batch } of inspections) {
        entry.keys['forgeRebased:' + record.id] = { ...record, details: { ...record.details,
          kind: 'forgeRebased', originalKind: record.details.kind, worldId, playerId, rebasedAt: now(), batch: copy(batch) } };
        // 日用量已经记账。同步只解除旧批次的占用，历史结果保留原状态。
        delete entry.pending[record.id];
        delete entry.keys[uniqueKey];
      }
      if (inspections.length) save();
      return inspections.length;
    }),
    reconcileMissingCleanup: mutate('reconcileMissingCleanup', ({ save, entry }, missing) => {
      let count = 0;
      for (const { key: uniqueKey, id } of missing) {
        if (!/^(equip-dispose|pet-release):[1-9]\d*$/.test(uniqueKey)) continue;
        const record = entry.keys[uniqueKey], pending = entry.pending[id];
        const counter = uniqueKey.startsWith('equip-dispose:') ? 'forgeDecomposed' : 'petReleased';
        if (!record || record.id !== id || record.confirmed || !pending || pending.uniqueKey !== uniqueKey
          || Object.entries(pending.counters).some(([name, value]) => value !== 0 && (name !== counter || value !== 1))) continue;
        if ((pending.day ?? entry.day) === entry.day && pending.counters[counter] === 1) {
          entry.confirmed[counter] = Number(entry.confirmed[counter] ?? 0) + 1;
        }
        record.confirmed = true;
        record.details = { ...record.details, resolution: '完整库存中已无此对象', checkedAt: now() };
        delete entry.pending[id];
        count++;
      }
      if (count) save();
      return count;
    }),
    updateKeyDetails: mutate('updateKeyDetails', ({ save, entry, audit }, uniqueKey, details, { expectedActivePendingId } = {}) => {
      if (!plain(details)) throw new Error('任务记录内容不合法');
      const record = Object.hasOwn(entry.keys, uniqueKey) ? entry.keys[uniqueKey] : null;
      if (expectedActivePendingId !== undefined && (record?.id !== expectedActivePendingId || record.confirmed ||
          record.expired || record.details?.active === false || !Object.hasOwn(entry.pending, record.id))) return false;
      if (!record) throw new Error('任务记录已不存在');
      const deactivated = record.confirmed && details.active === false && details.outcome !== 'returnChecking'
        && (record.details?.active !== false || record.details?.outcome === 'returnChecking');
      record.details = { ...copy(details),...(record.details?.journey ? { journey:record.details.journey } : {}) };
      save();
      if (deactivated) audit?.('released', {id:record.id,uniqueKey,details:record.details});
      return true;
    }),
    releaseCompletedKey: mutate('releaseCompletedKey', ({ save, entry, audit }, uniqueKey, { expectedRecordId, followReturned } = {}) => {
      const record = Object.hasOwn(entry.keys, uniqueKey) ? entry.keys[uniqueKey] : null;
      if (!record) return;
      if (expectedRecordId !== undefined && record.id !== expectedRecordId) return;
      if (!record.confirmed || Object.hasOwn(entry.pending, record.id)) throw new Error('待确认任务不可释放');
      if (record.details?.kind === 'factoryDeferred') return;
      const d = record.details;
      if (d?.kind === 'cityDispatch' && d.follow && !(followReturned === true && expectedRecordId === record.id)) {
        const slot = /^cityWar:(\d+):([1-9]\d*)$/.exec(uniqueKey);
        const { allyFleet, startedAt } = d.follow;
        if (!slot || slot[1] !== d.worldId || !/^[1-9]\d{0,18}$/.test(d.playerId) ||
            !/^[1-9]\d{0,18}:[1-9]\d*$/.test(allyFleet) || !Number.isSafeInteger(startedAt) ||
            !Number.isSafeInteger(d.warStartTime) || startedAt < d.warStartTime)
          throw Error('城战跟随记录未能核对，保留本队占用');
        const scope = 'cityWarFollow:' + d.worldId + ':' + d.playerId + ':' + slot[2];
        const prior = entry.keys[scope]?.details;
        const trips = prior?.kind === 'cityWarFollow' && prior.guildId === d.guildId &&
          prior.warStartTime === d.warStartTime && prior.scenarioId === d.scenarioId ? { ...prior.trips } : {};
        trips[allyFleet] = Math.max(trips[allyFleet] ?? 0, startedAt);
        entry.keys[scope] = { id:record.id, confirmed:true, details:{ kind:'cityWarFollow',
          worldId:d.worldId, playerId:d.playerId, guildId:d.guildId, scenarioId:d.scenarioId, warStartTime:d.warStartTime, trips } };
      }
      delete entry.keys[uniqueKey];
      save();
      audit?.('released', { id:record.id, uniqueKey, details:record.details });
    }),
    confirm: mutate('confirm', ({ save, entry, audit, findKeyById }, ticket, actualCounters = null, { observation } = {}) => {
      if (!ticket) return;
      if (!Object.hasOwn(entry.pending, ticket.id)) {
        const [uniqueKey, record] = findKeyById(ticket.id);
        if (record && (!audit || !record.confirmed)) {
          record.confirmed = true;
          save();
          audit?.('confirmed', { id:ticket.id, uniqueKey, reservation:{ day:ticket.day }, details:record.details, observation });
        }
        return;
      }
      const pending = entry.pending[ticket.id];
      const reserved = audit && { ...pending, counters:{ ...pending.counters }, day:pending.day ?? ticket.day };
      if (actualCounters !== null) {
        if (!plain(actualCounters) || Object.entries(actualCounters).some(([name, amount]) =>
          !Object.hasOwn(pending.counters, name) || !Number.isSafeInteger(amount) || amount < 0 || amount > pending.counters[name])) {
          throw new Error('实际消费必须在本次预留额度内');
        }
        for (const [name, amount] of Object.entries(actualCounters)) {
          if ((pending.day ?? ticket.day) === entry.day) entry.counters[name] -= pending.counters[name] - amount;
          pending.counters[name] = amount;
        }
      }
      if ((pending.day ?? ticket.day) === entry.day) for (const [name, amount] of Object.entries(pending.counters)) entry.confirmed[name] = Number(entry.confirmed[name] ?? 0) + amount;
      const uniqueKey = entry.pending[ticket.id].uniqueKey;
      const record = uniqueKey ? entry.keys[uniqueKey] : null;
      if (record?.id === ticket.id) record.confirmed = true;
      delete entry.pending[ticket.id];
      save();
      audit?.('confirmed', { id:ticket.id, uniqueKey, reservation:reserved, details:record?.id === ticket.id ? record.details : undefined,
        settled:pending.counters, actual:actualCounters, observation, countedDay:(pending.day ?? ticket.day) === entry.day ? entry.day : null });
    }),
    rejectGuildAidGift: mutate('rejectGuildAidGift', ({ save, entry }, ticket, dailyLimit) => {
      const pending = entry.pending[ticket?.id];
      const key = pending?.uniqueKey;
      const record = entry.keys[key];
      const details = record?.details;
      if (record?.id !== ticket?.id || details?.kind !== 'guildAidGift' || record.confirmed ||
          details.acknowledged || pending?.counters.guildAidGifts !== 1) throw Error('赠送预留已变化，请先核对');
      const day = pending.day ?? ticket.day;
      if (day === entry.day) entry.counters.guildAidGifts = Math.max(entry.confirmed.guildAidGifts ?? 0, entry.counters.guildAidGifts - 1);
      delete entry.pending[ticket.id];
      if (dailyLimit) {
        const limit = { kind:'guildAidGiftLimit', worldId:details.worldId, playerId:details.playerId, day };
        entry.keys[guildAidGiftLimitKey(limit)] = { id:ticket.id, confirmed:true, details:limit };
        delete entry.keys[key];
      } else {
        record.confirmed = true;
        record.details = { ...details, kind:'guildAidGiftRejected' };
      }
      save();
    }),
    cancel: mutate('cancel', ({ save, entry, audit, findKeyById }, ticket) => {
      if (!ticket) return;
      if (!Object.hasOwn(entry.pending, ticket.id)) {
        const [uniqueKey, record] = findKeyById(ticket.id);
        if (uniqueKey && (!audit || !record.confirmed)) {
          delete entry.keys[uniqueKey];
          save();
          audit?.('canceled', { id:ticket.id, uniqueKey, reservation:{ day:ticket.day }, details:record.details });
        }
        return;
      }
      const pending = entry.pending[ticket.id], countedDay = (pending.day ?? ticket.day) === entry.day ? entry.day : null;
      if (countedDay) for (const [name, amount] of Object.entries(pending.counters)) entry.counters[name] = Math.max(0, Number(entry.counters[name] ?? 0) - amount);
      const uniqueKey = pending.uniqueKey;
      const details = entry.keys[uniqueKey]?.id === ticket.id ? entry.keys[uniqueKey].details : undefined;
      if (uniqueKey && entry.keys[uniqueKey]?.id === ticket.id) delete entry.keys[uniqueKey];
      delete entry.pending[ticket.id];
      save();
      audit?.('canceled', { id:ticket.id, uniqueKey, reservation:{ ...pending, day:pending.day ?? ticket.day }, details, countedDay });
    }),
  };
}
