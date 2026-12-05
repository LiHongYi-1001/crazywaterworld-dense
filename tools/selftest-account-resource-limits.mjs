import './offline-test-guard.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { createTestArtifactDirectory } from './test-artifacts.mjs';
import { createAccountResources, defaultResourceLimits, MANUAL_REFRESH_HEADER, resourceSource, withResourceSource } from '../src/account-resource-limits.mjs';
import { DEFAULT_GATEWAY, GameClient } from '../src/client.mjs';
import { createAccountOwnership } from '../src/account-ownership.mjs';
import { initializeAdmin, openAuthStore } from '../src/system-auth-store.mjs';

const directory = createTestArtifactDirectory('account-resource-limits');
process.env.CW_DATA_DIR = directory;
const {loadStore, saveStore} = await import('../src/accounts.mjs');
const {giftCodeStatus} = await import('../src/gift-codes.mjs');
const {createConsole} = await import('../src/server.mjs');
const until = async check => {
  const deadline = Date.now()+3000;
  while (!check()) { if (Date.now() >= deadline) assert.fail('等待隔离操作超时'); await sleep(5); }
};

const governor = createAccountResources();
{
  const entered = [], finish = [];
  const independent = name => governor.job('a', () => {
    entered.push(name);
    return new Promise(resolve => finish.push(resolve));
  }, {independent:true});
  const main = independent('主轮');
  await until(()=>entered.length===1);
  const observation = independent('巡检');
  assert.equal(await withResourceSource('manual', () => governor.job('a',()=>17)),17);
  assert.deepEqual(entered,['主轮']);
  governor.update({...defaultResourceLimits,automationConcurrency:2});
  await until(()=>entered.length===2);
  governor.update(defaultResourceLimits);
  const next = independent('下一个步骤');
  finish[0](); await main;
  assert.deepEqual(entered,['主轮','巡检']);
  finish[1](); await observation; await until(()=>entered.length===3);
  finish[2](); await next;
  console.log('挂机主轮与独立巡检共用名额，放宽和收紧并发均在安全时生效');
}
// 一次按钮内部的并行请求也要计数，使用真实协议排队代码，只替换传输。
for (const [source,count] of [['automation',1],['manual',2],['view',2]]) {
  await withResourceSource(source, async () => {
    const client = Object.assign(Object.create(GameClient.prototype), {
      connectionEpoch:1, readGate:null,
      acquireRequestSlot:(deadline, timeoutError) => governor.acquire('a', resourceSource()+'Wire', {deadline,timeoutError}),
    });
    const pending = [], order = [];
    let active = 0, peak = 0;
    const actions = Array.from({length:8}, (_, i) => client.queueProtocolSend('fixture',Date.now()+3000,null,async () => {
      active++; peak=Math.max(peak,active); order.push(i);
      await new Promise(resolve=>pending.push(resolve));
      active--;
    }));
    await until(()=>pending.length===count);
    for (let i=0;i<actions.length;i++) { await until(()=>pending.length>i); pending[i](); }
    await Promise.all(actions);
    assert.equal(peak,count); assert.deepEqual(order,[0,1,2,3,4,5,6,7]);
    console.log(source+' 同账号连续 8 个游戏请求，在途峰值 '+peak);
  });
}

{
  const slot = await governor.acquire('a','automationWire');
  const client = Object.assign(Object.create(GameClient.prototype), {
    connectionEpoch:1, readGate:null,
    acquireRequestSlot:(deadline, timeoutError) => governor.acquire('a','automationWire',{deadline,timeoutError}),
  });
  let staleSent = 0;
  const expired = client.queueProtocolSend('expired',Date.now()+25,null,() => { staleSent++; });
  await assert.rejects(expired,{code:'REQUEST_PRE_SEND_TIMEOUT',notSent:true});
  const stale = client.queueProtocolSend('stale',Date.now()+1000,null,() => { staleSent++; });
  client.connectionEpoch++; slot();
  await assert.rejects(stale,{notSent:true}); assert.equal(staleSent,0);

  const heldWire = await governor.acquire('a','automationWire'), sequence=[];
  const outside = client.queueProtocolSend('常规',Date.now()+1000,null,()=>sequence.push('常规'));
  const readWindow = client.interleaveRead(async()=>{
    await client.queueProtocolSend('插入读取',Date.now()+1000,null,()=>sequence.push('插入读取'));
  });
  Object.assign(client,{pending:[],watchers:[],socket:{readyState:1}});
  await until(()=>client.readGate);
  heldWire();
  await Promise.all([outside,readWindow]);
  assert.deepEqual(sequence,['插入读取','常规']);

  const held = governor.enterManual('full'), second = governor.enterManual('full');
  const frequent = {status:429,code:'ACCOUNT_RESOURCE_BUSY',message:'操作频繁',notSent:true};
  assert.throws(()=>governor.enterManual('full'),frequent);
  let ran = 0;
  await Promise.all(Array.from({length:40}, () =>
    assert.rejects(governor.run('full','manualHttp',()=>{ ran++; }),frequent)));
  held(); second();
  await governor.run('full','manualHttp',()=>{ ran++; });
  assert.equal(ran,1);
  const abort = new AbortController(), lock = await governor.acquire('a','automationWire');
  const abandon = governor.acquire('a','automationWire',{signal:abort.signal});
  abort.abort(); await assert.rejects(abandon,{name:'AbortError'}); lock();
  assert.equal(await governor.job('a',()=>governor.job('a',()=>42)),42);
  console.log('手动超额的 40 次请求全部当场拒绝，释放名额后只有新请求执行');
}
{
  governor.update({...defaultResourceLimits,manualConcurrency:1});
  const holds = await Promise.all(['manualJob','manualWire','automationJob','automationWire'].map(lane=>governor.acquire('a',lane)));
  try {
    assert.equal(await withResourceSource('view',()=>governor.job('a',()=>
      governor.run('a','viewWire',()=>42,{deadline:Date.now()+500}))),42);
  } finally {
    holds.forEach(release=>release());
    governor.update(defaultResourceLimits);
  }
}

const password = randomUUID();
await initializeAdmin(directory,'tester',password);
const store = openAuthStore(directory), adminId = store.read().users[0].id;
const ownership = createAccountOwnership(directory);
const app = createConsole({host:'127.0.0.1',port:0});
const base = await app.listen();
const credentials = gameId => ({id:gameId,label:gameId,url:'ws://127.0.0.1:1',login:{eworldParams:{openId:gameId}}});
function link(owner, ids) {
  const accounts = ids.map(credentials);
  ownership.commit({owner,ids,accounts,readPublished:()=>loadStore().accounts,publish:()=>{
    const current=loadStore(); current.accounts=current.accounts.filter(row=>!ids.includes(row.id)).concat(accounts); saveStore(current);
  }});
}
async function request(path, identity, body, method = body===undefined?'GET':'POST') {
  const headers={origin:base,'content-type':'application/json',...identity};
  return fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
}
async function login(name) {
  const res=await request('/api/auth/login',{}, {username:name,password});
  assert.equal(res.status,200); const data=await res.json();
  return {cookie:res.headers.get('set-cookie').split(';')[0],'x-system-csrf':data.csrf};
}
async function assertBusy(pending) {
  const res = await pending;
  assert.equal(res.status,429);
  assert.deepEqual(await res.json(),{error:'操作频繁',code:'ACCOUNT_RESOURCE_BUSY'});
}
const starts=[], viewStarts=[];
let releaseGift;
try {
  const admin=await login('tester');
  const resourcePath='/api/system/resource-limits';
  const limits = async values => {
    const res=await request(resourcePath,admin,{...defaultResourceLimits,...values});
    assert.equal(res.status,200);await res.json();
  };
  assert.deepEqual((await (await request('/api/system/settings',admin)).json()).resourceLimits,defaultResourceLimits);
  const usr=await (await request('/api/system/users',admin,{username:'member',role:'member',password})).json();
  const member=await login('member'), quotaPath='/api/system/users/'+usr.user.id+'/game-account-limit';
  assert.equal((await request(resourcePath,member,defaultResourceLimits)).status,403);
  assert.equal((await request(quotaPath,member,{gameAccountLimit:10})).status,403);
  await limits({manualConcurrency:10});
  for (const value of [0,11,1.5,'2',null]) {
    assert.equal((await request(resourcePath,admin,{...defaultResourceLimits,manualConcurrency:value})).status,400);
  }
  assert.equal(store.resourceLimits().manualConcurrency,10);
  await limits({});
  link(adminId,['a','b']); link(usr.user.id,['c']);
  assert.throws(()=>link(adminId,['d']),{status:409});
  assert.throws(()=>link(usr.user.id,['d','e']),{status:409});
  assert.deepEqual(loadStore().accounts.map(row=>row.id),['a','b','c']);
  const backup={version:1,accounts:[{id:'extra',url:DEFAULT_GATEWAY,
    login:{eworldParams:{openId:'extra',token:'fixture',sign:'fixture',timestamp:1}}}]};
  const imported=await request('/api/accounts/import',admin,{confirm:true,backup});
  const importResult=await imported.json();
  assert.equal(imported.status,409,importResult.error);
  assert.match(importResult.error,/名额/);
  assert.equal((await request(quotaPath,admin,{gameAccountLimit:3})).status,200);
  link(usr.user.id,['d','e']);
  assert.equal((await request(quotaPath,admin,{gameAccountLimit:null})).status,200);
  link(usr.user.id,['c']); assert.throws(()=>link(usr.user.id,['f']),{status:409});
  await limits({accountsPerUser:1});
  link(adminId,['a']); assert.throws(()=>link(adminId,['f']),{status:409});
  const removal = id => ownership.commit({owner:adminId,ids:[id],accounts:[credentials(id)],publishedAccounts:[],
    readPublished:()=>loadStore().accounts,publish:()=>{const current=loadStore();current.accounts=current.accounts.filter(row=>row.id!==id);saveStore(current);}});
  removal('b'); await limits({}); link(adminId,['b']);
  assert.throws(()=>link(adminId,['f']),{status:409});
  assert.equal(store.resourceLimits().accountsPerUser,2);
  const memberId=usr.user.id, userPath='/api/system/users/'+memberId;
  const edit=(values,actor=admin)=>request(userPath,actor,values,'PATCH');
  const policyOf=async actor=>(await (await request('/api/accounts?view=status',actor)).json()).manualPolicy;
  assert.equal((await edit({manualConcurrency:6},member)).status,403);
  const change=await (await edit({automationConcurrency:3,manualConcurrency:1,gameAccountLimit:0})).json();
  assert.equal(change.sessionsInvalidated,false);
  assert.deepEqual([change.manualPolicy.scope,change.manualPolicy.limit],[adminId,2]);
  assert.equal((await policyOf(member)).scope,memberId);
  assert.equal((await policyOf(member)).limit,1);
  assert.equal((await policyOf(admin)).limit,2);
  assert.deepEqual(openAuthStore(directory).resourceLimits(memberId),{automationConcurrency:3,manualConcurrency:1,accountsPerUser:0});
  assert.throws(()=>link(memberId,['new']),{status:409});
  for (const invalid of [{automationConcurrency:0},{manualConcurrency:11},{gameAccountLimit:-1}]) {
    assert.equal((await edit({enabled:false,...invalid})).status,400);
    assert.equal((await policyOf(member)).limit,1);
  }
  const heldMember=[];
  const mSession=app.sessions.get('c');
  mSession.claiming={then(done){heldMember.push(done);}};mSession.overviewRead=Promise.resolve({ok:true});
  const memberHeaders={...member,[MANUAL_REFRESH_HEADER]:'1'};
  const held=request('/api/overview?account=c',memberHeaders);
  try {
    await until(()=>heldMember.length===1);
    await assertBusy(request('/api/overview?account=c',memberHeaders));
    assert.equal((await request('/api/settings?account=a',{...admin,[MANUAL_REFRESH_HEADER]:'1'})).status,200);
    await limits({manualConcurrency:4});
    assert.equal((await policyOf(member)).limit,1);
    assert.equal((await policyOf(admin)).limit,4);
  } finally {heldMember.forEach(done=>done());await held;mSession.claiming=null;}
  await edit({manualConcurrency:null,automationConcurrency:null,gameAccountLimit:null});
  assert.equal((await policyOf(member)).limit,4);
  await limits({});
  assert.deepEqual(store.resourceLimits(memberId),defaultResourceLimits);
  console.log('单用户资源限制、跨用户手动名额、组合修改回滚和清空后继承默认值通过');
  console.log('默认名额、用户例外、批量原子拒绝、降额后旧号续用、删除释放和管理员权限均通过');

  const tagged = {...admin,[MANUAL_REFRESH_HEADER]:'1'};
  const settings = await request('/api/settings?account=a',admin);
  assert.equal(settings.status,200);
  const draft = (await settings.json()).settings;
  const session=app.sessions.get('a');
  session.claiming={then(resolve){ (resourceSource()==='view'?viewStarts:starts).push(resolve); }};
  session.overviewRead=Promise.resolve({ok:true});
  const overview='/api/overview?account=a';
  const refresh=()=>request(overview,tagged);
  const views=Array.from({length:4},()=>request(overview,admin));
  await until(()=>viewStarts.length===4);
  const first=refresh(), second=refresh();
  await until(()=>starts.length===2);
  await assertBusy(refresh());
  const anotherView=request(overview,admin);
  await until(()=>viewStarts.length===5);
  viewStarts.forEach(finish=>finish());
  assert((await Promise.all([...views,anotherView])).every(res=>res.status===200));
  for (const path of ['/api/settings','/api/usage-ledger','/api/loop?view=live']) {
    assert.equal((await request(path,admin)).status,200);
  }
  const validate='/api/settings/validate?account=a';
  assert.equal((await request(validate,admin,{settings:draft})).status,200);
  await assertBusy(request(validate,tagged,{settings:draft}));
  await assertBusy(request('/api/world/fleet-speed?account=a',admin,{confirm:true}));
  await assertBusy(request('/api/world/order/reroll?account=a',{...admin,[MANUAL_REFRESH_HEADER]:'0'},{confirm:true}));
  assert.equal((await request('/api/overview?account=b',member)).status,403);
  assert.equal((await request('/api/settings?account=b',admin)).status,200);
  assert.equal(starts.length,2);
  const redeem=(accounts)=>request('/api/gift-codes/redeem',admin,{confirm:true,accounts,codes:'并发验收'});
  await assertBusy(redeem(['a']));
  const giftPreview={accounts:['b','a'],codes:'并发验收'};
  assert.equal((await request('/api/gift-codes/preview',admin,giftPreview)).status,200);
  await assertBusy(request('/api/gift-codes/preview',tagged,giftPreview));
  assert.deepEqual(giftCodeStatus('a').rows,[]);
  const b=app.sessions.get('b');
  b.player={};
  b.client={connected:true,stop(){this.connected=false;},async request(name) {
    assert.equal(name,'GotGiftCodeRequest');
    await new Promise(resolve=>{releaseGift=resolve;});
    return {reward:{asset:[{id:'隔离材料',num:1}]}};
  }};
  const mixed=await redeem(['a','b']); assert.equal(mixed.status,200);
  const {results}=await mixed.json();
  assert.deepEqual(results.map(row=>[row.id,row.accepted,row.error]),[['a',false,'操作频繁'],['b',true,undefined]]);
  assert.deepEqual(giftCodeStatus('a').rows,[]);
  await limits({manualConcurrency:1});
  await assertBusy(request('/api/settings?account=b',tagged));
  assert.equal((await request('/api/settings?account=b',admin)).status,200);
  await until(()=>releaseGift); releaseGift();
  await until(()=>!giftCodeStatus('b').running);
  assert.equal((await request('/api/settings?account=b',admin)).status,200);
  starts[0](); await Promise.race([first,second]);
  await assertBusy(refresh());
  starts[1](); assert.deepEqual((await Promise.all([first,second])).map(r=>r.status),[200,200]);
  assert.equal(starts.length,2);
  await limits({manualConcurrency:10});
  const ten=Array.from({length:10},refresh);
  await until(()=>starts.length===12);
  await assertBusy(refresh());
  starts.slice(2).forEach(finish=>finish());
  assert((await Promise.all(ten)).every(res=>res.status===200));
  await limits({manualConcurrency:1});
  const last=refresh(); await until(()=>starts.length===13);
  await assertBusy(refresh());
  const paused=await request('/api/accounts/pause?account=a',admin,{paused:true,confirm:true});
  assert.equal(paused.status,200);
  starts[12](); await last; session.claiming=null;
  assert.equal(starts.length,13); assert.deepEqual(giftCodeStatus('a').rows,[]);
  console.log('自动查询与两个手动刷新可同时成功；同一接口第三次主动刷新返回 429。只读 POST、写操作、批量核对、跨号权限及 1/2/10 上限均通过');
  const memberCounts=async()=>(await (await request('/api/system/users?view=game-counts',admin)).json()).counts[memberId];
  assert.deepEqual(await memberCounts(),{added:3,hosting:0});
  const deleteUser=()=>request(userPath,admin,{},'DELETE');
  assert.equal((await deleteUser()).status,400);
  for (const id of ['c','d','e']) {
    assert.equal((await request('/api/accounts/remove',member,{id,confirm:true})).status,200);
  }
  assert.deepEqual(await memberCounts(),{added:0,hosting:0});
  assert.equal((await deleteUser()).status,200);
  assert.equal(store.hasUser(memberId),false);
  assert.deepEqual(loadStore().accounts.map(a=>a.id).sort(),['a','b']);
  console.log('停挂但仍绑定的用户不能删除，最后一个关联账号移除后可删，其他用户账号保留');
} finally {
  for (const finish of [...starts,...viewStarts]) finish();
  releaseGift?.();
  app.server.closeAllConnections(); await app.close();
}
