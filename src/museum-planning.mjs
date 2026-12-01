import { exactAutomationId } from './automation-policy.mjs';
import { normalize } from './worlds.mjs';

const rows=(config,name)=>config?.tables?.[name]?.data??[];
const natural=n=>Number.isSafeInteger(n)&&n>=0;
const positive=n=>natural(n)&&n>0;

export function museumStageStar(config,stage) {
  const levels=rows(config,'MuseumStageStarCfg');
  return natural(stage.progress)&&levels.length ? Math.max(0,...levels.filter(row=>row.exploreValue<=stage.progress).map(row=>row.star)) : null;
}

export function museumMatchesTarget(config,stage,targets) {
  if(!targets?.length)return true;
  const star=museumStageStar(config,stage);
  return star!==null&&rows(config,'MuseumExpeditionRewardCfg').some(row=>row.stageId===stage.stageId&&row.star===star&&
    row.randomRewards?.some(([id,num],index)=>targets.includes(id)&&positive(num)&&row.randomRewardWeights?.[index]>0));
}

// 整本和末本分开分配，优先把有限指南给实际省时更多的探宝。
export function planMuseumGuides(config, stages, pref, now, available) {
  const portions = [], selected = new Map(), notes = [];
  if (!natural(available) || !natural(now)) return { selected:[], notes:['探险指南库存、时段或可用额度未确认'] };
  const minimum = (pref.guideMinMinutes ?? 0) * 60;
  const seen = new Set(), duplicate = new Set();
  for (const stage of stages) {
    if (seen.has(stage.stageId)) duplicate.add(stage.stageId);
    seen.add(stage.stageId);
  }
  if (duplicate.size) notes.push('重复的探宝地图已跳过，等待状态同步');
  for (const stage of stages) {
    const remaining = stage.expedition?.endTime - now;
    if (!positive(stage.stageId) || duplicate.has(stage.stageId) || !positive(remaining) || (pref.maps.length && !pref.maps.includes(String(stage.stageId)))) continue;
    if (pref.guideTargetOnly !== false && !museumMatchesTarget(config, stage, pref.targetFragments)) {
      notes.push('地图 ' + stage.stageId + ' 未命中目标碎片，等待自然返航');
      continue;
    }
    const full = Math.floor(remaining / 1800), tail = remaining % 1800;
    if (full) portions.push({stage, count:full, seconds:1800});
    if (tail && tail >= minimum) portions.push({stage, count:1, seconds:tail});
    else if (tail && !full) notes.push('地图 ' + stage.stageId + ' 剩余时长低于每本指南门槛，等待自然返航');
  }
  if (portions.length && !available) notes.push('探险指南库存、保留量或每日额度不足');
  for (const {stage, count, seconds} of portions.sort((a,b) => b.seconds-a.seconds)) {
    if (available <= 0) break;
    const take = Math.min(available, count);
    const row = selected.get(stage.stageId) ?? { stage, useNum:0, savedSeconds:0 };
    row.useNum += take;
    row.savedSeconds += take * seconds;
    available -= take;
    selected.set(stage.stageId, row);
  }
  return { selected:[...selected.values()], notes };
}

export function museumDropPreview(config,museum,targets) {
  if (!museum || !targets?.length) return [];
  const levels=rows(config,'MuseumStageStarCfg'), rewardRows=rows(config,'MuseumExpeditionRewardCfg');
  const result=[];
  for (const map of rows(config,'MuseumExpeditionStageCfg')) {
    const stage=museum.exploreStages?.find(row=>row.stageId===map.stageId);
    const star=stage ? museumStageStar(config,stage) : null;
    for (const id of targets) {
      const stars=rewardRows.filter(row=>row.stageId===map.stageId && row.randomRewards?.some(
        ([item,count],index)=>item===id && positive(count) && row.randomRewardWeights?.[index]>0))
        .map(row=>row.star).filter(natural).sort((a,b)=>a-b);
      if (!stars.length) continue;
      const current=star!==null && stars.includes(star), next=stars.find(level=>star===null || level>star);
      const threshold=levels.find(row=>row.star===next)?.exploreValue;
      const missing=natural(stage?.progress)&&natural(threshold) ? Math.max(0,threshold-stage.progress) : null;
      result.push({id,map:map.name ?? '地图 '+map.stageId,first:stars[0],star,next,missing,current,open:!!stage});
    }
  }
  return result;
}

export function museumTripQuote(config,stage,snapshot,heroIds,recommended,factor) {
  const map=rows(config,'MuseumExpeditionStageCfg').find(row=>row.stageId===stage.stageId);
  const reward=rows(config,'MuseumExpeditionRewardCfg').find(row=>row.stageId===stage.stageId&&row.star===museumStageStar(config,stage));
  const condition=rows(config,'MuseumExpeditionConditionCfg').find(row=>row.conditionId===stage.expedition?.conditionId);
  const definitions=new Map(rows(config,'HeroCfg').map(row=>[row.id,row]));
  const qualities={GREEN:0,BLUE:1,PURPLE:2,ORANGE:3,RED:4};
  if(!natural(recommended)&&natural(condition?.heroStar)&&natural(condition.heroQualityIndex)){
    const heroes=snapshot.heroes.filter(hero=>heroIds.includes(hero.heroId));
    if(heroes.length===heroIds.length&&heroes.every(hero=>definitions.has(hero.heroId))){
      recommended=heroes.filter(hero=>{
        const def=definitions.get(hero.heroId), quality=qualities[def.quality]??def.qualityIndex;
        return quality>=condition.heroQualityIndex&&(hero.star??0)+(hero.exclusive?.star??0)>=condition.heroStar&&
          (!condition.careerLimit||def.career===condition.careerLimit)&&(!condition.factionLimit||def.faction===condition.factionLimit);
      }).length;
    }
  }
  const score=reward?.baseEvalScore+recommended*condition?.heroEvalScore;
  const tier=rows(config,'MuseumExpeditionEvalCfg').filter(row=>row.evalScore<=score).sort((a,b)=>b.evalScore-a.evalScore)[0];
  const grades=['','D','C','B','A','S'];
  const total=tier?.evalWeights?.reduce((sum,v)=>sum+v,0);
  const odds=total>0&&tier.evalTiers?.length===tier.evalWeights.length ? tier.evalTiers.map((g,i)=>
    grades[g]+' '+(100*tier.evalWeights[i]/total).toFixed(1)+'%').join('、') : '';
  return [
    heroIds.map(id=>definitions.get(id)?.showName??definitions.get(id)?.name??id).join('、'),
    odds?'评级概率 '+odds:'',
    positive(map?.exploreTime)?'预计返航 '+new Date((snapshot.now+map.exploreTime*factor)*1000)
      .toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'',
  ].filter(Boolean).join(' · ');
}

export function museumBoothActions(config,museum,now) {
  const plan=[];
  for(const area of museum?.exhibitions??[]){
    if(!positive(area.exhibitionId)||!positive(area.level)||!Array.isArray(area.cases)||
       new Set(area.cases.map(row=>row.caseIndex)).size!==area.cases.length)continue;
    const first=rows(config,'MuseumDisplayCaseCfg').filter(row=>row.areaId===area.exhibitionId&&row.level===1);
    for(const cfg of first){
      const body={exhibitionId:area.exhibitionId,caseIndex:cfg.displayCaseId};
      if(!positive(body.caseIndex)||first.filter(row=>row.displayCaseId===body.caseIndex).length!==1)continue;
      const booth=area.cases.find(row=>row.caseIndex===body.caseIndex);
      const common={body,setting:'museum.unlockCases',response:'MuseumCaseUpdateResponse'};
      if(positive(booth?.upgradeFinishTime)){
        if(booth.unlocked===false&&booth.level===0&&booth.upgradeFinishTime<=now)
          plan.push({...common,kind:'museumBoothFinish',request:'MuseumFinishCaseUpgradeRequest',verify:{finish:booth.upgradeFinishTime},
            label:'展位解锁完工 '+area.exhibitionId+'/'+body.caseIndex});
        continue;
      }
      if(booth&&(booth.unlocked!==false||booth.level!==0||booth.antiqueId||!natural(booth.upgradeFinishTime??0)))continue;
      if(!positive(cfg.areaLevelReq)||area.level<cfg.areaLevelReq||!Array.isArray(cfg.prevCaseId)||cfg.prevCaseId.length!==2)continue;
      const prior=area.cases.find(row=>row.caseIndex===cfg.prevCaseId[0]);
      if(prior?.unlocked!==true||!positive(cfg.prevCaseId[1])||prior.level<cfg.prevCaseId[1])continue;
      if(!Array.isArray(cfg.costArr)||!cfg.costArr.every(row=>Array.isArray(row)&&row.length===2&&typeof row[0]==='string'&&
        row[0]&&row[0]!=='RUBY'&&positive(row[1]))||new Set(cfg.costArr.map(row=>row[0])).size!==cfg.costArr.length)continue;
      plan.push({...common,kind:'museumBoothUnlock',request:'MuseumUpgradeCaseRequest',
        costs:cfg.costArr.map(([id,num])=>({id,num})),label:'解锁展位 '+area.exhibitionId+'/'+body.caseIndex});
    }
  }
  return plan;
}

export async function finishMuseumBooth(client,step,player,ledger,enabled) {
  const actor=[player?.worldId,player?.playerId].map(exactAutomationId);
  if(actor.some(id=>!id)||!ledger||!enabled())return{ok:false,skipped:true,reason:'展位或角色待核对'};
  const {exhibitionId,caseIndex}=step.body;
  const key=['museum-booth-finish',...actor,exhibitionId,caseIndex,step.verify.finish].join(':');
  if(ledger.hasKey(key))return{ok:false,status:'unknown',reason:'上次展位完工未确认'};
  const ticket=ledger.reserve({}, {}, {}, {uniqueKey:key,details:{kind:'museumBoothFinish',exhibitionId,caseIndex}});
  try{
    await client.request(step.request,step.body,step.response,15000,{beforeSend:enabled});
    const view=normalize(await client.request('MuseumInfoRequest',{},'MuseumInfoResponse',8000,{beforeSend:enabled}));
    const booth=view?.exhibitions?.find(row=>row.exhibitionId===exhibitionId)?.cases?.find(row=>row.caseIndex===caseIndex);
    if(!enabled()||booth?.unlocked!==true||booth.upgradeFinishTime>0)throw Error('展位完工待确认');
    ledger.confirm(ticket);
    ledger.releaseCompletedKey(key);
    return {ok:true,status:'confirmed'};
  }catch(error){
    if(error.notSent||error.prompt&&error.request===step.request)ledger.cancel(ticket);
    return{ok:false,status:error.notSent?'cancelled':error.prompt&&error.request===step.request?'rejected':'unknown',error:error.message};
  }
}

export async function settleMuseumTrip(client,step,player,ledger,enabled) {
  const world=exactAutomationId(player?.worldId),role=exactAutomationId(player?.playerId);
  const {stageId}=step.body,end=step.verify?.finish;
  if(!world||!role||!positive(end)||!ledger)return {ok:false,skipped:true,reason:'探宝批次待核对'};
  const key=['museum-trip',world,role,stageId,end].join(':');
  let record=ledger.keyRecord(key);
  if(record?.confirmed)return {skipped:true,reason:'该次探宝已领取'};
  const beforeSend=()=>enabled()&&client.connected!==false;
  const get=async()=>normalize(await client.request('MuseumInfoRequest',{},'MuseumInfoResponse',8000,{beforeSend}));
  const trip=(data)=>data?.exploreStages?.find(row=>row.stageId===stageId)?.expedition;
  const live=trip(await get());
  if(!beforeSend())return {ok:false,skipped:true,reason:'探宝或连接已暂停'};
  if(record?.details.phase==='claiming'&&live&&live.endTime===0){
    ledger.resolveKey(key,true);
    return {ok:true,status:'confirmed',reason:'回读确认探宝领奖'};
  }
  if(live?.endTime!==end||end>Math.floor((Date.now()+(client.serverClockOffsetMs||0))/1000))
    return {ok:false,skipped:true,reason:'探宝状态已变化，等待重新核对'};
  if(record?.details.phase==='claiming'||record?.details.phase==='settling')return {ok:false,status:'unknown',reason:'探宝结算或领奖回执待确认'};
  let ticket;
  if(!record){
    const details={kind:'museumTrip',stageId,end,phase:'settling'};
    ticket=ledger.reserve({}, {}, {}, {uniqueKey:key,details});
    try{
      const body=normalize(await client.request(step.request,step.body,step.response,15000,{beforeSend}));
      if(!positive(body?.grade)||body.grade>5)throw Error('探宝评级未确认');
      ledger.updateKeyDetails(key,{...details,phase:'settled',grade:body.grade});
    }catch(error){
      if(error.notSent||error.prompt&&error.request===step.request)ledger.cancel(ticket);
      throw error;
    }
    record=ledger.keyRecord(key);
  }
  if(!beforeSend())return {skipped:true,reason:'探宝已结算，待恢复后领奖'};
  ledger.updateKeyDetails(key,{...record.details,phase:'claiming'});
  try{
    const reply=normalize(await client.request('MuseumRewardRequest',step.body,'MuseumRewardResponse',15000,{beforeSend}));
    if(reply.exploreStage?.stageId!==stageId||reply.exploreStage.expedition?.endTime>0||!Array.isArray(reply.reward?.asset))
      throw Error('探宝领奖回执待确认');
    ledger.resolveKey(key,true);
    return {ok:true,status:'confirmed',body:reply};
  }catch(error){
    if(error.notSent||error.prompt&&error.request==='MuseumRewardRequest')
      ledger.updateKeyDetails(key,{...record.details,phase:'settled'});
    throw error;
  }
}
