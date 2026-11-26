// 城战加速使用隔离账本及真实协议编解码，全部舰队和余额均为测试数据。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { warForgeFixture, warForgeSettings } from './fixtures/war-forge.mjs';
import { createUsageLedger, defaultSettings, validateSettings, importAutomationSettings } from '../src/automation-settings.mjs';
import { watchCityWarSpeed, repairSpeedQuote, readCityWarSpeed, planCityWarSpeed, runCityWarSpeed } from '../src/city-war-speed.mjs';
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
    read: () => readCityWarSpeed(f.client, f.protocol, f.config, f.player, settings, { mapLoader:f.mapLoader }),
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

try {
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
    assert.equal(plan().nextAt, state.now + 3);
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
      globalThis.setTimeout = (fn, ms, ...args) => timer(fn, ms === 8000 ? 20 : ms, ...args);
      const result = await f.run();
      assert.equal(result.results[0].status, 'unknown');
      assert.match(result.results[0].error, /发送确认超时/);
    } finally { globalThis.setTimeout = timer; }
    assert.equal(lateSend(), false);
    assert.equal(f.ledger.pendingCounters().diamonds, 30);
    f.advance(181);
    const expired = await checkFleetSettlement(f.client, f.player, f.reopen());
    assert.equal(expired.filter(row => row.timedOut).length, 1);
    assert.equal(f.ledger.confirmedCounters().diamonds ?? 0, 0);
    assert.deepEqual(f.client.writes, []);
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
