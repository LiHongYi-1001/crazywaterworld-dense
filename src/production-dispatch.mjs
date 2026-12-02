import { scheduleRankedProduction } from './production-restock.mjs';
import { exactAutomationId, resourceReserve } from './automation-policy.mjs';
import { activityProductionEnabled } from './activity-automation.mjs';
import { surveyProductionEligibility } from './production-eligibility.mjs';
import { makeCollectionRule } from './building-collection.mjs';

export const knownProductionTime = timing => timing?.seconds > 0 && ['observed', 'effects-estimate'].includes(timing.source);
// 秒级补货按十秒以内计算，时长必须来自当前加成或同厂实测。
export const fastProduction = timing => knownProductionTime(timing) && timing.seconds <= 10;

export function factoryQueueDeferral(queue, duration) {
  for (let index = 1; index < queue.length - 1; index++) {
    const job = queue[index], time = duration(job.productId);
    if (job.finishTime || !knownProductionTime(time) || fastProduction(time)) continue;
    const fastProducts = [...new Set(queue.slice(index + 1).filter(next => !next.finishTime
      && fastProduction(duration(next.productId))).map(next => next.productId))];
    if (fastProducts.length) return { job, fastProducts };
  }
  return null;
}

export function activeFactoryRefills(survey, config, settings, usage) {
  const rules = settings.factory.refillRules ?? [];
  const worldId = exactAutomationId(survey.player?.worldId), playerId = exactAutomationId(survey.player?.playerId);
  const old = usage.factoryRefills?.find(row => row.worldId === worldId && row.playerId === playerId);
  const active = [], byBuilding = new Map(), buildings = new Map(survey.factories.map(row => [row.buildingId,row]));
  const recipes = config?.tables?.BuildingProduceCfg?.data ?? [];
  if (!Number.isSafeInteger(survey.stockCap) || survey.stockCap <= 0) return { byBuilding, state:null };
  for (const rule of rules) {
    const building = buildings.get(rule.buildingId);
    if (!building || !(building.level > 0) || settings.factory.disabledTypes.includes(building.type) ||
      settings.factory.disabledTypes.includes(building.buildingId)) continue;
    const recipe = recipes.find(row => row.itemId === rule.productId && row.buildType === building.type && row.unlockLevel <= building.level);
    const goal = Math.min(survey.stockCap, rule.target ?? survey.stockCap), stock = survey.have(rule.productId);
    const key = JSON.stringify([rule.buildingId,rule.productId,rule.trigger,rule.target]);
    if (!recipe || !Number.isSafeInteger(stock) || stock < 0 || stock >= goal ||
      (stock > rule.trigger && !old?.active.includes(key))) continue;
    active.push(key);
    const list = byBuilding.get(rule.buildingId) ?? [];
    list.push({ ...rule, goal, recipe });
    byBuilding.set(rule.buildingId, list);
  }
  return { byBuilding, state:worldId && playerId && (rules.length || old)
    ? { kind:'factoryRefill', worldId, playerId, active, policy:JSON.stringify(rules) } : null };
}

// 保留正在计时的生产位，只移动能让目标提前开工的一件等待项。
export function factoryPriorityDeferral(queue, targetId, rank, duration, lanes, now) {
  if (!queue?.length || !(queue[0].finishTime > now + 1) || !Number.isSafeInteger(lanes) || lanes < 1) return null;
  const running = queue.filter(job => job.finishTime > 0);
  if (running.length > lanes || running.some(job => job.finishTime <= now + 1)) return null;
  const waiting = queue.filter(job => !job.finishTime);
  if (!waiting.length) return null;
  const target = waiting.find(job => job.productId === targetId) ?? { productId:targetId };
  const jobs = waiting.includes(target) ? waiting : [...waiting,target];
  const ends = running.map(job => job.finishTime);
  while (ends.length < lanes) ends.push(now);
  const starts = removed => {
    const clocks = ends.slice();
    for (const job of jobs) {
      if (job === removed) continue;
      const lane = clocks.indexOf(Math.min(...clocks));
      if (job === target) return clocks[lane];
      const timing = duration(job.productId);
      if (!knownProductionTime(timing)) return null;
      clocks[lane] += timing.seconds;
    }
    return null;
  };
  const normal = starts(null);
  if (normal == null) return null;
  const targetFast = fastProduction(duration(targetId)), targetRank = rank(targetId);
  let best = normal, selected;
  for (const job of waiting.toReversed()) {
    if (job === target) continue;
    const jobFast = fastProduction(duration(job.productId));
    const lowerPriority = jobFast === targetFast ? rank(job.productId) > targetRank : targetFast;
    if (!lowerPriority) continue;
    const next = starts(job);
    if (next != null && next < best) { best = next; selected = job; }
  }
  return selected ? { job:selected, fastProducts:[targetId], priorityShift:true } : null;
}

export function productionAdvice(survey, recipes, records, settings, timing, config, { preview = false, fastPlans = [], pendingPetMaterials } = {}) {
  if (!settings || survey.productionInputsKnown === false || survey.orderCheckError) return null;
  const priority = settings.factory.demandPriority;
  const refillRank = settings.factory.produce && settings.factory.demandFirst ? priority.indexOf('factory') : -1;
  const refillTarget = Math.min(settings.factory.keepStock,survey.stockCap);
  const eligibility=surveyProductionEligibility(survey,config??{tables:{BuildingProduceCfg:{data:recipes},FarmlandPlantCfg:{data:survey.productionCrops??[]}}},settings);
  const eligible = records.filter(row => row.source !== 'factory' && priority.includes(row.source) && activityProductionEnabled(settings,row.source))
    .filter(row => row.source !== 'building' || !survey.reservedConstruction?.has(row.buildingId))
    .filter(row => row.requirements?.some(item => item.num > 0))
    .sort((a,b)=>priority.indexOf(a.source)-priority.indexOf(b.source))
    .filter(row=>!eligibility(row.requirements,{reserve:true}).length);
  const orders = eligible.map((row, index) => ({id:row.source + ':' + index, priority:priority.indexOf(row.source),
      requirements:row.requirements.map(item => ({itemId:item.id, quantity:item.num})),
      consumeOnCompletion:row.source !== 'building' || !!row.construction, ...(row.construction ? {construction:row.construction} : {})}));
  if (!orders.length && !(refillRank >= 0 && refillTarget > 0)) return preview ? { unavailable: '当前没有可排产的需求' } : null;
  const now = survey.serverNow ?? survey.now, machines = [], incoming = [], modelRecipes = [], notes = [];
  const canCollect = makeCollectionRule(config, settings.factory.blockedCollectionTypes);
  const timingSources = new Map();
  const fastInputs = new Map();
  let hasUnverifiedQueueTime = false;
  const buildings = survey.factories.filter(b => b.level > 0 && canCollect(b)
    && !settings.factory.disabledTypes.some(id => id === b.type || id === b.buildingId));
  for (const building of buildings) {
    const { factoryQ, finishedProducts, autoProductId } = building.factory;
    if (!Array.isArray(factoryQ) || !Array.isArray(finishedProducts)) return preview ? { unavailable: '工厂队列或待领成品未完整同步' } : null;
    const lanes = timing.lanes(building);
    const ends = Array(lanes.count).fill(0);
    for (const job of factoryQ) {
      const recipe = recipes.find(row => row.itemId === job.productId);
      const lane = ends.indexOf(Math.min(...ends));
      if (job.finishTime > 0) ends[lane] = Math.max(ends[lane], job.finishTime - now, 0);
      else {
        const duration = timing.factory(recipe, {building});
        if (!duration.seconds) return preview ? { unavailable: `${building.buildingId} 的队列耗时未同步` } : null;
        ends[lane] += duration.seconds;
        if (duration.source === 'config-estimate') hasUnverifiedQueueTime = true;
      }
      incoming.push({itemId:job.productId, quantity:1, readyAt:ends[lane]});
    }
    for (const step of fastPlans.filter(step => step.body.buildingId === building.buildingId)) {
      const lane = ends.indexOf(Math.min(...ends));
      ends[lane] += step.productionSeconds;
      incoming.push({itemId:step.body.productId, quantity:1, readyAt:ends[lane]});
      for (const { id, num } of step.costs) fastInputs.set(id, (fastInputs.get(id) ?? 0) + num);
    }
    for (const item of finishedProducts) if (item.num > 0) incoming.push({itemId:item.id, quantity:item.num, readyAt:0});
    ends.forEach((availableAt, lane) => machines.push({id:building.buildingId + ':' + lane, availableAt,
      ...(lane > 0 && lanes.expiresAt ? {availableUntil:Math.max(0, lanes.expiresAt - now)} : {})}));
    if (autoProductId && (survey.autoProduceForever || survey.autoProduceEndTime > now)) notes.push(building.buildingId + '原生补货按已确认队列计入，发送前复核新增占用');
  }
  for (const recipe of recipes) {
    const available = buildings.filter(b => b.type === recipe.buildType && b.level >= recipe.unlockLevel);
    const durationByMachine = {};
    for (const building of available) {
      const duration = timing.factory(recipe, {building});
      for (const machine of machines.filter(m => m.id.startsWith(building.buildingId + ':'))) {
        durationByMachine[machine.id] = duration.seconds;
        if (preview) timingSources.set(JSON.stringify([recipe.itemId, machine.id]), duration.source);
      }
    }
    if (!Object.keys(durationByMachine).length || Object.values(durationByMachine).some(n => !(n > 0))) continue;
    modelRecipes.push({id:recipe.itemId, itemId:recipe.itemId, outputQuantity:1,
      durationSeconds:Math.min(...Object.values(durationByMachine)), durationByMachine,
      machineIds:Object.keys(durationByMachine), inputs:(recipe.costItem ?? []).map(([itemId, quantity]) => ({itemId, quantity}))});
  }
  const plots = [];
  for (const building of survey.buildings) {
    if (!canCollect(building)) continue;
    const crop = survey.productionCrops?.find(row => row.id === building.farm?.productId);
    if (crop && building.farm.ripeTime > 0) incoming.push({itemId:crop.id, quantity:crop.produceNum, readyAt:Math.max(0, building.farm.ripeTime - now)});
    if (building.type === '农田' && building.level > 0 && !building.buildStartTime && !building.buildFinishTime) {
      plots.push(building.buildingId);
      machines.push({id:building.buildingId, availableAt:Math.max(0, (building.farm?.ripeTime ?? now) - now)});
    }
  }
  if (settings.farm.enabled && (settings.farm.autoPlant || settings.farm.customPlant)) for (const crop of survey.productionCrops ?? []) {
    if (settings.farm.customPlant && !settings.farm.crops.some(row => row.id === crop.id && row.target > 0)) continue;
    const duration = timing.farm(crop);
    if (!(duration.seconds > 0) || !plots.length) continue;
    if (preview) for (const plot of plots) timingSources.set(JSON.stringify([crop.id, plot]), duration.source);
    modelRecipes.push({id:crop.id, itemId:crop.id, outputQuantity:crop.produceNum, durationSeconds:duration.seconds,
      machineIds:plots, inputs:[{itemId:crop.material[0], quantity:crop.material[1]}]});
  }
  const inventory = [...survey.stock].map(([itemId, quantity]) => ({itemId, quantity:Math.max(0, quantity - resourceReserve(settings,itemId) - (fastInputs.get(itemId) ?? 0))}));
  const capacityReservations = Object.create(null);
  for (const building of survey.factories.filter(b => !canCollect(b))) {
    for (const job of building.factory.factoryQ ?? [])
      (capacityReservations[job.productId] ??= []).push({ quantity:1, until:Infinity });
    for (const { id, num } of building.factory.finishedProducts ?? [])
      if (Number.isSafeInteger(num) && num > 0) (capacityReservations[id] ??= []).push({ quantity:num, until:Infinity });
  }
  if (preview && pendingPetMaterials?.size) {
    const inputs = [...orders.flatMap(order => order.requirements), ...modelRecipes.flatMap(recipe => recipe.inputs)];
    const reasons = [...new Set(inputs.map(item => pendingPetMaterials.get(item.itemId)).filter(Boolean))];
    if (reasons.length) return { status: 'incomplete', orders: [], timeline: [], canShowTiming: false, reasons,
      unavailable: '候选用料仍待确认，暂缓计算综合工期' };
  }
  const effects = preview ? survey.productionTiming?.effects?.effects : null;
  const rawCaps = Array.isArray(effects) ? effects.filter(row => row?.id === 16) : [];
  const gatherableItemIds = preview ? (config?.tables?.ItemCfg?.data ?? []).filter(row => row.type === '原料').map(row => row.id) : [];
  const result = scheduleRankedProduction(survey, {snapshotTime:now, complete:true, orders, machines, recipes:modelRecipes, incoming, inventory,
    capacityReservations, constructionBudget:survey.constructionBudget, stockCaps:Object.fromEntries(recipes.map(row => [row.itemId, survey.stockCap])),
    gatherableItemIds, rawMaterialCap:preview && rawCaps.length === 1 ? rawCaps[0].value : null},
    refillTarget,refillRank,{maxNodes:20000,maxMilliseconds:55,diagnoseOrders:preview});
  if (!preview) return {...result, notes, estimated:true};
  const stock = new Map([...survey.stock].map(([id, num]) => [id, Math.max(0, num - resourceReserve(settings,id))]));
  const completion = new Map(result.orderCompletions.map(order => [order.orderId, order]));
  const blocks = new Map();
  for (const row of [...result.blockedOrders, ...result.orderShortages]) {
    if (!row.orderId) continue;
    const issues = blocks.get(row.orderId) ?? [];
    issues.push(row);
    blocks.set(row.orderId,issues);
  }
  const timeline = result.timeline.map(job => ({ ...job, timingSource: timingSources.get(JSON.stringify([job.itemId, job.machineId])) }));
  const canShowTiming = !hasUnverifiedQueueTime && timeline.every(job => ['observed', 'effects-estimate'].includes(job.timingSource));
  const shortages = new Map();
  const ready = order => completion.get(order.id)?.completedAt === 0;
  for (const order of [...orders.filter(ready), ...orders.filter(order => !ready(order))]) {
    const shortage = [];
    for (const item of order.requirements) {
      const available = stock.get(item.itemId) ?? 0;
      if (available < item.quantity) shortage.push({ itemId: item.itemId, quantity: item.quantity - available });
      stock.set(item.itemId, Math.max(0, available - item.quantity));
    }
    shortages.set(order.id,shortage);
  }
  return { ...result, timeline, notes, canShowTiming, estimated:true, orders: orders.map((order, index) => {
    const { source, label, order:resident } = eligible[index];
    const finish = completion.get(order.id);
    return { id: order.id, source, label, ...(resident?.orderKey ? { orderKey:resident.orderKey } : {}), priority: order.priority, shortage:shortages.get(order.id),
      blocks:blocks.get(order.id) ?? [], completedAt: finish?.completedAt ?? null,
      ...(source === 'building' && finish ? { opens:finish.consumeOnCompletion } : {}) };
  }) };
}
