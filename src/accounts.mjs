import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_GATEWAY, toNumber } from './client.mjs';
import { createHash } from 'node:crypto';
import { worldName } from './world-name.mjs';
import { projectDataDirectory } from './data-directory.mjs';
import { atomicJson, cachedFileReader, withFileLock } from './json-store.mjs';
import { accountId } from './account-ownership.mjs';
export { accountId };

// 账号身份就是微信 openId：同一个号反复抓包，抓到的还是同一条记录，只是凭证被刷新。
// 一条记录 = 一份能登录的凭证 + 一点人类可读的标记（昵称、等级、区服）。
// 自检要在一个临时目录里验证「读 / 写 / 迁移」这条链，所以留一个环境变量出口。
// 正常运行时根本不会设它，路径与原来一致。
export const DATA_DIR = projectDataDirectory();
export const ACCOUNTS_PATH = path.join(DATA_DIR, 'accounts.json');
const readAccountsFile = cachedFileReader(ACCOUNTS_PATH, () => JSON.parse(fs.readFileSync(ACCOUNTS_PATH, 'utf8')));
// 早期版本只有一个账号，凭证写在这个文件里。现在只作为迁移来源与备份，不再写。
export const LEGACY_CREDENTIALS_PATH = path.join(DATA_DIR, 'credentials.json');

function emptyStore() {
  return { version: 1, activeId: null, accounts: [] };
}

function readPendingImport(row) {
  const account = row?.account;
  const openId = account?.login?.eworldParams?.openId;
  if ([row?.id, row?.owner, account?.id, openId].some(value => typeof value !== 'string' || !value.length || value.length > 200)
    || !['mitm', 'douyin', 'douyin-mitm', 'phone', 'alipay', 'wechat'].includes(account.source)
    || !Number.isSafeInteger(row.revision) || row.revision < 0) return null;
  const worldId = profileWorld(account) ? account.login.worldId : undefined;
  const label = typeof account.label === 'string' ? account.label : null;
  const roleId = validRole(account.roleId) ? account.roleId : undefined;
  return { id:row.id, owner:row.owner, account:{ id:account.id, label, source:account.source, roleId,
    login:{ worldId, eworldParams:{ openId } } }, settings:record(row.settings) ? row.settings : null, revision:row.revision };
}

export const profileWorld = account => {
  const value = toNumber(account?.login?.worldId);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
};

export function loginIdentity(credential) {
  const id = accountId(credential);
  if (!id) return null;
  const source = credential.source;
  const channel = source === 'phone' || source === 'alipay' ? source
    : ['douyin', 'douyin-mitm'].includes(source) ? 'douyin' : 'wechat';
  return JSON.stringify([channel, id]);
}

export function loginProfiles(store, credential) {
  const identity = loginIdentity(credential);
  return identity ? store.accounts.filter(row => loginIdentity(row) === identity) : [];
}

export function roleProfileId(credential) {
  const worldId = profileWorld(credential), identity = loginIdentity(credential);
  return worldId && identity ? 'role:' + createHash('sha256').update(JSON.stringify([identity,worldId])).digest('hex') : null;
}

const validRole = value => typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value)
  && BigInt(value) <= (1n << 63n) - 1n;

export function savedWorldRole(store, source, world, currentRoleId) {
  return loginProfiles(store, source).find(row => profileWorld(row) === world.worldId
    || (validRole(world.roleId) && (row.roleId === world.roleId || (row === source && world.roleId === currentRoleId))));
}

export function addRoleProfile(store, source, worlds, worldId, currentRoleId) {
  const target = worlds.find(row => row.worldId === worldId && validRole(row.roleId));
  if (!target || !validRole(currentRoleId)) throw Error('区服或角色未确认，请重新加载区服列表');
  const existing = savedWorldRole(store, source, target, currentRoleId);
  if (existing) return { account:existing, created:false };
  const currentWorlds = worlds.filter(row => row.roleId === currentRoleId);
  const pinned = profileWorld(source), listed = worlds.find(row => row.worldId === pinned);
  if ((source.roleId && source.roleId !== currentRoleId) || (listed?.roleId && listed.roleId !== currentRoleId)
      || (!pinned && currentWorlds.length !== 1)) throw Error('当前角色的登录区服无法确认');
  const credential = { ...toCredential(source), login:{ ...source.login, worldId }, loginFrameHex:null };
  const account = accountFromCredential(credential, { label:target.role?.nickname || null });
  account.id = roleProfileId(credential);
  if (!account.id || store.accounts.some(row => row.id === account.id)) throw Error('角色记录标识冲突');
  account.roleId = target.roleId;
  account.automation = { enabled:false, paused:true, optInDefaults:true };
  rememberSeen(account, target.role);
  if (!pinned) {
    source.login = { ...source.login, worldId:currentWorlds[0].worldId };
    source.loginFrameHex = null;
  }
  source.roleId = currentRoleId;
  store.accounts.push(account);
  return { account, created:true };
}

// 网页和 CLI 要的都是这一小块，凭证本体不往外散。
export function toCredential(account) {
  return {
    url: account.url,
    login: account.login,
    ...(account.loginFrameHex ? { loginFrameHex: account.loginFrameHex } : {}),
    source: account.source ?? 'mitm',
    capturedAt: account.capturedAt ?? null,
  };
}

export function accountFromCredential(credential, { label = null, now = new Date().toISOString() } = {}) {
  const id = accountId(credential);
  if (!id) throw new Error('这份凭证里没有 login.eworldParams.openId，认不出是哪个账号');
  const url = credential.url || credential.wsUrl;
  const login = credential.login || credential.body;
  if (!url || !login) throw new Error('凭证必须同时有 url 和 login');
  return {
    id,
    label,
    url,
    login,
    loginFrameHex: credential.loginFrameHex ?? null,
    source: credential.source ?? 'mitm',
    capturedAt: credential.capturedAt ?? null,
    addedAt: now,
    lastSeen: null,
  };
}

// 文件不存在或读坏时不让整条命令挂掉，调用方拿到的要么是空仓库要么是旧凭证合成的一条。
export function loadStore() {
  if (fs.existsSync(ACCOUNTS_PATH)) {
    return normalizeStore(structuredClone(readAccountsFile()));
  }
  if (fs.existsSync(LEGACY_CREDENTIALS_PATH)) {
    const credential = JSON.parse(fs.readFileSync(LEGACY_CREDENTIALS_PATH, 'utf8'));
    const account = accountFromCredential(credential, { label: null });
    return { ...emptyStore(), activeId: account.id, accounts: [account] };
  }
  return emptyStore();
}

export function hasAccountRecord(id) {
  if (!fs.existsSync(ACCOUNTS_PATH)) return loadStore().accounts.some(account => account.id === id);
  const { accounts } = readAccountsFile() ?? {};
  return Array.isArray(accounts) && accounts.some(account => account?.id === id && account.url && account.login);
}

// 用户统计与删除检查只需要已登记的账号键，不复制登录凭据或导入草稿。
export function registeredAccountIds() {
  const store = fs.existsSync(ACCOUNTS_PATH) ? readAccountsFile() : loadStore();
  if (!Array.isArray(store?.accounts) || store.accounts.some(row => typeof row?.id !== 'string'))
    throw Error('游戏账号清单不完整，请先核对账号档案');
  return new Set(store.accounts.map(row => row.id));
}

function normalizeStore(raw) {
  const store = emptyStore();
  if (!raw || typeof raw !== 'object') return store;
  const accounts = Array.isArray(raw.accounts) ? raw.accounts : [];
  store.accounts = accounts.filter((account) => account && typeof account.id === 'string' && account.url && account.login);
  if (Array.isArray(raw.pendingImports)) {
    store.pendingImports = raw.pendingImports.map(readPendingImport).filter(Boolean);
  }
  const active = store.accounts.find((account) => account.id === raw.activeId);
  store.activeId = active ? active.id : (store.accounts[0]?.id ?? null);
  return store;
}

export function saveStore(store) {
  withFileLock(ACCOUNTS_PATH, () => atomicJson(ACCOUNTS_PATH, store));
}

export const ACCOUNT_BACKUP_MAX_BYTES = 4 * 1024 * 1024;
const gameGateway = new URL(DEFAULT_GATEWAY);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function readBackupAccount(account, index, allowStoredId) {
  const fail = reason => { throw new Error(`备份中的第 ${index + 1} 个账号${reason}`); };
  if (!record(account) || !record(account.login) || !record(account.login.eworldParams)) fail('缺少登录信息');
  const params = account.login.eworldParams;
  const id = accountId(account);
  if (!['openId', 'token', 'sign'].every(key => typeof params[key] === 'string' && params[key].trim())
      || !id || id.length > 200 || ['__proto__', 'prototype', 'constructor'].includes(id))
    fail('的身份或登录信息不完整');
  const timestamp = params.timestamp;
  if (!(Number.isSafeInteger(timestamp) && timestamp > 0) &&
      !(typeof timestamp === 'string' && /^\d+$/.test(timestamp) && Number.isSafeInteger(Number(timestamp)) && Number(timestamp) > 0) &&
      !(record(timestamp) && Number.isInteger(timestamp.low) && Number.isInteger(timestamp.high)))
    fail('的登录时间格式无效');

  let url;
  if (typeof account.url !== 'string') fail('的登录网关无效');
  try { url = new URL(account.url); } catch { fail('的登录网关无效'); }
  if (url.origin !== gameGateway.origin || url.username || url.password || url.hash)
    fail('的登录网关与游戏网关不匹配');
  if (account.loginFrameHex != null && (typeof account.loginFrameHex !== 'string' || !/^(?:[0-9a-f]{2})*$/i.test(account.loginFrameHex)))
    fail('的登录帧格式无效');

  const saved = account.automation;
  const automation = { enabled: false, paused: true };
  if (saved?.optInDefaults === true || !record(saved?.tasks)) automation.optInDefaults = true;
  if (Number.isSafeInteger(saved?.rounds) && saved.rounds >= 0 && saved.rounds <= 100000)
    automation.rounds = saved.rounds;
  if (Number.isSafeInteger(saved?.everySeconds) && saved.everySeconds >= 1 && saved.everySeconds <= 86400)
    automation.everySeconds = saved.everySeconds;
  if (Number.isSafeInteger(saved?.fishingGoldReserve) && saved.fishingGoldReserve >= 0)
    automation.fishingGoldReserve = saved.fishingGoldReserve;
  if (record(saved?.tasks)) automation.tasks = Object.fromEntries(Object.entries(saved.tasks).filter(([, value]) => typeof value === 'boolean'));
  const seen = account.lastSeen;
  const lastSeen = record(seen) ? {
    nickname: typeof seen.nickname === 'string' ? seen.nickname : null,
    level: Number.isSafeInteger(seen.level) ? seen.level : null,
    power: Number.isSafeInteger(seen.power) ? seen.power : null,
    worldId: typeof seen.worldId === 'string' || Number.isSafeInteger(seen.worldId) ? seen.worldId : null,
    at: typeof seen.at === 'string' ? seen.at : null,
  } : null;
  const addedAt = typeof account.addedAt === 'string' ? account.addedAt : undefined;
  const capturedAt = typeof account.capturedAt === 'string' ? account.capturedAt : null;
  const source = ['mitm', 'douyin', 'douyin-mitm', 'phone', 'alipay'].includes(account.source) ? account.source : 'mitm';
  const checked = accountFromCredential({ ...account, source, capturedAt }, { label: typeof account.label === 'string' ? account.label : null, now: addedAt });
  const linkedRole = checked.id !== account.id;
  const retainedId = linkedRole && typeof account.id === 'string' && allowStoredId?.(account.id);
  if (linkedRole) {
    if (!retainedId && (typeof account.id !== 'string' || !account.id.startsWith('role:'))) fail('的身份或登录信息不完整');
    if (!retainedId && account.id !== roleProfileId(checked)) fail('的角色标识与登录区服不匹配');
    checked.id = account.id;
  }
  if ((linkedRole && !retainedId || account.roleId != null) && !validRole(account.roleId)) fail('的角色编号无效');
  return { ...checked, lastSeen, automation, ...(account.roleId ? { roleId:account.roleId } : {}) };
}

export function readBackupAccounts(backup, { allowStoredId } = {}) {
  if (backup?.version !== 1 || !Array.isArray(backup.accounts) || !backup.accounts.length)
    throw new Error('请选择控制台导出的账号备份文件');
  return backup.accounts.map((account, index) => readBackupAccount(account, index, allowStoredId));
}

export function mergeAccountBackup(store, backup) {
  const accounts = readBackupAccounts(backup);
  const ids = new Set(store.accounts.map(account => account.id));
  const added = accounts.filter(account => {
    if (ids.has(account.id)) return false;
    ids.add(account.id);
    return true;
  });
  store.accounts.push(...added);
  if (!store.activeId) store.activeId = added.find(account => account.id === backup.activeId)?.id ?? added[0]?.id ?? null;
  return { added: added.length, skipped: accounts.length - added.length };
}

// 抓到同一账号的新凭证就地替换（凭证会过期，token/sign 每次登录都变），
// 但保留原来的人工标记与 lastSeen，只更新凭证本体。
export function upsertAccount(store, credential, { label = null, roleId = null, preferredId = null, now = new Date().toISOString() } = {}) {
  const fresh = accountFromCredential(credential, { label, now });
  const family = loginProfiles(store, fresh), world = profileWorld(fresh), verifiedRole = validRole(roleId);
  const matchedRole = verifiedRole ? family.find(row => row.roleId === roleId) : null;
  const matchedWorld = world ? family.find(row => profileWorld(row) === world) : null;
  if (verifiedRole && matchedWorld?.roleId && matchedWorld.roleId !== roleId) throw Error('登录区服与已保存角色不匹配');
  const selected = family.find(row => row.id === store.activeId) ?? family[0];
  const retained = preferredId && store.accounts.find(row => row.id === preferredId);
  if (retained && !family.includes(retained)) {
    // 同一真实角色可以从另一渠道核对。保留已登记档案原来的登录通道和备份键。
    if (label !== null) retained.label = label;
    if (verifiedRole) retained.roleId = roleId;
    return { account:retained, created:false };
  }
  const existing = retained || matchedRole || matchedWorld || (!verifiedRole || !world || family.length === 1 && !profileWorld(selected) ? selected : null);
  if (!existing) {
    if (preferredId) fresh.id = preferredId;
    else if (family.length) fresh.id = roleProfileId(fresh);
    if (!fresh.id || store.accounts.some(row => row.id === fresh.id)) throw Error('角色记录标识冲突');
    fresh.automation = { enabled:false, optInDefaults:true, ...(family.length ? { paused:true } : {}) };
    if (verifiedRole) fresh.roleId = roleId;
  }

  for (const row of family) {
    const entry = profileWorld(row) || (row === existing ? world : 0);
    row.login = { ...fresh.login, ...(entry ? { worldId:entry } : {}) };
    row.loginFrameHex = entry === world ? fresh.loginFrameHex : null;
    row.url = fresh.url;
    row.source = fresh.source;
    row.capturedAt = fresh.capturedAt;
  }
  if (existing) {
    if (label !== null) existing.label = label;
    if (verifiedRole) existing.roleId = roleId;
    return { account:existing, created:false };
  }
  store.accounts.push(fresh);
  if (!store.activeId) store.activeId = fresh.id;
  return { account:fresh, created:true };
}

export function rememberSeen(account, player, now = new Date().toISOString()) {
  if (!account) return;
  account.lastSeen = {
    nickname: player?.nickname ?? account.lastSeen?.nickname ?? null,
    level: player?.level ?? account.lastSeen?.level ?? null,
    power: player?.power ?? account.lastSeen?.power ?? null,
    worldId: player?.worldId ?? account.lastSeen?.worldId ?? null,
    at: now,
  };
  if (!account.label && account.lastSeen.nickname) account.label = account.lastSeen.nickname;
}

export function removeAccount(store, id) {
  const before = store.accounts.length;
  store.accounts = store.accounts.filter((account) => account.id !== id);
  if (store.activeId === id) store.activeId = store.accounts[0]?.id ?? null;
  return store.accounts.length !== before;
}

export function setActive(store, id) {
  if (!store.accounts.some((account) => account.id === id)) throw new Error(`没有账号 ${id}`);
  store.activeId = id;
}

// 选择顺序：显式指定（id / 昵称 / 1 起的序号）→ 当前选中 → 只有一条就用它。
export function pickAccount(store, selector = null) {
  if (selector !== null && selector !== undefined && selector !== '') {
    const wanted = String(selector).trim();
    const byId = store.accounts.find((account) => account.id === wanted);
    if (byId) return byId;
    const byLabel = store.accounts.find((account) => account.label && account.label === wanted);
    if (byLabel) return byLabel;
    const order = Number(wanted);
    if (Number.isInteger(order) && order >= 1 && order <= store.accounts.length) return store.accounts[order - 1];
    const partial = store.accounts.filter((account) => account.id.startsWith(wanted) || (account.label ?? '').includes(wanted));
    if (partial.length === 1) return partial[0];
    if (partial.length > 1) throw new Error(`"${wanted}" 匹配到多个账号: ${partial.map((account) => describeAccount(account).title).join(', ')}`);
    throw new Error(`找不到账号 "${wanted}"`);
  }
  if (store.activeId) {
    const active = store.accounts.find((account) => account.id === store.activeId);
    if (active) return active;
  }
  return store.accounts[0] ?? null;
}

// 默认给网页看的就是打码版；要看全文得单独点一次「显示凭证」。
function mask(value) {
  const text = String(value ?? '');
  if (!text) return '';
  if (text.length <= 8) return '*'.repeat(text.length);
  return `${text.slice(0, 4)}${'*'.repeat(8)}${text.slice(-4)}`;
}

export function accountDisplayName(account) {
  return account.label || account.lastSeen?.nickname || `账号 ${account.id.slice(0, 6)}`;
}

export function describeAccount(account, { active = false } = {}) {
  const params = account.login?.eworldParams ?? {};
  let title = accountDisplayName(account);
  const lastSeen = account.lastSeen
    ? { ...account.lastSeen, worldName: worldName(account.lastSeen.worldId) }
    : null;
  if (account.source === 'alipay' && lastSeen?.nickname) {
    const remark = account.label !== lastSeen.nickname ? account.label : null;
    title = [remark, lastSeen.nickname, lastSeen.worldName].filter(Boolean).join(' · ');
  }
  return {
    id: account.id,
    label: account.label ?? null,
    title,
    url: account.url,
    source: account.source,
    capturedAt: account.capturedAt,
    addedAt: account.addedAt,
    lastSeen,
    active,
    loginWorldName:worldName(profileWorld(account)),
    masked: {
      openId: mask(params.openId),
      token: mask(params.token),
      sign: mask(params.sign),
    },
    hasFrame: Boolean(account.loginFrameHex),
  };
}

export function revealAccount(account) {
  const params = account.login?.eworldParams ?? {};
  return {
    ...describeAccount(account),
    raw: {
      openId: params.openId ?? null,
      token: params.token ?? null,
      timestamp: params.timestamp ?? null,
      sign: params.sign ?? null,
    },
    loginFrameHex: account.loginFrameHex ?? null,
  };
}
