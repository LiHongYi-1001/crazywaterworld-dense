import { limitOrUnlimited } from './configured-limits.mjs';
import {read,table,clock,moduleOpen,positive,natural,digest,waiting} from './activity-actions.mjs';
import {exactAutomationId} from './automation-policy.mjs';
import {activityTaskEnabled,activityProductionEnabled} from './activity-automation.mjs';
import {sceneVerification} from './scene-verification.mjs';
import {militaryScoreProgress} from './seasonal-activities.mjs';

function snapshot(info,config){
 const positions=new Set(table(config,'AppointPosCfg').map(r=>r.posId)),priors=[...(info.priorPosIds??[])],heroes=(info.heroes??[]).map(h=>({heroId:h.heroId,posId:h.posId})).sort((a,b)=>a.posId-b.posId);
 if(!Array.isArray(info.priorPosIds)||!Array.isArray(info.heroes)||priors.some(id=>!positions.has(id))||new Set(priors).size!==priors.length||heroes.some(h=>typeof h.heroId!=='string'||!h.heroId||!positions.has(h.posId))||new Set(heroes.map(h=>h.posId)).size!==heroes.length||new Set(heroes.map(h=>h.heroId)).size!==heroes.length)throw Error('委任优先级或英雄归属未完整确认');
 return{priors,heroes};
}
const same=(a,b)=>digest(a)===digest(b);
const positionWrites=new Set(['AppointHeroRequest','UnAppointHeroRequest','AutoAppointRequest','AutoUnAppointRequest','AppointPriorRequest','UnAppointPriorRequest']);
function appointmentJournal(client,ledger,actor) {
 const scope='appoint:'+actor;
 if(sceneVerification(client,'manualAppointment','positions','手动',{readOnly:true})?.pending().length)return {reason:'一键委任结果待确认，暂缓切换活动预设'};
 const standing=ledger.keyRecord('standing-appoint:'+actor);
 if(standing?.confirmed===false&&standing.details?.kind==='standingAppointment')return {reason:'常驻委任结果待确认，暂缓切换活动预设'};
 const entries=ledger.keyRecords({prefixes:[scope+':'],details:{scope,kind:'appointJournal'}});
 const active=Object.entries(entries).filter(([,r])=>r.confirmed&&!['restored','released'].includes(r.details.phase)).at(-1);
 return {scope,key:active?.[0],details:active?.[1].details};
}
function assessJournal(d,current) {
 if(!d)return {};
 if(d.phase==='manual')return {reason:'岗位已人工调整，暂停自动委任并保留原快照'};
 if(d.phase==='unknown')return {reason:'上次自动分配结果待确认，暂停切换并保留原快照'};
 if(d.pending){
  if(d.pending.after&&same(current,d.pending.after))return {update:{...d,last:current,phase:d.pending.next,pending:null}};
  if(same(current,d.pending.before))return {reason:'前次委任结果待确认，暂缓新动作'};
  return {reason:'委任发生外部变化，自动恢复已让位',update:{...d,phase:'manual'}};
 }
 if(!same(current,d.last))return {reason:'当前委任与本工具最后确认版本不同，保留快照并停止覆盖',update:{...d,phase:'manual',pending:null}};
 return {};
}
const needsRestore=(d,options,plan,force=false)=>!!d&&(d.phase==='restore'||force||!options.enabled||!plan.selected||plan.selected.id!==d.eventId||!same(plan.target,d.target));
async function nextAppointmentStep(client,config,player,current,d,restore) {
 if(restore){
  if(!same(current.priors,d.before.priors))return {action:{
   request:d.before.priors.length?'AppointPriorRequest':'UnAppointPriorRequest',body:{posId:d.before.priors},
   after:{...current,priors:d.before.priors},next:'restore'}};
  if(same(current.heroes,d.before.heroes))return {complete:true};
  const misplaced=current.heroes.find(hero=>!d.before.heroes.some(original=>same(hero,original)));
  if(misplaced)return {action:{request:'UnAppointHeroRequest',body:{heroId:misplaced.heroId},
   after:{...current,heroes:current.heroes.filter(hero=>hero.heroId!==misplaced.heroId)},next:'restore'}};
  const missing=d.before.heroes.find(original=>!current.heroes.some(hero=>same(hero,original)));
  const roster=await read(client,'AllHero');
  if(!roster.heroes?.some(hero=>hero.heroId===missing.heroId)||!table(config,'AppointPosCfg').some(row=>row.posId===missing.posId&&row.playerLevel<=player.level))
   return {reason:'原委任英雄或职位不再满足恢复条件'};
  return {action:{request:'AppointHeroRequest',body:missing,after:{...current,heroes:[...current.heroes,missing].sort((a,b)=>a.posId-b.posId)},next:'restore'}};
 }
 if(d.phase==='priority'){
  if(same(current.priors,d.target))return {advance:d.assign?'assign':'active'};
  return {action:{request:'AppointPriorRequest',body:{posId:d.target},after:{...current,priors:d.target},next:d.assign?'assign':'active'}};
 }
 if(d.phase==='assign')return {action:{request:'AutoAppointRequest',body:{posId:d.target},after:null,next:'active'}};
 return {};
}
export function activityAppointmentOptions(settings) {
 return {...settings.appoint, military:settings.military, militaryAllowed:activityTaskEnabled(settings,'armsRaceRewards'),
  weekOrderAllowed:activityProductionEnabled(settings,'merchant')};
}
export async function appointmentActivityPlan(client,config,player,options,previewLedger){
 const current=snapshot(await read(client,'AppointInfo'),config),now=clock(client),candidates=[],notes=[];
 const early=options?.restore && options.restoreOnGoal;
 if(options?.enabled){
  if(moduleOpen(config,player,'每日跨服比拼')&&options.militaryAllowed!==false){
   const rank=await read(client,'CrossRankInfo'),type=({2:'forge',3:'pet',6:'farm'})[rank.subjectId];
   if(type&&options.priority.includes(type)&&!rank.grouping&&positive(rank.roomLevel)&&positive(rank.settleTime)&&now<rank.settleTime){
    const progress=early && militaryScoreProgress(config,rank,player,options.military?.[type+'Score']);
    if(progress && progress.score!==null && progress.target!==null && progress.score>=progress.target)notes.push('军备竞赛已达目标 '+progress.score+'/'+progress.target+'，结束该活动委任');
    else candidates.push({type,end:rank.settleTime,id:'cross:'+rank.subjectId+':'+rank.settleTime});
   }
  }
  const weekPriority=options.priority.indexOf('weekOrder');
  if(weekPriority>=0&&options.weekOrderAllowed!==false&&!candidates.some(c=>options.priority.indexOf(c.type)<weekPriority)){
   const week=await read(client,'WeekInfo');if(!Array.isArray(week.activityTime))throw Error('周活动时间未同步，不能判定委任优先级');
   const events=week.activityTime.filter(row=>row.type===5&&row.startTime<=now&&now<row.endTime);
   if(early&&events.length>1)throw Error('周订单活动窗口未唯一确认，暂缓调整委任');
   for(const row of events){
    let complete=false;
    if(early){
     const state=await read(client,'WeekOrderInfo');
     const tiers=table(config,'WeekOrderRwdCfg').filter(t=>t.periodId===row.period&&positive(t.rwdId));
     complete=state.isGotFinal===true || state.isGotFinal===false&&Array.isArray(state.gotRwdId)&&tiers.length>0&&tiers.every(t=>state.gotRwdId.includes(t.rwdId));
    }
    if(complete)notes.push('本期周订单已全部达标，结束周订单委任');
    else candidates.push({type:'weekOrder',end:row.endTime,id:'week-order:'+row.startTime+':'+row.endTime});
   }
  }
 }
 const selected=options?.priority.map(type=>candidates.find(c=>c.type===type)).find(Boolean);
 let target=null;
 if(selected){const effects=options[selected.type+'Effects'],rows=table(config,'AppointPosCfg');if(!effects?.length||effects.some(effect=>!rows.some(r=>r.effectId===effect)))throw Error('活动委任预设包含未确认的效果组');target=effects.flatMap(effect=>rows.filter(r=>r.effectId===effect).sort((a,b)=>a.posId-b.posId).map(r=>r.posId));}
 notes.push(selected?'当前活动：'+({pet:'海兽培养',forge:'装备锻造',farm:'种田发育',weekOrder:'周订单'})[selected.type]:notes.length?'有原岗位快照时按恢复设置归还':'当前无已核实的活动委任预设');
 const plan={current,selected,target,notes,actions:target&&!same(current.priors,target)?[{label:'切换活动委任优先级',kind:'appointPriority',costs:[]}]:[]};
 if(!previewLedger)return plan;
 const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];
 const blocked=reason=>({...plan,actions:[],blockers:[reason],notes:[...notes,reason]});
 if(actor.some(id=>!id))return blocked('委任角色身份待确认');
 const journal=appointmentJournal(client,previewLedger,actor.join(':'));
 if(journal.reason)return blocked(journal.reason);
 const assessment=assessJournal(journal.details,current);
 if(assessment.reason)return blocked(assessment.reason);
 const d=assessment.update??journal.details;
 if(!d){
  if(!selected)return plan;
  const used=previewLedger.snapshot({includeFactoryTasks:false}).counters.appointSwitches??0;
  if(used>=limitOrUnlimited(options.dailyLimit))return blocked('今日活动委任切换上限为0或已用完');
  if(previewLedger.hasKey(journal.scope+':'+digest([selected.id,current,used])))return blocked('本活动委任已处理，等待下一次变化');
 }
 const restore=needsRestore(d,options,plan);
 if(restore&&!options.restore)return blocked('活动预设已结束，恢复开关未开启');
 const step=await nextAppointmentStep(client,config,player,current,d??{phase:'priority',target,assign:options.assign},restore);
 if(step.reason)return blocked(step.reason);
 const labels={AppointPriorRequest:'切换活动委任优先级',AutoAppointRequest:'按活动优先级一键委任',UnAppointHeroRequest:'撤下已变更的委任英雄',AppointHeroRequest:'恢复原委任英雄'};
 const label=restore&&['AppointPriorRequest','UnAppointPriorRequest'].includes(step.action?.request)?'恢复原委任优先级':labels[step.action?.request];
 return {...plan,actions:label?[{kind:'appointPriority',label,costs:[]}]:[]};
}
// 原顺序和英雄归属先落盘；每次只走一个可回读步骤。任何外部修改都停止恢复。
export async function serviceActivityAppointments(client,config,{player,getSettings,ledger,enabled,report,forceRestore=false}){
 if(!ledger||!client.connected||!enabled())return{done:true};
 const settings=getSettings(),options=settings.appoint,actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];if(actor.some(v=>!v))return{done:true};
 const ctx={report,label:'活动委任'},journal=appointmentJournal(client,ledger,actor.join(':')),{scope}=journal;
 if(journal.reason){waiting(ctx,journal.reason);return{done:true};}
 let key=journal.key,d=journal.details;
 if(!options?.enabled&&!d)return{done:true};
 const epoch=client.connectionEpoch;
 const plan=await appointmentActivityPlan(client,config,player,{...activityAppointmentOptions(settings),enabled:options.enabled&&!forceRestore}),current=plan.current;
 const allowed=()=>client.connected&&client.connectionEpoch===epoch&&enabled()&&settings===getSettings()&&getSettings().appoint===options&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':');
 if(!allowed())return{done:true};
 const assessment=assessJournal(d,current);
 if(assessment.update){d=assessment.update;ledger.updateKeyDetails(key,d);}
 if(assessment.reason){waiting(ctx,assessment.reason);return{done:true};}
 const yieldToManual=()=>{ledger.updateKeyDetails(key,{...d,phase:'manual',pending:null});waiting(ctx,'当前委任与本工具最后确认版本不同，保留快照并停止覆盖');return{done:true};};
 const restore=needsRestore(d,options,plan,forceRestore);
 if(restore&&!options.restore){waiting(ctx,'活动预设已结束，恢复开关未开启；保留原快照');return{done:true};}
 if(!d){
  if(forceRestore||!options.enabled||!plan.selected)return{done:true};
  if(!limitOrUnlimited(options.dailyLimit)||(ledger.snapshot().counters.appointSwitches??0)>=limitOrUnlimited(options.dailyLimit)){waiting(ctx,'今日活动委任切换上限为0或已用完');return{done:true};}
  key=scope+':'+digest([plan.selected.id,current,ledger.snapshot().counters.appointSwitches??0]);if(ledger.hasKey(key)){waiting(ctx,'本活动委任已处理，不重复应用');return{done:true};}
  const ticket=ledger.reserve({appointSwitches:1},{appointSwitches:limitOrUnlimited(options.dailyLimit)},{},{uniqueKey:key,details:{scope,kind:'appointJournal',before:current,last:current,target:plan.target,eventId:plan.selected.id,eventEnd:plan.selected.end,phase:'priority',pending:null,assign:options.assign}});ledger.confirm(ticket);d=ledger.keyRecord(key).details;
 }
 const step=await nextAppointmentStep(client,config,player,current,d,restore);
 if(step.reason){waiting(ctx,step.reason);return{done:true};}
 if(step.complete){
   const final=snapshot(await read(client,'AppointInfo'),config);
   if(!allowed())return{done:true};
   if(!same(final,d.before))return yieldToManual();
   ledger.updateKeyDetails(key,{...d,phase:'restored',last:final,pending:null});report({label:ctx.label,ok:true,reason:'原优先级与英雄归属已恢复'});return{done:true};
 }
 if(step.advance){ledger.updateKeyDetails(key,{...d,phase:step.advance});return{done:false,progress:true};}
 const action=step.action;
 if(!action)return{done:true};
 if(!allowed()||!restore&&(forceRestore||!options.enabled||clock(client)>=d.eventEnd))return{done:true};
 // 活动和英雄资格读取期间岗位可能已经被人工调整。排队后的最后一道发送检查也需作废过期快照。
 let invalidated=false, observedManualChange=false, pending=null;
 const observeInfo=({name,body})=>{
  if(name!=='AppointInfoResponse')return;
  try{
   if(!same(snapshot(body,config),current)){observedManualChange=true;invalidated=true;}
  }catch{invalidated=true;}
 };
 const observeWrite=({name})=>{if(positionWrites.has(name))invalidated=true;};
 client.on?.('message',observeInfo);
 client.on?.('request-sent',observeWrite);
 const beforeSend=()=>!invalidated&&allowed()&&(restore||options.enabled&&clock(client)<d.eventEnd);
 try{
  const fresh=snapshot(await read(client,'AppointInfo'),config);
  if(!allowed())return{done:true};
  if(observedManualChange||!same(fresh,current))return yieldToManual();
  if(!beforeSend())return{done:true};
  pending={before:current,after:action.after,next:action.next,request:action.request};ledger.updateKeyDetails(key,{...d,pending});
  if(action.request==='AutoAppointRequest'){
   const response=await client.request(action.request,action.body,'AppointInfoResponse',10000,{beforeSend});action.after=snapshot(response,config);if(!same(action.after.priors,d.target))throw Error('自动委任返回的优先级不匹配');
  }else await client.sendWatch(action.request,action.body,{window:400,beforeSend});
  const after=snapshot(await read(client,'AppointInfo'),config);if(!same(after,action.after))throw Error('委任变化尚未按预期回读确认');
  ledger.updateKeyDetails(key,{...d,last:after,pending:null,phase:action.next});report({label:ctx.label,ok:true,reason:restore?'已确认一个恢复步骤':'已确认活动委任步骤'});return{done:false,progress:true};
 }catch(error){
  if(!pending){waiting(ctx,'发送前未能核对委任状态：'+error.message);return{done:true};}
  if(error.notSent&&observedManualChange&&allowed())return yieldToManual();
  if(error.notSent&&invalidated){
   ledger.updateKeyDetails(key,{...d,pending:null});waiting(ctx,'检测到其他委任操作，本次未发送，等待核对岗位');return{done:true};
  }
  const rejected=error.notSent||(error.prompt&&error.request===action.request);
  ledger.updateKeyDetails(key,{...d,pending:rejected?null:{...pending,after:action.after},...(action.request==='AutoAppointRequest'&&!action.after&&!rejected?{phase:'unknown'}:{})});
  report({label:ctx.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});return{done:true};
 }finally{client.off?.('message',observeInfo);client.off?.('request-sent',observeWrite);}
}
