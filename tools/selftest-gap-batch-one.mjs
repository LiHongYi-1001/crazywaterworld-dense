import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {defaultSettings,validateSettings,createUsageLedger,exportAutomationSettings,importAutomationSettings} from '../src/automation-settings.mjs';
import {runAntiqueTicketRecruit} from '../src/antique-ticket-recruit.mjs';
import {createReconnectController} from '../src/reconnect.mjs';
import {runLinkage} from '../src/activities.mjs';
import {planGuildShipBoard,readGuildShipPreview,runGuildShipAutomation} from '../src/guild-ship.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-gap1-'));
let count=0;const test=async(name,fn)=>{await fn();count++;console.log('通过：'+name);};
try {
await test('旧配置导入保留原阈值',()=>{
 const old=exportAutomationSettings(defaultSettings());delete old.settings.antiqueTickets;delete old.settings.reconnect;delete old.settings.eventActions.keepTribute;
 for(const k of ['perTypeJelly','minRedJelly','minOrangeJelly','minPurpleJelly'])delete old.settings.guildShip[k];old.settings.guildShip.minJelly=31;
 const s=importAutomationSettings(old);assert.equal(s.guildShip.minJelly,31);assert.equal(s.guildShip.perTypeJelly,false);assert.equal(s.antiqueTickets.enabled,false);
 assert.throws(()=>validateSettings({...defaultSettings(),antiqueTickets:{enabled:true,keepTickets:-1,dailyLimit:3}}));
});
await test('分船型阈值与旧阈值独立',()=>{
 const ship=(rank,n)=>({rank,shipId:rank,name:'船',state:'备货中',boardable:true,mine:false,free:[{order:[{id:'木板',num:1}]}],reward:[{id:'水姆币',num:n}]});
 const pref={...defaultSettings().guildShip,enabled:true,redShipWaitMinutes:0},view={ships:[ship(1,14)],now:1};
 assert.equal(planGuildShipBoard(view,[['木板',1]],pref).kind,'board');pref.perTypeJelly=true;
 assert.equal(planGuildShipBoard(view,[['木板',1]],pref).kind,'wait');view.ships=[ship(1,15)];assert.equal(planGuildShipBoard(view,[['木板',1]],pref).kind,'board');
 view.ships=[ship(2,44)];assert.equal(planGuildShipBoard(view,[['木板',1]],pref).kind,'wait');view.ships=[ship(3,60)];assert.equal(planGuildShipBoard(view,[['木板',1]],pref).kind,'board');
});
await test('商船按已乘船到港为下一波留1位，初始可兜底一船且不猜候选航程',()=>{
 const now=1000,pref={...defaultSettings().guildShip,enabled:true,reserveRedSeat:true,redShipWaitMinutes:0,redReserveBeforeMinutes:180,redArrivalBufferSeconds:30},base={shipId:1,rank:2,name:'中船',mine:false,state:'备货中',boardable:true,free:[{crewId:1,order:[{id:'木板',num:1}]}],reward:[]},mine={...base,shipId:2,mine:true,state:'航行中',boardable:false,sailAt:now+1000,free:[]},view={now,ships:[base,mine]},bag=[['木板',5]],wave={at:now+600};
 assert.equal(planGuildShipBoard(view,bag,pref,0,2,wave).kind,'wait');mine.sailAt=now+570;assert.equal(planGuildShipBoard(view,bag,pref,0,2,wave).kind,'board');mine.sailAt=now+571;assert.equal(planGuildShipBoard(view,bag,pref,0,2,wave).kind,'wait');mine.sailAt=0;assert.equal(planGuildShipBoard(view,bag,pref,0,2,wave).kind,'wait');view.ships=[base];assert.equal(planGuildShipBoard(view,bag,pref,0,2,wave).kind,'board');view.ships=[base,mine];base.rank=3;assert.equal(planGuildShipBoard(view,bag,pref,0,2,wave).kind,'board');base.rank=2;pref.reserveRedSeat=false;assert.equal(planGuildShipBoard(view,bag,pref,0,2,wave).kind,'board');
});
await test('商船名额包含本人船长和ownRun，64位身份不舍入，已到港航次不继续占位',async()=>{
 const id='9007199254740993',wire={low:1,high:2097152,unsigned:false},now=Math.floor(Date.now()/1000),pref={...defaultSettings().guildShip,enabled:true},reply={period:1,ship:[{shipId:1,type:3,leader:{playerId:wire,nickname:'测试船长'},cabin:[],mvEndTime:0}],ownRun:[{shipId:2,type:2,cabin:[],mvEndTime:now+600}]},ledger=createUsageLedger('ship-identity',{file:path.join(dir,'ship-identity.json')}),client={request:async name=>name==='GuildShipRequest'?reply:{items:[]}};
 let preview=await readGuildShipPreview(client,null,{playerId:id},{guildShip:pref},ledger);assert.equal(preview.view.ships.filter(s=>s.mine).length,2);reply.ownRun[0].mvEndTime=now-1;preview=await readGuildShipPreview(client,null,{playerId:id},{guildShip:pref},ledger);assert.equal(preview.view.ships.filter(s=>s.mine).length,1);
});
await test('商船分型预览解释淘汰原因且不更新账本，读取门撤销不会占舱',async()=>{
 let pref={...defaultSettings().guildShip,enabled:true,perTypeJelly:true,mode:'always'},attempts=0,writes=0;
 const now=Math.floor(Date.now()/1000),reply={period:1,ship:[{shipId:1,type:3,state:1,leader:{playerId:'456'},preparedEndTime:now+120,cabin:[{crewId:1,order:[{id:'木板',num:1}]}],reward:{asset:[{id:'水姆币',num:59}]}}]},ledger=createUsageLedger('ship-preview',{file:path.join(dir,'ship-preview.json')});
 const client={connected:true,request:async name=>name==='GuildShipRequest'?reply:name==='AllItemRequest'?{items:[{itemId:'木板',num:3}]}:assert.fail(name),sendWatch:async(name,body,opts)=>{attempts++;pref={...pref};opts.beforeSend();writes++;}};
 const view=await readGuildShipPreview(client,null,{playerId:'123'},{guildShip:pref},ledger);assert.equal(view.actions.length,0);assert.ok(view.notes.some(n=>/门槛 60/.test(n)));assert.deepEqual(ledger.keyRecords(),{});
 reply.ship[0].reward.asset[0].num=60;await runGuildShipAutomation(client,null,{player:{playerId:'123'},settings:pref,getSettings:()=>pref,ledger,enabled:()=>true,label:'测试商船',report:()=>{}});assert.equal(attempts,1);assert.equal(writes,0);assert.deepEqual(ledger.keyRecords(),{});
});
const config={tables:{ModuleOpenCfg:{data:[{moduleId:'藏品',playerLevel:10}]},ItemCfg:{data:[{id:'藏品券'}]}}};
for(const scenario of ['normal','zero','keep','unknown','cancel','locked'])await test('藏品券：'+scenario,async()=>{
 let settings=defaultSettings(),times=0,balance=3,writes=0;Object.assign(settings.antiqueTickets,{enabled:true,keepTickets:2,dailyLimit:1});
 if(scenario==='zero')settings.antiqueTickets.dailyLimit=0;if(scenario==='keep')settings.antiqueTickets.keepTickets=3;
 const client={connected:true,async request(n,b,r,t,o){
   if(n==='RecruitInfoRequest')return{antique:{recruitTimes:times}};
   if(n==='AllItemRequest')return{items:[{itemId:'藏品券',num:balance}]};assert.equal(n,'AntiqueRecruitRequest');
   if(scenario==='cancel')settings=structuredClone(settings);
   if(o?.beforeSend&&!o.beforeSend())throw Object.assign(Error('未发'),{notSent:true});
   writes++;if(scenario==='unknown')throw Error('网络中断');balance--;times++;return{recruitData:{recruitTimes:times}};
 }};
 const ledger=createUsageLedger(scenario,{file:path.join(dir,scenario+'.json')});
 const ctx={player:{level:scenario==='locked'?1:20},getSettings:()=>settings,ledger,enabled:()=>true,report:()=>{}};
 await runAntiqueTicketRecruit(client,config,ctx);if(scenario!=='cancel')await runAntiqueTicketRecruit(client,config,ctx);
 assert.equal(writes,['normal','unknown','zero'].includes(scenario)?1:0);assert.equal(ledger.snapshot().counters.antiqueTickets??0,['normal','unknown','zero'].includes(scenario)?1:0);
 if(scenario==='unknown')assert.equal(ledger.snapshot().uncertain,1);
});
await test('法旨保留边界与优先续局',async()=>{
 const now=Math.floor(Date.now()/1000);let starts=0,guesses=0,session=null,stock=2;
 const client={festivals:[{activityId:1,startTime:now-10,endTime:now+100,subActivity:[{subActivityType:29}]}],async request(n,b,r,t,o){
  if(n==='EdictInfoRequest')return{session,cost:{id:'活动26捞尸人_入场券',num:1}};
  if(n==='AllItemRequest')return{items:[{itemId:'活动26捞尸人_入场券',num:stock}]};
  if(n==='EdictStartRequest'){starts++;return{session:{rune:[1,2,3,4]}};}
  if(n==='EdictGuessRequest'){assert(o.beforeSend());guesses++;return{success:true,score:1,patience:1};}throw Error(n);
 }};const pref=defaultSettings();pref.eventActions.keepTribute=2;
 await runLinkage(client,{tables:{}},k=>k==='edict',()=>{},()=>pref);assert.equal(starts,0);
 session={rune:[1,2,3,4]};await runLinkage(client,{tables:{}},k=>k==='edict',()=>{},()=>pref);assert.equal(guesses,1);
 session=null;stock=3;await runLinkage(client,{tables:{}},k=>k==='edict',()=>{},()=>pref);assert.equal(starts,1);
});
await test('驱邪除祟只处理本期场上目标，确认击退并按累计领档',async()=>{
 const now=Math.floor(Date.now()/1000),requests=[],reports=[];
 const sub={subActivityType:30,openTime:now-10,closeTime:now+100};
 const state={killTotal:4,claimed:0,todayKill:2,alive:0};
 const client={festivals:[{activityId:1,startTime:now-10,endTime:now+100,subActivity:[sub]}],async request(name,body,response,timeout,{beforeSend}){
  assert(beforeSend());requests.push(name);
  if(name==='EvilExpelInfoRequest')return {...state};
  if(name==='EvilExpelKillRequest'){state.alive--;state.killTotal++;state.todayKill++;return {...state};}
  if(name==='EvilExpelClaimRequest'){state.claimed=5;return {...state};}
  throw Error(name);
 }};
 const config={tables:{LinkageLSREvilExpelTotalRewardCfg:{data:[{totalCount:5}]}}};
 const run=()=>runLinkage(client,config,key=>key==='evilExpel',entry=>reports.push(entry));
 await run();assert.deepEqual(requests,['EvilExpelInfoRequest']);assert.match(reports[0].reason,/场上暂无邪祟/);
 state.alive=1;requests.length=0;await run();
 assert.deepEqual(requests,['EvilExpelInfoRequest','EvilExpelKillRequest','EvilExpelClaimRequest']);
 assert(reports.every(entry=>entry.taskKey==='evilExpel'));assert.equal(reports.filter(entry=>entry.ok).length,2);
 sub.closeTime=now-1;requests.length=0;await run();assert.deepEqual(requests,[]);
});
await test('重连取消、顶号让位及有限重试',async()=>{
 const timers=[];let active=true,connects=0;const pref={enabled:true,intervalMinutes:1,maxAttempts:2,reclaimAfterKick:false};
 const c=createReconnectController({getSettings:()=>pref,allowed:()=>active,connect:async()=>{connects++;throw Error('离线')},report:()=>{},setTimer:f=>{timers.push(f);return timers.length},clearTimer:()=>{},random:()=>0});
 c.schedule('kicked');assert.equal(timers.length,0);c.schedule();c.cancel();await timers.shift()();assert.equal(connects,0);
 c.schedule();await timers.shift()();await timers.shift()();assert.equal(connects,2);assert.equal(timers.length,0);assert.equal(c.view().pending,false);
 c.schedule();active=false;await timers.shift()();assert.equal(connects,2);
});
await test('认证被明确拒绝后停止重连，不把凭据错误当普通网络反复重试',async()=>{const timers=[],reports=[];let calls=0;const c=createReconnectController({getSettings:()=>({enabled:true,intervalMinutes:1,maxAttempts:5,reclaimAfterKick:false}),allowed:()=>true,connect:async()=>{calls++;throw Object.assign(Error('认证被拒绝'),{loginResponse:{result:1}});},report:t=>reports.push(t),setTimer:f=>{timers.push(f);return 1;},clearTimer:()=>{},random:()=>0});c.schedule('network');await timers.shift()();assert.equal(calls,1);assert.equal(timers.length,0);assert.equal(c.view().pending,false);assert.equal(c.view().kind,'rejected');assert.match(reports.at(-1),/停止自动重连/);});
await test('旧连接设置保留分钟和顶号授权，缺少新字段可导入', () => {
  const settings = defaultSettings();
  const original = { enabled: true, intervalMinutes: 7, maxAttempts: 3, reclaimAfterKick: true };
  settings.reconnect = original;
  const validated = validateSettings(settings).reconnect;
  for (const [key, value] of Object.entries(original)) assert.equal(validated[key], value);
  assert.equal(validated.intervalSeconds, 0);
  assert.equal(validated.jitterSeconds, -1);
  assert.equal(validated.windowEnabled, false);
  const document = exportAutomationSettings(defaultSettings());
  document.settings.reconnect = original;
  assert.deepEqual(importAutomationSettings(document).reconnect, validated);
  settings.reconnect = { ...validated, startMinute: 1440 };
  assert.throws(() => validateSettings(settings), /0–1439/);
});
await test('秒级等待按北京时间跨午夜退避，抖动不改变授权和重试次数', async () => {
  const pref = { ...defaultSettings().reconnect, enabled: true, maxAttempts: 3,
    intervalSeconds: 30, jitterSeconds: 4, windowEnabled: true, startMinute: 23 * 60, endMinute: 2 * 60, windowIntervalSeconds: 10 };
  const timers = new Map();
  let clock = Date.parse('2026-11-13T23:00:00+08:00'), sample = 0, attempts = 0;
  const controller = createReconnectController({ getSettings: () => pref, allowed: () => true, now: () => clock, random: () => sample,
    connect: async () => { attempts++; throw Error('离线样本'); }, report: () => {},
    setTimer(fn, delay) { const id = Symbol(); timers.set(id, { fn, delay }); return id; }, clearTimer: id => timers.delete(id) });
  const expectTimer = delay => {
    assert.equal(timers.size, 1);
    const [[id, timer]] = timers;
    assert.equal(timer.delay, delay);
    assert.equal(controller.view().nextAt, clock + delay);
    timers.delete(id);
    return timer.fn;
  };
  assert.equal(await controller.schedule('kicked'), false);
  assert.equal(timers.size, 0);
  pref.reclaimAfterKick = true;
  const result = controller.schedule('kicked');
  const first = expectTimer(6000);
  clock = Date.parse('2026-11-14T00:30:00+08:00');
  sample = 1;
  await first();
  const second = expectTimer(24000);
  clock = Date.parse('2026-11-14T02:00:00+08:00');
  sample = .5;
  await second();
  await expectTimer(120000)();
  assert.equal(await result, false);
  assert.equal(attempts, 3);
  assert.equal(timers.size, 0);
  assert.equal(controller.view().nextAt, null);
});
await test('旧百分比抖动照常生效，新的抖动为零或下限 1 秒，迟到定时器不清空新时间', async () => {
  const pref = { enabled: true, intervalMinutes: 2, maxAttempts: 2 };
  const timers = [];
  let sample = .5, attempts = 0;
  const controller = createReconnectController({ getSettings: () => pref, allowed: () => true, now: () => 1000, random: () => sample,
    connect: async () => { attempts++; return true; }, report: () => {}, setTimer(fn, delay) { timers.push({ fn, delay }); }, clearTimer: () => {} });
  const old = controller.schedule();
  assert.equal(timers[0].delay, 123000);
  Object.assign(pref, { intervalSeconds: 12, jitterSeconds: 0 });
  const second = controller.schedule();
  assert.equal(await old, false);
  assert.equal(timers[1].delay, 12000);
  await timers[0].fn();
  assert.equal(controller.view().nextAt, 13000);
  Object.assign(pref, { intervalSeconds: 1, jitterSeconds: 10 });
  sample = 0;
  const third = controller.schedule();
  assert.equal(await second, false);
  assert.equal(timers[2].delay, 1000);
  await timers[2].fn();
  assert.equal(await third, true);
  assert.equal(attempts, 1);
});
await test('保存重连策略沿用已等待时间和重试次数，关掉恢复立即取消旧定时器', async () => {
  const pref = { ...defaultSettings().reconnect, enabled: true, intervalSeconds: 60, jitterSeconds: 0 };
  const scheduled = [];
  let time = 1000, calls = 0;
  const controller = createReconnectController({ getSettings: () => pref, allowed: () => true, now: () => time,
    connect: async () => { calls++; throw Error('测试断线'); }, report() {},
    setTimer(fn, delay) { scheduled.push({ fn, delay }); return scheduled.length; }, clearTimer() {} });
  const done = controller.schedule();
  time += 20000;
  pref.intervalSeconds = 30;
  controller.refresh();
  assert.equal(scheduled.at(-1).delay, 10000);
  assert.equal(controller.view().nextAt, 31000);
  await scheduled[0].fn();
  assert.equal(calls, 0);
  time = 31000;
  await scheduled[1].fn();
  assert.equal(controller.view().attempt, 1);
  assert.equal(scheduled[2].delay, 60000);
  pref.enabled = false;
  controller.refresh();
  assert.equal(await done, false);
  await scheduled[2].fn();
  assert.equal(calls, 1);
  assert.equal(controller.view().nextAt, null);
});
console.log('第一批专项：'+count+'组通过');
} finally {fs.rmSync(dir,{recursive:true,force:true});}
