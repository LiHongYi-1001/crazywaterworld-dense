// 虚构状态经过真实协议编解码；不连接游戏，不读取真实账号或修改配置。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { defaultSettings, validateSettings, importAutomationSettings, loadAutomationSettings, createUsageLedger } from '../src/automation-settings.mjs';
import { activateUsageLedgerSQLite, prepareUsageLedgerSQLite } from '../src/usage-ledger-migration.mjs';
import { closeSQLiteUsageStorage, sqliteLedgerPath } from '../src/usage-ledger-sqlite.mjs';
import { registerSQLiteWriter } from '../src/sqlite-writers.mjs';
import { readTreasureLoot, planTreasureLoot, runTreasureLoot } from '../src/treasure-loot.mjs';
import { cityWarReservedFleets, readCityWar, planCityWar, runCityWar } from '../src/city-war.mjs';
import { applyCityWarAssignment, cityWarSettingsForWindow } from '../src/city-war-assignment.mjs';
import { treasureCycleFixture, treasureCycleSettings } from './fixtures/treasure-cycle.mjs';
import { warForgeFixture, warForgeSettings } from './fixtures/war-forge.mjs';

import { createTestArtifactDirectory } from './test-artifacts.mjs';
const parent = createTestArtifactDirectory('target-limits-tests');
const directory = fs.mkdtempSync(path.join(parent, 'run-'));
let sequence = 0;
const results = [];
const ledger = () => createUsageLedger('虚构验证账号', { file: path.join(directory, `usage-${sequence++}.json`) });
const check = async (name, work) => { try { await work(); results.push({ name, passed: true }); console.log('通过：' + name); } catch (error) { results.push({ name, passed: false, error: error.stack }); console.error('失败：' + name + '\n' + error.stack); } };
const ownRank = (f, progress, uid = 72, estProgress = progress) => { f.state.ranks[uid] = [{ playerId: f.player.playerId, nickname: f.player.nickname, guildIdx: 7, progress, estProgress }]; };
const readTreasure = (f, s) => readTreasureLoot(f.client, f.protocol, f.config, f.player, { preferences: s.treasure });
const treasurePlan = async (f, s) => planTreasureLoot(await readTreasure(f, s), f.config, s);
const runTreasure = (f, s, usage = ledger()) => runTreasureLoot(f.client, f.protocol, f.config, f.player, { getSettings: () => s, ledger: usage });
const readWar = (f, s) => readCityWar(f.client, f.protocol, f.config, f.player, s.cityWar, { mapLoader: f.mapLoader });
const warPlan = async (f, s) => planCityWar(await readWar(f, s), s);
const warFixture = () => {
  const f = warForgeFixture();
  f.state.war.declarations.push({ attackGuildIdx: 7, defenceGuildIdx: 8, cityId: 3 });
  Object.assign(f.state.cities[1], { attackFleetNum: 8, priorityAtkFleetNum: 2 });
  Object.assign(f.state.cities[2], { attackFleetNum: 1, priorityAtkFleetNum: 1 });
  return f;
};

const followAlly = '9007199254744551';
const configureWarFollow = (settings, values = {}) => Object.assign(settings.cityWar, {
  followEnabled: true, followPlayerId: followAlly, followDefault: 'same', fleetFollow: {},
  targetPriority: 'original', ...values,
});
const followTrip = (snapshot, fleetId, cityId, direction = 'attack') => ({
  fleetId, cityId, direction, startedAt: snapshot.now - 3, validUntil: snapshot.now + 120,
});
function addAllyFleetsToWorld(fixture, getFleets) {
  const request = fixture.client.request;
  fixture.client.request = async (name, ...args) => {
    const reply = await request(name, ...args);
    if (name === 'WorldInfoRequest') {
      const type = fixture.protocol.WorldInfoResponse;
      reply.fleets.push(...type.decode(type.encode({ fleets: getFleets() }).finish()).fleets);
    }
    return reply;
  };
}

const allyMarch = (fixture, changes = {}) => ({
  owner: { playerId: followAlly, guildId: fixture.player.guildId }, buildingId: '1远征船',
  state: 2, cityId: 1, startCityId: 1, targetCityId: 3,
  moveStartTs: fixture.state.war.startTime + 20, moveEndTs: fixture.state.war.startTime + 180,
  ...changes,
});

function addDefenceCity(f, declared = true) {
  f.config.tables['1_CityCfg'].data.push({ id: 4, name: declared ? '我盟受攻城' : '我盟调防城', guildIndex: 0 });
  f.map.cityInfo[4] = { gridIdx: 11 };
  f.state.cities.push({ id: 4, state: 2, guildIdx: 7 });
  if (declared) f.state.war.declarations.push({ cityId: 4, attackGuildIdx: 8, defenceGuildIdx: 7 });
}

try {
  await check('新增设置、0/100边界、旧值及导入兼容，读取不改旧文件', () => {
    const old = validateSettings(defaultSettings()); delete old.treasure.personalProgressLimit; delete old.cityWar.targetPriority;
    delete old.cityWar.mode; delete old.cityWar.fleetModes;
    old.treasure.maxProgress = 87; old.cityWar.targetMode = 'selected'; old.cityWar.cityRefs = ['1:3'];
    const file = path.join(directory, 'old.json'); fs.writeFileSync(file, JSON.stringify({ version: 1, accounts: { old: { settings: old, revision: 21 } } }));
    const bytes = fs.readFileSync(file); const loaded = loadAutomationSettings('old', { file });
    assert.equal(loaded.settings.treasure.personalProgressLimit, 20); assert.equal(loaded.settings.cityWar.targetPriority, 'fewestAllied');
    assert.equal(loaded.settings.cityWar.mode, 'legacy');
    assert.deepEqual(loaded.settings.cityWar.fleetModes, {});
    assert.equal(loaded.revision, 21); assert.deepEqual(fs.readFileSync(file), bytes);
    const imported = importAutomationSettings({ format: 'crazywaterword-automation', version: 1, settings: old });
    assert.deepEqual(imported, loaded.settings);
    const preserved = structuredClone(imported); delete preserved.treasure.personalProgressLimit; delete preserved.cityWar.targetPriority;
    delete preserved.cityWar.mode; delete preserved.cityWar.fleetModes;
    assert.deepEqual(preserved, old);
    for (const n of [0, 20, 100]) { const s = defaultSettings(); s.treasure.personalProgressLimit = n; assert.equal(validateSettings(s).treasure.personalProgressLimit, n); }
    for (const n of [-1, 101, 20.5, '20']) { const s = defaultSettings(); s.treasure.personalProgressLimit = n; assert.throws(() => validateSettings(s)); }
    const bad = defaultSettings(); bad.cityWar.targetPriority = 'random'; assert.throws(() => validateSettings(bad));
  });
  await check('只认精确本人ID与实际进度，预计值和联盟进度不代替', async () => {
    const f = treasureCycleFixture(), s = treasureCycleSettings(); ownRank(f, 19, 72, 99); f.state.targets[0].progress = 85;
    assert.equal((await treasurePlan(f, s)).actions.length, 1);
    ownRank(f, 20, 72, 0); const p = await treasurePlan(f, s); assert.equal(p.actions.length, 0); assert.match(p.targets[0].reason, /20% \/ 20%/);
    f.state.ranks[72] = [{ playerId: '9007199254740994', nickname: f.player.nickname, guildIdx: 7, progress: 100 }];
    assert.equal((await treasurePlan(f, s)).targets[0].personalProgress, 0);
  });
  await check('达标后被打回不再派遣，也不为该货轮提前维修', async () => {
    const f = treasureCycleFixture(), s = treasureCycleSettings(), usage = ledger(); ownRank(f, 19);
    await runTreasure(f, s, usage); assert.equal(f.client.writes.length, 1);
    f.returnFromTreasure('1远征船', 100); ownRank(f, 20);
    await runTreasure(f, s, usage); await runTreasure(f, s, usage); assert.equal(f.client.writes.length, 1);
    assert.equal(usage.snapshot().counters.treasureDispatches, 1);
  });
  await check('逐艘计算，已达标货轮不阻止其他未达标货轮', async () => {
    const f = treasureCycleFixture(), s = treasureCycleSettings(); ownRank(f, 20);
    f.state.targets.push({ ...f.state.targets[0], uid: 73, progress: 25 }); f.state.defenders[73] = []; ownRank(f, 5, 73);
    f.state.fleets[0].durability = 100;
    const p = await treasurePlan(f, s); assert.equal(p.actions.length, 1); assert.equal(p.actions[0].kind, 'treasureRepair'); assert.equal(p.actions[0].targetUid, 73);
  });
  await check('上限0允许已核对的新派遣，不召回正在参与的舰队', async () => {
    const f = treasureCycleFixture(), s = treasureCycleSettings(); s.treasure.personalProgressLimit = 0;
    f.state.fleets[0].durability = 100; await runTreasure(f, s); assert.equal(f.client.writes.length, 1);
    Object.assign(f.state.fleets[0], { state: 5, treasureLootUid: 72 }); await runTreasure(f, s); assert.equal(f.client.writes.length, 1); assert.equal(f.state.fleets[0].treasureLootUid, 72);
  });
  await check('排名失败、重复本人、无效实际进度都不派遣', async () => {
    for (const kind of ['failed', 'duplicate', 'negative', 'overflow']) {
      const f = treasureCycleFixture(), s = treasureCycleSettings(); ownRank(f, kind === 'negative' ? -1 : kind === 'overflow' ? 101 : 5);
      if (kind === 'duplicate') f.state.ranks[72].push({ ...f.state.ranks[72][0] });
      if (kind === 'failed') f.beforeRead = name => { if (name === 'TreasureLootRankRequest') throw new Error('模拟查询失败'); };
      await runTreasure(f, s); assert.equal(f.client.writes.length, 0, kind); assert.ok((await treasurePlan(f, s)).targets[0].reason);
    }
  });
  await check('派遣前进度达到上限，取消本次派遣', async () => {
    const f = treasureCycleFixture(), s = treasureCycleSettings(); ownRank(f, 19); let reads = 0;
    f.beforeRead = name => { if (name === 'TreasureLootRankRequest' && ++reads >= 2) ownRank(f, 20); };
    await runTreasure(f, s); assert.equal(f.client.writes.length, 0); assert.ok(reads >= 2);
  });
  await check('维修前进度达标或查询失效，都不花汽油', async () => {
    for (const failed of [false, true]) {
      const f = treasureCycleFixture(), s = treasureCycleSettings(); ownRank(f, 19); f.state.fleets[0].durability = 100; let reads = 0;
      f.beforeRead = name => { if (name === 'TreasureLootRankRequest' && ++reads >= 2) { if (failed) throw new Error('模拟失效'); ownRank(f, 20); } };
      await runTreasure(f, s); assert.equal(f.client.writes.length, 0); assert.equal(f.state.fuel, 50000);
    }
  });
  await check('城战少人优先，合计普通/精英队列及当前交战', async () => {
    const f = warFixture(), s = warForgeSettings();
    f.state.cities[2].battlePoints = [{ index: 1, leftFighter: { name: '己方甲', guildIdx: 7, isNpc: false } }];
    const snapshot = await readWar(f, s); assert.equal(snapshot.targets.find(t => t.id === 3).alliedCount, 3);
    const p = planCityWar(snapshot, s); assert.equal(p.actions[0].cityId, 3); assert.equal(p.actions[0].request, 'MoveFleetsToCityRequest');
    s.cityWar.targetPriority = 'original'; assert.equal(planCityWar(snapshot, s).actions[0].cityId, 2);
  });
  await check('人数优先仍限制在所选已宣战城市，原优先顺序可选', async () => {
    const f = warFixture(), s = warForgeSettings(); s.cityWar.targetMode = 'selected'; s.cityWar.cityRefs = ['1:2'];
    assert.equal((await warPlan(f, s)).actions[0].cityId, 2);
    s.cityWar.cityRefs = ['1:2', '1:3']; assert.equal((await warPlan(f, s)).actions[0].cityId, 3);
    s.cityWar.targetPriority = 'original'; assert.equal((await warPlan(f, s)).actions[0].cityId, 2);
  });
  await check('多联盟共同进攻不能用总数冒充本盟人数，未知不当0', async () => {
    const f = warFixture(), s = warForgeSettings();
    f.state.war.declarations.push({ cityId: 3, attackGuildIdx: 9, defenceGuildIdx: 8 });
    const p = await warPlan(f, s); assert.equal(p.targets.find(t => t.id === 3).alliedCount, null); assert.equal(p.actions[0].cityId, 2); assert.match(p.notes.join(' '), /多联盟/);
    f.state.cities[1].attackFleetNum = -1; const q = await warPlan(f, s); assert.equal(q.actions.length, 0); assert.match(q.notes.join(' '), /未确认/);
  });
  await check('三队各只指定同一有效宣战城时，队数未知仍纳入预览', async () => {
    const f = warFixture(), s = warForgeSettings();
    const fleetIds = f.state.fleets.map(row => row.buildingId);
    Object.assign(s.cityWar, { fleetIds, targetMode: 'alliance', targetPriority: 'fewestAllied' });
    f.state.war.declarations.push({ cityId: 3, attackGuildIdx: 9, defenceGuildIdx: 8 });
    const snapshot = await readWar(f, s);
    const target = snapshot.targets.find(row => row.id === 3);
    assert.equal(target.alliedCount, null);
    const { worldId, guildId, playerId, scenarioId, startTime, endTime } = snapshot;
    const assigned = ids => applyCityWarAssignment(s, {
      worldId, guildId, playerId, scenarioId, startTime, endTime, expiresAt: endTime * 1000,
      fleets: Object.fromEntries(ids.map(id => [id, { cityId: target.id, cityName: target.name, direction: 'attack' }]))
    });
    const effective = assigned(fleetIds);
    const plan = planCityWar(snapshot, effective);
    assert.deepEqual(plan.actions.map(row => [row.buildingId, row.cityId]), fleetIds.map(id => [id, target.id]));
    assert.doesNotMatch(plan.notes.join(' '), /跳过此城|没有符合选择/);
    assert.deepEqual(planCityWar(snapshot, assigned(fleetIds.slice(0, 2))).actions.map(row => row.cityId), [3, 3, 2]);

    const busy = await readWar(f, s);
    busy.fleets[0].state = 5;
    assert.deepEqual(planCityWar(busy, effective).actions.map(row => row.buildingId), fleetIds.slice(1));
    const usage = { counters: { cityWarPetrol: s.cityWar.dailyPetrolLimit - target.petrol } };
    const budgeted = planCityWar(snapshot, effective, { usage });
    assert.deepEqual(budgeted.actions.map(row => row.buildingId), [fleetIds[0]]);
    assert.match(budgeted.notes.join(' '), /会超过今日城战汽油预算/);
    f.state.war.declarations = f.state.war.declarations.filter(row => row.cityId !== target.id);
    assert.equal(planCityWar(await readWar(f, s), effective).actions.length, 0);
    assert.equal(f.client.writes.length, 0);
  });
  await check('多盟同攻的排队明细核平后按本盟数选城，名单冲突回退未知', async () => {
    const f = warFixture(), s = warForgeSettings();
    f.state.war.declarations.push({ cityId:3, attackGuildIdx:9, defenceGuildIdx:8 });
    const city = f.state.cities[2];
    city.battlePoints = [
      { index:1, leftFighter:{ name:'己方', guildIdx:7, isNpc:false } },
      { index:2, leftFighter:{ name:'同攻方', guildIdx:9, isNpc:false } },
    ];
    const ship = (playerId, guildId, extra = {}) => ({
      cityId:3, state:5, buildingId:'1远征船', owner:{ playerId,guildId }, ...extra,
    });
    const ally = ship('9007199254741993',f.player.guildId);
    const peer = ship('9007199254741995','1001009');
    let queue = [
      ally, ally, peer, ship('9007199254741997','1001008'),
      ship('9007199254741999','1001009',{ treasureLootUid:19 }),
    ];
    const request = f.client.request;
    f.client.request = async (name, ...args) => {
      const reply = await request(name, ...args);
      if (name === 'WorldInfoRequest') {
        const type = f.protocol.WorldInfoResponse;
        reply.fleets.push(...type.decode(type.encode({ fleets:queue }).finish()).fleets);
      }
      return reply;
    };
    const verified = await readWar(f,s);
    const target = verified.targets.find(row => row.id === 3);
    assert.equal(target.queued, 1);
    assert.equal(target.alliedCount, 2);
    assert.equal(planCityWar(verified,s).actions[0].cityId, 3);
    for (const broken of [
      [ally],
      [ship('9007199254741993','2001007'),peer],
      [ally,peer,ship('9007199254741993','1001009')],
    ]) {
      queue = broken;
      const unverified = await readWar(f,s);
      assert.equal(unverified.targets.find(row => row.id === 3).alliedCount, null);
      assert.equal(planCityWar(unverified,s).actions[0].cityId, 2);
    }
    queue = [ally,peer];
    city.battlePoints[1].leftFighter.guildIdx = 6;
    assert.equal((await readWar(f,s)).targets.find(row => row.id === 3).alliedCount, null);
    assert.equal(f.client.writes.length, 0);
  });
  await check('本盟排队及路途按舰队去重，距最少数差0至9就近，差10避开', async () => {
    const f=warFixture(),s=warForgeSettings(),snap=await readWar(f,s);
    const [far,near]=snap.targets;
    far.alliedCount=30;near.alliedCount=31;
    assert.deepEqual(planCityWar(snap,s).actions.map(a=>a.cityId),[near.id,near.id]);
    near.inbound=8;
    assert.deepEqual(planCityWar(snap,s).actions.map(a=>a.cityId),[near.id,far.id]);
    near.inbound=9;
    assert.equal(planCityWar(snap,s).actions[0].cityId,far.id);
    const helper=(await import('../src/city-war.mjs')).alliedCityMarches;
    const mk=(playerId,guildId,extra={})=>({owner:{playerId,guildId},buildingId:'1远征船',targetCityId:near.id,state:2,moveStartTs:snap.now-3,moveEndTs:snap.now+600,targetGridIdx:10,...extra});
    const me=mk(snap.playerId,snap.guildId),ally=mk('3333',snap.guildId);
    const visible=[me,ally,ally,mk('5555','999'),mk('6666',snap.guildId,{treasureLootUid:123}),mk('7777',snap.guildId,{moveEndTs:snap.now-1})];
    assert.equal(helper(f.client,snap.playerId,snap.guildId,visible,[me],snap.now).get(near.id),2);
    assert.equal(helper(f.client,snap.playerId,snap.guildId,[],[{...me,state:1}],snap.now).get(near.id),1);
  });
  await check('发送前人数反转不向旧目标误派遣', async () => {
    const f = warFixture(), s = warForgeSettings(); s.cityWar.fleetIds = ['1远征船']; let reads = 0;
    f.beforeRead = name => { if (name === 'WorldInfoRequest' && ++reads >= 2) f.state.cities[2].attackFleetNum = 100; };
    await runCityWar(f.client, f.protocol, f.config, f.player, { getSettings: () => s, ledger: ledger(), mapLoader: f.mapLoader });
    assert.equal(f.client.writes.length, 0); assert.ok(reads >= 2);
  });
  await check('新优先策略不绕过原生委任次数、汽油和时段限制', async () => {
    const f = warFixture(), s = warForgeSettings(); f.state.fleets.forEach(fleet => { fleet.autoFight.todayTimes = 0; });
    assert.equal((await warPlan(f, s)).actions.length, 0);
    f.state.fleets.forEach(fleet => { fleet.autoFight.todayTimes = 4; }); s.cityWar.petrolReserve = 50000; assert.equal((await warPlan(f, s)).actions.length, 0);
    s.cityWar.petrolReserve = 0; f.state.war.startTime += 7200; f.state.war.endTime += 7200; assert.equal((await warPlan(f, s)).actions.length, 0);
  });
  await check('城战跟随支持同号、固定盟友舰队及逐队覆盖', async () => {
    const f = warFixture(), s = warForgeSettings();
    configureWarFollow(s);
    const snapshot = await readWar(f, s);
    snapshot.follow = { playerId: followAlly, reason: '', trips: [
      followTrip(snapshot, '1远征船', 3), followTrip(snapshot, '2远征船', 2),
    ] };
    const cities = () => {
      const planned = planCityWar(snapshot, s).actions;
      return ['1远征船', '2远征船'].map(id => planned.find(row => row.buildingId === id)?.cityId);
    };
    assert.deepEqual(cities(), [3, 2]);
    s.cityWar.followDefault = '1远征船';
    assert.deepEqual(cities(), [3, 3]);
    s.cityWar.followDefault = 'off';
    s.cityWar.fleetFollow = { '2远征船': '1远征船' };
    assert.deepEqual(cities(), [2, 3]);
    s.cityWar.followDefault = '1远征船';
    s.cityWar.fleetFollow = { '2远征船': 'off' };
    assert.deepEqual(cities(), [3, 2]);
    s.cityWar.followEnabled = false;
    assert.deepEqual(cities(), [2, 2]);
    assert.equal(f.client.writes.length, 0);
  });
  await check('本场临时指派优先于跟随，其余舰队仍按各自规则', async () => {
    const f = warFixture(), s = warForgeSettings();
    configureWarFollow(s, { followDefault: '1远征船' });
    const snapshot = await readWar(f, s);
    snapshot.follow = { playerId: followAlly, reason: '', trips: [followTrip(snapshot, '1远征船', 3)] };
    const { worldId, guildId, playerId, scenarioId, startTime, endTime } = snapshot;
    const settings = applyCityWarAssignment(s, {
      worldId, guildId, playerId, scenarioId, startTime, endTime, expiresAt: endTime * 1000,
      fleets: { '1远征船': { cityId: 2, cityName: '目标甲', direction: 'attack' } },
    });
    assert.deepEqual(planCityWar(snapshot, settings).actions.map(row => row.cityId), [2, 3]);
    assert.equal(f.client.writes.length, 0);
  });
  await check('跟随独立于既有职责和指定城市，只接受指定盟友当前有效的城战行程', async () => {
    const f = warFixture(), s = warForgeSettings();
    configureWarFollow(s, {
      fleetIds: ['1远征船'], targetMode: 'selected', cityRefs: ['1:2'],
      fleetRoles: { '1远征船': 'defence' }, fleetTargets: { '1远征船': { defence: '1:4' } },
    });
    const snapshot = await readWar(f, s);
    const trip = followTrip(snapshot, '1远征船', 3);
    snapshot.follow = { playerId: followAlly, reason: '', trips: [trip] };
    assert.equal(planCityWar(snapshot, s).actions[0]?.cityId, 3);
    s.cityWar.enabled = false;
    s.cityWar.defenceEnabled = false;
    assert.equal(planCityWar(snapshot, s).actions[0]?.cityId, 3);
    for (const follow of [
      { playerId: '9007199254744553', trips: [trip] },
      { playerId: followAlly, trips: [{ ...trip, validUntil: snapshot.now - 1 }] },
      { playerId: followAlly, trips: [{ ...trip, cityId: 99 }] },
      { playerId: followAlly, trips: [{ ...trip, direction: 'defence' }] },
      { playerId: followAlly, trips: [] },
    ]) {
      snapshot.follow = { reason: '', ...follow };
      assert.equal(planCityWar(snapshot, s).actions.length, 0);
    }
    assert.equal(f.client.writes.length, 0);
  });
  await check('真实协议识别盟友一二三队，按同号及逐队指定独立跟随各路', async () => {
    const f = warFixture(), s = warForgeSettings();
    configureWarFollow(s, { enabled: false, defenceEnabled: false, fleetIds: ['1远征船', '2远征船', '3远征船'] });
    f.config.tables['1_CityCfg'].data.push({ id: 4, name: '目标丙', guildIndex: 0 });
    f.map.cityInfo[4] = { gridIdx: 11 };
    f.state.cities.push({ id: 4, state: 2, guildIdx: 8 });
    f.state.war.declarations.push({ attackGuildIdx: 7, defenceGuildIdx: 8, cityId: 4 });
    const marches = [
      allyMarch(f, { buildingId: '3远征船', targetCityId: 4 }),
      allyMarch(f, { buildingId: '1远征船', targetCityId: 3 }),
      allyMarch(f, { buildingId: '2远征船', targetCityId: 2 }),
    ];
    addAllyFleetsToWorld(f, () => marches);
    const cities = async () => Object.fromEntries((await warPlan(f, s)).actions.map(row => [row.buildingId, row.cityId]));
    assert.deepEqual(await cities(), { '1远征船': 3, '2远征船': 2, '3远征船': 4 });
    s.cityWar.fleetFollow = { '1远征船': '2远征船', '2远征船': '3远征船', '3远征船': 'off' };
    assert.deepEqual(await cities(), { '1远征船': 2, '2远征船': 4 });
    const result = await runCityWar(f.client, f.protocol, f.config, f.player, { getSettings: () => s, ledger: ledger(), mapLoader: f.mapLoader });
    assert.equal(result.results.filter(row => row.status === 'confirmed').length, 2);
    assert.deepEqual(Object.fromEntries(f.client.writes.map(row => [row.body.buildingId[0], row.body.cityId])),
      { '1远征船': 2, '2远征船': 4 });
  });
  await check('共享派遣额度先给跟随队，本场临时指派优先于跟随', async () => {
    const f = warFixture(), s = warForgeSettings();
    configureWarFollow(s, { followDefault: 'off', fleetFollow: { '2远征船': '1远征船' }, dailyDispatchLimit: 1 });
    addAllyFleetsToWorld(f, () => [allyMarch(f)]);
    const snapshot = await readWar(f, s);
    const withFollow = planCityWar(snapshot, s).actions;
    assert.deepEqual(withFollow.map(row => [row.buildingId, row.cityId]), [['2远征船', 3]]);
    const { worldId, guildId, playerId, scenarioId, startTime, endTime } = snapshot;
    const assigned = applyCityWarAssignment(s, {
      worldId, guildId, playerId, scenarioId, startTime, endTime, expiresAt: endTime * 1000,
      fleets: { '1远征船': { cityId: 2, cityName: '目标甲', direction: 'attack' } },
    });
    assert.deepEqual(planCityWar(snapshot, assigned).actions.map(row => [row.buildingId, row.cityId]), [['1远征船', 2]]);
    assert.equal(f.client.writes.length, 0);
  });
  await check('跟随与常规攻守可分别安排三支队，跟随队按盟友实际去向', async () => {
    const f = warFixture(), s = warForgeSettings();
    configureWarFollow(s, {
      defenceEnabled: true, followDefault: 'off', fleetIds: ['1远征船', '2远征船', '3远征船'],
      fleetRoles: { '1远征船': 'attack', '2远征船': 'defence', '3远征船': 'defence' },
      fleetTargets: { '1远征船': { attack: '1:2' }, '2远征船': { defence: '1:4' }, '3远征船': { defence: '1:4' } },
      fleetFollow: { '2远征船': '1远征船' },
    });
    f.config.tables['1_CityCfg'].data.push({ id: 4, name: '我盟受攻城', guildIndex: 0 });
    f.map.cityInfo[4] = { gridIdx: 11 };
    f.state.cities.push({ id: 4, state: 2, guildIdx: 7 });
    f.state.war.declarations.push({ cityId: 4, attackGuildIdx: 8, defenceGuildIdx: 7 });
    addAllyFleetsToWorld(f, () => [allyMarch(f)]);
    const plan = await warPlan(f, s);
    assert.deepEqual(plan.actions.map(row => [row.buildingId, row.cityId, Boolean(row.follow), Boolean(row.defence)]), [
      ['2远征船', 3, true, false], ['1远征船', 2, false, false], ['3远征船', 4, false, true],
    ]);
    assert.equal(f.client.writes.length, 0);
  });
  await check('全局默认模式决定继承舰队的目标，逐队保留值和旧开关不能混入', async () => {
    const f = warFixture(), s = warForgeSettings();
    addDefenceCity(f);
    addAllyFleetsToWorld(f, () => [allyMarch(f, { buildingId: '3远征船' })]);
    configureWarFollow(s, {
      enabled: true, defenceEnabled: true, fleetIds: ['1远征船'], mode: 'attack',
      fleetModes: { '1远征船': 'inherit' }, followDefault: '3远征船', fleetFollow: { '1远征船': '2远征船' },
      targetMode: 'selected', cityRefs: ['1:2'], defenceTargetMode: 'selected', defenceCityRefs: ['1:4'],
      fleetRoles: { '1远征船': 'defence' }, fleetTargets: { '1远征船': { attack: '1:3' } },
    });
    for (const [mode, expected] of [
      ['attack', [[2, false, null]]], ['defence', [[4, true, null]]],
      ['follow', [[3, false, '3远征船']]], ['off', []],
    ]) {
      s.cityWar.mode = mode;
      const plan = await warPlan(f, s);
      assert.deepEqual(plan.actions.map(row => [row.cityId, Boolean(row.defence), row.follow?.trip.fleetId ?? null]), expected, mode);
    }
    assert.equal(f.client.writes.length, 0);
  });
  await check('逐队指定的进攻城、防守城和盟友队可同时派遣，旧开关关闭时仍按逐队模式运行', async () => {
    const f = warFixture(), s = warForgeSettings(), usage = ledger();
    addDefenceCity(f);
    addAllyFleetsToWorld(f, () => [allyMarch(f, { buildingId: '2远征船', targetCityId: 2 })]);
    configureWarFollow(s, {
      enabled: false, defenceEnabled: false, followEnabled: false,
      fleetIds: ['1远征船', '2远征船', '3远征船'], mode: 'defence', followDefault: '3远征船',
      defenceTargetMode: 'selected', defenceCityRefs: ['1:4'], targetMode: 'selected', cityRefs: ['1:2'],
      fleetModes: { '1远征船': 'attack', '2远征船': 'inherit', '3远征船': 'follow' },
      fleetTargets: { '1远征船': { attack: '1:3' } }, fleetFollow: { '3远征船': '2远征船' },
    });
    const plan = await warPlan(f, s);
    assert.deepEqual(plan.actions.map(row => [row.buildingId, row.cityId, Boolean(row.defence), row.follow?.trip.fleetId ?? null]), [
      ['3远征船', 2, false, '2远征船'], ['1远征船', 3, false, null], ['2远征船', 4, true, null],
    ]);
    assert.equal(f.client.writes.length, 0);
    const sent = await runCityWar(f.client, f.protocol, f.config, f.player, { getSettings: () => s, ledger: usage, mapLoader: f.mapLoader });
    assert.equal(sent.results.length, 3);
    assert(sent.results.every(row => row.status === 'confirmed'));
    assert.deepEqual(f.client.writes.map(row => [row.body.buildingId[0], row.body.cityId]), [
      ['3远征船', 2], ['1远征船', 3], ['2远征船', 4],
    ]);
    assert.equal(usage.snapshot().counters.cityWarDispatches, 3);
  });
  await check('模式混编共用派遣预算，本场临时指派优先且仅替代被指派的队', async () => {
    const f = warFixture(), s = warForgeSettings();
    addAllyFleetsToWorld(f, () => [allyMarch(f)]);
    configureWarFollow(s, {
      enabled: false, defenceEnabled: false, followEnabled: false, mode: 'attack',
      fleetModes: { '2远征船': 'follow' }, fleetFollow: { '2远征船': '1远征船' },
      targetMode: 'selected', cityRefs: ['1:2'], dailyDispatchLimit: 1,
    });
    const snapshot = await readWar(f, s);
    const targets = settings => planCityWar(snapshot, settings).actions.map(row => [row.buildingId, row.cityId]);
    assert.deepEqual(targets(s), [['2远征船', 3]]);
    const { worldId, guildId, playerId, scenarioId, startTime, endTime } = snapshot;
    const assigned = applyCityWarAssignment(s, {
      worldId, guildId, playerId, scenarioId, startTime, endTime, expiresAt: endTime * 1000,
      fleets: { '2远征船': { cityId: 2, cityName: '目标甲', direction: 'attack' } },
    });
    assert.deepEqual(targets(assigned), [['2远征船', 2]]);
    const next = { ...snapshot, startTime: startTime + 1 };
    assert.deepEqual(planCityWar(next, assigned).actions.map(row => [row.buildingId, row.cityId]), [['2远征船', 3]]);
    assert.equal(f.client.writes.length, 0);
  });
  await check('跟随目标暂缺以及逐队目标失效时等待，同一轮其他合法舰队可使用预算', async () => {
    const f = warFixture(), s = warForgeSettings();
    configureWarFollow(s, {
      enabled: true, defenceEnabled: true, mode: 'follow', followDefault: '1远征船',
      fleetIds: ['1远征船', '2远征船', '3远征船'], fleetModes: { '2远征船': 'attack', '3远征船': 'attack' },
      targetMode: 'selected', cityRefs: ['1:2'],
      fleetTargets: { '2远征船': { attack: '1:2' }, '3远征船': { attack: '1:99' } },
    });
    addAllyFleetsToWorld(f, () => [allyMarch(f, { buildingId: '3远征船' })]);
    const plan = await warPlan(f, s);
    assert.deepEqual(plan.actions.map(row => [row.buildingId, row.cityId]), [['2远征船', 2]]);
    assert.equal(f.client.writes.length, 0);
  });
  await check('启用跟随仍受战期、委任等待和派遣预算约束', async () => {
    const f = warFixture(), s = warForgeSettings();
    configureWarFollow(s, { fleetIds: ['1远征船'] });
    const snapshot = await readWar(f, s);
    snapshot.follow = { playerId: followAlly, reason: '', trips: [followTrip(snapshot, '1远征船', 3)] };
    const step = planCityWar(snapshot, s).actions[0];
    assert.equal(step?.cityId, 3);
    assert.equal(planCityWar({ ...snapshot, inWindow: false, now: snapshot.endTime }, s).actions.length, 0);
    for (const counters of [{ cityWarDispatches: s.cityWar.dailyDispatchLimit },
      { cityWarPetrol: s.cityWar.dailyPetrolLimit - step.cost + 1 }]) {
      assert.equal(planCityWar(snapshot, s, { usage: { counters } }).actions.length, 0);
    }
    snapshot.fleets[0].autoFight.todayTimes = 0;
    assert.equal(planCityWar(snapshot, s).actions.length, 0);
  });
  await check('全局默认跟随和逐队跟随都能在盟友防守去程派遣', async () => {
    for (const fleetMode of ['inherit', 'follow']) {
      const f = warFixture(), s = warForgeSettings(), usage = ledger();
      addDefenceCity(f);
      configureWarFollow(s, {
        fleetIds: ['1远征船'], mode: fleetMode === 'inherit' ? 'follow' : 'off',
        fleetModes: { '1远征船': fleetMode },
      });
      const outbound = allyMarch(f, { targetCityId: 4 });
      addAllyFleetsToWorld(f, () => [outbound]);
      const plan = await warPlan(f, s);
      assert.deepEqual(plan.actions.map(step => [step.cityId, step.defence, step.follow.trip.state]), [[4, true, '行军中']]);
      const sent = await runCityWar(f.client, f.protocol, f.config, f.player, {
        getSettings: () => s, ledger: usage, mapLoader: f.mapLoader,
      });
      assert.equal(sent.results[0]?.status, 'confirmed');
      assert.deepEqual(f.client.writes, [{ name: 'MoveFleetsToCityRequest', body: { buildingId: ['1远征船'], cityId: 4 } }]);
    }
  });
  await check('未受攻的本盟城仅供跟随调防，不消耗汽油，抵达后释放占用并防重', async () => {
    const f = warFixture(), s = warForgeSettings(), usage = ledger();
    addDefenceCity(f, false);
    f.state.war.declarations = [];
    configureWarFollow(s,{mode:'defence',fleetModes:{'1远征船':'follow'},reserveDuringWar:true});
    let march = allyMarch(f,{targetCityId:4});
    addAllyFleetsToWorld(f,()=>[march]);
    const plan = await warPlan(f,s);
    assert.deepEqual(plan.defenceTargets,[]);
    assert.deepEqual(plan.reservedFleetIds,['1远征船']);
    assert.deepEqual(cityWarReservedFleets(plan,s,plan.startTime+60),['1远征船'],'挂机缓存计划仍识别调防预留');
    assert.deepEqual(cityWarReservedFleets(plan,s,march.moveEndTs),[],'旧调防行程失效后不继续预留');
    assert.deepEqual(plan.actions.map(step=>[step.buildingId,step.cityId,step.defence,step.alliedTransfer,step.cost]),
      [['1远征船',4,true,true,0]]);
    assert.match(plan.actions[0].label,/盟内调防/);
    assert.deepEqual(f.client.writes,[]);
    const send = f.client.sendWatch;
    f.client.sendWatch = async (name,body,options)=>{
      await send(name,body,options);
      if (name === 'MoveFleetsToCityRequest') Object.assign(f.state.fleets[0],{state:1,cityId:body.cityId,curGridIdx:0,
        targetCityId:0,targetGridIdx:0,startCityId:0,moveStartTs:0,moveEndTs:0});
    };
    const run = () => runCityWar(f.client,f.protocol,f.config,f.player,{getSettings:()=>s,ledger:usage,mapLoader:f.mapLoader});
    assert.equal((await run()).results[0]?.status,'confirmed','首个回包直接显示到城也可确认');
    f.client.serverClockOffsetMs = (f.client.serverClockOffsetMs || 0) + 2000;
    await run();
    const snapshot = await readWar(f,s);
    assert(!usage.hasKey('cityWar:'+snapshot.worldId+':1'));
    assert(usage.hasKey('cityWarFollow:'+snapshot.worldId+':'+snapshot.playerId+':1'));
    assert.equal(f.client.writes.length,1);
    assert.equal(usage.snapshot().counters.cityWarPetrol??0,0);
    march = allyMarch(f,{cityId:4,startCityId:4,targetCityId:1,moveStartTs:snapshot.now-1,moveEndTs:snapshot.now+30});
    assert.equal((await run()).results[0]?.status,'confirmed','新的盟内调防不被旧航程阻止');
    assert.deepEqual(f.client.writes.map(row=>row.body.cityId),[4,1]);
  });
  await check('跟随盟内调防时任一端城池失去归属都要拦截发送', async () => {
    for (const id of [1,4]) {
      const f = warFixture(), s = warForgeSettings(), usage = ledger();
      addDefenceCity(f,false);
      configureWarFollow(s,{fleetIds:['1远征船'],mode:'follow'});
      addAllyFleetsToWorld(f,()=>[allyMarch(f,{targetCityId:4})]);
      const send=f.client.sendWatch;
      let gate=false;
      f.client.sendWatch=(name,body,options)=>{
        if (name==='MoveFleetsToCityRequest') {
          gate=true;
          f.client.emit('message',{name:'SCity',body:{cities:[{id,guildIdx:8}]}});
        }
        return send(name,body,options);
      };
      await runCityWar(f.client,f.protocol,f.config,f.player,{getSettings:()=>s,ledger:usage,mapLoader:f.mapLoader});
      assert(gate);
      assert.deepEqual(f.client.writes,[]);
      assert.equal(usage.snapshot().counters.cityWarDispatches??0,0);
    }
  });
  await check('派遣前回读缺少跟随舰队时不发送，重新看到同一行程后可以跟随', async () => {
    const f = warFixture(), s = warForgeSettings(), usage = ledger();
    addDefenceCity(f);
    configureWarFollow(s, { fleetIds: ['1远征船'], mode: 'follow' });
    const outbound = allyMarch(f, { targetCityId: 4 });
    let reads = 0;
    addAllyFleetsToWorld(f, () => ++reads === 2 ? [] : [outbound]);
    const run = () => runCityWar(f.client, f.protocol, f.config, f.player, {
      getSettings: () => s, ledger: usage, mapLoader: f.mapLoader,
    });

    const interrupted = await run();
    assert.equal(interrupted.actions[0]?.follow.trip.cityId, 4);
    assert.deepEqual(interrupted.results, []);
    assert.deepEqual(f.client.writes, []);
    assert.deepEqual(usage.pendingCounters(), {});

    const resumed = await run();
    assert.equal(resumed.results[0]?.status, 'confirmed');
    assert.equal(f.client.writes.length, 1);
  });
  await check('防守跟随发送前区分汽油库存不明和已确认的零库存', async () => {
    const f = warFixture(), s = warForgeSettings(), usage = ledger();
    addDefenceCity(f);
    configureWarFollow(s, { fleetIds: ['1远征船'], mode: 'follow', petrolReserve: 0 });
    addAllyFleetsToWorld(f, () => [allyMarch(f, { targetCityId: 4 })]);
    let reads = 0;
    f.beforeRead = name => {
      if (name === 'AllItemRequest' && ++reads === 2) f.state.materials['汽油'] = f.state.fuel;
    };
    const run = () => runCityWar(f.client, f.protocol, f.config, f.player, {
      getSettings: () => s, ledger: usage, mapLoader: f.mapLoader,
    });

    const blocked = await run();
    assert.equal(blocked.actions[0]?.cost, 0);
    assert.deepEqual(blocked.results, []);
    assert.deepEqual(f.client.writes, []);

    delete f.state.materials['汽油'];
    f.state.fuel = 0;
    assert.equal((await run()).results[0]?.status, 'confirmed');
    assert.equal(f.client.writes.length, 1);
  });
  await check('防守跟随可沿同一行程识别去程、排队和交战，返航或缺少行程证据时等待', async () => {
    const f = warFixture(), s = warForgeSettings();
    configureWarFollow(s, { fleetIds: ['1远征船'], enabled: false, defenceEnabled: false });
    f.config.tables['1_CityCfg'].data.push({ id: 4, name: '我盟受攻城', guildIndex: 0 });
    f.map.cityInfo[4] = { gridIdx: 11 };
    f.state.cities.push({ id: 4, state: 2, guildIdx: 7, defenceFleetNum: 1, priorityDefFleetNum: 0 });
    f.state.war.declarations.push({ cityId: 4, attackGuildIdx: 8, defenceGuildIdx: 7 });
    let fleet = allyMarch(f, { targetCityId: 4 });
    addAllyFleetsToWorld(f, () => [fleet]);
    let step = (await warPlan(f, s)).actions[0];
    assert.equal(step?.cityId, 4);
    assert.equal(step.defence, true);
    assert.equal(step.follow.trip.state, '行军中');
    fleet = { ...fleet, state: 5, cityId: 4, startCityId: 0, targetCityId: 0, moveStartTs: 0, moveEndTs: 0 };
    step = (await warPlan(f, s)).actions[0];
    assert.equal(step?.cityId, 4);
    assert.equal(step.defence, true);
    fleet = { ...fleet, state: 3 };
    assert.equal((await warPlan(f, s)).actions.length, 0);
    f.state.cities.find(city => city.id === 4).battlePoints = [
      { index: 1, rightFighter: { name: '己方舰队', guildIdx: 7, isNpc: false } },
    ];
    step = (await warPlan(f, s)).actions[0];
    assert.equal(step?.cityId, 4);
    assert.equal(step.defence, true);
    assert.equal(step.follow.trip.state, '交战中');
    const inBattle = fleet;
    f.state.war.declarations.push({ cityId: 1, attackGuildIdx: 8, defenceGuildIdx: 7 });
    fleet = allyMarch(f, { cityId: 4, startCityId: 4, targetCityId: 1, moveStartTs: f.state.war.startTime + 40 });
    assert.deepEqual((await readWar(f, s)).follow.trips, []);
    fleet = inBattle;
    f.client.emit('close');
    f.client.connectionEpoch = 1;
    assert.equal((await warPlan(f, s)).actions.length, 0);
    assert.equal(f.client.writes.length, 0);
  });
  await check('最终派遣门收到盟友返航推送后停止发送并释放预算', async () => {
    const f = warFixture(), s = warForgeSettings(), usage = ledger();
    configureWarFollow(s, { fleetIds: ['1远征船'] });
    const outbound = allyMarch(f);
    addAllyFleetsToWorld(f, () => [outbound]);
    const step = (await warPlan(f, s)).actions[0];
    assert.equal(step?.cityId, 3);
    const send = f.client.sendWatch;
    let enteredSendGate = false;
    f.client.sendWatch = async (name, ...args) => {
      if (name === 'MoveFleetsToCityRequest') {
        enteredSendGate = true;
        const type = f.protocol.SCFleet;
        const fleets = [allyMarch(f, { cityId: 3, startCityId: 3, targetCityId: 1, moveStartTs: outbound.moveStartTs + 20 })];
        f.client.emit('message', { name: 'SCFleet', body: type.decode(type.encode({ fleets }).finish()) });
      }
      return send(name, ...args);
    };
    await runCityWar(f.client, f.protocol, f.config, f.player, { getSettings: () => s, ledger: usage, mapLoader: f.mapLoader });
    assert.equal(enteredSendGate, true);
    assert.equal(f.client.writes.length, 0);
    assert.equal(usage.snapshot().uncertain, 0);
    assert.equal(usage.pendingCounters().cityWarPetrol ?? 0, 0);
  });
  await check('盟友排队时，发包前收到目标城队列变化要重新核对', async () => {
    for (const [state, changedCity, permitted] of [[5, 4, false], [5, 2, true], [2, 4, true]]) {
      const f = warFixture(), s = warForgeSettings(), usage = ledger();
      addDefenceCity(f);
      Object.assign(f.state.cities.at(-1), { defenceFleetNum: 1, priorityDefFleetNum: 0 });
      configureWarFollow(s, { fleetIds: ['1远征船'], mode: 'follow' });
      let fleet = allyMarch(f, { targetCityId: 4 });
      addAllyFleetsToWorld(f, () => [fleet]);
      assert.equal((await warPlan(f, s)).actions.length, 1);
      if (state === 5) fleet = { ...fleet, state, cityId: 4, startCityId: 0, targetCityId: 0, moveStartTs: 0, moveEndTs: 0 };
      const send = f.client.sendWatch;
      let gateReached = false;
      f.client.sendWatch = async (name, ...args) => {
        if (name === 'MoveFleetsToCityRequest') {
          gateReached = true;
          const type = f.protocol.SCity;
          const cities = [{ id: changedCity, defenceFleetNum: 0, priorityDefFleetNum: 0 }];
          f.client.emit('message', { name: 'SCity', body: type.decode(type.encode({ cities }).finish()) });
        }
        return send(name, ...args);
      };

      await runCityWar(f.client, f.protocol, f.config, f.player, { getSettings: () => s, ledger: usage, mapLoader: f.mapLoader });
      assert.equal(gateReached, true);
      assert.equal(f.client.writes.length, permitted ? 1 : 0, `状态 ${state}，更新城 ${changedCity}`);
      assert.equal(usage.pendingCounters().cityWarDispatches ?? 0, 0);
    }
  });
  await check('过早回读到空闲和派遣结果未知都不触发重发', async () => {
    for (const unknown of [false, true]) {
      const f = warFixture(), s = warForgeSettings(), usage = ledger();
      configureWarFollow(s, { fleetIds: ['1远征船'] });
      addAllyFleetsToWorld(f, () => [allyMarch(f)]);
      f.unknown = unknown;
      const run = () => runCityWar(f.client, f.protocol, f.config, f.player, { getSettings: () => s, ledger: usage, mapLoader: f.mapLoader });
      const first = (await run()).results[0];
      assert.equal(first?.status, unknown ? 'unknown' : 'confirmed');
      const { cost } = first.step;
      // 旧的空闲快照没有返航路段或战斗掉耐久的证据。
      Object.assign(f.state.fleets[0], { state: 1, cityId: 1, targetCityId: 0, moveStartTs: 0, moveEndTs: 0 });
      f.unknown = false;
      f.client.emit('close');
      f.client.connectionEpoch = 1;
      await run();
      assert.equal(f.client.writes.length, 1);
      assert.equal(usage.snapshot().counters.cityWarDispatches, 1);
      assert.equal(usage.snapshot().counters.cityWarPetrol, cost);
      assert.equal(usage.pendingCounters().cityWarPetrol ?? 0, unknown ? cost : 0);
    }
  });
  for (const backend of ['JSON', 'SQLite']) await check(backend + ' 核实己队返航后重读盟友去向并继续跟随同一行程', async () => {
    const f = warFixture(), s = warForgeSettings();
    configureWarFollow(s, { fleetIds: ['1远征船'] });
    const march = allyMarch(f);
    addAllyFleetsToWorld(f, () => [march]);
    const file = path.join(directory, `usage-${sequence++}.json`);
    const openLedger = () => createUsageLedger('虚构验证账号', { file });
    const run = usage => runCityWar(f.client, f.protocol, f.config, f.player, { getSettings: () => s, ledger: usage, mapLoader: f.mapLoader });
    let stopWriter;
    const closeWriter = async () => {
      if (!stopWriter) return;
      closeSQLiteUsageStorage(file);
      await stopWriter();
      stopWriter = undefined;
    };
    try {
      if (backend === 'SQLite') {
        fs.writeFileSync(file, JSON.stringify({ version: 1, accounts: {} }));
        prepareUsageLedgerSQLite(file);
        activateUsageLedgerSQLite(file);
        stopWriter = registerSQLiteWriter(sqliteLedgerPath(file), 'usage');
      }
      const first = (await run(openLedger())).results[0];
      assert.equal(first?.status, 'confirmed');
      const { uniqueKey, cost } = first.step;
      assert.equal(first.step.follow.trip.startedAt, march.moveStartTs);
      const own = f.state.fleets[0], departure = own.moveStartTs;
      f.client.serverClockOffsetMs = 35_000;
      Object.assign(own, { state: 2, cityId: 3, startCityId: 3, targetCityId: 1,
        moveStartTs: departure + 31, moveEndTs: departure + 45, durability: 1900 });
      await run(openLedger());
      assert.equal(f.client.writes.length, 1);
      assert.equal(openLedger().hasKey(uniqueKey), true);

      if (backend === 'SQLite') {
        await closeWriter();
        stopWriter = registerSQLiteWriter(sqliteLedgerPath(file), 'usage');
      }
      f.client.emit('close');
      f.client.connectionEpoch = 1;
      f.client.serverClockOffsetMs = 46_000;
      Object.assign(own, { state: 1, cityId: 1, startCityId: 0, targetCityId: 0, moveStartTs: 0, moveEndTs: 0 });
      const reopened = openLedger();
      assert.equal(reopened.snapshot().counters.cityWarDispatches, 1);
      assert.equal(reopened.snapshot().counters.cityWarPetrol, cost);
      assert.equal(reopened.pendingCounters().cityWarPetrol ?? 0, 0);
      const retry = (await run(reopened)).results[0];
      assert.equal(retry?.status, 'confirmed');
      assert.equal(retry.step.follow.trip.startedAt, march.moveStartTs);
      assert.equal(retry.step.cityId, first.step.cityId);
      await run(reopened);
      assert.equal(f.client.writes.length, 2);
      assert.equal(reopened.snapshot().counters.cityWarDispatches, 2);
      assert.equal(reopened.snapshot().counters.cityWarPetrol, cost * 2);
    } finally {
      await closeWriter();
    }
  });
  await check('同秒旧推送之后的返航回读拦截整条跟随派遣链路', async () => {
    const clock = Date.now, fixed = clock();
    Date.now = () => fixed;
    try {
      const f = warFixture(), s = warForgeSettings(), usage = ledger();
      configureWarFollow(s, { fleetIds:['1远征船'] });
      const outbound = allyMarch(f), now = Math.floor(fixed / 1000);
      let reported = outbound;
      addAllyFleetsToWorld(f, () => [reported]);
      assert.equal((await readWar(f, s)).follow.trips[0].cityId, 3);
      const type = f.protocol.SCFleet;
      f.client.emit('message', {name:'SCFleet', body:type.decode(type.encode({fleets:[outbound]}).finish())});
      reported = allyMarch(f, {cityId:3, startCityId:3, targetCityId:1, moveStartTs:now-1, moveEndTs:now+30});
      const result = await runCityWar(f.client,f.protocol,f.config,f.player,{getSettings:()=>s,ledger:usage,mapLoader:f.mapLoader});
      assert.equal(result.actions.length,0);
      assert.equal(f.client.writes.length,0);
    } finally { Date.now = clock; }
  });
  await check('最后发送门收到本队出发推送时拦截旧派遣并释放额度', async () => {
    const f = warFixture(), s = warForgeSettings(), usage = ledger();
    s.cityWar.fleetIds=['1远征船'];
    const send = f.client.sendWatch;
    f.client.sendWatch = (name, body, options) => {
      if (name === 'MoveFleetsToCityRequest') {
        const type = f.protocol.SCMyFleetUpdate;
        const otherTrip = { ...f.state.fleets[0], state:2, targetCityId:body.cityId===2 ? 3 : 2 };
        f.client.emit('message',{name:'SCMyFleetUpdate',body:type.decode(type.encode({fleets:[otherTrip]}).finish())});
      }
      return send(name,body,options);
    };
    await runCityWar(f.client,f.protocol,f.config,f.player,{getSettings:()=>s,ledger:usage,mapLoader:f.mapLoader});
    assert.equal(f.client.writes.length,0);
    assert.equal(usage.pendingCounters().cityWarPetrol ?? 0,0);
    assert.equal(usage.snapshot().counters.cityWarDispatches ?? 0,0);
  });
  await check('同角色切换场景后旧计划不发送，同开战时刻的异场指派失效', async () => {
    const f = warFixture(), s = warForgeSettings(), usage = ledger();
    s.cityWar.fleetIds=['1远征船'];
    const live = await readWar(f,s);
    const {worldId,playerId,guildId,scenarioId,startTime,endTime}=live;
    const order = {worldId,playerId,guildId,scenarioId,startTime,endTime,
      fleets:{'1远征船':{direction:'attack',cityId:2,cityName:'隔离城池'}},expiresAt:endTime*1000};
    const projected = applyCityWarAssignment(s,order);
    assert.equal(cityWarSettingsForWindow(projected,live),projected);
    assert.equal(cityWarSettingsForWindow(projected,{...live,scenarioId:scenarioId+1}),s);
    await runCityWar(f.client,f.protocol,f.config,f.player,{getSettings:()=>projected,ledger:usage,mapLoader:f.mapLoader,
      beforeAction(){ f.player.scenarioId=scenarioId+1; }});
    assert.equal(f.client.writes.length,0);
    assert.equal(usage.snapshot().uncertain,0);
  });
  await check('实际发送前已开始的同城行军不可用作本次扣费确认', async () => {
    const f = warFixture(), s = warForgeSettings(), usage = ledger();
    s.cityWar.fleetIds=['1远征船'];
    f.unknown = true;
    let preexistingDeparture;
    const result = await runCityWar(f.client,f.protocol,f.config,f.player,{getSettings:()=>s,ledger:usage,mapLoader:f.mapLoader,
      beforeAction(step) {
        preexistingDeparture = Math.floor(Date.now()/1000)+5;
        Object.assign(f.state.fleets[0],{state:2,targetCityId:step.cityId,moveStartTs:preexistingDeparture,moveEndTs:preexistingDeparture+60});
        f.client.serverClockOffsetMs=20000;
      }});
    assert.equal(f.client.writes.length,1);
    assert.equal(result.results[0]?.status,'unknown');
    const record=usage.keyRecord(result.results[0].step.uniqueKey);
    assert(record.details.sentAt > preexistingDeparture);
    assert.equal(record.confirmed,false);
    assert.equal(usage.pendingCounters().cityWarDispatches,1);
  });
  await check('整轮复核截止时不发请求，等待下一次城战检查', async () => {
    const f = warFixture(), s = warForgeSettings(), usage = ledger();
    const result = await runCityWar(f.client,f.protocol,f.config,f.player,{getSettings:()=>s,ledger:usage,
      mapLoader:f.mapLoader,deadline:Date.now()-1});
    assert.equal(f.calls.length,0);
    assert.equal(f.client.writes.length,0);
    assert.equal(result.timedOut,true);
    assert(result.nextCheckAt > Date.now());
  });
  await check('已发派遣的确认读取未发送且超时，保留该队预占并继续其他队', async () => {
    const f = warFixture(), s = warForgeSettings(), usage = ledger();
    Object.assign(s.cityWar,{fleetIds:['1远征船','2远征船'],targetPriority:'original'});
    f.state.fuel = 80;
    f.beforeSend = (name,body) => { if (name==='MoveFleetsToCityRequest') f.unknown = body.buildingId[0]==='1远征船'; };
    const original = f.client.request;
    let failedRead = false;
    f.client.request = async (name,...args) => {
      if (name==='MyFleetsRequest' && f.client.writes.length===1 && !failedRead) {
        failedRead = true;
        throw Object.assign(Error('队列读取超时'),{code:'REQUEST_PRE_SEND_TIMEOUT',notSent:true,request:name});
      }
      return original(name,...args);
    };
    const result = await runCityWar(f.client,f.protocol,f.config,f.player,{getSettings:()=>s,ledger:usage,mapLoader:f.mapLoader});
    assert.equal(failedRead,true);
    assert.deepEqual(result.results.map(row=>[row.step.buildingId,row.status]),[['1远征船','unknown'],['2远征船','confirmed']]);
    assert.equal(f.client.writes.length,2);
    assert.equal(usage.pendingCounters().cityWarPetrol,40);
    assert.equal(usage.confirmedCounters().cityWarDispatches,1);
    assert.equal(result.timedOut,true);
  });
} finally {
  const report = { at: new Date().toISOString(), kind: '虚构受控数据，真实协议编解码；未连接游戏', passed: results.filter(x => x.passed).length, total: results.length, results };
  fs.writeFileSync(path.join(directory, 'result.json'), JSON.stringify(report, null, 2));
  console.log(`个人进度/城战优先专项：${report.passed}/${report.total}`); console.log(path.join(directory, 'result.json'));
  if (report.passed !== report.total) process.exitCode = 1;
}
