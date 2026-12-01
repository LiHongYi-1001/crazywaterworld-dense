import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';

const permits = new Map();

export function canonicalDatabasePath(file) {
  const target = path.resolve(file);
  if (fs.existsSync(target)) return fs.realpathSync(target);
  return path.join(fs.realpathSync(path.dirname(target)), path.basename(target));
}

const ownerPath = file => file + '.writer';

function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) throw Error('SQLite 写入所有权记录异常');
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
}

export function claimDatabaseWriter(file) {
  const target = canonicalDatabasePath(file);
  const flag = ownerPath(target);
  const token = randomUUID();
  withFileLock(flag, () => {
    const old = readJson(flag, null);
    if (old && alive(old.pid)) throw Error(path.basename(target) + ' 已有写入线程');
    atomicJson(flag, { pid:process.pid, token });
  });
  return {
    file:target, token,
    release() {
      withFileLock(flag, () => {
        const current = readJson(flag, null);
        if (current?.pid === process.pid && current.token === token) fs.unlinkSync(flag);
      });
    },
  };
}

export function acceptDatabaseWriter(file, token) {
  const target = canonicalDatabasePath(file), current = readJson(ownerPath(target), null);
  if (current?.pid !== process.pid || current.token !== token) throw Error('SQLite 写入线程没有文件所有权');
  permits.set(target, token);
}

export function assertDatabaseWritable(file) {
  const target = canonicalDatabasePath(file);
  if (permits.has(target)) return null;
  const verify = () => {
    const current = readJson(ownerPath(target), null);
    if (current && alive(current.pid)) throw Error(path.basename(target) + ' 正由专用线程写入');
  };
  verify();
  return verify;
}
