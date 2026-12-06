import { limitOrUnlimited } from './configured-limits.mjs';
import { clock, dayOf, natural, positive, read, table } from './activity-actions.mjs';
import { AutomationSkip, archivedFactorySpeedUpBlockReason, createActionGuard, exactAutomationId, factorySpeedUpBlockReason, farmSpeedUpBlockReason, needsCargoDemand, pendingBaseMaterialSpends } from './automation-policy.mjs';
import { rankWindow, militaryScoreProgress } from './seasonal-activities.mjs';
import { surveyWorld, planWorld, runWorldRound } from './world.mjs';
import { baseDemands, planBaseAutomation, runBaseAutomation, surveyBaseAutomation } from './base-automation.mjs';
import { readEquipmentForge, planEquipmentForge, readForgePlanRecords, runEquipmentForge } from './equipment-forge.mjs';
import { readAntiqueUpgrade, planAntiqueUpgrade, runAntiqueUpgrade } from './antique-upgrade.mjs';
import { readGuildRecruit, serviceGuildRecruit } from './guild-contributions.mjs';
import { readInventoryReservations } from './inventory-reservations.mjs';
import { planHeroes, runHeroPlan } from './heroes.mjs';
import { petRoomScope, readPetRoomTargets, servicePetRoomTargets } from './pet-room-targets.mjs';
import { planMilitaryHeroRecruit, reconcileMilitaryHeroRecruit, runMilitaryHeroRecruit } from './military-hero-recruit.mjs';
import { serviceCargo } from './cargo.mjs';
import { planCityWar, readCityWar, readCityWarPlanRecords, runCityWar } from './city-war.mjs';
import { CITY_WAR_CHECK_MS, cityWarReadTimeout } from './city-war-budget.mjs';
import { cityWarFleetAssignments, cityWarScoringSettings } from './city-war-assignment.mjs';
import { cityWarSpeedEnabled, planCityWarSpeed, readCityWarSpeed, runCityWarSpeed } from './city-war-speed.mjs';
import { pendingPetrol } from './dispatch-preview.mjs';
import { dispatchReservationReason } from './fleet-availability.mjs';
import { watchFleetMaintenance } from './fleet-maintenance.mjs';

const themes = { 1:'order', 2:'forge', 3:'pet', 4:'antique', 5:'hero', 6:'farm', 7:'city' };
const acceleratorThemes = new Set(['farm', 'order', 'forge']);
const orderWorldActions = new Set(['finishOrder', 'speedUpProduce']);
export const militaryScoringEnabled = settings => settings?.military?.enabled === true && settings.activityAutomation?.military !== false;

function spendingForTheme(settings, kind) {
  const military = settings.military;
  const diamondRequested = kind === 'city'
    ? military.cityRepairAllowDiamonds === true || military.cityDispatchAllowDiamonds === true || military.cityReturnAllowDiamonds === true
    : acceleratorThemes.has(kind) && military[kind + 'AllowDiamonds'] === true;
  return {
    accelerators: acceleratorThemes.has(kind) && military[kind + 'UseAccelerators'] === true,
    diamonds: diamondRequested && settings.resources.allowDiamonds === true,
    diamondRequested,
  };
}

function spendingBlocker(step, spending) {
  if (!spending.accelerators && step?.costs?.some(({ id, num }) => id === '加速器' && num > 0))
    return '当前军备主题未授权使用加速器';
  if (!spending.diamonds && step?.costs?.some(({ id, num }) => id === 'RUBY' && num > 0))
    return '当前军备主题或全局未授权消耗钻石';
  return '';
}

function militaryCityFleetBlocker(client, settings, id) {
  if (watchFleetMaintenance(client).held().includes(id)) return '舰队预留给战后维修';
  return settings.cityWar.reserveDuringWar ? '' : dispatchReservationReason(client, settings, 'cityWar', id);
}

async function readMilitaryState(client, protocol, config, player, settings, {deadline} = {}) {
  const state = { day:dayOf(clock(client)), subject:null, score:null, target:null, endTime:null, reason:'' };
  if (!rankWindow(client, config, player)) return { ...state, reason:'军备竞赛尚未开放' };
  if (!protocol.CrossRankInfoRequest || !protocol.CrossRankInfoResponse) return { ...state, reason:'军备竞赛协议待更新' };
  const raw = deadline === undefined ? await read(client, 'CrossRankInfo') :
    await client.request('CrossRankInfoRequest', {}, 'CrossRankInfoResponse', cityWarReadTimeout(deadline), {deadline});
  if (raw?.grouping === true) return { ...state, reason:'军备竞赛正在分组' };
  if (!positive(raw?.settleTime) || !positive(raw?.subjectId) || !positive(raw?.roomLevel) || raw.grouping !== false)
    return { ...state, reason:'本场主题或结算时间待同步' };
  const kind = themes[raw.subjectId];
  const name = table(config, 'CrossRankSubjectCfg').find(row => row.subjectId === raw.subjectId)?.name;
  const progress = militaryScoreProgress(config, raw, player, settings.military?.[kind + 'Score']);
  Object.assign(state, { kind, subject:raw.subjectId, name, endTime:raw.settleTime, roomLevel:raw.roomLevel,
    ...progress, target:kind ? progress.target : null });
  if (state.day !== dayOf(clock(client)) || clock(client) >= state.endTime) state.reason = '本场竞赛已结算，等待下一场';
  else if (!kind || !name) state.reason = '当前军备主题待同步';
  else if (!militaryScoringEnabled(settings)) state.reason = '军备竞赛自动计分未开启';
  else if (!settings.military[kind]) state.reason = '今日「' + name + '」未开启自动计分';
  else if (state.score === null || state.target === null) state.reason = '本人积分或目标档位待同步';
  else if (state.score >= state.target) state.reason = '已达本场计分目标';
  return state;
}

function scoringSettings(source, kind, spending) {
  if (kind === 'city') return cityWarScoringSettings(source, spending);
  const settings = structuredClone(source);
  const military = settings.military;
  settings.loop.world = true;
  settings.resources.allowDiamonds = spending.diamonds;
  if (kind === 'farm') {
    Object.assign(settings.farm, {enabled:true, customPlant:false, speedUp:spending.accelerators || spending.diamonds,
      speedUpAll:military.farmSpeedMode === 'all' && (spending.accelerators || spending.diamonds)});
    settings.guildRecruit.enabled = true;
  } else if (kind === 'order') {
    settings.resident.enabled = settings.cargo.enabled = settings.factory.enabled = true;
  } else if (kind === 'pet') {
    Object.assign(settings.pet, {enabled:true, breed:true, universal:military.petUniversal, feed:false, release:false});
    const level = military.petAllowLevel === true, advance = military.petAllowAdvance === true;
    Object.assign(settings.petRoom, {enabled:level || advance, level, advance, advanceWhenExperienceShort:level && advance});
  } else if (kind === 'forge') {
    Object.assign(settings.forge, {enabled:true, universal:military.forgeUniversal, decompose:false});
  } else if (kind === 'antique') {
    Object.assign(settings.antique, {enabled:true, star:true, suit:military.antiqueSuit,
      universal:military.antiqueUniversal, activate:false, master:false});
  } else if (kind === 'hero') {
    Object.assign(settings.heroes, {enabled:true, star:true, level:false, skill:false, universal:military.heroAllowUniversal});
  }
  return settings;
}

function hasPendingPetRoom(ledger, player) {
  const scope = petRoomScope(player);
  return scope && Object.values(ledger.keyRecords({ details:{scope}, unconfirmedOnly:true }))
    .some(record => !record.confirmed && record.details?.scope === scope);
}

async function checkRecruitStock(client, config, player, settings, ledger, action) {
  const view = await readInventoryReservations(client, config, settings, player, ledger, 'guildRecruit');
  if (!view?.reservations || action.costs.some(({ id, num }) =>
    view.reservations.available('guildRecruit', id) - num < settings.guildRecruit.keepStock)) {
    throw new AutomationSkip('募兵材料不足或已预留给更高优先级需求');
  }
}

export async function planMilitaryScoring(client, protocol, config, player, source, ledger, { forgeSnapshot, mapLoader, preview = false } = {}) {
  const state = await readMilitaryState(client, protocol, config, player, source);
  const result = { state, actions:[], notes:[], settings:null };
  if (state.reason || (forgeSnapshot && state.kind !== 'forge')) return result;
  const { kind } = state;
  const spending = spendingForTheme(source, kind);
  const settings = result.settings = scoringSettings(source, kind, spending);
  const military = settings.military;
  const usage = ledger.snapshot();
  const add = (actions, notes) => {
    result.notes.push(...notes);
    for (const step of actions) {
      const reason = spendingBlocker(step, spending);
      if (reason) result.notes.push(reason);
      else result.actions.push(step);
    }
  };
  if (spending.diamondRequested && !spending.diamonds)
    result.notes.push('全局钻石权限已关闭');
  if (kind === 'forge') {
    if (!settings.forge.buildingIds.length)
      result.notes.push('请在「装备自动锻造」选择工厂');
    else {
      if (!settings.forge.claimOnly && !settings.forge.recipeIds.length) result.notes.push('请在「装备自动锻造」选择配方');
      const forge = forgeSnapshot ?? await readEquipmentForge(client, protocol, config, player);
      const militarySpeedUp = spending.accelerators || spending.diamonds ? spending : undefined;
      const plan = planEquipmentForge(forge, config, settings, {
        usage, keys:readForgePlanRecords(ledger,forge,militarySpeedUp), militarySpeedUp,
        pendingDiamonds:ledger.pendingCounters().diamonds ?? 0,
      });
      result.factories = plan.factories;
      add(plan.actions, plan.notes);
    }
  } else if (kind === 'antique') {
    if (!settings.antique.starQualities.length && !(settings.antique.suit && settings.antique.suitQualities.length))
      result.notes.push('请在「藏品养成」选择升星或已授权升级的套装品质');
    else {
      const plan = planAntiqueUpgrade(await readAntiqueUpgrade(client, protocol, config, player), config, settings,
        { usage, keys:ledger.keyRecords({prefixes:['antique:'],unconfirmedOnly:true}) });
      add(plan.actions, plan.notes);
    }
  } else if (kind === 'hero') {
    if (!settings.heroes.heroIds.length) result.notes.push('请在「英雄养成」选择要升星的英雄');
    else {
      const [heroes, items] = await Promise.all([read(client, 'AllHero'), read(client, 'AllItem')]);
      if (!Array.isArray(heroes?.heroes) || !Array.isArray(items?.items)) throw Error('英雄与库存待同步');
      const stock = new Map(items.items.map(item => [item.itemId, natural(item.num) ? item.num : 0]));
      const plan = planHeroes({ config, heroes:heroes.heroes, itemNum:id => stock.get(id) ?? 0, playerLevel:player.level, settings });
      add(plan.steps.map(step => ({ ...step, label:step.heroId + '升至' + step.to + '星' })), plan.notes);
    }
    if (military.heroRecruit) {
      const plan = await planMilitaryHeroRecruit(client, protocol, config, player, { settings, ledger, subjectId:state.subject });
      result.pendingHeroRecruit = plan.pending === true;
      add(plan.actions, plan.notes);
    }
  } else if (kind === 'city') {
    if (!settings.cityWar.fleetIds.length) result.notes.push('请在「联盟城战」选择舰队');
    else {
      const withSpeed = cityWarSpeedEnabled(settings);
      const city = withSpeed
        ? await readCityWarSpeed(client, protocol, config, player, settings, { mapLoader, ledger })
        : await readCityWar(client, protocol, config, player, settings.cityWar, { mapLoader });
      city.attackDura = table(config, 'WorldParamCfg').find(row => row.paramName === '攻城战消耗耐久')?.paramValue;
      const plan = planCityWar(city, settings, { usage, keys:readCityWarPlanRecords(ledger,city,settings), pendingPetrol:pendingPetrol(ledger),
        fleetBlocker:id => militaryCityFleetBlocker(client, settings, id) });
      add(plan.actions, plan.notes);
      if (withSpeed && !city.reason) {
        const speed = planCityWarSpeed(city, config, settings, ledger);
        add(speed.actions, speed.notes);
      }
    }
  } else {
    const factorySpeed = kind === 'order' && (spending.accelerators || spending.diamonds);
    if (kind === 'pet' && !settings.pet.species.length) result.notes.push('请在「海兽自动培育」选择培育物种');
    else if (kind !== 'farm' || settings.farm.speedUp) {
      const survey = await surveyWorld(client, protocol, { config, player, includeCargo:needsCargoDemand(settings) || settings.cargo.enabled,
        includeWeekOrder:true, ordersOnly:kind === 'order' && !factorySpeed });
      const snapshot = await surveyBaseAutomation(client, protocol, config, player, settings, survey, { ledger });
      if (kind === 'pet') {
        const plan = planBaseAutomation(snapshot, config, settings, usage, { ledger });
        add(plan.actions.filter(action => ['petClaim','petBreed'].includes(action.kind)),
          Object.entries(plan.notesBySetting ?? {}).filter(([key]) => key.startsWith('pet.')).flatMap(([, notes]) => notes));
      } else {
        const allowed = step => kind === 'order' ? orderWorldActions.has(step) : step === 'farm';
        const plan = planWorld(survey, { config, settings, usage, enabled:allowed, allowSpeedUp:factorySpeed,
          militarySpeedUp:spending, pendingDiamonds:ledger.pendingCounters().diamonds ?? 0,
          farmSpeedArchiveKeys:kind === 'farm' ? ledger.keyRecords({kinds:['farmSpeedRebased']}) : undefined,
          extraDemand:baseDemands(snapshot,config,settings), factoryDemandKnown:snapshot.demandKnown });
        if (plan.farmSpeedArchiveBlockers) result.notes.unshift(...plan.farmSpeedArchiveBlockers);
        add(plan.actions.filter(action => kind === 'order' ? orderWorldActions.has(action.kind) : action.request === 'FarmSpeedUpRequest'), []);
      }
    }
    if (kind === 'pet' && settings.petRoom.enabled) {
      const room = settings.petRoom;
      const hasLevelTarget = room.level && room.levels.some(row => row.target > 0);
      const hasGradeTarget = room.advance && room.grades.some(row => row.target > 0);
      if (room.level && !hasLevelTarget) result.notes.push('请在「海兽战备室」设置目标等级');
      if (room.advance && !hasGradeTarget) result.notes.push('请在「海兽战备室」设置目标阶数');
      if (hasPendingPetRoom(ledger, player)) result.notes.push('前次海兽养成待确认，暂缓新的养成动作');
      else if (hasLevelTarget || hasGradeTarget) {
        if ((usage.counters?.petRoomActions ?? 0) >= limitOrUnlimited(room.dailyLimit)) result.notes.push('今日海兽战备室养成已达每日次数上限');
        else {
          const plan = await readPetRoomTargets(client, config, player, room);
          add(plan.actions, plan.notes);
        }
      }
    }
    if (kind === 'farm') {
      if (!settings.farm.speedUp) result.notes.push('军备种田加速未授权');
      else if (!result.actions.length) result.notes.push('暂无符合需求、授权和额度的农田加速');
      if (limitOrUnlimited(settings.guildRecruit.dailyLimit) > 0) {
        try {
          const plan = await readGuildRecruit(client, config, player, settings.guildRecruit);
          for (const step of plan.actions) await checkRecruitStock(client, config, player, settings, ledger, step);
          add(plan.actions, plan.notes);
        } catch (error) { result.notes.push(error.message); }
      } else result.notes.push('「联盟自助募兵」每日次数为 0');
    }
    if (kind === 'order' && settings.cargo.enabled) {
      try {
        await serviceCargo(client, config, { enabled:() => true, dryRun:true, getSettings:() => settings, ledger, player,
          log:(_title, entry) => {
            if (entry?.action) add([entry.action], []);
            else if (entry?.reason) result.notes.push(entry.reason);
          } });
      } catch (error) { result.notes.push('贸易港计划待同步 · ' + error.message); }
    }
  }
  if (preview) {
    const pending = pendingBaseMaterialSpends(ledger, player);
    const keys = ledger?.keyRecords({kinds:['factoryRebased']});
    const blockers = new Set();
    const hadFarmSpeedUp = result.actions.some(step => step.request === 'FarmSpeedUpRequest');
    result.actions = result.actions.filter(step => {
      const reason = farmSpeedUpBlockReason(step, pending) || factorySpeedUpBlockReason(step, pending) ||
        archivedFactorySpeedUpBlockReason(step, keys, player);
      if (reason) blockers.add(reason);
      return !reason;
    });
    if (kind === 'farm' && settings.farm.speedUp && !hadFarmSpeedUp) {
      const costs = [
        ...(spending.accelerators ? [{ id:'加速器', num:1 }] : []),
        ...(spending.diamonds ? [{ id:'RUBY', num:1 }] : []),
      ];
      const reason = farmSpeedUpBlockReason({ costs }, pending) || factorySpeedUpBlockReason({ costs }, pending);
      if (reason) blockers.add(reason);
    }
    result.notes.unshift(...blockers);
  }
  if (!result.actions.length && !result.notes.length) result.notes.push('当前没有符合库存、队列与额度条件的计分动作');
  return result;
}

export async function runMilitaryScoring(client, protocol, config, player, { getSettings, ledger, enabled, report, mapLoader }) {
  const source = getSettings();
  if (!enabled() || !ledger || !militaryScoringEnabled(source)) return;
  const settingsStamp = value => JSON.stringify([value, cityWarFleetAssignments(value?.cityWar)]);
  const signature = settingsStamp(source), epoch = client.connectionEpoch;
  const identity = () => [player.worldId, player.playerId, player.guildId].map(exactAutomationId).join(':');
  const originalActor = identity();
  const { state, actions, notes, settings, pendingHeroRecruit } = await planMilitaryScoring(client, protocol, config, player, source, ledger, { mapLoader });
  const wait = reason => report({ label:'军备竞赛', skipped:true, reason });
  if (state.reason) {
    const sameActor = () => enabled() && client.connected && client.connectionEpoch === epoch && identity() === originalActor;
    if (await reconcileMilitaryHeroRecruit(client, player, {ledger, enabled:sameActor, report})) return;
    return wait(state.reason);
  }
  const pendingPetRoom = state.kind === 'pet' && settings.petRoom.enabled && hasPendingPetRoom(ledger, player);
  if (!actions.length) {
    const pendingForgeSpeed = state.kind === 'forge' && Object.values(ledger.keyRecords({ prefixes:['forgeSpeed:' + exactAutomationId(player.worldId) + ':'] })).some(({ details }) =>
      details?.forgeSpeed && details.worldId === exactAutomationId(player.worldId) && details.playerId === exactAutomationId(player.playerId));
    if (!pendingForgeSpeed && !pendingPetRoom && !pendingHeroRecruit) return wait(notes.join('；'));
  }
  let stopped = false;
  const spending = spendingForTheme(source, state.kind);
  const current = () => !stopped && enabled() && client.connected && client.connectionEpoch === epoch && originalActor === identity()
    && settingsStamp(getSettings()) === signature && dayOf(clock(client)) === state.day && clock(client) < state.endTime;
  const beforeAction = async (step, {deadline} = {}) => {
    if (!current()) throw new AutomationSkip('军备竞赛条件已变化');
    const blocked = spendingBlocker(step, spending);
    if (blocked) throw new AutomationSkip(blocked);
    const fresh = await readMilitaryState(client, protocol, config, player, source, {deadline});
    if (!current() || fresh.subject !== state.subject || fresh.endTime !== state.endTime || fresh.reason) {
      stopped = true;
      throw new AutomationSkip(fresh.reason || '军备竞赛已切换主题或场次');
    }
  };
  const onStep = entry => report({ ...entry, label:entry.label ?? entry.step?.label ?? state.name });
  const options = { getSettings:() => settings, ledger, enabled:current, onStep, beforeAction };
  try {
    if (state.kind === 'forge') await runEquipmentForge(client, protocol, config, player, {
      ...options, militarySpeedUp:spending.accelerators || spending.diamonds ? spending : undefined,
    });
    else if (state.kind === 'antique') await runAntiqueUpgrade(client, protocol, config, player, options);
    else if (state.kind === 'pet') {
      const breedActions = actions.filter(action => ['petClaim','petBreed'].includes(action.kind));
      if (breedActions.length) await runBaseAutomation(client, protocol, config, {actions:breedActions}, { ...options, player });
      if (current() && (pendingPetRoom || actions.some(action => ['level','feed','advance'].includes(action.kind))))
        await servicePetRoomTargets(client, config, { ...options, player, report:onStep });
    }
    else if (state.kind === 'city') {
      const deadline = Date.now() + CITY_WAR_CHECK_MS;
      if (actions.some(action => action.kind === 'cityDispatch' || action.kind === 'cityRepair')) {
        const reportedFleets = new Set();
        const fleetBlocker = id => {
          const reason = militaryCityFleetBlocker(client, settings, id);
          if (reason && !reportedFleets.has(id)) { reportedFleets.add(id); wait(id + '：' + reason); }
          return reason;
        };
        await runCityWar(client, protocol, config, player, { ...options, mapLoader, fleetBlocker, deadline });
      }
      if (current() && cityWarSpeedEnabled(settings) && Date.now() < deadline)
        await runCityWarSpeed(client, protocol, config, player, { ...options, mapLoader, deadline });
    }
    else {
      const guard = createActionGuard(client, options.getSettings, ledger, { enabled:current, player, militarySpeedUp:spending });
      const before = async (step, ...args) => { await beforeAction(step); return guard.before(step, ...args); };
      if (state.kind === 'hero') {
        const steps = actions.filter(action => action.kind === 'star');
        if (steps.length) await runHeroPlan(client, protocol, { steps }, { ...options, allowMutate:true, beforeAction:before, afterAction:guard.after });
        if (current() && (pendingHeroRecruit || actions.some(action => action.kind === 'heroTicketRecruit')))
          await runMilitaryHeroRecruit(client, protocol, config, player, { ...options, subjectId:state.subject, report:onStep });
      } else {
        const world = actions.filter(action => orderWorldActions.has(action.kind) || action.kind === 'farm');
        const allowed = kind => current() && (state.kind === 'order' ? orderWorldActions.has(kind) : kind === 'farm');
        if (world.length) await runWorldRound(client, protocol, { actions:world }, { ...options, config, player, settings, allowMutate:true,
          militarySpeedUp:spending,
          enabled:allowed, finishEnabled:() => false, cargoEnabled:() => needsCargoDemand(settings) || settings.cargo.enabled,
          materialLedger:ledger, materialEnabled:current, beforeStep:before, afterStep:guard.after, cancelStep:guard.cancel,
          getUsage:() => ledger.snapshot() });
        if (current() && actions.some(action => action.kind === 'guildRecruit')) {
          await serviceGuildRecruit(client, config, { ...options, player, report:onStep, beforeAction:async action => {
            await checkRecruitStock(client, config, player, settings, ledger, action);
            await beforeAction(action);
          } });
        }
        if (current() && actions.some(action => action.kind === 'cargoLoad' || action.kind === 'cargoReward')) {
          await serviceCargo(client, config, { ...options, player, beforeAction:before, afterAction:guard.after, beforeReward:beforeAction,
            log:(label, entry) => onStep({ ok:!entry?.skipped, ...entry, label }) });
        }
      }
    }
  } catch (error) {
    if (error.code !== 'AUTOMATION_SKIP') throw error;
    wait(error.message);
  }
}
