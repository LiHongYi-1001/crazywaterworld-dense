import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGiftCodeAutomation } from '../src/gift-code-automation.mjs';
import { loadAutomationSettings, saveAutomationSettings, settingsFile } from '../src/automation-settings.mjs';
import { atomicJson, readJson } from '../src/json-store.mjs';
import { claimTenantStorage, tenantDirectory, tenantLayout } from '../src/tenant-data.mjs';
import { migrateTenantStorage, rollbackTenantStorage, verifyTenantStorage } from '../src/tenant-storage-migration.mjs';

const temporaryDirectory = fs.realpathSync(os.tmpdir());
const directory = fs.realpathSync(fs.mkdtempSync(path.join(temporaryDirectory,'cw-tenant-')));
assert.equal(path.dirname(directory),temporaryDirectory);
const put = (name,data) => atomicJson(path.join(directory,name),data);
const auth = { version:1, enabled:true, audit:[], users:['alice','bob'].map((username,index)=>({
  username,id:username,displayName:username,role:index===0?'admin':'member',enabled:true,authVersion:1,
  password:{algorithm:'scrypt-v1',salt:'0'.repeat(32),hash:'1'.repeat(128)},
})) };
const entries = [['alice','game-a'],['bob','game-b']];
const originalFile = path.join(directory,'automation-settings.json');
const gift = createGiftCodeAutomation({directory});
const previousDirectory = process.env.CW_DATA_DIR;
try {
  process.env.CW_DATA_DIR = directory;
  put('system-auth.json',auth);
  put('account-ownership.json',{version:1,owners:{'game-a':'alice','game-b':'bob'},active:{}});
  for (const marker of ['.system-auth-initialized','.account-ownership-initialized'])
    fs.writeFileSync(path.join(directory,marker),'1\n');
  put('accounts.json',{version:1,accounts:entries.map(([,id])=>({id}))});
  put('ewan-device.json',{ fixture:'legacy-owner-only' });
  for (const [owner,id] of entries) {
    const { settings,revision } = loadAutomationSettings(id);
    settings.factory.enabled = owner==='alice';
    saveAutomationSettings(id,settings,{revision});
    gift.setEnabled(owner,id,owner==='alice');
  }
  const initialSettings = entries.map(([,id])=>loadAutomationSettings(id));
  const guard = claimTenantStorage(directory);
  try { assert.throws(()=>migrateTenantStorage(directory),/已有写入线程/); }
  finally { guard.release(); }

  const migrated = migrateTenantStorage(directory,{deviceUser:'alice'});
  assert.equal(migrated.settings.settings,2);
  assert.equal(migrated.settings.saved,2);
  assert.equal(migrated.settings.giftAuto,1);
  assert.equal(migrated.devices,1);
  assert(verifyTenantStorage(directory).unchanged);
  for (const [index,[owner,id]] of entries.entries()) {
    assert.deepEqual(loadAutomationSettings(id),initialSettings[index]);
    assert.deepEqual(Object.keys(readJson(settingsFile(owner),null).accounts),[id]);
    assert.equal(gift.enabled(owner,id),owner==='alice');
  }
  assert(fs.existsSync(path.join(tenantDirectory(directory,'alice'),'ewan-device.json')));
  assert(!fs.existsSync(path.join(tenantDirectory(directory,'bob'),'ewan-device.json')));
  rollbackTenantStorage(directory);
  assert.equal(tenantLayout(directory),null);
  assert.equal(settingsFile(),originalFile);
  assert.deepEqual(entries.map(([,id])=>loadAutomationSettings(id)),initialSettings);

  migrateTenantStorage(directory);
  gift.setEnabled('bob','game-b',true);
  assert.equal(gift.enabled('bob','game-b'),true);
  assert.equal(gift.enabled('alice','game-a'),true);
  assert(!verifyTenantStorage(directory).unchanged);
  assert.throws(()=>rollbackTenantStorage(directory),/分区已发生写入/);
  console.log('系统用户存储整体迁移、配置和兑换隔离、设备归属、停机锁及写入后拒绝回退通过');
} finally {
  if (previousDirectory===undefined) delete process.env.CW_DATA_DIR;
  else process.env.CW_DATA_DIR=previousDirectory;
  fs.rmSync(directory,{recursive:true,force:true});
}
