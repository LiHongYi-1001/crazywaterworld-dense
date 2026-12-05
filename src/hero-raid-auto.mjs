import { limitOrUnlimited } from './configured-limits.mjs';
import {read,table,clock,dayOf,natural,positive,digest,waiting,hasReward,itemBalance} from './activity-actions.mjs';
import {exactAutomationId,resourceReserve} from './automation-policy.mjs';
import {activityTaskEnabled} from './activity-automation.mjs';
import {advanceRoundBlocker,dailyAdvanceRound} from './advance-rounds.mjs';
import {heroRaidStages,reconcileHeroRaidChallenge,rememberHeroRaidWin,restoreHeroRaidProgress} from './hero-raid.mjs';
import {DEMAND_SOURCES} from './automation-settings.mjs';
import {readInventoryReservations} from './inventory-reservations.mjs';
import {pendingRadarMaterials as pendingMaterials,radarStockVersion as materialVersion} from './radar-materials.mjs';
import {checkOrderMaterials} from './order-material-check.mjs';
import {orderSpendDetails} from './order-material-spends.mjs';
const current=(client,id)=>Array.isArray(client.heroRaids)?client.heroRaids.find(s=>s.raidId===id):null;
const sourceNames=new Map(DEMAND_SOURCES);

function orderMaterialBlockers(costs, stock, planned, settings, reservations, pending) {
 const result=[], p=settings.heroRaidAuto;
 for(const [id,num] of costs){
  if(p.blockedMaterials.includes(id)){result.push(id+' 已禁用交付');continue;}
  if(pending.has(id)){result.push(id+' 有前次材料消耗待确认，暂缓交付');continue;}
  const owned=stock.get(id)??0, floor=Math.max(p.keepStock,resourceReserve(settings,id));
  const prior=planned.get(id)??0;
  const available=Math.max(0,Math.min(owned-floor,reservations?.available('heroRaid',id)??owned)-prior);
  if(available>=num)continue;
  const reasons=[];
  if(floor)reasons.push('库存保留 '+floor);
  if(reservations){
   for(const [source,items] of reservations.bySource){
    if(source==='heroRaid'||reservations.rank(source)>reservations.rank('heroRaid'))continue;
    const held=(items.get(id)??0)+(reservations.inputHolds.get(source)?.get(id)??0);
    if(held)reasons.push((sourceNames.get(source)??source)+'预留 '+held);
   }
  }
  if(prior)reasons.push('本次前序订单占用 '+prior);
  result.push([id+'需 '+num,'库存 '+owned,...reasons,'本单可用 '+available].join('，'));
 }
 return result;
}

export async function readHeroRaidAuto(client,config,player,settings,records,ledger,{persist=false,advanceRounds,manualRunning}={}){
 if(!activityTaskEnabled(settings,'heroRaidAuto.enabled'))return{actions:[],notes:['英雄活动自动挂机总开关已关闭'],states:[]};
 const p=settings.heroRaidAuto,time=clock(client),actions=[],notes=[],states=[];
 const prefix='hero-raid-auto:'+exactAutomationId(player.worldId)+':'+exactAutomationId(player.playerId)+':';
 records??=ledger?.keyRecords({prefixes:[prefix],...(p.challenge?{}:{unconfirmedOnly:true})})??{};
 if(p.challenge&&p.targetStage>0){
  for(const id of p.raidIds.map(Number))
   restoreHeroRaidProgress(client,player,current(client,id),heroRaidStages(config,id),{records});
 }
 const outstanding=Object.entries(records).filter(([key,r])=>!r.confirmed&&!r.details?.orderHoldReleased&&key.startsWith(prefix)&&r.details?.expected);
 const heroes=p.challenge&&p.targetStage>0?await read(client,'AllHero'):null;
 if(heroes&&!Array.isArray(heroes.heroes))throw Error('限时英雄参战状态未同步');
 const orderVersion=p.orders?materialVersion(client):null;
 const planned=new Map();let allocation,allocationError,pending;
 const fingerprint=digest([player.power,heroes?.heroes?.map(h=>[h.heroId,h.level,h.star,h.power,h.exclusive,h.skills])]),actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':'),bag=p.orders||p.draw||outstanding.some(([,r])=>r.details.expected.kind==='order')?await read(client,'AllItem'):null;
 if(bag&&(!Array.isArray(bag.items)||bag.items.some(r=>!natural(r.num))))throw Error('限时英雄活动库存未同步');
 const stock=new Map();for(const r of bag?.items??[])stock.set(r.itemId,(stock.get(r.itemId)??0)+r.num);
 let holds;
 if(outstanding.length){
  if(outstanding.some(([,r])=>r.details.expected.kind==='order'))holds=await checkOrderMaterials(client,player,ledger,bag,{persist,inventoryAt:time});
  const pendingAction=outstanding.find(([key])=>!holds?.released.has(key));
  if(pendingAction)return{actions:[],notes:['前次限时英雄活动结果待核实，暂停新动作'],states:[],pendingAction};
 }
 for(const text of p.raidIds){const id=Number(text),definition=table(config,'HeroRaidCfg').find(r=>r.id===id),state=current(client,id);
  if(!definition||!state||!positive(state.startTime)||!positive(state.finishTime)||time<state.startTime||time>=state.finishTime){notes.push('活动 '+text+' 尚未同步到有效开放窗口');continue;}
  states.push(state);
  if(manualRunning?.(id)){notes.push(definition.name+' 手动副本任务正在进行，挂机等待');continue;}
  const scope='hero-raid-auto:'+actor+':'+id+':'+state.startTime,base={raidId:id,start:state.startTime,end:state.finishTime,scope};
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
   if(cfg&&positive(order.orderId)&&natural(order.gotOrderId)&&order.gotOrderId<order.orderId&&order.gotOrderId<last&&dayOf(time)-dayOf(state.startTime)+1>=cfg.unlockDay){
    const costs=new Map();for(const row of cfg.orderList??[]){if(typeof row[0]!=='string'||!positive(row[1]))throw Error('限时英雄订单消耗未确认');costs.set(row[0],(costs.get(row[0])??0)+row[1]);}
    if(!costs.size){notes.push(definition.name+' 订单材料清单未同步');}
    else {
     if(allocation===undefined&&!allocationError){
      try{
       const priority=settings.factory?.demandPriority;
       if(!Array.isArray(priority))throw Error('材料需求优先级未同步');
       allocation=priority.length&&priority[0]!=='heroRaid'
        ? (await readInventoryReservations(client,config,settings,player,ledger,'heroRaid',{replies:{AllItemRequest:bag}}))?.reservations : null;
       if(allocation===undefined)throw Error('高优需求预留未同步');
       holds??=await checkOrderMaterials(client,player,ledger,bag,{persist,inventoryAt:time});
       pending=holds.held;
      }catch(error){allocationError=error.message;}
     }
     const blockers=allocationError?[allocationError]:orderMaterialBlockers(costs,stock,planned,settings,allocation,pending);
     if(blockers.length)notes.push(...blockers.map(reason=>definition.name+' 订单受限：'+reason));
     else{
      actions.push({...base,kind:'order',request:'HeroRaidFinishOrderRequest',response:'HeroRaidOrderResponse',before:order.gotOrderId,target:order.orderId,label:definition.name+' 提交已有材料订单',costs:[...costs].map(([id,num])=>({id,num}))});
      for(const [id,num] of costs)planned.set(id,(planned.get(id)??0)+num);
     }
    }
   }
  }
  if(p.challenge&&p.targetStage>0){
   let blocked=false,journal;
   try{journal=await reconcileHeroRaidChallenge(client,id,state,'挂机',{persist,notes});}
   catch(error){if(error.code!=='VERIFICATION_PENDING')throw error;blocked=true;notes.push(definition.name+' '+error.message);}
   const stages=heroRaidStages(config,id),passed=state.passedStage;
   if(!natural(passed)||passed&&!stages.some(r=>r.stageId===passed))throw Error('限时英雄副本进度与配置不符');
   const next=stages.find(r=>r.stageId>passed),index=next?stages.indexOf(next)+1:0;
   if(!blocked&&next&&index<=p.targetStage){const failures=Object.values(records).filter(r=>r.confirmed&&r.details?.scope===scope&&r.details.kind==='heroRaidResult'&&r.details.stageId===next.stageId&&r.details.fingerprint===fingerprint&&!r.details.won).length;
    if(journal?.handled([id,state.startTime,next.stageId].join(':'))||Object.values(records).some(r=>r.confirmed&&r.details?.scope===scope&&r.details.kind==='heroRaidResult'&&r.details.stageId===next.stageId&&r.details.won))notes.push(definition.name+' 上次通关已确认，等待服务器进度推送，不重复挑战');
    else if(failures<limitOrUnlimited(p.maxFailures))actions.push({...base,kind:'battle',request:'HeroRaidChallengeRequest',response:'HeroRaidChallengeResponse',stageId:next.stageId,fingerprint,before:passed,label:definition.name+' 第'+index+'关',costs:[]});else notes.push(definition.name+' 本阵容失败已达上限，等待实际养成变化');
   }
  }
  if(p.draw&&draw&&natural(draw.times)&&natural(draw.gotIndex)){
   const stockAfter=(stock.get('英雄副本抽卡券')??0)-1;
   if(stockAfter<p.keepTickets)notes.push('英雄副本抽卡券不足或已达到保留量');
   else actions.push({...base,kind:'draw',request:'HeroRaidPrizeRequest',response:'HeroRaidPrizeResponse',before:draw.times,target:draw.times+1,label:definition.name+' 使用1张已有英雄副本抽卡券',costs:[{id:'英雄副本抽卡券',num:1}],stockAfter});
  }
 }
 if(!p.enabled)notes.push('限时英雄活动常驻未启用');
 const stale=p.orders&&materialVersion(client)!==orderVersion;
 if(stale&&actions.some(a=>a.kind==='order'))notes.push('英雄订单库存或需求在核对期间变化，等待重新核对');
 if(dayOf(time)!==dayOf(clock(client)))return{actions:[],notes:[...notes,'已跨过每日重置时间，等待重新核对活动和额度'],states,orderVersion};
 const usage=ledger?.snapshot({includeFactoryTasks:false});
 const used=usage?.counters.heroRaidActions??0, ticketsUsed=usage?.counters.heroRaidTickets??0;
 const remaining=Math.max(0,limitOrUnlimited(p.dailyLimit)-used), drawsLeft=Math.min(limitOrUnlimited(p.dailyTickets)-ticketsUsed,(stock.get('英雄副本抽卡券')??0)-p.keepTickets);
 if(!limitOrUnlimited(p.dailyLimit))notes.push('每日活动操作上限为0');
 else if(!remaining)notes.push('今日活动操作次数已达上限（'+used+'/'+p.dailyLimit+'）');
 const available=[];let draws=0;
 for(const action of actions){
  if(stale&&action.kind==='order')continue;
  if(action.kind==='battle'){
   const reason=advanceRoundBlocker(usage,advanceRounds,player,'heroRaid',action.raidId,p.oncePerDay);
   if(reason){notes.push(action.label+'：'+reason);continue;}
  }
  if(action.kind==='draw'&&draws>=drawsLeft){
   notes.push(ticketsUsed+draws>=limitOrUnlimited(p.dailyTickets)?'今日英雄副本抽卡券额度已用完（上限 '+p.dailyTickets+'）':'本轮剩余抽卡券已达到保留量');
   continue;
  }
  if(available.length>=remaining){
   if(remaining>0)notes.push('按活动顺序分配剩余 '+remaining+' 次操作额度');
   break;
  }
  available.push(action);
  if(action.kind==='draw')draws++;
 }
 return{actions:p.enabled?available:[],notes:[...new Set(notes)],states,orderVersion};
}
function progressed(e,s){if(!s||s.startTime!==e.start)return false;return e.kind==='battle'?s.passedStage>=e.stageId:e.kind==='draw'?s.drawTimesInfo?.times>=e.target:e.kind==='drawClaim'?s.drawTimesInfo?.gotIndex>=e.target:e.kind==='order'?s.order?.gotOrderId>=e.target:s.order?.gotTimes>=e.target;}
export async function serviceHeroRaidAuto(client,config,{player,getSettings,ledger,enabled,manualRunning=()=>false,report,advanceRounds}){
 const settings=getSettings(),p=settings.heroRaidAuto;if(!p?.enabled||!ledger||!enabled())return;
 const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];if(actor.some(v=>!v))return;const ctx={report,label:'限时英雄活动'};
 const options={persist:true,advanceRounds,manualRunning};
 const plan=await readHeroRaidAuto(client,config,player,settings,undefined,ledger,options);
 if(plan.pendingAction){const [key,r]=plan.pendingAction,e=r.details.expected,s=current(client,e.raidId);
  if(progressed(e,s)&&(e.kind!=='draw'||await itemBalance(client,'英雄副本抽卡券')<=e.stockAfter)){ledger.resolveKey(key,true,undefined,{expectedRecordId:r.id});return waiting(ctx,'已核实前次限时英雄活动进度');}return waiting(ctx,'前次限时英雄活动结果未知，暂停新动作');}
 const action=plan.actions[0];
 if(!action)return waiting(ctx,plan.notes.join('；')||'暂无可执行动作');
 const daily=action.kind==='battle'?dailyAdvanceRound(ledger,advanceRounds,player,'heroRaid',action.raidId,p.oncePerDay):null;
 const day=dayOf(clock(client)),state=current(client,action.raidId),version=digest(state);
 const allowed=()=>enabled()&&client.connected&&getSettings()===settings&&getSettings().heroRaidAuto===p&&p.enabled&&!manualRunning(action.raidId)&&dayOf(clock(client))===day&&clock(client)>=action.start&&clock(client)<action.end&&current(client,action.raidId)?.startTime===action.start&&current(client,action.raidId)?.finishTime===action.end&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':');
 const fresh=await readHeroRaidAuto(client,config,player,settings,undefined,ledger,options);if(!allowed()||!fresh.actions.some(a=>digest(a)===digest(action))||digest(current(client,action.raidId))!==version)return waiting(ctx,fresh.notes.join('；')||'英雄活动进度或库存已变化');
 const key=action.scope+':'+digest([action,day,ledger.snapshot().counters.heroRaidActions??0]);let ticket;
 try{
  const reservation=daily?.reservation()??{};
  ticket=ledger.reserve({heroRaidActions:1,...(action.kind==='draw'?{heroRaidTickets:1}:{}),...reservation.counters},
   {heroRaidActions:limitOrUnlimited(p.dailyLimit),...(action.kind==='draw'?{heroRaidTickets:limitOrUnlimited(p.dailyTickets)}:{}),...reservation.limits},
   {},{uniqueKey:key,details:{...(action.kind==='order'?orderSpendDetails(...actor,action.costs):{}),scope:action.scope,expected:action,...reservation.details}});
 }catch(error){return waiting(ctx,error.message);}
 const beforeSend=()=>{
  if(!allowed()||daily&&(!daily.current()||ticket.day!==daily.day)||digest(current(client,action.raidId))!==version||action.kind==='order'&&materialVersion(client)!==fresh.orderVersion)
   throw Object.assign(Error('英雄活动设置、进度或材料预留已变化'),{notSent:true});
  if(action.kind==='order'){
   const pending=pendingMaterials(ledger,player,key),conflict=action.costs.find(item=>pending.has(item.id));
   if(conflict)throw Object.assign(Error(conflict.id+' 有前次材料消耗待确认，暂缓交付'),{notSent:true});
  }
  return true;
 };
 try{
  const body={raidId:action.raidId,...(action.kind==='battle'?{stageId:action.stageId}:action.kind==='draw'?{times:1}:{})},reply=await client.request(action.request,body,action.response,15000,{beforeSend});
  daily?.markStarted();
  let won;
  if(action.kind==='battle'){
   if(reply.raidId!==action.raidId||reply.stageId!==action.stageId)throw Error('英雄副本战斗回包不匹配');
   const live=current(client,action.raidId);
   won=reply.reward!=null||(live?.startTime===action.start&&live.passedStage>=action.stageId);
   const result=ledger.reserve({},{},{},{uniqueKey:key+':result',details:{scope:action.scope,kind:'heroRaidResult',stageId:action.stageId,fingerprint:action.fingerprint,won}});
   ledger.confirm(result);
  }
  else{
   if(!hasReward(reply)&&!reply.heroIds?.length)throw Error('英雄活动奖励回包未确认');const after=current(client,action.raidId);if(!after||after.startTime!==action.start)throw Error('英雄活动周期已变化');
   if(['draw','drawClaim'].includes(action.kind)){if(!reply.gotInfo||!natural(reply.gotInfo.times)||!natural(reply.gotInfo.gotIndex))throw Error('英雄活动招募进度未确认');if(action.kind==='draw'&&reply.gotInfo.times<action.target||action.kind==='drawClaim'&&reply.gotInfo.gotIndex<action.target)throw Error('英雄活动招募回包进度不足');if(!after.drawTimesInfo||after.drawTimesInfo.times<=reply.gotInfo.times&&after.drawTimesInfo.gotIndex<=reply.gotInfo.gotIndex)after.drawTimesInfo={...reply.gotInfo};}
   else{if(!reply.order||!natural(reply.order.gotOrderId)||!natural(reply.order.gotTimes))throw Error('英雄活动订单进度未确认');if(action.kind==='order'&&reply.order.gotOrderId<action.target||action.kind==='orderClaim'&&reply.order.gotTimes<action.target)throw Error('英雄活动订单回包进度不足');if(!after.order||after.order.gotOrderId<=reply.order.gotOrderId&&after.order.gotTimes<=reply.order.gotTimes)after.order={...reply.order};}
   if(!progressed(action,after)||action.kind==='draw'&&await itemBalance(client,'英雄副本抽卡券')>action.stockAfter)throw Error('英雄活动实际进度或耗券未确认');
  }
  ledger.confirm(ticket);
  if(won)rememberHeroRaidWin(client,state,action.stageId);
  report({label:action.label,ok:true,status:'confirmed',...(action.kind==='battle'?{reason:won?'已确认通关':'本关未通关，累计失败次数'}:{})});
 }catch(error){const rejected=error.notSent||error.prompt&&error.request===action.request;if(rejected)ledger.cancel(ticket);else daily?.markStarted();report({label:action.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});}
}
