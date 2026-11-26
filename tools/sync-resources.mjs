import { syncResources } from '../src/resource-updater.mjs';
import { resourceVersionView } from '../src/config.mjs';

try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--version')) throw new Error('用法：npm run sync-resources [-- --version 1.14.5]');
  const result = await syncResources({ appVersion: args[1] });
  console.log(result.status === 'updated'
    ? `已同步 ${result.version}，${result.tables} 张配置表、${result.maps} 张地图`
    : `配置与地图已经是 ${result.version}，共 ${result.maps} 张地图`);
  if (resourceVersionView().source === 'specified') console.log('指定配置文件仍优先，成套资源已单独保存');
} catch (error) {
  console.error('同步失败，继续使用旧资源。' + error.message);
  process.exitCode = 1;
}
