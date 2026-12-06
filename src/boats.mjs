import { displayMaterial } from './config.mjs';
import { normalize } from './worlds.mjs';
import { readRoundSnapshot } from './automation-round-snapshots.mjs';
import { makeTypeResolver } from './world.mjs';
import { gatherEnabled } from './automation-policy.mjs';

const boats = [
  { name: '潜水船坞', type: '潜水船', level: 'divingLevel', table: 'DiveLevelCfg', command: 'Diving',
    enhance: 'diveEnhance', collect: 'autoDive', param: 'DiveParamCfg', unlock: '自动潜水', materials: ['海藻', '金属', '玻璃'] },
  { name: '拾荒船', type: '探险船', level: 'salvageLevel', table: 'SalvageLevelCfg', command: 'Salvage',
    enhance: 'salvageEnhance', collect: 'autoSalvage', param: 'SalvageParamCfg', unlock: '自动拾荒', materials: ['塑料', '木材', '碎布'] },
];
const floaters = { 塑料: '塑料垃圾1', 木材: '木材垃圾1', 碎布: '布垃圾1' };
export const diveChestKey = '保险箱钥匙';

function boatTypeResolver(config) {
  const types = new Map((config.tables?.BuildingUnlockCfg?.data ?? []).map(row => [row.buildingId, row.buildingType]));
  const resolve = makeTypeResolver(config);
  return row => types.get(row?.buildingId) ?? row?.type ?? (typeof row?.buildingId === 'string' ? resolve(row.buildingId) : null);
}

const validLevel = info => Number.isSafeInteger(info?.level) && info.level > 0;

function collectGate(config, boat, level) {
  const threshold = config.tables[boat.param]?.data.find(row => row.paramName === boat.unlock)?.paramValue;
  if (!(threshold > 0)) return '缺少' + boat.unlock + '的解锁配置';
  if (!(level >= threshold)) return boat.unlock + '需要玩法等级 ' + threshold;
  return '';
}

export function planDiveChest(config, { buildings, level, keys }, settings) {
  if (!settings?.gather.keyOpen || !gatherEnabled(settings)) return {};
  if (![0,1].includes(settings.gather.keyOpenPerRound ?? 1)) return { reason: '开箱上限未确认' };
  if (!Array.isArray(buildings)) return { reason: '潜水船坞状态未同步' };
  const resolve = boatTypeResolver(config);
  if (!buildings.some(row => row?.level > 0 && resolve(row) === '潜水船')) {
    return { reason: '尚未建成潜水船坞' };
  }
  if (!Number.isSafeInteger(level) || level < 1) return { reason: '潜水等级未同步' };
  const locked = collectGate(config, boats[0], level);
  if (locked) return { reason: locked };
  if (!Number.isSafeInteger(keys) || keys < 0) return { reason: '保险箱钥匙库存未同步' };
  if (keys === 0) return { reason: '没有保险箱钥匙（0 把）' };
  return { action: { kind: 'diveKey', scope: 'base', setting: 'gather.keyOpen', request: 'AntiqueRecruitRequest', response: 'AntiqueRecruitResponse',
    body: { type: 2, way: 2 }, costs: [{ id: diveChestKey, num: 1 }], label: `保险箱开箱一次（已有钥匙 ${keys} 把）` } };
}

async function readRawMaterialCapacity(client) {
  // GameEffectId.RAW_MATERIAL_UPPER_BOUND 包含仓库以外的容量加成。
  const state = normalize(await client.request('GameEffectRequest', {}, 'GameEffectResponse'));
  const limits = state?.effects?.filter(effect => effect.id === 16) ?? [];
  const capacity = limits[0]?.value;
  return limits.length === 1 && Number.isSafeInteger(capacity) && capacity > 0 ? capacity : null;
}

async function enhance(client, boat, info, cfg, next, buildingCount, enabled, options = {}) {
  if (options.settings && info.level >= options.settings.gather.targetLevel) return { reason: '已达到设置的目标等级 ' + options.settings.gather.targetLevel };
  if (!next) return { reason: '已满级' };
  const promote = (info.enhance ?? 0) >= cfg.enhance;
  if (promote) {
    if (next.condition[0] !== boat.type || buildingCount < next.condition[1]) return { reason: '升至下一级需要建成 ' + next.condition[1] + ' 座' + boat.name };
  } else {
    const [currency, cost] = cfg.cost;
    if (currency !== 'GOLD' || !(cost > 0)) return { reason: '强化消耗不明' };
    const res = normalize(await client.request('AllResourceRequest', {}, 'AllResourceResponse'));
    if (!res.list?.some(item => item.res === 3 && item.amount >= cost)) return { reason: '金币不足，需要 ' + cost };
  }
  if (!enabled(boat.enhance)) return;
  const action = { kind: boat.enhance, scope: 'base', setting: boat.enhance === 'diveEnhance' ? 'gather.upgradeDiving' : 'gather.upgradeSalvage',
    request: boat.command + 'LevelUpRequest', verify: { level: info.level, progress: info.enhance ?? 0 },
    costs: promote ? [] : [{ id: 'GOLD', num: cfg.cost[1] }], label: boat.name + '养成' };
  if (options.dryRun) return { action: { ...action, label: boat.name + (promote ? '升级至 ' + next.level + ' 级' : '强化一次') } };
  const ticket = await options.beforeAction?.(action);
  let reply;
  try {
    reply = await client.request(action.request, {}, 'SC' + boat.command + 'LevelUpdate', 15000,
      { beforeSend: () => enabled(boat.enhance) && (ticket?.beforeSend?.() ?? true) });
  } catch (error) {
    if (!ticket?.spendKey) throw error;
    return options.afterAction(action, ticket, { ok: false, error: error.message }, error);
  }
  const after = reply?.levelInfo;
  const ok = after?.level > info.level || (after?.level === info.level && after.enhance > (info.enhance ?? 0));
  const entry = { ok, body: reply };
  if (ok) Object.assign(info, { level: after.level, enhance: after.enhance ?? 0 });
  await options.afterAction?.(action, ticket, entry);
  if (ticket?.spendKey && (!entry.ok || !ok)) return entry;
  if (!entry.ok) throw new Error('未确认强化进度增加');
  return '已' + (promote ? '升级' : '强化') + '，等级 ' + after.level + '，强化 ' + (after.enhance ?? 0);
}

async function gather(client, config, boat, cfg, capacity, enabled, { dryRun = false } = {}) {
  if (capacity === null) return { reason: '游戏原料仓储上限未同步' };
  const bag = normalize(await readRoundSnapshot(client, 'AllItemRequest'));
  if (!Array.isArray(bag?.items)) return { reason: '原料库存未同步' };
  const stock = new Map();
  for (const row of bag.items) {
    if (!boat.materials.includes(row?.itemId)) continue;
    if (stock.has(row.itemId) || !Number.isSafeInteger(row.num) || row.num < 0) return { reason: '原料库存未同步' };
    stock.set(row.itemId, row.num);
  }
  const salvage = boat.collect === 'autoSalvage';
  let budget = salvage ? cfg.warehouse : cfg.reduceTime;
  if (!Number.isSafeInteger(budget) || budget <= 0) return { reason: '采集单次容量未同步' };
  const targets = [];
  for (const id of [...boat.materials].sort((a, b) => (stock.get(a) ?? 0) - (stock.get(b) ?? 0))) {
    const num = Math.min(budget, capacity - (stock.get(id) ?? 0));
    if (num > 0) { targets.push({ id, num }); budget -= num; }
  }
  if (!targets.length) return { reason: `对应原料已满（每种上限 ${capacity}）` };
  const allowed = () => client.connected !== false && enabled(boat.collect);
  if (!allowed()) return;
  if (dryRun) {
    const items = targets.map(({ id, num }) => displayMaterial(config, id) + ' ×' + num).join('、');
    return { action: { kind: boat.collect, label: `${boat.name}采集 ${items}（每种仓储上限 ${capacity}）`, costs: [] } };
  }
  let reward;
  if (salvage) {
    await client.sendWatch('BeginSalvageRequest', {}, { beforeSend: allowed });
    const pickedFloaters = allowed() ? targets.map(({ id, num }) => ({ floaterId: floaters[id], num })) : [];
    const reply = await client.request('EndSalvageRequest', { pickedFloaters }, 'EndSalvageResponse', 15000,
      { beforeSend: pickedFloaters.length ? allowed : undefined });
    reward = reply.rewards;
  } else {
    const asset = targets.map(row => ({ type: 0, ...row }));
    reward = (await client.request('DivingRequest', { reward: { asset } }, 'DivingResponse', 15000, { beforeSend: allowed })).reward;
  }
  const items = normalize(reward)?.asset ?? [];
  return items.length ? '收获 ' + items.map(r => displayMaterial(config, r.id) + ' ×' + r.num).join('、')
    : { reason: '本次结算没有获得材料' };
}

export async function serviceBoats(client, config, enabled, report, options = {}) {
  const selected = boats.filter(boat => enabled(boat.enhance) || enabled(boat.collect));
  if (!selected.length) return;
  const read = () => client.request('OnWaterRequest', {}, 'OnWaterResponse');
  let water = await readRoundSnapshot(client, 'OnWaterRequest');
  const resolve = boatTypeResolver(config);
  const boatCount = (state, boat) => Array.isArray(state?.building)
    ? state.building.filter(row => row?.level > 0 && resolve(row) === boat.type).length : 0;
  if (selected.some(boat => (enabled(boat.enhance) || enabled(boat.collect))
    && (!Array.isArray(water?.building) || !validLevel(water?.[boat.level]) || !boatCount(water, boat)))) {
    const refreshed = await read().catch(error => {
      if (client.connected === false) throw error;
      return null;
    });
    if (refreshed) water = refreshed;
  }
  let capacity;
  for (const boat of selected) {
    const info = water?.[boat.level] && { ...water[boat.level] };
    const levels = config.tables[boat.table]?.data ?? [];
    const count = boatCount(water, boat);
    for (const key of [boat.enhance, boat.collect]) {
      if (!enabled(key)) continue;
      const label = boat.name + (key === boat.enhance ? '养成' : '采集');
      try {
        const cfg = levels.find(r => r.level === info?.level);
        let result;
        if (!Array.isArray(water?.building)) result = { reason: '建筑列表未同步，等待下轮重新读取' };
        else if (!count && validLevel(info) && !collectGate(config, boat, info.level)) result = { reason: boat.name + '玩法已开放，已建成的建筑未同步' };
        else if (!count) result = { reason: '未检测到已建成的' + boat.name };
        else if (!validLevel(info)) result = { reason: boat.name + '玩法等级未同步' };
        else if (!cfg) result = { reason: `${boat.name}玩法等级 ${info.level} 缺少 ${boat.table} 配置` };
        else if (key === boat.enhance) result = await enhance(client, boat, info, cfg, levels.find(r => r.level === info.level + 1), count, enabled, options);
        else {
          const locked = collectGate(config, boat, cfg.level);
          if (locked) result = { reason: locked };
          else {
            if (capacity === undefined) capacity = await readRawMaterialCapacity(client).catch(() => null);
            result = await gather(client, config, boat, cfg, capacity, enabled, options);
          }
        }
        if (typeof result?.ok === 'boolean') report({ key, label, ...result });
        else if (result?.reason) report({ key, label, skipped: true, reason: result.reason });
        else if (result?.action) report({ key, label, planned: true, action: result.action });
        else if (result) report({ key, label: label + ' · ' + result, ok: true });
      } catch (error) { report({ key, label, ok: false, ...(error.code === 'AUTOMATION_SKIP' || error.notSent ? { skipped: true, reason: error.message } : {}), error: error.message }); }
    }
  }
}
