import { displayMaterial } from './config.mjs';
import { stageFailureLimit } from './stages.mjs';
import { limitOrUnlimited } from './configured-limits.mjs';
import { challengeRejected, requestChallenge, TRIAL_CHALLENGE, unknownChallengeResult } from './battle-pacing.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { boundUsageLedger,conclusivelyUnsent,sceneVerification } from './scene-verification.mjs';

const trialsByRole = new WeakMap();

function trialRole(player) {
  const world = exactAutomationId(player?.worldId), role = exactAutomationId(player?.playerId);
  return world && role ? world + ':' + role : null;
}

export function rememberTrialStage(player, raid) {
  const role = trialRole(player);
  if (!role || !Number.isSafeInteger(raid?.raidId) || !Number.isSafeInteger(raid.passedStage) || raid.passedStage < 0) return;
  let cache = trialsByRole.get(player);
  if (cache?.role !== role) {
    cache = { role, stages:new Map() };
    trialsByRole.set(player, cache);
  }
  cache.stages.set(raid.raidId, Math.max(cache.stages.get(raid.raidId) ?? 0, raid.passedStage));
}

async function readRaid(client, raidId) {
  const { raid } = await client.request('TrialRaidInfoRequest', { raidId });
  if (!raid || raid.raidId !== raidId) throw new Error('无法确认试炼副本进度');
  return raid;
}

function raidStages(config, raidId) {
  return config.tables.TrialRaidStageCfg.data.filter(row => row.raidId === raidId).sort((a, b) => a.stageLevel - b.stageLevel);
}

export function knownTrialProgress(passed, stages, minimum = 0) {
  return Number.isSafeInteger(passed) && passed >= minimum && (passed === 0 || stages.some(row => row.stageId === passed));
}

export function trialStageSummary(config, player) {
  const cache = player && trialsByRole.get(player);
  const stagesByRaid = cache?.role === trialRole(player) ? cache?.stages : null;
  return (config?.tables?.TrialRaidCfg?.data ?? []).map(({ raidId, title }) => {
    const row = { raidId, name:title };
    if (!config.tables.TrialRaidStageCfg) return row;
    const stages = raidStages(config, raidId), first = stages[0];
    if (!first) return { ...row, reason:'缺少关卡配置' };
    if (player?.level < first.openLevel) return { ...row, reason:'角色 '+first.openLevel+' 级开放' };
    const passed = stagesByRaid?.get(raidId);
    if (!knownTrialProgress(passed, stages)) return row;
    const index = stages.findIndex(stage => stage.stageId === passed), next = stages[index+1];
    return { ...row, passed:stages[index]?.stageLevel??0, next:next ? { level:next.stageLevel } : null,
      ...(next && player?.level<next.openLevel ? {reason:'角色 '+next.openLevel+' 级开放'} : {}) };
  });
}

export async function reconcileTrialChallenge(client, raidId, passed, source = '手动') {
  const journal = sceneVerification(client,'trialChallenge',String(raidId),source);
  const saved = journal?.pending()[0];
  if (saved) {
    if (!(passed>=saved.stageId)) throw Object.assign(Error('前次试炼挑战结果待确认，未重复出战'),{notSent:true,code:'VERIFICATION_PENDING'});
    await journal.transition(saved,'confirmed',{source:'试炼通关进度回读',result:'已通关'});
  }
  const usage = journal && source==='手动' ? boundUsageLedger(client) : null;
  if (usage) {
    const scope = `trial-auto:${journal.world}:${journal.player}`;
    const records = usage.keyRecords({kinds:['battle'],details:{scope,'expected.raidId':raidId},unconfirmedOnly:true});
    for (const [key, row] of Object.entries(records)) {
      if (!(passed>=row.details.expected.stageId) && !usage.keyRecord(key+':result')?.confirmed)
        throw Object.assign(Error('挂机试炼上次战果待确认，未重复出战'),{notSent:true,code:'VERIFICATION_PENDING'});
      usage.resolveKey(key,true);
    }
  }
  return journal;
}

async function challengeNextTrialStage(client, raidId, stages, level, { enabled, signal, wait, expectedStage, executeBattle }) {
  let before, next, ready = false;
  const prepare = async () => {
    before = (await readRaid(client, raidId)).passedStage;
    if (!knownTrialProgress(before, stages)) throw new Error('试炼已通关进度无效，停止重试');
    next = stages.find(row => row.stageId > before);
    if (!next) return false;
    if (expectedStage != null && next.stageId !== expectedStage) throw new Error('试炼进度已变化，请刷新后再挑战');
    if (!(level() >= next.openLevel)) return false;
    ready = true;
    return { raidId, stageId: next.stageId };
  };
  return executeBattle(async () => {
    ready = false;
    let journal,ticket,replied=false;
    try {
      const reply = await requestChallenge(client,TRIAL_CHALLENGE,null,{enabled,signal,wait,prepare:async()=>{
        const body = await prepare();
        journal = await reconcileTrialChallenge(client,raidId,before);
        if (body!==false) ticket = await journal?.prepare({request:TRIAL_CHALLENGE,label:'试炼挑战',
          target:'第 '+next.stageLevel+' 关',raidId,stageId:next.stageId,before});
        return body;
      }});
      if (!ready) return { done:true,next };
      if (reply?.raidId !== raidId || reply?.stageId !== next.stageId) throw unknownChallengeResult('试炼挑战回包关卡不符');
      replied=true;
      await journal?.transition(ticket,'sent',{source:'试炼挑战回执'});
      const after = await readRaid(client, raidId);
      if (!knownTrialProgress(after.passedStage, stages, before)) throw new Error('试炼挑战后进度无法确认');
      const won = after.passedStage>=next.stageId;
      await journal?.transition(ticket,'confirmed',{source:'试炼挑战回执与进度回读',result:won?'已通关':'未通关'});
      return { stage:next.stageId,level:next.stageLevel,won };
    } catch (error) {
      await journal?.transition(ticket,conclusivelyUnsent(error,TRIAL_CHALLENGE)?(error.notSent?'canceled':'rejected'):'unknown',
        {source:'试炼战果核对'});
      throw replied ? unknownChallengeResult(error.message,error) : error;
    }
  }, { mode: 'trial', raidId, enabled, signal, beforeSwitch: async () => await prepare() === false ? { done: true, next } : undefined });
}

// V74 RaidItem uses buySweepTimes for the next price. sweepTimes and the
// daily sweep limit are not a second pool of free attempts. The free button
// exists only on the highest cleared stage and never crosses a paid tier.
export function freeSweepState(info, stages, level, prices) {
  const passed = stages.find(stage => stage.stageId === info.passedStage);
  if (info.passedStage && !passed) throw new Error('未能匹配已通关的试炼关卡');
  const used = info.buySweepTimes ?? 0;
  if (!Number.isSafeInteger(used) || used < 0) throw new Error('未能确认已使用的试炼扫荡次数');
  const sweepable = Boolean(passed && level >= passed.openLevel);
  let left = 0;
  while (sweepable) {
    const next = prices.filter(row => row.buyTimes === used + left + 1);
    if (next.length !== 1 || next[0].costRuby !== 0) break;
    left++;
  }
  return { passed, used, left, sweepable };
}

export async function trialProgress(client, config, level, player) {
  if (!config?.tables?.TrialRaidCfg) throw new Error('缺少试炼副本配置');
  const rows = [];
  const prices = config.tables.TrialRaidBuySweepCfg?.data ?? [];
  for (const raid of config.tables.TrialRaidCfg.data) {
    const stages = raidStages(config, raid.raidId);
    const first = stages[0];
    if (!first) continue;
    const row = { raidId: raid.raidId, name: raid.title, openLevel: first.openLevel };
    rows.push(row);
    if (level < first.openLevel) { row.reason = '角色 ' + first.openLevel + ' 级开放'; continue; }
    try {
      const info = await readRaid(client, raid.raidId);
      const { passed, left } = freeSweepState(info, stages, level, prices);
      rememberTrialStage(player, info);
      const next = stages.find(stage => stage.stageId > (info.passedStage ?? 0));
      row.passed = passed?.stageLevel ?? 0;
      row.freeLeft = left;
      row.sweepHint = !passed ? '首通第一关后可免费扫荡' : left ? '可扫荡已通关的第 ' + passed.stageLevel + ' 关' : '当前没有可用的免费扫荡';
      row.sweepRewards = (passed?.sweepReward ?? []).map(([id, n]) => displayMaterial(config, id) + ' ×' + n).join('、');
      if (!next) { row.reason = '已全部通关'; continue; }
      row.next = { id: next.stageId, level: next.stageLevel, power: next.power,
        rewards: next.reward.map(([id, n]) => displayMaterial(config, id) + ' ×' + n).join('、') };
      if (level < next.openLevel) row.reason = '下一关需要角色 ' + next.openLevel + ' 级';
    } catch (error) { row.reason = '读取失败：' + error.message; row.failed = true; }
  }
  return rows;
}

export async function challengeTrial(client, config, level, raidId, expectedStage, enabled = () => true, executeBattle = work => work()) {
  const raid = config?.tables.TrialRaidCfg.data.find(row => row.raidId === raidId);
  if (!raid) throw new Error('未知试炼副本');
  const stages = raidStages(config, raidId);
  if (!stages.length) throw new Error(raid.title + '缺少关卡配置');
  if (level < stages[0].openLevel) throw new Error(raid.title + '需要角色 ' + stages[0].openLevel + ' 级');
  let result;
  try {
    result = await challengeNextTrialStage(client, raidId, stages, () => level, { enabled, expectedStage, executeBattle });
  } catch (error) {
    if (challengeRejected(error, TRIAL_CHALLENGE)) throw new Error('服务器明确拒绝，本次未计战败：' + error.message, { cause: error });
    throw error;
  }
  if (result.done) {
    if (!result.next) return raid.title + '已全部通关';
    throw new Error(raid.title + '第 ' + result.next.stageLevel + ' 关需要角色 ' + result.next.openLevel + ' 级');
  }
  return raid.title + '第 ' + result.level + ' 关' + (result.won ? '已通关' : '未通关');
}

const sweepDay = client => Math.floor((Date.now()+(client.serverClockOffsetMs??0)+28800000)/86400000);
const freeSweepRequest = 'TrialRaidBuySweepRequest';

export function freeTrialVerification(client,raidId,day) {
  return sceneVerification(client,'freeTrialSweep',day+':'+raidId);
}

export async function sweepTrials(client, config, level, enabled, log, scheduler, { ledger } = {}) {
  const prices = config?.tables.TrialRaidBuySweepCfg?.data ?? [];
  for (const raid of config?.tables.TrialRaidCfg?.data ?? []) {
    const key = 'trialSweep:' + raid.raidId;
    if (scheduler && !scheduler.due(key)) continue;
    const stages = config.tables.TrialRaidStageCfg.data.filter(row => row.raidId === raid.raidId);
    if (!enabled() || !stages.some(row => row.openLevel <= level)) continue;
    try {
      const midnight = scheduler?.nextDay();
      const day = sweepDay(client), journal = freeTrialVerification(client,raid.raidId,day);
      let state = freeSweepState(await readRaid(client, raid.raidId), stages, level, prices);
      const previous = journal?.pending()[0];
      if (previous) {
        if (sweepDay(client)!==day || state.used<previous.nextCount) throw Error('前次免费扫荡待核对，未重复提交');
        await journal.transition(previous,'confirmed',{source:'普通扫荡次数回读',result:String(state.used)});
      }
      if (ledger && Object.values(ledger.keyRecords({kinds:['trialSweep'],unconfirmedOnly:true,details:{raidId:raid.raidId,day}}))
        .some(row=>!row.confirmed && !row.expired && row.details?.mode==='paid')) throw Error('前次钻石扫荡待核对，暂缓使用普通次数');
      while (enabled() && sweepDay(client)===day && state.left > 0 && (!scheduler || scheduler.now() < midnight)) {
        const next = state.used + 1;
        const ticket = await journal?.prepare({request:freeSweepRequest,label:raid.title+'免费扫荡',target:raid.title,
          raidId:raid.raidId,day,nextCount:next});
        try {
          await client.sendWatch(freeSweepRequest, { raidId: raid.raidId, useAdvCard: false },
            journal ? {beforeSend:()=>enabled()&&sweepDay(client)===day} : undefined);
          await journal?.transition(ticket,'sent');
          state = freeSweepState(await readRaid(client, raid.raidId), stages, level, prices);
          if (sweepDay(client)!==day || state.used < next) throw Error('服务端未确认扫荡次数，本轮停止');
          await journal?.transition(ticket,'confirmed',{source:'普通扫荡次数回读',result:String(state.used)});
        } catch(error) {
          await journal?.transition(ticket,conclusivelyUnsent(error,freeSweepRequest)?(error.notSent?'canceled':'rejected'):'unknown',
            {source:'普通扫荡请求核对'});
          throw error;
        }
        log({ title: raid.title + '已免费扫荡', ok: true });
      }
      if (scheduler && state.sweepable && state.left === 0 && prices.length && scheduler.now() < midnight) {
        scheduler.defer(key, midnight);
      }
    } catch (error) {
      log({ title: raid.title + '免费扫荡', ok: false, error: error.message });
    }
  }
}

export async function runTrialStages(client, player, config, raidId, { maxFailures = 3, signal, enabled = () => true,
  schedule = work => work(), wait, onBattle = () => {}, executeBattle = work => work() } = {}) {
  maxFailures = stageFailureLimit(maxFailures);
  const definition = config?.tables?.TrialRaidCfg?.data?.find(r => r.raidId === raidId);
  if (!definition) throw new Error('未知试炼副本');
  const stages = raidStages(config, raidId);
  let wins = 0, failures = 0, lastStage = null;
  for (;;) {
    signal?.throwIfAborted();
    if (!enabled() || !client.connected) throw new Error('账号状态已变化，试炼推关已停止');
    const result = await schedule(() => challengeNextTrialStage(client, raidId, stages, () => player?.level,
      { enabled, signal, wait, executeBattle }));
    if (result.done) return { wins, failures, reason: result.next ? `下一关需要角色 ${result.next.openLevel} 级` : '该试炼已全部通关' };
    if (lastStage !== result.stage) failures = 0;
    lastStage = result.stage;
    if (result.won) { wins++; failures = 0; } else failures++;
    onBattle({ ...result, wins, failures });
    if (failures >= limitOrUnlimited(maxFailures)) return { wins, failures, reason: `第 ${result.level} 关连续失败 ${failures} 次，已停止` };
  }
}

export function createTrialTask(raidId) {
  let controller = null, job = null;
  let state = { raidId, running: false, stopping: false, wins: 0, failures: 0, stage: null, reason: '尚未开启' };
  const view = () => ({ ...state });
  return {
    view, settled:() => job,
    start(options, open, report) {
      if (controller) throw new Error('该试炼已在推关');
      const maxFailures = stageFailureLimit(options.maxFailures);
      controller = new AbortController(); const { signal } = controller;
      state = { raidId, running: true, stopping: false, wins: 0, failures: 0, stage: null, maxFailures, reason: '正在准备' };
      job = (async () => {
        let unknown = false;
        try {
          const context = await open(); signal.throwIfAborted();
          const result = await runTrialStages(context.client, context.player, context.config, raidId, { ...context, signal, maxFailures,
            onBattle(info) { Object.assign(state, { stage: info.level, wins: info.wins, failures: info.failures, reason: `第 ${info.level} 关${info.won ? '已通关' : '未通关'}` }); report?.(view()); } });
          Object.assign(state, result);
        } catch (error) {
          unknown = error.code === 'CHALLENGE_OUTCOME_UNKNOWN' || error.lineupRestorePending === true;
          state.reason = error.lineupRecovery?.reason ?? (challengeRejected(error, TRIAL_CHALLENGE)
            ? '服务器明确拒绝，本次未计战败：' + error.message : error.message);
          state.failed = unknown || !signal.aborted;
        } finally {
          if (signal.aborted && !unknown) state.reason = signal.reason.message;
          controller = null; job = null; state.running = state.stopping = false; report?.(view());
        }
      })();
      return view();
    },
    stop(reason = '已手动停止') { if (controller) { state.stopping = true; controller.abort(new Error(reason)); } return view(); },
  };
}
