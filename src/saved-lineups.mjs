import { toNumber } from './client.mjs';
import { uidText } from './hero-equipment.mjs';
import { iconEntry } from './art.mjs';
import { petNotFightingMessage } from './log-errors.mjs';

const rows = (config, name) => config?.tables?.[name]?.data ?? [];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const plain = value => object(value) && Object.getPrototypeOf(value) === Object.prototype;
const qualityNames = { BLUE: '蓝色', PURPLE: '紫色', ORANGE: '橙色', RED: '红色' };

function text(value, title, maximum = 120) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(title + '不能为空');
  if (value.length > maximum) throw new Error(title + '最多 ' + maximum + ' 个字符');
  return value.trim();
}

function fields(value, allowed, title) {
  if (!plain(value)) throw new Error(title + '必须是 JSON 对象');
  const unknown = Object.keys(value).find(key => !allowed.includes(key));
  if (unknown !== undefined) throw new Error(title + '包含未知字段 ' + unknown);
}

function petUid(value) {
  if (value == null || value === '0' || value === 0
    || object(value) && value.low === 0 && value.high === 0) return '0';
  const uid = uidText(value);
  if (!uid) throw new Error('海兽编号无效');
  return uid;
}

export function normalizeFormation(formation, { allowEmpty = false } = {}) {
  // Game replies contain generated protobuf instances. JSON-only checks belong
  // to settings validation, while this reader also accepts those instances.
  if (!object(formation) || !Number.isSafeInteger(formation.presetId) || formation.presetId < 0
    || !Array.isArray(formation.heroPositions)
    || (formation.presetId === 0 && (!allowEmpty || formation.heroPositions.length))) throw new Error('阵容数据无效');
  if (!allowEmpty && !formation.heroPositions.length) throw new Error('阵容至少需要一名英雄');
  if (formation.heroPositions.length > 100) throw new Error('阵容英雄数量不能超过 100');
  const heroes = new Set(), positions = new Set();
  const heroPositions = formation.heroPositions.map(slot => {
    const heroId = text(slot?.heroId, '英雄编号');
    const x = slot?.pos?.x, y = slot?.pos?.y;
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) throw new Error('英雄站位无效');
    if (heroes.has(heroId)) throw new Error('阵容中存在重复英雄');
    const position = x + ',' + y;
    if (positions.has(position)) throw new Error('同一站位不能安排两名英雄');
    heroes.add(heroId);
    positions.add(position);
    return { heroId, pos: { x, y } };
  });
  return { presetId: formation.presetId, heroPositions, petUid: petUid(formation.petUid) };
}

export function formationSignature(formation) {
  const normalized = normalizeFormation(formation, { allowEmpty: true });
  const positions = normalized.heroPositions.map(slot => [slot.heroId, slot.pos.x, slot.pos.y]);
  positions.sort((left, right) => left[0].localeCompare(right[0]));
  return JSON.stringify([normalized.presetId, normalized.petUid, positions]);
}

export function expeditionFormations(presets, ids) {
  if (!Array.isArray(ids) || ids.length > 2 || new Set(ids).size !== ids.length) throw Error('请选择最多两个不同的远征阵容');
  const formations = ids.map(id => {
    const preset = presets?.find(row => row.id === id);
    if (!preset) throw Error('远征阵容预设已变化，请重新选择');
    const formation = normalizeFormation(preset.formation);
    if (formation.heroPositions.length > 5) throw Error('远征单队最多五名英雄');
    return { name:preset.name, formation };
  });
  const members = formations.flatMap(row => row.formation.heroPositions.map(slot => slot.heroId));
  if (new Set(members).size !== members.length) throw Error('主力与后备阵容不能使用同一英雄');
  return formations;
}

export function validateLineupSettings(group = {}) {
  fields(group, ['presets', 'mainlinePresetId', 'mainlinePresetIds', 'trialPresets'], '阵容设置');
  const source = group.presets === undefined ? [] : group.presets;
  if (!Array.isArray(source) || source.length > 100) throw new Error('最多保存 100 套阵容');
  const ids = new Set();
  const presets = source.map(preset => {
    fields(preset, ['id', 'name', 'formation'], '保存的阵容');
    const id = text(preset.id, '阵容编号');
    if (ids.has(id)) throw new Error('阵容编号重复');
    ids.add(id);
    fields(preset.formation, ['presetId', 'heroPositions', 'petUid'], '阵容内容');
    const formation = normalizeFormation(preset.formation);
    for (const slot of preset.formation.heroPositions) {
      fields(slot, ['heroId', 'pos'], '英雄站位');
      fields(slot.pos, ['x', 'y'], '站位坐标');
    }
    return { id, name: text(preset.name, '阵容名称', 60), formation };
  });
  const mainlinePresetId = group.mainlinePresetId === undefined ? '' : group.mainlinePresetId;
  if (typeof mainlinePresetId !== 'string' || mainlinePresetId.length > 120 || mainlinePresetId && !ids.has(mainlinePresetId)) {
    throw new Error('主线选择的阵容已不存在');
  }
  const mainlinePresetIds = group.mainlinePresetIds;
  if (mainlinePresetIds !== undefined && (!Array.isArray(mainlinePresetIds) || mainlinePresetIds.length > 100
    || new Set(mainlinePresetIds).size !== mainlinePresetIds.length || mainlinePresetIds.some(id => !ids.has(id))))
    throw new Error('请选择有效且不重复的主线阵容');
  const bindings = group.trialPresets === undefined ? [] : group.trialPresets;
  if (!Array.isArray(bindings) || bindings.length > 100) throw new Error('最多设置 100 个试炼阵容');
  const raids = new Set();
  const trialPresets = bindings.map(binding => {
    fields(binding, ['raidId', 'presetId', 'presetIds'], '副本阵容绑定');
    const raidId = text(binding.raidId, '副本编号');
    if (!/^[1-9]\d*$/.test(raidId) || !Number.isSafeInteger(Number(raidId))) throw new Error('副本编号无效');
    if (raids.has(raidId)) throw new Error('副本阵容配置重复');
    raids.add(raidId);
    if (Object.hasOwn(binding,'presetIds')) {
      if (Object.hasOwn(binding,'presetId') || !Array.isArray(binding.presetIds) || !binding.presetIds.length
        || binding.presetIds.length > 100 || new Set(binding.presetIds).size !== binding.presetIds.length
        || binding.presetIds.some(id=>!ids.has(id))) throw new Error('请选择有效且不重复的试炼阵容');
      return { raidId, presetIds:[...binding.presetIds] };
    }
    const presetId = text(binding.presetId, '副本阵容编号');
    if (!ids.has(presetId)) throw new Error('副本选择的阵容已不存在');
    return { raidId, presetId };
  });
  return { presets, mainlinePresetId:mainlinePresetIds === undefined ? mainlinePresetId : mainlinePresetIds[0] ?? '',
    ...(mainlinePresetIds === undefined ? {} : {mainlinePresetIds:[...mainlinePresetIds]}), trialPresets };
}

function requireList(value, title) {
  if (!Array.isArray(value)) throw new Error('无法读取' + title);
  return value;
}

function description(template, values = []) {
  return String(template ?? '').replace(/\{(\d+)\}/g, (match, index) => values[index] ?? match);
}

export function getLineupCatalog(config, roster = []) {
  const heads = new Map(rows(config, 'HeadImageCfg').map(head => [head.heroId, head.icon]));
  const views = new Map(rows(config, 'UnitViewCfg').map(view => [view.id, view.resId]));
  const owned = new Map(roster.map(hero => [hero.heroId, hero]));
  const skins = new Map(rows(config, 'HeroSkinCfg')
    .filter(skin => Number.isSafeInteger(skin.skinId) && skin.skinId > 0 && owned.get(skin.heroId)?.skinId === skin.skinId)
    .map(skin => [skin.heroId, skin.headId]));
  const items = new Map(rows(config, 'ItemCfg').map(item => [item.id, item]));
  const heroes = rows(config, 'HeroCfg').map(hero => {
    const member = owned.get(hero.id);
    return { heroId:hero.id, name:member?.showName || hero.name || hero.id,
      career:hero.career ?? '', faction:hero.faction ?? '', quality:hero.quality ?? '',
      // Use the caller's configuration snapshot. heroIcon() uses global config.
      icon:iconEntry(skins.get(hero.id)) ?? (views.has(hero.id) ? iconEntry('hero_head_' + views.get(hero.id)) : null)
        ?? iconEntry(heads.get(hero.id)) ?? iconEntry(items.get(hero.id + '碎片')?.pic),
      ...(member ? { level:member.level ?? 0, star:member.star ?? 0, power:toNumber(member.power ?? 0) } : {}) };
  });
  const positions = rows(config, 'FormationTypePositionCfg');
  const definitions = positions.length ? [{ id: 1, name: '基础阵型' }, ...rows(config, 'FormationTypeUnlockCfg')] : [];
  const formations = definitions.map(definition => ({
    presetId: definition.id, name: definition.name,
    positions: positions.filter(position => position.id === definition.id).sort((a, b) => a.index - b.index)
      .map(position => ({ x: position.position[0], y: position.position[1] })),
    effect: description(definition.activeDesc, definition.activeDescParams),
    unlockEffect: description(definition.unlockDesc, definition.unlockDescParams), icon: iconEntry('formation_type_' + definition.id),
  }));
  return { heroes, formations };
}

export function getLineupPets(config, petList) {
  const breeds = new Map(rows(config, 'PetBreedCfg').map(pet => [pet.petId, pet]));
  const species = new Map(rows(config, 'PetSpeciesCfg').map(pet => [pet.spId, pet]));
  return requireList(petList, '海兽列表').map(pet => {
    const uid = uidText(pet.uid);
    if (!uid) throw new Error('海兽编号无效');
    const breed = breeds.get(pet.petId);
    const definition = species.get(breed?.spId);
    const quality = breed?.quality ?? '';
    const star = pet.star ?? 0, level = pet.level ?? 0;
    if (!Number.isSafeInteger(star) || star < 0 || !Number.isSafeInteger(level) || level < 0) throw new Error('海兽星级或等级无效');
    const speciesName = definition?.name || pet.petId;
    const details = [qualityNames[quality] || quality, star + '星', level + '级'].filter(Boolean).join(' · ');
    return { uid, petId:pet.petId, speciesName, quality, qualityName:qualityNames[quality] || quality,
      star, level, name:speciesName + '（' + details + '）', icon:iconEntry(definition?.icon) };
  });
}

export async function readCurrentFleetLineup(client, config, buildingId, snapshot) {
  const { building } = snapshot ?? await client.request('OnWaterRequest', {}, 'OnWaterResponse');
  if (!Array.isArray(building)) throw Error('舰队阵容读取失败，船坞列表未完整返回');
  const docks = building.filter(row => row?.buildingId === buildingId);
  if (docks.length > 1 || docks.some(row => !Number.isSafeInteger(row.level) || row.level < 0)) {
    throw Error('舰队阵容读取失败，无法核对船坞');
  }
  const dock = docks[0];
  if (!dock?.level) return { formation:null, state:'not-built', reason:'舰队尚未建造' };
  if (dock.fleet != null && !object(dock.fleet)) throw Error('舰队阵容读取失败，舰队数据无效');
  // 已确认建成的船坞可以没有 Fleet 子对象，空席位与整份回包缺失不同。
  const raw = dock.fleet?.formation;
  const formation = raw == null ? null : normalizeFormation(raw, { allowEmpty:true });
  if (!formation?.heroPositions.length) return { formation:null, state:'unassigned', reason:'舰队已建，尚未编队' };
  if (snapshot) return { formation, preview:snapshot.preview };
  const reply = await client.request('AllHeroRequest', {}, 'AllHeroResponse').catch(() => null);
  return { formation, preview:getLineupCatalog(config, Array.isArray(reply?.heroes) ? reply.heroes : []) };
}

const assetCache = new WeakMap();
const assetReads = {
  heroes: ['AllHeroRequest', 'AllHeroResponse', 'heroes', '英雄列表', /Hero/],
  presets: ['MyFormationPresetRequest', 'MyFormationPresetResponse', 'ids', '已解锁阵型', /FormationPreset|UnlockFormation/],
  pets: ['AllPetRequest', 'AllPetResponse', 'pets', '海兽列表', /Pet/],
};
const editorAssetTtl = 30_000;
const petRoomUnavailable = '海兽战备室状态未完整同步，请重新打开编辑或选择不携带海兽';

function lineupAssetCache(client) {
  if (!assetCache.has(client)) {
    const state = { epoch:client.connectionEpoch, entries:new Map() };
    const invalidate = name => {
      if (/ServePet|PetServe|Building/.test(name)) state.entries.delete('petRooms');
      for (const [key, [, , , , subject]] of Object.entries(assetReads)) {
        if (subject.test(name)) state.entries.delete(key);
      }
    };
    client.on?.('message', ({name}) => { if (name?.startsWith('SC')) invalidate(name); });
    client.on?.('request-sent', ({name}) => {
      if (!/^(?:Get|All|My|Read|Query|List)/.test(name)) invalidate(name);
    });
    client.on?.('close', () => state.entries.clear());
    assetCache.set(client, state);
  }
  const state = assetCache.get(client);
  if (state.epoch !== client.connectionEpoch) {
    state.entries.clear();
    state.epoch = client.connectionEpoch;
  }
  return state;
}

export function rememberLineupPetRooms(client, buildings) {
  const {entries} = lineupAssetCache(client);
  entries.delete('petRooms');
  if (!Array.isArray(buildings)) return null;
  const uids = new Map(), rooms = new Set();
  for (const room of buildings) {
    if (!room?.petServe || room.level === 0) continue;
    if (!object(room.petServe) || !Number.isSafeInteger(room.level) || room.level < 0
      || typeof room.buildingId !== 'string' || !room.buildingId || rooms.has(room.buildingId)) return null;
    rooms.add(room.buildingId);
    let uid;
    try { uid = petUid(room.petServe.petUid); } catch { return null; }
    if (uid === '0') continue;
    if (uids.has(uid)) return null;
    uids.set(uid,room.buildingId);
  }
  entries.set('petRooms', { value:uids, expires:Date.now() + editorAssetTtl });
  return uids;
}

async function readLineupPetRooms(client, reuse = false) {
  const entry = reuse && lineupAssetCache(client).entries.get('petRooms');
  if (entry && entry.expires > Date.now()) return entry.value;
  const epoch = client.connectionEpoch;
  const {building} = await client.request('OnWaterRequest', {}, 'OnWaterResponse', 8000);
  if (client.connected === false || client.connectionEpoch !== epoch) return null;
  return rememberLineupPetRooms(client, building);
}

export async function readLineupPetChoices(client, pets, { servingOnly = false } = {}) {
  const assigned = pets.length ? await readLineupPetRooms(client, true).catch(() => null) : new Map();
  return { pets:pets.filter(pet => !servingOnly || assigned?.has(pet.uid)).map(pet => ({
    ...pet, serving:assigned ? assigned.has(pet.uid) : null,
    roomPosition:Number(/^([1-9]\d*)/.exec(assigned?.get(pet.uid) ?? '')?.[1]) || null,
  })), petRoomsKnown:assigned !== null };
}

export function readGameLineupPetChoices(client, pets) {
  return readLineupPetChoices(client, pets, { servingOnly:true });
}

export async function readLineupAsset(client, key, reuse = false) {
  const [request, response, field, title] = assetReads[key];
  const state = reuse ? lineupAssetCache(client) : null;
  const entry = state?.entries.get(key);
  if (entry && entry.expires > Date.now()) return entry.value;
  const epoch = client.connectionEpoch;
  const value = requireList((await client.request(request, {}, response))[field], title);
  if (state && client.connected !== false && client.connectionEpoch === epoch) {
    // 仅留编辑器用到的属性，避免保留整批英雄装备或海兽洗炼数据。
    const summary = key === 'heroes' ? value.map(({heroId,showName,skinId,level,star,power})=>({heroId,showName,skinId,level,star,power}))
      : key === 'pets' ? value.map(({uid,petId,star,level})=>({uid,petId,star,level})) : value;
    state.entries.set(key, { value:summary, expires:Date.now() + editorAssetTtl });
  }
  return value;
}

function lineupCapacity(config, player) {
  if (!rows(config, 'FormationTypePositionCfg').length || !rows(config, 'FormationHeroNumCfg').length)
    throw new Error('缺少阵型站位或人数配置');
  const capacity = rows(config, 'FormationHeroNumCfg').reduce((maximum, row) =>
    player?.mainlineStage > row.mainlineStage ? Math.max(maximum, row.heroNum) : maximum, 0);
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw new Error('无法确认当前可上阵人数');
  return capacity;
}

export async function readLineupEditor(client, config, player, { includeRecommendations = false, fleetFormation, initialFormation, reuseAssets = false } = {}) {
  // PromptResponse has no request ID. Keep these reads sequential.
  const rawFormation = fleetFormation ?? initialFormation ?? (await client.request('GetFormationRequest', { module: 1 }, 'GetFormationResponse')).formation;
  const formation = normalizeFormation(rawFormation, { allowEmpty: true });
  const roster = await readLineupAsset(client, 'heroes', reuseAssets);
  const unlocked = new Set(await readLineupAsset(client, 'presets', reuseAssets));
  const petList = fleetFormation ? [] : await readLineupAsset(client, 'pets', reuseAssets);
  unlocked.add(1);
  const catalog = getLineupCatalog(config, roster);
  const heroConfig = new Map(catalog.heroes.map(hero => [hero.heroId, hero]));
  const heroes = roster.map(hero => {
    const definition = heroConfig.get(hero.heroId);
    if (!definition) throw new Error('缺少英雄配置 ' + hero.heroId);
    return definition;
  });
  const formations = catalog.formations.map(definition => ({ ...definition, unlocked: unlocked.has(definition.presetId) }));
  const pets = getLineupPets(config, petList);
  const capacity = lineupCapacity(config, player);
  const editor = { formation, heroes, formations, pets, capacity };
  if (includeRecommendations) editor.recommendations = lineupRecommendations(config, editor, catalog.heroes);
  return editor;
}

// 当前阵容是本次新回读的。已有英雄和已使用的阵型可直接核对，海兽当前在岗状态须另外读取。
export async function validateGameLineupChange(client, config, player, current, target) {
  const capacity = lineupCapacity(config, player);
  const currentHeroes = new Set(current.heroPositions.map(slot => slot.heroId));
  const heroes = target.heroPositions.some(slot => !currentHeroes.has(slot.heroId))
    ? await readLineupAsset(client, 'heroes') : current.heroPositions;
  const unlocked = target.presetId === 1 || target.presetId === current.presetId
    ? true : (await readLineupAsset(client, 'presets')).includes(target.presetId);
  const { formations } = getLineupCatalog(config);
  const formation = formations.find(row => row.presetId === target.presetId);
  const checked = validateEditorFormation(target, {
    capacity, heroes, formations:formation ? [{ ...formation, unlocked }] : [], pets:[{ uid:target.petUid }],
  });
  if (checked.petUid !== '0') {
    // 游戏允许带出战备室当前在岗的海兽。阵容原来就携带它，也可能已离岗。
    const assigned = await readLineupPetRooms(client).catch(() => null);
    if (!assigned) throw new Error(petRoomUnavailable);
    if (!assigned.has(checked.petUid)) throw new Error(petNotFightingMessage);
  }
  return checked;
}

const positionKey = ({ x, y }) => `${x},${y}`;
const guideCategory = label => /世界\s*boss/i.test(label) ? '世界Boss'
  : /pvp|巅峰赛|城战|克制/i.test(label) ? '对战' : /二队/.test(label) ? '二队' : '通用';

export function lineupRecommendations(config, editor, heroes = getLineupCatalog(config).heroes) {
  const source = config?.tables?.HeroStrategyFormationCfg?.data;
  if (!Array.isArray(source)) return { entries: [], reason: '游戏内攻略阵容配置尚未同步' };
  const known = new Map(heroes.map(hero => [hero.heroId, hero]));
  const owned = new Map(editor.heroes.map(hero => [hero.heroId, hero]));
  const formations = new Map(editor.formations.map(formation => [formation.presetId, formation]));
  const base = formations.get(1), byFormation = new Map();
  for (const row of source) {
    const formation = formations.get(row?.formId), label = String(row?.formInfo ?? '').trim();
    if (!formation || !label || !Array.isArray(row.heros) || !row.heros.length || !Array.isArray(row.heroStance) ||
        row.heros.length !== row.heroStance.length) continue;
    const allowed = new Set(formation.positions.map(positionKey));
    const heroPositions = row.heros.map((hero, index) => {
      const match = /^(-?\d+)\s*,\s*(-?\d+)$/.exec(String(row.heroStance[index]?.[0] ?? '').trim());
      return match && Array.isArray(hero) ? { heroId: hero[0], pos: { x: Number(match[1]), y: Number(match[2]) } } : null;
    });
    if (heroPositions.some(slot => !slot || !known.has(slot.heroId) || !allowed.has(positionKey(slot.pos))) ||
      new Set(heroPositions.map(slot => slot.heroId)).size !== heroPositions.length ||
      new Set(heroPositions.map(slot => positionKey(slot.pos))).size !== heroPositions.length) continue;
    const preset = { presetId: formation.presetId, petUid: '0', heroPositions };
    const key = formationSignature(preset);
    const category = guideCategory(label);
    const petAdvice = typeof row.pet === 'string' ? row.pet.trim() : '';
    const existing = byFormation.get(key);
    if (existing) {
      if (!existing.categories.includes(category)) existing.categories.push(category);
      if (!existing.labels.includes(label)) existing.labels.push(label);
      if (petAdvice && !existing.petAdvice.includes(petAdvice)) existing.petAdvice.push(petAdvice);
      continue;
    }
    const members = heroPositions.map(({ heroId }, index) => {
      const hero = owned.get(heroId) ?? known.get(heroId);
      return { heroId, name: hero.name, quality: hero.quality, icon: hero.icon, role: row.heroPos?.[index]?.[0] ?? '', owned: owned.has(heroId) };
    });
    const missing = members.filter(member => !member.owned).map(member => member.name);
    const capacityBlocked = heroPositions.length > editor.capacity;
    let draft = preset, fallback = '';
    if (!formation.unlocked) {
      draft = null;
      if (base?.unlocked && base.positions.length >= heroPositions.length) {
        const careers = ['坦克', '战士', '法师', '射手'];
        const priority = id => {
          const index = careers.indexOf(known.get(id).career);
          return index === -1 ? careers.length : index;
        };
        const ordered = [...heroPositions].sort((a, b) => priority(a.heroId) - priority(b.heroId));
        const positions = [...base.positions].sort((a, b) => b.x - a.x);
        draft = { ...preset, presetId: 1, heroPositions: ordered.map((item, index) => ({ heroId: item.heroId, pos: positions[index] })) };
        fallback = formation.name + '未解锁，填入时使用基础阵型';
      }
    }
    const reason = capacityBlocked ? `需要 ${heroPositions.length} 个上阵位，当前上限 ${editor.capacity}`
      : !draft ? formation.name + '未解锁' : '';
    const power = members.reduce((sum, member) => sum + (owned.get(member.heroId)?.power ?? 0), 0);
    byFormation.set(key, { labels: [label], categories: [category], formationName: formation.name, members, missing, reason,
      fallback, power, petAdvice: petAdvice ? [petAdvice] : [], preview: preset,
      draft: missing.length || reason ? null : draft });
  }
  const entries = [...byFormation.values()].sort((a, b) => Number(Boolean(b.draft)) - Number(Boolean(a.draft))
    || a.missing.length - b.missing.length || b.power - a.power);
  return { entries, reason: entries.length ? '' : '当前攻略表暂无可读取的阵容' };
}

export function validateEditorFormation(formation, editor) {
  const normalized = normalizeFormation(formation);
  const definition = editor.formations.find(entry => entry.presetId === normalized.presetId);
  if (!definition) throw new Error('找不到所选阵型');
  if (!definition.unlocked) throw new Error('所选阵型尚未解锁');
  if (normalized.heroPositions.length > editor.capacity) throw new Error('上阵英雄超过当前人数上限');
  const roster = new Set(editor.heroes.map(hero => hero.heroId));
  const positions = new Set(definition.positions.map(position => position.x + ',' + position.y));
  for (const slot of normalized.heroPositions) {
    if (!roster.has(slot.heroId)) throw new Error('尚未拥有英雄 ' + slot.heroId);
    if (!positions.has(slot.pos.x + ',' + slot.pos.y)) throw new Error('英雄站位不属于所选阵型');
  }
  if (normalized.petUid !== '0' && !editor.pets.some(pet => pet.uid === normalized.petUid)) {
    throw new Error('所选海兽已不存在');
  }
  return normalized;
}
