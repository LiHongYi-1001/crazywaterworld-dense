import { optimizeProductionSchedule } from './production-optimizer.mjs';

const feasible = result => ['optimal','best-known'].includes(result.status);
const add = (map, id, quantity) => map.set(id,(map.get(id) ?? 0) + quantity);

function restock(survey, model, firm, target, priority) {
  if (!feasible(firm) || !Number.isSafeInteger(survey.factorySlots) || survey.factorySlots <= 0) return [];
  const budget = new Map(survey.factories.map(factory => [factory.buildingId,survey.factorySlots]));
  const recipesByLane = new Map();
  const lanes = model.machines.flatMap(lane => {
    const buildingId = lane.id.replace(/:\d+$/,'');
    if (!budget.has(buildingId)) return [];
    const recipes = model.recipes.filter(recipe => recipe.durationByMachine?.[lane.id] > 0);
    if (!recipes.length) return [];
    recipesByLane.set(lane.id,recipes);
    return [{ ...lane, buildingId, freeAt:lane.availableAt,
      bookings:firm.timeline.filter(job => job.machineId === lane.id).sort((a,b) => a.start-b.start) }];
  });
  const stock = new Map(model.inventory.map(row => [row.itemId,row.quantity]));
  const occupied = new Map(survey.stock);
  const events = new Map([[0,[]]]);
  const schedule = (time, fn) => {
    if (!Number.isFinite(time)) return;
    if (!events.has(time)) events.set(time,[]);
    if (fn) events.get(time).push(fn);
  };
  const book = (id, quantity, end) => {
    add(occupied,id,quantity);
    schedule(end,() => add(stock,id,quantity));
  };
  const protect = (materials, time) => {
    for (const { itemId, quantity } of materials) {
      add(stock,itemId,-quantity);
      schedule(time,() => add(occupied,itemId,-quantity));
    }
  };
  for (const [id, rows] of Object.entries(model.capacityReservations ?? {})) add(occupied,id,rows.reduce((n,row) => n+row.quantity,0));
  for (const row of model.incoming) book(row.itemId,row.quantity,row.readyAt);
  for (const job of firm.timeline) {
    book(job.itemId,job.quantity,job.end);
    protect(job.inputs,job.start);
    schedule(job.end);
  }
  const completed = new Map(firm.orderCompletions.map(order => [order.orderId,order]));
  for (const order of model.orders) {
    const completion = completed.get(order.id);
    protect(order.requirements, completion?.consumeOnCompletion ? completion.completedAt : Infinity);
  }
  for (const lane of lanes) schedule(lane.freeAt);
  const jobs = [];
  while (events.size && jobs.length < budget.size * survey.factorySlots) {
    const time = Math.min(...events.keys());
    for (const apply of events.get(time)) apply();
    events.delete(time);
    for (const lane of lanes) {
      if (lane.freeAt > time || !budget.get(lane.buildingId)) continue;
      const next = lane.bookings.find(job => job.end > time);
      if (next?.start <= time) continue;
      const until = Math.min(next?.start ?? Infinity,lane.availableUntil ?? Infinity);
      const candidates = recipesByLane.get(lane.id).filter(recipe =>
        time + recipe.durationByMachine[lane.id] <= until && time <= (recipe.availableUntil ?? Infinity) &&
        (occupied.get(recipe.itemId) ?? 0) + recipe.outputQuantity <= Math.min(target,model.stockCaps[recipe.itemId]) &&
        recipe.inputs.every(item => (stock.get(item.itemId) ?? 0) >= item.quantity));
      candidates.sort((a,b) => a.durationByMachine[lane.id]-b.durationByMachine[lane.id] ||
        (occupied.get(a.itemId) ?? 0)-(occupied.get(b.itemId) ?? 0));
      const recipe = candidates[0];
      if (!recipe) continue;
      for (const { itemId, quantity } of recipe.inputs) { add(stock,itemId,-quantity); add(occupied,itemId,-quantity); }
      if (recipe.inputs.length) schedule(time);
      lane.freeAt = time + recipe.durationByMachine[lane.id];
      budget.set(lane.buildingId,budget.get(lane.buildingId)-1);
      book(recipe.itemId,recipe.outputQuantity,lane.freeAt);
      jobs.push({ kind:'restock', priority, recipeId:recipe.id, machineId:lane.id,itemId:recipe.itemId,
        quantity:recipe.outputQuantity,start:time,end:lane.freeAt,inputs:recipe.inputs });
    }
  }
  return jobs;
}

export function scheduleRankedProduction(survey, model, target, priority, search) {
  if (!(target > 0) || priority < 0) return optimizeProductionSchedule(model,search);
  const higher = model.orders.filter(order => order.priority < priority);
  const lower = model.orders.filter(order => order.priority > priority);
  const firm = optimizeProductionSchedule({ ...model, orders:higher },search);
  const refills = restock(survey,{ ...model, orders:higher },firm,target,priority);
  if (!refills.length) return lower.length ? optimizeProductionSchedule(model,search) : firm;
  const booked = [...firm.timeline,...refills];
  const capacityReservations = Object.create(null);
  for (const [id, rows] of Object.entries(model.capacityReservations ?? {})) capacityReservations[id] = [...rows];
  const needed = new Map();
  const reserve = (items, until) => {
    for (const { itemId, quantity } of items) {
      add(needed,itemId,quantity);
      (capacityReservations[itemId] ??= []).push({ quantity,until });
    }
  };
  for (const job of booked) reserve(job.inputs,job.start);
  const constructionBudget = { ...model.constructionBudget };
  for (const order of higher) {
    const completion = firm.orderCompletions.find(row => row.orderId === order.id);
    reserve(order.requirements, completion?.consumeOnCompletion ? completion.completedAt : Infinity);
    if (completion?.consumeOnCompletion && order.construction) {
      constructionBudget[order.construction.kind] -= 1;
      constructionBudget.population -= order.construction.population;
    }
  }
  const surplus = lots => lots.flatMap(row => {
    const used = Math.min(row.quantity,needed.get(row.itemId) ?? 0);
    add(needed,row.itemId,-used);
    return row.quantity > used ? [{ ...row,quantity:row.quantity-used }] : [];
  });
  const remaining = lower.length ? optimizeProductionSchedule({ ...model, orders:lower,capacityReservations,constructionBudget,
    inventory:surplus(model.inventory),
    incoming:surplus([...model.incoming,...booked.map(job => ({ itemId:job.itemId,quantity:job.quantity,readyAt:job.end }))]
      .sort((a,b) => a.readyAt-b.readyAt)),
    machines:model.machines.map(lane => ({ ...lane, bookings:booked.filter(job => job.machineId === lane.id) })),
  },search) : null;
  const refillEnd = Math.max(...refills.map(job => job.end));
  return { ...(remaining ?? firm), status:!remaining || feasible(remaining) ? 'best-known' : 'incomplete',
    timeline:[...booked,...(remaining?.timeline ?? [])].sort((a,b) => a.start-b.start || a.end-b.end),
    orderCompletions:[...firm.orderCompletions,...(remaining?.orderCompletions ?? [])],
    ...(search?.diagnoseOrders ? {
      blockedOrders:[...firm.blockedOrders,...(remaining?.blockedOrders ?? [])],
      orderShortages:[...firm.orderShortages,...(remaining?.orderShortages ?? [])],
    } : {}),
    priorityBounds:[...firm.priorityBounds,{ priority,upperBound:refillEnd },...(remaining?.priorityBounds ?? [])]
      .map(row => ({ ...row,lowerBound:null })),
    lowerBound:null, upperBound:remaining && !feasible(remaining) ? null : Math.max(refillEnd,firm.upperBound ?? 0,remaining?.upperBound ?? 0),
    reasons:[...firm.reasons,...(remaining?.reasons ?? []),...(remaining && !feasible(remaining) ? ['已按配置为工厂补料预留原料和工位，后续齐套时间待核对'] : [])],
  };
}
