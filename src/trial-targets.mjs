import { limitOrUnlimited } from './configured-limits.mjs';
import{read,table,natural,waiting}from './activity-actions.mjs';import{exactAutomationId}from './automation-policy.mjs';import{createHash}from 'node:crypto';
import { challengeRejected, requestChallenge, TRIAL_CHALLENGE } from './battle-pacing.mjs';
import { knownTrialProgress,reconcileTrialChallenge } from './trials.mjs';
import { selectedSavedLineup, trialLineupIds } from './lineup-execution.mjs';
import { formationSignature } from './saved-lineups.mjs';
import { dailyAdvanceRound } from './advance-rounds.mjs';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
const trialStages = (config, raidId) => table(config, 'TrialRaidStageCfg').filter(row => row.raidId === raidId);
export function readTrialTargetRecords(ledger, player) {
 const actor=[exactAutomationId(player?.worldId),exactAutomationId(player?.playerId)];
 return actor.every(Boolean)?ledger.keyRecords({kinds:['battle','result'],details:{scope:'trial-auto:'+actor.join(':')}}):{};
}
export async function readTrialTargets(client,config,player,options,records={},settings=null){
 const targets=options.targets.filter(row=>Number.isSafeInteger(row.target)&&row.target>=0);
 if(!targets.length)return {actions:[],notes:['试炼副本均未开启']};
 const heroes=await read(client,'AllHero');if(!Array.isArray(heroes.heroes))throw new Error('试炼参战英雄状态未确认');
 const fingerprint=hash([player.power,heroes.heroes.map(h=>[h.heroId,h.level,h.star,h.power,h.skills]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))]),actions=[],notes=[];
 const scope='trial-auto:'+exactAutomationId(player.worldId)+':'+exactAutomationId(player.playerId);
 const losses=new Map();
 for(const r of Object.values(records)){
  const d=r.details;
  if(!r.confirmed||d?.scope!==scope||d.kind!=='result'||d.won)continue;
  const key=d.raidId+':'+d.stageId+':'+d.fingerprint;
  losses.set(key,(losses.get(key)??0)+1);
 }
 for(const target of targets){
  const raidId=Number(target.id),definition=table(config,'TrialRaidCfg').find(r=>r.raidId===raidId),stages=trialStages(config,raidId).sort((a,b)=>a.stageLevel-b.stageLevel);
  if(!definition||!stages.length){notes.push('副本'+target.id+'：当前配置未确认');continue;}if(player.level<stages[0].openLevel){notes.push(definition.title+'：等级尚未开放');continue;}
  const state=await read(client,'TrialRaidInfo',{raidId});const raid=state.raid;if(raid?.raidId!==raidId||!natural(raid.passedStage)||(raid.passedStage&&!stages.some(r=>r.stageId===raid.passedStage)))throw new Error('试炼当前关卡未能确认');
  try{await reconcileTrialChallenge(client,raidId,raid.passedStage,'挂机');}
  catch(error){if(error.code!=='VERIFICATION_PENDING')throw error;notes.push(definition.title+' '+error.message);continue;}
  const next=stages.find(r=>r.stageId>raid.passedStage);
  if(!next){notes.push(definition.title+'：当前配置无下一关');continue;}
  if(target.target>0&&next.stageLevel>target.target){notes.push(definition.title+'：已达目标');continue;}if(player.level<next.openLevel){notes.push(definition.title+'：下一关角色等级不足');continue;}
  const ids=trialLineupIds(settings,raidId);
  const candidates=(ids.length?ids:['']).map(presetId=>{
   const lineup=selectedSavedLineup(settings,{mode:'trial',raidId,presetId});
   const key=lineup?hash([fingerprint,formationSignature(lineup.formation)]):fingerprint;
   return {lineup,key,failures:losses.get(raidId+':'+next.stageId+':'+key)??0};
  }).filter(row=>row.failures<limitOrUnlimited(options.maxFailures)).sort((a,b)=>a.failures-b.failures);
  const chosen=candidates[0], label=definition.title+' 第'+next.stageLevel+'关';
  if(!chosen){notes.push(label+'：已选阵容本战力失败达上限');continue;}
  actions.push({kind:'trialAuto',raidId,stageId:next.stageId,target:next.stageLevel,before:raid.passedStage,
    fingerprint:chosen.key,label:label+(chosen.lineup?' · '+chosen.lineup.name:''), costs:[],
    ...(chosen.lineup?{presetId:chosen.lineup.id}:{})});
 }
 return{actions,notes};
}
export async function serviceTrialTargets(client,config,{player,getSettings,ledger,enabled,manualRunning=()=>false,report,signal,executeBattle=work=>work(),advanceRounds}){
 const settings=getSettings(),options=settings.trialAuto;if(!options?.enabled||!ledger)return;
 const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];if(actor.some(v=>!v))return;
 const scope='trial-auto:'+actor.join(':'),ctx={report,label:'试炼常驻推关'};
 const allowed=()=>enabled()&&client.connected&&getSettings()===settings&&getSettings().trialAuto===options&&options.enabled&&actor[0]===exactAutomationId(player.worldId)&&actor[1]===exactAutomationId(player.playerId);
 const records=readTrialTargetRecords(ledger,player);
 for(const[key,record]of Object.entries(records)){if(record.confirmed||record.details?.scope!==scope||record.details.kind!=='battle')continue;
  const outcome=ledger.keyRecord(key+':result'),e=record.details.expected,state=await read(client,'TrialRaidInfo',{raidId:e.raidId});
  const passed = state?.raid?.passedStage;
  const confirmed = state?.raid?.raidId === e.raidId && knownTrialProgress(passed, trialStages(config, e.raidId), e.stageId);
  if(outcome?.confirmed||confirmed){ledger.resolveKey(key,true);report({label:ctx.label,ok:true,reason:'已核实前次试炼进度'});}else waiting(ctx,'前次挑战结果待核实，不重复推关');return;
 }
 const plan=await readTrialTargets(client,config,player,options,records,settings);
 if(!limitOrUnlimited(options.dailyLimit))return waiting(ctx,'每日推关上限为0');
 for(const action of plan.actions){
  if(manualRunning(action.raidId))continue;
  const daily=dailyAdvanceRound(ledger,advanceRounds,player,'trial',action.raidId,options.oncePerDay);
  if(daily?.reason){plan.notes.push(action.label+'：'+daily.reason);continue;}
  const failures=Object.values(records).filter(r=>r.confirmed&&r.details?.scope===scope&&r.details.kind==='result'&&!r.details.won&&r.details.raidId===action.raidId&&r.details.stageId===action.stageId&&r.details.fingerprint===action.fingerprint).length;
  if(failures>=limitOrUnlimited(options.maxFailures)){plan.notes.push(action.label+'：本战力连续失败已达上限，等待战力变化');continue;}
  let key, ticket, limitReason, battleReplied = false;
  const canSend = () => allowed() && !manualRunning(action.raidId) && (!daily || daily.current()) && (!ticket || ledger.snapshot().day === ticket.day);
  try {
   await executeBattle(async () => {
    const reply = await requestChallenge(client, TRIAL_CHALLENGE, { raidId: action.raidId, stageId: action.stageId }, {
      signal, enabled: canSend,
      async prepare() {
        const fresh = await readTrialTargets(client, config, player, options, readTrialTargetRecords(ledger, player), settings);
        if (!canSend() || signal?.aborted || !fresh.actions.some(row => hash(row) === hash(action))) return false;
        const usage = ledger.snapshot();
        key = scope + ':' + hash([action, usage.counters.trialAutoChallenges ?? 0, usage.day]);
        if (ledger.hasKey(key)) return false;
        try {
          const reservation=daily?.reservation()??{};
          ticket = ledger.reserve({ trialAutoChallenges: 1, ...reservation.counters }, { trialAutoChallenges: limitOrUnlimited(options.dailyLimit), ...reservation.limits }, {},
            { uniqueKey: key, details: { scope, kind: 'battle', expected: action, ...reservation.details } });
        } catch (error) {
          limitReason = error.message;
          return false;
        }
      },
    });
    if (!ticket) return;
    daily?.markStarted();
    battleReplied = true;
    if (reply?.raidId !== action.raidId || reply?.stageId !== action.stageId) throw new Error('试炼挑战回包关卡不符');
    const state = await read(client, 'TrialRaidInfo', { raidId: action.raidId });
    const stages = trialStages(config, action.raidId);
    if (state?.raid?.raidId !== action.raidId || !knownTrialProgress(state.raid.passedStage, stages, action.before))
      throw new Error('试炼挑战后进度无法确认');
    const won = state.raid.passedStage >= action.stageId;
    const result = ledger.reserve({}, {}, {}, { uniqueKey: key + ':result',
      details: { scope, kind: 'result', raidId: action.raidId, stageId: action.stageId, fingerprint: action.fingerprint, won } });
    ledger.confirm(result);
    ledger.confirm(ticket);
    report({ label: action.label, ok: true, status: 'confirmed',
      reason: won ? '本关已通过' : '本关未通过，阵容累计失败 ' + (failures + 1) + (options.maxFailures?'/'+options.maxFailures:' 次') });
   }, { mode: 'trial', raidId: action.raidId, presetId:action.presetId ?? '', enabled: canSend, signal });
   if (limitReason) return waiting(ctx, limitReason);
   if (!ticket) continue;
  } catch (error) {
    if (!battleReplied && error.notSent) {
      ledger.cancel(ticket);
      return waiting(ctx, error.lineupRecovery?.reason ?? error.message);
    }
    const rejected = !battleReplied && challengeRejected(error, TRIAL_CHALLENGE);
    if (rejected) ledger.cancel(ticket);
    else if (ticket) daily?.markStarted();
    if (error.lineupRestorePending) return waiting(ctx, error.lineupRecovery?.reason ?? error.message);
    if (!ticket) throw error;
    report({ label: action.label, ok: false, status: rejected ? 'rejected' : 'unknown', error: error.message,
      reason: rejected ? '服务器明确拒绝，本次未计战败' : '试炼战果未确认，暂停推关，等待核对前次进度' });
  }
  return;
 }
 waiting(ctx,plan.notes.join('；')||'当前没有可推关目标');
}
