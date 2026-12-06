import {rewardData} from './missing-rewards.mjs';
import {observeMaterials} from './observed-materials.mjs';
import { normalize } from './worlds.mjs';
import { exactAutomationId, pendingBaseMaterialSpends, residentFilter, resourceReserve } from './automation-policy.mjs';
import { natural, positive, table, clock, waiting, moduleOpen, moduleUnlockLevel } from './activity-actions.mjs';
import { seasonOf } from './reward-calendar.mjs';
import { guildShipActivityBlocker, guildShipDirectory } from './activity-directory.mjs';
import { createHash } from 'node:crypto';

// GuildShipCfg：1=紫小船2舱，2=橙中船4舱，3=红大船6舱；time 为备货秒数。
// 配置表缺失时用固定值兜底，仅用于展示名称与舱位数。
const FALLBACK_SHIP_TYPES = [
  { shipId: 1, quality: 'PURPLE', num: 2, time: 150 },
  { shipId: 2, quality: 'ORANGE', num: 4, time: 300 },
  { shipId: 3, quality: 'RED', num: 6, time: 540 },
];
const QUALITY_NAMES = { PURPLE: '紫色小船', ORANGE: '橙色中船', RED: '红色大船' };
const PREPARED = 1; // GuildShipState.GS_STATE_PREPARED
const closedResupply = new WeakMap();
const guildShipUpdates = new WeakMap();
let guildShipRevision = 0;
const shipUpdateMessages = new Set(['SCGuildShipLeader', 'SCGuildShipOrder', 'SCGuildShipMove', 'SCGuildShipReset']);
const guildUpdateMessages = new Set(['SCJoinGuild', 'SCLeaveGuild']);
const shipChangedReason = '已收到新的商船或联盟状态，请重新核对船位';
const shipPeriodStamp = window => [window?.period ?? 0, window?.startTime ?? 0, window?.endTime ?? 0].join(':');

function watchGuildShipUpdates(client) {
  let state = guildShipUpdates.get(client);
  if (state) return state;
  state = { revision: ++guildShipRevision, guildRevision: 0, ships: new Map() };
  guildShipUpdates.set(client, state);
  let periodStamp = client.guildShipWindow === undefined ? null : shipPeriodStamp(client.guildShipWindow);
  const notify = () => client.emit?.('guildShipPreviewChanged', state.revision);
  const invalidate = () => {
    state.guildRevision = state.revision = ++guildShipRevision;
    state.ships.clear();
    notify();
  };
  const reset = () => { periodStamp = null; invalidate(); };
  client.on?.('login', reset);
  client.on?.('close', reset);
  client.on?.('message', ({ name, body } = {}) => {
    if (guildUpdateMessages.has(name)) reset();
    else if (name === 'SCGuildShipActivity') {
      const stamp = shipPeriodStamp(body?.period);
      if (stamp !== periodStamp) {
        periodStamp = stamp;
        invalidate();
      }
    }
    else if (shipUpdateMessages.has(name)) {
      const ids = name === 'SCGuildShipReset' ? body?.shipId : [body?.shipId];
      if (!Array.isArray(ids)) return;
      const changed = ids.filter(positive);
      if (!changed.length) return;
      state.revision = ++guildShipRevision;
      for (const id of changed) state.ships.set(id, state.revision);
      notify();
    }
  });
  return state;
}

export function guildShipPreviewRevision(client, { newBinding = false } = {}) {
  const state = watchGuildShipUpdates(client);
  if (newBinding) state.revision = ++guildShipRevision;
  return state.revision;
}

// 活动和联盟归属必须匹配首次读取，船位则允许用发送前的再次读取覆盖旧推送。
function shipSnapshotChanged(state, shipId, sinceShip, sinceGuild = sinceShip) {
  return state.guildRevision > sinceGuild || (state.ships.get(shipId) ?? 0) > sinceShip;
}

export function shipTypes(config) {
  const rows = table(config, 'GuildShipCfg');
  const list = rows.length ? rows : FALLBACK_SHIP_TYPES;
  return new Map(list.map((row) => [Number(row.shipId), {
    id: Number(row.shipId),
    quality: row.quality,
    name: QUALITY_NAMES[row.quality] ?? '商船' + Number(row.shipId),
    cabins: Number(row.num) || 0,
    prepareSeconds: Number(row.time) || 0,
    rank: Number(row.shipId),
  }]));
}

const playerName = (player) => (player && String(player.nickname || player.name || '')) || '';
const assets = (list) => (Array.isArray(list) ? list : [])
  .map((asset) => ({ id: String(asset.id ?? ''), num: Number(asset.num) || 0 }))
  .filter((asset) => asset.id);
const samePlayer = (player, selfId) => Boolean(selfId) && exactAutomationId(player?.playerId ?? player?.id) === selfId;
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);
const boardKey = (period, shipId, crewId) => 'guild-ship:board:' + digest([period, shipId, crewId]);

function cabinOrder(order) {
  if (!Array.isArray(order)) return [];
  const totals = new Map();
  for (const row of order) {
    if (typeof row?.id !== 'string' || !row.id || !positive(row.num)) return [];
    const total = (totals.get(row.id) ?? 0) + row.num;
    if (!positive(total)) return [];
    totals.set(row.id, total);
  }
  return [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([id, num]) => ({id, num}));
}

// cabin[] 里的条目分两种：player 非空 = 已占舱（order 为占舱人要交的货）；
// player 为空 = 服务端给出了订单的空舱，可以安全自动占舱。
// 槽位数多于 cabin[] 条目时，多余槽位的订单未知，不自动占。
export function guildShipView(reply, selfId, now, config = null) {
  const types = shipTypes(config);
  const seen = new Set();
  const ownRunIds=new Set((reply?.ownRun??[]).map(s=>Number(s.shipId)));
  const rows = [];
  for (const ship of [...(reply?.ship ?? []), ...(reply?.ownRun ?? [])]) {
    const shipId = Number(ship.shipId) || 0;
    if (!shipId || seen.has(shipId)) continue;
    seen.add(shipId);
    const type = types.get(Number(ship.type)) ?? {
      id: Number(ship.type), quality: 'UNKNOWN', name: '商船' + Number(ship.type),
      cabins: 0, prepareSeconds: 0, rank: Number(ship.type),
    };
    const sailing = natural(ship.mvEndTime) && ship.mvEndTime > now;
    const prepareUntil = natural(ship.preparedEndTime) ? ship.preparedEndTime : 0;
    const boardable = !sailing && ship.state === PREPARED && !!ship.leader && prepareUntil > now;
    const prepareLeft = boardable ? prepareUntil - now : 0;
    const state = sailing ? '航行中' : boardable ? '备货中' : ship.leader ? '备货已结束' : '等待船长';
    const cabins = (ship.cabin ?? []).map((cabin) => ({
      crewId: Number(cabin.crewId) || 0,
      player: playerName(cabin.player),
      occupied: cabin.player != null,
      mine: samePlayer(cabin.player, selfId),
      order: cabinOrder(cabin.order),
    }));
    const occupied = cabins.filter((cabin) => cabin.occupied);
    const free = cabins
      .filter((cabin) => !cabin.occupied && positive(cabin.crewId) && cabin.order.length &&
        cabins.filter(row => row.crewId === cabin.crewId).length === 1)
      .map((cabin) => ({ crewId: cabin.crewId, order: cabin.order }));
    rows.push({
      shipId,
      type: type.id,
      quality: type.quality,
      name: type.name,
      rank: type.rank,
      cabinsTotal: type.cabins || cabins.length,
      state,
      prepareLeft,
      prepareUntil,
      boardable,
      sailAt: sailing ? Number(ship.mvEndTime) : 0,
      leader: playerName(ship.leader),
      reward: assets(ship.reward?.asset ?? ship.reward),
      cabins: occupied,
      free,
      mine: Boolean(selfId)&&!(natural(ship.mvEndTime)&&ship.mvEndTime>0&&ship.mvEndTime<=now)&&(cabins.some((cabin)=>cabin.mine)||samePlayer(ship.leader,selfId)||ownRunIds.has(shipId)),
      mineCabins: cabins.filter((cabin) => cabin.mine),
    });
  }
  rows.sort((a, b) => b.rank - a.rank || a.shipId - b.shipId);
  return { period: Number(reply?.period) || 0, now, ships: rows };
}

function currentShipView(client, reply, selfId, config) {
  const view = guildShipView(reply, selfId, clock(client), config);
  observeMaterials(client,'guildShip',view.ships.flatMap(ship=>[...ship.cabins,...ship.free].flatMap(cabin=>cabin.order.map(row=>row.id))));
  observeMaterials(client,'guildShipRewards',view.ships.flatMap(ship=>ship.reward.map(row=>row.id)));
  const closed = closedResupply.get(client);
  if (closed?.period !== view.period) closedResupply.delete(client);
  else if (closed) for (const ship of view.ships) {
    if (closed.windows.get(ship.shipId) === ship.prepareUntil) {
      ship.boardable = false;
      ship.boardBlocked = '本轮备货已关闭，等待下一次备货';
    }
  }
  const blocker = guildShipActivityBlocker(client, view.period);
  if (blocker) {
    view.boardBlocked = blocker;
    for (const ship of view.ships) {
      ship.boardable = false;
      ship.boardBlocked = blocker;
    }
  }
  return view;
}

function resupplyClosed(client, view, ship, error) {
  const args = error.prompt?.args;
  if (!Array.isArray(args) || !args.some(arg => typeof arg === 'string' && arg.trim().toLowerCase() === 'not in resupply')) return false;
  let closed = closedResupply.get(client);
  if (closed?.period !== view.period) {
    closed = { period: view.period, windows: new Map() };
    closedResupply.set(client, closed);
  }
  closed.windows.set(ship.shipId, ship.prepareUntil);
  return true;
}

// 占舱前必须整舱货物已在背包：交货时机由服务端掌握，库存不足一律不上。
function cabinStocked(order, bag, blocked) {
  if (!order.length) return false;
  if (order.some((item) => blocked.has(item.id))) return false;
  return order.every((item) => (bag.get(item.id) ?? 0) >= item.num);
}

// 游戏内货币/物品以服务器 DisplayAsset.id 为准：实测为“水姆币”。
const JELLY_ID = '水姆币';

function shipEligible(ship, settings) {
  if (!ship.boardable || ship.mine || !ship.free.length) return false;
  const minimum = settings.perTypeJelly ? (ship.rank >= 3 ? settings.minRedJelly : ship.rank === 2 ? settings.minOrangeJelly : settings.minPurpleJelly) : settings.minJelly;
  if (!Number.isSafeInteger(minimum) || minimum < 0) return false;
  if (minimum > 0) {
    const jelly = ship.reward.find((item) => item.id === JELLY_ID)?.num ?? 0;
    if (jelly < minimum) return false;
  }
  if (settings.rewardIncludes?.length && !ship.reward.some((item) => settings.rewardIncludes.includes(item.id))) return false;
  return true;
}

function guildShipCandidates(view, settings) {
  const allowType = ship => settings.mode === 'big-only' ? ship.rank >= 2
    : settings.mode === 'small-medium' ? ship.rank <= 2 : true;
  const blocked = new Set(settings.blockedMaterials ?? []);
  return view.ships.filter(ship => allowType(ship) && shipEligible(ship, settings) &&
    (!settings.produceMissing || ship.quality !== 'RED' || redCabinOpen(ship)))
    .map(ship => ({ ship, cabins: ship.free.filter(cabin => cabin.order.length && cabin.order.every(item => !blocked.has(item.id))) }))
    .filter(entry => entry.cabins.length);
}

function cabinShortages(cabin, stock, totals) {
  return cabin.order.flatMap(({ id, num }) => {
    const available = stock.get(id) ?? 0;
    if (available >= num) return [];
    const reserved = totals ? '，预留 ' + Math.max(0, (totals.get(id) ?? 0) - available) : '';
    return [`${id} 缺 ${num - available}（需 ${num}，可用 ${available}${reserved}）`];
  });
}

function replenishmentQuote(cabin, stock, prices) {
  const missing = cabin.order.flatMap(({id,num}) => {
    const count = num - (stock.get(id) ?? 0);
    if (count <= 0) return [];
    const cost = count * prices.get(id);
    return [{id, count, diamonds:positive(cost) ? cost : null}];
  });
  if (!missing.length) return null;
  const total = missing.reduce((sum, row) => sum + row.diamonds, 0);
  return {missing, diamonds:missing.every(row=>row.diamonds!==null) && positive(total) ? total : null};
}

function materialPrices(config) {
  return new Map(table(config, 'ItemPriceCfg').filter(row=>positive(row.rubyPrice)).map(row=>[row.itemId,row.rubyPrice]));
}

const redCabinOpen = ship => !ship.mine && ship.boardable;
export const redShipSupplyEnabled = settings => Boolean(settings?.guildShip?.enabled &&
  settings.guildShip.autoCrew && settings.guildShip.produceMissing && settings.guildShip.mode !== 'small-medium');

// 同一份库存先满足周订单、货船和允许交付的居民单，未决材料等结算后再使用。
export function guildShipFreeStock(world, settings, ledger, player) {
  if (!world?.stockKnown || world.orderCheckError || !ledger) return null;
  const blocked = new Set(pendingBaseMaterialSpends(ledger, player).flatMap(([, row]) => row.details.materials ?? []));
  const reserved = new Map();
  const hold = (id, count) => reserved.set(id, (reserved.get(id) ?? 0) + count);
  for (const source of [world.weekOrder, world.cargoOrder]) for (const [id, count] of source ?? []) hold(id, count);
  const usage = ledger.snapshot();
  for (const order of world.orders ?? []) {
    if (!order.refreshTime && order.orderKey !== null && !residentFilter(order, world, settings, usage))
      for (const { id, num } of order.requirements) hold(id, num);
  }
  const stock = new Map([...world.stock].map(([id, n]) =>
    [id, blocked.has(id) ? 0 : Math.max(0, n - (reserved.get(id) ?? 0) - resourceReserve(settings, id))]));
  return { stock, blocked };
}

export function redShipSupplyDemand(reply, config, player, settings, world, ledger, now, { forSpeedUp = false } = {}) {
  const p = settings.guildShip, self = exactAutomationId(player?.playerId ?? player?.id);
  const guild = exactAutomationId(player?.guildId);
  const produce = redShipSupplyEnabled(settings);
  if (!(produce || forSpeedUp && p?.enabled && p.autoCrew && p.mode !== 'small-medium') || !self ||
      !guild || BigInt(guild) % 1000n === 0n || !moduleOpen(config, player, '联盟商船')) return null;
  if (!positive(reply?.period) || !Array.isArray(reply.ship) || !Array.isArray(reply.ownRun) ||
      new Set(reply.ship.map(ship => ship?.shipId)).size !== reply.ship.length ||
      Object.entries(ledger?.keyRecords({prefixes:['guild-ship:'],unconfirmedOnly:true}) ?? {})
        .some(([key, row]) => key.startsWith('guild-ship:') && !row.confirmed && !row.expired))
    return null;
  const balance = guildShipFreeStock(world, settings, ledger, player);
  const red = table(config, 'GuildShipCfg').filter(row => row.quality === 'RED');
  if (!balance || red.length !== 1) return null;
  const view = guildShipView(reply, self, now, config);
  if (view.ships.filter(ship => ship.mine).length >= guildShipBoardLimit(config, player)) return null;
  const blocked = new Set([...p.blockedMaterials, ...balance.blocked]);
  const ready = new Set(reply.ship.filter(ship => ship.state === 1 && exactAutomationId(ship.leader?.playerId ?? ship.leader?.id))
    .map(ship => ship.shipId));
  const choices = view.ships.filter(ship => ship.type === red[0].shipId &&
    ready.has(ship.shipId) && redCabinOpen(ship) && shipEligible(ship, p))
    .flatMap(ship => ship.free.filter(cabin => !ledger.hasKey(boardKey(view.period, ship.shipId, cabin.crewId)) &&
      cabin.order.every(item => !blocked.has(item.id))).map(cabin => ({ ship, cabin })));
  if (choices.some(({ cabin }) => cabinStocked(cabin.order, balance.stock, blocked))) return null;
  const selected = choices.sort((a,b) => a.ship.prepareLeft - b.ship.prepareLeft ||
    a.ship.shipId - b.ship.shipId || a.cabin.crewId - b.cabin.crewId)[0];
  // 交给工厂完整订单，实仓和在途数量由原需求计算统一扣除。
  return selected ? { source: 'guildShip', requirements: selected.cabin.order, protectStock: true,
    ...(!produce ? {speedUpOnly:true} : {}) } : null;
}

const BOARD_MODES = {
  'red-first': '红船优先，中小船灵活分配',
  'big-only': '只坐中大船，优先等红船',
  'always': '全程可兜底坐船',
  'small-medium': '只坐中小船',
};

// 个人同时乘坐上限：GuildShipParamCfg 当前赛季行的 shipNum，缺省 2。
export function guildShipBoardLimit(config, player) {
  const rows = table(config, 'GuildShipParamCfg');
  if (!rows.length) return 2;
  const season = seasonOf(player);
  const sorted = [...rows].sort((a, b) => Number(a.season) - Number(b.season));
  const row = [...sorted].reverse().find((item) => Number(item.season) <= season) ?? sorted[0];
  const num = Number(row.shipNum);
  return Number.isInteger(num) && num > 0 ? num : 2;
}

function lighterCabin(cabins) {
  let best = cabins[0];
  let requirements = new Map(best.order.map(({ id, num }) => [id, num]));
  for (const cabin of cabins.slice(1)) {
    // 每项材料的用量都不能增加，才允许替换原候选。
    if (cabin.order.some(({ id, num }) => num > (requirements.get(id) ?? 0))) continue;
    const next = new Map(cabin.order.map(({ id, num }) => [id, num]));
    if ([...requirements].some(([id, num]) => (next.get(id) ?? 0) < num)) {
      best = cabin;
      requirements = next;
    }
  }
  return best;
}

// 纯决策：乘坐数达上限不再上船（协议无退舱请求，单船占舱后无法退出）；模式约束船型；打分优先高档、更早开船、水姆币更多。
export function planGuildShipBoard(view, bagItems, settings, firstSeenAt = 0, limit = 2, nextWave = null) {
  const wait = (reason) => ({ kind: 'wait', reason });
  if (!settings.enabled || !settings.autoCrew) return wait('自动坐船未开启');
  const mineCount = view.ships.filter((ship) => ship.mine).length;
  if (mineCount >= limit) return wait('已乘坐 ' + mineCount + '/' + limit + '，占舱后无法退舱，等本船开走后再上');
  const bag = new Map(bagItems);
  const matching = guildShipCandidates(view, settings);
  const candidates = matching
    .map(({ ship, cabins }) => ({ ship, cabins: cabins.filter(cabin => !cabinShortages(cabin, bag).length) }))
    .filter((entry) => entry.cabins.length);
  if (!candidates.length) {
    if (matching.length) {
      const { ship, cabins } = matching[0];
      return wait(ship.name + ' ' + ship.shipId + ' · ' + cabins[0].crewId + ' 号舱 ' + cabinShortages(cabins[0], bag).join('、'));
    }
    if (view.ships.some(ship => ship.boardBlocked)) return wait('本轮备货已关闭，等待下一次备货');
    return wait('当前没有满足备货时段、坐船筛选且货物已备齐的空舱');
  }
  // 红船是否“在场”看可见船，不看我能否备齐：本波红船已刷出就不再空等。
  const redVisible = view.ships.some((ship) => ship.state !== '航行中' && ship.rank >= 3);
  const wantsRedFirst = settings.mode === 'red-first' || settings.mode === 'big-only';
  if (wantsRedFirst && !redVisible && settings.redShipWaitMinutes > 0) {
    const anchor = firstSeenAt || view.now;
    const deadline = anchor + settings.redShipWaitMinutes * 60;
    if (view.now < deadline) {
      return wait('本波暂无红船，为红船等待至 ' + new Date(deadline * 1000).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai' }) + ' 再兜底');
    }
  }
  const score = (entry) => {
    const jelly = entry.ship.reward.find((item) => item.id === JELLY_ID)?.num ?? 0;
    return entry.ship.rank * 1e9 + (entry.ship.prepareLeft > 0 ? Math.max(0, 9e5 - entry.ship.prepareLeft) : 9e5) + jelly;
  };
  const best = candidates.slice().sort((a, b) => score(b) - score(a))[0];
  if(settings.reserveRedSeat&&wantsRedFirst&&best.ship.rank<3){
    const deadline=nextWave?.at,buffer=settings.redArrivalBufferSeconds??30,window=(settings.redReserveBeforeMinutes??180)*60;
    if(!natural(buffer)||!natural(window))return wait('红船留位参数无效');
    // 未知到港的已乘船按仍占用，不能把时间经过或候选准备时间当作实际返航。
    if(!natural(deadline)||deadline<=view.now){if(limit-mineCount<=1)return wait('下一波时刻未确认，保留最后一个红船名额');}
    else if(deadline-view.now<=window){
      const stillHeld=view.ships.filter(ship=>ship.mine&&!(ship.state==='航行中'&&natural(ship.sailAt)&&ship.sailAt>view.now&&ship.sailAt+buffer<=deadline)).length;
      if(limit-stillHeld-1<1)return wait('按已乘船到港时间，下一波前仍需保留1个红船名额；不占满中小船');
    }
  }
  return { kind: 'board', ship: best.ship, cabin: lighterCabin(best.cabins), reason: best.ship.name + '（' + best.ship.state + '）' };
}

// 红船等待锚点：记录每个账号每波第一次出现可上候选船的时间，跨轮保留在进程内。
const firstSeen = new Map();
function firstSeenAt(accountKey, period, view, existsCandidate) {
  const key = accountKey + ':' + period;
  if (existsCandidate) {
    if (!firstSeen.has(key)) firstSeen.set(key, view.now);
    return firstSeen.get(key);
  }
  firstSeen.delete(key);
  return 0;
}

async function readShips(client) {
  return rewardData(await client.request('GuildShipRequest', {}, 'GuildShipResponse'));
}

async function readBag(client) {
  const bag = normalize(await client.request('AllItemRequest', {}, 'AllItemResponse'));
  if (!Array.isArray(bag?.items)) throw Error('商船备货库存未同步');
  const stock = new Map();
  for (const {itemId,num} of bag.items) {
    const total = (stock.get(itemId) ?? 0) + num;
    if (typeof itemId !== 'string' || !itemId || !natural(num) || !natural(total)) throw Error('商船备货库存数量未确认');
    stock.set(itemId,total);
  }
  return stock;
}

async function findMyCabin(client, selfId, shipId, crewId) {
  const reply = await readShips(client);
  for (const ship of [...(reply.ship ?? []), ...(reply.ownRun ?? [])]) {
    if (shipId != null && ship.shipId !== shipId) continue;
    for (const cabin of ship.cabin ?? []) {
      if ((crewId == null || cabin.crewId === crewId) && samePlayer(cabin.player, selfId)) return { ship, cabin };
    }
  }
  return null;
}

// 挂机执行入口：占舱做船员为主；应聘船长默认关闭且只对自己已乘坐的无船长船只应聘。
export async function runGuildShipAutomation(client, config, ctx) {
  const settings = ctx.settings ?? {};let waveDeadline=null, cabinDeadline=null;
  const selfId = exactAutomationId(ctx.player?.playerId ?? ctx.player?.id);
  const accountKey = selfId || 'unknown';
  const allowed = () => ctx.enabled() && Boolean(selfId) && exactAutomationId(ctx.player?.playerId??ctx.player?.id)===selfId && (!ctx.getSettings||ctx.getSettings()===settings);
  if (!allowed()) return waiting(ctx, '联盟商船自动坐船未开启');
  const beforeReadBlocker = guildShipActivityBlocker(client, null, { reconcile:true });
  if (beforeReadBlocker) {
    const now = clock(client), start = client.guildShipWindow?.startTime;
    ctx.reviewAt?.(start > now ? start : now + 180);
    return waiting(ctx, beforeReadBlocker);
  }

  const updates = watchGuildShipUpdates(client), initialRevision = updates.revision;
  const reply = await readShips(client);
  const periodBlocker = guildShipActivityBlocker(client, reply?.period, { reconcile:true });
  if (periodBlocker || !positive(reply?.period)) return waiting(ctx, periodBlocker || '商船列表期次未同步');
  const checkBeforeSend = (shipId, revision) => {
    const blocker = guildShipActivityBlocker(client, reply.period);
    if (blocker || !allowed() || waveDeadline !== null && clock(client) >= waveDeadline || cabinDeadline !== null && clock(client) >= cabinDeadline)
      throw Object.assign(new Error(blocker || '联盟商船设置、账号或备货时段已变化，未发送'), { notSent:true, released:true });
    if (shipSnapshotChanged(updates, shipId, revision, initialRevision))
      throw Object.assign(new Error(shipChangedReason), { notSent:true });
    return true;
  };
  const view = currentShipView(client, reply, selfId, config);
  const limit = guildShipBoardLimit(config, ctx.player),nextWave=nextGuildShipWave(config,ctx.player,view.now);waveDeadline=nextWave?.at??null;
  ctx.reviewAt?.(Math.min(view.now + (settings.checkEverySeconds ?? 60), waveDeadline ?? Infinity, ...view.ships
    .flatMap(ship => [ship.prepareUntil, ship.sailAt]).filter(time => time > view.now)));
  const mineShips = view.ships.filter((ship) => ship.mine);
  const mine = mineShips.find((ship) => ship.state !== '航行中');

  // 前次占舱结果未知时核对原船和舱位，兼容早期仅记录船号的账本。
  if (ctx.ledger) {
    for (const [key, record] of Object.entries(ctx.ledger.keyRecords({ prefixes:['guild-ship:'], unconfirmedOnly:true }))) {
      if (record.confirmed || !String(key).startsWith('guild-ship:')) continue;
      const detail = record.details ?? {};
      if (String(detail.scope ?? '').startsWith('board:')) {
        const aboard = detail.shipId != null && mineShips.some(ship => ship.shipId === Number(detail.shipId) &&
          (detail.crewId == null || ship.mineCabins.some(cabin => cabin.crewId === Number(detail.crewId))));
        if (aboard) {
          ctx.ledger.resolveKey(key, true);
          ctx.report({ label: ctx.label, ok: true, status: 'confirmed', reason: '已核对 ' + (detail.shipId ?? '') + ' 号船占舱结果' });
          return;
        }
      }
      if (detail.scope === 'leader:' + view.period && [...(reply.ship ?? []), ...(reply.ownRun ?? [])]
        .some(ship => Number(ship.shipId) === detail.shipId && samePlayer(ship.leader, selfId))) {
        ctx.ledger.resolveKey(key, true);
        ctx.report({ label:ctx.label, ok:true, status:'confirmed', reason:'已核对 ' + detail.shipId + ' 号船船长申请结果' });
        return;
      }
      if (detail.scope !== 'board:' + view.period && detail.scope !== 'leader:' + view.period) continue;
      return waiting(ctx, '前次占舱或船长申请结果待确认，等待游戏状态更新');
    }
  }
  const settlementBlocker = guildShipActivityBlocker(client, view.period);
  if (settlementBlocker) return waiting(ctx, settlementBlocker);

  if (mine && settings.autoSeekLeader && !mine.leader) {
      const key = 'guild-ship:leader:' + digest([view.period, mine.shipId]);
      if (ctx.ledger?.hasKey(key)) return waiting(ctx, '本船船长应聘已处理');
      const ticket = ctx.ledger?.reserve({}, {}, {}, { uniqueKey: key, details: { scope: 'leader:' + view.period, shipId: mine.shipId } });
      if (!allowed()) { ctx.ledger?.cancel(ticket); return; }
      try {
        await client.sendWatch('GuildShipSeekRequest', { shipId: mine.shipId }, {
          beforeSend: () => checkBeforeSend(mine.shipId, initialRevision),
        });
        const after = await readShips(client);
        const ship = [...(after.ship ?? []), ...(after.ownRun ?? [])].find((row) => Number(row.shipId) === mine.shipId);
        if (!ship?.leader || !samePlayer(ship.leader, selfId)) throw new Error('服务器尚未确认船长身份');
        ctx.ledger?.confirm(ticket);
        ctx.report({ label: ctx.label, ok: true, status: 'confirmed', reason: mine.name + ' 已应聘船长，备货倒计时开始' });
        return;
      } catch (error) {
        if (error.prompt||error.notSent) ctx.ledger?.cancel(ticket);
        else ctx.report({ label: ctx.label, ok: false, status: 'unknown', error: '应聘船长结果未知：' + error.message });
        if (error.notSent && shipSnapshotChanged(updates, mine.shipId, initialRevision)) return waiting(ctx, shipChangedReason);
        return;
      }
    }

  const bag = ctx.readBoardStock ? await ctx.readBoardStock() : await readBag(client);
  if (!bag) return waiting(ctx, '订单预留或库存未同步，等待确认后再上船');
  const existsCandidate = view.ships.some((ship) => ship.boardable && !ship.mine && ship.free.length);
  const anchor = firstSeenAt(accountKey, view.period, view, existsCandidate);
  const redWaitEnds = anchor + settings.redShipWaitMinutes * 60;
  if (existsCandidate && redWaitEnds > view.now && ['red-first','big-only'].includes(settings.mode)) ctx.reviewAt?.(redWaitEnds);
  const plan = planGuildShipBoard(view, bag, settings, anchor, limit,nextWave);
  if (plan.kind === 'wait') return waiting(ctx, plan.reason);

  const key = boardKey(view.period, plan.ship.shipId, plan.cabin.crewId);
  if (ctx.ledger?.hasKey(key)) return waiting(ctx, '该舱位已处理过，等待下一波');
  const orderText = plan.cabin.order.map((item) => item.id + '×' + item.num).join('、');
  const ticket = ctx.ledger?.reserve({}, {}, {}, {
    uniqueKey: key,
    details: { scope: 'board:' + view.period, shipId: plan.ship.shipId, crewId: plan.cabin.crewId, order: plan.cabin.order },
  });
  const abort = (reason) => { if (ticket && !ticket.released) ctx.ledger.cancel(ticket); return waiting(ctx, reason); };
  if (!allowed()) return abort('开关已关闭');

  let boardStarted = false, boardReturned = false;
  let freshView, freshShip;
  const freshRevision = updates.revision;
  const beforeSend = () => checkBeforeSend(plan.ship.shipId, freshRevision);
  try {
    // 发送前复查：舱位仍空闲且订单一致，避免占用别人刚抢的舱。
    const fresh = await readShips(client);
    const freshBlocker = guildShipActivityBlocker(client, fresh?.period);
    if (freshBlocker) return abort(freshBlocker);
    freshView = currentShipView(client, fresh, selfId, config);
    freshShip = freshView.ships.find((ship) => ship.shipId === plan.ship.shipId);
    const freshCabin = freshShip?.free.find((cabin) => cabin.crewId === plan.cabin.crewId);
    if (!freshCabin || freshView.period !== view.period || JSON.stringify(freshCabin.order) !== JSON.stringify(plan.cabin.order)) {
      return abort('舱位已被占用或订单已变化，下一轮重新选择');
    }
    if (!freshShip.boardable || freshShip.mine || freshView.ships.filter(ship => ship.mine).length >= limit)
      return abort('船舶已离开备货期或乘坐状态已更新，等待重新选择');
    cabinDeadline = freshShip.prepareUntil;
    if (ctx.readBoardStock) {
      const stock = await ctx.readBoardStock();
      if (!stock || !cabinStocked(freshCabin.order, new Map(stock), new Set(settings.blockedMaterials)))
        return abort('船况或订单预留已变化，等待重新核对');
    }
    beforeSend();
    boardStarted = true;
    await client.sendWatch('GuildShipOrderRequest', { shipId: plan.ship.shipId, crewId: plan.cabin.crewId },{beforeSend});
    boardReturned = true;
    const aboard = await findMyCabin(client, selfId, plan.ship.shipId, plan.cabin.crewId);
    if (!aboard || Number(aboard.ship.shipId) !== plan.ship.shipId) throw new Error('服务器尚未确认占舱');
    ctx.ledger?.confirm(ticket);
    ctx.report({
      label: ctx.label, ok: true, status: 'confirmed',
      reason: '已上 ' + plan.ship.name + ' ' + plan.cabin.crewId + ' 号舱，需备货：' + orderText,
    });
  } catch (error) {
    if (!boardStarted || !boardReturned && error.notSent) return abort(shipSnapshotChanged(updates, plan.ship.shipId, freshRevision, initialRevision)
      ? shipChangedReason : '占舱未发送，' + error.message);
    if (!boardReturned && error.prompt) {
      if (resupplyClosed(client, freshView, freshShip, error)) return abort('船舶已结束备货，等待下一次备货');
      ctx.ledger?.cancel(ticket);
      ctx.report({ label: ctx.label, ok: false, status: 'rejected', error: '占舱被拒绝：' + error.message });
      return;
    }
    ctx.report({ label: ctx.label, ok: false, status: 'unknown', error: '占舱结果未知，保留记录待核实：' + error.message });
  }
}

export async function readGuildShipPreview(client, config, player, settings, ledger, { readBoardStock } = {}) {
 const blocker=guildShipActivityBlocker(client,null,{reconcile:true});
 if(blocker)return {view:guildShipView(null,null,clock(client),config),actions:[],notes:[blocker]};
 const p=settings.guildShip,selfId=exactAutomationId(player?.playerId??player?.id),reply=await readShips(client),view=currentShipView(client,reply,selfId,config);
 const periodBlocker=guildShipActivityBlocker(client,reply?.period);
 if(periodBlocker||!positive(reply?.period))return {view,actions:[],notes:[periodBlocker||'商船列表期次未同步']};
 const totalStock = readBoardStock ? null : new Map(await readBag(client));
 const { available, total } = readBoardStock ? await readBoardStock() ?? {} : { available: totalStock, total: totalStock };
 const matching = guildShipCandidates(view, p);
 const prices = materialPrices(config);
 let ready = 0;
 const notes = [];
 for (const ship of view.ships) {
  const candidate = matching.find(item => item.ship.shipId === ship.shipId);
  if (candidate && available) {
   for (const cabin of candidate.cabins) {
    const shortages = cabinShortages(cabin, available, total);
    if (!shortages.length) ready++;
    const quote = shortages.length ? replenishmentQuote(cabin, available, prices) : null;
    notes.push(`${ship.name} ${ship.shipId} · ${cabin.crewId} 号舱：${shortages.join('、') || '材料齐全'}` +
      (quote ? ' · ' + (quote.diamonds === null ? '部分材料无补购参考价' : '补购参考 ' + quote.diamonds + ' 钻') : ''));
   }
   continue;
  }
  const minimum = p.perTypeJelly ? (ship.rank >= 3 ? p.minRedJelly : ship.rank === 2 ? p.minOrangeJelly : p.minPurpleJelly) : p.minJelly;
  const reason = candidate ? '库存预留等待同步' : ship.mine ? '本人已在船上' : !ship.boardable ? (ship.boardBlocked || '等待备货开放')
    : (p.mode === 'small-medium' && ship.rank > 2 || p.mode === 'big-only' && ship.rank < 2) ? '船型不符合坐船模式'
    : (ship.reward.find(row => row.id === JELLY_ID)?.num ?? 0) < minimum ? '水姆币低于本船型门槛 ' + minimum
    : p.rewardIncludes.length && !ship.reward.some(row => p.rewardIncludes.includes(row.id)) ? '奖励不在所选物品名单'
    : !ship.free.length ? '没有订单已知的空舱' : '空舱订单包含禁用材料';
  notes.push(ship.name + ' ' + ship.shipId + '：' + reason);
 }
 const limit = guildShipBoardLimit(config, player), anchor=firstSeen.get((selfId||'unknown')+':'+view.period)||0;
 const planned = available ? planGuildShipBoard(view, available, p, anchor, limit, nextGuildShipWave(config, player, view.now))
   : { kind: 'wait', reason: '订单预留或库存未同步，等待确认后再上船' };
 const pending=Object.entries(ledger.keyRecords({prefixes:['guild-ship:'],unconfirmedOnly:true})).some(([key,r])=>key.startsWith('guild-ship:')&&!r.confirmed);if(pending)notes.push('前次占舱或船长申请结果待核实，预览不核销记录');
 if(planned.kind==='wait')notes.unshift(planned.reason);
 notes.unshift('规则候选 ' + matching.reduce((sum,item)=>sum+item.cabins.length,0) + ' 个 · 材料齐全 ' + (available ? ready + ' 个' : '待同步'));
 if(p.reserveRedSeat)notes.push('红船留位只用本人已乘船实际到港时刻与下一波配置；未知到港按仍占用，新候选不估航程。');
 return{view,actions:!pending&&planned.kind==='board'?[{kind:'guildShipBoard',label:'占用'+planned.ship.name+' '+planned.cabin.crewId+'号舱',costs:planned.cabin.order}]:[],notes};
}

// 手动占舱：与自动流程共用同一套防重与核实；不套用坐船模式与筛选，由用户自己选舱。
export async function boardGuildShipCabin(client, config, player, { shipId, crewId, ledger, enabled }) {
  const selfId = exactAutomationId(player?.playerId ?? player?.id);
  if (!selfId) throw new Error('角色身份未同步，请刷新后再试');
  if (!enabled()) throw new Error('账号状态已变化，请刷新后再试');
  const blocker = guildShipActivityBlocker(client);
  if (blocker) throw new Error(blocker);
  const updates = watchGuildShipUpdates(client), revision = updates.revision;
  const reply = await readShips(client);
  const periodBlocker = guildShipActivityBlocker(client, reply?.period);
  if (periodBlocker) throw new Error(periodBlocker);
  const view = currentShipView(client, reply, selfId, config);
  const limit = guildShipBoardLimit(config, player);
  const mineCount = view.ships.filter((ship) => ship.mine).length;
  if (mineCount >= limit) throw new Error('已乘坐 ' + mineCount + '/' + limit + '，等本船开走后再上下一班');
  const ship = view.ships.find((row) => row.shipId === Number(shipId));
  if (!ship) throw new Error('没有找到这艘船，请刷新商船列表');
  if (ship.mine) throw new Error('本人已在该船上');
  if (!ship.boardable) throw new Error(ship.boardBlocked || '该船当前不在可占舱的备货时段');
  const cabin = ship.free.find((row) => row.crewId === Number(crewId));
  if (!cabin) throw new Error('该舱位已被占用或订单未开放');
  const key = boardKey(view.period, ship.shipId, cabin.crewId);
  if (ledger?.hasKey(key)) throw new Error('该舱位已处理过，请刷新查看');
  const ticket = ledger?.reserve({}, {}, {}, { uniqueKey: key, details: { scope: 'board:' + view.period, shipId: ship.shipId, crewId: cabin.crewId, order: cabin.order } });
  if (!enabled()) { ledger?.cancel(ticket); throw new Error('账号状态已变化，请刷新后再试'); }
  let sent = false;
  try {
    await client.sendWatch('GuildShipOrderRequest', { shipId: ship.shipId, crewId: cabin.crewId },
      { beforeSend: () => enabled() && !shipSnapshotChanged(updates, ship.shipId, revision)
        && !guildShipActivityBlocker(client, view.period) && clock(client) < ship.prepareUntil });
    sent = true;
    const aboard = await findMyCabin(client, selfId, ship.shipId, cabin.crewId);
    if (!aboard || Number(aboard.ship.shipId) !== ship.shipId) throw new Error('服务器尚未确认占舱');
    ledger?.confirm(ticket);
    return { label: '已上 ' + ship.name + ' ' + cabin.crewId + ' 号舱', order: cabin.order };
  } catch (error) {
    if (!sent && error.notSent) {
      ledger?.cancel(ticket);
      throw new Error(shipSnapshotChanged(updates, ship.shipId, revision) ? shipChangedReason : '占舱未发送，备货时段或账号状态已变化');
    }
    if (!sent && error.prompt) {
      ledger?.cancel(ticket);
      if (resupplyClosed(client, view, ship, error)) throw new Error('船舶已结束备货，等待下一次备货');
      throw new Error('占舱被拒绝：' + error.message);
    }
    throw new Error('占舱结果未知，已保留记录待下次核实：' + error.message);
  }
}

// 下一波刷新时刻：GuildShipParamCfg 按赛季给每日出波时刻与每波时长（分钟），取不早于现在的下一个整点槽。
export function nextGuildShipWave(config, player, now) {
  const rows = table(config, 'GuildShipParamCfg');
  if (!rows.length) return null;
  const season = seasonOf(player);
  const sorted = [...rows].sort((a, b) => Number(a.season) - Number(b.season));
  const row = [...sorted].reverse().find((item) => Number(item.season) <= season) ?? sorted[0];
  const hours = (row.time ?? []).map(Number).filter((hour) => Number.isInteger(hour) && hour >= 0 && hour < 24);
  const duration = Math.max(0, Number(row.duration) || 0) * 60;
  if (!hours.length) return null;
  const dayStart = Math.floor((now + 28800) / 86400) * 86400 - 28800;
  let best = null;
  for (const offset of [0, 86400]) {
    for (const hour of hours) {
      const start = dayStart + offset + hour * 3600;
      if (start > now && (best === null || start < best)) best = start;
    }
  }
  return best === null ? null : { at: best, slotEnd: best + duration };
}

// 控制台只读快照：船况 + 背包（用于展示缺什么货）+ 波次汇总。
// 上船进度 = 本人乘坐船数 / 个人同时乘坐上限（GuildShipParamCfg.shipNum）。
export async function guildShipSnapshot(client, config, player, { selfId = null } = {}) {
  const self = selfId ?? exactAutomationId(player?.playerId ?? player?.id);
  const reply = await readShips(client);
  const view = currentShipView(client, reply, self, config);
  const bag = view.ships.length ? await readBag(client) : new Map(), prices = materialPrices(config);
  const level = moduleUnlockLevel(config, '联盟商船');
  const unlocked = natural(level) && natural(player?.level) ? player.level >= level : null;
  return {
    ...view,
    ships:view.ships.map(ship=>({ ...ship, free:ship.free.map(cabin=>({ ...cabin,
      replenishment:ship.boardable ? replenishmentQuote(cabin, bag, prices) : null })) })),
    activityStatus: guildShipDirectory(client, view.now, unlocked, reply).status,
    bag: Object.fromEntries(bag),
    boarded: view.ships.filter((ship) => ship.mine).length,
    boardLimit: guildShipBoardLimit(config, player),
    nextWave: nextGuildShipWave(config, player, view.now),
  };
}
