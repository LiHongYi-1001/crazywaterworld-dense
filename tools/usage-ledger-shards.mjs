import path from 'node:path';
import {
  activateUsageLedgerShards, prepareUsageLedgerShards,
  rollbackUsageLedgerShards, verifyUsageLedgerShards,
} from '../src/usage-ledger-shard-migration.mjs';

const [action,dataDirectory,migrationId,...extra] = process.argv.slice(2);
if (!dataDirectory || extra.length || !['prepare','activate','verify','rollback'].includes(action) ||
    action==='activate' && !migrationId || ['prepare','rollback'].includes(action) && migrationId) {
  console.error('用法：node tools/usage-ledger-shards.mjs <prepare|activate|verify|rollback> <数据目录> [迁移编号]');
  process.exitCode = 1;
} else {
  try {
    const file = path.resolve(dataDirectory,'automation-usage.json');
    const result = {
      prepare:prepareUsageLedgerShards, activate:activateUsageLedgerShards,
      verify:verifyUsageLedgerShards, rollback:rollbackUsageLedgerShards,
    }[action](file,migrationId);
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
