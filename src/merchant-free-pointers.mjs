import { limitOrUnlimited } from './configured-limits.mjs';
import { clock, dayOf, itemBalance, natural, positive, read, table, windowOpen } from './activity-actions.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { isMerchantGoalMode } from './merchant-presets.mjs';

export const MERCHANT_POINTER = '海商王加速';
const periodId = event => event.startTime + ':' + event.period;
const sourceKey = event => 'merchant-free-pointers:' + periodId(event);
const identityOf = player => [player?.worldId,player?.playerId,player?.guildId].map(exactAutomationId);

function pointerRecords(view, event) {
  const key = periodId(event);
  return Object.values(view?.keyRecords?.({details:{scope:['merchant-advance:merchant:'+key,'merchant:'+key]}}) ?? {})
    .filter(({details}) => {
      const action = details?.expected;
      return (action?.kind === 'speed' || action?.request === 'TradeSpeedRequest') && positive(action.useNum);
    });
}

const countUsed = records => records.reduce((sum,row)=>sum+row.details.expected.useNum,0);

function sameSource(snapshot, player) {
  const [world,role,guild] = identityOf(player);
  return !!(world && role && guild && snapshot?.world === world && snapshot.role === role && snapshot.guild === guild);
}

export function merchantPointerBudget(ledger, event, options, player, time, stock) {
  const budget = view => {
    const records = pointerRecords(view,event);
    const used = countUsed(records);
    const day = dayOf(time);
    const todayUsed = countUsed(records.filter(row=>positive(row.details.attemptedAt)&&dayOf(row.details.attemptedAt)===day));
    const counter = view?.snapshot?.({includeFactoryTasks:false})?.counters?.merchantSpeedUsed ?? 0;
    const limit = isMerchantGoalMode(options.mode) && natural(options.speedPeriodLimit) && options.speedPeriodLimit > 0 ? options.speedPeriodLimit : null;
    const dailyRemaining = Math.max(0,(limitOrUnlimited(options.speedDailyLimit) ?? 0)-Math.max(counter,todayUsed));
    const periodRemaining = limit === null ? Infinity : Math.max(0,limit-used);
    let free = null;
    if (options.mode === 'eventFree') {
      const record = view?.keyRecords?.({names:[sourceKey(event)]})?.[sourceKey(event)]?.details;
      if (sameSource(record,player) && record.day===day && [stock,record.used,record.available,record.stock].every(natural)
        && record.available<=record.stock && used>=record.used) {
        free = Math.min(record.available-(used-record.used),stock-(record.stock-record.available));
      }
    }
    const freeRemaining = free===null ? null : Math.max(0,free);
    return {records,used,limit,todayUsed:Math.max(counter,todayUsed),dailyRemaining,freeRemaining,periodRemaining,
      freeFunded:free!==null && free>=0,
      remaining:Math.min(dailyRemaining,periodRemaining,options.mode==='eventFree' ? freeRemaining ?? 0 : Infinity)};
  };
  return ledger?.withReadView ? ledger.withReadView(budget) : budget(ledger);
}

function pointersFrom(rows, claimed, rewardField) {
  let count = 0;
  for (const row of rows) {
    if (!claimed(row)) continue;
    const rewards = row[rewardField];
    if (!Array.isArray(rewards)) return null;
    for (const reward of rewards) if (reward?.[0] === MERCHANT_POINTER) {
      if (!natural(reward[1])) return null;
      count += reward[1];
    }
  }
  return natural(count) ? count : null;
}

// 原库存先隔开。只有领取标记与背包增量同时支持时，才把新到的针计为免费。
export async function observeMerchantFreePointers(client, config, event, info, ledger, player, allowed) {
  const at = clock(client), day = dayOf(at), [world,role,guild] = identityOf(player);
  if (!ledger || !world || !role || !guild || BigInt(guild)%1000n===0n || info?.period !== event.period
    || !windowOpen(event,at) || !allowed()) return null;
  const key = sourceKey(event);
  const before = ledger.keyRecord(key);
  const records = pointerRecords(ledger,event);
  if (records.some(row=>!row.confirmed)) return null;
  const used = countUsed(records);
  const passRows = table(config,'TradePassCfg').filter(row=>row.period === event.period);
  const taskRows = table(config,'TradeGuildTaskCfg'), reportRows = table(config,'TradeDayRewardCfg');
  if (!passRows.length || !taskRows.length || !reportRows.length ||
    !natural(info.gotReportRwdId) || !natural(info.player?.buySpeedTimes)) return null;
  const pass = await read(client,'BattlePass',{type:3});
  const task = info.guildTask ?? (await read(client,'TradeTask')).guildTask;
  if (!Array.isArray(pass.got) || !Array.isArray(task?.gotTaskId) || !positive(pass.endTime) ||
    new Set(pass.got.map(row=>row.id)).size!==pass.got.length) return null;
  const tier = new Map(pass.got.map(row=>[row.id,row]));
  const taskIds = new Set(task.gotTaskId);
  const freePass = pointersFrom(passRows,row=>tier.get(row.rwdId)?.freeGot===true,'freeReward');
  const paidPass = pointersFrom(passRows,row=>tier.get(row.rwdId)?.payGot===true,'payReward');
  const guildTasks = pointersFrom(taskRows,row=>taskIds.has(row.id),'rewards');
  const reports = pointersFrom(reportRows,row=>row.id<=info.gotReportRwdId,'rewards');
  if (![freePass,paidPass,guildTasks,reports].every(natural)) return null;
  const stock = await itemBalance(client,MERCHANT_POINTER);
  const current = ledger.keyRecord(key);
  const currentRecords = pointerRecords(ledger,event);
  if (!allowed() || dayOf(clock(client)) !== day || !windowOpen(event,clock(client)) ||
    JSON.stringify(before) !== JSON.stringify(current) ||
    currentRecords.some(row=>!row.confirmed) || countUsed(currentRecords)!==used) return null;
  const previous = current?.details, bought = info.player.buySpeedTimes;
  let available = 0;
  if (sameSource(previous,player) && previous.passEnd === pass.endTime) {
    if (![previous.day,previous.used,previous.available,previous.stock,previous.freePass,previous.paidPass,
      previous.guildTasks,previous.reports,previous.bought].every(natural) || previous.available>previous.stock) return null;
    const sameDay = day === previous.day;
    if (day < previous.day || used < previous.used || freePass < previous.freePass || paidPass < previous.paidPass ||
      guildTasks < previous.guildTasks || sameDay && (reports < previous.reports || bought < previous.bought)) return null;
    const earned = sameDay ? freePass-previous.freePass+guildTasks-previous.guildTasks+reports-previous.reports : 0;
    const other = paidPass-previous.paidPass+bought-(sameDay?previous.bought:0);
    available = Math.max(0,Math.min(previous.available+earned-(used-previous.used),stock-(previous.stock-previous.available+other)));
  }
  const snapshot = {kind:'merchantFreePointers',world,role,guild,day,passEnd:pass.endTime,stock,used,available,
    freePass,paidPass,guildTasks,reports,bought};
  if (current) {
    if (Object.keys(snapshot).some(field=>snapshot[field]!==previous?.[field]))
      ledger.resolveKey(key,true,snapshot,{expectedRecordId:current.id});
  } else ledger.confirm(ledger.reserve({},{},{},{uniqueKey:key,details:snapshot}));
  return snapshot;
}

export function merchantFreePointerSnapshot(ledger,event) {
  return ledger?.keyRecord?.(sourceKey(event))?.details;
}
