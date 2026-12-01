import {read,table,clock,dayOf,natural,positive} from './activity-actions.mjs';
import {activityTaskEnabled} from './activity-automation.mjs';
import {weekChipRound} from './week-chip.mjs';
export function churnTaskProgress(config,state,cfg){
 const matches=state.task.filter(t=>t.type===cfg.taskType);if(matches.length!==1)return null;const task=matches[0];
 if(['采集硅矿','抢占货轮','培育宠物','制造装备'].includes(cfg.taskType)){
  const quality=({'绿':0,'蓝':1,'紫':2,'橙':3,'红':4})[cfg.param];if(quality===undefined||!Array.isArray(task.stats)||task.stats.some(r=>!natural(r.color)||!natural(r.num)))return null;return task.stats.filter(r=>r.color>=quality+2).reduce((n,r)=>n+r.num,0);
 }
 if(['获得芯片','获得核芯','单笔支付'].includes(cfg.taskType)){const minimum=Number(cfg.param);if(!natural(minimum)||!Array.isArray(task.stats)||task.stats.some(r=>!natural(r.level)||!natural(r.num)))return null;return task.stats.filter(r=>r.level>=minimum).reduce((n,r)=>n+r.num,0);}
 return natural(task.num)?task.num:null;
}
export async function readWelfareProgression(client,config,player,settings){
 const p=settings.welfareExtras,actions=[],notes=[];
 if((p.churnTasks||p.churnFreePacks)&&activityTaskEnabled(settings,'welfareChurn')){
  const state=await read(client,'ChurnInfo'),time=clock(client);
  if(![1,2].includes(state.type)||!positive(state.startTime)||!positive(state.endTime)||time<state.startTime||time>=state.endTime||player.level<9)notes.push('七日任务与回归零元包尚未开放或角色等级不足');
  else{
   if(!positive(state.taskSeason)||!Array.isArray(state.task)||!Array.isArray(state.gotTaskId)||!Array.isArray(state.paidPack))throw Error('回归助力任务或免费包进度未完整返回');const event={startTime:state.startTime,endTime:state.endTime},day=dayOf(time)-dayOf(state.startTime)+1;
   if(p.churnTasks)for(const cfg of table(config,'ChurnSevenDayTaskCfg').filter(r=>r.season===state.taskSeason&&r.day<=day&&!state.gotTaskId.includes(r.taskId)).sort((a,b)=>a.day-b.day||a.order-b.order||a.taskId-b.taskId)){
    const progress=churnTaskProgress(config,state,cfg);if(progress===null){notes.push('助力任务 '+cfg.taskId+' 进度类型未确认');continue;}if(positive(cfg.target)&&progress>=cfg.target)actions.push({kind:'churnTask',request:'ChurnGotTaskRequest',response:'GotRewardResponse',body:{taskId:cfg.taskId},event,season:state.taskSeason,label:'回归/成长助力：领取已完成任务 '+cfg.desc,costs:[]});
   }
   if(p.churnFreePacks){const all=table(config,'ChurnLimitPaidPackCfg').filter(r=>r.season<=state.taskSeason&&r.vip<=(player.vip?.vipLevel??0)),season=Math.max(0,...all.map(r=>r.season));for(const cfg of all.filter(r=>r.season===season&&r.price===0&&positive(r.limitCount))){const entries=state.paidPack.filter(r=>r.packId===cfg.paidPackId);if(entries.length>1||entries.some(r=>!natural(r.times)))throw Error('回归免费包次数无效或重复');const got=entries[0]?.times??0;if(got<cfg.limitCount)actions.push({kind:'churnPack',request:'ChurnGotFreeRequest',response:'GotRewardResponse',body:{id:cfg.paidPackId},event,season:state.taskSeason,target:got+1,label:'回归活动零元礼包 '+cfg.name,costs:[]});}}
  }
 }
 if(p.passStage){
  const lastCleared=positive(player.mainlineStage)?player.mainlineStage-1:null;
  if(lastCleared===null)notes.push('主线进度未确认，暂停领取闯关达标奖励');
  else{
   const open=await read(client,'PassStageState');
   if(!natural(open.maxOpenStage)||open.maxOpenStage>1000)throw Error('闯关达标开放分组无效');
   if(open.isOver===true)notes.push('商城闯关达标已结束');
   else if(open.maxOpenStage===0)notes.push('商城闯关达标尚未开放');
   else{
    const tiers=table(config,'PassStagePackCfg').filter(r=>positive(r.stage)&&r.stage<=open.maxOpenStage&&positive(r.needStage)&&positive(r.rwdId));
    if(!tiers.length)throw Error('缺少闯关达标档位配置');
    const groups=[...new Set(tiers.filter(r=>r.needStage<=lastCleared).map(r=>r.stage))].sort((a,b)=>a-b);
    let pending=0;
    for(const stage of groups){
     const state=await read(client,'PassStage',{stage});
     if(!Array.isArray(state.got)||!Array.isArray(state.rwdStage)||typeof state.activePay!=='boolean'||state.maxOpenStage!==open.maxOpenStage
       ||new Set(state.got.map(r=>r.id)).size!==state.got.length||state.got.some(r=>!positive(r.id)||typeof r.freeGot!=='boolean'||typeof r.payGot!=='boolean'))throw Error('闯关达标领取状态未完整返回');
     const eligible=tiers.filter(r=>r.stage===stage&&r.needStage<=lastCleared).map(r=>{
      const got=state.got.find(g=>g.id===r.rwdId);
      return{id:r.rwdId,free:!!r.freeReward?.length&&!got?.freeGot,paid:state.activePay===true&&!!r.payReward?.length&&!got?.payGot};
     }).filter(r=>r.free||r.paid);
     if(eligible.length){
      pending++;
      actions.push({kind:'passStage',request:'PassStageGotRewardRequest',response:'PassStageGotRewardResponse',body:{stage},eligible,label:'领取闯关达标第 '+stage+' 组奖励（'+eligible.length+' 档）',costs:[]});
     }
    }
    notes.push('当前进度：主线已通关 '+lastCleared+' 关 · 已开放 '+open.maxOpenStage+' 组 · 达标未领 '+pending+' 组');
   }
  }
 }
 if(p.chipMilestones&&activityTaskEnabled(settings,'welfareChip')){
  const calendar=await read(client,'WeekInfo'),events=calendar.activityTime?.filter(e=>e.type===6&&e.startTime<=clock(client)&&clock(client)<e.endTime);if(events?.length!==1)notes.push('硅晶达标活动当前窗口未唯一确认');else{const event=events[0],cfg=table(config,'WeekChipPeriodCfg').find(r=>r.periodId===event.period),state=await read(client,'WeekChipInfo'),tiers=table(config,'WeekChipPointsCfg');if(!cfg||!positive(cfg.round)||!Array.isArray(state.gotTaskId))throw Error('硅晶达标期数或已领奖集合未确认');const progress=weekChipRound(state,tiers);if(progress.round<=cfg.round)for(const tier of tiers.filter(t=>positive(t.rwdId)&&positive(t.amount)&&t.amount<=progress.score&&!state.gotTaskId.includes(t.rwdId)).sort((a,b)=>a.amount-b.amount||a.rwdId-b.rwdId))actions.push({kind:'chipMilestone',request:'WeekChipGotTaskRequest',response:'WeekChipGotTaskResponse',body:{round:progress.round,taskId:tier.rwdId},event,period:event.period,label:'硅晶达标第'+progress.round+'轮 '+tier.amount+'积分奖励',costs:[]});}
 }
 return{actions,notes};
}
export async function welfareProgressionMatched(client,action){
 if(action.kind==='chipMilestone'){const calendar=await read(client,'WeekInfo');if(!calendar.activityTime?.some(e=>e.type===6&&e.period===action.period&&e.startTime===action.event.startTime))return false;const s=await read(client,'WeekChipInfo');return s.round>action.body.round||s.round===action.body.round&&s.gotTaskId?.includes(action.body.taskId);}
 if(action.kind==='churnTask'||action.kind==='churnPack'){const s=await read(client,'ChurnInfo');if(s.startTime!==action.event.startTime||s.endTime!==action.event.endTime||s.taskSeason!==action.season)return false;return action.kind==='churnTask'?s.gotTaskId?.includes(action.body.taskId):s.paidPack?.some(r=>r.packId===action.body.id&&r.times>=action.target);}
 const s=await read(client,'PassStage',action.body);return action.eligible.every(t=>{const r=s.got?.find(r=>r.id===t.id);return r&&(!t.free||r.freeGot)&&(!t.paid||r.payGot);});
}
