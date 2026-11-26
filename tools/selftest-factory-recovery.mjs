import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUsageLedger, defaultSettings } from '../src/automation-settings.mjs';
import { archivedFactorySpeedUpBlockReason, factorySpeedUpBlockReason, pendingBaseMaterialSpends } from '../src/automation-policy.mjs';
import { recoverFactoryProduction, factoryPendingReason } from '../src/factory-recovery.mjs';
import { runWorld } from '../src/world.mjs';
import { readManualFactoryProducts, saveManualFactoryBatch, serviceManualFactoryBatches } from '../src/manual-factory-production.mjs';
import { scheduleRankedProduction } from '../src/production-restock.mjs';
import { loadProtocol } from '../src/proto.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-recovery-'));
let seq = 0;
const player = { worldId: '1', playerId: '2' };
const step = { kind: 'startProduce', request: 'StartFactoryProduceRequest', label: '酒精排产',
  body: { buildingId: '厨房', productId: '酒精' }, costs: [{ id: '木材', num: 20 }], verify: { capacity: 6 } };
function fixture({ age = 180000, counters = {}, request = 'StartFactoryProduceRequest', finishOffset = -60, queued = false } = {}) {
  const file = path.join(dir, ++seq + '.json');
  let now = Date.now() - age;
  const ledger = createUsageLedger('test', { file, now: () => now });
  const speed = request === 'SpeedUpFactoryProduceRequest';
  const finishTime = speed ? Math.floor((now + age) / 1000) + finishOffset : 0;
  const old = { idx:1, productId:'淡水', finishTime };
  const next = { idx:2, productId:'淡水', finishTime:0 };
  ledger.reserve(counters, {}, {}, { uniqueKey: 'old', details: { kind: 'baseSpend', ...player,
    materials: [speed ? '加速器' : '木材'], targets: ['building:海水厂'], evidence: { request, probe: 'OnWater',
      body: speed ? { buildingId:'海水厂', index:1, speedUp:{ type:2, useNum:1 } } : { buildingId:'海水厂', productId:'淡水' },
      verify: speed ? { productId:'淡水', finishTime, finishedBefore:0 } : { capacity:6, nativeSameProduct:true, finishedBefore:0 },
      before: queued ? [old,next] : [old] } } });
  now += age;
  const water = { autoProduceForever: true, building: [
    { buildingId: '海水厂', level: 1, factory: { factoryQ: [], finishedProducts: [], autoProductId: '淡水' } },
    { buildingId: '厨房', level: 1, factory: { factoryQ: [], finishedProducts: [], autoProductId: '面包' } },
  ] };
  const state = { active: true, fail: false, change: false, reads: 0, writes: 0 };
  const client = { connected: true, async request(name) {
    if (name === 'OnWaterRequest') return structuredClone(water);
    if (name === 'AllItemRequest') {
      if (state.fail) return {};
      return { items: [{ itemId: speed ? '加速器' : '木材', num: 100 + (state.change ? state.reads++ : 0) }] };
    }
    throw Error('意外请求：' + name);
  }, async sendWatch(name, body, options) {
    assert.ok(options.beforeSend()); state.writes++;
    water.building[1].factory.factoryQ.push({ idx: state.writes, productId: body.productId });
    return {};
  } };
  return { ledger, file, water, old, next, state, client, now: () => now, enabled: () => state.active };
}
let passed = 0;
async function test(name, work) { await work(); console.log('通过：' + name); passed++; }

function batchFixture() {
  const player = { worldId:'1',playerId:'2',level:1 }, file = path.join(dir,++seq + '.json'), buildingId = '1作坊';
  const ledger = () => createUsageLedger('batch',{file});
  const settings = defaultSettings();
  settings.factory.demandPriority=['factory'];
  Object.assign(settings.museum,{enabled:false,collectRevenue:false,upgrade:false});
  settings.gold.enabled=false;
  const recipes = ['原任务甲','原任务乙','新产物'].map(itemId => ({ itemId,buildType:'作坊',unlockLevel:1,produceTime:100,costItem:[['材料',1]] }));
  const config = { tables:{
    BuildingCfg:{data:[{buildingType:'作坊'}]}, BuildingProduceCfg:{data:recipes},
    BuildingProduceParamCfg:{data:[{paramName:'制造位上限',paramValue:4},{paramName:'产品存量初始上限',paramValue:8}]},
  }};
  const finish = Math.floor(Date.now()/1000)+3600;
  const factory = { factoryQ:[{idx:1,productId:'原任务甲',finishTime:finish},{idx:2,productId:'原任务甲'},{idx:3,productId:'原任务乙'}],finishedProducts:[] };
  const water = {building:[{buildingId,level:1,factory}],workerOrder:[]};
  const bag = { 材料:15,新产物:0 };
  const protocol = { OnWaterRequest:true,OnWaterResponse:true,AllItemRequest:true,AllItemResponse:true,
    WeekInfoRequest:true,WeekOrderInfoRequest:true,StartFactoryProduceRequest:true,CancelFactoryProduceRequest:true };
  let index=3, disconnectOn, applyOnLoss=true;
  const writes = [];
  const client = {
    connected:true, connectionEpoch:1,
    async request(name) {
      if (name==='OnWaterRequest') return structuredClone(water);
      if (name==='WeekInfoRequest') return {activityTime:[]};
      if (name==='AllItemRequest') return {items:Object.entries(bag).map(([itemId,num])=>({itemId,num}))};
      throw Error('意外请求：' + name);
    },
    async sendWatch(name,body,{beforeSend}) {
      assert(beforeSend());
      const lost = name===disconnectOn;
      if (name==='CancelFactoryProduceRequest') {
        writes.push(['撤', body.index]);
        if (!lost || applyOnLoss) {
          factory.factoryQ = factory.factoryQ.filter(row=>row.idx!==body.index);
          bag.材料++;
        }
      } else if (name==='StartFactoryProduceRequest') {
        writes.push(['排',body.productId]);
        if (!lost || applyOnLoss) {
          factory.factoryQ.push({idx:++index,productId:body.productId});
          bag.材料--;
        }
      } else throw Error('意外写请求：'+name);
      if (lost) { disconnectOn=null; client.connected=false; throw Error('模拟断线，无响应'); }
    },
  };
  const active = () => client.connected;
  const view = async beforeIndex => ({ ...await readManualFactoryProducts(client,protocol,config,player,settings,ledger(),buildingId,active,{batch:true,beforeIndex}),
    beforeIndex });
  const save = (quote,quantity) => saveManualFactoryBatch(client,protocol,config,player,settings,ledger(),quote,'新产物',quantity,active);
  const service = () => serviceManualFactoryBatches(client,protocol,config,player,()=>settings,ledger(),{enabled:active});
  return { ledger,client,factory,bag,writes,view,save,service,player,
    disconnect(request,applied = true) { disconnectOn=request; applyOnLoss=applied; },
    reconnect() { client.connectionEpoch++; client.connected=true; } };
}

try {
  await test('旧原生同品记录可归档，保留未知事实，重启不再阻塞', async () => {
    const f = fixture();
    assert.match(factoryPendingReason(step, f.ledger, player), /淡水/);
    assert.equal((await recoverFactoryProduction(f.client, player, f.ledger, f)).length, 1);
    const r = f.ledger.keyRecords().old;
    assert.equal(r.confirmed, false); assert.equal(r.details.kind, 'factoryRebased');
    assert.equal(f.ledger.snapshot().uncertain, 0);
    assert.equal(pendingBaseMaterialSpends(createUsageLedger('test', { file: f.file }), player).length, 0);
    assert.equal(factoryPendingReason(step, f.ledger, player), '');
    assert.equal(f.state.writes, 0);
  });
  await test('未过保护期、回读缺失、库存变化、暂停、换角色均不得解除', async () => {
    for (const mode of ['young', 'missing', 'changing', 'paused', 'actor', 'queue']) {
      const f = fixture({ age: mode === 'young' ? 1000 : 180000 });
      f.state.fail = mode === 'missing'; f.state.change = mode === 'changing'; f.state.active = mode !== 'paused';
      if (mode === 'queue') delete f.water.building[0].factory.factoryQ;
      assert.equal((await recoverFactoryProduction(f.client, mode === 'actor' ? { ...player, playerId: '3' } : player, f.ledger, f)).length, 0);
      assert.equal(f.ledger.keyRecords().old.details.kind, 'baseSpend');
    }
  });
  await test('其他消费和带额度的记录保持原样', async () => {
    for (const options of [{ request: 'UpgradeBuildingRequest' }, { counters: { diamonds: 1 } }]) {
      const f = fixture(options), before = JSON.stringify(f.ledger.keyRecords());
      assert.equal((await recoverFactoryProduction(f.client, player, f.ledger, f)).length, 0);
      assert.equal(JSON.stringify(f.ledger.keyRecords()), before);
    }
  });
  await test('加速旧任务离队后按两次实况归档，保留原加速证据，自动轮无需先有拟排动作', async () => {
    const f = fixture({ request:'SpeedUpFactoryProduceRequest' });
    f.water.building[0].factory.factoryQ.push({idx:2,productId:'淡水',finishTime:Math.floor(f.now()/1000)+1800});
    const settings = defaultSettings();
    await runWorld(f.client, loadProtocol(), {actions:[]}, {allowMutate:true, player, settings, materialLedger:f.ledger});
    const record = f.ledger.keyRecords().old;
    assert.equal(record.details.kind,'factoryRebased');
    assert.equal(record.confirmed,false);
    assert.equal(record.details.evidence.before[0].idx,1);
    assert.equal(record.details.snapshot.stock['加速器'],100);
    assert.equal(record.details.snapshot.queue[0].idx,2);
    assert.equal(f.ledger.snapshot().uncertain,0);
    assert.equal(f.state.writes,0);
  });
  await test('自然完工前两次确认原格离队且后续格已开工，旧加速归档并解除占用', async () => {
    const f = fixture({ request:'SpeedUpFactoryProduceRequest', finishOffset:3600, queued:true });
    f.water.building[0].factory.factoryQ.push({ ...f.next, finishTime:f.old.finishTime+60 });
    const attempt={request:'SpeedUpFactoryProduceRequest',body:{buildingId:'海水厂',index:1},
      verify:{productId:'淡水',finishTime:f.old.finishTime},costs:[{id:'加速器',num:1}]};
    assert.match(factorySpeedUpBlockReason(attempt,pendingBaseMaterialSpends(f.ledger,player)),/工厂加速待确认.*海水厂.*淡水.*1 个加速器/);
    assert.equal((await recoverFactoryProduction(f.client,player,f.ledger,f)).length,1);
    const record=f.ledger.keyRecords().old;
    assert.equal(record.details.kind,'factoryRebased');
    assert.equal(record.confirmed,false);
    assert.equal(f.ledger.snapshot().uncertain,0);
    assert.equal(f.state.writes,0);
    assert.match(archivedFactorySpeedUpBlockReason(attempt,f.ledger.keyRecords(),player),/保留防重/);
    assert.equal(archivedFactorySpeedUpBlockReason({...attempt,verify:{...attempt.verify,finishTime:f.old.finishTime+3601}},f.ledger.keyRecords(),player),'');
    assert.equal(factorySpeedUpBlockReason(attempt,pendingBaseMaterialSpends(f.ledger,player)),'');
  });
  await test('未到原截止且接续证据不足、原槽在产、库存变化或有扣费额度均保留', async () => {
    for (const mode of ['future','active','changing','counters']) {
      const f = fixture({ request:'SpeedUpFactoryProduceRequest', finishOffset:mode==='future'?60:-60,
        counters:mode==='counters'?{diamonds:1}:{} });
      if (mode==='active') f.water.building[0].factory.factoryQ.push(f.old);
      f.state.change = mode==='changing';
      assert.deepEqual(await recoverFactoryProduction(f.client,player,f.ledger,f),[]);
      assert.equal(f.ledger.keyRecords().old.details.kind,'baseSpend');
      assert.equal(f.ledger.snapshot().uncertain,1);
    }
  });
  await test('恢复当轮丢弃旧排产，下轮新计划才能实际发送并确认', async () => {
    const f = fixture(), settings = defaultSettings(); settings.loop.world = settings.factory.enabled = settings.factory.produce = true;
    const options = { allowMutate: true, player, settings, materialLedger: f.ledger, materialEnabled: f.enabled };
    const first = await runWorld(f.client, loadProtocol(), { actions: [step] }, options);
    assert.match(first.results[0].error, /丢弃旧排产计划/); assert.equal(f.state.writes, 0);
    const next = await runWorld(f.client, loadProtocol(), { actions: [structuredClone(step)] }, options);
    assert.equal(next.results[0].ok, true); assert.equal(f.state.writes, 1);
    assert.equal(pendingBaseMaterialSpends(f.ledger, player).length, 0);
  });
  await test('同一工厂的单件排产待确认时暂缓领取，其他工厂可以领取', async () => {
    const f = fixture({ age: 1000 }), protocol = loadProtocol(), settings = defaultSettings();
    settings.loop.world = settings.factory.enabled = settings.factory.gain = true;
    const collected = [];
    const client = { ...f.client, async request(name, body, response, timeout, options) {
      if (name === 'OnWaterRequest') throw Error('模拟工厂状态回读失败');
      if (name === 'GainFactoryProduceRequest') {
        assert.equal(options.beforeSend(), true);
        collected.push(body.buildingId);
        return {};
      }
      return f.client.request(name);
    } };
    const collect = buildingId => ({ kind: 'gainFactory', label: '领取工厂成品', request: 'GainFactoryProduceRequest',
      response: 'GainFactoryProduceResponse', body: { buildingId } });
    const options = { settings, player, materialLedger: f.ledger, allowMutate: true };
    const { results } = await runWorld(client, protocol, { actions: [collect('海水厂'), collect('厨房')] }, options);
    assert.match(results[0].error, /排产结果待确认/);
    assert.deepEqual(collected, ['厨房']);
    assert.equal(f.ledger.keyRecords().old.confirmed, false);
    f.ledger.resolveKey('old', true);
    const confirmed = await runWorld(client, protocol, { actions: [collect('海水厂')] }, options);
    assert.equal(confirmed.results[0].ok, true);
    assert.deepEqual(collected, ['厨房', '海水厂']);
  });
  await test('队中插单断线后回读，旧任务按原序补回且重复报价不执行', async () => {
    const f=batchFixture(), quote=await f.view(2);
    await f.save(quote,1);
    await assert.rejects(f.save(quote,1),/手动待排/);
    f.disconnect('CancelFactoryProduceRequest');
    await f.service();
    assert.deepEqual(f.writes,[['撤',3]]);
    f.reconnect();
    await f.service();
    assert.deepEqual(f.writes,[['撤',3],['撤',2],['排','新产物'],['排','原任务甲'],['排','原任务乙']]);
    assert.deepEqual(f.factory.factoryQ.map(row=>row.productId),['原任务甲','新产物','原任务甲','原任务乙']);
    assert.equal(f.ledger().snapshot().factoryBatches,undefined);
    assert.equal(pendingBaseMaterialSpends(f.ledger(),f.player).length,0);
  });
  await test('满仓/满队列分次顺延，重连核对已入队的一件，不重复发包', async () => {
    const f=batchFixture();
    f.bag.新产物=8;
    await f.save(await f.view(null),2);
    await f.service();
    assert.deepEqual(f.writes,[]);
    assert.match(f.ledger().snapshot().factoryBatches[0].note,/满仓/);
    f.bag.新产物=0;
    f.disconnect('StartFactoryProduceRequest');
    await f.service();
    assert.deepEqual(f.writes,[['排','新产物']]);
    f.reconnect();
    await f.service();
    assert.equal(f.ledger().snapshot().factoryBatches[0].remaining,1);
    assert.equal(f.writes.length,1);
    f.factory.factoryQ.shift();
    await f.service();
    assert.deepEqual(f.writes,[['排','新产物'],['排','新产物']]);
    assert.equal(f.ledger().snapshot().factoryBatches,undefined);
  });
  await test('未证实的入队结果仍留在账本，连续复查未重发', async () => {
    const f=batchFixture();
    await f.save(await f.view(null),1);
    f.disconnect('StartFactoryProduceRequest',false);
    await f.service();
    f.reconnect();
    await f.service(); await f.service();
    assert.equal(f.writes.length,1);
    assert.equal(f.ledger().snapshot().uncertain,1);
    assert.equal(f.ledger().snapshot().factoryBatches[0].inFlight,true);
  });
  await test('补库存按优先级真实占用工位，切换顺序会改变低优订单工期', () => {
    const lane='作坊:0', machines=[{id:lane,availableAt:0}];
    const recipes=['水位','订单产物'].map(itemId=>({id:itemId,itemId,outputQuantity:1,machineIds:[lane],
      durationSeconds:100,durationByMachine:{[lane]:100},inputs:[{itemId:'材料',quantity:1}]}));
    const model={complete:true,machines,recipes,incoming:[],inventory:[{itemId:'材料',quantity:3}],stockCaps:{水位:1,订单产物:1},
      orders:[{id:'order',priority:1,requirements:[{itemId:'订单产物',quantity:1}],consumeOnCompletion:true}]};
    const survey={stock:new Map([['材料',3]]),factories:[{buildingId:'作坊'}],factorySlots:1};
    const run = priority => scheduleRankedProduction(survey,model,1,priority,{maxMilliseconds:200});
    assert.equal(run(0).timeline[0].kind,'restock');
    assert.equal(run(0).orderCompletions[0].completedAt,200);
    assert.equal(run(2).orderCompletions[0].completedAt,100);
  });
} finally {
  const target = fs.realpathSync(dir), parent = fs.realpathSync(os.tmpdir());
  if (path.dirname(target) !== parent || !path.basename(target).startsWith('factory-recovery-')) throw Error('测试目录边界不匹配');
  fs.rmSync(target, { recursive: true, force: true });
}
console.log('工厂恢复专项 ' + passed + '/' + passed + ' 通过');
