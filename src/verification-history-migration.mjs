import fs from 'node:fs';
import path from 'node:path';
import { claimDatabaseWriter } from './sqlite-writer-owner.mjs';
import { connectUsageSQLite, isSQLiteUsageMarker, sqliteLedgerPath, usageSQLiteMetadata, usageSQLiteTransaction } from './usage-ledger-sqlite.mjs';
import { usageShardFileByKey, usageShardKey, usageShardManifest } from './usage-ledger-shards.mjs';
import { readJson } from './json-store.mjs';
import { historyCutoff } from './verification-db.mjs';
import { initialiseVerificationHistory } from './verification-history.mjs';
import { claimTenantStorage,tenantAccounts,tenantLayout } from './tenant-data.mjs';
import { initialiseTenantVerificationIdentity,resolveTenantVerification,verifyTenantVerificationFile } from './tenant-verification.mjs';

export function copyVerificationHistory(usage, history, target, now = Date.now()) {
  const cutoff = historyCutoff(now);
  const byOperation = history.prepare('SELECT seq,payload FROM history_event WHERE source=? AND operation=? ORDER BY seq');
  const sources = new Map();
  const sourceFor = account => {
    const db = typeof usage === 'function' ? usage(account) : usage;
    if (!db) return null;
    if (!sources.has(db)) sources.set(db, {
      event:db.prepare('SELECT 1 FROM ledger_event WHERE seq=? AND account=? AND operation=?'),
      pending:db.prepare('SELECT 1 FROM ledger_pending WHERE account=? AND name=?'),
      key:db.prepare('SELECT payload FROM ledger_key WHERE account=? AND name=?'),
    });
    return sources.get(db);
  };
  const knownClosedPirate = (source, row, events) => {
    if (!source || row.updated_at > cutoff || row.closed_at > cutoff || source.pending.get(row.account,row.operation)) return false;
    const event = JSON.parse(events.at(-1)?.payload ?? 'null');
    if (event?.kind !== 'pirateFirst' || typeof event.uniqueKey !== 'string') return false;
    const record = JSON.parse(source.key.get(row.account,event.uniqueKey)?.payload ?? 'null');
    const d = record?.details;
    return record?.id === row.operation && record.confirmed === true && d?.kind === 'pirateFirst' &&
      d.active !== true && ['won','lost'].includes(d.outcome) && Number.isSafeInteger(d.battleAt) &&
      d.battleAt > 0 && d.battleAt * 1000 <= cutoff;
  };
  const stats = {projectedEvents:0,duplicateUsageEvents:0,expiredPirateOperations:0,expiredPirateEvents:0,legacyUsageEvents:0};
  initialiseVerificationHistory(target);
  usageSQLiteTransaction(target,true,() => {
    const insertOperation = target.prepare('INSERT INTO history_operation VALUES (?,?,?,?,?,?)');
    const insertEvent = target.prepare('INSERT INTO history_event VALUES (?,?,?,?)');
    const insertCursor = target.prepare('INSERT INTO history_cursor VALUES (?,?)');
    for (const row of history.prepare('SELECT source,operation,account,scope,updated_at,closed_at FROM history_operation').iterate()) {
      const events = byOperation.all(row.source,row.operation);
      if (row.source === 'usage') {
        const source = sourceFor(row.account);
        const duplicate = events.every(event=>source?.event.get(event.seq,row.account,row.operation));
        if (duplicate) { stats.duplicateUsageEvents += events.length; continue; }
        if (knownClosedPirate(source,row,events)) {
          stats.expiredPirateOperations++; stats.expiredPirateEvents += events.length; continue;
        }
        stats.legacyUsageEvents += events.length;
      } else stats.projectedEvents += events.length;
      insertOperation.run(row.source,row.operation,row.account,row.scope,row.updated_at,row.closed_at);
      for (const event of events) insertEvent.run(row.source,row.operation,event.seq,event.payload);
    }
    for (const {source,seq} of history.prepare("SELECT source,seq FROM history_cursor WHERE source<>'usage'").iterate())
      insertCursor.run(source,seq);
    if (target.prepare('PRAGMA foreign_key_check').get()) throw Error('重建库有无法关联的核验事件');
  });
  if (target.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw Error('重建库一致性检查失败');
  return stats;
}

function replaceHistory(dir,historyFile,sourceFor,scoped) {
  const historyLock = claimDatabaseWriter(historyFile);
  try {
    const backup = fs.mkdtempSync(path.join(dir,'verification-history-before-rebuild-'));
    const candidate = path.join(backup,'rebuilt.sqlite');
    const history = connectUsageSQLite(historyFile,{readOnly:true});
    let stats;
    try {
      if (scoped) verifyTenantVerificationFile(historyFile,history);
      const rebuilt = connectUsageSQLite(candidate);
      try {
        stats = copyVerificationHistory(sourceFor,history,rebuilt);
        if (scoped) initialiseTenantVerificationIdentity(historyFile,rebuilt);
      } finally { rebuilt.close(); }
    } finally { history.close(); }

    const moved = [];
    const previousBytes = fs.statSync(historyFile).size, bytes = fs.statSync(candidate).size;
    try {
      for (const suffix of ['','-wal','-shm']) {
        const from = historyFile + suffix;
        if (!fs.existsSync(from)) continue;
        const to = path.join(backup,path.basename(from));
        fs.renameSync(from,to);
        moved.push([from,to]);
      }
      fs.renameSync(candidate,historyFile);
    } catch (error) {
      for (const [from,to] of moved.reverse()) fs.renameSync(to,from);
      throw error;
    }
    return {...stats,previousBytes,bytes,backup};
  } finally { historyLock.release(); }
}

export function rebuildVerificationHistory(directory) {
  const dir = fs.realpathSync(directory);
  const marker = path.join(dir,'automation-usage.json');
  const usageFile = sqliteLedgerPath(marker), historyFile = path.join(dir,'verification-history.sqlite');
  const localFile = file => fs.statSync(file,{throwIfNoEntry:false})?.isFile() &&
    path.dirname(fs.realpathSync(file))===path.dirname(file);
  const tenant = tenantLayout(dir);
  const tenantLock = tenant && claimTenantStorage(dir);
  let usageLock;
  const sources = new Map();
  try {
    usageLock = claimDatabaseWriter(usageFile);
    const layout = usageShardManifest(marker), legacy = isSQLiteUsageMarker(readJson(marker,null));
    if (!tenant && (!localFile(historyFile) || !layout && !legacy) || legacy && !localFile(usageFile))
      throw Error('未找到同一数据目录内的 SQLite 用量账本和历史库');
    if (layout) {
      for (const key of layout.accounts) {
        const leaf = usageShardFileByKey(marker,key,layout.migrationId), sqlite = sqliteLedgerPath(leaf);
        const index = localFile(leaf) && readJson(leaf,null);
        if (!isSQLiteUsageMarker(index) || index.migrationId!==layout.migrationId ||
            index.accountHash!==key || !localFile(sqlite)) throw Error('用量分库缺失或与索引不一致，未重建历史库');
        const source = connectUsageSQLite(sqlite,{readOnly:true});
        sources.set(key,source);
        const meta = usageSQLiteMetadata(source,'migration');
        const tables = new Set(source.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row=>row.name));
        const usageTables = ['ledger_account','ledger_counter','ledger_pending','ledger_key','ledger_event'];
        const verificationTables = ['verification_operation','verification_event','verification_dedup'];
        if (meta?.id!==layout.migrationId || meta.phase!=='active' || meta.schemaVersion!==1 || meta.accountHash!==key ||
            !usageTables.every(name=>tables.has(name)) ||
            verificationTables.some(name=>tables.has(name)) && !verificationTables.every(name=>tables.has(name)))
          throw Error('用量分库不完整，未重建历史库');
      }
    } else if (legacy) sources.set(null,connectUsageSQLite(usageFile,{readOnly:true}));
    const sourceFor = account=>sources.get(layout ? usageShardKey(account) : null);
    if (!tenant) return replaceHistory(dir,historyFile,sourceFor,false);
    const histories = tenantAccounts(dir).flatMap(({owner,account})=>{
      const target=resolveTenantVerification(dir,owner,account)?.history;
      return target ? [target] : [];
    });
    return { files:histories.length, rebuilt:histories.map(file=>replaceHistory(dir,file,sourceFor,true)) };
  } finally {
    for (const db of sources.values()) db.close();
    try { usageLock?.release(); } finally { tenantLock?.release(); }
  }
}
