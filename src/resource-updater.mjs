import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { APPID, decodeUuid, SERVER } from '../tools/sync-art.mjs';
import { extractTables } from './config.mjs';
import { validateGameplayConfig } from './config-contracts.mjs';
import { activeResources, RESOURCE_APP_VERSION, RESOURCE_DIRECTORY, resourceAppVersion, resourceRelease, resourceScenarios, resourceToken } from './resource-store.mjs';
import { atomicJson, readJson } from './json-store.mjs';
import { DROP_IN_BUNDLES, readProtocolSource } from './protocol-source.mjs';
import { wechatResourceUsers } from './wechat-resource-paths.mjs';
import { installedWechatPackage, wechatMainVersions, WECHAT_MAIN_FILE } from './wechat-package-store.mjs';

const digest = data => createHash('sha256').update(data).digest('hex');
const rows = (tables, name) => Array.isArray(tables[name]?.data) ? tables[name].data : [];

async function downloadJson(fetchImpl, url, maxBytes = 2 * 1024 * 1024, signal) {
  const timeout = AbortSignal.timeout(20000);
  signal?.throwIfAborted();
  const response = await fetchImpl(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    redirect: 'error', cache: 'no-store' });
  if (!response.ok) throw new Error('资源下载失败（HTTP ' + response.status + '）');
  if (!response.body || Number(response.headers.get('content-length')) > maxBytes)
    throw new Error('远程资源为空或超过大小限制');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error('远程资源超过大小限制');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Error('远程资源 JSON 无法解析'); }
}

function importUrl(bundle, index, id) {
  const resolveId = value => typeof value === 'number' && typeof index.uuids?.[value] === 'string'
    ? decodeUuid(index.uuids[value]) : value;
  const uuid = resolveId(id), versions = index.versions?.import;
  if (!resourceToken(uuid) || !Array.isArray(versions) || versions.length % 2) throw new Error(bundle + ' 资源索引不完整');
  const hashes = [];
  for (let i = 0; i < versions.length; i += 2) {
    if (resolveId(versions[i]) === uuid) hashes.push(versions[i + 1]);
  }
  if (hashes.length !== 1 || !resourceToken(hashes[0])) throw new Error(bundle + ' 无法确认唯一的资源版本');
  return SERVER + 'remote/' + bundle + '/import/' + uuid.slice(0, 2) + '/' + uuid + '.' + hashes[0] + '.json';
}

export function compareVersions(left, right) {
  const a = left.split('.').map(Number), b = right.split('.').map(Number);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

function newestWechatPackage() {
  const root = path.join(os.homedir(), 'AppData', 'Roaming', 'Tencent', 'xwechat', 'radium', 'users');
  const { users, inaccessible } = wechatResourceUsers(root);
  let newest = null;
  for (const user of users) {
    const packages = path.join(user, 'applet', 'packages', APPID);
    let entries;
    try { entries = fs.readdirSync(packages, { withFileTypes: true }); }
    catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) continue; throw error; }
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^\d{1,12}$/.test(entry.name)) continue;
      const directory = path.join(packages, entry.name), file = path.join(directory, '__APP__.wxapkg');
      const info = fs.statSync(file, { throwIfNoEntry: false });
      if (!info && !fs.existsSync(path.join(directory, '_src_chunks_.wxapkg'))) continue;
      const version = Number(entry.name), modified = info?.mtimeMs ?? -1;
      if (!newest || version > newest.version || (version === newest.version && modified > newest.modified))
        newest = { user, file, version, modified };
    }
  }
  if (!newest && inaccessible) throw new Error('无法读取本机微信游戏包，请检查微信缓存权限');
  return newest;
}

function readLocalJson(file) {
  const info = fs.lstatSync(file);
  if (!info.isFile() || info.size > 32 * 1024 * 1024) throw new Error('微信资源缓存文件无效');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function cachedWechatAsset(root, entries, url) {
  const cacheUri = entries?.[url]?.url, prefix = 'wxfile://usr/gamecaches/';
  if (typeof cacheUri !== 'string' || !cacheUri.startsWith(prefix)) throw new Error('微信缓存没有对应的版本资源');
  const name = cacheUri.slice(prefix.length);
  if (!name || path.isAbsolute(name) || /[:\0]/.test(name) || name.split(/[\\/]/).some(part => part === '..' || part === '.'))
    throw new Error('微信资源缓存路径无效');
  const file = fs.realpathSync(path.resolve(root, name));
  const relative = path.relative(root, file);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
    throw new Error('微信资源缓存路径无效');
  return readLocalJson(file);
}

function appConfigImport(index) {
  const entries = Object.entries(index?.paths ?? {}).filter(([, row]) => Array.isArray(row) && row[0] === 'appConfig'
    && index.types?.[row[1]] === 'cc.JsonAsset');
  if (entries.length !== 1 || !/^\d{1,8}$/.test(entries[0][0])) throw new Error('无法确认唯一的 appConfig 版本资源');
  const id = Number(entries[0][0]), value = index.uuids?.[id];
  if (typeof value !== 'string') throw new Error('appConfig 资源编号无效');
  const uuid = decodeUuid(value), versions = index.versions?.import;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(uuid) || !Array.isArray(versions))
    throw new Error('appConfig 资源版本无效');
  if (versions.some((key, i) => i % 2 === 0 && (key === id || key === uuid))) return importUrl('resources', index, id);
  const packs = Object.entries(index.packs ?? {}).filter(([, ids]) => Array.isArray(ids) && ids.includes(id));
  if (packs.length !== 1) throw new Error('appConfig 缺少唯一的导入包');
  return importUrl('resources', index, packs[0][0]);
}

function appConfigVersion(raw) {
  const records = [], queue = [raw];
  for (const row of queue) {
    if (!Array.isArray(row)) continue;
    if (row[1] === 'appConfig') records.push(row[2]);
    for (const entry of row) if (Array.isArray(entry)) queue.push(entry);
  }
  const app = records[0];
  if (records.length !== 1 || !resourceAppVersion(app?.config?.version) || app.bundle?.server !== SERVER)
    throw new Error('appConfig 中的客户端版本或资源服务器无效');
  return app.config.version;
}

async function downloadClientBranch(indexUrl, download) {
  const index = await download(indexUrl, 8 * 1024 * 1024);
  return appConfigVersion(await download(appConfigImport(index)));
}

async function discoverPortableBranch(download, candidates) {
  const protocol = candidates.find(file => /\.wxapkg$/i.test(file) && fs.statSync(file, {throwIfNoEntry:false})?.isFile());
  if (!protocol) return null;
  const main = path.join(path.dirname(protocol), WECHAT_MAIN_FILE);
  const info = fs.statSync(main, {throwIfNoEntry:false});
  if (!info?.isFile()) return null;
  if (info.size > 64 * 1024 * 1024) throw new Error('手动放置的微信主包过大');
  try { readProtocolSource(protocol); }
  catch (error) { throw new Error('请检查手动放置的主包和协议分包是否完整', {cause:error}); }
  const { resources } = wechatMainVersions(fs.readFileSync(main));
  return { appVersion:await downloadClientBranch(SERVER + 'remote/resources/config.' + resources + '.json', download),
    source:'portable', cacheVersion:null };
}

async function discoverClientBranch(download, manualProtocols) {
  const uploaded = installedWechatPackage();
  if (uploaded) {
    const appVersion = await downloadClientBranch(SERVER + 'remote/resources/config.' + uploaded.resources + '.json', download);
    return { appVersion, source:'uploaded', cacheVersion:null };
  }
  let main;
  try { main = newestWechatPackage(); }
  catch (error) { throw new Error('无法读取本机微信游戏包以确认资源版本', { cause: error }); }
  if (!main) return discoverPortableBranch(download, manualProtocols);
  let versionIndexUrl;
  try {
    const info = fs.statSync(main.file);
    if (!info.isFile() || info.size > 64 * 1024 * 1024) throw new Error('主包无效');
    const revision = wechatMainVersions(fs.readFileSync(main.file)).resources;
    versionIndexUrl = SERVER + 'remote/resources/config.' + revision + '.json';
  } catch (error) {
    throw new Error('无法确认最新微信游戏主包 v' + main.version + ' 的资源版本，请检查主包是否下载完整', { cause: error });
  }
  try {
    const cache = fs.realpathSync(path.join(main.user, 'applet', 'local', APPID, 'usr', 'gamecaches'));
    const files = readLocalJson(path.join(cache, 'cacheList.json')).files;
    const index = cachedWechatAsset(cache, files, versionIndexUrl);
    return { appVersion:appConfigVersion(cachedWechatAsset(cache, files, appConfigImport(index))),
      source:'cache', cacheVersion:main.version };
  } catch {
    // 缓存缺失时沿最新主包声明的版本取文件，避免落回旧客户端的缓存。
    return { appVersion:await downloadClientBranch(versionIndexUrl, download), source:'cache', cacheVersion:main.version };
  }
}

function validateConfig(tables) {
  if (Object.keys(tables).length < 100) throw new Error('远程配置包不完整');
  validateGameplayConfig(tables);
  for (const key of ['ResourceCfg', 'ItemCfg', 'ModuleOpenCfg', 'WorldParamCfg', 'WorldScenarioCfg', 'StageCfg']) {
    if (!rows(tables, key).length) throw new Error('远程配置缺少 ' + key);
  }
  const stages = rows(tables, 'StageCfg');
  if (stages.some(row => !Number.isSafeInteger(row?.stage) || row.stage < 1
    || !Number.isSafeInteger(row.playerLevel) || row.playerLevel < 0)
    || new Set(stages.map(row => row.stage)).size !== stages.length) throw new Error('远程主线关卡配置无效');
  const scenarios = rows(tables, 'WorldScenarioCfg').map(row => row?.id);
  if (!resourceScenarios(scenarios)) throw new Error('远程场景列表无效');
  for (const id of scenarios) {
    const cities = rows(tables, id + '_CityCfg');
    const costs = rows(tables, id + '_AttackCityConsumeCfg');
    if (!cities.some(city => city?.guildIndex > 0)
      || new Set(cities.map(city => city?.id)).size !== cities.length
      || cities.some(city => !Number.isSafeInteger(city?.id) || city.id < 1))
      throw new Error('场景 ' + id + ' 缺少有效城市配置');
    if (!costs.length || costs.some(row => !Number.isFinite(row?.dist) || row.dist < 0 || !Number.isFinite(row.cost) || row.cost <= 0))
      throw new Error('场景 ' + id + ' 缺少有效行军费用');
  }
  return scenarios;
}

function validateMap(raw, cities, id) {
  const data = raw?.[5]?.[0]?.[2], info = data?.mapInfo;
  if (!Number.isSafeInteger(info?.width) || info.width < 1 || !Number.isSafeInteger(info.height) || info.height < 1
    || !Number.isFinite(info.tileWidth) || info.tileWidth <= 0 || !Number.isFinite(info.tileHeight) || info.tileHeight <= 0
    || !Array.isArray(data.mapData) || data.mapData.length !== info.width * info.height
    || data.mapData.some(value => !Number.isSafeInteger(value) || value < 0))
    throw new Error('场景 ' + id + ' 地图格子数据不完整');
  for (const city of cities) {
    const grid = data.cityInfo?.[city.id]?.gridIdx;
    if (!Number.isSafeInteger(grid) || grid < 0 || grid >= data.mapData.length || data.mapData[grid] % 1000 !== city.id)
      throw new Error('场景 ' + id + ' 地图与城市配置不匹配');
  }
}

function filesMatch(current) {
  try {
    return [current.configFile, ...Object.values(current.mapFiles)]
      .every(file => digest(fs.readFileSync(file)) === current.checksums?.[path.basename(file)]);
  } catch { return false; }
}

function snapshotIdentity(resources) {
  return resources && resources.generation + ':' + resources.version;
}

function activate(root, metadata, files) {
  const stage = path.join(root, metadata.generation + '.tmp');
  const pointer = path.join(root, 'active-' + randomUUID() + '.tmp');
  fs.mkdirSync(root, { recursive: true });
  try {
    if (files) {
      fs.mkdirSync(stage);
      for (const [file, contents] of Object.entries(files)) fs.writeFileSync(path.join(stage, file), contents);
      fs.renameSync(stage, path.join(root, metadata.generation));
    }
    // 发布点只有一个。旧目录保留给仍在执行的读者。
    fs.writeFileSync(pointer, JSON.stringify(metadata));
    fs.renameSync(pointer, path.join(root, 'active.json'));
  } finally {
    if (fs.existsSync(stage)) {
      for (const file of Object.keys(files ?? {})) fs.rmSync(path.join(stage, file), { force: true });
      fs.rmdirSync(stage);
    }
    fs.rmSync(pointer, { force: true });
  }
}

export async function readResourceRelease({ root = RESOURCE_DIRECTORY, appVersion, announcedAppVersion,
  manualProtocols = process.env.CW_PROTO_BUNDLE ? [process.env.CW_PROTO_BUNDLE] : DROP_IN_BUNDLES, fetchImpl = fetch, signal } = {}) {
  const download = (url, maxBytes) => downloadJson(fetchImpl, url, maxBytes, signal);
  signal?.throwIfAborted();
  let client = null;
  if (appVersion === undefined) {
    // 服务器通知的分支只用于查发布状态，实际同步仍以已就绪的主包为准。
    const announced = resourceAppVersion(announcedAppVersion) ? announcedAppVersion : null;
    try { client = await discoverClientBranch(download, manualProtocols); }
    catch (error) { if (!announced) throw error; }
    const known = activeResources(root)?.appVersion;
    appVersion = [known, client?.appVersion, announced].filter(Boolean).reduce((latest, version) => compareVersions(version, latest) > 0 ? version : latest,
      RESOURCE_APP_VERSION);
  }
  if (!resourceAppVersion(appVersion)) throw new Error('客户端版本应为三段数字，例如 ' + RESOURCE_APP_VERSION);
  let manifest;
  try { manifest = await download(SERVER + appVersion + '/version.manifest'); }
  catch (error) { throw new Error('客户端 ' + appVersion + ' 发布清单读取失败：' + error.message, { cause: error }); }
  const configVersion = manifest?.bundleVers?.config_cn, mapVersion = manifest?.bundleVers?.world_map;
  const version = manifest?.version;
  if (!resourceRelease(version, appVersion) || !resourceToken(configVersion) || !resourceToken(mapVersion))
    throw new Error('远程版本清单不匹配或缺少配置、地图版本');
  return { appVersion, version, configVersion, mapVersion, client, bundleVersions:manifest.bundleVers };
}

export async function syncResources({ root = RESOURCE_DIRECTORY, appVersion, fetchImpl = fetch, signal } = {}) {
  const download = (url, maxBytes) => downloadJson(fetchImpl, url, maxBytes, signal);
  const release = await readResourceRelease({ root, appVersion, fetchImpl, signal });
  const { version, configVersion, mapVersion } = release;
  appVersion = release.appVersion;
  const current = activeResources(root);
  if (current && compareVersions(version, current.version) < 0)
    throw new Error('远程清单 ' + version + ' 低于当前成套版本 ' + current.version + '，已保留当前资源');
  if (current?.appVersion === appVersion && current.configVersion === configVersion && current.mapVersion === mapVersion && filesMatch(current)) {
    if (current.version !== version) {
      const { directory, configFile, mapFiles, ...metadata } = current;
      signal?.throwIfAborted();
      activate(root, { ...metadata, version });
    }
    return { status: 'current', version, maps: current.scenarios.length };
  }

  const configIndex = await download(SERVER + 'remote/config_cn/config.' + configVersion + '.json');
  const packIds = Object.keys(configIndex?.packs ?? {});
  if (!packIds.length || packIds.length > 16) throw new Error('配置资源索引缺少有效数据包');
  const packs = [];
  for (const id of packIds) packs.push(await download(importUrl('config_cn', configIndex, id), 64 * 1024 * 1024));
  const config = packs.length === 1 ? packs[0] : packs;
  const tables = extractTables(config), scenarios = validateConfig(tables);
  const mapIndex = await download(SERVER + 'remote/world_map/config.' + mapVersion + '.json');
  const files = { 'config.json': JSON.stringify(config) };
  const downloadedMaps = new Map();
  for (const id of scenarios) {
    const scenario = rows(tables, 'WorldScenarioCfg').find(row => row.id === id);
    const assetName = Object.hasOwn(scenario, 'map') ? scenario.map : 'world_map' + id;
    if (typeof assetName !== 'string' || !/^world_map[1-9]\d{0,9}$/.test(assetName))
      throw new Error('场景 ' + id + ' 的地图资源名称无效');
    if (!downloadedMaps.has(assetName)) {
      const entries = Object.entries(mapIndex?.paths ?? {}).filter(([, row]) => row?.[0] === assetName && mapIndex.types?.[row[1]] === 'cc.JsonAsset');
      if (entries.length !== 1) throw new Error('地图资源索引无法确认场景 ' + id + ' 的 ' + assetName);
      downloadedMaps.set(assetName, await download(importUrl('world_map', mapIndex, Number(entries[0][0])), 64 * 1024 * 1024));
    }
    const map = downloadedMaps.get(assetName);
    validateMap(map, rows(tables, id + '_CityCfg'), id);
    files['world_map' + id + '.json'] = JSON.stringify(map);
  }
  // 命令行和网页可同时运行，发布时以最新指针为准。
  const latest = activeResources(root);
  if (snapshotIdentity(latest) !== snapshotIdentity(current)) {
    if (latest?.version === version && latest.configVersion === configVersion && latest.mapVersion === mapVersion && filesMatch(latest))
      return { status: 'current', version, maps: latest.scenarios.length };
    throw new Error('资源版本已被另一项同步更新，请刷新版本状态后重试');
  }
  const generation = digest(JSON.stringify([appVersion, configVersion, mapVersion])).slice(0, 16) + '-' + randomUUID();
  signal?.throwIfAborted();
  activate(root, { generation, appVersion, version, configVersion, mapVersion, scenarios, activatedAt: new Date().toISOString(),
    checksums: Object.fromEntries(Object.entries(files).map(([file, contents]) => [file, digest(contents)])) }, files);
  return { status: 'updated', version, tables: Object.keys(tables).length, maps: scenarios.length };
}

export function createResourceUpdateController({ file, sync, blockedReason = '', onEvent = () => {},
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const intervalMinutes = 30;
  let enabled = false, settingsError = '';
  try {
    const settings = readJson(file, { version: 1, enabled: false });
    if (settings?.version !== 1 || typeof settings.enabled !== 'boolean') throw new Error('自动更新设置格式错误');
    enabled = settings.enabled;
  } catch (error) { settingsError = error.message; }

  let timer = null, job = null, closed = false, lastCheckedAt = null, nextCheckAt = null, error = '';
  const active = () => enabled && !blockedReason && !closed;
  function clearSchedule() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    nextCheckAt = null;
  }
  function schedule() {
    if (!active()) return;
    const delay = intervalMinutes * 60_000;
    nextCheckAt = now() + delay;
    timer = setTimer(() => { timer = null; nextCheckAt = null; checkInBackground(); }, delay);
    timer?.unref?.();
  }

  async function check(background = false) {
    if (closed) throw new Error('资源更新已停止');
    if (background && !active()) return;
    if (job) {
      if (job.controller.signal.aborted) {
        await job.promise.catch(() => {});
        return check(background);
      }
      if (!background) job.manual = true;
      return job.promise;
    }
    clearSchedule();
    error = '';
    const request = { controller: new AbortController(), manual: !background };
    const { signal } = request.controller;
    request.promise = Promise.resolve().then(() => {
      signal.throwIfAborted();
      return sync({ signal });
    }).then(result => {
      if (background && result.status === 'updated') onEvent('info', '资源已自动同步到 ' + result.version);
      return result;
    }).catch(failure => {
      if (!signal.aborted) {
        error = failure.message;
        if (background) onEvent('warn', '资源自动更新失败，继续使用已有资源：' + error);
      }
      throw failure;
    }).finally(() => {
      if (!signal.aborted) lastCheckedAt = now();
      job = null;
      schedule();
    });
    job = request;
    return request.promise;
  }
  function checkInBackground() { void check(true).catch(() => {}); }

  return {
    view: () => ({ enabled, active: active(), blockedReason, intervalMinutes, updating: !!job && !job.controller.signal.aborted,
      lastCheckedAt, nextCheckAt, error, settingsError }),
    start: checkInBackground,
    check: () => check(),
    setEnabled(value) {
      if (typeof value !== 'boolean') throw new Error('请选择开启或关闭自动更新');
      if (value && blockedReason) throw new Error(blockedReason);
      if (value === enabled && !settingsError) return;
      atomicJson(file, { version: 1, enabled: value });
      enabled = value;
      settingsError = '';
      if (enabled) checkInBackground();
      else {
        clearSchedule();
        if (job && !job.manual) job.controller.abort();
      }
    },
    async close() {
      closed = true;
      clearSchedule();
      job?.controller.abort();
      await job?.promise.catch(() => {});
    },
  };
}
