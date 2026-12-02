import { runAction } from './actions.mjs';
import { claimDailies } from './dailies.mjs';
import { claimHeroShowRewards } from './hero-show-rewards.mjs';
import { surveyTaskRewards, surveyOrderDaily, runTasks } from './tasks.mjs';
import { claimMail } from './mail.mjs';
import { afkClaimAt } from './afk-progression.mjs';
import { sceneVerification } from './scene-verification.mjs';

const pendingOrderRewards = new WeakMap();

async function claimOrderProgress(client, protocol, { config, player, scheduler, enabled, source }) {
  const key = 'orderDaily', label = '领取居民订单进度奖励';
  const currentDay = () => Math.floor(((scheduler?.now() ?? Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000)) + 28800) / 86400);
  const day = currentDay(), scope = [player?.worldId, player?.playerId, day].join(':');
  const journal = sceneVerification(client,'orderReward',String(day),source);
  const check = () => surveyOrderDaily(client, { config, player, scheduler, force:true });
  const defer = () => { if (scheduler) scheduler.defer(key, Math.min(scheduler.nextDay(), scheduler.now() + 180)); };
  const waiting = reason => {
    scheduler?.observe?.(key, reason, 'pending');
    defer();
    return { label, taskKey:key, ok:false, status:'pending', skipped:true, reason };
  };
  const failed = error => {
    scheduler?.observe?.(key, error, 'error');
    defer();
    return { label, taskKey:key, ok:false, error };
  };
  const confirmed = survey => ({ label, taskKey:key, ok:true, status:'confirmed', reason:survey.orderStatus.text });
  const survey = await check();
  if (!enabled()) return;
  const pending = journal?.pending()[0] ?? pendingOrderRewards.get(client);
  if (pending && (journal || pending.scope === scope)) {
    if (survey.orderOfTheDay?.rewardedNum >= pending.tier) {
      await journal?.transition(pending,'confirmed',{source:'当日居民订单进度回读',result:String(pending.tier)});
      pendingOrderRewards.delete(client);
      return confirmed(survey);
    }
    return waiting((survey.orderStatus?.text ? survey.orderStatus.text + ' · ' : '') + pending.tier + ' 单档领取结果待核对');
  }
  if (pending) pendingOrderRewards.delete(client);
  if (survey.orderError) return failed('读取订单进度失败 · ' + survey.orderError);
  const [step] = survey.plan;
  if (!step) return;
  if (!protocol[step.request]) return failed('当前协议未开放订单档位领奖');
  const ticket = await journal?.prepare({ request:step.request,label,tier:step.id,target:step.id+' 单档' },{
    guardKey:day+':'+step.id,guardUntil:((day+1)*86400-28800)*1000,
  });
  if (!journal) pendingOrderRewards.set(client, { scope, tier:step.id });
  let sent = false;
  try {
    await client.sendWatch(step.request, step.body, { window:400, beforeSend:()=>enabled()&&currentDay()===day });
    await journal?.transition(ticket,'sent');
    sent = true;
  } catch (error) {
    if (error.notSent || error.prompt && error.request === step.request) {
      pendingOrderRewards.delete(client);
      await journal?.transition(ticket,error.notSent?'canceled':'rejected',{source:error.notSent?'发送前取消':'服务器明确拒绝'});
      return failed(error.message);
    }
  }
  if (!enabled()) return waiting(step.id + ' 单档领取结果待核对');
  const after = await check();
  if (enabled() && currentDay()===day && after.orderOfTheDay?.rewardedNum >= step.id) {
    await journal?.transition(ticket,'confirmed',{source:'当日居民订单进度回读',result:String(step.id)});
    pendingOrderRewards.delete(client);
    return confirmed(after);
  }
  return waiting(step.id + ' 单档' + (sent ? '领取已发送，等待游戏确认' : '领取结果待核对')
    + (after.orderError ? ' · ' + after.orderError : ''));
}

export async function claimRewards(client, protocol, config, onResult, enabled = () => true, onAfkDeadline, scheduler, player,
  { settings = null, getSettings = () => settings, source = '挂机' } = {}) {
  const results = [];
  const ready = key => enabled(key) && (!scheduler || scheduler.due(key));
  const addResult = entry => {
    results.push(entry);
    onResult?.(entry);
  };
  const report = (label, ok, error, taskKey) => addResult({ label, ok, error, ...(taskKey?{taskKey}:{}) });
  async function group(label, work) {
    try { await work(); }
    catch (error) { const keys=({'任务与成就':['tasks'],'日常与赠礼':['dailyRewards','chests','gift'],'邮件':['mail'],'挂机收益':['afk']})[label]??[];for(const key of keys)if(enabled(key))scheduler?.observe?.(key,error.message,'error');report(label, false, error.message,keys[0]); }
  }
  async function draw(key, label, action, params = {}) {
    if (!ready(key)) return;
    await group(label, async () => {
      const reply = await runAction(client, protocol, action, params, { allowMutate: true });
      report(label, true, undefined, key);
      if (action === 'afkDraw') {
        const hours = getSettings()?.afk?.claimIntervalHours;
        const body = reply.body?.afkInfo ?? reply.body;
        if (hours && !(Number(body?.afkStartTime) > 0)) {
          const fresh = await client.request('AfkInfoRequest', {}, 'AfkInfoResponse', 8000).catch(() => null);
          setDeadline(afkClaimAt(fresh?.afkInfo, hours) ?? Math.floor(Date.now()/1000) + 60);
        } else setDeadline(afkClaimAt(body, hours));
      }
    });
  }
  function setDeadline(finishTime) {
    const deadline = finishTime * 1000 - (client.serverClockOffsetMs || 0);
    if (finishTime > 0) onAfkDeadline?.(deadline > Date.now() ? deadline : Date.now() + 60_000);
  }

  if (ready('tasks') && (!getSettings() || getSettings().loop.tasks)) await group('任务与成就', async () => {
    const survey = await surveyTaskRewards(client, { config });
    await runTasks(client, protocol, survey, { allowMutate: true, enabled: () => enabled('tasks') && (!getSettings() || getSettings().loop.tasks), settings,
      onStep: (entry) => report(entry.step.label, entry.ok, entry.error) });
  });
  const orderEnabled = () => {
    const current = getSettings();
    return enabled('tasks') && (!current || current.loop.world && current.resident.rewards);
  };
  if (orderEnabled() && (!scheduler || scheduler.due('orderDaily'))) {
    const result = await claimOrderProgress(client, protocol, { config, player, scheduler, enabled:orderEnabled,source });
    if (result) addResult(result);
  }
  if (['dailyRewards', 'chests', 'gift'].some(ready)) await group('日常与赠礼', () => claimDailies(client, protocol, { config, enabled, scheduler, settings,
    onStep: (entry) => report(entry.note || entry.title, entry.ok, entry.error) }));
  if (ready('mail')) await group('邮件', async () => {
    const attachmentsOnly = getSettings()?.dailies?.mailAttachmentsOnly;
    const entry = await claimMail(client, { attachmentsOnly,source,
      enabled: () => enabled('mail') && getSettings()?.dailies?.mailAttachmentsOnly === attachmentsOnly });
    if (entry.status === 'empty') {
      scheduler?.observe?.('mail', entry.reason);
      if (scheduler) scheduler.defer('mail', scheduler.now() + 180);
    } else { results.push(entry); onResult?.(entry); }
  });
  if (ready('afk')) await group('挂机收益', async () => {
    const { afkInfo } = await client.request('AfkInfoRequest', {}, 'AfkInfoResponse');
    if (!afkInfo) throw Error('挂机收益状态未同步');
    const hours = getSettings()?.afk?.claimIntervalHours;
    const claimAt = afkClaimAt(afkInfo,hours);
    setDeadline(claimAt);
    const reached = claimAt && claimAt * 1000 <= Date.now() + (client.serverClockOffsetMs || 0);
    scheduler?.observe?.('afk','当前闯关等级 '+afkInfo.level+' · 收益'+(reached?'等待领取':'积累中'));
    if (reached) {
      await draw('afk', claimAt === Number(afkInfo.afkFinishTime) ? '闯关挂机收益已满，领取本段收益' : '挂机收益达到领取间隔，领取本段收益', 'afkDraw');
    }
    const level = config?.nextAfkRewardLevel(afkInfo.rewardedLevel ?? 0);
    if (level != null && level <= afkInfo.level) await draw('afk', `挂机等级 ${level} 奖励`, 'afkLevelDraw', { level });
  });
  if (ready('heroShowRewards')) await group('英雄技能展示奖励', () => claimHeroShowRewards(client, config,
    (label, ok, error) => report(label, ok, error, 'heroShowRewards'), () => enabled('heroShowRewards')));
  return results;
}
