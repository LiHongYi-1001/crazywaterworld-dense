import { limitOrUnlimited } from './configured-limits.mjs';
import {serviceUltraTactics,ultraTacticsJournal} from './ultra-tactics.mjs';
import {readUltraState,serviceUltraFormation,ultraFormationJournal} from './ultra-formations.mjs';
import {read,table,clock,dayOf,natural,positive,digest,waiting,waitingForOpening} from './activity-actions.mjs';
import {exactAutomationId} from './automation-policy.mjs';
import {advanceRoundBlocker,dailyAdvanceRound} from './advance-rounds.mjs';
const names=['简单','普通','困难'],fields=['easy','normal','hard'];
// 每个词条组最多选一个等级，评分与客户端一致：1 + 各组所选等级评分之和。
export function ultraCandidates(config,raidId,lv,target){
 const cfg=table(config,'UltraStageCfg').find(r=>r.id===raidId),groups=cfg?.[fields[lv]+'Affix'];
 if(!Array.isArray(groups)||!groups.length||!positive(target))throw Error('极限试炼难度或评分目标未确认');
 const choices=groups.map(group=>table(config,'BattleAffixCfg').filter(r=>r.groupId===group));
 if(choices.some(rows=>!rows.length||rows.some(r=>!positive(r.id)||!positive(r.level)||!positive(r.score)||!Number.isFinite(r.power))))throw Error('极限试炼词条配置不完整');
 const max=target+Math.max(...choices.flat().map(r=>r.score)),keep=4;
 let dp=new Map([[1,[{score:1,power:0,ids:[]}]]]);
 for(const rows of choices){const next=new Map();for(const variants of dp.values())for(const candidate of variants)for(const row of [null,...rows]){
   const score=candidate.score+(row?.score??0);if(score>max)continue;
   const value={score,power:candidate.power+(row?.power??0),ids:row?[...candidate.ids,row.id]:candidate.ids};
   const list=next.get(score)??[];list.push(value);list.sort((a,b)=>a.power-b.power||a.ids.length-b.ids.length||a.ids.join(',').localeCompare(b.ids.join(',')));if(list.length>keep)list.length=keep;next.set(score,list);
  }dp=next;
 }
 return [...dp.values()].flat().sort((a,b)=>a.score-b.score||a.power-b.power);
}
function rewards(config,player){const season=Math.floor(Number(exactAutomationId(player.worldId))/1e6)%1000,all=table(config,'UltraScoreRewardCfg'),versions=all.map(r=>r.season).filter(s=>natural(s)&&s<=season),chosen=Math.max(-1,...versions);return all.filter(r=>r.season===chosen);}
export async function readUltraPlan(client,config,player,options,records={}){
 const open=await read(client,'UltraOpen'),time=clock(client),notes=[],actions=[];
 const knownWindow = positive(open.startTime) && positive(open.endTime) && open.startTime < open.endTime;
 const outsideWindow = knownWindow && (time < open.startTime || time >= open.endTime);
 const unavailable = open.raidId === 0 || outsideWindow;
 if (!positive(open.raidId) || !knownWindow || outsideWindow)
  return { actions, notes:[unavailable ? '极限试炼活动未开放或已结束' : '极限试炼活动窗口未确认'], open, unavailable };
 const raid=table(config,'UltraRaidCfg').find(r=>r.id===open.raidId);if(!raid||raid.isOpen!==true)throw Error('当前极限试炼活动配置未确认');
 const state=await readUltraState(client);if(!Array.isArray(state.score)||!Array.isArray(state.gotScoreId)||!Array.isArray(state.forms))throw Error('极限试炼积分或阵容未完整返回');
 if(state.score.some(r=>![0,1,2].includes(r.lv)||!natural(r.score)))throw Error('极限试炼分数无效');
 const scoreRows=rewards(config,player),eligible=scoreRows.filter(r=>state.score.some(s=>s.lv===names.indexOf(r.lv)&&s.score>=r.score)&&!state.gotScoreId.includes(r.id));
 if(options.claimReward&&eligible.length)actions.push({kind:'claim',request:'GotUltraScoreRewardRequest',body:{id:eligible.map(r=>r.id)},ids:eligible.map(r=>r.id),label:'领取极限试炼已达标奖励',costs:[]});
 const heroes=options.challenge?await read(client,'AllHero'):null,fingerprint=digest([state.forms,heroes?.heroes?.map(h=>[h.heroId,h.level,h.star,h.power,h.exclusive,h.skillLevels,h.skillUpgrades]),player.power]);
 if(options.challenge&&!Array.isArray(heroes?.heroes))throw Error('极限试炼参战英雄状态未同步');
 const positions=state.forms.flatMap(f=>f.heroPositions??[]),heroIds=positions.map(h=>h.heroId);
 const formsReady=state.forms.length>0&&state.forms.every(f=>f.heroPositions?.length)&&new Set(heroIds).size===heroIds.length;
 if(options.challenge&&!formsReady)notes.push('当前阵容为空或重复占用英雄，请先在游戏内完成编队');
 const candidates=[],eligibleLvs=[];
 for(const text of options.levels){const lv=Number(text),best=state.score.find(s=>s.lv===lv)?.score??0,target=Math.max(0,...scoreRows.filter(r=>r.lv===names[lv]).map(r=>r.score));
  if(!target){notes.push(names[lv]+'：当前赛季奖励门槛未确认');continue;}
  if(best>=target){notes.push(names[lv]+'：已达到最高奖励门槛 '+target);continue;}
  if(options.challenge)eligibleLvs.push(lv);
  if(!options.challenge||!formsReady)continue;
  const all=ultraCandidates(config,open.raidId,lv,target),tried=new Set(Object.values(records).filter(r=>r.confirmed&&r.details?.kind==='ultraResult'&&r.details.raidId===open.raidId&&r.details.startTime===open.startTime&&r.details.lv===lv&&r.details.fingerprint===fingerprint).map(r=>r.details.ids.join(',')));
  const candidate=all.find(c=>c.score>best&&!tried.has(c.ids.join(',')));
  if(!candidate){notes.push(names[lv]+'：本阵容已尝试当前有限搜索候选，等待实际养成或阵容变化');continue;}
  const item={kind:'battle',request:'UltraFightRequest',body:{lv,affixId:candidate.ids},lv,ids:candidate.ids,score:candidate.score,before:best,target,fingerprint,label:names[lv]+'极限试炼，候选评分 '+candidate.score+'（历史 '+best+'，目标 '+target+'）',costs:[]};actions.push(item);candidates.push({...item,affixes:candidate.ids.map(id=>table(config,'BattleAffixCfg').find(r=>r.id===id))});
 }
 notes.push('有限词条搜索按配置评分和power排序，不预测战斗胜率；每个评分保留至多4组，不穷举全部组合。');
 return{open,state,actions,notes,candidates,fingerprint,eligibleLvs};
}
const matches=(e,plan)=>e.kind==='claim'?e.ids.every(id=>plan.state?.gotScoreId?.includes(id)):plan.state?.score?.some(s=>s.lv===e.lv&&s.score>=e.score);
export const readUltraResultRecords=ledger=>ledger.keyRecords({kinds:['ultraResult'],confirmedOnly:true});

function readUltraRunRecords(ledger,base){
 const load=view=>{
  const pending=view.keyRecords({scopePrefix:base,unconfirmedOnly:true});
  const names=Object.entries(pending).filter(([,r])=>!r.confirmed&&r.details?.scope?.startsWith(base)).map(([key])=>key+':result');
  return {pending,receipts:names.length?view.keyRecords({names}):{},results:readUltraResultRecords(view)};
 };
 return ledger.withReadView?ledger.withReadView(load):load(ledger);
}

export async function serviceUltra(client,config,{player,getSettings,ledger,enabled,report,forceRestore=false,advanceRounds}){
 const settings=getSettings(),options=settings?.ultra;if(!options||!ledger||!enabled()||!client.connected)return {done:true};
 const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];if(actor.some(v=>!v))return;
 const journal=ultraFormationJournal(ledger,'ultra-formation:'+actor.join(':')),tacticsJournal=ultraTacticsJournal(ledger,'ultra-tactics:'+actor.join(':')),useTactics=options.normalSwap||options.hardBalance||options.initializeEmpty;
 if(!options.enabled&&!journal&&!tacticsJournal)return {done:true};
 const base='ultra:'+actor.join(':')+':',records=options.enabled&&!forceRestore?readUltraRunRecords(ledger,base):null;
 const plan=records?await readUltraPlan(client,config,player,options,records.results):null,ctx={report,label:'极限试炼'};
 const usage=ledger.snapshot(),blockedLv=lv=>advanceRoundBlocker(usage,advanceRounds,player,'ultra',lv,options.oncePerDay);
 if(plan&&options.oncePerDay){
  const groups=new Set([...(plan.eligibleLvs??[]),...plan.actions.filter(action=>action.kind==='battle').map(action=>action.lv)]);
  for(const lv of groups){const reason=blockedLv(lv);if(reason)plan.notes.push(names[lv]+'极限试炼：'+reason);}
  plan.actions=plan.actions.filter(action=>action.kind!=='battle'||!blockedLv(action.lv));
  if(plan.eligibleLvs)plan.eligibleLvs=plan.eligibleLvs.filter(lv=>!blockedLv(lv));
 }
 if(journal||!useTactics&&options.enabled&&options.formationOrder!=='keep'&&options.challenge){const result=await serviceUltraFormation(client,{player,settings,getSettings,ledger,enabled,report,plan,forceRestore:forceRestore||useTactics});if(result.handled)return result;}
 if(tacticsJournal||useTactics&&options.enabled&&options.challenge){const result=await serviceUltraTactics(client,config,{player,settings,getSettings,ledger,enabled,report,plan,forceRestore});if(result.handled)return result;}
 if(!options.enabled||forceRestore)return {done:true};
 if (plan.unavailable) return waitingForOpening(ctx, plan.notes[0], plan.open.startTime);
 if(!plan.state)return waiting(ctx,plan.notes.join('；'));
 const scope=base+plan.open.raidId+':'+plan.open.startTime;
 const actionDay=dayOf(clock(client));
 const allowed=()=>dayOf(clock(client))===actionDay&&enabled()&&client.connected&&getSettings()===settings&&getSettings().ultra===options&&options.enabled&&clock(client)<plan.open.endTime&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':');
 for(const[key,r]of Object.entries(records.pending)){if(r.confirmed||!r.details?.scope?.startsWith(base))continue;
  if(r.details.scope===scope&&(records.receipts[key+':result']?.confirmed||matches(r.details.expected,plan))){ledger.resolveKey(key,true);return waiting(ctx,'已核实前次极限试炼操作');}
  return waiting(ctx,'前次极限试炼结果待核实，暂停重复挑战');
 }
 if(!limitOrUnlimited(options.dailyLimit))return waiting(ctx,'每日极限试炼操作上限为0');const action=plan.actions[0];if(!action)return waiting(ctx,plan.notes.join('；'));
 const fresh=await readUltraPlan(client,config,player,options,records.results);
 const verified=fresh.actions.find(row=>row.kind!=='battle'||!blockedLv(row.lv));
 if(!allowed()||digest(verified)!==digest(action)||digest(fresh.open)!==digest(plan.open))return waiting(ctx,'极限试炼活动、阵容或积分已变化');
 const daily=action.kind==='battle'?dailyAdvanceRound(ledger,advanceRounds,player,'ultra',action.lv,options.oncePerDay):null;
 const key=scope+':'+digest([action,ledger.snapshot().day,ledger.snapshot().counters.ultraActions??0]);let ticket;
 try{
  const reservation=daily?.reservation()??{};
  ticket=ledger.reserve({ultraActions:1,...reservation.counters},{ultraActions:limitOrUnlimited(options.dailyLimit),...reservation.limits},
   {},{uniqueKey:key,details:{scope,expected:action,...reservation.details}});
 }catch(error){return waiting(ctx,error.message);}
 const beforeSend=()=>{if(!allowed()||daily&&(!daily.current()||ticket.day!==daily.day))throw Object.assign(Error('极限试炼设置或活动窗口已变化'),{notSent:true});return true;};
 try{
  if(action.kind==='claim'){await client.sendWatch(action.request,action.body,{window:500,beforeSend});const state=await readUltraState(client);if(!action.ids.every(id=>state.gotScoreId?.includes(id)))throw Error('极限试炼领奖状态未确认');}
  else{
   const reply=await client.request(action.request,action.body,'UltraFightResponse',15000,{beforeSend});
   daily?.markStarted();
   if(!natural(reply.win)||!natural(reply.score)||!Array.isArray(reply.affixId)||digest([...reply.affixId].sort((a,b)=>a-b))!==digest([...action.ids].sort((a,b)=>a-b)))throw Error('战斗回包词条或战果未确认');
   const after=await readUltraState(client),won=reply.win>0,score=after.score?.find(r=>r.lv===action.lv)?.score??0;
   if(won&&(reply.score<action.score||score<reply.score)||!won&&score<action.before)throw Error('极限试炼分数未回读确认');
   const result=ledger.reserve({},{},{},{uniqueKey:key+':result',details:{kind:'ultraResult',raidId:plan.open.raidId,startTime:plan.open.startTime,lv:action.lv,ids:action.ids,fingerprint:action.fingerprint,won}});ledger.confirm(result);
  }
  ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed'});
 }catch(error){const rejected=error.notSent||(error.prompt&&error.request===action.request);if(rejected)ledger.cancel(ticket);else daily?.markStarted();report({label:action.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});}
}
