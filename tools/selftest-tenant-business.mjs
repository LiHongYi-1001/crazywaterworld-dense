import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createAccountOwnership } from '../src/account-ownership.mjs';
import { migrateBusinessLedgers, readBusinessLedgerSnapshot } from '../src/business-ledger-migration.mjs';
import { stageTenantBusiness } from '../src/business-ledger-tenants.mjs';
import { businessLedgerDatabase, closeScopedBusinessLedgers, merchantLedgerName, readLedgerJson, scopedBusinessFile,
  sqliteMerchantJournal, withLedgerLock, writeLedgerJson } from '../src/business-ledger-store.mjs';
import { atomicJson } from '../src/json-store.mjs';
import { openAuthStore } from '../src/system-auth-store.mjs';
import { tenantDirectory, tenantKey, tenantSharedDirectory, tenantStorageMarker } from '../src/tenant-data.mjs';

const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cw-tenant-business-'));
const stage = path.join(root,'stage');
const file = name => path.join(root,name);
const ownerA = 'owner-test-alpha', ownerB = 'owner-test-beta', ownerC = 'owner-test-gamma';
const accountA = 'test-role-a', accountB = 'test-role-b', accountC = 'test-role-c';
const migrationId = randomUUID(), digest = value => createHash('sha256').update(value).digest('hex');
const scoped = (name, subject) => scopedBusinessFile(file(name),subject);
const roleA = {account:accountA,owner:ownerA,roleId:'500',bornWorldId:'100',currentWorldId:'120'};
const roleB = {account:accountB,owner:ownerB,roleId:'600',bornWorldId:'110'};
const manualA = 'gift-code-manual-' + digest(ownerA) + '.json';
const giftA = 'gift-codes-' + accountA + '.json';
const publicGift = 'gift-code-library.json';
const firstSeenA = 'gear-first-seen/' + digest(JSON.stringify('120:500')).slice(0,32) + '.json';
const archivedActivity = 'activity-history/' + '1'.repeat(64) + '.json';
const fakePassword = {algorithm:'scrypt-v1',salt:'0'.repeat(32),hash:'0'.repeat(128)};
function addUser(store,id,username,role='member') {
  store.update(data=>data.users.push({id,username,displayName:username,role,enabled:true,authVersion:1,password:fakePassword}));
}
function save(name,value) {
  fs.mkdirSync(path.dirname(file(name)),{recursive:true});
  atomicJson(file(name),value);
}

try {
  const auth = openAuthStore(root);
  addUser(auth,ownerA,'alpha','admin');
  addUser(auth,ownerB,'beta');
  const ownership = createAccountOwnership(root);
  ownership.claim([accountA],ownerA);
  ownership.claim([accountB],ownerB);
  save(publicGift,{rows:[['public-code','2026-11-26']],codeHistory:[]});
  save(manualA,[['owner-a-only','2026-11-26']]);
  save(giftA,[{code:'pending-code',status:'unknown'}]);
  save(firstSeenA,{ 'equipment:10':500 });
  save(archivedActivity,[{id:'historic',startTime:1,endTime:2}]);
  save('guild-mutual-history.json',{version:1,accounts:{[accountA]:[1],[accountB]:[2]}});
  save('daily-resource-stats.json',{version:1,roles:{
    [digest(accountA) + ':' + digest('120:500')]:{day:'2026-11-26',rows:{}},
    [digest(accountB) + ':' + digest('110:600')]:{day:'2026-11-27',rows:{}},
  }});
  save('lineup-runtime.json',{version:1,accounts:{[accountA]:{phase:'pending',transactionId:'pending-test'}}});
  save(merchantLedgerName,{version:1,accounts:{[accountB]:{'10:20':{record:'retained'}}}});
  migrateBusinessLedgers(root,{journalMode:'delete'});
  const original = readBusinessLedgerSnapshot(root);
  const options = {ownerOf:id=>ownership.assignedOwnerOf(id),accounts:[roleA,roleB],owners:[ownerA,ownerB],migrationId};
  const split = stageTenantBusiness(root,stage,options);
  assert.equal(split.retainedLegacyDocuments,1);
  const a = readBusinessLedgerSnapshot(tenantDirectory(stage,ownerA)).documents;
  const b = readBusinessLedgerSnapshot(tenantDirectory(stage,ownerB)).documents;
  assert.deepEqual(readBusinessLedgerSnapshot(tenantSharedDirectory(stage)).documents,{[publicGift]:original.documents[publicGift]});
  assert.deepEqual(a[giftA],original.documents[giftA]);
  assert.deepEqual(a[firstSeenA],original.documents[firstSeenA]);
  assert.deepEqual(a['lineup-runtime.json'].accounts,original.documents['lineup-runtime.json'].accounts);
  assert.deepEqual(a['guild-mutual-history.json'].accounts,{[accountA]:[1]});
  assert.deepEqual(b['guild-mutual-history.json'].accounts,{[accountB]:[2]});
  assert.equal(Object.keys(a['daily-resource-stats.json'].roles).length,1);
  assert.equal(Object.keys(b['daily-resource-stats.json'].roles).length,1);
  assert.deepEqual(b[merchantLedgerName], original.documents[merchantLedgerName]);
  assert.deepEqual(readBusinessLedgerSnapshot(root),original,'The original shared database remains available for offline recovery');

  fs.renameSync(path.join(stage,'system-users'),file('system-users'));
  atomicJson(tenantStorageMarker(root),{version:1,backend:'tenant-storage',migrationId,ownerHashes:options.owners.map(tenantKey)});
  assert.throws(()=>readLedgerJson(file(giftA),null),/系统用户范围/);
  assert.throws(()=>scoped(giftA,{owner:ownerB,account:accountA}),/系统用户归属/);
  assert.deepEqual(readLedgerJson(scoped(publicGift),{}),original.documents[publicGift]);
  assert.deepEqual(readLedgerJson(scoped(giftA,{account:accountA}),[]),original.documents[giftA]);
  const guild = 'guild-mutual-history.json', targetA = scoped(guild,{account:accountA});
  withLedgerLock(targetA,()=>{
    const snapshot = readLedgerJson(targetA,{version:1,accounts:{}});
    snapshot.accounts[accountA].push(3);
    writeLedgerJson(targetA,snapshot);
  });
  assert.deepEqual(readLedgerJson(scoped(guild,{account:accountB}),null).accounts,{[accountB]:[2]});
  assert.deepEqual(readLedgerJson(targetA,null).accounts,{[accountA]:[1,3]});
  const merchant = scoped(merchantLedgerName,{account:accountB});
  assert.deepEqual(sqliteMerchantJournal(merchant).read(accountB,'10:20'),{record:'retained'});
  sqliteMerchantJournal(merchant).save(accountB,'20:30',{record:'later'});
  assert.deepEqual(sqliteMerchantJournal(merchant).read(accountB,'20:30'),{record:'later'});

  addUser(auth,ownerC,'gamma');
  ownership.claim([accountC],ownerC);
  const targetC = scoped(guild,{account:accountC});
  const ownerCFile = businessLedgerDatabase(tenantDirectory(root,ownerC));
  assert.equal(readLedgerJson(targetC,null),null);
  assert.equal(fs.existsSync(ownerCFile),false,'Read-only lookup cannot create an SQLite file');
  writeLedgerJson(targetC,{version:1,accounts:{[accountC]:[4]}});
  assert.deepEqual(readLedgerJson(targetC,null).accounts,{[accountC]:[4]});
  await closeScopedBusinessLedgers(root);
  const dbA = businessLedgerDatabase(tenantDirectory(root,ownerA));
  fs.renameSync(dbA,dbA + '.missing');
  assert.throws(()=>readLedgerJson(targetA,null),/切换待核对/);
  fs.renameSync(dbA + '.missing',dbA);
  console.log('系统用户业务分库、公共与私有礼包、旧记录迁移与分库写入校验通过');
} finally {
  await closeScopedBusinessLedgers(root);
  fs.rmSync(root,{recursive:true,force:true});
}
