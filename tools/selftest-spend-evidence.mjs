import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { archivedFarmSpeedUpBlockReason, createActionGuard, pendingBaseMaterialSpends, reconcileTrackedSpends,
  recoverEndedFarmSpeedUps } from '../src/automation-policy.mjs';
import { createUsageLedger, defaultSettings } from '../src/automation-settings.mjs';
import { serviceCargo } from '../src/cargo.mjs';
import { loadProtocol } from '../src/proto.mjs';
import { shouldJournalStep } from '../src/log-categories.mjs';
import { runWorld } from '../src/world.mjs';
import { captureSpendEvidence, confirmsSpend } from '../src/spend-evidence.mjs';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-spend-evidence-'));
const protocol = loadProtocol();
const player = { playerId: '9007199254740993', worldId: '1200010' };
const makeSlot = (id, num = 2) => ({ asset: { id, num } });
let index = 0;
let passed = 0;
const test = async (label, work) => { await work(); passed++; console.log('通过：' + label); };

function fixture() {
  const file = path.join(directory, ++index + '.json');
  const ledger = () => createUsageLedger('fixture', { file });
  const settings = defaultSettings();
  settings.loop.world = settings.cargo.enabled = settings.factory.produce = settings.resident.enabled = true;
  const water = { building: [{ buildingId: '1食品厂', level: 1, factory: { factoryQ: [{ idx: 1, productId: '饼干' }] } }],
    workerOrder: [{ workerId: 11, textId: 100, requirements: [{ id: '饼干', num: 2 }] }], orderOfTheDay: { orderNum: 1 } };
  const ships = [{ orderItem: [makeSlot('木板')] }, { index: 2, orderItem: [makeSlot('铜锭')] }];
  const stock = { 木板: 10, 铜锭: 10, 饼干: 10 };
  const writes = [], logs = [], state = { enabled: true, inventoryAvailable: true };
  const client = {
    connected: true,
    async request(name, body, response, timeout, options) {
      if (name === 'OnWaterRequest') return structuredClone(water);
      if (name === 'CargoShipsRequest') return structuredClone({ ship: ships });
      if (name === 'WeekInfoRequest') return { activityTime: [] };
      if (name === 'AllItemRequest') return state.inventoryAvailable ? { items: Object.entries(stock).map(([itemId, num]) => ({ itemId, num })) } : {};
      if (name === 'AllResourceRequest') return { list: [{ res: 3, amount: 1234 }] };
      if (name === 'FillCargoShipRequest' || name === 'FinishWorkerOrderRequest') {
        if (!options.beforeSend()) throw Object.assign(Error('未发送'), { notSent: true });
        protocol[name].decode(protocol[name].encode(body).finish());
        writes.push({ name, body });
        return state.onWrite?.(name, body) ?? {};
      }
      throw Error('未声明的离线读取 ' + name);
    },
    async sendWatch(name, body, options) {
      if (!options.beforeSend()) throw Object.assign(Error('未发送'), { notSent: true });
      protocol[name].decode(protocol[name].encode(body).finish());
      writes.push({ name, body });
      return state.onWrite?.(name, body) ?? {};
    },
  };
  const enabled = () => state.enabled;
  const cargo = () => serviceCargo(client, { materialName: id => id }, {
    player, ledger: ledger(), getSettings: () => settings, enabled,
    log: (label, details) => logs.push({ label, ...details }),
  });
  return { client, player, ledger, settings, water, ships, stock, writes, logs, state, cargo, enabled };
}

const factoryStep = {
  kind: 'startProduce', request: 'StartFactoryProduceRequest', body: { buildingId: '1食品厂', productId: '饼干' },
  costs: [{ id: '木板', num: 1 }], label: '生产饼干',
};
const runFactory = (f, actions = [factoryStep]) => runWorld(f.client, protocol, { actions }, {
  allowMutate: true, player, settings: f.settings, materialLedger: f.ledger(), materialEnabled: f.enabled,
}).then(result => result.results);
const pending = f => pendingBaseMaterialSpends(f.ledger(), player);

function endedFarmFixture({ diamonds = false, originalRipeAhead = false } = {}) {
  const f = fixture(), now = Math.floor(Date.now() / 1000);
  const before = { productId:'胡萝卜', plantTime:now - 3600, ripeTime:now + (originalRipeAhead ? 800 : -800) };
  const building = { buildingId:'5农田', level:1 };
  const step = { kind:'farm', request:'FarmSpeedUpRequest',
    body:{ buildingId:building.buildingId, param:{ type:diamonds ? 1 : 2, useNum:diamonds ? 0 : 47 } },
    costs:[{ id:diamonds ? 'RUBY' : '加速器', num:47 }] };
  const key = 'base-spend:old-farm';
  const ticket = f.ledger().reserve(diamonds ? { diamonds:47 } : {}, {}, {}, { uniqueKey:key,
    details:{ kind:'baseSpend', worldId:player.worldId, playerId:player.playerId,
      materials:step.costs.map(cost => cost.id), targets:['building:' + building.buildingId],
      evidence:{ request:step.request, body:step.body, probe:'OnWater', verify:{}, before,
        day:Math.floor((Date.now() + 8 * 3600000) / 86400000) } } });
  f.client.connectionEpoch = 1;
  f.settings.farm.enabled = f.settings.farm.speedUp = true;
  f.stock.加速器 = 8273;
  f.water.building.push(building);
  return { ...f, now, before, building, step, key, ticket, actor:{ ...player } };
}

try {
  await test('旧槽开始生产不能充当新排产，新槽未填 finishTime 仍可确认', async () => {
    const f = fixture();
    const queue = f.water.building[0].factory.factoryQ;
    f.state.onWrite = () => { queue[0].finishTime = 2000; };
    assert.equal((await runFactory(f))[0].status, 'unknown');
    assert.equal(pending(f).length, 1);
    assert.equal((await runFactory(f))[0].skipped, true);
    queue.push({ idx: 2, productId: '饼干' });
    await runFactory(f, []);
    assert.equal(pending(f).length, 0);
    assert.equal(f.writes.length, 1);
  });
  await test('回读前已完工要扣掉旧在产，原生同品不能用待收增量确认', async () => {
    for (const [newFinished, native, expected] of [[1, false, 'unknown'], [2, false, 'confirmed'], [2, true, 'unknown']]) {
      const f = fixture(), factory = f.water.building[0].factory;
      factory.finishedProducts = [{ id: '饼干', num: 3 }];
      if (native) {
        factory.autoProductId = '饼干';
        f.water.autoProduceForever = true;
      }
      f.state.onWrite = () => {
        factory.factoryQ = [];
        factory.finishedProducts[0].num += newFinished;
      };
      assert.equal((await runFactory(f))[0].status, expected);
      assert.equal(pending(f).length, expected === 'confirmed' ? 0 : 1);
    }
  });
  await test('秒级补满按本厂净增核对，原生换产收益计入，旧队列完工不重复记账', async () => {
    for (const [increment, expected] of [[1,'unknown'],[2,'confirmed']]) {
      const f = fixture(), factory = f.water.building[0].factory;
      f.water.autoProduceForever = true;
      factory.autoProductId = '饼干';
      factory.finishedProducts = [{id:'饼干',num:3}];
      f.state.onWrite = () => { factory.factoryQ = []; factory.finishedProducts[0].num += increment; };
      const result = await runFactory(f,[{...factoryStep,verify:{fastStock:true}}]);
      assert.equal(result[0].status,expected);
      assert.equal(pending(f).length,expected==='confirmed'?0:1);
    }
  });

  await test('占用材料的记录跨连接保存，同船无关新货格和另一艘船都能装货', async () => {
    const f = fixture();
    f.state.onWrite = (name, body) => {
      if (body.shipIndex === 0) throw Error('本船回包丢失');
      for (const slot of body.cargoIndex) f.ships[1].orderItem[slot - 1].filled = true;
    };
    await f.cargo();
    assert.deepEqual(f.writes.map(row => row.body), [{ shipIndex: 0, cargoIndex: [1] }, { shipIndex: 2, cargoIndex: [1] }]);
    assert.equal(pending(f).length, 1);
    f.ships[0].orderItem.push(makeSlot('铜锭'));
    f.state.onWrite = (name, body) => {
      for (const slot of body.cargoIndex) f.ships[0].orderItem[slot - 1].filled = true;
    };
    await f.cargo();
    assert.deepEqual(f.writes.at(-1).body, { shipIndex: 0, cargoIndex: [2] });
    assert(f.logs.some(row => row.label.includes('0 号船暂缓装货') && row.reason.includes('木板') && shouldJournalStep(row)));
    assert(f.logs.some(row => row.label.includes('0 号船交货') && row.label.includes('铜锭') && row.status === 'confirmed'));
    assert.equal(f.ledger().confirmedCounters().cargoLoads, 2);
    assert.equal(pending(f).length, 1);
  });

  await test('货船状态变化或其他货格装好均不证明本批，必须同货格同材料及库存回读', async () => {
    const f = fixture();
    f.ships.splice(1);
    f.state.onWrite = () => { f.ships[0].status = 1; };
    await f.cargo();
    assert.equal(f.logs.at(-1).status, 'unknown');
    f.ships[0].orderItem[0] = { ...makeSlot('铜锭'), filled: true };
    await reconcileTrackedSpends(f.client, player, f.ledger());
    assert.equal(pending(f).length, 1);
    f.ships[0].orderItem[0] = { ...makeSlot('木板'), filled: true };
    f.state.inventoryAvailable = false;
    await reconcileTrackedSpends(f.client, player, f.ledger());
    assert.equal(pending(f)[0][1].details.observed, true);
    f.state.inventoryAvailable = true;
    await reconcileTrackedSpends({ ...f.client }, player, f.ledger());
    assert.equal(pending(f).length, 0);
    assert.equal(f.ledger().confirmedCounters().cargoLoads, 1);
  });

  await test('居民订单只认本槽签名变化及同日计数增加，超时后补记一次', async () => {
    const f = fixture();
    const step = { kind: 'finishOrder', request: 'FinishWorkerOrderRequest', body: { index: 0 },
      costs: [{ id: '饼干', num: 2 }], counters: { residentOrders: 1 } };
    const guard = createActionGuard(f.client, () => f.settings, f.ledger(), { player, enabled: f.enabled });
    const ticket = await guard.before(step);
    const outcome = await guard.after(step, ticket, { ok: false }, Error('超时'));
    assert.equal(outcome.status, 'unknown');
    f.water.orderOfTheDay.orderNum++;
    await reconcileTrackedSpends(f.client, player, f.ledger());
    assert.equal(pending(f).length, 1);
    await assert.rejects(guard.before({ ...step, costs: [{ id: '铜锭', num: 2 }] }), /待确认/);
    f.settings.resident.reroll = true;
    await assert.rejects(guard.before({ kind: 'denyOrder', request: 'DenyOrderRequest', body: { index: 0 } }), /待确认/);
    f.water.workerOrder[0].textId++;
    await reconcileTrackedSpends(f.client, { ...player, playerId: '777' }, f.ledger());
    assert.equal(pending(f).length, 1);
    await reconcileTrackedSpends(f.client, player, f.ledger());
    assert.equal(pending(f).length, 0);
    assert.equal(f.ledger().confirmedCounters().residentOrders, 1);
  });

  await test('明确未发送释放费用记录，其他失败继续保留', async () => {
    const f = fixture();
    f.state.onWrite = name => { throw Object.assign(Error('明确拒绝'), { prompt: {}, request: name }); };
    assert.equal((await runFactory(f))[0].error, '明确拒绝');
    assert.equal(pending(f).length, 0);
    const guard = createActionGuard(f.client, () => f.settings, f.ledger(), { player, enabled: f.enabled });
    const ticket = await guard.before(factoryStep);
    f.state.enabled = false;
    assert.equal(ticket.beforeSend(), false);
    await guard.after(factoryStep, ticket, { ok: false }, { notSent: true });
    assert.equal(pending(f).length, 0);
  });

  await test('农田加速保存同批提前和精确扣除，采收后及重连均可核销', async () => {
    for (const mode of ['push', 'restart', 'readback']) {
      const f = fixture(), client = Object.assign(new EventEmitter(), f.client);
      f.settings.farm.enabled = true;
      const plantTime = Math.floor(Date.now() / 1000) - 10, ripeTime = plantTime + 2800;
      const farm = { productId:'胡萝卜', plantTime, ripeTime };
      const building = { buildingId:'5农田', level:1, farm };
      f.water.building.push(building);
      f.stock.加速器 = 8312;
      const step = { kind:'farm', request:'FarmSpeedUpRequest', body:{ buildingId:building.buildingId, param:{ type:2, useNum:47 } },
        costs:[{ id:'加速器', num:47 }] };
      const guard = createActionGuard(client, () => f.settings, f.ledger(), { player });
      const ticket = await guard.before(step);
      assert(ticket.beforeSend());
      client.emit('request-sent', { name:step.request, body:step.body });
      f.stock.加速器 -= 47;
      if (mode === 'readback') farm.ripeTime = plantTime + 1;
      else {
        client.emit('message', { name:'SCUpdateWaterBuilding', body:{ building:[{ ...building, farm:{ ...farm, ripeTime:plantTime + 1 } }] } });
        client.emit('message', { name:'SCUpdateItem', body:{ items:[{ itemId:'加速器', num:f.stock.加速器 }] } });
        assert.equal(pending(f)[0][1].details.farmSpeedDebit.used, 47);
        delete building.farm;
      }
      if (mode === 'restart') {
        client.emit('close');
        await reconcileTrackedSpends(f.client, { ...player, playerId:'777' }, f.ledger(), { request:step.request });
        assert.equal(pending(f).length, 1);
        await reconcileTrackedSpends(f.client, player, f.ledger(), { request:step.request });
      } else {
        assert.equal((await guard.after(step, ticket, { ok:false })).status, 'confirmed');
      }
      assert.equal(client.listenerCount('message'), 0);
      assert.equal(pending(f).length, 0);
      assert.equal(f.writes.length, 0);
    }
  });

  await test('农田加速两个时间同时前移时按完整分钟数和精确扣除当轮确认', async () => {
    for (const mode of ['matched', 'wrongPlantShift', 'wrongRipeShift', 'wrongAmount']) {
      const f = fixture(), client = Object.assign(new EventEmitter(), f.client);
      f.settings.farm.enabled = true;
      const plantTime = Math.floor(Date.now() / 1000) - 60, ripeTime = plantTime + 2870;
      const farm = { productId:'胡萝卜', plantTime, ripeTime };
      const building = { buildingId:'9农田', level:1, farm };
      f.water.building.push(building);
      f.stock.加速器 = 8523;
      const step = { kind:'farm', request:'FarmSpeedUpRequest', body:{ buildingId:building.buildingId, param:{ type:2, useNum:10 } },
        costs:[{ id:'加速器', num:10 }] };
      const guard = createActionGuard(client, () => f.settings, f.ledger(), { player });
      const ticket = await guard.before(step);
      client.emit('request-sent', { name:step.request, body:step.body });
      f.stock.加速器 -= mode === 'wrongAmount' ? 9 : 10;
      client.emit('message', { name:'SCUpdateItem', body:{ items:[{ itemId:'加速器', num:{ low:f.stock.加速器, high:0, unsigned:false } }] } });
      client.emit('message', { name:'SCUpdateWaterBuilding', body:{ building:[{ ...building, farm:{ ...farm,
        plantTime:plantTime - (mode === 'wrongPlantShift' ? 599 : 600), ripeTime:ripeTime - (mode === 'wrongRipeShift' ? 599 : 600),
      } }] } });
      const matched = mode === 'matched';
      const receipt = pending(f)[0][1].details.farmSpeedDebit;
      assert.equal(!!receipt, matched, mode);
      if (matched) assert.equal(receipt.plantTime, plantTime - 600);
      delete building.farm;
      assert.equal((await guard.after(step, ticket, { ok:false })).status, matched ? 'confirmed' : 'unknown', mode);
      assert.equal(pending(f).length, matched ? 0 : 1, mode);
    }
  });

  await test('农田加速仅余额吻合、不同批次、交叉请求或扣除不符继续锁定', async () => {
    for (const mode of ['balanceOnly','otherCrop','interleaved','wrongBalance','readbackWrongBalance']) {
      const f = fixture(), client = Object.assign(new EventEmitter(), f.client);
      f.settings.farm.enabled = true;
      const plantTime = Math.floor(Date.now() / 1000) - 10;
      const farm = { productId:'胡萝卜', plantTime, ripeTime:plantTime + 2800 };
      const building = { buildingId:'5农田', level:1, farm };
      f.water.building.push(building);
      f.stock.加速器 = 8312;
      const step = { kind:'farm', request:'FarmSpeedUpRequest', body:{ buildingId:building.buildingId, param:{ type:2, useNum:47 } },
        costs:[{ id:'加速器', num:47 }] };
      const guard = createActionGuard(client, () => f.settings, f.ledger(), { player });
      const ticket = await guard.before(step);
      client.emit('request-sent', { name:step.request, body:step.body });
      if (mode === 'interleaved') client.emit('request-sent', { name:'OtherSpendRequest', body:{} });
      if (mode !== 'balanceOnly' && mode !== 'readbackWrongBalance') client.emit('message', { name:'SCUpdateWaterBuilding',
        body:{ building:[{ ...building, farm:{ ...farm, plantTime:plantTime + (mode === 'otherCrop' ? 1 : 0), ripeTime:plantTime + 1 } }] } });
      f.stock.加速器 -= mode.endsWith('Balance') ? 46 : 47;
      client.emit('message', { name:'SCUpdateItem', body:{ items:[{ itemId:'加速器', num:f.stock.加速器 }] } });
      if (mode === 'readbackWrongBalance') farm.ripeTime = plantTime + 1;
      else delete building.farm;
      assert.equal((await guard.after(step, ticket, { ok:false })).status, 'unknown', mode);
      assert.equal(pending(f).length, 1, mode);
      await assert.rejects(guard.before({ ...step, body:{ ...step.body, buildingId:'1农田' }}), /农田加速待确认.*胡萝卜.*47/, mode);
      assert.equal(client.listenerCount('message'), 0);
    }
  });

  await test('旧农田加速只在完整且一致的同角色回读后归档', async () => {
    for (const mode of ['sameBatch','missingTarget','duplicateTarget','malformedCrop','changedCrop','changedStock','newActor','newEpoch',
      'disconnected','disabled','readError','diamond']) {
      const f = endedFarmFixture({ diamonds:mode === 'diamond' });
      if (mode === 'sameBatch') f.building.farm = { ...f.before };
      if (mode === 'missingTarget') f.water.building.pop();
      if (mode === 'duplicateTarget') f.water.building.push({ ...f.building });
      if (mode === 'malformedCrop') f.building.farm = { productId:'小麦', plantTime:f.now };
      const request = f.client.request;
      let waterReads = 0, itemReads = 0;
      f.client.request = async (...args) => {
        const [name] = args;
        if (name === 'OnWaterRequest' && ++waterReads === 2) {
          if (mode === 'changedCrop') f.building.farm = { productId:'小麦', plantTime:f.now, ripeTime:f.now + 300 };
        }
        if (name === 'AllItemRequest' && ++itemReads === 2 && mode === 'changedStock') f.stock.加速器--;
        const response = await request(...args);
        if (mode === 'newActor') f.actor.playerId = '777';
        if (mode === 'newEpoch') f.client.connectionEpoch++;
        if (mode === 'disconnected') f.client.connected = false;
        if (mode === 'disabled') f.state.enabled = false;
        if (mode === 'readError') throw Error('离线读取异常');
        return response;
      };
      const original = f.ledger().keyRecords();
      const counters = f.ledger().snapshot().counters;
      assert.equal(await recoverEndedFarmSpeedUps(f.client, f.actor, f.ledger(), { enabled:f.enabled }), 0, mode);
      assert.deepEqual(f.ledger().keyRecords(), original, mode);
      assert.deepEqual(f.ledger().snapshot().counters, counters, mode);
      assert.equal(pending(f).length, 1, mode);
      assert.equal(f.writes.length, 0, mode);
    }
  });

  await test('旧道具加速按结果未知归档，仅释放原占用并阻止旧批次重发', async () => {
    const f = endedFarmFixture();
    const originalLedger = f.ledger();
    originalLedger.confirm(originalLedger.reserve({ diamonds:65 }, {}, {}));
    originalLedger.reserve({ diamonds:35 }, {}, {}, { uniqueKey:'unrelated-unknown' });
    const spent = originalLedger.snapshot().counters, confirmed = originalLedger.confirmedCounters();
    const outstanding = originalLedger.pendingCounters();
    const request = f.client.request, reads = [];
    f.client.request = async (...args) => { reads.push(args[0]); return request(...args); };
    assert.equal(await recoverEndedFarmSpeedUps(f.client, f.actor, originalLedger, { enabled:f.enabled }), 1);
    assert.equal(reads.filter(name => name === 'OnWaterRequest').length, 2);
    assert.equal(reads.filter(name => name === 'AllItemRequest').length, 2);
    assert.equal(pending(f).length, 0);
    const reloaded = f.ledger(), keys = reloaded.keyRecords();
    const [archiveKey, archive] = Object.entries(keys).find(([, record]) => record.details?.kind === 'farmSpeedRebased');
    assert.match(archiveKey, /^farmSpeedRebased:/);
    assert.notEqual(archive.id, f.ticket.id);
    assert.equal(archive.confirmed, false);
    assert.equal(archive.details.outcome, 'unknown');
    assert.equal(archive.details.originalKey, f.key);
    assert.equal(archive.details.originalId, f.ticket.id);
    assert.deepEqual(archive.details.batch, { ...player, buildingId:f.building.buildingId,
      productId:f.before.productId, plantTime:f.before.plantTime });
    assert.equal(reloaded.reservationTime(f.key), null);
    assert.equal(reloaded.reservationTime(archiveKey), null);
    assert.deepEqual(reloaded.snapshot().counters, spent);
    assert.deepEqual(reloaded.confirmedCounters(), confirmed);
    assert.deepEqual(reloaded.pendingCounters(), outstanding);
    assert.equal(await recoverEndedFarmSpeedUps(f.client, f.actor, reloaded), 0);
    reloaded.cancel(f.ticket);
    reloaded.confirm(f.ticket);
    assert.deepEqual(f.ledger().keyRecords(), keys);

    const prior = { ...f.step, verify:{ ...f.before, finishTime:f.before.ripeTime } };
    assert.ok(archivedFarmSpeedUpBlockReason(prior, keys, player));
    f.building.farm = { ...f.before };
    const guard = createActionGuard(f.client, () => f.settings, reloaded, { player });
    await assert.rejects(guard.before(prior));
    const next = { productId:f.before.productId, plantTime:f.now, ripeTime:f.now + 300 };
    const other = { ...prior, body:{ ...prior.body, buildingId:'1农田' } };
    assert.ok(!archivedFarmSpeedUpBlockReason(prior, keys, player, next));
    assert.ok(!archivedFarmSpeedUpBlockReason(other, keys, player));
    f.building.farm = next;
    f.water.building.push({ buildingId:other.body.buildingId, level:1, farm:f.before });
    await guard.cancel(f.step, await guard.before(f.step));
    await guard.cancel(other, await guard.before(other));
    assert.equal(f.writes.length, 0);
    assert.deepEqual(f.ledger().keyRecords(), keys);
    assert.deepEqual(f.ledger().snapshot().counters, spent);
  });

  await test('原定成熟前两次完整回读确认空地或新批次即可归档，仍在田中的旧批次继续锁定', async () => {
    for (const mode of ['empty', 'newBatch', 'oldBatchShifted']) {
      const f = endedFarmFixture({ originalRipeAhead:true }), currentLedger = f.ledger();
      if (mode === 'newBatch') f.building.farm = { productId:f.before.productId, plantTime:f.now - 10, ripeTime:f.now + 300 };
      if (mode === 'oldBatchShifted') f.building.farm = { ...f.before, plantTime:f.before.plantTime - 2820, ripeTime:f.before.ripeTime - 2820 };
      const request = f.client.request, reads = [];
      f.client.request = async (...args) => { reads.push(args[0]); return request(...args); };
      const counters = currentLedger.snapshot().counters;
      const ended = mode !== 'oldBatchShifted';
      assert.equal(await recoverEndedFarmSpeedUps(f.client, f.actor, currentLedger, { enabled:f.enabled }), ended ? 1 : 0, mode);
      assert.deepEqual(reads, ended ? ['OnWaterRequest','AllItemRequest','OnWaterRequest','AllItemRequest'] : ['OnWaterRequest'], mode);
      assert.equal(pending(f).length, ended ? 0 : 1, mode);
      assert.deepEqual(currentLedger.snapshot().counters, counters, mode);
      if (ended) {
        const keys = currentLedger.keyRecords();
        assert(Object.values(keys).some(record => record.details?.outcome === 'unknown'), mode);
        assert(archivedFarmSpeedUpBlockReason(f.step, keys, player, f.before), mode);
        assert.equal(archivedFarmSpeedUpBlockReason({ ...f.step, body:{ ...f.step.body, buildingId:'1农田' } }, keys, player, f.before), '', mode);
      }
      assert.equal(f.writes.length, 0, mode);
    }
  });
} finally {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) fs.rmdirSync(file);
    else fs.unlinkSync(file);
  }
  fs.rmdirSync(directory);
}
await test('工厂加速直接完工须排除自然完工或其他格的同名产物', async () => {
  const end = Math.floor(Date.now()/1000) + 3600, id = '1木板厂';
  const water = (jobs, num) => ({ building:[{ buildingId:id, level:1,
    factory:{ factoryQ:jobs, finishedProducts:[{ id:'木板',num }] } }] });
  const target = { idx:0, productId:'木板', finishTime:end }, other = { idx:1, productId:'木板', finishTime:end+1 };
  const client = { serverClockOffsetMs:0 };
  const evidence = await captureSpendEvidence(client, { request:'SpeedUpFactoryProduceRequest', body:{buildingId:id,index:0} },
    [], { waterSnapshot:water([target,other], 3) });
  assert(evidence);
  assert.equal(confirmsSpend(client, evidence, water([other], 4)), true);
  assert.equal(confirmsSpend(client, evidence, water([], 4)), false);
  assert.equal(confirmsSpend(client, evidence, water([target], 4)), false);
  assert.equal(confirmsSpend({...client, serverClockOffsetMs:4000000}, evidence, water([other], 4)), false);
  const queued = { ...other, finishTime:0 };
  const waiting = await captureSpendEvidence(client, { request:'SpeedUpFactoryProduceRequest', body:{buildingId:id,index:0} },
    [], { waterSnapshot:water([target,queued], 3) });
  assert.equal(confirmsSpend(client, waiting, water([other], 4)), true, '同名后续格从待排转为开工，不算另一件完工');
  assert.equal(confirmsSpend(client, waiting, water([], 4)), false, '无法解释的同名后续格消失仍须保守判断');
});
console.log('材料回读专项 ' + passed + '/' + passed + ' 通过');
