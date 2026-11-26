import { createHash } from 'node:crypto';
import { heroIcon } from './art.mjs';
import { uidText } from './hero-equipment.mjs';

const mainline = { module: 1 };
const basicPreset = 1;
const rows = (config, table) => config?.tables?.[table]?.data ?? [];
const positive = value => Number.isSafeInteger(value) && value > 0;
const positionKey = ({ x, y }) => `${x},${y}`;

function presetCatalog(config, ids) {
  const catalog = new Map(ids.map(id => [id, { id, name: id === basicPreset ? '基础阵型' : `阵型 ${id}`, slots: [] }]));
  for (const row of rows(config, 'FormationTypeUnlockCfg')) {
    if (!positive(row.id)) continue;
    const preset = catalog.get(row.id) ?? { id: row.id, slots: [] };
    const cost = row.unlockCost;
    preset.name = row.name || `阵型 ${row.id}`;
    if (typeof cost?.[0] === 'string' && positive(cost[1])) preset.unlockCost = { name: cost[0], count: cost[1] };
    catalog.set(row.id, preset);
  }
  for (const row of rows(config, 'FormationTypePositionCfg')) {
    if (!positive(row.id)) continue;
    const preset = catalog.get(row.id) ?? { id: row.id, name: `阵型 ${row.id}`, slots: [] };
    const [x, y] = Array.isArray(row.position) ? row.position : [];
    preset.slots.push({ index: row.index, x, y });
    catalog.set(row.id, preset);
  }
  for (const preset of catalog.values()) {
    const { slots } = preset;
    if (slots.some(s => !positive(s.index) || !Number.isSafeInteger(s.x) || !Number.isSafeInteger(s.y))
      || new Set(slots.map(s => s.index)).size !== slots.length
      || new Set(slots.map(positionKey)).size !== slots.length) preset.slots = [];
    else slots.sort((a, b) => a.index - b.index);
  }
  return catalog;
}

async function readFormation(client) {
  const { formation } = await client.request('GetFormationRequest', mainline, 'GetFormationResponse');
  if (!formation || !Number.isSafeInteger(formation.presetId) || formation.presetId < 0 || !Array.isArray(formation.heroPositions))
    throw Error('主线阵容未完整返回');
  const { presetId, heroPositions, petUid } = formation;
  if (heroPositions.some(p => typeof p?.heroId !== 'string' || !p.heroId || !Number.isSafeInteger(p.pos?.x) || !Number.isSafeInteger(p.pos?.y))
    || new Set(heroPositions.map(p => p.heroId)).size !== heroPositions.length
    || new Set(heroPositions.map(p => positionKey(p.pos))).size !== heroPositions.length) throw Error('主线英雄或站位未完整返回');
  const pet = uidText(petUid);
  const emptyPet = petUid == null || petUid === 0 || petUid === '0' || (petUid.low === 0 && petUid.high === 0);
  if (!emptyPet && !pet) throw Error('主线阵容的海兽状态未完整返回');
  return { presetId, heroPositions, petUid, pet };
}

function signature({ presetId, heroPositions, pet }) {
  return JSON.stringify([presetId, pet, heroPositions.map(({ heroId, pos }) => [heroId, pos.x, pos.y])
    .sort((a, b) => a[0].localeCompare(b[0]))]);
}

function makeView(formation, unlocked, config, statsById) {
  const catalog = presetCatalog(config, [...unlocked ?? [], formation.presetId].filter(positive));
  const current = catalog.get(formation.presetId);
  const positions = new Map(current?.slots.map(slot => [positionKey(slot), slot.index]));
  const heroes = formation.heroPositions.map(p => ({ ...p, index: positions.get(positionKey(p.pos)) }));
  const lineup = heroes.slice().sort((a, b) => (a.index ?? Infinity) - (b.index ?? Infinity));
  const names = new Map(rows(config, 'HeroCfg').map(h => [h.id, h.name]));
  const presets = [...catalog.values()].sort((a, b) => a.id - b.id);
  const commonBlock = !heroes.length ? '当前阵容为空' : heroes.some(h => !h.index) ? '当前阵型的站位未同步' : '';
  const options = presets.map(({ id, name, slots, unlockCost }) => {
    const available = unlocked?.has(id) || id === formation.presetId;
    return { id, name, unlocked: available, unlockCost,
      reason: available && id !== formation.presetId ? commonBlock || (slots.length < heroes.length ? '站位不足或配置缺失' : '') : '' };
  });
  const previewKey = createHash('sha256').update(JSON.stringify([signature(formation), options.map(o => [o.id, o.unlocked]),
    presets.map(p => p.slots)])).digest('hex');
  return { heroes: lineup, catalog, view: {
    presetId: formation.presetId, presetName: current?.name ?? '未设置阵型', previewKey, options,
    catalogReady: unlocked !== null && rows(config, 'FormationTypeUnlockCfg').length > 0 && rows(config, 'FormationTypePositionCfg').length > 0,
    heroes: lineup.map(p => {
      const stats = statsById?.get(p.heroId);
      return { name: names.get(p.heroId) || p.heroId, icon: heroIcon(p.heroId),
        level: positive(stats?.level) ? stats.level : null,
        star: Number.isSafeInteger(stats?.star) && stats.star >= 0 ? stats.star : null };
    }),
  } };
}

async function readUnlocked(client) {
  const { ids } = await client.request('MyFormationPresetRequest', {}, 'MyFormationPresetResponse');
  if (!Array.isArray(ids) || ids.some(id => !positive(id))) throw Error('未能读取已解锁阵型');
  return new Set([basicPreset, ...ids]);
}

async function displayView(client, formation, unlocked, config) {
  let roster;
  if (formation.heroPositions.length) {
    try { ({ heroes: roster } = await client.request('AllHeroRequest', {}, 'AllHeroResponse', 5000)); }
    catch { /* 等级、星级未回读时仍可显示已确认的阵容。 */ }
  }
  const statsById = new Map((Array.isArray(roster) ? roster : []).filter(h => h?.heroId).map(h => [h.heroId, h]));
  return makeView(formation, unlocked, config, statsById).view;
}

export async function readMainlineFormation(client, config) {
  const formation = await readFormation(client);
  const unlocked = await readUnlocked(client).catch(() => null);
  return displayView(client, formation, unlocked, config);
}

export async function switchMainlineFormation(client, config, { presetId, previewKey, enabled }) {
  const formation = await readFormation(client);
  const unlocked = await readUnlocked(client);
  const { view, heroes, catalog } = makeView(formation, unlocked, config);
  if (!enabled()) throw Error('连接或挑战状态已变化，请重新读取阵容');
  if (previewKey !== view.previewKey) throw Error('阵容或解锁状态已变化，请刷新阵容后重选');
  if (!view.catalogReady) throw Error('阵型配置未同步');
  if (presetId === formation.presetId) return displayView(client, formation, unlocked, config);
  const choice = view.options.find(o => o.id === presetId);
  if (!choice?.unlocked) throw Error('只能切换到已解锁阵型');
  if (choice.reason) throw Error(choice.reason);

  const slots = catalog.get(presetId).slots;
  const byIndex = new Map(slots.map(slot => [slot.index, slot]));
  const used = new Set(heroes.map(h => h.index));
  const spare = slots.filter(slot => !used.has(slot.index));
  const heroPositions = heroes.map(({ heroId, index }) => {
    const { x, y } = byIndex.get(index) ?? spare.shift();
    return { heroId, pos: { x, y } };
  });
  const next = { presetId, heroPositions, ...(formation.petUid == null ? {} : { petUid: formation.petUid }) };
  try {
    await client.request('SaveFormationRequest', { ...mainline, formation: next }, 'SaveFormationResponse', 8000, { beforeSend: enabled });
  } catch (error) {
    if (error.notSent || error.prompt && error.request === 'SaveFormationRequest') throw error;
  }
  if (enabled()) {
    const after = await readFormation(client).catch(() => null);
    if (enabled() && after && signature(after) === signature({ ...next, pet: formation.pet }))
      return displayView(client, after, unlocked, config);
  }
  throw Error('阵型切换结果待确认，请刷新当前阵容');
}
