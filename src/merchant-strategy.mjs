import { limitOrUnlimited } from './configured-limits.mjs';
import {clock,dayOf,table,read,natural,positive,itemBalance,waiting,windowOpen} from './activity-actions.mjs';
import {createHash} from 'node:crypto';
import { exactAutomationId } from './automation-policy.mjs';
import { merchantPointerIntel, merchantSpeedMatches, planMerchantSpeed } from './merchant-speed.mjs';
import { merchantActionSeconds, merchantClosingWindow, merchantFinalCargoWindow, merchantFinalTradingCutoff, merchantSettings, merchantTiming } from './merchant-planner.mjs';
import { readMerchantJournal } from './merchant-journal.mjs';
import { evaluateMerchantUpgrade } from './merchant-upgrade.mjs';
import { merchantPointerBudget } from './merchant-free-pointers.mjs';
import { isMerchantGoalMode, isMerchantPresetMode, MERCHANT_PROFIT_GOAL } from './merchant-presets.mjs';
const param=(config,key)=>table(config,'ActivityTradeCfg').find(r=>r.key===key)?.value;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
const pointer = '海商王加速';
const actorKeys = ['worldId','playerId','guildId'];
const regularAcceleration = options => options?.enabled && options.allowSpeed && positive(limitOrUnlimited(options.speedDailyLimit))
  && !['stable','free','finalCargo'].includes(options.mode);
const enabledEvening = options => regularAcceleration(options) && (options.closeAndOvernight || options.eveningVoyage);

export function merchantShipmentKey(goods) {
  return Array.isArray(goods) && goods.every(row=>natural(row?.pid) && positive(row.goodsId) && positive(row.cityId) && positive(row.buyPrice) && positive(row.num))
    ? hash(goods.map(row => [row.pid,row.goodsId,row.cityId,row.buyPrice,row.num]).sort((a,b)=>a[0]-b[0])) : null;
}

function closingDetails(plan) {
  return { deadline:plan.deadline, arrival:plan.afterEndTime, pointers:plan.useNum, batches:plan.saleCount };
}

// Only plans a move for cargo already in the hold. A pointer purchase or a new load is a separate decision.
export async function readMerchantEveningDeparture(client, config, event, info, options, ledger, { radar, markets, actionSeconds, visited, actor } = {}) {
  if (!enabledEvening(options) || !ledger || !actorKeys.every(key=>exactAutomationId(actor?.[key]))) return null;
  if (isMerchantGoalMode(options.mode) && (!natural(info.player?.profit) || info.player.profit>=MERCHANT_PROFIT_GOAL)) return null;
  const time = clock(client), timing = merchantTiming(config,event,time), cargo = info?.cargo;
  if (!windowOpen(event,time) || info?.period !== event.period || !timing.tradingOpen ||
       merchantFinalTradingCutoff(timing,event) !== null && !isMerchantGoalMode(options.mode) ||
      !positive(timing.travelSeconds) || !positive(cargo?.cityId) || !natural(cargo.moveEndTime) || cargo.moveEndTime > time ||
      cargo.moveToCityId && cargo.moveToCityId !== cargo.cityId || !merchantShipmentKey(info.player?.goods) || !info.player.goods.length) return null;
  const cadence = merchantActionSeconds(options,actionSeconds), departAt = time + cadence;
  if (time + timing.travelSeconds + info.player.goods.length * cadence < timing.tradeEndTime || departAt + cadence >= timing.tradeEndTime) return null;
  const intel = merchantPointerIntel(config,event,radar,time,options.speedUpIntelPorts);
  if (intel?.reason) return {kind:'wait',reason:intel.reason,nextCheckAt:intel.releaseAt};
  const ports = Array.isArray(radar?.radar) ? radar.radar.filter(port => positive(port?.cityId) && port.cityId !== cargo.cityId &&
    !(visited ?? []).includes(port.cityId) && positive(port.rareGoodsId) &&
    info.player.goods.some(good=>good.goodsId===port.rareGoodsId && good.cityId!==port.cityId)) : [];
  if (!ports.length) return {kind:'wait',reason:'暂未确认有紧缺货可售的收盘航次'};
  const have = await itemBalance(client,pointer);
  if (!natural(have)) return {kind:'wait',reason:'商会指针库存未同步'};
  const budget = merchantPointerBudget(ledger,event,options,actor,time,have);
  if (!budget.remaining) return {kind:'wait',reason:'当日、整期或免费针额度不足，按自然航行核对跨日接续'};
  const price = {...merchantSettings(options),mode:options.mode,autoSpeedUp:true,speedUpMode:'deadline',keepPointers:options.keepSpeed};
  const stock = new Map([[pointer,have]]);
  const candidates = ports.flatMap(port => {
    const moving = { ...info, cargo:{ ...cargo, moveToCityId:port.cityId, moveStartTime:time, moveEndTime:time + timing.travelSeconds } };
    const plan = planMerchantSpeed(config,event,moving,radar,stock,price,departAt,{
      actionSeconds:cadence,markets,dailyRemaining:budget.remaining,evening:true});
    if (plan.kind !== 'speed') return [];
    const latestActionAt = plan.evidenceExpiresAt - (plan.afterEndTime - time);
    if (latestActionAt < time) return [];
    return [{kind:'move',city:cargo.cityId,destination:port.cityId,goodsId:port.rareGoodsId,latestActionAt,
      closing:closingDetails(plan),expectedProfit:plan.estimatedProfit,estimated:true,
      label:'收盘前加速航次 · 前往港口 ' + port.cityId + '，预计用针 ' + plan.useNum + ' 枚、可售 ' + plan.saleCount + ' 批'}];
  });
  return candidates.sort((a,b)=>b.expectedProfit-a.expectedProfit || a.closing.pointers-b.closing.pointers || a.destination-b.destination)[0] ??
    {kind:'wait',reason:'收盘前航次的盈利依据、时间或可用指针不足'};
}

function confirmedEveningDeparture(ledger, event, cargo, intent, trades) {
  const records = trades ?? readMerchantJournal(ledger,event);
  return records.some(({expected,after,status}) => status === 'confirmed' && expected?.request === 'TradeMoveRequest' &&
    expected.accelerationReason === 'evening' && expected.start === intent.start && expected.evidenceExpiresAt === intent.evidenceExpiresAt &&
    expected.cargoSignature === intent.cargoSignature && expected.city === intent.city && expected.destination === intent.destination &&
    actorKeys.every(key=>expected[key] === intent[key]) && after?.cargo?.moveStartTime === cargo.moveStartTime &&
    after.cargo.moveToCityId === cargo.moveToCityId);
}

export function merchantArrivalPlan(config,cargo,time,options){
  const duration=Number(param(config,'海商王加速时长'))*60;
  if(!positive(duration)||!positive(cargo?.moveEndTime)||cargo.moveEndTime<=time)return null;
  const start=dayOf(time)*86400-28800;
  const hours=String(param(config,'海商王刷新时间')).split(',').map(Number);
  if(!hours.length||hours.some(h=>!natural(h)||h>23))return null;
  const points=hours.map(h=>start+h*3600).sort((a,b)=>a-b);
  let target;
  if(options.mode==='window'){
    const window=options.arrivalWindowMinutes*60;
    target=points.map(t=>t+window).find(t=>t>time);
  }else if(options.mode==='before')target=points.map(t=>t-1).find(t=>t>time);
  if(!positive(target)||cargo.moveEndTime<=target)return null;
  const count=Math.min(Math.ceil((cargo.moveEndTime-target)/duration),Math.ceil((cargo.moveEndTime-time)/duration));
  return positive(count)?{count,target,arrival:Math.max(time,cargo.moveEndTime-count*duration)}:null;
}
export async function readMerchantPointerAction(client, config, event, info, scope, settings, ledger, context = {}) {
  const options = settings?.merchant, time = clock(client);
  const goalMode = isMerchantGoalMode(options?.mode);
  const dailyClose = regularAcceleration(options) && options.closeAndOvernight === true
    && merchantClosingWindow(config,event,time).active;
  const skip = reason => ({ kind:'none',reason });
  if (!options?.enabled || !options.allowSpeed || ['stable','free'].includes(options.mode) || !positive(limitOrUnlimited(options.speedDailyLimit)))
    return skip('当前规则未允许使用商会指针');
  if (goalMode && !natural(info?.player?.profit)) return skip('本期累计利润未同步');
  if (goalMode && info.player.profit>=MERCHANT_PROFIT_GOAL) return skip('已达 5,000 万，停止用针并继续自然走商');
  if (!info?.cargo || !(info.cargo.moveEndTime > time)) return skip('商船当前未在航行');
  const intel = merchantPointerIntel(config,event,context.radar,time,options.speedUpIntelPorts);
  if (intel?.reason && !goalMode) return {kind:'wait',reason:intel.reason,nextCheckAt:intel.releaseAt,waitFor:'intel'};
  const records = Object.values(ledger?.keyRecords?.({ details:{ scope:[scope, 'merchant-advance:' + scope] } }) ?? {}), cargo = info.cargo;
  if (info.player?.goods?.length === 0 && records.some(({confirmed,details:d}) => {
    const move = d?.expected;
    return confirmed && d.scope === scope && move?.request === 'TradeMoveRequest' && move.emptyRelocation === true &&
      move.city === cargo.cityId && move.destination === cargo.moveToCityId;
  })) return skip('空船换港自然航行，不使用商会指针');
  const overnight = records.some(({confirmed,details:d}) => {
    const move = d?.expected;
    return confirmed && d.scope === scope && move?.request === 'TradeMoveRequest' && positive(move.overnightOpen)
      && move.city === cargo.cityId && move.destination === cargo.moveToCityId
      && Math.abs(cargo.moveStartTime - move.start) <= 3;
  });
  if (overnight) return skip('已确认隔夜航次，自然航行至下一交易日');
  const departure = records.findLast(({confirmed,details:d}) => {
    const e = d?.expected;
    return confirmed && d.scope === scope && e?.request === 'TradeMoveRequest' && e.accelerationReason === 'evening' &&
      positive(e.evidenceExpiresAt) && dayOf(e.evidenceExpiresAt - 1) === dayOf(time) && e.city === cargo.cityId &&
      e.destination === cargo.moveToCityId && cargo.moveStartTime >= e.start - 2 && cargo.moveStartTime <= e.latestDeparture + 2 &&
      actorKeys.every(key=>e[key] && e[key] === exactAutomationId(context.actor?.[key]));
  });
  const evening = departure?.details.expected;
  if (evening) {
    const wait = reason => ({kind:'wait',reason,waitFor:'evening'});
    if (!enabledEvening(options) || evening.evidenceExpiresAt !== merchantTiming(config,event,time).tradeEndTime ||
        !positive(evening.useNum) || evening.cargoSignature !== merchantShipmentKey(info.player?.goods))
      return wait('收盘航次设置、持货或收盘时间已变化');
    try {
      if (!confirmedEveningDeparture(ledger,event,cargo,evening,context.trades)) return wait('收盘航次出航回执待核对');
    } catch { return wait('收盘航次出航回执待核对'); }
  }
  const used = ledger?.snapshot()?.counters ?? {};
  let dailyRemaining = Math.max(0,limitOrUnlimited(options.speedDailyLimit)-(used.merchantSpeedUsed??0));
  if (!dailyRemaining) return skip('商会指针每日使用额度已用完');
  const priceOptions = merchantSettings(options);
  const perPointer = Number(param(config,'海商王加速时长'))*60;
  const usedPointers = records.filter(({details:d}) =>
    d?.scope === 'merchant-advance:'+scope && d.expected?.kind === 'speed' &&
    d.expected.moveStartTime === info.cargo.moveStartTime && d.expected.city === info.cargo.cityId &&
    d.expected.destination === info.cargo.moveToCityId).reduce((sum,{details:d})=>sum+(d.expected.useNum??0),0);
  const stock = await itemBalance(client,pointer);
  if (!natural(stock)) return skip('商会指针余额未同步');
  const budget = goalMode ? merchantPointerBudget(ledger,event,options,context.actor,time,stock) : null;
  if (budget) {
    if (!budget.periodRemaining) return skip('本期总针数已用完，继续自然走商');
    if (options.mode==='eventFree' && !budget.freeRemaining) return skip('暂无已核实的本期免费针，继续自然走商');
    dailyRemaining = budget.remaining;
  }
  const timedArrival = !evening && !dailyClose && ['window','before'].includes(options.mode);
  const arrival = timedArrival ? merchantArrivalPlan(config,cargo,time,options) : null;
  const lastPointer = options.guardLastPointer && positive(perPointer) && info.cargo.moveEndTime - time <= perPointer;
  const model = goalMode || ['optimized','wholeCargo'].includes(options.packing) || ['race','full','finalCargo'].includes(options.mode)
    || lastPointer;
  if (timedArrival && !arrival && !lastPointer) {
    const timing = merchantTiming(config,event,time);
    const saleSeconds = (info.player.goods?.length ?? 0) * merchantActionSeconds(settings,context.actionSeconds);
    // 最后一次刷新后仍可保住来不及自然到港的成交。
    if (!model || !timing.tradingOpen || !saleSeconds || cargo.moveEndTime + saleSeconds < timing.tradeEndTime)
      return skip('自然到港可满足所选时段，或本日已无相应刷新窗口');
  }
  const estimate = count => {
    if (model || evening || dailyClose) return planMerchantSpeed(config,event,info,context.radar,new Map([[pointer,count]]),
       { ...priceOptions,mode:options.mode,targetLevel:options.targetLevel,
         minPurchaseReturnPercent:options.minPurchaseReturnPercent,autoSpeedUp:true,keepPointers:options.keepSpeed,
        speedUpMode:evening || dailyClose ? 'deadline' : ['race','full','finalCargo'].includes(options.mode)?options.mode:priceOptions.speedUpMode,
         guardLastPointer:options.guardLastPointer },time,{ ...context,usedPointers,evening:!!evening,dailyClose,intel,
         arrival:arrival ? { deadline:arrival.target, mode:options.mode } : null,
         dailyLimit:limitOrUnlimited(options.speedDailyLimit),inventory:budget&&Math.max(0,Math.min(stock-options.keepSpeed,budget.periodRemaining,budget.freeRemaining??Infinity)),
        dailyRemaining:evening ? Math.min(dailyRemaining,Math.max(0,evening.useNum-usedPointers)) : dailyRemaining });
    const plan = arrival;
    if (!plan || plan.count > dailyRemaining) return skip('正常到港或每日指针额度已不足');
    if (count-options.keepSpeed < plan.count) return skip('可用指针不足');
    return { kind:'speed',useNum:plan.count,label:'商船加速 '+plan.count+' 枚指针',evidenceExpiresAt:plan.target };
  };
  const candidate = estimate(stock);
  if (candidate.kind === 'speed') {
    const { useNum, expected, evidenceExpiresAt, label } = candidate;
    return { kind:'speed', request:'TradeSpeedRequest', response:'TradeSpeedResponse', body:{useNum},
      counters:{merchantSpeedUsed:useNum}, limits:{merchantSpeedUsed:limitOrUnlimited(options.speedDailyLimit)},
      expected:{...expected,kind:'speed',stockAfter:stock-useNum,end:Math.max(time,cargo.moveEndTime-useNum*perPointer),
        city:cargo.cityId,destination:cargo.moveToCityId,moveStartTime:cargo.moveStartTime,beforeEndTime:cargo.moveEndTime,useNum},
      label, expiresAt:evidenceExpiresAt, ...((evening || dailyClose) && {closing:closingDetails(candidate)}) };
  }
  if (evening) return {...candidate,waitFor:'evening'};
  if (dailyClose || isMerchantPresetMode(options.mode)) return candidate;
  if (!options.buySpeed || !positive(limitOrUnlimited(options.buySpeedDailyLimit)) || !positive(limitOrUnlimited(options.dailyDiamondBudget))
    || !settings.resources?.allowDiamonds) return candidate;
  const price = table(config,'ItemPriceCfg').find(row=>row.itemId==='海商王加速')?.rubyPrice;
  const gameLimit = Number(param(config,'海商王加速日购买上限')), bought = info.player?.buySpeedTimes;
  if (!positive(price) || !positive(gameLimit) || !natural(bought)) return candidate;
  const remaining = Math.min(limitOrUnlimited(options.buySpeedDailyLimit),gameLimit)-Math.max(bought,used.merchantSpeedBought??0);
  if (remaining <= 0) return candidate;
  const proposed = estimate(stock+remaining);
  if (proposed.kind !== 'speed') return candidate;
  const quantity = proposed.useNum+options.keepSpeed-stock, diamonds = quantity*price;
  const resources = settings.resources;
  if (!positive(quantity) || !positive(diamonds) || quantity > remaining
    || (used.diamonds??0)+diamonds > limitOrUnlimited(resources.diamondDailyLimit)
    || (used.merchantDiamonds??0)+diamonds > limitOrUnlimited(options.dailyDiamondBudget)) return skip('指针补购将超过全局或海商王钻石额度');
  const wallet = await read(client,'AllResource'), ruby = wallet.list?.find(row=>row.res===4)?.amount;
  if (!natural(ruby) || ruby-(ledger?.pendingCounters()?.diamonds??0)-diamonds < resources.diamondThreshold)
    return skip('钻石不足或会低于保留量，等待指针');
  return { kind:'buy', request:'TradeBuySpeedItemRequest', response:'TradeBuySpeedItemResponse', body:{buyNum:quantity},
    counters:{merchantSpeedBought:quantity,diamonds,merchantDiamonds:diamonds},
    limits:{merchantSpeedBought:Math.min(limitOrUnlimited(options.buySpeedDailyLimit),gameLimit),diamonds:limitOrUnlimited(resources.diamondDailyLimit),merchantDiamonds:limitOrUnlimited(options.dailyDiamondBudget)},
    minimums:{merchantSpeedBought:bought},
    expected:{kind:'buy',bought:bought+quantity,stockAtLeast:stock+quantity,diamondAfter:ruby-diamonds},
    expiresAt:proposed.evidenceExpiresAt, label:'购买商会指针 '+quantity+' 枚 · '+diamonds+' 钻石',diamonds };
}

export function merchantTargetReached(options,state,ledger,scope,time){
  if(!options?.enabled||!positive(options.profitTarget)||!natural(state.player?.profit))return false;
  let baseline=0;
  if(options.targetPeriod==='day'){
    const key='merchant-baseline:'+scope+':'+dayOf(time);
    let record=ledger?.keyRecord(key);
    if(!record){if(!ledger)throw new Error('无法保存海商王当日起始利润');const ticket=ledger.reserve({}, {}, {},{uniqueKey:key,details:{kind:'merchantBaseline',profit:state.player.profit}});ledger.confirm(ticket);record=ledger.keyRecord(key);}
    baseline=record.details.profit;
    if(!natural(baseline)||baseline>state.player.profit)throw new Error('海商王利润基线变化，请核对活动周期');
  }
  return state.player.profit-baseline>=options.profitTarget;
}
export function merchantFirstTrip(options,state,ledger,scope,time){
  if(!options?.enabled)return null;
  const moves=Object.values(ledger?.keyRecords({details:{scope,'expected.request':'TradeMoveRequest'}})??{})
    .some(r=>r.details?.scope===scope&&r.details.expected?.request==='TradeMoveRequest');
  if(moves||state.player.goods?.length||state.cargo.moveToCityId||state.cargo.moveEndTime>time)return null;
  if(options.firstTrip==='delay'){
    if(!ledger)return '无法保存首趟等待起点';
    const key='merchant-first:'+scope;let record=ledger.keyRecord(key);
    if(!record){const ticket=ledger.reserve({}, {}, {},{uniqueKey:key,details:{kind:'merchantFirst',start:time}});ledger.confirm(ticket);record=ledger.keyRecord(key);}
    const until=record.details.start+options.firstWaitMinutes*60;
    if(time<until)return '首趟等待至 '+new Date(until*1000).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai'});
  }
  return null;
}
const advanceMatch = (expected, state, time) => {
  if (expected.kind === 'speed') {
    if (!expected.beforeEndTime) return state.cargo.moveEndTime <= expected.end;
    if (!positive(expected.moveStartTime)) {
      return state.cargo.cityId === expected.city && state.cargo.moveToCityId === expected.destination
        && positive(state.cargo.moveEndTime) && state.cargo.moveEndTime <= expected.end
        && state.cargo.moveEndTime < expected.beforeEndTime;
    }
    return merchantSpeedMatches({ ...expected, request: 'TradeSpeedRequest', afterEndTime: expected.end }, state, time);
  }
  return expected.kind === 'upgrade' ? state.cargo.cargoLv >= expected.level : state.player.buySpeedTimes >= expected.bought;
};
async function resourcesMatch(client,expected){
  if(expected.stockAfter!=null && await itemBalance(client,'海商王加速')>expected.stockAfter)return false;
  if(expected.stockAtLeast!=null && await itemBalance(client,'海商王加速')<expected.stockAtLeast)return false;
  if(expected.diamondAfter!=null){const wallet=await read(client,'AllResource'),ruby=wallet.list?.find(r=>r.res===4)?.amount;if(!natural(ruby)||ruby!==expected.diamondAfter)return false;}
  return true;
}

export async function readMerchantResourceAction(client, config, event, info, scope, settings, ledger, context = {}) {
  const options = settings?.merchant, time = clock(client);
  const none = reason => ({kind:'none',reason});
  if (!ledger || !options?.enabled) return none('');
  if (options.mode === 'stable') return none(options.upgrade ? '正常航行方案暂停商船升级' : '');
  const pointer = await readMerchantPointerAction(client,config,event,info,scope,settings,ledger,context);
  if (pointer.kind === 'speed' || pointer.kind === 'buy') return pointer;
  const sailing = info.cargo.moveEndTime > time;
  if (pointer.waitFor || options.mode === 'finalCargo' && options.allowSpeed && sailing) return {...pointer,kind:'wait'};
  if (sailing || !options.upgrade) return none(sailing && options.allowSpeed ? pointer.reason : '');
  if (merchantFinalCargoWindow(config,event,time,options)) return none('本期收官时段优先完成买卖，暂缓升船');
  const {cargo,player} = info;
  if (!positive(cargo.cargoLv) || !positive(cargo.cityId) || !natural(cargo.moveEndTime) ||
    cargo.moveToCityId && cargo.moveToCityId !== cargo.cityId) return none('到港状态待确认，暂缓升船');
  if (cargo.cargoLv >= options.targetLevel) return none('商船已达到目标等级');
  const next = table(config,'TradeShipCfg').find(row=>row.lv === cargo.cargoLv + 1);
  const diamonds = next?.upCost?.[1];
  if (!natural(next?.upMoney) || next.upCost?.length !== 2 || next.upCost[0] !== 'RUBY' || !positive(diamonds))
    return none('下一船级或钻石费用待确认');
  if (!natural(player.profit) || player.profit < next.upMoney) return none('累计利润尚未达到下一船级解锁门槛');
  const resources = settings.resources;
  if (!resources?.allowDiamonds) return none('全局钻石权限已关闭');
  if (!positive(limitOrUnlimited(options.dailyDiamondBudget))) return none('海商王每日钻石上限为 0');
  if (!positive(limitOrUnlimited(resources.diamondDailyLimit))) return none('全局钻石每日上限为 0');
  const used = ledger.snapshot({includeFactoryTasks:false}).counters;
  if ((used.diamonds ?? 0) + diamonds > limitOrUnlimited(resources.diamondDailyLimit) ||
    (used.merchantDiamonds ?? 0) + diamonds > limitOrUnlimited(options.dailyDiamondBudget)) return none('升船将超过全局或海商王钻石额度');
  const assessment = !isMerchantPresetMode(options.mode) && ['optimized','wholeCargo'].includes(options.packing)
    ? evaluateMerchantUpgrade(config,event,info,context.market,context.radar,time,{
      settings:{...options, upgradeMaxLevel:options.targetLevel,upgradeDailyDiamondLimit:limitOrUnlimited(options.dailyDiamondBudget)},
      markets:context.markets, actionSeconds:context.actionSeconds,
    }) : null;
  if (assessment && assessment.kind !== 'upgrade') return none(assessment.reason);
  const wallet = await read(client,'AllResource'), ruby = wallet.list?.find(row=>row.res === 4)?.amount;
  if (!natural(ruby) || ruby - (ledger.pendingCounters().diamonds ?? 0) - diamonds < resources.diamondThreshold)
    return none('钻石余额待同步或升船后低于保留量');
  return {kind:'upgrade',request:'TradeCargoUpgradeRequest',response:'TradeCargoUpgradeResponse',body:{},diamonds,
    counters:{diamonds,merchantDiamonds:diamonds},limits:{diamonds:limitOrUnlimited(resources.diamondDailyLimit),merchantDiamonds:limitOrUnlimited(options.dailyDiamondBudget)},
    expected:{kind:'upgrade',level:next.lv,fromLevel:cargo.cargoLv,toLevel:next.lv,diamonds,diamondAfter:ruby-diamonds,
      incrementalProfit:assessment?.incrementalProfit},
    label:assessment?.label ?? '商船升级至 ' + next.lv + ' 级 · ' + diamonds + ' 钻石',expiresAt:assessment?.latestActionAt};
}

// 返回true表示本轮已经执行或必须等待核实；不会在费用不明时猜测发送。
export async function merchantExtras(client,config,ctx,event,info,scope,options,allowed,getState,maySpend=true,{onOutcome,evidenceCurrent,pointerContext,onPointerWait}={}){
  if(!ctx.ledger)return false;
  const actionScope='merchant-advance:'+scope;
  const journalOutcome = async (details, actionKey, status, after, reason) => {
    try {
      const { request, expected, before, attemptedAt, diamondCost } = details;
      await onOutcome?.({ expected: { ...expected, request, period: event.period, startTime: event.startTime },
        before, after, actionKey, attemptedAt, status, reason, actualDiamondSpent: status === 'confirmed' ? diamondCost : undefined });
    } catch { /* 历史记录失败不改变已核对的消费。 */ }
  };
  for(const [key,record]of Object.entries(ctx.ledger.keyRecords({ details:{scope:actionScope}, unconfirmedOnly:true }))){
    if(record.confirmed||record.details?.scope!==actionScope)continue;
    if(advanceMatch(record.details.expected,info,clock(client)) && await resourcesMatch(client,record.details.expected) && allowed()){
      await journalOutcome(record.details, key, 'confirmed', info);
      const { diamondCost, expected } = record.details;
      const debit = positive(diamondCost) && natural(expected.diamondAfter);
      const settled = debit ? { ...record.details, worldId:exactAutomationId(ctx.player?.worldId),
        playerId:exactAutomationId(ctx.player?.playerId), observedDiamondDebit:diamondCost,
        diamondBalanceBefore:expected.diamondAfter+diamondCost } : undefined;
      ctx.ledger.resolveKey(key,true,settled,{expectedPendingId:record.id,
        ...(debit ? {observation:'商船状态与钻石余额回读'} : {})});
      ctx.report({label:ctx.label,ok:true,status:'confirmed',reason:'已核实前次海商王资源操作'});
    }
    else waiting(ctx,'前次海商王资源操作结果待确认，暂停新交易');
    return true;
  }
  if(!maySpend)return false;
  const time=clock(client), day=dayOf(time);
  const settings=ctx.settings?.(),resources=settings?.resources;
  const pointerAction = (state, radar = pointerContext?.radar) => readMerchantPointerAction(client,config,event,state,scope,ctx.settings?.(),ctx.ledger,
    { ...pointerContext,radar,actor:ctx.player });
  let action = await readMerchantResourceAction(client,config,event,info,scope,settings,ctx.ledger,{...pointerContext,actor:ctx.player});
  if (action.kind === 'wait') {
    if (positive(action.nextCheckAt)) onPointerWait?.(action);
    waiting(ctx, action.reason);
    return true;
  }
  if(action.kind==='none')return false;
  const fresh=await getState();
  if(!allowed() || ctx.settings?.()?.merchant!==options || dayOf(clock(client))!==day || hash([info.player,info.cargo])!==hash([fresh.player,fresh.cargo]))return true;
  if (action.kind !== 'upgrade') {
    let radar = pointerContext?.radar;
    if (positive(options.speedUpIntelPorts) || action.closing) {
      radar = await read(client,'TradeGuildRadar').catch(()=>null);
      if (!radar) { waiting(ctx,'联盟商情待同步，暂缓用针'); return true; }
    }
    const verified = await pointerAction(fresh, radar);
    if (!allowed() || verified.kind !== action.kind || hash(verified.body) !== hash(action.body)
      || verified.diamonds !== action.diamonds || verified.expected?.accelerationReason !== action.expected.accelerationReason) {
      waiting(ctx,'航程、到港顺序或指针用量已变化，等待重新核对');
      return true;
    }
    action = verified;
  }
  const key=actionScope+':'+hash([day,info.cargo,action.expected,info.player.buySpeedTimes]);
  if(ctx.ledger.hasKey(key)){waiting(ctx,'海商王本次资源状态已处理，等待刷新');return true;}
  let ticket;
  const details = {scope:actionScope,expected:action.expected,request:action.request,
    before:{ player: info.player, cargo: info.cargo },attemptedAt:time,diamondCost:action.diamonds,
    ...(action.diamonds ? {worldId:exactAutomationId(ctx.player?.worldId),playerId:exactAutomationId(ctx.player?.playerId),
      diamondBalanceBefore:action.expected.diamondAfter+action.diamonds} : {})};
  try{ticket=ctx.ledger.reserve(action.counters,action.limits,action.minimums??{},{uniqueKey:key,details});}catch(error){waiting(ctx,error.message);return false;}
  const pointerBudgetCurrent = () => {
    if (action.kind!=='speed' || !isMerchantGoalMode(options.mode)) return true;
    const budget=merchantPointerBudget(ctx.ledger,event,options,ctx.player,clock(client),
      action.expected.stockAfter+action.body.useNum);
    return (budget.limit===null || budget.used<=budget.limit) &&
      budget.todayUsed<=limitOrUnlimited(options.speedDailyLimit) && (options.mode!=='eventFree'||budget.freeFunded);
  };
  const beforeSend=()=>{if(!allowed()||ctx.settings?.()?.merchant!==options||dayOf(clock(client))!==day
    || (evidenceCurrent && !evidenceCurrent())
    || (positive(action.expiresAt) && clock(client) > action.expiresAt)
    || !pointerBudgetCurrent()
    ||(action.diamonds&&(!ctx.settings()?.resources?.allowDiamonds||ctx.settings()?.resources!==resources)))throw Object.assign(new Error('海商王设置、日期或估算有效期已变化，未发送'),{notSent:true,released:true});return true;};
  try{
    const reply=await client.request(action.request,action.body,action.response,8000,{beforeSend});
    const after=await getState();
    const responseOk=action.kind==='speed'?natural(reply.moveEndTime)&&reply.moveEndTime<=action.expected.end:action.kind==='buy'?reply.buySpeedTimes>=action.expected.bought:reply.cargo?.cargoLv>=action.expected.level;
    if(!responseOk||after.period!==event.period||!advanceMatch(action.expected,after,clock(client))||!await resourcesMatch(client,action.expected))throw new Error('资源操作后状态未确认');
    await journalOutcome(details, key, 'confirmed', after);
    if(action.diamonds)ctx.ledger.confirm(ticket,{diamonds:action.diamonds},{observation:'商船状态与钻石余额回读'});
    else ctx.ledger.confirm(ticket);
    ctx.report({label:action.label,ok:true,status:'confirmed'});
  }catch(error){
    const rejected=error.notSent||(error.prompt&&error.request===action.request);
    if(rejected)ctx.ledger.cancel(ticket);
    const status = error.notSent ? 'notSent' : rejected ? 'rejected' : 'unknown';
    await journalOutcome(details, key, status, undefined, error.message);
    ctx.report({label:action.label,ok:false,status,error:error.message});
  }
  return true;
}
