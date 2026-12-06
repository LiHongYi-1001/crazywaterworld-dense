import { limitOrUnlimited } from './configured-limits.mjs';
import { planMineCombat, reconcileMineCombat, executeMineCombat, mineChaseWindow, mineMiningWindow, mineOccupyWindow, mineBudgetAllows, mineReturns, finishMineReturn, mineRoleName, mineMatchesFleet, watchMineCombat } from './chip-mine-combat.mjs';
import {loadMapAsset} from './world.mjs';
import {cityPetrolCost} from './city-war.mjs';
import {mapPosition} from './world-map-geometry.mjs';
import {read,table,clock,dayOf,natural,positive,moduleOpen,moduleUnlockLevel,waiting,waitingForOpening,digest} from './activity-actions.mjs';
import {exactAutomationId} from './automation-policy.mjs';
import {fleetAtHome, limitedBossDeparture} from './fleet-settlement.mjs';
import {fleetRecordReason,readFleetPlanRecords,readFleetOccupancyRecords,dispatchReservationReason,reserveDispatch,higherDispatchDemand,dispatchLabels,miningFleetCanYield,recordDispatchDemand} from './fleet-availability.mjs';
import {pendingPetrol} from './dispatch-preview.mjs';
import {limitedBossEventName} from './activity-directory.mjs';
import { gameplayOpenDay, seasonOf, worldOpenDays } from './reward-calendar.mjs';
import { mergeDispatchReason, readMergeDispatchPlan } from './world-strategy.mjs';
import { mineObservedFleets, mineSlotReservations, sailingToMine, validateMineSlots } from './chip-mine-slots.mjs';

const actorOf=p=>[exactAutomationId(p.worldId),exactAutomationId(p.playerId)];
const atTarget=(f,grid)=>f&&((f.state===2&&f.targetGridIdx===grid)||([1,3,5].includes(f.state)&&f.curGridIdx===grid));
function assertActor(player,actor){if(actor.some(v=>!v)||actor.join(':')!==actorOf(player).join(':'))throw Error('世界任务角色身份未确认或已变化');}
function count(value,label){if(!natural(value))throw Error(label+'未确认');return value;}
async function fleetStock(client,config,player,settings,ledger,group,manual=false){
 const actor=actorOf(player);assertActor(player,actor);
 const [own,water,bag]=await Promise.all(['MyFleets','OnWater','AllItem'].map(n=>read(client,n)));
 assertActor(player,actor);
 if(![own.fleets,water.building,bag.items].every(Array.isArray))throw Error('舰队、编队或库存未完整返回');
 const fuel=bag.items.filter(r=>r.itemId==='汽油').reduce((n,r)=>n+count(r.num,'汽油数量'),0);count(fuel,'汽油总量');
 const p = settings[group], fleetIds=own.fleets.map(f=>f.buildingId), records = group === 'chipMine'
   ? readFleetPlanRecords(ledger, actor[0], fleetIds) : readFleetOccupancyRecords(ledger, actor[0], fleetIds);
 const fleets = own.fleets.map(f => {
  const formed = water.building.some(b => b.buildingId === f.buildingId && b.level > 0 &&
    b.fleet?.formation?.heroPositions?.some(h => h.heroId));
  const reasonFor = (afterMine=false) => (!manual && !p.fleetIds.includes(f.buildingId) ? '未选择此舰队' : '') ||
    fleetRecordReason(records, f.buildingId, actor[0], { ignoreMineReturn:group==='chipMine',ignoreConfirmedMining:afterMine }) ||
    dispatchReservationReason(client, settings, group, f.buildingId) ||
    (!afterMine && (!fleetAtHome(f) || (group === 'chipMine' && positive(f.targetGridIdx))) ? '舰队已有在途或驻守任务' :
      !positive(f.maxDura) || !positive(f.durability) || f.durability < f.maxDura * p.minDurabilityPercent / 100
        ? '耐久不足或未同步' : !formed ? '缺少已确认编队' : '');
  const canYieldFromMine = group==='limitedBoss' && miningFleetCanYield(settings,group,f) && !reasonFor(true);
  return { ...f, formed, reason:reasonFor(), canYieldFromMine };
 });
 return{actor,world:actor[0],fuel,fleets,time:clock(client)};
}
function settle(ledger,state,kind){
 for(const[key,r]of Object.entries(ledger.keyRecords({kinds:[kind]}))){
  const d=r.details;if(d?.kind!==kind||d.world!==state.world||d.player!==state.actor[1]||d.active===false)continue;
  const f=state.fleets.find(f=>f.buildingId===d.buildingId);if(!f)continue;
  if(atTarget(f,d.grid)){ledger.resolveKey(key,true,{...(kind==='limitedBoss'?limitedBossDeparture(f,d):d),observed:true});}
  else if(r.confirmed&&d.observed&&fleetAtHome(f))ledger.updateKeyDetails(key,{...d,active:false});
 }
}
function fuelNotes(state,p,ledger,counter){
 const notes=[];if(!p.enabled)notes.push('本模块未启用');
 const used=ledger.snapshot({includeFactoryTasks:false}).counters;
 if(!limitOrUnlimited(p.dailyDispatchLimit)||(used[counter+'Dispatches']??0)>=limitOrUnlimited(p.dailyDispatchLimit))notes.push('今日派遣次数已达上限或上限为0');
 if(!limitOrUnlimited(p.dailyPetrolLimit)||(used[counter+'Petrol']??0)+state.cost>limitOrUnlimited(p.dailyPetrolLimit))notes.push('今日汽油预算不足或预算为0');
 if(state.fuel-pendingPetrol(ledger)-state.cost<p.petrolReserve)notes.push('汽油低于保留量，包含其他任务未决占用');
 return notes;
}
function mineOpening(config, player, time) {
 const season = seasonOf(player);
 if (!moduleOpen(config, player, '世界')) return { reason:'世界玩法尚未开放' };
 if (!season || !exactAutomationId(player?.playerId)) return { reason:'硅矿区服或角色未确认' };
 const rule = table(config, 'GameplayOpenCfg').find(row => row.gameplay === '芯片');
 if (!Array.isArray(rule?.openDays) || !rule.openDays.length || !rule.openDays.every(natural)) return { reason:'硅矿开放规则未同步' };
 const opensOn = gameplayOpenDay(config, player, '芯片');
 if (!opensOn) return { reason:'第 ' + season + ' 赛季尚未开放硅矿', unavailable:true };
 const day = worldOpenDays(player, time);
 if (day === null) return { reason:'硅矿开服天数未确认' };
 if (day < opensOn) return { reason:'硅矿在本赛季第 ' + opensOn + ' 天开放', unavailable:true,
   opensAt:(dayOf(time) + opensOn - day) * 86400 - 28800 };
 return { reason:'' };
}
export function mineOpeningReason(config, player, time) {
 return mineOpening(config, player, time).reason;
}

function mineRewardValid(reward, now) {
 return natural(reward?.myRewardTimes) && natural(reward.maxRewardTimes) &&
   positive(reward.rewardResetTime) && reward.rewardResetTime > now;
}

export function readOwnMineSlots(positions, player) {
 const own = new Map(), repeated = new Set(), name = mineRoleName(player.nickname);
 const guildId = exactAutomationId(player.guildId), guild = guildId && Number(BigInt(guildId) % 1000n);
 for (const pos of positions) {
  const row = pos.player, id = row.fleetId;
  if (!id) continue;
  if (own.has(id)) repeated.add(id);
  const slotName = mineRoleName(row.nickname);
  if ((name && row.nickname != null && name !== slotName) || (guild && row.guildIdx != null && row.guildIdx !== guild)) repeated.add(id);
  own.set(id, pos);
 }
 for (const id of repeated) own.delete(id);
 return own;
}

export async function readChipMine(client,config,player,settings,ledger,{mapLoader=loadMapAsset,manual}={}){
 const time = clock(client), actor = actorOf(player), world = actor[0];
 const blocked = reason => ({ actor, world, time, reason, fleets: [], mines: [], actions: [], notes: [reason] });
 const opening = mineOpening(config, player, time);
 if (opening.reason) return { ...blocked(opening.reason), ...opening };
 const retreatOnly = manual?.action === 'recall' || !manual&&!mineMiningWindow(settings.chipMine,time).open;
 const mergePlan = retreatOnly ? null : await readMergeDispatchPlan(client);
 const mergeReason = mergeDispatchReason(mergePlan, clock(client));
 if (mergeReason && !retreatOnly) return blocked(mergeReason);
 const who = exactAutomationId(player.guildId), p = settings.chipMine;
 const fleetsForRecall = async () => {
  const own = await read(client,'MyFleets');
  if (!Array.isArray(own?.fleets)) throw Error('本人舰队状态未完整返回');
  assertActor(player,actor);
  return { actor,world,time:clock(client),fleets:own.fleets,retreatOnly:true };
 };
 const [state, list, shared] = await Promise.all([
  retreatOnly ? fleetsForRecall() : fleetStock(client,config,player,settings,ledger,'chipMine',!!manual),
  read(client,'ChipMineList'), retreatOnly ? null : read(client,'ChipMineReward'),
 ]);
 state.mergePlan = mergePlan;
 state.cost=table(config,'WorldParamCfg').find(r=>r.paramName==='采集硅矿消耗汽油')?.paramValue;if(!retreatOnly&&!positive(state.cost))throw Error('硅矿派遣消耗未确认');
 if(!Array.isArray(list?.chipMines)||list.chipMines.some(mine => !positive(mine?.gridId)) ||
     new Set(list.chipMines.map(mine => mine.gridId)).size !== list.chipMines.length) return blocked('矿区列表未完整同步');
 const reward = shared?.rewardInfo;
 if (!retreatOnly&&!mineRewardValid(reward, clock(client))) return blocked('服务器硅矿奖励周期或剩余次数未同步');
 state.reward = retreatOnly ? null : { ...reward };
 state.fightTimes = null;
 state.maxFightTimes = null;
 const notes=retreatOnly?[]:fuelNotes(state,p,ledger,'chipMine'),actions=[],mines=[];
 const records=ledger.keyRecords({kinds:['chipMine','chipMineCombat','chipMineRecall']}), returns = mineReturns(records, state.world, state.actor[1]);
 const mineList = new Map(list.chipMines.map(mine => [String(mine.gridId), mine]));
 const inherited = p.fleetIds.some(id => (p.fleetMineQuality?.[id] ?? 'inherit') === 'inherit');
 const targetGrids = new Set(manual ? [String(manual.grid)] : !retreatOnly&&inherited ? p.gridIds : []);
 for (const mine of [...mineList.values()].sort((a, b) => a.gridId - b.gridId)) {
  if (!manual && !retreatOnly && p.fleetIds.some(id => mineMatchesFleet(mine, p, id))) targetGrids.add(String(mine.gridId));
 }
 const mineGrids = new Set([...targetGrids, ...returns.map(([, row]) => String(row.details.grid))]);
 for (const fleet of state.fleets) {
  if (positive(fleet.chipWar?.rewardTs) && positive(fleet.curGridIdx))
   mineGrids.add(String(fleet.curGridIdx));
 }
 let fightCounterComplete = true;
 for (const grid of mineGrids) {
  const mine = mineList.get(grid);
  if (!mine) { if (p.gridIds.includes(grid)) notes.push('矿区 '+grid+' 当前未出现'); continue; }
  const personal = mine.color === 3;
  const detail = await read(client,'ChipMine',{gridId:mine.gridId});
  if (!retreatOnly) {
   if (!mineRewardValid(detail?.rewardInfo, clock(client)) || detail.rewardInfo.rewardResetTime !== reward.rewardResetTime)
    return blocked('硅矿奖励周期在读取期间已变化，等待重新核对');
   state.reward.myRewardTimes = Math.max(state.reward.myRewardTimes, detail.rewardInfo.myRewardTimes);
   state.reward.maxRewardTimes = Math.min(state.reward.maxRewardTimes, detail.rewardInfo.maxRewardTimes);
  }
  if (natural(detail.fightTimes) && natural(detail.maxFightTimes)) {
   state.fightTimes = Math.max(state.fightTimes ?? 0, detail.fightTimes);
   state.maxFightTimes = Math.min(state.maxFightTimes ?? detail.maxFightTimes, detail.maxFightTimes);
  } else fightCounterComplete = false;
  const slots = validateMineSlots(detail, personal, mine);
  if (slots.reason) return blocked('矿区 '+grid+' · '+slots.reason);
  if (!slots.occupancyComplete) fightCounterComplete = false;
  mines.push({ ...mine, ...detail, ...slots, ownSlots: readOwnMineSlots(slots.occupiedPositions, player) });
 }
 assertActor(player, actor);
 if (exactAutomationId(player.guildId) !== who) return blocked('读取矿区时联盟身份已变化');
 if (!retreatOnly&&clock(client) >= state.reward.rewardResetTime) return blocked('硅矿奖励周期已结束，等待重新读取');
 if (!fightCounterComplete) state.maxFightTimes = null;
 state.slotReservations = mineSlotReservations(records, { world, playerId:actor[1], fleets:state.fleets,
  observedFleets:mineObservedFleets(mines) });
 if (manual) return planManualMineAction({ ...state, mines, mineList }, p, records, returns, ledger, settings, client, manual, config, player, mapLoader);
 const inMiningWindow = mineMiningWindow(p,clock(client)).open;
 if (!inMiningWindow) notes.unshift('不在硅矿时段，只撤回已确认的本人采矿舰队');
 const release = [];
 if (state.reward&&state.reward.myRewardTimes >= state.reward.maxRewardTimes) notes.push('已达服务器本周期硅矿奖励上限');
 for (const mine of mines) {
  const grid = String(mine.gridId);
  for (const [id, pos] of mine.ownSlots) {
   const pending = returns.some(([, row]) => row.details.buildingId === id);
   const candidate = state.fleets.filter(f => f.buildingId === id);
   const own = candidate[0];
   if (candidate.length !== 1 || pending || own?.curGridIdx !== mine.gridId || !positive(own.chipWar?.rewardTs)) continue;
   const higher = p.recallForPriority && higherDispatchDemand(client,settings,'chipMine',id);
   if ((!inMiningWindow || higher) && [1,5].includes(own.state)) {
    const label = id + (!inMiningWindow ? ' 硅矿时段已结束，撤回' : ' 让位给' + dispatchLabels[higher] + '，撤回硅矿');
    release.push({kind:'chipMineRecall',label,grid:mine.gridId,index:pos.index,buildingId:id,rewardTs:own.chipWar.rewardTs,
      releaseMiningWindow:!inMiningWindow, ...(inMiningWindow&&higher ? { priorityDemand:higher } : {}),costs:[]});
    continue;
   }
   if (!inMiningWindow || !p.recall) continue;
   const mode = p.fleetReturnModes?.[id] ?? 'inherit';
   if (!p.fleetIds.includes(id) ||
       !positive(pos.player.rewardTimes) || !['inherit', 'afterReward'].includes(mode) ||
       (mode === 'inherit' && pos.player.rewardTimes < p.recallAfterRewards)) continue;
   if (own?.curGridIdx === mine.gridId && (mode === 'inherit' || [1, 5].includes(own.state)) && positive(own.chipWar?.rewardTs) &&
       !dispatchReservationReason(client, settings, 'chipMine', id))
     actions.push({kind:'chipMineRecall',label:id+' 采矿已达目标，撤回',grid:mine.gridId,index:pos.index,buildingId:id,rewardTs:own.chipWar.rewardTs,costs:[]});
  }
  if (!inMiningWindow) continue;
  if (!targetGrids.has(grid) || !p.enabled || state.reward.myRewardTimes >= state.reward.maxRewardTimes) continue;
  if(mine.color<p.minQuality){notes.push('矿区 '+grid+' 品质低于门槛');continue;}
  if (mine.vacancyReason) { notes.push('矿区 '+grid+' · '+mine.vacancyReason); continue; }
  const empty=mine.slotIndexes.find(i=>i!==null && !mine.occupiedPositions.some(r=>r.index===i) &&
    !state.slotReservations.some(row => row.grid === mine.gridId && row.index === i));
  if(empty===undefined){notes.push('矿区 '+grid+(p.occupy||p.chase?' 空位已满，按独立矿战授权另行核对候选':' 已满；当前只采空矿，不抢占'));continue;}
  const fleet=state.fleets.find(f=>!f.reason && mineMatchesFleet(mine,p,f.buildingId) && !actions.some(row => row.buildingId === f.buildingId) &&
    !returns.some(([, row])=>row.details.buildingId===f.buildingId));if(!fleet){notes.push('没有空闲且符合矿级与矿区设置的舰队');continue;}
  if (p.enabled && mineBudgetAllows(state, p, ledger))
    actions.push({kind:'chipMine',label:fleet.buildingId+' → 矿区 '+grid+' 空位 '+(mine.slotIndexes.indexOf(empty)+1),grid:mine.gridId,index:empty,buildingId:fleet.buildingId,costs:[{id:'汽油',num:state.cost}]});
  else if (p.enabled && returns.some(([, row]) => row.details.intent)) notes.push('剩余用油或派遣次数已预留给返航舰队');
 }
 if (retreatOnly || !inMiningWindow || release.length) return {...state,mines,mineList,actions:release,notes};
 if (!list.chipMines.length) notes.push('当前没有服务器已同步的矿区');
 else if (p.enabled && !targetGrids.size) notes.push('没有符合逐队矿级设置的矿区');
 const combat = await planMineCombat(client, config, player, settings, ledger,
  { ...state, mines, targetMines: mines.filter(mine => mine.occupancyComplete && targetGrids.has(String(mine.gridId))) }, { mapLoader });
  notes.unshift(...combat.notes);
 const named=(p.attackPlayerNames?.length??0)>0;
 actions.unshift(...combat.actions.filter(action => action.chase || action.intent || named));
 if(!named)actions.push(...combat.actions.filter(action => !action.chase && !action.intent));
 if (returns.length) notes.push('有撤回任务待核对。追踪返航期间保留目标、用油和次数。');
 if(Object.values(records).some(r=>r.details?.kind==='chipMineCombat'&&r.details.world===state.world&&r.details.player===state.actor[1]&&r.details.active!==false&&!['won','lost'].includes(r.details.outcome))){notes.push('前次矿战战果待唯一身份战报核实');actions.length=0;}
 if(Object.values(records).some(r=>!r.confirmed&&!r.expired&&r.details?.kind==='chipMine'&&r.details.world===state.world&&r.details.player===state.actor[1])){notes.push('前次采矿派遣待核实');actions.length=0;}
 return{...state,mines,mineList,actions,notes};
}

async function planManualMineAction(state, policy, records, returns, ledger, settings, client, target, config, player, mapLoader) {
  const { world, actor, fleets, mines } = state;
  const stop = reason => ({ ...state, reason, actions: [], notes: [reason] });
  const mine = mines.find(row => row.gridId === target.grid);
  if (!mine) return stop('这个矿区已变化，请刷新');
  if (target.action === 'recall') {
    const own = mine.ownSlots.get(target.fleetId);
    const matching = fleets.filter(fleet => fleet.buildingId === target.fleetId);
    const fleet = matching[0];
    if (matching.length !== 1 || !own || fleet.curGridIdx !== target.grid || ![1, 5].includes(fleet.state) || !positive(fleet.chipWar?.rewardTs))
      return stop('本人舰队和矿位未能相互确认');
    if (returns.some(([, row]) => row.details.buildingId === fleet.buildingId)) return stop('该队已有待核对的撤回');
    return { ...state, notes: [], actions: [{ kind: 'chipMineRecall', buildingId: fleet.buildingId, grid: mine.gridId,
      index: own.index, rewardTs: fleet.chipWar.rewardTs, costs: [], label: fleet.buildingId + ' 撤回硅矿舰队' }] };
  }
  if (!mineMiningWindow(policy,clock(client)).open) return stop('当前不在硅矿时段');
  if (Object.values(records).some(row => !row.confirmed && !row.expired && row.details?.world === world && row.details.player === actor[1] &&
    ['chipMine', 'chipMineCombat', 'chipMineRecall'].includes(row.details.kind))) return stop('前次硅矿操作待核实');
  if (Object.values(records).some(row => !row.expired && row.details?.world === world && row.details.player === actor[1] &&
    row.details.kind === 'chipMineCombat' && row.details.active !== false && !['won','lost'].includes(row.details.outcome)))
    return stop('前次矿战战果待战报确认');
  if (target.action === 'occupy') {
    const slot = mine.occupiedPositions.find(row => row.index === target.index);
    if (mine.color < 4 || !mine.occupancyComplete || !slot?.player || slot.player.fleetId)
      return stop('不是已确认的公共矿对手槽位');
    if (target.displayIndex != null && slot.displayIndex !== target.displayIndex) return stop('目标槽位已变化，请刷新');
    const combat = await planMineCombat(client,config,player,settings,ledger,
      { ...state, targetMines:[mine] }, { mapLoader, manual:target });
    return { ...state, actions:combat.actions, notes:combat.notes.length ? combat.notes :
      combat.actions.length ? [] : ['目标身份、保护名单或舰队条件未通过核对'] };
  }
  if (mine.vacancyReason) return stop(mine.vacancyReason);
  const displayIndex = mine.slotIndexes.indexOf(target.index);
  if (displayIndex < 0 || (target.displayIndex != null && target.displayIndex !== displayIndex)
      || mine.occupiedPositions.some(row => row.index === target.index))
    return stop('当前矿位已被占用或索引待同步');
  if (state.slotReservations.some(row => row.grid === mine.gridId && row.index === target.index))
    return stop('该矿位已预留，请重新选择');
  if (!mineBudgetAllows(state, policy, ledger)) {
    if (state.reward.myRewardTimes >= state.reward.maxRewardTimes) return stop('已达本周期奖励上限');
    const notes = fuelNotes(state, { ...policy, enabled: true }, ledger, 'chipMine');
    return stop(notes.join('、') || '汽油或次数已预留给待返航舰队');
  }
  const actions = fleets.filter(fleet => !fleet.reason && /^[1-9]\d*远征船$/.test(fleet.buildingId) &&
    fleets.filter(row => row.buildingId === fleet.buildingId).length === 1 &&
    !returns.some(([, row]) => row.details.buildingId === fleet.buildingId && (!row.confirmed || row.details.intent))).map(fleet => ({
    kind: 'chipMine', buildingId: fleet.buildingId, grid: target.grid, index: target.index, displayIndex,
    costs: [{ id: '汽油', num: state.cost }], label: fleet.buildingId + ' 派遣硅矿采集',
  }));
  return { ...state, actions, notes: actions.length ? [] : ['没有空闲且满足耐久和编队要求的舰队'] };
}
function hp(value){try{const v=typeof value==='object'?value.toString():String(value);return /^\d+$/.test(v)?BigInt(v):null;}catch{return null;}}

function limitedBossReturnRoute(fleet, departure) {
  if (!positive(departure.moveStartTs) || !positive(fleet.moveStartTs) || fleet.moveStartTs <= departure.moveStartTs
    || fleet.moveEndTs <= fleet.moveStartTs
    || fleet.startGridIdx !== departure.grid || fleet.targetGridIdx === departure.grid) return false;
  if (positive(departure.startCityId) && positive(fleet.targetCityId) && fleet.targetCityId !== departure.startCityId) return false;
  if (positive(departure.startGridIdx) && positive(fleet.targetGridIdx)) return fleet.targetGridIdx === departure.startGridIdx;
  return positive(departure.startCityId) && fleet.targetCityId === departure.startCityId;
}

async function planLimitedBossSpeed(client, config, state, settings, ledger, notes, actions) {
  const p = settings.limitedBoss, { boss, open, time } = state;
  if (!p.enabled || !p.speed && !p.tailSpeed && !p.returnSpeedUp) return;
  const left = hp(boss?.leftHp), max = hp(boss?.maxHp);
  const outboundOpen = positive(boss?.todayStartTs) && positive(boss?.todayEndTs) && time >= boss.todayStartTs && time < boss.todayEndTs
    && positive(open.activityStartTs) && time >= open.activityStartTs && time < open.activityEndTs && left > 0n && max >= left;
  const tail = outboundOpen && p.tailSpeed && left * 100n <= max * BigInt(p.lastHpPercent);
  const ordinary = outboundOpen && p.speed && time >= boss.todayStartTs + p.speedAfterMinutes * 60;
  const departures = Object.values(ledger.keyRecords({kinds:['limitedBoss'],confirmedOnly:true,
    details:{world:state.world,player:state.actor[1]}})).filter(r => r.confirmed && !r.expired && r.details?.kind === 'limitedBoss'
    && r.details.world === state.world && r.details.player === state.actor[1] && r.details.active !== false).map(r => r.details);
  let candidate;
  for (const fleet of state.fleets) {
    if (!p.fleetIds.includes(fleet.buildingId) || fleet.state !== 2 || !positive(fleet.moveEndTs) || fleet.moveEndTs <= time
      || fleet.treasureLootUid > 0 || fleet.chipWar?.rewardTs || fleet.owner && exactAutomationId(fleet.owner.playerId) !== state.actor[1]) continue;
    const matches = departures.filter(row => row.buildingId === fleet.buildingId);
    if (matches.length !== 1) continue;
    const [departure] = matches;
    const returning = p.returnSpeedUp && positive(departure.expected?.start) && limitedBossReturnRoute(fleet, departure);
    const outbound = (tail || ordinary) && departure.grid === boss.gridIdx && fleet.targetGridIdx === boss.gridIdx
      && (!departure.expected?.start || departure.expected.start === boss.todayStartTs)
      && (!departure.moveStartTs || departure.moveStartTs === fleet.moveStartTs);
    if (!returning && !outbound) continue;
    const targetSeconds = returning ? p.returnTargetSeconds : p.speedTargetSeconds;
    if (!natural(targetSeconds) || fleet.moveEndTs - time <= targetSeconds) {
      notes.push(fleet.buildingId + (returning ? '回程' : '去程') + '剩余时间已达到保留秒数');
      continue;
    }
    candidate = { fleet, returning, departure, targetSeconds };
    break;
  }
  if (!candidate) return;
  const price = table(config, 'WorldParamCfg').find(row => row.paramName === '行军加速消耗')?.paramValue;
  if (!settings.resources.allowDiamonds || !limitOrUnlimited(p.speedDailyLimit) || !limitOrUnlimited(p.dailyDiamondBudget) || !positive(price)) {
    notes.push('行军加速未获得钻石授权、限额为0或价格未确认');
    return;
  }
  const wallet = await read(client, 'AllResource'), ruby = wallet.list?.find(row => row.res === 4)?.amount;
  const used = ledger.snapshot().counters, pending = ledger.pendingCounters();
  if (!natural(ruby) || ruby - (pending.diamonds ?? 0) - price < settings.resources.diamondThreshold
    || (used.limitedBossSpeed ?? 0) >= limitOrUnlimited(p.speedDailyLimit) || (used.limitedBossDiamonds ?? 0) + price > limitOrUnlimited(p.dailyDiamondBudget)
    || (used.diamonds ?? 0) + price > limitOrUnlimited(settings.resources.diamondDailyLimit)) {
    notes.push('行军加速余额保留或全局/专项日限不足');
    return;
  }
  const { fleet, returning, departure, targetSeconds } = candidate;
  const direction = returning ? '回程加速' : tail ? '尾刀去程加速' : '去程加速';
  actions.unshift({ kind:'limitedBossSpeed', label: fleet.buildingId + ' 入侵首领' + direction, buildingId:fleet.buildingId,
    grid:fleet.targetGridIdx, start:returning ? departure.expected.start : boss.todayStartTs, returning,
    moveStartTs:fleet.moveStartTs, beforeEnd:fleet.moveEndTs, targetSeconds,
    ...(returning ? { fromGrid:departure.grid, targetCityId:fleet.targetCityId || departure.startCityId } : {}),
    diamonds:price, rubyAfter:ruby-price, costs:[{id:'RUBY',num:price}] });
}

function limitedBossSpeedObserved(fleet, action, time) {
  if (!fleet) return false;
  if (fleet.state === 2) return fleet.targetGridIdx === action.grid && natural(fleet.moveEndTs) && fleet.moveEndTs < action.beforeEnd
    && (!positive(action.moveStartTs) || fleet.moveStartTs === action.moveStartTs && fleet.moveEndTs >= action.moveStartTs)
    && (!action.returning || fleet.startGridIdx === action.fromGrid && (!fleet.targetCityId || fleet.targetCityId === action.targetCityId));
  if (!action.returning) return [3,5].includes(fleet.state) && fleet.curGridIdx === action.grid;
  return positive(action.targetCityId) && fleetAtHome(fleet) && fleet.cityId === action.targetCityId && time < action.beforeEnd;
}
const bossDebitEvidence = '行军状态与钻石余额回读';
const bossSpeedEvidence = '入侵首领行军加速已生效';

export async function readLimitedBoss(client,config,player,settings,ledger,{mapLoader=loadMapAsset}={}){
 if(!moduleOpen(config,player,'尾刀BOSS')){
  const level = moduleUnlockLevel(config, '尾刀BOSS');
  throw Error(positive(level) && positive(player?.level) ? '限时入侵首领尚未开放' : '限时入侵首领开放条件未确认');
 }
 const state=await fleetStock(client,config,player,settings,ledger,'limitedBoss'),p=settings.limitedBoss;
 state.cost=table(config,'WorldParamCfg').find(r=>r.paramName==='尾刀BOSS消耗汽油')?.paramValue;if(!positive(state.cost))throw Error('限时入侵首领派遣消耗未确认');
 // 保留64位血量，不经过浮点归一化。
 const open=await client.request('LimitedBossOpenRequest',{},'LimitedBossOpenResponse'),info=await client.request('LimitedBossInfoRequest',{},'LimitedBossInfoResponse'),boss=info.bossInfo;
 const notes=fuelNotes(state,p,ledger,'limitedBoss'),actions=[];state.open=open;state.boss=boss;
 const activityName=state.activityName=limitedBossEventName(config,open)||'限时入侵首领';
 const {activityStartTs, activityEndTs} = open;
 const knownWindow = positive(activityStartTs) && positive(activityEndTs) && activityStartTs < activityEndTs;
 const outsideWindow = knownWindow && (state.time < activityStartTs || state.time >= activityEndTs);
 if (outsideWindow || (activityStartTs === 0 && activityEndTs === 0)) {
  state.unavailable = '当前不在' + activityName + '活动期';
  notes.push(state.unavailable);
 } else if (!knownWindow) notes.push(activityName + '活动时段未确认');
 if(!boss||!positive(boss.bossId)||!positive(boss.gridIdx)||!positive(boss.todayStartTs)||!positive(boss.todayEndTs)||boss.todayStartTs>=boss.todayEndTs)notes.push('本场首领时间和目标未确认');
 const troops=open.rewardInfo?.myTroopsNum,got=open.rewardInfo?.myGotRewardLevel;if(!natural(troops)||!natural(got))notes.push('本期参与或领奖次数未确认');
 if(boss){
  if(state.time<boss.todayStartTs)notes.push('本场尚未开战，只允许独立预部署和采矿召回，不提前攻打BOSS');
  if(state.time<boss.todayStartTs-p.deployBeforeMinutes*60||state.time>=boss.todayEndTs)notes.push('尚未进入预部署时段或本场已结束');
  const left=hp(boss.leftHp),max=hp(boss.maxHp);if(left===null||max===null||max<=0n||left<=0n||left>max)notes.push('首领剩余血量未确认或已经结束');
  if(p.mode==='lastStrike'&&(state.time<boss.todayStartTs||left===null||max===null||left*100n>max*BigInt(p.lastHpPercent)))notes.push('未达到尾刀血量条件；不保证最终一击');
 }
 if(p.mode==='achievement'&&troops>=p.targetParticipations)notes.push('本期参与次数已达目标');
 const rewardRows=table(config,'LimitedBossChallengeRewardCfg'),season=Math.floor(Number(state.world)/1e6)%1000,tierSeason=Math.max(...rewardRows.filter(r=>r.season<=season).map(r=>r.season));
 const tiers=rewardRows.filter(r=>r.season===tierSeason&&r.challengeTimes<=troops&&r.challengeTimes>got);
 if(p.claimRewards&&tiers.length)actions.push({kind:'limitedBossClaim',label:'领取'+activityName+'参与奖励',target:Math.max(...tiers.map(r=>r.challengeTimes)),costs:[]});
 const sceneRecords=Object.values(ledger.keyRecords({kinds:['limitedBoss'],details:{world:state.world,player:state.actor[1]}}))
  .filter(r=>!r.expired&&r.details?.kind==='limitedBoss'&&r.details.world===state.world&&r.details.player===state.actor[1]&&r.details.expected?.start===boss?.todayStartTs);
 if(p.mode==='repeat'&&(!limitOrUnlimited(p.perSceneLimit)||!limitOrUnlimited(p.perFleetSceneLimit)||sceneRecords.length>=limitOrUnlimited(p.perSceneLimit)))notes.push('本场反复派遣上限为0或已耗尽');
 const unused=f=>p.mode==='repeat'?sceneRecords.filter(r=>r.details.buildingId===f.buildingId).length<limitOrUnlimited(p.perFleetSceneLimit):!ledger.hasKey('limited-boss:'+state.world+':'+state.actor[1]+':'+boss?.todayStartTs+':'+digest(f.buildingId));
 const fleet=state.fleets.find(f=>!f.reason&&unused(f));
 if(!fleet&&!notes.length)state.mineDemand=state.fleets.find(f=>f.canYieldFromMine&&unused(f))?.buildingId;
 if(!fleet)notes.push('所选舰队忙碌、被预留或本场已派遣');
 if(!notes.length&&fleet)actions.push({kind:'limitedBoss',label:fleet.buildingId+' → '+activityName,buildingId:fleet.buildingId,grid:boss.gridIdx,bossId:boss.bossId,start:boss.todayStartTs,costs:[{id:'汽油',num:state.cost}]});
 if(p.predeploy&&boss&&state.time>=open.activityStartTs&&state.time<open.activityEndTs&&state.time>=boss.todayStartTs-p.deployBeforeMinutes*60&&state.time<boss.todayStartTs){
  const guild=exactAutomationId(player.guildId),guildIdx=guild?Number(BigInt(guild)%1000n):0,scenario=player.scenarioId||1;
  if(!guildIdx)notes.push('无法确认本盟身份，不预部署到城市');
  else{const map=await mapLoader(scenario,config?.resources),world=await read(client,'WorldInfo',{screenCenter:{x:0,y:0}}),point=mapPosition(map,boss.gridIdx);if(!point||!Array.isArray(world.cities))throw Error('入侵首领预部署地图或城市归属未完整返回');
   const home=table(config,scenario+'_CityCfg').find(c=>c.guildIndex===guildIdx),cities=world.cities.filter(c=>c.guildIdx===guildIdx).map(c=>({city:c,position:mapPosition(map,map.cityInfo?.[c.id]?.gridIdx)})).filter(r=>r.position).sort((a,b)=>Math.hypot(a.position.x-point.x,a.position.y-point.y)-Math.hypot(b.position.x-point.x,b.position.y-point.y)||a.city.id-b.city.id),target=cities[0];
   const fleet=state.fleets.find(f=>!f.reason&&f.cityId!==target?.city.id),cost=target&&fleet?cityPetrolCost(map,fleet.cityId||home?.id,target.city.id,table(config,scenario+'_AttackCityConsumeCfg')):null;
   if(target&&fleet&&natural(cost)&&limitOrUnlimited(p.dailyDispatchLimit)>(ledger.snapshot().counters.limitedBossDispatches??0)&&limitOrUnlimited(p.dailyPetrolLimit)>0&&(ledger.snapshot().counters.limitedBossPetrol??0)+cost<=limitOrUnlimited(p.dailyPetrolLimit)&&state.fuel-pendingPetrol(ledger)-cost>=p.petrolReserve)actions.unshift({kind:'limitedBossStage',label:fleet.buildingId+' 预部署到最近本盟城市 '+target.city.id,buildingId:fleet.buildingId,cityId:target.city.id,grid:map.cityInfo[target.city.id].gridIdx,start:boss.todayStartTs,petrol:cost,costs:cost?[{id:'汽油',num:cost}]:[]});
   else notes.push(target?'所选舰队已在最近本盟城市、尚忙碌或预部署预算不足':'没有归属已确认的本盟城市');
  }
 }
 if(boss&&positive(boss.todayStartTs)&&positive(boss.todayEndTs)&&state.time>=open.activityStartTs&&state.time<open.activityEndTs&&state.time>=boss.todayStartTs-p.deployBeforeMinutes*60&&state.time<boss.todayEndTs){
  if(p.recallMines&&state.time<boss.todayStartTs)for(const f of state.fleets){
   if(!p.fleetIds.includes(f.buildingId)||![1,3].includes(f.state)||!positive(f.curGridIdx)||!positive(f.chipWar?.rewardTs)||dispatchReservationReason(client,settings,'limitedBoss',f.buildingId))continue;
   const mine=await read(client,'ChipMine',{gridId:f.curGridIdx}),own=mine.occupiedPositions?.filter(x=>x.player?.fleetId===f.buildingId);
   if(own?.length===1&&positive(own[0].player.rewardTimes))actions.unshift({kind:'limitedBossRecall',label:f.buildingId+' 从硅矿撤回，为入侵首领活动准备',buildingId:f.buildingId,grid:f.curGridIdx,rewardTs:f.chipWar.rewardTs,start:boss.todayStartTs,costs:[]});
  }
 }
 await planLimitedBossSpeed(client,config,state,settings,ledger,notes,actions);
 if(Object.values(ledger.keyRecords({kinds:['limitedBoss','limitedBossStage','limitedBossSpeed','limitedBossRecall'],pendingOnly:true,
  details:{world:state.world,player:state.actor[1]}})).some(r=>!r.confirmed&&!r.expired&&['limitedBoss','limitedBossStage','limitedBossSpeed','limitedBossRecall'].includes(r.details?.kind)&&r.details.world===state.world&&r.details.player===state.actor[1])){notes.push('前次入侵首领派遣待核实');actions.length=0;delete state.mineDemand;}
 return{...state,actions,notes};
}
const extraPolls=new WeakMap();
const MINE_PUSH_DELAY = 5;

export function chipMineCheckAt(client, preferences) {
 const current = extraPolls.get(client);
 if (!preferences?.enabled || client.connected === false) return Infinity;
 return current?.settings === preferences ? current.next * 1000 - (client.serverClockOffsetMs || 0) : Date.now();
}

export function wakeChipMineCheck(client, preferences) {
 const current = extraPolls.get(client);
 if (!preferences?.enabled || client.connected === false) return false;
 if (current?.settings !== preferences) return true;
 const sooner = Math.max(clock(client), current.checkedAt + MINE_PUSH_DELAY);
 if (sooner >= current.next) return false;
 current.next = sooner;
 return true;
}

function mineReturnObserved(fleet, grid, stillInMine) {
 if (!fleet || stillInMine || positive(fleet.chipWar?.rewardTs)) return false;
 if (fleetAtHome(fleet) && !positive(fleet.targetGridIdx)) return true;
 return fleet.state === 2 && natural(fleet.targetGridIdx) && fleet.targetGridIdx !== grid &&
   [0, grid].includes(fleet.curGridIdx);
}

// 用本人舰队及原矿位双重确认。返航意向直到回港后的新计划核对才释放。
function settleMineReturns(state, ledger) {
  const records = ledger.keyRecords({kinds:['chipMineRecall']});
  let changed = false;
  for (const [key, record] of mineReturns(records, state.world, state.actor[1])) {
    const details = record.details, fleet = state.fleets.find(f => f.buildingId === details.buildingId);
    const replacement = Object.values(ledger.keyRecords({details:{returnKey:key}})).some(row => row.details?.returnKey === key && !row.expired);
    const mine = state.mines.find(row => row.gridId === details.grid);
    if (state.mineList?.has(String(details.grid)) && !mine) continue;
    const observed = (!mine || mine.occupancyComplete) && mineReturnObserved(fleet, details.grid,
      mine?.occupiedPositions.some(pos => pos.player.fleetId === details.buildingId));
    if (replacement || (observed && fleetAtHome(fleet) && (!details.intent ||
      !state.actions.some(action => action.returnKey === key)))) {
      finishMineReturn(ledger, key);
      changed = true;
    } else if (!record.confirmed && observed) {
      ledger.resolveKey(key, true, details);
    }
  }
  return changed;
}

export async function serviceWorldExtra(client,config,player,{group,getSettings,ledger,enabled,report,mapLoader,manual,recheckOpening=false}){
 const settings=getSettings(),p=settings?.[group];if(!p||(!manual&&!p.enabled)||!enabled()||!ledger)return;
 if (group === 'chipMine' && !manual) {
  const prior = extraPolls.get(client);
  const demand = p.recallForPriority ? p.fleetIds.map(id=>[id,higherDispatchDemand(client,settings,'chipMine',id)]).filter(row=>row[1]) : [];
  const demandKey = JSON.stringify(demand);
  if (!(demand.length&&prior?.demandKey!==demandKey) && !recheckOpening && chipMineCheckAt(client, p) > Date.now()) return;
  const time = clock(client), interval = mineChaseWindow(client, p) ? p.chaseCheckEverySeconds : (p.checkEverySeconds ?? 600);
  extraPolls.set(client, { settings: p, demandKey, checkedAt: time, next: Math.min(time + interval,
    mineMiningWindow(p,time).nextAt??Infinity,mineOccupyWindow(p,time).nextAt??Infinity) });
 }
 const reader=group==='chipMine'?readChipMine:readLimitedBoss,kind=group==='chipMine'?'chipMine':'limitedBoss',ctx={report,label:group==='chipMine'?'硅矿采集':'限时入侵首领'},actor=actorOf(player);
 const epoch = client.connectionEpoch, guildId = exactAutomationId(player.guildId), preferences = JSON.stringify(p);
 const allowed=()=>enabled()&&client.connected&&client.connectionEpoch===epoch&&settings===getSettings()&&settings[group]===p&&
   JSON.stringify(p)===preferences&&(manual||p.enabled)&&actor.join(':')===actorOf(player).join(':')&&
   (group!=='chipMine'||guildId===exactAutomationId(player.guildId));
 let state=await reader(client,config,player,settings,ledger,{mapLoader,manual});
 if (!allowed()) return;
 if (group==='limitedBoss'&&!manual) recordDispatchDemand(client,group,state.mineDemand?[state.mineDemand]:[]);
 settle(ledger,state,kind);
 if(state.activityName)ctx.label=state.activityName;
 if(group==='limitedBoss')for(const[key,r]of Object.entries(ledger.keyRecords({kinds:['limitedBossStage','limitedBossSpeed','limitedBossRecall'],
  details:{world:state.world,player:actor[1]},unconfirmedOnly:true}))){const d=r.details,e=d?.expected;if(r.confirmed||d?.world!==state.world||d.player!==actor[1]||!['limitedBossStage','limitedBossSpeed','limitedBossRecall'].includes(d.kind))continue;const f=state.fleets.find(f=>f.buildingId===d.buildingId);let done=false;
  if(d.kind==='limitedBossStage')done=!!f&&(f.state===2&&f.targetCityId===e.cityId||fleetAtHome(f)&&f.cityId===e.cityId);
  else if(d.kind==='limitedBossRecall')done=!!f&&(fleetAtHome(f)||f.state===2&&f.targetGridIdx!==e.grid);
  let debit;
  if(d.kind==='limitedBossSpeed'&&e&&(e.returning||state.boss?.todayStartTs===e.start)&&limitedBossSpeedObserved(f,e,state.time)){
   const wallet=await read(client,'AllResource'),rows=wallet.list?.filter(x=>x.res===4);
   const ruby=rows?.length===1?rows[0].amount:null;
   done=allowed()&&natural(ruby)&&natural(e.rubyAfter)&&ruby<=e.rubyAfter;
   if(done&&positive(e.diamonds))debit={request:'SpeedUpFleetRequest',diamondBalanceBefore:e.rubyAfter+e.diamonds,
    ...(ruby===e.rubyAfter?{observedDiamondDebit:e.diamonds}:{})};
  }
  if(done){
   ledger.resolveKey(key,true,{...d,...debit,...(d.kind==='limitedBossStage'?{observed:true,active:!fleetAtHome(f)}:{})},
    debit?{expectedPendingId:r.id,observation:debit.observedDiamondDebit?bossDebitEvidence:bossSpeedEvidence}:undefined);
   return waiting(ctx,'已回读确认前次预部署、召回或行军加速');
  }
 }
 if(group==='chipMine'){
  if (!allowed()) return;
  if (!manual && state.unavailable) return waitingForOpening(ctx, state.reason, state.opensAt);
  if (state.reason) return waiting(ctx, state.reason);
  if (!manual && !state.retreatOnly) {
   const outcome = await reconcileMineCombat(client,player,ledger,state,report);
   if (outcome === 'lost' && p.occupy && allowed()) wakeChipMineCheck(client, p);
   if (outcome && !state.actions.some(row=>row.releaseMiningWindow||row.priorityDemand)) return;
  }
  if (!manual && settleMineReturns(state,ledger)) return waiting(ctx, '已重新核对返航记录，下次检查按当前矿区重新选点');
 }
 // 未决派遣保留舰队及汽油。其他舰队也不绕过不明派遣继续本模块。
 const pendingKinds=group==='chipMine'?[kind]:[kind,'limitedBossStage','limitedBossSpeed','limitedBossRecall'];
 if(!state.actions.some(row=>row.kind==='chipMineRecall'&&!row.intent)&&Object.values(ledger.keyRecords({kinds:pendingKinds,pendingOnly:true})).some(r=>!r.confirmed&&!r.expired&&pendingKinds.includes(r.details?.kind)&&r.details.world===state.world&&r.details.player===actor[1]))return waiting(ctx,'前次派遣结果待核实，暂停新增本模块动作');
 const action=manual?state.actions.find(row=>digest(row)===digest(manual.expected)):state.actions[0];
 if (!action && !manual && state.unavailable) return waitingForOpening(ctx, state.unavailable, state.open.activityStartTs);
 if(!action)return waiting(ctx,state.notes.join('；')||(manual?'预览费用或舰队状态已变化，请重新核对':'没有可执行目标'));
 if(action.kind==='chipMineCombat'){if(!allowed())return;return executeMineCombat(client,config,player,{action,state,getSettings,ledger,enabled,report,readState:()=>reader(client,config,player,settings,ledger,{mapLoader,manual})});}
 const mineRevision = group === 'chipMine' ? watchMineCombat(client).revision : null;
 const fresh=await reader(client,config,player,settings,ledger,{mapLoader,manual});if(!allowed())return;
 if(!fresh.actions.some(a=>digest(a)===digest(action)))return waiting(ctx,'派遣前目标或资源状态已变化');
 let key=kind==='chipMine'?'chip-mine:'+state.world+':'+actor[1]+':'+digest([action,dayOf(state.time),ledger.snapshot({includeFactoryTasks:false}).counters.chipMineDispatches??0]):'limited-boss:'+state.world+':'+actor[1]+':'+action.start+':'+digest(action.buildingId??'claim');
 if(action.kind==='limitedBoss'&&p.mode==='repeat')key+=':'+digest([dayOf(state.time),ledger.snapshot().counters.limitedBossDispatches??0]);
 if(action.kind.endsWith('Claim'))key='limited-claim:'+state.world+':'+actor[1]+':'+state.open.activityStartTs+':'+action.target;
 if(action.kind==='limitedBossStage')key='limited-stage:'+state.world+':'+actor[1]+':'+action.start+':'+digest([action.buildingId,action.cityId]);
 if(action.kind==='limitedBossSpeed')key='limited-speed:'+state.world+':'+actor[1]+':'+action.start+':'+digest(action.returning
   ? [action.buildingId,action.beforeEnd,action.moveStartTs] : [action.buildingId,action.beforeEnd]);
 if(action.kind==='limitedBossRecall')key='limited-recall:'+state.world+':'+actor[1]+':'+action.start+':'+digest([action.buildingId,action.rewardTs]);
 if(action.kind==='chipMineRecall')key='mine-recall:'+state.world+':'+actor[1]+':'+digest(action.buildingId??'claim')+':'+action.rewardTs;
 if(ledger.hasKey(key))return waiting(ctx,'此目标已有执行记录，等待状态变化');
 const dispatch=action.kind===kind||action.kind==='limitedBossStage',counters=dispatch?{[group+'Dispatches']:1,[group+'Petrol']:action.petrol??fresh.cost}:{},limits=dispatch?{[group+'Dispatches']:limitOrUnlimited(p.dailyDispatchLimit),[group+'Petrol']:limitOrUnlimited(p.dailyPetrolLimit)}:{};
 if(action.kind==='limitedBossSpeed'){Object.assign(counters,{diamonds:action.diamonds,limitedBossDiamonds:action.diamonds,limitedBossSpeed:1});Object.assign(limits,{diamonds:limitOrUnlimited(settings.resources.diamondDailyLimit),limitedBossDiamonds:limitOrUnlimited(p.dailyDiamondBudget),limitedBossSpeed:limitOrUnlimited(p.speedDailyLimit)});}
 let ticket;try{ticket=ledger.reserve(counters,limits,{},{uniqueKey:key,details:{kind:action.kind==='limitedBossStage'?'limitedBossStage':dispatch?kind:action.kind,cityId:action.cityId,world:state.world,player:actor[1],buildingId:action.buildingId,grid:action.grid,active:dispatch||action.kind==='chipMineRecall',observed:false,expected:action,
   ...(action.kind==='limitedBoss'?{sentAt:clock(client)}:{}),...(action.intent?{intent:action.intent,guildId}:{}),
   ...(action.kind==='limitedBossSpeed'?{request:'SpeedUpFleetRequest',origin:manual?'手动':'挂机',
     diamondBalanceBefore:action.rubyAfter+action.diamonds}:{})}});}catch(error){return waiting(ctx,error.message);}
 const actionDay=dayOf(state.time),resources=settings.resources;
 const beforeSend=()=>{if(!allowed()||dayOf(clock(client))!==actionDay||
    (action.kind === 'chipMine' && mergeDispatchReason(fresh.mergePlan, clock(client)))||
    (mineRevision !== null && (watchMineCombat(client).revision !== mineRevision || ((action.kind !== 'chipMineRecall' ||
      !manual && !action.releaseMiningWindow && !action.priorityDemand) &&
      (!mineMiningWindow(p,clock(client)).open || clock(client) >= fresh.reward.rewardResetTime ||
      dispatchReservationReason(client,settings,group,action.buildingId)))))||
    action.releaseMiningWindow&&mineMiningWindow(p,clock(client)).open||
    action.priorityDemand&&action.priorityDemand!==higherDispatchDemand(client,settings,'chipMine',action.buildingId)||
    action.intent&&!mineChaseWindow(client,p)||group==='limitedBoss'&&!action.returning&&(clock(client)>=state.boss?.todayEndTs||clock(client)>=state.open.activityEndTs)||action.kind==='limitedBossStage'&&(!p.predeploy||clock(client)>=action.start)||action.kind==='limitedBoss'&&clock(client)<action.start
    ||action.kind==='limitedBossSpeed'&&(!getSettings().resources.allowDiamonds||getSettings().resources!==resources||action.beforeEnd-clock(client)<=action.targetSeconds))throw Object.assign(Error('世界专项设置已变化，未发送'),{notSent:true});return true;};let request;
 try{
  if(dispatch)reserveDispatch(client,group,[action.buildingId]);
  if(action.kind==='chipMine'){request='ChipMineSendFleetRequest';await client.sendWatch(request,{gridId:action.grid,index:action.index,fleetId:action.buildingId},{window:600,beforeSend});}
  else if(['chipMineRecall','limitedBossRecall'].includes(action.kind)){request='ChipMineRetreatRequest';await client.sendWatch(request,{fleetId:action.buildingId},{window:600,beforeSend});}
  else if(action.kind==='limitedBoss'){request='LimitedBossSendFleetsRequest';await client.sendWatch(request,{fleetBuildingIds:[action.buildingId]},{window:600,beforeSend});}
  else if(action.kind==='limitedBossStage'){request='MoveFleetsToCityRequest';await client.sendWatch(request,{buildingId:[action.buildingId],cityId:action.cityId},{window:600,beforeSend});}
  else if(action.kind==='limitedBossSpeed'){request='SpeedUpFleetRequest';await client.sendWatch(request,{buildingId:action.buildingId},{window:600,beforeSend});}
  else {request='LimitedBossGetRewardRequest';await client.sendWatch(request,{},{window:500,beforeSend});}
  if(dispatch){
   const own=await read(client,'MyFleets'),fleet=own.fleets?.find(f=>f.buildingId===action.buildingId),arrived=action.kind==='limitedBossStage'&&fleet?.state===1&&fleet.cityId===action.cityId;
   if(!fleet||!(action.kind==='limitedBossStage'?arrived||fleet.state===2&&fleet.targetCityId===action.cityId:atTarget(fleet,action.grid)))
    throw Error('派遣目标尚未回读确认');
   const details=ledger.keyRecord(key).details;
   ledger.resolveKey(key,true,{...(action.kind==='limitedBoss'?limitedBossDeparture(fleet,details):details),
    ...(action.kind==='chipMine'&&sailingToMine(fleet,action.grid)&&positive(fleet.moveStartTs)?{outboundStartTs:fleet.moveStartTs}:{}),
    observed:true,active:!arrived});
  }
  else if(action.kind==='chipMineRecall'){
   const [own,origin] = await Promise.all([read(client,'MyFleets'), read(client,'ChipMine',{gridId:action.grid})]);
   const fleets = own?.fleets?.filter(f=>f.buildingId===action.buildingId);
   const mine = fresh.mines.find(row=>row.gridId===action.grid);
   const slots = validateMineSlots(origin, mine?.color===3);
   if (!allowed() || fleets?.length !== 1 || !mine || !slots.occupancyComplete || slots.capacity !== mine.capacity ||
       !mineReturnObserved(fleets[0], action.grid, slots.occupiedPositions.some(pos => pos.player.fleetId === action.buildingId)))
    throw Error('本人舰队或原矿位尚未回读确认撤离');
   ledger.confirm(ticket);
   if (!manual && (action.releaseMiningWindow || action.priorityDemand)) wakeChipMineCheck(client,p);
  }
  else if(action.kind==='limitedBossRecall'){const own=await read(client,'MyFleets'),f=own.fleets?.find(f=>f.buildingId===action.buildingId);if(!f||!(fleetAtHome(f)||f.state===2&&f.targetGridIdx!==action.grid))throw Error('本人采矿舰队尚未确认撤离');ledger.confirm(ticket);}
  else if(action.kind==='limitedBossSpeed'){
   const own=await read(client,'MyFleets'),wallet=await read(client,'AllResource');
   const f=own.fleets?.find(f=>f.buildingId===action.buildingId),rows=wallet.list?.filter(r=>r.res===4);
   const ruby=rows?.length===1?rows[0].amount:null;
   if(!allowed()||!limitedBossSpeedObserved(f,action,clock(client))||!natural(ruby)||ruby>action.rubyAfter)
    throw Error('行军时刻与钻石扣减尚未同时回读确认');
   const debit=ruby===action.rubyAfter;
   ledger.confirm(ticket,debit?{diamonds:action.diamonds}:null,{observation:debit?bossDebitEvidence:bossSpeedEvidence});
  }
  else{const open=await client.request('LimitedBossOpenRequest',{},'LimitedBossOpenResponse');if(open.activityStartTs!==state.open.activityStartTs||!natural(open.rewardInfo?.myGotRewardLevel)||open.rewardInfo.myGotRewardLevel<action.target)throw Error('首领参与奖励档位尚未确认');ledger.confirm(ticket);}
  report({label:action.label,ok:true,status:'confirmed'});
 }catch(error){const rejected=(error.notSent && (!error.request || error.request === request))||(error.prompt&&error.request===request);if(rejected)ledger.cancel(ticket);report({label:action.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});}
 finally{if(dispatch)reserveDispatch(client,group,[]);}
}
