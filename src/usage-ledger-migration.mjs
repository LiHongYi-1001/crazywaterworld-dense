import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';
import { closeSQLiteUsageStorage, connectUsageSQLite, initialiseUsageSQLite, isSQLiteUsageMarker, setUsageSQLiteJournal,
  sqliteLedgerPath, sqliteUsageStorage, usageSQLiteMetadata, usageSQLiteTransaction } from './usage-ledger-sqlite.mjs';
import { assertVerificationRollbackReady } from './verification-db.mjs';

const sha256 = input => createHash('sha256').update(input).digest('hex');
const projectionHash = value => sha256(JSON.stringify(value));
const sourceBackup = file => path.resolve(file) + '.pre-sqlite.json';
const rollbackBackup = file => path.resolve(file) + '.rollback.sqlite';

function verifyIntegrity(db) {
  const check = db.prepare('PRAGMA integrity_check').all();
  if (check.length !== 1 || check[0].integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').all().length)
    throw Error('SQLite 账本完整性核对失败');
}

function publishSourceBytes(file, bytes) {
  const staging = file + '.' + randomUUID() + '.tmp';
  try {
    const fd = fs.openSync(staging, 'wx', 0o600);
    try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(staging, file);
  } finally {
    if (fs.existsSync(staging)) fs.unlinkSync(staging);
  }
}

function saveSourceBackup(file, bytes) {
  if (!fs.existsSync(file)) {
    publishSourceBytes(file, bytes);
    return;
  }
  if (sha256(fs.readFileSync(file)) !== sha256(bytes)) throw Error('旧账本备份与切换来源不一致');
}

function migrationFor(db) {
  const meta = usageSQLiteMetadata(db, 'migration');
  if (!meta?.id || !meta.sourceHash || meta.schemaVersion !== 1) throw Error('SQLite 账本缺少可核对的迁移信息');
  return meta;
}

function checkRollbackBackup(file, frozen) {
  const copy = connectUsageSQLite(file, { readOnly:true });
  try {
    verifyIntegrity(copy);
    if (!isDeepStrictEqual(migrationFor(copy), frozen) ||
        projectionHash(sqliteUsageStorage(copy).exportV1()) !== frozen.exportHash) throw Error('SQLite 回滚备份不一致');
  } finally { copy.close(); }
}

function saveRollbackBackup(db, file, frozen) {
  if (fs.existsSync(file)) {
    checkRollbackBackup(file, frozen);
    return;
  }
  const staging = file + '.' + randomUUID() + '.tmp';
  try {
    db.prepare('VACUUM INTO ?').run(staging);
    checkRollbackBackup(staging, frozen);
    fs.renameSync(staging, file);
  } finally {
    if (fs.existsSync(staging)) fs.unlinkSync(staging);
  }
}

export function prepareUsageLedgerSQLite(file, { journalMode = 'wal' } = {}) {
  file = path.resolve(file);
  if (!['wal', 'delete'].includes(journalMode)) throw Error('SQLite 日志模式无效');
  return withFileLock(file, () => {
    const original = fs.readFileSync(file), store = JSON.parse(original);
    const sourceHash = sha256(original), target = sqliteLedgerPath(file);
    if (store.version !== 1) throw Error('准备迁移需要完整的 v1 JSON 账本');
    if (fs.existsSync(target)) {
      const db = connectUsageSQLite(target, { readOnly:true });
      try {
        const existing = migrationFor(db);
        if (existing.phase !== 'prepared' || existing.sourceHash !== sourceHash || existing.journalMode !== journalMode)
          throw Error('已有 SQLite 迁移记录，先核对其阶段和来源');
        verifyIntegrity(db);
        if (!isDeepStrictEqual(sqliteUsageStorage(db).exportV1(), store)) throw Error('已准备库与旧账本不一致');
        return { database:target, migrationId:existing.id, sourceHash };
      } finally { db.close(); }
    }
    const staging = target + '.' + randomUUID() + '.tmp';
    try {
      const db = connectUsageSQLite(staging);
      const id = randomUUID();
      try {
        initialiseUsageSQLite(db);
        const storage = sqliteUsageStorage(db);
        usageSQLiteTransaction(db, true, () => {
          storage.importV1(store);
          usageSQLiteMetadata(db, 'migration', { id, sourceHash, journalMode, schemaVersion:1, phase:'prepared' });
        });
        verifyIntegrity(db);
        if (!isDeepStrictEqual(storage.exportV1(), store)) throw Error('SQLite 反导与旧账本不一致');
      } finally { db.close(); }
      fs.renameSync(staging, target);
      return { database:target, migrationId:id, sourceHash };
    } finally {
      if (fs.existsSync(staging)) fs.unlinkSync(staging);
    }
  });
}

// 显式切换，普通控制台启动只读取既有的账本格式。
export function activateUsageLedgerSQLite(file) {
  file = path.resolve(file);
  return withFileLock(file, () => {
    closeSQLiteUsageStorage(file);
    const target = sqliteLedgerPath(file);
    if (!fs.existsSync(target)) throw Error('请先准备 SQLite 账本');
    const db = connectUsageSQLite(target);
    try {
      const meta = migrationFor(db);
      const bytes = fs.readFileSync(file), source = JSON.parse(bytes);
      const marker = { version:2, backend:'sqlite', migrationId:meta.id };
      const marked = isSQLiteUsageMarker(source) && source.migrationId === meta.id;
      if (meta.phase === 'active' && marked) return { database:target, migrationId:meta.id };
      if (meta.phase !== 'prepared' || (!marked && (source.version !== 1 || sha256(bytes) !== meta.sourceHash)))
        throw Error('旧账本或迁移阶段已变化，需重新核对');
      const backup = sourceBackup(file);
      if (marked) {
        if (!fs.existsSync(backup) || sha256(fs.readFileSync(backup)) !== meta.sourceHash)
          throw Error('缺少切换前的完整账本备份');
        if (!isDeepStrictEqual(sqliteUsageStorage(db).exportV1(), readJson(backup, null)))
          throw Error('准备库与切换前备份不一致');
      } else {
        if (!isDeepStrictEqual(sqliteUsageStorage(db).exportV1(), source)) throw Error('SQLite 与旧账本核对不一致');
        saveSourceBackup(backup, bytes);
      }
      verifyIntegrity(db);
      setUsageSQLiteJournal(db, meta.journalMode);
      if (!marked) atomicJson(file, marker);
      if (!isDeepStrictEqual(readJson(file, null), marker)) throw Error('SQLite 切换标记未确认');
      usageSQLiteTransaction(db, true, () => usageSQLiteMetadata(db, 'migration', { ...meta, phase:'active' }));
      return { database:target, migrationId:meta.id };
    } finally { db.close(); }
  });
}

export function rollbackUsageLedgerSQLite(file) {
  file = path.resolve(file);
  return withFileLock(file, () => {
    closeSQLiteUsageStorage(file);
    const target = sqliteLedgerPath(file);
    if (!fs.existsSync(target)) throw Error('缺少要回滚的 SQLite 账本');
    const db = connectUsageSQLite(target);
    try {
      const meta = migrationFor(db);
      const source = readJson(file, null);
      const marked = isSQLiteUsageMarker(source) && source.migrationId === meta.id;
      if (meta.phase === 'retired' && source?.version === 1) {
        return { backup:meta.restoredSource ? sourceBackup(file) : rollbackBackup(file), alreadyRolledBack:true };
      }
      if (meta.phase === 'prepared' && (marked || source?.version === 1)) {
        const backup = sourceBackup(file);
        if (!marked) {
          const bytes = fs.readFileSync(file);
          if (sha256(bytes) !== meta.sourceHash) throw Error('旧账本已变化，需重新核对');
          saveSourceBackup(backup, bytes);
        }
        const bytes = fs.readFileSync(backup);
        if (sha256(bytes) !== meta.sourceHash) throw Error('切换前的账本备份核对失败');
        if (marked) publishSourceBytes(file, bytes);
        if (sha256(fs.readFileSync(file)) !== meta.sourceHash) throw Error('旧账本恢复后核对失败');
        usageSQLiteTransaction(db, true, () => usageSQLiteMetadata(db, 'migration', { ...meta, phase:'retired', restoredSource:true }));
        return { backup, migrationId:meta.id };
      }
      if (meta.phase !== 'rolling-back' && !(meta.phase === 'active' && marked))
        throw Error('SQLite 账本状态不允许回滚');
      const now = Date.now();
      assertVerificationRollbackReady(db,now);
      for (const name of ['reward-verification.sqlite','challenge-verification.sqlite']) {
        const file = path.join(path.dirname(target),name);
        if (!fs.existsSync(file)) continue;
        const scene = connectUsageSQLite(file,{readOnly:true});
        try { assertVerificationRollbackReady(scene,now); } finally { scene.close(); }
      }
      const { snapshot, frozen } = usageSQLiteTransaction(db, true, () => {
        const snapshot = sqliteUsageStorage(db).exportV1(), exportHash = projectionHash(snapshot);
        if (meta.phase === 'rolling-back' && (meta.exportHash !== exportHash ||
            (!marked && (source?.version !== 1 || projectionHash(source) !== exportHash))))
          throw Error('反导账本与停写时的提交不一致');
        const frozen = { ...meta, phase:'rolling-back', exportHash };
        usageSQLiteMetadata(db, 'migration', frozen);
        return { snapshot, frozen };
      });
      const backup = rollbackBackup(file);
      saveRollbackBackup(db, backup, frozen);
      if (marked) atomicJson(file, snapshot);
      if (!isDeepStrictEqual(readJson(file, null), snapshot)) throw Error('反导账本持久化未确认');
      usageSQLiteTransaction(db, true, () => usageSQLiteMetadata(db, 'migration', { ...frozen, phase:'retired' }));
      return { backup, migrationId:meta.id };
    } finally { db.close(); }
  });
}
