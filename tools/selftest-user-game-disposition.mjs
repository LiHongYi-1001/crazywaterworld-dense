import './offline-test-guard.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';

const directory=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'cw-user-games-'));
process.env.CW_DATA_DIR=directory;
const {saveStore,loadStore,registeredAccountIds}=await import('../src/accounts.mjs');
const {initializeAdmin,openAuthStore}=await import('../src/system-auth-store.mjs');
const {createAccountOwnership}=await import('../src/account-ownership.mjs');
const {createConsole}=await import('../src/server.mjs');
const {loadAutomationSettings,saveAutomationSettings}=await import('../src/automation-settings.mjs');
const {migrateTenantStorage}=await import('../src/tenant-storage-migration.mjs');
const {tenantDirectory,tenantAccountDirectory}=await import('../src/tenant-data.mjs');
const {resolveTenantVerification}=await import('../src/tenant-verification.mjs');
const {startSceneLedgers,bindSceneVerification,sceneVerification}=await import('../src/scene-verification.mjs');
const {scopedBusinessFile,writeLedgerJson,readLedgerJson,sqliteMerchantJournal,merchantLedgerName}=await import('../src/business-ledger-store.mjs');
const {atomicJson,readJson}=await import('../src/json-store.mjs');
const {createSettingsHistory}=await import('../src/settings-history.mjs');
const password=randomUUID(), store=openAuthStore(directory);
await initializeAdmin(directory,'operator',password);
const admin=store.read().users[0];
store.update(data=>{
  for(const username of ['original','receiver','empty-user'])data.users.push({...admin,id:username,username,displayName:username,role:'member',gameAccountLimit:username==='receiver'?1:3});
});
const ownership=createAccountOwnership(directory);
const make=id=>({id,label:id,url:'ws://127.0.0.1:1',login:{worldId:11,eworldParams:{openId:id}},automation:{enabled:false,paused:true}});
const games=['game-a','game-b','game-c'].map(make);
for(const [index,game] of games.entries())ownership.claim([game.id],index<2?'original':'receiver',[],{
  accounts:[game],proofs:[{id:game.id,bornWorldId:'11',roleId:String(100+index)}]});
saveStore({version:1,activeId:'game-a',accounts:games});
const split=!process.argv.includes('--shared');
if(split)migrateTenantStorage(directory);
const src=split?tenantDirectory(directory,'original'):directory;
const dst=split?tenantDirectory(directory,'receiver'):directory;
const prefs=loadAutomationSettings('game-a');
prefs.settings.factory.enabled=true;
const saved=saveAutomationSettings('game-a',prefs.settings,{revision:prefs.revision});
const originalReceiver=loadAutomationSettings('game-c');
originalReceiver.settings.factory.enabled=false;
const kept=saveAutomationSettings('game-c',originalReceiver.settings,{revision:originalReceiver.revision});
const snapshots=createSettingsHistory(directory), snap=snapshots.save('original','game-a','原角色方案',saved.settings);
const gift=id=>scopedBusinessFile(path.join(directory,'gift-codes-'+id+'.json'),{account:id});
const pendingCode=[{code:'fixture-code',status:'unknown'}];
writeLedgerJson(gift('game-a'),pendingCode);
const merchantFile=id=>scopedBusinessFile(path.join(directory,merchantLedgerName),{account:id});
if(split){
  sqliteMerchantJournal(merchantFile('game-a')).save('game-a','8001',{profit:17});
  atomicJson(path.join(src,'ewan-device.json'),{test:'original-only'});
}
atomicJson(path.join(src,'gift-code-auto.json'),[JSON.stringify(['original','game-a'])]);
const privateName='gift-code-manual-'+createHash('sha256').update('original').digest('hex')+'.json';
if(split)writeLedgerJson(path.join(src,privateName),[['fixture-private','']]);
const ledgers=startSceneLedgers(directory);
const flow=(kind,id='game-a')=>{
  const client={},player={worldId:'11',playerId:'100'};
  bindSceneVerification(client,{account:id,player:()=>player,ledgers});
  return sceneVerification(client,kind,'fixture','隔离测试');
};
const pending=await flow('mail').prepare({label:'未决测试'});await flow('mail').transition(pending,'sent');
const checked=await flow('mainline').prepare({label:'已确认测试'},{guardKey:'handled-test',guardUntil:Date.now()+3600000});
await flow('mainline').transition(checked,'confirmed');await ledgers.sync();
const history=ledgers.history('game-a',{limit:100});
let app,base;
async function start(){app=createConsole({host:'127.0.0.1',port:0});base=await app.listen();}
async function close(){app.server.closeAllConnections();await app.close();app=null;}
async function req(resource,actor={},body,method=body===undefined?'GET':'POST') {
  const response=await fetch(base+resource,{method,headers:{origin:base,'content-type':'application/json',...actor},
    body:body===undefined?undefined:JSON.stringify(body)});
  return {status:response.status,body:await response.json()};
}
async function login(username){
  const result=await fetch(base+'/api/auth/login',{method:'POST',headers:{origin:base,'content-type':'application/json'},
    body:JSON.stringify({username,password})});
  assert(result.ok);return {cookie:result.headers.get('set-cookie').split(';')[0],'x-system-csrf':(await result.json()).csrf};
}
const endpoint=owner=>'/api/system/users/'+owner+'/game-accounts';
try {
  await start();
  const actor=await login('operator'),original=await login('original'),receiver=await login('receiver');
  const preview=async owner=>(await req(endpoint(owner),actor)).body;
  const input={mode:'transfer',target:'receiver',confirm:true,selection:(await preview('original')).selection};
  for(const [change,status] of [[{target:'original'},400],[{target:'missing-user'},400],[{confirm:false},400],[{selection:'stale'},409]])
    assert.equal((await req(endpoint('original'),actor,{...input,...change})).status,status);
  assert.equal((await req(endpoint('original'),original,input)).status,403);
  assert.equal((await req(endpoint(admin.id),actor,{mode:'remove-delete',confirm:true,selection:(await preview(admin.id)).selection})).status,400);
  assert.equal(ownership.pendingDisposition(),null);
  await req('/api/accounts',original);
  const s=app.sessions.get('game-a'), controller=new AbortController();
  s.paused=false;s.loop.running=true;s.loop.owner='original';s.loop.controller=controller;
  s.loop.job=new Promise(resolve=>controller.signal.addEventListener('abort',()=>{s.loop.running=false;resolve();},{once:true}));
  assert.equal((await req(endpoint('original'),actor,input)).status,200);
  assert(controller.signal.aborted);assert(!app.sessions.has('game-a'));
  assert.equal(store.hasUser('original'),true);
  assert.equal((await req('/api/settings?account=game-a',original)).status,403);
  const received=await req('/api/accounts',receiver);
  assert.deepEqual(received.body.accounts.map(a=>a.id).sort(),['game-a','game-b','game-c']);
  assert.equal(store.gameAccountLimit('receiver'),1);
  assert.throws(()=>ownership.assertCapacity('receiver',loadStore().accounts,['extra']),/名额不足/);
  assert(loadStore().accounts.filter(a=>a.id!=='game-c').every(a=>a.automation.paused && !a.automation.enabled));
  assert.equal(ownership.roleAccount({bornWorldId:'11',roleId:'100'},'receiver'),'game-a');
  assert.deepEqual(loadAutomationSettings('game-a'),saved);
  assert.deepEqual(loadAutomationSettings('game-c'),kept);
  assert(snapshots.list('receiver','game-a').some(r=>r.id===snap.id));
  assert.deepEqual(snapshots.list('original','game-a'),[]);
  assert(readJson(path.join(dst,'gift-code-auto.json')).includes(JSON.stringify(['receiver','game-a'])));
  assert.deepEqual(readLedgerJson(gift('game-a'),[]),pendingCode);
  assert.equal(flow('mail').pending()[0].id,pending.id);
  assert.equal(flow('mainline').handled('handled-test'),true);
  assert.deepEqual(ledgers.history('game-a',{limit:100}),history);
  if(split){
    assert.equal(sqliteMerchantJournal(merchantFile('game-a')).read('game-a','8001').profit,17);
    assert(fs.existsSync(path.join(src,'ewan-device.json')));assert(!fs.existsSync(path.join(dst,'ewan-device.json')));
    assert.deepEqual(readLedgerJson(path.join(dst,privateName),[]),[]);
    assert(!fs.existsSync(tenantAccountDirectory(directory,'original','game-a')));
  }
  console.log('跨名额移交、停止旧托管、原用户失去访问权、接收方配额、配置快照、SQLite 未决/防重和流水通过');

  // 模拟收到明确授权后进程退出。分库场景另模拟目录已移动、归属索引尚未来得及提交。
  const second={source:'receiver',target:'original',mode:'transfer-delete',actor:'operator',selection:(await preview('receiver')).selection};
  await close();
  await ledgers.close();
  ownership.beginDisposition(second,()=>loadStore().accounts,()=>{});
  assert.equal(ownership.ownerOf('game-a'),null);
  if(split){
    assert(resolveTenantVerification(directory,'receiver','game-a'));
    const to=tenantAccountDirectory(directory,'original','game-a');
    fs.mkdirSync(path.dirname(to),{recursive:true});fs.renameSync(tenantAccountDirectory(directory,'receiver','game-a'),to);
  }
  await start();
  assert.equal(ownership.pendingDisposition(),null);
  assert.equal(store.hasUser('receiver'),false);assert.equal(ownership.ownerOf('game-a'),'original');
  assert.equal(store.read().audit.filter(r=>r.action==='移交游戏账号并删除用户').length,1);
  const nextAdmin=await login('operator');
  const cascade=await req(endpoint('original'),nextAdmin,{mode:'remove-delete',confirm:true,
    selection:(await req(endpoint('original'),nextAdmin)).body.selection});
  assert.equal(cascade.status,200,JSON.stringify(cascade.body));assert.equal(cascade.body.count,3);
  assert.deepEqual([...registeredAccountIds()],[]);assert(!store.hasUser('original'));
  assert(store.hasUser('empty-user'));assert(store.hasUser(admin.id));
  console.log('中断后启动续接、移交并删用户、关联删除及最后管理员保护通过');
} finally {
  if(app)await close();
  await ledgers.close();
  const target=fs.realpathSync(directory);
  if(path.dirname(target)===fs.realpathSync(os.tmpdir()) && path.basename(target).startsWith('cw-user-games-'))fs.rmSync(target,{recursive:true,force:true});
}
