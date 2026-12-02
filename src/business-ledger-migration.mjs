import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';
import { tenantLayout } from './tenant-data.mjs';
import { connectUsageSQLite, setUsageSQLiteJournal, usageSQLiteMetadata, usageSQLiteTransaction } from './usage-ledger-sqlite.mjs';
import { businessLedgerDatabase, businessLedgerMarker, businessLedgerNames, checkedBusinessState, closeBusinessLedger,
  exportBusinessDocuments, importBusinessDocument, initialiseBusinessSQLite, validBusinessLedgerName } from './business-ledger-store.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const snapshotHash = records => hash(JSON.stringify(Object.entries(records).sort(([left],[right]) => left.localeCompare(right))));
const exists = file => fs.lstatSync(file, { throwIfNoEntry:false });

function assertSharedBusinessLayout(directory) {
  if (tenantLayout(directory)) throw Error('业务账本已按系统用户拆分，请使用系统用户存储核验工具');
}

function ledgerFile(directory, name) {
  if (!validBusinessLedgerName(name)) throw Error('业务账本清单路径异常');
  const file = path.join(directory, name), parent = path.dirname(file);
  const ancestor = exists(parent), item = exists(file);
  if ((ancestor && (!ancestor.isDirectory() || fs.realpathSync(parent) !== parent)) ||
      (item && (!item.isFile() || fs.realpathSync(file) !== file))) throw Error('业务账本路径必须在指定目录内');
  return file;
}

function snapshotSources(directory) {
  const sources = [], documents = {};
  for (const name of businessLedgerNames(directory)) {
    const bytes = fs.readFileSync(ledgerFile(directory,name));
    sources.push({ name, hash:hash(bytes), bytes:bytes.length });
    documents[name] = JSON.parse(bytes.toString('utf8'));
  }
  return { sources, documents };
}

function verify(db) {
  const check = db.prepare('PRAGMA integrity_check').all();
  if (check.length !== 1 || check[0].integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').all().length)
    throw Error('业务 SQLite 账本完整性校验失败');
}

function checkedSources(db) {
  const sources = usageSQLiteMetadata(db, 'business-sources');
  if (!Array.isArray(sources) || new Set(sources.map(row=>row?.name)).size !== sources.length || sources.some(row =>
    !validBusinessLedgerName(row?.name) || !/^[a-f0-9]{64}$/.test(row.hash) || !Number.isSafeInteger(row.bytes) || row.bytes < 1)) {
    throw Error('业务账本原件清单异常');
  }
  return sources;
}

function openPublished(directory, { readOnly = false } = {}) {
  const file = businessLedgerDatabase(directory), pointer = readJson(businessLedgerMarker(directory), null);
  if (!pointer || pointer.version !== 1 || !exists(file)) throw Error('找不到已切换的业务账本');
  const db = connectUsageSQLite(file, { readOnly });
  try {
    const state = checkedBusinessState(db);
    if (state.id !== pointer.id) throw Error('业务账本切换标记与数据库不一致');
    return { db, state };
  } catch (error) { db.close(); throw error; }
}

// 在停写目录上调用。校验完整的临时库通过后才发布启用标记。
export function migrateBusinessLedgers(directory, { journalMode = 'wal' } = {}) {
  directory = fs.realpathSync(directory);
  assertSharedBusinessLayout(directory);
  const target = businessLedgerDatabase(directory), marker = businessLedgerMarker(directory);
  return withFileLock(target, () => {
    closeBusinessLedger(directory);
    const pointer = readJson(marker, null);
    if (pointer) {
      const { db, state } = openPublished(directory, { readOnly:true });
      try {
        if (state.phase !== 'active') throw Error('已有已回滚或待回滚的业务账本');
        verify(db);
        return { files:checkedSources(db).length, journalMode:db.prepare('PRAGMA journal_mode').get().journal_mode, existing:true };
      } finally { db.close(); }
    }
    const snapshot = snapshotSources(directory);
    if (exists(target)) {
      // 上次已落库、尚未发布标记时，继续核对停机原件再完成切换。
      const db = connectUsageSQLite(target, { readOnly:true });
      try {
        const state = checkedBusinessState(db);
        if (state.phase !== 'active' || !isDeepStrictEqual(checkedSources(db), snapshot.sources) ||
          !isDeepStrictEqual(exportBusinessDocuments(db), snapshot.documents)) throw Error('未启用的数据库与原件不一致');
        verify(db);
        const actualMode = db.prepare('PRAGMA journal_mode').get().journal_mode;
        if (actualMode !== journalMode) throw Error('待启用数据库的日志模式不一致');
        atomicJson(marker, { version:1, id:state.id });
        return { files:snapshot.sources.length, journalMode:actualMode, resumed:true };
      } finally { db.close(); }
    }
    const staging = target + '.' + randomUUID() + '.tmp', id = randomUUID();
    try {
      const db = connectUsageSQLite(staging);
      try {
        initialiseBusinessSQLite(db);
        usageSQLiteTransaction(db, true, () => {
          for (const [name,value] of Object.entries(snapshot.documents)) importBusinessDocument(db,name,value);
          usageSQLiteMetadata(db,'business-sources',snapshot.sources);
          usageSQLiteMetadata(db,'business-migration',{ version:1, id, phase:'active' });
        });
        verify(db);
        if (!isDeepStrictEqual(exportBusinessDocuments(db),snapshot.documents)) throw Error('业务账本反导与原件不一致');
        setUsageSQLiteJournal(db,journalMode);
      } finally { db.close(); }
      if (!isDeepStrictEqual(snapshotSources(directory).sources,snapshot.sources)) throw Error('导入期间原账本发生变化');
      fs.renameSync(staging,target);
      atomicJson(marker,{ version:1, id });
      return { files:snapshot.sources.length, journalMode };
    } finally { if (exists(staging)) fs.unlinkSync(staging); }
  });
}

export function archiveBusinessLedgers(directory, backupDirectory) {
  directory = fs.realpathSync(directory);
  assertSharedBusinessLayout(directory);
  backupDirectory = path.resolve(backupDirectory);
  if (!path.relative(directory,backupDirectory).startsWith('..' + path.sep)) throw Error('备份必须放在正式数据目录外');
  fs.mkdirSync(backupDirectory,{recursive:true});
  backupDirectory = fs.realpathSync(backupDirectory);
  if (!path.relative(directory,backupDirectory).startsWith('..' + path.sep)) throw Error('备份实际位置与数据目录重叠');
  return withFileLock(businessLedgerDatabase(directory), () => {
    const {db,state} = openPublished(directory,{readOnly:true});
    try {
      if (state.phase !== 'active') throw Error('只有已启用业务账本可以归档原件');
      const plan = checkedSources(db).map(source => {
        const from = ledgerFile(directory,source.name), to = ledgerFile(backupDirectory,source.name);
        const pending = !!exists(from);
        if (pending === !!exists(to) || hash(fs.readFileSync(pending ? from : to)) !== source.hash)
          throw Error('旧账本原件与归档清单不一致');
        return { ...source, from, to, pending };
      });
      for (const source of plan.filter(row=>row.pending)) {
        fs.mkdirSync(path.dirname(source.to),{recursive:true});
        ledgerFile(backupDirectory,source.name);
        if (exists(source.to) || hash(fs.readFileSync(source.from)) !== source.hash) throw Error('归档前账本路径或原件发生变化');
        fs.renameSync(source.from,source.to);
      }
      if (plan.some(row=>exists(row.from)||hash(fs.readFileSync(row.to))!==row.hash)) throw Error('旧账本归档校验失败');
      return { files:plan.length, bytes:plan.reduce((sum,row)=>sum+row.bytes,0) };
    } finally { db.close(); }
  });
}

function checkJSONDestinations(directory, documents, sources) {
  const original = new Map(sources.map(row => [row.name,row.hash]));
  for (const name of businessLedgerNames(directory)) {
    const bytes = fs.readFileSync(ledgerFile(directory,name));
    if (!Object.hasOwn(documents,name) || (hash(bytes) !== original.get(name) &&
        !isDeepStrictEqual(JSON.parse(bytes.toString('utf8')),documents[name]))) {
      throw Error('现有 JSON 出现独立写入，已保留两个版本');
    }
  }
}

// 回滚从最后提交版本导出，已经归档的停机原件继续保留。
export function rollbackBusinessLedgers(directory) {
  directory = fs.realpathSync(directory);
  assertSharedBusinessLayout(directory);
  return withFileLock(businessLedgerDatabase(directory), () => {
    closeBusinessLedger(directory);
    const {db,state} = openPublished(directory);
    try {
      if (state.phase === 'retired') return { alreadyRolledBack:true };
      const documents = usageSQLiteTransaction(db,true,() => {
        verify(db);
        const records = exportBusinessDocuments(db), exportHash = snapshotHash(records);
        if (state.phase === 'rolling-back' && state.exportHash !== exportHash) throw Error('业务账本反导内容已变化');
        checkJSONDestinations(directory,records,checkedSources(db));
        usageSQLiteMetadata(db,'business-migration',{ ...state, phase:'rolling-back', exportHash });
        return records;
      });
      for (const [name,value] of Object.entries(documents)) atomicJson(ledgerFile(directory,name),value);
      if (!isDeepStrictEqual(snapshotSources(directory).documents,documents)) throw Error('回滚后 JSON 读回校验失败');
      usageSQLiteTransaction(db,true,() => usageSQLiteMetadata(db,'business-migration',{ ...state, phase:'retired' }));
      return { files:Object.keys(documents).length };
    } finally { db.close(); }
  });
}

export function readBusinessLedgerSnapshot(directory) {
  directory = fs.realpathSync(directory);
  assertSharedBusinessLayout(directory);
  const {db} = openPublished(directory,{readOnly:true});
  try {
    return usageSQLiteTransaction(db,false,() => {
      verify(db);
      return { phase:checkedBusinessState(db).phase, documents:exportBusinessDocuments(db), sources:checkedSources(db),
        journalMode:db.prepare('PRAGMA journal_mode').get().journal_mode };
    });
  } finally { db.close(); }
}
