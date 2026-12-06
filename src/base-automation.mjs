import { limitOrUnlimited } from './configured-limits.mjs';
import {guildRecruitLimit} from './guild-contributions.mjs';
import {activityProductionEnabled} from './activity-automation.mjs';
import {petRoomNeedsAdvance} from './pet-room-targets.mjs';
import { cleanupAfterClaim, reconcileCleanup } from './claim-cleanup.mjs';
import { collectAntiqueFloaters } from './antique-floaters.mjs';
import { normalize } from './worlds.mjs';
import { readRoundSnapshot } from './automation-round-snapshots.mjs';
import { displayMaterial } from './config.mjs';
import { budgetPreview, createActionGuard, resourceReserve, exactAutomationId, automationWireId, nativePreferenceEnabled, gatherEnabled, AutomationSkip, reconcileTrackedSpends, pendingBaseMaterialSpends } from './automation-policy.mjs';
import { diveChestKey, planDiveChest, serviceBoats } from './boats.mjs';
import { serviceCargo } from './cargo.mjs';
import { collectFloaters } from './collections.mjs';
import { fishOnce } from './fishing.mjs';
import { upgradeFishingOnce } from './fishing-upgrade.mjs';
import { baseMaterialLedger, executeBaseMaterialSpend, reconcileBaseMaterialSpends } from './base-material-settlement.mjs';
import { rewardData } from './missing-rewards.mjs';
import { redShipSupplyDemand } from './guild-ship.mjs';
import { guildShipActivityBlocker } from './activity-directory.mjs';
import { clock, natural } from './activity-actions.mjs';
import { museumMatchesTarget,planMuseumGuides,museumTripQuote,museumBoothActions,settleMuseumTrip,finishMuseumBooth } from './museum-planning.mjs';
import {observeMaterials} from './observed-materials.mjs';

const rows = (config, name) => config?.tables?.[name]?.data ?? [];
const quantities = list => (list ?? []).map(item => Array.isArray(item) ? { id: item[0], num: Number(item[1]) } : { id: item.id, num: Number(item.num) });
const validCosts = list => Array.isArray(list) && list.length > 0 && list.every(item => typeof item.id === 'string' && Number.isSafeInteger(item.num) && item.num > 0);
const diveChestRecord = 'dive-chest';
const stateByClient = new WeakMap();
function petRooms(buildings, config) {
  return (buildings ?? []).filter(b => b.level > 0 && b.petBreed &&
    (b.type ?? rows(config, 'BuildingUnlockCfg').find(row => row.buildingId === b.buildingId)?.buildingType) === '宠物培育室');
}
function petQueue(room, config) {
  const data = room.petBreed;
  const configured = rows(config, 'BuildingUpgradeCfg').find(row => row.buildingType === '宠物培育室' && row.level === room.level)?.effect?.find(row => row[0] === '培育队列')?.[1];
  if (!Number.isSafeInteger(room.level) || !Number.isSafeInteger(data.maxQLength) || data.maxQLength < 1 ||
      !Array.isArray(data.breedQ) || !Array.isArray(data.maturePets) || (configured != null && (!Number.isSafeInteger(configured) || configured < 1))) return null;
  // 客户端按建筑等级解锁队列；协议的最大长度不能越过已解锁数量。
  return { jobs: data.breedQ.length, mature: data.maturePets.length, capacity: Math.min(room.level, data.maxQLength, configured ?? room.level) };
}

export function factoryDetailView(building, survey, config, productIcon) {
  const { factoryQ, finishedProducts, autoProductId } = building.factory;
  const recipes = config?.tables?.BuildingProduceCfg?.data;
  const productIds = new Set((recipes ?? [])
    .filter(recipe => recipe.buildType === building.type && recipe.unlockLevel <= building.level)
    .map(recipe => recipe.itemId));
  const name = id => displayMaterial(config, id);
  const addProduct = id => { if (typeof id === 'string' && id) productIds.add(id); };

  const queue = Array.isArray(factoryQ) ? factoryQ.map(job => {
    const id = job?.productId;
    const finish = job?.finishTime;
    const endAt = Number.isSafeInteger(finish) && finish > 0 ? finish : null;
    addProduct(id);
    const status = !id ? '未同步' : endAt ? '生产中' : finish == null || finish === 0 ? '排队中' : '未同步';
    return { itemId:id, name: id ? name(id) : '未知产品', icon: id ? productIcon?.(id) : null,
      endAt, status, index: job?.idx ?? 0 };
  }) : null;

  const ready = new Map();
  const readyKnown = Array.isArray(finishedProducts) && finishedProducts.every(item =>
    typeof item?.id === 'string' && item.id && Number.isSafeInteger(item.num) && item.num >= 0);
  for (const item of Array.isArray(finishedProducts) ? finishedProducts : []) {
    addProduct(item?.id);
    if (readyKnown) ready.set(item.id, (ready.get(item.id) ?? 0) + item.num);
  }
  addProduct(autoProductId);

  const products = recipes || productIds.size ? [...productIds].map(id => ({
    name: name(id),
    icon: productIcon?.(id),
    stock: survey.stockKnown ? survey.stock.get(id) ?? 0 : null,
    ready: readyKnown ? ready.get(id) ?? 0 : null,
  })) : null;
  return { queue, products };
}

export function baseCraftQueues(survey, config, buildingIcon) {
  const result = { forge: [], breed: [] };
  const qualities = { BLUE: '蓝', PURPLE: '紫', ORANGE: '橙', RED: '红' };
  const equipment = new Map(rows(config, 'EquipCfg').map(row => [row.id, row]));
  const recipes = new Map(rows(config, 'BuildingEquipMakeCfg').map(row => [row.makeId, row]));
  const species = new Map(rows(config, 'PetSpeciesCfg').map(row => [row.spId, row.name]));
  const pets = new Map(rows(config, 'PetBreedCfg').map(row => [row.petId,
    species.has(row.spId) ? species.get(row.spId) + (qualities[row.quality] ? '（' + qualities[row.quality] + '）' : '') : row.petId]));
  const time = value => Number.isSafeInteger(value) && value > 0 ? value : null;
  const nameWithStar = (name, star) => name + (time(star) ? ' · ' + star + ' 星' : '');
  for (const building of survey.buildings ?? []) {
    if (building.type !== '装备厂' && building.type !== '宠物培育室') continue;
    const row = { buildingId: building.buildingId, level: building.level, icon: buildingIcon?.(building.type),
      state: building.level > 0 ? '' : building.buildFinishTime > survey.serverNow ? '建造中' : building.buildFinishTime > 0 ? '待竣工' : '未建成',
      jobs: [], capacity: null, used: null, mature: null,
      nativeAuto: typeof building.auto === 'boolean' ? building.auto : null };
    if (building.type === '装备厂') {
      result.forge.push(row);
      if (row.state) continue;
      const making = building.equipMaking;
      row.capacity = 1;
      row.used = making ? 1 : 0;
      if (making) {
        const equip = equipment.get(making.equipId), recipe = recipes.get(making.makeId);
        const possible = new Set(rows(config, 'EquipMakeLibCfg').filter(entry => entry.libId === recipe?.libId)
          .map(entry => equipment.get(entry.equipId)?.quality));
        const quality = qualities[equip?.quality ?? (possible.size === 1 ? possible.values().next().value : '')];
        const label = equip?.name || making.equipId || recipe?.type || '当前锻造批次';
        row.jobs.push({ name: nameWithStar(label + (quality ? '（' + quality + '）' : ''), making.star), startAt: null, endAt: time(making.finishTime), status: '锻造中' });
      }
      continue;
    }
    result.breed.push(row);
    if (row.state) continue;
    const breed = building.petBreed, counts = breed ? petQueue(building, config) : null;
    row.capacity = counts?.capacity ?? null;
    row.used = Array.isArray(breed?.breedQ) ? breed.breedQ.length : null;
    row.mature = Array.isArray(breed?.maturePets) ? breed.maturePets.length : null;
    if (row.used === null || row.mature === null) row.state = '队列数据未同步';
    for (const job of Array.isArray(breed?.breedQ) ? breed.breedQ : []) {
      const label = pets.get(job.petId) || job.petId || '当前培育批次';
      row.jobs.push({ name: nameWithStar(label, job.star), startAt: time(job.startTime), endAt: time(job.finishTime), status: '培育中' });
    }
    for (const pet of Array.isArray(breed?.maturePets) ? breed.maturePets : []) {
      const label = pets.get(pet.petId) || pet.petId || '已完成培育';
      row.jobs.push({ name: nameWithStar(label, pet.star), startAt: null, endAt: null, status: '待领取' });
    }
  }
  return result;
}
function museumRevenue(value) {
  if (value === 0 || value === '0' || (value?.low === 0 && value?.high === 0)) return '0';
  return exactAutomationId(value);
}

function normalizeBaseReply(request, raw) {
  if (request === 'GuildShipRequest') return rewardData(raw);
  const value = normalize(raw);
  if (request === 'MuseumInfoRequest' && value) value.uncollectedRevenue = museumRevenue(raw.uncollectedRevenue);
  if (request === 'OnWaterRequest') for(const[index,b]of(value.building??[]).entries())if(b.petServe)b.petServe.petUid=exactAutomationId(raw.building[index].petServe?.petUid);
  if (request === 'AllPetRequest') for (const [index, pet] of (value.pets ?? []).entries()) pet.uid = exactAutomationId(raw.pets[index].uid);
  return value;
}
// 客户端 WorldIdRule：百万位以上的后三位为赛季。
export function gameSeason(player) {
  const id = Number(player?.worldId?.toString?.() ?? player?.worldId);
  return Number.isSafeInteger(id) && id > 0 ? Math.floor(id / 1_000_000 % 1000) : null;
}

// 这些状态由登录后的服务器推送提供，不能根据本地配置表伪造一个“正在进行”的活动或事件。
export function watchBasePushes(client) {
  if (stateByClient.has(client)) return stateByClient.get(client);
  const state = { choices: new Map(), raids: new Map(), choiceObserved: false, invalidChoice: false };
  stateByClient.set(client, state);
  const reset=()=>{state.choices.clear();state.raids.clear();state.choiceObserved=false;state.invalidChoice=false;};
  client.on?.('login',reset);client.on?.('close',reset);
  client.on?.('message', ({ name, body }) => {
    if (name === 'SCChoiceEventUpdate') {
      state.choiceObserved = true;
      for (const raw of body?.events ?? []) {
        const uid = exactAutomationId(raw.uid);
        if (uid) state.choices.set(uid, { ...normalize(raw), uid });
        else state.invalidChoice = true;
      }
    }
    let raids;
    if (name === 'SCAllActivity' && Array.isArray(body?.raid)) {
      state.raids.clear();
      raids = body.raid;
    } else if (name === 'SCHeroRaidOpen' && body?.raid) {
      raids = [body.raid];
    } else return;
    // 共用活动推送对象，已确认的交单回包会更新其 order，排产随后使用新需求。
    for (const raid of raids) if (Number.isSafeInteger(raid?.raidId) && raid.raidId > 0) state.raids.set(raid.raidId, raid);
  });
  return state;
}

export async function surveyBaseAutomation(client, protocol, config, player, settings, waterSurvey, { ledger, demandsOnly = false, reuseRoundSnapshot = false } = {}) {
  const notes = [], notesBySetting = {};
  const state = watchBasePushes(client);
  if (state.invalidChoice) {
    notes.push('部分随机事件的标识无法精确确认，已跳过');
    notesBySetting['events.enabled'] = [notes.at(-1)];
  }
  const needs = new Set(settings?.factory.demandFirst || settings?.factory.cooperateNative || settings?.factory.speedUpSources.length
    ? settings.factory.demandPriority : []);
  const get = async (request, response = request.replace(/Request$/, 'Response')) => {
    const field = { MuseumInfoRequest: 'museum', AllHeroRequest: 'museum.enabled',
      AllPetRequest: 'petRoom.advance', ClickGoldInfoRequest: 'gold.enabled' }[request];
    const missing = text => {
      notes.push(text);
      if (field) (notesBySetting[field] ??= []).push(text);
      return null;
    };
    if (!protocol[request] || !protocol[response]) return missing(`${request} 的状态接口不可用`);
    try {
      const reply = await (reuseRoundSnapshot && (request === 'OnWaterRequest' || request === 'AllHeroRequest')
        ? readRoundSnapshot(client, request, 8000) : client.request(request, {}, response, 8000));
      return normalizeBaseReply(request, reply);
    }
    catch { return missing(`${request} 本轮未取得状态`); }
  };
  const member = !!exactAutomationId(player?.guildId);
  const speedSources = new Set(settings.loop?.world && settings.factory.enabled
    ? settings.factory.speedUpSources.filter(source => needs.has(source)) : []);
  const recruitSpeedOnly = member && speedSources.has('guildRecruit') && !settings.guildRecruit?.enabled;
  const needsGuildShip = member && needs.has('guildShip');
  const readGuildShip = needsGuildShip && !guildShipActivityBlocker(client);
  const [museum, heroes, pets, gold, guildOrder, guildShip, radar] = await Promise.all([
    settings.museum.enabled || (!demandsOnly && settings.museum.collectRevenue) || settings.museum.upgrade || settings.museum.unlockCases || needs.has('museum')
      ? get('MuseumInfoRequest') : null,
    settings.museum.enabled ? get('AllHeroRequest') : null,
    settings.petRoom?.enabled ? get('AllPetRequest') : null,
    !demandsOnly && settings.gold.enabled ? get('ClickGoldInfoRequest') : null,
    member && needs.has('guildRecruit') ? get('GuildOrderRequest') : null,
    readGuildShip ? get('GuildShipRequest') : null,
    needs.has('refugee') ? get('RadarInfoRequest') : null,
  ]);
  if(settings.petRoom?.enabled){const live=await get('OnWaterRequest');if(live?.building)waterSurvey={...waterSurvey,buildings:waterSurvey.buildings.map(b=>({...b,petServe:live.building.find(v=>v.buildingId===b.buildingId)?.petServe??b.petServe}))};}
  let guildRecruitRemaining=null;
  if (settings.guildRecruit?.enabled || recruitSpeedOnly) {
    const reply = await get('CounterInfoRequest'), limit = guildRecruitLimit(config,player);
    const counter = reply?.counters?.filter(row => row.type === 'DAILY_FINISH_GUILD_ORDER');
    if (counter?.length <= 1 && (limit !== null || recruitSpeedOnly)) {
      const used = counter[0]?.num ?? 0;
      const cap = recruitSpeedOnly ? Infinity : settings.guildRecruit.dailyLimit;
      if (Number.isSafeInteger(used) && used >= 0) guildRecruitRemaining = limit === null ? 0
        : Math.max(0, Math.min(cap, limit < 0 ? Infinity : limit) - used);
    }
  }
  const shipReadKnown = readGuildShip && !guildShipActivityBlocker(client, guildShip?.period)
    && Array.isArray(guildShip?.ship) && Array.isArray(guildShip?.ownRun);
  const guildShipClosed = client.guildShipWindow !== false && !!guildShipActivityBlocker(client);
  const demandKnown = (!member || !needs.has('guildRecruit') || !!guildOrder &&
    (!(settings.guildRecruit?.enabled || recruitSpeedOnly) || guildRecruitRemaining !== null))
    && (!needsGuildShip || guildShipClosed || shipReadKnown)
    && (!needs.has('refugee') || Array.isArray(radar?.radarInfo?.events))
    && (!needs.has('museum') || !(settings.museum.enabled || settings.museum.upgrade) || !!museum);
  const redShipDemand = shipReadKnown && (settings.guildShip?.produceMissing || speedSources.has('guildShip'))
    ? redShipSupplyDemand(guildShip, config, player, settings, waterSurvey, ledger, clock(client),
      {forSpeedUp:speedSources.has('guildShip')}) : null;
  if (Array.isArray(museum?.exploreStages)) observeMaterials(client,'museum',museum.exploreStages
    .flatMap(stage=>quantities(stage.expedition?.cost?.asset).map(row=>row.id)));
  return { now: waterSurvey.serverNow ?? waterSurvey.now, player, world: waterSurvey, demandKnown, guildRecruitRemaining, museum, heroes: heroes?.heroes ?? [], pets: pets?.pets ?? [], gold,
    guildOrder, recruitSpeedOnly, guildShip, redShipDemand, radar, choices: [...state.choices.values()], raids: [...state.raids.values()].map(raid=>normalize(raid)), choiceObserved: state.choiceObserved, notes, notesBySetting };
}

function museumFactor(stage, snapshot, config, settings, busy = new Set()) {
  const p = settings.museum;
  const costs = quantities(stage.expedition?.cost?.asset);
  const recommended = p.factorMode === 'recommended';
  const matched = !recommended && p.materialFactor && costs.some(item => p.factorMaterials.includes(item.id) || (p.stockThreshold > 0 && snapshot.world.have(item.id) <= p.stockThreshold));
  let selected = matched ? p.matchedFactor : p.factor;
  const available = rows(config, 'MuseumExploreTimeFactorCfg').filter(row => row.playerLevel <= (snapshot.player?.level ?? 0)).map(row => row.factor);
  if (recommended) {
    const conditions = rows(config, 'MuseumExpeditionConditionCfg').filter(row => row.conditionId === stage.expedition?.conditionId);
    const condition = conditions.length === 1 ? conditions[0] : null;
    const blocked = reason => ({ factor:0, matched, costs, reason });
    if (!natural(condition?.heroStar) || !natural(condition.heroQualityIndex) || !natural(condition.heroCount) || condition.heroCount < 1
      || typeof condition.careerLimit !== 'string' || typeof condition.factionLimit !== 'string')
      return blocked('推荐英雄条件待同步');
    const roster = snapshot.heroes.map(hero => hero.heroId);
    if (roster.some(id => !id) || new Set(roster).size !== roster.length) return blocked('英雄名单待同步');
    const definitions = new Map(rows(config, 'HeroCfg').map(row => [row.id, row]));
    const ranks = { GREEN:0, BLUE:1, PURPLE:2, ORANGE:3, RED:4 };
    const candidates = snapshot.heroes.filter(hero => !busy.has(hero.heroId)).map(hero => {
      const definition = definitions.get(hero.heroId), quality = ranks[definition?.quality] ?? definition?.qualityIndex;
      const known = !!definition && natural(quality) && natural(hero.star ?? 0) && natural(hero.exclusive?.star ?? 0)
        && (!condition.careerLimit || typeof definition.career === 'string')
        && (!condition.factionLimit || typeof definition.faction === 'string');
      const match = known && (hero.star ?? 0) + (hero.exclusive?.star ?? 0) >= condition.heroStar && quality >= condition.heroQualityIndex
        && (!condition.careerLimit || definition.career === condition.careerLimit)
        && (!condition.factionLimit || definition.faction === condition.factionLimit);
      return { hero, known, match };
    });
    candidates.sort((a,b) => Number(b.match) - Number(a.match) || Number(b.hero.power ?? 0) - Number(a.hero.power ?? 0));
    const team = candidates.slice(0, condition.heroCount);
    const count = team.filter(row => row.match).length;
    if (team.length < condition.heroCount) return blocked('没有足够的空闲英雄');
    if (count !== team.length && candidates.some(row => !row.known)) return blocked('推荐英雄资料待同步');
    if (!count && !p.noRecommendedFallback) return blocked('暂无符合推荐条件的英雄');
    selected = count === team.length ? p.fullRecommendedFactor : count > 0 ? p.partialRecommendedFactor : p.noRecommendedFactor;
    const factor = Math.max(0, ...available.filter(value => natural(value) && value <= selected));
    return factor ? { factor, costs, matched, heroIds:team.map(row => row.hero.heroId), recommendedCount:count,
      matchingAvailable:candidates.filter(row=>row.match).length }
      : blocked('探宝倍数尚未解锁');
  }
  return { factor: Math.min(selected, Math.max(1, ...available)), matched, costs };
}

function stageAvailable(stage, snapshot, config, settings) {
  const row = rows(config, 'MuseumExpeditionStageCfg').find(r => r.stageId === stage.stageId);
  if (!row || (settings.museum.maps.length && !settings.museum.maps.includes(String(stage.stageId)))) return false;
  if (!museumMatchesTarget(config,stage,settings.museum.targetFragments)) return false;
  const requirement = row.areaLevelReq ?? [];
  return !requirement.length || (snapshot.museum?.exhibitions ?? []).some(ex => ex.exhibitionId === requirement[0] && ex.level >= requirement[1]);
}

function museumCandidates(stages,snapshot,config,settings,busy) {
  return stages.filter(stage=>!(stage.expedition?.endTime>0)&&stageAvailable(stage,snapshot,config,settings))
    .map(stage=>({stage,...museumFactor(stage,snapshot,config,settings,busy)}))
    .sort((a,b)=>Number(a.matched)-Number(b.matched)||
      (a.matchingAvailable??Infinity)-(b.matchingAvailable??Infinity)||a.stage.stageId-b.stage.stageId);
}

function petAdvanceCosts(building) {
  const items = quantities(building.petServe?.upgradeRequirements);
  if (!validCosts(items)) return [];
  const totals = new Map();
  for (const { id, num } of items) totals.set(id, (totals.get(id) ?? 0) + num);
  return [...totals].map(([id, num]) => ({ id, num }));
}

function petAdvanceProgress(pet, config) {
  if (!pet) return null;
  const grade = pet.grade ?? 0;
  const required = rows(config, 'PetFeedAttrCfg').filter(row => row.level === grade)
    .reduce((sum, row) => sum + (row.attrCounts ?? []).reduce((n, count) => n + count, 0), 0);
  const fed = (pet.profFeed ?? []).reduce((sum, prof) => sum + (prof.attrFeed ?? []).reduce((n, attr) => n + attr.times, 0), 0);
  const next = rows(config, 'PetAdvancedCfg').find(row => row.grade === grade + 1);
  return required > 0 && Number.isSafeInteger(fed) && fed >= 0 ? { required, fed, next, grade } : null;
}

export function baseDemands(snapshot, config, settings) {
  const demands = [];
  const add = (source, requirements, flags) => {
    const items = quantities(requirements);
    if (validCosts(items)) demands.push({ source, requirements:items, ...flags });
  };
  const museumStages = snapshot.museum?.exploreStages ?? [];
  const museumBusy = new Set(museumStages.filter(stage => stage.expedition?.endTime > 0).flatMap(stage => stage.expedition.heroIds ?? []));
  let museumOrders = 0;
  for (const { stage } of settings.museum.enabled?museumCandidates(museumStages,snapshot,config,settings,museumBusy):[]) {
    if (settings.museum.maxDispatches && museumOrders >= settings.museum.maxDispatches) break;
    const { factor, costs, heroIds } = museumFactor(stage, snapshot, config, settings, museumBusy);
    if (!factor || !validCosts(costs)) continue;
    add('museum', costs.map(item => ({ ...item, num: item.num * factor })));
    for (const id of heroIds ?? []) museumBusy.add(id);
    museumOrders++;
  }
  if (settings.museum.upgrade) for (const ex of snapshot.museum?.exhibitions ?? []) {
    const next = rows(config, 'MuseumAreaCfg').find(r => r.areaId === ex.exhibitionId && r.level === ex.level + 1);
    if (next && next.playerLevelReq <= (snapshot.player?.level ?? 0)) add('museum', next.costArr);
  }
  if (settings.museum.unlockCases) for(const step of museumBoothActions(config,snapshot.museum,snapshot.now))
    if(step.costs?.length)add('museum', step.costs);
  const recruit = snapshot.guildOrder?.order;
  if (snapshot.recruitSpeedOnly) {
    if (snapshot.guildRecruitRemaining > 0 && recruit?.nextRefreshTime > snapshot.now &&
      !recruit.requirements?.some(item => settings.guildRecruit?.blockedMaterials?.includes(item.id)))
      add('guildRecruit', recruit.requirements, {speedUpOnly:true});
  } else if (!settings.guildRecruit?.enabled || snapshot.guildRecruitRemaining > 0) add('guildRecruit', recruit?.requirements);
  if (snapshot.redShipDemand) demands.push(snapshot.redShipDemand);
  if (!settings.guildShip?.produceMissing) {
    const self = exactAutomationId(snapshot.player?.playerId ?? snapshot.player?.id);
    const guildShips = new Map([...(snapshot.guildShip?.ship ?? []), ...(snapshot.guildShip?.ownRun ?? [])].map(ship => [ship.shipId, ship]));
    for (const ship of guildShips.values()) if (ship.state === 1) {
      for (const cabin of ship.cabin ?? []) if (self && String(cabin.player?.playerId ?? '') === self) add('guildShip', cabin.order);
    }
  }
  for (const event of snapshot.radar?.radarInfo?.events ?? []) if (!(event.startTime > 0)) add('refugee', event.refugee?.requirements);
  for (const raid of snapshot.raids) {
    if (!(raid.finishTime > snapshot.now) || !(raid.startTime <= snapshot.now) || !raid.order) continue;
    const list = rows(config, 'HeroRaidOrderCfg').filter(r => r.raidId === raid.raidId);
    if (raid.order.orderId <= (raid.order.gotOrderId ?? 0)) continue;
    const row = list.find(r => r.orderId === raid.order.orderId);
    const days = Math.floor((snapshot.now + 28800) / 86400) - Math.floor((raid.startTime + 28800) / 86400) + 1;
    if (row && days >= row.unlockDay) add('heroRaid', row.orderList);
  }
  for (const b of snapshot.world.buildings) {
    if (activityProductionEnabled(settings, 'petAdvance') && b.petServe?.petUid &&
        petRoomNeedsAdvance(b, snapshot.pets, settings.petRoom, config)) {
      const pet = snapshot.pets?.find(row => String(row.uid) === String(b.petServe.petUid));
      const progress = petAdvanceProgress(pet, config);
      if (!progress || (progress.next && progress.fed < progress.required)) add('petAdvance', petAdvanceCosts(b));
    }
    if (activityProductionEnabled(settings, 'petFeed') && petRooms([b], config).length) {
      for (const job of b.petBreed.breedQ ?? []) if (job.finishTime > snapshot.now) add('petFeed', job.feedRequirements);
    }
  }
  if (settings.factory.keepStock > 0) {
    const recipes = rows(config, 'BuildingProduceCfg').filter(r => snapshot.world.factories.some(b => b.type === r.buildType && b.level >= r.unlockLevel && !settings.factory.disabledTypes.includes(b.type)));
    add('factory', recipes.map(r => ({ id: r.itemId, num: Math.min(settings.factory.keepStock, snapshot.world.stockCap) })));
  }
  return demands.filter(record=>activityProductionEnabled(settings,record.source));
}

export async function previewNativeAutomation(client, config, player, settings, flags, world, usage, ledger) {
  const actions = [], cargoNotes = [], gatherNotes = [];
  const enabled = key => flags[key] === true && nativePreferenceEnabled(settings, key);
  const reads = new Set(['FishEncyclopediaRequest','OnWaterRequest', 'AllItemRequest', 'AllResourceRequest', 'GameEffectRequest', 'CargoShipsRequest', 'WeekInfoRequest', 'WeekOrderInfoRequest']);
  // 除 dryRun 分支外再限定请求白名单，预览路径始终不能发送游戏写入。
  const readonly = new Proxy(client, { get(target, key) {
    if (key === 'request') return (name, ...args) => {
      if (!reads.has(name)) throw new Error('只读预览不允许此游戏动作');
      return target.request(name, ...args);
    };
    if (key === 'sendWatch' || key === 'send') return () => { throw new Error('只读预览禁止发送游戏写入'); };
    const value = target[key];
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  const record = entry => {
    if (entry?.action) actions.push(entry.action);
    else if (entry?.reason || entry?.error) gatherNotes.push((entry.label || '采集') + '：' + (entry.reason || entry.error));
  };
  const group = async (label, action, conditions = gatherNotes) => {
    try { await action(); } catch (error) { conditions.push(label + '：' + error.message); }
  };
  if (enabled('autoFish')) await group('钓鱼', async () => record(await fishOnce(readonly, config, () => enabled('autoFish'), { dryRun: true, fishBook: settings.gather.fishBook })));
  if (enabled('fishEnhance')) await group('钓具养成', async () => record(await upgradeFishingOnce(readonly, config, { playerLevel: player?.level,
    reserveGold: settings.gather.fishingGoldReserve, targetLevel: settings.gather.targetLevel, enabled: () => enabled('fishEnhance'), dryRun: true })));
  if (['autoDive', 'autoSalvage', 'diveEnhance', 'salvageEnhance'].some(enabled)) await group('船只', () => serviceBoats(readonly, config, enabled, record, { settings, dryRun: true }));
  if (enabled('antiqueFloaters')) await group('藏品宝箱',()=>collectAntiqueFloaters(readonly,config,{enabled:()=>enabled('antiqueFloaters'),report:record,dryRun:true}));
  if (enabled('floaters')) await group('漂浮物', () => collectFloaters(readonly, config, world.floaters, enabled, record, { settings, dryRun: true }));
  if (enabled('cargo') && player?.level >= (rows(config, 'CargoUnlockCfg')[0]?.playerLevel ?? 9)) await group('贸易港', () => serviceCargo(readonly, config, {
    enabled: () => enabled('cargo'), getSettings: () => settings, player, ledger: ledger ?? { snapshot: () => usage }, dryRun: true,
    log(label, details) {
      if (details?.action) actions.push(details.action);
      else if (details?.skipped) cargoNotes.push(details.reason ? label + '，' + details.reason : label);
    },
  }), cargoNotes);
  return { actions, notes: [...gatherNotes, ...cargoNotes], gatherNotes, cargoNotes };
}

export function planBaseAutomation(snapshot, config, settings, usage = {}, { ledger } = {}) {
  const actions = [], notes = [...snapshot.notes];
  // 运行概览按模块行展示原因；通用 notes 会串到别的模块行上，这里同步按模块归类。
  const moduleNotes = {};
  const notesBySetting = Object.fromEntries(Object.entries(snapshot.notesBySetting ?? {}).map(([key, notes]) => [key, [...notes]]));
  const note = (module, text, setting = module) => {
    notes.push(text);
    (moduleNotes[module] ??= []).push(text);
    (notesBySetting[setting] ??= []).push(text);
  };
  const { world, now, player } = snapshot;
  const working = new Map(world.stock);
  const free = id => (working.get(id) ?? 0) - resourceReserve(settings, id);
  const add = step => {
    if ((step.costs ?? []).some(item => !Number.isSafeInteger(item.num) || item.num < 0 || free(item.id) < item.num)) {
      note(step.setting.split('.')[0], `${step.label}：现有材料不足或需保留`, step.setting);
      return false;
    }
    for (const item of step.costs ?? []) working.set(item.id, (working.get(item.id) ?? 0) - item.num);
    actions.push({ scope: 'base', ...step });
    return true;
  };
  if (settings.loop.world) {
    const modules = [['museum', planMuseum], ['petFeed', planPets]];
    const priority = settings.factory.demandPriority;
    if (settings.factory.demandFirst && priority.includes('petAdvance')) {
      const rank = source => priority.includes(source) ? priority.indexOf(source) : priority.length;
      modules.sort(([a], [b]) => rank(a) - rank(b));
    }
    for (const [, plan] of modules) plan();
    if (settings.events.enabled) {
      if (!snapshot.choiceObserved) note('events', '随机事件：尚未收到本次连接的事件状态');
      for (const event of snapshot.choices) {
        const row = rows(config, 'EventChoiceCfg').find(r => r.eventId === event.eventId);
        const option = row?.title === '发现海上资源补给' && row.option2 === '建造居民房' ? 2 : row?.title === '居民想要离开' && row.option2 === '让他离开' ? 2 : settings.events.otherOption ?? 1;
        if (option == null) { note('events', `随机事件“${row?.title ?? event.eventId}”留待手动选择`); continue; }
        add({ kind: 'choiceEvent', setting: 'events.enabled', request: 'SelectChoiceRequest', response: 'GotRewardResponse', body: { uid: String(event.uid), optionIndex: option }, label: `${row?.title ?? '随机事件 '+event.eventId}：${row?.['option'+option] ?? '自动选择第'+option+'项'}` });
      }
    }
    const keys = world.stockKnown === false ? null : free(diveChestKey);
    const pending = gatherEnabled(settings) && settings.gather.keyOpen && [0,1].includes(settings.gather.keyOpenPerRound ?? 1) && ledger?.hasKey?.(diveChestRecord);
    const chest = planDiveChest(config, { buildings: world.buildings, level: world.divingLevel?.level, keys }, settings);
    if (pending) {
      note('gather', '钥匙开箱：前次扣除待核对');
      actions.push({ kind: 'diveKey', scope: 'base', setting: 'gather.keyOpen', reconcileOnly: true, costs: [], label: '只读核对前次保险箱钥匙扣除' });
    } else if (chest.action) add(chest.action);
    else if (chest.reason) note('gather', '钥匙开箱：' + chest.reason);
  }
  if (settings.loop.dailies && settings.gold.enabled) {
    const info = snapshot.gold?.info;
    const price = rows(config, 'OfflineParamCfg').find(r => r.paramName === '点金价格')?.paramValue;
    if (!info || !Number.isSafeInteger(price) || price < 1) note('gold', '付费点金：未能确认当天次数和单价');
    else {
      const recorded = Math.max(info.paidTimes ?? 0, usage.counters?.goldPaidTimes ?? 0);
      const remaining = Math.max(0, Math.min(settings.gold.times, info.maxPaidTimes ?? 0) - recorded);
      const budget = settings.resources.allowDiamonds ? Math.max(0, limitOrUnlimited(settings.resources.diamondDailyLimit) - (usage.counters?.diamonds ?? 0)) : 0;
      const count = Math.min(remaining, Math.floor(Math.max(0, free('RUBY')) / price), Math.floor(budget / price));
      if (count > 0) add({ kind: 'paidGold', setting: 'gold.enabled', scope: 'daily', request: 'ClickGoldRequest', response: 'ClickGoldResponse', body: { times: count, free: false },
        costs: [{ id: 'RUBY', num: count * price }], counters: { goldPaidTimes: count }, counterMinimums: { goldPaidTimes: info.paidTimes ?? 0 },
        verify: { paidBefore: info.paidTimes ?? 0 }, label: `付费点金 ${count} 次（今日目标 ${settings.gold.times}，已完成 ${info.paidTimes ?? 0}）` });
      else if (remaining > 0) note('gold', '付费点金：钻石开关、保留余额或每日额度限制了本次操作');
      else if (recorded > (info.paidTimes ?? 0)) note('gold', `付费点金：游戏已完成 ${info.paidTimes ?? 0} 次，已计入或预留 ${recorded} 次，等待未确认结果，不再追加`);
    }
  }
  const checked = budgetPreview(actions, world.stock, settings, usage);
  for (const [setting, reasons] of Object.entries(checked.notesBySetting)) {
    (notesBySetting[setting] ??= []).push(...reasons);
    (moduleNotes[setting.split('.')[0]] ??= []).push(...reasons);
  }
  return { actions: checked.actions, notes: [...notes, ...checked.notes], moduleNotes, notesBySetting, demands: baseDemands(snapshot, config, settings) };

  function planMuseum() {
    const pref = settings.museum, data = snapshot.museum;
    if (!pref.enabled && !pref.collectRevenue && !pref.upgrade && !pref.unlockCases) return;
    if (!data?.exhibitions?.length && !data?.exploreStages?.length) {
      const unlock = Math.min(...rows(config, 'BuildingUnlockCfg').filter(row => row.buildingType === '博物馆' && natural(row.playerLevel)).map(row => row.playerLevel));
      if (Number.isFinite(unlock) && natural(player?.level) && player.level < unlock) {
        note('museum', `博物馆：角色达到 ${unlock} 级后解锁`);
        return;
      }
    }
    if (!data) { note('museum', '博物馆：本轮未取得状态，待开放或连接恢复后再检查'); return; }
    if (pref.unlockCases) for(const step of museumBoothActions(config,data,now))add(step);
    if (pref.collectRevenue) {
      const balance = museumRevenue(data.uncollectedRevenue);
      if (balance && balance !== '0') add({ kind: 'museumRevenue', setting: 'museum.collectRevenue',
        request: 'MuseumCollectRevenueRequest', response: 'MuseumCollectRevenueResponse', body: {}, label: '领取博物馆展品产物' });
      else note('museum', balance === '0' ? '当前没有未领取的展品收益' : '展品未领取收益待同步', 'museum.collectRevenue');
    }
    if (pref.enabled) {
      const claimed = new Set((data.claimedAchievements ?? []).map(Number));
      for (const row of rows(config, 'MuseumAchievementCfg')) if (!claimed.has(row.score) && Number(data.topPopularity ?? data.popularity ?? 0) >= row.score) {
        add({ kind: 'museumAchievement', setting: 'museum.enabled', request: 'MuseumClaimAchievementRequest', response: null, body: { popularityThreshold: row.score }, label: `领取博物馆人气 ${row.score} 成就` });
      }
      for (const stage of data.exploreStages ?? []) {
        if (!(stage.expedition?.endTime > 0)) continue;
        if (stage.expedition.endTime <= now) add({ kind:'museumComplete',setting:'museum.enabled',request:'MuseumCompleteExploreRequest',
          response:'MuseumCompleteExploreResponse',body:{stageId:stage.stageId},verify:{finish:stage.expedition.endTime},label:`领取地图 ${stage.stageId} 的探宝结果` });
      }
      if (pref.useGuide) {
        const guides = Math.max(0, Math.min(free('博物馆加速'), limitOrUnlimited(pref.dailyGuideLimit) - (usage.counters?.museumGuides ?? 0)));
        const allocation = planMuseumGuides(config, data.exploreStages ?? [], pref, now, guides);
        for (const reason of allocation.notes) note('museum', reason, 'museum.useGuide');
        for (const {stage, useNum, savedSeconds} of allocation.selected) {
          const last = savedSeconds - (useNum-1) * 1800;
          const time = (last >= 60 ? Math.floor(last/60) + ' 分' : '') + (last%60 ? last%60 + ' 秒' : '');
          const detail = useNum > 1 && last !== 1800 ? '前 ' + (useNum-1) + ' 本各省 30 分，末本省 ' + time : '每本省 ' + time;
          add({ kind: 'museumGuide', setting: 'museum.useGuide', request: 'MuseumSpeedUpExploreRequest', response: 'MuseumSpeedUpExploreResponse', body: { stageId: stage.stageId, useNum },
            costs: [{ id: '博物馆加速', num: useNum }], counters: { museumGuides: useNum },
            verify: { startTime:stage.expedition.startTime, endTime:stage.expedition.endTime, progress:stage.progress },
            label: `地图 ${stage.stageId} 使用 ${useNum} 本探险指南 · ${detail}` });
        }
      }
      const occupied = (data.exploreStages ?? []).filter(stage => stage.expedition?.endTime > 0);
      const maxTeams = Math.max(0, ...rows(config, 'MuseumExpeditionTeamCfg').filter(row => row.playerLevel <= (player?.level ?? 0)).map(row => row.teamCount));
      let freeTeams = Math.min(Math.max(0, maxTeams - occupied.length), pref.maxDispatches || Infinity);
      const busy = new Set(occupied.flatMap(stage => stage.expedition.heroIds ?? []));
      const candidates=museumCandidates(data.exploreStages??[],snapshot,config,settings,busy);
      for (const candidate of candidates) {
        if (!freeTeams) break;
        const { stage } = candidate;
        const { factor, costs, heroIds: recommendedTeam, recommendedCount, reason } = pref.factorMode === 'recommended' ? museumFactor(stage, snapshot, config, settings, busy) : candidate;
        if (!factor) { note('museum', '地图 ' + stage.stageId + '：' + reason, 'museum.enabled'); continue; }
        if (!validCosts(costs)) { note('museum', `地图 ${stage.stageId}：服务器尚未下发派遣材料，本轮不派遣`, 'museum.enabled'); continue; }
        const requirements = costs.map(item => ({ ...item, num: item.num * factor }));
        const condition = rows(config, 'MuseumExpeditionConditionCfg').find(r => r.conditionId === stage.expedition?.conditionId);
        const count = condition?.heroCount ?? 3;
        const heroIds = recommendedTeam ?? snapshot.heroes.filter(hero => !busy.has(hero.heroId))
          .sort((a, b) => Number(b.power ?? 0) - Number(a.power ?? 0)).slice(0, count).map(hero => hero.heroId);
        if (!(count > 0) || heroIds.length !== count) { note('museum', `地图 ${stage.stageId}：没有足够的空闲英雄`, 'museum.enabled'); continue; }
        if (add({ kind: 'museumStart', setting: 'museum.enabled', request: 'MuseumStartExploreRequest', response: 'MuseumStartExploreResponse',
          body: { stageId: stage.stageId, heroIds, factor }, costs: requirements,
          label: `派遣地图 ${stage.stageId}，${factor} 倍探宝`,detail:museumTripQuote(config,stage,snapshot,heroIds,recommendedCount,factor) })) {
          freeTeams--; for (const id of heroIds) busy.add(id);
        }
      }
    }
    if (pref.upgrade) for (const ex of data.exhibitions ?? []) {
      const levels = Array.from({ length: 3 }, (_, index) => Number(ex.keywordLevels?.[index] ?? 0));
      const stageRows = rows(config, 'MuseumAreaIndicatorCfg').filter(row => row.areaId === ex.exhibitionId && row.areaLevel === ex.level);
      const cap = Math.max(0, ...stageRows.map(row => row.level));
      if (!cap) { note('museum', `展区 ${ex.exhibitionId}：缺少当前等级的技能配置`, 'museum.upgrade'); continue; }
      if (levels.every(level => level >= cap)) {
        const next = rows(config, 'MuseumAreaCfg').find(row => row.areaId === ex.exhibitionId && row.level === ex.level + 1);
        if (!next || next.playerLevelReq > (player?.level ?? 0)) continue;
        const costs = quantities(next.costArr);
        if (!validCosts(costs)) { note('museum', `展区 ${ex.exhibitionId}：升级消耗不明`, 'museum.upgrade'); continue; }
        add({ kind: 'museumExhibition', setting: 'museum.upgrade', request: 'MuseumUpgradeExhibitionRequest', response: 'MuseumCaseUpdateResponse', body: { exhibitionId: ex.exhibitionId },
          costs, verify: { level: ex.level + 1 }, label: `博物馆展区 ${ex.exhibitionId} 升至 ${ex.level + 1} 级` });
      } else {
        const index = levels.indexOf(Math.min(...levels));
        const next = rows(config, 'MuseumAreaIndicatorCfg').find(row => row.areaId === ex.exhibitionId && row.level === levels[index] + 1 && row.areaLevel <= ex.level);
        if (!next?.upgradeCost) continue;
        add({ kind: 'museumKeyword', setting: 'museum.upgrade', request: 'MuseumUpgradeKeywordRequest', response: 'MuseumCaseUpdateResponse', body: { exhibitionId: ex.exhibitionId, keywordType: index + 1 },
          costs: quantities([next.upgradeCost]), verify: { index, level: levels[index] + 1 }, label: `博物馆展区 ${ex.exhibitionId} 技能 ${index + 1} 升至 ${levels[index] + 1} 级` });
      }
    }
  }

  function planPets() {
    const pref = settings.pet;
    if (!pref.enabled) return;
    const rooms = petRooms(world.buildings, config);
    if (rooms.some(room => room.auto === true)) {
      note('pet', '游戏内自动培育已开启，控制台暂停培育、领取和喂养', 'pet.enabled');
      return;
    }
    const season = gameSeason(player);
    const matureBefore = rooms.reduce((sum, room) => sum + (room.petBreed.maturePets?.length ?? 0), 0);
    let claimPlanned = false, breedPlanned = false;
    if (!rooms.length) note('pet', '海兽培育：未找到已建成的真实培育室');
    if (matureBefore > 0 && pref.breed) note('pet', pref.claim ? '海兽培育：先领取已完成海兽，确认领取后下次检查再培育' : '海兽培育：有已完成海兽待领取，自动领取已关闭，暂不继续培育', 'pet.breed');
    for (const room of rooms) {
      const data = room.petBreed;
      const queue = petQueue(room, config);
      if (!queue) { note('pet', '海兽培育：队列状态或容量未确认，等待下次检查'); continue; }
      if (pref.breed && queue.jobs >= queue.capacity) note('pet', `海兽培育队列已满（${queue.jobs}/${queue.capacity}），等待完成并领取后再培育`, 'pet.breed');
      if (pref.claim && data.maturePets?.length && !claimPlanned) claimPlanned = add({ kind: 'petClaim', setting: 'pet.claim', request: 'GetMaturePetRequest', response: null, body: {}, verify: { matureBefore }, label: '领取已培育完成的海兽' });
      if (pref.feed) for (const job of data.breedQ ?? []) {
        const costs = quantities(job.feedRequirements);
        if (job.finishTime > now && validCosts(costs)) add({ kind: 'petFeed', setting: 'pet.feed', request: 'PetFeedRequest', response: null, body: { jobIdx: job.idx },
          costs, verify: { room: room.buildingId, petId: job.petId, startTime: job.startTime, finishTime: job.finishTime }, label: `喂养培育队列 ${job.idx}` });
      }
      if (pref.breed && pref.species.length && !breedPlanned && matureBefore === 0 && queue.jobs < queue.capacity) {
        if (!(season > 0)) { note('pet', '海兽培育：无法确认当前赛季，本轮不开始培育', 'pet.breed'); continue; }
        const quality = ['BLUE', 'PURPLE', 'ORANGE', 'RED'];
        const candidates = rows(config, 'PetBreedCfg').filter(row => pref.species.includes(String(row.spId)) && row.season <= season && quality.includes(row.quality) && quality.indexOf(row.quality) <= quality.indexOf(pref.quality))
          .sort((a, b) => quality.indexOf(a.quality) - quality.indexOf(b.quality) || pref.species.indexOf(String(a.spId)) - pref.species.indexOf(String(b.spId)));
        for (const row of candidates) {
          const original = quantities(row.cost);
          if (!validCosts(original)) continue;
          const costs = original.map(item => ({ ...item }));
          let universal = false;
          const own = costs[0];
          const missing = Math.max(0, own.num - Math.max(0, free(own.id)));
          if (missing > 0 && pref.universal) {
            const name = ({ BLUE: '蓝', PURPLE: '紫', ORANGE: '橙', RED: '红' })[row.quality];
            const item = row.spId <= 3 ? `${name}宠基因自选包` : ['ORANGE', 'RED'].includes(row.quality) ? `${name}宠基因自选包2` : null;
            if (item && free(item) >= missing) { own.num -= missing; costs.push({ id: item, num: missing }); universal = true; }
          }
          if (costs.some(item => free(item.id) < item.num)) continue;
          breedPlanned = add({ kind: 'petBreed', setting: 'pet.breed', request: 'PetBreedRequest', response: null, body: { petId: row.petId, universal }, costs: costs.filter(item => item.num > 0),
            verify: { queueBefore: rooms.reduce((sum, room) => sum + (room.petBreed.breedQ?.length ?? 0), 0) },
            label: `培育${rows(config, 'PetSpeciesCfg').find(s => s.spId === row.spId)?.name ?? row.petId}（${({ BLUE: '蓝', PURPLE: '紫', ORANGE: '橙', RED: '红' })[row.quality]}）` });
          break;
        }
        if (!breedPlanned) note('pet', '海兽培育：当前配方未开放或材料不足', 'pet.breed');
      }
    }
  }
}

export function basePlanStatus(plan, settings) {
  const statuses = new Map();
  const groups = { museum: ['enabled', 'collectRevenue', 'upgrade', 'useGuide','unlockCases'], pet: ['enabled', 'claim', 'breed', 'feed', 'release'],
    events: ['enabled'], gold: ['enabled'] };
  for (const [group, fields] of Object.entries(groups)) {
    const preferences = settings[group];
    if (!(group === 'gold' ? settings.loop.dailies : settings.loop.world) || (group === 'pet' && !preferences.enabled)) continue;
    const keys = fields.filter(field => preferences[field] && (field !== 'useGuide' || preferences.enabled)).map(field => group + '.' + field);
    for (const key of keys) {
      const aggregate = key === 'pet.enabled' || key === 'museum.enabled';
      const relevant = aggregate ? keys.filter(field => field !== 'museum.collectRevenue') : [key];
      const count = plan.actions.filter(step => relevant.includes(step.setting)).length;
      const notes = [...new Set([...(plan.notesBySetting[group] ?? []), ...relevant.flatMap(field => plan.notesBySetting[field] ?? [])])];
      if (key === 'pet.release' && !count && !notes.length) continue;
      statuses.set(key, (count ? '本次计划 ' + count + ' 项' : '已核对，当前无符合条件的动作') +
        (notes.length ? '。' + notes.join('。') : ''));
    }
  }
  return statuses;
}

async function openDiveChest(client, config, step, { getSettings, settings, enabled, ledger, player }) {
  const allowed = () => enabled() && client.connected !== false && getSettings() === settings
    && gatherEnabled(settings) && settings.gather.keyOpen && [0,1].includes(settings.gather.keyOpenPerRound ?? 1);
  const wait = reason => ({ ok: false, skipped: true, reason });
  const balance = async () => {
    const bag = normalize(await client.request('AllItemRequest', {}, 'AllItemResponse', 8000));
    if (!Array.isArray(bag?.items)) return null;
    const rows = bag.items.filter(item => (item?.itemId ?? item?.id) === diveChestKey);
    if (rows.length === 0) return 0;
    return rows.length === 1 && Number.isSafeInteger(rows[0].num) && rows[0].num >= 0 ? rows[0].num : null;
  };
  if (!ledger) return wait('钥匙开箱记录不可用');
  if (!allowed()) return wait('钥匙开箱设置已变化或已暂停');
  const keys = await balance();
  if (keys === null) return wait('保险箱钥匙库存未同步');
  if (!allowed()) return wait('钥匙开箱设置已变化或已暂停');
  const pending = ledger.keyRecord(diveChestRecord);
  if (pending) {
    if (!pending.confirmed && !(keys < pending.details?.before)) {
      return wait('前次开箱待确认，未重复使用钥匙');
    }
    if (!pending.confirmed) ledger.resolveKey(diveChestRecord, true);
    ledger.releaseCompletedKey(diveChestRecord);
    return { ok: true, status: 'confirmed', reason: '已回读确认前次保险箱钥匙扣除' };
  }
  if (step.reconcileOnly) return wait('前次开箱已核对');
  if (keys === 0) return wait('没有保险箱钥匙（0 把）');
  if (pendingBaseMaterialSpends(ledger, player).some(([, record]) => record.details.materials?.includes(diveChestKey))) {
    return wait('保险箱钥匙另有待确认扣料');
  }
  const water = normalize(await client.request('OnWaterRequest', {}, 'OnWaterResponse', 8000));
  const readiness = planDiveChest(config, { buildings: water?.building, level: water?.divingLevel?.level, keys }, settings);
  if (!readiness.action || !allowed()) return wait(readiness.reason || '钥匙开箱设置已变化或已暂停');

  const ticket = ledger.reserve({}, {}, {}, { uniqueKey: diveChestRecord, details: { before: keys } });
  let body;
  try {
    body = normalize(await client.request(step.request, step.body, step.response, 15000, { beforeSend: allowed }));
  } catch (error) {
    if (error.notSent || (error.prompt && error.request === step.request)) {
      ledger.cancel(ticket);
      if (error.notSent) return wait(error.message);
      return { ok: false, error: error.message };
    }
    return { ok: false, status: 'unknown', reason: '开箱结果待确认，暂缓下一次用钥匙', error: error.message };
  }
  const after = await balance().catch(() => null);
  if (after !== null && after < keys) {
    ledger.confirm(ticket);
    ledger.releaseCompletedKey(diveChestRecord);
    return { ok: true, status: 'confirmed', body, reason: `已核对钥匙 ${keys} → ${after} 把` };
  }
  return { ok: false, status: 'unknown', reason: '开箱结果待确认，暂缓下一次用钥匙' };
}

export async function runBaseAutomation(client, protocol, config, plan, { getSettings, ledger, player, enabled = () => true, onStep, beforeAction } = {}) {
  const settlement = baseMaterialLedger(player, ledger);
  const guard = createActionGuard(client, getSettings, settlement, { enabled, player });
  await reconcileBaseMaterialSpends(client, player, settlement, { enabled });
  await reconcileTrackedSpends(client, player, settlement, { enabled, probes: new Set(['MuseumInfo', 'AllPet', 'ClickGoldInfo']) });
  const results = [];
  let checkedDiveChest = false, petCleanupChecked = false;
  for (const step of plan.actions) {
    if (!enabled()) break;
    let ticket = null, choiceTicket = null, prepared = false, sent = false, entry, petBefore=null, expectedPets=[], feedWater;
    try {
      const current = getSettings();
      const [group, key] = step.setting.split('.');
      if (!current[group]?.[key] || (group === 'pet' && !current.pet.enabled) ||
          (group === 'museum' && !current.museum.enabled && !['upgrade','collectRevenue','unlockCases'].includes(key))) continue;
      if (step.kind==='museumBoothUnlock'||step.kind==='museumBoothFinish') {
        const view=normalize(await client.request('MuseumInfoRequest',{},'MuseumInfoResponse',8000));
        const match=museumBoothActions(config,view,clock(client)).find(row=>row.kind===step.kind&&
          row.body.exhibitionId===step.body.exhibitionId&&row.body.caseIndex===step.body.caseIndex);
        if (!match||JSON.stringify(match.verify)!==JSON.stringify(step.verify))throw new AutomationSkip('展位或施工条件已变化');
      }
      if (step.kind === 'museumRevenue') {
        if (!current.loop.world || client.connected === false) continue;
        if (!protocol.MuseumInfoRequest || !protocol.MuseumInfoResponse || !protocol[step.request] || !protocol[step.response])
          throw new AutomationSkip('当前协议不能完整核对展品收益领取');
        const info = await client.request('MuseumInfoRequest', {}, 'MuseumInfoResponse', 8000);
        const balance = museumRevenue(info?.uncollectedRevenue);
        if (!balance || balance === '0') throw new AutomationSkip(balance === '0' ? '当前没有未领取的展品收益' : '展品未领取收益待同步');
      }
      if (step.kind === 'diveKey') {
        if (checkedDiveChest) continue;
        checkedDiveChest = true;
        if (!step.reconcileOnly && (!protocol[step.request] || !protocol[step.response])) throw new Error('保险箱结算回执不可用');
        entry = { step, ...await openDiveChest(client, config, step, { getSettings, settings: current, enabled, ledger: settlement, player }) };
        results.push(entry); onStep?.(entry);
        continue;
      }
      if (!protocol[step.request]) throw new Error('当前协议不支持此动作');
      if (step.kind === 'museumComplete' && (!protocol.MuseumInfoRequest || !protocol.MuseumInfoResponse || !protocol.MuseumCompleteExploreResponse || !protocol.MuseumRewardRequest || !protocol.MuseumRewardResponse)) throw new Error('当前协议不能完整确认探宝结算与领奖');
      if(step.kind==='choiceEvent') {
        if(!protocol.GotRewardResponse||!ledger)throw new AutomationSkip('随机事件回执或记录不可用');
        const choiceKey='choice-event:'+step.body.uid;
        if(ledger.hasKey(choiceKey))throw new AutomationSkip('此随机事件已处理或结果待确认，不重复选择');
        choiceTicket=ledger.reserve({},{},{},{uniqueKey:choiceKey,details:{kind:'choiceEvent',eventUid:step.body.uid}});
      }
      if (['petBreed', 'petClaim', 'petFeed'].includes(step.kind)) {
        const fresh = normalize(await client.request('OnWaterRequest', {}, 'OnWaterResponse', 8000));
        if (!Array.isArray(fresh.building)) throw new AutomationSkip('海兽培育：未取得最新队列状态，等待下次检查');
        const rooms = petRooms(fresh.building, config), queues = rooms.map(room => petQueue(room, config));
        if (!rooms.length || queues.some(q => !q)) throw new AutomationSkip('海兽培育：真实培育室或队列容量未确认，暂不操作');
        if (rooms.some(room => room.auto === true)) throw new AutomationSkip('游戏内自动培育已开启');
        const mature = queues.reduce((n, q) => n + q.mature, 0);
        if (step.kind === 'petBreed') {
          if (mature) throw new AutomationSkip('海兽培育：有已完成海兽待领取，领取确认后再培育');
          if (!queues.some(q => q.jobs < q.capacity)) throw new AutomationSkip('海兽培育队列已满，等待完成并领取后再培育');
          step.verify.queueBefore = queues.reduce((n, q) => n + q.jobs, 0);
          step.verify.roomIds = rooms.map(room => room.buildingId);
        } else if (step.kind === 'petClaim') {
          if (!mature) throw new AutomationSkip('当前没有可领取的已完成海兽');
          step.verify.matureBefore = mature;
          if(current.pet.release){
            try{
              const before=await client.request('AllPetRequest',{},'AllPetResponse');
              if(Array.isArray(before.pets)){
                const ids=before.pets.map(p=>exactAutomationId(p.uid));
                if(ids.every(Boolean)&&new Set(ids).size===ids.length)petBefore=new Set(ids);
              }
              expectedPets=rooms.flatMap(b=>b.petBreed.maturePets??[]).map(p=>({petId:p.petId,star:p.star}));
            }catch{ /* 新对象身份无法核对时沿用保守筛选。 */ }
          }
        } else if (!rooms.some(room => room.petBreed.breedQ.some(job => job.idx === step.body.jobIdx && job.finishTime > Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000)))) {
          throw new AutomationSkip('海兽喂养队列已变化，等待下次检查');
        } else {
          step.verify.roomIds = rooms.map(room => room.buildingId);
          feedWater = fresh;
        }
        if (!enabled() || current !== getSettings() || !getSettings().pet.enabled || !getSettings().pet[key]) throw new AutomationSkip('海兽操作设置已变化或已暂停');
      }
      if (beforeAction) await beforeAction(step);
      if (step.kind === 'museumGuide') {
        const p = current.museum, id = step.body.stageId;
        if (p.maps.length && !p.maps.includes(String(id)) || p.guideTargetOnly !== false &&
            !museumMatchesTarget(config,{stageId:id,progress:step.verify.progress},p.targetFragments))
          throw new AutomationSkip('本次指南地图不符合当前目标，等待重新计算');
      }
      if (step.kind !== 'museumStart') { ticket = await guard.before(step, { waterSnapshot:feedWater }); prepared = true; }
      if (!enabled()) { if (prepared) await guard.cancel(step, ticket); if(choiceTicket)ledger.cancel(choiceTicket); break; }
      const beforeSend = () => enabled() && current === getSettings() && (ticket?.beforeSend?.() ?? true) &&
        (step.kind !== 'museumGuide' || step.verify.endTime-clock(client)-(step.body.useNum-1)*1800 >= Math.max(1,(current.museum.guideMinMinutes ?? 0)*60)) &&
        (step.kind !== 'museumRevenue' || (client.connected !== false && current.loop.world && current.museum.collectRevenue));
      const wireBody = step.kind === 'choiceEvent' ? { ...step.body, uid: automationWireId(step.body.uid) } : step.body;
      sent = step.kind !== 'museumStart';
      if (step.kind === 'museumStart') {
        const result = await executeBaseMaterialSpend(client, protocol, step, {
          player, ledger: settlement, config,
          enabled: () => enabled() && current === getSettings() && current.loop.world && current.museum.enabled,
        });
        sent = true;
        entry = { step, ...result };
      } else if (step.kind==='museumComplete') {
        const result=await settleMuseumTrip(client,step,player,ledger,()=>enabled()&&getSettings()?.loop.world&&getSettings()?.museum.enabled);
        entry={step,...result};
      } else if(step.kind==='museumBoothFinish'){
        if(!protocol[step.request]||!protocol[step.response])throw new AutomationSkip('展位完工协议未同步');
        entry={step,...await finishMuseumBooth(client,step,player,ledger,beforeSend)};
      } else if (step.response && protocol[step.response]) {
        const reply = await client.request(step.request, wireBody, step.response, 15000, { beforeSend });
        let body = normalize(reply);
        if (step.kind === 'museumRevenue') {
          const collected = museumRevenue(reply?.collected);
          if (collected === '0') throw new AutomationSkip('本次没有领取到展品收益');
          if (!collected) throw new Error('服务端尚未确认展品收益领取');
          body = { collected };
          entry = { step, ok: true, status: 'confirmed', body, note: '收益 ' + BigInt(collected).toLocaleString('zh-CN') };
        }
        if(step.kind==='choiceEvent' && !body.reward?.asset?.length)throw new Error('随机事件奖励回执尚未确认');
        if (!ticket?.spendKey && step.kind === 'museumGuide' && (!Number.isSafeInteger(body.expedition?.endTime) || body.expedition.endTime >= step.verify.endTime)) throw new Error('服务器尚未确认探险指南缩短了时间，额度暂时保留');
        if (!ticket?.spendKey && step.kind === 'paidGold') {
          const after = normalize(await client.request('ClickGoldInfoRequest', {}, 'ClickGoldInfoResponse'));
          if (!Number.isSafeInteger(after.info?.paidTimes) || after.info.paidTimes < step.verify.paidBefore + step.body.times) throw new Error('服务器尚未确认付费点金次数，额度暂时保留');
        }
        if (!ticket?.spendKey && (step.kind === 'museumKeyword' || step.kind === 'museumExhibition')) {
          const after = normalize(await client.request('MuseumInfoRequest', {}, 'MuseumInfoResponse'));
          const ex = after.exhibitions?.find(row => row.exhibitionId === step.body.exhibitionId);
          const actual = step.kind === 'museumKeyword' ? ex?.keywordLevels?.[step.verify.index] : ex?.level;
          if (!Number.isSafeInteger(actual) || actual < step.verify.level) throw new Error('服务器尚未确认博物馆升级');
        }
        entry ??= { step, ok: true, body };
      } else {
        entry = { step, ok: true, sent: await client.sendWatch(step.request, wireBody, { window: 500, beforeSend }) };
        if (step.kind === 'museumAchievement') {
          const after = normalize(await client.request('MuseumInfoRequest', {}, 'MuseumInfoResponse'));
          if (!after.claimedAchievements?.some(score => Number(score) === step.body.popularityThreshold)) throw new Error('服务器尚未确认博物馆成就已领取');
          entry = { step, ok: true, body: { claimed: step.body.popularityThreshold } };
        } else if (!ticket?.spendKey && ['petClaim', 'petBreed'].includes(step.kind)) {
          const after = normalize(await client.request('OnWaterRequest', {}, 'OnWaterResponse'));
          if (!Array.isArray(after.building)) throw new Error('无法核对海兽培育状态');
          const rooms = petRooms(after.building, config);
          if (!rooms.length || rooms.some(room => !petQueue(room, config))) throw new Error('无法完整确认真实培育室队列，等待下次检查');
          const jobs = rooms.flatMap(b => b.petBreed.breedQ ?? []);
          const mature = rooms.reduce((sum, b) => sum + (b.petBreed.maturePets?.length ?? 0), 0);
          const confirmed = step.kind === 'petClaim' ? mature < step.verify.matureBefore : jobs.length > step.verify.queueBefore;
          if (!confirmed) throw new Error('服务器尚未确认海兽操作结果');
          entry = { step, ok: true, body: { confirmed: true } };
        }
      }
      if (step.kind === 'choiceEvent') {ledger.confirm(choiceTicket);watchBasePushes(client).choices.delete(String(step.body.uid));}
      await guard.after(step, ticket, entry);
    } catch (error) {
      if(choiceTicket && (!sent || error.prompt&&error.request==='SelectChoiceRequest'))ledger.cancel(choiceTicket);
      if (prepared && !sent) await guard.cancel(step, ticket);
      entry = { step, ok: false, ...(error.code === 'AUTOMATION_SKIP' ? { skipped: true } : {}), error: error.message };
      if (sent && ticket?.spendKey) await guard.after(step, ticket, entry, error);
    }
    results.push(entry); onStep?.(entry);
    if(step.kind==='petClaim'&&entry.ok){
      const pref=getSettings();
      let freshPets=[];
      if(petBefore&&pref.pet.release){
        try{const after=await client.request('AllPetRequest',{},'AllPetResponse');
          if(Array.isArray(after.pets)){
            const created=after.pets.filter(p=>exactAutomationId(p.uid)&&!petBefore.has(exactAutomationId(p.uid)));
            for(const born of expectedPets){const matches=created.filter(p=>p.petId===born.petId&&p.star===born.star);
              const expected=expectedPets.filter(p=>p.petId===born.petId&&p.star===born.star).length;
              if(matches.length===expected)freshPets.push(...matches.map(p=>p.uid));
            }
          }
        }catch{ /* 保留保守筛选。 */ }
      }
      petCleanupChecked = true;
      const cleanup=await cleanupAfterClaim(client,config,pref,ledger,'pet',()=>enabled()&&client.connected&&getSettings()===pref&&pref.loop.world&&pref.pet.enabled&&pref.pet.claim,freshPets,player);
      if(cleanup){const row={...cleanup,step:{kind:'petRelease',setting:'pet.release',label:cleanup.label}};results.push(row);onStep?.(row);}
    }
  }
  const latest = getSettings();
  if (!petCleanupChecked && latest?.loop.world && latest.pet.enabled) {
    const cleanup = await reconcileCleanup(client, ledger, 'pet',
      () => enabled() && client.connected && latest === getSettings());
    if (cleanup) {
      const row = { ...cleanup, step: { kind: 'petRelease', setting: 'pet.release', label: cleanup.label } };
      results.push(row); onStep?.(row);
    }
  }
  return results;
}
