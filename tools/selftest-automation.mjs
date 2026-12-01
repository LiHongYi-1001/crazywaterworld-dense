import assert from 'node:assert/strict';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import fs from 'node:fs';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { automationTasks, defaultFishingGoldReserve } from '../src/automation.mjs';
import { surveyDailies, runDailies } from '../src/dailies.mjs';
import { exactAutomationId } from '../src/automation-policy.mjs';
import { createUsageLedger, defaultSettings, exportAutomationSettings, importAutomationSettings } from '../src/automation-settings.mjs';
import { runWorld } from '../src/world.mjs';
import { runLoop } from '../src/loop.mjs';
import { testFishing } from './selftest-fishing.mjs';
import { testFishingUpgrade } from './selftest-fishing-upgrade.mjs';
import { testAntiqueRecruit } from './selftest-antique-recruit.mjs';
import { testActivitySchedule } from './selftest-activity-schedule.mjs';
import { testResidentOrders } from './selftest-resident-orders.mjs';
import { testResidentHttp } from './selftest-resident-http.mjs';
import { rewardSchedule } from '../src/reward-schedule.mjs';

// Never use the player's account store or open a game connection.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-auto-test-'));
process.env.CW_DATA_DIR = dir;
process.env.CW_CONFIG_PACK = path.join(dir, 'config.json');
fs.writeFileSync(process.env.CW_CONFIG_PACK, JSON.stringify([
  [1, 'ItemCfg', { data: [{ id: '烤鱼', show_name: '烤鱼' }] }],
  [2, 'ResourceCfg', { data: [{ id: 'GOLD', show_name: '金币' }] }],
  [3, 'WorkerBaseCfg', { data: [{ id: 1, showName: '居民甲' }, { id: 2, showName: '居民乙' }] }],
]));
const { saveStore, DATA_DIR } = await import('../src/accounts.mjs');
assert.equal(DATA_DIR, dir);
const { GameClient } = await import('../src/client.mjs');
const { createConsole } = await import('../src/server.mjs');
let logins = 0;
let finishedLogins = 0;
GameClient.prototype.connect = async function () {
  logins++;
  this.socket = { readyState: 1, close() { this.readyState = 3; } };
  return { playerInfo: { worldId: 1, playerId: 101 } };
};
GameClient.prototype.send = function (name) {
  assert.equal(name, 'LoginFinishRequest');
  finishedLogins++;
  this.emit('message', { name: 'SCAllActivity', body: { festivalActivities: [
    { type: '捞尸人联动活动', subActivity: [{ subActivityType: 30 }] },
  ] } });
};
GameClient.prototype.request = async name => {
  if (name === 'MyFleetsRequest' || name === 'WorldRequest') return {};
  if (name === 'OnWaterRequest') return { building: [] };
  if (name === 'AllItemRequest') return { items: [] };
  assert.equal(name, 'EmailBoxRequest');
  return {};
};
const tasks = Object.fromEntries(automationTasks.map(t => [t.key, t.key === 'mail']));
saveStore({ activeId: 'a', accounts: ['a', 'b'].map(id => ({
  id, url: 'ws://invalid.invalid', login: {}, automation: { tasks, enabled: id === 'a' },
})) });
let app;
async function open() {
  await bindConsoleFixtureGuests();
  app = createConsole({ port: 0 });
  await app.listen();
}
async function api(id, route, payload) {
  const url = 'http://127.0.0.1:' + app.server.address().port + '/api/loop' + route + '?account=' + id;
  const res = await fetch(url, payload && { method: 'POST', body: JSON.stringify({ confirm: true, ...payload }) });
  assert.equal(res.status, 200);
  return res.json();
}
try {
  await open();
  const resumed=await api('a', '');assert.equal(resumed.running,true,JSON.stringify({error:resumed.error,logins,finishedLogins}));
  assert.equal(finishedLogins, logins);
  assert.equal(app.sessions.get('a').client.festivals[0].type, '捞尸人联动活动');
  const request = (route, payload) => fetch('http://127.0.0.1:' + app.server.address().port + '/api/' + route + '?account=a',
    payload && { method: 'POST', body: JSON.stringify(payload) });
  const player = app.sessions.get('a').player;
  app.sessions.get('a').client.emit('message', { name: 'SCPlayerExpUpdate', body: { level: 7, exp: 100 } });
  assert.equal(player.level, 7);
  assert.equal((await api('a', '')).fishingGoldReserve, defaultFishingGoldReserve);
  assert.equal((await api('a', '')).tasks.find(t => t.key === 'fishEnhance').enabled, false);
  await api('a', '/fishing-reserve', { fishingGoldReserve: 12500 });
  assert.equal((await request('loop/fishing-reserve', { fishingGoldReserve: -1 })).status, 400);
  assert.equal((await api('b', '')).fishingGoldReserve, defaultFishingGoldReserve);
  assert.equal((await (await request('accounts/pause', { paused: true })).json()).paused, true);
  const before = logins;
  await app.close();
  await open();
  assert.equal((await api('a', '')).running, false);
  assert.equal((await api('a', '')).fishingGoldReserve, 12500);
  for (const [route, payload] of [['overview'], ['connect', {}], ['worlds/enter', { confirm: true, worldId: 1 }], ['loop/start', { confirm: true }]]) {
    assert.match((await (await request(route, payload)).json()).error, /账号已暂停/);
  }
  assert.equal(logins, before);
  assert.equal((await (await request('accounts/pause', { paused: false })).json()).paused, false);
  assert.equal((await api('a', '')).running, true);
  assert.equal(logins, before + 1);
  assert.equal((await api('b', '')).running, false);
  await api('a', '/task', { key: 'mail', enabled: false });
  await app.sessions.get('a').loop.job;
  assert.equal((await api('b', '')).tasks.find(t => t.key === 'mail').enabled, true);
  await app.close();
  await open();
  const paused = await api('a', '');
  assert.equal(paused.running, false);
  assert.equal(paused.tasks.some(t => t.enabled), false);
  await api('a', '/task', { key: 'mail', enabled: true });
  await api('a', '/start', { everySeconds: 120 });
  await app.close();
  await open();
  assert.equal((await api('a', '')).everyMs, 120000);
  assert.equal((await api('a', '')).running, true);
  await api('a', '/stop', {});
  await app.sessions.get('a').loop.job;
  assert.equal((await api('a', '')).running, false);

  let build = true;
  const sent = [];
  const plan = { actions: ['build', 'build', 'gainFactory'].map((kind, index) =>
    ({ kind, request: kind, body: { index } })) };
  await runWorld({ async sendWatch(name) { sent.push(name); build = false; } },
    { build: true, gainFactory: true }, plan, { allowMutate: true, enabled: kind => kind !== 'build' || build });
  assert.deepEqual(sent, ['build', 'gainFactory']);

  // Free recruitment must use the current account's building state on each round.
  function recruitClient() {
    return {
      buildings: [], ways: [],
      async request(name, body) {
        switch (name) {
          case 'DailyTaskInfoRequest': return { dailyTask: [{ id: 1002, progress: 0, targetProgress: 1 }] };
          case 'AllItemRequest': return { items: [] };
          case 'AllResourceRequest': return { list: [] };
          case 'RecruitInfoRequest': return { hero: { freeEndTimeSeconds: 0 } };
          case 'OnWaterRequest':
            if (!this.buildings) throw new Error('暂时无法读取建筑');
            return { building: this.buildings };
          case 'RecruitStartRequest': this.ways.push(body.way); return {};
          default: throw new Error('意外请求：' + name);
        }
      },
    };
  }
  const recruitProtocol = { OnWaterRequest: true, OnWaterResponse: true, RecruitStartRequest: true, RecruitStartResponse: true };
  async function recruitRound(client, buildings, expected, waitReason) {
    client.buildings = buildings;
    const before = client.ways.length;
    const survey = await surveyDailies(client, recruitProtocol, { probeGift: false });
    if (waitReason) {
      assert.equal(survey.tasks[0].status, 'waiting');
      assert.match(survey.tasks[0].reason, waitReason);
    }
    await runDailies(client, recruitProtocol, survey, { allowMutate: true, claimRewards: false });
    assert.deepEqual(client.ways.slice(before), expected);
  }
  const unbuilt = [{ buildingId: '1广播站', level: 0 }];
  const constructing = [{ buildingId: '1广播站', level: 0, buildFinishTime: Date.now() / 1000 + 60 }];
  const built = [{ buildingId: '1广播站', level: 1 }];
  const accountA = recruitClient(), accountB = recruitClient();
  await recruitRound(accountA, [], [], /未建/);
  await recruitRound(accountA, unbuilt, [], /未建/);
  await recruitRound(accountB, built, [1]);
  await recruitRound(accountA, constructing, [], /建造|竣工/);
  await recruitRound(accountA, null, [], /读取/);
  await recruitRound(accountA, built, [1]);
  await recruitRound(accountB, null, [], /读取/);
  // Two reward periods expire between ordinary rounds. The server clock is 2 s ahead.
  const realNow = Date.now;
  let now = 100_000, finish = 105;
  const draws = [];
  try {
    Date.now = () => now;
    const client = { serverClockOffsetMs: 2000, async request(name) {
      if (name === 'AfkInfoRequest') return { afkInfo: { afkFinishTime: finish } };
      assert.equal(name, 'DrawAfkRewardRequest');
      draws.push(now);
      finish += 4;
      return { afkFinishTime: finish };
    } };
    await runLoop(client, { DrawAfkRewardRequest: true, DrawAfkRewardResponse: true }, {
      allowMutate: true, rounds: 2, everyMs: 10_000, isEnabled: key => key === 'afk',
      sleep: async ms => { now += ms; },
    });
    assert.deepEqual(draws, [103_000, 107_000]);

    now = 100_000;
    const work = [];
    const worldUpdates = [];
    let collected = false, restocked = false;
    const factoryClient = { connected: true, serverClockOffsetMs: 2000, async request(name) {
      if (name === 'GainFactoryProduceRequest') { collected = true; work.push(['收成品', now]); return {}; }
      if (name === 'AllItemRequest') return { items: collected ? [{ itemId: '布匹', num: 1 }] : [] };
      if (name === 'WeekInfoRequest') return { activityTime: [] };
      assert.equal(name, 'OnWaterRequest');
      const done = now >= 103_000;
      const factoryQ = restocked ? [{ productId: '布匹', finishTime: 200 }] : done ? [] : [{ productId: '布匹', finishTime: 105 }];
      return { workerOrder: [], building: [
        { buildingId: '1材料厂', level: 1, factory: { factoryQ, finishedProducts: done && !collected ? [{ id: '布匹', num: 1 }] : [] } },
        { buildingId: '1民居', level: 1 },
      ] };
    }, async sendWatch(name) {
      assert.equal(name, 'StartFactoryProduceRequest');
      assert.equal(collected, true);
      restocked = true;
      work.push(['补产', now]);
    } };
    const config = { tables: {
      BuildingCfg: { data: [{ buildingType: '材料厂' }, { buildingType: '民居' }] },
      GameParamCfg: { data: [{ paramName: '产品存量初始上限', paramValue: 50 }] },
      BuildingProduceParamCfg: { data: [{ paramName: '制造位上限', paramValue: 1 }] },
      BuildingProduceCfg: { data: [{ buildType: '材料厂', unlockLevel: 1, itemId: '布匹', produceTime: 60 }] },
      BuildingUpgradeCfg: { data: [{ buildingType: '民居', level: 2, playerLevel: 1, curPeople: 0, consume: [['布匹', 2]] }] },
    } };
    const factoryProtocol = { OnWaterRequest: true, OnWaterResponse: true, GainFactoryProduceRequest: true,
      GainFactoryProduceResponse: true, StartFactoryProduceRequest: true, AllItemRequest: true, AllItemResponse: true,
      WeekInfoRequest: true, WeekOrderInfoRequest: true };
    const factoryLoop = { config, allowMutate: true, rounds: 2, everyMs: 10_000, sleep: async ms => { now += ms; } };
    await runLoop(factoryClient, factoryProtocol, { ...factoryLoop, isEnabled: k => ['collect', 'startProduce'].includes(k),
      onWorldUpdated: () => { assert(collected && restocked, '收货和补产的轮间检查结束后再通知'); worldUpdates.push(now); } });
    assert.deepEqual(work, [['收成品', 103_250], ['补产', 103_250]]);
    assert.deepEqual(worldUpdates,[103_250], '同一次轮间检查只发送一次世界更新通知');

    const factorySettings = defaultSettings();
    Object.assign(factorySettings.factory, { keepStock: 0, demandPriority: ['building'] });
    for (const supply of [true, false]) {
      now = 100_000;
      collected = restocked = false;
      work.length = 0;
      factorySettings.building.supply = supply;
      const run = await runLoop(factoryClient, factoryProtocol, { ...factoryLoop, player: { level: 43 },
        getSettings: () => factorySettings, isEnabled: key => ['collect', 'startProduce', 'buildSupply'].includes(key) });
      assert.deepEqual(work, supply ? [['收成品', 103_250], ['补产', 103_250]] : [['收成品', 103_250]]);
      if (supply) assert(run.history[0].world.results.some(row => row.step?.productionSource === 'building'));
    }
  } finally { Date.now = realNow; }
  // Progression gates are checked on every round. An unchanged wait is logged
  // once; reaching the required level changes the reason without a new login.
  {
    const player = { level: 6 };
    const notices = [];
    const config = { tables: { ModuleOpenCfg: { data: [
      { moduleId: '小玩法升级', playerLevel: 7 }, { moduleId: '藏品', playerLevel: 10 },
    ] } } };
    const client = { connected: true, async request(name) {
      assert.equal(name, 'OnWaterRequest', '没有广播站或钓鱼椅时应只读海面信息');
      return { building: [] };
    } };
    await runLoop(client, {}, { player, config, allowMutate: true, rounds: 3, everyMs: 1,
      isEnabled: key => ['fishEnhance', 'freeAntiqueRecruit', 'antiqueRecruitRewards'].includes(key),
      sleep: async () => {}, onStep: entry => notices.push(entry),
      onRound: ({ round }) => { if (round === 2) player.level = 10; },
    });
    assert.equal(notices.filter(n => n.round === 1 && n.skipped).length, 3);
    assert.equal(notices.filter(n => n.round === 2).length, 0);
    assert.deepEqual(notices.filter(n => n.round === 3).map(n => n.reason).sort(),
      ['广播站尚未建成', '广播站尚未建成', '尚未建成钓鱼椅'].sort());
  }
  await testFishing();
  await testFishingUpgrade();
  await testAntiqueRecruit();
  {
    const task = { id: 1005, progress: 1, targetProgress: 3 };
    let tickets = 0, fights = 0, changed = false;
    const client = { async request(name, body, response, timeout, options) {
      if (name === 'DailyTaskInfoRequest') return { dailyTask: [task] };
      if (name === 'AllResourceRequest') return { list: [{ res: 5, amount: tickets }] };
      if (name === 'ArenaInfoRequest') return {
        myself: { id: 1, rankNo: 10, power: 200 },
        challenges: [{ id: '9007199254740993', rankNo: 8, power: 150 }, { id: 3, rankNo: 12, power: 10 }],
      };
      assert.equal(name, 'ArenaChallengeRequest');
      assert(options.beforeSend());
      assert.equal(exactAutomationId(body.challengeId), '9007199254740993');
      assert.equal(body.rank, 8);
      fights++;
      return changed ? { isChange: true } : { reportId: '9007199254740995', isWin: false };
    } };
    const survey = () => surveyDailies(client, {}, { idle: true, probeGift: false });
    assert.match((await survey()).tasks[0].reason, /挑战券不足/);
    tickets = 2;
    const plan = await survey();
    assert.equal(plan.tasks[0].actions.length, 1);
    const play = () => runDailies(client, {}, plan, { allowMutate: true, claimRewards: false });
    assert.match((await play())[0].note, /战败.*战报 9007199254740995/);
    changed = true;
    assert.match((await play())[0].error, /对手已变化/);
    task.progress = 3;
    assert.equal((await survey()).tasks[0].actions.length, 0);
    assert.equal(fights, 2);
  }
  {
    const settings = defaultSettings();
    settings.schedule.arena = true;
    const old = exportAutomationSettings(settings);
    for (const key of ['arenaMode','arenaTarget','arenaMaxPowerPercent','arenaKeepTickets']) delete old.settings.dailies[key];
    const imported = importAutomationSettings(old);
    assert.equal(imported.dailies.arenaMode, 'daily');
    assert.equal(imported.dailies.arenaTarget, 'weakest');
    assert.equal(imported.dailies.arenaMaxPowerPercent, 0);
    assert.equal(imported.dailies.arenaKeepTickets, 0);
    assert.equal(imported.schedule.arena, true);
    settings.dailies.arenaMode = 'reward';
    assert.equal(importAutomationSettings(exportAutomationSettings(settings)).dailies.arenaMode, 'reward');

    let used = 8, fights = 0, lost = false, counterMissing = false, reachedLimitOnRecheck = false;
    const client = { connected: true, async request(name, body, response, timeout, options) {
      if (name === 'DailyTaskInfoRequest') return {
        dailyTask: [{ id: 1005, progress: 3, targetProgress: 3 }], dailyResetTime: rewardSchedule(this).nextDay(),
      };
      if (name === 'AllResourceRequest') return { list: [{ res: 5, amount: 3 }] };
      if (name === 'ArenaInfoRequest') {
        const dailyChallengeTimes = used;
        if (reachedLimitOnRecheck) { used = 10; reachedLimitOnRecheck = false; }
        return {
          ...(counterMissing ? {} : { dailyChallengeTimes }),
          myself: { id: 1, rankNo: 10, power: 200 }, challenges: [{ id: 2, rankNo: 8, power: 150 }],
        };
      }
      assert.equal(name, 'ArenaChallengeRequest');
      assert(options.beforeSend());
      fights++;
      if (lost) throw Error('战报超时');
      used++;
      return { reportId: fights, isWin: false };
    } };
    const file = path.join(dir, 'arena-reward.json');
    const ledger = () => createUsageLedger('arena-test', { file });
    const run = rounds => runLoop(client, {}, { allowMutate: true, rounds, everyMs: 1, sleep: async () => {},
      isEnabled: key => key === 'arena', getSettings: () => settings, usageLedger: ledger() });
    await run(3);
    assert.equal(fights, 2, '日常完成后只补至10次');
    assert.match(rewardSchedule(client).status('arena').text, /10\/10.*已打满/);
    assert.equal(rewardSchedule(client).due('arena'), false);
    assert.deepEqual(ledger().keyRecords(), {});

    rewardSchedule(client).clear('arena');
    used = 9;
    counterMissing = true;
    await run(1);
    assert.equal(fights, 2, '游戏次数缺失时不发送');
    counterMissing = false;
    lost = true;
    await run(1);
    assert.equal(fights, 3);
    assert.equal(ledger().snapshot().uncertain, 1);
    await run(1);
    assert.equal(fights, 3, '结果未确认时，重建账本实例也不重复挑战');
    used = 10;
    await run(1);
    assert.equal(fights, 3);
    assert.equal(ledger().snapshot().uncertain, 0);
    rewardSchedule(client).clear('arena');
    used = 9;
    reachedLimitOnRecheck = true;
    await run(1);
    assert.equal(fights, 3, '发送前回读发现手动补满时不再挑战');
  }
  {
    const settings = defaultSettings();
    const task = { id:1005, progress:0, targetProgress:3 };
    let tickets = 3, power = '9007199254741000', sent = [];
    const rivals = [
      { id:2, rankNo:6, power:'6305039478318701' },
      { id:3, rankNo:7, power:'6305039478318700' },
      { id:4, rankNo:8, power:'5000000000000000' },
    ];
    const client = { async request(name, body, response, timeout, options) {
      if (name === 'DailyTaskInfoRequest') return { dailyTask:[task] };
      if (name === 'AllResourceRequest') return { list:[{ res:5, amount:tickets }] };
      if (name === 'ArenaInfoRequest') return { myself:{id:1,rankNo:10,power}, challenges:rivals };
      assert.equal(name,'ArenaChallengeRequest'); assert(options.beforeSend());
      sent.push(exactAutomationId(body.challengeId));
      return {reportId:20,isWin:true};
    } };
    const scan = () => surveyDailies(client, {}, {idle:true,probeGift:false,settings});
    Object.assign(settings.dailies,{arenaTarget:'rank',arenaMaxPowerPercent:70,arenaKeepTickets:2});
    const ranked = await scan();
    assert.equal(ranked.tasks[0].actions[0].body.rank,7,'边界战力可选，超出1点的更高排名目标被排除');
    const run = plan => runDailies(client,{},plan,{allowMutate:true,claimRewards:false,settings,getSettings:()=>settings});
    tickets = 2;
    assert.match((await run(ranked))[0].reason,/保留量/);
    tickets = 3;
    assert.equal((await run(ranked))[0].ok,true);
    assert.deepEqual(sent,['3']);
    settings.dailies.arenaTarget='weakest';
    assert.equal((await scan()).tasks[0].actions[0].body.rank,8);
    await run(ranked);
    assert.deepEqual(sent,['3']);
    power = null;
    assert.match((await scan()).tasks[0].reason,/己方竞技场战力待同步/);
    console.log('通过：竞技场留券、最高排名和精确战力上限，发送前变化则跳过');
  }
  await testActivitySchedule();
  await testResidentOrders();
  await import('./selftest-fleet-settlement.mjs');
  await testResidentHttp(app);
  {
    const client = new EventEmitter();
    const reads = [];
    const rewards = rewardSchedule(client), reset = rewards.nextDay();
    client.request = async name => {
      reads.push(name);
      if (name === 'EmailBoxRequest') return { email: [] };
      assert.equal(name, 'DailyGiftPackRequest');
      return { resetTime: reset, drawnPack: ['赠礼'] };
    };
    const run = () => runLoop(client, { DailyGiftPackRequest: true, DailyGiftPackResponse: true }, {
      allowMutate: true, rounds: 1, isEnabled: key => ['mail', 'gift'].includes(key),
    });
    await run();
    await run();
    assert.deepEqual(reads, ['DailyGiftPackRequest', 'EmailBoxRequest']);
    assert.equal(rewards.nextCheck('gift'), reset);
    assert(rewardSchedule(new EventEmitter()).due('gift'), '其他账号不共享已领状态');
    client.emit('message', { name: 'SCNewEmail', body: {} });
    await run();
    assert.deepEqual(reads.slice(2), ['EmailBoxRequest'], '新邮件只唤醒邮箱');
    client.emit('message', { name: 'SCDailyTaskReset', body: {} });
    assert(rewards.due('gift'), '游戏跨日推送可以提前唤醒');
  }
  console.log('automation ok: 账号隔离、重启恢复、暂停持久化、轮内跳过、钓鱼、钓具养成、藏品招募、居民订单手动交付');
} finally {
  if (app?.server.listening) await app.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
