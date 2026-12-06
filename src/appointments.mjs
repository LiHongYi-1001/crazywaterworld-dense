import { normalizeAppointmentPriorities } from './appointment-priorities.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { createHash } from 'node:crypto';
import { conclusivelyUnsent,sceneVerification } from './scene-verification.mjs';
import { readRoundSnapshot } from './automation-round-snapshots.mjs';

// Match AppointUtil.appointGroup: keep positions together by effect, move
// the player's pinned groups first, then order other groups by unlock level.
function orderedPositions(config, priorities, selected) {
  const rows = config?.tables?.AppointPosCfg?.data;
  if (!rows?.length) throw new Error('缺少 AppointPosCfg，无法读取职位');
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.effectId)) groups.set(row.effectId, []);
    groups.get(row.effectId).push(row);
  }
  const remaining = [...groups.values()].sort((a, b) => a[0].playerLevel - b[0].playerLevel);
  const pinned = [];
  if(selected) {
    const effects=normalizeAppointmentPriorities(selected);
    return [...effects.flatMap(effect=>groups.get(effect)??[]),...remaining.filter(group=>!effects.includes(group[0].effectId)).flat()];
  }
  for (let i = 0; i < priorities.length; i += 3) {
    const index = remaining.findIndex(group => group[0].posId === priorities[i]);
    if (index !== -1) pinned.push(...remaining.splice(index, 1));
  }
  return [...pinned, ...remaining].flat();
}

function snapshot(info) {
  if(!Array.isArray(info?.heroes)||!Array.isArray(info.priorPosIds??[]))throw Error('委任状态未完整返回');
  const heroes=info.heroes.map(row=>({heroId:row.heroId,posId:row.posId})).sort((a,b)=>a.posId-b.posId);
  if(heroes.some(row=>typeof row.heroId!=='string'||!row.heroId||!Number.isSafeInteger(row.posId)||row.posId<1)
    ||new Set(heroes.map(row=>row.posId)).size!==heroes.length||new Set(heroes.map(row=>row.heroId)).size!==heroes.length
    ||info.priorPosIds?.some(id=>!Number.isSafeInteger(id)||id<1)||new Set(info.priorPosIds??[]).size!==(info.priorPosIds??[]).length)throw Error('委任英雄归属不完整');
  return {priorPosIds:[...(info.priorPosIds??[])],heroes};
}

export async function settleManualAppointment(client,before) {
  const journal = sceneVerification(client,'manualAppointment','positions','手动');
  const saved = journal?.pending()[0];
  if (!saved) return false;
  if (!saved.sentEvidence?.expected || JSON.stringify(snapshot(before)) !== JSON.stringify(saved.sentEvidence.expected))
    throw Error('上次一键委任结果待确认，未重复提交');
  await journal.transition(saved,'confirmed',{source:'委任职位回读'});
  return true;
}

export async function appointments(client, config, playerLevel, { assign = false, priorities, enabled = () => true, onAssigned } = {}) {
  if (!Number.isInteger(playerLevel) || playerLevel < 1) throw new Error('缺少角色等级，无法核对开放职位');
  const read = () => client.request('AppointInfoRequest', {}, 'AppointInfoResponse');
  const before = await read();
  const positions = orderedPositions(config, before.priorPosIds ?? [], priorities);
  const open = positions.filter(row => row.playerLevel <= playerLevel);
  let after = before;
  if (assign && open.length && (onAssigned || !await settleManualAppointment(client,before))) {
    // The client's one-click button sends every group in priority order.
    // The server handles eligibility and chooses the heroes.
    if(!enabled())throw Object.assign(Error('委任设置或账号状态已变化'),{notSent:true});
    const request = 'AutoAppointRequest', posId = positions.map(row=>row.posId);
    const journal = onAssigned ? null : sceneVerification(client,'manualAppointment','positions','手动');
    const ticket = await journal?.prepare({request,label:'一键委任',target:open.length+' 个职位',posId});
    try {
      const reply=await client.request(request,{posId},'AppointInfoResponse',15000,{beforeSend:enabled});
      const expected=snapshot(reply);
      await onAssigned?.(expected);
      await journal?.transition(ticket,'sent',{source:'委任回执',expected});
      after = await read();
      if(JSON.stringify(snapshot(after))!==JSON.stringify(expected))throw Error('自动委任回读结果待确认');
      await journal?.transition(ticket,'confirmed',{source:'委任职位回读'});
    } catch(error) {
      await journal?.transition(ticket,conclusivelyUnsent(error,request)?(error.notSent?'canceled':'rejected'):'unknown',
        {source:'一键委任请求核对'});
      throw error;
    }
  }
  const heroAt = (info) => new Map((info.heroes ?? []).map(hero => [hero.posId, hero.heroId]));
  const previous = heroAt(before);
  const current = heroAt(after);
  const slots = open.map(row => ({ id: row.posId, effect: row.effectId, hero: current.get(row.posId) ?? null }));
  const changed = slots.filter(slot => (previous.get(slot.id) ?? null) !== slot.hero).length;
  return { slots, changed, occupied: slots.filter(slot => slot.hero).length };
}

export async function serviceAppointments(client,config,{player,getSettings,ledger,enabled,report}) {
  const settings=getSettings(), pref=settings?.appointments;
  if(!pref?.enabled||!ledger||!enabled())return;
  const world=exactAutomationId(player?.worldId), actor=exactAutomationId(player?.playerId);
  if(!world||!actor)return;
  const activityScope='appoint:'+world+':'+actor;
  const controlled=()=>Object.values(ledger.keyRecords({kinds:['appointJournal'],details:{scope:activityScope}})).some(row=>row.details?.scope===activityScope&&row.details.kind==='appointJournal'
    &&!['restored','released'].includes(row.details.phase));
  const wait=reason=>report({label:'常驻英雄委任',skipped:true,reason});
  if(controlled())return wait('活动委任正在接管、恢复或等待核对');
  const current=()=>enabled()&&client.connected&&getSettings()===settings&&getSettings().appointments.enabled
    &&world===exactAutomationId(player.worldId)&&actor===exactAutomationId(player.playerId)&&!controlled();
  const key='standing-appoint:'+world+':'+actor;
  const before=snapshot(await client.request('AppointInfoRequest',{},'AppointInfoResponse'));
  try { if (await settleManualAppointment(client,before)) return wait('已核对上次一键委任'); }
  catch (error) { return wait(error.message); }
  let prior=ledger.keyRecord(key);
  if(prior&&!prior.confirmed){
    if(prior.details?.expected&&JSON.stringify(before)===JSON.stringify(prior.details.expected))ledger.resolveKey(key,true);
    else return wait('前次常驻委任结果待确认');
    prior=ledger.keyRecord(key);
  }
  const all=await readRoundSnapshot(client,'AllHeroRequest');
  if(!Array.isArray(all?.heroes))return wait('英雄状态未完整同步');
  const signature=createHash('sha256').update(JSON.stringify([pref.priorities,player.level,
    all.heroes.map(hero=>[hero.heroId,hero.level,hero.star,hero.skillLevels,hero.skillUpgrades,hero.exclusive]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))])).digest('hex');
  if(prior?.confirmed&&prior.details.signature===signature&&JSON.stringify(before)===JSON.stringify(prior.details.expected))return wait('当前委任已按保存的优先级分配');
  if(!current())return;
  if(prior?.confirmed)ledger.releaseCompletedKey(key);
  const ticket=ledger.reserve({},{},{},{uniqueKey:key,details:{kind:'standingAppointment',signature,expected:null}});
  try {
    const result=await appointments(client,config,player.level,{assign:true,priorities:pref.priorities,enabled:current,
      onAssigned:expected=>ledger.updateKeyDetails(key,{kind:'standingAppointment',signature,expected})});
    if(!result.slots.length){ledger.cancel(ticket);return wait('当前等级尚未开放委任职位');}
    ledger.confirm(ticket);
    report({label:'常驻英雄委任',ok:true,reason:'已任命 '+result.occupied+'/'+result.slots.length+' 个职位，变化 '+result.changed+' 个'});
  }catch(error){
    const rejected=error.prompt&&error.request==='AutoAppointRequest';
    if(error.notSent||rejected)ledger.cancel(ticket);
    report({label:'常驻英雄委任',ok:false,status:error.notSent?'not-sent':rejected?'rejected':'pending',error:error.message});
  }
}
