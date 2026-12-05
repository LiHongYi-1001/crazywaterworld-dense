import { limitOrUnlimited } from './configured-limits.mjs';
import { cleanupAfterClaim, reconcileCleanup } from './claim-cleanup.mjs';
// 正常装备锻造：读取配方和库存后下单，确认工厂状态，产出入库后才安排下一件。
import { exactAutomationId, pendingBaseMaterialSpends, resourceReserve } from './automation-policy.mjs';
import { displayMaterial } from './config.mjs';
import { SPEED_UP_ITEM, SPEED_UP_ITEM_TYPE, SPEED_UP_RUBY_TYPE, speedUpDiamondCost } from './world.mjs';

const rows = (config, name) => config?.tables?.[name]?.data ?? [];
const integer = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const nowOf = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
const forgeBuilding = /^([1-9]\d*)装备厂$/;
const universalItems = { BLUE: '蓝装材料自选包', PURPLE: '紫装材料自选包', ORANGE: '橙装材料自选包', RED: '红装材料自选包' };
const active = new WeakSet(), rejected = new WeakMap();
const keyOf = (world, buildingId) => 'forge:' + world + ':' + forgeBuilding.exec(buildingId)?.[1];
const claimKeyOf = (world, buildingId) => 'forgeClaim:' + world + ':' + forgeBuilding.exec(buildingId)?.[1];
const speedKeyOf = (world, buildingId) => 'forgeSpeed:' + world + ':' + forgeBuilding.exec(buildingId)?.[1];
const speedRequest = 'SpeedMakeEquipRequest';
export const forgeEnabled = settings => settings?.forge?.enabled === true;

export function readForgePlanRecords(ledger, snapshot, militarySpeedUp) {
  // 开工预留的材料预算沿用当前账号下的全部未决锻造记录。
  const keys = ledger.keyRecords({ prefixes:['forge:', 'forgeClaim:' + snapshot.worldId + ':', 'forgeSpeed:' + snapshot.worldId + ':'] });
  return militarySpeedUp ? { ...keys, ...Object.fromEntries(pendingBaseMaterialSpends(ledger, snapshot)) } : keys;
}

function quantity(value) {
  if (integer(value)) return value;
  let n;
  if (typeof value === 'string' && /^\d+$/.test(value)) n = BigInt(value);
  else if (Number.isInteger(value?.low) && Number.isInteger(value.high)) n = (BigInt(value.high) << 32n) + BigInt(value.low >>> 0);
  return n >= 0n && n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null;
}

export async function readEquipmentForge(client, protocol, config, player) {
  const worldId = exactAutomationId(player?.worldId);
  const snapshot = { now: nowOf(client), worldId, season: worldId ? Number(BigInt(worldId) / 1000000n % 1000n) : null,
    speedSupported: Boolean(protocol?.SpeedMakeEquipRequest && protocol?.SpeedMakeEquipResponse),
    playerId: exactAutomationId(player?.playerId), forgeLevel: player?.forgeLevel ?? null, buildings: [], equipment: [], stock: new Map(), gold: null, reason: '' };
  if (!worldId || !snapshot.playerId || !integer(snapshot.season, 1)) { snapshot.reason = '无法确认当前角色和锻造赛季'; return snapshot; }
  const get = (name, response) => {
    if (!protocol?.[name] || !protocol?.[response]) throw new Error('当前协议缺少' + name);
    return client.request(name, {}, response, 8000);
  };
  try {
    const [water, items, resources, equips] = await Promise.all([
      get('OnWaterRequest', 'OnWaterResponse'), get('AllItemRequest', 'AllItemResponse'),
      get('AllResourceRequest', 'AllResourceResponse'), get('EquipsRequest', 'EquipsResponse'),
    ]);
    if (![water.building, items.items, resources.list, equips.equip].every(Array.isArray)) throw new Error('工厂、材料、金币或装备数据不完整');
    const allowed = new Set(rows(config, 'BuildingUnlockCfg').filter(row => row.buildingType === '装备厂' && row.playerLevel <= player.level).map(row => row.buildingId));
    snapshot.buildings = water.building.filter(row => allowed.has(row.buildingId) && row.level > 0);
    if (new Set(snapshot.buildings.map(row => row.buildingId)).size !== snapshot.buildings.length) throw new Error('装备工厂标识重复');
    for (const item of items.items) {
      if (typeof item.itemId !== 'string') throw new Error('材料标识缺失');
      const n = quantity(item.num), sum = (snapshot.stock.get(item.itemId) ?? 0) + n;
      if (n === null || !integer(sum)) throw new Error('材料数量无法精确确认');
      snapshot.stock.set(item.itemId, sum);
    }
    const gold = resources.list.find(row => row.res === 3);
    snapshot.gold = gold ? quantity(gold.amount) : null;
    if (!integer(snapshot.gold)) throw new Error('金币余额无法精确确认');
    snapshot.stock.set('GOLD', snapshot.gold);
    const ruby = resources.list.filter(row => row.res === 4);
    const diamonds = ruby.length === 1 ? quantity(ruby[0].amount) : null;
    if (integer(diamonds)) snapshot.stock.set('RUBY', diamonds);
    snapshot.equipment = equips.equip.map(row => ({ uid: exactAutomationId(row.uid), equipId: row.equipId, star: row.star }));
    if (snapshot.equipment.some(row => !row.uid || typeof row.equipId !== 'string' || !row.equipId || !integer(row.star))) throw new Error('装备仓库含无法精确识别的记录');
    if (new Set(snapshot.equipment.map(row => row.uid)).size !== snapshot.equipment.length) throw new Error('装备仓库存在重复标识');
  } catch (error) { snapshot.reason = '锻造状态未确认：' + error.message; }
  return snapshot;
}

export async function syncForgeAfterHandoff(client, protocol, config, player, ledger, enabled) {
  const worldId = exactAutomationId(player?.worldId), playerId = exactAutomationId(player?.playerId);
  const epoch = client.connectionEpoch;
  const current = () => enabled() && client.connected && client.connectionEpoch === epoch
    && exactAutomationId(player?.worldId) === worldId && exactAutomationId(player?.playerId) === playerId;
  const keys = ledger.keyRecords({ prefixes:['forge:' + worldId + ':', 'forgeClaim:' + worldId + ':', 'forgeSpeed:' + worldId + ':'] });
  const records = Object.entries(keys).filter(([key, record]) =>
    (key.startsWith('forge:' + worldId + ':') || key.startsWith('forgeClaim:' + worldId + ':')) &&
    (record.details?.playerId == null || record.details.playerId === playerId));
  if (!records.length) return 0;
  if (!worldId || !playerId || !current()) throw Error('角色或连接已变化，锻造同步已取消');
  if (records.some(([, record]) => keys[speedKeyOf(worldId, record.details?.buildingId)])) {
    throw Error('锻造加速仍待确认，请先同步该批次和费用');
  }
  const snapshot = await readEquipmentForge(client, protocol, config, player);
  if (!current() || snapshot.reason) throw Error(snapshot.reason || '锻造同步期间连接已变化');
  const inspections = records.map(([key, record]) => {
    const id = record.details?.buildingId;
    const building = snapshot.buildings.find(row => row.buildingId === id);
    if (!building || !forgeBuilding.test(id)) throw Error('未取得旧锻造记录对应的完整装备厂状态');
    const making = building.equipMaking;
    if (making && (!integer(making.makeId, 1) || !integer(making.finishTime, 1)
      || (making.equipId != null && typeof making.equipId !== 'string')
      || (making.star != null && !integer(making.star)))) throw Error(id + '的当前锻造批次未完整同步');
    return { key, record, batch: { buildingId: id, makeId: making?.makeId ?? null, finishTime: making?.finishTime ?? null } };
  });
  return ledger.archiveForgeAfterHandoff(worldId, playerId, inspections);
}

function productCandidates(details, snapshot, config) {
  if (!integer(details.finishTime, 1) || details.finishTime > snapshot.now || !Array.isArray(details.beforeUids)) return [];
  const building = snapshot.buildings.find(row => row.buildingId === details.buildingId);
  if (!building || building.equipMaking) return [];
  const before = new Set(details.beforeUids.map(exactAutomationId));
  if (before.has(null) || before.size !== details.beforeUids.length) return [];

  const { equipId, receiptEquipId, makeId, star } = details;
  if (receiptEquipId && equipId && receiptEquipId !== equipId) return [];
  let possible = new Set([receiptEquipId]);
  if (!receiptEquipId) {
    const recipes = rows(config, 'BuildingEquipMakeCfg').filter(row => row.makeId === makeId);
    if (recipes.length !== 1 || !integer(recipes[0].libId, 1)) return [];
    const { libId } = recipes[0];
    possible = new Set(rows(config, 'EquipMakeLibCfg').filter(row => row.libId === libId && row.rate > 0).map(row => row.equipId));
  }
  return snapshot.equipment.filter(row => !before.has(row.uid) && possible.has(row.equipId)
    && (!equipId || row.equipId === equipId) && (!integer(star) || row.star === star));
}

function sameForgeBatch(start, claim) {
  return start?.kind === 'forgeStart' && start.buildingId === claim.buildingId
    && start.makeId === claim.makeId && start.finishTime === claim.finishTime;
}

function observedProducts(snapshot, config, keys) {
  const products = new Map(), matches = new Map();
  if (snapshot.reason) return products;
  for (const [key, record] of Object.entries(keys)) {
    const details = record.details;
    if (!forgeBuilding.test(details?.buildingId)) continue;
    if (keys[speedKeyOf(snapshot.worldId, details.buildingId)]?.confirmed === false) continue;
    const claimKey = claimKeyOf(snapshot.worldId, details.buildingId);
    const startKey = keyOf(snapshot.worldId, details.buildingId);
    const start = keys[startKey];
    const isClaim = details.kind === 'forgeClaim' && key === claimKey
      && (!start || (start.confirmed && sameForgeBatch(start.details, details)));
    const isStart = details.kind === 'forgeStart' && key === startKey && record.confirmed && !keys[claimKey];
    if (!isClaim && !isStart) continue;
    const candidates = productCandidates(details, snapshot, config);
    if (candidates.length === 1) products.set(key, candidates[0]);
    for (const { uid } of candidates) matches.set(uid, (matches.get(uid) ?? 0) + 1);
  }
  // 同次库存回读中，能对应多笔记录的新装备不能用来核销。
  for (const [key, product] of products) if (matches.get(product.uid) !== 1) products.delete(key);
  return products;
}

export function releaseStaleEquipmentForge(snapshot, config, ledger, buildingId, recordId) {
  if (!snapshot || snapshot.reason) throw new Error(snapshot?.reason || '锻造状态未确认');
  if (!snapshot.playerId || !snapshot.worldId || typeof buildingId !== 'string' || !forgeBuilding.test(buildingId)) {
    throw new Error('角色或工厂标识未确认');
  }
  const building = snapshot.buildings.find(row => row.buildingId === buildingId);
  if (!building) throw new Error('装备工厂尚未建成或未解锁');
  if (building.equipMaking) throw new Error('工厂仍有锻造批次，不能解除记录');
  const keys = readForgePlanRecords(ledger, snapshot), key = keyOf(snapshot.worldId, buildingId), record = keys[key];
  if (keys[claimKeyOf(snapshot.worldId, buildingId)]) throw new Error('领取记录仍待核对，不能解除开工记录');
  if (keys[speedKeyOf(snapshot.worldId, buildingId)]) throw new Error('锻造加速仍待核对，不能解除开工记录');
  if (!record) return { status: 'absent', buildingId };
  if (record.id !== recordId) throw new Error('锻造记录已变化，请重新预览');
  if (record.confirmed !== true || record.details?.kind !== 'forgeStart' || record.details.buildingId !== buildingId) {
    throw new Error('开工结果尚未确认，不能手动解除');
  }
  if (observedProducts(snapshot, config, keys).has(key)) throw new Error('已有可核对的装备入库证据，自动锻造会核销该记录');
  ledger.releaseCompletedKey(key);
  return { status: 'released', buildingId };
}

function planForgeSpeed(snapshot, config, settings, building, record, balances, options, remainingDiamonds, lockedMaterials) {
  const making = building.equipMaking, target = record?.details;
  if (!snapshot.speedSupported || record?.confirmed !== true || target?.worldId !== snapshot.worldId ||
    target.playerId !== snapshot.playerId || target.buildingId !== building.buildingId ||
    !integer(making.makeId, 1) || target.makeId !== making.makeId ||
    !integer(making.finishTime, snapshot.now + 1) || target.finishTime !== making.finishTime ||
    (target.equipId && making.equipId && target.equipId !== making.equipId) ||
    (integer(target.star) && integer(making.star) && target.star !== making.star)) return null;
  const remaining = making.finishTime - snapshot.now;
  const minutes = Math.ceil(remaining / 60);
  const availableItems = (balances.get(SPEED_UP_ITEM) ?? 0) - resourceReserve(settings, SPEED_UP_ITEM);
  const useNum = options.accelerators && !lockedMaterials.has(SPEED_UP_ITEM) && integer(availableItems, 1)
    ? Math.min(minutes, availableItems) : 0;
  const ruby = options.diamonds && settings.resources.allowDiamonds && !lockedMaterials.has('RUBY')
    ? speedUpDiamondCost(config, 'equip', remaining) : null;
  const cost = useNum ? { id:SPEED_UP_ITEM, num:useNum }
    : integer(ruby, 1) && ruby <= remainingDiamonds && (balances.get('RUBY') ?? 0) - ruby >= resourceReserve(settings, 'RUBY')
      ? { id:'RUBY', num:ruby } : null;
  if (!cost) return null;
  const { buildingId } = building;
  return { kind:'forgeSpeed', request:speedRequest, buildingId, makeId:making.makeId, finishTime:making.finishTime,
    uniqueKey:speedKeyOf(snapshot.worldId, buildingId), startId:record.id, costs:[cost],
    body:{ buildingId, speedUp:{ type:useNum ? SPEED_UP_ITEM_TYPE : SPEED_UP_RUBY_TYPE, useNum } },
    label:buildingId + '加速锻造 · ' + cost.num + (useNum ? ' 加速器' : ' 钻石') };
}

export function planEquipmentForge(snapshot, config, settings, { usage = { counters: {} }, keys = {}, militarySpeedUp,
  pendingDiamonds = 0, includeMaterialBalances = false } = {}) {
  const p = settings?.forge;
  const plan = { actions: [], notes: [], factories: [], forgeLevel: snapshot.forgeLevel, gold: snapshot.gold, season: snapshot.season };
  if (!p) return plan;
  const products = observedProducts(snapshot, config, keys);
  const balances = new Map(snapshot.stock);
  for (const [key, record] of Object.entries(keys)) {
    if (p.claimOnly || !key.startsWith('forge:') || record.confirmed) continue;
    if (!Array.isArray(record.details?.costs)) { plan.notes.push('存在不完整的未决锻造预算，暂不下单'); return plan; }
    for (const cost of record.details.costs) {
      if (!cost?.id || !integer(cost.num)) { plan.notes.push('未决锻造消耗记录异常'); return plan; }
      balances.set(cost.id, (balances.get(cost.id) ?? 0) - cost.num);
    }
  }
  if (includeMaterialBalances) plan.materialBalances = new Map(balances);
  const used = usage.counters ?? {};
  const lockedMaterials = new Set(militarySpeedUp ? Object.values(keys).flatMap(record => {
    const data = record.details;
    return !record.confirmed && ['baseSpend','farmPlant','museumStart'].includes(data?.kind) && data.worldId === snapshot.worldId &&
      data.playerId === snapshot.playerId ? data.materials ?? [] : [];
  }) : []);
  let remainingDiamonds = militarySpeedUp && integer(used.diamonds ?? 0) && integer(pendingDiamonds) && integer(limitOrUnlimited(settings.resources.diamondDailyLimit))
    ? limitOrUnlimited(settings.resources.diamondDailyLimit) - (used.diamonds ?? 0) : 0;
  if (militarySpeedUp && integer(pendingDiamonds) && balances.has('RUBY')) balances.set('RUBY', balances.get('RUBY') - pendingDiamonds);
  let count = used.forgeStarts ?? 0, goldSpent = used.forgeGold ?? 0;
  if (!p.claimOnly && (!integer(count) || !integer(goldSpent))) { plan.notes.push('锻造当日用量记录异常'); return plan; }
  if (!p.enabled) plan.notes.push('装备自动锻造未开启');
  if (snapshot.reason) plan.notes.push(snapshot.reason);
  for (const id of p.buildingIds) {
    const building = snapshot.buildings.find(row => row.buildingId === id), making = building?.equipMaking;
    const startKey = keyOf(snapshot.worldId, id), claimKey = claimKeyOf(snapshot.worldId, id);
    const record = keys[startKey], claim = keys[claimKey], speed = keys[speedKeyOf(snapshot.worldId, id)];
    const view = { buildingId: id, state: !building ? '未建成或未解锁' : making?.finishTime > snapshot.now ? '锻造中' : making ? '待领取' : '空闲',
      makeId: making?.makeId ?? null, finishTime: making?.finishTime ?? null, nativeAuto: building?.auto === true, reason: '' };
    if (!snapshot.reason && building && !making && forgeBuilding.test(id) && !claim && !speed && record?.confirmed === true
      && record.details?.kind === 'forgeStart' && record.details.buildingId === id && !products.has(startKey)) {
      view.recoveryRecordId = record.id;
    }
    plan.factories.push(view);
    if (militarySpeedUp && p.enabled && !snapshot.reason && forgeBuilding.test(id) &&
      building && !building.auto && making?.finishTime > snapshot.now && !claim && !speed) {
      const action = planForgeSpeed(snapshot, config, settings, building, record, balances, militarySpeedUp, remainingDiamonds, lockedMaterials);
      if (action) {
        const [cost] = action.costs;
        balances.set(cost.id, balances.get(cost.id) - cost.num);
        if (cost.id === 'RUBY') remainingDiamonds -= cost.num;
        plan.actions.push(action);
        view.reason = '可加速本工具已确认的锻造批次';
        continue;
      }
    }
    let reason = snapshot.reason || (!building ? '装备工厂尚未建成或未解锁' : !forgeBuilding.test(id) ? '工厂标识无法识别'
      : building.auto ? '游戏原生自动锻造已开启，工具不另操作' : speed ? '等待确认锻造加速和资源扣除' : making?.finishTime > snapshot.now ? '等待当前锻造完成'
      : claim && !products.has(claimKey) ? '领取结果待确认，暂不重复领取或下单'
      : !making && record && !products.has(startKey) && !products.has(claimKey)
        ? record.confirmed ? '等待确认上一件装备产出入库' : '上次下单结果待确认，暂不重复' : '');
    if (reason) { view.reason = reason; plan.notes.push(id + '：' + reason); continue; }
    if (!p.enabled || snapshot.reason) continue;
    if (making) {
      if (!integer(making.makeId, 1) || !integer(making.finishTime, 1)) reason = '当前锻造批次信息不完整';
      else if (making.finishTime >= snapshot.now) reason = '等待服务器确认制作到期';
      else if (record && (!record.confirmed || record.details?.makeId !== making.makeId || record.details?.finishTime !== making.finishTime)) reason = '当前锻造批次与待确认记录不一致';
      if (reason) { view.reason = reason; plan.notes.push(id + '：' + reason); continue; }
      plan.actions.push({ kind: 'forgeClaim', request: 'PickMadeEquipRequest', body: { buildingId: id },
        buildingId: id, uniqueKey: claimKey, parentKey: startKey,
        makeId: making.makeId, finishTime: making.finishTime, equipId: making.equipId || record?.details?.equipId || '',
        star: Object.hasOwn(making, 'star') && integer(making.star) ? making.star : record?.details?.star ?? null,
        costs: [], label: id + '领取已完成装备' });
      view.reason = '制作已完成，可领取'; continue;
    }
    if (p.claimOnly) { view.reason = '只领取成品，等待装备完成'; continue; }
    if (!reason && count >= limitOrUnlimited(p.dailyLimit)) reason = '已达今日锻造次数上限';
    if (reason) { view.reason = reason; plan.notes.push(id + '：' + reason); continue; }
    if (!p.enabled || snapshot.reason) continue;
    const failures = [];
    for (const recipeId of p.recipeIds) {
      const recipe = rows(config, 'BuildingEquipMakeCfg').find(row => row.makeId === Number(recipeId));
      if (!recipe || !integer(recipe.season, 1) || !integer(recipe.seconds, 1) || recipe.season > snapshot.season) { failures.push('配方' + recipeId + '尚未在当前赛季开放'); continue; }
      if (!Array.isArray(recipe.costItem) || recipe.costItem.length !== 2) { failures.push('配方成本格式未确认'); continue; }
      const material = recipe.costItem.find(row => row[0] !== 'GOLD'), gold = recipe.costItem.find(row => row[0] === 'GOLD');
      if (!material || !gold || !integer(material[1], 1) || !integer(gold[1], 1)) { failures.push('配方材料或金币成本未确认'); continue; }
      const available = balances.get(material[0]) ?? 0;
      const normal = Math.min(material[1], Math.max(0, available)), shortage = material[1] - normal;
      const quality = rows(config, 'ItemCfg').find(row => row.id === material[0])?.quality;
      const universal = universalItems[quality];
      // 游戏先消耗实际持有的普通材料；不能利用万能材料开关绕过普通材料保留量。
      if (available - normal < p.materialReserve || (shortage && (!p.universal || !universal || (balances.get(universal) ?? 0) - shortage < p.universalReserve))) {
        failures.push(recipe.type + '材料不足或会低于保留量'); continue;
      }
      if ((balances.get('GOLD') ?? 0) - gold[1] < p.goldReserve) { failures.push('金币不足或会低于保留量'); continue; }
      if (goldSpent + gold[1] > limitOrUnlimited(p.dailyGoldLimit)) { failures.push('会超过今日锻造金币预算'); continue; }
      const costs = [{ id: 'GOLD', num: gold[1] }, ...(normal ? [{ id: material[0], num: normal }] : []), ...(shortage ? [{ id: universal, num: shortage }] : [])];
      const action = { kind: 'forgeStart', request: 'MakeEquipRequest', body: { buildingId: id, makeId: recipe.makeId, universal: shortage > 0 },
        uniqueKey: keyOf(snapshot.worldId, id), buildingId: id, recipeId: recipe.makeId, costs, gold: gold[1],
        recipeType:recipe.type, recipeQuality:quality, recipeIcon:recipe.icon,
        beforeFinishTime: making?.finishTime ?? 0, label: id + '锻造' + recipe.type + '（' + displayMaterial(config, material[0]) + '）' };
      plan.actions.push(action); view.reason = '可安排所选配方';
      for (const cost of costs) balances.set(cost.id, (balances.get(cost.id) ?? 0) - cost.num);
      goldSpent += gold[1]; count++; break;
    }
    if (!plan.actions.some(action => action.buildingId === id)) { view.reason = [...new Set(failures)].join('；') || '未选择可用配方'; plan.notes.push(id + '：' + view.reason); }
  }
  return plan;
}

function forgeSpeedOutcome(snapshot, config, details) {
  const { buildingId, makeId, finishTime, equipId, star, cost, beforeBalance, beforeUids, receiptEquipId, receiptStar } = details;
  if (!cost || ![SPEED_UP_ITEM,'RUBY'].includes(cost.id) || !integer(cost.num, 1) ||
    !integer(beforeBalance, cost.num) || (cost.id === 'RUBY' && !snapshot.stock.has('RUBY')) ||
    (snapshot.stock.get(cost.id) ?? 0) !== beforeBalance - cost.num) return null;
  const building = snapshot.buildings.find(row => row.buildingId === buildingId);
  if (!building || building.auto) return null;
  const making = building.equipMaking;
  if (making) {
    if (making.makeId !== makeId || !integer(making.finishTime, 1) || making.finishTime >= finishTime ||
      (equipId && making.equipId && equipId !== making.equipId) ||
      (integer(star) && integer(making.star) && star !== making.star)) return null;
    return { finishTime:making.finishTime };
  }
  if (snapshot.now >= finishTime && !receiptEquipId) return null;
  const products = productCandidates({ buildingId, makeId, finishTime:snapshot.now, beforeUids, equipId,
    star:integer(receiptStar) ? receiptStar : star, receiptEquipId }, snapshot, config);
  return products.length === 1 ? { completed:true } : null;
}

function reconcileForgeSpeeds(snapshot, config, ledger) {
  for (const [key, record] of Object.entries(ledger.keyRecords({ prefixes:['forgeSpeed:' + snapshot.worldId + ':'] }))) {
    const data = record.details, speed = data?.forgeSpeed;
    if (data?.kind !== 'baseSpend' || data.evidence?.request !== speedRequest || data.worldId !== snapshot.worldId ||
      data.playerId !== snapshot.playerId || !forgeBuilding.test(speed?.buildingId) || key !== speedKeyOf(snapshot.worldId, speed.buildingId)) continue;
    if (record.confirmed) { ledger.releaseCompletedKey(key); continue; }
    const startKey = keyOf(snapshot.worldId, speed.buildingId), start = ledger.keyRecord(startKey);
    const outcome = speed.outcome ?? forgeSpeedOutcome(snapshot, config, speed);
    if (!outcome || (start && (start.id !== speed.startId || start.confirmed !== true || start.details?.kind !== 'forgeStart' ||
      start.details.buildingId !== speed.buildingId || start.details.makeId !== speed.makeId ||
      (start.details.finishTime !== speed.finishTime && start.details.finishTime !== outcome.finishTime)))) continue;
    if (!start && !speed.outcome?.completed) continue;
    if (!speed.outcome && !ledger.updateKeyDetails(key, { ...data, forgeSpeed:{ ...speed, outcome } },
      { expectedActivePendingId:record.id })) continue;
    if (start) {
      if (outcome.completed) ledger.releaseCompletedKey(startKey);
      else if (start.details.finishTime !== outcome.finishTime)
        ledger.updateKeyDetails(startKey, { ...start.details, finishTime:outcome.finishTime });
    }
    const paid = speed.cost?.id === 'RUBY' && integer(speed.cost.num, 1) && integer(speed.beforeBalance, speed.cost.num);
    const settled = paid ? { ...data, forgeSpeed:{ ...speed, outcome }, observedDiamondDebit:speed.cost.num,
      diamondBalanceBefore:speed.beforeBalance } : undefined;
    if (ledger.resolveKey(key, true, settled, { expectedPendingId:record.id,
      ...(paid ? { observation:'锻造批次与钻石余额回读' } : {}) })) ledger.releaseCompletedKey(key);
  }
}

function reconcile(snapshot, config, ledger, onStep) {
  const settled = new Map();
  if (snapshot.reason) return settled;
  reconcileForgeSpeeds(snapshot, config, ledger);
  for (const [key, record] of Object.entries(ledger.keyRecords({ prefixes:['forge:' + snapshot.worldId + ':'] }))) {
    const data = record.details;
    if (data?.kind !== 'forgeStart' || !forgeBuilding.test(data.buildingId) || key !== keyOf(snapshot.worldId, data.buildingId)
      || ledger.keyRecord(speedKeyOf(snapshot.worldId, data.buildingId))
      || !integer(data.makeId, 1) || !integer(data.beforeFinishTime) || !Array.isArray(data.beforeUids)) continue;
    const making = snapshot.buildings.find(row => row.buildingId === data.buildingId)?.equipMaking;
    if (making?.makeId !== data.makeId || !integer(making.finishTime, 1) || making.finishTime <= data.beforeFinishTime
      || !integer(data.sentAt, 1) || making.finishTime < data.sentAt
      || (record.confirmed && integer(data.finishTime, 1) && data.finishTime !== making.finishTime)) continue;
    const updated = { ...data, finishTime: making.finishTime };
    if (!updated.equipId && typeof making.equipId === 'string' && making.equipId) updated.equipId = making.equipId;
    if (!integer(updated.star) && Object.hasOwn(making, 'star') && integer(making.star)) updated.star = making.star;
    if (!record.confirmed) ledger.resolveKey(key, true, updated);
    else if (updated.finishTime !== data.finishTime || updated.equipId !== data.equipId || updated.star !== data.star) {
      ledger.updateKeyDetails(key, updated);
    }
  }
  const keys = readForgePlanRecords(ledger, snapshot);
  const products = observedProducts(snapshot, config, keys);
  for (const [key, product] of products) {
    const { details } = keys[key];
    if (details.kind === 'forgeClaim') {
      const parent = keyOf(snapshot.worldId, details.buildingId);
      const start = keys[parent];
      if (start) ledger.releaseCompletedKey(parent);
      ledger.resolveKey(key, true);
    }
    ledger.releaseCompletedKey(key);
    settled.set(key, product);
    onStep?.({ step: { kind: 'forgeComplete', label: details.buildingId + '锻造产出已入库' },
      ok: true, status: 'completed', note: product.equipId + ' · ' + product.star + '星' });
  }
  return settled;
}

function manualForgeSettings(settings, buildingId, recipeId, universal) {
  return {...settings, forge:{...settings.forge, enabled:true, decompose:false, buildingIds:[buildingId],
    recipeIds:recipeId ? [String(recipeId)] : [], claimOnly:!recipeId, universal}};
}

const manualForgeSignature = step => JSON.stringify([
  step.kind, step.body, step.makeId, step.finishTime, step.costs, step.beforeFinishTime,
]);

function manualForgeExactSplit(step, config, stock) {
  if (!step.body.universal) return true;
  const recipe = rows(config,'BuildingEquipMakeCfg').find(row=>row.makeId===step.recipeId);
  const material = recipe?.costItem?.find(row=>row[0]!=='GOLD');
  return material && step.costs.at(-1)?.num === Math.max(0,material[1]-(stock.get(material[0])??0));
}

export function manualForgeOptions(snapshot, config, settings, ledger, buildingId) {
  const building=snapshot.buildings.find(row=>row.buildingId===buildingId);
  if (snapshot.reason || !building || building.buildStartTime>0 || building.buildFinishTime>0)
    return { choices:[], recipes:[], reason:snapshot.reason || '装备厂未建成或正在施工' };
  const recipeRows=rows(config,'BuildingEquipMakeCfg');
  const ids=building.equipMaking ? [null] : [...new Set(recipeRows.filter(row=>integer(row.season,1)&&row.season<=snapshot.season)
    .map(row=>row.makeId))].filter(id=>integer(id,1));
  const choices=[], recipes=[], notes=new Set();
  const options={usage:ledger.snapshot({includeFactoryTasks:false}),keys:readForgePlanRecords(ledger,snapshot),includeMaterialBalances:true};
  const {materialReserve,universalReserve,goldReserve,dailyGoldLimit}=settings.forge;
  const goldBalance=integer(snapshot.gold)?snapshot.gold:null;
  const goldSpent=options.usage.counters?.forgeGold??0;
  const goldBudget=integer(goldSpent)&&integer(dailyGoldLimit)?Math.max(0,limitOrUnlimited(dailyGoldLimit)-goldSpent):null;
  for (const recipeId of ids) {
    // 读取包含可选的万能补足报价，执行仍需要用户在弹窗单独授权。
    const plan=planEquipmentForge(snapshot,config,manualForgeSettings(settings,buildingId,recipeId,true),options);
    let step=plan.actions.find(row=>row.kind===(recipeId?'forgeStart':'forgeClaim'));
    let reason=step?'':plan.factories[0]?.reason || plan.notes[0] || '';
    if (step && !manualForgeExactSplit(step,config,snapshot.stock)) {
      step=undefined;
      reason='相关材料有未确认的锻造占用，暂不能核实万能补足数量';
    }
    if (step) choices.push({id:recipeId?String(recipeId):'claim',recipeId,step});
    if(reason) notes.add(reason);
    if (!recipeId) continue;
    const recipe=recipeRows.find(row=>row.makeId===recipeId);
    const cost=Array.isArray(recipe.costItem)?recipe.costItem:[];
    const material=cost.find(row=>Array.isArray(row)&&typeof row[0]==='string'&&row[0]!=='GOLD');
    const gold=cost.find(row=>row?.[0]==='GOLD')?.[1];
    const quality=rows(config,'ItemCfg').find(row=>row.id===material?.[0])?.quality;
    if (!material || !integer(material[1],1) || !integer(gold,1) || !quality) continue;
    const pack=universalItems[quality];
    const balance=plan.materialBalances, available=balance?.get(material[0])??0;
    const normal= Math.min(material[1],Math.max(0,available));
    const usable=balance?Math.min(material[1],Math.max(0,available-materialReserve)):null;
    // 万能只补实际短缺。普通材料会先扣，不能用万能绕开普通材料保留量。
    const universalUsable=balance?(available-normal>=materialReserve
      ?Math.min(material[1]-normal,Math.max(0,(balance.get(pack)??0)-universalReserve)):0):null;
    const goldAfterPending=balance?.get('GOLD');
    const goldAfterReserve=Number.isSafeInteger(goldAfterPending)&&integer(goldReserve)
      ?Math.max(0,goldAfterPending-goldReserve):null;
    const goldUsable=goldBalance!==null&&goldAfterReserve!==null&&goldBudget!==null
      ?Math.min(goldAfterReserve,goldBudget):null;
    let goldReason='';
    if (goldUsable===null) goldReason='金币可用量待核对';
    else if (goldUsable<gold) {
      if (goldBudget<goldAfterReserve) goldReason='今日锻造金币预算不足';
      else if (goldBalance<gold) goldReason='金币余额不足';
      else if (goldAfterPending<gold) goldReason='扣除未确认锻造占用后金币不足';
      else goldReason='扣除保留量后金币不足';
    }
    recipes.push({id:String(recipeId),type:recipe.type,quality,icon:recipe.icon,reason,
      material:{id:material[0],need:material[1],count:snapshot.stock.get(material[0])??0,usable},gold,
      goldStatus:{balance:goldBalance,usable:goldUsable,reason:goldReason},
      universal:pack?{id:pack,count:snapshot.stock.get(pack)??0,usable:universalUsable}:null});
  }
  const autoUniversal=settings.forge.universal === true;
  const autoForge=settings.forge.enabled === true && !settings.forge.claimOnly;
  return {choices,recipes,autoUniversal,autoForge,reason:choices.length?'':([...notes].slice(0,3).join('；') || '当前没有可制作或领取的批次')};
}

export function executeManualForge(client,protocol,config,player,settings,ledger,buildingId,choice,enabled) {
  const manualSettings=manualForgeSettings(settings,buildingId,choice.recipeId,choice.step.body.universal === true);
  return runEquipmentForge(client,protocol,config,player,{getSettings:()=>manualSettings,ledger,enabled,manual:choice.step});
}

export async function runEquipmentForge(client, protocol, config, player, { getSettings, ledger, enabled = () => true, onStep, beforeAction, militarySpeedUp, manual } = {}) {
  if (!forgeEnabled(getSettings?.()) || !enabled() || active.has(client)) return { actions: [], results: [], notes: [] };
  if (!ledger?.updateKeyDetails || !ledger?.releaseCompletedKey) throw new Error('缺少持久锻造任务记录');
  active.add(client);
  const results = [], report = entry => { results.push(entry); onStep?.(entry); };
  let cleanupChecked = false;
  try {
    const read = () => readEquipmentForge(client, protocol, config, player);
    const sameRole = snapshot => client.connected && exactAutomationId(player?.playerId) === snapshot.playerId
      && exactAutomationId(player?.worldId) === snapshot.worldId;
    const snapshot = await read();
    if (!enabled() || !sameRole(snapshot)) return { actions: [], results, notes: [] };
    reconcile(snapshot, config, ledger, report);
    const planOptions = () => ({ usage:ledger.snapshot({includeFactoryTasks:false}), keys:readForgePlanRecords(ledger,snapshot,militarySpeedUp), militarySpeedUp,
      pendingDiamonds: militarySpeedUp ? ledger.pendingCounters().diamonds ?? 0 : 0 });
    const plan = planEquipmentForge(snapshot, config, getSettings(), planOptions());
    const balances = new Map(snapshot.stock);
    for (const proposed of plan.actions) {
      if (manual && manualForgeSignature(proposed)!==manualForgeSignature(manual)) continue;
      if (!enabled() || !forgeEnabled(getSettings()) || !client.connected) break;
      const settings = getSettings(), fresh = await read();
      if (!manual) for (const [id, amount] of balances) fresh.stock.set(id, Math.min(fresh.stock.get(id) ?? 0, amount));
      const reviewed = planEquipmentForge(fresh, config, settings, planOptions());
      const step = reviewed.actions.find(action => action.uniqueKey === proposed.uniqueKey && action.kind === proposed.kind &&
        (action.kind !== 'forgeClaim' || (action.makeId === proposed.makeId && action.finishTime === proposed.finishTime)) &&
        (action.kind !== 'forgeSpeed' || (action.startId === proposed.startId && action.finishTime === proposed.finishTime)) &&
        JSON.stringify(action.body) === JSON.stringify(proposed.body) && JSON.stringify(action.costs) === JSON.stringify(proposed.costs));
      if (!step || (manual && !manualForgeExactSplit(step,config,fresh.stock)) || settings !== getSettings() || !enabled() || !sameRole(fresh)) continue;
      const beforeSend = () => enabled() && sameRole(fresh) && settings === getSettings() && forgeEnabled(settings);
      if ((rejected.get(client)?.get(step.uniqueKey) ?? 0) > Date.now()) continue;
      if (beforeAction) await beforeAction(step);
      if (!beforeSend()) break;
      if (step.kind === 'forgeSpeed') {
        const { buildingId, makeId, finishTime, startId } = step;
        const [cost] = step.costs, ruby = cost.id === 'RUBY';
        const beforeSpeed = () => {
          if (!beforeSend()) return false;
          const remaining = finishTime - nowOf(client);
          return remaining > 0 && (ruby
            ? speedUpDiamondCost(config, 'equip', remaining) === cost.num
            : cost.num <= Math.ceil(remaining / 60));
        };
        if (!beforeSpeed()) continue;
        const start = ledger.keyRecord(keyOf(fresh.worldId, buildingId));
        if (start?.id !== startId || !start.confirmed || start.details?.finishTime !== finishTime) continue;
        const details = { kind:'baseSpend', worldId:fresh.worldId, playerId:fresh.playerId,
          materials:[cost.id], targets:['building:' + buildingId], evidence:{ request:speedRequest, probe:'OnWater', body:step.body },
          forgeSpeed:{ buildingId, makeId, finishTime, startId, cost, equipId:start.details.equipId, star:start.details.star,
            beforeBalance:fresh.stock.get(cost.id), beforeUids:fresh.equipment.map(row => row.uid) } };
        let ticket;
        try {
          ticket = ledger.reserve(ruby ? { diamonds:cost.num } : {}, ruby ? { diamonds:limitOrUnlimited(settings.resources.diamondDailyLimit) } : {},
            {}, { uniqueKey:step.uniqueKey, details });
        } catch (error) { report({ step, skipped:true, error:error.message }); continue; }
        let entry;
        try {
          const reply = await client.request(speedRequest, step.body, 'SpeedMakeEquipResponse', 15000, { beforeSend:beforeSpeed });
          if (typeof reply?.equipId === 'string' && reply.equipId && integer(reply.star) && sameRole(fresh)) {
            ledger.updateKeyDetails(step.uniqueKey, { ...details, forgeSpeed:{ ...details.forgeSpeed,
              receiptEquipId:reply.equipId, receiptStar:reply.star } }, { expectedActivePendingId:ticket.id });
          }
          const after = await read();
          if (sameRole(fresh) && sameRole(after) && !after.reason) reconcileForgeSpeeds(after, config, ledger);
          const confirmed = !ledger.hasKey(step.uniqueKey);
          entry = { step, ok:confirmed, sent:true, status:confirmed ? 'confirmed' : 'unknown',
            note:confirmed ? '已回读确认锻造批次与资源扣除' : '加速结果待确认，保留原批次和资源锁定' };
        } catch (error) {
          if (error.notSent || (error.prompt && error.request === speedRequest)) {
            ledger.cancel(ticket);
            if (!error.notSent) {
              const failures = rejected.get(client) ?? new Map(); rejected.set(client, failures); failures.set(step.uniqueKey, Date.now() + 300000);
            }
            entry = { step, ok:false, status:'rejected', error:error.message };
          } else entry = { step, ok:false, status:'unknown', error:'加速结果未知，保留资源锁定：' + error.message };
        }
        report(entry);
        if (entry.status === 'unknown') break;
        if (entry.ok) balances.set(cost.id, balances.get(cost.id) - cost.num);
        continue;
      }
      if (step.kind === 'forgeClaim') {
        if (!protocol.PickMadeEquipRequest || !protocol.PickMadeEquipResponse) throw new Error('当前协议缺少装备领取能力');
        const details = { kind: 'forgeClaim', worldId: fresh.worldId, playerId: fresh.playerId,
          buildingId: step.buildingId, makeId: step.makeId, finishTime: step.finishTime,
          equipId: step.equipId, star: step.star, beforeUids: fresh.equipment.map(row => row.uid), sentAt: fresh.now };
        const ticket = ledger.reserve({}, {}, {}, { uniqueKey: step.uniqueKey, details });
        if (!enabled() || settings !== getSettings() || !client.connected) { ledger.cancel(ticket); break; }
        let entry, after, product;
        try {
          const reply = await client.request('PickMadeEquipRequest', step.body, 'PickMadeEquipResponse', 15000, { beforeSend });
          if (typeof reply?.equipId === 'string' && reply.equipId && sameRole(fresh)) {
            ledger.updateKeyDetails(step.uniqueKey, { ...details, receiptEquipId: reply.equipId });
          }
          after = await read();
          if (enabled() && sameRole(fresh) && sameRole(after)) product = reconcile(after, config, ledger).get(step.uniqueKey);
          const confirmed = Boolean(product);
          entry = { step, ok: confirmed, sent: true, status: confirmed ? 'confirmed' : 'unknown',
            note: confirmed ? '服务器已确认装备领取入库' : '领取请求已发送，工厂或新装备尚未确认；停止重复领取和下单' };
        } catch (error) {
          if (error.notSent || (error.prompt && error.request === 'PickMadeEquipRequest')) {
            ledger.cancel(ticket);
            if (!error.notSent) {
              const failures = rejected.get(client) ?? new Map(); rejected.set(client, failures); failures.set(step.uniqueKey, Date.now() + 300000);
            }
            entry = { step, ok: false, status: 'rejected', error: error.message };
          } else entry = { step, ok: false, status: 'unknown', error: '领取结果未知，保留任务锁定：' + error.message };
        }
        report(entry);
        if (entry.status === 'unknown') break;
        if (entry.status === 'confirmed' && after && enabled() && settings === getSettings()) {
          cleanupChecked = true;
          const cleanup=settings.forge.claimOnly ? null : await cleanupAfterClaim(client,config,settings,ledger,'forge',()=>enabled()&&sameRole(after)&&settings===getSettings(),[product.uid]);
          if(cleanup)report({...cleanup,step:{kind:'forgeDecompose',label:cleanup.label}});
          const next = planEquipmentForge(after, config, settings, planOptions()).actions.find(row => row.kind === 'forgeStart' && row.buildingId === step.buildingId);
          if (next) plan.actions.push(next);
        }
        continue;
      }
      const details = { kind: 'forgeStart', worldId: fresh.worldId, playerId: fresh.playerId,
        buildingId: step.buildingId, makeId: step.recipeId, costs: step.costs,
        beforeFinishTime: step.beforeFinishTime, beforeUids: fresh.equipment.map(row => row.uid), sentAt: fresh.now };
      const ticket = ledger.reserve({ forgeStarts: 1, forgeGold: step.gold }, { forgeStarts: limitOrUnlimited(settings.forge.dailyLimit), forgeGold: limitOrUnlimited(settings.forge.dailyGoldLimit) }, {}, { uniqueKey: step.uniqueKey, details });
      if (!enabled() || settings !== getSettings() || !client.connected) { ledger.cancel(ticket); break; }
      let entry;
      try {
        await client.sendWatch('MakeEquipRequest', step.body, { window: 600, beforeSend });
        const after = await read();
        if (enabled() && sameRole(fresh) && sameRole(after)) reconcile(after, config, ledger, report);
        const record = ledger.keyRecord(step.uniqueKey);
        const confirmed = !record || record.confirmed;
        entry = { step, ok: confirmed, sent: true, status: confirmed ? 'confirmed' : 'unknown',
          note: confirmed ? '服务器已确认新的锻造任务' : '下单结果待确认，保留材料/金币预算并停止重复下单' };
      } catch (error) {
        if (error.notSent || (error.prompt && error.request === 'MakeEquipRequest')) {
          ledger.cancel(ticket);
          if (!error.notSent) {
            const failures = rejected.get(client) ?? new Map(); rejected.set(client, failures); failures.set(step.uniqueKey, Date.now() + 300000);
          }
          entry = { step, ok: false, status: 'rejected', error: error.message };
        } else entry = { step, ok: false, status: 'unknown', error: '锻造结果未知，保留预算：' + error.message };
      }
      report(entry);
      if (entry.status !== 'rejected') for (const cost of step.costs) balances.set(cost.id, (balances.get(cost.id) ?? 0) - cost.num);
      if (entry.status === 'unknown') break;
    }
    const latest = getSettings();
    if (!manual && !cleanupChecked && !snapshot.reason && enabled() && sameRole(snapshot) && forgeEnabled(latest)) {
      const cleanup = await reconcileCleanup(client, ledger, 'forge',
        () => enabled() && sameRole(snapshot) && latest === getSettings());
      if (cleanup) report({ ...cleanup, step: { kind: 'forgeDecompose', label: cleanup.label } });
    }
    return { ...plan, results };
  } finally { active.delete(client); }
}
