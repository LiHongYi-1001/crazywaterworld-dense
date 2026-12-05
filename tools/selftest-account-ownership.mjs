import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { initializeAdmin, openAuthStore } from '../src/system-auth-store.mjs';
import { createAccountOwnership, GUEST_OWNER } from '../src/account-ownership.mjs';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-ownership-'));
process.env.CW_DATA_DIR = directory;
process.env.CW_CONFIG_PACK = path.join(directory, 'config.json');fs.writeFileSync(process.env.CW_CONFIG_PACK, '[]');
const password = 'Ownership-test-only-2026';
await initializeAdmin(directory, 'alpha', password);
// 归属回归需要同一用户持有多个渠道角色，单独给这份夹具充足名额。
openAuthStore(directory).update(data => {
  data.resourceLimits = { automationConcurrency:1, manualConcurrency:2, accountsPerUser:100 };
});
const { GameClient, DEFAULT_GATEWAY } = await import('../src/client.mjs');
const { automationTasks } = await import('../src/automation.mjs');
const { loadStore, profileWorld, readBackupAccounts, saveStore } = await import('../src/accounts.mjs');
const { loadAutomationSettings, saveAutomationSettings, settingsFile } = await import('../src/automation-settings.mjs');
const { createConsole } = await import('../src/server.mjs');
const connected = new Set();let connects = 0;
Object.defineProperty(GameClient.prototype, 'connected', { get() { return connected.has(this); } });
const backupBirthWorld = 9008;
const backupRoleId = '9007199254740997';
const backupCredentialId = 'backup-test';
GameClient.prototype.connect = async function (login) {
  connects++;
  connected.add(this);
  this.fixtureBackupRole = [backupCredentialId, 'backup-role-other-channel'].includes(login?.eworldParams?.openId);
  return { playerInfo:this.fixtureBackupRole
    ? { playerId:backupRoleId, bornWorldId:backupBirthWorld, worldId:9009, level:5 }
    : { playerId:10000 + connects, worldId:9001, level:5 } };
};
GameClient.prototype.send = () => {};
GameClient.prototype.request = async function (name) {
  if (name === 'GameWorldListRequest' && this.fixtureBackupRole) return { recentWorlds:[{
    worldId:backupBirthWorld, roleInfo:{ id:backupRoleId, worldId:9009, level:5, nickname:'隔离核验角色' },
  }] };
  return ({ EmailBoxRequest:{ email:[] }, OnWaterRequest:{ building:[] }, AllItemRequest:{ items:[] } })[name] ?? {};
};
GameClient.prototype.sendWatch = async () => ({});
GameClient.prototype.stop = function () { connected.delete(this);this.stopping = true; };
const tasks = Object.fromEntries(automationTasks.map(task => [task.key, task.key === 'mail']));
function game(id, label = id) {
  return { id, label, url: DEFAULT_GATEWAY, login: { eworldParams: { openId: id, token: 'fixture-token', sign: 'fixture-sign', timestamp: 1794640000 } },
    automation: { enabled: false, everySeconds: 1, tasks } };
}
saveStore({ version: 1, activeId: 'legacy', accounts: [game('legacy', '既有账号')] });
const ownership = createAccountOwnership(directory, loadStore().accounts);
const alphaId = openAuthStore(directory).read().users[0].id;
ownership.bindLegacy('legacy', alphaId);
let nextScanFixtureId = 0;
function scanner(source, openId) {
  const state = { id:'ownership-scan-' + ++nextScanFixtureId, phase:'cancelled', expiresAt:Date.now() + 60_000 };
  return {
    status:() => ({ ...state }),
    async start() { state.phase = 'captured'; return this.status(); },
    takeCredential:() => ({ ...game(openId), source }),
    async cancel() { state.phase = 'cancelled'; },
    async close() { state.phase = 'cancelled'; },
  };
}
const app = createConsole({ port:0, alipayLoginFactory:() => scanner('alipay', backupCredentialId),
  wechatLoginFactory:() => scanner('wechat', 'backup-role-other-channel') });
const base = await app.listen();
let alpha, beta, passed = 0;
async function req(route, { actor, method = 'GET', body } = {}) {
  const headers = { origin: base, 'content-type': 'application/json' };
  if (actor) { headers.cookie = actor.cookie;headers['x-system-csrf'] = actor.csrf; }
  const response = await fetch(base + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await response.text();let data;try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, headers: response.headers, data };
}
async function login(username) {
  const r = await req('/api/auth/login', { method: 'POST', body: { username, password } });assert.equal(r.status, 200);
  return { id: r.data.user.id, csrf: r.data.csrf, cookie: r.headers.get('set-cookie').split(';')[0] };
}
async function importGames(actor, accounts) { return req('/api/accounts/import', { actor, method: 'POST', body: { confirm: true, backup: { version: 1, accounts } } }); }
function seedOwned(owner, accounts) {
  const store = loadStore();
  ownership.claim(accounts.map(account => account.id), owner, store.accounts, { accounts });
  store.accounts.push(...accounts);
  saveStore(store);
}
async function scanRoles(actor, channel) {
  const prefix = '/api/accounts/' + channel + '-login/';
  const started = await req(prefix + 'start', { actor, method:'POST', body:{ confirm:true } });
  assert.equal(started.status,200,JSON.stringify(started.data));
  const id = started.data.id;
  for (let tries = 0; tries < 100; tries++) {
    const status = await req(prefix + 'status?id=' + id, { actor });
    assert.equal(status.status,200,JSON.stringify(status.data));
    if (status.data.phase === 'captured') return { id, prefix, ...status.data };
    await sleep(10);
  }
  assert.fail('扫码角色没有完成离线核验');
}
const ids = async actor => (await req('/api/accounts', { actor })).data.accounts.map(a => a.id);
async function test(label, fn) { await fn();passed++;console.log('通过：' + label); }
async function until(fn, label) { for(let i=0;i<240;i++){if(fn())return;await sleep(50);}assert.fail(label); }
try {
  alpha = await login('alpha');
  const user = await req('/api/system/users', { actor: alpha, method: 'POST', body: { username: 'beta', displayName: '测试乙', role: 'member', password } });assert.equal(user.status, 201);beta = await login('beta');
  await test('既有账号绑定管理员，一名系统用户可添加多个游戏账号，访客独立', async () => {
    assert.deepEqual(await ids(alpha), ['legacy']);assert.deepEqual(await ids(beta), []);assert.deepEqual(await ids(), []);
    seedOwned(alpha.id, [game('a1'), game('a2')]);
    seedOwned(beta.id, [game('b1'), game('b2')]);
    seedOwned(GUEST_OWNER, [game('guest1')]);
    assert.deepEqual(await ids(alpha), ['legacy','a1','a2']);assert.deepEqual(await ids(beta), ['b1','b2']);assert.deepEqual(await ids(), ['guest1']);
    assert.equal(ownership.ownerOf('guest1'), GUEST_OWNER);assert.equal(ownership.ownerOf('a1'), alpha.id);assert.equal(ownership.ownerOf('b1'), beta.id);
  });
  await test('当前选中账号分别持久化，切换甲不改变乙或访客', async () => {
    for(const [actor,id] of [[alpha,'a2'],[beta,'b2'],[undefined,'guest1']])assert.equal((await req('/api/accounts/active',{actor,method:'POST',body:{confirm:true,id}})).status,200);
    assert.equal((await req('/api/accounts',{actor:alpha})).data.activeId,'a2');assert.equal((await req('/api/accounts',{actor:beta})).data.activeId,'b2');
    await req('/api/accounts/active',{actor:alpha,method:'POST',body:{confirm:true,id:'a1'}});
    assert.equal((await req('/api/accounts',{actor:beta})).data.activeId,'b2');
    assert.equal(createAccountOwnership(directory).view(loadStore(),alpha.id).activeId,'a1');
  });
  await test('所有带账号参数的业务路由拒绝跨用户访问，管理员也无旁路', async () => {
    const source=fs.readFileSync(new URL('../src/server.mjs',import.meta.url),'utf8');
    const routes=new Set([...source.matchAll(/['"]((?:GET|POST) \/api\/[^'"\s]+)['"]/g)].map(m=>m[1]));
    for(const route of routes){const [method,p]=route.split(' ');const r=await req(p+'?account=b1',{actor:alpha,method,body:method==='GET'?undefined:{confirm:true}});assert.equal(r.status,403,route);}
    assert.equal((await req('/api/accounts/credential?account=a1&reveal=1',{actor:beta})).status,403);
    assert.equal((await req('/api/accounts/credential?account=a1&reveal=1')).status,403);
    assert.equal(connects,0);console.log('跨用户路由覆盖 '+routes.size+' 条');
  });
  await test('请求体账号ID、批量账号、重复导入及归属伪造不能越权', async () => {
    for(const route of ['active','label','remove'])assert.equal((await req('/api/accounts/'+route,{actor:alpha,method:'POST',body:{confirm:true,id:'b1',label:'篡改'}})).status,403);
    assert.equal((await req('/api/accounts/export',{actor:alpha,method:'POST',body:{id:'b1'}})).status,403);
    assert.equal((await req('/api/gift-codes/candidates?selected=b1',{actor:alpha})).status,403);
    assert.equal((await req('/api/gift-codes/preview',{actor:alpha,method:'POST',body:{accounts:['a1','b1'],codes:'样品码'}})).status,403);
    const privateLibrary = await req('/api/gift-codes/library/manual', {actor:alpha, method:'POST', body:{confirm:true,codes:'测试甲共享码'}});
    assert.equal(privateLibrary.status,200);
    assert.equal(privateLibrary.data.added,1);
    for (const id of ['a1','a2']) {
      const own = await req('/api/gift-codes/candidates?selected='+id, {actor:alpha});
      assert(own.data.candidates.some(row=>row.code==='测试甲共享码'));
    }
    for (const actor of [beta,undefined]) {
      const other = await req('/api/gift-codes/library',{actor});
      assert.equal(other.status,200);
      assert(!other.data.rows.some(([code])=>code==='测试甲共享码'));
    }
    assert.equal((await req('/api/gift-codes/redeem',{actor:alpha,method:'POST',body:{confirm:true,accounts:['a1','b1'],codes:['TEST']}})).status,403);
    const before=fs.readFileSync(path.join(directory,'accounts.json'),'utf8');
    assert.equal((await importGames(beta,[{...game('a1'),ownerUserId:beta.id},game('not-added')])).status,403);
    assert.equal(fs.readFileSync(path.join(directory,'accounts.json'),'utf8'),before);
    assert.equal((await req('/api/accounts/phone-login/save',{actor:beta,method:'POST',body:{confirm:true,id:'foreign-pending'}})).status,403);
    assert.equal((await req('/api/accounts/phone-login/cancel',{actor:beta,method:'POST',body:{id:'foreign-pending'}})).status,403);
    assert.equal((await req('/api/capture/stop',{actor:beta,method:'POST',body:{confirm:true}})).status,403);
    for (const actor of [alpha,beta,undefined])
      assert.equal((await req('/api/capture/start',{actor,method:'POST',body:{confirm:true}})).status,403);
    assert.equal(connects,0);
  });
  await test('礼包核对不登录，兑换入口校验清单与当前草稿一致', async () => {
    const start = connects, payload = {accounts:['a1'],codes:'已核对码'};
    const request = body => ({actor:alpha,method:'POST',body});
    const preview=await req('/api/gift-codes/preview',request(payload));
    assert.equal(preview.status,200,preview.data.error);
    assert.equal(preview.data.items[0].code,payload.codes);
    assert.match(preview.data.quote,/^[a-f0-9]{64}$/);
    const earlier=await req('/api/gift-codes/redeem',request({...payload,confirm:true,codes:'改过的码',quote:preview.data.quote}));
    assert.equal(earlier.status,400,earlier.data.error);
    assert.match(earlier.data.error,/清单已变化/);
    assert.equal(connects,start);
    assert.deepEqual((await req('/api/gift-codes?account=a1',{actor:alpha})).data.rows,[]);
  });
  await test('导出全部、礼包账号列表仅包含自己的多个账号', async () => {
    const exported=await req('/api/accounts/export',{actor:beta,method:'POST',body:{all:true}});
    assert.equal(exported.status,200);assert.deepEqual(exported.data.accounts.map(a=>a.id),['b1','b2']);
    assert.deepEqual((await req('/api/gift-codes/accounts',{actor:alpha})).data.accounts.map(a=>a.id),['legacy','a1','a2']);
    assert.equal((await req('/api/accounts/credential?account=a1&reveal=1',{actor:alpha})).status,200);
  });
  await test('SSE 历史与实时日志不串用户，外部指定账号被拒绝', async () => {
    app.emit(null,'info','alpha-history-private',undefined,alpha.id);app.emit(null,'info','beta-history-private',undefined,beta.id);
    const abort=new AbortController();
    const response=await fetch(base+'/api/events?account=b1',{headers:{cookie:beta.cookie},signal:abort.signal});assert.equal(response.status,200);
    let text='';const drain=(async()=>{try{for await(const b of response.body)text+=new TextDecoder().decode(b);}catch{}})();
    app.emit(app.sessions.get('a1'),'info','alpha-private-message');app.emit(app.sessions.get('b1'),'info','beta-private-message');
    app.emit(null,'info','alpha-global-private',undefined,alpha.id);
    await until(()=>text.includes('beta-private-message'),'自己的日志未到达');abort.abort();await drain;
    assert.ok(!text.includes('alpha-private-message'));assert.ok(!text.includes('alpha-global-private'));assert.ok(!text.includes('alpha-history-private'));assert.ok(text.includes('beta-history-private'));
    assert.equal((await req('/api/events?account=b1',{actor:alpha})).status,403);
  });
  await test('多账号日志按当前系统用户回放和推送，清空只通知同一归属', async () => {
    const bulk = 'a'.repeat(2200);
    for (const id of ['a1', 'a2']) {
      for (let index = 0; index < 350; index++) app.emit(app.sessions.get(id), 'info', `owned-bulk-${id}-${index} ${bulk}`);
    }
    app.emit(app.sessions.get('a1'),'info','owned-a1-history');
    app.emit(app.sessions.get('a2'),'info','owned-a2-history');
    app.emit(app.sessions.get('b1'),'info','foreign-b1-history');
    const abort = new AbortController();
    const response = await fetch(base + '/api/events?scope=owned&account=a1', {
      headers:{ cookie:alpha.cookie }, signal:abort.signal,
    });
    assert.equal(response.status,200);
    let text = '';
    const drain = (async()=>{try{for await(const bytes of response.body)text+=new TextDecoder().decode(bytes);}catch{}})();
    try {
      app.emit(app.sessions.get('b1'),'info','foreign-b1-live');
      app.emit(app.sessions.get('a2'),'info','owned-a2-live');
      await until(()=>text.includes('owned-a2-live'),'非当前账号的实时日志未到达');
      assert.match(text,/owned-bulk-a1-0 /);
      assert.match(text,/owned-bulk-a2-0 /);
      assert.match(text,/owned-a1-history[\s\S]*owned-a2-history[\s\S]*owned-a2-live/);
      assert.doesNotMatch(text,/foreign-b1-/);
      assert.match(text,/"accountName":"a2"/);
      const request = { actor:alpha, method:'POST', body:{confirm:true} };
      assert.equal((await req('/api/logs/clear?account=b1',request)).status,403);
      assert.equal((await req('/api/logs/clear?account=a2',request)).status,200);
      await until(()=>/event: logs-cleared[\s\S]*?"account":"a2"/.test(text),'清空通知没有绑定账号');
      assert(app.sessions.get('a1').log.some(row=>row.message==='owned-a1-history'));
      assert.equal(app.sessions.get('a2').log.length,0);
      assert.equal((await req('/api/logs/clear?scope=system',{...request,actor:beta})).status,403);
      assert.equal((await req('/api/logs/clear?scope=system',request)).status,200);
      const cleared=await req('/api/logs/clear?scope=owned',request);
      assert.equal(cleared.status,200);
      assert(cleared.data.accounts.includes('a1') && cleared.data.accounts.includes('a2') && !cleared.data.accounts.includes('b1'));
      await until(()=>/"accounts":\[[^\n]*"a1"[^\n]*"a2"/.test(text),'全账号清空通知没有绑定归属');
      assert.equal(app.sessions.get('a1').log.length,0);
      assert(app.sessions.get('b1').log.some(row=>row.message==='foreign-b1-history'));
    } finally { abort.abort(); await drain; }
  });
  await test('多账号回放超过 64 KiB 后失去 drain，超时按已收到的游标续读并补齐实时日志', async () => {
    const foreign = app.emit(app.sessions.get('b1'), 'info', 'replay-fixture-foreign');
    const expected = Array.from({length:180}, (_, index) => app.emit(
      app.sessions.get(index % 2 ? 'a1' : 'a2'), 'info', `replay-fixture-${index} ` + 'a'.repeat(640),
    ));
    const readers = [];
    let blockedFrame, blockedAt;
    const blockOnce = (req, res) => {
      if (req.headers['x-fixture-stall'] !== '1') return;
      const write = res.write;
      let bytes = 0;
      res.write = function(chunk, ...args) {
        if (typeof chunk === 'string' && chunk.startsWith('id: ')) {
          if (bytes >= 64 * 1024) {
            blockedFrame = Number(chunk.slice(0, chunk.indexOf('\n')).split(':').at(-1));
            blockedAt = Date.now();
            Object.defineProperty(res, 'writableNeedDrain', { value:true, configurable:true });
            // 模拟这一帧未真正送达、且这个响应后续一直等不到 drain。
            return false;
          }
          bytes += Buffer.byteLength(chunk);
        }
        return write.call(this, chunk, ...args);
      };
    };
    const openLogs = async (actor, account, { cursor, headers = {} } = {}) => {
      const request = new URL('/api/events?scope=owned&account=' + account, base);
      if (cursor) request.searchParams.set('cursor', cursor);
      const abort = new AbortController(), frames = [];
      const read = { abort, frames, closed:false, bytes:0 };
      readers.push(read);
      const response = await fetch(request, { headers:{ cookie:actor.cookie, ...headers }, signal:abort.signal });
      assert.equal(response.status, 200);
      const decoder = new TextDecoder();
      let remainder = '';
      read.finished = (async () => {
        try {
          for await (const chunk of response.body) {
            read.bytes += chunk.byteLength;
            remainder += decoder.decode(chunk, { stream:true });
            let split;
            while ((split = remainder.indexOf('\n\n')) >= 0) {
              const frame = /^id: ([^\n]+)\ndata: (.+)$/.exec(remainder.slice(0, split));
              if (frame) frames.push({ cursor:frame[1], ...JSON.parse(frame[2]) });
              remainder = remainder.slice(split + 2);
            }
          }
        } catch (error) {
          if (!abort.signal.aborted && error.name !== 'TypeError') throw error;
        } finally { read.closed = true; }
      })();
      return read;
    };
    const fixtureIds = read => read.frames.filter(frame => frame.message.startsWith('replay-fixture-')).map(frame => frame.id);
    app.server.prependListener('request', blockOnce);
    try {
      const first = await openLogs(alpha, 'a1', { headers:{ 'x-fixture-stall':'1' } });
      await until(() => blockedFrame, '没有触发缓冲区卡住');
      expected.push(app.emit(app.sessions.get('a2'), 'info', 'replay-fixture-live-during-stall'));
      await until(() => first.closed, '回放卡住后连接没有超时关闭');
      assert(Date.now() - blockedAt < 5000, '回放超时未及时触发');
      assert(first.bytes >= 64 * 1024);
      const lastReceived = first.frames.at(-1);
      assert(lastReceived.id < blockedFrame && !fixtureIds(first).includes(blockedFrame));

      const resumed = await openLogs(alpha, 'a2', {
        cursor:first.frames[0].cursor, headers:{ 'Last-Event-ID':lastReceived.cursor },
      });
      await until(() => resumed.frames.some(frame => frame.id === expected.at(-1).id), '续读没有补齐回放期间产生的日志');
      assert.deepEqual([...fixtureIds(first), ...fixtureIds(resumed)], expected.map(entry => entry.id));
      assert.equal(resumed.frames[0].id, blockedFrame);

      const latestCursor = resumed.frames.at(-1).cursor;
      const rebuilt = await openLogs(alpha, 'a1', { cursor:latestCursor });
      const next = app.emit(app.sessions.get('a1'), 'info', 'replay-fixture-live-after-resume');
      await until(() => rebuilt.frames.some(frame => frame.id === next.id), '重建订阅后未收到实时日志');
      assert.deepEqual(fixtureIds(rebuilt), [next.id]);

      const otherUser = await openLogs(beta, 'b1', { cursor:latestCursor });
      await until(() => otherUser.frames.some(frame => frame.id === foreign.id), '其他用户的游标错误截断了本用户的历史');
      assert.deepEqual(fixtureIds(otherUser), [foreign.id]);
    } finally {
      app.server.off('request', blockOnce);
      for (const read of readers) read.abort.abort();
      await Promise.all(readers.map(read => read.finished));
    }
  });
  await test('轻量事件只发摘要和状态，日志分页、增量、详情及清空沿用账号归属', async () => {
    const clear = id => req('/api/logs/clear?account='+id,{actor:alpha,method:'POST',body:{confirm:true}});
    assert.equal((await clear('a1')).status,200);
    const fullMessage = '隔离日志长详情 ' + '队列样本'.repeat(100);
    const expected = Array.from({length:75},(_,index) => app.emit(app.sessions.get('a1'),index === 0 ? 'warn' : 'info',
      index === 74 ? fullMessage : '分页样本 '+index, {taskKey:'startProduce',...(index === 74 ? {diagnostic:'隔离长诊断'} : {})}));
    app.emit(app.sessions.get('a1'),'info','不显示的等待日志',{waitKey:'fixture'});
    const foreign = app.emit(app.sessions.get('b1'),'error','其他用户的日志');
    const page = (query = '') => req('/api/logs?account=a1'+query,{actor:alpha});
    const first = await page();
    assert.equal(first.status,200);
    assert.equal(first.data.matching,75);
    assert.equal(first.data.items.length,50);
    assert.equal(first.data.items[0].hasDetail,true);
    assert(first.data.items[0].message.length < fullMessage.length);
    assert.equal(first.data.items[0].extra,undefined);
    assert.equal(first.data.items[0].detail,undefined);
    assert.doesNotMatch(JSON.stringify(first.data),/隔离长诊断|其他用户的日志/);
    const older = await page('&before='+encodeURIComponent(first.data.nextBefore));
    assert.equal(older.data.nextBefore,null);
    assert.deepEqual([...first.data.items,...older.data.items].map(row=>row.id),expected.map(row=>row.id).reverse());
    const issues = await page('&issues=1&category=production');
    assert.deepEqual(issues.data.items.map(row=>row.id),[expected[0].id],'异常筛选先于分页');
    assert.equal((await req('/api/logs?account=b1',{actor:alpha})).status,403);
    const ref = id => encodeURIComponent(first.data.context+id);
    const detail = id => req('/api/logs/detail?scope=owned&id='+ref(id),{actor:alpha});
    assert.equal((await detail(foreign.id)).status,404);
    assert.deepEqual((await detail(expected.at(-1).id)).data.items,[{id:expected.at(-1).id,message:fullMessage,detail:'隔离长诊断'}]);
    const incompatible = await req('/api/logs?scope=owned&before='+encodeURIComponent(first.data.nextBefore),{actor:beta});
    assert.equal(incompatible.data.reset,true,'不能跨用户沿用历史游标');

    const abort = new AbortController();
    const response = await fetch(base+'/api/events?scope=owned&view=live&account=a1',{headers:{cookie:alpha.cookie},signal:abort.signal});
    assert.equal(response.status,200);
    let wire = '';
    const drain = (async()=>{try{for await(const chunk of response.body) wire+=new TextDecoder().decode(chunk);}catch{}})();
    try {
      await until(()=>wire.includes('event: log-summary'),'初始角标未到达');
      assert(Buffer.byteLength(wire)<2048);
      assert.doesNotMatch(wire,/^id:|分页样本|隔离长诊断/m);
      app.emit(app.sessions.get('a2'),'info','非当前账号状态变动',{pauseChanged:true,worldUpdated:true});
      const newest = app.emit(app.sessions.get('a1'),'info','本次最新样本',{settingsCopied:true,worldUpdated:true});
      app.emit(app.sessions.get('b1'),'info','其他用户状态变动',{pauseChanged:true});
      await until(()=>wire.includes('"latest":'+newest.id),'新增日志摘要未送达');
      assert.equal((wire.match(/event: log-summary/g)??[]).length,2);
      assert.equal((wire.match(/event: account-status-changed/g)??[]).length,1);
      assert.equal((wire.match(/event: world-updated/g)??[]).length,1);
      assert.match(wire,/event: settings-changed/);
      assert.doesNotMatch(wire,/^id:|本次最新样本|其他用户状态变动/m);
      const delta = await page('&after='+ref(first.data.latest));
      assert.deepEqual(delta.data.items.map(row=>row.id),[newest.id]);
      assert.equal((await clear('a1')).status,200);
      await until(()=>/event: logs-cleared[^]*"account":"a1"/.test(wire),'清空通知未送达');
      assert.deepEqual((await page()).data.items,[]);
      assert.equal((await detail(expected.at(-1).id)).status,404);
    } finally { abort.abort(); await drain; }
  });
  await test('同一用户两个账号与另一用户账号可同时挂机，彼此切换和停止不串号', async () => {
    for(const [actor,id] of [[alpha,'a1'],[alpha,'a2'],[beta,'b1']]){
      assert.equal((await req('/api/accounts/pause?account='+id,{actor,method:'POST',body:{paused:false}})).status,200);
      assert.equal((await req('/api/loop/start?account='+id,{actor,method:'POST',body:{confirm:true,rounds:0,everySeconds:1}})).status,200);
    }
    await until(()=>['a1','a2','b1'].every(id=>app.sessions.get(id)?.loop.completed>=2),'三个账号未同时完成两轮');
    const b=app.sessions.get('b1'),before=b.loop.completed;
    assert.equal((await req('/api/loop/stop?account=b1',{actor:alpha,method:'POST',body:{confirm:true}})).status,403);
    await req('/api/loop/stop?account=a1',{actor:alpha,method:'POST',body:{confirm:true}});
    await until(()=>!app.sessions.get('a1').loop.running&&b.loop.completed>before,'独立停止或持续运行失败');
    assert.equal(app.sessions.get('a2').loop.running,true);assert.equal(b.loop.running,true);
  });
  await test('有游戏账号的系统用户不能直接删除；删除游戏账号不释放给别人', async () => {
    const countsPath='/api/system/users?view=game-counts';
    const counts=async()=>(await req(countsPath,{actor:alpha})).data.counts;
    assert.equal((await req(countsPath,{actor:beta})).status,403);
    const sessionCount=app.sessions.size, before=await counts();
    assert.equal(app.sessions.size,sessionCount);
    assert.equal(before[alphaId].hosting,1);assert.equal(before[beta.id].hosting,1);
    assert.equal(before[beta.id].added,loadStore().accounts.filter(a=>ownership.assignedOwnerOf(a.id)===beta.id).length);
    const blocked=await req('/api/system/users/'+beta.id,{actor:alpha,method:'DELETE',body:{}});
    assert.equal(blocked.status,400);assert.match(blocked.data.error,/正在托管/);
    assert.equal(app.sessions.get('b1').loop.running,true);assert.deepEqual(await counts(),before);
    assert.equal((await req('/api/accounts/remove',{actor:alpha,method:'POST',body:{confirm:true,id:'legacy'}})).status,200);
    assert.equal((await counts())[alphaId].added,before[alphaId].added-1,'删除后的归属保留记录不算已关联');
    assert.equal((await importGames(beta,[game('legacy')])).status,403);
    assert.equal((await importGames(alpha,[game('legacy')])).status,200);
  });
  await test('开启保护后访客不可访问；关闭后也不能看到已绑定账号', async () => {
    await req('/api/system/settings',{actor:alpha,method:'POST',body:{enabled:true}});
    assert.equal((await req('/api/accounts')).status,401);
    await req('/api/system/settings',{actor:alpha,method:'POST',body:{enabled:false}});
    assert.deepEqual(await ids(),['guest1']);assert.deepEqual(await ids(beta),['b1','b2']);
  });
  await test('归属文件损坏或丢失不退回访客共享区', async () => {
    const saved=fs.readFileSync(ownership.file);
    try {
      fs.writeFileSync(ownership.file,'{');assert.equal((await req('/api/accounts',{actor:alpha})).status,503);
      fs.unlinkSync(ownership.file);createAccountOwnership(directory,loadStore().accounts);
      assert.equal((await req('/api/accounts')).status,503);
    } finally {fs.writeFileSync(ownership.file,saved);}
    assert.deepEqual(await ids(beta),['b1','b2']);
  });
  await test('归属文件缺单条时角色不可见，其他角色和显式访客继续可用', async () => {
    const saved = fs.readFileSync(ownership.file);
    try {
      const partial = JSON.parse(saved);
      delete partial.owners.b2;
      fs.writeFileSync(ownership.file,JSON.stringify(partial));
      assert.deepEqual(await ids(beta), ['b1']);
      assert.deepEqual(await ids(), ['guest1']);
      assert.equal((await req('/api/accounts/credential?account=b2&reveal=1',{actor:beta})).status,403);
      assert.equal((await req('/api/accounts/credential?account=b2&reveal=1')).status,403);
      assert.equal((await importGames(beta,[game('b2')])).status,403);
    } finally { fs.writeFileSync(ownership.file,saved); }
  });
  await test('账号备份支持勾选及配置预览，跨用户受限，已有配置须单独确认', async () => {
    const post = (route, body, actor = alpha) => req('/api/accounts/'+route,{actor,method:'POST',body});
    const subset = await post('export',{ids:['a1'],includeSettings:true});
    assert.equal(subset.status,200);
    const backup = subset.data;
    assert.deepEqual(backup.accounts.map(account=>account.id),['a1']);
    assert.equal(backup.accounts[0].automation,undefined);
    assert.equal((await post('export',{ids:['a1','b1']})).status,403);
    const plain = await post('export',{ids:['a1','a2'],includeSettings:false});
    assert.equal(plain.status,200);
    assert(plain.data.accounts.every(account=>!account.settings));
    backup.accounts[0].settings.settings.loop.everySeconds=97;
    const newId='alipay:' + backupCredentialId;
    const newRole=game(backupCredentialId,'待核对备份角色');
    newRole.login.worldId=backupBirthWorld;
    newRole.login.eworldParams.token='unverified-backup-token-only';
    newRole.login.eworldParams.sign='unverified-backup-sign-only';
    backup.accounts.push({...newRole,id:newId,source:'alipay',settings:structuredClone(backup.accounts[0].settings)});
    const before=loadAutomationSettings('a1'), accountFile=fs.readFileSync(path.join(directory,'accounts.json'),'utf8');
    const preview = () => post('import',{preview:true,backup});
    const apply = (token,restoreIds=[]) => post('import',{confirm:true,backup,previewToken:token,restoreIds});
    const first = await preview();
    assert.equal(first.status,200);
    assert.deepEqual(first.data.rows.map(row=>[row.id,row.existing,row.confirmRestore]),[['a1',true,true],[newId,false,false]]);
    assert.doesNotMatch(JSON.stringify(first.data),/fixture-token|fixture-sign/);
    assert.equal(fs.readFileSync(path.join(directory,'accounts.json'),'utf8'),accountFile);
    assert.equal(loadAutomationSettings(newId).revision,0);
    assert.equal((await post('import',{preview:true,backup},beta)).status,403);
    assert.equal((await post('import',{confirm:true,backup})).status,400);
    assert.deepEqual((await apply(first.data.previewToken)).data,{added:1,skipped:1,settingsRestored:0});
    assert.equal(loadAutomationSettings('a1').revision,before.revision);
    assert.equal(loadAutomationSettings(newId).revision,0);
    assert.equal(ownership.ownerOf(newId),null);
    assert.equal(loadStore().accounts.some(row=>row.id===newId),false);
    assert.doesNotMatch(fs.readFileSync(path.join(directory,'accounts.json'),'utf8'),/unverified-backup-(token|sign)/);
    assert((await req('/api/accounts',{actor:alpha})).data.pendingAccounts.some(row=>row.label===newRole.label));
    assert(!(await req('/api/accounts',{actor:beta})).data.pendingAccounts.some(row=>row.label===newRole.label));
    assert.equal((await req('/api/accounts/credential?account='+newId+'&reveal=1',{actor:alpha})).status,403);
    assert.equal((await importGames(beta,[{...newRole,id:newId,source:'alipay'}])).status,200);
    const verified = await scanRoles(alpha,'alipay');
    assert.equal(verified.roles.length,1);
    const reply = await req(verified.prefix+'save', { actor:alpha, method:'POST',
      body:{ confirm:true,id:verified.id,role:verified.roles[0].id } });
    assert.equal(reply.status,200,JSON.stringify(reply.data));
    assert.equal(loadAutomationSettings(newId).settings.loop.everySeconds,97);
    assert.equal(ownership.ownerOf(newId),alpha.id);
    assert.equal(loadStore().accounts.find(row=>row.id===newId).source,'alipay');
    assert.equal(loadStore().accounts.find(row=>row.id===newId).roleId,backupRoleId);
    assert.equal(loadStore().accounts.find(row=>row.id===newId).login.eworldParams.token,'fixture-token');
    assert.equal((await importGames(beta,[{...newRole,id:newId,source:'alipay'}])).status,403);
    const stale = await preview();
    saveAutomationSettings('a1',before.settings,{revision:before.revision});
    assert.equal((await apply(stale.data.previewToken,['a1'])).status,400);
    const fresh = await preview();
    assert.deepEqual((await apply(fresh.data.previewToken,['a1'])).data,{added:0,skipped:2,settingsRestored:1});
    assert.equal(loadAutomationSettings('a1').settings.loop.everySeconds,97);
  });
  await test('服务端回包确认同一真实角色时禁止异主跨渠道登记', async () => {
    const conflicted = await scanRoles(beta,'wechat');
    assert.deepEqual(conflicted.roles,[]);
    assert.doesNotMatch(JSON.stringify(conflicted),/隔离核验角色|fixture-token|fixture-sign/);
    assert.equal(ownership.ownerOf('backup-role-other-channel'),null);
    assert.equal(loadStore().accounts.some(row=>row.id==='backup-role-other-channel'),false);
  });
  await test('已确认角色的归属缺失或与身份索引冲突时，既不自动转移也不影响其他角色', async () => {
    const id = 'alipay:' + backupCredentialId;
    const proof = { roleId:backupRoleId, bornWorldId:String(backupBirthWorld) };
    assert.deepEqual(ownership.confirmedRoleOf(id),proof);
    const saved = fs.readFileSync(ownership.file);
    try {
      for (const wrongOwner of [undefined,beta.id]) {
        const partial = JSON.parse(saved);
        if (wrongOwner) partial.owners[id] = wrongOwner;
        else delete partial.owners[id];
        fs.writeFileSync(ownership.file,JSON.stringify(partial));
        assert.equal(ownership.confirmedRoleOf(id),null);
        assert.throws(()=>ownership.roleAccount(proof,beta.id),{status:403});
        assert.throws(()=>ownership.roleAccount(proof,alpha.id),{status:403});
        assert.deepEqual(await ids(alpha),['a1','a2']);
        assert.deepEqual(await ids(beta),['b1','b2']);
        assert.deepEqual(await ids(),['guest1']);
      }
    } finally { fs.writeFileSync(ownership.file,saved); }
  });
  await test('重新连接回包必须匹配已保存身份，旧档案没有角色编号时也适用', async () => {
    const id = 'alipay:' + backupCredentialId;
    const originalStore = loadStore(), legacy = structuredClone(originalStore);
    delete legacy.accounts.find(row=>row.id===id).roleId;
    saveStore(legacy);
    const connect = GameClient.prototype.connect, send = GameClient.prototype.send;
    const rejected = [];
    try {
      let changedPlayer;
      GameClient.prototype.connect = async function (login) {
        const response = await connect.call(this,login);
        if (login?.eworldParams?.openId !== backupCredentialId) return response;
        rejected.push(this);
        return { ...response,playerInfo:{ ...response.playerInfo,...changedPlayer } };
      };
      GameClient.prototype.send = function (name, body) {
        assert(!rejected.includes(this),'角色不匹配的连接不能发送游戏请求');
        return send.call(this,name,body);
      };
      for (const player of [{ playerId:'9007199254740998',bornWorldId:undefined },{ bornWorldId:9007 }]) {
        changedPlayer = player;
        const result = await req('/api/connect?account='+id,{actor:alpha,method:'POST',body:{}});
        assert.equal(result.status,400,JSON.stringify(result.data));
        assert.match(result.data.error,/角色.*不一致/);
        assert.equal(app.sessions.get(id).player,null);
      }
      assert(rejected.every(client=>!connected.has(client)));
      assert.deepEqual(ownership.confirmedRoleOf(id),{ roleId:backupRoleId,bornWorldId:String(backupBirthWorld) });
    } finally {
      GameClient.prototype.connect = connect;
      GameClient.prototype.send = send;
      saveStore(originalStore);
    }
  });
  await test('复制角色配置只覆盖本用户勾选的角色，旧预览和写入失败均保留原记录', async () => {
    const source = 'copy-source', targets = ['copy-target', 'copy-fresh'];
    const now = Math.floor(Date.now()/1000);
    const roles = [source, ...targets].map((id, i) => ({
      ...game(id, '账号 ' + (i+1)),
      lastSeen:{ nickname:'角色 ' + (i+1), worldId:2002006000+i, at:new Date().toISOString() },
    }));
    seedOwned(alpha.id, roles.map(role=>({ ...role,automation:{ ...role.automation,paused:true } })));
    await ids(alpha);
    const sourceSettings = loadAutomationSettings(source).settings;
    sourceSettings.loop.everySeconds = 83;
    sourceSettings.factory.keepStock = 23;
    sourceSettings.reconnect.enabled = true;
    sourceSettings.reconnect.intervalMinutes = 7;
    sourceSettings.lineups.presets = [{ id:'test-lineup', name:'复制预设',
      formation:{ presetId:1, heroPositions:[{ heroId:'小布', pos:{ x:0, y:0 } }], petUid:'0' } }];
    sourceSettings.lineups.mainlinePresetId = 'test-lineup';
    const assignment = {
      worldId:'2002006001', playerId:'21', guildId:'301', scenarioId:1, startTime:now-1, endTime:now+3600, expiresAt:(now+3600)*1000,
      fleets:{ '1远征船':{ direction:'defence', cityId:3, cityName:'测试城市' } },
    };
    const savedSource = saveAutomationSettings(source, sourceSettings, { revision:0,
      cityWarAssignment:{ ...assignment, worldId:'2002006000', playerId:'20' } });
    const originalTarget = loadAutomationSettings(targets[0]).settings;
    saveAutomationSettings(targets[0], originalTarget, { revision:0, cityWarAssignment:assignment });
    assert.equal((await req('/api/gift-codes/automatic?account='+source, {
      actor:alpha, method:'POST', body:{ confirm:true, enabled:true },
    })).status, 200);
    const route = '/api/accounts/copy-settings?account=' + source;
    const files = [path.join(directory,'accounts.json'), settingsFile(), settingsFile()+'.saved.json', path.join(directory,'gift-code-auto.json')];
    const snapshot = () => files.map(file => fs.readFileSync(file,'utf8'));
    const preview = async () => {
      const response = await req(route, { actor:alpha });
      assert.equal(response.status, 200);
      assert.equal(response.data.source.role, '角色 1');
      assert(!response.data.targets.some(row => row.id === source || row.id === 'b1'));
      assert.doesNotMatch(JSON.stringify(response.data), /fixture-token|fixture-sign|test-lineup/);
      return { confirm:true, sourceVersion:response.data.source.version,
        targets:targets.map(id => {
          const { version } = response.data.targets.find(row => row.id === id);
          assert(version);
          return { id, version };
        }) };
    };
    const apply = body => req(route, { actor:alpha, method:'POST', body });
    const connectedBefore = connects;
    let previous = snapshot();
    const stale = await preview();
    assert.deepEqual(snapshot(), previous, '预览只读');
    assert.equal((await apply({ ...stale, confirm:false })).status, 400);
    assert.equal((await apply({ ...stale, targets:[stale.targets[0], { id:'b1', version:'fake' }] })).status, 403);
    assert.deepEqual(snapshot(), previous);
    saveAutomationSettings(targets[0], originalTarget, { revision:1 });
    previous = snapshot();
    assert.equal((await apply(stale)).status, 400);
    assert.deepEqual(snapshot(), previous, '目标变化时任何一份配置都未覆盖');

    const payload = await preview();
    const rename = fs.renameSync;
    try {
      fs.renameSync = (sourcePath, destination) => {
        if (destination === settingsFile()) throw new Error('模拟批量配置保存失败');
        return rename(sourcePath, destination);
      };
      assert.equal((await apply(payload)).status, 400);
    } finally { fs.renameSync = rename; }
    assert.deepEqual(snapshot(), previous, '游戏配置落盘失败时回退兑换开关和保存索引');

    const applied = await apply(payload);
    assert.deepEqual(applied.data, { copied:2, ids:targets, pending:0 });
    assert.equal(connects, connectedBefore);
    assert.equal(fs.readFileSync(files[0],'utf8'), previous[0], '账号角色、凭证及托管状态未改写');
    assert.deepEqual(loadAutomationSettings(source), savedSource);
    for (const id of targets) {
      assert.deepEqual(loadAutomationSettings(id).settings, savedSource.settings);
      assert.deepEqual(app.sessions.get(id).preferences, savedSource.settings);
      assert.equal(app.sessions.get(id).paused, true);
    }
    assert.deepEqual(loadAutomationSettings(targets[0]).cityWarAssignment, assignment);
    assert.equal(loadAutomationSettings(targets[1]).cityWarAssignment, undefined);
    const gift = await req('/api/gift-codes/accounts', { actor:alpha });
    assert.deepEqual(gift.data.accounts.filter(row => row.automatic).map(row => row.id), [source, ...targets]);
  });
  await test('按模块复制逐角色预览真实差异，只改所选参数，旧选择和旧版本都不能提交', async () => {
    const source = 'copy-source', targetIds = ['copy-target', 'copy-fresh'];
    const changeRules = id => [{ id, itemId:'招募卡', quantity:id + 1 }];
    const sourceEntry = loadAutomationSettings(source);
    Object.assign(sourceEntry.settings.shopSweep.arena, { enabled:true, times:[1320], budgets:{ ARENA_POINT:8000 }, rules:changeRules(8) });
    saveAutomationSettings(source, sourceEntry.settings, {revision:sourceEntry.revision});
    const originals = targetIds.map((id,i) => {
      const prev = loadAutomationSettings(id);
      Object.assign(prev.settings.shopSweep.arena, { enabled:Boolean(i), times:[70+i], budgets:{ ARENA_POINT:200+i }, rules:changeRules(2+i) });
      prev.settings.resources.allowDiamonds = false;
      prev.settings.resources.diamondDailyLimit = 300+i;
      prev.settings.lineups.presets = []; prev.settings.lineups.mainlinePresetId = '';
      prev.settings.reconnect.intervalMinutes = 15+i;
      return saveAutomationSettings(id,prev.settings,{revision:prev.revision});
    });
    await req('/api/gift-codes/automatic?account='+targetIds[0], {actor:alpha,method:'POST',body:{confirm:true,enabled:false}});
    const route = '/api/accounts/copy-settings?account=' + source;
    const post = body => req(route,{actor:alpha,method:'POST',body});
    const payload = async () => {
      const { data } = await req(route,{actor:alpha});
      assert(data.fields.includes('shopSweep.arena.rules') && !data.fields.includes('shopSweep.arena'));
      return {mode:'fields',fields:['shopSweep.arena.rules'],sourceVersion:data.source.version,
        targets:targetIds.map(id=>({id,version:data.targets.find(row=>row.id===id).version}))};
    };
    const baseline = () => [settingsFile(),path.join(directory,'gift-code-auto.json')].map(file=>fs.readFileSync(file,'utf8'));
    let body = await payload(), prev = baseline();
    const connectsBefore = connects;
    const dry = await post({...body,preview:true});
    assert.equal(dry.status,200,dry.data.error);
    for (const [i, row] of dry.data.targets.entries()) {
      assert.equal(row.id,targetIds[i]);
      assert.deepEqual(row.changes,[{key:body.fields[0],before:changeRules(2+i),after:changeRules(8)}]);
    }
    assert.deepEqual(baseline(),prev);
    assert.equal((await post({...body,confirm:true})).status,400);
    assert.equal((await post({...body,fields:['shopSweep.arena.budgets'],confirm:true,previewKey:dry.data.previewKey})).status,400);
    assert.equal((await post({sourceVersion:body.sourceVersion,targets:body.targets,confirm:true,previewKey:dry.data.previewKey})).status,400);
    assert.equal((await post({...body,fields:['__proto__.unsafe'],preview:true})).status,400);
    assert.equal((await post({...body,targets:[{id:'b1',version:'unowned'}],preview:true})).status,403);
    assert.deepEqual(baseline(),prev);
    saveAutomationSettings(targetIds[1],originals[1].settings,{revision:originals[1].revision});
    prev = baseline();
    assert.equal((await post({...body,confirm:true,previewKey:dry.data.previewKey})).status,400);
    assert.deepEqual(baseline(),prev);
    const outdated = await payload(), validated = await post({...outdated,preview:true});
    const latestSource = loadAutomationSettings(source);
    saveAutomationSettings(source,latestSource.settings,{revision:latestSource.revision});
    prev=baseline();
    assert.equal((await post({...outdated,confirm:true,previewKey:validated.data.previewKey})).status,400);
    assert.deepEqual(baseline(),prev);
    body = await payload();
    const fresh = await post({...body,preview:true});
    const saved = await post({...body,previewKey:fresh.data.previewKey,confirm:true});
    assert.equal(saved.status,200,saved.data.error);
    assert.deepEqual(saved.data.ids,targetIds);
    for (const [i,id] of targetIds.entries()) {
      const expected = structuredClone(originals[i].settings);
      expected.shopSweep.arena.rules = changeRules(8);
      assert.deepEqual(loadAutomationSettings(id).settings,expected);
    }
    assert.equal(baseline()[1],prev[1],'模块复制保留各自的自动兑换设置');
    const noChange = await payload(), noChanges = await post({...noChange,preview:true});
    assert(noChanges.data.targets.every(row=>row.changes.length===0));
    prev=baseline();
    assert.equal((await post({...noChange,confirm:true,previewKey:noChanges.data.previewKey})).data.copied,0);
    assert.deepEqual(baseline(),prev);
    assert.equal(connects,connectsBefore);
  });
  await test('配置快照按角色隔离，只写历史并返回可载入的草稿', async () => {
    const read = () => req('/api/settings?account=a1', {actor:alpha});
    const before = (await read()).data;
    const draft = structuredClone(before.settings); draft.loop.everySeconds += 1;
    const route = '/api/settings/history?account=a1';
    const saved = await req(route, {actor:alpha, method:'POST', body:{confirm:true,name:'测试快照',settings:draft}});
    assert.equal(saved.status,200,saved.data.error);
    assert.equal((await req(route,{actor:alpha})).data.entries[0].name,'测试快照');
    assert.deepEqual((await req('/api/settings/history?account=a2',{actor:alpha})).data.entries,[]);
    assert.equal((await req(route,{actor:beta})).status,403);
    const preview = (await req(route+'&id='+saved.data.id,{actor:alpha})).data;
    assert.equal(preview.settings.loop.everySeconds,draft.loop.everySeconds);
    assert.equal((await read()).data.revision,before.revision);
    assert.equal((await read()).data.settings.loop.everySeconds,before.settings.loop.everySeconds);
  });

  await test('合服后的两角色各存原入口，切换先暂停旧角色，备份可识别两份配置', async () => {
    const id = 'linked-roles-fixture', worlds = [9011,9012,9014];
    const players = ['9007199254740993','9007199254740994','9007199254740995'];
    const originalConnect = GameClient.prototype.connect, originalRequest = GameClient.prototype.request;
    GameClient.prototype.connect = async function (login) {
      if (login?.eworldParams?.openId !== id) return originalConnect.call(this, login);
      const entry = profileWorld({login}) || worlds[0], index = worlds.indexOf(entry);
      assert(index >= 0);
      this.fixtureRole = index;
      connects++; connected.add(this);
      return { playerInfo:{ playerId:players[index], bornWorldId:entry, worldId:9013, level:17, nickname:'角色' + index } };
    };
    GameClient.prototype.request = async function (name) {
      if (name !== 'GameWorldListRequest' || !Number.isInteger(this.fixtureRole)) return originalRequest.call(this,name);
      return { latestGroupId:5, recentWorlds:worlds.map((worldId,index) =>
        ({ worldId, roleInfo:{ id:players[index], worldId:9013, level:17, nickname:'角色' + index } })) };
    };
    const post = (url, body) => req(url,{actor:alpha,method:'POST',body:{confirm:true,...body}});
    try {
      seedOwned(alpha.id,[game(id,'原角色')]);
      const first = await post('/api/accounts/pause?account='+id,{paused:false,start:true});
      assert.equal(first.status,200,first.data.error);
      const list = await req('/api/worlds?account='+id,{actor:alpha});
      assert.equal(list.status,200,list.data.error);
      assert.deepEqual(list.data.recentWorlds.map(row=>[row.worldId,row.saved]),[[9011,true],[9012,false],[9014,false]]);
      const before = loadStore();
      assert.equal((await post('/api/worlds/add-role?account='+id,{worldIds:[9012,9999]})).status,400);
      assert.deepEqual(loadStore(),before,'批量包含无效区服时不保存任何角色');
      const batch = await post('/api/worlds/add-role?account='+id,{worldIds:[9012,9014]});
      assert.equal(batch.status,200,batch.data.error);
      assert.equal(batch.data.createdCount,2);
      assert.equal(batch.data.accounts.length,2);
      const added = await post('/api/worlds/add-role?account='+id,{worldId:9012});
      assert.equal(added.status,200,added.data.error);
      const target = added.data.account.id, stored = loadStore().accounts;
      assert(target.startsWith('role:'));
      assert.equal(profileWorld(stored.find(row=>row.id===id)),9011);
      assert.equal(profileWorld(stored.find(row=>row.id===target)),9012);
      assert.equal(stored.find(row=>row.id===target).automation.paused,true);
      assert.equal(stored.find(row=>row.id===batch.data.accounts[1].id).automation.paused,true);
      assert.equal(app.sessions.get(id).loop.running,true);
      const { settings:targetSettings, revision, baseRevision } = (await req('/api/settings?account='+target,{actor:alpha})).data;
      targetSettings.schedule.mail = true;
      const saved = await post('/api/settings?account='+target,{settings:targetSettings,revision,baseRevision});
      assert.equal(saved.status,200,saved.data.error);
      const noSwitch = await post('/api/accounts/pause?account='+target,{paused:false,start:true});
      assert.equal(noSwitch.status,400);
      assert.match(noSwitch.data.error,/同一登录账号|同一个登录账号/);
      assert.equal(app.sessions.get(id).loop.running,true);
      const switched = await post('/api/accounts/pause?account='+target,{paused:false,start:true,switchRole:true});
      assert.equal(switched.status,200,switched.data.error);
      assert.equal(app.sessions.get(id).paused,true);
      assert.equal(app.sessions.get(id).loop.running,false);
      assert.equal(app.sessions.get(target).player.playerId,players[1]);
      assert.equal(app.sessions.get(target).loop.running,true);
      const profiles = readBackupAccounts({version:1,accounts:stored.filter(row=>[id,target].includes(row.id))});
      assert.deepEqual(profiles.map(row=>[row.id,profileWorld(row)]),[[id,9011],[target,9012]]);
      await post('/api/accounts/pause?account='+target,{paused:true});
    } finally {
      GameClient.prototype.connect = originalConnect;
      GameClient.prototype.request = originalRequest;
    }
  });
  await test('中断的跨文件归属提交按账号档案恢复，其他角色不受影响', async () => {
    const betaIds = await ids(beta);
    for (const published of [false,true]) {
      const store = loadStore();
      const account = game('interrupted-' + published);
      const proof = { id:account.id, bornWorldId:'9081', roleId:published ? '9081002' : '9081001' };
      assert.throws(() => ownership.commit({ ids:[account.id], owner:alpha.id, existing:store.accounts, accounts:[account],
        proofs:[proof], publish() {
          if (published) saveStore({ ...store, accounts:[...store.accounts, account] });
          throw Error('模拟提交中断');
        } }), /模拟提交中断/);
      assert.equal(ownership.ownerOf(account.id),null);
      assert.deepEqual(await ids(beta),betaIds);
      createAccountOwnership(directory).recover(() => loadStore().accounts);
      assert.equal(ownership.ownerOf(account.id),published ? alpha.id : null);
      if (!published) ownership.assertClaim([account.id], beta.id, loadStore().accounts, { accounts:[account], proofs:[proof] });
      assert.deepEqual(await ids(beta),betaIds);
    }
  });
} finally {
  app.server.closeAllConnections();await app.close();
  const target=fs.realpathSync(directory),root=fs.realpathSync(os.tmpdir());
  if(path.dirname(target)!==root||!path.basename(target).startsWith('cw-ownership-'))throw Error('临时目录边界不匹配');
  fs.rmSync(target,{recursive:true,force:true});
}
console.log('账号归属专项 '+passed+'/'+passed+' 通过；游戏请求全部使用离线客户端');
