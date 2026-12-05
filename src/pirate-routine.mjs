import { limitOrUnlimited } from './configured-limits.mjs';
import {inspectHunt,startPirateHunt,restorePirateFlight} from './pirates.mjs';
import {savePirateOutcome} from './pirate-advance.mjs';
import {fleetRecordReason,dispatchReservationReason} from './fleet-availability.mjs';
import {pendingPetrol} from './dispatch-preview.mjs';
import {worldTimeWindow,powerRatioAllows} from './world-strategy.mjs';
import {clock,dayOf,digest,waiting} from './activity-actions.mjs';
import {exactAutomationId} from './automation-policy.mjs';

export async function readPirateRoutine(client,config,player,settings,ledger){
 const p=settings.pirateRoutine,time=clock(client),window=worldTimeWindow(time,p),day=dayOf(time),world=exactAutomationId(player.worldId),actor=exactAutomationId(player.playerId);
 const snap=await inspectHunt(client,config,player,false,'repeat'),notes=[],actions=[],records=Object.values(ledger.keyRecords());
 if(!p.enabled)notes.push('海盗重复挑战未启用');
 if(!window.open)notes.push('不在所设重复挑战时段');
 if(snap.view.reason)notes.push(snap.view.reason);
 if(!limitOrUnlimited(p.dailyLimit)||(ledger.snapshot().counters.pirateRoutineActions??0)>=limitOrUnlimited(p.dailyLimit))notes.push('每日挑战次数上限为0或已耗尽');
 if(!limitOrUnlimited(p.dailyPetrolLimit)||(ledger.snapshot().counters.pirateRoutinePetrol??0)+snap.view.fuelPerFleet>limitOrUnlimited(p.dailyPetrolLimit))notes.push('重复挑战汽油日限为0或不足');
 if(records.some(r=>!r.expired&&r.details?.kind==='pirateRepeat'&&r.details.world===world&&r.details.player===actor&&!['won','lost'].includes(r.details.outcome)))notes.push('前次重复挑战战果待核实');
 if(p.mode==='checkin'&&records.some(r=>r.details?.kind==='pirateRepeat'&&r.details.world===world&&r.details.player===actor&&r.details.businessDay===window.day))notes.push('本执行时段已提交打卡挑战');
 const targets=snap.view.targets.filter(t=>!t.reason&&p.types.includes(String(t.type))&&(!p.level||t.level===p.level)).sort((a,b)=>b.level-a.level||a.type-b.type);
 const target=targets[0];if(!target)notes.push('没有所选类型和等级的已首杀海盗');
 const fleet=snap.view.fleets.find(f=>p.fleetIds.includes(f.buildingId)&&!f.reason&&!fleetRecordReason(ledger.keyRecords(),f.buildingId,world)&&!dispatchReservationReason(client,settings,'pirateRoutine',f.buildingId)&&Number.isSafeInteger(f.maxDura)&&f.maxDura>0&&f.durability>=Math.ceil(f.maxDura*p.minDurabilityPercent/100)&&target&&powerRatioAllows(f.power,target.power,p.minPowerPercent));
 if(!fleet)notes.push('没有满足耐久、战力和预留条件的空闲舰队');
 if(snap.view.fuel-pendingPetrol(ledger)-snap.view.fuelPerFleet<p.petrolReserve)notes.push('扣除全部未决占用后汽油不足保留线');
 if(!notes.length)actions.push({kind:'pirateRepeat',label:fleet.name+' → '+target.name+' '+target.level+'级重复挑战',target,fleet,costs:[{id:'汽油',num:snap.view.fuelPerFleet}]});
 return{...snap,world,actor,day,businessDay:window.day,actions,notes};
}
export async function servicePirateRoutine(client,config,player,{getSettings,ledger,enabled,report}){
 const settings=getSettings(),p=settings.pirateRoutine;if(!p?.enabled||!enabled()||!ledger)return;
 const world=exactAutomationId(player.worldId),actor=exactAutomationId(player.playerId),ctx={report,label:'海盗重复挑战'};
 const update=key=>event=>{savePirateOutcome(ledger,key,event);report({...event,label:event.label??ctx.label,ok:['started','won'].includes(event.status)});};
 for(const[key,r]of Object.entries(ledger.keyRecords()))if(r.details?.kind==='pirateRepeat'&&r.details.world===world&&r.details.player===actor&&!['won','lost'].includes(r.details.outcome))restorePirateFlight(client,r.details,update(key));
 const plan=await readPirateRoutine(client,config,player,settings,ledger),action=plan.actions[0];if(!action)return waiting(ctx,plan.notes.join('；'));
 const allowed=()=>enabled()&&client.connected&&getSettings()===settings&&getSettings().pirateRoutine===p&&p.enabled&&exactAutomationId(player.worldId)===world&&exactAutomationId(player.playerId)===actor&&dayOf(clock(client))===plan.day&&worldTimeWindow(clock(client),p).open&&worldTimeWindow(clock(client),p).day===plan.businessDay;
 const key='pirate-repeat:'+world+':'+actor+':'+digest([plan.day,plan.businessDay,action.target.uid,ledger.snapshot().counters.pirateRoutineActions??0]);let ticket;
 try{
  const result=await startPirateHunt(client,config,player,{mode:'repeat',targetKey:action.target.targetKey,fleetKey:action.fleet.key,enabled:allowed,report:update(key),beforeSend({view,target,fleet}){
   if(!allowed()||target.uid!==action.target.uid||fleet.buildingId!==action.fleet.buildingId)throw Object.assign(Error('海盗重复挑战条件已变化'),{notSent:true});
   if(fleetRecordReason(ledger.keyRecords(),fleet.buildingId,world)||dispatchReservationReason(client,settings,'pirateRoutine',fleet.buildingId))throw Object.assign(Error('舰队已被其他任务占用'),{notSent:true});
   if(view.fuel-pendingPetrol(ledger)-view.fuelPerFleet<p.petrolReserve)throw Object.assign(Error('汽油不足保留量'),{notSent:true});
   if(!Number.isSafeInteger(fleet.maxDura)||fleet.maxDura<=0||fleet.durability<fleet.maxDura*p.minDurabilityPercent/100||!powerRatioAllows(fleet.power,target.power,p.minPowerPercent))throw Object.assign(Error('耐久或战力条件已变化'),{notSent:true});
   ticket=ledger.reserve({pirateRoutineActions:1,pirateRoutinePetrol:view.fuelPerFleet,piratePetrol:view.fuelPerFleet},{pirateRoutineActions:limitOrUnlimited(p.dailyLimit),pirateRoutinePetrol:limitOrUnlimited(p.dailyPetrolLimit)},{},{uniqueKey:key,details:{kind:'pirateRepeat',repeat:true,world,player:actor,businessDay:plan.businessDay,day:plan.day,type:target.type,level:target.level,uid:target.uid,grid:target.gridIdx,buildingId:fleet.buildingId,scenarioId:player.scenarioId||1,sentAt:clock(client)*1000,outcome:'sent'}});
  }});
  update(key)(result);
 }catch(error){const rejected=error.notSent||error.prompt&&error.request==='ChallengePirateRequest';if(ticket&&rejected)ledger.cancel(ticket);report({label:ctx.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});}
}
