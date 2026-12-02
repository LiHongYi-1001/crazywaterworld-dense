import assert from 'node:assert/strict';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { warForgeFixture, warForgeSettings } from './fixtures/war-forge.mjs';
import { createUsageLedger, loadAutomationSettings, saveAutomationSettings, validateSettings } from '../src/automation-settings.mjs';
import { cityWarEnabled, cityWarReservedFleets, cityWarTargetSelected, planCityWar, readCityWar, runCityWar } from '../src/city-war.mjs';
import { planCityWarSpeed } from '../src/city-war-speed.mjs';
import { applyCityWarAssignment, mergeCityWarAssignment, saveCityWarAssignmentDraft } from '../src/city-war-assignment.mjs';
import { runWorldCityAction, worldCityCommands } from '../src/world-city-actions.mjs';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-map-city-test-'));
process.env.CW_DATA_DIR = folder;
let index = 0, total = 0;
async function test(name, run) {
  await run();
  total++;
  console.log('通过：' + name);
}

function fixture() {
  const f = warForgeFixture(), settings = warForgeSettings();
  Object.assign(settings.cityWar, { enabled: false, defenceEnabled: false, autoRepair: false });
  f.state.cities[2].guildIdx = 7;
  f.state.war.declarations.push({ attackGuildIdx: 8, defenceGuildIdx: 7, cityId: 3 });
  f.state.guild.myTitle = f.protocol.GuildMemberTitle.VICE_PRESIDENT;
  f.map.cityInfo[2].neighbors = [1];
  for (const row of f.config.tables['1_CityCfg'].data) row.level = 2;
  f.stage = 0;
  const request = f.client.request, send = f.client.sendWatch;
  f.client.request = async (name, body, response, timeout) => {
    if (name === 'SeasonTaskStageRequest') return { stage: f.stage };
    if (name === 'CityDefenceRequest') return { fleets: [] };
    if (name === 'AllGuildAbstractionRequest') return { guilds: [] };
    return request(name, body, response, timeout);
  };
  f.client.sendWatch = async (name, body, options) => {
    await f.beforeWire?.(name);
    if (name !== 'DeclareWarRequest') return send(name, body, options);
    if (!options.beforeSend()) throw Object.assign(new Error('隔离样本取消发送'), { notSent: true });
    const decoded = f.protocol[name].decode(f.protocol[name].encode(body).finish());
    f.client.writes.push({ name, body: decoded });
    if (!f.unknown) f.state.war.declarations.push({ attackGuildIdx: 7, defenceGuildIdx: f.state.cities[1].guildIdx, cityId: decoded.cityId });
  };
  const ledger = createUsageLedger('测试地图', { file: path.join(folder, 'usage-' + (++index) + '.json') });
  const view = async cityId => {
    const state = await readCityWar(f.client, f.protocol, f.config, f.player, settings.cityWar, { mapLoader: f.mapLoader, cityId });
    return worldCityCommands(f.client, f.protocol, f.config, state, settings, ledger);
  };
  const run = async (cityId, action, fleetIds = [], overrides = {}) => {
    const info = await view(cityId);
    return runWorldCityAction(f.client, f.protocol, f.config, f.player, settings, ledger,
      { cityId, cityKey: info.city.key, action, fleetIds, maxPetrol: 10000, warStartTime: info.commands[action].startTime, ...overrides },
      { enabled: () => true, mapLoader: f.mapLoader });
  };
  return { ...f, f, settings, ledger, view, run };
}

function addAttackCity(f, own = 7, enemy = 8) {
  f.config.tables['1_CityCfg'].data.push({ id: 4, name: '目标丙', guildIndex: 0, level: 2 });
  f.state.cities.push({ id: 4, state: 2, guildIdx: enemy });
  f.map.cityInfo[4] = { gridIdx: 2 };
  f.state.war.declarations.push({ attackGuildIdx: own, defenceGuildIdx: enemy, cityId: 4 });
}

try {
  await test('手动派遣复核超过截止时间时不读取也不发送', async () => {
    const { f, settings, ledger, view } = fixture();
    const info = await view(3), calls = f.calls.length;
    await assert.rejects(runWorldCityAction(f.client, f.protocol, f.config, f.player, settings, ledger,
      { cityId:3, cityKey:info.city.key, action:'move', fleetIds:['1远征船'], maxPetrol:10000 },
      { enabled:() => true, mapLoader:f.mapLoader, deadline:Date.now()-1 }), /复核超时/);
    assert.equal(f.calls.length, calls);
    assert.equal(f.client.writes.length, 0);
  });
  await test('敌方已宣战可攻击，本盟受攻可防守，本盟领土可普通派遣，详情读取不发送游戏动作', async () => {
    const { f, view } = fixture();
    const hostile = await view(2), ally = await view(3);
    assert.equal(hostile.commands.attack.reason, '');
    assert.match(hostile.commands.declare.reason, /已对该城宣战/);
    assert.match(hostile.commands.defence.reason, /本盟城市/);
    assert.match(hostile.commands.move.reason, /本盟已占有/);
    assert.equal(ally.commands.defence.reason, '');
    assert.equal(ally.commands.move.reason, '');
    f.state.war.declarations = [];
    assert.match((await view(2)).commands.attack.reason, /有效宣战/);
    assert.match((await view(3)).commands.defence.reason, /未受到敌盟宣战/);
    assert.equal(f.client.writes.length, 0);
  });
  await test('派遣、攻击和防守显示本人舰队战力，保留 int64 精度及未同步状态', async () => {
    const { f, view } = fixture();
    f.state.fleets[0].power = '9007199254740993';
    f.state.fleets[1].power = 0;
    delete f.state.fleets[2].power;
    const enemy = await view(2), ally = await view(3);
    for (const fleets of [enemy.commands.attack.fleets, ally.commands.defence.fleets, ally.fleets]) {
      assert.deepEqual(fleets.map(row => row.power), ['9007199254740993', '0', null]);
    }
    f.state.fleets[0].owner.playerId = '9007199254740012';
    const unknown = await view(3);
    assert.equal(unknown.commands.defence.fleets[0].power, null);
    assert.equal(unknown.fleets[0].power, null);
    assert.equal(f.client.writes.length, 0);
  });
  await test('宣战校验职位、相邻领土、赛季等级、宣战数量，允许符合条件的无主城市', async () => {
    const { f, view, run } = fixture();
    f.state.war.declarations = [];
    f.state.cities[1].guildIdx = 0;
    f.state.guild.myTitle = f.protocol.GuildMemberTitle.ELITE;
    assert.match((await view(2)).commands.declare.reason, /宣战权限/);
    f.state.guild.myTitle = f.protocol.GuildMemberTitle.PRESIDENT;
    f.map.cityInfo[2].neighbors = [];
    assert.match((await view(2)).commands.declare.reason, /相邻/);
    f.map.cityInfo[2].neighbors = [1];
    f.stage = 1;
    f.config.tables['1_SeasonTaskCfg'] = { data: [{ season: 1, stage: 1, maxCityLevel: 1 }] };
    assert.match((await view(2)).commands.declare.reason, /尚未开放/);
    f.stage = 0;
    f.state.war.declarations = [4, 5, 6].map(cityId => ({ cityId, attackGuildIdx: 7, defenceGuildIdx: 0 }));
    assert.match((await view(2)).commands.declare.reason, /宣战城市上限/);
    f.state.war.declarations = [];
    assert.equal((await run(2, 'declare')).status, 'confirmed');
    assert.deepEqual(f.client.writes.map(row => row.name), ['DeclareWarRequest']);
    assert.equal(f.client.writes[0].body.cityId, 2);
    assert.equal((await view(2)).commands.attack.reason, '');
  });
  await test('点击确认与发送之间发生权限变更，取消宣战，未知结果待核对', async () => {
    const { f, run } = fixture();
    f.state.war.declarations = [];
    f.beforeWire = () => f.client.emit('message', { name: 'SCGuildMemberTitleChange', body: {} });
    await assert.rejects(run(2, 'declare'), /取消发送/);
    assert.equal(f.client.writes.length, 0);
    f.beforeWire = null;
    f.unknown = true;
    assert.equal((await run(2, 'declare')).status, 'pending');
    await assert.rejects(run(2, 'declare'), /结果待确认/);
    assert.equal(f.client.writes.length, 1);
  });
  await test('攻守临时设定可选忙碌舰队，宣战后可预设，不检查汽油及派遣额度', async () => {
    const { f, run, view, ledger, settings } = fixture();
    for (const fleet of f.state.fleets) { fleet.state = 4; fleet.durability = 0; }
    f.state.fuel = 0;
    f.state.war.startTime = Math.floor(Date.now() / 1000) + 120;
    ledger.confirm(ledger.reserve({ cityWarDispatches: settings.cityWar.dailyDispatchLimit, cityWarPetrol: 20000 }));
    const usage = ledger.snapshot();
    const enemy = await view(2), ally = await view(3);
    assert.equal(enemy.commands.attack.reason, '');
    assert.equal(ally.commands.defence.reason, '');
    assert.equal(ally.commands.move.reason, '当前没有可用舰队');
    assert.equal(ally.commands.defence.fleets[0].state, '维修中');
    for (const [city, side] of [[2, 'attack'], [3, 'defence']]) {
      f.calls.length = 0;
      const result = await run(city, side, ['1远征船']);
      assert.equal(result.cityWarAssignment.fleets['1远征船'].direction, side);
      assert.equal(result.cityWarAssignment.fleets['1远征船'].cityId, city);
      const finalReads = f.calls.map(row => row.name).slice(f.calls.findLastIndex(row => row.name === 'WarDeclarationRequest'));
      assert(!finalReads.includes('MyFleetsRequest') && !finalReads.includes('AllItemRequest'));
    }
    assert.deepEqual(ledger.snapshot(), usage);
    assert.deepEqual(f.client.writes, []);
  });
  await test('普通派遣可在非城战或宣战列表缺失时发往本盟城市', async () => {
    const { f, run, ledger } = fixture();
    f.beforeRead = name => { if (name === 'WarDeclarationRequest') throw new Error('模拟暂不可用'); };
    assert.equal((await run(3, 'move', ['3远征船'])).status, 'confirmed');
    assert.equal(ledger.confirmedCounters().cityWarDispatches, undefined);
    await assert.rejects(run(2, 'move', ['1远征船']), /本盟已占有/);
  });
  await test('临时设定复核城池、舰队和本场时段，普通派遣仍要求可用舰队', async () => {
    const { f, run, view } = fixture();
    f.state.fleets[1].state = 4;
    await assert.rejects(run(3, 'move', ['2远征船']), /舰队或出征额度已变化/);
    await assert.rejects(run(2, 'attack', ['1远征船'], { cityKey: '1001001:1:2:0' }), /城市归属/);
    await assert.rejects(run(2, 'attack', ['4远征船']), /所选舰队已变化/);
    await assert.rejects(run(3, 'defence', ['1远征船'], { warStartTime: f.state.war.startTime - 300 }), /城战时段已变化/);
    f.state.war.endTime = Math.floor(Date.now() / 1000);
    assert.equal((await view(3)).commands.defence.reason, '本次城战已结束');
    assert.equal(f.client.writes.length, 0);
  });
  await test('普通派遣结果未知时保留舰队占用，服务器拒绝时释放', async () => {
    const pending = fixture();
    pending.f.unknown = true;
    assert.equal((await pending.run(3, 'move', ['1远征船'])).status, 'pending');
    assert.equal(pending.ledger.snapshot().uncertain, 1);
    await assert.rejects(pending.run(3, 'move', ['1远征船']), /舰队或出征额度已变化/);
    assert.equal(pending.f.client.writes.length, 1);
    const rejected = fixture();
    rejected.f.reject = true;
    await assert.rejects(rejected.run(3, 'move', ['1远征船']), /明确拒绝/);
    assert.equal(rejected.ledger.snapshot().uncertain, 0);
  });
  await test('两队进攻不同城与一队防守可同时生效，逐队预留、加速及接续出征', async () => {
    const { f, run, settings, ledger } = fixture();
    addAttackCity(f);
    const expected = [['1远征船', 2, false], ['2远征船', 4, false], ['3远征船', 3, true]];
    let assignment;
    for (const [id, city, defence] of expected) {
      const update = (await run(city, defence ? 'defence' : 'attack', [id])).cityWarAssignment;
      assignment = mergeCityWarAssignment(assignment, update);
    }
    const reassigned = mergeCityWarAssignment(assignment, (await run(3, 'defence', ['2远征船'])).cityWarAssignment);
    assert.deepEqual(reassigned.fleets, { ...assignment.fleets, '2远征船': { ...assignment.fleets['3远征船'] } });
    settings.cityWar.dispatchSpeedUp = true;
    Object.assign(settings.resources, { allowDiamonds: true, diamondDailyLimit: 1000, diamondThreshold: 0 });
    f.config.tables.WorldParamCfg.data.push({ paramName: '行军加速消耗', paramValue: 30 });
    const effective = applyCityWarAssignment(settings, assignment);
    const snapshot = await readCityWar(f.client, f.protocol, f.config, f.player, effective.cityWar, { mapLoader: f.mapLoader });
    const orders = plan => plan.actions.map(row => [row.buildingId, row.cityId, Boolean(row.defence)]);
    assert.deepEqual(orders(planCityWar(snapshot, effective)), expected);
    assert.deepEqual(cityWarReservedFleets(snapshot, effective), expected.map(([id]) => id));
    const unavailable = { ...snapshot, targets: snapshot.targets.filter(row => row.id !== 4) };
    assert.deepEqual(cityWarReservedFleets(unavailable, effective), ['1远征船', '3远征船']);
    assert.deepEqual(orders(planCityWar(unavailable, effective)), [expected[0], expected[2]]);
    const unconfirmed = { ...snapshot, diamonds: 1000, fleets: snapshot.fleets.map((fleet, index) => ({ ...fleet,
      state: 2, targetCityId: expected[index][1], moveStartTs: snapshot.now - 1, moveEndTs: snapshot.now + 200 })) };
    assert.deepEqual(orders(planCityWarSpeed(unconfirmed, f.config, effective, ledger)), []);
    assert.deepEqual(planCityWar({ ...snapshot, startTime: snapshot.startTime + 1 }, effective).actions, []);
    assert.deepEqual(f.client.writes, []);
    const executed = await runCityWar(f.client, f.protocol, f.config, f.player, { getSettings: () => effective, ledger, mapLoader: f.mapLoader });
    assert.deepEqual(executed.results.map(({ step }) => [step.buildingId, step.cityId, Boolean(step.defence)]), expected);
    assert.deepEqual(f.client.writes.map(({ name, body }) => [name, body.buildingId[0], body.cityId]),
      expected.map(([id, city]) => ['MoveFleetsToCityRequest', id, city]));
    const sailing = await readCityWar(f.client, f.protocol, f.config, f.player, effective.cityWar, { mapLoader: f.mapLoader });
    const marching = { ...sailing, diamonds: 1000, fleets: sailing.fleets.map((fleet, index) => ({ ...fleet,
      targetCityId: index === 0 ? 4 : fleet.targetCityId, moveEndTs: sailing.now + 200 })) };
    assert.deepEqual(orders(planCityWarSpeed(marching, f.config, effective, ledger)), expected.slice(1));
  });
  await test('常驻逐队目标覆盖全局，城战预留、接续和临时指派均按舰队区分', async () => {
    const { f, run, settings, ledger } = fixture();
    addAttackCity(f);
    const legacy = structuredClone(settings); delete legacy.cityWar.fleetTargets;
    assert.deepEqual(validateSettings(legacy).cityWar.fleetTargets, {});
    Object.assign(settings.cityWar, { enabled: true, defenceEnabled: true, fleetIds: ['1远征船', '2远征船', '3远征船'],
      fleetRoles: { '1远征船': 'attack', '2远征船': 'attack', '3远征船': 'defence' },
      targetMode: 'selected', targetPriority: 'original', cityRefs: ['1:2'], defenceTargetMode: 'selected', defenceCityRefs: [],
      fleetTargets: { '1远征船': { attack: '1:4' }, '3远征船': { defence: '1:3' } }, dispatchSpeedUp: true });
    Object.assign(settings.resources, { allowDiamonds: true, diamondDailyLimit: 1000, diamondThreshold: 0 });
    f.config.tables.WorldParamCfg.data.push({ paramName: '行军加速消耗', paramValue: 30 });
    const invalid = structuredClone(settings);
    invalid.cityWar.fleetTargets['1远征船'].attack = '无效城市';
    assert.throws(() => validateSettings(invalid), error => !!error.fields?.['cityWar.fleetTargets']);
    const file = path.join(folder, 'fleet-target-settings.json');
    saveAutomationSettings('fleet-targets', settings, { revision: 0, file });
    const stored = loadAutomationSettings('fleet-targets', { file }).settings;
    const snapshot = await readCityWar(f.client, f.protocol, f.config, f.player, stored.cityWar, { mapLoader: f.mapLoader });
    const targets = plan => plan.actions.map(row => [row.buildingId, row.cityId, Boolean(row.defence)]);
    const expected = [['1远征船', 4, false], ['2远征船', 2, false], ['3远征船', 3, true]];
    assert.deepEqual(targets(planCityWar(snapshot, stored)), expected);
    assert.deepEqual(cityWarReservedFleets(snapshot, stored), expected.map(([id]) => id));
    const absent = { ...snapshot, targets: snapshot.targets.filter(row => row.id !== 4) };
    assert.deepEqual(targets(planCityWar(absent, stored)), expected.slice(1));
    const assignment = (await run(2, 'attack', ['1远征船'])).cityWarAssignment;
    const effective = applyCityWarAssignment(stored, assignment);
    assert.deepEqual(targets(planCityWar(snapshot, effective)), [['1远征船', 2, false], ...expected.slice(1)]);
    assert.deepEqual(targets(planCityWar({ ...snapshot, startTime: snapshot.startTime + 1 }, effective)), expected);
    const edits = structuredClone(effective);
    edits.cityWar.fleetTargets['1远征船'].attack = '1:2';
    const revised = saveCityWarAssignmentDraft(edits, stored, assignment);
    assert.equal(revised.assignment, null);
    assert.equal(revised.settings.cityWar.fleetTargets['1远征船'].attack, '1:2');
    await runCityWar(f.client, f.protocol, f.config, f.player, { getSettings: () => stored, ledger, mapLoader: f.mapLoader });
    const sailing = await readCityWar(f.client, f.protocol, f.config, f.player, stored.cityWar, { mapLoader: f.mapLoader });
    const travelling = { ...sailing, diamonds: 1000, fleets: sailing.fleets.map((fleet, index) => ({ ...fleet,
      targetCityId: index === 0 ? 2 : fleet.targetCityId, moveEndTs: sailing.now + 200 })) };
    assert.deepEqual(targets(planCityWarSpeed(travelling, f.config, stored, ledger)), expected.slice(1));
  });
  await test('旧临时记录按舰队读取，未选中的舰队沿用自己的常驻设置', async () => {
    const { f, run, settings } = fixture();
    addAttackCity(f);
    const { fleets, ...window } = (await run(2, 'attack', ['1远征船'])).cityWarAssignment;
    const file = path.join(folder, 'legacy-settings.json');
    const legacy = { ...window, attack: { cityId: 2, cityName: fleets['1远征船'].cityName, fleetIds: ['1远征船'] } };
    Object.assign(settings.cityWar, { enabled: true, targetMode: 'selected', cityRefs: ['1:4'] });
    fs.writeFileSync(file, JSON.stringify({ version: 1, accounts: { legacy: { revision: 1, settings, cityWarAssignment: legacy } } }));
    const loaded = loadAutomationSettings('legacy', { file });
    assert.deepEqual(loaded.cityWarAssignment, { ...window, fleets });
    const effective = applyCityWarAssignment(loaded.settings, loaded.cityWarAssignment);
    const snapshot = await readCityWar(f.client, f.protocol, f.config, f.player, effective.cityWar, { mapLoader: f.mapLoader });
    assert.deepEqual(planCityWar(snapshot, effective).actions.map(row => [row.buildingId, row.cityId]), [['1远征船', 2], ['2远征船', 4]]);
    assert.deepEqual(loaded.settings.cityWar.cityRefs, ['1:4']);
  });
  await test('临时指派期间编辑、预览和保存使用常驻目标，显式选择同城也不会扩大范围', async () => {
    const { saveStore } = await import('../src/accounts.mjs');
    const { createConsole } = await import('../src/server.mjs');
    const { f, settings } = fixture();
    f.alignScenarioOne();
    f.state.cities[2].guildIdx = 1;
    f.state.war.declarations.push({ attackGuildIdx: 2, defenceGuildIdx: 1, cityId: 3 });
    const id = 'city-editor';
    Object.assign(settings.cityWar, { mode:'legacy', enabled:false, defenceEnabled:false, fleetIds:['1远征船','2远征船'] });
    const assignment = { worldId:String(f.player.worldId), playerId:String(f.player.playerId), guildId:String(f.player.guildId),
      scenarioId:f.player.scenarioId, startTime:f.state.war.startTime, endTime:f.state.war.endTime,
      expiresAt:f.state.war.endTime*1000, fleets:{ '1远征船':{ direction:'defence', cityId:3, cityName:'本场目标' } } };
    saveStore({ version:1, activeId:id, accounts:[{ id, label:id, url:'ws://127.0.0.1:1', login:{}, automation:{ enabled:false } }] });
    saveAutomationSettings(id, settings, { revision:0, cityWarAssignment:assignment });
    await bindConsoleFixtureGuests();
    const app = createConsole({ port:0 }), origin = await app.listen();
    const call = async (route, body) => {
      const response = await fetch(origin+'/api/'+route+'?account='+id,
        body ? { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body) } : {});
      return { status:response.status, data:await response.json() };
    };
    try {
      await call('settings');
      const session = app.sessions.get(id);
      session.client=f.client; session.player=f.player; session.paused=false;
      const edit = (await call('settings')).data;
      assert.equal(edit.settings.cityWar.defenceEnabled,false);
      assert.equal(edit.settings.cityWar.defenceTargetMode,'alliance');
      assert.deepEqual(edit.settings.cityWar.defenceCityRefs,[]);
      assert.deepEqual(edit.cityWarAssignment.fleets,assignment.fleets);
      Object.assign(edit.settings.cityWar,{ mode:'defence', defenceTargetMode:'selected', defenceCityRefs:['1:3'] });
      const preview = await call('settings/preview',{ category:'cityWar', settings:edit.settings });
      assert.equal(preview.status,200,JSON.stringify(preview.data));
      const saved = await call('settings',{ settings:edit.settings, revision:edit.revision,
        cityWarAssignmentEndTime:edit.cityWarAssignment.endTime });
      assert.equal(saved.status,200,JSON.stringify(saved.data));
      const stored = loadAutomationSettings(id);
      assert.deepEqual(stored.settings.cityWar.defenceCityRefs,['1:3']);
      assert.equal(stored.settings.cityWar.defenceTargetMode,'selected');
      assert.equal(cityWarTargetSelected(stored.settings.cityWar,{defence:true,ref:'1:7'},'2远征船'),false);
      assert.deepEqual(stored.cityWarAssignment.fleets,assignment.fleets);
      const stopping = structuredClone(saved.data.settings);
      stopping.cityWar.fleetIds = [];
      const stopped = await call('settings',{ settings:stopping, revision:saved.data.revision,
        cityWarAssignmentEndTime:assignment.endTime });
      assert.equal(stopped.status,200,JSON.stringify(stopped.data));
      assert.equal(stopped.data.cityWarAssignment,null);
      assert.deepEqual(stopped.data.settings.cityWar.defenceCityRefs,['1:3']);
      assert.equal(cityWarEnabled(stopped.data.settings),false);
      assert.equal(f.client.writes.length,0);
    } finally {
      app.server.closeAllConnections();
      await app.close();
    }
  });
  await test('旧版单向城战配置可清空参与舰队并保留旧目标', () => {
    const settings = warForgeSettings();
    Object.assign(settings.cityWar,{mode:'legacy',enabled:true,defenceEnabled:false,targetMode:'selected',cityRefs:['1:2'],fleetIds:[]});
    const file=path.join(folder,'stopped-legacy-settings.json');
    saveAutomationSettings('stopped-legacy',settings,{revision:0,file});
    const stored=loadAutomationSettings('stopped-legacy',{file}).settings;
    assert.deepEqual(stored.cityWar.fleetIds,[]);
    assert.deepEqual(stored.cityWar.cityRefs,['1:2']);
    assert.equal(cityWarEnabled(stored),false);
  });
  await test('HTTP 保存攻守设定跨重启，战后恢复原配置和职责，保留期间保存的其他改动', async () => {
    const { saveStore } = await import('../src/accounts.mjs');
    const { createConsole } = await import('../src/server.mjs');
    const { f, settings } = fixture();
    f.alignScenarioOne();
    f.state.cities[2].guildIdx = 1;
    f.state.war.declarations.push({ attackGuildIdx: 2, defenceGuildIdx: 1, cityId: 3 });
    addAttackCity(f, 1, 2);
    Object.assign(settings.cityWar, { nativeCount: 0, targetPriority: 'original' });
    f.state.war.endTime = Math.floor(Date.now()/1000) + 8;
    const accounts = ['city-a', 'city-b'].map(id => ({ id, label: id, url: 'ws://127.0.0.1:1', login: {}, automation: { enabled: false } }));
    saveStore({ version: 1, activeId: 'city-a', accounts });
    saveAutomationSettings('city-a', settings, { revision: 0 });
    await bindConsoleFixtureGuests();
    let app = createConsole({ port: 0 }), origin = await app.listen();
    const call = async (url, body, account = 'city-a') => {
      const response = await fetch(origin + '/api/' + url + (url.includes('?') ? '&' : '?') + 'account=' + account,
        body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
      return { status: response.status, data: await response.json() };
    };
    try {
      await call('settings');
      const session = app.sessions.get('city-a');
      session.client = f.client; session.player = f.player; session.paused = false;
      const target = await call('world/target?layer=cities&key=city-3');
      assert.equal(target.status, 200, JSON.stringify(target.data));
      assert.equal(target.data.cityActions.commands.defence.reason, '');
      const attack = await call('world/target?layer=cities&key=city-2');
      assert.equal(attack.status, 200, JSON.stringify(attack.data));
      const otherAttack = await call('world/target?layer=cities&key=city-4');
      assert.equal(otherAttack.status, 200, JSON.stringify(otherAttack.data));
      const selection = (city, action, fleet) => ({ cityId: city.city.id, cityKey: city.city.key, action, fleetIds: [fleet], warStartTime: city.commands[action].startTime });
      const defend = selection(target.data.cityActions, 'defence', '3远征船');
      const rejected = await call('world/cities/action', defend);
      assert.equal(rejected.status, 400);
      assert.equal(f.client.writes.length, 0);
      for (const payload of [defend, selection(attack.data.cityActions, 'attack', '1远征船'), selection(otherAttack.data.cityActions, 'attack', '2远征船')]) {
        const saved = await call('world/cities/action', { ...payload, confirm: true });
        assert.equal(saved.status, 200, JSON.stringify(saved.data));
        assert.equal(saved.data.cityWarAssignmentEndTime, f.state.war.endTime);
      }
      const saved = (await call('settings')).data;
      assert.deepEqual(saved.settings.cityWar, settings.cityWar);
      const orders = saved.cityWarAssignment.fleets;
      assert.equal(orders['1远征船'].cityId, 2);
      assert.equal(orders['2远征船'].cityId, 4);
      const map = await call('world/target?layer=cities&key=city-2');
      assert.deepEqual(map.data.cityActions.commands.attack.fleets.find(row => row.id === '2远征船').assignment, orders['2远征船']);
      const preview = await call('settings/preview', { category: 'cityWar', settings: saved.settings });
      assert.equal(preview.status, 200, JSON.stringify(preview.data));
      assert.deepEqual(preview.data.actions.filter(row => row.kind === 'cityDispatch').map(row => row.label), [
        '远征舰队 1 队接续进攻' + orders['1远征船'].cityName,
        '远征舰队 2 队接续进攻' + orders['2远征船'].cityName,
        '远征舰队 3 队接续防守' + orders['3远征船'].cityName,
      ]);
      assert.deepEqual(loadAutomationSettings('city-a').settings.cityWar, settings.cityWar);
      assert.equal((await call('settings', null, 'city-b')).data.settings.cityWar.defenceEnabled, false);
      const toggled = await call('loop/control', { confirm: true, key: 'cityWar.dispatchSpeedUp', enabled: true, revision: saved.revision });
      assert.equal(toggled.status, 200, JSON.stringify(toggled.data));
      const expected = { ...settings.cityWar, dispatchSpeedUp: true };
      assert.deepEqual(loadAutomationSettings('city-a').settings.cityWar, expected);
      assert.deepEqual((await call('settings/export')).data.settings.cityWar, expected);
      assert.equal(f.client.writes.length, 0);
      app.server.closeAllConnections(); await app.close();
      app = createConsole({ port: 0 }); origin = await app.listen();
      await call('settings');
      const resumed = app.sessions.get('city-a');
      f.client.connected = true; resumed.client = f.client;
      resumed.player = { ...f.player, playerId: '12345' };
      assert.deepEqual((await call('settings')).data.settings.cityWar, expected);
      resumed.player = f.player;
      assert.deepEqual((await call('settings')).data.cityWarAssignment.fleets, orders);
      const deadline = Date.now() + 10000;
      while (loadAutomationSettings('city-a').cityWarAssignment) {
        assert(Date.now() < deadline, '城战结束时应自动释放临时设定');
        await sleep(25);
      }
      const restored = (await call('settings')).data;
      assert.equal(restored.cityWarAssignment, null);
      assert.deepEqual(restored.settings.cityWar, expected);
      const late = await call('world/cities/action', { ...defend, confirm: true });
      assert.equal(late.status, 400);
      assert.match(late.data.error, /城战已结束/);
      assert.equal(f.client.writes.length, 0);
    } finally {
      app.server.closeAllConnections();
      await app.close();
    }
  });
  console.log('地图城市操作专项 ' + total + '/' + total + ' 通过');
} finally {
  const target = fs.realpathSync(folder);
  if (path.dirname(target) !== fs.realpathSync(os.tmpdir()) || !path.basename(target).startsWith('cw-map-city-test-')) throw new Error('测试目录边界不匹配');
  fs.rmSync(target, { recursive: true, force: true });
}
