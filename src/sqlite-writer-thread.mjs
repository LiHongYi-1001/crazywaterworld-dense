import { parentPort, workerData } from 'node:worker_threads';
import path from 'node:path';
import { acceptDatabaseWriter, canonicalDatabasePath } from './sqlite-writer-owner.mjs';
import { closeSQLiteUsageStorage, connectUsageSQLite, setUsageSQLiteJournal, sqliteLedgerPath } from './usage-ledger-sqlite.mjs';
import { createUsageLedger } from './automation-settings.mjs';
import { businessLedgerDatabase, closeBusinessLedger, commitBusinessDocument, sqliteMerchantJournal } from './business-ledger-store.mjs';
import { hasVerificationTable, initialiseVerification, trimVerification, writeVerification } from './verification-db.mjs';
import { initialiseUsageHistoryIndex, initialiseVerificationHistory, projectVerificationHistory, trimUsageHistory, trimVerificationHistory } from './verification-history.mjs';

const { file, kind, token } = workerData;
acceptDatabaseWriter(file,token);
const usageMethods = new Set(['reserve','resolveKey','confirm','cancel','updateKeyDetails','releaseCompletedKey',
  'recordJourney',
  'markDailyCompletion','deferShopSweep','archiveCityWarHold','archiveHomelandDaily','archiveGuildAidAsk','archiveLeagueFight','rebaseFactoryProduction','archiveEndedFarmSpeedUp',
  'rebaseProductionAfterHandoff','archiveForgeAfterHandoff','reconcileMissingCleanup','rejectGuildAidGift']);
let db, logicalUsage, verificationReady = false;

function connection() {
  if (!db) {
    db = connectUsageSQLite(file);
    if (db.prepare('PRAGMA journal_mode').get().journal_mode !== 'wal') setUsageSQLiteJournal(db,'wal');
  }
  return db;
}

function businessFile(document) {
  const parent = path.dirname(document);
  const nested = ['activity-history','gear-first-seen','selected-player-labels'].includes(path.basename(parent));
  return canonicalDatabasePath(businessLedgerDatabase(nested ? path.dirname(parent) : parent));
}

function dispatch(command,args) {
  if (command === 'usage' && kind === 'usage') {
    if (!usageMethods.has(args.method) || canonicalDatabasePath(sqliteLedgerPath(args.file)) !== file)
      throw Error('SQLite 用量写入路由不匹配');
    logicalUsage = args.file;
    return createUsageLedger(args.account,{file:args.file,now:()=>args.now})[args.method](...args.args);
  }
  if (kind === 'business' && ['business-document','merchant-period'].includes(command)) {
    if (businessFile(args.file) !== file) throw Error('业务 SQLite 写入路由不匹配');
    if (command === 'business-document') return commitBusinessDocument(args.file,args.value,args.expected);
    const journal = sqliteMerchantJournal(args.file);
    if (!journal) throw Error('海商王 SQLite 写入尚未启用');
    return journal.save(args.account,args.event,args.journal);
  }
  if (['usage','rewards','challenge'].includes(kind) && command.startsWith('verification-')) {
    if (command === 'verification-trim') return hasVerificationTable(connection()) ? trimVerification(db,args) : 0;
    if (!verificationReady) {
      initialiseVerification(connection());
      verificationReady = true;
    }
    return writeVerification(db,command.slice('verification-'.length),args);
  }
  if (kind === 'usage' && command === 'usage-index') return initialiseUsageHistoryIndex(connection());
  if (kind === 'usage' && command === 'usage-trim') return trimUsageHistory(connection(),args);
  if (kind === 'history' && command.startsWith('history-')) {
    if (!db) initialiseVerificationHistory(connection());
    if (command === 'history-prepare') return;
    if (command === 'history-project') return projectVerificationHistory(db,args);
    if (command === 'history-trim') return trimVerificationHistory(db,args);
  }
  throw Error('未知的 SQLite 写入命令');
}

parentPort.on('message',({ id, command, args, reply, wake })=>{
  if (command === 'close') {
    if (logicalUsage) closeSQLiteUsageStorage(logicalUsage);
    if (kind === 'business') closeBusinessLedger(path.dirname(file));
    db?.close();
    parentPort.close();
    return;
  }
  let response;
  try { response = { id,result:dispatch(command,args) }; }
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
});
