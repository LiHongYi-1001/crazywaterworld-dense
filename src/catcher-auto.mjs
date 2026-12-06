import { limitOrUnlimited } from './configured-limits.mjs';
import {serviceCatcherPhysics} from './catcher-play.mjs';
import {catcherModelConfig} from './catcher-physics.mjs';
import {read,table,clock,dayOf,positive,natural,digest,itemBalance,hasReward,waiting} from './activity-actions.mjs';
import {exactAutomationId,automationWireId} from './automation-policy.mjs';
function windowFor(client){const now=clock(client),found=[];for(const event of client.festivals??[]){if(!event.subActivity?.some(s=>[22,24].includes(s.subActivityType)))continue;for(const sub of event.subActivity??[]){const id=exactAutomationId(event.activityId),start=sub.openTime||event.startTime,end=sub.closeTime||event.endTime,open=event.openTime||event.startTime;if(sub.subActivityType===7&&id&&positive(start)&&positive(end)&&positive(open)&&start<=now&&now<end)found.push({id,start,end,open});}}return found.length===1?found[0]:null;}
export async function readCatcherPlan(client,config,options){
 const event=windowFor(client),actions=[],notes=[];if(!event)return{actions,notes:['双节海底捞月活动窗口未确认或已结束']};
 const body={activityId:automationWireId(event.id)},state=await read(client,'CatcherInfo',body);
 if(!Array.isArray(state.stage)||!Number.isSafeInteger(state.currentStage)||state.currentStage< -1||state.stage.some(s=>!positive(s.stage)||!natural(s.maxStar)||s.maxStar>3||!natural(s.unlockDay)))throw Error('捞月关卡、星级或当前局未同步');
 if(state.currentStage>0)return{event,state,actions,notes:['存在第'+state.currentStage+'关未完局，请先在游戏内续接；保留现场，不重复开局或扫荡']};
 const day=dayOf(clock(client))-dayOf(event.open)+1,stages=state.stage.filter(s=>(s.unlockDay||1)<=day&&table(config,'MinigameMinerStageCfg').some(c=>c.stage===s.stage)).sort((a,b)=>a.stage-b.stage);
 const unfinished=stages.find(s=>s.maxStar<3),target=options.autoPlay&&positive(options.playTargetStage)?stages.find(s=>s.stage<=options.playTargetStage&&s.maxStar<options.playStars):null;
 if(target){catcherModelConfig(config,target.stage);const stock=await itemBalance(client,'活动26中秋_捞月钩');if(stock-1<options.keepHooks)notes.push('捞月钩已达保留线');else actions.push({kind:'playStart',request:'CatcherStartRequest',body:{...body,stage:target.stage},stock,beforeStar:target.maxStar,label:'为捞月第'+target.stage+'关建立本地物理场景并闯关',costs:[{id:'活动26中秋_捞月钩',num:1}]});notes.push('仅对本工具当前连接新开的局建立可回放场景；原游戏端旧局不猜几何。先模拟达标再耗钩，服务器星级与模型不符则暂停。');}
 else if(unfinished&&!options.sweepBeforeComplete)notes.push('第'+unfinished.stage+'关尚未三星，闯关优先；自动物理闯关未开启或目标范围未覆盖，请先配置或在游戏内完成');
 else if(options.sweep){const target=options.stage?stages.find(s=>s.stage===options.stage&&s.maxStar===3):stages.filter(s=>s.maxStar===3).at(-1);if(!target)notes.push('目标关卡未确认三星或尚未按活动日开放');else{const stock=await itemBalance(client,'活动26中秋_捞月钩');if(stock-1<options.keepHooks)notes.push('捞月钩已达保留线');else actions.push({kind:'sweep',request:'CatcherSweepRequest',body:{...body,stage:target.stage},stock,label:'扫荡已三星捞月第'+target.stage+'关',costs:[{id:'活动26中秋_捞月钩',num:1}]});}}
 return{event,state,actions,notes};
}
export async function serviceCatcher(client,config,{player,getSettings,ledger,enabled,report,schedule,setTimer,clearTimer}){
 const settings=getSettings(),options=settings.catcher;if(!options?.enabled||!ledger||!enabled())return;
 const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];if(actor.some(v=>!v))return;
 if(await serviceCatcherPhysics(client,config,{player,getSettings,ledger,enabled,report,schedule,setTimer,clearTimer,currentWindow:()=>windowFor(client),readPlan:()=>readCatcherPlan(client,config,options)}))return;
 const ctx={report,label:'海底捞月'},plan=await readCatcherPlan(client,config,options);if(!plan.event)return waiting(ctx,plan.notes.join('；'));
 const base='catcher:'+actor.join(':')+':',scope=base+plan.event.id+':'+plan.event.start,day=dayOf(clock(client));
 const allowed=()=>enabled()&&client.connected&&getSettings()===settings&&getSettings().catcher===options&&options.enabled&&digest(windowFor(client))===digest(plan.event)&&dayOf(clock(client))===day&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':');
 const previous=view=>{
  const pending=Object.entries(view.keyRecords({scopePrefix:base,unconfirmedOnly:true}))
    .find(([,r])=>!r.confirmed&&r.details?.scope?.startsWith(base));
  const receipt=pending?.[1].details.scope===scope ? view.keyRecords({names:[pending[0]+':receipt']})[pending[0]+':receipt'] : null;
  return {pending,receipt};
 };
 const {pending,receipt}=ledger.withReadView?ledger.withReadView(previous):previous(ledger);
 if(pending){const[key,r]=pending;
  if(r.details.scope===scope&&receipt?.confirmed&&await itemBalance(client,'活动26中秋_捞月钩')<=r.details.expected.stock-1){ledger.resolveKey(key,true);return waiting(ctx,'已核实前次捞月扫荡');}
  return waiting(ctx,'前次捞月扫荡奖励或耗钩待核实，不重复消耗');
 }
 const action=plan.actions[0];if(!action)return waiting(ctx,plan.notes.join('；')||'暂无已确认可执行捞月动作');if(!limitOrUnlimited(options.dailyLimit))return waiting(ctx,'每日捞月耗钩上限为0');
 const fresh=await readCatcherPlan(client,config,options);if(!allowed()||digest(fresh.actions[0])!==digest(action))return waiting(ctx,'捞月关卡、未完局或资源已变化');
 const key=scope+':'+digest([action,ledger.snapshot().day,ledger.snapshot().counters.catcherHooks??0]);let ticket;
 try{ticket=ledger.reserve({catcherHooks:1},{catcherHooks:limitOrUnlimited(options.dailyLimit)},{},{uniqueKey:key,details:{scope,expected:action}});}catch(error){return waiting(ctx,error.message);}
 try{
  const beforeSend=()=>{if(!allowed())throw Object.assign(Error('捞月设置或活动窗口已变化'),{notSent:true});return true;};
  const reply=await client.request(action.request,action.body,'CatcherSweepResponse',10000,{beforeSend});if(!hasReward(reply))throw Error('捞月扫荡奖励回执未确认');
  const receipt=ledger.reserve({},{},{},{uniqueKey:key+':receipt',details:{kind:'catcherReceipt'}});ledger.confirm(receipt);
  if(await itemBalance(client,'活动26中秋_捞月钩')>action.stock-1)throw Error('捞月钩实际扣减未确认');
  ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed'});
 }catch(error){const rejected=error.notSent||(error.prompt&&error.request===action.request);if(rejected)ledger.cancel(ticket);report({label:action.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});}
}

export {windowFor as catcherWindow};
