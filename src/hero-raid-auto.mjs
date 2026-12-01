import {read,table,clock,dayOf,natural,positive,digest,waiting,hasReward,itemBalance} from './activity-actions.mjs';
import {exactAutomationId,resourceReserve} from './automation-policy.mjs';
import {activityTaskEnabled} from './activity-automation.mjs';
import {advanceRoundBlocker,dailyAdvanceRound} from './advance-rounds.mjs';
import {reconcileHeroRaidChallenge} from './hero-raid.mjs';
const current=(client,id)=>Array.isArray(client.heroRaids)?client.heroRaids.find(s=>s.raidId===id):null;
export async function readHeroRaidAuto(client,config,player,settings,records={}){
 if(!activityTaskEnabled(settings,'heroRaidAuto.enabled'))return{actions:[],notes:['英雄活动自动挂机总开关已关闭'],states:[]};
 const p=settings.heroRaidAuto,time=clock(client),actions=[],notes=[],states=[];
 const heroes=p.challenge&&p.targetStage>0?await read(client,'AllHero'):null;
 if(heroes&&!Array.isArray(heroes.heroes))throw Error('限时英雄参战状态未同步');
 const fingerprint=digest([player.power,heroes?.heroes?.map(h=>[h.heroId,h.level,h.star,h.power,h.exclusive,h.skills])]),actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':'),bag=p.orders||p.draw?await read(client,'AllItem'):null;
 if(bag&&(!Array.isArray(bag.items)||bag.items.some(r=>!natural(r.num))))throw Error('限时英雄活动库存未同步');
 const stock=new Map();for(const r of bag?.items??[])stock.set(r.itemId,(stock.get(r.itemId)??0)+r.num);
 for(const text of p.raidIds){const id=Number(text),definition=table(config,'HeroRaidCfg').find(r=>r.id===id),state=current(client,id);
  if(!definition||!state||!positive(state.startTime)||!positive(state.finishTime)||time<state.startTime||time>=state.finishTime){notes.push('活动 '+text+' 尚未同步到有效开放窗口');continue;}
  states.push(state);const scope='hero-raid-auto:'+actor+':'+id+':'+state.startTime,base={raidId:id,start:state.startTime,end:state.finishTime,scope};
  const draw=state.drawTimesInfo,order=state.order;
  if(p.claimRewards&&draw&&natural(draw.times)&&natural(draw.gotIndex)){
   const tiers=table(config,'HeroRaidLotteryTimesCfg').filter(r=>r.raidId===id&&r.index>draw.gotIndex&&draw.times>=r.reqTimes);
   if(tiers.length)actions.push({...base,kind:'drawClaim',request:'HeroRaidGotRewardRequest',response:'HeroRaidGotRewardResponse',target:Math.max(...tiers.map(r=>r.index)),before:draw.gotIndex,label:definition.name+' 累计招募奖励',costs:[]});
  }
  if(p.claimRewards&&order&&natural(order.gotOrderId)&&natural(order.gotTimes)){
   const tiers=table(config,'HeroRaidOrderRewardCfg').filter(r=>r.raidId===id&&r.orderCount<=order.gotOrderId&&r.orderCount>order.gotTimes);
   if(tiers.length)actions.push({...base,kind:'orderClaim',request:'HeroRaidGotOrderRewardRequest',response:'HeroRaidOrderResponse',target:Math.max(...tiers.map(r=>r.orderCount)),before:order.gotTimes,label:definition.name+' 累计交单奖励',costs:[]});
  }
  if(p.orders){
   const cfg=table(config,'HeroRaidOrderCfg').find(r=>r.raidId===id&&r.orderId===order?.orderId),last=Math.max(0,...table(config,'HeroRaidOrderCfg').filter(r=>r.raidId===id).map(r=>r.orderId));
   if(cfg&&positive(order.orderId)&&natural(order.gotOrderId)&&order.gotOrderId<last&&dayOf(time)-dayOf(state.startTime)+1>=cfg.unlockDay){
    const costs=new Map();for(const row of cfg.orderList??[]){if(typeof row[0]!=='string'||!positive(row[1]))throw Error('限时英雄订单消耗未确认');costs.set(row[0],(costs.get(row[0])??0)+row[1]);}
    if(costs.size&&[...costs].every(([id,num])=>!p.blockedMaterials.includes(id)&&(stock.get(id)??0)-num>=Math.max(p.keepStock,resourceReserve(settings,id))))actions.push({...base,kind:'order',request:'HeroRaidFinishOrderRequest',response:'HeroRaidOrderResponse',before:order.gotOrderId,target:order.orderId,label:definition.name+' 提交已有材料订单',costs:[...costs].map(([id,num])=>({id,num}))});else notes.push(definition.name+' 订单缺料、需保留或材料已禁用');
   }
  }
  if(p.challenge&&p.targetStage>0){
   let blocked=false,journal;
   try{journal=await reconcileHeroRaidChallenge(client,id,state,'挂机');}
   catch(error){if(error.code!=='VERIFICATION_PENDING')throw error;blocked=true;notes.push(definition.name+' '+error.message);}
   const stages=table(config,'HeroRaidStageCfg').filter(r=>r.raidId===id).sort((a,b)=>a.stageId-b.stageId),passed=state.passedStage;
   if(!natural(passed)||passed&&!stages.some(r=>r.stageId===passed))throw Error('限时英雄副本进度与配置不符');
   const next=stages.find(r=>r.stageId>passed),index=next?stages.indexOf(next)+1:0;
   if(!blocked&&next&&index<=p.targetStage){const failures=Object.values(records).filter(r=>r.confirmed&&r.details?.scope===scope&&r.details.kind==='heroRaidResult'&&r.details.stageId===next.stageId&&r.details.fingerprint===fingerprint&&!r.details.won).length;
    if(journal?.handled([id,state.startTime,next.stageId].join(':'))||Object.values(records).some(r=>r.confirmed&&r.details?.scope===scope&&r.details.kind==='heroRaidResult'&&r.details.stageId===next.stageId&&r.details.won))notes.push(definition.name+' 上次通关已确认，等待服务器进度推送，不重复挑战');
    else if(failures<p.maxFailures)actions.push({...base,kind:'battle',request:'HeroRaidChallengeRequest',response:'HeroRaidChallengeResponse',stageId:next.stageId,fingerprint,before:passed,label:definition.name+' 第'+index+'关',costs:[]});else notes.push(definition.name+' 本阵容失败已达上限，等待实际养成变化');
   }
  }
  if(p.draw&&draw&&natural(draw.times)&&natural(draw.gotIndex)&&(stock.get('英雄副本抽卡券')??0)-1>=p.keepTickets)actions.push({...base,kind:'draw',request:'HeroRaidPrizeRequest',response:'HeroRaidPrizeResponse',before:draw.times,target:draw.times+1,label:definition.name+' 使用1张已有英雄副本抽卡券',costs:[{id:'英雄副本抽卡券',num:1}],stockAfter:(stock.get('英雄副本抽卡券')??0)-1});
 }
 if(!p.enabled)notes.push('限时英雄活动常驻未启用');if(!p.dailyLimit)notes.push('每日活动操作上限为0');
 return{actions:!p.enabled||!p.dailyLimit?[]:actions,notes,states};
}
function progressed(e,s){if(!s||s.startTime!==e.start)return false;return e.kind==='battle'?s.passedStage>=e.stageId:e.kind==='draw'?s.drawTimesInfo?.times>=e.target:e.kind==='drawClaim'?s.drawTimesInfo?.gotIndex>=e.target:e.kind==='order'?s.order?.gotOrderId>=e.target:s.order?.gotTimes>=e.target;}
export async function serviceHeroRaidAuto(client,config,{player,getSettings,ledger,enabled,manualRunning=()=>false,report,advanceRounds}){
 const settings=getSettings(),p=settings.heroRaidAuto;if(!p?.enabled||!ledger||!enabled())return;
 const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];if(actor.some(v=>!v))return;const base='hero-raid-auto:'+actor.join(':')+':',ctx={report,label:'限时英雄活动'};
 const plan=await readHeroRaidAuto(client,config,player,settings,ledger.keyRecords());
 for(const[key,r]of Object.entries(ledger.keyRecords())){if(r.confirmed||!r.details?.scope?.startsWith(base))continue;const e=r.details.expected,s=current(client,e.raidId);
  if(progressed(e,s)&&(e.kind!=='draw'||await itemBalance(client,'英雄副本抽卡券')<=e.stockAfter)){ledger.resolveKey(key,true);return waiting(ctx,'已核实前次限时英雄活动进度');}return waiting(ctx,'前次限时英雄活动结果未知，暂停新动作');}
 const usage=ledger.snapshot();
 const reasonFor=a=>a.kind==='battle'?advanceRoundBlocker(usage,advanceRounds,player,'heroRaid',a.raidId,p.oncePerDay):'';
 const action=plan.actions.find(a=>!manualRunning(a.raidId)&&!reasonFor(a));
 if(!action)return waiting(ctx,plan.actions.map(reasonFor).find(Boolean)||plan.notes.join('；')||'暂无可执行动作或手动任务正在进行');
 const daily=action.kind==='battle'?dailyAdvanceRound(ledger,advanceRounds,player,'heroRaid',action.raidId,p.oncePerDay):null;
 if(action.kind==='draw'&&!p.dailyTickets)return waiting(ctx,'每日英雄副本抽卡券上限为0');
 const day=dayOf(clock(client)),state=current(client,action.raidId),version=digest(state);
 const allowed=()=>enabled()&&client.connected&&getSettings()===settings&&getSettings().heroRaidAuto===p&&p.enabled&&!manualRunning(action.raidId)&&dayOf(clock(client))===day&&clock(client)>=action.start&&clock(client)<action.end&&current(client,action.raidId)?.startTime===action.start&&current(client,action.raidId)?.finishTime===action.end&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':');
 const fresh=await readHeroRaidAuto(client,config,player,settings,ledger.keyRecords());if(!allowed()||!fresh.actions.some(a=>digest(a)===digest(action))||digest(current(client,action.raidId))!==version)return waiting(ctx,'英雄活动进度或库存已变化');
 const key=action.scope+':'+digest([action,day,ledger.snapshot().counters.heroRaidActions??0]);let ticket;
 try{
  const reservation=daily?.reservation()??{};
  ticket=ledger.reserve({heroRaidActions:1,...(action.kind==='draw'?{heroRaidTickets:1}:{}),...reservation.counters},
   {heroRaidActions:p.dailyLimit,...(action.kind==='draw'?{heroRaidTickets:p.dailyTickets}:{}),...reservation.limits},
   {},{uniqueKey:key,details:{scope:action.scope,expected:action,...reservation.details}});
 }catch(error){return waiting(ctx,error.message);}
 const beforeSend=()=>{if(!allowed()||daily&&(!daily.current()||ticket.day!==daily.day)||digest(current(client,action.raidId))!==version)throw Object.assign(Error('英雄活动设置或进度已变化'),{notSent:true});return true;};
 try{
  const body={raidId:action.raidId,...(action.kind==='battle'?{stageId:action.stageId}:action.kind==='draw'?{times:1}:{})},reply=await client.request(action.request,body,action.response,15000,{beforeSend});
  daily?.markStarted();
  let won;
  if(action.kind==='battle'){if(reply.raidId!==action.raidId||reply.stageId!==action.stageId)throw Error('英雄副本战斗回包不匹配');won=!!reply.reward||current(client,action.raidId)?.passedStage>=action.stageId;const result=ledger.reserve({},{},{},{uniqueKey:key+':result',details:{scope:action.scope,kind:'heroRaidResult',stageId:action.stageId,fingerprint:action.fingerprint,won}});ledger.confirm(result);}
  else{
   if(!hasReward(reply)&&!reply.heroIds?.length)throw Error('英雄活动奖励回包未确认');const after=current(client,action.raidId);if(!after||after.startTime!==action.start)throw Error('英雄活动周期已变化');
   if(['draw','drawClaim'].includes(action.kind)){if(!reply.gotInfo||!natural(reply.gotInfo.times)||!natural(reply.gotInfo.gotIndex))throw Error('英雄活动招募进度未确认');if(action.kind==='draw'&&reply.gotInfo.times<action.target||action.kind==='drawClaim'&&reply.gotInfo.gotIndex<action.target)throw Error('英雄活动招募回包进度不足');if(!after.drawTimesInfo||after.drawTimesInfo.times<=reply.gotInfo.times&&after.drawTimesInfo.gotIndex<=reply.gotInfo.gotIndex)after.drawTimesInfo={...reply.gotInfo};}
   else{if(!reply.order||!natural(reply.order.gotOrderId)||!natural(reply.order.gotTimes))throw Error('英雄活动订单进度未确认');if(action.kind==='order'&&reply.order.gotOrderId<action.target||action.kind==='orderClaim'&&reply.order.gotTimes<action.target)throw Error('英雄活动订单回包进度不足');if(!after.order||after.order.gotOrderId<=reply.order.gotOrderId&&after.order.gotTimes<=reply.order.gotTimes)after.order={...reply.order};}
   if(!progressed(action,after)||action.kind==='draw'&&await itemBalance(client,'英雄副本抽卡券')>action.stockAfter)throw Error('英雄活动实际进度或耗券未确认');
  }
  ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed',...(action.kind==='battle'?{reason:won?'已确认通关，等待推送同步下一关':'本关未通关，累计失败次数'}:{})});
 }catch(error){const rejected=error.notSent||error.prompt&&error.request===action.request;if(rejected)ledger.cancel(ticket);else daily?.markStarted();report({label:action.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});}
}
