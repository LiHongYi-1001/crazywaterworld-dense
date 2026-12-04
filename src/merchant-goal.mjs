import { dayOf, natural, positive } from './activity-actions.mjs';
import { merchantTiming } from './merchant-planner.mjs';
import { MERCHANT_PROFIT_GOAL } from './merchant-presets.mjs';

// 一程先采购、出航，再逐批出售。每个交易日各自截断，夜间时间不计入可跑航次。
function completedTrips(window, ready, purchaseCutoff, cycle, step, batches, pins, perPin, legPins, travel) {
  const end = window.tradeEndTime - ready - 1;
  const buy = purchaseCutoff - ready - batches*step - 1;
  if (end <= 0 || buy < 0) return 0;
  const perLeg = Math.min(legPins*perPin,Math.max(0,travel-step));
  const fullPins = Math.floor(perLeg/perPin), partial = perLeg%perPin;
  const needPins = (seconds, full) => seconds <= full*perPin
    ? Math.ceil(seconds/perPin) : partial ? full+Math.ceil((seconds-full*perPin)/partial) : Infinity;
  let low = 0, high = Math.floor((end+pins*perPin)/cycle);
  while (low < high) {
    const trips = Math.ceil((low+high)/2);
    const buyTime = Math.max(0,(trips-1)*cycle-buy);
    const closeTime = Math.max(0,trips*cycle-end);
    const early = needPins(buyTime,(trips-1)*fullPins);
    const full = Math.min(early,(trips-1)*fullPins);
    const saved = full*perPin+(early-full)*partial;
    const total = early+needPins(Math.max(0,closeTime-saved),trips*fullPins-full);
    if (buyTime <= (trips-1)*perLeg && closeTime <= trips*perLeg && total <= pins) low=trips;
    else high=trips-1;
  }
  return low;
}

export function merchantGoalAcceleration({ config,event,state,time,deadline,gains,actionSeconds,available,perPointer,
  voyageSeconds,maxPerLeg,dailyRemaining,dailyLimit,inventory,liquidationMinutes=120 }) {
  const gap = MERCHANT_PROFIT_GOAL-state.player.profit;
  const ordered = [...gains].sort((a,b)=>b-a);
  const tripProfit = ordered.reduce((sum,value)=>sum+value,0);
  if (!positive(gap) || !positive(tripProfit) || !positive(actionSeconds) || !positive(perPointer)) return null;
  const batches = ordered.length, cycle = voyageSeconds+(batches*2+1)*actionSeconds;
  const lastDay = dayOf(event.endTime-1), today = dayOf(time);
  const cutoff = event.endTime-liquidationMinutes*60;
  const windows = [];
  for(let day=today;day<=Math.min(lastDay,today+7);day++){
    const window = merchantTiming(config,event,day*86400-28800);
    if (window.tradeStartTime < window.tradeEndTime) windows.push(window);
  }
  const sell = arrival => {
    let remaining = batches, realized = 0, ready = arrival, todayCount = 0;
    for (const [index,window] of windows.entries()) {
      const start = Math.max(ready,window.tradeStartTime);
      const canSell = Math.max(0,Math.floor((window.tradeEndTime-start-1)/actionSeconds));
      const count = Math.min(canSell,remaining);
      if (!count) continue;
      const offset = batches-remaining;
      realized += ordered.slice(offset,offset+count).reduce((sum,value)=>sum+value,0);
      if(index===0)todayCount=count;
      remaining -= count;
      ready = start+count*actionSeconds;
      if (!remaining) break;
    }
    return {realized,ready:remaining?event.endTime:ready,todayCount};
  };
  const forecast = (ready, pins=0, futurePins=0) => windows.reduce((sum,window,index)=>sum+completedTrips(
    window,Math.max(ready,window.tradeStartTime),cutoff,cycle,actionSeconds,batches,index===0?pins:index===1?futurePins:0,
    perPointer,maxPerLeg,voyageSeconds),0);
  const outcome = amount => {
    const arrival = Math.max(time+(amount?actionSeconds:0),state.cargo.moveEndTime-amount*perPointer);
    const sale = sell(arrival);
    const naturalTrips = forecast(sale.ready);
    let trips = naturalTrips;
    if (windows.length<=2 && natural(inventory) && natural(dailyLimit)) {
      const usable = Math.max(0,inventory-amount);
      const maxTripsWithPins = Math.ceil((deadline-time)/Math.max(actionSeconds,cycle-maxPerLeg*perPointer));
      const todayBudget = Math.min(usable,Math.max(0,dailyRemaining-amount),maxTripsWithPins*maxPerLeg);
      for (let pins=0;pins<=todayBudget;pins++)
        trips = Math.max(trips,forecast(sale.ready,pins,Math.min(usable-pins,dailyLimit)));
    }
    return {amount,arrival,sale,naturalProfit:sale.realized+naturalTrips*tripProfit,
      progress:Math.min(gap,sale.realized+trips*tripProfit)};
  };
  const baseline = outcome(0);
  if (baseline.naturalProfit>=gap) return {kind:'none',reason:'预计自然航次已能覆盖利润缺口，保留指针'};
  const candidates = [];
  for(let amount=1;amount<=available;amount++){
    const next = outcome(amount);
    const gain = next.progress-baseline.progress;
    if (gain>0 && next.sale.todayCount>0 && next.arrival+next.sale.todayCount*actionSeconds<deadline)
      candidates.push({...next,gain,reachesGoal:next.progress>=gap});
  }
  candidates.sort((a,b)=>Number(b.reachesGoal)-Number(a.reachesGoal) ||
    (a.reachesGoal?a.amount-b.amount:b.gain/b.amount-a.gain/a.amount) || b.gain-a.gain || a.amount-b.amount);
  return candidates[0] ?? {kind:'none',reason:'本程用针不会多完成预计成交或航次，保留指针'};
}
