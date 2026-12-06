import { merchantPortPressure, visibleMerchantArrivals } from './merchant-competition.mjs';
import { isMerchantPresetMode } from './merchant-presets.mjs';

// 海商王的纯决策层。不查询异地港口；远端价格永远是带风险折扣的估算。
const natural = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => natural(value) && value > 0;
const rows = (config, name) => config?.tables?.[name]?.data ?? [];
const param = (config, key) => rows(config, 'ActivityTradeCfg').find(row => row.key === key)?.value;
const dayOf = time => Math.floor((time + 28800) / 86400);
const safe = value => Number.isSafeInteger(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;

export const MERCHANT_DEFAULTS = Object.freeze({
  quoteMaxAgeSeconds: 300,
  estimateDiscountPercent: 10,
  refreshWaitSeconds: 120,
  liquidationMinutes: 120,
  maxLossPercent: 0,
  minExpectedProfit: 1,
  autoSpeedUp: false,
  speedUpMinProfit: 1000,
  keepPointers: 0,
  speedUpMode: 'profit', speedUpMaxPerLeg: 4, monitorSeconds: 60,
  autoUpgrade: false, upgradeCoinValuePerDiamond: 100, upgradeMinReturnPercent: 150,
  upgradeMaxLevel: 2, upgradeDailyDiamondLimit: 300
});

export function merchantSettings(input = {}) {
  const output = { ...MERCHANT_DEFAULTS };
  for (const [key, fallback] of Object.entries(output)) {
    const value = input?.[key];
    if (typeof fallback === 'boolean') output[key] = typeof value === 'boolean' ? value : fallback;
    else if (typeof fallback === 'string') output[key] = ['deadline', 'profit', 'finalCargo'].includes(value) ? value : fallback;
    else if (natural(value)) output[key] = value;
  }
  output.estimateDiscountPercent = Math.min(100, output.estimateDiscountPercent);
  output.maxLossPercent = Math.min(100, output.maxLossPercent);
  output.monitorSeconds = Math.max(10, Math.min(300, output.monitorSeconds));
  return output;
}

// 周期动作每轮只执行一笔，使用配置与实际轮询间隔中较慢者，并保留最低一分钟余量。
export function merchantActionSeconds(settings = {}, intervalSeconds = 0) {
  const merchant = settings.merchant ?? settings;
  if (isMerchantPresetMode(merchant.mode)) return Math.max(10,
    positive(merchant.monitorSeconds) ? merchant.monitorSeconds : 10, positive(intervalSeconds) ? intervalSeconds : 0);
  const configured = settings?.loop?.everySeconds;
  return Math.max(60, positive(configured) ? configured : 0, positive(intervalSeconds) ? intervalSeconds : 0);
}

export function merchantTiming(config, event, time) {
  const hours = String(param(config, '海商王贸易时间')).split('-').map(Number);
  const travelMinutes = Number(param(config, '海商王行驶时间'));
  const refresh = [...new Set(String(param(config, '海商王刷新时间')).split(',').map(Number))]
    .filter(hour => natural(hour) && hour < 24).sort((a, b) => a - b);
  const day = dayOf(time), midnight = day * 86400 - 28800;
  const validHours = hours.length === 2 && hours.every(natural) && hours[0] < hours[1] && hours[1] <= 24;
  const tradeStartTime = validHours ? midnight + hours[0] * 3600 : null;
  const tradeEndTime = validHours ? Math.min(midnight + hours[1] * 3600, event?.endTime ?? Infinity) : null;
  const candidates = [-1, 0, 1].flatMap(offset => refresh.map(hour => midnight + offset * 86400 + hour * 3600));
  const previousRefreshAt = candidates.filter(at => at <= time).at(-1) ?? null;
  const nextRefreshAt = candidates.find(at => at > time) ?? null;
  return {
    travelSeconds: positive(travelMinutes) ? travelMinutes * 60 : null,
    tradeStartTime,
    tradeEndTime,
    tradingOpen: validHours && time >= tradeStartTime && time < tradeEndTime,
    nextRefreshAt,
    previousRefreshAt,
    marketEpoch: previousRefreshAt === null ? day + ':unknown' : dayOf(previousRefreshAt) + ':' + ((previousRefreshAt + 28800) % 86400) / 3600
  };
}

export function merchantFinalTradingCutoff(timing, event) {
  return timing.tradingOpen && positive(timing.tradeEndTime) && positive(event?.endTime)
    && event.endTime <= timing.tradeStartTime + 86400 ? timing.tradeEndTime : null;
}

export function merchantClosingWindow(config, event, time) {
  const timing = merchantTiming(config,event,time);
  const active = timing.tradingOpen && timing.previousRefreshAt >= timing.tradeStartTime
    && !(timing.nextRefreshAt > time && timing.nextRefreshAt < timing.tradeEndTime);
  const next = active ? merchantTiming(config,event,time + 86400).tradeStartTime : null;
  return { active, deadline:timing.tradeEndTime, nextOpen:positive(next) && next < event?.endTime ? next : null };
}

export function merchantFinalCargoWindow(config, event, time, settings) {
  if (!settings?.enabled || settings.mode !== 'finalCargo' && !isMerchantPresetMode(settings.mode)) return false;
  const timing = merchantTiming(config, event, time), cutoff = merchantFinalTradingCutoff(timing, event);
  return cutoff !== null && time >= cutoff - Math.max(timing.travelSeconds ?? 0, merchantSettings(settings).liquidationMinutes * 60);
}

// 二元分组有界背包；两项资源同时做 Pareto 剪枝。小状态空间精确求解，
// 大状态空间以剩余资源的收益上界保留有限候选，并明确返回 approximate。
export function optimizePurchasePlan(offers, capacity, cash, { maxStates = 2048, maxTypes = Infinity,
  fillToCapacity = false, requiredGoodsId = null,
} = {}) {
  const empty = { purchases: [], profit: 0, cost: 0, capacity: 0, approximate: false };
  if (!natural(capacity) || !natural(cash) || maxTypes <= 0) return empty;
  const items = offers.filter(o => o && positive(o.goodsId) && positive(o.price) && positive(o.capacity) &&
    positive(o.count) && Number.isFinite(o.unitProfit) && o.unitProfit > 0)
    .map(o => ({ ...o, count: Math.min(o.count, Math.floor(capacity / o.capacity), Math.floor(cash / o.price)) }))
    .filter(o => o.count > 0).sort((a, b) => a.goodsId - b.goodsId);
  const bundles = [];
  const peakUnitProfit = fillToCapacity ? Math.max(1,...items.map(item => item.unitProfit)) : 1;
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    // 满舱预览先比较占舱格数。同等舱位下按原净利比较，所有利润权重相加仍小于一格。
    const priority = fillToCapacity ? item.capacity + (item.unitProfit/peakUnitProfit)/(capacity+1) : item.unitProfit;
    for (let count = 1, left = item.count; left > 0; count *= 2) {
      const num = Math.min(count, left);
      bundles.push({ index, count: num, space: num * item.capacity, cost: num * item.price, gain: num * priority });
      left -= num;
    }
  }
  const lastRequired = requiredGoodsId === null ? -1 : bundles.findLastIndex(bundle => items[bundle.index].goodsId === requiredGoodsId);
  if (requiredGoodsId !== null && lastRequired < 0) return empty;
  const density = new Array(bundles.length + 1).fill(0), roi = [...density];
  for (let i = bundles.length - 1; i >= 0; i--) {
    density[i] = Math.max(density[i + 1], bundles[i].gain / bundles[i].space);
    roi[i] = Math.max(roi[i + 1], bundles[i].gain / bundles[i].cost);
  }
  const typeLimited = maxTypes < items.length;
  let states = [{ space: 0, cost: 0, gain: 0, types:0, path: null }], approximate = false;
  const limit = Math.max(32, Math.min(16384, natural(maxStates) ? maxStates : 2048));
  for (let step = 0; step < bundles.length; step++) {
    const bundle = bundles[step], candidates = [...states];
    for (const old of states) {
      const space = old.space + bundle.space, cost = old.cost + bundle.cost;
      const types = old.types + Number(old.path?.index !== bundle.index);
      if (space > capacity || cost > cash || types > maxTypes) continue;
      candidates.push({ space, cost, types, gain: old.gain + bundle.gain,
        hasRequired: lastRequired >= 0 && (old.hasRequired || items[bundle.index].goodsId === requiredGoodsId),
        path: { previous: old.path, index: bundle.index, count: bundle.count } });
    }
    candidates.sort((a, b) => a.space - b.space || a.cost - b.cost || b.gain - a.gain);
    const costs = [...new Set(candidates.map(s => s.cost))].sort((a, b) => a - b);
    const indices = new Map(costs.map((cost, i) => [cost, i + 1]));
    const groups = new Map(), frontier = [];
    for (const candidate of candidates) {
      if (lastRequired >= 0 && step >= lastRequired && !candidate.hasRequired) continue;
      const typesGroup = typeLimited ? 2*candidate.types + Number(candidate.path?.index === bundle.index) : 0;
      const group = 2*typesGroup + Number(!!candidate.hasRequired);
      if (!groups.has(group)) groups.set(group,new Float64Array(costs.length + 1).fill(-Infinity));
      const best = groups.get(group);
      const index = indices.get(candidate.cost);
      let previous = -Infinity;
      for (let i = index; i > 0; i -= i & -i) previous = Math.max(previous, best[i]);
      if (previous >= candidate.gain) continue;
      frontier.push(candidate);
      for (let i = index; i < best.length; i += i & -i) best[i] = Math.max(best[i], candidate.gain);
    }
    if (frontier.length > limit) {
      approximate = true;
      const bound = state => state.gain + Math.min((capacity - state.space) * density[step + 1], (cash - state.cost) * roi[step + 1]);
      frontier.sort((a, b) => bound(b) - bound(a) || b.gain - a.gain || a.cost - b.cost || a.space - b.space);
      frontier.length = limit;
    }
    states = frontier;
  }
  states.sort((a, b) => b.gain - a.gain || a.cost - b.cost || a.space - b.space);
  const best = states[0];
  if (!best || (fillToCapacity && best.space !== capacity)) return {...empty, approximate};
  const counts = new Array(items.length).fill(0);
  for (let path = best.path; path; path = path.previous) counts[path.index] += path.count;
  const purchases = items.flatMap((item, i) => counts[i] ? [{ ...item, count: counts[i], gain: Math.ceil(item.unitProfit * counts[i]) }] : []);
  return { purchases, profit: purchases.reduce((sum, item) => sum + item.gain, 0), cost: best.cost, capacity: best.space, approximate };
}

function validHistory(config, event, snapshot, time, settings, currentEpoch) {
  return snapshot && snapshot.period === event.period && snapshot.startTime === event.startTime &&
    positive(snapshot.cityId) && natural(snapshot.observedAt) && snapshot.observedAt <= time &&
    time - snapshot.observedAt <= settings.quoteMaxAgeSeconds && Array.isArray(snapshot.goods) &&
    snapshot.goods.every(g => g && positive(g.goodsId) && positive(g.price)) &&
    merchantTiming(config, event, snapshot.observedAt).marketEpoch === currentEpoch &&
    new Set(snapshot.goods.map(g => g.goodsId)).size === snapshot.goods.length;
}

function portsAndHistory(config, event, radar, snapshots, time, settings, epoch) {
  const ports = new Map(), conflicting = new Set(), history = new Map();
  for (const port of Array.isArray(radar?.radar) ? radar.radar : []) {
    if (!positive(port?.cityId)) continue;
    const old = ports.get(port.cityId);
    if (old && (old.specGoodsId !== port.specGoodsId || old.rareGoodsId !== port.rareGoodsId)) conflicting.add(port.cityId);
    else ports.set(port.cityId, port);
  }
  for (const snapshot of Array.isArray(snapshots) ? snapshots : []) {
    if (snapshot?.period !== event.period || snapshot.startTime !== event.startTime || !positive(snapshot.cityId) ||
      !natural(snapshot.observedAt) || snapshot.observedAt > time) continue;
    // 当前港口列表是航行权限的依据；历史记录不能自行增加目的港。
    if (!ports.has(snapshot.cityId)) continue;
    if (!validHistory(config, event, snapshot, time, settings, epoch)) continue;
    if (!history.has(snapshot.cityId) || history.get(snapshot.cityId).observedAt < snapshot.observedAt) history.set(snapshot.cityId, snapshot);
  }
  for (const city of conflicting) { ports.delete(city); history.delete(city); }
  return { ports: [...ports.values()].sort((a, b) => a.cityId - b.cityId), history };
}

function expectedPrice(config, event, definition, port, history, time, arrival, settings, epoch) {
  if (!positive(definition?.unitPrice)) return null;
  const snapshot = history.get(port.cityId), quote = snapshot?.goods.find(g => g.goodsId === definition.goodsId);
  const known = positive(quote?.price);
  // 特产港不凭正常价推断该特产有利可图；有亲自观察的报价时仍可计算。
  if (!known && port.specGoodsId === definition.goodsId) return null;
  const stillFresh = known && arrival - snapshot.observedAt <= settings.quoteMaxAgeSeconds &&
    merchantTiming(config, event, arrival).marketEpoch === epoch;
  const basis = known ? stillFresh ? quote.price : Math.min(quote.price, definition.unitPrice) : definition.unitPrice;
  const price = Math.floor(basis * (1 - settings.estimateDiscountPercent / 100));
  return positive(price) ? { price, estimated: true, source: known ? '到访报价估算' : '正常价折扣估算', observedAt: known ? snapshot.observedAt : null } : null;
}

function openingReferencePrice(event, snapshots, port, definition, time) {
  let price = definition.unitPrice, observedAt = 0;
  for (const snapshot of Array.isArray(snapshots) ? snapshots : []) {
    if (snapshot?.cityId !== port.cityId || snapshot.period !== event.period || snapshot.startTime !== event.startTime ||
      !natural(snapshot.observedAt) || snapshot.observedAt < event.startTime || snapshot.observedAt < observedAt ||
      snapshot.observedAt > time || !Array.isArray(snapshot.goods)) continue;
    const matching = snapshot.goods.filter(row => row?.goodsId === definition.goodsId);
    if (matching.length !== 1 || !positive(matching[0].price)) continue;
    // 上一次实际到访报价仅用来压低参考价，不能用旧轮次高价抬高估值。
    price = Math.min(snapshot.observedAt === observedAt ? price : definition.unitPrice, matching[0].price);
    observedAt = snapshot.observedAt;
  }
  return price;
}

const profit = (price, batch, ship) => {
  const difference = (price - batch.buyPrice) * batch.num;
  return difference > 0 ? Math.ceil(difference * (1 + ship.profitMargin / 10000)) : difference;
};

// 常规配货无动作才评估空驶。雷达确认可达港和销路，货源必须有近期实价库存记录。
export function merchantEmptyRelocation(config, event, state, market, radar, time, visited = [], options = {}) {
  const timing = merchantTiming(config, event, time), settings = merchantSettings(options.settings);
  const actionSeconds = merchantActionSeconds(options.settings, options.actionSeconds);
  const { travelSeconds: travel, tradeEndTime, nextRefreshAt, previousRefreshAt, marketEpoch } = timing;
  const { cargo, player } = state;
  if (!positive(event?.startTime) || !positive(event.endTime) || event.startTime > time || event.endTime <= time ||
    !timing.tradingOpen || !positive(travel) || !positive(previousRefreshAt) || !positive(nextRefreshAt) ||
    state.period !== event.period || !positive(cargo?.cityId) || !natural(cargo.moveEndTime) || cargo.moveEndTime > time ||
    (cargo.moveToCityId && cargo.moveToCityId !== cargo.cityId) || !Array.isArray(player?.goods) || player.goods.length ||
    !positive(player.coins) || market?.cityId !== cargo.cityId || !natural(market.observedAt) ||
    market.observedAt > time || time - market.observedAt > settings.quoteMaxAgeSeconds ||
    merchantTiming(config,event,market.observedAt).marketEpoch !== marketEpoch) return null;
  const ship = rows(config, 'TradeShipCfg').find(row => row.lv === cargo.cargoLv);
  if (!positive(ship?.capacity) || !natural(ship.profitMargin)) return null;
  const definitions = new Map(rows(config, 'TradeGoodsCfg').map(row => [row.goodsId, row]));
  const validQuotes = goods => Array.isArray(goods) && new Set(goods.map(quote => quote?.goodsId)).size === goods.length &&
    goods.every(quote => positive(quote?.price) && natural(quote.stock) && natural(definitions.get(quote.goodsId)?.maxCount) &&
      quote.stock <= definitions.get(quote.goodsId).maxCount);
  if (!validQuotes(market.goods)) return null;
  const specialty = definitions.get(market.specGoodsId);
  if (!positive(specialty?.maxCount) || !market.goods.some(q => q.goodsId === specialty.goodsId && q.stock === specialty.maxCount)) return null;

  const wait = reason => ({ kind:'wait', mode:'WAIT_REFRESH', reason, nextCheckAt:nextRefreshAt });
  const refreshGuard = Math.max(settings.refreshWaitSeconds,actionSeconds);
  if (nextRefreshAt < tradeEndTime && nextRefreshAt - time <= refreshGuard)
    return wait('本港特产已售罄，临近补货，留港刷新后重新核价');
  if (options.relocationBlocked) return wait('已空船换港一次，等本港出现可装货物，不连续空驶');

  const liquidationSeconds = settings.liquidationMinutes * 60;
  const buyEnd = Math.min(tradeEndTime, event.endTime - liquidationSeconds,
    merchantFinalCargoWindow(config,event,tradeEndTime-1,options.settings) ? tradeEndTime-Math.max(travel,liquidationSeconds) : Infinity);
  const buyAt = time + travel + actionSeconds;
  if (buyAt >= buyEnd || buyAt + travel + 3 * actionSeconds >= tradeEndTime ||
    !Array.isArray(radar?.radar) || radar.radar.length < 2) return null;
  const markets = options.loadRelocationMarkets?.() ?? options.markets;
  if (!Array.isArray(markets) || !markets.length) return null;
  const { ports, history } = portsAndHistory(config,event,radar,markets,time,settings,marketEpoch);
  const rivals = visibleMerchantArrivals(state,options.actor,time);
  const buyTiming = merchantTiming(config,event,buyAt);
  const historyFloor = Math.max(event.startTime,timing.tradeStartTime,
    merchantTiming(config,event,previousRefreshAt-1).previousRefreshAt ?? previousRefreshAt);
  const sources = new Map();
  const allowedCities = new Set(ports.map(row => row.cityId));
  for (const sample of markets) {
    if (!allowedCities.has(sample?.cityId) || sample.period !== event.period || sample.startTime !== event.startTime ||
      !natural(sample.observedAt) || sample.observedAt < historyFloor || sample.observedAt > time) continue;
    if ((sources.get(sample.cityId)?.observedAt ?? 0) <= sample.observedAt) sources.set(sample.cityId,sample);
  }

  const bestPurchase = (origin, goods, start, supply, checkingRemote) => {
    if (start >= buyEnd) return null;
    const maxTypes = Math.min(checkingRemote || options.specialtyByDemand ? 1 : Infinity,
      Math.ceil((buyEnd-start)/actionSeconds), Math.floor((tradeEndTime-start-travel-actionSeconds-1)/(2*actionSeconds)));
    if (maxTypes < 1) return null;
    let best;
    for (const port of ports) {
      if (port.cityId === origin || !positive(port.specGoodsId) || visited.includes(port.cityId)) continue;
      const offers = goods.flatMap(quote => {
        const product = definitions.get(quote.goodsId);
        if (port.specGoodsId === quote.goodsId || !positive(product?.capacity) || !positive(product.unitPrice)) return [];
        const discount = (product.unitPrice - quote.price)*100;
        if ((positive(options.settings?.minDiscountPercent) && discount < options.settings.minDiscountPercent*product.unitPrice) ||
          (options.specialtyByDemand && (discount <= 0 || port.rareGoodsId !== quote.goodsId))) return [];
        if (checkingRemote && port.rareGoodsId !== quote.goodsId &&
          !history.get(port.cityId)?.goods.some(q => q.goodsId === quote.goodsId)) return [];
        const prospective = expectedPrice(config,event,product,port,history,time,start+travel+2*actionSeconds,settings,marketEpoch);
        if (!prospective || prospective.price <= quote.price ||
          (prospective.price-quote.price)*100 < quote.price*(options.settings?.minPurchaseReturnPercent ?? 0)) return [];
        const count = supply(quote,product);
        return positive(count) ? [{ goodsId:quote.goodsId, price:quote.price, capacity:product.capacity, count,
          unitProfit:(prospective.price-quote.price)*(1+ship.profitMargin/10000) }] : [];
      });
      if (!offers.length) continue;
      const load = optimizePurchasePlan(offers,ship.capacity,player.coins,{maxTypes});
      if (!load.purchases.length || load.profit < settings.minExpectedProfit) continue;
      const elapsed = start - time + travel + (load.purchases.length*2+1)*actionSeconds;
      const rate = load.profit/elapsed;
      if (!best || rate > best.rate) best = { ...load, rate, elapsed, salePort:port.cityId };
    }
    return best;
  };

  let best;
  for (const port of ports) {
    if (port.cityId === cargo.cityId || !positive(port.specGoodsId) || visited.includes(port.cityId)) continue;
    const sample = sources.get(port.cityId);
    if (!sample || !validQuotes(sample.goods) || (positive(sample.specGoodsId) && sample.specGoodsId !== port.specGoodsId)) continue;
    const sampled = merchantTiming(config,event,sample.observedAt);
    // 跨刷新不把库存当成确定值。只参考近期在相近或更晚补货阶段仍有货的实价样本。
    const evidenceUntil = sampled.marketEpoch === buyTiming.marketEpoch ? sample.observedAt + settings.quoteMaxAgeSeconds :
      Math.min(buyTiming.nextRefreshAt - 1,buyTiming.previousRefreshAt + sample.observedAt - sampled.previousRefreshAt + settings.quoteMaxAgeSeconds);
    if (buyAt > evidenceUntil) continue;
    const pressure = merchantPortPressure(config,rivals.filter(voyage => voyage.moveEndTime >=
      Math.max(buyTiming.previousRefreshAt,sample.observedAt)),port.cityId,buyAt);
    const candidate = bestPurchase(port.cityId,sample.goods,buyAt,(quote,product) =>
      product.maxCount - quote.stock - (quote.goodsId === port.specGoodsId ? Math.ceil(pressure/product.capacity) : 0),true);
    if (candidate && (!best || candidate.rate > best.rate)) best = { ...candidate, port, evidenceUntil };
  }
  if (!best) return null;
  // 偏向留港。按本港已见单价和补满的上架量估算，不靠低估本港补货来放行换港。
  const restock = bestPurchase(cargo.cityId,market.goods,nextRefreshAt,(_quote,product)=>product.maxCount,false);
  if (restock && restock.rate >= best.rate) return wait('留港补货的预计净利效率更高，等刷新重读报价');
  const good = best.purchases[0];
  return { kind:'move', mode:'TRADE', city:cargo.cityId, destination:best.port.cityId, goodsId:good.goodsId,
    emptyRelocation:true, exploration:true, estimated:true, expectedProfit:0, arrival:time+travel,
    latestActionAt:Math.min(tradeEndTime-best.elapsed-1,buyEnd-travel-actionSeconds-1,best.evidenceUntil-travel-actionSeconds,
      nextRefreshAt-(nextRefreshAt<tradeEndTime ? refreshGuard : 0)-1),
    label:'空船换港 · 前往港口 '+best.port.cityId+'，近期有货 '+definitions.get(good.goodsId).itemName+
      '，预计采购后运往港口 '+best.salePort+' · 净利 '+best.profit+'；到港重读实价，不使用指针' };
}

export function planMerchant(config, event, state, market, radar, time, visited = [], options = {}) {
  const settings = merchantSettings(options.settings), timing = merchantTiming(config, event, time);
  const fullCargo = options.fullCargoPreview === true;
  const actionSeconds = merchantActionSeconds(options.settings ?? {},options.actionSeconds);
  const supportedClosing = positive(options.closingTravelSeconds) && options.closingTravelSeconds<timing.travelSeconds;
  const travel = supportedClosing ? options.closingTravelSeconds : timing.travelSeconds;
  const liquidation = !supportedClosing && (merchantFinalCargoWindow(config,event,time,options.settings)
    || positive(event?.endTime) && event.endTime - time <= settings.liquidationMinutes * 60);
  const mode = liquidation ? 'FINAL_LIQUIDATION' : 'TRADE';
  const wait = (reason, extra = {}) => ({ kind: 'wait', mode, reason, ...extra });
  if (!positive(event?.startTime) || !positive(event.endTime) || event.startTime > time || event.endTime <= time ||
    state?.period !== event.period || !timing.tradingOpen) return wait('等待本期开放交易时段');
  const cargo = state.cargo, player = state.player;
  if (!positive(cargo?.cityId) || !positive(cargo.cargoLv) || !natural(cargo.moveEndTime)) return wait('商船位置未同步');
  if (cargo.moveEndTime > time || (cargo.moveToCityId && cargo.moveToCityId !== cargo.cityId)) return wait('商船航行中，等待到港确认');
  const ship = rows(config, 'TradeShipCfg').find(row => row.lv === cargo.cargoLv);
  if (!positive(ship?.capacity) || !natural(ship.profitMargin) || !natural(player?.coins) || !natural(player.profit) ||
    !Array.isArray(player.goods) || !Array.isArray(market?.goods)) return wait('商船、货舱或本港报价未同步');
  if (market.observedAt !== undefined && (!natural(market.observedAt) || market.observedAt > time ||
    time - market.observedAt > settings.quoteMaxAgeSeconds || merchantTiming(config, event, market.observedAt).marketEpoch !== timing.marketEpoch))
    return wait('本港报价已过期，等待重新读取');
  const definitions = new Map(rows(config, 'TradeGoodsCfg').map(row => [row.goodsId, row]));
  if (market.goods.some(g => !g || !positive(g.goodsId)) || player.goods.some(g => !g) ||
    new Set(market.goods.map(g => g.goodsId)).size !== market.goods.length ||
    new Set(player.goods.map(g => g.pid)).size !== player.goods.length || player.goods.some(g =>
      !natural(g.pid) || !positive(g.num) || !positive(g.buyPrice) || !positive(g.cityId) || !positive(definitions.get(g.goodsId)?.capacity) ||
      !safe(g.num * g.buyPrice) || !safe(g.num * definitions.get(g.goodsId).capacity))) return wait('货物批次、港口报价或舱位未确认');
  const occupied = player.goods.reduce((sum, g) => sum + g.num * definitions.get(g.goodsId).capacity, 0);
  if (!natural(occupied) || occupied > ship.capacity) return wait('船舱容量与持货批次不一致');
  const free = ship.capacity - occupied, quotes = new Map(market.goods.map(row => [row.goodsId, row]));
  const packingDetail = (space, batches) => options.includePackingDetails
    ? { packingDetail:{space,capacity:ship.capacity,batches} } : {};
  const { ports, history } = portsAndHistory(config, event, radar,
    options.specialtyByDemand ? undefined : options.markets, time, settings, timing.marketEpoch);
  const closing = options.overnightOnly ? merchantClosingWindow(config,event,time) : null;
  if (closing && (!closing.active || !closing.nextOpen)) return wait('下一交易日尚未确认开放');
  const arrival = time + (travel ?? Infinity);
  const quoteArrival = closing ? Math.max(arrival,closing.nextOpen) : arrival;
  const canArrive = count => positive(travel) && arrival + Math.max(1,count)*actionSeconds < timing.tradeEndTime;
  const rivals = visibleMerchantArrivals(state,options.actor,time);
  const pressure = port => merchantPortPressure(config,rivals,port.cityId,quoteArrival);
  const originIntel = fullCargo ? ports.find(port => port.cityId === cargo.cityId) : null;
  const specialtyId = market.specGoodsId || originIntel?.specGoodsId;
  const shortageId = market.rareGoodsId || originIntel?.rareGoodsId;
  const destinations = ports.filter(port => port.cityId !== cargo.cityId
    && !player.goods.some(batch => batch.cityId === cargo.cityId && batch.goodsId === port.specGoodsId)
    && (!fullCargo || (positive(specialtyId) && positive(shortageId) && port.rareGoodsId === specialtyId && port.specGoodsId === shortageId)));
  if (options.specialtyByDemand) {
    // 执行层先结算本港有实际利润的货物，常规采购和航行优先匹配异港报缺。
    const waitForReport = reason => wait(reason, { nextCheckAt: timing.nextRefreshAt });
    const reachable = destinations.filter(port => !visited.includes(port.cityId))
      .sort((a,b) => pressure(a) - pressure(b) || a.cityId - b.cityId);
    const origin = ports.find(port => port.cityId === cargo.cityId);
    const goodsId = positive(market.specGoodsId) ? market.specGoodsId : origin?.specGoodsId;
    const definition = definitions.get(goodsId), offer = quotes.get(goodsId);
    const minDiscount = options.settings?.minDiscountPercent;
    const meetsDiscount = (item, price) => !positive(minDiscount) || positive(item.unitPrice) &&
      (item.unitPrice - price) * 100 >= minDiscount * item.unitPrice;
    const openingRound = !liquidation && !closing && natural(market.observedAt) && market.cityId === cargo.cityId &&
      timing.previousRefreshAt === timing.tradeStartTime && positive(settings.estimateDiscountPercent) && settings.estimateDiscountPercent < 100 &&
      positive(definition?.unitPrice) && (!positive(origin?.specGoodsId) || origin.specGoodsId === goodsId) &&
      market.rareGoodsId !== goodsId && origin?.rareGoodsId !== goodsId &&
      (options.settings?.firstTrip !== 'report' || ports.some(port => positive(port.rareGoodsId)));
    const openingLatest = Math.min(timing.nextRefreshAt ?? timing.tradeEndTime, timing.tradeEndTime) - 1;
    const openingRoute = batches => {
      if (!openingRound || batches.some(batch => batch.goodsId !== goodsId || batch.cityId !== cargo.cityId ||
        !meetsDiscount(definition, batch.buyPrice))) return null;
      let best = null;
      for (const port of reachable) {
        if (!positive(port.specGoodsId) || !definitions.has(port.specGoodsId) || port.specGoodsId === goodsId ||
          (port.rareGoodsId != null && port.rareGoodsId !== 0)) continue;
        const referencePrice = openingReferencePrice(event, options.markets, port, definition, time);
        const discountedPrice = Math.floor(referencePrice * (100 - settings.estimateDiscountPercent) / 100);
        // 首轮参考价按实际投入本金比较回报，折后至少保本。
        if (batches.some(batch => discountedPrice < batch.buyPrice ||
          (referencePrice - batch.buyPrice) / batch.buyPrice < 0.05)) continue;
        const expectedProfit = batches.reduce((sum, batch) => sum + profit(referencePrice, batch, ship), 0);
        if (!safe(expectedProfit) || expectedProfit < settings.minExpectedProfit) continue;
        if (!best || expectedProfit > best.expectedProfit)
          best = { destination:port.cityId, referencePrice, discountedPrice, expectedProfit };
      }
      return best;
    };
    if (player.goods.length) {
      if (!canArrive(1)) return wait('本时段剩余时间不足以航行并完成出售');
      const port = reachable.find(row => player.goods.some(good =>
        good.goodsId === row.rareGoodsId && good.cityId !== row.cityId && good.goodsId !== row.specGoodsId));
      if (port) return { kind: 'move', mode, city: cargo.cityId, destination: port.cityId, goodsId:port.rareGoodsId, arrival,
        latestActionAt: timing.tradeEndTime - timing.travelSeconds - actionSeconds,
        label: '港口 ' + port.cityId + ' 报缺' + definitions.get(port.rareGoodsId).itemName + '，出航后以到港实价核对出售' };
      const route = canArrive(player.goods.length) ? openingRoute(player.goods) : null;
      if (route) return { kind:'move', mode:'THIN_MARGIN', city:cargo.cityId, goodsId, arrival, ...route,
        openingSpecialty:true, estimated:true,
        latestActionAt:Math.min(openingLatest, timing.tradeEndTime - timing.travelSeconds - player.goods.length * actionSeconds - 1),
        salePids:player.goods.map(batch => batch.pid),
        label:'每日首轮特产载货前往港口 ' + route.destination + '，参考价 ' + route.referencePrice + '，折后估价 ' +
          route.discountedPrice + '。到港按实价复核出售' };
      return waitForReport('本港无盈利卖价，等待有异港报缺当前持货');
    }

    if (liquidation || !canArrive(3)) return wait('本时段剩余时间不足以完成采购、航行和出售');
    if (!positive(goodsId)) return waitForReport('本港特产未确认');
    const validOffer = (definition, offer) => positive(definition?.capacity) && natural(definition.maxCount) &&
      positive(offer?.price) && natural(offer.stock) && offer.stock <= definition.maxCount;
    const buyCount = (definition, offer) =>
      Math.min(definition.maxCount - offer.stock, Math.floor(player.coins / offer.price), Math.floor(free / definition.capacity));
    const buy = (definition, offer, port, count, prefix) => ({
      kind: 'buy', mode, city: cargo.cityId, destination: port.cityId, goodsId: offer.goodsId, count, price: offer.price, arrival,
      ...packingDetail(occupied+count*definition.capacity,1),
      latestActionAt: timing.tradeEndTime - timing.travelSeconds - 3 * actionSeconds - 1,
      label: prefix + definition.itemName + ' ×' + count + '，实价 ' + offer.price + '；港口 ' + port.cityId + ' 报缺'
    });

    const port = reachable.find(row => row.rareGoodsId === goodsId && row.specGoodsId !== goodsId);
    let reason = '本港特产' + (definition?.itemName ?? '') + '暂无可达异港报缺';
    if (port) {
      if (!validOffer(definition, offer)) reason = '本港特产或实价库存未确认';
      else if (offer.stock === definition.maxCount) reason = '本港特产' + definition.itemName + '已售罄';
      else if (!meetsDiscount(definition, offer.price)) reason = '本港特产' + definition.itemName + '未达到已设置的最低采购折价';
      else {
        const count = buyCount(definition, offer);
        if (positive(count)) return buy(definition, offer, port, count, '本港特产');
        reason = '本港特产' + definition.itemName + '所需商会币或舱位不足';
      }
    }
    const alternatives = market.goods.flatMap(quote => {
      if (quote.goodsId === goodsId) return [];
      const demand = reachable.find(row => row.rareGoodsId === quote.goodsId && row.specGoodsId !== quote.goodsId);
      const product = definitions.get(quote.goodsId);
      if (!demand || !validOffer(product, quote) || !positive(product.unitPrice) ||
        quote.price >= product.unitPrice || !meetsDiscount(product, quote.price)) return [];
      const count = buyCount(product, quote);
      if (!positive(count)) return [];
      const savingsPerItem = product.unitPrice - quote.price;
      return [{ quote, product, demand, count, discount: savingsPerItem / product.unitPrice, savings: savingsPerItem * count }];
    }).sort((a, b) => b.discount - a.discount || b.savings - a.savings || a.quote.goodsId - b.quote.goodsId);
    const next = alternatives[0];
    if (next) return buy(next.product, next.quote, next.demand, next.count, '本港折价商品');
    if (openingRound && time + actionSeconds <= openingLatest && validOffer(definition, offer)) {
      const count = buyCount(definition, offer);
      const route = positive(count) ? openingRoute([{ goodsId, cityId:cargo.cityId, buyPrice:offer.price, num:count }]) : null;
      if (route) return { kind:'buy', mode:'THIN_MARGIN', city:cargo.cityId, goodsId, count, price:offer.price, arrival, ...route,
        openingSpecialty:true, estimated:true,
        latestActionAt:Math.min(openingLatest - actionSeconds, timing.tradeEndTime - timing.travelSeconds - 3 * actionSeconds - 1),
        label:'每日首轮特产备货' + definition.itemName + ' ×' + count + '，实价 ' + offer.price + '，港口 ' + route.destination +
          ' 参考价 ' + route.referencePrice + '，折后估价 ' + route.discountedPrice + '。到港按实价复核出售' };
    }
    return waitForReport(reason + '；暂无有报缺且可采购的本港折价商品，等待刷新');
  }
  const estimates = new Map();
  const estimate = (definition, port) => {
    const key = port.cityId + ':' + definition.goodsId;
    if (!estimates.has(key)) estimates.set(key, expectedPrice(config, event, definition, port, history, time, quoteArrival, settings, timing.marketEpoch));
    return estimates.get(key);
  };
  const batchAt = (batch, port) => {
    if (batch.cityId === port.cityId || batch.goodsId === port.specGoodsId) return null;
    const estimated = estimate(definitions.get(batch.goodsId), port);
    if (!estimated) return null;
    const gain = profit(estimated.price, batch, ship);
    if (!safe(gain)) return null;
    return { batch, ...estimated, gain, space: batch.num * definitions.get(batch.goodsId).capacity };
  };
  const offersAt = (port, reset = false) => market.goods.flatMap(quote => {
    const definition = definitions.get(quote.goodsId), target = definition && estimate(definition, port);
    if (!definition || quote.goodsId === port.specGoodsId || !positive(quote.price) || !natural(quote.stock) || !positive(definition.capacity) || !natural(definition.maxCount) ||
      quote.stock > definition.maxCount || !target || target.price <= quote.price) return [];
    if (supportedClosing && port.rareGoodsId!==quote.goodsId) return [];
    if (positive(options.settings?.minDiscountPercent)
      && (definition.unitPrice - quote.price) * 100 / definition.unitPrice < options.settings.minDiscountPercent) return [];
    if (positive(options.settings?.minPurchaseReturnPercent) &&
      (target.price-quote.price)*100 < quote.price*options.settings.minPurchaseReturnPercent) return [];
    const count = reset ? definition.maxCount : definition.maxCount - quote.stock;
    if (!positive(count)) return [];
    if (fullCargo && quote.price >= definition.unitPrice) return [];
    return [{ goodsId: quote.goodsId, price: quote.price, capacity: definition.capacity, count,
      ...(options.includePackingDetails ? { priceSource:target.source } : {}),
      expectedPrice: target.price, unitProfit: (target.price - quote.price) * (1 + ship.profitMargin / 10000), estimated: true }];
  });
  const cache = new Map();
  let searchBounded = false;
  const optimize = (port, capacity, cash, reset = false, slots = Infinity) => {
    const offers = offersAt(port, reset), maxTypes = options.limitKindsToWindow ? Math.floor(slots/2) : Infinity;
    const heldSpecialty = fullCargo && player.goods.some(batch => batch.cityId === cargo.cityId && batch.goodsId === specialtyId &&
      batch.buyPrice < definitions.get(specialtyId)?.unitPrice && batchAt(batch,port)?.gain > 0);
    const requiredGoodsId = fullCargo && !heldSpecialty ? specialtyId : null;
    const key = JSON.stringify([offers, capacity, cash, maxTypes, requiredGoodsId]);
    if (!cache.has(key)) {
      const plan = optimizePurchasePlan(offers,capacity,cash,{maxTypes,fillToCapacity:fullCargo,requiredGoodsId});
      if (fullCargo && plan.approximate) searchBounded = true;
      cache.set(key, plan);
    }
    return cache.get(key);
  };
  if (closing) {
    if (!positive(timing.travelSeconds) || arrival + actionSeconds <= timing.tradeEndTime
      || arrival > closing.nextOpen || time + actionSeconds >= closing.deadline) return wait('当前时段不需要安排隔夜运输');
    const nextClosing = merchantTiming(config,event,closing.nextOpen).tradeEndTime;
    const routes = destinations.filter(port => !visited.includes(port.cityId)).map(port => {
      const cargo = player.goods.map(batch => batchAt(batch,port)).filter(row=>row?.gain > 0);
      const mayBuy = time + 2 * actionSeconds < closing.deadline && arrival + actionSeconds <= closing.nextOpen;
      const purchase = mayBuy ? optimize(port,free,player.coins,false,2) : {purchases:[],profit:0};
      const gain = cargo.reduce((sum,row)=>sum+row.gain,0) + purchase.profit;
      const fits = nextClosing - closing.nextOpen > (cargo.length + purchase.purchases.length) * actionSeconds;
      return {port,cargo,purchase,gain,fits};
    }).filter(route=>route.fits && route.gain >= settings.minExpectedProfit)
      .sort((a,b)=>b.gain-a.gain || pressure(a.port)-pressure(b.port) || a.port.cityId-b.port.cityId);
    const route = routes[0];
    if (!route) return wait('当前没有可确认的隔夜配货和销港组合');
    const entry = route.purchase.purchases[0], destination = route.port.cityId;
    const common = { mode:'OVERNIGHT', overnightOpen:closing.nextOpen, city:cargo.cityId, destination,
      arrival, expectedProfit:route.gain, estimated:true };
    if (entry) return { ...common, kind:'buy', goodsId:entry.goodsId, count:entry.count, price:entry.price,
      latestActionAt:Math.min(closing.deadline-2*actionSeconds-1,closing.nextOpen-timing.travelSeconds-actionSeconds),
      label:'隔夜备货 · 买入' + definitions.get(entry.goodsId).itemName + ' ×' + entry.count + ' · 销港 ' + destination };
    if (!route.cargo.length) return wait('隔夜运输需确认现有持货');
    return { ...common, kind:'move', goodsId:route.cargo[0].batch.goodsId,
      latestActionAt:Math.min(closing.deadline-actionSeconds-1,closing.nextOpen-timing.travelSeconds),
      label:'自然航行跨日 · 前往港口 ' + destination + ' · 次日开市重读报价' };
  }
  const lossAllowed = (batch, gain) => liquidation && settings.maxLossPercent > 0 && gain < 0 &&
    -gain <= batch.buyPrice * batch.num * settings.maxLossPercent / 100;
  const saleAllowed = (batch, gain) => gain > 0 || (!options.profitableOnly && ((liquidation && gain === 0) || lossAllowed(batch, gain)));
  const eligible = route => {
    if (!visited.includes(route.port.cityId)) return true;
    const snapshot = history.get(route.port.cityId);
    if (!snapshot || arrival - snapshot.observedAt > settings.quoteMaxAgeSeconds ||
      merchantTiming(config, event, arrival).marketEpoch !== timing.marketEpoch) return false;
    return route.batches.some(row => {
      const local = quotes.get(row.batch.goodsId)?.price;
      return row.gain > 0 && positive(local) && row.price > local;
    });
  };
  // 指针不足时仍可自然航行并出售高价值子集，不能因其余批次来不及出售而放弃整条路线。
  // 规划从不依赖尚未确认能够使用的指针；来源与止损不满足的批次继续保留。
  const saleSlots = Math.max(0, Math.floor((timing.tradeEndTime - arrival - 1) / actionSeconds));
  const bestBatches = (batches, slots) => [...batches].sort((a, b) => b.gain - a.gain || b.space - a.space || a.batch.pid - b.batch.pid)
    .slice(0, Math.max(0, slots));
  const cargoRoutes = destinations.map(port => {
    const allBatches = player.goods.map(batch => batchAt(batch, port)).filter(row => row && saleAllowed(row.batch, row.gain));
    const batches = bestBatches(allBatches, saleSlots);
    return { port, allBatches, batches, cargoProfit: batches.reduce((sum, row) => sum + row.gain, 0),
      released: batches.reduce((sum, row) => sum + row.space, 0),
      matched: batches.filter(row => port.rareGoodsId === row.batch.goodsId).length };
  }).filter(route => canArrive(route.batches.length) && eligible(route));

  // 逐批处理来源港与买入成本；比较出售前后的整船方案，不能拿另一个港口的单批最优价
  // 阻止当前出售，再让其余整船货物选择完全不同的目的港。
  const holdRoutes = cargoRoutes.map(route => {
    const purchase = liquidation ? { purchases: [], profit: 0 } : optimize(route.port,free,player.coins,false,saleSlots-route.batches.length-1);
    const gain = canArrive(route.batches.length + purchase.purchases.length * 2 + 1) ? purchase.profit : 0;
    return { route, total: route.cargoProfit + gain, actionable: route.batches.length > 0 || gain > 0 };
  }).filter(route => route.actionable);
  const bestHold = Math.max(...holdRoutes.map(route => route.total));
  const sales = [];
  for (const batch of player.goods) {
    const quote = quotes.get(batch.goodsId);
    if (batch.cityId === cargo.cityId || !positive(quote?.price)) continue;
    const gain = profit(quote.price, batch, ship);
    if (!safe(gain) || !saleAllowed(batch, gain)) continue;
    let bestAfterSale = 0, opportunity = 0;
    const releasedCash = player.coins + batch.buyPrice * batch.num + gain;
    for (const route of cargoRoutes) {
      const remaining = route.allBatches.filter(row => row.batch.pid !== batch.pid);
      const noPurchase = bestBatches(remaining, saleSlots - 1);
      if (noPurchase.length && canArrive(noPurchase.length + 1))
        bestAfterSale = Math.max(bestAfterSale, noPurchase.reduce((sum, row) => sum + row.gain, 0));
      if (liquidation || !natural(releasedCash) || !canArrive(3)) continue;
      const replacement = optimize(route.port, free + batch.num * definitions.get(batch.goodsId).capacity, releasedCash, false, saleSlots - 2);
      const baseline = optimize(route.port, free, player.coins, false, saleSlots - 2);
      const remainingBatches = bestBatches(remaining, saleSlots - replacement.purchases.length * 2 - 2);
      // 机会收益只计出售本批带来的增量，且包含本次卖出、后续采购和其余批次出售的时间。
      if (canArrive(remainingBatches.length + replacement.purchases.length * 2 + 2)) {
        bestAfterSale = Math.max(bestAfterSale, remainingBatches.reduce((sum, row) => sum + row.gain, 0) + replacement.profit);
        opportunity = Math.max(opportunity, replacement.profit - baseline.profit);
      }
    }
    const timeCost = Math.max(0, gain) * (timing.travelSeconds ?? 0) / Math.max(1, timing.tradeEndTime - time);
    if (bestHold > gain + bestAfterSale + timeCost + settings.minExpectedProfit) continue;
    sales.push({ batch, price: quote.price, gain, opportunity, future: bestHold, afterSale: bestAfterSale });
  }
  sales.sort((a, b) => b.gain - a.gain || a.batch.pid - b.batch.pid);
  if (sales.length) {
    const nextShip = !liquidation && options.upgradeBeforeSale && cargo.cargoLv < options.settings?.targetLevel
      ? rows(config,'TradeShipCfg').find(row=>row.lv===cargo.cargoLv+1) : null;
    const unlock = nextShip && player.profit < nextShip.upMoney && time+3*actionSeconds < timing.tradeEndTime
      ? sales.filter(row=>player.profit+row.gain>=nextShip.upMoney) : [];
    const sale = unlock.length>1 ? unlock.at(-1) : sales[0], batch = sale.batch;
    return { kind: 'sell', mode, city: cargo.cityId, pid: batch.pid, goodsId: batch.goodsId, count: batch.num,
      price: sale.price, gain: sale.gain, expectedProfit: sale.gain, estimated: false,
      ...packingDetail(occupied-batch.num*definitions.get(batch.goodsId).capacity,1),
      label: (sale.gain < 0 ? '清仓出售' : '出售') + definitions.get(batch.goodsId).itemName + ' ×' + batch.num +
        '，本港报价收益 ' + sale.gain + '；释放舱位 ' + batch.num * definitions.get(batch.goodsId).capacity +
        (sale.opportunity > 0 ? '，再采购预计收益 ' + sale.opportunity : '') };
  }
  // 一程未必出售全部持货；具体路线已按可出售批次数检查，不能用无关滞销批次阻塞它。
  if (fullCargo && liquidation) return wait('已进入收尾时段，按清仓条件处理现货');
  if (!canArrive(1)) return wait('本时段剩余时间不足以航行并完成出售', { mode: 'FINAL_LIQUIDATION' });
  const continuation = new Map();
  if (options.settings?.knownPortChains && !liquidation &&
    time+2*timing.travelSeconds+5*actionSeconds < timing.tradeEndTime) for (const origin of destinations) {
    const item = definitions.get(origin.specGoodsId);
    const quote = history.get(origin.cityId)?.goods.find(row=>row.goodsId===item?.goodsId);
    if (!positive(quote?.price) || !natural(quote.stock) || !positive(item?.maxCount) ||
      !positive(item.capacity) || quote.stock>=item.maxCount) continue;
    const margin = Math.max(0,...ports.filter(port=>port.cityId!==origin.cityId && port.rareGoodsId===item.goodsId)
      .map(port=>(estimate(item,port)?.price ?? 0)-quote.price));
    if (margin > 0 && margin*100 >= quote.price*(options.settings.minPurchaseReturnPercent ?? 0))
      continuation.set(origin.cityId,margin*Math.min(item.maxCount-quote.stock,Math.floor(ship.capacity/item.capacity)));
  }
  const buildRoutes = (reset = false) => cargoRoutes.map(route => {
    const purchase = liquidation ? { purchases: [], profit: 0, approximate: false }
      : optimize(route.port,free,player.coins,reset,saleSlots-route.batches.length-1);
    const purchases = canArrive(route.batches.length + purchase.purchases.length * 2 + 1) ? purchase : { purchases: [], profit: 0, approximate: false };
    const totalProfit = route.cargoProfit+purchases.profit;
    return {...route,...purchases,totalProfit,score:totalProfit+Math.min(totalProfit*0.05,continuation.get(route.port.cityId)??0)};
  }).sort((a, b) => b.score-a.score || b.totalProfit-a.totalProfit || pressure(a.port) - pressure(b.port)
    || b.released - a.released || b.matched - a.matched || a.port.cityId - b.port.cityId);
  const routes = buildRoutes(), best = routes[0];

  // 刷新会改变价格，不能把补货当成确定收益：仅以本港已见折价做再折扣估算。
  const refreshIn = timing.nextRefreshAt === null ? Infinity : timing.nextRefreshAt - time;
  const buyNow = best?.totalProfit >= settings.minExpectedProfit && best.purchases.length;
  const localSpecialty = definitions.get(specialtyId), localStock = quotes.get(specialtyId)?.stock;
  const soldOutSpecialty = !occupied && positive(localSpecialty?.maxCount) && localStock === localSpecialty.maxCount;
  if (!fullCargo && !liquidation && free > 0 && refreshIn > 0 && refreshIn <= settings.refreshWaitSeconds &&
    !(soldOutSpecialty && buyNow) && market.goods.some(quote => positive(quote.stock))) {
    const afterRefresh = buildRoutes(true)[0], currentProfit = Math.max(0, best?.totalProfit ?? 0);
    if (afterRefresh && afterRefresh.profit > (best?.profit ?? 0) &&
      timing.nextRefreshAt + timing.travelSeconds + (afterRefresh.batches.length + afterRefresh.purchases.length * 2 + 1) * actionSeconds < timing.tradeEndTime) {
      const discounted = afterRefresh.totalProfit * (1 - settings.estimateDiscountPercent / 100);
      const waitingCost = currentProfit * refreshIn / timing.travelSeconds;
      if (discounted > currentProfit + waitingCost + settings.minExpectedProfit) return wait(
        '本港折价库存不足，等待约 ' + Math.ceil(refreshIn / 60) + ' 分钟刷新后重读报价库存；补货估算收益 ' + Math.floor(discounted) +
        '，当前方案 ' + currentProfit, { mode: 'WAIT_REFRESH', nextCheckAt: timing.nextRefreshAt });
    }
  }
  if (buyNow) {
    const purchase = [...best.purchases].sort((a, b) =>
      (fullCargo ? Number(b.goodsId===specialtyId)-Number(a.goodsId===specialtyId) : 0) || b.gain - a.gain || a.goodsId - b.goodsId)[0];
    return { kind: 'buy', mode, city: cargo.cityId, destination: best.port.cityId, goodsId: purchase.goodsId,
      count: purchase.count, price: purchase.price, expectedProfit: best.totalProfit, estimated: true, purchases: best.purchases,
      ...packingDetail(occupied+best.capacity,best.batches.length+best.purchases.length),
      approximate: best.approximate, arrival,
      latestActionAt: timing.tradeEndTime - travel - (best.batches.length+best.purchases.length*2+1)*actionSeconds,
      label: '买入' + definitions.get(purchase.goodsId).itemName + ' ×' + purchase.count + '，单价 ' + purchase.price +
        '；目标港 ' + best.port.cityId + '，整船风险折扣估算收益 ' + best.totalProfit +
        (best.purchases.length > 1 ? '（组合 ' + best.purchases.length + ' 种，逐笔复查）' : '') + (best.approximate ? '（有界组合搜索）' : '') };
  }
  const moveRoute = routes.find(route => (!fullCargo || free === 0) && route.batches.length && (route.cargoProfit >= settings.minExpectedProfit ||
    (liquidation && route.cargoProfit <= 0 && (route.cargoProfit === 0 || settings.maxLossPercent > 0))));
  if (moveRoute) return { kind: 'move', mode, city: cargo.cityId, destination: moveRoute.port.cityId,
    goodsId: [...moveRoute.batches].sort((a, b) => b.gain - a.gain || a.batch.pid - b.batch.pid)[0].batch.goodsId,
    arrival, expectedProfit: moveRoute.cargoProfit, estimated: true,
    latestActionAt: timing.tradeEndTime - timing.travelSeconds - Math.max(1, moveRoute.batches.length) * actionSeconds,
    salePids: moveRoute.batches.map(row => row.batch.pid), accelerationRequired: 0,
    ...packingDetail(occupied,moveRoute.batches.length),
    label: '商船从港口 ' + cargo.cityId + ' 前往 ' + moveRoute.port.cityId + '，整船风险折扣估算收益 ' + moveRoute.cargoProfit +
      '，预计释放舱位 ' + moveRoute.released + '；到港重读实价' };

  // 在没有已知盈利路线时，有限寻价仍可帮助没有联盟共享的账号取得本港报价。
  // 不回访执行层标记的已访问港口；空船须留出到港采购后再航行出售的时间。
  if (!fullCargo && !liquidation && options.allowExplore !== false) {
    const explore = destinations.filter(port => !visited.includes(port.cityId) && !history.has(port.cityId) &&
      (player.goods.length ? player.goods.some(batch => batch.cityId !== port.cityId && port.specGoodsId !== batch.goodsId) :
        positive(definitions.get(port.specGoodsId)?.unitPrice)))
      .sort((a, b) => Number(player.goods.some(g => g.goodsId === b.rareGoodsId)) - Number(player.goods.some(g => g.goodsId === a.rareGoodsId)) || a.cityId - b.cityId)[0];
    const possibleBatches = explore && player.goods.filter(batch => batch.cityId !== explore.cityId && explore.specGoodsId !== batch.goodsId).length;
    const explorationBuffer = player.goods.length ? timing.travelSeconds + Math.max(1, possibleBatches) * actionSeconds : timing.travelSeconds * 2 + actionSeconds * 4;
    if (explore && time + explorationBuffer < timing.tradeEndTime) return {
      kind: 'move', mode, city: cargo.cityId, destination: explore.cityId, goodsId: player.goods[0]?.goodsId ?? explore.specGoodsId,
      expectedProfit: 0, estimated: true, exploration: true, arrival,
      latestActionAt: timing.tradeEndTime - explorationBuffer,
      label: '商船从港口 ' + cargo.cityId + ' 前往 ' + explore.cityId + ' 寻价，暂无可确认的盈利路线；到港读取实价，不使用指针'
    };
  }
  if (fullCargo) return wait(!destinations.length ? '暂无两港特产互为紧缺的商情' :
    searchBounded ? '在当前本金、库存和可售批次约束下，组合搜索暂未找到满舱方案' : '当前本金、折价库存与可售批次无法凑齐满舱',
    {nextCheckAt:timing.nextRefreshAt});
  return wait(liquidation ? '清仓阶段，停止新采购，等待符合止损上限的可执行卖价' :
    !destinations.length ? '本港暂无适合出售的批次，等待可用港口列表' : '当前没有值得执行的交易，等待本港报价或库存刷新',
    { nextCheckAt: timing.nextRefreshAt });
}
