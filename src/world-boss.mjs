import { rewardData } from './missing-rewards.mjs';
import { claimOnce } from './extra-free-rewards.mjs';
import { fleetRecordReason, dispatchReservationReason, reserveDispatch, reconcileBossFleets, miningFleetCanYield, recordDispatchDemand, readFleetPlanRecords } from './fleet-availability.mjs';
import { pendingPetrol } from './dispatch-preview.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { prepareWorldBossLineups, markWorldBossLineupsDispatched, markWorldBossLineupsCancelled, recoverWorldBossLineups } from './world-boss-lineups.mjs';
import { worldBossPetSwapMatches } from './world-boss-pets.mjs';
import { pendingWorldBossPetAudit } from './world-boss-pet-audit.mjs';

const now=c=>Math.floor((Date.now()+(c.serverClockOffsetMs||0))/1000);
const day=t=>Math.floor((t+28800)/86400);
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const read=(c,n)=>c.request(n+'Request',{},n+'Response').then(rewardData);
const dispatchKey=(worldId,time,count=0)=>'world-boss:'+worldId+':'+day(time)+(count ? ':'+count : '');

export const pickWorldBossFleet = (fleets, available = f=>!f.reason) =>
 fleets.find(f=>f.buildingId==='1远征船'&&available(f))??fleets.find(available);

export function worldBossFirstBattleRule(settings,checkedAt){
 const p=settings?.worldBoss;
 const ids=p?.presetIds?.length?p.presetIds:p?.presetId?[p.presetId]:[];
 const presets=ids.map(id=>settings.lineups?.presets?.find(row=>row.id===id));
 const preset=presets[0]??null;
 const minute=p?.startMinute, fixed=p?.fixedTime===true;
 const valid=!fixed || (integer(minute)&&minute<1440);
 const startAt=fixed&&valid ? day(checkedAt)*86400-28800+minute*60 : null;
 const time=fixed&&valid ? [Math.floor(minute/60),minute%60].map(n=>String(n).padStart(2,'0')).join(':') : '';
 const reason=!ids.length?'尚未选择首战阵容预设':presets.some(row=>!row)?'首战阵容预设已失效，请重新选择':
  !valid?'固定挑战时间无效':startAt!==null&&checkedAt<startAt?'等待北京时间 '+time+' 挑战':'';
 return {preset,presets,startAt,time,reason};
}

function dailyCount(counters,time){
 if(!Array.isArray(counters))throw Error('世界Boss每日计数未同步');
 const matches=counters.filter(r=>r.type==='DAILY_WORLD_BOSS_TIMES');
 if(matches.length>1)throw Error('世界Boss每日计数重复');
 if(!matches.length)return 0;
 const r=matches[0];if(!integer(r.num)||!integer(r.updateTime)||r.updateTime>time)throw Error('世界Boss每日计数无效');
 if(r.num>0&&r.updateTime===0)throw Error('世界Boss计数日期未确认');
 return day(r.updateTime)===day(time)?r.num:0;
}
export async function readWorldBoss(client,config,player,settings,ledger,{cityReservedFleetIds=null,manual=false,continuation=false,ignoreLineupKeys=[],petSwap=null}={}){
 const snapshot={checkedAt:now(client),boss:null,count:null,fleets:[],fuel:null,cost:null,reason:''};
 const worldId=exactAutomationId(player?.worldId);
 if(!worldId||manual&&!exactAutomationId(player?.playerId??player?.id))return {...snapshot,reason:'角色或区服身份未同步'};
 const required=config?.tables?.ModuleOpenCfg?.data?.find(r=>r.moduleId==='世界')?.playerLevel;
 if(!required||!(player?.level>=required))return {...snapshot,reason:'尚未确认世界玩法开放'};
 // 房间回读须保留 int64 海兽编号，不能经过奖励展示使用的数字转换。
 const [boss,counters,own,water,bag]=await Promise.all(['WorldBossInfo','CounterInfo','MyFleets','OnWater','AllItem'].map(n=>
  n==='OnWater'?client.request('OnWaterRequest',{},'OnWaterResponse'):read(client,n)));
 snapshot.boss=boss.info;snapshot.count=dailyCount(counters.counters,snapshot.checkedAt);
 if(!boss.info||!integer(boss.info.bossId)||boss.info.bossId<1||!integer(boss.info.gridIdx)||boss.info.gridIdx<1)snapshot.reason='当前没有开放的世界Boss';
 if(![own.fleets,water.building,bag.items].every(Array.isArray))throw Error('世界Boss派遣所需舰队、建筑或库存未同步');
 if(petSwap&&!worldBossPetSwapMatches(water.building,petSwap))snapshot.reason||='出征前 1 号位海兽已变化，未派遣';
 const fuel=bag.items.filter(r=>r.itemId==='汽油');
 snapshot.fuel=fuel.every(r=>integer(r.num))?fuel.reduce((n,r)=>n+r.num,0):null;
 snapshot.cost=config?.tables?.WorldParamCfg?.data?.find(r=>r.paramName==='进攻首领消耗汽油')?.paramValue;
 if(!integer(snapshot.fuel)||!integer(snapshot.cost))snapshot.reason||='世界Boss汽油消耗未确认';
 const p=settings.worldBoss;
 const key=dispatchKey(worldId,snapshot.checkedAt,manual||continuation?snapshot.count:0);
 // 批次防重键不一定带单艘舰队编号，与占用记录从同一查询读回。
 const records=readFleetPlanRecords(ledger,worldId,own.fleets.map(f=>f.buildingId),{names:[key]}), counts=new Map();
 for(const key of ignoreLineupKeys)delete records[key];
 snapshot.availableFuel=integer(snapshot.fuel) ? Math.max(0,snapshot.fuel-pendingPetrol(ledger)-p.petrolReserve) : null;
 for(const fleet of own.fleets)counts.set(fleet.buildingId,(counts.get(fleet.buildingId)??0)+1);
 const reasonFor=(f,afterMine=false)=>
  (!manual&&p.fleetIds.length&&!p.fleetIds.includes(f.buildingId)?'未选择此舰队':'')||
  fleetRecordReason(records,f.buildingId,worldId,{ignoreConfirmedMining:afterMine})||(cityReservedFleetIds?.includes(f.buildingId)?'城战时段预留':dispatchReservationReason(client,settings,'worldBoss',f.buildingId,{ignoreOwners:cityReservedFleetIds===null?[]:['cityWar']}))||
  (!/^\d+远征船$/.test(f.buildingId)||counts.get(f.buildingId)!==1?'舰队编号未确认':
   !afterMine&&(f.state!==1||f.curGridIdx||f.treasureLootUid&&f.treasureLootUid!=='0'||f.chipWar?.rewardTs)?'舰队正在执行其他任务':
   !integer(f.maxDura)||f.maxDura<1||!integer(f.durability)||f.durability<=0||
   !manual&&f.durability<f.maxDura*p.minDurabilityPercent/100?'耐久不足或未同步':
   !water.building.some(b=>b.buildingId===f.buildingId&&b.level>0&&b.fleet?.formation?.heroPositions?.some(h=>h.heroId))?'缺少已保存的编队':'');
 snapshot.fleets=own.fleets.map(f=>({...f,reason:reasonFor(f)}));
 if(!manual&&!continuation&&snapshot.count>0)snapshot.reason||='今日世界Boss首战已完成派遣';
 if(records[key])snapshot.reason||=manual?'上次挑战状态待核对，请刷新后再试':'今日首战已提交，结果待核对，未重复派遣';
 if(!snapshot.reason&&snapshot.fuel-pendingPetrol(ledger)-snapshot.cost<p.petrolReserve)snapshot.reason='出征后汽油不足保留量';
 if(!snapshot.reason&&!snapshot.fleets.some(f=>!f.reason)){
  const needed=!manual&&own.fleets.find(f=>miningFleetCanYield(settings,'worldBoss',f)&&!reasonFor(f,true));
  if(needed)snapshot.mineDemand=needed.buildingId;
  snapshot.reason='没有空闲且符合条件的舰队';
 }
 return snapshot;
}
export function worldBossQuote(state,player) {
 if(state.reason||!state.boss)return null;
 return {worldId:exactAutomationId(player.worldId),playerId:exactAutomationId(player.playerId??player.id),
  day:day(state.checkedAt),bossId:state.boss.bossId,grid:state.boss.gridIdx,count:state.count,cost:state.cost};
}

// 返航等待不读取 Boss、计数、基地或背包，也不结算占用。仍由原有返航核验释放舰队。
export async function readWorldBossReturn(client,player,ledger,fleetIds) {
 const worldId=exactAutomationId(player?.worldId), playerId=exactAutomationId(player?.playerId??player?.id);
 if(!worldId||!playerId)return {ready:false,reason:'角色或区服身份未同步'};
 const {fleets}=await read(client,'MyFleets');
 if(!Array.isArray(fleets))throw Error('舰队返航状态未同步');
 const scope={worldId,playerId,day:day(now(client))};
 const home=fleetIds.every(id=>{
  const matches=fleets.filter(f=>f.buildingId===id);
  const f=matches[0];
  return matches.length===1&&f.state===1&&f.curGridIdx===0&&(!f.treasureLootUid||f.treasureLootUid==='0')
   &&!f.chipWar?.rewardTs&&!f.autoFight?.isOn;
 });
 if(!home)return {...scope,ready:false};
 const records=readFleetPlanRecords(ledger,worldId,fleetIds);
 const ready=fleetIds.every(id=>!fleetRecordReason(records,id,worldId));
 if(ready&&fleetIds.includes('1远征船')&&pendingWorldBossPetAudit(client))
  return {...scope,ready:false,reason:'海兽养成仍待核验，已停止后续连战'};
 return {...scope,ready};
}

export async function runWorldBoss(client,config,player,{getSettings,ledger,enabled,report,manualQuote=null,readCityReserved,canRestore=enabled,autoRound=null}){
 const manual=manualQuote!==null, label=manual?'世界Boss手动挑战':'世界Boss每日首战';
 const continuation=autoRound?.index>0;
 if(!enabled())return;
 const settings=getSettings();
 if(!manual&&!settings?.worldBoss?.enabled)return;
 const rule=manual?null:worldBossFirstBattleRule(settings,now(client));
 if(rule?.reason){
  recordDispatchDemand(client,'worldBoss',[]);
  report({label,skipped:true,reason:rule.reason});
  return;
 }
 const worldId=exactAutomationId(player.worldId);
 const timeStillAllowed=second=>rule?.startAt==null||(second>=rule.startAt&&day(second)===day(rule.startAt));
 const inspect=async (preferences,ignoreLineupKeys=[],petSwap=null)=>readWorldBoss(client,config,player,preferences,ledger,
  {manual,continuation,ignoreLineupKeys,petSwap,cityReservedFleetIds:readCityReserved?await readCityReserved(preferences):null});
 const state=await inspect(settings);
 if(!timeStillAllowed(now(client))){
  recordDispatchDemand(client,'worldBoss',[]);
  report({label,skipped:true,reason:'挑战日期或时点已变化，等待下一次检查'});
  return state;
 }
 if(!manual&&!autoRound)recordDispatchDemand(client,'worldBoss',enabled()&&getSettings()===settings&&state.mineDemand?[state.mineDemand]:[]);
 reconcileBossFleets(ledger,state.fleets,worldId);
 const checkedDay=day(state.checkedAt);
 for(const [key,record] of Object.entries(ledger.keyRecords({kinds:['worldBoss','worldBossBatch'],details:{day:checkedDay},unconfirmedOnly:true}))) {
  const step=record.details;
  if(!record.confirmed&&['worldBoss','worldBossBatch'].includes(step?.kind)&&step.day===checkedDay&&
    key.startsWith('world-boss:'+worldId+':')&&state.count>(step.beforeCount??0))ledger.resolveKey(key,true);
 }
 if(state.reason){report({label,skipped:true,reason:state.reason});return state;}
 const matchesQuote=next=>{
  const quote=worldBossQuote(next,player);
  return quote&&Object.entries(quote).every(([key,value])=>manualQuote[key]===value);
 };
 const ids=autoRound?[autoRound.fleetId]:manual?(manualQuote.fleetIds??[manualQuote.fleetId]):[pickWorldBossFleet(state.fleets).buildingId];
 const viable=next=>ids.every(id=>next.fleets.some(f=>f.buildingId===id&&!f.reason))
  && (ids.length===1 || next.availableFuel>=next.cost*ids.length);
 if(manual&&(!matchesQuote(state)||!ids.length||new Set(ids).size!==ids.length||!viable(state)||
  (manualQuote.totalCost??manualQuote.cost)!==state.cost*ids.length)){
  report({label,skipped:true,reason:'Boss、费用、挑战计数或舰队状态已变化，请刷新后再确认'});return state;
 }
 if(autoRound&&(!viable(state)||!autoRound.matches(worldBossQuote(state,player)))){
  report({label,skipped:true,reason:'既定Boss、汽油、挑战计数或原出战舰队已变化'});return state;
 }
 const key=dispatchKey(worldId,state.checkedAt,manual||continuation?state.count:0);
 const playerId=exactAutomationId(player.playerId??player.id);
 const sameRole=()=>exactAutomationId(player.worldId)===worldId&&exactAutomationId(player.playerId??player.id)===playerId;
 const eligible=()=>{
  if(!enabled()||!sameRole()||settings!==getSettings())return false;
  const second=now(client);
  return day(second)===day(state.checkedAt) && timeStillAllowed(second);
 };
 reserveDispatch(client,'worldBoss',ids);
 const tickets=[];
 let lineupKeys=[], sent=false;
 try{
  if(autoRound)await autoRound.prepare(eligible);
  else lineupKeys=await prepareWorldBossLineups(client,config,player,{settings,ledger,fleetIds:ids,
   bindings:manual?(manualQuote.lineups??[]):[{buildingId:ids[0],presetId:rule.preset.id}],enabled:eligible,report,origin:manual?'手动':'挂机'});
  const petSwap=autoRound?.petSwap?.() ?? (lineupKeys.length
    ? Object.values(ledger.keyRecords({names:lineupKeys})).find(row=>row.details?.petSwap)?.details.petSwap : null);
  const fresh=await inspect(settings,lineupKeys,petSwap);
  if(!eligible()){report({label,skipped:true,reason:'账号、配置或挑战日期已变化，请刷新后重试'});return state;}
  if(fresh.reason||fresh.boss.bossId!==state.boss.bossId||fresh.boss.gridIdx!==state.boss.gridIdx||
    manual&&!matchesQuote(fresh)||autoRound&&(!autoRound.matches(worldBossQuote(fresh,player))||fresh.count!==state.count)||!viable(fresh)){
    report({label,skipped:true,reason:fresh.reason||'出征前Boss、费用或舰队状态已变化'});return fresh;
  }
  const detail={bossId:fresh.boss.bossId,grid:fresh.boss.gridIdx,day:day(state.checkedAt),beforeCount:state.count,sentAt:fresh.checkedAt,manual,playerId,active:true};
  const single=ids.length===1;
  if(autoRound)autoRound.recordAttempt(key,state.count);
  const ticket=ledger.reserve({worldBossPetrol:fresh.cost*ids.length},{},{},{uniqueKey:key,
   details:single?{...detail,kind:'worldBoss',buildingId:ids[0],...(autoRound&&{autoBatchId:autoRound.id})}:{...detail,kind:'worldBossBatch',buildingIds:ids}});
  tickets.push(ticket);
  const dispatchKeys={};
  for(const id of ids){
   const child=single?key:key+':fleet:'+id.replace('远征船','');
   dispatchKeys[id]=child;
   if(!single)tickets.push(ledger.reserve({},{},{},{uniqueKey:child,details:{...detail,kind:'worldBoss',buildingId:id,batchKey:key}}));
  }
  markWorldBossLineupsDispatched(ledger,lineupKeys,dispatchKeys);
  try{
   if(!eligible())throw Object.assign(new Error('出征前账号或配置已变化'),{notSent:true});
   autoRound?.markSending();
   sent=true;
   await client.request('ChallengeWorldBossRequest',{bossId:fresh.boss.bossId,fleetBuildingIds:ids},'OkResponse',8000,{beforeSend:eligible});
   const [counter,own]=await Promise.all([read(client,'CounterInfo'),read(client,'MyFleets')]);
   if(!sameRole())throw Error('区服角色已变化，派遣等待回读');
   const confirmed=dailyCount(counter.counters,now(client))>state.count||own.fleets?.some(fleet=>ids.includes(fleet.buildingId)&&([2,3].includes(fleet.state))&&(fleet.targetGridIdx===fresh.boss.gridIdx||fleet.curGridIdx===fresh.boss.gridIdx));
   if(!confirmed)throw Error('挑战请求已发送，每日计数或舰队目标尚未确认');
   for(const item of tickets)ledger.confirm(item);
   reconcileBossFleets(ledger,own.fleets,worldId);report({label:label+' · '+ids.join('、'),ok:true,status:'confirmed',reason:'服务器已确认派遣，战果和奖励待后续核对'});
   autoRound?.accepted();
  }catch(error){
   const rejected=error.prompt&&error.request==='ChallengeWorldBossRequest';
   if(error.notSent||rejected)sent=false;
   report({label,ok:false,status:error.notSent?'skipped':rejected?'rejected':'unknown',error:error.message});
  }
  return fresh;
 }finally{
  try{
   if(!sent){
    for(const ticket of tickets)ledger.cancel(ticket);
    autoRound?.canceled();
    markWorldBossLineupsCancelled(ledger,lineupKeys);
    if(lineupKeys.length)await recoverWorldBossLineups(client,player,ledger,{enabled:()=>canRestore()&&sameRole(),report});
   }
  }finally{reserveDispatch(client,'worldBoss',[]);}
 }
}
export async function claimWorldBossDamage(client,config,{player,enabled,ledger,report}){
 const label='世界Boss伤害达标奖励',state=(await read(client,'WorldBossInfo')).info;
 if(!state||!integer(state.bossId)||state.bossId===0){report({label,skipped:true,reason:'当前没有开放的世界Boss'});return;}
 if(!integer(state.bestDamage)||!integer(state.gotRewardLevel))throw Error('世界Boss伤害及已领档位未确认');
 const season=Math.floor(Number(exactAutomationId(player.worldId))/1e6)%1000;
 const tiers=config?.tables?.WorldBossDamageRewardCfg?.data?.filter(r=>r.season===season&&r.bossId===state.bossId&&r.damage<=state.bestDamage&&r.level>state.gotRewardLevel)??[];
 if(!tiers.length){report({label,skipped:true,reason:'最高伤害 '+state.bestDamage+'，已领至第 '+state.gotRewardLevel+' 档'});return;}
 const target=Math.max(...tiers.map(r=>r.level)),today=day(now(client));
 await claimOnce(client,{ledger,key:'world-boss-damage:'+today+':'+state.bossId+':'+target,title:label,request:'WorldBossGetDamageRewardRequest',enabled:()=>enabled()&&day(now(client))===today,report,verify:async r=>{
  const after=(await read(client,'WorldBossInfo')).info;return r.reward?.asset?.some(a=>Number(a.num)>0)&&after?.bossId===state.bossId&&after.gotRewardLevel>=target;
 }});
}
