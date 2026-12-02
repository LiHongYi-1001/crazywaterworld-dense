import { beijingDay } from './automation-settings.mjs';
import { uidText } from './hero-equipment.mjs';
import { normalize } from './worlds.mjs';

const integer = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const identifier = value => typeof value === 'string' && value.length > 0;
const ownTarget = (rows, key, target) => Array.isArray(rows) && rows.filter(row => key(row) === target).length === 1
  ? rows.find(row => key(row) === target) : null;
const unique = (rows, key) => Array.isArray(rows) && rows.every(row => key(row) != null)
  && new Set(rows.map(key)).size === rows.length;
const dayOf = client => beijingDay(Date.now() + (client.serverClockOffsetMs || 0));

export const exclusiveUpgradeFields = {
  HeroExclusiveLevelUpRequest: 'level',
  HeroExclusiveStarUpRequest: 'star',
};

const probes = {
  FillCargoShipRequest: 'CargoShips', SpeedUpShipRequest: 'CargoShips',
  FinishWorkerOrderRequest: 'OnWater',
  StartFactoryProduceRequest: 'OnWater', SpeedUpFactoryProduceRequest: 'OnWater', CancelFactoryProduceRequest: 'OnWater',
  BuildBuildingRequest: 'OnWater', UpgradeBuildingRequest: 'OnWater', SpeedUpUpgradeBuildingRequest: 'OnWater',
  FarmSpeedUpRequest: 'OnWater', PetBreedRequest: 'OnWater', PetFeedRequest: 'OnWater',
  FishingLevelUpRequest: 'OnWater', DivingLevelUpRequest: 'OnWater', SalvageLevelUpRequest: 'OnWater',
  MuseumSpeedUpExploreRequest: 'MuseumInfo', MuseumUpgradeExhibitionRequest: 'MuseumInfo', MuseumUpgradeKeywordRequest: 'MuseumInfo',
  MuseumUpgradeCaseRequest:'MuseumInfo',
  HeroLevelUpRequest: 'AllHero', HeroStarUpRequest: 'AllHero', HeroSkillLevelUpRequest: 'AllHero',
  HeroExclusiveLevelUpRequest: 'AllHero', HeroExclusiveStarUpRequest: 'AllHero',
  PetUpgradeFeedRequest: 'AllPet', ClickGoldRequest: 'ClickGoldInfo',
};
const tools = { FishingLevelUpRequest: 'fishingLevel', DivingLevelUpRequest: 'divingLevel', SalvageLevelUpRequest: 'salvageLevel' };
const isHero = request => probes[request] === 'AllHero';

export function spendTargets(step) {
  const { request, body = {}, verify = {} } = step;
  if (request === 'FinishWorkerOrderRequest' || request === 'DenyOrderRequest') return ['resident:' + body.index];
  if (!Object.hasOwn(probes, request)) return [];
  if (request === 'FillCargoShipRequest') return (body.cargoIndex ?? []).map(slot => 'cargo:' + body.shipIndex + ':' + slot);
  if (request === 'SpeedUpShipRequest') return ['cargo-travel:' + body.index];
  if (request === 'PetBreedRequest' || request === 'PetFeedRequest') return ['pet-breed-queue'];
  if (request === 'PetUpgradeFeedRequest') return ['pet:' + verify.petUid];
  if (request === 'MuseumSpeedUpExploreRequest') return ['museum-trip:' + body.stageId];
  if (probes[request] === 'MuseumInfo') return ['museum-exhibition:' + body.exhibitionId];
  if (isHero(request)) return ['hero:' + body.heroId];
  if (Object.hasOwn(tools, request) || request === 'ClickGoldRequest') return [request];
  return ['building:' + body.buildingId];
}

export async function readSpendState(client, probe, timeout = 8000) {
  const raw = await client.request(probe + 'Request', {}, probe + 'Response', timeout);
  const data = normalize(raw);
  if (probe === 'AllPet' && Array.isArray(raw?.pets)) {
    data.pets.forEach((pet, index) => { pet.uid = uidText(raw.pets[index].uid); });
  }
  if (probe === 'OnWater' && Array.isArray(raw?.building)) {
    data.building.forEach((row, index) => {
      if (row.petServe) row.petServe.petUid = uidText(raw.building[index].petServe?.petUid);
    });
  }
  return data;
}

function quantities(items) {
  if (!Array.isArray(items) || !items.length) return null;
  const result = new Map();
  for (const item of items) {
    if (!identifier(item?.id) || !integer(item.num, 1) || (item.type != null && item.type !== 0)) return null;
    const total = (result.get(item.id) ?? 0) + item.num;
    if (!integer(total, 1)) return null;
    result.set(item.id, total);
  }
  return result;
}
const sameCosts = (items, costs) => {
  const amounts = quantities(items);
  return amounts && amounts.size === costs.size && [...amounts].every(([id, num]) => costs.get(id) === num);
};

export function shipSnapshot(data, index) {
  const ship = ownTarget(data?.ship, row => row && (row.index ?? 0), index);
  if (!ship || !Array.isArray(ship.orderItem) || !ship.orderItem.every(slot => quantities([slot?.asset])
    && (slot.filled == null || typeof slot.filled === 'boolean'))) return null;
  return {
    status: ship.status ?? 0, arriveTime: ship.arriveTime ?? 0,
    manifest: JSON.stringify(ship.orderItem.map(slot => [slot.asset.id, slot.asset.num])),
    slots: ship.orderItem.map(slot => ({ asset: slot.asset, filled: slot.filled ?? false })),
  };
}

function residentSnapshot(data, index) {
  const rows = data?.workerOrder;
  if (!unique(rows, row => row && integer(row.index ?? 0) ? row.index ?? 0 : null)
    || !data.orderOfTheDay || !integer(data.orderOfTheDay.orderNum ?? 0)) return null;
  const order = rows.find(row => (row.index ?? 0) === index);
  const items = order?.requirements;
  const amounts = quantities(items);
  if (order && (!Array.isArray(items) || (items.length > 0 && !amounts))) return null;
  const needs = [...(amounts ?? [])].sort(([a], [b]) => a.localeCompare(b));
  const signature = order ? JSON.stringify([order.workerId ?? 0, order.textId ?? 0, !!order.isSpecial, order.refreshTime ?? 0, needs]) : null;
  return { count: data.orderOfTheDay.orderNum ?? 0, signature, items: items ?? [] };
}

function factoryQueue(building) {
  const jobs = building?.factory?.factoryQ;
  if (!Array.isArray(jobs)) return null;
  const queue = [];
  for (const job of jobs) {
    const { idx, productId, finishTime } = job ?? {};
    if (!identifier(productId) || (idx != null && !integer(idx)) ||
      (finishTime != null && !integer(finishTime)) || (idx == null && !integer(finishTime, 1))) return null;
    queue.push({ idx: idx ?? 0, productId, finishTime: finishTime || 0 });
  }
  return unique(queue, job => job.idx) ? queue : null;
}

export function factoryProductionSnapshot(data, buildingId) {
  const building = ownTarget(data?.building, row => row?.buildingId, buildingId);
  const queue = factoryQueue(building), finished = building?.factory?.finishedProducts;
  if (!integer(building?.level, 1) || !queue || !unique(finished, row => identifier(row?.id) ? row.id : null)
      || finished.some(item => !integer(item.num))) return null;
  const totals = new Map();
  for (const job of queue) totals.set(job.productId, (totals.get(job.productId) ?? 0) + 1);
  for (const item of finished) totals.set(item.id, (totals.get(item.id) ?? 0) + item.num);
  if ([...totals.values()].some(count => !integer(count))) return null;
  return { building, queue, totals };
}

export const usesNativeProduction = (client, data, building) => Boolean(building?.factory?.autoProductId &&
  (data.autoProduceForever || data.autoProduceEndTime > (Date.now() + (client.serverClockOffsetMs || 0)) / 1000));

// 游戏原生生产可以在退队后立即把同一种产品补到队尾。
export function factoryDeferralAlreadyQueued(evidence, data) {
  return factoryProductionSnapshot(data, evidence.body.buildingId)?.queue.slice(evidence.before.length - 1)
    .some(job => job.productId === evidence.verify.productId) === true;
}

export function petProductionSnapshot(data, roomIds = []) {
  if (!unique(data?.building, row => identifier(row?.buildingId) ? row.buildingId : null)) return null;
  const rooms = data.building.filter(row => roomIds.length ? roomIds.includes(row.buildingId)
    : row.buildingId.endsWith('宠物培育室') && row.level > 0);
  if (!rooms.length || (roomIds.length && roomIds.length !== rooms.length)
    || rooms.some(row => !integer(row.level, 1) || !Array.isArray(row.petBreed?.breedQ) || !Array.isArray(row.petBreed?.maturePets))) return null;
  const jobs = rooms.flatMap(row => row.petBreed.breedQ.map(job => ({ ...job, room: row.buildingId })));
  const mature = rooms.flatMap(row => row.petBreed.maturePets.map(pet => ({ ...pet, room: row.buildingId })));
  if (!unique(jobs, job => integer(job.idx) ? job.idx : null)
    || jobs.some(job => !identifier(job.petId) || !integer(job.finishTime, 1) || !integer(job.startTime ?? 0)
      || job.finishTime < (job.startTime ?? 0)) || mature.some(pet => !identifier(pet?.petId))) return null;
  return { jobs, mature };
}

function feedProgress(data, uid) {
  const pet = ownTarget(data?.pets, row => row?.uid, uid);
  if (!pet || !integer(pet.grade ?? 0) || !Array.isArray(pet.profFeed)) return null;
  const groups = pet.profFeed.flatMap(row => Array.isArray(row.attrFeed) ? row.attrFeed : [null]);
  if (groups.some(attr => !attr || !integer(attr.times ?? 0))) return null;
  const fed = groups.reduce((sum, attr) => sum + (attr.times ?? 0), 0);
  return { grade: pet.grade ?? 0, fed };
}

function observe({ request, probe, body, verify }, data) {
  if (probe === 'CargoShips') return shipSnapshot(data, body.shipIndex ?? body.index);
  if (request === 'FinishWorkerOrderRequest') return residentSnapshot(data, body.index);
  if (request === 'PetBreedRequest' || request === 'PetFeedRequest') return petProductionSnapshot(data, verify.roomIds ?? []);
  if (request === 'PetUpgradeFeedRequest') return feedProgress(data, verify.petUid);
  if (request === 'ClickGoldRequest') return data?.info?.paidTimes ?? (data?.info ? 0 : null);
  if (isHero(request)) {
    const hero = ownTarget(data?.heroes, row => row?.heroId, body.heroId);
    if (!hero) return null;
    if (Object.hasOwn(exclusiveUpgradeFields, request)) {
      const level = hero.exclusive?.level ?? 0, star = hero.exclusive?.star ?? 0, heroStar = hero.star ?? 0;
      return [level, star, heroStar].every(value => integer(value)) && (level > 0 || star === 0)
        ? { level, star, heroStar } : null;
    }
    return request === 'HeroLevelUpRequest' ? hero.level : request === 'HeroStarUpRequest' ? hero.star ?? 0 : hero.skillLevels?.[body.skillIdx - 1];
  }
  if (request === 'MuseumSpeedUpExploreRequest') {
    return ownTarget(data?.exploreStages, row => row?.stageId, body.stageId)?.expedition ?? null;
  }
  if (probe === 'MuseumInfo') {
    const exhibit = ownTarget(data?.exhibitions, row => row?.exhibitionId, body.exhibitionId);
    if(request==='MuseumUpgradeCaseRequest'){
      if(!unique(exhibit?.cases,row=>row.caseIndex))return null;
      const row=exhibit.cases.find(row=>row.caseIndex===body.caseIndex);
      if(!row)return{level:0,finish:0,unlocked:false};
      return integer(row.level)&&integer(row.upgradeFinishTime??0)&&typeof row.unlocked==='boolean'
        ? {level:row.level,finish:row.upgradeFinishTime??0,unlocked:row.unlocked} : null;
    }
    return request === 'MuseumUpgradeExhibitionRequest' ? exhibit?.level : exhibit?.keywordLevels?.[verify.index];
  }
  if (Object.hasOwn(tools, request)) return data?.[tools[request]] ?? null;
  const building = ownTarget(data?.building, row => row?.buildingId, body.buildingId);
  if (!building) return null;
  if (['StartFactoryProduceRequest', 'SpeedUpFactoryProduceRequest', 'CancelFactoryProduceRequest'].includes(request)) return factoryQueue(building);
  if (request === 'FarmSpeedUpRequest') return building.farm ?? null;
  return { level: building.level ?? 0, start: building.buildStartTime ?? 0, finish: building.buildFinishTime ?? 0 };
}

export async function captureSpendEvidence(client, step, costs, { waterSnapshot } = {}) {
  const { request } = step;
  const probe = probes[request];
  const body = normalize(step.body ?? {}), verify = structuredClone(step.verify ?? {});
  if (isHero(request)) {
    verify.level = step.targetLevel ?? step.to;
    verify.previous = step.targetLevel ? step.targetLevel - 1 : step.from;
  }
  const evidence = { request, probe, body, verify, day: dayOf(client) };
  if (request === 'PetUpgradeFeedRequest') {
    const water = await readSpendState(client, 'OnWater');
    const building = ownTarget(water?.building, row => row?.buildingId, body.buildingId);
    if (!verify.petUid || building?.petServe?.petUid !== verify.petUid) return null;
  }
  const data = probe === 'OnWater' && waterSnapshot ? waterSnapshot : await readSpendState(client, probe);
  let before = observe(evidence, data);
  if (request === 'BuildBuildingRequest' && before == null
    && unique(data?.building, row => identifier(row?.buildingId) ? row.buildingId : null)
    && !data.building.some(row => row.buildingId === body.buildingId)) before = { level: 0, start: 0, finish: 0 };
  if (before == null) return null;
  if (request === 'FillCargoShipRequest') {
    const slots = body.cargoIndex?.map(slot => integer(slot, 1) ? before.slots[slot - 1] : null);
    if (before.status !== 0 || !slots?.length || new Set(body.cargoIndex).size !== slots.length
      || slots.some(slot => !slot || slot.filled) || !sameCosts(slots.map(slot => slot.asset), costs)) return null;
  }
  if (request === 'SpeedUpShipRequest' && (before.status !== 1 || !integer(before.arriveTime, 1))) return null;
  if (request === 'FinishWorkerOrderRequest' && (!before.signature || !sameCosts(before.items, costs)
    || (step.orderSignature && step.orderSignature !== before.signature) || dayOf(client) !== evidence.day)) return null;
  if (request === 'SpeedUpFactoryProduceRequest') {
    const job = before.find(row => row.idx === (body.index ?? 0) && row.finishTime > 0);
    if (!job || (verify.productId && job.productId !== verify.productId)
        || (verify.finishTime && job.finishTime !== verify.finishTime)) return null;
    const stock = factoryProductionSnapshot(data, body.buildingId);
    if (stock) verify.finishedBefore = stock.building.factory.finishedProducts.find(item => item.id === job.productId)?.num ?? 0;
  }
  if (request === 'FarmSpeedUpRequest' && verify.plantTime != null &&
      (before.productId !== verify.productId || before.ripeTime !== verify.finishTime || before.plantTime !== verify.plantTime)) return null;
  if (request === 'CancelFactoryProduceRequest') {
    const snapshot = factoryProductionSnapshot(data, body.buildingId);
    const index = before.findIndex(job => job.idx === body.index && job.productId === verify.productId && job.finishTime === 0);
    const priorityConfirmed = verify.priorityShift ? JSON.stringify(before) === verify.expectedQueue : verify.refill
      ? before.length === verify.capacity && JSON.stringify(before) === verify.expectedQueue
      : before.slice(index + 1).some(job => job.finishTime === 0 && verify.fastProducts?.includes(job.productId));
    if (!snapshot || snapshot.building.buildStartTime || snapshot.building.buildFinishTime || index <= 0
      || !priorityConfirmed) return null;
    // 首位和正在计时的生产项遵循客户端的保护规则。排队发送时还要复核旧计时未到期。
    const head = before[0].finishTime;
    const earliest = Math.min(...before.filter(job => job.finishTime > 0).map(job => job.finishTime));
    if (!head || earliest <= (Date.now() + (client.serverClockOffsetMs || 0)) / 1000 + 1) return null;
    verify.activeUntil = earliest;
  }
  if (request === 'StartFactoryProduceRequest') {
    const building = ownTarget(data?.building, row => row?.buildingId, body.buildingId);
    if (!integer(building?.level, 1)
      || (integer(step.verify?.capacity, 1) && before.length >= step.verify.capacity)) return null;
    if (step.factoryBatch) {
      const snapshot = factoryProductionSnapshot(data, body.buildingId);
      if (!snapshot || usesNativeProduction(client, data, building)) return null;
      verify.batch = { level: building.level, upgrading: building.buildStartTime > 0 || building.buildFinishTime > 0,
        totals: [...snapshot.totals], attempts: [], sealed: false };
    }
    const finished = building.factory.finishedProducts;
    if (Array.isArray(finished) && finished.every(item => identifier(item?.id) && integer(item.num))) {
      verify.finishedBefore = finished.filter(item => item.id === body.productId).reduce((sum, item) => sum + item.num, 0);
    }
    verify.nativeSameProduct = building.factory.autoProductId === body.productId
      && (data.autoProduceForever || data.autoProduceEndTime > Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000));
  }
  if (request === 'PetFeedRequest') {
    const job = before.jobs.find(row => row.idx === body.jobIdx);
    if (!job || !integer(job.startTime, 1) || job.finishTime !== verify.finishTime
      || (verify.room != null && job.room !== verify.room)
      || (verify.startTime != null && job.startTime !== verify.startTime)
      || (verify.petId != null && job.petId !== verify.petId)
      || !Array.isArray(job.feedRequirements)
      || !sameCosts(job.feedRequirements.map(item => ({ id: item?.id, num: item?.num })), costs)
      || job.finishTime <= (Date.now() + (client.serverClockOffsetMs || 0)) / 1000) return null;
  }
  if (request === 'PetUpgradeFeedRequest' && (before.grade !== verify.grade || before.fed !== verify.fed)) return null;
  if (request === 'MuseumSpeedUpExploreRequest' && (!integer(before.startTime, 1) || before.endTime !== verify.endTime
    || verify.startTime != null && verify.startTime !== before.startTime
    || verify.progress != null && data.exploreStages.find(stage => stage.stageId === body.stageId)?.progress !== verify.progress)) return null;
  if (Object.hasOwn(tools, request) && (!integer(before.level, 1) || before.level !== verify.level
    || (before.enhance ?? 0) !== verify.progress)) return null;
  const weaponField = Object.hasOwn(exclusiveUpgradeFields, request) ? exclusiveUpgradeFields[request] : null;
  if (weaponField) {
    const weapon = verify.weapon;
    if (!weapon || weapon.level !== before.level || weapon.star !== before.star || weapon.heroStar !== before.heroStar
      || verify.previous !== before[weaponField] || verify.level !== before[weaponField] + 1
      || (weaponField === 'star' && (before.level === 0 || body.universal !== false))) return null;
  } else if (request==='MuseumUpgradeCaseRequest') {
    if(before.level!==0||before.finish!==0||before.unlocked)return null;
  } else if ((isHero(request) || (probe === 'MuseumInfo' && request !== 'MuseumSpeedUpExploreRequest'))
    && (!integer(before) || !integer(verify.level, 1) || before !== (verify.previous ?? verify.level - 1))) return null;
  if ((request === 'BuildBuildingRequest' || request === 'UpgradeBuildingRequest')
    && (before.start > 0 || before.finish > 0 || (request === 'BuildBuildingRequest' ? before.level !== 0 : !integer(before.level, 1))
      || (verify.level != null && verify.level !== before.level + 1))) return null;
  if (request === 'SpeedUpUpgradeBuildingRequest' && verify.buildingSpeedUp) {
    const { level, startAt, finishAt } = verify.buildingSpeedUp;
    if (before.level !== level || before.start !== startAt || before.finish !== finishAt
      || finishAt <= (Date.now() + (client.serverClockOffsetMs || 0)) / 1000) return null;
  }
  if (request === 'ClickGoldRequest' && (!integer(before) || before !== verify.paidBefore)) return null;
  return { ...evidence, before };
}

export function confirmsFarmSpeedUp(before, after, payment) {
  if (!identifier(before?.productId) || after?.productId !== before.productId ||
      !integer(before.plantTime, 1) || !integer(before.ripeTime, before.plantTime) ||
      !integer(after.plantTime, 1) || !integer(after.ripeTime, after.plantTime) || after.ripeTime >= before.ripeTime) return false;
  if (after.plantTime === before.plantTime) return true;
  // 道具加速也会将同一作物的播种和成熟时间都提前相同的分钟数。
  const seconds = payment?.type === 2 ? payment.useNum * 60 : 0;
  return integer(payment?.useNum, 1) && integer(seconds, 1) &&
    before.plantTime - after.plantTime === seconds && before.ripeTime - after.ripeTime === seconds;
}

export function confirmsSpend(client, evidence, data) {
  const { request, body, before, day, verify } = evidence;
  // 锻造加速由锻造流程同时确认扣除、旧批次及产物，通用回读只保留锁定。
  if (request === 'SpeedMakeEquipRequest') return false;
  const after = observe(evidence, data);
  if (after == null) return false;
  switch (request) {
    case 'FillCargoShipRequest':
      return dayOf(client) === day && before.manifest === after.manifest
        && before.slots.every((slot, i) => !slot.filled || after.slots[i].filled)
        && body.cargoIndex.every(slot => after.slots[slot - 1].filled);
    case 'SpeedUpShipRequest':
      return dayOf(client) === day && before.manifest === after.manifest && integer(after.arriveTime, 1)
        && after.arriveTime < before.arriveTime;
    case 'FinishWorkerOrderRequest':
      return dayOf(client) === day && after.count > before.count && after.signature !== before.signature;
    case 'StartFactoryProduceRequest': {
      if (verify.batch) {
        if (!verify.batch.sealed) return false;
        const snapshot = factoryProductionSnapshot(data, body.buildingId);
        if (!snapshot || usesNativeProduction(client, data, snapshot.building)) return false;
        const level = snapshot.building.level;
        if (level !== verify.batch.level && !(verify.batch.upgrading && level === verify.batch.level + 1)) return false;
        const expected = new Map(), totals = new Map(verify.batch.totals);
        for (const id of verify.batch.attempts) expected.set(id, (expected.get(id) ?? 0) + 1);
        return expected.size > 0 && [...expected].every(([id, n]) =>
          (snapshot.totals.get(id) ?? 0) - (totals.get(id) ?? 0) >= n);
      }
      const count = queue => queue.filter(job => job.productId === body.productId).length;
      // 旧槽补 finishTime 不是新增。新槽中目标产品数量增加才算入队。
      if (count(after) > count(before) && after.some(job => job.productId === body.productId
        && !before.some(prior => prior.idx === job.idx))) return true;
      // 短工序可能在首次回读前完工，扣掉旧队列和原有待收再核对新增。
      if (!integer(verify.finishedBefore) || verify.nativeSameProduct && !verify.fastStock) return false;
      const factory = ownTarget(data?.building, row => row?.buildingId, body.buildingId)?.factory;
      const native = factory?.autoProductId === body.productId
        && (data.autoProduceForever || data.autoProduceEndTime > Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000));
      const finished = factory?.finishedProducts;
      // 秒级补仓以该厂目标产品净增确认补货进度，原生换产同样计入。
      // 旧在产转待收的总数不变，仍不能解除占用。
      if (native && !verify.fastStock || !Array.isArray(finished) || finished.some(item => !identifier(item?.id) || !integer(item.num))) return false;
      const received = finished.filter(item => item.id === body.productId).reduce((sum, item) => sum + item.num, 0);
      const arrived = received - verify.finishedBefore;
      return integer(received) && arrived > 0 && arrived + count(after) > count(before);
    }
    case 'SpeedUpFactoryProduceRequest': {
      const idx = body.index ?? 0;
      const prior = before.find(job => job.idx === idx), job = after.find(row => row.idx === idx);
      if (!prior?.finishTime) return false;
      if (prior.productId === job?.productId && job.finishTime > 0 && job.finishTime < prior.finishTime) return true;
      const now = (Date.now() + (client.serverClockOffsetMs || 0)) / 1000;
      if (now >= prior.finishTime || !integer(verify?.finishedBefore)
          || after.some(row => row.productId === prior.productId && row.finishTime === prior.finishTime)) return false;
      const stock = factoryProductionSnapshot(data, body.buildingId);
      if (!stock) return false;
      const finished = stock.building.factory.finishedProducts.find(item => item.id === prior.productId)?.num ?? 0;
      const otherFinished = before.filter(row => row.idx !== idx && row.productId === prior.productId
        && !after.some(active => active.idx === row.idx && active.productId === row.productId &&
          (active.finishTime === row.finishTime || row.finishTime === 0 && active.finishTime > 0))).length;
      return finished - verify.finishedBefore > otherFinished;
    }
    case 'CancelFactoryProduceRequest': {
      const index = before.findIndex(job => job.idx === body.index && job.productId === verify.productId && job.finishTime === 0);
      if (index <= 0) return false;
      if (verify.refill && JSON.stringify(before) === JSON.stringify(after)) return false;
      const remaining = before.filter((_, position) => position !== index);
      return after.length >= remaining.length && after.length <= before.length && remaining.every((job, i) =>
        job.productId === after[i].productId && job.finishTime === after[i].finishTime);
    }
    case 'BuildBuildingRequest': case 'UpgradeBuildingRequest':
      return after.level > before.level || (after.start > before.start && after.finish > after.start);
    case 'SpeedUpUpgradeBuildingRequest':
      return (after.level === before.level && after.start === before.start && after.finish > 0 && after.finish < before.finish)
        || Boolean(verify.buildingSpeedUp && after.level === before.level + 1 && after.start === 0 && after.finish === 0
          && (Date.now() + (client.serverClockOffsetMs || 0)) / 1000 < before.finish);
    case 'FarmSpeedUpRequest':
      return confirmsFarmSpeedUp(before, after, body.param);
    case 'PetBreedRequest': {
      const jobs = queue => queue.jobs.filter(job => job.petId === body.petId);
      const mature = queue => queue.mature.filter(pet => pet.petId === body.petId).length;
      return (jobs(after).length > jobs(before).length
        && jobs(after).some(job => !before.jobs.some(old => old.idx === job.idx)))
        || mature(after) > mature(before) + jobs(before).length;
    }
    case 'PetFeedRequest': {
      const prior = before.jobs.find(job => job.idx === body.jobIdx), job = after.jobs.find(row => row.idx === body.jobIdx);
      if (!prior) return false;
      if (job) return prior.petId === job.petId && prior.room === job.room && prior.startTime === job.startTime
        && job.finishTime < prior.finishTime;
      if (!prior.room || !integer(prior.star ?? 0) || !(client.latencyMs > 0)
          || !Number.isFinite(client.serverClockOffsetMs)) return false;
      // 只在原完工时间前确认提前成熟，排除自然完成和同室同种的其他队列。
      const observedBy = Math.ceil((Date.now() + client.serverClockOffsetMs + client.latencyMs) / 1000);
      if (observedBy >= prior.finishTime) return false;
      const sameKind = row => row.petId === prior.petId && (row.star ?? 0) === (prior.star ?? 0);
      if (before.mature.some(row => sameKind(row) && !row.room)) return false;
      const samePet = row => row.room === prior.room && sameKind(row);
      const others = before.jobs.filter(row => row.idx !== prior.idx && samePet(row));
      return others.every(row => after.jobs.some(active => samePet(active) && active.idx === row.idx && active.startTime === row.startTime))
        && after.mature.filter(samePet).length === before.mature.filter(samePet).length + 1;
    }
    case 'PetUpgradeFeedRequest':
      return after.fed > before.fed || after.grade > before.grade;
    case 'MuseumSpeedUpExploreRequest':
      return after.startTime === before.startTime && integer(after.endTime, before.startTime) && after.endTime < before.endTime
        && after.factor === before.factor && JSON.stringify(after.heroIds) === JSON.stringify(before.heroIds);
    case 'MuseumUpgradeCaseRequest':
      return after.finish>0 || after.unlocked&&after.level>0;
    case 'MuseumUpgradeExhibitionRequest': case 'MuseumUpgradeKeywordRequest':
    case 'HeroLevelUpRequest': case 'HeroStarUpRequest': case 'HeroSkillLevelUpRequest':
      return integer(after) && after >= verify.level;
    case 'HeroExclusiveLevelUpRequest': case 'HeroExclusiveStarUpRequest':
      return after[exclusiveUpgradeFields[request]] >= verify.level;
    case 'ClickGoldRequest':
      return dayOf(client) === day && integer(after) && after >= before + body.times;
    default:
      return integer(before.level) && integer(after.level)
        && (after.level > before.level || (after.level === before.level && integer(after.enhance) && after.enhance > (before.enhance ?? 0)));
  }
}
