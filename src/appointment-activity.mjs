import {read,table,clock,moduleOpen,positive,natural,digest,waiting} from './activity-actions.mjs';
import {exactAutomationId} from './automation-policy.mjs';
import {activityTaskEnabled,activityProductionEnabled} from './activity-automation.mjs';
import {sceneVerification} from './scene-verification.mjs';

function snapshot(info,config){
 const positions=new Set(table(config,'AppointPosCfg').map(r=>r.posId)),priors=[...(info.priorPosIds??[])],heroes=(info.heroes??[]).map(h=>({heroId:h.heroId,posId:h.posId})).sort((a,b)=>a.posId-b.posId);
 if(!Array.isArray(info.priorPosIds)||!Array.isArray(info.heroes)||priors.some(id=>!positions.has(id))||new Set(priors).size!==priors.length||heroes.some(h=>typeof h.heroId!=='string'||!h.heroId||!positions.has(h.posId))||new Set(heroes.map(h=>h.posId)).size!==heroes.length||new Set(heroes.map(h=>h.heroId)).size!==heroes.length)throw Error('委任优先级或英雄归属未完整确认');
 return{priors,heroes};
}
const same=(a,b)=>digest(a)===digest(b);
export async function appointmentActivityPlan(client,config,player,options){
 const current=snapshot(await read(client,'AppointInfo'),config),now=clock(client),candidates=[];
 if(options?.enabled){
  if(moduleOpen(config,player,'每日跨服比拼')&&options.militaryAllowed!==false){const rank=await read(client,'CrossRankInfo');if(!rank.grouping&&positive(rank.roomLevel)&&positive(rank.settleTime)&&now<rank.settleTime){const type=({2:'forge',3:'pet',6:'farm'})[rank.subjectId];if(type)candidates.push({type,end:rank.settleTime,id:'cross:'+rank.subjectId+':'+rank.settleTime});}}
  if(options.priority.includes('weekOrder')&&options.weekOrderAllowed!==false){const week=await read(client,'WeekInfo');if(!Array.isArray(week.activityTime))throw Error('周活动时间未同步，不能判定委任优先级');for(const row of week.activityTime)if(row.type===5&&row.startTime<=now&&now<row.endTime)candidates.push({type:'weekOrder',end:row.endTime,id:'week-order:'+row.startTime+':'+row.endTime});}
 }
 const selected=options?.priority.map(type=>candidates.find(c=>c.type===type)).find(Boolean);
 let target=null;
 if(selected){const effects=options[selected.type+'Effects'],rows=table(config,'AppointPosCfg');if(!effects?.length||effects.some(effect=>!rows.some(r=>r.effectId===effect)))throw Error('活动委任预设包含未确认的效果组');target=effects.flatMap(effect=>rows.filter(r=>r.effectId===effect).sort((a,b)=>a.posId-b.posId).map(r=>r.posId));}
 return{current,selected,target,notes:[selected?'当前活动：'+({pet:'海兽培养',forge:'装备锻造',farm:'种田发育',weekOrder:'周订单'})[selected.type]:'当前无已核实的活动委任预设'],actions:target&&!same(current.priors,target)?[{label:'切换活动委任优先级',kind:'appointPriority',costs:[]}]:[]};
}
// 原顺序和英雄归属先落盘；每次只走一个可回读步骤。任何外部修改都停止恢复。
export async function serviceActivityAppointments(client,config,{player,getSettings,ledger,enabled,report,forceRestore=false}){
 if(!ledger||!client.connected||!enabled())return{done:true};
 const settings=getSettings(),options=settings.appoint,actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];if(actor.some(v=>!v))return{done:true};
 const scope='appoint:'+actor.join(':'),ctx={report,label:'活动委任'},records=ledger.keyRecords();
 if(sceneVerification(client,'manualAppointment','positions')?.pending().length){
  waiting(ctx,'一键委任结果待确认，暂缓切换活动预设');return{done:true};
 }
 if(Object.values(records).some(row=>!row.confirmed&&row.details?.kind==='standingAppointment')
   &&records['standing-appoint:'+actor.join(':')]?.confirmed===false){waiting(ctx,'常驻委任结果待确认，暂缓切换活动预设');return{done:true};}
 let journal=Object.entries(records).filter(([,r])=>r.confirmed&&r.details?.scope===scope&&r.details.kind==='appointJournal'&&!['restored','released'].includes(r.details.phase)).at(-1),key=journal?.[0],d=journal?.[1].details;
 if(!options?.enabled&&!d)return{done:true};
 const plan=await appointmentActivityPlan(client,config,player,{...options,enabled:options.enabled&&!forceRestore,
  militaryAllowed:activityTaskEnabled(settings,'armsRaceRewards'),weekOrderAllowed:activityProductionEnabled(settings,'merchant')}),current=plan.current;
 const allowed=()=>client.connected&&enabled()&&settings===getSettings()&&getSettings().appoint===options&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':');
 if(d?.phase==='manual'||d?.phase==='unknown'){waiting(ctx,'委任已有人工差异或未知自动分配；保留原快照，不覆盖当前委任');return{done:true};}
 if(d?.pending){
  if(d.pending.after&&same(current,d.pending.after)){d={...d,last:current,phase:d.pending.next,pending:null};ledger.updateKeyDetails(key,d);}
  else if(!same(current,d.pending.before)){ledger.updateKeyDetails(key,{...d,phase:'manual'});waiting(ctx,'委任发生外部变化，自动恢复已让位');return{done:true};}
  else {waiting(ctx,'前次委任结果未确认，不重复发送');return{done:true};}
 }
 if(d&&!same(current,d.last)){ledger.updateKeyDetails(key,{...d,phase:'manual'});waiting(ctx,'当前委任与本工具最后确认版本不同，保留快照并停止覆盖');return{done:true};}
 const restore=!!d&&(d.phase==='restore'||forceRestore||!options.enabled||!plan.selected||plan.selected.id!==d.eventId||digest(plan.target)!==digest(d.target));
 if(restore&&!options.restore){waiting(ctx,'活动预设已结束，恢复开关未开启；保留原快照');return{done:true};}
 if(!d){
  if(forceRestore||!options.enabled||!plan.selected)return{done:true};
  if(!options.dailyLimit||(ledger.snapshot().counters.appointSwitches??0)>=options.dailyLimit){waiting(ctx,'今日活动委任切换上限为0或已用完');return{done:true};}
  key=scope+':'+digest([plan.selected.id,current,ledger.snapshot().counters.appointSwitches??0]);if(ledger.hasKey(key)){waiting(ctx,'本活动委任已处理，不重复应用');return{done:true};}
  const ticket=ledger.reserve({appointSwitches:1},{appointSwitches:options.dailyLimit},{},{uniqueKey:key,details:{scope,kind:'appointJournal',before:current,last:current,target:plan.target,eventId:plan.selected.id,eventEnd:plan.selected.end,phase:'priority',pending:null,assign:options.assign}});ledger.confirm(ticket);d=ledger.keyRecord(key).details;
 }
 let action;
 if(restore){
  if(!same(current.priors,d.before.priors))action={request:d.before.priors.length?'AppointPriorRequest':'UnAppointPriorRequest',body:{posId:d.before.priors},after:{...current,priors:d.before.priors},next:'restore'};
  else if(same(current.heroes,d.before.heroes)){ledger.updateKeyDetails(key,{...d,phase:'restored',last:current,pending:null});report({label:ctx.label,ok:true,reason:'原优先级与英雄归属已恢复'});return{done:true};}
  else{
   const misplaced=current.heroes.find(h=>!d.before.heroes.some(b=>same(h,b)));
   if(misplaced)action={request:'UnAppointHeroRequest',body:{heroId:misplaced.heroId},after:{...current,heroes:current.heroes.filter(h=>h.heroId!==misplaced.heroId)},next:'restore'};
   else {const missing=d.before.heroes.find(h=>!current.heroes.some(c=>same(c,h))),all=await read(client,'AllHero');if(!all.heroes?.some(h=>h.heroId===missing.heroId)||!table(config,'AppointPosCfg').some(r=>r.posId===missing.posId&&r.playerLevel<=player.level)){waiting(ctx,'原委任英雄或职位不再满足恢复条件');return{done:true};}action={request:'AppointHeroRequest',body:missing,after:{...current,heroes:[...current.heroes,missing].sort((a,b)=>a.posId-b.posId)},next:'restore'};}
  }
 }else if(d.phase==='priority'){
  if(same(current.priors,d.target)){d={...d,phase:d.assign?'assign':'active'};ledger.updateKeyDetails(key,d);return{done:false,progress:true};}
  action={request:'AppointPriorRequest',body:{posId:d.target},after:{...current,priors:d.target},next:d.assign?'assign':'active'};
 }else if(d.phase==='assign')action={request:'AutoAppointRequest',body:{posId:d.target},after:null,next:'active'};
 else return{done:true};
 if(!allowed()||!restore&&(forceRestore||!options.enabled||clock(client)>=d.eventEnd))return{done:true};
 const pending={before:current,after:action.after,next:action.next,request:action.request};ledger.updateKeyDetails(key,{...d,pending});
 const beforeSend=()=>allowed()&&(restore||options.enabled&&clock(client)<d.eventEnd);
 try{
  if(action.request==='AutoAppointRequest'){
   const response=await client.request(action.request,action.body,'AppointInfoResponse',10000,{beforeSend});action.after=snapshot(response,config);if(!same(action.after.priors,d.target))throw Error('自动委任返回的优先级不匹配');
  }else await client.sendWatch(action.request,action.body,{window:400,beforeSend});
  const after=snapshot(await read(client,'AppointInfo'),config);if(!same(after,action.after))throw Error('委任变化尚未按预期回读确认');
  ledger.updateKeyDetails(key,{...d,last:after,pending:null,phase:action.next});report({label:ctx.label,ok:true,reason:restore?'已确认一个恢复步骤':'已确认活动委任步骤'});return{done:false,progress:true};
 }catch(error){const rejected=error.notSent||(error.prompt&&error.request===action.request);
  ledger.updateKeyDetails(key,{...d,pending:rejected?null:{...pending,after:action.after},...(action.request==='AutoAppointRequest'&&!action.after&&!rejected?{phase:'unknown'}:{})});
  report({label:ctx.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});return{done:true};
 }
}
