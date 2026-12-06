// 纯内存客户端测试：假codec/socket，无真实协议/账号/文件写入/网络。
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { GameClient, measureGameRequests } from '../src/client.mjs';
import { saveSharedGameFormation } from '../src/lineup-runtime.mjs';
import { createManualShopQueue } from '../src/manual-shop-queue.mjs';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const turn=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(){
 const client=Object.setPrototypeOf(new EventEmitter(),GameClient.prototype),sent=[],closed=[];
 Object.assign(client,{socket:{readyState:1,send:frame=>sent.push(frame),close:(code,reason)=>closed.push({code,reason})},codec:{encode:(name,seq,body)=>({name,seq,body}),decode:value=>value},pending:[],watchers:[],readGate:null,readTail:null,sendOrder:0,sendSeqNo:1,recvSeqNo:null,ackTimer:null,gapTimer:null,tickTimer:null,promptNames:{5:'DENIED'},state:'READY',stopping:false,pingAttempts:new Map(),connectionEpoch:0});
 const reply=(name,body={})=>client.onMessage({seq:0,name,body});
 return {client,sent,closed,reply};
}
let passed=0;async function test(name,fn){await fn();passed++;console.log('PASS '+name);}
await test('阵容计时区分发包排队、游戏有效回包和未回包', async () => {
 const f=fixture(), entered=deferred(), release=deferred(), samples=[];
 try {
  const window=f.client.interleaveRead(async()=>{ entered.resolve(); await release.promise; });
  await entered.promise;
  const reading=measureGameRequests(()=>f.client.request('OnWaterRequest',{},'OnWaterResponse',1000),row=>samples.push(row));
  await delay(35);
  assert.deepEqual(f.sent,[]);
  release.resolve();
  await window;
  await turn();
  assert.equal(f.sent[0].name,'OnWaterRequest');
  await delay(25);
  f.reply('OnWaterResponse',{building:[]});
  assert.deepEqual(await reading,{building:[]});
  assert.equal(samples[0].outcome,'reply');
  assert.ok(samples[0].wireQueueMs>=25,samples[0]);
  assert.ok(samples[0].sentWaitMs>=15,samples[0]);
  await measureGameRequests(async()=>{
   await assert.rejects(f.client.request('AllHeroRequest',{},'AllHeroResponse',1000,{beforeSend:()=>false}),{notSent:true});
   await assert.rejects(f.client.request('AllHeroRequest',{},'AllHeroResponse',20),{code:'REQUEST_RESPONSE_TIMEOUT'});
  },row=>samples.push(row));
  assert.equal(samples[1].outcome,'not-sent');
  assert.equal(samples[1].sentWaitMs,0);
  assert.equal(samples[2].outcome,'no-reply');
  assert.ok(samples[2].sentWaitMs>=15);
 } finally { f.client.stop(); }
});
await test('联盟科技使用独占协议时隙，写入白名单与后续帧顺序正确',async()=>{
 const f=fixture();
 try {
  const previous=f.client.request('OldRequest',{},'OldResponse',1000);
  const short=f.client.interleaveGuildTech(async()=>{
   await assert.rejects(f.client.request('OtherWriteRequest',{}),error=>error.notSent&&/不允许/.test(error.message));
   return f.client.request('UpgradeGuildTechRequest',{techId:8},'UpgradeGuildTechResponse',1000);
  });
  await turn();
  assert.deepEqual(f.sent.map(row=>row.name),['OldRequest']);
  f.reply('OldResponse');await previous;await delay(10);
  assert.deepEqual(f.sent.map(row=>row.name),['OldRequest','UpgradeGuildTechRequest']);
  const next=f.client.request('NextRequest',{},'NextResponse',1000);
  assert.equal(f.sent.length,2);
  f.reply('UpgradeGuildTechResponse',{tech:{techId:8,level:2}});
  assert.equal((await short).tech.level,2);
  await turn();f.reply('NextResponse');await next;
  assert.deepEqual(f.sent.map(row=>row.name),['OldRequest','UpgradeGuildTechRequest','NextRequest']);
 } finally { f.client.stop(); }
});
await test('获取时隙超时拒绝，不发送读请求也不扰动旧请求',async()=>{const f=fixture();try{const original=f.client.request('OldRequest',{},'OldResponse',1000);const rejected=assert.rejects(f.client.interleaveRead(()=>f.client.request('ReadRequest',{}),{acquireTimeout:1}),/安全读取时隙/);await rejected;assert.deepEqual(f.sent.map(r=>r.name),['OldRequest']);assert.equal(f.client.pending.length,1);f.reply('OldResponse',{ok:true});assert.deepEqual(await original,{ok:true});assert.equal(f.client.readGate,null);}finally{f.client.stop();}});
await test('读执行超过获取限时仍持门，写直到读结算才发送',async()=>{const f=fixture();try{const entered=deferred();const read=f.client.interleaveRead(()=>{entered.resolve();return f.client.request('ReadRequest',{},'ReadResponse',1000);},{acquireTimeout:1});await entered.promise;await turn();const write=f.client.request('WriteRequest',{},'WriteResponse',1000);await delay(12);assert.deepEqual(f.sent.map(r=>r.name),['ReadRequest']);assert.equal(f.client.pending.length,1);f.reply('ReadResponse',{value:1});assert.deepEqual(await read,{value:1});await turn();assert.deepEqual(f.sent.map(r=>r.name),['ReadRequest','WriteRequest']);f.reply('WriteResponse');await write;}finally{f.client.stop();}});
await test('读request超时关闭旧连接，排队写不发送',async()=>{const f=fixture();try{const entered=deferred();const read=f.client.interleaveRead(()=>{entered.resolve();return f.client.request('ReadRequest',{},['OkResponse','GotRewardResponse'],10);});const readRejected=assert.rejects(read,/OkResponse or GotRewardResponse/);await entered.promise;await turn();const writeRejected=assert.rejects(f.client.request('WriteRequest',{},'WriteResponse',1000),/not connected/);await Promise.all([readRejected,writeRejected]);assert.equal(f.closed.length,1);assert.equal(f.client.connected,false);assert.equal(f.client.pending.length,0);assert.deepEqual(f.sent.map(r=>r.name),['ReadRequest']);}finally{f.client.stop();}});
await test('读取拒绝Prompt归于读取，后续写不被拒绝',async()=>{const f=fixture();try{const entered=deferred();const read=f.client.interleaveRead(()=>{entered.resolve();return f.client.request('ReadRequest',{},'ReadResponse',1000);});const reject=assert.rejects(read,error=>error.request==='ReadRequest'&&!!error.prompt);await entered.promise;await turn();const write=f.client.request('WriteRequest',{},'WriteResponse',1000);f.reply('PromptResponse',{prompt:5,args:['denied']});await reject;await turn();assert.equal(f.client.pending[0].name,'WriteRequest');f.reply('WriteResponse',{ok:true});assert.deepEqual(await write,{ok:true});}finally{f.client.stop();}});
await test('sendWatch在门外排队且Prompt准确归属',async()=>{const f=fixture();try{const release=deferred(),entered=deferred();const read=f.client.interleaveRead(async()=>{entered.resolve();await release.promise;});await entered.promise;await turn();const watch=f.client.sendWatch('WatchRequest',{}, {window:1000});const rejection=assert.rejects(watch,error=>error.request==='WatchRequest');assert.equal(f.sent.length,0);release.resolve();await read;await turn();assert.equal(f.client.watchers.length,1);f.reply('PromptResponse',{prompt:5});await rejection;assert.equal(f.client.watchers.length,0);}finally{f.client.stop();}});
await test('现有sendWatch窗口结束后才允许插读',async()=>{const f=fixture();try{const watch=f.client.sendWatch('ExistingWatchRequest',{}, {window:12});let ran=false;const read=f.client.interleaveRead(()=>{ran=true;return 7;},{acquireTimeout:100});await turn();assert.equal(ran,false);await watch;assert.equal(await read,7);assert.equal(ran,true);}finally{f.client.stop();}});
await test('断线终止读与排队写并清理门',async()=>{const f=fixture();try{const entered=deferred();const read=f.client.interleaveRead(()=>{entered.resolve();return f.client.request('ReadRequest',{},'ReadResponse',1000);});const rejection=assert.rejects(read,/断开/);await entered.promise;await turn();const write=assert.rejects(f.client.request('WriteRequest',{},'WriteResponse',1000),/not connected/);f.client.onClose({code:1006});await Promise.all([rejection,write]);assert.equal(f.client.readGate,null);assert.equal(f.client.pending.length,0);assert.equal(f.sent.length,1);}finally{f.client.stop();}});
await test('多读串行、嵌套读无死锁、抛错后可继续',async()=>{const f=fixture();try{const order=[],release=deferred(),entered=deferred();const one=f.client.interleaveRead(async()=>{order.push('one');entered.resolve();await release.promise;await f.client.interleaveRead(()=>order.push('nested'));order.push('one-end');});await entered.promise;await turn();const two=f.client.interleaveRead(()=>order.push('two'));await turn();assert.deepEqual(order,['one']);release.resolve();await Promise.all([one,two]);assert.deepEqual(order,['one','nested','one-end','two']);await assert.rejects(f.client.interleaveRead(()=>{throw Error('oops');}),/oops/);assert.equal(await f.client.interleaveRead(()=>3),3);}finally{f.client.stop();}});
await test('遗漏await的读请求结算前不放行；逃逸上下文不发新包',async()=>{const f=fixture();try{let outstanding,late;const release=deferred();const read=f.client.interleaveRead(()=>{outstanding=f.client.request('ReadRequest',{},'ReadResponse',1000);late=release.promise.then(()=>f.client.request('LateRequest',{},'LateResponse',1000));});await turn();const write=f.client.request('WriteRequest',{},'WriteResponse',1000);await turn();assert.equal(f.sent.length,1);const lateRejected=assert.rejects(late,/读取任务已结束/);release.resolve();await lateRejected;f.reply('ReadResponse');await outstanding;await read;await turn();f.reply('WriteResponse');await write;assert.deepEqual(f.sent.map(r=>r.name),['ReadRequest','WriteRequest']);}finally{f.client.stop();}});
await test('多候选回包任一完成，单字符串不误匹配，按最早匹配顺序',async()=>{const f=fixture();try{const one=f.client.request('RewardARequest',{},['GotRewardResponse','OkResponse'],1000);const other=f.client.request('OtherRequest',{},'OtherResponse',1000);f.reply('UnrelatedResponse');assert.equal(f.client.pending.length,2);f.reply('OkResponse',{id:1});assert.deepEqual(await one,{id:1});assert.equal(f.client.pending[0].name,'OtherRequest');const two=f.client.request('RewardBRequest',{},['GotRewardResponse','OkResponse'],1000);f.reply('GotRewardResponse',{id:2});assert.deepEqual(await two,{id:2});f.reply('OtherResponse',{id:3});assert.deepEqual(await other,{id:3});const a=f.client.request('ARequest',{},['OkResponse'],1000),b=f.client.request('BRequest',{},['OkResponse'],1000);f.reply('OkResponse',{order:1});f.reply('OkResponse',{order:2});assert.deepEqual(await a,{order:1});assert.deepEqual(await b,{order:2});}finally{f.client.stop();}});
await test('读内部Promise.all仍单请求在途，sendWatch也经过同一门',async()=>{const f=fixture();try{const read=f.client.interleaveRead(()=>Promise.all([f.client.request('ARequest',{},'AResponse',1000),f.client.request('BRequest',{},'BResponse',1000),f.client.sendWatch('CRequest',{}, {window:5})]));await turn();assert.deepEqual(f.sent.map(r=>r.name),['ARequest']);assert.equal(f.client.pending.length,1);f.reply('AResponse',{a:1});await turn();assert.deepEqual(f.sent.map(r=>r.name),['ARequest','BRequest']);assert.equal(f.client.pending.length,1);f.reply('BResponse',{b:2});await turn();assert.deepEqual(f.sent.map(r=>r.name),['ARequest','BRequest','CRequest']);assert.equal(f.client.pending.length,0);const result=await read;assert.deepEqual(result.slice(0,2),[{a:1},{b:2}]);assert.equal(f.client.watchers.length,0);}finally{f.client.stop();}});
await test('外部直接send不绕过读取门，门结束后可发送',async()=>{const f=fixture();try{const release=deferred(),entered=deferred();const read=f.client.interleaveRead(async()=>{entered.resolve();await release.promise;});await entered.promise;await turn();assert.throws(()=>f.client.send('BypassRequest',{}),/直接发送已拒绝/);assert.equal(f.sent.length,0);release.resolve();await read;f.client.send('AfterRequest',{});assert.deepEqual(f.sent.map(r=>r.name),['AfterRequest']);}finally{f.client.stop();}});
await test('背景读取在取得时隙前作废，原请求照常结算',async()=>{
 const f=fixture();
 try{
  const original=f.client.request('ExistingRequest',{},'ExistingResponse',1000);
  let active=true;
  const scan=f.client.interleaveRead(()=>f.client.request('ScanRequest',{}),{whileCurrent:()=>active});
  await turn();
  assert(f.client.readGate);
  active=false;
  await scan;
  assert.equal(f.client.readGate,null);
  assert.deepEqual(f.sent.map(row=>row.name),['ExistingRequest']);
  f.reply('ExistingResponse',{ok:true});
  assert.deepEqual(await original,{ok:true});
 }finally{f.client.stop();}
});
await test('角色归属失效后拦截下一包，已发请求正常接收回执',async()=>{
 const f=fixture();
 try {
  let authorized=true;
  f.client.authorizeSend=()=>authorized;
  const original=f.client.request('ExistingRequest',{},'ExistingResponse',1000);
  authorized=false;
  await assert.rejects(f.client.request('NextRequest',{},'NextResponse',1000), { code:'REQUEST_NOT_SENT', notSent:true });
  assert.equal(f.client.sendSeqNo,2);
  assert.deepEqual(f.sent.map(row=>row.name),['ExistingRequest']);
  f.reply('ExistingResponse',{ok:true});
  assert.deepEqual(await original,{ok:true});
 } finally { f.client.stop(); }
});
await test('门外读取和发送排队超时，放行后也不会迟到发送', async () => {
  const f = fixture(), entered = deferred(), release = deferred();
  try {
    const hold = f.client.interleaveRead(async () => { entered.resolve(); await release.promise; });
    await entered.promise;
    const request = f.client.request('WaitingReadRequest', {}, 'WaitingReadResponse', 20);
    const watch = f.client.sendWatch('WaitingWriteRequest', {}, { window:15, deadline:Date.now() + 40 });
    await Promise.all([request, watch].map(pending => assert.rejects(pending, {
      code:'REQUEST_PRE_SEND_TIMEOUT', notSent:true,
    })));
    assert.ok(f.client.readGate);
    assert.equal(f.sent.length, 0);
    release.resolve();
    await hold;
    await turn();
    assert.equal(f.sent.length, 0);
    assert.equal(f.client.connected, true);
  } finally { release.resolve(); f.client.stop(); }
});
await test('串行协议队列超时不放行后续请求越过在途回包', async () => {
  const f = fixture(), expired = deferred();
  try {
    const hold = f.client.interleaveRead(async () => {
      const first = f.client.request('FirstRequest', {}, 'FirstResponse', 1000);
      const queued = f.client.request('ExpiredRequest', {}, 'ExpiredResponse', 1000, { deadline:Date.now() + 20 });
      const last = f.client.request('LastRequest', {}, 'LastResponse', 1000);
      await assert.rejects(queued, { code:'REQUEST_PRE_SEND_TIMEOUT', notSent:true });
      expired.resolve();
      await first;
      return last;
    });
    await expired.promise;
    assert.deepEqual(f.sent.map(row => row.name), ['FirstRequest']);
    f.reply('FirstResponse');
    await turn();
    assert.deepEqual(f.sent.map(row => row.name), ['FirstRequest','LastRequest']);
    f.reply('LastResponse', { ok:true });
    assert.deepEqual(await hold, { ok:true });
  } finally { f.client.stop(); }
});
await test('安全读取从入队计时，超时的后续读不回收正在使用的门', async () => {
  const f = fixture(), entered = deferred(), release = deferred();
  try {
    const first = f.client.interleaveRead(async () => { entered.resolve(); await release.promise; });
    await entered.promise;
    let launched = false;
    await assert.rejects(f.client.interleaveRead(() => { launched = true; }, { acquireTimeout:20 }), {
      code:'READ_ACQUIRE_TIMEOUT', notSent:true,
    });
    assert.ok(f.client.readGate);
    release.resolve();
    await first;
    await turn();
    assert.equal(launched, false);
    assert.equal(f.client.readGate, null);
  } finally { release.resolve(); f.client.stop(); }
});
await test('已发复核到期标为已发送并隔离旧连接，避免迟到同名回包串单', async () => {
  const f = fixture();
  try {
    const reply = f.client.request('ReadRequest', {}, 'ReadResponse', 1000, { deadline:Date.now() + 25 });
    assert.deepEqual(f.sent.map(row => row.name), ['ReadRequest']);
    await assert.rejects(reply, { code:'REQUEST_RESPONSE_TIMEOUT', sent:true });
    assert.equal(f.closed.length, 1);
    assert.equal(f.client.connected, false);
    assert.equal(f.client.pending.length, 0);
  } finally { f.client.stop(); }
});
await test('阵容读回包稍迟时由原窗口接收，不断线且不混入后续请求', async () => {
  const f = fixture();
  try {
    const reading=f.client.interleaveRead(()=>f.client.request('GetFormationRequest',{},'GetFormationResponse',25),{
      allowedRequests:new Set(['GetFormationRequest']),replyGraceMs:150,
    });
    await turn();
    const next=f.client.request('NextRequest',{},'NextResponse',1000);
    await delay(55);
    assert.deepEqual(f.sent.map(row=>row.name),['GetFormationRequest']);
    f.reply('GetFormationResponse',{formation:{presetId:1}});
    assert.deepEqual(await reading,{formation:{presetId:1}});
    await turn();
    assert.equal(f.sent.at(-1).name,'NextRequest');
    f.reply('NextResponse',{ok:true});await next;
    assert.equal(f.closed.length,0);
  } finally { f.client.stop(); }
});
await test('手动阵容保存回执缺失，按实际阵容确认，只发送一次且连接保持', async () => {
  const f = fixture();
  const formation={presetId:1,heroPositions:[{heroId:'兰博',pos:{x:1,y:2}}],petUid:'0'};
  try {
    const options={beforeSend:()=>true,enabled:()=>f.client.connected};
    const saved=f.client.protocolWindow(()=>saveSharedGameFormation(f.client,formation,options),{
      allowedRequests:new Set(['SaveFormationRequest','GetFormationRequest']),
    });
    await turn();
    assert.deepEqual(f.sent.map(row=>row.name),['SaveFormationRequest']);
    const deadline=Date.now()+1000;
    while(f.sent.length<2 && Date.now()<deadline)await delay(5);
    assert.deepEqual(f.sent.map(row=>row.name),['SaveFormationRequest','GetFormationRequest']);
    f.reply('GetFormationResponse',{formation});
    assert.deepEqual(await saved,formation);
    assert.equal(f.closed.length,0);
  } finally { f.client.stop(); }
});
await test('手动阵容等待检查点超时，旧队列恢复后也不补发',async()=>{
  const queue=createManualShopQueue(), ahead=deferred();
  let waiting, starts=0;
  const scheduled=queue.schedule(run=>waiting=ahead.promise.then(run),()=>{starts++;},{startTimeout:25});
  await assert.rejects(scheduled,{notSent:true});
  await queue.checkpoint();
  ahead.resolve();
  await assert.rejects(waiting,{notSent:true});
  assert.equal(starts,0);
});
await test('迟到的海兽离岗拒绝仍报告原因，连接保留且不再次保存', async () => {
  const f = fixture();
  const formation={presetId:1,heroPositions:[{heroId:'兰博',pos:{x:1,y:2}}],petUid:'9007199254740993'};
  try {
    const result=saveSharedGameFormation(f.client,formation,{beforeSend:()=>true,enabled:()=>f.client.connected});
    const rejected=assert.rejects(result,{message:'server prompt: pet not fighting',request:'GetFormationRequest'});
    const deadline=Date.now()+1000;
    while(f.sent.length<2 && Date.now()<deadline)await delay(5);
    assert.deepEqual(f.sent.map(row=>row.name),['SaveFormationRequest','GetFormationRequest']);
    f.reply('PromptResponse',{prompt:5,args:['pet not fighting']});
    await rejected;
    assert.equal(f.closed.length,0);
  } finally { f.client.stop(); }
});
await test('剩余预算不够完整观察时不发送，最终写入门也检查截止时间', async () => {
  const f = fixture(), actualNow = Date.now;
  let time = actualNow();
  Date.now = () => time;
  try {
    await assert.rejects(f.client.sendWatch('WatchRequest', {}, { window:50, deadline:time + 20 }), {
      code:'REQUEST_PRE_SEND_TIMEOUT', notSent:true,
    });
    const deadline = time + 50;
    f.client.on('frame', () => { time = deadline; });
    await assert.rejects(f.client.request('ReadRequest', {}, 'ReadResponse', 1000, { deadline }), {
      code:'REQUEST_PRE_SEND_TIMEOUT', notSent:true,
    });
    assert.equal(f.sent.length, 0);
    assert.equal(f.client.pending.length, 0);
    assert.equal(f.client.watchers.length, 0);
  } finally { Date.now = actualNow; f.client.stop(); }
});
console.log('PASS merge client: '+passed+' cases');
