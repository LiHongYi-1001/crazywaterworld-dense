// 后台挂机与网页日志订阅解耦：真实 HTTP/SSE 和 runLoop，全部游戏请求均为离线假客户端。
import assert from 'node:assert/strict';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-console-background-'));
process.env.CW_DATA_DIR = directory;
process.env.CW_CONFIG_PACK = path.join(directory, 'config.json');
fs.writeFileSync(process.env.CW_CONFIG_PACK, JSON.stringify([[0, 'StageCfg', { data: [
  { stage: 41, playerLevel: 5 }, { stage: 42, playerLevel: 5 },
] }]]));

// These modules choose their data directory at import time. Never import them
// before the temporary directory above has replaced the real account storage.
const { GameClient } = await import('../src/client.mjs');
const { loadStore, saveStore } = await import('../src/accounts.mjs');
const { createConsole } = await import('../src/server.mjs');
const { automationTasks } = await import('../src/automation.mjs');
const { createUsageLedger, loadAutomationSettings, saveAutomationSettings } = await import('../src/automation-settings.mjs');

const connected = new Set();
const gameRequests = [];
let logins = 0, loginFailure = null, mainlineRequest = null;
let water = { building: [] }, stock = { items: [] };
Object.defineProperty(GameClient.prototype, 'connected', { get() { return connected.has(this); } });
GameClient.prototype.connect = async function () {
  logins++;
  if (loginFailure) throw loginFailure;
  connected.add(this);
  return { playerInfo: { playerId: 1516001, worldId: 9001, nickname: '后台离线测试', level: 5, mainlineStage: 41 } };
};
GameClient.prototype.send = () => {};
GameClient.prototype.request = async function (name, body, response, timeout, options) {
  gameRequests.push(name);
  if (name === 'ChallengeStageRequest') {
    assert.equal(options?.beforeSend(), true);
    options.onSent();
    return mainlineRequest(body);
  }
  if (name === 'OnWaterRequest') return water;
  if (name === 'AllItemRequest') return stock;
  return name === 'EmailBoxRequest' ? { email: [] } : {};
};
GameClient.prototype.sendWatch = async () => ({});
GameClient.prototype.stop = function () { this.stopping = true; connected.delete(this); };

saveStore({ activeId: 'background', accounts: [{
  id: 'background', label: '后台离线测试', url: 'ws://invalid.invalid', login: {},
  automation: { enabled: false, everySeconds: 1,
    tasks: Object.fromEntries(automationTasks.map(task => [task.key, task.key === 'mail'])) },
}] });

const sinkEntries = [];
let sinkThrows = false;
let sinkRejects = false;
let sinkFailures = 0;
const retries = new Map();
await bindConsoleFixtureGuests();
const app = createConsole({ port: 0, reconnectTimers: {
  random: () => 0,
  setTimer(fn, delay) { const timer = Symbol(); retries.set(timer, { fn, delay }); return timer; },
  clearTimer(timer) { retries.delete(timer); },
}, onLog(entry) {
  sinkEntries.push(entry);
  if (sinkThrows) { sinkFailures++; throw new Error('模拟终端日志输出失败'); }
  if (sinkRejects) { sinkFailures++; return Promise.reject(new Error('模拟异步日志输出失败')); }
} });
const serverStreams = new Map();
const openStreams = new Set();
const httpRequests = [];
app.server.on('request', (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  httpRequests.push(url.pathname);
  if (url.pathname === '/api/events') serverStreams.set(url.searchParams.get('testStream'), response);
});

let root;
let closed = false;
let passed = 0;
const session = () => app.sessions.get('background');
const automation = () => loadStore().accounts[0].automation;
const disconnected = cause => {
  const client = session().client;
  connected.delete(client);
  client.emit('close', { cause, reason: '模拟断线' });
};
const retry = async delay => {
  await waitFor(() => retries.size === 1, '已有排队的恢复');
  const [[timer, item]] = retries;
  assert.equal(item.delay, delay);
  retries.delete(timer);
  await item.fn();
};
const setRecovery = (enabled, reclaimAfterKick = false) => {
  const saved = loadAutomationSettings('background');
  const settings = saved.settings;
  Object.assign(settings.reconnect, { enabled, intervalMinutes: 2, maxAttempts: 2, reclaimAfterKick });
  settings.schedule = automation().tasks;
  settings.loop.everySeconds = 1;
  return saveAutomationSettings('background', settings, { revision: saved.revision });
};
const waitFor = async (predicate, label) => {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(25);
  }
  assert.fail('等待超时：' + label);
};
const test = async (name, work) => {
  await work();
  console.log('通过：' + name);
  passed++;
};
const post = async (route, body) => {
  const response = await fetch(root + route + '?account=background', {
    method: 'POST', body: JSON.stringify({ confirm: true, ...body }), signal: AbortSignal.timeout(5000),
  });
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  return data;
};

function subscribe(name) {
  return new Promise((resolve, reject) => {
    const stream = { name, text: '', entries: [], ended: false, request: null, response: null };
    stream.request = http.get(root + '/api/events?account=background&testStream=' + encodeURIComponent(name), response => {
      stream.response = response;
      response.setEncoding('utf8');
      let buffer = '';
      response.on('data', chunk => {
        stream.text += chunk;
        buffer += chunk;
        let end;
        while ((end = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const payload = block.split('\n').find(line => line.startsWith('data: '));
          if (payload) stream.entries.push(JSON.parse(payload.slice(6)));
        }
      });
      response.on('error', () => { stream.ended = true; });
      response.on('close', () => { stream.ended = true; openStreams.delete(stream); });
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error('SSE 状态码 ' + response.statusCode));
        return;
      }
      openStreams.add(stream);
      resolve(stream);
    });
    stream.request.on('error', error => {
      stream.ended = true;
      if (!stream.response) reject(error);
    });
  });
}

async function closeStream(stream) {
  stream.request.destroy();
  stream.response?.destroy();
  await waitFor(() => stream.ended && serverStreams.get(stream.name)?.destroyed, '网页日志连接关闭');
}

try {
  await app.listen();
  root = 'http://127.0.0.1:' + app.server.address().port;

  await test('关闭网页和日志订阅后，无 HTTP 轮询仍完成多轮挂机并输出业务日志', async () => {
    const browser = await subscribe('initial-browser');
    await post('/api/loop/start', { rounds: 0, everySeconds: 1 });
    await closeStream(browser);
    const before = session().loop.completed;
    const requestCount = httpRequests.length;
    await waitFor(() => session().loop.completed >= before + 3, '网页关闭后继续完成三轮');
    assert.equal(httpRequests.length, requestCount, '没有前端轮询或 HTTP 请求驱动后续轮次');
    assert.equal(session().loop.running, true);
    assert.equal(session().client.connected, true);
    assert.equal(automation().enabled, true);
    assert.ok(gameRequests.includes('EmailBoxRequest'), '真实 runLoop 执行了启用的邮件任务');
    assert.ok(!gameRequests.includes('ChallengeStageRequest'), '旧账号默认不挑战主线');
    assert.ok(sinkEntries.some(entry => entry.account === 'background' && entry.message.includes('挂机第 ' + (before + 2) + ' 轮结束')),
      '关闭网页期间的轮次日志仍送至 onLog');
  });

  await test('开启系统登录保护并退出系统用户，不中断已有挂机或改变游戏账号', async () => {
    const { initializeAdmin } = await import('../src/system-auth-store.mjs');
    const password = 'Offline-background-auth-901!';
    await initializeAdmin(directory, 'admin', password);
    const login = async () => {
      const response = await fetch(root + '/api/auth/login', { method: 'POST', headers: { origin: root, 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password }) });
      assert.equal(response.status, 200); const data = await response.json();
      return { origin: root, cookie: response.headers.get('set-cookie').split(';')[0], 'x-system-csrf': data.csrf, 'content-type': 'application/json' };
    };
    let headers = await login();
    const set = await fetch(root + '/api/system/settings', { method: 'POST', headers, body: JSON.stringify({ enabled: true }) });assert.equal(set.status, 200);await set.arrayBuffer();
    const before = session().loop.completed, account = JSON.stringify(loadStore());
    const logout = await fetch(root + '/api/auth/logout', { method: 'POST', headers, body: '{}' });assert.equal(logout.status, 200);await logout.arrayBuffer();
    await waitFor(() => session().loop.completed >= before + 2, '退出系统登录后继续挂机两轮');
    assert.equal(session().loop.running, true); assert.equal(session().client.connected, true);
    assert.equal(JSON.stringify(loadStore()), account);
    headers = await login();const off = await fetch(root + '/api/system/settings', { method: 'POST', headers, body: JSON.stringify({ enabled: false }) });assert.equal(off.status, 200);await off.arrayBuffer();
  });

  await test('重新打开网页能收到关闭期间积累的历史运行日志', async () => {
    const lastRound = session().loop.completed;
    const replay = await subscribe('replay-browser');
    await waitFor(() => replay.entries.some(entry => entry.message?.includes('挂机第 ' + lastRound + ' 轮结束')), '历史日志重放');
    assert.ok(replay.entries.some(entry => entry.message?.includes('自动挂机开始')));
    await closeStream(replay);
  });

  let survivor;
  await test('多个网页关闭其中一个或全部订阅均不停止挂机', async () => {
    const first = await subscribe('first-browser');
    const second = await subscribe('second-browser');
    const before = session().loop.completed;
    await closeStream(first);
    await waitFor(() => session().loop.completed > before, '关闭一个网页后完成下一轮');
    await waitFor(() => second.entries.some(entry => entry.message?.includes('挂机第 ' + (before + 1) + ' 轮结束')), '另一网页继续收日志');
    await closeStream(second);
    const afterOneClosed = session().loop.completed;
    await waitFor(() => session().loop.completed > afterOneClosed, '关闭全部网页后完成下一轮');
    assert.equal(session().loop.running, true);
    survivor = await subscribe('healthy-browser');
  });

  await test('损坏的 SSE 同步写异常和 error 事件不拖停后台或其他网页', async () => {
    const brokenWrite = await subscribe('broken-write');
    const brokenEvent = await subscribe('broken-event');
    let writeAttempts = 0;
    serverStreams.get(brokenWrite.name).write = () => { writeAttempts++; throw new Error('模拟 SSE 写入失败'); };
    assert.doesNotThrow(() => serverStreams.get(brokenEvent.name).emit('error', new Error('模拟 SSE 连接错误')));
    const before = session().loop.completed;
    await waitFor(() => session().loop.completed >= before + 2, '日志连接损坏后继续挂机');
    assert.equal(writeAttempts, 1, '损坏的订阅应立即移除，不应持续重复写入');
    assert.equal(session().loop.running, true);
    assert.equal(automation().enabled, true);
    await waitFor(() => survivor.entries.some(entry => entry.message?.includes('挂机第 ' + (before + 1) + ' 轮结束')), '健康订阅仍收到新日志');
    await closeStream(brokenWrite);
    await closeStream(brokenEvent);
  });

  await test('终端日志回调抛错不影响后续后台轮次', async () => {
    const before = session().loop.completed;
    const priorFailures = sinkFailures;
    sinkThrows = true;
    try {
      await waitFor(() => session().loop.completed >= before + 2, '日志输出异常后继续挂机');
      assert.ok(sinkFailures >= priorFailures + 2, '每轮仍尝试输出业务日志');
      assert.equal(session().loop.running, true);
      assert.equal(session().loop.error, null);
      assert.equal(automation().enabled, true);
    } finally { sinkThrows = false; }
  });

  await test('异步日志拒绝被处理，健康网页仍收到业务日志', async () => {
    const message = '异步日志拒绝隔离测试';
    const priorFailures = sinkFailures;
    sinkRejects = true;
    try {
      assert.doesNotThrow(() => app.emit(session(), 'info', message));
      await waitFor(() => survivor.entries.some(entry => entry.message === message), '异步日志拒绝后的健康订阅');
      // An unhandled rejection would fail this process while awaiting the SSE.
      assert.ok(sinkFailures > priorFailures);
      assert.equal(session().loop.running, true);
      assert.equal(session().loop.error, null);
      assert.equal(automation().enabled, true);
    } finally { sinkRejects = false; }
  });

  await test('SSE 背压仅断开慢订阅，健康网页和后台不受影响', async () => {
    const slow = await subscribe('slow-browser');
    const response = serverStreams.get(slow.name);
    Object.defineProperty(response, 'writableLength', { get: () => 1024 * 1024 });
    const message = '网页日志背压隔离测试';
    assert.doesNotThrow(() => app.emit(session(), 'info', message));
    await waitFor(() => response.destroyed && slow.ended, '断开积压的慢订阅');
    await waitFor(() => survivor.entries.some(entry => entry.message === message), '健康订阅继续接收日志');
    assert.equal(serverStreams.get(survivor.name).destroyed, false);
    assert.equal(session().loop.running, true);
    assert.equal(session().loop.error, null);
    assert.equal(automation().enabled, true);
  });

  await test('用户显式停止仍中止后台任务并清除持续运行开关', async () => {
    await post('/api/loop/stop');
    await waitFor(() => !session().loop.running, '主动停止挂机');
    assert.equal(automation().enabled, false);
    const stoppedAt = session().loop.completed;
    await sleep(1100);
    assert.equal(session().loop.completed, stoppedAt);
    assert.ok(sinkEntries.some(entry => entry.message === '自动挂机结束'));
  });

  await test('网络中断按原间隔恢复，同一轮次记录接续，重复启动无法取消恢复', async () => {
    const saved = setRecovery(true);
    await post('/api/loop/start', { rounds: 0, everySeconds: 1 });
    await waitFor(() => session().loop.completed >= 1, '首轮已完成');
    const { completed, history } = session().loop;
    const oldClient = session().client, priorLogins = logins;
    disconnected('heartbeat-timeout');
    await waitFor(() => session().reconnect?.view().pending, '心跳断线等待重连');
    assert.ok(sinkEntries.some(entry=>entry.message.includes('连接已断开 · 心跳超时')&&entry.extra?.disconnectCause==='heartbeat-timeout'));
    const accountStatus = (await (await fetch(root + '/api/accounts')).json()).accounts[0].status;
    assert.equal(accountStatus.reconnect.nextAt, session().reconnect.view().nextAt);
    assert.equal(accountStatus.reconnect.attempt, 0);
    assert.equal(logins, priorLogins, '读取下次重试时间不提前登录');
    const duplicate = await fetch(root + '/api/loop/start?account=background', { method: 'POST', body: '{"confirm":true}' });
    assert.equal(duplicate.status, 400);
    assert.equal(session().loop.completed, completed);
    assert.equal(session().loop.history, history);
    assert.equal(automation().enabled, true);
    await retry(120000);
    await waitFor(() => session().loop.completed > completed, '恢复后从旧轮次继续');
    assert.equal(session().reconnect.view().nextAt, null);
    assert.notEqual(session().client, oldClient);
    assert.equal(logins, priorLogins + 1);
    assert.deepEqual(history.map(row => row.round), Array.from({ length: history.length }, (_, i) => i + 1));
    assert.equal(loadAutomationSettings('background').revision, saved.revision);
  });

  await test('未允许顶号时不抢回；明确认证拒绝后停止尝试', async () => {
    let priorLogins = logins;
    disconnected('kicked');
    await waitFor(() => !session().loop.running, '顶号后停止本次挂机');
    assert.equal(logins, priorLogins);
    assert.equal(retries.size, 0);
    assert.equal(automation().loginBlocked, true);
    const overview = await fetch(root + '/api/overview?account=background');
    assert.equal(overview.status, 400);
    assert.match((await overview.json()).error, /账号在别处登录/);
    assert.equal(logins, priorLogins, '总览只读请求不得抢回被顶掉的游戏连接');
    setRecovery(true, true);
    await post('/api/loop/start', { rounds: 0, everySeconds: 1 });
    await waitFor(() => session().loop.completed >= 1, '获授权的恢复测试开始');
    assert.equal(automation().loginBlocked, false);
    priorLogins = logins;
    disconnected('network');
    loginFailure = Object.assign(Error('模拟登录明确拒绝'), { loginResponse: { result: 1 }, recoverable: false });
    try { await retry(120000); } finally { loginFailure = null; }
    await waitFor(() => !session().loop.running, '认证失败后退出恢复');
    assert.equal(retries.size, 0);
    assert.equal(logins, priorLogins + 1);
    assert.equal(automation().enabled, false);
  });

  await test('达到次数上限停止恢复，用户停止可取消排队的重连', async () => {
    await post('/api/loop/start', { rounds: 0, everySeconds: 1 });
    await waitFor(() => session().loop.completed >= 1, '次数上限测试开始');
    const priorLogins = logins;
    disconnected('network');
    loginFailure = Object.assign(Error('模拟网络故障'), { recoverable: true });
    try { await retry(120000); await retry(240000); } finally { loginFailure = null; }
    await waitFor(() => !session().loop.running, '达到尝试次数上限');
    assert.equal(logins, priorLogins + 2);
    await post('/api/loop/start', { rounds: 0, everySeconds: 1 });
    await waitFor(() => session().loop.completed >= 1, '取消恢复测试开始');
    disconnected('network');
    await waitFor(() => retries.size === 1, '取消前已排队');
    const queued = [...retries.values()][0];
    await post('/api/loop/stop');
    await waitFor(() => !session().loop.running, '显式停止取消恢复');
    await queued.fn();
    assert.equal(logins, priorLogins + 3);
    assert.equal(retries.size, 0);
    assert.equal(automation().enabled, false);
  });

  async function setMainline() {
    const saved = setRecovery(true);
    const settings = saved.settings;
    settings.mainlineAuto = { enabled: true, maxFailures: 2, oncePerDay:false };
    const result = await post('/api/settings', { settings, revision: saved.revision });
    assert.deepEqual(result.settings.mainlineAuto, settings.mainlineAuto);
    return result.revision;
  }
  await test('主线在掉线的原轮不重发，下一轮累计连败后停止，邮件和后续轮次继续', async () => {
    const revision = await setMainline();
    const attempts = [];
    mainlineRequest = ({ stage }) => {
      attempts.push([session().loop.completed + 1, stage]);
      if (attempts.length === 1) disconnected('heartbeat-timeout');
      return { initialData: { mainlineStage: stage }, stats: { isLeftWin: false } };
    };
    const before = gameRequests.filter(name => name === 'EmailBoxRequest').length;
    await post('/api/loop/start', { rounds: 0, everySeconds: 1 });
    await waitFor(() => retries.size === 1, '收到本轮战败后连接中断');
    assert.equal(session().loop.completed, 0);
    assert.equal(session().loop.mainline.failures, 1);
    const mainline = session().loop.mainline;
    await retry(120000);
    await waitFor(() => session().loop.completed >= 3, '恢复后完成三轮');
    assert.strictEqual(session().loop.mainline, mainline);
    assert.deepEqual(attempts, [[1, 41], [2, 41]]);
    assert.equal(mainline.failures, 2);
    assert.equal(mainline.halted, true);
    assert.ok(gameRequests.filter(name => name === 'EmailBoxRequest').length > before);
    assert.equal(loadAutomationSettings('background').revision, revision);
    await post('/api/loop/stop');
    await waitFor(() => !session().loop.running, '结束隔离挂机');
  });

  await test('在途时手动推关让位，未知战果跨重连继续停，轮次继续', async () => {
    let settle;
    let attempts = 0;
    mainlineRequest = () => {
      attempts++;
      return new Promise((resolve, reject) => { settle = reject; });
    };
    await post('/api/loop/start', { rounds: 0, everySeconds: 1 });
    await waitFor(() => !!settle, '主线回包在途');
    const stage = await (await fetch(root + '/api/stages?account=background')).json();
    assert.equal(stage.automaticBusy, true);
    const manual = await fetch(root + '/api/stages/start?account=background', { method: 'POST', body: '{"confirm":true,"maxFailures":5}' });
    assert.equal(manual.status, 400);
    assert.match((await manual.json()).error, /正在等待战果/);
    disconnected('network');
    settle(new Error('模拟发送后连接中断，未收到战报'));
    await retry(120000);
    await waitFor(() => session().loop.completed >= 2, '未知战果后恢复其余轮次');
    assert.equal(attempts, 1);
    assert.equal(session().loop.mainline.halted, true);
    assert.equal(session().loop.mainline.failures, 0);
    assert.match(session().loop.mainline.reason, /挑战结果待确认.*未重复出战/);
    await post('/api/loop/stop');
    await waitFor(() => !session().loop.running, '结束隔离挂机');
  });

  await test('暂停挂机只停止挂机首杀，断开连接才结束手动首杀', async () => {
    const original = session().pirateAdvance;
    const stopped = [];
    let source = 'manual';
    session().pirateAdvance = { view: () => ({ ...original.view(), source, running: true }), stop: reason => stopped.push(reason) };
    try {
      await post('/api/loop/stop');
      assert.deepEqual(stopped, []);
      source = 'loop';
      await post('/api/loop/stop');
      assert.equal(stopped.length, 1);
      source = 'manual';
      await post('/api/disconnect');
      assert.equal(stopped.length, 2);
    } finally { session().pirateAdvance = original; }
    await post('/api/connect');
  });

  await test('恢复托管先同步工厂、农田和库存，失败时保持暂停并保留全部记录', async () => {
    await post('/api/accounts/pause', { paused: true });
    const ledger = createUsageLedger('background');
    const actor = { worldId: '9001', playerId: '1516001' };
    const factory = { kind: 'baseSpend', ...actor, materials: ['木材'], targets: ['building:厨房'],
      evidence: { request: 'StartFactoryProduceRequest', body: { buildingId: '厨房', productId: '木板' } } };
    const farm = { kind: 'farmPlant', ...actor, materials: ['种子'], plots: [{ buildingId: '农田1', productId: '小麦' }] };
    const other = { kind: 'museumStart', ...actor, materials: ['木材'] };
    for (const [uniqueKey, details, counters] of [
      ['factory-old', factory, {}], ['farm-old', farm, {}], ['factory-budget', factory, { diamonds: 1 }],
      ['museum-old', other, {}], ['farm-other-role', { ...farm, playerId: '2' }, {}],
    ]) ledger.reserve(counters, {}, {}, { uniqueKey, details });
    const before = ledger.keyRecords();
    water = { building: [
      { buildingId: '厨房', level: 1, factory: { factoryQ: [], finishedProducts: [] } },
      { buildingId: '农田1', level: 1, farm: { productId: '玉米', plantTime: 100, ripeTime: 200 } },
    ] };
    stock = {};
    const failed = await fetch(root + '/api/accounts/pause?account=background', { method: 'POST', body: '{"paused":false}' });
    assert.equal(failed.status, 400);
    assert.match((await failed.json()).error, /库存未同步/);
    assert.equal(automation().paused, true);
    assert.equal(session().client.connected, false);
    assert.deepEqual(ledger.keyRecords(), before);

    stock = { items: [{ itemId: '木材', num: 500 }, { itemId: '种子', num: 100 }] };
    const status = await post('/api/accounts/pause', { paused: false });
    assert.equal(status.paused, false);
    assert.equal(status.connected, true);
    const after = ledger.keyRecords();
    assert.equal(after['factory-old'].details.kind, 'factoryRebased');
    assert.equal(after['farm-old'].details.kind, 'farmRebased');
    assert.equal(after['farm-old'].details.snapshot.plots[0].productId, '玉米');
    assert.equal(after['factory-old'].details.snapshot.stock['木材'], 500);
    assert.equal(after['factory-old'].confirmed, false);
    assert.equal(after['farm-old'].confirmed, false);
    for (const key of ['factory-budget', 'museum-old', 'farm-other-role']) assert.deepEqual(after[key], before[key]);
    assert.equal(ledger.pendingCounters().diamonds, 1);
    assert.equal(session().loop.running, false);
  });

  await test('关闭控制台会断开网页事件流、在途请求和异服短连接', async () => {
    const client = session().client;
    const request = client.request, stop = client.stop;
    let rejectRead;
    let worldStopped = false;
    session().worldClient = { stop() { worldStopped = true; } };
    client.request = function (name, ...args) {
      if (name === 'AllResourceRequest') return new Promise((_, reject) => { rejectRead = reject; });
      return request.call(this, name, ...args);
    };
    client.stop = function (...args) {
      // 真实 GameClient.stop 会释放在途的协议读取。
      rejectRead?.(Error('client stopped'));
      return stop.apply(this, args);
    };
    const pending = fetch(root + '/api/overview?account=background', { signal: AbortSignal.timeout(5000) })
      .then(() => false, () => true);
    try {
      await waitFor(() => rejectRead, '总览请求仍在读取');
      const closing = app.close().then(() => { closed = true; return true; });
      assert.equal(await Promise.race([closing, sleep(1500, false)]), true, '关闭不等待未完成的网页请求');
      assert.equal(await pending, true);
      await waitFor(() => survivor.ended, '控制台关闭时结束网页事件流');
      assert.equal(worldStopped, true);
      assert.equal(connected.size, 0);
    } finally {
      rejectRead?.(Error('隔离测试结束'));
      client.request = request;
      client.stop = stop;
    }
  });
} finally {
  for (const stream of openStreams) {
    stream.request.destroy();
    stream.response?.destroy();
  }
  if (!closed) await app.close();
  fs.rmSync(directory, { recursive: true, force: true });
}

console.log('控制台后台挂机专项 ' + passed + '/' + passed + ' 通过');
