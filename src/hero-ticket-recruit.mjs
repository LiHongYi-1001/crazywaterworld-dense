import { checkedAction, clock, dayOf, itemBalance, natural, read } from './activity-actions.mjs';
import { hasPendingHeroTicketRecruit, heroTicketDailyLimit, heroTicketRecruitScope } from './automation-policy.mjs';
import { recruitmentWait } from './dailies.mjs';
import { reconcileMilitaryHeroRecruit } from './military-hero-recruit.mjs';

const ticketItem = '抽卡券';
const request = 'RecruitStartRequest';
const taskKey = 'heroTickets.enabled';
const label = '英雄券招募';

export async function runHeroTicketRecruit(client, protocol, { player, getSettings, ledger, enabled, report }) {
  const pref = getSettings()?.heroTickets;
  if (!pref?.enabled || !enabled()) return;

  const note = entry => report({ label, taskKey, ...entry });
  const wait = reason => note({ skipped:true, reason });
  const scope = heroTicketRecruitScope(player);
  const militaryScope = heroTicketRecruitScope(player, { military:true });
  if (!scope || !ledger) return wait('英雄招募角色或执行记录未确认');
  if (!protocol?.RecruitStartRequest || !protocol.RecruitStartResponse) return wait('英雄招募协议未同步');
  const { keepTickets,dailyLimit } = pref;
  const records = Object.values(ledger.keyRecords());
  const pending = records.some(row => !row.confirmed && !row.expired && row.details?.scope === scope);

  const today = dayOf(clock(client));
  const allowed = () => {
    const current = getSettings()?.heroTickets;
    return enabled() && client.connected !== false && heroTicketRecruitScope(player) === scope
      && dayOf(clock(client)) === today && current?.enabled && current.keepTickets === keepTickets
      && current.dailyLimit === dailyLimit;
  };
  if (!pending && hasPendingHeroTicketRecruit(ledger, player)) {
    if (await reconcileMilitaryHeroRecruit(client, player, {ledger, enabled:allowed, report:note})) return;
    return wait('前次耗券招募结果待核对');
  }
  const used = ledger.snapshot().counters, limit = heroTicketDailyLimit(dailyLimit, used);
  if (!pending && (used.heroTickets ?? 0) >= limit) return wait('今日英雄券额度已用完');
  if (!pending) {
    const reason = recruitmentWait(await read(client,'OnWater'));
    if (reason) return wait(reason);
  }
  const inspect = async () => {
    const [info,tickets] = await Promise.all([read(client,'RecruitInfo'),itemBalance(client,ticketItem)]);
    if (!allowed()) throw Error('账号角色或招募设置已变化，等待结果核对');
    const times = info?.hero?.recruitTimes;
    if (!natural(times)) throw Error('英雄招募次数未同步');
    return { times,tickets };
  };
  const before = await inspect();
  if (!pending && before.tickets <= keepTickets) return wait('英雄招募券已达保留数量');
  const expected = { request, times:before.times+1, tickets:before.tickets-1 };
  await checkedAction({ ledger,enabled,report:note,label }, {
    scope,before,expected,label,allowed,inspect,
    counters:{ heroTickets:1 }, limits:{ heroTickets:limit },
    accept:reply => Array.isArray(reply?.reward) && reply.reward.length > 0,
    matches:(target, after) => after.times >= target.times && after.tickets === target.tickets,
    send:() => client.request(request,{ way:2 },'RecruitStartResponse',8000,{ beforeSend:() => !pending && allowed()
      && !Object.values(ledger.keyRecords()).some(row => !row.confirmed && !row.expired && row.details?.scope === militaryScope) }),
  });
}
