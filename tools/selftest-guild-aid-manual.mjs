import assert from 'node:assert/strict';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { createUsageLedger, defaultSettings, saveAutomationSettings } from '../src/automation-settings.mjs';
import { manualGuildAid } from '../src/guild-aid-manual.mjs';
import { cancelMyGuildAid, claimMyGuildAid, readGuild } from '../src/guild.mjs';
import { createGuildRosterCache } from '../src/guild-roster-cache.mjs';
import { exactAutomationId } from '../src/automation-policy.mjs';
import { configuredSingleGuildMutual, mutualOptions, readMutualAid, runGuildMutual } from '../src/guild-mutual.mjs';
import { readGuildMutualHistory, saveGuildMutualHistory } from '../src/guild-mutual-history.mjs';
import { guildMutualFixture } from './fixtures/guild-mutual.mjs';
import { createTestArtifactDirectory } from './test-artifacts.mjs';

const dir = createTestArtifactDirectory('guild-aid-manual');process.env.CW_DATA_DIR = dir;
let serial = 0;const results = [];
const ledger = () => createUsageLedger('qa', { file: path.join(dir, 'usage-' + serial++ + '.json') });
const context = (f, l = ledger()) => ({ ...f, ledger: l, enabled: () => f.client.connected });
const gift = f => ({ requestId: f.state.requests[0].reqId, memberId: f.friend, itemId: '橡胶圈' });
async function check(name, work) { try { await work();results.push({name,passed:true});console.log('通过：' + name); } catch(error) { results.push({name,passed:false,error:error.stack});console.error(name, error); } }

await check('盟友缓存每小时更新，合并手动刷新，失败保留名单并随角色和联盟变化隔离', async () => {
  let now = 1, reads = 0, release;
  const cache = createGuildRosterCache({ now:() => now });
  const session = {}, client = {};
  const first = { key:'world:role:old', client, epoch:1, generation:0, current:() => true };
  const members = name => ({ state:'member', members:[{id:'2',name}] });
  const initial = async () => { reads++; return members('原盟友'); };
  assert.equal((await cache.read(session, first, initial)).members[0].name, '原盟友');
  now += 59 * 60_000;
  await cache.read(session, first, initial, { background:true });
  assert.equal(reads, 1);
  const load = async () => { reads++; await new Promise(resolve => { release = resolve; }); return members('新昵称'); };
  now += 60_000;
  const hourly = cache.read(session, first, load, { background:true });
  const manual = cache.read(session, first, load, { force:true });
  const during = await cache.read(session, first, initial);
  assert.equal(during.members[0].name, '原盟友');
  assert.equal(during.refreshing, true);
  assert.equal(reads, 2);
  release();
  assert.equal((await hourly).members[0].name, '新昵称');
  assert.equal((await manual).updatedAt, now);
  const failed = await cache.read(session, first, async () => { reads++; throw Error('模拟回包超时'); }, { force:true });
  assert.equal(failed.members[0].name, '新昵称');
  assert.equal(failed.stale, true);
  assert.equal(failed.refreshError, '模拟回包超时');
  await cache.read(session, first, initial, { background:true });
  assert.equal(reads, 3);

  const late = cache.read(session, first, load, { force:true });
  await Promise.resolve();
  const second = { ...first, key:'world:role:new' };
  assert.deepEqual((await cache.read(session, second, initial, { cachedOnly:true })).members, []);
  release();
  await assert.rejects(late, /角色或联盟已变化/);
  assert.deepEqual((await cache.read({}, first, initial, { cachedOnly:true })).members, []);
  assert.equal((await cache.read(session, second, async () => members('新联盟'))).members[0].name, '新联盟');
  const reconnected = { ...second, epoch:2 };
  assert.equal((await cache.read(session, reconnected, initial, { cachedOnly:true })).members[0].name, '新联盟');
});

function simulateCancel(f, {beforeSend = () => {}, remove = true, reclaimCount = false} = {}) {
  const send = f.client.sendWatch;
  f.client.sendWatch = async (name, body, options) => {
    if (name !== 'CancelMyGuildAidRequest') return send(name,body,options);
    const type = f.protocol[name], id = exactAutomationId(type.decode(type.encode(body).finish()).reqId);
    beforeSend(id);
    if (!options.beforeSend()) throw Object.assign(Error('发送前状态已变化'),{notSent:true});
    assert.equal(body.type,0);
    assert(f.state.own.some(row=>row.reqId===id&&!row.helper));
    f.state.writes.push({name,id});
    if (remove) {
      f.state.own = f.state.own.filter(row=>row.reqId!==id);
      if (reclaimCount) f.state.askUsed--;
    }
  };
}

await check('批量撤销只处理确认清单内的本人等待求助，保留已获助和新增项', async () => {
  const f = guildMutualFixture(), ids = ['9007199254770020','9007199254770021','9007199254770022','9007199254770023'];
  f.state.own = ids.map(reqId=>({reqId,reqItemId:'橡胶圈',endTime:2000000000}));
  f.state.own[2].helper = {playerId:f.friend,nickname:'协助者'};
  simulateCancel(f);
  const result = await cancelMyGuildAid(f.client,f.config,{player:f.player,enabled:()=>true,
    requestIds:[...ids.slice(0,3),f.state.requests[0].reqId]});
  assert.deepEqual([result.ok,result.canceled,result.skipped,result.remaining],[true,2,2,0]);
  assert.deepEqual(f.state.writes.map(row=>row.id),ids.slice(0,2));
  assert.deepEqual(f.state.own.map(row=>row.reqId),ids.slice(2));
  assert.equal(f.state.requests.length,20);
});

await check('撤销前刚获助的求助会保留，发送后回读无证据时停止剩余批次', async () => {
  const f = guildMutualFixture(), ids = ['9007199254770020','9007199254770021','9007199254770022'];
  f.state.own = ids.map(reqId=>({reqId,reqItemId:'橡胶圈',endTime:2000000000}));
  simulateCancel(f,{remove:false,beforeSend:id=>{
    if (id !== ids[0]) return;
    const aid = f.state.own[0];
    aid.helper = {playerId:f.friend,nickname:'协助者'};
    f.client.emit('message',{name:'SCGuildAidHelp',body:{aid,type:0}});
  }});
  const result = await cancelMyGuildAid(f.client,f.config,{player:f.player,enabled:()=>true,requestIds:ids});
  assert.deepEqual([result.ok,result.canceled,result.skipped,result.remaining],[false,0,1,2]);
  assert.match(result.label,/待确认/);
  assert.deepEqual(f.state.writes.map(row=>row.id),[ids[1]]);
  assert(f.state.own[0].helper);
});

await check('撤销使游戏计数归零后单次互助继续发起，保留原尝试；列表和计数冲突时等待', async () => {
  const f = guildMutualFixture(), ctx = context(f), input = {itemId:'橡胶圈'};
  const ask = () => manualGuildAid(ctx,'ask',input);
  assert((await ask()).ok);
  assert((await ask()).ok);
  const original = ctx.ledger.keyRecords();
  assert.equal(Object.keys(original).length,2);
  f.state.askUsed = 0;
  assert.match((await ask()).label,/尚未对齐/);
  assert.equal(f.state.writes.length,2);
  f.state.askUsed = 2;
  simulateCancel(f,{reclaimCount:true});
  const canceled = await cancelMyGuildAid(f.client,f.config,{player:f.player,enabled:()=>true,
    requestIds:f.state.own.map(row=>row.reqId)});
  assert.equal(canceled.canceled,2);
  assert.equal(f.state.askUsed,0);
  const saved = {...defaultSettings().guildMutualOnce,memberId:f.friend,itemId:input.itemId,giftCount:0,claimCount:2};
  const options = configuredSingleGuildMutual(f.config,f.player,saved);
  let waits = 0;
  const result = await runGuildMutual(ctx,options,{wait:async()=>{
    assert(++waits <= 3, '新求助应在配套回赠后结束');
    for (const row of f.state.own) row.helper = {playerId:f.friend,nickname:'验证盟友'};
  }});
  assert.deepEqual([result.published,result.received],[2,2]);
  assert.equal(f.state.askUsed,2);
  const records = ctx.ledger.keyRecords({kinds:['guildAidAsk']});
  assert.equal(Object.keys(records).length,4);
  for (const [key,record] of Object.entries(original)) assert.deepEqual(records[key],record);
});

await check('成员列表保留完整64位求助与盟友ID', async () => {
  const f = guildMutualFixture(), data = await readGuild(f.client, f.config, f.player);
  assert.equal(data.requests[0].id, f.state.requests[0].reqId);assert.equal(data.requests[0].memberId, f.friend);assert.equal(data.requests[0].itemId, '橡胶圈');assert.equal(f.state.writes.length, 0);
});
await check('求助筛选复用当前本盟名单，同名保持独立ID及精确战力', async () => {
  const f = guildMutualFixture();
  f.state.members[1].power = '9007199254740993';
  f.state.members[2].power = '9007199254740994';
  const blocked = {playerId:'9007199254741500',nickname:'黑名单玩家',power:99};
  f.state.members.push(blocked);
  f.state.black.push(blocked);
  const view = await readGuild(f.client,f.config,f.player,{includeOnline:true});
  assert.deepEqual(view.aidMembers,[
    {id:f.friend,name:'同名盟友',power:'9007199254740993'},
    {id:f.other,name:'同名盟友',power:'9007199254740994'},
  ]);
  assert.equal(view.requests.length,f.state.requests.length);
  assert.equal(f.state.reads.filter(name=>name==='GuildMemberRequest').length,1);
  assert.equal(f.state.writes.length,0);
});
await check('同一求助只计一份，已确认领取的旧快照不重新显示', async () => {
  const f = guildMutualFixture();
  const id = '9007199254770010';
  const aid = { reqId: id, reqItemId: '橡胶圈', helper: { playerId: f.friend, nickname: '协助者' }, endTime: 2000000000 };
  f.state.own.push(aid);
  const request = f.client.request;
  let old, replayOld = false;
  f.client.request = async (...args) => {
    const reply = await request(...args);
    if (args[0] !== 'MyGuildAidRequest') return reply;
    if (!old) old = reply.aids[0];
    const repeated = reply.aids.flatMap(row => [row, { ...row, helper: null }, row]);
    return { aids: replayOld ? [...repeated, old] : repeated };
  };
  const list = await readGuild(f.client, f.config, f.player);
  assert.equal(list.myAidCount, 1);
  assert.equal(list.myRequests.length, 1);
  assert.equal(list.myRequests[0].id, id);
  const mutual = await readMutualAid(f.client, f.config, f.player, mutualOptions({ target: 0 }));
  assert.deepEqual(mutual.ready, [id]);
  const result = await claimMyGuildAid(f.client, f.config, { player: f.player, beforeSend: ids => assert.deepEqual(ids, [id]) });
  assert(result.ok);
  assert.equal(result.count, 1);

  replayOld = true;
  assert.equal((await readGuild(f.client, f.config, f.player)).myAidCount, 0);
  assert.equal((await claimMyGuildAid(f.client, f.config, { player: f.player })).count, 0);
  assert.equal(f.state.writes.filter(row => row.name === 'GotMyGuildAidRequest').length, 1);

  const nextId = '9007199254770020', otherId = '9007199254770021';
  f.state.own.push({ ...aid, reqId: nextId }, { ...aid, reqId: otherId });
  const next = await readGuild(f.client, f.config, f.player);
  assert.equal(next.myAidCount, 2);
  assert.deepEqual(next.myRequests.map(row => row.id), [nextId, otherId]);
  f.state.own.push({ ...aid, reqId: otherId, reqItemId: '木材' });
  await assert.rejects(claimMyGuildAid(f.client, f.config, { player: f.player }), /内容冲突/);
  assert.equal(f.state.writes.filter(row => row.name === 'GotMyGuildAidRequest').length, 1);
});
await check('手动发起只发布一条，不领取、不赠送；游戏每日上限生效', async () => {
  const f = guildMutualFixture(), ctx = context(f);f.state.askUsed = 19;
  const result = await manualGuildAid(ctx, 'ask', { itemId: '橡胶圈' });
  assert(result.ok);assert.equal(f.state.askUsed, 20);assert.deepEqual(f.state.writes.map(row => row.name), ['GuildAidAskRequest']);
  await assert.rejects(manualGuildAid(ctx, 'ask', {itemId:'橡胶圈'}), /上限/);assert.equal(f.state.writes.length, 1);
});
await check('赠送只处理指定行，同名成员和其他求助不误送，重复行不重发', async () => {
  const f = guildMutualFixture(), ctx = context(f), input = gift(f);input.requestId = f.state.requests[3].reqId;
  assert((await manualGuildAid(ctx, 'gift', input)).ok);assert.equal(f.state.writes.length, 1);assert.equal(f.state.writes[0].id, input.requestId);
  assert.equal(f.state.requests.length, 19);assert.equal(ctx.ledger.snapshot().counters.guildAidGifts, 1);
  await assert.rejects(manualGuildAid(ctx, 'gift', input));assert.equal(f.state.writes.length, 1);
});
await check('过期、变更成员、缺料、不可求助材料与暂停均无写入', async () => {
  for(const mode of ['expired','member','stock','material','paused']){
    const f = guildMutualFixture(), input=gift(f), ctx=context(f);
    if(mode==='expired')f.state.requests[0].endTime=1;
    if(mode==='member')f.state.requests[0].asker.playerId=f.other;
    if(mode==='stock')f.state.stock.橡胶圈=0;
    if(mode==='material')input.itemId='钻石';
    if(mode==='paused')f.client.connected=false;
    await assert.rejects(manualGuildAid(ctx,'gift',input));assert.equal(f.state.writes.length,0,mode);
  }
  const f = guildMutualFixture();await assert.rejects(manualGuildAid(context(f),'ask',{itemId:'钻石'}));assert.equal(f.state.writes.length,0);
});
await check('手动赠送共用日限，已达20次不能再送', async () => {
  const f = guildMutualFixture(), ctx = context(f);ctx.ledger.confirm(ctx.ledger.reserve({guildAidGifts:20},{guildAidGifts:20}));
  await assert.rejects(manualGuildAid(ctx,'gift',gift(f)));assert.equal(f.state.writes.length,0);
});
await check('未知赠送保留额度并阻止重发，明确拒绝释放额度', async () => {
  for(const failure of ['giftUnknown','giftReject']){
    const f=guildMutualFixture(),ctx=context(f),input=gift(f);f.state.failure=failure;
    if(failure==='giftReject'){
      await assert.rejects(manualGuildAid(ctx,'gift',input));
      assert.equal(ctx.ledger.snapshot().counters.guildAidGifts,0);
      f.state.failure=null;
      await assert.rejects(manualGuildAid(ctx,'gift',input),/已有赠送记录/);
      assert.equal(f.state.writes.length,1);
    }
    else {assert.equal((await manualGuildAid(ctx,'gift',input)).pending,true);assert.equal(ctx.ledger.snapshot().counters.guildAidGifts,1);await assert.rejects(manualGuildAid(ctx,'gift',input));assert.equal(f.state.writes.length,1);}
  }
});
await check('服务端确认赠送达限后保留日标记，仍能独立求助', async () => {
  const f = guildMutualFixture(), ctx = context(f);
  const call = f.client.request;
  let gifts=0;
  f.client.request=async(name,...args)=>{
    if(name==='GuildAidHelpRequest') {
      gifts++;
      throw Object.assign(Error('今日赠送次数已达上限'),{prompt:{},request:name});
    }
    return call.call(f.client,name,...args);
  };
  await assert.rejects(manualGuildAid(ctx,'gift',gift(f)),/游戏今日赠送已达上限/);
  await assert.rejects(manualGuildAid(ctx,'gift',gift(f)),/游戏今日赠送已达上限/);
  assert.equal(gifts,1);
  assert.equal(ctx.ledger.snapshot().counters.guildAidGifts,0);
  assert.equal((await manualGuildAid(ctx,'ask',{itemId:'橡胶圈'})).ok,true);
});
await check('未知发起保留记录，未核实不得重复发布', async () => {
  const f=guildMutualFixture(),ctx=context(f);f.state.failure='askUnknown';assert.equal((await manualGuildAid(ctx,'ask',{itemId:'橡胶圈'})).pending,true);
  await assert.rejects(manualGuildAid(ctx,'ask',{itemId:'橡胶圈'}),/待确认/);assert.equal(f.state.writes.length,1);
});
await check('手动发起跨日归档旧单，回包丢失后用本日计数和新增求助确认', async () => {
  const f=guildMutualFixture();
  f.client.serverClockOffsetMs=-86400000;
  const l=createUsageLedger('qa',{file:path.join(dir,'usage-'+serial+++'.json'),now:()=>Date.now()+f.client.serverClockOffsetMs});
  const ctx=context(f,l);
  f.state.failure='askUnknown';
  assert.equal((await manualGuildAid(ctx,'ask',{itemId:'橡胶圈'})).pending,true);
  const [old]=Object.keys(l.keyRecords());
  f.client.serverClockOffsetMs=0;
  f.state.failure='askAcceptedUnknown';
  assert.equal((await manualGuildAid(ctx,'ask',{itemId:'橡胶圈'})).ok,true);
  assert.equal(l.keyRecord(old).details.outcome,'unknown');
  assert.equal(l.confirmedCounters().guildAidAsks,1);
  assert.equal(f.state.writes.length,2);
});
await check('排队后取消在发送门拦截，不消耗次数', async () => {
  for(const action of ['gift','ask']){
    const f=guildMutualFixture(),ctx=context(f),method=action==='gift'?'request':'sendWatch',original=f.client[method];
    f.client[method]=async(...args)=>{if(args[0]===(action==='gift'?'GuildAidHelpRequest':'GuildAidAskRequest')){f.client.connected=false;args[action==='gift'?4:2].beforeSend();}return original(...args);};
    await assert.rejects(manualGuildAid(ctx,action,action==='gift'?gift(f):{itemId:'橡胶圈'}),/取消/);
    assert.equal(f.state.writes.length,0);assert.equal(ctx.ledger.snapshot().counters[action==='gift'?'guildAidGifts':'guildAidAsks']??0,0);
  }
});
await check('设定历史持久化、按账号隔离、保留姓名、最近20条和损坏保护', async () => {
  const input={options:{mode:'selected',memberIds:['9007199254740995'],target:3,askEnabled:true,askItemId:'橡胶圈',askTarget:5},memberNames:{'9007199254740995':'同名盟友'}};
  for(let i=0;i<22;i++)saveGuildMutualHistory('甲', {...input,options:{...input.options,target:i%20}});
  assert.equal(readGuildMutualHistory('甲').length,20);assert.equal(readGuildMutualHistory('甲')[0].memberNames['9007199254740995'],'同名盟友');assert.deepEqual(readGuildMutualHistory('乙'),[]);
  saveGuildMutualHistory('__proto__',input);assert.equal(readGuildMutualHistory('__proto__').length,1);
  assert.throws(()=>saveGuildMutualHistory('甲',{options:{mode:'selected',memberIds:[]}}));
  const file=path.join(dir,'guild-mutual-history.json'),bytes=fs.readFileSync(file);
  for(const broken of ['invalid',JSON.stringify({version:1,accounts:{甲:'invalid'}})]){fs.writeFileSync(file,broken);assert.throws(()=>saveGuildMutualHistory('甲',input),/读取失败/);assert.equal(fs.readFileSync(file,'utf8'),broken);}
  fs.writeFileSync(file,bytes);
});
await check('求助首屏、个人求助、盟友筛选和今日计数分别通过账号只读时隙', async () => {
  const f = guildMutualFixture(), account = 'guild-read';
  fs.writeFileSync(path.join(dir,'accounts.json'),JSON.stringify({version:1,activeId:account,accounts:[
    {id:account,label:'求助读取验证',url:'ws://127.0.0.1:1',login:{},automation:{enabled:false,paused:true}},
  ]}));
  await bindConsoleFixtureGuests();
  const {createConsole} = await import('../src/server.mjs');
  const app = createConsole({port:0}), root = await app.listen();
  let releaseRound, gates = 0, inReadGate = false;
  const round = new Promise(resolve=>{releaseRound=resolve;});
  const get = (route) => fetch(root+route, {signal:AbortSignal.timeout(3000)});
  let session;
  try {
    await (await get('/api/settings')).json();
    session = app.sessions.get(account);
    Object.assign(session,{client:f.client,player:f.player,paused:false,queueTail:round});
    f.client.interleaveRead = async work => {
      gates++; inReadGate = true;
      try { return await work(); } finally { inReadGate = false; }
    };
    f.state.onRead = () => assert(inReadGate,'托管队列忙时只能在只读时隙发包');
    f.state.own.push({reqId:'9007199254770010',reqItemId:'橡胶圈',endTime:2_000_000_000,
      helper:{playerId:f.friend,nickname:'已协助盟友'}});
    f.state.askUsed = 6;
    const scope = '&guild='+f.player.guildId;
    const section = async (route, expected) => {
      const response = await get(route), body = await response.json();
      assert.equal(response.status,200,JSON.stringify(body));
      assert.deepEqual(f.state.reads.splice(0),expected);
      assert.equal(session.queueTail,round,'读取结束时托管队列仍保留原任务');
      return body;
    };
    const front = await section('/api/guild?section=aid',['GuildInfoRequest','GuildAidListRequest']);
    assert.equal(front.requests.length,20);
    assert.equal(front.myAidCount,null);
    assert.equal(front.aidMembers,undefined);
    assert.equal(front.mutualAid.daily.askUsed,null);
    assert.equal((await section('/api/guild?section=personal'+scope,['MyGuildAidRequest'])).myAidCount,1);
    assert.equal((await section('/api/guild/mutual?counter=refresh',['CounterInfoRequest'])).daily.askUsed,6);
    const roster = await section('/api/guild?section=roster'+scope,['GuildInfoRequest','GuildMemberRequest']);
    assert.deepEqual(roster.members.map(row=>row.id),[f.friend,f.other]);
    const cached = await section('/api/settings/players',[]);
    assert.deepEqual(cached.members.map(row=>row.id),[f.friend,f.other]);
    assert.equal(cached.updatedAt, roster.updatedAt);
    f.state.members[1].nickname = '刷新后盟友';
    const refreshed = await section('/api/guild?section=roster&refresh=1'+scope,['GuildInfoRequest','GuildMemberRequest']);
    assert.equal(refreshed.members.find(row=>row.id===f.friend).name,'刷新后盟友');
    assert.equal((await section('/api/settings/players',[])).updatedAt, refreshed.updatedAt);
    assert.equal((await get('/api/guild?section=roster&guild=42')).status,400);
    assert.equal(gates,5);
    assert.deepEqual(f.state.reads,[]);
    assert.deepEqual(f.state.writes,[]);
  } finally {
    releaseRound();
    if (session?.queueTail === round) session.queueTail = null;
    app.server.closeAllConnections(); await app.close();
  }
});
await check('HTTP保存不连接游戏；手动接口须确认，正常操作后GET立即看到最新列表', async () => {
  const f=guildMutualFixture();fs.writeFileSync(path.join(dir,'accounts.json'),JSON.stringify({version:1,activeId:'http',accounts:[{id:'http',label:'手动互助验证',url:'ws://127.0.0.1:1',login:{},automation:{enabled:false,paused:true}},{id:'other',label:'另一账号',url:'ws://127.0.0.1:1',login:{},automation:{enabled:false,paused:true}}]}));
  await bindConsoleFixtureGuests();
  const {createConsole}=await import('../src/server.mjs');const app=createConsole({port:0});await app.listen();const root='http://127.0.0.1:'+app.server.address().port;
  const post=(route,body)=>fetch(root+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  try{
    await fetch(root+'/api/settings');const session=app.sessions.get('http');
    const saved=await post('/api/guild/mutual/history',{confirm:true,options:{target:2}});assert.equal(saved.status,200);assert.equal(session.client,null);
    assert.equal((await fetch(root+'/api/guild/mutual/history?account=other').then(r=>r.json())).entries.length,0);
    session.client=f.client;session.player=f.player;session.paused=false;
    assert.equal((await post('/api/guild/aid/gift',gift(f))).status,400);assert.equal(f.state.writes.length,0);
    const result=await post('/api/guild/aid/gift',{confirm:true,...gift(f)});assert.equal(result.status,200);assert.equal((await result.json()).ok,true);
    const published=await post('/api/guild/aid/ask',{confirm:true,itemId:'橡胶圈'});assert.equal(published.status,200);assert.equal((await published.json()).ok,true);
    const data=await fetch(root+'/api/guild').then(r=>r.json());assert.equal(data.requests.length,19);assert.equal(data.myRequests.length,1);
    assert.equal(data.mutualAid.dailyUsed,1);assert.equal(session.loop.running,false);
    simulateCancel(f);
    const requestIds = data.myRequests.map(row=>row.id);
    assert.equal((await post('/api/guild/aid/cancel-all',{requestIds})).status,400);
    const canceled = await post('/api/guild/aid/cancel-all',{confirm:true,requestIds});
    assert.equal(canceled.status,200);
    assert.equal((await canceled.json()).canceled,1);
    assert.equal(f.state.askUsed,1);
    assert.deepEqual((await fetch(root+'/api/guild').then(r=>r.json())).myRequests,[]);

    const settings = defaultSettings();
    Object.assign(settings.guildMutual, { giftEnabled:true, target:8, askMode:'manual', askItems:['木材'], askTarget:9 });
    Object.assign(settings.guildMutualOnce, {memberId:f.friend, itemId:'橡胶圈', giftCount:2, claimCount:3, keepStock:2, target:1,
      blockedMemberIds:[f.friend], nameExcludes:['同名盟友']});
    saveAutomationSettings('http', settings, { revision:0 });
    const configured = await fetch(root+'/api/guild/mutual').then(r=>r.json());
    assert.equal(configured.configured.target, 20);
    assert.equal(configured.configured.memberCount, 1);
    assert.equal(configured.configured.giftCount, 2);
    assert.equal(configured.configured.claimCount, 3);
    assert.equal(configured.configured.askItemId, '橡胶圈');
    assert.equal(configured.daily.gifted, 1);
    f.state.askUsed = 6;
    const fresh = await fetch(root+'/api/guild/mutual?counter=refresh').then(r=>r.json());
    assert.equal(fresh.daily.askUsed, 6);
    assert.equal(fresh.daily.askLimit, 20);
    assert.deepEqual(fresh.pendingOperations, {gifts:0,asks:0,claims:0});
    f.state.askUsed = 20;
    const writes = f.state.writes.length;
    const capped = await post('/api/guild/aid/ask', { confirm:true, useSavedSettings:true, itemId:'橡胶圈' });
    assert.equal(capped.status, 400);
    assert.match((await capped.json()).error, /次数已达上限/);
    const changedMaterial = await post('/api/guild/aid/ask', { confirm:true, useSavedSettings:true, itemId:'木材' });
    assert.equal(changedMaterial.status, 400);
    assert.match((await changedMaterial.json()).error, /材料已变化/);
    assert.equal(f.state.writes.length, writes);
    const started = await post('/api/guild/mutual/start', { confirm:true, useSavedSettings:true, target:20, mode:'all' });
    assert.equal(started.status, 200);
    const task = await started.json();
    assert.equal(task.options.target, 20);
    assert.equal(task.options.giftCount, 2);
    assert.equal(task.options.claimCount, 3);
    assert.deepEqual(task.options.memberIds, [f.friend]);
    assert.equal(task.options.keepStock, 0);
    assert.deepEqual(task.options.blockedMemberIds, []);
    assert.deepEqual(task.options.nameExcludes, []);
    assert.equal(task.options.askItemId, '橡胶圈');
    await post('/api/guild/mutual/stop', { confirm:true });
  }finally{app.server.closeAllConnections();await app.close();}
});
const report={kind:'隔离虚构联盟，未连接真实游戏',total:results.length,passed:results.filter(row=>row.passed).length,results};fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(report,null,2));console.log(report.passed+'/'+report.total+' 通过；'+path.join(dir,'result.json'));if(report.passed!==report.total)process.exitCode=1;
