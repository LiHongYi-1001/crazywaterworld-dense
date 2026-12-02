import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createPhoneLogin } from '../src/phone-login.mjs';
import { GUEST_OWNER } from '../src/account-ownership.mjs';
import { atomicJson } from '../src/json-store.mjs';
import { initializeAdmin, openAuthStore } from '../src/system-auth-store.mjs';
import { tenantDirectory, tenantStorageMarker } from '../src/tenant-data.mjs';
import { stageTenantDeviceProfiles } from '../src/tenant-device-migration.mjs';
import { createWechatLogin } from '../src/wechat-login.mjs';
import { createWechatDevice } from '../src/wechat/device.mjs';

const directory = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cw-tenant-devices-'));
const previous = { CW_DATA_DIR:process.env.CW_DATA_DIR, CW_EWAN_DEVICE:process.env.CW_EWAN_DEVICE };
const firstOwner = 'test-owner-1', secondOwner = 'test-owner-2';
const identityKey = 'a'.repeat(64);

async function wechatSession(deviceDirectory) {
  let persistentId;
  const login = createWechatLogin({
    deviceDirectory,
    createQr:async () => ({
      qrImage:'data:image/png;base64,AA==', expiresAt:Date.now() + 60000, identityKey,
      poll:async () => ({ phase:'authorized' }),
      getLoginBuffer:async () => Buffer.alloc(0),
      close() {},
    }),
    getCode(_buffer, options) {
      assert.equal(options.deviceDirectory, deviceDirectory);
      const device = createWechatDevice(options.identityKey, { directory:options.deviceDirectory });
      persistentId = device.appDeviceId.toString('hex');
      return 'fixture-code';
    },
    exchange:async () => ({ source:'wechat', login:{ eworldParams:{ openId:'fixture-id' } } }),
  });
  try {
    const session = await login.start();
    await nextTurn();
    assert.equal(login.status(session.id).phase, 'captured');
    return persistentId;
  } finally { await login.close(); }
}

function phoneCli(...ownerFlags) {
  const result = spawnSync(process.execPath, [
    '--import', './tools/offline-test-guard.mjs', './src/app.mjs', 'accounts', 'login-phone',
    '--phone', 'fixture-account', '--password', 'fixture-password', ...ownerFlags,
  ], { cwd:path.resolve(import.meta.dirname, '..'), encoding:'utf8', timeout:15000 });
  if (result.error) throw result.error;
  assert.equal(result.status, 1);
  return result.stderr;
}

try {
  process.env.CW_DATA_DIR = directory;
  process.env.CW_EWAN_DEVICE = path.join(directory, 'ewan-device.json');
  const firstDirectory = tenantDirectory(directory, firstOwner);
  const secondDirectory = tenantDirectory(directory, secondOwner);
  const legacyApp = createPhoneLogin({ randomBytes:size => Buffer.alloc(size, 1) }).device;
  const firstApp = createPhoneLogin({ deviceDirectory:firstDirectory, randomBytes:size => Buffer.alloc(size, 2) }).device;
  const secondApp = createPhoneLogin({ deviceDirectory:secondDirectory, randomBytes:size => Buffer.alloc(size, 3) }).device;
  const repeatedApp = createPhoneLogin({ deviceDirectory:firstDirectory }).device;
  assert.notEqual(legacyApp.di, firstApp.di);
  assert.notEqual(firstApp.di, secondApp.di);
  assert.equal(firstApp.di, repeatedApp.di);

  assert.match(phoneCli(), /离线测试禁止外部网络/);
  await initializeAdmin(directory, 'fixture-admin', 'fixture-system-password');
  const admin = openAuthStore(directory).read().users[0];
  atomicJson(tenantStorageMarker(directory), {
    version:1, backend:'tenant-storage', migrationId:'00000000-0000-0000-0000-000000000000', ownerHashes:[],
  });
  assert.match(phoneCli(), /在登录前通过 --owner 或 --guest/);
  assert.match(phoneCli('--owner', 'unknown'), /未找到指定的启用系统用户/);
  assert.match(phoneCli('--owner', admin.username, '--guest'), /在登录前通过 --owner 或 --guest/);
  for (const [owner, flags] of [[admin.id, ['--owner', admin.username]], [GUEST_OWNER, ['--guest']]]) {
    const file = path.join(tenantDirectory(directory, owner), 'ewan-device.json');
    assert(!fs.existsSync(file));
    assert.match(phoneCli(...flags), /离线测试禁止外部网络/);
    assert.notEqual(JSON.parse(fs.readFileSync(file, 'utf8')).di, legacyApp.di);
  }

  const legacyWechat = createWechatDevice(identityKey, { directory }).appDeviceId.toString('hex');
  const firstWechat = await wechatSession(firstDirectory);
  const secondWechat = await wechatSession(secondDirectory);
  assert.notEqual(legacyWechat, firstWechat);
  assert.notEqual(firstWechat, secondWechat);
  assert.equal(firstWechat, await wechatSession(firstDirectory));

  const stageDirectory = path.join(directory, 'migration');
  fs.mkdirSync(stageDirectory);
  const firstStage = tenantDirectory(stageDirectory, firstOwner);
  const secondStage = tenantDirectory(stageDirectory, secondOwner);
  assert.equal(stageTenantDeviceProfiles(directory, stageDirectory, null), 0);
  assert(!fs.existsSync(firstStage));
  assert.equal(stageTenantDeviceProfiles(directory, stageDirectory, firstOwner), 2);
  assert(!fs.existsSync(secondStage));
  for (const file of ['ewan-device.json', 'wechat-device.json']) {
    assert.deepEqual(fs.readFileSync(path.join(firstStage, file)), fs.readFileSync(path.join(directory, file)));
  }
  assert.throws(() => stageTenantDeviceProfiles(directory, stageDirectory, firstOwner), { code:'EEXIST' });
} finally {
  for (const [key,value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(directory, { recursive:true, force:true });
}

console.log('系统用户设备档案隔离与单用户迁移专项通过');
