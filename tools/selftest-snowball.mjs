import assert from 'node:assert/strict';
import { applySnowballMove, actionRequest, searchSnowball, snowballState, runSnowballSolve, applySnowballAction, startSnowballSession } from '../src/snowball.mjs';
import { defaultSettings } from '../src/automation-settings.mjs';

const config = { tables: {
  SnowBallPartnerCfg: { data: [
    { partnerId: '男伙伴', level: 1, power: 1, bulletCount: 1 }, { partnerId: '男伙伴', level: 2, power: 2, bulletCount: 2 },
    { partnerId: '男伙伴', level: 3, power: 4, bulletCount: 2 }, { partnerId: '男伙伴', level: 4, power: 8, bulletCount: 4 },
    { partnerId: '男伙伴', level: 5, power: 16, bulletCount: 4 }, { partnerId: '男伙伴', level: 6, power: 32, bulletCount: 4 },
    { partnerId: '女伙伴', level: 1, power: 1 }, { partnerId: '女伙伴', level: 2, power: 2 }, { partnerId: '女伙伴', level: 3, power: 4 },
  ] },
  SnowBallItemCfg: { data: [ { itemId: '打雪仗冰冻符', maxUsePerGame: 5 }, { itemId: '打雪仗火焰符', maxUsePerGame: 5 } ] },
} };

// snapshot 形状按协议 DispSnowballSnapshot 构造。
const snap = ({ partner = [], rest = [], battlefield = [], itemUse = [], frozen = false } = {}) => ({ partner, rest, battlefield, itemUse, round: 1, score: 0, frozen });
const onBoard = (index, name, level) => ({ index, name, level });
const enemy = (row, col, name, hp) => ({ index: (row - 1) * 5 + (col - 1), name, hp, maxHp: hp });
const token = (row, col, name) => ({ index: (row - 1) * 5 + (col - 1), name, hp: 0, maxHp: 0 });

export async function testSnowball() {
  // ---- 协议映射 ----
  const state = snowballState(snap({
    partner: [onBoard(0, '男伙伴', 4), onBoard(6, '女伙伴', 2)],
    rest: [onBoard(0, '男伙伴', 1), onBoard(0, '女伙伴', 1)],
    battlefield: [enemy(1, 3, '小怪', 40), enemy(6, 1, '大怪', 12), token(2, 2, '男信物')],
    itemUse: [{ itemId: '打雪仗冰冻符', usedCount: 2 }, { itemId: '打雪仗火焰符', usedCount: 0 }],
  }), config, 93);
  assert.deepEqual(state.units.slice(0, 7), [8, 0, 0, 0, 0, 0, -2]);
  assert.deepEqual(state.reserve, [1, -1]);
  assert.deepEqual(state.enemies, [[1, 3, 40, 'm'], [6, 1, 12, 'g'], [2, 2, 0, 'b']]);
  assert.equal(state.ice, 3, '冰冻符按剩余建模');
  assert.equal(state.fire, 5);
  assert.equal(state.energy, 93);

  // ---- 规则：合并翻倍、连射、列伤、拾取、推进与失败 ----
  const base = { units: [0, 2, 0, 0, 0, 0, 0, 0, 0, 0], reserve: [2], enemies: [[3, 2, 4, 'm']], ice: 0, fire: 0, energy: 10 };
  const merged = applySnowballMove(base, { spell: 0, from: 10, to: 1 });
  assert.equal(merged.units[1], 4, '预备队同名合并翻倍');
  assert.equal(merged.reserve.length, 0);
  assert.equal(merged.enemies.length, 0, '4 力双射（2×2）打死 4 血怪');
  assert.equal(merged.energy, 9);

  const aoe = applySnowballMove({ ...base, units: [0, 0, -4, 0, 0, 0, 0, 0, 0, 0], enemies: [[2, 3, 4, 'm'], [2, 4, 9, 'm']] },
    { spell: 0, from: 2, to: 7 });
  assert.equal(aoe.units[2], 0);
  assert.equal(aoe.units[7], -4);
  assert.deepEqual(aoe.enemies.map(e => [e[0], e[1], e[2]]), [[3, 4, 9]], '女伙伴移动当回合整列结算，所在 3 列怪被清');

  const tokenPick = applySnowballMove({ units: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0], reserve: [], enemies: [[3, 1, 0, 'b']], ice: 0, fire: 0, energy: 10 },
    { spell: 0, from: 0, to: 5 });
  assert.deepEqual(tokenPick.reserve, [1], '击中信物拾取男卡（+1）');
  assert.equal(tokenPick.enemies.length, 0);

  const fail = applySnowballMove({ ...base, enemies: [[6, 1, 99, 'm']], units: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    { spell: 0, from: 0, to: 5 });
  assert.equal(fail, null, '最下排怪未清即失败');

  const frozen = applySnowballMove({ ...base, enemies: [[6, 1, 99, 'm']], units: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0], ice: 1 },
    { spell: -1, from: -1, to: -1 });
  assert.ok(frozen, '冰冻跳过推进，不判失败');
  assert.equal(frozen.ice, 0);

  const fire = applySnowballMove({ ...base, enemies: [[1, 2, 40, 'm'], [1, 3, 44, 'm'], [1, 3, 0, 'b']], fire: 1 },
    { spell: 3, from: -1, to: -1 });
  assert.equal(fire.enemies.filter(e => e[3] === 'm').length, 1, '火焰清指定列怪物');
  assert.ok(fire.enemies.some(e => e[3] === 'b'), '火焰不清信物');
  assert.equal(fire.fire, 0);

  const guard = applySnowballMove({ ...base, units: [0, 4, 0, 0, 0, 0, 0, 0, 0, 0], enemies: [[2, 2, 3, 'g']] },
    { spell: 0, from: 1, to: 6 });
  assert.equal(guard.enemies.length, 0, '大怪占两列：第 2 列火力结算 3 列目标');

  // ---- 求解：构造一步必胜局面 ----
  const winning = searchSnowball({ units: [2, 0, 0, 0, 0, 0, 0, 0, 0, 0], reserve: [], enemies: [[3, 1, 5, 'm']], ice: 0, fire: 0, energy: 5 }, 350);
  assert.equal(winning.win, true);
  assert.ok(winning.plan.length >= 1);

  // 官方示例局面（求解器自带用例）至少给出可行计划。
  const example = { enemies: [[6,1,12,'m'],[5,1,40,'m'],[4,1,44,'m'],[6,2,12,'g'],[3,4,40,'m'],[2,4,40,'m'],[1,4,42,'m'],[2,3,0,'b']],
    units: [4,-8,2,16,0,2,-1,2,-2,0], reserve: [1,1], ice: 2, fire: 0, energy: 93 };
  const result = searchSnowball(example, 350);
  assert.ok(result.plan.length >= 1, '示例局面给出计划');

  // ---- 预备队槽位号映射 ----
  const slotted = snowballState(snap({
    rest: [onBoard(2, '男伙伴', 1), onBoard(0, '女伙伴', 1)],
    battlefield: [enemy(3, 1, 5, '小怪')],
  }), config, 10);
  assert.deepEqual(slotted.restSlot, [2, 0], '槽位号按 rest[].index 保留');
  const restOp = actionRequest({ spell: 0, from: 10, to: 2 }, slotted.restSlot);
  assert.deepEqual(restOp.body, { fromZone: 1, fromIndex: 2, toIndex: 2 }, '预备队 fromIndex 用槽位号而非数组下标');
  assert.deepEqual(actionRequest({ spell: 0, from: 11, to: 4 }, slotted.restSlot).body.fromIndex, 0);
  assert.deepEqual(actionRequest({ spell: 0, from: 3, to: 8 }).body, { fromZone: 2, fromIndex: 3, toIndex: 8 }, '棋盘移动不带槽位映射');

  // ---- 每回合冰冻锁：用冰后同回合不再生成冰，落子解锁 ----
  const iceBase = { units: [0, 2, 0, 0, 0, 0, 0, 0, 0, 0], reserve: [], enemies: [[3, 2, 4, 'm']], ice: 2, fire: 0, energy: 10 };
  const iced = applySnowballMove(iceBase, { spell: -1, from: -1, to: -1 });
  assert.equal(iced.iceLocked, true, '用冰后本回合锁定');
  const moved = applySnowballMove(iced, { spell: 0, from: 1, to: 6 });
  assert.equal(moved.iceLocked, false, '落子推进回合后解锁');
  const lockedState = snowballState(snap({ battlefield: [enemy(3, 1, 5, '小怪')], itemUse: [{ itemId: '打雪仗冰冻符', usedCount: 0 }] }), config, 10, [{ itemId: '打雪仗冰冻符', num: 5 }], true);
  assert.equal(lockedState.iceLocked, true);
  const lockedSearch = searchSnowball({ ...lockedState, units: [8, ...new Array(9).fill(0)] }, 350);
  assert.ok((lockedSearch.plan ?? []).every(item => item.action.spell !== -1), '锁定时计划不安排冰冻');

  // ---- 服务器 frozen 为权威锁：跨重启仍能识别本回合已用冰 ----
  const frozenSnap = snowballState(snap({ battlefield: [enemy(3, 1, 5, '小怪')], frozen: true }), config, 10, [{ itemId: '打雪仗冰冻符', num: 5 }]);
  assert.equal(frozenSnap.iceLocked, true, '快照 frozen=true 视为已用冰');
  // 冰冻生效中的落子：不推进、不判失败（第 6 排大血怪存活也可行动）。
  const frozenBoard = { units: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0], reserve: [], enemies: [[6, 1, 999, 'm']], ice: 0, fire: 0, energy: 5, iceLocked: true };
  const frozenMove = applySnowballMove(frozenBoard, { spell: 0, from: 0, to: 5 });
  assert.ok(frozenMove, '冰冻回合落子不判失败');
  assert.equal(frozenMove.enemies[0][0], 6, '冰冻回合敌人不推进');
  assert.equal(frozenMove.iceLocked, false, '落子结算后解除冰冻');
  const thawed = applySnowballMove({ ...frozenBoard, iceLocked: false }, { spell: 0, from: 0, to: 5 });
  assert.equal(thawed, null, '非冰冻回合第 6 排怪未清即失败');

  // ---- 执行器：逐步以服务器快照为准 ----
  let world = snap({
    partner: [onBoard(0, '男伙伴', 4)],
    battlefield: [enemy(3, 1, 5, '小怪')],
  });
  let session = { multiplier: 1, snapshot: world };
  const sent = [];
  const client = {
    serverClockOffsetMs: 0, connected: true,
    async request(name, body, response) {
      sent.push([name, body]);
      if (name === 'SnowballDetailRequest') return { session, totalScore: 100, todayScore: 10, bestScore: 200, todayBoughtStamina: 0, claimedTier: 0 };
      if (name === 'AllItemRequest') return { items: [{ itemId: '打雪仗体力', num: 50 }] };
      if (name === 'SnowballOpRequest' || name === 'SnowballUseItemRequest') {
        // 假服务器：执行一步后清场结束。
        session = { multiplier: 1, snapshot: null };
        return { snapshot: null, scoreGain: 10, failed: false };
      }
      if (name === 'SnowballStartRequest') { assert.equal(body.multiplier, 1); return { session: { multiplier: 1, snapshot: snap({}) } }; }
      throw new Error('unexpected ' + name);
    },
  };
  const reports = [];
  await runSnowballSolve(client, config, {
    label: '走江测试', enabled: () => true, width: 350, report: e => reports.push(e),
  });
  assert.equal(sent.filter(([n]) => n === 'SnowballOpRequest' || n === 'SnowballUseItemRequest').length, 1);
  assert.match(reports.at(-1).reason, /棋局已结束/);

  // 手动单步。
  session = { multiplier: 1, snapshot: snap({ partner: [onBoard(0, '男伙伴', 4)], battlefield: [enemy(3, 1, 5, '小怪')] }) };
  const step = await applySnowballAction(client, config, {}, {});
  assert.equal(step.failed, false);
  assert.match(step.label, /列/);

  // 开局。
  session = null;
  const started = await startSnowballSession(client, 1);
  assert.equal(started.multiplier, 1);

  // 关闭开关时不执行。
  sent.length = 0;
  await runSnowballSolve(client, config, { label: 'x', enabled: () => false, report: e => reports.push(e) });
  assert.equal(sent.length, 0);

  console.log('snowball ok: 协议映射、合并/连射/列伤/拾取/推进/失败/冰冻/火焰规则、束搜索求胜、执行器以服务器快照为准');
}

testSnowball().catch(error => { console.error(error); process.exitCode = 1; });
