import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicJson, cachedFileReader, readJson, withFileLock } from './json-store.mjs';
import { tenantAccountDirectory } from './tenant-data.mjs';
import { usageShardKey } from './usage-ledger-shards.mjs';
import { connectUsageSQLite, setUsageSQLiteJournal, usageSQLiteTransaction } from './usage-ledger-sqlite.mjs';
import { hasVerificationTable, initialiseVerification } from './verification-db.mjs';
import { initialiseVerificationHistory } from './verification-history.mjs';
import { assertDatabaseWritable } from './sqlite-writer-owner.mjs';

const names = Object.freeze({
  rewards:'reward-verification.sqlite',
  challenge:'challenge-verification.sqlite',
  history:'verification-history.sqlite',
});
const hash = /^[a-f0-9]{64}$/;
const indices = new Map();
const indexFile = directory => path.join(directory,'system-users','.verification-index.json');
const targetFiles = directory => Object.fromEntries(Object.entries(names).map(([type,name])=>[type,path.join(directory,name)]));
const pathKeys = directory => [path.basename(directory),path.basename(path.dirname(path.dirname(directory)))];

export function verifyTenantVerificationFile(file,db) {
  const [account,owner] = pathKeys(path.dirname(file)), name = path.basename(file);
  const row = db.prepare('SELECT account,owner,name FROM verification_partition').get();
  if (row?.account!==account || row.owner!==owner || row.name!==name)
    throw Error('核验分库与账号目录不匹配，已停止操作');
}

export function initialiseTenantVerificationIdentity(file,db) {
  db.exec('CREATE TABLE verification_partition (account TEXT NOT NULL, owner TEXT NOT NULL, name TEXT NOT NULL)');
  db.prepare('INSERT INTO verification_partition VALUES (?,?,?)')
    .run(...pathKeys(path.dirname(file)),path.basename(file));
}

function readIndex(file) {
  const value = readJson(file,null);
  if (value?.version!==1 || !value.accounts || Array.isArray(value.accounts) ||
      typeof value.accounts!=='object' || Object.entries(value.accounts).some(([key,owner])=>
        !hash.test(key) || typeof owner!=='string' || !hash.test(owner)))
    throw Error('系统用户核验分库索引损坏，已停止该操作');
  return value;
}

function ready(db,tables) {
  if (!db) return false;
  const actual = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all().map(row=>row.name));
  if (!actual.size) return false;
  if (!tables.every(table=>actual.has(table))) throw Error('核验源库表不完整，未切换分库');
  return true;
}

function indexed(file) {
  if (!indices.has(file)) indices.set(file,cachedFileReader(file,()=>readIndex(file)));
  return indices.get(file)();
}

function fileExists(file) {
  const info = fs.lstatSync(file,{throwIfNoEntry:false});
  if (info && !info.isFile()) throw Error('核验 SQLite 路径不是普通文件');
  return Boolean(info);
}

function openSource(file) {
  if (!fileExists(file)) return null;
  const db = connectUsageSQLite(file,{readOnly:true});
  try {
    if (db.prepare('PRAGMA quick_check').get()?.quick_check!=='ok' || db.prepare('PRAGMA foreign_key_check').get())
      throw Error('核验源库完整性检查失败');
    return db;
  } catch (error) { db.close(); throw error; }
}

function populate(file,type,write) {
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const temporary = file+'.'+randomUUID()+'.tmp';
  try {
    fs.closeSync(fs.openSync(temporary,'wx',0o600));
    const db = connectUsageSQLite(temporary);
    let count=0;
    try {
      (type==='history' ? initialiseVerificationHistory : initialiseVerification)(db);
      initialiseTenantVerificationIdentity(file,db);
      if (write) count=usageSQLiteTransaction(db,true,()=>write(db));
      if (db.prepare('PRAGMA quick_check').get()?.quick_check!=='ok' || db.prepare('PRAGMA foreign_key_check').get())
        throw Error('核验目标库完整性检查失败');
      setUsageSQLiteJournal(db,'wal');
    } finally { db.close(); }
    if (fileExists(file)) throw Error('核验分库目标已存在，未覆盖');
    fs.renameSync(temporary,file);
    return count;
  } finally { fs.rmSync(temporary,{force:true}); }
}

function checkedFiles(files) {
  if (!Object.values(files).every(fileExists)) throw Error('已登记的核验分库缺失，需恢复后再执行');
  return files;
}

// 城战、奖励等凭据随整份 SQLite 分库移交，包括 WAL 和历史游标。调用方先收回该账号的读写连接。
export function transferTenantVerification(directory, source, target, account) {
  const from=tenantAccountDirectory(directory,source,account), to=tenantAccountDirectory(directory,target,account);
  const [key,oldOwner]=pathKeys(from), [,newOwner]=pathKeys(to), file=indexFile(directory);
  return withFileLock(file,()=>{
    const index=readIndex(file), saved=index.accounts[key];
    if (!saved) {
      if (fs.existsSync(from) || fs.existsSync(to)) throw Error('存在未登记的角色核验目录，请先核对');
      return;
    }
    if (saved!==oldOwner && saved!==newOwner) throw Error('核验分库已登记到其他用户');
    if (fs.existsSync(from)) {
      if (saved!==oldOwner || fs.existsSync(to)) throw Error('接收方已有同一角色的核验目录');
      const sources=checkedFiles(targetFiles(from));
      for (const sourceFile of Object.values(sources)) {
        assertDatabaseWritable(sourceFile);
        const db=connectUsageSQLite(sourceFile,{readOnly:true});
        try { verifyTenantVerificationFile(sourceFile,db); } finally { db.close(); }
      }
      fs.mkdirSync(path.dirname(to),{recursive:true,mode:0o700});
      fs.renameSync(from,to);
    }
    for (const targetFile of Object.values(checkedFiles(targetFiles(to)))) {
      const db=connectUsageSQLite(targetFile);
      try {
        const name=path.basename(targetFile);
        db.prepare('UPDATE verification_partition SET owner=? WHERE owner=? AND account=? AND name=?')
          .run(newOwner,oldOwner,key,name);
        verifyTenantVerificationFile(targetFile,db);
      } finally { db.close(); }
    }
    if (saved!==newOwner) atomicJson(file,{...index,accounts:{...index.accounts,[key]:newOwner}});
  });
}

export function resolveTenantVerification(directory,owner,account,{create=false}={}) {
  const location = tenantAccountDirectory(directory,owner,account), [key,ownerKey] = pathKeys(location);
  const targets = targetFiles(location), file = indexFile(directory);
  const lookup = data => {
    const saved = data.accounts[key];
    if (saved && saved!==ownerKey) throw Error('核验档案尚未迁到游戏账号当前归属');
    return saved ? checkedFiles(targets) : null;
  };
  const known = lookup(indexed(file));
  if (known || !create) return known;
  return withFileLock(file,()=>{
    const current = readIndex(file), existing = lookup(current);
    if (existing) return existing;
    for (const [type,target] of Object.entries(targets)) {
      if (!fileExists(target)) {
        populate(target,type);
        continue;
      }
      const db = openSource(target);
      try {
        verifyTenantVerificationFile(target,db);
        const tables = type==='history' ? ['history_operation','history_event','history_cursor']
          : ['verification_operation','verification_event','verification_dedup'];
        if (tables.some(table=>db.prepare('SELECT 1 FROM '+table+' LIMIT 1').get()))
          throw Error('未登记的核验分库已保存数据，需先核对');
      } finally { db.close(); }
    }
    atomicJson(file,{...current,accounts:{...current.accounts,[key]:ownerKey}});
    return targets;
  });
}

function insertRows(db,table,columns,rows) {
  const insert = db.prepare('INSERT INTO '+table+'('+columns+') VALUES ('+columns.split(',').map(()=>'?').join(',')+')');
  let count=0;
  for (const row of rows) { insert.run(...Object.values(row)); count++; }
  return count;
}

const select = (db,table,columns,where,args) => db.prepare('SELECT '+columns+' FROM '+table+' WHERE '+where).iterate(...args);
const operationColumns = 'id,account,world,player,kind,scope,status,created_at,updated_at,closed_at,guard_key,guard_until,payload';
const eventColumns = 'seq,operation,phase,at,evidence';
const dedupColumns = 'account,world,player,kind,guard_key,until_at';
const historyColumns = 'source,operation,account,scope,updated_at,closed_at';
const historyEventColumns = 'source,operation,seq,payload';
const historyEventOwners = 'EXISTS (SELECT 1 FROM history_operation o WHERE o.source=history_event.source AND o.operation=history_event.operation AND o.account=?)';

function copyVerification(from,to,account,floor) {
  let records=0;
  if (from && hasVerificationTable(from)) {
    records += insertRows(to,'verification_operation',operationColumns,select(from,'verification_operation',operationColumns,'account=?',[account]));
    records += insertRows(to,'verification_event',eventColumns,select(from,'verification_event',eventColumns,
      'operation IN (SELECT id FROM verification_operation WHERE account=?)',[account]));
    records += insertRows(to,'verification_dedup',dedupColumns,select(from,'verification_dedup',dedupColumns,'account=?',[account]));
    floor=Math.max(floor,from.prepare("SELECT seq FROM sqlite_sequence WHERE name='verification_event'").get()?.seq??0);
  }
  if (floor>0) {
    to.prepare("DELETE FROM sqlite_sequence WHERE name='verification_event'").run();
    to.prepare("INSERT INTO sqlite_sequence(name,seq) VALUES ('verification_event',?)").run(floor);
  }
  return records;
}

function copyHistory(from,to,account,cursors) {
  if (!from) return 0;
  const operations = insertRows(to,'history_operation',historyColumns,select(from,'history_operation',historyColumns,'account=?',[account]));
  const events = insertRows(to,'history_event',historyEventColumns,select(from,'history_event',historyEventColumns,historyEventOwners,[account]));
  const includeSource = new Set(to.prepare('SELECT DISTINCT source FROM history_operation').all().map(row=>row.source));
  const written = Object.fromEntries(Object.entries(cursors).filter(([source])=>includeSource.has(source) ||
    source==='usage' || source==='verification-rewards' || source==='verification-challenge' ||
    source==='verification-core' || source.startsWith('verification-core:') && source.endsWith(':'+usageShardKey(account))));
  insertRows(to,'history_cursor','source,seq',Object.entries(written).map(([source,seq])=>({source,seq})));
  return operations+events;
}

export function stageTenantVerification(sourceDirectory,stageDirectory,{ownerOf}) {
  const sources={}, identifiers=new Set(), created={};
  const counts={accounts:0,rewards:0,challenge:0,history:0};
  try {
    for (const [type,file] of Object.entries(targetFiles(sourceDirectory))) sources[type]=openSource(file);
    for (const db of [sources.rewards,sources.challenge]) {
      if (ready(db,['verification_operation','verification_event','verification_dedup'])) {
        for (const {account} of db.prepare('SELECT account FROM verification_operation UNION SELECT account FROM verification_dedup').iterate())
          identifiers.add(account);
      }
    }
    const history = sources.history;
    const historyReady = ready(history,['history_operation','history_event','history_cursor']);
    if (history && !historyReady) { history.close(); sources.history=null; }
    if (historyReady) {
      for (const {account} of history.prepare('SELECT DISTINCT account FROM history_operation').iterate()) identifiers.add(account);
    }
    const cursors = historyReady ? Object.fromEntries(history.prepare('SELECT source,seq FROM history_cursor').all().map(row=>[row.source,row.seq])) : {};
    const accounts = [...identifiers].map(account=>({account,owner:ownerOf(account)}));
    const unresolved = accounts.filter(record=>!record.owner).length;
    if (unresolved) throw Error('存在 '+unresolved+' 个无法确认归属的核验账号，已暂停迁移');
    for (const {account,owner} of accounts) {
      const directory=tenantAccountDirectory(stageDirectory,owner,account);
      const [key,ownerKey]=pathKeys(directory);
      const targets=targetFiles(directory);
      counts.rewards += populate(targets.rewards,'rewards',db=>copyVerification(sources.rewards,db,account,cursors['verification-rewards']??0));
      counts.challenge += populate(targets.challenge,'challenge',db=>copyVerification(sources.challenge,db,account,cursors['verification-challenge']??0));
      counts.history += populate(targets.history,'history',db=>copyHistory(sources.history,db,account,cursors));
      counts.accounts++;
      created[key]=ownerKey;
    }
    atomicJson(indexFile(stageDirectory),{version:1,accounts:created});
    return counts;
  } finally {
    for (const db of new Set(Object.values(sources))) db?.close();
  }
}
