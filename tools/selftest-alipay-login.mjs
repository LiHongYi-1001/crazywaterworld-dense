import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createCodec } from '../src/codec.mjs';
import { createAlipayLogin } from '../src/alipay-login.mjs';
import { DEFAULT_GATEWAY, GameClient } from '../src/client.mjs';
import { initializeAdmin, openAuthStore } from '../src/system-auth-store.mjs';
import { exactAutomationId } from '../src/automation-policy.mjs';

const credentials = {
  source: 'alipay', url: DEFAULT_GATEWAY,
  login: { eworldParams: {openId: 'fixture-same-channel-id', token: 'fixture-private-token', sign: 'fixture-private-sign', timestamp: 1794890000}, worldId: 0 },
};
const qr = 'data:image/png;base64,ZmFrZQ==';
const qrResponse = {
  url: () => 'https://webgwmobiler.alipay.com/gameauth/com.alipay.gameauth.common.facade.service.GameCenterPcAuthFacade/getLoginToken',
  json: async () => ({success:true, data:{qrCode:{token:'fixture-scan-token',url:'fixture-not-a-real-code'}}}),
};
const scannerProtocol = { LoginRequest: { encode: (value, writer) => writer.string(JSON.stringify(value)), decode: reader => JSON.parse(reader.string()) } };

async function testScanner() {
  const protocol = scannerProtocol;
  const context = new EventEmitter(), browser = new EventEmitter();
  let page, closed = 0, origin = 'https://www.wanyiwan.top/game/fkssj', time = Date.now();
  context.newPage = async () => {
    page = new EventEmitter();
    page.url = () => origin;
    page.goto = async () => context.emit('response', { ...qrResponse, frame: () => ({page: () => page}) });
    page.locator = () => ({ first: () => ({waitFor: async () => {}}) });
    page.waitForFunction = async () => ({jsonValue: async () => qr, dispose: async () => {}});
    page.getByText = page.getByRole = () => ({ waitFor: async () => { throw Error('没有设备状态提示'); } });
    return page;
  };
  browser.newContext = async () => context;
  context.close = async () => {};
  browser.close = async () => { closed++; };
  const login = createAlipayLogin({ protocol, launch: async () => browser, now: () => time });
  const frame = Buffer.from(createCodec(protocol).encode('LoginRequest', 1, credentials.login));
  const send = url => {
    const socket = new EventEmitter();
    socket.url = () => url;
    page.emit('websocket', socket);
    socket.emit('framesent', {payload:frame});
  };
  try {
    const state = await login.start();
    assert.equal(state.phase, 'waiting');
    assert.equal(state.qrImage, qr);
    send(DEFAULT_GATEWAY);
    assert.equal(login.status(state.id).phase, 'waiting');
    context.emit('response', {
      url: () => qrResponse.url().replace('getLoginToken', 'loginForPc'),
      json: async () => ({success:true, data:{token:'fixture-confirmed',userId:'fixture-user'}}),
      frame: () => ({page: () => page}),
    });
    await delay(0);
    assert.equal(login.status(state.id).phase, 'authorizing');
    send('wss://fixture.invalid/ws');
    origin = 'https://fixture.invalid/game';
    send(DEFAULT_GATEWAY);
    assert.equal(login.status(state.id).phase, 'authorizing');
    origin = 'https://www.wanyiwan.top/game/fkssj';
    send(DEFAULT_GATEWAY);
    const captured = login.status(state.id);
    assert.equal(captured.phase, 'captured');
    assert.equal(captured.qrImage, null);
    assert.doesNotMatch(JSON.stringify(captured), /fixture-private/);
    assert.deepEqual(login.takeCredential(state.id).login, credentials.login);
    assert.equal(login.takeCredential(state.id).loginFrameHex, undefined);
    await delay(0);
    assert.equal(closed, 1);
    time = captured.expiresAt + 1;
    assert.equal(login.status(state.id).phase, 'expired');
    assert.throws(() => login.takeCredential(state.id));
  } finally { await login.close(); }
  console.log('通过：扫码控制器限制游戏页和网关，读取后关闭浏览器，过期清除登录结果');
}

async function testDevicePrompt(mode) {
  const context = new EventEmitter(), browser = new EventEmitter(), page = new EventEmitter();
  const rowClicks = [];
  let ordinaryConfirms = 0, removalConfirms = 0, ambiguous = false;
  function oldDevice(label, login) {
    const checkbox = { checked:false };
    const fields = { name:label, time:login, remain:'剩余时间：2 天' };
    return {
      checkbox, getClientRects:() => [{}],
      querySelector(selector) {
        if (selector === 'input[type="checkbox"]') return checkbox;
        const field = /^\[class\^="([a-z]+)-"\]$/.exec(selector)?.[1];
        return field ? { textContent:fields[field] } : null;
      },
      async click() {
        checkbox.checked = !checkbox.checked;
        rowClicks.push(label);
      },
    };
  }
  const rows = [oldDevice('演练旧浏览器一', '登录：2026-11-30 09:00'), oldDevice('演练旧浏览器二', '登录：2026-11-30 16:00')];
  const limit = { waitFor:async () => { if (mode === 'normal') throw Error('没有设备上限提示'); }, isVisible:async () => mode !== 'normal' };
  const modal = {
    locator: () => ({ elementHandles:async () => rows.slice() }),
    async evaluate(read, args) {
      return read({ isConnected:true, getClientRects:() => [{}], querySelectorAll:() => rows }, args);
    },
    getByRole(role, { name, exact }) {
      assert.equal(role, 'button');
      assert.equal(name, '确认移除并登录');
      assert.equal(exact, true);
      return { elementHandle:async () => ({
        isVisible:async () => true,
        isEnabled:async () => rows.some(row => row.checkbox.checked),
        async click() {
          removalConfirms++;
          if (ambiguous) throw Error('提交结果未知');
        },
      }) };
    },
  };
  page.getByText = text => { assert.equal(text, '登录设备数量已达上限'); return limit; };
  page.getByRole = (role, { name }) => {
    assert.equal(role, 'button');
    assert.equal(name, '确认登录');
    return {
      waitFor:async () => { if (mode !== 'normal') throw Error('没有普通登录确认'); },
      click:async () => { ordinaryConfirms++; },
    };
  };
  page.locator = selector => {
    if (selector === 'canvas') return { first:() => ({ waitFor:async () => {} }) };
    assert.equal(selector, '[class^="modalWrap-"], [class*=" modalWrap-"]');
    return { filter:({has}) => { assert.equal(has, limit); return modal; } };
  };
  page.url = () => 'https://www.wanyiwan.top/game/fkssj';
  const frameContext = () => ({ page:() => page });
  page.goto = async () => context.emit('response', { ...qrResponse, frame:frameContext });
  page.waitForFunction = async () => ({ jsonValue:async () => qr, dispose:async () => {} });
  context.newPage = async () => page;
  context.close = browser.close = async () => {};
  browser.newContext = async () => context;
  const login = createAlipayLogin({ protocol:scannerProtocol, launch:async () => browser });
  try {
    const { id } = await login.start();
    context.emit('response', {
      url: () => qrResponse.url().replace('getLoginToken', 'loginForPc'),
      json: async () => ({ success:true, data:{ token:'fixture-confirmed', userId:'fixture-user' } }),
      frame: frameContext,
    });
    await delay(0);
    if (mode === 'normal') {
      assert.equal(login.status(id).phase, 'authorizing');
      assert.equal(ordinaryConfirms, 1);
      assert.equal(removalConfirms, 0);
      assert.deepEqual(rowClicks, []);
      return;
    }
    const waiting = login.status(id);
    assert.equal(waiting.phase, 'devices');
    assert.deepEqual(waiting.devices.map(row=>Object.keys(row).sort()), [['detail','id','label'], ['detail','id','label']]);
    assert.equal(new Set(waiting.devices.map(device=>device.id)).size, 2);
    assert.equal(waiting.qrImage, null);
    assert.equal(removalConfirms, 0);
    assert.deepEqual(rowClicks, []);
    const [first, second] = waiting.devices.map(device=>device.id);
    for (const ids of [[], [first,first], ['unrelated']]) await assert.rejects(login.removeDevices(id, ids));
    rows.reverse();
    await assert.rejects(login.removeDevices(id, [first]), /已失效/);
    rows.reverse();
    assert.deepEqual(rowClicks, []);
    await assert.rejects(login.removeDevices(id, [first], { check() {
      if (rows.some(row=>row.checkbox.checked)) throw Error('会话已撤销');
    } }), /会话已撤销/);
    assert.equal(removalConfirms, 0);
    assert.equal(login.status(id).phase, 'devices');
    ambiguous = mode === 'uncertain';
    const result = await login.removeDevices(id, [second]);
    assert.deepEqual(rows.map(row=>row.checkbox.checked), [false,true]);
    assert.equal(removalConfirms, 1);
    await assert.rejects(login.removeDevices(id, [second]), /已失效/);
    assert.equal(removalConfirms, 1);
    if (ambiguous) {
      assert.equal(result.phase, 'error');
      assert.match(result.error, /未能确认移除设备并登录的结果/);
      return;
    }
    assert.equal(result.id, id);
    assert.equal(result.phase, 'authorizing');
    const socket = new EventEmitter();
    socket.url = () => DEFAULT_GATEWAY;
    page.emit('websocket', socket);
    socket.emit('framesent', { payload:Buffer.from(createCodec(scannerProtocol).encode('LoginRequest', 1, credentials.login)) });
    assert.equal(login.status(id).phase, 'captured');
    assert.deepEqual(login.takeCredential(id).login, credentials.login);
  } finally { await login.close(); }
}

await testScanner();
for (const mode of ['normal','full','uncertain']) await testDevicePrompt(mode);
console.log('通过：常规扫码自动确认，满额时只接受同一会话明确勾选的设备，选择陈旧或授权撤销时不提交，结果不明时不重发');

{
  const browser = new EventEmitter(), context = new EventEmitter();
  let pageRequested, finishPage, launches = 0, closes = 0;
  const requested = new Promise(resolve => { pageRequested = resolve; });
  const stalledPage = new Promise((resolve, reject) => { finishPage = reject; });
  context.newPage = () => { pageRequested(); return stalledPage; };
  context.close = async () => {};
  browser.newContext = async () => context;
  browser.close = async () => { closes++; };
  const login = createAlipayLogin({ protocol:scannerProtocol, launch:async () => {
    if (++launches > 1) throw Error('测试在启动第二个浏览器时结束');
    return browser;
  } });
  try {
    const first = login.start();
    await requested;
    const { id } = login.status();
    await login.cancel(id);
    assert.equal(closes,1);
    const next = await Promise.race([login.start(), delay(1000, null)]);
    assert.equal(launches,2);
    assert(next && next.id !== id);
    assert.equal((await first).phase,'cancelled');
  } finally {
    finishPage(Error('测试结束'));
    await login.close();
  }
  console.log('通过：取消扫码时未返回的新建网页请求不会阻塞后续扫码');
}
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-alipay-login-'));
process.env.CW_DATA_DIR = directory;
const password = 'Local-fixture-only-2026';
await initializeAdmin(directory, 'alpha', password);
const scanFixtureAuth = openAuthStore(directory), scanFixtureLimits = scanFixtureAuth.resourceLimits();
// 同一个隔离用户在四种登录流程中累计关联五个测试角色。
scanFixtureAuth.update(data => { data.resourceLimits = {...scanFixtureLimits,accountsPerUser:5}; });
const { loadStore, saveStore } = await import('../src/accounts.mjs');
const { createAccountOwnership } = await import('../src/account-ownership.mjs');
const { createConsole } = await import('../src/server.mjs');
const { createWechatLogin } = await import('../src/wechat-login.mjs');
const { defaultSettings, loadAutomationSettings, saveAutomationSettings } = await import('../src/automation-settings.mjs');
const controllers = [];
let gameConnections = 0, roleReads = 0;
let holdRoleRead;
function fixtureRoles(openId) {
  const channel = ['fixture-same-channel-id', 'fixture-previous-douyin', 'fixture-previous-wechat', 'fixture-app'].indexOf(openId);
  assert.notEqual(channel, -1);
  const world = 2002001001 + channel * 10, role = 111 + channel * 10;
  return [
    {worldId:world, roleInfo:{ id:role, worldId:world + 1, nickname:'演练合服角色', level:21, power:3000 }},
    {worldId:world + 2, roleInfo:{ id:role + 1, worldId:world + 2, nickname:'演练另一区服', level:11, power:1000 }},
  ];
}
GameClient.prototype.connect = async function (login) {
  gameConnections++;
  this.fixtureOpenId = login.eworldParams.openId;
  const [first] = fixtureRoles(this.fixtureOpenId);
  return { playerInfo:{ ...first.roleInfo, bornWorldId:first.worldId } };
};
GameClient.prototype.request = async function (name) {
  assert.equal(name, 'GameWorldListRequest');
  roleReads++;
  if (holdRoleRead) await holdRoleRead;
  return {recentWorlds:fixtureRoles(this.fixtureOpenId)};
};
GameClient.prototype.stop = function () {};
saveStore({version:1,activeId:null,accounts:[]});
function scanFixture(currentCredential) {
  const state = {id:'scan-' + controllers.length, phase:'cancelled', expiresAt:Date.now() + 60000};
  const delegate = {
    state, status: () => ({...state, qrImage:state.phase === 'waiting' ? qr : null}),
    async start() { state.phase = 'waiting'; return this.status(); },
    async cancel() { state.phase = 'cancelled'; },
    async verifyInline(id, { input, frame, frameId, viewerId, viewClosed }, check) {
      assert.equal(id,state.id);
      check();
      this.verificationInput = input;
      this.verificationOptions = { frame, frameId, viewerId, viewClosed };
      return state.phase === 'verifying' ? { active:true,frame:'data:image/jpeg;base64,YQ==' } : { active:false };
    },
    async removeDevices(id, deviceIds, { check }) {
      assert.equal(id, state.id);
      assert.equal(state.phase, 'devices');
      check();
      this.removedDevices = [...deviceIds];
      state.devices = undefined;
      state.phase = 'authorizing';
      return this.status();
    },
    takeCredential() { assert.equal(state.phase, 'captured'); return structuredClone(currentCredential); },
    async close() { state.phase = 'cancelled'; },
  };
  controllers.push(delegate);
  return delegate;
}
const douyinCredential = { ...credentials, source:'douyin', login:{ ...credentials.login, eworldParams:{
  ...credentials.login.eworldParams, openId:'fixture-previous-douyin', token:'fixture-private-new-douyin',
} } };
const wechatCredential = { ...credentials, source:'wechat', login:{ ...credentials.login, eworldParams:{
  ...credentials.login.eworldParams, openId:'fixture-previous-wechat', token:'fixture-private-new-wechat',
} } };
const phoneCredential = { ...credentials, source:'phone', login:{ ...credentials.login, eworldParams:{
  ...credentials.login.eworldParams, openId:'fixture-app',
} } };
let wechatPhase = 'waiting', qrClosed = 0;
const app = createConsole({ port:0, alipayLoginFactory:() => scanFixture(credentials), douyinLoginFactory:() => scanFixture(douyinCredential),
  phoneLoginFactory:() => ({
    loginWithPassword:async () => ({}), gameLogin:async () => ({}), credential:() => structuredClone(phoneCredential),
  }),
  wechatLoginFactory:() => createWechatLogin({ pollDelayMs:5,
    createQr:async () => ({ qrImage:qr, expiresAt:Date.now()+60_000, identityKey:'fixture-device',
      poll:async () => ({ phase:wechatPhase }), getLoginBuffer:async () => 'fixture-buffer', close:() => { qrClosed++; } }),
    getCode:async buffer => { assert.equal(buffer, 'fixture-buffer'); return 'fixture-code'; },
    exchange:async code => { assert.equal(code, 'fixture-code'); return wechatCredential; },
  }),
});
const base = await app.listen(), prefix = '/api/accounts/alipay-login/';
async function request(actor, route, body) {
  const headers = {origin:base, 'content-type':'application/json'};
  if (actor) Object.assign(headers, {cookie:actor.cookie, 'x-system-csrf':actor.csrf});
  const response = await fetch(base + route, {headers, method:body === undefined ? 'GET' : 'POST', body:JSON.stringify(body)});
  return { status:response.status, data:await response.json(), headers:response.headers };
}
async function login(username) {
  const result = await request(null, '/api/auth/login', {username, password});
  assert.equal(result.status, 200);
  return {id:result.data.user.id, cookie:result.headers.get('set-cookie').split(';')[0], csrf:result.data.csrf};
}
function seedOwned(actor, account) {
  const [first] = fixtureRoles(account.login.eworldParams.openId);
  const verified = { ...account, roleId:String(first.roleInfo.id), login:{ ...account.login, worldId:first.worldId },
    automation:{ enabled:false, paused:true, optInDefaults:true } };
  const store = loadStore();
  createAccountOwnership(directory).claim([verified.id], actor.id, store.accounts, {
    accounts:[verified], proofs:[{ id:verified.id, roleId:verified.roleId, bornWorldId:String(first.worldId) }],
  });
  store.accounts.push(verified);
  saveStore(store);
}
try {
  const alpha = await login('alpha');
  const created = await request(alpha, '/api/system/users', {username:'beta', displayName:'隔离用户', role:'member', password});
  assert.equal(created.status, 201);
  const beta = await login('beta');
  const alphaSecond = await login('alpha');
  const started = await request(alpha, prefix+'start', {confirm:true});
  assert.equal(started.status, 200);
  const id = started.data.id;
  assert.equal((await request(beta, prefix+'status?id='+id)).status, 403);
  assert.equal((await request(beta, prefix+'cancel', {id})).status, 403);
  assert.equal((await request(beta, prefix+'save', {id,role:'forged',confirm:true})).status, 403);
  assert.equal((await request(alphaSecond, prefix+'status?id='+id)).status, 403);
  assert.equal((await request(alphaSecond, prefix+'cancel', {id})).status, 403);
  assert.equal((await request(alphaSecond, prefix+'save', {id,role:'forged',confirm:true})).status, 403);
  assert.equal(gameConnections, 0);
  console.log('通过：另一用户和同用户的第二会话均不能读取、取消或保存原扫码会话');

  const alipayFixture = controllers[0];
  const devices = [
    { id:'fixture-old-edge', label:'Edge · 示例电脑', detail:'登录：测试时间' },
    { id:'fixture-old-chrome', label:'Chrome · 示例电脑', detail:'登录：另一测试时间' },
  ];
  alipayFixture.state.phase = 'devices';
  alipayFixture.state.devices = devices;
  assert.deepEqual((await request(alpha, prefix+'status?id='+id)).data.devices,devices);
  assert.equal((await request(alphaSecond, prefix+'status?id='+id)).status,403);
  const validSelection = { id, deviceIds:[devices[1].id], confirm:true };
  for (const actor of [beta,alphaSecond]) assert.equal((await request(actor, prefix+'devices',validSelection)).status,403);
  assert.equal((await request(null, prefix+'devices',validSelection)).status,401);
  assert.equal((await request(alpha, prefix+'devices',{ ...validSelection,confirm:false })).status,400);
  for (const deviceIds of [[],['old'],[devices[0].id,devices[0].id]])
    assert.equal((await request(alpha, prefix+'devices',{ ...validSelection,deviceIds })).status,400);
  assert.equal(alipayFixture.removedDevices,undefined);
  const resumed = await request(alpha, prefix+'devices',validSelection);
  assert.equal(resumed.status,200,resumed.data.error);
  assert.equal(resumed.data.id,id);
  assert.equal(resumed.data.phase,'authorizing');
  assert.deepEqual(alipayFixture.removedDevices,validSelection.deviceIds);
  assert.equal((await request(alpha, prefix+'devices',validSelection)).status,409);
  assert.equal(gameConnections,0);
  assert.deepEqual(loadStore().accounts,[]);
  console.log('通过：仅原扫码会话可确认退出所选设备，继续原会话且重复提交不再退出设备');

  alipayFixture.state.phase = 'captured';
  const first = await request(alpha, prefix+'status?id='+id);
  assert.equal(first.status, 200);
  let ready;
  for (let tries = 0; tries < 10; tries++) {
    ready = (await request(alpha, prefix+'status?id='+id)).data;
    if (ready.phase === 'captured') break;
    await delay(10);
  }
  assert.equal(ready.phase, 'captured');
  assert.equal(ready.roles.length, 2);
  assert.equal(ready.roles[0].merged, true);
  assert.doesNotMatch(JSON.stringify(ready), /fixture-private|fixture-same-channel-id/);
  assert.equal(roleReads, 1);
  assert.deepEqual(loadStore().accounts, []);
  const backupId = 'alipay:' + credentials.login.eworldParams.openId;
  const imported = await request(alpha, '/api/accounts/import', {
    confirm:true, backup:{ version:1, accounts:[{ ...credentials, id:backupId, label:'支付宝待确认备注',
      login:{ ...credentials.login, worldId:2002001001 } }] },
  });
  assert.equal(imported.status, 200, imported.data.error);
  const pending = (await request(alpha, '/api/accounts')).data;
  assert.deepEqual(pending.accounts, []);
  assert.equal(pending.pendingAccounts[0]?.label, '支付宝待确认备注');
  assert.deepEqual((await request(beta, '/api/accounts')).data.pendingAccounts, []);
  assert.equal((await request(alpha, prefix+'save', {id,role:'forged',confirm:true})).status, 400);
  const saved = await request(alpha, prefix+'save', {id,role:ready.roles[0].id,confirm:true});
  assert.equal(saved.status, 200);
  const [account] = loadStore().accounts;
  assert.equal(account.id, 'alipay:' + credentials.login.eworldParams.openId);
  assert.equal(account.label, '支付宝待确认备注');
  assert.equal(exactAutomationId(account.login.worldId), '2002001001');
  assert.equal(String(account.lastSeen.worldId), '2002001002');
  assert.equal(account.automation.enabled, false);
  assert.doesNotMatch(JSON.stringify(saved.data), /fixture-private/);
  assert.equal((await request(beta, '/api/accounts')).data.accounts.length, 0);
  assert.deepEqual((await request(alpha, '/api/accounts')).data.pendingAccounts, []);
  const beforeReplay = loadStore();
  const replay = await request(alpha, prefix+'save', {id,role:ready.roles[0].id,confirm:true});
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.data, saved.data);
  assert.deepEqual(loadStore(), beforeReplay);
  assert.equal((await request(alpha, prefix+'save', {id,role:ready.roles[1].id,confirm:true})).status, 409);
  assert.equal((await request(alphaSecond, prefix+'save', {id,role:ready.roles[0].id,confirm:true})).status, 403);
  assert.equal(gameConnections, 1);
  console.log('通过：选定合服角色后确认备份归属，重复提交原样返回且不再写入');

  const accountView = async () => (await request(alpha, '/api/accounts')).data.accounts.find(row => row.id === account.id);
  const labelRoute = '/api/accounts/label';
  const rename = (actor, label) => request(actor, labelRoute, {id:account.id, label, confirm:true});
  const original = await accountView();
  assert.equal(original.label, account.label ?? null);
  const nickname = original.lastSeen.nickname, world = original.lastSeen.worldName;
  assert.notEqual((await rename(beta, '其他用户的修改')).status, 200);
  assert.equal((await rename(alpha, ' 新备注 ')).status, 200);
  assert.equal(loadStore().accounts[0].label, '新备注');
  assert.equal((await accountView()).label, '新备注');
  assert.equal((await accountView()).title, ['新备注', nickname, world].filter(Boolean).join(' · '));
  assert.equal((await rename(alpha, '')).status, 200);
  assert.equal((await accountView()).label, null);
  assert.equal((await accountView()).title, [nickname, world].filter(Boolean).join(' · '));
  console.log('通过：支付宝备注独立读写，修改和清空均保留角色与区服');

  const oldDouyin = { ...douyinCredential, source:'douyin-mitm', label:'原抖音备注', login:{ ...douyinCredential.login,
    eworldParams:{ ...douyinCredential.login.eworldParams, token:'fixture-private-old-douyin' },
  } };
  const previousId = 'douyin:' + oldDouyin.login.eworldParams.openId;
  seedOwned(alpha, { ...oldDouyin, id:previousId });
  const previousAutomation = loadStore().accounts.find(row => row.id === previousId).automation;
  const preferences = defaultSettings(); preferences.treasure.followMode = 'eachTime';
  const sameSettings = saveAutomationSettings(previousId, preferences, {revision:0});
  const douyin = '/api/accounts/douyin-login/';
  const opened = await request(alpha, douyin+'start', {confirm:true});
  const douyinId = opened.data.id;
  assert.equal(opened.status, 200);
  assert.equal((await request(beta, douyin+'status?id='+douyinId)).status, 403);
  assert.equal((await request(beta, douyin+'cancel', {id:douyinId})).status, 403);
  assert.equal((await request(beta, douyin+'roles', {id:douyinId,confirm:true})).status, 403);
  assert.equal((await request(beta, douyin+'save', {id:douyinId,role:'forged',confirm:true})).status, 403);
  const verification = { id:douyinId,input:[{ type:'down',x:10,y:20 }],frame:false,frameId:4,viewerId:'0123456789abcdef',confirm:true };
  assert.equal((await request(null, douyin+'verification',verification)).status,401);
  assert.equal((await request(beta, douyin+'verification',verification)).status,403);
  assert.equal((await request(alphaSecond, douyin+'verification',verification)).status,403);
  assert.equal(controllers.at(-1).verificationInput,undefined);
  controllers.at(-1).state.phase = 'verifying';
  const frame = await request(alpha, douyin+'verification',verification);
  assert.equal(frame.status,200);
  assert.equal(frame.headers.get('cache-control'),'no-store');
  assert.equal(frame.data.active,true);
  assert.deepEqual(controllers.at(-1).verificationInput,verification.input);
  assert.deepEqual(controllers.at(-1).verificationOptions,{
    frame:false,frameId:4,viewerId:verification.viewerId,viewClosed:undefined,
  });
  const viewClosed = { id:douyinId,input:[{ type:'release' }],frame:false,viewerId:verification.viewerId,viewClosed:true,confirm:true };
  assert.equal((await request(alphaSecond, douyin+'verification',viewClosed)).status,403);
  assert.equal((await request(alpha, douyin+'verification',viewClosed)).status,200);
  assert.deepEqual(controllers.at(-1).verificationOptions,{
    frame:false,frameId:undefined,viewerId:verification.viewerId,viewClosed:true,
  });
  controllers.at(-1).state.phase = 'captured';
  let douyinReady;
  for (let tries = 0; tries < 12; tries++) {
    douyinReady = (await request(alpha, douyin+'status?id='+douyinId)).data;
    if (douyinReady.phase === 'captured') break;
    await delay(10);
  }
  assert.equal(douyinReady.phase, 'captured');
  assert.equal(douyinReady.existing, true);
  assert.doesNotMatch(JSON.stringify(douyinReady), /fixture-private/);
  assert.equal((await request(alpha, douyin+'save', {id:douyinId,role:'forged',confirm:true})).status, 400);
  const refreshedDouyin = await request(alpha, douyin+'save', {id:douyinId,role:douyinReady.roles[0].id,confirm:true});
  assert.equal(refreshedDouyin.status, 200, refreshedDouyin.data.error);
  assert.doesNotMatch(JSON.stringify(refreshedDouyin.data), /fixture-private/);
  const douyinRows = loadStore().accounts.filter(row => row.id.startsWith('douyin:'));
  assert.equal(douyinRows.length, 1);
  assert.equal(douyinRows[0].id, previousId);
  assert.equal(douyinRows[0].label, '原抖音备注');
  assert.equal(douyinRows[0].source, 'douyin');
  assert.equal(douyinRows[0].login.eworldParams.token, douyinCredential.login.eworldParams.token);
  assert.deepEqual(douyinRows[0].automation, previousAutomation);
  assert.deepEqual(loadAutomationSettings(previousId), sameSettings);
  const douyinReplay = await request(alpha, douyin+'save', {id:douyinId,role:douyinReady.roles[0].id,confirm:true});
  assert.equal(douyinReplay.status, 200);
  assert.deepEqual(douyinReplay.data, refreshedDouyin.data);
  console.log('通过：抖音扫码会话按系统用户隔离，旧抓包账号只更新凭证并保留原备注、开关和配置');

  const wechat = '/api/accounts/wechat-login/';
  const wechatId = wechatCredential.login.eworldParams.openId;
  const oldWechat = { ...wechatCredential, id:wechatId, source:'mitm', label:'微信原备注' };
  seedOwned(alpha, oldWechat);
  const automaticGift = '/api/gift-codes/automatic?account=' + wechatId;
  assert.equal((await request(beta, automaticGift, { confirm:true, enabled:true })).status, 403);
  assert.equal((await request(alpha, automaticGift, { confirm:true, enabled:true })).data.automatic, true);
  assert.equal((await request(alpha, automaticGift, { confirm:true, enabled:false })).data.automatic, false);
  const previousWechatAutomation = loadStore().accounts.find(row => row.id === wechatId).automation;
  assert.equal(app.sessions.get(wechatId).paused, true);
  const wechatSettings = saveAutomationSettings(wechatId, preferences, { revision:0 });
  const scan = (await request(alpha, wechat+'start', {confirm:true})).data;
  assert.equal((await request(beta, wechat+'status?id='+scan.id)).status, 403);
  assert.equal((await request(beta, wechat+'cancel', {id:scan.id})).status, 403);
  let state;
  for (let tries = 0; tries < 20; tries++) {
    state = (await request(alpha, wechat+'status?id='+scan.id)).data;
    if (state.phase === 'waiting') break;
    await delay(5);
  }
  assert.equal(state.qrImage, qr);
  assert.equal((await request(alpha, wechat+'cancel', {id:scan.id})).status, 200);
  assert.equal(qrClosed, 1);
  assert.equal((await request(alpha, wechat+'status?id='+scan.id)).data.phase, 'cancelled');

  const next = (await request(alpha, wechat+'start', {confirm:true})).data;
  assert.notEqual(next.id, scan.id);
  wechatPhase = 'authorized';
  for (let tries = 0; tries < 30; tries++) {
    state = (await request(alpha, wechat+'status?id='+next.id)).data;
    if (state.phase === 'captured') break;
    await delay(10);
  }
  assert.equal(state.phase, 'captured');
  assert.equal(state.existing, true);
  assert.doesNotMatch(JSON.stringify(state), /fixture-(private|code|buffer)/);
  assert.equal(state.roles.length, 2);
  const roles = state.roles.map(role => role.id);
  const beforeBatch = loadStore().accounts.length;
  assert.equal((await request(alpha, wechat+'save', { id:next.id, roles:[roles[0],'obsolete'], confirm:true })).status,400);
  assert.equal((await request(beta, wechat+'save', { id:next.id, roles, confirm:true })).status,403);
  assert.equal(loadStore().accounts.length,beforeBatch);
  const refreshed = await request(alpha, wechat+'save', { id:next.id, roles, confirm:true });
  assert.equal(refreshed.status, 200, refreshed.data.error);
  assert.equal(refreshed.data.accounts.length,2);
  assert.equal(new Set(refreshed.data.accounts.map(row=>row.id)).size,2);
  assert.equal(loadStore().accounts.length,beforeBatch+1);
  const matching = loadStore().accounts.filter(row => row.id === wechatId);
  assert.equal(matching.length, 1);
  assert.equal(matching[0].label, oldWechat.label);
  assert.equal(matching[0].source, 'wechat');
  assert.deepEqual(loadAutomationSettings(wechatId), wechatSettings);
  assert.deepEqual(matching[0].automation, previousWechatAutomation);
  assert.equal(matching[0].automation.enabled, false);
  assert.doesNotMatch(JSON.stringify(refreshed.data), /fixture-private/);
  console.log('通过：微信扫码可取消重开、批量角色保存先核对归属和整批选项、原账号复用备注与配置');

  const beforeRevoked = loadStore();
  const reading = await request(alphaSecond, prefix+'start', {confirm:true});
  assert.equal(reading.status, 200);
  assert.notEqual(reading.data.id, id);
  const lateController = controllers.at(-1);
  let completeRead;
  holdRoleRead = new Promise(resolve => { completeRead = resolve; });
  try {
    lateController.state.phase = 'captured';
    assert.equal((await request(alphaSecond, prefix+'status?id='+reading.data.id)).data.phase, 'reading-roles');
    assert.equal((await request(alphaSecond, '/api/auth/logout', {})).status, 200);
    assert.equal(lateController.state.phase, 'cancelled');
    assert.equal((await request(alpha, prefix+'status?id='+reading.data.id)).status, 403);
  } finally {
    completeRead();
    holdRoleRead = undefined;
  }
  assert.equal((await request(alpha, prefix+'save', {id:reading.data.id,role:ready.roles[0].id,confirm:true})).status, 403);
  assert.deepEqual(loadStore(), beforeRevoked);
  console.log('通过：注销第二会话会取消读取，迟到回包无法保存或改变原会话的数据');

  const phone = '/api/accounts/phone-login';
  const phoneActor = await login('alpha');
  const phoneBody = { confirm:true, phone:'fixture-app', password };
  const preview = await request(phoneActor, phone, phoneBody);
  assert.equal(preview.status,200,preview.data.error);
  const selection = { confirm:true, id:preview.data.id, role:preview.data.roles[0].id };
  assert.equal((await request(alpha, phone+'/save', selection)).status,403);
  assert.equal((await request(beta, phone+'/cancel', { id:selection.id })).status,403);
  const firstSave = await request(phoneActor, phone+'/save', selection);
  assert.equal(firstSave.status,200,firstSave.data.error);
  assert.deepEqual((await request(phoneActor, phone+'/save', selection)).data,firstSave.data);
  const beforePhoneRevocation = loadStore();
  const reads = roleReads;
  let completePhoneRead;
  holdRoleRead = new Promise(resolve => { completePhoneRead = resolve; });
  try {
    const latePhone = request(phoneActor, phone, phoneBody);
    for (let tries = 0; tries < 40 && roleReads === reads; tries++) await delay(10);
    assert.equal(roleReads,reads+1);
    assert.equal((await request(phoneActor, '/api/auth/logout', {})).status,200);
    completePhoneRead();
    assert.equal((await latePhone).status,401);
  } finally {
    completePhoneRead();
    holdRoleRead = undefined;
  }
  assert.deepEqual(loadStore(),beforePhoneRevocation);
  console.log('通过：APP 登录按发起会话保存，重复保存幂等，撤销会话后的回包无法保存');

  for (const source of ['alipay','douyin']) {
    const pageActor = await login('alpha');
    const pageRequest = '1'.repeat(32), nextRequest = '2'.repeat(32);
    const pagePrefix = '/api/accounts/'+source+'-login/';
    const openScan = scanRequestId => request(pageActor,pagePrefix+'start',{confirm:true,scanRequestId});
    const leaveScan = (actor,scanRequestId) => request(actor,pagePrefix+'cancel',{scanRequestId});
    assert.equal((await openScan(pageRequest)).status,200);
    const nextScan = await openScan(nextRequest);
    assert.equal(nextScan.status,200);
    assert.equal((await leaveScan(pageActor,pageRequest)).status,200);
    assert.equal((await leaveScan(beta,nextRequest)).status,200);
    const readPageScan = async () => (await request(pageActor,pagePrefix+'status?id='+nextScan.data.id+'&scanRequestId='+nextRequest)).data.phase;
    assert.equal(await readPageScan(),'waiting');
    assert.equal((await leaveScan(pageActor,nextRequest)).status,200);
    assert.equal(await readPageScan(),'cancelled');
  }
  console.log('通过：支付宝和抖音离页只取消原登录会话的本次扫码，旧请求与其他用户的请求不会误关新扫码');
} finally {
  await app.close();
  const target = fs.realpathSync(directory), root = fs.realpathSync(os.tmpdir());
  if (path.dirname(target) !== root || !path.basename(target).startsWith('cw-alipay-login-')) throw Error('测试目录边界不匹配');
  fs.rmSync(target, {recursive:true, force:true});
}
