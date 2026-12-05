import assert from 'node:assert/strict';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { defaultSettings, validateSettings, importAutomationSettings, loadAutomationSettings, createUsageLedger, saveAutomationSettings } from '../src/automation-settings.mjs';
import { readTrialSweeps, readTrialSweepPreview, executeTrialSweep, runExtraTrialSweeps } from '../src/trial-sweeps.mjs';
import { trialModesFixture } from './fixtures/trial-modes.mjs';
import { runLoop } from '../src/loop.mjs';
import { createTestArtifactDirectory } from './test-artifacts.mjs';
const parent=createTestArtifactDirectory('trial-modes-tests');const dir=fs.mkdtempSync(path.join(parent,'run-'));process.env.CW_DATA_DIR=dir;
const results=[];let n=0;const ledger=()=>createUsageLedger('qa',{file:path.join(dir,'ledger-'+n+++'.json')});
const read=(f,l=ledger(),id=1)=>readTrialSweeps(f.client,f.protocol,f.config,f.player,f.settings,id,{channel:f.channel,usage:l.snapshot(),records:l.keyRecords(),pendingDiamonds:l.pendingCounters().diamonds??0});
const run=(f,l,mode='paid',options={})=>executeTrialSweep(f.client,f.protocol,f.config,f.player,1,mode,{getSettings:()=>f.settings,ledger:l,channel:f.channel,...options});
const check=async(name,work)=>{try{await work();results.push({name,passed:true});console.log('通过：'+name);}catch(e){results.push({name,passed:false,error:e.stack});console.error('失败：'+name+'\n'+e.stack);}};
try{
 await check('旧设置原值保留，新钻石/广告开关关闭，导入及加载不改旧文件',()=>{
  const old=validateSettings(defaultSettings());delete old.trials;delete old.schedule.trialPaidSweep;delete old.schedule.trialAdSweep;
  const file=path.join(dir,'old.json');fs.writeFileSync(file,JSON.stringify({version:1,accounts:{qa:{settings:old,revision:24}}}));const bytes=fs.readFileSync(file);
  const loaded=loadAutomationSettings('qa',{file});assert.equal(loaded.settings.trials.paid,false);assert.equal(loaded.settings.trials.ads,false);assert.deepEqual(fs.readFileSync(file),bytes);
  const imported=importAutomationSettings({format:'crazywaterword-automation',version:1,settings:old});assert.deepEqual(imported,loaded.settings);delete imported.trials;delete imported.schedule.trialPaidSweep;delete imported.schedule.trialAdSweep;assert.deepEqual(imported,old);
 });
 await check('首轮免费单独保留，不用钻石/广告开关消费免费档',async()=>{const f=trialModesFixture(),l=ledger();f.state.raids.get(1).buySweepTimes=0;const s=await read(f,l);assert.equal(s.paid.cost,0);assert.equal(s.ad.allowed,false);await run(f,l);await run(f,l,'ad');assert.equal(f.state.writes.length,0);});
 await check('普通上限包括基础、VIP与有效月卡，过期月卡不计入',async()=>{const f=trialModesFixture(),l=ledger();f.player.vip.vipLevel=4;f.state.cards=[{type:1,endTime:-1}];assert.equal((await read(f,l)).normalLimit,7);f.state.cards[0].endTime=1;assert.equal((await read(f,l)).normalLimit,5);f.state.cards=[{type:7,endTime:-1}];assert.equal((await read(f,l)).paid.allowed,false);});
 await check('客户端末档即时定价，旧单次与试炼日预算不再阻断',async()=>{
  const f=trialModesFixture(),l=ledger();
  f.player.vip.vipLevel=4;
  f.state.raids.get(1).buySweepTimes=4;
  f.config.tables.TrialRaidBuySweepCfg.data.at(-1).costRuby=70;
  Object.assign(f.settings.trials,{maxSingleCost:49,dailyDiamondBudget:0});
  const state=await read(f,l);
  assert.equal(state.paid.cost,70);
  assert.equal(state.paid.allowed,true);
  assert.equal((await run(f,l)).ok,true);
  assert.equal(f.state.ruby,930);
  assert.equal(l.confirmedCounters().trialDiamonds,70);
 });
 await check('钻石费用和每副本次数均入账，次数上限阻断再扫',async()=>{const f=trialModesFixture(),l=ledger();const e=await run(f,l);assert.equal(e.ok,true);assert.equal(f.state.ruby,950);assert.equal(l.snapshot().counters.diamonds,50);assert.equal(l.snapshot().counters.trialDiamonds,50);assert.equal(l.snapshot().counters.trialPaid1,1);await run(f,l);assert.equal(f.state.writes.length,1);});
 await check('钻石总开关、保留量、全局预算和游戏次数都独立阻断',async()=>{for(const kind of ['switch','reserve','global','count','cap']){const f=trialModesFixture(),l=ledger();if(kind==='switch')f.settings.resources.allowDiamonds=false;if(kind==='reserve')f.settings.resources.diamondThreshold=951;if(kind==='global')f.settings.resources.diamondDailyLimit=49;if(kind==='count')f.state.raids.get(1).buySweepTimes=3;if(kind==='cap'){f.settings.trials.paidPerRaidLimit=1;l.confirm(l.reserve({trialPaid1:1}));}assert.equal((await run(f,l)).skipped,true,kind);assert.equal(f.state.writes.length,0);}});
 await check('无权益/未知渠道/低版本/低等级/次数满不发送广告准备',async()=>{for(const kind of ['privilege','channel','version','level','full','missing']){const f=trialModesFixture(),l=ledger();if(kind==='privilege')f.player.vip.vipLevel=1;if(kind==='channel')f.channel.clientInfo.channelId='999';if(kind==='version')f.channel.clientInfo.originVersion='0.0.1';if(kind==='level')f.config.tables.ModuleOpenCfg.data[0].playerLevel=50;if(kind==='full')f.state.adv.find(r=>r.id===4).gotTimes=1;if(kind==='missing')f.state.adv=[];assert.equal((await run(f,l,'ad')).skipped,true,kind);assert.equal(f.state.writes.length,0);}});
 await check('首充记录可确认合法免广告权益，普通次数用尽仍可广告扫荡',async()=>{const f=trialModesFixture(),l=ledger();f.player.vip.vipLevel=1;f.state.firstCharge=[{chargedId:'test',gotStage:[]}];f.state.raids.get(1).buySweepTimes=3;const e=await run(f,l,'ad');assert.equal(e.ok,true);assert.deepEqual(f.state.writes.map(x=>x.name),['WatchAdvRequest','TrialRaidBuySweepRequest']);assert.equal(f.state.writes[0].body.id,4);assert.equal(f.state.writes[1].body.useAdvCard,true);assert.equal(f.state.ruby,1000);assert.equal(l.snapshot().counters.diamonds,undefined);await run(f,l,'ad');assert.equal(f.state.writes.length,2);});
 await check('广告总开关同时拦截试炼预览和手动广告扫荡，钻石扫荡仍按本项规则执行',async()=>{
  const f=trialModesFixture(),l=ledger();
  f.settings.activityAutomation.adRewards=false;
  const view=await read(f,l);
  assert.equal(view.ad.allowed,false);
  assert.match(view.ad.reason,/广告奖励总开关/);
  assert.equal(view.paid.allowed,true);
  assert.equal((await run(f,l,'ad',{manual:true})).skipped,true);
  assert.deepEqual(f.state.writes,[]);
 });
 await check('仅已确认耗尽的副本在当天停止自动查询，手动及次日刷新',async()=>{
  const f=trialModesFixture(),file=path.join(dir,'ad-exhausted.json');
  const offset=Date.UTC(2026,10,25,4)-Date.now();
  f.client.serverClockOffsetMs=offset;
  const open=()=>createUsageLedger('qa',{file,now:()=>Date.now()+f.client.serverClockOffsetMs});
  f.state.adv.find(row=>row.id===4).gotTimes=1;
  const first=await run(f,open(),'ad');
  assert.match(first.reason,/已用完/);
  const reads=f.state.reads.length;
  assert.equal((await run(f,open(),'ad')).cached,true);
  assert.equal(f.state.reads.length,reads);
  assert.match((await run(f,open(),'ad',{manual:true})).reason,/已用完/);
  assert.ok(f.state.reads.length>reads);
  f.client.serverClockOffsetMs+=86400000;
  f.state.adv.find(row=>row.id===4).gotTimes=0;
  assert.equal((await run(f,open(),'ad')).ok,true);
 });
 await check('三个副本使用各自广告ID且共享账号全局钻石预算',async()=>{const f=trialModesFixture(),l=ledger();f.settings.resources.diamondDailyLimit=100;await runExtraTrialSweeps(f.client,f.protocol,f.config,f.player,{getSettings:()=>f.settings,ledger:l,channel:f.channel,enabled:()=>true,report:()=>{}});assert.deepEqual(f.state.writes.filter(x=>x.name==='WatchAdvRequest').map(x=>x.body.id),[4,3,5]);assert.equal(f.state.writes.filter(x=>x.name==='TrialRaidBuySweepRequest'&&!x.body.useAdvCard).length,2);assert.equal(l.snapshot().counters.diamonds,100);});
 await check('手动报价过期不会接受变化后的次数、进度或价格',async()=>{const f=trialModesFixture(),l=ledger(),s=await read(f,l);const expected={passedStage:s.passedStage,buyUsed:s.buyUsed,adUsed:s.adUsed,cost:s.paid.cost,day:s.day};f.state.raids.get(1).passedStage=1021;await assert.rejects(run(f,l,'paid',{manual:true,expected}),/已变化/);assert.equal(f.state.writes.length,0);});
 await check('发送前条件变化或暂停阻止消费，关闭自动不读取',async()=>{const f=trialModesFixture(),l=ledger();f.settings.trials.paid=false;await run(f,l);assert.equal(f.state.reads.length,0);f.settings.trials.paid=true;let reads=0;f.state.onRead=name=>{if(name==='TrialRaidInfoRequest'&&++reads===2)f.state.raids.get(1).buySweepTimes=2;};await run(f,l);assert.equal(f.state.writes.length,0);});
 await check('广告准备后暂停不发送扫荡，不重复准备',async()=>{const f=trialModesFixture(),l=ledger();let enabled=true;f.state.onWatch=()=>{enabled=false;};assert.equal((await run(f,l,'ad',{enabled:()=>enabled})).pending,true);enabled=true;await run(f,l,'ad');assert.equal(f.state.writes.length,1);});
 await check('未知钻石消费持久保留预算，后续实际次数确认才解锁',async()=>{const f=trialModesFixture(),file=path.join(dir,'pending.json');let l=createUsageLedger('qa',{file});f.state.failure='unknown';assert.equal((await run(f,l)).pending,true);l=createUsageLedger('qa',{file});await run(f,l);assert.equal(f.state.writes.length,1);assert.equal(l.pendingCounters().diamonds,50);f.state.failure='';f.state.raids.get(1).buySweepTimes=2;await run(f,l);assert.equal(l.pendingCounters().diamonds,undefined);assert.equal(Object.values(l.keyRecords())[0].confirmed,true);});
 await check('明确拒绝释放预约，未确认次数不报成功，跨日未知不重发',async()=>{const f=trialModesFixture(),l=ledger();f.state.failure='reject';await run(f,l);assert.equal(l.snapshot().counters.diamonds,0);f.state.failure='stale';assert.equal((await run(f,l)).pending,true);f.client.serverClockOffsetMs=86400000;await run(f,l);assert.equal(f.state.writes.length,2);});
 await check('同账号并发只消费一次，大额不精确钻石余额拒绝付费',async()=>{const f=trialModesFixture(),l=ledger();await Promise.all([run(f,l),run(f,l)]);assert.equal(f.state.writes.length,1);const g=trialModesFixture();g.state.ruby='9007199254740993';await run(g,ledger());assert.equal(g.state.writes.length,0);});
 await check('整轮挂机能独立执行新增扫荡，先免广告后钻石',async()=>{const f=trialModesFixture(),l=ledger();await runLoop(f.client,f.protocol,{config:f.config,player:f.player,adChannel:f.channel,allowMutate:true,rounds:1,everyMs:0,getSettings:()=>f.settings,isEnabled:key=>['trialPaidSweep','trialAdSweep'].includes(key),usageLedger:l});assert.equal(f.state.writes.filter(x=>x.name==='TrialRaidBuySweepRequest').length,6);assert.equal(f.state.writes[0].name,'WatchAdvRequest');});
 await check('扫荡预览展示三种真实次数、确认用量和无可排原因', async () => {
  const f = trialModesFixture(), l = ledger();
  f.settings.trials.paidPerRaidLimit = 5;
  for (const row of f.state.raids.values()) row.buySweepTimes = 3;
  for (const row of f.state.adv) row.gotTimes = 1;
  const ticket = l.reserve({ trialPaid1: 2, trialPaid2: 2, trialPaid3: 2, trialDiamonds: 300 });
  l.confirm(ticket);
  const before = l.snapshot();
  const result = await readTrialSweepPreview(f.client, f.protocol, f.config, f.player, f.settings, { channel: f.channel, ledger: l, freeEnabled: true });
  assert.equal(result.paidConfirmed, 6);
  assert.equal(result.diamonds, 300);
  assert.equal(Object.hasOwn(result,'diamondBudget'),false);
  assert.deepEqual(result.actions, []);
  assert.equal(result.items.length, 3);
  for (const row of result.items) {
   assert.deepEqual(row.free, { used: 1, limit: 1, left: 0, reason: '今日首轮免费次数已用完' });
   assert.deepEqual(row.ad, { used: 1, limit: 1, left: 0, reason: '今日该副本广告扫荡次数已用完' });
   assert.equal(row.paid.used, 2); assert.equal(row.paid.limit, 5);
   assert.equal(row.paid.normalUsed, 3); assert.equal(row.paid.normalLimit, 3);
   assert.equal(row.paid.reason, '今日普通扫荡次数已用完');
  }
  assert.equal(f.state.reads.filter(row => row.name === 'OnWaterRequest').length, 1);
  assert.equal(f.state.writes.length, 0);
  assert.deepEqual(l.snapshot(), before);
 });
 await check('零次显示为可用，缺回包不填零，剩余组合遵守全局预算', async () => {
  const f = trialModesFixture(), l = ledger();
  f.state.raids.get(1).buySweepTimes = 0;
  f.state.adv = f.state.adv.filter(row => row.id !== 3);
  f.settings.resources.diamondDailyLimit = 50;
  const result = await readTrialSweepPreview(f.client, f.protocol, f.config, f.player, f.settings, { channel: f.channel, ledger: l, freeEnabled: true });
  assert.deepEqual(result.items[0].free, { used: 0, limit: 1, left: 1, reason: '' });
  assert.equal(result.items[0].ad.used, 0);
  assert.equal(result.items[1].ad.used, null);
  assert.match(result.items[1].ad.reason, /未确认/);
  assert(result.actions.some(action => action.kind === 'trialSweep'));
  assert.equal(result.actions.filter(action => action.kind === 'trialPaidSweep').length, 1);
  assert.match(result.items[2].paid.reason, /预算/);
  assert.equal(f.state.writes.length, 0);
 });
 await check('HTTP单次扫荡报价确认、重复提交拦截且不改自动设置',async()=>{
  const f=trialModesFixture();f.settings.trials.paid=false;f.settings.trials.ads=false;fs.writeFileSync(path.join(dir,'accounts.json'),JSON.stringify({version:1,activeId:'http-qa',accounts:[{id:'http-qa',label:'扫荡隔离验证',url:'ws://127.0.0.1:1',login:{eworldClientInfo:f.channel.clientInfo,language:f.channel.language},automation:{enabled:false,paused:true}}]}));saveAutomationSettings('http-qa',f.settings,{revision:0});
  await bindConsoleFixtureGuests();
  const {createConsole}=await import('../src/server.mjs');const app=createConsole({port:0});await app.listen();const root='http://127.0.0.1:'+app.server.address().port;
  try{await fetch(root+'/api/settings');const session=app.sessions.get('http-qa');session.client=f.client;session.player=f.player;session.paused=false;const before=fs.readFileSync(path.join(dir,'automation-settings.json'));const rows=await fetch(root+'/api/trials').then(r=>r.json());const s=rows[0].sweeps;assert.equal(s.paid.allowed,true);const payload={confirm:true,raidId:1,mode:'paid',expected:{passedStage:s.passedStage,buyUsed:s.buyUsed,adUsed:s.adUsed,cost:s.paid.cost,day:s.day}};const post=()=>fetch(root+'/api/trials/sweep',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});assert.equal((await(await post()).json()).ok,true);await post();assert.equal(f.state.writes.length,1);assert.deepEqual(fs.readFileSync(path.join(dir,'automation-settings.json')),before);assert.equal(session.loop.running,false);}finally{app.server.closeAllConnections();await app.close();}
 });
}finally{const report={at:new Date().toISOString(),kind:'受控虚构数据，实际协议编解码，不操作真实游戏',passed:results.filter(x=>x.passed).length,total:results.length,results};fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(report,null,2));console.log(`${report.passed}/${report.total} 通过`);console.log(path.join(dir,'result.json'));if(report.passed!==report.total)process.exitCode=1;}
