import { dayOf, natural, positive, table, windowOpen } from './activity-actions.mjs';
import { merchantFinalTradingCutoff, merchantTiming } from './merchant-planner.mjs';
import { exactAutomationId } from './automation-policy.mjs';

const pointer = '海商王加速';
const clockLabel = new Intl.DateTimeFormat('zh-CN', { timeZone:'Asia/Shanghai', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });

export function merchantPointerIntel(config, event, radar, time, minimum) {
  if (!positive(minimum)) return null;
  const timing = merchantTiming(config,event,time);
  if (!timing.tradingOpen) return null;
  const portGoods = new Map(), goods = new Set(table(config,'TradeGoodsCfg').map(row => row.goodsId));
  for (const port of Array.isArray(radar?.radar) ? radar.radar : []) {
    if (!positive(port?.cityId)) continue;
    const shortage = goods.has(port.rareGoodsId) ? port.rareGoodsId : null;
    const previous = portGoods.get(port.cityId);
    portGoods.set(port.cityId, previous === undefined || previous === shortage ? shortage : null);
  }
  const known = portGoods.size ? [...portGoods.values()].filter(positive).length : null;
  const required = portGoods.size ? Math.min(minimum,portGoods.size) : minimum;
  const releaseAt = timing.tradeEndTime - 7 * 3600;
  const reason = time < releaseAt && (known === null || known < required)
    ? (known === null ? '联盟紧缺商情待同步' : '已知紧缺港 ' + known + '/' + required + ' 个') + '，暂缓用针，情报达标或 ' +
      clockLabel.format(releaseAt * 1000) + ' 后放行' : '';
  return {known,required,releaseAt,reason};
}
const param = (config, key) => table(config, 'ActivityTradeCfg').find(row => row.key === key)?.value;

function firstAllyArrival(state, actor, time) {
  const self = exactAutomationId(actor?.playerId), guild = exactAutomationId(actor?.guildId);
  if (!self || !guild || !Array.isArray(state.worldCargo)) return null;
  const guildIdx = Number(BigInt(guild) % 1000n);
  if (!guildIdx) return null;
  let earliest = Infinity;
  for (const other of state.worldCargo) {
    const id = exactAutomationId(other?.playerId), cargo = other?.cargo;
    if (id && id !== self && other.guildIdx === guildIdx && cargo?.moveToCityId === state.cargo.moveToCityId
      && positive(cargo.cityId) && cargo.cityId !== cargo.moveToCityId && positive(cargo.moveStartTime)
      && cargo.moveStartTime <= time && positive(cargo.moveEndTime) && cargo.moveEndTime > time)
      earliest = Math.min(earliest,cargo.moveEndTime);
  }
  return Number.isFinite(earliest) ? earliest : null;
}

function tradeDeadline(config, event, time) {
  const hours = String(param(config, '海商王贸易时间')).split('-').map(Number);
  if (hours.length !== 2 || !hours.every(natural) || hours[0] >= hours[1] || hours[1] > 24) return null;
  const start = dayOf(time) * 86400 - 28800;
  if (time < start + hours[0] * 3600 || time >= start + hours[1] * 3600) return null;
  return Math.min(event.endTime, start + hours[1] * 3600);
}

function turnoverMetrics(options, event, time, maxAge) {
  const value = options.metrics ?? options.turnoverSample ?? options;
  const observedAt = Object.hasOwn(value ?? {}, 'turnoverObservedAt') ? value.turnoverObservedAt : value?.observedAt;
  if (!value || value.period !== event.period || value.startTime !== event.startTime
    || !natural(observedAt) || observedAt > time || time - observedAt > maxAge
    || value.turnoverSampleCount != null && (!natural(value.turnoverSampleCount) || value.turnoverSampleCount < 2)
    || value.turnoverSampleSeconds != null && (!natural(value.turnoverSampleSeconds) || value.turnoverSampleSeconds < 60)
    || !Number.isFinite(value.turnoverProfitPerSecond) || value.turnoverProfitPerSecond <= 0
    || value.turnoverProfitPerSecond > Number.MAX_SAFE_INTEGER) return null;
  return { ...value, turnoverObservedAt: observedAt };
}

function targetMarket(config, event, cityId, time, maxAge, options) {
  const epoch = merchantTiming(config, event, time).marketEpoch;
  return [...(Array.isArray(options.markets) ? options.markets : []), options.targetMarket, options.market].filter(market =>
    market?.cityId === cityId && market.period === event.period && market.startTime === event.startTime
    && natural(market.observedAt) && market.observedAt <= time && time - market.observedAt <= maxAge
    && merchantTiming(config, event, market.observedAt).marketEpoch === epoch && Array.isArray(market.goods)
    && market.goods.every(good => positive(good?.goodsId) && positive(good.price))
    && new Set(market.goods.map(good => good.goodsId)).size === market.goods.length
  ).sort((a, b) => b.observedAt - a.observedAt)[0];
}

// 周转收益只来自同一期近期确认成交；未知未来库存、刷新后报价不能产生额外收益。
export function planMerchantSpeed(config, event, state, radar, stock, settings, time, options = {}) {
  const none = reason => ({ kind: 'none', reason });
  const wait = reason => ({ kind: 'wait', reason });
  if (settings?.autoSpeedUp !== true) return none('未开启商会指针加速');
  if (!windowOpen(event, time) || state?.period !== event.period) return none('海商王本期未开放');
  const cargo = state.cargo;
  if (!cargo || !positive(cargo.cityId) || !positive(cargo.moveToCityId) || cargo.cityId === cargo.moveToCityId
    || !positive(cargo.moveStartTime) || !positive(cargo.moveEndTime) || cargo.moveStartTime > time
    || cargo.moveEndTime <= time) return none('商船当前不在可确认的航程中');
  const deadline = tradeDeadline(config, event, time);
  if (deadline === null) return none('不在开放交易时段');
  const actionSeconds = Math.max(60, Number.isFinite(options.actionSeconds) ? Math.ceil(options.actionSeconds) : 60);
  const mode = settings.speedUpMode ?? 'profit';
  const finalCargo = mode === 'finalCargo';
  const evening = options.evening === true;
  const timing = merchantTiming(config, event, time);
  if (finalCargo && merchantFinalTradingCutoff(timing, event) === null) return none('指针留到本期最后一个交易时段');
  if (evening && merchantFinalTradingCutoff(timing, event) !== null) return none('本期最后交易日按结束时段核对航次');
  const discount = settings.estimateDiscountPercent ?? 10;
  const threshold = settings.speedUpMinProfit ?? 1000;
  const keep = settings.keepPointers ?? 0;
  const maxAge = settings.quoteMaxAgeSeconds ?? 300;
  const maxPerLeg = settings.speedUpMaxPerLeg ?? 4;
  const usedPointers = options.usedPointers ?? 0;
  const perPointer = Number(param(config, '海商王加速时长')) * 60;
  const guard = settings.guardLastPointer === true && positive(perPointer) && cargo.moveEndTime - time <= perPointer;
  const arrivalMode = evening ? 'evening' : finalCargo ? 'finalCargo' : guard ? 'guard' : ['race','full'].includes(mode) ? mode : null;
  const dailyRemaining = options.dailyRemaining ?? Number.MAX_SAFE_INTEGER;
  if (!['deadline', 'profit', 'race', 'full', 'finalCargo'].includes(mode) || !natural(discount) || discount >= 100 || !positive(threshold)
    || !natural(dailyRemaining)
    || !natural(keep) || !positive(maxAge) || !positive(maxPerLeg) || !natural(usedPointers))
    return wait('商会指针策略参数无效');
  const fullVoyage = Number(param(config, '海商王行驶时间')) * 60;
  // 成交速率与港口报价的时效不同：样本最多使用两段完整航程（或更长的报价配置），新快照不续期。
  const turnoverMaxAge = positive(fullVoyage) ? Math.max(maxAge, fullVoyage * 2) : maxAge;
  const metrics = mode === 'profit' ? turnoverMetrics(options, event, time, turnoverMaxAge) : null;
  const knownMarket = targetMarket(config, event, cargo.moveToCityId, time, maxAge, options);
  const nextRefreshAt = timing.nextRefreshAt;
  const totalBatches = Array.isArray(state.player?.goods) ? Math.max(1, state.player.goods.length) : null;
  const refreshPossible = mode === 'profit' && knownMarket && positive(nextRefreshAt)
    && cargo.moveEndTime + (totalBatches ?? 1) * actionSeconds >= nextRefreshAt;
  if (!arrivalMode && totalBatches !== null && cargo.moveEndTime <= deadline - totalBatches * actionSeconds && !metrics && !refreshPossible)
    return none('正常到港后仍有逐批成交时间，无需加速');
  if (deadline - time < actionSeconds) return wait('剩余时间不足以预留一轮 ' + actionSeconds + ' 秒成交，不使用指针');
  if (!positive(perPointer) || !positive(fullVoyage)) return wait('指针时长或航程配置未确认');
  const limit = Math.max(0, Math.min(dailyRemaining, Math.floor(fullVoyage / perPointer) - usedPointers, maxPerLeg - usedPointers,
    Math.ceil((cargo.moveEndTime - time) / perPointer)));
  if (!Array.isArray(radar?.radar)) return wait('目的港列表未同步，不使用指针');
  const ports = radar.radar.filter(row => row?.cityId === cargo.moveToCityId);
  if (ports.length !== 1 || !positive(ports[0].cityId)) return wait('目的港资格未确认，不使用指针');
  const ship = table(config, 'TradeShipCfg').find(row => row.lv === cargo.cargoLv);
  const definitions = new Map(table(config, 'TradeGoodsCfg').map(row => [row.goodsId, row]));
  const goods = state.player?.goods;
  if (!ship || !positive(ship.capacity) || !natural(ship.profitMargin) || !Array.isArray(goods)
    || !goods.length || goods.some(row => !row || typeof row !== 'object')
    || new Set(goods.map(row => row.pid)).size !== goods.length)
    return wait('船舶或持货批次未确认，不使用指针');
  const knownQuotes = new Map(knownMarket?.goods.map(good => [good.goodsId, good.price]) ?? []);
  let usedCapacity = 0, estimatedProfit = 0, saleCount = 0, quotedProfit = 0, profitableShortage = false;
  const estimatedBatches = [], quotedBatches = [];
  for (const good of goods) {
    const cfg = definitions.get(good.goodsId);
    if (!natural(good.pid) || !positive(good.num) || !positive(good.buyPrice) || !positive(good.cityId)
      || !positive(cfg?.capacity) || !positive(cfg.unitPrice)) return wait('持货成本或舱位未确认，不使用指针');
    usedCapacity += cfg.capacity * good.num;
    // 本港特产不能按基准价假设盈利，来源港批次也不可出售。
    if (good.cityId === cargo.moveToCityId) continue;
    const knownPrice = knownQuotes.get(good.goodsId);
    if (good.goodsId === ports[0].specGoodsId && !positive(knownPrice)) continue;
    // 亲自观察到的低价作为保守上限；即使到港已跨报价有效期，也不恢复为较高基准价。
    // 历史高价不抬高估值，所有目的港价格都仍是带风险折扣的估算。
    const basis = Math.min(cfg.unitPrice, knownQuotes.get(good.goodsId) ?? cfg.unitPrice);
    const price = Math.floor(basis * (100 - discount) / 100);
    const gain = Math.floor(Math.max(0, price - good.buyPrice) * good.num * (1 + ship.profitMargin / 10000));
    estimatedProfit += gain;
    if (gain > 0) {
      saleCount++; estimatedBatches.push(gain);
      if (good.goodsId === ports[0].rareGoodsId) profitableShortage = true;
    }
    const quotedGain = positive(knownPrice)
      ? Math.floor(Math.max(0, Math.floor(knownPrice * (100 - discount) / 100) - good.buyPrice) * good.num * (1 + ship.profitMargin / 10000))
      : gain;
    quotedProfit += quotedGain;
    if (quotedGain > 0) quotedBatches.push(quotedGain);
  }
  if (!natural(usedCapacity) || usedCapacity > ship.capacity || !natural(estimatedProfit) || !natural(quotedProfit))
    return wait('持货舱位或利润计算异常，不使用指针');
  if (!positive(saleCount) && !(refreshPossible && quotedProfit > estimatedProfit))
    return wait('风险折扣后的目的港估值没有可盈利出售的批次');
  const saleSeconds = saleCount * actionSeconds;
  const normalCanSell = positive(saleCount) && cargo.moveEndTime <= deadline - saleSeconds;
  if (!arrivalMode && normalCanSell && !metrics && !refreshPossible)
    return none('正常到港后足够完成可盈利批次出售，无需加速');
  const have = stock instanceof Map ? stock.get(pointer) ?? 0 : null;
  if (!natural(have)) return wait('商会指针库存未同步');
  const available = Math.min(limit, Math.max(0, have - keep));
  if (!available) return wait('留足保留量或本航程用量上限后的商会指针不足');
  if (evening) {
    if (!profitableShortage) return wait('目的港紧缺货尚无盈利依据，保留指针');
    const latestArrival = deadline - saleSeconds - 1;
    if (cargo.moveEndTime <= latestArrival) return none('自然到港仍来得及成交，保留指针');
    const useNum = Math.ceil((cargo.moveEndTime - latestArrival) / perPointer);
    if (time > latestArrival || useNum > available || estimatedProfit / useNum < threshold)
      return wait('收盘前成交时间、收益或指针额度不足');
    const afterEndTime = Math.max(time,cargo.moveEndTime - useNum * perPointer);
    const savedSeconds = cargo.moveEndTime - afterEndTime;
    return { kind:'speed', useNum, have, deadline, afterEndTime, saleCount, saleSeconds, estimatedProfit, savedSeconds,
      evidenceExpiresAt:latestArrival, expected:{request:'TradeSpeedRequest',period:event.period,city:cargo.cityId,
        destination:cargo.moveToCityId,moveStartTime:cargo.moveStartTime,beforeEndTime:cargo.moveEndTime,
        afterEndTime,useNum,accelerationReason:'evening',saleCount,saleSeconds,estimatedProfit,savedSeconds},
      label:'海商王 · 使用商会指针 ×' + useNum + '，收盘前到港，预计可售 ' + saleCount + ' 批' };
  }
  if (arrivalMode) {
    if (finalCargo) {
      const sellable = goods.filter(good => good.cityId !== cargo.moveToCityId).length;
      if (saleCount !== sellable) return wait('部分异港持货尚无可盈利成交的报价依据，保留指针');
      if (cargo.moveEndTime + saleSeconds < deadline) return none('自然到港来得及在收盘前逐批卖出，保留指针');
      const lastArrival = deadline - saleSeconds - 1;
      const readyAt = Math.max(time, deadline - fullVoyage - saleSeconds, cargo.moveEndTime - available * perPointer);
      if (readyAt > lastArrival) return wait('可用指针不足以在收盘前到港并卖完 ' + saleCount + ' 批货，保留指针');
      if (readyAt > time) return { kind:'wait', nextCheckAt:readyAt, reason:'先自然航行，等剩余航时可用额度内的指针一次到港' };
    }
    const rival = arrivalMode === 'race' ? firstAllyArrival(state,options.actor,time) : null;
    if (arrivalMode === 'race' && (!rival || rival > cargo.moveEndTime))
      return none(rival ? '自然到港已领先同港同盟船，保留指针' : '暂无可确认的同港同盟船，保留指针');
    const useNum = arrivalMode === 'race' ? Math.floor((cargo.moveEndTime-rival)/perPointer)+1
      : arrivalMode === 'guard' ? 1 : available;
    if (useNum > available) return wait('剩余指针额度无法抢先到港');
    const afterEndTime = Math.max(time,cargo.moveEndTime-useNum*perPointer);
    if (!positive(saleCount) || afterEndTime + saleSeconds > deadline) return wait('加速后仍没有足够时间完成预计盈利的批次');
    const label = finalCargo ? '最后一船一次到港，预留 ' + saleSeconds + ' 秒按实价卖出 ' + saleCount + ' 批货'
      : arrivalMode === 'race' ? '比最早同港同盟船提前 '+(rival-afterEndTime)+' 秒'
      : arrivalMode === 'guard' ? '一枚指针直接到港' : '在额度内尽快到港';
    return { kind:'speed',useNum,afterEndTime,have,deadline,saleCount,saleSeconds,estimatedProfit,
      evidenceExpiresAt:Math.min(deadline-saleSeconds-(finalCargo?1:0),cargo.moveEndTime-1,rival ? rival-1 : Infinity),
      expected:{request:'TradeSpeedRequest',period:event.period,city:cargo.cityId,destination:cargo.moveToCityId,
        moveStartTime:cargo.moveStartTime,beforeEndTime:cargo.moveEndTime,afterEndTime,useNum,accelerationReason:arrivalMode},
      label:'海商王 · 使用商会指针 ×'+useNum+'，'+label };
  }
  estimatedBatches.sort((a,b)=>b-a);
  quotedBatches.sort((a,b)=>b-a);
  const soldBy = (batches, arrival, until) => {
    const count = Math.max(0, Math.min(batches.length, Math.floor((until-arrival)/actionSeconds)));
    return { count, profit:batches.slice(0,count).reduce((sum,gain)=>sum+gain,0) };
  };
  const naturalSales = soldBy(estimatedBatches,cargo.moveEndTime,deadline);
  const candidates = [];
  for (let useNum = 1; useNum <= available; useNum++) {
    const afterEndTime = Math.max(time, cargo.moveEndTime - useNum * perPointer);
    const savedSeconds = cargo.moveEndTime - afterEndTime;
    const estimatedSales = soldBy(estimatedBatches,afterEndTime,deadline);
    const refreshSales = refreshPossible ? soldBy(quotedBatches,afterEndTime,
      Math.min(deadline,nextRefreshAt-1,knownMarket.observedAt+maxAge)) : null;
    const captureRefresh = refreshSales && refreshSales.profit > estimatedSales.profit;
    const candidate = captureRefresh ? refreshSales : estimatedSales;
    const candidateSaleCount = candidate.count;
    const candidateSaleSeconds = candidateSaleCount * actionSeconds;
    const finishAt = afterEndTime + candidateSaleSeconds;
    if (!positive(candidateSaleCount) || finishAt > deadline) continue;
    const deadlineProfit = Math.max(0,estimatedSales.profit-naturalSales.profit);
    // 只有剩余窗口容得下一次采购、完整航行、出售，历史周转速率才形成额外机会。
    const canRepeat = metrics && deadline - finishAt >= fullVoyage + actionSeconds * 3;
    const turnoverProfit = canRepeat ? Math.floor(metrics.turnoverProfitPerSecond * Math.min(savedSeconds, deadline - finishAt)) : 0;
    const refreshProfit = captureRefresh ? refreshSales.profit-estimatedSales.profit : 0;
    const incrementalProfit = deadlineProfit + turnoverProfit + refreshProfit;
    if (!natural(incrementalProfit) || !positive(incrementalProfit) || incrementalProfit / useNum < threshold) continue;
    const accelerationReason = refreshProfit > 0 ? 'refresh' : turnoverProfit > 0 ? 'turnover' : 'deadline';
    candidates.push({ useNum, afterEndTime, savedSeconds, estimatedIncrementalProfit: incrementalProfit,
      accelerationReason, saleCount: candidateSaleCount, saleSeconds: candidateSaleSeconds,
      estimatedProfit: candidate.profit,
      evidenceExpiresAt: Math.min(deadline,
        turnoverProfit > 0 ? metrics.turnoverObservedAt + turnoverMaxAge : deadline,
        refreshProfit > 0 ? Math.min(knownMarket.observedAt + maxAge, nextRefreshAt) : deadline) });
    // 没有周转或刷新证据时，抢救截止只用能完成成交的最少数量。
    if (!metrics && !refreshPossible || mode === 'deadline') break;
  }
  if (!candidates.length) return wait('指针不足、成交窗口或收益阈值不满足，不盲目部分加速');
  candidates.sort((a, b) => b.estimatedIncrementalProfit - a.estimatedIncrementalProfit || a.useNum - b.useNum);
  const best = candidates[0], { useNum, savedSeconds, estimatedIncrementalProfit, accelerationReason } = best;
  const reasonLabel = { deadline: '抢救截止成交', turnover: '近期确认成交速率评估周转', refresh: '抢在刷新前兑现已观察报价' }[accelerationReason];
  return { kind: 'speed', ...best, have, deadline,
    expected: { request: 'TradeSpeedRequest', period: event.period, city: cargo.cityId,
      destination: cargo.moveToCityId, moveStartTime: cargo.moveStartTime,
      beforeEndTime: cargo.moveEndTime, afterEndTime: best.afterEndTime, useNum,
      accelerationReason, estimatedIncrementalProfit, savedSeconds },
    label: '海商王 · 使用商会指针 ×' + useNum + '，预留 ' + best.saleSeconds + ' 秒完成 ' + best.saleCount + ' 批成交；'
      + reasonLabel + '，提前 ' + savedSeconds + ' 秒，估算增益 ' + estimatedIncrementalProfit + '；'
      + (knownMarket ? '结合到访低价的' : '基准价') + '折扣估算利润 '
      + best.estimatedProfit + '（非目的港实时报价）' };
}

// 自然到港不能作为未知加速请求的成功证据，必须确认同一航程被提前。
export function merchantSpeedMatches(expected, snapshot, time) {
  const cargo = snapshot?.cargo;
  if (expected?.request !== 'TradeSpeedRequest' || !cargo || !positive(expected.beforeEndTime)
    || !natural(expected.afterEndTime) || expected.afterEndTime >= expected.beforeEndTime
    || !positive(expected.moveStartTime) || cargo.moveStartTime !== expected.moveStartTime) return false;
  if (cargo.cityId === expected.destination && time < expected.beforeEndTime
    && (!cargo.moveToCityId || cargo.moveToCityId === expected.destination)) return true;
  return cargo.cityId === expected.city && cargo.moveToCityId === expected.destination
    && positive(cargo.moveEndTime) && cargo.moveEndTime < expected.beforeEndTime
    && cargo.moveEndTime <= expected.afterEndTime;
}
