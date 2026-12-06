import { recordsInWorld, settleFleetSnapshot } from './fleet-settlement.mjs';
import { worldBossFleetLockReason } from './world-boss-fleet-lock.mjs';

const worldTaskKinds = ['chipMine','chipMineCombat','limitedBoss','limitedBossStage'];
const pirateTaskKinds = ['pirateFirst','pirateRepeat'];
const finishedPirateOutcomes = ['won','lost'];
const occupancySelection = {
 activeKinds:['resourceFieldDispatch', ...worldTaskKinds, 'worldBoss', 'radarSend'],
 pirateKinds:pirateTaskKinds, finishedOutcomes:finishedPirateOutcomes,
};

// 配置勾选只表示允许使用；实际占用依据舰队状态与持久化在途记录判断。
export function fleetRecordReason(records,buildingId,worldId,{ignoreMineReturn=false,ignoreConfirmedMining=false}={}){
 for(const [key,r]of Object.entries(recordsInWorld(records??{},worldId))){
  if (r.details?.kind === 'resourceFieldUpgrade' && r.details.phase === 'occupying' && !r.details.dispatchLedger &&
      r.details.fleetId === buildingId) return '舰队的旧占田请求尚待核对';
  if(r.expired||r.details?.buildingId!==buildingId)continue;
  if(['pirateFirst','radarSend'].includes(r.details.kind)&&r.details.active===false)continue;
  if(r.details.kind==='resourceFieldDispatch'&&r.details.active!==false)return '舰队的资源田占领尚未结束';
  if(r.details.kind==='chipMineRecall'){
   if(ignoreMineReturn)continue;
   if(r.details.active&&r.details.intent)return '硅矿舰队返航方案尚待核对';
  }
  if(!r.confirmed)return '舰队有结果待确认的任务';
  if(ignoreConfirmedMining&&['chipMine','chipMineCombat'].includes(r.details.kind))continue;
  if(worldTaskKinds.includes(r.details.kind)&&r.details.active!==false)return '舰队的世界专项任务尚未结束';
  if(r.details.kind==='worldBoss'&&r.details.active!==false)return '舰队的世界Boss挑战尚未结束';
  if(r.details.kind==='worldBossLineup')return '世界Boss出战前的阵容尚待恢复';
  if(r.details.kind==='radarSend'&&r.details.active!==false)return '舰队的联盟情报尚未结束';
  if(pirateTaskKinds.includes(r.details.kind)&&!finishedPirateOutcomes.includes(r.details.outcome))return '舰队的首杀战果尚未确认';
  if(key.startsWith('cityWar:'))return '舰队的城战任务尚未结束';
 }
 return '';
}

export function readFleetPlanRecords(ledger, worldId, buildingIds, { kinds = [], prefixes = [], names:extraNames = [], fleetOccupancy } = {}) {
 const fleetIds = [...new Set(buildingIds.filter(id => typeof id === 'string' && id))];
 if (!fleetIds.length && !prefixes.length && !kinds.length && !extraNames.length) return {};
 const names = [...extraNames], legacyPrefixes = [...prefixes];
 if (fleetIds.length) {
  const world = worldId ? String(worldId) + ':' : '';
  // 旧派遣和维修凭据可能只有键名带舰队编号。
  legacyPrefixes.push('treasure:' + world);
  if (!world) legacyPrefixes.push('cityWar:', 'treasureRepair:');
  else for (const id of fleetIds) {
   const number = /^([1-9]\d*)远征船$/.exec(id)?.[1];
   if (number) names.push('cityWar:' + world + number, 'treasureRepair:' + world + number);
  }
 }
 return ledger.keyRecords({ fleetIds, kinds, prefixes:legacyPrefixes, names, fleetOccupancy });
}

export function readFleetOccupancyRecords(ledger, worldId, buildingIds) {
 return readFleetPlanRecords(ledger, worldId, buildingIds, { fleetOccupancy:occupancySelection });
}

// 同一连接共享城战时段预留和正在启动的手动首杀；不抢占在途任务。
const dispatchStates = new WeakMap();
export const dispatchLabels={maintenance:'战后维修',cityWar:'城战接续',pirateHunt:'海盗首杀推进',worldBoss:'世界Boss首战',follow:'巨轮跟随',treasure:'巨轮普通参战',radar:'联盟情报',chipMine:'硅矿采集',resField:'资源地更新',limitedBoss:'限时入侵首领',pirateRoutine:'海盗重复挑战'};
export function reconcileBossFleets(ledger,fleets,worldId){
 if(!Array.isArray(fleets))return;
 if(!worldId){
   const worlds=new Set(Object.keys(ledger.keyRecords({prefixes:['world-boss:']})).map(k=>k.split(':')[1]));
   if(worlds.size!==1)return;
   [worldId]=worlds;
 }
 settleFleetSnapshot(ledger,{worldId,fleets,kinds:['worldBoss']});
}
export function fleetDispatchView(client,settings,ledger,fleets,worldId,records){
 if(!fleets.length)return [];
 const ledgerRecords=records??readFleetPlanRecords(ledger,worldId,fleets.map(f=>f.buildingId));
 const order=dispatchOrder(settings),time=Date.now();
 return fleets.map(f=>{
  const intents=order.filter(k=>{
   if(k==='pirateHunt')return dispatchStates.get(client)?.get(k)?.until>time&&dispatchStates.get(client).get(k).ids.includes(f.buildingId);
   if(k==='resField')return settings.loop?.world && settings.resources?.autoUpgradeFields && settings.resources.fieldUpgradeLoop!==false
    && (!settings.resources.fieldUpgradeFleetIds?.length || settings.resources.fieldUpgradeFleetIds.includes(f.buildingId));
   const p=settings[k==='follow'?'treasure':k];
   if((!p?.enabled && !(k==='cityWar' && p?.defenceEnabled))||k==='follow'&&!p.follow||k==='treasure'&&p.follow)return false;
   return p.fleetIds?.includes(f.buildingId)||k==='worldBoss'&&!p.fleetIds?.length;
  });
  const held=[...(dispatchStates.get(client)??[])].filter(([,r])=>r.until>time&&r.ids.includes(f.buildingId)).map(([k])=>dispatchLabels[k]);
  const reason=fleetRecordReason(ledgerRecords,f.buildingId,worldId)|| (f.state!==1||f.curGridIdx||f.treasureLootUid||f.chipWar?.rewardTs?'舰队已有在途或驻守任务':'')
    || dispatchReservationReason(client,settings,'overview',f.buildingId);
  return {buildingId:f.buildingId,intents:intents.map(k=>({key:k,label:dispatchLabels[k]})),reserved:held,reason,targetGrid:f.state===2?f.targetGridIdx:f.curGridIdx||null};
 });
}
export const dispatchOrder = settings => [...new Set([...(settings?.fleetDispatch?.priority ?? []),'cityWar','pirateHunt','worldBoss','follow','treasure','radar',...(settings?.limitedBoss?.enabled?['limitedBoss']:[]),...(settings?.chipMine?.enabled?['chipMine']:[]),'resField'])].filter(task=>task!=='pirateRoutine');
export function miningFleetCanYield(settings, task, fleet) {
 const order=dispatchOrder(settings), rank=order.indexOf(task), mining=order.indexOf('chipMine');
 return !!settings?.chipMine?.enabled&&settings.chipMine.recallForPriority===true&&rank>=0&&mining>rank&&
  [1,5].includes(fleet?.state)&&fleet?.curGridIdx>0&&fleet.chipWar?.rewardTs>0;
}
export function reserveDispatch(client, task, ids, until = Date.now()+60000, reasons) {
 const state=dispatchStates.get(client)??new Map();dispatchStates.set(client,state);
 state.set(task,{ids:[...ids],until,reasons});
}
const dispatchDemands = new WeakMap();
export function recordDispatchDemand(client, task, ids, until = Date.now()+60000) {
 const entries=dispatchDemands.get(client)??new Map();dispatchDemands.set(client,entries);
 if(ids.length)entries.set(task,{ids:[...ids],until,epoch:client.connectionEpoch});
 else entries.delete(task);
}
export function higherDispatchDemand(client, settings, task, id) {
 const order=dispatchOrder(settings), rank=order.indexOf(task);
 if(rank<1)return null;
 const now=Date.now();
 for(const owner of order.slice(0,rank)){
  const recorded=dispatchDemands.get(client)?.get(owner);
  const p=settings?.[owner==='follow'?'treasure':owner];
  if(owner==='cityWar'&&!p?.enabled&&!p?.defenceEnabled || owner==='pirateHunt'&&!p?.autoAdvance ||
     owner==='follow'&&!p?.follow || owner==='treasure'&&p?.follow ||
     owner==='resField'&&!settings?.resources?.autoUpgradeFields ||
     !['cityWar','pirateHunt','resField'].includes(owner)&&!p?.enabled ||
     p?.fleetIds?.length&&!p.fleetIds.includes(id))continue;
  if(recorded&&recorded.until>now&&recorded.ids.includes(id)&&recorded.epoch===client.connectionEpoch)return owner;
 }
 return null;
}
export function dispatchReservationReason(client,settings,task,id,{ignoreOwners=[]}={}) {
 const bossLock=worldBossFleetLockReason(client);
 if (bossLock) return bossLock;
 if(task==='chipMine'&&settings?.chipMine?.recallForPriority){
  const owner=higherDispatchDemand(client,settings,task,id);
  if(owner&&!ignoreOwners.includes(owner))return '舰队让位给'+dispatchLabels[owner];
 }
 const order=dispatchOrder(settings);
 for(const [owner,record] of dispatchStates.get(client)??[]) {
  if(ignoreOwners.includes(owner))continue;
  if(owner==='cityWar'&&((!settings.cityWar?.enabled&&!settings.cityWar?.defenceEnabled)||!settings.cityWar.reserveDuringWar))continue;
  if(owner==='cityWar'&&!settings.cityWar.fleetIds.includes(id))continue;
  if(owner===task || record.until<=Date.now() || !record.ids.includes(id))continue;
  if(owner==='maintenance'||owner==='cityWar' || order.indexOf(owner)<(order.includes(task)?order.indexOf(task):order.length))return record.reasons?.get(id) || '舰队预留给'+({maintenance:'战后维修',cityWar:'城战时段',pirateHunt:'正在运行的首杀',treasure:'巨轮普通参战',follow:'巨轮跟随',worldBoss:'世界Boss首战',radar:'联盟情报',chipMine:'硅矿采集',limitedBoss:'限时入侵首领',pirateRoutine:'海盗重复挑战'}[owner]);
 }
 return '';
}
