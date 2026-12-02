// 限时英雄活动副本（如“雾隐千代”）：进度只来自 SCAllActivity/SCHeroRaidOpen 推送缓存，
// 没有可主动拉取的查询接口。挑战以回包奖励与推送进度双重确认；结果未知时停止并等待
// 服务器进度同步，绝不重发同一关。
import { displayMaterial } from './config.mjs';
import { setTimeout as sleep } from 'node:timers/promises';
import { stageFailureLimit } from './stages.mjs';
import { boundUsageLedger,conclusivelyUnsent,sceneVerification } from './scene-verification.mjs';

const nowOf = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);

export function heroRaidDefinition(config, raidId) {
  return config?.tables?.HeroRaidCfg?.data?.find(row => row.id === raidId) ?? null;
}

export function heroRaidStages(config, raidId) {
  return (config?.tables?.HeroRaidStageCfg?.data ?? [])
    .filter(row => row.raidId === raidId)
    .sort((a, b) => a.stageId - b.stageId);
}

// snapshot 是 DispHeroRaid 推送；nowSeconds 使用服务器校正时间。
// 动态列出推送里在活动窗口内的英雄副本；同时开放多个时各自一行。未开放的只提示，不提供入口。
export function heroRaidRows(config, snapshots, nowSeconds) {
  const rows = [];
  for (const state of snapshots ?? []) {
    const definition = heroRaidDefinition(config, state.raidId);
    const stages = heroRaidStages(config, state.raidId);
    if (!definition || !stages.length) continue;
    const first = stages[0].stageId;
    const started = !state.startTime || nowSeconds >= state.startTime;
    const finished = state.finishTime && nowSeconds >= state.finishTime;
    const row = { raidId: state.raidId, name: '限时 · ' + definition.name, hero: definition.heroId,
      open: started && !finished, finishAt: state.finishTime ?? null, task: null };
    const passed = Number.isSafeInteger(state.passedStage) ? state.passedStage : -1;
    row.passed = passed >= first ? passed - first + 1 : 0;
    row.total = stages.length;
    if (!started) row.reason = '活动尚未开始';
    else if (finished) row.reason = '活动已结束';
    const next = stages.find(stage => stage.stageId > Math.max(passed, first - 1));
    if (!next) { row.allPassed = true; if (!row.reason) row.reason = '已全部通关'; }
    else {
      row.next = { id: next.stageId, index: next.stageId - first + 1, level: next.level,
        rewards: (next.reward ?? []).map(([id, n]) => displayMaterial(config, id) + ' ×' + n).join('、') };
      if (row.open && passed >= 0 && passed && !stages.some(stage => stage.stageId === passed)) row.reason = '通关进度与配置不一致，稍后同步';
    }
    rows.push(row);
  }
  if (!rows.length) rows.push({ raidId: null, name: '限时英雄副本', open: false, reason: '当前没有同步到开放中的限时英雄副本', task: null });
  return rows.sort((a, b) => (b.open - a.open) || (a.raidId ?? 0) - (b.raidId ?? 0));
}

// 未知结果防重发：同客户端某关挑战结果未知时记录，服务器进度确认后自然越过后不再阻挡。
const unknownStages = new WeakMap();
function markUnknown(client, stageId) {
  let set = unknownStages.get(client);
  if (!set) { set = new Set(); unknownStages.set(client, set); }
  set.add(stageId);
}
const unknownBlocked = (client, stageId) => unknownStages.get(client)?.has(stageId) ?? false;
export const heroRaidUnknownStages = client => [...(unknownStages.get(client) ?? [])];

function validateContext(client, config, raidId) {
  const definition = heroRaidDefinition(config, raidId);
  if (!definition) throw new Error('未知限时英雄副本');
  const stages = heroRaidStages(config, raidId);
  if (!stages.length) throw new Error(definition.name + '缺少关卡配置');
  return { definition, stages };
}

const ordinal = (stages, stageId) => stageId - stages[0].stageId + 1;

async function confirmProgress(readState, stageId, deadlineMs) {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    const state = readState();
    if (state && Number.isSafeInteger(state.passedStage) && state.passedStage >= stageId) return true;
    await sleep(Math.min(400, Math.max(1, deadline - Date.now())));
  }
  return false;
}

export async function reconcileHeroRaidChallenge(client,raidId,state,source='手动',{persist=true,notes}={}) {
  const journal = sceneVerification(client,'heroRaid',raidId+':'+(state.startTime??0),source,{readOnly:!persist});
  const saved = journal?.pending()[0];
  if (saved) {
    if (!(state.passedStage>=saved.stageId)) throw Object.assign(Error('该关上次结果待确认，未重复挑战'),
      {code:'VERIFICATION_PENDING',notSent:true});
    if (persist) await journal.transition(saved,'confirmed',{source:'活动副本进度回读',result:'已通关'});
    else notes?.push('活动 '+raidId+' 前次挑战已取得通关进度，等待挂机核销');
  }
  const usage = journal && source==='手动' ? boundUsageLedger(client) : null;
  if (usage) {
    const scope = `hero-raid-auto:${journal.world}:${journal.player}:${raidId}:${state.startTime}`;
    for (const [key, row] of Object.entries(usage.keyRecords({prefixes:[scope+':'],details:{'expected.kind':'battle'},unconfirmedOnly:true}))) {
      if (!(state.passedStage>=row.details.expected.stageId))
        throw Object.assign(Error('挂机副本上次战果待确认，未重复挑战'),{notSent:true,code:'VERIFICATION_PENDING'});
      if (persist) usage.resolveKey(key,true,undefined,{expectedRecordId:row.id});
    }
  }
  return journal;
}

async function sendHeroRaidBattle(client, raidId, stageId, state, { readState, enabled, signal, executeBattle }) {
  const journal = await reconcileHeroRaidChallenge(client,raidId,state);
  const request = 'HeroRaidChallengeRequest';
  const { startTime, finishTime, passedStage } = state;
  const allowed = () => {
    if (signal?.aborted || !enabled() || client.connected === false) return false;
    const live = readState(), time = nowOf(client);
    return !!live && live.startTime === startTime && live.finishTime === finishTime && live.passedStage === passedStage
      && (!startTime || time >= startTime) && (!finishTime || time < finishTime);
  };
  let attempted = false, ticket;
  try {
    const reply = await executeBattle(async () => {
      if (!allowed()) throw Object.assign(new Error('账号、活动时段或关卡进度已变化，未发送挑战'), { notSent: true });
      ticket = await journal?.prepare({request,label:'限时英雄副本挑战',target:'关卡 '+stageId,raidId,stageId,startTime},
        {guardKey:[raidId,startTime,stageId].join(':'),guardUntil:finishTime*1000});
      attempted = true;
      return client.request(request, { raidId, stageId }, 'HeroRaidChallengeResponse', 15000, { beforeSend: allowed });
    }, { signal, enabled: allowed });
    if (reply?.raidId!==raidId || reply?.stageId!==stageId) {
      await journal?.transition(ticket,'unknown',{source:'挑战回包关卡不符'});
      markUnknown(client,stageId);
      throw Error('挑战回包不匹配，结果待核对');
    }
    await journal?.transition(ticket,'sent',{source:'限时副本挑战回执'});
    return {reply,journal,ticket};
  } catch (error) {
    if (ticket) await journal.transition(ticket,conclusivelyUnsent(error,request)?(error.notSent?'canceled':'rejected'):'unknown',
      {source:'限时副本战果核对'});
    if (!attempted || error.notSent || error.lineupRestorePending) {
      if (attempted && error.lineupRestorePending && !error.notSent
        && (error.lineupBattleResult?.raidId !== raidId || error.lineupBattleResult?.stageId !== stageId)) markUnknown(client, stageId);
      throw error;
    }
    markUnknown(client, stageId);
    throw new Error('挑战结果未知，等待服务器进度同步后再试', { cause: error });
  }
}

// 逐关自动推进：回包奖励视为通关依据，推送进度作二次确认；战败计数达上限停止。
export async function runHeroRaidStages(client, config, raidId, { maxFailures = 3, signal, enabled = () => true,
  schedule = work => work(), wait = sleep, readState, intervalMs = 5000, confirmMs = 6000, onBattle = () => {},
  executeBattle = work => work() } = {}) {
  maxFailures = stageFailureLimit(maxFailures);
  const { definition, stages } = validateContext(client, config, raidId);
  if (typeof readState !== 'function') throw new Error('缺少活动进度来源');
  let wins = 0, failures = 0, lastStage = null, localPassed = 0;
  for (;;) {
    signal?.throwIfAborted();
    if (!enabled() || !client.connected) throw new Error('账号状态已变化，限时副本推进已停止');
    if (lastStage != null) await wait(intervalMs, undefined, { signal });
    const sent = await schedule(async () => {
      signal?.throwIfAborted();
      if (!enabled() || !client.connected) throw new Error('账号状态已变化，限时副本推进已停止');
      const state = readState();
      if (!state) return { done: true, reason: '活动进度未同步，已停止' };
      const now = nowOf(client);
      if (state.startTime && now < state.startTime) return { done: true, reason: '活动尚未开始' };
      if (state.finishTime && now >= state.finishTime) return { done: true, reason: '活动已结束' };
      const before = Number.isSafeInteger(state.passedStage) ? state.passedStage : -1;
      if (before < 0 || (before && before < stages[0].stageId) || (before && !stages.some(stage => stage.stageId === before))) throw new Error('通关进度无效，停止重试');
      await reconcileHeroRaidChallenge(client,raidId,state);
      const next = stages.find(stage => stage.stageId > Math.max(before, localPassed));
      if (!next) return { done: true, reason: definition.name + '已全部通关' };
      if (unknownBlocked(client, next.stageId)) return { done: true, reason: `第 ${ordinal(stages, next.stageId)} 关上次结果待确认，等服务器进度同步后再开启` };
      signal?.throwIfAborted();
      if (!enabled()) throw new Error('账号已暂停，未发送挑战');
      let battle;
      try {
        battle = await sendHeroRaidBattle(client, raidId, next.stageId, state, { readState, enabled, signal, executeBattle });
      } catch (error) {
        if (error.notSent && !error.lineupRestorePending) return { done: true, reason: '账号、活动时段或关卡进度已变化，未发送挑战' };
        throw error;
      }
      return { ...battle,stage:next.stageId,index:ordinal(stages,next.stageId),rewardGiven:battle.reply.reward!=null };
    });
    if (sent.done) return { wins, failures, reason: sent.reason };
    // 推送进度确认放在账号队列外等待，不阻塞其他自动化。
    let won = sent.rewardGiven;
    if (!won) won = await confirmProgress(readState, sent.stage, confirmMs);
    await sent.journal?.transition(sent.ticket,'confirmed',{source:'限时副本挑战回执与进度回读',result:won?'已通关':'未通关',guard:won});
    if (lastStage !== sent.stage) failures = 0;
    lastStage = sent.stage;
    if (won) { wins++; failures = 0; localPassed = Math.max(localPassed, sent.stage); }
    else failures++;
    onBattle({ stage: sent.index, stageId: sent.stage, won, wins, failures });
    if (failures >= maxFailures) return { wins, failures, reason: `第 ${sent.index} 关连续失败 ${failures} 次，已停止` };
  }
}

// 手动挑战一次：核对活动窗口与关卡，expected 防止过期进度。
export async function challengeHeroRaidOnce(client, config, raidId, readState, expectedStage, enabled = () => true, executeBattle = work => work()) {
  const { definition, stages } = validateContext(client, config, raidId);
  const state = readState();
  if (!state) throw new Error('活动进度未同步，稍后再试');
  const now = nowOf(client);
  if (state.startTime && now < state.startTime) throw new Error(definition.name + '活动尚未开始');
  if (state.finishTime && now >= state.finishTime) throw new Error(definition.name + '活动已结束');
  const before = Number.isSafeInteger(state.passedStage) ? state.passedStage : -1;
  if (before < 0 || (before && !stages.some(stage => stage.stageId === before))) throw new Error('通关进度无效，稍后再试');
  await reconcileHeroRaidChallenge(client,raidId,state);
  const next = stages.find(stage => stage.stageId > Math.max(before, stages[0].stageId - 1));
  if (!next) return definition.name + '已全部通关';
  if (expectedStage != null && next.stageId !== expectedStage) throw new Error('副本进度已变化，请刷新后再挑战');
  if (unknownBlocked(client, next.stageId)) throw new Error('该关上次结果待确认，等服务器进度同步后再挑战');
  if (!enabled()) throw new Error('账号状态已变化，取消挑战');
  const {reply,journal,ticket} = await sendHeroRaidBattle(client, raidId, next.stageId, state, { readState, enabled, executeBattle });
  const confirmed = reply.reward != null || await confirmProgress(readState,next.stageId,3000);
  await journal?.transition(ticket,'confirmed',{source:'限时副本挑战回执与进度回读',result:confirmed?'已通关':'未通关',guard:confirmed});
  return definition.name + '第 ' + ordinal(stages, next.stageId) + ' 关' + (confirmed ? '已通关' : '未通关');
}

export function createHeroRaidTask() {
  let controller = null;
  let state = { raidId: null, running: false, stopping: false, wins: 0, failures: 0, stage: null, reason: '尚未开启' };
  const view = () => ({ ...state });
  return {
    view,
    start(options, open, report) {
      if (controller) throw new Error('限时副本推进已在进行');
      const maxFailures = stageFailureLimit(options.maxFailures);
      const raidId = options.raidId;
      if (!Number.isSafeInteger(raidId)) throw new Error('请选择有效的限时英雄副本');
      controller = new AbortController(); const { signal } = controller;
      state = { raidId, running: true, stopping: false, wins: 0, failures: 0, stage: null, maxFailures, reason: '正在准备' };
      (async () => {
        try {
          const context = await open(); signal.throwIfAborted();
          const result = await runHeroRaidStages(context.client, context.config, raidId, { ...context, signal, maxFailures,
            onBattle(info) { Object.assign(state, { stage: info.stage, wins: info.wins, failures: info.failures, reason: `第 ${info.stage} 关${info.won ? '已通关' : '未通关'}` }); report?.(view()); } });
          Object.assign(state, result);
        } catch (error) { state.reason = error.message; state.failed = !signal.aborted; }
        finally { if (signal.aborted) state.reason = signal.reason.message; controller = null; state.running = state.stopping = false; report?.(view()); }
      })();
      return view();
    },
    stop(reason = '已手动停止') { if (controller) { state.stopping = true; controller.abort(new Error(reason)); } return view(); },
  };
}
