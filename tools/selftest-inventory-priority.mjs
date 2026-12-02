import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { defaultSettings } from '../src/automation-settings.mjs';
import { getConfig } from '../src/config.mjs';
import { planWorld } from '../src/world.mjs';
import { createInventoryReservations } from '../src/inventory-reservations.mjs';
import { serviceCargo } from '../src/cargo.mjs';
import { createActionGuard } from '../src/automation-policy.mjs';
import { readWeekMerchant } from '../src/week-merchant-auto.mjs';
import { surveyWorld, runWorld } from '../src/world.mjs';
import { loadProtocol } from '../src/proto.mjs';
import { createUsageLedger } from '../src/automation-settings.mjs';
import { prepareUsageLedgerSQLite,activateUsageLedgerSQLite } from '../src/usage-ledger-migration.mjs';
import { closeSQLiteUsageStorage } from '../src/usage-ledger-sqlite.mjs';
import { reviewEndedOrderHolds } from '../src/order-material-check.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const config=getConfig();
const settings=defaultSettings();
settings.factory.demandPriority=['guildShip','resident','refugee','building','factory','merchant','cargo','guildRecruit','museum','heroRaid','petAdvance','petFeed'];
settings.resident.minExp=400;
const amounts={隔热手套:1,烤箱:2,螺丝:50,仰望星空:2,吊床:50,冲浪板:7,急救包:49};
const orders=[
  {index:1,workerId:17,textId:159,rewardExp:964,requirements:[{id:'隔热手套',num:1},{id:'烤箱',num:1},{id:'螺丝',num:2}]},
  {index:3,workerId:47,textId:82,rewardExp:447,requirements:[{id:'仰望星空',num:2},{id:'吊床',num:3}]},
  {index:4,workerId:31,textId:22,rewardExp:836,requirements:[{id:'隔热手套',num:1},{id:'冲浪板',num:2},{id:'急救包',num:1}]},
].map(order=>({...order,refreshTime:0,orderKey:'fixture-'+order.index}));
const stock=new Map(Object.entries(amounts));
const survey={now:1000,serverNow:1000,stock,have:id=>stock.get(id)??0,stockKnown:true,productionInputsKnown:true,
  player:{level:42},buildings:[],factories:[],orders,notes:[],weekOrder:new Map([['隔热手套',1]]),cargoOrder:new Map([['仰望星空',2]]),
  orderOfTheDay:{orderNum:0,rewardedNum:0},stockCap:50,factorySlots:6,population:300,futurePopulation:300,maxPopulation:400,
  cropIds:new Set(),floaters:[],fleets:[]};
let passed=0;
const test=(name,run)=>{run();passed++;console.log('通过：'+name);};
const plan=preferences=>planWorld(survey,{config,settings:preferences,enabled:kind=>kind==='finishOrder'});
test('测试样本三单按居民优先，唯一手套只分配一次，仰望星空优先居民',()=>{
  const result=plan(settings);
  assert.deepEqual(result.actions.filter(a=>a.kind==='finishOrder').map(a=>a.body.index),[1,3]);
  assert.deepEqual(result.orderDecisions.map(o=>o.status),['ready','ready','reserved']);
  const glove=result.orderDecisions[2].shortages.find(item=>item.id==='隔热手套');
  assert.deepEqual([glove.available,glove.weeklyReserved,glove.cargoReserved,glove.allocated],[0,0,0,1]);
  assert.deepEqual(Object.fromEntries(result.reserved).隔热手套,1);
});
test('调换配置顺序即调换库存归属，贸易港同样可排在周订单之前',()=>{
  const reversed=structuredClone(settings);
  reversed.factory.demandPriority=['merchant','cargo','resident'];
  assert.equal(plan(reversed).actions.filter(a=>a.kind==='finishOrder').length,0);
  const shared={...survey,cargoOrder:new Map([['隔热手套',1]])};
  reversed.factory.demandPriority=['cargo','merchant','resident'];
  const allocation=createInventoryReservations(shared,reversed);
  assert.equal(allocation.available('cargo','隔热手套'),1);
  assert.equal(allocation.available('merchant','隔热手套'),0);
});
test('过滤和刷新中的居民订单不占料，同等级居民按当前顺序共享库存',()=>{
  const filtered={...survey,orders:orders.map(row=>row.index===1?{...row,rewardExp:100}:row)};
  const result=planWorld(filtered,{config,settings,enabled:kind=>kind==='finishOrder'});
  assert.deepEqual(result.actions.filter(a=>a.kind==='finishOrder').map(a=>a.body.index),[3,4]);
});
test('最高优先联盟商船预留先于居民，低优商人和贸易港不得借走',()=>{
  const allocation=createInventoryReservations(survey,settings,{extraDemand:[{source:'guildShip',requirements:[{id:'隔热手套',num:1}]}]});
  assert.equal(allocation.available('guildShip','隔热手套'),1);
  for(const source of ['resident','merchant','cargo'])assert.equal(allocation.available(source,'隔热手套'),0);
});
test('符合开工条件的高优建设同样先预留，未达前置条件的建设不占料',()=>{
  const preference=structuredClone(settings);preference.factory.demandPriority=['building','resident','merchant','cargo'];
  const plot={buildingId:'1测试楼',type:'测试楼',level:0};
  const state={...survey,buildings:[plot],population:10,maxPopulation:100,futurePopulation:10};
  const definition={tables:{BuildingUnlockCfg:{data:[{buildingId:plot.buildingId,playerLevel:1,curPeople:1,condition:[],consume:[['隔热手套',1]]}]}}};
  const allocation=createInventoryReservations(state,preference,{config:definition});
  assert.equal(allocation.available('resident','隔热手套'),0);
  definition.tables.BuildingUnlockCfg.data[0].condition=[['不存在的前置建筑',1]];
  assert.equal(createInventoryReservations(state,preference,{config:definition}).available('resident','隔热手套'),1);
});
test('未配置优先级的旧调用继续使用原预留规则',()=>{
  const result=planWorld(survey,{config,enabled:kind=>kind==='finishOrder'});
  assert.equal(result.actions.filter(a=>a.kind==='finishOrder').length,0);
});
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cw-inventory-priority-'));
try {
  const counts=new Map(Object.entries(amounts)), currentOrders=structuredClone(orders), writes=[];
  const ledger=createUsageLedger('fixture',{file:path.join(directory,'usage.json')});
  const player={playerId:123,worldId:2002001001,level:42,guildId:0};
  const time=Math.floor(Date.now()/1000),period=config.tables.WeekOrderRwdCfg.data.find(row=>row.rwdId>0).periodId;
  const week={order:[{id:'隔热手套',num:1}],gotRwdId:[],isGotFinal:false};
  let completed=0;
  const client={connected:true,async request(name,body){
    if(name==='OnWaterRequest')return{building:[],workerOrder:structuredClone(currentOrders),orderOfTheDay:{orderNum:completed}};
    if(name==='AllItemRequest')return{items:[...counts].map(([itemId,num])=>({itemId,num}))};
    if(name==='AllResourceRequest')return{list:[]};
    if(name==='WeekInfoRequest')return{activityTime:[{type:5,period,startTime:time-60,endTime:time+3600}]};
    if(name==='WeekOrderInfoRequest')return week;
    if(name==='CargoShipsRequest')return{ship:[{index:0,status:0,orderItem:[{asset:{id:'仰望星空',num:2}}]}]};
    if(name==='MuseumInfoRequest')return{exploreStages:[],exhibitions:[]};
    if(name==='AllHeroRequest')return{heroes:[]};
    if(name==='AllPetRequest')return{pets:[]};
    if(name==='RadarInfoRequest')return{radarInfo:{events:[]}};
    if(name==='FinishWorkerOrderRequest'){
      const position=currentOrders.findIndex(row=>row.index===body.index),order=currentOrders[position];
      for(const item of order.requirements){assert(counts.get(item.id)>=item.num);counts.set(item.id,counts.get(item.id)-item.num);}
      currentOrders.splice(position,1);completed++;writes.push(body.index);
      return{reward:{asset:[{id:'EXP',num:order.rewardExp}]}};
    }
    throw Error('未允许的测试请求 '+name);
  }};
  const messages=[];
  await serviceCargo(client,config,{player,ledger,getSettings:()=>settings,enabled:()=>true,dryRun:true,log:(label,data)=>messages.push(data)});
  assert(!messages.some(row=>row.action?.request==='FillCargoShipRequest'));
  const merchant=await readWeekMerchant(client,config,settings,{player,ledger});
  assert(merchant.notes.some(note=>note.includes('需求优先级预留')));
  assert(merchant.blockers.some(reason=>reason.includes('需求优先级预留')&&reason.includes('可用 0')));
  assert.equal(writes.length,0);
  passed++;console.log('通过：贸易港和商人读取入口统一让出高优居民材料');
  const protocol=loadProtocol();
  const snapshot=await surveyWorld(client,protocol,{config,player,ordersOnly:true,includeCargo:true});
  const planned=planWorld(snapshot,{config,settings,enabled:kind=>kind==='finishOrder'});
  const originalPriority=settings.factory.demandPriority;
  settings.factory.demandPriority=['merchant','cargo','resident'];
  const blocked=await runWorld(client,protocol,planned,{config,player,settings,getSettings:()=>settings,materialLedger:ledger,allowMutate:true,
    cargoEnabled:()=>true,enabled:kind=>kind==='finishOrder'});
  assert(blocked.results.every(row=>!row.ok));assert.equal(writes.length,0);
  settings.factory.demandPriority=originalPriority;
  passed++;console.log('通过：计划后修改优先级，执行前复核拦截旧材料分配');
  const result=await runWorld(client,protocol,planned,{config,player,settings,getSettings:()=>settings,materialLedger:ledger,allowMutate:true,
    cargoEnabled:()=>true,enabled:kind=>kind==='finishOrder'});
  assert.deepEqual(writes,[1,3]);
  assert(result.results.every(row=>row.ok));
  assert.equal(counts.get('隔热手套'),0);assert.equal(counts.get('仰望星空'),0);
  assert.equal(ledger.snapshot().uncertain,0);
  passed++;console.log('通过：隔离执行前重读仍按配置分配，三单只模拟交付1号和3号');

  const file=path.join(directory,'old-order.json');
  let old=createUsageLedger('旧订单样本',{file});
  const actor={worldId:'2002001001',playerId:'123'}, end=time-3600;
  const heroScope='hero-raid-auto:'+actor.worldId+':'+actor.playerId+':1001:'+(end-86400),key=heroScope+':lost';
  old.reserve({},{},{},{uniqueKey:key,details:{kind:'activityOrderSpend',...actor,scope:heroScope,materials:['木材'],
    expected:{kind:'order',raidId:1001,start:end-86400,end,target:1,costs:[{id:'木材',num:5}]}}});
  prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);closeSQLiteUsageStorage(file);
  old=createUsageLedger('旧订单样本',{file});
  try {
    const pref=defaultSettings();pref.loop.world=true;pref.cargo.enabled=true;pref.factory.demandPriority=['cargo'];
    pref.weekMerchant.enabled=false;pref.heroRaidAuto.enabled=false;
    const ship={index:0,status:0,orderItem:[{filled:false,asset:{id:'木材',num:3}}]};
    const inventory={items:[{itemId:'木材',num:10}]},reads=[],sent=[];
    const live={connected:true,connectionEpoch:1,heroRaids:[],async request(name,body,response,timeout,options){
      reads.push(name);
      if(name==='CargoShipsRequest')return {ship:[structuredClone(ship)]};
      if(name==='AllItemRequest')return structuredClone(inventory);
      if(name==='FillCargoShipRequest'){
        assert.equal(options.beforeSend(),true);sent.push(body);inventory.items[0].num-=3;
        ship.orderItem[0].filled=true;return {};
      }
      throw Error('意外请求 '+name);
    }};
    const runCargo=async dryRun=>{
      const log=[];await serviceCargo(live,{tables:{}},{enabled:()=>true,player:actor,getSettings:()=>pref,ledger:old,dryRun,
        log:(_,row)=>log.push(row)});return log;
    };
    const blocked=await runCargo(false);
    assert.equal(sent.length,0);assert(blocked.some(r=>r.reason?.includes('用料待确认')),'只到时间、没有新期证据仍需保留');
    live.heroRaids=[{raidId:1001,startTime:end+1,finishTime:time+3600}];
    const preview=await runCargo(true);
    assert.deepEqual(preview.find(r=>r.action)?.action.costs,[{id:'木材',num:3}]);assert.equal(sent.length,0);
    assert.equal(old.keyRecord(key).details.orderHoldReleased,undefined,'只读预览不核销占用');
    const paid=await runCargo(false);
    assert.equal(sent.length,1,JSON.stringify(paid));assert.equal(inventory.items[0].num,7);
    assert.equal(old.keyRecord(key).confirmed,false);assert.equal(old.keyRecord(key).details.orderHoldReleased,true);
    reads.length=0;await reviewEndedOrderHolds(live,actor,old,{persist:true});assert.deepEqual(reads,[],'已解除占用后空轮不读游戏状态');
    passed++;console.log('通过：两种订单挂机关闭，贸易港凭新期和库存解除旧占用，预览只读、实际仅装3木材');

    const scope='week-merchant:'+actor.worldId+':'+actor.playerId+':8:'+(end-86400),weekKey=scope+':lost';
    old.reserve({},{},{},{uniqueKey:weekKey,details:{kind:'activityOrderSpend',...actor,scope,endTime:end,materials:['石头'],expected:{kind:'submit',got:[]}}});
    const requests=[],get=live.request;let mode='missing';
    live.request=async(name,...args)=>{
      requests.push(name);
      if(name==='WeekInfoRequest')return mode==='missing'?{}:{activityTime:[{type:5,period:9,startTime:end+1,endTime:time+3600}]};
      if(name==='AllItemRequest'&&mode==='disconnect')live.connectionEpoch++;
      return get(name,...args);
    };
    await reviewEndedOrderHolds(live,actor,old,{persist:true,materialIds:new Set(['木材'])});
    assert.deepEqual(requests,[],'不同材料不触发额外核验');
    await assert.rejects(reviewEndedOrderHolds(live,actor,old,{persist:true}),/期次待核对/);
    mode='disconnect';await assert.rejects(reviewEndedOrderHolds(live,actor,old,{persist:true}),/连接已变化/);
    assert.equal(old.keyRecord(weekKey).details.orderHoldReleased,undefined);
    mode='ready';assert.deepEqual([...(await reviewEndedOrderHolds(live,actor,old,{persist:true}))],[weekKey]);
    assert.equal(old.keyRecord(weekKey).confirmed,false);
    passed++;console.log('通过：普通核验入口按材料筛选；周单日历不完整或中途换连接保持原疑单');
  }finally{closeSQLiteUsageStorage(file);}

  const cargoLedger=createUsageLedger('最后一次装货',{file:path.join(directory,'last-load.json')});
  const cargoSettings=defaultSettings();cargoSettings.factory.demandPriority=['cargo'];
  Object.assign(cargoSettings.cargo,{enabled:true,dailyLoadLimit:1,lastLoadCompleteOnly:true});
  const cargoStock=new Map([['木材',1],['螺丝',0]]);
  const cargoShip={index:0,status:0,orderItem:['木材','木材','螺丝'].map((id,i)=>({filled:i===0,asset:{id,num:1}}))};
  const sent=[];
  const cargoClient={connected:true,async request(name,body,_response,_timeout,opts){
    if(name==='CargoShipsRequest')return {ship:[structuredClone(cargoShip)]};
    if(name==='AllItemRequest')return {items:[...cargoStock].map(([itemId,num])=>({itemId,num}))};
    if(name!=='FillCargoShipRequest'||!opts.beforeSend())throw Error('意外请求 '+name);
    sent.push(body.cargoIndex);for(const i of body.cargoIndex){
      const slot=cargoShip.orderItem[i-1];slot.filled=true;cargoStock.set(slot.asset.id,cargoStock.get(slot.asset.id)-slot.asset.num);
    }
    if(cargoShip.orderItem.every(slot=>slot.filled))cargoShip.status=1;
    return {};
  }};
  const cargoOptions={enabled:()=>true,getSettings:()=>cargoSettings,ledger:cargoLedger,player:actor};
  const runLast=async(dryRun,beforeAction)=>{
    const output=[];await serviceCargo(cargoClient,{tables:{}},{...cargoOptions,dryRun,beforeAction,log:(_,row)=>output.push(row)});
    return output;
  };
  assert((await runLast(true)).some(r=>r.reason?.includes('尚未齐套')));
  await runLast(false);assert.equal(sent.length,0);assert.equal(cargoLedger.snapshot().counters.cargoLoads??0,0);
  cargoSettings.cargo.lastLoadCompleteOnly=false;
  assert.deepEqual((await runLast(true)).find(r=>r.action).action.body.cargoIndex,[2],'关闭策略时允许部分装货');
  cargoSettings.cargo.lastLoadCompleteOnly=true;cargoSettings.cargo.dailyLoadLimit=0;
  assert.deepEqual((await runLast(true)).find(r=>r.action).action.body.cargoIndex,[2],'不限额时仍可部分装货');
  cargoSettings.cargo.dailyLoadLimit=2;
  const guard=createActionGuard(cargoClient,()=>cargoSettings,cargoLedger,{enabled:()=>true,player:actor});
  const race=await runLast(false,async action=>{
    cargoLedger.confirm(cargoLedger.reserve({cargoLoads:1},{cargoLoads:2}));
    return guard.before(action);
  });
  assert.equal(sent.length,0,JSON.stringify(race));assert.equal(cargoLedger.snapshot().counters.cargoLoads,1);
  cargoStock.set('螺丝',1);
  assert.deepEqual((await runLast(true)).find(r=>r.action).action.body.cargoIndex,[2,3]);
  const updates=new EventEmitter();cargoClient.on=updates.on.bind(updates);cargoClient.off=updates.off.bind(updates);
  const requestCargo=cargoClient.request;
  cargoClient.request=async(name,body,response,timeout,options)=>{
    if(name==='FillCargoShipRequest'){
      cargoShip.orderItem.push({filled:false,asset:{id:'石头',num:1}});
      updates.emit('message',{name:'CargoShipsResponse',body:{ship:[structuredClone(cargoShip)]}});
      if(!options.beforeSend())throw Object.assign(Error('货格变更，未装货'),{notSent:true,request:name});
    }
    return requestCargo(name,body,response,timeout,options);
  };
  await runLast(false);assert.deepEqual(sent,[]);assert.equal(cargoLedger.snapshot().counters.cargoLoads,1);
  assert.equal(updates.listenerCount('message'),0);
  cargoClient.request=requestCargo;cargoShip.orderItem.pop();
  await runLast(false);assert.deepEqual(sent,[[2,3]]);assert.equal(cargoLedger.snapshot().counters.cargoLoads,2);
  passed++;console.log('通过：贸易港只保留最后一次整船额度，已填货格、并发预占及不限额模式正确');
} finally {
  const target=fs.realpathSync(directory),root=fs.realpathSync(os.tmpdir());
  if(path.dirname(target)===root&&path.basename(target).startsWith('cw-inventory-priority-'))fs.rmSync(target,{recursive:true,force:true});
}
console.log('库存预留优先级专项 '+passed+'/'+passed+' 通过');
