import { createHash } from 'node:crypto';
import { exactAutomationId } from './automation-policy.mjs';
import { beijingDay } from './automation-settings.mjs';

const limitReached = '今日已开始一轮自动推进，等待北京时间零点';

function roundScope(player, activity, target) {
  const worldId = exactAutomationId(player?.worldId), playerId = exactAutomationId(player?.playerId);
  if (!worldId || !playerId) return null;
  return [worldId, playerId, activity, target ?? 'all'].join(':');
}

function counterName(scope) {
  return 'advanceRound_' + createHash('sha256').update(scope).digest('hex').slice(0, 24);
}

export function advanceRoundsUsed(usage, player, activity, target) {
  const scope = roundScope(player, activity, target);
  return scope && usage?.day ? usage.counters?.[counterName(scope)] ?? 0 : null;
}

export function advanceRoundBlocker(usage, runs, player, activity, target, oncePerDay) {
  if (!oncePerDay) return '';
  const scope = roundScope(player, activity, target), used = advanceRoundsUsed(usage, player, activity, target);
  if (used === null) return '无法确认自动推进所属角色或当日轮次';
  const run = runs?.get(scope);
  return used >= 1 && !(run?.day === usage.day && run.started) ? limitReached : '';
}

// runs 属于一次挂机，断线重连沿用。账本计数则按角色、目标和北京时间日期持久化。
export function dailyAdvanceRound(ledger, runs, player, activity, target, oncePerDay) {
  const scope = roundScope(player, activity, target);
  if (!ledger || !runs || !scope) {
    if (oncePerDay) throw Error('无法确认自动推进所属角色或当日轮次');
    return null;
  }
  const usage = ledger.snapshot({includeFactoryTasks:false});
  const day = usage.day, counter = counterName(scope);
  const checkpointKey = activity==='pirate' ? 'pirate-round:'+scope+':'+day : null;
  const checkpoint=checkpointKey && ledger.keyRecord?.(checkpointKey)?.details;
  const opened=checkpointKey && (usage.counters?.[counter]??0)>0 &&
    (checkpoint?.started || Object.values(ledger.keyRecords?.({kinds:['pirateFirst'],details:{'advanceRound.scope':scope,'advanceRound.day':day}})??{}).some(row=>
      row.details?.kind==='pirateFirst'&&row.details.advanceRound?.scope===scope&&row.details.advanceRound.day===day));
  let run = runs.get(scope);
  if (run?.day !== day) {
    run = { day, started:!!opened };
    runs.set(scope, run);
  }
  const current = () => roundScope(player, activity, target) === scope && (ledger.reservationNow
    ? beijingDay(ledger.reservationNow()) === day : ledger.snapshot({includeFactoryTasks:false}).day === day);
  const reasonFor = snapshot => oncePerDay && !run.started && (snapshot.counters?.[counter] ?? 0) >= 1
    ? limitReached : '';
  return {
    day,scope,
    current,
    reason:checkpoint?.progress?.finished && oncePerDay ? '今日海盗首杀已结束，等待北京时间零点' : reasonFor(usage),
    reservation() {
      const known = ledger.snapshot({includeFactoryTasks:false});
      if (!current() || known.day !== day) throw Object.assign(Error('自动推进已换日或角色已切换'), { notSent:true });
      if (run.started) return {};
      const reason = reasonFor(known);
      if (reason) throw Object.assign(Error(reason), { notSent:true });
      return {
        counters:{ [counter]: 1 },
        limits:oncePerDay ? { [counter]: 1 } : {},
        details:{ advanceRound:{ activity, target:target ?? null, day, scope } },
      };
    },
    markStarted() { run.started = true; },
    progress:run.started ? checkpoint?.progress : null,
    saveProgress(progress) {
      if (!checkpointKey || !current() || !run.started) return;
      const details={kind:'pirateRoundProgress',scope,day,started:true,progress};
      const records=ledger.keyRecords({ kinds:['pirateRoundProgress'], details:{scope} });
      if(JSON.stringify(records[checkpointKey]?.details)===JSON.stringify(details))return;
      if (records[checkpointKey]) ledger.updateKeyDetails(checkpointKey,details);
      else ledger.confirm(ledger.reserve({}, {}, {}, {uniqueKey:checkpointKey,details}));
      for(const [key,row] of Object.entries(records))if(row.confirmed&&row.details?.kind==='pirateRoundProgress'&&
          row.details.scope===scope&&row.details.day!==day)ledger.releaseCompletedKey(key);
    },
  };
}
