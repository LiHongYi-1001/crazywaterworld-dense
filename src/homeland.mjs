import { limitOrUnlimited } from './configured-limits.mjs';
import { createHash } from 'node:crypto';
import { exactAutomationId } from './automation-policy.mjs';
import { toNumber } from './client.mjs';
import { gameplayOpenDay, worldOpenDays } from './reward-calendar.mjs';
import { planWorkshopOrder, planWorkshopSpace, planWorkshopUnlock, sortWorkshopOrders, workshopMergeOutput, workshopReservations } from './homeland-orders.mjs';
import { confirmsWorkshopProduction, planWorkshopProduction } from './homeland-production.mjs';
import { confirmsWorkshopResource, planWorkshopSupplies } from './homeland-supplies.mjs';
import { homelandFurnitureCount, planHomelandArrangement } from './homeland-arrangement.mjs';

const COIN = '家园币';
const DAILY_SHELVES = [1, 2, 3];
const SHOP_TYPE = 15;
const requests = {
  freeStamina: ['DualCombineBuyStaminaRequest', 'DualCombineBuyStaminaResponse'],
  buyStamina: ['DualCombineBuyStaminaRequest', 'DualCombineBuyStaminaResponse'],
  freeBox: ['BuyShopProductRequest'],
  submitOrders: ['DualCombineSubmitOrderRequest'],
  takeWarehouse: ['DualCombineTakeFromWarehouseRequest', 'DualCombineTakeFromWarehouseResponse'],
  warehouseBuffer: ['DualCombinePutToWarehouseRequest', 'DualCombinePutToWarehouseResponse'],
  mergeOrders: ['DualCombineMoveRequest', 'DualCombineMoveResponse'],
  produceOrders: ['DualCombineProduceRequest', 'DualCombineProduceResponse'],
  openSupplies: ['DualCombineProduceRequest', 'DualCombineProduceResponse'],
  mergeSupplies: ['DualCombineMoveRequest', 'DualCombineMoveResponse'],
  useSupplies: ['DualCombineUsePieceRequest', 'DualCombineUsePieceResponse'],
  takeRewards: ['DualCombineTakeFromChestRequest'],
  upgrade: ['HomelandLevelUpRequest'],
  unlockFloors: ['HomelandUnlockRequest'],
  clean: ['HomelandFinishTaskRequest'],
  tech: ['HomelandTechUpRequest'],
  settleHeroes: ['HomelandPutHeroRequest'],
  decorate: ['HomelandPutRequest', 'HomelandPutResponse'],
  buyDecorations: ['HomelandShopBuyRequest'],
};
const arrangementKinds = ['settleHeroes','decorate','buyDecorations'];
const defaultCoinPriority = ['clean','tech','upgrade','buyDecorations'];
function homelandCoinOrder(order = defaultCoinPriority) {
  return order.includes('buyDecorations') ? order : [...order, 'buyDecorations'];
}
const tables = {
  levels: ['HomelandLevelCfg', 'level'],
  floors: ['HomelandFloorCfg', 'floor'],
  cleaning: ['HomelandCleanTaskCfg', 'id'],
  technology: ['HomelandTechCfg', 'level'],
  pieces: ['DualCombinePieceCfg', 'pieceId'],
  shelves: ['DualCombineShopItemCfg', 'shelfId'],
};
const reads = [
  ['home', 'Homeland'], ['workshop', 'DualCombineInfo'], ['shop', 'ShopInfo'],
  ['spent', 'CounterInfo'], ['coins', 'AllItem'], ['stamina', 'AllResource'],
];
const catalogs = new WeakMap();
const intervals = new WeakMap();
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const clock = client => Math.floor((Date.now() + (client.serverClockOffsetMs ?? 0)) / 1000);
const day = seconds => Math.floor((seconds + 28800) / 86400);
const actorRole = player => [exactAutomationId(player?.worldId), exactAutomationId(player?.playerId)];
const scopeOf = actor => actor.every(Boolean) ? 'homeland:' + actor.join(':') + ':' : null;
const whole = (value, minimum = 0) => Number.isSafeInteger(value) && value >= minimum;
const id = value => typeof value === 'string' && value.length > 0;
const coinCost = pair => Array.isArray(pair) && pair[0] === COIN && whole(pair[1], 1);
const notSent = message => Object.assign(Error(message), { notSent: true });
const rows = (config, key) => config?.tables?.[key]?.data ?? [];
const labelPiece = (catalog, pieceId) => catalog.pieces.get(pieceId)?.name || pieceId;

function staminaPurchaseRules(config) {
  const params = rows(config, 'DualCombineParamCfg'), prices = rows(config, 'DualCombineStaminaBuyCfg');
  if (!Array.isArray(params) || !Array.isArray(prices)) return null;
  const amounts = params.filter(row => row?.paramName === '二合体力单次购买量');
  const tiers = [...prices].sort((a, b) => a?.buyCount - b?.buyCount);
  const amount = amounts[0]?.paramValue;
  if (amounts.length !== 1 || !whole(amount, 1) || !tiers.length || tiers.some((row, index) =>
    row?.buyCount !== index + 1 || !Array.isArray(row.price) || row.price[0] !== 'RUBY' || !whole(row.price[1], 1))) return null;
  return { amount, prices:tiers.map(row => row.price[1]) };
}

function list(value, label) {
  if (!Array.isArray(value)) throw Error(label + '未完整同步');
  return value;
}

function number(value, label, minimum = 0) {
  const result = value == null ? NaN : toNumber(value);
  if (!whole(result, minimum)) throw Error(label + '未完整同步');
  return result;
}

export function homelandResourceStatus(config) {
  if (!config || typeof config !== 'object') return { reason: '家园配置尚未同步，请更新成套资源' };
  if (catalogs.has(config)) return catalogs.get(config);
  let reason = '';
  const catalog = {};
  for (const [name, [table, key]] of Object.entries(tables)) {
    const data = rows(config, table);
    if (!Array.isArray(data) || data.length === 0) {
      reason = '家园配置尚未同步，请更新成套资源';
      break;
    }
    const index = new Map(data.map(row => [row?.[key], row]));
    if (index.size !== data.length || [...index.keys()].some(value => key === 'pieceId' ? !id(value) : !whole(value, 1))) {
      reason = '家园配置表校验失败，请更新成套资源';
      break;
    }
    catalog[name] = index;
  }
  const level = rows(config, 'ModuleOpenCfg').find(row => row.moduleId === '家园')?.playerLevel;
  if (!reason && (!whole(level, 1) || [...catalog.levels.values()].some(row => !whole(row.cost) || !whole(row.playerLevel, 1)
      || row.desc1 && !whole(row.levelProgress, 1) || row.desc3 && !whole(row.totalScore, 1)
      || row.desc2 && !(Array.isArray(row.heroStar) && row.heroStar.length === 2 && row.heroStar.every(n => whole(n, 1))))
      || [...catalog.floors.values()].some(row => !whole(row.unlockLevel, 1) || !catalog.levels.has(row.unlockLevel)
        || !Array.isArray(row.taskIds) || row.taskIds.some(taskId => !catalog.cleaning.has(taskId)))
      || [...catalog.cleaning.values()].some(row => !coinCost(row.cost))
      || [...catalog.technology.values()].some(row => !coinCost(row.unlockCost) || !catalog.levels.has(row.homelandLevel))
      || [...catalog.pieces.values()].some(row => !whole(row.level, 1) || !id(row.type))
      || DAILY_SHELVES.some(shelf => !catalog.shelves.has(shelf)))) reason = '家园配置表校验失败，请更新成套资源';
  catalog.producers = rows(config, 'DualCombineProduceCfg');
  catalog.drops = rows(config, 'DualCombineProduceLibCfg');
  catalog.furniture = rows(config, 'HomelandFurnitureCfg');
  catalog.furnitureOffers = rows(config, 'HomelandShopCfg');
  catalog.staminaPurchase = staminaPurchaseRules(config);
  const result = reason ? { reason } : { catalog, level };
  catalogs.set(config, result);
  return result;
}

function workshopView(reply) {
  const pieceView = piece => {
    if (!id(piece?.pieceCfgId)) throw Error('工坊棋子数据未完整同步');
    const produceCdTs = toNumber(piece.produceCdTs ?? 0);
    return { id: piece.pieceCfgId, uid: number(piece.uid, '工坊棋子编号', 1),
      ...(Object.hasOwn(piece,'produceLeft') ? { produceLeft:Number.isSafeInteger(piece.produceLeft) ? piece.produceLeft : null,
        produceCdTs:whole(produceCdTs) ? produceCdTs : null } : {}) };
  };
  const cells = list(reply.cells, '工坊棋盘').map(row => {
    if (![0, 1, 2].includes(row.state)) throw Error('工坊棋盘格状态未完整同步');
    return { cellId: number(row.cellId, '工坊棋盘格'), state: row.state, piece: row.piece ? pieceView(row.piece) : null };
  }).sort((a, b) => a.cellId - b.cellId);
  const warehouse = reply.warehouse ? list(reply.warehouse.pieces, '工坊仓库').map(pieceView).sort((a, b) => a.uid - b.uid) : [];
  const warehouseCapacity = whole(reply.warehouse?.warehouseCap, Math.max(1, warehouse.length)) ? reply.warehouse.warehouseCap : null;
  const uids = [...cells.flatMap(cell => cell.piece ? [cell.piece.uid] : []), ...warehouse.map(piece => piece.uid)];
  if (new Set(cells.map(cell => cell.cellId)).size !== cells.length || new Set(uids).size !== uids.length) throw Error('工坊棋子或格子重复');
  const orders = list(reply.orders, '工坊订单').map(row => {
    const amounts = new Map();
    for (const need of list(row.reqs, '工坊订单需求')) {
      if (!id(need.pieceCfgId)) throw Error('订单棋子编号无效');
      amounts.set(need.pieceCfgId, (amounts.get(need.pieceCfgId) ?? 0) + number(need.count, '订单所需数量', 1));
    }
    if (!amounts.size) throw Error('工坊订单缺少需求');
    const requirements = [...amounts].sort(([a], [b]) => a.localeCompare(b)).map(([id, count]) => ({ id, count }));
    const slot = number(row.slot, '订单槽位'), expiresAt = number(row.expireTs ?? 0, '订单到期时间');
    return { slot, expiresAt, limited: row.orderType === 1, requirements,
      identity: digest([slot, number(row.orderId, '订单编号'), row.kind ?? 0, row.orderType ?? 0, expiresAt, requirements]) };
  });
  if (new Set(orders.map(order => order.slot)).size !== orders.length) throw Error('工坊订单槽位重复');
  const free = cells.length ? cells.filter(row => row.state === 2 && !row.piece).length : null;
  const boughtStamina = reply.buyStaminaTimes ?? 0;
  return { cells, free, warehouse, warehouseKnown:!!reply.warehouse, warehouseCapacity, orders,
    freeAt: number(reply.lastFreeStaminaTime ?? 0, '免费体力领取时间'),
    boughtStamina: whole(boughtStamina) ? boughtStamina : null,
    chestCount: number(reply.chestCount ?? 0, '工坊奖品数量'),
    newestPieceCfgId: typeof reply.newestPieceCfgId === 'string' ? reply.newestPieceCfgId : '' };
}

function selectAmount(values, matches, field) {
  const selected = values.filter(matches);
  if (selected.length > 1) throw Error(field + '数量记录重复');
  return selected.length ? number(selected[0][field], '数量') : 0;
}

function shopView(reply) {
  const shelves = list(reply.product, '工坊商店').filter(row => DAILY_SHELVES.includes(row.id));
  if (new Set(shelves.map(row => row.id)).size !== shelves.length) throw Error('工坊商店货架重复');
  return shelves.flatMap(row => {
    const price = row.price;
    // 协议解析出的 null 是无价格。缺失字段或不完整的报价不参与领用。
    if (!row.asset?.id || price !== null && !(price && price.num != null && toNumber(price.num) === 0)
        || !whole(row.limitBuyTimes, 1) || !whole(row.buyTimes)) return [];
    return [{ id: row.id, bought: row.buyTimes, limit: row.limitBuyTimes, asset: row.asset.id }];
  });
}

function createContext(client, config, options) {
  const { player, ledger } = options;
  const epoch = client.connectionEpoch;
  const actor = actorRole(player);
  const scope = scopeOf(actor);
  const current = () => client.connected !== false && client.connectionEpoch === epoch && (!options.enabled || options.enabled())
    && actorRole(options.getPlayer ? options.getPlayer() : player).every((value, index) => value === actor[index]);
  const configState = homelandResourceStatus(config);
  const minDay = gameplayOpenDay(config, player, '家园');
  const worldDay = worldOpenDays(player, clock(client));
  const reason = configState.reason
    || (reads.some(([, topic]) => !client.protocol?.[topic + 'Request'] || !client.protocol?.[topic + 'Response']) ? '当前协议尚不支持家园' : '')
    || (!scope || !whole(player?.level, 1) ? '等待家园开放条件和角色状态同步' : '')
    || (player?.level < configState.level ? '家园需要角色 ' + configState.level + ' 级' : '')
    || (worldDay !== null && worldDay < minDay ? '家园在本赛季第 ' + minDay + ' 天开放' : '');
  return { client, player, ledger, scope, current, reason, catalog: configState.catalog,
    settings: () => options.getSettings?.() ?? options.settings, workshopCache: new Map() };
}

async function readParts(context, previous, keys) {
  const { client } = context;
  const result = { ...previous };
  async function read(topic, body = {}) {
    if (!context.current()) throw notSent('账号连接已变化，请重新读取家园');
    const reply = await client.request(topic + 'Request', body, topic + 'Response', 6500);
    if (!context.current()) throw notSent('账号连接已变化，请重新读取家园');
    if (!reply || typeof reply !== 'object') throw Error('家园状态未完整同步');
    return reply;
  }
  function apply(key, reply) {
    if (key === 'home') {
      result.home = {
        level: number(reply.level, '家园等级'), floor: number(reply.floor, '已开放楼层'),
        tech: number(reply.techLevel, '科技等级'), cleaned: list(reply.task, '打扫任务').map(task => number(task, '打扫任务编号', 1)),
        ornas: list(reply.orna, '家具'), residents: Array.isArray(reply.hero) ? reply.hero : null,
        feat: number(reply.feat, '家园功勋'),
      };
    } else if (key === 'workshop') result.workshop = workshopView(reply);
    else if (key === 'shop') result.shop = shopView(reply);
    else if (key === 'spent') result.spent = selectAmount(list(reply.counters, '累计消费'), row => row.type === 'HOMELAND_COIN', 'num');
    else if (key === 'coins') {
      result.items = list(reply.items, '家园币库存');
      result.coins = selectAmount(result.items, row => row.itemId === COIN, 'num');
    }
    else if (key === 'stamina') {
      const resources = list(reply.list, '工坊体力');
      result.stamina = selectAmount(resources, row => row.res === 8, 'amount');
      const rubies = resources.filter(row => row.res === 4), amount = toNumber(rubies[0]?.amount);
      result.diamonds = rubies.length === 1 && rubies[0].amount != null && whole(amount) ? amount : null;
    }
    else if (key === 'heroes') result.heroes = Array.isArray(reply?.heroes) ? reply.heroes : null;
    else if (key === 'decorShop') result.decorShop = Array.isArray(reply?.product) ? reply.product : null;
  }
  async function readGroup(parts) {
    const replies = await Promise.allSettled(parts.map(([key, topic]) => read(topic, key === 'shop' ? {type:SHOP_TYPE} : {})));
    const failure = replies.find((reply,index) => reply.status === 'rejected' && (!parts[index][2] || reply.reason?.notSent));
    if (failure) throw failure.reason;
    replies.forEach((reply,index) => apply(parts[index][0],reply.value ?? null));
  }
  if (keys.includes('home')) apply('home',await read('Homeland'));
  if (result.home?.level !== 0) {
    const progress = reads.filter(([key]) => keys.includes(key) && !['home','coins','stamina'].includes(key));
    const next = context.catalog.levels.get(result.home.level + 1);
    const pref = context.settings()?.homeland;
    const needStars = (keys.includes('home') || keys.includes('heroes')) && !!next?.desc2;
    const needResidents = pref?.settleHeroes && (keys.includes('heroes') || !previous.home && keys.includes('home'));
    if (needStars || needResidents && client.protocol.AllHeroRequest && client.protocol.AllHeroResponse) {
      progress.push(['heroes','AllHero',!needStars]);
    }
    if ((keys.includes('decorShop') || !previous.home && pref?.decorate && pref.buyDecorations)
      && client.protocol.HomelandShopRequest && client.protocol.HomelandShopResponse) progress.push(['decorShop','HomelandShop',true]);
    await readGroup(progress);
    await readGroup(reads.filter(([key])=>keys.includes(key)&&['coins','stamina'].includes(key)));
  }
  result.now = clock(client);
  return result;
}

function confirmed(expected, state) {
  if (expected.cost && state.coins !== expected.coins - expected.cost) return false;
  const workshop = state.workshop;
  switch (expected.kind) {
    case 'freeStamina': return workshop?.freeAt > 0 && day(workshop.freeAt) === expected.day;
    case 'buyStamina': return day(state.now) === expected.day && workshop?.boughtStamina === expected.bought + 1
      && state.diamonds === expected.diamondsBefore - expected.diamondCost
      && (expected.receipt === true || state.stamina >= expected.staminaBefore + expected.staminaGain);
    case 'produceOrders': return confirmsWorkshopProduction(expected, workshop, state.stamina);
    case 'openSupplies': return confirmsWorkshopProduction(expected, workshop, state.stamina);
    case 'useSupplies': return confirmsWorkshopResource(expected, workshop, state[expected.reward.resource]);
    case 'takeRewards': return workshop?.chestCount === expected.chestBefore - 1
      && confirmsWorkshopProduction(expected, workshop, state.stamina);
    case 'freeBox': return day(state.now) === expected.day && state.shop?.some(row =>
      row.id === expected.shelf && row.asset === expected.asset && row.bought === expected.bought + 1);
    case 'upgrade': return state.home?.level === expected.target;
    case 'unlockFloors': return state.home?.floor === expected.target;
    case 'clean': return state.home?.cleaned.includes(expected.target);
    case 'tech': return state.home?.tech === expected.target && state.spent === expected.spent + expected.cost;
    case 'settleHeroes': return state.home?.residents?.length === expected.previous + 1
      && state.home.residents.some(row => row.heroId === expected.heroId && row.floor === expected.floor);
    case 'decorate': return state.home?.ornas.length === expected.previous + 1
      && state.home.ornas.some(row => row.ornaId === expected.ornaId && row.floor === expected.floor && row.pos === expected.pos);
    case 'buyDecorations': return homelandFurnitureCount(state.items, expected.itemId) === expected.owned + 1
      && state.spent === expected.spent + expected.cost;
  }
  if (!workshop?.cells.length) return false;
  const cell = cellId => workshop.cells.find(row => row.cellId === cellId);
  const current = new Map([...workshop.cells.filter(row => row.piece).map(row => [row.piece.uid, row.piece]),
    ...workshop.warehouse.map(piece => [piece.uid, piece])]);
  const source = cell(expected.source);
  if (expected.kind === 'takeWarehouse') return !workshop.warehouse.some(piece => piece.uid === expected.uid)
    && workshop.cells.some(row => row.state === 2 && row.piece?.uid === expected.uid && row.piece.id === expected.pieceId);
  if (expected.kind === 'warehouseBuffer') return source?.state === 2 && !source.piece
    && workshop.warehouse.some(piece => piece.uid === expected.uid && piece.id === expected.pieceId);
  if (expected.kind === 'mergeOrders' || expected.kind === 'mergeSupplies') {
    const target = cell(expected.destination);
    return source?.state === 2 && !source.piece && target?.state === 2 && target.piece?.id === expected.nextId
      && [expected.uid, expected.otherUid].every(uid => !current.has(uid) || uid === target.piece.uid);
  }
  if (expected.kind === 'submitOrders') return !workshop.orders.some(order => order.identity === expected.order)
    && expected.ingredients.every(({ count, uids }) => uids.filter(uid => !current.has(uid)).length === count);
  return false;
}

const pastDailyAction = (expected, state) => ['freeStamina', 'freeBox', 'buyStamina'].includes(expected.kind)
  && whole(expected.day) && expected.day < day(state.now);

function pendingRecords(context, records = context.ledger?.keyRecords({prefixes:[context.scope],pendingOnly:true}) ?? {}) {
  return Object.entries(records).filter(([key, record]) =>
    key.startsWith(context.scope) && !record.confirmed && !record.expired && record.details?.kind === 'homeland');
}

function settlePending(context, state) {
  for (const [key, record] of pendingRecords(context)) {
    const expected = record.details.expected;
    if (confirmed(expected, state)) context.ledger.resolveKey(key, true, resolvedWorkshopDetails(record.details, state), { expectedPendingId: record.id });
    else if (pastDailyAction(expected, state)) context.ledger.archiveHomelandDaily(key, record.id, day(state.now));
  }
}

function workshopSpaceStamp(workshop, action = {}) {
  const movingUid = action.kind === 'takeWarehouse' ? action.uid : null;
  return digest([
    workshop.cells.map(({ cellId, state, piece }) => [
      cellId, state, !piece || cellId === action.source || cellId === action.destination || piece.uid === movingUid
        ? null : [piece.uid, piece.id],
    ]),
    workshop.warehouse.filter(piece => piece.uid !== movingUid).map(piece => [piece.uid, piece.id]),
    workshop.warehouseCapacity, workshop.orders.map(order => order.identity).sort(),
  ]);
}

function rewardSpaceStamp(workshop, action) {
  return digest([workshop.chestCount, workshop.newestPieceCfgId, workshopSpaceStamp(workshop, action)]);
}

function confirmsRewardSpaceStep(workshop, expected) {
  const { before, from = 1 } = expected.rewardSpace;
  return workshop.free === from + 1 && before === rewardSpaceStamp(workshop, expected);
}

function resolvedWorkshopDetails(details, state) {
  if (details.expected.kind === 'buyStamina')
    return { ...details, observed:true, observedDiamondDebit:details.expected.diamondCost };
  const space = details.expected.spaceRecovery;
  if (space) {
    const after = !space.finished && space.unchanged === workshopSpaceStamp(state.workshop, details.expected)
      ? workshopSpaceStamp(state.workshop) : null;
    return { ...details, expected:{ ...details.expected, spaceRecovery:{ pair:space.pair, after } } };
  }
  const rewardSpace = details.expected.rewardSpace;
  if (rewardSpace) {
    const { workshop } = state;
    const after = confirmsRewardSpaceStep(workshop, details.expected) ? rewardSpaceStamp(workshop) : null;
    const { board, storage, ...expected } = details.expected;
    return { ...details, expected:{ ...expected, rewardSpace:{ after } } };
  }
  if (!['produceOrders','openSupplies','takeRewards','useSupplies'].includes(details.expected.kind)) return undefined;
  const { board, storage, ...expected } = details.expected;
  return { ...details, expected };
}

function permits(settings, action) {
  const pref = settings?.homeland;
  if (!settings?.loop?.world || !pref?.enabled) return false;
  const { kind, expected } = action;
  if (expected.forSupply) return pref.useSupplies && (!expected.requiresMerge || pref.mergeOrders)
    && (kind !== 'takeWarehouse' || pref.takeWarehouse);
  if (arrangementKinds.includes(kind)) return arrangementEnabled(pref, kind);
  if (expected.forProducer && !pref.buildProducers) return false;
  if (expected.forProduction && (!pref.submitOrders || !pref.mergeOrders || !pref.produceOrders)) return false;
  if (kind === 'takeWarehouse' || kind === 'mergeOrders' || kind === 'warehouseBuffer') {
    return pref.submitOrders && pref[kind] && (!expected.requiresMerge || pref.mergeOrders)
      && (kind !== 'warehouseBuffer' || pref.takeWarehouse && pref.mergeOrders);
  }
  return pref[kind] === true && (kind !== 'upgrade' || expected.target <= pref.targetLevel)
    && (kind !== 'tech' || expected.target <= pref.targetTech);
}

function arrangementEnabled(pref, kind) {
  return pref[kind] === true && (kind !== 'buyDecorations' || pref.decorate === true);
}

function supplyGuidance(supply, workshop, catalog, pending) {
  const { free } = workshop;
  if (supply.clearance) {
    const steps = pending ? [] : supply.clearance.map((step, index) => {
      const name = labelPiece(catalog, step.source.piece.id);
      const label = step.target ? '将格位 ' + step.source.cellId + ' 和 ' + step.target.cellId + ' 的' + name
        + '合成' + labelPiece(catalog, step.nextId) : '领取格位 ' + step.source.cellId + ' 的' + name;
      return { label, freeAfter:free + index + 1 };
    });
    const missing = 2 - free - steps.length;
    const note = pending ? '前次家园操作待确认，暂缓腾位'
      : missing ? '仍缺 ' + missing + ' 格，未找到能保留订单材料的后续步骤'
      : supply.reason || '按格位操作，每步完成后刷新核对空位。';
    return { summary:'棋盘剩余 ' + free + ' 格，奖励区需要 2 格', steps, note };
  }
  if (!pending && supply.next?.kind === 'takeRewards') {
    return { summary:'棋盘剩余 ' + free + ' 格，可领取奖励区的' + labelPiece(catalog, supply.next.pieceId) };
  }
}

function nextHomelandAction(actions, focus, rewardSpaceStage, coinPriority) {
  const available = actions.filter(action => !action.reason);
  const order = focus ? available.find(action => action.expected.order === focus.identity)
    ?? available.find(action => action.kind === 'submitOrders') : available.find(action => action.expected.order);
  const reward = rewardSpaceStage === 'claim' ? available.find(action => action.kind === 'takeRewards')
    : rewardSpaceStage === 'clear' ? available.find(action => action.expected.rewardSpace) : undefined;
  const fallback = available.find(action => !action.expected.order);
  const orderByCoins = homelandCoinOrder(coinPriority);
  const growth = orderByCoins.includes(fallback?.kind)
    ? orderByCoins.map(kind=>available.find(action=>action.kind===kind)).find(Boolean) : fallback;
  return reward
    ?? available.find(action => action.kind === 'freeStamina')
    ?? available.find(action => action.kind === 'freeBox')
    ?? (order?.kind === 'submitOrders' ? order : available.find(action => action.expected.unlock?.immediate))
    ?? order ?? available.find(action => action.expected.unlock)
    ?? available.find(action => action.expected.forSupply)
    ?? available.find(action => action.expected.spaceRecovery)
    ?? growth;
}

function buildPlan(context, state, automatic) {
  const { ledger } = context;
  const plan = view => buildPlanInView(context, state, automatic, view);
  return ledger?.withReadView ? ledger.withReadView(plan) : plan(ledger);
}

function buildPlanInView(context, state, automatic, ledger) {
  const { client, catalog } = context;
  const settings = context.settings(), pref = settings?.homeland ?? {};
  const { home, workshop } = state;
  if (!home.level) return { available: false, reason: '请先在游戏内完成家园开启引导', actions: [] };
  const unresolved = pendingRecords(context, ledger?.keyRecords({prefixes:[context.scope],pendingOnly:true}) ?? {});
  const pending = unresolved.filter(([, record]) =>
    !confirmed(record.details.expected, state) && !pastDailyAction(record.details.expected, state));
  const continuations = new Map();
  let spaceResume, rewardSpaceStage;
  const spaceStamp = workshopSpaceStamp(workshop);
  const rewardStamp = workshop.chestCount > 0 && workshop.free > 0 ? rewardSpaceStamp(workshop) : undefined;
  const continuation = ledger?.keyRecords({homelandContinuation:{
    prefix:context.scope, orderIds:workshop.orders.map(order => order.identity), spaceStamp, rewardStamp,
  }}) ?? {};
  for (const [key, record] of Object.entries(continuation)) {
    const evidence = record.details?.expected;
    if (!key.startsWith(context.scope) || record.expired || !evidence) continue;
    const space = evidence.spaceRecovery;
    if (!spaceResume && space) {
      // 续接已确认的腾位，或在只读预览中识别刚回读确认的未决动作。
      if (record.confirmed ? space.after && space.after === spaceStamp
        : !space.finished && confirmed(evidence, state) && space.unchanged === workshopSpaceStamp(workshop, evidence))
        spaceResume = space;
    }
    const rewardSpace = evidence.rewardSpace;
    if (!rewardSpaceStage && rewardSpace && rewardStamp !== undefined) {
      const continued = record.confirmed ? rewardSpace.after && rewardSpace.after === rewardStamp
        : confirmed(evidence, state) && confirmsRewardSpaceStep(workshop, evidence);
      if (continued) rewardSpaceStage = workshop.free >= 2 ? 'claim' : 'clear';
    }
    if (!evidence.order || !record.confirmed && !confirmed(evidence, state)) continue;
    if (evidence.kind === 'submitOrders' || Array.isArray(evidence.retained)) continuations.delete(evidence.order);
    if (evidence.kind !== 'submitOrders' && Array.isArray(evidence.retained)) continuations.set(evidence.order, evidence.retained);
  }
  const counters = ledger?.snapshot({includeFactoryTasks:false}).counters ?? {};
  const spentToday = counters.homelandCoins ?? 0, staminaUsed = counters.homelandStamina ?? 0;
  const actions = [];
  function add(kind, title, body, evidence, reason = '', cost = 0, signature = evidence) {
    const expected = { kind, ...evidence, ...(cost ? { cost, coins: state.coins } : {}) };
    const key = context.scope + digest([kind, signature]);
    if (pending.length) reason = '前次家园操作待确认，暂缓后续动作';
    else if (ledger?.hasKey(key)) reason = '该状态已处理，等待游戏同步';
    else if (requests[kind].some(message => !client.protocol?.[message])) reason = '当前协议不支持此动作';
    else if (cost && (state.coins - cost < (pref.keepCoins ?? 0) || spentToday + cost > (limitOrUnlimited(pref.dailyCoinLimit) ?? 0))) {
      reason = state.coins - cost < (pref.keepCoins ?? 0) ? '家园币不足或低于保留量' : '今日家园币预算不足';
    }
    const token = digest([key, body, expected]);
    actions.push({ kind, title, cost, staminaCost:expected.staminaCost ?? 0, reason, token, key, body, expected });
    return token;
  }
  const today = day(state.now);
  let staminaPurchase;
  if (!automatic) {
    const rules = catalog.staminaPurchase, bought = workshop.boughtStamina;
    const limit = rules?.prices.length ?? null;
    staminaPurchase = { bought, limit, balance:state.diamonds, reason:'工坊体力购买配置未同步' };
    if (rules) {
      if (!workshop.cells.length || !whole(bought)) staminaPurchase.reason = '工坊购买次数未同步';
      else if (bought >= limit) staminaPurchase.reason = '今日钻石购买次数已用完';
      else {
        const diamondCost = rules.prices[bought], staminaGain = rules.amount;
        const settledDiamonds = unresolved.reduce((total, pair) => {
          const expected = pair[1].details.expected;
          return total + (expected.kind === 'buyStamina' && !pending.includes(pair) ? expected.diamondCost : 0);
        }, 0);
        const pendingDiamonds = Math.max(0, (ledger?.pendingCounters().diamonds ?? 0) - settledDiamonds);
        const used = counters.diamonds ?? 0;
        const { allowDiamonds, diamondDailyLimit, diamondThreshold } = settings?.resources ?? {};
        const reason = !ledger || ![state.diamonds, pendingDiamonds, used, diamondDailyLimit, diamondThreshold].every(n => whole(n))
          ? '钻石余额或额度未同步'
          : allowDiamonds !== true ? '全局钻石权限未开启'
          : used + diamondCost > limitOrUnlimited(diamondDailyLimit) ? '超过今日钻石使用额度'
          : state.diamonds - pendingDiamonds - diamondCost < diamondThreshold ? '钻石不足或低于保留量' : '';
        const token = add('buyStamina', '购买工坊体力', { isDailyFree:false },
          { day:today, bought, diamondCost, staminaGain }, reason, 0, [today, bought]);
        staminaPurchase = { ...staminaPurchase, diamondCost, staminaGain, token, reason:actions.at(-1).reason };
      }
    }
  }
  const freeStamina = workshop.freeAt > 0 && day(workshop.freeAt) === today;
  if (!freeStamina) add('freeStamina', '领取每日免费工坊体力', { isDailyFree: true }, { day: today },
    workshop.cells.length ? '' : '工坊状态尚未同步');
  for (const shelf of state.shop) if (shelf.bought < shelf.limit) add('freeBox', '领取免费工坊宝箱', { type: SHOP_TYPE, id: shelf.id, num: 1 },
    { day: today, shelf: shelf.id, asset: shelf.asset, bought: shelf.bought }, workshop.cells.length ? '' : '工坊状态尚未同步');
  const { orders, cells, warehouse } = workshop;
  const activeOrders = sortWorkshopOrders(orders.filter(order => order.expiresAt === 0 || order.expiresAt > state.now));
  const activeIdentities = new Set(activeOrders.map(order => order.identity));
  const focusId = pref.submitOrders && pref.enabled && settings.loop?.world
    ? [...continuations.keys()].findLast(id => activeIdentities.has(id)) : null;
  const focus = automatic ? activeOrders.find(order => order.identity === focusId) : null;
  const protectedPieces = new Set(focus?.requirements.map(row => row.id));
  if (focus) for (const piece of [...catalog.pieces.values()].sort((a,b) => b.level - a.level)) {
    if (protectedPieces.has(piece.nextId) && workshopMergeOutput(catalog.pieces, piece)) protectedPieces.add(piece.pieceId);
  }
  const continuedReservation = focus ? { slot:focus.slot, retained:continuations.get(focusId), protectedPieces } : null;
  const allocations = workshopReservations(activeOrders, cells, continuedReservation);
  const allowTake = !automatic || Boolean(pref.takeWarehouse);
  const allowMerge = !automatic || Boolean(pref.mergeOrders);
  const allowBuffer = Boolean(pref.warehouseBuffer && pref.takeWarehouse);
  const views = sortWorkshopOrders(orders).map(order => {
    const previous = focus ? null : continuations.get(order.identity);
    const reserved = previous ? workshopReservations(activeOrders, cells, { slot:order.slot, retained:previous }) : allocations;
    const needs = order.requirements.map(need => ({ ...need, name: labelPiece(catalog, need.id),
      board: cells.filter(row => row.state === 2 && row.piece?.id === need.id).length,
      reserved: reserved.get(order.slot)?.get(need.id) ?? 0,
      warehouse: warehouse.filter(piece => piece.id === need.id).length }));
    const view = { slot: order.slot, limited: order.limited, expiresAt: order.expiresAt, needs, focused:order.identity === focusId };
    if (order.expiresAt > 0 && order.expiresAt <= state.now) return { ...view, reason: '订单已到期，等待刷新' };
    if (!cells.length) return { ...view, reason: '工坊棋盘尚未同步' };
    const ready = needs.every(row => row.reserved >= row.count);
    const orderProof = { order: order.identity, slot: order.slot, expiresAt: order.expiresAt };
    if (ready) {
      const ingredients = needs.map(({ id, count }) => ({ count, uids: cells.filter(row => row.state === 2 && row.piece?.id === id)
        .map(row => row.piece.uid).sort((a, b) => a - b) }));
      view.token = add('submitOrders', '提交工坊订单 ' + (order.slot + 1), { slot: order.slot }, { ...orderProof, ingredients });
      return { ...view, status: 'ready', steps: 0 };
    }
    if (pending.length || automatic && !pref.submitOrders) return view;
    if (focus && order !== focus) return { ...view, reason:'正在为订单 ' + (focus.slot + 1) + ' 备料' };
    // 本单已经产出的中间棋子继续留给本单，其他订单开工前预留的成品仍受保护。
    const retained = activeOrders.filter(row => row.slot !== order.slot).map(row => [row.identity,
      [...(reserved.get(row.slot) ?? [])].filter(([, count]) => count > 0)]);
    const cacheKey = digest([order.identity, cells, warehouse, workshop.warehouseCapacity, retained, allowTake, allowMerge, allowBuffer]);
    let recipe = context.workshopCache.get(cacheKey);
    if (!recipe) {
      recipe = planWorkshopOrder(order, workshop, catalog.pieces, reserved,
        { take: allowTake, merge: allowMerge, buffer: allowBuffer });
      context.workshopCache.set(cacheKey, recipe);
    }
    const forProduction = recipe.status === 'blocked' && allowMerge;
    const production = forProduction ? planWorkshopProduction(order, workshop, catalog, reserved, {
      take:allowTake, buffer:allowBuffer && allowTake, build:!automatic || !!pref.buildProducers,
      orders:activeOrders,
      now:state.now, used:staminaUsed, stamina:state.stamina,
      limit:limitOrUnlimited(pref.dailyStaminaLimit) ?? 0, keep:pref.keepStamina ?? 0,
    }) : null;
    const summary = production ? { status:'production', reason:production.reason, productionNeeds:production.shortages?.map(row => ({
      ...row, name:labelPiece(catalog,row.id),
    })) } : recipe;
    Object.assign(view, summary);
    delete view.next;
    const next = production ? production.next : recipe.next;
    if (production && !client.protocol?.DualCombineProduceRequest) return { ...view, reason:'当前协议不支持生产原料' };
    if (production && automatic && !pref.produceOrders) return { ...view, reason:'按订单生产原料未开启' };
    if (!next) return view;
    orderProof.retained = retained;
    if (forProduction) orderProof.forProduction = true;
    if (next.forProducer) orderProof.forProducer = true;
    if (next.kind === 'takeWarehouse') {
      const { piece } = next;
      const direct = needs.some(row => row.id === piece.id && row.reserved < row.count);
      view.token = add(next.kind, '从仓库取出' + labelPiece(catalog, piece.id), { pieceUid: piece.uid },
        { ...orderProof, uid: piece.uid, pieceId: piece.id, requiresMerge: !direct }, '', 0, [order.identity, piece.uid, cacheKey]);
    } else if (next.kind === 'warehouseBuffer') {
      const { source } = next;
      view.token = add(next.kind, '暂存' + labelPiece(catalog, source.piece.id) + '到仓库', { cellId: source.cellId },
        { ...orderProof, source: source.cellId, uid: source.piece.uid, pieceId: source.piece.id, requiresMerge: true }, '', 0,
        [order.identity, source.piece.uid, cacheKey]);
    } else if (next.kind === 'produceOrders') {
      const { source, staminaCost, finite, cooldown, outputs } = next;
      const evidence = { ...orderProof, day:today, source:source.cellId, uid:source.piece.uid, left:source.piece.produceLeft,
        staminaBefore:state.stamina, staminaCost, finite, cooldown, outputs, board:cells, storage:warehouse };
      view.token = add(next.kind, '使用' + labelPiece(catalog,source.piece.id) + '生产', {cellId:source.cellId},
        evidence, '', 0, [order.identity, source.piece.uid, cacheKey, today, counters.homelandProductions ?? 0]);
    } else {
      const { source, target, nextId } = next;
      const prefix = target.state === 1 ? '合成解锁格位 ' + target.cellId + ' · ' : next.forSpace ? '合成腾位 · ' : '合成';
      const title = prefix + labelPiece(catalog, nextId);
      view.token = add(next.kind, title,
        { fromCellId: source.cellId, toCellId: target.cellId }, { ...orderProof, source: source.cellId, destination: target.cellId,
          uid: source.piece.uid, otherUid: target.piece.uid, nextId, requiresMerge: true });
    }
    return view;
  });
  const next = catalog.levels.get(home.level + 1);
  const conditions = [];
  function condition(label, have, need) {
    conditions.push({ label, have: whole(have) ? have : null, need, met: whole(have) && have >= need });
  }
  if (next) {
    condition('累计消费家园币', state.spent, next.cost);
    condition('角色等级', context.player.level, next.playerLevel);
    if (next.desc1) condition('已通关主线', whole(context.player.mainlineStage, 1) ? context.player.mainlineStage - 1 : null, next.levelProgress);
    if (next.desc2) {
      const stars = state.heroes?.map(hero => number(hero.star ?? 0, '英雄星级'));
      condition(next.heroStar[1] + ' 星及以上英雄', stars?.filter(star => star >= next.heroStar[1]).length, next.heroStar[0]);
    }
    if (next.desc3) condition('家园功勋', home.feat, next.totalScore);
    add('upgrade', '家园升至 ' + next.level + ' 级', {}, { target: next.level },
      conditions.filter(row => !row.met).map(row => row.label + ' ' + (row.have ?? '待同步') + '/' + row.need).join('；'));
  }
  const floors = [...catalog.floors.values()].sort((a, b) => a.floor - b.floor).map(row => {
    const unlocked = home.floor >= row.floor;
    const tasks = row.taskIds.map(id => {
      const task = catalog.cleaning.get(id);
      const done = home.cleaned.includes(id);
      const token = unlocked && !done ? add('clean', '打扫第 ' + row.floor + ' 层 · 任务 ' + id, { taskId: id },
        { target: id }, '', task.cost[1]) : null;
      return { id, done, cost: task.cost[1], token };
    });
    const token = row.floor === home.floor + 1 ? add('unlockFloors', '开放第 ' + row.floor + ' 层', { floor: row.floor }, { target: row.floor },
      home.level < row.unlockLevel ? '需要家园 ' + row.unlockLevel + ' 级' : '') : null;
    return { floor: row.floor, unlocked, need: row.unlockLevel, tasks, token };
  });
  const tech = catalog.technology.get(home.tech + 1);
  const techToken = tech ? add('tech', '科技 ' + tech.level + ' · ' + tech.name, {}, { target: tech.level, spent: state.spent },
    home.level < tech.homelandLevel ? '需要家园 ' + tech.homelandLevel + ' 级' : '', tech.unlockCost[1], { target: tech.level }) : null;
  const arrangementNotes = [];
  const canPlace = requests.decorate.every(message => client.protocol?.[message]);
  for (const step of planHomelandArrangement(state, catalog, pref, canPlace)) {
    if (step.reason) arrangementNotes.push(step.reason);
    else add(step.kind, step.title, step.body, { ...step.evidence, day:today }, '', step.cost ?? 0,
      [today, step.body, step.evidence, counters.homelandArrangements ?? 0]);
  }
  const coinGaps = actions.filter(action=>action.cost && /家园币不足/.test(action.reason)
    && (!automatic || pref[action.kind]) && spentToday + action.cost <= (limitOrUnlimited(pref.dailyCoinLimit) ?? 0))
    .map(action=>action.cost + (pref.keepCoins ?? 0) - state.coins);
  const supply = planWorkshopSupplies(workshop,catalog,activeOrders,allocations,{
    take:allowTake,now:state.now,
    rewardSpacePolicy:automatic ? { continuedReservation, allows:kind => pref.useSupplies
      && (kind !== 'mergeForSpace' || allowMerge)
      && requests[kind === 'mergeForSpace' ? 'mergeOrders' : kind].every(message => client.protocol?.[message]) } : null,
    needs:{
      stamina:!automatic || pref.produceOrders ? Number(views.some(order=>/工坊体力不足/.test(order.reason??''))) : 0,
      coins:coinGaps.length ? Math.min(...coinGaps) : 0,
    },
  });
  let supplyToken;
  if (supply.next && (!automatic || pref.useSupplies)) {
    const step = supply.next, evidence = {forSupply:true};
    if (automatic && supply.clearance) {
      evidence.requiresMerge = supply.clearance.some(move => move.kind === 'mergeForSpace');
      evidence.rewardSpace = {
        before:rewardSpaceStamp(workshop, { source:step.source.cellId, destination:step.target?.cellId }),
        from:workshop.free,
      };
    }
    if (step.kind === 'mergeSupplies' || step.kind === 'mergeForSpace') {
      const {source,target,nextId} = step;
      const merge = { ...evidence, source:source.cellId, destination:target.cellId,
        uid:source.piece.uid, otherUid:target.piece.uid, nextId };
      const body = { fromCellId:source.cellId, toCellId:target.cellId };
      const name = labelPiece(catalog, source.piece.id);
      if (step.kind === 'mergeForSpace') {
        supplyToken = add('mergeOrders', '奖励区腾位 · ' + name + ' ×2 → ' + labelPiece(catalog, nextId), body, merge);
      } else supplyToken = add(step.kind, '合并' + name, body, merge);
    } else if (step.kind === 'takeWarehouse') {
      supplyToken = add(step.kind,'取出' + labelPiece(catalog,step.piece.id),{pieceUid:step.piece.uid},
        {...evidence,uid:step.piece.uid,pieceId:step.piece.id});
    } else {
      const board = {board:cells,storage:warehouse, ...evidence};
      if (step.kind === 'useSupplies') {
        supplyToken = add(step.kind,'领取' + labelPiece(catalog,step.source.piece.id),{cellId:step.source.cellId},
          {...board,source:step.source.cellId, reward:step.reward,balanceBefore:state[step.reward.resource]});
      } else if (step.kind === 'openSupplies') {
        const {source,finite,cooldown,outputs} = step;
        supplyToken = add(step.kind,'打开' + labelPiece(catalog,source.piece.id),{cellId:source.cellId},
          {...board,source:source.cellId,left:source.piece.produceLeft,finite,cooldown,outputs,staminaBefore:state.stamina});
      } else {
        supplyToken = add(step.kind,'取出奖励区的' + labelPiece(catalog,step.pieceId),{},
          {...board,outputs:[step.pieceId],chestBefore:workshop.chestCount},'',0,
          [workshop.chestCount,step.pieceId,cells,counters.homelandRewardTakes??0,today]);
      }
    }
  }
  const canMergeBoard = !automatic || pref.submitOrders && allowMerge;
  const canAdvanceOrder = actions.some(action =>
    action.expected.order && !action.reason && (!automatic || permits(settings, action)));
  let unlock;
  if (canMergeBoard) {
    const plan = planWorkshopUnlock(workshop, catalog.pieces, activeOrders, {
      take:allowTake, buffer:allowBuffer, prepare:!automatic || !canAdvanceOrder,
    });
    if (plan?.next) {
      const { cell, immediate, next:{ kind, piece, source, target, nextId } } = plan;
      const title = immediate ? '解锁格位 ' + cell.cellId : '格位 ' + cell.cellId + ' 配对备料';
      const proof = { requiresMerge:true, unlock:{ cellId:cell.cellId, uid:cell.piece.uid, immediate:!!immediate } };
      const signature = [proof.unlock, workshopSpaceStamp(workshop)];
      if (kind === 'takeWarehouse') {
        unlock = { token:add(kind, title + ' · 取出' + labelPiece(catalog, piece.id), { pieceUid:piece.uid },
          { ...proof, uid:piece.uid, pieceId:piece.id }, '', 0, signature) };
      } else if (kind === 'warehouseBuffer') {
        unlock = { token:add(kind, title + ' · 暂存' + labelPiece(catalog, source.piece.id), { cellId:source.cellId },
          { ...proof, source:source.cellId, uid:source.piece.uid, pieceId:source.piece.id }, '', 0, signature) };
      } else {
        unlock = { token:add(kind, title + ' · 合成' + labelPiece(catalog, nextId),
          { fromCellId:source.cellId, toCellId:target.cellId },
          { ...proof, source:source.cellId, destination:target.cellId, uid:source.piece.uid, otherUid:target.piece.uid, nextId },
          '', 0, signature) };
      }
    } else if (plan?.reason) unlock = { reason:plan.reason };
  }
  let space;
  if (canMergeBoard && !canAdvanceOrder && !actions.some(action => action.expected.unlock && !action.reason)) {
    const plan = planWorkshopSpace(workshop, catalog.pieces, activeOrders, { take:allowTake, resume:spaceResume });
    if (plan?.next) {
      const { kind, piece, source, target, nextId, pair, finished } = plan.next;
      const take = kind === 'takeWarehouse';
      const body = take ? { pieceUid:piece.uid } : { fromCellId:source.cellId, toCellId:target.cellId };
      const proof = take ? { uid:piece.uid, pieceId:piece.id } : {
        source:source.cellId, destination:target.cellId, uid:source.piece.uid, otherUid:target.piece.uid, nextId,
      };
      const title = take ? '腾位取出' + labelPiece(catalog, piece.id)
        : '合成腾位 · ' + labelPiece(catalog, source.piece.id) + ' ×2 → ' + labelPiece(catalog, nextId);
      const spaceRecovery = { pair:pair ?? null, finished:finished ?? false,
        unchanged:workshopSpaceStamp(workshop, { kind, ...proof }) };
      space = { token:add(kind, title, body, { ...proof, requiresMerge:true, spaceRecovery }) };
    } else if (plan?.reason) space = { reason:plan.reason };
  }
  const freeBox = state.shop.length === DAILY_SHELVES.length && state.shop.every(row => row.bought >= row.limit);
  const stored = new Map();
  for (const { id } of warehouse) stored.set(id, (stored.get(id) ?? 0) + 1);
  const items = workshop.warehouseKnown ? [...stored].map(([id, count]) => ({ name:labelPiece(catalog, id), count })) : null;
  const guidance = supplyGuidance(supply, workshop, catalog, pending.length > 0);
  const permitted = automatic ? actions.filter(action => permits(settings, action)) : actions;
  return {
    available: true, level: home.level, name: catalog.levels.get(home.level)?.name ?? '家园', placed: home.ornas.length,
    residents:home.residents?.length ?? null, arrangementNotes, feat: home.feat,
    coins: state.coins, spent: state.spent, stamina: state.stamina, chestCount: workshop.chestCount,
    budget: { used: spentToday, limit: pref.dailyCoinLimit ?? 0, keep: pref.keepCoins ?? 0 },
    staminaBudget: { used:staminaUsed, limit:pref.dailyStaminaLimit ?? 0, keep:pref.keepStamina ?? 0 },
    supply: { token:supplyToken, reason:supply.reason ?? (supply.clearance && !supplyToken ? guidance.note : undefined), guidance },
    unlock, space,
    nextLevel: next?.level ?? null, conditions, floors, techLevel: home.tech,
    tech: tech ? { level: tech.level, name: tech.name, cost: tech.unlockCost[1], token: techToken } : null,
    boardFree: workshop.free, warehouse: { used:warehouse.length, capacity:workshop.warehouseCapacity, items },
    orders: views, freeStamina, freeBox,
    staminaPurchase,
    pending: pending.map(([, record]) => record.details.title), now: state.now,
    actions: permitted, nextAction:automatic ? nextHomelandAction(permitted, focus, rewardSpaceStage, pref.coinPriority) : undefined,
  };
}

function display(view) {
  const actions = view.actions.map(({ key, body, expected, ...action }) => action);
  return { ...view, actions, nextAction:actions.find(action => action.token === view.nextAction?.token) };
}
const allParts = reads.map(([key]) => key);
const priority = Object.keys(requests);

export async function readHomeland(client, config, options) {
  const context = createContext(client, config, options);
  if (context.reason) return { available: false, reason: context.reason, actions: [] };
  const state = await readParts(context, {}, allParts);
  return display(buildPlan(context, state, options.automatic === true));
}

function actionReads(action, after) {
  if (action.kind === 'settleHeroes') return after ? ['home'] : ['home','heroes'];
  if (action.kind === 'decorate') return after ? ['home'] : ['home','coins'];
  if (action.kind === 'buyDecorations') return after ? ['spent','coins','decorShop'] : ['home','coins','spent','decorShop'];
  if (action.kind === 'freeBox') return after ? ['shop', 'workshop'] : ['shop'];
  if (action.kind === 'freeStamina') return after ? ['workshop', 'stamina'] : ['workshop'];
  if (action.kind === 'buyStamina') return ['workshop', 'stamina'];
  if (['produceOrders','openSupplies'].includes(action.kind)) return ['workshop', 'stamina'];
  if (action.kind === 'submitOrders') return after ? ['workshop', 'coins'] : ['workshop'];
  if (action.kind === 'useSupplies') return ['workshop',action.expected.reward.resource];
  if (['takeWarehouse', 'warehouseBuffer', 'mergeOrders','mergeSupplies','openSupplies','takeRewards'].includes(action.kind)) return ['workshop'];
  if (action.kind === 'upgrade') return ['home', 'spent'];
  if (action.kind === 'tech') return ['home', 'spent', 'coins'];
  return action.cost ? ['home', 'coins'] : ['home'];
}

async function execute(context, state, action, automatic) {
  const { client, ledger } = context;
  if (!ledger) throw Error('家园账本不可用');
  const before = await readParts(context, state, actionReads(action, false));
  const plan = buildPlan(context, before, automatic);
  const fresh = (automatic ? [plan.nextAction] : plan.actions).find(row => row?.token === action.token);
  const result = (status, reason) => ({ status, ok: status === 'confirmed', label: action.title, reason });
  if (!fresh || fresh.reason) return { state: before, outcome: result('waiting', fresh?.reason || '家园状态已变化，请刷新后再试') };
  const { kind, key, body, expected, cost, staminaCost } = fresh;
  if (kind === 'buyStamina') Object.assign(expected, { diamondsBefore:before.diamonds, staminaBefore:before.stamina });
  const [request, response] = requests[kind];
  const { homeland:pref, resources } = context.settings();
  const plannedCoinOrder = automatic && defaultCoinPriority.includes(kind) ? homelandCoinOrder(pref.coinPriority).join(',') : null;
  const details = { kind:'homeland', scope:context.scope, title:fresh.title, expected,
    ...(kind === 'buyStamina' ? { manual:true, label:fresh.title, request, quotedDiamonds:expected.diamondCost,
      worldId:exactAutomationId(context.player.worldId), playerId:exactAutomationId(context.player.playerId) } : {}) };
  const counters = kind === 'buyStamina' ? { diamonds:expected.diamondCost }
    : kind === 'produceOrders' ? { homelandStamina:staminaCost, homelandProductions:1 }
    : kind === 'takeRewards' ? {homelandRewardTakes:1} : cost ? { homelandCoins:cost }
      : arrangementKinds.includes(kind) ? { homelandArrangements:1 } : {};
  const ticket = ledger.reserve(counters, { homelandCoins:limitOrUnlimited(pref.dailyCoinLimit), homelandStamina:limitOrUnlimited(pref.dailyStaminaLimit),
    diamonds:limitOrUnlimited(resources?.diamondDailyLimit) }, {},
    { uniqueKey:key, details });
  function beforeSend() {
    const latest = context.settings();
    if (!context.current() || automatic && !permits(latest, fresh)) throw notSent('家园开关或账号连接已变化');
    if (plannedCoinOrder !== null && homelandCoinOrder(latest.homeland.coinPriority).join(',') !== plannedCoinOrder)
      throw notSent('家园币使用与升级顺序已变化，请重新检查');
    if (arrangementKinds.includes(kind) && !arrangementEnabled(latest.homeland, kind)) throw notSent('入住或装扮授权已关闭');
    if (expected.day !== undefined && expected.day !== day(clock(client))) throw notSent('家园操作日期已变化');
    if (expected.expiresAt && expected.expiresAt <= clock(client)) throw notSent('工坊订单已到期');
    if (kind === 'buyStamina' && (latest.resources?.allowDiamonds !== true
      || !whole(latest.resources?.diamondThreshold) || !whole(limitOrUnlimited(latest.resources?.diamondDailyLimit))
      || ledger.snapshot().counters.diamonds > limitOrUnlimited(latest.resources.diamondDailyLimit)
      || before.diamonds - (ledger.pendingCounters().diamonds ?? 0) < latest.resources.diamondThreshold))
      throw notSent('钻石授权、额度或保留量已变化');
    if (cost && (day(before.now) !== day(clock(client)) || before.coins - cost < latest.homeland.keepCoins
      || ledger.snapshot().counters.homelandCoins > limitOrUnlimited(latest.homeland.dailyCoinLimit))) throw notSent('家园币预算、保留量或日期已变化');
    if (staminaCost && (before.stamina - staminaCost < latest.homeland.keepStamina
      || ledger.snapshot().counters.homelandStamina > limitOrUnlimited(latest.homeland.dailyStaminaLimit))) throw notSent('工坊体力预算或保留量已变化');
    if (kind === 'warehouseBuffer' && (!latest.homeland.warehouseBuffer || !latest.homeland.takeWarehouse))
      throw notSent('仓库中转授权已关闭');
    return true;
  }
  try {
    if (response) {
      const reply = await client.request(request, body, response, 5000, { beforeSend });
      if (kind === 'buyStamina' && reply?.buyStaminaTimes === expected.bought + 1) {
        expected.receipt = true;
        ledger.updateKeyDetails(key, details, { expectedActivePendingId:ticket.id });
      }
      const drop = reply?.newPiece;
      if (['produceOrders','openSupplies'].includes(kind) && reply?.cellId === body.cellId && whole(drop?.cellId) &&
        whole(drop.piece?.uid, 1) && id(drop.piece.pieceCfgId)) {
        expected.receipt = { cellId:drop.cellId, uid:drop.piece.uid, id:drop.piece.pieceCfgId };
        ledger.updateKeyDetails(key, details, { expectedActivePendingId:ticket.id });
      }
      if (kind === 'useSupplies') {
        const target = expected.reward.resource === 'stamina' ? 'DUAL_COMBINE_STAMINA' : COIN;
        const assets = reply?.reward?.asset;
        expected.receiptValid = reply?.cell?.cellId === body.cellId && !reply.cell.piece && Array.isArray(assets) &&
          assets.filter(row=>row.id===target).reduce((sum,row)=>sum+toNumber(row.num),0) === expected.reward.amount;
        ledger.updateKeyDetails(key,details,{expectedActivePendingId:ticket.id});
      }
    } else await client.sendWatch(request, body, { beforeSend });
  } catch (error) {
    if (error.notSent || error.prompt && error.request === request) {
      ledger.cancel(ticket);
      return { state: before, outcome: result(error.notSent ? 'waiting' : 'rejected', error.message) };
    }
  }
  try {
    const after = await readParts(context, before, actionReads(action, true));
    if (confirmed(expected, after)) {
      const reduced = resolvedWorkshopDetails(details, after);
      if (reduced) {
        if (!ledger.resolveKey(key,true,reduced,{expectedPendingId:ticket.id})) {
          return { state:after, outcome:result('pending','工坊记录已变化，等待核对') };
        }
      } else ledger.confirm(ticket);
      return { state: after, outcome: result('confirmed', '已回读确认') };
    }
    return { state: after, outcome: result('pending', '尚未取得对应进度和库存证据，暂缓后续家园动作') };
  } catch (error) {
    return { state: before, outcome: result('pending', '家园回读未完成，暂缓后续动作：' + error.message) };
  }
}

export async function executeHomeland(client, config, options) {
  const context = createContext(client, config, options);
  if (context.reason) throw Error(context.reason);
  const state = await readParts(context, {}, allParts);
  settlePending(context, state);
  const action = buildPlan(context, state, false).actions.find(row => row.token === options.token);
  if (!action || action.reason) throw Error(action?.reason || '家园状态已变化，请刷新后再试');
  return (await execute(context, state, action, false)).outcome;
}

function selectedHomelandActions(settings) {
  const pref = settings?.homeland;
  if (!settings?.loop?.world || !pref?.enabled) return [];
  return priority.filter(kind => pref[kind] === true
    && (!['takeWarehouse','mergeOrders','warehouseBuffer','produceOrders'].includes(kind) || pref.submitOrders)
    && (kind !== 'buyDecorations' || pref.decorate)
    && (kind !== 'produceOrders' || pref.mergeOrders));
}

export function homelandWakeAt(client, {getSettings,player,ledger,enabled}) {
  if (!ledger || !enabled()) return Infinity;
  const settings = getSettings(), scope = scopeOf(actorRole(player));
  if (!scope || !selectedHomelandActions(settings).length) return Infinity;
  const previous = intervals.get(client), time = clock(client);
  if (previous?.signature !== digest([scope,day(time),settings.homeland])) return Date.now();
  return previous.next * 1000 - (client.serverClockOffsetMs ?? 0);
}

export async function serviceHomeland(client, config, options) {
  const context = createContext(client, config, options);
  const settings = context.settings(), pref = settings?.homeland;
  if (!context.current() || !context.ledger) return;
  const selected = selectedHomelandActions(settings);
  if (!selected.length) return;
  const today = day(clock(client));
  const signature = digest([context.scope, today, pref]), previous = intervals.get(client);
  if (previous?.signature === signature && previous.next > clock(client)) return;
  let done = previous?.signature === signature ? (previous.done ?? 0) : 0;
  let follow = false;
  const started = performance.now();
  const report = (label, status, reason) => options.report?.({ ok: status === 'confirmed', skipped: status === 'waiting', label, status, reason });
  try {
    if (context.reason) return report('家园', 'waiting', context.reason);
    const onlyFree = selected.every(kind => kind === 'freeStamina' || kind === 'freeBox');
    const completion = context.scope + 'daily:' + today + ':' + selected.join('-');
    if (onlyFree && context.ledger.hasDailyCompletion(completion)) return;
    let state = await readParts(context, {}, allParts);
    settlePending(context, state);
    for (let i = 0; done < limitOrUnlimited(pref.maxActions) && context.current(); i++) {
      const view = buildPlan(context, state, true);
      const action = view.nextAction;
      if (!action) {
        if (onlyFree && view.available && !view.pending.length && (!pref.freeStamina || view.freeStamina)
            && (!pref.freeBox || view.freeBox)) context.ledger.markDailyCompletion(completion);
        const reasons = [...new Set([view.reason, ...view.actions.map(row => row.reason),
          ...(view.arrangementNotes ?? []),
          ...(pref.useSupplies ? [view.supply?.reason] : []),
           ...(pref.submitOrders ? view.orders?.map(row => row.reason) ?? [] : []), view.unlock?.reason, view.space?.reason].filter(Boolean))];
        if (view.pending?.length) reasons.unshift('前次家园操作待确认');
        report('家园', 'waiting', reasons.join('；') || '当前没有符合设置的家园动作');
        break;
      }
      const attempt = await execute(context, state, action, true);
      report(attempt.outcome.label, attempt.outcome.status, attempt.outcome.reason);
      state = attempt.state;
      if (!attempt.outcome.ok) break;
      done++;
      if (done < limitOrUnlimited(pref.maxActions) && (i >= 3 || performance.now() - started >= 2000 || options.shouldYield?.())) {
        follow = true;
        break;
      }
    }
  } finally {
    follow &&= context.current();
    intervals.set(client, { signature, next: clock(client) + (follow ? 1 : pref.checkEverySeconds), done:follow?done:0 });
  }
}
