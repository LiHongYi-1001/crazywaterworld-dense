import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { AuthError, openAuthStore } from './system-auth-store.mjs';
import { atomicJson, cachedFileReader, withFileLock } from './json-store.mjs';

export const GUEST_OWNER = '__guest__';
export function accountId(credential) {
  const id = credential?.login?.eworldParams?.openId;
  if (typeof id !== 'string' || !id) return null;
  if (credential.source === 'alipay') return 'alipay:' + id;
  return ['douyin', 'douyin-mitm'].includes(credential.source) ? 'douyin:' + id : id;
}
const validKey = key => typeof key === 'string' && key.length > 0 && key.length <= 200
  && !['__proto__', 'constructor', 'prototype'].includes(key);
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const denied = () => new AuthError('游戏账号不存在或不属于当前系统用户', 403);
const unavailable = () => new AuthError('游戏账号归属数据不可用，已停止该访问；请在本机检查', 503);
const has = (rows, key) => Object.hasOwn(rows, key);

function exactPositiveId(value) {
  if (typeof value !== 'string' && typeof value !== 'bigint' && !Number.isSafeInteger(value)) return null;
  const text = String(value);
  return /^[1-9][0-9]{0,18}$/.test(text) && BigInt(text) <= (1n << 63n) - 1n ? text : null;
}

export function exactRoleIdentity({ roleId, bornWorldId } = {}) {
  const role = exactPositiveId(roleId);
  const world = exactPositiveId(bornWorldId);
  return role && world ? world + ':' + role : null;
}

function stamps(ids, accounts) {
  const rows = new Map(accounts.map(account => [account.id, account]));
  return ids.map(id => rows.has(id)
    ? createHash('sha256').update(JSON.stringify(rows.get(id))).digest('hex')
    : null);
}

const stampValid = value => value === null || typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const sameStamps = (left, right) => left.every((value, index) => value === right[index]);

// 归属、身份保留记录与当前选中项独立存储，游戏档案继续使用原账号键。
export function createAccountOwnership(directory, _legacyAccounts = [], { ownerExists } = {}) {
  const file = path.join(directory, 'account-ownership.json');
  const marker = path.join(directory, '.account-ownership-initialized');
  const accountFile = path.join(directory, 'accounts.json');
  let users;
  const knownOwners = cachedFileReader(path.join(directory, 'system-auth.json'), () =>
    new Set((users ??= openAuthStore(directory)).read().users.map(user => user.id)));
  const ownerKnown = ownerExists ?? (id => knownOwners().has(id));
  const validOwner = id => validKey(id) && (id === GUEST_OWNER || ownerKnown(id));
  const rolesByAccount = new WeakMap();

  function validate(data) {
    if (data?.version !== 1 || !plain(data.owners) || !plain(data.active)) throw Error('归属格式错误');
    for (const key of ['families', 'roles', 'unverified', 'publishing']) {
      if (!has(data, key)) data[key] = {};
      if (!plain(data[key])) throw Error('角色索引格式错误');
    }
    for (const [id, owner] of [...Object.entries(data.owners), ...Object.entries(data.families)])
      if (!validKey(id) || !validKey(owner)) throw Error('归属记录错误');
    for (const [owner, id] of Object.entries(data.active))
      if (!validKey(owner) || id !== null && !validKey(id)) throw Error('选择记录错误');
    const linkedRoles = new Map();
    for (const [key, role] of Object.entries(data.roles)) {
      const [bornWorldId, roleId] = key.split(':');
      if (key !== exactRoleIdentity({ roleId, bornWorldId }) || !plain(role)
        || !validKey(role.id) || !validKey(role.owner)) throw Error('角色身份记录错误');
      linkedRoles.set(role.id, linkedRoles.has(role.id) ? null : { owner:role.owner, roleId, bornWorldId });
    }
    rolesByAccount.set(data, linkedRoles);
    for (const [id, flag] of Object.entries(data.unverified))
      if (flag !== true || !has(data.owners, id)) throw Error('待核记录错误');
    for (const [tx, intent] of Object.entries(data.publishing)) {
      if (!validKey(tx) || !plain(intent) || !validKey(intent.owner)
        || !Array.isArray(intent.ids) || !intent.ids.length || new Set(intent.ids).size !== intent.ids.length
        || intent.ids.some(id => !has(data.owners, id) || data.owners[id] !== intent.owner)
        || [intent.before, intent.after].some(row => !Array.isArray(row) || row.length !== intent.ids.length || row.some(value => !stampValid(value)))
        || [intent.pending, intent.previousPending].some(row => !Array.isArray(row) || row.some(id => !intent.ids.includes(id)))
        || intent.newOwners && (!Array.isArray(intent.newOwners) || intent.newOwners.some(id => !intent.ids.includes(id)))
        || [intent.newFamilies, intent.newRoles].some(row => row && (!Array.isArray(row) || row.some(key => !validKey(key))))
        || intent.activeId !== undefined && !intent.ids.includes(intent.activeId)) throw Error('角色提交记录错误');
    }
    return data;
  }

  const write = data => atomicJson(file, validate(data));
  if (!fs.existsSync(marker)) withFileLock(file, () => {
    if (!fs.existsSync(file) && !fs.existsSync(marker)) write({ version: 1, owners: {}, active: {} });
    if (fs.existsSync(file) && !fs.existsSync(marker)) fs.writeFileSync(marker, '1\n', { flag: 'wx', mode: 0o600 });
  });

  function readFresh() {
    try { return validate(JSON.parse(fs.readFileSync(file, 'utf8'))); }
    catch { throw unavailable(); }
  }
  const read = cachedFileReader(file, readFresh);
  const assigned = (data, id) => {
    if (!validKey(id)) return null;
    const owner = has(data.owners, id) ? data.owners[id] : null;
    const indexed = rolesByAccount.get(data).get(id);
    if (indexed !== undefined && indexed?.owner !== owner) return null;
    return validOwner(owner) ? owner : null;
  };
  const publishing = (data, id) => Object.values(data.publishing).some(intent => intent.ids.includes(id));
  const visibleOwner = (data, id) => has(data.unverified, id) || publishing(data, id) ? null : assigned(data, id);

  function checkClaim(data, ids, owner, existingAccounts, { accounts = [], proofs = [] } = {}) {
    if (!validOwner(owner)) throw denied();
    const existing = new Set(existingAccounts.map(account => account.id));
    for (const id of ids) {
      if (!validKey(id) || publishing(data, id)) throw denied();
      if ((has(data.owners, id) || existing.has(id)) && assigned(data, id) !== owner) throw denied();
      if (has(data.families, id) && data.families[id] !== owner) throw denied();
    }
    for (const account of accounts) {
      const family = accountId(account);
      if (family && (has(data.families, family) && data.families[family] !== owner
        || has(data.owners, family) && assigned(data, family) !== owner
        || existing.has(family) && assigned(data, family) !== owner)) throw denied();
    }
    const submittedRoles = new Set(), submittedAccounts = new Set();
    for (const proof of proofs) {
      const key = exactRoleIdentity(proof);
      if (!key || !ids.includes(proof.id)) throw new AuthError('尚未确认游戏角色身份', 409);
      const current = data.roles[key];
      if (current && current.owner !== owner) throw denied();
      if (current && current.id !== proof.id || submittedRoles.has(key) || submittedAccounts.has(proof.id))
        throw new AuthError('游戏角色已登记，请使用原有角色档案', 409);
      if (Object.entries(data.roles).some(([name, row]) => row.id === proof.id && name !== key))
        throw new AuthError('回包角色与已登记身份不一致', 409);
      submittedRoles.add(key);
      submittedAccounts.add(proof.id);
    }
  }

  function reserve(data, ids, owner, { accounts = [], proofs = [], trustedFamily = true } = {}) {
    for (const id of ids) data.owners[id] = owner;
    if (trustedFamily) for (const account of accounts) {
      const family = accountId(account);
      if (validKey(family)) data.families[family] = owner;
    }
    for (const proof of proofs) data.roles[exactRoleIdentity(proof)] = { id: proof.id, owner };
  }

  function pendingAfter(data, ids, { proofs = [], pending } = {}) {
    const requested = pending === true ? ids : Array.isArray(pending) ? pending : [];
    const verified = new Set(proofs.map(proof => proof.id));
    return ids.filter(id => !verified.has(id) && (requested.includes(id) || has(data.unverified, id)));
  }

  function settle(data, tx, intent, completed, accounts = []) {
    const pending = new Set(completed ? intent.pending : intent.previousPending);
    for (const id of intent.ids) {
      if (pending.has(id)) data.unverified[id] = true;
      else delete data.unverified[id];
    }
    if (completed && intent.activeId && !pending.has(intent.activeId)) data.active[intent.owner] = intent.activeId;
    delete data.publishing[tx];
    if (!completed) {
      for (const key of intent.newRoles ?? []) {
        if (data.roles[key]?.owner === intent.owner && intent.ids.includes(data.roles[key].id)) delete data.roles[key];
      }
      for (const id of intent.newOwners ?? []) delete data.owners[id];
      for (const key of intent.newFamilies ?? []) {
        const used = accounts.some(account => accountId(account) === key && data.owners[account.id] === intent.owner);
        if (!used && !Object.values(data.publishing).some(row => row.owner === intent.owner)) delete data.families[key];
      }
    }
  }

  return {
    file,
    ownerOf(id) { return visibleOwner(read(), id); },
    assignedOwnerOf(id) { return assigned(read(), id); },
    isPending(id) { const data = read(); return has(data.unverified, id) || publishing(data, id); },
    pendingFor(store, owner) {
      const data = read();
      if (!validOwner(owner)) return [];
      const local = store.accounts.filter(account => has(data.unverified, account.id) && !publishing(data, account.id)
        && assigned(data, account.id) === owner).map(account => ({ id: account.id, label: account.label ?? '待核对角色' }));
      const drafts = (store.pendingImports ?? []).filter(row => row.owner === owner)
        .map(row => ({ id:row.id, label:row.account.label ?? '待核对备份角色' }));
      return [...local, ...drafts];
    },
    roleAccount(proof, owner) {
      const key = exactRoleIdentity(proof);
      const data = read();
      if (!key || !has(data.roles, key)) return null;
      const role = data.roles[key];
      if (role.owner !== owner || assigned(data, role.id) !== owner) throw denied();
      return role.id;
    },
    confirmedRoleOf(id) {
      const data = read(), indexed = rolesByAccount.get(data).get(id);
      return indexed && visibleOwner(data, id) === indexed.owner
        ? { roleId:indexed.roleId, bornWorldId:indexed.bornWorldId } : null;
    },
    assert(id, owner) { if (!validOwner(owner) || visibleOwner(read(), id) !== owner) throw denied(); },
    view(store, owner) {
      const data = read(), accounts = validOwner(owner) ? store.accounts.filter(account => visibleOwner(data, account.id) === owner) : [];
      const preferred = data.active[owner] ?? store.activeId;
      return { version:store.version, accounts, activeId: accounts.some(account => account.id === preferred) ? preferred : accounts[0]?.id ?? null };
    },
    assertClaim(ids, owner, existing = [], options) { checkClaim(read(), ids, owner, existing, options); },
    claim(ids, owner, existing = [], options = {}) {
      return withFileLock(file, () => {
        const data = readFresh();
        checkClaim(data, ids, owner, existing, options);
        const before = JSON.stringify(data);
        reserve(data, ids, owner, options);
        const pending = new Set(pendingAfter(data, ids, options));
        for (const id of ids) {
          if (pending.has(id)) data.unverified[id] = true;
          else delete data.unverified[id];
        }
        if (JSON.stringify(data) === before) return false;
        write(data);
        return true;
      });
    },
    commit({ ids, owner, existing = [], accounts = [], publishedAccounts = accounts, proofs = [], pending, activeId,
      trustedFamily, publish, readPublished }) {
      return withFileLock(accountFile, () => withFileLock(file, () => {
        const data = readFresh(), options = { accounts, proofs, pending, trustedFamily };
        const current = readPublished ? readPublished() : existing;
        checkClaim(data, ids, owner, current, options);
        const before = stamps(ids, current), after = stamps(ids, publishedAccounts);
        const tx = randomUUID(), intent = { ids, owner, before, after, activeId,
          newOwners:ids.filter(id => !has(data.owners, id)),
          newFamilies:trustedFamily === false ? [] : [...new Set(accounts.map(accountId).filter(key => validKey(key) && !has(data.families, key)))],
          newRoles:proofs.map(exactRoleIdentity).filter(key => !has(data.roles, key)),
          previousPending: ids.filter(id => has(data.unverified, id)), pending: pendingAfter(data, ids, options) };
        reserve(data, ids, owner, options);
        data.publishing[tx] = intent;
        write(data);
        let result;
        try { result = publish(); }
        catch (error) {
          try {
            const actual = readPublished?.();
            if (actual && sameStamps(before, stamps(ids, actual))) {
              settle(data, tx, intent, false, actual);
              write(data);
            }
          } catch { /* 未能确认回退时保留中断记录，受影响角色仍不可用。 */ }
          throw error;
        }
        settle(data, tx, intent, true);
        write(data);
        return result;
      }));
    },
    recover(currentAccounts) {
      if (!Object.keys(read().publishing).length) return;
      withFileLock(accountFile, () => withFileLock(file, () => {
        const data = readFresh();
        const accounts = typeof currentAccounts === 'function' ? currentAccounts() : currentAccounts;
        let changed = false;
        for (const [tx, intent] of Object.entries(data.publishing)) {
          const actual = stamps(intent.ids, accounts);
          const complete = sameStamps(intent.after, actual);
          if (!complete && !sameStamps(intent.before, actual)) continue;
          settle(data, tx, intent, complete, accounts);
          changed = true;
        }
        if (changed) write(data);
      }));
    },
    select(id, owner) {
      withFileLock(file, () => {
        const data = readFresh();
        if (!validOwner(owner) || visibleOwner(data, id) !== owner) throw denied();
        if (data.active[owner] !== id) { data.active[owner] = id; write(data); }
      });
    },
    clearSelection(id) {
      withFileLock(file, () => {
        const data = readFresh();
        let changed = false;
        for (const owner of Object.keys(data.active)) if (data.active[owner] === id) { data.active[owner] = null; changed = true; }
        if (changed) write(data);
      });
    },
    bindLegacy(id, owner, { account, unassignedOnly = false } = {}) {
      withFileLock(file, () => {
        const data = readFresh();
        if (!validKey(id) || !validOwner(owner) || publishing(data, id)
          || has(data.owners, id) && data.owners[id] !== owner && data.owners[id] !== GUEST_OWNER) throw denied();
        if (unassignedOnly && has(data.owners, id) && data.owners[id] !== owner) throw denied();
        const indexed = rolesByAccount.get(data).get(id);
        if (indexed !== undefined && indexed?.owner !== owner) throw denied();
        const family = account?.id === id && accountId(account);
        if (validKey(family) && (has(data.families, family) && data.families[family] !== owner
          || family !== id && has(data.owners, family) && data.owners[family] !== owner)) throw denied();
        data.owners[id] = owner;
        if (validKey(family)) data.families[family] = owner;
        if (!data.active[owner]) data.active[owner] = id;
        if (data.active[GUEST_OWNER] === id && owner !== GUEST_OWNER) data.active[GUEST_OWNER] = null;
        write(data);
      });
    },
  };
}
