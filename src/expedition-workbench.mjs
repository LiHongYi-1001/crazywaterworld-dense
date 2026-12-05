import { setTimeout as delay } from 'node:timers/promises';
import { clock, positive, table } from './activity-actions.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { heroIcon } from './art.mjs';
import { expeditionBuffName, expeditionRaidName } from './config.mjs';
import { expeditionFormations } from './saved-lineups.mjs';
import { readExpedition, serviceExpedition, setExpeditionWorkbenchActive } from './expedition-auto.mjs';

const stagesOf = (config, raidId) => table(config,'ExpeditionStageCfg').filter(row=>row.raidId===raidId);
const modes = new Set(['push','sweep','claim']);

export function expeditionWorkbenchStatus(task) {
  return {running:!!task?.running,stopping:!!task?.stopping,status:task?.status ?? '',history:task?.history ?? []};
}

export async function readExpeditionWorkbench(client, config, player, settings, ledger) {
  const options = settings.expedition;
  const scope = 'expedition:' + exactAutomationId(player.worldId) + ':' + exactAutomationId(player.playerId);
  const records = options.stopOnHeroDeath ? ledger.keyRecords({details:{scope,expeditionDeathStop:1}}) : undefined;
  const {state, pass, notes} = await readExpedition(client,config,player,{...options,claimPass:true},
    {presets:settings.lineups?.presets,records,manualMode:'push'});
  const configs = table(config,'ExpeditionRaidCfg');
  const buffs = table(config,'ExpeditionBuffsCfg');
  const stages = stagesOf(config,state.raidId).sort((a,b)=>a.stageId-b.stageId);
  const passed = stages.findIndex(row=>row.stageId===state.passedStage)+1;
  const heroNames = new Map(table(config,'HeroCfg').map(row=>[row.id,row.name||row.id]));
  const hero = heroId => ({id:heroId,name:heroNames.get(heroId)??heroId,icon:heroIcon(heroId)});
  const pending = Object.values(ledger.keyRecords({details:{scope},unconfirmedOnly:true})).some(row=>!row.expired);
  return {
    role:exactAutomationId(player.playerId), world:exactAutomationId(player.worldId), pending,
    now:clock(client), raidId:state.raidId, endTime:state.endTime, passed, total:stages.length,
    active:state.raidId>0 && state.endTime>clock(client), finalClaimable:!!stages.length&&passed===stages.length&&!state.gotFinal,
    raids:configs.map(row=>({id:row.raidId,name:expeditionRaidName(row)||'远征 ' + row.raidId,
      need:row.heroCount,total:stagesOf(config,row.raidId).length,
      available:player.level>=row.unlockLv && !configs.some(before=>before.raidId<row.raidId&&!state.passedRaid.includes(before.raidId)),
      cleared:state.passedRaid.includes(row.raidId)})),
    targetRaid:state.raidId && state.endTime>clock(client) ? state.raidId : options.raidId,
    targetStage:options.targetStage, buffOrder:options.buffIds, presetIds:options.presetIds ?? [],
    buffs:buffs.map(row=>({id:row.buffId,name:expeditionBuffName(row)})), choices:state.stageBuff??[], activeBuffs:state.buff??[],
    presets:(settings.lineups?.presets??[]).map(row=>({id:row.id,name:row.name,members:row.formation.heroPositions.map(slot=>hero(slot.heroId))})),
    roster:(state.hero??[]).map(row=>({...hero(row.heroId),hp:row.hp??null})),
    lineup:(state.formation?.heroPositions??[]).map(slot=>hero(slot.heroId)),
    pass:pass ? {score:pass.score,endTime:pass.endTime} : null, notes,
  };
}

export function expeditionWorkbenchDraft(config, settings, payload) {
  if (!modes.has(payload.mode)) throw Error('请选择远征操作');
  const raid = table(config,'ExpeditionRaidCfg').find(row=>row.raidId===payload.raidId);
  if (!raid) throw Error('远征副本未确认，请刷新');
  const pick = payload.presets??[], buffs = payload.buffIds??settings.expedition.buffIds.map(Number);
  const formations = expeditionFormations(settings.lineups?.presets, pick);
  const heroIds=formations.flatMap(row=>row.formation.heroPositions.map(slot=>slot.heroId));
  const legalBuffs=new Set(table(config,'ExpeditionBuffsCfg').map(row=>row.buffId));
  if (!Array.isArray(buffs) || buffs.length>legalBuffs.size || new Set(buffs).size!==buffs.length || !buffs.every(id=>legalBuffs.has(id)))
    throw Error('增益优先级包含未知或重复选项');
  const push=payload.mode==='push';
  if (push && (!positive(payload.targetStage) || payload.targetStage>stagesOf(config,raid.raidId).length))
    throw Error('请填写有效的目标关数');
  return {...settings,expedition:{...settings.expedition,enabled:true,raidId:raid.raidId,
    targetStage:push?payload.targetStage:0,autoStart:push&&heroIds.length===raid.heroCount,heroIds,
    manualFormations:formations,buffIds:buffs,oncePerDay:false,
    claimPass:payload.mode==='claim',claimReward:payload.mode==='claim',sweep:payload.mode==='sweep'}};
}

export function startExpeditionWorkbench(client,config,player,draft,{mode,ledger,enabled,schedule,report}) {
  const task={running:true,stopping:false,status:'正在准备远征',history:[]};
  const active=()=>!task.stopping&&enabled();
  setExpeditionWorkbenchActive(client,true);
  const receive=entry=>{
    task.history.unshift({at:Date.now(),...entry});
    if(task.history.length>30)task.history.pop();
    task.status=entry.reason||entry.error||entry.label;
    report(entry);
  };
  task.job=(async()=>{
    try {
      while(active()) {
        let result;
        await schedule(async()=>{
          if(!active())return;
          await serviceExpedition(client,config,{player,ledger,enabled:active,getSettings:()=>draft,manualMode:mode,
            report:entry=>{result=entry;receive(entry);}});
        });
        if(!result?.ok || result.stop || mode==='sweep')break;
        await delay(1000);
      }
      if(task.stopping)task.status='已暂停手动远征';
      else if(!enabled())task.status='账号连接或配置已变化，已结束本次手动远征';
    } catch(error) {
      receive({label:'远征',ok:false,error:error.message});
    } finally {
      task.running=false;
      task.stopping=false;
      setExpeditionWorkbenchActive(client,false);
    }
  })();
  return task;
}
