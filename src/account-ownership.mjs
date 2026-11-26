import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AuthError } from './system-auth-store.mjs';

export const GUEST_OWNER = '__guest__';
const validKey = key => typeof key === 'string' && key.length > 0 && key.length <= 200
  && !['__proto__', 'constructor', 'prototype'].includes(key);
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const denied = () => new AuthError('游戏账号不存在或不属于当前系统用户', 403);

// 归属与当前选中项独立存储，不改游戏凭据、挂机设置或以游戏账号为键的运行状态。
export function createAccountOwnership(directory, legacyAccounts = []) {
  const file = path.join(directory, 'account-ownership.json');
  const marker = path.join(directory, '.account-ownership-initialized');
  function validate(data) {
    if (data?.version !== 1 || !plain(data.owners) || !plain(data.active)) throw Error('归属格式错误');
    for (const [id, owner] of Object.entries(data.owners)) if (!validKey(id) || !validKey(owner)) throw Error('归属记录错误');
    for (const [owner, id] of Object.entries(data.active)) if (!validKey(owner) || id !== null && !validKey(id)) throw Error('选择记录错误');
    return data;
  }
  function write(data) {
    validate(data); fs.mkdirSync(directory, { recursive: true });
    const temp = file + '.' + randomUUID() + '.tmp';
    try { fs.writeFileSync(temp, JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 }); fs.renameSync(temp, file); }
    finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  }
  if (!fs.existsSync(file) && !fs.existsSync(marker)) {
    write({ version: 1, owners: Object.fromEntries(legacyAccounts.map(account => [account.id, GUEST_OWNER])), active: {} });
  }
  if (fs.existsSync(file) && !fs.existsSync(marker)) fs.writeFileSync(marker, '1\n', { flag: 'wx', mode: 0o600 });
  function read() {
    try { return validate(JSON.parse(fs.readFileSync(file, 'utf8'))); }
    catch { throw new AuthError('游戏账号归属数据不可用，已停止该访问；请在本机检查', 503); }
  }
  const ownerIn = (data, id) => { if (!validKey(id)) throw denied(); return Object.hasOwn(data.owners, id) ? data.owners[id] : GUEST_OWNER; };
  function checkClaim(data, ids, owner, existingAccounts) {
    if (!validKey(owner)) throw denied();
    const existing = new Set(existingAccounts.map(account => account.id));
    for (const id of ids) {
      if (!validKey(id)) throw denied();
      if ((Object.hasOwn(data.owners, id) || existing.has(id)) && ownerIn(data, id) !== owner) throw denied();
    }
  }
  return {
    file,
    ownerOf(id) { return ownerIn(read(), id); },
    assert(id, owner) { if (ownerIn(read(), id) !== owner) throw denied(); },
    view(store, owner) {
      const data = read(), accounts = store.accounts.filter(a => ownerIn(data, a.id) === owner);
      const preferred = data.active[owner] ?? store.activeId;
      return { ...store, accounts, activeId: accounts.some(a => a.id === preferred) ? preferred : accounts[0]?.id ?? null };
    },
    assertClaim(ids, owner, existingAccounts = []) { checkClaim(read(), ids, owner, existingAccounts); },
    claim(ids, owner, existingAccounts = []) {
      const data = read();
      checkClaim(data, ids, owner, existingAccounts);
      let changed = false;
      for (const id of ids) if (data.owners[id] !== owner) { data.owners[id] = owner; changed = true; }
      if (changed) write(data);
      return changed;
    },
    select(id, owner) {
      const data = read(); if (ownerIn(data, id) !== owner) throw denied();
      if (data.active[owner] !== id) { data.active[owner] = id; write(data); }
    },
    clearSelection(id) {
      const data = read(); let changed = false;
      for (const owner of Object.keys(data.active)) if (data.active[owner] === id) { data.active[owner] = null; changed = true; }
      // 保留归属，防止删除后由别的用户导入并读到历史配置、用量和日志。
      if (changed) write(data);
    },
    bindLegacy(id, owner) {
      const data = read(); if (!validKey(owner)) throw denied();
      if (![GUEST_OWNER, owner].includes(ownerIn(data, id))) throw denied();
      data.owners[id] = owner; data.active[owner] = id;
      if (data.active[GUEST_OWNER] === id) data.active[GUEST_OWNER] = null;
      write(data);
    },
  };
}
