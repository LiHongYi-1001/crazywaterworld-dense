import { normalize } from './worlds.mjs';

const CHECK_INTERVAL = 30_000;
const MIN_DELAY = 3000;
const fingerprint = building => JSON.stringify([
  building.level, building.buildStartTime ?? 0, building.buildFinishTime ?? 0,
  building.factory?.autoProductId ?? '',
  Array.isArray(building.factory?.factoryQ) ? building.factory.factoryQ.map(job => [job?.idx ?? 0, job?.productId, job?.finishTime ?? 0]) : null,
  Array.isArray(building.factory?.finishedProducts) ? building.factory.finishedProducts.map(item => [item?.id, item?.num]) : null,
]);

// 消息只改检查时间，所有读取和派遣仍由原挂机循环串行执行。
export function watchFactorySchedule(client, { modes, collectionRule = () => () => true, wake, now = () => Date.now() }) {
  let deadline = Infinity, nextPushCheck = Infinity, checkedAt = -Infinity, version = 0, failures = 0;
  const snapshots = new Map();
  const active = () => {
    const { collect, produce } = modes();
    return collect || produce;
  };
  const invalidate = () => {
    version++;
    if (failures || !active()) return;
    const next = Math.max(now(), checkedAt + MIN_DELAY);
    if (next < nextPushCheck) { nextPushCheck = next; wake(); }
  };
  const onMessage = ({ name, body } = {}) => {
    if (!active()) return;
    const { produce } = modes();
    if (produce && (name === 'SCUpdateItem' && body?.items?.length || name === 'SCUpdateResource' && body?.list?.length ||
        name === 'SCWorkerOrder' || name === 'SCGuildOrder')) {
      invalidate();
      return;
    }
    if (name !== 'SCUpdateWaterBuilding' || !Array.isArray(body?.building)) return;
    const canCollect = collectionRule();
    let changed = false;
    for (const building of normalize(body.building)) {
      if (!building?.buildingId || (!building.factory && !snapshots.has(building.buildingId))) continue;
      if (!produce && !canCollect(building)) continue;
      const signature = fingerprint(building);
      if (snapshots.get(building.buildingId) === signature) continue;
      snapshots.set(building.buildingId, signature);
      changed = true;
    }
    if (changed) invalidate();
  };
  const onSettings = () => {
    failures = 0;
    invalidate();
  };
  client.on?.('message', onMessage);
  client.on?.('factorySettingsChanged', onSettings);
  return {
    active,
    version: () => version,
    nextAt: () => active() ? Math.min(deadline, nextPushCheck) : Infinity,
    checked(buildings, readVersion, progressed, { slots, recovering = false, fast = false } = {}) {
      checkedAt = now();
      failures = 0;
      const fallback = checkedAt + CHECK_INTERVAL;
      const soon = checkedAt + MIN_DELAY;
      deadline = recovering ? fallback : fast && progressed ? soon : Infinity;
      const { collect, produce } = modes();
      const canCollect = collectionRule();
      if (readVersion === version) {
        snapshots.clear();
        nextPushCheck = Infinity;
      } else nextPushCheck = soon;
      for (const building of buildings ?? []) {
        if (!building?.factory || !building.buildingId || !(building.level > 0)) continue;
        const collecting = collect && canCollect(building);
        if (!collecting && !produce) continue;
        if (readVersion === version) snapshots.set(building.buildingId, fingerprint(building));
        const { factoryQ: queue, finishedProducts, autoProductId } = building.factory;
        if (!Array.isArray(queue) || !Array.isArray(finishedProducts)) {
          deadline = Math.min(deadline, fallback);
          continue;
        }
        if (collecting && finishedProducts.length) deadline = Math.min(deadline, progressed ? soon : fallback);
        if (!Number.isSafeInteger(slots) || slots < 1 || queue.length !== slots || autoProductId
          || building.buildStartTime || building.buildFinishTime) deadline = Math.min(deadline, fallback);

        let timedJob = false;
        for (const job of queue) {
          // 等待中的队列项可以没有结束时间，实际运行项的服务器计时可以单独使用。
          const finishTime = job?.finishTime ?? 0;
          if (!job?.productId || !Number.isSafeInteger(finishTime) || finishTime < 0) {
            deadline = Math.min(deadline, fallback);
            continue;
          }
          if (!finishTime) continue;
          const finish = finishTime * 1000 - (client.serverClockOffsetMs || 0) + 250;
          if (!Number.isSafeInteger(finish)) {
            deadline = Math.min(deadline, fallback);
            continue;
          }
          timedJob = true;
          const next = finish > checkedAt ? Math.max(soon, finish) : progressed ? soon : fallback;
          deadline = Math.min(deadline, next);
        }
        if (!timedJob) deadline = Math.min(deadline, fallback);
      }
      if (!Number.isFinite(deadline)) deadline = fallback;
    },
    failed() {
      checkedAt = now();
      nextPushCheck = Infinity;
      deadline = checkedAt + CHECK_INTERVAL * 2 ** Math.min(failures++, 2);
    },
    dispose() {
      client.off?.('message', onMessage);
      client.off?.('factorySettingsChanged', onSettings);
    },
  };
}
