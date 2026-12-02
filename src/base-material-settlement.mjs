import { randomUUID } from 'node:crypto';
import { AutomationSkip, exactAutomationId } from './automation-policy.mjs';
import { currentBaseMaterialSpends } from './order-material-check.mjs';
import { createUsageLedger } from './automation-settings.mjs';
import { normalize } from './worlds.mjs';

const integer = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const clock = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
const role = player => ({ worldId: exactAutomationId(player?.worldId), playerId: exactAutomationId(player?.playerId) });
const sameRole = (left, right) => left.worldId === right.worldId && left.playerId === right.playerId;
const validHeroes = ids => Array.isArray(ids) && ids.length && ids.every(id => typeof id === 'string' && id)
  && new Set(ids).size === ids.length;
const titles = { farmPlant: '播种', museumStart: '探宝派遣' };

export function baseMaterialLedger(player, ledger) {
  if (ledger) return ledger;
  const { worldId, playerId } = role(player);
  return worldId && playerId ? createUsageLedger('base-material:' + worldId + ':' + playerId) : null;
}

async function readState(client, kind, timeout) {
  const farm = kind === 'farmPlant';
  const request = farm ? 'OnWaterRequest' : 'MuseumInfoRequest';
  const response = farm ? 'OnWaterResponse' : 'MuseumInfoResponse';
  const data = normalize(await client.request(request, {}, response, timeout));
  const rows = farm ? data?.building : data?.exploreStages;
  const id = farm ? 'buildingId' : 'stageId';
  if (!Array.isArray(rows) || rows.some(row => farm ? typeof row?.[id] !== 'string' || !row[id] : !integer(row?.[id], 1))
    || new Set(rows.map(row => row[id])).size !== rows.length) throw Error(titles[kind] + '状态未完整返回');
  return { data, rows };
}

async function readInventory(client, timeout) {
  const bag = await client.request('AllItemRequest', {}, 'AllItemResponse', timeout);
  if (!Array.isArray(bag?.items)) throw Error('材料库存未完整返回');
  const stock = new Map();
  for (const item of normalize(bag.items)) {
    const id = item?.itemId ?? item?.id;
    if (typeof id !== 'string' || !id || stock.has(id) || !integer(item.num)) throw Error('材料库存数据缺失或重复');
    stock.set(id, item.num);
  }
  return stock;
}

function confirmedBy(details, rows) {
  if (details.kind === 'farmPlant') return details.plots.every(({ buildingId, productId }) => {
    const plot = rows.find(row => row.buildingId === buildingId);
    const farm = plot?.farm;
    return integer(plot?.level, 1) && farm?.productId === productId && integer(farm.plantTime, details.startedAt)
      && integer(farm.ripeTime, farm.plantTime);
  });
  const trip = rows.find(row => row.stageId === details.stageId)?.expedition;
  return trip && integer(trip.startTime, details.startedAt) && integer(trip.endTime, trip.startTime + 1)
    && trip.factor === details.factor && validHeroes(trip.heroIds) && trip.heroIds.length === details.heroIds.length
    && details.heroIds.every(id => trip.heroIds.includes(id));
}

export async function reconcileBaseMaterialSpends(client, player, ledger, { enabled = () => true, timeout = 8000, materialIds } = {}) {
  const actor = role(player);
  const records = await currentBaseMaterialSpends(client, player, ledger, {enabled, materialIds, persist:true});
  const pending = records.filter(([, record]) =>
    Object.hasOwn(titles, record.details.kind) && (!materialIds || record.details.materials.some(id => materialIds.has(id))));
  if (!pending.length) return;
  const current = () => enabled() && client.connected !== false && sameRole(actor, role(player));
  const ready = [];
  for (const kind of Object.keys(titles)) {
    const entries = pending.filter(([, record]) => record.details.kind === kind);
    if (!entries.length || !current()) continue;
    let rows;
    if (entries.some(([, record]) => !record.details.observed)) {
      try { ({ rows } = await readState(client, kind, timeout)); } catch { /* 保留未核实的记录。 */ }
    }
    if (!current()) return;
    for (const [key, record] of entries) {
      if (!record.details.observed && !(rows && confirmedBy(record.details, rows))) continue;
      if (!ledger.hasKey(key)) continue;
      if (!record.details.observed) ledger.updateKeyDetails(key, { ...record.details, observed: true });
      ready.push(record);
    }
  }
  if (!ready.length || !current()) return;
  try { await readInventory(client, timeout); } catch { return; }
  if (current()) for (const record of ready) ledger.cancel({ id: record.id });
}

function expectedSpend(step, state) {
  if (step.request === 'FarmPlantRequest') {
    const plots = step.body?.args;
    if (!Array.isArray(plots) || !plots.length || plots.some(plot =>
      typeof plot?.buildingId !== 'string' || !plot.buildingId || typeof plot.productId !== 'string' || !plot.productId)
      || new Set(plots.map(plot => plot.buildingId)).size !== plots.length) throw new AutomationSkip('播种地块或作物未确认');
    if (state.data.autoFarming === true) throw new AutomationSkip('游戏内自动种植已开启');
    for (const { buildingId } of plots) {
      const plot = state.rows.find(row => row.buildingId === buildingId);
      if (!integer(plot?.level, 1) || plot.buildStartTime > 0 || plot.buildFinishTime > 0 ||
        (plot.farm != null && (typeof plot.farm !== 'object' || (plot.farm.productId != null && typeof plot.farm.productId !== 'string'))) ||
        plot.farm?.productId) throw new AutomationSkip('播种地块已占用、在建或状态未确认');
    }
    return { kind: 'farmPlant', plots: plots.map(({ buildingId, productId }) => ({ buildingId, productId })) };
  }
  const { stageId, factor, heroIds } = step.body ?? {};
  if (!integer(stageId, 1) || !integer(factor, 1) || !validHeroes(heroIds)) throw new AutomationSkip('探宝地图、英雄或倍率未确认');
  const stage = state.rows.find(row => row.stageId === stageId);
  if (!stage || (stage.expedition?.endTime ?? 0) !== 0) throw new AutomationSkip('探宝地图已占用或未同步');
  const active = state.rows.filter(row => row.expedition?.endTime > 0);
  if (active.some(row => !validHeroes(row.expedition.heroIds) || row.expedition.heroIds.some(id => heroIds.includes(id)))) {
    throw new AutomationSkip('探宝队伍已占用或未同步');
  }
  return { kind: 'museumStart', stageId, factor, heroIds: [...heroIds] };
}

function materialCosts(step, state, details, config) {
  const costs = new Map();
  for (const { id, num } of step.costs ?? []) {
    if (typeof id !== 'string' || !id || !integer(num, 1) || !integer((costs.get(id) ?? 0) + num, 1)) {
      throw new AutomationSkip('材料消耗未确认');
    }
    costs.set(id, (costs.get(id) ?? 0) + num);
  }
  const expected = new Map();
  if (details.kind === 'farmPlant') {
    const rows = config?.tables?.FarmlandPlantCfg?.data ?? [];
    for (const { productId } of details.plots) {
      const matches = rows.filter(row => row.id === productId);
      const [id, num] = matches[0]?.material ?? [];
      if (matches.length !== 1 || typeof id !== 'string' || !id || !integer(num, 1)) throw new AutomationSkip('作物种子消耗未确认');
      expected.set(id, (expected.get(id) ?? 0) + num);
    }
  } else {
    const assets = state.rows.find(row => row.stageId === details.stageId)?.expedition?.cost?.asset;
    if (!Array.isArray(assets) || !assets.length) throw new AutomationSkip('探宝材料消耗未确认');
    for (const { id, num, type } of assets) {
      if (typeof id !== 'string' || !id || (type != null && type !== 0) || !integer(num * details.factor, 1) || !integer(num, 1)) {
        throw new AutomationSkip('探宝材料消耗未确认');
      }
      expected.set(id, (expected.get(id) ?? 0) + num * details.factor);
    }
  }
  if (costs.size !== expected.size || [...expected].some(([id, num]) => costs.get(id) !== num)) throw new AutomationSkip('所需材料已变化，等待重算');
  return costs;
}

export async function executeBaseMaterialSpend(client, protocol, step, { player, ledger, config, enabled, timeout = 15000 }) {
  const kind = step.request === 'FarmPlantRequest' ? 'farmPlant' : 'museumStart';
  const response = kind === 'farmPlant' ? 'OkResponse' : 'MuseumStartExploreResponse';
  const actor = role(player);
  if (!ledger || !actor.worldId || !actor.playerId) throw new AutomationSkip('材料扣款记录或角色身份未确认');
  const read = kind === 'farmPlant' ? ['OnWaterRequest', 'OnWaterResponse'] : ['MuseumInfoRequest', 'MuseumInfoResponse'];
  if (![step.request, response, ...read, 'AllItemRequest', 'AllItemResponse'].every(name => protocol[name])) {
    throw new AutomationSkip('当前协议无法完整核对' + titles[kind]);
  }
  const current = () => enabled() && client.connected !== false && sameRole(actor, role(player));
  const startedAt = clock(client);
  const state = await readState(client, kind, timeout);
  if (!current()) throw new AutomationSkip('操作已暂停或角色已变化');
  const details = expectedSpend(step, state);
  const costs = materialCosts(step, state, details, config);
  const stock = await readInventory(client, timeout);
  if (!current()) throw new AutomationSkip('操作已暂停或角色已变化');
  const records = await currentBaseMaterialSpends(client, player, ledger, {enabled:current, materialIds:new Set(costs.keys()), persist:true});
  const conflict = records.some(([, record]) => {
    const prior = record.details;
    return prior.materials.some(id => costs.has(id)) ||
      (details.kind === 'farmPlant' && prior.kind === 'farmPlant' && prior.plots.some(p => details.plots.some(q => q.buildingId === p.buildingId))) ||
      (details.kind === 'museumStart' && prior.kind === 'museumStart' && (prior.stageId === details.stageId || prior.heroIds.some(id => details.heroIds.includes(id))));
  });
  if (conflict) throw new AutomationSkip('上次操作的地块、队伍或用料待确认');
  if ([...costs].some(([id, num]) => (stock.get(id) ?? 0) < num)) throw new AutomationSkip('本次所需材料不足');
  const key = 'base-material:' + randomUUID();
  const ticket = ledger.reserve({}, {}, {}, { uniqueKey: key, details: { ...actor, ...details, startedAt, materials: [...costs.keys()] } });
  let body;
  try {
    body = await client.request(step.request, step.body, response, timeout, { beforeSend: current });
  } catch (error) {
    if (error.notSent || (error.prompt && error.request === step.request)) {
      ledger.cancel(ticket);
      throw error;
    }
  }
  try { await reconcileBaseMaterialSpends(client, player, ledger, { enabled: current, timeout, materialIds: new Set(costs.keys()) }); }
  catch { /* 保留未核实的记录供下轮读取。 */ }
  if (!ledger.hasKey(key)) return { ok: true, status: 'confirmed', reason: '已回读确认' + titles[kind] + '及材料库存', body };
  return { ok: false, status: 'unknown', reason: titles[kind] + '结果待确认，保留相关材料', error: '未取得可核对的目标与材料状态' };
}
