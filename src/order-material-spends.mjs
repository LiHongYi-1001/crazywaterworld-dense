const baseKinds = ['baseSpend', 'farmPlant', 'museumStart'];
export const orderSpendKind = 'activityOrderSpend';

// 旧英雄订单只有 scope 和 expected.costs。按角色前缀还原耗料，不修改历史凭据。
export function materialSpendRecords(readKeys, worldId, playerId, {ordersOnly=false}={}) {
  const heroPrefix = 'hero-raid-auto:'+worldId+':'+playerId+':';
  const weekPrefix = 'week-merchant:'+worldId+':'+playerId+':';
  const kinds = ordersOnly ? [] : baseKinds;
  const records = readKeys({kinds, prefixes:[heroPrefix,weekPrefix], unconfirmedOnly:true});
  const result = [];
  for (const [key, record] of Object.entries(records)) {
    if (record.confirmed || record.details?.orderHoldReleased) continue;
    const d = record.details;
    if (d?.worldId===worldId && d.playerId===playerId && (d.kind===orderSpendKind || kinds.includes(d.kind))) {
      result.push([key,record]);
    } else if (key.startsWith(heroPrefix) && d?.scope?.startsWith(heroPrefix) && d.expected?.kind==='order') {
      const materials=d.expected.costs?.map(item=>item.id);
      if (materials?.length) result.push([key,{...record,details:{...d,worldId,playerId,kind:orderSpendKind,materials}}]);
    }
  }
  return result;
}

export function orderSpendDetails(worldId, playerId, costs) {
  return {kind:orderSpendKind, worldId, playerId, materials:costs.map(item=>item.id), quotedItems:costs.map(({id,num})=>({id,count:num}))};
}

// 与新增用量凭据共用一次账本写事务，两个消费方即使同时完成预览也只能有一方登记。
export function checkOrderSpendConflict(details, readKeys) {
  if (!details?.materials?.length || !(details.kind===orderSpendKind || baseKinds.includes(details.kind))) return;
  const pending=materialSpendRecords(readKeys,details.worldId,details.playerId,{ordersOnly:details.kind!==orderSpendKind});
  for (const [,record] of pending) {
    const item=record.details.materials.find(id=>details.materials.includes(id));
    if (item) throw Error(item+' 有前次材料消耗待确认，暂缓相关消费');
  }
}
