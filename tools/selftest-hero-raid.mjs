// 限时英雄副本（如雾隐千代）动态展示与自动推进：假客户端/假推送，不连真实账号。
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

const { heroRaidRows, runHeroRaidStages, challengeHeroRaidOnce, createHeroRaidTask, rememberHeroRaidPush } = await import('../src/hero-raid.mjs');

const now = () => Math.floor(Date.now() / 1000);
const HOUR = 3600;
const config = {
  materialName: id => id,
  tables: {
    HeroRaidCfg: { data: [
      { id: 2001, name: '雾隐千代', heroId: '雾隐千代' },
      { id: 1001, name: '北境大帝', heroId: '普京' },
      { id: 3001, name: '乔帮主', heroId: '乔帮主' },
    ] },
    HeroRaidStageCfg: { data: [
      ...[201, 202, 203, 204, 205].map((stageId, i) => ({ stageId, raidId: 2001, level: 150 + i * 10, star: 10, reward: [['RUBY', 200], ['英雄副本抽卡券', 1]] })),
      ...[101, 102, 103].map((stageId, i) => ({ stageId, raidId: 1001, level: 100 + i * 10, star: 8, reward: [['RUBY', 100]] })),
      ...[301, 302].map(stageId => ({ stageId, raidId: 3001, level: 90, star: 5, reward: [['RUBY', 50]] })),
    ] },
  },
};
function state(raidId, passedStage, window = {}) {
  return { raidId, passedStage, startTime: window.start ?? 0, finishTime: window.finish ?? HOUR * 24, gift: [], drawTimesInfo: { times: 0, gotIndex: 0 }, order: null };
}
function fixture({ snapshots, challenges } = {}) {
  const client = new EventEmitter();
  client.connected = true; client.serverClockOffsetMs = 0; client.sent = [];
  const ctx = { client, sent: client.sent, snapshots: snapshots ?? [], challenges: challenges ?? {}, onChallenge: null };
  client.request = async (name, body, responseName, timeout, { beforeSend } = {}) => {
    if (beforeSend && beforeSend() !== true) {
      throw Object.assign(new Error('操作授权已取消，未发送请求'), { notSent: true, released: true });
    }
    client.sent.push({ name, body });
    assert.equal(name, 'HeroRaidChallengeRequest');
    ctx.onChallenge?.(body);
    const handler = ctx.challenges[body.stageId];
    if (!handler) throw new Error('unexpected stage ' + body.stageId);
    if (handler === 'timeout') throw new Error(`timeout waiting for HeroRaidChallengeResponse (sent ${name})`);
    const reward = handler.win === false ? null : { asset: [{ id: 'RUBY', num: 200 }] };
    return { raidId: body.raidId, stageId: body.stageId, reward };
  };
  ctx.readState = () => ctx.snapshots.find(row => row.raidId === ctx.snapshots.currentRaid) ?? ctx.snapshots.find(row => row.raidId === 2001) ?? null;
  return ctx;
}
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log('通过：' + name); }

await test('按推送动态列出英雄：开放中在前，多个并行，过期/未开始只提示', () => {
  const t = now();
  const rows = heroRaidRows(config, [
    state(2001, 203, { finish: t + HOUR }),
    state(1001, 101, { finish: t + 2 * HOUR }),
    state(3001, 301, { finish: t - HOUR }),
  ], t);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(r => r.raidId), [1001, 2001, 3001], '开放中的排在前面，同类按副本号升序');
  assert.equal(rows[1].name, '限时 · 雾隐千代');
  assert.equal(rows[1].open, true); assert.equal(rows[1].passed, 3); assert.equal(rows[1].total, 5);
  assert.equal(rows[1].next.id, 204); assert.equal(rows[1].next.index, 4);
  assert.equal(rows[0].open, true); assert.equal(rows[0].name, '限时 · 北境大帝');
  assert.equal(rows[2].open, false); assert.equal(rows[2].reason, '活动已结束');
  const none = heroRaidRows(config, [], t);
  assert.equal(none.length, 1); assert.equal(none[0].open, false); assert.match(none[0].reason, /没有同步到开放中/);
  const future = heroRaidRows(config, [state(2001, 0, { start: t + HOUR, finish: t + 3 * HOUR })], t);
  assert.equal(future[0].open, false); assert.equal(future[0].reason, '活动尚未开始');
  const all = heroRaidRows(config, [state(2001, 205, { finish: t + HOUR })], t);
  assert.equal(all[0].allPassed, true); assert.equal(all[0].reason, '已全部通关'); assert.equal(all[0].next, undefined);
});

await test('自动推进：奖励回包视为通关，逐关推进至全通', async () => {
  const t = now();
  const f = fixture({ snapshots: [state(2001, 201, { finish: t + HOUR })], challenges: { 202: { win: true }, 203: { win: true }, 204: { win: true }, 205: { win: true } } });
  const battles = [];
  const result = await runHeroRaidStages(f.client, config, 2001, {
    readState: () => ({ ...f.snapshots[0] }), maxFailures: 2, intervalMs: 0, confirmMs: 10,
    wait: async () => {}, onBattle: info => battles.push(info),
  });
  assert.equal(result.wins, 4);
  assert.match(result.reason, /已全部通关/);
  assert.deepEqual(f.sent.map(x => x.body.stageId), [202, 203, 204, 205]);
  assert.deepEqual(battles.map(x => x.won), [true, true, true, true]);
});

await test('无奖励但推送进度更新同样确认通关；未更新计为失败并在连续失败后停止', async () => {
  const t = now();
  const snapshot = state(2001, 201, { finish: t + HOUR });
  const f = fixture({ snapshots: [snapshot], challenges: { 202: { win: false }, 203: { win: false } } });
  // 第202关回包无奖励，但服务器推送随后把通关进度推到202；靠推送确认通关。
  f.onChallenge = body => { if (body.stageId === 202) snapshot.passedStage = 202; };
  const result = await runHeroRaidStages(f.client, config, 2001, {
    readState: () => ({ ...snapshot }), maxFailures: 3, intervalMs: 0, confirmMs: 10, wait: async () => {},
  });
  assert.equal(result.wins, 1); assert.equal(result.failures, 3);
  assert.match(result.reason, /第 3 关连续失败 3 次/);
  assert.deepEqual(f.sent.map(x => x.body.stageId), [202, 203, 203, 203]);
});

await test('推送滞后不重发已通关关卡：本地进度优先', async () => {
  const t = now();
  const snapshot = state(2001, 201, { finish: t + HOUR });
  const f = fixture({ snapshots: [snapshot], challenges: { 202: { win: true }, 203: { win: true }, 204: { win: true }, 205: { win: true } } });
  // 推送始终停在201：靠回包奖励推进，仍不得重发202。
  const result = await runHeroRaidStages(f.client, config, 2001, {
    readState: () => ({ ...snapshot }), maxFailures: 2, intervalMs: 0, confirmMs: 10, wait: async () => {},
  });
  assert.equal(result.wins, 4);
  assert.deepEqual(f.sent.map(x => x.body.stageId), [202, 203, 204, 205]);
});

await test('活动结束/未同步停止；授权撤销不发请求', async () => {
  const t = now();
  const ended = await runHeroRaidStages(fixture({ snapshots: [state(2001, 201, { finish: t - 1 })] }).client, config, 2001,
    { readState: () => state(2001, 201, { finish: t - 1 }), maxFailures: 3, wait: async () => {} });
  assert.match(ended.reason, /活动已结束/);
  const unsynced = await runHeroRaidStages(fixture({ snapshots: [] }).client, config, 2001,
    { readState: () => null, maxFailures: 3, wait: async () => {} });
  assert.match(unsynced.reason, /未同步/);
  const f = fixture({ snapshots: [state(2001, 201, { finish: t + HOUR })], challenges: { 202: { win: true } } });
  let allowed = false;
  await assert.rejects(runHeroRaidStages(f.client, config, 2001, {
    readState: () => ({ ...f.snapshots[0] }), maxFailures: 3, wait: async () => {}, enabled: () => allowed,
  }), /账号状态已变化/);
  assert.equal(f.sent.length, 0);
});

await test('结果未知停止并等待进度同步，不重发同一关；推送确认后可继续', async () => {
  const t = now();
  const snapshot = state(2001, 201, { finish: t + HOUR });
  const f = fixture({ snapshots: [snapshot], challenges: { 202: 'timeout' } } );
  await assert.rejects(runHeroRaidStages(f.client, config, 2001, {
    readState: () => ({ ...snapshot }), maxFailures: 3, intervalMs: 0, confirmMs: 10, wait: async () => {},
  }), /结果未知/);
  assert.equal(f.sent.length, 1);
  // 重新开启：进度未同步到202时拒绝再次发送。
  f.challenges = { 202: { win: true }, 203: { win: true } };
  const blocked = await runHeroRaidStages(f.client, config, 2001, {
    readState: () => ({ ...snapshot }), maxFailures: 3, intervalMs: 0, confirmMs: 10, wait: async () => {},
  });
  assert.match(blocked.reason, /待确认/);
  assert.equal(f.sent.length, 1);
  // 服务器进度同步后自动越过未知关，继续推进。
  snapshot.passedStage = 202;
  f.challenges = { 202: { win: true }, 203: { win: true }, 204: { win: true }, 205: { win: true } };
  const resumed = await runHeroRaidStages(f.client, config, 2001, {
    readState: () => ({ ...snapshot }), maxFailures: 3, intervalMs: 0, confirmMs: 10, wait: async () => {},
  });
  assert.deepEqual(f.sent.map(x => x.body.stageId), [202, 203, 204, 205]);
  assert.equal(resumed.wins, 3);
});

await test('手动单次：进度变化拒绝、未开放拒绝、通关消息正确', async () => {
  const t = now();
  const snapshot = state(2001, 201, { finish: t + HOUR });
  const f = fixture({ snapshots: [snapshot], challenges: { 202: { win: true } } });
  const readState = () => ({ ...snapshot });
  await assert.rejects(challengeHeroRaidOnce(f.client, config, 2001, readState, 999, () => true), /进度已变化/);
  await assert.rejects(challengeHeroRaidOnce(f.client, config, 2001, () => state(2001, 201, { finish: t - 1 }), null, () => true), /活动已结束/);
  const message = await challengeHeroRaidOnce(f.client, config, 2001, readState, 202, () => true);
  assert.match(message, /第 2 关已通关/);
  assert.equal(f.sent.length, 1);
  await assert.rejects(challengeHeroRaidOnce(f.client, config, 2001, readState, null, () => false), /取消挑战/);
  assert.equal(f.sent.length, 1);
});

await test('单次通关立即更新下一关，同期活动旧推送不回退，新期次重新开始', async () => {
  const t = now(), period = { start:t-300, finish:t+HOUR };
  const f = fixture({ challenges:{202:{win:true},203:{win:true}} });
  const readState = () => f.client.heroRaids[0];
  rememberHeroRaidPush(f.client,'SCAllActivity',{raid:[state(2001,201,period)]});
  await challengeHeroRaidOnce(f.client,config,2001,readState,202);
  assert.equal(heroRaidRows(config,f.client.heroRaids,t)[0].passed,2);
  rememberHeroRaidPush(f.client,'SCHeroRaidOpen',{raid:state(2001,0,period)});
  rememberHeroRaidPush(f.client,'SCAllActivity',{raid:[state(2001,201,period)]});
  const row = heroRaidRows(config,f.client.heroRaids,t)[0];
  assert.equal(row.next.id,203);
  await assert.rejects(challengeHeroRaidOnce(f.client,config,2001,readState,202),/进度已变化/);
  await challengeHeroRaidOnce(f.client,config,2001,readState,203);
  assert.deepEqual(f.sent.map(call=>call.body.stageId),[202,203]);
  rememberHeroRaidPush(f.client,'SCHeroRaidOpen',{raid:state(2001,0,{...period,start:t-1})});
  assert.equal(heroRaidRows(config,f.client.heroRaids,t)[0].passed,0);
});

await test('任务控制器：开始/查看/停止与失败标记', async () => {
  const t = now();
  const snapshot = state(2001, 201, { finish: t + HOUR });
  const f = fixture({ snapshots: [snapshot], challenges: { 202: { win: true }, 203: { win: true }, 204: { win: true }, 205: { win: true } } });
  const task = createHeroRaidTask();
  const events = [];
  const startView = task.start({ raidId: 2001, maxFailures: 2 }, async () => ({
    client: f.client, config,
    readState: () => ({ ...snapshot }),
    schedule: work => work(), intervalMs: 0, confirmMs: 10, wait: async () => {},
    enabled: () => f.client.connected,
  }), state => events.push(state.reason));
  assert.equal(startView.running, true);
  for (let i = 0; i < 200 && task.view().running; i++) await new Promise(resolve => setImmediate(resolve));
  const final = task.view();
  assert.equal(final.running, false);
  assert.equal(final.wins, 4);
  assert.match(final.reason, /已全部通关/);
  assert.ok(events.length >= 1);
  // 已结束的任务可再次开启；未运行时 stop 直接返回。
  assert.equal(task.stop().running, false);
});

console.log(`限时英雄副本专项 ${passed}/${passed} 通过（假客户端，无真实账号网络）`);
