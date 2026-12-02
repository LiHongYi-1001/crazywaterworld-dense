import { checkedAction, clock, dayOf, itemBalance, natural, read } from './activity-actions.mjs';
import { heroTicketDailyLimit, heroTicketRecruitScope } from './automation-policy.mjs';
import { recruitmentWait } from './dailies.mjs';
import { reconcileMilitaryHeroRecruit } from './military-hero-recruit.mjs';
import { planTicketBatch, recruitRewardTiers, sendTargetBatch, ticketRecruitWays } from './ticket-recruitment.mjs';
import { seasonOf } from './reward-calendar.mjs';

const ticketItem = '抽卡券';
const request = 'RecruitStartRequest';
const taskKey = 'heroTickets.enabled';
const label = '英雄券招募';

export async function runHeroTicketRecruit(client, protocol, { config, player, getSettings, ledger, enabled, report, dryRun=false }) {
  const pref = getSettings()?.heroTickets;
  const note = entry => report({ label, taskKey, ...entry });
  const wait = (reason,progress) => note({ skipped:true, reason,progress });
  if (!pref?.enabled || !enabled()) return dryRun ? wait('常规英雄券招募未开启') : undefined;
  const scope = heroTicketRecruitScope(player);
  const militaryScope = heroTicketRecruitScope(player, { military:true });
  if (!scope || !ledger) return wait('英雄招募角色或执行记录未确认');
  if (!protocol?.RecruitStartRequest || !protocol.RecruitStartResponse) return wait('英雄招募协议未同步');
  const { keepTickets,dailyLimit,batchSize=1,targetTimes=0,allowSingleTail=false } = pref;
  const records = Object.values(ledger.keyRecords({ details:{scope}, unconfirmedOnly:true }));
  const pending = records.some(row => !row.confirmed && !row.details?.superseded && row.details?.scope === scope);
  if (dryRun && pending) return wait('前次英雄耗券结果待确认');

  const today = dayOf(clock(client)), epoch=client.connectionEpoch;
  const militaryPending=() => Object.values(ledger.keyRecords({ details:{scope:militaryScope}, unconfirmedOnly:true }))
    .some(row=>!row.confirmed&&!row.expired&&row.details?.scope===militaryScope);
  const allowed = () => {
    const current = getSettings()?.heroTickets;
    return enabled() && client.connected !== false && client.connectionEpoch===epoch && heroTicketRecruitScope(player) === scope
      && dayOf(clock(client)) === today && current?.enabled && current.keepTickets === keepTickets
      && current.dailyLimit === dailyLimit && (current.batchSize ?? 1) === batchSize
      && (current.targetTimes??0)===targetTimes && (current.allowSingleTail??false)===allowSingleTail;
  };
  if (!pending && militaryPending()) {
    if (!dryRun && await reconcileMilitaryHeroRecruit(client, player, {ledger, enabled:allowed, report:note})) return;
    return wait('前次耗券招募结果待核对');
  }
  const used = ledger.snapshot({includeFactoryTasks:false}).counters, limit = heroTicketDailyLimit(dailyLimit, used);
  const remaining = limit - (used.heroTickets ?? 0);
  if (!targetTimes && !pending && remaining < batchSize) return wait(remaining <= 0 ? '今日英雄券额度已用完' : '今日英雄券剩余额度不足 '+batchSize+' 张');
  if (!pending) {
    const reason = recruitmentWait(await read(client,'OnWater'));
    if (reason) return wait(reason);
  }
  const inspect = async () => {
    const [info,tickets] = await Promise.all([read(client,'RecruitInfo'),itemBalance(client,ticketItem)]);
    if (!allowed()) throw Error('账号角色或招募设置已变化，等待结果核对');
    const times = info?.hero?.recruitTimes;
    if (!natural(times)) throw Error('英雄招募次数未同步');
    return { times,tickets,task:info.hero.task };
  };
  const before = await inspect();
  const tiers = targetTimes ? recruitRewardTiers(config,'hero',seasonOf(player)) : [];
  const {quantity,progress,reason}=planTicketBatch(pref,before.task,tiers,remaining,before.tickets);
  if (!pending && !quantity) return wait(reason,progress);
  const actionLabel=quantity>1 ? label+' · '+quantity+' 连' : label+' · 单抽';
  if (dryRun) return note({planned:true,progress,action:{kind:'heroTicketRecruit',label:actionLabel,costs:[{id:ticketItem,num:quantity}]}});
  const expected = { request, times:before.times+quantity, tickets:before.tickets-quantity };
  const send=(current=()=>true)=>client.request(request,{way:ticketRecruitWays[quantity]},'RecruitStartResponse',8000,
    {beforeSend:()=>!pending&&allowed()&&current()&&!militaryPending()});
  await checkedAction({ ledger,enabled,report:note,label }, {
    scope,before:{times:before.times,tickets:before.tickets},expected,label:quantity===1 ? label : actionLabel,allowed,inspect,
    counters:{ heroTickets:quantity }, limits:{ heroTickets:limit },
    accept:reply => Array.isArray(reply?.reward) && reply.reward.length > 0 && (quantity===1 || reply.recruitData?.recruitTimes>=expected.times),
    matches:(target, after) => after.times >= target.times && after.tickets === target.tickets,
    send:()=>targetTimes ? sendTargetBatch(client,'hero',before,inspect,send) : send(),
  });
}
