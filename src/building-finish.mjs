import { exactAutomationId, worldActionAllowed } from './automation-policy.mjs';
import { conclusivelyUnsent, sceneVerification } from './scene-verification.mjs';
import { normalize } from './worlds.mjs';

const request = 'FinishUpgradeBuildingRequest';
const kind = 'buildingFinish';
const fallback = new WeakMap();
const natural = value => Number.isSafeInteger(value) && value >= 0;
const validTarget = target => natural(target?.level) && target.level > 0 &&
  natural(target.startAt) && natural(target.finishAt) && target.finishAt > 0 && target.finishAt >= target.startAt;
const period = ({buildingId, construction}) => [buildingId,construction.startAt,construction.finishAt,construction.level].join(':');

function finishStore(client, player, create = false, origin = '挂机') {
  const journal = sceneVerification(client,kind,undefined,origin,{readOnly:true}) ??
    (create ? sceneVerification(client,kind,undefined,origin) : null);
  if (journal) {
    const writers = new Map();
    const writer = id => {
      if (writers.has(id)) return writers.get(id);
      const opened = sceneVerification(client,kind,id,origin);
      if (!opened || opened.world !== journal.world || opened.player !== journal.player)
        throw Object.assign(Error('核验角色已变化'),{notSent:true});
      writers.set(id,opened);
      return opened;
    };
    return {
      pending:()=>journal.pending(),
      handled:key=>journal.handled(key),
      prepare:(row,guardKey)=>writer(row.buildingId).prepare(row,{
        guardKey,guardUntil:Date.now()+48*3600_000,
      }),
      transition:(row,status,evidence)=>writer(row.buildingId).transition(row,status,evidence),
    };
  }
  const actor = exactAutomationId(player?.worldId) + ':' + exactAutomationId(player?.playerId);
  let state = fallback.get(client);
  if (state?.actor !== actor) {
    state = {actor, pending:new Map(), completed:new Map()};
    fallback.set(client,state);
  }
  return {
    pending:()=>[...state.pending.values()],
    handled:key=>[...state.completed.values()].includes(key),
    prepare(row,guardKey) {
      if (state.pending.has(row.buildingId)) throw Object.assign(Error('前次结果待确认，未重复发送'),{notSent:true});
      state.pending.set(row.buildingId,row);
      return {guardKey};
    },
    transition(row,status) {
      if (status === 'sent' || status === 'unknown') return;
      state.pending.delete(row.buildingId);
      if (status === 'confirmed') state.completed.set(row.buildingId,period(row));
    },
  };
}

function inspectFinish(buildings, {buildingId,construction}) {
  if (!Array.isArray(buildings)) return {reason:'建筑清单未同步'};
  const matches = buildings.filter(row=>row?.buildingId===buildingId);
  const building = matches.length === 1 ? matches[0] : null;
  if (!building || !natural(building.level)) return {reason:'目标建筑等级未同步'};
  if (building.level < construction.level) return {reason:'当前 '+building.level+' 级，尚未达到 '+construction.level+' 级'};
  const startAt = building.buildStartTime ?? 0, finishAt = building.buildFinishTime ?? 0;
  const cleared = startAt === 0 && finishAt === 0;
  const laterWork = natural(startAt) && natural(finishAt) && startAt > construction.finishAt && finishAt >= startAt;
  return cleared || laterWork ? {level:building.level} : {reason:'目标建筑原施工计时尚未清除'};
}

function outcome(step, result) {
  return result.level === undefined
    ? {step,ok:false,status:'unknown',reason:result.reason}
    : {step,ok:true,status:'confirmed',reason:'已回读确认竣工，当前 '+result.level+' 级'};
}

export async function reconcileBuildingFinishes(client, player, buildings, current) {
  const store = finishStore(client,player), results = [];
  for (const row of store.pending()) {
    if (!current()) break;
    if (!validTarget(row.construction)) continue;
    const proof = inspectFinish(buildings,row);
    if (proof.level === undefined) continue;
    await store.transition(row,'confirmed',{source:'建筑等级与施工状态回读',result:'当前 '+proof.level+' 级'});
    results.push(outcome({kind:'finishUpgrade',request,label:row.label,body:{buildingId:row.buildingId}},proof));
  }
  return results;
}

// 每组竣工共用一次海面回读。写请求保持原顺序，未决凭据按建筑单独防重。
export async function runBuildingFinishes(client, protocol, steps, {
  player, enabled, getSettings, config, materialEnabled, window, timeout, rejected, manual = false,
}) {
  const store = finishStore(client,player,true,manual ? '手动' : '挂机');
  const epoch = client.connectionEpoch, world = exactAutomationId(player?.worldId), actor = exactAutomationId(player?.playerId);
  const same = () => client.connected !== false && client.connectionEpoch === epoch &&
    world === exactAutomationId(player?.worldId) && actor === exactAutomationId(player?.playerId) && (materialEnabled?.() ?? true);
  const current = step => same() && enabled(step.kind) && (manual || worldActionAllowed(getSettings(),step,config));
  const results = [], checking = [], pending = new Map(store.pending().map(row=>[row.buildingId,row]));
  const processed = new Set();
  for (const step of steps) {
    const buildingId = step.body?.buildingId;
    const row = {request,buildingId,label:step.label,target:buildingId,construction:step.verify};
    if (!current(step)) { results.push({step,ok:false,skipped:true,error:'账号或竣工开关已变化'}); continue; }
    if (!row.buildingId || !validTarget(row.construction) ||
        !['FinishUpgradeBuildingRequest','OnWaterRequest','OnWaterResponse'].every(name=>protocol[name])) {
      results.push({step,ok:false,skipped:true,error:'竣工目标或回读协议未确认'}); continue;
    }
    if (processed.has(row.buildingId)) continue;
    processed.add(row.buildingId);
    const guardKey = period(row);
    if (rejected.has('finishUpgrade:'+guardKey)) {
      results.push({step,ok:false,skipped:true,error:'当前施工的竣工请求已被拒绝'}); continue;
    }
    if (pending.has(row.buildingId)) {
      const previous = pending.get(row.buildingId);
      const entry = outcome(step,{reason:'前次竣工待确认，未重复发送'});
      results.push(entry);
      if (validTarget(previous.construction)) checking.push({entry,row:previous});
      continue;
    }
    if (store.handled(guardKey)) {
      results.push({step,ok:false,skipped:true,reason:'同一次施工的结果已确认'}); continue;
    }
    let record;
    try {
      const ticket = await store.prepare(row,guardKey);
      record = {...row,...ticket};
      await client.sendWatch(request,step.body,{window,beforeSend:()=>current(step) &&
        row.construction.finishAt <= Math.floor((Date.now()+(client.serverClockOffsetMs || 0))/1000)});
      await store.transition(record,'sent',{source:'已发送竣工请求'});
    } catch (error) {
      if (!record || conclusivelyUnsent(error,request)) {
        const refused = error.prompt && error.request === request;
        if (record) await store.transition(record,refused?'rejected':'canceled',{source:error.message});
        if (refused) rejected.add('finishUpgrade:'+guardKey);
        const pendingWrite = error.code === 'VERIFICATION_PENDING';
        results.push(pendingWrite ? outcome(step,{reason:'前次竣工待确认，未重复发送'})
          : {step,ok:false,skipped:!!error.notSent,status:refused?'rejected':undefined,error:error.message});
        continue;
      }
      await store.transition(record,'unknown',{source:error.message});
    }
    pending.set(row.buildingId,record);
    const entry = outcome(step,{reason:'竣工结果待核对'});
    results.push(entry);
    checking.push({entry,row:record});
  }
  if (!checking.length) return results;
  let buildings, readError;
  if (checking.some(({entry})=>current(entry.step))) {
    try { buildings = normalize(await client.request('OnWaterRequest',{},'OnWaterResponse',timeout))?.building; }
    catch (error) { readError = '回读竣工失败：'+error.message; }
  }
  for (const {entry,row} of checking) {
    const proof = current(entry.step) ? readError ? {reason:readError} : inspectFinish(buildings,row)
      : {reason:'账号、连接或开关已变化，等待后续核对'};
    const checkedStep = {...entry.step,label:row.label};
    if (same())
      await store.transition(row,proof.level===undefined?'unknown':'confirmed',{
        source:proof.reason ?? '建筑等级与施工状态回读',result:proof.level===undefined ? null : '当前 '+proof.level+' 级',
      });
    Object.assign(entry,outcome(checkedStep,proof));
  }
  return results;
}
