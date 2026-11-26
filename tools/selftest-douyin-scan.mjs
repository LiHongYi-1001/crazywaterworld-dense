import assert from 'node:assert/strict';
import vm from 'node:vm';
import { setTimeout as sleep } from 'node:timers/promises';
import { createDouyinLogin } from '../src/douyin-login.mjs';
import { exchangeDouyinGameLogin, readDouyinGameCache } from '../src/douyin-game-login.mjs';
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
  const state = { qr, verification:false, expired:false, cookies:[], exchanges:0, closes:0 };
  const page = { url:() => 'https://www.douyin.com/', isClosed:() => false, goto:async () => {} };
  const context = { cookies:async () => state.cookies, pages:() => [page], newPage:async () => page };
  const login = createDouyinLogin({ pollEvery:5, prepare:() => ({}), readPage:async () => ({ ...state }),
    launch:async () => ({ newContext:async () => context, close:async () => { state.closes++; } }),
    exchange:async () => { state.exchanges++; return mockCredential; }, ...options });
  return { login, state };
}

const fixture = loginFixture();
try {
  const { id } = fixture.login.start();
  await waitFor(() => fixture.login.status(id).phase === 'waiting');
  assert.equal(fixture.login.status(id).qrImage, qr);
  fixture.state.qr = verifyingQr;
  fixture.state.verification = true;
  await waitFor(() => fixture.login.status(id).phase === 'verifying');
  assert.equal(fixture.login.status(id).qrImage, verifyingQr);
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
const noCache = createDouyinLogin({ prepare:() => readDouyinGameCache(''), launch:() => assert.fail('没有缓存时不得启动浏览器') });
assert.match(noCache.start().error, /电脑版抖音打开一次/);
await noCache.close();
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
