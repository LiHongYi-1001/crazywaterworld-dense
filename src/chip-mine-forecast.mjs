import { natural, positive, table } from './activity-actions.mjs';
import { sailingToMine } from './chip-mine-slots.mjs';
import { crystalPoints } from './week-chip.mjs';

// 游戏「硅矿争夺」说明中的驻矿产奖间隔。不含行军时间。
const REWARD_SECONDS = 15 * 60;
const PROBABILITY_BASE = 10_000;

function rewardWeight(rule) {
  if (!Array.isArray(rule?.reward) || !Array.isArray(rule.probability) || !rule.reward.length ||
      rule.reward.length !== rule.probability.length) return null;
  let weight = 0;
  for (const [index, item] of rule.reward.entries()) {
    const [id, count] = Array.isArray(item) ? item : [];
    const probability = rule.probability[index], points = crystalPoints.get(id);
    if (points === undefined || !positive(count) || !natural(probability) || probability > PROBABILITY_BASE) return null;
    weight += points * count * probability;
  }
  return natural(weight) ? weight : null;
}

function rewardsBeforeRecall(fleetId, collected, policy) {
  if (!policy.enabled || !policy.recall || !policy.fleetIds.includes(fleetId)) return Infinity;
  const mode = policy.fleetReturnModes?.[fleetId] ?? 'inherit';
  const target = mode === 'afterReward' ? 1 : mode === 'inherit' ? policy.recallAfterRewards : null;
  if (!positive(target)) return Infinity;
  return natural(collected) ? Math.max(0, target - collected) : null;
}

export function forecastChipMine(state, config, policy, now, activityEndAt) {
  if (state.reason) return { reason:state.reason };
  const { myRewardTimes:used, maxRewardTimes:max, rewardResetTime:resetAt } = state.reward ?? {};
  if (![used, max].every(natural) || used > max || !positive(resetAt) || resetAt <= now)
    return { reason:'奖励周期或剩余次数待同步' };
  const cutoff = positive(activityEndAt) ? Math.min(activityEndAt, resetAt) : resetAt;
  if (cutoff <= now) return { reason:'活动已结束，请刷新' };

  const rules = new Map(table(config, 'ChipMineCfg').map(rule=>[rule.qualityIndex, rule]));
  const ownSlots = new Map();
  for (const mine of state.mines) for (const [id, position] of mine.ownSlots) {
    ownSlots.set(id, ownSlots.has(id) ? null : { mine, position });
  }
  const fleetCounts = new Map();
  for (const {buildingId} of state.fleets) fleetCounts.set(buildingId, (fleetCounts.get(buildingId) ?? 0) + 1);
  const recalls = new Set(state.actions.filter(action=>policy.enabled && action.kind === 'chipMineRecall').map(action=>action.buildingId));
  const dispatches = state.actions.filter(action=>['chipMine','chipMineCombat'].includes(action.kind));
  const petrol = dispatches.flatMap(action=>action.costs ?? []).reduce((sum, cost)=>sum + (cost.id === '汽油' ? cost.num : 0), 0);
  const rows = [];

  function addFleet(fleetId, mine, status, { firstAt = null, limit = 0, reason = '', latestArrivalAt = null } = {}) {
    const rule = rules.get(mine?.color), weight = rewardWeight(rule);
    if (firstAt !== null && firstAt >= cutoff) reason = '截止前来不及产奖';
    rows.push({ fleetId, grid:mine?.gridId ?? null, mineName:rule?.name ?? null, status, firstAt,
      latestArrivalAt, reason, times:0, weight, limit, nextAt:firstAt });
  }

  for (const fleet of state.fleets) {
    const id = fleet.buildingId, slot = ownSlots.get(id);
    const target = state.mineList?.get(String(fleet.targetGridIdx));
    const inMine = positive(fleet.chipWar?.rewardTs) && positive(fleet.curGridIdx);
    const onRoute = target && sailingToMine(fleet, target.gridId);
    if (!inMine && !onRoute) continue;
    const mine = inMine ? slot?.mine ?? state.mineList?.get(String(fleet.curGridIdx)) : target;
    if (recalls.has(id)) { addFleet(id, mine, '拟撤回'); continue; }
    const status = inMine ? '在矿' : '在途';
    if (fleetCounts.get(id) !== 1) { addFleet(id, mine, status, {reason:'舰队身份待核对'}); continue; }
    if (inMine) {
      const limit = rewardsBeforeRecall(id, slot?.position.player.rewardTimes, policy);
      if (slot?.mine.gridId !== fleet.curGridIdx || ![1,5].includes(fleet.state) || fleet.chipWar.rewardTs <= now || limit === null) {
        addFleet(id, mine, status, {reason:'矿位、已产奖次数或下次产奖时间待核对'});
      } else {
        addFleet(id, mine, status, {firstAt:fleet.chipWar.rewardTs, limit,
          reason:limit === 0 ? '已达本队撤回次数' : ''});
      }
    } else if (state.slotReservations?.some(row=>row.fleetId === id && (row.pending || row.kind === 'chipMineCombat'))) {
      addFleet(id, mine, status, {reason:'派遣或矿战结果待确认'});
    } else if (!positive(fleet.moveEndTs) || fleet.moveEndTs <= now) {
      addFleet(id, mine, status, {reason:'抵达时间待核对'});
    } else {
      addFleet(id, mine, status, {firstAt:fleet.moveEndTs + REWARD_SECONDS, limit:rewardsBeforeRecall(id, 0, policy)});
    }
  }

  for (const action of dispatches) {
    const mine = state.mineList?.get(String(action.grid)) ?? { gridId:action.grid };
    const combat = action.kind === 'chipMineCombat';
    const latestArrivalAt = cutoff - REWARD_SECONDS - 1;
    addFleet(action.buildingId, mine, combat ? '拟抢占' : '拟派遣', {
      latestArrivalAt:latestArrivalAt >= now ? latestArrivalAt : null,
      reason:latestArrivalAt < now ? '截止前不足一轮' : combat ? '行军时间和矿战结果待确认' : '行军时间待确认',
    });
  }

  // 逐次按产奖时刻分配全账号的剩余奖励额度。同一时刻先算已驻矿的队伍。
  const remaining = max - used;
  let times = 0, lastAt = null;
  while (times < remaining) {
    let next;
    for (const row of rows) {
      if (row.nextAt === null || row.nextAt >= cutoff || row.times >= row.limit) continue;
      if (!next || row.nextAt < next.nextAt || (row.nextAt === next.nextAt && row.status === '在矿' && next.status !== '在矿')) next = row;
    }
    if (!next) break;
    next.times++;
    times++;
    lastAt = next.nextAt;
    next.nextAt += REWARD_SECONDS;
  }
  const weighted = rows.some(row=>row.times > 0 && row.weight === null) ? null
    : rows.reduce((sum,row)=>sum + row.times * (row.weight ?? 0),0);
  return { cutoff, remaining, times, points:weighted === null ? null : weighted / PROBABILITY_BASE,
    finishAt:times === remaining ? lastAt : null, plannedDispatches:dispatches.length, petrol,
    rows:rows.map(({weight, limit, nextAt, ...row})=>({ ...row,
      pointsPerReward:weight === null ? null : weight / PROBABILITY_BASE,
    })),
  };
}
