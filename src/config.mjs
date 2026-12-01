import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { activeResources } from './resource-store.mjs';
import { wechatResourceUsers } from './wechat-resource-paths.mjs';

// 客户端的配置表不在游戏包里，而是运行时从 CDN 拉取的独立 bundle `config_cn`，
// 整包被 Cocos 打成单个 JSON。微信小游戏会把它缓存在本地，这里直接读缓存。
// 缓存失效时先进入游戏，再用 `npm run sync-config` 同步。
export const APPID = 'wx2ea52a972ea18e5e';
export const CONFIG_PACK_PATH = path.resolve(import.meta.dirname, '../work/cdn/config_cn_pack.json');

// 资源是服务端数字枚举，数字到字符串 id 的映射只存在于客户端的生成代码里。
export const RESOURCE = { 1: 'EXP', 3: 'GOLD', 4: 'RUBY', 5: 'ARENA_POINT', 6: 'LEAGUE_POINT', 7: 'SNOWBALL_STAMINA', 8: 'DUAL_COMBINE_STAMINA' };
const resourceFallbackNames = { SNOWBALL_STAMINA:'雪球体力', DUAL_COMBINE_STAMINA:'家园体力' };

function cachedPackCandidates() {
  const root = path.join(os.homedir(), 'AppData', 'Roaming', 'Tencent', 'xwechat', 'radium', 'users');
  const { users } = wechatResourceUsers(root);
  const found = [];
  for (const user of users) {
    const dir = path.join(user, 'applet', 'local', APPID, 'usr', 'gamecaches', 'config_cn');
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (file.endsWith('.json')) found.push(path.join(dir, file));
    }
  }
  return found;
}

const specifiedConfig = () => process.env.CW_CONFIG_PACK && fs.existsSync(process.env.CW_CONFIG_PACK) ? process.env.CW_CONFIG_PACK : null;

// 大小只用于排除小型描述文件，包的新旧以资源修改时间为准。
export function findLocalConfigPack() {
  const specified = specifiedConfig();
  if (specified) return specified;
  const candidates = cachedPackCandidates().filter((file) => fs.statSync(file).size > 1_000_000);
  if (fs.existsSync(CONFIG_PACK_PATH)) candidates.unshift(CONFIG_PACK_PATH);
  return candidates.map(file => ({ file, modified: fs.statSync(file).mtimeMs }))
    .sort((a, b) => b.modified - a.modified)[0]?.file ?? null;
}

export function findConfigPack() {
  return specifiedConfig() ?? activeResources()?.configFile ?? findLocalConfigPack();
}

// 打包格式是嵌套数组，每张表都是 [索引, "表名", {data: [...]}]。递归把带名字的对象捞出来。
export function extractTables(pack) {
  const tables = {};
  const walk = (node) => {
    if (!Array.isArray(node)) return;
    if (
      node.length >= 3 &&
      typeof node[0] === 'number' &&
      typeof node[1] === 'string' &&
      node[2] !== null &&
      typeof node[2] === 'object' &&
      !Array.isArray(node[2])
    ) {
      tables[node[1]] = node[2];
    }
    for (const child of node) walk(child);
  };
  walk(pack);
  return tables;
}

export function loadTables(file = findConfigPack()) {
  if (!file) throw new Error('找不到配置表缓存，请先进入游戏，再运行 npm run sync-config');
  return extractTables(JSON.parse(fs.readFileSync(file, 'utf8')));
}

const rows = (tables, name) => (Array.isArray(tables[name]?.data) ? tables[name].data : []);

export function displayMaterial(config, id) {
  if (id === '商会币') return id;
  return config?.materialName?.(id) || '未知材料';
}

export function guildAidMaterialOptions(config) {
  const tables = config?.tables ?? {};
  const farmland = rows(tables, 'FarmlandPlantCfg');
  const crops = new Set(farmland.map(row => row.id));
  const seeds = new Set(farmland.map(row => row.material?.[0]));
  const facilities = new Map(rows(tables, 'BuildingCfg').map(row => [row.buildingType, row.name]));
  const products = new Map(rows(tables, 'BuildingProduceCfg').map(row => [row.itemId, row.buildType]));
  const groups = new Map(), seen = new Set();
  for (const row of rows(tables, 'GuildHelpCfg')) {
    if (typeof row.id !== 'string' || !row.id || seen.has(row.id)) continue;
    const facility = products.get(row.id);
    const group = crops.has(row.id) ? '农田作物' : seeds.has(row.id) ? '种子' : facilities.get(facility) || facility || '生产物料';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push({value:row.id, label:config?.materialName?.(row.id) || row.id, group, season:row.season ?? 0});
    seen.add(row.id);
  }
  return [...groups.values()].flat();
}

export function expeditionBuffName(buff) {
  return buff.buffName?.replaceAll('{0}', buff.buffNameParam ?? '') || '增益 ' + buff.buffId;
}

export function expeditionRaidName(raid) {
  const template = typeof raid?.dungeonName === 'string' ? raid.dungeonName.trim() : '';
  const param = String(raid?.dungeonParam ?? '').trim();
  const name = param ? template.replaceAll('{0}', () => param) : template;
  return /\{\d+\}/.test(name) ? '' : name;
}

export function loadConfig({ file, resources } = {}) {
  if (file === undefined && resources === undefined) {
    file = specifiedConfig();
    if (!file) resources = activeResources();
  }
  file = file ?? resources?.configFile ?? findLocalConfigPack();
  const tables = loadTables(file);
  const resourceCfg = new Map(rows(tables, 'ResourceCfg').map((row) => [row.id, row]));
  const itemCfg = new Map(rows(tables, 'ItemCfg').map(row => [row.id, row]));

  const access = new Map(rows(tables, 'ItemAccessCfg').map(row => [row.id, row.name]));
  const sources = new Map(rows(tables, 'ItemJumpCfg').map(row => [row.id,
    [...new Set((row.accessList ?? []).map(key => access.get(key)).filter(Boolean))]]));
  return {
    resources: resources ?? null,
    materialSources(id) { return sources.get(RESOURCE[id] ?? id) ?? []; },
    tables,
    names: Object.keys(tables).sort(),
    materialName(id) {
      const key = RESOURCE[id] ?? id;
      return resourceCfg.get(key)?.show_name || itemCfg.get(key)?.show_name
        || (Object.hasOwn(resourceFallbackNames, key) ? resourceFallbackNames[key] : '未知材料');
    },
    // 数字枚举先转字符串 id，再从 ResourceCfg 取展示名。
    resourceName(res) {
      const id = typeof res === 'number' ? RESOURCE[res] ?? String(res) : res;
      return resourceCfg.get(id)?.show_name ?? (Object.hasOwn(resourceFallbackNames, id) ? resourceFallbackNames[id] : `资源 #${res}`);
    },
    resourceId(res) {
      return typeof res === 'number' ? RESOURCE[res] ?? String(res) : res;
    },
    // 挂机等级上限由主线进度决定：取 stage <= mainlineStage-1 的最高等级。
    afkMaxLevel(mainlineStage) {
      let best = 0;
      for (const row of rows(tables, 'OfflineCfg')) {
        if (row.stage <= mainlineStage - 1 && row.level > best) best = row.level;
      }
      return best;
    },
    // 下一个有奖励的挂机等级；reward 为空的等级不产出，客户端会跳过。
    nextAfkRewardLevel(rewardedLevel) {
      for (const row of rows(tables, 'OfflineLvRewardCfg')) {
        if (row.level > rewardedLevel && row.reward.length > 0) return row.level;
      }
      return null;
    },
  };
}

let cached = null;
function readConfig(specified, resources) {
  if (cached && (specified ? cached.source === 'specified' && cached.file === specified
    : resources ? cached.resources?.generation === resources.generation
      : !cached.resources && cached.source !== 'specified')) return cached.config;
  const file = specified ?? resources?.configFile ?? findLocalConfigPack();
  const config = loadConfig({ file, resources });
  const source = specified ? 'specified' : resources ? 'managed' : file === CONFIG_PACK_PATH ? 'local' : 'wechat';
  cached = { file, resources, source, config, modifiedAt: fs.statSync(file).mtime.toISOString() };
  return config;
}

export function getConfig() {
  const specified = specifiedConfig();
  return readConfig(specified, specified ? null : activeResources());
}

export function resourceVersionView() {
  const managed = activeResources();
  const specified = specifiedConfig();
  try { readConfig(specified, specified ? null : managed); } catch {
    return { source: 'unavailable', modifiedAt: null, managed: resourceVersion(managed), backgroundEnabled: false };
  }
  return { source: cached.source, modifiedAt: cached.modifiedAt, managed: resourceVersion(managed), backgroundEnabled: false };
}

function resourceVersion(resources) {
  if (!resources) return null;
  const { appVersion, version, configVersion, mapVersion, scenarios, activatedAt } = resources;
  return { appVersion, version, configVersion, mapVersion, scenarios, activatedAt };
}
