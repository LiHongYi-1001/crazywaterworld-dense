import { limitOrUnlimited } from './configured-limits.mjs';
import {powerRatioAllows,worldTimeWindow} from './world-strategy.mjs';
import {recordsInWorld,checkFleetSettlement} from './fleet-settlement.mjs';
import { fleetRecordReason, readFleetPlanRecords, reserveDispatch, dispatchReservationReason, miningFleetCanYield, recordDispatchDemand } from './fleet-availability.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { inspectHunt, startPirateHunt } from './pirates.mjs';
import { normalize } from './worlds.mjs';
import { pendingPetrol } from './dispatch-preview.mjs';
import { clock } from './activity-actions.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { pirateFirstWaitMs } from './automation-settings.mjs';

// 汽油确认与终态在同一次账本写入中完成。迟到的行军消息不能覆盖已确认的战果。
export function savePirateOutcome(ledger, key, event, reservationId) {
 const record = ledger.keyRecord(key);
 if (!record || reservationId && record.id!==reservationId || record.expired || ['won','lost'].includes(record.details?.outcome)) return;
 const details = { ...record.details, outcome:event.status };
 if (event.arrivalAt) details.arrivalAt = event.arrivalAt;
 if (event.ownBattle) details.ownBattle = true;
 if (event.battleAt) details.battleAt = event.battleAt;
 if (['started','won','lost'].includes(event.status)) ledger.resolveKey(key, true, details);
 else ledger.updateKeyDetails(key, details);
}

function singleHuntBudgetReason(client, view, preferences, ledger) {
 if (!worldTimeWindow(clock(client), preferences).open) return '不在海盗首杀执行时段';
 const pending = pendingPetrol(ledger);
 if (!Number.isSafeInteger(pending) || pending < 0) return '未确认出征的汽油占用异常';
 if (view.fuel - pending - view.fuelPerFleet < preferences.petrolReserve) return '出征后汽油不足保留量';
 if (preferences.fuelBudget > 0 && view.fuelPerFleet > preferences.fuelBudget) return '本次首杀汽油预算不足';
 return '';
}

function singleHuntTargetReason(target, preferences, records, world) {
 if (preferences.types.length && !preferences.types.includes(String(target.type))) return '不在已选择的海盗类型内';
 if (preferences.maxLevel > 0 && target.level > preferences.maxLevel) return '超过已保存的首杀等级上限';
 const prior = Object.values(recordsInWorld(records, world)).find(row => !row.expired &&
   row.details?.kind === 'pirateFirst' && row.details.type === target.type &&
   row.details.level === target.level && row.details.outcome !== 'lost');
 return prior ? '同类同级已有首杀记录，等待游戏确认或刷新' : '';
}

function singleHuntFleetReason(fleet, preferences, records, world) {
 if (preferences.fleetIds.length && !preferences.fleetIds.includes(fleet.buildingId)) return '不在已选择的首杀舰队内';
 const held = fleetRecordReason(records, fleet.buildingId, world);
 if (held) return held;
 if (!Number.isSafeInteger(fleet.maxDura) || fleet.maxDura <= 0 || fleet.durability < fleet.maxDura * preferences.minDurabilityPercent / 100)
   return '舰队耐久低于首杀设置或未同步';
 return '';
}

const huntRecords = (ledger, world, fleets) => readFleetPlanRecords(ledger, world, fleets.map(fleet=>fleet.buildingId), {
 kinds:['pirateFirst'], prefixes:[world ? 'pirate-first:'+world+':' : 'pirate-first:'],
});

export async function readSinglePirateHunt(client, config, player, settings, ledger, { reservedFleetIds = [], advancing = false } = {}) {
 const { view } = await inspectHunt(client, config, player);
 const world = exactAutomationId(player.worldId), records = huntRecords(ledger,world,view.fleets), preferences = settings.pirateHunt;
 const reason = advancing ? '连续首杀正在运行，请停止后再单次出征' : view.reason || singleHuntBudgetReason(client, view, preferences, ledger);
 return { ...view, reason, minPowerPercent: preferences.minPowerPercent ?? 0,
   targets: view.targets.map(target => ({ ...target, reason: target.reason || singleHuntTargetReason(target, preferences, records, world) })),
   fleets: view.fleets.map(fleet => ({ ...fleet, reason: fleet.reason ||
     (reservedFleetIds.includes(fleet.buildingId) ? '舰队预留给城战' : singleHuntFleetReason(fleet, preferences, records, world)) })) };
}

// 单次手动首杀与连续推进共用持久记录，防止回包延迟时其他玩法抢用同一队。
export async function runSinglePirateHunt(client,config,player,{targetKey,fleetKey,maxCost,enabled,getSettings,ledger,report,prepareDispatch=async()=>{}}) {
 const stamp = JSON.stringify(getSettings().pirateHunt), epoch = client.connectionEpoch;
 const identity = () => [exactAutomationId(player.worldId), exactAutomationId(player.playerId)].join(':');
 const actor = identity();
 let ticket,key;
 let buildingId;
 const live = () => enabled() && client.connected !== false && client.connectionEpoch === epoch && actor === identity() &&
   JSON.stringify(getSettings().pirateHunt) === stamp && worldTimeWindow(clock(client), getSettings().pirateHunt).open &&
   (!buildingId || !dispatchReservationReason(client, getSettings(), 'pirateHunt', buildingId));
 const update=event=>{
  if(key) savePirateOutcome(ledger,key,event,ticket?.id);
  report?.(event);
 };
 try{
  if (!worldTimeWindow(clock(client), getSettings().pirateHunt).open) throw Error('不在海盗首杀执行时段');
  if(live())await checkFleetSettlement(client,player,ledger);
  const result=await startPirateHunt(client,config,player,{targetKey,fleetKey,enabled:live,report:update,async beforeSend({view,target,fleet}){
   await prepareDispatch();
   if(!live())throw Object.assign(Error('账号或首杀设置已变化，出征已取消'),{notSent:true});
   const settings=getSettings(),p=settings.pirateHunt;
   const world=exactAutomationId(player.worldId), records=huntRecords(ledger,world,[fleet]);
   const reason=dispatchReservationReason(client,settings,'pirateHunt',fleet.buildingId) ||
     singleHuntFleetReason(fleet,p,records,world) || singleHuntTargetReason(target,p,records,world) ||
     singleHuntBudgetReason(client,view,p,ledger);
   if(reason)throw Error(reason);
   if (maxCost != null && (!Number.isSafeInteger(maxCost) || maxCost !== view.fuelPerFleet)) throw Error('预计油费已变更，请刷新后重新确认');
   if(!powerRatioAllows(fleet.power,target.power,p.minPowerPercent??0))throw Error('舰队战力未达到所设比例或战力未确认');
   buildingId=fleet.buildingId;
   key='pirate-first:'+world+':'+target.type+':'+target.level+':'+target.uid;
   const prior=records[key];if(prior?.confirmed&&prior.details?.outcome==='lost')ledger.releaseCompletedKey(key);
   ticket=ledger.reserve({piratePetrol:view.fuelPerFleet},{},{},{uniqueKey:key,details:{kind:'pirateFirst',world,type:target.type,level:target.level,uid:target.uid,grid:target.gridIdx,scenarioId:player.scenarioId||1,sentAt:Date.now()+(client.serverClockOffsetMs||0),buildingId:fleet.buildingId,resultWaitMinutes:p.resultWaitMinutes,outcome:'sent'}});
   return ticket;
  }});
  update(result);return result;
 }catch(error){if(ticket&&(error.prompt&&error.request==='ChallengePirateRequest'||error.notSent===true))ledger.cancel(ticket);throw error;}
}

const sameOptions=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function selectPirateAdvance(snapshot,options,{spent=0,pendingFuel=0,progress}={}) {
 const view=snapshot.view;
 const byType=options.advanceOrder==='byType';
 if(view.locked || view.reason && !(byType && view.targetsMissing && view.fleets.length))
  return{reason:view.reason||'世界尚未开放'};
 const chosenType=type=>!options.types.length||options.types.includes(String(type));
 let currentType;
 if(byType){
  const rows=(view.typeProgress??[]).filter(row=>chosenType(row.type));
  if(!rows.length||rows.some(row=>!Number.isSafeInteger(row.cleared)||row.cleared<0))
   return{reason:'所选海盗类型的首杀进度或赛季上限未确认'};
  const failureLimit=limitOrUnlimited(options.typeFailureLimit)??3;
  currentType=rows.find(row=>row.type>=(progress?.currentType??0)
    && !(progress?.timedOutTypes??[]).includes(row.type)
    && row.cleared<Math.min(row.levelLimit,options.maxLevel||Infinity)
    && (progress?.typeFailures?.[row.type]??0)<failureLimit);
  if(!currentType)return{reason:progress?.timedOutTypes?.length?'所选海盗类型的本轮检查已结束':'所选类型均已达到等级上限或本轮连败上限'};
 }
 const targets=view.targets.filter(t=>chosenType(t.type)&&(!currentType||t.type===currentType.type));
 if(!targets.length&&currentType)
  return{reason:'等待地图刷新'+currentType.name+' '+(currentType.cleared+1)+'级目标',waitForTarget:true};
 const within=targets.filter(t=>!options.maxLevel || t.level<=options.maxLevel);
 if(!within.length)return{reason:targets.length?'已达到设置的首杀等级上限':'当前没有所选类型的下一等级海盗'};
 const target=[...within].filter(t=>!t.reason).sort((a,b)=>a.level-b.level || a.type-b.type)[0];
 if(!target)return{reason:within[0].reason||'没有可派遣目标'};
 const candidates=view.fleets.filter(f=>options.fleetIds.includes(f.buildingId));
 const fleet=candidates.find(f=>!f.reason && Number.isSafeInteger(f.maxDura) && f.maxDura>0 && f.durability>=Math.ceil(f.maxDura*options.minDurabilityPercent/100) && powerRatioAllows(f.power,target.power,options.minPowerPercent??0));
 if(!fleet)return{reason:candidates.find(f=>f.reason)?.reason||'所选舰队未就绪、耐久不足或战力未达到比例'};
 if(!Number.isSafeInteger(pendingFuel)||pendingFuel<0)return{reason:'未确认出征的汽油占用异常'};
 if(view.fuel-pendingFuel-view.fuelPerFleet<options.petrolReserve)return{reason:'出征后汽油不足设置的保留量'};
 if(options.fuelBudget>0&&spent+view.fuelPerFleet>options.fuelBudget)return{reason:'本次首杀汽油预算已不足'};
 return{target,fleet,cost:view.fuelPerFleet};
}
export async function runPirateAdvance({client,config,player,options,ledger,getSettings,getOptions=()=>getSettings().pirateHunt,maxCost,enabled,schedule=fn=>fn(),signal,onState=()=>{},sleep=ms=>delay(ms,undefined,{signal}),now=Date.now,prepareDispatch=async()=>{},daily,refreshDaily}) {
 const world=String(normalize(player?.worldId));
 const playerId=exactAutomationId(player?.playerId);
 const sameRole=()=>world===String(normalize(player?.worldId))&&playerId===exactAutomationId(player?.playerId);
 if(!/^[1-9]\d*$/.test(world) || !options.fleetIds.length)throw Error('请先设置参与海盗首杀的舰队');
 if(!ledger?.reserve)throw Error('未取得首杀出征确认记录');
 const prefix='pirate-first:'+world+':';
 const resultWaitMs=pirateFirstWaitMs(options.resultWaitMinutes);
 const byType=options.advanceOrder==='byType';
 const resumed=daily?.progress;
 const state={wins:0,spent:0,target:null,reason:'正在检查首杀目标',
  ...(byType?{currentType:0,typeFailures:{},timedOutTypes:[]} : {}),...resumed?.state};
 let active=resumed?.active??null, fuelCeiling=resumed?.fuelCeiling??null;
 if(daily&&!resumed) {
  const pending=Object.entries(ledger.keyRecords({kinds:['pirateFirst']})).find(([,row])=>row.details?.kind==='pirateFirst'&&
    row.details.advanceRound?.scope===daily.scope&&row.details.advanceRound.day===daily.day);
  if(pending){
   const [key,row]=pending,d=row.details,at=d.sentAt-(client.serverClockOffsetMs||0);
   if(Number.isFinite(at)){
    active={key,id:row.id,type:d.type,name:d.targetName??'海盗',buildingId:d.buildingId,sentAt:at,counted:false};
    state.spent=d.cost??0;
   }
  }
 }
 let finished=false;
 const save=()=>daily?.saveProgress?.({ state,active,fuelCeiling,finished });
 const live=()=>!signal?.aborted && enabled() && sameRole() && sameOptions(options,getOptions()) && (!daily||daily.current());
 const publish=()=>{save();onState({...state});};
 const update=(key,event,reservationId)=>{
  if(reservationId&&ledger.keyRecord(key)?.id!==reservationId)return;
  if(active?.key===key)active.result=event.status;
  try {
   savePirateOutcome(ledger,key,event,reservationId);
  } catch(error){state.reason='首杀记录保存失败：'+error.message;}
 };
 try {
 while(!signal?.aborted) {
  if(daily&&!daily.current()){
   if(!options.oncePerDay&&refreshDaily&&sameRole()&&enabled())daily=refreshDaily();
   else{state.reason='自动首杀已换日或角色已切换，等待重新检查';break;}
  }
  reserveDispatch(client,'pirateHunt',options.fleetIds,Date.now()+Math.max(60000,options.checkEverySeconds*3000));
  if(!enabled()){state.reason='账号已暂停或断开';break;}
  if(!sameOptions(options,getOptions())){state.reason='首杀参数已修改，请重新开启推进';break;}
  const result=await schedule(async()=>{
   if(!live())return{stop:'执行条件已变化，停止推进'};
   await checkFleetSettlement(client,player,ledger);
   if(!worldTimeWindow(Math.floor((Date.now()+(client.serverClockOffsetMs||0))/1000),options).open)return{stop:'不在所设海盗首杀执行时段'};
   await prepareDispatch();
   const snap=await inspectHunt(client,config,player);
   if(!live())return{stop:'执行条件已变化，停止推进'};
   if(!Array.isArray(snap.records)||!Array.isArray(snap.ownFleets))return{stop:snap.view.reason||'首杀记录或舰队信息不完整'};
   for(const [key,record]of Object.entries(ledger.keyRecords({prefixes:[prefix]})).filter(([key])=>key.startsWith(prefix))) {
    const d=record.details;
    if(d && snap.records.some(r=>r.type===d.type && r.maxKilledLevel>=d.level))update(key,{status:'won'},record.id);
   }
   if(active) {
    const record=ledger.keyRecord(active.key);
    if(!record || (active.id&&record.id!==active.id))return{stop:'原首杀派遣记录已变化，等待核对'};
    const outcome=record.details?.outcome??active.result;
    if(outcome==='lost'&&!byType)return{stop:'本次首杀战败，已停止推进'};
    if(record?.details?.active===false&&!['won','lost'].includes(outcome)) {
     if(!byType||!daily)return{stop:'舰队已归队，首杀战果仍待确认，已停止推进并保留派遣记录'};
     const left=resultWaitMs-(now()-active.sentAt);
     if(left>0){state.reason='舰队已归队，等待首杀战果回报';return{wait:true,waitMs:left};}
     state.timedOutTypes=[...new Set([...state.timedOutTypes,active.type])];active=null;
    }
    if(active&&outcome==='unknown'&&(!daily||!byType))return{stop:'出征或战果未确认，已停止并保留派遣记录'};
    const fleet=active&&snap.ownFleets.find(f=>f.buildingId===active.buildingId);
    if(outcome==='won'||outcome==='lost') {
     if(!active.counted){
      if(outcome==='won'){state.wins++;if(byType)state.typeFailures[active.type]=0;}
      else state.typeFailures[active.type]=(state.typeFailures[active.type]??0)+1;
      active.counted=true;
     }
     if(fleet?.state===1 && !fleet.curGridIdx && !fleet.treasureLootUid && !fleet.chipWar?.rewardTs){active=null;}
     else {
      state.reason=outcome==='won'?'已确认首杀，等待舰队回城'
        :active.name+'连败 '+state.typeFailures[active.type]+'/'+(limitOrUnlimited(options.typeFailureLimit)??3)+' 次，等待舰队回城';
      return{wait:true};
     }
    } else if(active) {
     const waitMs = resultWaitMs - (now() - active.sentAt);
     if(waitMs<=0)return{stop:'等待战果超时，已停止并保留派遣记录'};
     state.reason=outcome==='started'||outcome==='ended'?'等待个人首杀记录更新':'等待服务器确认出征';return{wait:true,waitMs};
    }
   }
   const records=huntRecords(ledger,world,snap.view.fleets);
   const unresolved=Object.values(records).find(r=>r.details?.kind==='pirateFirst' && String(r.details.world)===world &&
     !['won','lost'].includes(r.details.outcome) && !(byType&&daily&&r.details.active===false&&state.timedOutTypes.includes(r.details.type)));
   if(unresolved)return{stop:'前次首杀出征结果仍待确认，禁止重复派遣'};
   if(fuelCeiling!==null && Number.isSafeInteger(snap.view.fuel))snap.view.fuel=Math.min(snap.view.fuel,fuelCeiling);
   for(const f of snap.view.fleets)f.reason ||= fleetRecordReason(records,f.buildingId,world) || dispatchReservationReason(client,getSettings(),'pirateHunt',f.buildingId);
   const picked=selectPirateAdvance(snap,options,{spent:state.spent,pendingFuel:pendingPetrol(ledger),progress:state});
   if (picked.reason && !picked.waitForTarget) {
    const settings=getSettings(), mining=snap.ownFleets.filter(f=>miningFleetCanYield(settings,'pirateHunt',f)&&
      !fleetRecordReason(records,f.buildingId,world,{ignoreConfirmedMining:true})&&!dispatchReservationReason(client,settings,'pirateHunt',f.buildingId));
    const need=mining.length&&selectPirateAdvance({...snap,view:{...snap.view,fleets:snap.view.fleets.map(f=>
      mining.some(m=>m.buildingId===f.buildingId)&&/采矿|矿场|驻守|世界专项任务/.test(f.reason??'')?{...f,reason:''}:f)}},options,
      {spent:state.spent,pendingFuel:pendingPetrol(ledger),progress:state});
    if(need?.fleet&&mining.some(f=>f.buildingId===need.fleet.buildingId)){
      recordDispatchDemand(client,'pirateHunt',[need.fleet.buildingId]);
      state.reason='选定首杀目标，等待 '+need.fleet.buildingId+' 从硅矿撤回';return{wait:true};
    }
   }
   recordDispatchDemand(client,'pirateHunt',[]);
   if(picked.waitForTarget){state.reason=picked.reason;reserveDispatch(client,'pirateHunt',[]);return{wait:true};}
   if(picked.reason)return{stop:picked.reason};
   if(maxCost!==undefined&&picked.cost!==maxCost)return{stop:'首杀油费已变化，请重新确认'};
   const {target,fleet}=picked;
   const key=prefix+target.type+':'+target.level+':'+target.uid;
   const prior=ledger.keyRecord(key);if(prior?.confirmed && prior.details?.outcome==='lost')ledger.releaseCompletedKey(key);
   let ticket,quotedFuel;
   const label=fleet.name+' → '+target.name+' '+target.level+'级';state.target=label;
   try {
    const reply=await startPirateHunt(client,config,player,{targetKey:target.targetKey,fleetKey:fleet.key,enabled:live,
     async beforeSend({view,target:reviewed,fleet:raw}) {
      await prepareDispatch();
      if(!live()||client.connected===false)throw Object.assign(Error('账号状态已变化，出征已取消'),{notSent:true});
      const currentRecords=readFleetPlanRecords(ledger,world,view.fleets.map(f=>f.buildingId));
      for(const f of view.fleets)f.reason ||= fleetRecordReason(currentRecords,f.buildingId,world) || dispatchReservationReason(client,getSettings(),'pirateHunt',f.buildingId);
      if(fuelCeiling!==null && Number.isSafeInteger(view.fuel))view.fuel=Math.min(view.fuel,fuelCeiling);
      const check=selectPirateAdvance({view},options,{spent:state.spent,pendingFuel:pendingPetrol(ledger),progress:state});
      if(check.reason || check.target?.uid!==reviewed.uid || check.fleet?.buildingId!==raw.buildingId || !live())throw Error(check.reason||'首杀目标或舰队已变化');
      if(maxCost!==undefined&&check.cost!==maxCost)throw Error('首杀油费已变化，请重新确认');
      if(Object.values(recordsInWorld(currentRecords,world)).some(r=>!r.expired && r.details?.buildingId===raw.buildingId && (!r.confirmed||r.details?.kind==='radarSend'&&r.details.active!==false)))throw Error('舰队还有待确认任务');
      quotedFuel=view.fuel;
      const reservation=daily?.reservation()??{};
      ticket=ledger.reserve({piratePetrol:view.fuelPerFleet,...reservation.counters},reservation.limits,{},
       {uniqueKey:key,details:{kind:'pirateFirst',world,type:target.type,level:target.level,uid:target.uid,grid:reviewed.gridIdx,scenarioId:player.scenarioId||1,sentAt:Date.now()+(client.serverClockOffsetMs||0),buildingId:raw.buildingId,targetName:target.name,cost:view.fuelPerFleet,resultWaitMinutes:options.resultWaitMinutes,outcome:'sent',...reservation.details}});
      if(daily&&ticket.day!==daily.day)throw Object.assign(Error('自动首杀已换日，未发送出征'),{notSent:true});
      active={key,id:ticket.id,type:target.type,name:target.name,buildingId:raw.buildingId,sentAt:now(),result:'sent',counted:false};
      return ticket;
     },report:event=>update(key,event,ticket?.id)});
    daily?.markStarted();
    if(byType)state.currentType=target.type;
    state.spent+=picked.cost;fuelCeiling=quotedFuel-picked.cost;update(key,reply,ticket?.id);
    if(reply.status==='unknown'&&(!daily||!byType))return{stop:reply.label};
    state.reason=reply.label;
    const waitMs = ['won','lost'].includes(reply.status) ? undefined : Math.max(0,resultWaitMs - (now() - active.sentAt));
    return{wait:true,waitMs};
   } catch(error){
    if(ticket&&(error.prompt&&error.request==='ChallengePirateRequest'||error.notSent===true)){ledger.cancel(ticket);active=null;}
    else if(ticket)daily?.markStarted();
    return{stop:error.message};
   }
  });
  if(result.stop){state.reason=result.stop;finished=!active&&/^所选(海盗)?类型/.test(result.stop);publish();break;}
  publish();await sleep(Math.min(options.checkEverySeconds*1000,result.waitMs??Infinity));
 }
 if(signal?.aborted)state.reason=signal.reason?.message||'已停止首杀推进';
 publish();return state;
 } finally { reserveDispatch(client,'pirateHunt',[]); recordDispatchDemand(client,'pirateHunt',[]); }
}
export function createPirateAdvanceTask() {
 let controller=null,job=null;let state={running:false,stopping:false,wins:0,spent:0,target:null,reason:'尚未开启'};
 const view=()=>({...state});
 return{view,settled:()=>job,start(options,open,report,source='manual'){
  if(controller)throw Error('当前账号已在推进海盗首杀');
  if(!options.fleetIds.length)throw Error('请先在游戏配置中选择首杀舰队');
  controller=new AbortController();const signal=controller.signal;
  state={running:true,stopping:false,wins:0,spent:0,target:null,reason:'正在检查首杀条件',source};
  job=(async()=>{try{const context=await open();await runPirateAdvance({...context,options:structuredClone(options),signal,onState:update=>{Object.assign(state,update);report?.(view());}});}catch(error){state.reason=signal.aborted?signal.reason.message:error.message;}finally{state.running=state.stopping=false;controller=null;job=null;report?.(view());}})();return view();
 },stop(reason='已手动停止首杀推进'){if(controller){state.stopping=true;controller.abort(new Error(reason));}return view();}};
}
