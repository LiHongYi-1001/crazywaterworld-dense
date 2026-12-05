import { clock, dayOf, itemBalance, natural, moduleOpen } from './activity-actions.mjs';
import { planTicketBatch, recruitRewardTiers, sendTargetBatch, ticketRecruitWays } from './ticket-recruitment.mjs';
import { seasonOf } from './reward-calendar.mjs';
import {exactAutomationId} from './automation-policy.mjs';
import {limitOrUnlimited} from './configured-limits.mjs';

// 只用已有券，未决数量保存在账号账本。
export async function runAntiqueTicketRecruit(client, config, { player, getSettings, ledger, enabled, report, dryRun=false }) {
  const settings = getSettings(), pref = settings?.antiqueTickets;
  const label = '藏品券招募';
  const wait = (reason,progress) => report({ label, taskKey:'antiqueTickets.enabled', skipped:true, reason,progress });
  if (!pref?.enabled || !enabled()) return dryRun ? wait('常规藏品券招募未开启') : undefined;
  if (!ledger) return wait('账号执行记录不可用');
  if (!moduleOpen(config, player, '藏品') || !config.tables?.ItemCfg?.data?.some(r=>r.id==='藏品券')) return wait('藏品券配置未确认');
  const { batchSize=1, keepTickets, dailyLimit, targetTimes=0, allowSingleTail=false } = pref;
  const world=exactAutomationId(player?.worldId), role=exactAutomationId(player?.playerId),epoch=client.connectionEpoch;
  const today = dayOf(clock(client));
  const allowed = () => {
    const current = getSettings()?.antiqueTickets;
    return enabled() && client.connected !== false && getSettings() === settings && dayOf(clock(client)) === today && current?.enabled
      && client.connectionEpoch===epoch && exactAutomationId(player?.worldId)===world && exactAutomationId(player?.playerId)===role
      && current.keepTickets === keepTickets && current.dailyLimit === dailyLimit && (current.batchSize ?? 1) === batchSize
      && (current.targetTimes??0)===targetTimes && (current.allowSingleTail??false)===allowSingleTail;
  };
  const read = async () => {
    const r = await client.request('RecruitInfoRequest', {}, 'RecruitInfoResponse');
    if (!natural(r?.antique?.recruitTimes)) throw Error('藏品搜集次数未确认');
    return { times:r.antique.recruitTimes, task:r.antique.task, tickets:await itemBalance(client,'藏品券') };
  };
  const before = await read();
  for (const [key,r] of Object.entries(ledger.keyRecords({ kinds:['antiqueTicketRecruit'], unconfirmedOnly:true }))) {
    if (r.confirmed || r.details?.kind !== 'antiqueTicketRecruit') continue;
    if (dryRun || !allowed() || r.details.world && (world!==r.details.world || role!==r.details.role))
      return wait('前次藏品券招募结果待确认，不重复消耗');
    const b=r.details.before, quantity=r.details.batchSize??1;
    if (before.times >= b.times+quantity && before.tickets <= b.tickets-quantity) { ledger.resolveKey(key,true); return wait('已核对前次耗券结果，下轮继续'); }
    return wait('前次藏品券招募结果待确认，不重复消耗');
  }
  if (!natural(keepTickets) || !natural(dailyLimit)) throw Error('藏品券限额无效');
  const remaining=limitOrUnlimited(dailyLimit)-(ledger.snapshot({includeFactoryTasks:false}).counters.antiqueTickets??0);
  const tiers=targetTimes ? recruitRewardTiers(config,'antique',seasonOf(player)) : [];
  const {quantity,reason,progress}=planTicketBatch(pref,before.task,tiers,remaining,before.tickets);
  if (!quantity) return wait(reason,progress);
  const key='antique-ticket:'+today+':'+before.times;
  if (ledger.hasKey(key)) return wait('本次搜集已记录，等待服务器更新');
  if (!allowed()) return;
  const actionLabel=label+(quantity===1?' · 单抽':' · '+quantity+' 连');
  if(dryRun)return report({label,taskKey:'antiqueTickets.enabled',planned:true,progress,
    action:{kind:'antiqueTicketRecruit',label:actionLabel,costs:[{id:'藏品券',num:quantity}]}});
  const ticket=ledger.reserve({antiqueTickets:quantity},{antiqueTickets:limitOrUnlimited(dailyLimit)},{},{uniqueKey:key,details:{kind:'antiqueTicketRecruit',
    before:{times:before.times,tickets:before.tickets},today,batchSize:quantity,...(world&&role?{world,role}:{})}});
  try {
    if (!allowed()) { ledger.cancel(ticket); return; }
    const send=(current=()=>true)=>client.request('AntiqueRecruitRequest',{type:1,way:ticketRecruitWays[quantity]},'AntiqueRecruitResponse',15000,
      {beforeSend:()=>allowed()&&current()});
    const reply=await (targetTimes?sendTargetBatch(client,'antique',before,read,send):send());
    const after=await read();
    if (!allowed() || !(reply?.recruitData?.recruitTimes >= before.times+quantity && after.times >= before.times+quantity && after.tickets <= before.tickets-quantity)) throw Error('耗券或搜集次数尚未确认');
    ledger.confirm(ticket);
    report({label:quantity===1 ? label : actionLabel,taskKey:'antiqueTickets.enabled',ok:true,status:'confirmed'});
  } catch(error) {
    if (error.notSent || error.prompt && error.request==='AntiqueRecruitRequest') ledger.cancel(ticket);
    report({label,taskKey:'antiqueTickets.enabled',ok:false,status:error.notSent?'cancelled':error.prompt?'rejected':'unknown',error:error.message});
  }
}
