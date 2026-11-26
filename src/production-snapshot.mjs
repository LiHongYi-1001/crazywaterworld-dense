import { setTimeout as wait } from 'node:timers/promises';
import { createHash } from 'node:crypto';

const productionUpdates = new Set([
  'SCUpdateWaterBuilding', 'SCUpdateItem', 'SCUpdateResource', 'SCWorkerOrder', 'SCGuildOrder',
  'SCAllActivity', 'SCGameEffectUpdate', 'SCUpdateHero', 'SCVipUpdate', 'SCPlayerExpUpdate',
  'SCPlayerLevelGrade', 'SCJoinGuild', 'SCLeaveGuild', 'SCGuildChanged', 'SCRadarEventState', 'SCRadarUpdate',
]);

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
      if (productionUpdates.has(name) || /^SC(?:HeroRaid|GuildShip)/.test(name ?? '')) updates.push(message);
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
