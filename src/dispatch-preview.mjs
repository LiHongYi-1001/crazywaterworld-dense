import { fleetRecordReason, dispatchReservationReason, readFleetOccupancyRecords } from './fleet-availability.mjs';
import { radarMaterialDecision } from './radar-materials.mjs';
import { planRadarRewards, readRadarRewardRecords } from './radar-rewards.mjs';
import { radarDispatchKey, radarDispatchRetryable, radarAvailableStock } from './fleet-settlement.mjs';

export function pendingPetrol(ledger) {
 const counters=ledger.pendingCounters();
 return ['radarPetrol','piratePetrol','treasurePetrol','cityWarPetrol','worldBossPetrol','chipMinePetrol','limitedBossPetrol','resourceFieldPetrol'].reduce((n,k)=>n+(counters[k]??0),0);
}
export function planRadarPreview(snapshot, settings, ledger, client, {cityReservedFleetIds=null,radarEntitlement=null}={}) {
 const p=settings.radar, notes=[],actions=[];
 let fuel=snapshot.fuel-pendingPetrol(ledger),used=ledger.snapshot({includeFactoryTasks:false}).counters.radarPetrol??0;
 const records=readFleetOccupancyRecords(ledger,snapshot.world,snapshot.fleets.map(fleet=>fleet.buildingId)),
   stock=radarAvailableStock(snapshot.stock,ledger.keyRecords({kinds:['radarSend'],omitClosedKinds:['radarSend']}),snapshot.world);
 const names=snapshot.events.filter(event=>event.state===1).map(event=>radarDispatchKey(snapshot.world,event));
 const previousEvents=p.enabled&&names.length?ledger.keyRecords({names}):{};
 const fleets=snapshot.fleets.map(f=>({...f,reason:fleetRecordReason(records,f.buildingId,snapshot.world)||(cityReservedFleetIds?.includes(f.buildingId)?'城战时段预留':dispatchReservationReason(client,settings,'radar',f.buildingId,{ignoreOwners:cityReservedFleetIds===null?[]:['cityWar']}))||
  (!p.fleetIds.includes(f.buildingId)?'未选择':f.state!==1||f.curGridIdx||f.treasureLootUid||f.chipWar?.rewardTs?'舰队已有任务':!Number.isSafeInteger(f.maxDura)||f.maxDura<=0||f.durability<=0||f.durability<f.maxDura*p.minDurabilityPercent/100?'耐久不足或未同步':!snapshot.buildings.some(b=>b.buildingId===f.buildingId&&b.level>0&&b.fleet?.formation?.heroPositions?.some(x=>x.heroId))?'缺少编队':'')}));
 if(!p.enabled)notes.push('联盟情报自动处理未开启');
 if(p.enabled){
  const claims=planRadarRewards(client,snapshot,readRadarRewardRecords(ledger,snapshot),radarEntitlement??{});
  if(claims.note)notes.push(claims.note);
  if(claims.batch.length)actions.push({kind:'radarBatchClaim',label:'一键领取 '+claims.batch.length+' 项情报奖励',costs:[]});
  for(const event of claims.items)actions.push({kind:'radarClaim',label:event.name
   ? '领取「'+event.name+'」奖励' : '领取已完成情报 '+event.eventId,costs:[]});
 }
 const idle=fleets.filter(f=>!f.reason);
 for(const e of snapshot.events){
  if(e.state!==1||!p.enabled||!p.types.includes(e.fixed?'fixed':e.pirate?'pirate':e.refugee?'refugee':e.collectRes?'collect':'spy'))continue;
  const name=e.name || '情报 '+e.eventId;
  const previous=previousEvents[radarDispatchKey(snapshot.world,e)];
  let reason=previous&&!radarDispatchRetryable(e,previous)?'前次请求已记录，等待核对':!idle.length?'没有空闲且符合条件的舰队':fuel-snapshot.cost<p.petrolReserve?'汽油库存低于保留量':p.dailyPetrolLimit>0&&used+snapshot.cost>p.dailyPetrolLimit?'每日情报预算不足':'';
  const {requirements:materials,reason:materialReason}=radarMaterialDecision(snapshot,e,stock,settings);
  reason||=materialReason;
  if(reason){notes.push(name+'：'+reason);continue;}
  const fleet=idle.shift();fuel-=snapshot.cost;used+=snapshot.cost;
  for(const item of materials)stock.set(item.id,(stock.get(item.id)??0)-item.num);
  actions.push({kind:'radarSend',label:fleet.buildingId+' → '+name,costs:[{id:'汽油',num:snapshot.cost},...materials]});
 }
 if(!actions.length&&!notes.length)notes.push('当前没有可执行的情报');
 return{actions,notes,fleets};
}
