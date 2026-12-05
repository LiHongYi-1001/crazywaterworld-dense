import {createHash} from 'node:crypto';
import {exactAutomationId} from './automation-policy.mjs';
import {DEFAULT_SETTINGS} from './automation-settings.mjs';
import {sceneVerification} from './scene-verification.mjs';
import {dispatchReservationReason,fleetRecordReason,readFleetOccupancyRecords,miningFleetCanYield,recordDispatchDemand} from './fleet-availability.mjs';
import {fleetAtHome,resourceFieldFleetActive,settleFleetSnapshot} from './fleet-settlement.mjs';
import {pendingPetrol} from './dispatch-preview.mjs';
import {loadMapAsset,planFieldGiveUp,planFieldOccupy} from './world.mjs';
import {worldTimeWindow,mergeDispatchReason,readMergeDispatchPlan} from './world-strategy.mjs';
import {normalize} from './worlds.mjs';
import {matchResourceFieldSlots} from './resource-field-matching.mjs';
const rows=(c,n)=>c?.tables?.[n]?.data??[];
const fieldTypes = [
 { type:1, name:'工厂', resourceId:'公会科技点' },
 { type:2, name:'绿洲', resourceId:'种子' },
 { type:3, name:'油罐', resourceId:'汽油' },
];
const validGrid = value => Number.isSafeInteger(value) && value >= 0;
const fieldClock = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
const fieldDay = seconds => Math.floor((seconds + 28800) / 86400);
const guildIndex = player => {
 const id=exactAutomationId(player?.guildId);
 return id ? Number(BigInt(id)%1000n) || null : null;
};

export function resourceFieldRows(config,player,info,guilds,cities){
 const world=exactAutomationId(player?.worldId),season=world?Number(BigInt(world)/1000000n%1000n):null,scenario=player?.scenarioId||1;
 const ownGuild=guildIndex(player),cityOwners=new Map();
 for(const city of cities??[]){
  if(!validGrid(city?.id))continue;
  const owner=validGrid(city.guildIdx)&&!cityOwners.has(city.id)?city.guildIdx:null;
  cityOwners.set(city.id,owner);
 }
 return(info?.fields??[]).map(field=>{
  const city=rows(config,scenario+'_CityCfg').find(r=>r.id===field.cityId);
  const guild=city?.guildIndex>0?guilds?.find(g=>{const id=exactAutomationId(g.id);return id&&Number(BigInt(id)%1000n)===city.guildIndex;}):null;
  const level=city?.guildIndex>0?guild?.level??null:city?.level??null;
  const cfg=rows(config,scenario+'_ResFieldTypeCfg').find(r=>r.season===season&&r.type===field.type&&r.level===level);
  const base=rows(config,'ResFiledBaseCfg').find(r=>r.id===cfg?.resId);
  const product=cfg?.product,item=product?.[0]==='公会科技点'?'科技点':product?.[0];
  const resourceId=product?.[0]??rows(config,scenario+'_ResFieldTypeCfg').find(r=>r.season===season&&r.type===field.type)?.product?.[0]??null;
  const owner=cityOwners.get(field.cityId),active=cities===undefined?undefined:ownGuild!==null&&Number.isSafeInteger(owner)?ownGuild===owner:null;
  return{resourceId,perHour:Number.isFinite(product?.[1])?product[1]:null,grid:field.gridIdx,cityId:field.cityId,type:field.type,active,cityName:city?.name||'城市未同步',name:base?.name||fieldTypes.find(row=>row.type===field.type)?.name||'资源田',level,
   product:item&&Number.isFinite(product[1])?item+' '+product[1].toLocaleString('zh-CN')+'/小时':'产出未同步'};
 });
}

export function resourceFieldTotals(info,fields){
 const producing=fields.filter(field=>field.active!==false);
 return ['汽油','种子','公会科技点'].map(id=>{const relevant=producing.filter(f=>f.resourceId===id),unknown=!Array.isArray(info?.fields)||producing.some(f=>!f.resourceId)||relevant.some(f=>f.active===null||f.perHour===null);
  return{id,name:id==='公会科技点'?'科技点':id,perHour:unknown?null:relevant.reduce((n,f)=>n+f.perHour,0)};
 });
}

function alliedCityProduction(config, player, cities) {
 const guildId = player?.guildId;
 const production = new Map(fieldTypes.map(({resourceId}) => [resourceId, 0]));
 if (guildId === 0 || guildId === '0' || (guildId?.low === 0 && guildId.high === 0)) return production;
 const ownGuild = guildIndex(player);
 if (!ownGuild || !Array.isArray(cities)) return null;
 const definitions = new Map(rows(config, (player.scenarioId || 1) + '_CityCfg').map(city => [city.id, city]));
 const owners = new Map(cities.map(city => [city.id, city.guildIdx]));
 if (!definitions.size || owners.size !== cities.length || [...definitions.keys()].some(id => !Number.isSafeInteger(owners.get(id)))) return null;

 for (const [id, owner] of owners) {
  if (owner !== ownGuild) continue;
  const output = definitions.get(id)?.output;
  if (!Array.isArray(output)) return null;
  for (const [resourceId, amount] of output) {
   if (!production.has(resourceId)) continue;
   if (!Number.isSafeInteger(amount) || amount < 0) return null;
   production.set(resourceId, production.get(resourceId) + amount);
  }
 }
 return production;
}

export function resourceFieldGroups(info, fields, outputs, { config, player, cities, tech } = {}) {
 const totals = resourceFieldTotals(info, fields);
 const actual = Array.isArray(outputs) ? outputs : [];
 const cityProduction = alliedCityProduction(config, player, cities);
 const world = exactAutomationId(player?.worldId);
 const season = world ? Number(BigInt(world) / 1000000n % 1000n) : null;
 const definitions = rows(config, 'GuildTechCfg').filter(row => row.season === season);
 const validTech = Array.isArray(tech) && tech.every(row => Number.isSafeInteger(row?.techId) && row.techId > 0 && Number.isSafeInteger(row.level) && row.level >= 0);
 const levels = validTech ? new Map(tech.map(row => [row.techId, row.level])) : null;
 const techBonus = (type, effectId) => {
  if (!levels || levels.size !== tech.length) return null;
  const definition = definitions.find(row => row.type === type && row.effectId === effectId);
  if (!definition) return null;
  const level = levels.get(definition.techId) ?? 0;
  const amount = level > 0 ? definition.effectInit + definition.effectGrowth * (level - 1) : 0;
  return Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
 };
 return fieldTypes.map(group => {
  const members=fields.filter(field=>field.type===group.type);
  const total=totals.find(row=>row.id===group.resourceId);
  const speed=actual.find(output=>output?.itemId===group.resourceId)?.speed;
  const effectId = '提高' + total.name + '产量';
  return { ...group, productName:total.name, perHour:total.perHour,
   actualPerHour:Number.isFinite(speed)&&speed>=0?speed:null,
   cityPerHour:cityProduction?.get(group.resourceId) ?? null,
   worldTechPerHour:techBonus('世界', effectId), rankTechPerHour:techBonus('职级世界', effectId),
   rows:members,
   owned:Array.isArray(info?.fields)?members.length:null };
 });
}

export async function readResourceFieldCities(client) {
 const reply=await client.request('WorldInfoRequest',{screenCenter:{x:0,y:0}},'WorldInfoResponse',8000);
 if(!Array.isArray(reply?.cities)) throw Error('未取得城池归属');
 return reply.cities;
}

async function ownedFields(client) {
 const {info}=await client.request('MyResFieldsRequest',{},'MyResFieldsResponse',8000);
 if(!Array.isArray(info?.fields)||info.fields.some(f=>!validGrid(f.gridIdx))||new Set(info.fields.map(f=>f.gridIdx)).size!==info.fields.length) {
  throw Error('未取得完整的本人资源田列表');
 }
 return info;
}

const fieldDispatchPrefix = player => 'resource-field-send:' + [exactAutomationId(player.worldId),
 exactAutomationId(player.playerId), player.scenarioId || 1].join(':') + ':';
const fieldDispatchKey = (player, grid) => fieldDispatchPrefix(player) + grid;

function readFieldReturnRecords(ledger, player, now, names = []) {
 const start = fieldDay(now) * 86400 - 28800;
 return ledger.keyRecords({ prefixes:[fieldDispatchPrefix(player)], names, fieldReturnWindow:[start,start + 86400] });
}

function readFieldRecords(ledger, player, now) {
 if (!ledger) return {};
 const read = view => {
  const key = upgradeKey(player);
  const names = key ? [key, fieldHoldingsKey(player)] : [];
  const exact = names.length ? view.keyRecords({ names }) : {};
  const inFlight = exact[key]?.details?.inFlight ?? [];
  const targets = inFlight.map(pair => fieldDispatchKey(player,pair.to.grid));
  return { ...exact, ...readFieldReturnRecords(view, player, now, targets) };
 };
 return ledger.withReadView ? ledger.withReadView(read) : read(ledger);
}

function fieldReservations(records, player, info) {
 const prefix = fieldDispatchPrefix(player), held = new Set(info.fields.map(row => row.gridIdx));
  const guild = exactAutomationId(player.guildId);
  const reserved = Object.entries(records).filter(([key, { details }]) => key.startsWith(prefix) && details
   && (!details.guildId || details.guildId === guild) && (details.active === true || details.outcome === 'returnChecking') && !held.has(details.grid));
 const legacy = records[upgradeKey(player)]?.details, oldTarget = legacy?.queue?.[0]?.to?.grid;
 if (legacy?.phase === 'occupying' && !legacy.dispatchLedger && validGrid(oldTarget) && !held.has(oldTarget)) {
  reserved.push([upgradeKey(player), { details:{ grid:oldTarget } }]);
 }
 return reserved;
}

export function fieldReturnReview(records, player, info, now) {
  const prefix = fieldDispatchPrefix(player), guild = exactAutomationId(player.guildId);
  const held = new Set(info.fields.map(row => row.gridIdx)), skippedGrids = new Set();
  const pending = [], misses = new Map();
  for (const [key, { details: d }] of Object.entries(records)) {
    if (!key.startsWith(prefix) || d?.guildId !== guild || !validGrid(d.returnedAt) || held.has(d.grid)) continue;
    if (d.outcome === 'returnChecking') pending.push({ buildingId: d.buildingId, grid: d.grid, checkAt: d.returnCheckAt });
    if (d.outcome === 'returned' && fieldDay(d.returnedAt) === fieldDay(now)) {
      skippedGrids.add(d.grid);
      misses.set(d.buildingId, (misses.get(d.buildingId) ?? 0) + 1);
    }
  }
  return { pending, skippedGrids, paused: [...misses].filter(([, n]) => n >= 2).map(([id]) => id) };
}

function availableSlots(info, reserved = 0) {
 if(!Number.isSafeInteger(info.maxNum)||info.maxNum<0)throw Error('无法确认占领上限');
 return Math.max(0,info.maxNum-info.fields.length-reserved);
}

export async function readFieldFuelQuote(client, config, ledger) {
 const cost = rows(config, 'WorldParamCfg').find(row => row.paramName === '资源地消耗汽油')?.paramValue;
 const reply = await client.request('AllItemRequest', {}, 'AllItemResponse', 8000).catch(() => null);
 const items = Array.isArray(reply?.items) ? reply.items.filter(item => item.itemId === '汽油') : null;
 const fuel = items?.length === 0 ? 0 : items?.length === 1 ? normalize(items[0].num) : null;
 const pending = pendingPetrol(ledger);
 return { perFleet: validGrid(cost) ? cost : null, available: validGrid(fuel) && validGrid(pending) ? Math.max(0, fuel - pending) : null };
}

function fieldFuelIssue(quote, count) {
 if (!count) return '';
 if (quote.perFleet === null || quote.available === null) return '占田费用或汽油库存待同步';
 return quote.available < count * quote.perFleet ? '扣除待确认用量后，汽油不足' : '';
}

async function readAvailableFields(client, config, player, type, ledger) {
 if(type!==undefined&&!fieldTypes.some(row=>row.type===type))throw Error('资源田类型无效');
 const ownGuild=guildIndex(player);
 if(!ownGuild)throw Error('请先加入联盟');
 const [info,cities,map,guilds]=await Promise.all([
  ownedFields(client), readResourceFieldCities(client), loadMapAsset(player?.scenarioId,config?.resources),
  client.request('AllGuildAbstractionRequest',{},'AllGuildAbstractionResponse',8000).then(r=>r.guilds).catch(()=>null),
 ]);
 const records = readFieldRecords(ledger, player, fieldClock(client));
 const reservations = fieldReservations(records, player, info);
 const remaining=availableSlots(info, reservations.length), held=new Set(info.fields.map(f=>f.gridIdx));
 for (const [, record] of reservations) held.add(record.details.grid);
 const allied=new Set(cities.filter(city=>city.guildIdx===ownGuild).map(city=>city.id));
 const candidates=[];
 for(let grid=0;grid<map.width*map.height;grid++){
  const point=map.fieldAt(grid);
  if(point&&allied.has(point.cityId)&&!held.has(grid)
    &&(type===undefined?fieldTypes.some(row=>row.type===point.resType):point.resType===type))
   candidates.push({gridIdx:grid,cityId:point.cityId,type:point.resType});
 }
 const fields=resourceFieldRows(config,player,{fields:candidates},guilds,cities)
  .sort((a,b)=>(b.level??-1)-(a.level??-1)||a.cityId-b.cityId||a.grid-b.grid);
 return { records, view:{remaining,owned:info.fields.length,maxNum:info.maxNum,reserved:reservations.length,fields,
   ...(type===undefined?{info,ownedRows:resourceFieldRows(config,player,info,guilds,cities)}:{})} };
}

export async function availableResourceFields(client, config, player, type, ledger) {
 const [{view}, merge] = await Promise.all([readAvailableFields(client, config, player, type, ledger), readMergeDispatchPlan(client)]);
 return { ...view, dispatchReason:mergeDispatchReason(merge, fieldClock(client)) };
}

async function readUpgradeFields(client, config, player, ledger) {
  const { view, records } = await readAvailableFields(client, config, player, undefined, ledger);
  const review = fieldReturnReview(records, player, view.info, fieldClock(client));
  return { records, view:{ ...view, fields:view.fields.filter(row => !review.skippedGrids.has(row.grid)), review } };
}

const fieldBattleWaiting = '舰队正在前往或作战，等待占领结果';
const fieldAwaiting = '服务器尚未确认占领请求，已保留汽油、名额和舰队占用';

function settleFieldDispatches(ledger, player, info, fleets, client) {
 return settleFleetSnapshot(ledger, { worldId:exactAutomationId(player.worldId), playerId:exactAutomationId(player.playerId),
   guildId:exactAutomationId(player.guildId), scenarioId:player.scenarioId || 1, now:fieldClock(client),
   fleets, resourceFields:info.fields, kinds:['resourceFieldDispatch'] });
}

async function confirmFieldChange(client, action, grid, giveUp, enabled, beforeSend = enabled) {
 let notify, lost=false, began=false, timer;
 const changed=new Promise(resolve=>{notify=resolve;});
 const matches=fields=>Array.isArray(fields)&&fields.some(f=>f.gridIdx===grid)!==giveUp;
 const onMessage=({name,body})=>{
  if(name==='SCResFieldCampaignEnd'&&body.resFieldGridIdx===grid){lost=body.isWin===false;notify();}
  if(name==='SCResFieldCampaignBegin'&&body.resFieldGridIdx===grid){began=true;notify();}
  if(name==='SCResFieldInfo'&&matches(body.info?.fields))notify();
 };
 client.on('message',onMessage);
 try {
  await client.sendWatch(action.request,action.body,{beforeSend});
  if(enabled()&&matches((await ownedFields(client)).fields))return {grid,status:'confirmed'};
  if(!lost&&enabled())await Promise.race([changed,new Promise(resolve=>{timer=setTimeout(resolve,6000);})]);
  if(enabled()&&matches((await ownedFields(client)).fields))return {grid,status:'confirmed'};
  if(!giveUp&&!lost&&enabled()){
   const id=action.body.fleetBuildingIds[0];
   const fleets=began?null:await client.request('MyFleetsRequest',{},'MyFleetsResponse',8000).then(reply=>reply.fleets).catch(()=>null);
   if(!lost&&enabled()&&(began||fleets?.some(fleet=>fleet.buildingId===id&&resourceFieldFleetActive(fleet,grid))))
    return {grid,status:'pending',inProgress:true,reason:fieldBattleWaiting};
  }
  return lost?{grid,status:'failed',battleFailed:true,reason:'服务器返回占领失败'}:{grid,status:'pending',reason:'结果待确认，请刷新资源田核对'};
 } catch (error) {
  if(error.notSent||(error.prompt&&error.request===action.request))return {grid,status:'failed',reason:error.message};
  return {grid,status:'pending',reason:'结果待确认，请刷新资源田核对'};
 } finally {
  clearTimeout(timer);
  client.off('message',onMessage);
 }
}

async function occupyField(client, player, grid, action, quote, ledger, current, beforeSend = current, returnCheckSeconds = 0) {
 const key = fieldDispatchKey(player, grid), prior = ledger.keyRecord(key);
  if (prior?.details?.outcome === 'returnChecking') return { grid, status:'pending', reason:'舰队已返航，保留名额等待复查' };
  if (prior?.details?.active) return { grid, status:'pending', inProgress:!!prior.details.observed,
  reason:prior.details.observed ? fieldBattleWaiting : fieldAwaiting };
 const issue = fieldFuelIssue(quote, action.body.fleetBuildingIds.length);
 if (issue) return { grid, status:'failed', reason:issue };
 if (prior) ledger.releaseCompletedKey(key);
 const details = { kind:'resourceFieldDispatch', playerId:exactAutomationId(player.playerId), scenarioId:player.scenarioId || 1,
   grid, buildingId:action.body.fleetBuildingIds[0], active:true,
   ...(returnCheckSeconds ? { guildId:exactAutomationId(player.guildId), returnCheckSeconds } : {}) };
 const cost = quote.perFleet * action.body.fleetBuildingIds.length;
 const ticket = ledger.reserve({ resourceFieldPetrol:cost }, {}, {}, { uniqueKey:key, details });
 const result = await confirmFieldChange(client, action, grid, false, current, beforeSend);
 if (result.status === 'confirmed' || result.battleFailed) ledger.resolveKey(key, true, { ...details,
  active:false, outcome:result.battleFailed ? 'failed' : 'owned' });
 else if (result.inProgress) ledger.resolveKey(key, true, { ...details, observed:true });
 else if (result.status === 'failed') ledger.cancel(ticket);
 else result.reason = fieldAwaiting;
 return result;
}

export async function changeResourceFields(client,config,player,{grids,type,giveUp=false,enabled,ledger,settings}){
 if(!Array.isArray(grids)||!grids.length||!grids.every(validGrid)||new Set(grids).size!==grids.length
   ||(giveUp?grids.length!==1:!fieldTypes.some(row=>row.type===type)))throw Error('请选择有效的资源田');
 const world=exactAutomationId(player?.worldId),account=exactAutomationId(player?.playerId),ownGuild=guildIndex(player),epoch=client.connectionEpoch;
 const current=()=>enabled()&&client.connectionEpoch===epoch&&!!world&&!!account
   &&exactAutomationId(player?.worldId)===world&&exactAutomationId(player?.playerId)===account&&guildIndex(player)===ownGuild;
 if(!current())throw Error('账号连接已变化，请刷新后再试');
 if(!giveUp&&!ownGuild)throw Error('请先加入联盟');
 const worldOpenLevel=rows(config,'ModuleOpenCfg').find(r=>r.moduleId==='世界')?.playerLevel;
 const map=giveUp?null:await loadMapAsset(player?.scenarioId,config?.resources);
 const results=[];
 for(const grid of grids){
  try {
   if(!current())throw Error('账号连接已变化，已停止派遣');
   const info=await ownedFields(client);
   const journal = giveUp ? sceneVerification(client,'giveUpField',String(grid),'手动') : null;
   const previous = journal?.pending()[0];
   if (previous) {
    if (info.fields.some(row=>row.gridIdx===grid)) {
     results.push({grid,status:'pending',reason:'前次放弃资源田待确认'});
     break;
    }
    await journal.transition(previous,'confirmed',{source:'本人资源田列表回读'});
    forgetFieldHolding(ledger,player,grid);
    results.push({grid,status:'confirmed'});
    continue;
   }
   let plan, quote, merge;
   if(giveUp)plan=planFieldGiveUp({resFields:info},grid);
   else {
    const point=map.fieldAt(grid);
    if(point?.resType!==type||info.fields.some(f=>f.gridIdx===grid))throw Error('资源田类型或本人占领状态已变化');
    const [cities,fleets]=await Promise.all([readResourceFieldCities(client),client.request('MyFleetsRequest',{},'MyFleetsResponse',8000)]);
    const allies=new Set(cities.filter(c=>c.guildIdx===ownGuild).map(c=>c.id));
    if(!allies.has(point.cityId))throw Error('资源田所在城池已不归本盟');
    if(results.length===0&&grids.some(idx=>{
     const target=map.fieldAt(idx);
     return target?.resType!==type||!allies.has(target.cityId)||info.fields.some(f=>f.gridIdx===idx);
    }))throw Error('部分资源田已变化，请刷新后重选');
    if(!Array.isArray(fleets.fleets))throw Error('舰队未同步');
    if(!current())throw Error('账号连接已变化，已停止派遣');
     settleFieldDispatches(ledger, player, info, fleets.fleets, client);
    const reservations = fieldReservations(readFieldRecords(ledger, player, fieldClock(client)), player, info);
    if (reservations.some(([, record]) => (results.length === 0 ? grids : [grid]).includes(record.details.grid)))
     throw Error('所选资源田有占领结果待确认');
    const count = results.length === 0 ? grids.length : 1;
    if (availableSlots(info, reservations.length) < count) throw Error('选择数量超过当前可占领名额，请刷新后重选');
    [quote, merge] = await Promise.all([readFieldFuelQuote(client, config, ledger), readMergeDispatchPlan(client)]);
    const mergeReason = mergeDispatchReason(merge, fieldClock(client));
    if (mergeReason) throw Error(mergeReason);
    const issue = fieldFuelIssue(quote, count);
    if (issue) throw Error(issue);
    const keys=readFleetOccupancyRecords(ledger,world,fleets.fleets.map(row=>row.buildingId));
    const idle=fleets.fleets.filter(f=>!fleetRecordReason(keys,f.buildingId,world)&&!dispatchReservationReason(client,settings,'resField',f.buildingId));
    plan=planFieldOccupy({resFields:info,fleets:idle,player,worldOpenLevel},grid);
   }
   if(plan.error)throw Error(plan.error);
   const ticket=await journal?.prepare({request:plan.action.request,label:'放弃资源田',target:'#'+grid,grid});
   const result=giveUp ? await confirmFieldChange(client,plan.action,grid,true,current)
    : await occupyField(client,player,grid,plan.action,quote,ledger,current,
      () => current() && !mergeDispatchReason(merge, fieldClock(client)));
   if (journal) await journal.transition(ticket,result.status==='pending'?'unknown':result.status==='failed'?'rejected':'confirmed',
    {source:result.status==='confirmed'?'本人资源田列表回读':result.reason});
   if (giveUp && result.status === 'confirmed') forgetFieldHolding(ledger, player, grid);
   results.push(result);
   if(result.status!=='confirmed')break;
  } catch(error){
   if(!results.length)throw error;
   results.push({grid,status:'failed',reason:error.message});break;
  }
 }
 return {results,notSent:grids.length-results.length};
}

const knownLevel = field => Number.isSafeInteger(field.level) && field.level > 0;
const lowFirst = (a, b) => a.level - b.level || a.grid - b.grid;
const highFirst = (a, b) => b.level - a.level || a.grid - b.grid;
const fieldShares = ({fieldShares:weights}) => Array.isArray(weights)&&weights.length===3&&
 weights.every(weight=>Number.isSafeInteger(weight)&&weight>=0&&weight<=10)&&weights.reduce((a,b)=>a+b,0)===10 ? weights : null;
const releaseRatio = resources => resources.fieldReleaseRatio ?? DEFAULT_SETTINGS.resources.fieldReleaseRatio;
const occupyRatio = resources => fieldShares(resources) ?? resources.fieldOccupyRatio ?? DEFAULT_SETTINGS.resources.fieldOccupyRatio;
const ratioKey = resources => (fieldShares(resources) ? 'shares-v2:'+fieldShares(resources).join(',') : releaseRatio(resources).join(',')+'/'+occupyRatio(resources).join(','))+
 (resources.manualSameType?'/same':'')+(resources.fieldRefillAfterLoss === false ? '/hold-loss' : '');
const upgradeFleetIds = resources => resources.fieldUpgradeFleetIds ?? [];
export const resourceFieldParallelism = (resources = {}) => Math.max(1, upgradeFleetIds(resources).length);
const upgradePolicyKey = resources => JSON.stringify([ratioKey(resources), upgradeFleetIds(resources)]);

function balancedFields(choices, references, order, eligible, ratio, selected = []) {
 const weightSum = ratio.reduce((sum, weight) => sum + weight, 0);
 const total = references.length + selected.length;
 const groups = fieldTypes.map(({ type }) => ({
  selected: selected.filter(row => row.type === type).length,
  weight: ratio[type - 1],
  fields: choices.filter(row => row.type === type).sort(order),
 }));
 return references.map(reference => {
  const [group] = groups.filter(row => row.fields.length && eligible(row.fields[0], reference))
   .sort((a, b) => total * (b.weight - a.weight) + weightSum * (a.selected - b.selected)
    || order(a.fields[0], b.fields[0]));
  group.selected++;
  return group.fields.shift();
 });
}

function planFieldShares(owned,available,invalid,free,shares,comparable,sameType) {
 const total=owned.length+free, scaled=shares.map(weight=>weight*total/10);
 const targets=scaled.map(Math.floor), order=[0,1,2].sort((a,b)=>(scaled[b]-targets[b])-(scaled[a]-targets[a]));
 for(let left=total-targets.reduce((a,b)=>a+b,0),i=0;i<left;i++)targets[order[i]]++;
 const invalidGrids=new Set(invalid.map(row=>row.grid));
 const matched=matchResourceFieldSlots(owned,available.filter(row=>!invalidGrids.has(row.grid)),free,targets,
   (from,to)=>comparable&&from.active!==null&&from.level<to.level&&(!sameType||from.type===to.type));
 const fills=matched.filter(pair=>!pair.from).sort((a,b)=>highFirst(a.to,b.to));
 const replacements=matched.filter(pair=>pair.from).sort((a,b)=>highFirst(a.to,b.to)||lowFirst(a.from,b.from))
   .map(pair=>({...pair,sameType:pair.from.type===pair.to.type}));
 const queue=[...invalid.map(from=>({from,to:null})),...fills,...replacements], low=replacements.map(pair=>pair.from);
 return {candidates:available,low,invalid,queue,fallbackCount:0,
  ...(!comparable&&!queue.length?{reason:'已占资源田等级待同步'}:{})};
}

export function planResourceFieldUpgrades({ ownedRows, fields, remaining, maxNum, reserved, heldLosses = 0 }, resources = {}) {
 const invalid = ownedRows.filter(row => row.active === false).sort((a,b) => a.grid - b.grid);
 const owned = ownedRows.filter(row => row.active !== false).sort(lowFirst);
 const comparable = owned.every(row => knownLevel(row) && fieldTypes.some(type => type.type === row.type));
 const releases = releaseRatio(resources), occupies = occupyRatio(resources);
 const available = fields.filter(row => knownLevel(row) && row.active !== false && row.active !== null && occupies[row.type - 1] > 0).sort(highFirst);
 const candidates = comparable && owned.length ? available.filter(row => row.level > owned[0].level) : [];
 const low = owned.filter(row => row.active !== null && row.level < candidates[0]?.level && releases[row.type - 1] > 0);
 const free = validGrid(maxNum) && validGrid(reserved) ? Math.max(0, maxNum - owned.length - reserved - heldLosses)
  : Math.max(0, (remaining ?? 0) + invalid.length);
 const shares=fieldShares(resources);
 if(shares)return planFieldShares(owned,available,invalid,free,shares,comparable,resources.manualSameType);
 if(resources.manualSameType){
  const fills=balancedFields(available,Array(Math.min(free,available.length)).fill(null),highFirst,()=>true,occupies);
  const added=new Set(fills.map(row=>row.grid)),pairs=[];
  for(const from of low){
   const to=available.find(row=>!added.has(row.grid)&&row.type===from.type&&row.level>from.level);
   if(!to)continue;
   added.add(to.grid);pairs.push({from,to,sameType:true});
  }
  return {candidates:available,low,invalid,fallbackCount:0,queue:[...invalid.map(from=>({from,to:null})),
    ...fills.map(to=>({from:null,to})),...pairs]};
 }
 const vacant = Math.min(free, candidates.length);
 // 从最小等级开始配对，先确定严格升档时能完成的最大替换数。
 let matches = 0;
 for (const target of [...candidates].reverse()) {
  if (matches < low.length && target.level > low[matches].level) matches++;
 }
 const count = Math.min(matches, candidates.length - vacant);
 // 先用最高的新田约束放弃比例，再按最难替换的旧田优先选择新田。
 const sources = balancedFields(low, candidates.slice(0, count).reverse(), lowFirst,
  (source, target) => target.level > source.level, releases).sort((a, b) => lowFirst(b, a));
 const targets = balancedFields(candidates, [...sources, ...Array(vacant).fill(null)], highFirst,
  (target, source) => !source || target.level > source.level, occupies);
 const fills = targets.slice(count);
 const replacements = sources.map((from, index) => ({ from, to: targets[index] }));
 replacements.sort((a, b) => a.from.level - b.from.level || highFirst(a.to, b.to) || a.from.grid - b.from.grid);
 const used = new Set(targets.map(row => row.grid));
 const remainingFields = available.filter(row => !used.has(row.grid));
 const extra = Math.min(Math.max(0, free - fills.length), remainingFields.length);
 const fallback = balancedFields(remainingFields, Array(extra).fill(null), highFirst, () => true, occupies, fills);
 const queue = [...invalid.map(from => ({ from, to: null })),
  ...[...fills, ...fallback].map(to => ({ from: null, to })), ...replacements];
 return { candidates: fallback.length ? available : candidates, low, queue, invalid, fallbackCount:fallback.length,
  ...(!queue.length && !comparable ? { reason:'已占资源田等级待同步' } : {}) };
}

const upgradeKey = player => {
 const world = exactAutomationId(player?.worldId), actor = exactAutomationId(player?.playerId);
 return world && actor ? 'resource-field-upgrade:' + world + ':' + actor + ':' + (player.scenarioId || 1) : null;
};

const fieldHoldingsKey = player => 'holdings:' + upgradeKey(player);
function saveFieldHoldings(ledger, key, details) {
 const existing = ledger.keyRecord(key);
 if (existing) {
  if (JSON.stringify(existing.details) !== JSON.stringify(details)) ledger.updateKeyDetails(key, details);
 } else {
  const ticket = ledger.reserve({}, {}, {}, { uniqueKey:key, details });
  ledger.confirm(ticket);
 }
}

function forgetFieldHolding(ledger, player, grid) {
 if (!ledger || !upgradeKey(player)) return;
 const key = fieldHoldingsKey(player), previous = ledger.keyRecord(key)?.details;
 if (!previous || !(grid in previous.owned || grid in previous.lost)) return;
 const owned = { ...previous.owned }, lost = { ...previous.lost };
 delete owned[grid]; delete lost[grid];
 saveFieldHoldings(ledger, key, { ...previous, owned, lost });
}

function applyFieldLossPolicy(snapshot, records, ledger, player, resources, { manual = false, record = false } = {}) {
 const key = fieldHoldingsKey(player);
 const previous = records[key]?.details ?? { owned:{}, lost:{} };
 const upgrade = records[upgradeKey(player)]?.details;
 const releasing = upgrade?.phase && upgrade.queue[0]?.to ? upgrade.queue[0]?.from?.grid : null;
 const owned = Object.fromEntries(snapshot.ownedRows.map(row => [row.grid, row.type]));
 const lost = { ...previous.lost };
 for (const [grid, type] of Object.entries(previous.owned)) {
  if (!(grid in owned) && Number(grid) !== releasing) lost[grid] = type;
 }
 const refill = resources.fieldRefillAfterLoss !== false;
 const newFields = [];
 for (const row of snapshot.ownedRows) {
  if (row.active === false) lost[row.grid] = row.type;
  if (row.active !== true) continue;
  if (row.grid in lost) delete lost[row.grid];
  else if (!(row.grid in previous.owned)) newFields.push(row);
 }
 const replacements = [...(upgrade?.inFlight ?? []), ...(upgrade?.phase ? (upgrade.queue ?? []).slice(0,1) : [])];
 let recovered = validGrid(snapshot.maxNum) ? Math.max(0, Object.keys(owned).length + Object.keys(lost).length - snapshot.maxNum
   - snapshot.ownedRows.filter(row => row.active === false).length) : 0;
 for (const row of newFields) {
  if (replacements.some(pair => pair.from && pair.to?.grid === row.grid)) continue;
  if (!refill && recovered <= 0) continue;
  const grid = Object.keys(lost).find(grid => !(grid in owned) && lost[grid] === row.type) ??
   Object.keys(lost).find(grid => !(grid in owned));
  if (grid !== undefined) { delete lost[grid]; recovered--; }
 }
 if (record) saveFieldHoldings(ledger, key, { kind:'resourceFieldHoldings', owned, lost });
 if (refill || manual) return snapshot;
 const heldLosses = Object.keys(lost).length;
 const inactive = snapshot.ownedRows.filter(row => row.active === false).length;
 return { ...snapshot, heldLosses, fields:snapshot.fields.filter(row => !(row.grid in lost)),
   remaining:Math.max(0, snapshot.remaining - Math.max(0, heldLosses - inactive)) };
}

export const resourceFieldUpgradeEnabled = settings => settings?.loop?.world && settings.resources?.autoUpgradeFields && settings.resources.fieldUpgradeLoop !== false;

function fieldUpgradeInWindow(client, resources) {
 return worldTimeWindow(Math.floor((Date.now() + (client.serverClockOffsetMs ?? 0)) / 1000), {
  windowEnabled:true, startMinute:resources.fieldUpgradeStartMinute ?? 0, endMinute:resources.fieldUpgradeEndMinute ?? 0,
 }).open;
}

function upgradeTarget(snapshot, pair, details, resources, released) {
 const valid = row => knownLevel(row) && row.level > (pair.from?.level ?? 0) && (!pair.sameType || row.type===pair.from.type);
 const failed = new Set(details.failedGrids ?? (details.failedGrid != null ? [details.failedGrid] : []));
 const original = snapshot.fields.find(row => row.grid === pair.to.grid && row.type === pair.to.type
  && valid(row) && (released || row.level === pair.to.level));
 if (!released && details.phase !== 'refill' || original && !failed.has(original.grid)) return original;
 const ratio = occupyRatio(resources);
 return snapshot.fields.find(row => valid(row) && ratio[row.type - 1] > 0 && !failed.has(row.grid) &&
  (!fieldShares(resources)||row.type===pair.to.type));
}

function upgradeStep(key, snapshot, details, resources) {
 const pair = details.queue[0];
 if (!pair) return null;
 const old = pair.from && snapshot.ownedRows.find(row => row.grid === pair.from.grid);
 if (!pair.to) {
  const checking = details.phase === 'releasing';
  const stale = !checking && old?.active !== false;
  return { old, target:null, giveUp:old?.active === false ? old : null, released:checking && !old, stale,
   actionKey:stale ? null : JSON.stringify([key, ratioKey(resources), details.phase, pair.from.grid, 'release-invalid', upgradeFleetIds(resources)]) };
 }
 const ownedTarget = snapshot.ownedRows.find(row => row.grid === pair.to.grid);
 const released = Boolean(details.phase && pair.from && !old);
 const checking = details.phase === 'occupying' || details.phase === 'releasing' && !released;
 const target = ownedTarget ?? (checking ? pair.to : upgradeTarget(snapshot, pair, details, resources, released));
 const stale = !ownedTarget && !checking && (!target || (!snapshot.remaining && !old) ||
  (pair.from && !released && (old?.type !== pair.from.type || old?.level !== pair.from.level)));
 const giveUp = !ownedTarget && old && (!snapshot.remaining || fieldShares(resources)) ? old : null;
 return { old, ownedTarget, released, target, giveUp, stale,
  actionKey: stale ? null : JSON.stringify([key, ratioKey(resources), details.phase, pair.from?.grid ?? null,
   giveUp?.grid ?? null, Boolean(ownedTarget), target.grid, target.type, target.level, upgradeFleetIds(resources)]) };
}

function upgradePlanState(key, snapshot, resources, saved) {
 const plan = planResourceFieldUpgrades(snapshot, resources);
 const fresh = { kind:'resourceFieldUpgrade', queue:plan.queue, phase:null, ratios:ratioKey(resources), inFlight:saved?.inFlight ?? [] };
 let details = fresh, step;
 if (saved?.queue?.length) {
  if ((saved.ratios ?? '1,1,1/1,1,1') === fresh.ratios) details = saved;
  else {
   const carry = saved.queue.filter((pair, index) => pair.refill || index === 0 && saved.phase);
   if (carry.length) details = { ...saved, queue:carry, ratios:fresh.ratios };
  }
 }
 if (!details.phase && !details.queue.some(pair => pair.refill) && plan.invalid.some(row =>
   !details.queue.some(pair => !pair.to && pair.from.grid === row.grid))) details = fresh;
 if (!details.phase && details.queue[0]?.refill) details = { ...details, phase:'refill', failedGrids:details.queue[0].refill };
 step = upgradeStep(key, snapshot, details, resources);
 if (!details.phase && step?.stale) {
  details = fresh;
  step = upgradeStep(key, snapshot, details, resources);
 }
 return { plan, details, step };
}

function upgradeQueueView(details, step) {
 const queue = [...details.queue];
 if (step?.actionKey && queue[0].to) queue[0] = { from:step.released ? queue[0].from : step.giveUp, to:step.target };
 return queue;
}

const queueSignature = queue => {
 const field = row => row ? [row.grid,row.cityId,row.type,row.level] : null;
 return JSON.stringify(queue.map(({from,to}) => [field(from),field(to)]));
};

export async function readResourceFieldUpgrade(client, config, player, ledger, resources = {}, { manual = false } = {}) {
 const key = upgradeKey(player);
 if (!key || !guildIndex(player)) return { candidates: [], low: [], queue: [], reason: '加入联盟后可检查资源田更新' };
 const [{view, records}, quote, merge] = await Promise.all([readUpgradeFields(client, config, player, ledger),
  readFieldFuelQuote(client, config, ledger), readMergeDispatchPlan(client)]);
 const snapshot = applyFieldLossPolicy(view, records, ledger, player, resources, { manual });
 const { plan, details, step } = upgradePlanState(key, snapshot, resources, records[key]?.details);
 const head = details.phase ? details.queue[0] : null;
 const queue = upgradeQueueView(details, step);
 const mergeReason = queue[0]?.to && !step?.ownedTarget ? mergeDispatchReason(merge, fieldClock(client)) : '';
 const parallel = resourceFieldParallelism(resources);
 const inFlight = (details.inFlight ?? []).filter(pair => records[fieldDispatchKey(player,pair.to.grid)]?.details?.active !== false
  && !snapshot.ownedRows.some(row => row.grid === pair.to.grid));
 const needed = Math.max(0, queue.filter(pair => pair.to).length - Number(details.phase === 'occupying' || Boolean(step?.ownedTarget)));
 const planKey = step?.actionKey && !mergeReason ? createHash('sha256').update(JSON.stringify([
  exactAutomationId(player.guildId), step.actionKey, queueSignature(queue), quote.perFleet,
 ])).digest('hex') : null;
  return { ...plan, queue, remaining: snapshot.remaining, heldLosses:snapshot.heldLosses ?? 0, returnChecks:snapshot.review.pending, pausedFleets:snapshot.review.paused,
  fleetIds: upgradeFleetIds(resources), parallel, inFlight,
  pending: head ? { ...head, to:step.target ?? head.to, released:step.released, occupying:details.phase === 'occupying' } : null,
  fuel: { ...quote, total: quote.perFleet === null ? null : quote.perFleet * needed, issue:fieldFuelIssue(quote, needed) },
  action: step?.actionKey && !mergeReason ? { key:step.actionKey, giveUp:step.giveUp, target:step.target, verify:!!step.ownedTarget, releaseOnly:!queue[0].to } : null,
  planKey, mergeReason, reason:mergeReason || plan.reason,
  inWindow:fieldUpgradeInWindow(client, resources) };
}

const fieldDescription = field => field.cityName + ' · ' + field.name + (knownLevel(field) ? ' ' + field.level + ' 级' : '') + ' #' + field.grid;

async function readFieldFleets(client) {
 const { fleets } = await client.request('MyFleetsRequest', {}, 'MyFleetsResponse', 8000);
 if (!Array.isArray(fleets)) throw Error('舰队未同步');
 return fleets;
}

function reconcileUpgradeFlights(ledger, player, details, info, fleets, client, onSettled) {
  settleFieldDispatches(ledger, player, info, fleets, client);
  if (!details?.inFlight?.length) return details;
 const records = ledger.keyRecords({ names:details.inFlight.map(pair=>fieldDispatchKey(player,pair.to.grid)) });
 const owned = new Set(info.fields.map(row => row.gridIdx));
 const inFlight = [], retries = [];
 for (const pair of details.inFlight) {
  const entry = records[fieldDispatchKey(player, pair.to.grid)]?.details;
  if (owned.has(pair.to.grid) || entry?.outcome === 'owned') {
   onSettled?.('已占领' + fieldDescription(pair.to), true);
   } else if (entry?.outcome === 'returnChecking') {
    // 返航复查用资源田记录持有名额，不继续占用并行出征位。
   } else if (entry?.outcome === 'returned' || entry?.outcome === 'failed') {
   const failed = [...new Set([...(pair.failedGrids ?? []), pair.to.grid])];
   retries.push({ from:pair.from, to:pair.to, sameType:pair.sameType, refill:failed });
   onSettled?.('舰队已返航，未占领' + fieldDescription(pair.to) + '，等待补占', false);
  } else inFlight.push(pair);
 }
 if (inFlight.length === details.inFlight.length) return details;
 const queue = [...details.queue];
 queue.splice(details.phase ? 1 : 0, 0, ...retries);
 return { ...details, queue, inFlight };
}

export async function runResourceFieldUpgrade(client, config, player, { protocol, enabled, ledger, getSettings, actionKey, approved, onRelease, onSettled, returnCheckSeconds = 60 }) {
 const key = upgradeKey(player), epoch = client.connectionEpoch, guild = exactAutomationId(player?.guildId);
 const current = () => enabled() && client.connected && client.connectionEpoch === epoch
  && upgradeKey(player) === key && exactAutomationId(player?.guildId) === guild;
 const waiting = reason => ({ status: 'waiting', skipped: true, reason });
 if (!current()) return waiting('自动更新资源田已暂停');
 if (!key || !guildIndex(player)) return waiting('加入联盟后可更新资源田');
 if (!protocol.ChallengeResFieldRequest?.encode || !protocol.GiveUpResFieldRequest?.encode
  || !protocol.MyResFieldsResponse?.decode || !protocol.SCResFieldCampaignBegin?.decode
  || !protocol.SCResFieldCampaignEnd?.decode || !protocol.SCResFieldInfo?.decode)
  return waiting('资源田协议不完整，请更新协议包');
 const manual = actionKey !== undefined || !!approved;
 const resources = getSettings()?.resources ?? {};
 const fleetIds = upgradeFleetIds(resources), parallel = resourceFieldParallelism(resources);
 const policy = upgradePolicyKey(resources);
 const policyCurrent = () => upgradePolicyKey(getSettings()?.resources ?? {}) === policy;
 const inWindow = () => manual || fieldUpgradeInWindow(client, getSettings()?.resources ?? {});
  const availableFleet = (fleet, review) => !review.paused.includes(fleet) && !review.pending.some(row => row.buildingId === fleet);
  const canSend = fleet => current() && policyCurrent() && !dispatchReservationReason(client,getSettings(),'resField',fleet)
   && availableFleet(fleet, fieldReturnReview(readFieldReturnRecords(ledger,player,fieldClock(client)), player, snapshot.info, fieldClock(client)));
 if (!inWindow()) return waiting('等待资源田更新执行时段');

  const read = async () => {
   const {view,records} = await readUpgradeFields(client, config, player, ledger);
   return applyFieldLossPolicy(view, records, ledger, player, resources, { manual, record:current() && policyCurrent() });
  };
 let snapshot = await read();
 let record = ledger.keyRecord(key);
  if (record?.details?.inFlight?.length || snapshot.review.pending.length) {
  const fleets = await readFieldFleets(client), info = await ownedFields(client);
  if (!current()) return waiting('账号连接已变化，等待重新核对');
   const saved = record?.details;
   const settled = reconcileUpgradeFlights(ledger, player, saved, info, fleets, client, onSettled);
  if (settled !== saved) {
   if (settled.queue.length || settled.inFlight.length) ledger.updateKeyDetails(key, settled);
   else ledger.cancel({id:record.id});
   record = ledger.keyRecord(key);
  }
   snapshot = await read();
 }
 const { plan, details: prepared, step } = upgradePlanState(key, snapshot, resources, record?.details);
 let details = prepared;
 if (actionKey !== undefined && step?.actionKey !== actionKey) throw Error('资源田方案已变化，请刷新后重新确认');
 if (approved && (!step?.actionKey || (approved.actionKey && step.actionKey !== approved.actionKey) ||
   approved.policy !== policy || approved.queue !== queueSignature(upgradeQueueView(details, step))))
  return waiting('资源田方案已变化，请刷新后重新确认');
 const inFlight = details.inFlight ?? [];
 if (inFlight.length && (!step || (step.target && inFlight.length >= parallel && (!details.phase || details.phase === 'refill')))) return {
  status:'pending', skipped:true, inProgress:true, reason:'已有 ' + inFlight.length + ' 笔资源田占领在途',
 };
  if (!step) return waiting(snapshot.review.pending.length ? '已保留返航复查名额，等待下次资源田核对'
   : plan.reason || '暂无可执行的资源田更新');
 const pair = details.queue[0], { from } = pair;
 const held = grid => snapshot.ownedRows.find(row => row.grid === grid);
 const forget = () => { if (record) ledger.cancel({ id: record.id }); };
 const save = next => {
  details = next;
  if (record) ledger.updateKeyDetails(key, details);
  else record = ledger.reserve({}, {}, {}, { uniqueKey: key, details });
 };
 const finish = (note = '已占领' + fieldDescription(pair.to)) => {
  const queue = details.queue.slice(1);
  if (queue.length || inFlight.length) ledger.resolveKey(key, true, { kind: details.kind, queue, phase:null, ratios:details.ratios, inFlight });
  else forget();
  return { ok:true, status:'confirmed', worldUpdated:true, note };
 };
 const keepDispatch = (target, fleetId) => {
  save({ kind:details.kind, queue:details.queue.slice(1), phase:null, ratios:details.ratios,
   inFlight:[...inFlight, { from, to:target, fleetId, failedGrids:details.failedGrids ?? [] }] });
  return { status:'pending', inProgress:true, dispatched:true, worldUpdated:true,
   reason:fleetId + '已派往' + fieldDescription(target) + '，等待占领结果' };
 };
 const dispatch = (target, fleets, release, yielding=[]) => {
  const settings = getSettings(), world = exactAutomationId(player.worldId);
  const records = readFleetOccupancyRecords(ledger,world,fleets.map(row=>row.buildingId));
  return planFieldOccupy({
   resFields: release ? { ...snapshot.info, fields: snapshot.info.fields.filter(row => row.gridIdx !== from.grid) } : snapshot.info,
    fleets: fleets.filter(fleet => (!fleetIds.length || fleetIds.includes(fleet.buildingId)) && availableFleet(fleet.buildingId, snapshot.review)
     && !fleetRecordReason(records, fleet.buildingId, world,{ignoreConfirmedMining:yielding.includes(fleet.buildingId)})
    && !dispatchReservationReason(client, settings, 'resField', fleet.buildingId)),
   player, worldOpenLevel: rows(config, 'ModuleOpenCfg').find(row => row.moduleId === '世界')?.playerLevel,
  }, target.grid);
 };
 if (!current()) return waiting('账号连接已变化，等待重新核对');
 if (!pair.to) {
  const note = '已放弃失效资源田 · ' + fieldDescription(from);
  if (step.released) return finish(note);
  if (details.phase === 'releasing') return waiting('上一笔放弃失效资源田的结果待确认');
  if (!step.giveUp || !policyCurrent()) return waiting('资源田失效状态或方案已变化，请刷新后重新核对');
  if (!inWindow()) return waiting('等待资源田更新执行时段');
  const owners = (await readResourceFieldCities(client)).filter(city => city?.id === step.giveUp.cityId);
  if (!current() || owners.length !== 1 || !validGrid(owners[0].guildIdx) || owners[0].guildIdx === guildIndex(player))
   return waiting('资源田失效状态已变化，请刷新后重新核对');
  const { action, error } = planFieldGiveUp({ resFields:snapshot.info }, from.grid);
  if (!action) return waiting(error);
  save({ ...details, phase:'releasing' });
  const result = await confirmFieldChange(client, action, from.grid, true, current,
   () => current() && policyCurrent() && inWindow());
  if (result.status === 'confirmed') return finish(note);
  if (result.status === 'failed') forget();
  return { ...result, ok:false, reason:'放弃失效资源田 · ' + result.reason };
 }
 if (step.ownedTarget) {
   settleFieldDispatches(ledger, player, snapshot.info, [], client);
  return finish();
 }
 const { old, released } = step;
 const withFailedGrid = grid => [...new Set([...(details.failedGrids ?? (details.failedGrid != null ? [details.failedGrid] : [])), grid])];
 if (details.phase === 'releasing' && !released) return waiting('上一笔放弃结果待确认');
 if (details.phase === 'occupying') {
  const fleets = await readFieldFleets(client);
  if (!current()) return waiting('账号连接已变化，等待重新核对');
  const fleet = fleets.find(fleet => fleet.buildingId === details.fleetId);
  const info = fleetAtHome(fleet) ? await ownedFields(client) : snapshot.info;
  if (!current()) return waiting('账号连接已变化，等待重新核对');
   settleFieldDispatches(ledger, player, info, fleets, client);
  if (info.fields.some(field => field.gridIdx === pair.to.grid)) return finish();
  const recorded = ledger.keyRecord(fieldDispatchKey(player, pair.to.grid))?.details;
   if (recorded?.outcome === 'returnChecking') {
    save({ kind:details.kind, queue:details.queue.slice(1), phase:null, ratios:details.ratios, inFlight });
    return { status:'pending', skipped:true, returnChecking:true, worldUpdated:true, reason:'舰队已返航，保留名额等待下一轮复查' };
   }
  if (parallel > 1 && inFlight.length < parallel && recorded?.active && recorded.observed)
   return keepDispatch(pair.to, details.fleetId);
  if (resourceFieldFleetActive(fleet, pair.to.grid) || recorded?.active && recorded.observed ||
    details.observed && !fleetAtHome(fleet)) {
   if (!recorded && !details.observed) save({ ...details, observed:true });
   return {status:'pending', skipped:true,inProgress:true,reason:'占领'+fieldDescription(pair.to)+' · '+fieldBattleWaiting};
  }
  if (recorded?.outcome === 'returned' || recorded?.outcome === 'failed' || !recorded && details.observed && fleetAtHome(fleet)) {
   save({ ...details, phase:'refill', fleetId:null, failedGrids:withFailedGrid(pair.to.grid), observed:false });
   return {status:'failed', reason:'舰队已返航，未占领' + fieldDescription(pair.to) + '，下次检查其他目标'};
  }
  if (!recorded && details.dispatchLedger) {
   save({ ...details, phase:released ? 'refill' : null, fleetId:null });
   return waiting('占领未提交，等待重新检查');
  }
  return {status:'pending', skipped:true, reason:recorded ? '上一笔占领仍待确认 · ' + fieldAwaiting : '上一笔占领仍待确认'};
 }
 if (!released && from && (!old || old.type !== from.type || old.level !== from.level)) {
  forget();
  return waiting('原资源田已变化，下轮重新排队');
 }
 if (!snapshot.remaining && !old) {
  forget();
  return waiting('占领名额已变化，下轮重新排队');
 }
 let target = step.target;
 if (!target) {
  if (released || details.phase === 'refill') return waiting('等待更高等级的可占领资源田');
  forget();
  return waiting('占领目标已变化，下轮重新排队');
 }
 const fleets = await readFieldFleets(client);
 let quote = await readFieldFuelQuote(client, config, ledger);
 if (!current()) return waiting('账号连接已变化，等待重新核对');
 const release = Boolean(step.giveUp);
 let projected = dispatch(target, fleets, release);
 if (projected.error) {
  if (!manual && inWindow() && policyCurrent()) {
   const settings=getSettings(),ids=fleets.filter(f=>miningFleetCanYield(settings,'resField',f)).map(f=>f.buildingId);
   if (ids.length) {
    const after=dispatch(target,fleets.map(f=>ids.includes(f.buildingId)?{...f,state:1,curGridIdx:0,targetGridIdx:0,chipWar:null}:f),release,ids);
    const fleetId=after.action?.body.fleetBuildingIds[0];
    if(!after.error&&ids.includes(fleetId)&&!fieldFuelIssue(quote,after.action.body.fleetBuildingIds.length)&&
      !mergeDispatchReason(await readMergeDispatchPlan(client),fieldClock(client))&&current()&&policyCurrent()&&inWindow()){
     recordDispatchDemand(client,'resField',[fleetId]);
     return waiting('已确认待占领资源田，等待 '+fleetId+' 从硅矿撤回');
    }
   }
  }
  return waiting(projected.error);
 }
 if(!manual)recordDispatchDemand(client,'resField',[]);
 const fuelIssue = fieldFuelIssue(quote, projected.action.body.fleetBuildingIds.length);
 if (fuelIssue) return waiting(fuelIssue);
 if (!inWindow()) return waiting('等待资源田更新执行时段');
 if (!policyCurrent()) return waiting('资源田比例或参与舰队已变化，请重新刷新方案');
 let merge = await readMergeDispatchPlan(client);
 const mergeBlocker = () => mergeDispatchReason(merge, fieldClock(client));
 if (!current()) return waiting('账号连接已变化，等待重新核对');
 const dispatchBlocker = mergeBlocker();
 if (dispatchBlocker) return waiting(dispatchBlocker);
 if (release) {
  const { action } = planFieldGiveUp({ resFields: snapshot.info }, from.grid);
  save({ ...details, phase: 'releasing' });
  const releaseFleet = projected.action.body.fleetBuildingIds[0];
  const result = await confirmFieldChange(client, action, from.grid, true, current,
   () => inWindow() && canSend(releaseFleet) && !mergeBlocker());
  if (result.status !== 'confirmed') {
   if (result.status === 'failed') forget();
   const reason = '放弃' + fieldDescription(from) + ' · ' + result.reason;
   return { status: result.status, ok: false, error: reason, reason };
  }
  forgetFieldHolding(ledger, player, from.grid);
  onRelease?.('已放弃' + fieldDescription(from));
  if (!current()) return waiting('旧田已放弃，等待恢复后补占');
  snapshot = await read();
  if (!current() || held(from.grid)) return waiting('旧田状态待确认');
  if (held(pair.to.grid)) return finish();
  target = manual
   ? snapshot.fields.find(row => row.grid === target.grid && row.type === target.type && row.level === target.level)
   : upgradeTarget(snapshot, pair, details, getSettings()?.resources ?? {}, true);
  if (!target) return { status:'pending', worldUpdated:true, reason: manual
   ? '旧田已放弃，原目标已变化，请刷新方案后确认补占'
   : '旧田已放弃，等待更高等级的可占领资源田' };
  projected = dispatch(target, await readFieldFleets(client), false);
  if (projected.error) return { status: 'pending', worldUpdated: true, reason: '旧田已放弃 · ' + projected.error };
  [quote, merge] = await Promise.all([readFieldFuelQuote(client, config, ledger), readMergeDispatchPlan(client)]);
  const reason = mergeBlocker();
  if (reason) return { status:'pending', worldUpdated:true, reason:'旧田已放弃 · ' + reason };
  const issue = fieldFuelIssue(quote, projected.action.body.fleetBuildingIds.length);
  if (issue) return { status:'pending', worldUpdated:true, reason:'旧田已放弃 · ' + issue };
 }
 if (!current()) return waiting('账号连接已变化，等待重新核对');
 if (!policyCurrent()) return waiting('资源田比例或参与舰队已变化，等待重新检查');
 pair.to = target;
 save({ ...details, phase: 'occupying', fleetId: projected.action.body.fleetBuildingIds[0], dispatchLedger:true });
 const sentFleet = details.fleetId;
  const result = await occupyField(client, player, target.grid, projected.action, quote, ledger, current, () => canSend(sentFleet) && !mergeBlocker(),
   manual ? 0 : returnCheckSeconds);
 if (result.status === 'confirmed') return finish();
 if (result.inProgress && parallel > 1) return keepDispatch(target, sentFleet);
 if (result.status === 'failed') save({ ...details,
  phase:result.battleFailed || from && !held(from.grid) ? 'refill' : null, fleetId:null,
  failedGrids:result.battleFailed ? withFailedGrid(target.grid) : details.failedGrids });
 const reason = '占领' + fieldDescription(target) + ' · ' + result.reason;
 return { status: result.status, inProgress:result.inProgress, ok: false, error: reason, worldUpdated: release, reason };
}

export async function runResourceFieldUpgradePlan(client, config, player, { planKey, onStep, ...options }) {
 const key = upgradeKey(player), epoch = client.connectionEpoch, guild = exactAutomationId(player?.guildId);
 const current = () => options.enabled() && client.connected && client.connectionEpoch === epoch
  && upgradeKey(player) === key && exactAutomationId(player?.guildId) === guild;
 if (!current()) throw Error('账号连接已变化，请刷新后重新确认');
 const resources = options.getSettings()?.resources ?? {};
 const plan = await readResourceFieldUpgrade(client, config, player, options.ledger, resources, { manual:true });
 if (!planKey || plan.planKey !== planKey) throw Error('资源田方案已变化，请刷新后重新确认');
 if (plan.fuel.issue && !plan.action?.releaseOnly) throw Error(plan.fuel.issue);
 const total = plan.queue.length, policy = upgradePolicyKey(resources);
 let completed = 0, started = 0, stopped = null, worldUpdated = false;
 for (let index = 0; index < total; index++) {
  if (plan.fuel.issue && plan.queue[index].to) {
   stopped = {status:'waiting', reason:plan.fuel.issue};
   break;
  }
  if (!current()) {
   stopped = {status:'waiting', reason:'账号连接已变化'};
   break;
  }
  let result;
  try {
   result = await runResourceFieldUpgrade(client, config, player, {
    ...options, enabled:current, approved:{
     policy, queue:queueSignature(plan.queue.slice(index)),
     actionKey:index===0 ? plan.action.key : null,
    },
    onRelease: note => { worldUpdated = true; options.onRelease?.(note); },
   });
  } catch (error) {
   result = {status:'failed', reason:error.message};
  }
  worldUpdated ||= !!result.worldUpdated;
  if (result.dispatched) { started++; options.onDispatch?.(result.reason); continue; }
  if (result.status !== 'confirmed') {
   stopped = result;
   break;
  }
  completed++;
  onStep?.(result, completed, total);
 }
 const progress = '资源田已确认 ' + completed + '/' + total + ' 笔' + (started ? ' · 已派遣 ' + started + ' 笔' : '');
 return stopped ? { ok:false, status:started ? 'pending' : stopped.status, skipped:!started && stopped.skipped,
  inProgress:!!started || stopped.inProgress, completed,started,total,worldUpdated,
  reason:progress + ' · 第 ' + (completed+started+1) + (stopped.inProgress?' 笔进行中：':' 笔暂停：') + (stopped.reason || stopped.error) }
  : started ? { ok:false, status:'pending', inProgress:true, completed,started,total,worldUpdated,reason:progress }
  : { ok:true, status:'confirmed', completed,total,worldUpdated,note:progress };
}
