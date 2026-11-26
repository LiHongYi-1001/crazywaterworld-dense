import assert from 'node:assert/strict';
import { defaultSettings } from '../src/automation-settings.mjs';
import { getConfig } from '../src/config.mjs';
import { planWorld } from '../src/world.mjs';
import { createInventoryReservations } from '../src/inventory-reservations.mjs';
import { serviceCargo } from '../src/cargo.mjs';
import { readWeekMerchant } from '../src/week-merchant-auto.mjs';
import { surveyWorld, runWorld } from '../src/world.mjs';
import { loadProtocol } from '../src/proto.mjs';
import { createUsageLedger } from '../src/automation-settings.mjs';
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
} finally {
  const target=fs.realpathSync(directory),root=fs.realpathSync(os.tmpdir());
  if(path.dirname(target)===root&&path.basename(target).startsWith('cw-inventory-priority-'))fs.rmSync(target,{recursive:true,force:true});
}
console.log('库存预留优先级专项 '+passed+'/'+passed+' 通过');
