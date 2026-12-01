import fs from 'node:fs';
import path from 'node:path';
import { decrypt, inspectArchive } from '../tools/wxapkg.mjs';
import { wechatResourceUsers } from './wechat-resource-paths.mjs';

export const PROTO_BUNDLE = path.resolve(import.meta.dirname, '../work/extracted/_src_chunks_/src/chunks/game.js');
const DROP_IN_BUNDLES = ['../_src_chunks_.wxapkg', '../protocol/_src_chunks_.wxapkg'];
const APPID = 'wx2ea52a972ea18e5e';

function directories(root) {
  try {
    return fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return [];
    throw error;
  }
}

function cachedPackages() {
  const windowsRoot = process.env.APPDATA && path.join(process.env.APPDATA, 'Tencent/xwechat/radium/users');
  const { users, inaccessible } = wechatResourceUsers(windowsRoot);
  const candidates = [];
  for (const user of users) {
    const root = path.join(user, 'applet/packages', APPID);
    for (const version of directories(root).filter(name => /^\d+$/.test(name))) {
      const file = path.join(root, version, '_src_chunks_.wxapkg');
      if (fs.existsSync(file)) candidates.push({ version: Number(version), file });
    }
  }
  if (!candidates.length && inaccessible) {
    throw Error('macOS 未允许读取微信游戏缓存。请检查微信缓存的文件访问权限，或用 CW_PROTO_BUNDLE 指定自己的协议包。');
  }
  return candidates.sort((a, b) => b.version - a.version).map(entry => entry.file);
}

function readBundle(file) {
  const input = fs.readFileSync(file);
  if (!/\.wxapkg$/i.test(file)) return input.toString('utf8');
  const { data } = decrypt(APPID, input);
  const entry = inspectArchive(data).files.find(item => item.relativePath === 'src/chunks/game.js');
  if (!entry) throw new Error(file + ' 中缺少 src/chunks/game.js，请使用 _src_chunks_.wxapkg');
  return data.toString('utf8', entry.off, entry.off + entry.size);
}

function protocolFileIdentity(file, { type, version }) {
  try {
    const info = fs.statSync(file, { bigint:true, throwIfNoEntry:false });
    if (info?.isFile()) return JSON.stringify([path.resolve(file), type, version,
      ...[info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].map(String)]);
  } catch { /* 无法取得文件标识时，仍按原规则读取协议。 */ }
  return null;
}

export function readProtocolSource(bundlePath, reportSource, knownIdentity = null) {
  const read = (file, type, version = null) => {
    const source = { type, version };
    const identity = reportSource ? protocolFileIdentity(file, source) : null;
    if (identity && identity === knownIdentity) {
      reportSource(source, identity);
      return null;
    }
    const content = readBundle(file);
    if (identity && protocolFileIdentity(file, source) !== identity) throw new Error('读取期间协议文件已变化，请重新读取');
    reportSource?.(source, identity);
    return content;
  };
  const explicit = bundlePath || process.env.CW_PROTO_BUNDLE;
  if (explicit) return read(explicit, '指定协议包');
  let cacheError;
  try {
    for (const file of cachedPackages()) {
      try { return read(file, '微信缓存', Number(path.basename(path.dirname(file)))); }
      catch (error) { cacheError ??= error; }
    }
  } catch (error) { cacheError = error; }
  let dropInError;
  for (const relative of DROP_IN_BUNDLES) {
    const file = path.resolve(import.meta.dirname, relative);
    if (!fs.existsSync(file)) continue;
    try { return read(file, '手动放置的协议包'); }
    catch (error) { dropInError ??= error; }
  }
  if (fs.existsSync(PROTO_BUNDLE)) return read(PROTO_BUNDLE, '项目协议包');
  if (dropInError) throw dropInError;
  if (cacheError) throw cacheError;
  throw new Error('缺少协议文件。可将 _src_chunks_.wxapkg 放在控制台根目录或 protocol 目录，在电脑版微信打开游戏读取缓存，或用 CW_PROTO_BUNDLE 指定已有协议文件。');
}
