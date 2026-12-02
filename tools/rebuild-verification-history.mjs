import { rebuildVerificationHistory } from '../src/verification-history-migration.mjs';

const [directory] = process.argv.slice(2);
if (!directory || process.argv.length !== 3) throw Error('用法：关闭控制台后运行 node tools/rebuild-verification-history.mjs <数据目录>');
console.log(JSON.stringify(rebuildVerificationHistory(directory)));
