import { clock, dayOf, itemBalance, natural, moduleOpen } from './activity-actions.mjs';

// 只用已有券单抽；免费、视频与付费购买完全分开。未决结果跨重启留在账号账本。
export async function runAntiqueTicketRecruit(client, config, { player, getSettings, ledger, enabled, report }) {
  const settings = getSettings(), pref = settings?.antiqueTickets;
  const label = '藏品券招募';
  const wait = reason => report({ label, taskKey:'antiqueTickets.enabled', skipped:true, reason });
  if (!pref?.enabled || !enabled()) return;
  if (!ledger) return wait('账号执行记录不可用');
  if (!moduleOpen(config, player, '藏品') || !config.tables?.ItemCfg?.data?.some(r=>r.id==='藏品券')) return wait('藏品券配置未确认');
  const today = dayOf(clock(client));
  const allowed = () => enabled() && client.connected !== false && getSettings() === settings && dayOf(clock(client)) === today;
  const read = async () => {
    const r = await client.request('RecruitInfoRequest', {}, 'RecruitInfoResponse');
    if (!natural(r?.antique?.recruitTimes)) throw Error('藏品搜集次数未确认');
    return { times:r.antique.recruitTimes, tickets:await itemBalance(client,'藏品券') };
  };
  let before = await read();
  for (const [key,r] of Object.entries(ledger.keyRecords())) {
    if (r.confirmed || r.details?.kind !== 'antiqueTicketRecruit') continue;
    const b=r.details.before;
    if (before.times >= b.times+1 && before.tickets <= b.tickets-1) { ledger.resolveKey(key,true); return wait('已核对前次耗券结果，下轮继续'); }
    return wait('前次藏品券招募结果待确认，不重复消耗');
  }
  if (!natural(pref.keepTickets) || !natural(pref.dailyLimit)) throw Error('藏品券限额无效');
  if (pref.dailyLimit === 0) return wait('每日耗券上限为0');
  if (before.tickets-1 < pref.keepTickets) return wait('藏品券已达保留数量');
  const key='antique-ticket:'+today+':'+before.times;
  if (ledger.hasKey(key)) return wait('本次搜集已记录，等待服务器更新');
  if (!allowed()) return;
  const ticket=ledger.reserve({antiqueTickets:1},{antiqueTickets:pref.dailyLimit},{},{uniqueKey:key,details:{kind:'antiqueTicketRecruit',before,today}});
  try {
    if (!allowed()) { ledger.cancel(ticket); return; }
    const reply=await client.request('AntiqueRecruitRequest',{type:1,way:2},'AntiqueRecruitResponse',15000,{beforeSend:allowed});
    const after=await read();
    if (!(reply?.recruitData?.recruitTimes >= before.times+1 && after.times >= before.times+1 && after.tickets <= before.tickets-1)) throw Error('耗券或搜集次数尚未确认');
    ledger.confirm(ticket);
    report({label,taskKey:'antiqueTickets.enabled',ok:true,status:'confirmed'});
  } catch(error) {
    if (error.notSent || error.prompt && error.request==='AntiqueRecruitRequest') ledger.cancel(ticket);
    report({label,taskKey:'antiqueTickets.enabled',ok:false,status:error.notSent?'cancelled':error.prompt?'rejected':'unknown',error:error.message});
  }
}
