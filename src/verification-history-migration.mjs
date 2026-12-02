import fs from 'node:fs';
import path from 'node:path';
import { claimDatabaseWriter } from './sqlite-writer-owner.mjs';
import { connectUsageSQLite, isSQLiteUsageMarker, sqliteLedgerPath, usageSQLiteTransaction } from './usage-ledger-sqlite.mjs';
import { readJson } from './json-store.mjs';
import { historyCutoff } from './verification-db.mjs';
import { initialiseVerificationHistory } from './verification-history.mjs';

export function copyVerificationHistory(usage, history, target, now = Date.now()) {
  const cutoff = historyCutoff(now);
  const sourceEvents = new Map(usage.prepare('SELECT seq,account,operation FROM ledger_event').all().map(row=>[row.seq,row]));
  const byOperation = history.prepare('SELECT seq,payload FROM history_event WHERE source=? AND operation=? ORDER BY seq');
  const pending = usage.prepare('SELECT 1 FROM ledger_pending WHERE account=? AND name=?');
  const keyFor = usage.prepare('SELECT payload FROM ledger_key WHERE account=? AND name=?');
  const knownClosedPirate = (row, events) => {
    if (row.updated_at > cutoff || row.closed_at > cutoff || pending.get(row.account,row.operation)) return false;
    const event = JSON.parse(events.at(-1)?.payload ?? 'null');
    if (event?.kind !== 'pirateFirst' || typeof event.uniqueKey !== 'string') return false;
    const record = JSON.parse(keyFor.get(row.account,event.uniqueKey)?.payload ?? 'null');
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
        const duplicate = events.every(event=>{
          const canonical = sourceEvents.get(event.seq);
          return canonical?.account === row.account && canonical.operation === row.operation;
        });
        if (duplicate) { stats.duplicateUsageEvents += events.length; continue; }
        if (knownClosedPirate(row,events)) {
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

export function rebuildVerificationHistory(directory) {
  const dir = fs.realpathSync(directory);
  const marker = path.join(dir,'automation-usage.json');
  const usageFile = sqliteLedgerPath(marker), historyFile = path.join(dir,'verification-history.sqlite');
  if (!isSQLiteUsageMarker(readJson(marker,null)) || ![usageFile,historyFile].every(file=>
    fs.existsSync(file) && path.dirname(fs.realpathSync(file))===dir)) throw Error('未找到同一数据目录内的 SQLite 用量账本和历史库');

  const usageLock = claimDatabaseWriter(usageFile);
  let historyLock;
  try {
    historyLock = claimDatabaseWriter(historyFile);
    const backup = fs.mkdtempSync(path.join(dir,'verification-history-before-rebuild-'));
    const candidate = path.join(backup,'rebuilt.sqlite');
    const usage = connectUsageSQLite(usageFile,{readOnly:true});
    let stats;
    try {
      const history = connectUsageSQLite(historyFile,{readOnly:true});
      try {
        const rebuilt = connectUsageSQLite(candidate);
        try { stats = copyVerificationHistory(usage,history,rebuilt); }
        finally { rebuilt.close(); }
      } finally { history.close(); }
    } finally { usage.close(); }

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
  } finally {
    try { historyLock?.release(); } finally { usageLock.release(); }
  }
}
