import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

function gate() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { resolve, promise };
}
function bounded(promise, message) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), 4000); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

// Runs inside selftest-automation's temporary two-account console. Only the
// inbound API is real; the "game server" deliberately keeps returning old rows.
export async function testResidentHttp(app) {
  const base = 'http://127.0.0.1:' + app.server.address().port + '/api/';
  const request = async (route, body) => {
    const res = await fetch(base + route + (route.includes('?') ? '&' : '?') + 'account=b', {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(12000),
    });
    return { status: res.status, data: await res.json() };
  };
  const submit = row => request('world/order/submit', { confirm: true, index: row.index, orderKey: row.orderKey });
  await request('loop');
  const session = app.sessions.get('b');
  assert.equal(session.loop.tasks.finishOrder, false);
  const game = new EventEmitter();
  game.connected = true;
  game.stop = () => { game.connected = false; };
  session.player = { level: 1, scenarioId: 1.5 }; // no real map fetch for this fixture
  session.client = game;
  const orders = [1, 2].map(index => ({ index, workerId: index, textId: index, requirements: [{ id: '烤鱼', num: 3 }] }));
  const reads = [], writes = [];
  let onNextRead, stockCount = 3;
  game.request = async (name, body, responseType) => {
    if (name !== 'FinishWorkerOrderRequest') reads.push(name);
    switch (name) {
      case 'OnWaterRequest': {
        const block = onNextRead;
        onNextRead = null;
        if (block) { block.enter.resolve(); await bounded(block.release.promise, '测试中的阻塞读取未能解除'); }
        return { workerOrder: orders, orderOfTheDay: { orderNum: 4 }, building: [] };
      }
      case 'AllItemRequest': return { items: [{ itemId: '烤鱼', num: stockCount }] };
      case 'AllResourceRequest': return { list: [] };
      case 'GameEffectRequest': return { effects: [] };
      case 'MyResFieldsRequest': return {};
      case 'MyFleetsRequest': return { fleets: [] };
      case 'WeekInfoRequest': return { activityTime: [] };
      case 'FinishWorkerOrderRequest':
        assert.equal(responseType, 'FinishWorkerOrderResponse');
        writes.push(body.index);
        // The server hasn't pushed a new order/stock yet. A duplicate submission
        // would still look affordable; the console must invalidate the first key.
        return { reward: { asset: [{ id: 'GOLD', num: 23 }] } };
      default: throw Error('意外的游戏请求 ' + name);
    }
  };
  const firstView = await request('world');
  assert.equal(firstView.status, 200);
  assert.equal(firstView.data.autoDeliverOrders, false);
  const [first, second] = firstView.data.orders;
  assert(first.orderKey && second.orderKey && first.orderKey !== second.orderKey);
  assert.equal(second.manualDecision.status, 'ready', '只能交一单时第二个槽也可手动选择');

  reads.length = 0;
  const baseView = await request('world?view=base');
  assert.equal(baseView.status, 200);
  assert(Array.isArray(baseView.data.factories));
  assert(Array.isArray(baseView.data.farms));
  for (const key of ['stock', 'orders', 'plan', 'materialRecipes']) assert(!(key in baseView.data));
  for (const name of ['WeekInfoRequest', 'CargoShipsRequest', 'MyFleetsRequest', 'GameEffectRequest', 'MonthCardRequest']) {
    assert(!reads.includes(name), `资源页不读取 ${name}`);
  }

  reads.length = 0;
  const stockView = await request('world?view=inventory');
  assert.equal(stockView.status, 200);
  assert.deepEqual(Object.keys(stockView.data), ['stock']);
  assert.deepEqual(reads, ['AllItemRequest', 'AllResourceRequest', 'GameEffectRequest']);

  reads.length = 0;
  const orderView = await request('world?view=orders');
  assert.equal(orderView.status, 200);
  assert.equal(orderView.data.residentOrderProgress.delivered, 4);
  assert.deepEqual(orderView.data.residentOrderProgress, firstView.data.residentOrderProgress);
  assert.deepEqual(orderView.data.orders, firstView.data.orders);
  assert.equal(reads.filter(name => name === 'AllItemRequest').length, 1, '预留与缺料共用一次库存读取');
  assert(reads.includes('WeekInfoRequest'));
  for (const name of ['MyResFieldsRequest', 'MyFleetsRequest', 'MonthCardRequest', 'ClickGoldInfoRequest']) assert(!reads.includes(name));
  for (const key of ['stock', 'factories', 'plan', 'materialRecipes']) assert(!(key in orderView.data));
  assert.deepEqual(writes, [], '三个页面只读取游戏状态');

  const previewRoute='world/production-plan';
  const preview=await request(previewRoute);
  assert.equal(preview.status,200,preview.data.error);
  const since=previewRoute+'?since='+preview.data.snapshotRevision;
  assert.deepEqual((await request(since)).data,{snapshotRevision:preview.data.snapshotRevision,unchanged:true},'相同库存与队列复用预览');
  stockCount++;
  const updated=await request(since);
  assert.equal(updated.status,200,updated.data.error);
  assert.notEqual(updated.data.snapshotRevision,preview.data.snapshotRevision,'库存变化后重算');
  assert(updated.data.factoryDay);
  stockCount--;

  const materialsRoute = row => 'world/order/materials?index=' + row.index + '&orderKey=' + encodeURIComponent(row.orderKey);
  stockCount = 0;
  reads.length = 0;
  const missing = await request(materialsRoute(second));
  assert.equal(missing.status,200,missing.data.error);
  assert.equal(missing.data.orderKey,second.orderKey);
  assert.equal(missing.data.status,'missing');
  assert.deepEqual(missing.data.materials.map(r => [r.id,r.required,r.available,r.reserved,r.shortage]),[['烤鱼',3,0,0,3]]);
  assert.equal(missing.data.readyAt,null);
  assert(missing.data.reason);
  assert.equal(reads.filter(name => name === 'AllItemRequest').length,1,'单笔齐料时间、缺口与预留来自同一库存');
  for (const name of ['AppointInfoRequest','AntiqueAttrSummaryRequest','AllAntiqueRequest','EnvSkinListRequest','MyFleetsRequest']) assert(!reads.includes(name));
  for (const name of ['orders','timeline','factoryDay','factoryPlan','bonusAudit','materialRecipes']) assert(!(name in missing.data));
  stockCount = 3;
  assert.equal((await request(materialsRoute(second))).data.status,'ready','库存变化后详情重新核对');
  assert.deepEqual(writes,[],'查看缺料没有提交订单，也不实际排产');

  const startRead = () => {
    const block = { enter: gate(), release: gate() };
    onNextRead = block;
    return { ...block, read: request('world') };
  };
  // Wait until the server has consumed every POST body before letting the
  // unrelated queued read finish; otherwise the second click can arrive later.
  const waitForSubmissions = count => new Promise(resolve => {
    function observe(req) {
      if (!req.url.startsWith('/api/world/order/submit?')) return;
      req.on('end', () => {
        if (--count) return;
        app.server.off('request', observe);
        setImmediate(resolve);
      });
    }
    app.server.on('request', observe);
  });

  const blocked = startRead();
  await bounded(blocked.enter.promise, '测试海面查询未进入账号队列');
  const received = waitForSubmissions(2);
  const duplicatePair = Promise.all([submit(second), submit(second)]);
  try {
    await bounded(received, '服务端未收到两次手动交单请求');
    assert.deepEqual(writes, [], '手动交单要等本账号在途查询结束');
  } finally { blocked.release.resolve(); }
  await blocked.read;
  const delivered = await duplicatePair;
  assert(delivered.every(r => r.status === 200 && r.data.ok && r.data.index === 2));
  assert.deepEqual(writes, [2], '两次点击只交一次指定的第二单');
  assert.equal((await submit(second)).status, 400, '已提交的同一把 key 即使状态推送未到也不能重放');

  orders[0] = { ...orders[0], textId: 99 };
  assert.equal((await request(materialsRoute(first))).status,400,'同一槽位的新订单不能使用旧订单的排产详情');
  assert.equal((await submit(first)).status, 400, '同槽已换一份需求相同的订单，不可使用旧 key');
  const refreshed = await request('world');
  const current = refreshed.data.orders[0];
  assert.notEqual(current.orderKey, first.orderKey);
  const waiting = startRead();
  await bounded(waiting.enter.promise, '测试的第二次海面查询未进入账号队列');
  const pendingReceived = waitForSubmissions(1);
  const pending = submit(current);
  try {
    await bounded(pendingReceived, '待取消的交单请求未到达服务端');
    assert.equal((await request('accounts/pause', { paused: true })).data.paused, true);
  } finally { waiting.release.resolve(); }
  await waiting.read;
  assert.equal((await pending).status, 400);
  assert.equal((await submit(current)).status, 400);
  assert.deepEqual(writes, [2], '队列中与暂停后的请求都不再写游戏');

  const stream = await fetch(base + 'events?account=b', { signal: AbortSignal.timeout(3000) });
  const reader = stream.body.getReader();
  const decode = new TextDecoder();
  let messages = '', confirmed;
  try {
    while (!confirmed) {
      const { value, done } = await reader.read();
      if (done) break;
      messages += decode.decode(value, { stream: true });
      for (const block of messages.split('\n\n').slice(0, -1)) {
        const line = block.split('\n').find(line => line.startsWith('data: '));
        if (!line) continue;
        const entry = JSON.parse(line.slice(6));
        if (entry.account === 'b' && entry.extra?.worldUpdated && /获得.*金币 ×23/.test(entry.message)) confirmed = entry;
      }
    }
    assert.equal(confirmed?.level, 'info', '按账号订阅主运行日志能看到服务端回包中的实际奖励');
    assert.match(confirmed.message, /#2/);
  } finally { await reader.cancel(); }
}
