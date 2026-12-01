import {read,table,clock,natural,positive,moduleOpen,digest,waiting,hasReward} from './activity-actions.mjs';
import {automationWireId,exactAutomationId} from './automation-policy.mjs';
import {expeditionBuffName,expeditionRaidName} from './config.mjs';
import {advanceRoundBlocker,dailyAdvanceRound} from './advance-rounds.mjs';
import {expeditionFormations,formationSignature} from './saved-lineups.mjs';
import {rewardData} from './missing-rewards.mjs';

const liveHp=v=>typeof v==='number'?Number.isSafeInteger(v)&&v>0:typeof v==='string'&&/^[1-9]\d*$/.test(v);
const raidStages=(config,id)=>table(config,'ExpeditionStageCfg').filter(r=>r.raidId===id).sort((a,b)=>a.stageId-b.stageId);
const expeditionPassType = 1; // 客户端 BattlePassType.BP_EXPEDITION
const manualClients = new WeakSet();
export function setExpeditionWorkbenchActive(client, active) {
 if(active)manualClients.add(client);
 else manualClients.delete(client);
}

async function readExpeditionState(client) {
 const reply=await client.request('ExpeditionInfoRequest',{},'ExpeditionInfoResponse');
 const state=rewardData(reply);
 const pet=reply?.formation?.petUid;
 if(state?.formation)state.formation.petUid=pet==null||pet===0||pet==='0'||pet?.low===0&&pet?.high===0
  ?'0':exactAutomationId(pet)??'未同步';
 return state;
}

function expeditionFormationKey(formation){
 try{return formationSignature(formation);}catch{return null;}
}

async function readExpeditionPass(client) {
 const state = await read(client, 'BattlePass', { type:expeditionPassType });
 if (!natural(state?.endTime) || !natural(state.score) || !Array.isArray(state.got) ||
     state.got.some(row => !positive(row?.id)) || new Set(state.got.map(row => row.id)).size !== state.got.length)
   throw Error('远征战令积分或领取状态未完整同步');
 return state;
}

function planExpeditionPass(state,config,now,actions,notes) {
 const tiers = table(config, 'ExpeditionBattlePassCfg');
 if (now >= state.endTime) { notes.push('远征战令未开放或已结束'); return; }
 if (!tiers.length) { notes.push('远征战令档位未同步'); return; }
 const got = new Map(state.got.map(row => [row.id, row]));
 const entitled = tiers.filter(row => positive(row.rwdId) && natural(row.reqScore) && row.reqScore <= state.score)
   .map(row => ({ id:row.rwdId,
     free:Array.isArray(row.freeReward) && row.freeReward.length > 0 && got.get(row.rwdId)?.freeGot !== true,
     paid:state.activePay === true && Array.isArray(row.payReward) && row.payReward.length > 0 && got.get(row.rwdId)?.payGot !== true,
   })).filter(row => row.free || row.paid);
 if (!entitled.length) { notes.push('远征战令暂无达标未领奖励'); return; }
 actions.push({ kind:'pass', endTime:state.endTime, entitled, request:'BattlePassGotRewardRequest',
   body:{ type:expeditionPassType }, label:'领取远征战令奖励', costs:[] });
}

export async function readExpedition(client,config,player,options,{reconcilePass=false,presets=[]}={}){
 if(!moduleOpen(config,player,'远征'))throw Error('远征尚未达到开放等级');
 const state=await readExpeditionState(client),heroes=await read(client,'AllHero'),actions=[],notes=[],now=clock(client);
 if(!natural(state.raidId)||!natural(state.passedStage)||!natural(state.endTime)||!Array.isArray(state.passedRaid)||!Array.isArray(heroes.heroes))throw Error('远征进度或英雄状态未完整返回');
 const raids=table(config,'ExpeditionRaidCfg');
 const cfg=raids.find(r=>r.raidId===state.raidId),stages=raidStages(config,state.raidId),index=stages.findIndex(r=>r.stageId===state.passedStage);
 const selected=raids.find(r=>r.raidId===options.raidId);
 const currentName=expeditionRaidName(cfg)||'当前远征副本',targetName=expeditionRaidName(selected)||'目标副本（名称待同步）';
 if(state.raidId&&(!cfg||!stages.length||state.passedStage&&index<0))throw Error('当前远征副本和关卡未在配置中确认');
 const complete=stages.length>0&&index===stages.length-1;
 const active=state.raidId>0&&(state.endTime>now||complete&&!state.gotFinal);
 const fingerprint=digest([player.power,heroes.heroes.map(h=>[h.heroId,h.level,h.star,h.power,h.exclusive,h.skillLevels,h.skillUpgrades]),state.formation,state.buff]);
 const plan={state,actions,notes,fingerprint,pass:null,heroes:heroes.heroes};
 const presetIds = options.manualFormations ? [] : options.presetIds ?? [];
 const bound = presetIds.filter(id => presets.some(row => row.id === id));
 let formations = options.manualFormations;
 if (!formations) {
   if (bound.length !== presetIds.length) notes.push('远征阵容预设已删除，请核对主力与后备设置');
   try { formations = expeditionFormations(presets,bound); }
   catch (error) { formations = []; notes.push(error.message); }
 }
 const useFormations = presetIds.length > 0 || formations.length > 0;
 const living = slots => Array.isArray(state.hero) && Array.isArray(slots) && slots.length > 0
   && new Set(slots.map(row=>row.heroId)).size === slots.length
   && slots.every(slot=>state.hero.some(hero=>hero.heroId===slot.heroId&&liveHp(hero.hp)));
 const chosenFormation = formations.find(entry=>living(entry.formation.heroPositions));
 if(options.claimPass||reconcilePass){
  try{
   plan.pass=await readExpeditionPass(client);
   if(options.claimPass)planExpeditionPass(plan.pass,config,clock(client),actions,notes);
  }catch(error){notes.push('远征战令 · '+error.message);}
 }
 const base={raidId:state.raidId,endTime:state.endTime,before:state.passedStage,fingerprint,snapshot:digest([state.hero,state.formation,state.buff,state.stageBuff]),costs:[]};
 if(active){
  if(state.raidId!==options.raidId){notes.push(currentName+'进行中，配置目标为'+targetName+'，等待当前远征结束');return plan;}
  if(complete){if(!state.gotFinal&&options.claimReward)actions.push({...base,kind:'claim',request:'ExpeditionGotFinalRewardRequest',body:{raidId:state.raidId},label:'领取远征通关奖励'});else notes.push('本次远征已完成');}
  else if(state.endTime<=now)notes.push('本次远征已到重置时间');
  else if(useFormations && !chosenFormation)notes.push('没有完整且全员存活的所选远征阵容，暂停推进');
  else if(Array.isArray(state.stageBuff)&&state.stageBuff.length){
   const legal=state.stageBuff.filter(id=>{const r=table(config,'ExpeditionBuffsCfg').find(r=>r.buffId===id),num=state.buff?.find(b=>b.buffId===id)?.num??0;return r&&natural(num)&&(!positive(r.maxLayer)||num<r.maxLayer);});
   const selected=options.buffIds.map(Number).find(id=>legal.includes(id))??legal[0];
   const card=table(config,'ExpeditionBuffsCfg').find(r=>r.buffId===selected);
   if(card)actions.push({...base,kind:'buff',buffId:selected,request:'ExpeditionChooseBuffRequest',body:{raidId:state.raidId,buffId:selected},beforeBuff:state.buff?.find(b=>b.buffId===selected)?.num??0,label:'远征选择增益 · '+expeditionBuffName(card)});else notes.push('候选增益无合法未满层选项');
  }else{
   const next=stages[index+1],positions=state.formation?.heroPositions;
   const selected=chosenFormation;
   const currentFormation=selected ? expeditionFormationKey(state.formation) : null;
   if(!positive(options.targetStage)||index+2>options.targetStage)notes.push('远征已达到目标关数或目标为0');
   else if(selected && formationSignature(selected.formation) !== currentFormation) {
    const formation={...selected.formation,petUid:selected.formation.petUid==='0'?0:automationWireId(selected.formation.petUid)};
    actions.push({...base,kind:'formation',request:'ExpeditionSaveFormationRequest',body:{raidId:state.raidId,formation},
     formationKey:formationSignature(selected.formation),label:'应用远征阵容 · '+selected.name});
   }
   else if(!living(positions))notes.push('请先在游戏内设置远征阵容，阵中英雄必须存活；自动化不替换阵容');
   else if(next)actions.push({...base,kind:'battle',stageId:next.stageId,request:'ExpeditionChallengeRequest',body:{raidId:state.raidId,stageId:next.stageId},label:currentName+' 第'+(index+2)+'关'});
  }
 }else{
  if(!selected||player.level<selected.unlockLv)notes.push('目标远征未配置或等级未开放');
  else if(options.sweep&&state.passedRaid.includes(options.raidId))actions.push({...base,kind:'sweep',raidId:options.raidId,request:'ExpeditionSweepRequest',body:{raidId:options.raidId},label:'扫荡已通过的'+targetName});
  else if(options.autoStart){
   const earlier=table(config,'ExpeditionRaidCfg').filter(r=>r.raidId<options.raidId),required=selected.oraRequir;
   const qualifies=Array.isArray(required)&&required.length===2&&heroes.heroes.filter(h=>h.star>=Number(required[1])&&(table(config,'HeroCfg').find(c=>c.id===h.heroId)?.qualityIndex??0)>=3).length>=Number(required[0]);
   const members = formations.flatMap(entry=>entry.formation.heroPositions.map(slot=>slot.heroId));
   const heroIds = members.length === selected.heroCount ? members : options.heroIds;
   if(earlier.some(r=>!state.passedRaid.includes(r.raidId)))notes.push('目标副本的前置远征尚未通过');
   else if(!qualifies)notes.push('目标远征所需英雄星级条件未满足');
   else if(useFormations && (!members.length || bound.length !== presetIds.length || members.some(id=>!heroIds.includes(id)))) notes.push('新局名单须包含所选主力和后备的全部英雄');
   else if(heroIds.length!==selected.heroCount||heroIds.some(id=>!heroes.heroes.some(h=>h.heroId===id)))notes.push('新远征必须明确选择 '+selected.heroCount+' 名已拥有英雄');
   else actions.push({...base,kind:'start',raidId:options.raidId,heroIds:[...heroIds],request:'ExpeditionChooseRaidRequest',body:{raidId:options.raidId,heroId:[...heroIds]},label:'选择'+targetName+'与指定英雄'});
  }else notes.push('当前没有可续接远征；自动开局未开启');
 }
 return plan;
}
function matches(action,state,pass){
 if(action.kind==='pass')return pass?.endTime===action.endTime&&action.entitled.every(tier=>{
  const got=pass.got.find(row=>row.id===tier.id);
  return got&&(!tier.free||got.freeGot===true)&&(!tier.paid||got.payGot===true);
 });
 if(state.raidId!==action.raidId)return false;
 if(action.kind==='claim')return state.endTime===action.endTime&&state.gotFinal===true;
 if(action.kind==='battle')return state.endTime===action.endTime&&state.passedStage>=action.stageId;
 if(action.kind==='formation')return state.endTime===action.endTime&&expeditionFormationKey(state.formation)===action.formationKey;
 if(action.kind==='buff')return state.endTime===action.endTime&&(state.buff?.find(r=>r.buffId===action.buffId)?.num??0)>action.beforeBuff&&!state.stageBuff?.includes(action.buffId);
 if(action.kind==='sweep')return state.endTime>action.endTime&&state.passedStage>0;
 return state.endTime>action.endTime&&action.heroIds.every(id=>state.hero?.some(h=>h.heroId===id));
}

export function expeditionAdvanceBlocker(action, usage, runs, player, options, records) {
 if (!['battle','formation'].includes(action.kind)) return '';
 const round = advanceRoundBlocker(usage,runs,player,'expedition',action.raidId,options.oncePerDay);
 if (round || action.kind !== 'battle') return round;
 const failures = Object.values(records).filter(r=>r.confirmed && r.details?.kind==='result' && !r.details.won &&
   r.details.expected?.stageId===action.stageId && r.details.expected.endTime===action.endTime &&
   r.details.expected.fingerprint===action.fingerprint).length;
 return failures>=options.maxFailures ? '同一阵容与战力的本关失败次数已达上限，等待实际状态变化' : '';
}
export async function serviceExpedition(client,config,{player,getSettings,ledger,enabled,report,advanceRounds,manualMode}){
 const settings=getSettings(),options=settings.expedition;
 const canAct=()=>enabled()&&(manualMode?manualClients.has(client):!manualClients.has(client));
 if(!options?.enabled||!ledger||!canAct())return;
 const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];if(actor.some(v=>!v))return;
 const scope='expedition:'+actor.join(':'),ctx={report,label:'远征常驻'};
 const allowed=()=>canAct()&&client.connected&&getSettings()===settings&&getSettings().expedition===options&&options.enabled&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':');
 const records=ledger.keyRecords({details:{scope}});
 const pending=Object.entries(records).find(([,r])=>!r.confirmed&&!r.expired&&r.details?.scope===scope);
 const presets=settings.lineups?.presets;
 const plan=await readExpedition(client,config,player,options,{presets,reconcilePass:pending?.[1].details.expected?.kind==='pass'});
 if(pending){
  const [key,record]=pending,e=record.details.expected;
  if(records[key+':result']?.confirmed||matches(e,plan.state,plan.pass)){
   ledger.resolveKey(key,true);report({label:ctx.label,ok:true,reason:'已核实前次远征操作'});
  }else if(e.kind==='pass'&&plan.pass&&plan.pass.endTime!==e.endTime&&clock(client)>=e.endTime){
   ledger.resolveKey(key,false);waiting(ctx,'前次远征战令已过期，保留待核实结果');
  }else waiting(ctx,'前次远征操作结果待核实，不重复提交');
  return;
 }
 const roundUsage=ledger.snapshot();
 const reasonFor=action=>expeditionAdvanceBlocker(action,roundUsage,advanceRounds,player,options,records);
 const candidates=plan.actions.filter(action=>!manualMode||(manualMode==='claim'?['claim','pass'].includes(action.kind)
  :manualMode==='sweep'?action.kind==='sweep':['start','formation','buff','battle'].includes(action.kind)));
 const action=candidates.find(action=>!reasonFor(action));
 if(!action)return waiting(ctx,plan.actions.map(reasonFor).find(Boolean)||plan.notes.join('；')||'当前没有可执行远征动作');
 const daily=action.kind==='battle'?dailyAdvanceRound(ledger,advanceRounds,player,'expedition',action.raidId,options.oncePerDay):null;
 const fresh=await readExpedition(client,config,player,options,{presets});if(!allowed())return;
 if(!fresh.actions.some(a=>digest(a)===digest(action)))return waiting(ctx,'远征进度、阵容或增益已变化');
 const usage=ledger.snapshot();
 const key=scope+':'+(action.kind==='pass'?'pass:'+digest([action.endTime,action.entitled]):digest([action,usage.day,usage.counters.expeditionActions??0]));let ticket;
 try{
  const reservation=daily?.reservation()??{};
  ticket=ledger.reserve({expeditionActions:1,...reservation.counters},reservation.limits,{},{
   uniqueKey:key,details:{scope,expected:action,...reservation.details}});
 }catch(error){return waiting(ctx,error.message);}
 const beforeSend=()=>{if(!allowed()||daily&&(!daily.current()||ticket.day!==daily.day)||
  ['pass','battle','formation','buff'].includes(action.kind)&&clock(client)>=action.endTime)throw Object.assign(Error('远征设置、日期或截止时间已变化'),{notSent:true});return true;};
 try{
  if(action.kind==='pass'){
   const reply=await client.request(action.request,action.body,'BattlePassGotRewardResponse',12000,{beforeSend});
   if(!hasReward(reply)||!matches(action,null,await readExpeditionPass(client)))throw Error('远征战令奖励尚未回读确认');
   ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed',reason:'已回读确认领取档位'});return;
  }
  let response;
  if(action.kind==='battle')response=await client.request(action.request,action.body,'ExpeditionChallengeResponse',15000,{beforeSend});
  else await client.sendWatch(action.request,action.body,{window:500,beforeSend});
  daily?.markStarted();
  const after=await readExpeditionState(client),won=matches(action,after);
  if(action.kind==='battle'&&!won){if(response?.raidId!==action.raidId||![action.before,action.stageId].includes(response.stageId)||after.raidId!==action.raidId||after.endTime!==action.endTime||after.passedStage!==action.before)throw Error('远征战果及进度尚未确认');}
  else if(!won)throw Error('远征操作尚未回读确认');
  if(action.kind==='battle'){const result=ledger.reserve({},{},{},{uniqueKey:key+':result',details:{scope,kind:'result',expected:action,won}});ledger.confirm(result);}
  ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed',reason:action.kind==='battle'?(won?'本关已通过':'本关未通过，保留失败次数'):'已回读确认'});
 }catch(error){const rejected=error.notSent||(error.prompt&&error.request===action.request);if(rejected)ledger.cancel(ticket);else daily?.markStarted();report({label:action.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});}
}
