process.on('uncaughtException',error=>{console.error(error.stack);process.exitCode=1;});
// 排行榜仅查询专项：协议页码、活动窗口、精确ID和禁止写操作。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {loadProtocol} from '../src/proto.mjs';
import {activityRankCatalog,readActivityRanking} from '../src/activity-rankings.mjs';
import {readActivityStatistics} from '../src/activity-statistics.mjs';
import {buildActivityDirectory} from '../src/activity-directory.mjs';
import {automationWireId} from '../src/automation-policy.mjs';
const p=loadProtocol(),time=Math.floor(Date.now()/1000),player={level:37,playerId:'9007199254740993'},config={tables:{ModuleOpenCfg:{data:['冲榜活动','周活动','世界','跨服积分赛'].map(moduleId=>({moduleId,playerLevel:10}))}}};
let count=0;const test=async(name,fn)=>{await fn();count++;console.log('通过：'+name);};
function client(handler){const c={openRankActivity:{activityTime:[1,2,3,4].map(type=>({type,startTime:time-100,endTime:time+1000}))},festivals:[],calls:[],request:async(n,b,r)=>{assert(!/Got|Claim|Challenge|Buy/.test(n),'排行榜不能发写请求');c.calls.push({n,b});p[n].decode(p[n].encode(b).finish());const value=await handler(n,b);return p[r].decode(p[r].encode(value).finish());}};return c;}
const mine={rank:2,playerId:automationWireId(player.playerId),nickname:'自己',power:1000,value:300};
await test('剿匪/杀敌/订单/闯关按各自枚举查询，自己ID不丢精度',async()=>{for(const[key,type]of [['pirate',3],['war',4],['orders',1],['stages',2]]){const c=client((n,b)=>{assert.equal(n,'OpenRankInfoRequest');assert.equal(b.type,type);return{endTime:time+300,leaderBoard:{item:[mine],myItem:mine,page:1,totalPage:2}};});const v=await readActivityRanking(c,config,player,key);assert.equal(v.rows[0].score,300);assert.equal(v.rows[0].own,true);assert.equal(v.mine.rank,2);assert.equal(v.totalPages,1);}});
await test('冲榜仅展示实证支持的首屏和本人名次，不发送已知超时分页',async()=>{const c=client(n=>{assert.equal(n,'OpenRankInfoRequest');return{endTime:time+300,leaderBoard:{item:[mine],myItem:mine,page:1,totalPage:2}};});const v=await readActivityRanking(c,config,player,'pirate',1);assert.equal(v.totalPages,1);assert.match(v.reason,/分页暂不可用/);await assert.rejects(()=>readActivityRanking(c,config,player,'pirate',2),/只支持首屏/);assert.equal(c.calls.length,1);});
await test('已结束活动不请求后续榜单，低等级不提供不可用入口',async()=>{const c=client(()=>({endTime:time-1}));assert.match((await readActivityRanking(c,config,player,'war')).reason,/未开放|结束/);assert.equal(c.calls.length,1);assert.equal(activityRankCatalog(c,config,{level:1}).length,0);});
await test('积分赛页码和世界Boss伤害字段正确；未返回本人名次不编造',async()=>{const c=client((n,b)=>{if(n==='LeagueRankRequest'){assert.equal(b.page,2);return{items:[{rank:21,playerId:5,nickname:'玩家',avatar:{image:1,frame:0},score:800,power:1000,worldId:1001001}],maxPage:3};}if(n==='WorldBossInfoRequest')return{info:{bossId:3,gridIdx:100,bestDamage:0,gotRewardLevel:0}};return{rankList:[{rank:1,playerId:5,nickname:'玩家',avatar:{image:1,frame:0},damage:3429469,power:1000}]};});const league=await readActivityRanking(c,config,player,'league',2);assert.equal(league.mine,null);assert.equal(league.rows[0].score,800);assert.equal((await readActivityRanking(c,config,player,'world-boss')).rows[0].score,3429469);});
await test('酆都榜只在子活动开放时加入，活动ID精确编码',async()=>{const c=client((n,b)=>{assert.equal(n,'ActivityRankRequest');assert.deepEqual(b.activityId,automationWireId('9007199254740995'));assert.equal(b.type,p.ActivityRankType.AR_DAILY_COMPASS);assert.equal(b.page,1);return{item:[],page:1,totalPage:1};});c.festivals=[{activityId:'9007199254740995',type:'酆都活动',startTime:time-100,endTime:time+300,subActivity:[{subActivityType:28,openTime:time-50,closeTime:time+200},{subActivityType:27,openTime:time+20}]}];const tabs=activityRankCatalog(c,config,player).filter(t=>t.kind==='festival');assert.equal(tabs.length,1);assert.match((await readActivityRanking(c,config,player,tabs[0].key)).reason,/暂无玩家/);});
await test('无Boss、比拼分组中和接口异常分别保留真实状态',async()=>{const c=client(n=>n==='WorldBossInfoRequest'?{info:{bossId:0,gridIdx:0,bestDamage:0,gotRewardLevel:0}}:{grouping:true});assert.match((await readActivityRanking(c,config,player,'world-boss')).reason,/没有开放/);assert.match((await readActivityRanking(c,config,player,'week-cross')).reason,/分组/);const failed=client(()=>{throw Error('读取超时');});await assert.rejects(()=>readActivityRanking(failed,config,player,'league'),/读取超时/);});
await test('非法类型、过期活动、非法页码不能注入任意协议请求',async()=>{const c=client(()=>{throw Error('不应请求');});await assert.rejects(()=>readActivityRanking(c,config,player,'GotRewardRequest'),/暂不支持/);await assert.rejects(()=>readActivityRanking(c,config,player,'league',0),/页码/);await assert.rejects(()=>readActivityRanking(c,config,player,'activity:123:7'),/暂不支持/);assert.equal(c.calls.length,0);});
await test('冲榜0基首屏同样不伪造后续页，活动窗口排除过期与未来类型',async()=>{const c=client(()=>({endTime:time+300,leaderBoard:{item:[mine],myItem:mine,page:0,totalPage:2}}));assert.equal((await readActivityRanking(c,config,player,'pirate')).totalPages,1);c.openRankActivity.activityTime=[{type:1,startTime:time-100,endTime:time-1},{type:2,startTime:time+100,endTime:time+200},{type:3,startTime:time-10,endTime:time+300}];const tabs=activityRankCatalog(c,config,player);assert(tabs.some(t=>t.key==='pirate'));assert(!tabs.some(t=>['orders','stages'].includes(t.key)));});
await test('活动目录合并四类冲榜，当前期、过期和旧配置组各自可核对',()=>{
 const c=client(()=>{throw Error('目录不能发榜单请求');});
 c.openRankActivity.activityTime[0].endTime=time-1;
 const d=buildActivityDirectory(c,{now:time,rankUnlocked:true,items:[{
  id:'open:3',startTime:time-100,status:'进行中',claimable:true,progress:'200 分',
 }]});
 const group=d['open-rank'];
 assert.deepEqual(group.children.filter(row=>row.status==='进行中').map(row=>row.rankKey),['stages','pirate','war']);
 assert.equal(group.status,'进行中');
 assert.equal(group.claimable,true);
 assert.equal(group.children.find(row=>row.id==='open:3').progress,'200 分');
 assert.deepEqual(d['daily-events'].children.map(row=>row.id),['open:3','open:4','newbie']);
});
await test('海商王利润榜只查首屏，串期回包及他人名次不能冒充本人',async()=>{
 const enabled={tables:{ModuleOpenCfg:{data:[{moduleId:'海商王',playerLevel:10}]}}};
 const event={period:3001,startTime:time-100,endTime:time+300};
 const own={...mine,score:0}, other={rank:1,playerId:5,nickname:'榜首',score:42};
 let rows=[own,other], change=false;
 const c=client((name,body)=>{
  assert.equal(name,'TradeRankRequest');assert.deepEqual(body,{page:1});
  if(change)c.tradeWindow={...event,period:3002};
  return {item:rows,myItem:other,totalPage:3};
 });
 c.tradeWindow=event;
 assert(activityRankCatalog(c,enabled,player).some(row=>row.key==='merchant'));
 const read=page=>readActivityRanking(c,enabled,player,'merchant',page);
 const ranking=await read();
 assert.deepEqual(ranking.rows.map(row=>row.rank),[1,2]);
 assert.deepEqual([ranking.mine.playerId,ranking.mine.score,ranking.totalPages],[player.playerId,0,1]);
 rows=[other];assert.equal((await read()).mine,null);
 await assert.rejects(()=>read(2),/只支持首屏/);
 change=true;await assert.rejects(()=>read(),/期次/);
 c.tradeWindow={...event,endTime:time-1};await assert.rejects(()=>read(),/未开放/);
 assert.equal(c.calls.length,3);
});
await test('军备竞赛验证有效榜单、结算和本人记录精度',async()=>{
 const data={roomLevel:3,subjectId:1,settleTime:time+300,rankList:[
  {rank:2,playerId:mine.playerId,nickname:'自己',score:automationWireId('9007199254740995'),level:30,avatar:{image:0,frame:0}},
  {rank:1,playerId:5,nickname:'玩家',score:0,level:30,avatar:{image:0,frame:0}},
 ]};
 const viewConfig={tables:{...config.tables,CrossRankSubjectCfg:{data:[{subjectId:1,name:'种田发育'}]},
  CrossRankDailyRwdCfg:{data:[{subjectId:1,level:2,needScore:50},{subjectId:1,level:3,needScore:100},{subjectId:1,level:3,needScore:500}]}}};
 const c=client(n=>{assert.equal(n,'CrossRankInfoRequest');return data;});
 const read=()=>readActivityRanking(c,viewConfig,player,'week-cross');
 const active=await read();
 assert.deepEqual([active.status,active.subjectName,active.roomLevel,active.endTime],['active','种田发育',3,time+300]);
 assert.deepEqual(active.rows.map(row=>row.rank),[1,2]);
 assert.equal(active.rows[0].score,0);
 assert.equal(active.mine.score,'9007199254740995');
 assert.deepEqual(active.goals,[{tier:1,score:100,met:true},{tier:2,score:500,met:true}]);
 data.rankList.push(data.rankList[0]);
 assert.equal((await read()).mine,null);
 assert((await read()).goals.every(goal=>goal.met===null));
 data.settleTime=time-1;
 assert.equal((await read()).status,'settled');
});
const militaryDirectoryConfig={tables:{
 ModuleOpenCfg:{data:[{moduleId:'周活动',playerLevel:17}]},
 CrossRankDailyRwdCfg:{data:[{subjectId:6,level:41,needScore:1500},{subjectId:6,level:41,needScore:24000}]},
 LimitedPackCfg:{data:[{id:90000,type:'日礼包',price:0,weekDay:1,limitedTimes:1},
  {id:90001,type:'日礼包',price:1,weekDay:1,limitedTimes:1}]},
}};
const militaryRankData={grouping:false,roomLevel:44,subjectId:6,settleTime:time+300,
 rankList:[{...mine,score:0,level:37,avatar:{image:0,frame:0}}],gotDailyRewardIdx:0};
async function militaryDirectory(rank, shopItems=[]) {
 const c=client((name,body)=>{
  if(name==='CrossRankInfoRequest')return rank;
  if(name==='LimitedShopRequest'){
   assert.equal(body.type,1);
   if(!shopItems)throw Error('补给回读超时');
   return {shopItem:shopItems};
  }
  throw Error('夹具没有该活动');
 });
 const {directory}=await readActivityStatistics(c,militaryDirectoryConfig,{...player,worldId:2002001001},null,{directory:true,reuseCalendar:[]});
 return {activity:directory['military-week'],shopReads:c.calls.filter(({n})=>n==='LimitedShopRequest').length};
}
await test('军备目录区分已结算、零值、不完整与分组回包',async()=>{
 const ending=time-1;
 for(const [rank,status,endTime] of [
  [{...militaryRankData,settleTime:ending},'已结束',ending],
  [{grouping:false,subjectId:0,roomLevel:0,settleTime:0,rankList:[]},'待同步',null],
  [{...militaryRankData,subjectId:0},'待同步',null],
  [{grouping:true},'分组中',null],
 ]){
  const {activity,shopReads}=await militaryDirectory(rank);
  assert.deepEqual([activity.status,activity.endTime,activity.claimable,shopReads],[status,endTime,undefined,0]);
 }
});
await test('军备免费补给和积分奖励任一可领即可标记，补给异常保留积分状态',async()=>{
 let {activity}=await militaryDirectory(militaryRankData);
 assert.deepEqual([activity.status,activity.welfare,activity.claimable],['进行中','免费补给可领',true]);
 const allClaimed=[{id:90000,gotTimes:1}];
 ({activity}=await militaryDirectory(militaryRankData,allClaimed));
 assert.deepEqual([activity.welfare,activity.claimable],['免费补给已领',undefined]);
 const pointsAvailable={...militaryRankData,rankList:[{...militaryRankData.rankList[0],score:1500}]};
 ({activity}=await militaryDirectory(pointsAvailable,allClaimed));
 assert.deepEqual([activity.welfare,activity.claimable],['免费补给已领',true]);
 ({activity}=await militaryDirectory(pointsAvailable,null));
 assert.deepEqual([activity.status,activity.welfare,activity.claimable],['进行中','免费补给未同步',true]);
 assert.match(activity.rewards,/可领 1 档/);
});
await test('榜单目录不等挂机队列，详情只在安全时隙查询并拒绝旧连接结果', async () => {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(),'cw-activity-rank-read-'));
 process.env.CW_DATA_DIR = dir;
 const { DATA_DIR, saveStore } = await import('../src/accounts.mjs');
 const { bindConsoleFixtureGuests } = await import('./fixtures/console-guests.mjs');
 const { createConsole } = await import('../src/server.mjs');
 const { GameClient } = await import('../src/client.mjs');
 assert.equal(fs.realpathSync(DATA_DIR),fs.realpathSync(dir));
 const id = 'rank-read-fixture';
 saveStore({ activeId:id, accounts:[{ id, label:'榜单验证', url:'ws://127.0.0.1:1', login:{}, automation:{ enabled:false } }] });
 await bindConsoleFixtureGuests();
 const originalConnect = GameClient.prototype.connect;
 let logins = 0, releaseRound, slots = 0, reconnect = false;
 GameClient.prototype.connect = async function() { logins++; throw Error('排行榜自测禁止登录游戏'); };
 const app = createConsole({ port:0, resourceSync:async()=>null, resourceReleaseCheck:async()=>null,
  giftCodeFetch:async()=>{throw Error('隔离验证');}, captureRecovery:{inspect:()=>({pending:false})} });
 try {
  const origin = await app.listen();
  const get = async route => {
   const r = await fetch(origin+route,{signal:AbortSignal.timeout(2200)});
   return {status:r.status,data:await r.json()};
  };
  const view = '/api/activity-ranks/view?key=week-cross&page=1';
  const offline = await get('/api/activity-ranks');
  assert.deepEqual(offline,{status:200,data:{tabs:[],reason:'连接账号后查看排行榜'}});
  assert.equal((await get(view)).status,400);
  assert.equal(logins,0);
  const session = app.sessions.get(id), c = new GameClient({protocol:p});
  c.socket = {readyState:1};
  c.stop = () => { c.socket = null; c.pending.length = 0; };
  const originalWindow = c.interleaveRead.bind(c);
  let queuedForRead;
  c.interleaveRead = (work, options) => {
   slots++;
   assert.equal(options.acquireTimeout,5000);
   queuedForRead?.();
   return originalWindow(work,options);
  };
  const requests = [];
  c.request = async (request, body, response, timeout, {beforeSend}) => {
   assert(c.readGate, '榜单详情必须进入协议只读时隙');
   assert(beforeSend());
   assert.equal(timeout,10_000);
   assert.deepEqual([request,body,response],['CrossRankInfoRequest',{},'CrossRankInfoResponse']);
   requests.push(request);
   if (reconnect) c.connectionEpoch++;
   return militaryRankData;
  };
  const round = new Promise(resolve => { releaseRound = resolve; });
  Object.assign(session,{client:c,player:{...player,worldId:'2002001',level:100},queueTail:round});
  const catalog = await get('/api/activity-ranks');
  assert.equal(catalog.status,200);
  assert(catalog.data.tabs.some(tab=>tab.key==='week-cross'));
  assert.deepEqual([slots,requests.length],[0,0]);
  c.pending.push({name:'模拟在途游戏请求'});
  const slotQueued = new Promise(resolve => { queuedForRead = resolve; });
  const waiting = get(view);
  await Promise.race([slotQueued, waiting]);
  assert.deepEqual([slots,requests.length],[1,0]);
  c.pending.length = 0;
  const detail = await waiting;
  assert.equal(detail.status,200,JSON.stringify(detail.data));
  assert.equal(detail.data.mine.playerId,player.playerId);
  assert.deepEqual([slots,requests.length],[1,1]);
  assert.equal(session.queueTail,round);
  reconnect = true;
  assert.match((await get(view+'&connectedOnly=1')).data.error,/连接已变化/);
  assert.equal(logins,0);
 } finally {
  releaseRound?.();
  GameClient.prototype.connect = originalConnect;
  app.server.closeAllConnections();
  await app.close();
  const resolved = fs.realpathSync(dir);
  assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));
  assert(path.basename(resolved).startsWith('cw-activity-rank-read-'));
  fs.rmSync(resolved,{recursive:true,force:true});
 }
});
console.log('只读排行榜专项 '+count+'/'+count+' 通过');
