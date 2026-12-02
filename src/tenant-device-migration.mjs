import fs from 'node:fs';
import path from 'node:path';
import { tenantDirectory } from './tenant-data.mjs';

export function stageTenantDeviceProfiles(sourceDirectory, stageDirectory, owner) {
  if (owner == null) return 0;
  const target = tenantDirectory(stageDirectory, owner);
  let copied = 0;
  for (const name of ['ewan-device.json', 'wechat-device.json']) {
    const source = path.join(sourceDirectory, name);
    const stat = fs.lstatSync(source, { throwIfNoEntry:false });
    if (!stat) continue;
    if (!stat.isFile()) throw Error('原设备档案不是普通文件：' + name);
    const content = fs.readFileSync(source);
    fs.mkdirSync(target, { recursive:true, mode:0o700 });
    const file = fs.openSync(path.join(target, name), 'wx', 0o600);
    try {
      fs.writeFileSync(file, content);
      fs.fsyncSync(file);
    } finally { fs.closeSync(file); }
    copied++;
  }
  return copied;
}
