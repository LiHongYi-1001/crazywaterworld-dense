import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { createDouyinLogin } from '../src/douyin-login.mjs';
import { exchangeDouyinGameLogin, exportDouyinGameCache, readDouyinGameCache } from '../src/douyin-game-login.mjs';
import { findLinuxBrowser, launchLinuxBrowser } from '../src/linux-browser.mjs';
import { DEFAULT_GATEWAY } from '../src/client.mjs';

const qr = 'data:image/png;base64,AAECAw==';
const verifyingQr = 'data:image/png;base64,BAUGBw==';
const replyPng = 'iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAAAAADH8yjkAAAAV0lEQVR4nO3VsQ0AMAgDMP5/ul34ACoVZLZMDlMi8k7eqwwA/AzMbQ4A9AF7PgEA7AEAYA8AgFqe2xwAsAcAgD0AAHqBPZ8AAPYAALAHAEAtz20OALTlC+Dl7wBwJEnJAAAAAElFTkSuQmCC';
const replyQr = 'data:image/png;base64,' + replyPng;
const mockCredential = { source:'douyin', url:DEFAULT_GATEWAY, login:{eworldParams:{openId:'mock-douyin'}} };

async function waitFor(check) {
  const deadline = Date.now() + 1000;
  while (!check() && Date.now() < deadline) await sleep(5);
  assert(check());
}

function loginFixture(options = {}) {
  const state = { qr, verification:false, expired:false, cookies:[], exchanges:0, closes:0, headless:[], inputs:[] };
  const topFrame = {};
  const unavailableEntry = { first() { return this; }, isVisible:async () => false };
  const page = Object.assign(new EventEmitter(), {
    url:() => 'https://www.douyin.com/', isClosed:() => false, goto:async () => {}, mainFrame:() => topFrame,
    locator:() => ({ getByText:() => unavailableEntry }), getByRole:() => unavailableEntry,
    screenshot:async () => Buffer.from('fixture-verification-frame'),
    mouse:{
      move:async (x,y) => { state.inputs.push(['move',x,y]); },
      down:async () => { state.inputs.push(['down']); },
      up:async () => { state.inputs.push(['up']); },
    },
    keyboard:{ insertText:async text => { state.inputs.push(['text',text]); } },
  });
  Object.assign(topFrame,{ page:() => page, url:() => page.url() });
  const context = Object.assign(new EventEmitter(),{ cookies:async () => state.cookies, pages:() => [page], newPage:async () => page });
  const login = createDouyinLogin({ pollEvery:5, canShowBrowser:() => true, prepare:() => ({}), readPage:async () => ({ ...state }),
    launch:async ({ headless }) => {
      state.headless.push(headless);
      return { newContext:async () => context, close:async () => { state.closes++; } };
    },
    exchange:async () => { state.exchanges++; return mockCredential; }, ...options });
  return { login, state, page, context };
}

function requestQr({ context, page }, { host = 'www.douyin.com', resourceType = 'fetch' } = {}) {
  const url = 'https://' + host + '/passport/web/get_qrcode/?fixture=unlogged-parameter';
  let errorText;
  const request = { method:() => 'GET', resourceType:() => resourceType, url:() => url,
    frame:() => page.mainFrame(), failure:() => ({ errorText }) };
  context.emit('request',request);
  return {
    respond(status, body, type = 'application/json') {
      const response = { request:() => request, url:() => url, status:() => status, ok:() => status === 200,
        headerValue:async name => name === 'content-type' ? type : null, body:async () => body };
      context.emit('response',response);
    },
    fail(reason) { errorText = reason; context.emit('requestfailed',request); },
  };
}

function fakeCdpSession() {
  const cdp = new EventEmitter();
  cdp.calls = [];
  cdp.detached = false;
  cdp.send = async (command, params) => { cdp.calls.push([command,params]); };
  cdp.detach = async () => { cdp.detached = true; };
  return cdp;
}

const frameMetadata = {
  deviceWidth:1280, deviceHeight:900, pageScaleFactor:1, offsetTop:0,
  scrollOffsetX:0, scrollOffsetY:0,
};
const frameData = marker => Buffer.from([0xff,0xd8,0xff,0xe0,marker,0xff,0xd9]).toString('base64');
function emitFrame(cdp, sessionId, data, metadata = frameMetadata) {
  cdp.emit('Page.screencastFrame',{ sessionId,data,metadata });
}

const fixture = loginFixture();
try {
  const { id } = fixture.login.start();
  await waitFor(() => fixture.login.status(id).phase === 'waiting');
  assert.equal(fixture.login.status(id).qrImage, qr);
  assert.deepEqual(fixture.state.headless,[true]);
  fixture.state.qr = verifyingQr;
  fixture.state.verification = true;
  await waitFor(() => fixture.login.status(id).phase === 'verifying');
  assert.equal(fixture.login.status(id).qrImage, verifyingQr);
  assert.equal(fixture.login.status(id).needsBrowserVerification,false);
  assert.equal(fixture.state.exchanges, 0);
  fixture.state.cookies = [{ name:'sessionid', domain:'.douyin.com', value:'mock-session', expires:-1 }];
  await waitFor(() => fixture.login.status(id).phase === 'captured');
  assert.equal(fixture.state.exchanges, 1);
  assert.equal(fixture.login.status(id).qrImage, null);
  assert.deepEqual(fixture.login.takeCredential(id), mockCredential);
  assert.doesNotMatch(JSON.stringify(fixture.login.status(id)), /mock-session|mock-douyin/);
  fixture.login.cancel(id);
  assert.throws(() => fixture.login.takeCredential(id));
} finally { await fixture.login.close(); }
assert.equal(fixture.state.closes, 1);
console.log('通过：抖音扫码支持二次验证，短期会话只返回二维码、状态和过期时间');

const replyFixture = loginFixture();
replyFixture.state.qr = null;
replyFixture.state.verification = true;
try {
  const { id } = replyFixture.login.start();
  const status = () => replyFixture.login.status(id);
  await waitFor(() => status().inlineVerification);
  requestQr(replyFixture).respond(200,Buffer.from(replyPng,'base64'),'image/png');
  await waitFor(() => status().qrProgress?.includes('等待安全验证结束'));
  assert.equal(status().phase,'verifying');
  assert.equal(status().qrImage,null,'安全验证期间不应显示网页登录二维码');
  const old = requestQr(replyFixture);
  let oldBody;
  old.respond(200,new Promise(resolve => { oldBody = resolve; }));
  replyFixture.page.emit('framenavigated',replyFixture.page.mainFrame());
  replyFixture.state.verification = false;
  oldBody(Buffer.from(JSON.stringify({ data:{ qrcode:replyPng } })));
  requestQr(replyFixture,{host:'example.invalid'}).respond(200,Buffer.from(replyPng,'base64'),'image/png');
  requestQr(replyFixture,{resourceType:'document'}).respond(200,Buffer.from(replyPng,'base64'),'image/png');
  await sleep(25);
  assert.equal(status().qrImage,null,'同地址换页、其他来源或直接导航的回包不能接入扫码');
  requestQr(replyFixture).respond(200,Buffer.from(JSON.stringify({ data:{ qrcode:replyPng, token:'unlogged-qr-token' } })));
  await waitFor(() => status().phase === 'waiting');
  assert.equal(status().qrImage,replyQr);
  assert.equal(replyFixture.state.exchanges,0,'出码不等于手机确认');
  assert.doesNotMatch(JSON.stringify(status()),/unlogged/);
  replyFixture.state.cookies = [{ name:'sessionid', domain:'.douyin.com', value:'mock-session', expires:-1 }];
  await waitFor(() => status().phase === 'captured');
  assert.equal(replyFixture.state.exchanges,1);
  assert.deepEqual(replyFixture.login.takeCredential(id),mockCredential);
} finally { await replyFixture.login.close(); }
assert.equal(replyFixture.context.listenerCount('response'),0);
console.log('通过：同一会话从出码回包显示二维码，安全验证优先，旧页和外部回包不生效，仍等手机确认后授权');

let qrTime = Date.now();
const qrIssues = loginFixture({now:() => qrTime});
qrIssues.state.qr = null;
try {
  const { id } = qrIssues.login.start();
  const status = () => qrIssues.login.status(id);
  await waitFor(() => status().qrProgress?.includes('尚未观察到'));
  const pending = requestQr(qrIssues);
  assert.match(status().qrProgress,/正在等待抖音响应/);
  qrTime += 10_001;
  assert.match(status().qrProgress,/未收到响应/);
  pending.fail('net::ERR_TIMED_OUT');
  assert.match(status().qrProgress,/ERR_TIMED_OUT/);
  const unread = requestQr(qrIssues);
  let finishBody;
  unread.respond(200,new Promise(resolve => { finishBody = resolve; }));
  assert.match(status().qrProgress,/正在读取回包/);
  qrTime += 10_001;
  assert.match(status().qrProgress,/未读完回包/);
  requestQr(qrIssues).respond(403,Buffer.alloc(0));
  finishBody(Buffer.from(JSON.stringify({ data:{ qrcode:replyPng } })));
  assert.match(status().qrProgress,/HTTP 403/);
  requestQr(qrIssues).respond(200,Buffer.from(JSON.stringify({ data:{ qrcode:'https://example.invalid/unlogged-qr-link' } })));
  await waitFor(() => status().qrProgress?.includes('没有可显示'));
  assert.equal(status().qrImage,null);
  assert.doesNotMatch(JSON.stringify(status()),/unlogged/);
  qrIssues.state.qr = qr;
  await waitFor(() => status().phase === 'waiting');
  assert.equal(status().qrImage,qr);
} finally { await qrIssues.login.close(); }
console.log('通过：未发请求、等待超时、网络失败、HTTP 错误、回包缺码均提示具体阶段，网页二维码可继续显示');

const interruptedPage = loginFixture();
let notifyOpening, finishOpening, navigations = 0;
const opening = new Promise(resolve => { notifyOpening = resolve; });
const pendingPage = new Promise(resolve => { finishOpening = resolve; });
interruptedPage.context.newPage = () => { notifyOpening(); return pendingPage; };
interruptedPage.page.goto = async () => { navigations++; };
try {
  const { id } = interruptedPage.login.start();
  await opening;
  assert.equal(interruptedPage.login.cancel(id).phase,'cancelled');
  const closed = await Promise.race([interruptedPage.login.close().then(() => true), sleep(1000,false)]);
  assert.equal(closed,true);
  assert.equal(interruptedPage.state.closes,1);
} finally {
  finishOpening(interruptedPage.page);
  await interruptedPage.login.close();
}
assert.equal(navigations,0);
console.log('通过：取消启动中的抖音扫码可关闭浏览器，迟到的新建页面请求不会再导航');

for (const pending of [false,true]) {
  let allowLaunch, allowClose, launches = 0, closing = false;
  const delayedLaunch = new Promise(resolve => { allowLaunch = resolve; });
  const delayedClose = new Promise(resolve => { allowClose = resolve; });
  const retry = loginFixture({ launch:async () => {
    const first = ++launches === 1;
    if (first && pending) await delayedLaunch;
    return { newContext:async () => retry.context, close:async () => {
      if (!first) return;
      closing = true;
      await delayedClose;
    } };
  } });
  try {
    const first = retry.login.start();
    await waitFor(() => launches === 1);
    if (!pending) await waitFor(() => retry.login.status(first.id).phase === 'waiting');
    const next = retry.login.start();
    allowLaunch();
    await waitFor(() => closing);
    await sleep(20);
    assert.equal(launches,1);
    allowClose();
    await waitFor(() => retry.login.status(next.id).phase === 'waiting');
    assert.equal(launches,2);
  } finally {
    allowLaunch();
    allowClose();
    await retry.login.close();
  }
}
console.log('通过：旧浏览器正在启动或关闭时，重新扫码等待回收后才打开新浏览器');

const webVerification = loginFixture();
try {
  const { id } = webVerification.login.start();
  await waitFor(() => webVerification.login.status(id).phase === 'waiting');
  webVerification.state.verification = true;
  webVerification.state.qr = null;
  await waitFor(() => webVerification.login.status(id).needsBrowserVerification);
  assert.deepEqual(webVerification.state.headless,[true]);
  const reopened = webVerification.login.start({ showBrowser:true });
  assert.notEqual(reopened.id,id);
  await waitFor(() => webVerification.login.status(reopened.id).phase === 'verifying');
  assert.deepEqual(webVerification.state.headless,[true,false]);
  assert.equal(webVerification.login.status(reopened.id).needsBrowserVerification,false);
  assert.match(webVerification.login.status(reopened.id).verification,/临时抖音官方窗口/);
} finally { await webVerification.login.close(); }
console.log('通过：普通扫码在后台运行，仅明确选择网页验证时打开新窗口');

let qrPageReads = 0;
let qrPageReadFailed = false;
const ordinaryQrPage = {url:()=>'https://www.douyin.com/',isClosed:()=>false};
const parallelPages = loginFixture({readPage:async page => {
  if (page !== ordinaryQrPage) return {verification:true};
  qrPageReads++;
  if (qrPageReadFailed) throw Error('fixture popup still loading');
  return {qr};
}});
try {
  const { id } = parallelPages.login.start();
  await waitFor(() => parallelPages.login.status(id).inlineVerification);
  parallelPages.context.pages = () => [parallelPages.page,ordinaryQrPage];
  await waitFor(() => qrPageReads >= 2);
  const state = parallelPages.login.status(id);
  assert.equal(state.phase,'verifying','并存的普通二维码不能覆盖正在进行的安全验证');
  assert.equal(state.inlineVerification,true);
  qrPageReadFailed = true;
  const reads = qrPageReads;
  await waitFor(() => qrPageReads >= reads + 6);
  assert.equal(parallelPages.login.status(id).inlineVerification,true,'另一个页面暂不可读时仍应继续核对验证页');
} finally { await parallelPages.login.close(); }
console.log('通过：同一会话里普通扫码页与验证页并存时，优先保留官方验证');

let recoveryTime = Date.now();
const diagnostics = [];
const changingVerificationPage = loginFixture({now:() => recoveryTime,onDiagnostic:message => diagnostics.push(message)});
try {
  const { id } = changingVerificationPage.login.start();
  changingVerificationPage.state.verification = true;
  changingVerificationPage.state.qr = null;
  await waitFor(() => changingVerificationPage.login.status(id).inlineVerification);
  const viewerId = 'feed000000000011', check = () => {};
  const before = await changingVerificationPage.login.verifyInline(id,{viewerId},check);
  changingVerificationPage.state.verification = false;
  changingVerificationPage.page.emit('framenavigated',changingVerificationPage.page.mainFrame());
  assert.equal(changingVerificationPage.login.status(id).inlineVerification,false);
  recoveryTime += 8000;
  assert.equal(changingVerificationPage.login.status(id).phase,'verifying');
  changingVerificationPage.state.verification = true;
  await waitFor(() => changingVerificationPage.login.status(id).inlineVerification);
  const after = await changingVerificationPage.login.verifyInline(id,{viewerId,key:before.key},check);
  assert(after.frame && after.key !== before.key,'识别到新验证页后应在原扫码会话恢复显示');
  recoveryTime += 60_000;
  assert.equal(changingVerificationPage.login.status(id).phase,'verifying','人工验证仍有原来的完整时间');
  changingVerificationPage.state.verification = false;
  await waitFor(() => !changingVerificationPage.login.status(id).inlineVerification);
  recoveryTime += 16_000;
  assert.equal(changingVerificationPage.login.status(id).phase,'verifying');
  recoveryTime += 44_000;
  const lost = changingVerificationPage.login.status(id);
  assert.equal(lost.phase,'error','始终找不到验证页时不能无期限等画面');
  assert.match(lost.error,/验证页面/);
  assert.deepEqual(diagnostics,['页面接入超时 · 未识别到可操作的验证步骤']);
} finally { await changingVerificationPage.login.close(); }
console.log('通过：验证页切换可在原扫码会话恢复，持续失联及时退出，正常人工验证时间不缩短');

let dialogTime = Date.now();
let originalDisposed = 0, replacementDisposed = 0;
const originalDialog = { async dispose() { originalDisposed++; } };
const replacementDialog = { async dispose() { replacementDisposed++; } };
let documentStep = 'initial';
const navigationFixture = loginFixture({now:() => dialogTime,readPage:async (_page, {previousDialog}) => {
  if (documentStep === 'initial') return { verification:true, dialog:originalDialog };
  if (documentStep === 'same-document' && previousDialog === originalDialog)
    return { verification:true, dialog:originalDialog };
  if (documentStep === 'replacement') return { verification:true, dialog:replacementDialog };
  return { verification:false };
}});
try {
  const { id } = navigationFixture.login.start();
  await waitFor(() => navigationFixture.login.status(id).inlineVerification);
  const check = () => {}, viewerId = 'feed000000000012';
  const old = await navigationFixture.login.verifyInline(id,{viewerId},check);
  documentStep = 'same-document';
  navigationFixture.page.url = () => 'https://www.douyin.com/#local-validation-step';
  navigationFixture.page.emit('framenavigated',navigationFixture.page.mainFrame());
  assert.equal(navigationFixture.login.status(id).inlineVerification,false);
  await waitFor(() => navigationFixture.login.status(id).inlineVerification);
  const rebound = await navigationFixture.login.verifyInline(id,{viewerId,key:old.key},check);
  assert(rebound.frame && rebound.key !== old.key);
  assert.deepEqual(await navigationFixture.login.verifyInline(id,{viewerId,key:old.key,frame:false,
    input:[{type:'down',x:20,y:30}]},check),{active:false});
  assert.deepEqual(navigationFixture.state.inputs,[]);
  assert.equal(originalDisposed,0);

  documentStep = 'replacement';
  navigationFixture.page.url = () => 'https://www.douyin.com/local-validation-next';
  navigationFixture.page.emit('framenavigated',navigationFixture.page.mainFrame());
  await waitFor(() => navigationFixture.login.status(id).inlineVerification);
  assert.equal(originalDisposed,1);
  documentStep = 'unrecognized';
  navigationFixture.page.emit('framenavigated',navigationFixture.page.mainFrame());
  dialogTime += 60_000;
  assert.equal(navigationFixture.login.status(id).phase,'error');
  assert.equal(replacementDisposed,1);
} finally { await navigationFixture.login.close(); }
console.log('通过：顶层页面内跳转可在原会话重读同一验证弹窗，旧输入失效，换页或超时释放旧弹窗');

let resumeTime = Date.now(), loginEntryClicks = 0, recoveryReadFailures = 0, loginPageReady = false, resumeCaptures = 0;
const resumeDiagnostics = [];
const resumeScan = loginFixture({now:() => resumeTime,onDiagnostic:message => resumeDiagnostics.push(message),
  readPage:async (_page, {observeLoginUi}) => {
    if (observeLoginUi && !loginPageReady) {
      recoveryReadFailures++;
      throw Error('测试中的登录页面仍在加载');
    }
    return {...resumeScan.state};
  },
});
resumeScan.page.screenshot = async () => {
  resumeCaptures++;
  return Buffer.from('fixture-verification-frame');
};
try {
  const { id } = resumeScan.login.start();
  resumeScan.state.verification = true;
  resumeScan.state.qr = null;
  await waitFor(() => resumeScan.login.status(id).inlineVerification);
  const verificationDeadline = resumeScan.login.status(id).expiresAt;
  const viewerId = 'feed000000000013', check = () => {};
  const firstFrame = await resumeScan.login.verifyInline(id,{viewerId},check);
  resumeScan.state.verification = false;
  const loginEntry = { first() { return this; }, isVisible:async () => true,
    async click() { loginEntryClicks++; } };
  resumeScan.page.locator = selector => {
    assert.equal(selector,'#douyin-header');
    return { getByText:name => { assert.equal(name,'登录'); return loginEntry; } };
  };
  resumeScan.page.emit('framenavigated',resumeScan.page.mainFrame());
  resumeTime += 55_000;
  await waitFor(() => loginEntryClicks === 1);
  assert.equal(resumeScan.login.status(id).phase,'verifying');
  await waitFor(() => recoveryReadFailures >= 6);
  resumeTime += 20_000;
  assert.equal(resumeScan.login.status(id).phase,'verifying','临近截止才点击登录入口，仍应留出页面加载时间');
  assert.equal(loginEntryClicks,1,'同一次跳转只恢复一次官方扫码入口');
  resumeScan.state.loginUi = { ready:'complete' };
  loginPageReady = true;
  await waitFor(() => resumeScan.login.status(id).manualViewKey);
  assert.equal(resumeScan.login.status(id).needsBrowserVerification,false);
  const manualViewKey = resumeScan.login.status(id).manualViewKey;
  assert.deepEqual(await resumeScan.login.verifyInline(id,{viewerId,key:firstFrame.key},check),{active:false,viewerClosed:true});
  assert.equal(resumeCaptures,1,'原验证流不能开启主站画面');
  assert.deepEqual(await resumeScan.login.verifyInline(id,{viewerId,key:firstFrame.key,frame:false,
    input:[{type:'down',x:20,y:30}]},check),{active:false});
  const manualViewer = { viewerId:'feed000000000014', manualViewKey };
  const returnedFrame = await resumeScan.login.verifyInline(id,manualViewer,check);
  assert(returnedFrame.frame && returnedFrame.key !== firstFrame.key);
  assert.equal(resumeCaptures,2);
  assert.deepEqual(await resumeScan.login.verifyInline(id,{...manualViewer,frame:false,viewClosed:true},check),{active:false});
  assert.deepEqual(await resumeScan.login.verifyInline(id,manualViewer,check),{active:false,viewerClosed:true});
  resumeTime += 16_000;
  assert.equal(resumeScan.login.status(id).inlineVerification,true);
  assert.equal(resumeScan.login.status(id).expiresAt,verificationDeadline);
  requestQr(resumeScan).respond(200,Buffer.from(JSON.stringify({data:{qrcode:replyPng}})));
  await waitFor(() => resumeScan.login.status(id).phase === 'waiting');
  assert.equal(resumeScan.login.status(id).qrImage,replyQr);
  assert.equal(resumeCaptures,2,'出码等待期间不需要抓取主站画面');
  assert.equal(resumeScan.state.exchanges,0);
  assert.deepEqual(resumeDiagnostics,['验证页跳转后已点击官方登录入口','验证跳转后已接回抖音官方页面，等待用户继续登录']);
} finally { await resumeScan.login.close(); }
console.log('通过：原会话在主站暂停取图，点击后可打开同一画面，关闭后仍能等到出码回包');

const noLoginEntry = loginFixture();
noLoginEntry.state.verification = true;
noLoginEntry.state.qr = null;
try {
  const {id} = noLoginEntry.login.start();
  await waitFor(() => noLoginEntry.login.status(id).inlineVerification);
  noLoginEntry.state.verification = false;
  noLoginEntry.state.loginUi = {ready:'complete'};
  noLoginEntry.page.emit('framenavigated',noLoginEntry.page.mainFrame());
  await waitFor(() => noLoginEntry.login.status(id).manualViewKey);
  assert.match(noLoginEntry.login.status(id).verification,/后台等待二维码/);
} finally { await noLoginEntry.login.close(); }
console.log('通过：主站入口暂不可见时仍允许手动打开画面，扫码会话保持有效');

for (const stalled of [false,true]) {
  const slowFirstFrame = loginFixture();
  let finishFrameRecheck;
  try {
    const { id } = slowFirstFrame.login.start();
    slowFirstFrame.state.verification = true;
    slowFirstFrame.state.qr = null;
    await waitFor(() => slowFirstFrame.login.status(id).inlineVerification);
    let holdNextCookieRead = false;
    const pixels = Buffer.from('fixture-first-frame-with-slow-recheck');
    slowFirstFrame.page.screenshot = async () => { holdNextCookieRead = true; return pixels; };
    slowFirstFrame.context.cookies = async () => {
      if (!holdNextCookieRead) return [];
      holdNextCookieRead = false;
      return new Promise(resolve => { finishFrameRecheck = () => resolve([]); });
    };
    const opening = slowFirstFrame.login.verifyInline(id,{ viewerId:'feed000000000010' },() => {});
    await waitFor(() => !!finishFrameRecheck);
    if (stalled) {
      const first = await Promise.race([opening,sleep(7800,null,{ref:false})]);
      assert.deepEqual(first,{active:false});
      assert.equal(slowFirstFrame.login.status(id).phase,'error');
      assert.match(slowFirstFrame.login.status(id).error,/画面响应超时/);
      finishFrameRecheck();
      assert.deepEqual(await slowFirstFrame.login.verifyInline(id,{},() => {}),{active:false});
    } else {
      await sleep(3100);
      finishFrameRecheck();
      const first = await opening;
      assert.equal(first.active,true,'首帧复核期间不能当成空闲回收');
      assert.equal(first.frame,'data:image/jpeg;base64,' + pixels.toString('base64'));
    }
  } finally {
    finishFrameRecheck?.();
    await slowFirstFrame.login.close();
  }
}
console.log('通过：首帧复核超过空闲间隔时仍能返回，持续无响应时显示超时且不返回迟到画面');

let screenshotTime = Date.now();
const slowScreenshot = loginFixture({ now:() => screenshotTime });
try {
  const { id } = slowScreenshot.login.start();
  slowScreenshot.state.verification = true;
  slowScreenshot.state.qr = null;
  await waitFor(() => slowScreenshot.login.status(id).inlineVerification);
  const viewerId = 'feed000000000014', check = () => {};
  const sessions = [];
  slowScreenshot.context.newCDPSession = async () => {
    const cdp = fakeCdpSession();
    if (!sessions.length) cdp.send = async command => {
      cdp.calls.push([command]);
      if (command === 'Page.startScreencast') throw Error('首次推帧暂未就绪');
    };
    sessions.push(cdp);
    return cdp;
  };
  assert.deepEqual(await slowScreenshot.login.verifyInline(id,{viewerId},check),{active:true,framePending:true});
  screenshotTime += 900;
  slowScreenshot.page.screenshot = async options => {
    assert.equal(options.timeout,5000);
    throw Object.assign(Error('page.screenshot: Timeout 5000ms exceeded.'),{name:'TimeoutError'});
  };
  assert.deepEqual(await slowScreenshot.login.verifyInline(id,{viewerId},check),{active:true,framePending:true});
  assert.equal(slowScreenshot.login.status(id).phase,'verifying');
  screenshotTime += 900;
  const retry = slowScreenshot.login.verifyInline(id,{viewerId},check);
  await waitFor(() => sessions[1]?.calls.some(([command]) => command === 'Page.startScreencast'));
  emitFrame(sessions[1],1,frameData(9));
  assert.equal((await retry).frame,'data:image/jpeg;base64,' + frameData(9));
  assert.equal(slowScreenshot.state.closes,0);
} finally { await slowScreenshot.login.close(); }
console.log('通过：单次截图超时保留原验证会话，并可恢复推帧');

let failNextRead = false, waitForRecovery = false, finishRecovery;
const recoveringPage = loginFixture({readPage:async () => {
  if (failNextRead) {
    failNextRead = false;
    waitForRecovery = true;
    throw Error('fixture transient read failure');
  }
  if (waitForRecovery) await new Promise(resolve => { finishRecovery = resolve; });
  return {verification:true};
}});
try {
  const { id } = recoveringPage.login.start();
  await waitFor(() => recoveringPage.login.status(id).inlineVerification);
  const check = () => {};
  const original = await recoveringPage.login.verifyInline(id,{},check);
  failNextRead = true;
  await waitFor(() => !!finishRecovery);
  assert.equal(recoveringPage.login.status(id).inlineVerification,true,'临时读取失败不能清掉已确认的验证页');
  assert.deepEqual(await recoveringPage.login.verifyInline(id,{key:original.key,frame:false},check),{active:true});
} finally {
  waitForRecovery = false;
  finishRecovery?.();
  await recoveringPage.login.close();
}
console.log('通过：验证页短时读回失败时保留当前窗口，下一轮继续读取');

const noDisplay = loginFixture({ canShowBrowser:() => false });
try {
  const { id } = noDisplay.login.start();
  await waitFor(() => noDisplay.login.status(id).phase === 'waiting');
  noDisplay.state.verification = true;
  noDisplay.state.qr = null;
  await waitFor(() => noDisplay.login.status(id).phase === 'verifying');
  assert.equal(noDisplay.login.status(id).needsBrowserVerification, false);
  assert.equal(noDisplay.login.status(id).inlineVerification, true);
  assert.match(noDisplay.login.status(id).verification, /控制台内/);
  assert.throws(() => noDisplay.login.start({ showBrowser:true }), /私有图形会话/);
  const check = () => {};
  const opened = await noDisplay.login.verifyInline(id,{},check);
  assert.match(opened.frame,/^data:image\/jpeg;base64,/);
  assert.equal(opened.width,1280);
  assert.deepEqual(noDisplay.state.headless,[true]);
  await assert.rejects(noDisplay.login.verifyInline(id,{ key:opened.key,input:[{ type:'down',x:1280,y:0 }] },check),/格式无效/);
  await assert.rejects(noDisplay.login.verifyInline(id,{ key:opened.key,input:[{ type:'key',key:'Control+L' }] },check),/格式无效/);
  assert.deepEqual(await noDisplay.login.verifyInline(id,{ key:'stale-frame',frame:false,input:[{ type:'down',x:12,y:13 }] },check),{active:false});
  assert.deepEqual(noDisplay.state.inputs,[]);
  await noDisplay.login.verifyInline(id,{ key:opened.key,input:[
    { type:'down',x:12,y:13 },{ type:'move',x:30,y:13 },{ type:'up',x:31,y:13 },{ type:'text',text:'1' },
  ] },check);
  assert.deepEqual(noDisplay.state.inputs,[['move',12,13],['down'],['move',30,13],['move',31,13],['up'],['text','1']]);
  noDisplay.page.emit('framenavigated',noDisplay.page.mainFrame());
  assert.equal(noDisplay.login.status(id).inlineVerification,false);
  await waitFor(() => noDisplay.login.status(id).inlineVerification);
  const reopened = await noDisplay.login.verifyInline(id,{},check);
  assert.notEqual(reopened.key,opened.key);
  await noDisplay.login.verifyInline(id,{ key:opened.key,input:[{ type:'down',x:15,y:15 }] },check);
  assert.equal(noDisplay.state.inputs.length,6);
  noDisplay.state.cookies = [{ name:'sessionid', domain:'.douyin.com', value:'fixture-inline-session', expires:Math.floor(Date.now()/1000) + 60 }];
  await waitFor(() => noDisplay.login.status(id).phase === 'captured');
  assert.deepEqual(await noDisplay.login.verifyInline(id,{},check),{ active:false });
  assert.deepEqual(noDisplay.login.takeCredential(id),mockCredential);
  assert.deepEqual(noDisplay.state.headless, [true]);
} finally { await noDisplay.login.close(); }
console.log('通过：无图形会话时，控制台转发人工输入并在原扫码会话继续授权，旧画面无法控制新页面');

let idleFrameTime = Date.now();
const idleFrames = loginFixture({now:() => idleFrameTime});
try {
  const { id } = idleFrames.login.start();
  idleFrames.state.verification = true;
  idleFrames.state.qr = null;
  await waitFor(() => idleFrames.login.status(id).inlineVerification);
  let captures = 0;
  idleFrames.page.screenshot = async () => Buffer.from('fixture-idle-' + ++captures);
  const check = () => {};
  const first = await idleFrames.login.verifyInline(id,{},check);
  const request = {key:first.key,frameId:first.frameId};
  for (let i=0;i<4;i++) {
    idleFrameTime += 150;
    assert.deepEqual(await idleFrames.login.verifyInline(id,request,check),{active:true});
  }
  assert.equal(captures,1);
  idleFrameTime += 250;
  await idleFrames.login.verifyInline(id,request,check);
  assert.equal(captures,2);
  await idleFrames.login.verifyInline(id,{key:first.key,frame:false,input:[
    {type:'down',x:20,y:20},{type:'up',x:20,y:20},
  ]},check);
  idleFrameTime += 181;
  await idleFrames.login.verifyInline(id,request,check);
  assert.equal(captures,3,'真实手动输入后可以更快刷新画面');
} finally { await idleFrames.login.close(); }
console.log('通过：静止验证画面限制重复截图，手动输入后恢复较快刷新');

let time = Date.now(), finishCapture, finishDown;
const responsive = loginFixture({ now:() => time });
try {
  const { id } = responsive.login.start();
  responsive.state.verification = true;
  responsive.state.qr = null;
  await waitFor(() => responsive.login.status(id).inlineVerification);
  const check = () => {};
  const jpeg = Buffer.from('fixture-verification-frame');
  const opened = await responsive.login.verifyInline(id,{ frame:true },check);
  assert.equal(opened.frameId,1);
  const request = { key:opened.key, frameId:opened.frameId };
  let captures = 0;
  responsive.page.screenshot = async () => {
    captures++;
    return new Promise(resolve => { finishCapture = resolve; });
  };
  time += 850;
  const pendingFrame = responsive.login.verifyInline(id,{ ...request, frame:true },check);
  await waitFor(() => captures === 1);
  assert.deepEqual(await responsive.login.verifyInline(id,{ ...request, frame:true },check),{active:true});
  assert.deepEqual(await responsive.login.verifyInline(id,{ key:opened.key, frame:false,input:[
    { type:'down',x:10,y:12 },{ type:'move',x:20,y:12 },{ type:'up',x:25,y:12 },
  ] },check),{active:true});
  assert.deepEqual(responsive.state.inputs,[['move',10,12],['down'],['move',20,12],['move',25,12],['up']]);
  assert.equal(captures,1);
  finishCapture(jpeg);
  assert.deepEqual(await pendingFrame,{active:true});

  responsive.page.screenshot = async () => Buffer.from('changed-frame');
  time += 181;
  const refreshed = await responsive.login.verifyInline(id,request,check);
  assert.equal(refreshed.frameId,2);
  assert.match(refreshed.frame,/^data:image\/jpeg;base64,/);
  assert.deepEqual(await responsive.login.verifyInline(id,{ key:opened.key,frameId:2 },check),{active:true});

  // A closing viewer can release its pointer while the last batch is active.
  let downStarted = false;
  responsive.page.mouse.down = async () => {
    downStarted = true;
    responsive.state.inputs.push(['down']);
    await new Promise(resolve => { finishDown = resolve; });
  };
  const down = responsive.login.verifyInline(id,{ key:opened.key,frame:false,input:[{type:'down',x:32,y:15}] },check);
  await waitFor(() => downStarted);
  assert.deepEqual(await responsive.login.verifyInline(id,{ key:opened.key,frame:false,input:[{type:'move',x:33,y:15}] },check),
    {active:true,busy:true});
  assert.deepEqual(await responsive.login.verifyInline(id,{ key:opened.key,frame:false,input:[{type:'release'}] },check),{active:true});
  finishDown();
  await down;
  assert.deepEqual(responsive.state.inputs.slice(-3),[['move',32,15],['down'],['up']]);
  await assert.rejects(responsive.login.verifyInline(id,{ frame:'no' },check),/格式无效/);
  await assert.rejects(responsive.login.verifyInline(id,{ frameId:0 },check),/格式无效/);

  responsive.page.screenshot = async () => new Promise(resolve => { finishCapture = resolve; });
  finishCapture = null;
  time += 181;
  const staleFrame = responsive.login.verifyInline(id,{ key:opened.key,frameId:2 },check);
  await waitFor(() => finishCapture);
  responsive.page.emit('framenavigated',responsive.page.mainFrame());
  finishCapture(jpeg);
  assert.deepEqual(await staleFrame,{active:false});
  await waitFor(() => responsive.login.status(id).inlineVerification);
  responsive.page.screenshot = async () => jpeg;
  await responsive.login.verifyInline(id,{ key:opened.key,frame:false,input:[{type:'down',x:2,y:2}] },check);
  assert.deepEqual(responsive.state.inputs.at(-1),['up']);
  const reopened = await responsive.login.verifyInline(id,request,check);
  assert.notEqual(reopened.key,opened.key);
  assert.equal(reopened.frameId,1);
  assert.match(reopened.frame,/^data:image\/jpeg;base64,/);
} finally {
  finishCapture?.(Buffer.from('fixture-verification-frame'));
  finishDown?.();
  await responsive.login.close();
}
console.log('通过：验证操作无需等待截图，相同画面去重，关闭释放指针，导航后丢弃旧帧');

let streamedTime = Date.now();
const streamed = loginFixture({ now:() => streamedTime });
try {
  const { id } = streamed.login.start();
  streamed.state.verification = true;
  streamed.state.qr = null;
  await waitFor(() => streamed.login.status(id).inlineVerification);
  const sessions = [];
  let screenshots = 0;
  streamed.context.newCDPSession = async page => {
    assert.equal(page,streamed.page);
    const cdp = fakeCdpSession();
    sessions.push(cdp);
    return cdp;
  };
  streamed.page.screenshot = async () => { screenshots++; return Buffer.from('fixture-initial-screenshot'); };
  const viewerId = 'feed000000000001';
  const check = () => {};
  const revoked = () => { throw Error('fixture authorization revoked'); };
  await assert.rejects(streamed.login.verifyInline(id,{ viewerId },revoked),/fixture authorization revoked/);
  assert.equal(sessions.length,0);

  const opening = streamed.login.verifyInline(id,{ viewerId },check);
  await waitFor(() => sessions[0]?.calls.some(([command])=>command==='Page.startScreencast'));
  const cdp = sessions[0];
  const [,options] = cdp.calls.find(([command])=>command==='Page.startScreencast');
  assert.equal(options.format,'jpeg');
  assert.equal(options.maxWidth,960);
  assert.equal(options.maxHeight,675);
  emitFrame(cdp,1,frameData(1));
  emitFrame(cdp,2,frameData(2));
  assert.equal((await opening).pushed,true);
  assert.equal(screenshots,0,'推帧启动时不应同时截图');
  const initialScreenshots = screenshots;
  const pushed = await streamed.login.verifyInline(id,{ viewerId },check);
  assert.equal(pushed.pushed,true);
  assert.equal(pushed.frame,'data:image/jpeg;base64,' + frameData(2));
  assert.deepEqual([pushed.width,pushed.height],[1280,900]);
  await assert.rejects(streamed.login.verifyInline(id,{ viewerId },revoked),/fixture authorization revoked/);
  const request = { viewerId,key:pushed.key,frameId:pushed.frameId };
  assert.deepEqual(await streamed.login.verifyInline(id,request,check),{active:true,pushed:true});
  emitFrame(cdp,3,frameData(2));
  assert.deepEqual(await streamed.login.verifyInline(id,request,check),{active:true,pushed:true});
  assert.deepEqual(await streamed.login.verifyInline(id,{...request,frame:false,input:[
    {type:'down',x:1279,y:899},{type:'up',x:1279,y:899},
  ]},check),{active:true});
  assert.deepEqual(streamed.state.inputs,[['move',1279,899],['down'],['move',1279,899],['up']]);
  assert.equal(screenshots,initialScreenshots);
  await waitFor(() => cdp.calls.filter(([command])=>command==='Page.screencastFrameAck').length===3);
  assert.deepEqual(cdp.calls.filter(([command])=>command==='Page.screencastFrameAck')
    .map(([,params])=>params.sessionId),[1,2,3]);

  streamedTime += 600;
  const updated = Buffer.from('fixture-updated-after-click');
  streamed.page.screenshot = async () => { screenshots++; return updated; };
  const recovered = await streamed.login.verifyInline(id,request,check);
  assert.equal(recovered.pushed,undefined);
  assert.equal(recovered.frame,'data:image/jpeg;base64,' + updated.toString('base64'));
  assert.equal(recovered.frameId,pushed.frameId+1);
  assert.equal(screenshots,initialScreenshots+1);
  await waitFor(() => cdp.detached);
  streamedTime += 180;
  await streamed.login.verifyInline(id,{...request,frameId:recovered.frameId},check);
  assert.equal(sessions.length,1,'推帧卡住后，原弹窗应继续使用实时截图');

  streamed.page.emit('framenavigated',streamed.page.mainFrame());
  emitFrame(cdp,5,frameData(5));
  await waitFor(() => cdp.detached && streamed.login.status(id).inlineVerification);
  assert(cdp.calls.some(([command])=>command==='Page.stopScreencast'));
  const reopening=streamed.login.verifyInline(id,request,check);
  await waitFor(() => sessions[1]?.calls.some(([command])=>command==='Page.startScreencast'));
  emitFrame(sessions[1],1,frameData(6));
  await reopening;
  const next=await streamed.login.verifyInline(id,request,check);
  assert.notEqual(next.key,pushed.key);
  assert.equal(next.frame,'data:image/jpeg;base64,' + frameData(6));

  // Close carries the viewer's own identifier even when its key is unknown.
  assert.deepEqual(await streamed.login.verifyInline(id,{ viewerId,frame:false,viewClosed:true },check),{active:false});
  await waitFor(() => sessions[1].detached);
  assert(sessions[1].calls.some(([command])=>command==='Page.stopScreencast'));
  assert.deepEqual(await streamed.login.verifyInline(id,{ viewerId },check),{active:false,viewerClosed:true});
  assert.equal(sessions.length,2);
} finally { await streamed.login.close(); }
console.log('通过：验证点击后推帧卡住时改用实时截图，原始坐标、授权隔离和换页关闭仍有效');

const hangingInput = loginFixture();
let finishHangingInput;
try {
  const { id } = hangingInput.login.start();
  hangingInput.state.verification = true;
  hangingInput.state.qr = null;
  await waitFor(() => hangingInput.login.status(id).inlineVerification);
  const check = () => {};
  const { key } = await hangingInput.login.verifyInline(id,{},check);
  hangingInput.page.mouse.move = async () => new Promise(resolve => { finishHangingInput = resolve; });
  const input = hangingInput.login.verifyInline(id,{key,frame:false,input:[{type:'down',x:12,y:14}]},check);
  await waitFor(() => !!finishHangingInput);
  const result = await Promise.race([input,sleep(6200, null,{ref:false})]);
  assert.deepEqual(result,{active:false});
  assert.equal(hangingInput.login.status(id).phase,'error');
  assert.match(hangingInput.login.status(id).error,/操作超时/);
  finishHangingInput();
  await sleep(10);
  assert.deepEqual(hangingInput.state.inputs,[],'超时后返回的底层操作不能继续派发按下');
} finally {
  finishHangingInput?.();
  await hangingInput.login.close();
}
console.log('通过：验证输入等待超时后关闭旧会话，迟到操作不再继续发送');

const idleViewer = loginFixture();
try {
  const { id } = idleViewer.login.start();
  idleViewer.state.verification = true;
  idleViewer.state.qr = null;
  await waitFor(() => idleViewer.login.status(id).inlineVerification);
  const cdp = fakeCdpSession();
  idleViewer.context.newCDPSession = async () => cdp;
  const viewerId = 'feed000000000009';
  const check = () => {};
  const opening = idleViewer.login.verifyInline(id,{ viewerId },check);
  await waitFor(() => cdp.calls.some(([command])=>command==='Page.startScreencast'));
  emitFrame(cdp,1,frameData(1));
  const { key } = await opening;
  await sleep(3050);
  await waitFor(() => cdp.detached);
  assert.deepEqual(await idleViewer.login.verifyInline(id,{ viewerId,key,frame:false,input:[
    {type:'down',x:17,y:45},{type:'up',x:29,y:45},
  ]},check),{active:true});
  assert.deepEqual(idleViewer.state.inputs,[['move',17,45],['down'],['move',29,45],['up']]);
} finally { await idleViewer.login.close(); }
console.log('通过：空闲时释放推帧，原窗口的手动输入仍可继续');

const closingViewer = loginFixture();
let finishAttach;
try {
  const { id } = closingViewer.login.start();
  closingViewer.state.verification = true;
  closingViewer.state.qr = null;
  await waitFor(() => closingViewer.login.status(id).inlineVerification);
  const cdp = fakeCdpSession();
  closingViewer.context.newCDPSession = () => new Promise(resolve=>{ finishAttach=()=>resolve(cdp); });
  closingViewer.page.screenshot = async () => assert.fail('等待推帧首帧时不应并行截图');
  const viewerId = 'feed000000000002';
  const check = () => {};
  const opening = closingViewer.login.verifyInline(id,{ viewerId },check);
  await waitFor(() => finishAttach);
  assert.deepEqual(await closingViewer.login.verifyInline(id,{ viewerId,frame:false,viewClosed:true },check),{active:false});
  finishAttach();
  assert.deepEqual(await opening,{active:false});
  await waitFor(() => cdp.detached);
  assert(!cdp.calls.some(([command])=>command==='Page.startScreencast'));
} finally {
  finishAttach?.();
  await closingViewer.login.close();
}
console.log('通过：首帧仍在等待时关闭验证窗，旧请求及迟到的 CDP 连接不能恢复采集');

for (const unsupported of [true,false]) {
  let castFallbackTime = Date.now();
  const fallback = loginFixture({ now:()=>castFallbackTime });
  try {
    const { id } = fallback.login.start();
    fallback.state.verification = true;
    fallback.state.qr = null;
    await waitFor(() => fallback.login.status(id).inlineVerification);
    const cdp = fakeCdpSession();
    if (unsupported) cdp.send = async command => {
      cdp.calls.push([command]);
      if (command==='Page.startScreencast') throw Error('fixture CDP command unavailable');
    };
    fallback.context.newCDPSession = async () => cdp;
    const viewerId = 'feed000000000003';
    const check = () => {};
    const opening = fallback.login.verifyInline(id,{ viewerId },check);
    if (!unsupported) {
      await waitFor(() => cdp.calls.some(([command])=>command==='Page.startScreencast'));
      // A scaled visual viewport cannot preserve the original pointer coordinates.
      emitFrame(cdp,1,frameData(8),{...frameMetadata,pageScaleFactor:2});
    }
    assert.deepEqual(await opening,{active:true,framePending:true});
    await waitFor(() => cdp.detached);
    castFallbackTime+=850;
    const opened = await fallback.login.verifyInline(id,{ viewerId },check);
    assert.match(opened.frame,/^data:image\/jpeg;base64,/);
    assert.equal(opened.pushed,undefined);
    castFallbackTime+=850;
    const fallbackFrame = Buffer.from('fixture-fallback-changed-frame');
    fallback.page.screenshot = async () => fallbackFrame;
    const next = await fallback.login.verifyInline(id,{ viewerId,key:opened.key,frameId:opened.frameId },check);
    assert.equal(next.frameId,opened.frameId+1);
    assert.equal(next.frame,'data:image/jpeg;base64,'+fallbackFrame.toString('base64'));
    assert.equal(next.pushed,undefined);
    assert.equal(cdp.calls.filter(([command])=>command==='Page.startScreencast').length,1);
  } finally { await fallback.login.close(); }
}
console.log('通过：Chromium 推帧不受支持或坐标不兼容时，继续使用原截图流程');

const expiring = loginFixture();
try {
  const first = expiring.login.start().id;
  await waitFor(() => expiring.login.status(first).phase === 'waiting');
  expiring.state.expired = true;
  await waitFor(() => expiring.login.status(first).phase === 'expired');
  assert.equal(expiring.login.status(first).qrImage, null);
  expiring.state.expired = false;
  const next = expiring.login.start().id;
  assert.notEqual(next, first);
  assert.throws(() => expiring.login.status(first));
  expiring.login.cancel(next);
  assert.equal(expiring.login.status(next).phase, 'cancelled');
} finally { await expiring.login.close(); }
const tempRoot = fs.realpathSync(os.tmpdir());
const fixtureRoot = fs.mkdtempSync(path.join(tempRoot, 'cw-linux-scan-'));
try {
  const missing = path.join(fixtureRoot, 'missing');
  const noCache = createDouyinLogin({ prepare:() => readDouyinGameCache('', missing), launch:() => assert.fail('没有缓存时不得启动浏览器') });
  assert.match(noCache.start().error, /电脑版抖音打开一次/);
  await noCache.close();

  const appData = path.join(fixtureRoot, 'AppData');
  const source = path.join(appData, 'douyin/microGameCache/resource/packages/tt76340089e939a1bf02/1.2.3');
  const portable = path.join(fixtureRoot, 'work/douyin-cache');
  const sample = { bundle:'abcde', sdk:'// sdk fixture', game:'// game fixture' };
  for (const [name, value] of [
    ['src/settings.e5f.json', JSON.stringify({ assets:{ server:'https://dhyaoj-cdn.khlgamen.com/HotUpdateRes/tt/', bundleVers:{ resources:sample.bundle } } })],
    ['subpackages/minisdk/ttMiniSuperSDK.js', sample.sdk], ['subpackages/main/game.js', sample.game],
    ['Cookies', 'not an exported resource'],
  ]) {
    const file = path.join(source, name);
    fs.mkdirSync(path.dirname(file), { recursive:true });
    fs.writeFileSync(file, value);
  }
  assert.deepEqual(readDouyinGameCache(appData, missing), sample);
  const exported = exportDouyinGameCache(appData, portable);
  assert.equal(exported.version, '1.2.3');
  assert.deepEqual(exportDouyinGameCache(appData, portable), exported);
  assert.deepEqual(readDouyinGameCache('', portable), sample);
  const { generation } = JSON.parse(fs.readFileSync(path.join(portable, 'active.json'), 'utf8'));
  assert.deepEqual(fs.readdirSync(portable).sort(), [generation, 'active.json']);
  assert.equal(fs.existsSync(path.join(portable, generation, 'Cookies')), false);
  fs.writeFileSync(path.join(portable, generation, 'subpackages/main/game.js'), '// interrupted transfer');
  assert.throws(() => readDouyinGameCache('', portable), /完整游戏资源/);
  console.log('通过：Windows 缓存只导出三个资源文件，Linux 可读取，传输不完整拒绝使用');

  const bin = path.join(fixtureRoot, 'bin');
  fs.mkdirSync(path.join(bin, 'chromium'), { recursive:true });
  const executable = path.join(bin, 'google-chrome-stable');
  fs.writeFileSync(executable, '#!/bin/sh\n', { mode:0o755 });
  assert.equal(findLinuxBrowser({ PATH:bin }), executable);
  const systemBrowser = findLinuxBrowser({ PATH:missing }, () => null);
  assert.equal(findLinuxBrowser({ PATH:missing }, () => executable), systemBrowser ?? executable);
  assert.equal(findLinuxBrowser({ PATH:bin }, () => assert.fail('已有系统浏览器')), executable);
  const launches = [];
  const chromium = { async launch(options) {
    launches.push(options);
    return Object.assign(new EventEmitter(), { isConnected:() => true });
  } };
  await launchLinuxBrowser(chromium, executable, { env:{} });
  assert.equal(launches[0].headless, true);
  assert.equal(launches[0].chromiumSandbox, true);
  assert.equal(launches[0].executablePath, executable);
  const modes = [];
  const shell = { env:{}, preferHeadlessShell:true, onBrowserMode:mode => modes.push(mode) };
  await launchLinuxBrowser(chromium, executable, shell);
  assert.equal(Object.hasOwn(launches.at(-1), 'executablePath'), false);
  assert.equal(launches.at(-1).chromiumSandbox, true);
  assert.deepEqual(modes, ['headless-shell']);
  const missingShell = { async launch(options) {
    if (!options.executablePath) throw Error("Executable doesn't exist at chromium-headless-shell");
    return chromium.launch(options);
  } };
  await launchLinuxBrowser(missingShell, executable, shell);
  assert.equal(launches.at(-1).executablePath, executable);
  assert.deepEqual(modes, ['headless-shell','system']);
  await assert.rejects(launchLinuxBrowser(missingShell, undefined, shell), /未安装 Chrome Headless Shell/);
  const cancelledScan = new AbortController();
  let cancelledLaunches = 0;
  await assert.rejects(launchLinuxBrowser({ async launch() {
    cancelledLaunches++;
    cancelledScan.abort();
    throw Error('Shell 启动已取消');
  } }, executable, { ...shell, signal:cancelledScan.signal }));
  assert.equal(cancelledLaunches, 1);
  await assert.rejects(launchLinuxBrowser(chromium, executable, { headless:false, env:{} }), /私有图形会话/);
  const screen = { ...shell, headless:false, env:{ DISPLAY:':91' } };
  const window = await launchLinuxBrowser(chromium, executable, screen);
  assert.equal(launches.at(-1).executablePath, executable);
  await assert.rejects(launchLinuxBrowser(chromium, executable, screen), /正在使用/);
  await launchLinuxBrowser(chromium, executable, { env:{} });
  window.emit('disconnected');
  const wayland = await launchLinuxBrowser(chromium, executable, { headless:false, env:{ WAYLAND_DISPLAY:'wayland-1', XDG_RUNTIME_DIR:'/run/user/1000' } });
  assert.deepEqual(launches.at(-1).args, ['--ozone-platform=wayland']);
  wayland.emit('disconnected');
  await assert.rejects(launchLinuxBrowser({ launch:async () => { throw Error('No usable sandbox'); } }, executable), /沙箱启动失败/);
console.log('通过：Linux 共用启动器支持显式选用 Headless Shell，启动失败回退，取消后不再启动浏览器，保留沙箱和私有窗口互斥');
} finally {
  assert.equal(path.dirname(fs.realpathSync(fixtureRoot)), tempRoot);
  fs.rmSync(fixtureRoot, { recursive:true, force:true });
}
console.log('通过：扫码过期或取消终止旧会话，缺少本机资源时给出提示');

// A toy publisher SDK exercises the same browser bindings without running a
// real cached package or making external calls in the offline selftest.
const scope = vm.createContext({ structuredClone, setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame:() => 0, cancelAnimationFrame:() => {} });
scope.window = scope;
const page = {
  url:() => 'about:blank',
  async exposeBinding(name, handler) { scope[name] = data => handler({page}, data); },
  async addScriptTag({ content }) { vm.runInContext(content, scope); },
  async evaluate(fn, arg) { scope.argument = arg; return vm.runInContext('(' + fn.toString() + ')(argument)', scope); },
};
const browser = {
  async newContext(options) {
    assert(options.offline && options.serviceWorkers === 'block');
    return { newPage:async () => page, close:async () => {} };
  },
};
const cache = { bundle:'abcde', game:'System.register("chunks:///_virtual/TTEWanSDK.ts"; a.APP_ID="test-id"; a.APP_SECRET_KEY="mock-value"; new ttEwSDK', sdk:`
var EworldSDKManager;
__tt_define__('subpackages/minisdk/ttMiniSuperSDK.js', function () {
  EworldSDKManager = {
    init(opts) { if (opts.appId !== 'test-id') return opts.onFailed(); opts.onSuccess(); },
    login(opts) {
      tt.login({ success(authorize) {
        if (authorize.code !== 'mock-code') return opts.onFailed();
        tt.request({ url:'https://api.gzxianc.com/fixture', method:'POST', data:{ code:authorize.code },
          header:{ cookie:'must-not-forward', 'X-Tma-Host-Sessionid':'must-not-forward' },
          success(answer) { opts.onSuccess(answer.data); }, fail:opts.onFailed });
      }, fail:opts.onFailed });
    },
    getDataInfo(opts) { opts.onSuccess({ appId:'fixture-app', channelId:'fixture-channel', did:'fixture-device' }); },
  };
});` };
const response = value => new Response(JSON.stringify(value), { status:200 });
const uuid = 'b0000000-0000-0000-0000-000000000000';
const accesses = [];
const credential = await exchangeDouyinGameLogin({ browser, cache, sessionId:'mock-session', signal:new AbortController().signal,
  fetchImpl:async (url, opts) => {
    accesses.push(url.hostname);
    if (url.pathname.endsWith('config.abcde.json')) return response({ paths:{0:['appConfig']}, uuids:[uuid], versions:{import:[0,'a1111']} });
    if (url.pathname.endsWith(uuid+'.a1111.json')) return response({ config:{version:'1.1.1'}, bundle:{server:'https://dhyaoj-cdn.khlgamen.com/HotUpdateRes/tt/'} });
    if (url.pathname.endsWith('version.manifest')) return response({ version:'1.1.1', loginServer:DEFAULT_GATEWAY });
    if (url.hostname === 'minigame.zijieapi.com') {
      assert.equal(opts.headers['X-Tma-Host-Sessionid'],'mock-session');
      return response({ err_no:0, data:{ isLogin:true, code:'mock-code' } });
    }
    if (url.hostname === 'api.gzxianc.com') {
      assert.equal(opts.headers.cookie,undefined);
      assert.equal(opts.headers['X-Tma-Host-Sessionid'],undefined);
      return response({ openId:'fixture-douyin', token:'fixture-token', sign:'fixture-sign', timestamp:'999' });
    }
    assert.fail('未声明的外部请求');
  },
});
assert.equal(credential.login.eworldClientInfo.clientVersion, '1.1.1');
assert.equal(credential.login.eworldParams.openId, 'fixture-douyin');
assert.doesNotMatch(JSON.stringify(credential), /mock-session|mock-code|mock-value/);
assert.deepEqual(accesses.slice(-2), ['minigame.zijieapi.com','api.gzxianc.com']);
console.log('通过：从授权页到小游戏账号选角使用独立会话，小游戏请求不携带官网登录信息');
