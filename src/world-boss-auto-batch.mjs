import { exactAutomationId, automationWireId } from './automation-policy.mjs';
import { formationSignature, normalizeFormation, readLineupEditor, validateEditorFormation } from './saved-lineups.mjs';
import { readWorldBoss, runWorldBoss, worldBossFirstBattleRule, worldBossQuote, pickWorldBossFleet } from './world-boss.mjs';
import { dispatchReservationReason, fleetRecordReason, readFleetPlanRecords, recordDispatchDemand } from './fleet-availability.mjs';
import { resourceFieldFleetIdle } from './fleet-settlement.mjs';
import { bindWorldBossFleetLock, ownWorldBossFleetLock, readWorldBossAutoBatch, worldBossAutoBatchKey } from './world-boss-fleet-lock.mjs';
import { applyWorldBossPetSwap, planWorldBossPetSwap, restoreWorldBossPetSwap } from './world-boss-pets.mjs';

const kind='worldBossAutoBatch', label='世界Boss自动连战';
const running=new WeakMap(), busy=new WeakSet();
const isFleet=id=>typeof id==='string'&&/^[1-9]\d*远征船$/.test(id);
const time=client=>Math.floor((Date.now()+(client.serverClockOffsetMs||0))/1000);
const day=seconds=>Math.floor((seconds+28800)/86400);
const equal=(a,b)=>a===null||b===null?a===b:formationSignature(a)===formationSignature(b);
const role=player=>({worldId:exactAutomationId(player?.worldId),playerId:exactAutomationId(player?.playerId??player?.id)});
const sameRole=(a,b)=>!!a.worldId&&!!a.playerId&&a.worldId===b.worldId&&a.playerId===b.playerId;
const pin=(settings,rule)=>JSON.stringify([settings.worldBoss,rule.presets]);

function savedFormation(raw) {
  if (!raw) return null;
  const data=normalizeFormation(raw,{allowEmpty:true});
  // 保留原舰队字段。临时海兽由战备室单独回读和更换。
  if (!Object.hasOwn(raw,'petUid')) delete data.petUid;
  return data;
}

async function readFleets(client) {
  const water=await client.request('OnWaterRequest',{},'OnWaterResponse',8000);
  const own=await client.request('MyFleetsRequest',{},'MyFleetsResponse',8000);
  if(!Array.isArray(water?.building)||!Array.isArray(own?.fleets))throw Error('未取得全队阵容，保留批次保护');
  const forms=new Map(), fleets=new Map();
  for(const dock of water.building) {
    if(!isFleet(dock?.buildingId)||dock.level===0)continue;
    if(!Number.isSafeInteger(dock.level)||dock.level<1||forms.has(dock.buildingId))throw Error('舰队建筑状态不明确');
    forms.set(dock.buildingId,savedFormation(dock.fleet?.formation));
  }
  for(const fleet of own.fleets){
    if(!forms.has(fleet?.buildingId)||fleets.has(fleet.buildingId))throw Error('全队舰船列表和阵容快照不一致');
    fleets.set(fleet.buildingId,fleet);
  }
  return {forms,fleets};
}

function heroOwners(forms) {
  const owners=new Map();
  for(const [id,formation] of forms)for(const slot of formation?.heroPositions??[]){
    if(owners.has(slot.heroId))throw Error('舰队英雄占用回读不一致');
    owners.set(slot.heroId,id);
  }
  return owners;
}

function context(client,player,ledger,record,enabled,report) {
  const data=structuredClone(record.details), epoch=client.connectionEpoch;
  const check=()=>client.connected===true&&client.connectionEpoch===epoch&&sameRole(data.role,role(player))&&
    enabled()&&readWorldBossAutoBatch(ledger)?.id===record.id;
  const save=()=>{
    if(readWorldBossAutoBatch(ledger)?.id!==record.id)throw Error('世界Boss批次已变化');
    ledger.updateKeyDetails(worldBossAutoBatchKey,data);
  };
  const note=(phase,reason)=>{
    if(data.phase===phase&&data.note===reason)return;
    Object.assign(data,{phase,note:reason});save();
    report({label,skipped:true,status:phase==='pending'?'pending':'waiting',reason});
  };
  return {client,player,ledger,record,data,check,save,note,report};
}

function safeFleet(ctx,state,id,settings) {
  const f=state.fleets.get(id);
  if(!resourceFieldFleetIdle(f)||f.autoFight?.isOn)throw Error(id+'未空闲返航，不修改阵容');
  const records=readFleetPlanRecords(ctx.ledger,ctx.data.role.worldId,[id]);
  const reason=fleetRecordReason(records,id,ctx.data.role.worldId)
    || (settings?dispatchReservationReason(ctx.client,settings,'worldBoss',id):'');
  if(reason)throw Error(id+' · '+reason);
  const row=ctx.data.snapshots.find(row=>row.id===id), form=state.forms.get(id);
  if(!row||!form?.presetId||!equal(form,row.current))throw Error(id+'阵容或海兽已变化，未覆盖');
  return row;
}

async function changeFormation(ctx,id,target,allowed,settings) {
  if(!allowed())throw Error('账号或批次已变化，未换阵');
  const state=await readFleets(ctx.client), row=safeFleet(ctx,state,id,settings), before=row.current;
  if(equal(before,target))return;
  const owners=heroOwners(state.forms);
  if(target.heroPositions.some(({heroId})=>owners.has(heroId)&&owners.get(heroId)!==id))
    throw Error(id+'预设英雄仍在其他舰队，未覆盖');
  const wire={presetId:target.presetId,heroPositions:target.heroPositions};
  if(Object.hasOwn(target,'petUid'))wire.petUid=target.petUid==='0'?0:automationWireId(target.petUid);
  ctx.data.pendingWrite={id,before,target};
  ctx.save(); // 在发送前持久化原值和候选值，丢失回执也不会盲目再写。
  let error;
  try {await ctx.client.sendWatch('FleetSaveFormationRequest',{buildingId:id,formation:wire},{beforeSend:allowed});}
  catch(failure) {error=failure;}
  if(error?.notSent) {
    ctx.data.pendingWrite=null;ctx.save();throw error;
  }
  if(!ctx.check())throw Error(id+'换阵结果待重新连接核对');
  const confirmed=(await readFleets(ctx.client)).forms.get(id);
  if(!ctx.check())throw Error(id+'换阵期间账号已变化');
  if(confirmed&&equal(confirmed,target)){
    row.current=target;row.changed=true;ctx.data.pendingWrite=null;ctx.save();
    return;
  }
  if(error?.prompt&&error.request==='FleetSaveFormationRequest'&&confirmed&&equal(confirmed,before)){
    ctx.data.pendingWrite=null;ctx.save();throw error;
  }
  throw Error(id+'换阵或海兽回读待确认，不重复发送');
}

async function configureRound(ctx,preset,allowed,settings) {
  const state=await readFleets(ctx.client), id=ctx.data.fleetId, owners=heroOwners(state.forms);
  const target=safeFleet(ctx,state,id,settings), donors=new Map();
  for(const {heroId} of preset.formation.heroPositions) {
    const lender=owners.get(heroId);
    if(lender&&lender!==id){
      safeFleet(ctx,state,lender,settings);
      const ids=donors.get(lender)??new Set();ids.add(heroId);donors.set(lender,ids);
    }
  }
  for(const [lender,used] of donors){
    const original=state.forms.get(lender);
    await changeFormation(ctx,lender,{...original,heroPositions:original.heroPositions.filter(p=>!used.has(p.heroId))},allowed,settings);
  }
  await changeFormation(ctx,id,{...target.current,presetId:preset.formation.presetId,heroPositions:preset.formation.heroPositions},allowed,settings);
  const swap=await planWorldBossPetSwap(ctx.client,id,preset.formation.petUid,null,allowed,ctx.report);
  if(swap){
    persistPetSwap(ctx,swap);
    await applyWorldBossPetSwap(ctx.client,swap,{check:allowed,persist:value=>persistPetSwap(ctx,value)});
  }
}

function persistPetSwap(ctx,value) {
  ctx.data.petSwap=value;ctx.save();
}

async function restoreRoundPet(ctx) {
  const swap=ctx.data.petSwap;
  if(!swap)return;
  const id=ctx.data.fleetId;
  if(id!=='1远征船')throw Error('世界Boss海兽恢复记录对应舰队不正确');
  const {fleets}=await ctx.client.request('MyFleetsRequest',{},'MyFleetsResponse',8000);
  const fleet=Array.isArray(fleets)?fleets.find(f=>f.buildingId===id):null;
  if(!resourceFieldFleetIdle(fleet)||fleet?.autoFight?.isOn)throw Error('舰队 1 尚未返航，暂不恢复海兽');
  const verified=await restoreWorldBossPetSwap(ctx.client,swap,{check:ctx.check,persist:value=>persistPetSwap(ctx,value),report:ctx.report});
  if(verified===false){
    ctx.data.petCultivationPending=true;
    ctx.data.abort='海兽岗位已恢复，养成待核验，停止本批后续挑战';
    ctx.save();
  }
  return verified;
}

async function restore(ctx) {
  const d=ctx.data;
  if(!ctx.check())return;
  if(d.pendingWrite){
    const state=await readFleets(ctx.client), change=d.pendingWrite;
    const row=d.snapshots.find(row=>row.id===change.id), seen=state.forms.get(change.id);
    if(!ctx.check()||!row||!seen||!equal(seen,change.target)){
      ctx.note('pending',change.id+'换阵结果未明确，保留恢复记录和全队保护');return;
    }
    row.current=change.target;row.changed=true;d.pendingWrite=null;ctx.save();
  }
  await restoreRoundPet(ctx);
  const changed=(d.snapshots??[]).filter(row=>row.changed), wanted=new Map(changed.map(row=>[row.id,row.original]));
  if(changed.length){
    const state=await readFleets(ctx.client), owners=heroOwners(state.forms), finalOwners=heroOwners(wanted);
    if(!ctx.check())return;
    let synchronized=false;
    for(const row of changed){
      const seen=state.forms.get(row.id);
      if(seen&&equal(seen,row.original)){
        if(!equal(row.current,row.original)){row.current=row.original;synchronized=true;}
      }else safeFleet(ctx,state,row.id);
    }
    if(synchronized)ctx.save();
    for(const [hero,id] of finalOwners){
      const owner=owners.get(hero);
      if(owner&&owner!==id&&!wanted.has(owner))throw Error('原阵容英雄已被未修改的舰队占用，等待核对');
    }
    // 先释放本批借调到非原舰队的英雄，再恢复原站位。只写这个批次改过的舰队。
    for(const row of changed){
      const current=row.current;
      const released={...current,heroPositions:current.heroPositions.filter(({heroId})=>!finalOwners.has(heroId)||finalOwners.get(heroId)===row.id)};
      // 若已是原阵容，不需要额外写空站位。
      if(!equal(current,row.original))await changeFormation(ctx,row.id,released,ctx.check);
    }
    for(const row of changed)if(!equal(row.current,row.original))await changeFormation(ctx,row.id,row.original,ctx.check);
    const verified=await readFleets(ctx.client);
    if(changed.some(row=>!verified.forms.has(row.id)||!equal(verified.forms.get(row.id),row.original)))
      throw Error('原舰队阵容和海兽尚未完整回读确认');
  }
  if(!ctx.check())return;
  ctx.ledger.resolveKey(worldBossAutoBatchKey,true,d,{expectedRecordId:ctx.record.id,releaseCompleted:true});
  if(readWorldBossAutoBatch(ctx.ledger)?.id===ctx.record.id)throw Error('原阵容已恢复，批次保护仍待解除');
  running.delete(ctx.client);
  ctx.report({label,ok:!d.petCultivationPending,status:d.petCultivationPending?'pending':'confirmed',
    reason:(d.abort||'已完成 '+d.index+' 场')+' · 原阵容已核对，已解除舰队保护'});
}

function matchesFight(record,d,id) {
  return record?.details?.kind==='worldBoss'&&record.details.autoBatchId===id&&record.details.buildingId===d.fleetId
    &&record.details.beforeCount===d.fight.beforeCount;
}

async function advance(ctx,config,getSettings,enabled,recoveryOnly) {
  const d=ctx.data, tracked=running.get(ctx.client);
  const eligible=()=>{
    const settings=getSettings(), rule=worldBossFirstBattleRule(settings,time(ctx.client));
    return ctx.check()&&enabled()&&!rule.reason&&day(time(ctx.client))===d.quote.day&&pin(settings,rule)===d.policy;
  };
  if(recoveryOnly||tracked?.id!==ctx.record.id||tracked?.epoch!==ctx.client.connectionEpoch||!eligible()){
    if(!d.abort){d.abort='批次已中止，等待恢复原阵容';ctx.save();}
  }
  if(d.fight) {
    const recorded=ctx.ledger.keyRecord(d.fight.key);
    if(!matchesFight(recorded,d,ctx.record.id)){
      if(recorded||d.fight.mayBeSent){ctx.note('pending','出征记录尚未确认，保留舰队保护');return;}
    } else if(!d.fight.mayBeSent){
      // 只预留额度，持久化的发送关口尚未打开。
      ctx.ledger.cancel({id:recorded.id});
    } else {
      if(!recorded.confirmed||recorded.details.active!==false){
        ctx.note(d.abort?'pending':'returning',d.abort?'等待末次派遣核对并返航':'第 '+(d.index+1)+' 场等待原舰队返航');
        return;
      }
      d.lastCount=d.fight.beforeCount;
      if(!d.fight.accepted)d.abort ||= '末次派遣结果曾不明，结束连战';
      else d.index++;
    }
    d.fight=null;ctx.save();
  }
  if(d.abort||d.index>=d.presets.length){await restore(ctx);return;}
  if(await restoreRoundPet(ctx)===false){await restore(ctx);return;}
  if(!d.snapshots){
    const settings=getSettings(), editor=await readLineupEditor(ctx.client,config,ctx.player);
    const state=await readFleets(ctx.client), owners=heroOwners(state.forms);
    d.snapshots=[...state.forms].map(([id,original])=>({id,original,current:original,changed:false}));
    // 须等整批会借用的舰队可修改才开始，不为 Boss 强行撤回在途舰队。
    for(const preset of d.presets){
      const petUid=exactAutomationId(preset.formation.petUid)??'0';
      preset.formation={...validateEditorFormation({...preset.formation,petUid:'0'},editor),petUid};
      for(const {heroId} of preset.formation.heroPositions) {
        const id=owners.get(heroId);
        if(id)safeFleet(ctx,state,id,settings);
      }
    }
    safeFleet(ctx,state,d.fleetId,settings);
    if(!eligible())throw Error('快照后账号或设置已变化');
    ctx.save();
  }
  const preset=d.presets[d.index];
  let why='未确认派遣';
  await runWorldBoss(ctx.client,config,ctx.player,{
    getSettings,ledger:ctx.ledger,enabled:eligible,canRestore:ctx.check,
    autoRound:{
      id:ctx.record.id,index:d.index,fleetId:d.fleetId,
      matches:quote=>!!quote&&['worldId','playerId','day','bossId','grid','cost'].every(k=>quote[k]===d.quote[k])
        &&(d.index===0?quote.count===d.quote.count:quote.count>d.lastCount),
      prepare:allowed=>configureRound(ctx,preset,allowed,getSettings()),
      petSwap:()=>d.petSwap,
      recordAttempt(key,beforeCount){d.fight={key,beforeCount,mayBeSent:false,accepted:false};ctx.save();},
      markSending(){d.fight.mayBeSent=true;ctx.save();},
      accepted(){d.fight.accepted=true;ctx.save();},
      canceled(){if(d.fight){d.fight=null;ctx.save();}},
    },
    report(entry){why=entry.reason||entry.error||why;ctx.report({...entry,label:label+' · '+(d.index+1)+'/'+d.presets.length+' · '+preset.name});},
  });
  if(!d.fight?.accepted){
    d.abort ||= why;ctx.save();
    if(d.fight)ctx.note('pending','本场结果未明确，暂停后续挑战，保留舰队保护');
    else await restore(ctx);
  }else ctx.note('returning','第 '+(d.index+1)+' 场已派遣，等待同一舰队返航');
}

async function service(client,config,player,{ledger,getSettings,enabled,canRestore,report,recoveryOnly=false}) {
  if(!client?.connected||!ledger||!canRestore()||busy.has(client))return;
  bindWorldBossFleetLock(client,ledger);
  busy.add(client);
  try {
    let record=readWorldBossAutoBatch(ledger);
    if(!record&&!recoveryOnly) {
      recordDispatchDemand(client,'worldBoss',[]); // 连战不向其它任务索要返航或抢占。
      const settings=getSettings(), rule=worldBossFirstBattleRule(settings,time(client)), identity=role(player);
      if(!enabled()||!settings?.worldBoss?.enabled||rule.reason||!identity.worldId||!identity.playerId)return;
      if(Object.keys(ledger.keyRecords({kinds:['worldBossLineup']})).length){
        report({label,skipped:true,reason:'上次手动Boss阵容尚待恢复'});return;
      }
      const state=await readWorldBoss(client,config,player,settings,ledger);
      if(state.reason){report({label,skipped:true,reason:state.reason});return;}
      const fleet=pickWorldBossFleet(state.fleets,f=>!f.reason&&resourceFieldFleetIdle(f)&&!f.autoFight?.isOn);
      if(!fleet){report({label,skipped:true,reason:'未找到空闲返航且没有原生委任的出战舰队'});return;}
      if(!enabled()||!canRestore()||!sameRole(identity,role(player))||settings!==getSettings())return;
      const now=time(client), quote=worldBossQuote(state,player);
      if(!quote||quote.day!==day(now)||worldBossFirstBattleRule(settings,now).reason)return;
      const data={kind,role:identity,quote,fleetId:fleet.buildingId,policy:pin(settings,rule),
        index:0,presets:rule.presets.map(({id,name,formation})=>({id,name,formation})),phase:'preparing',active:true};
      // 先取得持久锁，再读、校验并保存全队快照。此处之后所有舰队写入都会检查同一把锁。
      const ticket=ledger.reserve({},{},{},{uniqueKey:worldBossAutoBatchKey,details:data});
      ledger.confirm(ticket);
      record=readWorldBossAutoBatch(ledger);
      if(record?.id!==ticket.id)throw Error('全队保护未能确认');
      running.set(client,{id:record.id,epoch:client.connectionEpoch});
    }
    if(!record)return;
    if(record.details?.kind!==kind||!sameRole(record.details.role??{},role(player))){
      report({label,skipped:true,status:'pending',reason:'批次身份无法核对，保留全队保护'});return;
    }
    const ctx=context(client,player,ledger,record,canRestore,report);
    return await ownWorldBossFleetLock(client,record.id,async()=>{
      try {await advance(ctx,config,getSettings,enabled,recoveryOnly);}
      catch(error){
        running.delete(client);
        if(!ctx.data.abort){ctx.data.abort=error.message;ctx.save();}
        ctx.note('pending',error.message);
        // 失败时不能越过在途或未知写入。没有发出派遣且已有确证时可立即回滚。
        if(!ctx.data.fight&&!ctx.data.pendingWrite&&ctx.check())try{await restore(ctx);}
        catch(rollback){ctx.note('pending',rollback.message);}
      }
    });
  }finally{busy.delete(client);}
}

export function runWorldBossAutoBatch(client,config,player,options) {
  return service(client,config,player,{...options,canRestore:options.canRestore??options.enabled});
}

export function recoverWorldBossAutoBatch(client,player,ledger,{enabled,report}) {
  return service(client,null,player,{ledger,getSettings:()=>null,enabled:()=>false,canRestore:enabled,report,recoveryOnly:true});
}

export function worldBossAutoBatchView(ledger) {
  const d=readWorldBossAutoBatch(ledger)?.details;
  return d ? {locked:true,phase:d.phase,fleetId:d.fleetId,completed:d.index,total:d.presets?.length,
    reason:d.note||d.abort||'已锁定舰队并核对全队快照'} : null;
}
