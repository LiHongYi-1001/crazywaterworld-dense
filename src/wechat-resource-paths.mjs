import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function wechatResourceUsers(windowsRoot, { platform = process.platform, home = os.homedir() } = {}) {
  const mac = platform === 'darwin';
  const roots = mac ? ['com.tencent.xinWeChat', 'com.tencent.WeChat'].map(container =>
    path.join(home, 'Library', 'Containers', container, 'Data', 'Documents', 'app_data', 'radium', 'users'))
    : windowsRoot ? [windowsRoot] : [];
  const users = [];
  let inaccessible = false;
  for (const root of roots) {
    try {
      for (const entry of fs.readdirSync(root, { withFileTypes:true })) {
        if (entry.isDirectory()) users.push(path.join(root, entry.name));
      }
    } catch (error) {
      if (['ENOENT','ENOTDIR'].includes(error.code)) continue;
      if (!mac || !['EACCES','EPERM'].includes(error.code)) throw error;
      inaccessible = true;
    }
  }
  return { users, inaccessible };
}
