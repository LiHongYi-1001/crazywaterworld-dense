import { clock, dayOf, itemBalance, natural, moduleOpen } from './activity-actions.mjs';
import { ticketRecruitWays } from './ticket-recruitment.mjs';

// 只用已有券，未决数量保存在账号账本。
export async function runAntiqueTicketRecruit(client, config, { player, getSettings, ledger, enabled, report }) {
  const settings = getSettings(), pref = settings?.antiqueTickets;
  const label = '藏品券招募';
  const wait = reason => report({ label, taskKey:'antiqueTickets.enabled', skipped:true, reason });
  if (!pref?.enabled || !enabled()) return;
  if (!ledger) return wait('账号执行记录不可用');
  if (!moduleOpen(config, player, '藏品') || !config.tables?.ItemCfg?.data?.some(r=>r.id==='藏品券')) return wait('藏品券配置未确认');
  const { batchSize=1, keepTickets, dailyLimit } = pref;
  const way = ticketRecruitWays[batchSize];
  if (!way) return wait('藏品招募批量设置无效');
  const today = dayOf(clock(client));
  const allowed = () => {
    const current = getSettings()?.antiqueTickets;
    return enabled() && client.connected !== false && getSettings() === settings && dayOf(clock(client)) === today && current?.enabled
      && current.keepTickets === keepTickets && current.dailyLimit === dailyLimit && (current.batchSize ?? 1) === batchSize;
  };
  const read = async () => {
    const r = await client.request('RecruitInfoRequest', {}, 'RecruitInfoResponse');
    if (!natural(r?.antique?.recruitTimes)) throw Error('藏品搜集次数未确认');
    return { times:r.antique.recruitTimes, tickets:await itemBalance(client,'藏品券') };
  };
  const before = await read();
  for (const [key,r] of Object.entries(ledger.keyRecords({ kinds:['antiqueTicketRecruit'], unconfirmedOnly:true }))) {
    if (r.confirmed || r.details?.kind !== 'antiqueTicketRecruit') continue;
    const b=r.details.before, quantity=r.details.batchSize??1;
    if (before.times >= b.times+quantity && before.tickets <= b.tickets-quantity) { ledger.resolveKey(key,true); return wait('已核对前次耗券结果，下轮继续'); }
    return wait('前次藏品券招募结果待确认，不重复消耗');
  }
  if (!natural(keepTickets) || !natural(dailyLimit)) throw Error('藏品券限额无效');
  if (!dailyLimit) return wait('每日耗券上限为0');
  if ((ledger.snapshot().counters.antiqueTickets??0)+batchSize > dailyLimit) return wait('今日藏品券剩余额度不足 '+batchSize+' 张');
  if (before.tickets-batchSize < keepTickets) return wait('预留后不足 '+batchSize+' 张藏品券');
  const key='antique-ticket:'+today+':'+before.times;
  if (ledger.hasKey(key)) return wait('本次搜集已记录，等待服务器更新');
  if (!allowed()) return;
  const ticket=ledger.reserve({antiqueTickets:batchSize},{antiqueTickets:dailyLimit},{},{uniqueKey:key,details:{kind:'antiqueTicketRecruit',before,today,batchSize}});
  try {
    if (!allowed()) { ledger.cancel(ticket); return; }
    const reply=await client.request('AntiqueRecruitRequest',{type:1,way},'AntiqueRecruitResponse',15000,{beforeSend:allowed});
    const after=await read();
    if (!(reply?.recruitData?.recruitTimes >= before.times+batchSize && after.times >= before.times+batchSize && after.tickets <= before.tickets-batchSize)) throw Error('耗券或搜集次数尚未确认');
    ledger.confirm(ticket);
    report({label:batchSize===1 ? label : label+' · '+batchSize+' 连',taskKey:'antiqueTickets.enabled',ok:true,status:'confirmed'});
  } catch(error) {
    if (error.notSent || error.prompt && error.request==='AntiqueRecruitRequest') ledger.cancel(ticket);
    report({label,taskKey:'antiqueTickets.enabled',ok:false,status:error.notSent?'cancelled':error.prompt?'rejected':'unknown',error:error.message});
  }
}
