// 活动目录只使用已收到的时间窗口与只读查询结果。
const timestamp = value => Number.isSafeInteger(value) && value > 0;
const windowStatus = (start, end, now) => timestamp(start) && timestamp(end) && end > start
  ? now < start ? '即将开始' : now < end ? '进行中' : '未开放'
  : '待同步';
const priorities = ['进行中', '即将开始', '待同步', '未开放'];
const strongest = statuses => priorities.find(status => statuses.includes(status)) ?? '待同步';
const dayOf = time => Math.floor((time + 28800) / 86400);

function activityPeriods(startTime, endTime, rewardEndTime) {
  if (!timestamp(startTime) || !timestamp(endTime) || endTime <= startTime) return [];
  return [{ startTime, endTime, ...(timestamp(rewardEndTime) && rewardEndTime > endTime ? { rewardEndTime } : {}) }];
}

function activityDetails(row) {
  if (!row) return {};
  const {progress, rewards, welfare, rank, drawInfo, claimable, drawable} = row;
  return {progress, rewards, welfare, rank, drawInfo, claimable, drawable};
}

export function limitedBossEventName(config, open) {
  if (!timestamp(open?.scheduleId)) return null;
  const periods = config?.tables?.LimitedBossPeriodCfg?.data ?? [];
  const period = periods.find(row => row.periodId === open.scheduleId);
  return typeof period?.actName === 'string' && period.actName.trim() ? period.actName.trim() : null;
}

function festivalStatus(festivals, type, now, complete, onlyDualFestival = false) {
  const states = [], periods = [];
  for (const event of festivals ?? []) {
    if (!Array.isArray(event?.subActivity) || event.subActivity.some(sub=>!timestamp(sub?.subActivityType))) { states.push('待同步'); continue; }
    if (onlyDualFestival && !event.subActivity.some(sub => [22, 24].includes(sub.subActivityType))) continue;
    for (const sub of event.subActivity) {
      if (sub.subActivityType !== type) continue;
      const start = sub.openTime || event.startTime, end = sub.closeTime || event.endTime;
      states.push(windowStatus(start, end, now));
      periods.push(...activityPeriods(start, end, sub.rwdEndTime));
    }
  }
  return { status: states.length ? strongest(states) : complete ? '未开放' : '待同步', periods };
}

function summarizeChildren(children) {
  const deduplicated = new Map();
  for (const child of children) {
    const previous = deduplicated.get(child.id);
    if (!previous) { deduplicated.set(child.id, child); continue; }
    const best = strongest([previous.status, child.status]) === child.status ? child : previous;
    const periods = new Map([...(previous.periods ?? []), ...(child.periods ?? [])].map(period => [period.startTime + ':' + period.endTime, period]));
    deduplicated.set(child.id, {...best, periods:[...periods.values()]});
  }
  const unique = [...deduplicated.values()];
  return { status: strongest(unique.map(child => child.status)), children: unique };
}

const linkageChildren = new Map([[28, '龙王罗盘'], [29, '酆都法旨'], [30, '驱邪除祟']]);

function linkageChildStatus(event, sub, now) {
  const parent = windowStatus(event.startTime, event.endTime, now);
  if (parent === '未开放' || parent === '待同步') return parent;
  const start = sub.openTime || event.startTime;
  const end = sub.closeTime || event.endTime;
  if (windowStatus(start, end, now) === '待同步') return '待同步';
  const sharedStart = Math.max(start, event.startTime);
  const sharedEnd = Math.min(end, event.endTime);
  return sharedStart < sharedEnd ? windowStatus(sharedStart, sharedEnd, now) : '未开放';
}

function linkageDirectory(client, now, snowballEnded, items) {
  const festivals = Array.isArray(client.festivals) ? client.festivals : [];
  const children = [], snowball = [];
  for (const event of festivals) {
    const subActivities = Array.isArray(event?.subActivity) ? event.subActivity : [];
    if (event?.type !== '捞尸人联动活动' &&
        !subActivities.some(sub => sub?.subActivityType === 27 || linkageChildren.has(sub?.subActivityType))) continue;
    const statsId = 'festival:' + String(event.activityId);
    children.push({ id: 'linkage', name: '酆都诡事', status: windowStatus(event.startTime, event.endTime, now),
      periods:activityPeriods(event.startTime, event.endTime, event.rwdEndTime),
      ...activityDetails(items.find(row => row.id === statsId && row.status === '进行中')) });
    for (const sub of subActivities) {
      const type = sub?.subActivityType;
      if (type !== 27 && !linkageChildren.has(type)) continue;
      const entry = { id:'linkage:' + type, name:linkageChildren.get(type), status:linkageChildStatus(event, sub, now),
        periods:activityPeriods(Math.max(event.startTime, sub.openTime || event.startTime),
          Math.min(event.endTime, sub.closeTime || event.endTime), sub.rwdEndTime),
        ...activityDetails(items.find(row => row.id === statsId + ':' + type && row.status === '进行中')) };
      (type === 27 ? snowball : children).push(entry);
    }
  }
  const complete = client.festivalPushDay === dayOf(now) && Array.isArray(client.festivals)
    && festivals.every(event => Array.isArray(event?.subActivity) && event.subActivity.every(sub => timestamp(sub?.subActivityType)));
  const absent = complete ? '未开放' : '待同步';
  const snowballDetails = summarizeChildren(snowball).children[0];
  const linkage = children.length ? summarizeChildren(children) : { status:absent, children:[] };
  const main = linkage.children.find(row => row.id === 'linkage');
  return {
    // 走江踏浪有独立入口，同一活动不在联动聚合里重复展示。
    snowball: { ...activityDetails(snowballDetails), periods:snowballDetails?.periods ?? [],
      status:snowballEnded ? '未开放' : snowballDetails?.status ?? absent },
    'river-series': { ...linkage, periods:main?.periods ?? [], ...activityDetails(main),
      claimable:linkage.children.some(row => row.status === '进行中' && row.claimable),
      drawable:linkage.children.some(row => row.status === '进行中' && row.drawable) },
  };
}

const weekLabels = { 1: '勇士战令', 3: '英雄升星', 4: '幸运转盘', 6: '硅晶补给', 7: '幸运翻翻乐' };
function weeklyChildren(calendar, items, now) {
  return Object.entries(weekLabels).flatMap(([key, label]) => {
    const matches = calendar?.filter(row => row.type === Number(key));
    const id = 'week:' + key;
    const active = items.find(row => row.id === id && row.status === '进行中');
    const name = active?.name || items.find(row => row.id === id)?.name || label;
    return matches?.length
      ? matches.map(row => ({ id, name, status: windowStatus(row.startTime, row.endTime, now),
        periods:activityPeriods(row.startTime, row.endTime, row.rwdEndTime),
        ...activityDetails(active?.startTime === row.startTime ? active : null) }))
      : [{ id, name, status: Array.isArray(calendar) ? '未开放' : '待同步' }];
  });
}

function limitedChildren(client, now, complete, rankUnlocked, items) {
  const rankWindows = Array.isArray(client.openRankActivity?.activityTime) ? client.openRankActivity.activityTime : null;
  const ranks = [[1, '订单榜', 'orders'], [2, '闯关榜', 'stages'], [3, '剿匪榜', 'pirate'], [4, '杀敌榜', 'war']].flatMap(([type, name, rankKey]) => {
    const id = 'open:' + type;
    if (rankUnlocked === false) return [{ id, name, status: '未开放' }];
    const matches = rankWindows?.filter(row => row.type === type);
    return matches?.length && rankUnlocked === true
      ? matches.map(row => ({ id, name, rankKey, status: windowStatus(row.startTime, row.endTime, now),
        periods:activityPeriods(row.startTime, row.endTime, row.rwdEndTime),
        ...activityDetails(items.find(item => item.id === id && item.startTime === row.startTime && item.status === '进行中')) }))
      : [{ id, name, status: rankUnlocked === true && complete && Array.isArray(rankWindows) ? '未开放' : '待同步' }];
  });
  const newbie = client.newbieActivity;
  let status = '待同步', periods = [];
  if (timestamp(newbie?.startTime)) {
    const seventhDay = (dayOf(newbie.startTime) + 7) * 86400 - 28800;
    const end = timestamp(newbie.finishTime) ? Math.min(seventhDay, newbie.finishTime) : seventhDay;
    status = windowStatus(newbie.startTime, end, now);
    periods = activityPeriods(newbie.startTime, end, newbie.rwdEndTime);
  } else if (client.newbiePushDay === dayOf(now) && (!newbie || newbie.startTime === 0)) status = '未开放';
  const login = { id: 'newbie', name: '新手七日登录', status, periods,
    ...activityDetails(items.find(row => row.id === 'newbie' && row.status === '进行中')) };
  // 走江踏浪已有独立入口，不参与“其他限时活动”的分组统计。
  return { daily:summarizeChildren([...ranks.filter(row => ['open:3','open:4'].includes(row.id)), login]),
    rank:{ ...summarizeChildren(ranks), claimable:ranks.some(row => row.status === '进行中' && row.claimable) } };
}

export function merchantActivityWindow(client, now, unlocked) {
  const trade = client.tradeWindow;
  if (trade?.period === 0 && trade.startTime === 0 && trade.endTime === 0) return { status: '未开放', event: null };
  if (trade != null) {
    const status = windowStatus(trade.startTime, trade.endTime, now);
    if (status === '待同步') return { status, event: null };
    return {
      status: unlocked === false ? '未开放' : status,
      event: { period: timestamp(trade.period) ? trade.period : null, startTime: trade.startTime, endTime: trade.endTime },
    };
  }
  const complete = client.seriesSnapshotDay === dayOf(now) && Array.isArray(client.festivals);
  return { status: unlocked === false || (complete && trade === null) ? '未开放' : '待同步', event: null };
}

export function merchantAvailabilityNote(status, event, now) {
  if (status === '待同步') return '海商王活动状态待同步';
  if (status === '即将开始') return '海商王本期尚未开始';
  if (status === '进行中') return '海商王期次待同步';
  return event && now >= event.endTime ? '海商王本期已结束' : '海商王当前未开放';
}

const shipWatchers = new WeakSet();
export function watchGuildShipActivity(client) {
  if (shipWatchers.has(client)) return;
  shipWatchers.add(client);
  client.on?.('message', ({ name, body }) => {
    if (name !== 'SCGuildShipActivity') return;
    const period = body?.period;
    if (period == null || ['period', 'startTime', 'endTime'].every(key => (period[key] ?? 0) === 0)) {
      client.guildShipWindow = null;
    } else if (timestamp(period.period) && windowStatus(period.startTime, period.endTime, 0) !== '待同步') {
      client.guildShipWindow = { period: period.period, startTime: period.startTime, endTime: period.endTime };
    } else {
      // 明确收到无效期次时暂停本活动，等下一条有效推送。
      client.guildShipWindow = false;
    }
  });
  client.on?.('close', () => { delete client.guildShipWindow; });
}

export function guildShipDirectory(client, now, unlocked, reply) {
  const window = client.guildShipWindow;
  if (unlocked === false || window === null) return { status: '未开放', periods: [] };
  if (!window) {
    const empty = reply?.period === 0 && Array.isArray(reply.ship) && reply.ship.length === 0 &&
      Array.isArray(reply.ownRun) && reply.ownRun.length === 0;
    return { status: empty ? '暂无期次' : '待同步', periods: [] };
  }
  return { status: windowStatus(window.startTime, window.endTime, now), periods: [window] };
}

export const guildShipSettlementAt = window => Number.isSafeInteger(window?.endTime) ? window.endTime - 600 : null;

export function guildShipActivityBlocker(client, period = null, { reconcile = false } = {}) {
  const window = client.guildShipWindow;
  if (window === undefined) return null;
  if (window === false) return '联盟商船活动期次待同步';
  const now = Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
  if (window === null || now >= window.endTime) return '联盟商船活动未开放';
  if (now < window.startTime) return '联盟商船活动尚未开始';
  if (period != null && period !== window.period) return '商船列表与当前活动期次不一致';
  const settlement = guildShipSettlementAt(window);
  return !reconcile && settlement !== null && now >= settlement ? '联盟商船已提前结算，停止新占舱、应聘和备料' : null;
}

function beautyDirectory(client,now,unlocked,snapshotDay) {
  if(unlocked===false)return {status:'未开放'};
  const event=client.beautyWindow;
  if(timestamp(event?.period)&&timestamp(event.startTime)&&timestamp(event.endTime)&&event.endTime>event.startTime){
    const status=windowStatus(event.startTime,event.endTime,now);
    return {status,periods:activityPeriods(event.startTime,event.endTime,event.showEndTime),
      ...(now>=event.endTime&&event.showEndTime>now?{progress:'投票已结束，结果公示中'}:{})};
  }
  const complete=snapshotDay===dayOf(now);
  const absent=event===null||event&&['period','startTime','endTime','showEndTime'].every(key=>event[key]===0);
  return {status:complete&&absent?'未开放':'待同步'};
}

export function buildActivityDirectory(client, { now, calendar, items = [], ultra, bossOpen, bossInfo, bossName, merchantUnlocked, guildShipUnlocked, beautyUnlocked, bossUnlocked, rankUnlocked, militaryUnlocked, snowballEnded, snapshotDay = client.seriesSnapshotDay }) {
  const complete = snapshotDay === dayOf(now) && Array.isArray(client.festivals);
  const merchantStatus = merchantActivityWindow(client, now, merchantUnlocked).status;
  const ultraStatus = ultra?.raidId === 0 ? '未开放'
    : timestamp(ultra?.raidId) ? windowStatus(ultra.startTime, ultra.endTime, now) : '待同步';
  const bossStatus = bossUnlocked === false || (bossOpen?.activityStartTs === 0 && bossOpen.activityEndTs === 0) ? '未开放'
    : windowStatus(bossOpen?.activityStartTs, bossOpen?.activityEndTs, now);
  const boss = bossInfo?.bossInfo ?? bossOpen?.bossInfo;
  const scene = windowStatus(boss?.todayStartTs, boss?.todayEndTs, now);
  const merchant = merchantActivityWindow(client, now, merchantUnlocked);
  const weekOrders = calendar?.filter(row => row.type === 5) ?? [];
  const heroes = (client.heroRaids ?? []).filter(row => timestamp(row.raidId) && timestamp(row.startTime) && row.finishTime > row.startTime);
  const periods = entries => entries.flatMap(row => activityPeriods(row.startTime, row.endTime ?? row.finishTime, row.rwdEndTime));
  const info = id => {
    const live = items.find(row => row.id === id && row.status === '进行中');
    if (live) return activityDetails(live);
    const progress = items.find(row => row.id === id && row.status == null)?.progress;
    return progress ? {progress} : {};
  };
  const heroProgress = heroes.filter(row => row.startTime <= now && now < row.finishTime).map(row => {
    const stats = [['通关',row.passedStage],['交单',row.order?.gotOrderId],['抽奖',row.drawTimesInfo?.times]]
      .filter(([,value]) => Number.isSafeInteger(value) && value >= 0);
    return stats.length ? ['活动 ' + row.raidId, ...stats.map(([label,value]) => label + ' ' + value)].join(' · ') : '';
  }).filter(Boolean).join('；');
  const military = items.find(row => row.id === 'cross');
  const militaryStatus = militaryUnlocked === false ? '未开放'
    : ['进行中', '分组中', '已结束'].includes(military?.status) ? military.status : '待同步';
  const limited = limitedChildren(client, now, complete, rankUnlocked, items);
  return {
    ...linkageDirectory(client, now, snowballEnded, items),
    'guild-ship': guildShipDirectory(client, now, guildShipUnlocked),
    'skin-event': client.skinActivity
      ? { status: windowStatus(client.skinActivity.startTime, client.skinActivity.endTime, now), periods:periods([client.skinActivity]), ...info('skin-event') }
      : { status: snapshotDay === dayOf(now) && client.skinActivity === null ? '未开放' : '待同步' },
    'beauty-contest': {...beautyDirectory(client,now,beautyUnlocked,snapshotDay), ...info('beauty')},
    snap: {...festivalStatus(client.festivals, 22, now, complete), ...info('snap')},
    'merchant-week': { status: merchantStatus, periods:merchant.event ? [merchant.event] : [], ...info('merchant') },
    'week-merchant': { status:weekOrders.length ? strongest(weekOrders.map(row => windowStatus(row.startTime,row.endTime,now))) : Array.isArray(calendar) ? '未开放' : '待同步', periods:periods(weekOrders),
      ...info('week:5') },
    'hero-raid-auto': { status:heroes.length ? strongest(heroes.map(row => windowStatus(row.startTime,row.finishTime,now))) : complete ? '未开放' : '待同步', periods:periods(heroes),
      progress:heroProgress, ...info('hero-raid-auto') },
    'military-week': {status:militaryStatus, ...activityDetails(military), endTime:military?.endTime},
    ultra: { status: ultraStatus, periods:activityPeriods(ultra?.startTime, ultra?.endTime, ultra?.rwdEndTime), ...info('ultra') },
    catcher: {...festivalStatus(client.festivals, 7, now, complete, true), ...info('catcher')},
    'blind-box': {...festivalStatus(client.festivals, 24, now, complete), ...info('blind-box')},
    'limited-boss': { status: bossStatus, periods:activityPeriods(bossOpen?.activityStartTs, bossOpen?.activityEndTs, bossOpen?.rwdEndTime),
      ...(bossName ? { name: bossName } : {}), ...(bossStatus === '进行中' && scene !== '待同步' ? { sceneStart: boss.todayStartTs, sceneEnd: boss.todayEndTs } : {}),
      ...(timestamp(bossOpen?.rewardInfo?.myTroopsNum) ? {progress:'本期参与 ' + bossOpen.rewardInfo.myTroopsNum + ' 次'} : {}) },
    'daily-weekly': summarizeChildren(weeklyChildren(calendar, items, now)),
    'daily-events': limited.daily,
    'open-rank': limited.rank,
  };
}
