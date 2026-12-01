import { exactAutomationId } from './automation-policy.mjs';

export function visibleMerchantArrivals(state, actor, now) {
  const self = exactAutomationId(actor?.playerId), guild = exactAutomationId(actor?.guildId);
  if (!self || !guild || !Array.isArray(state?.worldCargo)) return [];
  const guildIdx = Number(BigInt(guild) % 1000n);
  if (!guildIdx) return [];
  const found = new Map();
  for (const row of state.worldCargo) {
    const id = exactAutomationId(row?.playerId), voyage = row?.cargo;
    if (!id || id === self || row.guildIdx !== guildIdx || !voyage || !(voyage.cityId > 0)
      || !(voyage.moveToCityId > 0) || voyage.moveToCityId === voyage.cityId
      || !(voyage.moveStartTime > 0 && voyage.moveStartTime <= now && voyage.moveEndTime > now)) continue;
    const old = found.get(id);
    if (!old || voyage.moveStartTime > old.moveStartTime ||
      voyage.moveStartTime === old.moveStartTime && voyage.moveEndTime < old.moveEndTime) found.set(id,voyage);
  }
  return [...found.values()];
}

export function merchantPortPressure(config, arrivals, city, by) {
  const ships = config?.tables?.TradeShipCfg?.data ?? [];
  const largest = Math.max(0, ...ships.map(ship => Number.isSafeInteger(ship.capacity) ? ship.capacity : 0));
  return arrivals.filter(row => row.moveToCityId === city && row.moveEndTime <= by)
    .reduce((sum,row) => sum + (ships.find(ship => ship.lv === row.cargoLv)?.capacity || largest),0);
}
