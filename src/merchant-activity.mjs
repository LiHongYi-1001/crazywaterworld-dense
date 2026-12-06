import { limitOrUnlimited } from './configured-limits.mjs';
import { merchantExtras,merchantTargetReached,merchantFirstTrip,merchantShipmentKey,readMerchantEveningDeparture,readMerchantResourceAction } from './merchant-strategy.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { merchantActionSeconds, merchantClosingWindow, merchantEmptyRelocation, merchantFinalCargoWindow, merchantSettings, merchantTiming, planMerchant as optimizeMerchant } from './merchant-planner.mjs';
import { merchantPointerIntel } from './merchant-speed.mjs';
import { merchantJournalSummary, readMerchantJournal, recordMerchantSnapshot, recordMerchantTrade, replayMerchantJournal } from './merchant-journal.mjs';
import { merchantUsesMonitor, watchMerchant } from './merchant-monitor.mjs';
import { merchantFreePointerSnapshot, merchantPointerBudget, observeMerchantFreePointers } from './merchant-free-pointers.mjs';
import { isMerchantGoalMode, isMerchantPresetMode, MERCHANT_PROFIT_GOAL } from './merchant-presets.mjs';
import { claimOnce } from './extra-free-rewards.mjs';
import { merchantActivityWindow, merchantAvailabilityNote } from './activity-directory.mjs';
import {activityTaskEnabled} from './activity-automation.mjs';
import {
  checkedAction,
  clock,
  dayOf,
  digest,
  hasReward,
  itemBalance,
  moduleOpen,
  natural,
  positive,
  read,
  table,
  waiting,
  windowOpen
} from './activity-actions.mjs';
import { claimPass } from './seasonal-activities.mjs';
import { materialIcon } from './art.mjs';
import { displayMaterial } from './config.mjs';

const param = (config, key) => table(config, 'ActivityTradeCfg').find((row) => row.key === key)?.value;
const hourOf = (time) => Math.floor(((time + 28800) % 86400) / 3600);
function tradingHours(config, time) {
  const range = String(param(config, '海商王贸易时间')).split('-').map(Number);
  return range.length === 2 && range.every(natural) && hourOf(time) >= range[0] && hourOf(time) < range[1];
}
const hasMerchantReport = (radar) => radar.radar.some((r) => positive(r.cityId) && positive(r.rareGoodsId));
const quantity = (state, id, city) =>
  state.goods.filter((g) => g.goodsId === id && g.cityId === city).reduce((sum, g) => sum + g.num, 0);
const fingerprint = (state) => ({
  coins: state.player.coins,
  profit: state.player.profit,
  goods: state.player.goods,
  cargo: state.cargo
});

// 复用本港盈利出售检查。旧买货方式用于按历史参数回放。
export function planMerchant(config, event, state, market, radar, time, visited = [], options = null, saleOnly = false) {
  const wait = (reason) => ({ kind: 'wait', reason });
  if (!windowOpen(event, time) || state?.period !== event.period || !tradingHours(config, time))
    return wait('等待本期开放交易时段');
  const cargo = state.cargo,
    player = state.player;
  if (!positive(cargo?.cityId) || !positive(cargo.cargoLv) || !natural(cargo.moveEndTime))
    return wait('商船位置未同步');
  if (cargo.moveEndTime > time || (cargo.moveToCityId && cargo.moveToCityId !== cargo.cityId))
    return wait('商船航行中，等待到港确认');
  const ship = table(config, 'TradeShipCfg').find((s) => s.lv === cargo.cargoLv);
  if (
    !ship ||
    !positive(ship.capacity) ||
    !natural(ship.profitMargin) ||
    !natural(player?.coins) ||
    !natural(player.profit) ||
    !Array.isArray(player.goods) ||
    !Array.isArray(market?.goods)
  )
    return wait('商船或本港报价未同步');
  radar = Array.isArray(radar?.radar) ? radar : { radar: [] };
  const definitions = new Map(table(config, 'TradeGoodsCfg').map((g) => [g.goodsId, g]));
  const quotes = new Map(market.goods.map((g) => [g.goodsId, g]));
  if (
    quotes.size !== market.goods.length ||
    new Set(player.goods.map((good) => good.pid)).size !== player.goods.length ||
    player.goods.some(
      (g) =>
        !natural(g.pid) ||
        !positive(g.num) ||
        !positive(g.buyPrice) ||
        !positive(g.cityId) ||
        !positive(definitions.get(g.goodsId)?.capacity)
    )
  )
    return wait('货物批次或舱位未确认');
  const profitable = player.goods
    .filter(
      (g) =>
        g.cityId !== cargo.cityId &&
        positive(quotes.get(g.goodsId)?.price) &&
        quotes.get(g.goodsId).price > g.buyPrice
    )
    .map((g) => ({
      g,
      price: quotes.get(g.goodsId).price,
      gain: Math.ceil((quotes.get(g.goodsId).price - g.buyPrice) * g.num * (1 + ship.profitMargin / 10000))
    }))
    .sort((a, b) => b.gain - a.gain || a.g.pid - b.g.pid);
  if (profitable.length) {
    const { g, price, gain } = profitable[0];
    return {
      kind: 'sell',
      pid: g.pid,
      goodsId: g.goodsId,
      count: g.num,
      city: cargo.cityId,
      price,
      gain,
      label: '出售' + definitions.get(g.goodsId).itemName + ' ×' + g.num + '，报价预计盈利 ' + gain
    };
  }
  if (saleOnly) return wait('本港暂无可盈利出售的货物');
  if (player.goods.length && !hasMerchantReport(radar)) return wait('本港无盈利批次，等待有效联盟商情');
  const occupied=player.goods.reduce((n,g)=>n+g.num*definitions.get(g.goodsId).capacity,0);
  if(!natural(occupied)||occupied>ship.capacity)return wait('当前持货舱位超出已核容量');
  const minutes = Number(param(config, '海商王行驶时间')),
    arrival = time + minutes * 60;
  if (
    !positive(minutes) ||
    arrival >= event.endTime ||
    !tradingHours(config, arrival) ||
    dayOf(arrival) !== dayOf(time)
  )
    return wait('本时段剩余时间不足以完成下一程');
  const ports = radar.radar.filter((r) => positive(r.cityId) && r.cityId !== cargo.cityId);
  const reachable = ports.filter((r) => !visited.includes(r.cityId));
  const move = (port, goodsId) => ({
    goodsId,
    kind: 'move',
    city: cargo.cityId,
    destination: port.cityId,
    label: '商船从港口 ' + cargo.cityId + ' 前往 ' + port.cityId
  });
  if(options?.enabled&&options.packing==='reference'){
    // 本港实际买价与配置参考价分别使用；参考价仅供显式授权的预测，不承诺异地成交。
    const ports=[...reachable].filter(p=>positive(p.rareGoodsId)).sort((a,b)=>a.cityId-b.cityId);
    const port=ports[0];
    if(!port)return wait('拼舱缺少同一目的港的有效商情');
    const used=player.goods.some(g=>g.cityId!==cargo.cityId);
    if(!used){
      const free=ship.capacity-occupied,candidates=[];
      for(const offer of market.goods){const cfg=definitions.get(offer.goodsId);if(!cfg||!positive(offer.price)||!natural(offer.stock)||!positive(cfg.capacity)||!positive(cfg.unitPrice)||!natural(cfg.maxCount)||offer.stock>cfg.maxCount||offer.price>=cfg.unitPrice||(cfg.unitPrice-offer.price)*100/cfg.unitPrice<options.minDiscountPercent)continue;
        const count=Math.min(Math.floor(free/cfg.capacity),Math.floor(player.coins/offer.price),cfg.maxCount-offer.stock);
        if(positive(count))candidates.push({kind:'buy',city:cargo.cityId,destination:port.cityId,goodsId:offer.goodsId,count,price:offer.price,discount:(cfg.unitPrice-offer.price)/cfg.unitPrice,estimate:(cfg.unitPrice-offer.price)*count,label:'参考价拼舱：买入'+cfg.itemName+' ×'+count+'，计划前往港口 '+port.cityId+'；预计折价不等于异地实际利润'});
      }
      candidates.sort((a,b)=>b.discount-a.discount||b.estimate-a.estimate||a.goodsId-b.goodsId);
      if(candidates.length)return candidates[0];
    }
    if(player.goods.length)return {...move(port,port.rareGoodsId),label:'拼舱货物前往同一港口 '+port.cityId+'；到港按实际报价决定是否出售'};
    return wait('拼舱无满足折价、资金、库存和舱位的商品，不强求满仓');
  }
  if (player.goods.length) {
    const wanted = reachable.find((r) =>
      player.goods.some((g) => g.goodsId === r.rareGoodsId && g.cityId !== r.cityId)
    );
    return wanted ? move(wanted, wanted.rareGoodsId) : wait('本港尚无盈利卖价，等待可用的紧缺货商情');
  }
  const buys = [];
  for (const offer of market.goods) {
    const cfg = definitions.get(offer.goodsId);
    if (
      !cfg ||
      !positive(offer.price) ||
      !natural(offer.stock) ||
      !positive(cfg.capacity) ||
      !positive(cfg.unitPrice) ||
      offer.price >= cfg.unitPrice
    )
      continue;
    const count = Math.min(
      Math.floor(ship.capacity / cfg.capacity),
      Math.floor(player.coins / offer.price),
      cfg.maxCount - offer.stock
    );
    if (!positive(count) || (options?.enabled && (cfg.unitPrice-offer.price)*100/cfg.unitPrice<options.minDiscountPercent)) continue;
    buys.push({
      kind: 'buy',
      city: cargo.cityId,
      goodsId: offer.goodsId,
      count,
      price: offer.price,
      discount: (cfg.unitPrice - offer.price) / cfg.unitPrice,
      estimate: (cfg.unitPrice - offer.price) * count,
      label: '买入' + cfg.itemName + ' ×' + count + '，单价 ' + offer.price
    });
  }
  buys.sort((a, b) => b.discount - a.discount || b.estimate - a.estimate || a.goodsId - b.goodsId);
  if (buys.length) return buys[0];
  if (!player.coins) return wait('商会币不足，等待补充');
  return wait('本港暂无可买的折价货，留港等待报价更新');
}

function marketEpoch(config, time) {
  const hours = String(param(config, '海商王刷新时间')).split(',').map(Number);
  return dayOf(time) + ':' + Math.max(0, ...hours.filter((h) => h <= hourOf(time)));
}

function visitedPorts(records, scope, epoch) {
  return Object.values(records)
    .filter(record => record.details?.scope === scope && record.details.expected?.request === 'TradeMoveRequest' &&
      record.details.expected.marketEpoch === epoch && !record.details.expected.emptyRelocation)
    .map(record => record.details.expected.city);
}

function lastMoveWasEmpty(records, scope) {
  let last;
  for (const record of Object.values(records)) {
    const e = record.details?.expected;
    if (record.confirmed && record.details?.scope === scope && e?.request === 'TradeMoveRequest' &&
      positive(e.start) && (!last || e.start >= last.start)) last = e;
  }
  return last?.emptyRelocation === true;
}

const wholePacking = options => !options?.enabled || options.packing !== 'optimized';
const inPort = (cargo, time) => positive(cargo?.cityId) && natural(cargo.moveEndTime) && cargo.moveEndTime <= time
  && (!cargo.moveToCityId || cargo.moveToCityId === cargo.cityId);
const marketHistory = entries => entries.filter(entry => entry.type === 'snapshot').map(entry => entry.market);
const radarReady = radar => Array.isArray(radar?.radar) && hasMerchantReport(radar);
const merchantTradeBlocker = settings => !activityTaskEnabled(settings,'merchantTrade') ? '海商王总开关已关闭'
  : settings?.schedule?.merchantTrade ? '' : '自动走商未启用';
const prioritizeClosingSale = (plan, options, timing, time) => plan.kind === 'sell'
  && (options?.eveningVoyage || options?.closeAndOvernight) && timing.tradeEndTime - time < timing.travelSeconds;
const upgradeBeforeSale = settings => !!(settings.merchant.upgrade && isMerchantPresetMode(settings.merchant.mode)
  && settings.resources.allowDiamonds && positive(limitOrUnlimited(settings.resources.diamondDailyLimit)) && positive(limitOrUnlimited(settings.merchant.dailyDiamondBudget)));
const tradingCadence = (settings, client, everyMs) => merchantActionSeconds(settings,isMerchantPresetMode(settings?.merchant?.mode)
  ? watchMerchant(client).cadenceSeconds : Math.floor(everyMs/1000));
const REPORT_REQUEST = 'TradeCityReportRequest';
const reportIdentity = player => [player?.worldId, player?.playerId, player?.guildId].map(exactAutomationId);
const firstReportKey = (identity, event) => ['merchant-first-report', ...identity.slice(0, 2), event.startTime, event.period].join(':');
const arrivalReportKey = (identity, event, day, cityId) =>
  ['merchant-arrival-report', event.startTime, event.period, digest([identity, day, cityId])].join(':');

function merchantViewRecords(ledger, player, event, state, time) {
  if (!ledger?.keyRecords) return {};
  const scope = 'merchant:' + event.startTime + ':' + event.period, day = dayOf(time);
  const identity = reportIdentity(player), cityId = state?.cargo?.cityId;
  const names = ['merchant-first:' + scope, 'merchant-baseline:' + scope + ':' + day,
    firstReportKey(identity, event), arrivalReportKey(identity, event, day, cityId)];
  return { ...ledger.keyRecords({ details:{ scope:[scope, 'merchant-advance:' + scope] } }),
    ...ledger.keyRecords({ names }) };
}
const rareGoods = (config, market) => table(config, 'TradeGoodsCfg')
  .find(row => positive(row.goodsId) && row.goodsId === market?.rareGoodsId);

function firstReportStatus(config, settings, player, event, state, market, records, time) {
  if (settings?.merchant?.shareFirstReport !== true) return { text: '已关闭' };
  if (!activityTaskEnabled(settings,'merchantTrade')) return {text:'海商王总开关已关闭'};
  if (!settings.schedule?.merchantTrade) return { text: '等待开启自动走商' };
  const identity = reportIdentity(player);
  if (!exactGuild(player?.guildId)) return { text: '当前没有可确认的联盟' };
  if (identity.some(id => !id)) return { text: '当前角色或区服待确认' };
  if (!windowOpen(event, time) || !positive(event?.period)) return { text: '等待海商王开放' };
  if (state?.period !== event.period || !state.cargo || !state.player) return { text: '期次或商船状态待确认' };
  const key = firstReportKey(identity, event);
  const record = records[key];
  const cityId = state.cargo.cityId, epoch = marketEpoch(config, time);
  const docked = inPort(state.cargo, time);
  const currentMarket = docked && market?.cityId === cityId;
  if (record?.confirmed) return { text: '本期首趟商情已回读确认' };
  if (record) {
    const details = record.details;
    const confirmed = currentMarket && market.isReport === true && details?.cityId === cityId &&
      details.rareGoodsId === market.rareGoodsId && details.epoch === epoch && details.guildId === identity[2];
    return { key, confirmed, text: confirmed ? '本港已上报，等待结算前次记录' : '上次共享结果待确认，保留记录，不重复提交' };
  }
  const scope = 'merchant:' + event.startTime + ':' + event.period;
  const alreadySailed = state.cargo.moveStartTime >= event.startTime || state.cargo.moveEndTime >= event.startTime
    || positive(state.cargo.moveToCityId) && state.cargo.moveToCityId !== cityId
    || positive(state.player.profit) || state.player.goods?.some(goods => positive(goods.cityId) && goods.cityId !== cityId)
    || Object.values(records).some(row => row.details?.scope === scope && row.details.expected?.request === 'TradeMoveRequest');
  if (alreadySailed) return { text: '本期首趟已出发' };
  if (!docked || !natural(state.cargo.moveStartTime)) return { text: '等待确认首趟船况和当前港口' };
  if (!tradingHours(config, time)) return { text: '等待交易时段' };
  if (!currentMarket || typeof market.isReport !== 'boolean') return { text: '当前港口商情或上报状态待同步' };
  if (market.isReport) return { text: '当前港口已上报' };
  if (records[arrivalReportKey(identity, event, dayOf(time), cityId)]) return { text: '当前港口已有今日到港共享记录' };
  const goods = rareGoods(config, market);
  if (!goods) return { text: '当前港口没有可确认的紧缺货商情' };
  return { key, ready: true, cityId, epoch, text: '可共享港口 ' + cityId + ' · 紧缺货 ' + (goods.itemName || goods.goodsId) };
}

function arrivalReportStatus(config, settings, player, event, state, market, records, time) {
  if (settings?.merchant?.shareOnArrival !== true) return { text: '已关闭' };
  if (!activityTaskEnabled(settings,'merchantTrade')) return {text:'海商王总开关已关闭'};
  if (!settings.schedule?.merchantTrade) return { text: '等待开启自动走商' };
  const identity = reportIdentity(player);
  if (!exactGuild(player?.guildId) || identity.some(id => !id)) return { text: '等待确认角色、区服和联盟' };
  if (!positive(event?.period) || state?.period !== event.period || !windowOpen(event, time) || !tradingHours(config, time))
    return { text: '等待海商王交易时段' };
  if (!inPort(state.cargo, time) || !natural(state.cargo.moveToCityId)) return { text: '等待商船到港' };
  const cityId = state.cargo.cityId, day = dayOf(time), epoch = marketEpoch(config, time);
  if (market?.cityId !== cityId || typeof market.isReport !== 'boolean' || !rareGoods(config, market))
    return { text: '本港紧缺商情或共享状态待同步' };
  let key = arrivalReportKey(identity, event, day, cityId);
  let record = records[key];
  const firstKey = firstReportKey(identity, event), first = records[firstKey];
  if (!record && first?.details?.cityId === cityId && first.details.guildId === identity[2] &&
      first.details.epoch?.startsWith(day + ':')) {
    key = firstKey;
    record = first;
  }
  if (record?.confirmed) return { text: '本港今日共享已回读确认' };
  if (record) {
    const confirmed = market.isReport === true && market.rareGoodsId === record.details?.rareGoodsId;
    return { key, confirmed, text: confirmed ? '本港已共享，等待结算上次记录' : '本港当日共享待回读' };
  }
  if (market.isReport) return { text: '本港已共享' };
  return { key, ready: true, cityId, day, epoch, text: '可共享港口 ' + cityId + ' 的紧缺情报' };
}

async function shareReport(client, config, ctx, event, state, market, allowed, arrival = false) {
  const settings = ctx.settings?.(), { ledger, player, report } = ctx;
  const setting = arrival ? 'shareOnArrival' : 'shareFirstReport';
  if (settings?.merchant?.[setting] !== true || !ledger || !allowed()) return false;
  const label = arrival ? '海商王 · 到港共享商情' : '海商王 · 首趟共享商情';
  const status = arrival ? arrivalReportStatus : firstReportStatus;
  const check = (info, quote) => {
    const time = clock(client);
    return status(config, settings, player, event, info, quote, merchantViewRecords(ledger, player, event, info, time), time);
  };
  const candidate = check(state, market);
  if (candidate.confirmed) {
    ledger.resolveKey(candidate.key, true);
    report({ label, ok: true, status: 'confirmed', reason: '已回读确认前次港口商情上报' });
  }
  if (!candidate.ready) return false;

  const identity = reportIdentity(player).join(':'), connectionEpoch = client.connectionEpoch;
  const eventEnd = event.endTime;
  let portChanged = false, reportChanged = false;
  const stillCurrent = () => {
    const latest = ctx.settings?.(), now = clock(client);
    return !portChanged && client.connected && client.connectionEpoch === connectionEpoch && allowed() &&
      client.tradeWindow?.endTime === eventEnd && latest?.merchant?.[setting] === true
      && latest.schedule?.merchantTrade && reportIdentity(player).join(':') === identity
      && tradingHours(config, now) && marketEpoch(config, now) === candidate.epoch;
  };
  const samePort = info => info?.period === event.period && info.cargo?.cityId === candidate.cityId && inPort(info.cargo, clock(client));
  const readPort = async () => {
    const quote = await read(client, 'TradeCity', { cityId: candidate.cityId });
    return quote && (quote.cityId == null || quote.cityId === candidate.cityId) &&
      (quote.period == null || quote.period === event.period) ? { ...quote, cityId: candidate.cityId } : null;
  };
  const onPush = ({ name, body } = {}) => {
    if (name === 'SCTradeCargoMove' || name === 'SCLeaveGuild' || name === 'SCJoinGuild') portChanged = true;
    if (name === 'SCTradeCityReport' && body?.cityId === candidate.cityId) reportChanged = true;
  };
  client.on?.('message', onPush);
  try {
    let fresh, quote;
    try {
      fresh = await read(client, 'TradeInfo');
      if (!stillCurrent() || !samePort(fresh)) return false;
      quote = await readPort();
    } catch { return false; }
    const freshCandidate = check(fresh, quote);
    const beforeSend = () => stillCurrent() && !reportChanged;
    if (!freshCandidate.ready || freshCandidate.key !== candidate.key || !beforeSend()) return false;

    const ticket = ledger.reserve({}, {}, {}, { uniqueKey: candidate.key, details: {
      kind: arrival ? 'merchantArrivalReport' : 'merchantFirstReport', cityId: candidate.cityId, rareGoodsId: quote.rareGoodsId,
      epoch: candidate.epoch, guildId: reportIdentity(player)[2],
    } });
    try {
      await client.sendWatch(REPORT_REQUEST, { cityId: candidate.cityId }, { window: 800, beforeSend });
    } catch (error) {
      const rejected = error.prompt && error.request === REPORT_REQUEST;
      if (error.notSent || rejected) {
        ledger.cancel(ticket);
        if (rejected) report({ label, ok: false, status: 'rejected', error: '服务器拒绝本次商情上报' });
        return false;
      }
    }
    let confirmed = false;
    try {
      if (stillCurrent()) {
        const after = await readPort();
        confirmed = stillCurrent() && after?.isReport === true && after.rareGoodsId === quote.rareGoodsId;
      }
    } catch { /* 上报已经尝试，保留记录供下一轮只读核对。 */ }
    if (confirmed) {
      ledger.confirm(ticket);
      report({ label, ok: true, status: 'confirmed', reason: '已回读确认港口 ' + candidate.cityId + ' 的商情上报' });
    } else {
      report({ label, ok: false, status: 'unknown', error: '港口商情上报结果待确认，保留记录，不重复提交' });
    }
    return true;
  } finally { client.off?.('message', onPush); }
}

function selectMerchantPlan(config, event, state, market, radar, time, visited, {
  settings, actionSeconds, hasGuild = true, markets = [], actor, upgradeBeforeSale, recorded = false,
  relocationBlocked, loadRelocationMarkets,
} = {}) {
  const historicalPacking = recorded && (!settings?.packing || ['single','reference'].includes(settings.packing));
  if (merchantFinalCargoWindow(config,event,time,settings)) {
    return optimizeMerchant(config,event,state,market,hasGuild?radar:null,time,visited,
      { settings, markets, actionSeconds, actor, allowExplore:false, limitKindsToWindow:true });
  }
  const local = planMerchant(config,event,state,market,radar,time,visited,settings,!historicalPacking);
  const localSale = local.kind === 'sell' ? { ...local, expectedProfit: local.gain, estimated: false } : null;
  if (localSale && (!hasGuild || historicalPacking || !wholePacking(settings) ||
    settings?.closeAndOvernight && merchantClosingWindow(config,event,time).active)) return localSale;
  if (!hasGuild) return historicalPacking && local.kind === 'wait' ? local : { kind:'wait',reason:'采购和调港等待本盟商情' };
  if (!state.player?.goods?.length && settings?.enabled && settings.firstTrip === 'report' && !radarReady(radar)) {
    return { kind: 'wait', reason: '首趟等待本盟商情' };
  }
  if (historicalPacking) return local;
  const packingSettings = settings?.enabled ? settings : {};
  const specialtyByDemand = !wholePacking(settings);
  const options = { settings:packingSettings, markets, actionSeconds, actor, allowExplore:false,
    profitableOnly:true, limitKindsToWindow:true, upgradeBeforeSale, specialtyByDemand,
  };
  const plan = optimizeMerchant(config,event,state,market,radar,time,visited,options);
  if (!settings?.enabled || plan.kind !== 'wait' || plan.mode !== 'TRADE') return plan;
  if (!specialtyByDemand && !isMerchantPresetMode(settings.mode)) {
    const discount = merchantSettings(settings).estimateDiscountPercent;
    if (discount > 0 && discount < 100) {
      const thin = optimizeMerchant(config,event,state,market,radar,time,visited,
        { ...options, settings:{ ...settings, estimateDiscountPercent:0 } });
      if (thin.estimated && thin.expectedProfit > 0) return { ...thin, mode:'THIN_MARGIN', label:'薄利参考路线 · '+thin.label };
    }
  }
  if ((settings.eveningVoyage || settings.closeAndOvernight) && merchantClosingWindow(config,event,time).active) return plan;
  return merchantEmptyRelocation(config,event,state,market,radar,time,visited,{ ...options, relocationBlocked, loadRelocationMarkets }) ?? plan;
}

async function selectMerchantVoyage(client, config, event, state, market, radar, time, visited, context) {
  const plan = selectMerchantPlan(config,event,state,market,radar,time,visited,context);
  if (!context.settings?.enabled) return plan;
  const shared = context.settings?.closeAndOvernight && merchantClosingWindow(config,event,time).active;
  if (plan.kind !== 'wait' || !context.hasGuild || !context.eveningAllowed || !(context.settings?.eveningVoyage || shared) ||
      !Array.isArray(market?.goods) || market.goods.some(good=>!positive(good?.goodsId) || !positive(good.price)) ||
      new Set(market.goods.map(good=>good.goodsId)).size !== market.goods.length) return plan;
  try {
    const rush = await readMerchantEveningDeparture(client,config,event,state,context.settings,context.ledger,{...context,radar,visited});
    if (rush?.kind === 'move' || !shared) return rush ?? plan;
    const {settings,ledger,actor,actionSeconds}=context;
    if (isMerchantGoalMode(settings.mode) && ledger && settings.allowSpeed && !state.player.goods.length &&
      natural(state.player.profit) && state.player.profit<MERCHANT_PROFIT_GOAL && Array.isArray(radar?.radar) &&
      !merchantPointerIntel(config,event,radar,time,settings.speedUpIntelPorts)?.reason) {
      const timing=merchantTiming(config,event,time), perPointer=Number(param(config,'海商王加速时长'))*60;
      if (positive(perPointer) && positive(timing.travelSeconds) && time+timing.travelSeconds+3*actionSeconds>=timing.tradeEndTime) {
        const stock=await itemBalance(client,'海商王加速');
        const budget=merchantPointerBudget(ledger,event,settings,actor,time,stock);
        const limit=Math.min(budget.remaining,Math.max(0,stock-settings.keepSpeed),limitOrUnlimited(settings.speedUpMaxPerLeg)??4,
          Math.floor(timing.travelSeconds/perPointer));
        for(let pins=1;pins<=limit;pins++){
          const travel=Math.max(actionSeconds,timing.travelSeconds-pins*perPointer);
          const closing=optimizeMerchant(config,event,state,market,radar,time,visited,{
            ...context,allowExplore:false,profitableOnly:true,limitKindsToWindow:true,closingTravelSeconds:travel,
          });
          if(closing.kind==='buy' && closing.expectedProfit>=pins*merchantSettings(settings).speedUpMinProfit)
            return {...closing,label:'收盘前备货 · '+closing.label};
        }
      }
    }
    const overnight = optimizeMerchant(config,event,state,market,radar,time,visited,
      { ...context, overnightOnly:true, limitKindsToWindow:true });
    return overnight.kind !== 'wait' ? overnight : rush ?? overnight;
  } catch { return {kind:'wait',reason:'指针库存或商情尚未同步，等待重新核对收盘航次'}; }
}

async function readMerchantMarket(config, event, state, time, ask, { options, hasGuild = true, diagnostics = false } = {}) {
  let market = null, radar = null, quoteReason = '', radarReason = '';
  if (inPort(state.cargo, time) && (diagnostics || tradingHours(config, time))) {
    try {
      const current = await ask('TradeCity', { cityId: state.cargo.cityId });
      if (Array.isArray(current?.goods) && current.goods.every(row => positive(row?.goodsId) && positive(row.price) && natural(row.stock))
        && new Set(current.goods.map(row => row.goodsId)).size === current.goods.length) {
        market = { ...current, cityId: state.cargo.cityId, observedAt: time, source: '本港实价' };
      } else quoteReason = '本港报价字段尚未同步';
    } catch { quoteReason = '本港报价读取失败'; }
  }
  if (!hasGuild) radarReason = '未加入联盟';
  else if (diagnostics || options?.enabled || market) {
    try {
      const current = await ask('TradeGuildRadar');
      if (Array.isArray(current?.radar)) {
        radar = { radar: current.radar.filter(row => positive(row?.cityId)) };
        if (!radarReady(radar)) radarReason = '尚无有效紧缺货商情';
      } else radarReason = '商情尚未同步';
    } catch { radarReason = '商情读取失败'; }
  }
  return { market, radar, quoteReason, radarReason };
}

async function readMerchantPlan(config, event, state, time, ask, visited, options, context = {}) {
  if (!inPort(state.cargo, time) || !tradingHours(config, time)) return planMerchant(config, event, state, null, null, time, visited, options);
  const market = await readMerchantMarket(config, event, state, time, ask, { options, hasGuild: context.hasGuild });
  return selectMerchantPlan(config, event, state, market.market, market.radar, time, visited, { ...context, settings: options });
}

export function merchantCargoText(config, goods) {
  if (!Array.isArray(goods)) return '未同步';
  if (!goods.length) return '空载';
  const counts = new Map();
  for (const batch of goods) {
    if (!positive(batch?.goodsId) || !positive(batch.num)) return '未同步';
    const count = (counts.get(batch.goodsId) ?? 0) + batch.num;
    if (!positive(count)) return '未同步';
    counts.set(batch.goodsId, count);
  }
  const names = new Map(table(config, 'TradeGoodsCfg').map(row => [row.goodsId, row.itemName]));
  return [...counts].sort(([a], [b]) => a - b).map(([id, count]) =>
    (names.get(id) || '商品 ' + id) + ' ×' + count.toLocaleString('zh-CN')).join('、');
}

function lastMerchantCargo(config, entries, time) {
  const departure = entries.filter(row => row.type === 'trade' && row.status === 'confirmed' &&
    row.expected.request === 'TradeMoveRequest' && row.attemptedAt <= time)
    .sort((a, b) => b.attemptedAt - a.attemptedAt || b.time - a.time)[0];
  return departure && { time:departure.attemptedAt, from:departure.expected.city, to:departure.expected.destination,
    text:merchantCargoText(config, departure.before?.player.goods) };
}

export function readMerchantCargo(config, ledger, event, state, time) {
  const current = merchantCargoText(config, state.player.goods);
  const last = lastMerchantCargo(config, readMerchantJournal(ledger, event), time);
  return { current, last };
}

export function readMerchantHistory(config, ledger, { event, period, startTime, replay = false, settings, time = Math.floor(Date.now() / 1000) } = {}) {
  const periods = merchantJournalSummary(ledger, undefined, { recent:6 }).slice(-6);
  const selected = event ?? (period && startTime
    ? periods.find(row => row.period === period && row.startTime === startTime)?.event : periods.at(-1)?.event);
  if (!selected) return { periods, summary: null, recent: [], replay: null };
  const entries = readMerchantJournal(ledger, selected);
  const goodName = id => table(config, 'TradeGoodsCfg').find(good => good.goodsId === id)?.itemName ?? String(id ?? '—');
  const recent = entries.filter(entry => entry.type === 'trade').slice(-20).reverse().map(entry => ({
    time: entry.time, status: entry.status, request: entry.expected.request, city: entry.expected.city,
    goods: entry.expected.emptyRelocation ? '空载换港' : goodName(entry.expected.goodsId), pid: entry.expected.pid, count: entry.expected.count,
    proceeds: entry.metrics.sells ? entry.metrics.sellProceeds : null,
    net: entry.metrics.sells ? entry.metrics.realizedProfit : null,
    cost: entry.metrics.buys ? entry.metrics.buyCost : null,
    reason: entry.reason,
  }));
  const variants = [{ name: '按记录参数回放', settings: null }, { name: '当前特产走商',
    settings: { ...settings?.merchant, enabled: true, packing: 'optimized' } }];
  const result = replay ? replayMerchantJournal(config,entries,{variants,
    planner:(configuration,window,snapshot,market,radar,at,visited,options) =>
      selectMerchantPlan(configuration,window,snapshot,market,radar,at,visited,{...options,recorded:true}),
  }) : null;
  return { periods, summary: merchantJournalSummary(ledger, selected), recent, lastCargo:lastMerchantCargo(config, entries, time),
    replay: result && { observations: result.observations, variants: result.variants.map(({ decisions, ...variant }) => variant) } };
}

const portIntelReads = new WeakMap();

export function comparePortIntel(client, config, reports, player, event, time) {
  if (!Array.isArray(reports)) return [];
  const world=exactAutomationId(player?.worldId), role=exactAutomationId(player?.playerId), guild=exactAutomationId(player?.guildId);
  const scenario=player?.scenarioId || 1;
  const scope=JSON.stringify([world,role,guild,scenario,event?.period,event?.startTime,dayOf(time)]);
  const before=portIntelReads.get(client);
  const previous=world && role && guild && before?.scope===scope ? before.ports : new Map();
  const goods=new Map(table(config,'TradeGoodsCfg').map(item=>[item.goodsId,item.itemName]));
  const cities=new Map(table(config,scenario+'_CityCfg').map(row=>[row.id,row.name]));
  const ports=new Map();
  for (const row of reports) {
    if (!positive(row?.cityId) || reports.filter(item=>item?.cityId===row.cityId).length!==1) continue;
    const specialty=goods.get(row.specGoodsId) ?? '—', shortage=goods.get(row.rareGoodsId) ?? '—';
    const reportName=typeof row.reportName==='string' ? row.reportName : '';
    const old=previous.get(row.cityId);
    const changed=!!old && (specialty!==old.specialty || shortage!==old.shortage || reportName!==old.reportName);
    ports.set(row.cityId,{cityId:row.cityId,name:cities.get(row.cityId) || '港口 '+row.cityId,specialty,shortage,reportName,
      previous:changed ? {specialty:old.specialty,shortage:old.shortage,at:before.checkedAt} : null});
  }
  if (world && role && guild && (!before || time >= before.checkedAt)) portIntelReads.set(client,{scope,ports,checkedAt:time});
  return [...ports.values()].sort((a,b)=>a.cityId-b.cityId);
}

export async function readMerchantPreview(client, config, settings, ledger, player, everyMs) {
  const time = clock(client), notes = [];
  const level = table(config, 'ModuleOpenCfg').find(row => row.moduleId === '海商王')?.playerLevel;
  const unlocked = natural(level) && natural(player?.level) ? player.level >= level : null;
  const { status: phase, event } = merchantActivityWindow(client, time, unlocked);
  const options = settings.merchant;
  const active = phase === '进行中' && positive(event?.period);
  const history = readMerchantHistory(config, ledger, { event: active ? event : null, time });
  const status = { phase, event, checkedAt: time, active, history };
  status.firstReport = options.shareFirstReport ? '等待海商王开放' : '已关闭';
  status.arrivalReport = options.shareOnArrival ? '等待海商王开放' : '已关闭';
  if (!active) {
    return { actions: [], notes: [merchantAvailabilityNote(phase, event, time)], status };
  }
  const state = await read(client, 'TradeInfo');
  if (state?.period !== event.period || !state.player || !state.cargo || !Array.isArray(state.player.goods)) {
    if (options.shareFirstReport) status.firstReport = '期次或商船状态待确认';
    if (options.shareOnArrival) status.arrivalReport = '期次或商船状态待确认';
    return { actions: [], notes: ['期数或商船状态未确认'], status };
  }
  status.rewardTiers = merchantRewardTiers(config, event, state);
  const scope = 'merchant:' + event.startTime + ':' + event.period;
  const records = merchantViewRecords(ledger, player, event, state, time);
  const epoch = marketEpoch(config, time), timing = merchantTiming(config, event, time);
  const ask = (name, body) => read(client, name, body);
  const hasGuild = !player || !!exactGuild(player.guildId);
  const { market, radar, quoteReason, radarReason } = await readMerchantMarket(config, event, state, time, ask,
    { options, hasGuild, diagnostics: true });
  const tradeBlocker = merchantTradeBlocker(settings) || (timing.tradingOpen ? '' : '等待游戏规定的贸易时段');
  const firstReport = firstReportStatus(config, settings, player, event, state, market, records, time);
  const pendingTrade = Object.values(records).some(r => !r.confirmed && !r.details?.superseded && [scope, 'merchant-advance:' + scope].includes(r.details?.scope));
  status.firstReport = firstReport.ready && pendingTrade ? '等待前次海商王操作核实' : firstReport.text;
  const arrivalReport = arrivalReportStatus(config, settings, player, event, state, market, records, time);
  status.arrivalReport = arrivalReport.ready && pendingTrade ? '等待前次海商王操作核实' : arrivalReport.text;
  const trades = readMerchantJournal(ledger, event), markets = marketHistory(trades);
  const actionSeconds = tradingCadence(settings,client,everyMs);
  const visited = visitedPorts(records, scope, epoch);
  const dayTarget = options.enabled && options.targetPeriod === 'day' && positive(options.profitTarget);
  const baseline = records['merchant-baseline:' + scope + ':' + dayOf(time)]?.details?.profit;
  const profit = dayTarget ? natural(baseline) ? state.player.profit - baseline : null : state.player.profit;
  const targetReached = options.enabled && positive(options.profitTarget) && profit != null && profit >= options.profitTarget;
  const plan = await selectMerchantVoyage(client,config,event,state,market,radar,time,visited,
    {settings:options,actionSeconds,hasGuild,markets,ledger,actor:player,upgradeBeforeSale:upgradeBeforeSale(settings),
      eveningAllowed:!tradeBlocker && !pendingTrade && !targetReached,relocationBlocked:lastMoveWasEmpty(records,scope)});
  const comparisonOptions = { settings:options.enabled ? options : {}, markets, actionSeconds, actor:player,
    allowExplore:false, profitableOnly:true, limitKindsToWindow:true, includePackingDetails:true,
  };
  const wholeCargo = optimizeMerchant(config, event, state, market, radar, time, visited, comparisonOptions);
  const fullCargo = optimizeMerchant(config,event,state,market,radar,time,visited,{...comparisonOptions,fullCargoPreview:true});
  const goods = new Map(table(config,'TradeGoodsCfg').map(good => [good.goodsId,good]));
  const cities = new Map(table(config,(player?.scenarioId || 1)+'_CityCfg').map(city => [city.id,city.name]));
  const currentPacking = wholePacking(options) ? 'wholeCargo' : 'optimized';
  const goodName = id => goods.get(id)?.itemName || '商品 '+id;
  const summarize = (id,name,result) => {
    const destination = cities.get(result.destination) ?? (result.destination ? '目标城池待同步' : '');
    const heading = destination ? '前往'+destination : '';
    const action = result.kind === 'buy' ? '买入'+goodName(result.goodsId)+' ×'+result.count :
      result.kind === 'sell' ? '本港出售'+goodName(result.goodsId)+' ×'+result.count : '';
    return { name, current:id === currentPacking, plan:result.kind === 'wait' ? result.reason :
      [action,heading].filter(Boolean).join(' · ') || result.label,
      profit:Number.isSafeInteger(result.expectedProfit) ? result.expectedProfit : null, estimated:result.estimated === true,
      packing:result.packingDetail ?? null, approximate:result.approximate === true,
      purchases:(result.purchases ?? []).map(item => ({name:goodName(item.goodsId),count:item.count,buyPrice:item.price,
        sellPrice:item.expectedPrice,source:item.priceSource,space:item.count*item.capacity,profit:item.gain})),
    };
  };
  const specialty = optimizeMerchant(config,event,state,market,radar,time,visited,
    {...comparisonOptions,specialtyByDemand:true});
  status.comparison = [summarize('optimized','按紧缺走商',specialty),
    summarize('wholeCargo','整船收益',wholeCargo),summarize('fullCargo','满舱双向（试算）',fullCargo)];
  const estimatedVoyage = result => result.mode === 'TRADE' && ['buy','move'].includes(result.kind) && Number.isSafeInteger(result.expectedProfit);
  if (estimatedVoyage(wholeCargo) && estimatedVoyage(fullCargo)) {
    const difference = wholeCargo.expectedProfit - fullCargo.expectedProfit;
    status.comparisonAdvice = difference ? '本轮'+(difference>0?'整船收益':'满舱双向')+'预计多赚 '+Math.abs(difference).toLocaleString('zh-CN')+' 商会币。'
      : '本轮两种装法的预计净利相同，可结合收盘前可售批次选。';
  } else if (estimatedVoyage(wholeCargo) && fullCargo.kind === 'wait') {
    status.comparisonAdvice = '本轮整船收益有可行方案，满舱双向需继续等条件齐备。';
  }
  const riskDiscount = merchantSettings(comparisonOptions.settings).estimateDiscountPercent;
  if (wholeCargo.kind === 'wait' && wholeCargo.mode === 'TRADE' && riskDiscount > 0 && riskDiscount < 100) {
    const thinMargin = optimizeMerchant(config, event, state, market, radar, time, visited,
      { ...comparisonOptions, settings: { ...comparisonOptions.settings, estimateDiscountPercent: 0 } });
    if (thinMargin.estimated && thinMargin.expectedProfit > 0) status.comparison.push(summarize('thin','薄利候选（参考价）',thinMargin));
  }
  const blockers = [];
  if (tradeBlocker) blockers.push(tradeBlocker);
  if (dayTarget && profit == null) notes.push('本日利润基线尚未建立');
  if (targetReached && (plan.kind !== 'sell' || options.closeout === 'hold')) blockers.push('已达利润目标，停止新增采购和发船');
  if (options.enabled && options.firstTrip === 'delay' && positive(options.firstWaitMinutes) &&
    !state.player.goods.length && inPort(state.cargo, time)
    && !Object.values(records).some(r => r.details?.scope === scope && r.details.expected?.request === 'TradeMoveRequest')) {
    const first = records['merchant-first:' + scope]?.details?.start;
    if (first == null || time < first + options.firstWaitMinutes * 60) blockers.push('首趟等待尚未完成');
  }
  if (wholePacking(options)) notes.push('按同一目的港比较整船净利，核对可购库存、资金、容量及收盘前可售批次；到港按实价重算');
  else notes.push('优先装他港明确报缺的本港特产，再选有报缺的折价货。到港按实价核对出售');
  if (plan.kind === 'wait') notes.push(plan.reason);
  if (pendingTrade) {
    blockers.push('前次海商王操作待核实');
  }
  if (quoteReason) notes.push(quoteReason);
  if (radarReason) notes.push(radarReason);
  const quote = { source: 'TradeCityResponse 本港实价 / TradeGoodsCfg 参考价', collectedAt: market?.observedAt ?? null,
    epoch, city: state.cargo.cityId, goods: market?.goods ?? [] };
  const reports = radar?.radar ?? [];
  let evaluation = null;
  const readyToShare = (!tradeBlocker && !pendingTrade) && (firstReport.ready ? firstReport : arrivalReport.ready ? arrivalReport : null);
  if (!blockers.length && !readyToShare && !targetReached && hasGuild && !prioritizeClosingSale(plan,options,timing,time)) {
    try {
      evaluation = await readMerchantResourceAction(client,config,event,state,scope,settings,ledger,
        { market,radar,markets,trades,actionSeconds,metrics:history.summary,actor:player });
    } catch { notes.push('商会指针或钻石余额尚未同步'); }
  }
  const cargo = state.cargo;
  status.shipCargo = {current:merchantCargoText(config,state.player.goods)};
  const sailing = positive(cargo.moveEndTime) && cargo.moveEndTime > time;
  const headingToPort = sailing || (positive(cargo.moveToCityId) && cargo.moveToCityId !== cargo.cityId);
  const portId = headingToPort ? cargo.moveToCityId : inPort(cargo, time) ? cargo.cityId : null;
  status.shipPort = {
    cityId:positive(portId) ? portId : null,
    name:positive(portId) ? cities.get(portId) ?? null : null,
    state:headingToPort ? 'target' : positive(portId) ? 'docked' : 'unknown',
    arrivalAt:sailing ? cargo.moveEndTime : null,
  };
  const capacity = table(config,'TradeShipCfg').find(ship => ship.lv === cargo.cargoLv)?.capacity;
  const occupied = state.player.goods.reduce((total,good) => {
    const size = goods.get(good?.goodsId)?.capacity;
    return total + (positive(good?.num) && positive(size) ? good.num*size : NaN);
  },0);
  status.state = { cargo: state.cargo, coins: state.player.coins, profit: state.player.profit,
    capacity:positive(capacity) ? capacity : null, occupied:positive(capacity) && natural(occupied) && occupied <= capacity ? occupied : null,
    goods: state.player.goods.map(good => ({ ...good, name: goodName(good.goodsId) })) };
  status.quote = { ...quote, goods: quote.goods.map(good => ({ ...good, name: goodName(good.goodsId) })) };
  status.radar = { count: reports.length, valid: radar ? reports.filter(row => positive(row.rareGoodsId)).length : null, reason: radarReason };
  status.portIntel = comparePortIntel(client,config,radar?.radar,player,event,time);
  status.timing = timing;
  if (options.enabled && options.allowSpeed && !['stable','free'].includes(options.mode))
    status.pointerIntel = merchantPointerIntel(config,event,radar,time,options.speedUpIntelPorts);
  if (options.enabled && isMerchantGoalMode(options.mode)) {
    const stock = options.mode==='eventFree' ? await itemBalance(client,'海商王加速').catch(()=>null) : null;
    const {used,limit,freeRemaining}=merchantPointerBudget(ledger,event,options,player,time,stock);
    status.pointerPlan={mode:options.mode,used,limit,freeRemaining,stopped:natural(state.player.profit)&&state.player.profit>=MERCHANT_PROFIT_GOAL};
  }
  status.closing = plan.closing ?? evaluation?.closing ?? null;
  const evaluationText = evaluation?.label || evaluation?.reason;
  status.evaluation = evaluationText ? {kind:evaluation.kind,text:evaluationText} : null;
  if (readyToShare) {
    return { state, quote, status, actions: [{ kind:readyToShare===firstReport ? 'merchantFirstReport' : 'merchantArrivalReport',
      label:'共享港口 ' + readyToShare.cityId + ' 的商情', costs: [] }],
      notes: [...blockers, ...notes] };
  }
  if (['speed','buy','upgrade'].includes(evaluation?.kind)) return { state,quote,status,notes:[...blockers,...notes],
    actions:[{ kind:evaluation.kind==='upgrade'?'merchantUpgrade':'merchantPointer',label:evaluation.label,
      costs:evaluation.diamonds ? [{id:'RUBY',num:evaluation.diamonds}]
      : [{id:'海商王加速',num:evaluation.body.useNum}] }] };
  return { state, quote, status, actions: blockers.length || plan.kind === 'wait' || evaluation?.kind === 'wait' ? []
    : [{ ...plan, costs: plan.kind === 'buy' ? [{ id: '商会币', num: plan.price * plan.count }] : [] }],
    notes: [...blockers, ...notes] };
}

function profitTiers(config, period) {
  return table(config, 'TradeAchieveRewardCfg').filter(row => row.id === period && positive(row.target) && positive(row.rewardId))
    .sort((a, b) => a.rewardId - b.rewardId);
}

export function merchantRewardTiers(config, event, state) {
  const profit = natural(state.player?.profit) ? state.player.profit : null;
  const claimed = natural(state.gotAchieveRwdId) ? state.gotAchieveRwdId : null;
  const tiers = profitTiers(config, event.period).map(row => ({
    id: row.rewardId, target: row.target,
    state: claimed !== null && row.rewardId <= claimed ? '已领取'
      : profit === null ? '待同步' : profit < row.target ? '未达成' : claimed === null ? '领取状态待同步' : '可领取',
    rewards: (Array.isArray(row.rewards) ? row.rewards : []).flatMap(item => {
      if (!Array.isArray(item)) return [];
      const [id, num] = item;
      if (typeof id !== 'string' || !positive(num)) return [];
      const name = displayMaterial(config, id);
      return [{ name: name === '未知材料' ? id : name, num, icon: materialIcon(id) }];
    }),
  }));
  return { profit, tiers, next: tiers.find(row => profit !== null && row.target > profit && row.state === '未达成')?.id ?? null };
}

export function merchantRewardProgress(config, event, state, time) {
  const profit = state.player?.profit, claimed = state.gotAchieveRwdId;
  if (!natural(profit) || !natural(claimed) || !positive(event.startTime) || !positive(event.endTime) || event.startTime >= event.endTime) return null;
  const next = profitTiers(config, event.period).find(row => row.rewardId > claimed);
  if (!next) return null;
  const elapsedTrading = at => {
    const { tradeStartTime, tradeEndTime } = merchantTiming(config, null, at);
    if (tradeStartTime === null || tradeEndTime === null) return null;
    const openSeconds = tradeEndTime - tradeStartTime;
    return dayOf(at) * openSeconds + Math.max(0, Math.min(openSeconds, at - tradeStartTime));
  };
  const start = elapsedTrading(Math.max(event.startTime, Math.min(time, event.endTime))), end = elapsedTrading(event.endTime);
  const tradingSeconds = start === null || end === null ? null : Math.max(0, end - start);
  const remaining = Math.max(0, next.target - profit);
  return { tier:next.rewardId, target:next.target, remaining, tradingSeconds,
    requiredPerHour:tradingSeconds > 0 && remaining > 0 ? Math.ceil(remaining * 3600 / tradingSeconds) : null };
}

export async function merchantProgress(config, event, state, player, time, ask, ledger, settings) {
  const cargo = state.cargo;
  const goodsName = (id) => table(config, 'TradeGoodsCfg').find((g) => g.goodsId === id)?.itemName || '商品 ' + id;
  const cities = table(config, (player.scenarioId || 1) + '_CityCfg');
  const cityName = (id) => cities.find((c) => c.id === id)?.name || '港口 ' + id;
  const progress = ['当前船货 ' + merchantCargoText(config,state.player.goods)];
  const scope = 'merchant:' + event.startTime + ':' + event.period;
  if (cargo.moveEndTime > time || (cargo.moveToCityId && cargo.moveToCityId !== cargo.cityId)) {
    progress.push('目标城池：' + (positive(cargo.moveToCityId) ? cityName(cargo.moveToCityId) : '未同步'));
    progress.push(cargo.moveEndTime > time ? '航行中' : '等待到港确认');
    return progress.join(' · ');
  }
  if (positive(cargo.cityId)) progress.push('所在城池：' + cityName(cargo.cityId));
  const records = ledger?.keyRecords({ details:{ scope } }) ?? {};
  const wait = (reason) => [...progress, '目标城池：待定', reason].join(' · ');
  if (!tradingHours(config, time)) return wait('等待开放交易时段');
  if (!positive(cargo.cityId)) return wait('等待商船位置同步');
  const timing = merchantTiming(config, event, time), preferences = settings?.merchant;
  let markets;
  const loadMarkets = () => {
    try { return markets ??= marketHistory(readMerchantJournal(ledger, event)); }
    catch { return markets ??= []; }
  };
  if (!wholePacking(preferences) && timing.previousRefreshAt === timing.tradeStartTime) {
    loadMarkets();
  }
  const plan = await readMerchantPlan(config, event, state, time, ask, visitedPorts(records, scope, marketEpoch(config, time)),
    preferences, { hasGuild: !!exactGuild(player.guildId), markets, actionSeconds: merchantActionSeconds(settings),actor:player,
      relocationBlocked:lastMoveWasEmpty(records,scope),loadRelocationMarkets:loadMarkets });
  if (plan.kind === 'wait') return wait(plan.reason);
  progress.push(plan.emptyRelocation ? '计划空船换港' : '计划' + ({buy:'买入', sell:'卖出', move:'走商'})[plan.kind] + '：' + goodsName(plan.goodsId));
  progress.push('目标城池：' + (plan.kind === 'buy' && !plan.destination ? '买入后按商情选城' : cityName(plan.destination ?? plan.city)));
  return progress.join(' · ');
}

const samePlan = (a, b) =>
  a.kind === b.kind &&
  ['city', 'destination', 'goodsId', 'pid', 'count', 'price','overnightOpen','openingSpecialty','emptyRelocation'].every((k) => a[k] === b[k]) &&
  a.closing?.pointers === b.closing?.pointers && a.closing?.batches === b.closing?.batches && a.closing?.deadline === b.closing?.deadline;
function actionMatched(e, s, before) {
  if (!s?.cargo || !Array.isArray(s.goods)) return false;
  if (new Set(s.goods.map(g => g.pid)).size !== s.goods.length) return false;
  if (e.request === 'TradeBuyRequest') {
    return s.coins === e.coins && s.cargo.cityId === e.city && quantity(s, e.goodsId, e.city) === e.owned
      && (!positive(e.price) || s.goods.filter(g => g.goodsId === e.goodsId && g.cityId === e.city && g.buyPrice === e.price)
        .reduce((n, g) => n + g.num, 0) === e.atPrice);
  }
  if (e.request === 'TradeSellRequest') {
    const initial=before?.goods?.find(row=>row.pid===e.pid), remaining=s.goods.find(row=>row.pid===e.pid);
    const consistent=initial && positive(e.count) ? initial.num>=e.count &&
      (initial.num===e.count ? !remaining : remaining?.num===initial.num-e.count &&
        remaining.goodsId===initial.goodsId && remaining.buyPrice===initial.buyPrice) : !remaining;
    return s.coins - e.coins >= (e.minProceeds ?? 1) && s.profit > e.profit
      && (!e.city || s.cargo.cityId === e.city) && consistent;
  }
  if (e.accelerationReason === 'evening') {
    return s.cargo.cityId === e.city && s.cargo.moveToCityId === e.destination &&
      positive(s.cargo.moveStartTime) && s.cargo.moveStartTime >= e.start - 2 && s.cargo.moveStartTime <= e.latestDeparture + 2 &&
      s.cargo.moveEndTime > s.cargo.moveStartTime && merchantShipmentKey(s.goods) === e.cargoSignature;
  }
  return (
    s.cargo.cityId === e.destination ||
    (s.cargo.moveToCityId === e.destination && s.cargo.moveEndTime >= e.start)
  );
}

export function merchantTradeStage({ expected, before }, state, time) {
  const valid=s=>s?.cargo && positive(s.cargo.cityId) && natural(s.cargo.moveEndTime) &&
    natural(s.coins) && natural(s.profit) && Array.isArray(s.goods) &&
    s.goods.every(row=>natural(row.pid)&&positive(row.goodsId)&&positive(row.num)) &&
    new Set(s.goods.map(row=>row.pid)).size===s.goods.length;
  if (!expected || !valid(state)) return 'pending';
  if (actionMatched(expected,state,before)) return 'confirmed';
  if (!valid(before) || !['TradeBuyRequest','TradeSellRequest','TradeMoveRequest'].includes(expected.request)) return 'pending';
  const { cargo }=state, prior=before.cargo;
  const docked=cargo.moveEndTime<=time && (!cargo.moveToCityId||cargo.moveToCityId===cargo.cityId);
  const travelling=positive(cargo.moveStartTime)&&positive(cargo.moveToCityId)&&cargo.moveToCityId!==cargo.cityId&&cargo.moveEndTime>time;
  if (!docked && !travelling) return 'pending';
  if (cargo.cityId!==prior.cityId || travelling && cargo.moveStartTime>(prior.moveStartTime??0)) return 'superseded';
  const batches=s=>JSON.stringify(s.goods.map(g=>[g.pid,g.goodsId,g.cityId,g.buyPrice,g.num]).sort((a,b)=>a[0]-b[0]));
  if (!docked || batches(before)===batches(state) || state.coins===before.coins) return 'pending';
  if (expected.request==='TradeBuyRequest' && (state.coins===expected.coins || quantity(state,expected.goodsId,expected.city)===expected.owned)) return 'pending';
  if (expected.request==='TradeSellRequest' && (!state.goods.some(row=>row.pid===expected.pid) ||
      state.coins>=before.coins+(expected.minProceeds??1))) return 'pending';
  return 'superseded';
}

export async function merchantActivity(client, config, ctx) {
  const roundStarted = Date.now();
  const event = client.tradeWindow && { ...client.tradeWindow };
  const settings = ctx.settings?.();
  const preferences = settings?.merchant;
  const guild = exactAutomationId(ctx.player.guildId);
  const hasGuild = exactGuild(guild);
  const role = [exactAutomationId(ctx.player.worldId), exactAutomationId(ctx.player.playerId)];
  const settingsBlocker = () => ctx.key === 'merchantTrade' ? merchantTradeBlocker(ctx.settings?.())
    : activityTaskEnabled(ctx.settings?.(),ctx.key) ? '' : '海商王总开关已关闭';
  const allowed = () =>
    ctx.enabled() && !settingsBlocker() && role[0] === exactAutomationId(ctx.player.worldId) && role[1] === exactAutomationId(ctx.player.playerId) &&
    guild === exactAutomationId(ctx.player.guildId) &&
    (preferences?.enabled ? ctx.settings?.()?.merchant === preferences : !ctx.settings?.()?.merchant?.enabled) &&
    moduleOpen(config, ctx.player, '海商王') &&
    windowOpen(client.tradeWindow, clock(client)) &&
    client.tradeWindow?.period === event.period &&
    client.tradeWindow.startTime === event.startTime && client.tradeWindow.endTime === event.endTime;
  let currentTime = clock(client);
  const monitor = ctx.key === 'merchantTrade' && merchantUsesMonitor(preferences) ? watchMerchant(client) : null;
  if (!event?.period || !allowed()) {
    monitor?.observe({ event, time: currentTime, settings, config });
    return waiting(ctx, settingsBlocker() || '海商王本期尚未开放');
  }
  const getState = () => read(client, 'TradeInfo');
  if (ctx.key === 'merchantTrade' && !tradingHours(config, currentTime)) {
    monitor?.observe({ event, time: currentTime, settings, config });
    return waiting(ctx, '等待游戏规定的贸易时段 ' + param(config, '海商王贸易时间'));
  }
  let info = await getState();
  if (info.period !== event.period || !info.player || !info.cargo)
    return waiting(ctx, '海商王期数或商船状态未确认');
  const scope = 'merchant:' + event.startTime + ':' + event.period;
  const freeMode = () => preferences?.enabled && preferences.mode==='eventFree' && allowed();
  const observeFree = async state => {
    try { await observeMerchantFreePointers(client,config,event,state,ctx.ledger,ctx.player,freeMode); }
    catch { /* 证据未读全时使用上次已确认余额或自然航行。 */ }
  };
  if (freeMode()) {
    const snapshot=merchantFreePointerSnapshot(ctx.ledger,event);
    if (ctx.key==='merchantRewards' || snapshot?.day!==dayOf(clock(client)) ||
      snapshot?.guild!==guild || snapshot?.role!==role[1] || snapshot?.world!==role[0]) await observeFree(info);
  }
  if (ctx.key === 'merchantRewards') {
    await merchantRewards(client, config, ctx, event, info, allowed, getState);
    if (freeMode()) {
      const after=await getState().catch(()=>null);
      if (after) await observeFree(after);
    }
    return;
  }
  const stateNow = fingerprint(info);
  const onOutcome = outcome => {
    const time = clock(client);
    const record = recordMerchantTrade(ctx.ledger, { ...outcome, event, time });
    if (outcome.status === 'confirmed' && allowed() && inPort(outcome.after?.cargo,time) &&
      ['TradeBuyRequest','TradeSellRequest','TradeCargoUpgradeRequest'].includes(outcome.expected?.request)) {
      monitor?.afterConfirmedTrade(time,outcome.attemptedAt*1000>=roundStarted+(client.serverClockOffsetMs||0)-999 ? Date.now()-roundStarted : 0);
    }
    return record;
  };
  const pending = Object.entries(ctx.ledger?.keyRecords({ details:{ scope }, unconfirmedOnly:true }) ?? {})
    .find(([, record]) => !record.confirmed && !record.details?.superseded && record.details?.scope === scope);
  if (pending) {
    const [key, record] = pending;
    if (!allowed()) return waiting(ctx,'走商设置或活动状态已变化');
    const result=merchantTradeStage(record.details,stateNow,currentTime);
    if (result === 'superseded') {
      ctx.ledger.updateKeyDetails(key,{...record.details,superseded:true,supersededAt:currentTime},{expectedActivePendingId:record.id});
      return waiting(ctx,'已读到后续交易或换港，下一轮按现有船货重新规划');
    }
    if (result !== 'confirmed') {
      if (monitor && info.cargo.moveEndTime > currentTime) monitor.observe({ event, time: currentTime, state: info, settings, config, actor:ctx.player });
      return waiting(ctx, '前次海商王操作待核实');
    }
    try { onOutcome({ ...record.details, actionKey: key, after: stateNow, status: 'confirmed' }); }
    catch (error) { ctx.report({ label: '海商王成交历史', skipped: true, reason: error.message }); }
    ctx.ledger.resolveKey(key, true);
    return ctx.report({ label: ctx.label, ok: true, status: 'confirmed', reason: '已回读确认前次走商操作' });
  }
  const targetReached=merchantTargetReached(preferences,info,ctx.ledger,scope,clock(client));
  const firstWait=merchantFirstTrip(preferences,info,ctx.ledger,scope,clock(client));
  const epoch = () => marketEpoch(config, clock(client));
  const currentEpoch = epoch();
  const monitorRevision = () => monitor?.revision;
  let initialRevision = monitorRevision();
  const ask = (name, body) => read(client, name, body);
  const actionSeconds = tradingCadence(settings,client,ctx.everyMs);
  const pointerQuotes = preferences?.enabled && preferences.allowSpeed;
  const inspectMarket = preferences?.enabled || inPort(info.cargo,currentTime);
  let trades = [], markets = [], metrics;
  if (inspectMarket) {
    try { trades = readMerchantJournal(ctx.ledger,event); markets = marketHistory(trades); metrics = merchantJournalSummary(ctx.ledger,event); }
    catch { /* 历史暂不可读，继续用当期实价。 */ }
  }
  const observe = async (state, time, record) => {
    const data = await readMerchantMarket(config, event, state, time, ask, { options: preferences, hasGuild,
      diagnostics: pointerQuotes && state.cargo.moveEndTime > time });
    if (record && data.market && allowed() && epoch() === currentEpoch && ctx.ledger?.saveMerchantJournal) {
      try { recordMerchantSnapshot(ctx.ledger, { event, state, market: data.market, radar: data.radar, time, settings, config, actionSeconds }); }
      catch (error) { ctx.report({ label: '海商王报价历史', skipped: true, reason: error.message }); }
    }
    return data;
  };
  let current = null;
  if (inspectMarket) current = await observe(info,currentTime,true);
  if ((preferences?.shareFirstReport || preferences?.shareOnArrival) &&
      !Object.values(ctx.ledger?.keyRecords({ details:{ scope:'merchant-advance:' + scope }, unconfirmedOnly:true }) ?? {})
        .some(row => !row.confirmed && row.details?.scope === 'merchant-advance:' + scope)) {
    let firstAttempted = false;
    try {
      firstAttempted = await shareReport(client, config, ctx, event, info, current?.market, allowed);
      if (firstAttempted && !preferences.shareOnArrival) return;
      if (!firstAttempted && preferences.shareOnArrival)
        await shareReport(client, config, ctx, event, info, current?.market, allowed, true);
    } catch (error) {
      ctx.report({ label: '海商王 · 共享商情', ok: false, error: error.message });
    }
    if (!allowed()) return waiting(ctx, '开关、账号或活动状态已变化');
    if (monitorRevision() !== initialRevision) {
      initialRevision = monitorRevision();
      info = await getState();
      if (info?.period !== event.period || !info.player || !info.cargo) return waiting(ctx, '本港商情变化，等待重新核对');
      currentTime = clock(client);
      current = await observe(info, currentTime, true);
    }
  }
  const planContext = {settings:preferences,actionSeconds,hasGuild,markets,ledger:ctx.ledger,actor:ctx.player,
    upgradeBeforeSale:upgradeBeforeSale(settings),eveningAllowed:!targetReached && !firstWait};
  const select = (state,quotes,time) => {
    const records = ctx.ledger?.keyRecords({ details:{ scope } }) ?? {};
    return selectMerchantVoyage(client,config,event,state,quotes?.market,quotes?.radar,time,visitedPorts(records,scope,currentEpoch),
      { ...planContext,relocationBlocked:lastMoveWasEmpty(records,scope) });
  };
  const plan = await select(info,current,currentTime);
  if (monitorRevision() === initialRevision) {
    monitor?.observe({ config, event, state: info, time: currentTime, market: current?.market, radar: current?.radar, plan, settings, actor:ctx.player });
  }
  if (firstWait && !targetReached) return waiting(ctx, firstWait);
  const closingSale = plan.kind === 'sell' && prioritizeClosingSale(plan,preferences,merchantTiming(config,event,currentTime),currentTime);
  if (await merchantExtras(client, config, ctx, event, info, scope, preferences, allowed, getState,
    !targetReached && hasGuild && !closingSale, { onOutcome,
      pointerContext:{market:current?.market,radar:current?.radar,markets,trades,actionSeconds,metrics},
      onPointerWait: pointerPlan => monitor?.observe({ config, event, state:info, time:clock(client),
        radar:current?.radar, plan:pointerPlan, settings, actor:ctx.player }),
      evidenceCurrent: () => epoch() === currentEpoch && monitorRevision() === initialRevision })) return;
  if (info.cargo.moveEndTime > clock(client))
    return waiting(
      ctx,
      '航行中，预计 ' +
        new Date(info.cargo.moveEndTime * 1000).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai' }) +
        ' 到港'
    );
  if (targetReached && (plan.kind!=='sell' || preferences.closeout==='hold'))return waiting(ctx,'已达利润目标，停止新采购和出发；持货等待人工处理');
  if (plan.kind === 'wait') return waiting(ctx, plan.reason);
  const fresh = await getState();
  if(merchantTargetReached(preferences,fresh,ctx.ledger,scope,clock(client)) && (plan.kind!=='sell' || preferences.closeout==='hold'))return waiting(ctx,'已达利润目标，下一轮核对持货收尾');
  if (fresh.period !== event.period || !allowed()) return waiting(ctx, '期数或活动状态已变化');
  const quotes = await observe(fresh, clock(client), false);
  const verified = await select(fresh,quotes,clock(client));
  if (!samePlan(plan, verified) || epoch() !== currentEpoch)
    return waiting(ctx, '港口价格、库存或目的港已变化，下一轮重算');
  const state = fingerprint(fresh);
  const common = {
    scope,
    before: state,
    label: plan.label,
    allowed: () => allowed() && tradingHours(config, clock(client)) && epoch() === currentEpoch
      && monitorRevision() === initialRevision
      && (!positive(plan.latestActionAt) || clock(client) <= plan.latestActionAt)
      && (!positive(verified.latestActionAt) || clock(client) <= verified.latestActionAt),
    onOutcome,
    now: () => Date.now() + (client.serverClockOffsetMs || 0),
    inspect: async () => {
      const r = await getState();
      return r.period === event.period ? fingerprint(r) : null;
    },
    matches: actionMatched
  };
  if (plan.kind === 'buy') {
    const expected = {
      request: 'TradeBuyRequest',
      city: plan.city,
      goodsId: plan.goodsId,
      count: plan.count,
      price: plan.price,
      atPrice: state.goods.filter(g => g.goodsId === plan.goodsId && g.cityId === plan.city && g.buyPrice === plan.price)
        .reduce((n, g) => n + g.num, plan.count),
      owned: quantity(state, plan.goodsId, plan.city) + plan.count,
      coins: state.coins - plan.price * plan.count
    };
    return checkedAction(ctx, {
      ...common,
      expected,
      send: () =>
        client.request(
          expected.request,
          { cityId: plan.city, goodsId: plan.goodsId, buyNum: plan.count },
          'TradeBuyResponse',8000,{beforeSend:()=>{if(!common.allowed())throw Object.assign(new Error('走商设置已变化，未发送'),{notSent:true,released:true});return true;}}
        ),
      accept: (r) => r.player?.coins === expected.coins
    });
  }
  if (plan.kind === 'sell') {
    const expected = { request: 'TradeSellRequest', pid: plan.pid, goodsId: plan.goodsId, city: plan.city, count: plan.count,
      price: plan.price, minProceeds: plan.price * plan.count, coins: state.coins, profit: state.profit };
    return checkedAction(ctx, {
      ...common,
      expected,
      send: () =>
        client.request(
          expected.request,
          { cityId: plan.city, pid: plan.pid, sellNum: plan.count },
          'TradeSellResponse',8000,{beforeSend:()=>{if(!common.allowed())throw Object.assign(new Error('走商设置已变化，未发送'),{notSent:true,released:true});return true;}}
        ),
      accept: (r) => r.player?.profit > state.profit
    });
  }
  if (!Array.isArray(state.goods) || (verified.emptyRelocation ? state.goods.length !== 0 : !state.goods.some(good => positive(good?.num))))
    return waiting(ctx, verified.emptyRelocation ? '货舱已变化，取消空船换港' : '等待确认货舱有货后再发船');
  const expected = {
    request: 'TradeMoveRequest',
    city: plan.city,
    destination: plan.destination,
    goodsId: plan.goodsId,
    start: clock(client),
    marketEpoch: currentEpoch,
    ...(verified.emptyRelocation && {emptyRelocation:true,exploration:true}),
    ...(verified.overnightOpen && { overnightOpen:verified.overnightOpen }),
    ...(verified.closing && { accelerationReason:'evening', useNum:verified.closing.pointers,
      evidenceExpiresAt:verified.closing.deadline, latestDeparture:verified.latestActionAt, cargoSignature:merchantShipmentKey(state.goods),
      worldId:role[0], playerId:role[1], guildId:guild })
  };
  return checkedAction(ctx, {
    ...common,
    expected,
    send: () =>
      client.request(
        expected.request,
        { cityId: plan.city, mvToCityId: plan.destination },
        'TradeMoveResponse',8000,{beforeSend:()=>{if(!common.allowed())throw Object.assign(new Error('走商设置已变化，未发送'),{notSent:true,released:true});return true;}}
      ),
    accept: (r) => r.cargo?.moveToCityId === plan.destination || r.cargo?.cityId === plan.destination
  });
}

async function merchantRewards(client, config, ctx, event, info, allowed, getState) {
  const scope = event.startTime + ':' + event.period;
  await claimPass(
    client,
    { ...ctx, label: '海商王战令' },
    { type: 3, tiers: table(config, 'TradePassCfg').filter((t) => t.period === info.period), scope, allowed }
  );
  if (!allowed()) return;
  const stages = table(config, 'TradeAchieveRewardCfg').filter(
    (t) => t.id === info.period && t.rewardId > info.gotAchieveRwdId && t.target <= info.player.profit
  );
  if (stages.length)
    await claimOnce(client, {
      key: 'trade-profit:' + scope + ':' + info.gotAchieveRwdId,
      ledger: ctx.ledger,
      enabled: allowed,
      title: '海商王 · 累计利润奖励',
      report: ctx.report,
      request: 'GotTradeAchievementRequest',
      response: 'GotTradeAchievementResponse',
      verify: async (r) =>
        hasReward(r) &&
        r.gotAchieveRwdId > info.gotAchieveRwdId &&
        (await getState()).gotAchieveRwdId >= r.gotAchieveRwdId
    });
  const day = dayOf(clock(client)),
    dayNum = day - dayOf(event.startTime) + 1;
  if (!allowed() || !exactGuild(ctx.player.guildId)) return;
  const getTasks = async () => (await read(client, 'TradeTask')).guildTask;
  const task = await getTasks();
  if (!Array.isArray(task?.gotTaskId) || !natural(task.profit) || !natural(task.tradeTimes))
    return waiting(ctx, '联盟贸易任务进度未同步');
  const eligible = table(config, 'TradeGuildTaskCfg').filter(
    (t) =>
      t.day <= dayNum &&
      !task.gotTaskId.includes(t.id) &&
      (t.taskType === 0 ? task.profit : task.tradeTimes) >= t.tragetCount
  );
  for (const taskDay of new Set(eligible.map((t) => t.day))) {
    const ids = eligible.filter((t) => t.day === taskDay).map((t) => t.id);
    await claimOnce(client, {
      ledger: ctx.ledger,
      key: 'trade-task:' + scope + ':' + taskDay + ':' + ids.join('-'),
      enabled: allowed,
      report: ctx.report,
      title: '海商王 · 第' + taskDay + '天联盟任务',
      request: 'TradeGotTaskRequest',
      response: 'TradeGotTaskResponse',
      body: { day: taskDay },
      verify: async (r) => {
        if (!hasReward(r) || !ids.every((id) => r.gotTaskId.includes(id))) return false;
        const after = await getTasks();
        return ids.every((id) => after.gotTaskId.includes(id));
      }
    });
  }
  const reportTiers = table(config, 'TradeDayRewardCfg').filter(
    (t) => t.id > info.gotReportRwdId && t.roleNum <= info.guildReportNum
  );
  if (reportTiers.length)
    await claimOnce(client, {
      ledger: ctx.ledger,
      key: 'trade-report:' + scope + ':' + day + ':' + info.gotReportRwdId,
      enabled: () => allowed() && dayOf(clock(client)) === day,
      report: ctx.report,
      title: '海商王 · 联盟商情礼包',
      request: 'GotTradeReportRequest',
      response: 'GotTTradeReportResponse',
      verify: async (r) =>
        hasReward(r) &&
        r.gotReportRwdId > info.gotReportRwdId &&
        (await getState()).gotReportRwdId >= r.gotReportRwdId
    });
}
function exactGuild(id) {
  const value = exactAutomationId(id);
  return !!value && BigInt(value) % 1000n > 0n;
}
