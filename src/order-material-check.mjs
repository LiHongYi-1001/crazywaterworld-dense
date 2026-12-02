import {createHash} from 'node:crypto';
import {clock,read,positive,natural} from './activity-actions.mjs';
import {exactAutomationId,pendingBaseMaterialSpends} from './automation-policy.mjs';
import {materialSpendRecords,orderSpendKind} from './order-material-spends.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const weekOrderKey = (event, got, needs) => hash([event.period,event.startTime,event.endTime,got,[...needs]]);
export const manualWeekKey = (action,key,item) => 'week-order:'+hash([action,key,item]);
export const merchantOrderScope = (player,event) => 'week-merchant:'+exactAutomationId(player.worldId)+':'+exactAutomationId(player.playerId)+':'+event.period+':'+event.startTime;
export const merchantOrderAdvanced = (expected,got) => Array.isArray(expected?.got)&&Array.isArray(got)&&got.length>expected.got.length&&expected.got.every(id=>got.includes(id));
export const sameRewardIds = (a,b) => Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every(id=>b.includes(id));

export function pendingWeekOrders(ledger,player,event) {
 if(!ledger||!player)return [];
 const scope=merchantOrderScope(player,event);
 return Object.entries(ledger.keyRecords({prefixes:[scope+':'],unconfirmedOnly:true})).filter(([,r])=>!r.confirmed&&!r.details?.orderHoldReleased&&r.details?.scope===scope);
}

function activeWeekOrder(calendar, at) {
 if(!Array.isArray(calendar.activityTime))throw Error('旧周订单期次待核对');
 const weeks=calendar.activityTime.filter(e=>e.type===5);
 if(weeks.some(e=>!positive(e.period)||!positive(e.startTime)||!positive(e.endTime)||e.startTime>=e.endTime))throw Error('周订单期次或开放时间未完整同步');
 const open=weeks.filter(e=>e.startTime<=at&&at<e.endTime);
 if(open.length>1)throw Error('周订单期次未唯一确认');
 return open[0];
}

function heroOrderEnded(client, expected, at) {
 if(!positive(expected.raidId)||!positive(expected.start)||!positive(expected.end)||expected.end<=expected.start||at<expected.end)return false;
 const matches=client.heroRaids?.filter(raid=>raid.raidId===expected.raidId),current=matches?.length===1?matches[0]:null;
 return (current?.startTime>expected.start&&current.startTime<=at&&at<current.finishTime)
   || (client.heroRaidsSyncedAt>=expected.end&&Array.isArray(matches)&&(matches.length===0||current?.finishTime===expected.end&&current.startTime===expected.start));
}

// 即使活动挂机已关闭，材料消费者也能凭换期和新库存解占。仅移除占用，保留原疑单。
export async function reviewEndedOrderHolds(client,player,ledger,{
 pending,materialIds,persist=false,enabled=()=>true,at=clock(client),calendar,bag
}={}) {
 const released=new Set();
 const worldId=exactAutomationId(player?.worldId),playerId=exactAutomationId(player?.playerId);
 if(!ledger?.keyRecords||!worldId||!playerId||!enabled()||client.connected===false)return released;
 const epoch=client.connectionEpoch,weekPrefix='week-merchant:'+worldId+':'+playerId+':';
 pending??=materialSpendRecords(s=>ledger.keyRecords(s),worldId,playerId,{ordersOnly:true});
 const candidates=pending.filter(([key,{details:d}])=>d.kind===orderSpendKind &&
   (!materialIds||d.materials.some(id=>materialIds.has(id))) &&
   (d.expected?.kind==='order'&&heroOrderEnded(client,d.expected,at)
    || d.expected?.kind==='submit'&&d.scope?.startsWith(weekPrefix)&&key.startsWith(d.scope+':')&&(!d.endTime||d.endTime<=at)));
 if(!candidates.length)return released;
 let active,weekKnown=false;
 if(candidates.some(([,r])=>r.details.expected.kind==='submit')){
  try{active=activeWeekOrder(calendar??await read(client,'WeekInfo'),at);weekKnown=true;}
  catch(error){if(!candidates.some(([,r])=>r.details.expected.kind==='order'))throw error;}
 }
 const ended=candidates.filter(([,r])=>{
  const d=r.details;
  if(d.expected.kind==='order')return heroOrderEnded(client,d.expected,at);
  const start=Number(d.scope?.split(':').at(-1));
  return weekKnown && positive(start) && (active ? active.startTime>start : positive(d.endTime)&&d.endTime>start&&d.endTime<=at);
 });
 if(!ended.length)return released;
 bag??=await read(client,'AllItem');
 if(!Array.isArray(bag?.items)||bag.items.some(r=>!r?.itemId||typeof r.itemId!=='string'||!natural(r.num)))throw Error('订单材料库存未完整同步');
 if(!enabled()||client.connected===false||client.connectionEpoch!==epoch||worldId!==exactAutomationId(player.worldId)||playerId!==exactAutomationId(player.playerId))
  throw Error('角色连接已变化，保留旧订单占用');
 for(const [key,r] of ended){
  if(r.details.expected.kind==='order'&&!heroOrderEnded(client,r.details.expected,at))continue;
  if(persist&&!ledger.updateKeyDetails(key,{...r.details,orderHoldReleased:true},{expectedActivePendingId:r.id})){
   const latest=ledger.keyRecord(key);
   if(latest?.confirmed===false&&!latest.details?.orderHoldReleased)throw Error('旧订单占用发生变化，等待复核');
  }
  released.add(key);
 }
 return released;
}

// 读取失败保持原有占用。仅有已到期的相关疑单时才补读游戏状态。
export async function currentBaseMaterialSpends(client,player,ledger,options={}) {
 const pending=pendingBaseMaterialSpends(ledger,player);
 try{
  const released=await reviewEndedOrderHolds(client,player,ledger,{...options,pending});
  if(released.size)return pending.filter(([key])=>!released.has(key));
 }catch{ /* 新期或库存尚未确认，下轮重试。 */ }
 return pending;
}

export async function checkOrderMaterials(client,player,ledger,bag,{calendar,state,persist=false,inventoryAt,settledKeys}={}) {
 const held=new Set();
 if(!ledger||!player)return {held,released:new Set()};
 if(!Array.isArray(bag?.items)||bag.items.some(r=>typeof r.itemId!=='string'||!natural(r.num)))throw Error('订单材料库存未完整同步');
 const epoch=client.connectionEpoch,at=inventoryAt??clock(client),worldId=exactAutomationId(player.worldId),playerId=exactAutomationId(player.playerId);
 if(!worldId||!playerId)throw Error('订单角色身份未确认');
 const actor=worldId+':'+playerId,weekPrefix='week-merchant:'+actor+':';
 const orders=Object.entries(ledger.keyRecords({prefixes:[weekPrefix,'week-order:'],unconfirmedOnly:true}));
 const legacyManual=orders.filter(([key,r])=>!r.confirmed&&key.startsWith('week-order:')).map(([key])=>key);
 const weekRows=orders.filter(([key,r])=>key.startsWith(weekPrefix)&&!r.confirmed&&!r.details?.orderHoldReleased&&r.details?.expected?.kind==='submit');
 let active;
 if(weekRows.length||legacyManual.length){
  calendar??=await read(client,'WeekInfo');
  active=activeWeekOrder(calendar,at);
 }
 const pending=pendingBaseMaterialSpends(ledger,player).filter(([key])=>!settledKeys?.has(key));
 const released=await reviewEndedOrderHolds(client,player,ledger,{pending,at,bag,calendar,persist,
  enabled:()=>client.connectionEpoch===epoch&&worldId===exactAutomationId(player.worldId)&&playerId===exactAutomationId(player.playerId)});
 for(const [key,r] of pending){
  if(!released.has(key))for(const id of r.details.materials)held.add(id);
 }
 // 旧自动周单缺少物料名；旧手动单只有哈希。同一期同张单才占用实际材料。
 if(active){
  const legacy=weekRows.filter(([,r])=>r.details.scope===merchantOrderScope(player,active)&&!r.details.materials);
  if(legacy.length||legacyManual.length){
   state??=await read(client,'WeekOrderInfo');
   if(!Array.isArray(state.gotRwdId)||typeof state.isGotFinal!=='boolean')throw Error('旧周订单进度待核对');
   const unresolved=legacy.filter(([,r])=>!merchantOrderAdvanced(r.details.expected,state.gotRwdId));
   if(!state.isGotFinal&&(unresolved.length||legacyManual.length)){
    if(!Array.isArray(state.order)||state.order.some(row=>!row.id||!positive(row.num))
      ||unresolved.some(([,r])=>!sameRewardIds(r.details.expected.got,state.gotRwdId)))throw Error('旧周订单材料尚无法核对');
    const needs=new Map();for(const row of state.order)needs.set(row.id,(needs.get(row.id)??0)+row.num);
    const key=manualWeekKey('submit',weekOrderKey(active,state.gotRwdId,needs),null);
    if(unresolved.length||legacyManual.includes(key))for(const id of needs.keys())held.add(id);
   }
  }
 }
 return {held,released};
}
