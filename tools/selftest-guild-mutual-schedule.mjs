import assert from 'node:assert/strict';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {beijingDay, createUsageLedger, defaultSettings, validateSettings, saveAutomationSettings} from '../src/automation-settings.mjs';
import {configuredSingleGuildMutual, guildMutualTotals, manualGuildAidClaim, runGuildMutual} from '../src/guild-mutual.mjs';
import {activateUsageLedgerSQLite,prepareUsageLedgerSQLite} from '../src/usage-ledger-migration.mjs';
import {closeSQLiteUsageStorage} from '../src/usage-ledger-sqlite.mjs';
import {guildMutualAutomaticStatus, nextGuildMutualStart, readAutomaticGuildMutualPreview,
  serviceAutomaticGuildMutual, stopActiveGuildMutual} from '../src/guild-mutual-schedule.mjs';
import {guildMutualFixture} from './fixtures/guild-mutual.mjs';
import {createTestArtifactDirectory} from './test-artifacts.mjs';
import {runLoop} from '../src/loop.mjs';

const dir = createTestArtifactDirectory('guild-mutual-schedule');
let serial = 0;
function fixture(trigger = 'active', quantities = {}) {
  const f = guildMutualFixture(), settings = defaultSettings(), file = path.join(dir, ++serial + '.json');
  Object.assign(settings.guildMutual, {enabled:true, automationMode:'single', singleTrigger:trigger, singleStartMinute:600});
  Object.assign(settings.guildMutualOnce, {memberId:f.friend, itemId:'橡胶圈', giftCount:0, claimCount:2, ...quantities});
  const at = offset => {
    const time = Date.parse(beijingDay() + 'T10:00:00+08:00') + offset;
    f.client.serverClockOffsetMs = time - Date.now();
    for (const row of f.state.requests) {
      row.askTime = Math.floor(time/1000) - 5;
      row.endTime = Math.floor(time/1000) + 3600;
    }
    return time;
  };
  at(0);
  const reopen = () => createUsageLedger('role', {file, now:() => Date.now() + f.client.serverClockOffsetMs});
  const ledger = reopen(), ctx = {...f, ledger, enabled:() => f.client.connected};
  const run = (extra = {}, store = ledger) => serviceAutomaticGuildMutual({...ctx, ledger:store}, {getSettings:() => settings, ...extra});
  const view = (store = ledger) => guildMutualAutomaticStatus(store, f.player, f.client, settings);
  const requests = name => f.state.writes.filter(row => row.name === name);
  const assist = () => {
    for (const row of f.state.own) row.helper = {playerId:f.friend, nickname:'盟友'};
  };
  return {...f, ctx, settings, ledger, reopen, at, run, view, requests, assist};
}

let passed = 0;
async function check(name, test) {
  await test();
  passed++;
  console.log('通过：' + name);
}

await check('整批领取期间到达的第20份按实收计数，读失败重开SQLite后可核对且不重领', async () => {
  const f=fixture('active',{giftCount:0,claimCount:20});
  const file=path.join(dir,'receipt-race.json');
  fs.writeFileSync(file,JSON.stringify({version:1,accounts:{}}));
  prepareUsageLedgerSQLite(file); activateUsageLedgerSQLite(file);
  const reopen=()=>createUsageLedger('role',{file,now:()=>Date.now()+f.client.serverClockOffsetMs});
  try {
    const ledger=reopen(), expiry=Math.floor((Date.now()+f.client.serverClockOffsetMs)/1000)+86400;
    f.state.askUsed=20;
    f.state.own=Array.from({length:20},(_,i)=>({reqId:String(9100000000000000n+BigInt(i)),reqItemId:'橡胶圈',endTime:expiry}));
    const helper={playerId:f.friend,nickname:'盟友'};
    f.state.own.slice(0,19).forEach(row=>{row.helper=helper;});
    f.state.onClaim=()=>{
      f.state.own[19].helper=helper;
      f.state.onRead=name=>{if(name==='MyGuildAidRequest')throw Error('模拟领取回执之后断线');};
    };
    await f.run({},ledger);
    assert.equal(guildMutualTotals(ledger,f.player).received,20);
    assert.equal(f.view(ledger).received,20);
    assert.equal(ledger.snapshot().uncertain,1);
    closeSQLiteUsageStorage(file);
    f.state.onRead=null;
    const restored=reopen(), fresh=guildMutualFixture(f.state);
    fresh.client.serverClockOffsetMs=f.client.serverClockOffsetMs;
    await manualGuildAidClaim({...f.ctx,client:fresh.client,ledger:restored});
    const [record]=Object.values(restored.keyRecords({kinds:['guildAidClaim']}));
    assert.equal(record.confirmed,true);assert.equal(new Set(record.details.ids).size,20);
    assert.deepEqual(record.details.receiptItems,[['橡胶圈',20]]);
    const bill=restored.consumptionEvents({scope:'activity'}).find(row=>row.kind==='guildAidClaim' && row.phase==='confirmed').business;
    assert.deepEqual(bill.receivedItems,[{id:'橡胶圈',count:20}]);assert.equal(bill.quantity,20);
    assert.equal(new Set(bill.requestIds).size,20);
    assert.equal(f.requests('GotMyGuildAidRequest').length,1);
    assert.equal(f.view(restored).received,20);
  }finally{closeSQLiteUsageStorage(file);}
});

await check('求助满额且一条等待记录消失，回执只有19份时仍显示19份', async()=>{
  const f=fixture('active',{giftCount:0,claimCount:20});
  const expiry=Math.floor((Date.now()+f.client.serverClockOffsetMs)/1000)+86400;
  f.state.askUsed=20;
  f.state.own=Array.from({length:20},(_,i)=>({reqId:String(9100000000000000n+BigInt(i)),reqItemId:'橡胶圈',endTime:expiry,
    ...(i<19?{helper:{playerId:f.friend,nickname:'盟友'}}:{})}));
  f.state.onClaim=()=>{f.state.own.pop();};
  await f.run();
  assert.equal(guildMutualTotals(f.ledger,f.player).received,19);
  assert.equal(f.view().received,19);
  assert.equal(f.ledger.snapshot().uncertain,0,'没有额外到账的取消记录不能阻塞下一批领取');
  assert.equal(f.requests('GotMyGuildAidRequest').length,1);
});

await check('静默结算在原连接回读已就绪的编号，只发送一次', async()=>{
  const f=fixture(), expiry=Math.floor((Date.now()+f.client.serverClockOffsetMs)/1000)+3600;
  f.state.own=[{reqId:'9100000000000210',reqItemId:'橡胶圈',endTime:expiry,helper:{playerId:f.friend,nickname:'盟友'}}];
  f.state.failure='claimSilent';
  const result=await manualGuildAidClaim(f.ctx);
  assert.equal(result.count,1);assert.equal(result.ok,true);
  assert.equal(guildMutualTotals(f.ledger,f.player).received,1);
  assert.equal(f.requests('GotMyGuildAidRequest').length,1);
});

await check('追加设置可兼容旧配置，单一模式需要完整参数', () => {
  const settings = defaultSettings(), once = settings.guildMutualOnce;
  for (const key of ['publishMode','batchSize','scanSeconds','timeoutMinutes']) delete once[key];
  for (const key of ['automationMode','singleTrigger','singleStartMinute']) delete settings.guildMutual[key];
  const restored = validateSettings(settings);
  assert.equal(restored.guildMutual.automationMode,'mixed');
  assert.deepEqual([restored.guildMutualOnce.publishMode, restored.guildMutualOnce.scanSeconds, restored.guildMutualOnce.timeoutMinutes], ['full',3,30]);
  Object.assign(settings.guildMutual, {enabled:true, automationMode:'single'});
  assert.throws(() => validateSettings(settings), error => 'guildMutualOnce.memberId' in error.fields);
});

await check('主动按分钟唤醒，只读预览不登记，按日期防止重启重发', async () => {
  const f = fixture('active', {giftCount:3});
  const before = f.at(-30_000);
  const scheduled = nextGuildMutualStart(f.client, f.player, f.settings, f.ledger);
  assert.equal(scheduled + f.client.serverClockOffsetMs, before + 30_000);
  await f.run();
  assert.equal(f.state.writes.length,0);
  f.at(1_500);
  f.state.stock.橡胶圈 = 5;
  f.state.askUsed = 19;
  const preview = await readAutomaticGuildMutualPreview(f.ctx, f.settings);
  assert.equal(preview.actions[0].kind,'guildAidAsk');
  assert.equal(Object.keys(f.ledger.keyRecords()).length,0);
  await f.run();
  assert.deepEqual(f.state.writes.map(row=>row.name), ['GuildAidAskRequest', ...Array(3).fill('GuildAidHelpRequest')]);
  assert.deepEqual([f.view().sent, f.view().published, f.view().running], [3,1,true]);
  f.assist();
  f.at(5 * 60_000);
  const rebuilt = f.reopen();
  await f.run({}, rebuilt);
  assert.deepEqual([f.view(rebuilt).sent, f.view(rebuilt).received, f.view(rebuilt).published], [3,1,1]);
  assert.match(f.view(rebuilt).reason,/今日求助额度已用完/);
  const writes = f.state.writes.length;
  await f.run({}, f.reopen());
  assert.equal(f.state.writes.length,writes);
});

await check('错过预约分钟不补发，次日仍有检查时间', async () => {
  const f = fixture();
  f.at(60_500);
  const scheduled = nextGuildMutualStart(f.client, f.player, f.settings, f.ledger);
  assert.equal(beijingDay(scheduled + f.client.serverClockOffsetMs), beijingDay(Date.now() + f.client.serverClockOffsetMs + 86_400_000));
  await f.run();
  assert.equal(f.state.writes.length,0);
  assert.equal(f.view(),null);
});

await check('主动分批等待已发批次结清，之后按设定补发', async () => {
  const f = fixture('active', {claimCount:4, publishMode:'batch', batchSize:2});
  await f.run();
  assert.equal(f.state.askUsed,2);
  await f.run();
  assert.equal(f.state.askUsed,2);
  f.assist();
  await f.run();
  assert.equal(f.view().received,2);
  assert.equal(f.state.askUsed,4);
  f.assist();
  await f.run();
  assert.equal(f.view().received,4);
  assert.equal(f.view().running,false);
  assert.equal(f.requests('GuildAidAskRequest').length,4);
});

await check('主动一次性发起的求助失效后，不再自动发一批', async () => {
  const f = fixture();
  await f.run();
  assert.equal(f.state.askUsed,2);
  f.state.own.forEach(row => { row.endTime = 1; });
  await f.run();
  assert.equal(f.state.askUsed,2);
  assert.equal(f.view().running,false);
  assert.match(f.view().reason,/一次性/);
});

await check('被动按盟友和物品触发，同批 ID 在结束及重启后不会唤起', async () => {
  const f = fixture('passive', {giftCount:2});
  const original = f.state.requests.slice(0,3), started = [];
  const startPassive = (options, context) => started.push({options, context});
  f.state.requests = [
    {...original[0], asker:{...original[0].asker, playerId:f.other}},
    {...original[1], reqItemId:'木材'},
  ];
  await f.run({startPassive});
  assert.equal(started.length,0);
  f.state.requests.push(original[2], {...original[2], reqId:'9007199254799899'});
  f.state.stock.橡胶圈 = 0;
  const preview = await readAutomaticGuildMutualPreview(f.ctx, f.settings);
  assert.match(preview.notes[0],/被动触发/);
  assert.equal(f.view(),null);
  await f.run({startPassive});
  assert.equal(started.length,1);
  const task = started[0];
  assert.equal(task.options.scanSeconds,3);
  assert.equal(task.options.timeoutMinutes,30);
  assert.ok(task.context.deadline > Date.now() + 29 * 60_000);
  await f.run({startPassive,manualRunning:() => true});
  assert.equal(started.length,1);
  task.context.singleRun.finish('本次互助扫描超时，已停止', 'timeout');
  await f.run({startPassive}, f.reopen());
  assert.equal(started.length,1);
  f.state.requests.push({...original[2], reqId:'9007199254799898'});
  await f.run({startPassive}, f.reopen());
  assert.equal(started.length,2);
  f.settings.guildMutual.automationMode = 'mixed';
  assert.equal(started[1].context.enabled(),false);
  assert.equal(f.state.writes.length,0);
});

await check('被动互助有库存先赠送，没库存先求助；只读预览与执行顺序一致', async () => {
  for (const stock of [1, 0]) {
    const f = fixture('passive', {giftCount:1, claimCount:1});
    f.state.stock.橡胶圈 = stock;
    const preview = await readAutomaticGuildMutualPreview(f.ctx, f.settings);
    assert.equal(preview.actions[0]?.kind, stock ? 'guildAidGift' : 'guildAidAsk');
    assert.equal(f.state.writes.length, 0);
    let task;
    await f.run({startPassive:(options, context) => { task = {options, context}; }});
    assert.ok(task);
    let waits = 0;
    const result = await runGuildMutual(task.context, task.options, {wait:async () => {
      assert(++waits <= 4, '本次互赠应在已核对的赠送和回赠后结束');
      f.assist();
    }});
    assert.deepEqual(f.state.writes.map(row=>row.name), stock
      ? ['GuildAidHelpRequest','GuildAidAskRequest','GotMyGuildAidRequest']
      : ['GuildAidAskRequest','GotMyGuildAidRequest','GuildAidHelpRequest']);
    assert.deepEqual([result.sent,result.published,result.received], [1,1,1]);
  }
});

await check('主动运行可中止，当日禁止重新发起', async () => {
  const f = fixture();
  await f.run();
  stopActiveGuildMutual(f.ledger, f.player, f.client, '本次已停止');
  await f.run();
  assert.equal(f.view().status,'stopped');
  assert.equal(f.state.askUsed,2);
});

await check('高频间隔读取配置，超时终止扫描，排队超时不会发请求', async () => {
  const f = fixture('active', {giftCount:1, claimCount:0, scanSeconds:7});
  const options = configuredSingleGuildMutual(f.config, f.player, f.settings.guildMutualOnce);
  f.state.requests = [];
  const waits = [];
  const result = await runGuildMutual({...f.ctx, deadline:Date.now()+100}, options, {wait:async (ms, value, args) => {
    waits.push(ms);
    await sleep(300, value, args);
  }});
  assert.deepEqual(waits,[7000]);
  assert.equal(result.timedOut,true);
  const queued = await runGuildMutual({...f.ctx, deadline:Date.now()+15, schedule:async work => {
    await sleep(45);
    return work();
  }}, options);
  await sleep(50);
  assert.equal(queued.timedOut,true);
  assert.equal(f.state.writes.length,0);
});

await check('实际挂机等待期间按预约时刻唤醒，不等下一轮', async () => {
  const f = fixture('active', {claimCount:1});
  f.client.setMaxListeners(30);
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  try {
    const scheduled = f.at(-5_000) + 5_000;
    Object.assign(f.settings.loop, {tasks:false, dailies:false, world:false, heroes:false});
    const sendWatch = f.client.sendWatch;
    const started = [];
    f.client.sendWatch = async (name, ...args) => {
      if (name === 'GuildAidAskRequest') started.push(Date.now()+f.client.serverClockOffsetMs);
      return sendWatch(name, ...args);
    };
    await runLoop(f.client, f.protocol, {player:f.player, config:f.config, usageLedger:f.ledger,
      getSettings:() => f.settings, isEnabled:() => false, allowMutate:true, rounds:2, everyMs:20_000,
      sleep:async ms => {now += Math.max(1, ms);}});
    assert.deepEqual(started,[scheduled]);
    assert.equal(f.view().published,1);
  } finally { Date.now = originalNow; }
});

await check('控制台挂机触发被动任务并显示该次结果', async () => {
  const f = fixture('passive', {giftCount:1, claimCount:0});
  const id = 'mutual-passive-http';
  const dataDir = process.env.CW_DATA_DIR = createTestArtifactDirectory('mutual-passive-http');
  fs.writeFileSync(path.join(dataDir,'accounts.json'), JSON.stringify({version:1, activeId:id, accounts:[{
    id, label:'离线被动互助', url:'ws://127.0.0.1:1', login:{}, automation:{enabled:false, paused:true},
  }]}));
  Object.assign(f.settings.loop,{tasks:false,dailies:false,world:false,heroes:false});
  saveAutomationSettings(id, f.settings, {revision:0});
  f.client.setMaxListeners(30);
  const {createConsole} = await import('../src/server.mjs');
  await bindConsoleFixtureGuests();
  const app = createConsole({port:0});
  await app.listen();
  const url = 'http://127.0.0.1:' + app.server.address().port;
  try {
    await fetch(url + '/api/settings');
    Object.assign(app.sessions.get(id), {client:f.client, player:f.player, paused:false});
    const start = await fetch(url + '/api/loop/start', {method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({confirm:true, rounds:1, everySeconds:1})});
    assert.equal(start.status,200);
    let state;
    for (let index=0; index<40; index++) {
      state = await fetch(url + '/api/guild/mutual').then(response=>response.json());
      if (state.automatic?.status === 'done') break;
      await sleep(50);
    }
    assert.equal(state.automatic?.trigger,'passive');
    assert.equal(state.automatic?.status,'done');
    assert.equal(state.automatic?.sent,1);
    assert.equal(state.lastResult?.source,'passive');
    assert.deepEqual(f.state.writes.map(row=>row.name), ['GuildAidHelpRequest']);
  } finally {
    app.server.closeAllConnections();
    await app.close();
  }
});

console.log(passed + ' 组常驻调度与超时专项通过');
