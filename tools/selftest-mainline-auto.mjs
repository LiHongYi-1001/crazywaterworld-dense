import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMainlineRun, nextMainlineStage, runMainlineRound } from '../src/stages.mjs';
import { createUsageLedger, defaultSettings, hasExtraWork, importAutomationSettings, SETTINGS_FORMAT, validateSettings } from '../src/automation-settings.mjs';
import { advanceRoundsUsed } from '../src/advance-rounds.mjs';
import { loadProtocol } from '../src/proto.mjs';
import { bindChallengePacing, createChallengePacing } from '../src/battle-pacing.mjs';
import { mainlineLineupIds } from '../src/lineup-execution.mjs';

const BattleResponse = loadProtocol().ChallengeStageResponse;
const reply = (stage, stats, rightTeams) => BattleResponse.decode(BattleResponse.encode({ initialData: { mainlineStage: stage, rightTeams }, stats }).finish());
const config = { tables: { StageCfg: { data: [{ stage: 41, playerLevel: 5 }, { stage: 42, playerLevel: 7 }] } } };
let passed = 0;
const test = async (name, work) => { await work(); passed++; console.log('通过：' + name); };
function fixture() {
  const requests = [], results = [];
  const settings = defaultSettings(), state = createMainlineRun();
  const player = { level: 7, mainlineStage: 41 };
  const f = { requests, results, settings, state, player, manual: false, gameResult: stage => reply(stage, { isLeftWin: true }) };
  const client = {
    connected: true,
    async request(name, { stage }, response, timeout, { beforeSend }) {
      assert.equal(name, 'ChallengeStageRequest');
      assert.equal(response, 'ChallengeStageResponse');
      assert.equal(timeout, 15000);
      if (f.beforeSend) f.beforeSend();
      if (!beforeSend()) throw Object.assign(new Error('操作授权已取消'), { notSent: true });
      requests.push(stage);
      return f.gameResult(stage);
    },
  };
  let now = 0;
  bindChallengePacing(client, createChallengePacing({ now: () => now, wait: async ms => { now += ms; } }));
  f.round = (round, runtime = {}) => runMainlineRound(client, player, config, {
    round, state, ...runtime, getSettings: () => settings, active: () => true, manualRunning: () => f.manual,
    report: entry => results.push(entry),
  });
  return f;
}

await test('已有设置和旧版导入补默认关闭，保留试炼目标、连败与日限', async () => {
  const settings = defaultSettings();
  settings.trialAuto = { enabled: true, targets: [{ id: '2', target: 70 }], maxFailures: 4, dailyLimit: 10 };
  delete settings.mainlineAuto;
  const loaded = validateSettings(settings, { partial: true });
  const imported = importAutomationSettings({ format: SETTINGS_FORMAT, version: 1, settings });
  assert.deepEqual(loaded, imported);
  assert.deepEqual(loaded.mainlineAuto, { enabled: false, maxFailures: 3, oncePerDay: false });
  assert.deepEqual(loaded.trialAuto, { ...settings.trialAuto, oncePerDay:false });
  assert.equal(hasExtraWork(defaultSettings()), false);
  assert.equal(hasExtraWork({ mainlineAuto: { enabled: true } }), true);
  const f = fixture();
  await f.round(1);
  assert.deepEqual(f.requests, []);
});

await test('一次只挑战当前关，胜利清零，下一轮才挑战下一关', async () => {
  const f = fixture();
  f.settings.mainlineAuto.enabled = true;
  f.gameResult = stage => reply(stage, { isLeftWin: f.requests.length > 1 });
  await f.round(1);
  await f.round(1);
  assert.equal(f.state.failures, 1);
  await f.round(2);
  assert.deepEqual(f.requests, [41, 41]);
  assert.equal(f.state.failures, 0);
  assert.equal(f.player.mainlineStage, 42);
  await f.round(3);
  assert.deepEqual(f.requests, [41, 41, 42]);
});

await test('主线多阵容按已确认败场轮换，全部达上限才停，不增加每轮出战次数', async () => {
  const f = fixture(), chosen = [];
  const formation = {presetId:1,heroPositions:[{heroId:'试装英雄',pos:{x:1,y:1}}],petUid:'0'};
  f.settings.lineups.presets = ['甲','乙'].map(id=>({id,name:id,formation}));
  f.settings.lineups.mainlinePresetId = '乙';
  assert.deepEqual(mainlineLineupIds(validateSettings(f.settings,{partial:true})),['乙']);
  f.settings.lineups.mainlinePresetIds = ['甲','乙'];
  const normalized = validateSettings(f.settings,{partial:true});
  assert.deepEqual(mainlineLineupIds(normalized),['甲','乙']);
  assert.equal(normalized.lineups.mainlinePresetId,'甲');
  Object.assign(f.settings.mainlineAuto,{enabled:true,maxFailures:2});
  f.gameResult = stage => reply(stage,{isLeftWin:false});
  const runtime = {executeBattle(work,context) { chosen.push(context.presetId); return work(); }};
  for(let round=1;round<=5;round++) await f.round(round,runtime);
  assert.deepEqual(chosen,['甲','乙','甲','乙']);
  assert.deepEqual(f.requests,[41,41,41,41]);
  assert.match(f.results.at(-1).reason,/2 套阵容均达到战败上限/);
  f.settings.lineups.mainlinePresetIds = [];
  assert.deepEqual(mainlineLineupIds(validateSettings(f.settings,{partial:true})),[]);
  f.gameResult=stage=>reply(stage,{isLeftWin:true});
  await f.round(6,runtime);
  assert.equal(chosen.at(-1),'');
  assert.equal(f.player.mainlineStage,42);
  f.settings.lineups.mainlinePresetIds = ['甲','乙'];
  f.gameResult=stage=>reply(stage,{});
  await f.round(7,runtime);
  await f.round(8,runtime);
  assert.equal(chosen.at(-1),'甲');
  assert.equal(chosen.length,6,'结果未知时不能换阵容再次发送');
  assert.equal(f.state.outcomeUnknown,true);
});

await test('主线轮次跨重开保留，明确未发释放，次日开始新一轮', async () => {
  const f = fixture(), dir = fs.mkdtempSync(path.join(os.tmpdir(),'cw-mainline-round-'));
  const file = path.join(dir,'usage.json');
  let date = Date.parse('2026-11-23T23:50:00+08:00');
  const createLedger=()=>createUsageLedger('mock', { file, now:()=>date });
  Object.assign(f.player, { worldId:'2002001001', playerId:'9007199254740993' });
  Object.assign(f.settings.mainlineAuto, { enabled:true, oncePerDay:true });
  const runtime = { ledger:createLedger(), advanceRounds:new Map() };
  const used = () => advanceRoundsUsed(runtime.ledger.snapshot(), f.player, 'mainline');
  try {
    f.beforeSend=()=>{f.settings.mainlineAuto.enabled=false;};
    await f.round(1,runtime);
    assert.equal(used(),0);
    f.beforeSend=null; f.settings.mainlineAuto.enabled=true;
    f.gameResult=stage=>reply(stage,{isLeftWin:f.requests.length>1});
    await f.round(2,runtime);
    await f.round(3,runtime);
    assert.deepEqual(f.requests,[41,41]);
    assert.equal(used(),1);
    const reopened={ledger:createLedger(),state:createMainlineRun(),advanceRounds:new Map()};
    await f.round(1,reopened);
    assert.deepEqual(f.requests,[41,41]);
    assert.match(f.results.at(-1).reason,/今日已开始一轮/);
    date+=20*60_000;
    await f.round(2,reopened);
    assert.deepEqual(f.requests,[41,41,42]);
    assert.equal(used(),1);
  } finally {
    const resolved=fs.realpathSync(dir);
    assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));
    assert(path.basename(resolved).startsWith('cw-mainline-round-'));
    fs.rmSync(resolved,{recursive:true,force:true});
  }
});

await test('等级门槛、手动推关和发送前关闭开关均阻止挑战', async () => {
  const f = fixture();
  f.settings.mainlineAuto.enabled = true;
  f.player.level = 4;
  await f.round(1);
  assert.match(f.results.at(-1).reason, /需要角色等级 5/);
  f.player.level = 7;
  f.manual = true;
  await f.round(2);
  assert.match(f.results.at(-1).reason, /手动推关/);
  f.manual = false;
  f.beforeSend = () => { f.settings.mainlineAuto.enabled = false; };
  await f.round(3);
  assert.deepEqual(f.requests, []);
  assert.equal(f.state.halted, false);
  assert.equal(f.state.lastRound, 0);
});

await test('主线参考战力使用同关战报的最高敌方波次，推进后等待同步', async () => {
  const f = fixture();
  f.settings.mainlineAuto.enabled = true;
  f.gameResult = stage => reply(stage, { isLeftWin: f.requests.length === 2 }, [{ power: 25_000_000 }, { power: 38_500_000 }]);
  assert.deepEqual(nextMainlineStage(f.player), { stage: 41, power: null });
  await f.round(1);
  assert.deepEqual(nextMainlineStage(f.player), { stage: 41, power: 38_500_000 });
  assert.deepEqual(nextMainlineStage({ ...f.player }), { stage: 41, power: null });
  await f.round(2);
  assert.deepEqual(nextMainlineStage(f.player), { stage: 42, power: null });
});

await test('明确拒绝与缺战报分别处理，布尔默认值也不算败场', async () => {
  for (const missing of [stage => reply(stage, {}), stage => reply(stage + 1, { isLeftWin: true })]) {
    const f = fixture();
    f.settings.mainlineAuto.enabled = true;
    f.gameResult = () => { throw Object.assign(new Error('模拟服务端拒绝'), { prompt: {}, request: 'ChallengeStageRequest' }); };
    await f.round(1);
    assert.equal(f.results.at(-1).status, 'rejected');
    assert.equal(f.state.halted, false);
    f.gameResult = missing;
    await f.round(2);
    await f.round(3);
    assert.deepEqual(f.requests, [41, 41]);
    assert.equal(f.state.failures, 0);
    assert.equal(f.state.halted, true);
    assert.ok(f.results.some(entry => entry.status === 'unknown'));
  }
});
console.log('主线随挂机挑战专项 ' + passed + '/' + passed + ' 通过');
