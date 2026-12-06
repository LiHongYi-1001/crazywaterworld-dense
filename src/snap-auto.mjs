import { limitOrUnlimited } from './configured-limits.mjs';
import {read,table,clock,dayOf,natural,positive,digest,itemBalance,waiting} from './activity-actions.mjs';
import {exactAutomationId} from './automation-policy.mjs';
import {rewardData} from './missing-rewards.mjs';

export function snapWindow(client){
 const now=clock(client),found=[];
 for(const event of client.festivals??[])for(const sub of event.subActivity??[]){
  const start=sub.openTime||event.startTime,end=sub.closeTime||event.endTime,id=exactAutomationId(event.activityId);
  if(sub.subActivityType===22&&id&&positive(start)&&positive(end)&&start<=now&&now<end)found.push({id,start,end});
 }
 return found.length===1?found[0]:null;
}
const matchId=v=>exactAutomationId(v)||'0';
export function snapFreeAllowance(ledger,scope,day,remaining,maximum){
 if(!natural(remaining)||!positive(maximum)||remaining>maximum)return {remaining:0,reason:'服务器免费次数与当前配置不一致'};
 const key='snap-free:'+digest([scope,day]);
 const select=view=>({records:view.keyRecords({details:{scope,day}}),baseline:view.keyRecords({names:[key]})[key]?.details});
 const saved=ledger.withReadView?ledger.withReadView(select):select(ledger),records=saved.records;
 const used=Object.values(records).filter(r=>r.details?.scope===scope&&r.details.day===day&&r.details.expected?.kind==='match'&&r.details.expected.body.useDiamond===false).length;
 let baseline=saved.baseline;
 if(!baseline){const ticket=ledger.reserve({},{},{},{uniqueKey:key,details:{kind:'snapFreeBaseline',initial:remaining,last:remaining,used}});ledger.confirm(ticket);baseline=ledger.keyRecord(key).details;}
 if(remaining>baseline.last)return {remaining:0,reason:'本日服务器免费次数回涨，保留原基线等待核实'};
 if(remaining<baseline.last)ledger.updateKeyDetails(key,{...baseline,last:remaining});
 const available=Math.min(remaining,Math.max(0,baseline.initial-(used-baseline.used)));
 return {remaining:available,reason:available?'':'本日免费匹配基线额度已耗尽'};
}
async function info(client){
 const raw=await client.request('SnapInfoRequest',{},'SnapInfoResponse'),data=rewardData(raw);
 if(raw.pvpInfo)data.pvpInfo.matchId=matchId(raw.pvpInfo.matchId);
 if(raw.pvpMatch)data.pvpMatch.matchId=matchId(raw.pvpMatch.matchId);
 return data;
}
// 使用服务器给出的能量和放置限制；估值仅采用基础战力，不模拟未知卡牌或战场效果。
export function planSnapRound(state,config){
 const round=state?.round;
 if(![1,2].includes(state?.mySide)||!positive(round?.round)||!natural(round.energy)||!Array.isArray(state.zones)||!Array.isArray(state.hand))throw Error('水世界牌棋盘或回合未完整返回');
 if(state.draft?.length)return {notes:['已有手工或前次保存的草稿，保留现场等待处理']};
 const catalog=table(config,'GameCardCfg'),param=table(config,'CardGameParamCfg')[0],cap=param?.cardLimit;
 if(!positive(cap)||state.hand.length>cap)throw Error('水世界牌手牌上限未确认');
 const cards=state.hand.map(c=>({...catalog.find(r=>r.heroId===c.heroId),uid:exactAutomationId(c.uid)}));
 if(cards.some(c=>!c.uid||!natural(c.cost)||!natural(c.power))||new Set(cards.map(c=>c.uid)).size!==cards.length)throw Error('手牌编号或基础属性未确认');
 const own=state.mySide===1?'sideA':'sideB',enemy=state.mySide===1?'sideB':'sideA';
 const zones=state.zones.map(z=>{
  const lim=(state.mySide===1?z.placeLimitA:z.placeLimitB)??round.placementLimits?.find(l=>l.zoneIndex===z.zoneIndex&&l.side===state.mySide);
  if(!positive(z.zoneIndex)||!natural(z[own]?.power)||!natural(z[enemy]?.power)||!Array.isArray(z[own]?.cards)||!positive(z.cardLimit))throw Error('战场容量或双方战力未确认');
  if(lim&&(!Number.isSafeInteger(lim.limit)||lim.limit< -1||!natural(lim.costCap)))throw Error('战场本回合限制未确认');
  return {id:z.zoneIndex,slots:z.unlocked?Math.max(0,z.cardLimit-z[own].cards.length):0,limit:lim?.limit??-1,costCap:lim?.costCap??0,power:z[own].power,enemy:z[enemy].power};
 });
 const choices=round.choices??[];
 if(choices.length&&cards.length>=cap)return {notes:['手牌已满且仍有选牌提示，保留当前回合等待游戏处理']};
 const variants=choices.length?choices.slice(0,3).map((heroId,i)=>({pick:i+1,card:{...catalog.find(r=>r.heroId===heroId),uid:String(i+1)}})):[{pick:0}];
 let best=null;
 for(const variant of variants){
  if(variant.card&&(!natural(variant.card.cost)||!natural(variant.card.power)||cards.some(c=>c.uid===variant.card.uid)))continue;
  const hand=variant.card?[...cards,variant.card]:cards;
  let beam=[{energy:round.energy,placements:[],zones:zones.map(z=>({...z,placed:0}))}];
  const score=s=>s.zones.reduce((sum,z)=>sum+(z.power>z.enemy?1000:0)+Math.min(30,Math.max(-30,z.power-z.enemy))*4+z.power,0);
  for(const card of hand){
   const next=[];
   for(const node of beam){next.push(node);if(card.cost>node.energy)continue;
    for(let i=0;i<node.zones.length;i++){const z=node.zones[i];if(z.slots<=z.placed||z.limit>=0&&z.placed>=z.limit||z.costCap>0&&card.cost>z.costCap)continue;
     const copy={energy:node.energy-card.cost,placements:[...node.placements,{cardUid:card.uid,zoneIndex:z.id}],zones:node.zones.map((v,k)=>k===i?{...v,placed:v.placed+1,power:v.power+card.power}:{...v})};next.push(copy);
    }
   }
   beam=next.sort((a,b)=>score(b)-score(a)||a.energy-b.energy).slice(0,256);
  }
  const node=beam[0],value=score(node);
  if(!best||value>best.value){const placements=[...node.placements];if(variant.pick&&!placements.some(p=>p.cardUid===String(variant.pick)))placements.push({cardUid:String(variant.pick),zoneIndex:0});best={value,placements,round:round.round,energyUsed:round.energy-node.energy};}
 }
 if(!best)throw Error('没有可验证的选牌组合');
 return {...best,notes:['按基础战力估值；卡牌触发、区域效果和对手后续出牌由服务器结算，不保证最优。']};
}
function matchTime(client,config){
 const seconds=(clock(client)+28800)%86400;
 return table(config,'CardGameParamCfg')[0]?.matchTime?.some(pair=>{const to=v=>String(v).split(':').reduce((a,n)=>a*60+Number(n),0);return to(pair[0])<=seconds&&seconds<=to(pair[1]);})===true;
}
export async function readSnapPlan(client,config,options,suppliedState){
 const event=snapWindow(client);if(!event)return {actions:[],notes:['水世界牌活动窗口未确认或已结束']};
 const state=suppliedState??await info(client),actions=[],notes=[],pvp=state.pvpMatch;
 if(pvp?.state?.round&&pvp.matchId!=='0'){
  if(pvp.myTrustee)notes.push('当前匹配已由游戏托管，等待服务器推进');
  else if(options.pvp)actions.push({kind:'trustee',request:'SnapPvpToggleTrusteeRequest',body:{trustee:true},match:pvp.matchId,label:'当前匹配交由游戏托管',costs:[]});
  else notes.push('已有匹配对局，匹配续接开关未开启');
 }else if(state.pveMatch?.round){
  if(!options.pve)notes.push('已有人机对局，人机续接开关未开启');
  else {const plan=planSnapRound(state.pveMatch,config);notes.push(...plan.notes);if(plan.placements)actions.push({kind:'round',request:'SnapEndRoundRequest',body:{round:plan.round,placements:plan.placements},before:digest(state.pveMatch),label:'水世界牌第'+plan.round+'回合单步',costs:[]});}
 }else if(state.pvpInfo?.matchId&&state.pvpInfo.matchId!=='0')notes.push('匹配已在进行中，等待对局；不重复申请');
 else if(options.pvp&&matchTime(client,config)){
  const p=state.pvpInfo;if(!natural(p?.remainFree)||!natural(p?.diamondPrice))throw Error('匹配次数或价格未确认');
  if(p.remainFree>0)actions.push({kind:'match',request:'SnapStartMatchmakingRequest',body:{useDiamond:false},free:p.remainFree,label:'免费匹配一局水世界牌',costs:[]});
  else if(options.paidMatch){const cost=table(config,'CardGameParamCfg')[0]?.diamondMatchCost;if(!positive(cost)||p.diamondPrice!==cost)notes.push('付费匹配价格与配置不一致');else actions.push({kind:'match',request:'SnapStartMatchmakingRequest',body:{useDiamond:true},diamonds:cost,label:'钻石匹配一局水世界牌',costs:[{id:'RUBY',num:cost}]});}
 }else if(options.pve&&options.autoStart){
  const stock=await itemBalance(client,'活动26中秋_打牌券');
  const rate=options.rate==='max'?Math.min(10,Math.max(0,stock-options.keepCards)):Number(options.rate);
  if(natural(rate)&&rate<=10&&(options.rate!=='max'||rate>=2)&&(rate===0||stock-rate>=options.keepCards))actions.push({kind:'start',request:'SnapStartRequest',body:{rate},stock,rate,label:rate?'消耗'+rate+'张对战卡开局':'水世界牌零消耗练习开局',costs:rate?[{id:'活动26中秋_打牌券',num:rate}]:[]});
  else notes.push('对战卡不足或已达保留量');
 }
 return {event,state,actions,notes};
}
export async function snapBoardView(client,config,options={enabled:false,pve:false,pvp:false},usage={counters:{}}){
 const state=await info(client);let plan;
 try{plan=await readSnapPlan(client,config,options,state);}catch(error){plan={event:snapWindow(client),state,actions:[],notes:[error.message]};}
 const catalog=table(config,'GameCardCfg').map(c=>({heroId:c.heroId,cost:c.cost,power:c.power}));
 if(options.enabled&&!positive(limitOrUnlimited(options.dailyActions)))plan.notes.push('每日对局操作上限为0，单步不会发送');
 const action=plan.actions[0],used=usage.counters?.snapActions??0;if(options.enabled&&positive(limitOrUnlimited(options.dailyActions))&&used>=limitOrUnlimited(options.dailyActions))plan.notes.push('今日对局操作额度已用完');
 return{...plan,state,catalog,moduleEnabled:options.enabled===true,executionReady:options.enabled===true&&limitOrUnlimited(options.dailyActions)>used&&!!action,actionKey:action?digest([options,plan.event,state,action]):null,usage,checkedAt:clock(client)};
}
const confirmed=(e,plan)=>e.kind==='trustee'?plan.state?.pvpMatch?.matchId===e.match&&plan.state.pvpMatch.myTrustee===true:
 e.kind==='round'?false:
 e.kind==='start'?false:
 e.kind==='match'?!!plan.state?.pvpInfo&&plan.state.pvpInfo.matchId!=='0':false;
async function diamondBalance(client){
 const wallet=await read(client,'AllResource');
 const rows=wallet.list?.filter(row=>row.res===4);
 return rows?.length===1&&natural(rows[0].amount)?rows[0].amount:null;
}
const matchDebitEvidence='匹配状态与钻石余额回读';
const matchStateEvidence='钻石匹配已生效';
export async function serviceSnap(client,config,{player,getSettings,ledger,enabled,report}){
 const settings=getSettings(),options=settings.snap;if(!options?.enabled||!ledger||!enabled())return;
 const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];if(actor.some(v=>!v))return;
 const ctx={report,label:'水世界牌'},plan=await readSnapPlan(client,config,options);if(!plan.event)return waiting(ctx,plan.notes.join('；'));
 const scope='snap:'+actor.join(':')+':'+plan.event.id+':'+plan.event.start,day=dayOf(clock(client));
 const allowed=()=>enabled()&&client.connected&&getSettings()===settings&&getSettings().snap===options&&options.enabled&&dayOf(clock(client))===day&&digest(snapWindow(client))===digest(plan.event)&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':');
 for(const[key,r]of Object.entries(ledger.keyRecords({scopePrefix:'snap:'+actor.join(':')+':',unconfirmedOnly:true}))){if(r.confirmed||!r.details?.scope?.startsWith('snap:'+actor.join(':')+':'))continue;
  const e=r.details.expected;
  if(r.details.scope===scope&&confirmed(e,plan)&&(!e.rate||await itemBalance(client,'活动26中秋_打牌券')<=e.stock-e.rate)){
   const ruby=e.diamonds?await diamondBalance(client).catch(()=>null):null;
   if(!allowed()||e.diamonds&&(!natural(ruby)||!natural(e.rubyAfter)||ruby>e.rubyAfter))return waiting(ctx,'前次匹配的钻石扣减待确认');
   const debit=positive(e.diamonds)&&ruby===e.rubyAfter;
   const settled=e.diamonds?{...r.details,worldId:actor[0],playerId:actor[1],
    diamondBalanceBefore:e.rubyAfter+e.diamonds,...(debit?{observedDiamondDebit:e.diamonds}:{})}:undefined;
   ledger.resolveKey(key,true,settled,{expectedPendingId:r.id,
    ...(e.diamonds?{observation:debit?matchDebitEvidence:matchStateEvidence}:{})});
   return waiting(ctx,'已核实前次水世界牌操作');
  }
  return waiting(ctx,'前次水世界牌操作结果待核实，暂停新开局和匹配');
 }
 const action=plan.actions[0];if(!action)return waiting(ctx,plan.notes.join('；')||'当前无可执行对局动作');
 if(!limitOrUnlimited(options.dailyActions))return waiting(ctx,'每日对局操作上限为0');
 const counters={snapActions:1},limits={snapActions:limitOrUnlimited(options.dailyActions)},pending=ledger.pendingCounters(),resources=settings.resources;
 if(['start','match'].includes(action.kind)){counters.snapStarts=1;limits.snapStarts=limitOrUnlimited(options.dailyStarts);if(!limitOrUnlimited(options.dailyStarts))return waiting(ctx,'每日开局上限为0');}
 if(action.kind==='match'&&!action.body.useDiamond){const quota=snapFreeAllowance(ledger,scope,day,plan.state.pvpInfo.remainFree,table(config,'CardGameParamCfg')[0]?.freeMatchCount);if(!quota.remaining)return waiting(ctx,quota.reason);}
 if(action.kind==='match'&&action.body.useDiamond){if(!limitOrUnlimited(options.dailyPaidMatches))return waiting(ctx,'每日钻石匹配次数上限为0');counters.snapPaidMatches=1;limits.snapPaidMatches=limitOrUnlimited(options.dailyPaidMatches);}
 if(action.rate){counters.snapCards=action.rate;limits.snapCards=limitOrUnlimited(options.dailyCards);}
 if(action.diamonds){if(!resources.allowDiamonds||!limitOrUnlimited(options.dailyDiamondBudget))return waiting(ctx,'钻石总授权或专项预算未开启');const ruby=await diamondBalance(client);if(!natural(ruby)||ruby-(pending.diamonds??0)-action.diamonds<resources.diamondThreshold)return waiting(ctx,'钻石余额未确认或不足保留量');action.rubyAfter=ruby-action.diamonds;counters.diamonds=action.diamonds;counters.snapDiamonds=action.diamonds;limits.diamonds=limitOrUnlimited(resources.diamondDailyLimit);limits.snapDiamonds=limitOrUnlimited(options.dailyDiamondBudget);}
 const fresh=await readSnapPlan(client,config,options),{rubyAfter,...comparison}=action;if(!allowed()||digest(fresh.actions[0])!==digest(comparison))return waiting(ctx,'棋盘、价格或开局条件已变化');
 const key=scope+':'+digest([day,action,ledger.snapshot().counters.snapActions??0]);let ticket;
 const details={scope,day,expected:action,...(action.diamonds?{worldId:actor[0],playerId:actor[1],
  diamondBalanceBefore:rubyAfter+action.diamonds}:{})};
 try{ticket=ledger.reserve(counters,limits,{},{uniqueKey:key,details});}catch(error){return waiting(ctx,error.message);}
 const beforeSend=()=>{if(!allowed()||action.kind==='match'&&!matchTime(client,config))throw Object.assign(Error('水世界牌设置、活动或匹配窗口已变化'),{notSent:true});return true;};
 try{
  let reply;
  if(action.kind==='round')reply=await client.request(action.request,action.body,'SnapEndRoundResponse',15000,{beforeSend});
  else if(action.kind==='start')reply=await client.request(action.request,action.body,'SnapMatchStateResponse',15000,{beforeSend});
  else await client.sendWatch(action.request,action.body,{window:600,beforeSend});
  const after=await readSnapPlan(client,config,options);
  const done=action.kind==='round'?(!!reply?.settlement||positive(reply?.nextRound?.round)&&reply.nextRound.round>action.body.round):action.kind==='start'?(!!reply?.round&&reply.rate===action.rate):confirmed(action,after);
  if(!done||action.rate&&await itemBalance(client,'活动26中秋_打牌券')>action.stock-action.rate)throw Error('对局结果或实际耗卡未回读确认');
  const ruby=action.diamonds?await diamondBalance(client):null;
  if(action.diamonds&&(!allowed()||!natural(ruby)||ruby>action.rubyAfter))throw Error('匹配钻石扣减未确认');
  if(action.diamonds){
   const debit=ruby===action.rubyAfter;
   ledger.confirm(ticket,debit?{diamonds:action.diamonds}:null,{observation:debit?matchDebitEvidence:matchStateEvidence});
  }else ledger.confirm(ticket);
  report({label:action.label,ok:true,status:'confirmed'});
 }catch(error){const rejected=error.notSent||(error.prompt&&error.request===action.request);if(rejected)ledger.cancel(ticket);report({label:action.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});}
}
