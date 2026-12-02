import { migrateTenantStorage, rollbackTenantStorage, verifyTenantStorage } from '../src/tenant-storage-migration.mjs';

const [action, directory, deviceUser, ...extra] = process.argv.slice(2);
try {
  if (!directory || extra.length || !['migrate','verify','rollback'].includes(action) ||
      action!=='migrate' && deviceUser!==undefined)
    throw Error('用法：node tools/tenant-storage.mjs <migrate|verify|rollback> <数据目录> [旧设备档案归属的系统用户名]');
  const operation = { migrate:migrateTenantStorage,verify:verifyTenantStorage,rollback:rollbackTenantStorage }[action];
  console.log(JSON.stringify(operation(directory,{deviceUser})));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
