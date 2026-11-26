export function minePositions(occupied, personal) {
  const positions = occupied.filter(row => row?.player);
  return personal ? positions.map((row, index) => ({ ...row, index })) : positions;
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
