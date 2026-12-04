// 本轮优化验收：受控协议、生产依赖、未知结果与预算边界；不连接真实游戏。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {defaultSettings,validateSettings,createUsageLedger,nativeTaskValues} from '../src/automation-settings.mjs';
import {planWorld,settingDemands,runWorld} from '../src/world.mjs';
import { watchFactorySchedule } from '../src/factory-schedule.mjs';
import { speedUpProduction } from '../src/production-speed-up.mjs';
import {runAllianceRadar,readAllianceRadar} from '../src/alliance-radar.mjs';
import {planRadarPreview} from '../src/dispatch-preview.mjs';
import {reserveDispatch,dispatchReservationReason} from '../src/fleet-availability.mjs';
import {readWorldOverview} from '../src/world-overview.mjs';
import {watchBasePushes} from '../src/base-automation.mjs';
import {pirateAdvanceFixture} from './fixtures/pirate-advance.mjs';
import {inspectHunt} from '../src/pirates.mjs';
import {runSinglePirateHunt, readSinglePirateHunt} from '../src/pirate-advance.mjs';
import {PAGE} from '../src/page.mjs';
import {loadProtocol} from '../src/proto.mjs';
import { createTestArtifactDirectory } from './test-artifacts.mjs';
const dir=createTestArtifactDirectory('optimization-test');
let passed=0;const test=async(name,fn)=>{await fn();console.log('通过：'+name);passed++;};
await test('汽油0不限额，试炼默认450，导入已有200不覆盖',()=>{
 const s=defaultSettings();assert.equal(s.trials.dailyDiamondBudget,450);
 s.radar.dailyPetrolLimit=s.cityWar.dailyPetrolLimit=s.cityWar.maxRepairCost=s.treasure.maxRepairCost=s.treasure.dailyRepairPetrolLimit=s.pirateHunt.fuelBudget=0;
 for(const group of ['radar','cityWar','treasure','pirateHunt'])assert.deepEqual(validateSettings(s)[group],s[group]);assert.equal(validateSettings({trials:{dailyDiamondBudget:200}},{partial:true}).trials.dailyDiamondBudget,200);
 assert.throws(()=>validateSettings({...s,fleetDispatch:{priority:['radar']}}),/保留全部任务/);
});
const cfg={materialName:id=>id,tables:{BuildingCfg:{data:[{buildingType:'种子厂',name:'种子厂'}]},BuildingProduceCfg:{data:[{itemId:'番茄种子',buildType:'种子厂',unlockLevel:1,costItem:[['种子',1]],produceTime:60},{itemId:'小麦种子',buildType:'种子厂',unlockLevel:1,costItem:[['种子',1]],produceTime:50}]},FarmlandPlantCfg:{data:[{id:'番茄',material:['番茄种子',1],produceNum:5,time:60}]}}};
const factory={buildingId:'1种子厂',type:'种子厂',level:1,buildStartTime:0,buildFinishTime:0,factory:{autoProductId:'小麦种子',factoryQ:[{productId:'小麦种子'}],finishedProducts:[]}};
function survey(){const stock=new Map([['种子',10]]);return{now:100,serverNow:100,player:{level:30},stock,have:id=>stock.get(id)??0,buildings:[structuredClone(factory)],factories:[],orders:[],notes:[],weekOrder:new Map(),cargoOrder:new Map([['番茄',10]]),orderOfTheDay:{orderNum:0,rewardedNum:0},stockCap:50,factorySlots:1,population:1,futurePopulation:1,maxPopulation:10,autoProduceForever:true,autoProduceEndTime:0,cropIds:new Set(['番茄']),floaters:[],fleets:[]};}
const s=defaultSettings();s.factory.cooperateNative=true;s.factory.demandPriority=['cargo'];s.building.build=s.building.upgrade=s.building.speedUp=s.factory.speedUp=false;s.resident.enabled=false;
const needs=[{source:'cargo',requirements:[{id:'番茄',num:10}]}];
await test('作物缺口换算种子，已在田作物与种子队列扣除，避免重复补料',()=>{
 const v=survey();v.factories=[...v.buildings];
 let need=settingDemands(v,cfg,needs,['cargo']);assert.equal(need.get('番茄种子').num,2);
 v.buildings.push({farm:{productId:'番茄'}});v.factories[0].factory.factoryQ.push({productId:'番茄种子'});
 need=settingDemands(v,cfg,needs,['cargo']);assert.equal(need.get('番茄').num,5);assert.equal(need.get('番茄种子').num,0);
});
let nativeStep;
await test('永久原生自动生产可以按需求切换；满队列不取消，不反复切换当前目标',()=>{
 const v=survey();v.factories=[...v.buildings];const before=structuredClone(v.buildings);
 const plan=planWorld(v,{config:cfg,settings:s,enabled:k=>k==='startProduce'});nativeStep=plan.actions.find(a=>a.request==='SetFactoryAutoProduceRequest');
 assert.equal(nativeStep.body.productId,'番茄种子');assert.deepEqual(v.buildings,before);assert.match(plan.notes.join(' '),/缺番茄.*番茄种子/);
 v.factories[0].factory.autoProductId='番茄种子';assert.equal(planWorld(v,{config:cfg,settings:s,enabled:k=>k==='startProduce'}).actions.length,0);
 s.factory.cooperateNative=false;v.factories[0].factory.autoProductId='小麦种子';assert.equal(planWorld(v,{config:cfg,settings:s,enabled:k=>k==='startProduce'}).actions.length,0);s.factory.cooperateNative=true;
});
await test('原生协同独立开启，不启用普通生产，不给活动工坊补库存',()=>{
 const v=survey();const extra={...structuredClone(factory),buildingId:'2种子厂',factory:{factoryQ:[],finishedProducts:[]}};v.buildings.push(extra);v.factories=[...v.buildings];const settings=structuredClone(s);settings.factory.produce=false;
 const flags=nativeTaskValues(settings,{});assert.equal(flags.startProduce,true);assert.equal(settings.factory.produce,false);
 const actions=planWorld(v,{config:cfg,settings,enabled:k=>flags[k]===true}).actions;assert.equal(actions.filter(a=>a.request==='SetFactoryAutoProduceRequest').length,1);assert.equal(actions.filter(a=>a.request==='StartFactoryProduceRequest').length,0);
 v.stock.set('种子',0);const blocked=planWorld(v,{config:cfg,settings,enabled:k=>flags[k]===true});assert.equal(blocked.actions.length,0);assert.match(blocked.notes.join(' '),/原生协同等待原料.*缺1/);
});
function materialFactoryFixture() {
  const recipes = [
    { itemId: '布匹', buildType: '材料厂', unlockLevel: 1, costItem: [['碎布', 1]], produceTime: 300 },
    { itemId: '长绳', buildType: '材料厂', unlockLevel: 2, costItem: [['碎布', 1]], produceTime: 1080 },
    { itemId: '防水漆', buildType: '材料厂', unlockLevel: 8, costItem: [['胶水', 1]], produceTime: 8100 },
    { itemId: '成衣', buildType: '服装作坊', unlockLevel: 1, costItem: [['布匹', 1]], produceTime: 540 },
  ];
  const config = { materialName: id => id, tables: { BuildingProduceCfg: { data: recipes },
    BuildingCfg:{data:[{buildingType:'材料厂'},{buildingType:'服装作坊'}]},
    GameParamCfg:{data:[{paramName:'产品存量初始上限',paramValue:50}]},
    BuildingProduceParamCfg:{data:[{paramName:'制造位上限',paramValue:6}]} } };
  const settings = defaultSettings();
  Object.assign(settings.factory, { keepStock: 0, demandPriority: ['factory', 'cargo', 'resident'], cooperateNative: true });
  const v = survey();
  const plant = { buildingId: '1材料厂', type: '材料厂', level: 8, factory: {
    autoProductId: '防水漆', factoryQ: [{ idx: 0, productId: '防水漆', finishTime: 8100 }], finishedProducts: [],
  } };
  v.factorySlots = 6;
  v.buildings = v.factories = [plant];
  v.stock = new Map([['碎布', 20], ['胶水', 20]]);
  v.have = id => v.stock.get(id) ?? 0;
  v.cargoOrder = new Map([['防水漆', 1]]);
  v.cropIds.clear();
  const plan = (options = {}) => planWorld(v, { config, settings, enabled: key => key === 'startProduce', ...options });
  const demand = (id, num, source = 'cargo') => ({ source, requirements: [{ id, num }] });
  return { recipes, config, settings, v, plant, plan, demand };
}
const queuedProducts = plan => plan.actions.filter(step => step.request === 'StartFactoryProduceRequest').map(step => step.body.productId);
const nativeProducts = plan => plan.actions.filter(step => step.request === 'SetFactoryAutoProduceRequest').map(step => step.body.productId);
await test('同一需求来源优先排短工序，原有补缺优先级不降低', () => {
  const f = materialFactoryFixture();
  f.v.autoProduceForever = false;
  f.v.cargoOrder = new Map([['布匹', 1], ['长绳', 10]]);
  assert.deepEqual(queuedProducts(f.plan()).slice(0, 2), ['布匹', '长绳']);
});
await test('工厂推送合并检查，读取期间推送保留，失败退避不被推送打断', () => {
  const client = new EventEmitter(), building = structuredClone(factory);
  let time = 10_000, wakes = 0, enabled = true;
  building.factory.factoryQ[0].finishTime = 120;
  const schedule = watchFactorySchedule(client, {
    modes: () => ({ collect: enabled, produce: enabled }), wake: () => wakes++, now: () => time,
  });
  try {
    schedule.checked([building], schedule.version(), false);
    assert.equal(schedule.nextAt(), 40_000);
    const before = schedule.version();
    building.factory.finishedProducts.push({ id: '小麦种子', num: 1 });
    const push = () => client.emit('message', { name: 'SCUpdateWaterBuilding', body: { building: [building] } });
    push(); push();
    assert.equal(wakes, 1);
    assert.equal(schedule.nextAt(), 13_000);
    schedule.checked([building], before, false);
    assert.equal(schedule.nextAt(), 13_000);
    schedule.failed();
    time += 30_000; schedule.failed();
    building.factory.finishedProducts[0].num += 1; push();
    assert.equal(schedule.nextAt(), 100_000);
    enabled = false;
    assert.equal(schedule.nextAt(), Infinity);
  } finally { schedule.dispose(); }
  assert.equal(client.listenerCount('message'), 0);
});
await test('手动工厂加速无推送也唤醒补队，拒绝加速及关闭挂机时不唤醒', async () => {
  const client = new EventEmitter(), now = Math.floor(Date.now()/1000), buildingId = '1种子厂';
  const player = {worldId:'1',playerId:'2'}, settings = defaultSettings();
  const ledger = createUsageLedger('speed-fixture',{file:path.join(dir,'manual-factory-speed.json')});
  const target = {kind:'factory',buildingId,productId:'小麦种子',finishAt:now+100,index:0,maxCost:2};
  const building = {buildingId,level:2,factory:{factoryQ:[{idx:0,productId:target.productId,finishTime:target.finishAt}],finishedProducts:[]}};
  const protocol = {SpeedUpFactoryProduceRequest:{}};
  let time = 10_000, wakes = 0, accelerators = 5, active = true, mode = 'refuse';
  const schedule = watchFactorySchedule(client,{modes:()=>({collect:active,produce:active}),now:()=>time,wake:()=>wakes++});
  client.request = async name => {
    if (name === 'AllItemRequest') return {items:[{itemId:'加速器',num:accelerators}]};
    assert.equal(name,'OnWaterRequest');
    return {building:[structuredClone(building)]};
  };
  client.sendWatch = async (name,_body,{beforeSend}) => {
    assert(beforeSend());
    if (mode === 'refuse') throw Object.assign(Error('模拟拒绝'),{request:name,prompt:true});
    if (mode === 'unknown') throw Error('模拟发包后断线');
    building.factory.factoryQ.length = 0;
    building.factory.finishedProducts.push({id:target.productId,num:1});
    accelerators -= 2;
  };
  const send = () => speedUpProduction(client,protocol,player,ledger,()=>settings,()=>true,target);
  try {
    schedule.checked([building],schedule.version(),false);
    await assert.rejects(send(),/模拟拒绝/);
    assert.equal(wakes,0);
    mode = 'confirmed';
    assert.equal((await send()).status,'confirmed');
    assert.equal(wakes,1);
    assert.equal(schedule.nextAt(),time+3000);
    time += 3000;
    schedule.checked([building],schedule.version(),false);
    building.factory.factoryQ.push({idx:0,productId:target.productId,finishTime:target.finishAt});
    mode = 'unknown';
    assert.equal((await send()).status,'unknown');
    assert.equal(wakes,2);
    assert.equal(Object.keys(ledger.keyRecords({kinds:['baseSpend'],pendingOnly:true})).length,1);
    active = false;
    client.emit('factoryProductionChanged',{buildingId});
    assert.equal(wakes,2);
    assert.equal(schedule.nextAt(),Infinity);
  } finally { schedule.dispose(); }
  assert.equal(client.listenerCount('factoryProductionChanged'),0);
});
await test('道具推送只在余额变化、库存不完整或连接改变时标记生产检查', () => {
  const client=new EventEmitter();
  client.connectionEpoch=1;
  let wakes=0;
  const schedule=watchFactorySchedule(client,{modes:()=>({collect:true,produce:true}),now:()=>10_000,wake:()=>wakes++});
  const push=(num,name='SCUpdateItem')=>client.emit('message',{name,body:{items:[{itemId:'木材',num}]}});
  try {
    schedule.checked([],schedule.version(),false);
    push({low:100,high:0},'AllItemResponse');
    push(100);push(100);
    assert.deepEqual([schedule.version(),wakes],[0,0]);
    push(99);push(99);
    assert.deepEqual([schedule.version(),wakes],[1,1]);
    client.emit('message',{name:'SCWorkerOrder',body:{}});
    assert.equal(schedule.version(),2);
    client.connectionEpoch++;
    push(99);
    assert.equal(schedule.version(),3);
    push(undefined);
    assert.equal(schedule.version(),4);
    push(99);
    assert.equal(schedule.version(),5);
  } finally { schedule.dispose(); }
});
await test('满队列等最先完工，空位、原生协同、缺计时和待核账本保留补查', () => {
  const client = new EventEmitter();
  client.serverClockOffsetMs = 7000;
  const now = () => 10_000;
  const schedule = watchFactorySchedule(client, { now, modes: () => ({ collect: true, produce: true }), wake() {} });
  const full = { buildingId: '1种子厂', level: 1, factory: { factoryQ: [
    { productId: '小麦种子', finishTime: 120 }, { idx: 1, productId: '番茄种子' },
  ], finishedProducts: [] } };
  const other = { ...structuredClone(full), buildingId: '2种子厂' };
  other.factory.factoryQ[0].finishTime = 85;
  const check = (rest = [], progressed = false, recovering = false) => {
    schedule.checked([full, ...rest], schedule.version(), progressed, { slots: 2, recovering });
    return schedule.nextAt();
  };
  try {
    assert.equal(check(), 113_250);
    assert.equal(check([other]), 78_250);
    other.factory.factoryQ.pop();
    assert.equal(check([other]), 40_000);
    assert.equal(check([], false, true), 40_000);
    full.factory.autoProductId = '小麦种子';
    assert.equal(check(), 40_000);
    delete full.factory.autoProductId;
    full.factory.finishedProducts.push({ id: '番茄种子', num: 1 });
    assert.equal(check(), 40_000);
    assert.equal(check([], true), 13_000);
    full.factory.finishedProducts = [];
    full.factory.factoryQ[0].finishTime = 8;
    assert.equal(check(), 40_000);
    assert.equal(check([], true), 13_000);
    delete full.factory.factoryQ[0].finishTime;
    assert.equal(check(), 40_000);
    full.factory.factoryQ[0].finishTime = '120';
    assert.equal(check(), 40_000);
  } finally { schedule.dispose(); }
});
await test('非原生批次部分发送后断开，持久账本只等待已尝试项并可恢复', async () => {
  const f = materialFactoryFixture();
  f.config.tables.BuildingCfg = { data: [{ buildingType: '材料厂' }] };
  f.config.tables.BuildingProduceParamCfg = { data: [{ paramName: '制造位上限', paramValue: 6 }] };
  f.config.tables.GameParamCfg = { data: [{ paramName: '产品存量初始上限', paramValue: 50 }] };
  f.v.autoProduceForever = false; f.v.cargoOrder = new Map([['布匹', 3]]);
  const plan = f.plan(), player = { worldId: '1001001', playerId: '99800233' }, file = path.join(dir, 'batch.json');
  assert.equal(queuedProducts(plan).length, 3);
  let ledger = createUsageLedger('工厂批次', { file });
  const writes = [], reads = [];
  const client = { connected: true, async request(name) {
    reads.push(name);
    if (name === 'OnWaterRequest') return { building: structuredClone(f.v.buildings), autoProduceForever: f.v.autoProduceForever };
    if (name === 'AllItemRequest') return { items: [...f.v.stock].map(([itemId, num]) => ({ itemId, num })) };
    throw Error('意外读取：' + name);
  }, async sendWatch(name, body, options) {
    assert.equal(options.beforeSend(), true);
    writes.push(body.productId);
    if (writes.length === 2) { this.connected = false; throw Error('受控断线'); }
    f.plant.factory.factoryQ.push({ idx: writes.length, productId: body.productId });
  } };
  const run = actions => runWorld(client, loadProtocol(), { actions }, { allowMutate: true, config: f.config,
    player, getSettings: () => f.settings, materialLedger: ledger, materialEnabled: () => client.connected, window: 0 });
  const first = await run(plan.actions);
  assert.deepEqual(first.results.map(row => row.status ?? '跳过'), ['unknown','unknown','跳过']);
  assert.deepEqual(reads, ['OnWaterRequest', 'AllItemRequest']);
  assert.deepEqual(Object.values(ledger.keyRecords())[0].details.evidence.verify.batch.attempts, ['布匹','布匹']);
  f.plant.factory.finishedProducts.push({ id: '布匹', num: 1 });
  client.connected = true;
  ledger = createUsageLedger('工厂批次', { file });
  await run([]);
  assert.equal(ledger.snapshot().uncertain, 0);
  assert.deepEqual(writes, ['布匹', '布匹']);
});
await test('无自动生产权益或关闭原生协同，普通排产都走游戏队列', () => {
  const f = materialFactoryFixture();
  // 下游工厂已解锁；本例只评估材料厂队列，避免把缺失设施当作受限整单。
  f.v.buildings=[...f.v.buildings,{buildingId:'1服装作坊',type:'服装作坊',level:1,product:[],factory:{factoryQ:[],finishedProducts:[]}}];
  f.v.cargoOrder.set('成衣', 2);
  f.v.autoProduceForever = false;
  assert.deepEqual(queuedProducts(f.plan()), ['布匹', '布匹']);
  assert.deepEqual(nativeProducts(f.plan()), []);
  f.v.autoProduceForever = true;
  f.settings.factory.cooperateNative = false;
  const plan = f.plan();
  assert.deepEqual(queuedProducts(plan), ['布匹', '布匹']);
  assert.deepEqual(nativeProducts(plan), []);
  assert.equal(plan.factoryQueue[0].occupied, 1);
  assert.equal(plan.factoryQueue[0].nativeTarget, '防水漆');
  assert.deepEqual(f.plant.factory.factoryQ.map(row => row.productId), ['防水漆']);
});
await test('长耗时防水漆不挡住空位里的布匹；超过容量的真实需求才列待排', () => {
  const f = materialFactoryFixture();
  f.v.buildings=[...f.v.buildings,{buildingId:'1服装作坊',type:'服装作坊',level:1,product:[],factory:{factoryQ:[],finishedProducts:[]}}];
  f.v.cargoOrder.set('成衣', 8);
  let plan = f.plan();
  assert.deepEqual(queuedProducts(plan), Array(5).fill('布匹'));
  assert.deepEqual(nativeProducts(plan), ['布匹']);
  assert.equal(plan.factoryBacklog.length, 1);
  assert.deepEqual([plan.factoryBacklog[0].id, plan.factoryBacklog[0].num, plan.factoryBacklog[0].reason],
    ['布匹', 3, '排在本轮计划之后（计划尚未发送）']);
  for (let i = 1; i < 6; i++) f.plant.factory.factoryQ.push({ idx: i, productId: '布匹' });
  assert.deepEqual(queuedProducts(f.plan()), []);
  assert.equal(f.plan().factoryBacklog[0].num, 3);
  f.plant.factory.factoryQ.splice(1, 1);
  f.plant.factory.finishedProducts.push({ id: '布匹', num: 1 });
  plan = f.plan();
  assert.deepEqual(queuedProducts(plan), ['布匹']);
  assert.equal(plan.factoryBacklog[0].num, 2);
});
function downstreamFixture() {
  const f = materialFactoryFixture();
  f.recipes.push(
    { itemId: '粗纸', buildType: '材料厂', unlockLevel: 1, costItem: [['碎布', 1]], produceTime: 60 },
    { itemId: '胶水', buildType: '材料厂', unlockLevel: 1, costItem: [['碎布', 1]], produceTime: 120 },
  );
  const clothing = { buildingId: '1服装作坊', type: '服装作坊', level: 1, factory: { factoryQ: [], finishedProducts: [] } };
  f.v.factories.push(clothing);
  f.v.cargoOrder.clear();
  f.v.stock.set('胶水', 0);
  f.v.stock.set('长绳', 4);
  f.v.stock.set('防水漆', 4);
  f.settings.factory.keepStock = 4;
  f.v.autoProduceForever = false;
  const plan = () => f.plan({ extraDemand: f.recipes.map(row => f.demand(row.itemId, 4, 'factory')) });
  return { ...f, clothing, plan };
}
await test('所有空位先补下游缺料，再补粗纸和胶水，旧队列保留且超量只列待排', async () => {
  const f = downstreamFixture();
  for (let idx = 1; idx < 5; idx++) f.plant.factory.factoryQ.push({ idx, productId: '防水漆' });
  const originalQueue = structuredClone(f.plant.factory.factoryQ);
  const plan = f.plan();
  assert.deepEqual(queuedProducts(plan), ['布匹']);
  assert.deepEqual(plan.factoryBacklog.map(row => [row.id, row.num, row.sources, row.dependencyTargets, row.reason]),
    [['布匹', 3, ['下游工厂缺料'], ['服装作坊'], '排在本轮计划之后（计划尚未发送）']]);
  assert.deepEqual(f.plant.factory.factoryQ, originalQueue);

  const player = { worldId: '1001001', playerId: '99800231' };
  const protocol = loadProtocol();
  const writes = [];
  const client = {
    async request(name) {
      if (name === 'AllItemRequest') return { items: [...f.v.stock].map(([itemId, num]) => ({ itemId, num })) };
      assert.equal(name, 'OnWaterRequest');
      return { building: structuredClone(f.v.buildings), workerOrder: [] };
    },
    async sendWatch(name, body, options) {
      assert.equal(name, 'StartFactoryProduceRequest');
      assert.equal(options.beforeSend(), true);
      writes.push(protocol[name].decode(protocol[name].encode(body).finish()).productId);
      f.plant.factory.factoryQ.push({ idx: 5, productId: body.productId });
      f.v.stock.set('碎布', f.v.have('碎布') - 1);
    },
  };
  const ledger = createUsageLedger('factory-dependency', { file: path.join(dir, 'factory-dependency.json') });
  const result = await runWorld(client, protocol, plan, { allowMutate: true, window: 0, player,
    config: f.config, settings: f.settings, materialLedger: ledger });
  assert.equal(result.results[0].status, 'confirmed', result.results[0].error);
  assert.deepEqual(writes, ['布匹']);
  assert.deepEqual(f.plant.factory.factoryQ.slice(0, 5), originalQueue);
  assert.equal(f.plan().factoryBacklog[0].num, 3);

  f.plant.factory.factoryQ = originalQueue.slice(0, 1);
  const withSpace = f.plan();
  assert.deepEqual(queuedProducts(withSpace).slice(0, 5), ['布匹', '布匹', '布匹', '布匹', '粗纸']);
  f.plant.factory.finishedProducts.push({ id: '粗纸', num: 4 });
  assert.deepEqual(queuedProducts(f.plan()).slice(0, 5), ['布匹', '布匹', '布匹', '布匹', '胶水']);
});
await test('下游缺口按库存、在产和待收抵扣，订单占用与同一订单配方不重算', () => {
  const f = downstreamFixture();
  f.v.stock.set('布匹', 1);
  f.plant.factory.finishedProducts.push({ id: '布匹', num: 1 });
  f.plant.factory.factoryQ.push({ idx: 1, productId: '布匹' });
  f.plant.factory.factoryQ.push(...[2, 3, 4, 5].map(idx => ({ idx, productId: '防水漆' })));
  const backlog = () => f.plan().factoryBacklog.find(row => row.id === '布匹');
  assert.equal(backlog().num, 1);
  f.v.cargoOrder.set('布匹', 1);
  assert.equal(backlog().num, 2);
  f.v.cargoOrder.clear();
  f.v.cargoOrder.set('成衣', 4);
  assert.equal(backlog().num, 1);
  f.clothing.factory.factoryQ = Array.from({ length: 6 }, (_, idx) => ({ idx, productId: '成衣' }));
  assert.equal(backlog(), undefined);
  f.v.cargoOrder.clear();
  f.clothing.factory.factoryQ = [];
  f.settings.factory.disabledTypes = ['服装作坊'];
  assert.equal(backlog(), undefined);
  f.settings.factory.disabledTypes = [];
  delete f.clothing.factory.finishedProducts;
  assert.equal(backlog(), undefined);
});
await test('上下游都满时保留明确缺口，上游有空位先补料，到货后消除缺口', () => {
  const f = downstreamFixture();
  f.v.cargoOrder.set('成衣', 3);
  f.plant.factory.factoryQ = Array.from({ length: f.v.factorySlots }, (_, idx) => ({ idx, productId: '防水漆' }));
  f.clothing.factory.factoryQ = Array.from({ length: f.v.factorySlots }, (_, idx) => ({ idx, productId: '旧成品' }));
  const shortage = plan => plan.factoryShortages.find(row => row.id === '布匹');
  let plan = f.plan();
  assert.deepEqual(queuedProducts(plan), []);
  assert.deepEqual(shortage(plan), { id: '布匹', name: '布匹', missing: 3, planned: 0,
    targets: ['服装作坊 · 成衣（队列已满）'], reason: '等待材料厂队列空位' });

  f.plant.factory.factoryQ.pop();
  f.plant.factory.factoryQ[0].productId = '布匹';
  f.plant.factory.finishedProducts.push({ id: '布匹', num: 1 });
  plan = f.plan();
  assert.deepEqual(queuedProducts(plan), ['布匹']);
  assert.equal(shortage(plan).missing, 3);
  assert.equal(shortage(plan).planned, 1, '待收与在产抵扣后只拟排剩余 1 件');
  assert.match(shortage(plan).reason, /待领取 1.*在产 1/);
  assert.equal(f.clothing.factory.factoryQ.length, 6);

  f.v.stock.set('布匹', 3);
  assert.equal(shortage(f.plan()), undefined);
  f.v.stock.delete('布匹');
  f.v.cargoOrder.clear();
  assert.equal(shortage(f.plan()), undefined, '订单消失后满队列不保留推测缺口');
});
await test('满队列时记录已启用原生目标的下一件，列出配方缺料和上游短缺', () => {
  const f = downstreamFixture();
  f.v.autoProduceForever = true;
  f.clothing.factory.autoProductId = '成衣';
  f.clothing.factory.factoryQ = Array.from({ length: f.v.factorySlots }, (_, idx) => ({ idx, productId: '旧成品' }));
  f.v.stock.delete('碎布');
  const shortage = f.plan().factoryShortages.find(row => row.id === '布匹');
  assert.equal(shortage.missing, 1);
  assert.equal(shortage.planned, 0);
  assert.equal(shortage.reason, '等待原料（碎布缺 1）');
  const unsynced = planWorld(f.v, { config: f.config, settings: f.settings,
    enabled: key => key === 'startProduce', factoryDemandKnown: false });
  assert.equal(unsynced.factoryShortages.length, 0, '来源未同步时不推算下一件');
  f.settings.factory.disabledTypes = ['服装作坊'];
  assert.equal(f.plan().factoryShortages.length, 0, '停用的下游不触发预补');
});
await test('多级缺料只算一次，工厂空位补可排的原料且保留上游待排', () => {
  const f = downstreamFixture();
  f.recipes.find(row => row.itemId === '布匹').costItem = [['纱线', 1]];
  f.recipes.push({ itemId: '纱线', buildType: '纺纱厂', unlockLevel: 1, costItem: [['碎布', 1]], produceTime: 60 });
  const spinner = { buildingId: '1纺纱厂', type: '纺纱厂', level: 1, factory: { factoryQ: [], finishedProducts: [] } };
  f.v.factories.push(spinner);
  f.settings.factory.keepStock = 2;
  f.v.factorySlots = 2;
  const plan = f.plan();
  assert.equal(plan.actions.find(step => step.body.buildingId === spinner.buildingId).body.productId, '纱线');
  assert.equal(plan.actions.filter(step => step.body.buildingId === spinner.buildingId).length, 2);
  assert.equal(plan.factoryBacklog.some(row => row.id === '纱线'), false);
  assert.equal(plan.factoryBacklog.find(row => row.id === '布匹').num, 2);
});
await test('靠前的常规备货不会抢占补下游缺料所需的库存', () => {
  const f = downstreamFixture();
  const building = { buildingId: '1玩具厂', type: '玩具厂', level: 1, factory: { factoryQ: [], finishedProducts: [] } };
  f.v.factories.unshift(building);
  f.recipes.push({ itemId: '布娃娃', buildType: '玩具厂', unlockLevel: 1, costItem: [['碎布', 1]], produceTime: 60 });
  f.v.stock.set('碎布', 1);
  f.v.factorySlots = 2;
  const plan = f.plan();
  assert.deepEqual(queuedProducts(plan), ['布匹']);
  assert.equal(plan.factoryBacklog.find(row => row.id === '布匹').num, 1);
});
await test('订单和备货目标不重复计算，原生回落取客户端配方首项', () => {
  const f = materialFactoryFixture();
  f.settings.factory.keepStock = 50;
  f.v.stock.set('防水漆', 4);
  f.v.cargoOrder.set('防水漆', 5);
  f.v.stock.set('长绳', 50);
  const stock = [f.demand('防水漆', 50, 'factory'), f.demand('布匹', 50, 'factory')];
  const plan = f.plan({ extraDemand: stock });
  assert.deepEqual(nativeProducts(plan), ['布匹']);
  assert.match(plan.actions.find(step => step.request === 'SetFactoryAutoProduceRequest').label, /需求已满足/);
  assert.deepEqual(queuedProducts(plan), []);
  assert.deepEqual(plan.factoryBacklog, []);
  assert.equal(plan.demands.find(item => item.id === '防水漆').required, 50);
  f.v.cargoOrder.set('防水漆', 6);
  assert.deepEqual(nativeProducts(f.plan({ extraDemand: stock })), [], '本轮计划补最后一件，不能在入队确认前回落');
  f.plant.factory.finishedProducts.push({ id: '防水漆', num: 1 });
  assert.deepEqual(nativeProducts(f.plan({ extraDemand: stock })), ['布匹']);
  assert.deepEqual(nativeProducts(f.plan({ extraDemand: stock, factoryDemandKnown: false })), []);
  f.v.orderCheckError = '未能确认货单';
  assert.deepEqual(nativeProducts(f.plan({ extraDemand: stock })), []);
});
await test('同款有订单又低于备货水位，普通入队先抵实际需求', () => {
  const f = materialFactoryFixture();
  f.settings.factory.keepStock = 50;
  f.v.factorySlots = 2;
  f.v.cargoOrder.set('布匹', 1);
  const plan = f.plan({ extraDemand: [f.demand('布匹', 50, 'factory')] });
  assert.deepEqual(queuedProducts(plan), ['布匹']);
  assert.deepEqual(nativeProducts(plan), []);
  assert.deepEqual(plan.factoryBacklog, []);
  assert.equal(plan.demands.find(item => item.id === '布匹').productionBySource.cargo, 0);
});
await test('只开原生协同也能回落，试用过期、原生目标未启用和施工均不切换', () => {
  const f = materialFactoryFixture();
  f.settings.factory.produce = false;
  let plan = f.plan();
  assert.deepEqual(queuedProducts(plan), []);
  assert.deepEqual(nativeProducts(plan), ['布匹']);
  f.settings.factory.demandFirst = false;
  assert.deepEqual(nativeProducts(f.plan()), ['布匹'], '原生协同不依赖普通排产的按需开关');
  f.v.autoProduceForever = false;
  f.v.autoProduceEndTime = 99;
  assert.deepEqual(nativeProducts(f.plan()), []);
  f.v.autoProduceEndTime = 101;
  assert.deepEqual(nativeProducts(f.plan()), ['布匹']);
  f.plant.factory.autoProductId = '';
  assert.deepEqual(nativeProducts(f.plan()), []);
  f.plant.factory.autoProductId = '防水漆';
  f.plant.buildFinishTime = 120;
  assert.deepEqual(nativeProducts(f.plan()), []);
  f.plant.buildFinishTime = 0;
  delete f.plant.factory.factoryQ;
  assert.deepEqual(nativeProducts(f.plan()), []);
});
await test('原生目标必须回读确认；未知不重复；发送前关闭协同会取消',async()=>{
 let writes=0,target='小麦种子';const client={request:async()=>({autoProduceForever:true,building:[{buildingId:'1种子厂',factory:{autoProductId:target}}]}),sendWatch:async()=>{writes++;}};
 const args={allowMutate:true,window:0,settings:s,getSettings:()=>s,config:cfg};
 let result=await runWorld(client,{SetFactoryAutoProduceRequest:true},{actions:[nativeStep]},args);assert.equal(result.results[0].status,'unknown');assert.equal(writes,1);
 await runWorld(client,{SetFactoryAutoProduceRequest:true},{actions:[nativeStep]},args);assert.equal(writes,1);
 const other={...client,sendWatch:async()=>{throw Error('不应发送');}};
 await runWorld(other,{SetFactoryAutoProduceRequest:true},{actions:[nativeStep]},{...args,beforeStep:()=>{s.factory.cooperateNative=false;}});s.factory.cooperateNative=true;
 const confirmed={...client,sendWatch:async()=>{target='番茄种子';}};result=await runWorld(confirmed,{SetFactoryAutoProduceRequest:true},{actions:[nativeStep]},args);assert.equal(result.results[0].status,'confirmed');
});
await test('城战时段与高优先级手动首杀预留，过期或释放后可共享',()=>{
 const client={},settings=defaultSettings();reserveDispatch(client,'pirateHunt',['1远征船']);assert.match(dispatchReservationReason(client,settings,'radar','1远征船'),/首杀/);
 settings.fleetDispatch.priority=['radar','pirateHunt','treasure','cityWar'];assert.equal(dispatchReservationReason(client,settings,'radar','1远征船'),'');
 settings.cityWar.enabled=true;settings.cityWar.fleetIds=['1远征船'];reserveDispatch(client,'cityWar',['1远征船']);assert.match(dispatchReservationReason(client,settings,'radar','1远征船'),/城战/);
 reserveDispatch(client,'cityWar',[]);reserveDispatch(client,'pirateHunt',['1远征船'],0);assert.equal(dispatchReservationReason(client,settings,'radar','1远征船'),'');
});
await test('情报0预算仍受实际库存、保留量和统一舰队预留限制，预览不写入',async()=>{
 const f=pirateAdvanceFixture();f.player.guildId='1001007';f.config.tables.ModuleOpenCfg.data.push({moduleId:'联盟情报',playerLevel:18});f.config.tables.WorldParamCfg.data.push({paramName:'情报事件消耗汽油',paramValue:500});
 const settings=f.settings;settings.radar={...settings.radar,enabled:true,fleetIds:['1远征船','2远征船'],dailyPetrolLimit:0,petrolReserve:0,types:['pirate']};
 const fleets=[f.fleet,{...f.fleet,buildingId:'2远征船'}],events=[1,2].map(i=>({uid:String(9000+i),eventId:10001,gridIdx:100+i,state:1,createTime:10,pirate:{type:1,level:1}}));const original=f.client.request;
 f.client.request=async(n,b,r)=>n==='RadarInfoRequest'?{radarInfo:{events}}:n==='MyFleetsRequest'?{fleets}:n==='OnWaterRequest'?{building:fleets.map(v=>({...f.building,buildingId:v.buildingId}))}:n==='AllItemRequest'?{items:[{itemId:'汽油',num:800}]}:original(n,b,r);
 const ledger=createUsageLedger('test',{file:path.join(dir,'radar.json')});const snapshot=await readAllianceRadar(f.client,f.config,f.player);let plan=planRadarPreview(snapshot,settings,ledger,f.client);assert.equal(plan.actions.filter(a=>a.kind==='radarSend').length,1);assert.equal(f.client.writes.length,0);
 let writes=0;f.client.sendWatch=async(n,b)=>{writes++;const e=events.find(e=>e.uid===String(b.uid)),fleet=fleets.find(f=>f.buildingId===b.fleetBuildingIds[0]);e.state=2;fleet.state=2;fleet.targetGridIdx=e.gridIdx;};
 await runAllianceRadar(f.client,f.config,f.player,{getSettings:()=>settings,ledger,enabled:()=>true,canUseFleet:id=>id==='2远征船',report:()=>{}});assert.equal(writes,1);assert.equal(fleets[0].state,1);assert.equal(ledger.snapshot().counters.radarPetrol,500);
});
await test('单次手动首杀也保留汽油与舰队锁，未知结果阻止重复派遣',async()=>{
 const f=pirateAdvanceFixture(),ledger=createUsageLedger('single',{file:path.join(dir,'single.json')});const snap=await inspectHunt(f.client,f.config,f.player);let sent=0;f.client.sendWatch=async()=>{sent++;throw Error('发送结果未知');};
 f.settings.pirateHunt.resultWaitMinutes=7;
 const args={targetKey:snap.view.targets[0].targetKey,fleetKey:snap.view.fleets[0].key,enabled:()=>true,getSettings:()=>f.settings,ledger};
 const result=await runSinglePirateHunt(f.client,f.config,f.player,args);assert.equal(result.status,'unknown');assert.equal(ledger.snapshot().counters.piratePetrol,300);assert.equal(ledger.snapshot().uncertain,1);
 assert.equal(Object.values(ledger.keyRecords())[0].details.resultWaitMinutes,7);
 await assert.rejects(()=>runSinglePirateHunt(f.client,f.config,f.player,args));assert.equal(sent,1);
});
await test('单次首杀预览城战预留，价格变化拦截；确认后只派一队一次', async () => {
 const f = pirateAdvanceFixture(), ledger = createUsageLedger('single-quote', { file: path.join(dir,'single-quote.json') });
 const held = await readSinglePirateHunt(f.client, f.config, f.player, f.settings, ledger, { reservedFleetIds: ['1远征船'] });
 assert.match(held.fleets[0].reason, /城战/);
 const view = await readSinglePirateHunt(f.client, f.config, f.player, f.settings, ledger);
 const args = { targetKey: view.targets[0].targetKey, fleetKey: view.fleets[0].key,
   enabled: () => true, getSettings: () => f.settings, ledger };
 await assert.rejects(runSinglePirateHunt(f.client, f.config, f.player, { ...args, maxCost: 299 }), /油费已变更/);
 assert.equal(f.client.writes.length, 0);
 const result = await runSinglePirateHunt(f.client, f.config, f.player, { ...args, maxCost: view.fuelPerFleet });
 assert.equal(result.status, 'won');
 assert.equal(f.client.writes.length, 1);
 assert.equal(ledger.snapshot().counters.piratePetrol, 300);
});
await test('地图只发送读取请求，缺失图层标未同步，不伪造坐标和库存',async()=>{
 const calls=[],client={request:async(name)=>{calls.push(name);if(name==='WorldInfoRequest')return{cities:[{id:1,guildIdx:7,attackFleetNum:0,defenceFleetNum:0}]};if(name==='MyFleetsRequest')return{fleets:[{buildingId:'1远征船',state:1,curGridIdx:0,cityId:1,durability:100,maxDura:100}]};if(name==='AllItemRequest')throw Error('读取失败');if(name==='AllPirateRequest')return{pirates:[{uid:2,level:1,gridIdx:0},{uid:3,level:2,gridIdx:15}]};if(name==='MyResFieldsRequest')return{info:{fields:[]}};throw Error('未同步');}};
 const map={width:10,height:10,cityInfo:{1:{gridIdx:11}},fieldAt:()=>null};const ledger=createUsageLedger('map',{file:path.join(dir,'map.json')});
 const data=await readWorldOverview(client,{tables:{'1_CityCfg':{data:[{id:1,name:'测试城',guildIndex:7}]}}},{scenarioId:1,guildId:'1001007'},defaultSettings(),ledger,{mapLoader:async()=>map});
 assert.equal(data.layers.treasure,'未同步');assert.equal(data.resources[0].value,null);assert.equal(data.points.filter(p=>p.layer==='pirates').length,1);assert.equal(data.fleets[0].state,'主城空闲');assert.ok(calls.every(n=>/^(WorldInfo|MyFleets|AllItem|MyResFields|TreasureLootList|AllPirate|RadarInfo|WorldBossInfo|AllGuildAbstraction|WarDeclaration)Request$/.test(n)));
});
await test('随机事件断线重连清除旧状态，未同步与空列表可区分',()=>{
 const client=new EventEmitter(),state=watchBasePushes(client);assert.equal(state.choiceObserved,false);client.emit('message',{name:'SCChoiceEventUpdate',body:{events:[]}});assert.equal(state.choiceObserved,true);client.emit('close');assert.equal(state.choiceObserved,false);assert.equal(state.choices.size,0);
});
await test('生成页面脚本语法有效，独立预览与地图入口完整',()=>{
 for(const match of PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g))new vm.Script(match[1]);
 assert.ok(PAGE.includes('value="radar"'));assert.ok(PAGE.includes('value="pirateHunt"'));assert.ok(PAGE.includes('world-map-refresh'));assert.ok(PAGE.includes('idle-filter'));
});
await test('轮间刷新合并通知并补读晚到变化，旧账号的通知不影响当前展开的工厂', async()=>{
  const begin=PAGE.indexOf('const worldReads = new Map();');
  const end=PAGE.indexOf("$('resident-orders-refresh').onclick",begin);
  assert(begin>=0 && end>begin);
  const timers=[], reads=[], rendered=[];
  const nodes=new Map();
  const $=id=>{
    if(!nodes.has(id)) nodes.set(id,{classList:{contains:()=>id!=='tab-manual'}});
    return nodes.get(id);
  };
  const context=vm.runInNewContext(`let current='甲', displayedWorldAccountAtStart=current;
    const snapshot={}, disconnected=new Set(), openFactoryRows=new Set(['1家具厂']), openResourceFieldGroups=new Set();
    const runningFieldUpgrades=new Set(), productionBatchEnds=new Map();
    let resourceFieldUpgradeRead, resourceFieldUpgradePlan;
    function clear(){} function resetInventory(){}
    ${PAGE.slice(begin,end)}
    displayedWorldAccount=displayedWorldAccountAtStart;
    ({ notify:queueManualWorldRefresh, pending:()=>worldReads.get('base')?.job, open:()=>openFactoryRows.has('1家具厂'),
      switchAccount:()=>{current='乙';} });`,
  {$,setTimeout:fn=>timers.push(fn),call:url=>new Promise(resolve=>reads.push({url,resolve})),renderWorld:data=>rendered.push(data)});
  context.notify();context.notify();
  assert.equal(timers.length,1);
  timers.shift()();
  assert.equal(reads.length,1);
  context.notify();context.notify();
  assert.equal(timers.length,0);
  const first=context.pending();reads[0].resolve({queue:1});await first;
  assert.equal(timers.length,1);
  timers.shift()();
  const second=context.pending();reads[1].resolve({queue:2});await second;
  assert.deepEqual(rendered,[{queue:1},{queue:2}]);
  assert(context.open());
  context.notify();context.switchAccount();timers.shift()();
  assert.equal(reads.length,2);
});
console.log('整轮优化专项 '+passed+'/'+passed+' 通过');
