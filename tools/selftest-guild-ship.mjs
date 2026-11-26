import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { boardGuildShipCabin, guildShipSnapshot, guildShipView, nextGuildShipWave, planGuildShipBoard, readGuildShipPreview, redShipSupplyDemand, runGuildShipAutomation, shipTypes } from '../src/guild-ship.mjs';
import { defaultSettings, hasExtraWork } from '../src/automation-settings.mjs';

const NOW = Math.floor(Date.now() / 1000);
const ME = { playerId: 55059310000001 };
const meId = '55059310000001';
const other = { playerId: 12345, nickname: '盟友' };

const settings = (patch = {}) => ({ ...defaultSettings().guildShip, enabled: true, ...patch });

// 协议形状：cabin[] 中 player 为空 = 服务端开放订单的空舱。
function ship({ shipId = 1, type = 1, state = 1, leader = null, preparedEndTime = 0, mvEndTime = 0, cabins = [], reward = [] }) {
  return { shipId, type, state, leaderCond: [], leader, cabin: cabins, reward: { asset: reward.map(([id, num]) => ({ id, num })) }, preparedEndTime, mvEndTime, cityId: 0, mvToCityId: 0, mvStartTime: 0, pos: 0 };
}
const cabin = (crewId, order, player = null) => ({ crewId, order: order.map(([id, num]) => ({ id, num })), player });

export async function testGuildShip() {
  // ---- 类型表兜底与视图分类 ----
  assert.equal(shipTypes(null).get(3).name, '红色大船');
  assert.equal(shipTypes(null).get(3).cabins, 6);
  assert.equal(shipTypes({ tables: { GuildShipCfg: { data: [{ shipId: 9, quality: 'RED', num: 8, time: 600 }] } } }).get(9).cabins, 8);

  const sailing = ship({ shipId: 10, type: 3, mvEndTime: NOW + 500, leader: other, cabins: [cabin(1, [['鱼', 5]], other)] });
  const preparing = ship({ shipId: 11, type: 2, leader: other, preparedEndTime: NOW + 120,
    cabins: [cabin(1, [['鱼', 5]], other), cabin(2, [['木板', 3]])], reward: [['水姆币', 25]] });
  const waiting = ship({ shipId: 12, type: 3, cabins: [cabin(1, [['强化石', 2]])], reward: [['水姆币', 60]] });
  const mineAboard = ship({ shipId: 13, type: 1, leader: null, preparedEndTime: 0,
    cabins: [cabin(1, [['鱼', 5]], { playerId: { low: 2124232577, high: 12819 } })] });
  const view = guildShipView({ period: 7, ship: [sailing, preparing, waiting], ownRun: [mineAboard] }, meId, NOW, null);
  assert.equal(view.period, 7);
  assert.equal(view.ships.find(s => s.shipId === 10).state, '航行中');
  assert.equal(view.ships.find(s => s.shipId === 11).state, '备货中');
  assert.equal(view.ships.find(s => s.shipId === 11).free.length, 1);
  assert.deepEqual(view.ships.find(s => s.shipId === 11).free[0].order, [{ id: '木板', num: 3 }]);
  assert.equal(view.ships.find(s => s.shipId === 12).state, '等待船长');
  assert.equal(view.ships.find(s => s.shipId === 13).mine, true, 'int64 占舱人识别为本人');
  assert.equal(view.ships.find(s => s.shipId === 13).free.length, 0, '未知订单的多余槽位不当作空舱');

  // ---- 决策器 ----
  const bag = [['鱼', 10], ['木板', 3], ['强化石', 0]];
  assert.equal(planGuildShipBoard(view, bag, { ...settings(), enabled: false }).kind, 'wait');
  // 个人同时乘坐上限默认 2：已乘 1 艘仍可再上（多船乘坐）。
  assert.equal(planGuildShipBoard(view, bag, settings()).kind, 'board');
  assert.equal(planGuildShipBoard(view, bag, settings()).ship.shipId, 11, '已乘 1/2 时仍可上第 2 艘');
  assert.match(planGuildShipBoard(view, bag, settings(), 0, 1).reason, /已乘坐 1\/1/);

  const freeView = guildShipView({ period: 7, ship: [preparing, waiting] }, meId, NOW, null);
  // 红船在场：red-first 直接上红船（强化石不足 → 空舱不可上，只剩中船）。
  assert.equal(planGuildShipBoard(freeView, bag, settings()).kind, 'board');
  assert.equal(planGuildShipBoard(freeView, bag, settings()).ship.shipId, 11);
  // 强化石备齐且红船已开始备货时，按档位优先红船。
  const allStock = [['鱼', 10], ['木板', 3], ['强化石', 5]];
  assert.equal(planGuildShipBoard(freeView, allStock, settings()).ship.shipId, 11, '等待船长的空舱不占舱');
  const readyRed = { ...waiting, leader: other, preparedEndTime: NOW + 180 };
  const redReady = planGuildShipBoard(guildShipView({ period: 7, ship: [preparing, readyRed] }, meId, NOW), allStock, settings());
  assert.equal(redReady.ship.shipId, 12);
  for (const blockedShip of [{ ...preparing, state: 2 }, { ...preparing, preparedEndTime: NOW }]) {
    const closed = guildShipView({ period: 7, ship: [blockedShip] }, meId, NOW);
    assert.equal(closed.ships[0].boardable, false);
    assert.equal(planGuildShipBoard(closed, allStock, settings()).kind, 'wait');
  }
  // big-only 排除紫小船档；small-medium 排除红船档。
  const small = guildShipView({ period: 7, ship: [waiting, mineAboard] }, meId, NOW, null);
  assert.match(planGuildShipBoard(small, [['强化石', 5]], { ...settings(), mode: 'small-medium' }).reason, /没有满足/);
  // 水姆币筛选：minJelly 50 → 只有红船满足，强化石不足时无船可上。
  assert.match(planGuildShipBoard(freeView, bag, { ...settings(), minJelly: 50 }).reason, /没有满足/);
  // 奖励筛选：只认钻石 → 无船满足。
  assert.match(planGuildShipBoard(freeView, bag, { ...settings(), rewardIncludes: ['RUBY'] }).reason, /没有满足/);
  // 禁用材料：木板进黑名单 → 中船空舱不可上。
  assert.match(planGuildShipBoard(freeView, bag, { ...settings(), blockedMaterials: ['木板'] }).reason, /没有满足/);
  // 库存不足：木板只有 2 → 中船空舱不可上，红船强化石也不足 → 无船。
  assert.match(planGuildShipBoard(freeView, [['鱼', 10], ['木板', 2]], settings()).reason, /2 号舱 木板 缺 1/);
  const stockPreview = await readGuildShipPreview({ request: async name => {
    assert.equal(name, 'GuildShipRequest');
    return { period: 7, ship: [preparing] };
  } }, null, ME, { guildShip: settings({ mode: 'always' }) }, { keyRecords: () => ({}) }, {
    readBoardStock: async () => ({ available: new Map([['木板', 1]]), total: new Map([['木板', 5]]) }),
  });
  assert.deepEqual(stockPreview.actions, []);
  assert(stockPreview.notes.some(note => note.includes('2 号舱') && note.includes('木板 缺 2（需 3，可用 1，预留 4）')));
  // 红船等待窗口：无红船时先等再兜底。
  const noRed = guildShipView({ period: 8, ship: [preparing] }, meId, NOW, null);
  assert.match(planGuildShipBoard(noRed, bag, { ...settings(), redShipWaitMinutes: 30 }, NOW - 60).reason, /为红船等待/);
  assert.equal(planGuildShipBoard(noRed, bag, { ...settings(), redShipWaitMinutes: 30 }, NOW - 31 * 60).ship.shipId, 11);
  assert.equal(planGuildShipBoard(noRed, bag, { ...settings(), redShipWaitMinutes: 0 }).ship.shipId, 11, '0 表示不等待');
  assert.equal(planGuildShipBoard(noRed, bag, { ...settings(), mode: 'always' }).ship.shipId, 11, 'always 不等待红船');
  // 同档优先更早开船的。
  const early = ship({ shipId: 21, type: 2, leader: other, preparedEndTime: NOW + 60, cabins: [cabin(1, [['鱼', 5]])], reward: [['水姆币', 20]] });
  const late = ship({ shipId: 22, type: 2, leader: other, preparedEndTime: NOW + 200, cabins: [cabin(1, [['鱼', 5]])], reward: [['水姆币', 20]] });
  const pair = guildShipView({ period: 9, ship: [early, late] }, meId, NOW, null);
  assert.equal(planGuildShipBoard(pair, [['鱼', 10]], settings({ redShipWaitMinutes: 0 })).ship.shipId, 21);

  const orders = [cabin(1, [['鱼', 9], ['木板', 3]]), cabin(2, [['鱼', 5], ['木板', 5]]), cabin(3, [['鱼', 8], ['木板', 3]])];
  const choose = cabins => planGuildShipBoard(guildShipView({ period: 9, ship: [{ ...early, cabin:cabins }, late] }, meId, NOW),
    [['鱼', 10], ['木板', 10]], settings({ redShipWaitMinutes: 0 }));
  assert.equal(choose(orders).ship.shipId, 21);
  assert.equal(choose(orders).cabin.crewId, 3, '同船优先选逐项不增的舱位');
  assert.equal(choose(orders.slice(0, 2)).cabin.crewId, 1, '部分材料少但其他材料增加时沿用原顺位');

  // ---- 执行器：占舱成功 / 舱位被抢 / 结果未知 / 未知核实 / 应聘船长 ----
  const records = new Map();
  const ledger = {
    keyRecords: () => Object.fromEntries(records),
    hasKey: (key) => records.has(key),
    reserve: (_a, _b, _c, { uniqueKey, details }) => { records.set(uniqueKey, { details, confirmed: false }); return { uniqueKey, released: false }; },
    confirm: (ticket) => { records.get(ticket.uniqueKey).confirmed = true; },
    cancel: (ticket) => { records.delete(ticket.uniqueKey); },
    resolveKey: (key, value) => { if (!value) records.delete(key); else records.get(key).confirmed = true; },
  };
  const reports = [];
  const ctx = (patch = {}) => ({ player: ME, settings: settings({ redShipWaitMinutes: 0 }), ledger, label: '联盟商船自动坐船',
    enabled: () => true, report: (entry) => reports.push(entry), ...patch });

  const cargoConfig = { tables: { ModuleOpenCfg: { data: [{ moduleId: '联盟商船', playerLevel: 18 }] },
    GuildShipCfg: { data: [{ shipId: 3, quality: 'RED', num: 6, time: 540 }] } } };
  const shipPlayer = { ...ME, worldId: '3001001', guildId: '3001007', level: 32 };
  const supplySettings = defaultSettings();
  supplySettings.guildShip = settings({ produceMissing: true, minJelly: 20 });
  const supplyShip = ship({ shipId: 95, type: 3, leader: other, preparedEndTime: NOW + 240,
    reward: [['水姆币', 50]], cabins: [cabin(3, [['木板', 2], ['木板', 3]])] });
  const supplyWorld = { period: 12, ship: [supplyShip], ownRun: [] };
  const stock = { stockKnown: true, stock: new Map([['木板', 5]]), weekOrder: new Map([['木板', 2]]), cargoOrder: new Map(), orders: [] };
  const supplyLedger = { ...ledger, snapshot: () => ({ counters: {} }) };
  const redNeed = (time = NOW) => redShipSupplyDemand(supplyWorld, cargoConfig, shipPlayer, supplySettings, stock, supplyLedger, time);
  assert.deepEqual(redNeed()?.requirements, [{ id: '木板', num: 5 }], '同舱重复材料合并，已被周订单预留的库存不视为可登船');
  assert.equal(redNeed(NOW + 240), null);
  supplySettings.guildShip.rewardIncludes = ['RUBY'];
  assert.equal(redNeed(), null);
  supplySettings.guildShip.rewardIncludes = [];
  records.set('guild-ship:board:fixture', { confirmed: false });
  assert.equal(redNeed(), null);
  records.clear();
  stock.weekOrder.clear();
  assert.equal(redNeed(), null, '材料已经备齐时不生成额外需求');

  let world = { period: 7, ship: [JSON.parse(JSON.stringify(preparing))], ownRun: [] };
  const sent = [];
  let occupyApplied = false;
  const client = {
    serverClockOffsetMs: 0, connected: true,
    async request(name) {
      if (name === 'GuildShipRequest') {
        const reply = JSON.parse(JSON.stringify(world));
        if (occupyApplied) reply.ship[0].cabin[1] = cabin(2, [['木板', 3]], { playerId: ME.playerId });
        return reply;
      }
      if (name === 'AllItemRequest') return { items: [['鱼', 10], ['木板', 3]].map(([id, num]) => ({ itemId: id, num })) };
      throw new Error('unexpected request ' + name);
    },
    async sendWatch(name, body) {
      sent.push([name, body]);
      if (name === 'GuildShipOrderRequest') occupyApplied = true;
      return { sent: 1, name };
    },
  };

  // 占舱成功：sendWatch 后自己出现在 2 号舱。
  await runGuildShipAutomation(client, null, ctx());
  assert.deepEqual(sent[0], ['GuildShipOrderRequest', { shipId: 11, crewId: 2 }]);
  assert.equal(reports.at(-1).ok, true);
  assert.match(reports.at(-1).reason, /已上 橙色中船 2 号舱/);

  // 重复执行：已在船上 → 等待。
  reports.length = 0;
  await runGuildShipAutomation(client, null, ctx());
  assert.match(reports.at(-1).reason, /没有满足/, '已乘 1/2 无空舱可上时按无舱等待');
  assert.equal(sent.length, 1);

  // 结果未知保留：sendWatch 后服务器没确认 → unknown，账本不清除。
  const stockWorld = { period: 8, ship: [JSON.parse(JSON.stringify(preparing))] };
  const denyWorld = { period: 8, ship: [JSON.parse(JSON.stringify(preparing))] };
  let denyStep = 0;
  const unknownClient = {
    serverClockOffsetMs: 0, connected: true,
    async request(name) {
      if (name === 'GuildShipRequest') return JSON.parse(JSON.stringify(denyStep++ < 3 ? stockWorld : denyWorld));
      return { items: [['鱼', 10], ['木板', 3]].map(([id, num]) => ({ itemId: id, num })) };
    },
    async sendWatch(name, body) { sent.push([name, body]); return { sent: 1, name }; },
  };
  reports.length = 0; records.clear();
  await runGuildShipAutomation(unknownClient, null, ctx());
  assert.equal(sent.at(-1)[0], 'GuildShipOrderRequest');
  assert.equal(reports.at(-1).status, 'unknown', '服务器未回确认时保留记录');
  assert.equal(records.size, 1, '未知结果保留账本记录');

  // 同艘船的其他舱位不足以核实；下一轮读到原舱位才确认。
  const resolvedWorld = { period: 8, ship: [ship({ shipId: 11, type: 2, leader: other, preparedEndTime: NOW + 100, cabins: [cabin(1, [['木板', 3]], { playerId: ME.playerId })] })] };
  const resolveClient = { ...unknownClient, async request(name) {
    if (name === 'GuildShipRequest') return JSON.parse(JSON.stringify(resolvedWorld));
    return { items: [] };
  } };
  reports.length = 0;
  await runGuildShipAutomation(resolveClient, null, ctx());
  assert.match(reports.at(-1).reason, /结果待确认/);
  assert.equal([...records.values()][0].confirmed, false);
  resolvedWorld.ship[0].cabin[0].crewId = 2;
  await runGuildShipAutomation(resolveClient, null, ctx());
  assert.equal(reports.at(-1).status, 'confirmed');
  assert.match(reports.at(-1).reason, /已核对 11 号船占舱结果/);

  // 应聘船长：只对自己乘坐且无船长的船发送 GuildShipSeekRequest。
  const leaderWorld = { period: 9, ownRun: [ship({ shipId: 30, type: 3, leader: null, cabins: [cabin(1, [['鱼', 5]], { playerId: ME.playerId })] })] };
  let seekStep = 0;
  const seekClient = { serverClockOffsetMs: 0, connected: true,
    async request(name) {
      if (name === 'GuildShipRequest') return seekStep++ === 0
        ? JSON.parse(JSON.stringify(leaderWorld))
        : JSON.parse(JSON.stringify({ period: 9, ownRun: [ship({ shipId: 30, type: 3, leader: { playerId: ME.playerId, nickname: '我' }, cabins: [cabin(1, [['鱼', 5]], { playerId: ME.playerId })] })] }));
      return { items: [] };
    },
    async sendWatch(name, body) { sent.push([name, body]); return { sent: 1, name }; },
  };
  reports.length = 0; records.clear();
  await runGuildShipAutomation(seekClient, null, { ...ctx(), settings: settings({ autoSeekLeader: true }) });
  assert.deepEqual(sent.at(-1), ['GuildShipSeekRequest', { shipId: 30 }]);
  assert.equal(reports.at(-1).status, 'confirmed');

  // 开关关闭时不做任何事。
  sent.length = 0;
  await runGuildShipAutomation(client, null, { ...ctx(), enabled: () => false });
  assert.equal(sent.length, 0);

  records.clear(); reports.length = 0;
  let reads = 0, boardCalls = 0;
  const closesBeforeSend = { connected: true, serverClockOffsetMs: 0,
    async request(name) {
      if (name === 'GuildShipRequest') return { period: 31, ship: [{ ...preparing, preparedEndTime: ++reads === 1 ? NOW + 120 : NOW - 1 }] };
      return { items: [{ itemId: '木板', num: 3 }] };
    },
    async sendWatch() { boardCalls++; },
  };
  await runGuildShipAutomation(closesBeforeSend, null, ctx());
  assert.equal(boardCalls, 0);
  assert.equal(records.size, 0);
  assert.match(reports.at(-1).reason, /离开备货期/);

  const openPeriod = { period:33, startTime:NOW - 60, endTime:NOW + 1200 };
  for (const [update, stockRead, canSend] of [
    [{ name:'SCGuildShipOrder', body:{ shipId:11, crewId:2, player:other } }, 2, false],
    [{ name:'SCLeaveGuild', body:{} }, 1, false],
    [{ name:'SCGuildShipOrder', body:{ shipId:99, crewId:2, player:other } }, 2, true],
    [{ name:'SCGuildShipActivity', body:{ period:openPeriod } }, 2, true],
    [{ name:'SCGuildShipActivity', body:{ period:{ ...openPeriod, endTime:NOW + 1800 } } }, 2, false],
  ]) {
    records.clear(); reports.length = 0;
    let boardSends = 0, stockReads = 0;
    const updated = Object.assign(new EventEmitter(), { connected:true, guildShipWindow:openPeriod,
      async request(name) {
        assert.equal(name, 'GuildShipRequest');
        const reply = structuredClone(preparing);
        if (boardSends) reply.cabin[1].player = ME;
        return { period:33, ship:[reply] };
      },
      async sendWatch(name, body, { beforeSend }) {
        assert.equal(name, 'GuildShipOrderRequest');
        assert.equal(beforeSend(), true);
        boardSends++;
      },
    });
    await runGuildShipAutomation(updated, null, ctx({ readBoardStock: async () => {
      if (++stockReads === stockRead) updated.emit('message', update);
      return [['木板', 3]];
    } }));
    assert.equal(boardSends, canSend ? 1 : 0, update.name);
    if (canSend) assert.equal(reports.at(-1).status, 'confirmed');
    else {
      assert.equal(records.size, 0, '推送使船位失效后释放未发送记录');
      assert.match(reports.at(-1).reason, /重新核对船位/);
    }
  }
  records.clear();

  let period = 41, boarded = false;
  const staleWindow = { connected: true, serverClockOffsetMs: 0,
    async request(name) {
      if (name === 'GuildShipRequest') {
        const row = structuredClone(preparing);
        if (boarded) row.cabin[1].player = { playerId: ME.playerId };
        return { period, ship: [row] };
      }
      return { items: [{ itemId: '木板', num: 3 }] };
    },
    async sendWatch(name, body, options) {
      assert.equal(name, 'GuildShipOrderRequest'); assert.equal(options.beforeSend(), true);
      boardCalls++;
      if (boardCalls === 1) throw Object.assign(Error('server prompt: not in resupply'), { prompt: { prompt: 5, args: ['not in resupply'] } });
      boarded = true;
    },
  };
  await runGuildShipAutomation(staleWindow, null, ctx());
  assert.match(reports.at(-1).reason, /等待下一次备货/);
  assert.equal(records.size, 0);
  await runGuildShipAutomation(staleWindow, null, ctx());
  assert.equal(boardCalls, 1, '同一备货窗口被服务器拒绝后不再提交');
  period++;
  await runGuildShipAutomation(staleWindow, null, ctx());
  assert.equal(boardCalls, 2, '下一波恢复选择可占舱船');
  assert.equal(reports.at(-1).status, 'confirmed');

  records.clear();
  let accepted = false;
  const failedReadback = { connected: true, serverClockOffsetMs: 0,
    async request(name) {
      if (name === 'GuildShipRequest') {
        if (accepted) throw Object.assign(Error('占舱后的列表读取未发送'), { notSent: true });
        return { period: 51, ship: [preparing] };
      }
      return { items: [{ itemId: '木板', num: 3 }] };
    },
    async sendWatch() { accepted = true; },
  };
  await runGuildShipAutomation(failedReadback, null, ctx());
  assert.equal(reports.at(-1).status, 'unknown');
  assert.equal(records.size, 1, '写请求已提交时，读请求未发仍保留待确认记录');
  records.clear();

  // ---- 手动占舱 ----
  const manualWorld = { period: 10, ship: [JSON.parse(JSON.stringify(preparing))], ownRun: [] };
  let manualBoarded = false;
  const manualClient = { serverClockOffsetMs: 0, connected: true,
    async request(name) {
      if (name === 'GuildShipRequest') {
        const reply = JSON.parse(JSON.stringify(manualWorld));
        if (manualBoarded) reply.ship[0].cabin[1] = cabin(2, [['木板', 3]], { playerId: ME.playerId });
        return reply;
      }
      throw new Error('unexpected request ' + name);
    },
    async sendWatch(name) { if (name === 'GuildShipOrderRequest') manualBoarded = true; return { sent: 1, name }; },
  };
  const result = await boardGuildShipCabin(manualClient, null, ME, { shipId: 11, crewId: 2, ledger, enabled: () => true });
  assert.match(result.label, /已上 橙色中船 2 号舱/);
  await assert.rejects(boardGuildShipCabin(manualClient, null, ME, { shipId: 11, crewId: 2, ledger, enabled: () => true }), /本人已在该船上/);
  const limitOne = { tables: { GuildShipParamCfg: { data: [{ season: 1, shipNum: 1, duration: 30, time: [8] }] } } };
  await assert.rejects(boardGuildShipCabin(manualClient, limitOne, ME, { shipId: 11, crewId: 2, ledger, enabled: () => true }), /已乘坐 1\/1/);
  records.clear();
  let manualSends = 0;
  const resetBeforeSend = Object.assign(new EventEmitter(), { connected:true,
    async request(name) {
      assert.equal(name, 'GuildShipRequest');
      return structuredClone(manualWorld);
    },
    async sendWatch(name, body, { beforeSend }) {
      this.emit('message', { name:'SCGuildShipReset', body:{ shipId:[99,11] } });
      if (!beforeSend()) throw Object.assign(new Error('发送前拒绝'), { notSent:true });
      manualSends++;
    },
  });
  await assert.rejects(boardGuildShipCabin(resetBeforeSend, null, ME, { shipId:11, crewId:2, ledger, enabled:() => true }), /重新核对船位/);
  assert.equal(manualSends, 0);
  assert.equal(records.size, 0, '手动占舱的船被重置时也释放未发送记录');
  let missWorld = { period: 10, ship: [JSON.parse(JSON.stringify(preparing))], ownRun: [] };
  const missClient = { serverClockOffsetMs: 0, connected: true,
    async request(name) { if (name === 'GuildShipRequest') return JSON.parse(JSON.stringify(missWorld)); throw new Error('unexpected ' + name); },
    async sendWatch() { return { sent: 1 }; } };
  await assert.rejects(boardGuildShipCabin(missClient, null, ME, { shipId: 99, crewId: 1, ledger, enabled: () => true }), /没有找到这艘船/);
  missWorld = null;

  // ---- 波次时刻与快照汇总 ----
  const paramConfig = { tables: { GuildShipCfg: { data: [{ shipId: 1, quality: 'PURPLE', num: 2, time: 150 }, { shipId: 2, quality: 'ORANGE', num: 4, time: 300 }, { shipId: 3, quality: 'RED', num: 6, time: 540 }] },
    GuildShipParamCfg: { data: [{ season: 1, shipNum: 2, duration: 30, time: [8, 11, 14, 17, 20, 23] }, { season: 6, shipNum: 2, duration: 30, time: [8, 9, 11, 12, 14, 15, 17, 18, 20, 21, 23] }] } } };
  const season1 = { worldId: 2001001001 };
  const season8 = { worldId: 8001001001 };
  const at = (hour, minute = 0) => Math.floor((NOW + 28800) / 86400) * 86400 - 28800 + hour * 3600 + minute * 60; // 北京时间当日
  const morning = at(10, 30);
  assert.equal(nextGuildShipWave(paramConfig, season1, morning).at, at(11));
  assert.equal(nextGuildShipWave(paramConfig, season1, morning).slotEnd, at(11, 30));
  assert.equal(nextGuildShipWave(paramConfig, season8, morning).at, at(11), '赛季 8 用赛季 6 行');
  assert.equal(nextGuildShipWave(paramConfig, season1, at(23, 50)).at, at(8) + 86400, '跨天取次日 8 点');
  assert.equal(nextGuildShipWave(paramConfig, season1, at(11)).at, at(14), '整点当下取下一槽');
  assert.equal(nextGuildShipWave({ tables: {} }, season1, morning), null);

  const snapshot = await guildShipSnapshot({
    serverClockOffsetMs: 0, connected: true,
    async request(name) {
      if (name === 'GuildShipRequest') return { period: 7, ship: [preparing, waiting], ownRun: [] };
      if (name === 'AllItemRequest') return { items: [{ itemId: '木板', num: 3 }] };
      throw new Error('unexpected ' + name);
    },
  }, paramConfig, ME, { selfId: meId });
  assert.equal(snapshot.boarded, 0, '未乘坐时进度 0');
  assert.equal(snapshot.boardLimit, 2, '个人同时乘坐上限取 shipNum');
  assert.ok(snapshot.nextWave.at > 0);
  const quoted = await guildShipSnapshot({
    async request(name) {
      if (name === 'GuildShipRequest') return { period:7,ship:[preparing],ownRun:[] };
      if (name === 'AllItemRequest') return { items:[{itemId:'木板',num:1}] };
      assert.fail('补购参考价只使用船舱和背包读回');
    },
  },{tables:{ItemPriceCfg:{data:[{itemId:'木板',rubyPrice:40}]}}},ME);
  assert.deepEqual(quoted.ships[0].free[0].replenishment,{missing:[{id:'木板',count:2,diamonds:80}],diamonds:80});

  const emptyShipReply={period:0,ship:[],ownRun:[]};
  const readShipStatus=async reply=>(await guildShipSnapshot({
    async request(name) {
      if(name==='GuildShipRequest')return reply;
      if(name==='AllItemRequest')return {items:[]};
      throw Error('不应请求其他状态');
    },
  },paramConfig,ME)).activityStatus;
  assert.equal(await readShipStatus(emptyShipReply),'暂无期次');
  assert.equal(await readShipStatus({period:0,ship:[]}),'待同步');
  assert.equal(await readShipStatus({...emptyShipReply,period:7}),'待同步');
  assert.equal(await readShipStatus({...emptyShipReply,ownRun:[mineAboard]}),'待同步');

  const mineShip = ship({ shipId: 40, type: 2, leader: other, preparedEndTime: NOW + 200,
    cabins: [cabin(1, [['鱼', 5]], { playerId: ME.playerId }), cabin(2, [['木板', 3]], other), cabin(3, [['木板', 3]])], reward: [['水姆币', 25]] });
  const mineSnapshot = await guildShipSnapshot({
    serverClockOffsetMs: 0, connected: true,
    async request(name) {
      if (name === 'GuildShipRequest') return { period: 7, ship: [mineShip], ownRun: [] };
      if (name === 'AllItemRequest') return { items: [] };
      throw new Error('unexpected ' + name);
    },
  }, paramConfig, ME, { selfId: meId });
  assert.equal(mineSnapshot.boarded, 1, '我乘坐的船数');
  assert.equal(mineSnapshot.boardLimit, 2);

  let scheduledReads = 0, scheduledSends = 0, closeWhilePreparing = false;
  const scheduled = {
    guildShipWindow: { period:7, startTime:NOW+600, endTime:NOW+1200 },
    async request(name) {
      if (name === 'GuildShipRequest') { scheduledReads++; return { period:7, ship:[preparing], ownRun:[] }; }
      if (name === 'AllItemRequest') {
        if (closeWhilePreparing) this.guildShipWindow = null;
        return { items:[{ itemId:'木板', num:3 }] };
      }
      throw new Error('不应请求其他状态');
    },
    async sendWatch(name, body, options) { options.beforeSend(); scheduledSends++; },
  };
  records.clear();
  const reviewTimes = [];
  await runGuildShipAutomation(scheduled, null, { ...ctx(), reviewAt: time => reviewTimes.push(time) });
  assert.equal(scheduledReads,0);
  assert.deepEqual(reviewTimes, [NOW + 600], '未开船时直接等服务器公布的开放边界');
  assert.match(reports.at(-1).reason,/尚未开始/);
  scheduled.guildShipWindow = { period:8,startTime:NOW-60,endTime:NOW+60 };
  await runGuildShipAutomation(scheduled, null, ctx());
  assert.equal(scheduledReads,1);
  assert.match(reports.at(-1).reason,/期次不一致/);
  scheduled.guildShipWindow.period=7;
  await runGuildShipAutomation(scheduled, null, ctx());
  assert.equal(scheduledSends,0);
  assert.match(reports.at(-1).reason,/提前结算/);
  scheduled.guildShipWindow.endTime=NOW+1200;
  const slowCheck=settings({ checkEverySeconds:90, autoCrew:false });
  await runGuildShipAutomation(scheduled, null, { ...ctx(), settings:slowCheck, getSettings:()=>slowCheck,
    reviewAt: time => reviewTimes.push(time) });
  assert.ok(reviewTimes.at(-1)>=NOW+90, '正常开放时使用单独配置的检查间隔');
  closeWhilePreparing = true;
  await runGuildShipAutomation(scheduled, null, ctx());
  assert.equal(scheduledSends,0);
  assert.equal(records.size,0, '开放期结束后释放尚未发送的占舱记录');
  assert.match(reports.at(-1).reason,/未开放/);
  const shipOnly=defaultSettings();
  shipOnly.loop.world=false; shipOnly.loop.heroes=false;
  assert.equal(hasExtraWork(shipOnly),false);
  shipOnly.guildShip.enabled=true;
  assert.equal(hasExtraWork(shipOnly),true);

  console.log('guild ship ok: 视图分类、空舱订单、模式与筛选决策、红船等待、占舱防重、手动占舱、波次时刻、未知核实与应聘船长默认关');
}

testGuildShip().catch(error => { console.error(error); process.exitCode = 1; });
