import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bindChallengePacing, CHALLENGE_INTERVAL_MS, createChallengePacing, MAINLINE_CHALLENGE, TRIAL_CHALLENGE } from '../src/battle-pacing.mjs';
import { GameClient } from '../src/client.mjs';
import { loadProtocol } from '../src/proto.mjs';
import { runLoop } from '../src/loop.mjs';
import { defaultSettings, createUsageLedger } from '../src/automation-settings.mjs';
import { createMainlineRun, runMainlineRound, runStages } from '../src/stages.mjs';
import { challengeTrial, runTrialStages } from '../src/trials.mjs';
import { DAILY_DRIVERS } from '../src/dailies.mjs';

const protocol = loadProtocol();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-battle-pacing-'));
const config = { tables: {
  StageCfg: { data: [{ stage: 1, playerLevel: 1 }, { stage: 2, playerLevel: 100 }] },
  TrialRaidCfg: { data: [{ raidId: 1, title: '试炼甲' }, { raidId: 2, title: '试炼乙' }] },
  TrialRaidStageCfg: { data: [{ raidId: 1, stageId: 101, stageLevel: 1, openLevel: 1 }, { raidId: 2, stageId: 201, stageLevel: 1, openLevel: 1 }] },
} };
const mainlineReply = { initialData: { mainlineStage: 1 }, stats: { isLeftWin: false } };
let checks = 0, fixtureNumber = 0;
async function check(name, work) { await work(); checks++; console.log('通过：' + name); }

function fixture() {
  const settings = defaultSettings();
  for (const key of Object.keys(settings.schedule)) settings.schedule[key] = false;
  Object.assign(settings.loop, { world: false, tasks: false, dailies: false, heroes: false });
  settings.mainlineAuto.enabled = true;
  settings.trialAuto = { enabled: true, targets: [{ id: '2', target: 1 }], maxFailures: 3, dailyLimit: 3 };
  const player = { worldId: '2002001001', playerId: '9007199254740993', mainlineStage: 1, level: 50, power: 1000 };
  const client = new GameClient({ protocol }), sends = [], reports = [];
  const f = { client, settings, player, sends, reports, now: 0, replyDelay: 0, mode: '', passed: 0 };
  const readTrial = body => ({ raid: {
    raidId: f.badProgressAfterSend && sends.length >= f.badProgressAfterSend ? 1 : body.raidId,
    passedStage: f.passed,
  } });
  const ledger = createUsageLedger('fixture', { file: path.join(root, 'case-' + ++fixtureNumber + '.json') });
  f.ledger = ledger;
  f.pacing = createChallengePacing({ now: () => f.now, async wait(ms) { await f.duringWait?.(ms); f.now += ms; } });
  bindChallengePacing(client, f.pacing);
  client.socket = { readyState: 1, send(frame) {
    const { name, body } = client.codec.decode(frame);
    assert([MAINLINE_CHALLENGE, TRIAL_CHALLENGE].includes(name));
    sends.push({ name, body, at: f.now });
    queueMicrotask(() => {
      f.now += f.replyDelay;
      const entry = client.pending.shift();
      clearTimeout(entry.timer);
      if (f.mode === 'reject') entry.reject(Object.assign(Error('模拟限频'), { prompt: {}, request: name }));
      else if (f.mode === 'timeout') entry.reject(Error('模拟回包丢失'));
      else if (name === MAINLINE_CHALLENGE) entry.resolve(f.mode === 'missing' ? {} : mainlineReply);
      else entry.resolve({ raidId: body.raidId, stageId: body.stageId });
    });
  } };
  const send = client.request.bind(client);
  client.request = (name, body, ...args) => {
    if (name === 'AllHeroRequest') return Promise.resolve({ heroes: [] });
    if (name === 'TrialRaidInfoRequest') {
      if (f.mode === 'disconnect-on-read' && sends.length)
        return Promise.reject(Object.assign(Error('战后回读因断线未发送'), { notSent: true, request: name }));
      return Promise.resolve(readTrial(body));
    }
    return send(name, body, ...args);
  };
  f.loop = (rounds = 1) => runLoop(client, protocol, { player, config, rounds, everyMs: 0, allowMutate: true,
    isEnabled: () => false, getSettings: () => settings, usageLedger: ledger, onStep: entry => reports.push(entry) });
  f.mainline = (round, state) => runMainlineRound(client, player, config, {
    round, state, getSettings: () => settings, active: () => true, manualRunning: () => false,
    report: entry => reports.push(entry),
  });
  return f;
}

try {
  await check('手动主线、手动试炼连续和单次、挂机主线和试炼共享实际发送时间', async () => {
    const f = fixture();
    f.replyDelay = 800;
    await runStages(f.client, f.player, config, { allowMutate: true, maxFailures: 1 });
    await runTrialStages(f.client, f.player, config, 1, { maxFailures: 1 });
    await challengeTrial(f.client, config, 50, 1, 101);
    await f.loop();
    assert.deepEqual(f.sends.map(row => row.name), [MAINLINE_CHALLENGE, TRIAL_CHALLENGE, TRIAL_CHALLENGE, MAINLINE_CHALLENGE, TRIAL_CHALLENGE]);
    assert.deepEqual(f.sends.map(row => row.at), [0, 5000, 10000, 15000, 20000]);
    assert.equal(f.ledger.snapshot().counters.trialAutoChallenges, 1);
  });

  await check('同账号重连继承剩余间隔，另一账号可立即发送', async () => {
    const f = fixture(), other = fixture();
    await runStages(f.client, f.player, config, { allowMutate: true, maxFailures: 1 });
    const replacement = fixture();
    bindChallengePacing(replacement.client, f.pacing);
    replacement.client.on('frame', () => { replacement.now = f.now; });
    await Promise.all([challengeTrial(replacement.client, config, 50, 1, 101), challengeTrial(other.client, config, 50, 1, 101)]);
    assert.equal(replacement.sends[0].at, CHALLENGE_INTERVAL_MS);
    assert.equal(other.sends[0].at, 0);
  });

  await check('手动主线按勾选顺序轮换并共用原连败上限，空选择使用当前阵容', async () => {
    const f = fixture(), picked = [];
    const presetIds = ['甲','乙','丙','丁'];
    const executeBattle = (work, {presetId}) => { picked.push(presetId); return work(); };
    const result = await runStages(f.client,f.player,config,{allowMutate:true,maxFailures:3,presetIds,executeBattle});
    assert.match(result.reason,/连续战败 3 次/);
    assert.deepEqual(picked,['甲','乙','丙']);
    assert.deepEqual(f.sends.map(row=>row.at),[0,5000,10000]);
    await runStages(f.client,f.player,config,{allowMutate:true,maxFailures:1,presetIds:[],executeBattle});
    assert.equal(picked.at(-1),'');
    assert.equal(f.sends.length,4);

    const g = fixture(), controller = new AbortController();
    const cycle = [];
    await assert.rejects(runStages(g.client,g.player,config,{
      allowMutate:true,maxFailures:0,presetIds,signal:controller.signal,
      onBattle(row) { cycle.push(row.presetId); if (cycle.length===5) controller.abort(Error('已手动停止')); },
    }),/已手动停止/);
    assert.deepEqual(cycle,['甲','乙','丙','丁','甲']);
  });

  await check('等待后重新核对开关、连接代次和已选关卡', async () => {
    const f = fixture();
    await runStages(f.client, f.player, config, { allowMutate: true, maxFailures: 1 });
    f.duringWait = () => { f.settings.mainlineAuto.enabled = false; };
    const state = createMainlineRun();
    await f.mainline(1, state);
    assert.equal(state.lastRound, 0);
    assert.equal(f.sends.length, 1);
    f.duringWait = null;
    await challengeTrial(f.client, config, 50, 1, 101);
    f.duringWait = () => { f.client.connectionEpoch++; };
    await assert.rejects(challengeTrial(f.client, config, 50, 1, 101), error => error.notSent);
    assert.equal(f.sends.length, 2);
    f.duringWait = null;
    f.passed = 101;
    assert.match(await challengeTrial(f.client, config, 50, 1, 101), /已全部通关/);
    assert.equal(f.sends.length, 2);
  });

  await check('页面读取推迟实际发送时，仍从实际发送起计时', async () => {
    const f = fixture();
    let releaseRead;
    const read = f.client.interleaveRead(() => new Promise(resolve => { releaseRead = resolve; }));
    while (!releaseRead) await new Promise(resolve => setImmediate(resolve));
    const first = runStages(f.client, f.player, config, { allowMutate: true, maxFailures: 1 });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.sends.length, 0);
    f.now = 9000;
    releaseRead();
    await read;
    await first;
    await challengeTrial(f.client, config, 50, 1, 101);
    assert.deepEqual(f.sends.map(row => row.at), [9000, 14000]);
  });

  await check('明确拒绝不计战败或试炼日限，缺回包或错误进度保留待确认', async () => {
    const f = fixture(), state = createMainlineRun();
    f.mode = 'reject';
    await f.mainline(1, state);
    assert.equal(state.failures, 0);
    assert.equal(state.halted, false);
    await f.loop();
    assert.equal(f.ledger.snapshot().counters.trialAutoChallenges ?? 0, 0);
    f.mode = '';
    f.badProgressAfterSend = f.sends.length + 1;
    f.settings.mainlineAuto.enabled = false;
    await f.loop(2);
    assert.equal(f.sends.filter(row => row.name === TRIAL_CHALLENGE).length, 2,
      JSON.stringify({ sends: f.sends, reports: f.reports, usage: f.ledger.snapshot() }));
    assert.equal(f.ledger.snapshot().uncertain, 1);
    assert.equal(f.ledger.snapshot().counters.trialAutoChallenges, 1);
    const g = fixture();
    g.settings.mainlineAuto.enabled = false;
    g.mode = 'timeout';
    await g.loop(2);
    assert.equal(g.sends.filter(row => row.name === TRIAL_CHALLENGE).length, 1, '未知战果只发一次');
    assert.equal(g.ledger.snapshot().uncertain, 1);
    const h = fixture();
    h.settings.mainlineAuto.enabled = false;
    h.mode = 'disconnect-on-read';
    await h.loop(2);
    assert.equal(h.sends.length, 1);
    assert.equal(h.ledger.snapshot().uncertain, 1, '战后读取未发送，仍保留已发出的挑战记录');
    f.mode = 'missing';
    f.settings.mainlineAuto.enabled = true;
    await f.mainline(2, state);
    await f.mainline(3, state);
    assert.equal(state.halted, true);
    assert.equal(state.failures, 0);
    assert.match(state.reason, /战果未确认/);
  });

  await check('日常主线提示指向手动挑战与新版挂机配置', () => {
    const entry = DAILY_DRIVERS[1003].evaluate({ task: { progress: 0, targetProgress: 1 } });
    assert.match(entry.reason, /「挑战」.*手动推关/);
    assert.match(entry.reason, /日常行动 → 主线推关/);
  });
} finally {
  if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('cw-battle-pacing-')) fs.rmSync(root, { recursive: true, force: true });
}
console.log('主线和试炼发送间隔专项 ' + checks + '/' + checks + ' 通过');
