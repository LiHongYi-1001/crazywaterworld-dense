import { diamondLedgerEntry, usageSQLiteTransaction, usageSQLiteMetadata, usageHistoryClosure } from './usage-ledger-sqlite.mjs';
import { historyCutoff } from './verification-db.mjs';

export function initialiseVerificationHistory(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS history_cursor (source TEXT PRIMARY KEY, seq INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS history_operation (
      source TEXT NOT NULL, operation TEXT NOT NULL, account TEXT NOT NULL, scope TEXT NOT NULL,
      updated_at INTEGER NOT NULL, closed_at INTEGER, PRIMARY KEY(source,operation)
    );
    CREATE INDEX IF NOT EXISTS history_recent ON history_operation(account,scope,updated_at DESC);
    CREATE INDEX IF NOT EXISTS history_by_account ON history_operation(account,updated_at DESC);
    CREATE INDEX IF NOT EXISTS history_ended ON history_operation(closed_at);
    CREATE TABLE IF NOT EXISTS history_event (
      source TEXT NOT NULL, operation TEXT NOT NULL, seq INTEGER NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY(source,seq), FOREIGN KEY(source,operation) REFERENCES history_operation(source,operation) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS history_operation_events ON history_event(source,operation,seq DESC);
  `);
}

const terminalTime = usageHistoryClosure('e');

export function usageHistoryRows(db, after, limit) {
  return usageSQLiteTransaction(db,false,()=>{
    const rows = db.prepare('SELECT seq,account,operation,payload FROM ledger_event WHERE seq>? ORDER BY seq LIMIT ?').all(after,limit);
    const completion = db.prepare(`SELECT MAX(${terminalTime}) confirmed,
      MAX(CAST(json_extract(e.payload,'$.observedAt') AS INTEGER)) latest
      FROM ledger_event e WHERE e.account=? AND e.operation=?`);
    const operations = new Map();
    return rows.map(row=>{
      const key = row.account+'\0'+row.operation;
      if (!operations.has(key)) {
        const {confirmed,latest} = completion.get(row.account,row.operation);
        operations.set(key,confirmed===null ? null : latest);
      }
      return { ...JSON.parse(row.payload),seq:row.seq,account:row.account,closedAt:operations.get(key) };
    });
  });
}

export function initialiseUsageHistoryIndex(db) {
  db.exec("CREATE INDEX IF NOT EXISTS ledger_event_observed ON ledger_event(CAST(json_extract(payload,'$.observedAt') AS INTEGER),seq)");
  db.exec(`CREATE INDEX IF NOT EXISTS ledger_event_diamonds ON ledger_event(account,seq DESC) WHERE ${diamondLedgerEntry}`);
}

export function trimUsageHistory(db,{ now, through, limit = 200 }) {
  const cutoff = historyCutoff(now);
  // The last terminal event represents the whole operation. Walking the time
  // index in order lets the limit stop the scan without grouping all old rows.
  const eligible = db.prepare(`SELECT e.account,e.operation
    FROM ledger_event e INDEXED BY ledger_event_observed
    WHERE CAST(json_extract(e.payload,'$.observedAt') AS INTEGER)<=?
    AND ${terminalTime} IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM ledger_event other WHERE other.account=e.account AND other.operation=e.operation
      AND (other.seq>? OR CAST(json_extract(other.payload,'$.observedAt') AS INTEGER)>?
        OR (other.seq>e.seq AND ${usageHistoryClosure('other')} IS NOT NULL)))
    ORDER BY CAST(json_extract(e.payload,'$.observedAt') AS INTEGER),e.seq LIMIT ?`);
  if (!eligible.get(cutoff,through,cutoff,1)) return 0;

  return usageSQLiteTransaction(db,true,() => {
    // Recheck the batch inside the write transaction before deleting any rows.
    const rows = eligible.all(cutoff,through,cutoff,limit);
    if (!rows.length) return 0;
    // Retain the rowid high water mark even when the last row is removed.
    // The projection's cursor must never skip a re-used sequence number.
    const floor = usageSQLiteMetadata(db,'retired-event-seq') ?? 0;
    const {seq} = db.prepare('SELECT MAX(seq) seq FROM ledger_event').get();
    const del = db.prepare('DELETE FROM ledger_event WHERE account=? AND operation=?');
    for (const row of rows) del.run(row.account,row.operation);
    usageSQLiteMetadata(db,'retired-event-seq',Math.max(floor,seq));
    return rows.length;
  });
}

export function projectVerificationHistory(db,{ source, rows, now }) {
  return usageSQLiteTransaction(db,true,() => {
    const op = db.prepare(`INSERT INTO history_operation(source,operation,account,scope,updated_at,closed_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(source,operation) DO UPDATE SET scope=CASE WHEN scope='usage' THEN excluded.scope ELSE scope END,
        updated_at=MAX(updated_at,excluded.updated_at),closed_at=COALESCE(excluded.closed_at,closed_at)`);
    const event = db.prepare('INSERT OR IGNORE INTO history_event(source,operation,seq,payload) VALUES (?,?,?,?)');
    const remove = db.prepare('DELETE FROM history_operation WHERE source=? AND operation=?');
    for (const row of rows) {
      const { account, seq, closedAt, ...payload } = row;
      if (closedAt!==null && closedAt<=historyCutoff(now)) {
        remove.run(source,row.operationId);
        continue;
      }
      op.run(source,row.operationId,account,row.business?.scope ?? 'usage',row.observedAt,closedAt);
      event.run(source,row.operationId,seq,JSON.stringify(payload));
    }
    if (rows.length) db.prepare(`INSERT INTO history_cursor VALUES (?,?)
      ON CONFLICT(source) DO UPDATE SET seq=MAX(seq,excluded.seq)`).run(source,rows.at(-1).seq);
    return rows.at(-1)?.seq;
  });
}

export function trimVerificationHistory(db,{ now, limit = 200 }) {
  const cutoff = historyCutoff(now);
  const eligible = 'SELECT rowid FROM history_operation WHERE closed_at<=? ORDER BY closed_at LIMIT ?';
  if (!db.prepare(eligible).get(cutoff,1)) return 0;
  return usageSQLiteTransaction(db,true,() => db.prepare(`DELETE FROM history_operation WHERE rowid IN (${eligible})`)
    .run(cutoff,limit).changes);
}

export function readVerificationHistory(db, account, { scope, limit, now }) {
  const sql = `SELECT source,operation FROM history_operation o WHERE account=?
    AND (closed_at IS NULL OR closed_at>?)`;
  const filter = scope==='diamond' ? ` AND EXISTS (SELECT 1 FROM history_event e WHERE e.source=o.source
    AND e.operation=o.operation AND ${diamondLedgerEntry})` : scope ? ' AND scope=?' : '';
  const args = [account,historyCutoff(now),...(scope && scope!=='diamond' ? [scope] : []),limit];
  const selected = db.prepare(sql + filter + ' ORDER BY updated_at DESC LIMIT ?').all(...args);
  const events = db.prepare('SELECT payload FROM history_event WHERE source=? AND operation=? ORDER BY seq DESC');
  return selected.flatMap(({source,operation}) => events.all(source,operation).map(row=>JSON.parse(row.payload)));
}
