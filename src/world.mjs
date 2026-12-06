import { limitOrUnlimited } from './configured-limits.mjs';
// 海面世界的只读探测与计划器：收成品、竣工、建造新建筑、交居民订单、按订单缺口排产、余料升级建筑。
//
// 所有事实都来自客户端自身的调用点与配置表，没有推测：
// - buildingId 形如 "1食品厂" / "1A民居" / "1指标楼A"，即 <序号><可选字母><建筑类型>，
//   类型按最长后缀去比 BuildingCfg.buildingType（58 种）。
// - 人口不是协议字段，是客户端算出来的：初始人口 + Σ BuildingUpgradeCfg[建筑类型][当前等级].effect 里的
//   「人口增加」；人口上限 = GameParamCfg 初始人口上限 + Σ「人口上限」。所以升级前的人口校验
//   可以离线复算（WaterModel._refreshPopulation 同款规则）。
// - 工厂队列上限 = BuildingProduceParamCfg 制造位上限（6），成品存量上限 = GameParamCfg 产品存量初始上限（50）。
// - 建造、生产和农田的自动加速使用已有加速器。
//
// 交互原则与 tasks.mjs 一致：先只读探测，再算出计划，显式授权后才逐条执行；
// 没有配套 Response 的写请求走 client.sendWatch()。

import fs from 'node:fs';
import path from 'node:path';
import { SERVER, assetUrl } from '../tools/sync-art.mjs';
import { randomUUID, createHash } from 'node:crypto';
import { normalize } from './worlds.mjs';
import { residentFilter, residentMaterialRule, productsUsingCrops, resourceReserve, worldPreferenceEnabled, worldActionAllowed, factoryItemSpeedEnabled, needsCargoDemand, exactAutomationId, AutomationSkip,
  archivedFarmSpeedUpBlockReason, createActionGuard, reconcileTrackedSpends, pendingBaseMaterialSpends } from './automation-policy.mjs';
import { readWeekOrder } from './activities.mjs';
import { RESOURCE, displayMaterial } from './config.mjs';
import { DEMAND_SOURCES } from './automation-settings.mjs';
import { recoverFactoryProduction } from './factory-recovery.mjs';
import { baseMaterialLedger, executeBaseMaterialSpend, reconcileBaseMaterialSpends } from './base-material-settlement.mjs';
import { factoryProductionSnapshot, readSpendState, usesNativeProduction } from './spend-evidence.mjs';
import { createProductionTiming, readProductionHeroes, watchProductionTimings } from './production-timing.mjs';
import { activeFactoryRefills, factoryPriorityDeferral, factoryQueueDeferral, fastProduction, knownProductionTime, productionAdvice } from './production-dispatch.mjs';
import { conclusivelyUnsent,sceneVerification } from './scene-verification.mjs';
import { runBuildingFinishes } from './building-finish.mjs';
import { createInventoryReservations, readInventoryReservations, readyStockFirst } from './inventory-reservations.mjs';
import { readRoundSnapshot } from './automation-round-snapshots.mjs';
import { resourceFieldFleetIdle } from './fleet-settlement.mjs';
import { activityProductionEnabled } from './activity-automation.mjs';
import { productionSkipReason } from './production-eligibility.mjs';
import { makeCollectionRule } from './building-collection.mjs';
import { radarStockVersion as materialVersion } from './radar-materials.mjs';

const dependencySource = 'factoryDependency';
const dependencyLabel = '下游工厂缺料';
const demandSourceNames = new Map([...DEMAND_SOURCES, [dependencySource, dependencyLabel]]);
// 与客户端FactoryUtil一致：活动工坊只使用服务器limitTimeItem开放窗口。
export function factoryRecipeAvailability(recipe, festivals, now) {
  if (!recipe) return {allowed:false,reason:'配方未确认',signature:'missing'};
  if (!recipe.limitType && recipe.buildType!=='活动工厂') return {allowed:true,signature:'ordinary'};
  if (!Array.isArray(festivals)) return {allowed:false,reason:'活动配方开放状态未同步',signature:'unknown'};
  const windows=festivals.flatMap(event=>((event.festivalData??event).limitTimeItem??[]).filter(row=>row.item===recipe.limitType).map(row=>({item:row.item,openTime:row.openTime,closeTime:row.closeTime})));
  const valid=windows.filter(w=>Number.isSafeInteger(w.openTime)&&Number.isSafeInteger(w.closeTime)&&w.openTime>0&&w.closeTime>=w.openTime);
  const allowed=valid.some(w=>w.openTime<=now&&now<=w.closeTime);
  return {allowed,reason:allowed?'':'当前活动未开放此配方',signature:JSON.stringify(valid)};
}
const factoryFailures = new WeakMap();
const factorySlotAttempts = new WeakMap();

export const SPEED_UP_ITEM = '加速器';
export const SPEED_UP_ITEM_TYPE = 2;
export const SPEED_UP_RUBY_TYPE = 1;
const STOCK_PARAM = '产品存量初始上限';
const SLOTS_PARAM = '制造位上限';
const POPULATION_PARAM = '初始人口上限';

function rowsOf(config, name) {
  return config?.tables?.[name]?.data ?? [];
}

export function speedUpDiamondCost(config, rateField, remainingSeconds) {
  const tiers = rowsOf(config, 'SpeedUpRubyCfg');
  const rate = tiers[0]?.[rateField];
  // 同费率才可直接报价。阶梯费率需要该类型的累计加速时长。
  if (!(remainingSeconds > 0) || tiers[0]?.minute !== 0 || !Number.isFinite(rate) || rate <= 0
    || !tiers.every(tier => tier?.[rateField] === rate)) return null;
  const cost = Math.ceil(Math.ceil(remainingSeconds / 60) * rate);
  return Number.isSafeInteger(cost) && cost > 0 ? cost : null;
}

// 这些常量散在几张 param 表里（人口/存量在 GameParamCfg，制造位在 BuildingProduceParamCfg），
// 名字不重复，所以统一按名字查。
function paramOf(config, name) {
  for (const table of ['GameParamCfg', 'BuildingProduceParamCfg']) {
    const row = rowsOf(config, table).find((r) => r.paramName === name);
    if (row) return row.paramValue ?? 0;
  }
  return 0;
}

function indexBy(config, name, key) {
  const out = new Map();
  for (const row of rowsOf(config, name)) out.set(row[key], row);
  return out;
}

// effect 是一组 [名字, 数值]，人口与上限都从这里累加。
function sumEffect(effect, name) {
  let total = 0;
  for (const entry of effect ?? []) {
    if (entry?.[0] === name) total += Number(entry[1] ?? 0);
  }
  return total;
}

// <序号><可选字母><建筑类型> 里抠出类型：取能匹配上的最长后缀。
export function makeTypeResolver(config) {
  const types = [...new Set(rowsOf(config, 'BuildingCfg').map((r) => r.buildingType))]
    .sort((a, b) => b.length - a.length);
  return (buildingId) => types.find((type) => buildingId.endsWith(type)) ?? null;
}

export function displayBuilding(config, building) {
  const { buildingId, type } = building;
  const name = rowsOf(config, 'BuildingCfg').find(row => row.buildingType === type)?.name || type;
  if (!name) return buildingId;
  const prefix = buildingId.endsWith(type) ? buildingId.slice(0, -type.length) : '';
  const hasPeers = rowsOf(config, 'BuildingUnlockCfg').some(row => row.buildingType === type && row.buildingId !== buildingId);
  return hasPeers && /^\d+$/.test(prefix) ? `${name}（${prefix} 号）` : name;
}

function durationText(seconds) {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (!minutes) return seconds + ' 秒';
  return minutes + ' 分钟' + (rest ? ' ' + rest + ' 秒' : '');
}

// 活动页和挂机共用游戏配方；同类工厂优先使用等级最高的一座。
export function weekFactoryInfo(config, itemId, buildings) {
  const recipe = rowsOf(config, 'BuildingProduceCfg').find(row => row.itemId === itemId);
  if (!recipe) return null;
  const type = recipe.buildType;
  const best = buildings?.filter(b => b.type === type).sort((a, b) => b.level - a.level
    || Number(b.buildFinishTime > 0) - Number(a.buildFinishTime > 0))[0];
  return {
    type, name: rowsOf(config, 'BuildingCfg').find(row => row.buildingType === type)?.name || type,
    required: recipe.unlockLevel, level: buildings ? (best?.level ?? 0) : null,
    buildingId: best?.buildingId, constructing: best?.buildFinishTime > 0,
  };
}

export function upgradeRow(config, buildingType, level) {
  return rowsOf(config, 'BuildingUpgradeCfg').find((r) => r.buildingType === buildingType && r.level === level) ?? null;
}

export function topLevel(config, buildingType) {
  return rowsOf(config, 'BuildingUpgradeCfg')
    .filter((r) => r.buildingType === buildingType)
    .reduce((max, r) => Math.max(max, r.level), 0);
}

// v74 identifies orders by reusable slots. Keep a per-connection token that
// changes if the game replaces the slot, or we have already attempted its delivery.
const residentSessions = new WeakMap();
function trackResidentOrders(client) {
  let session = residentSessions.get(client);
  if (session) return session;
  session = new Map();
  session.refreshSending = new Map();
  residentSessions.set(client, session);
  client.on?.('message', ({ name, body }) => {
    if (name === 'SCWorkerOrder') rememberResidentOrders(session, normalize(body?.order ?? []));
  });
  return session;
}

export function watchResidentRefreshes(client,ledger,player){
 const session=trackResidentOrders(client),world=exactAutomationId(player?.worldId),id=exactAutomationId(player?.playerId);
 if(ledger&&world&&id)session.manualRefresh={ledger,identity:world+':'+id};
 return session;
}

function rememberResidentOrders(session, orders) {
  const keys = new Map();
  for (const order of orders) {
    const index = order.index ?? 0;
    if (keys.has(index)) { keys.set(index, null); session.delete(index); continue; }
    const quantities = new Map();
    for (const item of order.requirements ?? []) quantities.set(item.id ?? '', (quantities.get(item.id ?? '') ?? 0) + Number(item.num ?? 0));
    const needs = [...quantities].sort(([a], [b]) => a.localeCompare(b));
    const signature = JSON.stringify([order.workerId ?? 0, order.textId ?? 0, !!order.isSpecial, order.refreshTime ?? 0, needs]);
    const complete = order.refreshTime > 0 || order.requirements?.length > 0 && order.requirements.every(item =>
      item.id && Number.isSafeInteger(item.num) && item.num > 0);
    if (session.get(index)?.signature !== signature) session.set(index, { key: randomUUID(), signature, complete });
    keys.set(index, session.get(index).key);
  }
  session.refreshPending=new Set();
  if(session.manualRefresh){const {ledger,identity}=session.manualRefresh;
    for(const[key,record]of Object.entries(ledger.keyRecords({kinds:['manualOrderRefresh'],details:{identity}}))){
      const detail=record.details;if(detail?.kind!=='manualOrderRefresh'||detail.identity!==identity)continue;
      const row=session.get(detail.index);if(!row||!keys.has(detail.index))continue;
      const sending=session.refreshSending.get(detail.index);
      if(row.complete&&row.signature!==detail.signature&&(!sending||sending.sent||sending.id!==record.id)){
        if(!record.confirmed)ledger.resolveKey(key,true,undefined,{expectedPendingId:record.id});
        ledger.releaseCompletedKey(key);
      }
      else if(!record.confirmed){keys.set(detail.index,null);session.refreshPending.add(detail.index);}
    }
  }
  for (const index of session.keys()) if (!keys.has(index)) session.delete(index);
  return keys;
}

// 只读探测：一次拉齐海面状态、库存、资源田、舰队。
export function inventoryStockRows(survey, config) {
  const categories = new Map(rowsOf(config, 'ResourceCfg').map(row => [row.id, '基础资源']));
  for (const row of rowsOf(config, 'ItemCfg')) categories.set(row.id, row.type);
  const products = new Set(rowsOf(config, 'BuildingProduceCfg').map(row => row.itemId));
  const recover = new Map(rowsOf(config, 'ResourceRecoverCfg').map(row => [row.id, row.recoverMax]));
  const effects = survey.productionTiming?.effects?.effects;
  const raw = Array.isArray(effects) ? effects.filter(row => row?.id === 16) : [];
  const rawCap = raw.length === 1 ? raw[0].value : null;
  const validCap = value => Number.isSafeInteger(value) && value > 0;
  return [...survey.stock].flatMap(([id, num]) => {
    if (!(num > 0) && !(num === 0 && validCap(recover.get(id)))) return [];
    const category = categories.get(id) || '其他';
    const cap = recover.get(id) ?? (category === '原料' ? rawCap : products.has(id) && category === '加工品' ? survey.stockCap : null);
    return [{ id, num, category, ...(validCap(cap) ? { cap, capKind:recover.has(id) ? 'recovery' : 'stock' } : {}) }];
  }).sort((a,b)=>b.num-a.num);
}

async function readWorldReply(client, protocol, name, timeout, replies, reuseRoundSnapshot) {
  const responseName = name.slice(0, -7) + 'Response';
  if (!protocol[name] || !protocol[responseName]) return null;
  try {
    const raw = replies && Object.hasOwn(replies, name) ? replies[name]
      : await (reuseRoundSnapshot && (name === 'OnWaterRequest' || name === 'AllItemRequest')
        ? readRoundSnapshot(client, name, timeout) : client.request(name, {}, responseName, timeout));
    const value = normalize(raw);
    if (name === 'OnWaterRequest') for (const [index, building] of (value.building ?? []).entries()) {
      if (building.petServe) building.petServe.petUid = exactAutomationId(raw.building[index].petServe?.petUid);
    }
    return value;
  } catch {
    return null;
  }
}

function worldStockSnapshot(itemList, resourceList) {
  const stock = new Map();
  const addStock = (id, num) => stock.set(id, (stock.get(id) ?? 0) + Number(num ?? 0));
  if (Array.isArray(itemList?.items)) for (const item of itemList.items) {
    if (item?.itemId || item?.id) addStock(item.itemId ?? item.id, item.num ?? item.count);
  }
  for (const entry of resourceList?.list ?? []) addStock(RESOURCE[entry.res] ?? String(entry.res), entry.amount);
  const stockKnown = Array.isArray(itemList?.items) && itemList.items.every(item =>
    (item?.itemId || item?.id) && Number.isSafeInteger(item.num ?? item.count ?? 0) && (item.num ?? item.count ?? 0) >= 0);
  return { stock, stockKnown };
}

function factoryStockCap(config, player) {
  const vip = rowsOf(config, 'VipLevelCfg').find(row => row.level === player?.vip?.vipLevel);
  return paramOf(config, STOCK_PARAM) + Number(vip?.effects?.find(([effect]) => effect === '加工品存量上限')?.[1] ?? 0);
}

export async function surveyInventory(client, protocol, { config, player, timeout = 8000 } = {}) {
  const [items, resources, effects] = await Promise.all(['AllItemRequest','AllResourceRequest','GameEffectRequest']
    .map(name => readWorldReply(client, protocol, name, timeout)));
  const { stock, stockKnown } = worldStockSnapshot(items, resources);
  if (!stockKnown) throw Error('未能读取仓库库存');
  return { stock, stockCap:factoryStockCap(config,player), productionTiming:{effects} };
}

export async function surveyWorld(client, protocol, { config = null, player = null, includeWeekOrder = true, includeCargo = false,
  ordersOnly = false, view = 'full', timeout = 8000, replies, reuseRoundSnapshot = false } = {}) {
  const baseView = view === 'base', orderView = view === 'orders';
  const fullView = view === 'full' && !ordersOnly;
  const productionView = !ordersOnly && (fullView || view === 'production');
  const timings = config && productionView ? watchProductionTimings(client, config) : null;
  const get = name => readWorldReply(client,protocol,name,timeout,replies,reuseRoundSnapshot);
  if (baseView) { includeWeekOrder = false; includeCargo = false; }
  const orderSession = baseView ? null : trackResidentOrders(client);
  const water = await get('OnWaterRequest');
  if (!water) throw new Error('拿不到 OnWaterResponse，无法探测海面');
  const orderKeys = orderSession ? rememberResidentOrders(orderSession, water.workerOrder ?? []) : null;
  const [itemList, resourceList, resFields, fleets, effects, monthCards, productionHeroes] = await Promise.all([
    get('AllItemRequest'),
    productionView || orderView ? get('AllResourceRequest') : null,
    fullView || baseView ? get('MyResFieldsRequest') : null,
    fullView ? get('MyFleetsRequest') : null,
    productionView || orderView ? get('GameEffectRequest') : null,
    productionView ? get('MonthCardRequest') : null,
    timings ? readProductionHeroes(client, protocol, timings, { reuseRoundSnapshot }) : null,
  ]);
  const { stock, stockKnown } = worldStockSnapshot(itemList, resourceList);

  const resolveType = makeTypeResolver(config);
  const notes = [];

  // 人口 / 人口上限：客户端同款累加，只算已建成的（level > 0）。
  let population = paramOf(config, '初始人口');
  let futurePopulation = population;
  let maxPopulation = paramOf(config, POPULATION_PARAM);
  const buildings = [];
  for (const raw of water.building ?? []) {
    const buildingId = raw.buildingId;
    const type = resolveType(buildingId);
    const level = raw.level ?? 0;
    const current = upgradeRow(config, type, level);
    population += sumEffect(current?.effect, '人口增加');
    const future = raw.buildStartTime > 0 ? upgradeRow(config, type, level + 1) : current;
    futurePopulation += sumEffect(future?.effect, '人口增加');
    maxPopulation += sumEffect(current?.effect, '人口上限');
    if (!type) notes.push(`暂时无法识别建筑「${buildingId}」，本轮跳过`);
    buildings.push({
      buildingId,
      type,
      level,
      skinId: raw.skinId ?? 0,
      farm: raw.farm ?? null,
      factory: raw.factory ?? null,
      equipMaking: raw.equipMaking ?? null,
      petBreed: raw.petBreed ?? null,
      petServe: raw.petServe ?? null,
      product: (raw.product?.asset ?? []).map((a) => ({ id: a.id, num: Number(a.num ?? 0) })),
      buildStartTime: raw.buildStartTime ?? 0,
      buildFinishTime: raw.buildFinishTime ?? 0,
      auto: raw.auto === true,
      population: sumEffect(current?.effect, '人口增加'),
    });
  }

  // WaterModel creates level-0 building models locally after the level and
  // prerequisite checks. Unbuilt plots of any category can be absent from the reply.
  const levels = new Map(buildings.map(b => [b.buildingId, b.level]));
  for (const row of rowsOf(config, 'BuildingUnlockCfg')) {
    if (levels.has(row.buildingId) || row.playerLevel > (player?.level ?? 1)) continue;
    if (!(row.condition ?? []).every(([id, lv]) => (levels.get(id) ?? 0) >= lv)) continue;
    buildings.push({ buildingId: row.buildingId, type: row.buildingType, level: 0,
      factory: null, product: [], buildStartTime: 0, buildFinishTime: 0, population: 0 });
  }

  const orderCfg = indexBy(config, 'WorkerOrderCfg', 'itemId');
  const specOrderCfg = indexBy(config, 'WorkerSpecOrderCfg', 'times');
  const workerNames = new Map(rowsOf(config, 'WorkerBaseCfg').map(worker => [String(worker.id), worker.showName]));
  const have = (id) => stock.get(id) ?? 0;

  const orders = (baseView ? [] : water.workerOrder ?? []).map((raw) => {
    const quantities = new Map();
    for (const row of raw.requirements ?? []) quantities.set(row.id, (quantities.get(row.id) ?? 0) + Number(row.num ?? 0));
    const requirements = Array.from(quantities, ([id, num]) => ({ id, num }));
    const missing = requirements
      .map((r) => ({ id: r.id, num: Math.max(0, r.num - have(r.id)) }))
      .filter((r) => r.num > 0);
    // 订单经验：特殊订单看 WorkerSpecOrderCfg（times 就是 textId），普通订单按需求项累加。
    let rewardExp = null;
    if (raw.isSpecial) {
      const row = specOrderCfg.get(raw.textId) ?? specOrderCfg.get(String(raw.textId));
      rewardExp = Number((row?.reward ?? []).find((x) => x[0] === 'EXP')?.[1] ?? 0) || null;
    } else {
      let total = 0;
      let known = requirements.length > 0;
      for (const r of requirements) {
        const row = orderCfg.get(r.id);
        const exp = (row?.reward ?? []).find((x) => x[0] === 'EXP')?.[1];
        if (exp === undefined) known = false;
        else total += Number(exp) * r.num;
      }
      rewardExp = known ? total : null;
    }
    let rewardGold = null;
    if (raw.isSpecial) {
      const row = specOrderCfg.get(raw.textId) ?? specOrderCfg.get(String(raw.textId));
      const reward = (row?.reward ?? []).find(x => x[0] === 'GOLD');
      if (reward) rewardGold = Number(reward[1]);
    } else if (requirements.length && requirements.every(r => (orderCfg.get(r.id)?.reward ?? []).some(x => x[0] === 'GOLD'))) {
      rewardGold = requirements.reduce((sum, r) => sum + Number(orderCfg.get(r.id).reward.find(x => x[0] === 'GOLD')[1]) * r.num, 0);
    }
    return {
      index: raw.index ?? 0,
      orderKey: orderKeys.get(raw.index ?? 0),
      orderSignature: orderSession.get(raw.index ?? 0)?.signature,
      refreshPending: orderSession.refreshPending?.has(raw.index??0)??false,
      workerId: raw.workerId,
      workerName: workerNames.get(String(raw.workerId)) || '未知居民',
      textId: raw.textId,
      isSpecial: raw.isSpecial === true,
      refreshTime: raw.refreshTime ?? 0,
      requirements,
      missing,
      rewardExp,
      rewardGold,
    };
  });

  let weekOrder = new Map();
  const cargoOrder = new Map();
  const cargoOrders = [];
  let orderCheckError = !stockKnown ? '未能读取仓库库存' : includeWeekOrder &&
    (!protocol.WeekInfoRequest || !protocol.WeekOrderInfoRequest) ? '无法确认周订单预留' : '';
  if (includeCargo && !player?.level) orderCheckError = '无法确认贸易港的开放状态';
  if (includeWeekOrder && itemList && protocol.WeekInfoRequest && protocol.WeekOrderInfoRequest) {
    try {
      const { needed, finished } = await readWeekOrder(client, undefined, config);
      if (!finished) weekOrder = needed;
      if (includeCargo && player?.level >= (config?.tables?.CargoUnlockCfg?.data[0]?.playerLevel ?? 9)) {
        const ships = await get('CargoShipsRequest');
        const ordersKnown = Array.isArray(ships?.ship) && ships.ship.every(ship => ship &&
          ((ship.status ?? 0) !== 0 || (Array.isArray(ship.orderItem) && ship.orderItem.every(slot =>
            slot && (slot.filled || (slot.asset?.id && Number.isSafeInteger(slot.asset.num) && slot.asset.num > 0))))));
        if (!ordersKnown) {
          notes.push('本轮未能读取贸易港货单');
          orderCheckError = '未能确认贸易港货单预留';
        }
        for (const ship of ordersKnown ? ships.ship : []) {
          if ((ship.status ?? 0) !== 0) continue;
          const requirements=[];
          for (const { filled, asset } of ship.orderItem ?? []) {
            if (!filled && asset?.num > 0) {
              cargoOrder.set(asset.id, (cargoOrder.get(asset.id) ?? 0) + Number(asset.num));
              requirements.push({id:asset.id,num:Number(asset.num)});
            }
          }
          cargoOrders.push({cargoIndex:ship.index ?? 0,requirements});
        }
      }
    } catch (error) {
      notes.push('本轮未能读取周订单：' + error.message);
      orderCheckError = '未能确认周订单预留';
    }
  }
  const factories = buildings.filter((b) => b.factory);
  const resFieldInfo = resFields?.info ?? null;
  const baseOrderLimit = rowsOf(config, 'OrderParamCfg').find(row => row.paramName === '订单每日上限')?.paramValue;
  const orderBonus = Array.isArray(effects?.effects) ? effects.effects.find(effect => effect.id === 18)?.value ?? 0 : null;
  const orderNum = water.orderOfTheDay ? water.orderOfTheDay.orderNum ?? 0 : null;
  const dailyLimit = Number.isSafeInteger(baseOrderLimit) && baseOrderLimit > 0 && Number.isSafeInteger(orderBonus)
    && orderBonus >= 0 && Number.isSafeInteger(baseOrderLimit + orderBonus) ? baseOrderLimit + orderBonus : null;

  return {
    now: Math.floor(Date.now() / 1000),
    serverNow: Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000),
    player,
    stock,
    stockKnown,
    have,
    buildings,
    factories,
    productionTiming: { effects, monthCards, heroes:productionHeroes, observedDurations:timings?.snapshot() ?? [] },
    productionCrops: rowsOf(config, 'FarmlandPlantCfg'),
    orders,
    orderCheckError,
    productionInputsKnown: stockKnown && Array.isArray(water.workerOrder),
    factoryDeferralSupported: Boolean(protocol.CancelFactoryProduceRequest),
    weekOrder,
    cargoOrder,
    cargoOrders,
    orderOfTheDay: water.orderOfTheDay ?? { orderNum: 0, rewardedNum: 0 },
    residentOrderProgress: {
      delivered: Number.isSafeInteger(orderNum) && orderNum >= 0 ? orderNum : null,
      rewarded: water.orderOfTheDay ? water.orderOfTheDay.rewardedNum ?? 0 : null,
      dailyLimit,
    },
    autoProduceEndTime: water.autoProduceEndTime ?? 0,
    autoProduceForever: water.autoProduceForever === true,
    festivals: Array.isArray(client.festivals)?normalize(client.festivals):null,
    floaters: water.floater ?? [],
    floaterCount: (water.floater ?? []).length,
    population,
    futurePopulation,
    maxPopulation,
    autoFarming: water.autoFarming === true,
    cropIds: new Set(rowsOf(config, 'FarmlandPlantCfg').map(row => row.id)),
    cropProducts: productsUsingCrops(rowsOf(config, 'FarmlandPlantCfg').map(row => row.id), rowsOf(config, 'BuildingProduceCfg')),
    fishingLevel: water.fishingLevel ?? null,
    salvageLevel: water.salvageLevel ?? null,
    divingLevel: water.divingLevel ?? null,
    stockCap: factoryStockCap(config, player),
    factorySlots: paramOf(config, SLOTS_PARAM),
    resFields: resFieldInfo ? normalize(resFieldInfo) : null,
    fleets: fleets ? normalize(fleets.fleets ?? []) : null,
    worldOpenLevel: rowsOf(config, 'ModuleOpenCfg').find(r => r.moduleId === '世界')?.playerLevel,
    notes,
  };
}

function ripeCropCount(buildings, productId, now) {
  return buildings.filter(({ farm }) => farm?.productId === productId && farm.ripeTime > 0 && farm.ripeTime <= now).length;
}

// 计划：收成品 → 竣工 → 建造 → 交单 → 排产 → 余料升级 → 加速。每步都只排「客户端确实会发的请求」。
export function planWorld(survey, {
  config = null,
  allowSpeedUp = false,
  militarySpeedUp,
  farmSpeedArchiveKeys,
  pendingDiamonds = 0,
  allowReroll = false,
  minOrderExp = 0,
  maxUpgrades = Infinity,
  enabled: taskEnabled = () => true,
  settings = null,
  blockedCollectionTypes = settings?.factory?.blockedCollectionTypes,
  usage = { counters: {} },
  extraDemand = [],
  factoryDemandKnown = true,
  reservationSettings = settings,
  jointPreview = false,
  pendingPetMaterials,
  orderDecisionsOnly = false,
} = {}) {
  const { now, have } = survey;
  // 同步规划内复用动作开关，发送前仍由执行入口按最新状态复查。
  const enabledKinds = new Map();
  const enabled = kind => {
    if (!enabledKinds.has(kind)) enabledKinds.set(kind, taskEnabled(kind) && worldPreferenceEnabled(settings, kind, militarySpeedUp));
    return enabledKinds.get(kind);
  };
  const blockedBuilding = b => !!settings?.building.disabledTypes.some(id => id === b.type || id === b.buildingId);
  const blockedFactory = b => !!settings?.factory.disabledTypes.some(id => id === b.type || id === b.buildingId);
  const canCollect = makeCollectionRule(config, blockedCollectionTypes);
  if (settings) maxUpgrades = limitOrUnlimited(settings.building.maxUpgrades);
  const name = id => displayMaterial(config, id);
  const buildingName = b => displayBuilding(config, b);
  const actions = [];
  const notes = [];
  const batches = new Map((usage.factoryBatches ?? []).filter(row => row.worldId === exactAutomationId(survey.player?.worldId)
    && row.playerId === exactAutomationId(survey.player?.playerId)).map(row => [row.buildingId,row]));
  const farmSpeedArchiveBlockers = new Set();
  const retained = survey.buildings.filter(b => !canCollect(b) && (b.product?.length
    || b.factory?.finishedProducts?.length || b.farm?.ripeTime > 0 && b.farm.ripeTime < (survey.serverNow ?? now)));
  if (retained.length) notes.push('已禁止自动领取，产物留在建筑内：' + retained.map(buildingName).join('、'));
  const reservations = createInventoryReservations(survey,reservationSettings,{config,extraDemand,usage});
  for(const {record,blockers} of reservations?.skipped ?? []) {
    if(record.order)continue;
    const owner=record.buildingId||(record.source==='cargo'&&record.cargoIndex!=null?'贸易港 '+record.cargoIndex+' 号船':demandSourceNames.get(record.source)||record.source);
    notes.push(owner+' · '+productionSkipReason(blockers,name));
  }
  const reserved = new Map(reservations?.held ?? []);
  let reservationSource = 'building';
  const orderDecisions = [];
  const dueHarvest = new Map();
  const markHarvest = (id, num) => dueHarvest.set(id, (dueHarvest.get(id) ?? 0) + num);
  const reserve = (id, num, fastInputs = false) => {
    const amount = Number(num ?? 0);
    const extra = reservations && amount > 0 ? reservations.consume(reservationSource,id,amount,fastInputs) : amount;
    reserved.set(id,(reserved.get(id) ?? 0)+extra);
  };
  const free = (id, source = reservationSource, fastInputs = false) => have(id) - (reserved.get(id) ?? 0) - resourceReserve(reservationSettings, id)
    + (reservations && (source || fastInputs) ? reservations.credit(source,id,fastInputs) : 0);

  // 给手动交周订单留出已有库存，在产和待收的成品也计入缺口。
  const weeklyGap = new Map();
  const weeklyHeld = reservations?.bySource.get('merchant') ?? new Map();
  const borrowedTotals = new Map();
  const weeklyRequirements = activityProductionEnabled(reservationSettings,'merchant') ? [...(survey.weekOrder ?? [])] : [];
  const weeklyNeeds = reservations ? [...(reservations.needs.get('merchant') ?? [])] : weeklyRequirements;
  const cargoNeeds = reservations ? reservations.needs.get('cargo') ?? new Map() : survey.cargoOrder ?? new Map();
  const weeklyIncomplete = !survey.orderCheckError && weeklyNeeds.every(([id, num]) => id && Number.isSafeInteger(num) && num > 0)
    && weeklyNeeds.some(([id, num]) => have(id) < num);
  for (const [id, required] of weeklyNeeds) {
    const held = reservations ? weeklyHeld.get(id) ?? 0 : Math.min(required, have(id));
    if (!reservations && held > 0) reserve(id, held);
    weeklyHeld.set(id, held);
    weeklyGap.set(id, required - held);
  }
  const cargoGap = new Map();
  const cargoHeld = reservations?.bySource.get('cargo') ?? new Map();
  for (const [id, required] of cargoNeeds) {
    const held = reservations ? cargoHeld.get(id) ?? 0 : Math.min(required, free(id));
    if (!reservations) reserve(id, held);
    cargoHeld.set(id, held);
    cargoGap.set(id, required - held);
  }
  const incomingForResidents = new Map();
  let future = new Map();
  const credit = (id, num) => {
    if (reservations) {
      let resident = 0;
      for (const [source,items] of future) {
        const gaps=source==='merchant'?weeklyGap:source==='cargo'?cargoGap:items;
        const taken=Math.min(num,gaps.get(id)??0);
        gaps.set(id,(gaps.get(id)??0)-taken); num-=taken;
        if(source==='resident')resident+=taken;
      }
      return resident+num;
    }
    const weekly = Math.min(weeklyGap.get(id) ?? 0, num);
    if (weekly) weeklyGap.set(id, weeklyGap.get(id) - weekly);
    const cargo = Math.min(cargoGap.get(id) ?? 0, num - weekly);
    if (cargo) cargoGap.set(id, cargoGap.get(id) - cargo);
    return num - weekly - cargo;
  };
  const creditExistingProduction = () => {
    incomingForResidents.clear();
    future=new Map([...(reservations?.needs??[])].map(([source,items])=>[source,new Map([...items].map(([id,num])=>
      [id,Math.max(0,num-(reservations.bySource.get(source)?.get(id)??0)-(reservations.spent.get(source)?.get(id)??0))]))]));
    for (const [id, required] of weeklyNeeds) weeklyGap.set(id, required - weeklyHeld.get(id));
    for (const [id, required] of cargoNeeds) cargoGap.set(id, required - cargoHeld.get(id));
    const addIncoming = (id, num) => incomingForResidents.set(id, (incomingForResidents.get(id) ?? 0) + credit(id, num));
    for (const { factory } of survey.factories.filter(canCollect)) {
      for (const item of factory.finishedProducts ?? []) addIncoming(item.id, item.num);
      for (const job of factory.factoryQ ?? []) addIncoming(job.productId, 1);
    }
  };
  creditExistingProduction();
  const initialWeeklyGap = new Map(weeklyGap);

  const factoryTargets = new Map();
  if (enabled('weekFactory')) {
    // 跳过排产的周订单仍可按原建设授权解锁工厂，不丢掉恢复生产的路径。
    for (const [id, required] of weeklyRequirements) {
      const incoming=survey.factories.filter(canCollect).reduce((sum,b)=>sum+(b.factory.finishedProducts??[]).filter(row=>row.id===id).reduce((n,row)=>n+row.num,0)
        +(b.factory.factoryQ??[]).filter(row=>row.productId===id).length,0);
      if (have(id)+incoming >= required) continue;
      const target = weekFactoryInfo(config, id, survey.buildings);
      if (!target || target.level >= target.required) continue;
      if (blockedBuilding({ type: target.type, buildingId: target.buildingId }) || blockedFactory({ type: target.type, buildingId: target.buildingId })) continue;
      if ((factoryTargets.get(target.type)?.required ?? 0) < target.required) factoryTargets.set(target.type, target);
    }
  }
  // 1. 收成品：工厂走 GainFactoryProduce，非工厂建筑的囤积产物一次性批量收。
  for (const b of survey.factories) {
    if (enabled('gainFactory') && !batches.get(b.buildingId)?.inFlight && canCollect(b) && (b.factory.finishedProducts ?? []).length > 0) {
      for (const item of b.factory.finishedProducts) markHarvest(item.id, Number(item.num));
      actions.push({
        kind: 'gainFactory',
        request: 'GainFactoryProduceRequest',
        response: 'GainFactoryProduceResponse',
        body: { buildingId: b.buildingId },
        label: `收取${buildingName(b)}的成品：${b.factory.finishedProducts.map(item => name(item.id) + ' ×' + item.num).join('、')}`,
      });
    }
  }
  const collectible = survey.buildings.filter((b) => !b.factory && b.product.length > 0 && canCollect(b));
  if (enabled('collectProduct') && collectible.length > 0) {
    for (const b of collectible) for (const item of b.product) markHarvest(item.id, item.num);
    actions.push({
      kind: 'collectProduct',
      request: 'CollectBuildingProductRequest',
      response: 'CollectBuildingProductResponse',
      body: { buildingId: collectible.map(b => b.buildingId) },
      label: `收取建筑产物：${collectible.map(buildingName).join('、')}`,
    });
  }

  // 2. 竣工：建造时间已过的建筑先收尾，收尾后它才能继续升级。
  for (const b of survey.buildings) {
    if (enabled('finishUpgrade') && b.buildFinishTime > 0 && b.buildFinishTime <= now) {
      actions.push({
        kind: 'finishUpgrade',
        request: 'FinishUpgradeBuildingRequest',
        response: null,
        body: { buildingId: b.buildingId },
        verify: { level:b.level+1, startAt:b.buildStartTime ?? 0, finishAt:b.buildFinishTime },
        label: `完成${buildingName(b)}的施工`,
      });
    }
  }

  // 3. 建造：OnWaterResponse 里 level=0 的建筑是空位——要么「已解锁但没盖」，要么正在盖。
  //    客户端的分支很明确（subpackages/main/game.js 的 _toBuildOrUpgradeRequest）：
  //    `0 == t.level ? BuildBuildingRequest : UpgradeBuildingRequest`，所以建造这一条与升级不是同一个请求。
  //    首建门槛、前置建筑和材料取自每个具体地块的 BuildingUnlockCfg。
  const builds = [];
  const buildMaterials = new Map();
  const unavailableRecipes=new Map();
  const allProduceRows = rowsOf(config, 'BuildingProduceCfg');
  const produceRows = allProduceRows.filter(row=>{const gate=factoryRecipeAvailability(row,survey.festivals,survey.serverNow??now);if(!gate.allowed&&survey.factories.some(b=>b.type===row.buildType)){notes.push(name(row.itemId)+'：'+gate.reason);unavailableRecipes.set(row.buildType,gate.reason);}return gate.allowed;});
  const craftable = new Set(produceRows.filter(row =>
    survey.factories.some(b => b.type === row.buildType && b.level >= row.unlockLevel)).map(row => row.itemId));
  const unlocks = indexBy(config, 'BuildingUnlockCfg', 'buildingId');
  const levels = new Map(survey.buildings.map(b => [b.buildingId, b.level]));
  let plannedPopulation = survey.futurePopulation ?? survey.population;
  for (const b of survey.buildings) {
    if (!enabled('build')) break;
    if (blockedBuilding(b)) continue;
    if (!b.type || b.level !== 0) continue;
    // 有开工或完工时间就已有工程；即便已到竣工时间且竣工开关关闭，也不是空地。
    if (b.buildStartTime > 0 || b.buildFinishTime > 0) continue;
    const row = unlocks.get(b.buildingId);
    if (!row) continue;
    const missingBuildings = (row.condition ?? []).some(([id, lv]) => (levels.get(id) ?? 0) < lv);
    if (missingBuildings || row.playerLevel > (survey.player?.level ?? 1)) continue;
    if (row.curPeople > survey.population) {
      notes.push(`${buildingName(b)} 需要人口 ${row.curPeople}，当前 ${survey.population}`);
      continue;
    }
    const effect = upgradeRow(config, b.type, 1)?.effect;
    const gain = sumEffect(effect, '人口增加');
    if (gain && (!Number.isSafeInteger(plannedPopulation) || !Number.isSafeInteger(survey.maxPopulation) || plannedPopulation + gain > survey.maxPopulation)) {
      notes.push(`${buildingName(b)}人口上限不足或尚未确认，暂缓建造及备料`);
      continue;
    }
    const consume = (row.consume ?? []).map(([id, n]) => ({ id, num: Number(n) }));
    if (!consume.every((c) => free(c.id) >= c.num)) {
      const missing = consume.filter(c => free(c.id) < c.num);
      if (enabled('buildSupply') && enabled('startProduce') && missing.every(c => craftable.has(c.id))) {
        for (const c of missing) {
          if ((buildMaterials.get(c.id)?.num ?? 0) < c.num) buildMaterials.set(c.id, { num: c.num, name: buildingName(b) });
        }
      }
      const short = missing.map((c) => `${name(c.id)} ${free(c.id)}/${c.num}` + (config?.materialSources?.(c.id)?.length ? `（来源：${config.materialSources(c.id).join("、")}）` : "")).join(' ');
      notes.push(`${buildingName(b)} 建造材料不足（${short}），不买材料，等下一轮`);
      continue;
    }
    builds.push({ building: b, row, consume, gain, capacity: sumEffect(effect, '人口上限') });
  }
  const upgradeReasons = [];
  const typeLevels = new Map();
  for (const b of survey.buildings) typeLevels.set(b.type, Math.max(typeLevels.get(b.type) ?? 0, b.level));
  let upgradeCount = 0;
  planUpgrades(true);
  builds.sort((a, b) => Number(b.row.category === '指标') - Number(a.row.category === '指标')
    || Number(b.gain > 0) - Number(a.gain > 0)
    || a.row.playerLevel - b.row.playerLevel || a.building.buildingId.localeCompare(b.building.buildingId));
  const priorityPlots = new Set();
  for (const target of factoryTargets.values()) {
    if (target.level || target.constructing) continue;
    const plot = builds.find(u => u.building.type === target.type);
    if (plot) priorityPlots.add(plot.building.buildingId);
  }
  builds.sort((a, b) => Number(priorityPlots.has(b.building.buildingId)) - Number(priorityPlots.has(a.building.buildingId)));
  let buildCount = 0;
  for (const u of builds) {
    if (settings && buildCount >= limitOrUnlimited(settings.building.maxBuilds)) { notes.push('已达到每轮建造数量上限'); break; }
    if (u.gain && plannedPopulation + u.gain > survey.maxPopulation) {
      notes.push(`${buildingName(u.building)} 增加 ${u.gain} 人，需上限 ${plannedPopulation + u.gain}，当前上限 ${survey.maxPopulation}；先建指标建筑`);
      continue;
    }
    if (!u.consume.every(c => free(c.id) >= c.num)) {
      notes.push(`${buildingName(u.building)} 建材已预留给本轮其他地块，下一轮重新检查`);
      continue;
    }
    plannedPopulation += u.gain;
    buildCount++;
    for (const c of u.consume) reserve(c.id, c.num);
    actions.push({
      kind: 'build',
      request: 'BuildBuildingRequest',
      response: null,
      body: { buildingId: u.building.buildingId },
      costs: u.consume,
      label: `建造${buildingName(u.building)}（需要角色 ${u.row.playerLevel} 级）`
        + (priorityPlots.has(u.building.buildingId) ? `，周订单需要 ${factoryTargets.get(u.building.type).required} 级` : '')
        + (u.capacity ? `，竣工后人口上限 +${u.capacity}` : '')
        + (u.gain ? `，竣工后人口 +${u.gain}` : ''),
    });
  }

  // Count ripe crops too: keep the order until the actual harvest reply is known.
  if (enabled('farm') && (!settings || settings.farm.harvest) && (!survey.autoFarming || settings)) {
    const crops = rowsOf(config, 'FarmlandPlantCfg');
    for (const plot of survey.buildings.filter(b => b.type === '农田' && b.level > 0 && !b.buildStartTime && !b.buildFinishTime)) {
      const crop = crops.find(r => r.id === plot.farm?.productId);
      if (crop && canCollect(plot) && plot.farm.ripeTime > 0 && plot.farm.ripeTime < (survey.serverNow ?? now)) {
        markHarvest(crop.id, crop.produceNum);
        actions.push({ kind: 'farm', request: 'FarmHarvestRequest', response: 'FarmHarvestResponse',
          body: { buildingId: [plot.buildingId] }, label: '农田收获 ' + name(crop.id) });
      }
    }
  }
  // 4. 交居民订单：材料齐就交；不齐时按开关决定要不要拒绝重刷。
  reservationSource = 'resident';
  const lendable = id => {
    if (reservations) return 0;
    if (!weeklyIncomplete) return 0;
    const cargoOverlap = Math.max(0, (cargoNeeds.get(id) ?? 0) - (cargoHeld.get(id) ?? 0));
    return Math.max(0, (weeklyHeld.get(id) ?? 0) - cargoOverlap);
  };
  let residentPlanned = 0;
  const residentActionStart = actions.length;
  const countBefore = Math.max(Number(survey.orderOfTheDay?.orderNum ?? 0), Number(usage.counters?.residentOrders ?? 0));
  const residentSurvey = { ...survey, available:id => Math.max(0, free(id) + lendable(id)),
    cropIds:survey.cropIds ?? new Set(rowsOf(config, 'FarmlandPlantCfg').map(row => row.id)),
    cropProducts:survey.cropProducts ?? productsUsingCrops(survey.cropIds ?? rowsOf(config,'FarmlandPlantCfg').map(row=>row.id), allProduceRows) };
  const orderedResidents = readyStockFirst(survey.orders.map((order, i) => ({ order, i })), residentSurvey.available,
    row => row.order.requirements, ({ order }) => !survey.orderCheckError && !order.refreshTime &&
      order.orderKey !== null && !residentFilter(order, residentSurvey, settings, usage));
  for (const { order, i } of orderedResidents) {
    const label = `${order.workerName || '未知居民'}的订单 #${order.index}`;
    const decision = (status, reason, shortages = []) => {
      const harvestNeeds = shortages.filter(item => item.missing > 0)
        .map(({ id, missing }) => ({ id, missing }));
      orderDecisions[i] = { index: order.index, status, reason, shortages, harvestNeeds };
      if (status !== 'ready' && status !== 'disabled') notes.push(label + ' ' + reason);
    };
    // v74 ignores the previous order's requirements while its slot is refreshing.
    if (order.refreshTime) { decision('refreshing', '订单刷新中，等待新需求'); continue; }
    if (order.orderKey === null) { decision('unknown', order.refreshPending?'上次手动换单结果待确认，等待服务器更新':'服务器返回重复的订单槽位，请刷新后再试'); continue; }
    if (!order.requirements.length || order.requirements.some(r => !r.id || !Number.isSafeInteger(r.num) || r.num <= 0)) {
      decision('unknown', survey.orderCheckError || '尚未收到完整订单需求');
      continue;
    }
    const materialRule = residentMaterialRule(order, residentSurvey, settings);
    if (survey.orderCheckError) { decision('unknown', survey.orderCheckError); continue; }
    const filter = residentFilter(order, { ...residentSurvey,
      orderOfTheDay: { ...survey.orderOfTheDay, orderNum: countBefore + residentPlanned } }, settings, usage);
    if (filter) {
      const reroll = settings?.resident.enabled && settings.resident.reroll && enabled('denyOrder') && !filter.includes('上限') && (survey.player?.level ?? 0) >= 12;
      decision(reroll && materialRule === filter ? 'reroll' : 'filtered', filter);
      if (reroll) {
        actions.push({ kind: 'denyOrder', request: 'DenyOrderRequest', response: null, body: { index: order.index }, orderKey: order.orderKey,
          ...(materialRule === filter ? { materialRule } : {}),
          label: `刷新${label}：${filter}` });
      }
      continue;
    }
    const blockedOrder=reservations?.skipped.find(row=>row.record.order===order);
    if(blockedOrder){decision('productionSkipped',productionSkipReason(blockedOrder.blockers,name));continue;}
    const shortages = order.requirements.filter(r => free(r.id) < r.num).map(({ id, num }) => {
      const owned = have(id), available = Math.max(0, free(id));
      const weeklyReserved = weeklyHeld.get(id) ?? 0, cargoReserved = cargoHeld.get(id) ?? 0;
      const canBorrow = Math.min(num - available, lendable(id));
      return { id, name: name(id), required: num, owned, available, weeklyReserved, cargoReserved,
        allocated: owned - available - weeklyReserved - cargoReserved, ...(canBorrow ? { canBorrow } : {}),
        missing: num - available - canBorrow };
    });
    // A material may already be fully held for the week, so cargoHeld alone
    // does not cover the ship's outstanding demand when reallocating it.
    const canYield = weeklyIncomplete && shortages.every(item => item.missing === 0);
    if (!shortages.length || canYield) {
      if (!enabled('finishOrder')) { decision('disabled', '材料已齐，自动交居民订单未开启'); continue; }
      const weeklyBorrowed = shortages.map(({ id, canBorrow }) => ({ id, num: canBorrow }));
      const borrowedText = weeklyBorrowed.map(item => name(item.id) + ' ×' + item.num).join('、');
      decision('ready', borrowedText ? '周订单尚缺材料，先交居民订单，周订单待补 ' + borrowedText : '材料已齐，可交单');
      for (const { id, num } of weeklyBorrowed) {
        weeklyHeld.set(id, weeklyHeld.get(id) - num);
        reserve(id, -num);
        borrowedTotals.set(id, (borrowedTotals.get(id) ?? 0) + num);
      }
      for (const r of order.requirements) reserve(r.id, r.num);
      actions.push({
        kind: 'finishOrder',
        request: 'FinishWorkerOrderRequest',
        response: 'FinishWorkerOrderResponse',
        body: { index: order.index },
        costs: order.requirements,
        counters: { residentOrders: 1 },
        counterMinimums: { residentOrders: Number(survey.orderOfTheDay?.orderNum ?? 0) },
        weeklyBorrowed,
        orderKey: order.orderKey, orderSignature: order.orderSignature, requirements: order.requirements, workerId: order.workerId, textId: order.textId,
        label: `交付${label}${order.rewardExp == null ? '' : `（经验 ${order.rewardExp}）`}` +
          (borrowedText ? '；周订单待补 ' + borrowedText : ''),
      });
      residentPlanned++;
      continue;
    }
    const short = shortages.map(item => {
      const holds = [];
      if (item.weeklyReserved) holds.push('周订单预留 ' + item.weeklyReserved);
      if (item.cargoReserved) holds.push('贸易港预留 ' + item.cargoReserved);
      const cargoOverlap = Math.min(item.weeklyReserved, (cargoNeeds.get(item.id) ?? 0) - item.cargoReserved);
      if (weeklyIncomplete && cargoOverlap > 0) holds.push('其中贸易港也需 ' + cargoOverlap);
      if (item.allocated) holds.push((reservations ? '按需求优先级预留 ' : '本轮其他操作占用 ') + item.allocated);
      const limited = item.weeklyReserved > 0 && survey.stockCap > 0
        && item.weeklyReserved + item.required > survey.stockCap
        && rowsOf(config, 'BuildingProduceCfg').some(row => row.itemId === item.id);
      return item.name + '需 ' + item.required + '，库存 ' + item.owned
        + (holds.length ? '（' + holds.join('、') + '）' : '')
        + (item.canBorrow ? '，整单材料齐后可从周订单临时使用 ' + item.canBorrow : holds.length ? '，可用 ' + item.available : '')
        + (item.missing ? '，缺 ' + item.missing : '')
        + (item.missing && limited ? '；加工品存量上限 ' + survey.stockCap : '');
    }).join('；');
    if (shortages.every(item => item.owned >= item.required)) {
      const holdReason = reservations ? '按配置优先级，材料已预留：'
        : !weeklyIncomplete && shortages.some(item => item.weeklyReserved) ? '周订单材料已齐，保留待玩家交单：' : '材料已预留：';
      decision('reserved', holdReason + short, shortages);
    } else if (enabled('finishOrder') && shortages.every(item => (dueHarvest.get(item.id) ?? 0) >= item.missing)) {
      decision('missing', '等待本轮收货后复查：' + short, shortages);
    } else if (allowReroll && enabled('denyOrder') && (minOrderExp === null || (order.rewardExp ?? 0) < minOrderExp)) {
      decision('reroll', '材料不足，将拒单重刷：' + short, shortages);
      actions.push({
        kind: 'denyOrder',
        request: 'DenyOrderRequest',
        response: null,
        body: { index: order.index },
        orderKey: order.orderKey,
        label: `拒绝${label}（材料不足：${short}）`,
      });
    } else {
      decision('missing', '材料不足：' + short, shortages);
    }
  }

  if (orderDecisionsOnly) return { orderDecisions };
  const residentActions = actions.splice(residentActionStart);
  const firstResidentActions = residentActions.filter(step => step.kind === 'finishOrder' && !step.weeklyBorrowed.length);
  firstResidentActions.push(...residentActions.filter(step => step.materialRule));
  actions.unshift(...firstResidentActions);
  actions.push(...residentActions.filter(step => !firstResidentActions.includes(step)));

  // 5. 先填游戏生产队列，再检查原生自动目标和仍待补的需求。
  if (borrowedTotals.size || reservations) creditExistingProduction();
  const demand = new Map();
  for (const [i, order] of survey.orders.entries()) {
    if (!['reserved', 'missing', 'disabled'].includes(orderDecisions[i].status)) continue;
    for (const item of order.requirements) demand.set(item.id, (demand.get(item.id) ?? 0) + item.num);
  }
  for (const [id, required] of demand) {
    demand.set(id, Math.max(0, required - free(id) - lendable(id) - (incomingForResidents.get(id) ?? 0)));
  }
  const buildingSupplies = [];
  reservationSource = 'building';
  if (settings?.building.supply && enabled('buildSupply')) for (const b of survey.buildings) {
    if (!b.type || blockedBuilding(b) || b.buildStartTime || b.buildFinishTime || (b.level === 0 ? !settings.building.build : !settings.building.upgrade)) continue;
    const row = b.level === 0 ? unlocks.get(b.buildingId) : upgradeRow(config, b.type, b.level + 1);
    if (!row || row.playerLevel > (survey.player?.level ?? 1) || row.curPeople > survey.population) continue;
    const unmet = b.level === 0 ? (row.condition ?? []).some(([id, lv]) => (levels.get(id) ?? 0) < lv)
      : (row.condition ?? []).some(([type, lv]) => (typeLevels.get(type) ?? 0) < lv);
    if (unmet) continue;
    const effect=b.level===0?upgradeRow(config,b.type,1)?.effect:row.effect;
    const gain=Math.max(0,sumEffect(effect,'人口增加')-(b.population??0));
    if(gain&&(!Number.isSafeInteger(plannedPopulation)||!Number.isSafeInteger(survey.maxPopulation)||plannedPopulation+gain>survey.maxPopulation))continue;
    if(reservations?.skipped.some(item=>item.record.source==='building'&&item.record.buildingId===b.buildingId))continue;
    const costs = (row.consume ?? []).map(([id, num]) => ({ id, num: Number(num) }));
    const missing = costs.filter(item => free(item.id) < item.num);
    if (missing.length && missing.every(item => craftable.has(item.id))) buildingSupplies.push({ source:'building', buildingId:b.buildingId,
      construction:{kind:b.level === 0 ? 'build' : 'upgrade', population:gain}, requirements:costs });
  }
  const productionRecords = settings ? [
    { source: 'merchant', requirements: weeklyNeeds.map(([id, num]) => ({ id, num })) },
    ...(reservations ? reservations.accepted.filter(row=>row.source==='cargo')
      : [{source:'cargo',requirements:[...cargoNeeds].map(([id,num])=>({id,num}))}]),
    ...survey.orders.filter((order, i) => ['reserved', 'missing', 'disabled'].includes(orderDecisions[i]?.status))
      .map(order => ({ source: 'resident', order, requirements: order.requirements })),
    ...buildingSupplies,
    ...extraDemand.filter(record=>!record.speedUpOnly && !reservations?.skipped.some(item=>item.record===record)).map(record => {
      if (record.source !== 'guildShip' || !record.protectStock) return record;
      return { ...record, requirements: record.requirements.map(({ id, num }) => {
        const modeled = (settings.factory.demandPriority.includes('merchant') ? weeklyHeld.get(id) ?? 0 : 0) +
          (settings.factory.demandPriority.includes('cargo') ? cargoHeld.get(id) ?? 0 : 0);
        return { id, num: num + Math.max(0, have(id) - Math.max(0, free(id)) - modeled) };
      }) };
    }),
  ].filter(record=>activityProductionEnabled(settings,record.source)) : [];
  const sourceCache = new Map();
  const productionSourcesFor = id => {
    if(sourceCache.has(id))return sourceCache.get(id);
    const depends = (product, visited = new Set()) => {
      if(product===id)return true;
      if(visited.has(product))return false;
      visited.add(product);
      const recipe=produceRows.find(row=>row.itemId===product), crop=rowsOf(config,'FarmlandPlantCfg').find(row=>row.id===product);
      return [...(recipe?.costItem??[]),...(crop?.material?[crop.material]:[])].some(([material])=>depends(material,visited));
    };
    const sources=[...new Set(productionRecords.filter(record=>record.source!=='factory'&&record.requirements.some(item=>depends(item.id))).map(record=>record.source))];
    sourceCache.set(id,sources);return sources;
  };
  let detailedNeeds = settings ? settingDemands(survey, config, productionRecords, settings.factory.demandPriority, { canCollect }) : null;
  reservationSource = 'factory';
  const demandKnown = factoryDemandKnown && !survey.orderCheckError && survey.productionInputsKnown !== false
    && survey.factories.every(b => Array.isArray(b.factory.factoryQ) && Array.isArray(b.factory.finishedProducts));
  const refill = demandKnown && survey.stockKnown !== false && settings?.factory.produce && enabled('startProduce')
    ? activeFactoryRefills(survey, config, settings, usage) : { byBuilding:new Map(), state:null };
  const refillNow = survey.serverNow ?? now;
  const nativeRefill = survey.autoProduceForever || survey.autoProduceEndTime > refillNow;
  const existingOutput = new Map(), refillTargets = new Map(), refillRoots = new Set(), refillRecords = [];
  const recordOutput = (id, num) => existingOutput.set(id,(existingOutput.get(id) ?? 0)+num);
  if (refill.byBuilding.size) for (const b of survey.factories) {
    for (const job of b.factory.factoryQ) recordOutput(job.productId,1);
    for (const item of b.factory.finishedProducts) recordOutput(item.id,Number(item.num));
  }
  const refillMaterialsReady = recipe => (recipe.costItem ?? []).every(([id,num]) => free(id,'factory') >= num);
  for (const b of survey.factories) {
    if (batches.has(b.buildingId) || b.buildStartTime || b.buildFinishTime || nativeRefill && b.factory.autoProductId) continue;
    const queued = rule => b.factory.factoryQ.some(job => !job.finishTime && job.productId === rule.productId);
    const rules = (refill.byBuilding.get(b.buildingId) ?? []).filter(rule =>
      produceRows.includes(rule.recipe) && (queued(rule) || have(rule.productId)+(existingOutput.get(rule.productId) ?? 0) < rule.goal));
    const ready = rules.find(rule => queued(rule) || refillMaterialsReady(rule.recipe));
    if (ready) refillTargets.set(b.buildingId,ready);
    for (const rule of new Set([rules[0],ready].filter(Boolean))) {
      refillRoots.add(rule.productId);
      refillRecords.push({ source:'factory', requirements:[{ id:rule.productId,num:rule.goal }] });
      notes.push(buildingName(b) + '强制补' + name(rule.productId) + '至 ' + rule.goal + ' 件' +
        (queued(rule) || refillMaterialsReady(rule.recipe) ? '' : ' · 等待上游补料'));
    }
  }
  const refillNeeds = refillRecords.length ? settingDemands(survey,config,refillRecords,['factory'],{canCollect}) : new Map();
  const refillPlanned = new Map();
  const refillInput = id => !refillRoots.has(id) && (refillNeeds.get(id)?.num ?? 0) > (refillPlanned.get(id) ?? 0);
  const refillRank = (building,id,projected = have(id)+(existingOutput.get(id) ?? 0), includeQueue = false) => {
    const target = refillTargets.get(building.buildingId);
    if (target?.productId === id && (projected < target.goal ||
      includeQueue && building.factory.factoryQ.some(job => !job.finishTime && job.productId === id))) return -3;
    return canCollect(building) && refillInput(id) ? -2 : Infinity;
  };
  const actualDemand = row => Object.entries(detailedNeeds?.get(row.itemId)?.productionBySource ?? {})
    .some(([source, num]) => source !== 'factory' && num > 0);
  if(detailedNeeds)for(const crop of rowsOf(config,'FarmlandPlantCfg')) {const need=detailedNeeds.get(crop.id),seed=detailedNeeds.get(crop.material?.[0]);if(need?.num>0 && seed?.num>0)notes.push('生产依赖：缺'+name(crop.id)+' '+need.num+' → 缺'+name(crop.material[0])+' '+seed.num+' → 种子厂按需求补产'+(settings.factory.cooperateNative?'（已允许调整原生自动目标）':'（原生协同尚未开启）'));}
  if (enabled('farm') && settings && survey.autoFarming && (settings.farm.customPlant || !settings.farm.autoPlant)) {
    actions.push({ kind: 'farm', request: 'SetAutoFarmingRequest', response: null, body: { isOn: false }, label: '暂停游戏内自动种植，应用当前种植设置' });
  }
  if (enabled('farm') && !survey.autoFarming && (!settings || settings.farm.autoPlant || settings.farm.customPlant)) {
    const crops = rowsOf(config, 'FarmlandPlantCfg');
    const planted = new Map();
    const autoHarvestable = canCollect({ type: '农田' });
    const plots = survey.buildings.filter(b => b.type === '农田' && b.level > 0 && !b.buildStartTime && !b.buildFinishTime);
    for (const b of plots) {
      const crop = crops.find(r => r.id === b.farm?.productId);
      if (!crop) continue;
      planted.set(crop.id, (planted.get(crop.id) ?? 0) + crop.produceNum);
    }
    const custom = settings?.farm.customPlant ? new Map(settings.farm.crops.map((row, priority) => [row.id, { ...row, priority }])) : null;
    const shortage = id => !custom && !autoHarvestable ? 0 : Math.max(0, (custom ? (custom.get(id)?.target ?? 0) - have(id)
      : settings ? Math.max(detailedNeeds.get(id)?.num ?? 0, refillNeeds.get(id)?.num ?? 0) : (weeklyGap.get(id) ?? 0) + (demand.get(id) ?? 0)) - (planted.get(id) ?? 0));
    const projected = id => have(id) + (planted.get(id) ?? 0);
    for (const crop of crops) {
      if (shortage(crop.id) > 0 && free(crop.material[0]) < crop.material[1])
        notes.push(name(crop.id) + ' 订单缺 ' + shortage(crop.id) + '，种植需要' + name(crop.material[0]));
    }
    for (const b of plots.filter(b => !b.farm?.productId)) {
      const choices = crops.filter(r => free(r.material[0]) >= r.material[1]
        && projected(r.id) < survey.stockCap * 5 && (custom ? custom.has(r.id) && shortage(r.id) > 0 : settings || !weeklyGap.has(r.id) || shortage(r.id) > 0));
      choices.sort((a, b) => (custom ? custom.get(a.id).priority - custom.get(b.id).priority : 0)
        || shortage(b.id) - shortage(a.id) || projected(a.id) - projected(b.id) || a.time - b.time);
      const crop = choices[0];
      if (!crop) continue;
      reserve(crop.material[0], crop.material[1]);
      const need = shortage(crop.id);
      planted.set(crop.id, (planted.get(crop.id) ?? 0) + crop.produceNum);
      actions.push({ kind: 'farm', request: 'FarmPlantRequest', response: 'OkResponse',
        body: { args: [{ buildingId: b.buildingId, productId: crop.id }] },
          ...(!custom && need ? {demandSources:productionSourcesFor(crop.id)} : {}),
        costs: [{ id: crop.material[0], num: crop.material[1] }],
        label: '农田播种 ' + name(crop.id) + (need ? '（订单缺 ' + need + '）' : ''),
      });
    }
  }
  const incoming = new Map();
  const activeFactoryOutput = new Map();
  const productionNow = survey.serverNow ?? now;
  // 留在建筑里的成品仍占游戏仓容，入库后才可用于订单或施工。
  const collectibleIncoming = new Map();
  const addIncoming = (id, num, collectible) => {
    incoming.set(id, (incoming.get(id) ?? 0) + num);
    if (collectible) collectibleIncoming.set(id, (collectibleIncoming.get(id) ?? 0) + num);
  };
  const projectedStock = id => have(id) + (incoming.get(id) ?? 0) - (borrowedTotals.get(id) ?? 0);
  const replacementJobs = new Map();
  for (const building of survey.factories) {
    const collectible = canCollect(building);
    for (const job of building.factory.factoryQ ?? []) {
      addIncoming(job.productId, 1, collectible);
      if (collectible && job.finishTime > productionNow)
        activeFactoryOutput.set(job.productId, (activeFactoryOutput.get(job.productId) ?? 0) + 1);
    }
    for (const item of building.factory.finishedProducts ?? []) addIncoming(item.id, Number(item.num), collectible);
  }
  const activeNativeProduction = survey.autoProduceForever || survey.autoProduceEndTime > (survey.serverNow ?? now);
  const timing = createProductionTiming({config, ...survey.productionTiming, stock:survey.stock, serverNow:survey.serverNow ?? now});
  const deferrals = (usage.factoryDeferrals ?? []).filter(row => row.worldId === exactAutomationId(survey.player?.worldId)
    && row.playerId === exactAutomationId(survey.player?.playerId));
  const moves = new Map(), restoring = new Set();
  function deferJob(b, move) {
    const buildingId = b.buildingId, { job, fastProducts, refill, priorityShift } = move;
    moves.set(buildingId, move);
    actions.push({ kind:'startProduce', request:'CancelFactoryProduceRequest', response:null, body:{ buildingId, index:job.idx },
      verify:{ productId:job.productId, fastProducts, capacity:survey.factorySlots, ...(refill ? { refill } : {}),
        ...(priorityShift ? { priorityShift:true, expectedQueue:JSON.stringify(factoryProductionSnapshot({building:survey.factories},buildingId)?.queue) } : {}) }, costs:[],
      label:`${buildingName(b)}将待开工的${name(job.productId)}退回待排产，${refill || priorityShift ? '腾位给' : '先完成'}${fastProducts.map(name).join('、')}` });
  }
  if (settings?.factory.produce && enabled('startProduce') && demandKnown && survey.factoryDeferralSupported !== false) for (const b of survey.factories) {
    if (blockedFactory(b) || b.buildStartTime || b.buildFinishTime || batches.get(b.buildingId)?.locked
      || deferrals.some(row => !row.confirmed && row.buildingId === b.buildingId)) continue;
    const queue = factoryProductionSnapshot({building:survey.factories}, b.buildingId)?.queue;
    if (!(queue?.[0]?.finishTime > (survey.serverNow ?? now) + 1)) continue;
    const duration = id => timing.factory(produceRows.find(recipe => recipe.itemId === id && recipe.buildType === b.type), {building:b});
    let move;
    if (!(activeNativeProduction && b.factory.autoProductId) && !batches.has(b.buildingId)) {
      const priority = settings.factory.demandPriority;
      const waitingProducts = new Set(queue.filter(job => !job.finishTime).map(job => job.productId));
      const rank = id => {
        const forcedRank = refillRank(b,id,projectedStock(id),true);
        if (Number.isFinite(forcedRank)) return forcedRank;
        if (!settings.factory.demandFirst || !canCollect(b)) return Infinity;
        const need = detailedNeeds?.get(id);
        if (!need) return Infinity;
        const waiting = waitingProducts.has(id);
        // 在产先按来源优先级覆盖需求，仍依赖本厂待开工任务的份额才参与抢占。
        let active = activeFactoryOutput.get(id) ?? 0;
        for (const [index, source] of priority.entries()) {
          if (source === 'factory') continue;
          const queued = need.queuedBySource[source] ?? 0;
          if (need.productionBySource[source] > 0 || (waiting && queued > active)) return index;
          active = Math.max(0, active - queued);
        }
        return Infinity;
      };
      const target = produceRows.filter(recipe => recipe.buildType === b.type && recipe.unlockLevel <= b.level &&
        Number.isFinite(rank(recipe.itemId)) && (waitingProducts.has(recipe.itemId)
          || projectedStock(recipe.itemId) < survey.stockCap &&
            (recipe.costItem ?? []).every(([id,num]) => free(id,priority[rank(recipe.itemId)] ?? 'factory') >= num)))
        .sort((a,other) => Number(fastProduction(duration(other.itemId))) - Number(fastProduction(duration(a.itemId)))
          || rank(a.itemId)-rank(other.itemId))[0];
      const lanes = timing.lanes(b);
      if (target && (lanes.expiresAt == null || lanes.expiresAt > Math.max(...queue.map(job=>job.finishTime))))
        move = factoryPriorityDeferral(queue,target.itemId,rank,duration,lanes.count,survey.serverNow ?? now);
    }
    move ??= factoryQueueDeferral(queue, duration);
    if (move) deferJob(b, move);
  }
  const jointSurvey = () => {
    const planned = actions.filter(step => ['build','upgrade','weekFactory'].includes(step.kind));
    const stock = new Map(survey.stock);
    for (const step of planned) for (const {id,num} of step.costs)
      stock.set(id, Math.max(0, (stock.get(id) ?? 0) - num));
    return { ...survey, stock, reservedConstruction:new Set(planned.map(step => step.body.buildingId)),
      constructionBudget:{build:enabled('build') && settings ? Math.max(0, limitOrUnlimited(settings.building.maxBuilds) - buildCount) : 0,
        upgrade:enabled('upgrade') && settings ? Math.max(0, maxUpgrades - upgradeCount) : 0,
        population:Number.isSafeInteger(survey.maxPopulation) && Number.isSafeInteger(plannedPopulation)
          ? Math.max(0, survey.maxPopulation - plannedPopulation) : 0},
      factories:moves.size ? survey.factories.map(b => {
        const move = moves.get(b.buildingId);
        return move ? { ...b, factory:{ ...b.factory, factoryQ:b.factory.factoryQ.filter(job => job.idx !== move.job.idx) } } : b;
      }) : survey.factories };
  };
  const orderLabel = record => record.order ? `${record.order.workerName}（居民 ${record.order.index}）`
    : record.buildingId || (record.cargoIndex != null ? `贸易港 ${record.cargoIndex} 号船` : demandSourceNames.get(record.source));
  const readyResidents = jointPreview ? survey.orders.filter((_,index) => orderDecisions[index]?.status === 'ready')
    .map(order => ({source:'resident',order,requirements:order.requirements})) : [];
  const jointRecords = jointPreview ? [...readyResidents,...productionRecords].map(record => ({ ...record, label: orderLabel(record) })) : productionRecords;
  const upgradesAtJoint = upgradeCount;
  const joint = enabled('startProduce') && demandKnown
    ? productionAdvice(jointSurvey(), produceRows, jointRecords, settings, timing, config, { preview: jointPreview, pendingPetMaterials }) : null;
  const jointRank = (building, id) => joint?.timeline?.findIndex(job => job.machineId.startsWith(building.buildingId + ':') && job.itemId === id) ?? -1;
  const productionBuildings = settings && enabled('startProduce') && survey.productionInputsKnown !== false
    ? survey.factories.filter(b => !blockedFactory(b) && b.level > 0
      && Array.isArray(b.factory.factoryQ) && Array.isArray(b.factory.finishedProducts)
      && (settings.factory.produce || settings.factory.cooperateNative && activeNativeProduction && b.factory.autoProductId)) : [];
  const { dependencies, products } = factoryMaterialNeeds(productionBuildings, produceRows, { settings, capacity: survey.factorySlots,
    stockCap: survey.stockCap, free, projectedStock, detailedNeeds, buildingName, activeNativeProduction, demandKnown, canCollect });
  if (dependencies.length) {
    const priority = settings.factory.demandPriority;
    const heldForOrders = id => (priority.includes('merchant') ? weeklyHeld.get(id) ?? 0 : 0)
      + (priority.includes('cargo') ? cargoHeld.get(id) ?? 0 : 0);
    detailedNeeds = settingDemands(survey, config, productionRecords, priority, { dependencies, products, free, heldForOrders, canCollect });
  }
  const currentDemandTypes = new Set(allProduceRows.filter(actualDemand).map(row => row.buildType));
  const factoryReasons = new Map();
  const factoryQueue = [];
  const nativeFactories = [];
  const constructionGap = id => buildMaterials.has(id)
    ? Math.max(0, buildMaterials.get(id).num - free(id) - (collectibleIncoming.get(id) ?? 0)) : 0;
  const activeNeed = id => (detailedNeeds?.get(id)?.num ?? 0) > 0;
  const dependencyRank = id => detailedNeeds?.get(id)?.dependency > 0 ? detailedNeeds.get(id).dependencyRank : Infinity;
  const actualShortage = id => Object.entries(detailedNeeds?.get(id)?.productionBySource ?? {})
    .reduce((num, [source, amount]) => num + (source === 'factory' ? 0 : amount), 0);
  function factoryMaterialSource(need) {
    const priority = Math.min(need?.dependencyRank ?? Infinity, need?.priority ?? Infinity);
    const source = settings?.factory.demandPriority[priority] ?? 'factory';
    if (source === 'factory' && !(need?.dependency > 0) && settings?.factory.demandFirst &&
        reservations?.bySource.get('petAdvance')?.size) return null;
    return source;
  }

  const deferredFactoryQueues = [];
  for (const b of survey.factories) {
    if (!enabled('startProduce')) break;
    if (blockedFactory(b)) { factoryReasons.set(b.buildingId, '已在设置中禁用此工厂'); continue; }
    const recipes = produceRows.filter(row => row.buildType === b.type && row.unlockLevel <= b.level);
    const batch = batches.get(b.buildingId);
    const currentTarget = activeNativeProduction ? b.factory.autoProductId : null;
    const forcedTarget = refillTargets.get(b.buildingId);
    const forceRank = id => currentTarget || batch ? Infinity : refillRank(b,id,projectedStock(id));
    const demandPriority = settings?.factory.demandPriority;
    const contributes = canCollect(b);
    // 回落必须以实际回读的库存和队列为依据，不能把本轮尚未发送的生产计划当成已完成。
    const hasActualDemand = contributes && currentDemandTypes.has(b.type);
    const cooperate = currentTarget && settings?.factory.cooperateNative;
    const ready = b.level > 0;
    const upgrading = b.buildStartTime > 0 || b.buildFinishTime > 0;
    const native = cooperate && ready && !upgrading && !batch?.locked ? { building: b, recipes, currentTarget, hasActualDemand, contributes } : null;
    if (native) nativeFactories.push(native);
    const adjusting = moves.has(b.buildingId) || deferrals.some(row => !row.confirmed && row.buildingId === b.buildingId);
    const canQueue = (!settings || settings.factory.produce) && !adjusting && !batch?.locked;
    const capacity = Number.isSafeInteger(survey.factorySlots) && survey.factorySlots > 0 ? survey.factorySlots : null;
    const queue = Array.isArray(b.factory.factoryQ) ? b.factory.factoryQ : null;
    const planned = [];
    const promoted = !forcedTarget && canQueue && !currentTarget && demandKnown
      ? recipes.find(recipe => {
        const id = recipe.itemId;
        if (!deferrals.some(row => row.confirmed && row.buildingId === b.buildingId && row.priorityTarget === id) ||
          queue?.some(job => !job.finishTime && job.productId === id) || !actualDemand(recipe) || projectedStock(id) >= survey.stockCap) return false;
        const source = factoryMaterialSource(detailedNeeds?.get(id));
        return (recipe.costItem ?? []).every(([item,num]) => free(item,source) >= num);
      }) : null;
    const durations = new Map(recipes.map(recipe => [recipe.itemId, timing.factory(recipe, {building:b})]));
    const fast = id => fastProduction(durations.get(id));
    const quick = id => settings?.factory.keepStock > 0 && fast(id);
    const deferredFor = id => deferrals.find(row => row.confirmed && row.buildingId === b.buildingId
      && row.productId === id && !restoring.has(row.key));
    const firstDemand = joint?.timeline?.filter(job => job.kind === 'production' && job.machineId.startsWith(b.buildingId + ':'))
      .sort((a,b) => a.start - b.start)[0];
    const scheduledRefills = new Set(joint?.timeline?.filter(job => job.kind === 'restock' && job.machineId.startsWith(b.buildingId + ':'))
      .map(job => job.itemId));
    const observedEnd = Math.max(0, ...(queue ?? []).map(job => (job.finishTime || 0) - (survey.serverNow ?? now)));
    const reasonFor = row => {
      const id = row.itemId;
      const need = contributes ? detailedNeeds?.get(id) : null;
      const deferred = deferredFor(id);
      const refillPriority = Number.isFinite(forceRank(id));
      reservationSource = refillPriority ? 'factory' : factoryMaterialSource(need);
      if (projectedStock(id) >= survey.stockCap) return '库存、待收和在产合计已达 ' + survey.stockCap;
      if (forcedTarget && projectedStock(forcedTarget.productId) < forcedTarget.goal && id !== forcedTarget.productId &&
          refillMaterialsReady(forcedTarget.recipe)) return '本厂优先强制补库';
      if (promoted && id !== promoted.itemId && !planned.includes(promoted.itemId)
        && (fast(promoted.itemId) || !fast(id))) return '先安排优先级已上调的产物';
      if (deferred && ((queue ?? []).some(job => fast(job.productId)) || planned.some(fast))) return '等待本厂秒级产物完成后重排';
      const unblocksFactory = (need?.dependency ?? 0) > 0;
      if (!deferred && cooperate && demandKnown && !hasActualDemand && !unblocksFactory && !quick(id)) return '原生满仓自动换产负责常规备货';
      if (!refillPriority && !deferred && settings && (projectedStock(id) >= (quick(id) ? survey.stockCap : settings.factory.keepStock) || (currentTarget === id && !quick(id))
        || (cooperate && demandKnown && !hasActualDemand && id === recipes[0]?.itemId && !quick(id)))
        && !unblocksFactory && !(contributes && settings.factory.demandFirst && (currentTarget ? actualShortage(id) > 0 : activeNeed(id)))) {
        return projectedStock(id) >= settings.factory.keepStock ? '已达到设置的备货水位 ' + settings.factory.keepStock : '游戏自动生产负责常规补货';
      }
      if (quick(id) && !unblocksFactory && !(contributes && actualDemand(row))) {
        const protectedInput = (row.costItem ?? []).find(([material, amount]) =>
          free(material,reservationSource,true) - amount < Math.min(have(material), detailedNeeds?.get(material)?.required ?? 0));
        if (protectedInput) return name(protectedInput[0]) + '已为高优需求预留';
      }
      if (!refillPriority && !fast(id) && firstDemand && id !== firstDemand.itemId && !unblocksFactory && !actualDemand(row)) {
        const occupiedSeconds = planned.reduce((total, product) => total + (durations.get(product)?.seconds ?? Infinity), observedEnd);
        if (occupiedSeconds + (durations.get(id)?.seconds ?? Infinity) > firstDemand.start) return '生产位预留给优先需求，等待下一批补货';
      }
      const available = item => free(item,reservationSource,fast(id));
      return (row.costItem ?? []).filter(([item, n]) => available(item) < n)
        .map(([item, n]) => name(item) + '需要 ' + n + '，可用 ' + available(item)).join('；');
    };
    const room = ready && queue && capacity !== null ? Math.max(0, capacity - queue.length) : 0;
    let queueReason = batch?.locked ? (batch.note || '手动插单正等待队列确认') :
      adjusting ? '已安排调整等待队列，回读后重新排产' : !canQueue ? '普通排产关闭' : !ready ? '工厂尚未建成'
      : !queue || capacity === null ? '生产队列未同步' : !room ? '游戏队列已满' : '';
    deferredFactoryQueues.push({ fillQueue, finish() {
      if (queueReason) factoryReasons.set(b.buildingId, queueReason);
      factoryQueue.push({ buildingId: b.buildingId, type: b.type, level: b.level, name: buildingName(b),
        capacity, occupied: queue?.length ?? null, nativeTarget: currentTarget ? name(currentTarget) : null,
        planned, reason: queueReason || (room && planned.length === room ? '计划填满游戏队列' : '') });
    } });

    function fillQueue(phase) {
      if (phase !== 'fast' && batch?.nextId && projectedStock(batch.nextId) < survey.stockCap) {
        queueReason ||= batch.note || '空位优先用于已确认的手动排产';
        return;
      }
      const full = phase === 'fast' && canQueue && ready && !upgrading && demandKnown && survey.factoryDeferralSupported !== false
        && capacity && queue?.length === capacity && !queue.some(job => fast(job.productId))
        ? factoryProductionSnapshot({building:survey.factories}, b.buildingId)?.queue : null;
      const release = full?.[0]?.finishTime > (survey.serverNow ?? now) + 1
        ? full.slice(1).findLast(job => !job.finishTime && knownProductionTime(durations.get(job.productId))) : null;
      while (canQueue && planned.length < room + Number(Boolean(release))) {
        const reasons = [];
        const cand = recipes.filter(row => {
           if (phase === 'fast' && !fast(row.itemId) || phase === 'dependencies' && (!contributes || !Number.isFinite(dependencyRank(row.itemId)))) return false;
          // 为尚未入队的快产腾位时，库存空量必须已经存在。
          if (release && have(row.itemId) + (incoming.get(row.itemId) ?? 0) >= survey.stockCap) return false;
          const reason = reasonFor(row);
          if (reason) reasons.push(name(row.itemId) + '：' + reason);
          return !reason;
        });
        if (!cand.length) {
          if (phase === 'all') queueReason = reasons.join('；') || unavailableRecipes.get(b.type) || '当前等级没有已解锁的生产配方';
          break;
        }
        const customRank = row => contributes && settings?.factory.demandFirst && activeNeed(row.itemId) ? detailedNeeds.get(row.itemId).priority : Infinity;
        const refillOrder = (a,b2) => {
          if (!scheduledRefills.has(a.itemId) && !scheduledRefills.has(b2.itemId)) return 0;
          const first = jointRank(b,a.itemId), second = jointRank(b,b2.itemId);
          if (first >= 0 && second >= 0) return first-second;
          const refillPriority = demandPriority.indexOf('factory');
          const rank = row => scheduledRefills.has(row.itemId) ? Math.min(customRank(row),refillPriority) : customRank(row);
          return rank(a)-rank(b2);
        };
        const compareCustom = (a, b2) => forceRank(a.itemId) - forceRank(b2.itemId) ||
          Number(fast(b2.itemId)) - Number(fast(a.itemId)) || (contributes ? dependencyRank(a.itemId) - dependencyRank(b2.itemId) : 0)
           || refillOrder(a,b2)
           || (contributes && settings.factory.demandFirst
          ? Number(actualShortage(b2.itemId) > 0) - Number(actualShortage(a.itemId) > 0) : 0)
          || customRank(a) - customRank(b2)
          || (jointRank(b, a.itemId) >= 0 && jointRank(b, b2.itemId) >= 0 ? jointRank(b, a.itemId) - jointRank(b, b2.itemId) : 0)
          || Number(!!deferredFor(b2.itemId)) - Number(!!deferredFor(a.itemId))
          || (Number.isFinite(dependencyRank(a.itemId)) || Number.isFinite(customRank(a)) ? durations.get(a.itemId).seconds - durations.get(b2.itemId).seconds : 0)
           || (contributes && settings.factory.demandFirst ? (detailedNeeds.get(b2.itemId)?.num ?? 0) - (detailedNeeds.get(a.itemId)?.num ?? 0) : 0)
          || projectedStock(a.itemId) - projectedStock(b2.itemId) || durations.get(a.itemId).seconds - durations.get(b2.itemId).seconds;
         const best = cand.sort(settings ? compareCustom : (a, b2) => (contributes ? (weeklyGap.get(b2.itemId) ?? 0) - (weeklyGap.get(a.itemId) ?? 0)
           || (cargoGap.get(b2.itemId) ?? 0) - (cargoGap.get(a.itemId) ?? 0)
           || (demand.get(b2.itemId) ?? 0) - (demand.get(a.itemId) ?? 0)
           || constructionGap(b2.itemId) - constructionGap(a.itemId) : 0)
          || projectedStock(a.itemId) - projectedStock(b2.itemId)
          || a.produceTime - b2.produceTime)[0];
        if (release && native && !cand.some(row => row.itemId === currentTarget)) {
          native.fastTarget = best;
          queueReason = '原生自动目标先改为' + name(best.itemId) + '，回读后再腾位';
          break;
        }
        const allocation = contributes ? detailedNeeds?.get(best.itemId) : null;
        const deferred = deferredFor(best.itemId);
        if (deferred) restoring.add(deferred.key);
        const refillPriority = Number.isFinite(forceRank(best.itemId));
        reservationSource = refillPriority ? 'factory' : factoryMaterialSource(allocation);
        if (release) {
          const thresholds = (best.costItem ?? []).map(([id, num]) => ({ id, min: Number(num) + Math.max(0, have(id) - free(id,reservationSource,true)) }));
          deferJob(b, { job: release, fastProducts: [best.itemId], refill: { id:best.itemId, thresholds } });
          queueReason = '先腾出一个生产位给' + name(best.itemId);
        }
        for (const [id, n] of best.costItem ?? []) reserve(id, n, fast(best.itemId));
        const need = contributes ? demand.get(best.itemId) ?? 0 : 0;
        const weeklyNeed = contributes ? weeklyGap.get(best.itemId) ?? 0 : 0;
        const cargoNeed = contributes ? cargoGap.get(best.itemId) ?? 0 : 0;
        const buildNeed = contributes ? constructionGap(best.itemId) : 0;
        const projected = projectedStock(best.itemId);
        // The account may already be at its storage limit. Only run a dependent
        // job after enough resident deliveries have actually freed that stock.
        let needsConfirmedBorrow = Math.max(0, have(best.itemId) + (incoming.get(best.itemId) ?? 0) + 1 - survey.stockCap);
        const initialNeed = initialWeeklyGap.get(best.itemId) ?? 0;
        if (weeklyNeed && initialNeed) initialWeeklyGap.set(best.itemId, initialNeed - 1);
        else if (weeklyNeed && borrowedTotals.has(best.itemId)) {
          const replacement = (replacementJobs.get(best.itemId) ?? 0) + 1;
          replacementJobs.set(best.itemId, replacement);
          needsConfirmedBorrow = Math.max(needsConfirmedBorrow, replacement);
        }
        addIncoming(best.itemId, 1, contributes);
        let source;
        const dependencyTargets = allocation?.dependency > 0 ? allocation.dependencyTargets : null;
        if (allocation) {
          const need = allocation;
          need.num = Math.max(0, need.num - 1);
          const consumeSource = need.productionBySource[dependencySource] > 0 ? dependencySource
            : demandPriority.find(key => key !== 'factory' && (need.productionBySource[key] ?? 0) > 0)
              ?? (need.productionBySource.factory > 0 ? 'factory' : null);
          if (consumeSource) need.productionBySource[consumeSource]--;
          if (need.dependency > 0) need.dependency--;
          source = dependencyTargets ? dependencySource : consumeSource;
          need.priority = settings.factory.demandPriority.findIndex(source => (need.productionBySource[source] ?? 0) > 0);
          if (need.priority < 0) need.priority = Infinity;
        }
        const sourceTitle = source !== 'factory' ? demandSourceNames.get(source) : null;
        if (need > 0 && !weeklyNeed && !cargoNeed) demand.set(best.itemId, need - 1);
        if (contributes) credit(best.itemId, 1);
        const displayFactory = buildingName(b);
        const displayProduct = name(best.itemId);
        const fastStock = quick(best.itemId) || Boolean(release);
        const reason = deferred ? '恢复退回的等待任务'
          : refillPriority ? (forcedTarget?.productId === best.itemId ? '强制补库至 ' + forcedTarget.goal + ' 件' : '强制补库的上游原料')
          : dependencyTargets ? `补下游原料（${dependencyTargets.join('、')}）`
          : weeklyNeed ? `周订单缺 ${weeklyNeed} 件` + (needsConfirmedBorrow ? '，居民交单后补回' : '') : cargoNeed ? `贸易港缺 ${cargoNeed} 件`
          : need ? `居民订单缺 ${need} 件` : buildNeed ? `${buildMaterials.get(best.itemId).name}建造缺 ${buildNeed} 件`
             : sourceTitle ? `补${sourceTitle}需求` : !contributes ? '备货，完工后产物留在建筑内'
               : `补库存，排入后预计共 ${projected + 1} 件（含待收和在产）`;
        actions.push({
          kind: 'startProduce',
          request: 'StartFactoryProduceRequest',
          response: null,
          body: { buildingId: b.buildingId, productId: best.itemId },
          verify: { capacity: survey.factorySlots, ...(fastStock ? {fastStock:true} : {}) },
          eligibilityKey:factoryRecipeAvailability(best,survey.festivals,survey.serverNow??now).signature+':'+b.level,
          productionSource: source,
          demandSources:dependencyTargets || weeklyNeed || cargoNeed || need || buildNeed || sourceTitle ? productionSourcesFor(best.itemId) : [],
          demandDriven: Boolean(deferred || dependencyTargets || weeklyNeed || cargoNeed || need || buildNeed || sourceTitle),
          ...(deferred ? { deferredFactoryKey:deferred.key } : {}),
          ...(fastStock ? {fastStock:true} : {}),
          productionSeconds:durations.get(best.itemId)?.seconds, timingSource:durations.get(best.itemId)?.source,
          ...(currentTarget ? { nativeProduction: true } : {}),
          ...(dependencyTargets ? { demandPriority: -1, dependencyTargets, productionSourceLabel: dependencyLabel }
            : source && source !== 'factory' ? { demandPriority: demandPriority.indexOf(source) } : {}),
          costs: (best.costItem ?? []).map(([id, num]) => ({ id, num: Number(num) })),
          ...(needsConfirmedBorrow ? { needsConfirmedBorrow } : {}),
          displayFactory, displayProduct,
          label: `${displayFactory}安排生产${displayProduct} 1 件，耗时 ${durationText(fast(best.itemId) ? durations.get(best.itemId).seconds : best.produceTime)}。${reason}`,
        });
        planned.push(best.itemId);
        if (refillPriority) refillPlanned.set(best.itemId,(refillPlanned.get(best.itemId) ?? 0)+1);
      }
    }
  }
  // 在用料与仓容允许时，先安排秒级产物，其余空位再补生产依赖和其他需求。
  if (settings) for (const queue of deferredFactoryQueues) queue.fillQueue('fast');
  if (dependencies.length) for (const queue of deferredFactoryQueues) queue.fillQueue('dependencies');
  for (const queue of deferredFactoryQueues) { queue.fillQueue('all'); queue.finish(); }
  for (const { building: b, recipes, currentTarget, hasActualDemand, fastTarget, contributes } of nativeFactories) {
    if (moves.has(b.buildingId) || deferrals.some(row => !row.confirmed && row.buildingId === b.buildingId)) continue;
    const desired = recipes.filter(row => contributes && (actualShortage(row.itemId) > 0 || detailedNeeds.get(row.itemId)?.dependency > 0)
      && projectedStock(row.itemId) < survey.stockCap);
    const availableFor = (row, id) => free(id, factoryMaterialSource(detailedNeeds.get(row.itemId)));
    const choices = desired.filter(row => (row.costItem ?? []).every(([id, n]) => availableFor(row, id) >= n));
    const priorityOf = row => settings.factory.demandPriority.findIndex(source =>
      source !== 'factory' && (detailedNeeds.get(row.itemId).productionBySource[source] ?? 0) > 0);
    const isFast = row => fastProduction(timing.factory(row, { building:b }));
    choices.sort((a, other) => Number(isFast(other)) - Number(isFast(a)) || dependencyRank(a.itemId) - dependencyRank(other.itemId)
      || priorityOf(a) - priorityOf(other) || Number(other.itemId === currentTarget) - Number(a.itemId === currentTarget)
      || actualShortage(other.itemId) - actualShortage(a.itemId));
    const fallback = !fastTarget && demandKnown && !hasActualDemand;
    const best = fastTarget ?? (fallback ? recipes[0] : choices[0]);
    if (!best || best.itemId === currentTarget) {
      if (desired.length && !choices.length) notes.push(buildingName(b) + '原生协同等待原料：' + desired.map(row =>
        name(row.itemId) + '：' + (row.costItem ?? []).filter(([id, n]) => availableFor(row, id) < n)
          .map(([id, n]) => name(id) + '需' + n + '，可用' + availableFor(row, id) + '，缺' + (n - availableFor(row, id))).join('；')).join('；'));
      if (!demandKnown && !hasActualDemand) notes.push(buildingName(b) + '：生产需求未同步，暂不恢复原生目标');
      continue;
    }
    actions.push({ kind: 'startProduce', request: 'SetFactoryAutoProduceRequest', response: null,
      body: { buildingId: b.buildingId, productId: best.itemId }, previousProduct: currentTarget,
      demandSources:fallback ? [] : productionSourcesFor(best.itemId),
      eligibilityKey: factoryRecipeAvailability(best, survey.festivals, survey.serverNow ?? now).signature + ':' + b.level,
      label: buildingName(b) + (fallback ? '：需求已满足，原生自动目标恢复为' : '：原生自动目标改为') + name(best.itemId) + '，保留当前生产队列',
      costs: [],
    });
  }
  const factoryBacklog = [];
  const queueDeferrals = [...moves].map(([buildingId, { job, fastProducts, refill }]) => ({ buildingId, productId:job.productId,
    reason:fastProducts.map(name).join('、') + (refill ? '待入队，计划腾出一个生产位' : '优先，计划退回待排产') }));
  for (const row of deferrals) queueDeferrals.push({ buildingId:row.buildingId, productId:row.productId,
    reason:!row.confirmed ? '退队结果待确认' : restoring.has(row.key) ? '已计划恢复排产，等待发送' : '优先任务待排，等待恢复排产' });
  if (detailedNeeds && enabled('startProduce')) {
    const recipes = new Map(produceRows.map(row => [row.itemId, row]));
    for (const [id, need] of detailedNeeds) {
      const sources = settings.factory.demandFirst || settings.factory.cooperateNative
        ? settings.factory.demandPriority.filter(source => source !== 'factory' && (need.productionBySource[source] ?? 0) > 0) : [];
      if (need.dependency > 0) sources.unshift(dependencySource);
      if (!sources.length) continue;
      const recipe = recipes.get(id);
      const factories = recipe ? factoryQueue.filter(row => recipe.buildType === row.type && recipe.unlockLevel <= row.level) : [];
      if (!factories.length) continue;
      const orderBacklog = sources.reduce((total, source) => total + (need.productionBySource[source] ?? 0), 0);
      const num = Math.min(need.num, Math.max(need.dependency, orderBacklog));
      if (!num) continue;
      const full = factories.every(row => row.capacity !== null && row.occupied !== null && row.occupied >= row.capacity);
      const plannedFull = factories.every(row => row.capacity !== null && row.occupied !== null && row.occupied + row.planned.length >= row.capacity);
      factoryBacklog.push({ id, name: name(id), num, factories: factories.map(row => row.name),
        sources: sources.map(source => demandSourceNames.get(source) ?? source),
        ...(need.dependency > 0 ? { dependencyTargets: need.dependencyTargets } : {}),
        reason: full ? '等待游戏队列空位' : plannedFull ? '排在本轮计划之后（计划尚未发送）' : !settings.factory.produce ? '等待原生生产或开启普通排产' : '等待材料、仓容或队列同步',
        priority: sources[0] === dependencySource ? -1 : settings.factory.demandPriority.indexOf(sources[0]) });
    }
  }
  for (const id of new Set(queueDeferrals.map(row => row.productId))) {
    const rows = queueDeferrals.filter(row => row.productId === id);
    const existing = factoryBacklog.find(row => row.id === id);
    const reason = [...new Set(rows.map(row => row.reason))].join(' · ');
    const factories = rows.map(row => buildingName(survey.factories.find(b => b.buildingId === row.buildingId) ?? {buildingId:row.buildingId}));
    if (existing) {
      existing.num = Math.max(existing.num, rows.length);
      existing.reason = reason;
    } else factoryBacklog.push({ id, name:name(id), num:rows.length, factories:[...new Set(factories)],
      sources:['工厂退回'], reason, priority:settings?.factory.demandPriority.length ?? 0 });
  }
  factoryBacklog.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name, 'zh-CN'));
  const factoryShortages = [];
  for (const [id, need] of detailedNeeds ?? []) {
    if (!need.dependencyMissing) continue;
    const { dependencyMissing, dependencyToCollect, dependencyInProduction, dependency, dependencyLabels } = need;
    const planned = Math.max(0, dependencyMissing - dependencyToCollect - dependencyInProduction - dependency);
    const reasons = [];
    if (dependencyToCollect) reasons.push(`待领取 ${dependencyToCollect}`);
    if (dependencyInProduction) reasons.push(`在产 ${dependencyInProduction}，等待完工`);
    if (dependency) {
      const recipes = produceRows.filter(row => row.itemId === id);
      const factories = factoryQueue.filter(row => recipes.some(recipe => recipe.buildType === row.type && recipe.unlockLevel <= row.level));
      if (!factories.length) {
        const unlocked = survey.factories.filter(b => recipes.some(r => r.buildType === b.type && r.unlockLevel <= b.level));
        reasons.push(unlocked.length && unlocked.every(blockedFactory) ? '上游工厂已在配置中停用'
          : allProduceRows.some(row => row.itemId === id) ? '等待工厂可用或配方解锁' : '等待原料入库');
      } else if (factories.every(row => row.capacity != null && row.occupied != null && row.occupied >= row.capacity)) {
        reasons.push(`等待${[...new Set(factories.map(row => row.name))].join('、')}队列空位`);
      } else if (!settings.factory.produce) {
        reasons.push('等待原生生产或开启自动生产');
      } else if (projectedStock(id) >= survey.stockCap) {
        reasons.push('等待加工品库存腾位');
      } else {
        const recipe = recipes.find(row => factories.some(factory => factory.type === row.buildType && factory.level >= row.unlockLevel));
        const inputs = (recipe?.costItem ?? []).filter(([material, count]) => Math.max(0, free(material)) < count)
          .map(([material, count]) => `${name(material)}缺 ${count - Math.max(0, free(material))}`);
        if (inputs.length) reasons.push('等待原料（' + inputs.join('、') + '）');
        else if (factories.every(row => row.capacity != null && row.occupied != null && row.occupied + row.planned.length >= row.capacity))
          reasons.push('等待本轮计划之后的空位');
        else reasons.push('等待生产条件同步');
      }
    }
    factoryShortages.push({ id, name: name(id), missing: dependencyMissing, targets: dependencyLabels, planned, reason: reasons.join('；') });
  }

  // 6. 余料升级建筑：把订单与排产占用的材料扣掉之后再比升级消耗，按人口需求升序（便宜的先生效）。
  reservationSource = 'building';
  planUpgrades(false);

  function planUpgrades(priority) {
    const upgrades = [];
    for (const b of survey.buildings) {
      if (blockedBuilding(b)) continue;
      const target = factoryTargets.get(b.type);
      const forOrder = target?.buildingId === b.buildingId && b.level < target.required;
      if (forOrder !== priority || (!priority && !enabled('upgrade'))) continue;
      if (b.level <= 0) continue;
      if (!b.type) { upgradeReasons.push(buildingName(b) + '未找到建筑类型'); continue; }
      if (b.buildStartTime > 0 || b.buildFinishTime > 0) {
        upgradeReasons.push(buildingName(b) + '已有施工任务，本轮先检查竣工'); continue;
      }
      const next = b.level + 1;
      const row = upgradeRow(config, b.type, next);
      if (!row) {
        const max = topLevel(config, b.type);
        if (!max || b.level < max) upgradeReasons.push(buildingName(b) + '缺少下一级配置');
        continue;
      }
      const unmet = (row.condition ?? []).some(([type, lv]) => (typeLevels.get(type) ?? 0) < lv);
      if (unmet || row.playerLevel > (survey.player?.level ?? 1)) continue;
      if (row.curPeople > survey.population) { upgradeReasons.push(buildingName(b) + '需要人口 ' + row.curPeople + '，当前 ' + survey.population); continue; }
      const consume = (row.consume ?? []).map(([id, num]) => ({ id, num: Number(num) }));
      const gain = Math.max(0, sumEffect(row.effect, '人口增加') - (b.population ?? 0));
      upgrades.push({ building: b, row, consume, gain, costTime: row.costTime ?? 0 });
    }
    upgrades.sort((a, b) => a.row.curPeople - b.row.curPeople || a.costTime - b.costTime);
    for (const u of upgrades) {
      if (upgradeCount >= maxUpgrades) {
        notes.push(`${buildingName(u.building)} 本轮升级额度用完，下一轮再升`);
        continue;
      }
      if (u.gain && plannedPopulation + u.gain > survey.maxPopulation) {
        upgradeReasons.push(buildingName(u.building) + '升级后人口超过上限 ' + survey.maxPopulation);
        continue;
      }
      const short = u.consume.filter(c => free(c.id) < c.num);
      if (short.length) {
        upgradeReasons.push(buildingName(u.building) + '缺' + short.map(c => name(c.id) + ' ×' + (c.num - free(c.id))).join('、'));
        continue;
      }
      upgradeCount++;
      plannedPopulation += u.gain;
      for (const c of u.consume) reserve(c.id, c.num);
      actions.push({
        kind: priority ? 'weekFactory' : 'upgrade',
        request: 'UpgradeBuildingRequest',
        response: null,
        body: { buildingId: u.building.buildingId },
        verify: { level: u.building.level + 1 },
        costs: u.consume,
        label: `${buildingName(u.building)}从 ${u.building.level} 级升至 ${u.building.level + 1} 级（耗时 ${durationText(u.costTime)}，需要 ${u.row.curPeople} 人）`
          + (priority ? `，周订单需要 ${factoryTargets.get(u.building.type).required} 级` : ''),
      });
    }
  }

  // 7. 加速：仅处理仍在计时的建造、生产和农田。
  const scopedSpeedUp = militarySpeedUp != null;
  const scopedAccelerators = militarySpeedUp?.accelerators === true;
  const scopedDiamonds = militarySpeedUp?.diamonds === true && settings?.resources.allowDiamonds === true;
  const speedUpAllFarms = settings?.farm.speedUpAll === true;
  const farmSpeedUpEnabled = settings?.farm.enabled && (settings.farm.speedUp || speedUpAllFarms);
  if (scopedSpeedUp ? settings && survey.stockKnown !== false && (scopedAccelerators || scopedDiamonds)
    : allowSpeedUp || farmSpeedUpEnabled) {
    const speeders = Number(have(SPEED_UP_ITEM));
    let left = !scopedSpeedUp || scopedAccelerators ? Math.max(0, speeders - resourceReserve(settings, SPEED_UP_ITEM)) : 0;
    const ruby = scopedDiamonds ? have('RUBY') : 0, usedDiamonds = usage.counters?.diamonds ?? 0;
    let rubyLeft = scopedDiamonds && [ruby, usedDiamonds, pendingDiamonds].every(n => Number.isSafeInteger(n) && n >= 0)
      ? Math.min(ruby - pendingDiamonds - resourceReserve(settings, 'RUBY'), limitOrUnlimited(settings.resources.diamondDailyLimit) - usedDiamonds)
      : 0;
    const paymentFor = (remaining, rateField) => {
      const useNum = Math.min(Math.ceil(remaining / 60), left);
      if (useNum > 0) {
        left -= useNum;
        return { param: { type:SPEED_UP_ITEM_TYPE, useNum }, cost:{ id:SPEED_UP_ITEM, num:useNum }, amount:useNum + ' 个' + name(SPEED_UP_ITEM) };
      }
      if (!(rubyLeft > 0)) return null;
      const cost = speedUpDiamondCost(config, rateField, remaining);
      if (cost == null || cost > rubyLeft) return null;
      rubyLeft -= cost;
      return { param:{ type:SPEED_UP_RUBY_TYPE, useNum:0 }, cost:{ id:'RUBY', num:cost }, amount:cost + ' 钻石' };
    };
    if (!scopedSpeedUp) for (const b of survey.buildings) {
      if (settings && !enabled('speedUpUpgrade')) continue;
      if (b.buildFinishTime <= now) continue;
      const minutes = Math.ceil((b.buildFinishTime - now) / 60);
      if (minutes <= 0 || left <= 0) continue;
      const useNum = Math.max(1, Math.min(minutes, left));
      left -= useNum;
      actions.push({
        kind: 'speedUpUpgrade',
        request: 'SpeedUpUpgradeBuildingRequest',
        response: null,
        body: { buildingId: b.buildingId, speedUp: { type: SPEED_UP_ITEM_TYPE, useNum } },
        costs: [{ id: SPEED_UP_ITEM, num: useNum }],
        label: `使用 ${useNum} 个${name(SPEED_UP_ITEM)}加速${buildingName(b)}施工`,
      });
    }
    const candidates = [], speedJobs = [];
    const priority = settings?.factory.demandPriority ?? [];
    const onlySpeed = extraDemand.filter(row => row.speedUpOnly && settings?.factory.speedUpSources.includes(row.source)
      && activityProductionEnabled(settings,row.source));
    const speedNeeds = demandKnown && survey.stockKnown !== false
      ? onlySpeed.length ? settingDemands(survey,config,[...productionRecords,...onlySpeed],priority,{canCollect})
        : detailedNeeds : null;
    const serverNow = survey.serverNow ?? now;
    for (const b of survey.factories) {
      if (settings && (!enabled('speedUpProduce') || blockedFactory(b))) continue;
      const target = refillTargets.get(b.buildingId);
      const running = (b.factory.factoryQ ?? []).filter(job => job.finishTime > serverNow).length;
      const refillSpeed = !scopedSpeedUp && settings?.factory.refillSpeedUp && settings.factory.speedUp && target &&
        !moves.has(b.buildingId) && !deferrals.some(row => !row.confirmed && row.buildingId === b.buildingId) &&
        running >= timing.lanes(b).count && running <= 2 &&
        !(b.factory.factoryQ ?? []).some(job => !job.finishTime && job.productId !== target.productId)
        ? target.productId : null;
      for (const job of b.factory.factoryQ ?? []) {
        const index = job.idx ?? 0;
        if (!job.productId || !Number.isSafeInteger(index) || index < 0 ||
            !Number.isSafeInteger(job.finishTime) || job.finishTime <= serverNow) continue;
        const refillProduct = refillSpeed && job.productId !== refillSpeed ? refillSpeed : null;
        candidates.push({building:b, job, index, refillProduct});
      }
    }
    candidates.sort((a,b) => a.job.finishTime - b.job.finishTime ||
      a.building.buildingId.localeCompare(b.building.buildingId) || a.index - b.index);
    const remainingByProduct = new Map();
    for (const row of candidates) {
      const {building,job,refillProduct} = row, product = job.productId;
      if (!remainingByProduct.has(product)) remainingByProduct.set(product,{...speedNeeds?.get(product)?.queuedBySource});
      const queued = remainingByProduct.get(product);
      const source = canCollect(building) && priority.find(id => queued[id] > 0 && settings.factory.speedUpSources.includes(id));
      const specific = !settings || factoryItemSpeedEnabled(settings.factory, product, militarySpeedUp);
      if (!specific && !source && !refillProduct) continue;
      if (source) queued[source]--;
      speedJobs.push({...row, source, specific, priority:refillProduct ? -1 : source ? priority.indexOf(source) : Infinity});
    }
    speedJobs.sort((a,b) => a.priority - b.priority);
    for (const { building, job, index, source, specific, refillProduct } of speedJobs) {
      if (left <= 0 && rubyLeft <= 0) break;
      const payment = paymentFor(job.finishTime - serverNow, 'factory');
      if (!payment) continue;
      const displayFactory = buildingName(building);
      actions.push({
        kind: 'speedUpProduce',
        request: 'SpeedUpFactoryProduceRequest',
        response: null,
        body: { buildingId: building.buildingId, index, speedUp: payment.param },
        verify: { productId:job.productId, finishTime:job.finishTime },
        ...(refillProduct ? { refillProduct } : {}),
        ...(scopedSpeedUp ? { militarySpeedUp:true } : {}),
        displayFactory,
        demandSources: specific || refillProduct ? [] : [source],
        costs: [payment.cost],
        label: `使用 ${payment.amount}加速${displayFactory}生产` + (refillProduct ? ' · 为' + name(refillProduct) + '腾位' : ''),
      });
    }
    if (settings?.farm.enabled && (scopedSpeedUp || farmSpeedUpEnabled) && enabled('farm')) {
      const byDemand = !scopedSpeedUp && !speedUpAllFarms;
      const crops = new Map(rowsOf(config, 'FarmlandPlantCfg').map(crop => [crop.id, crop]));
      const projected = new Map();
      const cropPriority = ({farm}) => {
        const need = detailedNeeds.get(farm.productId);
        const index = settings.farm.customPlant ? settings.farm.crops.findIndex(crop => crop.id === farm.productId)
          : priority.findIndex(source => need?.sources.includes(source));
        return index < 0 ? need?.dependencyRank ?? Infinity : index;
      };
      const plots = byDemand ? survey.buildings.filter(b => b.farm?.ripeTime > serverNow)
        .sort((a, b) => cropPriority(a) - cropPriority(b) || a.farm.ripeTime - b.farm.ripeTime) : survey.buildings;
      for (const b of plots) {
        const farm = b.farm;
        const remaining = (farm?.ripeTime ?? 0) - serverNow;
        if (!(remaining > 0) || (left <= 0 && rubyLeft <= 0)) continue;
        const hasBatch = typeof farm.productId === 'string' && farm.productId.length > 0 &&
          Number.isSafeInteger(farm.plantTime) && farm.plantTime > 0 && Number.isSafeInteger(farm.ripeTime);
        if ((scopedSpeedUp || speedUpAllFarms) && (!hasBatch || survey.stockKnown === false)) continue;
        let goal, crop, available;
        if (!speedUpAllFarms) {
          goal = settings.farm.customPlant ? settings.farm.crops.find(c => c.id === farm.productId)?.target ?? 0
            : (detailedNeeds.get(farm.productId)?.unfilled ?? 0) + have(farm.productId);
          available = have(farm.productId);
          if (byDemand) {
            crop = crops.get(farm.productId);
            if (survey.stockKnown === false || !Number.isSafeInteger(crop?.produceNum) || crop.produceNum <= 0) continue;
            if (!projected.has(crop.id)) projected.set(crop.id, available + ripeCropCount(survey.buildings, crop.id, serverNow) * crop.produceNum);
            available = projected.get(crop.id);
          }
          if (goal <= available) continue;
        }
        const step = { kind:'farm', request:'FarmSpeedUpRequest', response:null, body:{ buildingId:b.buildingId } };
        const archived = farmSpeedArchiveKeys && archivedFarmSpeedUpBlockReason(step, farmSpeedArchiveKeys, survey.player, farm);
        if (archived) { farmSpeedArchiveBlockers.add(archived); continue; }
        const payment = paymentFor(remaining, 'common');
        if (!payment) continue;
        if (byDemand && payment.param.useNum * 60 >= remaining) projected.set(crop.id, available + crop.produceNum);
        actions.push({ ...step, body:{ ...step.body, param:payment.param },
          ...(scopedSpeedUp ? { militarySpeedUp:true } : {}),
          ...(speedUpAllFarms ? { farmSpeedUpAll:true } : {}),
          ...(byDemand ? { farmDemandTarget:goal, farmOrderDemand:!settings.farm.customPlant } : {}),
          ...(hasBatch || byDemand ? { verify:{ productId:farm.productId, plantTime:farm.plantTime, finishTime:farm.ripeTime } } : {}),
          demandSources:speedUpAllFarms || settings.farm.customPlant ? [] : productionSourcesFor(farm.productId),
          costs:[payment.cost], label:`使用 ${scopedSpeedUp ? payment.amount : payment.cost.num + ' 个加速器'}催熟${name(farm.productId)}` });
      }
    }
    if (!scopedSpeedUp && left === speeders) notes.push(`${SPEED_UP_ITEM} 有 ${speeders} 个，但没有等待中的建造或生产`);
  }

  const fastPlans = jointPreview ? actions.filter(step => step.request === 'StartFactoryProduceRequest'
    && fastProduction({seconds:step.productionSeconds, source:step.timingSource})) : [];
  const finalJoint = jointPreview && joint && (fastPlans.length || upgradeCount !== upgradesAtJoint)
    ? productionAdvice(jointSurvey(), produceRows, jointRecords, settings, timing, config, { preview:true, fastPlans, pendingPetMaterials }) : joint;
  const stockPriority = jointPreview ? settings?.factory.demandPriority.indexOf('factory') ?? -1 : -1;
  const jointProduction = jointPreview ? { ...finalJoint, snapshotTime: survey.serverNow ?? now,
    queueDeferrals:queueDeferrals.map(row => ({ ...row, name:name(row.productId) })),
    ...(stockPriority >= 0 && demandKnown && enabled('startProduce') && settings.factory.keepStock > 0
      ? { stockRefill: { priority: stockPriority, target: Math.min(settings.factory.keepStock, survey.stockCap),
        count:finalJoint?.timeline?.filter(job => job.kind === 'restock').length ?? 0 } }
      : {}),
    skipped: (reservations?.skipped ?? []).flatMap(({ record, blockers }) => {
      const priority = (settings ?? reservationSettings)?.factory.demandPriority.indexOf(record.source) ?? -1;
      return priority < 0 ? [] : [{ priority, label: orderLabel(record), reason: productionSkipReason(blockers, name) }];
    }),
    unavailable: !demandKnown ? survey.orderCheckError || '库存、队列或需求尚未完整同步' :
      !enabled('startProduce') ? '工厂排产未启用' : joint?.unavailable ?? '' } : undefined;
  return { actions, notes:[...farmSpeedArchiveBlockers, ...notes],
    ...(farmSpeedArchiveBlockers.size ? { farmSpeedArchiveBlockers:[...farmSpeedArchiveBlockers] } : {}),
    factoryReasons, factoryQueue, factoryBacklog, factoryShortages, upgradeReasons, orderDecisions, jointProduction,
    ...(refill.state ? { factoryRefillState:refill.state } : {}),
    demands: detailedNeeds ? [...detailedNeeds].map(([id, need]) => ({ id, ...need })) : [], reserved: [...reserved].filter(([, n]) => n > 0) };
}

function factoryMaterialNeeds(buildings, recipes, {
  settings, capacity, stockCap, free, projectedStock, detailedNeeds, buildingName, activeNativeProduction, demandKnown, canCollect,
}) {
  if (!buildings.length || !Number.isSafeInteger(capacity) || capacity <= 0 || !Number.isSafeInteger(stockCap) || stockCap <= 0) {
    return { dependencies: [], products: new Set() };
  }
  const byBuilding = buildings.map(b => ({ building: b, recipes: recipes.filter(row => row.buildType === b.type && row.unlockLevel <= b.level) }));
  const producerIds = new Map();
  for (const { building, recipes: list } of byBuilding) {
    if (!canCollect(building)) continue;
    for (const row of list) {
      const ids = producerIds.get(row.itemId) ?? new Set();
      ids.add(building.buildingId);
      producerIds.set(row.itemId, ids);
    }
  }
  const assigned = new Map(), planned = new Map(), nativePlanned = new Set(), dependencies = [];
  const have = id => Math.max(0, free(id)) - (assigned.get(id) ?? 0);
  const otherFactory = (id, buildingId) => {
    const ids = producerIds.get(id);
    return !!ids && ids.size > Number(ids.has(buildingId));
  };
  const priority = id => detailedNeeds?.get(id)?.priority ?? Infinity;
  const orderBatches = new Map([...detailedNeeds].map(([id, need]) => [id,
    Object.entries(need.productionBySource).reduce((total, [source, count]) => total + (source === 'factory' ? 0 : count), 0)]));
  byBuilding.sort((a, b) => a.building.factory.factoryQ.length - b.building.factory.factoryQ.length);
  for (const { building: b, recipes: list } of byBuilding) {
    const currentTarget = activeNativeProduction ? b.factory.autoProductId : null;
    const candidates = settings.factory.produce ? list : list.filter(row => row.itemId === currentTarget);
    const open = Math.max(0, capacity - b.factory.factoryQ.length);
    let nativeBatch = false;
    for (let slot = 0; slot < open; slot++) {
      const choices = [];
      for (const row of candidates) {
        const id = row.itemId;
        const total = projectedStock(id) + (planned.get(id) ?? 0);
        const covered = canCollect(b) && (orderBatches.get(id) ?? 0) > (planned.get(id) ?? 0);
        const order = settings.factory.demandFirst && covered;
        const native = id === currentTarget && (!settings.factory.produce || !order);
        if (native && nativeBatch) continue;
        if (total >= stockCap || (total >= settings.factory.keepStock && !order)) continue;
        const costs = (row.costItem ?? []).map(([id, num]) => ({ id, num: Number(num) }));
        if (costs.some(item => !item.id || !Number.isSafeInteger(item.num) || item.num <= 0)) continue;
        const missing = costs.filter(item => item.num > have(item.id));
        if (missing.some(item => !otherFactory(item.id, b.buildingId))) continue;
        const short = missing.reduce((sum, item) => sum + item.num - Math.max(0, have(item.id)), 0);
        choices.push({ row, costs, short, total, covered, order, native });
      }
      choices.sort((a, b) => Number(b.order) - Number(a.order)
        || (a.order && b.order ? priority(a.row.itemId) - priority(b.row.itemId) : 0) || a.short - b.short
        || a.total - b.total || a.row.produceTime - b.row.produceTime);
      const choice = choices[0];
      if (!choice) break;
      if (choice.native) { nativeBatch = true; nativePlanned.add(b.buildingId); }
      for (const item of choice.costs) assigned.set(item.id, (assigned.get(item.id) ?? 0) + item.num);
      planned.set(choice.row.itemId, (planned.get(choice.row.itemId) ?? 0) + 1);
      const requirements = choice.costs.filter(item => otherFactory(item.id, b.buildingId));
      if (requirements.length) dependencies.push({ target: buildingName(b), product: choice.row.itemId, requirements,
        covered: choice.covered, rank: b.factory.factoryQ.length + slot });
    }
  }
  // 队列已满时，只提前准备明确的实际需求和原生目标的下一件。普通备货仍按实际空位计算。
  const lookedAhead = new Set();
  const addWaitingBatch = (building, recipe, batches, covered) => {
    const requirements = (recipe.costItem ?? []).map(([id, count]) => ({ id, num: Number(count) * batches }));
    if (!requirements.length || requirements.some(item => !item.id || !Number.isSafeInteger(item.num) || item.num <= 0)) return;
    dependencies.push({ target: buildingName(building), product: recipe.itemId, requirements, covered,
      queueFull: building.factory.factoryQ.length >= capacity,
      rank: Math.max(capacity, building.factory.factoryQ.length) });
  };
  for (const { building: b, recipes: list } of byBuilding) {
    const explicitDemand = canCollect(b) && (settings.factory.demandFirst || settings.factory.cooperateNative);
    if (explicitDemand) for (const recipe of list) {
      const id = recipe.itemId;
      const remaining = (orderBatches.get(id) ?? 0) - (planned.get(id) ?? 0);
      if (remaining <= 0 || lookedAhead.has(id)) continue;
      const batches = Math.min(remaining, stockCap - projectedStock(id) - (planned.get(id) ?? 0));
      if (batches <= 0) continue;
      lookedAhead.add(id);
      addWaitingBatch(b, recipe, batches, true);
    }
    if (!demandKnown || !activeNativeProduction || nativePlanned.has(b.buildingId)
      || explicitDemand && list.some(row => (orderBatches.get(row.itemId) ?? 0) > 0)) continue;
    const target = list.find(row => row.itemId === b.factory.autoProductId);
    if (!target || settings.factory.cooperateNative && target !== list[0]
      || projectedStock(target.itemId) >= Math.min(stockCap, settings.factory.keepStock)) continue;
    addWaitingBatch(b, target, 1, false);
  }
  return { dependencies, products: new Set(producerIds.keys()) };
}

export function settingDemands(survey, config, records, priority, {
  dependencies = [], products = new Set(), free = survey.have, heldForOrders = () => 0, canCollect = () => true,
} = {}) {
  const result = new Map();
  const recipes = new Map(rowsOf(config, 'BuildingProduceCfg').map(row => [row.itemId, row]));
  const crops = new Map(rowsOf(config, 'FarmlandPlantCfg').map(row => [row.id, row]));
  const incoming = new Map();
  const finished = new Map();
  for (const b of survey.factories.filter(canCollect)) {
    for (const job of b.factory.factoryQ ?? []) {
      const supply = job.finishTime > 0 && job.finishTime <= (survey.serverNow ?? survey.now) ? finished : incoming;
      supply.set(job.productId, (supply.get(job.productId) ?? 0) + 1);
    }
    for (const item of b.factory.finishedProducts ?? []) finished.set(item.id, (finished.get(item.id) ?? 0) + Number(item.num));
  }
  for (const b of (survey.buildings ?? []).filter(canCollect)) {
    const crop = crops.get(b.farm?.productId);
    if (crop) incoming.set(crop.id, (incoming.get(crop.id) ?? 0) + crop.produceNum);
  }
  const stockTargets = new Map();
  for (const record of records.filter(row => row.source === 'factory')) {
    for (const item of record.requirements ?? []) {
      const target = Number(item.num);
      if (item.id && Number.isFinite(target) && target > 0) stockTargets.set(item.id, Math.max(stockTargets.get(item.id) ?? 0, target));
    }
  }
  const selectedBatches = new Map();
  for (const { product, covered } of dependencies) {
    if (!covered) selectedBatches.set(product, (selectedBatches.get(product) ?? 0) + 1);
  }
  const add = (source, id, count, seen = new Set(), dependencyJob) => {
    if (!id || !Number.isFinite(count) || count <= 0 || seen.has(id)) return;
    const previous = result.get(id);
    const isDependency = source === dependencySource;
    const dependencyRequired = (previous?.dependencyRequired ?? 0) + (isDependency ? count : 0);
    const shared = (previous?.sharedDependency ?? 0) + (dependencyJob?.covered ? count : 0);
    const orderRequired = (previous?.orderRequired ?? 0) + (!isDependency && source !== 'factory' ? count : 0);
    const required = (previous?.required ?? 0) + (isDependency ? 0 : count);
    const collected = finished.get(id) ?? 0, queued = incoming.get(id) ?? 0;
    // 同一订单推导的配方原料只算一次。其余下游任务只能用订单预留后的余额。
    const overlap = Math.min(shared, orderRequired);
    const reserved = dependencyRequired > 0
      ? Math.max(0, survey.have(id) - Math.max(0, free(id)) - Math.min(orderRequired, heldForOrders(id))) : 0;
    const combinedRequired = Math.max(required, orderRequired + dependencyRequired - overlap + reserved);
    const unfilled = Math.max(0, combinedRequired - survey.have(id) - collected);
    const num = Math.max(0, unfilled - queued);
    const extra = Math.max(0, num - (previous?.num ?? 0));
    const immediate = Math.max(0, unfilled - (previous?.unfilled ?? 0));
    const productionBySource = { ...previous?.productionBySource };
    if (extra > 0) productionBySource[source] = (productionBySource[source] ?? 0) + extra;
    const queuedBySource = { ...previous?.queuedBySource };
    if (immediate > extra) queuedBySource[source] = (queuedBySource[source] ?? 0) + immediate - extra;
    const dependencyBalance = survey.have(id) - reserved - (orderRequired - overlap);
    const unmetDependency = supply => Math.max(0, dependencyRequired - Math.max(0, dependencyBalance + supply));
    const dependencyMissing = unmetDependency(0);
    const afterCollect = unmetDependency(collected);
    const afterProduction = unmetDependency(collected + queued);
    const dependency = Math.min(num, afterProduction);
    const dependencyIncreased = dependencyJob && dependency > (previous?.dependency ?? 0);
    const dependencyTargets = dependencyIncreased
      ? [...new Set([...(previous?.dependencyTargets ?? []), dependencyJob.target])] : previous?.dependencyTargets;
    const rank = dependencyIncreased ? Math.min(previous?.dependencyRank ?? Infinity, dependencyJob.rank) : previous?.dependencyRank;
    const dependencyLabels = dependencyJob && dependencyMissing > (previous?.dependencyMissing ?? 0)
      ? [...new Set([...(previous?.dependencyLabels ?? []), dependencyJob.target + ' · ' + displayMaterial(config, dependencyJob.product)
        + (dependencyJob.queueFull ? '（队列已满）' : '')])]
      : previous?.dependencyLabels;
    result.set(id, { required, unfilled, num, priority: Math.min(previous?.priority ?? Infinity, extra > 0 ? (isDependency ? -1 : priority.indexOf(source)) : Infinity),
      sources: [...new Set([...(previous?.sources ?? []), ...(immediate > 0 ? [source] : [])])], productionBySource, queuedBySource, dependency, dependencyTargets,
      dependencyRequired, orderRequired, sharedDependency: shared, dependencyRank: rank, dependencyMissing, dependencyLabels,
      dependencyToCollect: dependencyMissing - afterCollect, dependencyInProduction: afterCollect - afterProduction });
    const overlapBatches = isDependency ? Math.min(extra, selectedBatches.get(id) ?? 0) : 0;
    if (overlapBatches) selectedBatches.set(id, selectedBatches.get(id) - overlapBatches);
    const newBatches = extra - overlapBatches;
    for (const [material, amount] of recipes.get(id)?.costItem ?? []) {
      if (!isDependency || products.has(material)) {
        add(source, material, newBatches * Number(amount), new Set([...seen, id]), dependencyJob && { ...dependencyJob, covered: false });
      }
    }
    const crop = crops.get(id);
    if (!isDependency && crop?.produceNum > 0 && extra > 0) add(source, crop.material[0], Math.ceil(extra / crop.produceNum) * crop.material[1], new Set([...seen,id]));
  };
  for (const source of priority) {
    if (source === 'factory') continue;
    for (const record of records.filter(row => row.source === source)) {
      for (const item of record.requirements ?? []) add(source, item.id, Number(item.num));
    }
  }
  for (const job of dependencies) {
    for (const item of job.requirements) add(dependencySource, item.id, item.num, new Set([job.product]), job);
  }
  // 备货水位只是下限。同一份库存先用于实际需求，只有低于水位的部分另算补货。
  if (priority.includes('factory')) {
    for (const [id, target] of stockTargets) {
      add('factory', id, Math.max(0, target - (result.get(id)?.required ?? 0)));
    }
  }
  return result;
}

export function stepKey(step) {
  const target = step.body?.buildingId ?? step.body?.index ?? '';
  return `${step.kind}:${Array.isArray(target) ? target.join('+') : target}`;
}

const lastOrderSent = new WeakMap();
const nativeTargetChecks = new WeakMap();

export async function reconcileNativeTargets(client,survey) {
  if (!(survey.autoProduceForever || survey.autoProduceEndTime>survey.serverNow)) return;
  const journal = sceneVerification(client,'nativeFactoryTarget');
  for (const row of journal?.pending() ?? []) {
    if (survey.factories.some(b=>b.buildingId===row.buildingId&&b.factory?.autoProductId===row.productId))
      await journal.transition(row,'confirmed',{source:'工厂自动目标回读'});
  }
}

// A collection request alone is not proof that the stock increased. Check the
// actual reward before spending another set of reads on affected resident slots.
export function orderSlotsAfterHarvest(plan, results, attempted) {
  const gained = new Map();
  for (const { step, ok, body } of results) {
    if (!ok || !body || !(step.kind === 'gainFactory' || step.kind === 'collectProduct' || step.request === 'FarmHarvestRequest')) continue;
    const reply = normalize(body);
    let assets;
    if (step.kind === 'gainFactory') assets = reply.products?.asset;
    else if (step.kind === 'collectProduct') assets = reply.reward?.flatMap(row => row.product?.asset ?? []);
    else if (step.request === 'FarmHarvestRequest') assets = reply.reward?.map(item => item.reward).filter(Boolean);
    for (const asset of assets ?? []) if (asset.num > 0) gained.set(asset.id, (gained.get(asset.id) ?? 0) + asset.num);
  }
  return new Set(plan.orderDecisions.filter(d => {
    const needs = d.harvestNeeds ?? d.shortages;
    return !attempted.has(d.index) && needs.length && needs.every(row => (gained.get(row.id) ?? 0) >= row.missing);
  }).map(d => d.index));
}

export async function runWorldRound(client, protocol, plan, {
  config, player, cargoEnabled = () => false, attemptedOrders = new Set(),
  finishEnabled, ...options
}) {
  const execution = { ...options, config, player, cargoEnabled };
  const result = await runWorld(client, protocol, plan, execution);
  const canFinish = finishEnabled ?? (() => !options.enabled || options.enabled('finishOrder'));
  for (const { step } of result.results) {
    if (step.kind === 'finishOrder' || step.kind === 'denyOrder') attemptedOrders.add(step.body.index);
  }
  result.followupCount = 0;
  if (!canFinish()) return result;
  const slots = orderSlotsAfterHarvest(plan, result.results, attemptedOrders);
  if (!slots.size) return result;
  try {
    const includeCargo = cargoEnabled();
    const survey = await surveyWorld(client, protocol, { config, player, ordersOnly: true, includeCargo });
    const allow = kind => kind === 'finishOrder' && canFinish() && (includeCargo || !cargoEnabled());
    if (!allow('finishOrder')) return result;
    if (survey.orderCheckError) throw new Error(survey.orderCheckError);
    survey.orders = survey.orders.filter(order => slots.has(order.index));
    const followup = planWorld(survey, { config, enabled: allow, settings: options.getSettings?.() ?? options.settings,
      usage: options.getUsage?.() ?? options.usage });
    const { results } = await runWorld(client, protocol, followup, { ...execution, enabled: allow });
    for (const { step } of results) attemptedOrders.add(step.body.index);
    result.followupCount = results.length;
    result.results.push(...results);
  } catch (error) {
    if (canFinish()) {
      const entry = { step: { kind: 'checkResidentOrders', label: '收货后核对居民订单' }, ok: false, error: error.message };
      result.followupCount = 1;
      result.results.push(entry);
      options.onStep?.(entry);
    }
  }
  return result;
}

// A harvest earlier in this round can complete the weekly order. Do not spend
// its stock based solely on a plan that was made before the harvest.
export function planManualResidentOrder(survey, order, { config, settings, usage, extraDemand = [], reservations: sharedReservations } = {}) {
  const deny = (status, reason) => ({ decision:{ status, reason } });
  if (!order?.orderKey || order.refreshPending) return deny('unknown', '订单或换单结果待确认，请刷新后再试');
  if (order.refreshTime) return deny('refreshing', '订单刷新中，等待新需求');
  if (survey.orderCheckError || !survey.stockKnown) return deny('unknown', survey.orderCheckError || '未能读取仓库库存');
  if (!Array.isArray(order.requirements)) return deny('unknown', '尚未收到完整订单需求');
  const required = new Map();
  for (const { id, num } of order.requirements) {
    const total = (required.get(id) ?? 0) + num;
    if (!id || !Number.isSafeInteger(num) || num <= 0 || !Number.isSafeInteger(total))
      return deny('unknown', '尚未收到完整订单需求');
    required.set(id, total);
  }
  if (!required.size) return deny('unknown', '尚未收到完整订单需求');
  const reservations = sharedReservations ?? createInventoryReservations({ ...survey, orders:[] }, settings, { config, usage, extraDemand });
  const priority = ['merchant','cargo'].sort((a,b) => (reservations?.rank(b) ?? 0) - (reservations?.rank(a) ?? 0));
  const impacts = [], missing = [], materials = [];
  for (const [id, num] of required) {
    const stock = Math.max(0, survey.have(id) - resourceReserve(settings,id));
    const weekly = reservations ? reservations.bySource.get('merchant')?.get(id) ?? 0
      : activityProductionEnabled(settings,'merchant') ? Math.min(stock, survey.weekOrder?.get(id) ?? 0) : 0;
    const cargo = reservations ? reservations.bySource.get('cargo')?.get(id) ?? 0 : Math.min(stock - weekly, survey.cargoOrder?.get(id) ?? 0);
    const held = reservations?.held.get(id) ?? (weekly + cargo);
    const free = Math.max(0, stock - held);
    let shortage = Math.max(0, num - free);
    for (const source of priority) {
      const take = Math.min(shortage, source === 'merchant' ? weekly : cargo);
      if (take > 0) impacts.push({ source, id, num:take });
      shortage -= take;
    }
    materials.push({id, required:num, available:free, reserved:Math.max(0,survey.have(id)-free), shortage});
    if (shortage) missing.push(displayMaterial(config,id) + ' ×' + shortage);
  }
  if (missing.length) return {decision:{status:'missing', reason:'扣除其他预留后仍缺 ' + missing.join('、'), materials}};
  const impactText = impacts.map(({ source,id,num }) => (source === 'merchant' ? '周订单' : '贸易港') + ' · ' + displayMaterial(config,id) + ' ×' + num);
  const reservationKey = impacts.length ? createHash('sha256').update(JSON.stringify([order.orderKey,
    impacts.map(({ source,id,num }) => [source,id,num]).sort()])).digest('hex') : null;
  const label = '交付' + (order.workerName || '居民') + '的订单 #' + order.index;
  return {
    decision:{ status:'ready', reason:impactText.length ? '手动交付将使用 ' + impactText.join('、') : '仓库材料已齐，可交付',
      impactText, reservationKey },
    action:{ kind:'finishOrder', request:'FinishWorkerOrderRequest', response:'FinishWorkerOrderResponse', body:{ index:order.index },
      orderKey:order.orderKey, orderSignature:order.orderSignature, requirements:order.requirements, workerId:order.workerId, textId:order.textId,
      costs:[...required].map(([id,num]) => ({id,num})), counters:{ residentOrders:1 },
      counterMinimums:{ residentOrders:Number(survey.orderOfTheDay?.orderNum ?? 0) },
      weeklyBorrowed:impacts.filter(row=>row.source==='merchant'),
      label:label + (impactText.length ? ' · 使用预留 ' + impactText.join('、') : '') },
  };
}

async function confirmResidentOrder(client, protocol, step, config, player, cargoEnabled, settings, usage) {
  if (!config || !player) return { reason: '无法复核周订单和贸易港预留' };
  const includeCargo = cargoEnabled();
  const allocation = settings?.factory?.demandPriority ? await readInventoryReservations(client,config,settings,player,null,step.manualCheck?null:'resident') : null;
  const survey = allocation?.survey ?? await surveyWorld(client, protocol, { config, player, ordersOnly: true, includeCargo });
  if (survey.orderCheckError) return { reason: survey.orderCheckError };
  const order = survey.orders.find(row => row.index === step.body.index);
  if (!order || (step.orderKey && order.orderKey !== step.orderKey)) return { reason: '这条居民订单已刷新或已处理，请查看当前订单' };
  if (step.manualCheck) {
    const manual = planManualResidentOrder(survey,order,{config,settings,usage,extraDemand:allocation?.extraDemand});
    if (!manual.action) return { reason:manual.decision.reason };
    if (manual.decision.reservationKey !== step.reservationKey) return { reason:'订单预留已变化，请刷新并确认使用明细' };
    return { action:manual.action };
  }
  if (order.workerId !== step.workerId || order.textId !== step.textId ||
    order.requirements.length !== step.requirements.length ||
    !order.requirements.every(item => step.requirements.some(old => item.id === old.id && item.num === old.num))) {
    return { reason: '订单需求已刷新，留待下一轮重新安排' };
  }
  const fresh = planWorld(settings?.factory?.demandPriority ? survey : { ...survey, orders: [order] }, {
    config, enabled: kind => kind === 'finishOrder', settings, reservationSettings:settings,
    extraDemand:allocation?.extraDemand ?? [], usage });
  const current = fresh.actions.find(action => action.kind === 'finishOrder' && action.body.index === order.index);
  if (!current) return { reason: fresh.orderDecisions.find(row=>row.index===order.index)?.reason || '当前订单材料已预留' };
  if ((!includeCargo && cargoEnabled()) || current.weeklyBorrowed.some(item =>
    item.num > (step.weeklyBorrowed.find(old => old.id === item.id)?.num ?? 0))) {
    return { reason: '订单预留已变化，请重新核对库存' };
  }
  return { action: current };
}

// 手动换单只处理当前显示的一单，使用原拒单协议，不付费加速刷新。
export async function rerollResidentOrder(client,protocol,{index,orderKey,config,player,ledger,enabled=()=>true}){
 if(!Number.isSafeInteger(index)||index<0||typeof orderKey!=='string'||!orderKey)throw Error('请从当前订单列表选择换单');
 if(!enabled())throw Error('账号状态已变化，已取消换单');
 if(!Number.isSafeInteger(player?.level)||player.level<12)throw Error('手动换单需要角色12级');
 const session=watchResidentRefreshes(client,ledger,player),identity=session.manualRefresh?.identity;
 if(!identity||!ledger)throw Error('换单记录或角色身份不可用');
 const pendingDelivery=()=>pendingBaseMaterialSpends(ledger,player)
   .some(([,record])=>record.details.targets?.includes('resident:'+index));
 if(pendingDelivery()){
  await reconcileTrackedSpends(client,player,ledger,{enabled,materialIds:new Set(),targets:['resident:'+index]});
  if(pendingDelivery())throw Error('这条订单的交付结果待确认，请刷新后再换单');
 }
 if(session.get(index)?.key!==orderKey)throw Error('这条订单已变化，请刷新后再选择');
 const before=await surveyWorld(client,protocol,{config,player,ordersOnly:true,includeWeekOrder:false}),order=before.orders.find(r=>r.index===index);
 if(!order||order.orderKey!==orderKey)throw Error(order?.refreshPending?'上次换单结果待确认，暂不重复提交':'这条订单已刷新或已处理');
 if(order.refreshTime>0)throw Error('订单正在刷新，等待新订单');
 if(!order.requirements?.length)throw Error('当前订单需求未同步');
 if(session.get(index)?.key!==orderKey)throw Error('这条订单已变化，请刷新后再选择');
 const slot=session.get(index),signature=slot.signature,epoch=client.connectionEpoch;
 const key='manual-order:'+identity+':'+index+':'+createHash('sha256').update(signature).digest('hex').slice(0,24);
 if(ledger.hasKey(key))throw Error('上次换单结果待确认，暂不重复提交');
 if(!enabled())throw Error('账号状态已变化，已取消换单');
 const ticket=ledger.reserve({},{},{},{uniqueKey:key,details:{kind:'manualOrderRefresh',identity,index,signature}});
 // 使其他持有旧页面标识的提交/换单失效，下一次读取由记录与服务器签名核对。
 slot.key=null;
 const sending={id:ticket.id,sent:false};
 session.refreshSending.set(index,sending);
 try{
  const beforeSend=()=>enabled()&&client.connectionEpoch===epoch&&session.get(index)===slot&&
   ledger.keyRecord(key)?.id===ticket.id&&!pendingDelivery();
  if(!beforeSend())throw Object.assign(Error('连接或订单已变化，已取消换单'),{notSent:true});
  await client.sendWatch('DenyOrderRequest',{index},{window:600,beforeSend,onSent:()=>{sending.sent=true;}});
  sending.sent=true;
  await surveyWorld(client,protocol,{config,player,ordersOnly:true,includeWeekOrder:false});
  if(session.get(index)?.complete&&session.get(index).signature!==signature){if(ledger.hasKey(key)){ledger.confirm(ticket);ledger.releaseCompletedKey(key);}return{index,label:'居民订单 #'+index+'已换单，等待新需求',status:'confirmed'};}
  throw Error('换单请求已发送，结果待确认；请稍后刷新，暂不重复提交');
 }catch(error){if(error.notSent||(error.prompt&&error.request==='DenyOrderRequest')){
  ledger.cancel(ticket);
  if(session.get(index)===slot)session.delete(index);
 }throw error;}
 finally{if(session.refreshSending.get(index)===sending)session.refreshSending.delete(index);}
}

export async function submitResidentOrder(client, protocol, { index, orderKey, reservationKey = null, config, player, ledger, settings = null, getSettings, cargoEnabled = () => false, enabled = () => true }) {
  if (!Number.isSafeInteger(index) || index < 0 || index > 2147483647 || typeof orderKey !== 'string' || !orderKey) {
    throw new Error('请从当前居民订单列表中选择要交付的一单');
  }
  if (!enabled()) throw new Error('账号托管状态已变化，已取消手动交单');
  if (trackResidentOrders(client).get(index)?.key !== orderKey) throw new Error('这条居民订单已刷新或已处理，请查看当前订单');
  const step = { kind: 'finishOrder', request: 'FinishWorkerOrderRequest', response: 'FinishWorkerOrderResponse',
    body: { index }, orderKey, reservationKey, manualCheck: true, label: '交付居民订单 #' + index };
  const { results } = await runWorld(client, protocol, { actions: [step] }, {
    config, player, settings, getSettings, allowMutate: true, cargoEnabled, enabled, materialLedger: ledger, materialEnabled: enabled,
  });
  const [entry] = results;
  if (!entry?.ok) throw new Error(entry?.error || '账号托管状态已变化，已取消手动交单');
  const reward = normalize(entry.body?.reward);
  const prize = reward?.asset?.map(item => displayMaterial(config, item.id) + ' ×' + item.num).join('、');
  return { index, label: '已' + entry.step.label + (prize ? '，获得' + prize : '，已回读确认'), reward };
}

async function freshFactoryTiming(client, protocol, config, stock) {
  const watcher = watchProductionTimings(client, config);
  const [effects, heroes] = await Promise.all([
    protocol.GameEffectRequest && protocol.GameEffectResponse ? readSpendState(client, 'GameEffect') : null,
    readProductionHeroes(client, protocol, watcher),
  ]);
  return createProductionTiming({ config, effects, heroes, stock, observedDurations:watcher.snapshot() });
}

const inventoryStock = bag => new Map((bag?.items ?? []).map(({ itemId, id, num }) => [itemId ?? id, num]));

async function runFactoryBatch(client, steps, { ledger, protocol, config, player, settings, getSettings, enabled, materialEnabled,
  guard, window, confirmedBorrow, failedRecipes, rejected }) {
  const { buildingId } = steps[0].body;
  const skipped = (step, reason) => ({ step, ok: false, skipped: true, error: reason });
  const current = () => getSettings?.() ?? settings;
  const initial = current(), preferences = JSON.stringify(initial), epoch = client.connectionEpoch;
  const actor = [exactAutomationId(player.worldId), exactAutomationId(player.playerId)];
  const live = () => enabled('startProduce') && (materialEnabled?.() ?? true) && client.connected !== false
    && client.connectionEpoch === epoch && JSON.stringify(current()) === preferences
    && actor[0] === exactAutomationId(player.worldId) && actor[1] === exactAutomationId(player.playerId);
  const results = [], attempted = [];
  let ticket, combined;
  const getDetails = () => {
    const record = ledger.keyRecord(ticket.spendKey);
    if (record?.id !== ticket.id || record.confirmed) throw new AutomationSkip('排产占用记录已变化');
    return record.details;
  };
  const remember = sealed => {
    const details = getDetails();
    const verify = { ...details.evidence.verify, batch: { ...details.evidence.verify.batch,
      attempts: attempted.map(entry => entry.step.body.productId), sealed } };
    ledger.updateKeyDetails(ticket.spendKey, { ...details, evidence: { ...details.evidence, verify } });
  };
  try {
    const water = await readSpendState(client, 'OnWater');
    const snapshot = factoryProductionSnapshot(water, buildingId);
    if (!snapshot) throw new AutomationSkip('工厂队列或待收成品未确认');
    if (usesNativeProduction(client, water, snapshot.building)) return null;
    const slots = Number(paramOf(config, SLOTS_PARAM));
    if (!Number.isSafeInteger(slots) || slots < 1 || steps.some(step => step.verify?.capacity !== slots))
      throw new AutomationSkip('当前工厂制造位上限已变化');
    const selected = steps.slice(0, Math.max(0, slots - snapshot.queue.length));
    if (!selected.length) throw new AutomationSkip('当前工厂生产格已满');

    const bag = await readSpendState(client, 'AllItem');
    const balances = new Map();
    if (!Array.isArray(bag?.items)) throw new AutomationSkip('无法确认批次生产库存');
    const amountsValid = n => Number.isSafeInteger(n) && n >= 0;
    for (const row of bag.items) {
      const id = row.itemId ?? row.id;
      if (!id || balances.has(id) || !amountsValid(row.num)) throw new AutomationSkip('库存数量无效或重复');
      balances.set(id, row.num);
    }
    const vip = rowsOf(config, 'VipLevelCfg').find(row => row.level === player.vip?.vipLevel);
    const bonus = Number(vip?.effects?.find(([effect]) => effect === '加工品存量上限')?.[1] ?? 0);
    const cap = Number(paramOf(config, STOCK_PARAM)) + bonus;
    if (!Number.isSafeInteger(cap) || cap < 1) throw new AutomationSkip('无法确认加工品库存上限');
    const projected = new Map();
    for (const building of water.building) {
      if (!building.factory || building.level === 0) continue;
      const known = factoryProductionSnapshot(water, building.buildingId);
      if (!known) throw new AutomationSkip('部分工厂队列或待收成品尚未同步');
      for (const [id, count] of known.totals) projected.set(id, (projected.get(id) ?? 0) + count);
    }
    const costs = new Map(), production = rowsOf(config, 'BuildingProduceCfg');
    const fastTiming = selected.some(step => step.fastStock) ? await freshFactoryTiming(client, protocol, config, balances) : null;
    const costList = rows => JSON.stringify(rows.filter(row => row.num).map(row => [row.id, row.num]).sort());
    const factoryType = makeTypeResolver(config)(buildingId);
    const checks = selected.map(step => ({
      step, recipe: production.find(row => row.itemId === step.body.productId && row.buildType === factoryType),
      failureKey: JSON.stringify([step.request, step.body]),
    }));
    const at = () => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
    const canSend = ({ step, recipe }) => live() && worldActionAllowed(current(), step, config)
      && recipe && recipe.unlockLevel <= snapshot.building.level && factoryRecipeAvailability(recipe, client.festivals, at()).allowed;
    for (const check of checks) {
      const { step, recipe, failureKey } = check, id = step.body.productId;
      if (step.fastStock && !fastProduction(fastTiming.factory(recipe,{building:snapshot.building}))) throw new AutomationSkip('秒级生产加成已变化，等待重新排产');
      if (!canSend(check)) throw new AutomationSkip('工厂等级、配方、活动时段或设置已变化');
      const failure = factoryFailures.get(client)?.get(failureKey);
      if (failedRecipes.has(JSON.stringify(step.body)) || rejected.has(stepKey(step))
        || (failure && failure.signature === step.eligibilityKey && failure.until > Date.now())) throw new AutomationSkip('前次排产受限，等待条件变化');
      if (step.needsConfirmedBorrow > (confirmedBorrow.get(id) ?? 0)) throw new AutomationSkip('居民订单尚未释放所需库存');
      const planned = step.costs ?? [];
      if (costList(planned) !== costList((recipe.costItem ?? []).map(([id, num]) => ({ id, num: Number(num) }))))
        throw new AutomationSkip('配方消耗已变化');
      for (const { id, num } of planned) {
        const count = (costs.get(id) ?? 0) + num;
        if (['GOLD', 'RUBY', 'EXP', 'ARENA_POINT', 'LEAGUE_POINT'].includes(id)) return null;
        if (!id || !amountsValid(num) || !amountsValid(count)) throw new AutomationSkip('配方材料数量未确认');
        costs.set(id, count);
      }
      const count = (balances.get(id) ?? 0) + (projected.get(id) ?? 0) + 1;
      if (count > cap || (!step.demandDriven && !step.fastStock && count > initial.factory.keepStock))
        throw new AutomationSkip('库存、在产及待收成品已达到生产上限');
      projected.set(id, (projected.get(id) ?? 0) + 1);
    }
    combined = { ...steps[0], factoryBatch: true, costs: [...costs].map(([id, num]) => ({ id, num })) };
    ticket = await guard.before(combined, { waterSnapshot: water, factoryBalances: balances });
    if (!ticket?.spendKey) throw new AutomationSkip('缺少持久化排产占用记录');
    for (const check of checks) {
      const { step, failureKey } = check;
      const beforeSend = () => canSend(check) && ticket.beforeSend();
      if (!beforeSend()) break;
      const entry = { step, ok: false, status: 'unknown', reason: '等待统一核对排产结果' };
      attempted.push(entry);
      remember(false);
      try {
        await client.sendWatch(step.request, step.body, { window, beforeSend });
      } catch (error) {
        const rejected = error.prompt && error.request === step.request;
        if (error.notSent || rejected) {
          attempted.pop();
          if (rejected) {
            const failures = factoryFailures.get(client) ?? new Map(); factoryFailures.set(client, failures);
            failures.set(failureKey, { signature: step.eligibilityKey,
              until: /limited item not available/i.test(error.message) ? Infinity : Date.now() + 300_000, reason: error.message });
          }
          Object.assign(entry, { status: rejected ? 'rejected' : 'not-sent', skipped: !rejected, error: error.message, reason: undefined });
        } else entry.error = error.message;
        results.push(entry);
        break;
      }
      results.push(entry);
    }
  } catch (error) {
    for (const entry of attempted) entry.error = error.message;
    if (!attempted.length && !results.length && !ticket) return steps.map(step => skipped(step, error.message));
  }
  if (ticket) {
    if (!attempted.length) await guard.cancel(combined, ticket);
    else {
      try {
        remember(true);
        const status = { ok: false, sent: true, status: 'unknown' };
        await guard.after(combined, ticket, status);
        for (const entry of attempted) Object.assign(entry, status.status === 'confirmed'
          ? { ok: true, status: 'confirmed', reason: '已核对队列、待收成品及库存', error: undefined }
          : { status: 'unknown', reason: '批次结果待确认，保留已尝试记录' });
      } catch { /* 持久记录保留实际尝试，等下一次回读。 */ }
    }
  }
  if (attempted.length > results.length) results.push(...attempted.slice(results.length));
  return [...results, ...steps.slice(results.length).map(step => skipped(step, '本批已停止或可用生产格不足，等待重新排产'))];
}

// 逐条执行。同类动作失败就跳过该类的剩余动作；被服务端拒过的具体动作记进 rejected，
// 循环模式下后续轮次不再重发（否则每轮都会骚扰一次同一个必败请求）。
function filterCollectionStep(step, collectionRule, config) {
  if (step.manualCheck) return step;
  if (step.kind === 'gainFactory') return collectionRule()(step.body) ? step : null;
  if (step.request === 'FarmHarvestRequest') return collectionRule()({ type: '农田' }) ? step : null;
  if (step.kind !== 'collectProduct') return step;
  const canCollect = collectionRule();
  const ids = step.body.buildingId.filter(buildingId => canCollect({ buildingId }));
  if (!ids.length) return null;
  if (ids.length === step.body.buildingId.length) return step;
  const typeOf = makeTypeResolver(config);
  return { ...step, body: { ...step.body, buildingId: ids },
    label: '收取建筑产物：' + ids.map(buildingId => displayBuilding(config, { buildingId, type: typeOf(buildingId) })).join('、') };
}

async function readCurrentProductionPlan(client, protocol, config, player, settings, ledger, enabled, replies, militarySpeedUp) {
  const survey = await surveyWorld(client,protocol,{config,player,includeCargo:needsCargoDemand(settings),
    ...(replies ? {view:'production', replies} : {})});
  const { surveyBaseAutomation, baseDemands } = await import('./base-automation.mjs');
  const base = await surveyBaseAutomation(client,protocol,config,player,settings,survey,{ledger,demandsOnly:!!replies});
  if (replies && (!survey.stockKnown || survey.orderCheckError || !survey.productionInputsKnown || !base.demandKnown))
    throw new AutomationSkip('生产需求尚未完整同步，等待重新检查');
  return planWorld(survey, {
    config, settings, usage:ledger?.snapshot(), enabled, allowSpeedUp:true, militarySpeedUp, factoryDemandKnown:base.demandKnown,
    ...(replies ? {farmSpeedArchiveKeys:ledger?.keyRecords({kinds:['farmSpeedRebased']})} : {}),
    extraDemand:baseDemands(base,config,settings),
  });
}

export async function runWorld(client, protocol, plan, {
  allowMutate = false,
  window = 400,
  timeout = 15000,
  rejected = new Set(),
  onStep,
  enabled = () => true,
  config, player, cargoEnabled = () => false,
  settings = null, getSettings, getBlockedCollectionTypes, usage, getUsage, beforeStep, afterStep, cancelStep, materialLedger, materialEnabled,
  militarySpeedUp,
} = {}) {
  if (!allowMutate) throw new Error('海面自动化会改变账号状态，需要 --yes');
  const settlement = baseMaterialLedger(player, materialLedger);
  const refill = plan.factoryRefillState;
  if (refill && settlement && enabled('startProduce') && (materialEnabled?.() ?? true) &&
    refill.worldId === exactAutomationId(player?.worldId) && refill.playerId === exactAutomationId(player?.playerId) &&
    refill.policy === JSON.stringify((getSettings?.() ?? settings)?.factory?.refillRules ?? [])) {
    const key = 'factory-refill:' + refill.worldId + ':' + refill.playerId;
    const existing = settlement.keyRecord(key);
    if (existing) {
      if (JSON.stringify(existing.details) !== JSON.stringify(refill)) settlement.updateKeyDetails(key,refill);
    } else if (refill.active.length) {
      const ticket = settlement.reserve({}, {}, {}, {uniqueKey:key,details:refill});
      settlement.confirm(ticket);
    }
  }
  await reconcileBaseMaterialSpends(client, player, settlement, { enabled: materialEnabled });
  await reconcileTrackedSpends(client, player, settlement, { enabled: materialEnabled, probes: new Set(['OnWater']) });
  const pendingProduction = id => pendingBaseMaterialSpends(settlement, player).some(([, row]) => {
    const {evidence,manualOperation} = row.details;
    return evidence?.body?.buildingId === id && (['StartFactoryProduceRequest','CancelFactoryProduceRequest'].includes(evidence.request) ||
      (manualOperation && evidence.request === 'SpeedUpFactoryProduceRequest'));
  });
  const collectionRule = () => makeCollectionRule(config,
    getBlockedCollectionTypes?.() ?? (getSettings?.() ?? settings)?.factory?.blockedCollectionTypes);
  const canRecover = () => plan.actions.some(step => enabled(step.kind) && worldActionAllowed(getSettings?.() ?? settings, step, config, militarySpeedUp)
    && filterCollectionStep(step, collectionRule, config)
    && (step.request === 'StartFactoryProduceRequest' || (step.kind === 'gainFactory' && pendingProduction(step.body.buildingId))))
    || (enabled('startProduce') && (getSettings?.() ?? settings)?.factory.produce && pendingBaseMaterialSpends(settlement, player)
      .some(([, row]) => ['CancelFactoryProduceRequest','SpeedUpFactoryProduceRequest'].includes(row.details.evidence?.request)));
  const recovered = canRecover() ? await recoverFactoryProduction(client, player, settlement,
    { enabled: () => canRecover() && (materialEnabled?.() ?? true) }) : [];
  const guard = createActionGuard(client, getSettings ?? (() => settings), settlement, { enabled: materialEnabled, player, militarySpeedUp });
  const manualGuard = createActionGuard(client, null, settlement, { enabled: materialEnabled, player });
  const results = [];
  const blocked = new Set();
  const failedRecipes = new Set();
  const confirmedBorrow = new Map();
  const harvestResponse = protocol.FarmHarvestResponse;
  const canDecodeHarvest = typeof harvestResponse?.encode === 'function' && typeof harvestResponse?.decode === 'function';
  for (let i = 0; i < plan.actions.length; i++) {
    const step = plan.actions[i];
    if (!enabled(step.kind)) continue;
    if (step.kind === 'finishUpgrade' && step.request === 'FinishUpgradeBuildingRequest') {
      const group = [step];
      while (plan.actions[i+1]?.kind === 'finishUpgrade' && plan.actions[i+1].request === step.request)
        group.push(plan.actions[++i]);
      const finished = await runBuildingFinishes(client,protocol,group,{
        player,enabled,getSettings:()=>getSettings?.() ?? settings,config,materialEnabled,timeout,window,rejected,
      });
      results.push(...finished);
      for (const entry of finished) onStep?.(entry);
      continue;
    }
    if (recovered.length && step.kind === 'startProduce') {
      const entry = { step, ok: false, skipped: true, error: '已重新核对旧工厂记录（' + recovered.map(row => row.product).join('、') + '），丢弃旧排产计划，下一轮按实际库存和队列重算' };
      results.push(entry); onStep?.(entry); continue;
    }
    const currentSettings = getSettings?.() ?? settings;
    const reservationPriority = JSON.stringify(currentSettings?.factory?.demandPriority);
    if ((!step.manualCheck || step.militarySpeedUp) && !worldActionAllowed(currentSettings, step, config, militarySpeedUp)) {
      const entry = { step, ok: false, skipped: true, error: '此动作已在设置中关闭或禁用' };
      results.push(entry); onStep?.(entry); continue;
    }
    if (step.kind === 'gainFactory' && pendingProduction(step.body.buildingId)) {
      const entry = { step, ok: false, skipped: true, error: '同一工厂的排产结果待确认，暂缓领取以保留核对依据' };
      results.push(entry); onStep?.(entry); continue;
    }
    if (currentSettings && settlement && exactAutomationId(player?.worldId) && exactAutomationId(player?.playerId)
        && step.request === 'StartFactoryProduceRequest' && typeof step.demandDriven === 'boolean' && !step.nativeProduction && !step.deferredFactoryKey
        && ['StartFactoryProduceRequest', 'OnWaterRequest', 'OnWaterResponse', 'AllItemRequest', 'AllItemResponse'].every(name => protocol[name])) {
      const batch = [step];
      for (const next of plan.actions.slice(i + 1)) {
        if (next.request !== step.request || next.body?.buildingId !== step.body.buildingId || typeof next.demandDriven !== 'boolean' || next.deferredFactoryKey) break;
        batch.push(next);
      }
      if (batch.length > 1 || step.fastStock && step.verify?.capacity) {
        const entries = await runFactoryBatch(client, batch, { ledger: settlement, protocol, config, player, settings: currentSettings, getSettings,
          enabled, materialEnabled, window, confirmedBorrow, rejected, failedRecipes,
          guard: { before: beforeStep ?? guard.before, after: afterStep ?? guard.after, cancel: cancelStep ?? guard.cancel } });
        if (entries) {
          for (const entry of entries) { results.push(entry); onStep?.(entry); }
          i += batch.length - 1;
          continue;
        }
      }
    }
    const key = stepKey(step);
    const resident = step.kind === 'finishOrder' || step.kind === 'denyOrder';
    const recipe = step.kind === 'startProduce' ? JSON.stringify(step.body) : null;
    if (recipe && failedRecipes.has(recipe)) continue;
    let entry;
    if (step.needsConfirmedBorrow > (confirmedBorrow.get(step.body?.productId) ?? 0)) {
      entry = { step, ok: false, skipped: true, error: '尚未确认居民订单已释放相应库存，稍后复查补产' };
    } else if (!resident && rejected.has(key)) entry = { step, ok: false, skipped: true, error: '刚被服务端拒过，跳过' };
    else if (blocked.has(step.kind)) entry = { step, ok: false, skipped: true, error: `同类动作已失败，本轮不再尝试` };
    else if (step.request === 'FarmHarvestRequest' && !canDecodeHarvest) {
      entry = { step, ok: false, skipped: true, warning: true,
        error: '当前协议包缺少可用的 FarmHarvestResponse。请更新协议包并重启控制台。' };
    } else if (!protocol[step.request]) entry = { step, ok: false, error: `协议表里没有 ${step.request}` };
    else {
      let ticket = null, prepared = false, dispatched = false;
      let actual = step;
      let nativeCheckStarted = false, nativeJournal, nativeTicket;
      let slotAttempt, speedWater, speedItems, farmDemandVersion, farmStillNeeded, onFarmChange, factoryStillNeeded, onFactoryChange;
      const serverNow = () => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
      const activeGuard = step.manualCheck ? manualGuard : {
        before: beforeStep ?? guard.before, after: afterStep ?? guard.after, cancel: cancelStep ?? guard.cancel,
      };
      try {
        if (step.materialRule && currentSettings && player && settlement && step.orderKey) {
          const current = () => enabled('denyOrder') && (materialEnabled?.() ?? true) &&
            (getSettings?.() ?? settings) === currentSettings && currentSettings.resident.reroll;
          const allocation = await readInventoryReservations(client, config, currentSettings, player, settlement, 'resident');
          const fresh = allocation?.survey;
          const order = fresh?.orders.find(row => row.index === step.body.index);
          if (!current() || order?.orderKey !== step.orderKey ||
            residentFilter(order, { ...fresh, available:id => allocation.reservations.available('resident',id) },
              currentSettings, getUsage?.() ?? usage) !== step.materialRule)
            throw new AutomationSkip('订单材料或筛单规则已变化，等待重新检查');
          const result = await rerollResidentOrder(client, protocol, { index:step.body.index, orderKey:step.orderKey,
            config, player, ledger:settlement, enabled:current });
          entry = { step, ok:true, status:result.status, reason:result.label };
          results.push(entry);
          onStep?.(entry);
          continue;
        }
        if (step.kind === 'finishOrder') {
          if (!protocol[step.response]) throw new Error('当前协议不能确认居民订单交付结果');
          // WorkerOrderPop spaces consecutive commits by at least two seconds.
          const delay = (lastOrderSent.get(client) ?? 0) + 2000 - Date.now();
          if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
          if (!enabled(step.kind)) continue;
          if (step.manualCheck || step.weeklyBorrowed?.length || currentSettings) {
            const fresh = await confirmResidentOrder(client, protocol, step, config, player, cargoEnabled, currentSettings, getUsage?.() ?? usage);
            if (fresh.reason) {
              entry = { step, ok: false, skipped: true, error: fresh.reason };
              results.push(entry);
              onStep?.(entry);
              continue;
            }
            if (!enabled(step.kind)) continue;
            actual = fresh.action;
          }
        }
        if (['StartFactoryProduceRequest','SetFactoryAutoProduceRequest'].includes(step.request)) {
          const recipe=rowsOf(config,'BuildingProduceCfg').find(row=>row.itemId===step.body.productId);
          const gate=factoryRecipeAvailability(recipe,client.festivals,Math.floor((Date.now()+(client.serverClockOffsetMs||0))/1000));
          if(recipe&&!gate.allowed)throw new AutomationSkip(gate.reason);
          const failures=factoryFailures.get(client),failure=failures?.get(JSON.stringify([step.request,step.body]));
          if(failure&&failure.signature===step.eligibilityKey&&Date.now()<failure.until)throw new AutomationSkip('前次生产被明确拒绝，等待条件变化：'+failure.reason);
          if(failure)failures.delete(JSON.stringify([step.request,step.body]));
        }
        if (step.verify?.priorityShift || step.refillProduct) {
          if (!currentSettings?.factory.produce || !settlement || !player) throw new AutomationSkip('工厂优先级或库存预留待核对');
          const fresh = await readCurrentProductionPlan(client,protocol,config,player,currentSettings,settlement,enabled);
          const match = fresh.actions.some(candidate => candidate.request === step.request && candidate.body.buildingId === step.body.buildingId &&
            candidate.body.index === step.body.index && candidate.verify?.productId === step.verify.productId &&
            (step.verify.priorityShift
              ? candidate.verify?.expectedQueue === step.verify.expectedQueue &&
                 candidate.verify.fastProducts.join(',') === step.verify.fastProducts.join(',')
              : candidate.refillProduct === step.refillProduct && candidate.verify.finishTime === step.verify.finishTime));
          if (!match || (getSettings?.() ?? settings) !== currentSettings) throw new AutomationSkip('工厂需求、库存或队列已变化，等待重新排产');
        }
        if (step.request === 'CancelFactoryProduceRequest' && !step.verify.priorityShift) {
          if (!currentSettings?.factory.produce || !protocol.OnWaterRequest || !protocol.OnWaterResponse)
            throw new AutomationSkip('普通排产关闭或无法核对工厂队列');
          const [water, bag] = await Promise.all([readSpendState(client,'OnWater'), readSpendState(client,'AllItem')]);
          const snapshot = factoryProductionSnapshot(water, step.body.buildingId);
          if (!snapshot || !Array.isArray(bag?.items)) throw new AutomationSkip('工厂及当前皮肤信息未同步');
          const { building, queue } = snapshot, stock = inventoryStock(bag);
          const freshTiming = await freshFactoryTiming(client, protocol, config, stock);
          const duration = id => freshTiming.factory(rowsOf(config,'BuildingProduceCfg').find(row => row.itemId === id), {building});
          const time = duration(step.verify.productId), fastProducts = step.verify.fastProducts.filter(id => fastProduction(duration(id)));
          if (!knownProductionTime(time) || fastProduction(time) || !fastProducts.length)
            throw new AutomationSkip('生产加成或队列优先级已变化，等待重新排产');
          actual = { ...step, verify:{ ...step.verify, fastProducts } };
          const refill = step.verify.refill;
          if (refill) {
            const type = makeTypeResolver(config)(building.buildingId);
            const recipe = rowsOf(config, 'BuildingProduceCfg').find(row => row.itemId === refill.id && row.buildType === type);
            const now = Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
            if (!recipe || recipe.unlockLevel > building.level || !factoryRecipeAvailability(recipe, client.festivals, now).allowed
              || queue.length !== paramOf(config, SLOTS_PARAM) || queue.some(job => fastProduction(duration(job.productId))))
              throw new AutomationSkip('配方或工厂空位已变化，等待重新排产');
            const vip = rowsOf(config, 'VipLevelCfg').find(row => row.level === player?.vip?.vipLevel);
            const cap = paramOf(config, STOCK_PARAM) + Number(vip?.effects?.find(([effect]) => effect === '加工品存量上限')?.[1] ?? 0);
            let total = stock.get(refill.id) ?? 0;
            for (const other of water.building.filter(row => row.factory && row.level > 0)) {
              const state = factoryProductionSnapshot(water, other.buildingId);
              if (!state) throw new AutomationSkip('工厂队列或待收成品未同步');
              total += state.totals.get(refill.id) ?? 0;
            }
            if (!Number.isSafeInteger(total) || total < 0 || !(total < cap) ||
              refill.thresholds.some(({ id, min }) => !Number.isSafeInteger(stock.get(id)) || stock.get(id) < min))
              throw new AutomationSkip('秒级产物库存已足或用料已变化，取消腾位');
            // 同一在产任务期间只为同一产物尝试腾位一次，避免原生生产回填后反复退队。
            const attempts = factorySlotAttempts.get(client) ?? new Map();
            factorySlotAttempts.set(client, attempts);
            const key = JSON.stringify([building.buildingId, refill.id]);
            const head = JSON.stringify([queue[0]?.productId, queue[0]?.finishTime]);
            if (attempts.get(key) === head) throw new AutomationSkip('本次生产期间已为该产物尝试腾位，等待队列更新');
            slotAttempt = { attempts, key, head };
            actual.verify.expectedQueue = JSON.stringify(queue);
          }
        }
        if (step.request === 'SetFactoryAutoProduceRequest') {
          if (!currentSettings?.factory.cooperateNative) throw new AutomationSkip('原生生产协同已关闭');
          const water = normalize(await client.request('OnWaterRequest', {}, 'OnWaterResponse'));
          const building = water.building?.find(b => b.buildingId === step.body.buildingId);
          const factory = building?.factory;
          if (!factory || building.buildStartTime > 0 || building.buildFinishTime > 0
            || !(water.autoProduceForever || water.autoProduceEndTime > (Date.now()+(client.serverClockOffsetMs||0))/1000)) {
            throw new AutomationSkip('原生自动生产状态已变化，等待下轮重算');
          }
          nativeJournal = sceneVerification(client,'nativeFactoryTarget',step.body.buildingId);
          const saved = nativeJournal?.pending()[0];
          if (saved) {
            if (factory.autoProductId!==saved.productId) throw new AutomationSkip('前次原生生产目标调整待确认');
            await nativeJournal.transition(saved,'confirmed',{source:'工厂自动目标回读'});
          }
          if (factory.autoProductId === step.body.productId) continue;
          if (factory.autoProductId !== step.previousProduct) throw new AutomationSkip('自动生产目标已变化，等待下轮重算');
          const checks = nativeTargetChecks.get(client) ?? new Map(); nativeTargetChecks.set(client,checks);
          const prior = checks.get(step.body.buildingId);
          if (prior && Date.now() < prior.until) { results.push({step,skipped:true,reason:prior.pending?'前次目标调整待确认':'目标调整冷却中'}); continue; }
          checks.set(step.body.buildingId,{until:Date.now()+300000,pending:true});
          nativeCheckStarted = true;
        }
        if (step.request === 'StartFactoryProduceRequest' && step.verify?.capacity && config && player) {
          const water = await readSpendState(client, 'OnWater'), bag = await readSpendState(client, 'AllItem');
          const factory = factoryProductionSnapshot(water, step.body.buildingId);
          const products = bag?.items?.filter(item => (item.itemId ?? item.id) === step.body.productId);
          if (!factory || !Array.isArray(products)
            || products.length > 1 || (products[0] && !Number.isSafeInteger(products[0].num))) throw new AutomationSkip('最新工厂或库存未同步');
          const type = makeTypeResolver(config)(step.body.buildingId);
          const recipe = rowsOf(config, 'BuildingProduceCfg').find(row => row.buildType === type && row.itemId === step.body.productId);
          if (!recipe || !Number.isSafeInteger(recipe.unlockLevel) || recipe.unlockLevel > factory.building.level)
            throw new AutomationSkip('最新工厂等级未解锁所选配方');
          const vip = rowsOf(config, 'VipLevelCfg').find(row => row.level === player.vip?.vipLevel);
          const cap = Number(paramOf(config, STOCK_PARAM)) + Number(vip?.effects?.find(([effect]) => effect === '加工品存量上限')?.[1] ?? 0);
          let incoming = 0;
          for (const building of water.building.filter(row => row.factory && row.level > 0)) {
            const state = factoryProductionSnapshot(water, building.buildingId);
            if (!state) throw new AutomationSkip('工厂队列或待收成品未同步');
            incoming += state.totals.get(step.body.productId) ?? 0;
          }
          if (!(cap > 0) || (products[0]?.num ?? 0) + incoming >= cap) throw new AutomationSkip('最新库存、待收和在产已满，等待下次需求');
          if (step.fastStock) {
            const freshTiming = await freshFactoryTiming(client, protocol, config, inventoryStock(bag));
            if (!fastProduction(freshTiming.factory(recipe,{building:factory.building}))) throw new AutomationSkip('秒级生产加成已变化，等待重新排产');
          }
        }
        const farmSpeedUp = step.request === 'FarmSpeedUpRequest' && (step.militarySpeedUp || step.farmSpeedUpAll || step.farmDemandTarget != null);
        const sourceSpeedUp = step.request === 'SpeedUpFactoryProduceRequest' && !step.manualCheck && step.demandSources?.length;
        if (step.kind === 'speedUpProduce' && step.verify?.productId || farmSpeedUp) {
          let customStockChanged = false;
          const epoch = client.connectionEpoch;
          if (step.farmOrderDemand) farmDemandVersion = materialVersion(client);
          else if (step.farmDemandTarget != null) {
            const cropId = step.verify.productId;
            onFarmChange = ({name,body}) => {
              if (name === 'SCUpdateItem') {
                const items = body?.items;
                if (!Array.isArray(items) || !items.length || items.some(row => !row?.itemId || row.itemId === cropId || row.itemId === SPEED_UP_ITEM)) customStockChanged = true;
              } else if (name === 'SCUpdateWaterBuilding') {
                const changes = body?.building;
                if (!Array.isArray(changes) || !changes.length || changes.some(row => !row?.buildingId || row.buildingId === step.body.buildingId ||
                  row.farm?.productId === cropId || speedWater?.building?.some(b => b.buildingId === row.buildingId && b.farm?.productId === cropId))) customStockChanged = true;
              }
            };
            client.on?.('message',onFarmChange);
          }
          if (sourceSpeedUp) {
            const version = materialVersion(client);
            let changed = false;
            onFactoryChange = ({name}) => {
              if (/^SC(?:Counter|DailyWeeklyReset|Museum|Cargo|Week|Pet|Radar|Guild|HeroRaid|Player)/.test(name)) changed = true;
            };
            client.on?.('message',onFactoryChange);
            factoryStillNeeded = () => !changed && materialVersion(client) === version && client.connectionEpoch === epoch
              && (getSettings?.() ?? settings) === currentSettings;
          }
          speedWater = await readSpendState(client, 'OnWater');
          const { productId, plantTime, finishTime } = step.verify;
          const remaining = finishTime - serverNow();
          let freshSpeeders = Infinity;
          if (farmSpeedUp) {
            const matches = speedWater?.building?.filter(row => row.buildingId === step.body.buildingId) ?? [];
            const farm = matches.length === 1 && matches[0].level > 0 ? matches[0].farm : null;
            if (!farm || farm.productId !== productId || farm.plantTime !== plantTime || farm.ripeTime !== finishTime || remaining <= 0)
              throw new AutomationSkip('农田作物已变化或成熟，等待重新检查');
            if (step.farmDemandTarget != null) {
              if (step.farmOrderDemand === currentSettings?.farm.customPlant) throw new AutomationSkip('农田需求模式已变化，等待重新检查');
              speedItems = await readSpendState(client, 'AllItem');
              const crop = rowsOf(config, 'FarmlandPlantCfg').find(row => row.id === productId);
              if (!Array.isArray(speedItems?.items) || !(crop?.produceNum > 0)) throw new AutomationSkip('作物库存或收成未同步');
              const stock = speedItems.items.filter(item => (item?.itemId ?? item?.id) === productId);
              if (stock.length > 1 || stock.some(item => !Number.isSafeInteger(item.num) || item.num < 0)) throw new AutomationSkip('作物库存未完整同步');
              farmStillNeeded = () => {
                const target = step.farmOrderDemand ? step.farmDemandTarget : currentSettings?.farm.crops.find(c => c.id === productId)?.target ?? 0;
                const available = (stock[0]?.num ?? 0) + ripeCropCount(speedWater.building, productId, serverNow()) * crop.produceNum;
                return client.connectionEpoch === epoch && !customStockChanged &&
                  (farmDemandVersion == null || materialVersion(client) === farmDemandVersion) && available < target;
              };
              if (!farmStillNeeded()) throw new AutomationSkip('库存已变化或现有库存与成熟作物已补足缺口');
              if (step.farmOrderDemand) {
                const fresh = await readCurrentProductionPlan(client,protocol,config,player,currentSettings,settlement,enabled,
                  {OnWaterRequest:speedWater,AllItemRequest:speedItems});
                const candidate = fresh.actions.find(row => row.farmOrderDemand && row.body.buildingId === step.body.buildingId
                  && row.verify.productId === productId && row.verify.finishTime === finishTime);
                if (!candidate || materialVersion(client) !== farmDemandVersion || (getSettings?.() ?? settings) !== currentSettings)
                  throw new AutomationSkip('订单、生产缺料或地块优先级已变化，等待重新检查');
                if (candidate.body.param.useNum < Math.min(step.body.param.useNum, Math.ceil((finishTime - serverNow())/60)))
                  throw new AutomationSkip('其他生产任务已占用加速额度，等待重新检查');
              }
            }
          } else {
            const factory = factoryProductionSnapshot(speedWater, step.body.buildingId);
            const job = factory?.queue.find(row => row.idx === step.body.index);
            if (job?.productId !== productId || job.finishTime !== finishTime || remaining <= 0)
              throw new AutomationSkip('目标生产格已变化或完工，等待重新检查');
            if (sourceSpeedUp) {
              speedItems = await readSpendState(client,'AllItem');
              const fresh = await readCurrentProductionPlan(client,protocol,config,player,currentSettings,settlement,enabled,
                {OnWaterRequest:speedWater,AllItemRequest:speedItems},step.militarySpeedUp ? militarySpeedUp : undefined);
              const candidate = fresh.actions.find(row => row.request === step.request && row.body.buildingId === step.body.buildingId
                && row.body.index === step.body.index && row.verify?.productId === productId && row.verify.finishTime === finishTime
                && row.demandSources?.some(source => step.demandSources.includes(source)));
              if (!factoryStillNeeded() || candidate?.body.speedUp?.type !== step.body.speedUp.type)
                throw new AutomationSkip('来源需求、队列或加速额度已变化，等待重新检查');
              freshSpeeders = candidate.body.speedUp.useNum;
            }
          }
          const field = farmSpeedUp ? 'param' : 'speedUp';
          const payment = step.body[field];
          if (payment.type === SPEED_UP_RUBY_TYPE) {
            if (speedUpDiamondCost(config, farmSpeedUp ? 'common' : 'factory', remaining) !== step.costs[0]?.num)
              throw new AutomationSkip('钻石加速报价已变化，等待重新检查');
          } else {
            const useNum = Math.min(payment.useNum, Math.ceil(remaining / 60), freshSpeeders);
            if (useNum !== payment.useNum) actual = { ...step,
              body:{ ...step.body, [field]:{ ...payment, useNum } }, costs:[{ id:SPEED_UP_ITEM, num:useNum }],
              label: farmSpeedUp ? `使用 ${useNum} 个加速器催熟${displayMaterial(config, productId)}`
                : `使用 ${useNum} 个${displayMaterial(config, SPEED_UP_ITEM)}加速${step.displayFactory}生产`,
            };
          }
        }
        const collectionStep = filterCollectionStep(actual, collectionRule, config);
        if (!collectionStep) throw new AutomationSkip('所选建筑已设置禁止自动领取');
        actual = collectionStep;
        ticket = await activeGuard.before(actual, { waterSnapshot:speedWater, itemSnapshot:speedItems });
        prepared = true;
        if (step.militarySpeedUp && !ticket?.spendKey) throw new AutomationSkip('无法记录军备加速用量，暂缓消费');
        if (!enabled(step.kind) || ((!step.manualCheck || step.militarySpeedUp) && !worldActionAllowed(getSettings?.() ?? settings, actual, config, militarySpeedUp))) {
          await activeGuard.cancel(actual, ticket);
          if(step.request==='SetFactoryAutoProduceRequest')nativeTargetChecks.get(client)?.delete(step.body.buildingId);
          continue;
        }
        if (step.kind === 'finishOrder') lastOrderSent.set(client, Date.now());
        if (resident && actual.orderKey) {
          const session = trackResidentOrders(client);
          if (session.get(step.body.index)?.key !== actual.orderKey) throw new Error('这条居民订单已刷新或已处理，请查看当前订单');
        }
        const priceStillValid = () => {
          if (!speedWater) return true;
          const remaining = step.verify.finishTime - serverNow();
          const payment = farmSpeedUp ? actual.body.param : actual.body.speedUp;
          return payment.type === SPEED_UP_RUBY_TYPE
            ? speedUpDiamondCost(config, farmSpeedUp ? 'common' : 'factory', remaining) === actual.costs[0]?.num
            : Math.ceil(remaining / 60) >= payment.useNum;
        };
        const beforeSend = () => (ticket?.beforeSend?.() ?? true) && enabled(step.kind)
          && reservationPriority === JSON.stringify((getSettings?.() ?? settings)?.factory?.demandPriority)
          && ((step.manualCheck && !step.militarySpeedUp) || worldActionAllowed(getSettings?.() ?? settings, actual, config, militarySpeedUp))
          && filterCollectionStep(actual, collectionRule, config) === actual
          && (step.farmDemandTarget == null || (getSettings?.() ?? settings) === currentSettings)
          && priceStillValid() && (!farmStillNeeded || farmStillNeeded()) && (!factoryStillNeeded || factoryStillNeeded())
          && (!resident || !actual.orderKey || trackResidentOrders(client).get(step.body.index)?.key === actual.orderKey);
        if (step.request === 'FarmPlantRequest') {
          const result = await executeBaseMaterialSpend(client, protocol, actual, {
            player, ledger: settlement, config, timeout, enabled: () =>
              (materialEnabled?.() ?? true) && enabled(step.kind) && worldActionAllowed(getSettings?.() ?? settings, actual, config),
          });
          dispatched = true;
          entry = { step: actual, ...result };
        } else if (step.response && protocol[step.response]) {
          dispatched = true;
          const body = await client.request(step.request, actual.body, step.response, timeout, { beforeSend });
          if (step.kind === 'finishOrder' && !ticket?.spendKey && !body?.reward?.asset?.length) throw new Error('服务端尚未返回居民订单的交付奖励');
          entry = { step: actual, ok: true, body };
        } else {
          // 没有配套 Response：静默即成功，回包是 PromptResponse 就是被拒。
          if (nativeJournal) nativeTicket = await nativeJournal.prepare({request:step.request,label:step.label,
            buildingId:step.body.buildingId,productId:step.body.productId,previousProduct:step.previousProduct});
          dispatched = true;
          const sent = await client.sendWatch(step.request, actual.body, { window, beforeSend });
          if (slotAttempt) slotAttempt.attempts.set(slotAttempt.key, slotAttempt.head);
          entry = { step:actual, ok: true, sent };
          if (step.request === 'SetFactoryAutoProduceRequest') {
            await nativeJournal?.transition(nativeTicket,'sent');
            const water = normalize(await client.request('OnWaterRequest', {}, 'OnWaterResponse'));
            const confirmed = water.building?.find(b => b.buildingId === step.body.buildingId)?.factory?.autoProductId === step.body.productId;
            await nativeJournal?.transition(nativeTicket,confirmed?'confirmed':'unknown',{source:confirmed?'工厂自动目标回读':'自动目标尚未确认'});
            nativeTargetChecks.get(client).set(step.body.buildingId,{until:Date.now()+(confirmed?60000:300000),pending:!confirmed});
            entry = {step,ok:confirmed,status:confirmed?'confirmed':'unknown',reason:confirmed?'已回读确认自动生产目标；本次未逐项核对原队列':'目标切换结果待确认，暂不重复提交'};
          }
        }
        await activeGuard.after(actual, ticket, entry);
      } catch (error) {
        if (prepared && !dispatched) await activeGuard.cancel(actual, ticket);
        if (nativeTicket) {
          const certain = !dispatched || conclusivelyUnsent(error,step.request);
          await nativeJournal.transition(nativeTicket,certain?(error.prompt?'rejected':'canceled'):'unknown',
            {source:certain?'明确未执行':'原生生产回读未完成'}).catch(()=>{});
        }
        const collectionChanged = error.notSent && filterCollectionStep(actual, collectionRule, config) !== actual;
        entry = { step: actual, ok: false, ...(error.code === 'AUTOMATION_SKIP' || collectionChanged ? { skipped: true } : {}),
          error: collectionChanged ? '自动领取名单已变化，本轮等待重新计算' : error.message };
        if (dispatched && ticket?.spendKey) await activeGuard.after(actual, ticket, entry, error);
        if(['StartFactoryProduceRequest','SetFactoryAutoProduceRequest'].includes(step.request)&&error.prompt&&error.request===step.request){
          const failures=factoryFailures.get(client)??new Map();factoryFailures.set(client,failures);
          failures.set(JSON.stringify([step.request,step.body]),{signature:step.eligibilityKey,until:/limited item not available/i.test(error.message)?Infinity:Date.now()+300000,reason:error.message});
        }
        if(nativeCheckStarted&&(!dispatched||error.notSent||error.prompt&&error.request===step.request))nativeTargetChecks.get(client)?.delete(step.body.buildingId);
        if (recipe && error.code !== 'AUTOMATION_SKIP') failedRecipes.add(recipe);
        // Each plot has independent prerequisites. A failed build must not
        // suppress other plots, or prevent a later fresh survey from retrying it.
        if (error.code !== 'AUTOMATION_SKIP' && !collectionChanged && !resident && !['build', 'farm', 'upgrade', 'weekFactory', 'startProduce'].includes(step.kind)) {
          rejected.add(key);
          blocked.add(step.kind);
        }
      } finally {
        if (onFarmChange) client.off?.('message',onFarmChange);
        if (onFactoryChange) client.off?.('message',onFactoryChange);
        // 回包丢失也可能已经交付。更新后的订单标识继续有效。
        if (dispatched && resident && actual.orderKey && trackResidentOrders(client).get(step.body.index)?.key === actual.orderKey) {
          trackResidentOrders(client).delete(step.body.index);
        }
      }
      if (entry?.ok) for (const item of actual.weeklyBorrowed ?? []) confirmedBorrow.set(item.id, (confirmedBorrow.get(item.id) ?? 0) + item.num);
    }
    results.push(entry);
    onStep?.(entry);
    if (entry.ok) await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return { results, rejected, blocked: [...blocked] };
}

// --- 资源田 ------------------------------------------------------------------
//
// 「哪些 gridIdx 是田、是什么类型」不在协议里也不在 591 张配置表里，只在 CDN bundle world_map 的
// JsonAsset 里。地图首次读取时自动缓存到 work/cdn/，编码是 resType * 10000 + cityId。
// 占田（ChallengeResFieldRequest）要求「该田所属城是我方城 + 有闲置且 durability > 0 的舰队」，
// 无可用舰队时，手动占田与资源田自动更新都等待舰队就绪。

export const MAP_DIR = path.resolve(import.meta.dirname, '../work/cdn');

export function mapPath(scenarioId) {
  return path.join(MAP_DIR, `world_map.world_map${scenarioId > 0 ? scenarioId : 1}.json`);
}

const mapLoads = new Map();

// 版本来自游戏包 src/settings.0afbd.json 的 assets.bundleVers.world_map。
async function fetchMap(file, scenarioId) {
  const getJson = async url => {
    const reply = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!reply.ok) throw new Error('地图下载失败（HTTP ' + reply.status + '）');
    return reply.json();
  };
  const cfg = await getJson(SERVER + 'remote/world_map/config.2ca75.json');
  const entry = Object.entries(cfg.paths).find(([, row]) => row[0] === 'world_map' + scenarioId && cfg.types[row[1]] === 'cc.JsonAsset');
  if (!entry) throw new Error('游戏资源中没有场景 ' + scenarioId + ' 的地图');
  const raw = await getJson(assetUrl('world_map', cfg, Number(entry[0]), 'cc.JsonAsset'));
  const map = parseMap(raw, file, scenarioId);
  fs.mkdirSync(MAP_DIR, { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify(raw));
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
  return map;
}

export function loadMapAsset(id, resources = null) {
  const scenarioId = id > 0 ? id : 1;
  if (!Number.isSafeInteger(scenarioId)) throw new Error('地图场景编号无效');
  const file = resources ? resources.mapFiles[scenarioId] : mapPath(scenarioId);
  if (!file) return Promise.reject(new Error('当前资源版本缺少场景 ' + scenarioId + ' 的地图'));
  if (!mapLoads.has(file)) {
    const job = (async () => {
      try { return parseMap(JSON.parse(fs.readFileSync(file, 'utf8')), file, scenarioId); }
      catch (error) {
        if (resources) throw error;
        return fetchMap(file, scenarioId);
      }
    })().catch(error => { mapLoads.delete(file); throw error; });
    mapLoads.set(file, job);
  }
  return mapLoads.get(file);
}

function parseMap(raw, file, scenarioId) {
  const data = raw?.[5]?.[0]?.[2];
  if (!Array.isArray(data?.mapData) || !data.mapInfo?.width || data.mapData.length !== data.mapInfo.width * data.mapInfo.height)
    throw new Error('地图格子数据不完整');
  const { mapInfo, cityInfo, mapData } = data;
  return {
    file,
    scenarioId: scenarioId > 0 ? scenarioId : 1,
    width: mapInfo?.width ?? 0,
    height: mapInfo?.height ?? 0,
    tileWidth: mapInfo?.tileWidth ?? 0,
    tileHeight: mapInfo?.tileHeight ?? 0,
    cityInfo,
    pollutionData: data.pollutionData,
    cityAt(gridIdx) { return mapData[gridIdx] === undefined ? 0 : mapData[gridIdx] % 1000; },
    fieldCount: mapData.reduce((n, v) => n + (Math.floor(v / 10000) % 10 ? 1 : 0), 0),
    fieldAt(gridIdx) {
      const v = mapData[gridIdx];
      if (v === undefined) return null;
      const resType = Math.floor(v / 10000) % 10;
      if (!resType) return null;
      return { gridIdx, resType, cityId: v % 1000 };
    },
  };
}

// 舰队状态：1=IDLE 2=MOVING 3=BATTLING 4=REPAIRING 5=QUEUING（客户端 FleetState 枚举）。
export function idleFleets(survey) {
  return (survey.fleets ?? []).filter((f) => Number(f.state) === 1 && Number(f.durability) > 0);
}

export function formatFieldReport(survey, map, mapError) {
  const lines = [];
  const info = survey.resFields;
  const fields = info?.fields ?? [];
  const locked = survey.player?.level > 0 && survey.player.level < survey.worldOpenLevel;
  if (locked) lines.push(`世界玩法 ${survey.worldOpenLevel} 级开放，当前角色 ${survey.player.level} 级`);
  lines.push(info ? `已占资源田 ${fields.length}/${info.maxNum ?? '?'}` : '未取得资源田信息');
  for (const f of fields) {
    const at = map?.fieldAt(f.gridIdx);
    lines.push(`  gridIdx=${f.gridIdx} cityId=${f.cityId} type=${f.type}${at ? ` (地图: 城 ${at.cityId} 类型 ${at.resType})` : ''}`);
  }
  const idle = idleFleets(survey).filter(resourceFieldFleetIdle);
  if (!survey.fleets) lines.push('未取得舰队信息，可稍后刷新');
  else if (survey.fleets.length) lines.push(`舰队 ${survey.fleets.length} 支，其中闲置可用 ${idle.length} 支${idle.length ? `（${idle.map(f => f.buildingId).join('、')}）` : ''}`);
  else if (!locked) lines.push('当前账号暂无舰队');
  if (map) lines.push(`场景 ${map.scenarioId} · 地图 ${map.width}×${map.height}，资源田 ${map.fieldCount} 块，城池 ${Object.keys(map.cityInfo ?? {}).length} 座`);
  else lines.push('本次未取得场景地图' + (mapError ? '：' + mapError : ''));
  return lines.join('\n');
}

// 手动占田：显式给 gridIdx，舰队要么点名要么自动挑闲置的；条件不满足就直接拒绝，不发请求。
export function planFieldOccupy(survey, gridIdx, { fleetBuildingIds = [] } = {}) {
  const info = survey.resFields;
  if (survey.player?.level < survey.worldOpenLevel) return { error: `世界玩法 ${survey.worldOpenLevel} 级开放` };
  if (!info || !survey.fleets) return { error: '未取得资源田或舰队状态，请刷新后重试' };
  if (info && (info.fields ?? []).length >= (info.maxNum ?? 0)) {
    return { error: `已占 ${info.fields.length}/${info.maxNum} 块田，达到上限` };
  }
  const idle = idleFleets(survey).filter(resourceFieldFleetIdle);
  const picks = fleetBuildingIds.length > 0 ? fleetBuildingIds : idle.slice(0, 1).map((f) => f.buildingId);
  if (picks.length === 0) {
    return { error: '没有闲置且耐久>0 的舰队可派，占田会被服务端拒绝' };
  }
  const known = new Set((survey.fleets ?? []).map((f) => f.buildingId));
  const unknown = picks.filter((id) => !known.has(id));
  if (unknown.length > 0) return { error: `舰队 ${unknown.join(',')} 不在 MyFleetsResponse 里` };
  const idleIds = new Set(idle.map(fleet => fleet.buildingId));
  const busy = picks.filter(id => !idleIds.has(id));
  if (busy.length) return { error: '舰队 ' + busy.join('、') + ' 未在主城空闲或耐久不足' };
  return {
    action: {
      kind: 'challengeField',
      request: 'ChallengeResFieldRequest',
      response: null,
      body: { resFieldGridIdx: Number(gridIdx), fleetBuildingIds: picks },
      label: `占田 gridIdx=${gridIdx} 派 ${picks.join(',')}`,
    },
  };
}

export function planFieldGiveUp(survey, gridIdx) {
  const owned = (survey.resFields?.fields ?? []).some((f) => Number(f.gridIdx) === Number(gridIdx));
  if (!owned) return { error: `gridIdx=${gridIdx} 不在我已占的田里` };
  return {
    action: {
      kind: 'giveUpField',
      request: 'GiveUpResFieldRequest',
      response: null,
      body: { resFieldGridIdx: Number(gridIdx) },
      label: `放弃资源田 gridIdx=${gridIdx}`,
    },
  };
}

export function formatWorldPlan(survey, plan) {
  const lines = [];
  lines.push(`人口 ${survey.population}/${survey.maxPopulation}  库存 ${survey.stock.size} 种  工厂 ${survey.factories.length} 栋  订单 ${survey.orders.length} 条`);
  if (survey.futurePopulation > survey.population) lines.push(`民居施工完成后人口 ${survey.futurePopulation}`);
  if (survey.resFields) {
    const fields = survey.resFields.fields ?? [];
    lines.push(`资源田 ${fields.length}/${survey.resFields.maxNum ?? '?'}${fields.length ? `  已占 ${fields.map((f) => f.gridIdx).join(',')}` : ''}`);
  }
  for (const action of plan.actions) lines.push(`动作 ${action.label}`);
  for (const note of [...survey.notes, ...plan.notes]) lines.push(`跳过 ${note}`);
  return lines.join('\n');
}
