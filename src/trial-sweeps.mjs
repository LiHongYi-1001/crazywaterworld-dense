import { limitOrUnlimited } from './configured-limits.mjs';
// 试炼钻石/免广告扫荡：只使用游戏正常请求，费用与权益在发送前再次核对。
import { exactAutomationId } from './automation-policy.mjs';
import { readAdMode, adAccess, adAccessValid, takeAdSlot, prepareAd, coolAd, AD_PACED_REASON } from './ad-shop.mjs';
import { freeSweepState,freeTrialVerification } from './trials.mjs';
const rows = (config, key) => config?.tables?.[key]?.data ?? [];
const valid = n => Number.isSafeInteger(n) && n >= 0;
const nowOf = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
const dayOf = now => Math.floor((now + 28800) / 86400);
const effectIds = { 1: 4, 2: 3, 3: 5 };
const active = new WeakSet();
function quantity(value) {
  if (valid(value)) return value;
  let n;
  if (typeof value === 'string' && /^\d+$/.test(value)) n = BigInt(value);
  else if (Number.isInteger(value?.low) && Number.isInteger(value?.high)) n = (BigInt(value.high) << 32n) + BigInt(value.low >>> 0);
  return n >= 0n && n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null;
}
function keyOf(state, mode) { return `trialSweep:${state.worldId}:${state.playerId}:${state.day}:${state.raidId}:${mode}:${mode === 'paid' ? state.buyUsed : state.adUsed}`; }

export function readTrialSweepRecords(ledger, player) {
  const worldId = exactAutomationId(player?.worldId), playerId = exactAutomationId(player?.playerId);
  if (!worldId || !playerId) return {};
  return {
    ...ledger.keyRecords({ prefixes:[`trialSweep:${worldId}:${playerId}:`] }),
    ...ledger.keyRecords({ kinds:['trialSweep'], details:{ worldId, playerId }, unconfirmedOnly:true }),
  };
}

function trialPendingRecords(ledger, { worldId, playerId, raidId }, activeOnly = false) {
  if (!worldId || !playerId) return {};
  return ledger.keyRecords({ kinds:['trialSweep'], details:{ worldId, playerId, raidId },
    unconfirmedOnly:true, pendingOnly:activeOnly });
}
function pendingFor(state, records) {
  return Object.values(records).find(r => !r.confirmed && !r.expired && r.details?.kind === 'trialSweep' && r.details.worldId === state.worldId &&
    r.details.playerId === state.playerId && r.details.raidId === state.raidId && (r.details.mode !== 'ad' || r.details.day === state.day));
}

function adCounts(config, raidId, water) {
  const id = effectIds[raidId], entries = Array.isArray(water?.adv) ? water.adv.filter(row => row?.id === id) : [];
  const limit = rows(config, 'AdvEffectCfg').find(row => row.id === id)?.dailyLimit;
  if (entries?.length !== 1 || !valid(entries[0].gotTimes) || !valid(limit)) return null;
  const used = entries[0].gotTimes;
  return { adUsed: used, adLimit: limit, adLeft: Math.max(0, limit - used), effectId: id };
}

export async function readTrialSweeps(client, protocol, config, player, settings, raidId, { channel = {}, usage = { counters: {} }, records = {}, pendingDiamonds = 0, water, checkAds = true } = {}) {
  const now = nowOf(client), name = rows(config, 'TrialRaidCfg').find(r => r.raidId === raidId)?.title;
  const state = { raidId, name, day: dayOf(now), worldId: exactAutomationId(player?.worldId), playerId: exactAutomationId(player?.playerId), passedStage: null,
    buyUsed: null, normalLimit: null, normalLeft: null, adUsed: null, adLimit: null, adLeft: null, ruby: null,
    free: null, paid: { allowed: false, cost: null, reason: '' }, ad: { allowed: false, cost: 0, reason: '' } };
  if (!name || !state.worldId || !state.playerId) { state.paid.reason = state.ad.reason = '副本、区服或角色身份未确认'; return state; }
  if (water !== undefined) Object.assign(state, adCounts(config, raidId, water));
  const pref = settings?.trials;
  try {
    const reply = await client.request('TrialRaidInfoRequest', { raidId }, 'TrialRaidInfoResponse');
    const raid = reply?.raid, stages = rows(config, 'TrialRaidStageCfg').filter(row => row.raidId === raidId);
    const stage = stages.find(row => row.stageId === raid?.passedStage);
    if (raid?.raidId !== raidId || !valid(raid.buySweepTimes)) throw new Error('试炼普通扫荡次数未确认');
    state.buyUsed = raid.buySweepTimes; state.passedStage = raid.passedStage;
    if (!stage || !(player.level >= stage.openLevel)) throw new Error('需要先通关该副本并满足关卡等级');
    const prices = rows(config, 'TrialRaidBuySweepCfg').slice().sort((a,b) => a.buyTimes - b.buyTimes);
    if (!prices.length || prices.some(r => !valid(r.buyTimes) || r.buyTimes < 1 || !valid(r.costRuby)) || new Set(prices.map(r => r.buyTimes)).size !== prices.length) throw new Error('扫荡价格表无效或档位重复');
    if (prices[0].buyTimes === 1) {
      const limit = freeSweepState({ ...raid, buySweepTimes: 0 }, stages, player.level, prices).left;
      const { left } = freeSweepState(raid, stages, player.level, prices);
      state.free = { used: Math.min(raid.buySweepTimes, limit), limit, left };
    }
    const price = prices.find(r => r.buyTimes === state.buyUsed + 1) ?? (state.buyUsed + 1 > prices.at(-1)?.buyTimes ? prices.at(-1) : null);
    if (!price || !valid(price.costRuby)) throw new Error('下一次普通扫荡费用未确认');
    state.paid.cost = price.costRuby;
    if (!price.costRuby) { state.paid.reason = state.ad.reason = '当前首轮可免费扫荡，请先使用免费次数'; return state; }
    const vip = rows(config, 'VipLevelCfg').find(r => r.level === player.vip?.vipLevel);
    try {
      const [cards, resources] = await Promise.all([client.request('MonthCardRequest', {}, 'MonthCardResponse'), client.request('AllResourceRequest', {}, 'AllResourceResponse')]);
      if (!vip || !Array.isArray(cards.cardItem) || !Array.isArray(resources.list)) throw new Error('VIP、月卡或钻石状态未确认');
      const base = rows(config, 'TrialRaidParamCfg').find(r => r.paramName === '试炼副本扫荡次数')?.paramValue;
      const bonus = vip.effects?.find(r => r[0] === '试炼扫荡次数')?.[1] ?? 0;
      if (!valid(base) || !valid(bonus)) throw new Error('普通扫荡次数上限未确认');
      let extra = 0; const cardTypes = new Set();
      for (const card of cards.cardItem) {
        if (!Number.isSafeInteger(card.endTime) || cardTypes.has(card.type)) throw new Error('月卡状态异常'); cardTypes.add(card.type);
        if (card.endTime <= now && card.endTime !== -1) continue;
        const type = card.type === protocol.MonthCardType?.MONTH_CARD_NORMAL ? '普通月卡' : card.type === protocol.MonthCardType?.MONTH_CARD_SENIOR ? '高级月卡' : null;
        const cfg = rows(config, 'MonthCardCfg').find(r => r.id === type);
        if (!cfg || !Array.isArray(cfg.effectList)) throw new Error('有效月卡效果未确认');
        const amount = cfg.effectList.find(r => r[0] === '试炼扫荡次数')?.[1] ?? 0;
        if (!valid(amount)) throw new Error('月卡扫荡次数无效'); extra += amount;
      }
      state.normalLimit = base + bonus + extra;
      if (!valid(state.normalLimit)) throw new Error('普通扫荡次数上限无效');
      state.normalLeft = Math.max(0, state.normalLimit - state.buyUsed);
      const currency = resources.list.filter(r => r.res === protocol.Resource?.RUBY);
      state.ruby = currency.length === 1 ? quantity(currency[0].amount) : null;
      const used = usage.counters ?? {}, paidCount = used['trialPaid' + raidId] ?? 0, allSpent = used.diamonds ?? 0;
      if (![state.ruby, paidCount, allSpent, pendingDiamonds, limitOrUnlimited(pref?.paidPerRaidLimit), settings?.resources?.diamondThreshold, limitOrUnlimited(settings?.resources?.diamondDailyLimit)].every(valid)) throw new Error('钻石余额、扫荡次数或全局预算未确认');
      if (!state.normalLeft) state.paid.reason = '今日普通扫荡次数已用完';
      else if (!settings.resources.allowDiamonds) state.paid.reason = '钻石消耗总开关已关闭';
      else if (paidCount >= limitOrUnlimited(pref.paidPerRaidLimit)) state.paid.reason = '已达本工具每副本每日钻石扫荡上限';
      else if (allSpent + price.costRuby > limitOrUnlimited(settings.resources.diamondDailyLimit)) state.paid.reason = '本次费用超过全局每日钻石预算';
      else if (state.ruby - pendingDiamonds - price.costRuby < settings.resources.diamondThreshold) state.paid.reason = '钻石不足或会低于全局保留量';
      else state.paid.allowed = true;
    } catch (error) { state.paid.reason = error.message; }
    if (checkAds) try {
      const mode = await readAdMode(client,config.tables,{ ...channel,player,settings });
      if (mode.reason) throw Error(mode.reason);
      state.ad.waitMs = mode.waitMs;
      const counts = adCounts(config, raidId, water === undefined ? await client.request('OnWaterRequest', {}, 'OnWaterResponse') : water);
      if (!counts) throw new Error('该副本广告扫荡剩余次数未确认');
      Object.assign(state, counts);
      if (!state.adLeft) state.ad.reason = '今日该副本广告扫荡次数已用完'; else state.ad.allowed = true;
    } catch (error) { state.ad.reason = error.message; }
    if (pendingFor(state, records)) state.paid.reason = state.ad.reason = '前次试炼扫荡结果待确认，暂停该副本的新增扫荡';
    for (const mode of ['paid','ad']) {
      if (records[keyOf(state,mode)] && !state[mode].reason) state[mode].reason = '本次计数对应的扫荡已提交，等待状态更新';
      if (state[mode].reason) state[mode].allowed = false;
    }
  } catch (error) { state.paid.reason = state.ad.reason = error.message; }
  return state;
}

export async function readTrialSweepPreview(client, protocol, config, player, settings, { channel, ledger, freeEnabled }) {
  const day = dayOf(nowOf(client)), usage = ledger.snapshot(), confirmed = ledger.confirmedCounters();
  const records = readTrialSweepRecords(ledger, player), pendingDiamonds = ledger.pendingCounters().diamonds ?? 0;
  const water = await client.request('OnWaterRequest', {}, 'OnWaterResponse', 8000).catch(() => null);
  const { trials } = settings;
  const selected = new Set(trials.raidIds.map(Number));
  const options = { channel, usage, records, pendingDiamonds, water: water ?? null };
  const items = [], actions = [];
  let plannedDiamonds = 0;

  for (const raid of rows(config, 'TrialRaidCfg')) {
    const { raidId, title } = raid;
    const state = await readTrialSweeps(client, protocol, config, player, settings, raidId, options);
    const { free, adLeft, adLimit, adUsed, normalLeft, normalLimit, buyUsed } = state;
    const freeReason = !freeEnabled ? '首轮免费扫荡未开启' : !free ? state.paid.reason || '首轮免费次数待同步'
      : free.left > 0 ? '' : free.limit === 0 ? '该副本没有首轮免费档' : '今日首轮免费次数已用完';
    const scopeReason = selected.has(raidId) ? '' : '未选入自动额外扫荡';
    const adReason = !trials.ads ? '广告扫荡未开启' : scopeReason || state.ad.reason;
    let paidReason = !trials.paid ? '钻石扫荡未开启' : scopeReason || state.paid.reason;
    if (!paidReason && (usage.counters.diamonds ?? 0) + plannedDiamonds + state.paid.cost > limitOrUnlimited(settings.resources.diamondDailyLimit))
      paidReason = '本次可排动作会超过全局每日钻石预算';
    if (!paidReason && state.ruby - pendingDiamonds - plannedDiamonds - state.paid.cost < settings.resources.diamondThreshold)
      paidReason = '本次可排动作会低于全局钻石保留量';
    const paidUsed = confirmed['trialPaid' + raidId] ?? 0;
    items.push({ name: title,
      free: { used: free?.used ?? null, limit: free?.limit ?? null, left: free?.left ?? null, reason: freeReason },
      ad: { used: adUsed, limit: adLimit, left: adLeft, reason: adReason },
      paid: { used: paidUsed, limit: trials.paidPerRaidLimit, normalUsed: buyUsed, normalLimit, normalLeft, reason: paidReason },
    });
    if (!freeReason) actions.push({ kind: 'trialSweep', label: title + '首轮免费扫荡（剩余 ' + free.left + ' 次）', costs: [] });
    if (!adReason && state.ad.allowed) actions.push({ kind: 'trialAdSweep', label: title + '广告扫荡', costs: [] });
    if (!paidReason && state.paid.allowed) {
      actions.push({ kind: 'trialPaidSweep', label: title + '钻石扫荡', costs: [{ id: 'RUBY', num: state.paid.cost }] });
      plannedDiamonds += state.paid.cost;
    }
  }
  if (dayOf(nowOf(client)) !== day) throw new Error('已跨过每日重置时间，请重新预览扫荡次数');
  return { actions, items, paidConfirmed: items.reduce((total, row) => total + row.paid.used, 0),
    diamonds: confirmed.trialDiamonds ?? 0 };
}

export async function executeTrialSweep(client, protocol, config, player, raidId, mode, { getSettings, ledger, channel = {}, enabled = () => true, expected = null, manual = false } = {}) {
  if (!['paid','ad'].includes(mode)) throw new Error('请选择钻石或免广告扫荡');
  if (!ledger?.reserve || !getSettings) throw new Error('缺少扫荡预算与确认记录');
  if (active.has(client)) return { skipped: true, reason: '试炼扫荡正在处理' };
  const permitted = () => enabled() && client.connected && (manual || getSettings()?.trials?.[mode === 'paid' ? 'paid' : 'ads']);
  if (!permitted()) return { skipped: true, reason: '对应扫荡未开启或账号已暂停' };
  active.add(client);
  const title = (rows(config,'TrialRaidCfg').find(r=>r.raidId===raidId)?.title ?? '试炼') + (mode === 'paid' ? '钻石扫荡' : '免广告扫荡');
  try {
    const scope = { raidId, day:dayOf(nowOf(client)), worldId:exactAutomationId(player?.worldId), playerId:exactAutomationId(player?.playerId) };
    const limit = rows(config,'AdvEffectCfg').find(row => row.id === effectIds[raidId])?.dailyLimit;
    const doneKey = !manual && scope.worldId && scope.playerId && valid(limit)
      ? `trialAd:${scope.worldId}:${scope.playerId}:${scope.day}:${raidId}:${limit}` : '';
    const knownExhausted = !!(doneKey && ledger.hasDailyCompletion?.(doneKey) && !pendingFor(scope, trialPendingRecords(ledger, scope, true)));
    if (mode === 'ad' && knownExhausted) return { title, skipped:true, cached:true, reason:'今日该副本广告扫荡次数已用完' };
    const markDone = state => {
      if (doneKey && state.adLeft === 0 && state.adLimit === limit && state.day === scope.day
        && dayOf(nowOf(client)) === scope.day && state.worldId === scope.worldId && state.playerId === scope.playerId
        && !pendingFor(scope, trialPendingRecords(ledger, scope, true))) ledger.markDailyCompletion?.(doneKey);
    };
    const read = () => readTrialSweeps(client, protocol, config, player, getSettings(), raidId, { channel, usage: ledger.snapshot(),
      records: readTrialSweepRecords(ledger, player), pendingDiamonds: ledger.pendingCounters().diamonds ?? 0, checkAds:!knownExhausted });
    let state = await read();
    const freeJournal = mode==='paid' ? freeTrialVerification(client,raidId,scope.day) : null;
    const outstandingFree = freeJournal?.pending()[0];
    if (outstandingFree) {
      if (state.day!==scope.day || !valid(state.buyUsed) || state.buyUsed<outstandingFree.nextCount)
        return {title,skipped:true,reason:'前次免费扫荡待核对，暂缓使用普通次数'};
      await freeJournal.transition(outstandingFree,'confirmed',{source:'普通扫荡次数回读',result:String(state.buyUsed)});
    }
    let reconciled = false;
    for (const [key, record] of Object.entries(trialPendingRecords(ledger, state))) {
      const d = record.details;
      if (!record.confirmed && d?.kind === 'trialSweep' && d.worldId === state.worldId && d.playerId === state.playerId && d.raidId === raidId && d.day === state.day &&
        ((d.mode === 'paid' && state.buyUsed >= d.nextCount) || (d.mode === 'ad' && state.adUsed != null && state.adUsed >= d.nextCount))) { ledger.resolveKey(key, true); reconciled = true; }
    }
    if (reconciled) state = await read();
    markDone(state);
    if (!state[mode].allowed) return { title, skipped: true, reason: state[mode].reason };
    const quote = { passedStage: state.passedStage, buyUsed: state.buyUsed, adUsed: state.adUsed, cost: state[mode].cost, day: state.day };
    if (expected && Object.keys(quote).some(k => expected[k] !== quote[k])) throw new Error('试炼进度、费用或次数已变化，请刷新后再扫荡');
    const settings = getSettings(), fresh = await read();
    if (!permitted() || settings !== getSettings() || !fresh[mode].allowed || fresh.worldId !== state.worldId || fresh.playerId !== state.playerId ||
      fresh.passedStage !== state.passedStage || fresh.day !== state.day || fresh.buyUsed !== state.buyUsed || fresh.adUsed !== state.adUsed || fresh[mode].cost !== state[mode].cost) return { title, skipped: true, reason: '发送前扫荡条件已变化，未执行' };
    const paid = mode === 'paid', cost = fresh[mode].cost, counter = 'trialPaid' + raidId;
    const access = paid ? null : await adAccess(client,config.tables,{player,...channel,getSettings,ledger});
    const target='effect:'+fresh.effectId;
    if(!paid && !takeAdSlot(client,access,{target})) return {title,skipped:true,reason:access.reason||AD_PACED_REASON};
    const ticket = ledger.reserve(paid ? { diamonds: cost, trialDiamonds: cost, [counter]: 1 } : {}, paid ? { diamonds: limitOrUnlimited(settings.resources.diamondDailyLimit), [counter]: limitOrUnlimited(settings.trials.paidPerRaidLimit) } : {}, {},
      { uniqueKey: keyOf(fresh,mode), details: { kind:'trialSweep', mode, raidId, worldId:fresh.worldId,
        playerId:fresh.playerId, day:fresh.day, nextCount:(paid?fresh.buyUsed:fresh.adUsed)+1,
        request:'TrialRaidBuySweepRequest',origin:manual?'手动':'挂机',quotedDiamonds:paid?cost:undefined } });
    if (!permitted() || getSettings() !== settings || dayOf(nowOf(client)) !== fresh.day) { ledger.cancel(ticket); return { title, skipped:true, reason:'扫荡已暂停或已跨日' }; }
    try {
      if (!paid) {
        if (protocol.AdvType?.ADV_EFFECT !== 1) throw new Error('广告请求类型未确认');
        const allowed=()=>permitted()&&adAccessValid(access)&&settings===getSettings()&&dayOf(nowOf(client))===fresh.day;
        const ready=await prepareAd(client,access,{type:protocol.AdvType.ADV_EFFECT,id:fresh.effectId},allowed);
        if(!ready || !allowed()) {
          if(access.waitMs>0){ledger.cancel(ticket);return {title,skipped:true,reason:'等待已取消，未发送扫荡'};}
          return { title, pending:true, ok:false, error:'广告准备已提交，扫荡已暂停；保留记录等待核对' };
        }
        if(access.waitMs>0){const current=await read();if(!allowed()||current.day!==fresh.day||current.worldId!==fresh.worldId||current.playerId!==fresh.playerId||current.passedStage!==fresh.passedStage||current.adUsed!==fresh.adUsed){ledger.cancel(ticket);return {title,skipped:true,reason:'等待期间试炼状态已变化，未发送扫荡'};}}
      }
      // 发送前同步复核：过读取门后授权可能已被撤销，明确未发送则释放本次预留。
      const sendAllowed = () => permitted() && settings === getSettings() && dayOf(nowOf(client)) === fresh.day && (paid || adAccessValid(access));
      await client.sendWatch('TrialRaidBuySweepRequest', { raidId, useAdvCard:!paid }, { window:600, beforeSend: sendAllowed });
      const after = await read();
      const confirmed = after.day === fresh.day && after.worldId === fresh.worldId && after.playerId === fresh.playerId && (paid ? after.buyUsed === fresh.buyUsed+1 : after.adUsed === fresh.adUsed+1);
      if (confirmed) {
        const debitMatched = paid && valid(after.ruby) && fresh.ruby - after.ruby === cost;
        ledger.confirm(ticket, debitMatched ? {diamonds:cost,trialDiamonds:cost} : null,
          {observation:debitMatched ? '扫荡次数与钻石余额回读' : '扫荡次数回读'});
        markDone(after);
        return { title, ok:true, cost, note:'服务端已确认扫荡次数增加' };
      }
      return { title, ok:false, pending:true, error:'扫荡已发送，次数变化尚未确认；保留额度和记录，不重复提交' };
    } catch (error) {
      if (error.notSent) { ledger.cancel(ticket); return { title, skipped:true, reason:'发送前授权已取消，未发送扫荡' }; }
      const rejected = error.prompt && ['WatchAdvRequest','TrialRaidBuySweepRequest'].includes(error.request);
      if (rejected) { ledger.cancel(ticket); if(!paid)coolAd(client,target); }
      return { title, ok:false, pending:!rejected, error:error.message };
    }
  } finally { active.delete(client); }
}

export async function runExtraTrialSweeps(client, protocol, config, player, { getSettings, ledger, channel, enabled, report } = {}) {
  for (const mode of ['ad','paid']) {
    if (!enabled(mode)) continue;
    for (const id of getSettings().trials.raidIds) {
      if (!enabled(mode)) break;
      try {
        const result = await executeTrialSweep(client, protocol, config, player, Number(id), mode, { getSettings, ledger, channel, enabled:()=>enabled(mode) });
        if (!result.cached) report(result, mode);
      }
      catch (error) { report({ title:'试炼'+(mode==='paid'?'钻石':'免广告')+'扫荡', ok:false, error:error.message }, mode); }
    }
  }
}
