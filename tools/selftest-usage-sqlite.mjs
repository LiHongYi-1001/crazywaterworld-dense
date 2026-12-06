import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { atomicJson, readJson } from '../src/json-store.mjs';
import { beijingDay, createUsageLedger } from '../src/automation-settings.mjs';
import { activateUsageLedgerSQLite, prepareUsageLedgerSQLite, rollbackUsageLedgerSQLite } from '../src/usage-ledger-migration.mjs';
import { closeSQLiteUsageStorage, connectUsageSQLite, sqliteLedgerPath, sqliteUsageStorage, usageSQLiteMetadata,
  usageFleetKeyIndexesReady } from '../src/usage-ledger-sqlite.mjs';
import { registerSQLiteWriter, writeSQLite } from '../src/sqlite-writers.mjs';
import { fleetRecoveryNeeded, outstandingFleets, readFleetSettlementRecords } from '../src/fleet-settlement.mjs';
import { fleetRecordReason, readFleetOccupancyRecords, readFleetPlanRecords } from '../src/fleet-availability.mjs';
import { productionPreviewFingerprint, readProductionLedger } from '../src/production-snapshot.mjs';

const [source, journalMode = 'wal', temporaryParent = os.tmpdir()] = process.argv.slice(2);
const day = '2026-11-26';
const fallback = { version:1, accounts:{ sample:{
  day, counters:{ diamonds:40 }, confirmed:{}, dailyCompletions:{ opened:true },
  pending:{ original:{ at:Date.parse(day + 'T22:30:00+08:00'), day, counters:{ diamonds:40 }, uniqueKey:'original:1' } },
  keys:{ 'historic:1':{ id:'historic', confirmed:true, details:{ evidence:'kept' } }, 'original:1':{ id:'original', confirmed:false } },
} } };
const original = source ? readJson(path.resolve(source), null) : fallback;
assert(original?.version === 1, '验证输入必须是完整的 v1 JSON 账本');
const comparable = JSON.stringify(original, null, 2);
const originalEntries = Object.entries(original.accounts);
assert(originalEntries.length > 0, '验证账本需要至少一个账号');
const countKeys = originalEntries.reduce((total, [, entry]) => total + Object.keys(entry.keys ?? {}).length, 0);
const pendingCount = originalEntries.reduce((total, [, entry]) => total + Object.keys(entry.pending ?? {}).length, 0);
const parent = fs.realpathSync(temporaryParent);
const folder = fs.mkdtempSync(path.join(parent, 'cw-usage-sqlite-'));
const file = path.join(folder, 'usage.json'), jsonComparison = path.join(folder, 'comparison.json');
const database = sqliteLedgerPath(file);
const versionAt = day => Date.parse(day + 'T12:00:00+08:00');
const latest = () => {
  const copy = connectUsageSQLite(database, { readOnly:true });
  try { return sqliteUsageStorage(copy).exportV1(); }
  finally { copy.close(); }
};

function latency(values) {
  values.sort((a, b) => a - b);
  return Number(values[Math.ceil(values.length * .95) - 1].toFixed(2));
}

function measure(ledgerFile, jsonWriteBytes = false) {
  const exec = originalEntries.map(([account, item]) => createUsageLedger(account, { file:ledgerFile, now:() => versionAt(item.day) }));
  const label = 'sqlite-probe:' + randomUUID();
  const writes = [], reads = [];
  let rewrittenBytes = 0;
  const timed = (list, work) => {
    const start = performance.now(), result = work();
    list.push(performance.now() - start);
    return result;
  };
  for (let i = 0; i < 20; i++) {
    const ledger = exec[i % exec.length], uniqueKey = label + ':' + i;
    const ticket = timed(writes, () => ledger.reserve({ sqliteProbe:1 }, {}, {}, { uniqueKey, details:{ kind:'sqliteProbe' } }));
    if (jsonWriteBytes) rewrittenBytes += fs.statSync(ledgerFile).size;
    timed(reads, () => assert(ledger.hasKey(uniqueKey)));
    timed(writes, () => ledger.confirm(ticket));
    if (jsonWriteBytes) rewrittenBytes += fs.statSync(ledgerFile).size;
    timed(reads, () => assert(ledger.hasKey(uniqueKey)));
  }
  return { writes:writes.length, writeP95:latency(writes), indexedReadP95:latency(reads),
    ...(jsonWriteBytes ? { rewrittenBytes } : {}) };
}

function measureWal() {
  const checkpoint = connectUsageSQLite(database);
  try {
    assert.equal(checkpoint.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy, 0);
    const reader = connectUsageSQLite(database, { readOnly:true });
    let sqlite, heldFrames;
    try {
      reader.exec('BEGIN');
      const count = reader.prepare('SELECT count(*) AS total FROM ledger_event');
      const previous = count.get().total;
      sqlite = measure(file);
      assert.equal(count.get().total, previous, '读事务应继续使用原快照');
      const passive = checkpoint.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
      heldFrames = passive.log - passive.checkpointed;
      assert(heldFrames > 0, '读事务持有旧快照时应仍有 WAL 页待回写');
    } finally { reader.close(); }
    const walBytes = fs.statSync(database + '-wal').size;
    assert.equal(checkpoint.prepare('SELECT count(*) AS total FROM ledger_event').get().total > 0, true);
    const start = performance.now();
    const result = checkpoint.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    const checkpointMs = Number((performance.now() - start).toFixed(2));
    assert.equal(result.busy, 0);
    assert.equal(fs.statSync(database + '-wal').size, 0);
    return { ...sqlite, walBytes, checkpointMs, heldFrames };
  } finally { checkpoint.close(); }
}

try {
  const early = path.join(folder, 'early.json');
  const originalBytes = Buffer.from(comparable + '\n');
  fs.writeFileSync(early, originalBytes);
  const earlyPrepared = prepareUsageLedgerSQLite(early, { journalMode });
  fs.copyFileSync(early, early + '.pre-sqlite.json');
  atomicJson(early, { version:2, backend:'sqlite', migrationId:earlyPrepared.migrationId });
  const restoredSource = rollbackUsageLedgerSQLite(early);
  assert.equal(restoredSource.backup, early + '.pre-sqlite.json');
  assert.deepEqual(fs.readFileSync(early), originalBytes, '数据库激活前应可按原始字节恢复');
  assert(rollbackUsageLedgerSQLite(early).alreadyRolledBack);

  fs.writeFileSync(file, comparable);
  const prepared = prepareUsageLedgerSQLite(file, { journalMode });
  assert(isDeepStrictEqual(latest(), original), '隔离账本首轮迁移与源数据不一致');
  assert.equal(prepareUsageLedgerSQLite(file, { journalMode }).migrationId, prepared.migrationId);
  assert.equal(readJson(file, null).version, 1);
  // 检查在准备完成后被其他写入改变的 JSON 能阻止切换。
  atomicJson(file, { ...original, changedAfterPrepare:true });
  assert.throws(() => activateUsageLedgerSQLite(file), /已变化/);
  fs.writeFileSync(file, comparable);

  // 模拟旧账本已换标记，数据库还未激活时的中断。
  fs.copyFileSync(file, file + '.pre-sqlite.json');
  atomicJson(file, { version:2, backend:'sqlite', migrationId:prepared.migrationId });
  assert.throws(() => createUsageLedger('test',{file}).snapshot(), /切换状态/);
  activateUsageLedgerSQLite(file);
  assert.equal(activateUsageLedgerSQLite(file).migrationId, prepared.migrationId);
  for (const [account, entry] of originalEntries) {
    const ledger = createUsageLedger(account, { file, now:() => versionAt(entry.day) });
    assert(isDeepStrictEqual(ledger.snapshot().counters, entry.counters), '迁移后的原用量不一致');
    assert.deepEqual(ledger.todayCounters(), { day:entry.day, counters:entry.counters });
    assert(isDeepStrictEqual(ledger.confirmedCounters(), entry.confirmed), '迁移后的已确认用量不一致');
    assert(isDeepStrictEqual(ledger.keyRecords(), entry.keys ?? {}), '迁移后的防重记录不一致');
    assert(isDeepStrictEqual(Object.keys(ledger.keyRecords()), Object.keys(entry.keys ?? {})), '防重记录顺序不一致');
    assert.equal(ledger.consumptionEvents().length, 0, '历史记录不能推断为新增消费');
  }
  let checkedOriginalPending = 0;
  for (const [account, entry] of originalEntries) {
    const ledger = createUsageLedger(account, { file, now:() => versionAt(entry.day) + 86400000 });
    assert.equal(ledger.snapshot().uncertain, Object.values(entry.pending).filter(x => x.uniqueKey).length);
    assert.deepEqual(ledger.todayCounters(), { day:ledger.snapshot().day, counters:{} });
    for (const re of Object.values(entry.pending)) {
      if (!re.uniqueKey || !Object.hasOwn(entry.keys ?? {}, re.uniqueKey)) continue;
      assert.equal(ledger.reservationTime(re.uniqueKey), re.at);
      assert.throws(() => ledger.reserve({}, {}, {}, { uniqueKey:re.uniqueKey }), /阻止重复发送/);
      checkedOriginalPending++;
    }
  }
  if (pendingCount) assert(checkedOriginalPending > 0, '隔离副本中没有可回归的旧预占键');

  // 标记丢失时，已激活的 SQLite 仍阻止旧 JSON 写入。
  const marker = fs.readFileSync(file);
  fs.writeFileSync(file, comparable);
  assert.throws(() => createUsageLedger('test',{file}).reserve({probe:1}), /SQLite 账本切换或回滚待核对/);
  fs.writeFileSync(file, marker);

  let clock = versionAt(day);
  const account = 'sqlite-test-' + randomUUID(), ledger = createUsageLedger(account, { file, now:() => clock });
  const freshKey = 'flight:1', ticket = ledger.reserve({ diamonds:40 }, { diamonds:60 }, {},
    { uniqueKey:freshKey, details:{ kind:'fixture', active:false, worldId:'987654321012345678', playerId:'123456789012345678' } });
  clock += 86400000;
  closeSQLiteUsageStorage(file);
  assert.equal(ledger.pendingCounters().diamonds, 40);
  assert.equal(ledger.snapshot().counters.diamonds, undefined);
  assert.throws(() => ledger.reserve({}, {}, {}, {uniqueKey:freshKey}), /阻止重复发送/);

  const lock = connectUsageSQLite(database);
  let busyMs;
  try {
    assert.equal(lock.prepare('PRAGMA journal_mode').get().journal_mode, journalMode);
    lock.exec('BEGIN IMMEDIATE');
    assert(ledger.hasKey(freshKey));
    assert.throws(() => ledger.reserve({ diamonds:1 }, {}, {}, { uniqueKey:'busy:1' }), error => error.code === 'USAGE_LEDGER_BUSY');
    assert(!ledger.hasKey('busy:1'));
    const start = performance.now();
    assert.throws(() => ledger.confirm(ticket,{diamonds:30}), error => error.code === 'USAGE_LEDGER_BUSY');
    busyMs = performance.now() - start;
    assert(busyMs < 3000, '写锁等待超出测试上限');
    assert.equal(ledger.pendingCounters().diamonds, 40);
    lock.exec('ROLLBACK');
  } finally { lock.close(); }
  ledger.confirm(ticket, { diamonds:30 });
  ledger.confirm(ticket, { diamonds:30 });
  ledger.cancel(ticket);
  assert(ledger.hasKey(freshKey), '迟到取消不能解除已确认键');
  assert.deepEqual(ledger.confirmedCounters(), {});
  const confirmed = ledger.consumptionEvents().find(event => event.phase === 'confirmed');
  assert.deepEqual({ reserved:confirmed.reservedCounters, settled:confirmed.settledCounters,
    actual:confirmed.actualCounters, booking:confirmed.bookedDay, counting:confirmed.countedDay },
  { reserved:{ diamonds:40 }, settled:{ diamonds:30 }, actual:{ diamonds:30 }, booking:day, counting:null });
  assert.equal(confirmed.reservedAt, versionAt(day));
  assert.equal(confirmed.worldId, '987654321012345678');
  assert.equal(confirmed.playerId, '123456789012345678');

  const next = ledger.reserve({ diamonds:10 }, {}, {},
    { uniqueKey:freshKey, replaceCompletedId:ticket.id, details:{ kind:'fixture' } });
  ledger.confirm(ticket, { diamonds:30 });
  assert.equal(ledger.pendingCounters().diamonds, 10);
  ledger.confirm(next);
  assert.equal(ledger.confirmedCounters().diamonds, 10);
  assert.equal(ledger.consumptionEvents().find(event=>event.operationId===next.id&&event.phase==='confirmed').actualCounters, null);
  ledger.releaseCompletedKey(freshKey);
  assert(!ledger.hasKey(freshKey));
  assert(ledger.consumptionEvents().some(event => event.phase === 'released' && event.operationId === next.id));

  const timeout = ledger.reserve({ petrol:3 }, {}, {}, { uniqueKey:'timeout:1' });
  assert(ledger.resolveKey('timeout:1', false, undefined, { expectedPendingId:timeout.id }));
  assert.throws(() => ledger.reserve({}, {}, {}, { uniqueKey:'timeout:1' }), /阻止重复发送/);
  assert(ledger.consumptionEvents().some(event => event.phase === 'expired' && event.operationId === timeout.id));

  const fleetAccount = 'fleet-filter-test-' + randomUUID();
  const fleet = createUsageLedger(fleetAccount, { file, now:() => clock });
  const owner = { worldId:'7', playerId:'11' }, buildingId = '1远征船';
  const speedKey = 'fleet-speed:7:11:1:repair:42';
  const lineupKey = 'world-boss-lineup:7:11:1';
  const radarKey = 'radar-send:7:old';
  const releasedKey = 'radar-send:7:released';
  const repairKey = 'cityWar:7:2';
  const reserve = (uniqueKey, details) => fleet.reserve({}, {}, {}, { uniqueKey, details });
  fleet.confirm(reserve(radarKey, { kind:'radarSend', buildingId, active:false }));
  reserve(releasedKey, { kind:'radarSend', buildingId, active:false,
    releaseReason:'情报已等待15分钟，舰队在主城，汽油和材料继续待核对' });
  fleet.resolveKey(repairKey, false, undefined, { expectedPendingId:reserve(repairKey, {
    kind:'cityRepair', buildingId:'2远征船', sentAt:42,
  }).id });
  const speed = reserve(speedKey, { kind:'cityWarSpeed', ...owner, buildingId });
  assert(fleetRecoveryNeeded(fleet, owner));
  assert.equal(fleetRecoveryNeeded(fleet, { ...owner, playerId:'12' }), false);
  assert(fleet.resolveKey(speedKey, false, undefined, { expectedPendingId:speed.id }));
  assert.equal(fleetRecoveryNeeded(fleet, owner), false);
  fleet.confirm(reserve(lineupKey, { kind:'worldBossLineup', role:owner, buildingId, phase:'dispatched' }));
  const crossDayKey = 'fleet-speed:7:11:1:repair:43';
  const crossDayTicket = reserve(crossDayKey, { kind:'treasureSpeed', ...owner, buildingId });
  const nextDayFleet = createUsageLedger(fleetAccount, { file, now:() => clock + 86400000 });
  closeSQLiteUsageStorage(file);
  const scopedFleet = {
    keyRecords(selection) {
      assert(selection, '舰队定时核对不得读取完整账本');
      return nextDayFleet.keyRecords(selection);
    },
  };
  const selectedFleet = readFleetSettlementRecords(scopedFleet, owner.worldId);
  const opts = { reconcileReleasedRadar:true, reconcileExpiredCityWar:true };
  assert.deepEqual(outstandingFleets(selectedFleet, owner.worldId, opts),
    outstandingFleets(nextDayFleet.keyRecords(), owner.worldId, opts));
  assert.equal(selectedFleet[radarKey], undefined);
  assert.equal(selectedFleet[repairKey]?.expired, true);
  assert.equal(nextDayFleet.keyRecord(radarKey).confirmed, true);
  assert.equal(nextDayFleet.keyRecord(speedKey).id, speed.id);
  assert.equal(nextDayFleet.reservationTime(speedKey), clock);
  assert.equal(nextDayFleet.keyRecords({ names:[speedKey], pendingOnly:true })[speedKey], undefined);
  assert.equal(nextDayFleet.keyRecords({ kinds:['treasureSpeed'], pendingOnly:true })[crossDayKey]?.id, crossDayTicket.id);
  assert.equal(nextDayFleet.keyRecords({ names:[lineupKey] })[lineupKey].details.phase, 'dispatched');
  assert(fleetRecoveryNeeded(scopedFleet, owner));
  assert.throws(() => nextDayFleet.reserve({}, {}, {}, { uniqueKey:speedKey }), /阻止重复发送/);
  assert.throws(() => nextDayFleet.reserve({}, {}, {}, { uniqueKey:radarKey }), /阻止重复发送/);

  const maintenanceFleets = [buildingId, '2远征船'];
  const occupancy = readFleetOccupancyRecords(scopedFleet, owner.worldId, maintenanceFleets);
  assert.equal(occupancy[radarKey], undefined);
  assert.equal(occupancy[repairKey]?.expired, true, '超时的精确维修键仍参与防重');
  assert.equal(occupancy[lineupKey]?.confirmed, true, '等待归还阵容的已确认记录仍占用舰队');
  assert.equal(occupancy[crossDayKey]?.id, crossDayTicket.id);
  assert.deepEqual(Object.keys(readFleetSettlementRecords(scopedFleet, owner.worldId,
    ['cityDispatch','cityRepair','treasureRepair'])), [repairKey]);

  const legacySlot = 'cityWar:7:1', occupying = 'legacy-field:7:1';
  const otherFleet = 'recent-world-task:7:3', unknownKind = 'new-task:7:1';
  nextDayFleet.reserve({}, {}, {}, { uniqueKey:legacySlot });
  nextDayFleet.reserve({}, {}, {}, { uniqueKey:occupying, details:{ kind:'resourceFieldUpgrade', fleetId:buildingId, phase:'occupying' } });
  nextDayFleet.reserve({}, {}, {}, { uniqueKey:unknownKind, details:{ kind:'newFeature', buildingId } });
  nextDayFleet.reserve({}, {}, {}, { uniqueKey:otherFleet, details:{ kind:'newFeature', buildingId:'3远征船' } });
  const legacyPirate = 'pirate-first:7:1:10:99';
  nextDayFleet.confirm(nextDayFleet.reserve({}, {}, {}, { uniqueKey:legacyPirate, details:{ buildingId, outcome:'started' } }));
  const planning = readFleetPlanRecords(nextDayFleet, owner.worldId, [buildingId]);
  assert(planning[legacySlot] && planning[occupying] && planning[unknownKind]);
  assert.equal(planning[otherFleet], undefined);
  assert.equal(fleetRecordReason(planning, buildingId, owner.worldId), fleetRecordReason(nextDayFleet.keyRecords(), buildingId, owner.worldId));
  nextDayFleet.resolveKey(occupying, false);
  const scopedOccupancy = readFleetOccupancyRecords(scopedFleet, owner.worldId, [buildingId]);
  assert(scopedOccupancy[legacySlot] && scopedOccupancy[occupying] && scopedOccupancy[unknownKind] && scopedOccupancy[legacyPirate]);
  assert.equal(scopedOccupancy[otherFleet], undefined);
  assert.equal(fleetRecordReason(scopedOccupancy, buildingId, owner.worldId),
    fleetRecordReason(nextDayFleet.keyRecords(), buildingId, owner.worldId));
  nextDayFleet.updateKeyDetails(legacyPirate, { buildingId, outcome:'lost' });
  assert.equal(readFleetOccupancyRecords(scopedFleet, owner.worldId, [buildingId])[legacyPirate], undefined);
  assert(nextDayFleet.hasKey(legacyPirate));
  nextDayFleet.releaseCompletedKey(legacyPirate);
  nextDayFleet.cancel({id:nextDayFleet.keyRecord(legacySlot).id});
  nextDayFleet.cancel({id:nextDayFleet.keyRecord(occupying).id});
  nextDayFleet.cancel({id:nextDayFleet.keyRecord(unknownKind).id});
  nextDayFleet.cancel({id:nextDayFleet.keyRecord(otherFleet).id});

  // 注入第二条流水写入失败，验证确认和释放处在同一事务中。
  const atomicAccount = 'atomic-spend-' + randomUUID();
  const atomic = createUsageLedger(atomicAccount, { file, now:() => clock });
  const trackedKey = 'base-material:atomic';
  const tracked = atomic.reserve({ residentOrders:1 }, {}, {}, { uniqueKey:trackedKey, details:{ kind:'baseSpend' } });
  const restarted = createUsageLedger(atomicAccount, { file, now:() => clock + 86400000 });
  closeSQLiteUsageStorage(file);
  assert.equal(restarted.resolveKey(trackedKey, true, undefined, { expectedRecordId:'stale', releaseCompleted:true }), false);
  const fault = connectUsageSQLite(database);
  try {
    fault.exec(`CREATE TRIGGER reject_fixture_release BEFORE INSERT ON ledger_event WHEN NEW.phase='released'
      BEGIN SELECT RAISE(ABORT, 'fixture release blocked'); END;`);
    assert.throws(() => restarted.resolveKey(trackedKey, true, undefined,
      { expectedRecordId:tracked.id, releaseCompleted:true }), /fixture release blocked/);
    assert.equal(restarted.keyRecord(trackedKey).confirmed, false);
    assert.equal(restarted.pendingCounters().residentOrders, 1);
    assert.deepEqual(restarted.consumptionEvents().map(row=>row.phase), ['reserved']);
  } finally {
    fault.exec('DROP TRIGGER reject_fixture_release');
    fault.close();
  }
  assert(restarted.resolveKey(trackedKey, true, undefined, { expectedRecordId:tracked.id, releaseCompleted:true }));
  assert.equal(restarted.keyRecord(trackedKey), undefined);
  assert.deepEqual(restarted.consumptionEvents().map(row=>row.phase), ['released','confirmed','reserved']);
  assert.deepEqual(restarted.confirmedCounters(), {});

  const deferredKey = 'base-material:deferral';
  const deferred = atomic.reserve({}, {}, {}, { uniqueKey:deferredKey, details:{ kind:'baseSpend',
    evidence:{ request:'CancelFactoryProduceRequest', body:{ buildingId:'1工厂' }, verify:{ productId:'布匹' } } } });
  assert.equal(atomic.snapshot().factoryDeferrals?.[0].key, deferredKey, '待确认撤单仍参与排产保护');
  assert(atomic.resolveKey(deferredKey, true, undefined, { expectedRecordId:deferred.id, releaseCompleted:true }));
  assert.equal(atomic.keyRecord(deferredKey).details.kind, 'factoryDeferred');
  assert(!atomic.consumptionEvents().some(row=>row.operationId===deferred.id&&row.phase==='released'));
  const { factoryDeferrals, ...usageSummary } = atomic.snapshot();
  assert.equal(factoryDeferrals?.[0].key, deferredKey);
  assert.deepEqual(atomic.snapshot({ includeFactoryTasks:false }), usageSummary);

  const production = createUsageLedger('production-view-' + randomUUID(), {file,now:() => clock});
  const actor = {worldId:'7',playerId:'11'}, survey = {serverNow:100, stock:new Map([['cloth',10]])};
  const fingerprint = () => productionPreviewFingerprint(survey, readProductionLedger(production,actor));
  const clearProduction = fingerprint();
  production.confirm(production.reserve({guildAidGifts:1}, {}, {}, {uniqueKey:'guild-unrelated',details:{kind:'guildAidGift',...actor}}));
  assert.equal(fingerprint(), clearProduction, '互助计数与凭据变化不会使排产缓存失效');
  const material = { kind:'baseSpend', ...actor, materials:['cloth'], evidence:{request:'StartFactoryProduceRequest'} };
  production.reserve({}, {}, {}, {uniqueKey:'factory-relevant',details:material});
  assert.notEqual(fingerprint(), clearProduction, '相关材料预留变化应重新计算排产');
  const materialFingerprint = fingerprint();
  production.reserve({}, {}, {}, {uniqueKey:'factory-other-role',details:{...material,playerId:'12'}});
  assert.equal(fingerprint(), materialFingerprint, '其他角色的预留不影响本角色排产');

  const city = ledger.reserve({ diamonds:40, cityWarDiamonds:40 }, {}, {}, { uniqueKey:'city:proof',
    details:{ kind:'cityWarSpeed', buildingId:'2远征舰', cityId:'12', returning:true, cost:40 } });
  ledger.confirm(city, { diamonds:30, cityWarDiamonds:30 });
  ledger.releaseCompletedKey('city:proof');
  const cityEvents = ledger.consumptionEvents({ scope:'cityWar' });
  const cityConfirmation = cityEvents.find(event => event.phase === 'confirmed').business;
  assert.deepEqual(cityConfirmation.actualCost, { id:'RUBY', count:30 });
  assert.equal(cityConfirmation.action, '返航加速');
  assert.equal(cityEvents.find(event => event.phase === 'reserved').business.actualCost, null);

  const shopDetails = { kind:'shopTrade', role:'777:888', shop:'discount', operation:'buy', cycle:'d1234', quantity:1,
    price:{ id:'RUBY', count:5 }, changes:{ RUBY:-5 } };
  for (const observation of ['shop-state', 'shop-receipt']) {
    const purchase = ledger.reserve({ diamonds:5 }, {}, {}, { uniqueKey:'shop:'+observation, details:shopDetails });
    ledger.confirm(purchase, null, { observation });
    const bill = ledger.consumptionEvents({ scope:'shop', limit:1 })[0];
    assert.equal(bill.playerId, '888');
    assert.deepEqual(bill.business.actualCost, observation === 'shop-state' ? shopDetails.price : null);
  }

  assert.equal(ledger.hasManualFactoryBatch(actor.worldId, actor.playerId), false);
  const registration = ledger.reserve({}, {}, {}, { uniqueKey:'factory:batch',
     details:{ kind:'manualFactoryBatch', ...actor, buildingId:'1工厂', productId:'布匹', remaining:3, restore:[], remove:[], supply:true } });
  ledger.confirm(registration);
  assert.equal(ledger.hasManualFactoryBatch(actor.worldId, actor.playerId), true);
  assert.equal(ledger.hasManualFactoryBatch(actor.worldId, '12'), false);
  assert.equal(ledger.snapshot().factoryBatches?.[0].id, registration.id);
  const manufacture = ledger.reserve({}, {}, {}, { uniqueKey:'factory:product', details:{ kind:'baseSpend',
    factoryBatchId:registration.id, evidence:{ request:'StartFactoryProduceRequest', body:{ buildingId:'1工厂', productId:'布匹' } } } });
  assert(ledger.resolveKey('factory:product', true, { ...ledger.keyRecords()['factory:product'].details, observed:true }, { expectedPendingId:manufacture.id }));
  const factoryEvents = ledger.consumptionEvents({ scope:'production' });
  assert.equal(factoryEvents[0].business.batchId, registration.id);
  assert.equal(factoryEvents[0].business.evidence, '队列与库存回读');
  assert(factoryEvents.some(event => event.business.evidence === '已登记本地批次'));
  assert.equal(createUsageLedger('other-account', { file }).consumptionEvents({ scope:'shop' }).length, 0);

  fs.writeFileSync(jsonComparison, comparable);
  const json = measure(jsonComparison, true);
  const sqlite = journalMode === 'wal' ? measureWal() : measure(file);

  const expectedRollback = latest();
  const auditRows = ledger.consumptionEvents().length;
  const backup = file + '.rollback.sqlite';
  // 模拟停写后备份路径受阻，恢复时从仍然一致的 SQLite 再导出。
  fs.mkdirSync(backup);
  assert.throws(() => rollbackUsageLedgerSQLite(file));
  assert.equal(readJson(file, null).version, 2);
  assert.throws(() => ledger.reserve({ diamonds:1 }), /回滚|切换/);
  fs.rmdirSync(backup);
  rollbackUsageLedgerSQLite(file);
  assert(rollbackUsageLedgerSQLite(file).alreadyRolledBack);
  assert(isDeepStrictEqual(readJson(file, null), expectedRollback), '回滚必须保留切换后的最新数据');
  assert.equal(ledger.pendingCounters().petrol, 3);
  assert.throws(() => ledger.reserve({}, {}, {}, { uniqueKey:'timeout:1' }), /阻止重复发送/);
  assert.deepEqual(readFleetSettlementRecords(nextDayFleet, owner.worldId), selectedFleet);
  assert.deepEqual(readFleetOccupancyRecords(nextDayFleet, owner.worldId, maintenanceFleets), occupancy);
  assert(fleetRecoveryNeeded(nextDayFleet, owner));
  const retired = connectUsageSQLite(database,{readOnly:true});
  try {
    assert.equal(usageSQLiteMetadata(retired,'migration').phase,'retired');
    assert.equal(retired.prepare('SELECT count(*) AS total FROM ledger_event WHERE account=?').get(account).total, auditRows);
  } finally { retired.close(); }

  // A cold async request must retain its place ahead of a synchronous
  // request even while the writer is loading the ledger implementation.
  const queuedFile = path.join(folder,'queued.json'), queuedDatabase = sqliteLedgerPath(queuedFile);
  atomicJson(queuedFile,{version:1,accounts:{}});
  prepareUsageLedgerSQLite(queuedFile,{journalMode});
  activateUsageLedgerSQLite(queuedFile);
  const releaseWriter = registerSQLiteWriter(queuedDatabase,'usage');
  try {
    const now = versionAt(day), workerLedger = createUsageLedger('fifo',{file:queuedFile,now:()=>now});
    const unique = {uniqueKey:'fifo:1'};
    const index = journalMode === 'wal' ? writeSQLite(queuedDatabase,'usage-index') : null;
    const first = writeSQLite(queuedDatabase,'usage',{
      file:queuedFile,account:'fifo',method:'reserve',now,args:[{diamonds:1},{},{},unique],
    });
    assert.throws(()=>workerLedger.reserve({diamonds:1},{},{},unique),/阻止重复发送/);
    const [,ticket] = await Promise.all([index,first]);
    workerLedger.confirm(ticket);
    assert.equal(workerLedger.confirmedCounters().diamonds,1);
    const reader=connectUsageSQLite(queuedDatabase,{readOnly:true});
    try { assert.equal(reader.prepare('PRAGMA journal_mode').get().journal_mode,journalMode); }
    finally { reader.close(); }
  } finally {
    closeSQLiteUsageStorage(queuedFile);
    await releaseWriter();
  }

  const lookupFile = path.join(folder,'ticket-lookup.json'), lookupDatabase = sqliteLedgerPath(lookupFile);
  const lookupAccount = 'ticket-lookup', foreignAccount = 'ticket-foreign', lookupAt = versionAt(day);
  const entry = keys => ({ day, counters:{}, confirmed:{}, pending:{}, keys });
  const sharedTicket = {id:'shared-id',day}, cancelTicket = {id:'cancel-id',day}, missingTicket = {id:'missing-id',day};
  atomicJson(lookupFile,{version:1,accounts:{
    [foreignAccount]:entry({ foreign:{id:sharedTicket.id,confirmed:false} }),
    [lookupAccount]:{...entry({
      first:{id:sharedTicket.id,confirmed:false}, second:{id:sharedTicket.id,confirmed:false},
      cancel:{id:cancelTicket.id,confirmed:false}, kept:{id:'pending-id',confirmed:false},
    }),counters:{diamonds:7},pending:{'pending-id':{at:lookupAt,day,counters:{diamonds:7},uniqueKey:'kept'}}},
  }});
  prepareUsageLedgerSQLite(lookupFile,{journalMode});
  activateUsageLedgerSQLite(lookupFile);
  const indexName = 'ledger_key_account_ticket';
  const hasLookupIndex = db => !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='index' AND name=?").get(indexName);
  const legacy = connectUsageSQLite(lookupDatabase);
  try {
    assert(hasLookupIndex(legacy), '新分库应带账号和票据联合索引');
    legacy.exec('DROP INDEX ' + indexName);
    const storage = sqliteUsageStorage(legacy), marker = readJson(lookupFile,null);
    assert.throws(() => storage.mutate(marker,lookupAccount,(_entry,_save,_event,_keys,lookup) => {
      assert.equal(lookup(sharedTicket.id)[0],'first');
      throw Error('模拟补索引后回滚');
    }),/模拟补索引后回滚/);
    assert(!hasLookupIndex(legacy), '补索引和账本写入应一起回滚');
    storage.mutate(marker,lookupAccount,(_entry,_save,_event,_keys,lookup) => assert.deepEqual(lookup(missingTicket.id),[]));
    assert(hasLookupIndex(legacy), '回滚后的旧分库应仍能自动补齐索引');
    legacy.exec('DROP INDEX ' + indexName);
  } finally { legacy.close(); }

  const releaseLookupWriter = registerSQLiteWriter(lookupDatabase,'usage');
  try {
    const lookupLedger=createUsageLedger(lookupAccount,{file:lookupFile,now:()=>lookupAt});
    const foreignLedger=createUsageLedger(foreignAccount,{file:lookupFile,now:()=>lookupAt});
    const before=lookupLedger.keyRecords();
    const reader=connectUsageSQLite(lookupDatabase,{readOnly:true});
    try {
      assert(!hasLookupIndex(reader), '只读账本查询不能升级旧分库');
      lookupLedger.confirm(missingTicket);
      lookupLedger.cancel(missingTicket);
      assert.deepEqual(lookupLedger.keyRecords(),before, '未命中不能改动防重键');
      assert(hasLookupIndex(reader), '旧分库在写线程首次回查后应有索引');
      const plan=reader.prepare("EXPLAIN QUERY PLAN SELECT name FROM ledger_key WHERE account=? AND json_extract(payload,'$.id')=? ORDER BY rowid LIMIT 1")
        .all(lookupAccount,sharedTicket.id).map(row=>row.detail).join(' ');
      assert.match(plan,/ledger_key_account_ticket \(account=\? AND <expr>=\?\)/);
      assert.doesNotMatch(plan,/TEMP B-TREE/);
    } finally { reader.close(); }
    lookupLedger.confirm(sharedTicket);
    lookupLedger.cancel(sharedTicket);
    lookupLedger.cancel(cancelTicket);
    assert.equal(lookupLedger.keyRecord('first').confirmed,true, '按原 rowid 顺序确认，迟到取消不能释放已确认键');
    assert.equal(lookupLedger.keyRecord('second').confirmed,false);
    assert.equal(foreignLedger.keyRecord('foreign').confirmed,false, '同 ID 不能触碰其他账号');
    assert.equal(lookupLedger.hasKey('cancel'),false, '命中的未确认旧键仍可取消');
    assert.equal(lookupLedger.pendingCounters().diamonds,7, '回查不能改变其他待确认票据');
    assert.throws(()=>lookupLedger.reserve({}, {}, {}, {uniqueKey:'first'}),/阻止重复发送/);
  } finally {
    closeSQLiteUsageStorage(lookupFile);
    await releaseLookupWriter();
  }

  const ship = '测试舰队';
  const fleetFixture = connectUsageSQLite(lookupDatabase);
  try {
    assert(usageFleetKeyIndexesReady(fleetFixture), '新分库应创建两个舰队字段索引');
    fleetFixture.exec('DROP INDEX ledger_key_account_building; DROP INDEX ledger_key_account_fleet');
    const insert = fleetFixture.prepare('INSERT INTO ledger_key(account,name,kind,payload) VALUES (?,?,?,?)');
    const add = (name,kind,fields,flags = {}, owner = lookupAccount) => insert.run(owner,name,kind,
      JSON.stringify({id:'fleet-fixture:'+name,confirmed:false,...flags,details:{scope:'qa',...fields}}));
    add('z-fleet-both','marked',{buildingId:ship,fleetId:ship,active:true});
    add('b-fleet-building','other',{buildingId:ship});
    add('a-fleet-only','other',{fleetId:ship,active:true});
    add('fleet-confirmed','marked',{fleetId:ship,active:false},{confirmed:true});
    add('fleet-expired','other',{fleetId:ship},{expired:true});
    add('fleet-named','other',{});
    add('fleet-prefix[?*name','other',{});
    add('fleet-number','other',{fleetId:7});
    add('fleet-text','other',{fleetId:'7'});
    add('foreign-fleet','marked',{fleetId:ship}, {}, foreignAccount);
  } finally { fleetFixture.close(); }
  const releaseFleetWriter = registerSQLiteWriter(lookupDatabase,'usage');
  const fleetReader = connectUsageSQLite(lookupDatabase,{readOnly:true});
  try {
    const observed=[];
    const reading = sqliteUsageStorage({
      exec:sql=>fleetReader.exec(sql),
      prepare(sql) {
        const statement=fleetReader.prepare(sql);
        if (!sql.startsWith('SELECT name,payload FROM ledger_key WHERE ')) return statement;
        return {all(...args){observed.push({sql,args});return statement.all(...args);}};
      },
    });
    const marker=readJson(lookupFile,null);
    const combined={fleetIds:[ship,ship],kinds:['marked'],names:['z-fleet-both','fleet-named'],prefixes:['fleet-prefix[?*']};
    const selections=[
      {fleetIds:[ship]}, {fleetIds:[7]}, {fleetIds:['7']}, combined,
      {...combined,pendingOnly:true,details:{scope:'qa'}}, {...combined,omitClosedKinds:['marked']},
      {...combined,fleetOccupancy:{activeKinds:['marked'],pirateKinds:['pirateFirst'],finishedOutcomes:['won','lost']}},
      {...combined,fieldReturnWindow:[lookupAt-1000,lookupAt]},
    ];
    const readFleetKeys = selection => reading.read(marker,lookupAccount,(_entry,_tasks,keys)=>
      Object.entries(keys({kinds:[],names:[],prefixes:[],omitClosedKinds:[],...selection})));
    const originalResults=selections.map(readFleetKeys);
    assert.deepEqual(originalResults[0].map(([name])=>name),['z-fleet-both','b-fleet-building','a-fleet-only','fleet-confirmed','fleet-expired']);
    assert.deepEqual(originalResults[1].map(([name])=>name),['fleet-number']);
    assert.deepEqual(originalResults[2].map(([name])=>name),['fleet-text']);
    assert.equal(originalResults[3].filter(([name])=>name==='z-fleet-both').length,1);
    assert(originalResults[3].some(([name])=>name==='fleet-prefix[?*name'));
    assert(!usageFleetKeyIndexesReady(fleetReader), '只读旧分库不能创建新索引');
    assert(observed.every(({sql})=>sql.includes("OR\n        json_extract(payload, '$.details.fleetId')")));
    await writeSQLite(lookupDatabase,'usage-fleet-index');
    assert(usageFleetKeyIndexesReady(fleetReader));
    assert.equal(fleetReader.prepare('PRAGMA journal_mode').get().journal_mode,journalMode);
    observed.length=0;
    assert.deepEqual(selections.map(readFleetKeys),originalResults, '拆分不能改变筛选、去重或原行号顺序');
    for (const {sql,args} of observed) {
      const plan=fleetReader.prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map(row=>row.detail).join(' ');
      assert.match(plan,/ledger_key_account_building \(account=\? AND <expr>=\?\)/);
      assert.match(plan,/ledger_key_account_fleet \(account=\? AND <expr>=\?\)/);
    }
  } finally {
    fleetReader.close();
    await releaseFleetWriter();
  }

  console.log(JSON.stringify({
    journalMode, accounts:originalEntries.length, keys:countKeys, pending:pendingCount, checkedOriginalPending,
    lockWaitMs:Number(busyMs.toFixed(2)), json, sqlite,
    migrationAndRollback:'通过', temporaryVolume:path.parse(folder).root,
  }));
} finally {
  closeSQLiteUsageStorage(file);
  const verified = fs.realpathSync(folder);
  assert.equal(path.dirname(verified), parent);
  assert(path.basename(verified).startsWith('cw-usage-sqlite-'));
  fs.rmSync(verified, { recursive:true, force:true });
}
