import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createAccountOwnership } from '../src/account-ownership.mjs';
import { atomicJson } from '../src/json-store.mjs';
import { bindCliMail, bindSceneVerification, sceneVerification, startSceneLedgers } from '../src/scene-verification.mjs';
import { claimTenantStorage, tenantKey, tenantStorageMarker } from '../src/tenant-data.mjs';
import { resolveTenantVerification, stageTenantVerification } from '../src/tenant-verification.mjs';
import { rebuildVerificationHistory } from '../src/verification-history-migration.mjs';
import { activateUsageLedgerSQLite,prepareUsageLedgerSQLite } from '../src/usage-ledger-migration.mjs';
import { activateUsageLedgerShards,prepareUsageLedgerShards } from '../src/usage-ledger-shard-migration.mjs';

const parent = fs.realpathSync(os.tmpdir());
const directory = fs.mkdtempSync(path.join(parent,'cw-tenant-verification-'));
const stage = fs.mkdtempSync(path.join(directory,'candidate-'));
const clock = Date.now(), warnings = [];
const usageFile = path.join(directory,'automation-usage.json');
const owners = ['test-user-a','test-user-b'], accounts = ['test-game-a','test-game-b'];
const role = {worldId:'44',playerId:'9007199254740998'};
const password = {algorithm:'scrypt-v1',salt:'0'.repeat(32),hash:'0'.repeat(128)};
const users = owners.map((id,index)=>({id,username:id,displayName:id,role:index?'member':'admin',enabled:true,authVersion:1,password}));
const facts = {request:'TestRequest',label:'隔离测试'};
let ledgers, cliClose, guard;

function createFlow(account,kind,scope,options) {
  const client = {};
  bindSceneVerification(client,{account,player:()=>role,ledgers});
  return sceneVerification(client,kind,scope,'隔离测试',options);
}

try {
  atomicJson(path.join(directory,'system-auth.json'),{version:1,enabled:true,users,audit:[]});
  const ownership = createAccountOwnership(directory);
  owners.forEach((owner,index)=>ownership.claim([accounts[index]],owner));
  const open = () => startSceneLedgers(directory,message=>warnings.push(message));
  const stageOptions = {ownerOf:account=>ownership.assignedOwnerOf(account)};
  atomicJson(usageFile,{version:1,accounts:{}});
  prepareUsageLedgerSQLite(usageFile);
  activateUsageLedgerSQLite(usageFile);
  ledgers=open();
  const mail=createFlow(accounts[0],'mail','mail:101');
  const opened=await mail.prepare(facts,{guardKey:'attachment-active',guardUntil:clock+3600000});
  await mail.transition(opened,'sent');
  const reward=createFlow(accounts[0],'orderReward','orders');
  const settled=await reward.prepare(facts,{guardKey:'already-rewarded',guardUntil:clock+3600000});
  await reward.transition(settled,'confirmed');
  const challenge=createFlow(accounts[1],'mainline','chapter');
  const pending=await challenge.prepare(facts);
  await challenge.transition(pending,'unknown',{source:'模拟超时'});
  const core=createFlow(accounts[0],'fleetFormation','fleet:1');
  const corePending=await core.prepare(facts);
  await core.transition(corePending,'sent');
  await ledgers.sync();
  const legacyHistory = ledgers.history(accounts[0],{limit:100});
  assert(legacyHistory.some(row=>row.operationId===opened.id && row.phase==='sent'));
  await ledgers.close();
  ledgers=null;
  const usageShards=prepareUsageLedgerShards(usageFile);
  activateUsageLedgerShards(usageFile,usageShards.migrationId);

  assert.throws(()=>stageTenantVerification(directory,stage,{ownerOf:()=>null}),/无法确认归属/);
  const migrated=stageTenantVerification(directory,stage,stageOptions);
  assert.equal(migrated.accounts,2);
  assert(migrated.rewards>0 && migrated.challenge>0 && migrated.history>0);
  fs.renameSync(path.join(stage,'system-users'),path.join(directory,'system-users'));
  atomicJson(tenantStorageMarker(directory),{
    version:1,backend:'tenant-storage',migrationId:randomUUID(),ownerHashes:owners.map(tenantKey),
  });
  for (const name of ['reward-verification.sqlite','challenge-verification.sqlite','verification-history.sqlite'])
    fs.renameSync(path.join(directory,name),path.join(stage,name));

  guard=claimTenantStorage(directory);
  ledgers=open();
  const afterMail=createFlow(accounts[0],'mail','mail:101');
  assert.equal(afterMail.pending()[0]?.id,opened.id);
  assert.equal(createFlow(accounts[0],'orderReward','orders',{readOnly:true}).handled('already-rewarded'),true);
  assert.deepEqual(ledgers.history(accounts[0],{limit:100}),legacyHistory);
  await afterMail.transition(opened,'confirmed',{source:'重启后核对'});
  await createFlow(accounts[0],'fleetFormation','fleet:1').transition(corePending,'confirmed');
  assert.equal(createFlow(accounts[1],'mainline','chapter',{readOnly:true}).pending()[0]?.id,pending.id);
  await ledgers.sync();
  assert.deepEqual(ledgers.history(accounts[0],{limit:100})
    .filter(row=>row.operationId===opened.id).map(row=>row.phase).sort(),['confirmed','prepared','sent']);
  assert.deepEqual(ledgers.history(accounts[0],{limit:100})
    .filter(row=>row.operationId===corePending.id).map(row=>row.phase).sort(),['confirmed','prepared','sent']);
  assert(!ledgers.history(accounts[1],{limit:100}).some(row=>row.operationId===opened.id));
  assert.throws(()=>resolveTenantVerification(directory,owners[1],accounts[0],{create:true}),/尚未迁到/);
  assert.throws(()=>rebuildVerificationHistory(directory),/已有写入线程/);

  const fresh='test-game-new';
  ownership.claim([fresh],owners[1]);
  assert.deepEqual(ledgers.history(fresh,{limit:100}),[]);
  assert.equal(resolveTenantVerification(directory,owners[1],fresh),null);
  await createFlow(fresh,'mainline','chapter').prepare(facts);
  await ledgers.sync();
  assert.equal(ledgers.history(fresh,{limit:100}).length,1);
  await ledgers.close();
  ledgers=null;
  guard.release();
  guard=null;

  const rebuilt=rebuildVerificationHistory(directory);
  assert.equal(rebuilt.files,3);
  const cli={};
  cliClose=bindCliMail(cli,{directory,account:accounts[0],player:()=>role});
  const cliMail=sceneVerification(cli,'mail','mail:102');
  assert.equal(cliMail.handled('attachment-active'),true);
  await cliMail.prepare(facts);
  await cliClose();
  cliClose=null;
  ledgers=open();
  assert.equal(createFlow(accounts[0],'mail','mail:102',{readOnly:true}).pending().length,1);
  assert.equal(warnings.length,0,warnings.join('\n'));
  console.log('系统用户和游戏账号核验隔离通过：迁移、待确认、防重、历史游标、CLI 及重建');
} finally {
  try { await cliClose?.();await ledgers?.close(); }
  finally {
    guard?.release();
    assert.equal(path.dirname(fs.realpathSync(directory)),parent);
    assert(path.basename(directory).startsWith('cw-tenant-verification-'));
    fs.rmSync(directory,{recursive:true,force:true});
  }
}
