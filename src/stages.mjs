import { challengeRejected, MAINLINE_CHALLENGE, requestChallenge, unknownChallengeResult } from './battle-pacing.mjs';
import { limitOrUnlimited } from './configured-limits.mjs';
import { toNumber } from './client.mjs';
import { randomUUID } from 'node:crypto';
import { dailyAdvanceRound } from './advance-rounds.mjs';
import { conclusivelyUnsent,sceneVerification } from './scene-verification.mjs';
import { mainlineLineupIds } from './lineup-execution.mjs';

const mainlineReports = new WeakMap();

export function nextMainlineStage(player) {
  const stage = player?.mainlineStage;
  if (!Number.isSafeInteger(stage) || stage < 1) return null;
  const report = mainlineReports.get(player);
  return { stage, power: report?.stage === stage ? report.power : null };
}

export function stageFailureLimit(value = 3) {
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('失败上限请输入非负整数，0 不限');
  return count;
}

function stageRows(player, config) {
  if (!Number.isInteger(player?.mainlineStage) || player.mainlineStage < 1 || !Number.isInteger(player?.level) || player.level < 1)
    throw new Error('登录响应缺少有效的主线关卡或角色等级');
  const rows = config?.tables?.StageCfg?.data;
  if (!Array.isArray(rows) || !rows.length) throw new Error('缺少 StageCfg，无法核对关卡等级要求');
  return rows;
}

function stageRestriction(rows, stage, level) {
  const row = rows.find(entry => entry.stage === stage);
  if (!row || !Number.isInteger(row.playerLevel)) return `配置表中没有第 ${stage} 关的等级要求`;
  if (level < row.playerLevel) return `第 ${stage} 关需要角色等级 ${row.playerLevel}，本次登录等级 ${level}`;
  return '';
}

async function reconcileMainline(client,player,source) {
  const journal = sceneVerification(client,'mainline','mainline',source);
  const prior = journal?.pending()[0];
  if (!prior) return {journal,recovered:false};
  if (!(player.mainlineStage>prior.stage)) throw Object.assign(Error('前次主线挑战结果待确认，未重复出战'),{code:'VERIFICATION_PENDING',notSent:true});
  await journal.transition(prior,'confirmed',{source:'主线进度回读',result:'已通关'});
  return {journal,recovered:true};
}

async function challengeStage(client, player, stage, options) {
  const {journal} = await reconcileMainline(client,player,options.source??'手动');
  let ticket, result;
  try {
    result = await requestChallenge(client, MAINLINE_CHALLENGE, { stage }, {...options,prepare:async ()=>{
      try {
        ticket = await journal?.prepare({request:MAINLINE_CHALLENGE,label:'主线挑战',target:'第 '+stage+' 关',stage});
        const ready = await options.prepare?.();
        if (ready===false) await journal?.transition(ticket,'canceled',{source:'发送前取消'});
        return ready;
      } catch(error) { throw Object.assign(error,{notSent:true}); }
    }});
    if (result?.initialData?.mainlineStage !== stage || typeof result?.stats?.isLeftWin !== 'boolean'
      || !Object.hasOwn(result.stats, 'isLeftWin'))
      throw unknownChallengeResult(`第 ${stage} 关战报缺失或关卡不符`);
    await journal?.transition(ticket,'confirmed',{source:'主线战斗回执',result:result.stats.isLeftWin?'已通关':'未通关'});
  }catch(error){
    await journal?.transition(ticket,conclusivelyUnsent(error,MAINLINE_CHALLENGE)?(error.notSent?'canceled':'rejected'):'unknown',
      {source:'主线战果核对'});
    throw error;
  }
  const teams = result.initialData.rightTeams;
  if (Array.isArray(teams) && teams.length) {
    const powers = teams.map(team => toNumber(team?.power));
    if (powers.every(power => Number.isSafeInteger(power) && power > 0)) {
      mainlineReports.set(player, { stage, power: powers.reduce((highest, power) => Math.max(highest, power), 0) });
    }
  }
  return result.stats.isLeftWin;
}

export async function runStages(client, player, config, {
  maxFailures = 3, presetIds = [], allowMutate = false, onStep = () => {}, onBattle = () => {},
  signal, wait, beforeBattle, enabled = () => true, schedule = work => work(), executeBattle = work => work(),
} = {}) {
  maxFailures = stageFailureLimit(maxFailures);
  const queue = Array.isArray(presetIds) && presetIds.length ? presetIds : [''];
  let stage = player?.mainlineStage;
  const rows = stageRows(player, config);
  let wins = 0;
  let failures = 0;
  let lineupLosses = queue.map(() => 0);
  for (;;) {
    signal?.throwIfAborted();
    const reason = stageRestriction(rows, stage, player.level);
    if (reason) return { wins, reason };
    if (!allowMutate) return { wins, reason: `可从第 ${stage} 关开始，同一关连续失败 ${maxFailures} 次停止。预览结束` };
    const limit = limitOrUnlimited(maxFailures);
    const candidates = queue
      .map((presetId, index) => ({ presetId, index, losses: lineupLosses[index] ?? 0 }))
      .filter(row => row.losses < limit)
      .sort((a, b) => a.losses - b.losses || a.index - b.index);
    const chosen = candidates[0];
    if (!chosen) {
      return {
        wins,
        reason: queue.length > 1
          ? `第 ${stage} 关所选 ${queue.length} 套阵容均达到战败上限（各 ${maxFailures} 次），已停止`
          : `第 ${stage} 关连续战败 ${failures} 次，已停止`,
      };
    }
    const won = await schedule(() => executeBattle(() => challengeStage(client, player, stage, {
      signal, wait, enabled, prepare: beforeBattle ? async () => { await beforeBattle(signal); } : undefined,
    }), { mode: 'mainline', presetId: chosen.presetId, enabled, signal }));
    if (!won) {
      failures++;
      lineupLosses[chosen.index] = chosen.losses + 1;
      onBattle({ stage, won: false, wins, failures, presetId: chosen.presetId, lineupIndex: chosen.index });
      if (lineupLosses.every(count => count >= limit)) {
        return {
          wins,
          reason: queue.length > 1
            ? `第 ${stage} 关所选 ${queue.length} 套阵容均达到战败上限（各 ${maxFailures} 次），已停止`
            : `第 ${stage} 关连续战败 ${failures} 次，已停止`,
        };
      }
      continue;
    }
    onStep(stage);
    wins++;
    failures = 0;
    lineupLosses = queue.map(() => 0);
    onBattle({ stage, won: true, wins, failures, presetId: chosen.presetId, lineupIndex: chosen.index });
    stage++;
  }
}

export function createMainlineRun() {
  return { lastRound: 0, stage: null, failures: 0, inFlight: false, halted: false, outcomeUnknown: false, reason: '' };
}

export async function runMainlineRound(client, player, config, {
  round, state, getSettings, active, manualRunning, report, signal, executeBattle = work => work(), ledger, advanceRounds,
}) {
  const preferences = () => getSettings()?.mainlineAuto;
  const authorized = () => active() && client.connected === true && preferences()?.enabled === true;
  if (!authorized() || state.inFlight || state.lastRound >= round) return;
  const settings = getSettings();
  const presetIds = mainlineLineupIds(settings);
  const lineups = (presetIds.length ? presetIds : ['']).map(presetId => ({
    presetId, lineup:settings.lineups?.presets?.find(preset => preset.id === presetId),
  }));
  const signature = JSON.stringify(lineups.map(({ presetId, lineup }) => [presetId, lineup?.formation ?? null]));
  const clearFailures = () => { state.failures = 0; state.lineupLosses = []; };
  if (!state.outcomeUnknown && state.lineupSignature !== undefined && state.lineupSignature !== signature) {
    state.halted = false;
    clearFailures();
  }
  state.lineupSignature = signature;
  const waiting = reason => {
    state.reason = reason;
    report({ skipped: true, reason });
  };
  let daily;
  try { daily = dailyAdvanceRound(ledger, advanceRounds, player, 'mainline', null, preferences()?.oncePerDay); }
  catch (error) { return waiting(error.message); }
  if (daily && state.advanceDay !== daily.day) {
    if (state.advanceDay && preferences().oncePerDay && !state.outcomeUnknown) {
      state.halted = false;
      clearFailures();
    }
    state.advanceDay = daily.day;
  }
  try {
    if ((await reconcileMainline(client,player,'挂机')).recovered && state.outcomeUnknown) {
      state.halted = state.outcomeUnknown = false;
      clearFailures();
    }
  } catch(error) { return waiting(error.message); }
  if (daily?.reason) return waiting(daily.reason);
  if (state.halted) return waiting(state.reason);
  if (manualRunning()) return waiting('手动推关进行中，本轮跳过');
  const stage = player?.mainlineStage;
  let restriction;
  try { restriction = stageRestriction(stageRows(player, config), stage, player.level); }
  catch (error) { restriction = error.message; }
  if (restriction) return waiting(restriction);
  if (state.stage !== stage) { state.stage = stage; clearFailures(); }
  const stopText = '，本次挂机的主线挑战已停止';
  const initialLimit = preferences().maxFailures;
  const candidates = lineups.map((row, index) => ({ ...row, index,
    losses:state.lineupLosses?.[index] ?? (lineups.length === 1 ? state.failures : 0) }));
  const chosen = candidates.filter(row => row.losses < limitOrUnlimited(initialLimit)).sort((a,b)=>a.losses-b.losses)[0];
  const stopped = limit => lineups.length > 1 ? `第 ${stage} 关所选 ${lineups.length} 套阵容均达到战败上限` + stopText
    : `第 ${stage} 关连续战败 ${state.failures}/${limit} 次` + stopText;
  if (!chosen) {
    state.halted = true;
    return waiting(stopped(initialLimit));
  }
  const recordLoss = () => {
    const losses = state.lineupLosses ??= [];
    return state.failures = losses[chosen.index] = chosen.losses + 1;
  };
  const previousRound = state.lastRound;
  state.inFlight = true;
  state.lastRound = round;
  let outcome, roundTicket;
  const finishRound = started => {
    if (!roundTicket) return;
    const ticket = roundTicket;
    roundTicket = null;
    if (started) {
      daily.markStarted();
      ledger.confirm(ticket);
    } else ledger.cancel(ticket);
  };
  try {
    const enabled = () => authorized() && getSettings() === settings && !manualRunning() && player.mainlineStage === stage && (!daily || daily.current());
    const prepare = daily && (() => {
      const reservation = daily.reservation();
      if (!reservation.counters) return;
      try {
        roundTicket = ledger.reserve(reservation.counters, reservation.limits, {},
          { uniqueKey:'mainline-round:'+randomUUID(), details:reservation.details });
        if (roundTicket.day !== daily.day) throw Error('自动推进已换日，请等待下一轮');
      } catch (error) { throw Object.assign(error,{notSent:true}); }
    });
    const won = await executeBattle(() => challengeStage(client, player, stage, { signal, enabled, prepare,source:'挂机' }),
      { mode:'mainline', presetId:chosen.presetId, enabled, signal });
    finishRound(true);
    const limit = preferences()?.maxFailures ?? initialLimit;
    if (won) {
      player.mainlineStage = stage + 1;
      state.stage = stage + 1;
      clearFailures();
      state.reason = `第 ${stage} 关已通关，下轮继续`;
    } else {
      const losses = recordLoss(), label = chosen.lineup && lineups.length > 1 ? ' · ' + chosen.lineup.name : '';
      state.halted = candidates.every(row => (row.index === chosen.index ? losses : row.losses) >= limitOrUnlimited(limit));
      state.reason = state.halted ? stopped(limit) : `第 ${stage} 关${label}连续战败 ${losses}${limit ? '/' + limit : ''} 次，下轮继续`;
    }
    outcome = { request: MAINLINE_CHALLENGE, ok: true, status: 'confirmed', reason: state.reason, note: state.reason };
  } catch (error) {
    finishRound(!error.notSent && !challengeRejected(error, MAINLINE_CHALLENGE));
    if (error.lineupRestorePending) {
      if (error.lineupBattleResult === true) {
        player.mainlineStage = Math.max(player.mainlineStage, stage + 1);
        state.stage = player.mainlineStage;
        clearFailures();
      } else if (error.lineupBattleResult === false) {
        recordLoss();
      } else if (error.code === 'CHALLENGE_OUTCOME_UNKNOWN') {
        state.halted = state.outcomeUnknown = true;
      }
      return waiting(error.lineupRecovery?.reason ?? error.message);
    }
    if (error.notSent === true) {
      state.lastRound = previousRound;
      return waiting(error.message.startsWith('达到今日上限') ? '今日已开始一轮自动推进，等待北京时间零点' : '本轮未发出主线挑战');
    }
    const rejected = challengeRejected(error, MAINLINE_CHALLENGE);
    state.halted = state.outcomeUnknown = !rejected;
    state.reason = rejected ? '服务器明确拒绝，本次未计战败：' + error.message : `第 ${stage} 关战果未确认` + stopText;
    outcome = { request: MAINLINE_CHALLENGE, ok: false, status: rejected ? 'rejected' : 'unknown', reason: state.reason, error: error.message };
  } finally {
    state.inFlight = false;
  }
  report(outcome);
}

// One background run per console account. The stop signal cancels the delay;
// an already submitted battle is settled before another run can start.
export function createStageTask() {
  let controller = null, job = null;
  let state = { running: false, stopping: false, wins: 0, failures: 0, stage: null, reason: '尚未开启' };
  const view = () => ({ ...state });
  return {
    view, settled:() => job,
    start({ maxFailures, presetIds = [] }, open, onError) {
      if (controller) throw new Error('这个账号已经开启了主线推关');
      maxFailures = stageFailureLimit(maxFailures);
      controller = new AbortController();
      const { signal } = controller;
      state = { running: true, stopping: false, maxFailures, presetIds, stage: null, wins: 0, failures: 0, reason: '正在准备' };
      job = (async () => {
        let unknown = false;
        let player;
        try {
          const { client, player: activePlayer, config, beforeBattle, enabled, schedule, executeBattle } = await open();
          player = activePlayer;
          state.stage = player?.mainlineStage;
          state.reason = '挑战中';
          const result = await runStages(client, player, config, {
            allowMutate: true, signal, maxFailures, presetIds, beforeBattle, enabled, schedule, executeBattle,
            onBattle({ stage, won, wins, failures }) {
              if (won) player.mainlineStage = stage + 1;
              Object.assign(state, { stage: player.mainlineStage, wins, failures, reason: won ? `第 ${stage} 关胜利` : `第 ${stage} 关战败` });
            },
          });
          state.reason = result.reason;
        } catch (error) {
          unknown = error.code === 'CHALLENGE_OUTCOME_UNKNOWN' || error.lineupRestorePending === true;
          if (error.lineupRestorePending && error.lineupBattleResult === true) {
            state.stage = player.mainlineStage = Math.max(player.mainlineStage, state.stage + 1);
            state.wins++;
            state.failures = 0;
          }
          state.reason = error.lineupRecovery?.reason ?? (challengeRejected(error, MAINLINE_CHALLENGE)
            ? '服务器明确拒绝，本次未计战败：' + error.message : error.message);
          if (!signal.aborted || unknown) onError?.(new Error(state.reason, { cause: error }));
        } finally {
          if (signal.aborted && !unknown) state.reason = signal.reason.message;
          controller = null; job = null;
          state.running = state.stopping = false;
        }
      })();
      return view();
    },
    stop(reason = '已手动停止') {
      if (controller) {
        state.stopping = true;
        controller.abort(new Error(reason));
      }
      return view();
    },
  };
}
