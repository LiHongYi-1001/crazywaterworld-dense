import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { atomicJson, cachedFileReader, readJson, withFileLock } from './json-store.mjs';
import { claimDatabaseWriter } from './sqlite-writer-owner.mjs';
import { registerSQLiteWriter } from './sqlite-writers.mjs';
import { closeSQLiteUsageStorage, connectUsageSQLite, initialiseUsageSQLite, isSQLiteUsageMarker,
  setUsageSQLiteJournal, sqliteLedgerPath, usageSQLiteMetadata } from './usage-ledger-sqlite.mjs';
import { initialiseUsageHistoryIndex } from './verification-history.mjs';

const name = 'automation-usage.json';
const generationPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const keyPattern = /^[a-f0-9]{64}$/;
const layouts = new Map();
const markers = new Map();
const writers = new Map();

function canonicalManifest(file) {
  const target = path.resolve(file);
  return path.join(fs.realpathSync(path.dirname(target)), path.basename(target));
}

export function usageShardKey(account) {
  if (typeof account !== 'string' || !account || account.length > 200 ||
      ['__proto__', 'prototype', 'constructor'].includes(account)) throw Error('账号标识不合法');
  return createHash('sha256').update(account, 'utf16le').digest('hex');
}

export function usageShardDirectory(file, migrationId) {
  if (!generationPattern.test(migrationId)) throw Error('用量分库代号无效');
  return path.join(path.dirname(canonicalManifest(file)), 'usage-ledgers', migrationId);
}

export function usageShardFileByKey(file, key, migrationId) {
  if (!keyPattern.test(key)) throw Error('用量分库账号标识无效');
  return path.join(usageShardDirectory(file, migrationId), key, name);
}

export function usageShardManifest(file) {
  const target = path.resolve(file);
  if (path.basename(target) !== name) return null;
  if (!layouts.has(target)) layouts.set(target, cachedFileReader(target, () => {
    const marker = readJson(target, null);
    if (marker?.version !== 3 && marker?.backend !== 'sqlite-sharded') return null;
    if (marker.version !== 3 || marker.backend !== 'sqlite-sharded' ||
        !generationPattern.test(marker.migrationId) || !Array.isArray(marker.accounts) ||
        !marker.shardStates || typeof marker.shardStates !== 'object' || Array.isArray(marker.shardStates) ||
        marker.accounts.some(key => typeof key !== 'string' || !keyPattern.test(key)) ||
        Object.entries(marker.shardStates).some(([key,value])=>!marker.accounts.includes(key) ||
          typeof value !== 'string' || !keyPattern.test(value)) ||
        new Set(marker.accounts).size !== marker.accounts.length) throw Error('用量分库索引损坏，已停止账本操作');
    return marker;
  }));
  return layouts.get(target)();
}

function requireShard(file, key, migrationId) {
  if (!markers.has(file)) markers.set(file, cachedFileReader(file, () => readJson(file, null)));
  const marker = markers.get(file)();
  if (!isSQLiteUsageMarker(marker) || marker.migrationId !== migrationId || marker.accountHash !== key ||
      !fs.statSync(sqliteLedgerPath(file), {throwIfNoEntry:false})?.isFile()) {
    throw Error('用量分库缺失或与索引不一致，已停止账本操作');
  }
  return file;
}

export function listUsageShardFiles(file) {
  const manifest = usageShardManifest(file);
  if (!manifest) return [file];
  return manifest.accounts.map(key => usageShardFileByKey(file, key, manifest.migrationId));
}

export function holdUsageShardWriters(file) {
  const target = canonicalManifest(file);
  if (writers.has(target)) return;
  const guard = claimDatabaseWriter(sqliteLedgerPath(target));
  try {
    if (!usageShardManifest(target)) throw Error('用量分库索引已变化，请重新启动检查');
    writers.set(target, { guard, shards:new Map() });
  } catch (error) {
    guard.release();
    throw error;
  }
}

function initialiseShard(file, key, migrationId) {
  fs.mkdirSync(path.dirname(file), { recursive:true, mode:0o700 });
  const target = sqliteLedgerPath(file);
  if (fs.existsSync(target)) {
    const db = connectUsageSQLite(target, {readOnly:true});
    try {
      const meta = usageSQLiteMetadata(db, 'migration');
      if (meta?.id !== migrationId || meta.accountHash !== key || meta.phase !== 'active' || meta.schemaVersion !== 1 ||
          db.prepare('SELECT 1 FROM ledger_account LIMIT 1').get() ||
          db.prepare("SELECT 1 FROM sqlite_schema WHERE name LIKE 'verification_%' LIMIT 1").get()) {
        throw Error('未登记的用量分库已有数据，需核对后恢复');
      }
    } finally { db.close(); }
    atomicJson(file, {version:2,backend:'sqlite',migrationId,accountHash:key});
    return;
  }
  const stage = target + '.' + randomUUID() + '.tmp';
  try {
    fs.closeSync(fs.openSync(stage, 'wx', 0o600));
    const db = connectUsageSQLite(stage);
    try {
      initialiseUsageSQLite(db);
      initialiseUsageHistoryIndex(db);
      usageSQLiteMetadata(db, 'migration', { id:migrationId, phase:'active', schemaVersion:1, accountHash:key });
      setUsageSQLiteJournal(db,'wal');
    } finally { db.close(); }
    fs.renameSync(stage, target);
    atomicJson(file, {version:2,backend:'sqlite',migrationId,accountHash:key});
  } finally {
    if (fs.existsSync(stage)) fs.unlinkSync(stage);
  }
}

export function resolveUsageShardFile(file, account, {create=false} = {}) {
  const manifest = usageShardManifest(file);
  if (!manifest) return file;
  const key = usageShardKey(account);
  const shard = usageShardFileByKey(file, key, manifest.migrationId);
  if (manifest.accounts.includes(key)) return requireShard(shard, key, manifest.migrationId);
  if (!create) return null;

  holdUsageShardWriters(file);
  return withFileLock(file, () => {
    const current = usageShardManifest(file);
    if (current?.migrationId !== manifest.migrationId) throw Error('用量分库索引已变化，请重新启动检查');
    if (!current.accounts.includes(key)) {
      // An interrupted initialization may leave an unpublished empty shard.
      // No ledger action can reach it before the root index is committed.
      initialiseShard(shard, key, current.migrationId);
      atomicJson(file, {...current,accounts:[...current.accounts,key]});
    }
    return requireShard(shard, key, current.migrationId);
  });
}

export function ensureUsageShardWriter(leafFile) {
  const leaf = path.resolve(leafFile);
  const file = path.resolve(path.dirname(leaf), '../../..', name);
  const manifest = usageShardManifest(file);
  const key = path.basename(path.dirname(leaf));
  if (!manifest?.accounts.includes(key) ||
      usageShardFileByKey(file, key, manifest.migrationId) !== leaf) throw Error('用量分库写入路由不匹配');
  holdUsageShardWriters(file);
  const { shards } = writers.get(file);
  if (!shards.has(leaf)) {
    requireShard(leaf, key, manifest.migrationId);
    const db = connectUsageSQLite(sqliteLedgerPath(leaf), {readOnly:true});
    try {
      const meta = usageSQLiteMetadata(db, 'migration');
      if (meta?.id !== manifest.migrationId || meta.accountHash !== key || meta.phase !== 'active' ||
          meta.schemaVersion !== 1) throw Error('用量分库身份核对失败');
    } finally { db.close(); }
    shards.set(leaf, registerSQLiteWriter(sqliteLedgerPath(leaf), 'usage'));
  }
  return sqliteLedgerPath(leaf);
}

export async function closeUsageShardWriters(file) {
  const target = canonicalManifest(file);
  const active = writers.get(target);
  if (!active) return;
  try {
    const closed = await Promise.allSettled([...active.shards.values()].map(close => close()));
    for (const leaf of listUsageShardFiles(target)) {
      closeSQLiteUsageStorage(leaf);
      markers.delete(leaf);
    }
    const failure = closed.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  } finally {
    active.guard.release();
    writers.delete(target);
  }
}
