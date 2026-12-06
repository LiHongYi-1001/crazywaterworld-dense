import assert from 'node:assert/strict';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadProtocol } from '../src/proto.mjs';
import { accountKey, createUsageLedger, defaultSettings, exportAutomationSettings, importAutomationSettings,
  loadAutomationSettings, validateSettings, saveAutomationSettings, settingsCatalog,
} from '../src/automation-settings.mjs';
import { merchantActivity, readMerchantHistory, readMerchantPreview } from '../src/merchant-activity.mjs';
import { readMerchantTrades, recordMerchantSnapshot, recordMerchantTrade } from '../src/merchant-journal.mjs';
import { buildActivityDirectory } from '../src/activity-directory.mjs';
import { evaluateMerchantUpgrade } from '../src/merchant-upgrade.mjs';
import { merchantTiming } from '../src/merchant-planner.mjs';
import { merchantPointerIntel, planMerchantSpeed } from '../src/merchant-speed.mjs';
import { MERCHANT_PRESETS } from '../src/merchant-presets.mjs';
import { merchantPointerBudget, observeMerchantFreePointers } from '../src/merchant-free-pointers.mjs';
import { prepareUsageLedgerSQLite, activateUsageLedgerSQLite } from '../src/usage-ledger-migration.mjs';
import { closeSQLiteUsageStorage } from '../src/usage-ledger-sqlite.mjs';
import { seasonalFixture } from './fixtures/seasonal-suite.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-merchant-integration-'));
process.env.CW_DATA_DIR = dir;
const { createConsole } = await import('../src/server.mjs');
const { saveStore } = await import('../src/accounts.mjs');
const protocol = loadProtocol();
let serial = 0, passed = 0;
const test = async (name, run) => { await run(); passed++; console.log('通过：' + name); };

function fixture() {
  const f = seasonalFixture();
  const file = path.join(dir, 'merchant-test-' + ++serial + '.json');
  const ledger = () => createUsageLedger('fixture', { file });
  const reports = [];
  const run = () => merchantActivity(f.client, f.config, {
    key: 'merchantTrade', label: '海商王', player: f.player, settings: () => f.settings,
    enabled: () => true, ledger: ledger(), report: entry => reports.push(entry),
  });
  return { ...f, ledger, file, reports, run };
}

const shareWrites = f => f.state.writes.filter(row => row.name === 'TradeCityReportRequest');
function shareFixture() {
  const f = fixture();
  f.settings.merchant.shareFirstReport = true;
  Object.assign(f.state.trade.player, { profit: 0, goods: [] });
  f.state.markets[10].isReport = false;
  return f;
}
const previewShare = f => readMerchantPreview(f.client, f.config, f.settings, f.ledger(), f.player, 60_000);

function closingVoyageFixture() {
  const f = fixture(), close = Date.UTC(2026,10,5,14)/1000;
  const at = close-70*60;
  f.client.serverClockOffsetMs = at*1000-Date.now();
  const now = () => Math.floor((Date.now()+f.client.serverClockOffsetMs)/1000);
  Object.assign(f.settings.merchant,{enabled:true, mode:'window', allowSpeed:true, speedDailyLimit:2, keepSpeed:1, eveningVoyage:true});
  const good=f.config.tables.TradeGoodsCfg.data.find(row=>row.goodsId===1001);
  const ship=f.config.tables.TradeShipCfg.data.find(row=>row.lv===1);
  f.state.trade.player.goods=[{pid:200,goodsId:1001,cityId:10,buyPrice:1,num:Math.min(100,Math.floor(ship.capacity/good.capacity))}];
  f.state.stock.海商王加速=3;
  const request=f.client.request;
  f.client.request=async (name,body,response,timeout,options)=>{
    if (!['TradeMoveRequest','TradeSpeedRequest'].includes(name)) return request(name,body,response,timeout,options);
    assert.equal(options.beforeSend(),true);
    protocol[name].decode(protocol[name].encode(body).finish());
    f.state.writes.push({name,body});
    const cargo=f.state.trade.cargo;
    if (name==='TradeMoveRequest') {
      Object.assign(cargo,{moveToCityId:body.mvToCityId,moveStartTime:now(),moveEndTime:now()+7200});
      return protocol.TradeMoveResponse.decode(protocol.TradeMoveResponse.encode({cargo}).finish());
    }
    f.state.stock.海商王加速-=body.useNum;
    cargo.moveEndTime=Math.max(now(),cargo.moveEndTime-body.useNum*1800);
    return protocol.TradeSpeedResponse.decode(protocol.TradeSpeedResponse.encode({moveEndTime:cargo.moveEndTime}).finish());
  };
  return {...f,close,now};
}

function localFallbackFixture() {
  const f = fixture();
  Object.assign(f.settings.merchant, { enabled: true, packing: 'optimized', allowSpeed: false });
  f.state.radar.radar = [
    { cityId: 10, specGoodsId: 1001, rareGoodsId: 0 },
    { cityId: 20, specGoodsId: 1002, rareGoodsId: 0 },
    { cityId: 30, specGoodsId: 1003, rareGoodsId: 1002 },
  ];
  const reference = f.config.tables.TradeGoodsCfg.data.find(good => good.goodsId === 1002).unitPrice;
  const offer = { goodsId: 1002, price: Math.floor(reference * 0.7), stock: 0 };
  f.state.markets[10].goods.push(offer);
  f.state.markets[30] = { specGoodsId: 1003, goods: [{ goodsId: 1002, price: offer.price + 10, stock: 0 }] };
  return { ...f, offer };
}

try {
  await test('到港共享跨港分开去重，未知共享同轮仍可成交', async () => {
    const f = fixture();
    f.settings.merchant.shareOnArrival = true;
    Object.assign(f.state.trade.player, { profit: 100, goods: [] });
    f.state.markets[10].isReport = false;
    const sendWatch = f.client.sendWatch;
    f.client.sendWatch = async (name, body, options) => {
      if (name !== 'TradeCityReportRequest') return sendWatch(name, body, options);
      assert.equal(options.beforeSend(), true);
      f.state.writes.push({ name, body });
      throw Error('共享回执丢失');
    };
    await f.run();
    assert.deepEqual(f.state.writes.map(row => row.name), ['TradeCityReportRequest', 'TradeBuyRequest']);
    await f.run();
    assert.equal(shareWrites(f).length, 1);
    f.client.sendWatch = sendWatch;
    Object.assign(f.state.trade.cargo, { cityId: 20, moveToCityId: 20, moveEndTime: f.now - 1 });
    f.state.markets[20].isReport = false;
    await f.run();
    assert.deepEqual(shareWrites(f).map(row => row.body.cityId), [10, 20]);
    assert.equal(Object.values(f.ledger().keyRecords()).filter(row => row.details?.kind === 'merchantArrivalReport').length, 2);
  });

  await test('首趟共享默认关闭，旧设置保留其他值，精细策略独立', async () => {
    const f = shareFixture();
    assert.equal(f.settings.merchant.enabled, false);
    delete f.settings.merchant.shareFirstReport;
    assert.equal(validateSettings(f.settings).merchant.shareFirstReport, false);
    assert.equal((await previewShare(f)).status.firstReport, '已关闭');
    await f.run();
    assert.equal(shareWrites(f).length, 0);
    assert.equal(f.state.writes[0]?.name, 'TradeBuyRequest');

    const enabled = shareFixture();
    const preview = await previewShare(enabled);
    assert.match(preview.status.firstReport, /可共享港口 10/);
    assert.equal(preview.actions[0]?.kind, 'merchantFirstReport');
    assert.deepEqual(enabled.ledger().keyRecords(), {});
    assert.deepEqual(enabled.state.writes, []);
    await enabled.run();
    assert.deepEqual(enabled.state.writes, [{ name: 'TradeCityReportRequest', body: { cityId: 10 } }]);
    assert.equal(enabled.state.markets[10].isReport, true);
    assert.equal(Object.values(enabled.ledger().keyRecords())[0].confirmed, true);
    assert.equal((await previewShare(enabled)).status.firstReport, '本期首趟商情已回读确认');
    await enabled.run();
    assert.equal(shareWrites(enabled).length, 1);
    assert.equal(enabled.state.writes.at(-1)?.name, 'TradeBuyRequest');
  });

  await test('已上报、无商情、首趟已离港或缺少船况时跳过共享', async () => {
    const cases = [
      [f => { f.state.markets[10].isReport = true; }, /当前港口已上报/],
      [f => { f.state.markets[10].rareGoodsId = 0; }, /没有可确认的紧缺货商情/],
      [f => { f.state.trade.cargo.moveStartTime = f.now - 7200; }, /首趟已出发/],
      [f => { f.state.trade.cargo.moveToCityId = 20; }, /首趟已出发/],
      [f => { delete f.state.trade.cargo.moveStartTime; f.client.request = async (name, body, ...args) => {
        if (name === 'TradeInfoRequest') return structuredClone(f.state.trade);
        return f.baseRequest(name, body, ...args);
      }; }, /等待确认首趟船况/],
      [f => { f.player.guildId = '0'; }, /没有可确认的联盟/],
      [f => { f.settings.schedule.merchantTrade = false; }, /等待开启自动走商/],
    ];
    for (const [prepare, reason] of cases) {
      const f = shareFixture();
      f.baseRequest = f.client.request;
      prepare(f);
      const preview = await previewShare(f);
      assert.match(preview.status.firstReport, reason);
      assert.ok(preview.actions.every(action => action.kind !== 'merchantFirstReport'));
      await f.run();
      assert.equal(shareWrites(f).length, 0);
    }
  });

  await test('未知上报跨重连保留，只有同港同轮商情回读确认，不挡买卖', async () => {
    const f = shareFixture();
    const base = f.client.sendWatch, normalRead = f.client.request;
    let sent = false;
    f.client.sendWatch = async (name, body, opts) => {
      const result = await base(name, body, opts);
      if (name === 'TradeCityReportRequest') sent = true;
      return result;
    };
    f.client.request = async (name, ...args) => {
      if (sent && name === 'TradeCityRequest') throw Object.assign(Error('模拟回读中断'), { notSent: true, request: name });
      return normalRead(name, ...args);
    };
    await f.run();
    assert.equal(shareWrites(f).length, 1);
    const before = f.ledger().keyRecords();
    const key = Object.keys(before)[0];
    assert.equal(before[key].confirmed, false);
    assert.equal(f.reports.at(-1).status, 'unknown');

    // 重建客户端和账本对象，模拟服务器仍未同步上报。
    const replacement = seasonalFixture();
    Object.assign(replacement.state.trade, structuredClone(f.state.trade));
    replacement.state.markets[10].isReport = false;
    const run = () => merchantActivity(replacement.client, replacement.config, {
      key: 'merchantTrade', label: '海商王', player: f.player, settings: () => f.settings,
      enabled: () => true, ledger: f.ledger(), report: entry => f.reports.push(entry),
    });
    await run();
    assert.equal(shareWrites(replacement).length, 0);
    assert.ok(replacement.state.writes.some(row => row.name === 'TradeBuyRequest'));
    assert.equal(f.ledger().keyRecords()[key].confirmed, false);

    replacement.state.markets[10].isReport = true;
    const pending = await readMerchantPreview(replacement.client, f.config, f.settings, f.ledger(), f.player, 60_000);
    assert.match(pending.status.firstReport, /等待结算/);
    assert.equal(f.ledger().keyRecords()[key].confirmed, false);
    await run();
    assert.equal(f.ledger().keyRecords()[key].confirmed, true);
    assert.equal(shareWrites(replacement).length, 0);
  });

  await test('同港已上报推送、换港或关闭开关会取消发送，服务端拒绝释放预留', async () => {
    for (const change of ['already', 'city', 'switch', 'rejected']) {
      const f = shareFixture();
      if (change === 'rejected') f.state.mode = 'reject';
      else {
        const send = f.client.sendWatch;
        f.client.sendWatch = async (name, body, options) => {
          if (change === 'already') f.client.emit('message', { name: 'SCTradeCityReport', body: { cityId: 10 } });
          if (change === 'city') f.client.emit('message', { name: 'SCTradeCargoMove', body: { cargo: { cityId: 20 } } });
          if (change === 'switch') f.settings.merchant.shareFirstReport = false;
          return send(name, body, options);
        };
      }
      await f.run();
      assert.equal(shareWrites(f).length, change === 'rejected' ? 1 : 0);
      assert.ok(Object.keys(f.ledger().keyRecords()).every(key => !key.startsWith('merchant-first-report:')));
      assert.equal(f.client.listenerCount('message'), 0);
    }
  });

  await test('目录和预览对零值、缺失与有效活动时间使用同一状态', async () => {
    const f = fixture();
    f.client.seriesSnapshotDay = Math.floor((f.now + 28800) / 86400);
    const cases = [
      { trade: { period: 0, startTime: 0, endTime: 0 }, phase: '未开放', note: '海商王当前未开放' },
      { trade: { period: 0, startTime: 0 }, phase: '待同步', note: '海商王活动状态待同步' },
      { trade: { period: 1001, startTime: 0, endTime: 0 }, phase: '待同步' },
      { trade: { period: 1001, startTime: f.now - 10, endTime: 0 }, phase: '待同步' },
      { trade: { period: 1001, startTime: f.now - 10, endTime: f.now - 20 }, phase: '待同步' },
      { trade: undefined, phase: '待同步' },
      { trade: null, phase: '未开放', note: '海商王当前未开放' },
      { trade: { period: 1001, startTime: f.now + 60, endTime: f.now + 120 }, phase: '即将开始', note: '海商王本期尚未开始' },
      { trade: { period: 1001, startTime: f.now - 120, endTime: f.now - 60 }, phase: '未开放', note: '海商王本期已结束' },
      { trade: { period: 0, startTime: f.now - 60, endTime: f.now + 60 }, phase: '进行中', note: '海商王期次待同步' },
      { trade: f.window, phase: '进行中', active: true },
    ];
    for (const { trade, phase, note, active = false } of cases) {
      f.client.tradeWindow = trade;
      const readCount = f.state.reads.length;
      const directory = buildActivityDirectory(f.client, { now: f.now, merchantUnlocked: true });
      const preview = await readMerchantPreview(f.client, f.config, f.settings, f.ledger(), f.player);
      assert.equal(directory['merchant-week'].status, phase);
      assert.equal(preview.status.phase, phase);
      assert.equal(preview.status.active, active);
      if (phase === '待同步') assert.equal(preview.status.event, null);
      if (preview.status.event && !trade.period) assert.equal(preview.status.event.period, null);
      if (note) assert.deepEqual(preview.notes, [note]);
      if (!active) {
        assert.equal(f.state.reads.length, readCount);
        assert.deepEqual(preview.actions, []);
      }
    }
    assert.equal(f.state.writes.length, 0);
    assert.deepEqual(f.ledger().merchantJournal(), []);
  });

  await test('出售回包丢失跨轮补记一次，无商情按实际利润卖，回放不将估算算作成交', async () => {
    const f = fixture();
    await f.run();
    await f.run();
    Object.assign(f.state.trade.cargo, { cityId: 20, moveToCityId: 0, moveEndTime: 0 });
    f.state.radar.radar = [];
    f.state.mode = 'lostAfterApply';
    await f.run();
    const before = readMerchantHistory(f.config, f.ledger(), { event: f.window });
    assert.equal(before.summary.unknownActions, 1);
    assert.equal(before.summary.realizedProfit, 0);
    f.state.mode = '';
    await f.run();
    const history = readMerchantHistory(f.config, f.ledger(), { event: f.window, replay: true, settings: f.settings });
    assert.equal(history.summary.unknownActions, 0);
    assert.equal(history.summary.buys, 1);
    assert.equal(history.summary.sells, 1);
    assert.equal(history.summary.realizedProfit, f.state.trade.player.profit - 6000);
    assert.equal(history.recent.find(row => row.request === 'TradeSellRequest').pid, 100);
    assert.equal(f.state.writes.filter(row => row.name === 'TradeSellRequest').length, 1);
    assert.equal(history.replay.variants.length, 2);
    assert(history.replay.variants.every(row => row.fullStrategyRealizedProfit === null));
    assert.equal(history.replay.variants[0].verifiedRealizedProfit, history.summary.realizedProfit);
    assert.equal(createUsageLedger('other', { file: f.file }).merchantJournal().length, 0);
  });

  await test('特产按本港实价采购，确认异港报缺，按到港实价卖出后续接', async () => {
    const f = fixture();
    Object.assign(f.settings.merchant, { enabled: true, packing: 'optimized', allowSpeed: false });
    const specialty = f.state.markets[10].specGoodsId;
    const goods = f.config.tables.TradeGoodsCfg.data.find(row => row.goodsId === specialty);
    const buyPrice = Math.floor(goods.unitPrice * 0.9);
    f.state.markets[10].goods[0].price = buyPrice;
    f.state.markets[10].goods.push({ goodsId: 1002, price: 1, stock: 0 });
    const origin = f.state.radar.radar.find(row => row.cityId === 10);
    const destination = f.state.radar.radar.find(row => row.cityId === 20);
    origin.rareGoodsId = 0;
    destination.rareGoodsId = 1003;
    await f.run();
    assert.deepEqual(f.state.writes, []);
    origin.rareGoodsId = 1002;
    destination.rareGoodsId = specialty;

    f.settings.merchant.minDiscountPercent = 11;
    assert.match((await previewShare(f)).notes.join(' '), /最低采购折价/);
    f.settings.merchant.minDiscountPercent = 0;
    const { actions: [plan] } = await previewShare(f);
    assert.equal(plan.kind, 'buy');
    assert.equal(plan.goodsId, specialty);
    assert.equal(plan.price, buyPrice);
    assert.equal(plan.destination, 20);
    assert.deepEqual(f.state.writes, []);
    await f.run();
    await f.run();
    assert.deepEqual(f.state.writes.map(row => row.name), ['TradeBuyRequest', 'TradeMoveRequest']);
    assert.equal(f.state.writes[1].body.mvToCityId, 20);

    f.client.serverClockOffsetMs += 120 * 60 * 1000;
    Object.assign(f.state.trade.cargo, { cityId: 20, moveToCityId: 0, moveEndTime: 0 });
    const resale = f.state.markets[20].goods.find(row => row.goodsId === specialty);
    resale.price = buyPrice;
    await f.run();
    assert.equal(f.state.writes.length, 2);
    resale.price = buyPrice + 10;
    await f.run();
    assert.equal(f.state.writes[2].name, 'TradeSellRequest');
    assert.equal(f.state.trade.player.goods.length, 0);

    f.state.markets[20].specGoodsId = 1002;
    f.state.markets[20].goods.push({ goodsId: 1002, price: 10, stock: 0 });
    await f.run();
    assert.equal(f.state.writes[3].name, 'TradeBuyRequest');
    assert.equal(f.state.writes[3].body.goodsId, 1002);
  });

  await test('先买本港折扣备选，采购回执丢失时先核实货舱，确认后才发船', async () => {
    const f = localFallbackFixture();
    const { actions: [plan] } = await previewShare(f);
    assert.equal(plan.kind, 'buy');
    assert.equal(plan.city, 10);
    assert.equal(plan.goodsId, 1002);
    assert.equal(plan.destination, 30);
    assert.equal(plan.price, f.offer.price);
    assert.deepEqual(f.state.writes, []);
    f.state.mode = 'lostAfterApply';
    await f.run();
    assert.deepEqual(f.state.writes.map(row => row.name), ['TradeBuyRequest']);
    assert.equal(Object.values(f.ledger().keyRecords()).find(row => row.details.expected?.request === 'TradeBuyRequest').confirmed, false);
    f.state.mode = '';
    await f.run();
    assert.equal(f.state.writes.length, 1, '先核实上一笔采购，不在同轮发船');
    assert.equal(Object.values(f.ledger().keyRecords()).find(row => row.details.expected?.request === 'TradeBuyRequest').confirmed, true);
    f.state.onWrite = name => {
      if (name === 'TradeMove') assert.equal(f.state.trade.player.goods[0].goodsId, 1002);
    };
    await f.run();
    assert.deepEqual(f.state.writes[1], { name: 'TradeMoveRequest', body: { cityId: 10, mvToCityId: 30 } });

    f.client.serverClockOffsetMs += 120 * 60 * 1000;
    Object.assign(f.state.trade.cargo, { cityId: 30, moveToCityId: 0, moveEndTime: 0 });
    await f.run();
    assert.equal(f.state.writes[2].name, 'TradeSellRequest');
    assert.equal(f.state.trade.player.goods.length, 0);
  });

  await test('开市首轮特产备货预览与实读执行一致，保留首趟等待并按到港实价出售', async () => {
    const f = fixture();
    const time = merchantTiming(f.config, f.window, f.now).tradeStartTime + 3;
    f.client.serverClockOffsetMs = time * 1000 - Date.now();
    const specialty = f.state.markets[10].specGoodsId;
    const goods = f.config.tables.TradeGoodsCfg.data.find(row => row.goodsId === specialty);
    const buyPrice = Math.floor(goods.unitPrice * 0.9);
    Object.assign(f.state.markets[10].goods[0], { price:buyPrice, stock:0 });
    for (const port of f.state.radar.radar) port.rareGoodsId = 0;
    Object.assign(f.settings.merchant, { enabled:true, packing:'optimized', mode:'stable', allowSpeed:false,
      firstTrip:'report' });
    assert.deepEqual((await previewShare(f)).actions, []);
    await f.run();
    assert.deepEqual(f.state.writes, [], '等待有效商情时不直接买入');
    Object.assign(f.settings.merchant, { firstTrip:'delay', firstWaitMinutes:15 });
    await f.run();
    assert.deepEqual((await previewShare(f)).actions, []);
    assert.deepEqual(f.state.writes, [], '延时首趟不能提前买入');

    f.settings.merchant.firstTrip = 'immediate';
    const { actions:[purchase] } = await previewShare(f);
    assert.deepEqual([purchase.kind,purchase.openingSpecialty,purchase.destination,purchase.referencePrice,purchase.discountedPrice],
      ['buy',true,20,goods.unitPrice,buyPrice]);
    await f.run();
    assert.deepEqual(f.state.writes.map(row => row.name), ['TradeBuyRequest']);

    const { actions:[depart] } = await previewShare(f);
    assert.deepEqual([depart.kind,depart.openingSpecialty,depart.destination], ['move',true,20]);
    f.state.onWrite = name => { if (name === 'TradeMove') assert.equal(f.state.trade.player.goods[0]?.goodsId,specialty); };
    await f.run();
    assert.deepEqual(f.state.writes.map(row => row.name), ['TradeBuyRequest','TradeMoveRequest']);
    const cargo = f.state.trade.cargo;
    f.client.serverClockOffsetMs = (cargo.moveEndTime + 1) * 1000 - Date.now();
    Object.assign(cargo,{cityId:20,moveToCityId:0,moveEndTime:0});
    const resale=f.state.markets[20].goods.find(row => row.goodsId === specialty);
    resale.price=buyPrice;
    await f.run();
    assert.equal(f.state.writes.length,2,'到港平价时不出售');
    resale.price=buyPrice+1;
    await f.run();
    assert.equal(f.state.writes.at(-1).name,'TradeSellRequest');
  });

  await test('采购前复核备选商品的报缺港，商情撤下或更换时本轮不发送', async () => {
    for (const replacement of [false, true]) {
      const f = localFallbackFixture();
      let reads = 0;
      f.state.onRead = name => {
        if (name !== 'TradeGuildRadar' || ++reads !== 2) return;
        f.state.radar.radar[2].rareGoodsId = 0;
        if (replacement) f.state.radar.radar.push({ cityId: 40, specGoodsId: 1004, rareGoodsId: 1002 });
      };
      await f.run();
      assert.equal(reads, 2);
      assert.deepEqual(f.state.writes, []);
      assert.match(f.reports.at(-1).reason, /目的港已变化/);
    }
  });

  function emptyRelocationFixture() {
    const f = fixture(), at = f.now + 15*60;
    const [local,supply,other] = [1001,1002,1003].map(id=>f.config.tables.TradeGoodsCfg.data.find(good=>good.goodsId===id));
    const setTime = at => { f.client.serverClockOffsetMs = at*1000-Date.now(); };
    setTime(at);
    Object.assign(f.settings.merchant,MERCHANT_PRESETS[2].rules,{shareOnArrival:false,upgrade:false,speedUpIntelPorts:0});
    f.state.stock.海商王加速=25;
    f.state.markets[10] = {...f.state.markets[10],specGoodsId:local.goodsId,rareGoodsId:0,
      goods:[{goodsId:local.goodsId,price:local.unitPrice,stock:local.maxCount}]};
    f.state.markets[20] = {...f.state.markets[20],specGoodsId:supply.goodsId,rareGoodsId:local.goodsId,
      goods:[{goodsId:supply.goodsId,price:1,stock:0}]};
    f.state.radar.radar = [
      {cityId:10,specGoodsId:local.goodsId,rareGoodsId:0},
      {cityId:20,specGoodsId:supply.goodsId,rareGoodsId:local.goodsId},
      {cityId:30,specGoodsId:other.goodsId,rareGoodsId:supply.goodsId},
    ];
    const seed = (cityId,market,time) => assert.equal(recordMerchantSnapshot(f.ledger(),{
      event:f.window,state:{...f.state.trade,cargo:{cityId,cargoLv:1,moveEndTime:0,moveToCityId:0}},
      market,radar:f.state.radar,time,settings:f.settings,config:f.config,
    }).recorded,true);
    const request=f.client.request;
    f.client.request=(name,body,response,timeout,options)=>{
      options?.beforeSend?.();
      return request(name,body,response,timeout,options);
    };
    seed(20,f.state.markets[20],at-7200-45);
    return {...f,at,setTime,seed,local,supply,other};
  }

  await test('有限换港的只读预览与 SQLite 防重续接一致，航行不用针、到港不继续空驶', async () => {
    const f = emptyRelocationFixture();
    const seedLedger=f.ledger();
    seedLedger.confirm(seedLedger.reserve({},{},{},{uniqueKey:'relocation-test-seed'}));
    prepareUsageLedgerSQLite(f.file);
    activateUsageLedgerSQLite(f.file);
    try {
      const {actions:[plan]} = await previewShare(f);
      assert.deepEqual([plan.kind,plan.city,plan.destination,plan.emptyRelocation,plan.costs],['move',10,20,true,[]]);
      assert.deepEqual(f.state.writes,[]);
      assert.deepEqual(f.state.reads.filter(name=>name==='TradeCityRequest'),['TradeCityRequest']);
      f.state.mode='lostAfterApply';
      await f.run();
      const move = () => Object.values(f.ledger().keyRecords()).find(row=>row.details?.expected?.emptyRelocation);
      assert.deepEqual(f.state.writes,[{name:'TradeMoveRequest',body:{cityId:10,mvToCityId:20}}]);
      assert.equal(move().confirmed,false);
      f.state.mode='';
      await f.run();
      assert.equal(move().confirmed,true);
      await f.run();
      assert.equal(f.state.writes.length,1,'只确认原回包，不重发或花指针');
      assert.equal(f.state.stock.海商王加速,25);
      assert.equal(readMerchantHistory(f.config,f.ledger(),{event:f.window}).recent[0].goods,'空载换港');
      assert.match((await previewShare(f)).status.evaluation.text,/空船换港自然航行/);

      const arrived = f.at+7200+1;
      f.setTime(arrived);
      Object.assign(f.state.trade.cargo,{cityId:20,moveToCityId:0,moveEndTime:0});
      f.state.markets[20].goods[0].stock=f.supply.maxCount;
      f.state.radar.radar[0].rareGoodsId=f.other.goodsId;
      f.seed(30,{specGoodsId:f.other.goodsId,goods:[{goodsId:f.other.goodsId,price:1,stock:0}]},arrived-7200-45);
      assert.match((await previewShare(f)).notes.join(' '),/不连续空驶/);
      await f.run();
      assert.equal(f.state.writes.length,1);
      f.state.markets[20].goods[0].stock=0;
      await f.run();
      await f.run();
      assert.deepEqual(f.state.writes.map(row=>row.name),['TradeMoveRequest','TradeBuyRequest','TradeMoveRequest']);
      assert.equal(f.state.writes[2].body.mvToCityId,30);
    } finally { closeSQLiteUsageStorage(f.file); }
  });

  await test('本港普通货优先，空船换港发包前重核货源列表和本港库存', async () => {
    for (const openReplacement of [false,true]) {
      const f = emptyRelocationFixture();
      if (openReplacement) f.settings.merchant.packing='optimized';
      let radarReads = 0, marketReads = 0;
      f.state.onRead = name => {
        if (name === 'TradeCity' && ++marketReads === 2 && openReplacement)
          f.state.markets[10].goods.push({goodsId:f.supply.goodsId,price:1,stock:0});
        if (name === 'TradeGuildRadar' && ++radarReads === 2 && !openReplacement)
          f.state.radar.radar=f.state.radar.radar.filter(row=>row.cityId!==20);
      };
      await f.run();
      assert.deepEqual([marketReads,radarReads],[2,2]);
      assert.deepEqual(f.state.writes,[]);
      assert.match(f.reports.at(-1).reason,/目的港已变化/);
      if (openReplacement) {
        assert.deepEqual((await previewShare(f)).actions.map(plan=>[plan.kind,plan.goodsId]),[['buy',f.supply.goodsId]]);
        await f.run();
        assert.deepEqual(f.state.writes.map(row=>row.name),['TradeBuyRequest']);
      }
    }
  });

  await test('特产走商的加速按航程核实，受原指针开关和日限约束', async () => {
    const f = fixture();
    const timing = Date.UTC(2026, 10, 5, 13, 15) / 1000;
    f.client.serverClockOffsetMs += (timing - f.now) * 1000;
    Object.assign(f.settings.merchant, { enabled: true, packing: 'optimized', mode: 'window', allowSpeed: false, speedDailyLimit: 3, keepSpeed: 1 });
    Object.assign(f.state.trade.cargo, { moveToCityId: 20, moveEndTime: timing + 4500, moveStartTime: timing - 2700 });
    f.state.trade.player.goods = [{ pid: 201, goodsId: 1001, cityId: 10, buyPrice: 10, num: 100 }];
    f.state.stock.海商王加速 = 4;
    const request = f.client.request;
    f.client.request = async (name, body, response, timeout, options) => {
      if (name !== 'TradeSpeedRequest') return request(name, body, response);
      assert.equal(options.beforeSend(), true);
      protocol[name].decode(protocol[name].encode(body).finish());
      f.state.writes.push({ name, body });
      f.state.stock.海商王加速 -= body.useNum;
      f.state.trade.cargo.moveEndTime -= body.useNum * 1800;
      return { moveEndTime: f.state.trade.cargo.moveEndTime };
    };
    await f.run();
    assert.equal(f.state.writes.length, 0);
    f.settings.merchant.allowSpeed = true;
    await f.run();
    assert.equal(f.state.writes[0]?.name, 'TradeSpeedRequest');
    const spent = f.state.writes[0].body.useNum;
    assert(spent > 0 && spent <= 3);
    assert.equal(f.ledger().confirmedCounters().merchantSpeedUsed, spent);
    assert.equal(readMerchantHistory(f.config, f.ledger(), { event: f.window }).summary.pointerUsed, spent);
  });

  await test('旧装货设置按两项归并，读取和导入保留其他字段', () => {
    const id='merchant-old-packing', key=accountKey(id);
    for (const version of [1,51]) for (const packing of ['single','reference','optimized','wholeCargo']) {
      const source=validateSettings(defaultSettings());
      Object.assign(source.merchant,{enabled:true,packing,allowSpeed:true,speedDailyLimit:15,targetLevel:4,dailyDiamondBudget:970});
      const expected={...source.merchant,packing:packing==='optimized'?'optimized':'wholeCargo'};
      const file=path.join(dir,`merchant-settings-${version}-${packing}.json`);
      const document=JSON.stringify({version,accounts:{[key]:{revision:7,settings:source}}});
      fs.writeFileSync(file,document);
      const loaded=loadAutomationSettings(id,{file});
      assert.equal(loaded.revision,7);
      assert.deepEqual(loaded.settings.merchant,expected);
      assert.equal(fs.readFileSync(file,'utf8'),document);
      const imported=importAutomationSettings({format:'crazywaterword-automation',version,settings:source});
      assert.deepEqual(imported.merchant,expected);
      assert.deepEqual(exportAutomationSettings(imported).settings.merchant,expected);
    }
    assert.throws(()=>validateSettings({merchant:{packing:'unknown'}},{partial:true}),error=>!!error.fields?.['merchant.packing']);
  });

  await test('旧两项和默认规则都用整船收益，按紧缺走商按实际报缺出计划', async () => {
    for (const [packing,enabled] of [['single',true],['reference',true],['wholeCargo',false],['optimized',true]]) {
      const f=fixture();
      Object.assign(f.settings.merchant,{packing,enabled,allowSpeed:false});
      const rows=f.config.tables.TradeGoodsCfg.data;
      const offers=[1001,1006].map(id=>rows.find(row=>row.goodsId===id)).map(good=>({goodsId:good.goodsId,price:15,stock:good.maxCount-1}));
      f.state.markets[10].goods=offers;
      const before=f.ledger().keyRecords();
      const {status,actions:[planned]}=await previewShare(f);
      assert.equal(status.comparison.find(row=>row.current)?.name,packing==='optimized'?'按紧缺走商':'整船收益');
      assert.equal(planned?.kind,'buy');
      if (packing==='optimized') assert.equal(planned.goodsId,1001);
      else assert.equal(planned.purchases.length,2);
      assert.deepEqual(f.state.writes,[]);
      assert.deepEqual(f.ledger().keyRecords(),before);
      await f.run();
      assert.deepEqual(f.state.writes,[{name:'TradeBuyRequest',body:{cityId:10,goodsId:planned.goodsId,buyNum:planned.count}}]);
    }
  });

  await test('整船配货在没有紧缺商品时比较多种货，预览与挂机采购一致', async () => {
    const f = fixture();
    Object.assign(f.settings.merchant, { enabled: true, packing: 'wholeCargo', allowSpeed: false });
    const [first, second] = f.config.tables.TradeGoodsCfg.data.filter(row =>
      row.goodsId !== 1002 && row.unitPrice > 1 && row.maxCount > 1);
    const offers = [first, second].map(row => ({ goodsId: row.goodsId,
      price: Math.floor(row.unitPrice / 4), stock: row.maxCount - 1 }));
    const basePort = f.state.radar.radar[0], target = f.state.radar.radar[1];
    basePort.rareGoodsId = target.rareGoodsId = 0;
    f.state.markets[10].goods = offers;
    const before = f.ledger().keyRecords();
    const { actions: [planned], status } = await previewShare(f);
    assert.equal(planned.kind, 'buy');
    assert.equal(planned.destination, 20);
    assert.equal(planned.purchases.length, 2);
    assert.deepEqual(planned.costs, [{ id: '商会币', num: planned.count * planned.price }]);
    assert.equal(status.state.occupied,0);
    assert.equal(status.state.capacity,f.config.tables.TradeShipCfg.data.find(row => row.lv === f.state.trade.cargo.cargoLv).capacity);
    assert.equal(status.comparison[1].current,true);
    assert.match(status.comparison[2].name,/满舱双向/);
    assert.match(status.comparison[2].plan,/互为紧缺/);
    assert.equal(status.comparison[1].packing.batches,2);
    assert.deepEqual(f.state.writes, []);
    assert.deepEqual(f.ledger().keyRecords(), before);
    await f.run();
    assert.deepEqual(f.state.writes, [{ name: 'TradeBuyRequest',
      body: { cityId: 10, goodsId: planned.goodsId, buyNum: planned.count } }]);
  });

  await test('同盟抢先需要严格早于同港船，预览和挂机共用指针额度', async () => {
    const f = fixture();
    Object.assign(f.settings.merchant, { enabled: true, packing: 'wholeCargo', mode: 'race',
      allowSpeed: true, speedDailyLimit: 1, keepSpeed: 1 });
    Object.assign(f.state.trade.cargo, { moveToCityId: 20, moveEndTime: f.now + 4000, moveStartTime: f.now - 2200 });
    f.state.trade.player.goods = [{ pid: 201, goodsId: 1001, cityId: 10, buyPrice: 10, num: 100 }];
    f.state.trade.worldCargo = [{ playerId: '9007199254741002', guildIdx: 1,
      cargo: { cityId: 30, moveToCityId: 20, moveStartTime: f.now - 2500, moveEndTime: f.now + 2200 } }];
    f.state.stock.海商王加速 = 4;
    const request = f.client.request;
    f.client.request = async (name, body, response, timeout, options) => {
      if (name !== 'TradeSpeedRequest') return request(name, body, response);
      assert.equal(options.beforeSend(), true);
      f.state.writes.push({ name, body });
      f.state.stock.海商王加速 -= body.useNum;
      f.state.trade.cargo.moveEndTime -= body.useNum * 1800;
      return { moveEndTime: f.state.trade.cargo.moveEndTime };
    };
    assert.deepEqual((await previewShare(f)).actions, []);
    await f.run();
    assert.deepEqual(f.state.writes, []);
    f.settings.merchant.speedDailyLimit = 3;
    const { actions: [planned] } = await previewShare(f);
    assert.match(planned.label, /比最早同港同盟船提前/);
    assert.deepEqual(planned.costs, [{ id: '海商王加速', num: 2 }]);
    assert.deepEqual(f.state.writes, []);
    await f.run();
    assert.deepEqual(f.state.writes, [{ name: 'TradeSpeedRequest', body: { useNum: 2 } }]);
    assert.equal(f.ledger().confirmedCounters().merchantSpeedUsed, 2);
    assert.deepEqual((await previewShare(f)).actions, []);
  });

  await test('期末加速只计自然到港后卖不掉的批次收益', () => {
    const { now, window: event } = fixture();
    const config = { tables: {
      ActivityTradeCfg: { data: [
        { key: '海商王贸易时间', value: '10-22' }, { key: '海商王行驶时间', value: '120' },
        { key: '海商王加速时长', value: '30' }, { key: '海商王刷新时间', value: '20' },
      ] },
      TradeGoodsCfg: { data: [{ goodsId: 1, capacity: 1, unitPrice: 50 }, { goodsId: 2, capacity: 1, unitPrice: 22 }] },
      TradeShipCfg: { data: [{ lv: 1, capacity: 1000, profitMargin: 0 }] },
    } };
    const deadline = now + 10 * 3600, time = deadline - 1000;
    const state = { period: event.period, cargo: { cityId: 10, moveToCityId: 20, cargoLv: 1,
      moveStartTime: time - 5500, moveEndTime: deadline - 90 },
    player: { goods: [{ pid: 1, cityId: 10, goodsId: 1, buyPrice: 10, num: 100 },
      { pid: 2, cityId: 10, goodsId: 2, buyPrice: 20, num: 50 }] } };
    const radar = { radar: [{ cityId: 20, specGoodsId: 3 }] }, stock = new Map([['海商王加速', 2]]);
    const settings = { autoSpeedUp: true, speedUpMode:'deadline', estimateDiscountPercent: 0, speedUpMinProfit: 101 };
    assert.equal(planMerchantSpeed(config,event,state,radar,stock,settings,time).kind, 'wait');
    settings.speedUpMinProfit = 100;
    const action = planMerchantSpeed(config,event,state,radar,stock,settings,time);
    assert.equal(action.useNum, 1);
    assert.equal(action.estimatedIncrementalProfit, 100);
  });

  await test('最后一船等余针足够一次到港，按实际收盘预留全部可售批次时间', () => {
    const close=Date.UTC(2026,10,23,14)/1000;
    const event={period:1,startTime:close-86400,endTime:close+3600};
    const config={tables:{
      ActivityTradeCfg:{data:[{key:'海商王贸易时间',value:'10-22'},{key:'海商王行驶时间',value:'120'},
        {key:'海商王加速时长',value:'30'}]},
      TradeGoodsCfg:{data:[{goodsId:1,capacity:1,unitPrice:50},{goodsId:2,capacity:1,unitPrice:60}]},
      TradeShipCfg:{data:[{lv:1,capacity:100,profitMargin:0}]},
    }};
    const state={period:1,cargo:{cityId:10,moveToCityId:20,cargoLv:1,moveStartTime:close-7200,moveEndTime:close-30},
      player:{goods:[{pid:1,cityId:10,goodsId:1,buyPrice:10,num:2},{pid:2,cityId:10,goodsId:2,buyPrice:10,num:2}]}};
    const radar={radar:[{cityId:20,specGoodsId:3}]},stock=new Map([['海商王加速',2]]);
    const settings={autoSpeedUp:true,speedUpMode:'finalCargo',keepPointers:1};
    const at=close-30-1800, plan=(time,options={})=>planMerchantSpeed(config,event,state,radar,stock,settings,time,{dailyRemaining:1,...options});
    assert.deepEqual([plan(at-700).kind,plan(at-700).nextCheckAt],['wait',at]);
    const action=plan(at);
    assert.equal(action.expected.accelerationReason,'finalCargo');
    assert.deepEqual([action.useNum,action.afterEndTime,action.saleCount], [1,at,2]);
    assert.equal(action.deadline,close,'结算结束时间不能代替实际贸易收盘');
    assert.equal(plan(at,{dailyRemaining:0}).kind,'wait');
    assert.equal(planMerchantSpeed(config,{...event,endTime:close+86400},state,radar,stock,settings,at).kind,'none');
    state.cargo.moveEndTime=close-180;
    assert.equal(plan(at).kind,'none','自然到港能完成成交时留针');
  });

  await test('收市共用逻辑不等同盟竞争，只消耗能赶上成交的最少指针', () => {
    const close=Date.UTC(2026,10,23,14)/1000, time=close-1200;
    const event={period:1,startTime:close-86400,endTime:close+86400*2};
    const config={tables:{
      ActivityTradeCfg:{data:[{key:'海商王贸易时间',value:'10-22'},{key:'海商王行驶时间',value:'120'},
        {key:'海商王加速时长',value:'30'},{key:'海商王刷新时间',value:'10,16,20'}]},
      TradeGoodsCfg:{data:[{goodsId:1,capacity:1,unitPrice:150}]},TradeShipCfg:{data:[{lv:1,capacity:100,profitMargin:0}]},
    }};
    const state={period:1,cargo:{cityId:10,moveToCityId:20,cargoLv:1,moveStartTime:close-5400,moveEndTime:close+30},
      player:{goods:[{pid:1,cityId:10,goodsId:1,buyPrice:10,num:20}]}};
    const radar={radar:[{cityId:20,specGoodsId:3,rareGoodsId:1}]},stock=new Map([['海商王加速',4]]);
    const settings={autoSpeedUp:true,speedUpMode:'race',keepPointers:1,speedUpMinProfit:10};
    const plan=()=>planMerchantSpeed(config,event,state,radar,stock,settings,time,{dailyClose:true,dailyRemaining:3});
    assert.equal(plan().expected.accelerationReason,'daily-close');
    assert.equal(plan().useNum,1);
    state.cargo.moveEndTime=close-180;
    assert.equal(plan().kind,'none');
  });

  await test('有效紧缺港去重计入用针门槛，门槛不足时自然走商照常', async () => {
    const f=fixture(), release=Date.UTC(2026,10,5,7)/1000;
    const radar={radar:[{cityId:10,rareGoodsId:1001},{cityId:10,rareGoodsId:1001},{cityId:20,rareGoodsId:0}]};
    const held=merchantPointerIntel(f.config,f.window,radar,release-1,3);
    assert.deepEqual([held.known,held.required,held.releaseAt],[1,2,release]);
    assert.match(held.reason,/已知紧缺港 1\/2.*15:00/);
    assert.equal(merchantPointerIntel(f.config,f.window,radar,release,3).reason,'');
    assert.equal(merchantPointerIntel(f.config,f.window,radar,release-1,0),null);
    f.state.radar=radar;
    Object.assign(f.settings.merchant,{enabled:true,mode:'window',allowSpeed:true,speedDailyLimit:4,speedUpIntelPorts:2});
    Object.assign(f.state.trade.cargo,{moveToCityId:20,moveStartTime:f.now-3600,moveEndTime:f.now+3600});
    await f.run();
    assert.deepEqual(f.state.writes,[]);
    assert.match(f.reports.at(-1).reason,/已知紧缺港 1\/2/);
    Object.assign(f.state.trade.cargo,{moveToCityId:0,moveEndTime:0});
    await f.run();
    assert.equal(f.state.writes[0]?.name,'TradeBuyRequest');
  });

  await test('收盘前已载货航次只读预览和出航一致，重新读取账本后按实况用针并成交', async () => {
    const f=closingVoyageFixture();
    const before=f.ledger().keyRecords();
    const preview=await previewShare(f);
    assert.deepEqual(f.ledger().keyRecords(),before);
    assert.deepEqual(f.state.writes,[]);
    assert.deepEqual([preview.actions[0]?.kind,preview.actions[0]?.destination,preview.status.closing?.pointers,preview.status.closing?.batches],['move',20,2,1]);
    assert(preview.status.closing.arrival<f.close);
    await f.run();
    assert.deepEqual(f.state.writes.map(row=>row.name),['TradeMoveRequest']);
    assert.equal(f.ledger().confirmedCounters().merchantSpeedUsed,undefined);
    assert.equal(readMerchantHistory(f.config,f.ledger(),{event:f.window}).recent[0].request,'TradeMoveRequest');
    f.client.serverClockOffsetMs+=60000;
    assert.equal((await previewShare(f)).status.closing?.pointers,2);
    await f.run();
    assert.deepEqual(f.state.writes.at(-1),{name:'TradeSpeedRequest',body:{useNum:2}});
    assert.equal(f.state.stock.海商王加速,1);
    assert.equal(f.ledger().confirmedCounters().merchantSpeedUsed,2);
    const cargo=f.state.trade.cargo;
    f.client.serverClockOffsetMs+=(cargo.moveEndTime-f.now()+1)*1000;
    Object.assign(cargo,{cityId:20,moveToCityId:0});
    await f.run();
    assert.deepEqual(f.state.writes.map(row=>row.name),['TradeMoveRequest','TradeSpeedRequest','TradeSellRequest']);
    assert.deepEqual(f.state.trade.player.goods,[]);
  });

  await test('收盘航次在库存不足、本港可卖、末日或途中撤销规则时沿用原有保护', async () => {
    for (const scenario of ['reserve','local-sale','last-day','disable','stock-change']) {
      const f=closingVoyageFixture();
      if (scenario==='reserve') f.settings.merchant.keepSpeed=2;
      if (scenario==='local-sale') f.state.trade.player.goods[0].cityId=20;
      if (scenario==='last-day') f.client.tradeWindow.endTime=f.close+3600;
      await f.run();
      if (scenario==='local-sale') { assert.equal(f.state.writes[0]?.name,'TradeSellRequest'); continue; }
      if (scenario==='reserve' || scenario==='last-day') { assert.deepEqual(f.state.writes,[]); continue; }
      assert.deepEqual(f.state.writes.map(row=>row.name),['TradeMoveRequest']);
      if (scenario==='disable') f.settings.merchant.eveningVoyage=false;
      else f.state.stock.海商王加速=1;
      f.client.serverClockOffsetMs+=60000;
      await f.run();
      assert.deepEqual(f.state.writes.map(row=>row.name),['TradeMoveRequest']);
      assert.equal(f.ledger().confirmedCounters().merchantSpeedUsed,undefined);
    }
  });

  await test('升船回本评估只使用同港有效报价，样本缺失不建议消费', () => {
    const f = fixture();
    const cfg = f.config.tables.TradeShipCfg.data;
    const old = cfg.find(ship => ship.lv === 1), next = cfg.find(ship => ship.lv === 2);
    assert(next.capacity > old.capacity);
    f.state.trade.player.profit = next.upMoney + 1;
    f.state.trade.player.coins = 500000;
    const market = { ...f.state.markets[10], cityId: 10, observedAt: f.now };
    const settings = { upgradeMaxLevel: 2, upgradeCoinValuePerDiamond: 1, upgradeMinReturnPercent: 100 };
    const result = evaluateMerchantUpgrade(f.config, f.window, f.state.trade, market, f.state.radar, f.now, { settings, actionSeconds: 60 });
    assert.equal(result.kind, 'upgrade', result.reason);
    assert(result.incrementalProfit > 0 && result.remainingRounds > 0);
    assert.equal(evaluateMerchantUpgrade(f.config, f.window, f.state.trade, { ...market, observedAt: f.now - 360 },
      f.state.radar, f.now, { settings }).kind, 'skip');
  });

  await test('两种优化配货共用旧到港窗口，预览与挂机用相同数量的指针', async () => {
    const at = Date.UTC(2026,10,5,5,40)/1000, naturalArrival = at + 80*60;
    for (const packing of ['optimized','wholeCargo']) {
      const f=closingVoyageFixture();
      f.client.serverClockOffsetMs=at*1000-Date.now();
      f.state.stock.海商王加速=12;
      Object.assign(f.state.trade.cargo,{moveStartTime:at-40*60,moveEndTime:naturalArrival,moveToCityId:20});
      Object.assign(f.settings.merchant,{packing,mode:'window',arrivalWindowMinutes:60,
        speedDailyLimit:4,keepSpeed:1,eveningVoyage:false});
      assert.deepEqual((await previewShare(f)).actions,[]);
      f.settings.merchant.arrivalWindowMinutes=15;
      const view = await previewShare(f);
      assert.deepEqual(view.actions[0]?.costs,[{id:'海商王加速',num:2}]);
      assert.match(view.actions[0].label,/14:15/);
      f.settings.merchant.mode='before';
      assert.deepEqual((await previewShare(f)).actions[0]?.costs,[{id:'海商王加速',num:3}]);
      f.settings.merchant.mode='window';
      await f.run();
      assert.deepEqual(f.state.writes,[{name:'TradeSpeedRequest',body:{useNum:2}}]);
    }
  });

  await test('各方案的收市接续遵守用针范围，正常航行和非末日预览都不提早用针', async () => {
    for (const mode of ['stable','finalCargo','full']) {
      const f=closingVoyageFixture(), at=f.close-12*60;
      f.client.serverClockOffsetMs=at*1000-Date.now();
      Object.assign(f.state.trade.cargo,{moveStartTime:at-60*60,moveEndTime:at+20*60,moveToCityId:20});
      Object.assign(f.settings.merchant,{mode,packing:'optimized',closeAndOvernight:true,eveningVoyage:true});
      const view=await previewShare(f);
      assert.equal(view.actions[0]?.kind,mode==='full'?'merchantPointer':undefined);
      await f.run();
      assert.deepEqual(f.state.writes.map(x=>x.name),mode==='full'?['TradeSpeedRequest']:[]);
    }
  });

  await test('升船计划按方案和共享钻石额度过滤，预览报价与核验的实扣一致', async () => {
    const f=fixture();
    const next=f.config.tables.TradeShipCfg.data.find(row=>row.lv===2);
    const config={...f.config,tables:{...f.config.tables,TradeShipCfg:{data:f.config.tables.TradeShipCfg.data.map(
      row=>row.lv===2?{...row,upCost:['RUBY',1]}:row)}}};
    Object.assign(f.state.trade.player,{profit:next.upMoney+1,coins:500000});
    Object.assign(f.settings.merchant,{enabled:true,mode:'full',packing:'optimized',upgrade:false,targetLevel:2,dailyDiamondBudget:1});
    Object.assign(f.settings.resources,{allowDiamonds:true,diamondDailyLimit:2,diamondThreshold:9});
    let ruby=9;
    const request=f.client.request;
    f.client.request=async(name,body,response,timeout,options)=>{
      if(name==='AllResourceRequest')return {list:[{res:4,amount:ruby}]};
      if(name!=='TradeCargoUpgradeRequest')return request(name,body,response,timeout,options);
      assert(options.beforeSend());
      f.state.writes.push({name,body});
      f.state.trade.cargo.cargoLv++;
      ruby--;
      return {cargo:{...f.state.trade.cargo}};
    };
    const preview=()=>readMerchantPreview(f.client,config,f.settings,f.ledger(),f.player,60000);
    assert.equal((await preview()).status.evaluation,null,'升船关闭时不展示升级收益');
    Object.assign(f.settings.merchant,{upgrade:true,mode:'stable'});
    assert.match((await preview()).status.evaluation.text,/正常航行/);
    Object.assign(f.settings.merchant,{mode:'full',dailyDiamondBudget:0});
    assert.match((await preview()).status.evaluation.text,/保留量/);
    f.settings.merchant.dailyDiamondBudget=1;
    assert.match((await preview()).status.evaluation.text,/保留量/);
    ruby++;
    const planned=(await preview()).actions[0];
    assert.equal(planned.kind,'merchantUpgrade');
    assert.deepEqual(planned.costs,[{id:'RUBY',num:1}]);
    assert.deepEqual(f.state.writes,[]);
    await merchantActivity(f.client,config,{key:'merchantTrade',label:'海商王',player:f.player,
      settings:()=>f.settings,enabled:()=>true,ledger:f.ledger(),report:x=>f.reports.push(x)});
    assert.deepEqual(f.state.writes.map(x=>x.name),['TradeCargoUpgradeRequest']);
    assert.equal(ruby,9);
    assert.equal(f.ledger().confirmedCounters().merchantDiamonds,1);
  });

  await test('海商王总开关关闭时，拟执行和挂机同时停下且商情仍可只读查看', async () => {
    const f=shareFixture();
    f.settings.activityAutomation.merchant=false;
    const view=await previewShare(f);
    assert.deepEqual(view.actions,[]);
    assert(view.notes.includes('海商王总开关已关闭'));
    assert.equal(view.status.firstReport,'海商王总开关已关闭');
    const reads=f.state.reads.length;
    await f.run();
    assert.equal(f.state.reads.length,reads);
    assert.deepEqual(f.state.writes,[]);
    assert.equal(f.reports.at(-1).reason,'海商王总开关已关闭');
  });

  await test('冲刺模板的预算取完整的 1 到 5 级升船费用', () => {
    const ships = [300,600,1200,2000].map((amount,index) => ({lv:index+2,upCost:['RUBY',amount]}));
    const getCost = data => settingsCatalog({tables:{TradeShipCfg:{data}}}).merchantSprintUpgradeCost;
    assert.equal(getCost(ships),4100);
    assert.equal(getCost(ships.map(row => row.lv===5 ? {...row,upCost:['RUBY',2100]} : row)),4200);
    assert.equal(getCost(ships.filter(row => row.lv!==4)),null);
    assert.equal(getCost([...ships,ships[0]]),null);
  });

  await test('三个上游模板到港优先按解锁条件升船，免费跑船始终零用针', async () => {
    for (const preset of MERCHANT_PRESETS) {
      const f=fixture();
      Object.assign(f.settings.merchant,preset.rules,{dailyDiamondBudget:300});
      Object.assign(f.settings.resources,{allowDiamonds:true,diamondDailyLimit:300,diamondThreshold:10});
      validateSettings(f.settings);
      assert.equal(f.settings.merchant.upgrade,true);
      assert.equal(f.settings.merchant.targetLevel,5);
      assert.equal(f.settings.merchant.buySpeed,false);
      f.state.trade.player.profit=f.config.tables.TradeShipCfg.data.find(row=>row.lv===2).upMoney;
      f.state.trade.player.goods=[{pid:3,goodsId:1001,cityId:20,num:10,buyPrice:1}];
      let ruby=310;
      const request=f.client.request;
      f.client.request=async(name,body,response,timeout,options)=>{
        if(name==='AllResourceRequest')return {list:[{res:4,amount:ruby}]};
        if(name!=='TradeCargoUpgradeRequest')return request(name,body,response,timeout,options);
        assert(options.beforeSend());
        f.state.writes.push({name,body});
        f.state.trade.cargo.cargoLv++;
        ruby-=300;
        return {cargo:{...f.state.trade.cargo}};
      };
      const view=await previewShare(f);
      assert.deepEqual(view.actions[0]?.costs,[{id:'RUBY',num:300}]);
      assert.equal(view.actions[0]?.kind,'merchantUpgrade');
      await f.run();
      assert.deepEqual(f.state.writes.map(row=>row.name),['TradeCargoUpgradeRequest']);
      assert.equal(f.ledger().confirmedCounters().merchantDiamonds,300);
      if (preset.rules.mode==='free') {
        f.state.stock.海商王加速=99;
        Object.assign(f.state.trade.cargo,{moveToCityId:20,moveStartTime:f.now-600,moveEndTime:f.now+1800});
        await f.run();
        assert.equal(f.state.writes.length,1);
      }
    }
  });

  await test('SQLite 免费针只计已到账的免费奖励，跨日结转，待确认和付费所得不放大额度', async () => {
    const f=fixture(), mode=MERCHANT_PRESETS[1].rules;
    let ledger=f.ledger();
    const cfg={...f.config,tables:{...f.config.tables,
      TradePassCfg:{data:[{period:f.window.period,rwdId:99,freeReward:[['海商王加速',3]],payReward:[['海商王加速',2]]}]},
      TradeGuildTaskCfg:{data:[{id:77,rewards:[['海商王加速',4]]}]},
      TradeDayRewardCfg:{data:[{id:1,rewards:[['海商王加速',1]]}]},
    }};
    const info=f.state.trade;
    info.player.buySpeedTimes=0;
    info.gotReportRwdId=0;
    f.state.passes[3].got=[];
    f.state.tasks.gotTaskId=[];
    f.state.stock.海商王加速=12;
    const observe=()=>observeMerchantFreePointers(f.client,cfg,f.window,info,ledger,f.player,()=>true);
    const budget=()=>merchantPointerBudget(f.ledger(),f.window,mode,f.player,
      Math.floor((Date.now()+f.client.serverClockOffsetMs)/1000),f.state.stock.海商王加速);
    assert.equal((await observe()).available,0);
    prepareUsageLedgerSQLite(f.file);
    activateUsageLedgerSQLite(f.file);
    ledger=f.ledger();
    try {
      f.state.passes[3].got=[{id:99,freeGot:true,payGot:true}];
      f.state.tasks.gotTaskId=[77];
      info.gotReportRwdId=1;
      info.player.buySpeedTimes=2;
      f.state.stock.海商王加速=24;
      assert.equal((await observe()).available,8);
      assert.equal(budget().freeRemaining,8);
      const scope='merchant-advance:merchant:'+f.window.startTime+':'+f.window.period;
      const pending=ledger.reserve({merchantSpeedUsed:1},{},{},{uniqueKey:'fake-speed',details:{scope,expected:{kind:'speed',useNum:1}}});
      assert.equal(await observe(),null);
      assert.equal(budget().freeRemaining,7);
      f.state.stock.海商王加速--;
      ledger.confirm(pending);
      assert.equal((await observe()).available,7);
      f.client.serverClockOffsetMs+=24*3600*1000;
      info.gotReportRwdId=0;
      info.player.buySpeedTimes=0;
      assert.equal(budget().freeRemaining,null);
      assert.equal((await observe()).available,7);
      assert.equal(budget().freeRemaining,7);
    } finally { closeSQLiteUsageStorage(f.file); }
  });

  await test('免费针预览和挂机只用已核实额度，到账后用完仍保留其他库存', async () => {
    const f=closingVoyageFixture(), at=f.close-12*60;
    f.client.serverClockOffsetMs=at*1000-Date.now();
    Object.assign(f.settings.merchant,MERCHANT_PRESETS[1].rules);
    Object.assign(f.state.trade.cargo,{moveStartTime:at-100*60,moveEndTime:at+20*60,moveToCityId:20});
    f.state.stock.海商王加速=15;
    assert.deepEqual((await previewShare(f)).actions,[]);
    const uniqueKey='merchant-free-pointers:'+f.window.startTime+':'+f.window.period;
    const day=Math.floor((at+28800)/86400);
    const ledger=f.ledger();
    ledger.confirm(ledger.reserve({},{},{},{uniqueKey,details:{kind:'merchantFreePointers',
      world:f.player.worldId,role:f.player.playerId,guild:f.player.guildId,day,stock:15,available:1,used:0}}));
    assert.deepEqual((await previewShare(f)).actions[0]?.costs,[{id:'海商王加速',num:1}]);
    await f.run();
    assert.deepEqual(f.state.writes,[{name:'TradeSpeedRequest',body:{useNum:1}}]);
    assert.equal(f.state.stock.海商王加速,14);
    assert.equal((await previewShare(f)).status.pointerPlan.freeRemaining,0);
  });

  await test('冲刺方案提前回款并执行整期针数上限，达 5,000 万后继续交易', async () => {
    const f=closingVoyageFixture();
    f.client.serverClockOffsetMs=(f.close-7*3600)*1000-Date.now();
    const at=f.now();
    Object.assign(f.settings.merchant,MERCHANT_PRESETS[2].rules);
    Object.assign(f.state.trade.cargo,{moveToCityId:20,moveStartTime:at-10,moveEndTime:at+7100});
    f.state.stock.海商王加速=10;
    const ledger=f.ledger(),scope='merchant-advance:merchant:'+f.window.startTime+':'+f.window.period;
    const prior=ledger.reserve({},{},{},{uniqueKey:'earlier-pointers',details:{scope,
      attemptedAt:at-86400,expected:{kind:'speed',useNum:218}}});
    ledger.confirm(prior);
    const view=await previewShare(f);
    assert.deepEqual(view.actions[0]?.costs,[{id:'海商王加速',num:2}]);
    assert.match(view.actions[0].label,/尽早解锁升船/);
    await f.run();
    assert.deepEqual(f.state.writes,[{name:'TradeSpeedRequest',body:{useNum:2}}]);
    assert.equal((await previewShare(f)).status.pointerPlan.used,220);
    assert.deepEqual((await previewShare(f)).actions,[]);
    f.state.trade.player.profit=50_000_000;
    Object.assign(f.state.trade.cargo,{cityId:20,moveToCityId:0,moveEndTime:0});
    const goal=await previewShare(f);
    assert.equal(goal.status.pointerPlan.stopped,true);
    assert.equal(goal.actions[0]?.kind,'sell');
    await f.run();
    assert.equal(f.state.writes.at(-1).name,'TradeSellRequest');
  });

  await test('冲刺中段按能多跑一程选针，同港抢货只凭有效期内的实价和到港证据', () => {
    const f=closingVoyageFixture(), state=f.state.trade;
    const rules=MERCHANT_PRESETS[2].rules, settings={...rules,autoSpeedUp:true,keepPointers:0};
    state.cargo.cargoLv=5;
    state.player.profit=1_000_000;
    const time=f.close-3*3600;
    Object.assign(state.cargo,{moveStartTime:f.close-230*60,moveEndTime:f.close-110*60,moveToCityId:20});
    const stock=new Map([['海商王加速',4]]);
    const plan=options=>planMerchantSpeed(f.config,f.window,state,f.state.radar,stock,settings,time,
      {actionSeconds:10,dailyRemaining:4,actor:f.player,...options});
    const extra=plan({});
    assert.equal(extra.kind,'speed',extra.reason);
    assert.equal(extra.useNum,1);
    assert.equal(extra.expected.accelerationReason,'goalCatchUp');
    assert.equal(plan({intel:{reason:'紧缺港不足',releaseAt:time+10}}).waitFor,'intel');

    const second=f.config.tables.TradeGoodsCfg.data.find(row=>row.goodsId===1002);
    Object.assign(state.cargo,{moveEndTime:time+180});
    state.worldCargo=[{playerId:'50',guildIdx:Number(BigInt(f.player.guildId)%1000n),
      cargo:{cargoLv:5,cityId:30,moveToCityId:20,moveStartTime:time-120,moveEndTime:time+60}}];
    f.state.radar.radar.push({cityId:30,rareGoodsId:1002,specGoodsId:1001});
    const quote={cityId:20,period:f.window.period,startTime:f.window.startTime,observedAt:time,
      goods:[{goodsId:1001,price:80,stock:1},{goodsId:1002,price:1,stock:second.maxCount-4}]};
    const race=plan({markets:[quote],intel:{reason:'紧缺港不足',releaseAt:time+10}});
    assert.equal(race.expected?.accelerationReason,'stockRace',race.reason);
    assert.equal(race.useNum,1);
    assert.equal(plan({markets:[{...quote,observedAt:time-360}],intel:{reason:'紧缺港不足'}}).waitFor,'intel');
  });

  await test('末日收盘备货要有已核实针数和报缺销港，额度不足时跳过', async () => {
    const f=fixture(), ending=f.window.endTime;
    f.client.serverClockOffsetMs=(ending-35*60)*1000-Date.now();
    Object.assign(f.settings.merchant,MERCHANT_PRESETS[2].rules);
    f.state.trade.player.profit=1_000_000;
    f.state.trade.player.coins=1_000_000;
    f.state.trade.cargo.cargoLv=5;
    f.state.stock.海商王加速=0;
    assert.deepEqual((await previewShare(f)).actions,[]);
    f.state.stock.海商王加速=4;
    const view=await previewShare(f);
    assert.equal(view.actions[0]?.kind,'buy',view.notes.join('；'));
    assert.match(view.actions[0].label,/收盘前备货/);
    await f.run();
    assert.deepEqual(f.state.writes.map(row=>row.name),['TradeBuyRequest']);
  });

  await test('海商王按期次和类型分 20 条读取，成交金额及数量取实际证据，账号间隔离', () => {
    const f = fixture(), ledger = f.ledger(), {period,startTime,endTime}=f.window;
    const previous = {period:period-1,startTime:startTime-10000,endTime:startTime-5000};
    const state = (coins, goods = []) => ({player:{coins,profit:0,goods},cargo:{cityId:10}});
    const good = {pid:1,goodsId:1001,cityId:10,buyPrice:40,num:3};
    const buy = {request:'TradeBuyRequest',city:10,goodsId:1001,count:3,price:40};
    for (let i=0;i<21;i++) recordMerchantTrade(ledger,{event:f.window,expected:buy,
      status:'confirmed',actionKey:'buy'+i,before:state(200),after:state(80,[good]),time:startTime+10+i});
    recordMerchantTrade(ledger,{event:f.window,expected:{request:'TradeSellRequest',city:10,pid:1,count:2},
      status:'confirmed',actionKey:'sell',before:state(80,[good]),after:state(220,[{...good,num:1}]),time:startTime+120});
    recordMerchantTrade(ledger,{event:f.window,expected:buy,status:'unknown',actionKey:'unknown',
      before:state(200),time:startTime+121});
    recordMerchantTrade(ledger,{event:previous,expected:buy,status:'confirmed',actionKey:'previous',
      before:state(200),after:state(80,[good]),time:previous.startTime+10});
    const get = options => readMerchantTrades(f.config,ledger,options);
    const first = get({event:{period,startTime,endTime}});
    assert.deepEqual([first.rows.length,first.pages,first.total],[20,2,23]);
    assert.deepEqual([first.rows[0].status,first.rows[0].amount,first.rows[0].quantity],['unknown',null,null]);
    assert.deepEqual([first.rows[1].kind,first.rows[1].quantity,first.rows[1].amount,first.rows[1].profit],['sell',2,140,60]);
    assert.equal(get({kind:'sell'}).rows.length,1);
    assert.equal(get({kind:'buy',page:2}).rows.length,2);
    const compact = get({pageSize:5,page:2});
    assert.deepEqual([compact.page,compact.pages,compact.total],[2,5,23]);
    assert.deepEqual(compact.rows, first.rows.slice(5,10));
    assert.equal(get({pageSize:5,page:6}).rows.length,3);
    assert.throws(()=>get({pageSize:21}),/筛选参数无效/);
    assert.equal(get({period:previous.period,startTime:previous.startTime}).total,1);
    assert.throws(()=>get({period,startTime:previous.startTime}),/未找到/);
    assert.equal(readMerchantTrades(f.config,createUsageLedger('另一个账号',{file:f.file})).total,0);
  });

  await test('本地只读诊断与历史可查看，未连接时不登录，读状态不会写账本或发游戏动作', async () => {
    const f = fixture();
    saveStore({ activeId: 'fixture', accounts: [{ id: 'fixture', label: '隔离账号', url: 'ws://invalid.invalid',
      login: {}, automation: { enabled: false, paused: false } }] });
    await bindConsoleFixtureGuests();
    const app = createConsole({ port: 0 });
    await app.listen();
    const base = 'http://127.0.0.1:' + app.server.address().port;
    const get = url => fetch(base + url, { signal: AbortSignal.timeout(5000) });
    try {
      assert.equal((await get('/api/merchant')).status, 400);
      assert.equal((await (await get('/api/merchant/history?replay=1')).json()).summary, null);
      assert.equal((await (await get('/api/merchant/history?view=trades')).json()).total, 0);
      assert.equal((await get('/api/activity-ranks/view?key=merchant')).status,400);
      f.client.stop = () => { f.client.connected = false; };
      Object.assign(app.sessions.get('fixture'), { client: f.client, player: f.player });
      const status = await (await get('/api/merchant')).json();
      assert.equal(status.status.active, true);
      assert.equal(status.status.quote.goods[0].price, 40);
      assert.equal(status.status.radar.valid, 2);
      assert.deepEqual(status.status.portIntel.map(({cityId,name}) => [cityId,name]), [10,20].map(id => [id,
        f.config.tables['1_CityCfg'].data.find(city => city.id === id).name]));
      assert.equal(status.status.firstReport, '已关闭');
      let reads=0, requests=0, release;
      const both = new Promise(resolve=>{release=resolve;});
      const arrived = req => { if (req.url === '/api/merchant/overview' && ++requests === 2) release(); };
      app.server.on('request',arrived);
      const request=f.client.request;
      f.client.request=async (name,...args)=>{
        if (name === 'TradeInfoRequest') { reads++; await both; }
        return request.call(f.client,name,...args);
      };
      try {
        const views=await Promise.all([get('/api/merchant/overview'),get('/api/merchant/overview')].map(async res=>(await res).json()));
        assert(views.every(view=>view.active && view.period===f.window.period && Number.isSafeInteger(view.checkedAt)));
        assert.equal(reads,1,'同账号总览并发刷新合用一次船况读取');
      } finally { app.server.off('request',arrived); f.client.request=request; }
      const local = f.ledger().keyRecords();
      await readMerchantPreview(f.client, f.config, defaultSettings(), f.ledger(), f.player);
      assert.deepEqual(f.ledger().keyRecords(), local);
      const optimized = defaultSettings();
      optimized.schedule.merchantTrade = true;
      Object.assign(optimized.merchant, { enabled: true, packing: 'optimized' });
      const purchase = await (await fetch(base + '/api/settings/preview', {
        method: 'POST', body: JSON.stringify({ category: 'merchant', settings: optimized }), signal: AbortSignal.timeout(5000),
      })).json();
      assert.equal(purchase.actions[0]?.kind, 'buy');
      assert.equal(purchase.actions[0]?.costs[0]?.name, '商会币');
      // 启用设置后，正式预览入口只返回计划。即使可报也不创建防重记录。
      const enabled = defaultSettings();
      enabled.merchant.shareFirstReport = true;
      f.state.trade.player.profit = 0;
      f.state.markets[10].isReport = false;
      const beforeUsage = fs.readdirSync(dir).filter(name => name.startsWith('automation-usage'));
      saveAutomationSettings('fixture', enabled, { revision: 0 });
      const readOnly = await (await fetch(base + '/api/settings/preview', {
        method: 'POST', body: JSON.stringify({ category: 'merchant' }), signal: AbortSignal.timeout(5000),
      })).json();
      assert.equal(readOnly.actions[0]?.kind, 'merchantFirstReport');
      assert.match(readOnly.merchant.firstReport, /可共享港口 10/);
      assert.deepEqual(fs.readdirSync(dir).filter(name => name.startsWith('automation-usage')), beforeUsage);
      f.client.tradeWindow = { period: 0, startTime: 0, endTime: 0 };
      const closed = await (await get('/api/merchant/overview')).json();
      assert.equal(closed.active,false);
      assert.match(closed.text,/未开放/);
      const res = await fetch(base + '/api/settings/preview', {
        method: 'POST', body: JSON.stringify({ category: 'merchant' }), signal: AbortSignal.timeout(5000),
      });
      assert.equal(res.status, 200);
      const preview = await res.json();
      assert.equal(preview.merchant.phase, '未开放');
      assert.equal(preview.merchant.event, null);
      assert.deepEqual(preview.notes, ['海商王当前未开放']);
      assert.equal(f.state.writes.length, 0);
      assert.equal(fs.readdirSync(dir).some(name => name === 'automation-usage.json.merchant.json'), false);
    } finally { await app.close(); }
  });
} finally {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) fs.rmdirSync(file);
    else fs.unlinkSync(file);
  }
  fs.rmdirSync(dir);
}
console.log('海商王合并回归 ' + passed + '/' + passed + ' 通过');
