import path from 'node:path';
import { archiveBusinessLedgers, migrateBusinessLedgers, readBusinessLedgerSnapshot, rollbackBusinessLedgers } from '../src/business-ledger-migration.mjs';
import { businessLedgerNames } from '../src/business-ledger-store.mjs';

const [action, dataDirectory, backupDirectory] = process.argv.slice(2);
if (!dataDirectory || !['list','migrate','verify','archive','rollback'].includes(action) || (action === 'archive' && !backupDirectory))
  throw Error('用法：node tools/business-ledgers.mjs <list|migrate|verify|archive|rollback> <数据目录> [归档目录]');
const directory = path.resolve(dataDirectory);
let result;
// 正式迁移和回滚在控制台及其他写入者退出后运行。
if (action === 'list') result = { files:businessLedgerNames(directory).length };
if (action === 'migrate') result = migrateBusinessLedgers(directory);
if (action === 'archive') result = archiveBusinessLedgers(directory, backupDirectory);
if (action === 'rollback') result = rollbackBusinessLedgers(directory);
if (action === 'verify') {
  const snapshot = readBusinessLedgerSnapshot(directory);
  result = { phase:snapshot.phase, journalMode:snapshot.journalMode,
    documents:Object.keys(snapshot.documents).length, sources:snapshot.sources.length };
}
console.log(JSON.stringify(result));
