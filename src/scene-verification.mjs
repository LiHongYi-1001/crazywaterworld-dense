import fs from 'node:fs';
import path from 'node:path';
import { exactAutomationId } from './automation-policy.mjs';
import { isSQLiteUsageMarker, closeSQLiteUsageStorage, connectUsageSQLite, sqliteLedgerPath, usageSQLiteMetadata } from './usage-ledger-sqlite.mjs';
import { closeUsageShardWriters, ensureUsageShardWriter, holdUsageShardWriters, listUsageShardFiles, resolveUsageShardFile,
  usageShardDirectory, usageShardKey, usageShardManifest } from './usage-ledger-shards.mjs';
import { businessLedgerDatabase,businessLedgerMarker,closeBusinessLedger,closeScopedBusinessLedgers } from './business-ledger-store.mjs';
import { claimTenantStorage,tenantAccountDirectory,tenantAccounts,tenantLayout,tenantOwner } from './tenant-data.mjs';
import { resolveTenantVerification,verifyTenantVerificationFile } from './tenant-verification.mjs';
import { sqliteWriterRegistered, registerSQLiteWriter, writeSQLite } from './sqlite-writers.mjs';
import { readJson } from './json-store.mjs';
import { readUnresolvedVerification,recentVerificationRows,verificationHistoryRows,verificationKinds,hasVerificationTable,usesVerificationGuard,readVerificationGuardKeys,verificationTrimReady } from './verification-db.mjs';
import { readVerificationHistory, usageHistoryIndexesReady, usageHistoryTrimReady, verificationHistoryTrimReady } from './verification-history.mjs';

const bindings = new WeakMap();
const directories = new Map();
const chunkSize = 350;
const readerIdleMs = 60_000;

export function bindSceneVerification(client, services) { bindings.set(client, services); }
export function boundUsageLedger(client) { return bindings.get(client)?.usage?.(); }
export function boundMailAttachmentsOnly(client) { return bindings.get(client)?.mailAttachmentsOnly?.()===true; }

// 独立 CLI 邮件入口按需打开同一奖励分库；其他命令及其他分库无需启动写线程。
export function bindCliMail(client, {directory,account,player,mailAttachmentsOnly}) {
  const layout=tenantLayout(directory);
  const guard=layout ? claimTenantStorage(directory) : null;
  let release,db;
  bindSceneVerification(client,{account,player,mailAttachmentsOnly,only:'mail',ledgers:{
    file(_backend,{readOnly}={}){
      const owner=layout ? tenantOwner(directory,account) : null;
      if (layout && !owner) throw Error('游戏账号归属未确认，不能写入隔离核验账本');
      const target=layout
        ? resolveTenantVerification(directory,owner,account,{create:!readOnly})?.rewards
        : path.join(directory,'reward-verification.sqlite');
      if (!target) return null;
      if (layout && !db) {
        const candidate=connectUsageSQLite(target,{readOnly:true});
        try { verifyTenantVerificationFile(target,candidate); }
        catch (error) { candidate.close(); throw error; }
        db=candidate;
      }
      if(!readOnly)release??=registerSQLiteWriter(target,'rewards');
      return target;
    },
    read(file,work){
      if(!fs.existsSync(file))return null;
      db??=connectUsageSQLite(file,{readOnly:true});
      return work(db);
    },
  }});
  return async()=>{
    bindings.delete(client);
    try { db?.close();await release?.(); }
    finally { guard?.release(); }
  };
}

export function sceneVerification(client, kind, scope, origin = '挂机', {readOnly=false} = {}) {
  const binding = bindings.get(client);
  if (!binding || binding.only && binding.only!==kind) return null;
  const player = binding.player();
  const world = exactAutomationId(player?.worldId), actor = exactAutomationId(player?.playerId);
  if (!world || !actor) throw Error('核验前须确认当前区服及角色');
  const owner = { account:binding.account, world, player:actor, kind };
  const backend = verificationKinds[kind]?.[0];
  const file = binding.ledgers.file(backend,{readOnly,account:owner.account});
  if (!file) return null;
  const same = () => binding.player() === player && exactAutomationId(player.worldId) === world
    && exactAutomationId(player.playerId) === actor;
  const transition = (ticket,status,evidence) => ticket
    ? writeSQLite(file,'verification-transition',{...owner,id:ticket.id,status,evidence,at:Date.now()})
    : Promise.resolve();
  const view = {
    world,player:actor,
    pending: () => binding.ledgers.read(file,db=>readUnresolvedVerification(db,{...owner,scope})) ?? [],
    handled: guardKey => binding.ledgers.read(file,db=>hasVerificationTable(db)
      && usesVerificationGuard(db,{...owner,guardKey,at:Date.now()})) ?? false,
    handledKeys: keys => binding.ledgers.read(file,db=>readVerificationGuardKeys(db,{...owner,keys,at:Date.now()})) ?? [],
  };
  if (readOnly) return view;
  return {
    ...view,
    isCurrent:same,
    ...(kind === 'mail' ? { batch(entries) {
      if (!entries.length) return Promise.resolve([]);
      return writeSQLite(file,'verification-mail-batch',{...owner,source:origin,at:Date.now(),entries});
    }} : {}),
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

export function startSceneLedgers(directory, warn = () => {}, {ownerOf} = {}) {
  fs.mkdirSync(directory,{recursive:true});
  const dir = fs.realpathSync(directory);
  const shared = directories.get(dir);
  if (shared) { shared.users++; return handle(shared); }
  const usage = path.join(dir,'automation-usage.json'), business = businessLedgerDatabase(dir);
  const layout = usageShardManifest(usage);
  const tenant = tenantLayout(dir);
  const ownerFor = ownerOf ?? (account=>tenantOwner(dir,account));
  const shardDirectory = layout && usageShardDirectory(usage,layout.migrationId);
  const core = !layout && isSQLiteUsageMarker(readJson(usage,null)) && fs.existsSync(sqliteLedgerPath(usage))
    ? sqliteLedgerPath(usage) : null;
  const files = {core,business,rewards:path.join(dir,'reward-verification.sqlite'),
    challenge:path.join(dir,'challenge-verification.sqlite'),history:path.join(dir,'verification-history.sqlite')};
  const registrations = new Map(), readers = new Map();
  const tenantPaths = new Set();
  const registered = (type, writerKind = type, target = files[type]) => {
    if (target && !registrations.has(target)) registrations.set(target,registerSQLiteWriter(target,writerKind));
    return target;
  };
  const read = (target, work, retain = true, sweepReaders) => {
    if (!target) return null;
    const shard = shardDirectory && path.dirname(path.dirname(target))===shardDirectory;
    if (!fs.existsSync(target)) {
      if (shard) throw Error('用量分库缺失，已停止当前账本操作');
      return null;
    }
    const sweepDb = sweepReaders?.get(target);
    if (sweepDb) return work(sweepDb);
    const cached = readers.get(target);
    if (cached) {
      if (retain) cached.usedAt = performance.now();
      return work(cached.db);
    }
    const db = connectUsageSQLite(target,{readOnly:true});
    try {
      if (tenantPaths.has(target)) verifyTenantVerificationFile(target,db);
      if (shard) {
        const meta = usageSQLiteMetadata(db,'migration');
        if (meta?.id!==layout.migrationId || meta.phase!=='active' || meta.schemaVersion!==1 ||
            meta.accountHash!==path.basename(path.dirname(target))) throw Error('用量分库与索引不一致，已停止当前账本操作');
      }
    } catch (error) { db.close(); throw error; }
    if (retain) readers.set(target,{db,usedAt:performance.now()});
    else if (sweepReaders) sweepReaders.set(target,db);
    else { try { return work(db); } finally { db.close(); } }
    return work(db);
  };
  function releaseIdleReaders() {
    const cutoff = performance.now() - readerIdleMs;
    for (const [target,{db,usedAt}] of readers) {
      if (usedAt > cutoff) continue;
      db.close();
      readers.delete(target);
    }
  }
  const shardTarget = leaf => {
    if (path.dirname(path.dirname(leaf))!==shardDirectory) throw Error('用量分库索引已变化，请重新启动检查');
    return sqliteLedgerPath(leaf);
  };
  const coreFile = (account, readOnly) => {
    if (!layout) return core;
    const leaf = resolveUsageShardFile(usage,account,{create:!readOnly});
    if (!leaf) return null;
    const target = shardTarget(leaf);
    if (!readOnly) {
      read(target,()=>{});
      ensureUsageShardWriter(leaf);
    }
    return target;
  };
  function accountFiles(account,create,owner=ownerFor(account)) {
    if (!owner) throw Error('游戏账号归属未确认，无法打开隔离核验账本');
    const targets=resolveTenantVerification(dir,owner,account,{create});
    for (const file of Object.values(targets??{})) tenantPaths.add(file);
    return targets;
  }
  function scopedFile(type,account,readOnly) {
    const target=accountFiles(account,!readOnly)?.[type];
    if (!target || readOnly) return target;
    read(target,()=>{});
    return registered(type,type,target);
  }
  let relay = null, stopped = false;
  async function sync() {
    if (relay || stopped) return relay;
    const sweepReaders = new Map();
    // 同轮复用连接，查询都同步取完结果，等待写线程期间不持有读事务。
    const inspect = (target,work) => read(target,work,false,sweepReaders);
    const closeInspection = target => {
      const db = sweepReaders.get(target);
      sweepReaders.delete(target);
      db?.close();
    };
    relay = (async () => {
      releaseIdleReaders();
      const shards = layout ? listUsageShardFiles(usage) : [];
      if (!tenant && !core && !shards.length && !['rewards','challenge','history'].some(type=>fs.existsSync(files[type]))) return;
      const centralHistory = tenant ? null : files.history;
      const cursor = (history,name) => inspect(history,db=>{
        if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='history_cursor'").get()) return undefined;
        return db.prepare('SELECT seq FROM history_cursor WHERE source=?').get(name)?.seq;
      });
      const project = async (name,target,{history=centralHistory,baseline=0,shardKey,account,ensureWriter}={}) => {
        if (!target || !fs.existsSync(target) || stopped) return;
        let through = cursor(history,name) ?? baseline;
        for (let iteration=0; iteration<6 && !stopped; iteration++) {
          const rows = inspect(target,db=>hasVerificationTable(db)?verificationHistoryRows(db,through,chunkSize,account):[]) ?? [];
          if (!rows.length) break;
          if (shardKey && (usageShardKey(rows[0].account)!==shardKey || rows.some(row=>row.account!==rows[0].account)))
            throw Error('核验流水与分库账号不一致，已停止当前账本同步');
          history??=accountFiles(account,true).history;
          registered('history','history',history);
          await writeSQLite(history,'history-project',{source:name,rows,now:Date.now()});
          through = rows.at(-1).seq;
          if (rows.length<chunkSize) break;
        }
        const trim = {now:Date.now(),through,account};
        if (!stopped && inspect(target,db=>verificationTrimReady(db,trim))) {
          if (!sqliteWriterRegistered(target)) ensureWriter?.();
          if (sqliteWriterRegistered(target)) await writeSQLite(target,'verification-trim',trim);
        }
      };
      const trimUsage = async (target, ensureWriter) => {
        const trim = {now:Date.now()};
        const ready = db=>usageHistoryTrimReady(db,trim);
        const plan = inspect(target,db=>usageHistoryIndexesReady(db) ? {trim:ready(db)} : {index:true});
        if (!plan?.index && !plan?.trim) return;
        ensureWriter?.();
        if (plan.index) {
          await writeSQLite(target,'usage-index');
          if (stopped || !inspect(target,ready)) return;
        }
        await writeSQLite(target,'usage-trim',trim);
      };
      const trimHistory = async target => {
        const trim = {now:Date.now()};
        if (stopped || !inspect(target,db=>verificationHistoryTrimReady(db,trim))) return;
        registered('history','history',target);
        await writeSQLite(target,'history-trim',trim);
      };
      if (core && !stopped) {
        await trimUsage(core);
        if (!tenant) await project('verification-core',core);
      }
      const assigned = tenant ? tenantAccounts(dir) : [];
      const byHash = new Map(assigned.map(entry=>[usageShardKey(entry.account),entry]));
      for (const leaf of shards) {
        if (stopped) return;
        let target;
        try {
          target = shardTarget(leaf);
          const ensureWriter = ()=>ensureUsageShardWriter(leaf);
          await trimUsage(target,ensureWriter);
          const key = path.basename(path.dirname(leaf));
          const entry = byHash.get(key);
          if (tenant && !entry) continue; // 未确认归属的源流水仍保留在原分库。
          const history=tenant ? accountFiles(entry.account,false,entry.owner)?.history : centralHistory;
          const baseline = Object.hasOwn(layout.shardStates,key) ? cursor(history,'verification-core') ?? 0 : 0;
          await project(`verification-core:${layout.migrationId}:${key}`,target,{history,baseline,shardKey:key,account:entry?.account,ensureWriter});
        } catch (error) { warn(error.message); }
        finally { closeInspection(target); }
      }
      if (!tenant) {
        for (const type of ['rewards','challenge'])
          await project('verification-'+type,files[type],{ensureWriter:()=>registered(type)});
        await trimHistory(centralHistory);
        return;
      }
      for (const {account,owner} of assigned) {
        if (stopped) return;
        let targets;
        try {
          targets=accountFiles(account,false,owner);
          if (core) {
            await project('verification-core',core,{history:targets?.history,account});
            targets=accountFiles(account,false,owner);
          }
          if (!targets) continue;
          for (const type of ['rewards','challenge'])
            await project('verification-'+type,targets[type],{history:targets.history,account,ensureWriter:()=>registered(type,type,targets[type])});
          await trimHistory(targets.history);
        } catch (error) { warn(error.message); }
        finally { for (const file of Object.values(targets??{})) closeInspection(file); }
      }
    })().catch(error=>warn(error.message)).finally(()=>{
      relay=null;
      for (const target of sweepReaders.keys()) closeInspection(target);
    });
    return relay;
  }
  try {
    if (layout) holdUsageShardWriters(usage);
    if (core) registered('core','usage');
    if (!tenant && readJson(businessLedgerMarker(dir),null) && fs.existsSync(business)) registered('business');
    if (!tenant) for (const type of ['rewards','challenge']) if (fs.existsSync(files[type])) registered(type);
  } catch (error) {
    for (const dispose of registrations.values()) void dispose();
    if (layout) void closeUsageShardWriters(usage);
    throw error;
  }
  const timer = setInterval(()=>{ void sync(); },20000);
  timer.unref();
  const services = {
    users:1, read, sync,
    async releaseForTransfer(owner,accounts) {
      if (!tenant) return;
      await relay;
      const paths=new Set(accounts.map(account=>tenantAccountDirectory(dir,owner,account)));
      for (const file of [...tenantPaths]) {
        if (!paths.has(path.dirname(file))) continue;
        readers.get(file)?.db.close();readers.delete(file);
        const close=registrations.get(file);
        if (close) {await close();registrations.delete(file);}
        tenantPaths.delete(file);
      }
    },
    file:(type,{readOnly=false,account}={})=>type==='core' ? coreFile(account,readOnly)
      : tenant ? scopedFile(type,account,readOnly) : readOnly ? files[type] : registered(type),
    recentVerification:(account,limit) => [coreFile(account,true),...['rewards','challenge'].map(type=>tenant ? scopedFile(type,account,true) : files[type])]
      .flatMap(file=>read(file,db=>recentVerificationRows(db,account,{limit,now:Date.now()}))??[]),
    history: (account,options) => read(tenant ? scopedFile('history',account,true) : files.history,db=>{
      if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='history_operation'").get()) return [];
      return readVerificationHistory(db,account,{...options,now:Date.now()});
    }) ?? [],
    async dispose() {
      if (--services.users>0) return;
      stopped=true;clearInterval(timer);
      await relay;
      for (const {db} of readers.values()) db.close();
      readers.clear();
      if (core) closeSQLiteUsageStorage(usage);
      if (registrations.has(files.business)) closeBusinessLedger(dir);
      try {
        const closed=await Promise.allSettled([
          ...[...registrations.values()].map(close=>close()),
          layout && closeUsageShardWriters(usage),
          tenant && closeScopedBusinessLedgers(dir),
        ]);
        const failure=closed.find(result=>result.status==='rejected');
        if (failure) throw failure.reason;
      } finally { directories.delete(dir); }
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
