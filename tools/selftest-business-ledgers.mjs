import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { archiveBusinessLedgers, migrateBusinessLedgers, readBusinessLedgerSnapshot, rollbackBusinessLedgers } from '../src/business-ledger-migration.mjs';
import { businessLedgerDatabase, businessLedgerMarker, businessLedgerNames, closeBusinessLedger, merchantLedgerName,
  readLedgerJson, withLedgerLock, writeLedgerJson } from '../src/business-ledger-store.mjs';
import { connectUsageSQLite, sqliteLedgerPath, sqliteUsageStorage } from '../src/usage-ledger-sqlite.mjs';

const source = process.argv[2];
const temp = fs.realpathSync(os.tmpdir()), work = fs.mkdtempSync(path.join(temp,'cw-business-ledgers-'));
const directory = path.join(work,'data'), archive = path.join(work,'originals');
const file = name => path.join(directory,name);
const oldUsage = source ? path.join(path.resolve(source),'automation-usage.json') : null;
const usage = file('automation-usage.json');
let beforeUsage;
const account = 'sqlite-ledger-test-account';
const fixedNow = Date.parse('2026-11-26T12:00:00+08:00');
const actor = { worldId:'1234567890123456789', playerId:'1234567890123456788' };
const legacyGift = 'gift-codes-' + account + '.json';
const hash = value => createHash('sha256').update(value).digest('hex');

function copyOriginal(from, name) {
  const origin = path.join(from,name), target = file(name);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.copyFileSync(origin,target);
}
function inspectUsage() {
  if (!fs.existsSync(sqliteLedgerPath(usage))) return null;
  const db=connectUsageSQLite(sqliteLedgerPath(usage),{readOnly:true});
  try {
    return { data:sqliteUsageStorage(db).exportV1(), events:db.prepare('SELECT count(*) AS n FROM ledger_event').get().n };
  } finally {db.close();}
}

try {
  fs.mkdirSync(directory);
  // 生产输入只读使用。实际测试目录从这里起隔离，未复制真实凭据或开关设置。
  if (source) {
    for (const name of businessLedgerNames(path.resolve(source))) copyOriginal(path.resolve(source),name);
    if (fs.existsSync(sqliteLedgerPath(oldUsage))) {
      copyOriginal(path.resolve(source),'automation-usage.json');
      const db = connectUsageSQLite(sqliteLedgerPath(oldUsage),{readOnly:true});
      try { db.prepare('VACUUM INTO ?').run(sqliteLedgerPath(usage)); }
      finally { db.close(); }
      beforeUsage = inspectUsage();
    }
  } else {
    fs.writeFileSync(file(merchantLedgerName),JSON.stringify({version:1,accounts:{keep:{'1:2':{snapshot:'原记录'}}}}));
    fs.writeFileSync(file('gift-code-library.json'),JSON.stringify({rows:[],history:{}}));
  }
  const actualNames = businessLedgerNames(directory);
  const originalBytes = Object.fromEntries(actualNames.map(name=>[name,fs.readFileSync(file(name))]));
  const original = Object.fromEntries(actualNames.map(name=>[name,JSON.parse(originalBytes[name].toString('utf8'))]));
  assert(actualNames.length > 0, '缺少可核对的源账本');
  const configSentinel = file('gift-code-auto.json');
  fs.writeFileSync(configSentinel,'[]\n');
  process.env.CW_DATA_DIR = directory;

  const { createUsageLedger, beijingDay } = await import('../src/automation-settings.mjs');
  const { giftCodeStatus, previewGiftCodeBatch, startGiftCodes } = await import('../src/gift-codes.mjs');
  const { createGiftCodeLibrary } = await import('../src/gift-code-library.mjs');
  const { activityHistory, rememberActivityWindows } = await import('../src/activity-history.mjs');
  const { readGuildMutualResult, saveGuildMutualResult } = await import('../src/guild-mutual-history.mjs');
  const { readLineupRuntime } = await import('../src/lineup-runtime.mjs');
  const { createDailyResourceStats } = await import('../src/daily-resource-stats.mjs');
  const { recordMerchantTrade } = await import('../src/merchant-journal.mjs');

  const giftAccounts = actualNames.filter(name=>name.startsWith('gift-codes-')).map(name=>decodeURIComponent(name.slice(11,-5)));
  const giftStates = giftAccounts.map(id=>giftCodeStatus(id));
  const merchantAccounts = Object.keys(original[merchantLedgerName]?.accounts ?? {});
  const priorJournals = merchantAccounts.map(id=>createUsageLedger(id).merchantJournal());
  const migrated = migrateBusinessLedgers(directory);
  assert.equal(migrated.files,actualNames.length);
  assert.equal(migrated.journalMode,'wal');
  assert.equal(migrateBusinessLedgers(directory).existing,true);
  const first = readBusinessLedgerSnapshot(directory);
  assert.equal(first.phase,'active');
  assert.deepEqual(first.documents,original,'每份旧 JSON 的值、记录顺序和待确认状态应完整迁入');
  assert.deepEqual(giftAccounts.map(id=>giftCodeStatus(id)),giftStates,'已有兑换历史和结果标记应与迁移前一致');
  assert.deepEqual(merchantAccounts.map(id=>createUsageLedger(id).merchantJournal()),priorJournals,'海商王期次及各期交易必须完整');
  assert.deepEqual(inspectUsage(),beforeUsage??null,'已有用量和未决交易不应被重新导入或更改');

  // 验证文件尚未移动时，读写入口已选择 SQLite。
  const period = '100:200';
  const record = { event:{startTime:100,endTime:200,period:200}, expected:{request:'TradeBuyRequest',city:1,goodsId:7,price:10,count:1},
    before:{ player:{coins:20,profit:0,goods:[]},cargo:{cargoLv:1,cityId:1} }, time:110, status:'unknown', actionKey:'test-trade' };
  const ledger = createUsageLedger(account);
  const attempt = recordMerchantTrade(ledger,record);
  const journal = ledger.merchantJournal(period);
  assert.equal(journal.trades[0].id,attempt.id);
  assert.equal(journal.trades[0].status,'unknown');
  assert.deepEqual(createUsageLedger(account).merchantJournal(period),journal);
  assert.equal(createUsageLedger(account+'-other').merchantJournal(period),null);
  const history = createUsageLedger(account+'-history-order');
  for (const startTime of [700,300,500,100,800,200,600,400]) {
    history.saveMerchantJournal(startTime + ':200', { ...journal,
      event:{ startTime, endTime:startTime + 50, period:200 }, snapshots:[], trades:[] });
  }
  assert.equal(history.merchantJournal().length,8);
  assert.deepEqual(history.merchantJournal(undefined,{recent:6}).map(row=>row.event.startTime),[300,400,500,600,700,800]);
  assert.deepEqual(history.merchantJournal(undefined,{periodKeys:true}).sort(),
    [100,200,300,400,500,600,700,800].map(start=>start+':200'));
  assert.deepEqual(ledger.merchantJournal(undefined,{periodKeys:true}),[period]);
  assert.equal(history.merchantJournal('100:200').event.startTime,100);
  assert.deepEqual(fs.readFileSync(configSentinel),Buffer.from('[]\n'));
  const archived = archiveBusinessLedgers(directory,archive);
  assert.equal(archived.files,actualNames.length);
  assert.deepEqual(businessLedgerNames(directory),[]);
  for (const name of actualNames) assert.equal(hash(fs.readFileSync(path.join(archive,name))),hash(originalBytes[name]));
  assert.deepEqual(archiveBusinessLedgers(directory,archive),archived,'归档应可安全续跑');

  const rewardBatch = randomUUID(), at = new Date(fixedNow).toISOString();
  writeLedgerJson(file(legacyGift),[
    {batch:rewardBatch,code:'UNITPENDING',at,status:'sending',detail:'等待服务器回包'},
    {batch:rewardBatch,code:'UNITUSED',at,status:'success',detail:'已确认'},
  ]);
  const txId = randomUUID();
  withLedgerLock(file('lineup-runtime.json'),()=>{
    const current=readLedgerJson(file('lineup-runtime.json'),{version:1,accounts:{}});
    current.accounts[account]={transactionId:txId,role:actor,phase:'pending',
      original:{presetId:0,heroPositions:[]},target:{presetId:1,heroPositions:[{heroId:'1',pos:{x:0,y:0}}]}};
    writeLedgerJson(file('lineup-runtime.json'),current);
  });

  const testLibrary=createGiftCodeLibrary({directory,fetcher:()=>{throw Error('隔离测试禁止访问外部网站');}});
  assert.equal(testLibrary.addManual(account,'UNITMANUAL'),1);
  const priorWindows = { water:{periods:[{startTime:100,endTime:200},{startTime:100,endTime:210}]} };
  rememberActivityWindows(account,actor.worldId,priorWindows);
  rememberActivityWindows(account,actor.worldId,priorWindows);
  assert.deepEqual(activityHistory(account,actor.worldId,300),[{id:'water',startTime:100,endTime:210}]);
  saveGuildMutualResult(account,actor,{startedAt:20,running:true});
  saveGuildMutualResult(account,actor,{startedAt:10,running:false});

  const counters=createDailyResourceStats(file('daily-resource-stats.json'),{now:()=>fixedNow}), connection={};
  counters.observe(account,actor,connection,'AllResourceResponse',{list:[{res:4,amount:800}]},null,fixedNow);
  counters.observe(account,actor,connection,'SCUpdateResource',{list:[{res:4,amount:790}]},null,fixedNow+1);
  counters.close();
  closeBusinessLedger(directory);

  // 重开后仍读到同一未决操作，且旧礼包码无需发送就被防重拦截。
  assert.deepEqual(createUsageLedger(account).merchantJournal(period),journal);
  const receipt = { ...record, time:111, status:'confirmed', after:{
    player:{coins:10,profit:0,goods:[{pid:2,goodsId:7,cityId:1,buyPrice:10,num:1}]}, cargo:{cargoLv:1,cityId:1} } };
  const resolvedTrade=recordMerchantTrade(ledger,receipt);
  assert.equal(resolvedTrade.id,attempt.id);
  assert.equal(resolvedTrade.verified,true);
  assert.equal(recordMerchantTrade(ledger,receipt).recorded,false);
  const confirmedJournal=ledger.merchantJournal(period);
  assert.equal(confirmedJournal.trades.length,1);
  assert.equal(confirmedJournal.trades[0].status,'confirmed');
  assert.equal(testLibrary.addManual(account,'UNITMANUAL'),0);
  assert.equal(giftCodeStatus(account).rows[0].status,'unknown');
  const preview=previewGiftCodeBatch([{id:account}],'UNITPENDING UNITUSED');
  assert.equal(preview.ready,0);
  assert.deepEqual(preview.items.map(item=>item.skipped[0].reason),['上次结果待确认','已兑换']);
  let dispatches=0;
  const result=startGiftCodes(account,'UNITPENDING UNITUSED',()=>{dispatches++;});
  await result.done;
  assert.equal(dispatches,0);
  assert.equal(readLineupRuntime(account).transactionId,txId);
  assert.deepEqual(readGuildMutualResult(account,actor),{startedAt:20,running:false,interrupted:true});
  const reopened=createDailyResourceStats(file('daily-resource-stats.json'),{now:()=>fixedNow});
  const view=reopened.view(account,actor,null,fixedNow);
  assert.equal(view.day,beijingDay(fixedNow));
  assert.equal(view.rows.find(row=>row.id==='RUBY').values.decrease,10);
  reopened.close();

  closeBusinessLedger(directory);
  const marker=businessLedgerMarker(directory), held=marker+'.test';
  fs.renameSync(marker,held);
  try { assert.throws(()=>giftCodeStatus(account),/切换待核对/); }
  finally { fs.renameSync(held,marker); }

  const latest=readBusinessLedgerSnapshot(directory).documents;
  // 防止意外同时存在的独立 JSON 被反导覆盖。
  fs.writeFileSync(file(legacyGift),'[]');
  assert.throws(()=>rollbackBusinessLedgers(directory),/独立写入/);
  assert.deepEqual(JSON.parse(fs.readFileSync(file(legacyGift),'utf8')),[]);
  fs.unlinkSync(file(legacyGift));
  assert.equal(rollbackBusinessLedgers(directory).files,Object.keys(latest).length);
  assert.equal(rollbackBusinessLedgers(directory).alreadyRolledBack,true);
  assert.equal(readBusinessLedgerSnapshot(directory).phase,'retired');
  for (const [name,value] of Object.entries(latest)) assert.deepEqual(JSON.parse(fs.readFileSync(file(name),'utf8')),value);
  assert.deepEqual(createUsageLedger(account).merchantJournal(period),confirmedJournal);
  assert.equal(recordMerchantTrade(createUsageLedger(account),receipt).recorded,false);
  assert.equal(previewGiftCodeBatch([{id:account}],'UNITPENDING UNITUSED').ready,0);
  assert.deepEqual(inspectUsage(),beforeUsage??null);
  for (const name of actualNames) assert.equal(hash(fs.readFileSync(path.join(archive,name))),hash(originalBytes[name]));
  assert.equal(fs.readFileSync(configSentinel,'utf8'),'[]\n');
  const periods=priorJournals.reduce((sum,rows)=>sum+rows.length,0);
  const trades=priorJournals.flat().reduce((sum,row)=>sum+(row.trades?.length??0),0);
  const giftRows=giftStates.reduce((sum,state)=>sum+state.rows.length,0);
  console.log(JSON.stringify({source:source?'正式账本的隔离副本':'模拟样本',files:actualNames.length,merchantPeriods:periods,merchantTrades:trades,giftRows,
    originalBytes:archived.bytes,usagePending:beforeUsage?Object.values(beforeUsage.data.accounts).reduce((sum,row)=>sum+Object.keys(row.pending).length,0):0,
    restoreFiles:Object.keys(latest).length,verify:'迁移、归档、未决防重、回滚通过'}));
} finally {
  if (fs.existsSync(directory)) closeBusinessLedger(directory);
  const resolved=fs.realpathSync(work);
  assert.equal(path.dirname(resolved),temp);
  assert(path.basename(resolved).startsWith('cw-business-ledgers-'));
  fs.rmSync(resolved,{recursive:true,force:true});
}
