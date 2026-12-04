// 海商王推送仅使快照失效并唤醒现有串行调度，不在监听器中发送任何协议。
import { merchantTiming } from './merchant-planner.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { isMerchantPresetMode } from './merchant-presets.mjs';

const watchers = new WeakMap();
const valid = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => valid(value) && value > 0;
const nowOf = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
const eventKey = event => [event?.period ?? 0, event?.startTime ?? 0, event?.endTime ?? 0].join(':');
export function merchantMonitorSeconds(settings) {
  const seconds = settings?.merchant?.monitorSeconds ?? settings?.monitorSeconds;
  return positive(seconds) ? Math.max(10, Math.min(300, seconds)) : 60;
}

export function merchantUsesMonitor(options) {
  return options?.shareOnArrival === true || options?.enabled === true &&
    (isMerchantPresetMode(options.mode) || options.closeAndOvernight || ['optimized','wholeCargo'].includes(options.packing) || options.allowSpeed &&
      (['race','full','finalCargo'].includes(options.mode) || options.mode !== 'stable' &&
        (options.guardLastPointer || options.eveningVoyage || positive(options.speedUpIntelPorts))));
}

export function watchMerchant(client) {
  if (watchers.has(client)) return watchers.get(client);
  const listeners = new Set();
  const tradeDurations=[];
  let nextAt = 0, continuationAt = 0, event = null, cityId = null, market = null, ports = new Set(), dirty = false, revision = 0;
  let attached = false;
  let race = null;
  const arrival = (ship, scope) => ship?.guildIdx === scope.guildIdx && ship.cargo?.moveToCityId === scope.destination
    && positive(ship.cargo.moveEndTime) ? ship.cargo.moveEndTime : null;
  const notify = reason => {
    for (const listener of listeners) { try { listener({ reason, revision, nextCheckAt: nextAt }); } catch {} }
  };
  const invalidate = (reason = '商情已变化') => {
    nextAt = Math.min(nextAt, nowOf(client));
    revision++;
    if (!dirty) { dirty = true; notify(reason); }
  };
  const onMessage = ({ name, body } = {}) => {
    if (name === 'SCTradeCityGoods') {
      if (positive(cityId) && body?.cityId === cityId) invalidate('本港价格或联盟库存已变化');
    } else if (name === 'SCTradeCargoMove' && race) {
      const ship = body?.cargo, id = exactAutomationId(ship?.playerId);
      if (!id) return;
      const before = race.inbound.get(id) ?? null, after = arrival(ship,race);
      if (after === null) race.inbound.delete(id);
      else race.inbound.set(id,after);
      if (id === race.actor || before !== after) invalidate('同港航程已变化');
    } else if (name === 'SCTradeCityReport') {
      if (positive(body?.cityId) && (body.cityId === cityId || ports.has(body.cityId))) invalidate('已知港口商情已变化');
    } else if (name === 'SCUpdateItem' && event && Array.isArray(body?.items) && body.items.some(row=>row?.itemId==='海商王加速')) {
      invalidate('商会指针库存已变化');
    } else if (name === 'SCAllActivity' && eventKey(body?.trade) !== eventKey(event)) {
      event = body?.trade ? { period: body.trade.period, startTime: body.trade.startTime, endTime: body.trade.endTime } : null;
      cityId = null; market = null; ports.clear(); race = null; continuationAt = 0; tradeDurations.length=0;
      invalidate('海商王活动期次或时间已变化');
    }
  };
  const onClose = () => { event = null; cityId = null; market = null; ports.clear(); race = null; continuationAt = 0; tradeDurations.length=0; invalidate('连接已关闭'); };
  const attach = () => {
    if (attached) return;
    client.on?.('message', onMessage); client.on?.('close', onClose); attached = true;
  };
  const detach = () => {
    if (!attached) return;
    const off = client.off?.bind(client) ?? client.removeListener?.bind(client);
    off?.('message', onMessage); off?.('close', onClose); attached = false;
  };
  const monitor = {
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('海商王监控回调必须是函数');
      listeners.add(listener); attach();
      return () => { listeners.delete(listener); if (!listeners.size) detach(); };
    },
    get nextCheckAt() { return nextAt; },
    get continuationAt() { return continuationAt; },
    get cadenceSeconds() {
      const sorted=[...tradeDurations].sort((a,b)=>a-b);
      return sorted[Math.ceil(sorted.length*0.9)-1]??0;
    },
    get revision() { return revision; },
    due(time = nowOf(client)) { return nextAt <= time; },
    defer(until) {
      if (Number.isFinite(until)) nextAt = Math.max(nowOf(client) + 1, Math.ceil(until));
      continuationAt = 0;
      dirty = false;
    },
    afterConfirmedTrade(time,elapsedMs) {
      if (!positive(time)) return;
      if (positive(elapsedMs)) {
        tradeDurations.push(Math.ceil(elapsedMs/1000));
        if(tradeDurations.length>32)tradeDurations.shift();
      }
      continuationAt = time + 1;
      nextAt = nextAt > time ? Math.min(nextAt,continuationAt) : continuationAt;
      notify('成交已回读确认');
    },
    invalidate,
    observe(input = {}) {
      const time = valid(input.time) ? input.time : nowOf(client);
      if (eventKey(event) !== eventKey(input.event)) { market = null; ports.clear(); continuationAt = 0; tradeDurations.length=0; }
      event = input.event ? { period: input.event.period, startTime: input.event.startTime, endTime: input.event.endTime } : null;
      const cargo = input.state?.cargo;
      const options = input.settings?.merchant ?? input.settings;
      const sailing = positive(cargo?.moveToCityId) && cargo.moveToCityId !== cargo.cityId && cargo.moveEndTime > time;
      const actor = exactAutomationId(input.actor?.playerId), guild = exactAutomationId(input.actor?.guildId);
      const guildIdx = guild ? Number(BigInt(guild) % 1000n) : 0;
      race = sailing && options?.enabled && options.allowSpeed && options.mode === 'race' && actor && guildIdx
        ? { actor, guildIdx, destination:cargo.moveToCityId, inbound:new Map() } : null;
      if (race && Array.isArray(input.state.worldCargo)) {
        for (const ship of input.state.worldCargo) {
          const id = exactAutomationId(ship?.playerId), eta = arrival(ship,race);
          if (id && eta !== null && eta > time) race.inbound.set(id,eta);
        }
      }
      if (positive(cargo?.cityId)) {
        if (cityId !== cargo.cityId) market = null;
        cityId = cargo.cityId;
      }
      if (Array.isArray(input.radar?.radar)) ports = new Set(input.radar.radar.map(port => port?.cityId).filter(positive));
      if (Array.isArray(input.market?.goods) && positive(cityId)
        && (!positive(input.market.cityId) || input.market.cityId === cityId)
        && !(cargo?.moveEndTime > time)) {
        market = { cityId, observedAt: time, goods: input.market.goods.filter(good => positive(good?.goodsId)
          && positive(good.price) && valid(good.stock)).map(good => ({ goodsId: good.goodsId, price: good.price, stock: good.stock })) };
      }
      const deadlines = [time + merchantMonitorSeconds(input.settings)];
      if (continuationAt > time) deadlines.push(continuationAt);
      if (positive(cargo?.moveEndTime) && cargo.moveEndTime > time) deadlines.push(cargo.moveEndTime);
      if (positive(event?.startTime) && event.startTime > time) deadlines.push(event.startTime);
      if (positive(event?.endTime) && event.endTime > time) deadlines.push(event.endTime);
      if (input.config) {
        const timing = merchantTiming(input.config, event, time);
        if (sailing && options?.enabled && options.allowSpeed && options.mode !== 'stable' && options.guardLastPointer) {
          const duration = Number(input.config.tables?.ActivityTradeCfg?.data?.find(row => row.key === '海商王加速时长')?.value) * 60;
          if (positive(duration) && cargo.moveEndTime - duration > time) deadlines.push(cargo.moveEndTime - duration);
        }
        if (positive(timing.nextRefreshAt) && timing.nextRefreshAt > time) deadlines.push(timing.nextRefreshAt);
        if (positive(timing.tradeStartTime) && timing.tradeStartTime > time) deadlines.push(timing.tradeStartTime);
      }
      if (positive(input.plan?.nextCheckAt) && input.plan.nextCheckAt > time) deadlines.push(input.plan.nextCheckAt);
      nextAt = Math.max(time + 1, Math.min(...deadlines)); dirty = false;
      return nextAt;
    },
    snapshot() { return { event: event && { ...event }, cityId, market: market && structuredClone(market),
      ports: [...ports], invalidated: dirty, nextCheckAt: nextAt, revision }; }
  };
  watchers.set(client, monitor);
  return monitor;
}
