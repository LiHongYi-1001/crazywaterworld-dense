import { makeCollectionRule } from './building-collection.mjs';

const rows = (config, name) => config?.tables?.[name]?.data ?? [];
const quantity = value => Number.isSafeInteger(value) && value >= 0;

function amounts(entries) {
  if (!Array.isArray(entries)) return null;
  const result = [];
  for (const entry of entries) {
    const id = Array.isArray(entry) ? entry[0] : entry?.id ?? entry?.itemId;
    const num = Array.isArray(entry) ? entry[1] : entry?.num ?? entry?.quantity;
    if (typeof id !== 'string' || !id || !quantity(num)) return null;
    if (num > 0) result.push({ id, num });
  }
  return result;
}

// 根据已确认的工厂状态检查整单；失败不提交虚拟库存分配。
export function createProductionEligibility(config, { buildings, settings, stock, incoming = new Map() }) {
  const factories = new Map(rows(config, 'BuildingProduceCfg').map(recipe => [recipe.itemId, recipe]));
  const crops = new Map(rows(config, 'FarmlandPlantCfg').map(recipe => [recipe.id, recipe]));
  const types = [...new Set([...factories.values()].map(recipe => recipe.buildType).filter(Boolean))]
    .sort((left, right) => right.length - left.length);
  const buildingTypes = new Map(rows(config, 'BuildingUnlockCfg').map(building => [building.buildingId, building.buildingType]));
  const facilities = (Array.isArray(buildings) ? buildings : []).map(building => {
    const id = building?.buildingId ?? building?.id;
    const type = building?.type ?? buildingTypes.get(id) ?? (typeof id === 'string' ? types.find(value => id.endsWith(value)) : null);
    return { ...building, id, type };
  });
  const disabled = new Set(settings?.factory?.disabledTypes ?? []);
  const canCollect = makeCollectionRule(config, settings?.factory?.blockedCollectionTypes);
  let available = new Map();
  let onHand = new Map(stock instanceof Map ? stock : []);
  let stateKnown = Array.isArray(buildings) && stock instanceof Map && incoming instanceof Map;
  for (const balances of [stock, incoming]) {
    if (!(balances instanceof Map)) continue;
    for (const [id, num] of balances) {
      if (typeof id !== 'string' || !id || !quantity(num)) {
        stateKnown = false;
        continue;
      }
      const total = (available.get(id) ?? 0) + num;
      if (!quantity(total)) { stateKnown = false; continue; }
      available.set(id, total);
    }
  }

  const factoryBlocker = recipe => {
    if (!recipe.buildType || !quantity(recipe.unlockLevel)) return null;
    if (settings?.factory?.enabled === false) return '工厂生产已禁用';
    const matching = facilities.filter(building => building.type === recipe.buildType);
    const enabled = matching.filter(building => building.enabled !== false
      && !disabled.has(building.type) && !disabled.has(building.buildingId ?? building.id));
    if (enabled.length && enabled.every(building => !canCollect(building))) return '所需工厂的成品已禁止自动领取';
    if (enabled.some(building => quantity(building.level) && building.level > 0 && building.level >= recipe.unlockLevel)) return '';
    if (disabled.has(recipe.buildType) || matching.length && !enabled.length) return '所需工厂已禁用';
    // 未知建筑状态继续交给原有的不完整数据检查，不释放订单预留。
    if (enabled.some(building => !quantity(building.level)) || facilities.some(building => !building.type && !building.id)) return null;
    if (!matching.some(building => building.level > 0)) return '所需工厂尚未建成';
    return '所需工厂等级未达到或已禁用';
  };

  return (requirements, { reserve = false, onFactoryInputs } = {}) => {
    const requested = amounts(requirements);
    if (!stateKnown || !requested) return [];
    const remaining = new Map(available);
    const physical = new Map(onHand);
    const inputs = new Map();
    const recipes = new Set();
    const blockers = new Map();
    let complete = true;
    const consume = (id, num, visiting, factoryCost = false) => {
      const held = remaining.get(id) ?? 0;
      const used = Math.min(held, num);
      remaining.set(id, held - used);
      const stockLeft = physical.get(id) ?? 0;
      const stockUsed = visiting.size ? Math.max(0, used - (held - stockLeft)) : Math.min(used, stockLeft);
      physical.set(id, stockLeft - stockUsed);
      if (factoryCost && stockUsed) inputs.set(id, (inputs.get(id) ?? 0) + stockUsed);
      const missing = num - used;
      if (!missing) return;
      if (visiting.has(id)) { complete = false; return; }
      const factory = factories.get(id);
      const crop = crops.get(id);
      if (!factory && !crop) return;
      if (factory) {
        const reason = factoryBlocker(factory);
        if (reason === null) { complete = false; return; }
        if (reason) { blockers.set(id, { itemId: id, reason }); return; }
        if (onFactoryInputs) recipes.add(factory);
      }
      if (crop && !canCollect({ type: '农田' })) {
        blockers.set(id, { itemId: id, reason: '农田已禁止自动领取' });
        return;
      }
      const output = factory ? 1 : crop.produceNum;
      const costs = amounts(factory ? factory.costItem ?? [] : [crop.material]);
      if (!quantity(output) || output === 0 || !costs) { complete = false; return; }
      const batches = Math.ceil(missing / output);
      const produced = batches * output;
      if (!quantity(produced) || costs.some(cost => !quantity(cost.num * batches))) { complete = false; return; }
      const next = new Set(visiting).add(id);
      for (const cost of costs) consume(cost.id, cost.num * batches, next, !!factory);
      remaining.set(id, (remaining.get(id) ?? 0) + produced - missing);
    };
    for (const item of requested) consume(item.id, item.num, new Set());
    if (!complete) return [];
    if (!blockers.size && reserve) {
      available = remaining;
      onHand = physical;
      if (inputs.size) onFactoryInputs?.(inputs,recipes);
    }
    return [...blockers.values()];
  };
}

// 库存、在产、待收和在田产物均可覆盖缺口；读取不完整时不推定整单不可生产。
export function surveyProductionEligibility(survey, config, settings) {
  if (survey.stockKnown === false || survey.productionInputsKnown === false || survey.orderCheckError
    || !survey.buildings?.length || !(survey.stock instanceof Map)) return () => [];
  const incoming = new Map(), crops = new Map(rows(config, 'FarmlandPlantCfg').map(row => [row.id,row]));
  const canCollect = makeCollectionRule(config, settings?.factory?.blockedCollectionTypes);
  const add = (id, num) => {
    if (typeof id !== 'string' || !id || !quantity(num)) return false;
    incoming.set(id,(incoming.get(id) ?? 0)+num); return true;
  };
  for (const building of survey.buildings) {
    if (!canCollect(building)) continue;
    if (building.factory) {
      const {factoryQ,finishedProducts} = building.factory;
      if (!Array.isArray(factoryQ) || !Array.isArray(finishedProducts)) return () => [];
      for (const item of finishedProducts) if (!add(item.id,item.num)) return () => [];
      for (const job of factoryQ) if (!add(job.productId,1)) return () => [];
    }
    const crop=crops.get(building.farm?.productId);
    if (crop && !add(crop.id,crop.produceNum)) return () => [];
  }
  const stock=new Map(survey.stock);
  const reserve = {建筑蓝图:settings?.building?.keepBlueprints ?? 0,加速器:settings?.resources?.keepAccelerators ?? 0};
  for (const [id,held] of Object.entries(reserve)) if(stock.has(id))stock.set(id,Math.max(0,stock.get(id)-held));
  return createProductionEligibility(config,{buildings:survey.buildings,settings,stock,incoming});
}

export function productionSkipReason(blockers, name = id => id) {
  return '暂不排产：' + blockers.map(row=>name(row.itemId)+' · '+row.reason).join('；');
}
