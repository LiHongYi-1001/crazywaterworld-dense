import { resourceReserve, pendingBaseMaterialSpends } from './automation-policy.mjs';
import { DEMAND_SOURCES } from './automation-settings.mjs';
import { readInventoryReservations } from './inventory-reservations.mjs';
import { productionSnapshotUpdate } from './production-snapshot.mjs';

const sourceNames = new Map(DEMAND_SOURCES);
const versions = new WeakMap();
const orderChanges = new Set(['FinishWeekOrderResponse','FinishWorkerOrderResponse','FillCargoShipResponse',
  'FinishGuildOrderResponse','MuseumStartExploreResponse','HeroRaidOrderResponse']);

export function radarStockVersion(client) {
  if (!versions.has(client)) {
    versions.set(client,0);
    const changed = () => versions.set(client,versions.get(client) + 1);
    client.on?.('message',({name}) => { if (productionSnapshotUpdate(name) || orderChanges.has(name)) changed(); });
    client.on?.('close',changed);
  }
  return versions.get(client);
}

export function pendingRadarMaterials(ledger,player,exceptKey) {
  return new Set(pendingBaseMaterialSpends(ledger,player).flatMap(([key,row]) => key===exceptKey ? [] : row.details.materials ?? []));
}

// 货仓和基地来自本轮雷达回读。高优需求缺失时仅暂停耗料目标。
export async function readRadarMaterialHolds(client,config,player,settings,ledger,protocol,events,replies) {
  const ids = new Set(events.filter(e=>e.state===1 && settings.radar.types.includes(e.fixed?'fixed':'refugee') && Array.isArray(e.refugee?.requirements))
    .flatMap(e=>e.refugee.requirements.map(row=>row?.id)));
  if (!ids.size) return {};
  try {
    const priority = settings.factory?.demandPriority;
    if (!Array.isArray(priority)) throw Error('材料需求优先级未同步');
    const position = priority.indexOf('refugee');
    const higher = position < 0 ? priority : priority.slice(0,position);
    if ((position < 0 || higher.includes('resident')) && !Array.isArray(replies.OnWaterRequest.workerOrder)) throw Error('居民订单预留未同步');
    const allocation = higher.length ? await readInventoryReservations(client,config,settings,player,ledger,'refugee',{replies,protocol}) : null;
    const reservations = allocation?.reservations;
    if (higher.length && !reservations) throw Error('难民情报材料预留未同步');
    const materialHolds = new Map();
    for (const id of ids) {
      const keep = resourceReserve(settings,id), owners = keep ? ['库存保留 '+keep] : [];
      const quantity = reservations ? Math.max(keep,allocation.survey.have(id) - reservations.available('refugee',id)) : keep;
      if (reservations) for (const [owner,items] of reservations.bySource) {
        if (owner==='refugee' || reservations.rank(owner)>reservations.rank('refugee')) continue;
        const held = (items.get(id)??0) + (reservations.inputHolds.get(owner)?.get(id)??0);
        if (held) owners.push((sourceNames.get(owner)??owner)+'预留 '+held);
      }
      materialHolds.set(id,{quantity,owners});
    }
    return {materialHolds,pendingMaterials:pendingRadarMaterials(ledger,player)};
  } catch (error) { return {materialReason:error.message || '材料预留尚未完整同步'}; }
}

export function radarMaterialDecision(snapshot,event,stock,settings) {
  const costs = new Map();
  if (event.refugee && !Array.isArray(event.refugee.requirements)) return {reason:'难民情报材料清单未同步'};
  for (const row of event.refugee?.requirements ?? []) {
    if (!settings.radar.allowMaterials) return {reason:'未允许交付难民情报材料'};
    if (!row || typeof row.id!=='string' || !row.id || row.id==='RUBY' || !Number.isSafeInteger(row.num) || row.num<=0)
      return {reason:'难民情报材料或数量无法确认'};
    const total = (costs.get(row.id)??0) + row.num;
    if (!Number.isSafeInteger(total)) return {reason:'难民情报材料数量无法确认'};
    costs.set(row.id,total);
  }
  const requirements = Array.from(costs,([id,num])=>({id,num}));
  for (const {id,num} of requirements) {
    if (snapshot.materialReason) return {reason:id+' · '+snapshot.materialReason};
    if (!snapshot.materialCurrent?.()) return {reason:id+' · 材料或预留状态未同步，等待重新核对'};
    if (snapshot.pendingMaterials?.has(id)) return {reason:id+'有前次材料消耗待确认'};
    const hold = snapshot.materialHolds?.get(id), amount = stock.get(id)??0;
    if (!hold || !Number.isSafeInteger(amount) || amount<0) return {reason:id+' 库存或预留未同步'};
    const available = Math.max(0,amount-hold.quantity);
    if (available<num) return {reason:id+'需 '+num+'，可用 '+available+(hold.owners.length?' · '+hold.owners.join('、'):'')};
  }
  return {requirements};
}
