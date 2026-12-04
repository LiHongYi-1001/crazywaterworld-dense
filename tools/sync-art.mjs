// 把游戏自己的 UI 贴图镜像到 work/cdn/art/，并生成「图标名 → 图集矩形」索引。
//
// 贴图不是按名字存在磁盘上的：微信缓存里的文件名是一串数字，真正的身份写在 bundle 配置里
// （`paths` 给名字、`uuids` 给压缩过的 uuid、`versions.native/import` 给哈希），
// 拼出的 URL 与 cacheList.json 里的原始 URL 完全一致，所以能精确对上，不靠猜。
// 矩形在 FGUI 二进制里，解析见 src/fgui.mjs。
//
// 用法:
//   node tools/sync-art.mjs           # 只用微信缓存里已有的，缺的页面列出来
//   node tools/sync-art.mjs --fetch   # 缺的页面从 CDN 下载
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { parsePackage, ITEM_TYPE } from '../src/fgui.mjs';
import { getConfig } from '../src/config.mjs';
import { wechatResourceUsers } from '../src/wechat-resource-paths.mjs';
import { withFileLock } from '../src/json-store.mjs';
import { decrypt, inspectArchive } from './wxapkg.mjs';
import { resourceToken } from '../src/resource-store.mjs';

export const APPID = 'wx2ea52a972ea18e5e';
export const SERVER = 'https://dhyaoj-cdn.khlgamen.com/HotUpdateRes/wx/';
export const ART_DIR = path.resolve(import.meta.dirname, '../work/cdn/art');

// 真的要用到的包，按「界面会显示什么」挑的，贡献与体积见 work/tmp/probe-art-value.mjs：
//   ui_iconlib/ui_iconlib2 道具与资源图标  ui_iconequip 装备  ui_herohead/ui_herohead2 英雄头像
//   ui_building 建筑与工厂  ui_iconaccess 少数建筑与要塞  ui_iconchip 芯片
//   ui_iconworker 工人  ui_preset 预设  ui_chat_iframe 聊天头像框
export const BUNDLES = [
  'ui_iconlib',
  'ui_iconlib2',
  'ui_herohead',
  'ui_herohead2',
  'ui_iconequip',
  'ui_building',
  'ui_iconchip',
  'ui_iconaccess',
  'ui_preset',
  'ui_chat_iframe',
  'ui_emoji',
  'ui_iconworker',
];
// These UI packages also contain warehouse item sprites. Only fill configured
// icon names absent from the primary packages, not similarly named UI widgets.
const ITEM_BUNDLES = ['ui_iconactivity', 'ui_head_frame', 'ui_skin', 'ui_linkage_lsr', 'ui_iconoldactivity'];

const BASE64_KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64 = new Map([...BASE64_KEYS].map((c, i) => [c, i]));
const HEX = '0123456789abcdef'.split('');

// 与 Cocos core/utils/decode-uuid 同款：保留前两位，其余 base64 对折成十六进制，插回短横线模板。
export function decodeUuid(uuid) {
  const raw = String(uuid).split('@')[0];
  if (raw.length !== 22) return raw;
  const hex = [raw[0], raw[1]];
  for (let i = 2; i < 22; i += 2) {
    const lhs = B64.get(raw[i]);
    const rhs = B64.get(raw[i + 1]);
    if (lhs === undefined || rhs === undefined) return raw;
    hex.push(HEX[lhs >> 2], HEX[((lhs & 3) << 2) | (rhs >> 4)], HEX[rhs & 15]);
  }
  const s = hex.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

// 微信给小游戏单独划了一块缓存目录，目录名是账号哈希，这里挨个找哪个里面有 cacheList。
export function findCacheDir() {
  const root = path.join(os.homedir(), 'AppData', 'Roaming', 'Tencent', 'xwechat', 'radium', 'users');
  const { users } = wechatResourceUsers(root);
  for (const user of users) {
    const dir = path.join(user, 'applet', 'local', APPID, 'usr', 'gamecaches');
    if (fs.existsSync(path.join(dir, 'cacheList.json'))) return dir;
  }
  return null;
}

// Use the active game's bundle versions: a cache may retain multiple versions
// of the same bundle, each packing its sprites at different coordinates.
function bundleVersions(cacheDir) {
  const root = path.resolve(cacheDir, '../../../../packages', APPID);
  if (!fs.existsSync(root)) return { versions: {}, fallback: true };
  const files = fs.readdirSync(root).filter(v => /^\d+$/.test(v)).sort((a, b) => Number(b) - Number(a));
  for (const version of files) {
    const file = path.join(root, version, '__APP__.wxapkg');
    if (!fs.existsSync(file)) continue;
    try {
      const { data } = decrypt(APPID, fs.readFileSync(file));
      const entry = inspectArchive(data).files.find(f => /^src\/settings(?:\.[^/]+)?\.json$/.test(f.relativePath));
      if (!entry) continue;
      const versions = JSON.parse(data.toString('utf8', entry.off, entry.off + entry.size)).assets?.bundleVers;
      if (versions && Object.keys(versions).length) return { versions, fallback: version !== files[0] };
    } catch {
      console.warn(`微信游戏包 ${version} 的素材版本清单无法读取，尝试其他本地版本`);
    }
  }
  return { versions: {}, fallback: true };
}

export function readCacheList(cacheDir) {
  const list = JSON.parse(fs.readFileSync(path.join(cacheDir, 'cacheList.json'), 'utf8'));
  const byUrl = new Map();
  for (const [url, info] of Object.entries(list.files ?? {})) {
    const local = info.url?.startsWith('wxfile://usr/gamecaches/') ? path.join(cacheDir, info.url.slice('wxfile://usr/gamecaches/'.length)) : null;
    byUrl.set(url, { bundle: info.bundle, local });
  }
  return byUrl;
}

export function readBundleConfig(cacheDir, bundle) {
  const dir = path.join(cacheDir, bundle);
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter(file => file.endsWith('.json'));
  files.sort((a, b) => fs.statSync(path.join(dir, b)).mtimeMs - fs.statSync(path.join(dir, a)).mtimeMs);
  for (const file of files) {
    const full = path.join(dir, file);
    const cfg = parseBundleConfig(full);
    if (cfg) return cfg;
  }
  return null;
}

function parseBundleConfig(file) {
  try {
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    return cfg?.paths && Array.isArray(cfg.types) && Array.isArray(cfg.uuids) && cfg.versions ? cfg : null;
  } catch { return null; }
}

// 每个资源在 CDN 上的真实地址：native 优先（贴图 .png、二进制 .bin），没有才回落到 import 的 .json。
export function assetUrl(bundle, cfg, index, typeName) {
  const uuid = decodeUuid(cfg.uuids[index]);
  const nativeVer = new Map();
  for (let i = 0; i + 1 < (cfg.versions.native ?? []).length; i += 2) nativeVer.set(cfg.versions.native[i], cfg.versions.native[i + 1]);
  const importVer = new Map();
  for (let i = 0; i + 1 < (cfg.versions.import ?? []).length; i += 2) importVer.set(cfg.versions.import[i], cfg.versions.import[i + 1]);
  const ext = typeName === 'cc.ImageAsset' ? 'png' : 'bin';
  if (nativeVer.has(index)) return `${SERVER}remote/${bundle}/native/${uuid.slice(0, 2)}/${uuid}.${nativeVer.get(index)}.${ext}`;
  return `${SERVER}remote/${bundle}/import/${uuid.slice(0, 2)}/${uuid}.${importVer.get(index)}.json`;
}

async function materialize(url, target, byUrl, allowFetch, signal) {
  signal?.throwIfAborted();
  if (fs.existsSync(target)) return fs.statSync(target).size;
  const cached = byUrl.get(url);
  const local = cached?.local && fs.existsSync(cached.local);
  if (!local && !allowFetch) return 0;
  const temp = target + '.' + randomUUID() + '.tmp';
  try {
    if (local) fs.copyFileSync(cached.local, temp);
    else {
      let bytes;
      try {
        const timeout = AbortSignal.timeout(20000);
        const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
        if (!res.ok) return -1;
        bytes = Buffer.from(await res.arrayBuffer());
      } catch {
        signal?.throwIfAborted();
        return -1;
      }
      signal?.throwIfAborted();
      fs.writeFileSync(temp, bytes);
    }
    fs.renameSync(temp, target);
  } finally { fs.rmSync(temp, { force: true }); }
  return fs.statSync(target).size;
}

// A stable, versioned filename also lets browsers cache the PNG without
// serving yesterday's texture against today's sprite rectangles.
function resourceFile(name, url, ext) {
  const version = createHash('sha256').update(url).digest('hex').slice(0, 16);
  return name + '.' + version + '.' + ext;
}

export async function syncArt({ fetchMissing = false, signal, cacheDir = findCacheDir(), artDir = ART_DIR, cdnVersions } = {}) {
  signal?.throwIfAborted();
  if (!cacheDir && (!fetchMissing || !cdnVersions))
    throw new Error('没找到微信小游戏缓存，请在运行控制台的电脑上用电脑版微信打开一次游戏');
  const byUrl = cacheDir ? readCacheList(cacheDir) : new Map();
  const { versions, fallback } = cacheDir ? bundleVersions(cacheDir) : { versions:cdnVersions, fallback:false };
  const indexPath = path.join(artDir, 'index.json');
  let itemNames;
  try { itemNames = new Set(getConfig().tables.ItemCfg.data.flatMap(r => r.pic ? [r.pic, r.pic + '_hw', r.pic + '_s_hw'] : [])); } catch {}
  const needsConfig = !itemNames?.size;
  const icons = Object.create(null);
  const pages = new Set();
  const missing = new Set();
  const stats = [];
  const incomplete = new Set();

  for (const bundle of [...BUNDLES, ...ITEM_BUNDLES]) {
    signal?.throwIfAborted();
    if (ITEM_BUNDLES.includes(bundle) && needsConfig) {
      incomplete.add(bundle);
      stats.push(`${bundle}: 缺少道具配置，保留原有图标`);
      continue;
    }
    if (fallback) incomplete.add(bundle);
    const dir = path.join(artDir, bundle);
    fs.mkdirSync(dir, { recursive: true });
    const version = versions[bundle];
    let cfg;
    if (resourceToken(version)) {
      const name = 'config.' + version + '.json';
      const full = path.join(dir, name);
      if (await materialize(SERVER + 'remote/' + bundle + '/' + name, full, byUrl, fetchMissing, signal) > 0) cfg = parseBundleConfig(full);
    }
    if (!cfg) {
      incomplete.add(bundle);
      cfg = (cacheDir ? readBundleConfig(cacheDir, bundle) : null) ?? readBundleConfig(artDir, bundle);
    }
    if (!cfg) {
      incomplete.add(bundle);
      missing.add(bundle + '/配置');
      stats.push(`${bundle}: 缓存里没有这个包`);
      continue;
    }
    const textures = new Map();
    let binFile = null;
    for (const [key, [name, type]] of Object.entries(cfg.paths)) {
      const typeName = cfg.types[type];
      if (typeName !== 'cc.ImageAsset' && typeName !== 'cc.BufferAsset') continue;
      if (path.basename(name) !== name || /[\\/:]/.test(name)) throw new Error('不支持的图集文件名：' + name);
      const index = Number(key);
      const url = assetUrl(bundle, cfg, index, typeName);
      if (typeName === 'cc.ImageAsset') { textures.set(name, url); continue; }
      const target = path.join(dir, resourceFile(name, url, 'bin'));
      if (await materialize(url, target, byUrl, fetchMissing, signal) > 0) binFile = target;
      else missing.add(bundle + '/' + name);
    }
    if (!binFile) {
      incomplete.add(bundle);
      if (![...missing].some(key => key.startsWith(bundle + '/'))) missing.add(bundle + '/图集定义');
      stats.push(`${bundle}: 没有 FGUI 二进制`);
      continue;
    }

    const pkg = parsePackage(fs.readFileSync(binFile), bundle);
    if (!pkg.name || path.basename(pkg.name) !== pkg.name || /[\\/:]/.test(pkg.name))
      throw new Error('图集包名无效：' + bundle);
    fs.writeFileSync(path.join(dir, `${pkg.name}.package.json`), `${JSON.stringify({ name: pkg.name, id: pkg.id, version: pkg.version, items: pkg.items.length, sprites: pkg.sprites.size }, null, 1)}\n`);

    // 图集页：FGUI 里写的是 atlas0.png 这种裸名，Cocos 里的名字是 <包名>_atlas0，两边对一下。
    const resolvePage = (rawFile) => {
      const stem = path.basename(rawFile ?? '').replace(/\.[^.]*$/, '');
      const exact = `${pkg.name}_${stem}`;
      if (textures.has(exact)) return exact;
      const candidates = [...textures.keys()].filter((key) => key.endsWith(`_${stem}`));
      return candidates.length === 1 ? candidates[0] : null;
    };

    let withRect = 0;
    let noPage = 0;
    const pageFiles = new Map();
    for (const item of pkg.items) {
      if (item.type !== ITEM_TYPE.IMAGE || !item.name) continue;
      if (ITEM_BUNDLES.includes(bundle) && (!itemNames.has(item.name) || icons[item.name])) continue;
      const sprite = pkg.sprites.get(item.id);
      if (!sprite) continue;
      const texture = resolvePage(sprite.atlas?.rawFile ?? sprite.atlas?.file);
      if (texture && !pageFiles.has(texture)) {
        const url = textures.get(texture);
        const file = resourceFile(texture, url, 'png');
        const present = await materialize(url, path.join(dir, file), byUrl, fetchMissing, signal) > 0;
        pageFiles.set(texture, present ? file : null);
        if (!present) missing.add(bundle + '/' + texture);
      }
      const page = pageFiles.get(texture);
      if (!page) {
        noPage += 1;
        incomplete.add(bundle);
        if (!texture) missing.add(bundle + '/' + (sprite.atlas?.rawFile ?? sprite.atlas?.file ?? '图集页'));
        continue;
      }
      icons[item.name] = { bundle, page, x: sprite.rect.x, y: sprite.rect.y, w: sprite.rect.width, h: sprite.rect.height, rotated: sprite.rotated };
      pages.add(`${bundle}/${page}`);
      withRect += 1;
    }
    stats.push(`${bundle}: 图标 ${withRect} 个，使用 ${[...pageFiles.values()].filter(Boolean).length} 张图集，缺页图标 ${noPage} 个`);
  }

  return withFileLock(indexPath, () => {
    signal?.throwIfAborted();
    // CLI 和网页可能先后完成。发布前重新读取索引，保留缺包中仍有图的条目。
    const previous = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath, 'utf8')).icons : {};
    for (const [name, icon] of Object.entries(previous)) {
      if (!icons[name] && incomplete.has(icon.bundle) && fs.existsSync(path.join(artDir, icon.bundle, icon.page))) {
        icons[name] = icon;
        pages.add(icon.bundle + '/' + icon.page);
      }
    }
    const index = { generatedAt:new Date().toISOString(), icons, pages:[...pages], missing:missing.size, needsConfig };
    const serialized = JSON.stringify(index);
    const temp = path.join(artDir, 'index.' + randomUUID() + '.tmp');
    try {
      fs.writeFileSync(temp, serialized);
      fs.renameSync(temp, indexPath);
    } finally { fs.rmSync(temp, { force: true }); }
    return {
      generatedAt:index.generatedAt, icons:Object.keys(icons).length, pages:pages.size,
      missing:missing.size, needsConfig, stats, missingFiles:[...missing],
      indexPath, indexBytes:Buffer.byteLength(serialized),
    };
  });
}

async function main() {
  const fetchMissing = process.argv.includes('--fetch');
  const result = await syncArt({ fetchMissing });
  const size = (result.indexBytes / 1024).toFixed(0);
  console.log(`索引已写入 ${result.indexPath} (${size} KB, ${result.icons} 个图标)`);
  for (const line of result.stats) console.log(`  ${line}`);
  if (result.missing) {
    console.log(`缺 ${result.missing} 项素材${fetchMissing ? '（已尝试下载）' : '，加 --fetch 从 CDN 补'}:`);
    console.log(`  ${result.missingFiles.join(', ')}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
