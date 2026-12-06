// 每日免费扫荡专项；只使用隔离账号、协议编解码与虚构计数。
import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {EventEmitter} from 'node:events';
import {loadProtocol} from '../src/proto.mjs';
import {defaultSettings,createUsageLedger,importAutomationSettings,SETTINGS_FORMAT} from '../src/automation-settings.mjs';
import {readPirateSweepRecords,readPirateSweeps,runPirateSweeps} from '../src/pirate-sweeps.mjs';
import {prepareUsageLedgerSQLite,activateUsageLedgerSQLite} from '../src/usage-ledger-migration.mjs';
import {runLoop} from '../src/loop.mjs';
const p=loadProtocol(),root=fs.mkdtempSync(path.join(os.tmpdir(),'pirate-sweep-'));let count=0,serial=0;
const test=async(name,fn)=>{await fn();count++;console.log('通过：'+name);};
function setup(){
 const settings=defaultSettings(),client=new EventEmitter(),player={level:37,worldId:1001001,vip:{vipLevel:3}},events=[],calls=[];client.connected=true;
 const state={used:0,fail:null,cards:[],records:[1,2,3].map(type=>({type,maxKilledLevel:5})),pirates:[1,2,3].flatMap(type=>[4,5,6].map(level=>({uid:type*100+level,type,level,cityId:1})))};
 const config={tables:{ModuleOpenCfg:{data:[{moduleId:'世界',playerLevel:16}]},PirateParamCfg:{data:[{paramName:'每日野怪扫荡次数',paramValue:2}]},VipLevelCfg:{data:[{level:3,effects:[['野怪扫荡次数',1]]}]},MonthCardCfg:{data:[{id:'普通月卡',effectList:[['野怪扫荡次数',2]]}]},WorldPirateCfg:{data:state.pirates.map(t=>({season:1,type:t.type,level:t.level,showName:['','海盗先锋','海盗精锐','海盗头目'][t.type]}))}}};
 client.request=async(n,b={},r)=>{calls.push({n,b});assert(p[n],n);p[n].decode(p[n].encode(b).finish());let value;
  if(n==='AllPirateRequest')value={pirates:state.pirates,sweepTimes:state.used};
  else if(n==='PirateKillRecordRequest')value={records:state.records};
  else if(n==='MonthCardRequest')value={cardItem:state.cards};
  else if(n==='PirateSweepRequest'){if(state.fail==='unknown')throw Error('隔离超时');if(state.fail==='reject')throw Object.assign(Error('隔离拒绝'),{prompt:true,request:n});state.used++;value={reward:{asset:[{id:'木材',num:10}]}};}
  else if(n==='DailyTaskInfoRequest')value={dailyTask:[{id:1010,progress:10,targetProgress:10,rewardClaimed:true}]};
  else throw Error('禁止请求 '+n);
  return p[r].decode(p[r].encode(value).finish());
 };
 const ledger=createUsageLedger('fake',{file:path.join(root,++serial+'.json')}),options={getSettings:()=>settings,ledger,enabled:()=>true,report:e=>events.push(e)};
 return{settings,client,player,config,state,events,calls,ledger,options};
}
await test('三个可选种类分别扫荡最高已首杀等级，仅使用每日次数',async()=>{
 for(const type of ['1','2','3']){const f=setup();f.settings.pirateSweep.type=type;await runPirateSweeps(f.client,f.config,f.player,f.options);const writes=f.calls.filter(c=>c.n==='PirateSweepRequest');assert.equal(writes.length,3);assert(writes.every(c=>c.b.uid===Number(type)*100+5));assert(f.calls.every(c=>['AllPirateRequest','PirateKillRecordRequest','MonthCardRequest','PirateSweepRequest'].includes(c.n)));assert.equal(f.ledger.pendingCounters().pirateSweeps??0,0);}
});
await test('基础VIP和有效月卡次数合并，过期卡不计，永久卡有效',async()=>{const f=setup();f.state.cards=[{type:p.MonthCardType.MONTH_CARD_NORMAL,endTime:Math.floor(Date.now()/1000)-1}];assert.equal((await readPirateSweeps(f.client,f.config,f.player,f.settings)).limit,3);f.state.cards[0].endTime=-1;assert.equal((await readPirateSweeps(f.client,f.config,f.player,f.settings)).limit,5);});
await test('每日次数耗尽时不重复发送；切换种类仍共享今日次数',async()=>{const f=setup();await runPirateSweeps(f.client,f.config,f.player,f.options);f.settings.pirateSweep.type='2';await runPirateSweeps(f.client,f.config,f.player,f.options);assert.equal(f.calls.filter(c=>c.n==='PirateSweepRequest').length,3);assert.match(f.events.at(-1).reason,/已用完/);});
await test('没有首杀记录或最高等级目标时等待，不降级或派遣',async()=>{for(const mode of ['no-kill','no-target']){const f=setup();if(mode==='no-kill')f.state.records=[];else f.state.pirates=f.state.pirates.filter(p=>p.level!==5);await runPirateSweeps(f.client,f.config,f.player,f.options);assert(!f.calls.some(c=>c.n==='PirateSweepRequest'));assert(f.events.at(-1).skipped);}});
await test('未知回执持久防重，计数确认后从下一次继续',async()=>{const f=setup();f.state.fail='unknown';await runPirateSweeps(f.client,f.config,f.player,f.options);await runPirateSweeps(f.client,f.config,f.player,f.options);assert.equal(f.calls.filter(c=>c.n==='PirateSweepRequest').length,1);assert.equal(f.ledger.pendingCounters().pirateSweeps,1);f.state.fail=null;f.state.used=1;await runPirateSweeps(f.client,f.config,f.player,f.options);assert.equal(f.state.used,3);assert.equal(f.ledger.pendingCounters().pirateSweeps??0,0);});
await test('明确拒绝释放次数但不跨轮立即重试',async()=>{const f=setup();f.state.fail='reject';await runPirateSweeps(f.client,f.config,f.player,f.options);await runPirateSweeps(f.client,f.config,f.player,f.options);assert.equal(f.calls.filter(c=>c.n==='PirateSweepRequest').length,1);assert.equal(f.ledger.pendingCounters().pirateSweeps??0,0);});
await test('关闭开关不执行，预览不写次数记录',async()=>{const f=setup();await runPirateSweeps(f.client,f.config,f.player,{...f.options,enabled:()=>false});assert.equal(f.calls.length,0);await readPirateSweeps(f.client,f.config,f.player,f.settings);assert.deepEqual(f.ledger.keyRecords(),{});assert.equal(f.state.used,0);});
await test('日常任务已达标仍能通过整轮入口用剩余免费次数',async()=>{const f=setup();f.settings.loop.world=false;f.settings.schedule.pirate=true;await runLoop(f.client,p,{config:f.config,player:f.player,rounds:1,allowMutate:true,isEnabled:k=>k==='pirate',getSettings:()=>f.settings,usageLedger:f.ledger});assert.equal(f.state.used,3);});
await test('旧配置补默认先锋和关闭时段，不改变首杀设置及原扫荡开关',()=>{const s=defaultSettings();delete s.pirateSweep;s.schedule.pirate=false;s.pirateHunt.maxLevel=20;const next=importAutomationSettings({format:SETTINGS_FORMAT,version:1,settings:s});assert.deepEqual(next.pirateSweep,defaultSettings().pirateSweep);assert.equal(next.pirateSweep.allocateByType,false);assert.equal(next.schedule.pirate,false);assert.deepEqual(next.pirateHunt,s.pirateHunt);});
await test('固定配额先用，多个余额目标按本地已用次数分配',async()=>{
 const f=setup();Object.assign(f.settings.pirateSweep,{allocateByType:true,quota1:-1,quota2:-1,quota3:1});
 const plan=await readPirateSweeps(f.client,f.config,f.player,f.settings,f.ledger.keyRecords());
 assert.equal(plan.type,3);
 assert.deepEqual(f.ledger.keyRecords(),{});
 await runPirateSweeps(f.client,f.config,f.player,f.options);
 assert.deepEqual(f.calls.filter(row=>row.n==='PirateSweepRequest').map(row=>row.b.uid),[305,105,205]);
});
await test('缺少最高等级目标时保留固定次数，刷新后按原配额执行',async()=>{
 const f=setup();Object.assign(f.settings.pirateSweep,{allocateByType:true,quota1:2,quota2:-1,quota3:0});
 const missing=f.state.pirates.find(row=>row.uid===105);
 f.state.pirates=f.state.pirates.filter(row=>row!==missing);
 await runPirateSweeps(f.client,f.config,f.player,f.options);
 assert.equal(f.state.used,1);assert.match(f.events.at(-1).reason,/等待刷新/);
 f.state.pirates.push(missing);
 await runPirateSweeps(f.client,f.config,f.player,f.options);
 assert.deepEqual(f.calls.filter(row=>row.n==='PirateSweepRequest').map(row=>row.b.uid),[205,105,105]);
});
function seededLedger(keys,sqlite){
 const file=path.join(root,++serial+'.json'),today=new Date(Date.now()+28800000).toISOString().slice(0,10);
 fs.writeFileSync(file,JSON.stringify({version:1,accounts:{fake:{day:today,counters:{},pending:{},confirmed:{},keys}}}));
 if(sqlite){prepareUsageLedgerSQLite(file,{journalMode:'wal'});activateUsageLedgerSQLite(file);}
 return createUsageLedger('fake',{file});
}
const dayId=()=>Math.floor((Date.now()+28800000)/86400000);
await test('SQLite 和旧 JSON 保留旧键顺序、当日次数和跨日待确认',async()=>{
 const d=dayId(),prefix='pirate-sweep:1001001:';
 const row=(id,day,type,flags={})=>({id,details:{day,type,used:1},...flags});
 const keys={
  [prefix+d+':z']:row('one',d,1,{confirmed:true}),
  [prefix+d+':a']:row('two',d,2),
  [prefix+d+':expired']:row('expired',d,3,{expired:true}),
  [prefix+(d-1)+':old']:row('old',d-1,1),
  'pirate-sweep:10010010:other':row('other',d,3),
 };
 for(const sqlite of [false,true]){
  const f=setup(),ledger=seededLedger(keys,sqlite);f.settings.pirateSweep.allocateByType=true;f.state.used=1;
  const scoped=readPirateSweepRecords(ledger,f.player.worldId);
  assert.deepEqual(Object.keys(scoped),Object.keys(keys).filter(key=>key.startsWith(prefix)));
  const original=await readPirateSweeps(f.client,f.config,f.player,f.settings,ledger.keyRecords());
  const selected=await readPirateSweeps(f.client,f.config,f.player,f.settings,scoped);
  assert.deepEqual(selected,original);
  assert.deepEqual(selected.allocations.map(r=>[r.used,r.pending]),[[1,0],[1,1],[0,0]]);
  assert.equal(selected.pending,true);
 }
});
await test('复查和发送前计划各自新读，均阻断新出现的待确认记录',async()=>{
 for(const phase of ['after-first-read','before-fresh-plan']){
  const f=setup(),ledger=seededLedger({},true),queries=[],prefix='pirate-sweep:'+f.player.worldId+':';
  let inserted=false,settingsReads=0;
  const insert=()=>{
   if(inserted)return;
   inserted=true;
   ledger.reserve({pirateSweeps:1},{},{},{uniqueKey:prefix+'previous-day',details:{day:dayId()-1,type:1,used:0}});
  };
  const request=f.client.request;
  f.client.request=async(name,...args)=>{
   if(phase==='after-first-read'&&name==='MonthCardRequest')insert();
   return request(name,...args);
  };
  const scopedLedger={...ledger,keyRecords(selection){
   assert.deepEqual(selection?.prefixes,[prefix]);
   queries.push(Boolean(selection.pendingOnly));
   return ledger.keyRecords(selection);
  }};
  await runPirateSweeps(f.client,f.config,f.player,{...f.options,ledger:scopedLedger,getSettings(){
   if(++settingsReads===2&&phase==='before-fresh-plan')insert();
   return f.settings;
  }});
  assert.deepEqual(queries,phase==='after-first-read'?[false,true]:[false,true,false]);
  assert(!f.calls.some(c=>c.n==='PirateSweepRequest'));
  assert.match(f.events.at(-1).reason,/尚未确认/);
 }
});
await test('过期但未确认的旧扫荡键仍能用当日计数核销',async()=>{
 const f=setup(),key='pirate-sweep:1001001:'+dayId()+':legacy';
 const ledger=seededLedger({[key]:{id:'old-expired',expired:true,details:{day:dayId(),used:0,type:1}}},true);
 f.state.used=1;let settled=false;
 await runPirateSweeps(f.client,f.config,f.player,{...f.options,enabled:()=>!settled,ledger:{...ledger,resolveKey(name,confirmed){
  assert.equal(name,key);assert.equal(confirmed,true);ledger.resolveKey(name,confirmed);settled=true;
 }}});
 assert(settled);
 assert.equal(ledger.keyRecord(key).confirmed,true);
 assert(!f.calls.some(c=>c.n==='PirateSweepRequest'));
});
console.log('海盗免费扫荡专项 '+count+'/'+count+' 通过');
