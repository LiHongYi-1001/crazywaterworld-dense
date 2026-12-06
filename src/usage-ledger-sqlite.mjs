import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { assertDatabaseWritable } from './sqlite-writer-owner.mjs';
import { sqliteWriterRegistered } from './sqlite-writers.mjs';

const require = createRequire(import.meta.url);
const connections = new Map();
const readConnections = new Map();
const readIdleMs = 60_000;
const buckets = ['counters', 'confirmed'];
const plain = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
const text = value => JSON.stringify(value);
const data = value => JSON.parse(value);
const sqliteVersion = db => db.prepare('SELECT sqlite_version() AS version').get().version;
const createTicketLookupIndex = "CREATE INDEX IF NOT EXISTS ledger_key_account_ticket ON ledger_key(account,json_extract(payload,'$.id'))";
const scopeKeyExpression = "json_extract(payload, '$.details.scope')";
const scopeKeyIndex = 'ledger_key_account_scope';
const requestKeyExpression = "json_extract(payload, '$.details.request')";
const returnKeyExpression = "json_extract(payload, '$.details.returnKey')";
const worldKeyExpression = "json_extract(payload, '$.details.worldId')";
const playerKeyExpression = "json_extract(payload, '$.details.playerId')";
const falseyField = field => `COALESCE(json_extract(payload, '$.${field}'), 0) IN (0, '')`;
const homeExpected = field => `json_extract(payload, '$.details.expected.${field}')`;
const homeType = field => `json_type(payload, '$.details.expected.${field}')`;
const homeLive = `name GLOB 'homeland:*' AND ${falseyField('expired')}`;
const homeOrder = `${homeLive} AND (${homeExpected('kind')}='submitOrders' OR ${homeType('retained')}='array')`;
const homeCheckpoint = field => `${homeLive} AND NOT (${falseyField('confirmed')}) AND ${homeExpected(field + '.after')} IS NOT NULL`;
const planningKeyIndexes = [
  ['ledger_key_unconfirmed_name', `(account,name) WHERE ${falseyField('confirmed')}`],
  ['ledger_key_unconfirmed_request', `(account,${requestKeyExpression}) WHERE ${falseyField('confirmed')}`],
  ['ledger_key_unconfirmed_actor', `(account,${worldKeyExpression},${playerKeyExpression}) WHERE ${falseyField('confirmed')}`],
  ['ledger_key_return_link', `(account,${returnKeyExpression}) WHERE ${returnKeyExpression} IS NOT NULL`],
  ['ledger_key_homeland_order', `(account,${homeExpected('order')},name) WHERE ${homeOrder}`],
  ...['spaceRecovery','rewardSpace'].map((field,index) => [
    'ledger_key_homeland_' + (index ? 'reward' : 'space'),
    `(account,${homeExpected(field + '.after')},name) WHERE ${homeCheckpoint(field)}`,
  ]),
];
const fleetKeyIndexes = [
  ['ledger_key_account_building', "json_extract(payload, '$.details.buildingId')"],
  ['ledger_key_account_fleet', "json_extract(payload, '$.details.fleetId')"],
];
export const diamondLedgerEntry = "(json_extract(payload,'$.business.quotedCost.id')='RUBY' OR json_extract(payload,'$.business.actualCost.id')='RUBY')";

export const sqliteLedgerPath = file => path.resolve(file) + '.sqlite';
export const isSQLiteUsageMarker = value => plain(value) && value.version === 2 && value.backend === 'sqlite'
  && typeof value.migrationId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.migrationId);

function hasWalFix(version = '') {
  const [major, minor, patch] = version.split('.').map(Number);
  return major > 3 || major === 3 && (minor > 51 || minor === 51 && patch >= 3 ||
    minor === 50 && patch >= 7 || minor === 44 && patch >= 6);
}

function verifyWalVersion(version) {
  if (!hasWalFix(version)) throw Error('启用 WAL 需要已修复 WAL 重置缺陷的 SQLite 版本');
}

function openDatabase(file, readOnly) {
  // Windows profile paths include both hashes and can exceed SQLite's legacy path limit.
  if (process.platform === 'win32') file = path.toNamespacedPath(file);
  const version = process.versions.sqlite;
  if (hasWalFix(version)) return new (require('node:sqlite').DatabaseSync)(file, { readOnly });
  let BetterSQLite;
  try { BetterSQLite = require('better-sqlite3'); }
  catch (error) {
    if (error.code === 'MODULE_NOT_FOUND' && version) return new (require('node:sqlite').DatabaseSync)(file, { readOnly });
    throw Error('无法加载 SQLite 账本驱动，请检查项目依赖', { cause:error });
  }
  return new BetterSQLite(file, { readonly:readOnly, timeout:50 });
}

const writableConnections = new WeakMap();

export function connectUsageSQLite(file, { readOnly = false } = {}) {
  const verifyWriter = readOnly ? null : assertDatabaseWritable(file);
  const db = openDatabase(file, readOnly);
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 50; PRAGMA synchronous = FULL');
    if (db.prepare('PRAGMA journal_mode').get().journal_mode === 'wal') verifyWalVersion(sqliteVersion(db));
  }
  catch (error) { db.close(); throw error; }
  if (verifyWriter) writableConnections.set(db,verifyWriter);
  return db;
}

export function usageSQLiteTransaction(db, write, work) {
  let started = false;
  try {
    if (write) writableConnections.get(db)?.();
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    started = true;
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (started) try { db.exec('ROLLBACK'); } catch { /* 提交状态由持久化记录重新核对。 */ }
    if ([5, 6].includes(error.errcode & 255) || /^SQLITE_(BUSY|LOCKED)/.test(error.code ?? '')) {
      throw Object.assign(Error('SQLite 用量账本繁忙，等待原记录重新核对', { cause:error }), { code:'USAGE_LEDGER_BUSY' });
    }
    throw error;
  }
}

export function usageHistoryClosure(event) {
  const details = (name) => `json_extract(k.payload,'$.details.${name}')`;
  return `CASE WHEN ${event}.phase IN ('confirmed','canceled','rejected','arrived','returned','released')
    AND NOT EXISTS (SELECT 1 FROM ledger_pending p WHERE p.account=${event}.account AND p.name=${event}.operation)
    AND NOT EXISTS (SELECT 1 FROM ledger_key k WHERE k.account=${event}.account
      AND k.name=json_extract(${event}.payload,'$.uniqueKey') AND json_extract(k.payload,'$.id')=${event}.operation
      AND (${details('active')}=1 OR ${details('outcome')}='returnChecking'
        OR COALESCE(json_extract(k.payload,'$.confirmed'),0)=0
        OR (COALESCE(${details('active')},1)=1 AND ${details('kind')} IN
          ('citySlot','cityMove','cityDispatch','cityRepair','treasureRepair','radarSend','resourceFieldDispatch',
           'worldBoss','chipMine','chipMineCombat','limitedBoss','limitedBossStage'))
        OR (${details('kind')} IN ('pirateFirst','pirateRepeat') AND COALESCE(${details('outcome')},'') NOT IN ('won','lost'))))
    THEN CAST(json_extract(${event}.payload,'$.observedAt') AS INTEGER) END`;
}

export function setUsageSQLiteJournal(db, mode) {
  if (!['wal', 'delete'].includes(mode)) throw Error('SQLite 日志模式无效');
  const version = sqliteVersion(db);
  if (mode === 'wal') verifyWalVersion(version);
  if (db.prepare('PRAGMA journal_mode=' + mode).get().journal_mode !== mode) throw Error('SQLite 日志模式未生效');
  return version;
}

export function initialiseUsageFleetKeyIndexes(db) {
  db.exec(fleetKeyIndexes.map(([name, expression]) =>
    `CREATE INDEX IF NOT EXISTS ${name} ON ledger_key(account,${expression})`).join(';'));
}

export function usageFleetKeyIndexesReady(db) {
  return db.prepare(`SELECT COUNT(*) AS n FROM sqlite_schema WHERE type='index' AND tbl_name='ledger_key'
    AND name IN (?,?)`).get(...fleetKeyIndexes.map(([name]) => name)).n === fleetKeyIndexes.length;
}

export function initialiseUsageScopeKeyIndex(db) {
  db.exec(`CREATE INDEX IF NOT EXISTS ${scopeKeyIndex} ON ledger_key(account,${scopeKeyExpression})`);
}

export function usageScopeKeyIndexReady(db) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='index' AND tbl_name='ledger_key' AND name=?").get(scopeKeyIndex);
}

export function initialiseUsagePlanningKeyIndexes(db) {
  db.exec(planningKeyIndexes.map(([name, columns]) => `CREATE INDEX IF NOT EXISTS ${name} ON ledger_key${columns}`).join(';'));
}

export function usagePlanningKeyIndexesReady(db) {
  return db.prepare(`SELECT COUNT(*) AS n FROM sqlite_schema WHERE type='index' AND tbl_name='ledger_key'
    AND name IN (${placeholders(planningKeyIndexes)})`).get(...planningKeyIndexes.map(([name]) => name)).n === planningKeyIndexes.length;
}

export function initialiseUsageSQLite(db) {
  const version = setUsageSQLiteJournal(db, 'delete');
  db.exec(`
    CREATE TABLE ledger_meta (name TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE ledger_account (seq INTEGER PRIMARY KEY, account TEXT UNIQUE NOT NULL, payload TEXT NOT NULL, key_shape TEXT NOT NULL);
    CREATE TABLE ledger_counter (
      seq INTEGER PRIMARY KEY,
      account TEXT NOT NULL REFERENCES ledger_account(account), day TEXT NOT NULL,
      bucket TEXT NOT NULL, name TEXT NOT NULL, amount INTEGER NOT NULL,
      UNIQUE (account,day,bucket,name)
    );
    CREATE TABLE ledger_pending (
      seq INTEGER PRIMARY KEY,
      account TEXT NOT NULL REFERENCES ledger_account(account), name TEXT NOT NULL,
      payload TEXT NOT NULL, UNIQUE (account,name)
    );
    CREATE TABLE ledger_key (
      seq INTEGER PRIMARY KEY,
      account TEXT NOT NULL REFERENCES ledger_account(account), name TEXT NOT NULL,
      kind TEXT, payload TEXT NOT NULL, UNIQUE (account,name)
    );
    CREATE INDEX ledger_key_kind ON ledger_key (account,kind);
    ${createTicketLookupIndex};
    CREATE TABLE ledger_event (
      seq INTEGER PRIMARY KEY, account TEXT NOT NULL REFERENCES ledger_account(account),
      operation TEXT NOT NULL, phase TEXT NOT NULL, payload TEXT NOT NULL,
      UNIQUE (account,operation,phase)
    );
    CREATE INDEX ledger_event_recent ON ledger_event (account,seq DESC);
    CREATE INDEX ledger_event_scope ON ledger_event (account,json_extract(payload,'$.business.scope'),seq DESC);
  `);
  initialiseUsageFleetKeyIndexes(db);
  initialiseUsageScopeKeyIndex(db);
  initialiseUsagePlanningKeyIndexes(db);
  return version;
}

export function usageSQLiteMetadata(db, name, value) {
  if (value === undefined) {
    const result = db.prepare('SELECT payload FROM ledger_meta WHERE name=?').get(name);
    return result ? data(result.payload) : null;
  }
  db.prepare('INSERT INTO ledger_meta VALUES (?,?) ON CONFLICT(name) DO UPDATE SET payload=excluded.payload')
    .run(name, text(value));
}

function rowMap(query, table, account) {
  let cached = new Map(), complete = false;
  const select = query('SELECT payload FROM ' + table + ' WHERE account=? AND name=?');
  function row(name) {
    if (!cached.has(name)) {
      const saved = complete ? null : select.get(account, name)?.payload;
      cached.set(name, { saved, value:saved == null ? undefined : data(saved) });
    }
    return cached.get(name);
  }
  function all() {
    if (complete) return;
    const merged = new Map();
    for (const { name, payload } of query('SELECT name,payload FROM ' + table + ' WHERE account=? ORDER BY rowid').all(account)) {
      merged.set(name, cached.get(name) ?? { saved:payload, value:data(payload) });
    }
    for (const [name, value] of cached) if (!merged.has(name)) merged.set(name, value);
    cached = merged;
    complete = true;
  }
  const rows = new Proxy({}, {
    get(target, name) { return typeof name === 'string' ? row(name).value : Reflect.get(target, name); },
    getOwnPropertyDescriptor(target, name) {
      if (typeof name !== 'string') return Reflect.getOwnPropertyDescriptor(target, name);
      const { value } = row(name);
      return value === undefined ? undefined : { value, configurable:true, writable:true, enumerable:true };
    },
    ownKeys() {
      all();
      return Object.keys(Object.fromEntries([...cached].filter(([, item]) => item.value !== undefined)));
    },
    set(target, name, value) { row(name).value = value; return true; },
    deleteProperty(target, name) { row(name).value = undefined; return true; },
  });
  return {
    rows,
    save(values) {
      if (values !== rows) {
        all();
        for (const [name, item] of cached) if (!Object.hasOwn(values, name)) item.value = undefined;
        for (const [name, value] of Object.entries(values)) row(name).value = value;
      }
      for (const [name, { saved, value }] of cached) {
        if (value === undefined) {
          if (saved != null) query('DELETE FROM ' + table + ' WHERE account=? AND name=?').run(account, name);
        } else {
          const payload = text(value);
          if (payload === saved) continue;
          if (table === 'ledger_key') {
            query('INSERT INTO ledger_key(account,name,kind,payload) VALUES (?,?,?,?) ON CONFLICT(account,name) DO UPDATE SET kind=excluded.kind,payload=excluded.payload')
              .run(account, name, typeof value?.details?.kind === 'string' ? value.details.kind : null, payload);
          } else {
            query('INSERT INTO ledger_pending(account,name,payload) VALUES (?,?,?) ON CONFLICT(account,name) DO UPDATE SET payload=excluded.payload')
              .run(account, name, payload);
          }
        }
      }
    },
  };
}

function counterDay(day) { return typeof day === 'string' ? day : ''; }

function readCounters(query, account, day, bucket) {
  const rows = query('SELECT name,amount FROM ledger_counter WHERE account=? AND day=? AND bucket=? ORDER BY rowid')
    .all(account, counterDay(day), bucket);
  return Object.fromEntries(rows.map(row => [row.name, row.amount]));
}

const placeholders = values => values.map(() => '?').join(',');
const namePrefix = prefix => prefix.replace(/[?*\[]/g, char => '[' + char + ']') + '*';

function homelandContinuationRows(query, account, indexed, { prefix, orderIds, spaceStamp, rewardStamp }) {
  const glob = namePrefix(prefix), branches = [], bindings = [];
  function add(index, where, ...args) {
    branches.push(`SELECT rowid FROM ledger_key${indexed ? ' INDEXED BY ' + index : ''} WHERE account=? AND name GLOB ? AND ${where}`);
    bindings.push(account, glob, ...args);
  }
  if (orderIds.length) add('ledger_key_homeland_order', `${homeOrder} AND ${homeExpected('order')} IN (${placeholders(orderIds)})`, ...orderIds);
  add('ledger_key_homeland_space', `${homeCheckpoint('spaceRecovery')} AND ${homeExpected('spaceRecovery.after')}=?`, spaceStamp);
  if (rewardStamp !== undefined) add('ledger_key_homeland_reward', `${homeCheckpoint('rewardSpace')} AND ${homeExpected('rewardSpace.after')}=?`, rewardStamp);
  const candidate = field => `${homeType(field)} NOT IN ('null','false')`;
  add('ledger_key_unconfirmed_name', `${homeLive} AND ${falseyField('confirmed')} AND (${candidate('spaceRecovery')}${rewardStamp === undefined
    ? '' : ' OR ' + candidate('rewardSpace')})`);
  // 续接顺序仍按原 rowid，订单、腾位和待回读证据可能匹配同一条记录。
  return query(`SELECT name,payload FROM ledger_key WHERE rowid IN (${branches.join(' UNION ALL ')}) ORDER BY rowid`)
    .all(...bindings);
}

function selectKeyRecords(query, account, indexedFleetKeys, indexedPlanningKeys, { kinds, prefixes, names, fleetIds = [], scopes = [], requests = [],
  scopePrefix, pendingOnly, unconfirmedOnly, confirmedOnly, details = {}, omitClosedKinds, fleetOccupancy, fieldReturnWindow, homelandContinuation }) {
  if (homelandContinuation) return Object.fromEntries(homelandContinuationRows(query,account,indexedPlanningKeys(),homelandContinuation)
    .map(({ name, payload }) => [name, data(payload)]));
  const selectors = [];
  if (kinds.length) {
    selectors.push({ where:`kind IN (${placeholders(kinds)})`, values:kinds });
  }
  if (names.length) {
    selectors.push({ where:`name IN (${placeholders(names)})`, values:names });
  }
  if (scopes.length) {
    selectors.push({ where:`${scopeKeyExpression} IN (${placeholders(scopes)})`, values:scopes });
  }
  if (requests.length) {
    const pending = unconfirmedOnly || pendingOnly ? ' AND ' + falseyField('confirmed') : '';
    selectors.push({ where:`${requestKeyExpression} IN (${placeholders(requests)})${pending}`, values:requests });
  }
  if (fleetIds.length) {
    const ids = placeholders(fleetIds);
    if (indexedFleetKeys()) {
      // 分开点查，沿用外层 rowid IN 去重，避免 OR 只走账号索引而逐行读 JSON。
      for (const [,expression] of fleetKeyIndexes) selectors.push({ where:`${expression} IN (${ids})`, values:fleetIds });
    } else {
      selectors.push({ where:`(json_extract(payload, '$.details.buildingId') IN (${ids}) OR
        json_extract(payload, '$.details.fleetId') IN (${ids}))`, values:[...fleetIds, ...fleetIds] });
    }
  }
  for (const prefix of prefixes) {
    selectors.push({ where:'name GLOB ?', values:[namePrefix(prefix)] });
  }
  const conditions = ['account=?'];
  let args = [account];
  if (selectors.length === 1) {
    conditions.push(selectors[0].where);
    args.push(...selectors[0].values);
  } else if (selectors.length > 1) {
    // 各分支先用类型或键名索引找行号，再读取选中的 JSON。
    const matches = selectors.map(({ where }) => 'SELECT rowid FROM ledger_key WHERE account=? AND ' + where);
    conditions[0] = 'rowid IN (' + matches.join(' UNION ALL ') + ')';
    args = selectors.flatMap(({ values }) => [account, ...values]);
  }
  if (unconfirmedOnly || pendingOnly) conditions.push(falseyField('confirmed'));
  if (confirmedOnly) conditions.push(`NOT (${falseyField('confirmed')})`);
  if (pendingOnly) conditions.push(falseyField('expired'));
  if (scopePrefix) {
    // 当前活动作用域前缀以冒号结尾，用上下界命中 scope 表达式索引。
    if (scopePrefix.endsWith(':')) {
      conditions.push(`${scopeKeyExpression}>=? AND ${scopeKeyExpression}<?`);
      args.push(scopePrefix, scopePrefix.slice(0,-1) + ';');
    } else {
      conditions.push(`${scopeKeyExpression} GLOB ?`);
      args.push(namePrefix(scopePrefix));
    }
  }
  for (const [field, value] of Object.entries(details)) {
    const values = Array.isArray(value) ? value : [value];
    if (!values.length) return {};
    const expression = field === 'scope' ? scopeKeyExpression : field === 'request' ? requestKeyExpression
      : field === 'returnKey' ? returnKeyExpression : field === 'worldId' ? worldKeyExpression
      : field === 'playerId' ? playerKeyExpression : null;
    if (expression) {
      if (field === 'returnKey') conditions.push(`${expression} IS NOT NULL`);
      conditions.push(`${expression} IN (${placeholders(values)})`);
      args.push(...values);
    } else {
      conditions.push(`json_extract(payload, ?) IN (${placeholders(values)})`);
      args.push('$.details.' + field, ...values);
    }
  }
  if (omitClosedKinds.length) {
    conditions.push(`NOT (kind IS NOT NULL AND kind IN (${placeholders(omitClosedKinds)})
      AND NOT (${falseyField('confirmed')}) AND json_type(payload, '$.details.active') IS 'false')`);
    args.push(...omitClosedKinds);
  }
  if (fleetOccupancy) {
    const { activeKinds, pirateKinds, finishedOutcomes } = fleetOccupancy;
    // 精确任务键必须可查。其余只取可能阻塞舰队的记录，具体占用原因仍由业务层核对。
    const exact = names.length ? `name IN (${placeholders(names)}) OR ` : '';
    conditions.push(`(${exact}(kind = 'resourceFieldUpgrade' AND json_extract(payload, '$.details.phase') = 'occupying'
      AND ${falseyField('details.dispatchLedger')}) OR (${falseyField('expired')} AND (
      ${falseyField('confirmed')} OR name GLOB 'cityWar:*' OR kind = 'worldBossLineup' OR
      (kind = 'chipMineRecall' AND NOT (${falseyField('details.active')}) AND NOT (${falseyField('details.intent')})) OR
      (kind IN (${placeholders(activeKinds)}) AND json_type(payload, '$.details.active') IS NOT 'false') OR
      ((kind IN (${placeholders(pirateKinds)}) OR (COALESCE(kind, '') = '' AND name GLOB 'pirate-first:*'))
        AND COALESCE(json_extract(payload, '$.details.outcome'), '') NOT IN (${placeholders(finishedOutcomes)}))
    )))`);
    args.push(...names, ...activeKinds, ...pirateKinds, ...finishedOutcomes);
  }
  if (fieldReturnWindow) {
    const exact = names.length ? `name IN (${placeholders(names)}) OR ` : '';
    conditions.push(`(${exact}json_type(payload, '$.details.active') IS 'true' OR
      json_extract(payload, '$.details.outcome') = 'returnChecking' OR
      (json_extract(payload, '$.details.outcome') = 'returned' AND
        json_extract(payload, '$.details.returnedAt') >= ? AND json_extract(payload, '$.details.returnedAt') < ?))`);
    args.push(...names, ...fieldReturnWindow);
  }
  const rows = query(`SELECT name,payload FROM ledger_key WHERE ${conditions.join(' AND ')} ORDER BY rowid`).all(...args);
  return Object.fromEntries(rows.map(({ name, payload }) => [name, data(payload)]));
}

function accountView(query, account, indexedFleetKeys, indexedPlanningKeys) {
  const found = query('SELECT payload,key_shape FROM ledger_account WHERE account=?').get(account);
  const metadata = found ? data(found.payload) : {};
  const before = Object.fromEntries(buckets.map(bucket => [bucket, readCounters(query, account, metadata.day, bucket)]));
  const pending = rowMap(query, 'ledger_pending', account), keys = rowMap(query, 'ledger_key', account);
  return {
    raw:found ? { ...metadata, counters:{ ...before.counters }, confirmed:{ ...before.confirmed }, pending:pending.rows,
      ...(found.key_shape === 'missing' ? {} : { keys:found.key_shape === 'null' ? null : keys.rows }) } : null,
    taskEntries() {
      return query(`SELECT name,payload FROM ledger_key WHERE account=?
        AND kind IN ('factoryDeferred','manualFactoryBatch','factoryRefill','baseSpend')
        AND (kind<>'baseSpend' OR json_extract(payload,'$.details.evidence.request')='CancelFactoryProduceRequest')
        ORDER BY rowid`)
        .all(account).map(row => [row.name, data(row.payload)]);
    },
    selectKeys(selection) {
      return found?.key_shape === 'object' ? selectKeyRecords(query, account, indexedFleetKeys, indexedPlanningKeys, selection) : {};
    },
    hasKey(name) {
      return found?.key_shape === 'object' && !!query('SELECT 1 FROM ledger_key WHERE account=? AND name=?').get(account,name);
    },
    findKeyById(id, ensureTicketIndex) {
      if (found?.key_shape !== 'object') return [];
      ensureTicketIndex();
      const match = query("SELECT name FROM ledger_key WHERE account=? AND json_extract(payload,'$.id')=? ORDER BY rowid LIMIT 1").get(account, id);
      return match ? [match.name, keys.rows[match.name]] : [];
    },
    save(entry) {
      const { counters, confirmed, pending:pendingRows, keys:keyRows, ...fields } = entry;
      const payload = text(fields), keyShape = keyRows === null ? 'null' : keyRows === undefined ? 'missing' : 'object';
      if (!found || found.payload !== payload || found.key_shape !== keyShape) {
        query('INSERT INTO ledger_account(account,payload,key_shape) VALUES (?,?,?) ON CONFLICT(account) DO UPDATE SET payload=excluded.payload,key_shape=excluded.key_shape')
          .run(account, payload, keyShape);
      }
      for (const [bucket, values] of Object.entries({ counters, confirmed })) {
        const old = metadata.day === fields.day ? before[bucket] : readCounters(query, account, fields.day, bucket);
        for (const [name, amount] of Object.entries(values)) {
          if (Object.hasOwn(old, name) && old[name] === amount) continue;
          if (!Number.isSafeInteger(amount)) throw Error('用量账本计数无法按原值保存');
          query('INSERT INTO ledger_counter(account,day,bucket,name,amount) VALUES (?,?,?,?,?) ON CONFLICT(account,day,bucket,name) DO UPDATE SET amount=excluded.amount')
            .run(account, counterDay(fields.day), bucket, name, amount);
        }
        for (const name of Object.keys(old)) if (!Object.hasOwn(values, name))
          query('DELETE FROM ledger_counter WHERE account=? AND day=? AND bucket=? AND name=?')
            .run(account, counterDay(fields.day), bucket, name);
      }
      pending.save(pendingRows);
      keys.save(keyRows ?? {});
    },
  };
}

export function sqliteUsageStorage(db) {
  const statements = new Map();
  let ticketIndexReady = false;
  let fleetIndexesReady = false;
  const indexedFleetKeys = () => fleetIndexesReady || (fleetIndexesReady = usageFleetKeyIndexesReady(db));
  let planningIndexesReady = false;
  const indexedPlanningKeys = () => planningIndexesReady || (planningIndexesReady = usagePlanningKeyIndexesReady(db));
  const query = sql => {
    if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
    return statements.get(sql);
  };
  function checked(marker) {
    const row = query('SELECT payload FROM ledger_meta WHERE name=?').get('migration');
    const meta = row && data(row.payload);
    if (meta?.id !== marker.migrationId || meta.phase !== 'active' || meta.schemaVersion !== 1 ||
        meta.accountHash !== marker.accountHash)
      throw Error('SQLite 账本切换状态待核对');
  }
  return {
    importV1(store) {
      if (store?.version !== 1 || !plain(store.accounts)) throw Error('旧用量账本格式异常');
      for (const [account, raw] of Object.entries(store.accounts)) {
        if (!plain(raw?.counters) || !plain(raw.pending) || !plain(raw.confirmed) || (raw.keys != null && !plain(raw.keys)))
          throw Error('旧用量账本记录异常');
        accountView(query, account).save(raw);
      }
      const { version, accounts, ...extra } = store;
      usageSQLiteMetadata(db, 'legacyExtra', extra);
    },
    exportV1() {
      const accounts = Object.fromEntries(query('SELECT account FROM ledger_account ORDER BY rowid').all().map(({ account }) => {
        const result = accountView(query, account).raw;
        return [account, { ...result, pending:Object.fromEntries(Object.entries(result.pending)),
          ...(plain(result.keys) ? { keys:Object.fromEntries(Object.entries(result.keys)) } : {}) }];
      }));
      return { version:1, accounts, ...(usageSQLiteMetadata(db, 'legacyExtra') ?? {}) };
    },
    todayCounters(marker, account, day) {
      return usageSQLiteTransaction(db, false, () => {
        checked(marker);
        const found = query('SELECT payload FROM ledger_account WHERE account=?').get(account);
        const counters = found && data(found.payload).day === day ? readCounters(query, account, day, 'counters') : {};
        return { day, counters };
      });
    },
    hasManualFactoryBatch(marker, account, worldId, playerId) {
      return usageSQLiteTransaction(db, false, () => {
        checked(marker);
        return Boolean(query(`SELECT 1 FROM ledger_key WHERE account=? AND kind='manualFactoryBatch'
          AND json_extract(payload,'$.details.worldId')=? AND json_extract(payload,'$.details.playerId')=? LIMIT 1`)
          .get(account, worldId, playerId));
      });
    },
    read(marker, account, visit) {
      return usageSQLiteTransaction(db, false, () => {
        checked(marker);
        const view = accountView(query, account, indexedFleetKeys, indexedPlanningKeys);
        return visit(view.raw, view.taskEntries, view.selectKeys, view.hasKey);
      });
    },
    mutate(marker, account, visit) {
      let checkedTicketIndex = false;
      const result = usageSQLiteTransaction(db, true, () => {
        checked(marker);
        const view = accountView(query, account, indexedFleetKeys, indexedPlanningKeys);
        return visit(view.raw, view.save, event => {
          query(`INSERT INTO ledger_event(seq,account,operation,phase,payload)
            SELECT MAX(COALESCE((SELECT MAX(seq) FROM ledger_event),0),
              COALESCE((SELECT CAST(payload AS INTEGER) FROM ledger_meta WHERE name='retired-event-seq'),0))+1,?,?,?,?
            ON CONFLICT(account,operation,phase) DO NOTHING`)
            .run(account, event.operationId, event.phase, text(event));
        }, view.selectKeys, id => view.findKeyById(id, () => {
          // 旧分库在第一次回查时，由当前写事务补齐索引；只读连接不会升级。
          if (!ticketIndexReady && !checkedTicketIndex) {
            db.exec(createTicketLookupIndex);
            checkedTicketIndex = true;
          }
        }));
      });
      // 索引也随事务回滚，只有提交成功后才缓存就绪状态。
      if (checkedTicketIndex) ticketIndexReady = true;
      return result;
    },
    diamondDebits(marker, account, firstAt, lastAt) {
      return usageSQLiteTransaction(db,false,() => {
        checked(marker);
        return query(`SELECT payload FROM ledger_event WHERE account=? AND phase='confirmed' AND ${diamondLedgerEntry}
          AND (json_extract(payload,'$.business.actualCost.id')='RUBY'
            OR json_extract(payload,'$.kind') IN ('shopTrade','seasonTeamCreate','limitedBossSpeed')
            OR json_extract(payload,'$.business.request') IN ('SpeedMakeEquipRequest','SnapStartMatchmakingRequest'))
          AND CAST(json_extract(payload,'$.observedAt') AS INTEGER)>=?
          AND CAST(json_extract(payload,'$.reservedAt') AS INTEGER)<=?`).all(account,firstAt,lastAt)
          .map(row => data(row.payload));
      });
    },
    events(marker, account, limit, scope, after) {
      return usageSQLiteTransaction(db, false, () => {
        checked(marker);
        const exactScope = scope && scope!=='usage' && scope!=='diamond';
        const filter = exactScope ? "AND json_extract(payload,'$.business.scope')=?" : scope==='usage'
          ? "AND json_extract(payload,'$.business.scope') IS NULL" : scope==='diamond' ? `AND ${diamondLedgerEntry}` : '';
        const retention = after === undefined ? '' : `HAVING NOT EXISTS (
          SELECT 1 FROM ledger_event closed WHERE closed.account=? AND closed.operation=head.operation
            AND ${usageHistoryClosure('closed')} IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM ledger_event newer WHERE newer.account=closed.account AND newer.operation=closed.operation
              AND CAST(json_extract(newer.payload,'$.observedAt') AS INTEGER)>?))`;
        const params = [account,...(exactScope ? [scope] : []),limit*12,
          ...(after === undefined ? [] : [account,after]),limit,account];
        const events = query(`WITH head AS (
          SELECT operation,seq FROM ledger_event WHERE account=? ${filter} ORDER BY seq DESC LIMIT ?
        ), recent AS (
          SELECT operation,MAX(seq) newest FROM head GROUP BY operation ${retention} ORDER BY newest DESC LIMIT ?
        ) SELECT e.payload FROM recent JOIN ledger_event e ON e.account=? AND e.operation=recent.operation
          ORDER BY recent.newest DESC,e.seq DESC`).all(...params);
        return events.map(row => data(row.payload));
      });
    },
  };
}

function closeStorageConnection(entries,target) {
  const entry = entries.get(target);
  if (!entry) return;
  clearTimeout(entry.idle);
  entry.db.close();
  entries.delete(target);
}

export function openSQLiteUsageStorage(file, {readOnly:onlyRead=false,idleClose=false} = {}) {
  const target = sqliteLedgerPath(file);
  const readOnly = onlyRead || sqliteWriterRegistered(target);
  const entries = readOnly ? readConnections : connections;
  if (readOnly) closeStorageConnection(connections,target);
  if (!entries.has(target)) {
    if (!fs.existsSync(target)) throw Error('缺少切换标记所指的 SQLite 账本');
    const db = connectUsageSQLite(target,{ readOnly });
    entries.set(target, { db, storage:sqliteUsageStorage(db) });
  }
  const entry = entries.get(target);
  if (readOnly) {
    clearTimeout(entry.idle);
    // A direct caller may keep its returned storage object. Only callers
    // that retrieve it immediately before each synchronous read opt in.
    if (!idleClose) entry.keepOpen = true;
    if (!entry.keepOpen) {
      entry.idle = setTimeout(()=>closeStorageConnection(readConnections,target),readIdleMs);
      entry.idle.unref();
    }
  }
  return entry.storage;
}

export function closeSQLiteUsageStorage(file) {
  const target = sqliteLedgerPath(file);
  for (const entries of [connections,readConnections]) closeStorageConnection(entries,target);
}

// 发布或回滚中断后，发现已有生效的 SQLite 数据时保留原账本写入权。
export function verifyLegacyUsageAuthority(file) {
  const target = sqliteLedgerPath(file);
  if (!fs.existsSync(target)) return;
  const db = connectUsageSQLite(target, { readOnly:true });
  try {
    const phase = usageSQLiteMetadata(db, 'migration')?.phase;
    if (!['prepared', 'retired'].includes(phase)) throw Error('SQLite 账本切换或回滚待核对');
  } finally { db.close(); }
}
