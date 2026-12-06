import path from 'node:path';
import { clock, digest, moduleOpen, natural, positive, table } from './activity-actions.mjs';
import { automationWireId, exactAutomationId } from './automation-policy.mjs';
import { dataDirectory } from './automation-settings.mjs';
import { iconEntry, materialIcon } from './art.mjs';
import { toNumber } from './client.mjs';
import { displayMaterial } from './config.mjs';
import { uidText } from './hero-equipment.mjs';
import { writeLedgerJson, readLedgerJson, scopedBusinessFile, withLedgerLock } from './business-ledger-store.mjs';

const stones = ['装备洗炼石', '红装备洗炼石', '锁定石'];
const petStones = ['宠物洗炼石', '红宠物洗炼石', '锁定石'];
const grades = ['', 'C', 'B', 'A', 'S'];
export const gearRole = player => {
  const world = exactAutomationId(player?.worldId), role = exactAutomationId(player?.playerId);
  if (!world || !role) throw Error('角色或区服未同步，请重新连接');
  return world + ':' + role;
};

function catalogue(config, protocol, kind = 'equipment', withLibraries = true) {
  const attrs = new Map(table(config, 'AdditionAttrOverviewCfg').map(row => [row.id, row]));
  const symbols = new Map(table(config, 'AdditionAttrOverviewCfg').map(row => [protocol?.EnhanceAttr?.[row.enhanceAttr], row]));
  const libraries = new Map();
  for (const { libId, baseAttr } of withLibraries ? table(config, kind === 'pet' ? 'PetRandomAttrLibCfg' : 'EquipRandomAttrLibCfg') : []) {
    const attr = attrs.get(baseAttr?.[0]);
    if (!attr) continue;
    if (!libraries.has(libId)) libraries.set(libId, new Map());
    libraries.get(libId).set(attr.id, { id: attr.id, name: attr.type === '百分比' ? attr.name + '（%）' : attr.name });
  }
  const factionNames = kind === 'pet' ? new Map(table(config, 'HeroFactionCfg').map(row => [row.faction, row.showName])) : null;
  return { attrs, symbols, libraries, factionNames };
}

function showAttr(definition, value, digits = 2) {
  if (!Number.isFinite(value)) return '—';
  if (definition?.type === '百分比') return (value * 100).toFixed(2) + '%';
  return String(Number(value.toFixed(digits)));
}

function randomAttrs(values, symbols) {
  return Array.isArray(values) ? values.map(({ attr, value, rating }) => {
    const definition = symbols.get(attr);
    return { id: definition?.id ?? '', name: definition?.name ?? '属性 ' + attr, code: attr, value,
      rating: grades[rating] ? rating : 0, grade: grades[rating] ?? '', text: showAttr(definition, value) };
  }) : [];
}

export function gearAffixFormatter(config, protocol) {
  const { symbols } = catalogue(config, protocol, 'equipment', false);
  return values => randomAttrs(Array.isArray(values) ? values.filter(Boolean) : [], symbols)
    .map(({ name, text, grade }) => ({ name, text, grade }));
}

function baseAttrs(growth, level, attrs, kind) {
  const increments = new Map(growth?.growAttrs ?? []);
  return (growth?.baseAttrs ?? []).map(([id, base]) => {
    const definition = attrs.get(id);
    const value = base + (increments.get(id) ?? 0) * level;
    return { id, name: definition?.name ?? id, text: showAttr(definition,
      kind === 'badge' && definition?.type !== '百分比' ? Math.floor(value) : value, 1) };
  });
}

function rerollQuotes(config, quality, star, kind) {
  if (![4, 5].includes(quality) || !natural(star)) return [];
  const pet = kind === 'pet', materialIds = pet ? petStones : stones;
  return table(config, pet ? 'PetRerollCfg' : 'EquipRerollCfg').filter(row => row.quality === quality && row.star === star
    && natural(row.lockCount) && (quality === 5 || row.lockCount === 0)).flatMap(row => {
    const costs = [row.cost, row.lockCost].filter(part => Array.isArray(part) && part.length);
    if (!costs.length || costs.some(([id, num]) => !materialIds.includes(id) || !positive(num))
      || new Set(costs.map(([id]) => id)).size !== costs.length
      || row.lockCount > 0 && !costs.some(([id, num]) => id === '锁定石' && (pet || num === row.lockCount))) return [];
    const materials = costs.map(([id, num]) => ({ id, name: displayMaterial(config, id), num }));
    return [{ locks: row.lockCount, key: digest(costs), materials }];
  });
}

const tokenPart = rows => rows.map(({ code, value, rating, heroProf, heroCamp }) =>
  heroProf === undefined && heroCamp === undefined ? [code, value, rating] : [code, value, rating, heroProf, heroCamp]);

function gearRow(raw, kind, config, catalog, role, protocol, listOnly = false) {
  const badge = kind === 'badge', id = badge ? raw.badgeId : raw.equipId, uid = uidText(raw.uid);
  if (!uid || typeof id !== 'string') throw Error('物品编号未同步，请刷新仓库');
  const definition = table(config, badge ? 'HeroBadgeCfg' : 'EquipCfg').find(row => row.id === id);
  const growth = table(config, badge ? 'HeroBadgeAttrCfg' : 'EquipAttrCfg').find(row => row.id === id && Number(row.star) === raw.star);
  const level = natural(raw.level) ? raw.level : null, star = natural(raw.star) ? raw.star : null;
  const attrs = randomAttrs(badge ? raw.attr && [raw.attr] : raw.attr, catalog.symbols);
  const fixedAttrs = level === null ? [] : baseAttrs(growth,level,catalog.attrs,kind);
  const summary = { kind, uid, id, name:definition?.name ?? id, type:definition?.type ?? (badge ? '徽章' : ''),
    career:definition?.career ?? '', quality:definition?.qualityIndex ?? null, qualityCode:definition?.quality ?? '', qualityName:definition?.qualityName ??
      ({ GREEN:'绿', BLUE:'蓝', PURPLE:'紫', ORANGE:'橙', RED:'红' })[definition?.quality] ?? '',
    level, star, rank:Math.max(0,...attrs.map(row=>row.rating)), icon:iconEntry(definition?.icon) };
  if (listOnly) return { ...summary, attributeNames:[...new Set([...fixedAttrs,...attrs].map(row=>row.name))],
    hasPending:!badge && Array.isArray(raw.rerollAttrs) && raw.rerollAttrs.length > 0 };
  const pending = badge ? [] : randomAttrs(raw.rerollAttrs, catalog.symbols);
  const slotOptions = attrs.map((_, index) => Array.from(catalog.libraries.get(growth?.extraAtts?.[index])?.values() ?? []));
  const quotes = badge || !attrs.length || !growth || !protocol?.EquipRerollAttrRequest || !protocol?.SaveEquipRerollRequest
    ? [] : rerollQuotes(config, definition?.qualityIndex, star, kind).filter(row => row.locks < attrs.length);
  const base = digest([role, kind, uid, id, level, star, raw.refineLv ?? 0, tokenPart(attrs)]);
  return { ...summary, attrs, pending, slotOptions, quotes, baseAttrs:fixedAttrs, base, token:digest([base,tokenPart(pending)]) };
}

async function readBag(client, materialIds = stones) {
  const { items } = await client.request('AllItemRequest', {}, 'AllItemResponse', 10000);
  if (!Array.isArray(items)) throw Error('材料库存未完整同步');
  const values = new Map();
  for (const { itemId, num } of items) {
    if (!materialIds.includes(itemId)) continue;
    const amount = toNumber(num);
    if (!natural(amount) || values.has(itemId)) throw Error('洗炼材料数量待核对');
    values.set(itemId, amount);
  }
  return Object.fromEntries(materialIds.map(id => [id, values.get(id) ?? 0]));
}

async function readEquipment(client) {
  const { equip } = await client.request('EquipsRequest', {}, 'EquipsResponse', 10000);
  if (!Array.isArray(equip)) throw Error('装备仓库未完整同步');
  return equip;
}

async function readPetAssignments(client, config) {
  const roomIds = new Set(table(config,'BuildingUnlockCfg').filter(row=>row.buildingType==='宠物战备室').map(row=>row.buildingId));
  if (!roomIds.size) throw Error('战备室配置未同步');
  const { building } = await client.request('OnWaterRequest', {}, 'OnWaterResponse', 8000);
  if (!Array.isArray(building)) throw Error('战备室状态未完整同步');
  const rooms = building.filter(row=>roomIds.has(row.buildingId) && positive(row.level))
    .map(row=>({ buildingId:row.buildingId, uid:uidText(row.petServe?.petUid) })).filter(row=>row.uid);
  if (new Set(rooms.map(row=>row.buildingId)).size!==rooms.length || new Set(rooms.map(row=>row.uid)).size!==rooms.length)
    throw Error('在岗海兽绑定有冲突，请刷新战备室');
  if (!rooms.length) return [];
  const { pets } = await client.request('AllPetRequest', {}, 'AllPetResponse', 8000);
  if (!Array.isArray(pets)) throw Error('海兽状态未完整同步');
  return rooms.map(room=>{
    const matched = pets.filter(pet=>uidText(pet.uid)===room.uid);
    if (matched.length!==1) throw Error('无法确认在岗海兽，请刷新战备室');
    return { ...room, raw:matched[0] };
  });
}

function petAttrs(values, { symbols, factionNames }) {
  return Array.isArray(values) ? values.map(({ attrValue, heroProf, heroCamp })=>{
    const [attr] = randomAttrs([attrValue ?? {}],symbols);
    const condition = [factionNames.get(heroCamp) || heroCamp,heroProf].filter(Boolean).join(' · ');
    return { ...attr, name:condition ? attr.name + '（' + condition + '）' : attr.name,
      heroProf:heroProf ?? '', heroCamp:heroCamp ?? '' };
  }) : [];
}

function petRerollRow({ buildingId, uid, raw }, config, catalog, role, protocol) {
  const breed = table(config,'PetBreedCfg').find(row=>row.petId===raw.petId);
  const species = table(config,'PetSpeciesCfg').find(row=>row.spId===breed?.spId);
  const level = natural(raw.level) ? raw.level : null, star = natural(raw.star) ? raw.star : null;
  const scheme = raw.extAttrIdx;
  const schemeKnown = scheme === 1 || scheme === 2 && breed?.quality === 'RED' && star >= 2;
  const attrs = petAttrs(scheme === 1 ? raw.extAttrs : schemeKnown ? raw.extAttrs2 : null,catalog);
  const pending = petAttrs(raw.rerollAttrs,catalog);
  const valid = attr => natural(attr.code) && Number.isFinite(attr.value) && attr.rating > 0;
  const blocked = !schemeKnown ? '当前启用的词条方案待同步'
    : !breed || !attrs.length || !attrs.every(valid) ? '当前方案的词条未完整同步'
      : pending.length && (pending.length !== attrs.length || !pending.every(valid)) ? '待选词条未完整同步' : '';
  const slotOptions = attrs.map((_, index)=>Array.from(catalog.libraries.get(breed?.extraAtts?.[index])?.values() ?? []));
  const quotes = blocked || !protocol?.PetRerollAttrRequest || !protocol?.SavePetRerollRequest ? []
    : rerollQuotes(config,breed.qualityIndex+1,star,'pet').filter(row=>row.locks<attrs.length);
  const base = digest([role,'pet',uid,buildingId,scheme,raw.petId,level,star,raw.grade,tokenPart(attrs)]);
  return { kind:'pet', uid, buildingId, scheme, id:raw.petId, name:species?.name ?? raw.petId,
    room:buildingId.replace('宠物','海兽'), qualityCode:breed?.quality ?? '', level, star,
    baseAttrs:randomAttrs(raw.baseAttrs,catalog.symbols), attrs, pending, slotOptions, quotes, blocked,
    icon:iconEntry(species?.icon), base, token:digest([base,tokenPart(pending)]) };
}

const petAutoActive = (client,endAt) => endAt === -1 || Number.isSafeInteger(endAt) && endAt > clock(client);

async function readPetAutoEntitlement(client, config) {
  const protocol = client.protocol, type = protocol?.MonthCardType?.MONTH_CARD_SENIOR;
  const card = table(config,'MonthCardCfg').find(row=>row.id==='高级月卡');
  if (!Number.isSafeInteger(type) || !protocol.MonthCardRequest || !protocol.MonthCardResponse
    || !card?.effectList?.some(([effect,value])=>effect==='自动洗炼' && value>0)) {
    return { reason:'暂无法核对高级月卡自动洗炼权益' };
  }
  const reply = await client.request('MonthCardRequest', {}, 'MonthCardResponse', 8000).catch(()=>null);
  if (!Array.isArray(reply?.cardItem)) return { reason:'高级月卡状态未同步' };
  const cards = reply.cardItem.filter(row=>row.type===type);
  const endAt = cards.length===1 ? toNumber(cards[0].endTime) : null;
  return petAutoActive(client,endAt) ? { endAt, reason:'' } : { reason:'海兽自动洗炼需要有效的高级月卡权益' };
}

function firstSeen(role, rows, account) {
  const file = scopedBusinessFile(path.join(dataDirectory(), 'gear-first-seen', digest(role) + '.json'),{account});
  withLedgerLock(file, () => {
    const seen = readLedgerJson(file, {});
    const now = Date.now();
    let changed = false;
    for (const row of rows) {
      const key = row.kind + ':' + row.uid;
      if (!positive(seen[key])) { seen[key] = now; changed = true; }
      row.firstSeen = seen[key];
    }
    if (changed) writeLedgerJson(file, seen);
  });
}

function gearActionKey(role, uid, kind) { return (kind === 'pet' ? 'pet-reroll:' : 'gear-reroll:') + role + ':' + uid; }

function observed(details, item, balances) {
  if (details?.kind !== 'gearReroll') return false;
  const pet = item.kind === 'pet';
  if (pet && (item.blocked || item.buildingId !== details.buildingId || item.scheme !== details.scheme)) return false;
  if (details.action === 'roll') return item.base === details.base && item.pending.length > 0
    && (!pet || (details.lockedSlots ?? []).every(index =>
      item.attrs[index] && item.pending[index]
      && digest(tokenPart([item.attrs[index]])) === digest(tokenPart([item.pending[index]]))))
    && details.costs.every(({ id, num }) => pet ? balances[id] === details.balances[id] - num : balances[id] <= details.balances[id] - num);
  return !item.pending.length && (details.action === 'save' ? digest(tokenPart(item.attrs)) === details.candidate : item.base === details.base);
}

export async function readPetRerolls(client, config, player, { enabled, ledger }) {
  if (!config) throw Error('游戏配置尚未同步');
  const role = gearRole(player), catalog = catalogue(config,client.protocol,'pet');
  const assignments = await readPetAssignments(client,config);
  const rows = assignments.map(row=>petRerollRow(row,config,catalog,role,client.protocol));
  const [balances, entitlement] = rows.length ? await Promise.all([
    readBag(client,petStones), rows.some(row=>row.quotes.length) ? readPetAutoEntitlement(client,config) : { reason:'' },
  ]) : [{}, { reason:'' }];
  if (!enabled() || gearRole(player)!==role) throw Error('账号已切换，请刷新战备室');
  const records = rows.length ? ledger?.keyRecords({names:rows.map(row => gearActionKey(role,row.uid,'pet'))}) ?? {} : {};
  for (const row of rows) {
    const record = records[gearActionKey(role,row.uid,'pet')];
    if (record && !record.confirmed && !observed(record.details,row,balances)) row.blocked = '前次洗炼待核对，请刷新查看结果';
  }
  return { rows, autoReason:entitlement.reason, materials:petStones.filter(id=>Object.hasOwn(balances,id)).map(id=>({
    id, name:displayMaterial(config,id), num:balances[id], icon:materialIcon(id),
  })) };
}

export async function readGearWarehouse(client, config, player, { enabled, ledger, view = 'full', kind, uid }) {
  if (!config) throw Error('游戏配置尚未同步');
  const role = gearRole(player), listOnly = view === 'list', detail = view === 'detail';
  if (detail && (!['equipment','badge'].includes(kind) || typeof uid !== 'string' || uidText(uid) !== uid)) throw Error('物品编号无效，请刷新仓库');
  const catalog = catalogue(config,client.protocol,'equipment',!listOnly && kind !== 'badge');
  const equipmentOpen = moduleOpen(config, player, '英雄装备'), badgesOpen = moduleOpen(config, player, '英雄徽章');
  const materialHints = { equipment: equipmentOpen ? '' : '英雄装备尚未开放', badge: badgesOpen ? '' : '英雄徽章尚未开放' };
  if (!equipmentOpen && !badgesOpen) return { rows: [], materials: [], hints: materialHints };
  const readEquips = equipmentOpen && (!detail || kind === 'equipment');
  const readBadges = badgesOpen && (!detail || kind === 'badge');
  if (detail && materialHints[kind]) throw Error(materialHints[kind]);
  const [equips,badges,{heroes},balances] = await Promise.all([
    readEquips ? readEquipment(client) : [],
    readBadges ? client.request('BadgesRequest',{},'BadgesResponse',10000).then(reply=>reply.badge) : [],
    client.request('AllHeroRequest',{},'AllHeroResponse',10000),
    readEquips && !listOnly ? readBag(client) : {},
  ]);
  if (!enabled() || gearRole(player) !== role) throw Error('账号已切换，请刷新仓库');
  if (!Array.isArray(badges) || !Array.isArray(heroes)) throw Error('徽章或英雄列表未完整同步');
  const owned = new Map();
  const heroNames = new Map(table(config, 'HeroCfg').map(row => [row.id, row.name]));
  for (const hero of heroes) {
    const title = hero.showName || heroNames.get(hero.heroId) || hero.heroId;
    for (const [kind, items] of [['equipment', hero.equips], ['badge', hero.badges]]) {
      if (detail && (kind === 'equipment' ? !readEquips : !readBadges)) continue;
      for (const item of items ?? []) {
        const uid = uidText(item.uid), key = kind + ':' + uid;
        if (!uid || owned.has(key)) throw Error('物品穿戴归属待同步，请刷新仓库');
        owned.set(key, title);
      }
    }
  }
  const selected = raw => !detail || uidText(raw.uid) === uid;
  const rows = [...equips.filter(selected).map(row => gearRow(row,'equipment',config,catalog,role,client.protocol,listOnly)),
    ...badges.filter(selected).map(row => gearRow(row,'badge',config,catalog,role,client.protocol,listOnly))];
  if (detail && rows.length > 1) throw Error('物品编号重复，请刷新仓库');
  const names = listOnly ? [] : rows.filter(row => row.kind === 'equipment').map(row => gearActionKey(role,row.uid));
  const records = names.length ? ledger?.keyRecords({names}) ?? {} : {};
  for (const row of rows) {
    row.owner = owned.get(row.kind + ':' + row.uid) ?? '';
    if (listOnly) continue;
    const record = row.kind === 'equipment' ? records[gearActionKey(role, row.uid)] : null;
    row.blocked = record && !record.confirmed && !observed(record.details, row, balances) ? '前次操作待核对，请刷新查看游戏结果' : '';
  }
  firstSeen(role, rows, ledger?.accountId);
  return { rows, hints: materialHints, materials: stones.filter(id => Object.hasOwn(balances, id)).map(id => ({
    id, name: displayMaterial(config, id), num: balances[id], icon: materialIcon(id),
  })) };
}

export async function runGearAutomation(job, payload, step, emit) {
  try {
    const { item, targets } = await step('prepare', payload);
    let token = item.token;
    for (let roll = 1; roll <= job.limit && !job.stop; roll++) {
      const result = await step('roll', { ...payload, token });
      if (result.status !== 'confirmed') { job.reason = result.reason; return; }
      job.rolls = roll;
      job.candidate = result.item.pending;
      if (matchesGearTargets(job.candidate, targets)) {
        job.reason = '词条已达标，等待保存或放弃';
        return;
      }
      if (job.stop) break;
      if (roll === job.limit) { job.reason = '已达次数上限，最后结果可保存或放弃'; return; }
      emit('第 ' + roll + ' 次洗炼未达标');
      const discarded = await step('discard', { ...payload, token: result.item.token });
      if (discarded.status !== 'confirmed') { job.reason = discarded.reason; return; }
      job.candidate = [];
      token = discarded.item.token;
    }
    job.reason = job.candidate.length ? '已停止，待选结果可保存或放弃' : '已停止';
  } catch (error) {
    job.reason = job.stop ? '已停止，请刷新核对待选结果' : error.message;
  } finally {
    job.running = false;
    emit(job.reason);
  }
}

function selection(item, payload, balances) {
  const slots = payload.lockedSlots ?? [];
  if (!Array.isArray(slots) || new Set(slots).size !== slots.length || slots.some(index => !natural(index) || index >= item.attrs.length))
    throw Error('锁定词条已变化，请重新选择');
  const quote = item.quotes.find(row => row.locks === slots.length);
  if (!quote || quote.key !== payload.quote) throw Error('洗炼资格或费用已变化，请刷新' + (item.kind==='pet'?'战备室':'装备'));
  for (const cost of quote.materials) {
    const keep = (cost.id === '锁定石' ? payload.keepLocks : payload.keepStones) ?? 0;
    if (!natural(keep)) throw Error('材料保留量必须为非负整数');
    if (balances[cost.id] - cost.num < keep) throw Error(cost.name + '不足，本次需 ' + cost.num + '，保留 ' + keep);
  }
  return { slots, quote };
}

function distinctSlots(needs, slots, match, used = new Set(), index = 0) {
  if (index === needs.length) return true;
  return slots.some((slot, at) => {
    if (used.has(at) || !match(slot, needs[index], at)) return false;
    used.add(at);
    const valid = distinctSlots(needs, slots, match, used, index + 1);
    used.delete(at);
    return valid;
  });
}

function matchesGearTarget(attr, need) {
  return (need.id === '*' || attr.id === need.id) && attr.rating >= need.rating;
}

export function matchesGearTargets(attrs, needs) {
  return distinctSlots(needs, attrs, matchesGearTarget);
}

export function verifyGearTargets(item, targets, lockedSlots) {
  if (!Array.isArray(targets) || !targets.length || targets.length > item.attrs.length || targets.some(target =>
    typeof target?.id !== 'string' || !target.id || !positive(target.rating) || !grades[target.rating]))
    throw Error('请选择有效词条和最低评级，每条占用一个词条位');
  const next = targets.map(({ id, rating }) => ({ id, rating }));
  if (!distinctSlots(next, item.attrs, (attr, need, index) => lockedSlots.includes(index)
    ? matchesGearTarget(attr, need) : item.slotOptions[index].some(option => need.id === '*' || option.id === need.id)))
    throw Error('当前词条位和锁定条件下无法同时满足需求');
  return next;
}

export async function gearOperation(client, config, player, ledger, action, payload, { enabled, permit = () => true, automatic = false }) {
  const role = gearRole(player), uid = uidText(payload.uid), kind = payload.kind ?? 'equipment';
  if (kind !== 'equipment' && kind !== 'pet') throw Error('未知的洗炼类型');
  const pet = kind === 'pet', subject = pet ? '海兽' : '装备', target = pet ? '战备室' : '仓库';
  if (!uid || (pet ? !config || typeof payload.buildingId !== 'string' : !moduleOpen(config, player, '英雄装备')))
    throw Error(pet ? '请选择当前角色的在岗海兽' : '请选择当前角色已开放的装备');
  const materials = pet ? petStones : stones;
  const catalog = catalogue(config, client.protocol,kind), key = gearActionKey(role,uid,kind);
  const readItem = async () => {
    if (pet) {
      const row = (await readPetAssignments(client,config)).find(room=>room.buildingId===payload.buildingId);
      if (!row || row.uid !== uid) throw Error('战备室在岗海兽已变化，请刷新后再试');
      return petRerollRow(row,config,catalog,role,client.protocol);
    }
    const raw = (await readEquipment(client)).filter(row => uidText(row.uid) === uid);
    if (raw.length !== 1) throw Error('无法确认这件装备，请刷新仓库');
    return gearRow(raw[0], 'equipment', config, catalog, role, client.protocol);
  };
  let changed = false;
  const listener = ({ name, body }) => {
    if (!pet && (name === 'SCUpdateEquip' || name === 'SCEquipDelete')) changed = true;
    if (pet && (name==='SCPetsUpdate' && body?.pets?.some(row=>uidText(row.uid)===uid)
      || name==='SCPetDelete' && body?.uids?.some(id=>uidText(id)===uid))) changed=true;
    if (pet && name==='SCUpdateWaterBuilding') {
      const buildings=Array.isArray(body?.building)?body.building:[body?.building];
      if (buildings.some(row=>row?.buildingId===payload.buildingId && Object.hasOwn(row,'petServe')
        && uidText(row.petServe?.petUid)!==uid)) changed=true;
    }
    if (name === 'SCUpdateItem' && (!Array.isArray(body?.items) || body.items.some(row => materials.includes(row?.itemId)))) changed = true;
  };
  client.on?.('message', listener);
  const current = () => enabled() && gearRole(player) === role;
  const needsCard = pet && (automatic || action === 'prepare');
  let cardEndAt;
  const beforeSend = () => !changed && current() && permit() && (!needsCard || petAutoActive(client,cardEndAt));
  try {
    const item = await readItem();
    if (item.blocked) throw Error(item.blocked);
    const balances = await readBag(client,materials);
    if (!current() || !permit()) throw Error('本次洗炼已停止');
    const previous = ledger.keyRecord(key);
    if (previous) {
      if (!previous.confirmed && !observed(previous.details, item, balances)) throw Error('前次操作待核对，请刷新查看游戏结果');
      if (!previous.confirmed) ledger.resolveKey(key, true, undefined, { expectedPendingId: previous.id });
      ledger.releaseCompletedKey(key);
    }
    if (item.token !== payload.token) throw Error(subject + '词条已变化，请刷新' + target + '后操作');
    if (needsCard) {
      if (payload.lockedSlots?.length) throw Error('请解锁词条后再开始海兽自动洗炼');
      const { endAt, reason } = await readPetAutoEntitlement(client,config);
      if (reason) throw Error(reason);
      cardEndAt=endAt;
    }
    if (action === 'prepare') {
      if (item.pending.length) throw Error('请先保存或放弃待选词条');
      const { slots } = selection(item, payload, balances);
      return { item, targets:verifyGearTargets(item, payload.targets, slots) };
    }
    const rolling = action === 'roll';
    if (!rolling && !['save', 'discard'].includes(action)) throw Error('无效的洗炼操作');
    if (rolling && item.pending.length) throw Error('请先保存或放弃待选词条');
    if (!rolling && !item.pending.length) throw Error('当前没有待选词条');
    const plan = rolling ? selection(item, payload, balances) : null;
    const [rollRequest, decisionRequest] = pet ? ['PetRerollAttrRequest','SavePetRerollRequest']
      : ['EquipRerollAttrRequest','SaveEquipRerollRequest'];
    const request = rolling ? rollRequest : decisionRequest;
    if (!client.protocol?.[request]) throw Error('当前游戏协议不支持此操作');
    if (!beforeSend()) throw Error(subject + '、材料或执行条件已变化，请刷新');
    const details = { kind: 'gearReroll', action, base: item.base, candidate: digest(tokenPart(item.pending)),
      costs: plan?.quote.materials ?? [], balances,
      ...(pet?{ buildingId:item.buildingId, scheme:item.scheme, lockedSlots:plan?.slots ?? [] }:{}) };
    const ticket = ledger.reserve({}, {}, {}, { uniqueKey: key, details });
    try {
      const address = pet ? { buildingId:item.buildingId } : { uid:automationWireId(uid) };
      const body = { ...address, ...(rolling ? { specAttrs:[], lockedSlots:pet ? plan.slots.map(index=>index+1) : plan.slots } : { saveOrNot:action === 'save' }) };
      await client.sendWatch(request, body, { window: 900, beforeSend });
      if (!current()) throw Error('角色连接已变化');
      const after = await readItem();
      const remaining = rolling ? await readBag(client,materials) : balances;
      if (!current() || !observed(details, after, remaining)) throw Error('游戏结果尚未核对');
      ledger.confirm(ticket);
      ledger.releaseCompletedKey(key);
      return { status: 'confirmed', item: after, balances: remaining };
    } catch (error) {
      if (error.notSent || error.prompt && error.request === request) {
        ledger.cancel(ticket);
        throw error;
      }
      return { status:'unknown', reason:'洗炼结果待核对，请刷新查看游戏结果' };
    }
  } finally { client.off?.('message', listener); }
}
