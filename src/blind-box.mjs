import { limitOrUnlimited } from './configured-limits.mjs';
import {read,table,clock,dayOf,positive,natural,digest,itemBalance,waiting} from './activity-actions.mjs';
import {exactAutomationId,automationWireId} from './automation-policy.mjs';
function windowFor(client){const now=clock(client),found=[];for(const row of client.festivals??[])for(const sub of row.subActivity??[]){const id=exactAutomationId(row.activityId),start=sub.openTime||row.startTime,end=sub.closeTime||row.endTime;if(sub.subActivityType===24&&id&&positive(start)&&positive(end)&&start<=now&&now<end)found.push({id,start,end});}return found.length===1?found[0]:null;}
export async function readBlindBoxPlan(client,config,options){
 const event=windowFor(client),actions=[],notes=[];if(!event)return{actions,notes:['盲盒活动窗口未确认或已结束']};
 const body={activityId:automationWireId(event.id)},state=await read(client,'BlindBoxDetail',body);
 if(!natural(state.claimedId)||!natural(state.stat?.totalRound)||!natural(state.stat.totalScore)||!natural(state.stat.guaranteeRemain)||!natural(state.stat.hiddenPrizeCount))throw Error('盲盒轮次或积分未完整返回');
 const active=Array.isArray(state.round?.prizeType)&&state.round.prizeType.length>0;
 if(active){
  const opened=state.round.opened;if(!Array.isArray(opened)||opened.some(r=>!positive(r.boxIndex)||r.boxIndex>12||!positive(r.prizeType))||new Set(opened.map(r=>r.boxIndex)).size!==opened.length)throw Error('盲盒已开位置无效');
  const index=Array.from({length:12},(_,i)=>i+1).find(i=>!opened.some(r=>r.boxIndex===i));
  if(index)actions.push({kind:'open',request:'BlindBoxOpenRequest',response:'BlindBoxOpenResponse',body:{...body,boxIndex:index},index,before:state.stat.totalRound,prizes:state.round.prizeType,label:'续接盲盒：打开第'+index+'盒',costs:[]});
  else notes.push('本轮12个位置都已打开但仍未结算，等待服务器更新');
 }else{
  const eligible=table(config,'NationalDayBlindBoxScoreRewardCfg').filter(r=>positive(r.id)&&natural(r.score)&&r.id>state.claimedId&&state.stat.totalScore>=r.score);
  if(options.claimReward&&eligible.length)actions.push({kind:'claim',request:'ClaimBlindBoxScoreRewardRequest',body,goal:Math.max(...eligible.map(r=>r.id)),label:'领取盲盒达标积分奖励',costs:[]});
  else if(options.autoStart){const stock=await itemBalance(client,'活动26中秋_盲盒卡');if(stock-1>=options.keepCards)actions.push({kind:'start',request:'BlindBoxStartRequest',response:'BlindBoxStartResponse',body,before:state.stat.totalRound,stock,label:'使用1张盲盒卡开启新一轮',costs:[{id:'活动26中秋_盲盒卡',num:1}]});else notes.push('盲盒卡已达保留线');}
 }
 return{actions,notes,event,state};
}
const matches=(e,state)=>e.kind==='claim'?state?.claimedId>=e.goal:e.kind==='open'?state?.stat?.totalRound>e.before||state?.stat?.totalRound===e.before&&digest(state.round?.prizeType)===digest(e.prizes)&&state.round?.opened?.some(r=>r.boxIndex===e.index):e.kind==='start'?state?.stat?.totalRound===e.before&&state.round?.prizeType?.length>0:false;
export async function serviceBlindBox(client,config,{player,getSettings,ledger,enabled,report}){
 const settings=getSettings(),options=settings.blindBox;if(!options?.enabled||!ledger||!enabled())return;
 const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];if(actor.some(v=>!v))return;
 const ctx={report,label:'双节盲盒'},plan=await readBlindBoxPlan(client,config,options);if(!plan.event)return waiting(ctx,plan.notes.join('；'));
 const base='blind-box:'+actor.join(':')+':',scope=base+plan.event.id+':'+plan.event.start;
 const actionDay=dayOf(clock(client));
 const allowed=()=>dayOf(clock(client))===actionDay&&enabled()&&client.connected&&getSettings()===settings&&getSettings().blindBox===options&&options.enabled&&digest(windowFor(client))===digest(plan.event)&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':');
 for(const[key,r]of Object.entries(ledger.keyRecords({scopePrefix:base,unconfirmedOnly:true}))){if(r.confirmed||!r.details?.scope?.startsWith(base))continue;const e=r.details.expected;
  if(r.details.scope===scope&&matches(e,plan.state)&&(e.kind!=='start'||await itemBalance(client,'活动26中秋_盲盒卡')<=e.stock-1)){ledger.resolveKey(key,true);return waiting(ctx,'已核实前次盲盒操作');}
  return waiting(ctx,'前次盲盒结果待核实，不重复开局或开盒');
 }
 const action=plan.actions[0];if(!action)return waiting(ctx,plan.notes.join('；')||'当前没有可执行盲盒动作');
 if(!limitOrUnlimited(options.dailyActions))return waiting(ctx,'每日盲盒操作上限为0');
 const counters={blindBoxActions:1},limits={blindBoxActions:limitOrUnlimited(options.dailyActions)};if(action.kind==='start'){if(!limitOrUnlimited(options.dailyStarts))return waiting(ctx,'每日盲盒开局上限为0');counters.blindBoxCards=1;limits.blindBoxCards=limitOrUnlimited(options.dailyStarts);}
 const fresh=await readBlindBoxPlan(client,config,options);if(!allowed()||digest(fresh.actions[0])!==digest(action))return waiting(ctx,'盲盒局状态或资源已变化');
 const key=scope+':'+digest([action,ledger.snapshot().day,ledger.snapshot().counters.blindBoxActions??0]);let ticket;
 try{ticket=ledger.reserve(counters,limits,{},{uniqueKey:key,details:{scope,expected:action}});}catch(error){return waiting(ctx,error.message);}
 const beforeSend=()=>{if(!allowed())throw Object.assign(Error('盲盒设置或活动窗口已变化'),{notSent:true});return true;};
 try{
  if(action.response){const reply=await client.request(action.request,action.body,action.response,10000,{beforeSend});if(action.kind==='open'&&!positive(reply.prizeType)||action.kind==='start'&&!reply.prizeType?.length)throw Error('盲盒回包不完整');}
  else await client.sendWatch(action.request,action.body,{window:500,beforeSend});
  const after=await readBlindBoxPlan(client,config,options);if(!matches(action,after.state)||action.kind==='start'&&await itemBalance(client,'活动26中秋_盲盒卡')>action.stock-1)throw Error('盲盒操作或耗卡尚未回读确认');
  ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed'});
 }catch(error){const rejected=error.notSent||(error.prompt&&error.request===action.request);if(rejected)ledger.cancel(ticket);report({label:action.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});}
}
