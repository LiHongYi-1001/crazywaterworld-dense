import {rewardData} from './missing-rewards.mjs';
import {read,clock,dayOf,natural,positive,digest,waiting} from './activity-actions.mjs';import {exactAutomationId,automationWireId} from './automation-policy.mjs';import {worldTimeWindow,powerRatioAllows,mergeDispatchReason} from './world-strategy.mjs';import {fleetAtHome, recordsInWorld} from './fleet-settlement.mjs';
import { dispatchReservationReason, fleetRecordReason, readFleetPlanRecords } from './fleet-availability.mjs';
import { pendingPetrol } from './dispatch-preview.mjs';
import { mineRoleName } from './automation-settings.mjs';
import { mineObservedFleets, mineSlotReservations, sailingToMine } from './chip-mine-slots.mjs';
export { mineRoleName };
const watches = new WeakMap();
export function watchMineCombat(client) {
  if (!watches.has(client)) {
    const listeners = new Set();
    const state = { revision: 0, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
    client.on?.('message', message => {
      if (!['SCFleet','SCMyFleetUpdate','SCMyFleetPower','SCChipMine','SCChipMineRewardInfo','SCNewCampaignReport'].includes(message?.name)) return;
      state.revision++;
      for (const listener of listeners) listener(message);
    });
    watches.set(client, state);
  }
  return watches.get(client);
}
export function mineChaseWindow(client,p){return p.chase&&worldTimeWindow(clock(client),{windowEnabled:p.chaseWindowEnabled,startMinute:p.chaseStartMinute,endMinute:p.chaseEndMinute}).open;}

export function mineMatchesFleet(mine, preferences, buildingId) {
  if (![3, 4, 5].includes(mine.color) || mine.color < preferences.minQuality) return false;
  const quality = preferences.fleetMineQuality?.[buildingId] ?? 'inherit';
  if (quality === 'inherit') return preferences.gridIds.includes(String(mine.gridId));
  const level = String(mine.color);
  return Array.isArray(quality) ? quality.includes(level) : quality === level;
}

export function mineCombatMode(client, preferences, id) {
  const mode = preferences.fleetModes?.[id] ?? 'inherit';
  if ((mode === 'inherit' || mode === 'chase') && mineChaseWindow(client, preferences)) return 'chase';
  if ((mode === 'inherit' || mode === 'occupy') && preferences.occupy) return 'occupy';
  return null;
}

export function mineReturns(records, world, playerId) {
  return Object.entries(records).filter(([, r]) => !r.expired && r.details?.kind === 'chipMineRecall'
    && r.details.world === world && r.details.player === playerId && r.details.active === true);
}

function remainingMineBudget(state, p, ledger) {
  const held = new Map(mineReturns(ledger.keyRecords({kinds:['chipMineRecall']}), state.world, state.actor[1])
    .filter(([, row]) => row.details.intent)
    .map(([key, row]) => [key, Math.max(row.details.intent.cost, state.cost)]));
  const heldFuel = [...held.values()].reduce((sum, cost) => sum + cost, 0);
  const used = ledger.snapshot({includeFactoryTasks:false}).counters;
  const gameAttacks = positive(state.maxFightTimes) && natural(state.fightTimes) ? state.maxFightTimes - state.fightTimes : 0;
  return {
    dispatches:p.dailyDispatchLimit - (used.chipMineDispatches ?? 0) - held.size,
    petrol:Math.min(p.dailyPetrolLimit - (used.chipMinePetrol ?? 0), state.fuel - pendingPetrol(ledger) - p.petrolReserve) - heldFuel,
    attacks:Math.min(p.dailyAttackLimit - (used.chipMineAttacks ?? 0), gameAttacks) - held.size,
    held,
  };
}

function mineBudgetLimit(budget, cost, attack, returnKey) {
  const reused = Number(budget.held.has(returnKey));
  if (!(budget.dispatches + reused >= 1)) return '剩余派遣次数不足';
  if (!(budget.petrol + (budget.held.get(returnKey) ?? 0) >= cost)) return '剩余可用汽油不足';
  if (attack && !(budget.attacks + reused >= 1)) return '剩余矿战次数不足';
  return '';
}

export function mineBudgetAllows(state, p, ledger, { attack = false, returnKey } = {}) {
  if (!state.reward || state.reward.myRewardTimes >= state.reward.maxRewardTimes) return false;
  return !mineBudgetLimit(remainingMineBudget(state, p, ledger), state.cost, attack, returnKey);
}

export function capMinePreview(state, p, ledger) {
  if (state.actions.length < 2) return state;
  const budget = remainingMineBudget(state, p, ledger), actions = [], limits = new Set();
  for (const action of state.actions) {
    const attack = action.kind === 'chipMineCombat' || Boolean(action.intent);
    if (action.kind === 'chipMine' || attack) {
      const reason = mineBudgetLimit(budget, state.cost, attack, action.returnKey);
      if (reason) { limits.add('本次预览'+reason); continue; }
      // 已预留的返航额度在对应派遣进入预览时转为本次计划用量。
      const reused = Number(budget.held.has(action.returnKey));
      budget.dispatches += reused - 1;
      budget.petrol += (budget.held.get(action.returnKey) ?? 0) - state.cost;
      if (attack) budget.attacks += reused - 1;
      budget.held.delete(action.returnKey);
    }
    actions.push(action);
  }
  return { ...state, actions, notes:[...limits,...state.notes] };
}

const sameMineTarget = (intent, target) => intent.grid === target.grid && intent.index === target.index &&
  intent.targetPlayerId === target.targetPlayerId;

export function finishMineReturn(ledger, key) {
  const record = ledger.keyRecord(key);
  if (record?.details?.active) ledger.resolveKey(key, true, { ...record.details, active: false });
}

function mineGuildIndex(value) {
  const id = exactAutomationId(value);
  if (id) return Number(BigInt(id) % 1000n);
  return value === 0 || value === '0' || (value?.low === 0 && value?.high === 0) ? 0 : null;
}

function mineSkinKey(value = 0) {
  // 两份协议的 skinId 都是 int32，省略时默认 0。
  if (natural(value)) return String(value);
  return typeof value === 'string' ? value || '0' : null;
}

export function mineOccupantIdentity(mine, position, fleets) {
  const player = position.player, name = mineRoleName(player?.nickname);
  const skin = mineSkinKey(player?.skinId);
  if (!name || !natural(player.power) || !natural(player.guildIdx) || player.guildIdx > 999 || skin === null) return null;
  const signature = p => digest([mineRoleName(p.nickname), p.power, p.guildIdx, mineSkinKey(p.skinId)]);
  const expected = signature(player);
  if (mine.occupiedPositions.filter(row => row.player && signature(row.player) === expected).length !== 1) return null;
  const possible = fleets.filter(f => f.curGridIdx === mine.gridId && [1, 3, 5].includes(f.state) &&
    positive(f.chipWar?.rewardTs) && mineRoleName(f.owner?.nickname) === name && f.power === player.power &&
    mineSkinKey(f.skinId) === skin);
  if (possible.some(f => mineGuildIndex(f.owner?.guildId) === null)) return null;
  const matches = possible.filter(f => mineGuildIndex(f.owner.guildId) === player.guildIdx);
  const ids = new Set(matches.map(f => exactAutomationId(f.owner?.playerId)));
  if (ids.size !== 1 || ids.has(null)) return null;
  return { playerId: [...ids][0], signature: expected, source: 'WorldFleet.owner.playerId 与同矿唯一公开快照关联' };
}
async function campaignRows(client){const rows=[];let total=Infinity;for(let pageNo=0;pageNo<200&&rows.length<total;pageNo++){const page=await read(client,'CampaignReports',{pageNo});if(!Array.isArray(page.reports)||!natural(page.total)||page.total>20000)throw Error('本人战报分页未完整返回或超过核验范围');total=page.total;if(!page.reports.length)break;rows.push(...page.reports);}if(rows.length<total||new Set(rows.map(r=>exactAutomationId(r.uid))).size!==rows.length)throw Error('本人战报未读完整或编号重复');return rows;}
export async function planMineCombat(client,config,player,settings,ledger,state,{mapLoader}={}){
 const p = settings.chipMine, actions = [], notes = [];
 const self = exactAutomationId(player.playerId), guild = exactAutomationId(player.guildId);
 const guildIdx = guild ? Number(BigInt(guild) % 1000n) : 0;
 if (!p.enabled || !p.fleetIds.some(id => mineCombatMode(client, p, id))) return { actions, notes };
 if (!self || !guildIdx) return { actions, notes: ['矿战未确认本人和本盟身份'] };
 if (!p.dailyAttackLimit || !p.perTargetFailureLimit || !p.perFleetFailureLimit)
   return { actions, notes: ['矿战每日尝试/对手失败/舰队失败上限为0'] };
 const day = dayOf(state.time);
 const history = readFleetPlanRecords(ledger,state.world,state.fleets.map(f=>f.buildingId), {
   kinds:['chipMine','chipMineCombat','chipMineRecall'],
 });
 const returns = mineReturns(history,state.world,self);
 const targetLosses = new Map(), fleetLosses = new Map();
 for (const { confirmed, expired, details } of Object.values(history)) {
   if (!confirmed || expired || details?.kind !== 'chipMineCombat' || details.world !== state.world ||
       details.player !== self || (details.battleDay ?? details.day) !== day || details.outcome !== 'lost') continue;
   const { targetPlayerId, buildingId } = details;
   targetLosses.set(targetPlayerId, (targetLosses.get(targetPlayerId) ?? 0) + 1);
   fleetLosses.set(buildingId, (fleetLosses.get(buildingId) ?? 0) + 1);
 }
 const reservations = state.slotReservations ?? mineSlotReservations(history, { world:state.world, playerId:self,
   fleets:state.fleets, observedFleets:mineObservedFleets(state.mines) });
 const fleets = [];
 for (const fleet of state.fleets) {
   const id = fleet.buildingId, mode = mineCombatMode(client, p, id);
   if (!p.fleetIds.includes(id) || !mode || (fleetLosses.get(id) ?? 0) >= p.perFleetFailureLimit) continue;
   const pendingReturn = returns.find(([, row]) => row.details.buildingId === id);
   const returnKey = pendingReturn?.[0], intendedTarget = pendingReturn?.[1].details.intent;
   const ownMine = state.mines.find(mine => mine.gridId === fleet.curGridIdx);
   const ownSlot = ownMine?.ownSlots?.get(id);
   const otherRecords = Object.fromEntries(Object.entries(recordsInWorld(history, state.world)).filter(([, row]) =>
     !(row.confirmed && row.details?.kind === 'chipMine' && row.details.grid === ownMine?.gridId &&
       row.details.world === state.world && row.details.player === self)));
   const canRecall = mode === 'chase' && p.recall && p.fleetReturnModes?.[id] === 'onTarget' && !pendingReturn &&
     [1, 5].includes(fleet.state) && positive(fleet.chipWar?.rewardTs) && positive(ownSlot?.player.rewardTimes) &&
     positive(fleet.maxDura) && positive(fleet.durability) && fleet.durability >= fleet.maxDura * p.minDurabilityPercent / 100 &&
     fleet.formed && !dispatchReservationReason(client, settings, 'chipMine', id) &&
     !fleetRecordReason(otherRecords, id, state.world);
   if ((fleet.reason && !canRecall) || (pendingReturn && (!intendedTarget || !fleetAtHome(fleet) ||
       positive(fleet.targetGridIdx) || mode !== 'chase' || !p.recall || p.fleetReturnModes?.[id] !== 'onTarget' ||
       (pendingReturn[1].details.guildId != null && pendingReturn[1].details.guildId !== guild)))) continue;
   if (mineBudgetAllows(state, p, ledger, { attack: true, returnKey }))
     fleets.push({ fleet, mode, startReturn: canRecall, ownSlot, returnKey, intendedTarget });
 }
 if (!fleets.length) return { actions, notes: ['没有符合矿战条件的舰队，检查可用舰队、失败上限及剩余汽油与次数'] };
 const ranks = names => new Map((names ?? []).map((name, index) => [mineRoleName(name), index]));
 const nameRanks = { occupy: ranks(p.attackPlayerNames), chase: ranks(p.chasePlayerNames) };
 const protectedNames = new Set((p.protectedPlayerNames ?? []).map(mineRoleName));
 const observedNames = new Map(), actionNames = new Map(), chaseRanks = new Map();
 const lossNotes = new Set();
 const observeIdentity = (name, id) => {
   if (!name || !(nameRanks.occupy.has(name) || nameRanks.chase.has(name))) return;
   if (!observedNames.has(name)) observedNames.set(name, new Set());
   observedNames.get(name).add(id);
 };
 const targetsHeld = (target, owner) => returns.some(([key, row]) => key !== owner && row.details.intent &&
   (row.details.intent.targetPlayerId === target.targetPlayerId ||
     (row.details.intent.grid === target.grid && row.details.intent.index === target.index))) ||
   reservations.some(row => row.grid === target.grid && row.index === target.index);
 const map=await mapLoader(player.scenarioId||1,config?.resources);if(!positive(map?.width)||!positive(map.tileWidth)||!positive(map.tileHeight))throw Error('矿战地图坐标未确认');
 for(const mine of state.targetMines){
  if(mine.color<Math.max(p.minQuality,4,p.attackMinQuality))continue;
  const eligibleFleets = fleets.filter(({ fleet }) => mineMatchesFleet(mine, p, fleet.buildingId));
  if (!eligibleFleets.length) continue;
  const row=Math.floor(mine.gridId/map.width),col=mine.gridId%map.width,raw=await client.request('WorldInfoRequest',{screenCenter:{x:Math.round((col+.5+(row%2)*.5)*map.tileWidth),y:Math.round(-row*map.tileHeight/2)}},'WorldInfoResponse'),world=rewardData(raw);if(!Array.isArray(world?.fleets))throw Error('目标矿区世界舰队未完整返回');
  for (let i = 0; i < world.fleets.length; i++) {
   const owner = world.fleets[i].owner;
   if (!owner) continue;
   owner.playerId = exactAutomationId(raw.fleets[i].owner?.playerId);
   owner.guildId = raw.fleets[i].owner?.guildId;
   observeIdentity(mineRoleName(owner.nickname), owner.playerId);
  }
  for(const pos of mine.occupiedPositions){
   const occupant=pos.player;if(!occupant)continue;
   const targetName = mineRoleName(occupant.nickname);
   if (protectedNames.has(targetName)) continue;
   if (occupant.fleetId || occupant.guildIdx===guildIdx || p.protectedGuildIndices.includes(String(occupant.guildIdx))) {
     if (nameRanks.occupy.has(targetName) || nameRanks.chase.has(targetName))
       observeIdentity(targetName, mineOccupantIdentity(mine,pos,world.fleets)?.playerId ?? null);
     continue;
   }
   const linked=mineOccupantIdentity(mine,pos,world.fleets);
   observeIdentity(targetName, linked?.playerId ?? null);
   if(!linked){notes.push('矿区 '+mine.gridId+' 槽位 '+pos.index+' 无法唯一关联角色ID，不进攻');continue;}
   if(linked.playerId===self||p.protectedPlayerIds.includes(linked.playerId))continue;
   for (const { fleet, mode, startReturn, ownSlot, returnKey, intendedTarget } of eligibleFleets) {
     const chase = mode === 'chase', ids = chase ? p.chasePlayerIds : p.attackPlayerIds, id = fleet.buildingId;
     const byName = nameRanks[mode].size > 0;
     const chooseByPower = !chase && !byName && ids.length === 0;
     const rank = byName ? nameRanks[mode].get(targetName) : ids.indexOf(linked.playerId);
     if ((!chooseByPower && (rank === undefined || rank < 0)) ||
         !powerRatioAllows(fleet.power, occupant.power, p.minPowerPercent)) continue;
     if ((targetLosses.get(linked.playerId) ?? 0) >= (chase ? p.perTargetFailureLimit : 1)) {
       lossNotes.add(chase ? '追踪目标本日失败已达上限' : '已跳过本日确认战败的抢占目标');
       continue;
     }
     const target = { grid: mine.gridId, index: pos.index, targetPlayerId: linked.playerId };
     if ((intendedTarget && !sameMineTarget(intendedTarget, target)) || targetsHeld(target, returnKey)) continue;
     const action = startReturn
       ? { kind: 'chipMineRecall', label: id + ' 发现名单目标，撤回后重新核对',
         grid: fleet.curGridIdx, index: ownSlot.index, buildingId: id, rewardTs: fleet.chipWar.rewardTs,
         intent: { ...target, signature: linked.signature, cost: state.cost }, costs: [] }
       : { kind: 'chipMineCombat', label: id + (chase ? ' 追踪' : ' 抢占矿位') + (byName || chooseByPower ? '「' + targetName + '」' : ''),
         ...target, color: mine.color, buildingId: id, targetSignature: linked.signature, enemyPower: occupant.power, chase,
         ...(returnKey ? { returnKey } : {}), source: linked.source, costs: [{ id:'汽油', num:state.cost }] };
     actions.push(action);
     if (byName) actionNames.set(action, targetName);
     if (chase) chaseRanks.set(action, rank);
   }
  }
 }
 const priority = a => a.returnKey ? 0 : a.chase ? 1 : a.intent ? 2 : 3;
 const targetRank = a => chaseRanks.get(a) ?? a.enemyPower;
 const ambiguous = new Set();
 const verified = actions.filter(action => {
   const name = actionNames.get(action);
   if (!name) return true;
   const candidates = observedNames.get(name);
   if (candidates?.size === 1 && candidates.has(action.intent?.targetPlayerId ?? action.targetPlayerId)) return true;
   ambiguous.add(name);
   return false;
 });
 for (const name of ambiguous) notes.push('玩家名称「' + name + '」存在同名或身份不完整，暂缓派遣');
 notes.push(...lossNotes);
 verified.sort((a, b) => priority(a) - priority(b) || targetRank(a) - targetRank(b)
   || (b.color ?? 0) - (a.color ?? 0) || a.grid - b.grid || a.index - b.index);
 return { actions: verified, notes };
}
export async function reconcileMineCombat(client,player,ledger,state,report){
 const actor=exactAutomationId(player.playerId),records=Object.entries(ledger.keyRecords({kinds:['chipMineCombat']})).filter(([,r])=>!r.expired&&r.details?.kind==='chipMineCombat'&&r.details.world===state.world&&r.details.player===actor&&r.details.active!==false);
 if(!records.length)return null;let rows;
 for(const[key,record]of records){const d=record.details,f=state.fleets.find(f=>f.buildingId===d.buildingId);if(['won','lost'].includes(d.outcome)){if(fleetAtHome(f))ledger.updateKeyDetails(key,{...d,active:false});continue;}
  rows??=await campaignRows(client);const candidates=rows.filter(r=>r.type===11&&r.chipWar?.fleetId===d.buildingId&&r.chipWar.color===d.color&&natural(r.createTime)&&r.createTime>=d.sentAt&&!d.reportsBefore.includes(exactAutomationId(r.uid))&&typeof r.win==='boolean');
  const attributed=[];for(const row of candidates){const id=exactAutomationId(row.uid);if(!id)continue;const detail=await read(client,'CampaignReportDetail',{campaignId:automationWireId(id)});if(!Array.isArray(detail.battles)||!detail.battles.length)continue;const matches=detail.battles.every(b=>{const left=exactAutomationId(b.leftCamp?.player?.playerId),right=exactAutomationId(b.rightCamp?.player?.playerId);return left===actor&&right===d.targetPlayerId||right===actor&&left===d.targetPlayerId;});if(matches)attributed.push(row);}
  if (attributed.length === 1) {
   const row = attributed[0], outcome = row.win ? 'won' : 'lost';
   ledger.resolveKey(key, true, { ...d, outcome, reportId:exactAutomationId(row.uid), battleDay:dayOf(row.createTime), active:!fleetAtHome(f) });
   report({ label:'硅矿矿战', ok:true, status:'confirmed', reason:row.win ? '战报确认获胜' : '战报确认战败，按当日失败记录继续筛选' });
   return outcome;
  }
  report({label:'硅矿矿战',skipped:true,status:'pending',reason:'前次矿战没有唯一匹配本人、目标角色和新战报，暂停新增矿战及采矿'});return 'pending';
 }
 return null;
}
export async function executeMineCombat(client,config,player,{action,state,getSettings,ledger,enabled,report,readState}){
 const settings=getSettings(),p=settings.chipMine,actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)],ctx={report,label:'硅矿矿战'},version=watchMineCombat(client).revision,day=dayOf(clock(client));
 const epoch = client.connectionEpoch, guildId = exactAutomationId(player.guildId), preferences = JSON.stringify(p);
 const allowed=()=>enabled()&&client.connected&&client.connectionEpoch===epoch&&getSettings()===settings&&settings.chipMine===p&&JSON.stringify(p)===preferences&&p.enabled&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':')&&guildId===exactAutomationId(player.guildId)&&dayOf(clock(client))===day&&mineCombatMode(client,p,action.buildingId)===(action.chase?'chase':'occupy')&&!dispatchReservationReason(client,settings,'chipMine',action.buildingId);
 const fresh=await readState();if(!allowed()||watchMineCombat(client).revision!==version||!fresh.actions.some(a=>digest(a)===digest(action)))return waiting(ctx,'矿位、目标身份、编队或设置已变化');
 const before=await campaignRows(client),key='chip-combat:'+actor.join(':')+':'+digest([day,action,ledger.snapshot({includeFactoryTasks:false}).counters.chipMineAttacks??0]);let ticket;
 if (!allowed() || !mineBudgetAllows(fresh, p, ledger, { attack: true, returnKey: action.returnKey }))
   return waiting(ctx, '矿战授权或剩余预算已变化');
 try{ticket=ledger.reserve({chipMinePetrol:fresh.cost,chipMineDispatches:1,chipMineAttacks:1},{chipMinePetrol:p.dailyPetrolLimit,chipMineDispatches:p.dailyDispatchLimit,chipMineAttacks:p.dailyAttackLimit},{},{uniqueKey:key,details:{kind:'chipMineCombat',world:actor[0],player:actor[1],day,grid:action.grid,index:action.index,color:action.color,targetPlayerId:action.targetPlayerId,buildingId:action.buildingId,returnKey:action.returnKey,sentAt:clock(client),reportsBefore:before.map(r=>exactAutomationId(r.uid)),outcome:'sent',active:true,observed:false}});}catch(error){return waiting(ctx,error.message);}
 const beforeSend=()=>{if(!allowed()||clock(client)>=fresh.reward.rewardResetTime||watchMineCombat(client).revision!==version
  ||mergeDispatchReason(fresh.mergePlan,clock(client)))throw Object.assign(Error('矿位、合服时段、奖励周期或授权已变化，未发送'),{notSent:true});return true;};
 try{
  await client.sendWatch('ChipMineSendFleetRequest',{gridId:action.grid,index:action.index,fleetId:action.buildingId},{window:600,beforeSend});
  if(action.returnKey)finishMineReturn(ledger,action.returnKey);
  const own=await read(client,'MyFleets'),fleet=own.fleets?.find(f=>f.buildingId===action.buildingId);
  const outbound=sailingToMine(fleet,action.grid);
  if(!fleet||!(outbound||[1,3,5].includes(fleet.state)&&fleet.curGridIdx===action.grid))throw Error('矿战派遣目标未回读确认');
  ledger.resolveKey(key,true,{...ledger.keyRecord(key).details,...(outbound&&positive(fleet.moveStartTs)?{outboundStartTs:fleet.moveStartTs}:{}),observed:true});
  report({label:action.label,ok:true,status:'confirmed',reason:'已确认向所选矿位派遣，战果仍需本人和目标角色的详细战报'});
 }
 catch(error){const rejected=error.notSent||error.prompt&&error.request==='ChipMineSendFleetRequest';if(rejected)ledger.cancel(ticket);else if(action.returnKey)finishMineReturn(ledger,action.returnKey);report({label:action.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});}
}
