import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { atomicJson, cachedFileReader, withFileLock } from './json-store.mjs';
import { defaultResourceLimits, validResourceLimits } from './account-resource-limits.mjs';

const derive = promisify(scrypt);
const cost = { N: 65536, r: 8, p: 2, maxmem: 96 * 1024 * 1024 };
export const REMEMBER_LOGIN_DAYS = 30;
export const ADMIN_SETUP_MINUTES = 10;
const httpAuthority = /^https?:\/\/(?:[a-z0-9_.-]+|\[[a-f0-9:.]+\])(?::[0-9]+)?(?=$|[/?#])/i;
const setupCodePattern = /^[A-Za-z0-9_-]{43}$/;
const setupDigest = code => createHash('sha256').update(code).digest();

export function canonicalHttpOrigin(header, { allowPath = false } = {}) {
  const authority = typeof header === 'string' ? header.match(httpAuthority)?.[0] : null;
  if (!authority || (!allowPath && authority !== header)) return null;
  try { return new URL(authority).origin; } catch { return null; }
}

export class AuthError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; this.code = 'SYSTEM_AUTH'; }
}
export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 128)
    throw new AuthError('密码须为 12 至 128 个字符');
}
export function usernameOf(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_.-]{3,40}$/.test(value)) throw new AuthError('用户名须为 3 至 40 位字母、数字、点、下划线或短横线');
  return value.toLowerCase();
}
export function displayNameOf(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 40) throw new AuthError('显示名称须为 1 至 40 个字符');
  return value.trim();
}
let hashing = 0;
async function hash(password, salt) {
  if (hashing >= 2) throw new AuthError('认证繁忙，请稍后重试', 429);
  hashing++;
  try { return await derive(password, salt, 64, cost); } finally { hashing--; }
}
export async function passwordRecord(password) {
  validatePassword(password);
  const salt = randomBytes(16).toString('hex');
  return { algorithm: 'scrypt-v1', salt, hash: (await hash(password, salt)).toString('hex') };
}
export async function passwordMatches(password, record) {
  if (typeof password !== 'string' || password.length > 128) return false;
  const actual = await hash(password, record?.salt ?? '00000000000000000000000000000000');
  return timingSafeEqual(actual, Buffer.from(record?.hash ?? '00'.repeat(64), 'hex')) && !!record;
}
export function publicUser(user) {
  return { id: user.id, username: user.username, displayName: user.displayName, role: user.role,
    enabled: user.enabled, createdAt: user.createdAt, lastLoginAt: user.lastLoginAt ?? null,
    ...Object.fromEntries(userLimitFields.filter(key => user[key] != null).map(key => [key,user[key]])) };
}
export const userLimitFields = ['automationConcurrency','manualConcurrency','gameAccountLimit'];
export function effectiveResourceLimits(defaults = defaultResourceLimits, user) {
  return { automationConcurrency:user?.automationConcurrency ?? defaults.automationConcurrency,
    manualConcurrency:user?.manualConcurrency ?? defaults.manualConcurrency,
    accountsPerUser:user?.gameAccountLimit ?? defaults.accountsPerUser };
}
function validate(data) {
  if (data?.version !== 1 || typeof data.enabled !== 'boolean' || !Array.isArray(data.users)
    || data.users.length > 100 || !Array.isArray(data.audit)) throw Error('格式错误');
  if (data.resourceLimits !== undefined && !validResourceLimits(data.resourceLimits)) throw Error('资源限制格式错误');
  if (data.publicOrigin !== undefined && (!data.publicOrigin || canonicalHttpOrigin(data.publicOrigin) !== data.publicOrigin))
    throw Error('管理员访问地址错误');
  const grant = data.setupGrant;
  if (grant !== undefined && (!grant?.origin || canonicalHttpOrigin(grant.origin) !== grant.origin
    || !/^[a-f0-9]{64}$/.test(grant.hash) || !Number.isSafeInteger(grant.expiresAt) || data.users.length))
    throw Error('管理员设置授权错误');
  const ids = new Set(), names = new Set();
  for (const u of data.users) {
    if (!u || typeof u.id !== 'string' || ids.has(u.id) || names.has(u.username)
      || usernameOf(u.username) !== u.username || displayNameOf(u.displayName) !== u.displayName
      || !['admin', 'member'].includes(u.role) || typeof u.enabled !== 'boolean'
      || !validResourceLimits(effectiveResourceLimits(data.resourceLimits,u))
      || !Number.isSafeInteger(u.authVersion) || u.authVersion < 1
      || u.password?.algorithm !== 'scrypt-v1' || !/^[a-f0-9]{32}$/.test(u.password.salt)
      || !/^[a-f0-9]{128}$/.test(u.password.hash)) throw Error('用户记录错误');
    ids.add(u.id); names.add(u.username);
  }
  if (data.enabled && !data.users.some(u => u.enabled && u.role === 'admin')) throw Error('缺少有效管理员');
  return data;
}
export function openAuthStore(directory) {
  const file = path.join(directory, 'system-auth.json');
  const marker = path.join(directory, '.system-auth-initialized');
  // 仅全新安装默认关闭。曾经初始化后缺文件，不得静默降级免登录。
  if (!fs.existsSync(marker)) withFileLock(file, () => {
    if (fs.existsSync(marker)) return;
    if (!fs.existsSync(file)) atomicJson(file, { version: 1, enabled: false, users: [], audit: [] });
    fs.writeFileSync(marker, '1\n', { flag: 'wx', mode: 0o600 });
  });
  const readFresh = () => {
    try { return validate(JSON.parse(fs.readFileSync(file, 'utf8'))); }
    catch { throw new AuthError('系统认证数据不可用，请在本机检查；访问保护未放开', 503); }
  };
  const readCached = cachedFileReader(file, readFresh);
  return {
    file, read:() => structuredClone(readCached()),
    hasUser:id => readCached().users.some(u => u.id === id),
    resourceLimits(owner) {
      const data = readCached();
      return effectiveResourceLimits(data.resourceLimits, owner && data.users.find(u => u.id === owner));
    },
    gameAccountLimit(owner) {
      const data = readCached();
      return data.users.find(u => u.id === owner)?.gameAccountLimit ?? data.resourceLimits?.accountsPerUser ?? defaultResourceLimits.accountsPerUser;
    },
    update(change) {
      return withFileLock(file, () => {
        const data = readFresh();
        change(data);
        atomicJson(file, validate(data));
        return data;
      });
    },
  };
}
export function audit(data, actor, action, target = '') {
  data.audit.push({ at: new Date().toISOString(), actor, action, target });
  data.audit = data.audit.slice(-200);
}
export function adminAccessOrigin(value) {
  const origin = typeof value === 'string' && canonicalHttpOrigin(value.replace(/\/$/, ''));
  if (!origin) throw new AuthError('访问地址须包含 http:// 或 https://、域名或 IP 及实际端口，不含路径或参数');
  return origin;
}

function requireUninitialized(data) {
  if (data.enabled || data.users.length) throw new AuthError('管理员已创建，请登录系统管理', 409);
}

export function issueAdminSetupCode(directory, address, now = Date.now) {
  const origin = adminAccessOrigin(address);
  const code = randomBytes(32).toString('base64url');
  openAuthStore(directory).update(data => {
    requireUninitialized(data);
    data.setupGrant = { origin, hash: setupDigest(code).toString('hex'), expiresAt: now() + ADMIN_SETUP_MINUTES * 60_000 };
  });
  return { origin, code };
}

export function verifyAdminSetup(data, { origin, code, now }) {
  const grant = data.setupGrant;
  if (!grant || grant.origin !== origin || grant.expiresAt <= now() || typeof code !== 'string'
    || !setupCodePattern.test(code) || !timingSafeEqual(setupDigest(code), Buffer.from(grant.hash, 'hex')))
    throw new AuthError('设置码无效或已过期，请核对访问地址并在部署终端重新生成', 403);
}

export async function initializeAdmin(directory, username, password, reset = false, { setup, publicOrigin } = {}) {
  username = usernameOf(username);
  const origin = setup?.origin ?? publicOrigin;
  const store = openAuthStore(directory), credential = await passwordRecord(password);
  store.update(data => {
    if (reset) {
      const user = data.users.find(u => u.username === username && u.role === 'admin');
      if (!user) throw new AuthError('未找到该管理员');
      user.password = credential; user.enabled = true; user.authVersion++;
      audit(data, '本机', '恢复管理员', username);
    } else {
      requireUninitialized(data);
      if (setup) verifyAdminSetup(data, setup);
      if (origin) data.publicOrigin = adminAccessOrigin(origin);
      delete data.setupGrant;
      data.users.push({ id: randomUUID(), username, displayName: username, role: 'admin', enabled: true,
        password: credential, authVersion: 1, createdAt: new Date().toISOString() });
      audit(data, setup ? '一次性设置码' : '部署终端', '初始化管理员', username);
    }
  });
}
