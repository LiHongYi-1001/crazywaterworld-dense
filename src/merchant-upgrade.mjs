import { natural, positive, table, windowOpen } from './activity-actions.mjs';
import { merchantActionSeconds, merchantSettings, merchantTiming, planMerchant } from './merchant-planner.mjs';

const defaults = Object.freeze({ autoUpgrade: false, upgradeCoinValuePerDiamond: 100,
  upgradeMinReturnPercent: 150, upgradeMaxLevel: 2, upgradeDailyDiamondLimit: 300 });
const policyOf = settings => ({ ...defaults, ...(settings?.merchant ?? settings ?? {}) });

function quoteReady(config, event, state, market, time, settings) {
  const timing = merchantTiming(config, event, time);
  return market?.cityId === state.cargo?.cityId && natural(market.observedAt) && market.observedAt <= time
    && time - market.observedAt <= settings.quoteMaxAgeSeconds
    && merchantTiming(config, event, market.observedAt).marketEpoch === timing.marketEpoch
    && Array.isArray(market.goods) && market.goods.length > 0
    && market.goods.every(good => positive(good?.goodsId) && positive(good.price) && natural(good.stock))
    && new Set(market.goods.map(good => good.goodsId)).size === market.goods.length;
}

function currentProfitCeiling(config, ship, market, cash, settings, markets) {
  const definitions = new Map(table(config, 'TradeGoodsCfg').map(good => [good.goodsId, good]));
  let capacityYield = 0, cashYield = 0;
  for (const quote of market.goods) {
    const cfg = definitions.get(quote.goodsId);
    if (!positive(cfg?.capacity) || !positive(cfg.unitPrice)) return null;
    // 目的港限制、整数余量和库存均放宽，因此这是旧船收益的上界。
    const history = (Array.isArray(markets) ? markets : []).flatMap(snapshot =>
      Array.isArray(snapshot?.goods) ? snapshot.goods.filter(good => good?.goodsId === quote.goodsId && positive(good.price)) : []);
    const basis = Math.max(cfg.unitPrice, ...history.map(good => good.price));
    const sellPrice = Math.floor(basis * (1 - settings.estimateDiscountPercent / 100));
    const unitProfit = Math.max(0, sellPrice - quote.price) * (1 + ship.profitMargin / 10000);
    capacityYield = Math.max(capacityYield, unitProfit / cfg.capacity);
    cashYield = Math.max(cashYield, unitProfit / quote.price);
  }
  // 每种商品成交向上取整最多再增加一枚币。
  return Math.ceil(Math.min(ship.capacity * capacityYield, cash * cashYield)) + market.goods.length;
}

// 钻石与商会币没有服务端兑换率：配置值仅为用户指定的投资机会成本假设。
// 只计算今日剩余完整往返，不假设明日涨价、库存补满或利润复投。
export function evaluateMerchantUpgrade(config, event, state, market, radar, time, options = {}) {
  const policy = policyOf(options.settings), settings = merchantSettings(policy);
  const skip = reason => ({ kind: 'skip', reason });
  if (!windowOpen(event, time) || state?.period !== event.period) return skip('海商王本期未开放');
  const cargo = state.cargo, player = state.player;
  if (!positive(cargo?.cargoLv) || !positive(cargo.cityId) || !natural(cargo.moveEndTime)
    || cargo.moveEndTime > time || cargo.moveToCityId && cargo.moveToCityId !== cargo.cityId)
    return skip('商船尚未在港，暂不评估升级');
  if (!natural(player?.coins) || !natural(player.profit) || !Array.isArray(player.goods)) return skip('商船资金与利润未确认');
  if (player.goods.length) return skip('先完成已有批次交易，再评估新船采购收益');
  if (!positive(policy.upgradeCoinValuePerDiamond) || !positive(policy.upgradeMinReturnPercent) || policy.upgradeMinReturnPercent < 100
    || !positive(policy.upgradeMaxLevel) || !natural(policy.upgradeDailyDiamondLimit)) return skip('商船升级策略参数无效');
  if (cargo.cargoLv >= policy.upgradeMaxLevel) return skip('已达到自动升级等级上限');
  const current = table(config, 'TradeShipCfg').find(ship => ship.lv === cargo.cargoLv);
  const next = table(config, 'TradeShipCfg').find(ship => ship.lv === cargo.cargoLv + 1);
  if (!current || !next || !positive(next.capacity) || !natural(next.profitMargin) || !natural(next.upMoney))
    return skip('下一等级商船配置未确认');
  if (player.profit < next.upMoney) return skip('累计利润尚未达到下一船级解锁门槛');
  if (!Array.isArray(next.upCost) || next.upCost.length !== 2 || next.upCost[0] !== 'RUBY' || !positive(next.upCost[1]))
    return skip('下一船级钻石成本未确认');
  if (!quoteReady(config, event, state, market, time, settings)) return skip('缺少当前刷新周期内亲自读取的可靠本港报价');
  const timing = merchantTiming(config, event, time), actionSeconds = merchantActionSeconds({}, options.actionSeconds);
  if (!timing.tradingOpen || !positive(timing.travelSeconds)) return skip('不在可确认的贸易时段');
  const plannerOptions = { settings:{...settings,minDiscountPercent:policy.minDiscountPercent}, markets:options.markets, actionSeconds };
  const before = planMerchant(config, event, state, market, radar, time, [], plannerOptions);
  const upgraded = { ...state, cargo: { ...cargo, cargoLv: next.lv } };
  const after = planMerchant(config, event, upgraded, market, radar, time, [], plannerOptions);
  if (before.kind !== 'buy' || after.kind !== 'buy' || !Array.isArray(after.purchases) || !after.purchases.length
    || !natural(before.expectedProfit) || !natural(after.expectedProfit))
    return skip('当前报价下缺少可可靠比较的新旧商船采购方案');
  const baselineProfit = before.approximate
    ? currentProfitCeiling(config, current, market, player.coins, settings, options.markets) : before.expectedProfit;
  if (!natural(baselineProfit)) return skip('无法确认当前商船的收益上界');
  // 新船的有界搜索结果是可执行下界；旧船搜索被剪枝时采用上界，避免夸大升级差额。
  const incrementalProfit = after.expectedProfit - baselineProfit;
  if (!positive(incrementalProfit)) return skip('同资金库存下，升级未增加可执行交易的估算利润');
  const definitions = new Map(table(config, 'TradeGoodsCfg').map(good => [good.goodsId, good]));
  const quotes = new Map(market.goods.map(good => [good.goodsId, good]));
  let inventoryRounds = Infinity;
  for (const purchase of after.purchases) {
    const cfg = definitions.get(purchase.goodsId), quote = quotes.get(purchase.goodsId);
    if (!positive(purchase.count) || !natural(cfg?.maxCount) || !natural(quote?.stock) || quote.stock > cfg.maxCount)
      return skip('采购方案对应的共享库存未确认');
    inventoryRounds = Math.min(inventoryRounds, Math.floor((cfg.maxCount - quote.stock) / purchase.count));
  }
  // 每轮包括逐笔买、出航、逐批卖、返港；另留一轮执行升级本身。
  const cycleSeconds = timing.travelSeconds * 2 + (after.purchases.length * 2 + 2) * actionSeconds;
  const investmentDeadline = Math.min(timing.tradeEndTime, event.endTime - settings.liquidationMinutes * 60);
  const timeRounds = Math.max(0, Math.floor((investmentDeadline - time - actionSeconds - 1) / cycleSeconds));
  const remainingRounds = Math.min(timeRounds, inventoryRounds);
  if (!positive(remainingRounds)) return skip('本期剩余窗口不足以完成一轮升级后的采购、出售和返港');
  const diamonds = next.upCost[1], opportunityCost = diamonds * policy.upgradeCoinValuePerDiamond;
  const projectedIncrement = incrementalProfit * remainingRounds;
  const requiredReturn = Math.ceil(opportunityCost * policy.upgradeMinReturnPercent / 100);
  if (![opportunityCost, projectedIncrement, requiredReturn].every(natural)) return skip('升级回本计算超出安全范围');
  const evaluation = { fromLevel: current.lv, toLevel: next.lv, diamonds, incrementalProfit, remainingRounds,
    cycleSeconds, actionSeconds, opportunityCost, projectedIncrement, netEstimatedReturn: projectedIncrement - opportunityCost,
    requiredReturn, coinValuePerDiamond: policy.upgradeCoinValuePerDiamond, minReturnPercent: policy.upgradeMinReturnPercent,
    currentProfit: baselineProfit, upgradedProfit: after.expectedProfit, approximate: !!(before.approximate || after.approximate),
    destination: after.destination, purchases: after.purchases,
    latestActionAt: investmentDeadline - remainingRounds * cycleSeconds - actionSeconds - 1 };
  if (projectedIncrement < requiredReturn) return { ...skip('估算增量收益未达到升级回本门槛'), ...evaluation };
  return { kind: 'upgrade', ...evaluation,
    label: '海商王 · 商船升级 ' + current.lv + '→' + next.lv + '，消耗 ' + diamonds + ' 钻石；'
      + '假设1钻石=' + policy.upgradeCoinValuePerDiamond + '商会币，今日最多' + remainingRounds
      + '轮估算增益 ' + projectedIncrement + '，机会成本 ' + opportunityCost + '，要求回报'
      + policy.upgradeMinReturnPercent + '%（估算假设，非兑换汇率）' };
}
