import { limitOrUnlimited } from './configured-limits.mjs';
import {read,table,clock,natural,positive,moduleOpen,digest,waiting,hasReward} from './activity-actions.mjs';
import {automationWireId,exactAutomationId} from './automation-policy.mjs';
import {expeditionBuffName,expeditionRaidName} from './config.mjs';
import {advanceRoundBlocker,dailyAdvanceRound} from './advance-rounds.mjs';
import {expeditionFormations,formationSignature,readCurrentFleetLineup} from './saved-lineups.mjs';
import {rewardData} from './missing-rewards.mjs';

const liveHp=v=>typeof v==='number'?Number.isSafeInteger(v)&&v>0:typeof v==='string'&&/^[1-9]\d*$/.test(v);
const raidStages=(config,id)=>table(config,'ExpeditionStageCfg').filter(r=>r.raidId===id).sort((a,b)=>a.stageId-b.stageId);
const expeditionPassType = 1; // 客户端 BattlePassType.BP_EXPEDITION
const healthAttribute = 1; // 客户端 BattleAttr.attri_healthPoint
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

function expeditionTeam(positions) {
 const ids=Array.isArray(positions)?positions.map(row=>row?.heroId):[];
 return ids.every(id=>typeof id==='string'&&id)&&new Set(ids).size===ids.length?ids:[];
}

async function readRecommendedExpeditionHeroes(client,config) {
  // 游戏的 ExpeditionHeroChoose 空选时默认勾选这两队的现有编队，战力只用于排列候选列表。
  const water=await client.request('OnWaterRequest',{},'OnWaterResponse');
  if(!Array.isArray(water?.building))throw Error('舰队阵容尚未完整同步');
  const ids=[];
  for(const fleetId of ['1远征船','2远征船']){
    const {formation}=await readCurrentFleetLineup(client,config,fleetId,water);
    if(formation)ids.push(...formation.heroPositions.map(slot=>slot.heroId));
  }
  return ids;
}

function expeditionHealth(rows) {
 const health=new Map();
 for(const row of Array.isArray(rows)?rows:[]){
  if(!row?.heroId)continue;
  const raw=row.hp, hp=typeof raw==='number'?raw:typeof raw==='string'&&/^\d+$/.test(raw)?Number(raw):NaN;
  health.set(row.heroId,!health.has(row.heroId)&&Number.isInteger(hp)&&hp>=0?hp:null);
 }
 return health;
}

const deathStopReason=ids=>'上阵英雄阵亡（'+ids.join('、')+'），已暂停本期远征推进';
const sameExpedition=(record,state)=>record?.raidId===state.raidId&&record.endTime===state.endTime;

function expeditionHealthStop(options,ids,health,heroes,attr) {
 const min=options.minTeamHpPercent;
 if(!positive(min))return '';
 const ratios=ids.map(id=>{
  const matches=heroes.filter(hero=>hero.heroId===id);
  const stats=matches.length===1&&Array.isArray(matches[0].attributes)?matches[0].attributes.filter(row=>row?.attr===attr):[];
  const max=stats.length===1?stats[0].value:null, hp=health.get(id);
  return hp!=null&&Number.isFinite(max)&&max>0?Math.min(100,hp/max*100):null;
 });
 if(!ratios.length||ratios.includes(null))return '出战队伍血量或满血上限未完整同步，已暂停远征推进';
 const average=ratios.reduce((sum,pct)=>sum+pct,0)/ratios.length;
 return average<min?'出战队伍平均血量 '+Math.floor(average*100)/100+'% 低于最低血线 '+min+'%，已暂停远征推进':'';
}

function expeditionProtection(state,options,team,heroes,records,attr) {
 if(!options.stopOnHeroDeath&&!positive(options.minTeamHpPercent))return '';
 const health=expeditionHealth(state.hero);
 if(options.stopOnHeroDeath){
  const prior=Object.values(records??{}).find(row=>!row.expired&&row.details?.expeditionDeathStop===1&&
   sameExpedition(row.details.expected,state)&&row.details.heroDeaths?.length);
  if(prior)return deathStopReason(prior.details.heroDeaths);
  const currentTeam=expeditionTeam(state.formation?.heroPositions);
  const fallen=currentTeam.filter(id=>health.get(id)===0);
  if(fallen.length)return deathStopReason(fallen);
  if([...currentTeam,...team].some(id=>health.get(id)==null))return '出战英雄阵亡状态未完整同步，已暂停远征推进';
 }
 return expeditionHealthStop(options,team,health,heroes,attr);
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

export async function readExpedition(client,config,player,options,{reconcilePass=false,presets=[],records,manualMode}={}){
 if(!moduleOpen(config,player,'远征'))throw Error('远征尚未达到开放等级');
 const state=await readExpeditionState(client),heroes=await read(client,'AllHero'),actions=[],notes=[],now=clock(client);
 if(!natural(state.raidId)||!natural(state.passedStage)||!natural(state.endTime)||!Array.isArray(state.passedRaid)||!Array.isArray(heroes.heroes))throw Error('远征进度或英雄状态未完整返回');
 const raids=table(config,'ExpeditionRaidCfg');
 const cfg=raids.find(r=>r.raidId===state.raidId),stages=raidStages(config,state.raidId),index=stages.findIndex(r=>r.stageId===state.passedStage);
 const selected=manualMode?raids.find(r=>r.raidId===options.raidId):null;
 const raidName=raid=>expeditionRaidName(raid)||(raid?'远征副本 '+raid.raidId:'目标副本（名称待同步）');
 const currentName=cfg?raidName(cfg):'当前远征副本';
 const challenge=manualMode?manualMode==='push':options.autoStart===true;
 const sweep=manualMode?manualMode==='sweep':!challenge&&options.sweep===true;
 const targetStage=manualMode?options.targetStage:0;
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
 const positions=state.formation?.heroPositions;
 if(options.claimPass||reconcilePass){
  try{
   plan.pass=await readExpeditionPass(client);
   if(options.claimPass)planExpeditionPass(plan.pass,config,clock(client),actions,notes);
  }catch(error){notes.push('远征战令 · '+error.message);}
 }
 const base={raidId:state.raidId,endTime:state.endTime,before:state.passedStage,fingerprint,snapshot:digest([state.hero,state.formation,state.buff,state.stageBuff]),costs:[]};
 if(active){
  if(manualMode&&state.raidId!==options.raidId){notes.push(currentName+'进行中，所选为'+raidName(selected)+'，等待当前远征结束');return plan;}
  if(complete){if(!state.gotFinal&&options.claimReward)actions.push({...base,kind:'claim',request:'ExpeditionGotFinalRewardRequest',body:{raidId:state.raidId},label:'领取远征通关奖励'});else notes.push('本次远征已完成');}
  else if(state.endTime<=now)notes.push('本次远征已到重置时间');
  else if(!challenge)notes.push(currentName+'进行中'+(manualMode?'，等待当前远征结束':'，自动挑战未开启'));
  else{
   const team=expeditionTeam(useFormations?chosenFormation?.formation.heroPositions:positions);
   const stopReason=expeditionProtection(state,options,team,heroes.heroes,records,client.protocol?.BattleAttr?.attri_healthPoint??healthAttribute);
   if(stopReason){plan.stopReason=stopReason;notes.push(stopReason);}
   else if(useFormations && !chosenFormation)notes.push('没有完整且全员存活的所选远征阵容，暂停推进');
   else if(Array.isArray(state.stageBuff)&&state.stageBuff.length){
    const legal=state.stageBuff.filter(id=>{const r=table(config,'ExpeditionBuffsCfg').find(r=>r.buffId===id),num=state.buff?.find(b=>b.buffId===id)?.num??0;return r&&natural(num)&&(!positive(r.maxLayer)||num<r.maxLayer);});
    const selected=options.buffIds.map(Number).find(id=>legal.includes(id))??legal[0];
    const card=table(config,'ExpeditionBuffsCfg').find(r=>r.buffId===selected);
    if(card)actions.push({...base,kind:'buff',buffId:selected,request:'ExpeditionChooseBuffRequest',body:{raidId:state.raidId,buffId:selected},beforeBuff:state.buff?.find(b=>b.buffId===selected)?.num??0,label:'远征选择增益 · '+expeditionBuffName(card)});else notes.push('候选增益无合法未满层选项');
   }else{
    const next=stages[index+1];
    const selected=chosenFormation;
    const currentFormation=selected ? expeditionFormationKey(state.formation) : null;
    if(!natural(targetStage))notes.push('远征目标关数未确认');
    else if(targetStage>0&&index+2>targetStage)notes.push('远征已达到目标 '+targetStage+' 关');
    else if(selected && formationSignature(selected.formation) !== currentFormation) {
     const formation={...selected.formation,petUid:selected.formation.petUid==='0'?0:automationWireId(selected.formation.petUid)};
     actions.push({...base,kind:'formation',request:'ExpeditionSaveFormationRequest',body:{raidId:state.raidId,formation},
      formationKey:formationSignature(selected.formation),label:'应用远征阵容 · '+selected.name});
    }
    else if(!living(positions))notes.push('请先在游戏内设置远征阵容，阵中英雄必须存活；自动化不替换阵容');
    else if(next)actions.push({...base,kind:'battle',stageId:next.stageId,heroIds:expeditionTeam(positions),request:'ExpeditionChallengeRequest',body:{raidId:state.raidId,stageId:next.stageId},label:currentName+' 第'+(index+2)+'关'});
   }
  }
 }else if(manualMode&&(!selected||player.level<selected.unlockLv))notes.push('目标远征未配置或等级未开放');
 else if(!challenge&&!sweep)notes.push(manualMode?'当前没有可领取通关奖励的远征':'当前没有进行中的远征，自动挑战和扫荡未开启');
 else if(!manualMode&&!state.passedRaid.every(positive))notes.push('远征通关记录未完整同步，暂停自动选本');
 else{
  const passed=new Set(state.passedRaid);
  const highest=state.passedRaid.reduce((max,id)=>positive(id)?Math.max(max,id):max,0);
  if(sweep){
   const raid=manualMode?selected:raids.find(row=>row.raidId===highest);
   if(!manualMode&&highest&&!raid)notes.push('最高已通关副本的配置未同步，暂停扫荡');
   else if(!raid||!passed.has(raid.raidId))notes.push(manualMode?'所选副本未通关，不可扫荡':'暂无已通关的远征副本可扫荡');
   else actions.push({...base,kind:'sweep',raidId:raid.raidId,request:'ExpeditionSweepRequest',body:{raidId:raid.raidId},label:'扫荡'+raidName(raid)});
  }else if(!manualMode||options.autoStart){
   const ordered=raids.filter(row=>positive(row.raidId)).sort((a,b)=>a.raidId-b.raidId);
   const next=ordered.find(row=>row.raidId>highest);
   const candidates=manualMode?[selected]:[next,...ordered.filter(row=>passed.has(row.raidId)).reverse()].filter(Boolean);
   const members=formations.flatMap(entry=>entry.formation.heroPositions.map(slot=>slot.heroId));
   const qualities=new Map(table(config,'HeroCfg').map(row=>[row.id,row.qualityIndex]));
   const owned=new Map(heroes.heroes.map(hero=>[hero.heroId,hero]));
   const entryBlocker=raid=>{
    if(!positive(raid.unlockLv)||player.level<raid.unlockLv)return '未达到副本开放等级';
    if(!positive(raid.heroCount)||!raidStages(config,raid.raidId).length)return '副本关卡或参战人数未同步';
    if(manualMode&&ordered.some(row=>row.raidId<raid.raidId&&!passed.has(row.raidId)))return '前置远征尚未通过';
    const req=raid.oraRequir;
    if(!Array.isArray(req)||req.length!==2||!req.every(n=>natural(Number(n)))||
       [...owned.values()].filter(hero=>hero.star>=Number(req[1])&&(qualities.get(hero.heroId)??0)>=3).length<Number(req[0]))
     return '所需英雄星级条件未满足';
    return '';
   };
   let firstReason='',recommendation;
   for(const raid of candidates){
    const reason=entryBlocker(raid);
    if(reason){firstReason||=raidName(raid)+' · '+reason;continue;}
    let heroIds=members.length===raid.heroCount?members:options.heroIds??[];
    const recommended=!manualMode&&!heroIds.length;
    if(recommended){
     recommendation??=await readRecommendedExpeditionHeroes(client,config)
      .then(ids=>({ids}),()=>({reason:'游戏推荐英雄待同步，无法核对第 1、2 支远征舰队的当前编队'}));
     if(recommendation.reason){firstReason||=raidName(raid)+' · '+recommendation.reason;continue;}
     heroIds=recommendation.ids;
    }
    if(useFormations&&(!members.length||bound.length!==presetIds.length||members.some(id=>!heroIds.includes(id)))){
     firstReason||=raidName(raid)+' · '+(recommended?'游戏推荐名单不含所选主力或后备的全部英雄，请手选参战名单':'新局名单须包含所选主力和后备的全部英雄');
     continue;
    }
    if(heroIds.length!==raid.heroCount||new Set(heroIds).size!==heroIds.length||heroIds.some(id=>!owned.has(id))){
     firstReason||=raidName(raid)+' · '+(recommended?'游戏推荐须有 '+raid.heroCount+' 名不同的已拥有英雄，请核对第 1、2 支远征舰队或手选参战名单'
      :'新远征必须明确选择 '+raid.heroCount+' 名已拥有英雄');
     continue;
    }
    actions.push({...base,kind:'start',raidId:raid.raidId,heroIds:[...heroIds],request:'ExpeditionChooseRaidRequest',
     body:{raidId:raid.raidId,heroId:[...heroIds]},label:'挑战'+raidName(raid)+' · 开局'+(recommended?'（游戏推荐英雄）':'')});
    break;
   }
   if(firstReason)notes.push(firstReason);
   else if(!candidates.length)notes.push('当前没有可挑战的已确认远征副本');
  }else notes.push('当前没有可续接远征，请先选择完整的参战阵容');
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
 return failures>=limitOrUnlimited(options.maxFailures) ? '同一阵容与战力的本关失败次数已达上限，等待实际状态变化' : '';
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
 const plan=await readExpedition(client,config,player,options,{presets,records,manualMode,reconcilePass:pending?.[1].details.expected?.kind==='pass'});
 if(pending){
  const [key,record]=pending,e=record.details.expected;
  if(records[key+':result']?.confirmed||matches(e,plan.state,plan.pass)){
   const stopped=manualMode!=='claim'&&options.stopOnHeroDeath&&record.details.expeditionDeathStop===1&&
    record.details.heroDeaths?.length&&sameExpedition(e,plan.state);
   ledger.resolveKey(key,true);report({label:ctx.label,ok:true,
    ...(stopped?{stop:true,reason:deathStopReason(record.details.heroDeaths)}:{reason:'已核实前次远征操作'})});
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
 if(!action)return waiting(ctx,plan.stopReason||plan.actions.map(reasonFor).find(Boolean)||plan.notes.join('；')||'当前没有可执行远征动作');
 const daily=action.kind==='battle'?dailyAdvanceRound(ledger,advanceRounds,player,'expedition',action.raidId,options.oncePerDay):null;
 const fresh=await readExpedition(client,config,player,options,{presets,records,manualMode});if(!allowed())return;
 if(!fresh.actions.some(a=>digest(a)===digest(action)))return waiting(ctx,fresh.stopReason||'远征进度、阵容或增益已变化');
 const usage=ledger.snapshot();
 const key=scope+':'+(action.kind==='pass'?'pass:'+digest([action.endTime,action.entitled]):digest([action,usage.day,usage.counters.expeditionActions??0]));let ticket,details;
 try{
  const reservation=daily?.reservation()??{};
  details={scope,expected:action,...reservation.details};
  ticket=ledger.reserve({expeditionActions:1,...reservation.counters},reservation.limits,{},{uniqueKey:key,details});
 }catch(error){return waiting(ctx,error.message);}
 const autoModeChanged=()=>!manualMode&&(action.kind==='sweep'?options.autoStart||!options.sweep
  :['start','formation','buff','battle'].includes(action.kind)&&!options.autoStart);
 const beforeSend=()=>{if(!allowed()||autoModeChanged()||daily&&(!daily.current()||ticket.day!==daily.day)||
  ['pass','battle','formation','buff'].includes(action.kind)&&clock(client)>=action.endTime)throw Object.assign(Error('远征设置、日期或截止时间已变化'),{notSent:true});return true;};
 let stopReason='';
 const rememberDeaths=health=>{
  if(!options.stopOnHeroDeath||stopReason)return;
  const heroDeaths=action.heroIds.filter(id=>health.get(id)===0);
  if(!heroDeaths.length)return;
  stopReason=deathStopReason(heroDeaths);
  // 先把已收到的阵亡结果写入原战斗凭据，即使进度回读失败也保留保护。
  if(!ledger.updateKeyDetails(key,{...details,expeditionDeathStop:1,heroDeaths},{expectedActivePendingId:ticket.id}))
   throw Error('远征阵亡保护凭据已变化，等待核对');
 };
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
  const battleReply=action.kind==='battle'&&response?.raidId===action.raidId&&[action.before,action.stageId].includes(response.stageId);
  if(battleReply&&options.stopOnHeroDeath)rememberDeaths(expeditionHealth(rewardData(response.hero)));
  const after=await readExpeditionState(client),won=matches(action,after);
  if(action.kind==='battle'&&!won){if(!battleReply||!sameExpedition(action,after)||after.passedStage!==action.before)throw Error('远征战果及进度尚未确认');}
  else if(!won)throw Error('远征操作尚未回读确认');
  if(action.kind==='battle'){
   if(!stopReason&&(options.stopOnHeroDeath||positive(options.minTeamHpPercent))){
    const health=expeditionHealth(after.hero);
    rememberDeaths(health);
    stopReason||=expeditionHealthStop(options,action.heroIds,health,fresh.heroes,
     client.protocol?.BattleAttr?.attri_healthPoint??healthAttribute);
   }
   const result=ledger.reserve({},{},{},{uniqueKey:key+':result',details:{scope,kind:'result',expected:action,won}});
   ledger.confirm(result);
  }
  const reason=action.kind==='battle'?(won?'本关已通过':'本关未通过，保留失败次数'):'已回读确认';
  ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed',
   ...(stopReason?{stop:true,reason:reason+' · '+stopReason}:{reason})});
 }catch(error){const rejected=error.notSent||(error.prompt&&error.request===action.request);if(rejected)ledger.cancel(ticket);else daily?.markStarted();report({label:action.label,ok:false,status:rejected?'rejected':'unknown',...(stopReason?{stop:true,reason:stopReason}:{}),error:error.message});}
}
