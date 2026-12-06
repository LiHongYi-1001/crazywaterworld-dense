import { clock, dayOf, digest, natural, positive, read, table } from './activity-actions.mjs';
import { exactAutomationId } from './automation-policy.mjs';

// 游戏芯片箱说明中的达标积分。特级硅晶不产生本轮积分。
export const crystalPoints = new Map([['紫芯片宝箱',50], ['蓝芯片宝箱',20], ['绿芯片宝箱',10], ['白芯片宝箱',1]]);
const safeRewards = rows => (rows ?? []).filter(([id, count]) => crystalPoints.has(id) && positive(count));
const addRewards = (stock, rewards) => {
  for (const [id, count] of rewards) stock.set(id, (stock.get(id) ?? 0) + count);
};
export const weekChipTierKey = (actor, event, round, taskId) =>
  `week-chip-tier:${actor.join(':')}:${event.period}:${event.startTime}:${round}:${taskId}`;

export function weekChipRound(info, tiers) {
  const target = Math.max(...tiers.map(tier => tier.amount));
  const { round, score:total } = info ?? {};
  const score = total - (round - 1) * target;
  if (!positive(target) || !positive(round) || !natural(total) || !natural(score))
    throw Error('硅晶本轮或累计积分未同步');
  return { round, total, score, target };
}

// 先找恰好达标或溢分最少的组合，同分时少用硅晶。
function selectCrystals(stock, missing) {
  const items = [...crystalPoints], cap = missing + 49;
  const choices = Array(cap + 1).fill(null);
  choices[0] = { count:0, items:[] };
  for (const [id, points] of items) {
    let remaining = Math.min(stock.get(id) ?? 0, Math.floor(cap / points));
    for (let size = 1; remaining > 0; size *= 2) {
      const count = Math.min(size, remaining), value = points * count;
      remaining -= count;
      for (let score = cap; score >= value; score--) {
        const prior = choices[score - value];
        if (prior && (!choices[score] || choices[score].count > prior.count + count))
          choices[score] = { count:prior.count + count, items:[...prior.items, [id,count]] };
      }
    }
  }
  const choice = choices.slice(missing).find(Boolean);
  if (!choice) return [];
  const selected = new Map();
  addRewards(selected, choice.items);
  return [...selected];
}

export function planWeekChipRound(state) {
  const { progress, tiers, roundLimit, freeGift, factoryTier, factoryReady } = state;
  const stock = new Map(state.stock), claimed = new Set(state.claimed);
  const steps = [];
  let score = progress.score, factoryScore = state.factoryScore, factoryAdded = false;
  if (progress.round > roundLimit) return { steps, score, reason:'本期所有轮次已结束' };
  if (progress.target > 100000) return { steps, score, reason:'本轮计分配置异常' };
  if (freeGift) {
    steps.push({ kind:'gift', id:freeGift.packId, rewards:safeRewards(freeGift.reward), label:'领取本期免费礼包' });
    addRewards(stock, steps.at(-1).rewards);
  }
  for (const tier of tiers) {
    if (factoryReady && factoryTier && !factoryAdded && natural(factoryScore) && factoryScore >= factoryTier.score) {
      steps.push({kind:'factory', id:factoryTier.level, rewards:safeRewards([factoryTier.reward]), label:'领取芯片厂当前积分档奖励'});
      addRewards(stock, steps.at(-1).rewards);
      factoryAdded = true;
    }
    if (claimed.has(tier.rwdId)) continue;
    if (score < tier.amount) {
      if (!factoryReady) break;
      const purchase = selectCrystals(stock, tier.amount - score);
      if (!purchase.length) break;
      for (const [id,total] of purchase) {
        for (let left = total; left > 0; left -= 500) {
          const count = Math.min(left,500), points = count * crystalPoints.get(id);
          steps.push({kind:'open', id, count, points, label:'加工 ' + id + ' ×' + count});
          stock.set(id, stock.get(id) - count);
          score += points;
          if (natural(factoryScore)) factoryScore += points;
        }
      }
    }
    if (factoryReady && factoryTier && !factoryAdded && natural(factoryScore) && factoryScore >= factoryTier.score) {
      steps.push({kind:'factory', id:factoryTier.level, rewards:safeRewards([factoryTier.reward]), label:'领取芯片厂当前积分档奖励'});
      addRewards(stock, steps.at(-1).rewards);
      factoryAdded = true;
    }
    steps.push({kind:'tier', id:tier.rwdId, need:tier.amount, rewards:safeRewards(tier.reward), label:'领取本轮 ' + tier.amount + ' 分奖励'});
    addRewards(stock, steps.at(-1).rewards);
  }
  const reason = score >= progress.target ? '' : factoryReady ? '剩余硅晶不足以达到下一档' : '芯片厂尚未确认建成';
  return {steps, score, reason};
}

async function readState(client, config, player) {
  const actor = [exactAutomationId(player?.worldId), exactAutomationId(player?.playerId)];
  if (actor.some(id => !id)) throw Error('角色身份未同步');
  const {activityTime} = await read(client,'WeekInfo'), now = clock(client);
  const events = activityTime?.filter(event => event.type === 6 && positive(event.period) && positive(event.startTime)
    && event.startTime <= now && event.endTime > now);
  if (events?.length !== 1) throw Error('硅晶达标当前活动期次未开放或未确认');
  const [event] = events;
  const roundLimit = table(config,'WeekChipPeriodCfg').find(row => row.periodId === event.period)?.round;
  const tiers = table(config,'WeekChipPointsCfg').slice().sort((a,b) => a.amount - b.amount);
  if (!positive(roundLimit) || !tiers.length || tiers.some(row=>!positive(row.rwdId)||!positive(row.amount))
    || new Set(tiers.map(row=>row.rwdId)).size !== tiers.length) throw Error('硅晶活动奖励配置未同步');
  const [info, bag, water] = await Promise.all([read(client,'WeekChipInfo'), read(client,'AllItem'), read(client,'OnWater')]);
  if (!Array.isArray(info?.gifts) || !Array.isArray(info.gotTaskId) || !Array.isArray(bag?.items) ||
      info.gotTaskId.some(id=>!positive(id)) || new Set(info.gotTaskId).size!==info.gotTaskId.length ||
      info.gifts.some(row=>!positive(row.giftId) || !natural(row.paidTimes)) ||
      new Set(info.gifts.map(row=>row.giftId)).size!==info.gifts.length) throw Error('硅晶活动进度或库存未同步');
  const progress = weekChipRound(info,tiers), stock = new Map();
  for (const row of bag.items) if (crystalPoints.has(row.itemId)) {
    if (!natural(row.num)) throw Error('硅晶数量未确认');
    addRewards(stock, [[row.itemId,row.num]]);
    if (!natural(stock.get(row.itemId))) throw Error('硅晶库存数量超出范围');
  }
  const factoryIds = new Set(table(config,'BuildingUnlockCfg').filter(row=>row.buildingType==='芯片厂').map(row=>row.buildingId));
  const factoryReady = water?.building?.some(row=>factoryIds.has(row.buildingId) && positive(row.level) && !row.buildFinishTime) === true;
  const gifts = table(config,'WeekChipPackCfg').filter(row=>positive(row.packId)&&row.price===0&&row.buyLimit===1);
  const gift = gifts.length === 1 ? gifts[0] : null;
  const gotGift = gift && (info.gifts.find(row=>row.giftId===gift.packId)?.paidTimes ?? 0);
  const factoryTier = table(config,'ChestScoreCfg').find(row=>row.level===player.chipStage && positive(row.score));
  const day = dayOf(now);
  return { event, actor, day, scope:`week-chip:${actor.join(':')}:${event.period}:${event.startTime}`,
    giftKey:`week-supply:6:${event.startTime}:${day}`, progress, tiers, roundLimit,
    freeGift:gift && natural(gotGift) && gotGift < gift.buyLimit ? gift : null, gifts:info.gifts, claimed:info.gotTaskId, stock,
    factoryTier, factoryReady, factoryStage:player.chipStage, factoryScore:player.chipScore };
}

function stepConfirmed(expected, state) {
  if (expected.balances?.some(([id,num])=>(state.stock.get(id) ?? 0)<num)) return false;
  if (expected.kind === 'open') return state.progress.total === expected.total && (state.stock.get(expected.id) ?? 0) === expected.left;
  if (expected.kind === 'tier') return state.progress.round > expected.round || state.progress.round === expected.round && state.claimed.includes(expected.id);
  if (expected.kind === 'gift') return state.gifts.some(row=>row.giftId===expected.id && row.paidTimes > expected.paidTimes);
  return natural(state.factoryStage) && natural(state.factoryScore) && (state.factoryStage !== expected.id || state.factoryScore < expected.factoryScore);
}

function preview(state, ledger) {
  const records = Object.entries(ledger.keyRecords({ scopes:[state.scope,'welfare-extra:'+state.actor.join(':')],
    names:state.freeGift?[state.giftKey]:[] })).filter(([key,row])=>
    row.details?.scope !== state.scope || row.details.expected.kind !== 'gift' || key === state.giftKey);
  const pending = records.filter(([,row])=>!row.confirmed && !row.expired && row.details?.scope === state.scope);
  const blocked = pending.some(([,row])=>!stepConfirmed(row.details.expected,state)) || records.some(([key,row])=>{
    if (row.expired) return false;
    const action = row.details?.expected;
    if (row.details?.scope === state.scope) {
      if (!row.confirmed) return false;
      if (action.kind === 'open') return state.progress.total < action.total;
      return ['gift','tier'].includes(action.kind) && !stepConfirmed({...action,balances:undefined},state);
    }
    if (state.freeGift && key===state.giftKey) return true;
    return row.details?.scope === 'welfare-extra:'+state.actor.join(':') && action?.kind === 'chipMilestone' &&
      action.event?.period === state.event.period && action.event?.startTime === state.event.startTime &&
      !stepConfirmed({kind:'tier',round:action.body?.round,id:action.body?.taskId},state);
  });
  const plan = blocked ? {steps:[],score:state.progress.score,reason:'前一笔加工或领奖结果待确认'} : planWeekChipRound(state);
  const key = plan.steps.length ? digest([state.scope,state.day,state.event.endTime,state.progress,[...state.stock].sort(),plan.steps]) : null;
  const inventory = [...state.stock], inventoryPoints = inventory.reduce((sum,[id,count])=>sum + crystalPoints.get(id) * count,0);
  const tier = state.progress.round <= state.roundLimit && state.tiers.find(row=>!state.claimed.includes(row.rwdId));
  const nextTier = tier ? { amount:tier.amount, gap:Math.max(0,tier.amount - state.progress.score),
    gapAfterInventory:Math.max(0,tier.amount - state.progress.score - inventoryPoints) } : null;
  return { pending, view:{ ...plan, key, progress:state.progress, roundLimit:state.roundLimit, inventory,
    inventoryPoints, nextTier, eventEndAt:state.event.endTime } };
}

export async function readWeekChipPlan(client, config, player, ledger) {
  return preview(await readState(client,config,player), ledger).view;
}

export async function executeWeekChipPlan(client, config, player, ledger, planKey, enabled) {
  let state = await readState(client,config,player);
  const {view, pending} = preview(state,ledger), { scope, progress, event, actor, day } = state;
  if (!view.key || view.key !== planKey) throw Error(view.reason || '轮次、积分或硅晶库存有变化，请重新预览');
  const allowed = () => enabled() && exactAutomationId(player.worldId) === actor[0] && exactAutomationId(player.playerId) === actor[1]
    && clock(client) >= event.startTime && clock(client) < event.endTime && dayOf(clock(client)) === day;
  if (!allowed()) throw Error('活动期次或连接已变化');
  for (const [key,row] of pending) ledger.resolveKey(key,true,undefined,{expectedPendingId:row.id});
  const results = [];
  for (const step of view.steps) {
    if (!allowed() || state.scope !== scope || state.progress.round !== progress.round) break;
    let request, body, response;
    const expected = {kind:step.kind,id:step.id,round:progress.round,balances:step.rewards?.map(([id,count])=>[id,(state.stock.get(id) ?? 0)+count])};
    if (step.kind === 'open') {
      if (!state.factoryReady || state.progress.score >= progress.target || (state.stock.get(step.id) ?? 0)<step.count) break;
      request='ChipChestOpenRequest'; body={item:{itemId:step.id,num:step.count}}; response='ChipChestOpenResponse';
      Object.assign(expected,{total:state.progress.total+step.points,left:state.stock.get(step.id)-step.count});
    } else if (step.kind === 'tier') {
      if (state.claimed.includes(step.id)) continue;
      if (state.progress.score < step.need) break;
      request='WeekChipGotTaskRequest'; body={round:progress.round,taskId:step.id}; response='WeekChipGotTaskResponse';
    } else if (step.kind === 'gift') {
      if (state.freeGift?.packId !== step.id) continue;
      request='WeekChipGotFreeRequest'; body={}; response='GotRewardResponse';
      expected.paidTimes=state.gifts.find(row=>row.giftId===step.id)?.paidTimes ?? 0;
    } else {
      if (state.factoryStage !== step.id || !(state.factoryScore >= state.factoryTier?.score)) break;
      request='ChipChestGotScoreRequest'; body={}; response='ChipChestGotScoreResponse';
      expected.factoryScore=state.factoryScore;
    }
    const key = step.kind === 'tier' ? weekChipTierKey(actor,event,progress.round,step.id)
      : step.kind === 'gift' ? state.giftKey : 'week-chip-' + digest([scope,state.progress.total,expected]);
    const ticket = ledger.reserve({}, {}, {}, {uniqueKey:key, details:{scope,expected}});
    try {
      if (!allowed()) throw Object.assign(Error('活动已结束或账号已切换'), {notSent:true});
      const reply = await client.request(request,body,response,8000,{beforeSend:() => allowed()});
      if (step.kind === 'open' && allowed()) {
        if (Object.hasOwn(reply ?? {}, 'score') && natural(reply.score)) player.chipScore=reply.score;
        else if (Object.hasOwn(reply ?? {}, 'addScore') && reply.addScore === step.points && natural(player.chipScore)) player.chipScore+=reply.addScore;
      }
      if (step.kind === 'factory' && allowed() && Object.hasOwn(reply ?? {}, 'stage') && Object.hasOwn(reply,'score') &&
          natural(reply.stage) && natural(reply.score)) {
        player.chipStage=reply.stage; player.chipScore=reply.score;
      }
      const after = await readState(client,config,player);
      if (!allowed() || after.scope !== scope || !stepConfirmed(expected,after)) throw Error('扣料、积分或领奖结果待确认');
      ledger.confirm(ticket);
      results.push({label:step.label,status:'confirmed'});
      state = after;
    } catch (error) {
      if (error.notSent || error.prompt && error.request===request) ledger.cancel(ticket);
      results.push({label:step.label,status:error.notSent ? 'cancelled' : error.prompt && error.request===request ? 'rejected' : 'unknown',reason:error.message});
      break;
    }
  }
  return {results, progress:state.progress, remaining:Math.max(0,view.steps.length-results.length)};
}
