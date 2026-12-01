import { checkedAction, clock, hasReward, natural, positive, table } from './activity-actions.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { seasonOf } from './reward-calendar.mjs';

const label = '竞技场冲榜奖励';
const request = 'GotTopBonusRequest';

export function arenaTopBonusPlan(info, config, player, now) {
  const role = exactAutomationId(player?.playerId), world = exactAutomationId(player?.worldId);
  const season = seasonOf(player);
  const endTime = info?.bonusEndTime, bestRank = info?.topBonusRank, claimed = info?.gotBonusRank;
  if (!role || !world || !season || exactAutomationId(info?.myself?.id) !== role ||
      !positive(endTime) || !natural(bestRank) || !Array.isArray(claimed) || !claimed.every(positive)) {
    return { tiers:[], reason:'冲榜奖励期次、名次或领取状态待同步' };
  }
  const scope = `arena-top:${world}:${role}:${endTime}`;
  const rows = table(config, 'ArenaTopBonusCfg');
  const tierSeason = Math.max(1, ...rows.filter(row=>row.season<=season).map(row=>row.season));
  const configured = rows.filter(row=>row.season===tierSeason && positive(row.rank) && row.reward?.length);
  const tiers = bestRank > 0 ? configured.filter(row=>row.rank>=bestRank && !claimed.includes(row.rank))
    .map(row=>row.rank).sort((a,b)=>a-b) : [];
  const open = now < endTime;
  const reason = !configured.length ? '当前赛季冲榜档位待同步' : !tiers.length ? '暂无已达标未领档位' : '';
  return { scope, endTime, bestRank, open, claimed, tiers:[...new Set(tiers)], reason };
}

export async function claimArenaTopBonus(client, config, { player, enabled, ledger, report }) {
  const wait = reason => report({ label, skipped:true, reason });
  if (!ledger) return wait('冲榜领奖记录不可用');
  const inspect = async () => arenaTopBonusPlan(
    await client.request('ArenaInfoRequest', {}, 'ArenaInfoResponse', 8000), config, player, clock(client)
  );
  let state = await inspect();
  if (!state.scope) return wait(state.reason);
  const scope = state.scope;
  const matches = (expected, after) => after.scope === scope && after.claimed?.includes(expected?.rank);
  for (const [key, record] of Object.entries(ledger.keyRecords({ details:{ scope }, unconfirmedOnly:true }))) {
    if (record.confirmed || record.details?.scope !== scope) continue;
    if (!matches(record.details.expected, state)) return wait('前次冲榜奖励领取结果待确认');
    ledger.resolveKey(key, true);
    report({ label:`${label} · 第 ${record.details.expected.rank} 名档`, ok:true, status:'confirmed', reason:'已回读确认前次领取' });
  }
  if (!state.tiers.length) return wait(state.reason);
  for (const rank of state.tiers) {
    const permitted = () => enabled() && client.connected !== false && state.scope === scope && state.tiers.includes(rank);
    if (!permitted()) break;
    const tierLabel = `${label} · 第 ${rank} 名档`;
    let confirmed = false;
    await checkedAction({ ledger, enabled, label:tierLabel, report(entry) { confirmed = entry.ok === true; report(entry); } }, {
      scope, before:{}, expected:{ request, rank }, label:tierLabel, allowed:permitted,
      send:() => client.request(request, { rank }, 'GotRewardResponse', 8000, { beforeSend:permitted }),
      inspect:async () => { state = await inspect(); return state; }, matches, accept:hasReward,
    });
    if (!confirmed) break;
  }
}
