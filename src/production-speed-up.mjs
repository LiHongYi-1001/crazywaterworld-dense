import { createActionGuard, finishManualSpend, resourceReserve } from './automation-policy.mjs';
import { factoryProductionSnapshot, readSpendState } from './spend-evidence.mjs';
import { SPEED_UP_ITEM, SPEED_UP_ITEM_TYPE } from './world.mjs';

const integer = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const secondsLeft = (client, target) => target.finishAt - (Date.now() + (client.serverClockOffsetMs || 0)) / 1000;

export async function readProductionSpeedUp(client, protocol, settings, input) {
  const { kind, buildingId, productId, finishAt, index, plantTime } = input;
  const farm = kind === 'farm';
  if ((!farm && kind !== 'factory') || typeof buildingId !== 'string' || !buildingId || buildingId.length > 80
      || typeof productId !== 'string' || !productId || productId.length > 80 || !integer(finishAt, 1)
      || (farm ? !integer(plantTime, 1) : !integer(index) || index > 2147483647)) {
    throw Error('请刷新后选择正在生产的格子或生长中的农田');
  }
  if (!protocol?.[farm ? 'FarmSpeedUpRequest' : 'SpeedUpFactoryProduceRequest']) throw Error('当前游戏协议不支持这项加速');
  const [water, bag] = await Promise.all([readSpendState(client, 'OnWater'), readSpendState(client, 'AllItem')]);
  const target = { kind, buildingId, productId, finishAt, ...(farm ? { plantTime } : { index }) };
  if (farm) {
    const buildings = Array.isArray(water?.building) ? water.building.filter(row => row?.buildingId === buildingId) : [];
    const plot = buildings?.length === 1 && buildings[0].level > 0 ? buildings[0].farm : null;
    if (!plot || plot.productId !== productId || plot.plantTime !== plantTime || plot.ripeTime !== finishAt) {
      throw Error('农田作物已变化，请刷新基地数据');
    }
  } else {
    const job = factoryProductionSnapshot(water, buildingId)?.queue.find(row => row.idx === index);
    if (!job || job.productId !== productId || job.finishTime !== finishAt) throw Error('工厂任务已变化，请刷新基地数据');
  }
  const remaining = secondsLeft(client, target);
  if (!(remaining > 0)) throw Error('任务已到结束时间，请刷新基地数据');
  const items = Array.isArray(bag?.items) ? bag.items.filter(item => (item.itemId ?? item.id) === SPEED_UP_ITEM) : null;
  const stock = items?.length === 0 ? 0 : items?.length === 1 && integer(items[0].num) ? items[0].num : null;
  if (stock === null) throw Error('加速器库存尚未同步');
  const reserve = resourceReserve(settings, SPEED_UP_ITEM);
  return { target, stock, reserve, cost: Math.min(Math.ceil(remaining / 60), Math.max(0, stock - reserve)) };
}

export async function speedUpProduction(client, protocol, player, ledger, getSettings, enabled, payload, flow) {
  if (!integer(payload.maxCost, 1)) throw Error('加速费用未确认，请重新打开加速窗口');
  if (!enabled()) throw Error('账号连接已变化，请刷新后再试');
  const settings = getSettings();
  const { target, cost } = await readProductionSpeedUp(client, protocol, settings, payload);
  if (!cost) throw Error('没有可用的加速器');
  if (cost > payload.maxCost) throw Error('费用已变化，请重新确认');

  const { kind, buildingId, productId, finishAt, plantTime, index } = target;
  const farm = kind === 'farm';
  const request = farm ? 'FarmSpeedUpRequest' : 'SpeedUpFactoryProduceRequest';
  const speedUp = { type: SPEED_UP_ITEM_TYPE, useNum: cost };
  const step = {
    kind: 'manualProductionSpeedUp', request,
    manualOperation:flow?.id,
    body: farm ? { buildingId, param: speedUp } : { buildingId, index, speedUp },
    verify: { productId, finishTime: finishAt, ...(farm ? { plantTime } : {}) },
    costs: [{ id: SPEED_UP_ITEM, num: cost }],
  };
  const current = () => enabled() && getSettings() === settings;
  const guard = createActionGuard(client, getSettings, ledger, { player, enabled: current });
  const ticket = await guard.before(step);
  if (!ticket?.spendKey) {
    await guard.cancel(step, ticket);
    throw Error('未能记录本次加速费用，请刷新后再试');
  }
  const beforeSend = () => {
    const remaining = secondsLeft(client, target);
    return current() && ticket.beforeSend() && remaining > 0 && cost <= Math.ceil(remaining / 60);
  };
  let error;
  try { await client.sendWatch(request, step.body, { window: 600, beforeSend }); }
  catch (cause) { error = cause; }
  const result = await finishManualSpend(guard,step,ticket,error,flow,outcome => {
    if (flow && !farm && outcome.ok && enabled()) client.emit?.('factoryProductionChanged',{buildingId});
    return {...outcome,label:buildingId + ' · ' + (outcome.ok ? '已确认加速，使用 ' + cost + ' 个加速器' : '加速结果待核验')};
  });
  if (!farm && enabled() && (result.ok || result.status === 'unknown')) {
    client.emit?.('factoryProductionChanged', { buildingId });
  }
  return result;
}
