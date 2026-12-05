import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createAccountOwnership, GUEST_OWNER } from './account-ownership.mjs';
import { cachedFileReader, readJson } from './json-store.mjs';
import { claimDatabaseWriter } from './sqlite-writer-owner.mjs';

export const tenantStorageMarker = directory => path.join(path.resolve(directory), 'system-user-storage.json');
const roots = new Map();
const ownerships = new Map();
const accountIndexes = new Map();
const generation = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const digest = /^[a-f0-9]{64}$/;

export function tenantKey(id) {
  if (typeof id !== 'string' || !id || id.length > 200 ||
      ['__proto__', 'constructor', 'prototype'].includes(id)) throw Error('存储归属标识无效');
  return createHash('sha256').update(id, 'utf16le').digest('hex');
}

export function tenantLayout(directory) {
  const file = tenantStorageMarker(directory);
  if (!roots.has(file)) roots.set(file, cachedFileReader(file, () => {
    const data = readJson(file, null);
    if (data === null && !fs.existsSync(file)) return null;
    if (data?.version !== 1 || data.backend !== 'tenant-storage' || !generation.test(data.migrationId) ||
        !Array.isArray(data.ownerHashes) ||
        data.ownerHashes.some(value=>typeof value !== 'string' || !digest.test(value)) ||
        data.ownerHashes.length !== new Set(data.ownerHashes).size) throw Error('系统用户存储标记无效');
    return data;
  }));
  return roots.get(file)();
}

function directoryUnder(parent, segment) {
  const directory = path.join(parent, segment);
  const stat = fs.lstatSync(directory,{throwIfNoEntry:false});
  if (stat && !stat.isDirectory()) throw Error('系统用户存储目录无效');
  return directory;
}

export const tenantStorageDirectory = directory => directoryUnder(path.resolve(directory), 'system-users');

export function tenantDirectory(directory, owner) {
  const key = tenantKey(owner);
  const target = directoryUnder(tenantStorageDirectory(directory), key);
  if (tenantLayout(directory)?.ownerHashes.includes(key) && !fs.existsSync(target))
    throw Error('已登记的系统用户存储目录缺失');
  return target;
}

export const tenantSharedDirectory = directory => directoryUnder(tenantStorageDirectory(directory),'shared');

export function tenantAccountDirectory(directory, owner, account) {
  return directoryUnder(directoryUnder(tenantDirectory(directory,owner),'game-accounts'),tenantKey(account));
}

function ownership(directory) {
  const base = path.resolve(directory);
  if (!ownerships.has(base)) {
    if (!fs.existsSync(path.join(base,'.account-ownership-initialized')))
      throw Error('账号归属未初始化，无法定位系统用户存储');
    ownerships.set(base,createAccountOwnership(base));
  }
  return ownerships.get(base);
}

export const tenantOwner = (directory, account) => ownership(directory).assignedOwnerOf(account);
export const tenantRole = (directory, account) => ownership(directory).confirmedRoleOf(account);

export function tenantAccounts(directory) {
  const base = path.resolve(directory);
  if (!accountIndexes.has(base)) {
    const file = path.join(base,'account-ownership.json');
    accountIndexes.set(base,cachedFileReader(file,()=>{
      const data = readJson(file,null);
      if (data?.version !== 1 || !data.owners || typeof data.owners !== 'object' || Array.isArray(data.owners))
        throw Error('无法枚举游戏账号归属');
      return Object.keys(data.owners).flatMap(account=>{
        if (data.disposition?.ids.includes(account)) return [];
        const owner = tenantOwner(base,account);
        return owner ? [{ account,owner,...tenantRole(base,account) }] : [];
      });
    }));
  }
  return accountIndexes.get(base)();
}

export function tenantOwners(directory) {
  const store = readJson(path.join(directory,'system-auth.json'),{users:[]});
  if (!Array.isArray(store?.users) || store.users.some(row=>typeof row?.id !== 'string'))
    throw Error('无法枚举系统用户');
  const ids = [...new Set([GUEST_OWNER,...store.users.map(row=>row.id)])];
  ids.forEach(tenantKey);
  return ids;
}

export function claimTenantStorage(directory) {
  return claimDatabaseWriter(tenantStorageMarker(directory));
}
