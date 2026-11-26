import fs from 'node:fs';
import path from 'node:path';

export function projectDataDirectory(env = process.env) {
  return env.CW_DATA_DIR ? path.resolve(env.CW_DATA_DIR) : path.resolve(import.meta.dirname, '../data');
}

function containsFile(directory, file) {
  const relative = path.relative(directory, file);
  return !!relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function resolvedLocation(file) {
  if (fs.lstatSync(file, { throwIfNoEntry: false })) return fs.realpathSync(file);
  const parent = path.dirname(file);
  if (parent === file) throw new Error('无法确认数据目录位置');
  return path.join(resolvedLocation(parent), path.basename(file));
}

export function privateDataPath(file, directory = projectDataDirectory()) {
  const root = path.resolve(directory);
  const target = path.resolve(file);
  if (!containsFile(root, target) || !containsFile(resolvedLocation(root), resolvedLocation(target))) {
    throw new Error('账号凭证、采集和诊断文件须保存在数据目录内');
  }
  return target;
}
