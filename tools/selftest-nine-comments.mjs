// 九条批注新增行为的受控验证，不读取真实账号，不连接真实游戏。
import assert from 'node:assert/strict';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { loadProtocol } from '../src/proto.mjs';
import { defaultSettings, validateSettings, importAutomationSettings, createUsageLedger } from '../src/automation-settings.mjs';
import { readWorldOnlineReward, claimWorldOnlineReward } from '../src/world-online-rewards.mjs';
import { runTrialStages, createTrialTask } from '../src/trials.mjs';
import { bindChallengePacing, createChallengePacing } from '../src/battle-pacing.mjs';
import { classifyLog,LOG_CATEGORIES,LOG_GROUPS,LOG_MENU,LOG_SECTIONS,shouldJournalStep,isRoutineJournalRecord } from '../src/log-categories.mjs';
import { consoleMenu } from '../src/menu-navigation.mjs';
import { shopCatalog } from '../src/shop-types.mjs';
import { runLoop } from '../src/loop.mjs';
import { resolveLogFeature } from '../src/log-features.mjs';
import { warForgeFixture } from './fixtures/war-forge.mjs';
import { createTestArtifactDirectory } from './test-artifacts.mjs';
const protocol = loadProtocol();
const parent = createTestArtifactDirectory('nine-comments-tests');
const directory = fs.mkdtempSync(path.join(parent, 'run-'));
process.env.CW_DATA_DIR = directory;
let serial = 0;
const results = [];
const check = async (name, run) => { try { await run(); results.push({ name, passed: true }); console.log('通过：' + name); } catch (error) { results.push({ name, passed: false, error: error.stack }); console.error('失败：' + name + '\n' + error.stack); } };
function onlineFixture() {
  const now = Math.floor(Date.now() / 1000), file = path.join(directory, `usage-${serial++}.json`);
  const state = { startTime: now - 120, endTime: now + 3600, num: 0, updateTime: now - 10, fail: '', duplicate: false, reads: 0, writes: 0 };
  const player = { level: 37, worldId: '1001001', playerId: '9007199254740993' };
  const config = { tables: { ModuleOpenCfg: { data: [{ moduleId: '世界', playerLevel: 16 }] }, WorldOnlineRwdCfg: { data: [{ stage: 1, seconds: 1 }, { stage: 2, seconds: 60 }, { stage: 3, seconds: 120 }] } } };
  const client = { connected: true, serverClockOffsetMs: 0, onRead: null,
    async request(name) { state.reads++; await client.onRead?.(name);
      if (state.fail === 'read') throw new Error('模拟断线');
      const value = name === 'WarDeclarationRequest' ? { declarations: [], startTime: state.startTime, endTime: state.endTime } : { counters: [ { type: 'DAILY_WORLD_ONLINE_RWD', num: state.num, updateTime: state.updateTime }, ...(state.duplicate ? [{ type: 'DAILY_WORLD_ONLINE_RWD', num: 0, updateTime: 0 }] : [])] };
      const t = protocol[name.replace(/Request$/, 'Response')]; return t.decode(t.encode(value).finish());
    },
    async sendWatch(name) { assert.equal(name, 'GotWorldOnlineRwdRequest'); state.writes++;
      if (state.fail === 'unknown') throw new Error('模拟结果未知');
      if (state.fail === 'reject') throw Object.assign(new Error('模拟明确拒绝'), { prompt: {}, request: name });
      if (state.fail !== 'stale') { state.num++; state.updateTime = Math.floor((Date.now() + client.serverClockOffsetMs) / 1000); }
    },
  };
  const ledger = createUsageLedger('online-qa', { file });
  return { state, player, config, client, ledger, file, run: options => claimWorldOnlineReward(client, config, player, { ledger, ...options }) };
}
function trialFixture() {
  const player = { level: 37 }, state = { passed: 0, outcomes: [], calls: [], badReply: false, afterUnknown: false };
  const config = { tables: { TrialRaidCfg: { data: [{ raidId: 1, title: '英雄经验副本' }] }, TrialRaidStageCfg: { data: [1, 2, 3].map(n => ({ raidId: 1, stageId: 1000 + n, stageLevel: n, openLevel: 16 })) } } };
  const client = { connected: true, onRead: null, stop() { this.connected = false; }, async request(name, body) {
    await client.onRead?.(name);
    if (name === 'TrialRaidInfoRequest') { if (state.afterUnknown && state.calls.length) throw new Error('战后状态读取失败'); const value = { raid: { raidId: 1, passedStage: state.passed, buySweepTimes: 0, sweepTimes: 0 } }; return protocol.TrialRaidInfoResponse.decode(protocol.TrialRaidInfoResponse.encode(value).finish()); }
    assert.equal(name, 'TrialRaidChallengeRequest'); state.calls.push(body.stageId);
    if (state.outcomes.shift() ?? true) state.passed = body.stageId;
    const reply = { raidId: 1, stageId: state.badReply ? 999 : body.stageId };
    return protocol.TrialRaidChallengeResponse.decode(protocol.TrialRaidChallengeResponse.encode(reply).finish());
  } };
  let now = 0;
  bindChallengePacing(client, createChallengePacing({ now: () => now, wait: async ms => { now += ms; } }));
  return { player, state, config, client, run: options => runTrialStages(client, player, config, 1, options) };
}
try {
  await check('旧设置兼容，新增在线开关默认关闭，原值保留', () => {
    const old = validateSettings(defaultSettings()); delete old.schedule.worldOnlineRewards;
    const loaded = importAutomationSettings({ format: 'crazywaterword-automation', version: 1, settings: old });
    assert.equal(loaded.schedule.worldOnlineRewards, false); delete loaded.schedule.worldOnlineRewards; assert.deepEqual(loaded, old);
  });
  await check('在线奖励只读不领取，逐档计时并确认服务端计数', async () => {
    const f = onlineFixture(); assert.equal((await readWorldOnlineReward(f.client, f.config, f.player)).ready, true); assert.equal(f.state.writes, 0);
    assert.equal((await f.run()).ok, true); assert.equal(f.state.writes, 1); assert.equal((await f.run()).skipped, true);
    f.client.serverClockOffsetMs = 61000; assert.equal((await f.run()).ok, true); assert.equal(f.state.writes, 2);
  });
  await check('时段外、计时未满、档位已满、异常计数均不领取', async () => {
    for (const kind of ['early','late','waiting','full','bad','duplicate']) { const f = onlineFixture(), now = Math.floor(Date.now()/1000);
      if (kind === 'early') f.state.startTime = now + 60;
      if (kind === 'late') f.state.endTime = now - 1;
      if (kind === 'waiting') { f.state.num = 1; f.state.updateTime = now; }
      if (kind === 'full') f.state.num = 3;
      if (kind === 'bad') f.state.num = '-1';
      if (kind === 'duplicate') f.state.duplicate = true;
      assert.equal((await f.run()).skipped, true, kind); assert.equal(f.state.writes, 0);
    }
  });
  await check('在线领取前暂停、时段结束或身份变化都取消', async () => {
    for (const mode of ['paused','ended','identity']) { const f = onlineFixture(); let enabled = true, n = 0;
      f.client.onRead = name => { if (name === 'CounterInfoRequest' && ++n === 2) { if (mode === 'paused') enabled = false; if (mode === 'ended') f.state.endTime = Math.floor(Date.now()/1000)-1; if (mode === 'identity') f.player.playerId = '9007199254740995'; } };
      await f.run({ enabled: () => enabled }); assert.equal(f.state.writes, 0, mode);
    }
  });
  await check('未知在线领取跨重建不重发，后续计数可确认', async () => {
    const f = onlineFixture(); f.state.fail = 'unknown'; assert.equal((await f.run()).pending, true);
    await f.run({ ledger: createUsageLedger('online-qa', { file: f.file }) }); assert.equal(f.state.writes, 1);
    f.state.fail = ''; f.state.num = 1; f.state.updateTime = Math.floor(Date.now()/1000); await f.run();
    assert.equal(Object.values(f.ledger.keyRecords())[0].confirmed, true);
  });
  await check('空结果不报领取成功，明确拒绝才释放领取记录', async () => {
    const f = onlineFixture(); f.state.fail = 'stale'; assert.equal((await f.run()).pending, true); await f.run(); assert.equal(f.state.writes, 1);
    const g = onlineFixture(); g.state.fail = 'reject'; await g.run(); assert.equal(Object.keys(g.ledger.keyRecords()).length, 0); g.state.fail = ''; assert.equal((await g.run()).ok, true);
  });
  await check('并发领取只发送一次，关闭开关不读取或领取', async () => {
    const f = onlineFixture(); await f.run({ enabled: () => false }); assert.equal(f.state.reads, 0);
    await Promise.all([f.run(), f.run()]); assert.equal(f.state.writes, 1);
  });
  await check('在线奖励已接入真实协议的整轮挂机入口', async () => {
    const f=warForgeFixture(), s=defaultSettings(), now=Math.floor(Date.now()/1000); let claimed=0;
    for(const key of Object.keys(s.schedule))s.schedule[key]=key==='worldOnlineRewards';
    Object.assign(s.loop,{world:false,tasks:false,dailies:false,heroes:false});s.dailies.enabled=false;s.resident.rewards=false;
    f.config.tables.WorldOnlineRwdCfg={data:[{stage:1,seconds:1}]};const read=f.client.request;
    f.client.request=async(name,...args)=>name==='CounterInfoRequest'?protocol.CounterInfoResponse.decode(protocol.CounterInfoResponse.encode({counters:[{type:'DAILY_WORLD_ONLINE_RWD',num:claimed,updateTime:now-10}]}).finish()):read(name,...args);
    f.client.sendWatch=async name=>{assert.equal(name,'GotWorldOnlineRwdRequest');claimed++;};
    await runLoop(f.client,protocol,{config:f.config,player:f.player,allowMutate:true,rounds:1,everyMs:0,getSettings:()=>s,isEnabled:key=>key==='worldOnlineRewards',usageLedger:createUsageLedger('loop-qa',{file:path.join(directory,'loop-ledger.json')})});assert.equal(claimed,1);
  });
  await check('试炼连续通关，以实际进度前进至全通', async () => {
    const f = trialFixture(); const result = await f.run(); assert.equal(result.wins, 3); assert.deepEqual(f.state.calls,[1001,1002,1003]);
  });
  await check('试炼同关连续失败计数，过关后清零', async () => {
    const f = trialFixture(); f.state.outcomes = [false,true,false,false]; const r = await f.run({ maxFailures: 2 });
    assert.equal(r.wins,1); assert.equal(r.failures,2); assert.deepEqual(f.state.calls,[1001,1001,1002,1002]);
  });
  await check('试炼等级门控、异常输入、未知回包不重试', async () => {
    const f = trialFixture(); f.player.level=10; await f.run(); assert.equal(f.state.calls.length,0);
    await assert.rejects(f.run({maxFailures:-1}),/失败上限/);
    for(const kind of ['badReply','afterUnknown']) {const g=trialFixture();g.state[kind]=true;await assert.rejects(g.run());assert.equal(g.state.calls.length,1);}
  });
  await check('试炼读状态期间暂停与等待期间停止不再战斗', async () => {
    const f=trialFixture();let enabled=true;f.client.onRead=()=>{enabled=false};await assert.rejects(f.run({enabled:()=>enabled}));assert.equal(f.state.calls.length,0);
    const g=trialFixture(),controller=new AbortController();await assert.rejects(g.run({signal:controller.signal,wait:async()=>controller.abort(new Error('停止'))}));assert.equal(g.state.calls.length,1);
  });
  await check('试炼任务拒绝重复开启、停止后可重新开启', async () => {
    const f=trialFixture(), task=createTrialTask(1);let release;const open=()=>new Promise(r=>{release=r});
    task.start({maxFailures:3},open);assert.throws(()=>task.start({maxFailures:3},open));task.stop();release(f);
    await new Promise(r=>setImmediate(r));assert.equal(task.view().running,false);
    task.start({maxFailures:3},async()=>f);await new Promise(r=>setTimeout(r,20));assert.equal(task.view().wins,3);
  });
  await check('日志按实际功能分类，未知内容保留系统类别', () => {
    for(const [text,expected] of [['万吨巨轮 · 进度已满','treasure'],['联盟/城战 · 在线奖励','alliance'],['试炼 · 英雄经验副本已通关','trials'],['海面 · 农田播种','production'],['居民订单','events'],['系统连接成功','system']])assert.equal(classifyLog(text),expected);
    const grouped=Object.values(LOG_GROUPS).flat();assert.equal(grouped.length,new Set(grouped).size);assert.deepEqual([...grouped].sort(),Object.keys(LOG_CATEGORIES).sort());
    assert.deepEqual(LOG_SECTIONS.资源派遣,['mine','resourceFields','treasure']);
    assert(LOG_SECTIONS.任务派遣.includes('pirate'));
    assert(LOG_SECTIONS.日常行动.includes('pirateSweep'));
    assert.equal(classifyLog('海盗免费扫荡成功',{taskKey:'schedule.pirate'}),'pirateSweep');
    assert.equal(classifyLog('挂机首杀已确认',{taskKey:'pirateHunt.autoAdvance'}),'pirate');
    for(const [taskKey,category] of [['schedule.arena','arena'],['leagueBattle.enabled','league'],['heroRaidAuto.enabled','heroRaid'],['guildMutual.enabled','guildAid'],['guildFort.enabled','guildFort'],['ultra.enabled','ultra'],['snap.enabled','snap'],['appoint.enabled','appoint']])assert.equal(classifyLog('任务已确认', {taskKey}),category);
    assert.equal(classifyLog('自动挑战失败',{diagnostic:'/api/hero-raid/start'}),'heroRaid');
    for (const [message, extra] of [
      ['自动入住英雄',{taskKey:'homeland.enabled'}], ['领取免费补给',{taskKey:'homeland.freeStamina'}],
      ['等待回读',{module:'homeland'}], ['等待响应',{request:'DualCombineMoveRequest'}],
      ['领取每日免费工坊体力',{}], ['读取家园失败',{diagnostic:'/api/homeland'}],
    ]) assert.equal(classifyLog(message,extra),'homeland');
    assert.equal(classifyLog('活动工坊排产'),'production');
    assert.equal(LOG_MENU.基地.家园.homeland,'家园');
    assert.equal(classifyLog('联盟商船占舱成功'),'guildShip');
    for(const [taskKey,category] of [['edict','edict'],['compassSpin','compass'],['armsRaceRewards','military'],['beautyGift','beauty'],['newbieLogin','newbie'],['comicDrama','comic'],['tournamentDailyGift','tournament'],['seasonChest','seasonChest']]) {
      assert.equal(classifyLog('任务已确认',{taskKey}),category);
      assert(LOG_GROUPS['日常与活动'].includes(category));
    }
    assert.equal(classifyLog('商城闯关达标奖励',{taskKey:'welfareExtras.enabled'}),'shopRewards');
    assert.equal(classifyLog('酆都法旨已领奖'),'edict');
    assert.deepEqual(resolveLogFeature('startProduce'),{key:'startProduce',label:'工厂排产'});
    assert.equal(resolveLogFeature('startProduce:1种子厂')?.key,'startProduce');
    assert.notEqual(resolveLogFeature('farm')?.key,resolveLogFeature('startProduce')?.key);
    assert.equal(resolveLogFeature('没有具体功能的旧日志'),undefined);

    for(const item of [{skipped:true,reason:'本轮无动作'},{status:'waiting',ok:true},{status:'noop'},{note:'例行检查'}])assert(!shouldJournalStep(item));
    for(const item of [{skipped:true,status:'pending'},{skipped:true,status:'confirmed'},{ok:false,error:'连接超时'},{ok:true},{status:'sent'}])assert(shouldJournalStep(item));
    assert(isRoutineJournalRecord({level:'info',message:'挂机第 8 轮结束 · 跳过 38 项 · 人口 375/380'}));
    assert(!isRoutineJournalRecord({level:'info',message:'挂机第 8 轮结束 · 完成 1 项，跳过 38 项 · 人口 375/380'}));
    assert(!isRoutineJournalRecord({level:'warn',extra:{waitKey:'任务'},message:'游戏连接失败'}));
  });
  await check('日志下拉按配置层级排序，商船与任务成就归入对应活动分类', async () => {
    assert.deepEqual(Object.keys(LOG_MENU), ['基地','世界','英雄','日常与活动','系统']);
    for (const [group, menus] of [['基地',consoleMenu.base],['世界',consoleMenu.world],['日常与活动',consoleMenu.daily]]) {
      assert.deepEqual(Object.keys(LOG_MENU[group]), menus.map(menu=>menu.title));
    }
    assert.deepEqual(LOG_SECTIONS.限时活动.slice(0,5), ['snap','snowball','ultra','catcher','blindBox']);
    assert.deepEqual(LOG_SECTIONS.周期性活动.filter(key=>['merchant','heroRaid','weekly','guildShip','tournament','seasonChest'].includes(key)),
      ['merchant','heroRaid','weekly','guildShip','tournament','seasonChest']);
    assert(!LOG_SECTIONS.联盟协作.includes('guildShip'));
    assert(LOG_SECTIONS.联盟协作.includes('guildTech'));
    assert.deepEqual(LOG_SECTIONS.商店扫货, shopCatalog.map(({id})=>'shop-'+id));
    for (const {id,name} of shopCatalog) {
      assert.equal(classifyLog('已确认',{taskKey:'shopSweep.'+id+'.enabled'}),'shop-'+id);
      assert.equal(classifyLog(name+'商店 · 已确认'),'shop-'+id);
    }
    for (const [taskKey,category] of [['schedule.shop','shop-discount'],['schedule.adShop','shop-ad'],['afkUpgrade','daily'],['freeGold','base'],['arenaTopBonus','arena']])
      assert.equal(classifyLog('任务已确认',{taskKey}),category);
    assert.equal(classifyLog('领取主线奖励', {request:'DrawMainTaskRewardRequest'}), 'taskRewards');
    assert.equal(classifyLog('领奖 · 支线 20803 建造3座训练营'), 'taskRewards');
    assert.equal(classifyLog('收取建筑产物：海兽训练营', {taskKey:'collect',request:'CollectBuildingProductRequest'}), 'building');
    assert.equal(classifyLog('收取切鱼厂的成品：鱼肠线', {taskKey:'collect'}), 'production');
    assert(LOG_SECTIONS.常驻活动.includes('taskRewards'));
    assert.equal(classifyLog('养成完成', {taskKey:'heroExtra.enabled'}), 'heroSpecial');
    assert.equal(classifyLog('招募完成', {taskKey:'antiqueTickets.enabled'}), 'antiqueTickets');
    const { PAGE } = await import('../src/page.mjs');
    const logSelect = /<select id="log-category"[\s\S]*?<\/select>/.exec(PAGE)?.[0];
    assert.match(logSelect, /value="group:基地">基地<\/option>[\s\S]*?value="building"[^>]*>　建设<\/option>[\s\S]*?value="section:生产">　生产<\/option>/);
    assert.match(logSelect, /value="group:英雄">英雄<\/option>[\s\S]*?value="appoint"[^>]*>　活动委任<\/option>/);
    assert.match(logSelect, /value="events"[^>]*>　事件<\/option>/);
    assert.match(logSelect, /value="section:商店扫货">　商店扫货<\/option>[\s\S]*?value="shop-season"[^>]*>　　赛季商店<\/option>/);
    assert.doesNotMatch(logSelect, /<optgroup|· 全部|›|value="section:建设"|value="section:事件"/);
  });
  await check('内嵌页面语法、旧页面ID和日志弹窗结构完整', async () => {
    const {PAGE}=await import('../src/page.mjs');new vm.Script(PAGE.match(/<script>([\s\S]*)<\/script>/)[1]);
    for(const id of ['tab-heroes','tab-dailies','activities-order','journal-dialog','logs-open','log-category','resource-tabs'])assert(PAGE.includes('id="'+id+'"'));
    assert(!PAGE.includes('data-tab="heroes"')); assert(PAGE.includes('data-resource-tab="heroes"'));
  });
  await check('未连接也能预览运行安排，旧配置原值不变，不创建游戏连接', async () => {
    fs.writeFileSync(path.join(directory,'accounts.json'),JSON.stringify({version:1,activeId:'qa',accounts:[{id:'qa',label:'离线验证',url:'ws://127.0.0.1:1',login:{},automation:{paused:true,enabled:false}}]}));
    await bindConsoleFixtureGuests();
    const {createConsole}=await import('../src/server.mjs');const app=createConsole({port:0});await app.listen();
    try {const root='http://127.0.0.1:'+app.server.address().port;
      const result=await fetch(root+'/api/settings/preview',{method:'POST',body:JSON.stringify({category:'runtime'}),headers:{'content-type':'application/json'}});assert.equal(result.status,200);const body=await result.json();assert.match(body.scopeLabel,/运行安排/);assert.equal(body.actions.length,0);assert.equal(app.sessions.get('qa').client,null);
      const no=await fetch(root+'/api/trials/start',{method:'POST',body:JSON.stringify({confirm:true,raidId:1,maxFailures:3})});assert.equal(no.status,400);assert.equal(app.sessions.get('qa').client,null);
      const session=app.sessions.get('qa'), f=trialFixture();session.client=f.client;session.player=f.player;session.paused=false;f.state.outcomes=[false];
      const start=await fetch(root+'/api/trials/start',{method:'POST',body:JSON.stringify({confirm:true,raidId:1,maxFailures:1})});assert.equal(start.status,200);
      await new Promise(r=>setTimeout(r,15));const tasks=await fetch(root+'/api/trials/tasks').then(r=>r.json());assert.equal(tasks['1'].running,false);assert.equal(tasks['1'].failures,1);assert.equal(f.state.calls.length,1);
      await fetch(root+'/api/trials/start',{method:'POST',body:JSON.stringify({confirm:true,raidId:1,maxFailures:10})});
      await fetch(root+'/api/accounts/pause',{method:'POST',body:JSON.stringify({paused:true})});await new Promise(r=>setTimeout(r,15));assert.equal(session.trials.get(1).view().running,false);
    }finally{app.server.closeAllConnections();await app.close();}
  });
} finally {
 const report={at:new Date().toISOString(),kind:'受控数据和真实协议编解码，不操作真实游戏',passed:results.filter(r=>r.passed).length,total:results.length,results};fs.writeFileSync(path.join(directory,'result.json'),JSON.stringify(report,null,2));console.log(`${report.passed}/${report.total} 通过`);console.log(path.join(directory,'result.json'));if(report.passed!==report.total)process.exitCode=1;
}
