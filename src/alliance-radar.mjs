import { radarEvents, radarKey, radarDispatchKey, radarDispatchRetryable, radarDispatchConfirmed, radarAvailableStock, settleFleetSnapshot, recordsInWorld } from './fleet-settlement.mjs';
export { radarDispatchConfirmed } from './fleet-settlement.mjs';
import { fleetRecordReason, miningFleetCanYield, readFleetOccupancyRecords, recordDispatchDemand } from './fleet-availability.mjs';
import { runRadarRewards } from './radar-rewards.mjs';
import { normalize } from './worlds.mjs';
import { exactAutomationId, automationWireId } from './automation-policy.mjs';
import { pendingRadarMaterials, radarMaterialDecision, radarStockVersion, readRadarMaterialHolds } from './radar-materials.mjs';
import { radarEventName } from './radar-display.mjs';
const nowOf=c=>Math.floor((Date.now()+(c.serverClockOffsetMs||0))/1000);
const valid=(n,min=0)=>Number.isSafeInteger(n)&&n>=min;
const busy=new WeakSet();
export async function readAllianceRadar(client,config,player,{settings,ledger,protocol}={}){
 const world=exactAutomationId(player?.worldId),guild=exactAutomationId(player?.guildId);
 const playerId=exactAutomationId(player?.playerId),epoch=client.connectionEpoch;
 const required=config.tables.ModuleOpenCfg?.data?.find(r=>r.moduleId==='联盟情报')?.playerLevel;
 if(!world||!guild||!required||player.level<required)throw Error('联盟情报尚未开放或未加入联盟');
 const checkMaterials=settings?.radar.enabled && settings.radar.fleetIds.length && settings.radar.allowMaterials &&
  settings.radar.types.some(type=>type==='refugee' || type==='fixed');
 const version=checkMaterials ? radarStockVersion(client) : null;
 const [reply,own,water,rawBag,merge]=await Promise.all([
  client.request('RadarInfoRequest',{},'RadarInfoResponse'),client.request('MyFleetsRequest',{},'MyFleetsResponse'),client.request('OnWaterRequest',{},'OnWaterResponse'),client.request('AllItemRequest',{},'AllItemResponse'),client.request('UniteWorldsPlanRequest',{},'UniteWorldsPlanResponse')]);
 if(!Array.isArray(reply?.radarInfo?.events)||!Array.isArray(own.fleets)||!Array.isArray(water.building)||!Array.isArray(rawBag.items)||!Array.isArray(merge.worldIds))throw Error('情报、舰队或库存状态未完整返回');
 if(exactAutomationId(player.worldId)!==world||exactAutomationId(player.guildId)!==guild||
  exactAutomationId(player.playerId)!==playerId||client.connectionEpoch!==epoch)throw Error('角色、连接或联盟身份已变化');
 const now=nowOf(client),day=t=>Math.floor((t+28800)/86400);
 if((merge.matchMaking||merge.worldIds.length&&merge.executeTs>0)&&(now>=merge.executeTs-3600||day(now)===day(merge.executeTs)))throw Error('合服期间暂停情报派遣');
 const events=radarEvents(reply.radarInfo);
 if(!events)throw Error('情报身份或状态未确认');
 const stock=new Map();
 for(const item of normalize(rawBag).items)stock.set(item.itemId,(stock.get(item.itemId)??0)+item.num);
 const fuel=stock.get('汽油')??0;
 const cost=config.tables.WorldParamCfg?.data?.find(r=>r.paramName==='情报事件消耗汽油')?.paramValue;
 if(!valid(fuel)||!valid(cost,1))throw Error('情报派遣汽油费用未确认');
 const materialState=checkMaterials ? await readRadarMaterialHolds(client,config,player,settings,ledger,protocol,events,{OnWaterRequest:water,AllItemRequest:rawBag}) : {};
 if(exactAutomationId(player.worldId)!==world||exactAutomationId(player.guildId)!==guild||
  exactAutomationId(player.playerId)!==playerId||client.connectionEpoch!==epoch)throw Error('角色、连接或联盟身份已变化');
 return {world,guild,playerId,events:events.map(event=>({...event,name:radarEventName(config,event)})),nextRefreshAt:reply.radarInfo.nextRefreshTime,fleets:own.fleets.map(f=>normalize({...f,state:f.state,durability:f.durability,maxDura:f.maxDura,curGridIdx:f.curGridIdx})),buildings:water.building,stock,fuel,cost,...materialState,
  materialCurrent:()=>version!==null && version===radarStockVersion(client) && client.connectionEpoch===epoch &&
   exactAutomationId(player.playerId)===playerId && exactAutomationId(player.worldId)===world && exactAutomationId(player.guildId)===guild};
}
export async function runAllianceRadar(client,config,player,{getSettings,ledger,enabled,report,protocol=client.protocol,canUseFleet=()=>true}){
 if(!enabled()||!getSettings()?.radar.enabled||busy.has(client))return;busy.add(client);
 recordDispatchDemand(client,'radar',[]);
 const note=reason=>report({label:'联盟情报',skipped:true,reason});
 try{
  if(!ledger)throw Error('情报额度记录不可用');
  const baseline=ledger.keyRecords({ kinds:['radarSend', 'radarBatchClaim'] });
  const readStartedAt=ledger.reservationNow?.();
  let s=await readAllianceRadar(client,config,player);
  const changes=settleFleetSnapshot(ledger,{worldId:s.world,playerId:s.playerId,fleets:s.fleets,events:s.events,
   now:nowOf(client),readStartedAt,readCompletedAt:ledger.reservationNow?.(),baseline,kinds:['radarSend']});
  for(const change of changes)report({label:change.reason==='确认情报派遣'?'已确认前次联盟情报派遣':'已释放返航舰队的情报占用',ok:true,reason:change.reason});
  await runRadarRewards(client,protocol,player,s,{baseline,ledger,enabled:()=>enabled()&&getSettings()?.radar.enabled===true,report});
  const settings=getSettings(),p=settings.radar;
  if(!p.fleetIds.length){note('未选择情报舰队，仅领取已完成奖励');return;}
  const events=s.events.filter(e=>e.state===1&&p.types.includes(e.fixed?'fixed':e.pirate?'pirate':e.refugee?'refugee':e.collectRes?'collect':'spy'));
  if(!events.length){note('没有允许处理的待办情报');return;}
  const usedFleets=new Set(),attempted=new Set(),sentCosts=new Map();
  const stockCeiling=radarAvailableStock(s.stock,ledger.keyRecords({ kinds:['radarSend'], omitClosedKinds:['radarSend'] }),s.world);
  let fuelCeiling=s.fuel;
  // 请求逐个复核并提交，舰队在游戏内并行行动，不等待前一队完成。
  for(let slot=0;slot<p.fleetIds.length;slot++){
  s=await readAllianceRadar(client,config,player,{settings,ledger,protocol});
  if(!enabled()||settings!==getSettings()||!p.enabled)return;
  s.fuel=Math.min(s.fuel,fuelCeiling);
  for(const [id,cap]of stockCeiling)if(s.stock.has(id))s.stock.set(id,Math.min(s.stock.get(id),cap));
  const records=readFleetOccupancyRecords(ledger,s.world,p.fleetIds);
  const names=events.map(e=>radarDispatchKey(s.world,e));
  const previousEvents=recordsInWorld(ledger.keyRecords({names}),s.world);
  const fits=(f,yieldMine=false)=>p.fleetIds.includes(f.buildingId)&&canUseFleet(f.buildingId)&&!usedFleets.has(f.buildingId)&&
    (yieldMine?miningFleetCanYield(settings,'radar',f):f.state===1&&!f.curGridIdx&&!f.treasureLootUid&&!f.chipWar?.rewardTs)&&
    valid(f.maxDura,1)&&f.durability>0&&f.durability>=Math.ceil(f.maxDura*p.minDurabilityPercent/100)&&
    s.buildings.some(b=>b.buildingId===f.buildingId&&b.level>0&&b.fleet?.formation?.heroPositions?.some(x=>x.heroId))&&
    !fleetRecordReason(records,f.buildingId,s.world,{ignoreConfirmedMining:yieldMine});
  const fleet=s.fleets.find(f=>fits(f)), miningFleet=!fleet&&s.fleets.find(f=>fits(f,true));
  if(!fleet&&!miningFleet){note('所选舰队忙碌、被高优先级任务预留、缺编队、耐久不足或有待确认任务');return;}
  let chosen;
  const materialNotes=new Set();
  for(const old of events){const e=s.events.find(x=>x.uid===old.uid&&x.eventId===old.eventId&&x.fixed===old.fixed&&x.state===1);if(!e)continue;
   const key=radarDispatchKey(s.world,e),previous=previousEvents[key];
   if(attempted.has(key)||previous&&!radarDispatchRetryable(e,previous))continue;
   const {requirements,reason}=radarMaterialDecision(s,e,s.stock,settings);
   if(reason){materialNotes.add('情报 '+e.eventId+'：'+reason);continue;}
   chosen={e,key,previous,requirements};break;
  }
  if(materialNotes.size)note([...materialNotes].join('；'));
  if(!chosen){if(!materialNotes.size)note('没有新的情报目标或前次请求待确认');return;}
  const pending=ledger.pendingCounters(),reserved=(pending.radarPetrol??0)+(pending.piratePetrol??0)+(pending.treasurePetrol??0)+(pending.cityWarPetrol??0) + (pending.worldBossPetrol ?? 0) + (pending.chipMinePetrol ?? 0) + (pending.limitedBossPetrol ?? 0) + (pending.resourceFieldPetrol ?? 0);
  const ownPending=[...sentCosts].reduce((sum,[key,cost])=>sum+(!ledger.keyRecord(key)?.confirmed?cost:0),0);
  if(s.fuel-Math.max(0,reserved-ownPending)-s.cost<p.petrolReserve){note('出征后汽油低于保留量');return;}
  if(p.dailyPetrolLimit>0&&(ledger.snapshot({includeFactoryTasks:false}).counters.radarPetrol??0)+s.cost>p.dailyPetrolLimit){note('每日情报汽油预算不足，停止新增派遣');return;}
  if (!fleet) {
    recordDispatchDemand(client,'radar',[miningFleet.buildingId]);
    note('已有符合条件的情报，等待 '+miningFleet.buildingId+' 从硅矿撤回');
    return;
  }
  const ticket=ledger.reserve({radarPetrol:s.cost},{radarPetrol:p.dailyPetrolLimit||undefined},{},{
   uniqueKey:chosen.key,replaceCompletedId:chosen.previous?.id??null,
   details:{kind:'radarSend',buildingId:fleet.buildingId,eventKey:radarKey(chosen.e),active:true,...(s.playerId ? {playerId:s.playerId} : {}),
    materialCeilings:Object.fromEntries(chosen.requirements.map(item=>[item.id,(s.stock.get(item.id)??0)-item.num]))},
  });
  if(!enabled()||settings!==getSettings()){ledger.cancel(ticket);return;}
  const body={...(chosen.e.fixed?{}:{uid:automationWireId(chosen.e.uid)}),fleetBuildingIds:[fleet.buildingId]};
  usedFleets.add(fleet.buildingId);attempted.add(chosen.key);
  let charged=false;const charge=()=>{if(charged)return;charged=true;fuelCeiling=s.fuel-s.cost;sentCosts.set(chosen.key,s.cost);for(const item of chosen.requirements)stockCeiling.set(item.id,(s.stock.get(item.id)??0)-item.num);};
  const fleetNote='远征舰队 '+fleet.buildingId.replace('远征船','')+' 队';
  const epoch=client.connectionEpoch;
  const beforeSend=()=>{
   const current=ledger.keyRecord(chosen.key);
   if(!enabled()||settings!==getSettings()||!canUseFleet(fleet.buildingId)||client.connectionEpoch!==epoch||
    exactAutomationId(player.worldId)!==s.world||exactAutomationId(player.playerId)!==s.playerId||
    exactAutomationId(player.guildId)!==s.guild||current?.id!==ticket.id||current.confirmed||current.expired||current.details?.active!==true)return false;
   if(!chosen.requirements.length)return true;
   const pending=pendingRadarMaterials(ledger,player);
   return s.materialCurrent() && chosen.requirements.every(item=>!pending.has(item.id));
  };
  const onSent=()=>{
   const record=ledger.keyRecord(chosen.key),sentAtMs=ledger.reservationNow?.();
   if(record?.id===ticket.id&&valid(sentAtMs,1))ledger.updateKeyDetails(chosen.key,{...record.details,sentAtMs,idleCheckedAt:null},
    {expectedActivePendingId:ticket.id});
  };
  try{await client.sendWatch('RadarSendFleetsRequest',body,{window:600,beforeSend,onSent});charge();const after=await readAllianceRadar(client,config,player);
   const fresh=after.events.find(e=>radarKey(e)===radarKey(chosen.e));
   if(!radarDispatchConfirmed(after,fresh,fleet.buildingId)){report({label:'联盟情报派遣',note:fleetNote,status:'pending',reason:'请求已提交，等待服务器确认；暂保留汽油与舰队记录，不重复派遣'});continue;}
   ledger.confirm(ticket);report({label:'已派遣舰队处理联盟情报',note:fleetNote,ok:true});
  }catch(error){if(error.notSent){ledger.cancel(ticket);usedFleets.delete(fleet.buildingId);note('情报 '+chosen.e.eventId+'：派遣条件或材料预留已变化，已取消未发送的预占');slot--;}
   else if(error.prompt&&error.request==='RadarSendFleetsRequest'){ledger.cancel(ticket);report({label:'联盟情报派遣',ok:false,error:error.message});}else {charge();report({label:'联盟情报派遣',note:fleetNote,status:'pending',reason:'请求结果待核对，保留汽油与舰队记录：'+error.message});}}
  }
 }finally{busy.delete(client);}
}
