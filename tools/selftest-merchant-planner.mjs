import assert from 'node:assert/strict';
import { merchantActionSeconds, merchantClosingWindow, merchantEmptyRelocation, merchantSettings, merchantTiming, optimizePurchasePlan, planMerchant } from '../src/merchant-planner.mjs';

const table = data => ({ data });
const now = Date.UTC(2026, 10, 12, 4, 10) / 1000;
function fixture() {
  const config = { tables: {
    ActivityTradeCfg: table([
      { key: '海商王贸易时间', value: '10-22' },
      { key: '海商王行驶时间', value: '120' },
      { key: '海商王刷新时间', value: '10,12,14,16,18,20' }
    ]),
    TradeShipCfg: table([{ lv: 1, capacity: 10, profitMargin: 300 }]),
    TradeGoodsCfg: table([
      { goodsId: 1, capacity: 1, unitPrice: 100, maxCount: 20, itemName: '鱼' },
      { goodsId: 2, capacity: 1, unitPrice: 200, maxCount: 20, itemName: '水' },
      { goodsId: 3, capacity: 1, unitPrice: 300, maxCount: 20, itemName: '盐' }
    ])
  } };
  const event = { startTime: now - 86400, endTime: now + 86400, period: 1001 };
  const state = { period: 1001, player: { coins: 1000, profit: 0, goods: [] },
    cargo: { cityId: 10, cargoLv: 1, moveEndTime: 0, moveToCityId: 0 } };
  const market = { goods: [{ goodsId: 1, price: 50, stock: 0 }], specGoodsId: 1 };
  const radar = { radar: [{ cityId: 10, specGoodsId: 1, rareGoodsId: 0 }, { cityId: 20, specGoodsId: 2, rareGoodsId: 0 },
    { cityId: 30, specGoodsId: 3, rareGoodsId: 0 }] };
  const f = { config, event, state, market, radar, now, visited: [], settings: {}, markets: [] };
  f.plan = () => planMerchant(config, event, state, f.market, f.radar, f.now, f.visited,
    { settings: f.settings, markets: f.markets, actionSeconds: f.actionSeconds });
  f.batch = (extra = {}) => ({ pid: 1, goodsId: 1, cityId: 10, buyPrice: 50, num: 10, ...extra });
  f.history = (cityId, price, extra = {}) => ({ cityId, observedAt: f.now, period: event.period, startTime: event.startTime,
    goods: [{ goodsId: 1, price, stock: 0 }], ...extra });
  return f;
}
let tests = 0;
const test = (name, fn) => { fn(); tests++; console.log('通过：' + name); };

function relocationFixture() {
  const f = fixture();
  Object.assign(f.market,{cityId:10,observedAt:f.now,goods:[{goodsId:1,price:75,stock:20}]});
  f.radar.radar[1].rareGoodsId = 1;
  f.radar.radar[2].rareGoodsId = 2;
  const sample = f.history(20,60,{specGoodsId:2,observedAt:f.now-7200-45,goods:[{goodsId:2,price:60,stock:0}]});
  f.markets.push(sample);
  const relocate = extra => merchantEmptyRelocation(f.config,f.event,f.state,f.market,f.radar,f.now,f.visited,
    { settings:f.settings, markets:f.markets, ...extra });
  return { f, sample, relocate };
}

test('有限换港只用近期实价库存，远端有本钱可赚且优于留港才出计划', () => {
  const { f, sample, relocate } = relocationFixture();
  for (const specialtyByDemand of [false,true]) {
    const plan = relocate({ specialtyByDemand });
    assert.deepEqual([plan.kind,plan.city,plan.destination,plan.goodsId,plan.emptyRelocation],['move',10,20,2,true]);
    assert.equal(plan.arrival-f.now,7200);
    assert(plan.latestActionAt >= f.now);
    assert.match(plan.label,/到港重读实价/);
  }
  sample.goods[0].price=170;
  f.market.goods[0].price=20;
  assert.match(relocate().reason,/留港补货.*更高/);
  sample.goods[0].price=f.state.player.coins+1;
  assert.equal(relocate(),null,'异港价格超过本金不出航');
});

test('临近刷新不空驶，有普通货可装时不被特产的补货等待挡住', () => {
  const { f, relocate } = relocationFixture();
  f.now = merchantTiming(f.config,f.event,f.now).nextRefreshAt-60;
  f.market.observedAt = f.now;
  const hold = relocate();
  assert.deepEqual([hold.kind,hold.mode,hold.nextCheckAt],['wait','WAIT_REFRESH',f.now+60]);
  f.market.goods[0].price=1;
  f.market.goods.push({goodsId:2,price:170,stock:0});
  const plan = f.plan();
  assert.deepEqual([plan.kind,plan.goodsId],['buy',2]);
});

test('空船换港不采信只有雷达、跨期、错峰或被更新为售罄的货源', () => {
  for (const change of [
    ({f}) => { f.markets.length=0; },
    ({sample}) => { sample.period++; },
    ({sample}) => { sample.observedAt-=86400; },
    ({sample}) => { sample.observedAt-=480; },
    ({sample}) => { sample.goods[0].stock=NaN; },
    ({f,sample}) => { f.markets.push({...sample,observedAt:sample.observedAt+1,goods:[{...sample.goods[0],stock:20}]}); },
    ({f}) => { f.radar.radar[2].rareGoodsId=0; },
    ({f}) => { f.visited=[20]; },
    ({f}) => { f.market.goods[0].stock=19; },
    ({f}) => { f.state.player.goods=[f.batch()]; },
  ]) {
    const scenario = relocationFixture();
    change(scenario);
    assert.equal(scenario.relocate(),null);
  }
});

test('有限换港为两程和买卖留足时间，并拦截连续空驶', () => {
  const { f, sample, relocate } = relocationFixture();
  assert.match(relocate({ relocationBlocked:true }).reason,/不连续空驶/);
  f.now=Date.UTC(2026,10,12,10,0)/1000; // 北京时间 18 点，来不及走完两程。
  f.market.observedAt=f.now;
  sample.observedAt=f.now-7200-45;
  assert.equal(relocate(),null);
});

test('配置归一化与北京时间交易、刷新边界使用真实配置', () => {
  const f = fixture(), timing = merchantTiming(f.config, f.event, f.now);
  assert.equal(timing.travelSeconds, 7200);
  assert.equal(timing.nextRefreshAt - f.now, 110 * 60);
  assert(timing.tradingOpen);
  assert.equal(merchantTiming(f.config, f.event, Date.UTC(2026, 10, 12, 14) / 1000).tradingOpen, false);
  assert.equal(merchantSettings({ maxLossPercent: 200 }).maxLossPercent, 100);
  assert.equal(merchantSettings({ minExpectedProfit: -1 }).minExpectedProfit, 1);
  assert.equal(merchantSettings({ autoSpeedUp: 'true' }).autoSpeedUp, false);
});

test('每动作余量取配置和真实间隔较大值，非法输入安全回落', () => {
  assert.equal(merchantActionSeconds(), 60);
  assert.equal(merchantActionSeconds({ loop: { everySeconds: 1 } }, 10), 60);
  assert.equal(merchantActionSeconds({ loop: { everySeconds: 180 } }, 300), 300);
  assert.equal(merchantActionSeconds({ loop: { everySeconds: 300 } }, 180), 300);
  assert.equal(merchantActionSeconds({ loop: { everySeconds: -1 } }, NaN), 60);
  assert.equal(merchantActionSeconds({ loop: { everySeconds: '300' } }, Infinity), 60);
  const f = fixture(), before = f.plan();
  for (const value of [undefined, 0, -1, 1, 59, 60, 60.5, NaN, Infinity, '180']) {
    f.actionSeconds = value;
    assert.deepEqual(f.plan(), before);
  }
});

test('长轮询间隔按实际操作预算阻止截止前无法完成的采购', () => {
  const f = fixture();
  f.settings.liquidationMinutes = 0;
  f.event.endTime = f.now + 7200 + 500;
  assert.equal(f.plan().kind, 'buy');
  f.actionSeconds = 180;
  assert.notEqual(f.plan().kind, 'buy');
  f.actionSeconds = 300;
  assert.notEqual(f.plan().kind, 'buy');
});

test('长轮询间隔按可售批次数约束出航和最新发送时间', () => {
  const f = fixture();
  f.state.player.goods = [f.batch()];
  f.event.endTime = f.now + 7200 + 200;
  f.settings.liquidationMinutes = 0;
  f.actionSeconds = 180;
  const move = f.plan();
  assert.equal(move.kind, 'move');
  assert.equal(move.latestActionAt, f.event.endTime - 7200 - 180);
  f.actionSeconds = 300;
  assert.equal(f.plan().kind, 'wait');
});

test('同报价下满舱双向覆盖本金、库存、互缺及收盘批次约束', () => {
  const f = fixture();
  Object.assign(f.config.tables.TradeShipCfg.data[0],{capacity:6,profitMargin:0});
  Object.assign(f.config.tables.TradeGoodsCfg.data[0],{capacity:3,unitPrice:4,maxCount:2});
  Object.assign(f.config.tables.TradeGoodsCfg.data[1],{capacity:4,unitPrice:24,maxCount:1});
  f.market.rareGoodsId = 3;
  f.market.goods = [{goodsId:1,price:1,stock:0},{goodsId:2,price:9,stock:0}];
  f.radar.radar[2].rareGoodsId = 1;
  const plan = fullCargoPreview => planMerchant(f.config,f.event,f.state,f.market,f.radar,f.now,[],{
    settings:{estimateDiscountPercent:0},allowExplore:false,profitableOnly:true,limitKindsToWindow:true,
    includePackingDetails:true,fullCargoPreview,
  });
  const whole = plan(false), full = plan(true);
  assert.deepEqual([whole.expectedProfit,whole.packingDetail.space,whole.packingDetail.batches],[15,4,1]);
  assert.deepEqual([full.expectedProfit,full.packingDetail.space,full.packingDetail.batches,full.destination],[6,6,1,30]);
  assert.deepEqual(full.purchases.map(row=>[row.goodsId,row.count,row.expectedPrice,row.priceSource]),[[1,2,4,'正常价折扣估算']]);
  f.radar.radar[2].rareGoodsId = 2;
  assert.match(plan(true).reason,/互为紧缺/);
  f.radar.radar[2].rareGoodsId = 1;
  f.state.player.coins = 1;
  assert.match(plan(true).reason,/无法凑齐满舱/);
  f.state.player.coins = 1000;
  f.market.goods[0].stock = 1;
  assert.match(plan(true).reason,/无法凑齐满舱/);
  f.market.goods[0].stock = 0;
  f.now = Date.UTC(2026,10,12,12,0)/1000-100;
  assert.equal(plan(true).kind,'wait');
});

test('满舱组合在同舱位下优先净利且保留必装特产', () => {
  const offers = [
    {goodsId:1,price:1,capacity:1,count:4,unitProfit:4},
    {goodsId:2,price:3,capacity:2,count:3,unitProfit:10},
    {goodsId:3,price:1,capacity:2,count:1,unitProfit:6},
  ];
  const filled = optimizePurchasePlan(offers,6,8,{fillToCapacity:true,requiredGoodsId:1,maxTypes:2});
  assert.deepEqual(filled.purchases.map(row=>[row.goodsId,row.count]),[[1,2],[2,2]]);
  assert.equal(filled.profit,28);
  assert.equal(optimizePurchasePlan(offers,6,8,{fillToCapacity:true,requiredGoodsId:1,maxTypes:1}).purchases.length,0);
});

test('特产无商情或售罄时按本港折扣顺延，跳过不可购或无异港报缺的货', () => {
  const f = fixture();
  const plan = () => planMerchant(f.config, f.event, f.state, f.market, f.radar, f.now, f.visited,
    { specialtyByDemand: true, settings: f.settings, actionSeconds: 180 });
  const [specialty] = f.market.goods;
  const water = { goodsId: 2, price: 140, stock: 0 };
  const salt = { goodsId: 3, price: 240, stock: 0 };
  f.market.goods.push(water, salt);
  f.radar.radar[0].rareGoodsId = 2;
  assert.equal(plan().kind, 'wait', '本港报缺不能作为本港采购货物的销路');
  f.radar.radar[1].rareGoodsId = 2;
  f.radar.radar[2].rareGoodsId = 3;
  assert.equal(plan().kind,'wait','目的港的特产即使报缺也不是采购目标');
  f.radar.radar[1].specGoodsId = 3;
  f.radar.radar[2].specGoodsId = 1;
  const fallback = plan();
  assert.equal(fallback.kind, 'buy');
  assert.equal(fallback.goodsId, 2);
  assert.equal(fallback.destination, 20);
  assert.equal(fallback.count, 7);
  water.stock = 20;
  assert.equal(plan().goodsId, 3, '折扣最高的备选也售罄时继续顺延');
  water.stock = 0;
  f.radar.radar.push({ cityId: 40, specGoodsId: 3, rareGoodsId: 1 });
  assert.equal(plan().goodsId, 1, '特产可买且有销路时仍优先');
  specialty.stock = 20;
  assert.deepEqual(plan(), fallback, '特产售罄和无商情进入同一备选采购路径');
  f.visited = [20];
  assert.equal(plan().goodsId, 3);
  f.settings.minDiscountPercent = 25;
  assert.equal(plan().kind, 'wait', '不足既有最低折价时留港等待');
  f.visited = [];
  water.price = 200;
  assert.equal(plan().kind, 'wait', '有报缺的原价货也不算折扣备选');

  water.price = 140;
  const duration = 7200 + 3 * 180;
  f.event.endTime = f.now + duration;
  assert.match(plan().reason, /剩余时间不足以完成采购、航行和出售/);
  f.event.endTime++;
  const buy = plan();
  assert.equal(buy.kind, 'buy');
  assert.equal(buy.latestActionAt, f.now);
});

function openingSpecialtyFixture() {
  const f = fixture();
  const opening = merchantTiming(f.config, f.event, f.now).tradeStartTime;
  f.event.endTime = opening + 4 * 86400;
  Object.assign(f.settings, { enabled:true, packing:'optimized', firstTrip:'immediate' });
  f.radar.radar = [{cityId:10,specGoodsId:1,rareGoodsId:0},{cityId:20,specGoodsId:2,rareGoodsId:0}];
  f.market.goods[0].price = 90;
  const at = time => { f.now = time; Object.assign(f.market, { cityId:10, observedAt:time }); };
  const plan = () => planMerchant(f.config, f.event, f.state, f.market, f.radar, f.now, f.visited,
    { settings:f.settings, specialtyByDemand:true, markets:f.markets, actionSeconds:60 });
  at(opening + 3);
  return { f, opening, at, plan };
}

test('三个预设的每日首轮按参考价备货，回读后才能载货出航，旧高价不抬高首轮估价', () => {
  for (const mode of ['stable','full','finalCargo']) {
    const { f, opening, at, plan } = openingSpecialtyFixture();
    f.settings.mode = mode;
    for (let day = 0; day < 4; day++) {
      at(opening + day * 86400 + 3);
      f.markets = day ? [f.history(20,180,{observedAt:f.now-86400})] : [];
      f.state.player = { coins:1000, profit:0, goods:[] };
      const buy = plan();
      assert.deepEqual([buy.kind,buy.mode,buy.count,buy.destination,buy.referencePrice,buy.discountedPrice],
        ['buy','THIN_MARGIN',10,20,100,90], mode);
      f.state.player = { coins:100, profit:0, goods:[f.batch({buyPrice:90,num:buy.count})] };
      at(f.now + 60);
      const move = plan();
      assert.deepEqual([move.kind,move.destination,move.expectedProfit,move.salePids], ['move',20,103,[1]], mode);
    }
  }
});

test('首轮备货保持实价、库存、价差、等待商情、截止及港口匹配保护', () => {
  const cases = [
    ['折后亏损', ({f}) => { f.market.goods[0].price=91; }],
    ['本金回报不足', ({f}) => { f.settings.estimateDiscountPercent=1; f.market.goods[0].price=97; }],
    ['低于账号折价限制', ({f}) => { f.settings.minDiscountPercent=11; }],
    ['库存售罄', ({f}) => { f.market.goods[0].stock=20; }],
    ['余额不足', ({f}) => { f.state.player.coins=89; }],
    ['本港报价过期或无采集时间', ({f}) => { f.market.observedAt-=301; }],
    ['非本港报价', ({f}) => { f.market.cityId=40; }],
    ['目的港特产未知', ({f}) => { f.radar.radar[1].specGoodsId=0; }],
    ['目的港同一特产', ({f}) => { f.radar.radar[1].specGoodsId=1; }],
    ['目的港紧缺不同', ({f}) => { f.radar.radar[1].rareGoodsId=3; }],
    ['已知历史低价压低估值', ({f}) => { f.markets=[f.history(20,89,{observedAt:f.now-3600})]; }],
    ['显式等待商情', ({f}) => { f.settings.firstTrip='report'; }],
    ['刷新前来不及接续出航', ({f,at}) => { at(merchantTiming(f.config,f.event,f.now).nextRefreshAt-30); }],
    ['已经进入下一轮', ({f,at}) => { at(merchantTiming(f.config,f.event,f.now).nextRefreshAt); }],
    ['本期结束前停止新增采购', ({f}) => { f.event.endTime=f.now+3600; }],
  ];
  for (const [label, change] of cases) {
    const setup = openingSpecialtyFixture();
    change(setup);
    assert.equal(setup.plan().kind,'wait',label);
  }
  const { f, plan } = openingSpecialtyFixture();
  f.radar.radar.push({cityId:30,specGoodsId:3,rareGoodsId:2});
  f.market.goods.push({goodsId:2,price:100,stock:0});
  assert.equal(plan().goodsId,2,'已确认报缺的折价商品优先');
  f.state.player.goods=[f.batch({buyPrice:90})];
  f.markets=[f.history(20,89,{observedAt:f.now-3600})];
  assert.equal(plan().kind,'wait','装货后低价证据也应拦截这条航线');
});

test('关市窗口的隔夜采购按兼容目的港，末日不备货', () => {
  const f=fixture(), time=Date.UTC(2026,10,12,13,10)/1000;
  f.event.endTime=time+86400*2;
  const options={settings:{...f.settings,closeAndOvernight:true},overnightOnly:true,limitKindsToWindow:true};
  const plan=()=>planMerchant(f.config,f.event,f.state,f.market,f.radar,time,[],options);
  const window=merchantClosingWindow(f.config,f.event,time);
  assert.equal(window.active,true);
  assert.equal(plan().mode,'OVERNIGHT');
  assert.equal(plan().kind,'buy');
  f.state.player.goods=[{pid:1,goodsId:1,cityId:10,num:10,buyPrice:50}];
  assert.equal(plan().kind,'move');
  assert.equal(plan().overnightOpen,window.nextOpen);
  f.event.endTime=window.nextOpen;
  assert.equal(plan().kind,'wait');
});

test('刷新等待与空船寻价也按长轮询间隔计算完整后续动作', () => {
  const f = fixture();
  f.now = Date.UTC(2026, 10, 12, 5, 59) / 1000;
  f.event.endTime = f.now + 7200 + 500;
  f.settings.liquidationMinutes = 0;
  f.market.goods[0].stock = 20;
  assert.equal(f.plan().mode, 'WAIT_REFRESH');
  f.actionSeconds = 180;
  assert.notEqual(f.plan().mode, 'WAIT_REFRESH');
  f.event.endTime = f.now + 14400 + 900;
  f.settings.refreshWaitSeconds = 0;
  f.market.goods[0].price = 100;
  const explore = f.plan();
  assert.equal(explore.exploration, true);
  assert.equal(explore.latestActionAt, f.event.endTime - 14400 - 4 * 180);
  f.actionSeconds = 300;
  assert.equal(f.plan().kind, 'wait');
});

test('组合采购截止对多笔操作逐一计入长轮询间隔', () => {
  const f = fixture();
  f.market.goods = [{ goodsId: 1, price: 50, stock: 19 }, { goodsId: 2, price: 100, stock: 11 }];
  f.radar.radar = [{ cityId: 30, specGoodsId: 3 }];
  f.actionSeconds = 300;
  const plan = f.plan(), timing = merchantTiming(f.config, f.event, f.now);
  assert.equal(plan.kind, 'buy');
  assert.equal(plan.purchases.length, 2);
  assert.equal(plan.latestActionAt, timing.tradeEndTime - 7200 - 1500);
});

test('没有联盟紧缺共享也能按风险折扣估算先选港再买入', () => {
  const f = fixture(), plan = f.plan();
  assert.equal(plan.kind, 'buy');
  assert.equal(plan.destination, 20);
  assert.equal(plan.count, 10);
  assert.equal(plan.expectedProfit, 412);
  assert.equal(plan.estimated, true);
  assert.match(plan.label, /风险折扣估算/);
  f.state.player.goods = [f.batch()];
  f.state.player.coins = 500;
  const move = f.plan();
  assert.equal(move.kind, 'move');
  assert.equal(move.destination, 20);
});

test('单位容量收益与组合采购取代单商品跌幅优先', () => {
  const f = fixture();
  f.config.tables.TradeGoodsCfg.data[0].capacity = 6;
  f.config.tables.TradeGoodsCfg.data[1].capacity = 5;
  f.config.tables.TradeGoodsCfg.data[1].unitPrice = 100;
  f.market.goods = [{ goodsId: 1, price: 40, stock: 19 }, { goodsId: 2, price: 45, stock: 18 }];
  f.radar.radar = [{ cityId: 30, specGoodsId: 3 }];
  const plan = f.plan();
  assert.equal(plan.kind, 'buy');
  assert.equal(plan.goodsId, 2);
  assert.equal(plan.count, 2);
  assert.equal(plan.expectedProfit, 93);
});

test('有界组合背包在容量和现金双约束下优于逐件贪心', () => {
  const offers = [
    { goodsId: 1, price: 6, capacity: 6, count: 1, unitProfit: 11 },
    { goodsId: 2, price: 5, capacity: 5, count: 2, unitProfit: 9 }
  ];
  const plan = optimizePurchasePlan(offers, 10, 10);
  assert.equal(plan.profit, 18);
  assert.equal(plan.purchases[0].goodsId, 2);
  assert.equal(plan.purchases[0].count, 2);
  const mixed = optimizePurchasePlan([
    { goodsId: 1, price: 2, capacity: 3, count: 2, unitProfit: 9 },
    { goodsId: 2, price: 3, capacity: 2, count: 3, unitProfit: 8 }
  ], 10, 10);
  assert.equal(mixed.profit, 34);
  assert.deepEqual(mixed.purchases.map(row => [row.goodsId, row.count]), [[1, 2], [2, 2]]);
});

test('收盘前只够处理一种货时，保留该时间约束内的最优采购', () => {
  const offers = [
    { goodsId: 1, price: 2, capacity: 3, count: 2, unitProfit: 9 },
    { goodsId: 2, price: 3, capacity: 2, count: 3, unitProfit: 8 }
  ];
  const plan = optimizePurchasePlan(offers, 10, 10, { maxTypes: 1 });
  assert.equal(plan.profit, 24);
  assert.deepEqual(plan.purchases.map(row => [row.goodsId, row.count]), [[2, 3]]);
});

test('小规模组合与穷举比较，库存、余舱和现金均不超限', () => {
  let seed = 19;
  const random = max => { seed = (seed * 48271) % 2147483647; return seed % max; };
  for (let sample = 0; sample < 100; sample++) {
    const offers = Array.from({ length: 3 }, (_, i) => ({ goodsId: i + 1, price: random(8) + 1,
      capacity: random(6) + 1, count: random(4) + 1, unitProfit: random(10) + 1 }));
    const capacity = random(15) + 1, cash = random(25) + 1;
    let expected = 0;
    for (let a = 0; a <= offers[0].count; a++) for (let b = 0; b <= offers[1].count; b++) for (let c = 0; c <= offers[2].count; c++) {
      const counts = [a, b, c];
      const cost = offers.reduce((sum, item, i) => sum + item.price * counts[i], 0);
      const space = offers.reduce((sum, item, i) => sum + item.capacity * counts[i], 0);
      if (cost <= cash && space <= capacity) expected = Math.max(expected, offers.reduce((sum, item, i) => sum + item.unitProfit * counts[i], 0));
    }
    const actual = optimizePurchasePlan(offers, capacity, cash);
    assert.equal(actual.profit, expected, '小空间应取得全局最优');
    assert.equal(actual.approximate, false);
    assert(actual.cost <= cash && actual.capacity <= capacity);
    for (const item of actual.purchases) assert(item.count <= offers.find(o => o.goodsId === item.goodsId).count);
  }
});

test('大空间有界近似也遵守两项资源与库存限制', () => {
  const offers = Array.from({ length: 15 }, (_, i) => ({ goodsId: i + 1, price: 71 + i * 23,
    capacity: 1 + i % 5, count: 60000, unitProfit: 14 + i * 11 }));
  const plan = optimizePurchasePlan(offers, 81000, 10000000, { maxStates: 128 });
  assert(plan.approximate);
  assert(plan.profit > 0);
  assert(plan.cost <= 10000000 && plan.capacity <= 81000);
  assert(plan.purchases.every(item => item.count <= 60000));
});

test('每批成本和来源港独立计算，本港出售不依赖商情接口', () => {
  const f = fixture();
  f.state.cargo.cityId = 30;
  f.state.player.goods = [f.batch({ pid: 1, cityId: 20, buyPrice: 40, num: 5 }), f.batch({ pid: 2, cityId: 30, buyPrice: 80, num: 5 })];
  f.market.goods[0].price = 100;
  f.radar = null;
  const plan = f.plan();
  assert.equal(plan.kind, 'sell');
  assert.equal(plan.pid, 1);
  assert.equal(plan.count, 5);
  assert.equal(plan.gain, 309);
  assert.equal(plan.estimated, false);
});

test('目的港按所有批次总收益排序而不是首个紧缺匹配', () => {
  const f = fixture();
  f.state.player.goods = [f.batch({ num: 1 }), f.batch({ pid: 2, goodsId: 2, num: 9, buyPrice: 80 })];
  f.radar.radar = [{ cityId: 20, specGoodsId: 2, rareGoodsId: 1 }, { cityId: 30, specGoodsId: 3, rareGoodsId: 2 }];
  const plan = f.plan();
  assert.equal(plan.kind, 'move');
  assert.equal(plan.destination, 30);
  assert(plan.expectedProfit > 900);
});

test('出售决策按整船实际目标比较，不被另一港单批最高收益绑住', () => {
  const f = fixture();
  f.state.cargo.cityId = 20;
  f.state.player.goods = [f.batch({ num: 1 }), f.batch({ pid: 2, goodsId: 2, num: 9, buyPrice: 80 })];
  f.market.goods = [{ goodsId: 1, price: 60, stock: 20 }, { goodsId: 2, price: 70, stock: 20 }];
  f.radar.radar = [{ cityId: 30, specGoodsId: 2 }, { cityId: 40, specGoodsId: 1 }];
  const plan = f.plan();
  assert.equal(plan.kind, 'sell');
  assert.equal(plan.pid, 1, '港40承接整船主要收益，货1当前出售比为了港30的单批收益占舱更好');
  f.state.player.goods.shift();
  f.state.player.coins += plan.count * 50 + plan.gain;
  assert.equal(f.plan().destination, 40);
});

test('没有指针也选自然可达的高收益出售子集，不因整船售不完选低收益港', () => {
  const f = fixture();
  f.settings.autoSpeedUp = true;
  f.settings.keepPointers = 100;
  f.settings.liquidationMinutes = 0;
  f.event.endTime = f.now + 7200 + 90;
  f.state.player.goods = [f.batch({ num: 5 }), f.batch({ pid: 2, goodsId: 2, num: 5, buyPrice: 80 })];
  const plan = f.plan();
  assert.equal(plan.kind, 'move');
  assert.equal(plan.destination, 30);
  assert.deepEqual(plan.salePids, [2]);
  assert.equal(plan.expectedProfit, 515);
  assert.equal(plan.accelerationRequired, 0);
  assert.equal(plan.latestActionAt, f.event.endTime - 7200 - 60);
});

test('可售子集仍遵守本批来源港和清仓亏损上限', () => {
  const f = fixture();
  f.settings.maxLossPercent = 10;
  f.settings.liquidationMinutes = 180;
  f.event.endTime = f.now + 7200 + 90;
  f.state.player.goods = [f.batch({ pid: 1, cityId: 20, num: 5, buyPrice: 100 }),
    f.batch({ pid: 2, cityId: 30, num: 5, buyPrice: 101 })];
  f.radar.radar = [{ cityId: 20, specGoodsId: 2 }, { cityId: 30, specGoodsId: 2 }];
  const plan = f.plan();
  assert.equal(plan.kind, 'move');
  assert.equal(plan.destination, 30);
  assert.deepEqual(plan.salePids, [1]);
  assert.equal(plan.expectedProfit, -50);
});

test('当前盈利小但继续持有风险调整后收益明显更高时保留', () => {
  const f = fixture();
  f.state.cargo.cityId = 20;
  f.state.player.goods = [f.batch()];
  f.state.player.coins = 0;
  f.market.goods[0].price = 55;
  f.market.goods[0].stock = 20;
  const plan = f.plan();
  assert.equal(plan.kind, 'move');
  assert.equal(plan.destination, 30);
});

test('不可回访的高估收益港不会阻止本港实际盈利出售', () => {
  const f = fixture();
  f.state.cargo.cityId = 20;
  f.state.player.goods = [f.batch()];
  f.state.player.coins = 0;
  f.market.goods[0].price = 55;
  f.market.goods[0].stock = 20;
  f.visited = [30];
  assert.equal(f.plan().kind, 'sell');
});

test('释放舱位可采购高收益组合时，优先本港获利出售', () => {
  const f = fixture();
  f.state.cargo.cityId = 20;
  f.state.player.goods = [f.batch()];
  f.state.player.coins = 0;
  f.market.goods = [{ goodsId: 1, price: 75, stock: 20 }, { goodsId: 2, price: 50, stock: 0 }];
  f.radar.radar = [{ cityId: 30, specGoodsId: 3 }];
  const plan = f.plan();
  assert.equal(plan.kind, 'sell');
  assert.match(plan.label, /再采购预计收益/);
});

test('赶不及执行的换货机会不能诱导提前出售原本应持有的货', () => {
  const f = fixture();
  f.settings.liquidationMinutes = 0;
  f.event.endTime = f.now + 7440;
  f.state.cargo.cityId = 20;
  f.state.player.goods = [f.batch({ num: 1 }), f.batch({ pid: 2, goodsId: 2, num: 9, buyPrice: 80 })];
  f.market.goods = [{ goodsId: 1, price: 55, stock: 20 }, { goodsId: 2, price: 70, stock: 20 }, { goodsId: 3, price: 1, stock: 0 }];
  f.radar.radar = [{ cityId: 40, specGoodsId: 99 }];
  const plan = f.plan();
  assert.equal(plan.kind, 'move');
  assert.equal(plan.destination, 40);
});

test('已持货占用容量，少量库存不会丢弃其他组合机会', () => {
  const f = fixture();
  f.state.player.goods = [f.batch({ num: 6 })];
  f.market.goods = [{ goodsId: 1, price: 50, stock: 19 }, { goodsId: 2, price: 100, stock: 17 }];
  f.radar.radar = [{ cityId: 30, specGoodsId: 3 }];
  const plan = f.plan();
  assert.equal(plan.kind, 'buy');
  assert.equal(plan.purchases.reduce((sum, row) => sum + row.count * row.capacity, 0), 4);
  assert.equal(plan.purchases.find(row => row.goodsId === 1).count, 1);
  assert.equal(plan.purchases.find(row => row.goodsId === 2).count, 3);
});

test('组合采购逐笔重算后仍补齐其余商品，再执行整船出航', () => {
  const f = fixture();
  f.market.goods = [{ goodsId: 1, price: 50, stock: 19 }, { goodsId: 2, price: 100, stock: 11 }];
  f.radar.radar = [{ cityId: 30, specGoodsId: 3 }];
  const executed = [];
  for (let step = 0; step < 3; step++) {
    const plan = f.plan();
    executed.push(plan.kind);
    if (plan.kind === 'move') {
      assert.equal(plan.destination, 30);
      break;
    }
    assert.equal(plan.kind, 'buy');
    f.state.player.coins -= plan.price * plan.count;
    f.state.player.goods.push(f.batch({ pid: step + 1, goodsId: plan.goodsId, buyPrice: plan.price, num: plan.count }));
    f.market.goods.find(row => row.goodsId === plan.goodsId).stock += plan.count;
    f.now += 60;
  }
  assert.deepEqual(executed, ['buy', 'buy', 'move']);
  assert.equal(f.state.player.goods.reduce((sum, row) => sum + row.num, 0), 10);
});

test('已知低价压低目的港估值，过期或跨期报价不当现价', () => {
  const f = fixture();
  f.state.player.goods = [f.batch()];
  f.markets = [f.history(20, 30)];
  assert.equal(f.plan().destination, 30);
  f.markets[0].observedAt -= 301;
  assert.equal(f.plan().destination, 20);
  f.markets = [f.history(20, 30, { period: 999 })];
  assert.equal(f.plan().destination, 20);
  f.markets = [f.history(20, 30, { startTime: f.event.startTime - 86400 })];
  assert.equal(f.plan().destination, 20);
  f.settings.quoteMaxAgeSeconds = 86400;
  f.markets = [f.history(20, 30, { observedAt: f.now - 601 })];
  assert.equal(f.plan().destination, 20, '跨12点刷新仍不能沿用低报价');
});

test('历史记录不能自行增加当前列表中没有的航行港', () => {
  const f = fixture();
  f.radar = { radar: [] };
  f.markets = [f.history(20, 1000)];
  assert.equal(f.plan().kind, 'wait');
  assert.match(f.plan().reason, /港口列表/);
});

test('本港缺货且刷新收益值得等待才进入 WAIT_REFRESH', () => {
  const f = fixture();
  f.now = Date.UTC(2026, 10, 12, 5, 59) / 1000;
  f.market.goods[0].stock = 20;
  const plan = f.plan();
  assert.equal(plan.kind, 'wait');
  assert.equal(plan.mode, 'WAIT_REFRESH');
  assert.equal(plan.nextCheckAt - f.now, 60);
  f.settings.refreshWaitSeconds = 0;
  assert.notEqual(f.plan().mode, 'WAIT_REFRESH');
  f.market.goods[0].stock = 0;
  f.settings.refreshWaitSeconds = 120;
  assert.equal(f.plan().kind, 'buy', '充足库存没有等待收益');
});

test('等待会错过交易窗口时不等刷新，现有货及时出航', () => {
  const f = fixture();
  f.now = Date.UTC(2026, 10, 12, 5, 59) / 1000;
  f.event.endTime = f.now + 7200 + 90;
  f.settings.liquidationMinutes = 0;
  f.state.player.goods = [f.batch({ num: 5 })];
  f.market.goods[0].stock = 20;
  assert.equal(f.plan().kind, 'move');
});

test('最后一程按实际可售批次数留余量，不被其他滞销货卡住', () => {
  const f = fixture();
  f.settings.liquidationMinutes = 0;
  f.event.endTime = f.now + 7330;
  f.state.cargo.cityId = 20;
  f.state.player.coins = 0;
  f.state.player.goods = [f.batch({ num: 1 }),
    ...Array.from({ length: 9 }, (_, i) => f.batch({ pid: i + 2, goodsId: 2, num: 1, buyPrice: 200 }))];
  f.market.goods = [{ goodsId: 1, price: 55, stock: 20 }, { goodsId: 2, price: 190, stock: 20 }];
  const plan = f.plan();
  assert.equal(plan.kind, 'move');
  assert.equal(plan.destination, 30);
  assert.equal(plan.latestActionAt, f.event.endTime - 7200 - 60);
});

test('采购与空船寻价暴露完整操作截止，不仅预留单次出售时间', () => {
  const f = fixture();
  f.market.goods = [{ goodsId: 1, price: 50, stock: 19 }, { goodsId: 2, price: 100, stock: 11 }];
  f.radar.radar = [{ cityId: 30, specGoodsId: 3 }];
  const plan = f.plan(), timing = merchantTiming(f.config, f.event, f.now);
  assert.equal(plan.kind, 'buy');
  assert.equal(plan.purchases.length, 2);
  assert.equal(plan.latestActionAt, timing.tradeEndTime - 7200 - 300);
  f.market.goods = [{ goodsId: 1, price: 100, stock: 0 }];
  const explore = f.plan();
  assert.equal(explore.exploration, true);
  assert.equal(explore.latestActionAt, timing.tradeEndTime - 14400 - 240);
});

test('活动临近结束禁止新采购，同时仍可本港获利出售', () => {
  const f = fixture();
  f.event.endTime = f.now + 7300;
  assert.notEqual(f.plan().kind, 'buy', '必须为采购和到港出售留出时间');
  f.event.endTime = f.now + 30;
  f.state.cargo.cityId = 20;
  f.state.player.goods = [f.batch()];
  f.market.goods[0].price = 70;
  assert.equal(f.plan().kind, 'sell');
  assert.equal(f.plan().mode, 'FINAL_LIQUIDATION');
});

test('期末仅显式配置限额内清仓，亏损不乘利润加成', () => {
  const f = fixture();
  f.event.endTime = f.now + 120;
  f.state.cargo.cityId = 20;
  f.state.player.goods = [f.batch()];
  f.market.goods[0].price = 45;
  assert.equal(f.plan().kind, 'wait');
  f.settings.maxLossPercent = 10;
  assert.equal(f.plan().kind, 'sell');
  assert.equal(f.plan().gain, -50);
  f.settings.maxLossPercent = 9;
  assert.equal(f.plan().kind, 'wait');
});

test('清仓期可执行更少亏损的异港路线，已访问港不阻止本港止损', () => {
  const f = fixture();
  f.settings.liquidationMinutes = 180;
  f.settings.maxLossPercent = 20;
  f.event.endTime = f.now + 9000;
  f.state.cargo.cityId = 20;
  f.state.player.goods = [f.batch({ buyPrice: 100 })];
  f.market.goods[0].price = 80;
  assert.equal(f.plan().kind, 'move');
  assert.equal(f.plan().destination, 30);
  assert.equal(f.plan().expectedProfit, -100);
  f.visited = [30];
  assert.equal(f.plan().kind, 'sell');
  assert.equal(f.plan().gain, -200);
  f.settings.maxLossPercent = 0;
  f.market.goods[0].price = 100;
  assert.equal(f.plan().kind, 'sell');
  assert.equal(f.plan().gain, 0, '期末保本出售不需要允许亏损');
});

test('持货寻价和空船调港有边界，不凭过期商情循环往返', () => {
  const f = fixture();
  f.state.player.goods = [f.batch({ buyPrice: 95 })];
  f.market.goods[0].price = 95;
  const plan = f.plan();
  assert.equal(plan.kind, 'move');
  assert.equal(plan.exploration, true);
  assert.equal(plan.expectedProfit, 0);
  f.visited = [20, 30];
  assert.equal(f.plan().kind, 'wait');
  f.state.player.goods = [];
  f.visited = [];
  assert.equal(f.plan().exploration, true);
  f.event.endTime = f.now + 10800;
  assert.equal(f.plan().kind, 'wait', '空船调港后还需一次载货航程');
});

test('重复批次、重复报价、过期本港快照和超舱均停止执行', () => {
  const mutations = [
    f => f.state.player.goods = [f.batch({ num: 5 }), f.batch({ num: 5 })],
    f => f.market.goods.push({ ...f.market.goods[0] }),
    f => f.market.observedAt = f.now - 301,
    f => f.market.observedAt = f.now + 1,
    f => f.state.player.goods = [f.batch({ num: 11 })],
    f => f.state.player.goods = [f.batch({ buyPrice: Number.MAX_SAFE_INTEGER })],
    f => f.state.player.goods = [null],
    f => f.market.goods = [null]
  ];
  for (const mutate of mutations) {
    const f = fixture();
    mutate(f);
    assert.equal(f.plan().kind, 'wait');
  }
});

test('畸形历史快照被忽略，不因空记录中断当前合法计划', () => {
  const f = fixture();
  for (const goods of [[null], [{ goodsId: 1, price: -1 }], [{ goodsId: 1, price: 20 }, { goodsId: 1, price: 200 }]]) {
    f.markets = [null, f.history(20, 30, { goods })];
    assert.equal(f.plan().kind, 'buy');
    assert.equal(f.plan().destination, 20);
  }
});

test('矛盾港口信息不参与目的港选择，坏库存不能购买', () => {
  const f = fixture();
  f.radar.radar.push({ cityId: 20, specGoodsId: 3, rareGoodsId: 1 });
  assert.equal(f.plan().destination, 30);
  f.market.goods[0].stock = 21;
  assert.notEqual(f.plan().kind, 'buy');
  f.market.goods[0].stock = -1;
  assert.notEqual(f.plan().kind, 'buy');
});

console.log('海商王纯策略验证完成：' + tests + ' 项');
