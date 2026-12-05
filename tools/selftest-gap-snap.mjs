import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {loadProtocol} from '../src/proto.mjs';import {defaultSettings,createUsageLedger} from '../src/automation-settings.mjs';import {planSnapRound,readSnapPlan,serviceSnap,snapFreeAllowance} from '../src/snap-auto.mjs';
import {prepareUsageLedgerSQLite,activateUsageLedgerSQLite} from '../src/usage-ledger-migration.mjs';
import {closeSQLiteUsageStorage} from '../src/usage-ledger-sqlite.mjs';
import {festivalTaskExpired,limitedActivityControlClosed} from '../src/activity-automation.mjs';
import {buildActivityDirectory} from '../src/activity-directory.mjs';
const p=loadProtocol(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-snap-'));let total=0;
const test=async(name,fn)=>{await fn();console.log('通过：'+name);total++;};
const board=()=>({mySide:1,rate:1,hand:[{uid:'9007199254740993',heroId:'甲'},{uid:'9007199254740994',heroId:'乙'}],draft:[],round:{round:1,energy:3,choices:['丙'],placementLimits:[]},zones:[{zoneIndex:1,cardLimit:4,unlocked:true,sideA:{power:0,cards:[]},sideB:{power:4,cards:[]},placeLimitA:{limit:1,costCap:2}}]});
function setup(sqlite=false){const settings=defaultSettings();Object.assign(settings.snap,{enabled:true,pve:true,pvp:false,autoStart:true,rate:'1',dailyCards:5,dailyStarts:3,dailyActions:20});const player={worldId:'2002001001',playerId:'9007199254740993'};
 const config={tables:{GameCardCfg:{data:[{heroId:'甲',cost:1,power:2},{heroId:'乙',cost:3,power:9},{heroId:'丙',cost:2,power:5}]},CardGameParamCfg:{data:[{cardLimit:5,freeMatchCount:10,diamondMatchCost:100,matchTime:[['12:30:00','13:29:59']]}]}}};
 const time=Math.floor(Date.now()/1000),mid=Math.floor((time+28800)/86400)*86400-28800+12*3600+45*60,state={pveMatch:board(),pvpInfo:{matchId:'0',remainFree:10,diamondPrice:100,totalPoints:0}},writes=[],reports=[];let stock=6,ruby=1000,hook=null,mode='';
 const client={connected:true,serverClockOffsetMs:(mid-time)*1000,festivals:[{activityId:'9007199254740999',startTime:mid-100,endTime:mid+3600,subActivity:[{subActivityType:22,openTime:mid-100,closeTime:mid+3600}]}],request:async(name,body={},response,timeout,opts)=>{
  if(name==='SnapInfoRequest')return p.SnapInfoResponse.decode(p.SnapInfoResponse.encode(state).finish());if(name==='AllItemRequest')return{items:[{itemId:'活动26中秋_打牌券',num:stock}]};if(name==='AllResourceRequest')return{list:[{res:4,amount:ruby}]};
  hook?.();assert.equal(opts.beforeSend(),true);p[name].decode(p[name].encode(body).finish());writes.push({name,body});if(mode==='unknown')throw Error('未知结果');
  if(name==='SnapStartRequest'){state.pveMatch=board();state.pveMatch.rate=body.rate;stock-=body.rate;return state.pveMatch;}
  if(name==='SnapEndRoundRequest'){if(mode==='settle'){delete state.pveMatch;return{settlement:{winner:1,zoneResults:[]}};}state.pveMatch.round.round++;state.pveMatch.round.choices=[];return{nextRound:state.pveMatch.round};}throw Error('未声明请求 '+name);
 },sendWatch:async(name,body,opts)=>{hook?.();assert.equal(opts.beforeSend(),true);p[name].decode(p[name].encode(body).finish());writes.push({name,body});if(mode==='unknown')throw Error('未知结果');if(name==='SnapPvpToggleTrusteeRequest')state.pvpMatch.myTrustee=true;else if(name==='SnapStartMatchmakingRequest'){state.pvpInfo.matchId='9007199254740995';if(body.useDiamond)ruby-=100;else state.pvpInfo.remainFree--;}}};
 const file=path.join(dir,Math.random()+'.json');
 if(sqlite){fs.writeFileSync(file,JSON.stringify({version:1,accounts:{}}));prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);}
 const ledger=createUsageLedger('qa',{file});return{client,config,settings,player,state,writes,reports,ledger,file,stock:v=>stock=v,ruby:v=>ruby=v,hook:v=>hook=v,mode:v=>mode=v,run:()=>serviceSnap(client,config,{player,getSettings:()=>settings,ledger,enabled:()=>true,report:r=>reports.push(r)})};
}
await test('选牌和真实64位手牌不混淆，遵守能量、单区一张及费用上限',async()=>{const f=setup(),plan=planSnapRound(f.state.pveMatch,f.config);assert.deepEqual(plan.placements,[{cardUid:'1',zoneIndex:1}]);assert.equal(plan.energyUsed,2);await f.run();assert.equal(f.writes[0].body.round,1);assert.equal(f.state.pveMatch.round.round,2);});
await test('锁定、满容量、禁放区域不放牌，选择牌保留在手中',async()=>{for(const kind of ['locked','full','limit']){const f=setup(),z=f.state.pveMatch.zones[0];if(kind==='locked')z.unlocked=false;if(kind==='full')z.sideA.cards=Array(4).fill({uid:'100'});if(kind==='limit')z.placeLimitA.limit=0;const plan=planSnapRound(f.state.pveMatch,f.config);assert.deepEqual(plan.placements,[{cardUid:'1',zoneIndex:0}]);}});
await test('手工草稿、未知卡配置和超额能量不猜测执行',async()=>{const f=setup();f.state.pveMatch.draft=[{cardUid:'1',zoneIndex:1}];await f.run();assert.equal(f.writes.length,0);f.state.pveMatch.draft=[];f.state.pveMatch.hand[0].heroId='未知';await assert.rejects(f.run(),/属性/);});
await test('旧对局优先，服务器终局回执可核实结束',async()=>{const f=setup();f.mode('settle');await f.run();assert.deepEqual(f.writes.map(w=>w.name),['SnapEndRoundRequest']);assert.equal(Object.values(f.ledger.keyRecords()).some(r=>!r.confirmed),false);});
await test('已有券保留与日限同时生效；最大倍率不足两张不降为练习',async()=>{const f=setup();delete f.state.pveMatch;f.settings.snap.keepCards=6;await f.run();assert.equal(f.writes.length,0);f.settings.snap.keepCards=2;f.settings.snap.dailyCards=1;f.ledger.confirm(f.ledger.reserve({snapCards:1}));await f.run();assert.equal(f.writes.length,0);f.settings.snap.dailyCards=0;await f.run();assert.equal(f.writes[0].body.rate,1);assert.equal(f.ledger.snapshot().counters.snapCards,2);const g=setup();delete g.state.pveMatch;g.settings.snap.rate='max';g.stock(1);await g.run();assert.equal(g.writes.length,0);});
await test('练习也受开局数限制；预览不写账本',async()=>{const f=setup();delete f.state.pveMatch;f.settings.snap.rate='0';f.settings.snap.dailyStarts=1;await readSnapPlan(f.client,f.config,f.settings.snap);assert.deepEqual(f.ledger.keyRecords(),{});f.ledger.confirm(f.ledger.reserve({snapStarts:1}));await f.run();assert.equal(f.writes.length,0);});
await test('未知回合跨重启保留，不因棋盘消失重新开局',async()=>{const f=setup();f.mode('unknown');await f.run();delete f.state.pveMatch;f.mode('');await f.run();assert.equal(f.writes.length,1);assert.equal(Object.values(f.ledger.keyRecords()).some(r=>!r.confirmed),true);});
await test('读取门后换设置取消发送并释放次数',async()=>{const f=setup();f.hook(()=>f.settings.snap={...f.settings.snap});await f.run();assert.equal(f.writes.length,0);assert.equal(f.ledger.snapshot().counters.snapActions,0);});
await test('仅游戏时间窗匹配，已有匹配不重复申请',async()=>{const f=setup();delete f.state.pveMatch;f.settings.snap.pvp=true;await f.run();await f.run();assert.equal(f.writes.length,1);assert.equal(f.writes[0].body.useDiamond,false);const g=setup();delete g.state.pveMatch;g.settings.snap.pvp=true;g.settings.snap.autoStart=false;g.client.serverClockOffsetMs-=3600000;await g.run();assert.equal(g.writes.length,0);});
await test('付费匹配受总授权、专项预算及待决钻石占用保护',async()=>{const f=setup();delete f.state.pveMatch;f.settings.snap.pvp=true;f.settings.snap.paidMatch=true;f.state.pvpInfo.remainFree=0;await f.run();assert.equal(f.writes.length,0);f.settings.resources.allowDiamonds=true;f.settings.snap.dailyDiamondBudget=100;f.settings.snap.dailyPaidMatches=1;f.settings.resources.diamondThreshold=850;const reserved=f.ledger.reserve({diamonds:100},{diamonds:2000},{},{uniqueKey:'other:pending'});await f.run();assert.equal(f.writes.length,0);f.ledger.cancel(reserved);await f.run();assert.equal(f.writes[0].body.useDiamond,true);assert.equal(f.ledger.snapshot().counters.diamonds,100);});
await test('付费匹配丢回包后同时核对匹配和余额，仅保存一笔实扣',async()=>{
 const f=setup(true);
 try{
  delete f.state.pveMatch;
  f.state.pvpInfo.remainFree=0;
  Object.assign(f.settings.snap,{pvp:true,paidMatch:true,dailyDiamondBudget:100,dailyPaidMatches:1});
  f.settings.resources.allowDiamonds=true;
  const send=f.client.sendWatch;
  f.client.sendWatch=async(...args)=>{await send(...args);throw Error('模拟匹配成功后响应丢失');};
  await f.run();
  assert.equal(f.ledger.pendingCounters().diamonds,100);
  f.ruby(1000);await f.run();assert.equal(f.ledger.pendingCounters().diamonds,100);
  f.ruby(900);await f.run();
  assert.deepEqual(f.writes.map(row=>row.name),['SnapStartMatchmakingRequest']);
  const [event]=f.ledger.consumptionEvents({scope:'diamond'}).filter(row=>row.phase==='confirmed');
  assert.match(event.business.label,/钻石匹配.*水世界牌/);
  assert.equal(event.playerId,f.player.playerId);
  assert.deepEqual(event.business.actualCost,{id:'RUBY',count:100});
  assert.equal(event.business.balanceAfter,900);
 }finally{closeSQLiteUsageStorage(f.file);}
});
await test('已有匹配精确ID续接到游戏托管，不在客户端重复出牌',async()=>{const f=setup();delete f.state.pveMatch;f.settings.snap.pvp=true;f.state.pvpMatch={matchId:'9007199254740997',myTrustee:false,state:board()};await f.run();await f.run();assert.deepEqual(f.writes.map(w=>w.name),['SnapPvpToggleTrusteeRequest']);});
await test('免费匹配本日基线只降不涨，已发申请与服务器余次交叉约束',async()=>{const f=setup(),scope='snap:test:day';assert.equal(snapFreeAllowance(f.ledger,scope,10,5,10).remaining,5);const t=f.ledger.reserve({},{},{},{uniqueKey:'free:pending',details:{scope,day:10,expected:{kind:'match',body:{useDiamond:false}}}});assert.equal(snapFreeAllowance(f.ledger,scope,10,5,10).remaining,4);assert.equal(snapFreeAllowance(f.ledger,scope,10,3,10).remaining,3);assert.match(snapFreeAllowance(f.ledger,scope,10,4,10).reason,/回涨/);assert.equal(snapFreeAllowance(f.ledger,scope,11,10,10).remaining,10);assert.equal(snapFreeAllowance(f.ledger,scope,11,11,10).remaining,0);f.ledger.cancel(t);});
await test('人工另开人机局且回合递增也不能核销未知旧回合',async()=>{const f=setup();f.mode('unknown');await f.run();f.mode('');f.state.pveMatch=board();f.state.pveMatch.round.round=6;await f.run();assert.equal(f.writes.length,1);assert.equal(Object.values(f.ledger.keyRecords()).some(r=>!r.confirmed),true);});
await test('限时活动未开放时隐藏，开场自动恢复，补领奖和状态待同步保留',()=>{
 const now=1796476800, day=Math.floor((now+28800)/86400);
 const old={startTime:now-60,endTime:now-1,subActivity:[{subActivityType:22,rwdEndTime:now+60},{subActivityType:27}]};
 const client={festivals:[old],festivalPushDay:day};
 assert.equal(festivalTaskExpired(client,'snap.enabled',now),true);
 assert.equal(festivalTaskExpired(client,'welfareExtras.snapPass',now),false);
 assert.equal(festivalTaskExpired(client,'activityAutomation.snap',now),false);
 assert.equal(festivalTaskExpired(client,'snowball.enabled',now),true);
 assert.equal(festivalTaskExpired(client,'riverScore',now),true);
 client.festivals.push({startTime:now+100,endTime:now+200,subActivity:[{subActivityType:22}]});
 assert.equal(festivalTaskExpired(client,'snap.enabled',now),true);
 assert.equal(festivalTaskExpired(client,'snap.enabled',now+101),false);
 assert.equal(festivalTaskExpired({festivals:[]},'snap.enabled',now),false);
 assert.equal(festivalTaskExpired({festivals:[],festivalPushDay:day},'snap.enabled',now),true);
});
await test('挂机只隐藏已确认未开放的限时入口，实时开场与补领奖独立于已保存开关',()=>{
 const now=1796476800, day=Math.floor((now+28800)/86400);
 const client={festivalPushDay:day,seriesSnapshotDay:day,newbiePushDay:day,
  festivals:[{startTime:now+60,endTime:now+120,subActivity:[{subActivityType:27}]}],
  skinActivity:null,beautyWindow:null,newbieActivity:null,openRankActivity:{activityTime:[
   {type:3,startTime:now-900,endTime:now-60},
   {type:4,startTime:now-900,endTime:now-60,rwdEndTime:now+60},
  ]}};
 const isClosed=(key,time=now)=>limitedActivityControlClosed(client,key,time,
  buildActivityDirectory(client,{now:time,snapshotDay:client.festivalPushDay??null,rankUnlocked:true,calendar:[]}));
 for(const key of ['activityAutomation.river','activityAutomation.snap','activityAutomation.beauty',
  'welfareSkin','activityAutomation.skin','activityAutomation.newbie','schedule.pirateRankRewards'])
  assert.equal(isClosed(key),true,key);
 for(const key of ['schedule.warRankRewards','activityAutomation.warRank','activityAutomation.ultra','activityAutomation.weekLottery','activityAutomation.churn'])
  assert.equal(isClosed(key),false,key);
 assert.equal(isClosed('activityAutomation.river',now+61),false);
 assert.equal(isClosed('activityAutomation.warRank',now+61),true);
 delete client.festivalPushDay;
 assert.equal(isClosed('activityAutomation.snap'),false);
 assert.equal(isClosed('activityAutomation.beauty'),false);
 assert.equal(isClosed('activityAutomation.skin'),false);
});
console.log(total+'组水世界牌专项通过');
