import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import{loadProtocol}from '../src/proto.mjs';import{defaultSettings,createUsageLedger}from '../src/automation-settings.mjs';import{serviceTrialTargets}from '../src/trial-targets.mjs';
import { bindChallengePacing, createChallengePacing } from '../src/battle-pacing.mjs';
import { advanceRoundsUsed } from '../src/advance-rounds.mjs';
const p=loadProtocol(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-trial-auto-'));let total=0;async function test(name,fn){await fn();console.log('通过：'+name);total++;}
function setup() {
  const settings = defaultSettings();
  Object.assign(settings.trialAuto, { enabled: true, targets: [{ id: '1', target: 2 }], dailyLimit: 5 });
  const player = { worldId: '2002001001', playerId: '9007199254740993', level: 50, power: 1000 };
  const hero = { heroId: '测试', level: 50, star: 5, power: 1000, skills: [] };
  const config = { tables: { TrialRaidCfg: { data: [{ raidId: 1, title: '试炼验证' }] },
    TrialRaidStageCfg: { data: [1, 2, 3].map(n => ({ raidId: 1, stageId: 100 + n, stageLevel: n, openLevel: 1 })) } } };
  let passed = 0, won = true, unknown = false, hook = null, busy = false, now = 0;
  const writes = [], reports = [];
  const client = {
    connected: true,
    async request(name, body, response, timeout, options) {
      if (name === 'AllHeroRequest') return { heroes: [hero] };
      if (name === 'TrialRaidInfoRequest') return p.TrialRaidInfoResponse.decode(p.TrialRaidInfoResponse.encode({
        raid: { raidId: 1, passedStage: passed, sweepTimes: 0, buySweepTimes: 0 },
      }).finish());
      assert.equal(name, 'TrialRaidChallengeRequest');
      p[name].decode(p[name].encode(body).finish());
      hook?.();
      if (!options.beforeSend()) throw Object.assign(new Error('授权取消'), { notSent: true });
      options.onSent();
      writes.push(body.stageId);
      if (unknown) throw new Error('未知');
      if (won) passed = body.stageId;
      return { raidId: 1, stageId: body.stageId };
    },
  };
  bindChallengePacing(client, createChallengePacing({ now: () => now, wait: async ms => { now += ms; } }));
  const ledger = createUsageLedger('qa', { file: path.join(dir, Math.random() + '.json') });
  return { settings, player, hero, ledger, writes, reports, passed: v => { passed = v; }, won: v => { won = v; },
    unknown: v => { unknown = v; }, hook: v => { hook = v; }, busy: v => { busy = v; },
    run: (advanceRounds,executeBattle) => serviceTrialTargets(client, config, { player, getSettings: () => settings, ledger, advanceRounds,executeBattle,
      enabled: () => true, manualRunning: () => busy, report: row => reports.push(row) }) };
}
await test('按关数目标逐轮推进，每轮一关，达标后停止',async()=>{const f=setup();await f.run();await f.run();await f.run();assert.deepEqual(f.writes,[101,102]);assert.equal(f.ledger.snapshot().counters.trialAutoChallenges,2);});
await test('多选阵容各自计失败，下一轮换阵，不绕过总次数',async()=>{
 const f=setup(),used=[];
 f.settings.lineups.presets=['甲','乙'].map((name,i)=>({id:name,name,formation:{presetId:1,
  heroPositions:[{heroId:'测试',pos:{x:i+1,y:1}}]}}));
 f.settings.lineups.trialPresets=[{raidId:'1',presetIds:['甲','乙']}];
 const battle=(work,context)=>{used.push(context.presetId);return work();};
 f.won(false);for(let i=0;i<3;i++)await f.run(undefined,battle);
 assert.deepEqual(used,['甲','乙']);
 assert.deepEqual(f.writes,[101,101]);
 assert.equal(f.ledger.snapshot().counters.trialAutoChallenges,2);
});
await test('战败到限跨轮保持，战力变化才恢复尝试',async()=>{const f=setup();f.won(false);await f.run();await f.run();assert.equal(f.writes.length,1);f.hero.power=1100;await f.run();assert.equal(f.writes.length,2);});
await test('未知结果停止重复，后续已通关可核实再继续',async()=>{const f=setup();f.unknown(true);await f.run();f.unknown(false);await f.run();assert.equal(f.writes.length,1);f.passed(101);await f.run();assert.equal(f.writes.length,1);await f.run();assert.deepEqual(f.writes,[101,102]);});
await test('-1、旧配置未列出、日限耗尽以及手动任务运行均不自动挑战',async()=>{for(const kind of ['closed','missing','limit','busy']){const f=setup();if(kind==='closed')f.settings.trialAuto.targets[0].target=-1;if(kind==='missing')f.settings.trialAuto.targets=[];if(kind==='limit'){f.settings.trialAuto.dailyLimit=1;f.ledger.confirm(f.ledger.reserve({trialAutoChallenges:1}));}if(kind==='busy')f.busy(true);await f.run();assert.equal(f.writes.length,0);}});
await test('目标 0 跳过目标关数上限，依旧遵守独立日限及实际关卡',async()=>{
 const f=setup();f.settings.trialAuto.targets[0].target=0;f.settings.trialAuto.dailyLimit=2;
 for(let n=0;n<3;n++)await f.run();
 assert.deepEqual(f.writes,[101,102]);
 f.settings.trialAuto.dailyLimit=5;
 await f.run();await f.run();assert.deepEqual(f.writes,[101,102,103]);
});
await test('读取门后取消不发并释放次数',async()=>{const f=setup();f.hook(()=>f.settings.trialAuto={...f.settings.trialAuto});await f.run();assert.equal(f.writes.length,0);assert.equal(f.ledger.snapshot().counters.trialAutoChallenges,0);});
await test('同一副本一轮可通多关，重开挂机仍沿用当日轮次记录',async()=>{
 const f=setup(),runs=new Map();f.settings.trialAuto.oncePerDay=true;
 await f.run(runs);
 await f.run(new Map());
 assert.deepEqual(f.writes,[101]);assert.match(f.reports.at(-1).reason,/今日已开始一轮/);
 await f.run(runs);
 assert.deepEqual(f.writes,[101,102]);
 assert.equal(advanceRoundsUsed(f.ledger.snapshot(),f.player,'trial',1),1);
 assert.equal(f.ledger.snapshot().counters.trialAutoChallenges,2);
});
console.log(total+'组常驻试炼专项通过');
