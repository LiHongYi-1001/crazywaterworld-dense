// 参数功能专项验证。仅使用受控数据与本机虚构账号，不连接游戏、不读取真实凭据。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { EventEmitter } from 'node:events';
import { defaultSettings, newAccountSettings, hasExtraWork, validateSettings, saveAutomationSettings, loadAutomationSettings, exportAutomationSettings, importAutomationSettings, createUsageLedger, beijingDay, nativeTaskValues, applyNativeTask } from '../src/automation-settings.mjs';
import { createActionGuard, budgetPreview, exactAutomationId, automationWireId, nativePreferenceEnabled } from '../src/automation-policy.mjs';
import { automationControlView, setAutomationControl } from '../src/automation-controls.mjs';
import { planWorld, runWorld } from '../src/world.mjs';
import { surveyBaseAutomation, planBaseAutomation, runBaseAutomation, basePlanStatus, watchBasePushes, gameSeason, previewNativeAutomation } from '../src/base-automation.mjs';
import { planHeroes } from '../src/heroes.mjs';
import { DAILY_DRIVERS, runDailies } from '../src/dailies.mjs';
import { serviceCargo } from '../src/cargo.mjs';
import { serviceBoats } from '../src/boats.mjs';
import { loadProtocol } from '../src/proto.mjs';
import { runLoop } from '../src/loop.mjs';
import { settingsUiRules } from '../src/automation-settings.mjs';

import { createTestArtifactDirectory } from './test-artifacts.mjs';
const parent = createTestArtifactDirectory('parameter-test-runs');
const directory = fs.mkdtempSync(path.join(parent, 'run-'));
const results = [];
const check = async (name, action) => {
  try { await action(); results.push({ name, passed: true }); console.log('通过：' + name); }
  catch (error) { results.push({ name, passed: false, error: error.stack }); console.error('失败：' + name + '\n' + error.stack); }
};
const table = data => ({ data });
const config = { tables: {
  BuildingCfg: table([{ buildingType: '食品厂', name: '食品厂' }, { buildingType: '仓库', name: '仓库' }, { buildingType: '农田', name: '农田' }]),
  BuildingUnlockCfg: table([{ buildingId: '2仓库', buildingType: '仓库', playerLevel: 1, curPeople: 0, condition: [], consume: [['建筑蓝图', 3]] }]),
  BuildingUpgradeCfg: table([{ buildingType: '仓库', level: 1, effect: [] }, { buildingType: '仓库', level: 2, playerLevel: 1, curPeople: 0, condition: [], effect: [], consume: [['建筑蓝图', 3]], costTime: 30 }]),
  BuildingProduceCfg: table([{ itemId: '产品甲', buildType: '食品厂', unlockLevel: 1, costItem: [['木材', 1]], produceTime: 60 }, { itemId: '产品乙', buildType: '食品厂', unlockLevel: 1, costItem: [['木材', 1]], produceTime: 100 }]),
  FarmlandPlantCfg: table([{ id: '小麦', material: ['小麦种子', 1], time: 60, produceNum: 5 }, { id: '玉米', material: ['玉米种子', 1], time: 90, produceNum: 5 }]),
  MuseumExploreTimeFactorCfg: table([{ factor: 1, playerLevel: 1 }, { factor: 2, playerLevel: 30 }, { factor: 3, playerLevel: 40 }]),
  MuseumExpeditionStageCfg: table([{ stageId: 1, areaLevelReq: [], name: '灯塔' }, { stageId: 2, areaLevelReq: [], name: '图书馆' }]),
  MuseumExpeditionTeamCfg: table([{ playerLevel: 28, teamCount: 1 }]),
  MuseumExpeditionConditionCfg: table([{ conditionId: 1, heroCount: 1 }]),
  MuseumAreaIndicatorCfg: table([{ areaId: 1, level: 1, areaLevel: 1, upgradeCost: ['人气币', 100] }]),
  MuseumAreaCfg: table([{ areaId: 1, level: 2, playerLevelReq: 30, costArr: [['建筑蓝图', 2]] }]),
  MuseumAchievementCfg: table([{ score: 100, rewards: [] }]),
  PetSpeciesCfg: table([{ spId: 1, name: '海豚' }]),
  PetBreedCfg: table([{ petId: '蓝宠物1', spId: 1, season: 1, quality: 'BLUE', cost: [['基因甲', 2], ['GOLD', 10]] }]),
  OfflineParamCfg: table([{ paramName: '点金价格', paramValue: 10 }, { paramName: '免费点金次数', paramValue: 1 }]),
  EventChoiceCfg: table([{ eventId: 1007, title: '发现海上资源补给', option2: '建造居民房' }, { eventId: 1001, title: '其他事件' }]),
} };
function building(type, properties = {}) { return { buildingId: '1' + type, type, level: 1, factory: null, farm: null, product: [], buildStartTime: 0, buildFinishTime: 0, population: 0, ...properties }; }
function survey(stock = {}, buildings = [], orders = []) {
  const inventory = new Map(Object.entries(stock));
  return { now: 10000, serverNow: 10000, player: { level: 36 }, have: id => inventory.get(id) ?? 0, stock: inventory,
    buildings, factories: buildings.filter(b => b.factory), orders, notes: [], weekOrder: new Map(), cargoOrder: new Map(), orderCheckError: '',
    orderOfTheDay: { orderNum: 0, rewardedNum: 0 }, stockCap: 50, factorySlots: 1, population: 100, futurePopulation: 100, maxPopulation: 1000, autoFarming: false,
    autoProduceEndTime: 0, autoProduceForever: false, cropIds: new Set(['小麦', '玉米']), floaters: [], fleets: [] };
}
function quiet() {
  const settings = defaultSettings();
  settings.building.build = settings.building.upgrade = settings.building.speedUp = false;
  settings.factory.produce = settings.factory.speedUp = false;
  settings.resident.enabled = false;
  return settings;
}
function order(index, requirements) { return { index, orderKey: 'order-' + index, workerId: 1, textId: 1, workerName: '测试居民', requirements, missing: requirements,
  rewardExp: 700, rewardGold: 200, isSpecial: false, refreshTime: 0 }; }
function extra(world, properties = {}) { return { now: world.now, player: world.player, world, notes: [], museum: null, heroes: [], pets: [], choices: [], raids: [], choiceObserved: true, ...properties }; }

function boatFixture(stock = {}) {
  const cfg = structuredClone(config);
  cfg.tables.BuildingCfg.data.push(...['潜水船', '探险船'].map(buildingType => ({ buildingType, name: buildingType })));
  cfg.tables.BuildingUpgradeCfg.data[0].effect = [['资源储量上限', 9000]];
  for (const [prefix, unlock] of [['Dive', '自动潜水'], ['Salvage', '自动拾荒']]) {
    cfg.tables[prefix + 'ParamCfg'] = table([{ paramName: unlock, paramValue: 2 }]);
    cfg.tables[prefix + 'LevelCfg'] = table([{ level: 2, reduceTime: 90, warehouse: 200 }]);
  }
  const buildings = ['仓库', '潜水船', '探险船'].map(type => building(type));
  const water = { building: buildings, workerOrder: [], divingLevel: { level: 2 }, salvageLevel: { level: 2 } };
  const state = survey(stock, buildings);
  state.divingLevel = water.divingLevel;
  const reads = [], writes = [];
  const client = new EventEmitter();
  client.connected = true;
  const protocol = loadProtocol();
  let capacity = 10800, onOpen, beforeOpen;
  let onWater;
  client.request = async (name, body, response, timeout, options) => {
    if (name === 'DivingRequest') {
      assert.equal(options.beforeSend(), true);
      const decoded = protocol[name].decode(protocol[name].encode(body).finish());
      writes.push({ name, body: decoded });
      return { reward: decoded.reward };
    }
    if (name === 'EndSalvageRequest') {
      assert.equal(options.beforeSend(), true);
      writes.push({ name, body: protocol[name].decode(protocol[name].encode(body).finish()) });
      return { rewards: { asset: [{ id: '塑料', num: 20 }] } };
    }
    if (name === 'AntiqueRecruitRequest') {
      beforeOpen?.();
      if (!options.beforeSend()) throw Object.assign(Error('已取消'), { notSent: true });
      const decoded = protocol[name].decode(protocol[name].encode(body).finish());
      writes.push({ name, body: decoded });
      if (onOpen) return onOpen();
      state.stock.set('保险箱钥匙', state.have('保险箱钥匙') - 1);
      return { reward: [{ antiqueId: '测试藏品' }] };
    }
    reads.push(name);
    if (name === 'GameEffectRequest') return { effects: [{ id: 16, value: capacity }] };
    if (name === 'OnWaterRequest') return onWater ? onWater() : water;
    if (name === 'AllItemRequest') return { items: [...state.stock].map(([itemId, num]) => ({ itemId, num })) };
    if (name === 'AllResourceRequest') return { list: [] };
    if (name === 'MyResFieldsRequest') return {};
    if (name === 'MyFleetsRequest') return { fleets: [] };
    throw Error('隔离样本未声明读取 ' + name);
  };
  client.sendWatch = async (name, body, options) => {
    assert.equal(name, 'BeginSalvageRequest');
    assert.equal(options.beforeSend(), true);
    protocol[name].decode(protocol[name].encode(body).finish());
    writes.push({ name, body });
  };
  return { cfg, state, water, client, protocol, reads, writes, setCapacity: value => { capacity = value; },
    setOnOpen: callback => { onOpen = callback; }, setBeforeOpen: callback => { beforeOpen = callback; },
    setOnWater: callback => { onWater = callback; } };
}

try {
  await check('输入类型、未知字段、互斥开关和导入边界', () => {
    const initial = defaultSettings(); assert.deepEqual(validateSettings(initial).building, initial.building);
    const a = defaultSettings(); a.resources.diamondDailyLimit = -1; assert.throws(() => validateSettings(a), /整数/);
    const b = defaultSettings(); b.building.enabled = 'false'; assert.throws(() => validateSettings(b), /true 或 false/);
    const c = defaultSettings(); c.farm.customPlant = true; assert.throws(() => validateSettings(c), /只能开启一种/);
    const d = defaultSettings(); d.factory.demandPriority = []; d.factory.speedUpSources = ['cargo']; assert.throws(() => validateSettings(d), /加速来源/);
    assert.throws(() => validateSettings(JSON.parse('{"__proto__":{"polluted":true}}'), { partial: true }), /不支持/);
    assert.equal({}.polluted, undefined);
    const document = exportAutomationSettings(initial); assert.deepEqual(Object.keys(document), ['format', 'version', 'settings']);
    assert.deepEqual(importAutomationSettings(document), validateSettings(initial));
    assert.throws(() => importAutomationSettings({ ...document, accounts: [] }), /不能包含账号或凭据/);
    const changed = applyNativeTask(initial, 'collect', false); assert.equal(changed.building.collect, false); assert.equal(changed.factory.gain, false);
    assert.equal(nativeTaskValues(changed, {}).collect, false);
  });

  await check('按账号保存、版本冲突与损坏文件不覆盖', () => {
    const file = path.join(directory, 'settings.json');
    const a = defaultSettings(); a.building.keepBlueprints = 25;
    saveAutomationSettings('a', a, { file, revision: 0 });
    const b = defaultSettings(); b.building.keepBlueprints = 80;
    saveAutomationSettings('b', b, { file, revision: 0 });
    assert.equal(loadAutomationSettings('a', { file }).settings.building.keepBlueprints, 25);
    assert.equal(loadAutomationSettings('b', { file }).settings.building.keepBlueprints, 80);
    const bytes = fs.readFileSync(file); assert.throws(() => saveAutomationSettings('a', b, { file, revision: 0 }), /其他页面更新/); assert.deepEqual(fs.readFileSync(file), bytes);
    const broken = path.join(directory, 'broken.json'); fs.writeFileSync(broken, '{bad');
    assert.throws(() => loadAutomationSettings('a', { file: broken }), /停止/); assert.equal(fs.readFileSync(broken, 'utf8'), '{bad');
  });

  await check('旧采集配置沿用已有开关并默认每轮一把，新上限支持保存、导入和校验', () => {
    const settings = defaultSettings();
    settings.gather.diving = settings.gather.keyOpen = true;
    const old = exportAutomationSettings(settings);
    delete old.settings.gather.keyOpenPerRound;
    delete old.settings.gather.enabled;
    const file = path.join(directory, 'gather-legacy.json');
    fs.writeFileSync(file, JSON.stringify({ version: 1, accounts: { sample: { revision: 8, settings: old.settings } } }));
    const before = fs.readFileSync(file);
    const loaded = loadAutomationSettings('sample', { file });
    assert.equal(loaded.revision, 8);
    assert.deepEqual(loaded.settings.gather, settings.gather);
    assert.deepEqual(fs.readFileSync(file), before);
    assert.deepEqual(importAutomationSettings(old).gather, settings.gather);
    settings.gather.keyOpenPerRound = 0;
    assert.equal(saveAutomationSettings('sample', settings, { file, revision: 8 }).settings.gather.keyOpenPerRound, 0);
    settings.gather.keyOpenPerRound = 2;
    assert.throws(() => validateSettings(settings), /0–1/);
  });

  await check('采集总开关保留细项，关闭时采集、养成和独立开箱都不拟执行', async () => {
    const settings = quiet();
    Object.assign(settings.gather,{fishing:true,fishBook:true,diving:true,salvage:true,floaters:true,antiqueFloaters:true,
      upgradeFishing:true,upgradeDiving:true,upgradeSalvage:true,keyOpen:true});
    const paused = setAutomationControl(settings,'gather.enabled',false);
    assert.deepEqual(paused.gather,{...settings.gather,enabled:false});
    assert.deepEqual(setAutomationControl(paused,'gather.enabled',true).gather,settings.gather);
    const relevant=['autoFish','autoDive','autoSalvage','floaters','antiqueFloaters','fishEnhance','diveEnhance','salvageEnhance','fishBook','diveKey'];
    assert.ok(relevant.every(key=>!nativePreferenceEnabled(paused,key)));
    assert.ok(automationControlView(paused).find(x=>x.key==='gather.keyOpen').blockedBy.includes('采集总开关'));
    const f = boatFixture({保险箱钥匙:3});
    assert.deepEqual(planBaseAutomation(extra(f.state),f.cfg,paused).actions,[]);
    const preview=await previewNativeAutomation(f.client,f.cfg,f.state.player,paused,nativeTaskValues(paused,{}),f.state,{counters:{}});
    assert.deepEqual(preview.actions,[]);
    assert.deepEqual(f.reads,[]);
    assert.deepEqual(f.writes,[]);
  });

  await check('每日额度持久化、跨账号、跨日、未知结果和发送前取消', () => {
    const file = path.join(directory, 'usage.json'); let now = Date.parse('2026-11-02T15:59:00Z');
    const a = createUsageLedger('a', { file, now: () => now });
    const ticket = a.reserve({ diamonds: 70 }, { diamonds: 100 });
    assert.equal(a.snapshot().uncertain, 1);
    const restarted = createUsageLedger('a', { file, now: () => now });
    assert.throws(() => restarted.reserve({ diamonds: 31 }, { diamonds: 100 }), /今日上限/);
    assert.equal(createUsageLedger('b', { file, now: () => now }).snapshot().counters.diamonds, undefined);
    a.confirm(ticket); assert.equal(a.snapshot().uncertain, 0); assert.equal(a.snapshot().counters.diamonds, 70);
    const noSend = a.reserve({ diamonds: 20 }, { diamonds: 100 }); a.cancel(noSend); assert.equal(a.snapshot().counters.diamonds, 70);
    assert.throws(() => a.reserve({ residentOrders: 1 }, { residentOrders: 5 }, { residentOrders: 5 }), /今日上限/);
    now += 120000; assert.equal(beijingDay(now), '2026-11-03'); assert.deepEqual(a.snapshot().counters, {});
  });

  await check('订单完整用量、禁用材料、阈值、每日上限和刷新开关', () => {
    const settings = quiet(); settings.resident.enabled = true;
    const state = survey({ 产品甲: 2 }, [], [order(0, [{ id: '产品甲', num: 2 }]), order(1, [{ id: '产品甲', num: 2 }])]);
    assert.equal(planWorld(state, { config, settings }).actions.filter(a => a.kind === 'finishOrder').length, 1);
    settings.resident.skipProduction = true;
    assert.equal(planWorld(state, { config, settings }).orderDecisions[1].status, 'filtered');
    settings.resident.skipProduction = false;
    settings.resident.blockedMaterials = ['产品甲']; assert.equal(planWorld(state, { config, settings }).actions.length, 0);
    settings.resident.reroll = true; assert.equal(planWorld(state, { config, settings }).actions.filter(a => a.kind === 'denyOrder').length, 2);
    settings.resident.blockedMaterials = []; settings.resident.reroll = false; settings.resident.minExp = 800;
    assert.equal(planWorld(state, { config, settings }).actions.length, 0);
    settings.resident.minExp = 0; settings.resident.minGold = 300; assert.equal(planWorld(state, { config, settings }).actions.length, 0);
    settings.resident.minGold = 0; settings.resident.dailyCap = 1;
    assert.equal(planWorld(state, { config, settings, usage: { counters: { residentOrders: 1 } } }).actions.length, 0);
    state.orderOfTheDay.orderNum = 1; assert.equal(planWorld(state, { config, settings }).actions.length, 0);
  });

  await check('生产优先级排序、清空来源与禁用工厂实际改变计划', () => {
    const settings = quiet(); settings.resident.enabled = true; settings.factory.produce = true; settings.factory.keepStock = 0;
    const factory = building('食品厂', { factory: { factoryQ: [], finishedProducts: [] } });
    const state = survey({ 木材: 20 }, [factory], [order(0, [{ id: '产品乙', num: 1 }])]); state.cargoOrder.set('产品甲', 1);
    settings.factory.demandPriority = ['resident', 'cargo'];
    assert.equal(planWorld(state, { config, settings }).actions.find(a => a.kind === 'startProduce')?.body.productId, '产品乙');
    settings.factory.demandPriority = ['cargo', 'resident'];
    assert.equal(planWorld(state, { config, settings }).actions.find(a => a.kind === 'startProduce')?.body.productId, '产品甲');
    settings.factory.demandPriority = []; assert.ok(!planWorld(state, { config, settings }).actions.some(a => a.kind === 'startProduce'));
    settings.factory.demandPriority = ['cargo']; settings.factory.disabledTypes = ['食品厂'];
    assert.ok(!planWorld(state, { config, settings }).actions.some(a => a.kind === 'startProduce'));
  });

  await check('建筑禁用、蓝图保留、加速器共用保留量', () => {
    const settings = quiet(); settings.building.build = true;
    const plot = building('仓库', { buildingId: '2仓库', level: 0 });
    const state = survey({ 建筑蓝图: 5 }, [plot]); settings.building.keepBlueprints = 3;
    assert.ok(!planWorld(state, { config, settings }).actions.some(a => a.kind === 'build'));
    settings.building.keepBlueprints = 2; assert.equal(planWorld(state, { config, settings }).actions.filter(a => a.kind === 'build').length, 1);
    settings.building.disabledTypes = ['仓库']; assert.ok(!planWorld(state, { config, settings }).actions.some(a => a.kind === 'build'));
    const active = survey({ 加速器: 5 }, [building('仓库', { buildFinishTime: 20000 }), building('食品厂', { factory: { factoryQ: [{ idx: 1, productId: '产品甲', finishTime: 20000 }], finishedProducts: [] } })]);
    settings.building.speedUp = true; settings.factory.speedUp = true; settings.resources.keepAccelerators = 3;
    const speed = planWorld(active, { config, settings, allowSpeedUp: true }).actions.filter(a => a.kind.startsWith('speedUp'));
    assert.equal(speed.reduce((sum, step) => sum + step.body.speedUp.useNum, 0), 2);
  });

  await check('建筑预览跳过满级和等级门槛，保留人口限制', () => {
    const state = survey({}, [
      ...['已满级', '角色受限', '前置受限', '人口受限'].map(type=>building(type)),
      building('待建仓库', { level:0 }),
    ]);
    const cfg = { tables:{
      BuildingUnlockCfg:table([{buildingId:'1待建仓库',buildingType:'待建仓库',playerLevel:99,curPeople:420}]),
      BuildingUpgradeCfg:table([
        {buildingType:'已满级',level:1},
        {buildingType:'角色受限',level:2,playerLevel:99},
        {buildingType:'前置受限',level:2,condition:[['指标楼',10]]},
        {buildingType:'人口受限',level:2,curPeople:420},
      ]),
    } };
    const plan = planWorld(state,{config:cfg,enabled:key=>key==='build'||key==='upgrade'});
    assert.equal(plan.actions.length,0);
    assert.equal(plan.upgradeReasons.length,1);
    assert.match(plan.upgradeReasons[0],/需要人口 420/);
    assert(!plan.notes.some(note=>note.includes('待建仓库')));
  });

  await check('工厂加速跳过没有结束时间的排队项，保留正常加速与排产', () => {
    const settings = quiet();
    settings.factory.produce = true;
    settings.resources.keepAccelerators = 3;
    const first = building('食品厂', { factory: { factoryQ: [
      { idx: 101, productId: '产品甲' },
      { idx: 1, productId: '产品甲', finishTime: 10061 },
    ], finishedProducts: [] } });
    const second = building('食品厂', { buildingId: '2食品厂', factory: { factoryQ: [
      { idx: 2, productId: '产品乙', finishTime: 10180 },
    ], finishedProducts: [] } });
    const state = survey({ 加速器: 7, 木材: 20 }, [first, second]);
    state.factorySlots = 3;
    const production = plan => plan.actions.filter(a => a.kind === 'startProduce');
    const baseline = production(planWorld(state, { config, settings }));
    assert.ok(baseline.length > 0);
    settings.factory.speedUp = true;
    const plan = planWorld(state, { config, settings, allowSpeedUp: true });
    assert.deepEqual(production(plan), baseline);
    const preview = budgetPreview(plan.actions, state.stock, settings);
    const speed = preview.actions.filter(a => a.kind === 'speedUpProduce');
    assert.deepEqual(speed.map(a => [a.body.buildingId, a.body.index, a.costs[0].num]), [
      ['1食品厂', 1, 2], ['2食品厂', 2, 2],
    ]);
  });

  await check('已满足的来源不抢优先级，按来源加速不消耗无关额度', () => {
    const settings = quiet(); settings.resident.enabled = true; settings.factory.produce = true; settings.factory.keepStock = 0;
    settings.factory.demandPriority = ['cargo', 'resident', 'museum'];
    const factory = building('食品厂', { factory: { factoryQ: [], finishedProducts: [] } });
    const state = survey({ 木材: 20 }, [factory], [order(0, [{ id: '产品乙', num: 1 }])]); state.cargoOrder.set('产品甲', 1); state.factorySlots = 3;
    const extraDemand = [{ source: 'museum', requirements: [{ id: '产品甲', num: 2 }] }];
    assert.deepEqual(planWorld(state, { config, settings, extraDemand }).actions.filter(a => a.kind === 'startProduce').map(a => a.body.productId), ['产品甲', '产品乙', '产品甲']);
    const stocked = survey({ 产品甲: 1, 加速器: 5 }, [building('食品厂', { factory: { factoryQ: [{ idx: 0, productId: '产品甲', finishTime: 20000 }], finishedProducts: [] } })]); stocked.cargoOrder.set('产品甲', 1);
    settings.factory.produce = false; settings.factory.speedUpSources = ['cargo'];
    assert.ok(!planWorld(stocked, { config, settings, extraDemand, allowSpeedUp: true }).actions.some(a => a.kind === 'speedUpProduce'));
    settings.factory.speedUpSources = ['museum'];
    assert.ok(planWorld(stocked, { config, settings, extraDemand, allowSpeedUp: true }).actions.some(a => a.kind === 'speedUpProduce'));
  });

  await check('仅来源加速通过真实标志转换、需求读取和挂机执行链路', async () => {
    let settings = quiet();
    settings.schedule = Object.fromEntries(Object.keys(settings.schedule).map(key => [key, false]));
    settings.loop.tasks = settings.loop.dailies = false;
    settings.dailies.enabled = settings.resident.rewards = false;
    settings.building.collect = settings.building.finish = settings.factory.gain = false;
    settings.factory.demandPriority = ['cargo'];
    settings.factory.speedUpSources = ['cargo'];
    settings.factory.keepStock = 0;
    settings.resources.keepAccelerators = 2;
    assert.equal(settings.factory.produce, false);
    assert.equal(settings.cargo.enabled, false);
    let flags = nativeTaskValues(settings, {});
    assert.equal(flags.speedUp, true);
    assert.equal(flags.startProduce, false);
    assert.equal(flags.cargo, false);
    const factory = building('食品厂', { factory: { factoryQ: [{ idx: 0, productId: '产品甲', finishTime: Math.floor(Date.now() / 1000) + 600 }], finishedProducts: [] } });
    const responses = new Map([
      ['OnWaterRequest', { building: [factory], workerOrder: [] }],
      ['AllItemRequest', { items: [{ itemId: '加速器', num: 5 }] }],
      ['AllResourceRequest', { list: [] }], ['MyResFieldsRequest', {}], ['MyFleetsRequest', { fleets: [] }],
      ['WeekInfoRequest', { week: [] }], ['WeekOrderInfoRequest', {}],
      ['CargoShipsRequest', { ship: [{ index: 1, status: 0, orderItem: [{ asset: { id: '产品甲', num: 1 }, filled: false }] }] }],
    ]);
    const protocol = { SpeedUpFactoryProduceRequest: {} };
    for (const name of responses.keys()) { protocol[name] = {}; protocol[name.replace(/Request$/, 'Response')] = {}; }
    const reads = [], writes = [];
    const client = new EventEmitter(); client.connected = true;
    client.request = async name => { reads.push(name); assert.ok(responses.has(name), '不应读取 ' + name); return structuredClone(responses.get(name)); };
    client.sendWatch = async (name, body) => { writes.push({ name, body }); return {}; };
    const options = { config, player: { level: 36 }, rounds: 1, allowMutate: true,
      isEnabled: key => flags[key] === true, getSettings: () => settings };
    const result = await runLoop(client, protocol, options);
    assert.ok(reads.includes('CargoShipsRequest'), '关闭自动贸易和新增排产时仍须读取来源需求');
    assert.deepEqual(writes, [{ name: 'SpeedUpFactoryProduceRequest', body: { buildingId: '1食品厂', index: 0, speedUp: { type: 2, useNum: 3 } } }]);
    assert.equal(result.history[0].world.results[0].ok, true);
    settings = applyNativeTask(settings, 'speedUp', false);
    assert.deepEqual(settings.factory.demandPriority, ['cargo']);
    assert.deepEqual(settings.factory.speedUpSources, []);
    assert.equal(settings.building.speedUp, false); assert.equal(settings.factory.speedUp, false); assert.equal(settings.farm.speedUp, false);
    flags = nativeTaskValues(settings, {}); assert.equal(flags.speedUp, false);
    reads.length = 0; writes.length = 0;
    await runLoop(client, protocol, options);
    assert.deepEqual(reads, []); assert.deepEqual(writes, []);
    const farmOnly = structuredClone(settings); farmOnly.farm.enabled = farmOnly.farm.speedUp = true;
    assert.equal(nativeTaskValues(farmOnly, {}).speedUp, true);
    assert.equal(applyNativeTask(farmOnly, 'speedUp', false).farm.speedUp, false);
  });

  await check('农田自定义顺序、水位和收割独立开关', () => {
    const settings = quiet(); settings.farm.enabled = true; settings.farm.autoPlant = false; settings.farm.customPlant = true;
    settings.farm.crops = [{ id: '小麦', target: 0 }, { id: '玉米', target: 10 }];
    const state = survey({ 小麦种子: 5, 玉米种子: 5 }, [building('农田')]);
    const planted = planWorld(state, { config, settings }).actions.find(a => a.request === 'FarmPlantRequest');
    assert.equal(planted.body.args[0].productId, '玉米');
    state.buildings[0].farm = { productId: '玉米', ripeTime: 9000 };
    settings.farm.harvest = false; assert.ok(!planWorld(state, { config, settings }).actions.some(a => a.request === 'FarmHarvestRequest'));
    settings.farm.harvest = true; assert.ok(planWorld(state, { config, settings }).actions.some(a => a.request === 'FarmHarvestRequest'));
  });

  await check('博物馆地图、实际解锁倍数、指南累计上限与事件白名单', () => {
    const settings = quiet(); settings.museum.enabled = true; settings.museum.factor = 3; settings.museum.maps = ['2'];
    const state = survey({ 产品甲: 20, 博物馆加速: 10, 人气币: 1000, 建筑蓝图: 20 });
    const snapshot = extra(state, { museum: { topPopularity: 0, claimedAchievements: [], exhibitions: [{ exhibitionId: 1, level: 1, keywordLevels: [0, 0, 0] }], exploreStages: [1, 2].map(stageId => ({ stageId, expedition: { endTime: 0, conditionId: 1, cost: { asset: [{ id: '产品甲', num: 2 }] } } })) }, heroes: [{ heroId: '甲', power: 100 }] });
    const steps = planBaseAutomation(snapshot, config, settings).actions;
    const start = steps.find(a => a.kind === 'museumStart'); assert.equal(start.body.stageId, 2); assert.equal(start.body.factor, 2); assert.equal(settings.museum.factor, 3);
    settings.museum.useGuide = true; settings.museum.dailyGuideLimit = 2; snapshot.museum.exploreStages[1].expedition.endTime = 20000;
    const guide = planBaseAutomation(snapshot, config, settings, { counters: { museumGuides: 1 } }).actions.find(a => a.kind === 'museumGuide'); assert.equal(guide.body.useNum, 1);
    assert.ok(!planBaseAutomation(snapshot, config, settings, { counters: { museumGuides: 2 } }).actions.some(a => a.kind === 'museumGuide'));
    settings.events.enabled = true; snapshot.choices = [{ uid: '10', eventId: 1007 }, { uid: '11', eventId: 1001 }];
    const events = planBaseAutomation(snapshot, config, settings).actions.filter(a => a.kind === 'choiceEvent'); assert.equal(events.length, 2); assert.deepEqual(events[0].body, { uid: '10', optionIndex: 2 });
  });

  await check('指南按目标星级和实际省时分配，末本低于门槛不消耗，所有已返航地图照常结算', () => {
    const cfg=structuredClone(config), settings=quiet(), world=survey({博物馆加速:3});
    cfg.tables.MuseumStageStarCfg=table([{star:1,exploreValue:0},{star:2,exploreValue:50}]);
    cfg.tables.MuseumExpeditionRewardCfg=table([{stageId:2,star:2,randomRewards:[['目标碎片',1]],randomRewardWeights:[1]}]);
    Object.assign(settings.museum,{enabled:true,useGuide:true,dailyGuideLimit:1,targetFragments:['目标碎片'],guideTargetOnly:true,maps:[]});
    const mk=(stageId,seconds)=>({stageId,progress:50,expedition:{startTime:world.now-600,endTime:world.now+seconds,heroIds:[]}});
    const stages=[mk(1,30),mk(2,1700),mk(3,-1)];
    const snapshot=extra(world,{museum:{exploreStages:stages,exhibitions:[],claimedAchievements:[]}});
    const plan=(used=0)=>planBaseAutomation(snapshot,cfg,settings,{counters:{museumGuides:used}}).actions;
    const guides=(used=0)=>plan(used).filter(s=>s.kind==='museumGuide').map(s=>s.body);
    assert.deepEqual(guides(),[{stageId:2,useNum:1}]);
    assert.deepEqual(plan().filter(s=>s.kind==='museumComplete').map(s=>s.body.stageId),[3]);
    assert.deepEqual(guides(1),[]);
    stages[1].progress=0;
    assert.deepEqual(guides(),[]);
    settings.museum.guideTargetOnly=false;
    assert.deepEqual(guides(),[{stageId:2,useNum:1}]);
    settings.museum.maps=['1'];
    assert.deepEqual(guides(),[{stageId:1,useNum:1}]);
    settings.museum.guideMinMinutes=1;
    assert.deepEqual(guides(),[]);
    settings.museum.maps=['2']; settings.museum.dailyGuideLimit=3;
    stages[1].expedition.endTime=world.now+1859;
    assert.deepEqual(guides(),[{stageId:2,useNum:1}]);
    stages[1].expedition.endTime++;
    assert.deepEqual(guides(),[{stageId:2,useNum:2}]);
    const legacy=exportAutomationSettings(defaultSettings());
    delete legacy.settings.museum.guideMinMinutes;delete legacy.settings.museum.guideTargetOnly;
    assert.equal(importAutomationSettings(legacy).museum.guideMinMinutes,0);
    assert.equal(importAutomationSettings(legacy).museum.guideTargetOnly,true);
  });

  await check('指南发送前跨过末本门槛、已返航、掉落星级变化或目标设置变化时释放预占', async () => {
    for (const mode of ['末本不足','已返航','星级已变','新目标','可加速']) {
      const now=Math.floor(Date.now()/1000), cfg=structuredClone(config), settings=quiet(), world=survey({博物馆加速:3});
      cfg.tables.MuseumStageStarCfg=table([{star:1,exploreValue:0},{star:2,exploreValue:50}]);
      cfg.tables.MuseumExpeditionRewardCfg=table([{stageId:2,star:2,randomRewards:[['目标碎片',1]],randomRewardWeights:[1]}]);
      Object.assign(settings.museum,{enabled:true,useGuide:true,guideTargetOnly:true,targetFragments:['目标碎片'],maps:[],guideMinMinutes:1,dailyGuideLimit:3});
      const expedition={startTime:now-600,endTime:now+1870,factor:1,heroIds:['甲']};
      const stage={stageId:2,progress:55,expedition};
      const museum={exploreStages:[stage],exhibitions:[],claimedAchievements:[]};
      const player={worldId:'2002001001',playerId:'901',level:40};
      const snapshot=extra(world,{now,player,museum}), plan=planBaseAutomation(snapshot,cfg,settings);
      const guide=plan.actions.find(s=>s.kind==='museumGuide');assert.equal(guide.body.useNum,2);
      if (mode==='星级已变') stage.progress=0;
      if (mode==='新目标') settings.museum.targetFragments=['其他碎片'];
      const ledger=createUsageLedger('qa',{file:path.join(directory,'museum-guide-'+mode+'.json')});
      let books=3,writes=0;
      const client={connected:true,serverClockOffsetMs:0,async request(name,body,response,timeout,opts) {
        if (name==='MuseumInfoRequest') return structuredClone(museum);
        if (name==='AllItemRequest') return {items:[{itemId:'博物馆加速',num:books}]};
        assert.equal(name,'MuseumSpeedUpExploreRequest');
        if (mode==='末本不足') this.serverClockOffsetMs=15000;
        if (mode==='已返航') this.serverClockOffsetMs=2000000;
        if (!opts.beforeSend()) throw Object.assign(Error('发送前取消'),{notSent:true});
        writes++; books-=body.useNum; expedition.endTime=now;
        return {expedition};
      }};
      const [result]=await runBaseAutomation(client,loadProtocol(),cfg,{actions:[guide]},{getSettings:()=>settings,ledger,player});
      const sent=mode==='可加速';
      assert.equal(result.ok,sent,mode);
      assert.equal(writes,sent?1:0,mode);
      assert.equal(ledger.snapshot().counters.museumGuides??0,sent?2:0,mode);
      assert.equal(ledger.pendingCounters().museumGuides??0,0,mode);
    }
  });

  await check('博物馆优先用推荐英雄并按派遣上限计算倍数与消耗', () => {
    const settings = quiet();
    Object.assign(settings.museum, { enabled:true, factorMode:'recommended', maxDispatches:1, fullRecommendedFactor:3, partialRecommendedFactor:2 });
    const current = { tables:{...config.tables,
      MuseumExpeditionTeamCfg:table([{playerLevel:28,teamCount:2}]),
      MuseumExpeditionConditionCfg:table([{conditionId:1,heroCount:1,heroStar:3,heroQualityIndex:2,careerLimit:'输出',factionLimit:''}]),
      HeroCfg:table([{id:'推荐甲',quality:'PURPLE',career:'输出'},{id:'推荐乙',quality:'PURPLE',career:'输出'},{id:'非推荐',quality:'ORANGE',career:'治疗'}]),
    }};
    const world = survey({产品甲:100});
    world.player.level=40;
    const snapshot = extra(world, {
      heroes:[{heroId:'推荐甲',star:5,power:40},{heroId:'推荐乙',star:2,exclusive:{star:1},power:50},{heroId:'非推荐',star:10,power:200}],
      museum:{exploreStages:[1,2].map(stageId=>({stageId,expedition:{endTime:0,conditionId:1,cost:{asset:[{id:'产品甲',num:2}]}}}))},
    });
    const starts = planBaseAutomation(snapshot,current,settings).actions.filter(row=>row.kind==='museumStart');
    assert.equal(starts.length,1); assert.equal(starts[0].body.factor,3); assert.deepEqual(starts[0].body.heroIds,['推荐乙']);
    assert.equal(starts[0].costs[0].num,6);
    snapshot.heroes = [snapshot.heroes[2]];
    assert(!planBaseAutomation(snapshot,current,settings).actions.some(row=>row.kind==='museumStart'));
    settings.museum.noRecommendedFallback = true;
    assert.equal(planBaseAutomation(snapshot,current,settings).actions.find(row=>row.kind==='museumStart').body.factor,1);
  });

  await check('点金按游戏当天付费次数补差且受钻石预算限制', () => {
    const settings = quiet(); settings.gold.enabled = true; settings.gold.times = 3; settings.resources.allowDiamonds = true; settings.resources.diamondDailyLimit = 15;
    const snapshot = extra(survey({ RUBY: 100 }), { gold: { info: { paidTimes: 1, maxPaidTimes: 7 } } });
    const action = planBaseAutomation(snapshot, config, settings).actions.find(a => a.kind === 'paidGold'); assert.equal(action.body.times, 1); assert.equal(action.costs[0].num, 10);
    assert.ok(!planBaseAutomation(snapshot, config, settings, { counters: { diamonds: 10 } }).actions.some(a => a.kind === 'paidGold'));
    snapshot.gold.info.paidTimes = 3; assert.ok(!planBaseAutomation(snapshot, config, settings).actions.some(a => a.kind === 'paidGold'));
    const driver = DAILY_DRIVERS[1006].evaluate({ task: { targetProgress: 5, progress: 0 }, probe: () => ({ info: { freeTimes: 1, paidTimes: 3, maxPaidTimes: 7 } }), config, ruby: 100, settings });
    assert.equal(driver.actions?.length ?? 0, 0);
    settings.gold.times = 0;
    assert.notEqual(settingsUiRules().numbers['gold.times'].zeroUnlimited,true);
    snapshot.gold.info.paidTimes = 0;
    assert(!planBaseAutomation(snapshot, config, settings).actions.some(a => a.kind === 'paidGold'));
    const daily = freeTimes => DAILY_DRIVERS[1006].evaluate({task:{targetProgress:5,progress:0},
      probe:()=>({info:{freeTimes,paidTimes:0,maxPaidTimes:7}}),config,ruby:100,settings});
    assert.equal(daily(1).actions?.length ?? 0,0);
    assert(daily(0).actions?.length > 0 && daily(0).actions.every(action=>action.body.free === true));
  });

  await check('数字帮助区分不限、停用、继承、自动分配和组合规则', () => {
    const source=fs.readFileSync(new URL('../src/settings-ui.js',import.meta.url),'utf8');
    const helper=runInNewContext(source.slice(source.indexOf('const configZeroHints='),source.indexOf('const configGroups = ['))
      +'\nconfigNumericFieldHelp');
    const help=(key,kind='number',options={})=>helper({key,kind,...options},settingsUiRules().numbers[key]);
    assert.match(help('gold.times'),/0 表示不自动付费点金/);
    const unlimited=help('resources.diamondDailyLimit','number',{help:'填 0 表示禁止自动花钻石。结果未知占用额度。'});
    assert.match(unlimited,/0 表示不设此项上限/);
    assert.doesNotMatch(unlimited,/禁止自动花钻石/);
    assert.match(help('reconnect.intervalSeconds'),/至少 1 秒/);
    assert.match(help('factory.refillRules','factoryRefillRules'),/补至 0 无效.*留空.*仓容/);
    assert.match(help('discountShop.rules','shopRules'),/并非只买免费.*两项都留空不能保存/);
    assert.match(help('heroTickets.targetTimes','choice',{numeric:true}),/0 对应「固定批次」/);
    assert.match(help('guildMutual.singleStartMinute','time'),/00:00 是午夜/);
    assert.match(help('shopSweep.arena','shopSweep'),/购买份数填 0 不设.*货币上限填 0 或留空/);
  });

  await check('博物馆与海兽汇总子动作，解锁原因与随机事件各归其位', () => {
    const settings = quiet();
    settings.loop.world = true;
    settings.museum.enabled = settings.pet.enabled = settings.pet.claim = settings.events.enabled = true;
    const current = { tables: { BuildingUnlockCfg: { data: [{ buildingType: '博物馆', playerLevel: 40 }] } } };
    const plan = planBaseAutomation({ now: 1000, player: { level: 35 }, world: { stock: new Map(), factories: [],
      buildings: [{ type: '宠物培育室', level: 1, petBreed: { maxQLength: 1, breedQ: [], maturePets: [{ uid: '1' }] } }] },
      museum: null, heroes: [], pets: [], notes: [], choices: [], raids: [], choiceObserved: false }, current, settings);
    const status = basePlanStatus(plan, settings);
    assert.equal(status.get('pet.enabled'), '本次计划 1 项');
    assert.match(status.get('museum.enabled'), /40 级后解锁/);
    assert.doesNotMatch(status.get('museum.enabled'), /随机事件/);
    assert.match(status.get('events.enabled'), /尚未收到本次连接的事件状态/);
  });

  await check('博物馆完成探索后继续领奖，领奖回执不完整时不报告成功', async () => {
    const settings = quiet(); settings.museum.enabled = true;
    const snapshot = extra(survey(), { museum: { topPopularity: 0, claimedAchievements: [], exhibitions: [], exploreStages: [{ stageId: 1, expedition: { endTime: 9000, heroIds: [] } }] } });
    const plan = planBaseAutomation(snapshot, config, settings);
    const protocol = { MuseumInfoRequest:{}, MuseumInfoResponse:{}, MuseumCompleteExploreRequest: {}, MuseumCompleteExploreResponse: {}, MuseumRewardRequest: {}, MuseumRewardResponse: {} };
    const calls = [];
    let enabled=true, pause=true, badReward=false;
    const player={worldId:'12001',playerId:'42'}, ledger=createUsageLedger('museum-trip-resume',{file:path.join(directory,'museum-trip-resume.json')});
    const client = { connected: true, async request(name) {
      calls.push(name);
      if(name==='MuseumInfoRequest')return snapshot.museum;
      if(name==='MuseumCompleteExploreRequest'){if(pause)enabled=false;return{grade:2,progressGain:5};}
      if(name==='MuseumRewardRequest')return badReward ? {} : {reward:{asset:[]},exploreStage:{stageId:1,expedition:{endTime:0}}};
      throw Error(name);
    } };
    const run=(targetLedger=ledger)=>runBaseAutomation(client,protocol,config,plan,{getSettings:()=>settings,player,ledger:targetLedger,enabled:()=>enabled});
    assert.equal((await run())[0].skipped,true);
    assert.deepEqual(calls,['MuseumInfoRequest','MuseumCompleteExploreRequest']);
    enabled=true;pause=false;
    assert.equal((await run())[0].ok,true);
    assert.deepEqual(calls,['MuseumInfoRequest','MuseumCompleteExploreRequest','MuseumInfoRequest','MuseumRewardRequest']);
    const incomplete=createUsageLedger('museum-trip-bad-reward',{file:path.join(directory,'museum-trip-bad-reward.json')});badReward=true;
    assert.equal((await run(incomplete))[0].ok,false);
    assert.equal((await run(incomplete))[0].status,'unknown');
    assert.equal(calls.filter(name=>name==='MuseumRewardRequest').length,2);
  });

  await check('博物馆展品收益独立领取，按真实协议核对到账并跳过已领收益', async () => {
    const settings = newAccountSettings();
    settings.loop.world = true;
    settings.factory.demandFirst = false;
    const old = exportAutomationSettings(settings);
    delete old.settings.museum.collectRevenue;
    assert.equal(importAutomationSettings(old).museum.collectRevenue, false);
    assert.equal(hasExtraWork(settings), false);
    settings.museum.collectRevenue = true;
    assert.equal(hasExtraWork(settings), true);
    const control = automationControlView(settings).find(row => row.key === 'museum.collectRevenue');
    assert.equal(control.enabled, true);
    assert.deepEqual(control.blockedBy, []);
    assert.equal(control.idleGroup, undefined);
    assert.equal(settings.museum.enabled, false);
    assert.equal(settings.schedule.adSpeedUpMuseum, false);

    const protocol = loadProtocol();
    const world = survey();
    const amount = '9007199254740993';
    let balance = automationWireId(amount);
    let collected = balance;
    let onSend = () => {};
    let sends = 0;
    const requests = [];
    const client = Object.assign(new EventEmitter(), { connected: true, async request(name, body, reply, timeout, { beforeSend } = {}) {
      requests.push(name);
      if (name === 'MuseumInfoRequest') {
        const data = { popularity: 0, topPopularity: 0, uncollectedRevenue: balance, revenueLastSettleTime: world.now };
        return protocol.MuseumInfoResponse.decode(protocol.MuseumInfoResponse.encode(data).finish());
      }
      assert.equal(name, 'MuseumCollectRevenueRequest');
      assert.equal(reply, 'MuseumCollectRevenueResponse');
      assert.deepEqual(body, {});
      onSend();
      if (!beforeSend()) throw Object.assign(new Error('开关已关闭'), { notSent: true });
      sends++;
      balance = 0;
      return protocol.MuseumCollectRevenueResponse.decode(protocol.MuseumCollectRevenueResponse.encode({ collected }).finish());
    } });
    const snapshot = await surveyBaseAutomation(client, protocol, config, world.player, settings, world);
    assert.equal(snapshot.museum.uncollectedRevenue, amount);
    assert.deepEqual(requests, ['MuseumInfoRequest']);
    const plan = planBaseAutomation(snapshot, config, settings);
    assert.deepEqual(plan.actions.map(step => step.setting), ['museum.collectRevenue']);
    assert.equal(basePlanStatus(plan, settings).get('museum.collectRevenue'), '本次计划 1 项');

    settings.museum.enabled = true;
    assert.match(basePlanStatus(plan, settings).get('museum.enabled'), /当前无符合条件/);
    settings.museum.enabled = false;
    const run = (schema = protocol) => runBaseAutomation(client, schema, config, plan, { getSettings: () => settings });
    const [unsupported] = await run({ ...protocol, MuseumCollectRevenueResponse: null });
    assert.equal(unsupported.skipped, true);
    assert.equal(sends, 0);
    const [received] = await run();
    assert.equal(received.status, 'confirmed');
    assert.equal(received.body.collected, amount);
    assert.equal(sends, 1);
    const [empty] = await run();
    assert.equal(empty.skipped, true);
    assert.equal(sends, 1);
    assert.equal(planBaseAutomation({ ...snapshot, museum: { uncollectedRevenue: 0 } }, config, settings).actions.length, 0);

    balance = 10;
    onSend = () => { settings.museum.collectRevenue = false; };
    const [disabled] = await run();
    assert.equal(disabled.ok, false);
    assert.equal(sends, 1);
    onSend = () => {};
    settings.museum.collectRevenue = true;
    collected = 0;
    const [race] = await run();
    assert.equal(race.skipped, true);
    assert.equal(sends, 2);
  });

  await check('消耗回执未确认时保留指南、钻石与点金次数，避免重试超额', async () => {
    const settings = quiet(); settings.museum.enabled = true; settings.museum.useGuide = true; settings.museum.dailyGuideLimit = 1;
    const world = survey({ 博物馆加速: 5, RUBY: 100 });
    const snapshot = extra(world, { museum: { topPopularity: 0, claimedAchievements: [], exhibitions: [], exploreStages: [{ stageId: 1, expedition: { endTime: 20000, heroIds: [] } }] } });
    const ledger = createUsageLedger('uncertain', { file: path.join(directory, 'uncertain-usage.json') });
    const client = { connected: true, async request(name) {
      if (name === 'AllItemRequest') return { items: [{ itemId: '博物馆加速', num: 5 }] };
      if (name === 'AllResourceRequest') return { list: [{ res: 4, amount: 100 }] };
      if (name === 'ClickGoldInfoRequest') return { info: { paidTimes: 0 } };
      return {};
    } };
    const protocol = { MuseumSpeedUpExploreRequest: {}, MuseumSpeedUpExploreResponse: {}, ClickGoldRequest: {}, ClickGoldResponse: {} };
    const guide = await runBaseAutomation(client, protocol, config, planBaseAutomation(snapshot, config, settings), { getSettings: () => settings, ledger });
    assert.equal(guide[0].ok, false); assert.equal(ledger.snapshot().counters.museumGuides, 1); assert.equal(ledger.snapshot().uncertain, 1);
    assert.ok(!planBaseAutomation(snapshot, config, settings, ledger.snapshot()).actions.some(action => action.kind === 'museumGuide'));
    settings.museum.enabled = false; settings.gold.enabled = true; settings.gold.times = 1; settings.resources.allowDiamonds = true;
    snapshot.gold = { info: { paidTimes: 0, maxPaidTimes: 7 } };
    const gold = await runBaseAutomation(client, protocol, config, planBaseAutomation(snapshot, config, settings, ledger.snapshot()), { getSettings: () => settings, ledger });
    assert.equal(gold[0].ok, false); assert.equal(ledger.snapshot().counters.diamonds, 10); assert.equal(ledger.snapshot().counters.goldPaidTimes, 1);
    assert.ok(!planBaseAutomation(snapshot, config, settings, ledger.snapshot()).actions.some(action => action.kind === 'paidGold'));
  });

  await check('海兽培育按真实区服赛季开放，未知赛季不发送培育', () => {
    const settings = quiet(); settings.pet.enabled = true; settings.pet.breed = true; settings.pet.species = ['1'];
    const state = survey({ 基因甲: 2, GOLD: 100 }, [building('宠物培育室', { petBreed: { maxQLength: 2, breedQ: [], maturePets: [] } })]);
    const snapshot = extra(state); assert.ok(!planBaseAutomation(snapshot, config, settings).actions.some(a => a.kind === 'petBreed'));
    snapshot.player.worldId = 2001000001; assert.equal(gameSeason(snapshot.player), 1);
    assert.equal(planBaseAutomation(snapshot, config, settings).actions.filter(a => a.kind === 'petBreed').length, 1);
    const future = structuredClone(config); future.tables.PetBreedCfg.data[0].season = 3;
    assert.ok(!planBaseAutomation(snapshot, future, settings).actions.some(a => a.kind === 'petBreed'));
  });

  await check('事件64位标识不丢精度且只提交实际服务器事件', async () => {
    const id = '9007199254740993', wire = automationWireId(id);
    assert.equal(exactAutomationId(wire), id); assert.equal(exactAutomationId(Number(id)), null);
    const { loadProtocol } = await import('../src/proto.mjs'); const protocol = loadProtocol();
    const encoded = protocol.SelectChoiceRequest.encode({ uid: wire, optionIndex: 2 }).finish();
    assert.equal(exactAutomationId(protocol.SelectChoiceRequest.decode(encoded).uid), id);
    const client = new EventEmitter(); client.connected = true; const sent = [];
    client.request = async (name, body, response) => { sent.push({ name, body }); assert.equal(response,'GotRewardResponse'); return protocol.GotRewardResponse.decode(protocol.GotRewardResponse.encode({reward:{asset:[{id:'RUBY',num:1}]}}).finish()); };
    const tracked = watchBasePushes(client); client.emit('message', { name: 'SCChoiceEventUpdate', body: { events: [{ uid: wire, eventId: 1007 }] } });
    const settings = quiet(); settings.events.enabled = true;
    const snapshot = extra(survey(), { choices: [...tracked.choices.values()] });
    const plan = planBaseAutomation(snapshot, config, settings);
    await runBaseAutomation(client, protocol, config, plan, { getSettings: () => settings, ledger:createUsageLedger('choice-check',{file:path.join(directory,'choice-check.json')}) });
    assert.equal(sent.length, 1); assert.equal(exactAutomationId(sent[0].body.uid), id); assert.equal(tracked.choices.size, 0);
  });

  await check('英雄目标与经验保留、关闭升星不影响技能状态', () => {
    const cfg = { tables: { HeroCfg: table([{ id: '甲', quality: 'BLUE', universalItemId: '通用片' }]),
      HeroUpgradeCfg: table([{ level: 1, reqPlayerLv: 1, exp: 0 }, { level: 2, reqPlayerLv: 1, exp: 20 }, { level: 3, reqPlayerLv: 1, exp: 30 }]),
      HeroStarCfg: table([{ star: 1, consumeBlue: 2, maxSkillLevel: [1, 1, 1, 1] }]), HeroSkillUpCfg: table([]) } };
    const settings = defaultSettings(); settings.heroes.keepExp = 50; settings.heroes.targetLevel = 3; settings.heroes.star = false;
    const plan = planHeroes({ config: cfg, heroes: [{ heroId: '甲', level: 1, star: 0, skillLevels: [1] }], playerLevel: 10, itemNum: id => id === '英雄经验' ? 70 : 100, settings });
    assert.equal(plan.steps.find(step => step.kind === 'level').to, 2); assert.ok(!plan.steps.some(step => step.kind === 'star'));
    settings.heroes.heroIds = ['乙']; assert.equal(planHeroes({ config: cfg, heroes: [{ heroId: '甲', level: 1 }], playerLevel: 10, itemNum: () => 100, settings }).steps.length, 0);
  });

  await check('执行前预算拦截，不发送关闭或超额的游戏请求', async () => {
    const settings = defaultSettings(); settings.resources.allowDiamonds = true; settings.resources.diamondThreshold = 20; settings.resources.diamondDailyLimit = 100;
    const ledger = createUsageLedger('guard', { file: path.join(directory, 'guard-usage.json') });
    const sent = [];
    const client = { connected: true, async request(name) { if (name === 'AllResourceRequest') return { list: [{ res: 4, amount: 100 }] }; if (name === 'AllItemRequest') return { items: [{ itemId: '木材', num: 5 }] }; sent.push(name); return {}; }, async sendWatch(name) { sent.push(name); return {}; } };
    const guard = createActionGuard(client, () => settings, ledger);
    const step = { kind: 'daily', costs: [{ id: 'RUBY', num: 70 }] }; const ticket = await guard.before(step); assert.equal(ledger.snapshot().counters.diamonds, 70);
    await assert.rejects(() => guard.before({ kind: 'daily', costs: [{ id: 'RUBY', num: 11 }] }), /保留数量/);
    await guard.cancel(step, ticket); assert.equal(ledger.snapshot().counters.diamonds, 0);
    settings.factory.enabled = false;
    const result = await runWorld(client, { StartFactoryProduceRequest: {} }, { actions: [{ kind: 'startProduce', request: 'StartFactoryProduceRequest', body: { buildingId: '1食品厂', productId: '产品甲' }, costs: [{ id: '木材', num: 1 }] }] }, { allowMutate: true, config, settings, beforeStep: guard.before });
    assert.equal(result.results[0].skipped, true); assert.deepEqual(sent, []);
    const daily = { tasks: [{ task: { id: 1007, title: '折扣店' }, status: 'ready', actions: [{ request: 'DiscountShopBuyRequest', body: { id: 1 }, costs: [{ id: 'RUBY', num: 10 }] }] }] };
    await runDailies(client, {}, daily, { allowMutate: true, allowPaid: false, claimRewards: false }); assert.deepEqual(sent, []);
    assert.equal(budgetPreview([{ label: '消费', costs: [{ id: 'RUBY', num: 81 }] }], new Map([['RUBY', 100]]), settings).actions.length, 0);
    settings.resources.allowDiamonds = false;
    assert.equal(budgetPreview([{ label: '免费商品', costs: [{ id: 'RUBY', num: 0 }] }], new Map(), settings).actions.length, 1);
  });

  await check('贸易装货跨轮计数且达到上限后仍可收货', async () => {
    const settings = quiet(); settings.cargo.enabled = true; settings.cargo.dailyLoadLimit = 1;
    const ledger = createUsageLedger('cargo', { file: path.join(directory, 'cargo-usage.json') });
    const ships = [1, 2].map(index => ({ index, status: 0, orderItem: [{ asset: { id: '产品甲', num: 1 }, filled: false }] }));
    ships.push({ index: 3, status: 2, orderItem: [] }); const writes = [];
    const client = { connected: true, async request(name, body) {
      if (name === 'CargoShipsRequest') return { ship: structuredClone(ships) };
      if (name === 'AllItemRequest') return { items: [{ itemId: '产品甲', num: 10 }] };
      if (name === 'WeekInfoRequest') return { week: [] };
      if (name === 'FillCargoShipRequest') { writes.push(name); const ship = ships.find(s => s.index === body.shipIndex); ship.orderItem[0].filled = true; ship.status = 1; return {}; }
      if (name === 'DrawShipRewardRequest') { writes.push(name); ships.find(s => s.index === body.index).status = 1; return { reward: { asset: [] } }; }
      throw new Error('不应调用的接口 ' + name);
    } };
    const guard = createActionGuard(client, () => settings, ledger);
    const options = { enabled: () => true, log() {}, getSettings: () => settings, ledger, beforeAction: guard.before, afterAction: guard.after };
    await serviceCargo(client, config, options); await serviceCargo(client, config, options);
    assert.deepEqual(writes, ['FillCargoShipRequest', 'DrawShipRewardRequest']); assert.equal(ledger.snapshot().counters.cargoLoads, 1); assert.equal(ledger.snapshot().uncertain, 0);
  });

  await check('分组总开关与消费检查期间关闭钻石开关都能拦截', async () => {
    const settings = quiet(); settings.building.enabled = false; settings.factory.enabled = false;
    let requests = 0;
    const client = { connected: true, request: async () => { requests++; throw new Error('关闭状态不应请求游戏'); } };
    await runLoop(client, {}, { config, player: { level: 36 }, rounds: 1, allowMutate: true, isEnabled: key => key === 'collect', getSettings: () => settings });
    assert.equal(requests, 0);
    let current = defaultSettings(); current.resources.allowDiamonds = true;
    const ledger = createUsageLedger('changed', { file: path.join(directory, 'changed-usage.json') });
    const changed = { async request() { current = structuredClone(current); current.resources.allowDiamonds = false; return { list: [{ res: 4, amount: 100 }] }; } };
    const guard = createActionGuard(changed, () => current, ledger);
    await assert.rejects(() => guard.before({ kind: 'daily', costs: [{ id: 'RUBY', num: 10 }] }), /钻石消耗总开关/);
    assert.deepEqual(ledger.snapshot().counters, {});
  });

  await check('采集、船只、贸易与开箱预览覆盖开启项且完全不发送写入', async () => {
    const cfg = structuredClone(config);
    cfg.tables.BuildingCfg.data.push(...['钓鱼椅', '潜水船', '探险船'].map(buildingType => ({ buildingType, name: buildingType })));
    cfg.tables.BuildingUpgradeCfg.data[0].effect = [['资源储量上限', 1000]];
    cfg.tables.ModuleOpenCfg = table([{ moduleId: '小玩法升级', playerLevel: 7 }]);
    for (const [name, type] of [['Fish', '钓鱼椅'], ['Dive', '潜水船'], ['Salvage', '探险船']]) cfg.tables[name + 'LevelCfg'] = table([
      { level: 2, enhance: 10, cost: ['GOLD', 50], condition: [type, 2], reduceTime: 10, warehouse: 10 },
      { level: 3, enhance: 10, cost: ['GOLD', 100], condition: [type, 3], reduceTime: 20, warehouse: 20 },
    ]);
    cfg.tables.FishParamCfg = table([{ paramName: '自动钓鱼', paramValue: 2 }]); cfg.tables.DiveParamCfg = table([{ paramName: '自动潜水', paramValue: 2 }]); cfg.tables.SalvageParamCfg = table([{ paramName: '自动拾荒', paramValue: 2 }]);
    cfg.tables.GarbageProductionCfg = table([{ id: '塑料垃圾1', type: '拾取', production: ['塑料', 1] }]);
    const settings = quiet(); Object.assign(settings.gather, { fishing: true, floaters: true, diving: true, salvage: true, upgradeFishing: true, upgradeDiving: true, upgradeSalvage: true, targetLevel: 3, keyOpen: true }); settings.cargo.enabled = true;
    const buildings = ['仓库', '钓鱼椅', '潜水船', '探险船'].map(type => building(type));
    const state = survey({ 产品甲: 10, 保险箱钥匙: 2, GOLD: 20000 }, buildings); state.floaters = [{ floaterId: '塑料垃圾1', num: 2 }];
    state.divingLevel = { level: 2 };
    const writes = [], reads = [];
    const client = { connected: true, async request(name) {
      reads.push(name);
      if (name === 'OnWaterRequest') return { building: buildings, fishingLevel: { level: 2, enhance: 1 }, divingLevel: { level: 2, enhance: 1 }, salvageLevel: { level: 2, enhance: 1 } };
      if (name === 'AllItemRequest') return { items: [{ itemId: '产品甲', num: 10 }, { itemId: '保险箱钥匙', num: 2 }] };
      if (name === 'AllResourceRequest') return { list: [{ res: 3, amount: 20000 }] };
      if (name === 'GameEffectRequest') return { effects: [{ id: 16, value: 1000 }] };
      if (name === 'WeekInfoRequest') return { week: [] };
      if (name === 'CargoShipsRequest') return { ship: [{ index: 1, status: 0, orderItem: [{ asset: { id: '产品甲', num: 1 }, filled: false }] }, { index: 2, status: 2 }] };
      writes.push(name); throw new Error('预览不能写入');
    }, async sendWatch(name) { writes.push(name); throw new Error('预览不能写入'); } };
    const plan = await previewNativeAutomation(client, cfg, state.player, settings, nativeTaskValues(settings, {}), state, { counters: {} });
    plan.actions.push(...planBaseAutomation(extra(state), cfg, settings).actions);
    for (const kind of ['autoFish', 'fishEnhance', 'autoDive', 'diveEnhance', 'autoSalvage', 'salvageEnhance', 'floaters', 'cargoLoad', 'cargoReward', 'diveKey']) assert.ok(plan.actions.some(action => action.kind === kind), kind + ' 应显示计划');
    assert.deepEqual(writes, []); assert.ok(reads.includes('GameEffectRequest'));
  });

  await check('潜水与拾荒按服务器仓储上限分配，同次检查共用上限，缺数据时跳过', async () => {
    const f = boatFixture({ 海藻: 10800, 金属: 10790, 玻璃: 10760, 木材: 10780, 塑料: 10750, 碎布: 10800 });
    const reports = [], allowed = key => key === 'autoDive' || key === 'autoSalvage';
    await serviceBoats(f.client, f.cfg, allowed, entry => reports.push(entry), { dryRun: true });
    assert.deepEqual(f.writes, []);
    assert.equal(f.reads.filter(name => name === 'GameEffectRequest').length, 1);
    assert.deepEqual(reports.map(({ action }) => action.kind), ['autoDive', 'autoSalvage']);
    assert.ok(reports.every(entry => entry.action.label.includes('10800')));
    await serviceBoats(f.client, f.cfg, allowed, () => {});
    assert.deepEqual(f.writes.map(({ name }) => name), ['DivingRequest', 'BeginSalvageRequest', 'EndSalvageRequest']);
    assert.deepEqual(f.writes[0].body.reward.asset.map(({ id, num }) => [id, Number(num)]), [['玻璃', 40], ['金属', 10]]);
    assert.deepEqual(f.writes[2].body.pickedFloaters.map(({ floaterId, num }) => [floaterId, Number(num)]), [['塑料垃圾1', 50], ['木材垃圾1', 20]]);
    f.setCapacity(0);
    reports.length = 0;
    await serviceBoats(f.client, f.cfg, allowed, entry => reports.push(entry));
    assert.equal(f.writes.length, 3);
    assert.ok(reports.every(entry => entry.skipped && /上限未同步/.test(entry.reason)));
  });

  await check('船只按解锁表识别建筑，首次状态缺失只补读一次并使用有效玩法等级', async () => {
    const f=boatFixture({海藻:10800,金属:10790,玻璃:10760});
    const dock=f.water.building.find(row=>row.type==='潜水船');
    dock.buildingId='1A潜水码头'; delete dock.type;
    f.cfg.tables.BuildingUnlockCfg.data.push({buildingId:dock.buildingId,buildingType:'潜水船'});
    let reads=0;
    f.setOnWater(()=>++reads===1?{building:f.water.building}:f.water);
    const seen=[];
    await serviceBoats(f.client,f.cfg,key=>key==='autoDive',entry=>seen.push(entry),{dryRun:true});
    assert.equal(reads,2);
    assert.equal(seen[0].action.kind,'autoDive');
    f.water.divingLevel = {level:99};
    seen.length=0;
    await serviceBoats(f.client,f.cfg,key=>key==='autoDive',entry=>seen.push(entry),{dryRun:true});
    assert.match(seen[0].reason,/等级 99 缺少 DiveLevelCfg/);
    assert.deepEqual(f.writes,[]);
  });

  await check('满仓时正常挂机入口仍开一箱，配置为 0 照常开，钥匙用尽不发送', async () => {
    const fullStock = { 海藻: 10800, 金属: 10800, 玻璃: 10800, 木材: 10800, 塑料: 10800, 碎布: 10800, 保险箱钥匙: 3 };
    const f = boatFixture(fullStock);
    const settings = quiet();
    settings.loop.tasks = settings.loop.dailies = false;
    Object.assign(settings.gather, { diving: true, keyOpen: true, salvage: true });
    const ledger = createUsageLedger('boat-full', { file: path.join(directory, 'boat-full-usage.json') });
    const run = () => runLoop(f.client, f.protocol, { config: f.cfg, player: { level: 36 }, rounds: 1, allowMutate: true,
      isEnabled: key => key === 'autoDive' || key === 'autoSalvage', getSettings: () => settings, usageLedger: ledger });
    const result = await run();
    const round = result.history[0];
    assert.deepEqual(f.writes.map(({ name }) => name), ['AntiqueRecruitRequest']);
    assert.deepEqual([f.writes[0].body.type, f.writes[0].body.way], [2, 2]);
    assert.equal(f.state.have('保险箱钥匙'), 2);
    assert.ok(round.tasks.results.some(entry => entry.key === 'autoDive' && entry.skipped && /10800/.test(entry.reason)));
    assert.ok(round.tasks.results.some(entry => entry.key === 'autoSalvage' && entry.skipped));
    assert.ok(round.world.results.some(entry => entry.step?.kind === 'diveKey' && entry.status === 'confirmed'));
    assert.equal(ledger.snapshot().uncertain, 0);

    settings.gather.keyOpenPerRound = 0;
    await run();
    assert.equal(f.writes.length, 2);
    settings.gather.keyOpenPerRound = 1;
    f.state.stock.set('保险箱钥匙', 0);
    assert.match(planBaseAutomation(extra(f.state), f.cfg, settings).moduleNotes.gather[0], /0 把/);
    await run();
    assert.equal(f.writes.length, 2);
  });

  await check('开箱独立于潜水开关，旧计划超时不重发，最后一把钥匙扣除后可结清记录', async () => {
    const f = boatFixture({ 保险箱钥匙: 1 });
    const settings = quiet();
    settings.gather.keyOpen = true;
    const ledger = createUsageLedger('boat-timeout', { file: path.join(directory, 'boat-timeout-usage.json') });
    const plan = () => planBaseAutomation(extra(f.state), f.cfg, settings, {}, { ledger });
    const run = actions => runBaseAutomation(f.client, f.protocol, f.cfg, { actions }, { getSettings: () => settings, ledger });
    const original = plan().actions;
    assert.equal(settings.gather.diving, false);
    assert.equal(original.length, 1);
    f.setOnOpen(() => { throw Error('测试回执超时'); });
    assert.equal((await run([...original, ...original]))[0].status, 'unknown');
    assert.equal(ledger.snapshot().uncertain, 1);
    assert.match((await run(plan().actions))[0].reason, /前次开箱待确认/);
    assert.equal(f.writes.length, 1);
    f.state.stock.delete('保险箱钥匙');
    assert.equal(plan().actions[0].reconcileOnly, true);
    assert.equal((await run(plan().actions))[0].status, 'confirmed');
    assert.equal(ledger.snapshot().uncertain, 0);
    assert.deepEqual(plan().actions, []);
    f.state.stock.set('保险箱钥匙', 1);
    f.setBeforeOpen(() => { settings.gather.keyOpen = false; });
    assert.equal((await run(plan().actions))[0].skipped, true);
    assert.equal(f.writes.length, 1);
    assert.equal(ledger.snapshot().uncertain, 0);
  });

  await check('设置接口保存不连接游戏、账号隔离、导入只校验、预览不自动登录', async () => {
    process.env.CW_DATA_DIR = directory;
    process.env.CW_CONFIG_PACK = path.join(directory, 'http-config.json');
    fs.writeFileSync(process.env.CW_CONFIG_PACK, JSON.stringify([
      [0,'GuildTechCfg',{data:[1,2].map(techId=>({techId,name:'测试科技'+techId,type:'世界',season:2,
        effectId:'提高攻城移速',effectDesc:'效果',effectInit:0.1,effectGrowth:0.1,techPointCost:100,techPointCostGrowth:0}))}],
      [1,'TechUnlockCfg',{data:[1,2].map(techId=>({techId,openStage:1,maxLevel:3,preTech:0}))}],
      [2,'1_CityCfg',{data:[{guildIndex:4,name:'远港'}]}],
    ]));
    const { saveStore, DATA_DIR } = await import('../src/accounts.mjs'); assert.equal(DATA_DIR, directory);
    saveStore({ activeId: 'qa-a', accounts: ['qa-a', 'qa-b'].map(id => ({ id, label: id, url: 'ws://127.0.0.1:1', login: {}, automation: { enabled: false, paused: true } })) });
    const { createAccountOwnership,GUEST_OWNER } = await import('../src/account-ownership.mjs');
    const ownership = createAccountOwnership(directory);
    for (const id of ['qa-a','qa-b']) ownership.bindLegacy(id,GUEST_OWNER);
    const { createConsole } = await import('../src/server.mjs'); const app = createConsole({ port: 0 }); await app.listen();
    const origin = 'http://127.0.0.1:' + app.server.address().port;
    const api = async (account, route, body) => { const response = await fetch(origin + route + '?account=' + account, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); return { status: response.status, body: await response.json() }; };
    try {
      const before = fs.readFileSync(path.join(directory, 'accounts.json'));
      const a = (await api('qa-a', '/api/settings')).body; a.settings.building.keepBlueprints = 123;
      const previousProtections=['3','57','99'];
      a.settings.chipMine.protectedGuildIndices = previousProtections;
      const save = await api('qa-a', '/api/settings', { settings: a.settings, revision: a.revision, baseRevision: a.baseRevision }); assert.equal(save.status, 200); assert.equal(save.body.revision, 1);
      assert.deepEqual(fs.readFileSync(path.join(directory, 'accounts.json')), before);
      assert.equal(app.sessions.get('qa-a').client, null); assert.equal(app.sessions.get('qa-a').loop.running, false);
      assert.equal((await api('qa-b', '/api/settings')).body.settings.building.keepBlueprints, 0);
      const fleetSession = app.sessions.get('qa-a');
      let reads = 0, startFleetRead, settleFleetRead;
      const fleetStarted = new Promise(resolve=>{startFleetRead=resolve;});
      const fleetReply = new Promise(resolve=>{settleFleetRead=resolve;});
      fleetSession.paused = false;
      fleetSession.player = {worldId:'23',playerId:'101'};
      fleetSession.client = {connected:true,connectionEpoch:1,stop(){},
        async request(name) {
          assert.equal(name,'MyFleetsRequest');reads++;
          if (reads === 1) {startFleetRead();return fleetReply;}
          return {fleets:[]};
        }};
      const fleetA=api('qa-a','/api/settings/fleets'), fleetB=api('qa-a','/api/settings/fleets');
      try {
        await fleetStarted;
        const duringRead = await api('qa-a','/api/settings');
        assert.equal(duringRead.status,200,duringRead.body?.error);
        assert.equal(duringRead.body.settings.building.keepBlueprints,123);
        assert.deepEqual((await api('qa-b','/api/settings/fleets')).body,{known:false,ids:[]});
        settleFleetRead({fleets:[{buildingId:'1远征船'}]});
        for (const result of await Promise.all([fleetA,fleetB]))
          assert.deepEqual(result.body,{known:true,ids:['1远征船']});
        assert.equal(reads,1,'重复读取同一角色舰队时只请求一次');
        fleetSession.client.connectionEpoch++;
        assert.deepEqual((await api('qa-a','/api/settings/fleets')).body,{known:true,ids:[]});
      } finally {
        settleFleetRead(null);await Promise.allSettled([fleetA,fleetB]);
        fleetSession.client=null;fleetSession.player=null;fleetSession.paused=true;
      }
      const protectionRoute='/api/settings/protection-guilds';
      const ownGuildId=automationWireId('9007199254741003');
      const guildFixture=loadProtocol().AllGuildAbstractionResponse;
      const guildReply=guildFixture.decode(guildFixture.encode({guilds:[
        {id:ownGuildId,name:'自己联盟'},
        {id:automationWireId('9007199254741057'),name:'同名联盟'},
        {id:automationWireId('9007199254741058'),name:'同名联盟'},
        {id:automationWireId('9007199254741058'),name:'同名联盟'},
        {id:automationWireId('9007199254741004')},
        {id:automationWireId('9007199254741077')},
        {id:automationWireId('9007199254741088'),name:'冲突甲'},
        {id:automationWireId('9007199254742088'),name:'冲突乙'},
      ]}).finish());
      let guildReads=0, guildReadStarted, releaseGuildReply;
      const readingGuild=new Promise(resolve=>{guildReadStarted=resolve;});
      const delayedGuildReply=new Promise(resolve=>{releaseGuildReply=resolve;});
      const guildClient={connected:true,connectionEpoch:3,stop(){},async request(name,body,response) {
        assert.deepEqual([name,body,response],['AllGuildAbstractionRequest',{},'AllGuildAbstractionResponse']);
        guildReads++;
        if(guildReads===2){guildReadStarted();return delayedGuildReply;}
        return guildReply;
      }};
      try{
        assert.equal((await api('qa-b',protectionRoute)).status,400);
        assert.equal(app.sessions.get('qa-b').client,null);
        Object.assign(fleetSession,{client:guildClient,player:{worldId:'23',playerId:'101',guildId:ownGuildId,scenarioId:1},paused:false});
        assert.equal((await api('qa-a','/api/settings')).body.catalog.chipMineOwnGuildIndex,'3');
        const directories=await Promise.all([api('qa-a',protectionRoute),api('qa-a',protectionRoute)]);
        assert.equal(guildReads,1);
        for(const result of directories){
          assert.equal(result.status,200);
          assert.equal(result.body.ownIndex,'3');
          assert.deepEqual(new Map(result.body.options.map(row=>[row.value,row.label])),new Map([
            ['57','同名联盟（编号 57）'],['58','同名联盟（编号 58）'],['4','远港（编号 4 · 主城默认名）'],['77','联盟编号 77（名称待同步）'],
          ]));
          assert.match(result.body.reason,/部分联盟/);
        }
        guildClient.connectionEpoch++;
        const stale=api('qa-a',protectionRoute);
        await Promise.race([readingGuild,stale.then(()=>{throw Error('联盟读取未进入暂挂请求');})]);
        fleetSession.player.guildId=automationWireId('9007199254741057');
        releaseGuildReply(guildReply);
        const outdated=await stale;
        assert.equal(outdated.status,400);
        assert.match(outdated.body.error,/角色或联盟已变化/);
        const currentDirectory=(await api('qa-a',protectionRoute)).body;
        assert.equal(currentDirectory.ownIndex,'57');
        assert.deepEqual(new Set(currentDirectory.options.map(row=>row.value)),new Set(['3','4','58','77']));
        assert.equal(guildReads,3);
        const unchanged=(await api('qa-a','/api/settings')).body;
        assert.equal(unchanged.revision,1);
        assert.deepEqual(unchanged.settings.chipMine.protectedGuildIndices,previousProtections);
      } finally {
        releaseGuildReply(guildReply);
        Object.assign(fleetSession,{client:null,player:null,paused:true});
      }
      const exported = (await api('qa-a', '/api/settings/export')).body; assert.deepEqual(Object.keys(exported), ['format', 'version', 'settings']);
      exported.settings.building.keepBlueprints = 200;
      assert.equal((await api('qa-a', '/api/settings/validate', { document: exported })).status, 200);
      assert.equal((await api('qa-a', '/api/settings')).body.settings.building.keepBlueprints, 123);
      const invalid = structuredClone(save.body.settings); invalid.resident.dailyCap = -5;
      const failure = await api('qa-a', '/api/settings', { settings: invalid, revision: 1 }); assert.equal(failure.status, 400); assert.ok(failure.body.fields['resident.dailyCap']);
      assert.equal((await api('qa-a', '/api/settings/preview', { settings: save.body.settings })).status, 400); assert.equal(app.sessions.get('qa-a').client, null);
      const session = app.sessions.get('qa-a'); const queries = []; session.paused = false; session.player = { level: 36 };
      session.client = { connected: true, stop() {}, async request(name) { queries.push(name); if (name === 'AllHeroRequest') return { heroes: [{ heroId: '兰博', level: 180, star: 20 }] }; if (name === 'AllItemRequest') return { items: [] }; throw new Error('英雄预览不应读取其他模块'); } };
      const heroPreview = await api('qa-a', '/api/settings/preview', { settings: save.body.settings, category: 'heroes' });
      assert.equal(heroPreview.status, 200); assert.equal(heroPreview.body.scopeLabel, '英雄养成'); assert.equal(heroPreview.body.counts.heroes, 1); assert.deepEqual(queries, ['AllHeroRequest', 'AllItemRequest']);

      const identity='123:1001:2002001001', ledger=createUsageLedger('qa-a');
      const key=id=>'manual-tech:'+identity+':'+id+':0';
      for (const techId of [1,2]) ledger.reserve({guildTechPoints:100},{},{},{uniqueKey:key(techId),
        details:{kind:'manualGuildTech',identity,techId,beforeLevel:0,balanceBefore:2100,cost:100,itemId:'公会科技点',confirmBy:Date.now()-1000}});
      session.player={worldId:2002001001,playerId:123,guildId:1001,level:36};
      session.client=null;
      assert.equal((await api('qa-a','/api/guild/tech')).status,400);
      assert.equal(session.client,null);
      let upgrades=0, shortSlots=0;
      session.client={connected:true,stop(){},async interleaveGuildTech(work,{whileCurrent}) {
        assert(whileCurrent());
        shortSlots++;
        return work();
      },async request(name,body,response,timeout,guards) {
        if (name==='GuildInfoRequest') return {guild:{guildId:1001}};
        if (name==='GuildTechInfoRequest') return {tech:[{techId:1,level:1+upgrades}]};
        if (name==='SeasonTaskStageRequest') return {stage:1};
        if (name==='AllItemRequest') {
          if (upgrades) throw Error('隔离模拟余额回包缺失');
          return {items:[{itemId:'公会科技点',num:2000},{itemId:'联盟职级科技点',num:2000}]};
        }
        if (name==='UpgradeGuildTechRequest' && guards.beforeSend()) {upgrades++;return {tech:{techId:1,level:2}};}
        throw Error('科技测试收到未授权请求 '+name);
      }};
      const beforeKeys=ledger.keyRecords();
      const tech=await api('qa-a','/api/guild/tech');
      assert.equal(tech.status,200,tech.body.error);
      assert.match(tech.body.rows.find(r=>r.id===2).reason,/超时/);
      assert.deepEqual(ledger.keyRecords(),beforeKeys,'正式 GET 不补确认、不写超时');
      assert.equal(upgrades,0);
      let releaseRound;
      session.queueTail=new Promise(resolve=>{releaseRound=resolve;});
      const upgraded=await api('qa-a','/api/guild/tech/upgrade',{confirm:true,techId:1,expectedLevel:1,maxCost:100})
        .finally(releaseRound);
      assert.equal(upgraded.status,200,upgraded.body.error);
      assert.equal(shortSlots,1,'手动升级使用独立协议时隙，未等待挂机整轮');
      assert.equal(upgrades,1);assert.equal(upgraded.body.actualCost,null);
      assert.match(upgraded.body.note,/报价 100 科技点.*实扣未核实/);
      assert.equal(ledger.hasKey(key(1)),false);
      assert.equal(ledger.keyRecord(key(2)).expired,true);
    } finally { await app.close(); }
  });
} finally {
  const report = { at: new Date().toISOString(), kind: '受控数据与本地接口检查，未执行真实游戏动作', passed: results.filter(r => r.passed).length, total: results.length, results };
  fs.writeFileSync(path.join(parent, 'result-' + Date.now() + '.json'), JSON.stringify(report, null, 2));
  const resolved = fs.realpathSync(directory), expectedParent = fs.realpathSync(parent);
  if (path.dirname(resolved) !== expectedParent || !path.basename(resolved).startsWith('run-')) throw new Error('测试目录边界校验失败，未清理');
  fs.rmSync(resolved, { recursive: true });
  console.log(`参数专项：${report.passed}/${report.total} 组通过`);
  if (report.passed !== report.total) process.exitCode = 1;
}
