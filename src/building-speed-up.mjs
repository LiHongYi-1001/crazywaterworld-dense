import { limitOrUnlimited } from './configured-limits.mjs';
import { createActionGuard, finishManualSpend, resourceReserve, usageLimits } from './automation-policy.mjs';
import { readSpendState } from './spend-evidence.mjs';
import { SPEED_UP_ITEM, SPEED_UP_ITEM_TYPE } from './world.mjs';

const request = 'SpeedUpUpgradeBuildingRequest';
const integer = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const clock = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);

function diamondCost(config, minutes) {
  // 当前建筑费率各档相同，无需依据其他类型的累计加速时长推算报价。
  const tiers = config?.tables?.SpeedUpRubyCfg?.data;
  const rate = tiers?.[0]?.buildingUp;
  if (!Number.isFinite(rate) || rate <= 0 || !tiers.every(tier => tier.buildingUp === rate)) return null;
  const cost = Math.ceil(minutes * rate);
  return integer(cost, 1) ? cost : null;
}

export async function readBuildingSpeedUp(client, config, settings, ledger, buildingId) {
  const water = await readSpendState(client, 'OnWater');
  const matches = Array.isArray(water?.building) ? water.building.filter(row => row.buildingId === buildingId) : [];
  const row = matches?.length === 1 ? matches[0] : null;
  if (!row || !integer(row.level) || !integer(row.buildFinishTime, 1) || !integer(row.buildStartTime ?? 0)) {
    throw Error('未找到正在建设或升级的建筑，请刷新基地数据');
  }
  const [bag, resources] = await Promise.all([
    readSpendState(client, 'AllItem').catch(() => null),
    settings.resources.allowDiamonds ? readSpendState(client, 'AllResource').catch(() => null) : null,
  ]);
  const remaining = row.buildFinishTime - clock(client);
  if (remaining <= 0) throw Error('该建筑已到完工时间，请刷新基地数据');
  const target = { buildingId, level:row.level, startAt:row.buildStartTime ?? 0, finishAt:row.buildFinishTime };
  const itemRows = Array.isArray(bag?.items) ? bag.items.filter(item => (item.itemId ?? item.id) === SPEED_UP_ITEM) : null;
  const itemStock = itemRows?.length === 0 ? 0 : itemRows?.length === 1 ? itemRows[0].num : null;
  const minutes = Math.ceil(remaining / 60);
  const reserve = resourceReserve(settings, SPEED_UP_ITEM);
  const available = integer(itemStock) ? Math.max(0, itemStock - reserve) : null;
  const acceleratorQuota = { stock: integer(itemStock) ? itemStock : null, reserve, available };
  const items = available === null ? null : Math.min(minutes, available);
  const rubyRows = Array.isArray(resources?.list) ? resources.list.filter(item => item.res === 4) : null;
  const rubyStock = rubyRows?.length === 1 ? rubyRows[0].amount : null;
  const diamonds = diamondCost(config, minutes);
  const diamondQuota = { used:ledger.snapshot().counters.diamonds ?? 0, limit:limitOrUnlimited(settings.resources.diamondDailyLimit) };
  let diamondReason = '';
  if (!settings.resources.allowDiamonds) diamondReason = '钻石总开关已关闭';
  else if (diamonds == null) diamondReason = '建筑钻石费用未同步';
  else if (!integer(rubyStock)) diamondReason = '钻石余额未同步';
  else if (rubyStock - diamonds < resourceReserve(settings, 'RUBY')) diamondReason = '钻石不足或低于保留量';
  else if (diamondQuota.used + diamonds > usageLimits(settings).diamonds) diamondReason = '超过今日钻石额度';
  return { target, diamondQuota, acceleratorQuota, options: [
    { mode:'diamond', cost:diamonds, reason:diamondReason },
    { mode:'item', cost:items, reason:items == null ? '加速器库存未同步' : items === 0 ? '没有可用的加速器' : '' },
  ] };
}

export async function speedUpBuilding(client, config, player, ledger, getSettings, enabled, payload, flow) {
  const { buildingId, level, startAt, finishAt, mode, maxCost } = payload;
  if (!integer(level) || !integer(startAt) || !integer(finishAt, 1) || !integer(maxCost, 1) || !['diamond','item'].includes(mode)) {
    throw Error('加速选项不完整，请重新打开加速窗口');
  }
  if (!enabled()) throw Error('账号连接已变化，请刷新后再试');
  const settings = getSettings();
  const quote = await readBuildingSpeedUp(client, config, settings, ledger, buildingId);
  if (level !== quote.target.level || startAt !== quote.target.startAt || finishAt !== quote.target.finishAt) {
    throw Error('在建任务已变化，请重新打开加速窗口');
  }
  const option = quote.options.find(entry => entry.mode === mode);
  if (option.reason) throw Error(option.reason);
  if (option.cost > maxCost) throw Error('费用已变化，请重新确认');
  const useItem = mode === 'item';
  const step = {
    kind:'manualBuildingSpeedUp', request,
    manualOperation:flow?.id,
    body:{ buildingId, speedUp:{ type:useItem ? SPEED_UP_ITEM_TYPE : 1, useNum:useItem ? option.cost : 0 } },
    costs:[{ id:useItem ? SPEED_UP_ITEM : 'RUBY', num:option.cost }],
    verify:{ buildingSpeedUp:{ level, startAt, finishAt } },
  };
  const current = () => enabled() && getSettings() === settings;
  const guard = createActionGuard(client, getSettings, ledger, { player, enabled:current });
  const ticket = await guard.before(step);
  if (!ticket?.spendKey) {
    await guard.cancel(step, ticket);
    throw Error('未能记录本次加速费用，请刷新后再试');
  }
  const beforeSend = () => current() && ticket.beforeSend() && clock(client) < finishAt;
  let error;
  try { await client.sendWatch(request, step.body, { window:600, beforeSend }); }
  catch (cause) { error = cause; }
  const action = useItem ? '加速器加速' : '钻石加速';
  return finishManualSpend(guard,step,ticket,error,flow,outcome => ({
    ...outcome,label:buildingId + ' · ' + action + (outcome.ok ? '已确认' : '结果待核验'),
  }));
}
