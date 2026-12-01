import assert from 'node:assert/strict';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import fs from'node:fs';import os from'node:os';import path from'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {pirateAdvanceFixture}from'./fixtures/pirate-advance.mjs';
import {runPirateAdvance}from'../src/pirate-advance.mjs';
import {advanceRoundsUsed,dailyAdvanceRound}from'../src/advance-rounds.mjs';
import {collectAntiqueFloaters}from'../src/antique-floaters.mjs';
import {createUsageLedger,defaultSettings,importAutomationSettings,saveAutomationSettings,settingsFromNative,validateSettings,SETTINGS_FORMAT}from'../src/automation-settings.mjs';
import {automationControls,setAutomationControl}from'../src/automation-controls.mjs';
import { automationTasks } from '../src/automation.mjs';
import {treasureFixture,treasureSettings}from'./fixtures/treasure-loot.mjs';
import {warForgeFixture,warForgeSettings}from'./fixtures/war-forge.mjs';
import {readTreasureLoot,planTreasureLoot}from'../src/treasure-loot.mjs';
import {readCityWar,planCityWar}from'../src/city-war.mjs';
import { dispatchOrder, reserveDispatch } from '../src/fleet-availability.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-advance-test-'));let count=0;
const ledger=()=>createUsageLedger('a',{file:path.join(dir,'ledger-'+(++count)+'.json')});
const run=(f,extra={})=>runPirateAdvance({...f,options:f.settings.pirateHunt,ledger:f.ledger??ledger(),getSettings:()=>f.settings,enabled:()=>true,sleep:async()=>{},...extra});
let tests=0;const test=async(name,fn)=>{await fn();tests++;console.log('通过：'+name);};
await test('实际协议连续首杀1→2→3，仅个人记录确认才推进',async()=>{const f=pirateAdvanceFixture();const r=await run(f);assert.equal(r.wins,3);assert.equal(r.spent,900);assert.deepEqual(f.client.writes.map(x=>x.body.uid),[201,202,203]);});
await test('战败即停止，不重复撞同一等级',async()=>{const f=pirateAdvanceFixture({mode:'lose'});const r=await run(f);assert.match(r.reason,/战败/);assert.equal(f.client.writes.length,1);});
await test('按类首杀达到已确认连败后换类，仍受等级上限并计入同一日轮次',async()=>{
 const f=pirateAdvanceFixture({additionalTypes:[2,3],outcomeByType:{1:'lose'}});
 f.player.playerId='9007199254740993';f.ledger=ledger();
 Object.assign(f.settings.pirateHunt,{advanceOrder:'byType',types:['1','2'],maxLevel:2,typeFailureLimit:1,oncePerDay:true});
 const daily=dailyAdvanceRound(f.ledger,new Map(),f.player,'pirate',null,true);
 const result=await run(f,{daily});
 assert.deepEqual(f.client.writes.map(x=>x.body.uid),[201,301,302]);
 assert.equal(result.wins,2);assert.equal(result.spent,900);
 assert.equal(advanceRoundsUsed(f.ledger.snapshot(),f.player,'pirate'),1);
 assert.match(dailyAdvanceRound(f.ledger,new Map(),f.player,'pirate',null,true).reason,/今日海盗首杀已结束/);
});
await test('按类首杀遇到未知战果也停止，结果不明不换种类派遣',async()=>{
 const f=pirateAdvanceFixture({mode:'unknown',additionalTypes:[2]});
 Object.assign(f.settings.pirateHunt,{advanceOrder:'byType',types:['1','2'],typeFailureLimit:1});
 assert.match((await run(f)).reason,/未知/);
 assert.deepEqual(f.client.writes.map(x=>x.body.uid),[201]);
});
await test('等级、预算、汽油保留量、耐久和编队门控',async()=>{
 for(const mutate of [f=>f.settings.pirateHunt.fuelBudget=1,f=>f.settings.pirateHunt.petrolReserve=2900,f=>f.fleet.durability=1,f=>f.building.fleet.formation.heroPositions=[],f=>f.state.stage=99]){const f=pirateAdvanceFixture();mutate(f);await run(f);assert.equal(f.client.writes.length,0);}
 const f=pirateAdvanceFixture();f.settings.pirateHunt.maxLevel=1;assert.equal((await run(f)).wins,1);assert.equal(f.client.writes.length,1);
});
await test('仅配置重叠不阻止首杀，实际空闲舰队允许递进',async()=>{for(const key of ['treasure','cityWar']){const f=pirateAdvanceFixture();f.settings[key].enabled=true;f.settings[key].fleetIds=['1远征船'];const r=await run(f);assert.equal(r.wins,3);assert.equal(f.client.writes.length,3);}});
await test('未知派遣跨重建和再次开启仍不重复',async()=>{const f=pirateAdvanceFixture({mode:'unknown'});f.ledger=ledger();assert.match((await run(f)).reason,/未知/);const again=pirateAdvanceFixture();again.ledger=f.ledger;assert.match((await run(again)).reason,/待确认/);assert.equal(again.client.writes.length,0);});
await test('暂停及时停止，已发出的任务不强制召回',async()=>{const f=pirateAdvanceFixture({mode:'wait'}),controller=new AbortController();await run(f,{signal:controller.signal,onState:()=>controller.abort(new Error('手动停止'))});assert.equal(f.client.writes.length,1);});
await test('首杀无战果时按已配置的分钟数停止，检查间隔不推迟停止', async () => {
 for (const minutes of [3, 5]) {
  const f = pirateAdvanceFixture({mode:'wait'}), started = Date.now(), limit = minutes*60_000;
  f.settings.pirateHunt.checkEverySeconds = 43;
  f.settings.pirateHunt.resultWaitMinutes = minutes;
  f.ledger = ledger();
  let elapsed = 0;
  const result = await run(f, {now:()=>started+elapsed, sleep:async ms=>{
   elapsed += ms;
   assert(elapsed<=limit);
  }});
  assert.equal(elapsed,limit);
  assert.match(result.reason,/等待战果超时/);
  assert.equal(result.wins,0);
  assert.equal(f.client.writes.length,1);
  const entry = Object.values(f.ledger.keyRecords())[0].details;
  assert.equal(entry.outcome,'started');
  assert.equal(entry.resultWaitMinutes,minutes);
 }
});
await test('发送前参数变化取消，不保留错误汽油额度',async()=>{const f=pirateAdvanceFixture();let on=true;const request=f.client.request;f.client.request=async(...a)=>{const r=await request(...a);if(a[0]==='WorldInfoRequest')on=false;return r;};const l=ledger();await run(f,{ledger:l,enabled:()=>on});assert.equal(f.client.writes.length,0);assert.equal(l.snapshot().uncertain,0);});
await test('汽油库存延迟回写时仍按已派费用扣减保留量',async()=>{const f=pirateAdvanceFixture();f.settings.pirateHunt.petrolReserve=2500;const request=f.client.request;f.client.request=async(...a)=>{const r=await request(...a);if(a[0]==='AllItemRequest')r.items.find(x=>x.itemId==='汽油').num=3000;return r;};const r=await run(f);assert.equal(f.client.writes.length,1);assert.match(r.reason,/保留量/);});
const chestConfig={tables:{GarbageProductionCfg:{data:[{id:'深海宝箱1',type:'打捞',production:['藏品蓝1碎片',1]},{id:'塑料垃圾1',type:'拾取',production:['塑料',1]}]}},materialName:id=>id};
await test('藏品独立开关、10秒等待、真实协议确认奖励且不捞原料',async()=>{const f=pirateAdvanceFixture(),l=ledger(),out=[];let t=100;const act=()=>collectAntiqueFloaters(f.client,chestConfig,{enabled:()=>true,ledger:l,now:()=>t,report:e=>out.push(e)});await act();assert.equal(f.client.writes.length,0);t=111;await act();assert.equal(f.client.writes.length,1);assert.deepEqual(f.client.writes[0].body.floaterId,['深海宝箱1']);assert(out.some(e=>e.ok));await act();assert.equal(f.client.writes.length,1);});
await test('藏品只读预览与关闭均不发送',async()=>{const f=pirateAdvanceFixture();const out=[];await collectAntiqueFloaters(f.client,chestConfig,{enabled:()=>true,dryRun:true,report:e=>out.push(e)});assert(out.some(e=>e.planned));await collectAntiqueFloaters(f.client,chestConfig,{enabled:()=>false,report:()=>assert.fail()});assert.equal(f.client.writes.length,0);});
await test('藏品拒绝等待、未知跨重建不重复',async()=>{for(const mode of ['denied','unknown']){const f=pirateAdvanceFixture(),l=ledger();f.state.pickMode=mode;const opts={enabled:()=>true,ledger:l,report:()=>{},now:()=>100};await collectAntiqueFloaters(f.client,chestConfig,opts);try{await collectAntiqueFloaters(f.client,chestConfig,{...opts,now:()=>111});}catch(e){assert.equal(mode,'unknown');}await collectAntiqueFloaters(f.client,chestConfig,{...opts,now:()=>122});assert.equal(f.client.writes.length,1);if(mode==='unknown'){const again=pirateAdvanceFixture();await collectAntiqueFloaters(again.client,chestConfig,{...opts,now:()=>1000});assert.equal(again.client.writes.length,0);}}});
await test('控制项唯一，修改建筑领取不连带改工厂领取，原始设置不变',async()=>{const all=automationControls.flatMap(c=>c.fields);assert.equal(new Set(all).size,all.length);const s=defaultSettings();s.factory.gain=false;s.building.collect=true;const old=structuredClone(s),n=setAutomationControl(s,'building.collect',false);assert.equal(n.factory.gain,false);assert.deepEqual(s,old);assert.equal(n.building.collect,false);});
await test('旧版导入只补新默认，不更改原值',async()=>{const s=defaultSettings();delete s.pirateHunt;delete s.gather.antiqueFloaters;delete s.schedule.antiqueFloaters;delete s.schedule.heroRecruitRewards;s.building.collect=false;s.factory.gain=true;const n=importAutomationSettings({format:SETTINGS_FORMAT,version:1,settings:s});assert.equal(n.building.collect,false);assert.equal(n.factory.gain,true);assert.equal(n.gather.antiqueFloaters,false);assert.deepEqual(n.pirateHunt.fleetIds,[]);});
await test('未确认首杀占用阻止巨轮与城战抢用同一舰队',async()=>{
 const f=treasureFixture(),settings=treasureSettings(),snapshot=await readTreasureLoot(f.client,f.protocol,f.config,f.player);const keys={['pirate-first:'+snapshot.worldId+':1:1:201']:{confirmed:false,details:{buildingId:'1远征船',outcome:'unknown'}}};
 const plan=planTreasureLoot(snapshot,f.config,settings,{keys});assert(!plan.actions.some(x=>x.buildingId==='1远征船'));assert(plan.notes.some(n=>/首杀结果待确认/.test(n)));
 const w=warForgeFixture(),ws=warForgeSettings(),war=await readCityWar(w.client,w.protocol,w.config,w.player,ws.cityWar,{mapLoader:w.mapLoader});war.attackDura=w.config.tables.WorldParamCfg.data.find(r=>r.paramName==='攻城战消耗耐久').paramValue;
 const wp=planCityWar(war,ws,{keys:{['pirate-first:'+war.worldId+':1:1:201']:{confirmed:true,details:{buildingId:'1远征船',outcome:'started'}}}});assert(!wp.actions.some(x=>x.buildingId==='1远征船'));assert(wp.notes.some(n=>/首杀结果待确认/.test(n)));
});
await test('隔离HTTP控制保存、旧版本拒绝、账号隔离与暂停首杀拦截',async()=>{
 process.env.CW_DATA_DIR=path.join(dir,'http');fs.mkdirSync(process.env.CW_DATA_DIR);
 fs.writeFileSync(path.join(process.env.CW_DATA_DIR,'accounts.json'),JSON.stringify({version:1,activeId:'http-a',accounts:['a','b'].map(id=>({id:'http-'+id,label:'虚构 '+id,url:'ws://127.0.0.1:1',login:{},automation:{paused:true}}))}));
 await bindConsoleFixtureGuests();
 const {createConsole}=await import('../src/server.mjs');const app=createConsole({port:0});await app.listen();
 const api=async(route,body,account='http-a')=>{const r=await fetch('http://127.0.0.1:'+app.server.address().port+'/api/'+route+'?account='+account,{method:body?'POST':'GET',headers:{'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return{status:r.status,data:await r.json()};};
 try{const a=await api('settings'),b=await api('settings',null,'http-b');const saved=await api('loop/control',{confirm:true,key:'building.collect',enabled:false,revision:a.data.revision});assert.equal(saved.status,200);assert.equal(saved.data.controls.find(x=>x.key==='building.collect').enabled,false);assert.equal((await api('settings')).data.settings.factory.gain,a.data.settings.factory.gain);
 assert.equal((await api('loop/control',{confirm:true,key:'factory.gain',enabled:false,revision:a.data.revision})).status,400);assert.deepEqual((await api('settings',null,'http-b')).data.settings,b.data.settings);assert.equal((await api('pirates/advance/start',{confirm:true})).status,400);assert(!app.sessions.get('http-a').client);
 }finally{await app.close();delete process.env.CW_DATA_DIR;}
});
await test('旧首杀配置保留，开启挂机首杀前须选择舰队', () => {
 const old = defaultSettings();
 old.pirateHunt.fleetIds = ['2远征船'];
 old.pirateHunt.fuelBudget = 2400;
 delete old.pirateHunt.autoAdvance;
 delete old.pirateHunt.resultWaitMinutes;
 const entry = importAutomationSettings({ format: SETTINGS_FORMAT, version: 1, settings: old });
 assert.deepEqual(entry.pirateHunt, { ...old.pirateHunt, autoAdvance: false, resultWaitMinutes: 3 });
 assert.throws(() => validateSettings({...entry,pirateHunt:{...entry.pirateHunt,resultWaitMinutes:0}}),
   error => !!error.fields['pirateHunt.resultWaitMinutes']);
 assert.throws(() => validateSettings(setAutomationControl(defaultSettings(), 'pirateHunt.autoAdvance', true)),
   error => /选择.*舰队/.test(error.fields['pirateHunt.fleetIds']));
});
await test('旧重复派遣参数与顺序可读取，运行调度忽略这一项', () => {
 const saved = defaultSettings();
 Object.assign(saved.pirateRoutine, {enabled:true,fleetIds:['1远征船'],types:['1'],dailyLimit:4});
 saved.fleetDispatch.priority.splice(1,0,'pirateRoutine');
 const loaded = validateSettings(saved);
 assert.deepEqual(loaded.pirateRoutine, saved.pirateRoutine);
 assert.deepEqual(loaded.fleetDispatch.priority, saved.fleetDispatch.priority);
 assert(!dispatchOrder(loaded).includes('pirateRoutine'));
 assert(!automationControls.some(control=>control.key==='pirateRoutine.enabled'));
});
await test('挂机首杀运行时拦截手动，维修预留结束后可手动继续', async () => {
 const fixtures = new Map([['finite-pirate', pirateAdvanceFixture({ mode: 'wait' })],
   ['active-pirate', pirateAdvanceFixture({ mode: 'wait' })], ['unknown-pirate', pirateAdvanceFixture({ mode: 'unknown' })],
   ['repair-pirate', pirateAdvanceFixture({ mode: 'wait' })], ['waiting-pirate', pirateAdvanceFixture({ mode: 'wait' })]]);
 const repairing = fixtures.get('repair-pirate');
 const read = repairing.client.request;
 let repairReserved = true;
 repairing.client.request = (name, ...args) => {
  if (name === 'SeasonTaskStageRequest' && repairReserved)
   reserveDispatch(repairing.client, 'maintenance', [repairing.fleet.buildingId]);
  return read(name, ...args);
 };
 process.env.CW_DATA_DIR = path.join(dir, 'http');
 const { createConsole } = await import('../src/server.mjs');
 const { saveStore } = await import('../src/accounts.mjs');
 const tasks = Object.fromEntries(automationTasks.map(task => [task.key, false]));
 saveStore({ version: 1, activeId: 'finite-pirate', accounts: [...fixtures.keys()].map(id => ({
   id, url: 'ws://127.0.0.1:1', login: {}, automation: { enabled: false },
 })) });
 for (const [id, fixture] of fixtures) {
  fixture.player.playerId = 705001;
  fixture.fleet.power = 1_000_000;
  fixture.client.stop = () => { fixture.client.connected = false; };
  const send = fixture.client.sendWatch;
  fixture.client.sendWatch = (name, body, options) => {
    assert.equal(options.beforeSend(), true);
    return send(name, body);
  };
  const settings = settingsFromNative(tasks, { rounds: 1, everySeconds: 1 });
  Object.assign(settings.pirateHunt, fixture.settings.pirateHunt, { autoAdvance: id !== 'active-pirate' });
  if (id==='waiting-pirate') {
   const minute = Math.floor(((Date.now()/1000+28800)%86400)/60);
   Object.assign(settings.pirateHunt,{windowEnabled:true,startMinute:(minute+60)%1440,endMinute:(minute+120)%1440,
    fleetIds:['2远征船'],types:['2'],fuelBudget:1,petrolReserve:999999,minPowerPercent:500});
  }
  saveAutomationSettings(id, settings, { revision: 0 });
 }
 await bindConsoleFixtureGuests();
 const app = createConsole({ port: 0 }), origin = await app.listen();
 const api = async (id, route, body, expected = 200) => {
  const reply = await fetch(origin+'/api/'+route+'?account='+id, { signal: AbortSignal.timeout(5000),
    ...(body ? { method:'POST', body:JSON.stringify({ confirm: true, ...body }) } : {}) });
  const data = await reply.json();
  assert.equal(reply.status, expected, data.error);
  return data;
 };
 const idle = async predicate => {
  for (let i=0; i<100 && !predicate(); i++) await sleep(25);
  assert(predicate(), '未观察到预期任务状态');
 };
 try {
  for (const [id, fixture] of fixtures) {
   await api(id, 'loop');
   Object.assign(app.sessions.get(id), { player:fixture.player, client:fixture.client });
  }
  const finite = app.sessions.get('finite-pirate');
  await api(finite.id, 'loop/start', { rounds:1, everySeconds:1 });
  await finite.loop.job;
  await idle(() => !finite.pirateAdvance.view().running);
  assert.equal(finite.loop.completed, 1);
  assert.equal(fixtures.get(finite.id).client.writes.length, 1);
  assert.match(finite.pirateAdvance.view().reason, /挂机结束/);

  const active = app.sessions.get('active-pirate');
  const initial = await api(active.id, 'settings');
  await api(active.id, 'loop/control', { key:'pirateHunt.autoAdvance', enabled:true, revision:initial.revision });
  assert.equal(fixtures.get(active.id).client.writes.length, 0);
  await api(active.id, 'loop/start', { rounds:0, everySeconds:1 });
  await idle(() => fixtures.get(active.id).client.writes.length === 1);
  const advance = await api(active.id, 'pirates/advance');
  assert.equal(advance.source, 'loop');
  assert.match((await api(active.id, 'pirates/hunt')).reason, /挂机页关闭/);
  assert.match((await api(active.id, 'pirates/hunt', { targetKey:'旧目标', fleetKey:'旧队伍' },400)).error, /挂机页关闭/);
  assert.match((await api(active.id, 'pirates/advance/start', {},400)).error, /挂机页关闭/);
  assert.match((await api(active.id, 'pirates/advance/stop', {},400)).error, /挂机页关闭/);
  const latest = await api(active.id, 'settings');
  await api(active.id, 'loop/control', { key:'pirateHunt.autoAdvance', enabled:false, revision:latest.revision });
  await idle(() => !active.pirateAdvance.view().running);
  assert.equal(active.loop.running, true);
  assert.equal(fixtures.get(active.id).client.writes.length, 1);

  const recovered = app.sessions.get('repair-pirate');
  await api(recovered.id, 'loop/start', { rounds:0, everySeconds:1 });
  await idle(() => recovered.loop.pirateAdvanceStarted && !recovered.pirateAdvance.view().running);
  const ended = await api(recovered.id, 'pirates/advance');
  assert.equal(ended.autoActive, true);
  assert.equal(ended.manualBlock, '');
  assert.match(ended.reason, /舰队预留给战后维修/);
  assert.equal(repairing.client.writes.length, 0);
  repairReserved = false;
  reserveDispatch(repairing.client, 'maintenance', []);
  const recoveredQuote=(await api(recovered.id,'pirates/advance/options')).quote;
  assert.equal((await api(recovered.id, 'pirates/advance/start', {quote:recoveredQuote,fleetIds:['1远征船']})).source, 'manual');
  await idle(() => repairing.client.writes.length === 1);
  assert.equal(repairing.client.writes[0].name, 'ChallengePirateRequest');
  await api(recovered.id, 'pirates/advance/start', {}, 400);
  await api(recovered.id, 'pirates/advance/stop', {});
  await idle(() => !recovered.pirateAdvance.view().running);
  assert.equal((await api(recovered.id, 'settings')).settings.pirateHunt.autoAdvance, true);
  assert.equal(repairing.client.writes.length, 1);

  const waiting=app.sessions.get('waiting-pirate'), waitingFixture=fixtures.get(waiting.id);
  const savedAuto=(await api(waiting.id,'settings')).settings.pirateHunt;
  await api(waiting.id,'loop/start',{rounds:0,everySeconds:1});
  const waitingView=await api(waiting.id,'pirates/advance');
  assert.equal(waitingView.autoWaiting,true);
  assert.equal(waitingView.manualBlock,'');
  const available=await api(waiting.id,'pirates/advance/options');
  assert.deepEqual(available.fleets.filter(f=>!f.reason).map(f=>f.buildingId),['1远征船']);
  const manual={quote:available.quote,fleetIds:['1远征船'],types:['1'],maxLevel:3,fuelBudget:300};
  await api(waiting.id,'pirates/advance/start',{...manual,quote:{...manual.quote,cost:manual.quote.cost+1}},400);
  await api(waiting.id,'pirates/advance/start',{...manual,fuelBudget:1},400);
  assert.equal(waitingFixture.client.writes.length,0);
  assert.equal((await api(waiting.id,'pirates/advance/start',manual)).source,'manual');
  await idle(()=>waitingFixture.client.writes.length===1);
  assert.deepEqual(waitingFixture.client.writes[0].body.fleetBuildingIds,['1远征船']);
  await api(waiting.id,'pirates/advance/stop',{});
  await idle(()=>!waiting.pirateAdvance.view().running);
  assert.equal((await api(waiting.id,'pirates/advance')).autoWaiting,true);
  assert.deepEqual((await api(waiting.id,'settings')).settings.pirateHunt,savedAuto);

  const unknown = app.sessions.get('unknown-pirate');
  await api(unknown.id, 'loop/start', { rounds:3, everySeconds:1 });
  await unknown.loop.job;
  assert.equal(unknown.loop.completed, 3);
  assert.equal(fixtures.get(unknown.id).client.writes.length, 1);
  assert.equal(unknown.pirateAdvance.view().spent, 300);
  assert.match(unknown.pirateAdvance.view().reason, /未知/);
 } finally {
  const jobs = [...app.sessions.values()].map(session => session.loop.job).filter(Boolean);
  app.server.closeAllConnections();
  await app.close();
  await Promise.allSettled(jobs);
  delete process.env.CW_DATA_DIR;
 }
});
console.log('统一挂机/首杀/藏品专项 '+tests+'/'+tests+' 通过');
