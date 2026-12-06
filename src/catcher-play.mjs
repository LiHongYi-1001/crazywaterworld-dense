import { limitOrUnlimited } from './configured-limits.mjs';
import {createCatcherScene,solveCatcherScene,replayCatcherScene,catcherModelConfig,CATCHER_MODEL_VERSION} from './catcher-physics.mjs';
import {read,clock,dayOf,digest,itemBalance,natural,positive,waiting} from './activity-actions.mjs';import {exactAutomationId,automationWireId} from './automation-policy.mjs';
const owners=new WeakMap(),timers=new WeakMap();
export function cancelCatcherPhysics(client){const task=timers.get(client);if(task){task.clear(task.timer);timers.delete(client);}}
function journal(ledger,base){return Object.entries(ledger.keyRecords({kinds:['catcherPlay'],scopePrefix:base})).filter(([,r])=>r.details?.kind==='catcherPlay'&&r.details.scope?.startsWith(base)&&r.details.phase!=='finished').at(-1);}
export function catcherPlayStatus(ledger,player){const base='catcher:'+exactAutomationId(player.worldId)+':'+exactAutomationId(player.playerId)+':',entry=journal(ledger,base);return entry?{phase:entry[1].details.phase,stage:entry[1].details.stage,modelStars:entry[1].details.result?.stars,startedAtMs:entry[1].details.startedAtMs}:null;}
export async function serviceCatcherPhysics(client,config,ctx){
 const {player,getSettings,ledger,enabled,report,currentWindow,readPlan,schedule=work=>work(),setTimer=setTimeout,clearTimer=clearTimeout,finishOnly=false,expectedKey}=ctx,settings=getSettings(),p=settings.catcher;
 const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];if(actor.some(v=>!v)||!ledger)return false;const base='catcher:'+actor.join(':')+':',entry=journal(ledger,base),key=entry?.[0],record=entry?.[1],d=record?.details,label={report,label:'海底捞月物理闯关'};
 if(expectedKey&&key!==expectedKey)return true;if(!p.autoPlay&&!entry)return false;
 const event=currentWindow(),sameActor=()=>actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':'),allowed=()=>enabled()&&client.connected&&getSettings()===settings&&getSettings().catcher===p&&p.enabled&&p.autoPlay&&sameActor();
 if(entry){
  if(!p.autoPlay){cancelCatcherPhysics(client);return d.phase==='diverged'?false:(waiting(label,'物理闯关已关闭，保留已有局和本地回放，不自动结算'),true);}
  if(!allowed()||digest(event)!==digest(d.event)){cancelCatcherPhysics(client);waiting(label,'账号、设置或活动已变化，保留本地回放及未完局');return true;}
  if(d.phase==='diverged'){waiting(label,'服务器星级与物理模型不一致，已停止新闯关；请先核对回放');return true;}
  if(d.phase==='ending'||d.phase==='end-unknown'){waiting(label,'前次物理结算结果未知，保留原回放，不重复提交结束或开新局');return true;}
  if(!d.scene||!d.result){waiting(label,'前次开局没有完整奖励/场景回执，请在游戏内续接，不猜测旧局几何');return true;}
  const own=owners.get(client);if(!own||own.key!==key||own.socket!==client.socket){cancelCatcherPhysics(client);waiting(label,'连接已更换，协议无局号可核实；保存本地回放，旧局留待游戏内处理');return true;}
  const state=await read(client,'CatcherInfo',{activityId:automationWireId(d.event.id)}),stock=await itemBalance(client,'活动26中秋_捞月钩');
  if(state.currentStage!==d.stage||stock!==d.stockAfter){cancelCatcherPhysics(client);waiting(label,'当前局或捞月钩数量与本工具开局回执不一致，保留现场，不提交旧回放');return true;}
  if(!record.confirmed){ledger.resolveKey(key,true);}
  const due=d.startedAtMs+d.result.elapsed*1000+250,now=Date.now()+(client.serverClockOffsetMs||0);
  if(now<due){
   if(!timers.has(client)){const task={timer:null,clear:clearTimer};task.timer=setTimer(async()=>{if(timers.get(client)!==task)return;timers.delete(client);try{await schedule(()=>serviceCatcherPhysics(client,config,{...ctx,finishOnly:true,expectedKey:key}));}catch(error){report({label:label.label,ok:false,status:'pending',error:error.message});}},Math.max(1,due-now));task.timer?.unref?.();timers.set(client,task);}
   waiting(label,'已建立可回放场景，模型预计'+d.result.stars+'星；等待实际物理时长结束，不提前结算');return true;
  }
  cancelCatcherPhysics(client);replayCatcherScene(d.scene,d.result);if(d.result.version!==CATCHER_MODEL_VERSION)throw Error('捞月模型版本变化，不能结算旧场景');
  const fresh=await read(client,'CatcherInfo',{activityId:automationWireId(d.event.id)});if(!allowed()||digest(currentWindow())!==digest(d.event)||fresh.currentStage!==d.stage||await itemBalance(client,'活动26中秋_捞月钩')!==d.stockAfter){waiting(label,'结算前局面或授权变化，保留回放');return true;}
  const beforeSend=()=>{if(!allowed()||digest(currentWindow())!==digest(d.event)||owners.get(client)?.key!==key||owners.get(client).socket!==client.socket)throw Object.assign(Error('捞月结算已撤销'),{notSent:true});return true;};
  ledger.updateKeyDetails(key,{...d,phase:'ending'});
  try{
   const reply=await client.request('CatcherEndRequest',{activityId:automationWireId(d.event.id),stage:d.stage,hookedRewardIds:d.result.hookedRewardIds,hookedObjectIds:d.result.hookedObjectIds},'CatcherEndResponse',15000,{beforeSend});
   if(!natural(reply.star)||reply.star>3||!natural(reply.maxStar)||reply.maxStar<reply.star||reply.maxStar<d.beforeStar)throw Error('捞月结算星级回执无效');
   const after=await read(client,'CatcherInfo',{activityId:automationWireId(d.event.id)}),stage=after.stage?.find(r=>r.stage===d.stage);if(![-1,0].includes(after.currentStage)||!stage||stage.maxStar<reply.maxStar)throw Error('捞月关卡星级及旧局结束未回读确认');
   const diverged=reply.star!==d.result.stars;ledger.updateKeyDetails(key,{...d,phase:diverged?'diverged':'finished',serverStar:reply.star,serverMaxStar:reply.maxStar,finishedAt:clock(client)});report({label:'海底捞月第'+d.stage+'关',ok:!diverged,status:'confirmed',reason:diverged?'服务器确认'+reply.star+'星，与模型'+d.result.stars+'星不同，停止新闯关待核':'服务器确认'+reply.star+'星；实际抓取列表来自逐帧碰撞回放'});
  }catch(error){const rejected=error.notSent||error.prompt&&error.request==='CatcherEndRequest';ledger.updateKeyDetails(key,{...d,phase:rejected?'playing':'end-unknown'});report({label:label.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});}
  return true;
 }
 if(finishOnly||!allowed()||!event)return false;
 const pending=Object.values(ledger.keyRecords({scopePrefix:base,unconfirmedOnly:true})).some(r=>!r.confirmed&&r.details?.scope?.startsWith(base));if(pending)return false;
 const plan=await readPlan(),action=plan.actions.find(a=>a.kind==='playStart');if(!action)return false;if(!limitOrUnlimited(p.dailyLimit)){waiting(label,'每日耗钩上限为0，不开物理闯关新局');return true;}
 const spec=catcherModelConfig(config,action.body.stage),seed=parseInt(digest([actor,event,action.body.stage,dayOf(clock(client)),ledger.snapshot().counters.catcherHooks??0,Math.floor(clock(client)/300)]).slice(0,8),16),dummy=Array.from({length:spec.rewardCount},(_,i)=>({id:i+1,asset:{id:'模型占位，不发游戏',num:1}}));
 const predicted=solveCatcherScene(createCatcherScene(config,action.body.stage,dummy,seed));if(predicted.stars<p.playStars){waiting(label,'当前合法物理场景模型未达到目标星级，未消耗捞月钩；稍后重算');return true;}
 const fresh=await readPlan(),day=dayOf(clock(client));if(!allowed()||digest(currentWindow())!==digest(event)||!fresh.actions.some(a=>digest(a)===digest(action)))return true;
 const scope=base+event.id+':'+event.start,newKey=scope+':play:'+digest([day,action,seed,ledger.snapshot().counters.catcherHooks??0]);let ticket;
 try{ticket=ledger.reserve({catcherHooks:1},{catcherHooks:limitOrUnlimited(p.dailyLimit)},{},{uniqueKey:newKey,details:{kind:'catcherPlay',scope,phase:'starting',event,stage:action.body.stage,beforeStar:action.beforeStar,stockBefore:action.stock,stockAfter:action.stock-1,seed,day,modelVersion:CATCHER_MODEL_VERSION}});}catch(error){waiting(label,error.message);return true;}
 const beforeSend=()=>{if(!allowed()||dayOf(clock(client))!==day||digest(currentWindow())!==digest(event))throw Object.assign(Error('捞月开局已撤销'),{notSent:true});return true;};
 try{
  const reply=await client.request('CatcherStartRequest',action.body,'CatcherStartResponse',15000,{beforeSend}),scene=createCatcherScene(config,action.body.stage,reply.rewardItem,seed),result=solveCatcherScene(scene);replayCatcherScene(scene,result);
  const details={...ledger.keyRecord(newKey).details,phase:'playing',scene,result,startedAtMs:Date.now()+(client.serverClockOffsetMs||0)};ledger.updateKeyDetails(newKey,details);owners.set(client,{key:newKey,socket:client.socket});
  const state=await read(client,'CatcherInfo',{activityId:automationWireId(event.id)});if(state.currentStage!==action.body.stage||await itemBalance(client,'活动26中秋_捞月钩')!==action.stock-1)throw Error('物理新局或捞月钩实际扣减未确认');ledger.confirm(ticket);
  return serviceCatcherPhysics(client,config,{...ctx,finishOnly:true,expectedKey:newKey});
 }catch(error){const rejected=error.notSent||error.prompt&&error.request==='CatcherStartRequest';if(rejected)ledger.cancel(ticket);report({label:label.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});return true;}
}
