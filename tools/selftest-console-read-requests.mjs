import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createConsoleReadRequests } from '../src/console-read-requests.mjs';

let time = 0, finish, staleSignal;
const reads = createConsoleReadRequests({ now:() => time, timeoutMs:30000 });
const stale = reads.read(signal => {
  staleSignal = signal;
  return new Promise(resolve => { finish = resolve; });
});
await Promise.resolve();
time = 29000;
let finishFresh;
const fresh = reads.read(() => new Promise(resolve => { finishFresh = resolve; }));
await Promise.resolve();
time += 2000;
reads.abortStale();
await assert.rejects(stale, { name:'TimeoutError' });
assert(staleSignal.aborted);
finish('迟到回包不进入渲染');
finishFresh('新请求正常返回');
assert.equal(await fresh, '新请求正常返回');
reads.abortStale();
console.log('通过：恢复时释放跨后台滞留的读取，保留新请求');

const external = new AbortController();
const pending = reads.read(() => new Promise(() => {}), external.signal);
external.abort();
await assert.rejects(pending, { name:'AbortError' });
console.log('通过：调用方取消可以释放等待');

const short = createConsoleReadRequests({ timeoutMs:25 });
await assert.rejects(short.read(() => new Promise(() => {})), { name:'TimeoutError' });
console.log('通过：可见窗口也有读取期限，等待不依赖传输支持取消');

// 执行页面中的真实批次逻辑，替换网络和时钟，不连接真实游戏或账号。
const source = path => readFileSync(new URL('../src/'+path,import.meta.url),'utf8');
const between = (text,start,end) => {
  const from=text.indexOf(start), to=text.indexOf(end,from+start.length);
  assert(from>=0 && to>from);
  return text.slice(from,to);
};
const bossCode=between(source('ui/progression.js'),'const worldBossManual','function renderWorldBossChallenge');
const presets=[{id:'one',name:'一'},{id:'two',name:'二'}];
function bossBatch({fleetIds=['2远征船'], lineups=presets, readyAt=1, change, switchOnWait=false, status='confirmed'}={}) {
  let now=0, checks=0;
  const account='offline-a', controller=new AbortController();
  const quote={worldId:'31',playerId:'9007199254740993',day:12345,bossId:7,grid:81,count:2,cost:300};
  const presetRevision='first', roundCost=quote.cost*fleetIds.length, events=[], sent=[];
  const batch={account,selection:controller.signal,fleetIds,lineups,times:2,roundCost,quote,presetRevision};
  const initial={quote,availableFuel:3000,fleets:fleetIds.map(id=>({id})),presetRevision,lineups};
  const run=runInNewContext(bossCode+'runWorldBossBatch',{
    current:account,snapshot:{paused:false},disconnected:new Set(),URLSearchParams,AbortSignal,
    performance:{now:()=>now},
    setTimeout(callback,ms) { now+=ms; if(switchOnWait)controller.abort(); callback(); },
    async call(raw, options) {
      const url=new URL(raw,'http://localhost');
      assert.equal(url.searchParams.get('account'),account);
      if(options.method==='POST') {
        assert.equal(url.pathname,'/api/world-boss/challenge');
        events.push('post');sent.push(JSON.parse(options.body).quote);
        return {status};
      }
      assert.equal(url.pathname,'/api/world-boss');
      assert(!options.signal.aborted);
      if(url.searchParams.get('returnOnly')==='1') {
        events.push('return');
        assert.deepEqual(url.searchParams.getAll('fleet'),fleetIds);
        return {...quote,ready:++checks>=readyAt};
      }
      events.push('quote');
      return {...initial,quote:{...quote,count:quote.count+1,...change?.quote},...change?.view};
    },
  });
  return {run:()=>run(batch,initial,()=>{}),events,sent,now:()=>now};
}

for (const invalid of [{lineups:[]},{fleetIds:['1远征船','2远征船']}]) {
  const attempt=bossBatch(invalid);
  await assert.rejects(attempt.run(),/选择出战阵容预设/);
  assert.deepEqual(attempt.events,[]);
}
const rotate=bossBatch({readyAt:2});
assert.equal(await rotate.run(),true);
assert.deepEqual(rotate.events,['post','return','return','quote','post']);
assert.deepEqual(rotate.sent.map(q=>q.fleetIds),[['2远征船'],['2远征船']]);
assert.deepEqual(rotate.sent.map(q=>[q.lineups[0],q.presetRevision,q.totalCost]),[
  [{buildingId:'2远征船',presetId:'one'},'first',300],[{buildingId:'2远征船',presetId:'two'},'first',300],
]);
for(const change of [
  {quote:{day:12346}}, {quote:{bossId:8}}, {quote:{grid:82}}, {quote:{cost:400}},
  {quote:{worldId:'32'}}, {quote:{playerId:'9007199254740994'}}, {view:{presetRevision:'second'}},
  {view:{lineups:presets.slice(0,1)}}, {view:{availableFuel:299}}, {view:{fleets:[{id:'1远征船'}]}},
  {quote:{count:2}},
]) {
  const moved=bossBatch({fleetIds:['2远征船'],lineups:presets,change});
  await assert.rejects(moved.run(),/已变化|计数未确认|不可出战|汽油不足/);
  assert.equal(moved.sent.length,1);
}
const overtime=bossBatch({readyAt:Infinity});
await assert.rejects(overtime.run(),/90 秒内原舰队/);
assert.equal(overtime.now(),90000);
assert.equal(overtime.sent.length,1);
assert(!overtime.events.includes('quote'));
const switched=bossBatch({switchOnWait:true});
await assert.rejects(switched.run(),/已切换/);
assert.deepEqual(switched.events,['post']);
const unknown=bossBatch({status:'unknown'});
assert.equal(await unknown.run(),false);
assert.deepEqual(unknown.events,['post']);
console.log('通过：Boss 只用预设单队轮换，锁定首次条件，原队返航、超时及切号停手，未知确认不重发');

const page=source('page.mjs');
const stageCode=between(page,'let current = null;','let accounts = [];')+
  between(page,'let stageVersion = 0;','let loopVersion = 0;')+
  between(source('ui/lineup-presets.js'),'var lineupView = null','function lineupAccountChanged');
const box={append(){},replaceChildren(){},dataset:{},style:{}};
const stageHost={dropdown:{},summary:{},list:box,dataset:{},selectedIds:[]};
const nodes={'stage-challenge-lineups':stageHost,'tab-stages':{classList:{contains:()=>false}}};
const byId=id=>nodes[id]??(nodes[id]={});
let releaseB;
let stageReply={running:true,maxFailures:5,manualPreferences:{maxFailures:5}};
const commands=runInNewContext(stageCode+'( {select:selectConsoleAccount,refresh:refreshStages,paint:renderStageChallengeLineups,prefs:stagePreferences} )',{
  $:byId, AbortController,document:{hidden:false}, el:()=>box, setExpeditionAccess(){},
  compactChallengeStatus:row=>row.running?'运行中':'未运行',
  call:()=>stageReply,
});
commands.select('a');
await commands.refresh();
assert.equal(byId('stage-failures').value,5);
assert.equal(byId('stage-stop').disabled,false);
commands.select('b');
stageReply=new Promise(resolve=>{releaseB=resolve;});
const bLoad=commands.refresh();
commands.paint();
assert.equal(byId('stage-start').disabled,true);
assert.equal(byId('stage-stop').disabled,true);
releaseB({running:false,manualPreferences:{maxFailures:9,lineupPresetIds:[]}});
await bLoad;
assert.equal(byId('stage-failures').value,9);
assert.equal(byId('stage-start').disabled,false);
assert.equal(commands.prefs().lineupPresetId,'');
assert.equal(commands.prefs().lineupPresetIds.length,0);
console.log('通过：切号后不复用主线旧状态，无预设时不等目录即用当前阵容');
