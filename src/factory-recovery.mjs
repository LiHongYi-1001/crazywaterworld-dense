import { pendingBaseMaterialSpends, exactAutomationId } from './automation-policy.mjs';
import { confirmsSpend, factoryDeferralAlreadyQueued, factoryProductionSnapshot, petProductionSnapshot, readSpendState } from './spend-evidence.mjs';
import { normalize } from './worlds.mjs';
import { factorySpeedBatchEnded } from './automation-settings.mjs';

const integer = value => Number.isSafeInteger(value) && value >= 0;
const validId = value => typeof value === 'string' && value.length > 0;
const RECOVERY_DELAY = 120000;

function factorySnapshot(water, details) {
  const { evidence } = details;
  const state = factoryProductionSnapshot(water, evidence.body.buildingId);
  if (!state) return null;
  const { building: b, queue } = state, f = b.factory, capacity = evidence.verify?.capacity;
  if (f.autoProductId != null && typeof f.autoProductId !== 'string') return null;
  if (evidence.request !== 'SpeedUpFactoryProduceRequest' && (b.buildStartTime || b.buildFinishTime
      || !integer(capacity) || !capacity || queue.length > capacity)) return null;
  return { buildingId: b.buildingId, level:b.level, capacity, queue, finished: f.finishedProducts,
    nativeTarget: f.autoProductId ?? '', autoProduceForever: !!water.autoProduceForever,
    autoProduceEndTime: water.autoProduceEndTime ?? 0 };
}

async function inventory(client) {
  const bag = normalize(await client.request('AllItemRequest', {}, 'AllItemResponse', 8000));
  if (!Array.isArray(bag?.items)) throw Error('库存未同步');
  const stock = new Map();
  for (const row of bag.items) {
    const id = row.itemId ?? row.id;
    if (!validId(id) || !integer(row.num) || stock.has(id)) throw Error('库存不完整');
    stock.set(id, row.num);
  }
  return stock;
}

export async function syncProductionAfterHandoff(client, player, ledger, { enabled = () => true } = {}) {
  const worldId = exactAutomationId(player?.worldId), playerId = exactAutomationId(player?.playerId);
  const epoch = client.connectionEpoch;
  const check = () => {
    if (!enabled() || !client.connected || client.connectionEpoch !== epoch) throw Error('账号或连接已变化，生产同步已取消');
    if (!worldId || !playerId || worldId !== exactAutomationId(player?.worldId) || playerId !== exactAutomationId(player?.playerId))
      throw Error('无法确认当前角色，生产同步已取消');
  };
  check();
  const pending = pendingBaseMaterialSpends(ledger, player);
  const petFeeds = new Map((ledger.petFeedHandoffCandidates?.(worldId, playerId) ?? []).map(row => [row.key, row]));
  const water = await readSpendState(client, 'OnWater');
  check();
  const buildings = new Map();
  if (!Array.isArray(water?.building)) throw Error('基地建筑状态未完整返回');
  for (const row of water.building) {
    if (!validId(row?.buildingId) || !integer(row.level ?? 0) || buildings.has(row.buildingId)) throw Error('建筑状态缺失或重复');
    buildings.set(row.buildingId, row);
  }
  const stock = await inventory(client);
  check();
  const snapshots = [];
  const verifiedRooms = new Map();
  for (const [key, record] of pending) {
    const details = record.details, evidence = details.evidence;
    let snapshot;
    if (details.kind === 'farmPlant') {
      if (!details.plots?.length) throw Error('历史播种记录缺少地块');
      const plots = details.plots.map(({ buildingId }) => {
        const row = buildings.get(buildingId), farm = row?.farm;
        const productId = farm?.productId ?? '', plantTime = farm?.plantTime ?? 0, ripeTime = farm?.ripeTime ?? 0;
        if (!row?.level || (farm != null && (typeof farm !== 'object' || Array.isArray(farm)))
          || typeof productId !== 'string' || !integer(plantTime) || !integer(ripeTime)
          || (productId ? plantTime === 0 || ripeTime < plantTime : plantTime !== 0 || ripeTime !== 0))
          throw Error('农田状态不完整：' + buildingId);
        return { buildingId, productId, plantTime, ripeTime };
      });
      snapshot = { plots };
    } else if (details.kind === 'baseSpend' && evidence?.request === 'StartFactoryProduceRequest') {
      const buildingId = evidence.body?.buildingId;
      const current = factoryProductionSnapshot(water, buildingId);
      if (!current) throw Error('工厂队列或待收成品不完整：' + buildingId);
      snapshot = { buildingId, queue: current.queue, finished: current.building.factory.finishedProducts };
    } else {
      const feed = petFeeds.get(key);
      if (!feed || feed.id !== record.id) continue;
      const { room } = feed;
      if (!verifiedRooms.has(room)) {
        const current = petProductionSnapshot(water, [room]);
        if (!current) throw Error(room + '的培育队列或待领取海兽未完整同步，保留投喂材料占用');
        verifiedRooms.set(room, current);
      }
      snapshot = { buildingId: room, ...verifiedRooms.get(room) };
    }
    snapshot.stock = Object.fromEntries(details.materials.map(id => [id, stock.get(id) ?? 0]));
    snapshots.push({ key, id: record.id, snapshot });
  }
  const expectedPending = petFeeds.size ? new Map(pending.map(([key, record]) => [key, record.id])) : null;
  return ledger.rebaseProductionAfterHandoff(worldId, playerId, snapshots, expectedPending);
}

// 只在执行通道恢复。预览不能归档记录；恢复后调用方必须丢弃旧生产计划。
export async function recoverFactoryProduction(client, player, ledger, { enabled = () => true, now = Date.now, buildingId } = {}) {
  if (!ledger?.rebaseFactoryProduction) return [];
  const actor = [exactAutomationId(player?.worldId), exactAutomationId(player?.playerId)];
  const epoch = client.connectionEpoch;
  const active = () => enabled() && client.connected !== false && client.connectionEpoch === epoch && actor[0] && actor[1]
    && actor[0] === exactAutomationId(player?.worldId) && actor[1] === exactAutomationId(player?.playerId);
  const candidates = pendingBaseMaterialSpends(ledger, player).filter(([key, record]) => {
    const time = ledger.reservationTime(key);
    const details = record.details, evidence = details.evidence;
    if (details.kind !== 'baseSpend' || details.deferredFactoryKey || details.manualFactoryBatch || !Number.isFinite(time) || now() - time < RECOVERY_DELAY
        || (buildingId && evidence?.body?.buildingId !== buildingId)) return false;
    if (evidence?.request !== 'SpeedUpFactoryProduceRequest')
      return ['StartFactoryProduceRequest','CancelFactoryProduceRequest'].includes(evidence?.request);
    return !details.observed && evidence.body?.speedUp?.type === 2 && details.materials?.length === 1 && details.materials[0] === '加速器';
  });
  if (!candidates.length || !active()) return [];
  const restored = [];
  try {
    // 两次完整回读必须一致；中途完工、收取或库存变化时留待下一轮。
    const first = await readSpendState(client, 'OnWater');
    const inspect = candidates.flatMap(([key, record]) => {
      const snapshot = factorySnapshot(first, record.details);
      if (!snapshot || record.details.evidence.request === 'SpeedUpFactoryProduceRequest' &&
          !factorySpeedBatchEnded(record.details.evidence, snapshot.queue, now() + (client.serverClockOffsetMs || 0))) return [];
      return [{key, record, snapshot}];
    });
    if (!active() || !inspect.length) return [];
    const stock1 = await inventory(client);
    const second = await readSpendState(client, 'OnWater');
    const stock2 = await inventory(client);
    if (!active()) return [];
    for (const {key, record, snapshot:a} of inspect) {
      const d = record.details, b = factorySnapshot(second, d);
      if (!b || JSON.stringify(a) !== JSON.stringify(b)) continue;
      const batch = d.evidence.verify?.batch;
      const product = d.evidence.body.productId ?? d.evidence.verify?.productId;
      const materials = [...new Set([...d.materials, product, ...(batch?.attempts ?? [])].filter(Boolean))];
      if (materials.some(id => (stock1.get(id) ?? 0) !== (stock2.get(id) ?? 0))) continue;
      if (!active()) break;
      const snapshot = { ...b, stock: Object.fromEntries(materials.map(id => [id, stock2.get(id) ?? 0])) };
      if (d.evidence.request === 'CancelFactoryProduceRequest' && confirmsSpend(client, d.evidence, second)) {
        const saved = ledger.keyRecord(key);
        if (saved?.id !== record.id || saved.confirmed) continue;
        if (!ledger.resolveKey(key, true, { ...d, alreadyQueued:factoryDeferralAlreadyQueued(d.evidence, second) },
          { expectedRecordId:record.id, releaseCompleted:true })) continue;
        restored.push({ key, product, ...snapshot });
        continue;
      }
      if (batch && !batch.sealed) {
        const evidence = { ...d.evidence, verify: { ...d.evidence.verify, batch: { ...batch, sealed: true } } };
        const saved = ledger.keyRecord(key);
        if (saved?.id !== record.id || saved.confirmed) continue;
        if (confirmsSpend(client, evidence, second)) {
          if (!ledger.resolveKey(key, true, undefined, { expectedRecordId:record.id, releaseCompleted:true })) continue;
          restored.push({ key, product: batch.attempts.join('、'), ...snapshot });
          continue;
        }
      }
      if (ledger.rebaseFactoryProduction(key, record.id, snapshot)) restored.push({ key, product, ...snapshot });
    }
  } catch { /* 不完整或失败的回读不得解除保护。 */ }
  return restored;
}

export function petFeedPendingReason(step, ledger, player, pending = pendingBaseMaterialSpends(ledger, player), includeRecovery = true, knownCandidates) {
  const materials = new Set((step.costs ?? []).map(row => row.id));
  const conflicts = pending.filter(([, record]) => record.details.evidence?.request === 'PetFeedRequest'
    && record.details.materials?.some(id => materials.has(id)));
  if (!conflicts.length) return '';
  const queued = [...new Set(conflicts.map(([, record]) => record.details.evidence.body?.jobIdx)
    .filter(idx => Number.isSafeInteger(idx) && idx >= 0))];
  const reason = '海兽培育投喂材料待确认' + (queued.length ? '（队列 ' + queued.join('、') + '）' : '');
  if (!includeRecovery) return reason;
  const worldId = exactAutomationId(player?.worldId), playerId = exactAutomationId(player?.playerId);
  const candidates = knownCandidates ?? ledger?.petFeedHandoffCandidates?.(worldId, playerId) ?? [];
  return reason + (conflicts.some(([key, record]) => candidates.some(row => row.key === key && row.id === record.id))
    ? '。先刷新排产查看状态。仍待确认时可暂停托管后恢复，重新同步培育队列和库存' : '');
}

export function factoryPendingReason(step, ledger, player, includePetRecovery = true, pending = pendingBaseMaterialSpends(ledger, player), recoveryCandidates) {
  const materials = new Set((step.costs ?? []).map(row => row.id));
  const conflicts = pending.filter(([, row]) =>
    row.details.targets?.includes('building:' + step.body.buildingId)
    || row.details.materials?.some(id => materials.has(id)));
  if (!conflicts.length) return '';
  const pet = petFeedPendingReason(step, ledger, player, conflicts, includePetRecovery, recoveryCandidates);
  if (pet) return pet + '；本计划尚未发送';
  const names = [...new Set(conflicts.map(([, row]) => row.details.evidence?.body?.productId || row.details.evidence?.verify?.productId || '其他消费'))];
  return '旧操作待核对：' + names.join('、') + '；本计划尚未发送';
}
