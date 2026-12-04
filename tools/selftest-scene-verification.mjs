import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { atomicJson } from '../src/json-store.mjs';
import { activateUsageLedgerSQLite, prepareUsageLedgerSQLite, rollbackUsageLedgerSQLite } from '../src/usage-ledger-migration.mjs';
import { activateUsageLedgerShards, prepareUsageLedgerShards } from '../src/usage-ledger-shard-migration.mjs';
import { resolveUsageShardFile, usageShardKey, usageShardManifest } from '../src/usage-ledger-shards.mjs';
import { migrateBusinessLedgers } from '../src/business-ledger-migration.mjs';
import { withLedgerLock, readLedgerJson, writeLedgerJson } from '../src/business-ledger-store.mjs';
import { createUsageLedger } from '../src/automation-settings.mjs';
import { closeSQLiteUsageStorage, connectUsageSQLite, sqliteLedgerPath, usageSQLiteTransaction } from '../src/usage-ledger-sqlite.mjs';
import { bindSceneVerification, sceneVerification, startSceneLedgers } from '../src/scene-verification.mjs';
import { writeSQLite, registerSQLiteWriter, sqliteWriterRegistered } from '../src/sqlite-writers.mjs';
import { verificationKinds, readUnresolvedVerification, historyCutoff, trimVerification } from '../src/verification-db.mjs';
import { initialiseUsageHistoryIndex, trimUsageHistory, trimVerificationHistory } from '../src/verification-history.mjs';
import { rebuildVerificationHistory } from '../src/verification-history-migration.mjs';
import { claimMail } from '../src/mail.mjs';
import { settleFleetSnapshot } from '../src/fleet-settlement.mjs';
import { runWorld } from '../src/world.mjs';
import { reconcileBuildingFinishes } from '../src/building-finish.mjs';
import { formatLoopStep } from '../src/loop.mjs';

const parent = fs.realpathSync(os.tmpdir());
const directory = fs.mkdtempSync(path.join(parent,'cw-scene-verification-'));
const coreFile = path.join(directory,'automation-usage.json');
const businessFile = path.join(directory,'guild-mutual-history.json');
const corePath = sqliteLedgerPath(coreFile);
const clock = Date.now();
const hour = 3600000;
const account = 'test-account';
const role = { worldId:'23',playerId:'9007199254740913' };
const owner = { account,world:role.worldId,player:role.playerId };
const warnings = [];
const open = () => startSceneLedgers(directory,warning=>warnings.push(warning));
const makeUsage = now => createUsageLedger(account,{file:coreFile,now:()=>now});
const read = (file,work) => {
  const db = connectUsageSQLite(file,{readOnly:true});
  try { return work(db); } finally { db.close(); }
};
let ledgers, oldWriter, reader, outsideClaim;

try {
  atomicJson(coreFile,{version:1,accounts:{}});
  prepareUsageLedgerSQLite(coreFile);
  activateUsageLedgerSQLite(coreFile);
  migrateBusinessLedgers(directory);
  oldWriter = connectUsageSQLite(corePath);
  initialiseUsageHistoryIndex(oldWriter);
  oldWriter.exec('BEGIN IMMEDIATE');
  ledgers = open();
  await ledgers.sync();
  assert(!fs.existsSync(path.join(directory,'verification-history.sqlite')));
  assert.throws(()=>usageSQLiteTransaction(oldWriter,true,()=>{}),/专用线程/);
  assert.throws(()=>connectUsageSQLite(corePath),/专用线程/);
  assert.throws(()=>registerSQLiteWriter(corePath,'challenge'),/路由冲突/);
  assert.equal(await writeSQLite(corePath,'usage-trim',{now:clock}),0);
  assert.equal(await writeSQLite(corePath,'verification-trim',{now:clock,through:0}),0);
  await assert.rejects(writeSQLite(corePath,'verification-prepare',{
    ...owner,kind:'declareWar',scope:'lock-probe',at:clock,facts:{request:'TestRequest'},
  }),error=>error.code==='SQLITE_BUSY'||error.code==='USAGE_LEDGER_BUSY');
  oldWriter.exec('ROLLBACK');
  outsideClaim = registerSQLiteWriter(path.join(directory,'independent.sqlite'),'rewards');
  await outsideClaim();
  outsideClaim = null;
  oldWriter.close();oldWriter=null;

  // 同一库内串行提交，其他库可并行完成。账号和完整角色标识一并参与查重。
  const prepared = await Promise.all(Object.entries(verificationKinds).map(async ([kind,[name]]) => {
    const file = ledgers.file(name);
    const input = { ...owner,kind,scope:'flow:'+kind,at:clock,facts:{request:'TestRequest',target:kind,source:'隔离测试'} };
    const ticket = await writeSQLite(file,'verification-prepare',input);
    const repeated = await Promise.allSettled([writeSQLite(file,'verification-prepare',input)]);
    assert.equal(repeated[0].reason?.code,'VERIFICATION_PENDING');
    assert.equal(repeated[0].reason?.notSent,true);
    return {file,input,ticket};
  }));
  await Promise.all(prepared.map(({file,input,ticket})=>writeSQLite(file,'verification-transition',{
    ...input,...ticket,status:'unknown',evidence:{source:'模拟无回包'},at:clock+1,
  })));
  const [first] = prepared;
  const other = {...first.input,player:'9007199254740914'};
  const independent = await writeSQLite(first.file,'verification-prepare',other);
  await assert.rejects(writeSQLite(first.file,'verification-transition',{
    ...first.input,id:independent.id,status:'confirmed',at:clock+2,
  }),/不属于当前角色/);

  // 保持旧用量和业务接口走各自的写线程，读事务取旧快照。
  const old = clock-72*hour;
  const usage = makeUsage(old);
  const spend = usage.reserve({diamonds:11},{diamonds:30},{},{uniqueKey:'old-confirmed',details:{kind:'baseSpend',quotedDiamonds:11}});
  usage.confirm({...spend,beforeSend:()=>true},{diamonds:9},{observation:'旧流水'});
  const hold = usage.reserve({diamonds:17},{diamonds:30},{},{uniqueKey:'old-pending',details:{kind:'baseSpend',quotedDiamonds:17}});
  const cityKey = `cityMove:${role.worldId}:1`;
  const details = {kind:'cityMove',worldId:role.worldId,playerId:role.playerId,buildingId:'1远征船',cityId:28,fromCityId:13,quotedPetrol:300};
  usage.confirm(usage.reserve({},{},{},{uniqueKey:cityKey,details}));
  withLedgerLock(businessFile,()=>{
    writeLedgerJson(businessFile,{version:1,accounts:{}});
    assert.equal(readLedgerJson(businessFile,null).version,1);
  });
  assert.equal(readLedgerJson(businessFile,null).version,1);
  reader=connectUsageSQLite(corePath,{readOnly:true});
  reader.exec('BEGIN');
  const count=reader.prepare('SELECT COUNT(*) n FROM ledger_event');
  const initial=count.get().n;
  const live=makeUsage(clock);
  assert.equal(live.pendingCounters().diamonds,17);
  const transfer=live.reserve({},{},{},{uniqueKey:'new-event'});
  live.confirm(transfer);
  assert.equal(count.get().n,initial);
  assert.equal(read(corePath,db=>db.prepare('SELECT COUNT(*) n FROM ledger_event').get().n),initial+2);
  reader.close();reader=null;
  const speed=live.reserve({diamonds:10},{},{},{uniqueKey:'city-speed:23:1',
    details:{kind:'cityWarSpeed',worldId:role.worldId,playerId:role.playerId,buildingId:'1远征船',cost:10,repair:true}});
  live.confirm(speed,{diamonds:9},{observation:'维修状态和钻石回读'});

  // 有效防重键超过 48 小时，保留键并删除已结束的详情。
  const rewardFile=ledgers.file('rewards');
  const recentFile=ledgers.file('challenge');
  const oldReward={...owner,kind:'orderReward',scope:'test-reward',at:old,
    guardKey:'old-tier',guardUntil:clock+hour,facts:{request:'TestReward',target:'档位'}};
  const reward=await writeSQLite(rewardFile,'verification-prepare',oldReward);
  await writeSQLite(rewardFile,'verification-transition',{...oldReward,...reward,status:'confirmed',at:old+hour});
  const longBattle={...owner,kind:'mainline',scope:'test-long',at:old,facts:{request:'TestStage'}};
  const late=await writeSQLite(recentFile,'verification-prepare',longBattle);
  await writeSQLite(recentFile,'verification-transition',{...longBattle,...late,status:'confirmed',at:clock-hour});
  assert.equal(live.consumptionReport({after:historyCutoff(clock)}).events.some(row=>row.operationId===spend.id),false);
  assert.equal(live.consumptionReport({after:historyCutoff(clock)}).events.some(row=>row.operationId===hold.id),true);
  await ledgers.sync();
  assert.deepEqual(warnings,[]);
  const history=()=>ledgers.history(account,{limit:100});
  assert(!history().some(row=>row.operationId===reward.id||row.operationId===spend.id));
  assert(history().some(row=>row.operationId===late.id&&row.phase==='prepared'));
  assert(!history().some(row=>row.operationId===hold.id||row.uniqueKey===cityKey));
  assert(live.consumptionReport({after:historyCutoff(clock)}).events.some(row=>row.uniqueKey===cityKey&&row.phase==='confirmed'));
  assert(!live.consumptionEvents().some(row=>row.operationId===spend.id));
  assert.equal(live.consumptionEvents({scope:'diamond'}).find(row=>row.operationId===speed.id&&row.phase==='confirmed')?.business.actualCost.count,9);
  assert(!ledgers.history(account,{scope:'diamond',limit:20}).some(row=>row.operationId===speed.id));
  assert.equal(read(ledgers.file('history'),db=>db.prepare("SELECT COUNT(*) n FROM history_event WHERE source='usage'").get().n),0);
  assert.equal(read(rewardFile,db=>db.prepare('SELECT COUNT(*) n FROM verification_operation WHERE id=?').get(reward.id).n),0);
  await assert.rejects(writeSQLite(rewardFile,'verification-prepare',{...oldReward,at:clock}),{code:'VERIFICATION_DUPLICATE'});
  // An old pending operation and an effective guard must not turn cleanup into a write.
  const assertIdleTrim = (file,trim) => read(file,db=>{
    const noWrites = {prepare:sql=>db.prepare(sql),exec:()=>assert.fail('无到期记录时开启了事务')};
    assert.equal(trim(noWrites,{now:clock,through:Number.MAX_SAFE_INTEGER}),0);
  });
  assertIdleTrim(corePath,trimUsageHistory);
  assertIdleTrim(rewardFile,trimVerification);
  assertIdleTrim(ledgers.file('history'),trimVerificationHistory);

  // 重启保留已有未决，且仅在匹配舰队轨迹时记录两段航程。
  await ledgers.close();ledgers=open();
  assert.equal(read(first.file,db=>readUnresolvedVerification(db,first.input)[0].status),'unknown');
  assert.equal(live.keyRecord('old-pending').id,hold.id);
  const now=Math.floor(clock/1000);
  const fleet={buildingId:details.buildingId,durability:2250,state:2,startCityId:13,targetCityId:28,moveStartTs:now-20};
  const checkFleet=(observed,seconds=now)=>settleFleetSnapshot(live,{...role,fleets:[observed],now:seconds,kinds:['cityMove']});
  checkFleet(fleet);
  checkFleet({...fleet,state:2,startCityId:28,targetCityId:13,moveStartTs:now+5},now+10);
  checkFleet({...fleet,state:1,cityId:13,targetCityId:0,curGridIdx:0},now+15);
  await ledgers.sync();
  const journeys=live.consumptionEvents({after:historyCutoff(clock)}).filter(row=>row.uniqueKey===cityKey);
  assert.deepEqual([journeys.find(row=>row.phase==='outbound')?.business.fromCityId,
    journeys.find(row=>row.phase==='returning')?.business.cityId],[13,13]);
  assert.equal(journeys.find(row=>row.phase==='returning')?.business.fromCityId,28);
  assert.equal(journeys.find(row=>row.phase==='returning')?.business.flightAt,now+5);
  assert.equal(journeys.filter(row=>row.phase==='returned').length,1);

  // 从真实邮件入口模拟丢包，下一次启动使用新客户端，靠邮箱读回结算。
  const client={connected:true};
  const mailRole={ ...role,playerId:'9007199254740947' };
  let sends=0, received=false;
  const setup=instance=>{
    instance.request=async request=>{
      assert.equal(request,'EmailBoxRequest');
      return {total:1,email:[{emailId:'9007199254740973',status:received?1:2,got:received,attachment:{}}]};
    };
    instance.sendWatch=async request=>{assert.equal(request,'QuickGotReadEmailRequest');sends++;throw Error('模拟无回包');};
    bindSceneVerification(instance,{account,player:()=>mailRole,ledgers});
  };
  setup(client);
  assert.equal((await claimMail(client)).status,'unknown');
  await ledgers.close();ledgers=open();
  const newClient={connected:true};setup(newClient);
  assert.equal(sceneVerification(newClient,'mail','mail:9007199254740973').pending().length,1);
  assert.equal((await claimMail(newClient)).status,'waiting');
  received=true;
  assert.equal((await claimMail(newClient)).status,'confirmed');
  assert.equal(sends,1);
  await ledgers.sync();
  assert.deepEqual(warnings,[]);
  assert(history().some(row=>row.business?.action==='邮件附件'&&row.business.evidence==='邮箱列表回读'));
  assert.throws(()=>rebuildVerificationHistory(directory), /已有写入线程/);
  const historyFile = ledgers.file('history');
  const pirateKey = 'old-pirate-win';
  const pirate = usage.reserve({},{},{},{uniqueKey:pirateKey,details:{kind:'pirateFirst',outcome:'won',battleAt:Math.floor(old/1000)}});
  usage.confirm(pirate);
  const legacy = read(corePath,db=>db.prepare('SELECT seq,operation,payload FROM ledger_event WHERE operation IN (?,?) ORDER BY seq').all(pirate.id,speed.id));
  assert.equal(await writeSQLite(corePath,'usage-trim',{now:clock}),1);
  await ledgers.close();ledgers=null;
  const protect = () => read(corePath,db=>['ledger_key','ledger_pending','ledger_counter'].map(table=>db.prepare(`SELECT * FROM ${table} ORDER BY seq`).all()));
  const protectedBefore = protect();
  const priorVerification = read(historyFile,db=>db.prepare("SELECT * FROM history_event WHERE source<>'usage' ORDER BY source,seq").all());
  const seed = connectUsageSQLite(historyFile);
  try {
    const addOp = seed.prepare("INSERT INTO history_operation VALUES ('usage',?,?,?, ?,NULL)");
    const addEvent = seed.prepare("INSERT INTO history_event VALUES ('usage',?,?,?)");
    addOp.run(pirate.id,account,'fleet',old);
    addOp.run(speed.id,account,'diamond',clock);
    for (const e of legacy) addEvent.run(e.operation,e.seq,e.payload);
    addOp.run('unexplained',account,'fleet',old);
    addEvent.run('unexplained',100000000,JSON.stringify({operationId:'unexplained',phase:'reserved',kind:'baseSpend',observedAt:old}));
  } finally { seed.close(); }
  const compact = rebuildVerificationHistory(directory);
  assert.equal(compact.expiredPirateOperations,1);
  assert.equal(compact.duplicateUsageEvents,2);
  assert.equal(compact.legacyUsageEvents,1);
  assert(fs.existsSync(path.join(compact.backup,path.basename(historyFile))));
  assert.deepEqual(protect(),protectedBefore);
  assert.deepEqual(read(historyFile,db=>db.prepare("SELECT * FROM history_event WHERE source<>'usage' ORDER BY source,seq").all()),priorVerification);
  // 48 小时边界由结清时刻计算，并验证清理掉序号尾部后不会复用。
  const edgeClock = historyCutoff(clock);
  const edge = createUsageLedger('test-boundary',{file:coreFile,now:()=>edgeClock});
  const edgeTicket = edge.reserve({},{},{},{uniqueKey:'boundary-confirmed'});
  edge.confirm(edgeTicket);
  assert.equal(edge.consumptionEvents({after:edgeClock-1}).some(row=>row.operationId===edgeTicket.id),true);
  assert.equal(edge.consumptionEvents({after:edgeClock}).some(row=>row.operationId===edgeTicket.id),false);
  const source = connectUsageSQLite(corePath);
  try {
    const lastSeq = source.prepare('SELECT MAX(seq) seq FROM ledger_event').get().seq;
    trimUsageHistory(source,{now:clock-1});
    assert(edge.consumptionEvents().some(row=>row.operationId===edgeTicket.id));
    trimUsageHistory(source,{now:clock});
    assert(!edge.consumptionEvents().some(row=>row.operationId===edgeTicket.id));
    assert(edge.hasKey('boundary-confirmed'));
    const next = edge.reserve({},{},{},{uniqueKey:'boundary-next'});
    assert(source.prepare('SELECT seq FROM ledger_event WHERE operation=?').get(next.id).seq > lastSeq);
  } finally { source.close(); }
  assert.throws(()=>rollbackUsageLedgerSQLite(coreFile),/仍有异步核验待确认或防重凭据有效/);

  // 共享库的旧投影与分库的新确认继续沿用同一笔流水，新增账号从自己的首个序号同步。
  closeSQLiteUsageStorage(coreFile);
  const split = prepareUsageLedgerShards(coreFile);
  activateUsageLedgerShards(coreFile,split.migrationId);
  ledgers = open();
  const idleAccount = 'test-idle-maintenance';
  const idleFile = resolveUsageShardFile(coreFile,idleAccount,{create:true});
  const idlePath = sqliteLedgerPath(idleFile);
  await ledgers.sync();
  assert(!sqliteWriterRegistered(idlePath),'空用量分库的巡检应只读');
  const idle = createUsageLedger(idleAccount,{file:idleFile,now:()=>clock-49*hour});
  const held = idle.reserve({diamonds:1},{},{},{uniqueKey:'idle-pending'});
  closeSQLiteUsageStorage(idleFile);
  await ledgers.sync();
  assert(!sqliteWriterRegistered(idlePath),'超龄未决预占应保留且不启动清理线程');

  const expired = idle.reserve({diamonds:1},{},{},{uniqueKey:'idle-confirmed'});
  idle.confirm(expired);
  closeSQLiteUsageStorage(idleFile);
  const legacyIndexPath = sqliteLedgerPath(resolveUsageShardFile(coreFile,'test-old-schema',{create:true}));
  const legacyIndex = connectUsageSQLite(legacyIndexPath);
  try { legacyIndex.exec('DROP INDEX ledger_event_observed'); }
  finally { legacyIndex.close(); }
  await ledgers.sync();
  assert(sqliteWriterRegistered(idlePath),'有到期流水时应按需写入');
  assert(sqliteWriterRegistered(legacyIndexPath),'无流水但缺索引的旧库应修复结构');
  assert(read(legacyIndexPath,db=>db.prepare("SELECT 1 FROM sqlite_schema WHERE name='ledger_event_observed'").get()));
  assert(!idle.consumptionEvents().some(row=>row.operationId===expired.id));
  assert(idle.consumptionEvents().some(row=>row.operationId===held.id));
  assert(idle.hasKey('idle-confirmed'));
  assert(idle.hasKey('idle-pending'));
  const sharedHistoryCursor = read(historyFile,db=>db.prepare("SELECT seq FROM history_cursor WHERE source='verification-core'").get().seq);
  assert(sharedHistoryCursor>1);
  const coreClient = {};
  bindSceneVerification(coreClient,{account,player:()=>role,ledgers});
  const migrated = sceneVerification(coreClient,first.input.kind,first.input.scope);
  assert.equal(migrated.pending()[0]?.id,first.ticket.id);
  await migrated.transition(first.ticket,'confirmed',{source:'分库后回读'});
  assert.equal(migrated.pending().length,0);
  assert.equal(read(corePath,db=>readUnresolvedVerification(db,first.input)[0]?.id),first.ticket.id);

  const newAccount = 'test-new-shard-account', freshClient = {};
  bindSceneVerification(freshClient,{account:newAccount,player:()=>role,ledgers});
  const countBefore = usageShardManifest(coreFile).accounts.length;
  assert.equal(sceneVerification(freshClient,'declareWar','fresh','预览',{readOnly:true}),null);
  assert.equal(usageShardManifest(coreFile).accounts.length,countBefore);
  const fresh = sceneVerification(freshClient,'declareWar','fresh');
  const freshTicket = await fresh.prepare({request:'TestNewShard'});
  await ledgers.sync();
  assert.deepEqual(warnings,[]);

  const migratedHistory = history().filter(row=>row.operationId===first.ticket.id);
  assert.deepEqual(migratedHistory.map(row=>row.phase),['confirmed','unknown','prepared']);
  const migratedSource = `verification-core:${split.migrationId}:${usageShardKey(account)}`;
  const freshSource = `verification-core:${split.migrationId}:${usageShardKey(newAccount)}`;
  assert.deepEqual(read(historyFile,db=>db.prepare('SELECT source FROM history_operation WHERE operation=?').all(first.ticket.id))
    .map(row=>row.source),[migratedSource]);
  assert.equal(read(historyFile,db=>db.prepare('SELECT seq FROM history_cursor WHERE source=?').get(freshSource)?.seq),1);
  assert.deepEqual(ledgers.history(newAccount,{limit:10}).map(row=>row.operationId),[freshTicket.id]);
  assert(!ledgers.recentVerification(account,100).some(row=>row.operationId===freshTicket.id));
  assert.deepEqual(ledgers.recentVerification(newAccount,100).map(row=>row.operationId),[freshTicket.id]);
  await ledgers.close();
  ledgers = open();
  bindSceneVerification(freshClient,{account:newAccount,player:()=>role,ledgers});
  assert.equal(sceneVerification(freshClient,'declareWar','fresh','预览',{readOnly:true}).pending()[0]?.id,freshTicket.id);
  assert.throws(()=>rebuildVerificationHistory(directory),/已有写入线程/);
  await ledgers.close();ledgers=null;

  const legacySeed = connectUsageSQLite(historyFile);
  try {
    legacySeed.prepare("INSERT INTO history_operation VALUES ('usage',?,?,?, ?,NULL)").run(speed.id,account,'diamond',clock);
    const event = legacySeed.prepare("INSERT INTO history_event VALUES ('usage',?,?,?)");
    for (const row of legacy.filter(row=>row.operation===speed.id)) event.run(row.operation,row.seq,row.payload);
  } finally { legacySeed.close(); }
  const projected = () => read(historyFile,db=>({
    rows:db.prepare("SELECT * FROM history_event WHERE source<>'usage' ORDER BY source,seq").all(),
    cursors:db.prepare('SELECT * FROM history_cursor ORDER BY source').all(),
  }));
  const beforeRebuild = projected();
  const leaf = resolveUsageShardFile(coreFile,newAccount);
  fs.renameSync(leaf,leaf+'.missing-test');
  try {
    assert.throws(()=>rebuildVerificationHistory(directory),/用量分库缺失/);
    assert.deepEqual(projected(),beforeRebuild);
  } finally { fs.renameSync(leaf+'.missing-test',leaf); }
  const rebuilt = rebuildVerificationHistory(directory);
  assert.equal(rebuilt.duplicateUsageEvents,2);
  assert.equal(rebuilt.legacyUsageEvents,1);
  assert.deepEqual(projected(),beforeRebuild);
  assert.equal(read(historyFile,db=>db.prepare('PRAGMA foreign_key_check').get()),undefined);
  {
  ledgers = open();
  const finishRequest='FinishUpgradeBuildingRequest';
  const finishProtocol={[finishRequest]:{},OnWaterRequest:{},OnWaterResponse:{}};
  const finishTime=Math.floor(clock/1000)-100;
  const finishStep=(buildingId,level)=>({kind:'finishUpgrade',request:finishRequest,response:null,
    body:{buildingId},label:buildingId+'竣工',verify:{level,startAt:finishTime-60,finishAt:finishTime}});
  const first=finishStep('1食品厂',1), second=finishStep('2食品厂',7);
  const sent=[];
  let readbacks=0;
  const connected=()=>{
    const client={connected:true,connectionEpoch:1,
      async sendWatch(name,body,options){
        assert.equal(name,finishRequest);assert.equal(options.beforeSend(),true);sent.push(body.buildingId);
        if(body.buildingId===second.body.buildingId)throw Error('模拟竣工已发送后丢回包');
      },
      async request(name){
        assert.equal(name,'OnWaterRequest');readbacks++;
        return {building:[{...first.body,level:1},{...second.body,level:7,buildFinishTime:finishTime}]};
      },
    };
    bindSceneVerification(client,{account:newAccount,player:()=>role,ledgers});
    return client;
  };
  const finishOptions={allowMutate:true,player:role,materialLedger:{keyRecords:()=>({})}};
  const initial=await runWorld(connected(),finishProtocol,{actions:[first,second]},finishOptions);
  assert.deepEqual(initial.results.map(row=>row.status),['confirmed','unknown']);
  assert.match(formatLoopStep({...initial.results[0],phase:'world',round:1}),/已确认/);
  assert.match(formatLoopStep({...initial.results[1],phase:'world',round:1}),/等待确认.*计时/);
  assert.equal(readbacks,1,'同一组竣工只读一次建筑快照');
  assert.deepEqual(sent,[first.body.buildingId,second.body.buildingId]);
  const reconnected=connected();
  const retry=await runWorld(reconnected,finishProtocol,{actions:[first,second]},finishOptions);
  assert.equal(retry.results[0].skipped,true);
  assert.equal(retry.results[1].status,'unknown');
  assert.equal(sent.length,2,'重连不能重复发送同一施工');
  const confirmed=await reconcileBuildingFinishes(reconnected,role,[{...second.body,level:7}],()=>true);
  assert.equal(confirmed[0].status,'confirmed');
  assert.equal(confirmed[0].step.label,second.label);
  assert.equal(sceneVerification(reconnected,'buildingFinish',undefined,'挂机',{readOnly:true}).pending().length,0);
  assert.equal(sent.length,2);
  console.log('通过：建筑竣工合并回读、保留施工计时待确认、跨连接核销且不重发');
  }
  console.log('12 类核验分流、专用写线程、读快照、跨日续接、角色隔离、48 小时留存、邮件丢包与舰队航程专项通过');
  console.log('账号分库核验路由、旧流水续接、新账号游标、重启恢复及离线重建专项通过');
} finally {
  reader?.close();
  oldWriter?.close();
  await outsideClaim?.();
  await ledgers?.close();
  if (path.dirname(fs.realpathSync(directory))!==parent) throw Error('测试目录路径异常');
  fs.rmSync(directory,{recursive:true,force:true});
}
