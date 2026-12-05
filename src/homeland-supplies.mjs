import { availableCells, canMerge, workshopReservations } from './homeland-orders.mjs';

const count = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => count(value) && value > 0;
const identity = row => row ? [row.uid, row.id] : null;

export function workshopResource(row) {
  if (row?.type !== '可使用' || typeof row.desc !== 'string') return null;
  const stamina = row.pieceGroup === '体力' && /^体力瓶[1-5]$/.test(row.pieceId);
  const coins = row.pieceGroup === '金币' && /^金币[1-5]$/.test(row.pieceId);
  const found = stamina ? row.desc.match(/点击收集([1-9]\d*)点体力[。．]/)
    : coins ? row.desc.match(/点击收集([1-9]\d*)个家园币[。．]/) : null;
  const amount = Number(found?.[1]);
  return positive(amount) ? { resource: stamina ? 'stamina' : 'coins', amount } : null;
}

function resourceMerge(def, reward, resources) {
  const next = resources.get(def.nextId);
  return next && next.def.level === def.level + 1 && next.reward.resource === reward.resource
    && next.reward.amount >= reward.amount * 2;
}

function planRewardSpace(workshop, catalog, orders, reservations, resources, policy) {
  const orderMaterials = new Set(orders.flatMap(order => order.requirements.map(item => item.id)));
  for (const { def } of [...resources.values()].sort((a, b) => b.def.level - a.def.level)) {
    if (orderMaterials.has(def.nextId)) orderMaterials.add(def.pieceId);
  }

  function candidates(cells, allocations) {
    const byPiece = new Map();
    for (const cell of availableCells(cells, allocations, -1)) {
      const pair = byPiece.get(cell.piece.id) ?? [];
      if (pair.length < 2) pair.push(cell);
      byPiece.set(cell.piece.id, pair);
    }
    const merges = [], claims = [];
    for (const [id, [source, target]] of byPiece) {
      const def = catalog.pieces.get(id);
      const resource = resources.get(id);
      if (resource) {
        if (target && resourceMerge(def, resource.reward, resources)) {
          merges.push({ kind:'mergeSupplies', source, target, nextId:def.nextId });
        }
        if (!orderMaterials.has(id)) claims.push({ kind:'useSupplies', source, reward:resource.reward });
        continue;
      }
      const output = catalog.pieces.get(def?.nextId);
      if (target && canMerge(def) && output?.level === def.level + 1
        && output.pieceGroup === def.pieceGroup && ['普通','产品'].includes(output.type)) {
        // 同链升一级保留了两枚原料的合成价值，预留给订单的同级棋子已排除。
        merges.push({ kind:'mergeForSpace', source, target, nextId:def.nextId });
      }
    }
    const steps = [...merges, ...claims];
    return policy?.allows ? steps.filter(step => policy.allows(step.kind)) : steps;
  }

  const firstSteps = candidates(workshop.cells, reservations);
  if (workshop.free === 0) for (const step of firstSteps) {
    const after = workshop.cells.map(cell => {
      if (cell === step.source) return { ...cell, piece:null };
      if (cell === step.target) return { ...cell, piece:{ ...cell.piece, id:step.nextId } };
      return cell;
    });
    const [second] = candidates(after, workshopReservations(orders, after, policy?.continuedReservation));
    if (second) return [step, second];
  }
  return firstSteps.slice(0, 1);
}

export function planWorkshopSupplies(workshop, catalog, orders, reservations, { take, now, needs, rewardSpacePolicy }) {
  const { free } = workshop;
  if (workshop.chestCount && free === null) return { reason:'工坊棋盘空位待同步' };
  if (workshop.chestCount && free >= 2 && catalog.pieces.has(workshop.newestPieceCfgId)) {
    return { next:{ kind:'takeRewards', pieceId:workshop.newestPieceCfgId } };
  }
  const resources = new Map();
  for (const def of catalog.pieces.values()) {
    const reward = workshopResource(def);
    if (reward) resources.set(def.pieceId, { def, reward });
  }
  if (workshop.chestCount && free < 2) {
    let denied = false;
    const policy = rewardSpacePolicy && { ...rewardSpacePolicy, allows(kind) {
      const allowed = rewardSpacePolicy.allows(kind);
      denied ||= !allowed;
      return allowed;
    } };
    const planned = planRewardSpace(workshop, catalog, orders, reservations, resources, policy);
    const [first] = planned;
    // 满盘时先证明下一步仍可执行。手动预览仍只提示普通棋子的配对。
    const canStart = first && (rewardSpacePolicy ? free === 1 || planned.length === 2 : first.kind !== 'mergeForSpace');
    if (!canStart && denied) {
      const clearance = planRewardSpace(workshop, catalog, orders, reservations, resources,
        { continuedReservation:rewardSpacePolicy.continuedReservation });
      return { clearance, reason:'奖励区腾位的自动授权或协议不满足' };
    }
    return { clearance:planned, next:canStart ? first : undefined };
  }

  const freeCells = availableCells(workshop.cells, reservations, -1);
  const warehouseNeeded = new Map();
  for (const order of orders) for (const item of order.requirements) {
    const missing = Math.max(0, item.count - (reservations.get(order.slot)?.get(item.id) ?? 0));
    if (missing) warehouseNeeded.set(item.id, (warehouseNeeded.get(item.id) ?? 0) + missing);
  }
  const board = freeCells.filter(row => resources.has(row.piece.id));
  const stored = take ? workshop.warehouse.filter(piece => {
    const held = warehouseNeeded.get(piece.id) ?? 0;
    if (held) warehouseNeeded.set(piece.id, held - 1);
    return !held && resources.has(piece.id);
  }) : [];
  const use = row => ({ kind:'useSupplies', source:row, reward:resources.get(row.piece.id).reward });
  const highest = board.find(row => !resources.get(row.piece.id).def.nextId);
  if (highest) return { next:use(highest) };

  // Preserve the value gain from a legal pair before using lower-grade pieces.
  for (const { def, reward } of [...resources.values()].sort((a,b)=>b.def.level-a.def.level)) {
    if (!resourceMerge(def, reward, resources)) continue;
    const pair = board.filter(row => row.piece.id === def.pieceId);
    if (pair.length >= 2) return { next:{ kind:'mergeSupplies', source:pair[0], target:pair[1], nextId:def.nextId } };
    const inStorage = stored.filter(row => row.id === def.pieceId);
    if (inStorage.length && pair.length + inStorage.length >= 2 && free >= 2 - pair.length) {
      return { next:{ kind:'takeWarehouse', piece:inStorage[0] } };
    }
  }

  const relief = board.filter(row => needs[resources.get(row.piece.id).reward.resource] > 0);
  if (relief.length) {
    relief.sort((a,b) => {
      const left = resources.get(a.piece.id).reward, right = resources.get(b.piece.id).reward;
      const fitsLeft = left.amount >= needs[left.resource], fitsRight = right.amount >= needs[right.resource];
      return Number(fitsRight) - Number(fitsLeft) || (fitsLeft ? left.amount - right.amount : right.amount - left.amount);
    });
    return { next:use(relief[0]) };
  }
  if (!free && board.length) {
    const room = [...board].sort((a,b)=>resources.get(b.piece.id).reward.amount-resources.get(a.piece.id).reward.amount)[0];
    return { next:use(room) };
  }
  if (free) {
    const wanted = stored.find(row => {
      const {def,reward} = resources.get(row.id);
      return !def.nextId || needs[reward.resource] > 0;
    });
    if (wanted) return { next:{ kind:'takeWarehouse', piece:wanted } };
    for (const source of freeCells) {
      if (catalog.pieces.get(source.piece.id)?.type !== '生产器') continue;
      const matching = catalog.producers.filter(row=>row.produceid===source.piece.id);
      const [rule] = matching;
      if (matching.length !== 1 || rule.cost !== 0 || !positive(rule.count) || !count(rule.cd)
        || !positive(source.piece.produceLeft) || !count(source.piece.produceCdTs) || source.piece.produceCdTs > now) continue;
      const prizes = catalog.drops.filter(row=>row.libId === rule.libId && row.weight !== 0);
      if (prizes.length && prizes.every(row=>positive(row.weight)&&resources.has(row.pieceId))) {
        return { next:{ kind:'openSupplies', source, finite:true, cooldown:rule.cd, outputs:prizes.map(row=>row.pieceId) } };
      }
    }
  }
  return workshop.chestCount ? { reason:'奖励区下一件物品待同步' } : {};
}

export function confirmsWorkshopResource(expected, workshop, balance) {
  if (!workshop || workshop.cells.length !== expected.board.length || expected.receiptValid === false) return false;
  const received = balance - expected.balanceBefore;
  if (expected.receiptValid === true ? received < expected.reward.amount : received !== expected.reward.amount) return false;
  const byCell = new Map(workshop.cells.map(row => [row.cellId,row]));
  const matched = expected.board.every(row => {
    const current = byCell.get(row.cellId);
    return current?.state === row.state && (row.cellId === expected.source ? !current.piece
      : JSON.stringify(identity(current.piece)) === JSON.stringify(identity(row.piece)));
  });
  return matched && JSON.stringify(workshop.warehouse.map(identity)) === JSON.stringify(expected.storage.map(identity));
}
