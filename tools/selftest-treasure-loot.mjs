// 巨轮专项：虚构游戏响应与隔离本地接口，不读取真实凭据、不连接或操作游戏。
import assert from 'node:assert/strict';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { defaultSettings, validateSettings, createUsageLedger, saveAutomationSettings, loadAutomationSettings, exportAutomationSettings, importAutomationSettings, nativeTaskValues, settingsCatalog } from '../src/automation-settings.mjs';
import { exactAutomationId } from '../src/automation-policy.mjs';
import { loadProtocol } from '../src/proto.mjs';
import { getConfig } from '../src/config.mjs';
import { readWorldTarget } from '../src/world-target.mjs';
import { dispatchReservationReason, reserveDispatch } from '../src/fleet-availability.mjs';
import { watchCityWarSpeed } from '../src/city-war-speed.mjs';
import { readTreasureLoot, planTreasureLoot, runTreasureLoot, treasureCheckWindow, treasureDispatchKey, treasureFollowKey } from '../src/treasure-loot.mjs';
import { createTreasureJournal } from '../src/treasure-journal.mjs';
import { treasureRewardFilter } from '../src/treasure-reward-filter.mjs';
import { formatLoopStep, runLoop } from '../src/loop.mjs';
import { fleetScanView } from '../src/fleet-scan-schedule.mjs';
import { shouldJournalStep } from '../src/log-categories.mjs';
import { treasureFixture, treasureSettings } from './fixtures/treasure-loot.mjs';

import { createTestArtifactDirectory } from './test-artifacts.mjs';
const parent = createTestArtifactDirectory('treasure-test-runs');
const directory = fs.mkdtempSync(path.join(parent, 'run-'));
const results = [];
let number = 0;
const ledger = (options = {}) => createUsageLedger('测试账号', { file: path.join(directory, 'ledger-' + (++number) + '.json'), ...options });
const check = async (name, fn) => {
  try { await fn(); results.push({ name, passed: true }); console.log('通过：' + name); }
  catch (error) { results.push({ name, passed: false, error: error.stack }); console.error('失败：' + name + '\n' + error.stack); }
};
async function preview(fixture, settings, options) {
  return planTreasureLoot(await readTreasureLoot(fixture.client, fixture.protocol, fixture.config, fixture.player, { preferences: settings.treasure }), fixture.config, settings, options);
}
async function run(fixture, settings, usage = ledger(), options = {}) {
  return runTreasureLoot(fixture.client, fixture.protocol, fixture.config, fixture.player, { getSettings: () => settings, ledger: usage, ...options });
}

function marchFixture() {
  const f = treasureFixture(), settings = treasureSettings(), usage = ledger();
  Object.assign(settings.resources, { allowDiamonds: true, diamondDailyLimit: 30, diamondThreshold: 50 });
  Object.assign(settings.treasure, { marchSpeedUp: true, dailyDiamondLimit: 15, marchTargetSeconds: 60, fleetIds: ['1远征船'] });
  f.config.tables.WorldParamCfg.data.push({ paramName: '行军加速消耗', paramValue: 10 });
  Object.assign(f.protocol, { SpeedUpFleetRequest: {}, AllResourceRequest: {}, AllResourceResponse: {} });
  f.state.ruby = 100;
  f.client.onRequest = name => name === 'AllResourceRequest' ? { list: [{ res: 4, amount: f.state.ruby }] } : undefined;
  const dispatch = f.client.sendWatch;
  let authorize, debit = true;
  f.client.sendWatch = async (name, body, options) => {
    if (name === 'TreasureLootSendFleetsRequest') {
      const sent = await dispatch(name, body);
      const fleet = f.state.fleets[0], now = Math.floor(Date.now() / 1000);
      Object.assign(fleet, { moveStartTs: now, moveEndTs: now + 310, startGridIdx: 120, startCityId: 1,
        targetGridIdx: f.state.targets.find(row => row.uid === body.uid).gridIdx });
      return sent;
    }
    assert.equal(name, 'SpeedUpFleetRequest');
    authorize?.();
    if (!options.beforeSend()) throw Object.assign(Error('离线授权已变化'), { notSent: true });
    f.client.writes.push({ name, body });
    f.state.fleets[0].moveEndTs -= 120;
    if (debit) f.state.ruby -= 10;
    return { sent: f.client.writes.length };
  };
  return { ...f, settings, usage, noDebit: () => { debit = false; }, beforeSpeed: action => { authorize = action; } };
}

try {
  await check('中小船兜底优先让出合格常规目标，并服从游戏剩余奖励次数',async()=>{
    const f=treasureFixture(),s=treasureSettings();
    f.protocol.Color.BLUE=3;
    f.config.tables.TreasureLootCfg.data.push({quality:'BLUE',name:'小型货轮'});
    f.state.targets[0].color=3;
    f.state.stats.stats=[{color:3,count:1},{color:5,count:1}];
    Object.assign(s.treasure,{useSelectedTypes:true,shipTypes:['ORANGE'],fallbackEnabled:true,fallbackShipTypes:['BLUE'],fleetIds:['1远征船']});
    assert.equal((await preview(f,s)).actions[0].targetUid,72);
    f.state.targets.pop();
    f.state.stats.stats.pop();
    assert.equal((await preview(f,s)).actions[0].fallback,true);
    f.state.stats.todayRewardTimes=3;
    s.treasure.participationMode='always';
    assert.equal((await preview(f,s)).actions.length,0);
    f.state.stats.todayRewardTimes=0;
    const result=await run(f,s);
    assert.equal(result.results[0]?.status,'confirmed');
    assert.equal(f.client.writes.length,1);
  });
  await check('巨轮只加速本工具确认航程，每轮一次，同时扣两种日额度', async () => {
    const f = marchFixture();
    await run(f, f.settings, f.usage);
    const voyage = f.state.fleets[0];
    const key = treasureDispatchKey(f.player.worldId, voyage.treasureLootUid, voyage.buildingId);
    assert.equal(f.usage.keyRecords()[key].details.moveStartTs, voyage.moveStartTs);
    const before = f.client.writes.length;
    assert.equal((await preview(f, f.settings)).actions.length, 0, '没有出征记录时不得加速');
    assert.equal(f.client.writes.length, before, '预览不得发送加速');
    const result = await run(f, f.settings, f.usage);
    assert.deepEqual(result.results.map(row => row.status), ['confirmed']);
    assert.equal(f.client.writes.filter(row => row.name === 'SpeedUpFleetRequest').length, 1);
    assert.equal(f.usage.confirmedCounters().diamonds, 10);
    assert.equal(f.usage.confirmedCounters().treasureDiamonds, 10);
    assert.equal((await run(f, f.settings, f.usage)).results.length, 0, '巨轮额度不足以再次加速');
  });

  await check('城池推送不影响巨轮普通出征和行军加速，其他舰队推送不取消本队加速', async () => {
    const f = marchFixture();
    const cityPush = () => f.client.emit('message', { name: 'SCity', body: { cities: [{ id: 3, guildIdx: 8 }] } });
    const send = f.client.sendWatch;
    f.client.sendWatch = async (name, body, options) => {
      if (name === 'TreasureLootSendFleetsRequest') {
        cityPush();
        assert.equal(options.beforeSend(), true);
      }
      return send(name, body, options);
    };
    assert.equal((await run(f, f.settings, f.usage)).results[0].status, 'confirmed');
    f.client.onRequest = name => {
      if (name !== 'AllResourceRequest') return;
      cityPush();
      return { list: [{ res: 4, amount: f.state.ruby }] };
    };
    f.beforeSpeed(() => {
      cityPush();
      f.client.emit('message', { name: 'SCMyFleetUpdate', body: { fleets: [f.state.fleets[1]] } });
    });
    assert.equal((await run(f, f.settings, f.usage)).results[0].status, 'confirmed');
    assert.deepEqual(f.client.writes.map(row => row.name), ['TreasureLootSendFleetsRequest', 'SpeedUpFleetRequest']);
    assert.equal(f.usage.confirmedCounters().treasureDiamonds, 10);
  });

  await check('本队航程变化或巨轮刷新后取消原加速，并释放钻石预留', async () => {
    for (const change of ['fleet', 'ship']) {
      const f = marchFixture();
      await run(f, f.settings, f.usage);
      f.beforeSpeed(() => {
        if (change === 'fleet') {
          const fleet = { ...f.state.fleets[0], state: 1, treasureLootUid: 0 };
          f.client.emit('message', { name: 'SCMyFleetUpdate', body: { fleets: [fleet] } });
        } else {
          f.client.emit('message', { name: 'SCTreasureLootRefresh', body: { nextRefreshTime: f.state.stats.nextRefreshTime + 300 } });
        }
      });
      assert.equal((await run(f, f.settings, f.usage)).results[0].status, 'skipped');
      assert.deepEqual(f.client.writes.map(row => row.name), ['TreasureLootSendFleetsRequest']);
      assert.equal(f.usage.pendingCounters().diamonds ?? 0, 0);
      assert.equal(f.state.ruby, 100);
    }
  });

  await check('巨轮受全局额度与队伍状态约束，航程变化不等于扣费确认', async () => {
    const f = marchFixture();
    await run(f, f.settings, f.usage);
    f.settings.resources.diamondDailyLimit = 5;
    assert.equal((await run(f, f.settings, f.usage)).results.length, 0);
    f.settings.resources.diamondDailyLimit = 30;
    f.beforeSpeed(() => { f.client.connectionEpoch = 2; });
    assert.equal((await run(f, f.settings, f.usage)).results[0].status, 'skipped');
    assert.equal(f.usage.pendingCounters().diamonds ?? 0, 0);
    f.beforeSpeed(null); f.noDebit();
    assert.equal((await run(f, f.settings, f.usage)).results[0].status, 'unknown');
    assert.equal(f.usage.pendingCounters().diamonds, 10);
    assert.equal(f.usage.confirmedCounters().diamonds ?? 0, 0);
    assert.equal((await run(f, f.settings, f.usage)).results.length, 0);
    f.state.ruby -= 10;
    await run(f, f.settings, f.usage);
    assert.equal(f.usage.pendingCounters().diamonds ?? 0, 0);
    assert.equal(f.usage.confirmedCounters().treasureDiamonds, 10);
  });

  await check('巨轮回程独立使用保留秒数和开关，核对原路并共用逐队额度', async () => {
    const f = marchFixture(), fleet = f.state.fleets[0], p = f.settings.treasure;
    p.dailyDiamondLimit = 30;
    p.fleetSpeedLimits = { '1远征船': { dispatch: 20, dispatchSingle: 10, repair: 0 } };
    await run(f, f.settings, f.usage);
    const key = treasureDispatchKey(f.player.worldId, fleet.treasureLootUid, fleet.buildingId);
    assert.equal(f.usage.keyRecords()[key].details.startGridIdx, 120);
    const outbound = await run(f, f.settings, f.usage);
    assert.equal(outbound.results[0].step.returning, false);
    assert.equal(outbound.results[0].status, 'confirmed');
    const cargoGrid = fleet.targetGridIdx, returnStart = fleet.moveStartTs + 5;
    f.client.serverClockOffsetMs = 5000;
    f.state.targets = [];
    Object.assign(fleet, { treasureLootUid: 0, startGridIdx: cargoGrid + 1, targetGridIdx: 120, targetCityId: 1,
      moveStartTs: returnStart, moveEndTs: returnStart + 310 });
    const options = () => ({ keys: f.usage.keyRecords(), usage: f.usage.snapshot() });
    Object.assign(p, { marchSpeedUp:false, returnSpeedUp:true, returnTargetSeconds:120 });
    assert.equal((await preview(f, f.settings, options())).actions.length, 0, '错误的返航起点不得加速');
    fleet.startGridIdx = cargoGrid;
    Object.assign(p, { marchSpeedUp:true, returnSpeedUp:false });
    assert.equal((await preview(f, f.settings, options())).actions.length, 0, '只开去程时回程不可加速');
    Object.assign(p, { marchSpeedUp:false, returnSpeedUp:true, returnTargetSeconds:400 });
    assert.equal((await preview(f, f.settings, options())).actions.length, 0, '回程达到本段保留秒数后停止');
    p.returnTargetSeconds = 120;
    const plan = await preview(f, f.settings, options());
    assert.equal(plan.actions[0].returning, true);
    f.settings.treasure.marchSpeedUpWaitSeconds = 0;
    const back = await run(f, f.settings, f.usage);
    assert.equal(back.results[0].step.returning, true);
    assert.equal(back.results[0].status, 'confirmed');
    assert.equal(f.usage.confirmedCounters().treasureFleet1DispatchDiamonds, 20);
    assert.equal(f.usage.confirmedCounters().treasureDispatchSpeedUps, 2);
    assert.equal((await preview(f, f.settings, options())).actions.length, 0, '去回程共享本队每日派遣额度');
    Object.assign(fleet, { state: 1, curGridIdx: 0 });
    await run(f, f.settings, f.usage);
    assert.equal(f.usage.keyRecords()[key].details.active, false);
  });

  await check('仅对已确认的巨轮维修扣钻，跨计费临界与时段前发送均重新核对', async () => {
    const f = treasureFixture(), settings = treasureSettings(), usage = ledger(), p = settings.treasure;
    Object.assign(settings.resources, { allowDiamonds: true, diamondDailyLimit: 40 });
    Object.assign(p, { fleetIds: ['1远征船'], autoRepair: true, repairSpeedUp: true, dailyDiamondLimit: 30,
      fleetSpeedLimits: { '1远征船': { repair: 10, repairSingle: 9, dispatch: 0 } } });
    f.config.tables.SpeedUpRubyCfg = { data: [{ minute: 0, fleet: 10 }, { minute: 60, fleet: 11 }] };
    Object.assign(f.protocol, { SpeedUpRepairRequest: {}, RepairFleetRequest: {}, FleetRepairParamRequest: {},
      FleetRepairParamResponse: {}, AllResourceRequest: {}, AllResourceResponse: {} });
    let ruby = 100, beforeSpeed;
    const fleet = f.state.fleets[0], watcher = watchCityWarSpeed(f.client);
    const readNow = () => Math.floor((Date.now() + (f.client.serverClockOffsetMs || 0)) / 1000);
    const readRepair = () => ({ startTs: readNow(), endTs: readNow() + 35, endDura: fleet.maxDura });
    f.client.emit('message', { name: 'SCSpeedUp', body: { data: [{ type: 4, minutes: 59 }] } });
    f.client.onRequest = name => name === 'AllResourceRequest' ? { list: [{ res: 4, amount: ruby }] } :
      name === 'FleetRepairParamRequest' ? { unitRepairCost: 1, unitRepairTime: 0.5 } : undefined;
    f.client.sendWatch = async (name, body, options) => {
      if (name === 'SpeedUpRepairRequest') beforeSpeed?.();
      for (let i = 0; i < 3; i++) if (!options.beforeSend()) throw Object.assign(Error('样本发送前取消'), { notSent: true });
      f.client.writes.push({ name, body });
      if (name === 'RepairFleetRequest') Object.assign(fleet, { state: 4, repairing: readRepair() });
      else {
        assert.equal(name, 'SpeedUpRepairRequest');
        assert.deepEqual(body.speedUp, { type: 1, useNum: 0 });
        ruby -= 10;
        Object.assign(fleet, { state: 1, durability: fleet.maxDura, repairing: null });
      }
    };
    Object.assign(fleet, { state: 4, durability: 40, repairing: readRepair() });
    const options = () => ({ keys: usage.keyRecords(), usage: usage.snapshot() });
    assert.equal((await preview(f, settings, options())).actions.length, 0, '未建立来源的维修不能扣钻');
    Object.assign(fleet, { state: 1, repairing: null });
    const normal = await run(f, settings, usage);
    assert.equal(normal.results[0]?.step.kind, 'treasureRepair', normal.notes.join('；'));
    assert.equal(ruby, 100);
    assert.equal((await preview(f, settings, options())).actions.length, 0, '逐队单次上限不足');
    p.fleetSpeedLimits['1远征船'].repairSingle = 10;
    const repairStart = fleet.repairing.startTs;
    fleet.repairing.startTs += 1;
    assert.equal((await preview(f, settings, options())).actions.length, 0, '旧维修记账不能加速新的维修');
    fleet.repairing.startTs = repairStart;
    beforeSpeed = () => {
      const hour = (Math.floor((readNow() + 28800) / 3600) + 12) % 24;
      const time = String(hour).padStart(2, '0');
      p.checkWindowEnabled = true;
      p.checkWindows = [time + ':00-' + time + ':01'];
    };
    const cancelled = await run(f, settings, usage);
    assert.equal(cancelled.results[0].status, 'skipped');
    assert.equal(usage.pendingCounters().diamonds ?? 0, 0);
    assert.equal(ruby, 100);
    p.checkWindowEnabled = false;
    beforeSpeed = null;
    const accelerated = await run(f, settings, usage);
    assert.equal(accelerated.results[0].status, 'confirmed');
    assert.equal(watcher.repairMinutes(), 60, '多次发送前检查只预留一次计费分钟');
    assert.equal(usage.confirmedCounters().treasureRepairSpeedUps, 1);
    assert.equal(usage.confirmedCounters().treasureFleet1RepairDiamonds, 10);
    assert.equal(usage.confirmedCounters().treasureDiamonds, 10);
    assert.equal(usage.confirmedCounters().diamonds, 10);
  });

  await check('默认关闭、旧设置与旧版本1导入兼容、严格名单校验', () => {
    assert.equal(defaultSettings().treasure.enabled, false);
    const original = defaultSettings(); delete original.treasure;
    const file = path.join(directory, 'old.json');
    fs.writeFileSync(file, JSON.stringify({ version: 1, accounts: { a: { revision: 7, settings: original } } }));
    const bytes = fs.readFileSync(file);
    assert.equal(loadAutomationSettings('a', { file }).settings.treasure.enabled, false);
    assert.deepEqual(fs.readFileSync(file), bytes);
    const imported = importAutomationSettings({ format: 'crazywaterword-automation', version: 1, settings: original });
    assert.equal(imported.treasure.enabled, false); assert.deepEqual(imported.building, original.building);
    const bad = treasureSettings(); bad.treasure.fleetIds = []; assert.throws(() => validateSettings(bad), /舰队/);
    bad.treasure.fleetIds = ['1远征船']; bad.treasure.follow = true; assert.throws(() => validateSettings(bad), /昵称或角色ID/);
    bad.treasure.followNames = ['甲', '甲']; assert.throws(() => validateSettings(bad), /重复/);
    bad.treasure.followNames = ['甲']; bad.treasure.followPlayerIds = ['9e15']; assert.throws(() => validateSettings(bad), /完整的正整数/);
    bad.treasure.followPlayerIds = ['9007199254740995']; assert.equal(validateSettings(bad).treasure.followPlayerIds[0], '9007199254740995');
    bad.treasure.checkEverySeconds = 0; assert.throws(() => validateSettings(bad), /5–300/);
  });

  await check('真实客户端协议可精确编解码巨轮排名ID与派遣字段', () => {
    const protocol = loadProtocol();
    const id = '9007199254740995';
    const encoded = protocol.TreasureLootRankResponse.encode({ items: [{ playerId: id, nickname: '同行者甲', power: 100, progress: 1, estProgress: 1, rank: 1, guildIdx: 7, avatar: {}, rewardTimes: 0 }] }).finish();
    assert.equal(exactAutomationId(protocol.TreasureLootRankResponse.decode(encoded).items[0].playerId), id);
    const dispatch = protocol.TreasureLootSendFleetsRequest.decode(protocol.TreasureLootSendFleetsRequest.encode({ uid: 71, fleetBuildingIds: ['1远征船'] }).finish());
    assert.equal(dispatch.uid, 71); assert.deepEqual(dispatch.fleetBuildingIds, ['1远征船']);
  });

  await check('实际协议解码的全部只读响应贯穿读取、规划与派遣确认', async () => {
    const f = treasureFixture(), protocol = loadProtocol(), s = treasureSettings(), original = f.client.request;
    f.protocol = protocol;
    f.player = protocol.LoginResponse.decode(protocol.LoginResponse.encode({ result: 0, initSeqNo: 1, playerInfo: f.player }).finish()).playerInfo;
    assert.equal(typeof f.player.worldId, 'object', '登录返回的区服编号是Long，必须覆盖此入口');
    Object.assign(s.treasure, { follow: true, followPlayerIds: ['9007199254740995'], petrolReserve: 1000 });
    f.client.request = async (name, body) => {
      const reply = await original(name, body);
      if (name === 'TreasureLootRankRequest') reply.items = reply.items.map(row => ({ power: 100, progress: 1, estProgress: 1, rank: 1, avatar: {}, rewardTimes: 0, ...row }));
      if (name === 'TreasureLootListRequest') for (const target of reply.treasure) target.reward.asset = target.reward.asset.map(row => ({ type: 1, ...row }));
      const type = protocol[name.replace(/Request$/, 'Response')];
      return type.decode(type.encode(reply).finish());
    };
    const rawBag = await f.client.request('AllItemRequest'); assert.equal(typeof rawBag.items[0].num, 'object');
    const rawTargets = await f.client.request('TreasureLootListRequest'); assert.equal(typeof rawTargets.treasure[0].reward.asset[0].num, 'object');
    const snapshot = await readTreasureLoot(f.client, protocol, f.config, f.player);
    assert.equal(snapshot.reason, ''); assert.equal(snapshot.fuel, 3000); assert.ok(snapshot.targets.every(target => !target.reason));
    assert.equal(snapshot.targets[0].reward[0].num, 1);
    const plan = planTreasureLoot(snapshot, f.config, s); assert.equal(plan.actions.length, 2); assert.equal(plan.actions[0].followPlayerId, '9007199254740995');
    const result = await run(f, s); assert.equal(f.client.writes.length, 2); assert.ok(result.results.every(row => row.status === 'confirmed'));
  });

  await check('登录区服编号的数字、文本和Long得到同一开放条件及派遣键', async () => {
    const protocol = loadProtocol();
    for (const value of [1001001, '1001001', protocol.PlayerInfo.decode(protocol.PlayerInfo.encode({ worldId: 1001001 }).finish()).worldId]) {
      const f = treasureFixture(); f.player.worldId = value;
      const snapshot = await readTreasureLoot(f.client, f.protocol, f.config, f.player);
      assert.equal(snapshot.reason, ''); assert.equal(snapshot.worldId, 1001001);
      assert.equal((await preview(f, treasureSettings())).actions[0].uniqueKey, 'treasure:1001001:72:1');
      const result = await run(f, treasureSettings());
      assert.equal(f.client.writes.length, 2); assert(result.results.every(row => row.status === 'confirmed'));
    }
  });

  await check('真实登录Long贯穿未知派遣后续确认与防重', async () => {
    const f = treasureFixture(), protocol = loadProtocol(), usage = ledger(), settings = treasureSettings();
    f.player = protocol.LoginResponse.decode(protocol.LoginResponse.encode({ playerInfo: f.player }).finish()).playerInfo;
    settings.treasure.fleetIds = ['1远征船'];
    f.client.onSend = async () => {};
    await run(f, settings, usage);
    assert.equal(usage.snapshot().uncertain, 1);
    f.state.fleets[0].treasureLootUid = 72; f.state.fleets[0].state = 2;
    await run(f, settings, usage);
    assert.equal(usage.snapshot().uncertain, 0);
    assert.equal(f.client.writes.length, 1);
  });

  await check('区服异常、缺少开服时间和未到开放日仍拦截并给出具体原因', async () => {
    const cases = [
      [f => { f.player.worldId = '9007199254740993'; }, /无法精确确认.*区服编号/],
      [f => { f.player.worldId = 1001; }, /识别巨轮赛季/],
      [f => { f.config.tables.GameplayOpenCfg.data[0].openDays = []; }, /开放天数/],
      [f => { delete f.player.worldOpenTime; }, /缺少有效.*开服时间/],
      [f => { f.player.worldOpenTime = Math.floor(Date.now() / 1000) + 3600; }, /晚于/],
      [f => { f.player.worldOpenTime = Math.floor(Date.now() / 1000); }, /第 3 天开放/],
    ];
    for (const [change, reason] of cases) {
      const f = treasureFixture(); change(f);
      assert.match((await readTreasureLoot(f.client, f.protocol, f.config, f.player)).reason, reason);
      await run(f, treasureSettings()); assert.equal(f.client.writes.length, 0);
    }
  });

  await check('越界或负数int64数量拒绝规划，不损失精度后继续执行', async () => {
    for (const amount of ['9007199254740993', '-1']) {
      const f = treasureFixture(), protocol = loadProtocol(), original = f.client.request;
      f.client.request = async (name, body) => name === 'AllItemRequest'
        ? protocol.AllItemResponse.decode(protocol.AllItemResponse.encode({ items: [{ itemId: '汽油', num: amount }] }).finish()) : original(name, body);
      assert.equal((await preview(f, treasureSettings())).actions.length, 0);
      const g = treasureFixture(); g.state.targets[0].reward.asset[0].num = protocol.DisplayAsset.decode(protocol.DisplayAsset.encode({ type: 1, id: '紫芯片宝箱', num: amount }).finish()).num;
      g.state.targets = [g.state.targets[0]];
      assert.equal((await preview(g, treasureSettings())).actions.length, 0);
    }
  });

  await check('自动参加只选万吨，按奖励/进度筛选且空名单不擅选舰队', async () => {
    const f = treasureFixture(), s = treasureSettings();
    f.state.targets.push({ ...structuredClone(f.state.targets[1]), uid: 73, color: 4 });
    let p = await preview(f, s); assert.equal(p.actions.length, 2); assert.ok(p.actions.every(a => a.body.uid === 72)); assert.deepEqual(f.client.writes, []);
    s.treasure.rewardItems = ['紫芯片宝箱']; p = await preview(f, s); assert.ok(p.actions.every(a => a.body.uid === 71));
    s.treasure.maxProgress = 20; assert.equal((await preview(f, s)).actions.length, 0);
    s.treasure.fleetIds = []; assert.equal((await preview(f, s)).actions.length, 0);
  });

  await check('跟随当前占领者，精确ID优先且不跟历史排名、同名歧义或自己', async () => {
    const f = treasureFixture(), s = treasureSettings(); Object.assign(s.treasure, { autoJoin: false, follow: true, followPlayerIds: ['9007199254740995'] });
    let p = await preview(f, s); assert.equal(p.actions[0].mode, 'follow'); assert.equal(p.actions[0].body.uid, 71);
    f.state.defenders[71] = []; f.state.targets[0].ownerFleetNum = 0;
    assert.equal((await preview(f, s)).actions.length, 0);
    f.state.defenders[71] = [{ name: '同行者甲', guildIdx: 7 }]; f.state.targets[0].ownerFleetNum = 1;
    f.state.ranks[71].push({ ...f.state.ranks[71][0], playerId: '9007199254740997' });
    assert.equal((await preview(f, s)).actions.length, 0);
    f.state.ranks[71] = [{ playerId: f.player.playerId, nickname: '同行者甲', guildIdx: 7 }];
    s.treasure.followPlayerIds = []; s.treasure.followNames = ['同行者甲'];
    assert.equal((await preview(f, s)).actions.length, 0);
  });

  await check('跟随名单顺序跨货轮生效，名单优先于自动参加且避战更优先', async () => {
    const f = treasureFixture(), s = treasureSettings(); Object.assign(s.treasure, { follow: true, followNames: ['首选同伴', '同行者甲'] });
    f.state.defenders[71].push({ name: '首选同伴', guildIdx: 7 });
    f.state.ranks[71].push({ playerId: '9007199254740997', nickname: '首选同伴', guildIdx: 7 });
    let p = await preview(f, s); assert.equal(p.actions[0].body.uid, 71); assert.equal(p.actions[0].followName, '首选同伴');
    s.treasure.avoidNames = ['首选同伴']; p = await preview(f, s); assert.equal(p.actions.length, 0, '开启跟随时禁止回退到名单外货轮');
    s.treasure.autoJoin = false; assert.equal((await preview(f, s)).actions.length, 0);
  });

  await check('跟随为硬条件，零进度本盟守军可按最新完整ID识别，离开和同名仍阻止', async () => {
    const f=treasureFixture(),s=treasureSettings();Object.assign(s.treasure,{follow:true,autoJoin:true,followPlayerIds:['9007199254740995']});
    const snapshot=await readTreasureLoot(f.client,f.protocol,f.config,f.player);
    snapshot.targets[0].rank=[];snapshot.followMembers=[{id:'9007199254740995',name:'同行者甲'}];
    let p=planTreasureLoot(snapshot,f.config,s);assert.equal(p.actions[0].body.uid,71);assert.equal(p.actions[0].mode,'follow');
    snapshot.followMembers.push({id:'9007199254740996',name:'同行者甲'});assert.equal(planTreasureLoot(snapshot,f.config,s).actions.length,0);
    snapshot.followMembers.pop();snapshot.targets[0].defenders=[];assert.equal(planTreasureLoot(snapshot,f.config,s).actions.length,0);
    s.treasure.follow=false;assert(planTreasureLoot(snapshot,f.config,s).actions.length>0);
  });

  await check('默认避开其他联盟，允许争夺仍不能越过避战名单', async () => {
    const f = treasureFixture(), s = treasureSettings(); f.state.targets = [f.state.targets[0]];
    f.state.targets[0].ownerGuildIdx = 8; f.state.defenders[71][0].guildIdx = 8; f.state.ranks[71][0].guildIdx = 8;
    assert.equal((await preview(f, s)).actions.length, 0);
    s.treasure.allowHostile = true; assert.equal((await preview(f, s)).actions.length, 2);
    s.treasure.avoidNames = ['同行者甲']; assert.equal((await preview(f, s)).actions.length, 0);
  });

  await check('等级、开服日、联盟职务、身份变化和合服都阻止派遣', async () => {
    for (const change of [
      f => { f.player.level = 18; }, f => { f.player.worldOpenTime = Math.floor(Date.now() / 1000); },
      f => { f.player.guildId = '0'; }, f => { f.state.guild.myTitle = 1; },
      f => { f.state.guild.guild.guildId = '9007199254741008'; },
      f => { f.state.merge = { worldIds: [2], matchMaking: true, executeTs: Math.floor(Date.now() / 1000) + 100 }; },
    ]) { const f = treasureFixture(); change(f); await run(f, treasureSettings()); assert.equal(f.client.writes.length, 0); }
  });

  await check('忙碌、驻守、无编队和低耐久舰队不被抢占', async () => {
    for (const change of [
      f => { f.state.fleets[0].state = 2; }, f => { f.state.fleets[0].treasureLootUid = 99; },
      f => { f.state.fleets[0].curGridIdx = 10; }, f => { f.state.fleets[0].chipWar = { rewardTs: 100 }; },
      f => { f.state.fleets[0].durability = 79; }, f => { f.state.fleets[0].maxDura = 0; },
      f => { f.state.buildings[0].fleet.formation.heroPositions = []; }, f => { f.state.buildings[0].level = 0; },
    ]) { const f = treasureFixture(), s = treasureSettings(); s.treasure.fleetIds = ['1远征船']; s.treasure.autoRepair = false; change(f); assert.equal((await preview(f, s)).actions.length, 0); }
  });

  await check('实际协议空闲舰队不因自动作战偏好开启而误判忙碌', async () => {
    const f = treasureFixture(), protocol = loadProtocol(), s = treasureSettings(), read = f.client.request;
    f.state.fleets.forEach(fleet => { fleet.autoFight = { isOn: true, todayTimes: 0 }; });
    f.client.request = async (name, body) => {
      const reply = await read(name, body);
      return name === 'MyFleetsRequest' ? protocol.MyFleetsResponse.decode(protocol.MyFleetsResponse.encode(reply).finish()) : reply;
    };
    const plan = await preview(f, s);
    assert.equal(plan.actions.length, 2);
    assert(plan.fleets.every(row => row.state === '空闲' && row.autoFight === true && row.reason === ''));
    const result = await run(f, s);
    assert(result.results.every(row => row.status === 'confirmed'));
    assert(f.state.fleets.every(fleet => fleet.autoFight.isOn));
    assert(f.client.writes.every(row => row.name === 'TreasureLootSendFleetsRequest'), '不关闭或改写原生自动作战开关');
  });

  await check('自动作战开启时仍按实际行军战斗维修排队状态阻止派遣', async () => {
    for (const [state, reason] of [[2, '行军中'], [3, '战斗中'], [4, '维修中'], [5, '排队中'], [0, '无法识别']]) {
      const f = treasureFixture(), s = treasureSettings(); s.treasure.fleetIds = ['1远征船'];
      Object.assign(f.state.fleets[0], { state, autoFight: { isOn: true } });
      const plan = await preview(f, s); assert.equal(plan.actions.length, 0); assert.match(plan.notes.join(';'), new RegExp(reason));
      await run(f, s); assert.equal(f.client.writes.length, 0);
    }
    const f = treasureFixture(), s = treasureSettings(); s.treasure.fleetIds = ['1远征船'];
    f.state.fleets[0].autoFight = { isOn: true };
    f.client.onRequest = name => { if (name === 'WorldInfoRequest') f.state.fleets[0].state = 2; };
    await run(f, s); assert.equal(f.client.writes.length, 0, '出征前变成行军也不能沿用旧空闲状态');
  });

  await check('没有目标时空闲舰队仍显示空闲，不混同目标与舰队阻断', async () => {
    const f = treasureFixture(), s = treasureSettings(); f.state.targets = [];
    f.state.fleets.forEach(fleet => { fleet.autoFight = { isOn: true }; });
    const plan = await preview(f, s);
    assert.equal(plan.actions.length, 0); assert.deepEqual(plan.notes, ['当前没有可读取的万吨货轮']);
    assert(plan.fleets.every(fleet => fleet.state === '空闲' && !fleet.reason));
  });

  function mixedCargoFixture() {
    const f = treasureFixture(), s = treasureSettings();
    f.protocol.Color = loadProtocol().Color;
    f.config.tables.TreasureLootCfg = structuredClone(getConfig().tables.TreasureLootCfg);
    f.state.targets[0].color = f.protocol.Color.BLUE;
    f.state.targets[1].color = f.protocol.Color.PURPLE;
    return { f, s };
  }
  const readFiltered = (f, s) => readTreasureLoot(f.client, f.protocol, f.config, f.player, { preferences: s.treasure });

  await check('旧配置默认只抢万吨，显式关闭保存和导入后保留，其他设置按原样读取', () => {
    const s = defaultSettings();
    s.treasure.followNames = ['原跟随名单'];
    s.trialAuto.dailyLimit = 3;
    delete s.treasure.onlyTenThousand;
    const file = path.join(directory, 'legacy-filter.json');
    fs.writeFileSync(file, JSON.stringify({ version: 1, accounts: { filter: { revision: 7, settings: s } } }));
    const bytes = fs.readFileSync(file), { settings, revision } = loadAutomationSettings('filter', { file });
    assert.equal(settings.treasure.onlyTenThousand, true);
    assert.deepEqual(settings.treasure.followNames, s.treasure.followNames);
    assert.deepEqual(settings.trialAuto, s.trialAuto);
    assert.deepEqual(fs.readFileSync(file), bytes);
    assert.equal(importAutomationSettings({ format: 'crazywaterword-automation', version: 1, settings: s }).treasure.onlyTenThousand, true);
    settings.treasure.onlyTenThousand = false;
    const saved = saveAutomationSettings('filter', settings, { file, revision });
    assert.equal(loadAutomationSettings('filter', { file }).settings.treasure.onlyTenThousand, false);
    assert.equal(importAutomationSettings(exportAutomationSettings(saved.settings)).treasure.onlyTenThousand, false);
  });

  await check('普通、跟随和地图预览共用货轮类型；关闭时显示真实名称', async () => {
    const { f, s } = mixedCargoFixture(), usage = ledger();
    for (const follow of [false, true]) {
      s.treasure.follow = follow;
      s.treasure.followNames = ['同行者甲'];
      s.treasure.onlyTenThousand = true;
      const state = await readFiltered(f, s);
      assert.deepEqual(state.allUids, [71, 72]);
      assert.equal(planTreasureLoot(state, f.config, s).actions.length, 0);
      s.treasure.onlyTenThousand = false;
      const open = await readFiltered(f, s);
      const plan = planTreasureLoot(open, f.config, s);
      assert(plan.targets.some(row => row.label.startsWith('小型货轮')));
      assert(plan.targets.some(row => row.label.startsWith('中型货轮')));
      assert.equal(plan.actions[0].targetUid, follow ? 71 : 72);
      s.treasure.onlyTenThousand = true;
      assert.equal(planTreasureLoot(open, f.config, s).actions.length, 0, '旧的宽松快照在开启后不可复用来派遣');
    }
    const target = () => readWorldTarget(f.client, f.protocol, f.config, f.player, s, usage, { layer: 'treasure', key: 'treasure-71' });
    const blocked = await target();
    assert.equal(blocked.actions.length, 0);
    assert(blocked.notes.some(note => note.includes('只抢万吨货轮')));
    s.treasure.onlyTenThousand = false;
    assert.match((await target()).actions[0].label, /小型货轮/);
    assert.deepEqual(f.client.writes, []);
    assert.deepEqual(usage.keyRecords(), {});
  });

  await check('类型不明、重复或协议映射冲突的货轮不可派遣', async () => {
    const { f, s } = mixedCargoFixture();
    s.treasure.onlyTenThousand = false;
    f.state.targets[0].color = 99;
    f.config.tables.TreasureLootCfg.data.push({ quality: 'PURPLE', name: '重复配置' });
    assert.equal(planTreasureLoot(await readFiltered(f, s), f.config, s).actions.length, 0);
    f.config.tables.TreasureLootCfg.data.pop();
    f.state.targets[0].color = f.protocol.Color.BLUE;
    f.protocol.Color = { ...f.protocol.Color, ORANGE: f.protocol.Color.PURPLE };
    const plan = planTreasureLoot(await readFiltered(f, s), f.config, s);
    assert.equal(plan.counts.treasures, 1);
    assert(plan.actions.every(row => row.targetUid === 71));
  });

  const bagDisplayId = '展示补给材料';
  const bagIds = ['稀有补给材料', '史诗补给材料', '传说补给材料'];
  function bagFixture() {
    const { f, s } = mixedCargoFixture(), tables = f.config.tables;
    tables.TreasureLootCfg.data.forEach((type, index) => { type.rewardLib = [index + 1]; });
    tables.TreasureLootRewardCfg = { data: bagIds.map((id, index) => ({ libId: index + 1, reward: [id, 1] })) };
    tables.ItemCfg = { data: [
      { id: bagDisplayId, type: '通用', show_name: '垃圾袋' },
      ...[...bagIds, '普通补给材料'].map(id => ({ id, type: '补给材料', show_name: id })),
      { id: '紫芯片宝箱', type: '箱子' },
    ] };
    f.state.targets[0].reward.asset = [{ id: bagIds[0], num: 1 }];
    f.state.targets[1].reward.asset = [{ id: bagIds[1], num: 1 }];
    Object.assign(s.treasure, { onlyTenThousand: false, rewardItems: [bagDisplayId], fleetIds: ['1远征船'] });
    return { f, s };
  }

  await check('旧垃圾袋选择保留原值，真实掉落才匹配泛称，品质选择仍精确', async () => {
    const { f, s } = bagFixture(), catalog = settingsCatalog(f.config);
    assert.deepEqual(catalog.treasureRewards[0], { value: bagDisplayId, label: '垃圾袋（任意品质）' });
    assert.equal(catalog.materials.find(row => row.value === bagDisplayId).label, '垃圾袋');
    assert.deepEqual(catalog.treasureRewards.slice(1, 4).map(row => row.value), bagIds);
    assert.deepEqual(importAutomationSettings(exportAutomationSettings(s), { catalog }).treasure.rewardItems, [bagDisplayId]);
    const generic = treasureRewardFilter(f.config, [bagDisplayId]);
    for (const id of bagIds) assert(generic([{ id }]), id);
    for (const id of [bagDisplayId, '普通补给材料', '紫芯片宝箱']) assert.equal(generic([{ id }]), false, id);
    assert(treasureRewardFilter(f.config, ['普通补给材料'])([{ id: '普通补给材料' }]));
    const combined = [bagDisplayId,bagIds[0]];
    assert.equal(treasureRewardFilter(f.config, combined, 'all')([{id:bagIds[0]},{id:bagIds[0]}]),false);
    assert.equal(treasureRewardFilter(f.config, combined, 'multiple', 2)([{id:bagIds[0]}]),false);
    assert(treasureRewardFilter(f.config, combined, 'all')([{id:bagIds[0]},{id:bagIds[1]}]));
    assert(treasureRewardFilter(f.config, [], 'multiple', 2)([]));
    const exact = treasureRewardFilter(f.config, [bagIds[0]]);
    assert(exact([{ id: bagIds[0] }]));
    assert(!exact([{ id: bagIds[1] }]));
    assert.equal((await preview(f, s)).actions[0].targetUid, 72);
    s.treasure.follow = true; s.treasure.followNames = ['同行者甲'];
    assert.equal((await preview(f, s)).actions[0].targetUid, 71);
    s.treasure.rewardItems = [bagIds[1]];
    const filtered = await preview(f, s);
    assert.equal(filtered.actions.length, 0);
    assert.equal(filtered.targets.find(row => row.label.startsWith('小型货轮')).reason, '奖励不在所选范围');
  });

  await check('奖励掉落变更或发送前切换具体品质，普通与跟随均不发旧计划', async () => {
    for (const follow of [false, true]) for (const gate of ['readback', 'send']) {
      const { f, s } = bagFixture(), usage = ledger();
      s.treasure.follow = follow; s.treasure.followNames = ['同行者甲'];
      const chosen = f.state.targets[follow ? 0 : 1];
      let lists = 0;
      if (gate === 'readback') f.client.onRequest = name => {
        if (name === 'TreasureLootListRequest' && ++lists === 2) chosen.reward.asset = [{ id: '紫芯片宝箱', num: 1 }];
      };
      else f.client.sendWatch = async (_name, _body, { beforeSend }) => {
        s.treasure.rewardItems = [bagIds[2]];
        assert.equal(beforeSend(), false);
        throw Object.assign(new Error('未发送'), { notSent: true });
      };
      const result = await run(f, s, usage);
      assert.ok(result.results.some(row => row.skipped));
      assert.deepEqual(f.client.writes, []);
      assert.deepEqual(usage.keyRecords(), {});
    }
  });

  await check('派遣前货轮类型变化或重新开启筛选时取消，未发送时退回预留', async () => {
    for (const mode of ['settings', 'type', 'send-gate']) {
      const { f, s } = mixedCargoFixture(), usage = ledger();
      s.treasure.fleetIds = ['1远征船'];
      s.treasure.onlyTenThousand = false;
      let listReads = 0;
      f.client.onRequest = name => {
        if (name !== 'TreasureLootListRequest' || ++listReads !== 2) return;
        if (mode === 'settings') s.treasure.onlyTenThousand = true;
        if (mode === 'type') f.state.targets[1].color = f.protocol.Color.BLUE;
      };
      if (mode === 'send-gate') f.client.sendWatch = async (_name, _body, { beforeSend }) => {
        s.treasure.onlyTenThousand = true;
        assert.equal(beforeSend(), false);
        throw Object.assign(new Error('未发送'), { notSent: true });
      };
      await run(f, s, usage);
      assert.equal(f.client.writes.length, 0);
      assert.equal(usage.snapshot().counters.treasureDispatches ?? 0, 0);
      assert.deepEqual(usage.keyRecords(), {});
    }
  });

  await check('汽油共同预算、每日次数和游戏领奖上限同时限制计划', async () => {
    const f = treasureFixture(), s = treasureSettings(); f.state.fuel = 1100; s.treasure.petrolReserve = 600;
    assert.equal((await preview(f, s)).actions.length, 1);
    s.treasure.petrolReserve = 0; s.treasure.dailyDispatchLimit = 2;
    assert.equal((await preview(f, s, { usage: { counters: { treasureDispatches: 1 } } })).actions.length, 1);
    f.state.stats.todayRewardTimes = 3; assert.equal((await preview(f, s)).actions.length, 0);
  });

  await check('首队预留在分配计划前排除，汽油只够一次时交给下一支舰队', async () => {
    for (const fuel of [500, 1000]) {
      const f = treasureFixture(), s = treasureSettings(), usage = ledger();
      f.state.fuel = fuel;
      Object.assign(s.treasure, { follow: true, followNames: ['同行者甲'] });
      reserveDispatch(f.client, 'pirateHunt', ['1远征船']);
      const allowed = id => !dispatchReservationReason(f.client, s, 'follow', id);
      const target = await readWorldTarget(f.client, f.protocol, f.config, f.player, s, usage, {layer:'treasure',key:'treasure-71'});
      assert.deepEqual(target.actions.map(a => a.buildingId), ['2远征船']);
      assert.deepEqual(f.client.writes, []);
      const result = await run(f, s, usage, { canUseFleet: allowed });
      assert.deepEqual(f.client.writes.map(row => row.body.fleetBuildingIds), [['2远征船']]);
      assert.equal(result.results[0].status, 'confirmed');
    }
  });

  await check('完整挂机链路可独立运行巨轮，出征后以舰队目标确认', async () => {
    const f = treasureFixture(), s = treasureSettings(), usage = ledger();
    const flags = nativeTaskValues(s, {});
    const steps = [];
    const outcome = await runLoop(f.client, f.protocol, { config: f.config, player: f.player, rounds: 1, allowMutate: true,
      getSettings: () => s, usageLedger: usage, isEnabled: key => flags[key] === true, onStep: entry => steps.push(entry) });
    assert.equal(f.client.writes.length, 2); assert.ok(outcome.history[0].world.results.every(row => row.status === 'confirmed'));
    assert.equal(usage.snapshot().counters.treasureDispatches, 2); assert.equal(usage.snapshot().uncertain, 0);
    assert.ok(f.client.reads.some(row => row.name === 'WorldInfoRequest'));
    const ship = steps.find(entry => entry.journal && entry.title === '72 号船检查');
    assert(ship && shouldJournalStep(ship));
    assert.match(formatLoopStep(ship), /72 号船检查.*跟随未开启.*1 队已派出.*2 队已派出/);
  });

  await check('万吨检查按船和刷新轮次记录，进度变化本身不重复刷日志', async () => {
    const f = treasureFixture(), s = treasureSettings(), usage = ledger();
    Object.assign(s.treasure, { follow: true, followNames: ['尚未出发的盟友'] });
    f.state.targets = [f.state.targets[0]];
    const journal = createTreasureJournal();
    const entries = [];
    const inspect = () => run(f, s, usage, { onCheck: row => entries.push(...journal(row)) });
    await inspect();
    assert.equal(entries.length, 1);
    assert(shouldJournalStep(entries[0]));
    assert.match(formatLoopStep(entries[0]), /71 号船检查.*跟随未匹配.*未派遣.*等待目标/);
    f.state.targets[0].progress += 1;
    await inspect();
    assert.equal(entries.length, 1);
    f.state.targets[0].progress = s.treasure.maxProgress;
    await inspect();
    assert.equal(entries.length, 2);
    assert.match(entries[1].reason, /占领进度已达到跳过阈值/);
    f.state.stats.nextRefreshTime += 3600;
    await inspect();
    assert.equal(entries.length, 3);
    assert.equal(entries[2].reason, entries[1].reason);
    assert.equal(f.client.writes.length, 0);
    assert.equal(shouldJournalStep({ skipped: true, reason: '普通检查等待' }), false);
  });

  await check('万吨日志区分匹配后未派、发送后待确认与已派出', async () => {
    const f = treasureFixture(), s = treasureSettings(), usage = ledger();
    Object.assign(s.treasure, { follow: true, followNames: ['同行者甲'], fleetIds: ['1远征船'] });
    f.state.targets = [f.state.targets[0]];
    const journal = createTreasureJournal();
    const entries = [];
    const onCheck = row => entries.push(...journal(row));
    await run(f, s, usage, { canUseFleet: () => false, onCheck });
    assert.match(entries[0].reason, /跟随已匹配 同行者甲.*未派.*舰队已预留给其他任务/);
    assert.equal(f.client.writes.length, 0);
    f.client.onSend = () => ({ sent: 1 });
    await run(f, s, usage, { onCheck });
    assert.equal(entries[1].status, 'unknown');
    assert.match(entries[1].reason, /请求已发，结果待确认/);
    assert.doesNotMatch(entries[1].reason, /已派出/);
  });

  await check('目标消失、跟随对象离开或联盟变化发生在复核期间则不发送', async () => {
    for (const kind of ['gone', 'left', 'guild']) {
      const f = treasureFixture(), s = treasureSettings(); s.treasure.fleetIds = ['1远征船']; Object.assign(s.treasure, { autoJoin: false, follow: true, followNames: ['同行者甲'] });
      f.client.onRequest = name => { if (name === 'WorldInfoRequest') { if (kind === 'gone') f.state.targets = []; if (kind === 'left') { f.state.defenders[71] = []; f.state.targets[0].ownerFleetNum = 0; } if (kind === 'guild') f.player.guildId = '9007199254741008'; } };
      await run(f, s); assert.equal(f.client.writes.length, 0, kind);
    }
  });

  await check('巨轮限时检查兼容旧设置，支持多段和跨午夜，时段外不读游戏', async () => {
    const originalNow=Date.now;
    let clock=Date.parse('2026-11-21T00:30:00+08:00');
    Date.now=()=>clock;
    try {
      const f=treasureFixture(), settings=treasureSettings();
      const legacy=defaultSettings();
      delete legacy.treasure.checkWindows;
      delete legacy.treasure.checkWindowEnabled;
      assert.equal(validateSettings(legacy).treasure.checkWindowEnabled,false);
      settings.treasure.checkWindowEnabled=true;
      assert.throws(()=>validateSettings(settings), error=>!!error.fields?.['treasure.checkWindows']);
      settings.treasure.checkWindows=['23:45-00:15','00:32-00:34'];
      assert.deepEqual(validateSettings(settings).treasure.checkWindows,settings.treasure.checkWindows);
      const at=time=>Date.parse('2026-11-21T'+time+':00+08:00')/1000;
      assert(treasureCheckWindow(settings.treasure,at('00:07')).open);
      assert(!treasureCheckWindow(settings.treasure,at('00:15')).open);
      assert.equal(treasureCheckWindow(settings.treasure,clock/1000).nextAt,at('00:32'));
      const closed=await run(f,settings);
      assert.match(closed.notes[0],/不在万吨巨轮检查时段/);
      assert.deepEqual(f.client.reads,[]);
      const plan=await preview(f,settings);
      assert.deepEqual(plan.actions,[]);
    } finally { Date.now=originalNow; }
  });

  await check('限时时段之间唤醒巨轮检查，时段结束前重新校验发送资格', async () => {
    const originalNow=Date.now;
    const start=Date.parse('2026-11-21T00:14:30+08:00');
    let clock=start;
    Date.now=()=>clock;
    try {
      const f=treasureFixture(), settings=treasureSettings(), usage=ledger(), stop={aborted:false};
      settings.treasure.fleetIds=['1远征船'];
      settings.treasure.checkEverySeconds=300;
      settings.treasure.checkWindowEnabled=true;
      settings.treasure.checkWindows=['23:45-00:15','00:16-00:17'];
      const sentAt=[], fleet=f.state.fleets[0];
      f.client.onSend=(_,body)=>{
        sentAt.push(clock-start);
        Object.assign(fleet,{state:2,treasureLootUid:body.uid});
        if(sentAt.length===2) stop.aborted=true;
        return {};
      };
      const flags=nativeTaskValues(settings,{});
      await runLoop(f.client,f.protocol,{config:f.config,player:f.player,rounds:2,everyMs:600000,allowMutate:true,
        stop,getSettings:()=>settings,usageLedger:usage,isEnabled:key=>flags[key]===true,
        sleep:async ms=>{clock+=ms; Object.assign(fleet,{state:1,treasureLootUid:0});}});
      assert.deepEqual(sentAt,[0,90000]);

      clock=start;
      const g=treasureFixture(), guardLedger=ledger();
      g.client.sendWatch=async (name,body,{beforeSend})=>{
        clock+=31000;
        assert.equal(beforeSend(),false);
        throw Object.assign(Error('时段结束，未发送'),{notSent:true});
      };
      const result=await run(g,settings,guardLedger);
      assert.equal(result.results[0].status,'skipped');
      assert.deepEqual(g.client.writes,[]);
      assert.equal(guardLedger.snapshot().counters.treasureDispatches??0,0);
    } finally { Date.now=originalNow; }
  });

  await check('轮间按巨轮间隔检查，暂停后不再继续派遣', async () => {
    const originalNow = Date.now; let clock = originalNow(); const started = clock;
    Date.now = () => clock;
    try {
      const f = treasureFixture(), s = treasureSettings(), usage = ledger(), stop = { aborted: false };
      s.treasure.fleetIds = ['1远征船']; f.state.targets = [f.state.targets[0]];
      const flags = nativeTaskValues(s, {}), sentAt = []; let refreshed = false;
      f.client.onSend = (_, body) => { sentAt.push(clock - started); f.state.fleets[0].treasureLootUid = body.uid; f.state.fleets[0].state = 2; f.state.fuel -= 500; if (sentAt.length === 2) stop.aborted = true; return {}; };
      await runLoop(f.client, f.protocol, { config: f.config, player: f.player, rounds: 2, everyMs: 60000, allowMutate: true,
        stop, getSettings: () => s, usageLedger: usage, isEnabled: key => flags[key] === true,
        sleep: async ms => { clock += ms; if (!refreshed) { refreshed = true; f.state.fleets[0].state = 1; f.state.fleets[0].treasureLootUid = 0;
          f.state.targets[0] = { ...f.state.targets[0], uid: 73 }; f.state.defenders[73] = f.state.defenders[71]; f.state.ranks[73] = f.state.ranks[71]; } },
      });
      assert.deepEqual(sentAt, [0, 15000]); assert.equal(stop.aborted, true); assert.equal(f.client.writes.length, 2);
    } finally { Date.now = originalNow; }
  });

  await check('主轮繁忙时先读货轮，业务节点重新核对目标再派遣', async () => {
    const f=treasureFixture(), settings=treasureSettings(), usage=ledger(), controller=new AbortController();
    const arriving=f.state.targets[1];
    f.state.targets=[];
    settings.treasure.fleetIds=['1远征船'];
    settings.treasure.checkEverySeconds=120;
    settings.schedule.mail=true;
    let enterMail, releaseMail, scanned, inRead=false;
    const entered=new Promise(resolve=>{enterMail=resolve;});
    const waitMail=new Promise(resolve=>{releaseMail=resolve;});
    const backgroundRead=new Promise(resolve=>{scanned=resolve;});
    f.client.interleaveRead=async(work,{whileCurrent})=>{
      if (!whileCurrent()) return;
      inRead=true;
      try { return await work(); } finally { inRead=false; }
    };
    f.client.onRequest=async name=>{
      if(name==='EmailBoxRequest'){enterMail();await waitMail;return{email:[]};}
      if(inRead){
        assert(['TreasureLootStatsRequest','TreasureLootListRequest'].includes(name));
        if(name==='TreasureLootListRequest')scanned();
      }
    };
    const job=runLoop(f.client,f.protocol,{config:f.config,player:f.player,rounds:1,allowMutate:true,
      stop:controller.signal,getSettings:()=>settings,usageLedger:usage,isEnabled:key=>key==='mail'});
    let timeout;
    const deadline=new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('主轮或独立读任务未到达')),3000);});
    try {
      await Promise.race([entered,deadline]);
      f.state.targets=[arriving];
      f.client.emit('message',{name:'SCTreasureLootRefresh',body:{nextRefreshTime:f.state.stats.nextRefreshTime}});
      await Promise.race([backgroundRead,deadline]);
      assert.deepEqual(f.client.writes,[]);
      await new Promise(resolve=>setImmediate(resolve));
      assert.match(fleetScanView(f.client,'万吨巨轮').note,/已扫描货轮/);
      f.state.targets=[{...arriving,uid:73}];
      f.state.defenders[73]=f.state.defenders[arriving.uid];
      f.state.ranks[73]=f.state.ranks[arriving.uid];
      releaseMail();
      await job;
      assert.deepEqual(f.client.writes.map(row=>row.body.uid),[73]);
    } finally {
      clearTimeout(timeout);
      controller.abort(); releaseMail();
      await job;
    }
  });

  await check('派遣前关闭、暂停及预约后的取消均不发送也不占次数', async () => {
    for (const kind of ['disabled', 'paused', 'reserved']) {
      const f = treasureFixture(), s = treasureSettings(), usage = ledger(); let enabled = true;
      f.client.onRequest = name => { if (name === 'WorldInfoRequest') { if (kind === 'disabled') s.treasure.enabled = false; if (kind === 'paused') enabled = false; } };
      if (kind === 'reserved') { const original = usage.reserve; usage.reserve = (...args) => { const ticket = original(...args); enabled = false; return ticket; }; }
      await run(f, s, usage, { enabled: () => enabled }); assert.equal(f.client.writes.length, 0);
      assert.equal(usage.snapshot().counters.treasureDispatches ?? 0, 0); assert.equal(usage.snapshot().uncertain, 0);
    }
  });

  await check('关闭反复攻占时相同舰队与货轮跨轮、重启与换日不重复派遣', async () => {
    const f = treasureFixture(), s = treasureSettings(); s.treasure.fleetIds = ['1远征船']; s.treasure.repeatAttack = false; f.state.targets = [f.state.targets[0]];
    const file = path.join(directory, 'restart-ledger.json'); let now = Date.parse('2026-11-03T15:59:00Z');
    let usage = ledger({ file, now: () => now }); await run(f, s, usage); assert.equal(f.client.writes.length, 1);
    f.state.fleets[0].state = 1; f.state.fleets[0].treasureLootUid = 0;
    usage = createUsageLedger('测试账号', { file, now: () => now }); await run(f, s, usage); assert.equal(f.client.writes.length, 1);
    now += 120000; assert.equal(usage.snapshot().counters.treasureDispatches, undefined); await run(f, s, usage); assert.equal(f.client.writes.length, 1);
  });

  await check('发送结果未知保留次数/汽油和舰队防重，后续读取可确认', async () => {
    const f = treasureFixture(), s = treasureSettings(), usage = ledger(); s.treasure.fleetIds = ['1远征船'];
    f.client.onSend = () => { throw new Error('回执连接中断'); };
    let result = await run(f, s, usage); assert.equal(result.results[0].status, 'unknown');
    assert.equal(usage.snapshot().counters.treasureDispatches, 1); assert.equal(usage.pendingCounters().treasurePetrol, 500);
    await run(f, s, usage); assert.equal(f.client.writes.length, 1);
    f.state.fleets[0].treasureLootUid = 72; f.state.fleets[0].state = 2;
    await run(f, s, usage); assert.equal(usage.snapshot().uncertain, 0); assert.equal(usage.pendingCounters().treasurePetrol, undefined);
  });

  await check('首次跟随证据跨换日与拒绝保留，复派限定同队同船和当前名单', async () => {
    const f = treasureFixture(), s = treasureSettings();
    const followedId = '9007199254740995', file = path.join(directory, 'follow-restart.json');
    let now = Date.parse('2026-11-03T15:59:59Z');
    let usage = ledger({ file, now: () => now });
    Object.assign(s.treasure, { autoJoin: false, follow: true, repeatAttack: true,
      followPlayerIds: [followedId], fleetIds: ['1远征船'] });
    const key = treasureFollowKey(f.player.worldId, 71, '1远征船');
    const first = await run(f, s, usage);
    assert.equal(first.results[0].status, 'confirmed');
    assert.equal(usage.keyRecords()[key]?.details.followPlayerId, followedId);

    Object.assign(f.state.fleets[0], { state: 1, treasureLootUid: 0 });
    Object.assign(f.state.targets[0], { ownerGuildIdx: 0, ownerFleetNum: 0 });
    f.state.defenders[71] = [];
    now += 2000;
    usage = createUsageLedger('测试账号', { file, now: () => now });
    s.treasure.fleetIds.push('2远征船');
    f.client.onSend = (request) => { throw Object.assign(new Error('模拟拒绝'), { prompt: {}, request }); };
    const rejected = await run(f, s, usage);
    assert.equal(rejected.results[0].status, 'rejected');
    assert.equal(usage.keyRecords()[key]?.confirmed, true);

    s.treasure.followPlayerIds = [];
    assert.equal((await run(f, s, usage)).results.length, 0);
    s.treasure.followPlayerIds = [followedId];
    f.client.onSend = null;
    const repeated = await run(f, s, usage);
    assert.deepEqual(repeated.results.map(row => [row.step.buildingId, row.step.targetUid, row.status]),
      [['1远征船', 71, 'confirmed']]);
  });

  await check('每次重新跟随要求名单成员仍在本轮货轮，关闭常规参加也能重新接续', async () => {
    const f = treasureFixture(), s = treasureSettings(), usage = ledger();
    Object.assign(s.treasure, { follow:true, followMode:'eachTime', autoJoin:false, repeatAttack:true,
      followNames:['同行者甲'], fleetIds:['1远征船'] });
    assert.equal((await run(f, s, usage)).results[0].status, 'confirmed');
    Object.assign(f.state.fleets[0], { state:1, treasureLootUid:0 });
    Object.assign(f.state.targets[0], { ownerGuildIdx:0, ownerFleetNum:0 });
    const defenders = f.state.defenders[71];
    f.state.defenders[71] = [];
    assert.equal((await preview(f, s, {keys:usage.keyRecords()})).actions.length, 0);
    assert.equal((await run(f, s, usage)).results.length, 0);
    assert.equal(f.client.writes.length, 1);
    f.state.defenders[71] = defenders;
    Object.assign(f.state.targets[0], { ownerGuildIdx:7, ownerFleetNum:1 });
    const repeated = await run(f, s, usage);
    assert.equal(repeated.results[0].status, 'confirmed');
    assert.equal(repeated.results[0].step.followPhase, 'defending');
    assert.equal(f.client.writes.length, 2);
  });

  await check('每次重新跟随不使用本次行军快照中已缺失的跟随对象', async () => {
    const f=treasureFixture(), s=treasureSettings(), usage=ledger();
    Object.assign(s.treasure,{follow:true,followMode:'eachTime',autoJoin:false,followNames:['同行者甲'],fleetIds:['1远征船']});
    Object.assign(f.state.targets[0],{ownerGuildIdx:0,ownerFleetNum:0});
    f.state.defenders[71]=[];
    const time=Math.floor(Date.now()/1000);
    const departing={state:2,buildingId:'2远征船',targetGridIdx:f.state.targets[0].gridIdx,treasureLootUid:71,
      moveStartTs:time-5,moveEndTs:time+90,owner:{playerId:'9007199254740995',nickname:'同行者甲',guildId:f.player.guildId}};
    let current=true;
    f.client.onRequest=name=>name==='WorldInfoRequest'?{fleets:current?[departing]:[]}:undefined;
    assert.equal((await preview(f,s)).actions[0].followPhase,'departing');
    current=false;
    assert.equal((await run(f,s,usage)).results.length,0);
    assert.equal(f.client.writes.length,0);
  });

  await check('同编号换刷新轮次或位置后，旧跟随不能复派，本轮重新匹配后才首次出征', async () => {
    for (const change of ['刷新轮次', '位置']) {
      const f = treasureFixture(), s = treasureSettings(), usage = ledger();
      Object.assign(s.treasure, { autoJoin: false, follow: true, repeatAttack: true,
        followNames: ['同行者甲'], fleetIds: ['1远征船'] });
      assert.equal((await run(f, s, usage)).results[0].status, 'confirmed');
      const firstKey = treasureFollowKey(f.player.worldId, 71, '1远征船');
      assert.equal(usage.keyRecords()[firstKey].details.nextRefreshTime, f.state.stats.nextRefreshTime);
      Object.assign(f.state.fleets[0], { state: 1, treasureLootUid: 0 });
      const { ownerGuildIdx, ownerFleetNum, progress } = f.state.targets[0];
      const oldDefenders = f.state.defenders[71], oldRanks = f.state.ranks[71];
      Object.assign(f.state.targets[0], { ownerGuildIdx: 0, ownerFleetNum: 0, progress: 0 });
      f.state.defenders[71] = []; f.state.ranks[71] = [];
      if (change === '刷新轮次') {
        f.state.stats.nextRefreshTime += 3600;
        f.client.emit('message', { name:'SCTreasureLootRefresh', body:f.state.stats });
      } else f.state.targets[0].gridIdx += 1;
      assert.match((await run(f, s, usage)).notes.join('\n'), /未匹配指定跟随玩家/);
      assert.equal(f.client.writes.length, 1, change);
      assert.equal(usage.confirmedCounters().treasurePetrol, 500);

      s.treasure.repeatAttack = false;
      Object.assign(f.state.targets[0], { ownerGuildIdx, ownerFleetNum, progress });
      f.state.defenders[71] = oldDefenders; f.state.ranks[71] = oldRanks;
      const renewed = await run(f, s, usage);
      assert.deepEqual(renewed.results.map(row => [row.step.followPhase, row.step.repeatFollow, row.status]),
        [['defending', false, 'confirmed']]);
      assert.equal(usage.confirmedCounters().treasurePetrol, 1000);
      assert.equal(usage.keyRecords()[firstKey].details.targetGridIdx, f.state.targets[0].gridIdx);
    }
  });

  await check('缺少刷新标记的旧跟随和刷新前出发的缓存舰队都不会授权本轮派遣', async () => {
    const f = treasureFixture(), s = treasureSettings(), usage = ledger();
    Object.assign(s.treasure, { autoJoin: false, follow: true, repeatAttack: true,
      followNames: ['同行者甲'], fleetIds: ['1远征船'] });
    await readTreasureLoot(f.client, f.protocol, f.config, f.player, { preferences: s.treasure });
    const time = Math.floor(Date.now() / 1000);
    const lead = { buildingId: '1远征船', state: 2, treasureLootUid: 71, targetGridIdx: 400,
      moveStartTs: time - 20, moveEndTs: time + 200,
      owner: { playerId: '9007199254740995', nickname: '同行者甲', guildId: f.player.guildId } };
    f.client.emit('message', { name: 'SCFleet', body: { fleets: [lead] } });
    f.state.stats.nextRefreshTime += 3600;
    Object.assign(f.state.targets[0], { ownerGuildIdx: 0, ownerFleetNum: 0, progress: 0 });
    f.state.defenders[71] = []; f.state.ranks[71] = [];
    usage.confirm(usage.reserve({}, {}, {}, { uniqueKey: treasureFollowKey(f.player.worldId, 71, '1远征船'), details: {
      kind:'treasureFollow', targetGridIdx:400, followName:'同行者甲', followPhase:'defending',
    } }));
    assert.equal((await run(f, s, usage)).results.length, 0);
    assert.equal(f.client.writes.length, 0);
  });

  await check('计划和复核之间刷新，即使本轮也有同一个跟随对象也须重算', async () => {
    const f = treasureFixture(), s = treasureSettings();
    Object.assign(s.treasure, { autoJoin: false, follow: true, repeatAttack: true,
      followNames: ['同行者甲'], fleetIds: ['1远征船'] });
    let reads = 0;
    f.client.onRequest = name => {
      if (name === 'TreasureLootStatsRequest' && ++reads === 2) f.state.stats.nextRefreshTime += 3600;
    };
    assert.equal((await run(f, s)).results[0].skipped, true);
    assert.equal(f.client.writes.length, 0);
  });

  await check('没有确认回包不假报成功，明确服务器拒绝才释放预约', async () => {
    const f = treasureFixture(), s = treasureSettings(), usage = ledger(); s.treasure.fleetIds = ['1远征船'];
    f.client.onSend = () => ({}); let result = await run(f, s, usage);
    assert.equal(result.results[0].status, 'unknown'); assert.equal(result.results[0].sent, true); assert.equal(usage.snapshot().uncertain, 1);
    const g = treasureFixture(), second = ledger(); g.client.onSend = () => { const error = new Error('无权限'); error.prompt = {}; error.request = 'TreasureLootSendFleetsRequest'; throw error; };
    result = await run(g, s, second); assert.equal(result.results[0].status, 'rejected'); assert.equal(second.snapshot().uncertain, 0);
    assert.equal(second.snapshot().counters.treasureDispatches, 0); assert.deepEqual(second.keyRecords(), {});
  });

  await check('换日中的确认与明确拒绝不会留下错误防重状态', () => {
    let now = Date.parse('2026-11-03T15:59:59Z'); const usage = ledger({ now: () => now });
    const first = usage.reserve({ treasureDispatches: 1 }, {}, {}, { uniqueKey: 'treasure:1001001:71:1' });
    const second = usage.reserve({ treasureDispatches: 1 }, {}, {}, { uniqueKey: 'treasure:1001001:71:2' });
    now += 2000; usage.confirm(first); usage.cancel(second);
    assert.equal(usage.keyRecords()['treasure:1001001:71:1'].confirmed, true); assert.equal(usage.hasKey('treasure:1001001:71:2'), false);
    assert.deepEqual(usage.snapshot().counters, {});
  });

  await check('未知派遣预算跨午夜与重启保留，旧回执不改当天次数', async () => {
    let now = Date.parse('2026-11-03T15:59:59Z');
    const file = path.join(directory, 'unknown-midnight.json');
    let usage = createUsageLedger('测试账号', { file, now: () => now });
    const ticket = usage.reserve({ treasureDispatches: 1, treasurePetrol: 500 }, {}, {}, { uniqueKey: 'treasure:1001001:71:1' });
    const f = treasureFixture(), s = treasureSettings(); f.state.fuel = 1000; s.treasure.petrolReserve = 500;
    const checkPlan = () => preview(f, s, { usage: usage.snapshot(), keys: usage.keyRecords(), pendingFuel: usage.pendingCounters().treasurePetrol ?? 0 });
    assert.equal((await checkPlan()).actions.length, 0);
    now += 2000; usage = createUsageLedger('测试账号', { file, now: () => now });
    assert.deepEqual(usage.snapshot().counters, {}); assert.equal(usage.snapshot().uncertain, 1); assert.equal(usage.pendingCounters().treasurePetrol, 500);
    assert.equal((await checkPlan()).actions.length, 0);
    const today = usage.reserve({ treasureDispatches: 1, treasurePetrol: 500 }, {}, {}, { uniqueKey: 'treasure:1001001:72:2' });
    usage.confirm(ticket);
    assert.equal(usage.snapshot().counters.treasureDispatches, 1); assert.equal(usage.pendingCounters().treasurePetrol, 500); assert.equal(usage.snapshot().uncertain, 1);
    usage.cancel(today); assert.equal(usage.snapshot().counters.treasureDispatches, 0); assert.equal(usage.snapshot().uncertain, 0);
    const later = usage.reserve({ treasureDispatches: 1, treasurePetrol: 500 }, {}, {}, { uniqueKey: 'treasure:1001001:73:1' });
    now += 86400000;
    const current = usage.reserve({ treasureDispatches: 1 }, {}, {}, { uniqueKey: 'treasure:1001001:74:2' });
    usage.cancel(later); assert.equal(usage.snapshot().counters.treasureDispatches, 1); assert.equal(usage.hasKey('treasure:1001001:73:1'), false);
    usage.confirm(current); assert.equal(usage.snapshot().uncertain, 0);
  });

  await check('跨日未知派遣由后续舰队状态确认时释放预算且不增加当天计数', async () => {
    let now = Date.parse('2026-11-03T15:59:59Z'); const usage = ledger({ now: () => now });
    const f = treasureFixture(), s = treasureSettings(); s.treasure.fleetIds = ['1远征船'];
    usage.reserve({ treasureDispatches: 1, treasurePetrol: 500 }, {}, {}, { uniqueKey: treasureDispatchKey(f.player.worldId, 71, '1远征船') });
    now += 2000; f.state.fleets[0].treasureLootUid = 71; f.state.fleets[0].state = 2;
    await run(f, s, usage);
    assert.deepEqual(usage.snapshot().counters, {}); assert.equal(usage.snapshot().uncertain, 0); assert.equal(usage.pendingCounters().treasurePetrol, undefined);
    assert.equal(f.client.writes.length, 0);
  });

  await check('并发检查只发送一轮，关闭总开关完全不请求游戏', async () => {
    const f = treasureFixture(), s = treasureSettings(), usage = ledger();
    await Promise.all([run(f, s, usage), run(f, s, usage)]); assert.equal(f.client.writes.length, 2);
    const g = treasureFixture(); s.treasure.enabled = false; await run(g, s); assert.deepEqual(g.client.reads, []); assert.deepEqual(g.client.writes, []);
  });

  await check('真实库存暂未回写时，同轮预算仍保留已派出舰队的费用', async () => {
    const f = treasureFixture(); let s = treasureSettings(); f.state.fuel = 1000;
    f.client.onSend = (_, body) => {
      f.state.fleets.find(row => row.buildingId === body.fleetBuildingIds[0]).treasureLootUid = body.uid;
      s = structuredClone(s); s.treasure.petrolReserve = 400;
      return {};
    };
    await run(f, s, ledger(), { getSettings: () => s }); assert.equal(f.client.writes.length, 1);
  });

  await check('世界配置预览与保存不出征，按账号隔离并兼容原接口', async () => {
    process.env.CW_DATA_DIR = directory;
    const { saveStore, DATA_DIR } = await import('../src/accounts.mjs'); assert.equal(DATA_DIR, directory);
    saveStore({ activeId: '巨轮甲', accounts: ['巨轮甲', '巨轮乙'].map(id => ({ id, label: id, url: 'ws://127.0.0.1:1', login: {}, automation: { enabled: false, paused: true } })) });
    await bindConsoleFixtureGuests();
    const { createConsole } = await import('../src/server.mjs'); const app = createConsole({ port: 0 }); await app.listen();
    const origin = 'http://127.0.0.1:' + app.server.address().port;
    const api = async (account, route, body) => { const res = await fetch(origin + route + '?account=' + encodeURIComponent(account), body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); return { status: res.status, body: await res.json() }; };
    try {
      const original = fs.readFileSync(path.join(directory, 'accounts.json'));
      const initial = (await api('巨轮甲', '/api/settings')).body;
      const s = initial.settings; Object.assign(s.treasure, { enabled: true, follow: true, followNames: ['同行者甲'], fleetIds: ['1远征船'], minDurabilityPercent: 80 });
      const saved = await api('巨轮甲', '/api/settings', { settings: s, revision: initial.revision, baseRevision: initial.baseRevision }); assert.equal(saved.status, 200);
      assert.equal((await api('巨轮乙', '/api/settings')).body.settings.treasure.enabled, false);
      const f = treasureFixture(), session = app.sessions.get('巨轮甲'); session.client = f.client; session.player = f.player; session.paused = false;
      const response = await api('巨轮甲', '/api/settings/preview', { settings: s, category: 'world' });
      assert.equal(response.status, 200); assert.equal(response.body.scopeLabel, '万吨巨轮'); assert.equal(response.body.actions[0].kind, 'treasureDispatch');
      f.state.fuel = 500;
      s.treasure.fleetIds = ['1远征船', '2远征船'];
      reserveDispatch(f.client, 'pirateHunt', ['1远征船']);
      const reserved = await api('巨轮甲', '/api/settings/preview', { settings: s, category: 'world' });
      assert.equal(reserved.status, 200);
      assert.equal(reserved.body.actions.length, 1);
      assert.match(reserved.body.actions[0].label, /舰队 2 队/);
      assert.deepEqual(f.client.writes, []); assert.equal(session.loop.running, false);
      assert.deepEqual(fs.readFileSync(path.join(directory, 'accounts.json')), original);
      assert.deepEqual(Object.keys(exportAutomationSettings(s)), ['format', 'version', 'settings']);
      session.paused = true;
      assert.equal((await api('巨轮甲', '/api/settings/preview', { settings: s, category: 'world' })).status, 400);
    } finally { await app.close(); }
  });
} finally {
  const report = { at: new Date().toISOString(), kind: '巨轮受控数据与隔离接口验证，未操作真实游戏', total: results.length, passed: results.filter(row => row.passed).length, results };
  const file = path.join(parent, 'result-' + Date.now() + '.json'); fs.writeFileSync(file, JSON.stringify(report, null, 2));
  const resolved = fs.realpathSync(directory);
  if (path.dirname(resolved) !== fs.realpathSync(parent) || !path.basename(resolved).startsWith('run-')) throw new Error('临时测试目录边界校验失败，未清理');
  fs.rmSync(resolved, { recursive: true });
  console.log(`巨轮专项：${report.passed}/${report.total} 组通过`); console.log(file);
  if (report.passed !== report.total) process.exitCode = 1;
}
