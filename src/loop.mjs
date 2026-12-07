import {cancelCatcherPhysics} from './catcher-play.mjs';
import {restoreHeroBadgeGoldReservations} from './hero-badge-growth.mjs';
import {serviceWeekMerchant} from './week-merchant-auto.mjs';
import {serviceHeroRaidAuto} from './hero-raid-auto.mjs';
import {serviceWelfareExtras} from './welfare-extras.mjs';
import {serviceCatcher} from './catcher-auto.mjs';
import {serviceBlindBox} from './blind-box.mjs';
import {serviceUltra} from './ultra-auto.mjs';
import {serviceSnap} from './snap-auto.mjs';
import {serviceActivityAppointments} from './appointment-activity.mjs';
import {serviceExpedition} from './expedition-auto.mjs';
import { serviceWorldExtra, chipMineCheckAt, wakeChipMineCheck, mineOpeningReason } from './world-extras.mjs';
import { watchMineCombat } from './chip-mine-combat.mjs';
import {serviceHeroExtraGrowth} from './hero-extra-growth.mjs';
import {serviceGuildRecruit,serviceGuildFort} from './guild-contributions.mjs';
import {serviceGuildTech} from './guild-tech.mjs';
import {serviceTrialTargets} from './trial-targets.mjs';
import { createMainlineRun, runMainlineRound } from './stages.mjs';
import {serviceLeagueBattles} from './league-battles.mjs';
import {servicePetRoomTargets} from './pet-room-targets.mjs';
import { homelandWakeAt, serviceHomeland } from './homeland.mjs';
import { nextGuildMutualStart, serviceAutomaticGuildMutual } from './guild-mutual-schedule.mjs';
import { runAntiqueTicketRecruit } from './antique-ticket-recruit.mjs';
import { runHeroTicketRecruit } from './hero-ticket-recruit.mjs';
import {checkFleetSettlement} from './fleet-settlement.mjs';
import { militaryRewards, riverActivity, compassActivity, beautyActivity, edictPassActivity } from './seasonal-activities.mjs';
import { militaryScoringEnabled, runMilitaryScoring } from './military-competition.mjs';
import { merchantActivity } from './merchant-activity.mjs';
import { nextShopSweepAt, runDiscountShop, runShopSweeps } from './shop-trades.mjs';
import { merchantMonitorSeconds, merchantUsesMonitor, watchMerchant } from './merchant-monitor.mjs';
import { watchFactorySchedule } from './factory-schedule.mjs';
import { serviceManualFactoryBatches } from './manual-factory-production.mjs';
import { makeCollectionRule } from './building-collection.mjs';
import { watchActivitySchedule } from './activity-schedule.mjs';
import { watchGuildShipActivity } from './activity-directory.mjs';
import { activityTaskEnabled, festivalTaskExpired } from './activity-automation.mjs';
import { serviceAppointments } from './appointments.mjs';
import {runPirateSweeps} from './pirate-sweeps.mjs';
import {claimGuildTitleReward} from './guild-title-rewards.mjs';
import {claimWorldBossDamage,worldBossFirstBattleRule} from './world-boss.mjs';
import {runWorldBossAutoBatch,recoverWorldBossAutoBatch} from './world-boss-auto-batch.mjs';
import {bindWorldBossFleetLock,readWorldBossAutoBatch} from './world-boss-fleet-lock.mjs';
import { claimOpenRank, claimFestivalActive, claimReportRewards, claimLeagueCollect, claimLeaguePass, claimWeekSupply } from './missing-rewards.mjs';
import { claimArenaTopBonus } from './arena-top-bonus.mjs';
import { dispatchOrder, reserveDispatch, dispatchReservationReason, recordDispatchDemand } from './fleet-availability.mjs';
import { runAllianceRadar } from './alliance-radar.mjs';
import { claimVipDaily, claimLimitedFree, claimWeekHeroStar, claimLinkageFree, recruitWithSkipAds } from './extra-free-rewards.mjs';
import { collectAntiqueFloaters } from './antique-floaters.mjs';
// 自动循环：每轮依次跑 任务领取 → 日常（含任务奖励与活跃度宝箱） → 海面（收成品/竣工/建造/交单/排产/升级）。
//
// 循环是显式开的：必须同时给 --loop 与 --yes，且每轮都是「先只读探测，再算计划，再执行」，
// 所以第二轮起没有可做的事时计划自然为空，不会重复发同样的请求。
// 被服务端拒过的具体动作记在 rejected 里跨轮传递（runTasks / runWorld 各自维护）。

import { claimCollection, collectFloaters } from './collections.mjs';
import { serviceCargo } from './cargo.mjs';
import { serviceBoats } from './boats.mjs';
import { sweepTrials } from './trials.mjs';
import { claimGuildWelfare } from './guild.mjs';
import { runGuildShipAutomation, guildShipFreeStock, redShipSupplyEnabled } from './guild-ship.mjs';
import { runSnowballSolve, startSnowballSession, claimSnowballRewards } from './snowball.mjs';
import { claimWorldOnlineReward } from './world-online-rewards.mjs';
import { runExtraTrialSweeps } from './trial-sweeps.mjs';
import { fishOnce } from './fishing.mjs';
import { upgradeFishingOnce } from './fishing-upgrade.mjs';
import { serviceHeroRecruitRewards } from './hero-recruit-rewards.mjs';
import { serviceAntiqueRecruit } from './antique-recruit.mjs';
import { claimAdShop, beginAdRound, endAdRound } from './ad-shop.mjs';
import { claimAfkAd, claimAdSpeedUps } from './ad-rewards.mjs';
import { runAfkUpgrades } from './afk-progression.mjs';
import { claimComicDrama, claimTournamentDaily } from './side-rewards.mjs';
import { runSeasonRewards } from './season-rewards.mjs';
import { rewardSchedule } from './reward-schedule.mjs';
import { moduleUnlockLevel, positive } from './activity-actions.mjs';
import { normalize } from './worlds.mjs';
import { surveyTasks, runTasks } from './tasks.mjs';
import { surveyDailies, runDailies, runArenaClimbFollowup } from './dailies.mjs';
import { surveyWorld, planWorld, runWorldRound, displayBuilding, reconcileNativeTargets } from './world.mjs';
import { reconcileBuildingFinishes } from './building-finish.mjs';
import { resourceFieldParallelism, resourceFieldUpgradeEnabled, runResourceFieldUpgrade } from './resource-fields.mjs';
import { createActionGuard, nativePreferenceEnabled, needsCargoDemand, exactAutomationId, pendingBaseMaterialSpends, reconcileTrackedSpends, recoverEndedFarmSpeedUps } from './automation-policy.mjs';
import { reviewEndedOrderHolds } from './order-material-check.mjs';
import { surveyBaseAutomation, planBaseAutomation, runBaseAutomation, basePlanStatus, baseDemands } from './base-automation.mjs';
import { hasExtraWork } from './automation-settings.mjs';
import { treasureAutomationEnabled, treasureCheckWindow, runTreasureLoot } from './treasure-loot.mjs';
import { createTreasureJournal } from './treasure-journal.mjs';
import { createFleetScanSchedule } from './fleet-scan-schedule.mjs';
import {watchTreasureTravel,matchesFollowDeparture} from './treasure-follow.mjs';
import {watchFleetMaintenance,fleetMaintenanceEnabled,fleetMaintenanceInterval,runFleetMaintenance} from './fleet-maintenance.mjs';
import { cityWarDirectionEnabled, cityWarEnabled, cityWarReservedFleets, eligibleWarFleets, reserveCityWarFleets, runCityWar } from './city-war.mjs';
import { CITY_WAR_CHECK_MS, CITY_WAR_READ_MS, CITY_WAR_RETRY_MS, cityWarDeadlineError } from './city-war-budget.mjs';
import { subscribeCityWarFollow } from './city-war-follow.mjs';
import { cityWarFollowFleet } from './city-war-assignment.mjs';
import { cityWarSpeedEnabled, watchCityWarSpeed, runCityWarSpeed } from './city-war-speed.mjs';
import { fleetSpeedControlKey } from './fleet-speed.mjs';
import { nextFleetSpeedDeadline } from './fleet-speed.mjs';
import { forgeEnabled, runEquipmentForge } from './equipment-forge.mjs';
import { antiqueEnabled, runAntiqueUpgrade } from './antique-upgrade.mjs';
import { planHeroes, runHeroPlan } from './heroes.mjs';

import { setTimeout as pause } from 'node:timers/promises';
import { claimRewards } from './claim-rewards.mjs';
import { claimWeekly, runLinkage } from './activities.mjs';
import { automationTasks, dailyTaskKey, defaultFishingGoldReserve, worldTaskKey } from './automation.mjs';
import { readRoundSnapshot, withRoundSnapshots } from './automation-round-snapshots.mjs';

const defaultSleep = (ms, signal) => pause(ms, undefined, { signal });
const dailyActionKeys = {
  1002: ['freeRecruit', 'ticketRecruit'], 1005: ['arena'], 1006: ['freeGold', 'paidGold'],
};

export async function runLoop(client, protocol, {
  config = null,
  refreshConfig,
  player = null,
  adChannel = {},
  rounds = 1,
  everyMs = 60_000,
  allowMutate = false,
  allowPaid = false,
  allowSpeedUp = false,
  allowReroll = false,
  sleep = defaultSleep,
  stop = { aborted: false },
  isEnabled,
  getFishingGoldReserve = () => defaultFishingGoldReserve,
  getSettings = () => null, getBlockedCollectionTypes = () => getSettings()?.factory?.blockedCollectionTypes, onFishBookComplete,
  usageLedger = null,
  guildMutualBusy = () => false,
  startGuildMutualPassive,
  trialBusy = () => false,
  mainlineBusy = () => false,
  mainlineState = createMainlineRun(),
  advanceRounds = new Map(),
  executeBattle,
  roundOffset = 0,
  heroRaidBusy = () => false,
  getEveryMs = () => everyMs,
  schedule: scheduleWork = work => work(),
  scheduleObservation,
  shouldYieldQueue = () => false,
  manualCheckpoint = () => null,
  onRound,
  onStep,
  onWorldUpdated,
  onMaintenance,
  checkPirateAdvance,
} = {}) {
  if (!allowMutate) throw new Error('循环会持续改变账号状态，需要 --yes');
  if (usageLedger) bindWorldBossFleetLock(client,usageLedger);
  const schedule = work => scheduleWork(() => withRoundSnapshots(client, work));
  restoreHeroBadgeGoldReservations(player,usageLedger);
  const rejected = { tasks: new Set(), world: new Set() };
  const history = [];
  const activityEnabled = key => !stop.aborted && client.connected && activityTaskEnabled(getSettings(), key) && !festivalTaskExpired(client,key);
  const homelandOptions = { player,getSettings,ledger:usageLedger,shouldYield:shouldYieldQueue,
    enabled:()=>!!isEnabled && !stop.aborted && client.connected };
  const homelandAt = () => homelandWakeAt(client,homelandOptions);
  const rewards = isEnabled ? rewardSchedule(client) : null;
  const checkAt = (key, planned) => {
    const deferred = rewards?.unavailableAt(key);
    return deferred == null ? planned : Math.max(planned, deferred * 1000 - (client.serverClockOffsetMs || 0));
  };
  let lastRecruitWait;
  let lastFishWait;
  let lastFishUpgradeWait;
  let lastGuildWait;
  const antiqueWait = new Map();
  let residentWait = new Map();
  const treasureJournal = createTreasureJournal();
  let radarAt=0;
  let forgeAt = 0, antiqueAt = 0, lastCityWarNotes = '', lastForgeNotes = '', lastAntiqueNotes = '';
  const cityRepairHolds = new Map();
  let cityWarState = null, cityWarPreference = null, forgePreference = null, antiquePreference = null, cityFuelCeiling = null;
  // rounds <= 0 表示一直跑，靠 stop.aborted（Ctrl-C 或网页停止按钮）退出。
  const total = rounds > 0 ? rounds : Infinity;
  const travel=watchTreasureTravel(client);
  let followWake=null,followPending=false;
  let maintenanceAt=0,maintenancePending=false,maintenanceVersion=0;
  const wakeFleetScans = () => { followPending = true; followWake?.(); };
  const scanEpoch = client.connectionEpoch;
  const fleetScans = createFleetScanSchedule(client, {
    active: () => !stop.aborted && scanEpoch === client.connectionEpoch,
    scheduleObservation,
    wake: wakeFleetScans,
  });
  const serverSeconds = () => (Date.now() + (client.serverClockOffsetMs || 0)) / 1000;
  const scanUnlocked = module => {
    const level = moduleUnlockLevel(config, module);
    return positive(player?.level) && (!positive(level) || player.level >= level);
  };
  const treasureWindow = () => treasureCheckWindow(getSettings()?.treasure, serverSeconds());
  const treasureScan = fleetScans.track('万吨巨轮', {
    enabled: () => treasureAutomationEnabled(getSettings()),
    intervalMs: () => (getSettings()?.treasure?.checkEverySeconds ?? 15) * 1000,
    deferAt: () => {
      const {open,nextAt} = treasureWindow();
      const windowAt = open ? 0 : nextAt == null ? Infinity : nextAt * 1000 - (client.serverClockOffsetMs || 0);
      return Math.max(checkAt('万吨巨轮', 0), windowAt);
    },
    canRead: () => scanUnlocked('世界宝藏') && protocol?.TreasureLootStatsRequest && protocol?.TreasureLootListRequest,
    hourlyFallback: true,
    async read(current) {
      const stats = await client.request('TreasureLootStatsRequest', {}, 'TreasureLootStatsResponse', 8000);
      if (!current()) return;
      const list = await client.request('TreasureLootListRequest', {}, 'TreasureLootListResponse', 8000);
      return { times:[stats?.nextRefreshTime,treasureWindow().nextAt],
        note:Array.isArray(list?.treasure) ? '已扫描货轮 ' + list.treasure.length + ' 艘' : null };
    },
  });
  const cityWarScan = fleetScans.track('城战接续', {
    enabled: () => cityWarEnabled(getSettings()),
    intervalMs: () => (getSettings()?.cityWar?.checkEverySeconds ?? 15) * 1000,
    deferAt: () => checkAt('城战接续', 0),
    canRead: () => scanUnlocked('世界') && !!exactAutomationId(player?.guildId) && protocol?.WarDeclarationRequest,
    async read() {
      const war = await client.request('WarDeclarationRequest', {}, 'WarDeclarationResponse',
        CITY_WAR_READ_MS, {deadline:Date.now() + CITY_WAR_READ_MS});
      return { times:[war?.startTime,war?.endTime],
        note:Array.isArray(war?.declarations) ? '已扫描宣战 ' + war.declarations.length + ' 条' : null };
    },
  });
  const fleetNextAt = () => Math.min(treasureScan.nextAt(), cityWarScan.nextAt(), nextFleetSpeedDeadline(usageLedger, {
    worldId: exactAutomationId(player?.worldId), playerId: exactAutomationId(player?.playerId),
  }));
  function publishFleetDeadline(key, scan) {
    const at = scan.view()?.nextCheck;
    if (at != null) rewards?.expect(key, at);
  }
  const fleetHomes = new Map();
  const scanMessage = (name, body) => {
    if (name === 'SCTreasureLootRefresh' && treasureWindow().open) treasureScan.invalidate();
    const inWar = cityWarState?.startTime <= serverSeconds() && serverSeconds() < cityWarState?.endTime;
    if (['SCWarDeclaration','SCRemoveDeclaration','SCCityWarTime'].includes(name) || (inWar && name === 'SCity'))
      cityWarScan.invalidate();
    if (name === 'SCMyFleetUpdate' && Array.isArray(body?.fleets)) {
      const settings = getSettings();
      for (const fleet of body.fleets) {
        if (!fleet?.buildingId || !positive(fleet.state)) continue;
        const home = fleet.state === 1 && !fleet.curGridIdx && !fleet.targetGridIdx && !exactAutomationId(fleet.treasureLootUid);
        const previous = fleetHomes.get(fleet.buildingId);
        fleetHomes.set(fleet.buildingId, home);
        if (!home || previous === true) continue;
        if (settings?.treasure?.fleetIds?.includes(fleet.buildingId) && treasureWindow().open) treasureScan.invalidate(1000);
        if (inWar && settings?.cityWar?.fleetIds?.includes(fleet.buildingId)) cityWarScan.invalidate(1000);
      }
    }
    if (name === 'SCServerTimeChanged') {
      fleetScans.clockChanged();
      if (getSettings()?.worldBoss?.fixedTime) followWake?.();
    }
  };
  const fleetSettingsChanged = () => { treasureScan.invalidate(); cityWarScan.invalidate(); };
  let scanOffset = client.serverClockOffsetMs || 0;
  const fleetClockChanged = () => {
    const next = client.serverClockOffsetMs || 0;
    if (Math.abs(next - scanOffset) < 200) return;
    scanOffset = next;
    if (Number.isFinite(fleetNextAt())) fleetScans.clockChanged();
    if (getSettings()?.worldBoss?.fixedTime) followWake?.();
  };
  client.on?.('fleetScanSettingsChanged', fleetSettingsChanged);
  client.on?.('pong', fleetClockChanged);
  const mineNextAt = () => {
    const preferences = getSettings()?.chipMine;
    if (stop.aborted || !client.connected || !usageLedger || !preferences?.enabled) return Infinity;
    return rewards?.unavailableAt('chipMine.enabled') == null
      ? chipMineCheckAt(client, preferences) : checkAt('chipMine.enabled', 0);
  };
  const mineFleetStates = new Map();
  const wakeMine = preferences => { if (wakeChipMineCheck(client, preferences)) followWake?.(); };
  const unsubscribeMine = watchMineCombat(client).subscribe(({ name, body }) => {
    const preferences = getSettings()?.chipMine;
    if (stop.aborted || !usageLedger || !preferences?.enabled ||
        mineOpeningReason(config, player, Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000))) return;
    if (name === 'SCMyFleetUpdate') {
      let changed = false;
      for (const fleet of Array.isArray(body?.fleets) ? body.fleets : []) {
        if (!preferences.fleetIds.includes(fleet?.buildingId)) continue;
        const signature = JSON.stringify([fleet.state, fleet.curGridIdx, fleet.targetGridIdx, fleet.chipWar?.rewardTs]);
        if (mineFleetStates.get(fleet.buildingId) !== signature) changed = true;
        mineFleetStates.set(fleet.buildingId, signature);
      }
      if (!changed) return;
    } else if (!['SCChipMine', 'SCChipMineRewardInfo', 'SCMyFleetPower', 'SCNewCampaignReport'].includes(name)) return;
    if (name === 'SCNewCampaignReport' && !preferences.occupy && !preferences.chase) return;
    wakeMine(preferences);
  });
  const mineSettingsChanged = () => wakeMine(getSettings()?.chipMine);
  client.on?.('chipMineSettingsChanged', mineSettingsChanged);
  const intervalChanged = () => followWake?.();
  client.on?.('loopIntervalChanged', intervalChanged);
  client.on?.('guildMutualSettingsChanged', intervalChanged);
  let checkedMutualStart;
  const mutualNextAt = () => {
    if (!isEnabled || stop.aborted) return Infinity;
    const at = nextGuildMutualStart(client, player, getSettings(), usageLedger);
    return at === checkedMutualStart ? Infinity : at;
  };
  const shopNextAt = () => isEnabled && !stop.aborted
    ? nextShopSweepAt(client,player,getSettings(),usageLedger) : Infinity;
  let checkedBossSlot = null, bossPollAt = 0;
  const bossSlot = rule => rule.preset && rule.startAt !== null ? JSON.stringify([rule.startAt,rule.presets.map(p=>p?.id)]) : null;
  const bossNextAt = () => {
    const settings=getSettings();
    if (stop.aborted || !client.connected || !rewards || !usageLedger) return Infinity;
    if (readWorldBossAutoBatch(usageLedger)) return bossPollAt;
    if (!settings?.worldBoss?.enabled || !settings.worldBoss.fixedTime) return Infinity;
    const rule=worldBossFirstBattleRule(settings,Math.floor(serverSeconds())), slot=bossSlot(rule);
    return slot && slot!==checkedBossSlot ? rule.startAt*1000-(client.serverClockOffsetMs||0) : Infinity;
  };
  const hasManualFactoryBatches = () => {
    if (!isEnabled || !usageLedger) return false;
    const worldId = exactAutomationId(player?.worldId), playerId = exactAutomationId(player?.playerId);
    return usageLedger.hasManualFactoryBatch?.(worldId, playerId)
      ?? Boolean(usageLedger.snapshot().factoryBatches?.some(row => row.worldId === worldId && row.playerId === playerId));
  };
  const continueManualFactories = async (summary, log, fail) => {
    if (!allowMutate || stop.aborted || !hasManualFactoryBatches()) return;
    try {
      await serviceManualFactoryBatches(client,protocol,config,player,getSettings,usageLedger,{
        enabled:() => !stop.aborted && client.connected !== false,
        report(entry) {
          const result = { ...entry,taskKey:'startProduce',title:entry.label,
            step:{ kind:'startProduce',label:entry.label },reason:entry.warning ? entry.label : undefined };
          summary.world.results.push(result);
          log(result);
        },
      });
    } catch (error) { fail('world','手动排产队列复查',error); }
  };
  const residentOrdersEnabled = () => !stop.aborted && client.connected !== false && !!isEnabled?.('finishOrder')
    && nativePreferenceEnabled(getSettings(),'finishOrder');
  const factorySchedule = watchFactorySchedule(client, {
    collectionRule: () => makeCollectionRule(config, getBlockedCollectionTypes()),
    residentsEnabled: residentOrdersEnabled,
    modes: () => {
      const settings = getSettings();
      const active = !stop.aborted && client.connected !== false;
      return {
        collect: active && Boolean(isEnabled?.('collect')) && (settings ? settings.loop.world && settings.factory.enabled && settings.factory.gain : true),
        produce: active && (Boolean(isEnabled?.('startProduce')) && nativePreferenceEnabled(settings, 'startProduce') || hasManualFactoryBatches()),
      };
    },
    wake: () => followWake?.(),
  });
  const isFactoryResult = entry => ['gainFactory', 'startProduce'].includes(entry.step?.kind);
  function checkedFactory(buildings, version, slots, results) {
    const actions = results.filter(isFactoryResult);
    const progressed = actions.some(entry => entry.ok && !['unknown', 'pending'].includes(entry.status));
    const recovering = actions.some(entry => ['unknown', 'pending'].includes(entry.status))
      || hasManualFactoryBatches() || pendingBaseMaterialSpends(usageLedger, player).some(([, row]) =>
        ['StartFactoryProduceRequest','CancelFactoryProduceRequest'].includes(row.details.evidence?.request));
    factorySchedule.checked(buildings, version, progressed, { slots, recovering,
      fast:actions.some(entry => entry.step?.fastStock || entry.step?.request === 'CancelFactoryProduceRequest') });
  }
  const merchant = watchMerchant(client);
  if (isEnabled) watchGuildShipActivity(client);
  const activitySchedule = watchActivitySchedule(client, { wake:() => followWake?.(),
    guildShipEnabled:() => Boolean(isEnabled && getSettings()?.guildShip?.enabled) });
  let shipCheckAt = 0;
  const shipActive = () => allowMutate && isEnabled && !stop.aborted && client.connected !== false && !!getSettings()?.guildShip?.enabled;
  const shipPush = ({ name, body } = {}) => {
    if (!stop.aborted && scanEpoch === client.connectionEpoch) scanMessage(name, body);
    if (!shipActive() || !(name?.startsWith('SCGuildShip') || ['SCJoinGuild', 'SCLeaveGuild'].includes(name))) return;
    shipCheckAt = Math.min(shipCheckAt, Date.now() + 2000);
    followWake?.();
  };
  const shipSettingsChanged = () => { shipCheckAt = 0; followWake?.(); };
  client.on?.('message', shipPush);
  client.on?.('activitySettingsChanged', shipSettingsChanged);
  const merchantRole = [exactAutomationId(player?.worldId), exactAutomationId(player?.playerId)];
  const merchantIdentityCurrent = () => merchantRole[0] === exactAutomationId(player?.worldId)
    && merchantRole[1] === exactAutomationId(player?.playerId);
  const merchantMonitoring = () => {
    const settings = getSettings();
    return isEnabled?.('merchantTrade') && settings?.schedule.merchantTrade &&
      merchantUsesMonitor(settings.merchant) && !stop.aborted && client.connected
      && merchantIdentityCurrent();
  };
  const unsubscribeMerchant = merchant.subscribe(({ reason }) => {
    if (reason === '连接已关闭') return;
    if (!merchantMonitoring()) return;
    followWake?.();
  });
  const unsubscribeFollow=travel.subscribe(fleet=>{
    const preferences=getSettings()?.treasure;
    if(stop.aborted||!client.connected||!treasureAutomationEnabled(getSettings())||!treasureWindow().open||!matchesFollowDeparture(fleet,preferences,exactAutomationId(player?.playerId),travel.current()))return;
    treasureScan.invalidate();
  });
  let cityFollowWakePending = false;
  const cityFollowWakeAt = () => cityFollowWakePending && !readWorldBossAutoBatch(usageLedger)
    ? cityWarScan.nextAt() : Infinity;
  const unsubscribeCityFollow = subscribeCityWarFollow(client, ({playerId, guildId, rechecks}) => {
    const settings = getSettings(), war = settings?.cityWar;
    if (stop.aborted || !client.connected || scanEpoch !== client.connectionEpoch || !cityWarEnabled(settings)
      || exactAutomationId(war.followPlayerId) !== playerId || exactAutomationId(player?.guildId) !== guildId) return;
    const following = new Set(war.fleetIds.map(id=>cityWarFollowFleet(war,id)));
    const delay = Math.min(Infinity,...rechecks.filter(row=>following.has(row.fleetId)).map(row=>row.delayMs));
    if (Number.isFinite(delay)) {
      cityFollowWakePending = true;
      cityWarScan.invalidate(delay);
    }
  });
  const unsubscribeMaintenance=watchFleetMaintenance(client).subscribe(()=>{
    if(stop.aborted||!client.connected||!fleetMaintenanceEnabled(getSettings(),serverSeconds()))return;
    maintenanceAt=0;maintenancePending=true;maintenanceVersion++;followWake?.();
  });
  const unsubscribeCitySpeed = watchCityWarSpeed(client).subscribe(() => {
    if (stop.aborted || !client.connected || !cityWarSpeedEnabled(getSettings())) return;
    cityWarScan.invalidate(1000);
  });
  // 出发推送只唤醒现有调度，不在消息回调中并发发协议或绕过舰队优先级。
  async function waitWithFollow(ms,signal){
    if(followPending||maintenancePending||activitySchedule.due()){followPending=false;maintenancePending=false;return true;}
    const controller=new AbortController(),abort=()=>controller.abort(signal?.reason);
    if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
    let wake;const changed=new Promise(resolve=>{wake=()=>resolve(true);followWake=wake;});
    try{return await Promise.race([Promise.resolve(sleep(ms,controller.signal)).then(()=>false),changed]);}
    finally{if(followWake===wake)followWake=null;controller.abort();signal?.removeEventListener('abort',abort);}
  }
  try{
  for (let round = 1; round <= total; round += 1) {
    if (stop.aborted) break;
    if (activitySchedule.acknowledge()) {
      for (const task of automationTasks.filter(task => ['周期活动','限时活动'].includes(task.group))) rewards.clearTask(task.key);
    }
    if (refreshConfig) config = refreshConfig() ?? config;
    beginAdRound(client);
    const empty = () => ({ planned: 0, results: [] });
    const summary = { round, startedAt: Math.floor(Date.now() / 1000), tasks: empty(), dailies: empty(), world: empty() };
    const settings = getSettings();
    rewards?.setUnavailableInterval(settings?.loop?.unavailableCheckMinutes);
    const enabled = key => !stop.aborted && nativePreferenceEnabled(getSettings(), key) && !festivalTaskExpired(client,key) && (!isEnabled || (isEnabled(key) && rewards.due(key)));
    const rewardActive = key => !stop.aborted && client.connected !== false && nativePreferenceEnabled(getSettings(), key)
      && !festivalTaskExpired(client,key) && Boolean(isEnabled?.(key)) && checkAt(key, 0) <= Date.now();
    async function checkGuildShip() {
      if (!shipActive() || Date.now() < shipCheckAt || !taskAvailable('tasks', 'guildShip.enabled', '联盟商船', '联盟商船')) return;
      shipCheckAt = Date.now() + (getSettings().guildShip.checkEverySeconds ?? 60) * 1000;
      try {
        const guildShipSettings = getSettings().guildShip;
        const readBoardStock = redShipSupplyEnabled(getSettings()) ? async () => {
          const world = await surveyWorld(client, protocol, { config, player, ordersOnly: true, includeCargo: true });
          return guildShipFreeStock(world, getSettings(), usageLedger, player)?.stock;
        } : null;
        let reviewAt = Infinity;
        const initialCheckAt = shipCheckAt;
        await runGuildShipAutomation(client, config, {
          player, settings: guildShipSettings, getSettings: () => getSettings()?.guildShip, ledger: usageLedger,
          label: '联盟商船自动坐船', readBoardStock, enabled: shipActive,
          reviewAt: at => { reviewAt = Math.min(at, reviewAt); },
          report: entry => {
            summary.tasks.results.push(entry);
            if (!entry.skipped) summary.tasks.planned++;
            logReward({ ...entry, taskKey:'guildShip.enabled' }, '联盟');
          },
        });
        if (shipCheckAt === initialCheckAt && Number.isFinite(reviewAt))
          shipCheckAt = Math.max(Date.now() + 1000, reviewAt * 1000 - (client.serverClockOffsetMs || 0));
      } catch (error) { phaseFailure('tasks', '联盟商船', error); }
    }
    const guard = createActionGuard(client, getSettings, usageLedger, { player, enabled: () => !stop.aborted && client.connected });
    const usage = () => usageLedger?.snapshot() ?? { counters: {} };
    const groupEnabled = group => automationTasks.some(task => task.group === group && enabled(task.key));
    const stepLog = phase => entry => {
      const key=entry.taskKey||entry.key||entry.step?.setting||(entry.step?.kind?worldTaskKey(entry.step.kind):null);
      if (key && rewards && entry.unavailable) {
        const check = rewards.deferUnavailable(key, entry.reason, entry.opensAt);
        const time = new Date(check.nextCheck * 1000).toLocaleString('zh-CN', { timeZone:'Asia/Shanghai', hour12:false });
        onStep?.({ round, phase, ...entry, taskKey:key, journal:check.first, reason:entry.reason + ' · 下次复查 ' + time });
        return;
      }
      if(key){rewards?.observe(key,entry.reason||entry.error||entry.note||(entry.ok?'执行成功 · '+(entry.title||entry.label||'本次动作'):entry.title||entry.label||'已检查'),entry.status==='unknown'||entry.status==='pending'?'pending':entry.skipped?'waiting':entry.ok?'ok':'error');rewards?.expect(key,rewards.now()+Math.ceil(getEveryMs()/1000));}
      onStep?.({ round, phase, ...entry,taskKey:key||entry.taskKey });
    };
    const availabilityChecks = new Set();
    function taskAvailable(phase, key, title, module) {
      availabilityChecks.add(key);
      if (rewards?.due(key) === false) return false;
      const level = typeof module === 'number' ? module : module ? moduleUnlockLevel(config, module) : null;
      if (!positive(level) || !positive(player?.level) || player.level >= level) return true;
      stepLog(phase)({ taskKey:key, title, skipped:true, unavailable:true, reason:'角色达到 ' + level + ' 级开放' });
      return false;
    }
    async function observed(keys,work){
      const active=keys.filter(enabled),before=new Map(active.map(k=>[k,rewards?.status(k)]));
      try {const value=await work();for(const key of active){if(rewards?.status(key)===before.get(key))rewards?.observe(key,'已检查，当前没有新增可执行动作');rewards?.expect(key,rewards.now()+Math.ceil(getEveryMs()/1000));}return value;}
      catch(error){for(const key of active)rewards?.observe(key,error.message,'error');throw error;}
    }
    let afkDeadline;
    const rememberDeadline = time => { afkDeadline = time; };
    const logReward = (entry, category = '领奖') => stepLog('tasks')({ title: entry.label, ...entry, taskKey:entry.taskKey||entry.key, category });
    const checkHomeland = async () => {
      try {
        await serviceHomeland(client,config,{...homelandOptions,
          report:entry=>logReward({...entry,taskKey:'homeland.enabled'},'家园')});
      } catch(error) { phaseFailure('world','家园',error); }
    };
    const checkShopSweeps = async () => {
      if (shopNextAt() > Date.now()) return;
      try {
        await runShopSweeps(client,config,player,{ getSettings, ledger:usageLedger,
          allowed:() => !stop.aborted && client.connected,
          report:entry => {
            if (!entry.skipped) summary.dailies.planned++;
            const row = { ...entry, title:entry.label, taskKey:'shopSweep.'+entry.shop+'.enabled' };
            summary.dailies.results.push(row);
            stepLog('dailies')(row);
          },
        });
      } catch (error) { phaseFailure('dailies','定时商店扫货',error); }
    };
    const allowDaily = (id, action) => !(getSettings() && action.request === 'ClickGoldRequest' && !action.body.free)
      && id !== 1007
      && (id !== 1005 || (action.arenaClimbUntil ? getSettings()?.dailies?.arenaFastClimb === true
        : Boolean(action.arenaReward) === (getSettings()?.dailies?.arenaMode === 'reward')))
      && enabled(dailyTaskKey(id, action));
    const allowWorld = kind => enabled(worldTaskKey(kind));
    const attemptedOrders = new Set();
    const harvestOptions = { config, player, attemptedOrders, getBlockedCollectionTypes, cargoEnabled: () => (!!isEnabled && enabled('cargo')) || needsCargoDemand(getSettings()),
      finishEnabled: () => allowWorld('finishOrder'), getSettings, getUsage: usage,
      beforeStep: guard.before, afterStep: guard.after, cancelStep: guard.cancel,
      materialLedger: usageLedger, materialEnabled: () => !stop.aborted && client.connected };
    const constructionScope = () => {
      const epoch = client.connectionEpoch, world = exactAutomationId(player?.worldId), actor = exactAutomationId(player?.playerId);
      return () => !stop.aborted && client.connected && client.connectionEpoch===epoch &&
        exactAutomationId(player?.worldId)===world && exactAutomationId(player?.playerId)===actor;
    };
    const verifyConstruction = async (survey,current) => {
      if (!allowMutate || !current()) return;
      try {
        const recovered = await reconcileBuildingFinishes(client,player,survey.buildings,current);
        summary.world.results.push(...recovered);
        for (const entry of recovered) stepLog('world')(entry);
      } catch(error) { phaseFailure('world','核对前次建筑竣工',error); }
    };
    const checkResidentOrders = async () => {
      if (!residentOrdersEnabled() || factorySchedule.residentNextAt() > Date.now()) return;
      const version = factorySchedule.residentVersion(), epoch = client.connectionEpoch, preferences = getSettings();
      const current = () => residentOrdersEnabled() && client.connectionEpoch === epoch && getSettings() === preferences;
      const cargoEnabled = () => harvestOptions.cargoEnabled() || redShipSupplyEnabled(getSettings());
      const includeCargo = cargoEnabled();
      const allow = kind => kind === 'finishOrder' && current() && (includeCargo || !cargoEnabled());
      try {
        const survey = await surveyWorld(client,protocol,{config,player,ordersOnly:true,includeCargo,reuseRoundSnapshot:true});
        if (!current()) return;
        if (survey.orderCheckError) throw Error(survey.orderCheckError);
        const extra = preferences && allowWorld('startProduce') && (preferences.factory.demandFirst || preferences.factory.cooperateNative)
          ? await surveyBaseAutomation(client,protocol,config,player,preferences,survey,{ledger:usageLedger,demandsOnly:true,reuseRoundSnapshot:true}) : null;
        if (!current()) return;
        const plan = planWorld(survey,{config,settings:preferences,usage:usage(),enabled:allow,
          extraDemand:extra ? baseDemands(extra,config,preferences) : [],minOrderExp:preferences?.resident.minExp ?? 0});
        const result = await runWorldRound(client,protocol,plan,{...harvestOptions,attemptedOrders:new Set(),
          allowMutate,cargoEnabled,enabled:allow,finishEnabled:()=>allow('finishOrder'),rejected:rejected.world,onStep:stepLog('world')});
        summary.world.planned += result.results.length;
        summary.world.results.push(...result.results);
        factorySchedule.residentChecked(version);
        if (result.results.some(row => row.ok && !row.skipped && !['pending','unknown'].includes(row.status))) onWorldUpdated?.();
      } catch (error) {
        if (!current()) return;
        factorySchedule.residentChecked(version,true);
        phaseFailure('world','居民订单检查',error);
      }
    };
    function taskFailure(error) {
      const { prompt, request } = error;
      if (prompt && request) {
        const code = client.promptNames?.[prompt.prompt] ?? protocol?.Prompt?.[prompt.prompt];
        const detail = Array.isArray(prompt.args) ? prompt.args.join(' ').trim().toLowerCase() : '';
        if (detail === 'feature locked' || code === 'ACTIVE_NOT_OPEN' || code === 'GAMEPLAY_NOT_OPEN') {
          return { skipped:true, unavailable:true, reason:detail === 'feature locked' ? '该账号尚未解锁这项功能' : '服务器确认当前未开放' };
        }
      }
      return { ok:false, error:error.message };
    }
    function phaseFailure(phase, title, error) {
      if (!client.connected) throw error;
      const entry = { title,taskKey:({'海盗重复挑战':'pirateRoutine.enabled','硅矿采集':'chipMine.enabled','限时入侵首领':'limitedBoss.enabled','不差钱商人':'weekMerchant.enabled','限时英雄活动':'heroRaidAuto.enabled','补充福利':'welfareExtras.enabled','英雄专项养成':'heroExtra.enabled','联盟自助募兵':'guildRecruit.enabled','联盟工事捐料':'guildFort.enabled','联盟科技':'guildTech.enabled','联盟商船':'guildShip.enabled','活动委任':'appoint.enabled','海底捞月':'catcher.enabled','双节盲盒':'blindBox.enabled','极限试炼':'ultra.enabled','水世界牌':'snap.enabled','远征常驻':'expedition.enabled','试炼常驻推关':'trialAuto.enabled','跨服积分赛':'leagueBattle.enabled','海兽战备室':'petRoom.enabled','常驻联盟互助':'guildMutual.enabled','藏品券搜集':'antiqueTickets.enabled','万吨巨轮检查':'万吨巨轮','城战接续检查':'城战接续','装备锻造检查':'装备锻造','联盟情报':'联盟情报','世界Boss首战':'worldBoss','钓具养成':'fishEnhance','自动钓鱼':'autoFish','贸易港':'cargo'})[title] };
      Object.assign(entry, availabilityChecks.has(entry.taskKey) ? taskFailure(error) : { ok:false, error:error.message },
        error.code === 'AUTOMATION_SKIP' ? { skipped:true, reason:error.message } : {});
      summary[phase].results.push(entry);
      stepLog(phase)(entry);
    }
    async function checkDispatch() {
      if(stop.aborted)return;
      followPending = false;
      if (usageLedger) {
        const settled = await checkFleetSettlement(client, player, usageLedger, { releaseMineReturns: !getSettings()?.chipMine?.enabled });
        for (const row of settled) {
          if (!row.timedOut) continue;
          if (row.kind === 'manualFleetSpeed') {
            stepLog('world')({ title:row.buildingId + '手动加速检查', category:'舰队调度', skipped:true, reason:row.reason });
            continue;
          }
          const city = row.kind === 'cityWarSpeed';
          const taskKey = fleetSpeedControlKey(city ? 'cityWar' : 'treasure', row);
          stepLog('world')({ title: row.buildingId + '加速检查', category: city ? '城战接续' : '万吨巨轮', skipped: true, taskKey, reason: row.reason });
        }
      }
      if (readWorldBossAutoBatch(usageLedger)) { await checkBoss(); return; }
      await checkMaintenance();
      // 城战时间窗先核实；其余任务按配置检查，空闲且无预留的舰队可共享。
      if(getSettings()?.cityWar.reserveDuringWar)await checkCityWar();
      for (const task of dispatchOrder(getSettings())) {
        if (task === 'pirateHunt' && checkPirateAdvance) await checkPirateAdvance(config);
        if (['chipMine','limitedBoss'].includes(task) && getSettings()?.[task]?.enabled && activityEnabled(task+'.enabled')) {
          const label = task === 'chipMine' ? '硅矿采集' : '限时入侵首领';
          if (!taskAvailable('world', task+'.enabled', label, task === 'chipMine' ? '世界' : '尾刀BOSS')) continue;
          try {
            await serviceWorldExtra(client, config, player, { group:task, getSettings, ledger:usageLedger,
              enabled:() => activityEnabled(task+'.enabled'), recheckOpening:rewards?.unavailableAt(task+'.enabled') != null,
              report(entry) {
                summary.world.results.push(entry);
                if (!entry.skipped) summary.world.planned++;
                stepLog('world')({ ...entry, title:entry.label, category:label, taskKey:task+'.enabled' });
              },
            });
          } catch (error) { phaseFailure('world', label, error); }
        }
        if (task === 'cityWar') await checkCityWar();
        if (task === 'radar') await checkRadar();
        if (task === (getSettings()?.treasure.follow?'follow':'treasure')) await checkTreasure();
        if (task === 'worldBoss'&&getSettings()?.worldBoss.enabled) {
          await checkBoss();
          if (readWorldBossAutoBatch(usageLedger)) return;
        }
        if (task === 'resField') await checkResourceFieldUpgrade();
      }
    }
    let resourceFieldChecked = false;
    async function checkResourceFieldUpgrade() {
      const enabled = () => !stop.aborted && client.connected && resourceFieldUpgradeEnabled(getSettings());
      if (resourceFieldChecked || !usageLedger || !enabled()) return;
      resourceFieldChecked = true;
      const meta = { category:'世界', title:'自动更新资源田', taskKey:'resources.fieldUpgradeLoop' };
      const log = stepLog('world');
      const count = resourceFieldParallelism(getSettings()?.resources);
      for (let index = 0; index < count && enabled(); index++) {
        let result;
        try {
          result = await runResourceFieldUpgrade(client, config, player, {
            protocol, enabled, ledger:usageLedger, getSettings, returnCheckSeconds:Math.max(1, Math.ceil(getEveryMs()/1000)),
            onRelease: note => log({ ...meta, note, ok:true, status:'confirmed' }),
            onSettled: (note, ok) => log({ ...meta, note, ok, status:ok?'confirmed':'failed', worldUpdated:ok }),
          });
        } catch (error) {
          if (!client.connected) throw error;
          result = { ok:false, error:error.message };
        }
        const entry = { ...result, ...meta };
        if (!entry.skipped) summary.world.planned++;
        summary.world.results.push(entry);
        log(entry);
        if (result.returnChecking) { index--; continue; }
        if (result.status !== 'confirmed' && !result.dispatched) break;
      }
    }
    async function checkMaintenance(){
      if(stop.aborted||!fleetMaintenanceEnabled(getSettings(),serverSeconds())){
        const waiting = getSettings()?.treasure?.enabled && getSettings().treasure.autoRepair && !treasureWindow().open;
        watchFleetMaintenance(client).hold([]);
        onMaintenance?.({enabled:false,rows:[],reason:waiting?'等待万吨巨轮检查时段':'现有自动维修未开启'});
        return;
      }
      if(Date.now()<maintenanceAt)return;
      const version=maintenanceVersion;maintenancePending=false;
      try{await runFleetMaintenance(client,player,{getSettings,ledger:usageLedger,enabled:()=>!stop.aborted&&client.connected&&fleetMaintenanceEnabled(getSettings(),serverSeconds()),
        onView:onMaintenance,onStep:entry=>{summary.world.planned++;summary.world.results.push(entry);stepLog('world')({...entry,category:'战后维修',taskKey:'舰队战后维修'});}});}
      catch(error){onMaintenance?.({enabled:true,rows:[],reason:error.message});phaseFailure('world','战后维修',error);}
      finally{maintenanceAt=version!==maintenanceVersion?0:Date.now()+fleetMaintenanceInterval(getSettings(),serverSeconds());}
    }
    async function checkBoss(){
      const settings=getSettings();
      if (stop.aborted || !client.connected || !rewards || !usageLedger) return;
      const pending=readWorldBossAutoBatch(usageLedger);
      const report=entry=>{summary.world.results.push(entry);stepLog('world')({...entry,title:entry.label,taskKey:'worldBoss'});};
      const run=()=>runWorldBossAutoBatch(client,config,player,{getSettings,ledger:usageLedger,
        enabled:()=>!stop.aborted&&client.connected&&getSettings()?.worldBoss?.enabled,
        canRestore:()=>client.connected&&!stop.aborted,report});
      if (pending) {
        if (Date.now()<bossPollAt) return;
        try { await run(); }
        catch(error){phaseFailure('world','世界Boss首战',error);}
        finally{bossPollAt=Date.now()+10000;}
        return;
      }
      if (!settings?.worldBoss?.enabled) return;
      const rule=worldBossFirstBattleRule(settings,rewards.now()), slot=bossSlot(rule);
      if (rule.reason) {
        recordDispatchDemand(client,'worldBoss',[]);
        if (rewards.status('worldBoss')?.text!==rule.reason) rewards.observe('worldBoss',rule.reason);
        if (slot) rewards.expect('worldBoss',rule.startAt);
        return;
      }
      if (slot&&slot!==checkedBossSlot) {
        checkedBossSlot=slot;
        rewards.clear('worldBoss');
      }
      if (!taskAvailable('world', 'worldBoss', '世界Boss首战', '世界')) return;
      try{await run();}
      catch(error){phaseFailure('world','世界Boss首战',error);}
      finally{bossPollAt=Date.now()+10000;rewards?.defer('worldBoss',rewards.now()+Math.ceil(getEveryMs()/1000));}
    }
    async function checkTreasure() {
      if (stop.aborted || !treasureAutomationEnabled(getSettings())) return;
      if (!treasureWindow().open) {
        rewards?.observe('万吨巨轮', '等待万吨巨轮检查时段');
        publishFleetDeadline('万吨巨轮', treasureScan);
        return;
      }
      if (treasureScan.nextAt() > Date.now() || !taskAvailable('world', '万吨巨轮', '万吨巨轮', '世界宝藏')) return;
      await treasureScan.check(async () => {
        if (getSettings()?.cityWar.reserveDuringWar) await checkCityWar();
        try {
          const result = await runTreasureLoot(client, protocol, config, player, { getSettings, ledger: usageLedger,
            reservedFleetIds: cityWarReservedFleets(cityWarState,getSettings(),(Date.now()+(client.serverClockOffsetMs||0))/1000), petrolCeiling: cityFuelCeiling,
            canUseFleet: (id, repairSpeed) => {
              if (dispatchReservationReason(client,getSettings(),getSettings()?.treasure.follow?'follow':'treasure',id,
                {ignoreOwners:repairSpeed?['maintenance']:[]})) return false;
              const current = getSettings(), pref = current?.cityWar;
              if (cityWarEnabled(current) && pref.reserveDuringWar && eligibleWarFleets(pref).includes(id) && cityWarPreference !== pref) return false;
              return !cityWarReservedFleets(cityWarState, current, (Date.now() + (client.serverClockOffsetMs || 0)) / 1000).includes(id);
            },
            enabled: () => !stop.aborted && client.connected && treasureAutomationEnabled(getSettings()),
            onStep(entry) {
              summary.world.planned++; summary.world.results.push(entry);
              const taskKey = entry.step.kind === 'treasureSpeed' ? fleetSpeedControlKey('treasure', entry.step) : '万吨巨轮';
              stepLog('world')({ ...entry, category: '万吨巨轮', taskKey });
            },
            onNotes(notes) {
              rewards?.observe('万吨巨轮', notes.join('；') || '本次已核对，没有待执行的巨轮动作');
            },
            onCheck(check) {
              for (const entry of treasureJournal(check))
                onStep?.({ round, phase: 'world', category: '万吨巨轮', taskKey: '万吨巨轮', ...entry });
            },
          });
          return { times:[result.nextRefreshTime,treasureWindow().nextAt], earlierAt:result.nextCheckAt,
            note:result.scanned ? '已核对货轮与舰队' : null };
        } catch (error) { phaseFailure('world', '万吨巨轮检查', error); }
        finally { cityFuelCeiling = null; }
      });
      publishFleetDeadline('万吨巨轮', treasureScan);
    }

    async function checkCityWar() {
      if (stop.aborted || !cityWarEnabled(getSettings())) { cityFollowWakePending = false; cityWarState = null; reserveDispatch(client,'cityWar',[]); return; }
      if (cityWarPreference !== getSettings().cityWar && cityWarScan.nextAt() > Date.now()) cityWarScan.invalidate();
      if (cityWarScan.nextAt() > Date.now()) return;
      cityFollowWakePending = false;
      if (!taskAvailable('world', '城战接续', '城战接续', '世界')) {
        cityWarState = null; reserveDispatch(client, 'cityWar', []); return;
      }
      await cityWarScan.check(async () => {
        const preferences = getSettings().cityWar;
        const deadline = Date.now() + CITY_WAR_CHECK_MS;
        cityWarPreference = preferences;
        try {
          cityWarState = await runCityWar(client, protocol, config, player, { getSettings, ledger: usageLedger,deadline,canUseFleet:id=>!watchFleetMaintenance(client).held().includes(id)&&(getSettings().cityWar.reserveDuringWar||!dispatchReservationReason(client,getSettings(),'cityWar',id)),
            enabled: () => !stop.aborted && client.connected && cityWarEnabled(getSettings()),
            onStep(entry) {
              summary.world.planned++; summary.world.results.push(entry);
              const taskKey = entry.step.follow ? 'cityWar.followEnabled' : entry.step.defence ? 'cityWar.defenceEnabled' : undefined;
              stepLog('world')({ ...entry, category: '城战接续', ...(taskKey && { taskKey }) });
            },
          });
          const acceleration = cityWarState.timedOut || Date.now() >= deadline ? {} : await runCityWarSpeed(client, protocol, config, player, {
            getSettings, ledger: usageLedger, deadline, enabled: () => !stop.aborted && client.connected,
            onStep(entry) {
              summary.world.planned++; summary.world.results.push(entry);
              stepLog('world')({ ...entry, title: entry.step.label, category: '城战接续',
                taskKey: fleetSpeedControlKey('cityWar', entry.step) });
            },
          });
          cityWarState.notes = [...(cityWarState.notes ?? []), ...(acceleration.notes ?? [])];
          for (const hold of acceleration.repairHolds ?? []) {
            const signature = [hold.start, hold.reason].join('|');
            if (cityRepairHolds.get(hold.buildingId) === signature) continue;
            cityRepairHolds.set(hold.buildingId, signature);
            stepLog('world')({ title:'城战维修加速检查', category:'城战接续', taskKey:'cityWar.repairSpeedUp',
              skipped:true, journal:true, reason:hold.reason });
          }
          cityFuelCeiling = cityWarState.remainingFuel;
          reserveCityWarFleets(client, preferences, cityWarState, cityWarState.reason ? eligibleWarFleets(preferences) : cityWarState.reservedFleetIds ?? []);
          const text = (cityWarState.notes ?? []).join('；');rewards?.observe('城战接续',text||'本次已核对，城战动作结果见日志');
          if (cityWarDirectionEnabled(getSettings().cityWar, 'defence') && !(cityWarState.results ?? []).some(entry => entry.step?.defence && !entry.step.follow)) {
            rewards?.observe('cityWar.defenceEnabled', cityWarState.reason || (!cityWarState.inWindow ? '当前不在服务器城战时段'
              : !cityWarState.defenceTargets?.length ? '没有敌盟已宣战且仍归我盟的防守目标' : text || '本次没有安排防守接续'), 'waiting');
          }
          if (text && text !== lastCityWarNotes) stepLog('world')({ title: '城战接续检查', category: '城战接续', skipped: true, reason: text });
          lastCityWarNotes = text;
          const { startTime, endTime, reason } = cityWarState;
          const hasWindow = !reason && positive(startTime) && positive(endTime) && endTime > startTime;
          const now = serverSeconds();
          const earlierAt = Math.min(cityWarState.nextCheckAt ?? Infinity, acceleration.nextCheckAt ?? Infinity,
            Date.now() >= deadline ? Date.now() + CITY_WAR_RETRY_MS : Infinity);
          return { times:hasWindow ? [startTime,endTime] : [], quiet:hasWindow && now < startTime,
            earlierAt, note:cityWarState.timedOut || acceleration.timedOut ? '城战复核超时，等待重查'
              : hasWindow ? '已核对城战时段与舰队' : null };
        } catch (error) {
          phaseFailure('world', '城战接续检查', error);
          const reservedFleetIds = eligibleWarFleets(getSettings().cityWar);
          cityWarState = { reservedFleetIds, reason:error.message };
          reserveCityWarFleets(client, getSettings().cityWar, cityWarState, reservedFleetIds);
          if (cityWarDeadlineError(error)) return { earlierAt:Date.now() + CITY_WAR_RETRY_MS, note:'城战复核超时，等待重查' };
        }
      });
      publishFleetDeadline('城战接续', cityWarScan);
      if (cityWarDirectionEnabled(getSettings()?.cityWar, 'defence')) publishFleetDeadline('cityWar.defenceEnabled', cityWarScan);
      if (cityWarDirectionEnabled(getSettings()?.cityWar, 'follow')) publishFleetDeadline('cityWar.followEnabled', cityWarScan);
    }

    async function checkRadar(){
      if (stop.aborted || !getSettings()?.radar.enabled || Date.now() < radarAt
          || !taskAvailable('world', '联盟情报', '联盟情报', '联盟情报')) return;
      try{await runAllianceRadar(client,config,player,{getSettings,protocol,ledger:usageLedger,canUseFleet:id=>!dispatchReservationReason(client,getSettings(),'radar',id),enabled:()=>!stop.aborted&&client.connected,report(entry){summary.world.results.push(entry);if(!entry.skipped)summary.world.planned++;stepLog('world')({...entry,title:entry.label,category:'联盟情报'});}});}
      catch(error){phaseFailure('world','联盟情报',error);}
      finally{rewards?.expect('联盟情报',rewards.now()+(getSettings()?.radar.checkEverySeconds??30));radarAt=Date.now()+(getSettings()?.radar.checkEverySeconds??30)*1000;}
    }
    async function checkForge() {
      if (stop.aborted || !forgeEnabled(getSettings()) || (Date.now() < forgeAt && forgePreference === getSettings().forge)) return;
      forgePreference = getSettings().forge;
      try {
        const result = await runEquipmentForge(client, protocol, config, player, { getSettings, ledger: usageLedger,
          enabled: () => !stop.aborted && client.connected && forgeEnabled(getSettings()),
          onStep(entry) { summary.world.planned++; summary.world.results.push(entry); stepLog('world')({ ...entry, category: '装备锻造' }); },
        });
        const text = (result.notes ?? []).join('；');rewards?.observe('装备锻造',text||'本次已核对，锻造动作结果见日志');
        if (text && text !== lastForgeNotes) stepLog('world')({ title: '装备锻造检查', category: '装备锻造', skipped: true, reason: text });
        lastForgeNotes = text;
      } catch (error) { phaseFailure('world', '装备锻造检查', error); }
      finally { rewards?.expect('装备锻造',rewards.now()+(getSettings()?.forge?.checkEverySeconds??30));forgeAt = Date.now() + (getSettings()?.forge?.checkEverySeconds ?? 30) * 1000; }
    }
    async function checkAntique() {
      if (stop.aborted || !antiqueEnabled(getSettings()) || (Date.now() < antiqueAt && antiquePreference === getSettings().antique)) return;
      antiquePreference = getSettings().antique;
      try {
        const result = await runAntiqueUpgrade(client, protocol, config, player, { getSettings, ledger: usageLedger,
          enabled: () => !stop.aborted && client.connected && antiqueEnabled(getSettings()),
          onStep(entry) { summary.world.planned++; summary.world.results.push(entry); stepLog('world')({ ...entry, category: '藏品养成', title: entry.step?.label ?? '藏品养成' }); },
        });
        const text = (result.notes ?? []).join('；');rewards?.observe('藏品养成',text||'本次已核对，藏品养成动作结果见日志');
        if (text && text !== lastAntiqueNotes) stepLog('world')({ title: '藏品养成检查', category: '藏品养成', skipped: true, reason: text });
        lastAntiqueNotes = text;
      } catch (error) { phaseFailure('world', '藏品养成检查', error); }
      finally { rewards?.expect('藏品养成',rewards.now()+(getSettings()?.antique?.checkEverySeconds??60));antiqueAt = Date.now() + (getSettings()?.antique?.checkEverySeconds ?? 60) * 1000; }
    }

    const checkDueFleets = async () => { if (fleetNextAt() <= Date.now()) await checkDispatch(); };
    async function checkGuildMutual(triggerOnly = false) {
      if (!isEnabled || !usageLedger || stop.aborted || !getSettings()?.guildMutual?.enabled) return;
      const nominal = mutualNextAt();
      if (triggerOnly && nominal > Date.now()) return;
      if (nominal <= Date.now()) checkedMutualStart = nominal;
      try {
        await serviceAutomaticGuildMutual({client, config, player, ledger:usageLedger, enabled:() => !stop.aborted && client.connected}, {
          getSettings, manualRunning:guildMutualBusy, startPassive:startGuildMutualPassive, triggerOnly,
          report:entry => logReward({...entry, taskKey:'guildMutual.enabled', ...(entry.pending && {status:'pending'})}, '联盟'),
        });
      } catch (error) { phaseFailure('tasks','常驻联盟互助',error); }
    }
    await schedule(() => fleetScans.duringMain(async () => {
      if (stop.aborted) return;
      if (allowMutate && usageLedger) {
        try { await reviewEndedOrderHolds(client,player,usageLedger,{persist:true,enabled:()=>!stop.aborted&&client.connected}); }
        catch(error){phaseFailure('world','订单材料跨期核验',error);}
      }
      await manualCheckpoint();
      await checkGuildMutual();
      if (allowMutate && usageLedger) {
        try {
          const current = () => !stop.aborted && client.connected;
          await reconcileTrackedSpends(client, player, usageLedger, {
            request:'FarmSpeedUpRequest', enabled:current,
          });
          const archived = await recoverEndedFarmSpeedUps(client, player, usageLedger, { enabled:current });
          if (archived) stepLog('world')({ title:'农田加速归档', ok:true,
            note:'已确认旧批次结束，按结果未知归档 ' + archived + ' 笔' });
        } catch (error) { phaseFailure('tasks', '农田加速确认', error); }
      }
      if (allowMutate && usageLedger && militaryScoringEnabled(getSettings())) {
        const report = entry => {
          const row = { ...entry, category:'军备竞赛', title:entry.label, taskKey:'military.enabled' };
          if (!row.skipped) summary.tasks.planned++;
          summary.tasks.results.push(row);
          stepLog('tasks')(row);
        };
        try {
          await runMilitaryScoring(client, protocol, config, player, { getSettings, ledger:usageLedger, report,
            enabled:() => !stop.aborted && client.connected && militaryScoringEnabled(getSettings()) });
        } catch (error) {
          if (!client.connected) throw error;
          report({ label:'自动计分检查', ok:false, error:error.message });
        }
      }
      if (!isEnabled && enabled('tasks')) {
        try {
          const survey = await surveyTasks(client, protocol, { config, player });
          summary.tasks.planned = survey.plan.length;
          summary.tasks.results = await runTasks(client, protocol, survey, {
            allowMutate, enabled: () => enabled('tasks'), onStep: stepLog('tasks'), settings,
          });
        } catch (error) { phaseFailure('tasks', '任务检查', error); }
      }
      await checkDueFleets();
      await manualCheckpoint();
      await checkShopSweeps();
      if (enabled('shop') && getSettings()?.discountShop?.enabled && usageLedger && player) {
        try {
          await runDiscountShop(client,config,player,{ getSettings,ledger:usageLedger,
            allowed:()=>!stop.aborted && client.connected && enabled('shop'),
            report:entry=>{ if (!entry.skipped) summary.dailies.planned++; summary.dailies.results.push(entry);
              stepLog('dailies')({ ...entry,title:entry.label,taskKey:'shop' }); },
          });
        } catch (error) { phaseFailure('dailies','折扣商店检查',error); }
      }
      await manualCheckpoint();
      if (automationTasks.some(task => task.group === '日常' && task.key !== 'shop' && enabled(task.key))) {
        try {
          const includeTask = id => !isEnabled || dailyActionKeys[id]?.some(enabled);
          const survey = await surveyDailies(client, protocol, { config, player, includeTask, probeGift: !isEnabled, idle: !!isEnabled, settings, shopSeparate:true,
            arenaRewards: settings?.dailies?.arenaMode === 'reward', arenaClimb: settings?.dailies?.arenaFastClimb, arenaLedger: usageLedger, applyArenaDailyLimit: true });
          if (survey.arenaLimit !== null && survey.arena.roleId && usageLedger) {
            const {roleId,day,used}=survey.arena;
            for (const record of Object.values(usageLedger.keyRecords({ kinds:['arenaReward'] }))) {
              const details=record.details;
              if (details?.kind==='arenaReward' && details.roleId===roleId && (details.day!==day || (used!==null && used>details.used))) {
                usageLedger.cancel({id:record.id,day:details.day});
              }
            }
          }
          for (const entry of survey.tasks) for (const key of dailyActionKeys[entry.task.id]??[]) {
            const {progress,targetProgress}=entry.task;
            const valid=Number.isFinite(progress)&&Number.isFinite(targetProgress);
            const text=key==='arena'&&survey.arenaLimit!==null
              ? (survey.arena.used===null || survey.arenaLimit===0 ? entry.reason :
                '竞技场挑战 '+survey.arena.used+'/'+survey.arenaLimit+'，'+(entry.reason||(entry.status==='done'?'今日任务已完成':'等待挑战')))
              : key==='arena'&&valid ? '竞技场日常 '+progress+'/'+targetProgress+'，'+(entry.reason||(progress>=targetProgress?'今日任务已完成':'等待挑战'))
              : entry.reason||(valid?progress+'/'+targetProgress+(progress>=targetProgress?' · 今日目标已完成':' · 等待执行'):'已读取任务状态');
            rewards?.observe(key,text);
          }
          if (enabled('arena')&&!survey.tasks.some(entry=>entry.task.id===1005)) rewards?.observe('arena','游戏未返回竞技场日常任务');
          const recruit = survey.tasks.find(entry => entry.task.id === 1002 && entry.status === 'waiting');
          if (recruit && recruit.reason !== lastRecruitWait) {
            stepLog('dailies')({ title: recruit.task.title, skipped: true, reason: recruit.reason });
          }
          lastRecruitWait = recruit?.reason;
          const planned = survey.tasks.reduce((n, entry) =>
            n + (entry.actions ?? []).filter(action => allowDaily(entry.task.id, action)).length, 0);
          const rewardsPlanned = isEnabled ? 0 : (survey.chests?.actions.length ?? 0) + (survey.gift?.actions.length ?? 0);
          summary.dailies.planned += planned + rewardsPlanned;
          if (planned || rewardsPlanned) {
            const options = {
              allowMutate, allowPaid: isEnabled ? true : allowPaid, claimRewards: !isEnabled, config,
              allowAction: allowDaily, onStep: stepLog('dailies'),
              settings, getSettings, beforeAction: guard.before, afterAction: guard.after, arenaLedger: usageLedger,
            };
            const results = await runDailies(client, protocol, survey, options);
            summary.dailies.results.push(...results);
            if (isEnabled && survey.arenaClimbRequested) {
              const followup = await runArenaClimbFollowup(client, protocol, survey, results, options);
              summary.dailies.planned += followup.length;
              summary.dailies.results.push(...followup);
            }
          }
          if (recruit) summary.dailies.results.push({ id: 1002, skipped: true, reason: recruit.reason });
          if (rewards) {
            for (const { task } of survey.tasks) {
              if (!(task.targetProgress > 0 && task.progress >= task.targetProgress)) continue;
              for (const key of dailyActionKeys[task.id] ?? []) if (key!=='arena' || !survey.arenaRewardMode) rewards.defer(key, survey.daily.dailyResetTime);
            }
            if (survey.arenaLimit===0 || (survey.arenaLimit!==null && survey.arena.used!==null && survey.arena.used>=survey.arenaLimit)) rewards.defer('arena', survey.daily.dailyResetTime);
            rewards.defer('freeRecruit', survey.freeRecruitAt);
            rewards.defer('freeGold', survey.freeGoldAt);
            for (const entry of summary.dailies.results) {
              if (entry.ok && entry.request === 'RecruitStartRequest') {
                rewards.clear('heroRecruitRewards');
                rewards.defer('freeRecruit', entry.body?.recruitData?.freeEndTimeSeconds);
              }
            }
          }
        } catch (error) { phaseFailure('dailies', '日常检查', error); }
      }
      if(isEnabled&&enabled('pirate')){
        try{await runPirateSweeps(client,config,player,{getSettings,ledger:usageLedger,enabled:()=>enabled('pirate'),scheduler:rewards,report:entry=>{summary.dailies.results.push(entry);if(!entry.skipped)summary.dailies.planned++;stepLog('dailies')({...entry,title:entry.label,taskKey:'pirate'});}});}
        catch(error){const entry={title:'海盗日常扫荡',taskKey:'pirate',ok:false,error:error.message};summary.dailies.results.push(entry);stepLog('dailies')(entry);}
      }
      if (isEnabled && groupEnabled('领奖')) {
        const results = await observed(['tasks','dailyRewards','chests','gift','mail','afk','heroShowRewards'],()=>claimRewards(client, protocol, config, logReward, enabled, rememberDeadline, rewards, player, { settings, getSettings }));
        summary.tasks = { planned: results.length, results };
      }
      if (isEnabled && enabled('afkAd')) {
        try { await claimAfkAd(client,config,{...adChannel,player,ledger:usageLedger,getSettings,enabled:rewardActive,scheduler:rewards,
          report:entry=>{summary.tasks.results.push(entry);if(!entry.skipped)summary.tasks.planned++;logReward(entry,'权益广告');}}); }
        catch(error){phaseFailure('tasks','挂机广告收益',error);}
      }
      if (isEnabled && enabled('afkUpgrade') && getSettings()?.schedule.afkUpgrade) {
        try {
          await runAfkUpgrades(client,protocol,config,player,{ledger:usageLedger,getSettings,
            enabled:()=>enabled('afkUpgrade') && getSettings()?.schedule.afkUpgrade,
            changed:()=>rememberDeadline(0),
            report(entry){summary.tasks.results.push(entry);if(!entry.skipped)summary.tasks.planned++;
              logReward({...entry,taskKey:'afkUpgrade'});}
          });
        } catch(error) { phaseFailure('tasks','自动升级挂机等级',error); }
      }
      for (const [key,service] of [['comicDrama',claimComicDrama],['tournamentDailyGift',claimTournamentDaily],['seasonChest',runSeasonRewards]]) {
        if (!isEnabled || !enabled(key)) continue;
        const label=automationTasks.find(task=>task.key===key).label;
        try { await service(client,config,{player,key,label,ledger:usageLedger,getSettings,scheduler:rewards,enabled:()=>rewardActive(key),
          report:entry=>{summary.tasks.results.push(entry);if(!entry.skipped)summary.tasks.planned++;logReward({...entry,taskKey:key},key==='seasonChest'?'赛季奖励':'免费领奖');}}); }
        catch(error){phaseFailure('tasks',label,error);}
      }
      if (isEnabled && enabled('adShop')) {
        await observed(['adShop'],()=>claimAdShop(client, config, { ...adChannel, player, getSettings, ledger:usageLedger,
          enabled: () => rewardActive('adShop'),
          schedule: rewards, report(entry) {
            summary.tasks.results.push(entry);
            if (!entry.skipped) summary.tasks.planned++;
            logReward({...entry,taskKey:'adShop'}, '领奖');
          } }));
      }
      if (isEnabled && enabled('trialSweep')) {
        await sweepTrials(client, config, player?.level ?? 0, () => enabled('trialSweep'), entry => {
          summary.dailies.planned++;
          summary.dailies.results.push(entry);
          stepLog('dailies')({ ...entry, taskKey:'trialSweep', category: '试炼' });
        }, rewards,{ ledger:usageLedger });
      }
      await manualCheckpoint();
      if (isEnabled && enabled('guildWelfare')) {
        // 联盟福利仍按原设置独立检查。
        try {
          const entry = await claimGuildWelfare(client, config, { player, enabled: () => enabled('guildWelfare'), scheduler: rewards });
          summary.tasks.results.push(entry);
          if (!entry.skipped) summary.tasks.planned++;
          if (!entry.skipped || lastGuildWait !== entry.reason) logReward({...entry,taskKey:'guildWelfare'}, '联盟');
          rewards?.observe('guildWelfare',entry.reason||entry.error||entry.label||'已检查',entry.ok?'ok':entry.skipped?'waiting':'error');rewards?.expect('guildWelfare',rewards.now()+Math.ceil(getEveryMs()/1000));
          lastGuildWait = entry.reason;
        } catch (error) { phaseFailure('tasks', '联盟福利礼包', error); }
      } else if (!isEnabled?.('guildWelfare')) lastGuildWait = undefined;
      if(isEnabled)for(const[group,service,label]of [['weekMerchant',serviceWeekMerchant,'不差钱商人'],['heroRaidAuto',serviceHeroRaidAuto,'限时英雄活动'],['welfareExtras',serviceWelfareExtras,'补充福利']])if(getSettings()?.[group]?.enabled)try{await service(client,config,{player,getSettings,ledger:usageLedger,advanceRounds,enabled:()=>activityEnabled(group+'.enabled'),manualRunning:heroRaidBusy,report:entry=>logReward({...entry,taskKey:group+'.enabled'},label)});}catch(error){phaseFailure('tasks',label,error);}
      if(isEnabled && getSettings()?.heroExtra?.enabled)try{await serviceHeroExtraGrowth(client,config,{player,getSettings,ledger:usageLedger,enabled:()=>!stop.aborted&&client.connected,report:entry=>logReward({...entry,taskKey:'heroExtra.enabled'},'英雄')});}catch(error){phaseFailure('tasks','英雄专项养成',error);}
      if(isEnabled)for(const[name,service,label]of [['guildRecruit',serviceGuildRecruit,'联盟自助募兵'],['guildFort',serviceGuildFort,'联盟工事捐料'],['guildTech',serviceGuildTech,'联盟科技']])if(getSettings()?.[name]?.enabled)try{await service(client,config,{player,getSettings,ledger:usageLedger,enabled:()=>!stop.aborted&&client.connected,report:entry=>logReward({...entry,taskKey:name+'.enabled'},'联盟')});}catch(error){phaseFailure('tasks',label,error);}
      if(isEnabled)try{await serviceActivityAppointments(client,config,{player,getSettings,ledger:usageLedger,enabled:()=>!stop.aborted&&client.connected,report:entry=>logReward({...entry,taskKey:'appoint.enabled'},'委任')});}catch(error){phaseFailure('tasks','活动委任',error);}
      if(isEnabled&&getSettings()?.appointments?.enabled)try{await serviceAppointments(client,config,{player,getSettings,ledger:usageLedger,enabled:()=>!stop.aborted&&client.connected,report:entry=>logReward({...entry,taskKey:'appointments.enabled'},'委任')});}catch(error){phaseFailure('tasks','常驻英雄委任',error);}
      if(isEnabled && getSettings()?.catcher?.enabled && !festivalTaskExpired(client,'catcher.enabled'))try{await serviceCatcher(client,config,{player,getSettings,schedule,ledger:usageLedger,enabled:()=>activityEnabled('catcher.enabled'),report:entry=>logReward({...entry,taskKey:'catcher.enabled'},'海底捞月')});}catch(error){phaseFailure('tasks','海底捞月',error);}
      if(isEnabled && getSettings()?.blindBox?.enabled && !festivalTaskExpired(client,'blindBox.enabled'))try{await serviceBlindBox(client,config,{player,getSettings,ledger:usageLedger,enabled:()=>activityEnabled('blindBox.enabled'),report:entry=>logReward({...entry,taskKey:'blindBox.enabled'},'双节盲盒')});}catch(error){phaseFailure('tasks','双节盲盒',error);}
      if(isEnabled && (!getSettings()?.ultra?.enabled || (activityEnabled('ultra.enabled') &&
          taskAvailable('tasks', 'ultra.enabled', '极限试炼', '极限试炼'))))try{await serviceUltra(client,config,{player,getSettings,ledger:usageLedger,advanceRounds,enabled:()=>activityEnabled('ultra.enabled'),report:entry=>logReward({...entry,taskKey:'ultra.enabled'},'极限试炼')});}catch(error){phaseFailure('tasks','极限试炼',error);}
      if(isEnabled && getSettings()?.snap?.enabled && !festivalTaskExpired(client,'snap.enabled'))try{await serviceSnap(client,config,{player,getSettings,ledger:usageLedger,enabled:()=>activityEnabled('snap.enabled'),report:entry=>logReward({...entry,taskKey:'snap.enabled'},'水世界牌')});}catch(error){phaseFailure('tasks','水世界牌',error);}
      if(isEnabled && getSettings()?.expedition?.enabled && taskAvailable('tasks', 'expedition.enabled', '远征', '远征'))try{await serviceExpedition(client,config,{player,getSettings,ledger:usageLedger,advanceRounds,enabled:()=>!stop.aborted&&client.connected,report:entry=>logReward({...entry,taskKey:'expedition.enabled'},'远征')});}catch(error){phaseFailure('tasks','远征常驻',error);}
      if (isEnabled && getSettings()?.mainlineAuto?.enabled) await runMainlineRound(client, player, config, {
        round: roundOffset + round, state: mainlineState, getSettings, active: () => !stop.aborted, manualRunning: mainlineBusy, executeBattle,
        ledger:usageLedger, advanceRounds,
        signal: typeof stop.addEventListener === 'function' ? stop : undefined,
        report(entry) {
          if (entry.request) summary.tasks.planned++;
          summary.tasks.results.push(entry);
          logReward({ ...entry, label: '随挂机挑战', taskKey: 'mainlineAuto.enabled' }, '主线推关');
        },
      });
      if (isEnabled && getSettings()?.trialAuto?.enabled && activityEnabled('trialAuto.enabled')) try {
        await serviceTrialTargets(client, config, { player, getSettings, ledger: usageLedger, executeBattle, advanceRounds,
          signal: typeof stop.addEventListener === 'function' ? stop : undefined,
          enabled: () => activityEnabled('trialAuto.enabled'), manualRunning: trialBusy,
          report: entry => logReward({ ...entry, taskKey: 'trialAuto.enabled' }, '试炼'),
        });
      } catch (error) { phaseFailure('tasks', '试炼常驻推关', error); }
      if(isEnabled && getSettings()?.leagueBattle?.enabled && activityEnabled('leagueBattle.enabled') &&
          taskAvailable('tasks', 'leagueBattle.enabled', '跨服积分赛', '跨服积分赛'))try{await serviceLeagueBattles(client,config,{player,getSettings,ledger:usageLedger,enabled:()=>activityEnabled('leagueBattle.enabled'),report:entry=>logReward({...entry,taskKey:'leagueBattle.enabled'},'积分赛')});}catch(error){phaseFailure('tasks','跨服积分赛',error);}
      if(isEnabled && getSettings()?.petRoom?.enabled)try{await servicePetRoomTargets(client,config,{player,getSettings,ledger:usageLedger,enabled:()=>!stop.aborted&&client.connected,report:entry=>logReward({...entry,taskKey:'petRoom.enabled'},'海兽')});}catch(error){phaseFailure('tasks','海兽战备室',error);}
      if (homelandAt() <= Date.now()) await checkHomeland();
      await manualCheckpoint();
      await checkGuildShip();
      if (isEnabled && getSettings()?.snowball?.enabled && activityEnabled('snowball.enabled')) {
        try {
          const snowballSettings = getSettings().snowball;
          const snowballEnabled = () => activityEnabled('snowball.enabled') && Boolean(getSettings()?.snowball?.enabled);
          if (snowballSettings.autoStart) {
            const detail = normalize(await client.request('SnowballDetailRequest', {}, 'SnowballDetailResponse'));
            const bag = normalize(await client.request('AllItemRequest', {}, 'AllItemResponse'));
            const stamina = (bag.items ?? []).filter(item => item.itemId === '打雪仗体力').reduce((sum, item) => sum + (Number(item.num) || 0), 0);
            const multiplier = Math.max(1, Number(snowballSettings.multiplier) || 1);
            if (snowballEnabled() && !detail.session?.snapshot && stamina - (snowballSettings.keepStamina || 0) >= multiplier) {
              await startSnowballSession(client, multiplier);
              logReward({ taskKey: 'snowballPlay', label: '走江踏浪开局', ok: true, status: 'confirmed', reason: '已按倍率 ' + multiplier + ' 开新局' }, '活动');
            }
          }
          await runSnowballSolve(client, config, {
            label: '走江踏浪自动求解', ...snowballSettings, player,
            enabled: snowballEnabled,
            report: entry => {
              summary.tasks.results.push(entry);
              if (!entry.skipped) summary.tasks.planned++;
              logReward(entry, '活动');
            },
          });
          if (snowballSettings.claimTiers && snowballEnabled()) {
            const claimed = await claimSnowballRewards(client);
            if (claimed && (claimed.reward?.asset?.length || claimed.tier)) {
              logReward({ taskKey: 'snowballPlay', label: '走江踏浪积分档奖励', ok: true, status: 'confirmed', reason: '已领取积分档奖励' }, '活动');
            }
          }
        } catch (error) { phaseFailure('tasks', '走江踏浪', error); }
      }
      if (isEnabled && (enabled('trialPaidSweep') || enabled('trialAdSweep'))) {
        await runExtraTrialSweeps(client, protocol, config, player, { getSettings, ledger: usageLedger, channel: adChannel,
          enabled: mode => enabled(mode === 'paid' ? 'trialPaidSweep' : 'trialAdSweep'), report(entry, mode) {
            summary.dailies.results.push(entry); if (!entry.skipped) summary.dailies.planned++;
            stepLog('dailies')({ ...entry, taskKey: mode === 'paid' ? 'trialPaidSweep' : 'trialAdSweep',
              status: entry.pending ? 'pending' : entry.status, category: '试炼' });
          } });
      }
      if (isEnabled && enabled('worldOnlineRewards')) {
        try {
          const entry = await claimWorldOnlineReward(client, config, player, { ledger: usageLedger, enabled: () => enabled('worldOnlineRewards'), scheduler: rewards });
          summary.tasks.results.push(entry);
          if (!entry.skipped) summary.tasks.planned++;
          logReward({...entry,taskKey:'worldOnlineRewards'}, '联盟/城战');
        } catch (error) { phaseFailure('tasks', '城战在线奖励', error); }
      }
      if (isEnabled) {
        const extraReport=entry=>{summary.tasks.results.push(entry);if(!entry.skipped)summary.tasks.planned++;logReward(entry,'免费领奖');};
        for(const [key,service] of [['vipDailyGift',claimVipDaily],['guildTitleReward',claimGuildTitleReward],['limitedFreeGifts',claimLimitedFree],['weekHeroStar',claimWeekHeroStar],['pirateRankRewards',(c,f,o)=>claimOpenRank(c,f,o,3)],['warRankRewards',(c,f,o)=>claimOpenRank(c,f,o,4)],['festivalActiveRewards',claimFestivalActive],['battleReportRewards',claimReportRewards],['leagueCollect',claimLeagueCollect],['leaguePassRewards',claimLeaguePass],['weekSupplyFree',claimWeekSupply],['worldBossRewards',claimWorldBossDamage],['arenaTopBonus',claimArenaTopBonus]]) {
          if (!enabled(key)) continue;
          const label = automationTasks.find(task => task.key === key).label;
          if ((key === 'leagueCollect' || key === 'leaguePassRewards') && !taskAvailable('tasks', key, label, '跨服积分赛')) continue;
          try {
            let reported = false;
            await service(client, config, { player, getSettings, enabled:() => enabled(key), ledger:usageLedger,
              report(entry) { reported = true; extraReport({ ...entry, taskKey:key }); },
            });
            if (!reported) extraReport({ taskKey:key, label, skipped:true, reason:'已检查，当前没有新增可执行的领取动作' });
          } catch (error) { extraReport({ taskKey:key, label, ...taskFailure(error) }); }
        }
        const activityServices = { edictPass:edictPassActivity, compassAdGift:compassActivity, armsRaceRewards:militaryRewards, riverScore:riverActivity, riverPass:riverActivity,
          riverHelp:riverActivity, compassDaily:compassActivity, compassSpin:compassActivity, compassReward:compassActivity,
          merchantTrade:merchantActivity, merchantRewards:merchantActivity, beautyVotes:beautyActivity, beautyGift:beautyActivity };
        for (const [key,service] of Object.entries(activityServices)) {
          if (!enabled(key)) continue;
          if (key === 'merchantTrade' && (!merchantIdentityCurrent() || merchantMonitoring() && !merchant.due())) continue;
          const label=automationTasks.find(task=>task.key===key).label;
          let reported=false;
          const report=entry=>{
            reported=true;
            const result={...entry,taskKey:key};
            summary.tasks.results.push(result);
            if (!entry.skipped) summary.tasks.planned++;
            logReward(result,'活动');
          };
          try {
            if (key === 'merchantTrade' && merchantMonitoring()) merchant.defer(rewards.now() + merchantMonitorSeconds(getSettings()));
            await service(client,config,{...adChannel,player,key,label,ledger:usageLedger,settings:getSettings,
              everyMs:getEveryMs(),scheduler:rewards,enabled:()=>rewardActive(key),report});
            if (!reported) report({label,skipped:true,reason:'已检查，当前没有可领取的新增奖励'});
          } catch (error) { report({ label, ...taskFailure(error) }); }
        }
        if(enabled('festivalSign')||enabled('festivalFreeGift'))try{await observed(['festivalSign','festivalFreeGift'],()=>claimLinkageFree(client,config,{player,enabled,ledger:usageLedger,report:extraReport}));}catch(error){phaseFailure('tasks','酆都免费奖励',error);}
        if(enabled('heroAdRecruit')||enabled('antiqueAdRecruit'))try{await observed(['heroAdRecruit','antiqueAdRecruit'],()=>recruitWithSkipAds(client,config,{...adChannel,player,getSettings,enabled:rewardActive,ledger:usageLedger,report:extraReport,scheduler:rewards}));}catch(error){phaseFailure('tasks','免广告招募',error);}
      }
      if (isEnabled && getSettings()?.heroTickets?.enabled) {
        try {
          await runHeroTicketRecruit(client, protocol, { config, player, getSettings, ledger:usageLedger,
            enabled:() => !stop.aborted && client.connected && getSettings()?.heroTickets?.enabled === true,
            report(entry) {
              summary.tasks.results.push(entry);
              if (!entry.skipped) summary.tasks.planned++;
              if (entry.ok) rewards?.clear('heroRecruitRewards');
              logReward(entry,'英雄招募');
            },
          });
        } catch (error) { phaseFailure('tasks','英雄券招募',error); }
      }
      if (isEnabled && enabled('heroRecruitRewards')) {
        await serviceHeroRecruitRewards(client, config, { player, enabled, scheduler: rewards, report(entry) {
          summary.tasks.results.push(entry);
          if (!entry.skipped) summary.tasks.planned++;
          logReward({...entry,taskKey:'heroRecruitRewards'}, '英雄招募');
        } });
      }
      const drawAntiqueTickets = async () => {
        if (!isEnabled || !getSettings()?.antiqueTickets?.enabled) return;
        try { await runAntiqueTicketRecruit(client, config, { player, getSettings, ledger: usageLedger, enabled: () => !stop.aborted && client.connected && getSettings()?.antiqueTickets?.enabled === true, report: entry => logReward({...entry,taskKey:'antiqueTickets.enabled'}, '藏品') }); } catch(error) { phaseFailure('tasks', '藏品券招募', error); }
      };
      // 目标档优先计入本轮正常免费招募，固定批次沿用原执行次序。
      const targetAntique = (getSettings()?.antiqueTickets?.targetTimes ?? 0) > 0;
      if (!targetAntique) await drawAntiqueTickets();
      if (isEnabled && groupEnabled('藏品')) {
        try {
          await observed(['freeAntiqueRecruit','antiqueRecruitRewards'],()=>serviceAntiqueRecruit(client, config, { player, enabled, scheduler: rewards, report(entry) {
            summary.tasks.results.push(entry);
            if (!entry.skipped) summary.tasks.planned++;
            if (!entry.skipped || antiqueWait.get(entry.key) !== entry.reason) logReward(entry, '藏品');
            else if (entry.key === 'antiqueRecruitRewards') rewards?.observe(entry.key, entry.reason);
            if (entry.skipped) antiqueWait.set(entry.key, entry.reason);
            else antiqueWait.delete(entry.key);
          } }));
        } catch (error) { phaseFailure('tasks', '藏品招募检查', error); }
      }
      if (targetAntique) await drawAntiqueTickets();
      for (const key of antiqueWait.keys()) if (!isEnabled(key)) antiqueWait.delete(key);
      if (isEnabled && enabled('fishEnhance')) {
        try {
          const reserve = getFishingGoldReserve();
          const entry = await upgradeFishingOnce(client, config, {
            playerLevel: player?.level, reserveGold: reserve,
            enabled: () => enabled('fishEnhance') && reserve === getFishingGoldReserve(),
            targetLevel: settings?.gather.targetLevel ?? Infinity,
            beforeAction: guard.before, afterAction: guard.after,
          });
          summary.tasks.results.push(entry);
          if (!entry.skipped) summary.tasks.planned++;
          if (!entry.skipped || entry.reason !== lastFishUpgradeWait) logReward({...entry,taskKey:'fishEnhance'}, '钓鱼');
          rewards?.observe('fishEnhance',entry.reason||entry.error||entry.label||'已检查',entry.ok?'ok':entry.skipped?'waiting':'error');rewards?.expect('fishEnhance',rewards.now()+Math.ceil(getEveryMs()/1000));
          lastFishUpgradeWait = entry.reason;
        } catch (error) { phaseFailure('tasks', '钓具养成', error); }
      } else lastFishUpgradeWait = undefined;
      if (isEnabled && enabled('autoFish')) {
        try {
          const bookMode = !!getSettings()?.gather.fishBook;
          const entry = await fishOnce(client, config, () => enabled('autoFish') && (!bookMode || getSettings()?.gather.fishBook), {fishBook:bookMode,onBookComplete:onFishBookComplete});
          summary.tasks.results.push(entry);
          if (!entry.skipped) summary.tasks.planned++;
          if (!entry.skipped || entry.reason !== lastFishWait) logReward({...entry,taskKey:'autoFish'}, '钓鱼');
          rewards?.observe('autoFish',entry.reason||entry.error||entry.label||'已检查',entry.ok?'ok':entry.skipped?'waiting':'error');rewards?.expect('autoFish',rewards.now()+Math.ceil(getEveryMs()/1000));
          lastFishWait = entry.reason;
        } catch (error) { phaseFailure('tasks', '自动钓鱼', error); }
      } else lastFishWait = undefined;
      for (const [key, label] of [['fishBook', '钓鱼图鉴'], ['newbieLogin', '新手七日登录']]) {
        if (!isEnabled || !enabled(key)) continue;
        try {
          await observed([key],()=>claimCollection(client, config, key, enabled, entry => {
            summary.tasks.planned++;
            summary.tasks.results.push(entry);
            logReward({...entry,taskKey:key}, key === 'newbieLogin' ? '活动' : '领奖');
          }, rewards));
        } catch (error) { phaseFailure('tasks', label, error); }
      }
      if (isEnabled && ['evilExpel', 'edict'].some(enabled)) {
        await observed(['evilExpel','edict'],()=>runLinkage(client, config, key=>key!=='compassReward'&&enabled(key), entry => {
          if (!entry.skipped) summary.tasks.planned++;
          summary.tasks.results.push(entry);
          logReward(entry, '活动');
        }, getSettings));
      }
      if (isEnabled && groupEnabled('船只')) {
        try {
          await observed(['autoDive','diveEnhance','autoSalvage','salvageEnhance'],()=>serviceBoats(client, config, enabled, entry => {
            if (!entry.skipped) summary.tasks.planned++;
            summary.tasks.results.push(entry);
            logReward(entry, '船只');
          }, { settings, beforeAction: guard.before, afterAction: guard.after }));
        } catch (error) { phaseFailure('tasks', '船只检查', error); }
      }
      if (isEnabled && ['weekPass', 'weekGift', 'weekTimes'].some(enabled)) {
        try {
          await observed(['weekPass','weekGift','weekTimes'],()=>claimWeekly(client, config, enabled, entry => {
            if (!entry.skipped) summary.tasks.planned++;
            summary.tasks.results.push(entry);
            logReward(entry, '周期活动');
          }, player?.level, rewards));
        } catch (error) { phaseFailure('tasks', '周活动检查', error); }
      }
      if (isEnabled && ['adSpeedUpProduce','adSpeedUpBuilding','adSpeedUpMuseum'].some(enabled)) {
        try { await claimAdSpeedUps(client,config,{...adChannel,player,ledger:usageLedger,getSettings,enabled:rewardActive,scheduler:rewards,
          report:entry=>{summary.world.results.push(entry);if(!entry.skipped)summary.world.planned++;stepLog('world')({...entry,title:entry.label,category:'权益广告'});}}); }
        catch(error){phaseFailure('world','广告加速',error);}
      }
      await checkDueFleets();
      await manualCheckpoint();
      let survey;
      const constructionCurrent = constructionScope();
      const factoryVersion = factorySchedule.version();
      const residentVersion = factorySchedule.residentVersion();
      if (groupEnabled('海面') || hasManualFactoryBatches()) {
        const usesOrders = allowWorld('finishOrder') || allowWorld('denyOrder');
        survey = await surveyWorld(client, protocol, { config, player, reuseRoundSnapshot:true,
          includeCargo: needsCargoDemand(settings) || redShipSupplyEnabled(settings) || (!!isEnabled && enabled('cargo') && (allowWorld('startProduce') || usesOrders)),
          includeWeekOrder: needsCargoDemand(settings) || usesOrders || allowWorld('startProduce') || allowWorld('weekFactory') || allowWorld('farm') || allowWorld('upgrade') })
          .catch(error => {
            if (!factorySchedule.active()) throw error;
            factorySchedule.failed();
            phaseFailure('world', '读取海面建筑状态', error);
            return null;
          });
      }
      if (survey) {
        await reconcileNativeTargets(client,survey);
        await verifyConstruction(survey,constructionCurrent);
        const extra = settings && ((allowWorld('startProduce') && (settings.factory.demandFirst || settings.factory.cooperateNative)) || settings.factory.speedUpSources.length > 0)
          ? await surveyBaseAutomation(client, protocol, config, player, settings, survey, { ledger: usageLedger, reuseRoundSnapshot:true }) : null;
        const plan = planWorld(survey, { config, enabled: allowWorld,
          blockedCollectionTypes: getBlockedCollectionTypes(),
          farmSpeedArchiveKeys: usageLedger?.keyRecords({ kinds:['farmSpeedRebased'] }),
          settings, usage: usage(), extraDemand: extra ? baseDemands(extra, config, settings) : [], factoryDemandKnown: extra?.demandKnown,
          allowSpeedUp: isEnabled ? enabled('speedUp') : allowSpeedUp,
          allowReroll: isEnabled ? enabled('denyOrder') : allowReroll,
          minOrderExp: settings ? settings.resident.minExp : isEnabled && enabled('denyOrder') ? null : 0,
        });
        for(const key of ['collect','finishUpgrade','build','buildSupply','upgrade','finishOrder','startProduce','weekFactory','farm','speedUp','denyOrder'])if(enabled(key)){
          const actions=plan.actions.filter(a=>worldTaskKey(a.kind)===key);
          rewards?.observe(key,actions.length?'本次计划 '+actions.length+' 项，执行结果见日志':'已读取基地状态，当前无符合设置的可执行动作');
          rewards?.expect(key,rewards.now()+Math.ceil(getEveryMs()/1000));
        }
        summary.world.planned += plan.actions.length;
        summary.world.population = survey.population + '/' + survey.maxPopulation;
        summary.world.notes = [...survey.notes, ...plan.notes];
        const nextWait = new Map();
        if (isEnabled && allowWorld('finishOrder')) {
          for (const decision of plan.orderDecisions) {
            if (decision.status !== 'reserved' && decision.status !== 'unknown') continue;
            const order = survey.orders.find(o => o.index === decision.index);
            const title = (order?.workerName || '未知居民') + '的订单 #' + decision.index;
            const message = title + ' · ' + decision.reason;
            nextWait.set(decision.index, message);
            if (residentWait.get(decision.index) !== message) stepLog('world')({ title, skipped: true, reason: decision.reason });
          }
        }
        residentWait = nextWait;
        if (isEnabled && enabled('upgrade') && plan.upgradeReasons.length) {
          const { upgradeReasons } = plan;
          const remaining = upgradeReasons.length - 3;
          const reason = upgradeReasons.slice(0, 3).join('；') + (remaining > 0 ? '；另有 ' + remaining + ' 项' : '');
          stepLog('world')({ taskKey:'upgrade',title:'建筑升级检查',reason,skipped:true });
        }
        if (isEnabled && enabled('antiqueFloaters')) {
          try {
            await collectAntiqueFloaters(client,config,{enabled:()=>enabled('antiqueFloaters'),ledger:usageLedger,report(entry){
              summary.world.results.push(entry);if(!entry.skipped)summary.world.planned++;stepLog('world')({...entry,title:entry.label});
            }});
          } catch(error){phaseFailure('world','海面藏品宝箱打捞',error);}
        }
        if (isEnabled && enabled('floaters')) {
          try {
            await observed(['floaters'],()=>collectFloaters(client, config, survey.floaters, enabled, entry => {
              summary.world.planned++;
              summary.world.results.push(entry);
              stepLog('world')({ ...entry,taskKey:'floaters', title: entry.label });
            }, { settings }));
          } catch (error) { phaseFailure('world', '漂浮物拾取', error); }
        }
        if (plan.actions.length || allowMutate && plan.factoryRefillState) {
          const result = await runWorldRound(client, protocol, plan, { ...harvestOptions,
            allowMutate, enabled: allowWorld, rejected: rejected.world, onStep: stepLog('world'),
          });
          summary.world.planned += result.followupCount;
          summary.world.results.push(...result.results);
        }
        if (allowWorld('finishOrder') && !survey.orderCheckError) factorySchedule.residentChecked(residentVersion);
        await continueManualFactories(summary,stepLog('world'),phaseFailure);
        const factoryTouched = summary.world.results.some(isFactoryResult);
        if (factorySchedule.active()) checkedFactory(survey.factories, factoryVersion, survey.factorySlots, summary.world.results);
        if (isEnabled && (allowWorld('startProduce') || enabled('upgrade') || enabled('weekFactory') || factoryTouched)) {
          try {
            const factoryVersion = factorySchedule.version();
            const operated = summary.world.results.some(entry => entry.step && !entry.skipped);
            const after = normalize(await readRoundSnapshot(client, 'OnWaterRequest', undefined, { fresh:operated || factoryTouched }));
            if (!Array.isArray(after?.building)) throw Error('海面建筑状态未同步');
            if (factorySchedule.active()) checkedFactory(after.building, factoryVersion, survey.factorySlots, summary.world.results);
            if (enabled('upgrade') || enabled('weekFactory')) {
              summary.world.upgrades = [];
              for (const entry of summary.world.results) {
                if (!['upgrade', 'weekFactory'].includes(entry.step?.kind)) continue;
                const id = entry.step.body.buildingId;
                const before = survey.buildings.find(b => b.buildingId === id);
                const current = after.building?.find(b => b.buildingId === id);
                const detail = !entry.ok ? entry.error : !current ? '未返回建筑状态' :
                  current.level > before.level ? '已升至 ' + current.level + ' 级' :
                  current.buildStartTime || current.buildFinishTime ? '已开工，当前 ' + before.level + ' 级' :
                  '服务器未确认升级，当前 ' + current.level + ' 级';
                const title = displayBuilding(config, before) + '：' + detail;
                summary.world.upgrades.push(title);
                if (entry.ok) stepLog('world')({ title, ok: true });
              }
            }
            if (allowWorld('startProduce')) {
              summary.world.factories = [];
              for (const b of survey.factories) {
                const factory = after.building?.find(row => row.buildingId === b.buildingId)?.factory;
                const before = b.factory.factoryQ?.length ?? 0;
                const count = factory ? factory.factoryQ?.length ?? 0 : null;
                const reasons = [];
                if (count !== survey.factorySlots) {
                  for (const entry of summary.world.results) {
                    if (!entry.ok && entry.step?.kind === 'startProduce' && entry.step.body.buildingId === b.buildingId)
                      reasons.push(entry.error);
                  }
                  if (plan.factoryReasons.has(b.buildingId)) reasons.push(plan.factoryReasons.get(b.buildingId));
                  const collected = summary.world.results.some(e => e.ok && e.step?.kind === 'gainFactory' && e.step.body.buildingId === b.buildingId);
                  const finished = f => (f?.finishedProducts ?? []).reduce((n, item) => n + Number(item.num), 0);
                  const newlyFinished = finished(factory) - (collected ? 0 : finished(b.factory));
                  if (newlyFinished > 0) reasons.push('核对时已有 ' + newlyFinished + ' 件在本轮完工，腾出了生产格');
                  if (!reasons.length) reasons.push(factory ? '排产后队列数量与计划不一致，下轮重新核对' : '服务端未返回工厂状态');
                }
                const queue = count === null ? '未能核对生产格' : count === survey.factorySlots
                  ? '已排满 ' + count + ' 个生产格'
                  : '正在生产 ' + count + ' 格，空闲 ' + Math.max(0, survey.factorySlots - count) + ' 格';
                const title = displayBuilding(config, b) + '：' + queue + (reasons.length ? '。' + [...new Set(reasons)].join('；') : '');
                summary.world.factories.push(title);
                if (count !== before || count !== survey.factorySlots) stepLog('world')({ title,taskKey:'startProduce',skipped:true,reason:title });
              }
            }
          } catch (error) {
            if (factorySchedule.active()) factorySchedule.failed();
            phaseFailure('world', '核对海面建筑状态', error);
          }
        }
        const cargoLevel = config?.tables?.CargoUnlockCfg?.data?.[0]?.playerLevel ?? 9;
        if (isEnabled && enabled('cargo') && taskAvailable('world', 'cargo', '贸易港', cargoLevel)) {
          const observeCargo = entry => stepLog('world')({ taskKey:'cargo', title:'贸易港', ...entry });
          if (!positive(player?.level)) observeCargo({ skipped:true, reason:'角色等级尚未同步' });
          else try {
            let reported = false;
            await serviceCargo(client, config, { enabled: () => enabled('cargo'), getSettings, ledger: usageLedger, player,
              beforeAction: guard.before, afterAction: guard.after, log(title, details) {
                reported = true;
                const entry = { title, taskKey:'cargo', ok:!details?.skipped, ...details };
                if (!entry.skipped) summary.world.planned++;
                summary.world.results.push(entry);
                observeCargo(entry);
              } });
            if (!reported && enabled('cargo')) observeCargo({ skipped:true, reason:'已检查，暂无可交付或领取的货物' });
          } catch (error) { phaseFailure('world', '贸易港', error); }
        }
      }
      await checkDueFleets();
      await manualCheckpoint();
      const latest = getSettings();
      if (latest && (hasExtraWork(latest) || (latest.loop.dailies && latest.gold.enabled))) {
        try {
          const survey = await surveyWorld(client, protocol, { config, player, includeWeekOrder:false, reuseRoundSnapshot:true });
          const extra = await surveyBaseAutomation(client, protocol, config, player, latest, survey, { ledger:usageLedger, reuseRoundSnapshot:true });
          const plan = planBaseAutomation(extra, config, latest, usage(), { ledger: usageLedger });
          for (const reason of plan.moduleNotes?.gather ?? []) {
            const entry = { taskKey: 'gather.keyOpen', label: '钥匙开箱', skipped: true, reason };
            stepLog('world')(entry);
          }
          for (const [key, text] of basePlanStatus(plan, latest)) {
            rewards?.observe(key, text);
            rewards?.expect(key, rewards.now() + Math.ceil(getEveryMs() / 1000));
          }
          const results = await runBaseAutomation(client, protocol, config, plan, { getSettings, ledger: usageLedger, player,
            enabled: () => !stop.aborted && client.connected, onStep: stepLog('world') });
          summary.world.planned += plan.actions.filter(action => !action.reconcileOnly).length;
          summary.world.results.push(...results);
          summary.world.notes = [...(summary.world.notes ?? []), ...plan.notes];
        } catch (error) { phaseFailure('world', '基地设置执行', error); }
      }
      await manualCheckpoint();
      if (getSettings()?.loop.heroes && getSettings().heroes.enabled && !stop.aborted) {
        try {
          const list = normalize(await readRoundSnapshot(client, 'AllHeroRequest'));
          const bag = normalize(await readRoundSnapshot(client, 'AllItemRequest'));
          const inventory = new Map((bag.items ?? []).map(item => [item.itemId, Number(item.num)]));
          rewards?.observe('loop.heroes','已读取英雄与库存，检查养成条件');rewards?.expect('loop.heroes',rewards.now()+Math.ceil(getEveryMs()/1000));
          const plan = planHeroes({ config, heroes: list.heroes ?? [], itemNum: id => inventory.get(id) ?? 0, playerLevel: player?.level ?? 1, settings: getSettings() });
          const results = await runHeroPlan(client, protocol, plan, { allowMutate, getSettings, beforeAction: guard.before, afterAction: guard.after,
            enabled: () => !stop.aborted && client.connected && getSettings()?.loop.heroes,
            onStep: entry => stepLog('tasks')({ ...entry, category: '英雄', title: `${entry.step.heroId} ${entry.step.kind === 'level' ? '升级' : entry.step.kind === 'star' ? '升星' : '技能升级'}` }) });
          summary.tasks.planned += results.length;
          summary.tasks.results.push(...results);
        } catch (error) { phaseFailure('tasks', '自动英雄养成', error); }
      }
      await manualCheckpoint();
      await checkForge();
      await checkAntique();
      await checkDispatch();
    }));
    if (stop.aborted) break;

    history.push(summary);
    if (!Number.isFinite(total) && history.length > 50) history.shift();
    onRound?.(summary);
    if (round < total && !stop.aborted) {
      try {
        const signal = typeof stop.addEventListener === 'function' ? stop : undefined;
        const finishedAt = Date.now();
        const nextRound = () => finishedAt + getEveryMs();
        let upgradeAt = Date.now() + 30_000;
        let earliestMerchant = Date.now() + 10000;
        const merchantThrottleAt = () => merchant.continuationAt
          ? Math.min(earliestMerchant, merchant.continuationAt * 1000 - (client.serverClockOffsetMs || 0))
          : earliestMerchant;
        while (isEnabled && !stop.aborted && Date.now() < nextRound()) {
          const afkAt = enabled('afk') ? (afkDeadline ?? Date.now() + 60_000) : Infinity;
          const factoryAt = factorySchedule.nextAt();
          const bossLocked = Boolean(readWorldBossAutoBatch(usageLedger));
          const fleetNext = bossLocked ? Infinity : fleetNextAt();
          const forgeNext = forgeEnabled(getSettings()) ? forgeAt : Infinity;
          const antiqueNext = antiqueEnabled(getSettings()) ? antiqueAt : Infinity;
          const radarNext = !bossLocked && getSettings()?.radar.enabled ? checkAt('联盟情报', radarAt) : Infinity;
          const shipNext = shipActive() ? checkAt('guildShip.enabled', shipCheckAt) : Infinity;
          const maintenanceNext=!bossLocked&&fleetMaintenanceEnabled(getSettings(),serverSeconds())?maintenanceAt:Infinity;
          const merchantAt = merchantMonitoring()
            ? checkAt('merchantTrade', Math.max(merchantThrottleAt(), merchant.nextCheckAt * 1000 - (client.serverClockOffsetMs || 0))) : Infinity;
          const mineAt = bossLocked ? Infinity : mineNextAt();
          const homeAt = homelandAt();
          const wakeAt = Math.min(activitySchedule.nextAt(), shipNext, merchantAt, homeAt, maintenanceNext,radarNext,afkAt, factoryAt,
            factorySchedule.residentNextAt(), enabled('upgrade') ? upgradeAt : Infinity, fleetNext, forgeNext, antiqueNext, mineAt, mutualNextAt(), shopNextAt(), bossNextAt());
          const deadline = nextRound();
          if (wakeAt >= deadline && !shipActive() && !merchantMonitoring() && !factorySchedule.active() && !Number.isFinite(mineAt)
            && !Number.isFinite(homeAt) && !residentOrdersEnabled()) break;
          await waitWithFollow(Math.max(0, Math.min(deadline, wakeAt) - Date.now()), signal);
          if (stop.aborted || Date.now() >= nextRound() || activitySchedule.due()) break;
          if (factorySchedule.residentNextAt() <= Date.now()) await schedule(checkResidentOrders);
          if (mutualNextAt() <= Date.now()) await schedule(() => checkGuildMutual(true));
          if (shopNextAt() <= Date.now()) await schedule(checkShopSweeps);
          if (shipNext <= Date.now()) await schedule(checkGuildShip);
          if (homelandAt() <= Date.now()) await schedule(checkHomeland);
          if (merchantMonitoring() && merchant.due() && Date.now() >= merchantThrottleAt()) {
            earliestMerchant = Date.now() + 10000;
            await schedule(async () => {
              if (!merchantMonitoring() || !rewardActive('merchantTrade')) return;
              merchant.defer(rewards.now() + merchantMonitorSeconds(getSettings()));
              const report = entry => logReward({ ...entry, taskKey: 'merchantTrade' }, '活动');
              try {
                await merchantActivity(client, config, { player, key: 'merchantTrade', label: '海商王', ledger: usageLedger,
                  settings: getSettings, everyMs: getEveryMs(), enabled: () => rewardActive('merchantTrade'), report });
              } catch (error) { report({ label: '海商王商情检查', ...taskFailure(error) }); }
            });
          }
          const dispatchAt = readWorldBossAutoBatch(usageLedger) ? bossNextAt()
            : Math.min(maintenanceNext,fleetMaintenanceEnabled(getSettings(),serverSeconds())?maintenanceAt:Infinity,radarNext,fleetNextAt(),mineNextAt(),bossNextAt());
          if(dispatchAt<=Date.now())await schedule(checkDispatch);
          if (forgeNext <= Date.now() && forgeEnabled(getSettings())) await schedule(checkForge);
          if (antiqueNext <= Date.now() && antiqueEnabled(getSettings())) await schedule(checkAntique);

          if (afkAt <= Date.now() && enabled('afk')) {
            afkDeadline = undefined;
            await schedule(async () => {
              if (!enabled('afk')) return;
              const result = await claimRewards(client, protocol, config, logReward, key => key === 'afk' && enabled(key), rememberDeadline, rewards, player, { getSettings });
              if (enabled('afkAd') && result.some(row => row.ok && row.label.includes('领取本段收益'))) {
                try { await claimAfkAd(client,config,{...adChannel,player,ledger:usageLedger,getSettings,enabled:rewardActive,scheduler:rewards,
                  report:entry=>logReward(entry,'权益广告')}); }
                catch (error) { phaseFailure('tasks','挂机广告收益',error); }
              }
            });
            if (!afkDeadline || afkDeadline <= Date.now()) afkDeadline = Date.now() + 60_000;
          }
          const checkUpgrade = enabled('upgrade') && upgradeAt <= Date.now();
          if ((factorySchedule.nextAt() <= Date.now() || checkUpgrade) && Date.now() < nextRound()) {
            await schedule(async () => {
              if (!factorySchedule.active() && !checkUpgrade) return;
              try {
                const beforeVersion = factorySchedule.version();
                const constructionCurrent = constructionScope();
                const holdForOrders = enabled('startProduce') || enabled('finishOrder') || checkUpgrade;
                const survey = await surveyWorld(client, protocol, { config, player, reuseRoundSnapshot:true, includeWeekOrder: holdForOrders || needsCargoDemand(getSettings()),
                  includeCargo: (enabled('cargo') && holdForOrders) || needsCargoDemand(getSettings()) ||
                    redShipSupplyEnabled(getSettings()) });
                const orderRead = !survey.notes.some(note => note.startsWith('本轮未能读取周订单'));
                const allow = kind => {
                  if (kind === 'gainFactory') return enabled('collect');
                  if (kind === 'finishUpgrade') return checkUpgrade && enabled('finishUpgrade');
                  if (kind === 'upgrade') return checkUpgrade && enabled('upgrade') && orderRead;
                  if (kind === 'buildSupply') return enabled('buildSupply') && enabled('startProduce') && orderRead;
                  return kind === 'startProduce' && enabled('startProduce') && orderRead;
                };
                const settings = getSettings();
                await reconcileNativeTargets(client,survey);
                await verifyConstruction(survey,constructionCurrent);
                const extra = (settings?.factory.demandFirst || settings?.factory.cooperateNative) && allow('startProduce')
                  ? await surveyBaseAutomation(client, protocol, config, player, settings, survey, { ledger:usageLedger, reuseRoundSnapshot:true }) : null;
                const plan = planWorld(survey, { config, enabled: allow, settings, blockedCollectionTypes: getBlockedCollectionTypes(), usage: usage(),
                  extraDemand: extra ? baseDemands(extra, config, settings) : [], factoryDemandKnown: extra?.demandKnown });
                const freshGuard = createActionGuard(client, getSettings, usageLedger, { player, enabled: () => !stop.aborted && client.connected });
                const result = await runWorldRound(client, protocol, plan, { ...harvestOptions, allowMutate, enabled: allow, onStep: stepLog('world'),
                  beforeStep: freshGuard.before, afterStep: freshGuard.after, cancelStep: freshGuard.cancel });
                summary.world.planned += result.results.length;
                summary.world.results.push(...result.results);
                await continueManualFactories(summary,stepLog('world'),phaseFailure);
                const reread = result.results.some(entry => entry.step && !entry.skipped);
                const version = reread ? factorySchedule.version() : beforeVersion;
                const state = reread ? normalize(await client.request('OnWaterRequest', {})).building : survey.factories;
                if (!Array.isArray(state)) throw Error('工厂状态未同步');
                checkedFactory(state, version, survey.factorySlots, result.results);
                if (!stop.aborted && result.results.some(entry => isFactoryResult(entry) && entry.ok && !entry.skipped &&
                    !entry.sent && (!entry.status || entry.status === 'confirmed'))) onWorldUpdated?.();
              } catch (error) {
                if (stop.aborted) return;
                factorySchedule.failed();
                phaseFailure('world', '定时收货与补产', error);
              }
            });
            if (checkUpgrade) upgradeAt = Date.now() + 30_000;
          }
        }
        while(!stop.aborted&&Date.now()<nextRound()&&!activitySchedule.due()){
          const changed=await waitWithFollow(Math.max(0,Math.min(nextRound(),activitySchedule.nextAt(),mutualNextAt(),shopNextAt(),bossNextAt(),cityFollowWakeAt())-Date.now()),signal);
          if(stop.aborted||activitySchedule.due()||Date.now()>=nextRound())break;
          if (mutualNextAt() <= Date.now()) await schedule(() => checkGuildMutual(true));
          else if (shopNextAt() <= Date.now()) await schedule(checkShopSweeps);
          else if(bossNextAt()<=Date.now()||cityFollowWakeAt()<=Date.now()||changed&&!readWorldBossAutoBatch(usageLedger))await schedule(checkDispatch);
          else if(!changed)break;
        }
      }
      catch (error) { if (!stop.aborted) throw error; }
    }
  }
  }finally{fleetScans.dispose();client.off?.('fleetScanSettingsChanged', fleetSettingsChanged);client.off?.('pong', fleetClockChanged);
  if(client.connected&&readWorldBossAutoBatch(usageLedger))try{
    await schedule(()=>recoverWorldBossAutoBatch(client,player,usageLedger,{enabled:()=>client.connected,
      report:entry=>onStep?.({...entry,phase:'world',taskKey:'worldBoss'})}));
  }catch(error){onStep?.({label:'世界Boss连战原阵容待恢复',taskKey:'worldBoss',ok:false,error:error.message});}
  if(allowMutate&&usageLedger&&getSettings()?.ultra?.restoreFormation&&client.connected)try{for(let i=0;i<50;i++){const result=await schedule(()=>serviceUltra(client,config,{player,getSettings,ledger:usageLedger,enabled:()=>client.connected,forceRestore:true,report:entry=>onStep?.({...entry,category:'极限试炼阵容恢复'})}));if(result?.done||!result?.progress)break;}}catch(error){onStep?.({label:'极限试炼阵容恢复',category:'极限试炼',ok:false,error:error.message});}
  if(allowMutate&&usageLedger&&getSettings()?.appoint?.restore&&client.connected)try{for(let i=0;i<50;i++){const result=await schedule(()=>serviceActivityAppointments(client,config,{player,getSettings,ledger:usageLedger,enabled:()=>client.connected,forceRestore:true,report:entry=>onStep?.({...entry,category:'活动委任恢复'})}));if(result?.done||!result?.progress)break;}}catch(error){onStep?.({label:'活动委任恢复',category:'活动委任',ok:false,error:error.message});}
  cancelCatcherPhysics(client);endAdRound(client);unsubscribeFollow();unsubscribeCityFollow();unsubscribeMaintenance();unsubscribeCitySpeed();unsubscribeMerchant();unsubscribeMine();client.off?.('chipMineSettingsChanged', mineSettingsChanged);client.off?.('loopIntervalChanged', intervalChanged);client.off?.('guildMutualSettingsChanged', intervalChanged);client.off?.('message', shipPush);client.off?.('activitySettingsChanged', shipSettingsChanged);factorySchedule.dispose();activitySchedule.dispose();watchFleetMaintenance(client).hold([]);followWake=null;}

  return { history, rejected };
}

export function formatLoopStep(entry) {
  const category = entry.category ?? ({ tasks: '任务', dailies: '日常', world: '海面' })[entry.phase] ?? '挂机';
  const title = entry.step?.label || entry.title || entry.label;
  const action = [title, entry.note && entry.note !== title ? entry.note : null].filter(Boolean).join(' · ') || '检查任务';
  const message = category + ' · ' + action;
  if (entry.journal && entry.reason) return message + ' · ' + entry.reason;
  if (entry.inProgress && entry.reason) return message+' · '+entry.reason;
  if (entry.status==='pending' && entry.skipped && entry.reason) return message+' · '+entry.reason;
  if (entry.status==='pending'||entry.status==='unknown') return message+'等待确认：'+(entry.reason||'保留记录，不重复提交');
  if (entry.skipped) {
    const reason = entry.reason || entry.error;
    if(reason===title)return category+' · '+reason+'（等待）';
    return message + '已跳过' + (reason ? '：' + reason : '');
  }
  if (entry.ok === false) return message + '失败：' + (entry.error || '未返回原因');
  if(entry.status==='confirmed')return message+'（已确认）';
  if ('sent' in entry) return message + '（已发送）';
  return message;
}

export function formatLoopRound(summary, results = [...summary.tasks.results, ...summary.dailies.results, ...summary.world.results]) {
  const skipped = results.filter(entry => entry.skipped).length;
  const failed = results.filter(entry => !entry.skipped && entry.ok === false && !['unknown','pending'].includes(entry.status)).length;
  const sent = results.filter(entry => !entry.skipped && entry.ok && 'sent' in entry).length;
  const done = results.filter(entry => !entry.skipped && entry.ok && !('sent' in entry)).length;
  const pending=results.filter(entry=>['pending','unknown'].includes(entry.status)).length;
  const counts = [];
  if(pending)counts.push('待确认 '+pending+' 项');
  if (done) counts.push('完成 ' + done + ' 项');
  if (sent) counts.push('已发送 ' + sent + ' 项');
  if (skipped) counts.push('跳过 ' + skipped + ' 项');
  if (failed) counts.push('失败 ' + failed + ' 项');
  return '挂机第 ' + summary.round + ' 轮结束 · ' + (counts.join('，') || '本轮没有可执行的操作')
    + (summary.world.population ? ' · 人口 ' + summary.world.population : '');
}
