import { limitOrUnlimited } from './configured-limits.mjs';
import {read,table,clock,dayOf,natural,positive,digest,waiting} from './activity-actions.mjs';
import {resourceReserve,exactAutomationId} from './automation-policy.mjs';
import {readInventoryReservations} from './inventory-reservations.mjs';
import {activityTaskEnabled} from './activity-automation.mjs';
import {orderSpendDetails} from './order-material-spends.mjs';
import {pendingRadarMaterials,radarStockVersion} from './radar-materials.mjs';
import {observeMaterials} from './observed-materials.mjs';

import {merchantOrderScope, pendingWeekOrders, merchantOrderAdvanced, sameRewardIds, checkOrderMaterials} from './order-material-check.mjs';
export async function readWeekMerchant(client,config,settings,{player,ledger,persist=false}={}){
 if(!activityTaskEnabled(settings,'weekMerchant.enabled'))return{actions:[],notes:['不差钱商人自动挂机总开关已关闭']};
 const version=radarStockVersion(client);
 const p=settings.weekMerchant,time=clock(client),calendar=await read(client,'WeekInfo'),events=calendar.activityTime?.filter(r=>r.type===5&&r.startTime<=time&&time<r.endTime),notes=[],actions=[];
 if(events?.length!==1)return{actions,notes:['不差钱商人当前活动窗口未唯一确认']};
 const event=events[0],state=await read(client,'WeekOrderInfo'),tiers=table(config,'WeekOrderRwdCfg').filter(r=>r.periodId===event.period&&r.rwdId>0);
 if(!tiers.length||!Array.isArray(state.gotRwdId)||!Array.isArray(state.order)||typeof state.isGotFinal!=='boolean')throw Error('不差钱商人订单或奖励状态未完整返回');
 if(state.gotRwdId.some(v=>!tiers.some(t=>t.rwdId===v)))throw Error('订单奖励记录与本期配置不一致');
 const pending=pendingWeekOrders(ledger,player,event);
 if(pending.length)return{event,state,actions,notes:['本期有前次订单提交或领奖结果待核实'],pending};
 if(state.isGotFinal)return{event,state,actions,notes:['本期最终奖励已领取']};
 const complete=tiers.every(r=>state.gotRwdId.includes(r.rwdId));
 if(complete){if(p.claimReward)actions.push({kind:'claim',request:'WeekOrderGotFinalRequest',body:{},label:'不差钱商人最终奖励',costs:[]});else notes.push('本期订单已集齐，最终奖励开关关闭');return{event,state,actions,notes};}
 const materials=new Map();for(const row of state.order){if(typeof row.id!=='string'||!row.id||!positive(row.num))throw Error('商人订单材料或数量无效');materials.set(row.id,(materials.get(row.id)??0)+row.num);}if(!materials.size)throw Error('商人当前订单为空，保留现场');
 observeMaterials(client,'weekMerchant',materials.keys());
 const bag=await read(client,'AllItem');if(!Array.isArray(bag.items)||bag.items.some(r=>!natural(r.num)))throw Error('商人订单库存未完整返回');
 const stock=new Map();for(const row of bag.items)stock.set(row.itemId,(stock.get(row.itemId)??0)+row.num);
 const allocation=player?await readInventoryReservations(client,config,settings,player,ledger,'merchant',{replies:{AllItemRequest:bag}}):null;
 const {held}=await checkOrderMaterials(client,player,ledger,bag,{calendar,state,persist,inventoryAt:time});
 const items=[...materials].map(([id,num])=>({id,num,owned:stock.get(id)??0,keep:Math.max(p.keepStock,resourceReserve(settings,id)),
  available:allocation?allocation.reservations.available('merchant',id):stock.get(id)??0}));
 for(const row of items)if(p.blockedMaterials.includes(row.id)||p.allowedMaterials.length&&!p.allowedMaterials.includes(row.id))notes.push(row.id+' 未获订单交料授权');else if(row.owned-row.num<row.keep)notes.push(row.id+' 库存不足或需要保留');
 for(const row of items)if(row.available<row.num&&row.owned-row.num>=row.keep)notes.push(row.id+' 已按需求优先级预留，商人当前可用 '+row.available);
 for(const row of items)if(held.has(row.id))notes.push(row.id+' 有前次材料消耗待确认，暂缓交付');
 if(version!==radarStockVersion(client))notes.push('商人订单库存或需求已变化，等待重新核对');
 if(!p.enabled)notes.push('不差钱商人自动交单未开启');
 const used=ledger?.snapshot({includeFactoryTasks:false}).counters.weekMerchantOrders??0;
 if(!limitOrUnlimited(p.dailyLimit))notes.push('每日交单上限为0');
 else if(used>=limitOrUnlimited(p.dailyLimit))notes.push('今日整单提交次数已达上限（'+used+'/'+p.dailyLimit+'）');
 if(!notes.length)actions.push({kind:'submit',request:'FinishWeekOrderRequest',body:{},label:'提交不差钱商人当前整单',before:digest(state),costs:items.map(r=>({id:r.id,num:r.num}))});
 return{event,state,items,actions,notes,blockers:notes,version};
}
export async function serviceWeekMerchant(client,config,{player,getSettings,ledger,enabled,report}){
 const settings=getSettings(),p=settings.weekMerchant;if(!p?.enabled||!enabled()||!ledger)return;const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];if(actor.some(v=>!v))return;
 const plan=await readWeekMerchant(client,config,settings,{player,ledger,persist:true}),ctx={report,label:'不差钱商人'};if(!plan.event)return waiting(ctx,plan.notes.join('；'));
 const scope=merchantOrderScope(player,plan.event),day=dayOf(clock(client));
 for(const[key,r]of plan.pending??[]){const e=r.details.expected;
  if(e.kind==='claim'?plan.state.isGotFinal:merchantOrderAdvanced(e,plan.state.gotRwdId)){ledger.resolveKey(key,true,undefined,{expectedRecordId:r.id});return waiting(ctx,'已核实前次订单进度');}
  if(e.kind==='submit'&&!r.details.materials&&sameRewardIds(e.got,plan.state.gotRwdId)&&plan.state.order.length&&plan.state.order.every(row=>typeof row.id==='string'&&row.id&&positive(row.num))){
   ledger.updateKeyDetails(key,{...r.details,...orderSpendDetails(...actor,plan.state.order)},{expectedActivePendingId:r.id});
  }
  return waiting(ctx,'前次订单提交或领奖结果待核实，暂停新交单');
 }
 const action=plan.actions[0];if(!action)return waiting(ctx,plan.notes.join('；'));
 const allowed=()=>enabled()&&client.connected&&getSettings()===settings&&getSettings().weekMerchant===p&&p.enabled&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':')&&dayOf(clock(client))===day&&plan.event.startTime<=clock(client)&&clock(client)<plan.event.endTime;
 const fresh=await readWeekMerchant(client,config,settings,{player,ledger,persist:true});if(!allowed()||!fresh.actions.length||digest(fresh.event)!==digest(plan.event)||digest(fresh.actions[0])!==digest(action))return waiting(ctx,'商人订单、库存或活动窗口已变化');
 const key=scope+':'+digest([action,plan.state.gotRwdId,day,ledger.snapshot().counters.weekMerchantOrders??0]);if(ledger.hasKey(key))return waiting(ctx,'同一订单已处理，等待服务器新订单');let ticket;
 const spend=action.kind==='submit'?{...orderSpendDetails(...actor,action.costs),endTime:plan.event.endTime,request:action.request,label:action.label,origin:'挂机'}:{};
 try{ticket=ledger.reserve(action.kind==='submit'?{weekMerchantOrders:1}:{},action.kind==='submit'?{weekMerchantOrders:limitOrUnlimited(p.dailyLimit)}:{},{},{uniqueKey:key,details:{...spend,scope,expected:{kind:action.kind,got:plan.state.gotRwdId}}});}catch(error){return waiting(ctx,error.message);}
 const beforeSend=()=>{
  const held=action.kind==='submit'&&pendingRadarMaterials(ledger,player,key);
  if(!allowed()||held&&(fresh.version!==radarStockVersion(client)||action.costs.some(({id})=>held.has(id))))throw Object.assign(Error('商人订单设置、时段或材料占用已变化'),{notSent:true});
  return true;
 };
 try{
  let reply;if(action.kind==='submit')reply=await client.request(action.request,{},'FinishWeekOrderResponse',15000,{beforeSend});else await client.sendWatch(action.request,{},{window:600,beforeSend});
  const after=await read(client,'WeekOrderInfo');
  if(!allowed()||(action.kind==='submit'?(!positive(reply?.randomRwdId)||plan.state.gotRwdId.includes(reply.randomRwdId)
    ||!after.gotRwdId?.includes(reply.randomRwdId)||!merchantOrderAdvanced({got:plan.state.gotRwdId},after.gotRwdId)):after.isGotFinal!==true))throw Error('商人订单或最终奖励进度尚未确认');
  ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed'});
 }catch(error){const rejected=error.notSent||error.prompt&&error.request===action.request;if(rejected)ledger.cancel(ticket);report({label:action.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});}
}
