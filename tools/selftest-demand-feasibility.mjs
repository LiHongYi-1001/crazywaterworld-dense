import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {baseDemands,surveyBaseAutomation,watchBasePushes} from '../src/base-automation.mjs';
import {defaultSettings, settingsCatalog, validateSettings} from '../src/automation-settings.mjs';
import {createInventoryReservations} from '../src/inventory-reservations.mjs';
import {planWorld, runWorld} from '../src/world.mjs';
import {watchFactorySchedule} from '../src/factory-schedule.mjs';
import {serviceCargo} from '../src/cargo.mjs';
import {loadProtocol} from '../src/proto.mjs';
import {rewardData} from '../src/missing-rewards.mjs';
import {buildActivityDirectory} from '../src/activity-directory.mjs';

let passed=0;
const test=async(name,run)=>{await run();passed++;console.log('通过：'+name);};
function fixture(){
  const settings=defaultSettings();
  Object.assign(settings.factory,{keepStock:0,cooperateNative:true,demandPriority:['merchant','resident','cargo','guildShip','building']});
  const config={materialName:id=>id,tables:{
    BuildingCfg:{data:[{buildingType:'食品厂',name:'食品厂'},{buildingType:'材料厂',name:'材料厂'}]},
    BuildingProduceCfg:{data:[{itemId:'面包',buildType:'食品厂',unlockLevel:1,produceTime:1800,costItem:[['原料',1]]},
      {itemId:'未解锁产品',buildType:'材料厂',unlockLevel:3,produceTime:1800,costItem:[['面包',1]]}]},
    FarmlandPlantCfg:{data:[]},GameParamCfg:{data:[]},BuildingProduceParamCfg:{data:[]}}};
  const buildings=[{buildingId:'1食品厂',type:'食品厂',level:1,factory:{autoProductId:'',factoryQ:[],finishedProducts:[]}},
    {buildingId:'1材料厂',type:'材料厂',level:2,factory:{autoProductId:'',factoryQ:[],finishedProducts:[]}}];
  const stock=new Map([['面包',1],['原料',50]]);
  const requirements=[{id:'面包',num:1},{id:'未解锁产品',num:1}];
  const survey={now:100,serverNow:100,stock,have:id=>stock.get(id)??0,stockKnown:true,productionInputsKnown:true,
    player:{level:42},buildings,factories:[...buildings],orders:[],notes:[],weekOrder:new Map(requirements.map(x=>[x.id,x.num])),
    cargoOrder:new Map([['面包',1]]),cargoOrders:[{cargoIndex:0,requirements:[{id:'面包',num:1}]}],
    orderOfTheDay:{orderNum:0,rewardedNum:0},stockCap:50,factorySlots:6,population:10,futurePopulation:10,maxPopulation:20,
    autoProduceForever:true,cropIds:new Set(),floaters:[],fleets:[]};
  const allocation=extraDemand=>createInventoryReservations(survey,settings,{config,extraDemand});
  const plan=()=>planWorld(survey,{config,settings,enabled:kind=>['startProduce','finishOrder','denyOrder','buildSupply','build'].includes(kind),allowReroll:true,minOrderExp:null});
  return {settings,config,buildings,stock,requirements,survey,allocation,plan};
}
await test('自动领取名单按类型保留建筑、工厂和农田产物，入库后才计订单库存', async()=>{
  const f=fixture(), {config,survey,settings,buildings,stock}=f;
  config.tables.BuildingCfg.data.push({buildingType:'养鱼场'},{buildingType:'研究所'},{buildingType:'农田'});
  config.tables.BuildingUnlockCfg={data:[{buildingId:'1A养鱼码头',buildingType:'养鱼场'}, {buildingId:'3食品厂X',buildingType:'食品厂'},
    {buildingId:'2研究所',buildingType:'研究所'},{buildingId:'1农田',buildingType:'农田'}]};
  config.tables.BuildingUpgradeCfg={data:[{buildingType:'养鱼场',product:[['鱼',1]]},{buildingType:'研究所',product:[['研究点',1]]}]};
  config.tables.FarmlandPlantCfg.data.push({id:'番茄',material:['番茄种子',1],produceNum:5,time:120});
  buildings[0].buildingId='3食品厂X';
  buildings[0].factory.finishedProducts=[{id:'面包',num:2}];
  buildings[0].factory.factoryQ=[{productId:'面包',finishTime:200}];
  buildings.push({buildingId:'1A养鱼码头',type:'养鱼场',level:1,product:[{id:'鱼',num:1}]},
    {buildingId:'2研究所',type:'研究所',level:1,product:[{id:'研究点',num:1}]},
    {buildingId:'1农田',type:'农田',product:[],level:1,farm:{productId:'番茄',ripeTime:50}});
  settings.farm.enabled=true;
  settings.farm.autoPlant=false;
  survey.weekOrder.clear();survey.cargoOrders=[];
  stock.delete('面包');
  const saved=structuredClone(settings);delete saved.factory.blockedCollectionTypes;
  assert.deepEqual(validateSettings(saved).factory.blockedCollectionTypes,[]);
  const excluded=['养鱼场','食品厂','农田'];
  const original=planWorld(survey,{config,settings});
  assert(original.actions.some(step=>step.request==='GainFactoryProduceRequest'));
  assert(original.actions.some(step=>step.request==='FarmHarvestRequest'));
  settings.factory.blockedCollectionTypes=excluded;
  const catalog=settingsCatalog(config);
  assert(excluded.every(type=>catalog.collectionBuildings.some(option=>option.value===type)));
  assert.deepEqual(validateSettings(settings).factory.blockedCollectionTypes,excluded);
  const resident={index:5,workerName:'测试居民',requirements:[{id:'面包',num:2}],level:1,exp:100,gold:100};
  survey.orders=[resident];
  const retained=planWorld(survey,{config,settings,jointPreview:true});
  assert(!retained.actions.some(step=>['GainFactoryProduceRequest','FarmHarvestRequest','WorkerOrderRequest'].includes(step.request)));
  assert.deepEqual(retained.actions.find(step=>step.kind==='collectProduct').body.buildingId,['2研究所']);
  assert.match(retained.notes.join(' '),/产物留在建筑内/);
  assert.equal(retained.orderDecisions[0].status,'productionSkipped');
  assert.match(retained.orderDecisions[0].reason,/面包.*禁止自动领取/);
  assert(retained.jointProduction.skipped.some(order=>order.reason.includes('所需工厂的成品已禁止自动领取')));
  stock.set('面包',2);
  assert(planWorld(survey,{config,settings}).actions.some(step=>step.kind==='finishOrder'));
  survey.orders=[];
  config.tables.BuildingProduceCfg.data.push({itemId:'糕点',buildType:'食品厂',unlockLevel:1,produceTime:1800,costItem:[['原料',1]]});
  settings.factory.keepStock=5;
  assert(planWorld(survey,{config,settings}).actions.some(step=>step.kind==='startProduce' && !step.demandDriven
    && step.body.buildingId==='3食品厂X'));
  buildings[0].factory.autoProductId='糕点';
  assert(planWorld(survey,{config,settings}).actions.some(step=>step.request==='SetFactoryAutoProduceRequest'
    && step.body.buildingId==='3食品厂X' && step.body.productId==='面包'));

  const writes=[];
  const requests=loadProtocol();
  const client={async request(name,body,response,timeout,{beforeSend}={}) {
    if (beforeSend?.()===false) throw Object.assign(Error('未发送'),{notSent:true});
    writes.push([name,body]);return {};
  }};
  const collection=original.actions.filter(step=>['gainFactory','collectProduct'].includes(step.kind)||step.request==='FarmHarvestRequest');
  const execution=await runWorld(client,requests,{actions:collection},{config,settings,allowMutate:true});
  assert.deepEqual(writes,[['CollectBuildingProductRequest',{buildingId:['2研究所']}]],JSON.stringify(execution.results));
  await runWorld(client,requests,{actions:[{...collection.find(step=>step.kind==='collectProduct'),manualCheck:true}]},
    {config,settings,allowMutate:true});
  assert.deepEqual(writes.at(-1)[1].buildingId,['1A养鱼码头','2研究所']);
  const changed=await runWorld(client,requests,{actions:[collection.find(step=>step.kind==='collectProduct')]},
    {config,settings,allowMutate:true,beforeStep:()=>{settings.factory.blockedCollectionTypes=[...excluded,'研究所'];}});
  assert(changed.results[0].skipped);
  assert.match(changed.results[0].error,/名单已变化/);
  assert.equal(writes.length,2);
});
await test('保留成品时领取调度不会因为成品推送唤醒',()=>{
  const client=new EventEmitter();let wakes=0;
  const schedule=watchFactorySchedule(client,{modes:()=>({collect:true,produce:false}),wake:()=>{wakes++;},
    now:()=>100_000,collectionRule:()=>building=>building.buildingId!=='1食品厂'});
  const building={buildingId:'1食品厂',level:1,factory:{factoryQ:[],finishedProducts:[{id:'面包',num:1}]}};
  schedule.checked([building],schedule.version(),true,{slots:6});
  assert.equal(schedule.nextAt(),130_000);
  client.emit('message',{name:'SCUpdateWaterBuilding',body:{building:[building]}});
  assert.equal(wakes,0);
  schedule.dispose();
});
await test('高优受限整单不再占料；库存补齐、在产补齐或工厂升级后自动恢复',()=>{
  for(const recover of [f=>f.stock.set('未解锁产品',1),f=>f.buildings[1].factory.factoryQ.push({productId:'未解锁产品',finishTime:200}),f=>f.buildings[1].level=3]){
    const f=fixture(),before=f.allocation();
    assert.equal(before.available('cargo','面包'),1);assert.equal(before.skipped.length,1);
    const plan=f.plan();assert(!plan.actions.some(a=>a.request==='StartFactoryProduceRequest'));
    recover(f);const after=f.allocation();assert.equal(after.skipped.length,0);assert.equal(after.available('cargo','面包'),0);
  }
});
await test('受限商人保留配置顺位，工厂备货水位与订单分开计算',()=>{
  const f=fixture();
  f.settings.factory.keepStock=80;
  f.settings.factory.demandPriority.unshift('factory');
  const preview=()=>planWorld(f.survey,{config:f.config,settings:f.settings,jointPreview:true}).jointProduction;
  const before=preview();
  assert.deepEqual(before.stockRefill,{priority:0,target:50,count:6});
  assert.deepEqual(before.skipped.map(row=>[row.priority,row.label]),[[1,'不差钱商人']]);
  assert.match(before.skipped[0].reason,/未解锁产品/);
  assert(before.orders.some(row=>row.source==='cargo'));
  f.buildings[1].level=3;
  const after=preview();
  assert.equal(after.skipped.length,0);
  assert(after.orders.some(row=>row.source==='merchant'&&row.priority===1));
});
await test('居民受限只显示暂不排产，不触发拒单；按优先级释放其余成品',()=>{
  const f=fixture();f.survey.weekOrder.clear();f.settings.resident.reroll=true;
  f.survey.orders=[{index:1,orderKey:'fixture',workerId:1,refreshTime:0,rewardExp:100,requirements:f.requirements}];
  const plan=f.plan();assert.equal(plan.orderDecisions[0].status,'productionSkipped');
  assert(!plan.actions.some(a=>a.request==='DenyOrderRequest'||a.request==='FinishWorkerOrderRequest'));
  assert.equal(f.allocation().available('cargo','面包'),1);
});
await test('贸易港按每艘船过滤，扩展需求也按相同优先级检查',()=>{
  const f=fixture();f.survey.weekOrder.clear();
  f.survey.cargoOrders=[{cargoIndex:0,requirements:f.requirements},{cargoIndex:1,requirements:[{id:'面包',num:1}]}];
  f.survey.cargoOrder.set('面包',2);f.survey.cargoOrder.set('未解锁产品',1);
  const extra={source:'guildShip',requirements:f.requirements};const allocation=f.allocation([extra]);
  assert.deepEqual(allocation.accepted.filter(r=>r.source==='cargo').map(r=>r.cargoIndex),[1]);
  assert.equal(allocation.needs.get('cargo').get('面包'),1);
  assert(allocation.skipped.some(row=>row.record===extra));
});
await test('队列不完整或建筑数据缺失时不判不可生产；待确认账本保持原样',()=>{
  const f=fixture(),pending={kind:'baseSpend',confirmed:false,materials:['面包']},usage={counters:{},keys:{unknown:pending}};
  const before=JSON.stringify(usage);f.buildings[1].factory.factoryQ=null;
  assert.equal(createInventoryReservations(f.survey,f.settings,{config:f.config,usage}).skipped.length,0);
  f.survey.buildings=[];assert.equal(f.allocation().skipped.length,0);
  assert.equal(JSON.stringify(usage),before);
});
await test('暂时缺原料、队列已满不剔除；工厂被禁用且缺成品才跳过',()=>{
  const f=fixture();f.buildings[1].level=3;f.stock.clear();
  f.buildings[1].factory.factoryQ=Array.from({length:6},()=>({productId:'面包',finishTime:200}));
  assert.equal(f.allocation().skipped.length,0);
  f.settings.factory.disabledTypes=['材料厂'];assert(f.allocation().skipped.length>0);
  f.stock.set('未解锁产品',1);assert.equal(f.allocation().skipped.length,0);
});
await test('人口上限不足的待建建筑不再先补产材料',()=>{
  const f=fixture();f.survey.weekOrder.clear();f.survey.cargoOrder.clear();f.survey.cargoOrders=[];f.stock.set('面包',0);
  f.settings.building.supply=true;f.survey.population=20;f.survey.futurePopulation=20;
  f.survey.buildings.push({buildingId:'1民居',type:'民居',level:0,population:0,product:[]});
  f.config.tables.BuildingUnlockCfg={data:[{buildingId:'1民居',buildingType:'民居',playerLevel:1,curPeople:1,condition:[],consume:[['面包',1]]}]};
  f.config.tables.BuildingUpgradeCfg={data:[{buildingType:'民居',level:1,effect:[['人口增加',5]],condition:[],consume:[['面包',1]]}]};
  const plan=f.plan();assert(!plan.actions.some(a=>a.request==='StartFactoryProduceRequest'||a.request==='BuildRequest'));
  assert(plan.notes.some(n=>n.includes('人口上限')));
});
await test('贸易港预览不会为整单受限的船装入其余材料',async()=>{
  const f=fixture();f.survey.weekOrder.clear();f.settings.cargo.enabled=true;
  const sent=[];const client={connected:true,request:async name=>{
    if(name==='CargoShipsRequest')return {ship:[{index:0,status:0,orderItem:f.requirements.map(asset=>({filled:false,asset}))},{index:1,status:0,orderItem:[{filled:false,asset:{id:'面包',num:1}}]}]};
    if(name==='OnWaterRequest')return {building:f.buildings,workerOrder:[],orderOfTheDay:{orderNum:0}};
    if(name==='AllItemRequest')return {items:[...f.stock].map(([itemId,num])=>({itemId,num}))};
    if(name==='WeekInfoRequest')return {activityTime:[]};
    if(name==='AllResourceRequest')return {list:[]};
    throw Error('不允许的读取或游戏操作：'+name);
  }};
  await serviceCargo(client,f.config,{enabled:()=>true,log:(label,data)=>{if(data?.action)sent.push(data.action);},dryRun:true,getSettings:()=>f.settings,player:{playerId:1,worldId:2002001001,level:42},ledger:{snapshot:()=>({counters:{}}),keyRecords:()=>({})}});
  assert.deepEqual(sent.filter(a=>a.kind==='cargoLoad').map(a=>a.body.shipIndex),[1]);
});
const protocol=loadProtocol(),now=Math.floor(Date.now()/1000),day=Math.floor((now+28800)/86400);
await test('超凡英雄订单在登录同步后已有需求，已确认交单更新排产，关闭时清空',async()=>{
  const f=fixture();
  f.settings.factory.demandPriority=['heroRaid'];
  f.config.tables.HeroRaidOrderCfg={data:[
    {raidId:77,orderId:1,unlockDay:1,orderList:[['面包',2]]},
    {raidId:77,orderId:2,unlockDay:1,orderList:[['面包',3]]},
  ]};
  const client=new EventEmitter();
  watchBasePushes(client);
  const active={raidId:77,startTime:now-60,finishTime:now+3600,order:{orderId:1}};
  const survey={...f.survey,serverNow:now};
  const lookup=async()=>baseDemands(await surveyBaseAutomation(client,protocol,f.config,survey.player,f.settings,survey),f.config,f.settings);
  const emit=(name,value)=>{
    const message=protocol[name];
    const body=message.decode(message.encode(value).finish());
    client.emit('message',{name,body});
    return body;
  };
  const demands=num=>[{source:'heroRaid',requirements:[{id:'面包',num}]}];
  client.emit('login');
  const initial=emit('SCAllActivity',{raid:[active]});
  assert.deepEqual(await lookup(),demands(2));
  initial.raid[0].order={orderId:2,gotOrderId:1};
  assert.deepEqual(await lookup(),demands(3));
  initial.raid[0].order={orderId:2,gotOrderId:2};
  assert.deepEqual(await lookup(),[]);
  emit('SCHeroRaidOpen',{raid:{...active,order:{orderId:2,gotOrderId:1}}});
  assert.deepEqual(await lookup(),demands(3));
  emit('SCAllActivity',{raid:[]});
  assert.deepEqual(await lookup(),[]);
  emit('SCAllActivity',{raid:[active]});
  client.emit('close');
  assert.deepEqual(await lookup(),[]);
});
const menu=(client,extra={})=>buildActivityDirectory(client,{now,calendar:[],beautyUnlocked:true,...extra});
const newbie=client=>menu(client)['daily-events'].children.find(r=>r.id==='newbie').status;
await test('真实空新手协议保留零值，收到当日推送后判未开放',()=>{
  const raw=protocol.SCAllActivity.decode(protocol.SCAllActivity.encode({newbieActivity:{}}).finish());
  assert.equal(raw.newbieActivity.startTime,0);
  assert.equal(newbie({newbieActivity:rewardData(raw.newbieActivity),newbiePushDay:day}),'未开放');
  assert.equal(newbie({newbieActivity:null,newbiePushDay:day}),'未开放');
});
await test('新手数据缺失、过期推送和异常时间仍待同步；有效窗口正常分类',()=>{
  assert.equal(newbie({}),'待同步');assert.equal(newbie({newbieActivity:{},newbiePushDay:day}),'待同步');
  assert.equal(newbie({newbieActivity:{startTime:0},newbiePushDay:day-1}),'待同步');
  assert.equal(newbie({newbieActivity:{startTime:now-9*86400,finishTime:0}}),'未开放');
  assert.equal(newbie({newbieActivity:{startTime:now-100,finishTime:0}}),'进行中');
  assert.equal(newbie({newbieActivity:{startTime:now+100,finishTime:0}}),'即将开始');
});
await test('风采大赛独立识别未开放、预告、投票和公示，不再依赖统计缺项',()=>{
  const empty=rewardData(protocol.DispBeautyEntry.decode(protocol.DispBeautyEntry.encode({}).finish()));
  assert.equal(menu({beautyWindow:empty,seriesSnapshotDay:day})['beauty-contest'].status,'未开放');
  assert.equal(menu({beautyWindow:null,seriesSnapshotDay:day})['beauty-contest'].status,'未开放');
  assert.equal(menu({beautyWindow:null,seriesSnapshotDay:day-1})['beauty-contest'].status,'待同步');
  assert.equal(menu({})['beauty-contest'].status,'待同步');
  assert.equal(menu({},{beautyUnlocked:false})['beauty-contest'].status,'未开放');
  assert.equal(menu({beautyWindow:{period:1,startTime:now+10,endTime:now+20}})['beauty-contest'].status,'即将开始');
  assert.equal(menu({beautyWindow:{period:1,startTime:now-10,endTime:now+20}})['beauty-contest'].status,'进行中');
  const ended=menu({beautyWindow:{period:1,startTime:now-20,endTime:now-10,showEndTime:now+10}})['beauty-contest'];
  assert.equal(ended.status,'未开放');assert.match(ended.progress,/公示/);
  assert.equal(menu({beautyWindow:{period:1,startTime:0,endTime:0},seriesSnapshotDay:day})['beauty-contest'].status,'待同步');
});
console.log('整单排产与活动状态专项 '+passed+'/'+passed+' 通过');
