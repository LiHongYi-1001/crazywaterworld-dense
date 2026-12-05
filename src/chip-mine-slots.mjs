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
  let outsideIndex;
  for (const row of raw) {
    const index = row?.index;
    if (!Number.isSafeInteger(index) || !Object.hasOwn(row, 'index')) continue;
    if (index < 0 || index > 2147483647) { outsideIndex ??= index; continue; }
    if (indexes.has(index)) return { reason:`公共矿位索引 ${index} 重复` };
    indexes.add(index);
    if (index >= capacity) outsideIndex ??= index;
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
  else if (outsideIndex !== undefined) vacancyReason = `公共矿位索引 ${outsideIndex} 越界，有效范围 0–${capacity - 1}`;
  const occupancyComplete = !vacancyReason;

  // 游戏客户端按 0 到容量减 1 排公共矿位，不需要占位者占住边界。
  // 越界时只展示原始占位，供核对已知舰队和撤回，不据此派遣或抢占。
  const numberingVerified = outsideIndex === undefined;
  const slots = Array.from({length:capacity}, (_, index) => numberingVerified ? index : null);
  const positions = occupiedPositions.sort((a,b) => a.index - b.index).map((row, offset) => {
    const displayIndex = numberingVerified ? row.index : offset;
    if (!numberingVerified) slots[displayIndex] = row.index;
    return { ...row, displayIndex };
  });
  return { capacity, slotIndexes:slots, occupiedPositions:positions, numberingVerified, occupancyComplete, vacancyReason };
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
