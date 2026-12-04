import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { decrypt, inspectArchive } from '../tools/wxapkg.mjs';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';
import { privateDataPath, projectDataDirectory } from './data-directory.mjs';
import { resourceToken } from './resource-store.mjs';
import { extractWxapkgProtocolSchema, protocolFromWxapkgSchema } from './wxapkg-protocol-schema.mjs';

export const WECHAT_APP_ID = 'wx2ea52a972ea18e5e';
export const WECHAT_CDN = 'https://dhyaoj-cdn.khlgamen.com/HotUpdateRes/wx/';
export const WECHAT_MAIN_FILE = '__APP__.wxapkg';
export const WECHAT_PROTOCOL_FILE = '_src_chunks_.wxapkg';
export const WECHAT_UPLOAD_FILE_LIMIT = 16 * 1024 * 1024;
export const WECHAT_UPLOAD_LIMIT = WECHAT_UPLOAD_FILE_LIMIT * 2 + 64 * 1024;
const descriptorFile = 'protocol.json';
const packageRoot = () => privateDataPath(path.join(projectDataDirectory(), 'wechat-packages'));

function readEntry(bytes, match) {
  const { data } = decrypt(WECHAT_APP_ID, bytes);
  const found = inspectArchive(data).files.filter(entry => match(entry.relativePath));
  if (found.length !== 1) throw new Error('包内缺少唯一的目标文件');
  const { off, size } = found[0];
  return data.toString('utf8', off, off + size);
}

function savePackageFile(file, contents) {
  if (fs.existsSync(file)) {
    if (!fs.readFileSync(file).equals(contents)) throw new Error('同一标识下的微信包内容不一致');
    return;
  }
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, contents, { flag:'wx', mode:0o600, flush:true });
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force:true }); }
}

export function wechatMainVersions(bytes) {
  const settings = readEntry(bytes, name => /^src\/settings(?:\.[^/]+)?\.json$/.test(name));
  const assets = JSON.parse(settings).assets;
  if (assets?.server !== WECHAT_CDN || !resourceToken(assets.bundleVers?.resources))
    throw new Error('主包的资源服务器或版本索引无效');
  return assets.bundleVers;
}

export function installedWechatPackage() {
  const root = packageRoot();
  const pointer = readJson(path.join(root, 'active.json'), null);
  if (!pointer) return null;
  if (!/^[a-f0-9]{64}$/.test(pointer.id) || !resourceToken(pointer.resources)
    || !Number.isFinite(Date.parse(pointer.installedAt))) throw new Error('已上传微信包的记录无效');
  const folder = path.join(root, pointer.id);
  return { ...pointer, descriptor:privateDataPath(path.join(folder, descriptorFile), root) };
}

export function installWechatPackage(main, protocol) {
  if (![main, protocol].every(value => Buffer.isBuffer(value) && value.length > 0 && value.length <= WECHAT_UPLOAD_FILE_LIMIT))
    throw new Error('请选择两个有效的 wxapkg 文件，单个文件最大 16 MiB');
  let versions, schema, types;
  try { versions = wechatMainVersions(main); }
  catch (error) { throw new Error('主包校验失败：' + error.message); }
  try {
    schema = extractWxapkgProtocolSchema(readEntry(protocol, name => name === 'src/chunks/game.js'));
    types = protocolFromWxapkgSchema(schema);
    for (const name of ['LoginRequest', 'LoginResponse', 'PingRequest', 'PingResponse', 'Ack', 'Nack']) {
      const type = types[name];
      if (typeof type?.encode !== 'function' || typeof type?.decode !== 'function') throw new Error('缺少基础消息 ' + name);
      type.decode(type.encode(new type()).finish());
    }
  } catch (error) { throw new Error('协议分包校验失败：' + error.message); }

  const root = packageRoot();
  const id = createHash('sha256').update(main).update('\0').update(protocol).digest('hex');
  const pointer = path.join(root, 'active.json');
  return withFileLock(pointer, () => {
    const active = installedWechatPackage();
    if (active?.id === id) return active;
    const folder = privateDataPath(path.join(root, id), root);
    fs.mkdirSync(folder, { recursive:true, mode:0o700 });
    for (const [name, contents] of [[WECHAT_MAIN_FILE, main], [WECHAT_PROTOCOL_FILE, protocol]]) {
      savePackageFile(privateDataPath(path.join(folder, name), root), contents);
    }
    atomicJson(privateDataPath(path.join(folder, descriptorFile), root), schema);
    atomicJson(pointer, { id, resources:versions.resources, installedAt:new Date().toISOString() });
    return installedWechatPackage();
  });
}
