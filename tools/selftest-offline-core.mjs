import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { productionPreviewValidUntil, readStableProductionSnapshot } from '../src/production-snapshot.mjs';
import { liveViewResponse } from '../src/live-view.mjs';
import { createTestArtifactDirectory } from './test-artifacts.mjs';
import { activityHistory, rememberActivityWindows } from '../src/activity-history.mjs';
import { createReconnectController, pendingKickRecovery } from '../src/reconnect.mjs';
import { configMenu } from '../src/menu-navigation.mjs';
import { idleAutomationControls } from '../src/automation-controls.mjs';

process.env.CW_DATA_DIR = createTestArtifactDirectory('offline-core');
const { PAGE } = await import('../src/page.mjs');
const refreshHelpers = PAGE.slice(PAGE.indexOf('function manualRefreshCall('),PAGE.indexOf('async function call('));
const { loadStore, saveStore, upsertAccount } = await import('../src/accounts.mjs');
const { defaultSettings, newAccountSettings, nativeTaskValues, saveAutomationSettings, loadAutomationSettings } =
  await import('../src/automation-settings.mjs');

for (const [, script] of PAGE.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)) {
  if (script.trim()) new vm.Script(script);
}
assert.match(PAGE, /id="activity-history"/);
assert.match(PAGE, /id="gift-section-records"[^>]*hidden/);
assert.match(PAGE, /id="gift-section-library"[^>]*hidden/);
assert.match(PAGE, /<details\b(?=[^>]*\bid="account-details")(?![^>]*\bopen\b)[^>]*>\s*<summary\b[^>]*>角色概况<\/summary>/);
const redeemControls = PAGE.match(/<div class="bar gift-redeem-controls">[\s\S]*?<\/div>/)?.[0];
assert.deepEqual([...redeemControls.matchAll(/id="(gift-(?:load-candidates|check-plan|code-start))"/g)].map(match=>match[1]),
  ['gift-load-candidates','gift-check-plan','gift-code-start']);
assert.match(PAGE, /<template id="ui-switch"><button[^>]*role="switch"[^>]*data-slot="switch"/);
const idleFamilies = [...PAGE.matchAll(/<details class="idle-family"([^>]*)>/g)];
assert(idleFamilies.length && idleFamilies.every(([, attributes]) => /\bopen=""/.test(attributes)));
const idleMarkup = PAGE.slice(PAGE.indexOf('<section id="tab-idle"'),PAGE.indexOf('<section id="tab-settings"'));
const idleTabs = [...idleMarkup.matchAll(/data-idle-group="\d+"[^>]*>([^<]+)<\/button>/g)].map(([,title])=>title);
assert.deepEqual(idleTabs,Object.values(configMenu).map(category=>category.title));
const renderedIdleKeys = [...idleMarkup.matchAll(/data-auto-task="([^"]+)"/g)].map(([,key])=>key);
assert.deepEqual([...renderedIdleKeys].sort(),idleAutomationControls.map(control=>control.key).sort());
const idlePanels = [...idleMarkup.matchAll(/<section [^>]+data-idle-panel="\d+"[^>]*>([\s\S]*?)<\/section>/g)];
assert.equal(idlePanels.length,idleTabs.length);
function controlsFor(targets) {
  return targets.flatMap(target => idleAutomationControls.filter(control => control.configTarget === target));
}
Object.values(configMenu).forEach((category,index)=>{
  const [,panel] = idlePanels[index];
  const families = (category.families ?? []).filter(family=>controlsFor(family.groups).length);
  const labels = [...panel.matchAll(/<details class="idle-family"[^>]*><summary>([^<]+)<\/summary>/g)].map(([,title])=>title);
  assert.deepEqual(labels,families.map(family=>family.title));
  const keys = [...panel.matchAll(/data-auto-task="([^"]+)"/g)].map(([,key])=>key);
  assert.deepEqual(keys,controlsFor(category.groups ?? families.flatMap(family=>family.groups)).map(control=>control.key));
});
assert(!PAGE.includes('<th>显示名称</th>'));
assert(!/id="sys-(?:new|edit)-name"/.test(PAGE));
assert(PAGE.includes('<div class="log-tag-row"><div class="log-tags" id="log-account-filters"'));
assert(PAGE.includes('aria-label="疯狂水世界"><img src="data:image/png;base64,'));
assert(PAGE.includes("const headers = ['建筑', '类型', '等级', '游戏队列', '自动目标', '明细'];"));
assert.equal([...PAGE.matchAll(/id="production-preview"/g)].length, 1);
assert(PAGE.indexOf('id="production-preview"') < PAGE.indexOf('id="world-factories"'));
assert(!PAGE.includes('id="production-day-preview"'));

{
  const requests = [];
  const context = vm.createContext({
    URLSearchParams,
    call:(path,options,flags) => new Promise((resolve,reject) =>
      requests.push({query:new URL(path,'http://localhost').searchParams, manual:flags?.manualRefresh===true, resolve, reject})),
  });
  const loader = PAGE.slice(PAGE.indexOf('const loopStatusReads ='), PAGE.indexOf('async function refreshLoop()'));
  const read = vm.runInContext(loader + '\nreadLoopStatus', context);
  const first = read('a');
  assert.equal(read('a'), first);
  const second = read('b');
  assert.notEqual(second, first);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests.map(row => row.query.get('account')), ['a','b']);
  assert(requests.every(row => row.query.get('view') === 'live'));
  assert(requests.every(row => row.query.get('delta') === '1'));
  const stateA = { settingsRevision:1 }, stateB = { settingsRevision:2 };
  requests[0].resolve({ revision:'snapshot-a', state:stateA });
  requests[1].resolve({ revision:'snapshot-b', state:stateB });
  assert.equal(await first, stateA);
  assert.equal(await second, stateB);
  const next = read('a');
  assert.equal(requests[2].query.get('since'), 'snapshot-a');
  requests[2].resolve({ revision:'snapshot-a', unchanged:true });
  assert.equal(await next, stateA);
  const marked=vm.runInContext(refreshHelpers+'\nmanualRefreshCall',context);
  const poll=read('a'), button=read('a',marked), extra=read('a',marked);
  assert.equal(read('a'),poll);
  assert.deepEqual(requests.slice(3).map(row=>row.manual),[false,true,true]);
  const refused=assert.rejects(extra,{code:'ACCOUNT_RESOURCE_BUSY'});
  requests[5].reject(Object.assign(Error('操作频繁'),{code:'ACCOUNT_RESOURCE_BUSY'}));
  await refused;
  requests[4].resolve({revision:'new',state:stateB}); await button;
  requests[3].resolve({revision:'older',state:stateA}); await poll;
  const following=read('a');
  assert.equal(requests[6].query.get('since'),'new','自动查询晚回时沿用较新的成功快照');
  requests[6].resolve({revision:'new',unchanged:true}); await following;
  const pair=vm.runInContext('pairedQueries',context);
  let release, followUps=0;
  const firstStep=()=>new Promise(resolve=>{release=resolve;});
  const secondStep=async()=>{followUps++;};
  const manualPair=pair(marked,firstStep,secondStep);
  assert.equal(followUps,0); release(); await Promise.all(manualPair);
  const deniedPair=await Promise.allSettled(pair(marked,()=>Promise.reject(Object.assign(Error('操作频繁'),{code:'ACCOUNT_RESOURCE_BUSY'})),secondStep));
  assert(deniedPair.every(row=>row.status==='rejected')); assert.equal(followUps,1);
  const displayPair=pair(context.call,firstStep,secondStep);
  assert.equal(followUps,2); release(); await Promise.all(displayPair);
}

{
  const start=PAGE.indexOf('function mergeLiveView('),end=PAGE.indexOf('function readLoopStatus(',start);
  const merge=vm.runInNewContext(PAGE.slice(start,end)+'\nmergeLiveView');
  const session={id:'a',generation:1,player:{worldId:'8',playerId:'9'}};
  const options={delta:true,rows:{points:'key',fleets:'id'}};
  const points=Array.from({length:40},(_,i)=>({key:`point-${i}`,detail:'资源田 · '.repeat(10)}));
  const map={points,fleets:[{id:'1',state:'空闲'}],home:points[0],checkedAt:100};
  const base=liveViewResponse(session,'map',map,null,options);
  const next={points:[points[1],{...points[0],detail:'归属变化'},...points.slice(3)],
    fleets:[{id:'1',state:'归队'}],checkedAt:101};
  const patch=liveViewResponse(session,'map',next,base.revision,options);
  assert.deepEqual(patch.patch.lists.points.remove,['point-2']);
  assert.equal(patch.patch.lists.points.upsert.length,1);
  assert.deepEqual(patch.patch.remove,['home']);
  const reconstructed=merge(base,patch);
  assert.deepEqual(JSON.parse(JSON.stringify(reconstructed.state)),next);
  assert.equal(reconstructed.state.points[0],base.state.points[1]);
  assert.equal(merge(null,patch),null);
  assert.equal(liveViewResponse(session,'map',next,patch.revision,options).unchanged,true);
  session.generation++;
  assert.deepEqual(liveViewResponse(session,'map',next,base.revision,options).state,next);
}

const previewNodes = new Map(['production-preview', 'production-preview-state', 'production-preview-result', 'production-preview-run',
  'production-day-picker','production-day-summary','production-day-result',
  'production-tab-day','production-tab-joint','production-panel-day','production-panel-joint']
  .map(id => [id, { append() {}, setAttribute(name,value) { this[name] = value; } }]));
previewNodes.set('world-factories', { querySelectorAll:() => [] });
previewNodes.set('tab-manual', { classList:{ contains:() => false } });
let priorityRows, demandRows;
const previewRequests = [];
const preview = vm.createContext({
  $: id => previewNodes.get(id), clear: node => node, el: () => ({ append() {} }), fmt: String,
  current:'a', snapshot:{}, disconnected:new Set(), showFeedback() {},
  call:(path,options,flags) => new Promise(resolve => previewRequests.push({path,resolve,manual:flags?.manualRefresh===true})),
  table: (headers, rows) => {
    if (headers[0] === '优先级') priorityRows = rows;
    if (headers[0] === '需求') demandRows = rows;
  },
});
vm.runInContext(refreshHelpers,preview);
vm.runInContext(readFileSync(new URL('../src/ui/production-preview.js', import.meta.url), 'utf8'), preview);
const shortage = [{ name: '海洋球', quantity: 1 }];
preview.data = {
  snapshotTime: Date.UTC(2026, 0, 1) / 1000, status: 'best-known', canShowTiming: true, timeline: [],
  priorityBounds: [{ priority: 0, lowerBound: 0, upperBound: 60 }, { priority: 1, lowerBound: 0, upperBound: 0 },
    { priority: 2, lowerBound: 0, upperBound: 0 }],
  orders: [{ priority: 0, label: '商人订单', shortage, completedAt: 60 },
    { priority: 0, label: '商人订单', shortage, completedAt: 60 },
    { priority: 0, label: '已有货物', shortage: [], completedAt: 0 },
    { priority: 1, label: '已齐的需求', shortage: [], completedAt: 0 },
    { priority: 2, label: '待领取的需求', shortage, completedAt: 0 }],
};
vm.runInContext('renderProductionPreview(data)', preview);
assert.equal(priorityRows[0].slice(1, 3).join('｜'), '商人订单｜快照时刻');
assert.match(priorityRows[0][3], /08:01:00$/);
assert.equal(priorityRows[1].slice(1).join('｜'), '—｜快照时刻｜库存齐套');
assert.equal(priorityRows[2].slice(1).join('｜'), '—｜快照时刻｜待领取');

preview.data = { ...preview.data, priorityBounds:[], orders:[{ priority:8, label:'联盟募兵', shortage:[], completedAt:0 }],
  skipped:[{ priority:6, label:'不差钱商人', reason:'暂不排产：什锦菜未解锁' }], stockRefill:{ priority:0, target:50 } };
vm.runInContext('renderProductionPreview(data)', preview);
assert.deepEqual(Array.from(demandRows, row => row.join('｜')), [
  '工厂补料｜每种目标 50 件｜暂无可排批次',
  '不差钱商人｜暂不排产：什锦菜未解锁｜—',
  '联盟募兵｜—｜库存齐套',
]);
preview.data.orders = [];
preview.data.stockRefill = null;
vm.runInContext('renderProductionPreview(data)', preview);
assert.deepEqual(Array.from(demandRows, row => row[0]), ['不差钱商人']);
const previewDetails = previewNodes.get('production-preview');
previewDetails.open = false;
previewDetails.ontoggle();
assert.equal(previewRequests.length, 0, '未展开排产预览时不读取计划');
previewDetails.open = true;
previewDetails.ontoggle();
previewNodes.get('production-tab-joint').onclick();
assert.deepEqual(previewRequests.map(row => row.path), ['/api/world/production-plan'], '读取中切换视图不重复发起预览');
previewRequests[0].resolve({ ...preview.data,snapshotRevision:'verified-preview' });
await new Promise(setImmediate);
assert.match(previewNodes.get('production-preview-state').textContent, /^快照 /);
assert.equal(previewNodes.get('production-preview-run').disabled, false);
assert.equal(previewNodes.get('production-panel-joint').hidden, false);
assert.equal(previewNodes.get('production-panel-day').hidden, true);
previewNodes.get('production-tab-day').onclick();
assert.equal(previewNodes.get('production-panel-day').hidden, false);
assert.equal(previewNodes.get('production-panel-joint').hidden, true);
assert.equal(previewRequests.length, 1, '切换视图复用同一份快照');
previewDetails.open = false;
previewDetails.ontoggle();
previewDetails.open = true;
previewDetails.ontoggle();
assert.equal(previewRequests[1].path,'/api/world/production-plan?since=verified-preview');
previewRequests[1].resolve({ unchanged:true,snapshotRevision:'verified-preview' });
await new Promise(setImmediate);
assert.match(previewNodes.get('production-preview-state').textContent,/^快照 /);
previewNodes.get('production-preview-run').onclick();
assert.equal(previewRequests[2].path,'/api/world/production-plan');
assert.deepEqual(previewRequests.map(row=>row.manual),[false,false,true]);
previewRequests[2].resolve(preview.data);
await new Promise(setImmediate);
assert.equal(productionPreviewValidUntil({serverNow:100,buildings:[{factory:{factoryQ:[{finishTime:104}]}}],orders:[]}),103);

const snapshotClient = new EventEmitter(), delays = [];
let attempts = 0;
const snapshot = await readStableProductionSnapshot(snapshotClient, () => {}, async () => {
  if (++attempts === 1) snapshotClient.emit('message', { name:'SCUpdateWaterBuilding' });
  return { attempt:attempts };
}, async ms => { delays.push(ms); });
assert.equal(snapshot.attempt, 2);
assert.deepEqual(delays, [200]);
assert.equal(snapshotClient.listenerCount('message'), 0);
let sameContext = true;
await assert.rejects(readStableProductionSnapshot(snapshotClient, () => {
  if (!sameContext) throw Error('配置变化');
}, async () => {
  snapshotClient.emit('message', { name:'SCUpdateItem' });
  sameContext = false;
}, async () => { assert.fail('配置变化不能重试'); }), /配置变化/);
assert.equal(snapshotClient.listenerCount('message'), 0);

const store = loadStore();
let position = 0;
for (const source of ['mitm','douyin-mitm','alipay','phone']) {
  const credential = { source, url: 'ws://127.0.0.1:1', login: { eworldParams: { openId: '演示' + ++position } } };
  const { account, created } = upsertAccount(store, credential);
  assert(created);
  assert.equal(account.automation.enabled, false);
  const settings = newAccountSettings(account.automation);
  assert(Object.values(nativeTaskValues(settings, {})).every(value => value === false));
  assert.equal(settings.building.enabled, false);
  assert.equal(settings.heroes.level, false);
  assert.equal(settings.guildShip.autoCrew, false);
  settings.loop.everySeconds = 28;
  saveAutomationSettings(account.id, settings, { revision: 0 });
  const runtime = { ...account.automation, enabled: true };
  account.automation = runtime;
  assert.deepEqual(upsertAccount(store, credential).account.automation, runtime);
  assert.equal(loadAutomationSettings(account.id).settings.loop.everySeconds, 28);
}
saveStore(store);
assert.equal(loadStore().accounts.length, 4);
assert.equal(defaultSettings().building.enabled, true);

rememberActivityWindows('a', '1', { ship: { periods: [{ startTime: 100, endTime: 200 }] } });
rememberActivityWindows('a', '1', { ship: { periods: [{ startTime: 100, endTime: 220 }] } });
assert.deepEqual(activityHistory('a', '1', 200), []);
assert.deepEqual(activityHistory('a', '1', 220), [{ id: 'ship', startTime: 100, endTime: 220 }]);
assert.deepEqual(activityHistory('a', '2', 220), []);
assert.deepEqual(activityHistory('b', '1', 220), []);

let now = 150000, saved, waitFor, runTimer, calls = 0;
const fixture = () => createReconnectController({
  getSettings: () => ({ enabled:true, reclaimAfterKick:true, intervalSeconds:60, jitterSeconds:0, maxAttempts:2 }),
  allowed: () => true, connect: async () => { calls++; return true; }, report: () => {},
  save: value => { saved = value; }, now: () => now,
  setTimer: (run, delay) => { runTimer = run; waitFor = delay; }, clearTimer: () => {},
});
const savedRetry = pendingKickRecovery({ kind:'kicked', attempt:1, waitStartedAt:100000, nextAt:220000 });
let controller = fixture();
const shutdown = controller.schedule('kicked', savedRetry);
assert.equal(waitFor, 70000);
controller.cancel({ preserve:true });
assert.equal(await shutdown, false);
assert.deepEqual(saved, savedRetry);
now = 170000;
controller = fixture();
const retry = controller.schedule('kicked', saved);
assert.equal(controller.view().attempt, 1);
assert.equal(waitFor, 50000);
await runTimer();
assert.equal(await retry, true);
assert.equal(calls, 1);
assert.equal(saved, null);
const stopped = controller.schedule('kicked', savedRetry);
controller.cancel();
assert.equal(await stopped, false);
assert.equal(saved, null);
console.log('核心自检通过：页面、排产工期与瓶颈、按渠道新增账号、配置存取、活动期次与顶号等待续接');
