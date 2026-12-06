import { checkedAction, itemBalance, natural, positive, read, table, waiting } from './activity-actions.mjs';
import { hasPendingHeroTicketRecruit, heroTicketDailyLimit, heroTicketRecruitScope } from './automation-policy.mjs';
import { recruitmentWait } from './dailies.mjs';

const ticketItem = '抽卡券';
const request = 'RecruitStartRequest';
const label = '使用 1 张英雄招募卡单抽';
const recruitmentScope = player => heroTicketRecruitScope(player, { military:true });
const pendingRecruitment = (ledger, scope) => Object.entries(ledger.keyRecords({ details:{scope}, pendingOnly:true }))
  .find(([,row]) => !row.confirmed && !row.expired && row.details?.scope === scope);
const matches = (expected, after) => after.recruits === expected?.recruits && after.balance === expected?.balance;

async function recruitmentState(client) {
  const [{hero}, balance] = await Promise.all([read(client, 'RecruitInfo'), itemBalance(client, ticketItem)]);
  if (!natural(hero?.recruitTimes)) throw Error('英雄招募累计次数未同步');
  return {recruits:hero.recruitTimes, balance};
}

export async function planMilitaryHeroRecruit(client, protocol, config, player, { settings, ledger, subjectId }) {
  const scope = recruitmentScope(player);
  const wait = (reason, pending = false) => ({actions:[], notes:[reason], pending});
  if (!scope) return wait('英雄招募角色尚未确认');
  if (pendingRecruitment(ledger, scope)) return wait('前次耗券招募结果待确认', true);
  if (!protocol?.RecruitStartRequest || !protocol?.RecruitStartResponse) return wait('英雄招募协议待同步');
  if (hasPendingHeroTicketRecruit(ledger, player)) return wait('前次常规英雄招募结果待核对');

  const subject = table(config, 'CrossRankSubjectCfg').find(row => row.subjectId === subjectId);
  const score = table(config, 'CrossRankAccessCfg').find(row => row.accessId === '英雄招募')?.score;
  if (!positive(score) || !Array.isArray(subject?.accessArr)
    || !subject.accessArr.some(group => Array.isArray(group) && group.includes('英雄招募')))
    return wait('本场英雄招募计分规则待确认');
  const { keepTickets, dailyLimit } = settings.heroTickets;
  if (dailyLimit === 0) return wait('「英雄招募」每日最多消耗为 0');
  const used = ledger.snapshot().counters, limit = heroTicketDailyLimit(dailyLimit, used);
  if ((used.heroTickets ?? 0) >= limit) return wait('今日英雄招募耗券额度已用完');
  try {
    const reason = recruitmentWait(await read(client, 'OnWater'));
    if (reason) return wait(reason);
    const before = await recruitmentState(client);
    if (before.balance <= keepTickets) return wait('英雄招募券已达保留数量');
    return {actions:[{kind:'heroTicketRecruit', request, label:label + ' · 预计 +' + score + ' 分', costs:[{id:ticketItem,num:1}]}],
      notes:[], before, limit};
  } catch (error) { return wait(error.message); }
}

export async function reconcileMilitaryHeroRecruit(client, player, {ledger, enabled, report}) {
  const scope = recruitmentScope(player);
  const pending = scope && pendingRecruitment(ledger, scope);
  if (!pending) return false;
  const [key, record] = pending, epoch = client.connectionEpoch;
  const allowed = () => enabled() && client.connected !== false && client.connectionEpoch === epoch && recruitmentScope(player) === scope;
  if (!allowed()) return true;
  const after = await recruitmentState(client).catch(() => null);
  if (allowed() && after && matches(record.details.expected, after) && ledger.resolveKey(key, true, undefined, {expectedPendingId:record.id})) {
    report({label, ok:true, status:'confirmed', reason:'已回读确认前次耗券招募'});
  } else if (allowed()) report({label, skipped:true, reason:'前次耗券招募结果待确认'});
  return true;
}

export async function runMilitaryHeroRecruit(client, protocol, config, player, {getSettings, subjectId, ledger, enabled, beforeAction, report}) {
  const ctx = {ledger, enabled, report, label};
  const plan = await planMilitaryHeroRecruit(client, protocol, config, player, {settings:getSettings(), ledger, subjectId});
  if (plan.pending) return reconcileMilitaryHeroRecruit(client, player, ctx);
  const [action] = plan.actions;
  if (!action) return waiting(ctx, plan.notes[0]);
  await beforeAction(action);
  const scope = recruitmentScope(player);
  const inspect = () => recruitmentState(client);
  const before = plan.before;
  const allowed = () => enabled() && recruitmentScope(player) === scope;
  const expected = {request, recruits:before.recruits + 1, balance:before.balance - 1};
  await checkedAction(ctx, {scope, before, expected, label, allowed, inspect,
    counters:{heroTickets:1}, limits:{heroTickets:plan.limit}, matches,
    accept:reply => Array.isArray(reply?.reward) && reply.reward.length > 0,
    send:() => client.request(request, {way:2}, 'RecruitStartResponse', 8000, {beforeSend:() => {
      if (!allowed() || pendingRecruitment(ledger, heroTicketRecruitScope(player)))
        throw Object.assign(Error('军备招募条件已变化'), {notSent:true});
      return true;
    }}),
  });
}
