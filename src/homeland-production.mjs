import { availableCells, canMerge, planWorkshopOrder, workshopMergeOutput } from './homeland-orders.mjs';

const count = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const identity = piece => piece ? [piece.id, piece.uid] : null;

function makeProductionSpace(workshop, catalog, cells, orders, predecessors) {
  const required = new Set(orders.flatMap(order => order.requirements.map(item => item.id)));
  for (const id of required) for (const input of predecessors.get(id) ?? []) required.add(input);
  const actual = catalog.actualPieces ?? catalog.pieces;
  const sources = cells.filter(cell => {
    const piece = actual.get(cell.piece.id);
    return !required.has(cell.piece.id) && canMerge(piece) && workshopMergeOutput(actual, piece);
  })
    .sort((a,b) => actual.get(a.piece.id).level - actual.get(b.piece.id).level || a.cellId - b.cellId);
  const half = workshop.cells.filter(cell => cell.state === 1 && cell.piece);
  for (const source of sources) {
    const target = half.find(cell => cell.piece.id === source.piece.id);
    if (target) return { kind:'mergeOrders', source, target, nextId:actual.get(source.piece.id).nextId, forSpace:true };
  }
  const seen = new Map();
  for (const target of sources) {
    const { id } = target.piece, source = seen.get(id);
    if (source) return { kind:'mergeOrders', source, target, nextId:actual.get(id).nextId, forSpace:true };
    seen.set(id, target);
  }
  return null;
}

export function planWorkshopProduction(order, workshop, catalog, reservations, preferences) {
  const direct = new Map(order.requirements.map(({id, count}) => [id, count]));
  const cells = availableCells(workshop.cells, reservations, order.slot);
  const warehouse = preferences.take ? workshop.warehouse : [];
  const pieces = [...catalog.pieces.values()].sort((a, b) => b.level - a.level);
  const predecessors = new Map();
  for (const piece of pieces) {
    if (workshopMergeOutput(catalog.pieces, piece)) {
      if (!predecessors.has(piece.nextId)) predecessors.set(piece.nextId, []);
      predecessors.get(piece.nextId).push(piece.pieceId);
    }
  }

  const missing = new Map(), pairs = new Map(), preparations = [];
  const empty = workshop.cells.filter(cell => cell.state === 2 && !cell.piece).length;
  if (order.requirements.reduce((sum, row) => sum + row.count, 0) >
    workshop.cells.filter(row => row.state === 2 || row.state === 1 && workshopMergeOutput(catalog.pieces, catalog.pieces.get(row.piece?.id))).length) {
    return { reason: '棋盘可用位置不足以放下整单成品' };
  }
  for (const piece of pieces) {
    const id = piece.pieceId, delivery = direct.get(id) ?? 0, combines = pairs.get(id) ?? 0;
    if (!delivery && !combines) continue;
    const board = cells.filter(row => row.piece.id === id);
    const stored = warehouse.filter(row => row.id === id);
    const half = workshop.cells.filter(row => row.state === 1 && row.piece?.id === id);
    const halfPairs = Math.min(half.length, combines);
    const needed = delivery + combines * 2 - halfPairs;
    const deficit = Math.max(0, needed - board.length - stored.length);
    missing.set(id, deficit);
    if (deficit && predecessors.get(id)?.length === 1) {
      const raw = predecessors.get(id)[0];
      pairs.set(raw, (pairs.get(raw) ?? 0) + deficit);
    }
    const sources = board.slice(delivery);
    const availableStored = stored.slice(Math.max(0, delivery - board.length));
    const partner = halfPairs ? half[0] : sources[1];
    if (combines && sources[0] && partner) {
      preparations.push({ kind:'mergeOrders', source:sources[0], target:partner, nextId:piece.nextId });
    } else if (combines && availableStored.length && (sources.length || halfPairs || availableStored.length >= 2)) {
      preparations.push({ kind:'takeWarehouse', piece:availableStored[0], slots:sources.length || halfPairs ? 1 : 2 });
    }
  }
  const shortages = [...missing].filter(([, num]) => num > 0).map(([id, count]) => ({ id, count }));
  if (!shortages.some(({id}) => !predecessors.has(id))) return { shortages,
    reason: '现有棋子凑不出可在当前棋盘和仓库内完成的方案' };
  if (!catalog.producers.length || !catalog.drops.length) return { shortages, reason: '生产器配置尚未同步' };

  const candidates = [], blockers = new Set();
  for (const source of preferences.producerCells ?? workshop.cells) {
    if (source.state !== 2 || (catalog.actualPieces ?? catalog.pieces).get(source.piece?.id)?.type !== '生产器') continue;
    const matching = catalog.producers.filter(item => item.produceid === source.piece.id);
    const [rule] = matching;
    if (matching.length !== 1 || !rule.libId || ![rule.cost, rule.count, rule.cd].every(value => count(value))) continue;
    const drops = catalog.drops.filter(item => item.libId === rule.libId && item.weight !== 0);
    if (!drops.length || drops.some(item => !count(item.weight, 1) || !catalog.pieces.has(item.pieceId))) continue;
    const weight = drops.reduce((sum, item) => sum + item.weight, 0);
    const gain = drops.reduce((sum, item) => sum + ((missing.get(item.pieceId) ?? 0) > 0
      ? item.weight * (2 ** (catalog.pieces.get(item.pieceId).level - 1)) : 0), 0) / weight;
    if (!(gain > 0) || !Number.isFinite(gain)) continue;
    const { produceLeft, produceCdTs } = source.piece;
    if (!(count(produceLeft) || rule.count === 0 && produceLeft === -1) || !count(produceCdTs)) {
      blockers.add('生产器次数或冷却待同步');
    } else if (rule.count > 0 && produceLeft === 0) {
      blockers.add('生产器已用完');
    } else if (produceCdTs > preferences.now) {
      blockers.add('生产器冷却中 · 剩余 ' + (produceCdTs - preferences.now) + ' 秒');
    } else if (preferences.used + rule.cost > preferences.limit) {
      blockers.add('今日工坊生产体力预算不足');
    } else if (preferences.stamina - rule.cost < preferences.keep) {
      blockers.add('工坊体力不足或低于保留量');
    } else {
      candidates.push({ kind:'produceOrders', source, staminaCost:rule.cost, finite:rule.count > 0,
        cooldown:rule.cd, outputs:[...new Set(drops.map(row => row.pieceId))], gain, value:rule.cost ? gain / rule.cost : Infinity });
    }
  }
  const next = preparations.find(row => row.target?.state === 1)
    ?? preparations.find(row => row.kind === 'mergeOrders') ?? preparations.find(row => row.slots <= empty);
  if (next) return { shortages, next };
  const producer = candidates.sort((a,b) => (b.value === a.value ? 0 : b.value - a.value) ||
    b.gain - a.gain || a.source.cellId - b.source.cellId)[0];
  if (!producer && !preparations.length) {
    if (preferences.build && [...blockers].every(reason=>reason==='生产器已用完')) {
      const chain = buildWorkshopProducer(workshop,catalog,reservations,preferences,missing);
      if (chain?.next || chain?.reason) return { shortages, ...chain };
    }
    return { shortages, reason:[...blockers].join(' · ') || '当前没有能补上缺料的已解锁生产器' };
  }
  if (producer && empty) return { shortages, next:producer };
  if (producer) {
    const next = makeProductionSpace(workshop, catalog, cells, [order, ...(preferences.orders ?? [])], predecessors);
    if (next) return { shortages, next, reason:'为订单补料腾出一格后再生产' };
  }
  if (!preferences.buffer) return { shortages, reason:'棋盘空位不足，生产或取料需要仓库中转腾位' };
  if (workshop.warehouseCapacity === null) return { shortages, reason:'仓库容量待同步' };
  if (workshop.warehouse.length >= workshop.warehouseCapacity) return { shortages, reason:'仓库已满，无法腾位' };
  const incoming = preparations.find(row => row.kind === 'takeWarehouse')?.piece.id;
  const park = cells.filter(cell => canMerge((catalog.actualPieces??catalog.pieces).get(cell.piece.id)) && cell.piece.id !== incoming)
    .sort((a,b) => Number(missing.has(a.piece.id)) - Number(missing.has(b.piece.id)) || a.cellId - b.cellId)[0];
  return park ? { shortages, next:{ kind:'warehouseBuffer', source:park } }
    : { shortages, reason:'当前没有可暂存的未预留棋子' };
}

function buildWorkshopProducer(workshop, catalog, reservations, preferences, missing) {
  const actual = catalog.actualPieces ?? catalog.pieces;
  const path = preferences.path ?? [];
  const budget = preferences.buildBudget ?? { remaining:18, until:performance.now()+90 };
  if (path.length >= 6 || budget.remaining < 1 || performance.now() >= budget.until) return null;
  const candidates = catalog.producers.filter(rule => actual.get(rule.produceid)?.type === '生产器'
    && !path.includes(rule.produceid) && [rule.cost,rule.count,rule.cd].every(value=>count(value))
    && preferences.used + rule.cost <= preferences.limit
    && catalog.drops.some(row=>row.libId===rule.libId && row.weight>0 && (missing.get(row.pieceId)??0)>0))
    .sort((a,b)=>actual.get(a.produceid).level-actual.get(b.produceid).level||a.cost-b.cost);
  const deferred = [];
  for (const rule of candidates) {
    if (--budget.remaining < 0 || performance.now() >= budget.until) break;
    const target = actual.get(rule.produceid);
    const chain = new Set([target.pieceId]);
    let step = target;
    for (;;) {
      const predecessor = [...actual.values()].filter(piece=>piece.nextId===step.pieceId
        && piece.pieceGroup===target.pieceGroup && piece.level < step.level);
      if (predecessor.length!==1 || chain.has(predecessor[0].pieceId)) break;
      step = predecessor[0];
      chain.add(step.pieceId);
    }
    if (chain.size === 1) continue;
    // 只给当前制造链放行生产器类型，保留已经用过的有限次数生产器。
    const pieces = new Map(actual);
    for (const id of chain) {
      const row = actual.get(id);
      if (row.type === '生产器') pieces.set(id,{...row,type:'普通',product:[]});
    }
    const retained = piece => {
      if (!chain.has(piece?.id)) return false;
      const cfg = catalog.producers.find(row=>row.produceid===piece.id);
      return cfg?.count > 0 && piece.produceLeft !== cfg.count;
    };
    const storage = workshop.warehouse.filter(piece=>!retained(piece));
    const masked = { ...workshop, cells:workshop.cells.map(row=>retained(row.piece)?{...row,state:0}:row),
      warehouse:storage, warehouseCapacity:workshop.warehouseCapacity===null?null:
        Math.max(0,workshop.warehouseCapacity-workshop.warehouse.length+storage.length) };
    const goal = {slot:-1,requirements:[{id:target.pieceId,count:1}]};
    const pathPlan = planWorkshopOrder(goal,masked,pieces,reservations,{
      take:preferences.take, merge:true, buffer:preferences.buffer, parkable:id=>canMerge(actual.get(id)),
      limits:{states:1600,milliseconds:18},
    });
    if (pathPlan.next) return { next:{...pathPlan.next,forProducer:true}, reason:'先合成' + target.name + '，再补订单原料' };
    if (pathPlan.status==='blocked') deferred.push({ pieces, target, goal, masked });
  }
  for (const {pieces,target,goal,masked} of deferred) {
    if (budget.remaining < 1 || performance.now() >= budget.until) break;
    const next = planWorkshopProduction(goal,masked,{...catalog,pieces,actualPieces:actual},reservations,
      {...preferences,producerCells:preferences.producerCells??workshop.cells,path:[...path,target.pieceId],buildBudget:budget});
    if (next.next) return { next:{...next.next,forProducer:true},reason:'先为' + target.name + '备料' };
  }
  return candidates.length ? { reason:'制造对应生产器的材料或空间未齐备' } : null;
}

export function confirmsWorkshopProduction(expected, workshop, stamina) {
  const proof = expected.receipt;
  if (expected.staminaBefore !== undefined) {
    const afterCost = expected.staminaBefore - (expected.staminaCost ?? 0);
    // 有回执时允许体力已恢复，仍须在下文核对到同一枚新棋子。
    if (stamina !== afterCost && !(proof && count(stamina) && stamina > afterCost)) return false;
  }
  if (!workshop || workshop.cells.length !== expected.board.length) return false;
  const originals = new Set([...expected.board.map(row => row.piece?.uid), ...expected.storage.map(row => row.uid)]);
  const fresh = new Map(workshop.cells.map(row => [row.cellId, row]));
  const drop = [];
  for (const old of expected.board) {
    const row = fresh.get(old.cellId);
    if (!row || old.state !== row.state) return false;
    if (old.cellId === expected.source) {
      if (!row.piece && expected.finite && expected.left === 1 && !expected.cooldown) continue;
      if (JSON.stringify(identity(row.piece)) !== JSON.stringify(identity(old.piece))) return false;
    } else if (!old.piece && row.piece && row.state === 2 && !originals.has(row.piece.uid)
      && expected.outputs.includes(row.piece.id)) drop.push({ cellId:row.cellId, id:row.piece.id, uid:row.piece.uid });
    else if (JSON.stringify(identity(row.piece)) !== JSON.stringify(identity(old.piece))) return false;
  }
  if (JSON.stringify(workshop.warehouse.map(identity)) !== JSON.stringify(expected.storage.map(identity)) || drop.length !== 1) return false;
  return !proof || proof.cellId === drop[0].cellId && proof.uid === drop[0].uid && proof.id === drop[0].id;
}
