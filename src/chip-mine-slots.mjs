export function validateMineSlots(detail, personal, summary = null) {
  const raw = detail?.occupiedPositions;
  if (!Array.isArray(raw)) return { reason:'矿位明细未完整返回' };
  if (personal) {
    // 初等矿的总占用数是矿区统计，本人矿位按明细顺序分配。
    const occupiedPositions = raw.filter(row => row?.player);
    if (occupiedPositions.length > 3) return { reason:`本人矿位明细有 ${occupiedPositions.length} 条，超过 3 个矿位` };
    return { capacity:3, slotIndexes:[0,1,2], numberingVerified:true, occupancyComplete:true,
      occupiedPositions:occupiedPositions.map((row,index)=>({...row,index,displayIndex:index})) };
  }

  const capacity = detail.positionNum, count = detail.occupiedNum;
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 100) return { reason:'公共矿容量未确认' };
  const indexes = new Set(), occupiedPositions = [];
  for (const row of raw) {
    const index = row?.index;
    if (!Number.isSafeInteger(index) || index < 0 || index > 2147483647 || !Object.hasOwn(row, 'index')) continue;
    if (indexes.has(index)) return { reason:`公共矿位索引 ${index} 重复` };
    indexes.add(index);
    if (row.player && typeof row.player === 'object' && !Array.isArray(row.player)) occupiedPositions.push(row);
  }
  if (occupiedPositions.length > capacity) return { reason:`公共矿占位明细超过容量 ${capacity}` };

  let vacancyReason = '';
  if (summary && summary.positionNum !== capacity)
    vacancyReason = `公共矿容量不一致，列表 ${summary.positionNum??'未返回'}，详情 ${capacity}`;
  else if (summary && (!Number.isSafeInteger(summary.occupiedNum) || summary.occupiedNum < 0))
    vacancyReason = '公共矿区列表的占用数未确认';
  else if (raw.length !== occupiedPositions.length) vacancyReason = '部分公共矿位索引或占领者未同步';
  else if (!Number.isSafeInteger(count) || count < 0) vacancyReason = '公共矿占用数未确认';
  else if (count !== occupiedPositions.length) vacancyReason = `公共矿占用数为 ${count}，矿位明细有 ${occupiedPositions.length} 条占用`;
  const occupancyComplete = !vacancyReason;

  // 只用明确的边界编号判断零基或一基。中间号和稀疏号只用于已确认占位。
  const known = new Set(occupiedPositions.map(row => row.index));
  const base = known.has(0) && [...known].every(index => index < capacity) ? 0
    : known.has(capacity) && [...known].every(index => index >= 1 && index <= capacity) ? 1 : null;
  const slots = Array.from({length:capacity}, (_, offset) => base === null ? null : offset + base);
  const positions = occupiedPositions.sort((a,b) => a.index - b.index).map((row, offset) => {
    const displayIndex = base === null ? offset : row.index - base;
    slots[displayIndex] = row.index;
    return { ...row, displayIndex };
  });
  if (!vacancyReason && base === null && positions.length < capacity) vacancyReason = '公共矿空位编号未同步';
  return { capacity, slotIndexes:slots, occupiedPositions:positions, numberingVerified:base !== null, occupancyComplete, vacancyReason };
}

export function mineObservedFleets(mines) {
  const counts = new Map();
  for (const mine of mines) for (const id of mine.ownSlots.keys()) counts.set(id, (counts.get(id) ?? 0) + 1);
  return new Set([...counts].filter(([, count]) => count === 1).map(([id]) => id));
}

export const sailingToMine = (fleet, grid) => fleet?.state === 2 && fleet.targetGridIdx === grid &&
  !fleet.targetCityId && !fleet.treasureLootUid;

export function mineSlotReservations(records, { world, playerId, fleets, observedFleets }) {
  if (!world || !playerId) return [];
  const reserved = [];
  for (const record of Object.values(records ?? {})) {
    const order = record.details, index = order?.index ?? order?.expected?.index;
    if (record.expired || order?.world !== world || order.player !== playerId || order.active === false ||
        !['chipMine','chipMineCombat'].includes(order.kind) || ['won','lost'].includes(order.outcome) ||
        !Number.isSafeInteger(order.grid) || order.grid < 1 || !Number.isSafeInteger(index) || index < 0 ||
        !/^[1-9]\d*远征船$/.test(order.buildingId ?? '') || observedFleets.has(order.buildingId)) continue;
    const matching = fleets.filter(fleet => fleet.buildingId === order.buildingId);
    const fleet = matching.length === 1 ? matching[0] : null;
    if (record.confirmed && fleet) {
      const onRoute = sailingToMine(fleet, order.grid) &&
        (order.outboundStartTs == null || fleet.moveStartTs === order.outboundStartTs);
      const awaitingSlot = [3,5].includes(fleet.state) && fleet.curGridIdx === order.grid && !fleet.treasureLootUid;
      if (!onRoute && !awaitingSlot) continue;
    }
    reserved.push({ grid:order.grid, index, fleetId:order.buildingId, kind:order.kind, pending:!record.confirmed || !fleet });
  }
  return reserved;
}
