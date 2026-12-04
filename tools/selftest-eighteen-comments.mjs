import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {commentsEighteenFixture} from './fixtures/comments-eighteen.mjs';
import {readActivityStatistics,activityRewardState} from '../src/activity-statistics.mjs';
import {buildActivityDirectory,merchantActivityWindow} from '../src/activity-directory.mjs';
import {ACTIVITY_DIRECTORY_CONTROLS} from '../src/activity-automation.mjs';
import {activityRankCatalog,readActivityRanking} from '../src/activity-rankings.mjs';
import {readWorldOverview} from '../src/world-overview.mjs';
import {readWorldTarget} from '../src/world-target.mjs';
import {adRecruitCounts,merchantOverview,runtimeProgress} from '../src/runtime-progress.mjs';
import {PAGE} from '../src/page.mjs';
import {createDailyResourceStats} from '../src/daily-resource-stats.mjs';
import {createUsageLedger} from '../src/usage-ledger.mjs';
import {prepareUsageLedgerSQLite,activateUsageLedgerSQLite} from '../src/usage-ledger-migration.mjs';
import {closeSQLiteUsageStorage} from '../src/usage-ledger-sqlite.mjs';
let count=0;const test=async(name,fn)=>{await fn();count++;console.log('通过：'+name);};
const ledger={keyRecords:()=>({}),snapshot:()=>({counters:{}}),pendingCounters:()=>({})};
await test('今日资源统计按账号角色记余额变化，首次、重连、跨日及升级不误算',async()=>{
 const f=await commentsEighteenFixture();
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-daily-resources-')),file=path.join(dir,'today.json');
 const now=Date.parse('2026-11-11T13:00:00Z'),player={worldId:'10001',playerId:'9007199254740993',level:39,exp:100};
 const config=f.config,client={};let clock=now,stats=createDailyResourceStats(file,{now:()=>clock});
 const read=(account='a',role=player,at=now)=>stats.view(account,role,config,at);
 const update=(name,body,connection=client,at=now)=>stats.observe('a',player,connection,name,body,config,at);
 const values=(id,account='a',role=player,at=now)=>read(account,role,at).rows.find(row=>row.id===id).values;
 assert(!fs.existsSync(file));assert.equal(read().startedAt,null);
 update('playerBaseline',player);
 update('AllResourceResponse',{list:[{res:3,amount:{low:100,high:0}}]});
 update('SCUpdateResource',{list:[{res:3,amount:150}]});
 update('SCUpdateResource',{list:[{res:3,amount:140}]});
 update('AllResourceResponse',{list:[{res:3,amount:140}]});
 update('AllItemResponse',{items:[{itemId:'种子',num:20},{itemId:'加速器',num:12}]});
 stats.noteSent('a',player,client,'FarmSpeedUpRequest',{param:{type:2,useNum:3}},now);
 update('SCUpdateItem',{items:[{itemId:'加速器',num:9}]});
 update('SCUpdateItem',{items:[{itemId:'种子',num:19},{itemId:'蓝武器材料',num:3},{itemId:'宠物1红基因',num:2}]});
 update('SCPlayerExpUpdate',{level:39,exp:105});update('SCPlayerExpUpdate',{level:40,exp:2});
 assert.deepEqual(values('GOLD'),{increase:50,decrease:10,balance:140});
 assert.deepEqual(values('种子'),{increase:0,decrease:1,balance:19});
 assert.deepEqual(values('加速器'),{increase:0,decrease:3,balance:9});
 assert.equal(read().rows.find(row=>row.id==='加速器').category,'通用资源');
 assert.equal(values('蓝武器材料').increase,3);assert.equal(values('宠物1红基因').increase,2);
 assert.deepEqual(values('EXP'),{increase:5,decrease:0,balance:2});assert.equal(read().experienceGap,true);
 assert.equal(values('RUBY'),null);assert.equal(read('b').startedAt,null);assert.equal(read('a',{...player,playerId:'2'}).startedAt,null);
 update('AllResourceResponse',{list:[{res:4,amount:600}]});
 stats.noteSent('a',player,client,'ClickGoldRequest',{times:1,free:false},now,()=>50);
 update('SCUpdateResource',{list:[{res:4,amount:550}]});
 update('AllResourceResponse',{list:[{res:4,amount:550}]});
 const spending=id=>read().rows.find(row=>row.id===id).spending;
 assert.deepEqual(spending('RUBY'),[{at:now,used:50,balance:550,label:'付费点金'}]);
 assert.deepEqual(spending('加速器'),[{at:now,used:3,balance:9,label:'农田催熟'}]);
 stats.close();stats=createDailyResourceStats(file,{now:()=>clock});
 assert.equal(spending('RUBY')[0].used,50);
 assert.equal(values('GOLD').increase,50);
 const reconnected={};update('AllResourceResponse',{list:[{res:3,amount:500}]},reconnected);
 assert.equal(values('GOLD').increase,50);assert.equal(read().segments,2);
 const tomorrow=now+4*3600*1000;
 assert.equal(read('a',player,tomorrow).startedAt,null);
 clock=tomorrow;
 stats.flush();
 assert(Object.values(JSON.parse(fs.readFileSync(file,'utf8')).roles).every(record=>record.spending===undefined));
 update('SCUpdateResource',{list:[{res:3,amount:520}]},reconnected,tomorrow);
 assert.deepEqual(values('GOLD','a',player,tomorrow),{increase:0,decrease:0,balance:520});stats.flush();
});
await test('钻石流水从同角色的已确认实扣补齐来源，不采纳报价或不唯一的凭据',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-diamond-spending-'));
 const usageFile=path.join(dir,'automation-usage.json'),statsFile=path.join(dir,'daily-resource-stats.json');
 const account='a',player={worldId:'31',playerId:'99'},client={};
 const start=Date.parse('2026-12-04T00:00:00Z');let now=start,balance=2000;
 fs.writeFileSync(usageFile,JSON.stringify({version:1,accounts:{}}));
 prepareUsageLedgerSQLite(usageFile);activateUsageLedgerSQLite(usageFile);
 const usage=createUsageLedger(account,{file:usageFile,now:()=>now});
 const stats=createDailyResourceStats(statsFile,{now:()=>now});
 const update=()=>stats.observe(account,player,client,'SCUpdateResource',{list:[{res:4,amount:balance}]},null,now);
 const spend=(used)=>{now+=1000;balance-=used;update();};
 const stamina=(count)=>({kind:'homeland',scope:'homeland:31:99:',...player,
  request:'DualCombineBuyStaminaRequest',expected:{kind:'buyStamina',diamondsBefore:balance,diamondCost:count}});
 const ruby=()=>stats.view(account,player,null,now,(first,last)=>usage.diamondDebits(first,last)).rows.find(row=>row.id==='RUBY').spending;
 try {
  update();
  const home=stamina(200),key='homeland:31:99:paid',purchase=usage.reserve({diamonds:200},{},{},{uniqueKey:key,details:home});
  assert.equal(usage.recentDiamondCost(home.request),200);
  assert.equal(usage.recentDiamondCost('ClickGoldRequest'),null);
  spend(200);assert.equal(ruby()[0].label,undefined);
  now+=1000;usage.resolveKey(key,true,{...home,observedDiamondDebit:200},{expectedPendingId:purchase.id});
  assert.equal(ruby()[0].label,'购买家园体力');

  now+=20000;
  const building={kind:'baseSpend',...player,evidence:{request:'SpeedUpUpgradeBuildingRequest'}};
  const upgrade=usage.reserve({diamonds:300},{},{},{uniqueKey:'building-upgrade',details:building});
  spend(300);now+=1000;usage.confirm(upgrade,{diamonds:300});
  assert.equal(ruby().at(-1).label,'建筑加速');

  now+=20000;
  const quoted=usage.reserve({diamonds:100},{},{},{uniqueKey:'quote-only',details:building});
  spend(100);now+=1000;usage.confirm(quoted);
  assert.equal(ruby().at(-1).label,undefined);

  now+=20000;
  const otherRole=usage.reserve({diamonds:50},{},{},{uniqueKey:'other-role',details:{...building,playerId:'98'}});
  const ambiguous=usage.reserve({diamonds:60},{},{},{uniqueKey:'ambiguous',details:building});
  spend(50);spend(60);spend(60);now+=1000;
  usage.confirm(otherRole,{diamonds:50});usage.confirm(ambiguous,{diamonds:60});
  assert.deepEqual(ruby().slice(-3).map(row=>row.label),[undefined,undefined,undefined]);

  now+=20000;
  const prepaid=stamina(100),paid=usage.reserve({diamonds:100},{},{},{uniqueKey:'homeland:31:99:sent',details:prepaid});
  const quote=name=>usage.recentDiamondCost(name);
  stats.noteSent(account,player,client,prepaid.request,{isDailyFree:true},now,()=>assert.fail('免费体力无需钻石报价'));
  stats.noteSent(account,player,client,prepaid.request,{isDailyFree:false},now,quote);
  spend(100);assert.equal(ruby().at(-1).label,'购买家园体力');
  usage.cancel(paid);
 } finally {
  stats.close();closeSQLiteUsageStorage(usageFile);fs.rmSync(dir,{recursive:true});
 }
});
await test('历史精确结算和已确认回执按独立余额变动补齐钻石关联操作',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-diamond-link-'));
 const file=path.join(dir,'usage.json'),account='diamond-test',player={worldId:'31',playerId:'99'},client={};
 let now=Date.parse('2026-12-04T00:00:00Z'),balance=5000;
 fs.writeFileSync(file,JSON.stringify({version:1,accounts:{}}));
 prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);
 const usage=createUsageLedger(account,{file,now:()=>now});
 const stats=createDailyResourceStats(path.join(dir,'today.json'),{now:()=>now});
 const observe=()=>stats.observe(account,player,client,'SCUpdateResource',{list:[{res:4,amount:balance}]},null,now);
 const spend=count=>{now+=1000;balance-=count;observe();};
 const rows=()=>stats.view(account,player,null,now,(first,last)=>usage.diamondDebits(first,last)).rows.find(row=>row.id==='RUBY').spending;
 const reserve=(uniqueKey,details,count)=>{
  now+=20000;
  return usage.reserve({diamonds:count},{},{},{uniqueKey,details:{...player,...details}});
 };
 try{
  observe();
  const forge=reserve('forgeSpeed:31:1',{kind:'baseSpend',evidence:{request:'SpeedMakeEquipRequest'}},150);
  spend(150);usage.confirm(forge);
  const team=reserve('season-team-create:legacy',{kind:'seasonTeamCreate'},500);
  spend(500);usage.confirm(team);

  const shop=reserve('shop-receipt-exact',{kind:'shopTrade',role:'31:99',shop:'discount',operation:'buy',
   request:'DiscountShopBuyRequest',label:'折扣商店 · 金币',price:{id:'RUBY',count:20},changes:{RUBY:-20},
   balances:{RUBY:balance}},20);
  spend(20);
  usage.confirm(shop,null,{observation:'shop-receipt'});
  const quoteOnly=reserve('shop-receipt-wrong-balance',{kind:'shopTrade',role:'31:99',shop:'discount',operation:'buy',
   request:'DiscountShopBuyRequest',label:'折扣商店 · 未核对商品',price:{id:'RUBY',count:20},changes:{RUBY:-20},
   balances:{RUBY:balance+50}},20);
  spend(20);
  usage.confirm(quoteOnly,null,{observation:'shop-receipt'});

  const legacyReceipt={kind:'shopTrade',role:'31:99',shop:'discount',operation:'buy',request:'DiscountShopBuyRequest',
   label:'折扣商店 · 超凡装备洗刷皂 ×5',price:{id:'RUBY',count:300},changes:{RUBY:-300}};
  const purchase=reserve('shop-legacy-receipt',legacyReceipt,300);
  const reservedAt=now;
  now=reservedAt+57;balance-=300;observe();
  now=reservedAt+60;usage.confirm(purchase,null,{observation:'shop-receipt'});
  const duplicate=reserve('shop-legacy-ambiguous',legacyReceipt,300);
  spend(300);spend(300);usage.confirm(duplicate,null,{observation:'shop-receipt'});

  const snap=reserve('snap:31:99:match',{diamondBalanceBefore:balance,
   expected:{request:'SnapStartMatchmakingRequest',label:'水世界牌 · 钻石匹配',diamonds:100}},100);
  spend(100);spend(75);
  usage.confirm(snap,null,{observation:'钻石匹配已生效'});
  const boss=reserve('limited-speed:31:99:out',{kind:'limitedBossSpeed',request:'SpeedUpFleetRequest',
   diamondBalanceBefore:balance,expected:{label:'1远征船 入侵首领去程加速',diamonds:30}},30);
  spend(70);
  usage.confirm(boss,null,{observation:'入侵首领行军加速已生效'});
  assert.deepEqual(rows().map(row=>row.label),['装备锻造加速','赛季 · 创建战队','折扣商店 · 金币',
   undefined,'折扣商店 · 超凡装备洗刷皂 ×5',undefined,undefined,'水世界牌 · 钻石匹配',undefined,undefined]);
  assert.equal(rows().reduce((n,row)=>n+row.used,0),150+500+20+20+900+100+75+70);
 }finally{
  stats.close();closeSQLiteUsageStorage(file);fs.rmSync(dir,{recursive:true});
 }
});
await test('实际协议活动统计使用当期游戏名称，周订单按真实档数和战令档位计算',async()=>{
 const f=await commentsEighteenFixture(),result=await readActivityStatistics(f.client,f.config,f.player);
 assert.deepEqual(result.notes,[]);const item=id=>result.items.find(r=>r.id===id);
 assert.equal(item('week:3').name,'科技之心');assert.equal(item('week:5').name,'不差钱商人');assert.match(item('week:5').progress,/29\/32/);assert.match(item('week:1').progress,/第 10 档/);
 assert.match(item('week:1').rewards,/可领 1 档/);assert.equal(item('week:4').welfare,'免费礼包已领');assert.match(item('week:7').rewards,/可领 1 档/);
 assert(result.items.some(r=>r.id==='treasure'));assert(result.items.some(r=>r.id==='open:3'));assert(result.items.some(r=>r.name==='酆都法旨'));
 assert(!f.reads.some(r=>/Got|Claim|Send|Buy|Start|Challenge|Repair/.test(r.name)));
});
await test('海商王摘要显示真实指针库存和今日占额，库存未同步时仍显示船况',async()=>{
 const f=await commentsEighteenFixture(),now=Math.floor(Date.now()/1000);
 f.player.level=100;
 f.client.tradeWindow={period:3001,startTime:now-600,endTime:now+3600};
 f.responses.TradeInfoRequest={period:3001,player:{coins:12,profit:0,goods:[]},
  cargo:{cityId:10,moveToCityId:1,moveEndTime:now+600}};
 f.responses.AllItemRequest.items.push({itemId:'海商王加速',num:1200},{itemId:'海商王加速',num:34});
 let counters={merchantSpeedUsed:2};
 const usage={...ledger,todayCounters:()=>({counters})};
 const settings={merchant:{speedDailyLimit:6}};
 const read=async()=> (await readActivityStatistics(f.client,f.config,f.player,usage,{directory:true,settings})).directory['merchant-week'].progress;
 const progress=await read();
 assert.match(progress,/商会指针 1,234 枚（今日占额 2\/6 枚）/);
 assert.match(progress,/商会币 12.*目标城池：太阳岛 · 航行中/);
 assert.equal(f.reads.filter(row=>row.name==='AllItemRequest').length,1);
 f.fail.add('AllItemRequest');
 assert.match(await read(),/商会指针 未同步.*航行中/);
 f.fail.delete('AllItemRequest');
 f.responses.AllItemRequest.items=f.responses.AllItemRequest.items.filter(row=>row.itemId!=='海商王加速');
 counters={};
 assert.match(await read(),/商会指针 0 枚（今日占额 0\/6 枚）/);
 assert(!f.reads.some(row=>/^Trade(Speed|Buy|Sell|Move|Report)/.test(row.name)));
});
await test('未达成不等于全部领取，付费奖励未激活不计可领，读取失败不伪造已领',async()=>{
 assert.equal(activityRewardState([{n:1},{n:2}],t=>t.n===1,t=>t.n===1),'已达成已领 · 1/2 档');
 assert.match(activityRewardState([{n:1}],()=>false,()=>false),/^尚未达成/);
 const f=await commentsEighteenFixture();f.fail.add('WeekOrderInfoRequest');const r=await readActivityStatistics(f.client,f.config,f.player),row=r.items.find(r=>r.id==='week:5');assert.equal(row.progress,'未同步');assert.equal(row.rewards,'未同步');assert(r.notes.length===1);
});
await test('活动目录先读周活动开放信息，详情复用同次日历',async()=>{
 const f=await commentsEighteenFixture();
 let calendar;
 const catalog=await readActivityStatistics(f.client,f.config,f.player,ledger,{directory:true,catalogOnly:true,onCalendar:value=>{calendar=value;}});
 assert(catalog.catalogOnly&&catalog.directory);
 assert.deepEqual(f.reads.map(row=>row.name),['WeekInfoRequest']);
 f.reads.length=0;
 const full=await readActivityStatistics(f.client,f.config,f.player,ledger,{directory:true,reuseCalendar:calendar});
 assert(full.directory&&full.items.length>0);
 assert(!f.reads.some(row=>row.name==='WeekInfoRequest'));
});
await test('联盟商船推送缺失时，只读完整的零期号空船表显示暂无期次',async()=>{
 const f=await commentsEighteenFixture(),now=Math.floor(Date.now()/1000);
 f.player.level=100;
 f.responses.GuildShipRequest={period:0,ship:[],ownRun:[]};
 const read=()=>readActivityStatistics(f.client,f.config,f.player,ledger,{directory:true});
 const confirmed=await read();
 assert.deepEqual(confirmed.directory['guild-ship'],{status:'暂无期次',periods:[]});
 assert.equal(f.reads.filter(r=>r.name==='GuildShipRequest').length,1);
 f.fail.add('GuildShipRequest');
 assert.equal((await read()).directory['guild-ship'].status,'待同步');
 f.client.guildShipWindow={period:7,startTime:now-60,endTime:now+600};
 const readsBefore=f.reads.filter(r=>r.name==='GuildShipRequest').length;
 assert.equal((await read()).directory['guild-ship'].status,'进行中');
 assert.equal(f.reads.filter(r=>r.name==='GuildShipRequest').length,readsBefore);
});
await test('所有目录项保留状态，周期活动携带本期进度、资格和独立的展示期限',async()=>{
 const f=await commentsEighteenFixture(),now=Math.floor(Date.now()/1000);
 const current=f.responses.WeekInfoRequest.activityTime.find(row=>row.type===4);
 f.responses.AllItemRequest.items.push({itemId:'周转盘币',num:2});
 f.client.beautyWindow={period:1,startTime:now-500,endTime:now-50,showEndTime:now+500};
 const {directory}=await readActivityStatistics(f.client,f.config,f.player,ledger,{directory:true});
 for(const {id,parent} of ACTIVITY_DIRECTORY_CONTROLS.filter(row=>row.directory!==false)){
  const entry=parent?directory[parent]?.children.find(row=>row.id===id):directory[id];
  assert(entry?.status,'缺少活动状态 '+id);
 }
 const lottery=directory['daily-weekly'].children.find(row=>row.id==='week:4');
 assert.equal(lottery.progress,'抽取 20 次');
 assert.deepEqual(lottery.periods,[{startTime:current.startTime,endTime:current.endTime}]);
 assert.equal(lottery.drawable,true);
 assert.equal(directory['daily-weekly'].children.find(row=>row.id==='week:1').claimable,true);
 assert.equal(directory['military-week'].status,'进行中');
 assert.equal(directory['beauty-contest'].periods[0].rewardEndTime,now+500);
 assert.equal(directory['beauty-contest'].claimable,undefined);
 assert(!f.reads.some(row=>/Got|Claim|Send|Buy|Start|Challenge|Repair/.test(row.name)));
});
await test('活动目录按已有窗口分类，聚合按子活动去重，读取失败保留待同步',async()=>{
 const f=await commentsEighteenFixture(),now=Math.floor(Date.now()/1000);
 f.player.level=100;
 f.client.seriesSnapshotDay=Math.floor((now+28800)/86400);
 f.client.tradeWindow=null;
 f.client.festivals.push({type:'双节活动',activityId:'20261002',startTime:now-600,endTime:now+1200,subActivity:[
  {subActivityType:22,openTime:now+100,closeTime:now+800},
  {subActivityType:24,openTime:now-500,closeTime:now-100},
  {subActivityType:7,openTime:now-100,closeTime:now+800},
 ]});
 f.responses.UltraOpenRequest={raidId:0};
 f.config.tables.LimitedBossPeriodCfg={data:[{periodId:1000,actName:'前期首领'},{periodId:1001,actName:'远古邪龟入侵'}]};
 f.responses.LimitedBossOpenRequest={scheduleId:1001,activityStartTs:now-100,activityEndTs:now+1800};
 f.responses.LimitedBossInfoRequest={bossInfo:{bossId:2,todayStartTs:now+900,todayEndTs:now+1200}};
 const repeated=f.responses.WeekInfoRequest.activityTime.find(r=>r.type===4);
 f.responses.WeekInfoRequest.activityTime.push({...repeated});
 const result=await readActivityStatistics(f.client,f.config,f.player,ledger,{directory:true}),d=result.directory;
 assert.equal(d.snap.status,'即将开始');assert.equal(d.catcher.status,'进行中');assert.equal(d['blind-box'].status,'未开放');
 assert.equal(d['merchant-week'].status,'未开放');assert.equal(d.ultra.status,'未开放');
 assert.equal(d['limited-boss'].status,'进行中');assert.equal(d['limited-boss'].sceneStart,now+900);
 assert.equal(d['limited-boss'].name,'远古邪龟入侵');
 assert.equal(d['daily-weekly'].children.filter(r=>r.id==='week:4').length,1);
 assert(!d['daily-weekly'].children.some(r=>r.id==='week:5'));
 assert(!d['daily-events'].children.some(r=>r.name==='走江踏浪'));
 assert(!f.reads.some(r=>/Got|Claim|Send|Buy|Start|Challenge|Repair/.test(r.name)));
 delete f.client.seriesSnapshotDay;f.client.festivals=[];f.fail.add('UltraOpenRequest');f.fail.add('LimitedBossOpenRequest');
 const missing=(await readActivityStatistics(f.client,f.config,f.player,ledger,{directory:true})).directory;
 for(const key of ['snap','catcher','blind-box','merchant-week','ultra','limited-boss'])assert.equal(missing[key].status,'待同步',key);
 assert.equal(missing['limited-boss'].name,undefined);
});
await test('走江详情只认本请求的活动已结束回执，普通统计和缺证据时保留原行为', async () => {
 const f = await commentsEighteenFixture();
 f.client.festivals = [];
 f.client.promptNames = f.protocol.Prompt;
 const activeEnd = f.protocol.Prompt.ACTIVE_END;
 assert(Number.isSafeInteger(activeEnd));
 const request = f.client.request;
 let detailError = new Error('走江读取超时');
 f.client.request = async (...args) => {
  if (args[0] === 'SnowballDetailRequest' && detailError) {
   f.reads.push({ name: args[0], body: args[1] });
   throw detailError;
  }
  return request(...args);
 };
 const query = () => readActivityStatistics(f.client, f.config, f.player, ledger, { directory: true });
 await readActivityStatistics(f.client, f.config, f.player, ledger);
 assert.equal(f.reads.filter(row => row.name === 'SnowballDetailRequest').length, 0);
 assert.equal((await query()).directory.snowball.status, '待同步');
 detailError = Object.assign(new Error('活动已结束'), { request: 'BattlePassRequest', prompt: { prompt: activeEnd } });
 assert.equal((await query()).directory.snowball.status, '待同步');
 detailError = Object.assign(new Error('活动已结束'), { request: 'SnowballDetailRequest', prompt: { prompt: activeEnd } });
 const ended = await query();
 assert.equal(ended.directory.snowball.status, '未开放');
 assert.equal(ended.directory['river-series'].status, '待同步');
 assert.equal(ended.notes.length, 0);
 detailError = null;
 assert.equal((await query()).directory.snowball.status, '待同步', '没有活动窗口时，空盘面不能证明开放');
 assert(!f.reads.some(row => /Got|Claim|Send|Buy|Start|Challenge|Repair/.test(row.name)));
});
await test('走江活动详情已在统计读取时，目录复用同一个只读结果', async () => {
 const f = await commentsEighteenFixture(), now = Math.floor(Date.now() / 1000);
 f.client.festivals[0].subActivity.push({ subActivityType: 27 });
 const result = await readActivityStatistics(f.client, f.config, f.player, ledger, { directory: true });
 assert.equal(result.directory.snowball.status, '进行中');
 assert.equal(f.reads.filter(row => row.name === 'SnowballDetailRequest').length, 1);
 assert(result.items.some(row => row.name === '走江踏浪' && row.endTime > now));
});
await test('联动按父子窗口交集汇总，按活动去重并保留各子活动的状态', () => {
 const now = Date.parse('2026-11-14T12:00:00+08:00') / 1000, day = Math.floor((now + 28800) / 86400);
 const parent = (start, end, subActivity) => ({ type: '捞尸人联动活动', startTime: start, endTime: end, subActivity });
 const child = (subActivityType, openTime, closeTime) => ({ subActivityType, openTime, closeTime });
 const current = parent(now - 100, now + 100, [
  child(27, now - 90, now - 10),
  child(28, now - 90, now - 10),
  child(29, now + 50, now + 150),
  child(29, now - 40, now + 20),
  child(30, now + 150, now + 200),
 ]);
 const expired = parent(now - 400, now - 200, [child(29, now - 40, now + 20)]);
 const upcoming = parent(now + 200, now + 500, [child(28, now - 50, now + 300)]);
 const result = buildActivityDirectory({ festivals: [expired, current, upcoming, upcoming], festivalPushDay: day }, { now, calendar: [] });
 assert.equal(result['river-series'].status, '进行中');
 assert.deepEqual(Object.fromEntries(result['river-series'].children.map(row => [row.name, row.status])), {
  '酆都诡事': '进行中', '酆都法旨': '进行中', '龙王罗盘': '即将开始', '驱邪除祟': '未开放',
 });
 assert.equal(result['river-series'].children.length, 4);
 assert.equal(result.snowball.status, '未开放');
 const childBeforeParent = buildActivityDirectory({
  festivals: [parent(now + 200, now + 500, [child(29, now - 50, now + 300)])],
 }, { now });
 assert.equal(childBeforeParent['river-series'].children.find(row => row.name === '酆都法旨').status, '即将开始');
 const ended = buildActivityDirectory({ festivals: [expired] }, { now });
 assert.equal(ended['river-series'].status, '未开放');
 const incomplete = buildActivityDirectory({ festivals: [parent(0, 0, [child(29, now - 50, now + 50)])] }, { now });
 assert.equal(incomplete['river-series'].status, '待同步');
 const noEvidence = buildActivityDirectory({ festivals: [], seriesSnapshotDay: day }, { now });
 assert.equal(noEvidence['river-series'].status, '待同步');
 assert.equal(noEvidence.snowball.status, '待同步');
 const confirmedEmpty = buildActivityDirectory({ festivals: [], festivalPushDay: day }, { now });
 assert.equal(confirmedEmpty['river-series'].status, '未开放');
 assert.equal(confirmedEmpty.snowball.status, '未开放');
});
await test('新手七日登录根据独立推送日期及窗口判断，缺失时间不猜测', () => {
 const now = Date.parse('2026-11-14T12:00:00+08:00') / 1000, day = Math.floor((now + 28800) / 86400);
 const status = client => buildActivityDirectory(client, { now })['daily-events'].children.find(row => row.id === 'newbie').status;
 assert.equal(status({ seriesSnapshotDay: day, festivals: [], newbieActivity: null }), '待同步', '礼包重置日期不能代替服务端推送');
 assert.equal(status({ newbiePushDay: day, newbieActivity: {} }), '待同步');
 assert.equal(status({ newbiePushDay: day - 1, newbieActivity: null }), '待同步');
 assert.equal(status({ newbiePushDay: day, newbieActivity: null }), '未开放');
 assert.equal(status({ newbiePushDay: day, newbieActivity: { startTime: 0 } }), '未开放');
 assert.equal(status({ newbieActivity: { startTime: now - 3600 } }), '进行中');
 assert.equal(status({ newbieActivity: { startTime: now + 3600 } }), '即将开始');
 assert.equal(status({ newbieActivity: { startTime: now - 9*86400 } }), '未开放');
 assert.equal(status({ newbieActivity: { startTime: now - 3600, finishTime: now - 60 } }), '未开放');
});
await test('真实42击杀/已领40样本按击杀档位判断，不把40当作已领40档',async()=>{
 const f=await commentsEighteenFixture();Object.assign(f.responses.EvilExpelInfoRequest,{killTotal:42,claimed:40});
 let r=await readActivityStatistics(f.client,f.config,f.player);assert.equal(r.items.find(r=>r.name==='驱邪除祟').rewards,'已达成已领 · 8/15 档');
 f.responses.EvilExpelInfoRequest.killTotal=45;r=await readActivityStatistics(f.client,f.config,f.player);assert.match(r.items.find(r=>r.name==='驱邪除祟').rewards,/可领 1 档/);
});
await test('过期/未来冲榜入口移除，缺少开放快照不猜；不再发送无响应分页',async()=>{
 const f=await commentsEighteenFixture(),tabs=activityRankCatalog(f.client,f.config,f.player);assert(tabs.some(t=>t.key==='pirate'));assert(!tabs.some(t=>['orders','stages'].includes(t.key)));
 const first=await readActivityRanking(f.client,f.config,f.player,'pirate',1);assert.equal(first.totalPages,1);assert.match(first.reason,/分页暂不可用/);
 await assert.rejects(()=>readActivityRanking(f.client,f.config,f.player,'pirate',2),/只支持首屏/);assert(!f.reads.some(r=>r.name==='OpenRankLeaderBoardRequest'));
 f.client.openRankActivity=null;assert(!activityRankCatalog(f.client,f.config,f.player).some(t=>t.kind==='open'));
});
await test('地图宣战与普通/优先队列来自真实字段，舰队任务不采用允许任务清单',async()=>{
 const f=await commentsEighteenFixture();f.settings.treasure.enabled=true;f.settings.treasure.fleetIds=['1远征船'];
 const r=await readWorldOverview(f.client,f.config,f.player,f.settings,ledger,{mapLoader:async()=>f.map});
 const war=r.cityWars.find(w=>w.cityId===f.targetCity);assert.equal(war.attack,8);assert.equal(war.priorityAttack,2);assert.equal(war.battles,1);
 assert.equal(r.fleets[0].task,'空闲');assert.equal(r.fleets[0].target,'—');assert.equal(r.fleets[1].task,'城战');assert.equal(r.fleets[2].task,'万吨/货轮');
 assert(r.routes.some(route=>route.layer==='traffic'));assert.equal(r.points.filter(p=>p.layer==='traffic').length,1);assert.equal(r.treasures[0].inbound,2);
});
await test('地图缺少他人行军数据不写零，缺少目标坐标不造航线',async()=>{
 const f=await commentsEighteenFixture();f.fail.add('WorldInfoRequest');const r=await readWorldOverview(f.client,f.config,f.player,f.settings,ledger,{mapLoader:async()=>f.map});assert.equal(r.treasures[0].inbound,null);assert.equal(r.layers.traffic,'未同步');
 f.fail.clear();f.responses.WorldInfoRequest.fleets.at(-1).startGridIdx=0;const next=await readWorldOverview(f.client,f.config,f.player,f.settings,ledger,{mapLoader:async()=>f.map});assert(!next.routes.some(route=>route.layer==='traffic'));
});
await test('真实城战排队回包省略格子时按cityId识别，不把返程城市行军说成城战',async()=>{
 const f=await commentsEighteenFixture();Object.assign(f.fleets[1],{state:5,cityId:f.targetCity,targetCityId:0,curGridIdx:0});
 let r=await readWorldOverview(f.client,f.config,f.player,f.settings,ledger,{mapLoader:async()=>f.map});assert.equal(r.fleets[1].task,'城战');assert.match(r.fleets[1].state,/城战.*排队/);
 Object.assign(f.fleets[1],{state:2,targetCityId:f.fleets[0].cityId,targetGridIdx:f.map.cityInfo[f.fleets[0].cityId].gridIdx});
 r=await readWorldOverview(f.client,f.config,f.player,f.settings,ledger,{mapLoader:async()=>f.map});assert.equal(r.fleets[1].task,'城市行军');
});
await test('城战详情读取失败不把未知状态说成没有宣战',async()=>{
 const f=await commentsEighteenFixture();const r=await readWorldTarget(f.client,f.protocol,f.config,f.player,f.settings,ledger,{layer:'cities',key:'city-'+f.targetCity});assert(r.notes.some(n=>n.includes('未确认')));assert(!r.notes.some(n=>n.includes('不是本联盟当前有效宣战目标')));
});
await test('进度和条件分列，真实开关限制不被执行成功覆盖',()=>{
 const r=runtimeProgress({key:'schedule.pirate',enabled:true,blockedBy:[]},{text:'今日免费扫荡次数已用完（15/15）',state:'waiting'},{counters:{pirateSweeps:11}},{running:true,connected:true});assert.match(r.progress,/15\/15/);
 const blocked=runtimeProgress({key:'forge.enabled',enabled:true,blockedBy:['基地总控']},{text:'已完成',state:'ok'},{counters:{forgeStarts:2}},{running:true,connected:true});assert.match(blocked.condition,/基地总控/);
 const pending=runtimeProgress({key:'forge.enabled',enabled:false,blockedBy:[]},{text:'等待确认2单',state:'pending'},{counters:{}},{running:true,connected:true});assert.match(pending.condition,/已关闭.*等待确认/);
 const treasure={key:'treasure.enabled',enabled:true,blockedBy:[]};
 for(const reward of ['今日奖励 0/3','今日奖励 2/3','今日奖励 3/3','今日奖励未同步']){
  const view=runtimeProgress(treasure,{text:'当前没有可读取的万吨货轮',state:'waiting'},{counters:{treasureDispatches:4}},{running:true,connected:true,treasureReward:reward});
  assert.equal(view.progress,'本工具今日出征 4次 · '+reward);assert.equal(view.condition,'当前没有可读取的万吨货轮');
 }
 const gift=runtimeProgress({key:'schedule.guildTitleReward',enabled:true,blockedBy:[]},{text:'今日职级礼包已领取',state:'waiting'},{counters:{}},{running:true,connected:true});assert.equal(gift.progress,'今日职级礼包已领取');assert.equal(gift.condition,'—');
});
await test('页面脚本可解析，已覆盖的旧入口移除且独有编队保留',()=>{
 for(const m of PAGE.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g))new vm.Script(m[1]);
 for(const id of ['loot-run','tasks-plan','tasks-run','hunt-view','pirate-tracker','activities-list'])assert(!PAGE.includes('id="'+id+'"'),id);
 for(const id of ['lineup-game-view','activity-stats-table','inventory-query','world-map-fleets'])assert.equal((PAGE.match(new RegExp('id="'+id+'"','g'))??[]).length,1,id);
 assert.doesNotMatch(PAGE,/id="formation-view"/);
 assert(PAGE.includes('当前进度'));assert(PAGE.includes('当前条件'));assert(PAGE.includes('width:165px'));assert(PAGE.includes('width:100px'));
});
await test('英雄与藏品免广告招募分别按游戏计数及配置上限显示',async()=>{
 const { protocol }=await commentsEighteenFixture();
 const type=protocol.OnWaterResponse;
 const water=type.decode(type.encode({adv:[{id:2,gotTimes:0},{id:7,gotTimes:3}]}).finish());
 const config={tables:{AdvEffectCfg:{data:[{id:2,dailyLimit:4},{id:7,dailyLimit:3}]}}};
 const adRecruit=adRecruitCounts(water.adv,config);
 const hero={key:'schedule.heroAdRecruit',enabled:true},antique={key:'schedule.antiqueAdRecruit',enabled:true};
 const present=(control,counts,observation=null)=>runtimeProgress(control,observation,undefined,{running:true,connected:true,adRecruit:counts});
 assert.equal(present(hero,adRecruit).progress,'今日 0/4 次');
 assert.equal(present(antique,adRecruit).progress,'今日 3/3 次');
 assert.equal(present(antique,adRecruit).condition,'今日次数已用完');
 assert.equal(present(antique,adRecruit,{state:'pending',text:'上次招募待确认'}).condition,'上次招募待确认');
 assert.equal(present(hero,adRecruitCounts(water.adv.slice(1),config)).progress,'今日次数待同步');
 assert.equal(present(hero,adRecruitCounts([...water.adv,water.adv[0]],config)).progress,'今日次数待同步');
 assert.equal(present(hero,adRecruitCounts(water.adv,null)).progress,'今日次数待同步');
});
await test('海商王总览使用当前活动窗口与同一期的实际船况',()=>{
 const time=Date.parse('2026-11-14T04:00:00Z')/1000;
 const event={period:2002,startTime:time-100,endTime:time+200};
 const trade={period:event.period,startTime:event.startTime,arrival:time+50,checkedAt:time};
 const old={text:'航行中，预计 10:00:00 到港',state:'waiting',checkedAt:time-1};
 const view=(tradeWindow,now,readback=trade,observation=old)=>merchantOverview(
  merchantActivityWindow({tradeWindow},now,true),readback,observation,now,true
 );
 assert.match(view(event,time).progress,/第 2002 期/);
 assert.equal(view(event,time).observation.text,'航行中，预计 12:00:50 到港');
 assert.equal(view(event,time+50).observation.text,'预计到港时间已到，等待确认船况');
 assert.equal(view(event,time,{...trade,period:2001}).observation.text,'等待确认本期船况');
 assert.equal(view(event,time,{...trade,startTime:event.startTime-60}).observation.text,'等待确认本期船况');
 assert.equal(view(event,time,trade,{text:'上次走商待确认',state:'pending',checkedAt:time}).observation.text,'上次走商待确认');
 assert.deepEqual(view(event,time+200),{active:false,observation:{text:'海商王本期已结束',state:'waiting',checkedAt:null}});
 assert.equal(view({period:0,startTime:0,endTime:0},time).observation.text,'海商王当前未开放');
 assert.equal(view({...event,startTime:time+1},time).observation.text,'海商王本期尚未开始');
});
console.log('十八项批注专项 '+count+'/'+count+' 通过');
