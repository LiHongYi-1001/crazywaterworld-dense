// 核心可靠性专项无需游戏协议包，不接触真实账号、代理或证书。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fork } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createUsageLedger, defaultSettings, loadAutomationSettings, saveAutomationSettings } from '../src/automation-settings.mjs';
import { withFileLock } from '../src/json-store.mjs';
import { formatTraceMessage, redactLog } from '../src/trace-log.mjs';
import { formatConsoleLog } from '../src/console-log.mjs';
import { createCaptureController } from '../src/capture.mjs';
import { createCaptureJournal, createCaptureRecovery } from '../src/capture-recovery.mjs';

function runWriter() {
  const [, , , mode, file, value] = process.argv;
  const rawRead = fs.readFileSync;
  let tested = false;
  fs.readFileSync = function (target, ...options) {
    const result = rawRead.call(this, target, ...options);
    if (!tested && target === file) {
      tested = true;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 80);
    }
    return result;
  };
  process.once('message', () => {
    let error;
    try {
      if (mode === 'usage') {
        createUsageLedger('qa', { file }).reserve({ diamonds: 1 }, { diamonds: 1 }, {}, { uniqueKey: 'worker:' + value });
      } else {
        const settings = defaultSettings();
        settings.factory.keepStock = Number(value);
        saveAutomationSettings('qa', settings, { file, revision: 1 });
      }
    } catch (reason) { error = reason.message; }
    process.send({ accepted: !error, error }, () => process.disconnect());
  });
  process.send({ ready: true });
}

function makeWriter(mode, file, value) {
  const worker = fork(fileURLToPath(import.meta.url), ['writer', mode, file, String(value)], {
    windowsHide: true, execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  let markReady;
  const ready = new Promise(resolve => { markReady = resolve; });
  const finished = new Promise((resolve, reject) => {
    let result;
    worker.on('message', data => { if (data.ready) markReady(); else result = data; });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (result && code === 0) resolve({ ...result, pid: worker.pid });
      else reject(Error('并发写入测试进程提前退出'));
    });
  });
  return { worker, ready, finished };
}

async function race(mode, file) {
  const writers = [makeWriter(mode, file, 2), makeWriter(mode, file, 3)];
  const timer = setTimeout(() => { for (const w of writers) w.worker.kill(); }, 15000);
  try {
    const results = Promise.all(writers.map(w => w.finished));
    await Promise.race([Promise.all(writers.map(w => w.ready)), results]);
    for (const w of writers) w.worker.send('write');
    return await results;
  } finally { clearTimeout(timer); }
}

async function testFiles(dir) {
  const usage = path.join(dir, 'usage.json');
  const ledger = createUsageLedger('qa', { file: usage });
  ledger.cancel(ledger.reserve({}, {}, {}, { uniqueKey: 'seed' }));
  const results = await race('usage', usage);
  assert.equal(results.filter(row => row.accepted).length, 1);
  assert.match(results.find(row => !row.accepted).error, /达到今日上限/);
  assert.equal(ledger.snapshot().counters.diamonds, 1);
  assert.equal(Object.keys(ledger.keyRecords()).length, 1);

  const stale = path.join(usage + '.lock', `${results[0].pid}.dead.json`);
  fs.writeFileSync(stale, JSON.stringify({ choosing: false, ticket: 1 }));
  withFileLock(usage, () => assert.equal(fs.existsSync(stale), false));

  const settings = path.join(dir, 'settings.json');
  saveAutomationSettings('qa', defaultSettings(), { file: settings, revision: 0 });
  const revisions = await race('settings', settings);
  assert.equal(revisions.filter(row => row.accepted).length, 1);
  assert.equal(loadAutomationSettings('qa', { file: settings }).revision, 2);
  console.log('通过：跨进程额度、设置版本和已退出进程锁');
}

function testLogs() {
  const dummy = 'fixture-secret-5819';
  const value = { message: `token=${dummy}`, nested: { loginFrameHex: dummy,
    error: Error(`接口失败 Authorization: Bearer ${dummy}`), detail: JSON.stringify({ password: dummy }) } };
  value.self = value;
  const safe = redactLog(value);
  assert.equal(safe.self, '[循环引用]');
  assert.equal(safe.nested.loginFrameHex, '[已脱敏]');
  assert.equal(JSON.parse(safe.nested.detail).password, '[已脱敏]');
  for (const output of [JSON.stringify(safe), formatTraceMessage('MyFleetsResponse', value), formatConsoleLog(value)]) {
    assert(!output.includes(dummy));
  }
  console.log('通过：网页日志、协议日志和终端共用脱敏规则');
}

async function testCapture(dir) {
  const original = { ProxyEnable: '0x0', ProxyServer: 'example.test:8080', ProxyOverride: 'example.test' };
  let proxy = { ...original }, installed = false, fingerprint = 'ab'.repeat(32), removed = 0;
  const ca = {
    initCa() {}, prepareLeaf() {}, caFingerprint: () => 'sha256 Fingerprint=' + fingerprint,
    caThumbprint: () => 'be'.repeat(20), isInstalled: () => installed,
    async installCa() { installed = true; }, uninstallCa() { installed = false; removed++; },
  };
  const settings = {
    readCurrent: () => ({ ...proxy }), backup() {},
    setProxy(host, port) { proxy = { ProxyEnable: '0x1', ProxyServer: `${host}:${port}`, ProxyOverride: '<local>' }; },
    restore(values, keys) { for (const key of keys) proxy[key] = values[key]; },
  };
  const journal = createCaptureJournal(path.join(dir, 'capture.json'));
  const acquireLock = async () => async () => {};
  const recovery = createCaptureRecovery({ journal, ca, settings, acquireLock, isRunning: () => false });
  const setup = async () => {
    const controller = createCaptureController({ journal, ca, proxySettings: settings, acquireLock,
      createProxy: () => ({ async listen() {}, async stop() {} }), process: new EventEmitter(),
      setTimeout: () => 1, clearTimeout: () => {} });
    const state = await controller.startCapture({ owner: 'fixture-owner', port: 18080 });
    assert.equal(state.phase, 'waiting', state.error ?? undefined);
    assert.equal(journal.read().ready, true);
    return recovery.inspect();
  };
  const first = await setup();
  assert(first.recoverable && first.owner === 'fixture-owner' && installed);
  await assert.rejects(recovery.recover('另一条记录'), /记录已变化/);
  assert.equal(removed, 0);
  await recovery.recover(first.id);
  assert.deepEqual(proxy, original);
  assert.equal(removed, 1);
  assert.equal(journal.read(), null);

  const second = await setup();
  const foreign = { ProxyEnable: '0x1', ProxyServer: 'other.test:8081', ProxyOverride: '<local>' };
  proxy = { ...foreign };
  fingerprint = 'cd'.repeat(32);
  await assert.rejects(recovery.recover(second.id), /CA 已变化/);
  assert.deepEqual(proxy, foreign);
  assert.equal(removed, 1);
  assert(recovery.inspect().pending);
  console.log('通过：异常采集恢复只处理原代理改动和本次安装的 CA');
}

if (process.argv[2] === 'writer') runWriter();
else {
  const parent = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(parent, 'cw-runtime-reliability-'));
  try { await testFiles(dir); testLogs(); await testCapture(dir); }
  finally {
    const resolved = fs.realpathSync(dir);
    if (path.dirname(resolved) === parent && path.basename(resolved).startsWith('cw-runtime-reliability-'))
      fs.rmSync(resolved, { recursive: true, force: true });
  }
}
