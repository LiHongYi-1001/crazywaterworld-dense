// 城战加速使用隔离账本及真实协议编解码，全部舰队和余额均为测试数据。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { warForgeFixture, warForgeSettings } from './fixtures/war-forge.mjs';
import { createUsageLedger, defaultSettings, validateSettings, importAutomationSettings } from '../src/automation-settings.mjs';
import { activateUsageLedgerSQLite, prepareUsageLedgerSQLite } from '../src/usage-ledger-migration.mjs';
import { closeSQLiteUsageStorage } from '../src/usage-ledger-sqlite.mjs';
import { watchCityWarSpeed, repairSpeedQuote, readCityWarSpeed, planCityWarSpeed, runCityWarSpeed } from '../src/city-war-speed.mjs';
import { CITY_WAR_CONFIRM_MS, CITY_WAR_READ_MS } from '../src/city-war-budget.mjs';
import { planManualFleetSpeed, readFleetSpeedStatus, runFleetSpeed } from '../src/fleet-speed.mjs';
import { runLoop } from '../src/loop.mjs';
import { createFleetScanSchedule, fleetScanView } from '../src/fleet-scan-schedule.mjs';
import { reserveCityWarFleets, runCityWar } from '../src/city-war.mjs';
import { dispatchReservationReason, fleetRecordReason } from '../src/fleet-availability.mjs';
import { checkFleetSettlement } from '../src/fleet-settlement.mjs';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-city-speed-'));
let sequence = 0, passed = 0;
const test = async (name, action) => { await action(); passed++; console.log('通过：' + name); };
function fixture(kind = 'march', seconds = 512, knownMinutes = true, withSource = true) {
  const f = warForgeFixture(), settings = warForgeSettings();
  f.now = () => Math.floor((Date.now() + (f.client.serverClockOffsetMs || 0)) / 1000);
  Object.assign(settings.cityWar, { nativeCount:0, fleetIds:['1远征船'], autoRepair:false, dispatchSpeedUp:kind === 'march',
    repairSpeedUp:kind === 'repair', dispatchTargetSeconds:60 });
  settings.forge.enabled = false;
  Object.assign(settings.resources, { allowDiamonds:true, diamondDailyLimit:2000, diamondThreshold:0 });
  f.config.tables.SpeedUpRubyCfg = { data:[{ minute:0, fleet:10 }, { minute:60, fleet:11 }, { minute:80, fleet:20 }] };
  f.config.tables.WorldParamCfg.data.push({ paramName:'行军加速消耗', paramValue:30 });
  f.ruby = 1000;
  f.minutes = 0;
  f.mode = '';
  const fleet = f.state.fleets[0];
  if (kind === 'march') Object.assign(fleet, { state:2, targetCityId:2, moveStartTs:f.now() - 10, moveEndTs:f.now() + seconds });
  else Object.assign(fleet, { state:4, durability:1000, repairing:{ startTs:f.now() - 10, endTs:f.now() + seconds, endDura:2000 } });
  const watcher = watchCityWarSpeed(f.client);
  if (knownMinutes) f.client.emit('message', { name:'SCSpeedUp', body:{ data:[{ type:4, minutes:f.minutes }] } });
  const request = f.client.request, sendWatch = f.client.sendWatch;
  f.client.request = async (name, body, response, timeout) => {
    if (name !== 'AllResourceRequest') return request(name, body, response, timeout);
    await f.beforeRead?.(name, body);
    return f.protocol.AllResourceResponse.decode(f.protocol.AllResourceResponse.encode({ list:[{ res:4, amount:f.ruby }] }).finish());
  };
  f.client.sendWatch = async (name, body, options) => {
    if (!['SpeedUpFleetRequest', 'SpeedUpRepairRequest'].includes(name)) return sendWatch(name, body, options);
    await f.beforeSend?.(name, body);
    if (options.beforeSend && !options.beforeSend()) throw Object.assign(new Error('发送前已取消'), { notSent:true });
    assert.deepEqual(f.protocol[name].decode(f.protocol[name].encode(body).finish()).buildingId, body.buildingId);
    f.client.writes.push({ name, body:structuredClone(body) });
    if (f.mode === 'reject') throw Object.assign(new Error('模拟服务器拒绝'), { request:name, prompt:{ prompt:1 } });
    if (f.mode === 'unknown') throw new Error('模拟回包超时');
    const target = f.state.fleets.find(row => row.buildingId === body.buildingId);
    if (name === 'SpeedUpFleetRequest') {
      f.ruby -= 30;
      target.moveEndTs = f.now() + Math.ceil((target.moveEndTs - f.now()) / 2);
    } else {
      assert.deepEqual(body.speedUp, { type:f.protocol.SpeedUpCost.SPEED_UP_RUBY, useNum:0 });
      const quote = repairSpeedQuote(f.config, target.repairing.endTs - f.now(), f.minutes);
      f.ruby -= quote.cost; f.minutes += quote.minutes;
      target.durability = target.repairing.endDura;
      target.state = 1; target.repairing = null;
      if (!f.delayRepairPush) f.client.emit('message', { name:'SCSpeedUp', body:{ data:[{ type:4, minutes:f.minutes }] } });
    }
    f.afterSpeed?.(target);
    f.client.emit('message', { name:'SCMyFleetUpdate', body:{ fleets:[target] } });
    if (f.mode === 'lost') throw new Error('模拟扣钻后回包丢失');
  };
  const file = path.join(folder, 'usage-' + (++sequence) + '.json');
  let wall = Date.now();
  const ledger = createUsageLedger('模拟城战', { file, now:() => wall });
  Object.assign(f, { settings, fleet, watcher, ledger, reopen: () => createUsageLedger('模拟城战', { file, now: () => wall }),
    advance(seconds) { f.client.serverClockOffsetMs = (f.client.serverClockOffsetMs || 0) + seconds * 1000; wall += seconds * 1000; },
    read: () => readCityWarSpeed(f.client, f.protocol, f.config, f.player, settings, { mapLoader:f.mapLoader, ledger }),
    run: extra => runCityWarSpeed(f.client, f.protocol, f.config, f.player, { getSettings:() => settings, ledger, mapLoader:f.mapLoader, ...extra }),
  });
  if (withSource) recordCitySpeedSource(f, fleet);
  return f;
}

function recordCitySpeedSource(f, fleet) {
  const repair = fleet.state === 4, start = repair ? fleet.repairing.startTs : fleet.moveStartTs;
  const uniqueKey = 'cityWar:' + f.player.worldId + ':' + fleet.buildingId.replace('远征船', '');
  const ticket = f.ledger.reserve({}, {}, {}, { uniqueKey, details: {
    kind: repair ? 'cityRepair' : 'cityDispatch', buildingId: fleet.buildingId, playerId: String(f.player.playerId), sentAt: start,
    ...(repair ? { repairStart: start }
      : { fromCityId: fleet.startCityId || fleet.cityId, cityId: fleet.targetCityId, moveStartTs: start }),
  } });
  f.ledger.confirm(ticket);
}

function cityDispatchTicket(f, details = {}) {
  return f.ledger.reserve({}, {}, {}, {
    uniqueKey: 'cityWar:' + f.player.worldId + ':1',
    details: { kind: 'cityDispatch', buildingId: f.fleet.buildingId, cityId: 2, fromCityId: 3,
      playerId: String(f.player.playerId), sentAt: f.now() - 15, moveStartTs: f.now() - 10, ...details },
  });
}

function startCityWarReturn(f, targetCityId = 3) {
  f.advance(1);
  const now = f.now();
  Object.assign(f.fleet, { state: 2, cityId: 2, targetCityId, moveStartTs: now, moveEndTs: now + 130 });
}

function nativeReturnRepair({ from = 2, to = 1, battle = true, queued = false, repairDelay = 0, oldWar = false, withDispatch = true } = {}) {
  const f = fixture('repair', 180, true, false), now = f.now();
  const { fleet, player } = f;
  const { startTime, endTime } = f.state.war;
  const guildId = String(player.guildId);
  if (withDispatch) {
    const ticket = cityDispatchTicket(f, { fromCityId:1, worldId:String(player.worldId), guildId,
      warStartTime:oldWar ? startTime - 86400 : startTime, warEndTime:oldWar ? endTime - 86400 : endTime });
    f.ledger.confirm(ticket);
  }
  const owner = { playerId:player.playerId, guildId:player.guildId };
  const fields = { owner, autoFight:{ isOn:true, todayTimes:4 }, durability:800 };
  const push = (name, fields) => f.client.emit('message', { name, body:{ fleets:[{ buildingId:fleet.buildingId, ...fields }] } });
  if (queued) push('SCMyFleetUpdate', { ...fields, state:f.protocol.FleetState.QUEUING, cityId:from });
  if (battle) push('SCMyFleetUpdate', { ...fields, state:f.protocol.FleetState.BATTLING, cityId:from });
  f.advance(3);
  push('MyFleetsResponse', { ...fields, state:2, cityId:from, targetCityId:to, moveStartTs:now + 3, moveEndTs:now + 63 });
  f.advance(60 + repairDelay);
  push('SCMyFleetUpdate', { ...fields, state:1, cityId:to });
  const startTs = now + 63 + repairDelay;
  Object.assign(fleet, fields, { state:4, cityId:to, repairing:{ startTs, endTs:startTs + 180, endDura:fleet.maxDura } });
  push('SCMyFleetUpdate', fleet);
  return f;
}

function cityBattleReport(f) {
  return { uid:'9007199254743201', type:2, win:true, received:true, scenarioId:1,
    createTime:f.fleet.repairing.startTs - 60, cityWar:{ buildingId:f.fleet.buildingId, cityId:2, isAttack:true } };
}

function serveBattleReports(f, reports, beforeReply) {
  const read = f.client.request;
  f.client.request = async (name, body, ...rest) => {
    if (name !== 'CampaignReportsRequest') return read(name, body, ...rest);
    const type = f.protocol.CampaignReportsResponse;
    const offset = body.pageNo * 10;
    const page = type.decode(type.encode({ total:reports.length, reports:reports.slice(offset, offset + 10) }).finish());
    beforeReply?.();
    f.client.emit('message', { name:'CampaignReportsResponse', body:page });
    return page;
  };
  // 游戏的新战报通知没有正文，具体内容通过本人战报列表取得。
  f.client.emit('message', { name:'SCNewCampaignReport', body:{} });
}

try {
  await test('手动行军和维修使用本人舰队状态及全局钻石配额', async () => {
    for (const kind of ['march','repair']) {
      const f = fixture(kind, 110, true, false);
      Object.assign(f.settings.cityWar, { enabled:false, repairSpeedUp:false, dispatchSpeedUp:false, fleetIds:[] });
      Object.assign(f.settings.resources, { allowDiamonds:false, diamondDailyLimit:30 });
      const snapshot = { ...await readFleetSpeedStatus(f.client), worldId:String(f.player.worldId), playerId:String(f.player.playerId) };
      const buildingId = f.fleet.buildingId;
      const quote = planManualFleetSpeed(snapshot, f.config, f.settings, f.ledger, buildingId);
      assert.equal(quote.step.cost, kind === 'repair' ? 20 : 30);
      assert.equal(f.client.writes.length, 0);
      assert.equal(f.ledger.snapshot().counters.diamonds ?? 0, 0);
      const result = await runFleetSpeed(f.client, quote.step, { config:f.config, settings:f.settings, snapshot, ledger:f.ledger, allowed:()=>true });
      assert.equal(result.status, 'confirmed');
      assert.equal(f.client.writes.length, 1);
      assert.deepEqual(f.ledger.confirmedCounters(), { diamonds:quote.step.cost });
      const exhausted = planManualFleetSpeed(snapshot, f.config, f.settings, f.ledger, buildingId);
      assert.match(exhausted.reason, /今日钻石使用额度/);
    }
  });
  await test('手动航程结果未核对时共用原防重键和钻石预留', async () => {
    const f = fixture('march', 150, true, false);
    f.mode = 'unknown';
    const snapshot = { ...await readFleetSpeedStatus(f.client), worldId:String(f.player.worldId), playerId:String(f.player.playerId) };
    const get = () => planManualFleetSpeed(snapshot, f.config, f.settings, f.ledger, f.fleet.buildingId);
    const { step } = get();
    const result = await runFleetSpeed(f.client, step, { config:f.config, settings:f.settings, snapshot, ledger:f.ledger, allowed:()=>true });
    assert.equal(result.status, 'unknown');
    assert.equal(f.ledger.pendingCounters().diamonds, step.cost);
    assert.match(get().reason, /前次舰队加速结果待确认/);
    assert.equal(f.client.writes.length, 1);
    f.ruby -= step.cost;
    f.fleet.moveEndTs -= 30;
    await checkFleetSettlement(f.client, f.player, f.ledger);
    assert.equal(f.ledger.confirmedCounters().diamonds, step.cost);
    assert.equal(f.ledger.pendingCounters().diamonds ?? 0, 0);
  });
  await test('手动舰队加速先返回待核验，随后接续已核对的扣费', async () => {
    const f = fixture('march',150,true,false);
    f.mode = 'unknown';
    const snapshot = {...await readFleetSpeedStatus(f.client),worldId:String(f.player.worldId),playerId:String(f.player.playerId)};
    const {step} = planManualFleetSpeed(snapshot,f.config,f.settings,f.ledger,f.fleet.buildingId);
    let verify;
    const result = await runFleetSpeed(f.client,step,{config:f.config,settings:f.settings,snapshot,ledger:f.ledger,allowed:()=>true,
      manualOperation:'a'.repeat(32),onPending(pending,read) { assert.equal(pending.status,'unknown'); verify=read; },
    });
    assert.equal(result.status,'unknown');
    assert.equal(f.ledger.pendingCounters().diamonds,step.cost);
    assert(verify);
    f.ruby -= step.cost;
    f.fleet.moveEndTs -= 30;
    await checkFleetSettlement(f.client,f.player,f.ledger);
    assert.equal((await verify()).status,'confirmed');
    assert.equal(f.ledger.confirmedCounters().diamonds,step.cost);
    assert.equal(f.client.writes.length,1);
  });
  await test('旧配置继承往返开关和秒数，新配置保留各航段自己的值', () => {
    const old = defaultSettings();
    for (const key of ['repairSpeedUp','repairSpeedUpWaitSeconds','dispatchSpeedUp','dispatchTargetSeconds','fleetSpeedLimits','returnSpeedUp','returnTargetSeconds']) delete old.cityWar[key];
    delete old.treasure.returnSpeedUp;
    delete old.treasure.returnTargetSeconds;
    const restored = validateSettings(old);
    assert.equal(restored.cityWar.repairSpeedUp, false);
    assert.equal(restored.cityWar.dispatchSpeedUp, false);
    assert.equal(restored.cityWar.returnSpeedUp, false);
    assert.equal(restored.cityWar.repairSpeedUpWaitSeconds, 5);
    assert.deepEqual([restored.cityWar.dispatchTargetSeconds, restored.cityWar.returnTargetSeconds], [60,60]);
    assert.deepEqual(restored.cityWar.fleetSpeedLimits, {});
    assert.deepEqual(importAutomationSettings({ format:'crazywaterword-automation', version:1, settings:old }), restored);
    Object.assign(old.cityWar, { dispatchSpeedUp:true, dispatchTargetSeconds:95 });
    Object.assign(old.treasure, { marchSpeedUp:true, marchTargetSeconds:120 });
    const migrated = validateSettings(old);
    assert.deepEqual([migrated.cityWar.returnSpeedUp, migrated.cityWar.returnTargetSeconds], [true,95]);
    assert.deepEqual([migrated.treasure.returnSpeedUp, migrated.treasure.returnTargetSeconds], [true,120]);
    Object.assign(migrated.cityWar, { returnSpeedUp:false, returnTargetSeconds:75 });
    assert.deepEqual(validateSettings(migrated).cityWar, migrated.cityWar);
    migrated.cityWar.returnTargetSeconds = 0;
    assert.throws(() => validateSettings(migrated));
  });
  await test('1:59与2:01按分钟计费，跨阶梯累计分钟按实际费率', () => {
    const f = fixture();
    for (const [seconds, cost] of [[59,10],[61,20],[119,20],[121,30]]) assert.equal(repairSpeedQuote(f.config, seconds, 0).cost, cost);
    assert.equal(repairSpeedQuote(f.config, 119, 59).cost, 21);
    assert.equal(repairSpeedQuote(f.config, 119, null).cost, 40);
    assert.equal(repairSpeedQuote(f.config, 0, 0), null);
  });
  await test('维修钻石加速只在有效城战时段内进入计划和发送', async () => {
    for (const beforeStart of [true, false]) {
      const f = fixture('repair', 35);
      const now = f.now();
      Object.assign(f.state.war, beforeStart ? { startTime: now + 60, endTime: now + 120 }
        : { startTime: now - 60, endTime: now });
      const original = f.ledger.snapshot();
      const plan = planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger);
      assert.equal(plan.actions.length, 0);
      assert(plan.notes.some(note => note.includes('维修钻石加速等待服务器城战时段')));
      assert.equal((await f.run()).results.length, 0);
      assert.equal(f.client.writes.length, 0);
      assert.deepEqual(f.ledger.snapshot(), original);
    }
    const f = fixture('repair', 35);
    const state = await f.read();
    assert.equal(planCityWarSpeed({ ...state, startTime: state.now }, f.config, f.settings, f.ledger).actions.length, 1);
    assert.equal(planCityWarSpeed({ ...state, startTime: null }, f.config, f.settings, f.ledger).actions.length, 0);
  });
  await test('读取舰队和余额期间收到城战时段变更，旧窗口不继续使用', async () => {
    const f = fixture('repair', 35);
    f.beforeRead = name => {
      if (name === 'AllResourceRequest') f.client.emit('message', { name: 'SCCityWarTime', body: {} });
    };
    const original = f.ledger.snapshot();
    const result = await f.run();
    assert(result.notes.some(note => note.includes('城战状态已变化')));
    assert.equal(f.client.writes.length, 0);
    assert.deepEqual(f.ledger.snapshot(), original);
  });
  await test('手动或旧维修来源未确认与双活动归属冲突时均不扣钻', async () => {
    for (const kind of ['repair', 'march']) {
      const f = fixture(kind, 90, true, false);
      const plan = planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger);
      assert.match(plan.notes.join(' '), /归属未确认/);
      assert.deepEqual(plan.actions, []);
      await f.run();
      assert.deepEqual(f.client.writes, []);
    }
    const f = fixture('repair', 35);
    const repairStart = f.fleet.repairing.startTs;
    const uniqueKey = 'treasureRepair:' + f.player.worldId + ':1';
    const details = { kind: 'treasureRepair', buildingId: f.fleet.buildingId, playerId: String(f.player.playerId),
      sentAt: repairStart, beforeDurability: f.fleet.durability };
    const ticket = f.ledger.reserve({}, {}, {}, { uniqueKey, details });
    f.ledger.confirm(ticket);
    assert.equal(planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger).actions.length, 1,
      '同耐久但缺少维修开始时间的旧记录不能争用本次维修');
    f.ledger.updateKeyDetails(uniqueKey, { ...details, repairStart });
    await f.run();
    assert.deepEqual(f.client.writes, []);
  });
  await test('城战原路返航或从后续战斗城返航，原生维修按同批次加速', async () => {
    for (const from of [2, 3]) {
      const f = nativeReturnRepair({ from, battle:from !== 2 });
      const plan = planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger);
      assert.equal(plan.actions.length, 1);
      assert.equal(plan.actions[0].request, 'SpeedUpRepairRequest');
      assert.deepEqual(f.client.writes, []);
      const result = await f.run();
      assert.deepEqual(result.results.map(row => row.status), ['confirmed']);
      assert.deepEqual(f.client.writes.map(row => row.name), ['SpeedUpRepairRequest']);
      assert.equal(f.ledger.confirmedCounters().diamonds, 30);
    }
  });
  await test('同场本人城战战报与异城返航维修吻合，有无控制台派遣都能按同一报价确认一次', async () => {
    for (const withDispatch of [true, false]) {
      const f = nativeReturnRepair({ to:3, withDispatch, battle:false });
      serveBattleReports(f, [cityBattleReport(f)]);
      const plan = planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger);
      assert.deepEqual(plan.actions.map(step => [step.buildingId, step.request, step.cost]), [['1远征船', 'SpeedUpRepairRequest', 30]]);
      assert.equal(f.client.writes.length, 0);
      assert.equal(f.ledger.snapshot().counters.diamonds ?? 0, 0);
      assert.deepEqual((await f.run()).results.map(entry => entry.status), ['confirmed']);
      await f.run();
      assert.deepEqual(f.client.writes.map(step => step.name), ['SpeedUpRepairRequest']);
      assert.equal(f.ledger.confirmedCounters().cityWarDiamonds, 30);
    }
  });
  for (const change of ['跨过城战截止','本队已经修好']) {
    await test('补读战报期间' + change + '，预览及挂机同步跳过', async () => {
      for (const mode of ['预览','挂机']) {
        const f = nativeReturnRepair({ to:3, withDispatch:false, battle:false });
        if (change === '跨过城战截止') f.state.war.endTime = f.now() + 2;
        let replies = 0;
        serveBattleReports(f, [cityBattleReport(f)], () => {
          if (++replies !== 1) return;
          if (change === '跨过城战截止') {
            f.advance(3);
          } else {
            Object.assign(f.fleet, { state:f.protocol.FleetState.IDLE, durability:f.fleet.maxDura, repairing:null });
            f.client.emit('message', { name:'SCMyFleetUpdate', body:{ fleets:[f.fleet] } });
          }
        });
        if (mode === '预览') {
          const plan = planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger);
          assert.deepEqual(plan.actions.map(step => step.request), [], change);
          if (change === '跨过城战截止') assert.match(plan.notes.join(' '), /城战时段/);
        } else {
          assert.deepEqual((await f.run()).results, [], change);
        }
        assert.ok(replies > 0, '测试期间必须实际进入战报读取');
        assert.deepEqual(f.client.writes, []);
        assert.equal(f.ledger.pendingCounters().diamonds ?? 0, 0);
        assert.equal(f.ledger.confirmedCounters().diamonds ?? 0, 0);
      }
    });
  }
  await test('两队都在维修，补读战报时另一队修好，只预览和加速仍在维修的舰队', async () => {
    const f = nativeReturnRepair({ to:3, withDispatch:false, battle:false });
    const other = f.state.fleets[1];
    f.settings.cityWar.fleetIds.push(other.buildingId);
    Object.assign(other, { state:4, durability:1000,
      repairing:{ startTs:f.now() - 10, endTs:f.now() + 35, endDura:other.maxDura } });
    recordCitySpeedSource(f, other);
    let replies = 0;
    serveBattleReports(f, [cityBattleReport(f)], () => {
      replies++;
      Object.assign(other, { state:f.protocol.FleetState.IDLE, durability:other.maxDura, repairing:null });
      f.client.emit('message', { name:'SCMyFleetUpdate', body:{ fleets:[other] } });
    });
    const plan = planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger);
    assert.ok(replies > 0);
    assert.deepEqual(plan.actions.map(step => step.buildingId), ['1远征船']);
    assert.deepEqual(f.client.writes, []);
    assert.deepEqual((await f.run()).results.map(entry => entry.status), ['confirmed']);
    assert.deepEqual(f.client.writes.map(row => row.body.buildingId), ['1远征船']);
    assert.equal(f.ledger.confirmedCounters().diamonds, 30);
  });
  await test('原生异城返航的战报、起终点和实扣钻石在隔离 SQLite 重开后仍可核对', async () => {
    const f = nativeReturnRepair({ to:3, withDispatch:false, battle:false });
    const report = cityBattleReport(f), repairStartedAt = f.fleet.repairing.startTs;
    serveBattleReports(f, [report]);
    const file = path.join(folder, 'native-repair.json');
    fs.writeFileSync(file, JSON.stringify({ version:1, accounts:{} }));
    prepareUsageLedgerSQLite(file);
    activateUsageLedgerSQLite(file);
    try {
      const open = () => createUsageLedger('模拟城战', { file });
      assert.deepEqual((await f.run({ ledger:open() })).results.map(entry => entry.status), ['confirmed']);
      closeSQLiteUsageStorage(file);
      const confirmations = open().consumptionEvents({ scope:'cityWar' }).filter(row => row.phase === 'confirmed');
      assert.equal(confirmations.length, 1);
      const { business } = confirmations[0];
      assert.equal(business.reportId, report.uid);
      assert.equal(business.source, '挂机');
      assert.deepEqual([business.buildingId, business.fromCityId, business.cityId], ['1远征船', 2, 3]);
      assert.deepEqual([business.reportedAt, business.returnStartedAt, business.repairStartedAt],
        [report.createTime, report.createTime, repairStartedAt]);
      assert.deepEqual([business.quotedCost, business.actualCost], [{ id:'RUBY', count:30 }, { id:'RUBY', count:30 }]);
    } finally { closeSQLiteUsageStorage(file); }
  });
  await test('原生返航缺少对应战报、战报归属不符或维修时间不符时跳过', async () => {
    for (const problem of ['无战报','其他队','其他城','其他场景','同秒两份战报','同秒两座城','上场战报','之后的战报','维修起点错开','原生委任已关','返航记录已断开']) {
      const f = nativeReturnRepair({ to:3, withDispatch:false, battle:false, repairDelay:problem === '维修起点错开' ? 1 : 0 });
      const report = cityBattleReport(f);
      if (problem === '其他队') report.cityWar.buildingId = '2远征船';
      if (problem === '其他城') report.cityWar.cityId = 1;
      if (problem === '其他场景') report.scenarioId++;
      if (problem === '上场战报') report.createTime = f.state.war.startTime - 1;
      if (problem === '之后的战报') report.createTime = f.fleet.repairing.startTs + 1;
      if (problem === '维修起点错开') report.createTime--;
      if (problem === '原生委任已关') f.fleet.autoFight.isOn = false;
      if (problem === '返航记录已断开') f.client.emit('close');
      const reports = problem === '无战报' ? [] : [report];
      if (problem === '同秒两座城') reports.push({ ...report, uid:'9007199254743202', cityWar:{ ...report.cityWar, cityId:1 } });
      if (problem === '同秒两份战报') {
        const newer = Array.from({ length:9 }, (_, index) => ({ uid:String(5000 + index), type:1,
          createTime:report.createTime + 10 - index, received:true }));
        reports.unshift(...newer);
        reports.push({ ...report, uid:'9007199254743202' });
      }
      serveBattleReports(f, reports);
      assert.deepEqual(planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger).actions, [], problem);
      await f.run();
      assert.deepEqual(f.client.writes, [], problem);
    }
  });
  await test('提前一秒的战报需要匹配本队实际战斗，单独的排队推送不够', async () => {
    for (const battle of [false, true]) {
      const f = nativeReturnRepair({ to:3, withDispatch:false, queued:true, battle });
      const report = cityBattleReport(f);
      report.createTime--;
      serveBattleReports(f, [report]);
      const plan = planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger);
      assert.equal(plan.actions.length, battle ? 1 : 0);
    }
  });
  await test('维修钻石预占后，回读同队空闲或出现已确认、未决巨轮维修时都不再发送', async () => {
    for (const change of ['同城同耐久但已空闲','巨轮维修已确认','巨轮维修未决']) {
      const f = nativeReturnRepair({ to:3, withDispatch:false, battle:false });
      serveBattleReports(f, [cityBattleReport(f)]);
      const plan = planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger);
      assert.equal(plan.actions.length, 1);
      let calls = 0;
      f.beforeSend = () => {
        calls++;
        assert.equal(f.ledger.pendingCounters().diamonds, plan.actions[0].cost);
        if (change === '同城同耐久但已空闲') {
          const idle = { ...f.fleet, state:f.protocol.FleetState.IDLE, repairing:null };
          f.client.emit('message', { name:'MyFleetsResponse', body:{ fleets:[idle] } });
          return;
        }
        const start = f.fleet.repairing.startTs;
        const ticket = f.ledger.reserve({}, {}, {}, { uniqueKey:'treasureRepair:' + f.player.worldId + ':1',
          details:{ kind:'treasureRepair', buildingId:f.fleet.buildingId, worldId:String(f.player.worldId),
            playerId:String(f.player.playerId), sentAt:start, repairStart:start } });
        if (change === '巨轮维修已确认') f.ledger.confirm(ticket);
      };
      await f.run();
      assert.equal(calls, 1, change);
      assert.deepEqual(f.client.writes, [], change);
      assert.equal(f.ledger.pendingCounters().diamonds ?? 0, 0, change);
      assert.equal(f.ledger.confirmedCounters().diamonds ?? 0, 0, change);
    }
  });
  await test('脱离该次返航、跨场城战和未核实的出发城均不接管维修', async () => {
    for (const options of [{ repairDelay:1 }, { oldWar:true }, { from:3, battle:false }]) {
      const f = nativeReturnRepair(options);
      const plan = planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger);
      assert.match(plan.notes.join(' '), /归属未确认/);
      assert.deepEqual(plan.actions, []);
      await f.run();
      assert.deepEqual(f.client.writes, []);
    }
  });
  await test('无关城池推送不取消维修预览、复核和发送', async () => {
    const f = fixture('repair', 35);
    const cityPush = () => f.client.emit('message', { name: 'SCity', body: { cities: [{ id: 3, guildIdx: 8 }] } });
    f.beforeRead = name => { if (name === 'AllResourceRequest') cityPush(); };
    f.beforeSend = () => {
      cityPush();
      f.client.emit('message', { name: 'SCMyFleetUpdate', body: { fleets: [f.state.fleets[1]] } });
    };
    const plan = planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger);
    assert.deepEqual(plan.actions.map(step => step.request), ['SpeedUpRepairRequest']);
    assert.deepEqual(f.client.writes, []);
    const result = await f.run();
    assert.deepEqual(result.results.map(row => row.status), ['confirmed']);
    assert.equal(f.ledger.confirmedCounters().diamonds, 10);
  });
  await test('城池变动拦住旧行军加速时，同轮继续核对其他舰队维修', async () => {
    for (const beforeSend of [false, true]) {
      const f = fixture();
      Object.assign(f.settings.cityWar, { repairSpeedUp: true, fleetIds: ['1远征船', '2远征船'] });
      Object.assign(f.state.fleets[1], { state: 4, durability: 1000,
        repairing: { startTs: f.now() - 10, endTs: f.now() + 35, endDura: 2000 } });
      recordCitySpeedSource(f, f.state.fleets[1]);
      const cityPush = () => f.client.emit('message', { name: 'SCity', body: { cities: [{ id: 2, guildIdx: 7 }] } });
      let reads = 0;
      if (beforeSend) f.beforeSend = name => { if (name === 'SpeedUpFleetRequest') cityPush(); };
      else f.beforeRead = name => { if (name === 'AllResourceRequest' && ++reads === 2) cityPush(); };
      await f.run();
      assert.deepEqual(f.client.writes.map(row => [row.name, row.body.buildingId]), [['SpeedUpRepairRequest', '2远征船']]);
      assert.equal(f.ledger.confirmedCounters().diamonds, 10);
    }
  });
  await test('无关城池推送不打断去程和回程的预览、回读和发送', async () => {
    for (const returning of [false,true]) {
      const f = fixture('march', 90, true, !returning);
      if (returning) {
        f.ledger.confirm(cityDispatchTicket(f, { fromCityId:1 }));
        startCityWarReturn(f, 1);
        Object.assign(f.settings.cityWar, { returnSpeedUp:true, returnTargetSeconds:80 });
      }
      const cityPush = () => f.client.emit('message', { name:'SCity', body:{ cities:[{ id:3, guildIdx:7 }] } });
      f.beforeRead = name => { if (name === 'AllResourceRequest') cityPush(); };
      f.beforeSend = cityPush;
      const before = f.ledger.snapshot();
      const plan = planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger);
      assert.deepEqual(plan.actions.map(step => [step.returning, step.cost]), [[returning,30]]);
      assert.deepEqual(f.ledger.snapshot(), before);
      const result = await f.run();
      assert.deepEqual(result.results.map(row => row.status), ['confirmed']);
      assert.equal(f.ledger.confirmedCounters().diamonds, 30);
    }
  });
  await test('城池归属只阻止经过该城的舰队，另一段行军仍可加速', async () => {
    const f = fixture('march', 90);
    f.settings.cityWar.fleetIds.push('2远征船');
    f.state.war.declarations.push({ attackGuildIdx:7, defenceGuildIdx:8, cityId:3 });
    const other = f.state.fleets[1];
    Object.assign(other, { state:2, targetCityId:3, moveStartTs:f.now() - 10, moveEndTs:f.now() + 90 });
    recordCitySpeedSource(f, other);
    f.beforeRead = name => {
      if (name === 'AllResourceRequest') f.client.emit('message', { name:'SCity', body:{ cities:[{ id:2, guildIdx:7 }] } });
    };
    const plan = planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger);
    assert.deepEqual(plan.actions.map(step => step.buildingId), ['2远征船']);
    assert.match(plan.notes.join(' '), /舰队1.*目标状态已变化/);
    assert(Number.isSafeInteger(plan.nextAt));
    await f.run();
    assert.deepEqual(f.client.writes.map(row => row.body.buildingId), ['2远征船']);
  });
  await test('两队共享累计分钟，迟到推送不会低估第二队，逐队额度也约束发送', async () => {
    for (const limit of [10, 11]) {
      const f = fixture('repair', 35);
      f.delayRepairPush = true;
      f.minutes = 59;
      const push = minutes => f.client.emit('message', { name:'SCSpeedUp', body:{ data:[{ type:4, minutes }] } });
      push(59);
      f.settings.cityWar.fleetIds = ['1远征船', '2远征船'];
      f.settings.cityWar.fleetSpeedLimits = { '1远征船':{ repair:10 }, '2远征船':{ repair:limit } };
      f.settings.resources.diamondDailyLimit = 21;
      Object.assign(f.state.fleets[1], { state:4, durability:1000, repairing:{...f.fleet.repairing} });
      recordCitySpeedSource(f, f.state.fleets[1]);
      assert.deepEqual(planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger).actions.map(row=>row.cost), limit===10?[10]:[10,11]);
      f.afterSpeed = () => push(59);
      await f.run();
      assert.equal(f.ruby, limit === 10 ? 990 : 979);
      assert.equal(f.ledger.confirmedCounters().cityWarFleet1RepairDiamonds, 10);
      assert.equal(f.ledger.confirmedCounters().cityWarFleet2RepairDiamonds ?? 0, limit === 10 ? 0 : 11);
      assert.equal(f.ledger.confirmedCounters().diamonds, 1000 - f.ruby);
      push(60);
      assert.equal(f.watcher.repairMinutes(), limit === 10 ? 60 : 61);
    }
  });
  await test('维修与派遣逐队额度独立，派遣仍使用同一每日钻石额度', async () => {
    const f = fixture();
    f.settings.cityWar.fleetSpeedLimits = { '1远征船':{ repair:0, dispatch:60 } };
    await f.run();
    assert.equal(f.client.writes.length, 2);
    assert.equal(f.ledger.confirmedCounters().cityWarFleet1DispatchDiamonds, 60);
    assert.equal(f.ledger.confirmedCounters().diamonds, 60);
    f.settings.cityWar.fleetSpeedLimits['1远征船'].dispatch = -1;
    assert.throws(() => validateSettings(f.settings), error => !!error.fields?.['cityWar.fleetSpeedLimits']);
  });
  await test('维修临界点等待两秒后省一档费用，自然到期不耗钻', async () => {
    const realNow = Date.now, started = realNow();
    Date.now = () => started;
    try {
      for (const [seconds, cost] of [[121,20],[61,10]]) {
        const f = fixture('repair', seconds);
        const before = await f.run();
        assert.equal(f.client.writes.length, 0);
        assert(before.nextCheckAt <= Date.now() + 2100);
        f.advance(2);
        await f.run();
        assert.equal(f.client.writes.length, 1);
        assert.equal(f.ledger.snapshot().counters.diamonds, cost);
        assert.equal(f.ledger.confirmedCounters().cityWarDiamonds, cost);
        await f.run();
        assert.equal(f.client.writes.length, 1);
      }
      const f = fixture('repair', 3);
      await f.run();
      assert.equal(f.client.writes.length, 0);
    } finally {
      Date.now = realNow;
    }
  });
  await test('未知累计费率预留上界，扣钻和维修确认后只记实际消费', async () => {
    const f = fixture('repair', 119, false);
    await f.run();
    assert.equal(f.ruby, 980);
    assert.equal(f.ledger.snapshot().counters.diamonds, 20);
    assert.equal(f.ledger.confirmedCounters().diamonds, 20);
    assert.equal(f.ledger.snapshot().uncertain, 0);
  });
  await test('连续派遣加速逐次回读，达到60秒以内立即停', async () => {
    const f = fixture();
    await f.run();
    assert.equal(f.client.writes.length, 4);
    assert(f.fleet.moveEndTs - f.now() <= 60);
    assert.equal(f.ledger.snapshot().counters.diamonds, 120);
    assert.equal(f.ledger.snapshot().counters.cityWarDispatchSpeedUps, 4);
    await f.run();
    assert.equal(f.client.writes.length, 4);
  });
  await test('城战去程和回程各用开关与保留秒数，行军钻石额度仍共用', async () => {
    const f = fixture();
    f.state.cities.find(city => city.id === 3).guildIdx = 7;
    Object.assign(f.fleet, { state: 1, cityId: 3, targetCityId: 0, moveStartTs: 0, moveEndTs: 0 });
    const dispatch = await runCityWar(f.client, f.protocol, f.config, f.player,
      { getSettings: () => f.settings, ledger: f.ledger, mapLoader: f.mapLoader });
    assert.equal(dispatch.results[0]?.status, 'confirmed');
    const record = f.ledger.keyRecords()['cityWar:' + f.player.worldId + ':1'];
    assert.equal(record.details.fromCityId, 3);
    assert.equal(record.details.playerId, String(f.player.playerId));
    assert.equal(record.details.moveStartTs, f.fleet.moveStartTs);
    f.fleet.moveEndTs = f.now() + 132;
    f.settings.cityWar.fleetSpeedLimits = { '1远征船': { dispatch: 90 } };
    f.settings.resources.diamondDailyLimit = 90;

    const preview = async () => planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger);
    Object.assign(f.settings.cityWar, { dispatchSpeedUp:false, returnSpeedUp:true });
    assert.deepEqual((await preview()).actions, [], '只开回程时去程不可加速');
    Object.assign(f.settings.cityWar, { dispatchSpeedUp:true, returnSpeedUp:false });
    await f.run();
    const speedWrites = () => f.client.writes.filter(row => row.name === 'SpeedUpFleetRequest').length;
    assert.equal(speedWrites(), 2);
    assert(f.fleet.moveEndTs - f.now() <= 60);
    startCityWarReturn(f);
    assert.deepEqual((await preview()).actions, [], '只开去程时回程不可加速');
    Object.assign(f.settings.cityWar, { dispatchSpeedUp:false, returnSpeedUp:true, returnTargetSeconds:200 });
    assert.deepEqual((await preview()).actions, [], '回程应使用自己的保留秒数');
    f.settings.cityWar.returnTargetSeconds = 75;

    const before = f.ledger.snapshot();
    const plan = await preview();
    assert.deepEqual(plan.actions.map(({ returning, cityId, cost }) => [returning, cityId, cost]), [[true, 3, 30]]);
    assert.match(plan.actions[0].label, /城战回程加速/);
    assert.deepEqual(f.ledger.snapshot(), before);
    assert.equal(speedWrites(), 2);

    await f.run();
    assert.equal(speedWrites(), 3);
    assert(f.fleet.moveEndTs - f.now() <= 75);
    assert(f.fleet.moveEndTs - f.now() > 60);
    assert.equal(f.ledger.confirmedCounters().cityWarFleet1DispatchDiamonds, 90);
    assert.equal(f.ledger.confirmedCounters().diamonds, 90);
  });
  await test('城战结束后已确认的主城返航仍可加速，丢失回包按抵达及扣钻结算', async () => {
    const f = fixture('march', 512, true, false);
    Object.assign(f.settings.cityWar, { dispatchSpeedUp:false, returnSpeedUp:true });
    f.ledger.confirm(cityDispatchTicket(f, { fromCityId: 1 }));
    startCityWarReturn(f, 1);
    f.state.war.endTime = f.now() - 1;
    f.state.war.declarations = [];
    f.afterSpeed = fleet => Object.assign(fleet, { state: 1, cityId: 1, curGridIdx: 0, targetCityId: 0, moveStartTs: 0, moveEndTs: 0 });
    f.mode = 'lost';

    await f.run();
    assert.equal(f.client.writes.length, 1);
    assert.equal(f.ledger.pendingCounters().diamonds, 30);
    f.mode = '';
    await f.run();
    assert.equal(f.client.writes.length, 1);
    assert.equal(f.ledger.snapshot().uncertain, 0);
    assert.equal(f.ledger.confirmedCounters().diamonds, 30);
  });
  await test('去程很短时，舰队推送或已到城排队的首个回读均能为返航留下凭据', async () => {
    for (const proof of ['arrival', 'push', 'push-with-read-timeout']) {
      const f = fixture('march', 90, true, false);
      Object.assign(f.fleet, { state:1, cityId:1, targetCityId:0, moveStartTs:0, moveEndTs:0 });
      Object.assign(f.settings.cityWar, { dispatchSpeedUp:false, returnSpeedUp:true, returnTargetSeconds:80 });
      let firstRead = true, departureAt, arrivalAt;
      f.beforeRead = name => {
        if (name !== 'MyFleetsRequest' || !firstRead || !f.client.writes.some(row => row.name === 'MoveFleetsToCityRequest')) return;
        firstRead = false;
        departureAt = f.fleet.moveStartTs;
        if (proof !== 'arrival') {
          const codec = f.protocol.SCMyFleetUpdate;
          const body = codec.decode(codec.encode({ fleets:[f.fleet] }).finish());
          f.client.emit('message', { name:'SCMyFleetUpdate', body });
        }
        f.advance(2);
        arrivalAt = f.now();
        Object.assign(f.fleet, { state:5, cityId:2, targetCityId:0, curGridIdx:1, moveStartTs:0, moveEndTs:0 });
        if (proof === 'push-with-read-timeout') throw Error('模拟短航程后的舰队回读超时');
      };
      const dispatch = await runCityWar(f.client, f.protocol, f.config, f.player,
        { getSettings:() => f.settings, ledger:f.ledger, mapLoader:f.mapLoader });
      assert.equal(dispatch.results[0]?.status, 'confirmed');
      const ledger = f.reopen();
      const record = ledger.keyRecords()['cityWar:' + f.player.worldId + ':1'];
      assert.equal(record.details.moveStartTs, proof === 'arrival' ? undefined : departureAt);
      assert.equal(record.details.arrivalConfirmedAt, proof === 'arrival' ? arrivalAt : undefined);
      startCityWarReturn(f, 1);
      f.state.war.endTime = f.now() - 1;
      f.state.war.declarations = [];
      const snapshot = await f.read();
      const preview = state => planCityWarSpeed(state, f.config, f.settings, ledger);
      const observedReturn = snapshot.fleets.find(row => row.buildingId === f.fleet.buildingId);
      const notSameRoute = { ...snapshot, fleets:[{ ...observedReturn, targetCityId:3 }] };
      assert.deepEqual(preview(notSameRoute).actions, []);
      if (proof === 'arrival') {
        const tooEarly = { ...snapshot, fleets:[{ ...observedReturn, moveStartTs:arrivalAt - 1 }] };
        assert.deepEqual(preview(tooEarly).actions, []);
      }
      const before = ledger.snapshot();
      assert.deepEqual(preview(snapshot).actions.map(row => [row.returning,row.cost]), [[true,30]]);
      assert.deepEqual(ledger.snapshot(), before);
      const run = () => runCityWarSpeed(f.client, f.protocol, f.config, f.player,
        { getSettings:() => f.settings, ledger, mapLoader:f.mapLoader });
      await run();
      await run();
      assert.deepEqual(f.client.writes.map(row => row.name), ['MoveFleetsToCityRequest','SpeedUpFleetRequest']);
      assert.equal(ledger.confirmedCounters().diamonds, 30);
    }
  });
  await test('返航来源不明、记录未确认、已转其他任务或钻石权限不符均不扣钻', async () => {
    for (const [details, change] of [
      [null, () => {}],
      [null, f => cityDispatchTicket(f)],
      [{ fromCityId: undefined }, () => {}],
      [{ moveStartTs: undefined }, () => {}],
      [{ playerId: undefined }, () => {}],
      [{ fromCityId: 1 }, () => {}],
      [{ playerId: '123' }, () => {}],
      [{}, f => f.fleet.cityId = 1],
      [{}, f => f.fleet.treasureLootUid = 18],
      [{}, f => f.settings.resources.allowDiamonds = false],
    ]) {
      const f = fixture('march', 512, true, false);
      Object.assign(f.settings.cityWar, { dispatchSpeedUp:false, returnSpeedUp:true });
      if (details) f.ledger.confirm(cityDispatchTicket(f, details));
      startCityWarReturn(f);
      change(f);
      await f.run();
      assert.equal(f.client.writes.length, 0);
      assert.equal(f.ruby, 1000);
    }
  });
  await test('临近派遣目标可短等，每队单次上限仍单独生效', async () => {
    const f = fixture('march', 63);
    f.settings.cityWar.dispatchSpeedUpWaitSeconds = 5;
    const state = await f.read();
    const plan = () => planCityWarSpeed(state,f.config,f.settings,f.ledger);
    assert.equal(plan().actions.length, 0);
    const observed = state.fleets.find(fleet => fleet.buildingId === f.fleet.buildingId);
    assert.equal(plan().nextAt, observed.moveEndTs - f.settings.cityWar.dispatchTargetSeconds);
    f.settings.cityWar.dispatchSpeedUpWaitSeconds = 0;
    f.settings.cityWar.fleetSpeedLimits = { '1远征船':{ dispatch:120, dispatchSingle:29 } };
    assert.equal(plan().actions.length, 0);
    assert.match(plan().notes.join(' '), /本队单次额度/);
    f.settings.cityWar.fleetSpeedLimits['1远征船'].dispatchSingle = 30;
    assert.equal(plan().actions[0].cost, 30);
  });
  await test('每日总额度和余额保留限制生效，其他功能消费占同一额度', async () => {
    const f = fixture();
    f.settings.resources.diamondDailyLimit = 100;
    const prior = f.ledger.reserve({ diamonds:40 }); f.ledger.confirm(prior);
    await f.run();
    assert.equal(f.client.writes.length, 2);
    assert.equal(f.ledger.snapshot().counters.diamonds, 100);
    const g = fixture('repair', 119);
    g.settings.resources.diamondThreshold = 981;
    await g.run();
    assert.equal(g.client.writes.length, 0);
  });
  await test('配置关闭、范围之外和城战结束不加速派遣，防守目标也遵守职责', async () => {
    const disabled = fixture();
    disabled.settings.cityWar.dispatchSpeedUp = false;
    await disabled.run(); assert.equal(disabled.calls.length, 0);
    for (const alter of [
      f => f.settings.resources.allowDiamonds = false,
      f => f.settings.cityWar.fleetIds = ['2远征船'],
      f => f.fleet.targetCityId = 3,
      f => f.state.war.endTime = f.now() - 1,
      f => f.fleet.treasureLootUid = 18,
      f => f.settings.cityWar.fleetRoles['1远征船'] = 'defence',
    ]) {
      const f = fixture(); alter(f); await f.run(); assert.equal(f.client.writes.length, 0);
    }
    const f = fixture();
    f.settings.cityWar.enabled = false; f.settings.cityWar.defenceEnabled = true;
    f.state.cities[1].guildIdx = 7;
    f.state.war.declarations = [{ attackGuildIdx:8, defenceGuildIdx:7, cityId:2 }];
    await f.run();
    assert.equal(f.client.writes.length, 4);
  });
  await test('未知加速到期解除等待，同一航程不重发，下一支舰队可加速', async () => {
    const f = fixture(); f.mode = 'unknown';
    await f.run(); await f.run();
    assert.equal(f.client.writes.length, 1);
    assert.equal(f.ledger.pendingCounters().diamonds, 30);
    const pending = Object.entries(f.ledger.keyRecords()).find(([, row]) => row.details.kind === 'cityWarSpeed');
    const [key] = pending;
    assert.equal(pending[1].expired, undefined);
    f.advance(181);
    await f.run({ ledger: f.reopen() });
    const expired = f.ledger.keyRecords()[key];
    assert.equal(expired.expired, true);
    assert(expired.details.timedOutAt >= expired.details.confirmBy);
    assert.equal(f.client.writes.length, 1);
    assert.equal(f.ledger.pendingCounters().diamonds, 30);
    assert.equal(fleetRecordReason({ [key]: expired }, f.fleet.buildingId, f.player.worldId), '');
    f.mode = '';
    f.settings.cityWar.fleetIds = ['1远征船', '2远征船'];
    Object.assign(f.state.fleets[1], { state: 2, targetCityId: 2, moveStartTs: f.now() - 1, moveEndTs: f.now() + 80 });
    recordCitySpeedSource(f, f.state.fleets[1]);
    await f.run();
    assert.deepEqual(f.client.writes.map(row => row.body.buildingId), ['1远征船', '2远征船']);
    f.advance(86400);
    await f.run();
    assert.equal(f.client.writes.length, 2);
    assert.equal(f.ledger.pendingCounters().diamonds ?? 0, 0);
    assert.equal(f.ledger.keyRecords()[key].expired, true);
  });
  await test('发送无回应时退出等待，迟到发送前检查失效，期满由通用核对释放', async () => {
    const f = fixture(), timer = globalThis.setTimeout;
    let lateSend;
    f.client.sendWatch = (_name, _body, { beforeSend }) => {
      lateSend = beforeSend;
      return new Promise(() => {});
    };
    try {
      globalThis.setTimeout = (fn, ms, ...args) => timer(fn, ms === CITY_WAR_READ_MS ? 20 : ms, ...args);
      const result = await f.run();
      assert.equal(result.results[0].status, 'unknown');
      assert.match(result.results[0].error, /发送确认超时/);
      assert.equal(result.timedOut, true);
      assert(result.nextCheckAt >= Date.now());
    } finally { globalThis.setTimeout = timer; }
    assert.equal(lateSend(), false);
    assert.equal(f.ledger.pendingCounters().diamonds, 30);
    f.advance(181);
    const expired = await checkFleetSettlement(f.client, f.player, f.reopen());
    assert.equal(expired.filter(row => row.timedOut).length, 1);
    assert.equal(f.ledger.confirmedCounters().diamonds ?? 0, 0);
    assert.deepEqual(f.client.writes, []);
  });
  await test('剩余复核时间不足时重新安排加速检查，未发送不占钻石额度', async () => {
    const f = fixture();
    const result = await f.run({ deadline:Date.now() + 500 });
    assert.equal(result.timedOut, true);
    assert(result.nextCheckAt >= Date.now());
    assert.deepEqual(f.client.writes, []);
    assert.equal(f.ledger.pendingCounters().diamonds ?? 0, 0);
  });
  await test('维修战报回读超时，已能核对归属的另一队仍可加速', async () => {
    const f = nativeReturnRepair({ withDispatch:false }), timer = globalThis.setTimeout;
    const other = f.state.fleets[1], request = f.client.request;
    Object.assign(other, { state:2, targetCityId:2, moveStartTs:f.now()-5, moveEndTs:f.now()+88 });
    recordCitySpeedSource(f, other);
    Object.assign(f.settings.cityWar, { fleetIds:[f.fleet.buildingId,other.buildingId], dispatchSpeedUp:true });
    let reports = 0;
    const deadline = Date.now() + 8000;
    f.client.request = async (name, body, response, timeout, options) => {
      if (name !== 'CampaignReportsRequest') return request(name,body,response,timeout,options);
      reports++;
      assert(timeout <= CITY_WAR_CONFIRM_MS && options.deadline < deadline);
      return new Promise(() => {});
    };
    try {
      globalThis.setTimeout = (fn, ms, ...args) => timer(fn, ms > 600 && ms <= CITY_WAR_CONFIRM_MS ? 20 : ms, ...args);
      const result = await f.run({ deadline });
      assert.equal(reports, 1);
      assert(result.repairHolds.some(hold => hold.buildingId === f.fleet.buildingId));
      assert.deepEqual(f.client.writes.map(row => row.body.buildingId), [other.buildingId]);
      assert.equal(result.results[0].status, 'confirmed');
      assert.equal(f.ledger.confirmedCounters().diamonds, 30);
    } finally { globalThis.setTimeout = timer; }
  });
  await test('丢失回包后核对同一行程和扣钻，确认后不重复已达标加速', async () => {
    const f = fixture('march', 128); f.settings.cityWar.dispatchTargetSeconds = 70; f.mode = 'lost';
    await f.run(); assert.equal(f.ledger.snapshot().uncertain, 1);
    f.mode = '';
    await f.run();
    assert.equal(f.client.writes.length, 1);
    assert.equal(f.ledger.snapshot().uncertain, 0);
    assert.equal(f.ledger.confirmedCounters().diamonds, 30);
  });
  await test('加速后立即接续出征或到城排队仍核对完成，保留准确消费', async () => {
    const repair = fixture('repair', 119);
    repair.afterSpeed = fleet => Object.assign(fleet, {state:2, moveStartTs:repair.now(), moveEndTs:repair.now()+60, targetCityId:2});
    await repair.run();
    assert.equal(repair.ledger.snapshot().uncertain, 0);
    assert.equal(repair.ledger.confirmedCounters().diamonds, 20);
    const march = fixture();
    march.afterSpeed = fleet => Object.assign(fleet, {state:5, cityId:2, moveStartTs:0, moveEndTs:0});
    await march.run();
    assert.equal(march.ledger.snapshot().uncertain, 0);
    assert.equal(march.client.writes.length, 1);
    assert.equal(march.ledger.confirmedCounters().diamonds, 30);
  });
  await test('明确拒绝释放预留，状态不变时抑制重复请求', async () => {
    const f = fixture(); f.mode = 'reject';
    await f.run(); await f.run();
    assert.equal(f.client.writes.length, 1);
    assert.equal(f.ledger.snapshot().counters.diamonds, 0);
    assert.equal(f.ledger.snapshot().uncertain, 0);
  });
  await test('发送前停用、变更身份或目标取消请求并释放预留', async () => {
    for (const change of [
      f => f.settings.cityWar.dispatchSpeedUp = false,
      f => f.player.playerId = 999,
      f => f.client.emit('message', { name:'SCRemoveDeclaration', body:{} }),
    ]) {
      const f = fixture(); f.beforeSend = () => change(f);
      await f.run();
      assert.equal(f.client.writes.length, 0);
      assert.equal(f.ledger.snapshot().uncertain, 0);
    }
  });
  await test('发送前跨过分钟边界时采用更低实际费率', async () => {
    const f = fixture('repair', 121);
    f.settings.cityWar.repairSpeedUpWaitSeconds = 0;
    f.beforeSend = () => f.advance(2);
    await f.run();
    assert.equal(f.ledger.confirmedCounters().diamonds, 20);
  });
  await test('维修加速等到发送时城战已结束，原钻石预留释放', async () => {
    const f = fixture('repair', 35);
    const original = f.ledger.keyRecords();
    f.state.war.endTime = f.now() + 10;
    let reachedSendGate = false;
    f.beforeSend = () => {
      reachedSendGate = true;
      f.advance(10);
    };
    await f.run();
    assert.equal(reachedSendGate, true);
    assert.equal(f.client.writes.length, 0);
    assert.equal(f.ledger.snapshot().counters.diamonds, 0);
    assert.equal(f.ledger.snapshot().uncertain, 0);
    assert.deepEqual(f.ledger.keyRecords(), original);
  });
  await test('发送前实际城战时段或目标维修变化，取消并释放预留', async () => {
    for (const change of ['window', 'repair']) {
      const f = fixture('repair', 35);
      const original = f.ledger.keyRecords();
      let reachedSendGate = false;
      f.beforeSend = () => {
        reachedSendGate = true;
        if (change === 'window') f.client.emit('message', { name: 'SCCityWarTime', body: {} });
        else f.client.emit('message', { name: 'SCMyFleetUpdate', body: { fleets: [{ ...f.fleet, state: 1, repairing: null }] } });
      };
      await f.run();
      assert.equal(reachedSendGate, true);
      assert.deepEqual(f.client.writes, []);
      assert.equal(f.ledger.pendingCounters().diamonds ?? 0, 0);
      assert.deepEqual(f.ledger.keyRecords(), original);
    }
  });
  await test('只读计划不占额度，两个并发检查只完成同一段行程', async () => {
    const f = fixture();
    const before = f.ledger.snapshot();
    assert.equal(planCityWarSpeed(await f.read(), f.config, f.settings, f.ledger).actions.length, 1);
    assert.deepEqual(f.ledger.snapshot(), before);
    await Promise.all([f.run(),f.run()]);
    assert.equal(f.client.writes.length, 4);
  });
  await test('真实挂机入口按两秒临界点唤醒，长轮询间隔也能及时省钻', async () => {
    const f = fixture('repair', 121), stop = new AbortController();
    const started = Date.now(), timer = setTimeout(() => stop.abort(), 7000);
    let acceleratedAt = null;
    try {
      await runLoop(f.client, f.protocol, {
        config:f.config, player:f.player, getSettings:() => f.settings, usageLedger:f.ledger,
        allowMutate:true, isEnabled:() => false, rounds:0, everyMs:60000, stop:stop.signal,
        onStep:entry => { if (entry.step?.kind === 'cityWarSpeed' && entry.ok) { acceleratedAt = Date.now(); stop.abort(); } },
      });
    } finally { clearTimeout(timer); }
    assert(acceleratedAt && acceleratedAt - started < 6000);
    assert.equal(f.client.writes.filter(row => row.name === 'SpeedUpRepairRequest').length, 1);
    assert.equal(f.ledger.confirmedCounters().diamonds, 20);
  });
  await test('指定盟友舰队行军推送立即启动串行复核，不等固定延时或例行间隔', async () => {
    const f=warForgeFixture(), settings=warForgeSettings(), stop=new AbortController();
    f.client.setMaxListeners(50); // 与实际 GameClient 的监听配置一致。
    const usage=createUsageLedger('跟随即时调度隔离样本',{file:path.join(folder,'follow-wake-'+(++sequence)+'.json')});
    const allyId='9007199254744551';
    settings.forge.enabled=false;
    Object.assign(settings.cityWar,{mode:'follow',fleetIds:['1远征船'],followPlayerId:allyId,followDefault:'3远征船',
      nativeCount:0,checkEverySeconds:60});
    let reported=[], observations=0, outcome;
    const request=f.client.request;
    f.client.request=async (name,...args)=>{
      const reply=await request(name,...args);
      if(name==='WorldInfoRequest')reply.fleets.push(...reported);
      return reply;
    };
    const publish=buildingId=>{
      const now=Math.floor(Date.now()/1000), type=f.protocol.SCFleet;
      const msg=type.decode(type.encode({fleets:[{owner:{playerId:allyId,guildId:f.player.guildId},
        buildingId,state:2,cityId:1,startCityId:1,targetCityId:2,moveStartTs:now-1,moveEndTs:now+36}]}).finish());
      reported.push(...msg.fleets);
      f.client.emit('message',{name:'SCFleet',body:msg});
    };
    const watchdog=setTimeout(()=>stop.abort(),4500);
    try {
      await runLoop(f.client,f.protocol,{
        config:f.config,player:f.player,getSettings:()=>settings,usageLedger:usage,
        allowMutate:true,isEnabled:()=>false,rounds:0,everyMs:60000,stop:stop.signal,
        sleep(_ms, signal){
          if(observations++){stop.abort();return Promise.resolve();}
          const before=fleetScanView(f.client,'城战接续');
          assert(before && !before.due);
          publish('2远征船');
          assert.equal(fleetScanView(f.client,'城战接续').nextCheck,before.nextCheck,'不跟随的舰队不提前触发检查');
          publish('3远征船');
          assert.equal(fleetScanView(f.client,'城战接续').due,true,'指定舰队在收到推送当轮即可检查');
          return new Promise(resolve=>{if(signal?.aborted)resolve();else signal?.addEventListener('abort',resolve,{once:true});});
        },
        onStep(entry){if(entry.step?.follow){outcome=entry;stop.abort();}},
      });
    } finally { clearTimeout(watchdog); }
    assert.equal(outcome?.status,'confirmed');
    assert.equal(outcome.step.follow.trip.fleetId,'3远征船');
    assert.deepEqual(f.client.writes,[{name:'MoveFleetsToCityRequest',body:{buildingId:['1远征船'],cityId:2}}]);
  });
  await test('重复同航程推送与旧回包持续冲突时合并退避，不连续复核或发出派遣', async () => {
    const realNow=Date.now, start=Date.now(), stop=new AbortController();
    let clock=start, seeded=false, writes=0;
    const reads=[];
    Date.now=()=>clock;
    const watchdog=setTimeout(()=>stop.abort(),4500);
    try {
      const f=warForgeFixture(), settings=warForgeSettings();
      f.client.setMaxListeners(50);
      settings.forge.enabled=false;
      const allyId='9007199254744551';
      Object.assign(settings.cityWar,{mode:'follow',fleetIds:['1远征船'],followPlayerId:allyId,followDefault:'3远征船',
        nativeCount:0,autoRepair:false,checkEverySeconds:60});
      const seconds=Math.floor(start/1000);
      for(const row of f.state.fleets)Object.assign(row,{state:2,targetCityId:3,moveStartTs:seconds-5,moveEndTs:seconds+600,
        autoFight:{isOn:false,todayTimes:0}});
      const a={owner:{playerId:allyId,guildId:f.player.guildId},buildingId:'3远征船',state:2,cityId:1,startCityId:1,targetCityId:2,
        moveStartTs:seconds-1,moveEndTs:seconds+120};
      const b={...a,moveEndTs:a.moveEndTs+12}, type=f.protocol.SCFleet;
      const wire=row=>type.decode(type.encode({fleets:[row]}).finish());
      const push=row=>f.client.emit('message',{name:'SCFleet',body:wire(row)});
      const request=f.client.request;
      f.client.sendWatch=async name=>{writes++;throw Object.assign(Error('本夹具不允许写请求 '+name),{notSent:true});};
      f.client.request=async (name,body,responseName,...extra)=>{
        const response=responseName??name.replace(/Request$/,'Response');
        const reply=await request(name,body,response,...extra);
        if(name==='WorldInfoRequest'){
          reads.push(clock-start);
          if(seeded){
            // 服务器先推送较新的预计抵达时间，再返回旧快照，重复推送不应形成即时复核闭环。
            for(let i=0;i<8;i++)push(b);
            reply.fleets.push(...wire(a).fleets);
          }
          if(reads.length>=20)stop.abort();
        }
        f.client.emit('message',{name:response,body:reply});
        return reply;
      };
      const usage=createUsageLedger('跟随冲突隔离样本',{file:path.join(folder,'follow-backoff-'+(++sequence)+'.json'),now:()=>clock});
      await runLoop(f.client,f.protocol,{
        config:f.config,player:f.player,getSettings:()=>settings,usageLedger:usage,
        allowMutate:true,isEnabled:()=>false,rounds:0,everyMs:60000,stop:stop.signal,
        sleep(ms,signal){
          if(!seeded) {
            seeded=true;push(a);
            return new Promise(resolve=>signal?.aborted?resolve():signal?.addEventListener('abort',resolve,{once:true}));
          }
          if(clock+ms>start+25000){stop.abort();return Promise.resolve();}
          clock+=Math.max(ms,1);return Promise.resolve();
        },
      });
      assert.deepEqual(reads,[0,0,1000,2000,4000,8000,16000,24000],
        '首航即时，同航程合并一秒，后续冲突按一、二、四、八秒间隔复核');
      assert.equal(writes,0);assert.deepEqual(f.client.writes,[]);
    } finally { Date.now=realNow;clearTimeout(watchdog); }
  });
  await test('预算预留按实际额核销幂等，非法回填不改额度，跨日不计入新日', () => {
    const f = fixture();
    const ticket = f.ledger.reserve({ diamonds:40 }, {}, {}, { uniqueKey:'speed-ledger-test' });
    assert.throws(() => f.ledger.confirm(ticket, { diamonds:41 }));
    assert.equal(f.ledger.snapshot().counters.diamonds, 40);
    f.ledger.confirm(ticket, { diamonds:20 });
    f.ledger.confirm(ticket, { diamonds:20 });
    assert.equal(f.ledger.snapshot().counters.diamonds, 20);
    assert.equal(f.ledger.confirmedCounters().diamonds, 20);
    const prior = f.ledger.reserve({ diamonds:40 }, {}, {}, { uniqueKey:'speed-ledger-midnight' });
    f.advance(86400);
    f.ledger.confirm(prior, { diamonds:20 });
    assert.equal(f.ledger.snapshot().counters.diamonds ?? 0, 0);
    assert.equal(f.ledger.confirmedCounters().diamonds ?? 0, 0);
    assert.equal(f.ledger.pendingCounters().diamonds ?? 0, 0);
  });
  await test('城战时间窗和货轮刷新可同时到期，忙轮只读串行，实际检查仍走主轮', async () => {
    let now = 7_160_000, timer, live = true, wakeups = 0;
    const reads = [], checks = [];
    let acquired = 0;
    const client = {connected:true,serverClockOffsetMs:20000,
      async interleaveRead(work,{whileCurrent}) {
        assert.equal(++acquired,1);
        try { if (whileCurrent()) await work(); } finally { acquired--; }
      },
    };
    const scans = createFleetScanSchedule(client,{active:()=>live,wake:()=>wakeups++,now:()=>now,
      armTimer(fn,ms) { timer={fn,at:now+ms};return timer; },
      clearTimer(row) { if(row===timer) timer=null; },
    });
    const task = (key, extra={}) => scans.track(key,{enabled:()=>true,intervalMs:()=>60000,read:async()=>{
      reads.push(key);
      return {times:[7440],note:'已读 '+key};
    },...extra});
    const treasure=task('万吨巨轮',{hourlyFallback:true}), war=task('城战接续');
    await treasure.check(async()=>({times:[]}));
    await war.check(async()=>({times:[7200,7380],quiet:true}));
    assert.equal(treasure.nextAt(),7180000,'缺刷新时刻时按服务器整点');
    assert.equal(war.nextAt(),7180000,'服务器时间窗休战时直等开战');
    let finish;
    const main=scans.duringMain(()=>new Promise(resolve=>{finish=resolve;}));
    assert.equal(timer.at,7180000);
    now=timer.at;
    const fire=async()=>{const scheduled=timer;timer=null;scheduled.fn();await new Promise(resolve=>setImmediate(resolve));};
    await fire();
    await fire();
    assert.deepEqual(reads,['万吨巨轮','城战接续']);
    assert.deepEqual(checks,[]);
    assert.equal(fleetScanView(client,'万吨巨轮').checkedAt,7200);
    await war.check(async()=>{checks.push('城战接续');return{times:[7380],note:'已复核'};});
    await treasure.check(async()=>{checks.push('万吨巨轮');return{times:[7440],note:'已复核'};});
    assert.deepEqual(checks,['城战接续','万吨巨轮']);
    assert.equal(fleetScanView(client,'城战接续').nextCheck,7260);
    war.invalidate();
    assert.equal(war.nextAt(),now);
    assert.equal(wakeups,1);
    live=false;
    await fire();
    assert.deepEqual(reads,['万吨巨轮','城战接续']);
    finish();
    await main;
    scans.dispose();
    assert.equal(fleetScanView(client,'城战接续'),null);
  });

  await test('城战已确认结束时，即使轮询尚未到期也不再预留空闲舰队', () => {
    const realNow=Date.now, start=realNow(), client={serverClockOffsetMs:10000};
    const settings=defaultSettings(), fleet='1远征船';
    Object.assign(settings.cityWar,{enabled:true,reserveDuringWar:true,fleetIds:[fleet]});
    try {
      Date.now=()=>start;
      const endTime=Math.floor((start+10000)/1000)+5;
      reserveCityWarFleets(client,settings.cityWar,{endTime,reason:''},[fleet]);
      assert.match(dispatchReservationReason(client,settings,'treasure',fleet),/城战/);
      Date.now=()=>endTime*1000-10000;
      assert.equal(dispatchReservationReason(client,settings,'treasure',fleet),'');
    } finally { Date.now=realNow; }
  });
  console.log('城战加速与扫描专项 ' + passed + '/' + passed + ' 通过');
} finally {
  const target = fs.realpathSync(folder), root = fs.realpathSync(os.tmpdir());
  if (path.dirname(target) !== root || !path.basename(target).startsWith('cw-city-speed-')) throw new Error('测试目录边界不匹配');
  fs.rmSync(target, { recursive:true, force:true });
}
