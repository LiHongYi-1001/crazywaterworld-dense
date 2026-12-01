import assert from 'node:assert/strict';import fs from'node:fs';import path from'node:path';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import { createUsageLedger, defaultSettings, saveAutomationSettings } from '../src/automation-settings.mjs';
import { readMutualAid, mutualOptions, runGuildMutual, createGuildMutualTask } from '../src/guild-mutual.mjs';
import { guildMutualFixture } from './fixtures/guild-mutual.mjs';
import { createTestArtifactDirectory } from './test-artifacts.mjs';
const base=createTestArtifactDirectory('guild-mutual-tests');const dir=fs.mkdtempSync(path.join(base,'run-'));process.env.CW_DATA_DIR=dir;
let serial=0;const results=[];const ledger=()=>createUsageLedger('qa',{file:path.join(dir,'ledger-'+serial+++'.json')});
const context=(f,l)=>({...f,ledger:l,enabled:()=>f.client.connected,schedule:work=>work()});
const run=(f,l,options,extra={})=>runGuildMutual(context(f,l),options,{wait:async()=>{},...extra});
const once = (f, giftCount, claimCount) => ({mode:'selected',memberIds:[f.friend],askItemId:'橡胶圈',giftCount,claimCount});
const check=async(name,work)=>{try{await work();results.push({name,passed:true});console.log('通过：'+name);}catch(e){results.push({name,passed:false,error:e.stack});console.error('失败：'+name+'\n'+e.stack);}};
try{
 await check('范围与0–20边界，指定盟友不能空选或用不精确ID',()=>{assert.equal(mutualOptions().target,20);for(const v of [-1,21,1.5,'20'])assert.throws(()=>mutualOptions({target:v}));assert.throws(()=>mutualOptions({mode:'selected'}));assert.throws(()=>mutualOptions({mode:'selected',memberIds:['9e16']}));assert.throws(()=>mutualOptions({askEnabled:true}));assert.equal(mutualOptions({target:0}).target,0);});
 await check('本次数量限制只计算新增赠送，仍遵守共享日限',async()=>{
   const f=guildMutualFixture(), l=ledger();
   f.state.stock.橡胶圈=10;
   f.state.requests[0].reqItemId='木材';
   f.state.own.push({reqId:'9007199254799901',reqItemId:'木材',endTime:Math.floor(Date.now()/1000)+3600,helper:{playerId:f.friend,nickname:'盟友'}});
   l.confirm(l.reserve({guildAidGifts:5}));
   const first=await run(f,l,once(f,2,0));
   assert.equal(first.sent,2);
   assert.deepEqual(f.state.writes.map(r=>[r.name,r.item]),[['GuildAidHelpRequest','橡胶圈'],['GuildAidHelpRequest','橡胶圈']]);
   assert.equal(l.snapshot().counters.guildAidGifts,7);
   l.confirm(l.reserve({guildAidGifts:12}));
   const second=await run(f,l,once(f,3,0));
   assert.equal(second.sent,1);
   assert.match(second.reason,/今日赠送额度已用完/);
   assert.equal(l.snapshot().counters.guildAidGifts,20);
 });
 await check('领取目标扣除已有求助，只补差额并等到实际领取',async()=>{
   const f=guildMutualFixture(), l=ledger();
   f.state.askUsed=8;f.state.peerStock=2;
   f.state.own.push({reqId:'9007199254799901',reqItemId:'橡胶圈',endTime:Math.floor(Date.now()/1000)+3600});
   const result=await run(f,l,once(f,0,2),{wait:async ms=>{
     if(ms===3000){assert(f.peerReturn());assert(f.peerReturn());}
   }});
   assert.deepEqual([result.sent,result.published,result.received],[0,1,2]);
   assert.equal(f.state.askUsed,9);
   assert.deepEqual(f.state.writes.map(r=>r.name),['GuildAidAskRequest','GotMyGuildAidRequest']);
 });
 await check('领取达标后仍可完成独立的赠送数量',async()=>{
   const f=guildMutualFixture(), l=ledger();
   f.state.stock.橡胶圈=2;f.state.autoReturn=true;
   const result=await run(f,l,once(f,2,1));
   assert.deepEqual([result.sent,result.published,result.received],[2,1,1]);
   assert.deepEqual(f.state.writes.map(r=>r.name),['GuildAidAskRequest','GuildAidHelpRequest','GotMyGuildAidRequest','GuildAidHelpRequest']);
 });
 await check('超出本次领取上限或混有其他物品时不发批量领取',async()=>{
   for(const kind of ['exceeds','mixed','late']){
     const f=guildMutualFixture(),l=ledger(),endTime=Math.floor(Date.now()/1000)+3600;
     const ready={reqId:'9007199254799901',reqItemId:'橡胶圈',endTime,helper:{playerId:f.friend,nickname:'盟友'}};
     const extra={...ready,reqId:'9007199254799902',reqItemId:kind==='mixed'?'木材':'橡胶圈'};
     f.state.own.push(ready);
     if(kind==='late') {
       let reads=0;
       f.state.onRead=name=>{if(name==='MyGuildAidRequest' && ++reads===2)f.state.own.push(extra);};
     } else f.state.own.push(extra);
     const result=await run(f,l,once(f,0,1));
     assert.equal(result.received,0);
     assert.match(result.reason,kind==='mixed'?/其他物品/:/超过本次剩余可领/);
     assert.equal(f.state.writes.length,0);
     assert.equal(l.snapshot().uncertain,0);
   }
 });
 await check('仅一个橡胶圈完成20次相互赠送，每次一条，先收再送',async()=>{
  const f=guildMutualFixture(),l=ledger();f.state.autoReturn=true;const result=await run(f,l,{target:20,mode:'selected',memberIds:[f.friend],askEnabled:true,askItemId:'橡胶圈',askTarget:20});
  assert.equal(result.sent,20);assert.equal(result.received,20);assert.equal(result.published,20);assert.equal(f.state.stock.橡胶圈,1);assert.equal(f.state.peak,1);assert.equal(l.snapshot().counters.guildAidGifts,20);
  const gifts=f.state.writes.filter(r=>r.name==='GuildAidHelpRequest');assert.equal(gifts.length,20);assert.equal(new Set(gifts.map(r=>r.id)).size,20);
  const before=f.state.writes.length;await run(f,l,{target:20});assert.equal(f.state.writes.length,before);
  const repeated=await run(f,l,{target:20,mode:'selected',memberIds:[f.friend],askEnabled:true,askItemId:'橡胶圈',askTarget:20});assert.match(repeated.reason,/已达到今日赠送目标20次/);assert.equal(f.state.writes.length,before);
 });
 await check('材料起初在盟友手上时也能循环并最后归还，不要求先备库存',async()=>{
  const f=guildMutualFixture(),l=ledger();f.state.stock.橡胶圈=0;f.state.peak=0;f.state.peerStock=1;f.state.autoReturn=true;
  const result=await run(f,l,{target:3,mode:'selected',memberIds:[f.friend],askEnabled:true,askItemId:'橡胶圈',askTarget:3},{wait:async ms=>{if(ms===3000)f.peerReturn();}});
  assert.equal(result.sent,3);assert.equal(result.received,3);assert.equal(f.state.stock.橡胶圈,0);assert.equal(f.state.peerStock,1);assert.equal(f.state.peak,1);
 });
 await check('赠送到目标后只等最后回赠，收到后结束且不多送',async()=>{
  const f=guildMutualFixture(),l=ledger();let waiting=0;
  const result=await run(f,l,{target:1,askEnabled:true,askItemId:'橡胶圈',askTarget:1},{wait:async ms=>{if(ms===3000){waiting++;f.peerReturn();}}});
  assert.equal(waiting,1);assert.equal(result.sent,1);assert.equal(result.received,1);assert.equal(f.state.stock.橡胶圈,1);
 });
 await check('旧的同材料求助未过期也不会导致收足回赠后无限等待',async()=>{
  const f=guildMutualFixture(),l=ledger(),now=Math.floor(Date.now()/1000);f.state.autoReturn=true;
  f.state.own=Array.from({length:20},(_,i)=>({reqId:String(9007199254780000n+BigInt(i)),reqItemId:'橡胶圈',endTime:now+3600}));
  const r=await run(f,l,{target:20,askEnabled:true,askItemId:'橡胶圈',askTarget:20});assert.equal(r.sent,20);assert.equal(r.received,20);assert.equal(f.state.own.length,20);assert.equal(f.state.stock.橡胶圈,1);
 });
 await check('已有手动求助计入游戏目标，只发布剩余额度；0赠送不送材料',async()=>{
  const f=guildMutualFixture(),l=ledger();f.state.askUsed=18;const result=await run(f,l,{target:0,askEnabled:true,askItemId:'橡胶圈',askTarget:20});
  assert.equal(result.published,2);assert.equal(f.state.askUsed,20);assert.equal(result.sent,0);assert.equal(f.state.stock.橡胶圈,1);
 });
 await check('手动发起20次走200毫秒确认窗口，逐条回读且遇拒绝停止',async()=>{
  const f=guildMutualFixture(),l=ledger(),publishedAt=[];
  const send=f.client.sendWatch;
  f.client.sendWatch=async(name,body,options)=>{
   assert.equal(name,'GuildAidAskRequest');assert.equal(options.window,200);assert.equal(options.beforeSend(),true);
   publishedAt.push(performance.now());await send(name,body);
   await new Promise(resolve=>setTimeout(resolve,options.window));
  };
  const options={target:0,askEnabled:true,askItemId:'橡胶圈',askTarget:20};
  const result=await run(f,l,options,{wait:async()=>{throw Error('逐条确认后不应增加额外等待');}});
  assert.equal(result.published,20);assert.equal(f.state.askUsed,20);assert.equal(l.confirmedCounters().guildAidAsks,20);
  assert.equal(publishedAt.length,20);assert.ok(publishedAt.slice(1).every((at,i)=>at-publishedAt[i]>=190));
  assert.equal(f.state.reads.filter(n=>n==='GuildInfoRequest').length,2,'连续发布期间只回读本人求助与计数');
  const rejected=guildMutualFixture(),rejectedLedger=ledger();rejected.state.askUsed=18;rejected.state.failure='askReject';
  const stopped=await run(rejected,rejectedLedger,options);
  assert.equal(stopped.published,0);assert.equal(stopped.pending,false);assert.equal(rejected.state.writes.length,1);
  assert.equal(rejectedLedger.snapshot().counters.guildAidAsks,0);
 });
 await check('游戏已求助20次不等于赠送20次，赠送按本工具当日余额停止',async()=>{
  const f=guildMutualFixture(),l=ledger();f.state.askUsed=20;f.state.stock.橡胶圈=10;const ticket=l.reserve({guildAidGifts:15},{guildAidGifts:20});l.confirm(ticket);
  const result=await run(f,l,{target:20});assert.equal(result.sent,5);assert.equal(l.snapshot().counters.guildAidGifts,20);
 });
 await check('按完整盟友ID选择，同名不误送；同材料模式不送其他库存',async()=>{
  const f=guildMutualFixture();f.state.requests[0].asker.playerId=f.other;f.state.requests[1].reqItemId='木材';
  const s=await readMutualAid(f.client,f.config,f.player,mutualOptions({mode:'selected',memberIds:[f.friend],askEnabled:true,askItemId:'橡胶圈',askTarget:1}));assert(s.candidates.every(r=>r.memberId===f.friend&&r.itemId==='橡胶圈'));assert(s.candidates.every(r=>r.id!==f.state.requests[0].reqId));
 });
 await check('自己、黑名单、过期、缺料和未开放材料都不赠送',async()=>{
  const f=guildMutualFixture();f.state.black=[{playerId:'9007199254740999',nickname:'黑名单'}];f.state.requests=f.state.requests.slice(0,5);f.state.requests[0].asker.playerId=f.player.playerId;f.state.requests[1].asker.playerId='9007199254740999';f.state.requests[2].endTime=1;f.state.requests[3].reqItemId='钻石';f.state.stock.橡胶圈=0;
  const s=await readMutualAid(f.client,f.config,f.player,mutualOptions());assert.equal(s.candidates.length,0);assert.equal(f.state.writes.length,0);
 });
 await check('无赠送回执时保留额度，求助消失或仍在列表均不确认或重发',async()=>{
  for(const failure of ['giftUnknown','giftEmpty']){const f=guildMutualFixture(),file=path.join(dir,failure+'.json');let l=createUsageLedger('qa',{file});f.state.failure=failure;const first=await run(f,l,{target:2});assert.equal(first.pending,true);assert.equal(first.sent,0);assert.equal(l.snapshot().counters.guildAidGifts,1);
   const sentId=f.state.writes.find(r=>r.name==='GuildAidHelpRequest')?.id;
   const g=guildMutualFixture(f.state);g.state.failure='';g.state.stock.橡胶圈=1; // 模拟核实期间已补回库存，否则无候选会停在等待
   l=createUsageLedger('qa',{file});const second=await run(g,l,{target:2});
   assert.equal(second.sent,0);assert.equal(second.pending,true);assert.equal(l.snapshot().counters.guildAidGifts,1);
   assert.equal(g.state.writes.filter(r=>r.name==='GuildAidHelpRequest').length,1);
   assert.equal(Object.values(l.keyRecords()).find(row=>row.details.reqId===sentId)?.confirmed,false);
   // 求助仍在列表时未知记录保持阻断，不自动核实。
   const h=guildMutualFixture(),blocked=path.join(dir,failure+'-live.json');let bl=createUsageLedger('qa',{file:blocked});h.state.failure=failure;
   assert.equal((await run(h,bl,{target:2})).pending,true);const liveId=h.state.writes.find(r=>r.name==='GuildAidHelpRequest')?.id;
   h.state.requests.push({reqId:liveId,reqItemId:'橡胶圈',asker:{playerId:h.friend,nickname:'同名盟友'},askTime:Math.floor(Date.now()/1000),endTime:Math.floor(Date.now()/1000)+3600});
   h.state.failure='';bl=createUsageLedger('qa',{file:blocked});assert.equal((await run(h,bl,{target:2})).pending,true);assert.equal(h.state.writes.filter(r=>r.name==='GuildAidHelpRequest').length,1);}
 });
 await check('赠送已回执但库存回读未发，重启后凭回执和状态补核',async()=>{
  const f=guildMutualFixture(),l=ledger();
  f.state.onGift=()=>{f.state.onRead=name=>{if(name==='AllItemRequest')throw Object.assign(Error('后续库存读取未发送'),{notSent:true});};};
  const first=await run(f,l,{target:1});assert.equal(first.pending,true);
  const [key,record]=Object.entries(l.keyRecords())[0];
  assert.equal(record.confirmed,false);assert.equal(record.details.acknowledged,true);assert.equal(l.snapshot().counters.guildAidGifts,1);
  const next=guildMutualFixture(f.state);next.state.onRead=null;
  const second=await run(next,l,{target:1});assert.equal(second.sent,0);
  assert.equal(l.keyRecords()[key].confirmed,true);assert.equal(l.snapshot().counters.guildAidGifts,1);
  assert.equal(f.state.writes.filter(r=>r.name==='GuildAidHelpRequest').length,1);
 });
 await check('明确拒绝不消耗赠送预算，停止等待后不重发',async()=>{
  const f=guildMutualFixture(),l=ledger(),control=new AbortController();f.state.failure='giftReject';await assert.rejects(run(f,l,{target:1},{signal:control.signal,wait:async()=>control.abort(new Error('测试停止'))}));assert.equal(l.snapshot().counters.guildAidGifts,0);assert.equal(f.state.stock.橡胶圈,1);
 });
 await check('求助回包未知时同轮按游戏计数和新增请求确认',async()=>{
  const f=guildMutualFixture(), l=ledger();
  f.state.failure='askAcceptedUnknown';
  const result=await run(f,l,{target:0,askEnabled:true,askItemId:'橡胶圈',askTarget:1});
  assert.equal(result.published,1);
  assert.equal(f.state.writes.filter(row=>row.name==='GuildAidAskRequest').length,1);
  assert.equal(l.confirmedCounters().guildAidAsks,1);
 });
 await check('发布后回读也失败时保留记录，证据齐备再继续',async()=>{
  const f=guildMutualFixture(), l=ledger(), options={target:0,askEnabled:true,askItemId:'橡胶圈',askTarget:2};
  f.state.failure='askAcceptedUnknown';
  f.state.onRead=name=>{if(name==='MyGuildAidRequest'&&f.state.askUsed===1)throw Error('回读暂不可用');};
  const first=await run(f,l,options);
  assert.equal(first.pending,true);
  assert.equal(f.state.askUsed,1);
  f.state.failure=''; f.state.onRead=null;
  assert.equal((await run(f,l,options)).published,1);
  assert.equal(f.state.askUsed,2);
 });
 await check('昨日未知求助归档后按新日额度发布',async()=>{
  const f=guildMutualFixture(), options={target:0,askEnabled:true,askItemId:'橡胶圈',askTarget:1};
  f.client.serverClockOffsetMs=-86400000;
  const l=createUsageLedger('qa',{file:path.join(dir,'ledger-'+serial+++'.json'),now:()=>Date.now()+f.client.serverClockOffsetMs});
  f.state.failure='askUnknown';
  assert.equal((await run(f,l,options)).pending,true);
  const [original]=Object.keys(l.keyRecords());
  f.client.serverClockOffsetMs=0; f.state.failure='';
  assert.equal((await run(f,l,options)).published,1);
  assert.equal(l.keyRecord(original).expired,true);
  assert.equal(l.keyRecord(original).details.outcome,'unknown');
  assert.equal(l.pendingCounters().guildAidAsks??0,0);
  assert.equal(l.confirmedCounters().guildAidAsks,1);
 });
 await check('个人领取未知跨客户端重建不重复，且不会继续赠送',async()=>{
  const f=guildMutualFixture(),l=ledger();f.state.own=[{reqId:'9007199254799999',reqItemId:'木材',endTime:Math.floor(Date.now()/1000)+100,helper:{playerId:f.friend,nickname:'同名盟友'}}];f.state.failure='claimUnknown';assert.equal((await run(f,l,{target:1})).pending,true);const g=guildMutualFixture(f.state);assert.equal((await run(g,l,{target:1})).pending,true);assert.equal(f.state.writes.filter(r=>r.name==='GotMyGuildAidRequest').length,1);assert.equal(f.state.writes.filter(r=>r.name==='GuildAidHelpRequest').length,0);
 });
 await check('领取其他材料不冒充所选材料回赠，仍等待橡胶圈回来',async()=>{
  const f=guildMutualFixture(),l=ledger();f.state.own=[{reqId:'9007199254799998',reqItemId:'木材',endTime:Math.floor(Date.now()/1000)+100,helper:{playerId:f.friend,nickname:'同名盟友'}}];let waits=0;
  const r=await run(f,l,{target:1,askEnabled:true,askItemId:'橡胶圈',askTarget:1},{wait:async ms=>{if(ms===3000){waits++;f.peerReturn();}}});assert.equal(waits,1);assert.equal(r.received,2);assert.equal(f.state.stock.橡胶圈,1);
 });
 await check('暂停、换联盟、跨日均停止后续写入',async()=>{
  const f=guildMutualFixture(),l=ledger();f.state.onRead=name=>{if(name==='AllItemRequest')f.client.connected=false;};const r=await run(f,l,{target:1});assert.equal(r.sent,0);assert.equal(f.state.writes.length,0);
  const g=guildMutualFixture();g.state.onRead=name=>{if(name==='MyGuildAidRequest')g.player.guildId='9007199254741002';};await assert.rejects(run(g,ledger(),{target:1}));assert.equal(g.state.writes.length,0);
  const h=guildMutualFixture();h.state.stock.橡胶圈=5;const end=await run(h,ledger(),{target:3},{wait:async()=>{h.client.serverClockOffsetMs=86400000;}});assert.equal(end.sent,1);assert.match(end.reason,/跨日/);
 });
 await check('重复开启拒绝，手动停止不再发送，重建任务不自动运行',async()=>{
  const f=guildMutualFixture(),task=createGuildMutualTask();let release;task.start({target:1},()=>new Promise(r=>{release=r}));assert.throws(()=>task.start({target:1},()=>{}));task.stop();release(context(f,ledger()));await new Promise(r=>setImmediate(r));assert.equal(task.view().running,false);assert.equal(f.state.writes.length,0);assert.equal(createGuildMutualTask().view().running,false);
 });
 await check('HTTP任务与盟友材料读取可用，重启可读上次结果，暂停停止任务',async()=>{
  const f=guildMutualFixture();fs.writeFileSync(path.join(dir,'accounts.json'),JSON.stringify({version:1,activeId:'http',accounts:[{id:'http',label:'互助验证',url:'ws://127.0.0.1:1',login:{},automation:{enabled:false,paused:true}}]}));saveAutomationSettings('http',defaultSettings(),{revision:0});
  await bindConsoleFixtureGuests();
  const {createConsole}=await import('../src/server.mjs');const app=createConsole({port:0});await app.listen();const root='http://127.0.0.1:'+app.server.address().port;
  try{await fetch(root+'/api/settings');const session=app.sessions.get('http');session.client=f.client;session.player=f.player;session.paused=false;const bytes=fs.readFileSync(path.join(dir,'automation-settings.json'));const opts=await fetch(root+'/api/guild/mutual/options').then(r=>r.json());assert(opts.members.some(m=>m.id===f.friend));assert(opts.materials.some(m=>m.id==='橡胶圈'));
   const post=(route,body)=>fetch(root+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});assert.equal((await post('/api/guild/mutual/start',{confirm:true,...once(f,1,0)})).status,200);await new Promise(r=>setTimeout(r,1200));const state=await fetch(root+'/api/guild/mutual').then(r=>r.json());assert.equal(state.running,false);assert.equal(state.dailyUsed,1);assert.equal(state.daily.gifted,1);assert.equal(state.lastResult.sent,1);assert.equal(state.lastResult.giftCount,1);assert.equal(state.lastResult.claimCount,0);assert.equal(session.loop.running,false);assert.deepEqual(fs.readFileSync(path.join(dir,'automation-settings.json')),bytes);
   const reopened=createConsole({port:0});await reopened.listen();
   try {
     const url='http://127.0.0.1:'+reopened.server.address().port;
     await fetch(url+'/api/settings');
     reopened.sessions.get('http').player=f.player;
     const persisted=await fetch(url+'/api/guild/mutual').then(r=>r.json());
     assert.equal(persisted.running,false);assert.deepEqual(persisted.lastResult,state.lastResult);
     reopened.sessions.get('http').player={...f.player,playerId:f.other};
     assert.equal((await fetch(url+'/api/guild/mutual').then(r=>r.json())).lastResult,null);
   } finally {reopened.server.closeAllConnections();await reopened.close();}
   await post('/api/guild/mutual/start',{confirm:true,target:20});await post('/api/accounts/pause',{paused:true});await new Promise(r=>setTimeout(r,20));assert.equal(session.mutualAid.view().running,false);
  }finally{app.server.closeAllConnections();await app.close();}
 });
}finally{const report={at:new Date().toISOString(),kind:'真实协议的虚构互赠，不连接或操作真实游戏',total:results.length,passed:results.filter(x=>x.passed).length,results};fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(report,null,2));console.log(`${report.passed}/${report.total} 通过`);console.log(path.join(dir,'result.json'));if(report.total!==report.passed)process.exitCode=1;}
