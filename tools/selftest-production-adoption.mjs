import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUsageLedger, defaultSettings, validateSettings } from '../src/automation-settings.mjs';
import { planManualResidentOrder, planWorld, runWorld } from '../src/world.mjs';
import { residentProductionDetail } from '../src/production-snapshot.mjs';
import { createProductionTiming, watchProductionTimings } from '../src/production-timing.mjs';
import { readProductionBonusAudit } from '../src/production-bonus-audit.mjs';
import { factoryPriorityDeferral, productionAdvice } from '../src/production-dispatch.mjs';
import { optimizeProductionSchedule } from '../src/production-optimizer.mjs';
import { productsUsingCrops, residentMaterialRule } from '../src/automation-policy.mjs';
import { createInventoryReservations } from '../src/inventory-reservations.mjs';
import { serviceCargo } from '../src/cargo.mjs';
import { watchActivitySchedule } from '../src/activity-schedule.mjs';
import { buildActivityDirectory, watchGuildShipActivity } from '../src/activity-directory.mjs';
import { confirmsSpend } from '../src/spend-evidence.mjs';
import { baseDemands } from '../src/base-automation.mjs';
import { readManualFactoryProducts, startManualFactoryProduct } from '../src/manual-factory-production.mjs';

let passed = 0;
const test = (name, run) => { run(); passed++; console.log('通过：' + name); };
test('两座建筑只有具备实际开工额度和人口时才顺序腾出仓容',()=>{
  const order = id => ({id,construction:{kind:'build',population:2},requirements:[{itemId:'建材',quantity:2}]});
  const inputs={complete:true,inventory:[{itemId:'建材',quantity:2}],incoming:[],stockCaps:{建材:2},
    machines:[{id:'厂',availableAt:0}],recipes:[{id:'制建材',itemId:'建材',outputQuantity:2,inputs:[],machineIds:['厂'],durationSeconds:30}],
    orders:[order('甲'),order('乙')]};
  const solve=(build,population)=>optimizeProductionSchedule({...inputs,constructionBudget:{build,upgrade:0,population}});
  const two=solve(2,4);
  assert.deepEqual(two.orderCompletions.map(row=>[row.completedAt,row.consumeOnCompletion]),[[0,true],[30,true]]);
  for(const limited of [solve(1,4),solve(2,2)]) {
    assert.deepEqual(limited.orderCompletions.map(row=>row.consumeOnCompletion),[true,false]);
  }
  assert.equal(solve(0,4).status,'infeasible');
});
test('居民单按选项递归筛除使用农作物的加工品',()=>{
  const cropIds=new Set(['小麦']);
  const cropProducts=productsUsingCrops(cropIds,[{itemId:'面粉',costItem:[['小麦',2]]},{itemId:'面包',costItem:[['面粉',1]]},
    {itemId:'木板',costItem:[['木材',1]]}]);
  const settings=defaultSettings(), survey={cropIds,cropProducts};
  const reason=id=>residentMaterialRule({requirements:[{id,num:1}]},survey,settings);
  settings.resident.skipCrops=true;
  assert.equal(reason('面包'),null);
  settings.resident.skipCropIngredients=true;
  assert.match(reason('面包'),/农作物为原料/);
  assert.equal(reason('木板'),null);
  settings.resident.skipCrops=false;
  assert.equal(reason('面包'),null);
});
function fixture() {
  const recipes = [
    {itemId:'低级甲',buildType:'材料厂',unlockLevel:1,produceTime:90,costItem:[['原料',1]]},
    {itemId:'低级乙',buildType:'材料厂',unlockLevel:2,produceTime:120,costItem:[['原料',1]]},
    {itemId:'高级丙',buildType:'材料厂',unlockLevel:3,produceTime:1800,costItem:[['原料',1]]},
  ];
  const config = {materialName:id=>id,tables:{BuildingCfg:{data:[{buildingType:'材料厂',name:'材料厂'}]},
    BuildingProduceCfg:{data:recipes},FarmlandPlantCfg:{data:[]}}};
  const settings = defaultSettings();
  Object.assign(settings.factory,{keepStock:10,cooperateNative:true,demandPriority:['cargo']});
  const building = {buildingId:'1材料厂',type:'材料厂',level:3,buildStartTime:0,buildFinishTime:0,
    factory:{autoProductId:'低级甲',factoryQ:[],finishedProducts:[]}};
  const stock = new Map([['原料',200],['低级甲',50],['低级乙',47]]);
  const survey = {now:100,serverNow:100,stock,have:id=>stock.get(id)??0,stockKnown:true,productionInputsKnown:true,
    player:{level:30},buildings:[building],factories:[building],orders:[],notes:[],weekOrder:new Map(),cargoOrder:new Map(),
    orderOfTheDay:{orderNum:0,rewardedNum:0},stockCap:50,factorySlots:6,population:1,futurePopulation:1,maxPopulation:10,
    autoProduceForever:true,autoProduceEndTime:0,cropIds:new Set(),floaters:[],fleets:[],
    productionTiming:{effects:{effects:[{id:1,value:1},{id:2,value:110}]},monthCards:{cardItem:[]}}};
  const plan=()=>planWorld(survey,{config,settings,enabled:kind=>kind==='startProduce'});
  const queued=()=>plan().actions.filter(step=>step.request==='StartFactoryProduceRequest');
  return {recipes,config,settings,building,survey,stock,plan,queued};
}
test('居民缺料详情按订单身份复用实际排程，队列中的缺料18分钟后齐套', () => {
  const {config,settings,survey,building} = fixture();
  Object.assign(settings.factory,{demandPriority:['resident'],cooperateNative:false,demandFirst:true,produce:true,keepStock:0});
  Object.assign(settings.resident,{enabled:true,reroll:false,minExp:0,skipCrops:false});
  const order = {workerName:'测试居民',index:5,orderKey:'resident-fixture-5',requirements:[{id:'高级丙',num:1}]};
  survey.orders = [order]; survey.autoProduceForever = false;
  building.factory.autoProductId = '';
  building.factory.factoryQ = [{idx:0,productId:'高级丙',finishTime:1180}];
  const plan = planWorld(survey,{config,settings,enabled:key=>['startProduce','finishOrder'].includes(key),jointPreview:true});
  const {decision} = planManualResidentOrder(survey,order,{config,settings});
  const inspect = (target=order) => residentProductionDetail(survey,target,decision,plan,settings,id=>id);
  const detail = inspect();
  assert.equal(detail.readyAt-detail.snapshotTime,1080);
  assert.deepEqual(detail.sources.map(s=>[s.buildingId,s.id,s.status,s.quantity]),[['1材料厂','高级丙','在产',1]]);
  assert.equal(inspect({...order,orderKey:'replacement'}).readyAt,null,'相同槽位、不同身份不能借用旧排程时间');
  plan.jointProduction.canShowTiming = false;
  assert.equal(inspect().readyAt,null);
  assert.match(inspect().reason,/待核对/);
});
test('无订单时同厂两个常规补库品可排在长作业后面的空位', () => {
  const f=fixture();
  f.recipes.forEach((recipe,index)=>{recipe.produceTime=300+index*90;});
  Object.assign(f.settings.factory,{enabled:true,produce:true,keepStock:2,demandFirst:true,cooperateNative:false,demandPriority:['factory']});
  Object.assign(f.survey,{autoProduceForever:false,factorySlots:5});
  f.building.factory.autoProductId='';
  f.building.factory.factoryQ=[{idx:0,productId:'高级丙',finishTime:3700}];
  for (const [id,num] of [['高级丙',50],['低级甲',1],['低级乙',1]]) f.stock.set(id,num);
  const plan=planWorld(f.survey,{config:f.config,settings:f.settings,enabled:kind=>kind==='startProduce',jointPreview:true});
  assert.deepEqual(plan.jointProduction.timeline.map(job=>[job.kind,job.itemId]),[['restock','低级甲'],['restock','低级乙']]);
  assert.deepEqual(plan.actions.map(action=>[action.request,action.body.productId]),[
    ['StartFactoryProduceRequest','低级甲'],['StartFactoryProduceRequest','低级乙'],
  ]);
  assert.deepEqual(f.building.factory.factoryQ,[{idx:0,productId:'高级丙',finishTime:3700}]);
});
test('老设置接受新增缺省，补库跨过触发线继续到目标，游戏原生工厂保留自身队列', () => {
  const f = fixture(), rule = { buildingId:f.building.buildingId, productId:'高级丙', trigger:0, target:4 };
  f.survey.player = { ...f.survey.player, worldId:2002001001, playerId:100 };
  const old = defaultSettings();
  delete old.factory.refillRules; delete old.factory.refillSpeedUp; delete old.resources.fieldRefillAfterLoss;
  assert.deepEqual(validateSettings(old).factory.refillRules, []);
  assert.equal(validateSettings(old).resources.fieldRefillAfterLoss,true);
  Object.assign(f.settings.factory,{refillRules:[rule],keepStock:0,cooperateNative:false});
  assert(!f.queued().some(step => step.body.productId === '高级丙'));
  f.survey.autoProduceForever = false;
  const first = f.plan();
  assert.deepEqual(first.actions.filter(step=>step.request==='StartFactoryProduceRequest').map(step=>step.body.productId), Array(4).fill('高级丙'));
  assert.equal(first.factoryRefillState.active.length,1);
  f.stock.set('高级丙',2);
  const next = planWorld(f.survey,{config:f.config,settings:f.settings,usage:{factoryRefills:[first.factoryRefillState]},
    enabled:kind=>kind==='startProduce'});
  assert.deepEqual(next.actions.filter(step=>step.request==='StartFactoryProduceRequest').map(step=>step.body.productId), ['高级丙','高级丙']);
});
test('强制补库缺材料时先做上游，同厂仍允许有料的补库品按优先级开工', () => {
  const f = fixture();
  f.recipes[2].costItem = [['低级乙',1]];
  f.stock.set('低级乙',0);
  f.survey.autoProduceForever = false;
  Object.assign(f.settings.factory,{keepStock:0,demandFirst:false,refillRules:[
    {buildingId:f.building.buildingId, productId:'高级丙',trigger:0,target:2},
  ]});
  assert.deepEqual(f.queued().map(step=>step.body.productId),['低级乙','低级乙']);
  f.stock.set('低级甲',0);
  f.settings.factory.refillRules.push({buildingId:f.building.buildingId,productId:'低级甲',trigger:0,target:1});
  assert.equal(f.queued()[0].body.productId,'低级甲');
  assert(f.queued().some(step=>step.body.productId==='低级乙'));
});
test('两生产位的加速共用保留外余额，普通加速物品名单可与补库授权独立', () => {
  const f = fixture();
  f.survey.autoProduceForever = false;
  f.settings.resources.keepAccelerators = 3;
  f.stock.set('加速器',9);
  f.building.factory.factoryQ = [
    {idx:0,productId:'低级甲',finishTime:220},{idx:1,productId:'低级乙',finishTime:340},
  ];
  Object.assign(f.settings.factory,{keepStock:0,speedUpItems:['高级丙'],refillSpeedUp:true,refillRules:[
    {buildingId:f.building.buildingId,productId:'高级丙',trigger:0,target:2},
  ]});
  const plan = () => planWorld(f.survey,{config:f.config,settings:f.settings,allowSpeedUp:true,
    enabled:kind=>['startProduce','speedUpProduce'].includes(kind)});
  assert.deepEqual(plan().actions.filter(step=>step.refillProduct).map(step=>[step.body.index,step.costs[0].num]),[[0,2],[1,4]]);
  f.settings.factory.refillSpeedUp = false;
  assert(!plan().actions.some(step=>step.refillProduct));
});
test('库存需求改变时只撤下确实可让目标提前开工的等待项，保护已经运行的双生产位', () => {
  const queue = [
    {idx:0,productId:'进行中甲',finishTime:40},{idx:1,productId:'进行中乙',finishTime:40},
    {idx:2,productId:'等待甲',finishTime:0},{idx:3,productId:'目标乙',finishTime:0},
  ];
  const rank = id=>id==='目标乙'?0:1;
  assert.equal(factoryPriorityDeferral(queue,'目标乙',rank,()=>({seconds:10,source:'observed'}),2,1),null);
  queue[1].finishTime = 60;
  assert.equal(factoryPriorityDeferral(queue,'目标乙',rank,()=>({seconds:36,source:'observed'}),2,1)?.job.idx,2);
});
function priorityQueueFixture(quantity, products, {capacity = 6, quick = false} = {}) {
  const {config,settings,survey,building,stock,recipes} = fixture();
  if (!quick) recipes[0].produceTime = 600;
  Object.assign(settings.factory, {keepStock:50,cooperateNative:false,demandPriority:['resident']});
  Object.assign(survey, {autoProduceForever:false,factorySlots:capacity});
  Object.assign(survey.player, {worldId:31,playerId:32});
  survey.orders = [{workerName:'测试居民',index:1,orderKey:'priority-order',requirements:[{id:'高级丙',num:quantity}]}];
  stock.set('低级甲',0);
  stock.set('低级乙',50);
  const queue = products.map((productId,idx)=>({idx,productId,finishTime:idx===0 ? 2000 : 0}));
  Object.assign(building.factory, {autoProductId:'',factoryQ:queue});
  const plan = (factoryDeferrals = [], jointPreview = false) => planWorld(survey,{
    config,settings,usage:{counters:{},factoryDeferrals},jointPreview,enabled:kind=>kind==='startProduce',
  }).actions;
  const deferred = job => ({key:'deferred-'+job.idx,confirmed:true,worldId:'31',playerId:'32',buildingId:building.buildingId,
    productId:job.productId,priorityTarget:'高级丙'});
  return {building,survey,queue,plan,deferred};
}
test('在产已覆盖订单时补回旧退队项，下一轮不会再撤单', () => {
  const {building,queue,plan,deferred} = priorityQueueFixture(1,['高级丙',...Array(5).fill('低级甲')]);
  assert(!plan().some(step=>step.request==='CancelFactoryProduceRequest'));
  assert(!plan([],true).some(step=>step.request==='CancelFactoryProduceRequest'));

  building.factory.factoryQ = [queue[0]];
  const restore = plan(queue.slice(1).map(deferred)).filter(step=>step.request==='StartFactoryProduceRequest');
  assert.equal(restore.length,5);
  assert(restore.every(step=>step.body.productId==='低级甲' && step.deferredFactoryKey));
  building.factory.factoryQ = queue;
  assert(!plan().some(step=>step.request==='CancelFactoryProduceRequest'));

  building.factory.factoryQ = [...queue.slice(0,5),{idx:5,productId:'高级丙',finishTime:0}];
  assert(!plan().some(step=>step.request==='CancelFactoryProduceRequest'), '已被在产覆盖的同款等待项也无需提前');
});
test('同款在产仍有缺口时，腾出的空位先排优先商品，再恢复低优先任务', () => {
  const {building,survey,queue,plan,deferred} = priorityQueueFixture(2,['高级丙','低级甲'],{capacity:2});
  const move = plan().find(step=>step.request==='CancelFactoryProduceRequest');
  assert.equal(move?.body.index,1);
  assert.deepEqual(move.verify.fastProducts,['高级丙']);
  assert.equal(move.verify.priorityShift,true);

  building.factory.factoryQ = [queue[0]];
  const next = plan([deferred(queue[1])]).filter(step=>step.request==='StartFactoryProduceRequest');
  assert.deepEqual(next.map(step=>step.body.productId),['高级丙']);
  building.factory.factoryQ = [queue[0],{idx:1,productId:'高级丙',finishTime:0}];
  survey.factorySlots = 3;
  assert.equal(plan([deferred(queue[1])]).find(step=>step.deferredFactoryKey)?.body.productId,'低级甲');
  building.factory.factoryQ.push({...queue[1],idx:2});
  assert(!plan().some(step=>step.request==='CancelFactoryProduceRequest'));
});
test('订单由等待中的高优先任务覆盖时，仍可退回前面挡路的低优先任务', () => {
  const {plan} = priorityQueueFixture(1,['低级乙','低级甲','高级丙'],{capacity:3});
  for (const preview of [false,true]) {
    const move = plan([],preview).find(step=>step.request==='CancelFactoryProduceRequest');
    assert.equal(move?.body.index,1);
    assert.deepEqual(move.verify.fastProducts,['高级丙']);
    assert.equal(move.verify.priorityShift,true);
  }
});
test('秒级补库先于普通订单，普通缺口不会撤掉已经排队的秒级产物', () => {
  const {building,queue,plan,deferred} = priorityQueueFixture(2,['高级丙','低级甲'],{capacity:2,quick:true});
  assert(!plan().some(step=>step.request==='CancelFactoryProduceRequest'));

  building.factory.factoryQ = [queue[0]];
  const restore = plan([deferred(queue[1])]).find(step=>step.request==='StartFactoryProduceRequest');
  assert.equal(restore?.body.productId,'低级甲');
  assert.equal(restore.deferredFactoryKey,'deferred-1');

  building.factory.factoryQ = [queue[0],{idx:1,productId:'高级丙',finishTime:0}];
  const actions = plan();
  assert.equal(actions.find(step=>step.request==='CancelFactoryProduceRequest')?.verify.refill?.id,'低级甲');
  assert.equal(actions.find(step=>step.request==='StartFactoryProduceRequest')?.body.productId,'低级甲');
  building.factory.factoryQ = queue;
  assert(!plan().some(step=>step.request==='CancelFactoryProduceRequest'), '补入秒级产物后，普通订单不会再撤回它');
});
test('共享库存优先分配给可交居民单及齐套船，重复舱位合计且跨来源保留优先级', () => {
  const f = fixture();
  Object.assign(f.settings.factory,{demandPriority:['resident','cargo']});
  f.survey.orders = [
    {index:1,requirements:[{id:'食材',num:1},{id:'缺货甲',num:1}]},
    {index:2,requirements:[{id:'食材',num:1}]},
  ];
  f.survey.cargoOrders = [
    {cargoIndex:1,requirements:[{id:'配件',num:1},{id:'缺货乙',num:1}]},
    {cargoIndex:2,requirements:[{id:'配件',num:1},{id:'配件',num:1}]},
  ];
  f.stock.set('食材',1); f.stock.set('配件',2);
  const allocated = createInventoryReservations(f.survey,f.settings,{config:f.config});
  assert.equal(allocated.accepted.find(row=>row.source==='resident').order.index,2);
  assert.equal(allocated.accepted.find(row=>row.source==='cargo').cargoIndex,2);
  const plan = planWorld(f.survey,{config:f.config,settings:f.settings});
  assert.equal(plan.actions.find(step=>step.kind==='finishOrder')?.body.index,2);
});
test('居民先交现货，再按授权换掉含禁用材料的订单，剔除对应备料', () => {
  const f = fixture();
  f.settings.resident.reroll = true;
  f.settings.resident.blockedMaterials = ['禁用材料'];
  f.survey.orders = [
    {index:1,requirements:[{id:'禁用材料',num:1},{id:'昂贵耗材',num:1}]},
    {index:2,requirements:[{id:'现货甲',num:1}]},
  ];
  f.stock.set('现货甲',1);
  const planned = planWorld(f.survey,{config:f.config,settings:f.settings});
  assert.deepEqual(planned.actions.slice(0,2).map(step=>[step.kind,step.body.index]),[['finishOrder',2],['denyOrder',1]]);
  assert.equal(planned.orderDecisions[0].status,'reroll');
  assert(!planned.demands.some(row=>row.id==='昂贵耗材'));
});
{
  const settings = defaultSettings();
  settings.factory.demandPriority = ['cargo'];
  settings.cargo.dailyLoadLimit = 1;
  const player = { worldId:2002001001, playerId:123 };
  const ships = [
    {index:1,status:0,orderItem:[{asset:{id:'配件',num:1}},{asset:{id:'缺货',num:1}}]},
    {index:2,status:0,orderItem:[{asset:{id:'配件',num:1}},{asset:{id:'配件',num:1}}]},
  ];
  const writes = [], planned = [], counters = {};
  const client = { connected:true, async request(name, body, _response, _timeout, options) {
    if (name === 'CargoShipsRequest') return {ship:structuredClone(ships)};
    if (name === 'AllItemRequest') return {items:[{itemId:'配件',num:2}]};
    assert.equal(name,'FillCargoShipRequest');
    assert(options.beforeSend());
    writes.push(body);
    const ship = ships.find(row=>row.index===body.shipIndex);
    for (const index of body.cargoIndex) ship.orderItem[index-1].filled = true;
    ship.status = 1;
    counters.cargoLoads = 1;
    return {};
  }};
  const options = { getSettings:()=>settings, ledger:{keyRecords:()=>({}),snapshot:()=>({counters})},
    enabled:()=>true, player, beforeAction:async()=>null,afterAction:async()=>{},
    log:(_label,info)=>{ if (info?.action) planned.push(info.action.body); } };
  await serviceCargo(client,{}, {...options,dryRun:true});
  assert.deepEqual(planned,[{shipIndex:2,cargoIndex:[1,2]}]);
  assert.deepEqual(writes,[]);
  await serviceCargo(client,{},options);
  assert.deepEqual(writes,planned);
  passed++;
  console.log('通过：贸易港预览与执行都先给齐套船装货，并核对每日装货额度');
}
test('同一次基地规划只读取一次动作开关，下轮重新读取', () => {
  const f = fixture();
  const checked = new Map();
  let producing = true;
  const plan = () => planWorld(f.survey, { config:f.config, settings:f.settings, enabled(kind) {
    checked.set(kind, (checked.get(kind) ?? 0) + 1);
    return producing && kind === 'startProduce';
  } });
  assert(plan().actions.some(step => step.request === 'StartFactoryProduceRequest'));
  assert.equal(checked.get('startProduce'),1);
  assert([...checked.values()].every(count => count === 1));
  producing = false;
  assert(!plan().actions.some(step => step.request === 'StartFactoryProduceRequest'));
  assert.equal(checked.get('startProduce'),2);
});
test('满仓原生目标保留，秒级其他产品按仓容补足而非普通水位', () => {
  const f=fixture();
  assert.deepEqual(f.queued().map(step=>step.body.productId),Array(3).fill('低级乙'));
  assert(f.queued().every(step=>step.fastStock&&step.productionSeconds===1));
  assert(!f.plan().actions.some(step=>step.request==='SetFactoryAutoProduceRequest'));
  f.stock.set('低级乙',49);
  f.building.factory.finishedProducts=[{id:'低级乙',num:1}];
  assert.equal(f.queued().length,0);
});
test('加成缺失不把原始秒数当作已核实快产，备货关闭时只按需求', () => {
  const f=fixture(); f.survey.productionTiming={};
  assert.equal(f.queued().length,0);
  f.survey.productionTiming={effects:{effects:[{id:1,value:1},{id:2,value:110}]}};
  f.settings.factory.keepStock=0;
  assert.equal(f.queued().length,0);
  f.survey.cargoOrder.set('低级乙',48);
  assert.equal(f.queued().length,1);
});
test('秒级补仓先入队，材料不足时保留高级需求用料', () => {
  const f=fixture(); f.survey.cargoOrder.set('高级丙',2);
  assert.deepEqual(f.queued().slice(0,3).map(step=>step.body.productId),['低级乙','低级乙','低级乙']);
  f.stock.set('原料',2);
  assert.deepEqual(f.queued().map(step=>step.body.productId),['高级丙','高级丙']);
});
test('升级工厂先填秒级货单原料，秒级库存满后再排鱼胶汤', () => {
  const f = fixture();
  f.building.buildStartTime = 50;
  f.building.buildFinishTime = 1200;
  Object.assign(f.recipes[0], { itemId:'爆米花', produceTime:2400 });
  f.recipes[1].itemId = '酒精';
  f.recipes[2].itemId = '鱼胶汤';
  f.recipes.push({ itemId:'蔬菜鸡尾酒', buildType:'材料厂', unlockLevel:3, produceTime:2100, costItem:[['酒精',3]] });
  f.building.factory.autoProductId = '爆米花';
  f.stock.set('爆米花', 5);
  const queuedPopcorn = Array.from({ length:5 }, (_, idx) => ({ idx, productId:'爆米花', finishTime:idx === 0 ? 210 : 0 }));
  f.survey.cargoOrders = [{ cargoIndex:3, requirements:[{ id:'蔬菜鸡尾酒', num:2 }, { id:'鱼胶汤', num:3 }] }];
  f.survey.cargoOrder = new Map([['蔬菜鸡尾酒',2],['鱼胶汤',3]]);
  const products = () => f.queued().map(step => step.body.productId);

  f.building.factory.factoryQ = queuedPopcorn;
  assert.deepEqual(products(), ['酒精'], '即使鱼胶汤原料齐备，唯一空位也先安排秒级产物');
  f.building.factory.factoryQ = queuedPopcorn.slice(0, 3);
  assert.deepEqual(products(), ['酒精','酒精','酒精']);

  f.building.factory.factoryQ = queuedPopcorn;
  f.stock.set('酒精', 49);
  f.building.factory.finishedProducts = [{ id:'酒精', num:1 }];
  assert.deepEqual(products(), ['鱼胶汤'], '待收酒精也计入库存上限，空位移交给订单');
});
test('仅原生协同时优先切换到可生产的秒级需求', () => {
  const f = fixture();
  Object.assign(f.settings.factory, { produce:false, demandPriority:['merchant','cargo'] });
  f.survey.weekOrder.set('高级丙', 2);
  f.survey.cargoOrder.set('低级乙', 48);
  f.recipes[1].costItem = [['秒级用料',1]];
  f.stock.set('秒级用料', 1);
  const target = () => f.plan().actions.find(step => step.request === 'SetFactoryAutoProduceRequest')?.body.productId;

  assert.equal(target(), '低级乙', '原生目标选择时秒级优先于需求来源顺序');
  f.stock.set('低级乙', 48);
  assert.equal(target(), '高级丙', '秒级需求已覆盖后切换到其他缺口');
  f.stock.set('低级乙', 47);
  f.stock.set('秒级用料', 0);
  assert.equal(target(), '高级丙', '秒级配方缺料时切换到可生产的其他缺口');
});
test('同厂实测覆盖全局公式，原生满仓换产不阻断联合计划', () => {
  const f=fixture();
  const timing=createProductionTiming({config:f.config,...f.survey.productionTiming,serverNow:100,
    observedDurations:[{buildingId:'1材料厂',productId:'低级乙',seconds:2,samples:3}]});
  assert.equal(timing.factory(f.recipes[1],{building:f.building}).seconds,2);
  const result=productionAdvice(f.survey,f.recipes,[{source:'cargo',requirements:[{id:'高级丙',num:1}]}],f.settings,timing);
  assert(['optimal','best-known'].includes(result.status));
  assert(result.timeline.some(job=>job.itemId==='高级丙'));
  assert(result.notes.some(note=>note.includes('原生补货')));
});
test('投喂待确认只在命中候选配方或需求时暂停估算工期', () => {
  const f = fixture();
  const timing = createProductionTiming({ config:f.config, ...f.survey.productionTiming, serverNow:100 });
  const orders = [{ source:'cargo', requirements:[{ id:'高级丙', num:1 }] }];
  const reason = '海兽培育投喂材料待确认';
  const preview = material => productionAdvice(f.survey, f.recipes, orders, f.settings, timing, f.config,
    { preview:true, pendingPetMaterials:new Map([[material,reason]]) });
  const blocked = preview('原料');
  assert.equal(blocked.status,'incomplete');
  assert.deepEqual(blocked.timeline,[]);
  assert.deepEqual(blocked.reasons,[reason]);
  assert(preview('无关材料').timeline.some(job => job.itemId === '高级丙'));
});
test('工厂升级期间已解锁需求参与拟排和计算，下一级配方等待升级', () => {
  const f=fixture();
  f.building.buildStartTime=50;f.building.buildFinishTime=1200;
  f.recipes.push({itemId:'四级丁',buildType:'材料厂',unlockLevel:4,produceTime:1800,costItem:[['原料',1]]});
  f.survey.cargoOrder=new Map([['高级丙',2],['四级丁',1]]);
  f.survey.cargoOrders=[{cargoIndex:1,requirements:[{id:'高级丙',num:2}]},{cargoIndex:2,requirements:[{id:'四级丁',num:1}]}];
  const plan=planWorld(f.survey,{config:f.config,settings:f.settings,jointPreview:true,enabled:kind=>kind==='startProduce'});
  assert(plan.actions.some(step=>step.request==='StartFactoryProduceRequest'&&step.body.productId==='高级丙'));
  assert(!plan.actions.some(step=>step.body?.productId==='四级丁'));
  assert(plan.jointProduction.timeline.some(job=>job.itemId==='高级丙'));
  assert(plan.jointProduction.skipped.some(row=>row.reason.includes('四级丁')&&row.reason.includes('等级')));
});
test('联合排产只读结果提供逐单缺口、批次用料和耗时依据', () => {
  const f = fixture();
  const get = () => planWorld(f.survey, { config: f.config, settings: f.settings, jointPreview: true,
    enabled: kind => kind === 'startProduce' }).jointProduction;
  f.survey.cargoOrders = [{ cargoIndex: 2, requirements: [{ id: '高级丙', num: 1 }] }];
  const plan = get();
  assert.equal(plan.orders[0].label, '贸易港 2 号船');
  assert.deepEqual(plan.orders[0].shortage, [{ itemId: '高级丙', quantity: 1 }]);
  assert.deepEqual(plan.timeline[0].inputs, [{ itemId: '原料', quantity: 1 }]);
  assert.equal(plan.orders[0].completedAt, 793);
  assert.equal(plan.timeline[0].timingSource, 'effects-estimate');
  assert.equal(plan.canShowTiming, true);
  f.survey.productionTiming = {};
  assert.equal(get().canShowTiming, false);
  f.building.level = 2;
  assert.match(get().skipped[0].reason, /等级|高级丙/);
  assert.equal(f.building.factory.factoryQ.length, 0);
});
test('订单公共缺口单列，缺料单旁的现货单仍可齐套', () => {
  const settings = defaultSettings();
  Object.assign(settings.factory,{produce:false,keepStock:0,demandPriority:['resident']});
  settings.resident.enabled = true;
  const survey = {serverNow:100,stock:new Map([['现货',1]]),stockCap:50,factories:[],buildings:[]};
  const records = [
    {source:'resident',label:'缺木材单',requirements:[{id:'现货',num:1},{id:'木材',num:3}]},
    {source:'resident',label:'现货单',requirements:[{id:'现货',num:1}]},
  ];
  const plan = productionAdvice(survey,[],records,settings,{},{tables:{ItemCfg:{data:[{id:'木材',type:'原料'}]}}},{preview:true});
  assert.deepEqual(plan.orders[1].shortage,[]);
  assert.equal(plan.orders[1].completedAt,0);
  assert.equal(plan.orders[0].completedAt,null);
  assert.equal(plan.orders[0].blocks.find(row=>row.itemId==='木材').kind,'gathering');
  assert(plan.blockedOrders.some(row=>row.itemId==='木材' && !row.orderId));
});
test('资源页本轮计划保留可交现货单，同时显示另一单待采集', () => {
  const f=fixture();
  Object.assign(f.settings.factory,{demandPriority:['resident'],keepStock:0,cooperateNative:false});
  f.config.tables.ItemCfg={data:[{id:'塑料',type:'原料'}]};
  f.survey.orders=[
    {index:1,workerName:'现货',requirements:[{id:'低级甲',num:1}]},
    {index:2,workerName:'待补',requirements:[{id:'塑料',num:3}]},
  ];
  const plan=planWorld(f.survey,{config:f.config,settings:f.settings,jointPreview:true,
    enabled:kind=>['startProduce','finishOrder'].includes(kind)});
  assert.equal(plan.jointProduction.orders.find(row=>row.label.includes('现货')).completedAt,0);
  assert.equal(plan.jointProduction.orders.find(row=>row.label.includes('待补')).blocks[0].kind,'gathering');
  assert.deepEqual(plan.actions.filter(row=>row.kind==='finishOrder').map(row=>row.body.index),[1]);
});
test('待采集只用实料排可行批次，单批超仓和在途争用保留明确状态', () => {
  const recipe = {id:'面包',itemId:'面包',outputQuantity:1,inputs:[{itemId:'塑料',quantity:30}],machineIds:['厂'],durationSeconds:60};
  const orders = ['甲','乙'].map(id=>({id,requirements:[{itemId:'面包',quantity:1}]}));
  const input = {complete:true,inventory:[{itemId:'塑料',quantity:50}],incoming:[],machines:[{id:'厂',availableAt:0}],
    recipes:[recipe],orders,gatherableItemIds:['塑料'],rawMaterialCap:50};
  const solve = model => optimizeProductionSchedule(model,{diagnoseOrders:true});
  const plan = solve(input);
  assert.equal(plan.status,'incomplete');
  assert.equal(plan.timeline.length,1);
  assert.deepEqual(plan.orderCompletions.map(row=>[row.orderId,row.completedAt]),[['甲',60]]);
  assert.equal(plan.orderShortages.find(row=>row.orderId==='乙' && row.kind==='gathering').missingQuantity,10);
  const oversized = solve({...input,recipes:[{...recipe,inputs:[{itemId:'塑料',quantity:51}]}]});
  assert.equal(oversized.status,'infeasible');
  assert.match(oversized.orderShortages[0].reason,/单批配方用量超过/);
  const shared = solve({...input,inventory:[],recipes:[],incoming:[{itemId:'面包',quantity:1,readyAt:60}]});
  assert.equal(shared.blockedOrders[0].missingQuantity,1);
  assert.deepEqual(shared.orderShortages,[]);
  assert.deepEqual(shared.orderCompletions,[]);
});
test('工厂技能及专属皮肤先并入提速，再扣减时，全厂皮肤按回包只计一次', () => {
  const config = { tables:{
    BuildingCfg:{data:[{buildingType:'材料厂',name:'材料厂'}]},
    HeroSkillCfg:{data:[{heroId:'样本英雄',level:1,skill2Param:'材料厂',skill2Effect:['生产速度',0.1]},
      {heroId:'样本英雄',level:3,skill2Param:'材料厂',skill2Effect:['生产速度',0.3]}]},
    BuildingSkinCfg:{data:[{id:6,type:'材料厂',name:'样本专属皮肤',item:'专属皮肤道具',effects:['材料厂生产速度+20%']},
      {id:7,type:'宠物',name:'样本全厂皮肤',item:'全厂皮肤道具',effects:['所有工厂生产速度+15%']}]},
  } };
  const building = {buildingId:'1材料厂',type:'材料厂',skinId:6};
  const timing = createProductionTiming({config,heroes:[{heroId:'样本英雄',skillLevels:[1,3]}],
    stock:new Map([['全厂皮肤道具',1]]),effects:{effects:[{id:1,value:0.25},{id:2,value:1750}]}});
  assert.equal(timing.factory({produceTime:6400,buildType:'材料厂'}, {building}).seconds,1908);
  assert.equal(timing.factoryBonuses(building).skill.rate,0.3);
  assert.deepEqual(timing.factoryBonuses(building).skins.map(row=>row.rate),[0.2]);
});
test('秒级计划传递明确的仓容补满证据，旧原生计划沿用原确认规则', () => {
  const f=fixture();
  assert(f.queued().every(step=>step.verify.fastStock===true));
  const before={building:[{buildingId:'1材料厂',level:1,factory:{autoProductId:'低级乙',factoryQ:[],finishedProducts:[{id:'低级乙',num:5}]}}],autoProduceForever:true};
  const evidence={request:'StartFactoryProduceRequest',body:{buildingId:'1材料厂',productId:'低级乙'},before:[],verify:{finishedBefore:5,nativeSameProduct:true,fastStock:true}};
  assert.equal(confirmsSpend({},evidence,before),false);
  before.building[0].factory.finishedProducts[0].num=6;
  assert.equal(confirmsSpend({},evidence,before),true);
  assert.equal(confirmsSpend({},{...evidence,verify:{...evidence.verify,fastStock:false}},before),false);
});
test('父子活动窗口、开放与结束边界唤醒，确认后只等待下一边界', () => {
  let now=100000,wakes=0;
  const client=new EventEmitter();
  client.festivals=[{startTime:110,endTime:180,subActivity:[{openTime:120,closeTime:200}]}];
  const watcher=watchActivitySchedule(client,{now:()=>now,wake:()=>wakes++});
  assert.equal(watcher.nextAt(),110000);
  now=110000; assert(watcher.due()); assert(watcher.acknowledge()); assert.equal(watcher.nextAt(),120000);
  now=120000;watcher.acknowledge();assert.equal(watcher.nextAt(),180000);
  client.emit('WeekInfoResponse');
  client.emit('message',{name:'WeekInfoResponse',body:{activityTime:[{startTime:150,endTime:160}]}});
  assert.equal(watcher.nextAt(),150000);
  client.emit('message',{name:'SCAllActivity'});assert.equal(wakes,1);assert(watcher.due());
  watcher.dispose();assert.equal(client.listenerCount('message'),0);
});
test('超凡英雄和商人目录按服务器期次展示进度与未开放状态', () => {
  const client={heroRaids:[{raidId:1,startTime:10,finishTime:30,passedStage:7,order:{gotOrderId:3},drawTimesInfo:{times:4}}],tradeWindow:{period:1,startTime:40,endTime:60}};
  const options={now:20,calendar:[{type:5,startTime:10,endTime:30}],items:[{id:'week:5',progress:'3/10 单'}]};
  const menu=buildActivityDirectory(client,options);
  assert.equal(menu['merchant-week'].status,'即将开始');
  assert.equal(menu['week-merchant'].progress,'3/10 单');
  assert.equal(menu['hero-raid-auto'].status,'进行中');
  assert(menu['hero-raid-auto'].progress.includes('交单 3'));
  assert.equal(buildActivityDirectory(client,{...options,now:31})['hero-raid-auto'].status,'未开放');
});
test('联盟商船的服务端期次触发开放和结束唤醒，关闭自动后不因商船唤醒', () => {
  let now=100000,wakes=0,enabled=false;
  const client=new EventEmitter();
  watchGuildShipActivity(client);
  const schedule=watchActivitySchedule(client,{now:()=>now,wake:()=>wakes++,guildShipEnabled:()=>enabled});
  client.emit('message',{name:'SCGuildShipActivity',body:{period:{period:7,startTime:110,endTime:180}}});
  assert.equal(schedule.nextAt(),Infinity);
  assert.equal(wakes,0);
  assert.equal(buildActivityDirectory(client,{now:100})['guild-ship'].status,'即将开始');
  enabled=true;
  client.emit('activitySettingsChanged');
  schedule.acknowledge();
  assert.equal(schedule.nextAt(),110000);
  now=110000; assert(schedule.due()); schedule.acknowledge();
  assert.equal(buildActivityDirectory(client,{now:110})['guild-ship'].status,'进行中');
  assert.equal(schedule.nextAt(),180000);
  now=180000; assert(schedule.due()); schedule.acknowledge();
  assert.equal(buildActivityDirectory(client,{now:180})['guild-ship'].status,'未开放');
  assert.equal(schedule.nextAt(),Infinity);
  client.emit('close');
  assert.equal(buildActivityDirectory(client,{now:180})['guild-ship'].status,'待同步');
  schedule.dispose();
});
{
  const f = fixture();
  const {building, survey, settings, config} = f;
  Object.assign(building,{ buildingId:'1切鱼厂',type:'切鱼厂',level:7 });
  config.tables.BuildingCfg.data = [{ buildingType:'切鱼厂',name:'切鱼厂' }];
  config.tables.GameParamCfg = {data:[{paramName:'产品存量初始上限',paramValue:50},{paramName:'制造位上限',paramValue:6}]};
  config.tables.BuildingProduceCfg.data = [
    { itemId:'鱼油',buildType:'切鱼厂',unlockLevel:3,produceTime:1380,costItem:[['鱼',50],['玻璃',30]] },
    { itemId:'鱼肠线',buildType:'切鱼厂',unlockLevel:2,produceTime:300,costItem:[['鱼',20]] },
    { itemId:'鱼籽',buildType:'切鱼厂',unlockLevel:7,produceTime:9000,costItem:[['鱼',400],['碎布',250],['塑料',250]] },
  ];
  const effects = {effects:[{id:1,value:1},{id:2,value:1370}]};
  survey.now = survey.serverNow = Math.floor(Date.now()/1000);
  survey.productionTiming.effects = effects;
  Object.assign(survey.player, { worldId:31,playerId:32 });
  Object.assign(building.factory, { autoProductId:'', factoryQ:['鱼籽','鱼籽','鱼油','鱼肠线','鱼肠线','鱼油']
    .map((productId,idx)=>({idx,productId,finishTime:idx ? 0 : survey.now+3000})) });
  const original = structuredClone(building.factory.factoryQ);
  for (const [id, num] of [['鱼',500],['玻璃',100],['碎布',300],['塑料',300],['鱼油',50],['鱼肠线',50],['鱼籽',10]]) f.stock.set(id,num);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'cw-factory-deferral-'));
  try {
    const ledger = createUsageLedger('sample', {file:path.join(dir,'usage.json')});
    const plan = () => planWorld(survey,{ config,settings,usage:ledger.snapshot(),jointPreview:true,enabled:kind=>kind==='startProduce' });
    const initial = plan(), change = initial.actions.find(step=>step.request==='CancelFactoryProduceRequest');
    assert.deepEqual(change.body,{buildingId:'1切鱼厂',index:1});
    assert.deepEqual(change.verify.fastProducts,['鱼油','鱼肠线']);
    assert(initial.jointProduction.queueDeferrals.some(row=>row.productId==='鱼籽'&&row.reason.includes('退回待排产')));
    assert.deepEqual(building.factory.factoryQ,original,'只读预览保留实际队列');

    let nativeRefill = false;
    const sent = [], protocol = Object.fromEntries(['GameEffectRequest','GameEffectResponse','OnWaterRequest','OnWaterResponse',
      'AllItemRequest','AllItemResponse','CancelFactoryProduceRequest','StartFactoryProduceRequest'].map(name=>[name,true]));
    const client = { connected:true,connectionEpoch:1,
      async request(name) {
        if (name==='GameEffectRequest') return effects;
        if (name==='OnWaterRequest') {
          const { type, ...wireBuilding } = building;
          return structuredClone({building:[wireBuilding]});
        }
        if (name==='AllItemRequest') return {items:[...f.stock].map(([id,num])=>({id,num}))};
        assert.fail(name);
      },
      async sendWatch(name,body,{beforeSend}) {
        assert(beforeSend());
        sent.push([name,body]);
        if (name==='CancelFactoryProduceRequest') {
          building.factory.factoryQ = building.factory.factoryQ.filter(job=>job.idx!==body.index);
          if (nativeRefill) building.factory.factoryQ.push({idx:101,productId:'鱼籽',finishTime:0});
        }
        else {
          building.factory.factoryQ.push({idx:99,productId:body.productId,finishTime:0});
          const recipe = config.tables.BuildingProduceCfg.data.find(row=>row.itemId===body.productId);
          for (const [id,num] of recipe.costItem) f.stock.set(id,f.stock.get(id)-num);
        }
        return {sent:1};
      },
    };
    const run = p => runWorld(client,protocol,p,{config,settings,player:survey.player,allowMutate:true,materialLedger:ledger});
    building.factory.factoryQ[1].finishTime = survey.now+4000;
    assert((await run(initial)).results[0].skipped);
    assert.equal(sent.length,0,'待退项已经开工时跳过');
    building.factory.factoryQ[1].finishTime = 0;
    assert((await run(initial)).results[0].ok);
    assert.deepEqual(building.factory.factoryQ,original.filter(job=>job.idx!==1));
    assert.equal(ledger.snapshot().factoryDeferrals[0].confirmed,true);
    assert(!plan().actions.some(step=>step.deferredFactoryKey),'等秒级任务过去才恢复长任务');
    building.factory.factoryQ = [original[0]];
    const restore = plan().actions.find(step=>step.deferredFactoryKey);
    assert.equal(restore.body.productId,'鱼籽');
    assert((await run({actions:[restore]})).results[0].ok);
    assert.equal(ledger.snapshot().factoryDeferrals,undefined);
    assert((await run({actions:[restore]})).results[0].skipped,'同一待排任务只恢复一次');
    assert.equal(sent.length,2);
    nativeRefill = true;
    building.factory.factoryQ = structuredClone(original);
    assert((await run(plan())).results[0].ok);
    assert.deepEqual(building.factory.factoryQ.slice(1).map(job=>job.productId),['鱼油','鱼肠线','鱼肠线','鱼油','鱼籽']);
    assert.equal(ledger.snapshot().factoryDeferrals,undefined,'原生已补到秒级任务之后，避免再次恢复同一批');
    passed++;
    console.log('通过：切鱼厂退回待开工鱼籽、秒级先做、回读后只恢复一次');

    nativeRefill = false;
    config.tables.BuildingProduceCfg.data.push(
      {itemId:'鱼骨',buildType:'切鱼厂',unlockLevel:5,produceTime:5400,costItem:[['鱼',250]]},
      {itemId:'鱼胶',buildType:'切鱼厂',unlockLevel:6,produceTime:6300,costItem:[['鱼',300]]},
    );
    building.factory.factoryQ = ['鱼籽','鱼骨','鱼胶','鱼籽','鱼籽','鱼胶']
      .map((productId,idx)=>({idx,productId,finishTime:idx ? 0 : survey.now+3000}));
    f.stock.set('鱼',2000);
    f.stock.set('鱼肠线',47);
    building.factory.autoProductId = '鱼籽';
    assert.deepEqual(plan().actions.map(step=>[step.request,step.body.productId]),[['SetFactoryAutoProduceRequest','鱼肠线']]);
    building.factory.autoProductId = '';
    const before = structuredClone(building.factory.factoryQ);
    const full = plan();
    assert.deepEqual(full.actions.map(step=>[step.request,step.body.index,step.body.productId]),[
      ['CancelFactoryProduceRequest',5,undefined],['StartFactoryProduceRequest',undefined,'鱼肠线'],
    ]);
    assert.match(full.jointProduction.queueDeferrals[0].reason,/鱼肠线待入队/);
    assert.deepEqual(building.factory.factoryQ,before);
    const sentBefore = sent.length;
    f.stock.set('鱼肠线',50);
    assert(!plan().actions.length);
    assert((await run(full)).results.every(entry=>entry.skipped));
    assert.equal(sent.length,sentBefore,'快产已齐套，不能按旧计划退队');
    f.stock.set('鱼肠线',47);
    f.stock.set('鱼',19);
    assert(!plan().actions.length);
    assert((await run(full)).results.every(entry=>entry.skipped));
    assert.equal(sent.length,sentBefore,'原料已不足，不能按旧计划退队');
    f.stock.set('鱼',2000);
    const opened = await run(full);
    assert(opened.results.every(entry=>entry.ok),opened.results.map(entry=>entry.error).join('；'));
    assert.deepEqual(building.factory.factoryQ[0],before[0]);
    assert.equal(building.factory.factoryQ.at(-1).productId,'鱼肠线');
    assert.equal(ledger.snapshot().factoryDeferrals[0].productId,'鱼胶');
    const shift = plan().actions.find(step=>step.request==='CancelFactoryProduceRequest');
    assert.equal(shift.body.index,1,'秒产入队后继续把它前面的待开工慢任务退回待排产');
    assert((await run({actions:[shift]})).results[0].ok);
    assert(!plan().actions.some(step=>step.deferredFactoryKey),'秒产尚在队列时不恢复退队任务');
    passed++;
    console.log('通过：队列全是慢产时先核对实际库存和用料，腾位并插入秒产后继续前移');
  } finally {
    const real = fs.realpathSync(dir);
    if (path.dirname(real) === fs.realpathSync(os.tmpdir()) && path.basename(real).startsWith('cw-factory-deferral-')) fs.rmSync(real,{recursive:true,force:true});
  }
}
{
  const config = {tables:{
    GuildTechCfg:{data:[{techId:30,name:'样本联盟科技',effectId:'生产速度提高',effectInit:0.2,effectGrowth:0}]},
    HeroCfg:{data:[{id:'样本英雄',qualityIndex:1}]},
    AppointPosCfg:{data:[{posId:1,effectId:'生产时间'}]},
    AppointEffectCfg:{data:[{effectId:'生产时间',heroAdd:[20],starAdd:[5]}]},
    AntiqueSuitCfg:{data:[{suitId:1,suitName:'样本藏品',seniorInitEffect:['生产时间减少',1]}]},
    BuildingSkinCfg:{data:[{id:7,type:'宠物',name:'样本全厂皮肤',item:'全厂皮肤道具',effects:['所有工厂生产速度+15%']}]},
  }};
  const replies = new Map([
    ['GuildTechInfo',{tech:[{techId:30,level:1}]}],
    ['AppointInfo',{heroes:[{heroId:'样本英雄',posId:1}]}],
    ['AntiqueAttrSummary',{effects:[{effectId:'生产速度提高',value:0.15},{effectId:'生产时间减少',value:240}]}],
    ['AllAntique',{suits:[{id:1,level:6,advEffectValue:120}]}],
    ['EnvSkinList',{skins:[]}],
  ]);
  const protocol = Object.fromEntries([...replies.keys()].flatMap(name => [[name+'Request',true],[name+'Response',true]]));
  const client = { request:async name => { assert(replies.has(name.slice(0,-7))); return replies.get(name.slice(0,-7)); } };
  const audit = await readProductionBonusAudit(client,protocol,config,{guildId:321}, {
    factories:[], stock:new Map([['全厂皮肤道具',1]]), productionTiming:{heroes:[{heroId:'样本英雄',star:3}],
      effects:{effects:[{id:1,value:0.5},{id:2,value:275}]}},
  });
  assert.equal(audit.residualSpeed,0);
  assert.equal(audit.residualReduction,0);
  assert.equal(audit.suits[0].reduction,120,'藏品套装明细不再重复加到藏品汇总');
  assert.equal(audit.missing.length,0);
  passed++;
  console.log('通过：联合排产只读拆分联盟、任命、藏品和皮肤，套装明细不重复记入汇总');
}
test('海兽进阶留料拦住普通备货，额度已齐或模块关闭后释放', () => {
  const f = fixture();
  const roomId = '1宠物战备室';
  f.stock.set('原料',2);
  Object.assign(f.settings.petRoom,{enabled:true,grades:[{id:roomId,target:1}]});
  Object.assign(f.settings.factory,{demandPriority:['factory','petAdvance'],cooperateNative:false});
  f.survey.autoProduceForever = false;
  f.survey.productionTiming = {};
  f.survey.buildings.push({buildingId:roomId,type:'宠物战备室',level:1,product:[],
    petServe:{petUid:'8',upgradeRequirements:[['原料',2]]}});
  f.config.tables.PetFeedAttrCfg = {data:[{level:0,attrCounts:[1]}]};
  f.config.tables.PetAdvancedCfg = {data:[{grade:1,level:1}]};
  const pet = {uid:'8',grade:0,level:1};
  const snapshot = {world:f.survey,pets:[pet],raids:[],now:f.survey.now};
  const queue = () => planWorld(f.survey,{config:f.config,settings:f.settings,extraDemand:baseDemands(snapshot,f.config,f.settings),
    enabled:kind=>kind==='startProduce'}).actions.filter(step=>step.request==='StartFactoryProduceRequest');
  assert.equal(queue().length,0);
  pet.profFeed = [{attrFeed:[{times:1}]}];
  assert(queue().length > 0);
  delete pet.profFeed;
  f.settings.petRoom.advance = false;
  assert(queue().length > 0);
});

test('工厂加速只占用已有在产能填补的缺口，待领成品优先抵扣', () => {
  const f = fixture();
  f.settings.petRoom.enabled = true;
  Object.assign(f.settings.factory,{speedUp:false,speedUpSources:['petAdvance'],demandPriority:['petAdvance']});
  f.stock.set('加速器',100);
  const cloned = (index, finishTime) => ({...f.building,buildingId:index+'材料厂',
    factory:{factoryQ:[{idx:0,productId:'高级丙',finishTime}],finishedProducts:[]}});
  f.survey.factories = [cloned(2,340),cloned(1,220),cloned(3,100)];
  f.survey.buildings = f.survey.factories;
  const plan = () => planWorld(f.survey,{config:f.config,settings:f.settings,allowSpeedUp:true,enabled:kind=>kind==='speedUpProduce',
    extraDemand:[{source:'petAdvance',requirements:[{id:'高级丙',num:2}]}]}).actions.filter(step=>step.kind==='speedUpProduce');
  assert.deepEqual(plan().map(row=>[row.body.buildingId,row.body.speedUp.useNum,row.demandSources]),[['1材料厂',2,['petAdvance']]]);
  f.survey.factories[2].factory.finishedProducts = [{id:'高级丙',num:1}];
  assert.equal(plan().length,0);
});

{
  const f = fixture(), time = Math.floor(Date.now()/1000), finishTime = time + 100;
  f.config.tables.GuildOrderNumCfg = {data:[{season:2,playerLevel:1,maxNum:10}]};
  Object.assign(f.settings.factory,{speedUp:false,speedUpSources:['guildRecruit'],demandPriority:['guildRecruit']});
  const productId='高级丙', player={level:30,playerId:12,worldId:2002001001,guildId:1001};
  f.stock.set('加速器',20);
  f.building.factory={factoryQ:[{idx:0, productId, finishTime}],finishedProducts:[]};
  Object.assign(f.survey,{now:time,serverNow:time,player,autoProduceForever:false});
  const options={config:f.config,settings:f.settings,allowSpeedUp:true};
  const actions = planWorld(f.survey,{...options,
    extraDemand:[{source:'guildRecruit',speedUpOnly:true,requirements:[{id:productId,num:2}]}] }).actions;
  const step=actions.find(row=>row.kind==='speedUpProduce');
  assert.deepEqual(step.demandSources,['guildRecruit']);
  const production = rows=>rows.filter(row=>row.kind==='startProduce');
  assert.deepEqual(production(actions),production(planWorld(f.survey,options).actions),'仅加速需求不能增加排产');
  const client = new EventEmitter(), writes=[];
  client.connected=true;
  let demand=1, filled=0, updateAfterVerify=false;
  const replies={
    OnWaterRequest:()=>({building:[f.building],workerOrder:[],orderOfTheDay:{orderNum:0}}),
    AllItemRequest:()=>({items:[{itemId:'加速器',num:20},...(filled?[{itemId:productId,num:filled}]:[])]}),
    AllResourceRequest:()=>({list:[]}),
    GameEffectRequest:()=>({effects:[]}),
    GuildOrderRequest:()=>({order:{requirements:[{id:productId,num:demand}],nextRefreshTime:time+1000}}),
    CounterInfoRequest:()=>({counters:[]}),
    WeekInfoRequest:()=>({activityTime:[]}),
    WeekOrderInfoRequest:()=>({}),
  };
  const protocol=Object.fromEntries(Object.keys(replies).flatMap(name=>[[name,true],[name.replace('Request','Response'),true]]));
  protocol.SpeedUpFactoryProduceRequest=true;
  client.request=async name=>{assert(replies[name],name);return structuredClone(replies[name]());};
  client.sendWatch=async(name,body,{beforeSend})=>{
    if(!beforeSend())throw Object.assign(Error('核对后需求已变化'),{notSent:true});
    writes.push(body);return true;
  };
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cw-factory-source-speed-'));
  try {
    const ledger=createUsageLedger('fixture',{file:path.join(directory,'usage.json')});
    const run=()=>runWorld(client,protocol,{actions:[step]},{allowMutate:true,config:f.config,player,materialLedger:ledger,
      settings:f.settings,enabled:kind=>kind==='speedUpProduce',beforeStep:async()=>{
        if(updateAfterVerify)client.emit('message',{name:'SCGuildOrder',body:{order:{}}});
      },afterStep:async()=>{},cancelStep:async()=>{}});
    const valid=await run();
    assert.equal(valid.results[0].ok,true,valid.results[0].error??valid.results[0].reason);
    assert.equal(writes.length,1);
    filled=1;
    assert.equal((await run()).results[0].skipped,true);
    filled=0;demand=2;updateAfterVerify=true;
    assert.notEqual((await run()).results[0].ok,true);
    assert.equal(writes.length,1);
  } finally { fs.rmSync(directory,{recursive:true,force:true}); }
  passed++;
  console.log('通过：工厂按来源加速复用最新需求，现货已齐或发包前推送变化均停手');
}

{
  const f = fixture();
  const finishTime = Math.floor(Date.now()/1000)+85;
  const writes = [];
  let productId = '高级丙';
  const client = {
    connected:true,
    request:async name=>{assert.equal(name,'OnWaterRequest');return {building:[{...f.building,
      factory:{factoryQ:[{idx:0,productId,finishTime}],finishedProducts:[]}}]};},
    sendWatch:async (name,body,{beforeSend})=>{assert(beforeSend());writes.push({name,body});return true;},
  };
  const step = {kind:'speedUpProduce',request:'SpeedUpFactoryProduceRequest',displayFactory:'1材料厂',
    body:{buildingId:'1材料厂',index:0,speedUp:{type:2,useNum:4}},
    verify:{productId,finishTime}, costs:[{id:'加速器',num:4}]};
  const run = () => runWorld(client,{SpeedUpFactoryProduceRequest:true},{actions:[step]},
    {allowMutate:true,settings:f.settings,config:f.config,beforeStep:async(actual,{waterSnapshot})=>{
      assert(waterSnapshot);assert.deepEqual(actual.costs,[{id:'加速器',num:2}]);
    }});
  const confirmed = await run();
  assert.equal(confirmed.results[0].ok,true,confirmed.results[0].error);
  assert.equal(writes[0].body.speedUp.useNum,2);
  productId = '低级甲';
  const stale = await run();
  assert.equal(stale.results[0].skipped,true);
  assert.equal(writes.length,1);
  passed++;
  console.log('通过：工厂加速发送前复读生产格，缩减加速器并跳过已换产格');
}
{
  const f = fixture();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-factory-manual-'));
  try {
    f.config.tables.GameParamCfg = { data:[{ paramName:'产品存量初始上限', paramValue:50 }] };
    f.config.tables.BuildingProduceParamCfg = { data:[{ paramName:'制造位上限', paramValue:6 }] };
    Object.assign(f.settings.factory, { produce:false, demandPriority:['guildRecruit'] });
    f.building.buildStartTime = Math.floor(Date.now()/1000)-600;
    f.building.buildFinishTime = f.building.buildStartTime+1800;
    f.recipes.push({itemId:'四级丁',buildType:'材料厂',unlockLevel:4,produceTime:1800,costItem:[['原料',1]]});
    const player = { playerId:123, worldId:2003001003, guildId:1001, level:30 };
    const water = { workerOrder:[], autoProduceForever:true, building:[f.building] };
    const replies = {
      OnWater:() => water,
      AllItem:() => ({ items:[{ itemId:'原料', num:20 }] }),
      CargoShips:() => ({ ship:[] }),
      WeekInfo:() => ({ activityTime:[] }),
      WeekOrderInfo:() => ({ isGotFinal:true }),
      GuildOrder:() => ({ order:{ requirements:held ? [{ id:'原料', num:held }] : [] } }),
    };
    const protocol = Object.fromEntries(Object.keys(replies).flatMap(name => [[name+'Request',true],[name+'Response',true]]));
    protocol.StartFactoryProduceRequest = true;
    const client = new EventEmitter();
    client.connected = true;
    let held = 0, sent = 0, changedInventory = false, completeUpgradeAfterSend = 0;
    client.request = async name => {
      client.emit('message',{name:'SCUpdateResource',body:{list:[{res:3,amount:2000}]}});
      client.emit('message',{name:'SCUpdateItem',body:{items:[{itemId:'原料',num:changedInventory?19:20}]}});
      return structuredClone(replies[name.slice(0,-7)]());
    };
    client.sendWatch = async (name, body, { beforeSend }) => {
      assert.equal(name, 'StartFactoryProduceRequest');
      assert(beforeSend());
      sent++;
      const finished = f.building.factory.finishedProducts;
      const current = finished.find(item=>item.id===body.productId);
      if (current) current.num++;
      else finished.push({ id:body.productId, num:1 });
      if (sent===completeUpgradeAfterSend) Object.assign(f.building,{level:4,buildStartTime:0,buildFinishTime:0});
    };
    const ledger = createUsageLedger('manual', { file:path.join(dir,'usage.json') });
    const preview = () => readManualFactoryProducts(client,protocol,f.config,player,f.settings,ledger,f.building.buildingId,()=>true);
    const submit = quote => startManualFactoryProduct(client,protocol,f.config,player,f.settings,ledger,quote,'低级乙',()=>true);
    const quote = await preview();
    assert.equal(quote.products.find(row=>row.id==='低级甲').owned,0);
    assert.equal(quote.products.find(row=>row.id==='低级甲').stockCap,50);
    assert.match(quote.products.find(row => row.id==='低级甲').reason, /自动生产/);
    assert(!quote.products.some(row=>row.id==='四级丁'));
    changedInventory=true;
    await assert.rejects(preview(),/生产相关数据仍在更新/);
    changedInventory=false;
    held = 20;
    await assert.rejects(submit(quote), /预留后原料不足/);
    assert.equal(sent,0);
    held = 0;
    assert.equal((await submit(await preview())).ok,true);
    assert.equal(sent,1);
    await assert.rejects(submit(quote), /队列或配方已变化/);
    assert.equal(sent,1);
    passed++;
    console.log('通过：升级时手排已解锁产物，同量推送继续读取，库存变化与募兵预留仍受保护');

    water.autoProduceForever = false;
    f.settings.factory.produce = true;
    completeUpgradeAfterSend = 3;
    const step = {kind:'startProduce',request:'StartFactoryProduceRequest',label:'按需求入队',demandDriven:true,
      body:{buildingId:f.building.buildingId,productId:'低级乙'},verify:{capacity:6},costs:[{id:'原料',num:1}]};
    const auto = await runWorld(client,protocol,{actions:[step,structuredClone(step)]},
      {allowMutate:true,config:f.config,settings:f.settings,player,materialLedger:ledger});
    assert.deepEqual(auto.results.map(result=>result.status),['confirmed','confirmed'],
      JSON.stringify(auto.results.map(({status,ok,error,reason})=>({status,ok,error,reason}))));
    assert.equal(sent,3);
    assert.equal(ledger.snapshot().uncertain,0);
    passed++;
    console.log('通过：自动批量排产允许已建成工厂升级，回读期间升一级仍可确认新增产品');
  } finally {
    const target = fs.realpathSync(dir);
    if (path.dirname(target) === fs.realpathSync(os.tmpdir()) && path.basename(target).startsWith('cw-factory-manual-'))
      fs.rmSync(target,{recursive:true,force:true});
  }
}

test('同配方不重算签名，配置原位修改仍使旧生产耗时失效', () => {
  const client = new EventEmitter();
  const config = { tables:{ BuildingProduceCfg:{ data:[{ itemId:'布匹', buildType:'纺织工厂', produceTime:60 }] } } };
  let time = 0;
  const watcher = watchProductionTimings(client, () => config, { now:() => time * 1000, monotonicNow:() => time * 1000 });
  const observe = (now, head, finish, queued) => {
    time = now;
    const factoryQ = [{ idx:head, productId:'布匹', finishTime:finish },
      ...(queued == null ? [] : [{ idx:queued, productId:'布匹', finishTime:0 }])];
    client.emit('message', { name:'OnWaterResponse', body:{ building:[
      { buildingId:'1纺织工厂', level:1, factory:{ factoryQ } },
    ] } });
  };
  try {
    observe(10000,0,10060,1);
    observe(10060,1,10120,2);
    assert.equal(watcher.snapshot()[0]?.seconds, 60);
    config.tables.BuildingProduceCfg.data = config.tables.BuildingProduceCfg.data.map(row => ({ ...row }));
    observe(10061,1,10120,2);
    assert.equal(watcher.snapshot()[0]?.seconds, 60, '等价配置替换不能清掉已确认样本');
    config.tables.BuildingProduceCfg.data[0].produceTime = 90;
    observe(10062,1,10120,2);
    assert.deepEqual(watcher.snapshot(), [], '相同数组内改变配方时间也必须清空旧样本');
    observe(10120,2,10210,3);
    assert.equal(watcher.snapshot()[0]?.seconds, 90);
    config.tables.BuildingProduceCfg.data = { 0:config.tables.BuildingProduceCfg.data[0], length:1 };
    observe(10121,2,10210,3);
    assert.deepEqual(watcher.snapshot(), [], '不完整的配方表不能复用');
  } finally { watcher.dispose(); }
});

console.log('排产与活动增量专项 '+passed+'/'+passed+' 通过');
