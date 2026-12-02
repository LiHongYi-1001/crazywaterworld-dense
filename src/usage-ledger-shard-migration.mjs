import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';
import { claimDatabaseWriter } from './sqlite-writer-owner.mjs';
import {
  connectUsageSQLite, initialiseUsageSQLite, isSQLiteUsageMarker, setUsageSQLiteJournal,
  sqliteLedgerPath, usageSQLiteMetadata, usageSQLiteTransaction,
} from './usage-ledger-sqlite.mjs';
import {
  usageShardDirectory, usageShardFileByKey, usageShardKey, usageShardManifest,
} from './usage-ledger-shards.mjs';
import { initialiseVerification } from './verification-db.mjs';
import { initialiseUsageHistoryIndex } from './verification-history.mjs';

const verificationTables = new Set(['verification_operation','verification_event','verification_dedup']);
const tables = {
  ledger_account: ['seq,account,payload,key_shape','seq'],
  ledger_counter: ['seq,account,day,bucket,name,amount','seq'],
  ledger_pending: ['seq,account,name,payload','seq'],
  ledger_key: ['seq,account,name,kind,payload','seq'],
  ledger_event: ['seq,account,operation,phase,payload','seq'],
  verification_operation: ['id,account,world,player,kind,scope,status,created_at,updated_at,closed_at,guard_key,guard_until,payload','id'],
  verification_event: ['seq,operation,phase,at,evidence','seq'],
  verification_dedup: ['account,world,player,kind,guard_key,until_at','account,world,player,kind,guard_key'],
};
const hashValue = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const preparedFile = (file,id) => path.join(usageShardDirectory(file,id),'prepared.json');
const emptyTotals = () => Object.fromEntries(Object.keys(tables).map(name=>[name,0]));

function openExisting(file, work) {
  if (!fs.existsSync(file)) throw Error('缺少 SQLite 账本文件');
  const db = connectUsageSQLite(file,{readOnly:true});
  try { return usageSQLiteTransaction(db,false,()=>work(db)); }
  finally { db.close(); }
}

function stoppedLedger(file, work) {
  const target = sqliteLedgerPath(file);
  if (!fs.existsSync(target)) throw Error('缺少待拆分的共享 SQLite 账本');
  const lease = claimDatabaseWriter(target);
  try { return withFileLock(file,work); }
  finally { lease.release(); }
}

function checkIntegrity(db) {
  const result = db.prepare('PRAGMA integrity_check').all();
  if (result.length !== 1 || result[0].integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').get())
    throw Error('SQLite 账本完整性核对失败');
}

function schema(db) {
  const names = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row=>row.name));
  for (const name of names) {
    if (!name.startsWith('sqlite_') && name !== 'ledger_meta' && !Object.hasOwn(tables,name))
      throw Error('用量账本包含未识别的表，已停止拆分');
  }
  if (!names.has('ledger_meta') ||
      Object.keys(tables).some(name=>!verificationTables.has(name) && !names.has(name)))
    throw Error('用量账本缺少必需的表');
  const present = [...verificationTables].filter(name=>names.has(name));
  if (present.length > 0 && present.length !== verificationTables.size)
    throw Error('核验表未建立完整，已停止拆分');
  const presentTables = [...Object.entries(tables).filter(([name])=>names.has(name)),['ledger_meta',['name,payload']]];
  for (const [name,[columns]] of presentTables) {
    const actual = db.prepare('PRAGMA table_info('+name+')').all().map(row=>row.name).join(',');
    if (actual !== columns) throw Error('SQLite 账本字段与拆分规则不一致');
  }
  return names;
}

function accountIds(db, names) {
  const queries = ['SELECT account FROM ledger_account'];
  if (names.has('verification_operation')) {
    queries.push('SELECT account FROM verification_operation','SELECT account FROM verification_dedup');
  }
  return db.prepare(queries.join(' UNION ')+' ORDER BY account').all().map(row=>row.account);
}

function records(db, names, account, consume) {
  return Object.fromEntries(Object.entries(tables).map(([table,[columns,order]])=>{
    const hash = createHash('sha256');
    let count = 0;
    if (names.has(table)) {
      const where = account === undefined ? '' : table === 'verification_event'
        ? ' WHERE operation IN (SELECT id FROM verification_operation WHERE account=?)'
        : ' WHERE account=?';
      const query = db.prepare('SELECT '+columns+' FROM '+table+where+' ORDER BY '+order);
      for (const row of query.iterate(...(account === undefined ? [] : [account]))) {
        hash.update(JSON.stringify(row)+'\n');
        consume?.(table,row);
        count++;
      }
    }
    return [table,{count,hash:hash.digest('hex')}];
  }));
}

function verificationSequence(db, names) {
  return names.has('sqlite_sequence')
    ? (db.prepare("SELECT seq FROM sqlite_sequence WHERE name='verification_event'").get()?.seq ?? 0) : 0;
}

function logicalState(db, names, data) {
  const metadata = db.prepare('SELECT name,payload FROM ledger_meta ORDER BY name').all();
  return hashValue({ metadata, data, verificationSequence:verificationSequence(db,names) });
}

function sourceSnapshot(db, previousMarker) {
  const meta = usageSQLiteMetadata(db,'migration');
  const journalMode = meta?.journalMode ?? db.prepare('PRAGMA journal_mode').get().journal_mode;
  if (!isSQLiteUsageMarker(previousMarker) || previousMarker.migrationId !== meta?.id ||
      meta.phase !== 'active' || meta.schemaVersion !== 1 || !['wal','delete'].includes(journalMode))
    throw Error('共享 SQLite 用量账本的切换状态异常');
  checkIntegrity(db);
  const names = schema(db);
  const accounts = accountIds(db,names);
  const data = records(db,names);
  const retiredFloor = usageSQLiteMetadata(db,'retired-event-seq') ?? 0;
  const currentFloor = db.prepare('SELECT COALESCE(MAX(seq),0) AS seq FROM ledger_event').get().seq;
  if (![retiredFloor,currentFloor].every(value=>Number.isSafeInteger(value) && value>=0))
    throw Error('用量流水序号不合法');
  const legacyExtra = db.prepare("SELECT payload FROM ledger_meta WHERE name='legacyExtra'").get();
  return { meta, names, accounts, data, journalMode, legacyExtra, usageFloor:Math.max(retiredFloor,currentFloor),
    verificationFloor:verificationSequence(db,names), state:logicalState(db,names,data) };
}

function leafSnapshot(db, marker, key) {
  const meta = usageSQLiteMetadata(db,'migration');
  if (!isSQLiteUsageMarker(marker) || marker.accountHash !== key || meta?.id !== marker.migrationId || meta.accountHash !== key ||
      meta.phase !== 'active' || meta.schemaVersion !== 1)
    throw Error('账号用量分库的切换标记与数据库不一致');
  checkIntegrity(db);
  const names = schema(db);
  if (accountIds(db,names).some(account=>usageShardKey(account)!==key)) throw Error('账号用量分库含有不匹配的账号');
  const data = records(db,names);
  return {data,state:logicalState(db,names,data)};
}

function copyAccount(source, snapshot, account, file, marker) {
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const target = sqliteLedgerPath(file);
  fs.closeSync(fs.openSync(target,'wx',0o600));
  const db = connectUsageSQLite(target);
  try {
    initialiseUsageSQLite(db);
    initialiseUsageHistoryIndex(db);
    if (snapshot.names.has('verification_operation')) initialiseVerification(db);
    const inserts = new Map();
    const copied = usageSQLiteTransaction(db,true,()=>{
      const results = records(source,snapshot.names,account,(table,row)=>{
        let statement = inserts.get(table);
        if (!statement) {
          const [columns] = tables[table];
          const values = Object.keys(row).map(()=>'?').join(',');
          statement = db.prepare('INSERT INTO '+table+'('+columns+') VALUES ('+values+')');
          inserts.set(table,statement);
        }
        statement.run(...Object.values(row));
      });
      usageSQLiteMetadata(db,'migration',{
        ...snapshot.meta,id:marker.migrationId,accountHash:marker.accountHash,journalMode:snapshot.journalMode,
      });
      if (snapshot.legacyExtra) db.prepare("INSERT INTO ledger_meta(name,payload) VALUES ('legacyExtra',?)")
        .run(snapshot.legacyExtra.payload);
      if (snapshot.usageFloor) usageSQLiteMetadata(db,'retired-event-seq',snapshot.usageFloor);
      if (snapshot.verificationFloor > 0) {
        db.prepare("DELETE FROM sqlite_sequence WHERE name='verification_event'").run();
        db.prepare("INSERT INTO sqlite_sequence(name,seq) VALUES ('verification_event',?)").run(snapshot.verificationFloor);
      }
      return results;
    });
    db.exec('VACUUM');
    setUsageSQLiteJournal(db,snapshot.journalMode);
    const leaf = leafSnapshot(db,marker,marker.accountHash);
    if (!isDeepStrictEqual(leaf.data,copied)) throw Error('用量分库逐表核对未通过');
    atomicJson(file,marker);
    return leaf;
  } finally { db.close(); }
}

function validatePrepared(file, generation) {
  const manifest = readJson(preparedFile(file,generation),null);
  if (manifest?.migrationId !== generation || manifest.version !== 3 || manifest.backend !== 'sqlite-sharded' ||
      !isSQLiteUsageMarker(manifest.previousMarker) || !validHash(manifest.sourceState) ||
      !Array.isArray(manifest.accounts) || manifest.accounts.some(key=>!validHash(key)) ||
      new Set(manifest.accounts).size !== manifest.accounts.length ||
      !manifest.shardStates || Object.keys(manifest.shardStates).length !== manifest.accounts.length ||
      manifest.accounts.some(key=>!validHash(manifest.shardStates[key])))
    throw Error('分库准备记录不完整，请重新准备迁移');
  return manifest;
}

function inspectShards(file, manifest) {
  const totals = emptyTotals(), shardBytes = [];
  let unchanged = Object.keys(manifest.shardStates ?? {}).length===manifest.accounts.length;
  for (const key of manifest.accounts) {
    const leafFile = usageShardFileByKey(file,key,manifest.migrationId);
    const marker = readJson(leafFile,null), sqlite = sqliteLedgerPath(leafFile);
    if (marker?.migrationId !== manifest.migrationId) throw Error('账号分库缺少本次迁移的标记');
    const result = openExisting(sqlite,db=>leafSnapshot(db,marker,key));
    if (manifest.shardStates?.[key] !== result.state) unchanged = false;
    shardBytes.push(fs.statSync(sqlite).size);
    for (const [table,part] of Object.entries(result.data)) totals[table] += part.count;
  }
  return { accounts:manifest.accounts.length, bytes:shardBytes.reduce((sum,size)=>sum+size,0), shardBytes, totals, unchanged };
}

export function prepareUsageLedgerShards(file) {
  return stoppedLedger(file,()=>{
    if (usageShardManifest(file)) throw Error('用量账本已启用账号分库');
    const previousMarker = readJson(file,null);
    const target = sqliteLedgerPath(file);
    return openExisting(target,db=>{
      const snapshot = sourceSnapshot(db,previousMarker);
      const migrationId = randomUUID(), accounts = [], shardStates = {};
      const totals = emptyTotals(), shardBytes = [];
      for (const account of snapshot.accounts) {
        const key = usageShardKey(account);
        if (Object.hasOwn(shardStates,key)) throw Error('用量分库账号标识冲突');
        const leafFile = usageShardFileByKey(file,key,migrationId);
        const marker = { version:2,backend:'sqlite',migrationId,accountHash:key };
        const leaf = copyAccount(db,snapshot,account,leafFile,marker);
        accounts.push(key);
        shardStates[key] = leaf.state;
        shardBytes.push(fs.statSync(sqliteLedgerPath(leafFile)).size);
        for (const [table,part] of Object.entries(leaf.data)) totals[table] += part.count;
      }
      if (Object.entries(snapshot.data).some(([name,part])=>totals[name]!==part.count))
        throw Error('用量分库汇总条数与共享库不同');
      const manifest = {
        version:3,backend:'sqlite-sharded',migrationId,accounts,
        previousMarker,sourceState:snapshot.state,shardStates,
      };
      atomicJson(preparedFile(file,migrationId),manifest);
      return { migrationId,accounts:accounts.length,bytes:shardBytes.reduce((sum,size)=>sum+size,0),
        shardBytes,sharedBytes:fs.statSync(target).size,totals };
    });
  });
}

export function activateUsageLedgerShards(file, migrationId) {
  return stoppedLedger(file,()=>{
    if (usageShardManifest(file)) throw Error('用量账本已启用账号分库');
    const manifest = validatePrepared(file,migrationId);
    if (!isDeepStrictEqual(readJson(file,null),manifest.previousMarker))
      throw Error('共享 SQLite 切换标记已变化，请重新准备拆分');
    const snapshot = openExisting(sqliteLedgerPath(file),db=>sourceSnapshot(db,manifest.previousMarker));
    if (snapshot.state !== manifest.sourceState) throw Error('共享 SQLite 账本自准备后有更新，请重新准备拆分');
    const info = inspectShards(file,manifest);
    if (!info.unchanged) throw Error('待切换分库自准备后已变化，请重新准备拆分');
    atomicJson(file,manifest);
    return { migrationId,...info };
  });
}

export function verifyUsageLedgerShards(file, migrationId) {
  const manifest = migrationId ? validatePrepared(file,migrationId) : usageShardManifest(file);
  if (!manifest) throw Error('未启用账号分库，核对预备分库时请传入迁移编号');
  return { migrationId:manifest.migrationId,...inspectShards(file,manifest) };
}

function projectedAfterCutover(file, migrationId) {
  const prefix = 'verification-core:'+migrationId+':%';
  const history = path.join(path.dirname(file),'verification-history.sqlite');
  if (!fs.existsSync(history)) return false;
  return openExisting(history,db=>['history_cursor','history_operation'].some(table=>
    db.prepare('SELECT 1 FROM sqlite_schema WHERE type=? AND name=?').get('table',table)
      && db.prepare('SELECT 1 FROM '+table+' WHERE source LIKE ? LIMIT 1').get(prefix)));
}

export function rollbackUsageLedgerShards(file) {
  return stoppedLedger(file,()=>{
    const manifest = usageShardManifest(file);
    if (!manifest) throw Error('当前用量账本未启用账号分库');
    const prepared = validatePrepared(file,manifest.migrationId);
    if (!isDeepStrictEqual(manifest.previousMarker,prepared.previousMarker) ||
        !isDeepStrictEqual(manifest.sourceState,prepared.sourceState) ||
        !isDeepStrictEqual(manifest.shardStates,prepared.shardStates) ||
        !isDeepStrictEqual(manifest.accounts,prepared.accounts))
      throw Error('分库切换后有账号或迁移信息变化，需先合并现有分库后才能回退');
    if (!inspectShards(file,prepared).unchanged || projectedAfterCutover(file,manifest.migrationId))
      throw Error('分库切换后已有新数据、清理或核验归档，需先合并现有分库后才能回退');
    const snapshot = openExisting(sqliteLedgerPath(file),db=>sourceSnapshot(db,prepared.previousMarker));
    if (snapshot.state !== prepared.sourceState) throw Error('原共享库已变化，无法恢复原账本');
    atomicJson(file,prepared.previousMarker);
    return { migrationId:manifest.migrationId,accounts:manifest.accounts.length };
  });
}
