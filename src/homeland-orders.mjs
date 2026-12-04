const countById = pieces => {
  const counts = new Map();
  for (const piece of pieces) counts.set(piece.id, (counts.get(piece.id) ?? 0) + 1);
  return counts;
};

export function sortWorkshopOrders(orders) {
  return [...orders].sort((left, right) => Number(right.limited) - Number(left.limited)
    || (left.expiresAt || Infinity) - (right.expiresAt || Infinity) || left.slot - right.slot);
}

export function workshopReservations(orders, cells, continued = null) {
  const stock = countById(cells.filter(cell => cell.state === 2 && cell.piece).map(cell => cell.piece));
  const allocations = new Map();
  const ordered = sortWorkshopOrders(orders);
  const index = continued ? ordered.findIndex(order => order.slot === continued.slot) : -1;
  const later = new Set(index < 0 ? [] : ordered.slice(index + 1).map(order => order.slot));
  const retained = new Map(index < 0 ? [] : continued.retained);
  const protectedPieces = index < 0 ? null : continued.protectedPieces;
  if (index >= 0) ordered.push(ordered.splice(index, 1)[0]);
  for (const order of ordered) {
    const limited = later.has(order.slot) || protectedPieces && order.slot !== continued.slot;
    const prior = limited ? new Map(retained.get(order.identity) ?? []) : null;
    const allocation = new Map();
    for (const { id, count } of order.requirements) {
      const kept = Math.min(count, stock.get(id) ?? 0,
        prior && (!protectedPieces || protectedPieces.has(id)) ? prior.get(id) ?? 0 : count);
      allocation.set(id, kept);
      stock.set(id, (stock.get(id) ?? 0) - kept);
    }
    allocations.set(order.slot, allocation);
  }
  return allocations;
}

export function availableCells(cells, allocations, slot) {
  const reserved = new Map();
  for (const [other, amounts] of allocations) {
    if (other === slot) continue;
    for (const [id, count] of amounts) reserved.set(id, (reserved.get(id) ?? 0) + count);
  }
  return cells.filter(cell => {
    if (cell.state !== 2 || !cell.piece) return false;
    const kept = reserved.get(cell.piece.id) ?? 0;
    if (kept === 0) return true;
    reserved.set(cell.piece.id, kept - 1);
    return false;
  });
}

export function canMerge(piece) {
  return piece && (piece.type === '普通' || piece.type === '产品') && !piece.product?.length;
}

export function workshopMergeOutput(pieces, piece) {
  if (piece?.type !== '普通' && piece?.type !== '产品') return null;
  const output = pieces.get(piece.nextId);
  return output?.level === piece.level + 1 && output.pieceGroup === piece.pieceGroup
    && (output.type === '普通' || output.type === '产品') ? output : null;
}

export function planWorkshopUnlock(workshop, pieces, orders, { take, buffer, prepare }) {
  const half = workshop.cells.filter(cell => cell.state === 1);
  if (!half.length) return null;
  const targets = half.flatMap(cell => {
    const piece = pieces.get(cell.piece?.id);
    if (!canMerge(piece)) return [];
    const next = pieces.get(piece.nextId);
    // 开局的普通材料也可能合成为生产器。合并仍须有同链的明确下一级配方。
    return next && piece.pieceGroup && next.pieceGroup === piece.pieceGroup && next.level === piece.level + 1
      && ['普通','产品','生产器'].includes(next.type) ? [{ cell, output:next.pieceId, level:piece.level }] : [];
  }).sort((a, b) => a.level - b.level || a.cell.cellId - b.cell.cellId);
  if (!targets.length) return { reason:'带网格暂缺可核实的解锁配方' };

  const reserved = new Map();
  for (const order of orders) for (const { id, count } of order.requirements)
    reserved.set(id, (reserved.get(id) ?? 0) + count);
  if (reserved.size) {
    const board = workshop.cells.filter(cell => cell.state === 2 && cell.piece).map(cell => cell.piece);
    const stock = countById(take ? [...board, ...workshop.warehouse] : board);
    const deficits = new Map();
    for (const piece of [...pieces.values()].sort((a, b) => b.level - a.level)) {
      const output = workshopMergeOutput(pieces, piece);
      const count = (reserved.get(piece.pieceId) ?? 0) + (output ? 2 * (deficits.get(output.pieceId) ?? 0) : 0);
      if (count) reserved.set(piece.pieceId, count);
      deficits.set(piece.pieceId, Math.max(0, count - (stock.get(piece.pieceId) ?? 0)));
    }
  }
  const keep = piece => {
    const count = reserved.get(piece.id) ?? 0;
    if (count) reserved.set(piece.id, count - 1);
    return count > 0;
  };
  // 已锁格以及订单预留棋子仍占用原格，不能作为制备配对材料的来源或空位。
  const cells = workshop.cells.map(cell => cell.state !== 2 || cell.piece && keep(cell.piece) ? { ...cell, state:0 } : cell);
  const warehouse = workshop.warehouse.filter(piece => !keep(piece));
  const sources = cells.filter(cell => cell.state === 2 && cell.piece);
  for (const { cell, output } of targets) {
    const source = sources.find(row => row.piece.id === cell.piece.id);
    if (source) return { cell, immediate:true, next:{ kind:'mergeOrders', source, target:cell, nextId:output } };
  }
  if (!prepare) return { reason:'可先完成当前订单，再检查带网格的配对材料' };

  const masked = { ...workshop, cells, warehouse, warehouseCapacity:workshop.warehouseCapacity === null
    ? null : workshop.warehouseCapacity - (workshop.warehouse.length - warehouse.length) };
  const checked = new Set(), until = performance.now() + 48;
  let limited = false;
  for (const { cell } of targets) {
    const { id } = cell.piece;
    const remaining = until - performance.now();
    if (checked.has(id)) continue;
    if (remaining <= 0) { limited = true; break; }
    checked.add(id);
    const goal = { slot:-1, requirements:[{ id, count:1 }] };
    const plan = planWorkshopOrder(goal, masked, pieces, new Map(), {
      take, merge:true, buffer, limits:{ states:2000, milliseconds:Math.min(16, remaining) },
    });
    if (plan.next) return { cell, next:plan.next };
    limited ||= plan.status === 'limited';
  }
  return { reason:limited ? '本次配对规划达到检查上限，等待重算'
    : '缺少可用的同级配对棋子，或棋盘没有取料空间' };
}

export function planWorkshopSpace(workshop, pieces, orders, { take, resume }) {
  const { cells, warehouse, warehouseCapacity, free } = workshop;
  if (free === null || warehouseCapacity === null) return null;
  const full = warehouse.length === warehouseCapacity;
  if (!resume && (!full || free > 0)) return null;

  const need = new Map(), deficits = new Map(), stock = new Map();
  for (const order of orders) for (const { id, count } of order.requirements) {
    need.set(id, (need.get(id) ?? 0) + count);
  }
  const groupFor = id => {
    if (!stock.has(id)) stock.set(id, { board:[], stored:[] });
    return stock.get(id);
  };
  for (const cell of cells) if (cell.state === 2 && cell.piece) groupFor(cell.piece.id).board.push(cell);
  for (const piece of warehouse) groupFor(piece.id).stored.push(piece);

  // 先为每个订单留存成品，再把未齐的高阶需求折算成低阶用料。
  const spares = [], pair = resume?.pair;
  for (const def of [...pieces.values()].sort((a, b) => b.level - a.level)) {
    const output = workshopMergeOutput(pieces, def);
    const required = (need.get(def.pieceId) ?? 0) + (output ? 2 * (deficits.get(output.pieceId) ?? 0) : 0);
    const { board, stored } = stock.get(def.pieceId) ?? { board:[], stored:[] };
    // 关闭取料时，订单仍需在棋盘上保留足够的合成材料。
    deficits.set(def.pieceId, Math.max(0, required - board.length - (take ? stored.length : 0)));
    if (!canMerge(def) || !output || !board.length && !stored.length) continue;
    const group = { id:def.pieceId, level:def.level, nextId:output.pieceId };
    if (pair) {
      // 取出后棋子的格位会变化。只要剩余库存仍足够，继续原配对。
      const onBoard = board.filter(cell => pair.includes(cell.piece.uid));
      const inStore = stored.filter(piece => pair.includes(piece.uid));
      const reservedStock = board.length - onBoard.length + (take ? stored.length - inStore.length : 0);
      if (onBoard.length + inStore.length === 2 && reservedStock >= required)
        spares.push({ ...group, board:onBoard, stored:inStore });
    } else {
      spares.push({ ...group, board:board.slice(required), stored:stored.slice(Math.max(0, required - board.length)) });
    }
  }
  spares.sort((a, b) => a.level - b.level || (a.board[0]?.cellId ?? Infinity) - (b.board[0]?.cellId ?? Infinity)
    || a.id.localeCompare(b.id));
  const merge = ({ board, nextId }, finished = false) =>
    ({ next:{ kind:'mergeOrders', source:board[0], target:board[1], nextId, finished } });
  const withdraw = (piece, pair) => ({ next:{ kind:'takeWarehouse', piece, pair } });

  if (pair) {
    const [group] = spares;
    if (group?.board.length === 2) return merge(group, true);
    if (group && take && free >= group.stored.length) return withdraw(group.stored[0], pair);
    return { reason:'仓库配对的取料权限、空位或订单预留已变化，暂停腾位' };
  }
  if (!full) return null;

  const boardPairs = spares.filter(group => group.board.length >= 2);
  const mixed = spares.filter(group => group.board.length && group.stored.length);
  const storedPair = spares.find(group => group.stored.length >= 2);
  if (free === 0) {
    // 优先保留已有的盘仓配对，也可先合出能接上仓库余料的同级棋子。
    const preferred = (take && boardPairs.find(group =>
      mixed.some(other => other !== group || other.board.length > 2) ||
      spares.some(other => other.id === group.nextId && other.stored.length))) || boardPairs[0];
    return preferred ? merge(preferred) : { reason:'满盘满仓，棋盘没有可安全合成的余料配对' };
  }
  if (!take) return { reason:'棋盘已腾位，仓库取料未授权' };
  if (mixed.length) return withdraw(mixed[0].stored[0], [mixed[0].board[0].piece.uid, mixed[0].stored[0].uid]);
  if (!storedPair) return { reason:'棋盘已腾位，仓库没有可安全合成的余料配对' };
  if (free >= 2) return withdraw(storedPair.stored[0], storedPair.stored.slice(0, 2).map(piece => piece.uid));
  return boardPairs.length ? merge(boardPairs[0]) : { reason:'仓库有余料配对，取出两枚还需要一个棋盘空位' };
}

function searchWorkshop(initial, requirements, moves, capacity, limits) {
  const started = performance.now();
  const missing = board => requirements.reduce((sum, [index, count]) => sum + Math.max(0, count - board[index]), 0);
  const identity = ({ board, half, warehouse }) => board.join(',') + '|' + half.join(',') + '|' + warehouse.join(',');
  const deadline = started + limits.milliseconds;
  let feasible = null;
  let proved = false;
  let exhausted = false;
  const lowerBound = missing(initial.board);

  function search(weight, maxStates, until) {
    const queue = new Map();
    const best = new Map();
    let score = Infinity;
    let expanded = 0;
    function add(state, depth, first) {
      const remaining = missing(state.board);
      if (remaining === 0) {
        if (!feasible || depth < feasible.steps) feasible = { steps: depth, first };
        return;
      }
      const estimate = depth + remaining;
      if (feasible && estimate >= feasible.steps) return;
      const key = identity(state);
      if ((best.get(key) ?? Infinity) <= depth) return;
      if (best.size >= maxStates && !best.has(key)) { exhausted = true; return; }
      best.set(key, depth);
      const priority = depth + weight * remaining;
      if (!queue.has(priority)) queue.set(priority, []);
      queue.get(priority).push({ state, depth, first, key });
      score = Math.min(score, priority);
    }

    add(initial, 0, null);
    while (queue.size) {
      if (performance.now() >= until || expanded >= maxStates) { exhausted = true; break; }
      const bucket = queue.get(score);
      const { state, depth, first, key } = bucket.pop();
      if (bucket.length === 0) {
        queue.delete(score);
        score = Math.min(...queue.keys());
      }
      if (best.get(key) !== depth || feasible && depth + missing(state.board) >= feasible.steps) continue;
      expanded++;
      const available = capacity.board - state.board.reduce((sum, num) => sum + num, 0)
        - state.half.reduce((sum, num) => sum + num, 0);
      const roomInWarehouse = capacity.warehouse - state.warehouse.reduce((sum, num) => sum + num, 0);
      const next = (kind, index, output = -1) => {
        let { board, half, warehouse } = state;
        board = board.slice();
        if (kind === 'take' || kind === 'store') {
          warehouse = warehouse.slice();
          const count = kind === 'take' ? 1 : -1;
          board[index] += count;
          warehouse[index] -= count;
        } else {
          board[index] -= kind === 'mergeHalf' ? 1 : 2;
          board[output]++;
          if (kind === 'mergeHalf') {
            half = half.slice();
            half[index]--;
          }
        }
        add({ board, half, warehouse }, depth + 1, first ?? { kind, index, output });
      };
      moves.forEach(({ output, take, store }, index) => {
        if (store && roomInWarehouse > 0 && state.board[index] > 0) next('store', index);
        if (take && available > 0 && state.warehouse[index] > 0) next('take', index);
        if (output < 0 || state.board[index] === 0) return;
        if (state.board[index] >= 2) next('merge', index, output);
        if (state.half[index] > 0) next('mergeHalf', index, output);
      });
      if (feasible?.steps === lowerBound) break;
    }
    return queue.size === 0 && !exhausted;
  }

  if (limits.milliseconds > 10 && limits.states >= 100) {
    search(3, Math.min(1200, Math.floor(limits.states / 4)), started + limits.milliseconds / 4);
  }
  if (feasible?.steps === lowerBound) proved = true;
  else {
    exhausted = false;
    const searched = search(1, limits.states, deadline);
    proved = searched || feasible?.steps === lowerBound;
  }
  return { feasible, proved, lowerBound };
}

export function planWorkshopOrder(order, workshop, pieces, allocations, options) {
  const cells = availableCells(workshop.cells, allocations, order.slot);
  const board = countById(cells.map(cell => cell.piece));
  const missing = order.requirements.filter(({ id, count }) => (board.get(id) ?? 0) < count);
  if (!missing.length) return { status: 'ready', steps: 0 };

  const need = new Map(order.requirements.map(({ id, count }) => [id, count]));
  const relevant = new Set(need.keys());
  const recipes = [...pieces.values()].filter(piece => workshopMergeOutput(pieces, piece))
    .sort((left, right) => right.level - left.level);
  if (options.merge) for (const recipe of recipes) {
    if (relevant.has(recipe.nextId)) relevant.add(recipe.pieceId);
  }
  const usable = new Set(relevant);
  const canStore = options.merge && options.take && options.buffer && workshop.warehouseCapacity !== null;
  const mayPark = id => canMerge(pieces.get(id)) && (!options.parkable || options.parkable(id));
  if (canStore) for (const { piece } of cells) if (mayPark(piece.id)) usable.add(piece.id);
  const types = [...usable];
  const index = new Map(types.map((id, i) => [id, i]));
  const parents = new Map(recipes.map(piece => [piece.pieceId, piece.nextId]));
  const half = workshop.cells.filter(cell => cell.state === 1 && cell.piece && index.has(cell.piece.id));
  const storage = options.take ? workshop.warehouse.filter(piece => index.has(piece.id)) : [];
  const halfStock = countById(half.map(cell => cell.piece));
  const inWarehouse = countById(storage);
  const possible = new Map(types.map(id => [id, (board.get(id) ?? 0) + (halfStock.get(id) ?? 0) + (inWarehouse.get(id) ?? 0)]));
  // 材料下界先忽略空位和半锁限制。连这个条件都不满足时无需搜索。
  for (const id of [...relevant].sort((a, b) => (pieces.get(a)?.level ?? 0) - (pieces.get(b)?.level ?? 0))) {
    const surplus = (possible.get(id) ?? 0) - (need.get(id) ?? 0);
    if (surplus < 0) return { status: 'blocked', reason: '现有棋子不足以完成此订单' };
    const next = parents.get(id);
    if (options.merge && relevant.has(next)) possible.set(next, (possible.get(next) ?? 0) + Math.floor(surplus / 2));
  }
  const moves = types.map(id => ({
    output: options.merge && relevant.has(parents.get(id)) ? index.get(parents.get(id)) : -1,
    take: options.take && relevant.has(id),
    store: canStore && mayPark(id),
  }));
  const capacity = {
    board: workshop.cells.filter(cell => cell.state === 2 && !cell.piece).length
      + cells.filter(cell => index.has(cell.piece.id)).length + half.length,
    warehouse: canStore ? workshop.warehouseCapacity - (workshop.warehouse.length - storage.length) : 0,
  };
  const initial = {
    board: types.map(id => board.get(id) ?? 0),
    half: types.map(id => halfStock.get(id) ?? 0),
    warehouse: types.map(id => inWarehouse.get(id) ?? 0),
  };
  const limits = { states: 16000, milliseconds: 80, ...options.limits };
  const result = searchWorkshop(initial, [...need].map(([id, num]) => [index.get(id), num]), moves, capacity, limits);
  if (!result.feasible) return { status: result.proved ? 'blocked' : 'limited', reason: !result.proved
    ? '本次未找到完整方案'
    : options.buffer && workshop.warehouseCapacity === null ? '仓库容量待同步，未找到其他完整方案' : '当前取料权限和棋盘空位下无法完成此订单' };

  const { first, steps } = result.feasible;
  const id = types[first.index];
  const sources = cells.filter(cell => cell.piece.id === id);
  let next;
  if (first.kind === 'take') next = { kind: 'takeWarehouse', piece: storage.find(piece => piece.id === id) };
  else if (first.kind === 'store') next = { kind: 'warehouseBuffer', source: sources[0] };
  else next = { kind: 'mergeOrders', source: sources[0], target: first.kind === 'mergeHalf'
    ? half.find(cell => cell.piece.id === id) : sources[1], nextId: types[first.output] };
  return { status: result.proved ? 'optimal' : 'feasible', steps, lowerBound: result.lowerBound, next };
}
