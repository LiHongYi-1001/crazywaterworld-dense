import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../src/page.mjs', import.meta.url), 'utf8');
function part(from, to, code = source) {
  const start = code.indexOf(from), end = code.indexOf(to, start + from.length);
  assert(start >= 0 && end > start, '未找到测试源码片段：' + from + ' / ' + to);
  return code.slice(start, end);
}

const alpha = {id:'alpha', title:'甲', status:{connected:false}};
const beta = {id:'beta', title:'乙', status:{connected:false, loginBlocked:true}};
const nodes = {disconnect:{}, 'account-pause':{}};
const requests = [];
const scope = vm.createContext({
  current:alpha.id, snapshot:alpha.status, accounts:[alpha,beta], pendingAccounts:[], disconnected:new Set(['beta']),
  document:{hidden:false}, encodeURIComponent, Date,
  $: id => nodes[id],
  call(route, options) { return new Promise((resolve, reject) => requests.push({route, options, resolve, reject})); },
  renderAccountSelect(){}, refreshManualWorld(){}, refreshProgression(){},
  refreshOverview(){}, refreshLoop(){}, refreshWeekOrder(){},
});
vm.runInContext([
  part('const accountOperations =', 'let resourceVersion ='),
  part('function accountOptionStatus', 'function renderAccountSelect'),
  part('function beginAccountOperation', '// ---- 总览'),
].join('\n'), scope);

const readStatuses = () => vm.runInContext('refreshAccountStatuses()', scope);
const pending = readStatuses();
assert.equal(readStatuses(), pending);
const stale = requests.shift();
const start = nodes['account-pause'].onclick();
const action = requests.shift();
assert.equal(action.route, '/api/accounts/pause?account=alpha');
assert.deepEqual(JSON.parse(action.options.body), {paused:false, start:true, confirm:true});
scope.current = beta.id;
scope.snapshot = beta.status;
action.resolve({connected:true,state:'READY',looping:true});
await start;
stale.resolve({accounts:[{id:alpha.id,status:{connected:false}},{id:beta.id,status:{connected:true}}]});
await pending;
assert.equal(alpha.status.connected, true);
assert.equal(alpha.status.looping, true);
assert.equal(beta.status.connected, false);
assert.equal(scope.snapshot.loginBlocked, true);
assert.equal(scope.disconnected.has('beta'), true);
console.log('通过：切号后开始挂机的结果更新发起账号，旧轮询响应不覆盖当前状态');

const refresh = readStatuses(), request = requests.shift();
assert.equal(request.route, '/api/accounts?view=status');
request.resolve({accounts:[{id:alpha.id,status:{connected:false,reconnect:{pending:true,nextAt:Date.now()+59000}}}]});
await refresh;
assert.equal(scope.current, 'beta');
assert.match(vm.runInContext("accountOptionStatus('alpha', accounts[0].status)",scope), /^重连倒计时 \d+ 秒$/);
scope.document.hidden = true;
assert.equal(readStatuses(), null);
assert.equal(requests.length, 0);
console.log('通过：后台账号重连状态单独刷新，隐藏页面停止轮询');

const cardButton = { dataset:{ accountManagement:beta.id }, textContent:'', setAttribute(name,value) { this[name]=value; } };
const presenceMarkers = [alpha, beta].map(row => ({dataset:{accountPresence:row.id}, setAttribute(name,value) { this[name]=value; }}));
alpha.status = { connected:true };
nodes.accounts = {
  cardSnapshot:JSON.stringify([scope.current, scope.accounts.map(account => [account.id,account.label,account.title,account.roleId,account.lastSeen]), scope.pendingAccounts]),
  querySelectorAll:selector => selector === '[data-account-presence]' ? presenceMarkers : [cardButton],
};
nodes['export-accounts'] = {};
vm.runInContext(part('const accountResourceViews =', "$('cred-show').onclick"), scope);
await vm.runInContext('renderAccounts()', scope);
assert.equal(cardButton.dataset.managementAction, 'play');
assert.match(cardButton['aria-label'], /^开始挂机/);
assert.deepEqual(presenceMarkers.map(marker => marker.dataset.state), ['online', 'offline']);
assert.deepEqual(presenceMarkers.map(marker => marker['aria-label']), ['已连接', '未连接']);
scope.snapshot = {paused:true,connected:false};
await vm.runInContext('renderAccounts()', scope);
assert.equal(cardButton.dataset.managementAction, 'play');
assert.match(cardButton['aria-label'], /^恢复托管/);
scope.snapshot = {looping:true,connected:true};
await vm.runInContext('renderAccounts()', scope);
assert.equal(cardButton.dataset.managementAction, 'pause');
assert.match(cardButton['aria-label'], /^暂停托管/);
assert.deepEqual(presenceMarkers.map(marker => marker.dataset.state), ['online', 'online']);
assert.equal(presenceMarkers[1]['aria-label'], '已连接');
assert.equal(cardButton.textContent, '', '状态更新应保留按钮图标');
assert.equal(nodes['export-accounts'].disabled, false);
console.log('通过：账号卡内容未变化时用各账号实况更新托管按钮和连接标记');

const monthRequests = [];
const details = { open:false };
const accountTab = { classList:{ contains:() => false } };
const roleDetails = {
  childNodes:[],
  append(item) { this.childNodes.push(item); },
  querySelector(selector) {
    return this.childNodes.flatMap(item => item.childNodes).find(node =>
      selector === '[data-account-month-card="' + node.dataset.accountMonthCard + '"]');
  },
};
const monthScope = vm.createContext({
  current:'alpha', accounts:[alpha, beta], accountRole:{ id:'role-a', worldId:100 },
  snapshot:{ connected:true }, accountMonthCardView:null,
  $: id => ({ 'who':roleDetails, 'account-details':details, 'tab-account':accountTab })[id],
  el(tag, cls, text) {
    return { textContent:text, dataset:{}, childNodes:[], setAttribute(){}, append(...children){this.childNodes.push(...children);} };
  },
  call(route) { return new Promise(resolve => monthRequests.push({ route, resolve })); },
});
vm.runInContext(part('function accountMonthCardScope', 'function renderWho'), monthScope);
const refreshCards = () => vm.runInContext('refreshAccountMonthCards()', monthScope);
const cardValues = () => roleDetails.childNodes.map(row => row.childNodes[1].textContent);
await refreshCards();
assert.equal(monthRequests.length, 0);
details.open = true;
const alphaCards = refreshCards();
await refreshCards();
assert.equal(monthRequests.length, 1);
const alphaMonthRequest = monthRequests.shift();
assert.equal(alphaMonthRequest.route, '/api/accounts/month-cards?account=alpha');
assert.deepEqual(cardValues(), ['核对中…', '核对中…', '核对中…']);
monthScope.current = beta.id;
monthScope.accountRole = { id:'role-b', worldId:101 };
const betaCards = refreshCards();
const betaMonthRequest = monthRequests.shift();
assert.equal(betaMonthRequest.route, '/api/accounts/month-cards?account=beta');
betaMonthRequest.resolve({cards:[{name:'普通月卡',state:'inactive',endTime:null},{name:'高级月卡',state:'active',endTime:-1}],adPrivilege:false});
await betaCards;
alphaMonthRequest.resolve({cards:[{name:'普通月卡',state:'active',endTime:-1}],adPrivilege:true});
await alphaCards;
assert.deepEqual(cardValues(), ['未开通', '已开通 · 永久有效', '无']);
details.open = false;
details.ontoggle();
details.open = true;
const secondRead = refreshCards();
monthRequests.shift().resolve({cards:null,adPrivilege:true});
await secondRead;
assert.deepEqual(cardValues(), ['待核对', '待核对', '有']);
details.open=false;
details.ontoggle();
details.open=true;
const unknownBenefit=refreshCards();
monthRequests.shift().resolve({cards:null,adPrivilege:null});
await unknownBenefit;
assert.deepEqual(cardValues(), ['待核对', '待核对', '待核对']);
console.log('通过：角色概况展开时核对月卡和免广告权益，未知单独展示，切号丢弃旧响应');

const idleRow = { textContent:'建筑', dataset:{} };
function control(key, row) {
  const attributes = new Map();
  const thumb = { dataset:{} };
  return {
    dataset:{ autoTask:key },
    setAttribute(name,value) { attributes.set(name,value); },
    getAttribute(name) { return attributes.get(name); },
    removeAttribute(name) { attributes.delete(name); },
    closest(selector) { return selector === '.task-setting' ? row : null; },
    querySelector() { return thumb; },
  };
}
const fieldSwitch = control('resources.autoUpgradeFields', null);
const idleSwitch = control('building.enabled', idleRow);
const limitedRow = {textContent:'水世界牌总开关',dataset:{}};
const limitedSwitch = control('activityAutomation.snap',limitedRow);
const controls = [idleSwitch, fieldSwitch, limitedSwitch];
const controlNodes = {
  'tab-overview':{ classList:{ contains:() => false } },
  'idle-search':{ value:'' }, 'idle-filter':{ value:'all' },
  'idle-filter-count':{}, 'pirate-advance-start':{}, 'pirate-advance-stop':{}, 'pirate-advance-state':{},
};
const controlReads = [];
const loopScope = vm.createContext({
  current:'alpha', overviewLoopOwner:'alpha', activityAutomationEditors:new Map(), URLSearchParams,
  document:{
    hidden:false,
    querySelectorAll:selector => selector === '[data-auto-task]' ? controls : [],
    querySelector:() => ({}),
  },
  $: id => controlNodes[id] ?? (id.startsWith('tab-') ? { classList:{ contains:() => true } } : null),
  renderAutomationOverview(){}, paintMenuStatus(){}, renderPirateAdvance(){},
  call(route) {
    assert.match(route, /^\/api\/loop\?view=live&delta=1&account=alpha(?:&since=1)?$/);
    return new Promise(resolve => controlReads.push(resolve));
  },
});
vm.runInContext([
  part('let loopVersion =', 'function selectIdleGroup'),
  part('const controlInputs =', 'const pirateAdvanceErrors'),
  part('function filterIdleControls', 'async function toggleAutoTask'),
].join('\n'), loopScope);

const refreshControls = () => vm.runInContext('refreshLoop()', loopScope);
const controlView = { settingsRevision:1, controls:controls.map(input => ({ key:input.dataset.autoTask, enabled:true })) };
const loadControls = refreshControls();
controlReads.shift()({revision:1, state:controlView});
await loadControls;
assert.equal(fieldSwitch.getAttribute('aria-checked'), 'true');
const pollControls = refreshControls();
assert.equal(fieldSwitch.getAttribute('aria-checked'), 'true', '同账号后台刷新期间维持已保存的开关状态');
assert.equal(fieldSwitch.disabled, false);
controlReads.shift()({revision:1, unchanged:true});
await pollControls;
assert.equal(idleRow.hidden, false);
assert.equal(fieldSwitch.getAttribute('aria-checked'), 'true');
console.log('通过：基地独立开关不会影响挂机列表过滤，轮询期间维持当前值');

loopScope.closedView = {...controlView,closedActivityControls:['activityAutomation.snap'],
  controls:controlView.controls.filter(row=>row.key!=='activityAutomation.snap')};
vm.runInContext('renderLoop(closedView)',loopScope);
assert.equal(limitedRow.hidden,true);
assert.equal(idleRow.hidden,false);
controlNodes['idle-search'].value='水世界牌';
vm.runInContext('filterIdleControls()',loopScope);
assert.equal(controlNodes['idle-filter-count'].textContent,'跨分组找到 0 项');
loopScope.current='beta';
vm.runInContext('filterIdleControls()',loopScope);
assert.equal(limitedRow.hidden,false,'不能把上一账号的已关闭状态用于新账号');
loopScope.openView=controlView;
vm.runInContext('renderLoop(openView)',loopScope);
assert.equal(limitedSwitch.getAttribute('aria-checked'),'true');
assert.equal(limitedRow.hidden,false);
console.log('通过：未开放活动不会被搜索找回，状态按当前角色生效，重新开放恢复保存值');

const settingsSource = readFileSync(new URL('../src/settings-ui.js', import.meta.url), 'utf8');
const makeSettings = (reserve, quantity) => ({
  resources:{ diamondThreshold:reserve }, cityWar:{ checkEverySeconds:5 },
  shopSweep:{ arena:{ rules:[{ id:7, quantity }], budgets:{ RUBY:100 }, times:[720], enabled:true } },
  activityAutomation:{ adRewards:false }, ads:{},
});
const savedByRole = {
  alpha:{ revision:1, settings:makeSettings(10,1) },
  beta:{ revision:4, settings:makeSettings(40,5) },
};
const savedRequests = [], picks = [];
const modalOk = {};
let applyChoices;
const editor = { serial:0, selectedGroups:{}, fields:new Map(), groups:new Map(), widgets:new Map() };
const noOp = () => {};
const draftContext = vm.createContext({
  current:'alpha', accounts:[alpha,beta], structuredClone, clearTimeout, configEditor:editor,
  configFoldedFields:new Set(), defaultFoldedFields:[], activityHubDefinitions:new Map(), menuActivityBoundaryTimer:null,
  scheduledShops:[{id:'arena',name:'竞技场'}], readLoopStatus:async()=>null,
  resetWorldMap:noOp, resetActivityRanks:noOp, releaseActivitySettings:noOp, paintMenuStatus:noOp,
  configBusy:value=>{editor.busy=value;}, configMessage:noOp, configRender:noOp, configUpdateState:noOp,
  configVisible:()=>false, activityHubVisible:()=>false, configCheckForm:()=>true, feedbackKind:()=>null,
  configErrors:error=>{throw error;}, configClearFieldErrors:noOp, paintCityWarAssignment:noOp,
  configUpdateVisibility:noOp, configRenderUsage:noOp, clear:node=>node,
  $:id=>id==='m-ok'?modalOk:{classList:{contains:()=>true},append:noOp},
  el(tag) {
    if (tag !== 'select') return {};
    const select = { value:'', add:noOp, setAttribute(name,value){ this[name]=value; } };
    picks.push(select);
    return select;
  },
  table:noOp, Option:class {},
  openConfirm(title, body, action) { assert.equal(title,'核对草稿冲突'); applyChoices=action; },
  async call(route, options) {
    assert.equal(route,'/api/settings');
    const data=savedByRole[draftContext.current];
    if (options?.method === 'POST') {
      const payload=JSON.parse(options.body);
      if (payload.revision !== data.revision) throw Object.assign(new Error('配置已变化'), { fields:{revision:'配置已变化'} });
      savedRequests.push({role:draftContext.current,payload});
      data.settings=payload.settings;data.revision++;
    }
    return structuredClone(data);
  },
});
vm.runInContext([
  part('const parkedConfigDrafts =','const overviewConfigCategories',settingsSource),
  part('function configValueAt','function configLineupOptions',settingsSource),
  part('function configIsDirty','function configVisible',settingsSource),
  part('async function configLoad','function configErrors',settingsSource),
  part('async function configSave','async function openConfigHistory',settingsSource),
].join('\n'),draftContext);
const inDraft = script => vm.runInContext(script,draftContext);
async function selectRole(id) {
  assert.equal(inDraft('configMayChangeAccount('+JSON.stringify(id)+')'),true);
  draftContext.current=id;
  inDraft('configAccountChanged()');
  await inDraft('configLoad(true)');
  assert.equal(editor.owner,id);
}
await selectRole('alpha');
editor.draft.shopSweep.arena.budgets.RUBY=65;
editor.draft.resources.diamondThreshold=15;
editor.draft.cityWar.checkEverySeconds=10;
await selectRole('beta');
assert.equal(editor.draft.shopSweep.arena.budgets.RUBY,100);
editor.draft.shopSweep.arena.times=[1320];
savedByRole.alpha.settings.shopSweep.arena.rules=[{id:9,quantity:3}];
savedByRole.alpha.settings.resources.diamondThreshold=20;
savedByRole.alpha.settings.cityWar.checkEverySeconds=30;
savedByRole.alpha.revision++;
await selectRole('alpha');
assert.deepEqual(editor.draft.shopSweep.arena,{...savedByRole.alpha.settings.shopSweep.arena,budgets:{RUBY:65}});
assert.equal(editor.draft.resources.diamondThreshold,15);
assert.equal(editor.draft.cityWar.checkEverySeconds,10);
assert.equal(savedRequests.length,0);
await inDraft('configSave()');
assert.equal(savedRequests.length,0);
assert.equal(modalOk.disabled,true);
const obsoleteDialog=applyChoices;
await selectRole('beta');
assert.equal(editor.draft.shopSweep.arena.times[0],1320);
assert.equal(editor.draft.resources.diamondThreshold,40);
assert.throws(obsoleteDialog,/角色或配置已变化/);
await selectRole('alpha');
assert.deepEqual([...inDraft('configDraftConflicts.keys()')].sort(),['cityWar.checkEverySeconds','resources.diamondThreshold']);
picks.length=0;
await inDraft('configSave()');
assert.equal(picks.length,2);
for (const pick of picks) {
  pick.value=pick['aria-label'].includes('diamondThreshold')?'saved':'draft';
  pick.onchange();
}
assert.equal(modalOk.disabled,false);
applyChoices();
assert.equal(savedRequests.length,0,'核对应用到当前草稿，必须显式保存才写配置');
await inDraft('configSave()');
assert.deepEqual(savedRequests.map(r=>[r.role,r.payload.revision]),[['alpha',2]]);
assert.equal(savedByRole.alpha.settings.resources.diamondThreshold,20);
assert.equal(savedByRole.alpha.settings.cityWar.checkEverySeconds,10);
assert.equal(savedByRole.alpha.settings.shopSweep.arena.budgets.RUBY,65);
assert.deepEqual(savedByRole.alpha.settings.shopSweep.arena.rules,[{id:9,quantity:3}]);
assert.deepEqual(savedByRole.beta.settings.shopSweep.arena.times,[720]);
console.log('通过：按角色暂存字段草稿，切回合并最新清单、保留本地预算，同字段冲突逐项核对后显式保存');

editor.draft.resources.diamondThreshold = 35;
savedByRole.alpha.settings.resources.diamondThreshold = 45;
savedByRole.alpha.revision++;
await inDraft('configSave()');
assert.equal(savedRequests.length,1);
assert.equal(editor.data.revision,savedByRole.alpha.revision);
assert.equal(editor.baseline.resources.diamondThreshold,45);
assert.equal(editor.draft.resources.diamondThreshold,35);
assert.deepEqual([...inDraft('configDraftConflicts.keys()')],['resources.diamondThreshold']);
console.log('通过：其他页面抢先保存时，合并最新版本并保留当前角色的草稿，等待用户核对');

const baseSettingsCall = draftContext.call;
const previousReadLoop = draftContext.readLoopStatus;
let oldLoopReply, oldFleetsReply, fleetLabelsRefreshed = 0;
const oldRuntime = new Promise(resolve=>{oldLoopReply=resolve;});
draftContext.readLoopStatus = account => account==='alpha' ? oldRuntime : Promise.resolve({account});
draftContext.call = async (route,options) => {
  if (route !== '/api/settings/fleets') return baseSettingsCall(route,options);
  if (draftContext.current==='alpha') return new Promise(resolve=>{oldFleetsReply=resolve;});
  return {known:true,ids:['1远征船']};
};
await selectRole('alpha');
assert.equal(editor.loading,false,'运行状态未返回时已保存配置应可编辑');
editor.draft.resources.diamondThreshold=57;
const lateFleets=inDraft('configLoadFleets()');
await selectRole('beta');
editor.widgets.set('radar.fleetIds',{control:{refreshFleetLabels(){fleetLabelsRefreshed++;}}});
await inDraft('configLoadFleets()');
oldLoopReply({account:'alpha'});oldFleetsReply({known:true,ids:['2远征船']});
await lateFleets;
assert.equal(editor.runtime.account,'beta');
assert.deepEqual(editor.data.ownedFleets.ids,['1远征船']);
assert.equal(fleetLabelsRefreshed,1);
await selectRole('alpha');
assert.equal(editor.draft.resources.diamondThreshold,57,'迟到的补充数据不能覆盖按角色恢复的草稿');
draftContext.call=baseSettingsCall;
draftContext.readLoopStatus=previousReadLoop;
console.log('通过：先显示保存值，切号迟到的运行状态和舰队名单不会覆盖当前草稿');

const authWindow = new EventTarget(), authDocument = new EventTarget();
const authReads = [], authDeadlines = [], resumeJobs = [];
let display = '', blanked = false, invalidations = 0, recoveryEvents = 0, reloads = 0, refreshedAccounts = 0, authWait;
let clock = 10000;
authDocument.hidden = false;
authDocument.body = {
  style: { getPropertyValue: () => display, getPropertyPriority: () => '', setProperty(_name, value) { display = value; } },
  replaceChildren() { blanked = true; },
};
authDocument.documentElement = {append(element) { authWait = element; }};
authDocument.createElement = () => ({
  style:{}, children:[], setAttribute(){}, addEventListener(){}, showModal(){}, close(){},
  append(...elements) { this.children.push(...elements); },
  remove() { if (authWait === this) authWait = null; },
});
authWindow.fetch = (route, {signal}) => {
  assert.equal(route, '/api/auth/status');
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {once:true});
    authReads.push(data => resolve({ok:true, json:async () => data}));
  });
};
authWindow.addEventListener('cw-system-identity-invalidated', () => { invalidations++; });
authWindow.addEventListener('cw-system-auth-recovered', () => { recoveryEvents++; });
const resumeContext = vm.createContext({
  window:authWindow, document:authDocument, AbortController, Event, Date:{now:() => clock},
  AbortSignal:{ any:signals => AbortSignal.any(signals), timeout(ms) {
    assert.equal(ms,6000);
    const deadline = new AbortController();
    authDeadlines.push(deadline);
    return deadline.signal;
  } },
  location:{ reload() { reloads++; } }, history:{replaceState(){}},
  setInterval:noOp, setTimeout(job) { return resumeJobs.push(job); },
  consoleSuspended:false, consoleResumeTimer:0, lastConsoleResume:0,
  consoleIdentity:new AbortController(), consoleReadRequests:{abortStale:noOp},
  stream:{readyState:1}, EventSource:{CLOSED:2},
  $:() => ({open:false}), subscribe:noOp, maybeReadJournalUpdates:noOp, refreshAccountStatuses() { refreshedAccounts++; },
  refreshLoop:noOp, refreshStages:noOp, refreshOverview:noOp,
  queueManualWorldRefresh:noOp, syncChatView:noOp, refreshVisibleGiftLibrary:noOp,
});
vm.runInContext(readFileSync(new URL('../src/system-auth-client.js', import.meta.url), 'utf8'), resumeContext);
vm.runInContext([
  part('function resumeConsolePage()', "window.addEventListener('cw-system-identity-invalidated'"),
  part("window.addEventListener('focus', resumeConsolePage);", 'setInterval(refreshAccountStatuses, 3000)'),
].join('\n'), resumeContext);
const signedIn = {enabled:true, authenticated:true, user:{id:'alpha'}, csrf:'fixture-session'};
const bootAuth = authWindow.systemAuth.check();
authReads.shift()(signedIn); await bootAuth;
assert.equal(display, '');
const pollingAuth = authWindow.systemAuth.check();
authWindow.dispatchEvent(new Event('focus'));
authWindow.dispatchEvent(new Event('focus'));
assert.equal(resumeJobs.length, 1, '同一次聚焦只安排一个恢复任务');
const resumed = resumeJobs.shift()();
assert.equal(display, '', '可见页面等待认证回读时不能隐藏整个页面');
assert.equal(authReads.length, 1, '聚焦应与等待中的认证回读共用请求');
authReads.shift()(signedIn);
await Promise.all([pollingAuth, resumed]);
assert.equal(display, '');
assert.equal(refreshedAccounts, 1);
assert.equal(reloads, 0);
const waiting = authWindow.systemAuth.revalidate();
const lateAuth = authReads.shift();
assert.equal(display,'none');
assert.equal(authWait.children[0].children[0].textContent,'正在核对系统登录…');
assert.equal(authWait.children[0].children[1].hidden,true);
authDeadlines.at(-1).abort(new DOMException('fixture deadline','TimeoutError'));
await assert.rejects(waiting,/超时/);
lateAuth({...signedIn,user:{id:'stale-fixture'}});
assert.equal(display,'none','认证超时仍应隐藏旧身份的业务内容');
assert.equal(authWait.children[0].children[1].hidden,false);
await assert.rejects(authWindow.systemAuth.check(),/超时/);
assert.equal(authReads.length,0,'超时后业务读取不会反复挤占认证接口');
authWait.children[0].children[1].onclick();
const retryAuth = authWindow.systemAuth.check();
authReads.shift()(signedIn);
await retryAuth;
assert.equal(display,'');
assert.equal(authWait,null);
assert.equal(recoveryEvents,1);
console.log('通过：认证超时显示可重试的提示，迟到响应仍隔离，原身份确认后恢复当前页面');
clock += 2000;
authWindow.dispatchEvent(new Event('focus'));
const switched = resumeJobs.shift()();
assert.equal(display, '');
authReads.shift()({...signedIn, user:{id:'beta'}, csrf:'different-fixture-session'});
await switched;
assert.equal(display, 'none');
assert.equal(blanked, true);
assert.equal(invalidations, 1);
assert.equal(reloads, 1);
console.log('通过：闲置后聚焦与认证轮询共用回读，页面保持可见，身份变化仍清空并重载');

const logRetries = new Map(), logSummaries = [];
let logTimerId = 0, failLogAuthRead = false, journalResets = 0, accountStatusEvents = 0, worldEvents = 0;
class TestLogSource {
  static CONNECTING = 0;
  static CLOSED = 2;
  handlers = new Map();
  readyState = 1;
  constructor(url) { this.query = new URL(url, 'http://localhost').searchParams; }
  addEventListener(name, handler) { this.handlers.set(name, handler); }
  close() { this.readyState = TestLogSource.CLOSED; }
  send(name, data) { this.handlers.get(name)({data:JSON.stringify(data)}); }
}
const logContext = vm.createContext({
  EventSource:TestLogSource, URLSearchParams, current:'alpha', stream:null,
  journalContext:'', journalLatest:0, journalTotal:0, journalUpdate:0,
  document:{hidden:false}, consoleSuspended:false, consoleIdentity:new AbortController(),
  $:() => ({open:false}), configGuildShipPreviewSyncLost:noOp,
  resetJournalData() { journalResets++; logContext.journalLatest = logContext.journalTotal = 0; },
  updateLogSummary() { logSummaries.push([logContext.journalLatest,logContext.journalTotal]); },
  maybeReadJournalUpdates:noOp, refreshAccountStatuses() { accountStatusEvents++; }, queueManualWorldRefresh() { worldEvents++; },
  window:{systemAuth:{async check() { if (failLogAuthRead) throw Error('临时断线'); return signedIn; }}},
  setTimeout(job) { const id = ++logTimerId; logRetries.set(id, job); return id; },
  clearTimeout:id => logRetries.delete(id),
});
vm.runInContext(part('let logReconnectTimer = 0;', '// ---- 账号'), logContext);
logContext.subscribe();
const firstLogSource = logContext.stream;
assert.equal(firstLogSource.query.get('view'), 'live');
firstLogSource.send('log-context',{context:'current-run:'});
firstLogSource.send('log-summary',{latest:41,total:17});
firstLogSource.send('account-status-changed',{});
assert.equal(accountStatusEvents,1);
assert.deepEqual(logSummaries,[[41,17]]);
firstLogSource.readyState = TestLogSource.CONNECTING;
firstLogSource.onerror();
assert.equal(logContext.stream, firstLogSource, '原生 EventSource 自动重连，继续复用当前事件连接');
assert.equal(logRetries.size, 0);

firstLogSource.readyState = TestLogSource.CLOSED;
firstLogSource.onerror();
const runLogRetry = async () => {
  assert.equal(logRetries.size, 1);
  const [[id, job]] = logRetries;
  logRetries.delete(id);
  await job();
};
failLogAuthRead = true;
await runLogRetry();
assert.equal(logContext.stream, null);
failLogAuthRead = false;
await runLogRetry();
assert.equal(logContext.stream.query.has('cursor'), false, '事件连接重建只取摘要');
firstLogSource.send('log-summary',{latest:42,total:18});
firstLogSource.send('world-updated',{});
assert.deepEqual(logSummaries,[[41,17]],'旧连接不能改角标');
assert.equal(worldEvents,0,'旧账号连接的通知不得刷新地图');
logContext.stream.send('log-context',{context:'current-run:'});
assert.equal(journalResets,0);
logContext.stream.send('log-context',{context:'new-run:'});
assert.equal(journalResets,1,'服务上下文改变时清除旧分页');
logContext.stream.send('log-summary',{latest:1,total:1});
logContext.current = 'beta';
logContext.subscribe();
assert.equal(logContext.stream.query.get('account'), 'beta');
assert.equal(logContext.stream.query.get('view'), 'live');
logContext.stream.send('log-context',{context:'new-run:'});
assert.equal(journalResets,1,'同一用户内切号保留日志分页上下文');
assert.deepEqual(logSummaries, [[41,17],[1,1]]);
console.log('通过：轻量事件重连只收摘要，旧连接的通知丢弃，换用户或重启重新读取历史');

const journalFetches = [], journalResponses = [];
const deltaScope = vm.createContext({
  $:()=>({open:true}), document:{hidden:false}, consoleSuspended:false, AbortController, URLSearchParams,
  journalPageSize:50, journalContext:'test-run:', journalRequest:null, journalFailure:null, journalUpdate:1,
  journalLatest:50, journalTotal:50, logCategory:'all', onlyIssues:false,
  journalPage:{items:Array.from({length:49},(_,i)=>({id:49-i,account:'alpha'})),latest:49,total:49},
  cancelJournalRead:noOp, updateLogSummary:noOp, journalQuery:()=>new URLSearchParams({scope:'owned'}),
  atJournalHead:()=>true, resetJournalData:noOp, syncJournalFeatures:noOp, renderJournalPage:noOp,
  journalHasUpdates:()=>false, maybeReadJournalUpdates:noOp,
  async call(route) { journalFetches.push(new URL(route,'http://localhost').searchParams); return journalResponses.shift(); },
});
vm.runInContext(part('async function readJournalPage', 'function renderJournalPage'),deltaScope);
journalResponses.push({context:'test-run:',latest:50,total:50,matching:50,items:[{id:50,account:'alpha'}],
  nextBefore:'test-run:50',oldestBySource:[['alpha',1]],features:[]});
await deltaScope.readJournalPage({after:'test-run:49'});
assert.equal(deltaScope.journalPage.items.length,50);
assert.equal(deltaScope.journalPage.nextBefore,null,'合并后的日志已全部在一页，应隐藏更早页');

journalResponses.push({context:'test-run:',latest:90,total:2,matching:2,items:[{id:90,account:'alpha'}],
  nextBefore:'test-run:90',oldestBySource:[['alpha',90],['beta',3]],features:[]});
journalResponses.push({context:'test-run:',latest:90,total:2,matching:2,items:[{id:90,account:'alpha'},{id:3,account:'beta'}],
  nextBefore:null,oldestBySource:[['alpha',90],['beta',3]],features:[]});
await deltaScope.readJournalPage({after:'test-run:50'});
assert.deepEqual(journalFetches.map(query=>query.get('after')),['test-run:49','test-run:50',null]);
assert.deepEqual(Array.from(deltaScope.journalPage.items,row=>row.id),[90,3]);
console.log('通过：增量补齐仍保持 50 条上限，轮转后补回本页应出现的其他账号记录');
