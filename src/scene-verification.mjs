import fs from 'node:fs';
import path from 'node:path';
import { exactAutomationId } from './automation-policy.mjs';
import { isSQLiteUsageMarker, closeSQLiteUsageStorage, connectUsageSQLite, sqliteLedgerPath } from './usage-ledger-sqlite.mjs';
import { businessLedgerDatabase,businessLedgerMarker,closeBusinessLedger } from './business-ledger-store.mjs';
import { sqliteWriterRegistered, registerSQLiteWriter, writeSQLite } from './sqlite-writers.mjs';
import { readJson } from './json-store.mjs';
import { readUnresolvedVerification,recentVerificationRows,verificationHistoryRows,verificationKinds,hasVerificationTable,usesVerificationGuard } from './verification-db.mjs';
import { readVerificationHistory,usageHistoryRows } from './verification-history.mjs';

const bindings = new WeakMap();
const directories = new Map();
const chunkSize = 350;

export function bindSceneVerification(client, services) { bindings.set(client, services); }
export function boundUsageLedger(client) { return bindings.get(client)?.usage?.(); }

export function sceneVerification(client, kind, scope, origin = '挂机') {
  const binding = bindings.get(client);
  if (!binding) return null;
  const player = binding.player();
  const world = exactAutomationId(player?.worldId), actor = exactAutomationId(player?.playerId);
  if (!world || !actor) throw Error('核验前须确认当前区服及角色');
  const owner = { account:binding.account, world, player:actor, kind };
  const backend = verificationKinds[kind]?.[0];
  const file = binding.ledgers.file(backend);
  if (!file) return null;
  const same = () => binding.player() === player && exactAutomationId(player.worldId) === world
    && exactAutomationId(player.playerId) === actor;
  const transition = (ticket,status,evidence) => ticket
    ? writeSQLite(file,'verification-transition',{...owner,id:ticket.id,status,evidence,at:Date.now()})
    : Promise.resolve();
  return {
    world,player:actor,
    pending: () => binding.ledgers.read(file,db=>readUnresolvedVerification(db,{...owner,scope})) ?? [],
    handled: guardKey => binding.ledgers.read(file,db=>hasVerificationTable(db)
      && usesVerificationGuard(db,{...owner,guardKey,at:Date.now()})) ?? false,
    async prepare(facts, { guardKey, guardUntil } = {}) {
      if (!same()) throw Object.assign(Error('角色已变化，未发送'),{notSent:true});
      const details = { ...facts,source:origin };
      const ticket = await writeSQLite(file,'verification-prepare',{...owner,scope,at:Date.now(),facts:details,guardKey,guardUntil});
      if (same()) return ticket;
      await transition(ticket,'canceled',{source:'发送前角色已变化'});
      throw Object.assign(Error('角色已变化，未发送'),{notSent:true});
    },
    transition,
  };
}

export function conclusivelyUnsent(error, request) {
  return error?.notSent || error?.prompt && error.request === request;
}

export function startSceneLedgers(directory, warn = () => {}) {
  fs.mkdirSync(directory,{recursive:true});
  const dir = fs.realpathSync(directory);
  const shared = directories.get(dir);
  if (shared) { shared.users++; return handle(shared); }
  const usage = path.join(dir,'automation-usage.json'), business = businessLedgerDatabase(dir);
  const core = isSQLiteUsageMarker(readJson(usage,null)) && fs.existsSync(sqliteLedgerPath(usage))
    ? sqliteLedgerPath(usage) : null;
  const files = {core,business,rewards:path.join(dir,'reward-verification.sqlite'),
    challenge:path.join(dir,'challenge-verification.sqlite'),history:path.join(dir,'verification-history.sqlite')};
  const registrations = new Map(), readers = new Map();
  const registered = (type, writerKind = type) => {
    const target = files[type];
    if (target && !registrations.has(type)) registrations.set(type,registerSQLiteWriter(target,writerKind));
    return target;
  };
  const read = (target, work) => {
    if (!target || !fs.existsSync(target)) return null;
    let db = readers.get(target);
    if (!db) { db = connectUsageSQLite(target,{readOnly:true}); readers.set(target,db); }
    return work(db);
  };
  let relay = null, stopped = false, indexed = false;
  async function sync() {
    if (relay || stopped || !core && !['rewards','challenge','history'].some(type=>fs.existsSync(files[type]))) return relay;
    relay = (async () => {
      const history = registered('history');
      await writeSQLite(history,'history-prepare');
      if (core && !indexed) {
        await writeSQLite(core,'usage-index');
        indexed = true;
      }
      const sources = [
        ['usage',core,usageHistoryRows,'usage-trim'],
        ...['core','rewards','challenge'].map(type=>[
          'verification-'+type,files[type],(db,after,limit)=>hasVerificationTable(db)?verificationHistoryRows(db,after,limit):[],
          'verification-trim',
        ]),
      ];
      for (const [name,target,from,trim] of sources) {
        if (!target || !fs.existsSync(target) || stopped) continue;
        let through = read(history,db=>db.prepare('SELECT seq FROM history_cursor WHERE source=?').get(name)?.seq ?? 0);
        for (let iteration=0; iteration<6 && !stopped; iteration++) {
          const rows = read(target,db=>from(db,through,chunkSize)) ?? [];
          if (!rows.length) break;
          await writeSQLite(history,'history-project',{source:name,rows,now:Date.now()});
          through = rows.at(-1).seq;
          if (rows.length<chunkSize) break;
        }
        if (sqliteWriterRegistered(target)) await writeSQLite(target,trim,{ now:Date.now(),through });
      }
      await writeSQLite(history,'history-trim',{ now:Date.now() });
    })().catch(error=>warn(error.message)).finally(()=>{ relay=null; });
    return relay;
  }
  try {
    if (core) registered('core','usage');
    if (readJson(businessLedgerMarker(dir),null) && fs.existsSync(business)) registered('business');
    for (const type of ['rewards','challenge']) if (fs.existsSync(files[type])) registered(type);
  } catch (error) {
    for (const dispose of registrations.values()) void dispose();
    throw error;
  }
  const timer = setInterval(()=>{ void sync(); },20000);
  timer.unref();
  const services = {
    users:1, read, sync,
    file:type=>type==='core' ? core : registered(type),
    recentVerification:(account,limit) => ['core','rewards','challenge']
      .flatMap(type=>read(files[type],db=>recentVerificationRows(db,account,{limit,now:Date.now()}))??[]),
    history: (account,options) => read(files.history,db=>{
      if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='history_operation'").get()) return [];
      return readVerificationHistory(db,account,{...options,now:Date.now()});
    }) ?? [],
    async dispose() {
      if (--services.users>0) return;
      stopped=true;clearInterval(timer);
      await relay;
      for (const db of readers.values()) db.close();
      if (core) closeSQLiteUsageStorage(usage);
      if (registrations.has('business')) closeBusinessLedger(dir);
      await Promise.all([...registrations.values()].map(close=>close()));
      directories.delete(dir);
    },
  };
  directories.set(dir,services);
  return handle(services);
}

function handle(services) {
  let closed = false;
  return { ...services, async close() {
    if (closed) return;
    closed = true;
    await services.dispose();
  } };
}
