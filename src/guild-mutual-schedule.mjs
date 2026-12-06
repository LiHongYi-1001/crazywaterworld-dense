import {beijingDay} from './automation-settings.mjs';
import {exactAutomationId} from './automation-policy.mjs';
import {guildAidClaimCount} from './guild.mjs';
import {
  configuredSingleGuildMutual, readMutualAid, planSingleGuildMutual, executeSingleGuildMutualStep,
  readGuildMutualPreview, serviceGuildMutual,
} from './guild-mutual.mjs';

const scope = player => ({worldId:exactAutomationId(player?.worldId), playerId:exactAutomationId(player?.playerId),
  guildId:exactAutomationId(player?.guildId)});
const scoped = (details, actor) => details?.worldId === actor.worldId && details?.playerId === actor.playerId;
const readyActor = actor => Object.values(actor).every(Boolean);
const clock = client => Date.now() + (client?.serverClockOffsetMs ?? 0);
const dayMs = 86_400_000;
const activeKey = (actor, day) => 'guildAidRun:' + actor.worldId + ':' + actor.playerId + ':' + day + ':active';
const passiveKey = (actor, day, id) => 'guildAidRun:' + actor.worldId + ':' + actor.playerId + ':' + day + ':passive:' + id;
const isSingle = settings => settings?.guildMutual?.enabled && settings.guildMutual.automationMode === 'single';
const timeText = minute => [Math.floor(minute/60), minute%60].map(n => String(n).padStart(2,'0')).join(':');

function activeWindow(client, settings) {
  const now = clock(client), day = beijingDay(now);
  const start = Date.parse(day + 'T00:00:00+08:00') + settings.guildMutual.singleStartMinute * 60_000;
  return {now, day, start, open:now >= start && now < start + 60_000};
}

export function nextGuildMutualStart(client, player, settings, ledger) {
  if (!client?.connected || !ledger || !isSingle(settings) || settings.guildMutual.singleTrigger !== 'active' || !readyActor(scope(player)))
    return Infinity;
  const {now, day, start} = activeWindow(client, settings);
  const today = now < start + 60_000 && !ledger.hasKey(activeKey(scope(player), day));
  return start + (today ? 0 : dayMs) - (client.serverClockOffsetMs ?? 0);
}

function signature(settings) {
  const {singleTrigger, singleStartMinute} = settings.guildMutual;
  const {memberId, itemId, giftCount, claimCount, publishMode, batchSize, scanSeconds, timeoutMinutes} = settings.guildMutualOnce;
  return JSON.stringify([singleTrigger, singleTrigger === 'active' ? singleStartMinute : null,
    memberId, itemId, giftCount, claimCount, publishMode, publishMode === 'batch' ? batchSize : null,
    singleTrigger === 'passive' ? [scanSeconds, timeoutMinutes] : null]);
}

export function singleMutualSettingsChanged(previous, next) {
  return isSingle(previous) && (!isSingle(next) || signature(previous) !== signature(next));
}

const currentRequests = state => state.requests.filter(row => row.askTime > 0 && beijingDay(row.askTime * 1000) === state.day);

function trackedRun(ledger, key) {
  function update(changes) {
    const saved = ledger.keyRecord(key)?.details;
    if (!saved || Object.entries(changes).every(([name, value]) => value === saved[name])) return;
    ledger.updateKeyDetails(key, {...saved, ...changes});
  }
  return {
    key,
    update,
    running:() => ledger.keyRecord(key)?.details?.status === 'running',
    remember(state) {
      const saved = ledger.keyRecord(key)?.details;
      if (saved?.trigger !== 'passive') return;
      const known = new Set(saved.triggerIds);
      const ids = currentRequests(state).filter(row => !known.has(row.id)).map(row => row.id);
      if (ids.length) update({triggerIds:[...saved.triggerIds, ...ids]});
    },
    progress(records, verified = []) {
      const validKeys = new Set(verified.map(([id]) => id));
      const totals = {sent:0, received:0, published:0, askThrough:records[key]?.details?.askThrough ?? null};
      for (const [id, row] of Object.entries(records)) {
        if (row.details?.runKey !== key) continue;
        const confirmed = row.confirmed || validKeys.has(id);
        if (row.details.kind === 'guildAidAsk' && confirmed) totals.published++;
        if (row.details.kind === 'guildAidGift' && confirmed) totals.sent++;
        if (row.details.kind === 'guildAidClaim')
          totals.received += guildAidClaimCount(row.details, confirmed);
      }
      return totals;
    },
    finish(reason, status = 'done') {
      if (ledger.keyRecord(key)?.details?.status === 'running') update({status, reason, endedAt:Date.now()});
    },
  };
}

function startRun(context, key, settings, options, triggerIds) {
  const {ledger, client, player} = context;
  const trigger = settings.guildMutual.singleTrigger, day = beijingDay(clock(client));
  const startedAt = Date.now();
  const details = {kind:'guildAidRun', ...scope(player), day, trigger, signature:signature(settings),
    status:'running', startedAt, triggerIds, askThrough:null, giftCount:options.giftCount, claimCount:options.claimCount,
    deadline:trigger === 'passive' ? startedAt + options.timeoutMinutes * 60_000 : null,
    reason:trigger === 'active' ? '已到主动发起时间' : '已发现指定盟友的同物品求助'};
  const ticket = ledger.reserve({}, {}, {}, {uniqueKey:key, details});
  ledger.confirm(ticket);
  return trackedRun(ledger, key);
}

function selectSingleRun(context, settings) {
  const {client, player, ledger} = context, actor = scope(player);
  const {day, open, start, now} = activeWindow(client, settings);
  if (settings.guildMutual.singleTrigger === 'active') {
    const key = activeKey(actor, day), saved = ledger.keyRecord(key);
    if (saved) {
      if (saved.details.status !== 'running') return {reason:saved.details.reason};
      if (saved.details.signature !== signature(settings) || saved.details.guildId !== actor.guildId)
        return {staleKey:key, reason:'单一互助设置或联盟已变化，本日已结束'};
      return {key, running:true};
    }
    return open ? {key, running:false} : {reason:now < start ? '等待北京时间 ' + timeText(settings.guildMutual.singleStartMinute)
      : '今日发起时间已过，下次在设定时间检查'};
  }
  const used = new Set(), interrupted = [];
  const records = ledger.keyRecords({kinds:['guildAidGift','guildAidGiftRejected','guildAidRun'],
    details:{worldId:actor.worldId,playerId:actor.playerId}});
  for (const [key, row] of Object.entries(records)) {
    const saved = row.details;
    if (!scoped(saved, actor)) continue;
    if (saved.kind === 'guildAidGift' || saved.kind === 'guildAidGiftRejected') used.add(String(saved.reqId));
    if (saved.kind !== 'guildAidRun' || saved.trigger !== 'passive' || saved.day !== day) continue;
    for (const id of saved.triggerIds) used.add(id);
    if (saved.status === 'running') interrupted.push(key);
  }
  return {used, interrupted};
}

function pendingTrigger(state, used) {
  const ids = currentRequests(state).map(row => row.id);
  return {id:ids.find(id => !used.has(id)), ids};
}

function reportSingle(report, result) {
  const ok = Boolean(result.sent || result.received || result.published);
  report({label:'常驻联盟互助', ...result, ok, skipped:!ok});
  return result;
}

export async function readAutomaticGuildMutualPreview(context, settings, manualRunning = () => false) {
  const {client, config, player, ledger} = context;
  if (!isSingle(settings)) return readGuildMutualPreview(client, config, player, settings, ledger, {manualRunning});
  const idle = reason => ({actions:[], notes:[reason]});
  if (manualRunning()) return idle('单次互助运行中，常驻等待');
  if (!readyActor(scope(player))) return idle('角色、区服或联盟身份未确认');
  let options;
  try { options = configuredSingleGuildMutual(config, player, settings.guildMutualOnce); }
  catch (error) { return idle(error.message); }
  const selected = selectSingleRun(context, settings);
  if (selected.reason) return idle(selected.reason);
  const state = await readMutualAid(client, config, player, options);
  if (manualRunning()) return idle('单次互助运行中，常驻等待');
  if (selected.used && !pendingTrigger(state, selected.used).id)
    return idle('暂无指定盟友的同物品新求助');
  const singleRun = selected.running ? trackedRun(ledger, selected.key) : null;
  const plan = planSingleGuildMutual({...context, singleRun, replyToAidFirst:settings.guildMutual.singleTrigger === 'passive'},
    options, state, {sent:0, received:0, published:0});
  const phase = selected.used ? '被动触发后按高频扫描配置运行' : selected.running ? '按挂机周期继续本日单一互助' : '到点会开启本日单一互助';
  return {actions:plan.action ? [plan.action] : [], notes:[phase, plan.reason].filter(Boolean),
    counts:{candidates:state.candidates.length, ready:state.ready.length}};
}

export async function serviceAutomaticGuildMutual(context, {
  getSettings, manualRunning = () => false, startPassive, report = () => {}, triggerOnly = false,
}) {
  const settings = getSettings();
  if (!isSingle(settings)) {
    if (!triggerOnly) return serviceGuildMutual(context, {getSettings, manualRunning, report});
    return;
  }
  const {client, config, player, ledger} = context, actor = scope(player);
  if (!context.enabled() || manualRunning() || !ledger) return;
  if (!readyActor(actor)) return reportSingle(report, {reason:'角色、区服或联盟身份未确认'});
  let options;
  try { options = configuredSingleGuildMutual(config, player, settings.guildMutualOnce); }
  catch (error) { return reportSingle(report, {reason:error.message}); }
  const selected = selectSingleRun(context, settings);
  if (selected.staleKey) trackedRun(ledger, selected.staleKey).finish(selected.reason, 'stopped');
  if (selected.reason) return reportSingle(report, {reason:selected.reason});
  const savedSignature = signature(settings), epoch = client.connectionEpoch, day = beijingDay(clock(client));
  const current = () => {
    const latest = getSettings(), role = scope(player);
    return context.enabled() && client.connected && client.connectionEpoch === epoch && isSingle(latest) &&
      signature(latest) === savedSignature && scoped(role, actor) && role.guildId === actor.guildId && day === beijingDay(clock(client));
  };
  const allowed = () => current() && !manualRunning();
  let state = await readMutualAid(client, config, player, options);
  if (!allowed() || state.day !== day) return;
  if (ledger.snapshot().day !== day) return reportSingle(report, {reason:'游戏和本地额度日期尚未对齐'});

  if (selected.used) {
    for (const key of selected.interrupted)
      trackedRun(ledger, key).finish('上次被动互助已中断，等待新的求助', 'stopped');
    const {id, ids} = pendingTrigger(state, selected.used);
    if (!id) return reportSingle(report, {reason:'暂无指定盟友的同物品新求助'});
    if (!startPassive) return reportSingle(report, {reason:'当前没有可启动高频互助的账号会话'});
    const singleRun = startRun(context, passiveKey(actor, day, id), settings, options, ids);
    try {
      startPassive(options, {...context, singleRun, runKey:singleRun.key, replyToAidFirst:true, enabled:() => current() && singleRun.running(),
        deadline:ledger.keyRecord(singleRun.key).details.deadline});
    } catch (error) {
      singleRun.finish(error.message, 'stopped');
      throw error;
    }
    return reportSingle(report, {reason:'发现指定盟友的同物品新求助，已开始被动互助'});
  }

  const singleRun = selected.running ? trackedRun(ledger, selected.key) : startRun(context, selected.key, settings, options, []);
  const runtime = {...context, singleRun, runKey:singleRun.key};
  const runAllowed = () => allowed() && singleRun.running();
  let openBatch = true;
  for (;;) {
    const result = await executeSingleGuildMutualStep(runtime, options, state, null, {allowed:runAllowed, openBatch});
    if (result.done) singleRun.finish(result.reason, result.pending ? 'pending' : 'done');
    else singleRun.update({reason:result.reason});
    reportSingle(report, result);
    if (result.done || !(result.sent || result.received || result.published) || !runAllowed()) return result;
    if (result.startedBatch) openBatch = false;
    state = await readMutualAid(client, config, player, options);
    if (state.day !== day) {
      singleRun.finish('已跨日，本次互助结束');
      return;
    }
  }
}

export function stopActiveGuildMutual(ledger, player, client, reason) {
  const actor = scope(player);
  if (!readyActor(actor)) return;
  trackedRun(ledger, activeKey(actor, beijingDay(clock(client)))).finish(reason, 'stopped');
}

export function guildMutualAutomaticStatus(ledger, player, client, settings) {
  const actor = scope(player);
  if (!readyActor(actor)) return null;
  const records = ledger.keyRecords({ kinds:['guildAidRun'], details:{ worldId:actor.worldId, playerId:actor.playerId, guildId:actor.guildId } });
  const day = beijingDay(clock(client));
  const latest = Object.entries(records).filter(([, row]) =>
    row.details?.kind === 'guildAidRun' && scoped(row.details, actor) && row.details.guildId === actor.guildId)
    .sort(([, a], [, b]) => b.details.startedAt - a.details.startedAt)[0];
  if (!latest) return null;
  const [key, run] = latest, {details} = run;
  const configured = isSingle(settings) && signature(settings) === details.signature;
  const timedOut = details.status === 'timeout' ||
    (details.status === 'running' && details.deadline != null && details.deadline <= Date.now());
  const running = details.status === 'running' && details.day === day && configured && !timedOut;
  const reason = details.status !== 'running' || running ? details.reason : timedOut ? '本次互助扫描超时，已停止'
    : details.day !== day ? '已跨日，本次互助结束' : '单一互助设置已变化';
  const activity = ledger.keyRecords({ kinds:['guildAidAsk','guildAidGift','guildAidClaim'], details:{ runKey:key } });
  const {sent, received, published} = trackedRun(ledger, key).progress({ ...activity, [key]:run });
  return {runKey:key, trigger:details.trigger, day:details.day, running, reason, status:details.status,
    startedAt:new Date(details.startedAt).toISOString(), timedOut,
    giftCount:details.giftCount, claimCount:details.claimCount, sent, received, published};
}
