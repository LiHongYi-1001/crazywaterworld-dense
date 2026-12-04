export const MERCHANT_PROFIT_GOAL = 50_000_000;

// 走商模板参照 crazywaterworld 27c4347，消费由本控制台的钻石权限与预算控制。
const common = {
  enabled:true, packing:'wholeCargo', firstTrip:'immediate', firstWaitMinutes:0,
  shareFirstReport:false, shareOnArrival:true, closeAndOvernight:true, eveningVoyage:false,
  upgrade:true, targetLevel:5, buySpeed:false, buySpeedDailyLimit:0, guardLastPointer:false,
  profitTarget:0, targetPeriod:'event', closeout:'sell', minDiscountPercent:0,
  minPurchaseReturnPercent:5, knownPortChains:true, monitorSeconds:10, speedUpMaxPerLeg:4,
  estimateDiscountPercent:10, speedUpIntelPorts:0,
};

export const MERCHANT_PRESETS = [
  { label:'免费跑船', detail:'自然航行，累计利润解锁后逐级升船。',
    rules:{...common,mode:'free',allowSpeed:false,speedDailyLimit:0,speedPeriodLimit:0} },
  { label:'仅用本期免费针', detail:'凭已确认的免费奖励和库存用针，保留原有指针。',
    rules:{...common,mode:'eventFree',allowSpeed:true,speedDailyLimit:100,speedPeriodLimit:-1,estimateDiscountPercent:7} },
  { label:'冲刺 5,000 万（达标优先）', detail:'前期加速回款升船，末日优先完成载货成交。达标后自然走商。',
    rules:{...common,mode:'targetFirst',allowSpeed:true,speedDailyLimit:100,speedPeriodLimit:220,speedUpIntelPorts:12} },
];

export function merchantSprintUpgradeCost(config) {
  const ships = config?.tables?.TradeShipCfg?.data;
  if (!Array.isArray(ships)) return null;
  let total = 0;
  for (let level = 2; level <= common.targetLevel; level++) {
    const rows = ships.filter(ship => ship?.lv === level);
    const cost = rows[0]?.upCost;
    if (rows.length !== 1 || !Array.isArray(cost) || cost.length !== 2 || cost[0] !== 'RUBY' ||
      !Number.isSafeInteger(cost[1]) || cost[1] <= 0) return null;
    total += cost[1];
  }
  return Number.isSafeInteger(total) ? total : null;
}

export const isMerchantPresetMode = mode => mode === 'free' || mode === 'eventFree' || mode === 'targetFirst';
export const isMerchantGoalMode = mode => mode === 'eventFree' || mode === 'targetFirst';
