import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { DEFAULT_GATEWAY } from './client.mjs';
import { atomicJson } from './json-store.mjs';
import { decodeUuid } from '../tools/sync-art.mjs';

const GAME_ID = 'tt76340089e939a1bf02';
const cdn = new URL('https://dhyaoj-cdn.khlgamen.com/HotUpdateRes/tt/');
const versionName = /^\d{1,6}(?:\.\d{1,6}){2,3}$/;
const workCache = path.resolve(import.meta.dirname, '../work/douyin-cache');
const generationName = /^\d{1,6}(?:\.\d{1,6}){2,3}-[0-9a-f]{24}$/;
const sdkFile = 'subpackages/minisdk/ttMiniSuperSDK.js';
const gameFile = 'subpackages/main/game.js';
const resourceHash = /^[0-9a-f]{5,32}$/i;
const publisherHosts = new Set([
  'api.gzxianc.com', 'api.gzxiancheng.com', 'minigame.ewan.cn', 'minigame-channel.cwmob.cn',
  'minigame.diomasce.com', 'cdn.gzxianc.com', 'ctu-constantid.ewan.cn', 'logs.yiworld.com',
  'logs-v4.yiworld.com', 'logs-v6.yiworld.com', 'minigame-log.ewan.cn', 'logs.miaogame.cn',
  'logs-v4.miaogame.cn', 'logs-v6.miaogame.cn', 'minigame-log.miaogame.cn',
]);

export class DouyinLoginError extends Error {
  constructor(message) { super(message); this.name = 'DouyinLoginError'; }
}

function cachedFile(root, relative, limit) {
  const file = fs.realpathSync(path.join(root, relative));
  const entry = path.relative(root, file);
  if (entry.startsWith('..' + path.sep) || path.isAbsolute(entry)) throw Error('缓存路径无效');
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > limit) throw Error('缓存文件无效');
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
}

function readCacheVersion(root) {
  const files = fs.readdirSync(path.join(root, 'src')).filter(file => /^settings(?:\.[a-z0-9]+)?\.json$/i.test(file));
  if (files.length !== 1) return null;
  const settingsText = cachedFile(root, path.join('src', files[0]), 3_000_000);
  const settings = JSON.parse(settingsText);
  const bundle = settings.assets?.bundleVers?.resources;
  if (settings.assets?.server !== cdn.href || !resourceHash.test(bundle ?? '')) return null;
  const sdk = cachedFile(root, sdkFile, 3_000_000), game = cachedFile(root, gameFile, 40_000_000);
  return sdk && game ? { bundle, sdk, game, settingsText } : null;
}

function desktopCache(appData) {
  if (!appData) return null;
  const directory = path.join(appData, 'douyin', 'microGameCache', 'resource', 'packages', GAME_ID);
  let entries;
  try { entries = fs.readdirSync(directory, { withFileTypes:true }); }
  catch { return null; }
  const versions = entries.filter(entry => entry.isDirectory() && versionName.test(entry.name));
  versions.sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric:true }));
  for (const { name } of versions) {
    try {
      const root = fs.realpathSync(path.join(directory, name));
      const assets = readCacheVersion(root);
      if (assets) return { ...assets, version:name };
    } catch { /* 尝试客户端保留的下一份完整版本。 */ }
  }
  return null;
}

function cacheFingerprint({ settingsText, sdk, game }) {
  const hash = createHash('sha256');
  for (const value of [settingsText, sdk, game]) hash.update(String(value.length) + ':').update(value);
  return hash.digest('hex').slice(0, 24);
}

function syncedCache(directory) {
  try {
    const root = fs.realpathSync(directory);
    const { generation } = JSON.parse(cachedFile(root, 'active.json', 8192));
    if (typeof generation !== 'string' || !generationName.test(generation)) return null;
    const versionRoot = fs.realpathSync(path.join(root, generation));
    if (path.dirname(versionRoot) !== root || path.basename(versionRoot) !== generation) return null;
    const assets = readCacheVersion(versionRoot);
    return assets && cacheFingerprint(assets) === generation.slice(-24) ? assets : null;
  } catch { return null; }
}

export function readDouyinGameCache(appData = process.env.APPDATA, directory = workCache) {
  const assets = desktopCache(appData) ?? syncedCache(directory);
  if (!assets) throw new DouyinLoginError('请先用电脑版抖音打开一次《疯狂水世界》，再同步 work/douyin-cache 中的完整游戏资源。');
  const { bundle, sdk, game } = assets;
  return { bundle, sdk, game };
}

export function exportDouyinGameCache(appData = process.env.APPDATA, directory = workCache) {
  const assets = desktopCache(appData);
  if (!assets) throw new DouyinLoginError('请先用电脑版抖音打开一次《疯狂水世界》，等游戏资源下载完成。');
  const { version, settingsText, sdk, game } = assets;
  const files = [['src/settings.json', settingsText], [sdkFile, sdk], [gameFile, game]];
  const fingerprint = cacheFingerprint(assets), generation = version + '-' + fingerprint;
  fs.mkdirSync(directory, { recursive:true, mode:0o700 });
  const root = fs.realpathSync(directory), target = path.join(root, generation);
  if (!fs.existsSync(target)) {
    const staging = fs.mkdtempSync(path.join(root, '.export-'));
    try {
      for (const [name, value] of files) {
        const destination = path.join(staging, name);
        fs.mkdirSync(path.dirname(destination), { recursive:true });
        fs.writeFileSync(destination, value, { mode:0o600 });
      }
      try { fs.renameSync(staging, target); }
      catch (error) { if (!fs.existsSync(target)) throw error; }
    } finally { fs.rmSync(staging, { recursive:true, force:true }); }
  }
  const saved = fs.realpathSync(target) === target && readCacheVersion(target);
  if (!saved || cacheFingerprint(saved) !== fingerprint)
    throw new DouyinLoginError('已同步的抖音资源不完整，请检查 work/douyin-cache 中的对应版本目录。');
  atomicJson(path.join(root, 'active.json'), { generation });
  return { version, directory:root };
}

async function boundedText(response, limit) {
  if (!response.body || Number(response.headers.get('content-length')) > limit) throw Error('响应无效');
  const chunks = [], reader = response.body.getReader();
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks).toString('utf8');
      length += value.byteLength;
      if (length > limit) throw Error('响应过大');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
}

async function publicGameVersion(bundle, fetchImpl, signal) {
  const read = async file => {
    const response = await fetchImpl(new URL(file, cdn), {
      signal:AbortSignal.any([signal, AbortSignal.timeout(15_000)]), redirect:'error',
    });
    if (!response.ok) throw Error('游戏资源响应失败');
    return JSON.parse(await boundedText(response, 8_000_000));
  };
  try {
    if (!resourceHash.test(bundle)) throw Error('游戏资源编号无效');
    const index = await read(`remote/resources/config.${bundle}.json`);
    const matches = Object.entries(index.paths ?? {}).filter(([, row]) => row?.[0] === 'appConfig');
    if (matches.length !== 1 || !/^\d+$/.test(matches[0][0])) throw Error('游戏版本条目无效');
    const key = Number(matches[0][0]), uuid = decodeUuid(index.uuids?.[key]);
    const ids = index.versions?.import ?? [];
    const hashAt = ids.findIndex((id, i) => i % 2 === 0 && Number(id) === key);
    const hash = hashAt >= 0 ? ids[hashAt + 1] : null;
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(uuid) || !resourceHash.test(hash ?? '')) throw Error('游戏资源索引无效');
    const asset = await read(`remote/resources/import/${uuid.slice(0, 2)}/${uuid}.${hash}.json`);
    const work = [asset], configs = [];
    for (let i = 0; i < work.length && i < 60_000; i++) {
      const value = work[i];
      if (!value || typeof value !== 'object') continue;
      if (value.config?.version && value.bundle?.server === cdn.href) configs.push(value.config.version);
      for (const child of Object.values(value)) if (child && typeof child === 'object') work.push(child);
    }
    if (configs.length !== 1 || !versionName.test(configs[0])) throw Error('游戏版本未确认');
    const manifest = await read(`${configs[0]}/version.manifest`);
    if (!versionName.test(manifest.version) || manifest.isServerMaintenance ||
      (manifest.loginServer && manifest.loginServer !== DEFAULT_GATEWAY)) throw Error('游戏版本或网关未确认');
    return manifest.version;
  } catch {
    signal.throwIfAborted();
    throw new DouyinLoginError('抖音小游戏版本尚未确认，请更新电脑抖音中的游戏或稍后重试。');
  }
}

async function readMiniGameCode(sessionId, fetchImpl, signal) {
  if (typeof sessionId !== 'string' || !/^[^\s\x00-\x1f\x7f]{1,4096}$/.test(sessionId)) throw new DouyinLoginError('抖音登录状态已过期。');
  const url = new URL('https://minigame.zijieapi.com/mgplatform/api/apps/v3/login');
  url.search = new URLSearchParams({ appid:GAME_ID, aid:'6383', anonymousid:'' });
  try {
    const response = await fetchImpl(url, { redirect:'error', signal:AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      headers:{ 'X-Tma-Host-Sessionid':sessionId, 'X-Tma-Host-Deviceid':'' } });
    if (!response.ok) throw Error('授权响应失败');
    const result = JSON.parse(await boundedText(response, 2_000_000));
    if (result.err_no !== 0 || result.data?.isLogin !== true || typeof result.data.code !== 'string' || !result.data.code) throw Error('授权结果未确认');
    return { code:result.data.code, anonymousCode:result.data.anonymousCode ?? '', isLogin:true };
  } catch {
    signal.throwIfAborted();
    throw new DouyinLoginError('抖音小游戏授权未完成，请在官方页面完成验证后重试。');
  }
}

async function publisherRequest(request, fetchImpl, signal) {
  const url = new URL(request.url), method = String(request.method || 'GET').toUpperCase();
  if (url.protocol !== 'https:' || !publisherHosts.has(url.hostname) || url.username || url.password || url.port ||
    !['GET', 'POST'].includes(method)) throw Error('小游戏请求目标无效');
  const headers = {};
  for (const [key, value] of Object.entries(request.headers ?? {})) {
    if (!/^(?:host|cookie|authorization|proxy-authorization|x-tma-host-sessionid)$/i.test(key) &&
      (typeof value === 'string' || typeof value === 'number')) headers[key] = String(value);
  }
  let body;
  if (method === 'GET' && request.data && typeof request.data === 'object') {
    for (const [key, value] of Object.entries(request.data)) if (value != null) url.searchParams.set(key, String(value));
  } else if (method === 'POST' && request.data != null) {
    body = typeof request.data === 'string' ? request.data : JSON.stringify(request.data);
    if (Buffer.byteLength(body) > 2_000_000) throw Error('小游戏请求过大');
  }
  const response = await fetchImpl(url, { method, headers, body, redirect:'error', signal:AbortSignal.any([signal, AbortSignal.timeout(20_000)]) });
  let data = await boundedText(response, 2_000_000);
  if (request.dataType !== 'text') { try { data = JSON.parse(data); } catch {} }
  return { statusCode:response.status, data, header:Object.fromEntries(response.headers.entries()) };
}

// Run the installed publisher SDK in a fresh, offline browser context. Its
// only I/O is the bounded game login bridge. The context has no website cookies.
export async function loginWithDouyinGameSdk(browser, cache, { fetchImpl, sessionId, signal }) {
  const context = await browser.newContext({ offline:true, serviceWorkers:'block', acceptDownloads:false });
  const onAbort = () => void context.close().catch(() => {});
  signal.addEventListener('abort', onAbort, { once:true });
  try {
    signal.throwIfAborted();
    const page = await context.newPage();
    await page.exposeBinding('cwPublisherRequest', ({ page:caller }, request) => {
      if (caller !== page || page.url() !== 'about:blank') throw Error('小游戏会话已失效');
      return publisherRequest(request, fetchImpl, signal);
    });
    await page.exposeBinding('cwGameLoginCode', ({ page:caller }) => {
      if (caller !== page || page.url() !== 'about:blank') throw Error('小游戏会话已失效');
      return readMiniGameCode(sessionId, fetchImpl, signal);
    });
    await page.evaluate(info => {
      const done = (options, promise) => {
        let cancelled = false;
        promise.then(result => { if (!cancelled) { options.success?.(result); options.complete?.(result); } },
          () => { if (!cancelled) options.fail?.({ errMsg:'小游戏授权请求未完成' }); });
        return { abort:() => { cancelled = true; } };
      };
      const storage = new Map();
      const copy = value => structuredClone(value), noop = () => {};
      const api = {
        getSystemInfoSync:() => copy(info), getSystemInfo:options => options.success?.(copy(info)),
        getNetworkType:options => options.success?.({ networkType:info.networkType }),
        getSetting:options => options.success?.({ authSetting:{} }),
        getLaunchOptionsSync:() => ({ scene:'', query:{} }), getEnterOptionsSync:() => ({ scene:'', query:{} }),
        getStorageSync:key => storage.has(key) ? copy(storage.get(key)) : '',
        setStorageSync:(key, value) => storage.set(key, copy(value)), removeStorageSync:key => storage.delete(key),
        getStorage:options => options.success?.({ data:storage.get(options.key) }),
        setStorage:options => { storage.set(options.key, copy(options.data)); options.success?.({}); },
        removeStorage:options => { storage.delete(options.key); options.success?.({}); },
        canIUse:() => false, login:options => done(options, window.cwGameLoginCode()),
        getGameRecorderManager:() => ({ onError:noop, onStart:noop, onStop:noop }),
        onShow:noop, onHide:noop, onError:noop, onMemoryWarning:noop, onNetworkStatusChange:noop, offNetworkStatusChange:noop,
        request:options => done(options, window.cwPublisherRequest({ url:options.url, method:options.method,
          headers:options.header, data:options.data, dataType:options.dataType })),
      };
      window.tt = new Proxy(api, { get:(target, key) => Object.hasOwn(target, key) ? target[key] : options => options?.fail?.({ errMsg:'小游戏接口暂不可用' }) });
      window.__tt_define__ = (name, factory) => {
        if (name === 'subpackages/minisdk/ttMiniSuperSDK.js') window.cwGameSdkFactory = factory;
      };
    }, { platform:'windows', system:`Windows ${os.release()}`, model:'PC', brand:'', version:'', SDKVersion:'',
      language:'zh_CN', networkType:'wifi', pixelRatio:1, screenWidth:1280, screenHeight:720,
      windowWidth:1280, windowHeight:720, appName:'Douyin' });
    await page.addScriptTag({ content:cache.sdk });
    const start = cache.game.indexOf('System.register("chunks:///_virtual/TTEWanSDK.ts"');
    const end = start < 0 ? -1 : cache.game.indexOf('new ttEwSDK', start);
    if (end < 0 || end-start > 50_000) throw Error('小游戏 SDK 配置缺失');
    const segment = cache.game.slice(start, end);
    return await page.evaluate(async moduleSource => {
      const factory = window.cwGameSdkFactory;
      if (typeof factory !== 'function') throw Error('小游戏 SDK 未找到');
      const module = { exports:{} };
      factory(() => { throw Error('小游戏 SDK 外部模块不可用'); }, module, module.exports, undefined,
        Promise, setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame, cancelAnimationFrame, window);
      const sdk = typeof EworldSDKManager === 'undefined' ? window.EworldSDKManager : EworldSDKManager;
      const options = { appId:moduleSource.match(/\.APP_ID="([^"]+)"/)?.[1],
        appSecretKey:moduleSource.match(/\.APP_SECRET_KEY="([^"]+)"/)?.[1], isLandscape:false };
      if (!sdk || !options.appId || !options.appSecretKey) throw Error('小游戏 SDK 配置无效');
      const call = (method, params = {}) => new Promise((resolve, reject) => {
        sdk[method]({ ...params, onSuccess:resolve, onFailed:() => reject(Error('小游戏认证未完成')) });
      });
      await call('init', options);
      const login = await call('login');
      const client = await call('getDataInfo');
      return { login:{ openId:login?.openId, token:login?.token, sign:login?.sign, timestamp:login?.timestamp,
        isAuth:login?.isAuth === true, birthday:typeof login?.birthday === 'string' ? login.birthday : '' },
        client:{ appId:client?.appId, channelId:client?.channelId, did:client?.did } };
    }, segment);
  } finally {
    signal.removeEventListener('abort', onAbort);
    await context.close().catch(() => {});
  }
}

export async function exchangeDouyinGameLogin({ browser, cache, sessionId, signal, fetchImpl = fetch, runSdk = loginWithDouyinGameSdk }) {
  const clientVersion = await publicGameVersion(cache.bundle, fetchImpl, signal);
  try {
    const { login, client } = await runSdk(browser, cache, { fetchImpl, sessionId, signal });
    signal.throwIfAborted();
    const text = value => typeof value === 'string' && value.length > 0 && value.length <= 65_536;
    const timestamp = String(login?.timestamp ?? '');
    if (![login?.openId, login?.token, login?.sign, client?.appId, client?.channelId].every(text) ||
      !/^[1-9]\d{0,18}$/.test(timestamp) || BigInt(timestamp) > 9223372036854775807n) throw Error('小游戏授权字段不完整');
    return { source:'douyin', url:DEFAULT_GATEWAY, capturedAt:new Date().toISOString(), login:{
      language:'zh_CN', systemLanguage:'zh-CN', worldId:0,
      eworldParams:{ openId:login.openId, token:login.token, sign:login.sign, timestamp },
      eworldClientInfo:{ appId:client.appId, channelId:client.channelId, did:typeof client.did === 'string' ? client.did : '',
        clientVersion, originVersion:'', platform:'5', networkType:'Wifi', deviceModule:'', sc:'', extc:'', biz:'',
        isAuth:login.isAuth === true, birthday:typeof login.birthday === 'string' ? login.birthday : '' },
    } };
  } catch {
    signal.throwIfAborted();
    throw new DouyinLoginError('抖音游戏登录未完成，请在电脑版抖音更新游戏后重新扫码。');
  }
}
