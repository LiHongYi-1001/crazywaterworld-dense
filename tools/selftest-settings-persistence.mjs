import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { createTestArtifactDirectory } from './test-artifacts.mjs';

const directory = createTestArtifactDirectory('settings-persistence');
process.env.CW_DATA_DIR = directory;
process.env.CW_CONFIG_PACK = path.join(directory, 'config.json');
fs.writeFileSync(process.env.CW_CONFIG_PACK, JSON.stringify([
  [0, 'BuildingUnlockCfg', { data: [{ buildingType: '装备厂', buildingId: '1装备厂' }] }],
  [1, 'BuildingEquipMakeCfg', { data: [{ makeId: 1001, type: '防具', season: 1 }] }],
]));

const { GameClient } = await import('../src/client.mjs');
const { loadStore, saveStore } = await import('../src/accounts.mjs');
const { automationTasks } = await import('../src/automation.mjs');
const { defaultSettings, exportAutomationSettings, importAutomationSettings, settingsFromNative, loadAutomationSettings, saveAutomationSettings } = await import('../src/automation-settings.mjs');
const { createConsole } = await import('../src/server.mjs');

const accountTasks = Object.fromEntries(automationTasks.map(task => [task.key, task.key === 'mail']));
const connected = new WeakSet();
let logins = 0;
Object.defineProperty(GameClient.prototype, 'connected', { get() { return connected.has(this); } });
GameClient.prototype.connect = async function () {
  connected.add(this);
  logins++;
  return { playerInfo: { playerId: 1516001, worldId: 1001, level: 5 } };
};
GameClient.prototype.send = () => {};
GameClient.prototype.request = async name => name === 'EmailBoxRequest' ? { email: [] } : {};
GameClient.prototype.sendWatch = async () => { throw Error('运行安排测试不允许游戏写入'); };
GameClient.prototype.stop = function () { this.stopping = true; connected.delete(this); };

const ids = ['detailed', 'legacy', 'other', 'finite-restart'];
saveStore({ version: 1, activeId: 'detailed', accounts: ids.map(id => ({
  id, url: 'ws://127.0.0.1:1', login: {},
  automation: { enabled: false, tasks: accountTasks, everySeconds: 60 },
})) });
const initial = settingsFromNative(accountTasks, { rounds: 3, everySeconds: 60 });
initial.ads.noPrivilege = false;
initial.ads.waitSeconds = 27;
saveAutomationSettings('detailed', initial, { revision: 0 });
saveAutomationSettings('other', settingsFromNative(accountTasks, { rounds: 8, everySeconds: 51 }), { revision: 0 });
const beforeOther = loadAutomationSettings('other');
const { createAccountOwnership,GUEST_OWNER }=await import('../src/account-ownership.mjs');
const {openAuthStore}=await import('../src/system-auth-store.mjs');
openAuthStore(directory).update(data => {
  data.resourceLimits = {automationConcurrency:1, manualConcurrency:2, accountsPerUser:ids.length};
});
const ownership=createAccountOwnership(directory);
for (const id of ids) ownership.bindLegacy(id,GUEST_OWNER);
const readAccount = id => loadStore().accounts.find(row => row.id === id).automation;

let app, origin, passed = 0;
async function open(options = {}) {
  app = createConsole({ port: 0, ...options });
  origin = await app.listen();
}
async function close() {
  const jobs = [...app.sessions.values()].map(session => session.loop.job).filter(Boolean);
  app.server.closeAllConnections();
  await app.close();
  await Promise.allSettled(jobs);
}
async function call(route, account = 'detailed', body, status = 200) {
  const res = await fetch(origin + '/api/' + route + (route.includes('?') ? '&' : '?') + 'account=' + account, {
    ...(body ? { method: 'POST', body: JSON.stringify({ confirm: true, ...body }) } : {}),
    signal: AbortSignal.timeout(5000),
  });
  const data = await res.json();
  assert.equal(res.status, status, data.error);
  return data;
}
async function finished(id) {
  const deadline = Date.now() + 5000;
  while (app.sessions.get(id)?.loop.running && Date.now() < deadline) await sleep(10);
  assert.equal(app.sessions.get(id)?.loop.running, false);
}
async function check(name, work) {
  await work();
  passed++;
  console.log('通过：' + name);
}

await open();
try {
  await check('启动填写参数写到详细配置，只更改当前账号轮数与间隔', async () => {
    await call('loop/start', 'detailed', { rounds: 1, everySeconds: 17 });
    await finished('detailed');
    const expected = structuredClone(initial);
    Object.assign(expected.loop, { rounds: 1, everySeconds: 17 });
    assert.deepEqual(loadAutomationSettings('detailed').settings, expected);
    assert.deepEqual(loadAutomationSettings('other'), beforeOther);
    assert.deepEqual([readAccount('detailed').rounds, readAccount('detailed').everySeconds, readAccount('detailed').enabled], [1, 17, false]);
  });
  await check('运行状态轮询省略历史，无变化只回版本，账号与状态变化分别核对', async () => {
    const full = await call('loop', 'detailed');
    assert(Array.isArray(full.history));
    const live = await call('loop?view=live', 'other');
    assert.match(live.revision, /^[a-f0-9]{32}$/);
    assert(Array.isArray(live.state.controls));
    assert(!Object.hasOwn(live.state, 'history'));
    const poll = 'loop?view=live&since=' + live.revision;
    assert.deepEqual(await call(poll, 'other'), { revision:live.revision, unchanged:true });
    const sibling = await call(poll, 'detailed');
    assert.notEqual(sibling.revision, live.revision);
    assert(Array.isArray(sibling.state.tasks));
    const loop = app.sessions.get('other').loop, completed = loop.completed;
    try {
      loop.completed++;
      const changed = await call(poll, 'other');
      assert.notEqual(changed.revision, live.revision);
      assert.equal(changed.state.completed, completed + 1);
    } finally {
      loop.completed = completed;
    }
  });
  await check('旧账号保存两项启动参数并保留旧设置格式', async () => {
    const before = await call('settings', 'legacy');
    await call('loop/start', 'legacy', { rounds: 1, everySeconds: 23 });
    await finished('legacy');
    const after = await call('settings', 'legacy');
    assert.equal(after.revision, 0);
    assert.notEqual(after.baseRevision, before.baseRevision);
    assert.deepEqual(after.settings.loop, { ...before.settings.loop, rounds: 1, everySeconds: 23 });
    assert.equal(readAccount('legacy').enabled, false);
  });
  await check('服务重建时记住有限轮数，包含尚未结束的有限运行，均不自动续跑', async () => {
    await call('loop/start', 'finite-restart', { rounds: 2, everySeconds: 31 });
    assert.equal(app.sessions.get('finite-restart').loop.running, true);
    const previousLogins = logins;
    await close();
    await open();
    for (const [id, rounds, seconds] of [['detailed', 1, 17], ['legacy', 1, 23], ['finite-restart', 2, 31]]) {
      const view = await call('loop', id);
      assert.deepEqual([view.rounds, view.everyMs, view.running], [rounds, seconds * 1000, false]);
      assert.equal(app.sessions.get(id)?.client, null);
    }
    assert.equal(logins, previousLogins);
  });
  await check('无参数启动持续运行并读取保存间隔，参数校验失败不改配置', async () => {
    const before = loadAutomationSettings('detailed');
    await call('loop/start', 'detailed', { rounds: 100001, everySeconds: 17 }, 400);
    await call('loop/start', 'detailed', { rounds: 1, everySeconds: 0 }, 400);
    assert.deepEqual(loadAutomationSettings('detailed'), before);
    const state = await call('loop/start', 'detailed', {});
    assert.deepEqual([state.rounds, state.everyMs], [0, 17000]);
    await call('loop/stop', 'detailed', {});
    await finished('detailed');
    const expected = structuredClone(before.settings);
    expected.loop.rounds = 0;
    assert.deepEqual(loadAutomationSettings('detailed').settings, expected);
  });
  await check('持续挂机保留重启恢复，恢复不覆盖下次手动启动的运行安排', async () => {
    await call('loop/start', 'detailed', { rounds: 0, everySeconds: 19 });
    assert.equal(readAccount('detailed').enabled, true);
    const preferences = loadAutomationSettings('detailed');
    preferences.settings.loop.rounds = 5;
    saveAutomationSettings('detailed', preferences.settings, { revision: preferences.revision });
    await close();
    await open();
    const state = await call('loop', 'detailed');
    assert.deepEqual([state.running, state.rounds, state.everyMs], [true, 0, 19000]);
    assert.equal((await call('settings')).settings.loop.rounds, 5);
    await call('loop/stop', 'detailed', {});
    await finished('detailed');
    assert.equal(readAccount('detailed').enabled, false);
    assert.equal((await call('loop', 'detailed')).rounds, 5);
  });
  await check('托管统一使用持续运行，按账号的保存间隔启动，运行中可缩短当前等待', async () => {
    const original = (await call('settings', 'other')).settings;
    assert.equal(original.loop.rounds, 8);
    assert.equal((await call('accounts/pause', 'other', { paused: false, start: true, confirm: false }, 400)).looping, undefined);
    const started = await call('accounts/pause', 'other', { paused: false, start: true });
    assert.equal(started.looping, true);
    const first = await call('loop', 'other');
    assert.deepEqual([first.rounds, first.everyMs], [0, 51000]);
    assert.deepEqual([readAccount('other').rounds, readAccount('other').enabled], [0, true]);
    assert.equal(app.sessions.get('detailed').loop.running, false);
    const deadline = Date.now() + 5000;
    while (app.sessions.get('other').loop.completed < 1 && Date.now() < deadline) await sleep(10);
    assert.equal(app.sessions.get('other').loop.completed, 1);
    const { settings, revision } = await call('settings', 'other');
    assert.equal(settings.loop.rounds, 0);
    settings.loop.everySeconds = 1;
    await call('settings', 'other', { settings, revision });
    const nextRound = Date.now() + 5000;
    while (app.sessions.get('other').loop.completed < 2 && Date.now() < nextRound) await sleep(10);
    assert(app.sessions.get('other').loop.completed >= 2);
    const paused = await call('accounts/pause', 'other', { paused: true });
    assert.equal(paused.paused, true);
    assert.equal(paused.connected, false);
    await finished('other');
    assert.equal(readAccount('other').paused, true);
  });
  await check('关闭最后一个普通任务后，独立锻造继续挂机', async () => {
    const { settings, revision } = await call('settings', 'detailed');
    Object.assign(settings.forge, { enabled: true, buildingIds: ['1装备厂'], recipeIds: ['1001'] });
    await call('settings', 'detailed', { settings, revision });
    await call('accounts/pause', 'detailed', { paused: false, start: true });
    const state = await call('loop/task', 'detailed', { key: 'mail', enabled: false });
    assert.equal(state.tasks.find(task => task.key === 'mail')?.enabled, false);
    assert.equal(state.running, true);
    assert.equal(app.sessions.get('detailed').loop.controller.signal.aborted, false);
    await call('loop/stop', 'detailed', {});
    await finished('detailed');
  });
  await check('控制台重启续接顶号等待，手动暂停会清除已存重试', async () => {
    const { settings, revision } = await call('settings', 'detailed');
    Object.assign(settings.reconnect, { enabled:true, reclaimAfterKick:true, intervalSeconds:60, jitterSeconds:0 });
    await call('settings', 'detailed', { settings, revision });
    await close();
    const start = Date.now(), pending = { kind:'kicked', attempt:1, waitStartedAt:start, nextAt:start+120000 };
    const store = loadStore(), account = store.accounts.find(row => row.id === 'detailed');
    Object.assign(account.automation, { enabled:true, rounds:0, loginBlocked:true, loginRecovery:pending });
    saveStore(store);
    let now = start + 40000, delay;
    const reconnectTimers = { now:() => now, setTimer(_callback, wait) { delay=wait; return Symbol(); }, clearTimer() {} };
    const before = logins;
    await open({ reconnectTimers });
    assert.equal(delay, 80000);
    assert.equal((await call('loop')).recovery.attempt, 1);
    assert.equal(logins, before);
    await close();
    assert.deepEqual(readAccount('detailed').loginRecovery, pending);
    now = start + 70000;
    await open({ reconnectTimers });
    assert.equal(delay, 50000);
    assert.equal((await call('loop')).recovery.nextAt, pending.nextAt);
    await call('accounts/pause', 'detailed', { paused:true });
    await finished('detailed');
    assert.equal(readAccount('detailed').loginRecovery, null);
  });
  await check('旧页面写入被拦截，暂停操作仍有效，新页面可以保存', async () => {
    const readVersion = async () => (await (await fetch(origin)).text()).match(/name="cw-console-version" content="([^"]+)"/)?.[1];
    const oldVersion = await readVersion();
    assert(oldVersion);
    await close(); await open();
    const freshVersion = await readVersion();
    assert(freshVersion && freshVersion !== oldVersion);
    const request = async (route, version, payload) => {
      const headers = { 'sec-fetch-site':'same-origin' };
      if (version) headers['x-cw-console-version'] = version;
      const reply = await fetch(origin + '/api/' + route + '?account=detailed', { method:'POST', headers, body:JSON.stringify(payload) });
      return { status:reply.status, body:await reply.json() };
    };
    const { settings, revision } = await call('settings');
    const next = structuredClone(settings); next.loop.everySeconds++;
    for (const version of [oldVersion, null]) {
      const response = await request('settings', version, { settings:next, revision });
      assert.equal(response.status, 409); assert.equal(response.body.code, 'CONSOLE_VERSION_MISMATCH');
    }
    assert.equal((await call('settings')).revision, revision);
    assert.equal((await request('accounts/pause', oldVersion, { paused:true })).body.paused, true);
    assert.equal((await request('accounts/pause', oldVersion, { paused:false, start:true, confirm:true })).status, 409);
    const saved = await request('settings', freshVersion, { settings:next, revision });
    assert.equal(saved.status, 200, saved.body.error);
    assert.equal(saved.body.settings.loop.everySeconds, next.loop.everySeconds);
  });
  await check('损坏账号备份原文件并停用自动恢复，其他账号条目原样保留', async () => {
    const file = path.join(directory, 'automation-settings.json');
    const store = JSON.parse(fs.readFileSync(file, 'utf8'));
    const other = structuredClone(store.accounts.other);
    store.accounts.detailed.settings = null;
    const damaged = JSON.stringify(store);
    fs.writeFileSync(file, damaged);
    const accounts = loadStore();
    accounts.accounts.find(row => row.id === 'detailed').automation.enabled = true;
    saveStore(accounts);
    const data = await call('settings');
    assert.match(data.recovery?.message, /检查并保存/);
    assert.equal(fs.readFileSync(path.join(directory, data.recovery.backup), 'utf8'), damaged);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).accounts.other, other);
    assert.equal(readAccount('detailed').enabled, false);
    assert.match((await call('accounts/pause', 'detailed', { paused:false, start:true }, 400)).error, /配置损坏/);
    assert.match((await call('settings', 'detailed', { settings:data.settings, revision:data.revision }, 400)).error, /恢复状态/);
    const repaired = await call('settings', 'detailed', { settings:data.settings, revision:data.revision, recoveryId:data.recovery.id });
    assert.equal(repaired.recovery, undefined);
    assert.equal(readAccount('detailed').enabled, false);
  });
  await check('重启后能区分已有配置缺失与从未保存的新账号', async () => {
    const file = path.join(directory, 'automation-settings.json');
    const store = JSON.parse(fs.readFileSync(file, 'utf8'));
    const other = structuredClone(store.accounts.other);
    delete store.accounts.detailed;
    fs.writeFileSync(file, JSON.stringify(store));
    await close(); await open();
    const recovered = await call('settings');
    assert.match(recovered.recovery?.message, /已保存的配置缺失/);
    const legacy = await call('settings', 'legacy');
    assert.equal(legacy.revision, 0);
    assert.equal(legacy.recovery, undefined);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).accounts.other, other);
  });
  await check('控制台复用配置快照，其他进程保存后下一次读取采用新配置', async () => {
    const file = path.join(directory, 'automation-settings.json');
    const account = 'other';
    const initial = await call('settings', account);
    const waitSeconds = initial.settings.ads.waitSeconds === 26 ? 27 : 26;
    const readFile = fs.readFileSync;
    let reads = 0;
    try {
      fs.readFileSync = (target, ...args) => {
        if (typeof target === 'string' && path.resolve(target) === path.resolve(file)) reads++;
        return readFile(target, ...args);
      };
      for (let index = 0; index < 8; index++) {
        const current = await call('settings', account);
        assert.equal(current.revision, initial.revision);
        assert.equal(current.settings.ads.waitSeconds, initial.settings.ads.waitSeconds);
      }
      assert.equal(reads, 0, '文件标识未变化时应直接复用配置快照');

      const writer = `
        const [moduleUrl, file, account, seconds] = process.argv.slice(1);
        const { loadAutomationSettings, saveAutomationSettings } = await import(moduleUrl);
        const { settings, revision, recovery } = loadAutomationSettings(account, { file });
        settings.ads.waitSeconds = Number(seconds);
        saveAutomationSettings(account, settings, { file, revision, recoveryId: recovery?.id });
      `;
      const moduleUrl = new URL('../src/automation-settings.mjs', import.meta.url).href;
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', writer, moduleUrl, file, account, String(waitSeconds)],
        { encoding:'utf8', timeout:10000 });
      assert.equal(child.status, 0, child.stderr || child.error?.message);

      const saved = await call('settings', account);
      assert.equal(saved.revision, initial.revision + 1);
      assert.equal(saved.settings.ads.waitSeconds, waitSeconds);
      assert.equal(reads, 1, '首次读取变更后的文件应重新加载一次');
    } finally { fs.readFileSync = readFile; }
  });
  await check('按内容兼容高版本并保留账号元数据、修订号与其他账号原值', async () => {
    const file = path.join(directory, 'automation-settings.json');
    const store = JSON.parse(fs.readFileSync(file,'utf8'));
    store.version = 12;
    store.accounts.other.settingsVersion = 14;
    store.accounts.other.fixtureMetadata = { source:'测试' };
    const sibling = structuredClone(store.accounts.detailed);
    fs.writeFileSync(file,JSON.stringify(store));
    await close(); await open();
    const data = await call('settings','other');
    assert.equal(data.revision,store.accounts.other.revision);
    assert.equal(data.recovery,undefined);
    data.settings.treasure.followMode='eachTime';
    await call('settings','other',{settings:data.settings,revision:data.revision});
    const changed=JSON.parse(fs.readFileSync(file,'utf8'));
    assert.equal(changed.version,12);
    assert.equal(changed.accounts.other.settingsVersion,14);
    assert.equal(changed.accounts.other.revision,data.revision+1);
    assert.equal(changed.accounts.other.settings.treasure.followMode,'eachTime');
    assert.deepEqual(changed.accounts.other.fixtureMetadata,{source:'测试'});
    assert.deepEqual(changed.accounts.detailed,sibling);
    const serialized=exportAutomationSettings(defaultSettings()).settings;
    const compatible=importAutomationSettings({format:'crazywaterworld-automation', version:14, settings:serialized});
    assert.deepEqual(compatible,serialized);
    const lossy=structuredClone(serialized); lossy.forge.decomposeQualities=['GREEN'];
    assert.throws(() => importAutomationSettings({format:'crazywaterword-automation',version:14,settings:lossy}),
      error => Boolean(error.fields?.['forge.decomposeQualities']));
  });
  await check('高版本未知字段显示路径并保护原文件，其他兼容账号仍能查看', async () => {
    const file = path.join(directory,'automation-settings.json');
    const store=JSON.parse(fs.readFileSync(file,'utf8'));
    store.accounts.other.settings.treasure.futureOnly=true;
    const original=Buffer.from(JSON.stringify(store));
    fs.writeFileSync(file,original);
    await close(); await open();
    const error=await call('settings','other',undefined,400);
    assert.match(error.error,/treasure\.futureOnly/);
    assert((await call('accounts','other')).accounts.some(row=>row.id==='other'));
    assert.equal((await call('settings','detailed')).recovery?.id,store.accounts.detailed.recovery.id);
    assert.match((await call('accounts/pause','other',{paused:false,start:true},400)).error,/treasure\.futureOnly/);
    assert.deepEqual(fs.readFileSync(file),original);
  });
} finally {
  await close();
}
console.log('运行安排持久化专项 ' + passed + '/' + passed + ' 通过');
