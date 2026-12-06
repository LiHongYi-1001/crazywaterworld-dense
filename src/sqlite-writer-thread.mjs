import { parentPort, workerData } from 'node:worker_threads';
import path from 'node:path';
import { acceptDatabaseWriter, canonicalDatabasePath } from './sqlite-writer-owner.mjs';
import { connectUsageSQLite, initialiseUsageFleetKeyIndexes, initialiseUsagePlanningKeyIndexes, initialiseUsageScopeKeyIndex, setUsageSQLiteJournal, sqliteLedgerPath,
  sqliteUsageStorage, usageSQLiteTransaction } from './usage-ledger-sqlite.mjs';

const { file, kind, token, previousCloses = [] } = workerData;
for (const wake of previousCloses) Atomics.wait(wake,0,0);
acceptDatabaseWriter(file,token);
const usageMethods = new Set(['reserve','resolveKey','confirm','cancel','updateKeyDetails','releaseCompletedKey',
  'recordJourney',
  'markDailyCompletion','deferShopSweep','archiveCityWarHold','archiveHomelandDaily','archiveGuildAidAsk','archiveLeagueFight','rebaseFactoryProduction','archiveEndedFarmSpeedUp',
  'rebaseProductionAfterHandoff','archiveForgeAfterHandoff','reconcileMissingCleanup','rejectGuildAidGift']);
let db, usageStorage, business, verification, history, createUsageLedger;
let verificationReady = false, walReady = false;

function connection(wal = true) {
  db ??= connectUsageSQLite(file);
  if (wal && !walReady) {
    if (db.prepare('PRAGMA journal_mode').get().journal_mode !== 'wal') setUsageSQLiteJournal(db,'wal');
    walReady = true;
  }
  return db;
}

function businessFile(document, database) {
  const parent = path.dirname(document);
  const nested = ['activity-history','gear-first-seen','selected-player-labels'].includes(path.basename(parent));
  return canonicalDatabasePath(database(nested ? path.dirname(parent) : parent));
}

async function dispatch(command,args) {
  if (command === 'usage' && kind === 'usage') {
    if (!usageMethods.has(args.method) || canonicalDatabasePath(sqliteLedgerPath(args.file)) !== file)
      throw Error('SQLite 用量写入路由不匹配');
    createUsageLedger ??= (await import('./usage-ledger.mjs')).createUsageLedger;
    return createUsageLedger(args.account,{
      file:args.file,now:()=>args.now,
      sqliteStorage:()=>usageStorage ??= sqliteUsageStorage(connection(false)),
    })[args.method](...args.args);
  }
  if (kind === 'business' && ['business-document','merchant-period','business-transfer'].includes(command)) {
    business ??= await import('./business-ledger-store.mjs');
    if (businessFile(args.file,business.businessLedgerDatabase) !== file) throw Error('业务 SQLite 写入路由不匹配');
    if (command === 'business-document') return business.commitBusinessDocument(args.file,args.value,args.expected);
    if (command === 'business-transfer') return business.commitBusinessTransfer(args.file,args.parts,args.add);
    const journal = business.sqliteMerchantJournal(args.file);
    if (!journal) throw Error('海商王 SQLite 写入尚未启用');
    return journal.save(args.account,args.event,args.journal);
  }
  if (['usage','rewards','challenge'].includes(kind) && command.startsWith('verification-')) {
    verification ??= await import('./verification-db.mjs');
    if (command === 'verification-trim') return verification.hasVerificationTable(connection()) ? verification.trimVerification(db,args) : 0;
    if (!verificationReady) {
      verification.initialiseVerification(connection());
      verificationReady = true;
    }
    return verification.writeVerification(db,command.slice('verification-'.length),args);
  }
  if (kind === 'usage' && command === 'usage-fleet-index') {
    const target = connection(false);
    return usageSQLiteTransaction(target,true,() => initialiseUsageFleetKeyIndexes(target));
  }
  if (kind === 'usage' && command === 'usage-scope-index') {
    const target = connection(false);
    return usageSQLiteTransaction(target,true,() => {
      initialiseUsageScopeKeyIndex(target);
      initialiseUsagePlanningKeyIndexes(target);
    });
  }
  if (kind === 'usage' && ['usage-index','usage-trim'].includes(command)) {
    history ??= await import('./verification-history.mjs');
    return command === 'usage-index' ? history.initialiseUsageHistoryIndex(connection()) : history.trimUsageHistory(connection(),args);
  }
  if (kind === 'history' && command.startsWith('history-')) {
    history ??= await import('./verification-history.mjs');
    if (!db) history.initialiseVerificationHistory(connection());
    if (command === 'history-prepare') return;
    if (command === 'history-project') return history.projectVerificationHistory(db,args);
    if (command === 'history-trim') return history.trimVerificationHistory(db,args);
  }
  throw Error('未知的 SQLite 写入命令');
}

async function handle({ id, command, args, reply, wake }) {
  if (command === 'close') {
    business?.closeBusinessLedger(path.dirname(file));
    db?.close();
    parentPort.close();
    if (wake) {
      Atomics.store(wake,0,1);
      Atomics.notify(wake,0);
    }
    return;
  }
  let response;
  try { response = { id,result:await dispatch(command,args) }; }
  catch (error) {
    // 内置 node:sqlite 在事务外也可能用 ERR_SQLITE_ERROR 携带 SQLite 锁错误码。
    const busy = error.code === 'ERR_SQLITE_ERROR' && [5,6].includes(error.errcode & 255);
    response = { id,error:{
      message:busy ? 'SQLite 账本繁忙，等待原记录重新核对' : error.message,
      code:busy ? 'USAGE_LEDGER_BUSY' : error.code,
      notSent:error.notSent,
    } };
  }
  if (reply) {
    try { reply.postMessage(response); }
    finally {
      Atomics.store(wake,0,1);
      Atomics.notify(wake,0);
      reply.close();
    }
  } else parentPort.postMessage(response);
}

// Lazy module loading must finish before the next accepted command runs.
let tail = Promise.resolve(), closing = false;
parentPort.on('message', message=>{
  if (closing) return;
  if (message.command === 'close') closing = true;
  tail = tail.then(()=>handle(message));
});
