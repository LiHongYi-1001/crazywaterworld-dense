import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { cachedFileReader } from './json-store.mjs';

const derive = promisify(scrypt);
const cost = { N: 65536, r: 8, p: 2, maxmem: 96 * 1024 * 1024 };
export const REMEMBER_LOGIN_DAYS = 30;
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
    enabled: user.enabled, createdAt: user.createdAt, lastLoginAt: user.lastLoginAt ?? null };
}
function validate(data) {
  if (data?.version !== 1 || typeof data.enabled !== 'boolean' || !Array.isArray(data.users)
    || data.users.length > 100 || !Array.isArray(data.audit)) throw Error('格式错误');
  const ids = new Set(), names = new Set();
  for (const u of data.users) {
    if (!u || typeof u.id !== 'string' || ids.has(u.id) || names.has(u.username)
      || usernameOf(u.username) !== u.username || displayNameOf(u.displayName) !== u.displayName
      || !['admin', 'member'].includes(u.role) || typeof u.enabled !== 'boolean'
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
  function write(data) {
    validate(data);
    fs.mkdirSync(directory, { recursive: true });
    const temp = file + '.' + randomUUID() + '.tmp';
    try { fs.writeFileSync(temp, JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 }); fs.renameSync(temp, file); }
    finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  }
  // 仅全新安装默认关闭。曾经初始化后缺文件，不得静默降级免登录。
  if (!fs.existsSync(file) && !fs.existsSync(marker)) {
    write({ version: 1, enabled: false, users: [], audit: [] });
  }
  if (fs.existsSync(file) && !fs.existsSync(marker)) fs.writeFileSync(marker, '1\n', { flag: 'wx', mode: 0o600 });
  const readFresh = () => {
    try { return validate(JSON.parse(fs.readFileSync(file, 'utf8'))); }
    catch { throw new AuthError('系统认证数据不可用，请在本机检查；访问保护未放开', 503); }
  };
  const readCached = cachedFileReader(file, readFresh);
  return { file, read:() => structuredClone(readCached()), update(change) {
    const data = readFresh(); change(data); write(data); return data;
  } };
}
export function audit(data, actor, action, target = '') {
  data.audit.push({ at: new Date().toISOString(), actor, action, target });
  data.audit = data.audit.slice(-200);
}
// 首次创建可由受本机地址、来源和一次性校验保护的页面调用；恢复仍只供本机工具使用。
export async function initializeAdmin(directory, username, password, reset = false) {
  username = usernameOf(username);
  const store = openAuthStore(directory), credential = await passwordRecord(password);
  store.update(data => {
    if (!reset && data.users.length) throw new AuthError('已初始化管理员，请通过系统管理新增用户');
    if (reset) {
      const user = data.users.find(u => u.username === username && u.role === 'admin');
      if (!user) throw new AuthError('未找到该管理员');
      user.password = credential; user.enabled = true; user.authVersion++;
      audit(data, '本机', '恢复管理员', username);
    } else {
      data.users.push({ id: randomUUID(), username, displayName: username, role: 'admin', enabled: true,
        password: credential, authVersion: 1, createdAt: new Date().toISOString() });
      audit(data, '本机', '初始化管理员', username);
    }
  });
}
