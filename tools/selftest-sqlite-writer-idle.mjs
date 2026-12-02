import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

import { connectUsageSQLite } from '../src/usage-ledger-sqlite.mjs';
import { registerSQLiteWriter, sqliteWriterRegistered, writeSQLite, writeSQLiteSync } from '../src/sqlite-writers.mjs';

const parent = fs.realpathSync(os.tmpdir());
const directory = fs.realpathSync(fs.mkdtempSync(path.join(parent,'cw-writer-idle-')));
const file = path.join(directory,'reward-verification.sqlite');
const realSetTimeout = globalThis.setTimeout;
const realPost = Worker.prototype.postMessage;
const realWait = Atomics.wait;
const sent = new Set();
let resumeClose, notifyClose, attempts = 0, shortTimeout = false;
const holdRetirement = () => new Promise(resolve=>{ notifyClose=resolve; });
const firstRetirement = holdRetirement();
const watchdog = realSetTimeout(()=>{ throw Error('等待写线程空闲回收超时'); },12_000);
const sleep = deadline => new Promise(resolve=>realSetTimeout(resolve,deadline));
globalThis.setTimeout = (callback,delay,...args)=>realSetTimeout(callback,
  delay === 90_000 || shortTimeout && delay === 5000 ? 50 : delay,...args);
// Hold a close command so new writes queue before the old Worker can
// acknowledge closure. This exercises the handoff without file locks.
Worker.prototype.postMessage = function(message,...transfer) {
  if (message.command === 'close') attempts++;
  if (message.command === 'close' && notifyClose) {
    resumeClose = () => {
      realPost.call(this,message,...transfer);
      resumeClose = null;
    };
    notifyClose();
    notifyClose = null;
    return;
  }
  if (message.command !== 'close') sent.add(this);
  return realPost.call(this,message,...transfer);
};

let release;
try {
  release = registerSQLiteWriter(file,'rewards');
  const owner = { account:'idle-test',world:'1',player:'1',kind:'orderReward',scope:'test',at:Date.now(),facts:{} };
  const ticket = await writeSQLite(file,'verification-prepare',owner);
  await firstRetirement;
  assert(sqliteWriterRegistered(file), '空闲回收期间仍保留文件写入所有权');
  assert.throws(()=>connectUsageSQLite(file),/专用线程/);
  const queued = writeSQLite(file,'verification-transition',{...owner,id:ticket.id,status:'sent',at:owner.at+1});
  const completedBeforeHandoff = await Promise.race([
    queued.then(()=>true,()=>true),
    sleep(80).then(()=>false),
  ]);
  assert(!completedBeforeHandoff,'新的写线程须等待上一个线程关闭文件');
  resumeClose();
  writeSQLiteSync(file,'verification-transition',{...owner,id:ticket.id,status:'confirmed',at:owner.at+2});
  await queued;
  assert.equal(sent.size,2,'空闲后应启动新的写线程');
  for (const mode of ['async','sync']) {
    await holdRetirement();
    const before = attempts;
    const input = { ...owner,scope:'timed-out:'+mode };
    if (mode === 'async') {
      shortTimeout = true;
      try {
        await assert.rejects(writeSQLite(file,'verification-prepare',input),{code:'LEDGER_WRITER_UNCERTAIN'});
      } finally { shortTimeout = false; }
    } else {
      Atomics.wait = (array,index,value,timeout)=>realWait(array,index,value,timeout === 5000 ? 50 : timeout);
      try {
        assert.throws(()=>writeSQLiteSync(file,'verification-prepare',input),{code:'LEDGER_WRITER_UNCERTAIN'});
      } finally { Atomics.wait = realWait; }
    }
    await sleep(120);
    assert.equal(attempts,before,'请求超时不应回收仍有待核对写入的线程');
    resumeClose();
    await writeSQLite(file,'verification-trim',{now:owner.at,through:0});
  }
  await release();
  release = null;
  assert(!sqliteWriterRegistered(file));
  const db = connectUsageSQLite(file,{readOnly:true});
  try {
    assert.equal(db.prepare('SELECT status FROM verification_operation WHERE id=?').get(ticket.id)?.status,'confirmed');
    assert.deepEqual(db.prepare('SELECT phase FROM verification_event WHERE operation=? ORDER BY seq')
      .all(ticket.id).map(row=>row.phase),['prepared','sent','confirmed']);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM verification_operation WHERE scope LIKE 'timed-out:%' AND status='prepared'").get().n,2);
  } finally { db.close(); }
  console.log('SQLite 写线程空闲回收、独占写入、同步和异步交接及超时后继续提交通过');
} finally {
  globalThis.setTimeout = realSetTimeout;
  Worker.prototype.postMessage = realPost;
  Atomics.wait = realWait;
  clearTimeout(watchdog);
  resumeClose?.();
  await release?.();
  assert.equal(path.dirname(fs.realpathSync(directory)),parent);
  fs.rmSync(directory,{recursive:true,force:true});
}
