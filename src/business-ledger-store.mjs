import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { isMainThread } from 'node:worker_threads';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';
import { connectUsageSQLite, setUsageSQLiteJournal, usageSQLiteMetadata, usageSQLiteTransaction } from './usage-ledger-sqlite.mjs';
import { registerSQLiteWriter, sqliteWriterRegistered, writeSQLiteSync } from './sqlite-writers.mjs';
import { tenantDirectory, tenantLayout, tenantOwner, tenantSharedDirectory } from './tenant-data.mjs';

export const merchantLedgerName = 'automation-usage.json.merchant.json';
export const businessLedgerDatabase = directory => path.resolve(directory, 'business-ledgers.sqlite');
export const businessLedgerMarker = directory => path.resolve(directory, 'business-ledgers.active');
const standalone = new Set([merchantLedgerName, 'daily-resource-stats.json', 'gift-code-library.json',
  'guild-mutual-history.json', 'guild-mutual-results.json', 'lineup-runtime.json']);
const historyFolders = new Set(['activity-history', 'gear-first-seen', 'selected-player-labels']);
const isHistoryFile = (folder,name) => (folder === 'gear-first-seen' ? /^[a-f0-9]{32}\.json$/ : /^[a-f0-9]{64}\.json$/).test(name);
const isAccountFile = name => /^gift-codes-[^/\\\x00-\x1f]+\.json$/.test(name);
const sessions = new Map();
const scopedWriters = new Map();
const writes = new Set();
const staged = new Map();
const object = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;

export function validBusinessLedgerName(name) {
  if (typeof name !== 'string') return false;
  if (standalone.has(name) || isAccountFile(name) || /^gift-code-manual-[a-f0-9]{64}\.json$/.test(name)) return true;
  const [folder, file, rest] = name.split('/');
  return rest === undefined && historyFolders.has(folder) && isHistoryFile(folder,file ?? '');
}

export function businessLedgerNames(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes:true })) {
    if (validBusinessLedgerName(entry.name)) {
      if (!entry.isFile()) throw Error('业务账本必须是普通文件');
      files.push(entry.name);
    }
    if (!historyFolders.has(entry.name)) continue;
    if (!entry.isDirectory()) throw Error('业务历史目录无效');
    for (const file of fs.readdirSync(path.join(directory, entry.name), { withFileTypes:true })) {
      if (!isHistoryFile(entry.name,file.name)) continue;
      if (!file.isFile()) throw Error('业务历史必须是普通文件');
      files.push(entry.name + '/' + file.name);
    }
  }
  return files.sort();
}

function location(file) {
  const absolute = path.resolve(file), parent = path.dirname(absolute), folder = path.basename(parent);
  const nested = historyFolders.has(folder);
  const name = (nested ? folder + '/' : '') + path.basename(absolute);
  return validBusinessLedgerName(name) ? { directory:nested ? path.dirname(parent) : parent, name } : null;
}

export function scopedBusinessFile(file, { owner, account } = {}) {
  const loc = location(file);
  if (!loc || !tenantLayout(loc.directory)) return file;
  const root = fs.realpathSync(loc.directory);
  if (loc.name === 'gift-code-library.json') return path.join(tenantSharedDirectory(root), loc.name);
  const assigned = account === undefined ? owner : tenantOwner(root,account);
  if (!assigned || owner !== undefined && owner !== assigned) throw Error('业务账本缺少已确认的系统用户归属');
  return path.join(tenantDirectory(root,assigned), loc.name);
}

function partitionFor(directory) {
  const parent = path.dirname(directory), root = path.dirname(parent), key = path.basename(directory);
  if (path.basename(parent) !== 'system-users') return null;
  const layout = tenantLayout(root);
  if (!layout) throw Error('业务分库启用标记缺失');
  if (!/^(?:shared|[a-f0-9]{64})$/.test(key)) throw Error('业务分库路径无效');
  for (const entry of [parent,directory]) {
    const stat = fs.lstatSync(entry,{throwIfNoEntry:false});
    if (stat && !stat.isDirectory()) throw Error('业务分库路径无效');
  }
  const provisioned = key === 'shared' || layout.ownerHashes.includes(key) ? null :
    path.join(tenantSharedDirectory(root),'business-provisioned',key + '.json');
  return { root,key,migrationId:layout.migrationId,provisioned,
    required:provisioned === null || fs.existsSync(provisioned) };
}

function verifyPartition(state, { key, migrationId }) {
  if (state.partition?.key !== key || state.partition?.migrationId !== migrationId || state.phase !== 'active')
    throw Error('业务分库与系统用户归属不一致');
}

export function initialiseBusinessSQLite(db) {
  db.exec(`
    CREATE TABLE ledger_meta (name TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE business_document (name TEXT PRIMARY KEY, payload TEXT NOT NULL CHECK (json_valid(payload)));
    CREATE TABLE merchant_account (seq INTEGER PRIMARY KEY, account TEXT NOT NULL UNIQUE);
    CREATE TABLE merchant_period (
      seq INTEGER PRIMARY KEY, account TEXT NOT NULL REFERENCES merchant_account(account),
      event TEXT NOT NULL, payload TEXT NOT NULL CHECK (json_valid(payload)), UNIQUE(account,event)
    );
  `);
}

function setDocument(db, name, value) {
  db.prepare(`INSERT INTO business_document(name,payload) VALUES (?,?)
    ON CONFLICT(name) DO UPDATE SET payload=excluded.payload WHERE business_document.payload<>excluded.payload`)
    .run(name, JSON.stringify(value));
}

function putMerchantPeriod(db, account, event, journal) {
  db.prepare('INSERT OR IGNORE INTO merchant_account(account) VALUES (?)').run(account);
  db.prepare(`INSERT INTO merchant_period(account,event,payload) VALUES (?,?,?)
    ON CONFLICT(account,event) DO UPDATE SET payload=excluded.payload WHERE merchant_period.payload<>excluded.payload`)
    .run(account, event, JSON.stringify(journal));
}

function assertDocument(name, value) {
  if (name.startsWith('activity-history/') || /^gift-codes-|^gift-code-manual-/.test(name)) {
    if (!Array.isArray(value)) throw Error('业务账本数组格式无效');
  } else if (!object(value)) throw Error('业务账本对象格式无效');
  const group = { 'daily-resource-stats.json':'roles', 'guild-mutual-history.json':'accounts',
    'guild-mutual-results.json':'results', 'lineup-runtime.json':'accounts' }[name];
  if (group && (value.version !== 1 || !object(value[group]))) throw Error('业务账本版本或分组无效');
  if (name === 'gift-code-library.json' && !Array.isArray(value.rows)) throw Error('公开礼包库记录无效');
}

export function importBusinessDocument(db, name, value) {
  if (!validBusinessLedgerName(name)) throw Error('不支持的业务账本路径');
  assertDocument(name, value);
  if (name !== merchantLedgerName) { setDocument(db, name, value); return; }
  if (value.version !== 1 || !object(value.accounts)) throw Error('海商王历史文件格式异常');
  const { accounts, ...header } = value;
  usageSQLiteMetadata(db, 'merchant-header', header);
  for (const [account, periods] of Object.entries(accounts)) {
    if (!object(periods)) throw Error('海商王账号历史格式异常');
    db.prepare('INSERT INTO merchant_account(account) VALUES (?)').run(account);
    for (const [event, journal] of Object.entries(periods)) putMerchantPeriod(db, account, event, journal);
  }
}

export function exportBusinessDocuments(db) {
  const records = Object.fromEntries(db.prepare('SELECT name,payload FROM business_document ORDER BY name').all()
    .map(({name,payload}) => [name, JSON.parse(payload)]));
  const header = usageSQLiteMetadata(db, 'merchant-header');
  if (header) {
    const periods = db.prepare('SELECT event,payload FROM merchant_period WHERE account=? ORDER BY seq');
    const accounts = Object.fromEntries(db.prepare('SELECT account FROM merchant_account ORDER BY seq').all().map(({account}) => [
      account, Object.fromEntries(periods.all(account).map(row => [row.event, JSON.parse(row.payload)])),
    ]));
    records[merchantLedgerName] = { ...header, accounts };
  }
  return records;
}

const transferGroups = { 'lineup-runtime.json':'accounts', 'guild-mutual-history.json':'accounts',
  'guild-mutual-results.json':'results', 'daily-resource-stats.json':'roles' };

// 只读指定角色的历史。系统用户自己的礼包码和其他账号的记录均不进入交接包。
export function transferBusinessAccount(from, to, account, resourceHash, names) {
  const anchor=directory=>path.join(directory,merchantLedgerName);
  const source=route(anchor(from));
  if (source.empty) return;
  const parts=visit(source,false,db=>{
    const docs=[];
    for (const name of new Set(names)) {
      const payload=documentText(db,name);
      if (payload!==null) docs.push({name,value:JSON.parse(payload)});
    }
    for (const [name,group] of Object.entries(transferGroups)) {
      const payload=documentText(db,name);
      if (payload===null) continue;
      const { [group]:rows,...header }=JSON.parse(payload);
      const selected=Object.entries(rows).filter(([key])=>group==='accounts' ? key===account :
        group==='roles' ? key.startsWith(resourceHash+':') : JSON.parse(key)[0]===account);
      if (selected.length) docs.push({name,group,header,selected});
    }
    const merchant=db.prepare('SELECT 1 FROM merchant_account WHERE account=?').get(account)
      ? db.prepare('SELECT event,payload FROM merchant_period WHERE account=? ORDER BY seq').all(account) : null;
    return {account,docs,merchant};
  });
  if (!parts.docs.length && !parts.merchant) return;
  for (const [directory,add] of [[to,true],[from,false]]) {
    const file=anchor(directory), storage=route(file,true);
    if (storage.managed) writeSQLiteSync(storage.source,'business-transfer',{file,parts,add});
    else commitBusinessTransfer(file,parts,add);
  }
}

export function commitBusinessTransfer(file, {account,docs,merchant}, add) {
  const storage=route(file,true);
  const conflict=()=>{throw Error('交接中的业务记录有差异，请核对后重试');};
  visit(storage,true,db=>{
    for (const part of docs) {
      const raw=documentText(db,part.name);
      const current=raw===null ? null : JSON.parse(raw);
      if (!part.group) {
        if (current!==null && !isDeepStrictEqual(current,part.value)) conflict();
        if (add) setDocument(db,part.name,part.value);
        else db.prepare('DELETE FROM business_document WHERE name=?').run(part.name);
        continue;
      }
      const merged=current ?? {...part.header,[part.group]:{}}, rows=merged[part.group];
      for (const [key,value] of part.selected) {
        if (Object.hasOwn(rows,key) && !isDeepStrictEqual(rows[key],value)) conflict();
        if (add) Object.defineProperty(rows,key,{value,enumerable:true,configurable:true,writable:true});
        else delete rows[key];
      }
      setDocument(db,part.name,merged);
    }
    if (!merchant) return;
    if (add) {
      if (!usageSQLiteMetadata(db,'merchant-header')) usageSQLiteMetadata(db,'merchant-header',{version:1});
      db.prepare('INSERT OR IGNORE INTO merchant_account(account) VALUES (?)').run(account);
      for (const {event,payload} of merchant) {
        const old=db.prepare('SELECT payload FROM merchant_period WHERE account=? AND event=?').get(account,event);
        if (old && old.payload!==payload) conflict();
        putMerchantPeriod(db,account,event,JSON.parse(payload));
      }
    } else {
      db.prepare('DELETE FROM merchant_period WHERE account=?').run(account);
      db.prepare('DELETE FROM merchant_account WHERE account=?').run(account);
    }
  });
}

export function checkedBusinessState(db) {
  const state = usageSQLiteMetadata(db, 'business-migration');
  if (state?.version !== 1 || !/^[a-f0-9-]{36}$/.test(state.id ?? '') ||
      !['active','rolling-back','retired'].includes(state.phase)) throw Error('业务账本切换状态无效');
  return state;
}

// Offline staging and the first write by a newly created owner share the
// same publication path. A partially published file is never used as JSON.
export function initialiseScopedBusinessLedger(directory, { key, migrationId, documents = {}, journalMode = 'wal' }) {
  const target = businessLedgerDatabase(directory), marker = businessLedgerMarker(directory);
  const expected = Object.fromEntries(Object.entries(documents));
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  return withFileLock(target, () => {
    const pointer = readJson(marker,null);
    if (fs.existsSync(target)) {
      const db = connectUsageSQLite(target,{readOnly:true});
      try {
        const state = checkedBusinessState(db);
        verifyPartition(state,{key,migrationId});
        if (pointer) {
          if (pointer.version !== 1 || pointer.id !== state.id) throw Error('业务分库启用标记无效');
          return target;
        }
        if (!isDeepStrictEqual(exportBusinessDocuments(db),expected)) throw Error('未启用的业务分库与预期数据不一致');
        atomicJson(marker,{version:1,id:state.id});
        return target;
      } finally { db.close(); }
    }
    if (pointer) throw Error('业务分库缺失');
    const id = randomUUID(), draft = target + '.' + id + '.tmp';
    try {
      const db = connectUsageSQLite(draft);
      try {
        initialiseBusinessSQLite(db);
        usageSQLiteTransaction(db,true,()=>{
          for (const [name,value] of Object.entries(documents)) importBusinessDocument(db,name,value);
          usageSQLiteMetadata(db,'business-sources',[]);
          usageSQLiteMetadata(db,'business-migration',{version:1,id,phase:'active',partition:{key,migrationId}});
        });
        if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
            db.prepare('PRAGMA foreign_key_check').get() ||
            !isDeepStrictEqual(exportBusinessDocuments(db),expected)) throw Error('业务分库写入校验失败');
        setUsageSQLiteJournal(db,journalMode);
      } finally { db.close(); }
      fs.renameSync(draft,target);
      atomicJson(marker,{version:1,id});
      return target;
    } finally {
      if (fs.existsSync(draft)) fs.unlinkSync(draft);
    }
  });
}

export function closeBusinessLedger(directory) {
  const file = businessLedgerDatabase(directory), session = sessions.get(file);
  if (session) { session.db.close(); sessions.delete(file); }
}

export async function closeScopedBusinessLedgers(directory) {
  const root = path.resolve(directory);
  const owned = [...scopedWriters].filter(([, entry]) => entry.root === root);
  for (const [file] of sessions) {
    if (path.dirname(path.dirname(path.dirname(file))) === root &&
        path.basename(path.dirname(path.dirname(file))) === 'system-users') closeBusinessLedger(path.dirname(file));
  }
  await Promise.all(owned.map(async ([file, entry]) => {
    try { await entry.close(); }
    finally { scopedWriters.delete(file); }
  }));
}

function route(file, write = false) {
  const loc = location(file);
  if (!loc) return null;
  if (tenantLayout(loc.directory)) throw Error('业务账本请求缺少系统用户范围');
  const partition = partitionFor(loc.directory), source = businessLedgerDatabase(loc.directory);
  const markerFile = businessLedgerMarker(loc.directory);
  if (partition) {
    const sharedDocument = loc.name === 'gift-code-library.json';
    if (sharedDocument !== (partition.key === 'shared')) throw Error('业务账本分库路径不匹配');
    for (const entry of [source,markerFile]) {
      const stat = fs.lstatSync(entry,{throwIfNoEntry:false});
      if (stat && !stat.isFile()) throw Error('业务分库文件路径无效');
    }
  }
  let marker = readJson(markerFile,null), exists = fs.existsSync(source);
  if (partition) {
    if (!marker && !partition.required && write) {
      initialiseScopedBusinessLedger(loc.directory,partition);
      marker = readJson(markerFile,null);
      exists = fs.existsSync(source);
    }
    if (!marker && !exists && !partition.required && !write) return { empty:true };
    if (marker && exists && write && isMainThread && !sqliteWriterRegistered(source)) {
      const close = registerSQLiteWriter(source,'business');
      scopedWriters.set(source,{root:partition.root,close});
    }
  }
  if (marker === null && !exists && !partition) return null;
  if (!marker || marker.version !== 1 || typeof marker.id !== 'string' || !exists) throw Error('业务账本切换待核对，已暂停相关操作');
  const managed = sqliteWriterRegistered(source);
  let session = sessions.get(source);
  if (!session || session.managed !== managed) {
    session?.db.close();
    session = { db:connectUsageSQLite(source,{ readOnly:managed || !!partition && isMainThread }), managed };
    sessions.set(source,session);
  }
  const { db } = session;
  const state = checkedBusinessState(db);
  if (partition) {
    verifyPartition(state,partition);
    if (write && partition.provisioned && !partition.required) atomicJson(partition.provisioned,{id:partition.migrationId});
  }
  if (state.id !== marker.id || state.phase === 'rolling-back') throw Error('业务账本切换待核对，已暂停相关操作');
  return state.phase === 'active' ? { db, name:loc.name, id:marker.id, source, managed } : null;
}

function visit({ db, name, id }, write, work) {
  if (writes.has(db)) return work(db, name);
  return usageSQLiteTransaction(db, write, () => {
    const state = checkedBusinessState(db);
    if (state.phase !== 'active' || state.id !== id) throw Error('业务账本切换待核对，已暂停相关操作');
    if (write) writes.add(db);
    try { return work(db, name); }
    finally { if (write) writes.delete(db); }
  });
}

const documentText = (db, name) => db.prepare('SELECT payload FROM business_document WHERE name=?').get(name)?.payload ?? null;
const stagedKey = ({ source, name }) => source + '\u0000' + name;

export function commitBusinessDocument(file, value, expected) {
  const storage = route(file,true);
  if (!storage) throw Error('业务 SQLite 写入尚未启用');
  return visit(storage, true, (db, name) => {
    if (expected !== undefined && documentText(db,name) !== expected) {
      throw Object.assign(Error('业务记录已变化，请重新读取'),{code:'USAGE_LEDGER_BUSY'});
    }
    assertDocument(name,value);
    setDocument(db,name,value);
  });
}

export function readLedgerJson(file, fallback) {
  const storage = route(file);
  if (!storage) return readJson(file, fallback);
  if (storage.empty) return fallback;
  const context = staged.get(stagedKey(storage));
  const payload = context ? context.current : visit(storage,false,documentText);
  return payload === null ? fallback : JSON.parse(payload);
}

export function writeLedgerJson(file, value) {
  const storage = route(file,true);
  if (!storage) return atomicJson(file, value);
  const context = staged.get(stagedKey(storage));
  if (context) {
    assertDocument(storage.name,value);
    context.current = JSON.stringify(value);
    return;
  }
  if (storage.managed) return writeSQLiteSync(storage.source,'business-document',{file,value});
  return commitBusinessDocument(file,value);
}

export function withLedgerLock(file, work) {
  const storage = route(file,true);
  if (!storage) return withFileLock(file,work);
  if (!storage.managed) return visit(storage,true,work);
  // These callbacks are synchronous document edits. Compare the original
  // bytes in the write transaction so a stale read can never replace a write.
  const key = stagedKey(storage);
  if (staged.has(key)) return work();
  const expected = visit(storage,false,documentText);
  const context = { current:expected };
  staged.set(key,context);
  try {
    const result = work();
    if (result?.then) throw TypeError('业务账本更新必须同步计算');
    if (context.current !== expected) writeSQLiteSync(storage.source,'business-document',{
      file,expected,value:JSON.parse(context.current),
    });
    return result;
  } finally { staged.delete(key); }
}

export function sqliteMerchantJournal(file) {
  let storage = route(file);
  if (!storage) return null;
  return {
    read(account, event, recent, periodKeys) {
      if (storage.empty) storage = route(file);
      if (storage.empty) return event ? null : [];
      return visit(storage, false, db => {
        if (event) {
          const row = db.prepare('SELECT payload FROM merchant_period WHERE account=? AND event=?').get(account,event);
          return row ? JSON.parse(row.payload) : null;
        }
        if (periodKeys) return db.prepare('SELECT event FROM merchant_period WHERE account=?').all(account).map(row => row.event);
        const rows = recent === undefined
          ? db.prepare('SELECT payload FROM merchant_period WHERE account=? ORDER BY seq').all(account)
          : db.prepare('SELECT payload FROM merchant_period WHERE account=? ORDER BY CAST(event AS INTEGER) DESC, seq DESC LIMIT ?')
            .all(account,recent).reverse();
        return rows.map(row => JSON.parse(row.payload));
      });
    },
    save(account, event, journal) {
      const writable = route(file,true);
      if (!writable) throw Error('海商王 SQLite 写入尚未启用');
      storage = writable;
      if (writable.managed) return writeSQLiteSync(writable.source,'merchant-period',{file,account,event,journal});
      visit(writable, true, db => {
        if (!usageSQLiteMetadata(db, 'merchant-header')) usageSQLiteMetadata(db, 'merchant-header', { version:1 });
        putMerchantPeriod(db, account, event, journal);
      });
    },
  };
}
