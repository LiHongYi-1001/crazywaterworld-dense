import { displayMaterial } from './config.mjs';
import { createProductionTiming } from './production-timing.mjs';
import { knownProductionTime } from './production-dispatch.mjs';
import { factoryProductionSnapshot } from './spend-evidence.mjs';
import { exactAutomationId } from './automation-policy.mjs';

const DAY_SECONDS = 86400;
const laneOf = job => Number(job.machineId.split(':').at(-1));

export function factoryDayPlan(survey, config, plan, usage = {}) {
  const start = survey.serverNow ?? survey.now, end = start + DAY_SECONDS;
  const timing = createProductionTiming({ config, ...survey.productionTiming, stock:survey.stock, serverNow:start });
  const recipes = new Map((config?.tables?.BuildingProduceCfg?.data ?? []).map(recipe => [recipe.itemId,recipe]));
  const joint = plan.jointProduction, deferred = new Set(joint?.queueDeferrals?.map(row => row.buildingId));
  const modelReady = ['optimal','best-known'].includes(joint?.status) && joint?.canShowTiming;
  const manual = new Map((usage.factoryBatches ?? []).filter(row => row.worldId === exactAutomationId(survey.player?.worldId) &&
    row.playerId === exactAutomationId(survey.player?.playerId)).map(row => [row.buildingId,row]));
  const supplies=[...manual.values()].flatMap(batch=>(batch.supplies??[]).map(row=>({...row,host:batch.buildingId})));
  const factories = survey.factories.filter(building => building.level > 0).map(building => {
    const id = building.buildingId;
    const snapshot = factoryProductionSnapshot({ building:[building] },id);
    const result = { id, name:id, rows:[], queueKnown:!!snapshot };
    if (!snapshot) return { ...result, note:'工厂队列待读取' };
    const lanes = timing.lanes(building);
    const free = Array(lanes.count).fill(start);
    const name = item => displayMaterial(config,item);
    let activeLane = 0, timingMissing = false;
    for (const [position,job] of snapshot.queue.entries()) {
      if (job.finishTime > 0) {
        const lane = Math.min(activeLane++,free.length-1);
        free[lane] = Math.max(start,job.finishTime);
        result.rows.push({ id:job.productId,name:name(job.productId),count:1,status:'running',lane,
          from:start,to:job.finishTime,gameIndex:job.idx });
        continue;
      }
      const duration = timing.factory(recipes.get(job.productId),{building});
      const lane = free.reduce((earliest,time,index) => time < free[earliest] ? index : earliest,0);
      const rank = lane > 0 && lanes.expiresAt != null && free[lane] + (duration?.seconds || 0) > lanes.expiresAt ? 0 : lane;
      const known = !timingMissing && knownProductionTime(duration);
      const from = known ? free[rank] : null, to = known ? from + duration.seconds : null;
      if (known) free[rank] = to;
      else timingMissing = true;
      if (from == null || from < end) result.rows.push({ id:job.productId,name:name(job.productId),count:1,status:'queued',
        lane:rank,from,to,estimated:true,gameIndex:job.idx,
        canInsert:position > 0 && survey.factoryDeferralSupported && snapshot.queue.slice(position).every(row => !row.finishTime) &&
          !(building.factory.autoProductId && (survey.autoProduceForever || survey.autoProduceEndTime > start)) });
    }
    const batch = manual.get(id);
    const pendingChange = deferred.has(id) || !!batch;
    for (const job of joint?.timeline ?? []) {
      if (!job.machineId.startsWith(id + ':') || job.start >= DAY_SECONDS || pendingChange) continue;
      const verifiedTime = !timingMissing && joint.canShowTiming;
      result.rows.push({ id:job.itemId,name:name(job.itemId),count:job.quantity,status:job.kind === 'restock' ? 'restock' : 'planned',
        lane:laneOf(job),from:verifiedTime ? start+job.start : null,to:verifiedTime ? start+job.end : null,estimated:true });
    }
    if (batch) result.note = '手动待排 ' + displayMaterial(config,batch.productId) + ' ×' + batch.remaining +
      (batch.restore ? ' · 待补回原队列 ' + batch.restore + ' 件' : '') + (batch.note ? ' · ' + batch.note : '');
    else if (timingMissing) result.note = '已排任务的耗时待核对';
    else if (pendingChange) result.note = '本轮有待确认的队列调整，先展示游戏队列';
    else if (!modelReady) result.note = joint?.unavailable || '当前快照的未来排产时刻待核对';
    if (modelReady && !timingMissing && !pendingChange) {
      for (const [lane, at] of free.entries()) {
        const limit = lane > 0 && lanes.expiresAt != null ? Math.min(end,lanes.expiresAt) : end;
        let time = at;
        const later = result.rows.filter(row => row.estimated && row.status !== 'queued' && row.lane === lane)
          .sort((a,b) => a.from-b.from);
        for (const job of later) {
          if (time < Math.min(job.from,limit)) result.rows.push({ status:'idle',lane,from:time,to:Math.min(job.from,limit),estimated:true });
          time = Math.max(time,job.to);
        }
        if (time < limit) result.rows.push({ status:'idle',lane,from:time,to:limit,estimated:true });
      }
    }
    result.rows.sort((a,b) => (a.from ?? Infinity)-(b.from ?? Infinity) || a.lane-b.lane);
    result.hasBatch = !!batch;
    if(batch?.remaining>0)result.rows.push({id:batch.productId,name:name(batch.productId),count:batch.remaining,status:'pending',lane:0,from:null,to:null});
    for(const job of supplies.filter(row=>row.location===id))result.rows.push({...job,name:name(job.id)+' · 补 '+job.host,status:'pending',lane:0,from:null,to:null});
    return result;
  });
  const farmRows=supplies.filter(row=>row.crop).map(row=>({...row,name:displayMaterial(config,row.id)+' · 补 '+row.host,status:'pending',lane:0,from:null,to:null}));
  if(farmRows.length)factories.push({id:'农田',name:'农田',rows:farmRows,queueKnown:false});
  return { start, end, factories };
}
