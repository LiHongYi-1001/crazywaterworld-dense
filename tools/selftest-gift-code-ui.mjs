// Pure DOM-contract test: no accounts import, server, game connection or dist build.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

class Node {
  constructor(tag = 'div', className = '', text = '') {
    this.tagName = tag; this.className = className; this.textContent = text;
    this.children = []; this.value = ''; this.disabled = false; this.checked = false;
    this.classList = { contains: value => this.className.split(/\s+/).includes(value),
      add: value => { this.className = (this.className + ' ' + value).trim(); } };
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  setAttribute(name, value) { this[name] = value; }
  focus() { this.focused = true; }
  get firstChild() { return this.children[0]; }
  get lastChild() { return this.children.at(-1); }
  get options() { return this.children; }
}
const ids = ['gift-prev','gift-next','gift-page','gift-code-history','gift-code-state','gift-account-list',
  'gift-selected-count','gift-code-start','gift-record-account','gift-select-all','gift-select-none',
  'gift-code-input','tab-giftcodes','gift-load-candidates','gift-check-plan','gift-login-warning','gift-record-filter','gift-export',
  'gift-plan-rows','gift-plan-summary','gift-retry','gift-retry-row','gift-draft-count','gift-clear-picks',
  'gift-library-add','gift-library-refresh','gift-library-status','gift-library-sources','gift-library-sources-toggle',
  'gift-library-rows','gift-library-count','gift-library-search','gift-library-filter','gift-library-state-filter','gift-library-pick','m-ok',
  'gift-library-prev','gift-library-next','gift-library-page',
  ...['redeem','library','records'].flatMap(name=>['gift-tab-'+name,'gift-section-'+name])];
const nodes=new Map(ids.map(id=>[id,new Node()]));
const $=id=>{assert(nodes.has(id),'Unknown DOM id '+id);return nodes.get(id);};
$('gift-library-sources').hidden=true;
const accounts=[
  {id:'a',title:'账号A',paused:false,connected:true,running:false,total:0,counts:{}},
  {id:'b',title:'账号B',paused:false,connected:false,running:false,total:0,counts:{}},
  {id:'p',title:'暂停账号',paused:true,connected:false,running:false,total:0,counts:{}},
];
const requests=[], timers=new Map(), notices=new Map();
const tick=()=>new Promise(resolve=>setImmediate(resolve));
let timerId=0, giftDialog;
let redeemLater;
let nextLibraryRead;
let candidates=()=>({candidates:['手填','候选甲','候选乙'].map(code=>({code}))});
let library={
  rows:[],newCount:1,lastSyncedAt:'2026-11-20T01:00:00Z',
  historyRows:[
    {code:'今日新码',manual:false,syncedAt:'2026-11-20T01:00:00Z',firstSeenAt:'2026-11-20T01:00:00Z',isNew:true},
    {code:'手录样本',manual:true,syncedAt:'2026-11-20T00:00:00Z'},
    {code:'历史码',manual:false,syncedAt:'2026-11-18T01:00:00Z',state:'历史'},
    ...Array.from({length:9},(_,i)=>({code:'普通码'+(i+1),manual:false,syncedAt:'2026-11-18T01:00:00Z'})),
  ],
  sources:[{name:'疯狂水世界 Wiki',url:'https://example.test/catalog',lastSuccessAt:'2026-11-20T01:00:00Z'}],
  syncHistory:[
    {at:'2026-11-20T01:00:00Z',daily:false,addedCodes:[],archivedCodes:[],failedSources:[]},
    {at:'2026-11-20T00:00:00Z',daily:true,addedCodes:['今日新码'],archivedCodes:['历史码'],failedSources:[]},
  ],
};
const history=[
  {code:'同码',batch:'current',status:'rejected',detail:'已达到兑换上限',at:'2026-11-20T02:00:00Z'},
  {code:'曾领取',batch:'current',status:'skipped',detail:'已有兑换记录，未重发',at:'2026-11-20T02:00:00Z'},
  {code:'同码',batch:'prior',status:'rejected',detail:'已达到兑换上限',at:'2026-11-19T02:00:00Z'},
  {code:'曾领取',batch:'prior',status:'success',detail:'金币 ×10',at:'2026-11-19T02:00:00Z'},
  {code:'待核对',batch:'other',status:'unknown',detail:'结果待确认',at:'2026-11-18T02:00:00Z'},
  {code:'同码',batch:'latest',status:'skipped',detail:'本轮尚未发送',at:'2026-11-20T03:00:00Z'},
  ...Array.from({length:9},(_,i)=>({code:'旧兑换码'+(i+1),status:'rejected',detail:'礼包码无效',at:'2026-11-17T02:00:00Z'})),
];
function planFor({accounts:ids,codes,retryCodes}) {
  const items=codes.split('\n').map(code=>{
    const skip=[];
    if(code==='候选甲'&&ids.includes('a'))skip.push({id:'a',reason:'已兑换'});
    if(code==='受限码'&&!retryCodes.includes(code))for(const id of ids)skip.push({id,reason:'已达到兑换上限',retryable:true});
    return {code,skipped:skip,ready:ids.filter(id=>!skip.some(row=>row.id===id))};
  });
  return {quote:'validated-fixture',items,accounts:accounts.filter(a=>ids.includes(a.id)),ready:items.reduce((n,x)=>n+x.ready.length,0),
    skipped:items.reduce((n,x)=>n+x.skipped.length,0)};
}
const context=vm.createContext({
  console, queueMicrotask, current:'a', accounts,$,
  document:{ hidden:false },
  showFeedback:(key,text)=>{notices.set(key,text);}, dismissFeedback:key=>{notices.delete(key);},
  el:(tag,cls,text)=>new Node(tag,cls,text),
  component(id) {
    assert.equal(id,'ui-switch');
    const toggle = new Node('button'), thumb = new Node('span');
    toggle.dataset = {}; thumb.dataset = {};
    toggle.setAttribute('role','switch');
    toggle.querySelector = selector => selector === '[data-slot=switch-thumb]' ? thumb : null;
    return toggle;
  },
  clear:node=>{node.replaceChildren();return node;},when:value=>value,
  openConfirm:(title,nodes,save)=>{giftDialog={title,input:nodes[1],save};},
  Option:function(text,value){this.text=text;this.value=value;},
  setTimeout:fn=>{timers.set(++timerId,fn);return timerId;},
  clearTimeout:id=>timers.delete(id),
  call:async(url,options,feedback)=>{
    requests.push({url,options,manualRefresh:feedback?.manualRefresh===true});
    if(url==='/api/gift-codes/library' && nextLibraryRead){
      const reply = nextLibraryRead; nextLibraryRead = null;
      return reply;
    }
    if(url.startsWith('/api/gift-codes/library'))return {...library,added:url.endsWith('/manual')?1:undefined};
    if(url==='/api/gift-codes/accounts')return{accounts:accounts.map(a=>({...a}))};
    if(url.startsWith('/api/gift-codes/candidates?'))return candidates();
    if(url.startsWith('/api/gift-codes?'))return {rows:url.endsWith('=a') ? history :
      [{code:'曾领取',status:'rejected',detail:'仅账号B的结果',at:'2026-11-20T02:00:00Z'}]};
    if(url==='/api/gift-codes/preview')return planFor(JSON.parse(options.body));
    if(url==='/api/gift-codes/automatic?account=a') {
      accounts[0].automatic=JSON.parse(options.body).enabled;
      return{automatic:accounts[0].automatic};
    }
    if(url==='/api/gift-codes/redeem'){
      const body=JSON.parse(options.body);
      assert(body.confirm&&body.quote==='validated-fixture');
      if (redeemLater) return redeemLater;
      return{accepted:2,results:[{id:'a',title:'账号A',accepted:true,planned:1,skipped:1},{id:'b',title:'账号B',accepted:true,planned:2,skipped:0}]};
    }
    throw Error('Unexpected request '+url);
  },
});
const pageSource=fs.readFileSync(new URL('../src/page.mjs',import.meta.url),'utf8');
vm.runInContext(pageSource.slice(pageSource.indexOf('function manualRefreshCall('),pageSource.indexOf('async function call(')),context);
vm.runInContext(pageSource.slice(pageSource.indexOf('function setTaskSwitch'),pageSource.indexOf('const pirateAdvanceErrors')),context);
vm.runInContext(fs.readFileSync(new URL('../src/gift-codes-ui.js',import.meta.url),'utf8'),context);
const refresh=()=>vm.runInContext('refreshGiftCodes()',context);
const input=$('gift-code-input');
await refresh();
assert(!requests.some(request=>request.manualRefresh));
assert(!requests.some(r=>r.url.startsWith('/api/gift-codes?')));
assert.equal($('gift-selected-count').textContent,'本轮账号 1 / 3');
assert.equal($('gift-account-list').children[2].firstChild.firstChild.disabled,true);
assert.equal($('gift-login-warning').hidden,true);
assert.equal($('gift-account-list').children[0].children.length,2);
const connectedChoice=$('gift-account-list').children[0].firstChild;
assert.equal(connectedChoice.firstChild['aria-label'],'账号A · 已连接');
assert.equal(connectedChoice.children[1]['data-state'],'online');
assert.equal($('gift-account-list').children[1].firstChild.children[1]['data-state'],'offline');
assert.equal($('gift-account-list').children[2].firstChild.children[1]['data-state'],'paused');
const automaticSetting=$('gift-account-list').children[0].lastChild;
assert.equal(automaticSetting.firstChild.textContent,'自动');
const automatic=automaticSetting.lastChild;
assert.equal(automatic.role,'switch');
await automatic.onclick();
assert.equal(automatic['aria-checked'],'true');
assert.equal(automatic.dataset.state,'checked');
assert.equal(automatic.querySelector('[data-slot=switch-thumb]').dataset.state,'checked');
await automatic.onclick();
assert.equal(automatic['aria-checked'],'false');
assert.equal(automatic.dataset.state,'unchecked');

$('gift-select-all').onclick();
assert.equal($('gift-selected-count').textContent,'本轮账号 2 / 3');
assert.equal($('gift-login-warning').hidden,false);
input.value='手填，其他';
input.oninput();
assert.equal($('gift-code-start').disabled,true);
await $('gift-load-candidates').onclick();
assert(requests.some(request=>request.url.startsWith('/api/gift-codes/candidates?') && request.manualRefresh));
assert.equal(input.value,'手填，其他');
assert.equal($('gift-plan-rows').children.length,4);
assert.match($('gift-plan-summary').textContent,/7 次待提交 · 跳过 1 项/);
assert.match($('gift-plan-rows').children[2].lastChild.textContent,/账号A（已兑换）/);
assert.equal($('gift-code-start').disabled,false);
const planBody=JSON.parse(requests.at(-1).options.body);
assert.deepEqual(planBody,{accounts:['a','b'],codes:'手填\n其他\n候选甲\n候选乙',retryCodes:[]});

let releaseOld;
candidates=()=>new Promise(resolve=>{releaseOld=resolve;});
const stale=$('gift-load-candidates').onclick();
$('gift-select-none').onclick();
candidates=()=>({candidates:[{code:'新候选'}]});
$('gift-select-all').onclick();
await tick();
releaseOld({candidates:[{code:'旧候选'}]});
await stale;
assert(!$('gift-plan-rows').children.some(row=>row.firstChild.textContent==='旧候选'));
assert($('gift-plan-rows').children.some(row=>row.firstChild.textContent==='新候选'));
assert.equal(input.value,'手填，其他');
assert(!requests.some(r=>r.url==='/api/gift-codes/redeem'));

$('gift-clear-picks').onclick();
input.value=Array.from({length:99},(_,i)=>'已手填'+i).join('\n');
candidates=()=>({candidates:[{code:'补充甲'},{code:'补充乙'}]});
await $('gift-load-candidates').onclick();
assert.equal($('gift-plan-rows').children.length,100);
assert.match(notices.get('gift-candidates'),/本轮已满/);
assert.equal(input.value.split('\n').length,99);

$('gift-clear-picks').onclick();
input.value='受限码';
input.oninput();
assert.equal($('gift-code-start').disabled,true);
await $('gift-check-plan').onclick();
assert.equal($('gift-code-start').disabled,true);
assert.equal($('gift-retry-row').hidden,false);
$('gift-retry').checked=true;
$('gift-retry').onchange();
await tick();
assert.equal($('gift-code-start').disabled,false);
assert.deepEqual(JSON.parse(requests.at(-1).options.body).retryCodes,['受限码']);

$('gift-tab-library').onclick();
await tick();
assert.equal($('gift-section-library').hidden,false);
assert.match($('gift-library-status').textContent,/今日新增 1/);
assert.match($('gift-library-status').textContent,/每小时整点同步（北京时间）/);
assert.match($('gift-library-status').textContent,/手动同步 .* · 本次新增 0 · 上次自动 /);
const libraryReads = () => requests.filter(({url,options}) => url==='/api/gift-codes/library' && !options).length;
const originalLibrary = library;
const beforeReads = libraryReads();
let finishLibraryRead;
nextLibraryRead = new Promise(resolve => { finishLibraryRead = resolve; });
const oldLibraryRead = vm.runInContext('refreshGiftLibrary()',context);
const nextSync = {at:'2026-11-20T02:00:00Z',daily:true,addedCodes:[],archivedCodes:[],failedSources:[]};
library = {...library,lastSyncedAt:nextSync.at,syncHistory:[nextSync,...library.syncHistory]};
vm.runInContext('refreshVisibleGiftLibrary(); refreshVisibleGiftLibrary();',context);
assert.equal(libraryReads(),beforeReads+1,'码库读取中不并发请求');
finishLibraryRead(originalLibrary);
await oldLibraryRead;
await tick();
assert.equal(libraryReads(),beforeReads+2,'读取期间的同步通知合并为一次回读');
assert.match($('gift-library-status').textContent,/自动同步 11\/20 10:00:00 · 本次新增 0/);
assert.equal($('gift-library-rows').children[2].firstChild.firstChild.firstChild.disabled,true);
assert.equal($('gift-library-rows').children.length,10);
assert.equal($('gift-library-page').textContent,'1 / 2 页 · 12 个码');
const firstCode=$('gift-library-rows').firstChild.firstChild.firstChild.firstChild;
assert.equal($('gift-library-rows').firstChild.lastChild.firstChild.textContent,'11/20 09:00:00');
firstCode.checked=true;
firstCode.onchange();
$('gift-library-next').onclick();
assert.equal($('gift-library-rows').children.length,2);
assert.equal($('gift-library-page').textContent,'2 / 2 页 · 12 个码');
assert.equal($('gift-library-count').textContent,'已选 1 个');
const stateFilter=$('gift-library-state-filter');
stateFilter.value='new';
stateFilter.onchange();
assert.equal($('gift-library-rows').children.length,1);
assert.equal($('gift-library-rows').firstChild.firstChild.firstChild.lastChild.textContent,'今日新码');
assert.equal($('gift-library-page').textContent,'1 / 1 页 · 1 个码');
const stillSelected=$('gift-library-rows').firstChild.firstChild.firstChild.firstChild;
assert.equal(stillSelected.checked,true);
stillSelected.checked=false;
stillSelected.onchange();
stateFilter.value='history';
stateFilter.onchange();
assert.equal($('gift-library-rows').children.length,1);
assert.equal($('gift-library-rows').firstChild.firstChild.firstChild.firstChild.disabled,true);
stateFilter.value='all';
stateFilter.onchange();
$('gift-library-search').value='手录';
$('gift-library-search').oninput();
assert.equal($('gift-library-rows').children.length,1);
const selection=$('gift-library-rows').firstChild.firstChild.firstChild.firstChild;
selection.checked=true; selection.onchange();
$('gift-library-pick').onclick();
await tick();
assert.equal($('gift-section-redeem').hidden,false);
assert.equal(input.value,'受限码');
assert.match(JSON.parse(requests.at(-1).options.body).codes,/受限码\n手录样本/);
assert(!requests.some(r=>r.url==='/api/gift-codes/redeem'));

$('gift-tab-records').onclick();
await tick();
const closedLibraryReads = libraryReads();
vm.runInContext('refreshVisibleGiftLibrary()',context);
assert.equal(libraryReads(),closedLibraryReads,'其他礼包页不回读码库');
assert.equal($('gift-page').textContent,'1 / 2 页 · 12 个码');
const recordRows=$('gift-code-history').children;
assert.equal(recordRows.length,10);
assert.equal(new Set(recordRows.map(row=>row.firstChild.textContent)).size,10);
assert.equal(recordRows.find(row=>row.firstChild.textContent==='曾领取').children[1].textContent,'兑换成功');
assert.equal(recordRows.find(row=>row.firstChild.textContent==='同码').children[2].textContent,'已达到兑换上限');
$('gift-next').onclick();
assert.equal($('gift-code-history').children.length,2);
assert.equal($('gift-page').textContent,'2 / 2 页 · 12 个码');
$('gift-record-filter').value='unknown';
$('gift-record-filter').onchange();
assert.equal($('gift-page').textContent,'1 / 1 页 · 1 个码');
assert.equal($('gift-code-history').firstChild.firstChild.textContent,'待核对');
$('gift-record-filter').value='all';
$('gift-record-filter').onchange();
$('gift-record-account').value='b';
$('gift-record-account').onchange();
await tick();
assert.equal($('gift-code-history').children.length,1);
assert.equal($('gift-code-history').firstChild.children[2].textContent,'仅账号B的结果');

$('gift-tab-redeem').onclick();
input.value='手填\n候选甲';
input.oninput();
$('gift-clear-picks').onclick();
await $('gift-check-plan').onclick();
await $('gift-code-start').onclick();
const sent=JSON.parse(requests.find(r=>r.url==='/api/gift-codes/redeem').options.body);
assert.deepEqual(sent,{confirm:true,accounts:['a','b'],codes:'手填\n候选甲',retryCodes:[],quote:'validated-fixture'});
assert.match($('gift-code-state').textContent,/已入队 3 次 · 跳过 1 项/);
assert.equal(input.value,'');

let oldResult;
redeemLater=new Promise(resolve=>{ oldResult=resolve; });
vm.runInContext("giftSelected=new Set(['a']); giftChosen=true; giftSelectionChanged()",context);
input.value='甲角色礼包';
input.oninput();
await $('gift-check-plan').onclick();
const oldRedeem=$('gift-code-start').onclick();
context.current='b';
vm.runInContext('giftAccountChanged()',context);
await tick();
assert.equal($('gift-selected-count').textContent,'本轮账号 1 / 3');
assert.equal($('gift-account-list').children[0].firstChild.firstChild.checked,false);
assert.equal($('gift-account-list').children[1].firstChild.firstChild.checked,true);
$('gift-tab-records').onclick();
oldResult({results:[{id:'a',title:'账号A',accepted:true,planned:1}]});
await oldRedeem;
redeemLater=null;
assert.equal($('gift-record-account').value,'b');
assert.doesNotMatch($('gift-code-state').textContent,/已入队/);
$('gift-tab-redeem').onclick();

await $('gift-library-refresh').onclick();
$('gift-library-add').onclick();
assert.equal($('m-ok').disabled,true);
giftDialog.input.value='新录入';
giftDialog.input.oninput();
await giftDialog.save();
assert.equal(requests.at(-1).url,'/api/gift-codes/library/manual');
assert.deepEqual(JSON.parse(requests.at(-1).options.body),{confirm:true,codes:'新录入'});

accounts[1].running=true;accounts[1].total=2;accounts[1].counts={queued:1,success:1};
await refresh();
assert.equal($('gift-account-list').children[1].firstChild.firstChild.disabled,true);
assert.match($('gift-code-state').textContent,/1 个账号/);
assert.equal(timers.size,1);
context.accounts=[];context.current='';
await refresh();
assert.equal($('gift-account-list').children.length,0);
assert.equal($('gift-record-account').options.length,0);
assert.equal($('gift-code-start').disabled,true);
assert.equal(timers.size,0);
console.log('礼包界面专项通过：页内菜单、行内自动开关、码库分页与跨页选择、按账号去重、筛选及兑换后统计');
