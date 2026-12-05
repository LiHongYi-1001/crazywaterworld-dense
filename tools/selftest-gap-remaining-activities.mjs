import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {loadProtocol} from '../src/proto.mjs';import {defaultSettings,createUsageLedger} from '../src/automation-settings.mjs';
import {prepareUsageLedgerSQLite,activateUsageLedgerSQLite} from '../src/usage-ledger-migration.mjs';
import {closeSQLiteUsageStorage} from '../src/usage-ledger-sqlite.mjs';
import {bindSceneVerification,sceneVerification,startSceneLedgers} from '../src/scene-verification.mjs';
import {heroRaidRows,heroRaidStages,restoreHeroRaidProgress} from '../src/hero-raid.mjs';
import {readWeekMerchant,serviceWeekMerchant} from '../src/week-merchant-auto.mjs';import {readHeroRaidAuto,serviceHeroRaidAuto} from '../src/hero-raid-auto.mjs';import {readWelfareExtras,serviceWelfareExtras,seasonCardSelection} from '../src/welfare-extras.mjs';
const protocol=loadProtocol(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-remaining-'));let total=0;const test=async(name,fn)=>{await fn();console.log('通过：'+name);total++;};
function fixture(group){
 const settings=defaultSettings();settings[group].enabled=true;settings[group].dailyLimit=20;
 const time=Math.floor(Date.now()/1000),player={worldId:'1000001',playerId:'9007199254740993',level:30,power:1000},table=data=>({data}),event={type:5,period:1001,startTime:time-100,endTime:time+3600},order={gotRwdId:[],order:[{id:'木材',num:2},{id:'木材',num:3}],isGotFinal:false},season={isPaid:true,gotDaily:false,customId:[101,201,301]},pass={activePay:false,score:100,endTime:time+3600,got:[]},wheel={gift:[],gotInfo:{times:0,gotStage:0}},raid={raidId:1001,passedStage:0,startTime:time-100,finishTime:time+3600,drawTimesInfo:{times:0,gotIndex:0},order:{orderId:1,gotOrderId:0,gotTimes:0}},month={cardItem:[{type:1,endTime:time+10000,gotDailyReward:false},{type:2,endTime:time-1,gotDailyReward:false}]},stock={木材:20,周转盘币:5,英雄副本抽卡券:5},writes=[],reports=[],heroes=[{heroId:'甲',level:1,power:1000,star:1}];
 const config={tables:{ModuleOpenCfg:table([{moduleId:'周活动',playerLevel:14}]),WeekOrderRwdCfg:table([{periodId:1001,rwdId:1},{periodId:1001,rwdId:2}]),ActivitySkinCfg:table([{activeId:1001,freeReward:['RUBY',1]}]),ActivitySkinDailyCfg:table([{activeId:1001,day:1},{activeId:1001,day:2}]),HeroRaidCfg:table([{id:1001,name:'验证英雄'}]),HeroRaidStageCfg:table([1,2].map(n=>({raidId:1001,stageId:1000+n,level:n}))),HeroRaidOrderCfg:table([1,2].map(n=>({raidId:1001,orderId:n,unlockDay:1,orderList:[['木材',5]]}))),HeroRaidOrderRewardCfg:table([{raidId:1001,orderCount:1}]),HeroRaidLotteryTimesCfg:table([{raidId:1001,index:1,reqTimes:1}]),SeasonCardCfg:table([{choiceLibs:[[1],[2],[3]]}]),SeasonCardChoiceCfg:table([1,2,3].map(n=>({libId:n,rwdId:n*100+1,season:1}))),CardGameBattlePassCfg:table([{rwdId:1,reqScore:10,freeReward:[['GOLD',1]],payReward:[['GOLD',2]]}]),WeekLotteryPeriodCfg:table([{periodId:1001}])}};
 let mode='',hook=null,manual=false;const pack=(name,body)=>protocol[name].decode(protocol[name].encode(body).finish()),reward={asset:[{id:'GOLD',num:1}]};
 const client={connected:true,skinActivity:{activeId:1001,startTime:time-100,endTime:time+3600,gotDay:0,paid:false,gotFree:false},heroRaids:[raid],festivals:[{activityId:'9007199254740999',startTime:time-100,endTime:time+3600,subActivity:[{subActivityType:22,openTime:time-100,closeTime:time+3600}]}],request:async(name,body={},response,timeout,opts)=>{
  if(name==='MonthCardRequest')return pack('MonthCardResponse',month);
  if(name==='OnWaterRequest')return{building:[],workerOrder:[],orderOfTheDay:{orderNum:0}};
  if(name==='AllResourceRequest')return{list:[]};
  if(name==='CargoShipsRequest')return{ship:[]};
  if(name==='MuseumInfoRequest')return{exploreStages:[],exhibitions:[]};
  if(name==='WeekInfoRequest')return pack('WeekInfoResponse',{activityTime:[event]});if(name==='WeekOrderInfoRequest')return pack('WeekOrderInfoResponse',order);if(name==='AllItemRequest')return{items:Object.entries(stock).map(([itemId,num])=>({itemId,num}))};if(name==='AllHeroRequest')return{heroes};if(name==='SeasonCardRequest')return pack('SeasonCardResponse',season);if(name==='BattlePassRequest')return pack('BattlePassResponse',pass);if(name==='WeekLotteryInfoRequest')return pack('WeekLotteryInfoResponse',wheel);
  hook?.();if(opts.beforeSend()!==true)throw Object.assign(Error('未发送'),{notSent:true});pack(name,body);writes.push({name,body});if(mode==='unknown')throw Error('连接断开');let reply;
  if(name==='FinishWeekOrderRequest'){stock.木材-=5;const id=order.gotRwdId.length+1;order.gotRwdId.push(id);order.order=[{id:'木材',num:5}];reply={randomRwdId:id,newOrder:order.order};}
  else if(name==='HeroRaidFinishOrderRequest'){stock.木材-=5;reply={order:{...raid.order,gotOrderId:raid.order.orderId,orderId:Math.min(2,raid.order.orderId+1)},reward};}
  else if(name==='HeroRaidGotOrderRewardRequest')reply={order:{...raid.order,gotTimes:raid.order.gotOrderId},reward};
  else if(name==='HeroRaidPrizeRequest'){stock.英雄副本抽卡券--;reply={gotInfo:{times:raid.drawTimesInfo.times+1,gotIndex:raid.drawTimesInfo.gotIndex},reward,prizeIndex:1,heroIds:[]};}
  else if(name==='HeroRaidGotRewardRequest')reply={gotInfo:{times:raid.drawTimesInfo.times,gotIndex:1},reward,heroIds:[]};
  else if(name==='HeroRaidChallengeRequest'){if(mode==='wonPush')raid.passedStage=body.stageId;reply={raidId:1001,stageId:body.stageId,...(mode==='lose'?{}:{reward})};}
  else if(name==='SkinActiveGotFreeRequest')reply={reward};
  else if(name==='SkinActiveGotDailyRequest')reply={gotDay:client.skinActivity.gotDay+1,reward};
  else if(name==='WeekLotteryPrizeRequest'){stock.周转盘币--;wheel.gotInfo.times++;reply={prizeIndex:1,gotInfo:wheel.gotInfo,reward,heroIds:[]};}
  else if(name==='BattlePassGotRewardRequest'){pass.got=[{id:1,freeGot:true,payGot:pass.activePay}];reply={reward,got:pass.got};}
  else throw Error('未声明写请求 '+name);
  if(mode==='lostReply')throw Error('已执行丢包');return reply;
 },sendWatch:async(name,body,opts)=>{hook?.();if(opts.beforeSend()!==true)throw Object.assign(Error('未发送'),{notSent:true});pack(name,body);writes.push({name,body});if(mode==='unknown')throw Error('未知');if(name==='WeekOrderGotFinalRequest')order.isGotFinal=true;else if(name==='SeasonCardGotDailyRequest')season.gotDaily=true;else if(name==='MonthCardDailyRewardRequest'){month.cardItem.find(c=>c.type===body.type).gotDailyReward=true;}else throw Error('未声明无回包写请求');}};
 const ledger=createUsageLedger('qa',{file:path.join(dir,Math.random()+'.json')}),service=({weekMerchant:serviceWeekMerchant,heroRaidAuto:serviceHeroRaidAuto,welfareExtras:serviceWelfareExtras})[group],run=()=>service(client,config,{player,getSettings:()=>settings,ledger,enabled:()=>true,manualRunning:()=>manual,report:r=>reports.push(r)});
 return{settings,player,client,config,ledger,event,order,raid,stock,month,season,pass,wheel,writes,reports,heroes,run,mode:v=>mode=v,hook:v=>hook=v,manual:v=>manual=v};
}
await test('不差钱商人合并重复材料，按整单提交并最终领奖',async()=>{const f=fixture('weekMerchant');await f.run();await f.run();await f.run();assert.equal(f.stock.木材,10);assert.deepEqual(f.writes.map(w=>w.name),['FinishWeekOrderRequest','FinishWeekOrderRequest','WeekOrderGotFinalRequest']);assert.equal(f.order.isGotFinal,true);});
await test('商人材料保留、黑白名单和每日交单上限均可阻止提交',async()=>{for(const kind of ['reserve','block','allow','limit']){const f=fixture('weekMerchant'),p=f.settings.weekMerchant;if(kind==='reserve')p.keepStock=16;if(kind==='block')p.blockedMaterials=['木材'];if(kind==='allow')p.allowedMaterials=['石头'];if(kind==='limit'){p.dailyLimit=1;f.ledger.confirm(f.ledger.reserve({weekMerchantOrders:1}));}await f.run();assert.equal(f.writes.length,0,kind);}});
await test('最终领奖独立于交单日限，未知订单跨重建暂停',async()=>{const f=fixture('weekMerchant');f.order.gotRwdId=[1,2];f.settings.weekMerchant.dailyLimit=0;await f.run();assert.equal(f.writes[0].name,'WeekOrderGotFinalRequest');const g=fixture('weekMerchant');g.mode('unknown');await g.run();g.mode('');await g.run();assert.equal(g.writes.length,1);assert.equal(g.ledger.pendingCounters().weekMerchantOrders,1);});
await test('商人读取门撤销释放日限；只读预览不写账本',async()=>{const f=fixture('weekMerchant');await readWeekMerchant(f.client,f.config,f.settings);assert.deepEqual(f.ledger.keyRecords(),{});f.hook(()=>f.settings.weekMerchant={...f.settings.weekMerchant});await f.run();assert.equal(f.writes.length,0);assert.equal(f.ledger.snapshot().counters.weekMerchantOrders,0);});
function hero(){const f=fixture('heroRaidAuto');f.settings.heroRaidAuto.raidIds=['1001'];return f;}
await test('超凡只读预览保持未知凭据、事件及防重键，挂机按通关进度核销',async()=>{
 const f=hero();Object.assign(f.settings.heroRaidAuto,{challenge:true,targetStage:2});
 const ledgers=startSceneLedgers(fs.mkdtempSync(path.join(dir,'raid-scene-')));
 try{
  bindSceneVerification(f.client,{account:'qa',player:()=>f.player,ledgers});
  const journal=sceneVerification(f.client,'heroRaid','1001:'+f.raid.startTime);
  const ticket=await journal.prepare({raidId:1001,stageId:1001},{guardKey:'old-battle',guardUntil:f.raid.finishTime*1000});
  await journal.transition(ticket,'unknown',{source:'模拟丢回包'});
  const evidence=()=>ledgers.read(ledgers.file('challenge',{readOnly:true}),db=>({
   status:db.prepare('SELECT status FROM verification_operation WHERE id=?').get(ticket.id).status,
   events:db.prepare('SELECT COUNT(*) AS n FROM verification_event WHERE operation=?').get(ticket.id).n,
   guarded:journal.handled('old-battle'),
  }));
  const preview=()=>readHeroRaidAuto(f.client,f.config,f.player,f.settings,undefined,f.ledger);
  const before=evidence();assert.equal(before.status,'unknown');assert.equal(before.guarded,false);
  assert.equal((await preview()).actions.length,0);f.raid.passedStage=1001;
  for(let i=0;i<2;i++){
   const plan=await preview();assert.deepEqual(plan.actions.map(a=>a.stageId),[1002]);
   assert.match(plan.notes.join('；'),/等待挂机核销/);assert.deepEqual(evidence(),before);
  }
  assert.equal(f.writes.length,0);
  f.settings.heroRaidAuto.dailyLimit=1;
  f.ledger.confirm(f.ledger.reserve({heroRaidActions:1}));
  await f.run();
  assert.deepEqual(evidence(),{status:'confirmed',events:before.events+1,guarded:true});assert.equal(f.writes.length,0);
 }finally{await ledgers.close();}
});
await test('SQLite 总额度包含预占，耗尽即不再拟交单，周商人最终领奖独立',async()=>{
 const f=hero();Object.assign(f.settings.heroRaidAuto,{orders:true,dailyLimit:1});
 Object.assign(f.settings.weekMerchant,{enabled:true,claimReward:true,dailyLimit:1});
 f.settings.factory.demandPriority=['heroRaid','merchant'];
 const file=path.join(dir,'shared-quota.json'),open=()=>createUsageLedger('qa',{file});
 let ledger=open();const held=ledger.reserve({heroRaidActions:1,weekMerchantOrders:1});
 prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);ledger=open();
 try{
  const heroPlan=()=>readHeroRaidAuto(f.client,f.config,f.player,f.settings,undefined,ledger);
  const merchantPlan=()=>readWeekMerchant(f.client,f.config,f.settings,{player:f.player,ledger});
  const run={player:f.player,getSettings:()=>f.settings,ledger,enabled:()=>true,report:r=>f.reports.push(r)};
  for(const confirmed of [false,true]){
   if(confirmed)ledger.confirm(held);
   for(const plan of [await heroPlan(),await merchantPlan()]){
    assert.equal(plan.actions.length,0);assert.match(plan.notes.join('；'),/1\/1/);
   }
   await serviceWeekMerchant(f.client,f.config,run);await serviceHeroRaidAuto(f.client,f.config,run);
   assert.equal(f.writes.length,0);
  }
  f.settings.heroRaidAuto.dailyLimit=2;assert.equal((await heroPlan()).actions[0].kind,'order');
  f.order.gotRwdId=[1,2];assert.equal((await merchantPlan()).actions[0].kind,'claim');
  await serviceWeekMerchant(f.client,f.config,run);assert.deepEqual(f.writes.map(w=>w.name),['WeekOrderGotFinalRequest']);
  assert.equal(ledger.snapshot().counters.weekMerchantOrders,1);
 }finally{closeSQLiteUsageStorage(file);}
});
await test('多个超凡活动依次分配剩余额度，抽卡受库存和单独券限约束，仍能领取其他奖励',async()=>{
 const f=hero();const pref=f.settings.heroRaidAuto;
 Object.assign(pref,{raidIds:['1001','1002'],draw:true,dailyTickets:3,dailyLimit:3,keepTickets:1});
 const second={...structuredClone(f.raid),raidId:1002};
 f.client.heroRaids.push(second);f.config.tables.HeroRaidCfg.data.push({id:1002,name:'第二个活动'});
 f.config.tables.HeroRaidLotteryTimesCfg.data.push({raidId:1002,index:1,reqTimes:1});
 const preview=(options)=>readHeroRaidAuto(f.client,f.config,f.player,f.settings,undefined,f.ledger,options);
 const kinds=plan=>plan.actions.map(a=>[a.raidId,a.kind]);
 f.ledger.confirm(f.ledger.reserve({heroRaidActions:2,heroRaidTickets:2}));
 assert.deepEqual(kinds(await preview()),[[1001,'draw']]);
 assert.deepEqual(kinds(await preview({manualRunning:id=>id===1001})),[[1002,'draw']]);
 pref.dailyLimit=6;f.stock.英雄副本抽卡券=2;pref.dailyTickets=8;
 assert.deepEqual(kinds(await preview()),[[1001,'draw']],'两个活动共享同一份券库存和保留线');
 second.drawTimesInfo.times=1;pref.dailyTickets=2;
 assert.deepEqual(kinds(await preview()),[[1002,'drawClaim']],'券额度耗尽仍列后续活动达标领奖');
 await f.run();assert.deepEqual(f.writes.map(w=>w.name),['HeroRaidGotRewardRequest']);
 assert.equal(f.ledger.snapshot().counters.heroRaidTickets,2);
});
await test('超凡英雄预览和交单共用库存，高优商人先占，调换顺位即可交单',async()=>{
 const f=hero();f.settings.heroRaidAuto.orders=true;f.stock.木材=5;
 f.settings.factory.demandPriority=['merchant','heroRaid'];
 let bagReads=0;const request=f.client.request;
 f.client.request=(name,...args)=>{if(name==='AllItemRequest')bagReads++;return request(name,...args);};
 const preview=()=>readHeroRaidAuto(f.client,f.config,f.player,f.settings,{},f.ledger);
 const blocked=await preview();assert.equal(bagReads,1);
 assert.equal(blocked.actions.some(a=>a.kind==='order'),false);
 assert.match(blocked.notes.join('；'),/订单受限：木材需 5，库存 5，不差钱商人预留 5，本单可用 0/);
 await f.run();assert.equal(f.writes.length,0);
 f.settings.factory.demandPriority.reverse();
 assert.ok((await preview()).actions.some(a=>a.kind==='order'));
 await f.run();assert.equal(f.writes.length,1);assert.equal(f.stock.木材,0);
});
await test('英雄订单在交单前重算变化的高优预留；已完成的周订单释放库存',async()=>{
 const f=hero();f.settings.heroRaidAuto.orders=true;f.settings.factory.demandPriority=['merchant','heroRaid'];
 f.stock.木材=5;f.order.isGotFinal=true;
 const request=f.client.request;let reads=0;
 f.client.request=(name,...args)=>{if(name==='AllItemRequest'&&++reads===2)f.order.isGotFinal=false;return request(name,...args);};
 await f.run();assert.equal(reads,2);assert.equal(f.writes.length,0);assert.match(f.reports.at(-1).reason,/不差钱商人预留 5/);
 f.order.isGotFinal=true;await f.run();assert.equal(f.writes.length,1);
});
await test('高优材料未同步不交英雄订单，独立的达标奖励仍可领取',async()=>{
 const f=hero();f.settings.heroRaidAuto.orders=true;f.settings.factory.demandPriority=['merchant','heroRaid'];
 f.raid.drawTimesInfo.times=1;const request=f.client.request;
 f.client.request=(name,...args)=>name==='WeekOrderInfoRequest'?Promise.reject(Error('未同步')):request(name,...args);
 const plan=await readHeroRaidAuto(f.client,f.config,f.player,f.settings,{},f.ledger);
 assert.equal(plan.actions.some(a=>a.kind==='order'),false);assert.match(plan.notes.join('；'),/订单受限/);
 await f.run();assert.deepEqual(f.writes.map(w=>w.name),['HeroRaidGotRewardRequest']);
});
await test('同一库存只给一个英雄订单，发送前库存有推送则撤销预占',async()=>{
 const f=hero();f.settings.heroRaidAuto.orders=true;f.settings.factory.demandPriority=['heroRaid'];f.stock.木材=5;
 const listeners=[];f.client.on=(event,listener)=>{if(event==='message')listeners.push(listener);};
 const second={...f.raid,raidId:1002,order:{...f.raid.order}};
 f.client.heroRaids.push(second);f.settings.heroRaidAuto.raidIds.push('1002');
 f.config.tables.HeroRaidCfg.data.push({id:1002,name:'第二个活动'});
 f.config.tables.HeroRaidOrderCfg.data.push({...f.config.tables.HeroRaidOrderCfg.data[0],raidId:1002});
 const view=await readHeroRaidAuto(f.client,f.config,f.player,f.settings,{},f.ledger);
 assert.deepEqual(view.actions.filter(a=>a.kind==='order').map(a=>a.raidId),[1001]);
 assert.match(view.notes.join('；'),/本次前序订单占用 5，本单可用 0/);
 f.hook(()=>{for(const notify of listeners)notify({name:'SCUpdateItem'});});
 await f.run();assert.equal(f.writes.length,0);assert.equal(f.ledger.snapshot().counters.heroRaidActions,0);
});
await test('基地未决仅保护本角色同材料，预览、发送前检查均生效',async()=>{
 const f=hero();f.settings.heroRaidAuto.orders=true;f.settings.factory.demandPriority=['heroRaid'];
 const reserve=(key,material,playerId=f.player.playerId)=>f.ledger.reserve({},{},{},{uniqueKey:key,
  details:{kind:'baseSpend',worldId:String(f.player.worldId),playerId:String(playerId),materials:[material]}});
 const preview=()=>readHeroRaidAuto(f.client,f.config,f.player,f.settings,{},f.ledger);
 reserve('base-other-item','石头');reserve('base-other-role','木材','1000002');
 assert.ok((await preview()).actions.some(a=>a.kind==='order'));
 const lock=reserve('base-same-item','木材'),blocked=await preview();
 assert.equal(blocked.actions.some(a=>a.kind==='order'),false);assert.match(blocked.notes.join('；'),/木材 有前次材料消耗待确认/);
 await f.run();assert.equal(f.writes.length,0);f.ledger.cancel(lock);
 f.hook(()=>assert.throws(()=>reserve('base-send-race','木材'),/木材 有前次材料消耗待确认/));
 await f.run();assert.equal(f.writes.length,1);assert.equal(f.ledger.snapshot().counters.heroRaidActions,1);
 assert.equal(f.ledger.hasKey('base-send-race'),false);
});
await test('同一库存英雄丢回包后，自动和手动周单都等结果，其他材料可继续',async()=>{
 const f=hero();Object.assign(f.settings.weekMerchant,{enabled:true,dailyLimit:5});f.settings.heroRaidAuto.orders=true;
 f.settings.factory.demandPriority=['heroRaid','merchant'];f.stock.木材=5;
 f.mode('unknown');await f.run();f.mode('');
 const merchant=()=>readWeekMerchant(f.client,f.config,f.settings,{player:f.player,ledger:f.ledger});
 const runMerchant=()=>serviceWeekMerchant(f.client,f.config,{player:f.player,getSettings:()=>f.settings,ledger:f.ledger,enabled:()=>true,report:r=>f.reports.push(r)});
 assert.equal((await readHeroRaidAuto(f.client,f.config,f.player,f.settings,undefined,f.ledger)).actions.length,0);
 assert.equal((await merchant()).actions.length,0);await runMerchant();
 const {activityView,runWeekOrder}=await import('../src/activities.mjs');
 const current=await activityView(f.client,[],f.config);
 await assert.rejects(runWeekOrder(f.client,f.config,f.settings,f.ledger,()=>true,'submit',{orderKey:current.order.orderKey},{player:f.player}),/预留|待确认/);
 assert.deepEqual(f.writes.map(w=>w.name),['HeroRaidFinishOrderRequest']);
 f.stock.石头=5;f.order.order=[{id:'石头',num:5}];assert.equal((await merchant()).actions[0]?.kind,'submit');
 f.order.order=[{id:'木材',num:5}];f.raid.order.gotOrderId=1;await f.run();
 assert.equal((await merchant()).actions[0]?.kind,'submit');
});
await test('周商人未决含精确用料，英雄优先也等同料，别的材料、角色照常',async()=>{
 const f=hero();Object.assign(f.settings.weekMerchant,{enabled:true,dailyLimit:5});f.settings.heroRaidAuto.orders=true;
 f.settings.factory.demandPriority=['heroRaid','merchant'];f.stock.木材=5;
 const runMerchant=()=>serviceWeekMerchant(f.client,f.config,{player:f.player,getSettings:()=>f.settings,ledger:f.ledger,enabled:()=>true,report:r=>f.reports.push(r)});
 f.mode('unknown');await runMerchant();f.mode('');
 const preview=()=>readHeroRaidAuto(f.client,f.config,f.player,f.settings,undefined,f.ledger);
 assert.equal((await preview()).actions.length,0);await f.run();assert.equal(f.writes.length,1);
 const record=Object.values(f.ledger.keyRecords()).find(r=>!r.confirmed);assert.deepEqual(record.details.quotedItems,[{id:'木材',count:5}]);
 f.stock.石头=5;f.config.tables.HeroRaidOrderCfg.data[0].orderList=[['石头',5]];assert.equal((await preview()).actions[0]?.kind,'order');
 f.config.tables.HeroRaidOrderCfg.data[0].orderList=[['木材',5]];f.order.gotRwdId=[1];await runMerchant();assert.equal((await preview()).actions[0]?.kind,'order');
});
await test('旧且无报价的周单只在原期按实际材料保护，新期与独立材料正常',async()=>{
 const f=hero();f.settings.heroRaidAuto.orders=true;f.settings.factory.demandPriority=['heroRaid'];f.stock.木材=5;
 const scope='week-merchant:'+f.player.worldId+':'+f.player.playerId+':'+f.event.period+':'+f.event.startTime;
 f.ledger.reserve({},{},{},{uniqueKey:scope+':old',details:{scope,expected:{kind:'submit',got:[]}}});
 const preview=()=>readHeroRaidAuto(f.client,f.config,f.player,f.settings,undefined,f.ledger);
 assert.equal((await preview()).actions.length,0);
 f.order.order=[{id:'石头',num:5}];assert.equal((await preview()).actions[0]?.kind,'order');
 f.order.order=[{id:'木材',num:5}];f.event.startTime++;assert.equal((await preview()).actions[0]?.kind,'order');
 assert.equal(f.ledger.keyRecord(scope+':old').confirmed,false);
});
await test('上版手动周单只有哈希，自动周单和英雄仍按当前同单同料防重',async()=>{
 const f=hero();Object.assign(f.settings.weekMerchant,{enabled:true,dailyLimit:5});f.settings.heroRaidAuto.orders=true;
 f.settings.factory.demandPriority=['heroRaid','merchant'];f.stock.木材=5;
 const {activityView}=await import('../src/activities.mjs'),{createHash}=await import('node:crypto');
 const order=(await activityView(f.client,[],f.config)).order;
 const key='week-order:'+createHash('sha256').update(JSON.stringify(['submit',order.orderKey,null])).digest('hex');
 f.ledger.reserve({},{},{},{uniqueKey:key});
 const merchant=()=>readWeekMerchant(f.client,f.config,f.settings,{player:f.player,ledger:f.ledger});
 const preview=()=>readHeroRaidAuto(f.client,f.config,f.player,f.settings,undefined,f.ledger);
 assert.equal((await merchant()).actions.length,0);assert.equal((await preview()).actions.length,0);
 await f.run();assert.equal(f.writes.length,0);
 f.stock.石头=5;f.config.tables.HeroRaidOrderCfg.data[0].orderList=[['石头',5]];assert.equal((await preview()).actions[0]?.kind,'order');
 f.event.startTime++;assert.equal((await merchant()).actions[0]?.kind,'submit');assert.equal(f.ledger.keyRecord(key).confirmed,false);
});
await test('手动周单发包前跨期撤销，回读时跨期保留未知',async()=>{
 const {activityView,runWeekOrder}=await import('../src/activities.mjs');
 for(const phase of ['before','after']){
  const f=hero();f.settings.factory.demandPriority=['merchant'];const player=f.player;
  const view=await activityView(f.client,[],f.config),request=f.client.request;
  if(phase==='before')f.hook(()=>{f.client.serverClockOffsetMs=7200000;});
  else f.client.request=async(name,...args)=>{const reply=await request(name,...args);if(name==='FinishWeekOrderRequest')f.client.serverClockOffsetMs=7200000;return reply;};
  await assert.rejects(runWeekOrder(f.client,f.config,f.settings,f.ledger,()=>true,'submit',{orderKey:view.order.orderKey},{player}),/变化|未确认/);
  assert.equal(f.writes.length,phase==='before'?0:1);
  assert.equal(f.ledger.snapshot().uncertain,phase==='before'?0:1);
 }
});
await test('SQLite 旧活动已结束须重读库存与新期才解占，原疑单继续留存',async()=>{
 const f=hero();Object.assign(f.settings.weekMerchant,{enabled:true,dailyLimit:5});f.settings.heroRaidAuto.orders=true;
 f.settings.factory.demandPriority=['heroRaid','merchant'];f.stock.木材=5;
 const now=Math.floor(Date.now()/1000),actor=f.player.worldId+':'+f.player.playerId;
 let stamp=Date.now()-86400000;const file=path.join(dir,'order-cross-day.json'),open=()=>createUsageLedger('qa',{file,now:()=>stamp});
 let ledger=open();
 const scope='hero-raid-auto:'+actor+':1001:'+(now-100000),oldKey=scope+':old';
 ledger.reserve({heroRaidActions:1},{},{},{uniqueKey:oldKey,details:{scope,expected:{kind:'order',raidId:1001,start:now-100000,end:now-7200,target:2,costs:[{id:'石头',num:5}]}}});
 const weekScope='week-merchant:'+actor+':99:'+(now-100000),oldWeek=weekScope+':old';
 ledger.reserve({weekMerchantOrders:1},{},{},{uniqueKey:oldWeek,details:{kind:'activityOrderSpend',worldId:f.player.worldId,playerId:f.player.playerId,scope:weekScope,endTime:now-7200,materials:['木材'],expected:{kind:'submit',got:[]}}});
 prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);stamp+=86400000;closeSQLiteUsageStorage(file);ledger=open();
 const preview=()=>readHeroRaidAuto(f.client,f.config,f.player,f.settings,undefined,ledger);
 assert.equal((await preview()).actions[0]?.kind,'order');assert.equal(ledger.keyRecord(oldKey).details.orderHoldReleased,undefined);
 assert.equal((await readWeekMerchant(f.client,f.config,f.settings,{player:f.player,ledger})).actions[0]?.kind,'submit');
 const {orderSpendDetails}=await import('../src/order-material-spends.mjs');
 const reserve=()=>ledger.reserve({},{},{},{uniqueKey:'base-spend:test',details:{kind:'baseSpend',worldId:f.player.worldId,playerId:f.player.playerId,materials:['木材']}});
 assert.throws(reserve,/木材/);
 await serviceHeroRaidAuto(f.client,f.config,{player:f.player,getSettings:()=>f.settings,ledger,enabled:()=>true,report:r=>f.reports.push(r)});
 assert.deepEqual(f.writes.map(w=>w.name),['HeroRaidFinishOrderRequest']);
 for(const key of [oldKey,oldWeek]){assert.equal(ledger.keyRecord(key).confirmed,false);assert.equal(ledger.keyRecord(key).details.orderHoldReleased,true);}
 const base=reserve();assert.throws(()=>ledger.reserve({},{},{},{uniqueKey:'hero-raid-auto:'+actor+':new',details:orderSpendDetails(f.player.worldId,f.player.playerId,[{id:'木材',num:1}])}),/木材/);
 ledger.cancel(base);closeSQLiteUsageStorage(file);
});
await test('英雄已有材料订单与累计订单奖励分步确认，不买材料',async()=>{const f=hero();f.settings.heroRaidAuto.orders=true;await f.run();await f.run();assert.deepEqual(f.writes.map(w=>w.name),['HeroRaidFinishOrderRequest','HeroRaidGotOrderRewardRequest']);assert.equal(f.raid.order.gotTimes,1);assert.equal(f.stock.木材,15);});
await test('英雄耗券与累计招募奖励分别执行，日限和保留量阻止多抽',async()=>{const f=hero();Object.assign(f.settings.heroRaidAuto,{draw:true,dailyTickets:1});await f.run();await f.run();await f.run();assert.deepEqual(f.writes.map(w=>w.name),['HeroRaidPrizeRequest','HeroRaidGotRewardRequest']);assert.equal(f.stock.英雄副本抽卡券,4);const g=hero();Object.assign(g.settings.heroRaidAuto,{draw:true,dailyTickets:5,keepTickets:5});await g.run();assert.equal(g.writes.length,0);});
await test('英雄已确认胜利但尚无进度推送时直接继续下一关',async()=>{
 const f=hero();Object.assign(f.settings.heroRaidAuto,{challenge:true,targetStage:2});
 await f.run();assert.equal(f.raid.passedStage,1001);
 f.raid.passedStage=0;
 await f.run();await f.run();
 assert.deepEqual(f.writes.map(row=>row.body.stageId),[1001,1002]);
 assert.equal(heroRaidRows(f.config,f.client.heroRaids,Math.floor(Date.now()/1000))[0].passed,2);
});
await test('限时副本重连按账号、角色和期次恢复已通关关卡，跳过未通关和旧期记录',async()=>{
 const f=hero(),stages=heroRaidStages(f.config,1001),dir2=fs.mkdtempSync(path.join(dir,'raid-progress-'));
 const services=startSceneLedgers(dir2),period='1001:'+f.raid.startTime;
 const bind=(client,player=f.player)=>bindSceneVerification(client,{account:'qa',player:()=>player,ledgers:services});
 try {
  bind(f.client);
  const journal=sceneVerification(f.client,'heroRaid',period,'手动');
  for(const stageId of [1001,1002]){
   const ticket=await journal.prepare({raidId:1001,stageId},{guardKey:period+':'+stageId,guardUntil:f.raid.finishTime*1000});
   await journal.transition(ticket,'confirmed',{result:stageId===1001?'已通关':'未通关',guard:stageId===1001});
  }
  for(const [player,startTime,passed] of [[f.player,f.raid.startTime,1001],[{...f.player,playerId:'2'},f.raid.startTime,0],[f.player,f.raid.startTime+1,0]]){
   const snapshot={...f.raid,startTime},reconnected={heroRaids:[snapshot]};
   bind(reconnected,player);
   restoreHeroRaidProgress(reconnected,player,snapshot,stages,{ledger:f.ledger});
   assert.equal(snapshot.passedStage,passed);
  }
 } finally {await services.close();}
});
await test('英雄副本重开托管后拦住第二轮挑战，材料订单仍可处理',async()=>{
 const f=hero(),runs=new Map();
 Object.assign(f.settings.heroRaidAuto,{challenge:true,targetStage:2,oncePerDay:true});
 f.mode('wonPush');
 const run=advanceRounds=>serviceHeroRaidAuto(f.client,f.config,{player:f.player,getSettings:()=>f.settings,
  ledger:f.ledger,advanceRounds,enabled:()=>true,report:row=>f.reports.push(row)});
 await run(runs);
 await run(new Map());
 assert.equal(f.writes.length,1);assert.match(f.reports.at(-1).reason,/今日已开始一轮/);
 f.settings.heroRaidAuto.orders=true;
 await run(new Map());
 assert.deepEqual(f.writes.map(w=>w.name),['HeroRaidChallengeRequest','HeroRaidFinishOrderRequest']);
});
await test('英雄失败限制随真实养成变化恢复；手动运行时让位',async()=>{const f=hero();Object.assign(f.settings.heroRaidAuto,{challenge:true,targetStage:2,maxFailures:1});f.mode('lose');await f.run();await f.run();assert.equal(f.writes.length,1);f.heroes[0].power++;await f.run();assert.equal(f.writes.length,2);f.manual(true);f.heroes[0].power++;await f.run();assert.equal(f.writes.length,2);});
await test('英雄未知耗券保留次数，不换活动或抽卡目标绕过',async()=>{const f=hero();Object.assign(f.settings.heroRaidAuto,{draw:true,dailyTickets:5});f.mode('unknown');await f.run();f.mode('');await f.run();assert.equal(f.writes.length,1);assert.equal(f.ledger.pendingCounters().heroRaidTickets,1);});
await test('英雄读取门撤销、活动日未解锁和订单保留量均阻止写入',async()=>{const f=hero();f.settings.heroRaidAuto.orders=true;f.hook(()=>f.settings.heroRaidAuto={...f.settings.heroRaidAuto});await f.run();assert.equal(f.writes.length,0);assert.equal(f.ledger.snapshot().counters.heroRaidActions,0);const g=hero();g.settings.heroRaidAuto.orders=true;g.config.tables.HeroRaidOrderCfg.data[0].unlockDay=2;await g.run();assert.equal(g.writes.length,0);});
await test('赛季卡必须已购买且各组自选齐全，不代选',async()=>{for(const kind of ['paid','missing','duplicate','group']){const f=fixture('welfareExtras');f.settings.welfareExtras.seasonCard=true;if(kind==='paid')f.season.isPaid=false;if(kind==='missing')f.season.customId.pop();if(kind==='duplicate')f.season.customId[1]=101;if(kind==='group')f.season.customId[1]=999;await f.run();assert.equal(f.writes.length,0,kind);}const f=fixture('welfareExtras');f.settings.welfareExtras.seasonCard=true;await f.run();await f.run();assert.equal(f.writes.length,1);assert.equal(f.season.gotDaily,true);});
await test('赛季卡各奖励库独立按最近赛季核对，不能用旧版本选项',()=>{const f=fixture('welfareExtras');f.player.worldId='2000001';f.config.tables.SeasonCardChoiceCfg.data.push({libId:1,rwdId:102,season:2});assert.equal(seasonCardSelection(f.config,f.player,f.season).ready,false);f.season.customId[0]=102;assert.equal(seasonCardSelection(f.config,f.player,f.season).ready,true);});
await test('周转盘只耗已有币，每次1币且受每日上限和保留量约束',async()=>{const f=fixture('welfareExtras');Object.assign(f.settings.welfareExtras,{wheel:true,wheelDailyCoins:1,wheelKeep:3});f.event.type=4;await f.run();await f.run();assert.equal(f.writes.length,1);assert.equal(f.stock.周转盘币,4);assert.equal(f.ledger.snapshot().counters.welfareWheelCoins,1);});
await test('周转盘回包丢失先回读次数和扣币，未执行未知不能重复发',async()=>{const f=fixture('welfareExtras');Object.assign(f.settings.welfareExtras,{wheel:true,wheelDailyCoins:3});f.event.type=4;f.mode('lostReply');await f.run();f.mode('');await f.run();assert.equal(f.writes.length,1);assert.equal(Object.values(f.ledger.keyRecords()).some(r=>!r.confirmed),false);const g=fixture('welfareExtras');Object.assign(g.settings.welfareExtras,{wheel:true,wheelDailyCoins:3});g.event.type=4;g.mode('unknown');await g.run();g.mode('');await g.run();assert.equal(g.writes.length,1);});
await test('水世界牌战令只领免费和已经购买的档位，不发购买协议',async()=>{for(const paid of [false,true]){const f=fixture('welfareExtras');f.settings.welfareExtras.snapPass=true;f.pass.activePay=paid;await f.run();await f.run();assert.equal(f.writes.length,1);assert.equal(f.writes[0].name,'BattlePassGotRewardRequest');assert.equal(f.pass.got[0].payGot,paid);}});
await test('补充福利读取门撤销释放次数，预览不创建执行记录',async()=>{const f=fixture('welfareExtras');f.settings.welfareExtras.seasonCard=true;await readWelfareExtras(f.client,f.config,f.player,f.settings);assert.deepEqual(f.ledger.keyRecords(),{});f.hook(()=>f.settings.welfareExtras={...f.settings.welfareExtras});await f.run();assert.equal(f.writes.length,0);assert.equal(f.ledger.snapshot().counters.welfareExtraActions,0);});
await test('月卡只领生效且今日未领的明确卡种，不续费不领过期卡',async()=>{const f=fixture('welfareExtras');f.settings.welfareExtras.monthCard=true;await f.run();await f.run();assert.equal(f.writes.length,1);assert.deepEqual(f.writes[0].body,{type:1});assert.equal(f.month.cardItem[0].gotDailyReward,true);});
await test('昨日日卡未决跨 SQLite 重开防重，同日同卡只发一次，皮肤独立领取并共用每日额度',async()=>{
 const f=fixture('welfareExtras');Object.assign(f.settings.welfareExtras,{monthCard:true,skinActivity:true,dailyLimit:2});
 let time=Date.now()-86400000;
 const file=path.join(dir,'cross-day.json'),open=()=>createUsageLedger('qa',{file,now:()=>time});
 let ledger=open();
 const scope='welfare-extra:'+f.player.worldId+':'+f.player.playerId,legacyKey=scope+':legacy';
 const expected={kind:'month',request:'MonthCardDailyRewardRequest',body:{type:1},cardType:1,endTime:f.month.cardItem[0].endTime,label:'领取普通月卡每日奖励',costs:[]};
 ledger.reserve({welfareExtraActions:1},{},{},{uniqueKey:legacyKey,details:{scope,day:Math.floor((time/1000+28800)/86400),expected}});
 prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);time+=86400000;
 ledger=open();
 const run=()=>serviceWelfareExtras(f.client,f.config,{player:f.player,getSettings:()=>f.settings,ledger,enabled:()=>true,report:r=>f.reports.push(r)});
 const preview=()=>readWelfareExtras(f.client,f.config,f.player,f.settings,{ledger});
 assert.deepEqual((await preview()).actions.map(a=>a.kind),['month','skinFree']);assert.equal(ledger.snapshot().uncertain,1);
 f.mode('unknown');await Promise.all([run(),run()]);assert.equal(f.writes.length,1);
 closeSQLiteUsageStorage(file);ledger=open();f.mode('');
 assert.deepEqual((await preview()).actions.map(a=>a.kind),['skinFree']);await run();await run();
 assert.deepEqual(f.writes.map(w=>w.name),['MonthCardDailyRewardRequest','SkinActiveGotFreeRequest']);
 assert.equal(ledger.snapshot().counters.welfareExtraActions,2);assert.equal(ledger.snapshot().uncertain,2);
 assert.deepEqual((await preview()).actions,[]);f.month.cardItem[0].gotDailyReward=true;await run();
 assert.equal(ledger.snapshot().uncertain,1);assert.equal(ledger.keyRecord(legacyKey).confirmed,false);
 closeSQLiteUsageStorage(file);
});
await test('同日普通月卡状态暂不可读，独立皮肤免费档照常执行',async()=>{
 const f=fixture('welfareExtras');Object.assign(f.settings.welfareExtras,{monthCard:true,skinActivity:true});
 f.mode('unknown');await f.run();f.mode('');const request=f.client.request;
 f.client.request=(n,...a)=>{if(n==='MonthCardRequest')throw Error('模拟查询超时');return request(n,...a);};
 const plan=await readWelfareExtras(f.client,f.config,f.player,f.settings,{ledger:f.ledger});
 assert.deepEqual(plan.actions.map(a=>a.kind),['skinFree']);assert.match(plan.notes.join(' '),/月卡状态读取失败/);
 await f.run();assert.deepEqual(f.writes.map(w=>w.name),['MonthCardDailyRewardRequest','SkinActiveGotFreeRequest']);
 assert.equal(f.ledger.snapshot().uncertain,1);
});
await test('旧键已确认的月卡遇陈旧回读不会重领，同日另一种月卡可领',async()=>{
 const f=fixture('welfareExtras');f.settings.welfareExtras.monthCard=true;
 const endTime=f.month.cardItem[0].endTime;f.month.cardItem[1].endTime=endTime;
 const scope='welfare-extra:'+f.player.worldId+':'+f.player.playerId,day=Math.floor((Date.now()/1000+28800)/86400);
 const ticket=f.ledger.reserve({welfareExtraActions:1},{},{},{uniqueKey:scope+':old',details:{scope,day,
  expected:{kind:'month',cardType:1,body:{type:1},endTime,label:'普通月卡'}}});
 f.ledger.confirm(ticket);
 const plan=await readWelfareExtras(f.client,f.config,f.player,f.settings,{ledger:f.ledger});
 assert.deepEqual(plan.actions.map(a=>a.cardType),[2]);await f.run();await f.run();
 assert.deepEqual(f.writes.map(w=>w.body.type),[2]);
});
await test('皮肤只领本次推送的免费礼包，已购日奖励须独立开关',async()=>{const f=fixture('welfareExtras');f.settings.welfareExtras.skinActivity=true;await f.run();await f.run();assert.equal(f.writes.length,1);assert.equal(f.writes[0].name,'SkinActiveGotFreeRequest');f.settings.welfareExtras.skinPaidDaily=true;await f.run();assert.equal(f.writes.length,1);f.client.skinActivity.paid=true;await f.run();await f.run();assert.equal(f.writes.length,2);assert.equal(f.client.skinActivity.gotDay,1);});
await test('皮肤活动未同步或已过期不凭配置猜测领取',async()=>{const f=fixture('welfareExtras');f.settings.welfareExtras.skinActivity=true;delete f.client.skinActivity;await f.run();assert.equal(f.writes.length,0);});
await test('双节捞月战令使用类型9且只领取已有积分档',async()=>{const f=fixture('welfareExtras');f.settings.welfareExtras.catcherPass=true;f.client.festivals[0].subActivity.push({subActivityType:7,openTime:f.client.festivals[0].startTime,closeTime:f.client.festivals[0].endTime});f.config.tables.NationalDayBattlePassCfg={data:[{rwdId:1,reqScore:10,freeReward:[['GOLD',1]],payReward:[]}]};await f.run();await f.run();assert.equal(f.writes.length,1);assert.equal(f.writes[0].body.type,9);});
console.log(total+'组剩余活动与福利专项通过');
