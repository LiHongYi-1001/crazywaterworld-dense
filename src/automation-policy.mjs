import { randomUUID } from 'node:crypto';
import { captureSpendEvidence, confirmsFarmSpeedUp, confirmsSpend, factoryDeferralAlreadyQueued, readSpendState, spendTargets } from './spend-evidence.mjs';
import { normalize } from './worlds.mjs';
import { activityTaskEnabled, activityProductionEnabled } from './activity-automation.mjs';
import { guildShipActivityBlocker } from './activity-directory.mjs';
import { materialSpendRecords } from './order-material-spends.mjs';
import { reviewEndedOrderHolds } from './order-material-check.mjs';
import { limitOrUnlimited } from './configured-limits.mjs';

export class AutomationSkip extends Error {
  constructor(message) { super(message); this.code = 'AUTOMATION_SKIP'; }
}

export function exactAutomationId(value) {
  let number;
  if (typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value)) number = BigInt(value);
  else if (Number.isSafeInteger(value)) number = BigInt(value);
  else if (Number.isInteger(value?.low) && Number.isInteger(value.high)) number = (BigInt(value.high) << 32n) + BigInt(value.low >>> 0);
  return number > 0n && number <= (1n << 63n) - 1n ? number.toString() : null;
}

export function heroTicketRecruitScope(player, { military = false } = {}) {
  const world = exactAutomationId(player?.worldId), role = exactAutomationId(player?.playerId);
  const prefix = military ? 'military-hero-recruit:' : 'hero-ticket-recruit:';
  return world && role ? prefix + world + ':' + role : '';
}

export function hasPendingHeroTicketRecruit(ledger, player) {
  const scope = heroTicketRecruitScope(player);
  const militaryScope = heroTicketRecruitScope(player, { military:true });
  return !!scope && Object.values(ledger?.keyRecords?.({ details:{scope:[scope,militaryScope]}, pendingOnly:true }) ?? {}).some(row => !row.confirmed && !row.expired
    && [scope, militaryScope].includes(row.details?.scope));
}

export function heroTicketDailyLimit(limit, counters) {
  return Math.max(0, limitOrUnlimited(limit) - (counters.militaryHeroRecruitCards ?? 0));
}

export function automationWireId(value) {
  const id = exactAutomationId(value);
  if (!id) throw new AutomationSkip('无法精确确认目标标识，已跳过');
  const number = BigInt(id);
  return { low: Number(BigInt.asIntN(32, number)), high: Number(number >> 32n), unsigned: false };
}

const gatherTasks = new Set(['autoFish', 'autoDive', 'autoSalvage', 'floaters', 'antiqueFloaters', 'fishEnhance', 'diveEnhance', 'salvageEnhance', 'fishBook', 'diveKey']);

export function gatherEnabled(settings) {
  return !settings || (settings.loop.world && settings.gather.enabled !== false);
}

export function worldPreferenceEnabled(settings, kind, militarySpeedUp) {
  if (!settings) return true;
  if (!activityTaskEnabled(settings,kind)) return false;
  if (gatherTasks.has(kind) && !gatherEnabled(settings)) return false;
  if (['gainFactory', 'collectProduct', 'finishUpgrade', 'build', 'buildSupply', 'upgrade', 'weekFactory', 'finishOrder', 'denyOrder', 'startProduce', 'farm', 'speedUpUpgrade', 'speedUpProduce'].includes(kind) && !settings.loop.world) return false;
  const b = settings.building, f = settings.factory, r = settings.resident;
  switch (kind) {
    case 'gainFactory': return f.enabled && f.gain;
    case 'collectProduct': return b.enabled && b.collect;
    case 'finishUpgrade': return b.enabled && b.finish;
    case 'build': return b.enabled && b.build;
    case 'buildSupply': return b.enabled && b.supply && (b.build || b.upgrade) && f.enabled && f.produce;
    case 'upgrade': case 'weekFactory': return b.enabled && b.upgrade;
    case 'finishOrder': return r.enabled;
    case 'denyOrder': return r.enabled && r.reroll;
    case 'startProduce': return f.enabled && (f.produce || f.cooperateNative);
    case 'farm': return settings.farm.enabled;
    case 'speedUpUpgrade': return b.enabled && b.speedUp;
    case 'speedUpProduce': return f.enabled && (militarySpeedUp
      ? militarySpeedUp.accelerators === true || militarySpeedUp.diamonds === true
      : f.speedUp || f.speedUpSources.length > 0);
    default: return true;
  }
}

export function needsCargoDemand(settings) {
  return !!settings && settings.loop.world && settings.factory.enabled && settings.factory.demandPriority.includes('cargo')
    && (settings.factory.produce && settings.factory.demandFirst || settings.factory.cooperateNative || settings.factory.speedUpSources.includes('cargo'));
}

export function nativePreferenceEnabled(settings, key) {
  if (!settings) return true;
  if (!activityTaskEnabled(settings,key)) return false;
  if (gatherTasks.has(key) && !gatherEnabled(settings)) return false;
  const map = {
    adSpeedUpProduce: () => settings.loop.world && settings.factory.enabled,
    adSpeedUpBuilding: () => settings.loop.world && settings.building.enabled,
    adSpeedUpMuseum: () => settings.loop.world,
    trialPaidSweep: () => settings.trials?.paid === true,
    trialAdSweep: () => settings.trials?.ads === true,
    collect: () => settings.loop.world && ((settings.building.enabled && settings.building.collect) || (settings.factory.enabled && settings.factory.gain)),
    cargo: () => settings.loop.world && settings.cargo.enabled,
    farm: () => settings.loop.world && settings.farm.enabled,
    floaters: () => settings.loop.world && settings.gather.floaters,
    antiqueFloaters: () => settings.loop.world && settings.gather.antiqueFloaters,
    autoFish: () => settings.loop.world && settings.gather.fishing,
    autoDive: () => settings.loop.world && settings.gather.diving,
    autoSalvage: () => settings.loop.world && settings.gather.salvage,
    fishEnhance: () => settings.loop.world && settings.gather.upgradeFishing,
    diveEnhance: () => settings.loop.world && settings.gather.upgradeDiving,
    salvageEnhance: () => settings.loop.world && settings.gather.upgradeSalvage,
    dailyRewards: () => settings.dailies.enabled && settings.dailies.claimTasks,
    chests: () => settings.dailies.enabled && (settings.dailies.claimDailyChest || settings.dailies.claimWeeklyChest),
    gift: () => settings.dailies.enabled && settings.dailies.claimGift,
    battleReportRewards: () => settings.schedule?.battleReportRewards === true,
    tasks: () => settings.loop.tasks || (settings.loop.world && settings.resident.rewards),
    speedUp: () => settings.loop.world && ((settings.building.enabled && settings.building.speedUp) || (settings.factory.enabled && (settings.factory.speedUp || settings.factory.speedUpSources.length)) || (settings.farm.enabled && (settings.farm.speedUp || settings.farm.speedUpAll))),
    paidGold: () => settings.loop.dailies && settings.gold.enabled,
    freeGold: () => settings.loop.dailies && settings.dailies.enabled,
    freeRecruit: () => settings.loop.dailies && settings.dailies.enabled,
    ticketRecruit: () => settings.loop.dailies && settings.dailies.enabled && !settings.heroTickets?.enabled,
    arena: () => settings.loop.dailies && settings.dailies.enabled,
    pirate: () => settings.loop.dailies && settings.dailies.enabled,
    shop: () => settings.loop.dailies && settings.dailies.enabled,
  };
  if (map[key]) return !!map[key]();
  return worldPreferenceEnabled(settings, key);
}

export function resourceReserve(settings, id) {
  if (!settings) return 0;
  if (id === '建筑蓝图') return settings.building.keepBlueprints;
  if (id === '加速器') return settings.resources.keepAccelerators;
  if (id === '英雄经验') return settings.heroes.keepExp;
  if (id === 'RUBY') return settings.resources.diamondThreshold;
  return 0;
}

export function factoryItemSpeedEnabled(factory, productId, militarySpeedUp) {
  const enabled = militarySpeedUp
    ? militarySpeedUp.accelerators === true || militarySpeedUp.diamonds === true
    : factory.speedUp;
  return enabled && (!factory.speedUpItems.length || factory.speedUpItems.includes(productId));
}

function militarySpeedPaymentAllowed(settings, step, permission) {
  const payment = step.request === 'FarmSpeedUpRequest' && step.kind === 'farm' ? step.body?.param
    : step.request === 'SpeedUpFactoryProduceRequest' && step.kind === 'speedUpProduce' ? step.body?.speedUp : null;
  const cost = step.costs?.[0];
  if (!settings || !permission || step.costs?.length !== 1 || !Number.isSafeInteger(cost?.num) || cost.num <= 0) return false;
  if (payment?.type === 2) return permission.accelerators === true && cost.id === '加速器' && payment.useNum === cost.num;
  return payment?.type === 1 && payment.useNum === 0 && permission.diamonds === true
    && settings.resources.allowDiamonds === true && cost.id === 'RUBY';
}

export function worldActionAllowed(settings, step, config, militarySpeedUp) {
  if (step.militarySpeedUp && !militarySpeedPaymentAllowed(settings, step, militarySpeedUp)) return false;
  const scopedSpeedUp = step.militarySpeedUp ? militarySpeedUp : undefined;
  if (!settings) return true;
  // 旧计划包含已关闭来源时整笔重新排产，避免共享材料的数量仍沿用旧活动缺口。
  if (step.demandSources?.some(source=>!activityProductionEnabled(settings,source))) return false;
  if (!worldPreferenceEnabled(settings, step.kind, scopedSpeedUp)) return false;
  const id = step.body?.buildingId;
  const type = typeof id === 'string' ? (config?.tables?.BuildingCfg?.data ?? []).map(row => row.buildingType).sort((a, b) => b.length - a.length).find(t => id.endsWith(t)) : null;
  if (['build', 'upgrade', 'weekFactory'].includes(step.kind) && settings.building.disabledTypes.some(value => value === id || value === type)) return false;
  if (['startProduce', 'speedUpProduce'].includes(step.kind) && settings.factory.disabledTypes.some(value => value === id || value === type)) return false;
  if (step.refillProduct && (!settings.factory.produce || !settings.factory.speedUp || !settings.factory.refillSpeedUp)) return false;
  if (step.kind === 'speedUpProduce' && step.verify?.productId && !step.refillProduct && !factoryItemSpeedEnabled(settings.factory, step.verify.productId, scopedSpeedUp)
      && !step.demandSources?.some(source => settings.factory.speedUpSources.includes(source))) return false;
  if (step.request === 'SetFactoryAutoProduceRequest' && !settings.factory.cooperateNative) return false;
  if (['StartFactoryProduceRequest', 'CancelFactoryProduceRequest'].includes(step.request) && !settings.factory.produce) return false;
  if (step.request === 'FarmHarvestRequest') return settings.farm.enabled && settings.farm.harvest;
  if (step.request === 'FarmPlantRequest') return settings.farm.enabled && (settings.farm.autoPlant || settings.farm.customPlant);
  if (step.request === 'FarmSpeedUpRequest') return settings.farm.enabled && (step.farmSpeedUpAll
    ? settings.farm.speedUpAll === true : (!!scopedSpeedUp || settings.farm.speedUp || settings.farm.speedUpAll === true));
  return true;
}

export function productsUsingCrops(crops, recipes) {
  const outputs = new Map();
  for (const {itemId, costItem} of recipes) if (itemId) for (const [ingredient, quantity] of costItem ?? []) {
    if (!(quantity > 0)) continue;
    if (!outputs.has(ingredient)) outputs.set(ingredient, []);
    outputs.get(ingredient).push(itemId);
  }
  const related = new Set(crops);
  for (const ingredient of related) for (const output of outputs.get(ingredient) ?? []) related.add(output);
  return related;
}

export function residentMaterialRule(order, survey, settings) {
  const r = settings?.resident;
  if (!r?.enabled) return null;
  if (r.blockedMaterials.some(id => order.requirements.some(item => item.id === id))) return '包含不准消耗的材料';
  if (r.skipCrops && order.requirements.some(item => survey.cropIds?.has(item.id))) return '已设置跳过农作物订单';
  if (r.skipCrops && r.skipCropIngredients && order.requirements.some(item => survey.cropProducts?.has(item.id)))
    return '包含以农作物为原料的加工品';
  if (r.skipProduction && !survey.orderCheckError) {
    const available = survey.available ?? (id => survey.have(id) - resourceReserve(settings, id));
    if (order.requirements.some(item => available(item.id) < item.num)) return '可用库存不足，已设置跳过需生产的订单';
  }
  return null;
}

export function residentFilter(order, survey, settings, usage = {}) {
  if (!settings) return null;
  const r = settings.resident;
  if (!r.enabled) return '居民需求总开关已关闭';
  const count = Math.max(Number(survey.orderOfTheDay?.orderNum ?? 0), Number(usage.counters?.residentOrders ?? 0));
  if (r.dailyCap > 0 && count >= r.dailyCap) return `今日满足次数 ${count}，已达上限 ${r.dailyCap}`;
  const rule = residentMaterialRule(order, survey, settings);
  if (rule) return rule;
  if (r.minExp > 0 && (order.rewardExp == null || order.rewardExp < r.minExp)) return `经验奖励未达到 ${r.minExp}`;
  if (r.minGold > 0 && (order.rewardGold == null || order.rewardGold < r.minGold)) return `金币奖励未达到 ${r.minGold}`;
  return null;
}

export function usageLimits(settings) {
  return {
    diamonds: settings.resources.allowDiamonds ? limitOrUnlimited(settings.resources.diamondDailyLimit) : 0,
    ...(settings.resident.dailyCap > 0 ? { residentOrders: settings.resident.dailyCap } : {}),
    ...(settings.cargo.dailyLoadLimit > 0 ? { cargoLoads: settings.cargo.dailyLoadLimit } : {}),
    ...(settings.pet?.dailyLimit > 0 ? { petBreedStarts: settings.pet.dailyLimit } : {}),
    museumGuides: limitOrUnlimited(settings.museum.dailyGuideLimit),
    goldPaidTimes: settings.gold.times,
  };
}

function actionCosts(step) {
  const costs = new Map();
  for (const item of step.costs ?? []) {
    if (!item?.id || !Number.isSafeInteger(item.num) || item.num < 0) throw new AutomationSkip('动作消耗数据不完整，本轮跳过');
    if (item.num === 0) continue;
    const total = (costs.get(item.id) ?? 0) + item.num;
    if (!Number.isSafeInteger(total)) throw new AutomationSkip('动作消耗数据不完整，本轮跳过');
    costs.set(item.id, total);
  }
  return costs;
}

export function actionCounters(step) {
  const result = { ...step.counters };
  const costs = actionCosts(step);
  if (step.request === 'PetBreedRequest') {
    result.petBreedStarts = 1;
    result.petBreedGold = costs.get('GOLD') ?? 0;
  }
  const diamonds = costs.get('RUBY') ?? 0;
  if (diamonds) result.diamonds = diamonds;
  return result;
}

export function pendingBaseMaterialSpends(ledger, player) {
  const worldId = exactAutomationId(player?.worldId), playerId = exactAutomationId(player?.playerId);
  if (!ledger?.keyRecords || !worldId || !playerId) return [];
  return materialSpendRecords(selection=>ledger.keyRecords(selection),worldId,playerId);
}

const resourceIds = { EXP: 1, GOLD: 3, RUBY: 4, ARENA_POINT: 5, LEAGUE_POINT: 6 };

async function spendBalances(client, ids, itemSnapshot) {
  const itemIds = ids.filter(id => !Object.hasOwn(resourceIds, id));
  const currencyIds = ids.filter(id => Object.hasOwn(resourceIds, id));
  const balances = new Map();
  if (itemIds.length) {
    const bag = itemSnapshot ?? normalize(await client.request('AllItemRequest', {}, 'AllItemResponse', 8000));
    if (!Array.isArray(bag?.items)) throw new AutomationSkip('无法确认当前道具余额');
    const stock = new Map();
    for (const item of bag.items) {
      const id = item?.itemId ?? item?.id;
      if (typeof id !== 'string' || !id || stock.has(id) || !Number.isSafeInteger(item.num) || item.num < 0) {
        throw new AutomationSkip('道具库存数据缺失或重复');
      }
      stock.set(id, item.num);
    }
    for (const id of itemIds) balances.set(id, stock.get(id) ?? 0);
  }
  if (currencyIds.length) {
    const resources = normalize(await client.request('AllResourceRequest', {}, 'AllResourceResponse', 8000));
    for (const id of currencyIds) {
      const rows = resources?.list?.filter(row => row.res === resourceIds[id]);
      const amount = rows?.[0]?.amount;
      if (rows?.length !== 1 || !Number.isSafeInteger(amount) || amount < 0) throw new AutomationSkip('无法确认当前资源余额');
      balances.set(id, amount);
    }
  }
  return balances;
}

const overlaps = (details, ids, targets) => details.materials.some(id => ids.has(id))
  || details.targets?.some(target => targets.includes(target));

export function farmSpeedUpBlockReason(step, pending) {
  const ids = new Set(actionCosts(step).keys()), targets = spendTargets(step);
  const entry = pending.find(([, { details }]) => details.evidence?.request === 'FarmSpeedUpRequest' && overlaps(details, ids, targets));
  if (!entry) return '';
  const { evidence, materials } = entry[1].details;
  const count = evidence.body?.param?.type === 2 && Number.isSafeInteger(evidence.body.param.useNum) && evidence.body.param.useNum > 0
    ? evidence.body.param.useNum + ' 个加速器' : materials.map(id => id === 'RUBY' ? '钻石' : id).join('、');
  const target = [evidence.body?.buildingId, evidence.before?.productId, count].filter(Boolean).join(' · ');
  return '农田加速待确认' + (target ? '（' + target + '）' : '') + '，暂缓相关消费';
}

export function factorySpeedUpBlockReason(step, pending) {
  const ids = new Set(actionCosts(step).keys()), targets = spendTargets(step);
  const entry = pending.find(([, { details }]) => details.evidence?.request === 'SpeedUpFactoryProduceRequest' && overlaps(details, ids, targets));
  if (!entry) return '';
  const { evidence } = entry[1].details, { speedUp } = evidence.body ?? {};
  const count = speedUp?.type === 2 && Number.isSafeInteger(speedUp.useNum) && speedUp.useNum > 0 ? speedUp.useNum + ' 个加速器' : '';
  const target = [evidence.body?.buildingId, evidence.verify?.productId, count].filter(Boolean).join(' · ');
  return '工厂加速待确认' + (target ? '（' + target + '）' : '') + '，暂缓相关消费';
}

export function archivedFactorySpeedUpBlockReason(step, keys, player, batch = step.verify) {
  if (step.request !== 'SpeedUpFactoryProduceRequest' || !keys || !batch?.productId || !Number.isSafeInteger(batch.finishTime)) return '';
  const worldId = exactAutomationId(player?.worldId), playerId = exactAutomationId(player?.playerId);
  const { buildingId, index = 0 } = step.body;
  if (!worldId || !playerId || !buildingId) return '';
  for (const { details } of Object.values(keys)) {
    const evidence = details?.evidence;
    if (details?.kind !== 'factoryRebased' || details.worldId !== worldId || details.playerId !== playerId ||
        evidence?.request !== step.request || evidence.body?.buildingId !== buildingId || (evidence.body.index ?? 0) !== index) continue;
    if (evidence.before?.some(job => job.idx === index && job.productId === batch.productId && job.finishTime === batch.finishTime))
      return buildingId + '旧生产批次加速结果未知，保留防重';
  }
  return '';
}

export function archivedFarmSpeedUpBlockReason(step, keys, player, farm = step.verify) {
  if (step.request !== 'FarmSpeedUpRequest' || !keys) return '';
  const worldId = exactAutomationId(player?.worldId), playerId = exactAutomationId(player?.playerId);
  const buildingId = step.body?.buildingId;
  if (!worldId || !playerId || !buildingId) return '';
  const hasIdentity = typeof farm?.productId === 'string' && farm.productId &&
    Number.isSafeInteger(farm.plantTime) && farm.plantTime > 0;
  for (const { details } of Object.values(keys)) {
    const batch = details?.batch;
    if (details?.kind !== 'farmSpeedRebased' || details.outcome !== 'unknown' ||
        batch?.worldId !== worldId || batch.playerId !== playerId || batch.buildingId !== buildingId) continue;
    if (!hasIdentity) return buildingId + '上一批加速结果未知，当前种植批次待确认';
    if (farm.plantTime <= batch.plantTime) return buildingId + '旧批次加速结果未知，保留防重';
  }
  return '';
}

function currentFarmBatch(water, buildingId) {
  if (!Array.isArray(water?.building)) return null;
  const matches = water.building.filter(row => row?.buildingId === buildingId);
  if (matches.length !== 1 || !Number.isSafeInteger(matches[0].level) || matches[0].level < 1) return null;
  const { farm, level } = matches[0];
  if (farm == null) return { level, farm:null };
  const { productId, plantTime, ripeTime } = farm;
  if (typeof productId !== 'string' || !productId || !Number.isSafeInteger(plantTime) || plantTime < 1 ||
      !Number.isSafeInteger(ripeTime) || ripeTime < plantTime) return null;
  return { level, farm:{ productId, plantTime, ripeTime } };
}

export async function recoverEndedFarmSpeedUps(client, player, ledger, { enabled = () => true } = {}) {
  if (!ledger?.archiveEndedFarmSpeedUp) return 0;
  const worldId = exactAutomationId(player?.worldId), playerId = exactAutomationId(player?.playerId);
  const epoch = client.connectionEpoch;
  const current = () => enabled() && client.connected !== false && client.connectionEpoch === epoch &&
    worldId && playerId && worldId === exactAutomationId(player.worldId) && playerId === exactAutomationId(player.playerId);
  if (!current()) return 0;
  const candidates = pendingBaseMaterialSpends(ledger, player).filter(([, record]) => {
    const { details } = record, evidence = details.evidence;
    const { plantTime, ripeTime } = evidence?.before ?? {};
    return !record.expired && details.kind === 'baseSpend' && !details.observed && !details.farmSpeedDebit &&
      evidence?.request === 'FarmSpeedUpRequest' && evidence.body?.param?.type === 2 &&
      Number.isSafeInteger(plantTime) && plantTime > 0 && Number.isSafeInteger(ripeTime) && ripeTime > plantTime;
  });
  if (!candidates.length) return 0;
  let archived = 0;
  try {
    const first = await readSpendState(client, 'OnWater');
    if (!current()) return 0;
    const ended = candidates.flatMap(([key, { id, details }]) => {
      const { body, before } = details.evidence, buildingId = body.buildingId;
      const batch = currentFarmBatch(first, buildingId);
      if (!batch || (batch.farm && batch.farm.plantTime <= before.plantTime)) return [];
      return [{ key, id, buildingId, batch }];
    });
    if (!ended.length) return 0;
    const stock = (await spendBalances(client, ['加速器'])).get('加速器');
    if (!current()) return 0;
    const second = await readSpendState(client, 'OnWater');
    if (!current()) return 0;
    const latestStock = (await spendBalances(client, ['加速器'])).get('加速器');
    if (stock !== latestStock || !current()) return 0;
    for (const { key, id, buildingId, batch } of ended) {
      if (!current()) break;
      const latest = currentFarmBatch(second, buildingId);
      if (!latest || JSON.stringify(batch) !== JSON.stringify(latest)) continue;
      if (ledger.archiveEndedFarmSpeedUp(key, id, { worldId, playerId, buildingId, farm:latest.farm, accelerators:latestStock }))
        archived++;
    }
  } catch { /* 不完整回读继续锁定。 */ }
  return archived;
}

// 加速后的原批次可能很快被采收。只在同次发送观察到原批次提前和精确扣除，才保留这条回执。
function farmSpeedPaymentMatches(payment, id, used) {
  return Number.isSafeInteger(used) && used > 0 &&
    (id === '加速器' && payment?.type === 2 && payment.useNum === used ||
      id === 'RUBY' && payment?.type === 1 && payment.useNum === 0);
}

function farmSpeedReceiptMatches({ evidence, materials, farmSpeedDebit:receipt }) {
  return evidence?.request === 'FarmSpeedUpRequest' && receipt &&
    Array.isArray(materials) && materials.length === 1 && materials[0] === receipt.id &&
    farmSpeedPaymentMatches(evidence.body?.param, receipt.id, receipt.used) &&
    Number.isSafeInteger(receipt.balanceAfter) && receipt.balanceAfter >= 0 &&
    Number.isSafeInteger(receipt.beforeBalance) && receipt.beforeBalance - receipt.balanceAfter === receipt.used &&
    confirmsFarmSpeedUp(evidence.before, { productId:receipt.productId ?? evidence.before?.productId,
      plantTime:receipt.plantTime ?? evidence.before?.plantTime, ripeTime:receipt.ripeTime }, evidence.body?.param);
}

function watchFarmSpeedDebit(client, step, evidence, costs, beforeBalance, current, saveReceipt) {
  if (step.request !== 'FarmSpeedUpRequest' || costs.size !== 1 || !client.on || !client.off) return null;
  const [[id, used]] = costs, payment = step.body?.param;
  if (!Number.isSafeInteger(beforeBalance) || beforeBalance < used || !farmSpeedPaymentMatches(payment, id, used)) return null;
  const epoch = client.connectionEpoch;
  const active = () => sent && client.connectionEpoch === epoch && current();
  let sent = false, farm, balanceAfter, receipt = null, saved = false;
  const stop = () => {
    sent = false;
    client.off('request-sent', onSent);
    client.off('message', onMessage);
    client.off('close', stop);
  };
  const complete = () => {
    if (!farm || balanceAfter === undefined) return;
    receipt = { id, used, beforeBalance, balanceAfter, ...farm };
    stop();
    try { saved = saveReceipt(receipt); } catch { /* 还能在本次结算中重试。 */ }
  };
  const observeBalance = balance => {
    if (!active() || balanceAfter !== undefined || !Number.isSafeInteger(balance) || balance === beforeBalance) return;
    if (balance !== beforeBalance - used) { stop(); return; }
    balanceAfter = balance;
    complete();
  };
  const onSent = ({ name, body }) => {
    if (!sent && name === step.request && body === step.body && client.connectionEpoch === epoch && current()) sent = true;
    else if (!['OnWaterRequest', 'AllItemRequest', 'AllResourceRequest'].includes(name)) stop();
  };
  const observeFarm = water => {
    if (!active() || farm || !confirmsSpend(client, evidence, water)) return;
    const { productId, plantTime, ripeTime } = water.building.find(row => row.buildingId === step.body.buildingId).farm;
    farm = { productId, plantTime, ripeTime };
    complete();
  };
  const onMessage = ({ name, body }) => {
    if (!active()) return;
    try {
      if (name === 'SCUpdateWaterBuilding' && !farm) {
        observeFarm(normalize(body));
      } else if (name === (id === 'RUBY' ? 'SCUpdateResource' : 'SCUpdateItem')) {
        const data = normalize(body);
        const matches = id === 'RUBY' ? data?.list?.filter(row => row.res === resourceIds.RUBY)
          : data?.items?.filter(row => (row.itemId ?? row.id) === id);
        if (matches?.length === 1) observeBalance(id === 'RUBY' ? matches[0].amount : matches[0].num);
      }
    } catch { /* 不完整的推送不能作为回执。 */ }
  };
  client.on('request-sent', onSent);
  client.on('message', onMessage);
  client.on('close', stop);
  return {
    stop,
    async readReceipt() {
      if (active() && !farm) observeFarm(await readSpendState(client, 'OnWater'));
      if (active() && farm && balanceAfter === undefined)
        observeBalance((await spendBalances(client, [id])).get(id));
      if (receipt && !saved) saveReceipt(receipt);
    },
  };
}

const petFeedChecks = new WeakMap();

function tracePetFeedCheck(client, id, evidence, state, observed, error) {
  if (evidence.request !== 'PetFeedRequest' || typeof client.emit !== 'function') return;
  const jobIdx = evidence.body?.jobIdx;
  const previous = Array.isArray(evidence.before?.jobs) ? evidence.before.jobs.find(job => job?.idx === jobIdx) : null;
  const room = Array.isArray(state?.building) ? state.building.find(row => row?.buildingId === previous?.room) : null;
  const breed = room?.petBreed;
  const job = Array.isArray(breed?.breedQ) ? breed.breedQ.find(row => row?.idx === jobIdx) : null;
  const detail = {
    room: previous?.room, jobIdx, beforeFinish: previous?.finishTime, afterFinish: job?.finishTime,
    reason: observed ? '已观察到原培育任务缩时或提前成熟'
      : error ? '读取培育状态失败'
        : !Array.isArray(breed?.breedQ) || !Array.isArray(breed?.maturePets) ? '培育队列或待领取海兽未完整同步'
          : !job ? '原队列已离开，缺少提前成熟的证据'
            : job.petId !== previous?.petId || job.startTime !== previous?.startTime ? '队列编号已用于其他培育任务'
              : '原队列完成时间尚未确认缩短',
  };
  let seen = petFeedChecks.get(client);
  if (!seen) { seen = new Map(); petFeedChecks.set(client, seen); }
  const signature = JSON.stringify(detail);
  if (seen.get(id) === signature) return;
  if (seen.size >= 128 && !seen.has(id)) seen.delete(seen.keys().next().value);
  seen.set(id, signature);
  try { client.emit('pet-feed-check', detail); } catch { /* 诊断失败不影响核对。 */ }
}

export async function reconcileTrackedSpends(client, player, ledger, {
  enabled = () => true, materialIds, targets = [], key: onlyKey, probes, request,
} = {}) {
  const pending = pendingBaseMaterialSpends(ledger, player).filter(([key, record]) => record.details.kind === 'baseSpend'
    && (!probes || probes.has(record.details.evidence.probe))
    && (!request || request === record.details.evidence?.request)
    && (onlyKey ? key === onlyKey : !materialIds || overlaps(record.details, materialIds, targets)));
  if (!pending.length) return;
  const worldId = exactAutomationId(player.worldId), playerId = exactAutomationId(player.playerId);
  const current = () => enabled() && client.connected !== false
    && worldId === exactAutomationId(player.worldId) && playerId === exactAutomationId(player.playerId);
  const states = new Map();
  const ready = [];
  for (const [key, { id, details }] of pending) {
    if (!current()) return;
    if (farmSpeedReceiptMatches(details)) {
      const { id:material, used } = details.farmSpeedDebit;
      ledger.resolveKey(key, true, { ...details, observed:true, observedItems:[{id:material,count:used}],
        ...(material === 'RUBY' ? {observedDiamondDebit:used} : {}) }, { expectedPendingId:id, releaseCompleted:!details.manualOperation });
      continue;
    }
    if (details.farmSpeedNeedsReceipt) continue;
    if (!details.observed) {
      const { evidence } = details;
      let alreadyQueued = false;
      try {
        if (!states.has(evidence.probe)) states.set(evidence.probe, readSpendState(client, evidence.probe));
        const state = await states.get(evidence.probe);
        const observed = confirmsSpend(client, evidence, state);
        tracePetFeedCheck(client, id, evidence, state, observed);
        if (!observed) continue;
        alreadyQueued = evidence.request === 'CancelFactoryProduceRequest' && factoryDeferralAlreadyQueued(evidence, state);
      } catch (error) { tracePetFeedCheck(client, id, evidence, null, false, error); continue; }
      if (!current()) return;
      const saved = ledger.keyRecord(key);
      if (saved?.id !== id || saved.confirmed) continue;
      ledger.updateKeyDetails(key, { ...saved.details, observed: true, ...(alreadyQueued ? { alreadyQueued:true } : {}) },
        { expectedActivePendingId:id });
    }
    ready.push([key, id, details]);
  }
  // 业务状态和库存分开回读。补货造成余额不变，也可以确认扣料。
  // 道具与资源分别回读，某一类暂未同步时不影响其他记录。
  const balances = new Map();
  for (const [key, id, details] of ready) {
    if (!current()) return;
    const ids = [...new Set([...details.materials, ...(details.evidence.verify?.batch?.attempts ?? [])])].sort();
    const group = JSON.stringify(ids);
    let after;
    try {
      if (!balances.has(group)) balances.set(group, spendBalances(client, ids));
      after = await balances.get(group);
    } catch { continue; }
    if (!current()) return;
    const saved = ledger.keyRecord(key);
    if (saved?.id !== id || saved.confirmed) continue;
    const detailsBefore = saved.details;
    const observedItems = (detailsBefore.quotedItems ?? []).filter(({id:material,count}) =>
      Number.isSafeInteger(detailsBefore.balanceBefore?.[material]) &&
      detailsBefore.balanceBefore[material] - after.get(material) === count &&
      !pending.some(([,other]) => other.id !== id && other.details.materials?.includes(material)));
    const observedDiamondDebit = observedItems.find(item => item.id === 'RUBY')?.count;
    ledger.resolveKey(key, true, { ...detailsBefore, observedItems, observedDiamondDebit },
      { expectedRecordId:id, releaseCompleted:!detailsBefore.manualFactoryBatch && !detailsBefore.manualOperation });
  }
}

function actionEnabled(settings, step, militarySpeedUp) {
  if (step.militarySpeedUp && !militarySpeedPaymentAllowed(settings, step, militarySpeedUp)) return false;
  if (!settings) return true;
  if (!worldPreferenceEnabled(settings, step.kind, step.militarySpeedUp ? militarySpeedUp : undefined)) return false;
  if (!step.setting) return true;
  const [group, key] = step.setting.split('.');
  return !!settings[group]?.[key] && (step.scope !== 'base' || settings.loop.world)
    && (!['pet', 'heroes'].includes(group) || settings[group]?.enabled);
}

// 同一计划中的成本按发送顺序扣减。读取失败、额度文件损坏或金额不明均不发送消费动作。
export function createActionGuard(client, getSettings, ledger, { enabled = () => true, player, militarySpeedUp } = {}) {
  const remaining = new Map();
  const worldId = exactAutomationId(player?.worldId), playerId = exactAutomationId(player?.playerId);
  const sameActor = () => worldId === exactAutomationId(player?.worldId) && playerId === exactAutomationId(player?.playerId);
  const current = step => enabled() && client.connected !== false && sameActor() && actionEnabled(getSettings?.(), step, militarySpeedUp)
    && !(step.demandSources?.includes('guildShip') && guildShipActivityBlocker(client));
  return {
    async before(step, { waterSnapshot, factoryBalances, itemSnapshot } = {}) {
      if (step.request === 'RecruitStartRequest' && step.body?.way === 2 && hasPendingHeroTicketRecruit(ledger, player))
        throw new AutomationSkip('前次英雄耗券招募结果待核对');
      let settings = getSettings?.();
      const targets = spendTargets(step);
      const tracked = targets.length > 0 && ledger && worldId && playerId;
      const feeding = step.request === 'PetFeedRequest';
      if (feeding && !tracked) throw new AutomationSkip('海兽投喂的角色或用量记录未确认');
      if (!settings && !tracked) return null;
      if (!current(step)) throw new AutomationSkip('操作已暂停、角色已变化或对应设置已关闭');
      const costs = actionCosts(step);
      const ids = new Set(costs.keys());
      const defer = step.request === 'CancelFactoryProduceRequest';
      const manualConstruction = step.kind === 'manualBuildingConstruction';
      const needsEvidence = tracked && (costs.size > 0 || step.request === 'StartFactoryProduceRequest' || defer || feeding || manualConstruction);
      if (manualConstruction && !needsEvidence) throw new AutomationSkip('未能记录本次施工凭据');
      if (defer && !needsEvidence) throw new AutomationSkip('缺少可确认退队结果的角色记录');
      if (step.deferredFactoryKey) {
        const pending = ledger?.keyRecord(step.deferredFactoryKey);
        const details = pending?.details;
        if (!pending?.confirmed || details?.kind !== 'factoryDeferred' || details.worldId !== worldId || details.playerId !== playerId
          || details.buildingId !== step.body.buildingId || details.productId !== step.body.productId) throw new AutomationSkip('待排产任务已变化');
      }
      const conflicts = () => pendingBaseMaterialSpends(ledger, player)
        .filter(([, record]) => overlaps(record.details, ids, targets));
      const initialConflicts = conflicts();
      if (initialConflicts.length) await reviewEndedOrderHolds(client, player, ledger, {
        pending:initialConflicts, materialIds:ids, persist:true, enabled:()=>current(step),
      });
      if (initialConflicts.some(([, record]) => record.details.kind === 'baseSpend')) {
        await reconcileTrackedSpends(client, player, ledger, { enabled: () => current(step), materialIds: ids, targets });
      }
      const assertNoConflict = () => {
        const blocked = conflicts();
        if (blocked.length) throw new AutomationSkip(farmSpeedUpBlockReason(step, blocked) || factorySpeedUpBlockReason(step, blocked) ||
          '上次操作的目标或用料待确认，暂缓相关消费');
      };
      assertNoConflict();
      let evidence;
      if (needsEvidence) {
        try { evidence = await captureSpendEvidence(client, step, costs, { waterSnapshot }); }
        catch { /* 读取失败，稍后重试。 */ }
        if (!evidence) throw new AutomationSkip(feeding ? '未能核对投喂前的培育队列、待领取海兽或用料'
          : '无法核对本次操作的最新目标，等待状态更新');
      }
      const archivedSpeedReason = () => {
        if (!evidence) return '';
        if (step.request === 'FarmSpeedUpRequest') return archivedFarmSpeedUpBlockReason(step, ledger.keyRecords({ kinds:['farmSpeedRebased'] }), player, evidence.before);
        if (step.request !== 'SpeedUpFactoryProduceRequest') return '';
        const batch = evidence.before.find(job => job.idx === (step.body.index ?? 0));
        return archivedFactorySpeedUpBlockReason(step, ledger.keyRecords({ kinds:['factoryRebased'] }), player, batch);
      };
      const oldBatch = archivedSpeedReason();
      if (oldBatch) throw new AutomationSkip(oldBatch);
      const nextBalances = new Map();
      const balanceBefore = {};
      let farmBalance;
      if (costs.size) {
        const balances = factoryBalances
          ? new Map([...ids].map(id => [id, factoryBalances.get(id) ?? 0]))
          : await spendBalances(client, [...ids], itemSnapshot);
        settings = getSettings?.();
        for (const [id, cost] of costs) {
          const actual = balances.get(id);
          const balance = Math.min(actual, remaining.get(id) ?? actual);
          const pending = step.militarySpeedUp && id === 'RUBY' ? ledger?.pendingCounters?.()?.diamonds ?? 0 : 0;
          const reserve = Math.max(resourceReserve(settings, id), step.materialReserves?.[id] ?? 0);
          if (!Number.isSafeInteger(balance) || balance < 0 || !Number.isSafeInteger(pending) || pending < 0 ||
            !Number.isSafeInteger(reserve) || balance - pending - cost < reserve) throw new AutomationSkip(`${({ GOLD: '金币', RUBY: '钻石', EXP: '经验', ARENA_POINT: '竞技场挑战券' })[id] ?? id}不足或会低于保留数量`);
          if (id === 'RUBY' && settings && !settings.resources.allowDiamonds) throw new AutomationSkip('钻石消耗总开关已关闭');
          if (needsEvidence && !factoryBalances) Object.defineProperty(balanceBefore,id,{value:actual,enumerable:true});
          if (step.request === 'FarmSpeedUpRequest' && costs.size === 1) farmBalance = actual;
          balances.set(id, balance);
        }
        if (!needsEvidence) for (const [id, cost] of costs) nextBalances.set(id, balances.get(id) - cost);
      }
      if (!current(step)) throw new AutomationSkip('操作已暂停、角色已变化或对应设置已关闭');
      assertNoConflict();
      const counters = actionCounters(step);
      let ticket = null;
      if (needsEvidence || (settings && Object.values(counters).some(Boolean))) {
        if (!ledger) throw new AutomationSkip('无法记录当日用量，已跳过本次消费');
        const uniqueKey = needsEvidence ? 'base-spend:' + randomUUID() : null;
        const details = evidence ? { kind: 'baseSpend', worldId, playerId, materials: [...ids], targets, evidence,
          quotedItems:[...costs].map(([id,count])=>({id,count})), balanceBefore,
          ...(step.keepSpendRecord ? { manualFactoryBatch:true } : {}),
          ...(step.manualOperation ? { manualOperation:step.manualOperation } : {}),
          ...(step.factoryBatchId ? { factoryBatchId:step.factoryBatchId } : {}),
          ...(step.request === 'FarmSpeedUpRequest' ? { farmSpeedNeedsReceipt:true } : {}),
          ...(step.deferredFactoryKey ? { deferredFactoryKey: step.deferredFactoryKey } : {}) } : null;
        const minimums = step.request === 'FinishWorkerOrderRequest' && evidence
          ? { ...step.counterMinimums, residentOrders: evidence.before.count } : step.counterMinimums;
        const limits = settings ? usageLimits(settings) : {};
        if (step.request === 'FillCargoShipRequest' && settings?.cargo.lastLoadCompleteOnly && limits.cargoLoads > 0) {
          const complete = evidence ? evidence.before.slots.filter(slot => !slot.filled).length === step.body.cargoIndex.length : step.completeCargoLoad;
          // 即使另一批刚刚预占额度，非齐套装货也不能在写事务中用掉最后一次。
          if (!complete) limits.cargoLoads--;
        }
        try { ticket = ledger.reserve(counters, limits, minimums, { uniqueKey, details }); }
        catch (error) { throw new AutomationSkip(error.message); }
        if (uniqueKey) Object.assign(ticket, { spendKey: uniqueKey, beforeSend: () => current(step) && getSettings?.() === settings && !archivedSpeedReason()
          && (!feeding || evidence.verify.finishTime > (Date.now() + (client.serverClockOffsetMs || 0)) / 1000)
          && (!defer || evidence.verify.activeUntil > (Date.now() + (client.serverClockOffsetMs || 0)) / 1000 + 1) });
        if (uniqueKey && farmBalance !== undefined)
          ticket.farmSpeedDebit = watchFarmSpeedDebit(client, step, evidence, costs, farmBalance,
            () => enabled() && sameActor() && client.connected !== false,
            receipt => ledger.updateKeyDetails(uniqueKey, { ...details, farmSpeedDebit:receipt }, { expectedActivePendingId:ticket.id }));
      }
      for (const [id, balance] of nextBalances) remaining.set(id, balance);
      return ticket;
    },
    async after(step, ticket, outcome, error) {
      if (ticket?.spendKey) {
        if (error?.notSent || (error?.prompt && error.request === step.request)) {
          ticket.farmSpeedDebit?.stop();
          ledger.cancel(ticket);
          return outcome;
        }
        if (ticket.farmSpeedDebit) {
          try { await ticket.farmSpeedDebit.readReceipt(); }
          catch { /* 回执或库存未确认时继续锁定。 */ }
          finally { ticket.farmSpeedDebit.stop(); }
        }
        try { await reconcileTrackedSpends(client, player, ledger, { key: ticket.spendKey, enabled: () => enabled() && sameActor() }); }
        catch { /* 保留未结算的记录。 */ }
        const record = ledger.keyRecord(ticket.spendKey);
        if ((!record && !step.manualOperation) || (record?.confirmed && (!step.manualOperation || record.id === ticket.id))) {
          if (record?.confirmed && !step.keepSpendRecord) {
            try { ledger.releaseCompletedKey(ticket.spendKey); } catch { /* 已确认状态可以保留。 */ }
          }
          delete outcome.sent;
          return Object.assign(outcome, { ok: true, status: 'confirmed',
            reason: step.request === 'CancelFactoryProduceRequest'
              ? (record?.details?.kind === 'factoryDeferred' ? '已回读确认退队，任务已转入待排产'
                : step.verify?.refill ? '已回读确认退队，原生生产已补回该任务' : '已回读确认队列调整，秒级任务已提前')
              : '已回读确认目标及扣料库存', error: undefined });
        }
        const reason = step.request === 'PetFeedRequest' ? '海兽培育投喂结果待确认，暂缓使用相关材料' : '扣料结果待确认，暂缓相关材料和目标';
        return Object.assign(outcome, { ok: false, status: 'unknown', reason, error: reason });
      }
      if (ticket && outcome?.ok && !('sent' in outcome)) ledger.confirm(ticket);
      return outcome;
    },
    async cancel(step, ticket) {
      ticket?.farmSpeedDebit?.stop();
      if (ticket) ledger.cancel(ticket);
      if (!ticket?.spendKey) for (const [id, amount] of actionCosts(step)) if (remaining.has(id)) remaining.set(id, remaining.get(id) + amount);
    },
  };
}

// 凭据先持久化。无明确回包时先反馈，后续仅凭这笔记录回读。
export async function finishManualSpend(guard, step, ticket, error, flow, display) {
  const pending = {ok:false,status:'unknown',reason:'操作结果待核验'};
  if (error?.notSent || (error?.prompt && error.request === step.request)) {
    await guard.after(step,ticket,pending,error);
    throw error;
  }
  const verify = async () => display(await guard.after(step,ticket,{...pending},error));
  if (flow) {
    const result = display(pending);
    flow.pending(result,verify);
    // 农田加速需在同一发送窗口回读原批次和实扣，避免其他请求造成误归属。
    if (step.request !== 'FarmSpeedUpRequest') return result;
  }
  return verify();
}

export function budgetPreview(actions, stock, settings, usage = {}) {
  if (!settings) return { actions, notes: [], notesBySetting: {} };
  const balances = new Map(stock);
  const used = { ...usage.counters };
  const limits = usageLimits(settings);
  const kept = [], notes = [], notesBySetting = {};
  for (const step of actions) {
    const costs = actionCosts(step);
    const counters = actionCounters(step);
    let reason;
    for (const [id, cost] of costs) {
      if (id === 'RUBY' && !settings.resources.allowDiamonds) reason = '钻石消耗总开关已关闭';
      else if ((balances.get(id) ?? 0) - cost < resourceReserve(settings, id)) reason = `${id}不足或会低于保留数量`;
    }
    for (const [key, amount] of Object.entries(counters)) if (limits[key] != null && Math.max(used[key] ?? 0, step.counterMinimums?.[key] ?? 0) + amount > limits[key]) reason = '会超过今日使用上限';
    if (reason) {
      const note = `${step.label}：${reason}`;
      notes.push(note);
      if (step.setting) (notesBySetting[step.setting] ??= []).push(note);
      continue;
    }
    for (const [id, cost] of costs) balances.set(id, (balances.get(id) ?? 0) - cost);
    for (const [key, amount] of Object.entries(counters)) used[key] = Math.max(used[key] ?? 0, step.counterMinimums?.[key] ?? 0) + amount;
    kept.push(step);
  }
  return { actions: kept, notes, notesBySetting };
}
