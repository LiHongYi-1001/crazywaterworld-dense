import fs from 'node:fs';
import path from 'node:path';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';
import { connectUsageSQLite, usageSQLiteMetadata, usageSQLiteTransaction } from './usage-ledger-sqlite.mjs';
import { sqliteWriterRegistered, writeSQLiteSync } from './sqlite-writers.mjs';

export const merchantLedgerName = 'automation-usage.json.merchant.json';
export const businessLedgerDatabase = directory => path.resolve(directory, 'business-ledgers.sqlite');
export const businessLedgerMarker = directory => path.resolve(directory, 'business-ledgers.active');
const standalone = new Set([merchantLedgerName, 'daily-resource-stats.json', 'gift-code-library.json',
  'guild-mutual-history.json', 'guild-mutual-results.json', 'lineup-runtime.json']);
const historyFolders = new Set(['activity-history', 'gear-first-seen', 'selected-player-labels']);
const isHistoryFile = (folder,name) => (folder === 'gear-first-seen' ? /^[a-f0-9]{32}\.json$/ : /^[a-f0-9]{64}\.json$/).test(name);
const isAccountFile = name => /^gift-codes-[^/\\\x00-\x1f]+\.json$/.test(name);
const sessions = new Map();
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

export function checkedBusinessState(db) {
  const state = usageSQLiteMetadata(db, 'business-migration');
  if (state?.version !== 1 || !/^[a-f0-9-]{36}$/.test(state.id ?? '') ||
      !['active','rolling-back','retired'].includes(state.phase)) throw Error('业务账本切换状态无效');
  return state;
}

export function closeBusinessLedger(directory) {
  const file = businessLedgerDatabase(directory), session = sessions.get(file);
  if (session) { session.db.close(); sessions.delete(file); }
}

function route(file) {
  const loc = location(file);
  if (!loc) return null;
  const marker = readJson(businessLedgerMarker(loc.directory), null), source = businessLedgerDatabase(loc.directory);
  const exists = fs.existsSync(source);
  if (marker === null && !exists) return null;
  if (!marker || marker.version !== 1 || typeof marker.id !== 'string' || !exists) throw Error('业务账本切换待核对，已暂停相关操作');
  const managed = sqliteWriterRegistered(source);
  let session = sessions.get(source);
  if (!session || session.managed !== managed) {
    session?.db.close();
    session = { db:connectUsageSQLite(source,{ readOnly:managed }), managed };
    sessions.set(source,session);
  }
  const { db } = session;
  const state = checkedBusinessState(db);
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
  const storage = route(file);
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
  const context = staged.get(stagedKey(storage));
  const payload = context ? context.current : visit(storage,false,documentText);
  return payload === null ? fallback : JSON.parse(payload);
}

export function writeLedgerJson(file, value) {
  const storage = route(file);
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
  const storage = route(file);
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
  const storage = route(file);
  if (!storage) return null;
  return {
    read(account, event, recent) {
      return visit(storage, false, db => {
        if (event) {
          const row = db.prepare('SELECT payload FROM merchant_period WHERE account=? AND event=?').get(account,event);
          return row ? JSON.parse(row.payload) : null;
        }
        const rows = recent === undefined
          ? db.prepare('SELECT payload FROM merchant_period WHERE account=? ORDER BY seq').all(account)
          : db.prepare('SELECT payload FROM merchant_period WHERE account=? ORDER BY CAST(event AS INTEGER) DESC, seq DESC LIMIT ?')
            .all(account,recent).reverse();
        return rows.map(row => JSON.parse(row.payload));
      });
    },
    save(account, event, journal) {
      if (storage.managed) return writeSQLiteSync(storage.source,'merchant-period',{file,account,event,journal});
      visit(storage, true, db => {
        if (!usageSQLiteMetadata(db, 'merchant-header')) usageSQLiteMetadata(db, 'merchant-header', { version:1 });
        putMerchantPeriod(db, account, event, journal);
      });
    },
  };
}
