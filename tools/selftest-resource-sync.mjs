import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createResourceUpdateController, readResourceRelease, syncResources } from '../src/resource-updater.mjs';
import { activeResources } from '../src/resource-store.mjs';
import { loadMapAsset } from '../src/world.mjs';
import { APPID, SERVER, syncArt } from './sync-art.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-resource-sync-'));
const cacheRoot = path.join(root, 'work/cdn');
const resources = path.join(cacheRoot, 'resources');
const previousHome = os.homedir, previousOverride = process.env.CW_CONFIG_PACK;
const previousData = process.env.CW_DATA_DIR;
process.env.CW_DATA_DIR = path.join(root, 'data');
let passed = 0;
const test = async (name, work) => { await work(); passed++; console.log('通过：' + name); };
const cdn = { revision: 1, release: 1, transform: null, requests: [] };
const branch = '1.15.1';
const releaseVersion = number => branch + '.' + number;
const fixed = path.join(root, 'fixed.json'), local = path.join(cacheRoot, 'config_cn_pack.json');
const wechat = path.join(root, 'AppData/Roaming/Tencent/xwechat/radium/users/fixture/applet/local/wx2ea52a972ea18e5e/usr/gamecaches/config_cn/123.json');

function configPack(label) {
  const tables = {
    ResourceCfg: [{ id: 'GOLD', show_name: '金币' }], ItemCfg: [{ id: '汽油' }],
    ModuleOpenCfg: [{ moduleId: '世界', playerLevel: 16 }], WorldParamCfg: [{ paramName: '耐久', paramValue: 100 }],
    WorldScenarioCfg: [{ id: 1 }, { id: 2 }], StageCfg: [{ stage: 1, playerLevel: 1 }],
    BuildingProduceCfg: [{ buildType: '材料厂', itemId: '布匹', unlockLevel: 1, produceTime: 300, costItem: [['碎布', 20]] }],
    FarmlandPlantCfg: [{ id: '小麦', time: 300, produceNum: 10, material: ['小麦种子', 1] }],
    MuseumExpeditionStageCfg: [{ stageId: 1, exploreTime: 300 }],
    MuseumExploreTimeFactorCfg: [{ factor: 1, playerLevel: 15 }],
    MuseumExpeditionTeamCfg: [{ teamCount: 1, playerLevel: 15 }],
    MarkerCfg: [{ label }],
  };
  for (const id of [1, 2]) {
    tables[id + '_CityCfg'] = [{ id: 1, guildIndex: 7 }, { id: 2, guildIndex: 8 }];
    tables[id + '_AttackCityConsumeCfg'] = [{ dist: 1, cost: cdn.revision * 0.4 }];
  }
  for (let i = 0; i < 100; i++) tables['Extra' + i] = [];
  return Object.entries(tables).map(([name, data], index) => [index, name, { data }]);
}

const mapPack = () => [null, null, null, null, null, [[0, 'map', {
  mapInfo: { width: 2, height: 2, tileWidth: 100 * cdn.revision, tileHeight: 75 },
  mapData: [1001, 1002, 1001, 1002], cityInfo: { 1: { gridIdx: 0 }, 2: { gridIdx: 1 } },
}]]];
const responses = [
  [/\/1\.15\.1\/version\.manifest$/, () => ({ version: releaseVersion(cdn.release),
    bundleVers: { config_cn: 'cfg' + cdn.revision, world_map: 'map' + cdn.revision } })],
  [/\/config_cn\/config\.cfg\d+\.json$/, () => ({
    packs: { abconfig: [0] }, uuids: ['abconfig'], versions: { import: [0, 'p' + cdn.revision] },
  })],
  [/\/config_cn\/import\/ab\/abconfig\.p\d+\.json$/, () => configPack('同步 ' + cdn.revision)],
  [/\/world_map\/config\.map\d+\.json$/, () => ({
    paths: { 0: ['world_map1', 0], 1: ['world_map2', 0] },
    types: ['cc.JsonAsset'], uuids: ['abmap1', 'abmap2'], versions: { import: [0, 'm' + cdn.revision, 1, 'm' + cdn.revision] },
  })],
  [/\/world_map\/import\/ab\/abmap[12]\.m\d+\.json$/, mapPack],
];
async function fetchImpl(url, options) {
  assert.equal(new URL(url).hostname, 'dhyaoj-cdn.khlgamen.com');
  assert.equal(options.redirect, 'error');
  assert.equal(options.cache, 'no-store');
  const pathname = new URL(url).pathname;
  cdn.requests.push(pathname);
  const found = responses.find(([pattern]) => pattern.test(pathname));
  assert.ok(found, '未声明的 CDN 资源路径');
  const data = found[1]();
  return cdn.transform?.(pathname, data) ?? new Response(JSON.stringify(data));
}
const sync = () => syncResources({ root: resources, fetchImpl });
const readPointer = () => fs.readFileSync(path.join(resources, 'active.json'), 'utf8');
const marker = config => config.tables.MarkerCfg.data[0].label;

function writeMainPackage(file, revision) {
  writePackage(file, '/src/settings.fixture.json', Buffer.from(JSON.stringify({ assets: { server: SERVER, bundleVers: {
    resources: revision, config_cn: 'preinstalled-not-current', world_map: 'preinstalled-not-current',
  } } })));
}

function writePackage(file, entry, metadata) {
  const name = Buffer.from(entry);
  const indexSize = 16 + name.length, bodyAt = 14 + indexSize;
  const packageBytes = Buffer.alloc(bodyAt + metadata.length);
  packageBytes[0] = 0xbe;
  packageBytes[13] = 0xed;
  packageBytes.writeUInt32BE(indexSize, 5);
  packageBytes.writeUInt32BE(metadata.length, 9);
  packageBytes.writeUInt32BE(1, 14);
  packageBytes.writeUInt32BE(name.length, 18);
  name.copy(packageBytes, 22);
  packageBytes.writeUInt32BE(bodyAt, bodyAt - 8);
  packageBytes.writeUInt32BE(metadata.length, bodyAt - 4);
  metadata.copy(packageBytes, bodyAt);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, packageBytes);
}

try {
  fs.mkdirSync(path.join(root, 'src'));
  for (const name of ['config.mjs', 'resource-store.mjs', 'wechat-resource-paths.mjs'])
    fs.copyFileSync(new URL('../src/' + name, import.meta.url), path.join(root, 'src', name));
  fs.mkdirSync(cacheRoot, { recursive: true });
  fs.mkdirSync(path.dirname(wechat), { recursive: true });
  fs.writeFileSync(local, JSON.stringify(configPack('项目副本')));
  fs.utimesSync(local, 1000, 1000);
  fs.writeFileSync(wechat, JSON.stringify([...configPack('微信'), 'x'.repeat(1_000_000)]));
  fs.writeFileSync(fixed, JSON.stringify(configPack('指定')));
  const before = [fixed, local, wechat].map(file => fs.readFileSync(file));
  os.homedir = () => root;
  delete process.env.CW_CONFIG_PACK;
  const { findConfigPack, findLocalConfigPack, getConfig, resourceVersionView } =
    await import(pathToFileURL(path.join(root, 'src/config.mjs')));

  await test('只读状态默认无后台更新，按现有方式使用较新的微信缓存', () => {
    assert.equal(resourceVersionView().source, 'wechat');
    assert.equal(resourceVersionView().backgroundEnabled, false);
    assert.equal(resourceVersionView().managed, null);
    assert.equal(marker(getConfig()), '微信');
    assert.equal(cdn.requests.length, 0);
  });

  await test('指定文件继续优先，手动同步完整配置和地图，不碰本地或微信缓存', async () => {
    process.env.CW_CONFIG_PACK = fixed;
    assert.equal((await sync()).maps, 2);
    assert.equal(cdn.requests.length, 6);
    assert.equal(findConfigPack(), fixed);
    assert.equal(marker(getConfig()), '指定');
    assert.equal(resourceVersionView().source, 'specified');
    assert.equal(resourceVersionView().managed.version, releaseVersion(1));
    assert(!JSON.stringify(resourceVersionView()).includes(root));
    delete process.env.CW_CONFIG_PACK;
    assert.equal(findLocalConfigPack(), wechat);
    assert.equal(findConfigPack(), activeResources(resources).configFile);
    assert.equal(marker(getConfig()), '同步 1');
  });

  await test('旧分支资源指针可由默认同步切到家园客户端分支', async () => {
    const target = path.join(root, 'legacy-release');
    const legacy = '1.14.5';
    const legacyFetch = (url, options) => url.endsWith('/' + legacy + '/version.manifest')
      ? Promise.resolve(new Response(JSON.stringify({
        version: legacy + '.112', bundleVers: { config_cn: 'cfg1', world_map: 'map1' },
      }))) : fetchImpl(url, options);
    await syncResources({ root: target, appVersion: legacy, fetchImpl: legacyFetch });
    const previous = activeResources(target);
    assert.equal(previous.appVersion, legacy);
    const requestsBefore = cdn.requests.length;
    assert.equal((await syncResources({ root: target, fetchImpl })).version, releaseVersion(1));
    assert.ok(cdn.requests[requestsBefore].endsWith('/' + branch + '/version.manifest'));
    assert.equal(activeResources(target).appVersion, branch);
    assert.equal((await loadMapAsset(2, previous)).tileWidth, 100);
    assert.equal((await syncResources({ root: target, fetchImpl })).status, 'current');
  });

  await test('官方发布检查只下载清单，服务器通知可用于发现其他分支', async () => {
    const target = path.join(root, 'version-read-only');
    const appVersion = '1.17.0';
    const calls = [];
    const published = await readResourceRelease({ root:target, announcedAppVersion:appVersion, async fetchImpl(url) {
      calls.push(url);
      return new Response(JSON.stringify({version:appVersion+'.44', bundleVers:{config_cn:'c1',world_map:'m1',ui_herohead:'h1'}}));
    } });
    assert.deepEqual(calls, [SERVER + appVersion + '/version.manifest']);
    assert.equal(published.version, appVersion + '.44');
    assert.equal(published.bundleVersions.ui_herohead, 'h1');
    assert.equal(fs.existsSync(target), false);
  });

  await test('手动放置的同目录微信主包可为协议分包找到官方资源分支', async () => {
    const home = path.join(root, 'portable-home');
    const folder = path.join(root, 'portable-server', 'protocol');
    const protocol = path.join(folder, '_src_chunks_.wxapkg');
    const target = path.join(root, 'portable-release');
    const uuid = 'd2f7743d-f0aa-4d41-b5b1-f888fe23d3fd', newer = '1.16.0';
    writePackage(protocol, '/src/chunks/game.js', Buffer.from('// portable fixture'));
    const calls = [];
    const check = () => readResourceRelease({ root:target, manualProtocols:[protocol], async fetchImpl(url, options) {
      calls.push(url);
      if (url === SERVER + 'remote/resources/config.portable.json') return new Response(JSON.stringify({
        types:['cc.JsonAsset'], paths:{0:['appConfig', 0]}, uuids:[uuid], versions:{import:[0, 'v87']},
      }));
      if (url === SERVER + 'remote/resources/import/d2/' + uuid + '.v87.json') return new Response(JSON.stringify(
        [[0, 'appConfig', { config:{version:newer}, bundle:{server:SERVER} }]]));
      if (url === SERVER + newer + '/version.manifest') return new Response(JSON.stringify({
        version:newer + '.120', bundleVers:{config_cn:'cfg1', world_map:'map1'},
      }));
      return fetchImpl(url, options);
    } });
    const originalHome = os.homedir;
    os.homedir = () => home;
    try {
      const protocolOnly = await check();
      assert.equal(protocolOnly.appVersion, branch);
      assert.equal(protocolOnly.client, null);
      assert.deepEqual(calls, [SERVER + branch + '/version.manifest']);

      calls.length = 0;
      writeMainPackage(path.join(folder, '__APP__.wxapkg'), 'portable');
      const paired = await check();
      assert.equal(paired.version, newer + '.120');
      assert.deepEqual(paired.client, { appVersion:newer, source:'portable', cacheVersion:null });
      assert.equal(calls.at(-1), SERVER + newer + '/version.manifest');
      assert.equal(fs.existsSync(target), false);
    } finally { os.homedir = originalHome; }
  });

  await test('最新主包指向新分支，按发布清单同步两套哈希，不使用旧缓存或出厂文件', async () => {
    const clientHome = path.join(root, 'resource-client-home'), target = path.join(root, 'resource-client-target');
    const applet = path.join(clientHome, 'AppData/Roaming/Tencent/xwechat/radium/users/fixture/applet');
    const packages = path.join(applet, 'packages', APPID), cache = path.join(applet, 'local', APPID, 'usr/gamecaches');
    const configEntry = version => [[0, 'appConfig', { config: { version }, bundle: { server: SERVER } }]];
    const uuid = 'd2f7743d-f0aa-4d41-b5b1-f888fe23d3fd', newBranch = '1.16.0';
    const index = { types: ['cc.JsonAsset'], paths: { 0: ['appConfig', 0] }, uuids: [uuid], versions: { import: [0, 'v77'] } };
    const packed = { ...index, packs: { pack78: [0] }, versions: { import: ['pack78', 'v78'] } };
    const oldIndex = SERVER + 'remote/resources/config.r77.json', newIndex = SERVER + 'remote/resources/config.r78.json';
    const oldAsset = SERVER + 'remote/resources/import/d2/' + uuid + '.v77.json';
    const newAsset = SERVER + 'remote/resources/import/pa/pack78.v78.json';
    const newManifest = SERVER + newBranch + '/version.manifest';
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(path.join(cache, 'index.json'), JSON.stringify(index));
    fs.writeFileSync(path.join(cache, 'app.json'), JSON.stringify(configEntry(branch)));
    fs.writeFileSync(path.join(cache, 'cacheList.json'), JSON.stringify({ files: {
      [oldIndex]: { url: 'wxfile://usr/gamecaches/index.json' },
      [oldAsset]: { url: 'wxfile://usr/gamecaches/app.json' },
    } }));
    writeMainPackage(path.join(packages, '77', '__APP__.wxapkg'), 'r77');
    const calls = [];
    let available = false;
    const requests = async (url, options) => {
      calls.push(url);
      assert.equal(options.cache, 'no-store');
      if (url === newIndex) return new Response(JSON.stringify(packed));
      if (url === newAsset) return new Response(JSON.stringify(configEntry(newBranch)));
      if (url === newManifest) return available ? new Response(JSON.stringify({ version: newBranch + '.120', bundleVers: {
        config_cn: 'cfg' + cdn.revision, world_map: 'map' + cdn.revision,
      } })) : new Response('', { status: 503 });
      return fetchImpl(url, options);
    };
    const update = () => syncResources({ root: target, fetchImpl: requests });
    os.homedir = () => clientHome;
    try {
      assert.equal((await update()).version, releaseVersion(1));
      assert.equal(calls[0], SERVER + branch + '/version.manifest');
      const original = activeResources(target);
      writeMainPackage(path.join(packages, '78', '__APP__.wxapkg'), 'r78');
      cdn.revision = 2;
      calls.length = 0;
      await assert.rejects(update(), /客户端 1\.16\.0 发布清单读取失败/);
      assert.deepEqual(calls, [newIndex, newAsset, newManifest]);
      assert.equal(activeResources(target).generation, original.generation);

      available = true;
      calls.length = 0;
      assert.equal((await update()).version, newBranch + '.120');
      const upgraded = activeResources(target);
      assert.deepEqual([upgraded.appVersion, upgraded.configVersion, upgraded.mapVersion], [newBranch, 'cfg2', 'map2']);
      assert(calls.includes(SERVER + 'remote/config_cn/config.cfg2.json'));
      assert(calls.includes(SERVER + 'remote/world_map/config.map2.json'));
      assert.equal((await loadMapAsset(2, upgraded)).tileWidth, 200);
      assert.equal((await loadMapAsset(2, original)).tileWidth, 100);

      // 同一发布号可能更新独立资源文件，仍按新清单的配置和地图哈希成套下载。
      cdn.revision = 3;
      assert.equal((await update()).status, 'updated');
      const revised = activeResources(target);
      assert.deepEqual([revised.version, revised.configVersion, revised.mapVersion], [newBranch + '.120', 'cfg3', 'map3']);

      const partial = path.join(packages, '79');
      fs.mkdirSync(partial);
      fs.writeFileSync(path.join(partial, '_src_chunks_.wxapkg'), '部分下载');
      calls.length = 0;
      await assert.rejects(update(), /最新微信游戏主包 v79/);
      assert.deepEqual(calls, []);
      assert.equal(activeResources(target).generation, revised.generation);

      os.homedir = () => root;
      assert.equal((await update()).status, 'current');
      assert.deepEqual(calls, [newManifest]);
    } finally {
      os.homedir = () => root;
      cdn.revision = 1;
    }
  });

  await test('场景 202 复用地图 2，下载只做一次，城市与费用仍按场景核对', async () => {
    const target = path.join(root,'resource-alias');
    const before = cdn.requests.length;
    let badCities = false;
    cdn.transform = (pathname, data) => {
      if (!pathname.includes('/abconfig.')) return;
      data.find(row=>row[1]==='WorldScenarioCfg')[2].data.push({id:202,map:'world_map2'});
      data.push([1001,'202_CityCfg',{data:[{id:1,guildIndex:9},{id:badCities ? 3 : 2,guildIndex:10}]}],
        [1002,'202_AttackCityConsumeCfg',{data:[{dist:1,cost:0.8}]}]);
    };
    try {
      const update = () => syncResources({root:target,fetchImpl});
      assert.equal((await update()).maps,3);
      const active = activeResources(target);
      assert.deepEqual(active.scenarios,[1,2,202]);
      assert.equal(cdn.requests.slice(before).filter(url=>url.includes('/abmap2.')).length,1);
      assert.notEqual(active.mapFiles[2],active.mapFiles[202]);
      assert.deepEqual(fs.readFileSync(active.mapFiles[2]),fs.readFileSync(active.mapFiles[202]));
      assert.equal((await loadMapAsset(202,active)).scenarioId,202);
      badCities = true;
      cdn.revision = cdn.release = 2;
      await assert.rejects(update(),/场景 202 地图与城市配置不匹配/);
      assert.equal(activeResources(target).generation,active.generation);
    } finally {
      cdn.revision = cdn.release = 1;
      cdn.transform = null;
    }
  });

  await test('第二张地图下载失败、城市坐标不匹配和配置缺表时保留正在使用的一套', async () => {
    const original = readPointer();
    cdn.revision = cdn.release = 2;
    for (const transform of [
      name => name.includes('/abmap2.') ? new Response('暂时不可用', { status: 503 }) : undefined,
      (name, data) => { if (name.includes('/abmap2.')) data[5][0][2].cityInfo[2].gridIdx = 0; },
      (name, data) => { if (name.includes('/abconfig.')) data.find(row => row[1] === 'StageCfg')[2].data = []; },
      (name, data) => { if (name.includes('/abconfig.')) data.find(row => row[1] === 'BuildingProduceCfg')[2].data[0].costItem = [['碎布', '无效']]; },
      (name, data) => { if (name.endsWith('manifest')) data.bundleVers.world_map = '../other'; },
      name => name.endsWith('manifest') ? new Response('坏 JSON') : undefined,
    ]) {
      cdn.transform = transform;
      await assert.rejects(sync());
      assert.equal(readPointer(), original);
      assert.equal(marker(getConfig()), '同步 1');
    }
    cdn.transform = null;
  });

  await test('同步成功后当前版本原子切换，持有旧配置的任务仍读旧地图', async () => {
    const old = getConfig();
    assert.equal((await loadMapAsset(1, old.resources)).tileWidth, 100);
    assert.equal((await sync()).version, releaseVersion(2));
    const current = getConfig();
    assert.equal(marker(current), '同步 2');
    assert.equal((await loadMapAsset(1, current.resources)).tileWidth, 200);
    assert.equal((await loadMapAsset(2, old.resources)).tileWidth, 100);
    await assert.rejects(loadMapAsset(3, current.resources), /缺少场景 3/);
    assert.equal(resourceVersionView().managed.mapVersion, 'map2');
    const count = cdn.requests.length;
    assert.equal((await sync()).status, 'current');
    assert.equal(cdn.requests.length, count + 1);
    assert.deepEqual([fixed, local, wechat].map(file => fs.readFileSync(file)), before);
  });

  await test('较旧发布清单在同哈希和不同哈希时都不能改写当前版本', async () => {
    const original = readPointer();
    cdn.release = 1;
    try {
      for (const revision of [2, 1]) {
        const first = cdn.requests.length;
        cdn.revision = revision;
        await assert.rejects(sync(), /低于当前成套版本/);
        assert.deepEqual(cdn.requests.slice(first), [new URL(SERVER + branch + '/version.manifest').pathname]);
        assert.equal(readPointer(), original);
      }
    } finally { cdn.revision = cdn.release = 2; }
  });

  await test('同一版本资源被改动时重新下载并校验，补回成套版本', async () => {
    const original = activeResources(resources);
    fs.writeFileSync(original.mapFiles[2], '{}');
    assert.equal((await sync()).status, 'updated');
    assert.notEqual(activeResources(resources).generation, original.generation);
    assert.equal((await loadMapAsset(2, getConfig().resources)).tileWidth, 200);
  });

  await test('网页与命令行并发时，后发布的旧清单不能覆盖已生效的新资源', async () => {
    let releaseMap, enteredMap;
    const blocked = new Promise(resolve => { releaseMap = resolve; });
    const entered = new Promise(resolve => { enteredMap = resolve; });
    cdn.revision = cdn.release = 3;
    cdn.transform = (url, data) => {
      if (!url.includes('/abmap2.')) return;
      enteredMap();
      return blocked.then(() => new Response(JSON.stringify(data)));
    };
    const older = sync();
    const stale = assert.rejects(older, /另一项同步更新/);
    try {
      await Promise.race([entered, older]);
      cdn.transform = null;
      cdn.revision = cdn.release = 4;
      assert.equal((await sync()).version, releaseVersion(4));
    } finally { releaseMap(); }
    await stale;
    assert.equal(activeResources(resources).version, releaseVersion(4));
  });

  await test('缺少微信缓存或取消图片同步时保留索引，不完整缓存沿用已有图集', async () => {
    const cacheDir = path.join(root, 'art-fixture/user/applet/local', APPID, 'usr/gamecaches');
    const artDir = path.join(root, 'art-fixture/output');
    const indexPath = path.join(artDir, 'index.json');
    const atlasDir = path.join(artDir, 'ui_iconlib');
    const icon = { bundle: 'ui_iconlib', page: 'existing.png', x: 0, y: 0, w: 1, h: 1, rotated: false };
    fs.mkdirSync(atlasDir, { recursive: true });
    fs.writeFileSync(path.join(atlasDir, icon.page), '已有图集测试数据');
    fs.writeFileSync(indexPath, JSON.stringify({ icons: { existing: icon }, pages: ['ui_iconlib/existing.png'] }));
    const previousIndex = fs.readFileSync(indexPath);
    await assert.rejects(syncArt({ fetchMissing: true, cacheDir: null, artDir }), /没找到微信小游戏缓存/);
    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(syncArt({ signal: aborted.signal, cacheDir, artDir }), { name: 'AbortError' });
    assert.deepEqual(fs.readFileSync(indexPath), previousIndex);

    fs.mkdirSync(cacheDir, { recursive: true });
    const cacheList = path.join(cacheDir, 'cacheList.json');
    fs.writeFileSync(cacheList, '{"files":{}}');
    const result = await syncArt({ cacheDir, artDir });
    assert.equal(result.icons, 1);
    assert.equal(result.pages, 1);
    assert(result.missing > 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(indexPath, 'utf8')).icons, { existing: icon });
    assert.equal(fs.readFileSync(cacheList, 'utf8'), '{"files":{}}');
  });
  await test('管理员才能读取和同步资源，配置和图片同步失败均保留已用版本', async () => {
    const { createConsole } = await import('../src/server.mjs');
    const { GameClient } = await import('../src/client.mjs');
    const { saveStore } = await import('../src/accounts.mjs');
    const { defaultSettings, saveAutomationSettings } = await import('../src/automation-settings.mjs');
    const { initializeAdmin } = await import('../src/system-auth-store.mjs');
    const password = 'Resource-sync-test-only-2026';
    await initializeAdmin(process.env.CW_DATA_DIR, 'resource-admin', password);
    const oldConnect = GameClient.prototype.connect;
    let calls = 0, attemptedConnection = 0, enableFailure = false;
    GameClient.prototype.connect = async () => {
      attemptedConnection++;
      throw new Error('资源同步不应连接游戏');
    };
    saveStore({ activeId: 'resource-test', accounts: [{ id: 'resource-test', label: '资源回归账号', source: 'mitm',
      url: 'ws://invalid.invalid', login: {}, automation: { enabled: false } }] });
    const settings = defaultSettings();
    settings.reconnect.intervalSeconds = 17;
    saveAutomationSettings('resource-test', settings, { revision: 0 });
    const settingsFile = path.join(process.env.CW_DATA_DIR, 'automation-settings.json');
    const initialConfig = fs.readFileSync(settingsFile);
    let starter;
    const whenStarted = new Promise(resolve => { starter = resolve; });
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let receivedSecond, syncing = false, posts = 0;
    const secondReceived = new Promise(resolve => { receivedSecond = resolve; });
    const originalArt = { generatedAt: '2026-01-01T00:00:00.000Z', icons: 3, pages: 1, missing: 2, cacheAvailable: true };
    let currentArt = originalArt, failArt = false, startArt, releaseArt;
    const artStarted = new Promise(resolve => { startArt = resolve; });
    const artGate = new Promise(resolve => { releaseArt = resolve; });
    const artCalls = [], publishCalls = [];
    const publishedBranch = '99.0.1', publishedVersion = publishedBranch + '.12';
    const app = createConsole({
      port: 0,
      async resourceReleaseCheck(options) {
        publishCalls.push(options);
        return { appVersion:publishedBranch, version:publishedVersion,configVersion:'cfg12',mapVersion:'map12',
          client:null,bundleVersions:{ui_herohead:'h12'} };
      },
      async resourceSync() {
        calls++;
        starter();
        if (calls === 1) await gate;
        if (enableFailure) throw new Error('场景地图校验失败');
        return { status: 'current', version: releaseVersion(4), maps: 2 };
      },
      artStatus: () => ({ ...currentArt }),
      async artSync({ fetchMissing, signal, cdnVersions }) {
        assert(signal instanceof AbortSignal);
        if (fetchMissing && !currentArt.cacheAvailable) assert.equal(cdnVersions.ui_herohead, 'h12');
        artCalls.push(fetchMissing);
        if (artCalls.length === 1) {
          startArt();
          await artGate;
        }
        signal.throwIfAborted();
        if (failArt) throw new Error('离线测试图集同步失败');
        const result = {
          generatedAt: '2026-01-02T00:00:00.000Z',
          icons: fetchMissing ? 6 : 4, pages: fetchMissing ? 3 : 2, missing: fetchMissing ? 0 : 1,
          needsConfig: !fetchMissing,
        };
        currentArt = { ...result, cacheAvailable: true };
        return result;
      },
    });
    app.server.on('request', req => {
      if (syncing && req.method === 'POST' && req.url === '/api/resources/sync' && ++posts === 2)
        req.on('end', receivedSecond);
    });
    try {
      await app.listen();
      const origin = 'http://127.0.0.1:' + app.server.address().port;
      const markup = await (await fetch(origin)).text();
      const general = markup.split('<section id="tab-general"')[1]?.split('</main>')[0] ?? '';
      const account = markup.split('<section id="tab-account"')[1]?.split('<section id="tab-general"')[0] ?? '';
      assert.doesNotMatch(general, /id="account-reconnect"/);
      assert.match(general, /id="admin-resource-panel" hidden=""/);
      assert.match(general, /id="resource-version-sync"/);
      assert.match(general, /id="resource-auto-update"/);
      const buttons = ['resource-version-refresh', 'resource-wxapkg-upload', 'resource-version-sync', 'resource-art-sync', 'resource-art-fetch'];
      assert(buttons.every((id, i) => i === 0 || general.indexOf('id="' + buttons[i-1] + '"') < general.indexOf('id="' + id + '"')));
      assert.doesNotMatch(account, /id="(?:account-reconnect|resource-version-sync)"/);
      assert.match(account, /id="account-login-settings"/);
      assert.match(markup, /'#account-reconnect': \['account', '', 'accounts'\]/);
      assert.match(markup, /'#config-group-reconnect': \['account', '', 'accounts'\]/);
      assert.match(markup, /'#resource-version': \['general'/);
      const login = async username => {
        const response = await fetch(origin + '/api/auth/login', { method: 'POST',
          headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
        assert.equal(response.status, 200);
        return { origin, cookie: response.headers.get('set-cookie').split(';')[0],
          'x-system-csrf': (await response.json()).csrf, 'content-type': 'application/json' };
      };
      const admin = await login('resource-admin');
      const added = await fetch(origin + '/api/system/users', { method: 'POST', headers: admin,
        body: JSON.stringify({ username: 'resource-member', displayName: '资源验收用户', password, role: 'member' }) });
      assert.equal(added.status, 201);
      const member = await login('resource-member');
      const version = headers => fetch(origin + '/api/resources', { headers });
      assert.equal((await version({})).status, 401);
      assert.equal((await version(member)).status, 403);
      const initialVersionResponse = await version(admin);
      assert.equal(initialVersionResponse.status, 200);
      const initialVersion = await initialVersionResponse.json();
      assert.equal(initialVersion.backgroundEnabled, false);
      assert.equal(initialVersion.background.blockedReason, '');
      for (const [key, value] of Object.entries(originalArt)) assert.equal(initialVersion.art[key], value);
      assert.match(initialVersion.readiness.runtime.fingerprint, /^[a-f0-9]{12}$/);
      assert(Number.isFinite(Date.parse(initialVersion.readiness.runtime.startedAt)));
      assert(['current', 'stale', 'restart', 'missing', 'unverified'].includes(initialVersion.readiness.runtime.uiState));
      assert.deepEqual(initialVersion.readiness.checks.map(check => check.label),
        ['游戏协议', '配置与地图', '图片映射', '微信与益世界 APP', '支付宝扫码', '抖音扫码']);
      assert(initialVersion.readiness.checks.every(check => ['ready','warning','unknown'].includes(check.status) && check.detail));
      const checkedResponse = await fetch(origin + '/api/resources?check=1', { headers:admin });
      assert.equal(checkedResponse.status, 200);
      assert.equal((await checkedResponse.json()).readiness.runtime.fingerprint, initialVersion.readiness.runtime.fingerprint);
      assert.equal((await fetch(origin + '/api/resources?check=1', { headers:member })).status, 403);
      assert.equal(publishCalls.length, 0);
      const official = origin + '/api/resources?check=1&release=1';
      assert.equal((await fetch(official, { headers:member })).status, 403);
      const published = await (await fetch(official, {headers:admin})).json();
      assert.equal(published.release.version, publishedVersion);
      assert.equal(published.release.status, 'available');
      assert.equal(publishCalls.length, 1);
      assert.equal(calls, 0);
      const toggle = (headers, enabled = true) => fetch(origin + '/api/resources/auto-update', {
        method: 'POST', headers, body: JSON.stringify({ confirm: true, enabled }),
      });
      assert.equal((await toggle(member)).status, 403);
      assert.equal((await toggle(admin, 'true')).status, 400);
      assert.equal(calls, 0);
      const post = (body = { confirm: true }, headers = {}) => fetch(origin + '/api/resources/sync', {
        method: 'POST', body: JSON.stringify(body), headers: { ...admin, ...headers },
      });
      assert.equal((await post({}, {})).status, 400);
      assert.equal((await post({ confirm: true }, { origin: 'http://unrelated.invalid' })).status, 403);
      assert.equal((await post({ confirm: true }, { 'x-system-csrf': '' })).status, 403);
      assert.equal((await post({ confirm: true }, { 'content-type': 'text/plain' })).status, 400);
      assert.equal((await post({ confirm: true }, member)).status, 403);
      assert.equal((await post({ confirm: true }, { cookie: '' })).status, 401);
      assert.equal(calls, 0);
      syncing = true;
      const first = post({ confirm: true }, { origin });
      await whenStarted;
      const second = post({ confirm: true }, { origin });
      await secondReceived;
      release();
      const responses = await Promise.all([first, second]);
      assert(responses.every(response => response.ok));
      const payloads = await Promise.all(responses.map(response => response.json()));
      assert.deepEqual(payloads[0], payloads[1]);
      assert.equal(payloads[0].result.version, releaseVersion(4));
      assert.deepEqual(payloads[0].resources.managed, initialVersion.managed);
      assert.equal(payloads[0].resources.backgroundEnabled, false);
      assert(Number.isFinite(payloads[0].resources.background.lastCheckedAt));
      assert.equal(calls, 1);
      enableFailure = true;
      const failure = await post();
      assert.equal(failure.status, 400);
      assert.match((await failure.json()).error, /校验失败/);
      const afterFailure = await (await version(admin)).json();
      assert.deepEqual(afterFailure.managed, initialVersion.managed);
      assert.equal(afterFailure.source, initialVersion.source);
      assert.match(afterFailure.background.error, /校验失败/);
      enableFailure = false;
      const enabled = await toggle(admin);
      assert.equal(enabled.status, 200);
      assert.equal((await enabled.json()).backgroundEnabled, true);
      const scheduled = await (await version(admin)).json();
      assert(Number.isFinite(scheduled.background.nextCheckAt));
      assert.equal(calls, 3);
      const disabled = await toggle(admin, false);
      assert.equal(disabled.status, 200);
      assert.equal((await disabled.json()).background.nextCheckAt, null);

      const postArt = (body, headers = {}) => fetch(origin + '/api/resources/art-sync', {
        method: 'POST', body: JSON.stringify(body), headers: { ...admin, ...headers },
      });
      const localArt = { confirm: true, fetchMissing: false };
      const remoteArt = { confirm: true, fetchMissing: true };
      assert.equal((await postArt(localArt, { cookie: '' })).status, 401);
      assert.equal((await postArt(localArt, member)).status, 403);
      assert.equal((await postArt(localArt, { origin: 'http://unrelated.invalid' })).status, 403);
      assert.equal((await postArt(localArt, { 'x-system-csrf': '' })).status, 403);
      assert.equal((await postArt(localArt, { 'content-type': 'text/plain' })).status, 400);
      assert.equal((await postArt({ fetchMissing: false })).status, 400);
      assert.equal((await postArt({ confirm: true, fetchMissing: 'true' })).status, 400);
      assert.deepEqual(artCalls, []);

      const firstArt = postArt(localArt);
      await artStarted;
      const duringArt = await (await version(admin)).json();
      assert.equal(duringArt.art.busy, true);
      assert.equal(duringArt.art.icons, originalArt.icons);
      assert.equal((await postArt(remoteArt)).status, 409);
      assert.deepEqual(artCalls, [false]);
      releaseArt();
      const localResult = await firstArt;
      assert.equal(localResult.status, 200);
      const localPayload = await localResult.json();
      assert.equal(localPayload.result.missing, 1);
      assert.equal(localPayload.result.needsConfig, true);
      assert.equal(localPayload.resources.art.icons, 4);
      assert.equal(localPayload.resources.art.cacheAvailable, true);
      assert.equal(localPayload.resources.art.busy, false);
      assert.deepEqual(localPayload.resources.managed, initialVersion.managed);

      currentArt = { ...currentArt, cacheAvailable:false };
      const remoteResult = await postArt(remoteArt);
      assert.equal(remoteResult.status, 200);
      const remotePayload = await remoteResult.json();
      assert.equal(remotePayload.result.missing, 0);
      assert.equal(remotePayload.resources.art.icons, 6);
      assert.equal(remotePayload.resources.art.pages, 3);
      failArt = true;
      const rejectedArt = await postArt(remoteArt);
      assert.equal(rejectedArt.status, 400);
      const afterArtFailure = await (await version(admin)).json();
      for (const [key, value] of Object.entries(currentArt)) assert.equal(afterArtFailure.art[key], value);
      assert.equal(afterArtFailure.art.busy, false);
      assert.deepEqual(afterArtFailure.managed, initialVersion.managed);
      assert.deepEqual(artCalls, [false, true, true]);
      assert.equal(publishCalls.length, 2);
      const main = path.join(root, '__APP__.wxapkg'), protocol = path.join(root, '_src_chunks_.wxapkg');
      writeMainPackage(main, 'fixture-upload');
      const required = ['LoginRequest','LoginResponse','PingRequest','PingResponse','Ack','Nack'];
      const names = [...required, ...Array.from({length:94}, (_, i) => 'Fixture' + i)];
      const declarations = names.map((name,i) => (i ? 'r' : '((r={})') + '.' + name +
        '=function(){function t(){}return t.encode=function(e,t){return t},t.decode=function(t,r){return {}},t}()').join(',');
      // 上传中的脚本即使包含可执行语句，控制台也只取声明数据。
      writePackage(protocol, '/src/chunks/game.js', Buffer.from('throw new Error("should never run");' +
        'System.register("chunks:///_virtual/proto-bundle.js",[],function(){e("protocol",s.protocol=' + declarations + ',r));});'));
      const upload = (identity, mainContents) => {
        const headers = new Headers(identity);
        headers.delete('content-type');
        const body = new FormData();
        body.append('main', new Blob([mainContents]), '__APP__.wxapkg');
        body.append('protocol', new Blob([fs.readFileSync(protocol)]), '_src_chunks_.wxapkg');
        return fetch(origin + '/api/resources/wxapkg', { method:'POST', headers, body });
      };
      assert.equal((await upload(member, fs.readFileSync(main))).status, 403);
      const installed = await upload(admin, fs.readFileSync(main));
      assert.equal(installed.status, 200, installed.status === 200 ? '' : await installed.text());
      const uploaded = await installed.json();
      assert.equal(uploaded.protocol.type, '已上传的协议包');
      assert.equal(uploaded.protocol.types, 100);
      assert.equal(uploaded.release, null);
      assert.equal((await upload(admin, Buffer.from('invalid'))).status, 400);
      assert.deepEqual((await (await version(admin)).json()).uploadedWxapkg, uploaded.uploadedWxapkg);
      assert.equal(calls, 3);
      assert.equal(attemptedConnection, 0);
      assert.equal(app.sessions.size, 0);
      assert.deepEqual(fs.readFileSync(settingsFile), initialConfig);
    } finally {
      release();
      releaseArt();
      app.server.closeAllConnections();
      await app.close();
      GameClient.prototype.connect = oldConnect;
    }
  });
  await test('后台更新持久化启停，手动同步复用当前检查，失败后仍按周期检查', async () => {
    const file = path.join(root, 'resource-update-check.json');
    const timers = new Map();
    let calls = 0, time = 1000, behavior = 'current', cancelled = false;
    const options = { file, now: () => time,
      setTimer(fn, delay) { const handle = Symbol(); timers.set(handle, { fn, delay }); return handle; },
      clearTimer: handle => timers.delete(handle),
      async sync({ signal }) {
        calls++;
        if (behavior === 'failed') throw Error('资源包未通过校验');
        if (behavior === 'waiting') await new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => { cancelled = true; reject(signal.reason); }, { once:true });
        });
        return { status: 'current', version: releaseVersion(4) };
      },
    };
    function fireNext() {
      assert.equal(timers.size, 1);
      const [[id, next]] = timers;
      assert.equal(next.delay, 30 * 60_000);
      timers.delete(id);
      time += next.delay;
      next.fn();
    }
    let updater = createResourceUpdateController(options);
    try {
      updater.start();
      await nextTurn();
      assert.equal(calls, 0);
      updater.setEnabled(true);
      await updater.check();
      assert.equal(calls, 1);
      assert.equal(updater.view().nextCheckAt, time + 30 * 60_000);
      const blocked = createResourceUpdateController({ ...options, blockedReason: '已指定配置文件' });
      blocked.start();
      assert.equal(blocked.view().active, false);
      assert.throws(() => blocked.setEnabled(true), /已指定配置文件/);
      await blocked.close();
      behavior = 'failed';
      fireNext();
      await nextTurn();
      assert.match(updater.view().error, /未通过校验/);
      assert.equal(updater.view().nextCheckAt, time + 30 * 60_000);
      await updater.close();
      assert.equal(timers.size, 0);
      updater = createResourceUpdateController(options);
      assert.equal(updater.view().enabled, true);
      behavior = 'waiting';
      updater.start();
      await nextTurn();
      assert.equal(calls, 3);
      updater.setEnabled(false);
      await nextTurn();
      assert.equal(cancelled, true);
      assert.equal(timers.size, 0);
      assert.equal(createResourceUpdateController(options).view().enabled, false);
    } finally { await updater.close(); }
  });
} finally {
  os.homedir = previousHome;
  if (previousOverride === undefined) delete process.env.CW_CONFIG_PACK;
  else process.env.CW_CONFIG_PACK = previousOverride;
  if (previousData === undefined) delete process.env.CW_DATA_DIR;
  else process.env.CW_DATA_DIR = previousData;
  fs.rmSync(root, { recursive: true, force: true });
}
console.log('配置与地图成套同步专项 ' + passed + '/' + passed + ' 通过');
