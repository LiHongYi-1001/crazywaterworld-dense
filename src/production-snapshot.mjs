import { setTimeout as wait } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { exactAutomationId, pendingBaseMaterialSpends } from './automation-policy.mjs';

const productionUpdates = new Set([
  'SCUpdateWaterBuilding', 'SCUpdateItem', 'SCUpdateResource', 'SCWorkerOrder', 'SCGuildOrder',
  'SCAllActivity', 'SCGameEffectUpdate', 'SCUpdateHero', 'SCVipUpdate', 'SCPlayerExpUpdate',
  'SCPlayerLevelGrade', 'SCJoinGuild', 'SCLeaveGuild', 'SCGuildChanged', 'SCRadarEventState', 'SCRadarUpdate',
]);

export const productionSnapshotUpdate = name => productionUpdates.has(name) || /^SC(?:HeroRaid|GuildShip)/.test(name ?? '');

export function configuredMaterialRecipes(config, name) {
  const recipes = new Map(), ambiguous = new Set();
  for (const row of config?.tables?.BuildingProduceCfg?.data ?? []) {
    const { itemId, costItem } = row;
    if (typeof itemId !== 'string' || !Array.isArray(costItem) || !costItem.length
        || costItem.some(item => !Array.isArray(item) || typeof item[0] !== 'string' || !Number.isSafeInteger(item[1]) || item[1] < 1)) continue;
    const ingredients = costItem.map(([itemId, quantity]) => ({ itemId, quantity, name:name(itemId) }));
    if (recipes.has(itemId) && JSON.stringify(recipes.get(itemId).ingredients) !== JSON.stringify(ingredients)) ambiguous.add(itemId);
    else recipes.set(itemId, { itemId, ingredients });
  }
  return [...recipes.values()].filter(row => !ambiguous.has(row.itemId));
}

export function productionPreviewFingerprint(survey, dependencies) {
  const { now, serverNow, have, ...inputs } = survey;
  const encode = (_,value) => value instanceof Map || value instanceof Set ? [...value]
    : typeof value === 'bigint' ? String(value) : value;
  return createHash('sha256').update(JSON.stringify([inputs,dependencies],encode)).digest('hex');
}

export function readProductionLedger(ledger, player) {
  const worldId = exactAutomationId(player?.worldId), playerId = exactAutomationId(player?.playerId);
  const inRole = row => row.worldId === worldId && row.playerId === playerId;
  return ledger.withReadView(view => {
    const saved = view.snapshot(), pending = pendingBaseMaterialSpends(view, player);
    const recoveryCandidates = pending.some(([, row]) => row.details.evidence?.request === 'PetFeedRequest')
      ? view.petFeedHandoffCandidates(worldId, playerId) : [];
    return { pending, recoveryCandidates, usage:{
      day:saved.day,
      counters:{ residentOrders:saved.counters.residentOrders, diamonds:saved.counters.diamonds },
      factoryDeferrals:(saved.factoryDeferrals ?? []).filter(inRole),
      factoryBatches:(saved.factoryBatches ?? []).filter(inRole),
      factoryRefills:(saved.factoryRefills ?? []).filter(inRole),
    } };
  });
}

// 手动缺料与联合排产来自同一次读取；已有队列只说明材料来源，不把批次独占给某一单。
export function residentProductionDetail(survey, order, decision, plan, settings, name) {
  const joint = plan.jointProduction;
  const projected = joint.orders?.find(row => row.source === 'resident' && row.orderKey === order.orderKey);
  const auto = plan.orderDecisions.find(row => row.index === order.index);
  const completedAt = projected?.completedAt;
  const materials = (decision.materials ?? []).map(row => ({ ...row, name:name(row.id) }));
  const missing = new Set(materials.filter(row => row.shortage > 0).map(row => row.id));
  const sources = new Map();
  function supply(id, buildingId, status, quantity) {
    if (!missing.has(id) || !(quantity > 0)) return;
    const key = JSON.stringify([id,buildingId,status]);
    const row = sources.get(key) ?? { id, name:name(id), buildingId, status, quantity:0 };
    row.quantity += quantity;
    sources.set(key,row);
  }
  for (const building of survey.factories) {
    for (const job of building.factory.factoryQ ?? [])
      supply(job.productId,building.buildingId,job.finishTime > survey.serverNow ? '在产' : job.finishTime > 0 ? '待核对收产' : '排队中',1);
    for (const product of building.factory.finishedProducts ?? []) supply(product.id,building.buildingId,'待领取',product.num);
  }
  for (const job of joint.timeline ?? []) {
    if (job.kind === 'restock' || (completedAt != null && job.end > completedAt)) continue;
    supply(job.itemId,job.machineId.replace(/:\d+$/,''),'拟排产',job.quantity);
  }
  let readyAt = null, reason;
  if (decision.status === 'ready' || decision.status === 'unknown') reason = decision.reason;
  else if (!projected && ['reroll','filtered','productionSkipped'].includes(auto?.status)) reason = auto.reason;
  else if (!settings.factory.demandPriority.includes('resident')) reason = '居民需求未列入排产优先级';
  else if (joint.unavailable) reason = joint.unavailable;
  else if (completedAt === 0) reason = '排程预计可用现货或待领成品齐套，收产后再核对预留';
  else if (Number.isFinite(completedAt) && completedAt > 0) {
    if (joint.canShowTiming) readyAt = joint.snapshotTime + Math.ceil(completedAt);
    else reason = '队列耗时或生产加成待核对';
  } else {
    const blocks = projected?.blocks?.map(row => [row.itemId && name(row.itemId), row.reason,
      row.missingQuantity ? '缺 ' + row.missingQuantity : ''].filter(Boolean).join(' · '));
    reason = [...new Set(blocks?.length ? blocks : joint.reasons ?? [])].join('；') || auto?.reason || '当前排产没有本单的齐套时间';
  }
  return { orderKey:order.orderKey, index:order.index, snapshotTime:joint.snapshotTime, status:decision.status,
    decisionReason:decision.reason, materials, readyAt, reason, sources:[...sources.values()] };
}

// 两个页签可以继续查看刚才的同一快照。跨越生产、活动或生产位到期边界时重新计算。
export function productionPreviewValidUntil(survey) {
  const now = survey.serverNow;
  let until = now + 10;
  const consider = time => { if (Number.isSafeInteger(time) && time > now && time < until) until = time; };
  consider(survey.autoProduceEndTime);
  for (const building of survey.buildings) {
    consider(building.buildFinishTime);
    consider(building.farm?.ripeTime);
    for (const job of building.factory?.factoryQ ?? []) consider(job.finishTime-1);
  }
  for (const order of survey.orders) consider(order.refreshTime);
  for (const card of survey.productionTiming?.monthCards?.cardItem ?? []) consider(card.endTime);
  for (const event of survey.festivals ?? []) for (const window of (event.festivalData ?? event).limitTimeItem ?? []) {
    consider(window.openTime);
    consider(window.closeTime+1);
  }
  return until;
}

export async function readStableProductionSnapshot(client, verifyContext, read, delay = wait, affects = () => true) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    verifyContext();
    const updates = [];
    const observe = (message = {}) => {
      const { name } = message;
      if (productionSnapshotUpdate(name)) updates.push(message);
    };
    client.on?.('message', observe);
    let snapshot;
    try { snapshot = await read(); }
    finally { client.off?.('message', observe); }
    verifyContext();
    if (!updates.some(message => affects(message, snapshot))) return snapshot;
    if (attempt < 3) await delay(200 * attempt);
  }
  throw Error('生产相关数据仍在更新，请稍后重新计算');
}
