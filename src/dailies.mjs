// 日常任务的自动完成：每个任务一个驱动，先只读探测前置条件，再给出可执行的动作。
import { limitOrUnlimited } from './configured-limits.mjs';
//
// 只有客户端确实会发的请求才会被排进计划（request/body 与客户端调用点一致），
// 服务端是否计数以 SCDailyTaskUpdate 推送和完成后的 DailyTaskInfoRequest 为准。
//
// 有些任务天生无法协议完成：需要联盟身份、限时时段（20-21 点城战）、地图上得有野怪，
// 或者功能还没开放。这些驱动只报告原因，不会硬发请求。
//
// 除了任务本身，DailyTaskInfoResponse 还带着两样「领了才算完」的东西：
// - dailyTask[].rewardClaimed：任务达标后要点一下 DrawDailyTaskRewardRequest 才拿到奖励，
//   而奖励里带活跃度，所以顺序必须是「先跑任务 → 再领任务奖励 → 最后领活跃宝箱」。
// - dailyRewardClaimed / weeklyRewardClaimed：活跃度宝箱，各 5 档，领的是
//   DrawDailyRewardRequest / DrawWeeklyRewardRequest（都是 index 数组）。
//   两张表、两套门槛：DailyActivityRewardCfg 20/40/60/80/100，
//   WeeklyActivityRewardCfg 120/240/360/480/600。

import { displayMaterial } from './config.mjs';
import { normalize } from './worlds.mjs';
import { readRoundSnapshot } from './automation-round-snapshots.mjs';
import { FREE_DAILY_PACK_ID } from './actions.mjs';
import { AutomationSkip, automationWireId, exactAutomationId } from './automation-policy.mjs';
import { beijingDay } from './automation-settings.mjs';
import { afkClaimAt } from './afk-progression.mjs';

export const TASK_TITLES = {
  1001: '登录游戏',
  1002: '招募英雄',
  1003: '主线战斗',
  1004: '领取挂机收益',
  1005: '竞技场战斗',
  1006: '点金次数',
  1007: '折扣商店购买',
  1008: '累计贸易次数',
  1009: '累计试炼挑战',
  1010: '累计击败海盗',
  1011: '累计联盟情报',
  1012: '累计联盟订单',
  1013: '累计联盟互助',
  1014: '累计请求帮助',
  1015: '城战获得功勋',
  1016: '博物馆探险',
  1017: '参与积分赛',
};

const RECRUIT_ITEM = '抽卡券';
const RUBY = 4;
const RESOURCE_RUBY = '钻石';
export const ARENA_REWARD_LIMIT = 10;
const arenaDay = client => beijingDay(Date.now() + (client.serverClockOffsetMs || 0));
const arenaRewardKey = ({ roleId, day, used }) => 'arena-reward:' + roleId + ':' + day + ':' + used;
const arenaOptions = settings => ({
  mode: settings?.dailies?.arenaMode ?? 'daily',
  fastClimb: settings?.dailies?.arenaFastClimb === true,
  target: settings?.dailies?.arenaTarget ?? 'weakest',
  maxPowerPercent: settings?.dailies?.arenaMaxPowerPercent ?? 0,
  keepTickets: settings?.dailies?.arenaKeepTickets ?? 0,
  dailyLimit: limitOrUnlimited(settings?.dailies?.arenaDailyLimit ?? -1),
  sweepLimit: settings?.dailies?.arenaSweepLower ? limitOrUnlimited(settings.dailies.arenaSweepLimit) : 0,
});

export function describeDailyTask(task, config) {
  const row = (config?.tables?.DailyTaskCfg?.data ?? []).find((r) => r.taskId === task.id);
  return { ...task, title: TASK_TITLES[task.id] ?? row?.type ?? String(task.id), desc: row?.desc ?? '' };
}

// ---- 活跃度宝箱 ---------------------------------------------------------------

// 日和周是两张不同的表，门槛差很远：日 20/40/60/80/100，周 120/240/360/480/600。
// 客户端也是分开取的（allDailyActiveRewardCfg / allWeeklyActiveRewardCfg），
// 所以判「哪几档可领」必须按 kind 选表——混用会把 85 周活跃算成能领 4 档，发出去被服务端拒。
export const CHEST_TABLE = { daily: 'DailyActivityRewardCfg', weekly: 'WeeklyActivityRewardCfg' };

// 哪几档现在能领：活跃度够了、而且服务端没记在已领列表里。
// 四个季节的门槛与档位号完全一样（只有第 5 档的奖励不同），所以领哪几档不用挑季节；
// 只有要显示「第 5 档给什么」时才需要知道季节，那一步交给界面，不在这里猜。
export function chestTiers(config, { kind = 'daily', activity = 0, claimed = [], season = null } = {}) {
  const rows = config?.tables?.[CHEST_TABLE[kind] ?? CHEST_TABLE.daily]?.data ?? [];
  const use = season == null ? rows : rows.filter((row) => row.season === season);
  const taken = new Set(claimed ?? []);
  const byId = new Map();
  for (const row of use) {
    if (taken.has(row.id) || Number(activity) < Number(row.activity)) continue;
    if (!byId.has(row.id)) byId.set(row.id, { id: row.id, activity: row.activity, reward: row.reward });
  }
  return [...byId.values()].sort((a, b) => a.activity - b.activity);
}

// 从一次 DailyTaskInfoResponse 算出要发的两个请求。两个都没有可领档位时返回空动作表。
export function planChests(daily, config) {
  const day = { activity: daily?.dailyActivity ?? 0, claimed: daily?.dailyRewardClaimed ?? [] };
  const week = { activity: daily?.weeklyActivity ?? 0, claimed: daily?.weeklyRewardClaimed ?? [] };
  const dailyTiers = chestTiers(config, { ...day, kind: 'daily' });
  const weeklyTiers = chestTiers(config, { ...week, kind: 'weekly' });
  const actions = [];
  if (dailyTiers.length > 0) {
    actions.push({
      request: 'DrawDailyRewardRequest',
      body: { index: dailyTiers.map((tier) => tier.id) },
      response: null,
      cost: '无',
      note: `领日常活跃宝箱 第 ${dailyTiers.map((tier) => tier.id).join('/')} 档（活跃度 ${day.activity}）`,
    });
  }
  if (weeklyTiers.length > 0) {
    actions.push({
      request: 'DrawWeeklyRewardRequest',
      body: { index: weeklyTiers.map((tier) => tier.id) },
      response: null,
      cost: '无',
      note: `领周活跃宝箱 第 ${weeklyTiers.map((tier) => tier.id).join('/')} 档（活跃度 ${week.activity}）`,
    });
  }
  return {
    daily: { ...day, tiers: dailyTiers, nextAt: nextThreshold(config, 'daily', day) },
    weekly: { ...week, tiers: weeklyTiers, nextAt: nextThreshold(config, 'weekly', week) },
    actions,
  };
}

// 下一档的门槛，界面上用来解释「为什么现在没得领」。
function nextThreshold(config, kind, { activity = 0, claimed = [] }) {
  const rows = config?.tables?.[CHEST_TABLE[kind] ?? CHEST_TABLE.daily]?.data ?? [];
  return rows
    .filter((row) => !claimed.includes(row.id) && Number(row.activity) > Number(activity))
    .reduce((min, row) => (min == null || row.activity < min ? row.activity : min), null);
}

// ---- 每日精选的免费礼包 -------------------------------------------------------

// 「每日精选」面板每天有一档免费赠礼，领走的是 GotFreeDailyPackRequest{packId:"赠礼"}。
// packId 是客户端硬编码的字符串，服务端状态在 DailyGiftPackResponse.drawnPack 里；
// resetTime 是次日 0 点，所以这是真正的「日奖励」，和活跃度宝箱是两回事。
//
// 面板里另外三个（礼包1/2/3）要走充值，"合并礼包" 要先买过前三个才可领，都不在本工具范围内。
export function planDailyGift(response) {
  const drawn = response?.drawnPack ?? [];
  const available = !drawn.includes(FREE_DAILY_PACK_ID);
  return {
    drawn,
    freeAvailable: available,
    resetTime: response?.resetTime ?? null,
    actions: available
      ? [{
        request: 'GotFreeDailyPackRequest',
        body: { packId: FREE_DAILY_PACK_ID },
        response: null,
        cost: '无',
        note: '领每日精选的免费赠礼',
      }]
      : [],
  };
}

// 每个驱动声明它要的只读前置请求，框架统一批量取一遍。
export function recruitmentWait(water) {
  if (!water) return '暂未读取到海面建筑状态，稍后再检查广播站';
  const station = water.building?.find(row => row.buildingId === '1广播站');
  if (station?.level > 0) return null;
  if (station?.buildStartTime > 0 || station?.buildFinishTime > 0) return '广播站正在建造，等待竣工';
  return '广播站尚未建造，建成后再招募';
}

export const DAILY_DRIVERS = {
  1002: {
    id: 1002,
    title: '招募英雄',
    probes: [['OnWaterRequest', {}], ['RecruitInfoRequest', {}, probe => !recruitmentWait(probe('OnWaterRequest'))]],
    evaluate({ task, probe, items, now, config }) {
      const remaining = Math.max(0, task.targetProgress - task.progress);
      if (remaining === 0) return { status: 'done' };
      const reason = recruitmentWait(probe('OnWaterRequest'));
      if (reason) return { status: 'waiting', reason };
      const info = probe('RecruitInfoRequest')?.hero;
      const actions = [];
      // RecruitWay: 1=免费 2=单抽 3=十连 4=五十连 5=高级；单抽花 1 张抽卡券。
      if (info && info.freeEndTimeSeconds <= now) {
        actions.push({ request: 'RecruitStartRequest', body: { way: 1 }, response: 'RecruitStartResponse', cost: '免费次数', note: '英雄免费招募' });
      }
      const ticketName = displayMaterial(config, RECRUIT_ITEM);
      const tickets = items.get(RECRUIT_ITEM) ?? 0;
      const singles = Math.min(remaining - actions.length, tickets);
      for (let i = 0; i < singles; i += 1) {
        actions.push({ request: 'RecruitStartRequest', body: { way: 2 }, response: 'RecruitStartResponse', cost: `${ticketName} x1`, note: '单抽' });
      }
      if (actions.length === 0) {
        return { status: 'blocked', reason: `免费次数未好，且没有${ticketName}（需要 ${remaining} 次）` };
      }
      if (actions.length < remaining) {
        return { status: 'partial', reason: `只有 ${actions.length}/${remaining} 次可做`, actions };
      }
      return { status: 'ready', actions };
    },
  },

  1003: {
    id: 1003,
    title: '主线战斗',
    probes: [],
    evaluate({ task }) {
      if (task.progress >= task.targetProgress) return { status: 'done' };
      return { status: 'waiting', reason: '在「挑战」可手动推关，也可在「配置 → 日常 → 日常行动 → 主线推关」设置' };
    },
  },

  1004: {
    id: 1004,
    title: '领取挂机收益',
    probes: [['AfkInfoRequest', {}]],
    evaluate({ task, probe, now, settings }) {
      if (task.progress >= task.targetProgress) return { status: 'done' };
      const afk = probe('AfkInfoRequest')?.afkInfo;
      if (!afk) return { status: 'blocked', reason: '没有挂机信息' };
      const claimAt = afkClaimAt(afk,settings?.afk?.claimIntervalHours);
      if (!claimAt || claimAt > now) {
        return { status: 'waiting', reason: claimAt ? `距离本段可领取还有 ${Math.ceil(claimAt - now)} 秒` : '挂机时间待同步' };
      }
      return { status: 'ready', actions: [{ request: 'DrawAfkRewardRequest', body: {}, response: 'DrawAfkRewardResponse', cost: '无', note: '领取挂机本段收益' }] };
    },
  },

  1005: {
    id: 1005,
    title: '竞技场战斗',
    probes: [['ArenaInfoRequest', {}]],
    evaluate({ task, probe, arenaTickets, arenaReward, arenaBudget, arenaUsage, arenaLedger, arenaClimb, now, player, settings }) {
      const options=arenaOptions(settings),tracked=arenaBudget??arenaUsage;
      const arena = probe('ArenaInfoRequest');
      const climbUntil = arenaClimb ? arena?.bonusEndTime : null;
      if (arenaClimb && (!Number.isSafeInteger(climbUntil) || climbUntil <= 0))
        return { status:'waiting', reason:'赛季冲榜截止时间待同步' };
      if (arenaClimb && now >= climbUntil) return { status:'waiting', reason:'赛季冲榜时段已结束' };
      const sweepRecords=!arenaClimb&&tracked&&arenaLedger?.keyRecords ? Object.values(arenaLedger.keyRecords({ kinds:['arenaSweep'] })).filter(row=>
        row.details?.kind==='arenaSweep'&&row.details.roleId===tracked.roleId&&row.details.day===tracked.day) : null;
      const sweepUsed=sweepRecords?.length??Infinity;
      const canSweep=sweepUsed<options.sweepLimit&&!!tracked?.roleId&&Number.isSafeInteger(tracked.used);
      let challengeBlock=!arenaReward&&task.progress>=task.targetProgress?'今日任务所需场次已完成':'';
      if (arenaBudget) {
        const { used, roleId, limit } = arenaBudget;
        if (limit === 0) {
          challengeBlock='每日挑战上限为 0，已暂停自动挑战';
          if(!canSweep)return{status:'done',reason:challengeBlock};
        }
        if (used === null || !roleId) return { status: 'blocked', reason: '今日竞技场挑战次数未确认' };
        const challengeUsed=arenaReward?used:Math.max(0,used-(sweepRecords?.filter(row=>row.confirmed).length??0));
        if (!challengeBlock&&challengeUsed>=limit) challengeBlock=!arenaClimb&&arenaReward&&limit===ARENA_REWARD_LIMIT
          ? '今日奖励挑战次数已打满' : '已达到今日竞技场挑战上限（'+challengeUsed+'/'+limit+'）';
        if (!arenaLedger) return { status: 'blocked', reason: '竞技场挑战记录不可用' };
      }
      if(challengeBlock&&!canSweep)return{status:'done',reason:challengeBlock};
      if (tracked?.roleId && tracked.used !== null && arenaLedger?.hasKey(arenaRewardKey(tracked)))
        return { status: 'waiting', reason: '等待游戏更新上次挑战次数' };
      if (!Number.isSafeInteger(arenaTickets) || arenaTickets < 0) return { status: 'blocked', reason: '挑战券数量未确认' };
      if (arenaTickets === 0) return { status: 'waiting', reason: '竞技场挑战券不足' };
      if (arenaTickets <= options.keepTickets) return { status: 'waiting', reason: '竞技场挑战券已达保留量 ' + options.keepTickets + ' 张' };
      const ownId = exactAutomationId(arena?.myself?.id), rank = arena?.myself?.rankNo;
      if (!ownId || arenaClimb && player && ownId !== exactAutomationId(player.playerId) ||
          !Number.isSafeInteger(rank) || rank < 1 || !Array.isArray(arena.challenges)) {
        return { status: 'blocked', reason: '竞技场排名或对手未确认' };
      }
      const ranked = new Map();
      for (const row of [...(arena.top3 ?? []), ...arena.challenges, arena.myself]) {
        const id = exactAutomationId(row.id);
        if (id && Number.isSafeInteger(row.rankNo) && row.rankNo > 0) ranked.set(id, row);
      }
      // 对照游戏面板的正常挑战范围。较低排名走扫荡，不能替代挑战战报。
      let candidates = [...ranked.entries()].sort(([,a], [,b]) => a.rankNo - b.rankNo)
        .filter(([id,row], index) => id !== ownId && row.rankNo <= rank && (rank <= 10 || index >= 3))
        .map(([,row]) => ({ row, power: exactAutomationId(row.power) }));
      if (arenaClimb) candidates = candidates.filter(({ row }) => row.rankNo < rank);
      let wait = arenaClimb ? '暂无可提升排名的对手' : '当前没有可正常挑战的对手';
      if(challengeBlock)candidates=[];
      if (options.maxPowerPercent > 0 && candidates.length) {
        const ownPower = exactAutomationId(arena.myself.power);
        if (!ownPower) return { status: 'waiting', reason: '己方竞技场战力待同步' };
        const limit = BigInt(ownPower) * BigInt(options.maxPowerPercent) / 100n;
        candidates = candidates.filter(({power}) => power && BigInt(power) <= limit);
        if (!candidates.length) wait='没有对手符合战力上限 '+limit.toLocaleString('zh-CN');
      }
      if(!candidates.length&&canSweep) {
        const lower=arena.challenges.filter(row=>exactAutomationId(row.id)&&exactAutomationId(row.id)!==ownId&&
          Number.isSafeInteger(row.rankNo)&&row.rankNo>rank);
        const target=lower.find(row=>lower.filter(other=>other.rankNo===row.rankNo).length===1);
        if(target)return{status:'ready',actions:[{request:'ArenaSweepRequest',response:null,
          body:{rank:target.rankNo,challengeId:automationWireId(target.id)},cost:'竞技场次数',costs:[{id:'ARENA_POINT',num:1}],
          note:'扫荡排名第 '+target.rankNo+' 位 · 今日 '+sweepUsed+'/'+options.sweepLimit,
          arenaBudget:tracked,...(arenaReward?{arenaReward}:{})}]};
        wait='没有已核对的低排名扫荡目标';
      }
      if(!candidates.length)return{status:'waiting',reason:wait};
      if (!arenaClimb && options.target === 'weakest') candidates.sort((a, b) => {
        if (a.power === b.power) return 0;
        if (!a.power || !b.power) return a.power ? -1 : 1;
        return BigInt(a.power) < BigInt(b.power) ? -1 : 1;
      });
      const { row:target, power } = candidates[0];
      // 胜负可能改变排名和对手列表，下一轮重新读取。
      return { status: 'ready', actions: [{
        request: 'ArenaChallengeRequest',
        body: { rank: target.rankNo, challengeId: automationWireId(target.id) },
        response: 'ArenaChallengeResponse',
        cost: '竞技场次数',
        costs: [{ id: 'ARENA_POINT', num: 1 }],
        note: `${arenaClimb ? '冲榜挑战' : '挑战'}第 ${target.rankNo} 位` + (power ? ' · 战力 ' + BigInt(power).toLocaleString('zh-CN') : ''),
        ...(arenaClimb ? { arenaClimbUntil:climbUntil } : {}),
        ...(arenaReward ? { arenaReward } : {}),
        ...(arenaBudget ? { arenaBudget } : {}),
      }] };
    },
  },

  1006: {
    id: 1006,
    title: '点金次数',
    probes: [['ClickGoldInfoRequest', {}]],
    evaluate({ task, probe, config, ruby, settings }) {
      if (task.progress >= task.targetProgress) return { status: 'done' };
      const info = probe('ClickGoldInfoRequest')?.info;
      if (!info) return { status: 'blocked', reason: '拿不到点金信息' };
      const param = (name) => (config?.tables?.OfflineParamCfg?.data ?? []).find((row) => row.paramName === name)?.paramValue ?? 0;
      let remaining = task.targetProgress - task.progress;
      // 免费次数上限来自 OfflineParamCfg.免费点金次数，付费单价来自 点金价格（单位钻石）。
      const freeLeft = Math.max(0, param('免费点金次数') - (info.freeTimes ?? 0));
      if (freeLeft > 0) {
        // 免费点金客户端永远是 times:1 一次一发，服务端不接受免费模式下的多连。
        const count = Math.min(freeLeft, remaining);
        const actions = [];
        for (let i = 0; i < count; i += 1) {
          actions.push({ request: 'ClickGoldRequest', body: { times: 1, free: true }, response: 'ClickGoldResponse', cost: '免费次数', note: '免费点金 x1' });
        }
        return { status: 'ready', actions };
      }
      const price = param('点金价格');
      if (settings) {
        if (!settings.gold.enabled) return { status: 'blocked', reason: '付费点金已在设置中关闭' };
        remaining = Math.min(remaining, Math.max(0, settings.gold.times - (info.paidTimes ?? 0)));
        if (!remaining) return { status: 'done', reason: '已达到设置的付费点金次数' };
      }
      const paidLeft = Math.max(0, (info.maxPaidTimes ?? 0) - (info.paidTimes ?? 0));
      if (paidLeft < remaining) return { status: 'blocked', reason: `免费次数用完，付费上限只剩 ${paidLeft} 次` };
      if (price * remaining > ruby) return { status: 'blocked', reason: `付费点金要 ${price * remaining} 钻石，当前 ${ruby}` };
      // 付费点金扣的是钻石（RUBY），必须显式开 allowPaid。
      return {
        status: 'paid',
        reason: `免费次数已用完，付费 ${price} 钻石一次`,
        actions: [{ request: 'ClickGoldRequest', body: { times: remaining, free: false }, response: 'ClickGoldResponse', costs: [{ id: 'RUBY', num: price * remaining }], counters: { goldPaidTimes: remaining }, counterMinimums: { goldPaidTimes: info.paidTimes ?? 0 }, cost: `${RESOURCE_RUBY} x${price * remaining}`, note: '付费点金' }],
      };
    },
  },

  1007: {
    id: 1007,
    title: '折扣商店购买',
    probes: [['DiscountShopRequest', {}]],
    evaluate({ task, probe, ruby }) {
      if (task.progress >= task.targetProgress) return { status: 'done' };
      const shop = probe('DiscountShopRequest');
      const items = (shop?.shopItem ?? []).filter((item) => !item.isBuy);
      if (!items.length) return { status: 'blocked', reason: '折扣商店没有可买商品' };
      // 客户端价格 = floor(price * discount)，付的是钻石。
      const cheapest = items
        .map((item) => ({ ...item, realPrice: Math.floor(item.price * item.discount) }))
        .sort((a, b) => a.realPrice - b.realPrice)[0];
      if (cheapest.realPrice > ruby) return { status: 'blocked', reason: `最便宜的一件要 ${cheapest.realPrice} 钻石，当前 ${ruby}` };
      return {
        status: 'ready',
        actions: [{ request: 'DiscountShopBuyRequest', body: { id: cheapest.id }, response: null, costs: [{ id: 'RUBY', num: cheapest.realPrice }], cost: `${RESOURCE_RUBY} x${cheapest.realPrice}`, note: '购买折扣商品' }],
      };
    },
  },

  1008: {
    id: 1008,
    title: '累计贸易次数',
    probes: [['CargoShipsRequest', {}]],
    evaluate({ task, probe }) {
      if (task.progress >= task.targetProgress) return { status: 'done' };
      const ships = probe('CargoShipsRequest')?.ship ?? [];
      return { status: 'blocked', reason: ships.length ? '货轮由挂机页「贸易港交货与收货」处理' : '当前没有可用货轮' };
    },
  },

  1009: {
    id: 1009,
    title: '累计试炼挑战',
    probes: [],
    evaluate({ task }) {
      return task.progress >= task.targetProgress ? { status: 'done' }
        : { status: 'waiting', reason: '在「挑战 → 试炼副本」选择副本，手动挑战下一关' };
    },
  },

  1010: {
    id:1010,title:'累计击败海盗',probes:[],
    evaluate({task}){return task.progress>=task.targetProgress?{status:'done'}:{status:'waiting',reason:'每日免费扫荡按「配置 → 日常 → 日常行动 → 海盗扫荡」所选种类及游戏剩余次数独立执行'};},
  },

  1011: { id: 1011, title: '累计联盟情报', probes: [['TradeGuildRadarRequest', {}]], evaluate: lockedReason('联盟情报（雷达）') },
  1012: { id: 1012, title: '累计联盟订单', probes: [['GuildCityInfoRequest', {}]], evaluate: lockedReason('联盟城市募兵') },
  1013: { id: 1013, title: '累计联盟互助', probes: [['GuildAidListRequest', { type: 0 }]], evaluate: lockedReason('联盟互助') },
  1014: { id: 1014, title: '累计请求帮助', probes: [], evaluate: lockedReason('联盟求助') },
  1015: { id: 1015, title: '城战获得功勋', probes: [], evaluate: lockedReason('城战（20:00-21:00 限时）') },
  1016: { id: 1016, title: '博物馆探险', probes: [['MuseumInfoRequest', {}]], evaluate: lockedReason('博物馆') },
  1017: { id: 1017, title: '参与积分赛', probes: [['LeagueInfoRequest', {}]], evaluate: lockedReason('跨服积分赛') },
};

// 这类任务的入口请求被服务端直接拒绝（未入盟 / 未开放 / 限时），探测结果只用来确认原因。
function lockedReason(feature) {
  return ({ task }) => {
    if (task.progress >= task.targetProgress) return { status: 'done' };
    return { status: 'blocked', reason: `${feature}当前不可用（服务端拒绝或功能未开放）` };
  };
}

// 只读调研：跑一遍前置请求，给出每个日常任务能不能做、要发什么。
export async function surveyDailies(client, protocol, { config = null, player = null, timeout = 8000, includeTask = () => true, probeGift = true, idle = false, settings = null, arenaRewards = false, arenaClimb = false, readArena = false, arenaLedger, applyArenaDailyLimit = false, shopSeparate = false } = {}) {
  const daily = await client.request('DailyTaskInfoRequest', {}, 'DailyTaskInfoResponse', timeout);
  const tasks = (daily.dailyTask ?? []).filter(task => includeTask(task.id)).map((task) => describeDailyTask(task, config));
  const unfinished = id => tasks.some(task => task.id === id && task.progress < task.targetProgress);
  const climbRequested = arenaClimb && includeTask(1005);
  const rewardRequested = arenaRewards && includeTask(1005);
  const sweepRequested = applyArenaDailyLimit && includeTask(1005) && arenaOptions(settings).sweepLimit>0;
  const probeArena = climbRequested || rewardRequested || sweepRequested || readArena;
  const itemList = !idle || unfinished(1002) ? await readRoundSnapshot(client, 'AllItemRequest', timeout) : null;
  const items = new Map();
  for (const item of itemList?.items ?? []) {
    const id = item.itemId ?? item.id;
    items.set(id, (items.get(id) ?? 0) + Number(item.num ?? item.count ?? 0));
  }
  const resourceList = !idle || probeArena || unfinished(1005) || unfinished(1006) || (!shopSeparate && unfinished(1007)) ? await client.request('AllResourceRequest', {}, 'AllResourceResponse', timeout) : null;
  const ruby = Number((resourceList?.list ?? []).find((entry) => entry.res === RUBY)?.amount ?? 0);
  const arenaTickets = normalize(resourceList?.list?.find(entry => entry.res === 5)?.amount);

  const cache = new Map();
  const fetchProbe = async (name, body) => {
    const key = `${name}|${JSON.stringify(body)}`;
    if (cache.has(key)) return cache.get(key);
    const responseName = `${name.slice(0, -7)}Response`;
    let value = null;
    try {
      value = name === 'OnWaterRequest' ? await readRoundSnapshot(client, name, timeout)
        : await client.request(name, body ?? {}, responseName, timeout);
    } catch {
      value = null;
    }
    cache.set(key, value);
    return value;
  };

  const probeCache = new Map();
  const probe = (name) => {
    for (const [key, value] of probeCache) if (key.startsWith(`${name}|`)) return value;
    return null;
  };
  for (const driver of Object.values(DAILY_DRIVERS)) {
    if (shopSeparate && driver.id === 1007) continue;
    if (!(driver.id === 1005 && probeArena) && !unfinished(driver.id)) continue;
    for (const [name, body, shouldProbe] of driver.probes ?? []) {
      if (shouldProbe && !shouldProbe(probe)) continue;
      const key = `${name}|${JSON.stringify(body)}`;
      if (probeCache.has(key)) continue;
      probeCache.set(key, await fetchProbe(name, body));
    }
  }
  const now = (Date.now() + (client.serverClockOffsetMs || 0)) / 1000;
  const arenaInfo = probe('ArenaInfoRequest'), count = arenaInfo?.dailyChallengeTimes;
  const cutoff = arenaInfo?.bonusEndTime;
  const climbMode = climbRequested && (!Number.isSafeInteger(cutoff) || cutoff <= 0 || now < cutoff);
  const rewardMode = rewardRequested || climbMode;
  const sweepMode = sweepRequested && !climbMode;
  const configuredLimit = applyArenaDailyLimit ? arenaOptions(settings).dailyLimit : -1;
  const arenaLimit = climbMode ? (configuredLimit < 0 ? ARENA_REWARD_LIMIT : configuredLimit)
    : rewardMode ? Math.min(ARENA_REWARD_LIMIT, configuredLimit < 0 ? Infinity : configuredLimit)
    : configuredLimit < 0 ? null : configuredLimit;
  if ((rewardMode||sweepMode) && !tasks.some(task => task.id === 1005)) tasks.push({ id:1005,title:TASK_TITLES[1005],...(sweepMode&&!rewardMode?{progress:0,targetProgress:0}:{}) });
  const roleId = exactAutomationId(arenaInfo?.myself?.id);
  const arena = { used: roleId && Number.isSafeInteger(count) && count >= 0 ? count : null, roleId, day: arenaDay(client) };
  const evaluations = [];
  for (const task of tasks) {
    const arenaReward = task.id === 1005 && rewardMode ? arena : null;
    if (!arenaReward && !(sweepMode&&task.id===1005) && task.progress >= task.targetProgress) {
      evaluations.push({ task, status: 'done', actions: [] });
      continue;
    }
    const driver = DAILY_DRIVERS[task.id];
    if (shopSeparate && task.id === 1007) {
      evaluations.push({ task, status:'waiting', reason:'在商店购买，自动规则见商店扫货', actions:[] });
      continue;
    }
    if (!driver) {
      evaluations.push({ task, status: 'unknown', reason: '没有对应的驱动' });
      continue;
    }
    let verdict;
    try {
      const arenaBudget = task.id === 1005 && arenaLimit !== null ? { ...arena, limit: arenaLimit } : null;
      const result = driver.evaluate({ task, probe, items, ruby, arenaTickets, arenaReward, arenaBudget,
        arenaUsage: applyArenaDailyLimit ? arena : null, arenaLedger, arenaClimb:task.id===1005&&climbMode, now, config, player, settings });
      verdict = task.id === 1005 ? result : normalize(result);
    } catch (error) {
      verdict = { status: 'error', reason: error.message };
    }
    evaluations.push({ task, ...verdict });
  }
  let gift = null;
  if (probeGift && protocol.DailyGiftPackRequest && protocol.DailyGiftPackResponse) {
    try {
      gift = planDailyGift(await client.request('DailyGiftPackRequest', {}, 'DailyGiftPackResponse', timeout));
    } catch {
      // 这个面板取不到不影响任务本身，如实留空比编一个状态好。
      gift = null;
    }
  }
  const gold = probe('ClickGoldInfoRequest')?.info;
  const freeLimit = config?.tables?.OfflineParamCfg?.data?.find(row => row.paramName === '免费点金次数')?.paramValue;
  return { daily, tasks: evaluations, chests: planChests(daily, config), gift, ruby, arenaTickets, arena, arenaInfo, player,
    arenaSettings: arenaOptions(settings), arenaRewardMode: rewardMode, arenaLimit, applyArenaDailyLimit, config,
    arenaClimbRequested:climbRequested, arenaRewardRequested:rewardRequested,
    freeRecruitAt: probe('RecruitInfoRequest')?.hero?.freeEndTimeSeconds,
    freeGoldAt: freeLimit > 0 && gold?.freeTimes >= freeLimit ? gold.resetTime : undefined,
  };
}

// 发一条动作，带 Response 的等回包，没有配套 Response 的靠 sendWatch 看有没有被 PromptResponse 打回来。
async function sendAction(client, protocol, action, timeout) {
  if (action.response && protocol[action.response]) {
    return client.request(action.request, action.body, action.response, timeout);
  }
  await client.sendWatch(action.request, action.body, { window: 400 });
  return null;
}

// 有付费动作时必须显式开 allowPaid，否则默认只做免费的部分。
//
// claimRewards 走的是「收尾」：驱动动作发完服务端才更新完成数，所以这里重新问一次
// DailyTaskInfoResponse，先把达标任务的奖励领了（奖励里的活跃度会把活跃度顶上去），
// 再领活跃度宝箱。少了这一步，任务做完了奖励还挂在服务端上。
export async function runDailies(client, protocol, survey, { allowMutate = false, allowPaid = false, claimRewards = true, config = null, timeout = 15000, onStep, allowAction = () => true, settings = null, getSettings = () => settings, beforeAction, afterAction, arenaLedger } = {}) {
  if (!allowMutate) throw new Error('完成日常会改变账号状态，需要 --yes');
  const results = [];
  if (settings && !settings.dailies.enabled) return results;
  const arenaSettings = JSON.stringify(survey.arenaSettings ?? arenaOptions(settings));
  for (const entry of survey.tasks) {
    if (!entry.actions?.length) continue;
    if (entry.status === 'paid' && !allowPaid) {
      results.push({ id: entry.task.id, skipped: true, reason: '需要付费，未开 allowPaid' });
      onStep?.({ id: entry.task.id, title: entry.task.title, skipped: true, reason: '需要付费' });
      continue;
    }
    for (const action of entry.actions) {
      if (!allowAction(entry.task.id, action)) continue;
      const sweep=action.request==='ArenaSweepRequest',arena=action.request==='ArenaChallengeRequest'||sweep;
      const reward = action.arenaReward, budget = action.arenaBudget ?? reward;
      const allowed = () => allowAction(entry.task.id, action) && (!budget || arenaDay(client) === budget.day)
        && (!action.arenaClimbUntil || Date.now() + (client.serverClockOffsetMs || 0) < action.arenaClimbUntil * 1000)
        && (!arena || JSON.stringify(arenaOptions(getSettings())) === arenaSettings);
      let arenaTicket, actionNote = action.note;
      if (!allowPaid && action.costs?.some(item => item.id === 'RUBY' && item.num > 0)) {
        const outcome = { id: entry.task.id, title: entry.task.title, skipped: true, reason: '本次操作未允许花钻石' };
        results.push(outcome); onStep?.(outcome); continue;
      }
      try {
        let sweptFrom;
        if (arena) {
          const fresh = await surveyDailies(client, protocol, {
            config: config ?? survey.config, player:survey.player, timeout, settings: getSettings(), includeTask: id => id === 1005,
            idle: true, probeGift: false, arenaRewards:survey.arenaRewardRequested ?? Boolean(reward), readArena: true, arenaLedger, applyArenaDailyLimit: survey.applyArenaDailyLimit,
            arenaClimb:survey.arenaClimbRequested ?? Boolean(action.arenaClimbUntil),
          });
          const checked = fresh.tasks.find(row => row.task.id === 1005);
          const freshAction = checked?.actions?.[0], target = freshAction?.body;
          if (!allowed() || fresh.daily.dailyResetTime !== survey.daily.dailyResetTime ||
              checked?.task.progress !== entry.task.progress || freshAction?.request!==action.request || target?.rank !== action.body.rank ||
              freshAction?.arenaClimbUntil !== action.arenaClimbUntil ||
              (survey.arena?.roleId && fresh.arena.roleId !== survey.arena.roleId) ||
              exactAutomationId(target?.challengeId) !== exactAutomationId(action.body.challengeId) ||
              (budget && (fresh.arena.roleId !== budget.roleId || fresh.arena.day !== budget.day || fresh.arena.used !== budget.used))) {
            throw new AutomationSkip(checked?.reason || '竞技场进度、对手或设置已变化，等待重新检查');
          }
          actionNote = freshAction.note;
          if(sweep){if(!protocol.ArenaSweepRequest)throw new AutomationSkip('当前协议缺少竞技场扫荡');sweptFrom=fresh.arenaTickets;}
        }
        const ticket = await beforeAction?.({ kind: 'daily', scope: 'daily', setting: 'dailies.enabled', label: actionNote, ...action });
        if (budget) {
          if (!allowed()) throw new AutomationSkip('竞技场设置或日期已变化，等待重新检查');
          const key = arenaRewardKey(budget);
          if (!arenaLedger || arenaLedger.hasKey(key)) throw new AutomationSkip('等待游戏更新上次挑战次数');
          arenaTicket = arenaLedger.reserve({}, {}, {}, { uniqueKey: key, details: { kind:sweep?'arenaSweep':'arenaReward', ...budget } });
        }
        let body;
        if(sweep){
          await client.sendWatch(action.request,action.body,{window:600,beforeSend:allowed});
          const [after,bank]=await Promise.all([client.request('ArenaInfoRequest',{},'ArenaInfoResponse',timeout),
            client.request('AllResourceRequest',{},'AllResourceResponse',timeout)]);
          const tickets=normalize(bank?.list?.find(row=>row.res===5)?.amount);
          if(arenaDay(client)!==budget.day||exactAutomationId(after?.myself?.id)!==budget.roleId||
             !Number.isSafeInteger(after.dailyChallengeTimes)||after.dailyChallengeTimes!==budget.used+1||
             !Number.isSafeInteger(tickets)||tickets>sweptFrom-1)throw Error('扫荡次数或挑战券扣除待确认');
          body={swept:true};
        } else body = arena ? await client.request(action.request, action.body, action.response, timeout, { beforeSend: allowed }) : await sendAction(client, protocol, action, timeout);
        if (arena && body?.isChange) {
          arenaLedger?.cancel(arenaTicket);
          arenaTicket = null;
          throw Error('竞技场对手已变化，等待重新检查');
        }
        if (arena && !sweep && (!exactAutomationId(body?.reportId) || typeof body.isWin !== 'boolean')) throw Error('未确认竞技场战报');
        if (arenaTicket) arenaLedger.confirm(arenaTicket);
        const note = arena && !sweep ? actionNote + (body.isWin ? ' · 胜利' : ' · 战败') + ' · 战报 ' + exactAutomationId(body.reportId) : actionNote;
        const outcome = { id: entry.task.id, title: entry.task.title, request: action.request, note, ok: true, body, ...(arena ? { taskKey: 'arena' } : {}) };
        results.push(outcome);
        onStep?.(outcome);
        await afterAction?.(action, ticket, action.response || sweep ? outcome : { ...outcome, sent: true });
      } catch (error) {
        const arenaRejected = error.notSent || (error.prompt && error.request === action.request);
        if (arenaTicket && arenaRejected) arenaLedger.cancel(arenaTicket);
        const outcome = { id: entry.task.id, title: entry.task.title, request: action.request, way: action.body?.way, note: actionNote, ok: false, ...(arena ? { taskKey: 'arena' } : {}),
          ...(arenaTicket && !arenaRejected ? { status: 'unknown', reason: '等待游戏确认竞技场挑战结果' } : {}),
          ...(error.code === 'AUTOMATION_SKIP' ? { skipped: true, reason: error.message } : {}), error: error.message };
        results.push(outcome);
        onStep?.(outcome);
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  if (claimRewards) {
    // 服务端的完成数是异步落库的，动作刚发完就问会读到旧值。
    await new Promise((resolve) => setTimeout(resolve, 1000));
    results.push(...await claimDailies(client, protocol, { config: config ?? survey.config, timeout, onStep, settings }));
  }
  return results;
}

// 冲榜每轮最多三场。每场后重读排名、次数和券，等待尚未同步的战报入账。
export async function runArenaClimbFollowup(client, protocol, survey, initial, options) {
  const action = survey.tasks.find(row=>row.task.id===1005)?.actions?.[0];
  if (!action?.arenaClimbUntil || !action.arenaBudget) return [];
  let last = initial.find(row=>row.id===1005 && row.request==='ArenaChallengeRequest');
  const results = [];
  for (let offset=1; offset<3; offset++) {
    const result = last?.body;
    if (!last?.ok || !result?.isWin || !Number.isSafeInteger(result.oldRankNo) ||
        !Number.isSafeInteger(result.rankNo) || result.rankNo < 1 || result.rankNo >= result.oldRankNo ||
        !options.allowAction(1005, action) || JSON.stringify(arenaOptions(options.getSettings())) !== JSON.stringify(survey.arenaSettings)) break;
    const fresh = await surveyDailies(client, protocol, { config:survey.config, player:survey.player, includeTask:id=>id===1005,
      settings:options.getSettings(), idle:true, probeGift:false, arenaClimb:true, arenaRewards:survey.arenaRewardRequested,
      applyArenaDailyLimit:true, arenaLedger:options.arenaLedger });
    const next = fresh.tasks[0]?.actions?.[0];
    if (next?.arenaClimbUntil !== action.arenaClimbUntil || fresh.arena.roleId !== survey.arena.roleId ||
        fresh.daily.dailyResetTime !== survey.daily.dailyResetTime || fresh.arena.used !== survey.arena.used + offset ||
        fresh.arenaInfo?.myself?.rankNo !== result.rankNo) break;
    const round = await runDailies(client, protocol, fresh, { ...options, claimRewards:false });
    results.push(...round);
    last = round[0];
  }
  return results;
}

// 收尾两连：先领达标任务的奖励，再领活跃度宝箱。
export async function claimDailies(client, protocol, { config = null, timeout = 15000, onStep, enabled = () => true, scheduler, settings = null } = {}) {
  const results = [];
  const selected = key => !settings || (settings.dailies.enabled && (key === 'dailyRewards' ? settings.dailies.claimTasks : key === 'gift' ? settings.dailies.claimGift : settings.dailies.claimDailyChest || settings.dailies.claimWeeklyChest));
  const ready = key => selected(key) && enabled(key) && (!scheduler || scheduler.due(key));

  const report = (outcome) => {
    results.push(outcome);
    onStep?.(outcome);
  };

  async function readDaily(title) {
    try {
      return await client.request('DailyTaskInfoRequest', {}, 'DailyTaskInfoResponse', timeout);
    } catch (error) {
      report({ id: 'dailyInfo', title, ok: false, error: error.message });
      return null;
    }
  }
  const canReadDaily = protocol.DailyTaskInfoRequest && protocol.DailyTaskInfoResponse;
  const after = canReadDaily && (ready('dailyRewards') || ready('chests')) ? await readDaily('读取日常奖励') : null;
  const claimable = (after?.dailyTask ?? []).filter((task) => task.progress >= task.targetProgress && !task.rewardClaimed);
  for (const task of claimable) {
    if (!ready('dailyRewards')) break;
    const title = TASK_TITLES[task.id] ?? String(task.id);
    const action = { request: 'DrawDailyTaskRewardRequest', response: 'DrawDailyTaskRewardResponse', body: { id: task.id }, note: `领任务奖励（${title}）` };
    try {
      const body = await sendAction(client, protocol, action, timeout);
      report({ id: task.id, title, request: action.request, note: action.note, ok: true, body });
    } catch (error) {
      report({ id: task.id, title, request: action.request, note: action.note, ok: false, error: error.message });
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  // 任务奖励刚加过活跃度，所以宝箱要按新活跃度重新算一次，否则会漏掉刚好够到的档位。
  const fresh = ready('chests') && results.some(entry => entry.ok) ? await readDaily('刷新活跃度') : after;
  const actions = (fresh ? planChests(fresh, config).actions : []).filter(action => !settings || (action.request === 'DrawWeeklyRewardRequest' ? settings.dailies.claimWeeklyChest : settings.dailies.claimDailyChest));
  if (scheduler && fresh?.dailyResetTime > scheduler.now()) {
    const recheck = Math.min(fresh.dailyResetTime, scheduler.now() + 180);
    if (ready('dailyRewards') && fresh.dailyTask?.length) {
      scheduler.observe?.('dailyRewards','已领取 '+fresh.dailyTask.filter(t=>t.rewardClaimed).length+'/'+fresh.dailyTask.length+' 项任务奖励');
      if (fresh.dailyTask.every(task => task.rewardClaimed)) scheduler.defer('dailyRewards', fresh.dailyResetTime);
      else if (fresh.dailyTask.every(task => task.rewardClaimed || task.progress < task.targetProgress)) scheduler.defer('dailyRewards', recheck);
    }
    // This switch serves both day and week tiers. Only sleep once both sets
    // are exhausted, waking at the earlier (daily) reset.
    const allCollected = kind => {
      if (settings && !(kind === 'daily' ? settings.dailies.claimDailyChest : settings.dailies.claimWeeklyChest)) return true;
      const rows = config?.tables?.[CHEST_TABLE[kind]]?.data;
      const claimed = fresh[kind + 'RewardClaimed'];
      return rows?.length && rows.every(row => claimed?.includes(row.id));
    };
    if (ready('chests') && !actions.length && Object.values(CHEST_TABLE).every(table => config?.tables?.[table]?.data?.length)) {
      scheduler.observe?.('chests',allCollected('daily')&&allCollected('weekly')?'当前可领活跃宝箱已全部领取':'活跃度尚未达到下一档');
      scheduler.defer('chests', allCollected('daily') && allCollected('weekly') ? fresh.dailyResetTime : recheck);
    }
  }
  for (const action of actions) {
    if (!ready('chests')) break;
    const title = action.request === 'DrawWeeklyRewardRequest' ? '周活跃宝箱' : '日常活跃宝箱';
    try {
      const body = await sendAction(client, protocol, action, timeout);
      report({ id: 'activityChest', title, request: action.request, note: action.note, ok: true, body });
    } catch (error) {
      report({ id: 'activityChest', title, request: action.request, note: action.note, ok: false, error: error.message });
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  // 每日精选的免费赠礼。GotFreeDailyPackRequest 没有配套 Response，所以发完要重新问一次
  // DailyGiftPackResponse 确认 drawnPack 里真的多了「赠礼」——只看「没被 prompt 打回」不算成功。
  if (ready('gift') && protocol.DailyGiftPackRequest && protocol.DailyGiftPackResponse) {
    let before;
    try {
      before = await client.request('DailyGiftPackRequest', {}, 'DailyGiftPackResponse', timeout);
    } catch (error) {
      report({ id: 'freeDailyPack', title: '读取每日赠礼', ok: false, error: error.message });
      return results;
    }
    const plan = planDailyGift(before);
    scheduler?.observe?.('gift',plan.freeAvailable?'免费赠礼可领取':'今日免费赠礼已领取');
    if (!plan.freeAvailable && scheduler && plan.resetTime > scheduler.now()) scheduler.defer('gift', plan.resetTime);
    if (plan.actions.length > 0 && ready('gift')) {
      const action = plan.actions[0];
      try {
        await sendAction(client, protocol, action, timeout);
        const after = await client.request('DailyGiftPackRequest', {}, 'DailyGiftPackResponse', timeout);
        const ok = (after.drawnPack ?? []).includes(FREE_DAILY_PACK_ID);
        if (ok && scheduler && after.resetTime > scheduler.now()) scheduler.defer('gift', after.resetTime);
        report({ id: 'freeDailyPack', title: '每日免费赠礼', request: action.request, note: action.note, ok,
          error: ok ? undefined : '服务端尚未确认领取每日赠礼' });
      } catch (error) {
        report({ id: 'freeDailyPack', title: '每日免费赠礼', request: action.request, note: action.note, ok: false, error: error.message });
      }
    }
  }
  return results;
}

// 活跃奖励那两行：没得领的时候也要说清楚差多少，否则看不出是「领完了」还是「没在领」。
function chestLine(name, chest) {
  const claimed = chest.claimed.length ? chest.claimed.join('/') : '无';
  if (chest.tiers.length) {
    return `活跃奖励 ${name} ${chest.activity} 活跃 · 已领 ${claimed} · 可领 第 ${chest.tiers.map((tier) => tier.id).join('/')} 档`;
  }
  const tail = chest.nextAt == null ? '全部领完' : `还差 ${chest.nextAt - chest.activity} 点到第 ${chest.nextAt} 档`;
  return `活跃奖励 ${name} ${chest.activity} 活跃 · 已领 ${claimed} · 暂无可领（${tail}）`;
}

export function formatSurvey(survey) {
  const lines = [];
  const label = { ready: '可做', paid: '需付费', partial: '部分', waiting: '等待中', done: '已完成', blocked: '不可用', error: '出错', unknown: '未知' };
  for (const entry of survey.tasks) {
    const task = entry.task;
    const progress = `${task.progress}/${task.targetProgress}`;
    const actions = (entry.actions ?? []).length;
    const suffix = entry.reason ? ` — ${entry.reason}` : actions ? ` — ${actions} 个动作` : '';
    lines.push(`${(label[entry.status] ?? entry.status).padEnd(4)} ${String(task.id).padEnd(5)}${task.title.padEnd(8)} ${progress.padEnd(6)}${suffix}`);
  }
  if (survey.chests) {
    lines.push(chestLine('日', survey.chests.daily));
    lines.push(chestLine('周', survey.chests.weekly));
  }
  if (survey.gift) {
    lines.push(survey.gift.freeAvailable
      ? `每日赠礼 未领 · 可领（免费，${FREE_DAILY_PACK_ID}）`
      : `每日赠礼 已领（${FREE_DAILY_PACK_ID}）`);
  }
  return lines.join('\n');
}
