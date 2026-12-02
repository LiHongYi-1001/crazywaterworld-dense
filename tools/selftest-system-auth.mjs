import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { once } from 'node:events';
import { ADMIN_SETUP_MINUTES, initializeAdmin, issueAdminSetupCode, openAuthStore, REMEMBER_LOGIN_DAYS } from '../src/system-auth-store.mjs';
import { createSystemAuth } from '../src/system-auth.mjs';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-system-auth-'));
process.env.CW_DATA_DIR = directory;
fs.writeFileSync(path.join(directory, 'accounts.json'), JSON.stringify({ version: 1, activeId: 'fixture', accounts: [
  { id: 'fixture', label: '隔离账号', url: 'ws://127.0.0.1:1', login: {}, automation: { enabled: false, paused: false } },
] }));
const originalAccounts = fs.readFileSync(path.join(directory, 'accounts.json'), 'utf8');
const { createAccountOwnership, GUEST_OWNER } = await import('../src/account-ownership.mjs');
createAccountOwnership(directory).bindLegacy('fixture', GUEST_OWNER);
const { GameClient } = await import('../src/client.mjs');
let connects = 0; const originalConnect = GameClient.prototype.connect;
GameClient.prototype.connect = async () => { connects++; throw Error('测试禁止连接游戏'); };
const { createConsole } = await import('../src/server.mjs');
let captureRecord = null, recoveries = 0;
const app = createConsole({ port: 0, captureRecovery: {
  inspect: () => captureRecord ?? { pending: false },
  async recover(id, check) { check(); assert.equal(id, captureRecord.id); recoveries++; captureRecord = null; },
} }); const base = await app.listen();
const password = 'Only-for-auth-tests-901!';
let passed = 0, admin, member;
async function test(name, action) { await action(); passed++; console.log('通过：' + name); }
async function request(route, { method = 'GET', session, body, origin = base, csrf = true, target = base, extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders };
  if (session) headers.cookie = session.cookie;
  if (method !== 'GET') {
    if (origin !== null) headers.origin = origin;
    headers['content-type'] = 'application/json';
    if (session && csrf) headers['x-system-csrf'] = session.csrf;
  }
  const res = await fetch(target + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await res.text();let data;try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, headers: res.headers, data };
}
async function login(username, target = base, remember = false) {
  const r = await request('/api/auth/login', { method: 'POST', body: { username, password, ...(remember ? {remember:true} : {}) }, target, origin: target });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  return { cookie: r.headers.get('set-cookie').split(';')[0], csrf: r.data.csrf, id: r.data.user.id };
}
async function stream(session) {
  const abort = new AbortController();
  const response = await fetch(base + '/api/events?account=fixture', { headers: session ? { cookie: session.cookie } : {}, signal: abort.signal });
  assert.equal(response.status, 200);
  const reader = response.body.getReader(); let text = '';
  const ended = (async () => { for (;;) { const chunk = await reader.read(); if (chunk.done) return text; text += new TextDecoder().decode(chunk.value); } })();
  return { ended, abort };
}
async function endsWithAuth(stream) {
  const timeout = setTimeout(() => stream.abort.abort(), 2500);
  try { assert.match(await stream.ended, /auth-required/); } finally { clearTimeout(timeout); stream.abort.abort(); }
}
try {
  await test('认证文件只在版本变化时重读，调用方修改副本不影响缓存', () => {
    const fixture = openAuthStore(path.join(directory,'file-cache-fixture'));
    const readFile = fs.readFileSync;
    let reads = 0;
    fs.readFileSync = function(file, ...args) {
      if (file === fixture.file) reads++;
      return readFile.call(this,file,...args);
    };
    try {
      const view = fixture.read();
      view.audit.push({action:'修改返回值'});
      assert.deepEqual(fixture.read().audit,[]);
      assert.equal(reads,1);
      fixture.update(data => { data.audit.push({at:new Date(0).toISOString(), actor:'fixture', action:'替换文件', target:''}); });
      assert.equal(fixture.read().audit[0].action,'替换文件');
      assert.equal(reads,3);
    } finally { fs.readFileSync = readFile; }
  });
  await test('默认关闭，业务可访问，系统管理仍需要登录，游戏账号不变', async () => {
    const status = await request('/api/auth/status');assert.equal(status.data.enabled, false);assert.equal(status.data.initialized, false);
    assert.equal((await request('/')).status, 200);
    assert.equal((await request('/api/accounts')).status, 200);
    assert.equal((await request('/system')).status, 303);
    assert.equal((await request('/api/system/users')).status, 401);
    assert.equal(fs.readFileSync(path.join(directory, 'accounts.json'), 'utf8'), originalAccounts);
  });
  await test('网页首次设置校验地址和一次性设置码，并发请求只创建一位管理员', async () => {
    const route = '/api/auth/bootstrap';
    const submit = (setupCode, options = {}) => request(route, {
      method:'POST', body:{ username:'admin', password, passwordConfirm:password, setupCode }, ...options,
    });
    assert.equal((await request('/api/auth/status')).data.canInitialize, false);
    const anonymous = await request(route);
    assert.equal(anonymous.status, 405);
    assert.equal(anonymous.data.token, undefined);
    assert.equal((await submit()).status, 403);
    const oldCode = issueAdminSetupCode(directory, base).code;
    const { code } = issueAdminSetupCode(directory, base + '/');
    const authFile = path.join(directory, 'system-auth.json');
    assert.equal(fs.readFileSync(authFile, 'utf8').includes(code), false);
    assert.equal((await request('/api/auth/status')).data.canInitialize, true);
    assert.equal((await submit(oldCode)).status, 403);
    const denied = await submit(code, { origin:'http://other.invalid', extraHeaders:{ 'x-forwarded-host': new URL(base).host } });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.has('set-cookie'), false);
    const results = await Promise.all([submit(code), submit(code)]);
    assert.deepEqual(results.map(result => result.status).sort((a, b) => a - b), [201, 409]);
    assert.equal((await request('/api/auth/status')).data.enabled, false);
    assert.equal((await submit(code)).status, 409);
    assert.throws(() => issueAdminSetupCode(directory, base), { status:409 });
    assert.equal(openAuthStore(directory).read().setupGrant, undefined);
    assert.ok(!fs.readFileSync(authFile, 'utf8').includes(password));
    assert.equal((await request('/api/system/users', { method: 'POST', body: { username: 'intruder' } })).status, 401);
    admin = await login('admin');
    assert.equal((await request('/api/system/users', { session: admin })).data.users.length, 1);
  });
  await test('穿透或 HTTPS 反代只认登记地址，过期码、转发头和跨站请求不能建立管理会话', async () => {
    const fixture = path.join(directory, 'proxied-setup');
    let now = Date.now();
    const clock = () => now, origin = 'https://console.example.test:8443';
    const auth = createSystemAuth(fixture, { now:clock });
    const server = http.createServer((req, res) => { void auth.intercept(req, res).then(done => { if (!done) res.end('ok'); }); });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const target = 'http://127.0.0.1:' + server.address().port;
    const post = (route, body, options = {}) => request(route, { method:'POST', target, origin, body, ...options });
    const bootstrap = '/api/auth/bootstrap', body = { username:'proxy-admin', password, passwordConfirm:password };
    try {
      const stale = issueAdminSetupCode(fixture, origin, clock).code;
      now += ADMIN_SETUP_MINUTES * 60_000;
      assert.equal((await request('/api/auth/status', { target })).data.canInitialize, false);
      assert.equal((await post(bootstrap, { ...body, setupCode:stale })).status, 403);
      const { code } = issueAdminSetupCode(fixture, origin, clock);
      assert.equal((await post(bootstrap, { ...body, setupCode:code }, { origin:target })).status, 403);
      assert.equal((await post(bootstrap, { ...body, setupCode:code }, { extraHeaders:{ 'sec-fetch-site':'same-site' } })).status, 403);
      assert.equal((await post(bootstrap, { ...body, setupCode:code, passwordConfirm:'different' })).status, 400);
      assert.equal((await post(bootstrap, { ...body, setupCode:code })).status, 201);
      const loginRoute = '/api/auth/login', loginBody = { username:body.username, password };
      assert.equal((await post(loginRoute, loginBody, { origin:'https://other.invalid', extraHeaders:{ 'x-forwarded-proto':'https', 'x-forwarded-host':'other.invalid' } })).status, 403);
      assert.equal((await post(loginRoute, loginBody, { origin, extraHeaders:{ 'sec-fetch-site':'cross-site' } })).status, 403);
      const signed = await post(loginRoute, loginBody, { extraHeaders:{ 'sec-fetch-site':'same-origin' } });
      assert.equal(signed.status, 200);
      assert.match(signed.headers.get('set-cookie'), /HttpOnly; SameSite=Strict;.*; Secure$/);
      const session = { cookie:signed.headers.get('set-cookie').split(';')[0], csrf:signed.data.csrf };
      const settings = '/api/system/settings';
      assert.equal((await post(settings, { enabled:true }, { session, csrf:false })).status, 403);
      assert.equal((await post(settings, { enabled:true }, { session })).status, 200);
      const logout = await post('/api/auth/logout', {}, { session });
      assert.equal(logout.status, 200);
      assert.match(logout.headers.get('set-cookie'), /Max-Age=0; Secure$/);
    } finally { auth.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  });
  await test('终端可直接创建管理员并登记外部地址，已发出的网页设置码失效', async () => {
    const fixture = path.join(directory, 'terminal-setup'), origin = 'https://console.example.test';
    assert.throws(() => issueAdminSetupCode(fixture, origin + '/login'), { status:400 });
    issueAdminSetupCode(fixture, 'http://localhost:17323');
    await initializeAdmin(fixture, 'terminal-admin', password, false, { publicOrigin:origin });
    const data = openAuthStore(fixture).read();
    assert.equal(data.enabled, false);
    assert.equal(data.publicOrigin, origin);
    assert.equal(data.setupGrant, undefined);
    assert.deepEqual(data.users.map(u => [u.username, u.role]), [['terminal-admin', 'admin']]);
  });
  await test('系统登录兼容缺少 Origin 的同源页面，并拒绝相冲突的来源', async () => {
    const route = '/api/auth/login', body = { username:'admin', password };
    const fromLogin = { referer:base+'/login?next=%2Fsystem' };
    const matched = await request(route, { method:'POST', origin:null, extraHeaders:fromLogin, body });
    assert.equal(matched.status, 200, JSON.stringify(matched.data));
    const session = { cookie:matched.headers.get('set-cookie').split(';')[0], csrf:matched.data.csrf };

    for (const [origin, extraHeaders] of [
      ['null', fromLogin],
      ['http://other.invalid', fromLogin],
      [base + '/login', fromLogin],
      [base + ', http://other.invalid', fromLogin],
      [null, {}],
      [null, { referer:'http://other.invalid/login' }],
      [null, { referer:base.replace(/^http:/,'https:')+'/login' }],
      [null, { referer:base+'/login', 'sec-fetch-site':'cross-site' }],
    ]) {
      const denied = await request(route, { method:'POST', origin, extraHeaders, body });
      assert.equal(denied.status, 403, JSON.stringify({ origin, extraHeaders }));
      assert.equal(denied.headers.has('set-cookie'), false);
    }
    const write = { method:'POST', session, origin:null, extraHeaders:{ referer:base+'/' }, body:{} };
    assert.equal((await request('/api/auth/logout', { ...write, csrf:false })).status, 403);
    assert.equal((await request('/api/auth/logout', write)).status, 200);
  });
  await test('登录使用规范化后的主机和端口比较来源', async () => {
    const signIn = headers => new Promise((resolve, reject) => {
      const req = http.request(base+'/api/auth/login', {
        method:'POST', headers:{ 'content-type':'application/json', ...headers },
      }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject);
      req.end(JSON.stringify({ username:'admin', password }));
    });
    assert.equal(await signIn({ host:'Console.LAN:80', origin:'http://console.lan' }), 200);
    assert.equal(await signIn({ host:'Console.LAN:80', origin:'http://console.lan:81' }), 403);
    assert.equal(await signIn({ host:'127.0.0.1:17323', origin:'http://console.lan',
      'x-forwarded-host':'console.lan' }), 403);
  });
  await test('登录保护关闭时仍校验已登录写操作，撤销会话不能按访客继续写', async () => {
    const route = '/api/accounts/active', body = { id: 'fixture', confirm: true };
    assert.equal((await request('/api/auth/status')).data.enabled, false);
    const source = await request(route, { method: 'POST', session: admin, origin: 'http://other.invalid', body });
    assert.equal(source.status, 403);
    assert.match(source.data.error, /请求来源不匹配/);
    const csrf = await request(route, { method: 'POST', session: admin, csrf: false, body });
    assert.equal(csrf.status, 403);
    assert.match(csrf.data.error, /登录校验已失效/);
    const expired = await login('admin');
    assert.equal((await request('/api/auth/logout', { method: 'POST', session: expired, body: {} })).status, 200);
    assert.equal((await request(route, { method: 'POST', session: expired, body })).status, 401);
    assert.equal((await request(route, { method: 'POST', body })).status, 200);
  });
  await test('开启即时生效，已建立匿名日志流关闭', async () => {
    const anonymous = await stream();
    assert.equal((await request('/api/system/settings', { method: 'POST', session: admin, body: { enabled: true } })).status, 200);
    await endsWithAuth(anonymous);
  });
  await test('穷举业务路由：匿名页面和全部接口在业务执行前拦截', async () => {
    const source = fs.readFileSync(new URL('../src/server.mjs', import.meta.url), 'utf8');
    const routes = new Set([...source.matchAll(/['"]((?:GET|POST|PATCH|DELETE) \/api\/[^'"\s]+)['"]/g)].map(m => m[1]));
    for (const extra of ['GET /api/art/icon/example', 'GET /api/art/atlas/test/a.png', 'GET /api/future-module', 'POST /api/future-module']) routes.add(extra);
    for (const route of routes) {
      const [method, url] = route.split(' ');
      assert.equal((await request(url, { method, body: method === 'GET' ? undefined : { confirm: true } })).status, 401, route);
    }
    assert.equal((await request('/')).status, 303);
    assert.equal((await request('/any-future-page')).status, 303);
    assert.equal(connects, 0); console.log('覆盖业务路由：' + routes.size + ' 条');
  });
  await test('同源和CSRF检查；合法管理员可访问，普通用户不能管理', async () => {
    assert.equal((await request('/api/system/settings', { method: 'POST', session: admin, csrf: false, body: { enabled: false } })).status, 403);
    assert.equal((await request('/api/system/settings', { method: 'POST', session: admin, origin: 'http://other.invalid', body: { enabled: false } })).status, 403);
    assert.equal((await request('/api/accounts/active', { method: 'POST', session: admin, csrf: false, body: { id: 'fixture', confirm: true } })).status, 403);
    assert.equal((await request('/api/accounts', { session: admin })).status, 200);
    const added = await request('/api/system/users', { method: 'POST', session: admin, body: { username: 'member', displayName: '测试用户', password, role: 'member' } });
    assert.equal(added.status, 201); member = await login('member');
    createAccountOwnership(directory).bindLegacy('fixture', member.id);
    assert.equal((await request('/api/accounts', { session: member })).status, 200);
    assert.equal((await request('/api/system/users', { session: member })).status, 403);
    assert.equal((await request('/api/system/settings', { method: 'POST', session: member, body: { enabled: false } })).status, 403);
    const management = await request('/system', { session: member });
    assert.equal(management.status, 303);assert.equal(management.headers.get('location'), '/#tab-general');
  });
  await test('创建用户可省略显示名称，编辑时保留旧名称', async () => {
    const added = await request('/api/system/users', { method:'POST', session:admin, body:{username:'Plain-User',password,role:'member'} });
    assert.equal(added.status,201);
    assert.equal(added.data.user.username,'plain-user');
    assert.equal(added.data.user.displayName,'plain-user');
    const edited = await request('/api/system/users/'+member.id, { method:'PATCH', session:admin, body:{role:'member',enabled:true} });
    assert.equal(edited.status,200);
    const users = (await request('/api/system/users', {session:admin})).data.users;
    assert.equal(users.find(user=>user.id===member.id).displayName,'测试用户');
    member = await login('member');
  });
  await test('采集恢复只开放给发起用户或管理员，并要求确认', async () => {
    captureRecord = { pending: true, recoverable: true, owner: admin.id, id: 'prior-run' };
    assert.equal((await request('/api/capture', { session: member })).data.recovery.recoverable, false);
    assert.equal((await request('/api/capture', { session: admin })).data.recovery.recoverable, true);
    assert.equal((await request('/api/capture/recover', { method: 'POST', session: member, body: { confirm: true } })).status, 403);
    assert.equal((await request('/api/capture/recover', { method: 'POST', session: admin, body: {} })).status, 400);
    assert.equal(recoveries, 0);
    captureRecord.owner = member.id;
    assert.equal((await request('/api/capture/recover', { method: 'POST', session: member, body: { confirm: true } })).status, 200);
    assert.equal(recoveries, 1);
    captureRecord = { pending: true, recoverable: true, owner: member.id, id: 'abnormal-run' };
    assert.equal((await request('/api/capture/recover', { method: 'POST', session: admin, body: { confirm: true } })).status, 200);
    assert.equal(recoveries, 2);
  });
  await test('用户日志清理限管理员并要求确认，不改系统用户或游戏账号', async () => {
    const before = openAuthStore(directory).read();assert.ok(before.audit.length > 0);
    assert.equal((await request('/api/system/audit/clear', { method: 'POST', body: { confirm: true } })).status, 401);
    assert.equal((await request('/api/system/audit/clear', { method: 'POST', session: member, body: { confirm: true } })).status, 403);
    assert.equal((await request('/api/system/audit/clear', { method: 'POST', session: admin, csrf: false, body: { confirm: true } })).status, 403);
    assert.equal((await request('/api/system/audit/clear', { method: 'POST', session: admin, body: {} })).status, 400);
    const cleared = await request('/api/system/audit/clear', { method: 'POST', session: admin, body: { confirm: true } });
    assert.equal(cleared.status, 200);assert.equal(cleared.data.removed, before.audit.length);
    assert.deepEqual((await request('/api/system/audit', { session: admin })).data.entries, []);
    assert.deepEqual(openAuthStore(directory).read().users, before.users);
    assert.equal(fs.readFileSync(path.join(directory, 'accounts.json'), 'utf8'), originalAccounts);
  });
  await test('排队操作执行前重新认证：撤销会话后不连接游戏', async () => {
    const session = app.sessions.get('fixture');let release;session.queueTail = new Promise(resolve => { release = resolve; });
    const pending = request('/api/world/run', { method: 'POST', session: member, body: { confirm: true } });
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal((await request('/api/system/users/' + member.id + '/revoke', { method: 'POST', session: admin, body: {} })).status, 200);
    release(); assert.equal((await pending).status, 401);assert.equal(connects, 0);
  });
  await test('强制退出关闭已登录日志流；禁用、密码重置使所有设备失效', async () => {
    member = await login('member');const second = await login('member');const events = await stream(member);
    await request('/api/system/users/' + member.id + '/revoke', { method: 'POST', session: admin, body: {} });await endsWithAuth(events);
    assert.equal((await request('/api/accounts', { session: second })).status, 401);
    member = await login('member');
    await request('/api/system/users/' + member.id, { method: 'PATCH', session: admin, body: { enabled: false } });
    assert.equal((await request('/api/accounts', { session: member })).status, 401);
    assert.equal((await request('/api/auth/login', { method: 'POST', body: { username: 'member', password } })).status, 401);
    await request('/api/system/users/' + member.id, { method: 'PATCH', session: admin, body: { enabled: true } });member = await login('member');
    await request('/api/system/users/' + member.id, { method: 'PATCH', session: admin, body: { password } });
    assert.equal((await request('/api/accounts', { session: member })).status, 401);
  });
  await test('最后管理员不可禁用、降级或删除；关闭保护仍限制用户管理', async () => {
    for (const options of [{ method: 'PATCH', body: { enabled: false } }, { method: 'PATCH', body: { role: 'member' } }, { method: 'DELETE', body: {} }]) {
      assert.equal((await request('/api/system/users/' + admin.id, { ...options, session: admin })).status, 400);
    }
    await request('/api/system/settings', { method: 'POST', session: admin, body: { enabled: false } });
    assert.equal((await request('/api/accounts')).status, 200);
    assert.equal((await request('/api/system/users')).status, 401);
    await request('/api/system/settings', { method: 'POST', session: admin, body: { enabled: true } });
  });
  await test('本人改密和退出失效；管理员本机恢复使旧会话失效', async () => {
    const remembered = await login('member', base, true);
    member = await login('member');
    assert.equal((await request('/api/auth/password', { method: 'POST', session: member, body: { currentPassword: password, password } })).status, 200);
    assert.equal((await request('/api/accounts', { session: member })).status, 401);
    assert.equal((await request('/api/accounts', { session: remembered })).status, 401);
    member = await login('member');await request('/api/auth/logout', { method: 'POST', session: member, body: {} });
    assert.equal((await request('/api/accounts', { session: member })).status, 401);
    await initializeAdmin(directory, 'admin', password, true);
    assert.equal((await request('/api/accounts', { session: admin })).status, 401);admin = await login('admin');
  });
  await test('认证文件损坏或丢失时失败关闭，不降级免登录', async () => {
    const file = path.join(directory, 'system-auth.json'), saved = fs.readFileSync(file);
    fs.writeFileSync(file, '{');assert.equal((await request('/api/auth/status')).status, 503);assert.equal((await request('/api/accounts')).status, 503);
    fs.unlinkSync(file);openAuthStore(directory);assert.equal((await request('/api/accounts')).status, 503);
    fs.writeFileSync(file, saved);assert.equal((await request('/api/accounts')).status, 401);
  });
  await test('会话绝对到期与重建认证实例失效', async () => {
    let now = Date.now();const auth = createSystemAuth(directory, { now: () => now });
    const server = http.createServer((req, res) => { void auth.intercept(req, res).then(done => { if (!done) res.end('ok'); }); });
    server.listen(0, '127.0.0.1');await once(server, 'listening');const target = 'http://127.0.0.1:' + server.address().port;
    try {
      const s = await login('admin', target);assert.equal((await request('/api/accounts', { target, session: s })).status, 200);
      now += 12 * 3600000 + 1;assert.equal((await request('/api/accounts', { target, session: s })).status, 401);
      assert.equal((await request('/api/accounts', { target, session: admin })).status, 401);
    } finally { auth.close();server.closeAllConnections();await new Promise(resolve => server.close(resolve)); }
  });
  await test('延迟授权绑定到发起设备，退出只撤销该会话', async () => {
    const auth = createSystemAuth(directory), captures = [], revoked = [];
    const server = http.createServer((req, res) => {
      void auth.intercept(req, res).then(done => {
        if (done) return;
        return auth.run(req, res, () => {
          const permit = auth.captureSession();
          const index = captures.push(permit) - 1;
          permit.onRevoke(() => revoked.push(index));
          res.end('ok');
        });
      }).catch(error => auth.reject(req, res, error));
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const target = 'http://127.0.0.1:' + server.address().port;
    try {
      const a = await login('admin', target, true), b = await login('admin', target, true);
      for (const session of [a, b])
        assert.equal((await request('/fixture-auth-task', { method: 'POST', target, origin: target, session, body: {} })).status, 200);
      assert.equal(captures[0].owner, captures[1].owner);
      assert.notEqual(captures[0].key, captures[1].key);
      assert.equal((await request('/api/auth/logout', { method: 'POST', target, origin: target, session: a, body: {} })).status, 200);
      assert.throws(captures[0].check, { status: 401 });
      assert.doesNotThrow(captures[1].check);
      assert.deepEqual(revoked, [0]);
      auth.close();
      assert.throws(captures[1].check, { status: 401 });
      assert.deepEqual(revoked, [0, 1]);
    } finally { auth.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  });
  await test('记住密码跨认证实例有效，退出及取消记住可撤销，期限绝对到期', async () => {
    let now = Date.now(), auth = createSystemAuth(directory, {now:() => now});
    const server = http.createServer((req,res) => { void auth.intercept(req,res).then(done => { if (!done) res.end('ok'); }); });
    server.listen(0,'127.0.0.1'); await once(server,'listening');
    const target = 'http://127.0.0.1:' + server.address().port;
    const age = REMEMBER_LOGIN_DAYS * 86400;
    const signIn = (remember, session) => request('/api/auth/login', {
      method:'POST', body:{username:'admin',password,remember}, session, target, origin:target,
    });
    const readSession = response => ({cookie:response.headers.get('set-cookie').split(';')[0],csrf:response.data.csrf});
    try {
      const loginReply = await signIn(true);
      assert.equal(loginReply.status,200);
      assert.match(loginReply.headers.get('set-cookie'),new RegExp('HttpOnly; SameSite=Strict; Max-Age=' + age));
      assert.equal(loginReply.data.expiresAt - now, age * 1000);
      const original = readSession(loginReply);
      const file = fs.readFileSync(path.join(directory,'system-remember-sessions.json'),'utf8');
      assert(!file.includes(original.cookie.split('=')[1]) && !file.includes(password) && !file.includes(original.csrf));

      auth.close(); auth = createSystemAuth(directory,{now:() => now});
      const restored = await request('/api/auth/status',{target,session:original});
      assert.equal(restored.data.authenticated,true);
      assert.equal(restored.data.expiresAt,loginReply.data.expiresAt);
      assert.equal(restored.data.csrf,original.csrf);
      assert.equal((await request('/api/auth/logout',{method:'POST',target,origin:target,session:original,csrf:false,body:{}})).status,403);
      const logout = await request('/api/auth/logout',{method:'POST',target,origin:target,session:original,body:{}});
      assert.equal(logout.status,200);
      assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
      assert.equal((await request('/api/accounts',{session:original})).status,401);

      const remembered = readSession(await signIn(true));
      const normal = await signIn(false, remembered);
      assert.equal(normal.status,200);
      assert.match(normal.headers.get('set-cookie'),/Max-Age=43200/);
      assert.equal((await request('/api/accounts',{target,session:remembered})).status,401);

      const expires = readSession(await signIn(true));
      now += age * 1000 + 1;
      assert.equal((await request('/api/accounts',{target,session:expires})).status,401);
    } finally { auth.close();server.closeAllConnections();await new Promise(resolve => server.close(resolve)); }
  });
  await test('错误登录限流且不泄露用户存在性', async () => {
    for (let i = 0; i < 8; i++) assert.equal((await request('/api/auth/login', { method: 'POST', body: { username: 'missing', password } })).status, 401);
    assert.equal((await request('/api/auth/login', { method: 'POST', body: { username: 'missing', password } })).status, 429);
    assert.equal(connects, 0);assert.equal(fs.readFileSync(path.join(directory, 'accounts.json'), 'utf8'), originalAccounts);
  });
} finally {
  GameClient.prototype.connect = originalConnect;app.server.closeAllConnections();await app.close();
  const target = fs.realpathSync(directory), root = fs.realpathSync(os.tmpdir());
  if (path.dirname(target) !== root || !path.basename(target).startsWith('cw-system-auth-')) throw Error('测试清理目录不匹配');
  fs.rmSync(target, { recursive: true, force: true });
}
console.log('系统登录专项 ' + passed + '/' + passed + ' 通过；真实游戏连接 0 次');
