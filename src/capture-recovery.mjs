import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DATA_DIR } from './accounts.mjs';
import { atomicJson, readJson } from './json-store.mjs';
import { resumeCaptureProxy } from '../tools/proxy-settings.mjs';

const proxyFields = ['ProxyEnable', 'ProxyServer', 'ProxyOverride'];

export function createCaptureJournal(file = path.join(DATA_DIR, 'capture-session.json')) {
  return {
    read: () => readJson(file, null),
    write: record => atomicJson(file, record),
    clear: () => fs.rmSync(file, { force: true }),
  };
}

const hasChanges = record => !!(record?.proxy?.pending.length || record?.ca || record?.files?.length);
const isMaterialName = name => typeof name === 'string' && /^(?:ca\.(?:crt|key)|capture-openssl\.cnf|leaf\.key|leaf-[a-z0-9._-]+\.(?:crt|key))$/i.test(name);

function materialDirectory(ca) {
  if (!ca.CA_DIR) return null;
  const dir = path.resolve(ca.CA_DIR);
  const info = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (info && !info.isDirectory()) throw new Error('无法确认本地证书目录');
  return dir;
}

export function newCaptureMaterialCandidates(ca, host) {
  const dir = materialDirectory(ca);
  if (!dir) return [];
  const safe = host.replace(/[^a-zA-Z0-9.-]/g, '_');
  const names = ['ca.crt', 'ca.key', 'capture-openssl.cnf', 'leaf.key', `leaf-${safe}.crt`, `leaf-${safe}.key`];
  return names.filter(name => !fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false }));
}

function materialIdentity(file) {
  const info = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
  if (!info?.isFile()) return null;
  const digest = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  return `${info.dev}:${info.ino}:${digest}`;
}

export function captureCreatedMaterials(ca, names) {
  if (!names.length) return [];
  const dir = materialDirectory(ca);
  return names.flatMap(name => {
    const identity = materialIdentity(path.join(dir, name));
    return identity ? [{ name, identity }] : [];
  });
}

export function removeCaptureMaterials(ca, files) {
  if (!files?.length) return 0;
  const dir = materialDirectory(ca);
  if (!dir) throw new Error('无法确认本地证书目录');
  let removed = 0;
  for (const { name, identity } of files) {
    if (!isMaterialName(name)) throw new Error('采集证书文件记录无效');
    const file = path.join(dir, name);
    if (materialIdentity(file) !== identity) continue;
    fs.unlinkSync(file);
    removed++;
  }
  return removed;
}

function validated(record) {
  if (record === null) return null;
  const bad = () => new Error('采集恢复记录格式无效，请检查 capture-session.json');
  if (record?.version !== 1 || typeof record.id !== 'string' || !record.id
    || !(record.owner === null || typeof record.owner === 'string')
    || !Number.isInteger(record.port) || record.port < 1 || record.port > 65535
    || typeof record.keepCa !== 'boolean' || typeof record.ready !== 'boolean') throw bad();
  if (record.ca && (!/^(?:[0-9a-f]{2}:?){32}$/i.test(record.ca.fingerprint ?? '')
    || !/^[0-9a-f]{40}$/i.test(record.ca.thumbprint ?? ''))) throw bad();
  const trustBefore = record.ca?.trustBefore;
  if (trustBefore !== undefined && (!/^[0-9a-f]{64}$/.test(trustBefore?.owner ?? '') || !Array.isArray(trustBefore.stores)
    || new Set(trustBefore.stores).size !== trustBefore.stores.length
    || trustBefore.stores.some(name => !['machineRoot', 'machineCA', 'userRoot', 'userCA'].includes(name)))) throw bad();
  if (record.files !== undefined && (!Array.isArray(record.files) || record.files.length > 6
    || record.files.some(file => !isMaterialName(file?.name) || !/^\d+:\d+:[0-9a-f]{64}$/.test(file.identity ?? ''))
    || new Set(record.files.map(file => file.name)).size !== record.files.length)) throw bad();
  if (record.proxy) {
    const { original, target, pending } = record.proxy;
    if (!original || typeof original !== 'object' || Array.isArray(original) || Object.keys(original).some(key =>
      !proxyFields.includes(key) || typeof original[key] !== 'string' && !(key === 'ProxyEnable' && Number.isInteger(original[key])))
      || target?.ProxyEnable !== '0x1' || target.ProxyServer !== `127.0.0.1:${record.port}` || target.ProxyOverride !== '<local>'
      || !Array.isArray(pending) || new Set(pending).size !== pending.length || pending.some(key => !proxyFields.includes(key))) throw bad();
  }
  return record;
}

export function captureCaIdentity(ca) {
  const fingerprint = ca.caFingerprint()?.split('=').at(-1).trim().replaceAll(':', '').toLowerCase();
  const thumbprint = ca.caThumbprint()?.replaceAll(':', '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(fingerprint ?? '') || !/^[0-9a-f]{40}$/.test(thumbprint ?? ''))
    throw new Error('无法确认当前测试 CA 的证书指纹');
  return { fingerprint, thumbprint };
}

export function assertCaptureCa(ca, saved) {
  const actual = captureCaIdentity(ca);
  if (saved.fingerprint !== actual.fingerprint || saved.thumbprint !== actual.thumbprint)
    throw new Error('本地 CA 已变化，无法确认采集证书归属');
}

export function removeCaptureTrust(ca, saved) {
  if (saved) assertCaptureCa(ca, saved);
  if (saved?.trustBefore) return ca.removeNewCaTrust(saved.thumbprint, saved.trustBefore);
  const present = ca.isInstalled();
  if (present) ca.uninstallCa();
  if (ca.isInstalled()) throw new Error('未能确认移除本次安装的测试 CA');
  return present;
}

export function createCaptureRecovery({ journal, ca, settings, acquireLock, isRunning }) {
  const load = () => validated(journal ? journal.read() : null);
  const inspect = ({ ignoreActive = false } = {}) => {
    if (!ignoreActive && isRunning()) return { pending: false };
    try {
      const record = load();
      if (!hasChanges(record)) return { pending: false };
      return { pending: true, recoverable: true, id: record.id, owner: record.owner };
    } catch (error) { return { pending: true, recoverable: false, error: error.message }; }
  };
  async function recover(id, check = () => {}) {
    if (isRunning()) throw new Error('当前采集仍在运行');
    const release = await acquireLock();
    try {
      if (isRunning()) throw new Error('当前采集仍在运行');
      const record = load();
      if (!hasChanges(record) || record.id !== id) throw new Error('采集恢复记录已变化，请刷新后再试');
      check();
      if (record.proxy?.pending.length) resumeCaptureProxy(settings, record.proxy, { onChange(snapshot) {
        record.proxy = snapshot;
        journal.write(record);
      } }).restore();
      if (record.ca) {
        if (!(record.keepCa && record.ready)) removeCaptureTrust(ca, record.ca);
        record.ca = null;
        journal.write(record);
      }
      if (!(record.keepCa && record.ready)) removeCaptureMaterials(ca, record.files);
      journal.clear();
      return { pending: false };
    } finally { await release(); }
  }
  return { inspect, recover };
}
