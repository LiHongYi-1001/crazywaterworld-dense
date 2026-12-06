import fs from 'node:fs';
import path from 'node:path';
import { exactAutomationId } from './automation-policy.mjs';
import { isSQLiteUsageMarker, closeSQLiteUsageStorage, connectUsageSQLite, sqliteLedgerPath, usageSQLiteMetadata,
  usageFleetKeyIndexesReady, usagePlanningKeyIndexesReady, usageScopeKeyIndexReady } from './usage-ledger-sqlite.mjs';
import { closeUsageShardWriters, ensureUsageShardWriter, holdUsageShardWriters, listUsageShardFiles, resolveUsageShardFile,
  usageShardDirectory, usageShardKey, usageShardManifest } from './usage-ledger-shards.mjs';
import { businessLedgerDatabase,businessLedgerMarker,closeBusinessLedger,closeScopedBusinessLedgers } from './business-ledger-store.mjs';
import { claimTenantStorage,tenantAccountDirectory,tenantAccounts,tenantLayout,tenantOwner } from './tenant-data.mjs';
import { resolveTenantVerification,verifyTenantVerificationFile } from './tenant-verification.mjs';
import { sqliteWriterRegistered, registerSQLiteWriter, writeSQLite } from './sqlite-writers.mjs';
import { readJson } from './json-store.mjs';
import { readUnresolvedVerification,readVerificationOperation,recentVerificationRows,verificationHistoryRows,verificationKinds,hasVerificationTable,usesVerificationGuard,readVerificationGuardKeys,verificationTrimReady } from './verification-db.mjs';
import { readVerificationHistory, usageHistoryIndexesReady, usageHistoryTrimReady, verificationHistoryTrimReady } from './verification-history.mjs';

const bindings = new WeakMap();
const directories = new Map();
const chunkSize = 350;
const readerIdleMs = 60_000;
const maxReaders = 32;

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
    find: id => binding.ledgers.read(file,db=>readVerificationOperation(db,{...owner,scope,id})),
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
  const closeReader = target => {
    const cached = readers.get(target);
    readers.delete(target);
    cached?.db.close();
  };
  const reader = target => {
    if (!target) return null;
    const shard = shardDirectory && path.dirname(path.dirname(target))===shardDirectory;
    const stat = fs.statSync(target,{bigint:true,throwIfNoEntry:false});
    if (!stat) {
      closeReader(target);
      if (shard) throw Error('用量分库缺失，已停止当前账本操作');
      return null;
    }
    const identity = stat.dev + ':' + stat.ino;
    const cached = readers.get(target);
    if (cached?.identity === identity) {
      cached.usedAt = performance.now();
      readers.delete(target);
      readers.set(target,cached);
      return cached;
    }
    if (cached) closeReader(target);
    if (readers.size >= maxReaders) closeReader(readers.keys().next().value);
    const db = connectUsageSQLite(target,{readOnly:true});
    try {
      if (tenantPaths.has(target)) verifyTenantVerificationFile(target,db);
      if (shard) {
        const meta = usageSQLiteMetadata(db,'migration');
        if (meta?.id!==layout.migrationId || meta.phase!=='active' || meta.schemaVersion!==1 ||
            meta.accountHash!==path.basename(path.dirname(target))) throw Error('用量分库与索引不一致，已停止当前账本操作');
      }
    } catch (error) { db.close(); throw error; }
    const entry = {db,identity,usedAt:performance.now()};
    readers.set(target,entry);
    return entry;
  };
  const read = (target,work) => {
    const entry = reader(target);
    return entry ? work(entry.db) : null;
  };
  function releaseIdleReaders() {
    const cutoff = performance.now() - readerIdleMs;
    for (const [target,{usedAt}] of readers) if (usedAt <= cutoff) closeReader(target);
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
    // 跨轮复用只读连接。每条查询同步取完，等待写线程时不保留读事务。
    const inspect = read;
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
        if (stopped) return;
        const source = reader(target);
        if (!source) return;
        const version = (source.versionQuery ??= source.db.prepare('PRAGMA data_version')).get().data_version;
        let through = cursor(history,name) ?? baseline;
        const memoKey = JSON.stringify([name,account]);
        const last = source.projected?.get(memoKey);
        if (!Number.isSafeInteger(version) || last?.version !== version || last.through !== through || last.history !== history) {
          let drained = false;
          for (let iteration=0; iteration<6 && !stopped; iteration++) {
            const rows = inspect(target,db=>hasVerificationTable(db)?verificationHistoryRows(db,through,chunkSize,account):[]) ?? [];
            if (!rows.length) { drained=true; break; }
            if (shardKey && (usageShardKey(rows[0].account)!==shardKey || rows.some(row=>row.account!==rows[0].account)))
              throw Error('核验流水与分库账号不一致，已停止当前账本同步');
            history??=accountFiles(account,true).history;
            registered('history','history',history);
            await writeSQLite(history,'history-project',{source:name,rows,now:Date.now()});
            through = rows.at(-1).seq;
            if (rows.length<chunkSize) { drained=true; break; }
          }
          // 只记已排空且已提交游标的视图。读取前取版本，期间新提交会在下一轮失效。
          if (drained && !stopped && readers.get(target) === source && Number.isSafeInteger(version))
            (source.projected ??= new Map()).set(memoKey,{version,through,history});
        }
        // 即使数据库版本没变，记录或防重键也可能刚到保留期限。
        const trim = {now:Date.now(),through,account};
        if (!stopped && inspect(target,db=>verificationTrimReady(db,trim))) {
          if (!sqliteWriterRegistered(target)) ensureWriter?.();
          if (sqliteWriterRegistered(target)) await writeSQLite(target,'verification-trim',trim);
        }
      };
      const trimUsage = async (target, ensureWriter) => {
        const trim = {now:Date.now()};
        const ready = db=>usageHistoryTrimReady(db,trim);
        const plan = inspect(target,db=>{
          const index = !usageHistoryIndexesReady(db);
          return {index,trim:!index && ready(db),fleetIndex:!usageFleetKeyIndexesReady(db),
            scopeIndex:!usageScopeKeyIndexReady(db) || !usagePlanningKeyIndexesReady(db)};
        });
        if (!plan?.index && !plan?.trim && !plan?.fleetIndex && !plan?.scopeIndex) return;
        ensureWriter?.();
        if (plan.fleetIndex) {
          // 只由现有写线程补舰队索引，不借此切换日志模式或开启无到期清理。
          try { await writeSQLite(target,'usage-fleet-index'); }
          catch (error) { warn(error.message); }
          if (stopped) return;
        }
        if (plan.scopeIndex) {
          // 与舰队索引一样，只在旧分库的已注册单写者上补范围和规划索引。
          try { await writeSQLite(target,'usage-scope-index'); }
          catch (error) { warn(error.message); }
          if (stopped) return;
        }
        if (plan.index) {
          await writeSQLite(target,'usage-index');
          if (stopped || !inspect(target,ready)) return;
        } else if (!plan.trim) return;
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
        try {
          const target = shardTarget(leaf);
          const ensureWriter = ()=>ensureUsageShardWriter(leaf);
          await trimUsage(target,ensureWriter);
          const key = path.basename(path.dirname(leaf));
          const entry = byHash.get(key);
          if (tenant && !entry) continue; // 未确认归属的源流水仍保留在原分库。
          const history=tenant ? accountFiles(entry.account,false,entry.owner)?.history : centralHistory;
          const baseline = Object.hasOwn(layout.shardStates,key) ? cursor(history,'verification-core') ?? 0 : 0;
          await project(`verification-core:${layout.migrationId}:${key}`,target,{history,baseline,shardKey:key,account:entry?.account,ensureWriter});
        } catch (error) { warn(error.message); }
      }
      if (!tenant) {
        for (const type of ['rewards','challenge'])
          await project('verification-'+type,files[type],{ensureWriter:()=>registered(type)});
        await trimHistory(centralHistory);
        return;
      }
      for (const {account,owner} of assigned) {
        if (stopped) return;
        try {
          let targets=accountFiles(account,false,owner);
          if (core) {
            await project('verification-core',core,{history:targets?.history,account});
            targets=accountFiles(account,false,owner);
          }
          if (!targets) continue;
          for (const type of ['rewards','challenge'])
            await project('verification-'+type,targets[type],{history:targets.history,account,ensureWriter:()=>registered(type,type,targets[type])});
          await trimHistory(targets.history);
        } catch (error) { warn(error.message); }
      }
    })().catch(error=>warn(error.message)).finally(()=>{ relay=null; });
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
        closeReader(file);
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
      for (const file of readers.keys()) closeReader(file);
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
