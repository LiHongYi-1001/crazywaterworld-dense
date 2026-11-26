import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../src/page.mjs', import.meta.url), 'utf8');
function part(from, to) {
  const start = source.indexOf(from), end = source.indexOf(to, start + from.length);
  assert(start >= 0 && end > start);
  return source.slice(start, end);
}

const alpha = {id:'alpha', title:'甲', status:{connected:false}};
const beta = {id:'beta', title:'乙', status:{connected:false, loginBlocked:true}};
const nodes = {disconnect:{}, 'account-pause':{}};
const requests = [];
const scope = vm.createContext({
  current:alpha.id, snapshot:alpha.status, accounts:[alpha,beta], disconnected:new Set(['beta']),
  document:{hidden:false}, encodeURIComponent, Date,
  $: id => nodes[id],
  call(route, options) { return new Promise((resolve, reject) => requests.push({route, options, resolve, reject})); },
  renderAccountSelect(){}, paintReconnectStatus(){}, refreshManualWorld(){}, refreshProgression(){},
  refreshOverview(){}, refreshLoop(){}, refreshWeekOrder(){},
});
vm.runInContext([
  part('const accountOperations =', 'function paintReconnectStatus'),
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
assert.equal(request.route, '/api/accounts');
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
  cardSnapshot:JSON.stringify([scope.current, scope.accounts.map(account => [account.id,account.label,account.title,account.roleId,account.lastSeen])]),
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
assert.deepEqual(cardValues(), ['核对中…', '核对中…']);
monthScope.current = beta.id;
monthScope.accountRole = { id:'role-b', worldId:101 };
const betaCards = refreshCards();
const betaMonthRequest = monthRequests.shift();
assert.equal(betaMonthRequest.route, '/api/accounts/month-cards?account=beta');
betaMonthRequest.resolve({cards:[{name:'普通月卡',state:'inactive',endTime:null},{name:'高级月卡',state:'active',endTime:-1}]});
await betaCards;
alphaMonthRequest.resolve({cards:[{name:'普通月卡',state:'active',endTime:-1}]});
await alphaCards;
assert.deepEqual(cardValues(), ['未开通', '已开通 · 永久有效']);
details.open = false;
details.ontoggle();
details.open = true;
const secondRead = refreshCards();
monthRequests.shift().resolve({cards:null});
await secondRead;
assert.deepEqual(cardValues(), ['待核对', '待核对']);
console.log('通过：角色概况展开读取月卡，区分未开通和未知，旧角色响应不覆盖当前角色');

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
const controls = [idleSwitch, fieldSwitch];
const controlNodes = {
  'tab-overview':{ classList:{ contains:() => false } },
  'idle-search':{ value:'' }, 'idle-filter':{ value:'all' },
  'idle-filter-count':{}, 'pirate-advance-start':{}, 'pirate-advance-stop':{}, 'pirate-advance-state':{},
};
const controlReads = [];
const loopScope = vm.createContext({
  current:'alpha', overviewLoopOwner:'alpha', activityAutomationEditors:new Map(),
  document:{
    hidden:false,
    querySelectorAll:selector => selector === '[data-auto-task]' ? controls : [],
    querySelector:() => ({}),
  },
  $: id => controlNodes[id] ?? (id.startsWith('tab-') ? { classList:{ contains:() => true } } : null),
  renderAutomationOverview(){}, paintMenuStatus(){}, renderPirateAdvance(){},
  call(route) {
    assert.equal(route, '/api/loop');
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
controlReads.shift()(controlView);
await loadControls;
assert.equal(fieldSwitch.getAttribute('aria-checked'), 'true');
const pollControls = refreshControls();
assert.equal(fieldSwitch.getAttribute('aria-checked'), 'true', '同账号后台刷新期间维持已保存的开关状态');
assert.equal(fieldSwitch.disabled, false);
controlReads.shift()(controlView);
await pollControls;
assert.equal(idleRow.hidden, false);
assert.equal(fieldSwitch.getAttribute('aria-checked'), 'true');
console.log('通过：基地独立开关不会影响挂机列表过滤，轮询期间维持当前值');
