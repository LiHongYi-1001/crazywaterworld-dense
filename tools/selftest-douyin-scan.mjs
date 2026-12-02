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
const mockCredential = { source:'douyin', url:DEFAULT_GATEWAY, login:{eworldParams:{openId:'mock-douyin'}} };

async function waitFor(check) {
  const deadline = Date.now() + 1000;
  while (!check() && Date.now() < deadline) await sleep(5);
  assert(check());
}

function loginFixture(options = {}) {
  const state = { qr, verification:false, expired:false, cookies:[], exchanges:0, closes:0, headless:[], inputs:[] };
  const topFrame = {};
  const page = Object.assign(new EventEmitter(), {
    url:() => 'https://www.douyin.com/', isClosed:() => false, goto:async () => {}, mainFrame:() => topFrame,
    screenshot:async () => Buffer.from('fixture-verification-frame'),
    mouse:{
      move:async (x,y) => { state.inputs.push(['move',x,y]); },
      down:async () => { state.inputs.push(['down']); },
      up:async () => { state.inputs.push(['up']); },
    },
    keyboard:{ insertText:async text => { state.inputs.push(['text',text]); } },
  });
  const context = { cookies:async () => state.cookies, pages:() => [page], newPage:async () => page };
  const login = createDouyinLogin({ pollEvery:5, canShowBrowser:() => true, prepare:() => ({}), readPage:async () => ({ ...state }),
    launch:async ({ headless }) => {
      state.headless.push(headless);
      return { newContext:async () => context, close:async () => { state.closes++; } };
    },
    exchange:async () => { state.exchanges++; return mockCredential; }, ...options });
  return { login, state, page, context };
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
  await noDisplay.login.verifyInline(id,{ key:'stale-frame',input:[{ type:'down',x:12,y:13 }] },check);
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
  time += 181;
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

const streamed = loginFixture();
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
  await opening;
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
  assert.deepEqual(await streamed.login.verifyInline(id,{ viewerId },check),{active:false});
  assert.equal(sessions.length,2);
} finally { await streamed.login.close(); }
console.log('通过：Chromium 推帧展示最新有效画面，原始坐标、授权隔离和换页关闭仍有效');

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
let finishAttach, finishOpeningScreenshot;
try {
  const { id } = closingViewer.login.start();
  closingViewer.state.verification = true;
  closingViewer.state.qr = null;
  await waitFor(() => closingViewer.login.status(id).inlineVerification);
  const cdp = fakeCdpSession();
  closingViewer.context.newCDPSession = () => new Promise(resolve=>{ finishAttach=()=>resolve(cdp); });
  closingViewer.page.screenshot = () => new Promise(resolve=>{
    finishOpeningScreenshot=()=>resolve(Buffer.from('fixture-opening-screenshot'));
  });
  const viewerId = 'feed000000000002';
  const check = () => {};
  const opening = closingViewer.login.verifyInline(id,{ viewerId },check);
  await waitFor(() => finishAttach && finishOpeningScreenshot);
  assert.deepEqual(await closingViewer.login.verifyInline(id,{ viewerId,frame:false,viewClosed:true },check),{active:false});
  finishAttach();
  finishOpeningScreenshot();
  assert.deepEqual(await opening,{active:false});
  await waitFor(() => cdp.detached);
  assert(!cdp.calls.some(([command])=>command==='Page.startScreencast'));
} finally {
  finishAttach?.();
  finishOpeningScreenshot?.();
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
    const opened = await fallback.login.verifyInline(id,{ viewerId },check);
    assert.match(opened.frame,/^data:image\/jpeg;base64,/);
    assert.equal(opened.pushed,undefined);
    if (!unsupported) {
      await waitFor(() => cdp.calls.some(([command])=>command==='Page.startScreencast'));
      // A scaled visual viewport cannot preserve the original pointer coordinates.
      emitFrame(cdp,1,frameData(8),{...frameMetadata,pageScaleFactor:2});
    }
    await waitFor(() => cdp.detached);
    castFallbackTime+=181;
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
  await assert.rejects(launchLinuxBrowser(chromium, executable, { headless:false, env:{} }), /私有图形会话/);
  const screen = { headless:false, env:{ DISPLAY:':91' } };
  const window = await launchLinuxBrowser(chromium, executable, screen);
  await assert.rejects(launchLinuxBrowser(chromium, executable, screen), /正在使用/);
  await launchLinuxBrowser(chromium, executable, { env:{} });
  window.emit('disconnected');
  const wayland = await launchLinuxBrowser(chromium, executable, { headless:false, env:{ WAYLAND_DISPLAY:'wayland-1', XDG_RUNTIME_DIR:'/run/user/1000' } });
  assert.deepEqual(launches.at(-1).args, ['--ozone-platform=wayland']);
  wayland.emit('disconnected');
  await assert.rejects(launchLinuxBrowser({ launch:async () => { throw Error('No usable sandbox'); } }, executable), /沙箱启动失败/);
  console.log('通过：Linux 浏览器发现、沙箱启动选项和私有窗口互斥');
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
