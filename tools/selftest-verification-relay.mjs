import './offline-test-guard.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startSceneLedgers } from '../src/scene-verification.mjs';
import { connectUsageSQLite, setUsageSQLiteJournal, usageSQLiteTransaction } from '../src/usage-ledger-sqlite.mjs';
import { initialiseVerification } from '../src/verification-db.mjs';
import { writeSQLite } from '../src/sqlite-writers.mjs';

const temp = fs.realpathSync(os.tmpdir());
const directory = fs.mkdtempSync(path.join(temp,'cw-verification-relay-'));
const rewards = path.join(directory,'reward-verification.sqlite'), history = path.join(directory,'verification-history.sqlite');
const owner = {account:'verification-relay-fixture',world:'27',player:'9999912'};
const realNow = Date.now, start = realNow(), hours48 = 48*60*60*1000;
let clock = start, ledgers;
const warnings = [];
const read = (file,work) => {
  const db = connectUsageSQLite(file,{readOnly:true});
  try { return work(db); } finally { db.close(); }
};
const historyCount = () => read(history,db=>db.prepare('SELECT count(*) AS n FROM history_event').get().n);
const cursor = () => read(history,db=>db.prepare('SELECT seq FROM history_cursor WHERE source=?').get('verification-rewards')?.seq);
const has = (id,file,table,field) => read(file,db=>!!db.prepare('SELECT 1 FROM '+table+' WHERE '+field+'=?').get(id));
const startRelay = () => startSceneLedgers(directory,message=>warnings.push(message));

try {
  // 一次巡检最多处理 6×350 条。整段未读完时，下一轮不能因数据版本未变而跳过。
  const source = connectUsageSQLite(rewards);
  try {
    initialiseVerification(source);
    setUsageSQLiteJournal(source,'wal');
    const insert = source.prepare(`INSERT INTO verification_operation
      (id,account,world,player,kind,scope,status,created_at,updated_at,payload)
      VALUES (?,?,?,?,?,?,'prepared',?,?,'{}')`);
    const event = source.prepare("INSERT INTO verification_event(operation,phase,at) VALUES (?,'prepared',?)");
    usageSQLiteTransaction(source,true,()=>{
      for (let i=1;i<=2111;i++) {
        const id='backlog-'+i;
        insert.run(id,owner.account,owner.world,owner.player,'orderReward',id,start,start);
        event.run(id,start);
      }
    });
  } finally { source.close(); }

  Date.now=()=>clock;
  ledgers=startRelay();
  await ledgers.sync();
  assert.equal(cursor(),2100);
  await ledgers.sync();
  assert.equal(cursor(),2111);
  assert.equal(historyCount(),2111);
  await ledgers.sync();
  assert.equal(historyCount(),2111);

  // 源库只增加两条事件，已有游标必须接着读。时间到期不是写入，也不能被缓存跳过。
  const closesAt=start-hours48+2000;
  const input={...owner,kind:'orderReward',scope:'clock-only',at:closesAt-1,guardKey:'clock-only-guard',guardUntil:start+2000,
    facts:{request:'IsolatedVerificationTest'}};
  const ticket=await writeSQLite(rewards,'verification-prepare',input);
  await writeSQLite(rewards,'verification-transition',{...input,...ticket,status:'confirmed',at:closesAt});
  await ledgers.sync();
  assert.equal(cursor(),2113);
  assert.equal(historyCount(),2113);
  await ledgers.sync();
  assert.equal(historyCount(),2113);
  clock=start+2001;
  await ledgers.sync();
  assert.equal(cursor(),2113);
  assert.equal(historyCount(),2111);
  assert(!has(ticket.id,rewards,'verification_operation','id'));
  assert(!has(input.guardKey,rewards,'verification_dedup','guard_key'));
  assert(has('backlog-1',rewards,'verification_operation','id'),'未决操作不被清理');

  await ledgers.close();
  ledgers=startRelay();
  await ledgers.sync();
  assert.equal(historyCount(),2111);
  assert.equal(cursor(),2113);
  const add={...owner,kind:'orderReward',scope:'after-restart',at:clock,facts:{request:'IsolatedVerificationTest'}};
  const next=await writeSQLite(rewards,'verification-prepare',add);
  await ledgers.sync();
  assert.equal(cursor(),2114);
  assert(has(next.id,history,'history_event','operation'));
  assert.deepEqual(warnings,[]);
  console.log('核验同步通过：多轮积压按批续读、增量无重复、时间触发 48 小时清理、重启从磁盘游标继续');
} finally {
  Date.now=realNow;
  await ledgers?.close();
  const resolved=fs.realpathSync(directory);
  assert.equal(path.dirname(resolved),temp);
  assert(path.basename(resolved).startsWith('cw-verification-relay-'));
  fs.rmSync(resolved,{recursive:true,force:true});
}
