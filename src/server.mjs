import { once } from 'node:events';
import { limitOrUnlimited } from './configured-limits.mjs';
import { setTimeout as waitBeforeVerificationFrame } from 'node:timers/promises';
import {catcherPlayStatus} from './catcher-play.mjs';
import { factoryPendingReason, petFeedPendingReason } from './factory-recovery.mjs';
import { createSystemAuth } from './system-auth.mjs';
import { createAccountResources, consoleRequestSource, manualSlotScope, MANUAL_REFRESH_HEADER, resourceSource, withResourceSource } from './account-resource-limits.mjs';
import { AuthError } from './system-auth-store.mjs';
import { createAccountOwnership, exactRoleIdentity, GUEST_OWNER } from './account-ownership.mjs';
import {restoreHeroBadgeGoldReservations} from './hero-badge-growth.mjs';
import { readGuildShipPreview, guildShipPreviewRevision, guildShipFreeStock, redShipSupplyEnabled } from './guild-ship.mjs';
import {readWeekMerchant} from './week-merchant-auto.mjs';
import {currentBaseMaterialSpends} from './order-material-check.mjs';
import {readHeroRaidAuto} from './hero-raid-auto.mjs';
import {readWelfareExtras} from './welfare-extras.mjs';
import {rememberGrowthPacks} from './growth-free-packs.mjs';
import { readMerchantCargo, readMerchantHistory, readMerchantPreview } from './merchant-activity.mjs';
import { readMerchantTrades } from './merchant-journal.mjs';
import { buildActivityDirectory, merchantActivityWindow, watchGuildShipActivity } from './activity-directory.mjs';
import {readCatcherPlan} from './catcher-auto.mjs';
import {readBlindBoxPlan} from './blind-box.mjs';
import {readUltraPlan,readUltraResultRecords} from './ultra-auto.mjs';
import {readSnapPlan,snapBoardView,serviceSnap} from './snap-auto.mjs';
import {activityAppointmentOptions,appointmentActivityPlan} from './appointment-activity.mjs';
import {runHeroTicketRecruit} from './hero-ticket-recruit.mjs';
import {runAntiqueTicketRecruit} from './antique-ticket-recruit.mjs';
import {expeditionAdvanceBlocker,readExpedition} from './expedition-auto.mjs';
import { expeditionWorkbenchDraft, expeditionWorkbenchStatus, readExpeditionWorkbench, startExpeditionWorkbench } from './expedition-workbench.mjs';
import {readChipMine,readLimitedBoss,serviceWorldExtra,wakeChipMineCheck} from './world-extras.mjs';
import { capMinePreview } from './chip-mine-combat.mjs';
import { forecastChipMine } from './chip-mine-forecast.mjs';
import { readChipMineChoices, readChipMineOverview } from './chip-mine-overview.mjs';
import {readHeroExtraGrowth} from './hero-extra-growth.mjs';
import { changeHeroGear, readHeroDetails, readOwnedHeroOptions, upgradeHeroDetail } from './hero-details.mjs';
import { gearOperation, gearRole, readGearWarehouse, readPetRerolls, runGearAutomation } from './gear-warehouse.mjs';
import { changePetRoomOccupant, petRoomChangeRequest, readPetRoomChoices } from './pet-room-assignment.mjs';
import { createGameChat } from './chat.mjs';
import {readPetRoomTargets} from './pet-room-targets.mjs';
import { executeHomeland, readHomeland } from './homeland.mjs';
import {readTrialTargetRecords,readTrialTargets} from './trial-targets.mjs';
import {readLeagueBattles, readPendingLeagueFights} from './league-battles.mjs';
import { moveLeagueTeam, readLeagueTeamEditor, readLeagueTeamOrder, recoverLeagueOrder, saveLeagueTeamFormation } from './league-order.mjs';
import {readGuildRecruit,readGuildFort} from './guild-contributions.mjs';
import { createReconnectController, pendingKickRecovery } from './reconnect.mjs';
import {checkFleetSettlement,fleetRecoveryNeeded,invalidateFleetReports} from './fleet-settlement.mjs';
import { recoverPirateHunts } from './pirate-recovery.mjs';
import {readGuildTech,planGuildTech,upgradeGuildTech} from './guild-tech.mjs';
import {availableResourceFields,changeResourceFields,readFieldFuelQuote,readResourceFieldCities,readResourceFieldUpgrade,resourceFieldGroups,resourceFieldRows,resourceFieldTotals,resourceFieldUpgradeEnabled,runResourceFieldUpgrade,runResourceFieldUpgradePlan} from './resource-fields.mjs';
import {readBuildingSpeedUp,speedUpBuilding} from './building-speed-up.mjs';
import { readBuildingActions, executeBuildingAction } from './manual-building.mjs';
import { readProductionSpeedUp, speedUpProduction } from './production-speed-up.mjs';
import { readManualFactoryProducts, saveManualFactoryBatch, serviceManualFactoryBatches, startManualFactoryProduct } from './manual-factory-production.mjs';
import { readNativeModuleWork, readNativeWork, setNativeModuleWork, setNativeWork } from './native-work.mjs';
import { readMonthCards } from './month-card.mjs';
import { updateSelectedPlayerLabels } from './player-label-history.mjs';
import { factoryDayPlan } from './production-day.mjs';
import {createInventoryReservations} from './inventory-reservations.mjs';
import { ACTIVITY_DIRECTORY_CONTROLS, limitedActivityControlClosed } from './activity-automation.mjs';
import {APPOINTMENT_PRIORITIES} from './appointment-priorities.mjs';
import {watchProductionTimings} from './production-timing.mjs';
import {readProductionBonusAudit} from './production-bonus-audit.mjs';
import {activityRankCatalog,readActivityRanking} from './activity-rankings.mjs';
import {readActivityStatistics} from './activity-statistics.mjs';
import {readWeekChipPlan, executeWeekChipPlan} from './week-chip.mjs';
import { activityHistory, rememberActivityWindows } from './activity-history.mjs';
import { compareVersions, createResourceUpdateController, readResourceRelease, syncResources } from './resource-updater.mjs';
import { installWechatPackage, installedWechatPackage, WECHAT_MAIN_FILE, WECHAT_PROTOCOL_FILE,
  WECHAT_UPLOAD_FILE_LIMIT, WECHAT_UPLOAD_LIMIT } from './wechat-package-store.mjs';
import { giftCodeCandidates, giftCodeStatus, giftCodeSummary, pendingGiftCodeJob, previewGiftCodeBatch, startGiftCodeBatch } from './gift-codes.mjs';
import { createGiftCodeAutomation } from './gift-code-automation.mjs';
import { createGiftCodeLibrary } from './gift-code-library.mjs';
import { readSeasonPreview } from './season-preview.mjs';
import { planSeasonRewards } from './season-rewards.mjs';
import { readSeasonTeam, runSeasonTeamOperation, seasonTeamOperation } from './season-teams.mjs';
import {adRecruitCounts, merchantOverview, runtimeProgress} from './runtime-progress.mjs';
import {watchTreasureTravel} from './treasure-follow.mjs';
import {watchFleetMaintenance,fleetMaintenanceEnabled} from './fleet-maintenance.mjs';
import {readPirateSweepRecords,readPirateSweeps} from './pirate-sweeps.mjs';
import {readWorldTarget} from './world-target.mjs';
import {runWorldCityAction} from './world-city-actions.mjs';
import { readWorldBoss, readWorldBossReturn, runWorldBoss, worldBossFirstBattleRule, worldBossQuote } from './world-boss.mjs';
import { readWorldBossReportList, readWorldBossReportDetail, worldBossReportRequests } from './world-boss-reports.mjs';
import { recoverWorldBossLineups } from './world-boss-lineups.mjs';
import { recoverWorldBossAutoBatch, worldBossAutoBatchView } from './world-boss-auto-batch.mjs';
import { bindWorldBossFleetLock, readWorldBossAutoBatch } from './world-boss-fleet-lock.mjs';
import { readWeekCalendar, claimReportRewards, rewardData } from './missing-rewards.mjs';
import { readWorldOverviewDisplay, invalidateWorldOverviewDisplay } from './world-overview.mjs';
import { worldGuildChoices, worldGuildShortIndex } from './world-guild-names.mjs';
import { readAllianceRadar } from './alliance-radar.mjs';
import { readRadarBatchEntitlement } from './radar-rewards.mjs';
import { planRadarPreview, pendingPetrol } from './dispatch-preview.mjs';
import { inspectHunt } from './pirates.mjs';
import { selectPirateAdvance, runSinglePirateHunt, readSinglePirateHunt } from './pirate-advance.mjs';
import { fleetRecordReason, readFleetPlanRecords, dispatchReservationReason, reserveDispatch, fleetDispatchView, dispatchOrder, dispatchLabels } from './fleet-availability.mjs';
import { watchFreeRewardClock } from './extra-free-rewards.mjs';
import { createPirateAdvanceTask } from './pirate-advance.mjs';
import { worldTimeWindow } from './world-strategy.mjs';
import { clock, moduleUnlockLevel, positive } from './activity-actions.mjs';
import { activityIdleModules, automationControlView, setAutomationControl } from './automation-controls.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { iconThumb } from './art-thumbs.mjs';
import { GameClient, measureGameRequests } from './client.mjs';
import { challengeTrial, trialProgress, createTrialTask, rememberTrialStage, trialStageSummary } from './trials.mjs';
import { heroRaidRows, heroRaidDefinition, heroRaidStages, challengeHeroRaidOnce, createHeroRaidTask,
  rememberHeroRaidPush, restoreHeroRaidProgress } from './hero-raid.mjs';
import { createTraceLog, formatTraceMessage, redactLog, redactText } from './trace-log.mjs';
import { saveProtocolDiagnostic } from './protocol-diagnostics.mjs';
import { syncProductionAfterHandoff } from './factory-recovery.mjs';
import { createDailyResourceStats } from './daily-resource-stats.mjs';
import { resolveLogFeature } from './log-features.mjs';
import { readTrialSweeps, readTrialSweepPreview, executeTrialSweep, readTrialSweepRecords } from './trial-sweeps.mjs';
import { readHeroEquipment, equipHeroEmptySlots, enhanceHeroEquipment } from './hero-equipment.mjs';
import { readGuild, readGuildMembers, readMyGuildAidView, claimGuildWelfare, cancelMyGuildAid } from './guild.mjs';
import { createGuildRosterCache } from './guild-roster-cache.mjs';
import { readWorldPlayerChoices } from './world-map-participants.mjs';
import { guildShipSnapshot, boardGuildShipCabin } from './guild-ship.mjs';
import { snowballView, planSnowballStep, describeSnowballAction, applySnowballAction, startSnowballSession, claimSnowballRewards, runSnowballSolve } from './snowball.mjs';
import { createGuildMutualTask, guildAidSeason, configuredSingleGuildMutual, readMutualOptions,
  guildMutualTotals, readGuildAidCounter, manualGuildAidClaim, hasPending } from './guild-mutual.mjs';
import { guildMutualAutomaticStatus, readAutomaticGuildMutualPreview, singleMutualSettingsChanged, stopActiveGuildMutual } from './guild-mutual-schedule.mjs';
import { manualGuildAid } from './guild-aid-manual.mjs';
import { readGuildMutualHistory, saveGuildMutualHistory, readGuildMutualResult, saveGuildMutualResult } from './guild-mutual-history.mjs';
import { readFleetFormations, initializeFleetFormation, readFleetFormationEditor, saveFleetFormation } from './fleet-formation.mjs';
import { loadProtocol } from './proto.mjs';
import { PAGE,CHAT_ASSET } from './page.mjs';
import { configuredMaterialRecipes, productionPreviewFingerprint, productionPreviewValidUntil, readProductionLedger, readStableProductionSnapshot, residentProductionDetail } from './production-snapshot.mjs';
import { liveViewResponse, readLiveViewSnapshot } from './live-view.mjs';
import { createSettingsHistory } from './settings-history.mjs';
import { fleetScanView } from './fleet-scan-schedule.mjs';
import { listWorlds, describeRole, describeWorld } from './worlds.mjs';
import { collectState, summarize, formatState, ENTRY_QUERIES } from './game.mjs';
import { claimRewards } from './claim-rewards.mjs';
import { afkClaimAt } from './afk-progression.mjs';
import { museumDropPreview } from './museum-planning.mjs';
import { fishView, newbieView } from './collections.mjs';
import { normalize } from './worlds.mjs';
import { pirateTracker } from './pirates.mjs';
import { activityView, manualWeekAvailability, runWeekOrder } from './activities.mjs';
import { displayMaterial, getConfig, resourceVersionView } from './config.mjs';
import { planHeroes, runHeroPlan, formatHeroPlan } from './heroes.mjs';
import { appointments } from './appointments.mjs';
import { ARENA_REWARD_LIMIT, surveyDailies, runDailies, formatSurvey } from './dailies.mjs';
import { arenaTopBonusPlan } from './arena-top-bonus.mjs';
import { dailySingleState, addDailyOptions, runDailySingle } from './daily-single.mjs';
import { surveyTasks, runTasks, formatTaskPlan, selectTaskSettings, nextOrderTier } from './tasks.mjs';
import { makeTypeResolver, weekFactoryInfo, surveyWorld, surveyInventory, inventoryStockRows, planWorld, runWorldRound, planManualResidentOrder, submitResidentOrder, rerollResidentOrder, watchResidentRefreshes, formatWorldPlan, formatFieldReport, loadMapAsset, SPEED_UP_ITEM } from './world.mjs';
import { runLoop, formatLoopRound, formatLoopStep } from './loop.mjs';
import { describeLogError } from './log-errors.mjs';
import { classifyLog, isRoutineJournalRecord, LOG_CATEGORIES, LOG_GROUPS, LOG_SECTIONS, shouldJournalStep } from './log-categories.mjs';
import { manualPriorityPaths, operationLabels } from './operation-labels.mjs';
import { automationTasks, defaultFishingGoldReserve, taskSettings, worldTaskKey, dailyTaskKey } from './automation.mjs';
import { rewardSchedule } from './reward-schedule.mjs';
import { rememberTournament } from './side-rewards.mjs';
import { adRecruitConfirmation, cancelAdWaits, readRoleAdPrivilege } from './ad-shop.mjs';
import { readShopCatalog } from './shop-catalog.mjs';
import { executeShopTrade, hasScheduledShopSweep, planDiscountShop, planShopSweep, readShopTradingView, reconcileShopTrades } from './shop-trades.mjs';
import { createManualShopQueue as createManualPriorityQueue } from './manual-shop-queue.mjs';
import { shopCatalog } from './shop-types.mjs';
import { beijingDay, leagueFightLimitText, loadRecoverableAutomationSettings, saveAutomationSettings, settingsFile, validateSettings, settingsCatalog, settingsFromNative, newAccountSettings, nativeTaskValues, applyNativeTask, hasExtraWork, createUsageLedger, exportAutomationSettings, importAutomationSettings, SettingsError, settingsUiRules, DEMAND_SOURCES, DEFAULT_SETTINGS, readAutomationSettingsForCopy, planCopiedAutomationSettings, settingsCopyPaths, saveCopiedAutomationSettings } from './automation-settings.mjs';
import { budgetPreview, exactAutomationId, automationWireId, archivedFarmSpeedUpBlockReason, archivedFactorySpeedUpBlockReason, createActionGuard, farmSpeedUpBlockReason, factorySpeedUpBlockReason, nativePreferenceEnabled, needsCargoDemand, pendingBaseMaterialSpends, AutomationSkip } from './automation-policy.mjs';
import { readTreasureLoot, readTreasurePlanRecords, planTreasureLoot, previewTreasureOpponents, treasureAutomationEnabled } from './treasure-loot.mjs';
import { readCityWar, readCityWarPlanRecords, planCityWar, cityWarDirectionEnabled, cityWarEnabled, cityWarReservedFleets, eligibleWarFleets, refreshCityWarReservations } from './city-war.mjs';
import { applyCityWarAssignment, cityWarAssignmentExpired, cityWarAssignmentMatchesPlayer, cityWarFleetMode, cityWarFollowFleet, mergeCityWarAssignment, saveCityWarAssignmentDraft } from './city-war-assignment.mjs';
import { cityWarSpeedEnabled, watchCityWarSpeed, readCityWarSpeed, planCityWarSpeed } from './city-war-speed.mjs';
import { fleetSpeedControlKey, planManualFleetSpeed, readFleetSpeedStatus, runFleetSpeed, watchFleetSpeed } from './fleet-speed.mjs';
import { readWorldOnlineReward, worldOnlineRewardKey } from './world-online-rewards.mjs';
import { readEquipmentForge, planEquipmentForge, readForgePlanRecords, releaseStaleEquipmentForge, syncForgeAfterHandoff, forgeEnabled, manualForgeOptions, executeManualForge } from './equipment-forge.mjs';
import { planMilitaryScoring } from './military-competition.mjs';
import { readAntiqueUpgrade, planAntiqueUpgrade, antiqueEnabled } from './antique-upgrade.mjs';
import { watchBasePushes, surveyBaseAutomation, planBaseAutomation, factoryDetailView, baseCraftQueues, baseDemands, previewNativeAutomation } from './base-automation.mjs';
import { createMainlineRun, createStageTask, nextMainlineStage, stageFailureLimit } from './stages.mjs';
import { advanceRoundBlocker, advanceRoundsUsed, dailyAdvanceRound } from './advance-rounds.mjs';
import { readMainlineFormation, switchMainlineFormation } from './mainline-formation.mjs';
import { createLineupExecutor, lineupRole, selectedSavedLineup } from './lineup-execution.mjs';
import { readLineupRuntime, recoverLineup, saveSharedGameFormation, withLineupLock } from './lineup-runtime.mjs';
import { formationSignature, getLineupCatalog, getLineupPets, normalizeFormation, readCurrentFleetLineup, readLineupAsset, readLineupEditor, readLineupPetChoices, rememberLineupPetRooms, validateEditorFormation, validateGameLineupChange } from './saved-lineups.mjs';
import { bindChallengePacing, createChallengePacing } from './battle-pacing.mjs';
import { runAction } from './actions.mjs';
import { accountId as credentialAccountId, addRoleProfile, loginIdentity, loginProfiles, profileWorld, savedWorldRole,
  roleProfileId, hasAccountRecord, registeredAccountIds, loadStore, saveStore, upsertAccount, removeAccount, setActive, pickAccount, accountDisplayName, describeAccount, rememberSeen, revealAccount, DATA_DIR, ACCOUNTS_PATH, ACCOUNT_BACKUP_MAX_BYTES } from './accounts.mjs';
import { confirmPendingImportSettings, exportAccountBundle, planAccountImport, takePendingAccountImport } from './account-backup.mjs';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';
import { bindSceneVerification, startSceneLedgers } from './scene-verification.mjs';
import { claimTenantStorage, tenantDirectory, tenantLayout } from './tenant-data.mjs';
import { historyCutoff } from './verification-db.mjs';
import { captureState, inspectCaptureRecovery, recoverCapture } from './capture.mjs';
import { createPhoneLogin } from './phone-login.mjs';
import { createAlipayLogin } from './alipay-login.mjs';
import { createDouyinLogin } from './douyin-login.mjs';
import { findLinuxBrowser, hasLinuxHeadlessShell } from './linux-browser.mjs';
import { readDouyinGameCache } from './douyin-game-login.mjs';
import { createWechatLogin } from './wechat-login.mjs';
import { iconIndex, iconEntry, iconCoverage, atlasFile, itemIcon, resourceIcon, materialIcon, heroIcon, heroCard, buildingIcon, residentOrderIcon } from './art.mjs';
import { findCacheDir, syncArt } from '../tools/sync-art.mjs';
import { createConsoleBuildStatus } from './console-build-status.mjs';

const LOG_LIMIT = 400;
const STREAM_BUFFER_LIMIT = 1024 * 1024;
const LOG_REPLAY_BATCH_BYTES = 32 * 1024;
const LOG_DRAIN_TIMEOUT_MS = 2000;
const LOG_PAGE_SIZE = 50;
const LOG_SUMMARY_INTERVAL_MS = 1000;
const SCAN_PAGE_START_MS = 15_000;
const SCAN_PAGE_IDLE_MS = 75_000;
const SCAN_BROWSER_PHASES = new Set(['starting', 'waiting', 'scanned', 'verifying', 'authorizing', 'devices']);
const LOG_FILTER_CATEGORIES = Object.fromEntries([
  ...Object.entries(LOG_GROUPS).map(([name, categories]) => ['group:' + name, categories]),
  ...Object.entries(LOG_SECTIONS).map(([name, categories]) => ['section:' + name, categories]),
]);
const RUN_VERSION = new Date().toISOString();
const readConsoleBuildStatus = createConsoleBuildStatus({ page:PAGE, startedAt:RUN_VERSION });
const overviewQueries = ENTRY_QUERIES.filter(({ name }) => [
  'AllResourceRequest', 'AllItemRequest', 'AllHeroRequest', 'MainTaskInfoRequest', 'DailyTaskInfoRequest',
  'AchievementInfoRequest', 'EmailBoxRequest', 'AfkInfoRequest', 'OnWaterRequest', 'MyResFieldsRequest', 'MonthCardRequest',
].includes(name));
// 协议帧不再进界面，但仍然要能事后查。默认只写文件，CW_DEBUG=1 时才同时打到终端。
const TRACE_PATH = path.join(DATA_DIR, 'protocol.log');
const TRACE_MAX_BYTES = (() => {
  const value = Number(process.env.CW_PROTOCOL_LOG_MAX_BYTES);
  return Number.isSafeInteger(value) && value > 0 ? value : 5 * 1024 * 1024;
})();
const oldPageSafePosts = new Set([
  '/api/disconnect', '/api/loop/stop', '/api/stages/stop', '/api/pirates/advance/stop',
  '/api/expedition/workbench/stop',
  '/api/trials/stop', '/api/hero-raid/stop', '/api/guild/mutual/stop', '/api/capture/stop',
  '/api/accounts/alipay-login/cancel', '/api/accounts/douyin-login/cancel', '/api/accounts/wechat-login/cancel', '/api/accounts/phone-login/cancel',
  '/api/settings/validate', '/api/settings/preview',
]);

export function acceptsGzip(header = '') {
  const entries = String(header).toLowerCase().split(',').map(part => {
    const [name, ...params] = part.trim().split(';');
    const q = params.find(p => p.trim().startsWith('q='));
    const quality = q === undefined ? 1 : Number(q.trim().slice(2));
    return { name: name.trim(), quality: Number.isFinite(quality) && quality >= 0 && quality <= 1 ? quality : 0 };
  });
  return (entries.find(e => e.name === 'gzip') ?? entries.find(e => e.name === '*'))?.quality > 0;
}

const STATE_TEXT = {
  IDLE: '未连接',
  CONNECTING: '连接中',
  READY: '已连接',
  FAILED: '连接失败',
  REJECTED: '服务器拒绝登录',
  CLOSED: '连接已断开',
  STOPPED: '已停止',
};

function localArtStatus() {
  const { generatedAt, icons, pages, missing, needsConfig } = iconIndex();
  let cacheAvailable = false;
  try { cacheAvailable = Boolean(findCacheDir()); } catch { /* 缓存不可读时仍可展示已同步的素材。 */ }
  return { generatedAt, icons:Object.keys(icons).length, pages:pages.length, missing, needsConfig, cacheAvailable };
}

export function createConsole({ host = '127.0.0.1', port = 17321, onLog, reconnectTimers = {}, resourceSync = syncResources,
  resourceTimers = {}, resourceReleaseCheck = readResourceRelease, artSync = syncArt, artStatus = localArtStatus, giftCodeFetch, giftCodeTimers = {},
  captureRecovery = { inspect: inspectCaptureRecovery, recover: recoverCapture }, phoneLoginFactory = createPhoneLogin,
  alipayLoginFactory = createAlipayLogin, douyinLoginFactory = createDouyinLogin, wechatLoginFactory = createWechatLogin } = {}) {
  const pageVersion = randomUUID();
  const pageBytes = Buffer.from(PAGE.replace('<head>', '<head>\n<meta name="cw-console-version" content="' + pageVersion + '">'));
  const pageGzip = gzipSync(pageBytes);
  let manualPolicyRevision = 0;
  const ownerResources = new Map();
  const ownerRequests = new Map();
  let handoffJob, handoffOwner;
  function resourcesFor(owner) {
    if (!ownerResources.has(owner)) ownerResources.set(owner,createAccountResources(auth.resourceLimits(owner)));
    return ownerResources.get(owner);
  }
  function cancelWaiting(id) {
    for (const manager of ownerResources.values()) manager.cancelWaiting(id);
  }
  const manualPolicy = owner => ({version:pageVersion,revision:manualPolicyRevision,scope:owner,limit:resourcesFor(owner).manualLimit()});
  const auth = createSystemAuth(DATA_DIR, {
    resourceLimitsChanged(owner, actor) {
      for (const [id,manager] of ownerResources) {
        if (owner === null || owner === id) manager.update(auth.resourceLimits(id));
      }
      manualPolicyRevision++;
      for (const res of streams) if (res.liveJournal && (owner === null || res.owner === owner))
        writeStream(res,'event: manual-policy\ndata: '+JSON.stringify(manualPolicy(res.owner))+'\n\n');
      return manualPolicy(actor);
    },
    gameAccountCounts:() => ownership.gameAccountCounts(registeredAccountIds(), id => sessions.get(id)?.loop.running === true),
    previewUserGames:owner => ownership.dispositionPreview(owner,registeredAccountIds()),
    pendingDisposition:() => ownership.pendingDisposition(),
    manageUserGames(request) {
      const plan=ownership.beginDisposition(request,()=>loadStore().accounts,auth.checkDisposition);
      return runUserDisposition(plan);
    },
    withUserDeletion(owner, remove) {
      ownership.withUserDeletion(owner,registeredAccountIds,sessions.values(),remove);
      ownerResources.delete(owner);
    },
  });
  const manualSlotKey = id => createHash('sha256').update('manual-slot\0'+id).digest('hex');
  let manualGiftRevision = 0;
  function setManualGift(session, owner, ticket) {
    const notice = session.manualGift = {version:pageVersion,revision:++manualGiftRevision,ticket};
    const frame = 'event: manual-gift\ndata: '+JSON.stringify({key:manualSlotKey(session.id),notice})+'\n\n';
    for (const res of streams) if (res.liveJournal && res.owner===owner) writeStream(res,frame);
    return notice;
  }
  const ownership = createAccountOwnership(DATA_DIR, [], { ownerExists: auth.userExists, gameAccountLimit:auth.gameAccountLimit });
  const wireSlotsFor = (id, owner) => {
    const manager = resourcesFor(owner);
    return (deadline, timeoutError) => manager.acquire(id, resourceSource()+'Wire', { deadline, timeoutError });
  };
  try { ownership.recover(() => loadStore().accounts); }
  catch (error) { if (error.status !== 503) throw error; }
  const currentOwner = () => auth.requestPrincipal() ?? GUEST_OWNER;
  const deviceDirectoryFor = owner => tenantLayout(DATA_DIR) ? tenantDirectory(DATA_DIR,owner) : undefined;
  const visibleStore = (owner = currentOwner()) => ownership.view(loadStore(), owner);
  function ownedAccount(store, selector, owner = currentOwner()) {
    try {
      const account = pickAccount(ownership.view(store, owner), selector);
      if (account) return account;
    } catch (error) { if (error.code === 'SYSTEM_AUTH' && error.status === 503) throw error; throw new AuthError('游戏账号不存在或不属于当前系统用户', 403); }
    if (selector) throw new AuthError('游戏账号不存在或不属于当前系统用户', 403);
    throw new Error('当前用户尚未添加游戏账号');
  }
  const logOwner = id => { try { return ownership.ownerOf(id) ?? '__unavailable__'; } catch { return '__unavailable__'; } };
  function assertRunnableAccount(id, expectedOwner) {
    const owner = ownership.ownerOf(id);
    if (!owner || (expectedOwner != null && owner !== expectedOwner) || !hasAccountRecord(id))
      throw new AuthError('游戏账号不存在或归属待核对', 403);
    return owner;
  }
  let latestProtocol;
  const protocolSources = new WeakMap();
  function refreshProtocol() {
    let source;
    const protocol = loadProtocol(undefined, value => { source = value; }, latestProtocol);
    if (protocol !== latestProtocol?.protocol) {
      for (const key of ['LoginRequest','LoginResponse','PingRequest','PingResponse','Ack','Nack']) {
        const message = protocol[key];
        if (typeof message?.encode !== 'function' || typeof message?.decode !== 'function')
          throw new Error('本机协议包缺少基础消息 ' + key);
        const body = typeof message === 'function' ? new message() : message.create?.() ?? {};
        message.decode(message.encode(body).finish());
      }
      latestProtocol = { protocol, source };
      protocolSources.set(protocol, source);
    }
    return protocol;
  }
  // 空服也可先打开管理页并上传协议，游戏连接仍在登录前核对协议。
  try { refreshProtocol(); }
  catch (error) { if (!error.message.startsWith('缺少协议文件。')) throw error; }
  const protocolFor = client => client?.protocol ?? latestProtocol?.protocol ?? refreshProtocol();
  const globalLog = [];
  const systemLogClears = new Map();
  const streams = new Set();
  const sessions = new Map();
  const roleTransitions = new Map();
  const giftLibrary = createGiftCodeLibrary({ fetcher:giftCodeFetch, ...giftCodeTimers, onSync() {
    for (const stream of streams) writeStream(stream, 'event: gift-library-synced\ndata: {}\n\n');
  } });
  const giftLibraryView = req => giftLibrary.view(currentOwner(),{
    includeHistory:true,manageChannels:auth.authorize(req,{csrf:false})?.user.role === 'admin',
  });
  const giftAutomation = createGiftCodeAutomation({
    library: giftLibrary,
    targets: function* () {
      for (const session of sessions.values()) {
        if (!stageFormationReady(session)) continue;
        const { id, client, generation } = session, owner = ownership.ownerOf(id);
        if (!owner) continue;
        const ready = () => stageFormationReady(session) && session.client === client && session.generation === generation
          && ownership.ownerOf(id) === owner && auth.canRunFor(owner);
        yield { owner, id, session, ready, dispatch: action => withResourceSource('automation', () => enqueue(session, () => {
          if (!ready()) throw Error('账号已断开或归属已变化');
          return action(client, ready);
        })) };
      }
    },
    report: (target, level, message) => emit(target?.session ?? null, level, message, { taskKey:'gift-codes' }),
  });
  const resourceUpdates = createResourceUpdateController({
    file: path.join(DATA_DIR, 'resource-update.json'), sync: resourceSync,
    blockedReason: process.env.CW_CONFIG_PACK ? '已指定配置文件，自动更新不可用' : '',
    onEvent: (level, message) => emit(null, level, message, { taskKey: 'system' }, null),
    now: resourceTimers.now, setTimer: resourceTimers.setTimer, clearTimer: resourceTimers.clearTimer,
  });
  let publishedRelease = null, releaseCheckJob = null, clientUpdateNotice = null, packageRevision = 0;
  const activeClientUpdate = () => clientUpdateNotice?.signature &&
    clientUpdateNotice.signature === latestProtocol?.source.signature ? clientUpdateNotice : null;
  async function checkPublishedRelease() {
    if (!releaseCheckJob) {
      const announcedAppVersion = activeClientUpdate()?.version?.split('.').slice(0, 3).join('.');
      const revision = packageRevision;
      releaseCheckJob = Promise.resolve().then(async () => {
        try {
          const { appVersion, version, configVersion, mapVersion, client } = await resourceReleaseCheck({
            announcedAppVersion, signal:AbortSignal.timeout(12000),
          });
          if (revision === packageRevision) publishedRelease = { appVersion, version, configVersion, mapVersion, client, checkedAt:Date.now() };
        } catch (error) {
          if (revision === packageRevision) publishedRelease = { error:error.message, checkedAt:Date.now() };
        }
      }).finally(() => { releaseCheckJob = null; });
    }
    await releaseCheckJob;
  }
  let artJob = null;
  async function syncResourceArt(fetchMissing) {
    if (closing) throw new AuthError('控制台正在关闭', 409);
    if (artJob) throw new AuthError('正在同步游戏图片，请稍后再试', 409);
    const permit = auth.captureSession();
    const controller = new AbortController();
    const { signal } = controller;
    const release = permit.onRevoke(() => controller.abort(new AuthError('系统登录会话已失效，请重新登录', 401)));
    const promise = Promise.resolve().then(async () => {
      permit.check();
      signal.throwIfAborted();
      const cdn = fetchMissing && !artStatus().cacheAvailable
        ? await resourceReleaseCheck({ appVersion:resourceVersionView().managed?.appVersion, signal }) : null;
      return artSync({ fetchMissing, signal, cdnVersions:cdn?.bundleVersions });
    });
    artJob = { controller, promise };
    try {
      const { generatedAt, icons, pages, missing, needsConfig } = await promise;
      permit.check();
      return { generatedAt, icons, pages, missing, needsConfig:!!needsConfig };
    } finally {
      release();
      artJob = null;
    }
  }
  let loginPrerequisites;
  function readLoginPrerequisites(refresh) {
    if (loginPrerequisites && !refresh) return loginPrerequisites;
    const browser = Boolean(findAppBrowser());
    const headlessShell = process.platform === 'linux' && hasLinuxHeadlessShell();
    let douyinCache = false;
    try { douyinCache = Boolean(readDouyinGameCache()); } catch { /* 登录前置提示以本机可读缓存为准。 */ }
    loginPrerequisites = { browser, headlessShell, douyinCache };
    return loginPrerequisites;
  }

  function resourceReadiness(resources, protocol, art, refresh) {
    const protocolReady = !protocol.error;
    const maps = resources.managed?.scenarios ?? [];
    const configReady = resources.source !== 'unavailable';
    let images = { label:'图片映射', status:'warning', detail:'尚无素材索引，请先同步本机图片。' };
    if (art.icons > 0) {
      let coverage = [];
      try {
        coverage = iconCoverage().filter(row => ['英雄头像', '装备', '徽章'].includes(row.label) && row.total > 0);
      } catch { /* 配置尚未就绪时仍可显示独立的素材索引状态。 */ }
      images = coverage.length ? {
        label:'图片映射', status:coverage.some(row => row.missing) || art.missing > 0 ? 'warning' : 'ready',
        detail:coverage.map(row => row.label + ' ' + row.hit + '/' + row.total).join(' · ')
          + (art.missing > 0 ? ' · 尚有素材待补，可先选择「从 CDN 补图」。'
            : coverage.some(row => row.missing) ? ' · 部分条目尚未匹配图标。' : ''),
      } : { label:'图片映射', status:'unknown', detail:'已有素材索引，等待相应配置表以核对图片映射。' };
    }
    const { browser, headlessShell, douyinCache } = readLoginPrerequisites(refresh);
    const linux = process.platform === 'linux';
    const browserHint = linux ? '请在部署机安装 Chromium、Chrome 或 Edge，并以运行用户执行浏览器自检。'
      : '请在运行控制台的电脑安装可识别的 Edge 或 Chrome。';
    const alipayBrowser = browser || headlessShell;
    const alipayBrowserHint = linux ? '请按部署指南安装 Chrome Headless Shell，并以运行用户执行浏览器自检。' : browserHint;
    const alipayBrowserDetail = headlessShell ? '已找到 Chrome Headless Shell 和游戏协议。' : '已找到浏览器和游戏协议。';
    const protocolHint = '请先准备可读取的游戏协议。';
    const douyinHint = linux ? '请从 Windows 导出并同步 work/douyin-cache 中的抖音游戏资源。'
      : '请用电脑版抖音打开一次《疯狂水世界》，让本机下载游戏缓存。';
    return [
      { label:'游戏协议', status:protocolReady ? 'ready' : 'warning',
        detail:protocolReady ? '已加载 ' + protocol.types + ' 个协议类型。' : protocolHint },
      { label:'配置与地图', status:configReady && maps.length ? 'ready' : 'warning',
        detail:configReady && maps.length ? '配置可读 · 成套地图场景 ' + maps.join('、') + '。'
          : (configReady ? '配置可读 · 尚无成套地图。' : '找不到可读取的配置。') + '请检查「手动同步配置与地图」。' },
      images,
      { label:'微信与益世界 APP', status:protocolReady ? 'ready' : 'warning',
        detail:protocolReady ? '本机协议可用，平台验证以登录时的提示为准。' : protocolHint },
      { label:'支付宝扫码', status:alipayBrowser && protocolReady ? 'ready' : 'warning',
        detail:!alipayBrowser ? alipayBrowserHint : protocolReady ? alipayBrowserDetail : protocolHint },
      { label:'抖音扫码', status:browser && douyinCache && protocolReady ? 'ready' : 'warning',
        detail:!browser ? browserHint + (douyinCache ? '' : douyinHint)
          : !douyinCache ? douyinHint : protocolReady ? '已找到浏览器和抖音游戏资源。' : protocolHint },
    ];
  }

  async function resourcesView(artResult, refresh = false, checkRelease = false) {
    const background = resourceUpdates.view();
    let protocol;
    try {
      refreshProtocol();
      const { type, version } = latestProtocol.source;
      protocol = { type, version, types:Object.keys(latestProtocol.protocol).length,
        pendingConnections:[...sessions.values()].filter(session => session.client?.connected &&
          session.client.protocol !== latestProtocol.protocol && ownership.ownerOf(session.id) === currentOwner()).length };
    } catch (error) { protocol = { error:error.message }; }
    if (checkRelease) await checkPublishedRelease();
    const resources = resourceVersionView();
    const art = { ...artStatus(), ...artResult, busy:!!artJob };
    const checks = resourceReadiness(resources, protocol, art, refresh);
    const bundle = resources.managed;
    const release = publishedRelease && { ...publishedRelease };
    if (release?.version) {
      const difference = bundle ? compareVersions(release.version, bundle.version) : 1;
      release.status = difference < 0 ? 'older' : difference > 0 ||
        release.configVersion !== bundle?.configVersion || release.mapVersion !== bundle?.mapVersion ? 'available' : 'current';
      release.packageBehind = Boolean(release.client &&
        (compareVersions(release.appVersion, release.client.appVersion) > 0 ||
          protocol.version != null && release.client.cacheVersion > protocol.version));
    }
    const installed = installedWechatPackage();
    const notice = activeClientUpdate();
    return { ...resources, backgroundEnabled: background.active, background, protocol, art,
      release, uploadedWxapkg:installed && { installedAt:installed.installedAt },
      clientUpdate:notice && { version:notice.version, required:notice.required, receivedAt:notice.receivedAt },
      readiness:{ runtime:await readConsoleBuildStatus(), checks } };
  }
  // 只缓存已授权的凭证和服务器返回的角色选项，不保存密码或验证码。
  const pendingPhoneLogins = new Map();
  const scanChannels = {
    alipay:{ label:'支付宝', sessions:new Map(), create:() => alipayLoginFactory({ protocol:refreshProtocol(), findBrowser:findAppBrowser }) },
    douyin:{ label:'抖音', sessions:new Map(), create:() => douyinLoginFactory({ findBrowser:findAppBrowser }) },
    wechat:{ label:'微信', sessions:new Map(), create:owner => wechatLoginFactory({
      deviceDirectory:deviceDirectoryFor(owner),
      onEvent: event => emit(null, 'warn', event.message, { taskKey:'system' }, owner),
    }) },
  };
  const smsSendAt = new Map();
  const phoneLoginBusy = new Set();
  const smsSending = new Set();
  const canRecoverCapture = (req, record) => record.owner != null && record.owner === currentOwner()
    || auth.authorize(req, { csrf: false })?.user.role === 'admin';
  function captureRecoveryView(req) {
    const record = captureRecovery.inspect();
    if (!record.pending) return undefined;
    const allowed = canRecoverCapture(req, record);
    return { pending: true, recoverable: !!(allowed && record.recoverable),
      message: allowed ? record.error || '检测到上次采集残留，可以恢复代理和测试证书。' : '检测到采集残留，请由发起用户或管理员恢复。' };
  }
  let captureStarting = false;
  const PHONE_PENDING_MS = 10 * 60 * 1000;
  const maskPhone = (value) => {
    const text = String(value ?? '');
    return /^1\d{10}$/.test(text) ? `${text.slice(0, 3)}****${text.slice(-4)}` : text;
  };
  function prunePhonePending() {
    const cutoff = Date.now() - PHONE_PENDING_MS;
    for (const entry of pendingPhoneLogins.values()) if (entry.createdAt < cutoff) disposePhonePending(entry);
  }
  function disposePhonePending(pending) {
    if (pendingPhoneLogins.get(pending.id) === pending) pendingPhoneLogins.delete(pending.id);
    pending.controller.abort();
    clearTimeout(pending.timer);
    pending.release?.();
    pending.entries = [];
    pending.result = null;
  }
  function pendingPhone(id) {
    prunePhonePending();
    const pending = pendingPhoneLogins.get(String(id ?? ''));
    const permit = auth.captureSession();
    if (!pending || pending.permit.key !== permit.key) throw new AuthError('登录结果不存在、已过期或不属于当前会话，请重新登录', 403);
    pending.permit.check();
    return pending;
  }
  async function readPhoneRoles(entry, owner, check, signal) {
    const accountId = credentialAccountId(entry.credential);
    const store = loadStore();
    ownership.assertClaim([accountId], owner, store.accounts);
    const existing = ownership.ownerOf(accountId) === owner && store.accounts.some(account => account.id === accountId);
    const session = existing ? sessions.get(accountId) : null;
    let temporary;
    const stop = () => temporary?.stop();
    signal?.addEventListener('abort', stop, { once: true });
    try {
      signal?.throwIfAborted();
      check();
      if (session?.connecting) throw Error('账号连接尚在建立，请稍后重新读取角色');
      const client = session?.client?.connected ? session.client : (temporary = new GameClient({
        url:entry.credential.url, protocol:refreshProtocol(), acquireRequestSlot:wireSlotsFor(accountId,owner),
        authorizeSend:() => { check(); return !signal?.aborted; },
      }));
      if (temporary) {
        const reply = await client.connect(entry.credential.login);
        signal?.throwIfAborted();
        check();
        const player = reply.playerInfo;
        const proof = { roleId:exactAutomationId(player?.playerId ?? player?.id), bornWorldId:exactAutomationId(player?.bornWorldId) };
        if (exactRoleIdentity(proof)) ownership.roleAccount(proof, owner);
      }
      signal?.throwIfAborted();
      check();
      const response = await client.request('GameWorldListRequest', {}, 'GameWorldListResponse', 10000);
      signal?.throwIfAborted();
      check();
      if (!Array.isArray(response?.recentWorlds)) throw Error('服务器未返回完整区服角色列表');
      const roles = new Map();
      entry.roleCount = response.recentWorlds.filter(row => exactAutomationId(row.roleInfo?.id ?? row.roleInfo?.playerId)).length;
      for (const raw of response.recentWorlds) {
        const roleId = exactAutomationId(raw.roleInfo?.id ?? raw.roleInfo?.playerId);
        if (!roleId) continue;
        const sourceWorldId = exactAutomationId(raw.worldId);
        const currentWorldId = exactAutomationId(raw.roleInfo?.worldId) || sourceWorldId;
        if (!sourceWorldId || !currentWorldId || roles.has(sourceWorldId)) continue;
        try { ownership.roleAccount({ roleId, bornWorldId:sourceWorldId }, owner); }
        catch (error) { if (error.status === 403) continue; throw error; }
        roles.set(sourceWorldId, { id: randomUUID(), roleId, sourceWorldId, currentWorldId, ...describeWorld(raw) });
      }
      entry.roles = [...roles.values()];
      entry.error = null;
    } catch (error) {
      if (error instanceof AuthError) throw error;
      entry.roles = [];
      entry.error = describeLogError(redactText(error.message || '未能读取角色')).message;
    } finally {
      signal?.removeEventListener('abort', stop);
      temporary?.stop();
    }
  }
  function phoneRoleView(pending) {
    return {
      ok: true, id: pending.id,
      roles: pending.entries.flatMap(entry => entry.roles.map(choice => ({
        id: choice.id, account: entry.label, nickname: choice.role.nickname || '未命名角色',
        world: choice.worldName || choice.sourceWorldId, currentWorld: choice.role.worldName || choice.currentWorldId,
        merged: choice.sourceWorldId !== choice.currentWorldId, level: choice.role.level ?? null, power: choice.role.power ?? null,
      }))),
      errors: [...pending.errors, ...pending.entries.filter(entry => entry.error).map(entry => ({
        id: entry.id, account: entry.label, error: entry.error, retryable: true,
      }))],
    };
  }
  function clearScanRoles(flow) {
    const pending = flow.pending;
    if (!pending) return;
    pending.controller?.abort();
    clearTimeout(pending.timer);
    pending.entry.credential = null;
    pending.entry.roles = [];
    flow.pending = null;
  }

  function clearScanPage(flow) {
    clearTimeout(flow.page?.timer);
    flow.page = null;
  }

  function expireScanPageAfter(flow, delay) {
    const page = flow.page;
    clearTimeout(page.timer);
    page.timer = setTimeout(() => {
      if (flow.page !== page) return;
      clearScanPage(flow);
      const state = flow.login.status();
      if (state.id === page.id && SCAN_BROWSER_PHASES.has(state.phase)) {
        void Promise.resolve().then(() => flow.login.cancel(page.id)).catch(() => {});
      }
    }, delay);
    page.timer.unref?.();
  }

  function requireScanFlow(channel, id, { allowCompleted = false } = {}) {
    const permit = auth.captureSession();
    const flow = channel.sessions.get(permit.key);
    if (flow && allowCompleted && flow.completed?.id === id && flow.completed.until > Date.now()) return flow;
    if (typeof id !== 'string' || !id || !flow || flow.login.status().id !== id) {
      throw new AuthError('扫码会话不存在或已失效，请重新扫码', 403);
    }
    flow.permit.check();
    return flow;
  }

  function readScanRoles(flow) {
    const pending = flow.pending;
    if (pending.reading) return;
    pending.controller = new AbortController();
    pending.entry.error = null;
    pending.entry.roles = [];
    pending.reading = readPhoneRoles(pending.entry, flow.owner, flow.permit.check, pending.controller.signal)
      .catch(error => {
        if (flow.pending === pending) pending.entry.error = redactText(error.message);
      }).finally(() => { pending.reading = null; });
  }

  function scanRoleView(flow, id) {
    flow.permit.check();
    const state = flow.login.status(id);
    if (state.phase !== 'captured') {
      clearScanRoles(flow);
      return state;
    }
    if (flow.pending?.id !== state.id) {
      clearScanRoles(flow);
      const credential = flow.login.takeCredential(state.id);
      const accountId = credentialAccountId(credential);
      if (!accountId || credential.source !== flow.source) throw Error(flow.label + '登录结果无效，请重新扫码');
      const store = loadStore();
      ownership.assertClaim([accountId], flow.owner, store.accounts);
      const existing = store.accounts.some(row => row.id === accountId);
      const pending = { id: state.id, accountId, existing, entry: {label:flow.label+'账号', credential, roles: [], error: null} };
      flow.pending = pending;
      pending.timer = setTimeout(() => {
        if (flow.pending === pending) clearScanRoles(flow);
      }, Math.max(0, state.expiresAt - Date.now()));
      pending.timer.unref?.();
      readScanRoles(flow);
    }
    const pending = flow.pending;
    const { roles } = phoneRoleView({ id, entries: [pending.entry], errors: [] });
    return { ...state, phase: pending.reading ? 'reading-roles' : 'captured', roles,
      roleError: pending.entry.error, existing: pending.existing };
  }

  function upsertOwnedCredential(store, credential, owner, {
    label, proof, choices, prior, relatedProofs,
  } = {}) {
    const family = loginProfiles(store, credential);
    const priorIds = new Set(prior.map(row => row.id));
    const derivedId = roleProfileId(credential);
    ownership.assertClaim([credentialAccountId(credential), ...[derivedId].filter(Boolean), ...family.filter(row => priorIds.has(row.id)).map(row => row.id)], owner, prior);
    for (const row of family) {
      if (profileWorld(row)) continue;
      const session = sessions.get(row.id);
      const currentRole = exactAutomationId(session?.player?.playerId ?? session?.player?.id);
      if (!currentRole || currentRole === proof.roleId) continue;
      const entries = choices.filter(choice => choice.roleId === currentRole);
      if (entries.length !== 1) throw Error('当前角色的登录区服无法确认，请先加载区服列表');
      row.login = { ...row.login, worldId:automationWireId(entries[0].sourceWorldId) };
      row.loginFrameHex = null;
      row.roleId = currentRole;
      relatedProofs.set(row.id, { id:row.id, roleId:currentRole, bornWorldId:entries[0].sourceWorldId });
    }
    const preferredId = ownership.roleAccount(proof, owner)
      ?? (!family.length && derivedId && ownership.assignedOwnerOf(derivedId) === owner ? derivedId : null);
    const result = upsertAccount(store, credential, { roleId:proof.roleId, preferredId });
    if (result.account.label == null) result.account.label = label;
    return result;
  }

  function loginRoleIds(payload) {
    const ids = payload.roles === undefined ? [payload.role] : payload.roles;
    if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string')
      || new Set(ids).size !== ids.length || (payload.role !== undefined && payload.roles !== undefined))
      throw Error('请选择一个或多个不同的区服角色');
    return ids;
  }

  function selectedLoginRoles(entries, payload) {
    const ids = loginRoleIds(payload);
    const choices = new Map(entries.filter(entry => !entry.error).flatMap(entry =>
      entry.roles.map(choice => [choice.id, { entry, choice }])));
    const selected = ids.map(id => choices.get(id));
    if (selected.some(row => !row)) throw Error('请选择列表中由服务器确认的区服角色');
    return selected;
  }

  function saveLoginProfiles(selected, owner, fallbackLabel) {
    return withFileLock(ACCOUNTS_PATH, () => {
      const store = loadStore();
      const prior = structuredClone(store.accounts);
      const relatedProofs = new Map();
      const drafts = [];
      const saved = selected.map(({ entry, choice }) => {
        const worldId = automationWireId(choice.sourceWorldId);
        const credential = { ...entry.credential, login:{ ...entry.credential.login, worldId } };
        if (profileWorld(entry.credential) !== Number(worldId)) credential.loginFrameHex = null;
        const proof = { roleId:choice.roleId, bornWorldId:choice.sourceWorldId };
        const { account, created } = upsertOwnedCredential(store, credential, owner, {
          label:choice.role.nickname || fallbackLabel, proof, choices:entry.roles, prior, relatedProofs,
        });
        const draft = takePendingAccountImport(store, owner, account, proof, { soleRole:entry.roleCount === 1 });
        if (draft) {
          if (created && draft.account.label) account.label = draft.account.label;
          if (draft.settings && draft.account.id === account.id) drafts.push(draft);
        }
        relatedProofs.set(account.id, { ...proof, id:account.id });
        const session = sessions.get(account.id);
        const activeRole = exactAutomationId(session?.player?.playerId ?? session?.player?.id);
        const switching = activeRole && activeRole !== choice.roleId;
        rememberSeen(account, choice.role);
        if (switching) account.automation = { ...account.automation, enabled:false, loginRecovery:null };
        return { account, created, session, switching };
      });
      const ids = saved.map(row => row.account.id);
      if (new Set(ids).size !== ids.length) throw Error('有多个选项指向同一角色，请重新选择');
      const previous = new Map(prior.map(row => [row.id, JSON.stringify(row)]));
      const accounts = store.accounts.filter(row => relatedProofs.has(row.id) || previous.get(row.id) !== JSON.stringify(row));
      // 先落实角色归属，再恢复备份配置。配置失败时保留暂存，供原会话重新确认。
      if (drafts.length) store.pendingImports = [...store.pendingImports, ...drafts];
      ownership.commit({ ids:accounts.map(row => row.id), owner, existing:prior, accounts,
        proofs:[...relatedProofs.values()], activeId:ids[0], publish:() => saveStore(store),
        readPublished:() => loadStore().accounts });
      if (drafts.length) {
        try {
          const file = settingsFile(owner);
          withFileLock(file, () => {
            const applicable = drafts.filter(draft => {
              const account = store.accounts.find(row => row.id === draft.account.id);
              return account && readAutomationSettingsForCopy(account, { file }).revision === draft.revision;
            });
            const entries = applicable.map(draft => ({ id:draft.account.id, revision:draft.revision, settings:draft.settings }));
            if (entries.length) saveCopiedAutomationSettings(null, entries, { file });
            const consumed = new Set(applicable.map(draft => draft.id));
            store.pendingImports = store.pendingImports.filter(draft => !consumed.has(draft.id));
            saveStore(store);
            if (applicable.length < drafts.length)
              emit(null, 'warn', '原角色配置已变化，备份配置仍待确认', undefined, owner);
          });
        } catch {
          emit(null, 'warn', '角色已确认，备份配置暂未恢复', undefined, owner);
        }
      }
      return saved;
    });
  }

  async function savedLoginView(saved, owner, label) {
    const accounts = [];
    for (const { account, created, session, switching } of saved) {
      if (session && (switching || session.connecting)) {
        const reason = label + '角色凭证已更新，请重新连接';
        ++session.generation;
        cancelWaiting(session.id);
        stopLoop(session, reason, { persist: false });
        session.stages.stop(reason);
        session.mutualAid.stop(reason);
        for (const task of [...session.trials.values(), ...session.heroRaids.values()]) task.stop(reason);
        const restoring = pendingLineupJob(session);
        if (restoring) await Promise.allSettled([restoring]);
        session.worldClient?.stop();
        session.client?.stop();
        session.worldClient = session.connecting = session.client = session.player = null;
      }
      const summary = describeAccount(account, { active: accounts.length === 0 });
      emit(null, 'info', label + (created ? '已新增' : '已更新') + '所选角色 ' + summary.title, undefined, owner);
      accounts.push({ ...summary, status: accountStatus(sessionFor(account.id)) });
    }
    return { ok:true, account:accounts[0], accounts };
  }

  let logId = 0, closing = false, sceneLedgers, tenantLease;
  const guildRosters = createGuildRosterCache();
  let guildRosterTimer;
  const logAccountNames = new Map();
  const rememberLogName = account => logAccountNames.set(account.id, account.label || account.lastSeen?.nickname || '');
  const logCounts = new WeakMap();
  const pendingLogSummaries = new Set();
  let logSummaryTimer = null;

  const journalContext = owner => createHash('sha256').update(RUN_VERSION).update('\0').update(owner).digest('base64url') + ':';
  const journalSessions = owner => visibleStore(owner).accounts.map(account => sessions.get(account.id)).filter(Boolean);
  const journalCategory = entry => Object.hasOwn(LOG_CATEGORIES, entry.category) ? entry.category : 'system';
  const journalFeature = (entry, category) => entry.feature?.label && entry.feature.label !== LOG_CATEGORIES[category]
    ? 'feature:' + category + ':' + entry.feature.key : '';
  const journalVisible = (entry, owner, systemBefore) => (entry.owner === null || entry.owner === owner)
    && (entry.account !== null || entry.id > systemBefore) && !isRoutineJournalRecord(entry);

  function keepLog(list, entry) {
    list.push(entry);
    const dropped = list.length > LOG_LIMIT ? list.shift() : null;
    // 系统日志的清空水位按用户计算，账号日志可直接记录各归属的数量和最后一条。
    if (entry.account === null) return;
    const counts = logCounts.get(list) ?? new Map();
    logCounts.set(list, counts);
    if (dropped && !isRoutineJournalRecord(dropped)) {
      const previous = counts.get(dropped.owner);
      if (previous?.count > 1) previous.count--;
      else counts.delete(dropped.owner);
    }
    if (!isRoutineJournalRecord(entry)) counts.set(entry.owner,
      { count:(counts.get(entry.owner)?.count ?? 0)+1, latest:entry.id });
  }

  function journalSummary(owner, allowedSessions = journalSessions(owner)) {
    let total = 0, latest = 0;
    const cutoff = systemLogClears.get(owner)?.before ?? 0;
    for (const entry of globalLog) if (journalVisible(entry, owner, cutoff)) {
      total++;
      latest = entry.id;
    }
    for (const session of allowedSessions) for (const key of [null, owner]) {
      const count = logCounts.get(session.log)?.get(key);
      if (!count) continue;
      total += count.count;
      latest = Math.max(latest, count.latest);
    }
    return { total, latest };
  }

  function queueJournalSummary(stream) {
    pendingLogSummaries.add(stream);
    if (logSummaryTimer) return;
    logSummaryTimer = setTimeout(() => {
      logSummaryTimer = null;
      const byOwner = new Map();
      for (const res of pendingLogSummaries) {
        if (!streams.has(res)) continue;
        try {
          if (!byOwner.has(res.owner)) byOwner.set(res.owner, `event: log-summary\ndata: ${JSON.stringify(journalSummary(res.owner))}\n\n`);
          writeStream(res, byOwner.get(res.owner));
        } catch { /* 归属暂不可读时维持现有角标，下一次变动再同步。 */ }
      }
      pendingLogSummaries.clear();
    }, LOG_SUMMARY_INTERVAL_MS).unref();
  }

  function journalEntries(owner, allowedSessions, scope, account) {
    const lists = scope === 'system' ? [globalLog] : account ? [sessions.get(account)?.log ?? []]
      : [globalLog, ...allowedSessions.map(session => session.log)];
    const cutoff = systemLogClears.get(owner)?.before ?? 0;
    return lists.flatMap(list => list.filter(entry => journalVisible(entry, owner, cutoff)));
  }

  function journalCursorId(cursor, context) {
    if (!cursor.startsWith(context)) return null;
    const sequence = cursor.slice(context.length);
    const id = Number(sequence);
    return /^\d{1,16}$/.test(sequence) && Number.isSafeInteger(id) && id <= logId ? id : null;
  }

  function logListItem(entry) {
    const { id, t, level, message, feature, account, accountName } = entry;
    const { batch, factory, product } = entry.extra ?? {};
    const short = message.length > 280 ? message.slice(0, 280) + '…' : message;
    return { id, t, level, category:journalCategory(entry), message:short, feature, account, accountName,
      hasDetail:!!entry.detail || short !== message, ...(batch ? { batch, factory, product } : {}) };
  }

  function writeStream(res, payload, replaying = false) {
    if (!auth.checkStream(res)) { streams.delete(res); return false; }
    if (res.account && logOwner(res.account) !== res.owner) { streams.delete(res); res.end(); return false; }
    if (res.destroyed || res.writableEnded) { streams.delete(res); return false; }
    try {
      const pending = replaying ? null : res.logReplay;
      const bytes = Buffer.byteLength(payload);
      if ((pending?.bytes ?? res.writableLength) + bytes <= STREAM_BUFFER_LIMIT) {
        if (pending) {
          pending.frames.push({ payload, bytes });
          pending.bytes += bytes;
        } else res.write(payload);
        return true;
      }
    } catch { /* 日志连接异常时只清理该订阅。 */ }
    streams.delete(res);
    res.destroy();
    return false;
  }

  function notifyWorldUpdated(session) {
    invalidateWorldOverviewDisplay(session);
    for (const stream of streams) if (stream.account === session.id) writeStream(stream, 'event: world-updated\ndata: {}\n\n');
  }

  const guildShipPreviewEvent = revision => `event: guild-ship-preview-changed\ndata: ${JSON.stringify({ revision })}\n\n`;

  function observeGuildShipPreview(session, client, { announce = true } = {}) {
    const previous = session.guildShipPreviewWatch;
    const generation = session.generation;
    if (previous?.client === client && previous.generation === generation) return guildShipPreviewRevision(client);
    previous?.client.off?.('guildShipPreviewChanged', previous.onChange);
    const onChange = revision => {
      if (session.client !== client || session.generation !== generation) return;
      for (const stream of streams) if (stream.account === session.id) writeStream(stream, guildShipPreviewEvent(revision));
    };
    const revision = guildShipPreviewRevision(client, { newBinding: true });
    session.guildShipPreviewWatch = { client, generation, onChange };
    client.on?.('guildShipPreviewChanged', onChange);
    if (announce) onChange(revision);
    return revision;
  }

  function replayLogHistory(res, entries) {
    const pending = { frames: [], bytes: 0 };
    res.logReplay = pending;
    const batchLimit = Math.max(1, Math.min(LOG_REPLAY_BATCH_BYTES, res.writableHighWaterMark / 2));
    let cursor = 0;
    let nextBatch, drainTimer;
    const finish = () => {
      clearImmediate(nextBatch);
      clearTimeout(drainTimer);
      res.logReplay = null;
      res.off('drain', pump);
      res.off('close', finish);
    };
    const pump = () => {
      clearTimeout(drainTimer);
      let written = 0;
      // 实时事件暂存在历史回放之后，重连游标按发送顺序递增。
      while (!res.destroyed && !res.writableEnded) {
        if (res.writableNeedDrain) {
          res.once('drain', pump);
          drainTimer = setTimeout(() => {
            finish();
            streams.delete(res);
            // 浏览器携带最后收到的事件 ID 重连，尚未送达的日志仍可回放。
            res.destroy();
          }, LOG_DRAIN_TIMEOUT_MS).unref();
          return;
        }
        if (written >= batchLimit) { nextBatch = setImmediate(pump); return; }
        const entry = entries[cursor];
        if (entry) {
          cursor++;
          if (entry.account && logOwner(entry.account) !== res.owner) continue;
          const payload = `id: ${res.logPrefix}${entry.id}\ndata: ${JSON.stringify(entry)}\n\n`;
          if (!writeStream(res, payload, true)) break;
          written += Buffer.byteLength(payload);
          continue;
        }
        const frame = pending.frames.shift();
        if (!frame) break;
        pending.bytes -= frame.bytes;
        if (!writeStream(res, frame.payload, true)) break;
        written += frame.bytes;
      }
      finish();
    };
    res.once('close', finish);
    pump();
  }

  function emit(session, level, message, extra, owner = session ? logOwner(session.id) : auth.requestPrincipal()) {
    if (session && extra?.worldUpdated) invalidateWorldOverviewDisplay(session);
    const safeExtra = redactLog(extra);
    const display = describeLogError(redactText(message), safeExtra);
    const detail = [safeExtra?.diagnostic, display.detail].filter(Boolean).join('\n');
    const accountName = session ? redactText(logAccountNames.get(session.id) || session.player?.nickname || '未命名账号') : undefined;
    const feature = resolveLogFeature(safeExtra?.taskKey);
    const entry = { id: ++logId, t: Date.now(), level, category: classifyLog(display.message, safeExtra), message: display.message, detail: detail || undefined, extra: safeExtra, feature, account: session?.id ?? null, accountName, owner };
    const list = session ? session.log : globalLog;
    keepLog(list, entry);
    try { if(onLog) Promise.resolve(onLog(entry)).catch(()=>{}); } catch { /* 终端日志异常不影响挂机。 */ }
    let payload;
    for (const res of streams) {
      if (entry.owner !== null && entry.owner !== res.owner) continue;
      if (entry.account !== null && res.account !== entry.account && (!res.ownedLogs || entry.owner !== res.owner)) continue;
      if (res.liveJournal) {
        queueJournalSummary(res);
        if (entry.account && safeExtra?.pauseChanged) writeStream(res, 'event: account-status-changed\ndata: {}\n\n');
        if (entry.account && entry.account === res.account) {
          if (safeExtra?.worldUpdated) writeStream(res, 'event: world-updated\ndata: {}\n\n');
          if (safeExtra?.cityWarSettingsChanged || safeExtra?.settingsCopied) writeStream(res, 'event: settings-changed\ndata: {}\n\n');
        }
        continue;
      }
      payload ??= `data: ${JSON.stringify(entry)}\n\n`;
      writeStream(res, `id: ${res.logPrefix}${entry.id}\n${payload}`);
    }
    return entry;
  }

  // 协议层细节（帧、序号、字节数、原始 JSON）只落盘，不进运行记录。
  // 超过上限在 protocol.log 与 .1 之间轮转，避免长期运行无限增长。
  const traceLog = createTraceLog(TRACE_PATH, { maxBytes: TRACE_MAX_BYTES });
  const dailyResources = createDailyResourceStats(path.join(DATA_DIR,'daily-resource-stats.json'));
  function trace(session, line) {
    try {
      const text = `${new Date().toISOString()} [${session.id.slice(0, 8)}] ${line}\n`;
      traceLog.write(text);
      if (process.env.CW_DEBUG === '1') process.stdout.write(text);
    } catch { /* 日志异常不得中断协议处理。 */ }
  }

  function enqueue(session, work, label, { allowPaused = false, priorityTicket = false } = {}) {
    const checkAuth = auth.requestCheck();
    const requestOwner = auth.activePrincipal();
    const expectedOwner = ownership.ownerOf(session.id);
    if (session.queueTail && label) emit(session, 'info', label + '已排队，当前操作结束后执行');
    const generation = session.generation;
    const run = () => {
      checkAuth();
      if (!expectedOwner) throw new AuthError('游戏账号不存在或归属待核对', 403);
      assertRunnableAccount(session.id, expectedOwner);
      if (requestOwner !== null) ownership.assert(session.id, requestOwner);
      if ((!allowPaused && session.paused) || session.disconnecting || generation !== session.generation) throw new Error('账号已暂停或断开，已取消排队操作');
      return work();
    };
    const execute = priorityTicket ? run : () => resourcesFor(expectedOwner).job(session.id, run, {independent:true});
    const job = (session.queueTail ?? Promise.resolve()).then(execute, execute);
    session.queueTail = job;
    const clear = () => { if (session.queueTail === job) session.queueTail = null; };
    job.then(clear, clear);
    return job;
  }

  function loadConsoleSettings(id, previousRevision = 0) {
    const store = loadStore(), account = store.accounts.find(row => row.id === id);
    const owner = tenantLayout(DATA_DIR) ? ownership.assignedOwnerOf(id) : undefined;
    const entry = loadRecoverableAutomationSettings(id, {
      file:settingsFile(owner),
      previouslySaved: previousRevision > 0,
      knownAccounts: store.accounts.filter(row => owner === undefined || ownership.assignedOwnerOf(row.id) === owner).map(row => row.id),
    });
    if (entry.recovery && account?.automation?.enabled === true) {
      account.automation = { ...account.automation, enabled:false };
      saveStore(store);
    }
    return entry;
  }

  function newSession(id) {
    const account = loadStore().accounts.find(account => account.id === id);
    if (account) rememberLogName(account);
    const saved = account?.automation;
    let detailed, compatibilityError = null;
    try { detailed = loadConsoleSettings(id); }
    catch (error) {
      if (error.code !== 'SETTINGS_INCOMPATIBLE') throw error;
      compatibilityError = error;
      detailed = { settings:newAccountSettings(saved), revision:0, savedAt:null };
    }
    const preferences = detailed.revision || compatibilityError ? detailed.settings : saved?.optInDefaults ? newAccountSettings(saved) : null;
    return {
      id,
      preferences,
      preferencesRevision: detailed.revision,
      preferencesSavedAt: detailed.savedAt,
      settingsCompatibilityError: compatibilityError,
      settingsRecovery: detailed.recovery ?? null,
      cityWarAssignment: detailed.cityWarAssignment ?? null,
      cityWarAssignmentTimer: null,
      paused: saved?.paused === true,
      loginBlocked: saved?.loginBlocked === true,
      loginRecovery: saved?.loginBlocked ? pendingKickRecovery(saved.loginRecovery) : null,
      pauseDrain: null,
      generation: 0,
      client: null,
      connecting: null,
      player: null,
      disconnecting: false,
      pirateAdvance: createPirateAdvanceTask(),
      stages: createStageTask(),
      manualStagePreferences: account?.manualStagePreferences ?? null,
      stageFormationVersion: 0,
      stageFormationSaving: false,
      lineupJob: null,
      challengePacing: createChallengePacing(),
      trials: new Map(),
      heroRaids: new Map(),
      mutualAid: createGuildMutualTask({saveResult:(player, result) => saveGuildMutualResult(id, player, result)}),
      mutualCounter: null,
      busy: null,
      overviewRead: null,
      claiming: null,
      heroJob: null,
      queueTail: null,
      appointmentJob: null,
      residentJobs: new Map(),
      progressionJobs: new Map(),
      log: [],
      logClearBefore: 0,
      logClearAt: 0,
      dailySingle: dailySingleState(),
      loop: {
        running: false,
        rounds: preferences?.loop.rounds ?? saved?.rounds ?? 0,
        completed: 0,
        everyMs: (preferences?.loop.everySeconds ?? saved?.everySeconds ?? 60) * 1000,
        tasks: preferences ? nativeTaskValues(preferences, taskSettings(saved?.tasks)) : taskSettings(saved?.tasks),
        fishingGoldReserve: preferences?.gather.fishingGoldReserve ?? saved?.fishingGoldReserve ?? defaultFishingGoldReserve,
        controller: null, attemptController: null, connectionFailure: null, job: null,
        history: [],
        error: null,
      },
    };
  }

  // 仅限已经审计的不改变游戏状态的读取；换连接/暂停后不可复用旧时隙。
  function readJob(session, work, options) {
    const checkAuth = auth.requestCheck();
    const requestOwner = auth.activePrincipal();
    const expectedOwner = assertRunnableAccount(session.id, requestOwner);
    const client = session.client, generation = session.generation;
    if ((!session.queueTail && !options?.preferWindow) || !client?.connected || !client.interleaveRead) return enqueue(session, work);
    const read = () => client.interleaveRead(() => {
      checkAuth();
      assertRunnableAccount(session.id, expectedOwner);
      if (requestOwner !== null) ownership.assert(session.id, requestOwner);
      if (session.paused || session.disconnecting || generation !== session.generation || session.client !== client || !client.connected) throw new Error('账号连接已变化，请刷新后再试');
      return work();
    }, options);
    return resourcesFor(expectedOwner).job(session.id, read);
  }

  const lineupReadLogAt = new WeakMap();
  const lineupReadOptions = { acquireTimeout:5000, preferWindow:true, replyGraceMs:2000, allowedRequests:new Set([
    'GetFormationRequest','OnWaterRequest','AllHeroRequest','AllPetRequest',
  ]) };
  const lineupEditorOptions = { ...lineupReadOptions, allowedRequests:new Set([
    ...lineupReadOptions.allowedRequests, 'MyFormationPresetRequest', 'MyFleetsRequest',
  ]) };
  const lineupSaveOptions = { ...lineupReadOptions, allowedRequests:new Set([
    'GetFormationRequest', 'AllHeroRequest', 'MyFormationPresetRequest', 'OnWaterRequest', 'SaveFormationRequest',
  ]) };
  const petRoomReadOptions = { ...lineupReadOptions, allowedRequests:new Set(['OnWaterRequest','AllPetRequest']) };
  const petRoomWriteOptions = { ...petRoomReadOptions, allowedRequests:new Set([...petRoomReadOptions.allowedRequests,petRoomChangeRequest]) };
  function readLineupJob(session, res, route, work, options = lineupReadOptions) {
    const started = performance.now(), samples = [];
    let entered;
    return readJob(session, () => {
      entered = performance.now();
      return measureGameRequests(work, sample => samples.push(sample));
    }, options).finally(() => {
      const now = performance.now(), total = Math.round(now-started), queue = Math.round((entered ?? now)-started);
      const sum = (field, outcome) => Math.round(samples.reduce((ms, row) =>
        (!outcome || row.outcome === outcome) ? ms + row[field] : ms, 0));
      const wire = sum('wireQueueMs'), game = sum('sentWaitMs','reply'), noReply = sum('sentWaitMs','no-reply');
      if (!res.headersSent && !res.destroyed) {
        res.setHeader('Server-Timing', `queue;dur=${queue}, wire;dur=${wire}, game;dur=${game}, no-reply;dur=${noReply}, total;dur=${total}`);
      }
      if (total < 1000 || now - (lineupReadLogAt.get(session) ?? -Infinity) < 30000) return;
      lineupReadLogAt.set(session, now);
      emit(session, 'info', `阵容读取耗时 · 排队 ${queue} ms · 发包前 ${wire} ms · 游戏回包 ${game} ms`
        + (samples.some(row=>row.outcome==='no-reply') ? ` · 等待未回包 ${noReply} ms` : '') + ` · 总耗时 ${total} ms`,
      { diagnostic:route + '\n' + samples.map(row=>row.name + ' · ' + row.outcome + ' · ' + Math.round(row.sentWaitMs) + ' ms').join('\n') });
    });
  }

  async function cachedGuildRoster(session, options = {}) {
    const { client, player, generation } = session;
    const world = exactAutomationId(player?.worldId), role = exactAutomationId(player?.playerId);
    const guild = exactAutomationId(player?.guildId), epoch = client?.connectionEpoch;
    if (options.background && (!guild || !stageFormationReady(session))) return;
    if (!world || !role || !stageFormationReady(session)) throw Error('请先连接当前账号，再读取盟友名单');
    const current = () => !closing && stageFormationReady(session) && session.client === client && session.player === player &&
      session.generation === generation && client.connectionEpoch === epoch && exactAutomationId(player.worldId) === world &&
      exactAutomationId(player.playerId) === role && exactAutomationId(player.guildId) === guild;
    const scope = { key:JSON.stringify([world, role, guild]), client, epoch, generation, current };
    const roster = await guildRosters.read(session, scope, () => readJob(session, () => {
      if (!current()) throw Error('角色或联盟已变化，请重新读取盟友名单');
      return readGuildMembers(client, loadConfigSafe(), player, { timeout:10_000, current });
    }, { acquireTimeout:5_000 }), options);
    if (!roster) return;
    if (!current()) throw Error('角色或联盟已变化，请重新读取盟友名单');
    return { ...roster, guildId:guild, reason:redactText(roster.reason ?? ''), refreshError:redactText(roster.refreshError) };
  }

  function queueManualAction(session, work, label, options) {
    const queue = session.manualPriorityQueue ??= createManualPriorityQueue();
    const checkAuth = auth.requestCheck(), owner = assertRunnableAccount(session.id,auth.activePrincipal());
    const generation = session.generation;
    return queue.schedule(run => enqueue(session,run,label,{priorityTicket:true}), () => resourcesFor(owner).job(session.id, () => {
      checkAuth();
      assertRunnableAccount(session.id,owner);
      if (closing || session.paused || session.disconnecting || session.generation !== generation)
        throw Error('账号已暂停或断开，已取消手动操作');
      return work();
    }, {independent:true}), options);
  }

  async function manualGuildTechJob(session, work) {
    const checkAuth = auth.requestCheck(), requestOwner = auth.activePrincipal();
    const owner = assertRunnableAccount(session.id, requestOwner);
    const {client, player, generation} = session, epoch = client.connectionEpoch;
    const current = () => {
      checkAuth();
      assertRunnableAccount(session.id,owner);
      return !closing && session.client === client && session.player === player && session.generation === generation &&
        client.connectionEpoch === epoch && client.connected && !session.paused && !session.disconnecting && !session.loginBlocked;
    };
    const result = await resourcesFor(owner).job(session.id, () => client.interleaveGuildTech(async () => {
      if (!current()) throw Error('账号已变化，请刷新科技后重试');
      return work(current);
    }, {whileCurrent:current}));
    if (!result) throw Error('账号已变化，请刷新科技后重试');
    return result;
  }

  function manualActionJob(session, work, label, id, guildTech = false) {
    const schedule = action => guildTech ? manualGuildTechJob(session,action) : queueManualAction(session,action,label);
    if (!id) return schedule(work);
    const owner = assertRunnableAccount(session.id,auth.activePrincipal());
    const generation = session.generation;
    let revision = 0, latest, review, reviewTarget;
    let reply;
    const early = new Promise(resolve => { reply = resolve; });
    const publish = (status, result) => {
      if (latest?.status === 'confirmed' && status !== 'confirmed') return latest;
      const title = result?.label || result?.reason || label || '手动操作';
      const message = redactText(result?.actualCost != null && result.note ? title + ' · ' + result.note : title).slice(0,240);
      if (latest?.status === status && latest.message === message) return latest;
      latest = { id,revision:++revision,status,message };
      if (status === 'confirmed') session.worldReadRevision = (session.worldReadRevision ?? 0) + 1;
      if (generation === session.generation) {
        const payload = `event: manual-operation\ndata: ${JSON.stringify(latest)}\n\n`;
        const events = session.manualOperationEvents ??= new Map();
        events.delete(id);
        events.set(id,{owner,generation,payload,at:Date.now()});
        if (events.size > 16) events.delete(events.keys().next().value);
        for (const stream of streams) if (stream.account === session.id && stream.owner === owner) writeStream(stream,payload);
      }
      return latest;
    };
    const withStatus = (outcome, status) => ({...outcome,operation:publish(status,outcome)});
    const stateOf = result => result?.pending || ['unknown','pending','unconfirmed'].includes(result?.status) ? 'pending'
      : result?.ok === true || result?.status === 'confirmed' ? 'confirmed'
      : result?.ok === false || result?.skipped ? 'failed' : 'confirmed';
    const flow = {
      id,
      pending(result, verify) {
        review = verify;
        reviewTarget = {client:session.client,player:session.player,epoch:session.client?.connectionEpoch};
        reply(withStatus(result,'pending'));
      },
      confirmed(result) { reply(withStatus(result,'confirmed')); },
    };
    const followUp = () => {
      const {client,player,epoch} = reviewTarget;
      const current = () => !closing && !session.paused && !session.disconnecting && session.generation === generation &&
        session.client === client && session.player === player && client?.connected && client.connectionEpoch === epoch &&
        logOwner(session.id) === owner;
      const delays = [0,1500,4000,10000];
      const check = index => {
        if (index >= delays.length || !current()) return;
        setTimeout(async () => {
          if (!current()) return;
          try {
            const outcome = await readJob(session,() => current() ? review() : undefined);
            if (current() && outcome && stateOf(outcome) !== 'pending') {
              if (stateOf(outcome) === 'confirmed') notifyWorldUpdated(session);
              publish(stateOf(outcome),outcome);
              return;
            }
          } catch { /* 待核验凭据保留在账本。 */ }
          check(index+1);
        },delays[index]).unref();
      };
      check(0);
    };
    publish('queued');
    const done = schedule(async guard => {
      publish('running');
      return work(guard,flow);
    }).then(result => {
      const status = stateOf(result), response = withStatus(result,status);
      if (status === 'pending' && review) followUp();
      return response;
    }, error => {
      if (latest?.status !== 'pending' || error.notSent) publish('failed',{reason:error.message});
      if (latest?.status === 'pending' && review) followUp();
      throw error;
    });
    return Promise.race([done,early]);
  }

  // Share identical clicks until this account's queued operation has finished.
  function progressionJob(session, account, key, label, action, { read = false, connectedOnly = false,
    manualShop = false, manual = false, operationId, guildTech = false, readOptions,
  } = {}) {
    if (!session.progressionJobs.has(key)) {
      const generation = session.generation;
      const shortTech = guildTech && session.player && session.client?.connected && session.client.interleaveGuildTech;
      const schedule = read ? work => readJob(session,work,readOptions)
        : manual || manualShop || shortTech ? work => manualActionJob(session,work,label,operationId,shortTech)
        : work => enqueue(session,work,label);
      const clear = () => { if (session.progressionJobs.get(key) === job) session.progressionJobs.delete(key); };
      const job = schedule(async (guard,flow) => {
        try {
          const client = connectedOnly ? session.client : await ensureConnected(session, account);
          if (connectedOnly && (!client?.connected || !session.player)) throw Error('请连接当前账号后同步活动状态');
          const enabled = () => (guard?.() ?? true) && session.client === client && client.connected && !session.paused && generation === session.generation;
          if (!enabled()) throw new Error('账号连接已变化，请刷新后再试');
          return await action(client, enabled, flow);
        } finally { clear(); }
      });
      session.progressionJobs.set(key, job);
      job.catch(clear);
    }
    return session.progressionJobs.get(key);
  }

  function sessionFor(id) {
    if (!sessions.has(id)) {
      const session = newSession(id);
      sessions.set(id, session);
      scheduleCityWarAssignmentEnd(session);
      try {
        const audit = JSON.parse(fs.readFileSync(factoryReportFile(id), 'utf8'));
        if (audit.lines?.length) emit(session, 'info', '上次工厂检查 · ' + audit.time, { diagnostic: audit.lines.join('\n') });
      } catch { /* 新账号没有历史核对记录 */ }
    }
    return sessions.get(id);
  }

  function usageFor(session) {
    return createUsageLedger(session.id, { now: () => Date.now() + (session.client?.serverClockOffsetMs ?? 0) });
  }

  function fleetEditBlock(session, client, buildingId) {
    const worldId = exactAutomationId(session.player?.worldId);
    const records = readFleetPlanRecords(usageFor(session), worldId, [buildingId]);
    if (Object.values(records).some(({ details }) => details?.kind === 'worldBossLineup'
      && details.buildingId === buildingId && details.role?.worldId === worldId)) return '世界Boss出战前的阵容尚待恢复';
    return fleetRecordReason(records, buildingId, worldId)
      || dispatchReservationReason(client, settingsView(session).settings, 'manualFormation', buildingId, { ignoreOwners:['maintenance'] });
  }

  function activeCityWarAssignment(session) {
    const assignment = session.cityWarAssignment, client = session.client;
    if (session.paused || !client?.connected || !cityWarAssignmentMatchesPlayer(assignment, session.player) ||
        cityWarAssignmentExpired(assignment, session.player, client)) return null;
    const window = client.observedCityWarWindow;
    if (window?.epoch === client.connectionEpoch && window?.player === session.player &&
        (window.startTime !== assignment.startTime || window.endTime * 1000 <= rewardClock(client))) return null;
    return assignment;
  }

  function currentPreferences(session) {
    return applyCityWarAssignment(session.preferences, activeCityWarAssignment(session));
  }

  function changeCityWarAssignmentWindow(session, next, reason) {
    const stored = loadConsoleSettings(session.id, session.preferencesRevision);
    if (!stored.cityWarAssignment || JSON.stringify(stored.cityWarAssignment) !== JSON.stringify(session.cityWarAssignment)) {
      if (stored.revision !== session.preferencesRevision) adoptPreferences(session, stored);
      return;
    }
    adoptCityWarAssignment(session, saveAutomationSettings(session.id, stored.settings, { revision: stored.revision, cityWarAssignment: next }));
    emit(session, 'info', reason, { cityWarSettingsChanged: true });
  }

  function adoptCityWarAssignment(session, entry) {
    if (JSON.stringify(session.preferences) !== JSON.stringify(entry.settings)) return adoptPreferences(session, entry);
    const assignment = entry.cityWarAssignment ?? null;
    const changed = JSON.stringify(session.cityWarAssignment) !== JSON.stringify(assignment);
    session.cityWarAssignment = assignment;
    if (changed) session.client?.emit('fleetScanSettingsChanged');
    session.preferencesRevision = entry.revision;
    session.preferencesSavedAt = entry.savedAt;
    scheduleCityWarAssignmentEnd(session);
  }

  function scheduleCityWarAssignmentEnd(session) {
    clearTimeout(session.cityWarAssignmentTimer);
    session.cityWarAssignmentTimer = null;
    const assignment = session.cityWarAssignment;
    if (!assignment) return;
    const client = session.client;
    const end = client?.connected && cityWarAssignmentMatchesPlayer(assignment, session.player)
      ? Math.min(assignment.expiresAt, assignment.endTime * 1000 - (client.serverClockOffsetMs || 0)) : assignment.expiresAt;
    session.cityWarAssignmentTimer = setTimeout(() => {
      if (session.cityWarAssignment !== assignment) return;
      if (!cityWarAssignmentExpired(assignment, session.player, session.client)) return scheduleCityWarAssignmentEnd(session);
      try { changeCityWarAssignmentWindow(session, null, '本次城战已结束，已恢复原攻守设置'); }
      catch (error) { emit(session, 'warn', '临时城战记录清理待重试：' + error.message, { cityWarSettingsChanged: true }); }
    }, Math.min(2_147_483_647, Math.max(0, end - Date.now())));
    session.cityWarAssignmentTimer.unref?.();
  }

  function syncCityWarAssignmentWindow(session, instance, body) {
    const assignment = session.cityWarAssignment;
    if (session.client !== instance || !session.player ||
        !Number.isSafeInteger(body?.startTime) || body.startTime <= 0 ||
        !Number.isSafeInteger(body?.endTime) || body.endTime <= body.startTime) return;
    instance.observedCityWarWindow = { player: session.player, epoch: instance.connectionEpoch, startTime: body.startTime, endTime: body.endTime };
    if (!cityWarAssignmentMatchesPlayer(assignment, session.player)) return;
    try {
      const expiresAt = Math.ceil(body.endTime * 1000 - (instance.serverClockOffsetMs || 0));
      if (body.startTime !== assignment.startTime || expiresAt <= Date.now() || cityWarAssignmentExpired(assignment, session.player, instance)) {
        changeCityWarAssignmentWindow(session, null, '城战时段已结束或切换，已恢复原攻守设置');
      } else if (body.endTime !== assignment.endTime) {
        changeCityWarAssignmentWindow(session, { ...assignment, endTime: body.endTime, expiresAt }, '已按服务器时间更新临时城战设定的结束时刻');
      }
    } catch (error) { emit(session, 'warn', '临时城战时段同步失败：' + error.message); }
  }

  function adoptPreferences(session, entry) {
    const reconnectChanged = JSON.stringify(session.preferences?.reconnect) !== JSON.stringify(entry.settings.reconnect);
    const activityChanged=JSON.stringify([session.preferences?.activityAutomation,session.preferences?.appointments,session.preferences?.guildShip])
      !==JSON.stringify([entry.settings.activityAutomation,entry.settings.appointments,entry.settings.guildShip]);
    const factoryChanged = JSON.stringify([session.preferences?.loop.world, session.preferences?.factory]) !==
      JSON.stringify([entry.settings.loop.world, entry.settings.factory]);
    const mineChanged = JSON.stringify(session.preferences?.chipMine) !== JSON.stringify(entry.settings.chipMine);
    const dispatchChanged = JSON.stringify([session.preferences?.treasure, session.preferences?.cityWar, session.preferences?.fleetDispatch, session.cityWarAssignment])
      !== JSON.stringify([entry.settings.treasure, entry.settings.cityWar, entry.settings.fleetDispatch, entry.cityWarAssignment ?? null]);
    const recheckChanged = session.preferences?.loop?.unavailableCheckMinutes !== entry.settings.loop.unavailableCheckMinutes;
    const worldBossChanged = JSON.stringify(session.preferences?.worldBoss) !== JSON.stringify(entry.settings.worldBoss);
    const pirateAutoChanged = (session.preferences?.pirateHunt?.autoAdvance === true) !== entry.settings.pirateHunt.autoAdvance;
    const stopSingleMutual = singleMutualSettingsChanged(session.preferences, entry.settings);
    const mutualChanged = JSON.stringify([session.preferences?.guildMutual, session.preferences?.guildMutualOnce]) !==
      JSON.stringify([entry.settings.guildMutual, entry.settings.guildMutualOnce]);
    const shopSweepChanged = JSON.stringify(session.preferences?.shopSweep) !== JSON.stringify(entry.settings.shopSweep);
    const adShopChanged = JSON.stringify([session.preferences?.schedule.adShop, session.preferences?.activityAutomation.adRewards, session.preferences?.ads]) !==
      JSON.stringify([entry.settings.schedule.adShop, entry.settings.activityAutomation.adRewards, entry.settings.ads]);
    cancelAdWaits(session.client);
    session.preferences = entry.settings;
    if (entry.recovery && entry.recovery.id !== session.settingsRecovery?.id) {
      stopLoop(session, '配置待恢复，结束托管');
      emit(session, 'warn', entry.recovery.message);
    }
    session.settingsRecovery = entry.recovery ?? null;
    session.cityWarAssignment = entry.cityWarAssignment ?? null;
    if (reconnectChanged) {
      session.reconnect?.refresh();
      if (!entry.settings.reconnect.enabled || !entry.settings.reconnect.reclaimAfterKick) saveKickRecovery(session, null);
    }
    session.preferencesRevision = entry.revision;
    session.preferencesSavedAt = entry.savedAt;
    session.loop.tasks = nativeTaskValues(entry.settings, session.loop.tasks);
    session.loop.fishingGoldReserve = entry.settings.gather.fishingGoldReserve;
    if (session.client) rewardSchedule(session.client).setUnavailableInterval(entry.settings.loop.unavailableCheckMinutes);
    if (adShopChanged && session.client) rewardSchedule(session.client).clearTask('adShop');
    if (worldBossChanged && session.client) rewardSchedule(session.client).clearTask('worldBoss');
    const everyMs = entry.settings.loop.everySeconds * 1000;
    if (session.loop.everyMs !== everyMs || recheckChanged || shopSweepChanged || worldBossChanged) {
      session.loop.everyMs = everyMs;
      session.client?.emit('loopIntervalChanged');
    }
    if (!session.loop.running) session.loop.rounds = entry.settings.loop.rounds;
    if (factoryChanged) session.client?.emit('factorySettingsChanged');
    if (stopSingleMutual) stopScheduledMutual(session, '单一互助设置已变化，本次互助已停止');
    if (mutualChanged) session.client?.emit('guildMutualSettingsChanged');
    if (activityChanged) {
      session.client?.emit('activitySettingsChanged');
      session.client?.emit('factorySettingsChanged');
      session.activityStatistics=null;
    }
    if (mineChanged) session.client?.emit('chipMineSettingsChanged');
    if (dispatchChanged || recheckChanged) session.client?.emit('fleetScanSettingsChanged');
    scheduleCityWarAssignmentEnd(session);
    if (pirateAutoChanged) {
      session.loop.pirateAdvanceStarted = false;
      session.loop.controlStatus?.delete('pirateHunt.autoAdvance');
      if (!entry.settings.pirateHunt.autoAdvance && session.pirateAdvance.view().source === 'loop')
        session.pirateAdvance.stop('已关闭挂机首杀');
    }
  }

  function syncSavedSettings(session) {
    let saved;
    try { saved = loadConsoleSettings(session.id, session.preferencesRevision); }
    catch (error) {
      if (error.code === 'SETTINGS_INCOMPATIBLE') session.settingsCompatibilityError = error;
      throw error;
    }
    const hadError = session.settingsCompatibilityError;
    session.settingsCompatibilityError = null;
    if (saved.revision && (hadError || saved.revision !== session.preferencesRevision || saved.recovery?.id !== session.settingsRecovery?.id)) {
      adoptPreferences(session, saved);
    }
    return saved;
  }

  function effectiveConsoleSettings(session, editable = false) {
    const saved = syncSavedSettings(session);
    const assignment = activeCityWarAssignment(session);
    const settings = session.preferences ? (editable ? session.preferences : applyCityWarAssignment(session.preferences, assignment)) : settingsFromNative(session.loop.tasks, {
      rounds: session.loop.rounds, everySeconds: session.loop.everyMs / 1000, fishingGoldReserve: session.loop.fishingGoldReserve,
    });
    return { saved, assignment, settings };
  }

  function settingsView(session, { editable = false, account } = {}) {
    const { saved, assignment, settings } = effectiveConsoleSettings(session, editable);
    const baseRevision = createHash('sha256').update(JSON.stringify([session.loop.tasks, session.loop.rounds, session.loop.everyMs, session.loop.fishingGoldReserve])).digest('hex');
    const config = loadConfigSafe();
    const catalog = settingsCatalog(config, {guildAidSeason:guildAidSeason(session.player),client:session.client});
    if (settingsFleetScope(session)) catalog.chipMineOwnGuildIndex = worldGuildShortIndex(session.player?.guildId);
    if (account && stageFormationReady(session)) {
      const info=account.login?.eworldClientInfo, language=account.login?.language;
      catalog.adRecruitConfirmations = Object.fromEntries(['hero','antique'].map(kind=>
        [kind,adRecruitConfirmation(config?.tables,session.player,info,language,kind)]));
    }
    return { settings, revision: saved.revision, savedAt: saved.savedAt, baseRevision, recovery:saved.recovery,
      catalog,
      tasks: automationTasks, rules: settingsUiRules(), usage: usageFor(session).snapshot(), pendingUsage: usageFor(session).pendingCounters(), running: session.loop.running,
      cityWarAssignment: assignment ? { fleets: assignment.fleets, scenarioId: assignment.scenarioId, endTime: assignment.endTime } : null };
  }

  function settingsFleetScope(session) {
    const {client,player} = session;
    const world = exactAutomationId(player?.worldId), actor = exactAutomationId(player?.playerId);
    return client?.connected && !session.paused && !session.disconnecting && world && actor
      ? [session.generation,client.connectionEpoch,world,actor].join(':') : null;
  }

  function rememberSettingsFleets(session, client, fleets) {
    if (session.client !== client || !Array.isArray(fleets)) return;
    const scope = settingsFleetScope(session);
    if (!scope || fleets.some(fleet=>typeof fleet?.buildingId!=='string' || !fleet.buildingId)) return;
    const ids = fleets.map(fleet=>fleet.buildingId).filter(id=>/^[1-9]\d*远征船$/.test(id));
    if (new Set(ids).size !== ids.length) return;
    session.settingsFleets = {client,scope,ids,checkedAt:Date.now()};
  }

  async function readSettingsFleets(session) {
    const client = session.client, scope = settingsFleetScope(session);
    const unknown = {known:false,ids:[]};
    if (!scope) return unknown;
    const active = () => session.client === client && settingsFleetScope(session) === scope;
    const cached = () => {
      const value = session.settingsFleets;
      return active() && value?.client === client && value.scope === scope && Date.now()-value.checkedAt <= 30000
        ? {known:true,ids:value.ids} : null;
    };
    const previous = cached();
    if (previous) return previous;
    const pending = session.settingsFleetRead;
    if (pending?.client === client && pending.scope === scope) return pending.result;
    const read = {client,scope};
    read.result = Promise.resolve().then(()=>readJob(session,async()=>{
      if (!active() || cached()) return;
      const reply = await client.request('MyFleetsRequest',{},'MyFleetsResponse',8000);
      if (active()) rememberSettingsFleets(session,client,reply?.fleets);
    })).catch(()=>{}).then(()=>cached() ?? unknown).finally(()=>{
      if (session.settingsFleetRead === read) session.settingsFleetRead = null;
    });
    session.settingsFleetRead = read;
    return read.result;
  }

  async function readSettingsProtectionGuilds(session) {
    const { client, player } = session, scope = settingsFleetScope(session);
    if (!scope) throw Error('请连接当前角色后读取联盟目录');
    const localKey = () => JSON.stringify([settingsFleetScope(session), player.scenarioId ?? 1, exactAutomationId(player.guildId)]);
    const key = localKey();
    const active = () => session.client === client && session.player === player && localKey() === key;
    const check = () => { if (!active()) throw Error('角色或联盟已变化，请重新读取联盟目录'); };
    let entry = session.settingsProtectionGuilds;
    if (entry?.client !== client || entry.key !== key || entry.until !== null && performance.now() >= entry.until) {
      entry = { client, key, until:null };
      const pending = entry;
      pending.result = Promise.resolve().then(() => readJob(session, async () => {
        check();
        const reply = await client.request('AllGuildAbstractionRequest', {}, 'AllGuildAbstractionResponse', 8000);
        check();
        const cities = loadConfigSafe()?.tables?.[(player.scenarioId || 1)+'_CityCfg']?.data;
        return worldGuildChoices(reply?.guilds,player.guildId,cities);
      }, {acquireTimeout:5000,allowedRequests:new Set(['AllGuildAbstractionRequest'])})).then(data => {
        pending.until = performance.now()+60000;
        return data;
      }, error => {
        if (session.settingsProtectionGuilds === pending) session.settingsProtectionGuilds = null;
        throw error;
      });
      session.settingsProtectionGuilds = pending;
    }
    const data = await entry.result;
    check();
    return data;
  }

  function saveConsoleSettings(session, input, { revision, catalog = null, recoveryId, editable = false }) {
    const saved = syncSavedSettings(session);
    if (revision !== saved.revision) throw new SettingsError({ revision: '设置已在其他页面更新，请重新载入后再保存' });
    const assignment = activeCityWarAssignment(session);
    if (saved.cityWarAssignment && cityWarAssignmentExpired(saved.cityWarAssignment, session.player, session.client)) {
      changeCityWarAssignmentWindow(session, null, '本次城战已结束，已恢复原攻守设置');
      throw new SettingsError({ revision: '临时城战设定已结束，请刷新配置后再保存' });
    }
    const draft = assignment ? saveCityWarAssignmentDraft(validateSettings(input, { catalog }), saved.settings, assignment,
      { projected:!editable }) : null;
    const next = draft?.settings ?? input;
    const prior = saved.settings.cityWar, war = next?.cityWar;
    for (const id of Array.isArray(war?.fleetIds) ? war.fleetIds : []) {
      if (cityWarFleetMode(war, id) !== 'legacy' || war.fleetModes?.[id] === 'inherit' || cityWarFollowFleet(war, id)) continue;
      const direction = war.fleetRoles?.[id];
      if (direction !== 'attack' && direction !== 'defence' || war.fleetTargets?.[id]?.[direction]) continue;
      if (prior.fleetRoles[id] !== direction || prior.fleetTargets[id]?.[direction] || !prior.fleetIds.includes(id))
        throw new SettingsError({ 'cityWar.fleetTargets': '请为' + id + '选择' + (direction === 'attack' ? '进攻' : '防守') + '城市' });
    }
    return saveAutomationSettings(session.id, next, { revision, catalog, recoveryId, cityWarAssignment: draft ? draft.assignment : undefined });
  }

  function lineupPresetsView(session) {
    const { settings, revision, baseRevision } = settingsView(session);
    const { phase, pending, reason, transactionId } = readLineupRuntime(session.id);
    const presets = settings.lineups.presets;
    const config = presets.length ? loadConfigSafe() : null;
    const roster = config && stageFormationReady(session) ? watchProductionTimings(session.client, loadConfigSafe).heroes() ?? [] : [];
    const catalog = config ? getLineupCatalog(config, roster) : { heroes: [], formations: [] };
    const heroIds = new Set(presets.flatMap(row => row.formation.heroPositions.map(slot => slot.heroId)));
    const presetIds = new Set(presets.map(row => row.formation.presetId));
    const preview = { heroes: catalog.heroes.filter(hero => heroIds.has(hero.heroId)),
      formations: catalog.formations.filter(formation => presetIds.has(formation.presetId)) };
    return { ...settings.lineups, revision, baseRevision, preview, ready: stageFormationReady(session),
      busy: Boolean(session.lineupJob), recovery: { phase, pending, reason, transactionId } };
  }

  function lineupConnection(session, client, player = session.player) {
    const epoch = client.connectionEpoch;
    const identity = () => {
      try { return lineupRole(player); } catch { return null; }
    };
    const role = identity();
    return () => {
      const current = identity();
      return client.connected && client.connectionEpoch === epoch && session.client === client && session.player === player &&
        (!role || current?.playerId === role.playerId && current?.worldId === role.worldId);
    };
  }

  function trackLineupJob(session, work) {
    const job = Promise.resolve().then(work);
    session.lineupJob = job;
    const clear = () => {
      if (session.lineupJob === job) session.lineupJob = null;
    };
    job.then(clear, clear);
    return job;
  }

  function pendingLineupJob(session) {
    if (!session?.lineupJob) return null;
    try { return readLineupRuntime(session.id).pending ? session.lineupJob : null; }
    catch { return session.lineupJob; }
  }

  function sessionLineupExecutor(session, client, presetId) {
    const generation = session.generation;
    const canRestore = lineupConnection(session, client);
    const checkAuth = auth.requestCheck();
    const execute = createLineupExecutor(client, { accountId: session.id, presetId,
      getPlayer: () => session.player, getSettings: () => session.preferences, getConfig: loadConfigSafe, canRestore,
      enabled: () => { checkAuth(); return canRestore() && !session.paused && !session.disconnecting && session.generation === generation; },
      onPhase: event => {
        if (event.phase === 'idle' && event.transactionId) session.stageFormationVersion++;
        if (['pending', 'conflict'].includes(event.phase)) emit(session, 'warn', event.reason || '阵容待恢复');
      },
    });
    return (work, context) => trackLineupJob(session, () => execute(work, context));
  }

  async function recoverSessionLineup(session, client, { resolution, expectedTransactionId, enabled = () => true } = {}) {
    const canRestore = lineupConnection(session, client);
    const result = await trackLineupJob(session, () => recoverLineup(client, {
      accountId: session.id, role: lineupRole(session.player), resolution, expectedTransactionId,
      canRestore: () => canRestore() && enabled(),
    }));
    if (!result.pending) {
      session.stageFormationVersion++;
      emit(session, 'info', resolution === 'keep' ? '已保留当前游戏阵容' : '原阵容已恢复');
    }
  }

  function manualLineupId(session, payload) {
    const id = payload.lineupPresetId === undefined ? '' : payload.lineupPresetId;
    selectedSavedLineup(settingsView(session).settings, { presetId: id });
    return id;
  }

  function manualLineupIds(session, payload) {
    const settings = settingsView(session).settings;
    if (Array.isArray(payload.lineupPresetIds)) {
      const ids = [];
      for (const raw of payload.lineupPresetIds) {
        if (typeof raw !== 'string' || !raw) continue;
        if (!ids.includes(raw)) {
          selectedSavedLineup(settings, { presetId: raw });
          ids.push(raw);
        }
      }
      return ids;
    }
    const single = manualLineupId(session, payload);
    return single ? [single] : [];
  }

  function saveLineupPreferences(session, payload, change) {
    const current = settingsView(session);
    if (payload.revision !== current.revision || !current.revision && payload.baseRevision !== current.baseRevision) {
      throw new SettingsError({ revision: '账号配置已变化，请刷新阵容后再保存' });
    }
    change(current.settings.lineups, current.settings);
    const entry = saveConsoleSettings(session, current.settings, { revision: current.revision, catalog: current.catalog });
    adoptPreferences(session, entry);
    return lineupPresetsView(session);
  }

  async function refreshFleetReservations(session,settings) {
    await refreshCityWarReservations(session.client,protocolFor(session.client),loadConfigSafe(),session.player,()=>currentPreferences(session)??settings);
  }
  function actionGuard(session, client) {
    const generation = session.generation;
    return createActionGuard(client, () => session.preferences, usageFor(session), {
      player: session.player,
      enabled: () => !session.paused && session.generation === generation && session.client === client && client.connected,
    });
  }

  function factoryReportFile(id) {
    return path.join(DATA_DIR, 'factory-report-' + encodeURIComponent(id) + '.json');
  }

  function reconnectFor(session) {
    if (!session.reconnect) session.reconnect = createReconnectController({
      setTimer:reconnectTimers.setTimer,clearTimer:reconnectTimers.clearTimer,random:reconnectTimers.random,now:reconnectTimers.now,
      getSettings:()=>session.preferences?.reconnect,
      save: recovery => saveKickRecovery(session, recovery),
      allowed:()=>!session.paused && session.loop.running && !session.loop.controller?.signal.aborted && !session.client?.connected,
      connect:async valid=>{
        if(!valid()) throw Error('恢复已取消');
        const store=loadStore(), account=store.accounts.find(a=>a.id===session.id);
        if(!account) throw Object.assign(Error('账号已移除'),{recoverable:false});
        const job=withResourceSource('automation', () => connect(session,account,{recoveryValid:valid}));
        const client=session.client;
        try {
          await job;
          if(!valid()||session.paused||session.loop.controller?.signal.aborted||!session.preferences?.reconnect?.enabled||
            (session.loop.connectionFailure?.kind==='kicked'&&!session.preferences.reconnect.reclaimAfterKick)){
            if(session.client===client)client?.stop();
            return false;
          }
          if(session.client!==client||!client?.connected||!session.player)throw Error('游戏连接尚未恢复');
          return true;
        } catch(error) {
          if(session.client===client)client?.stop();
          throw error;
        }
      },
      report:message=>emit(session,'info',message),
    });
    return session.reconnect;
  }
  function wire(session, instance) {
    if (sceneLedgers) bindSceneVerification(instance,{account:session.id,
      player:()=>session.client===instance ? session.player : null,usage:()=>usageFor(session),ledgers:sceneLedgers});
    watchBasePushes(instance);
    watchProductionTimings(instance, loadConfigSafe);
    instance.on('request-sent', ({ name, body }) => {
      if (session.client !== instance || !session.player || session.paused) return;
      try {
        dailyResources.noteSent(session.id, session.player, instance, name, body, Date.now() + (instance.serverClockOffsetMs ?? 0),
          request => usageFor(session).recentDiamondCost(request));
      } catch { /* 关联用量失败不影响请求。 */ }
    });
    instance.on('message', ({name,body}) => {
      if (name === 'MyFleetsResponse') rememberSettingsFleets(session,instance,body?.fleets);
      if (name === 'WarDeclarationResponse' || name === 'SCCityWarTime') syncCityWarAssignmentWindow(session, instance, body);
      if (name === 'SCFormationUpdate' && session.client === instance) session.stageFormationVersion++;
      if (session.client === instance && session.player && !session.paused &&
        ['AllResourceResponse','SCUpdateResource','AllItemResponse','SCUpdateItem','SCPlayerExpUpdate'].includes(name)) {
        try {
          const config = name === 'AllItemResponse' || name === 'SCUpdateItem' ? loadConfigSafe() : null;
          dailyResources.observe(session.id,session.player,instance,name,body,config,Date.now()+(instance.serverClockOffsetMs??0));
        } catch { /* 统计异常不影响游戏消息处理 */ }
      }
      if(name==='RecruitInfoResponse')instance.freeRecruitTimes={hero:body.hero?.freeEndTimeSeconds,antique:body.antique?.freeEndTimeSeconds};
      if(name==='RecruitStartResponse'||name==='AntiqueRecruitResponse'){
        instance.freeRecruitTimes??={};instance.freeRecruitTimes[name==='RecruitStartResponse'?'hero':'antique']=body.recruitData?.freeEndTimeSeconds;
      }
      if (name === 'OnWaterResponse') {
        instance.adRecruitToday = { day: beijingDay(rewardClock(instance)), adv: body.adv };
      }
      if (name === 'SCServerTimeChanged' || name === 'SCDailyTaskReset') instance.adRecruitToday = null;
      if (name === 'TradeInfoResponse') {
        const arrival = body.cargo?.moveEndTime, event = instance.tradeWindow;
        instance.merchantShip = event?.period === body.period && Number.isSafeInteger(arrival) && arrival >= 0
          ? { period: body.period, startTime: event.startTime, arrival, checkedAt: Math.floor(rewardClock(instance) / 1000) }
          : null;
      }
      if (name === 'TreasureLootStatsResponse') recordTreasureRewards(instance, body);
    });
    instance.on('login',()=>{session.loop.controlStatus=new Map();});
    watchFreeRewardClock(instance);
    watchTreasureTravel(instance);
    watchFleetMaintenance(instance);
    watchCityWarSpeed(instance);
    watchGuildShipActivity(instance);
    instance.on('message', ({ name }) => {
      if (name === 'SCGuildShipActivity') session.activityStatistics = null;
    });
    // 任务已停或关闭自动派遣时也处理返航。合并同一批推送，进入账号原有的串行队列。
    let settlementTimer=null, settlementBusy=false, settlementDirty=false;
    const current=()=>session.client===instance && instance.connected && session.player && !session.paused;
    const fleetMapChanged = () => {
      if (!current()) return;
      invalidateWorldOverviewDisplay(session);
      for (const stream of streams) {
        if (stream.account === session.id) writeStream(stream, 'event: fleets-changed\ndata: {}\n\n');
      }
    };
    function scheduleSettlement(){
      if(!current())return;
      settlementDirty=true;
      if(settlementTimer||settlementBusy)return;
      settlementTimer=setTimeout(()=>{
        settlementTimer=null;
        if(!current())return;
        settlementBusy=true;
        withResourceSource('automation', () => enqueue(session,async()=>{
          settlementDirty=false;
          if(current()) {
            const ledger = usageFor(session);
            const settled = await checkFleetSettlement(instance,session.player,ledger,{afterPush:true});
            if (settled.length) fleetMapChanged();
            for (const row of settled) if (row.timedOut && current()) {
              emit(session, 'info', row.buildingId + ' · ' + row.reason,
                { taskKey: row.kind === 'manualFleetSpeed' ? '舰队调度'
                  : fleetSpeedControlKey(row.kind === 'cityWarSpeed' ? 'cityWar' : 'treasure', row) });
            }
            if (current()) {
              const report=entry=>emit(session,entry.ok?'info':'warn',entry.label+' · '+(entry.reason||entry.error),{taskKey:'worldBoss'});
              if(readWorldBossAutoBatch(ledger)){
                if(!session.loop.running||!session.preferences?.worldBoss?.enabled)
                  await recoverWorldBossAutoBatch(instance,session.player,ledger,{enabled:current,report});
              }else await recoverWorldBossLineups(instance,session.player,ledger,{enabled:current,report});
            }
          }
        })).catch(error=>{if(current())emit(session,'warn','舰队归队状态待核对：'+error.message);}).finally(()=>{
          settlementBusy=false;
          if(settlementDirty&&current())scheduleSettlement();
        });
      },250);
      settlementTimer.unref?.();
    }
    instance.on('message',({name,body})=>{
      if(name==='SCNewCampaignReport')invalidateFleetReports(instance);
      if(name==='SCMyFleetUpdate' && body?.fleets?.length)fleetMapChanged();
      if((name==='TrialRaidInfoResponse'||name==='SCTrialRaidUpdate'&&Object.hasOwn(body?.raid??{},'passedStage'))&&current())
        rememberTrialStage(session.player,body?.raid);
      if(['SCNewCampaignReport','SCMyFleetUpdate','SCWorldBossCampaignEnd','SCRadarEventState','SCPirateCampaignEnd','SCPirateKillRecordUpdate',
        'SCResFieldCampaignBegin','SCResFieldCampaignEnd','SCResFieldInfo'].includes(name))scheduleSettlement();
    });
    const lineupRecoveryTimer=setInterval(()=>{
      if(!current())return;
      try {
        const worldId = exactAutomationId(session.player.worldId), playerId = exactAutomationId(session.player.playerId);
        const ledger=usageFor(session);
        if (readWorldBossAutoBatch(ledger)||fleetRecoveryNeeded(ledger, { worldId, playerId })) scheduleSettlement();
      } catch(error) {emit(session,'warn','舰队待确认记录读取失败：'+error.message);}
    },15000);
    lineupRecoveryTimer.unref?.();
    instance.on('close',()=>{clearInterval(lineupRecoveryTimer);clearTimeout(settlementTimer);settlementTimer=null;settlementDirty=false;});
    instance.on('message', ({ name, body }) => {
      if (session.client === instance && session.player && name === 'SCVipUpdate' && Number.isSafeInteger(body.vipLevel)) {
        session.player.vip = { ...session.player.vip, vipLevel: body.vipLevel, vipExp: body.vipExp };
      }
      if (session.client === instance && session.player && name === 'SCForgeLevelUpdate') {
        session.player.forgeLevel = body.forgeLevel; session.player.forgeExp = body.forgeExp;
      }
      if (session.client === instance && ['SCGuildAidHelp', 'SCGuildAidRemove', 'SCGuildAidNew'].includes(name) && (body?.type ?? 0) === 0) {
        for (const stream of streams) if (stream.account === session.id) writeStream(stream,'event: guild-aid-changed\ndata: {}\n\n');
      }
      if (session.client === instance && session.player) {
        if (name === 'SCJoinGuild' || name === 'SCLeaveGuild') {
          session.player.guildId = name === 'SCJoinGuild' ? body.guildId : 0;
          guildRosters.invalidate(session);
        }
      }
      // The loop keeps a reference to this login's player object. Update it in place
      // so crossing an unlock level takes effect without restarting the console.
      if (name === 'SCPlayerExpUpdate' && session.client === instance && session.player && body.level > 0) {
        if (session.player.level !== body.level) {
          for (const key of ['adShop', 'weekPass', 'trialSweep', 'dailyRewards', 'chests', 'comicDrama', 'tournamentDailyGift']) rewardSchedule(instance).clearTask(key);
        }
        session.player.level = body.level;
        session.player.exp = body.exp;
      }
      if (name === 'SCVipUpdate' && session.client === instance && session.player) {
        Object.assign(session.player.vip ??= {}, { vipLevel: body.vipLevel, vipExp: body.vipExp });
      }
      rememberTournament(instance, name, body);
      rememberGrowthPacks(instance, name, body);
      if (name === 'SCAllActivity' || name === 'SCNewbieActivityUpdate') {
        // 空活动的 startTime=0 位于协议原型上，保留默认值才能区分未开放与未同步。
        instance.newbieActivity = rewardData(body.newbieActivity);
        // 目录按实际推送判断缺项，礼包跨日结算使用自己的日期标记。
        const pushDay = Math.floor(((Date.now() + (instance.serverClockOffsetMs || 0)) / 1000 + 28800) / 86400);
        instance.newbiePushDay = name === 'SCAllActivity' || instance.newbieActivity != null ? pushDay : null;
        if (name === 'SCAllActivity') instance.festivalPushDay = Array.isArray(body.festivalActivities) ? pushDay : null;
      }
      if(name==='SCActivityActiveScoreUpdate'){
        const activity=instance.festivals?.find(row=>exactAutomationId(row.activityId)===exactAutomationId(body.activityId));
        const data=activity?.subActivity?.find(sub=>sub.subActivityType===11)?.dailyActive;
        if(data)data.activeScore=body.activeScore;
      }
      if (name === 'SCAllActivity' || name === 'SCHeroRaidOpen') rememberHeroRaidPush(instance,name,body);
      if (name === 'SCAllActivity') {
        instance.skinActivity = body.skinActive ? rewardData(body.skinActive) : null;
        instance.openRankActivity = body.openRankActivity ? rewardData(body.openRankActivity) : null;
        instance.festivals = body.festivalActivities ?? [];
        instance.seriesSnapshotDay = Math.floor(((Date.now()+(instance.serverClockOffsetMs||0))/1000+28800)/86400);
        instance.tradeWindow = body.trade ? rewardData(body.trade) : null;
        instance.beautyWindow = body.beauty ? rewardData(body.beauty) : null;
        trace(session,'活动开放状态 '+JSON.stringify({
          newbie:instance.newbieActivity==null?null:{startTime:instance.newbieActivity.startTime,finishTime:instance.newbieActivity.finishTime},
          beauty:instance.beautyWindow==null?null:{period:instance.beautyWindow.period,startTime:instance.beautyWindow.startTime,endTime:instance.beautyWindow.endTime,showEndTime:instance.beautyWindow.showEndTime},
        }));
        trace(session, '节日活动目录 ' + JSON.stringify(instance.festivals.map(row => ({
          type: row.type, start: row.startTime, end: row.endTime, open: row.openTime, close: row.closeTime,
          subs: row.subActivity.map(sub => sub.subActivityType),
        }))));
      }
    });
    instance.on('state', ({ state }) => emit(session, 'state', STATE_TEXT[state] ?? state));
    const recentFrames = [];
    const rememberFrame = (direction, name, seq) => {
      if (['PingRequest', 'PingResponse', 'Ack', 'Nack'].includes(name)) return;
      recentFrames.push({ direction, name, seq });
      if (recentFrames.length > 20) recentFrames.shift();
    };
    instance.on('frame', ({ dir, name, seq, bytes }) => {
      rememberFrame(dir, name, seq);
      trace(session, `${dir === 'out' ? '->' : '<-'} [${name}] seq=${seq} ${bytes.byteLength}B`);
    });
    instance.on('pet-feed-check', detail => trace(session, '海兽投喂核对 ' + JSON.stringify(detail)));
    instance.on('message', ({ seq, name, body }) => {
      rememberFrame('in', name, seq);
      if (name === 'SCClientUpdate' && latestProtocol && session.client === instance && instance.connected &&
        [1, 2].includes(body?.type) && protocolSources.get(instance.protocol)?.signature === latestProtocol?.source.signature) {
        const version = typeof body.version === 'string' && /^\d{1,6}(?:\.\d{1,6}){2,3}$/.test(body.version) ? body.version : null;
        clientUpdateNotice = { signature:latestProtocol.source.signature, version, required:body.type === 2, receivedAt:Date.now() };
      }
      const chatPrompt = name === 'PromptResponse'
        && instance.pending?.some(request => request.name === 'SendChatRequest' || request.name === 'PrivateChatSendRequest');
      trace(session, `[${name}] seq=${seq} ${formatTraceMessage(name, chatPrompt ? { prompt: body?.prompt } : body)}`);
    });
    instance.on('pong', ({ latencyMs, offsetMs }) => {
      if (session.client === instance && session.cityWarAssignment) scheduleCityWarAssignmentEnd(session);
      trace(session, `pong ${latencyMs}ms offset=${offsetMs}ms`);
    });
    instance.on('drop', ({ name, reason }) => emit(session, reason === 'duplicate' ? 'info' : 'warn',
      reason === 'duplicate' ? '已忽略服务器重复发送的消息' : '服务器消息序号不连续，已跳过这条消息',
      { diagnostic: name + ' · ' + reason }));
    let decodeDetail = '';
    instance.on('decode-error', event => {
      if (session.client !== instance) return;
      const protocol = protocolFor(instance);
      const protocolSource = protocolSources.get(protocol);
      let snapshot;
      try {
        snapshot = saveProtocolDiagnostic(path.join(DATA_DIR, 'protocol-errors'), event, {
          protocol: { ...protocolSource, typeCount: Object.keys(protocol).length }, runtimeStartedAt: RUN_VERSION, recentFrames,
        });
      } catch (error) {
        trace(session, '保存协议诊断失败：' + redactText(error.message));
      }
      const requests = [...event.pending.map(row => row.name), ...event.watchers];
      decodeDetail = [
        `协议包：${protocolSource?.type ?? '来源待确认'}${protocolSource?.version == null ? '' : ' ' + protocolSource.version}`,
        `报文：${event.header?.name ?? '报文头无效'} · 序号 ${event.header?.seq ?? '—'} · ${event.frameBytes} 字节`,
        '在途请求：' + (requests.join('、') || '无'),
        snapshot ? '诊断记录：data/protocol-errors/' + snapshot : '本次诊断记录未能保存',
      ].join('\n');
      if (event.phase === 'login') {
        emit(session, 'warn', '登录回包解码失败：' + event.error, { diagnostic: decodeDetail });
        decodeDetail = '';
      }
    });
    instance.on('warn', message => {
      const diagnostic = typeof message === 'string' && message.startsWith('服务器消息解码失败：') ? decodeDetail : '';
      decodeDetail = '';
      emit(session, 'warn', message === 'ping timeout' ? '服务器心跳超时，连接可能已经断了' : message,
        diagnostic ? { diagnostic } : undefined);
    });
    instance.on('fatal', ({ reason }) => {
      const message = reason === 'SCChannelExpired' ? '这个账号在别处登录了，本条连接被顶掉' : `连接被服务器中断（${reason}）`;
      instance.fatalCause=reason==='SCChannelExpired'?'kicked':reason==='ResendFailed'?'sequence-gap':'protocol';
      emit(session, 'error', message);
    });
    instance.on('error', (error) => emit(session, 'error', error.message));
    instance.on('close', ({ cause, reason, code } = {}) => {
      if (session.chatView?.client === instance) {
        session.chatView.chat.dispose();
        session.chatView = null;
      }
      if (session.client !== instance) return;
      const loop=session.loop, kind=cause||instance.closeReason||instance.fatalCause||'network';
      const closeCode=Number.isInteger(code)&&code>=1000&&code<=4999?code:null;
      const kindLabel=({kicked:'账号在别处登录', 'heartbeat-timeout':'心跳超时', 'sequence-gap':'服务器消息重传失败',
        protocol:'游戏协议异常', 'login-rejected':'登录被拒绝', stopped:'手动停止'})[kind]
        || ({1000:'对端关闭连接',1001:'对端离开',1006:'网络异常中断',1008:'对端拒绝继续连接',1011:'服务器异常'})[closeCode]
        || '网络连接中断';
      const message=typeof reason==='string'?redactText(reason).replace(/[\u0000-\u001f\u007f]+/g,' ').trim().slice(0,160):'';
      const disconnectReason=[kindLabel,closeCode&&'关闭码 '+closeCode,message&&message!==kindLabel?message:null].filter(Boolean).join(' · ');
      if (kind === 'kicked' && !session.loginBlocked) {
        session.loginBlocked = true;
        try { saveAutomation(session.id, { loginBlocked: true }); }
        catch (error) { emit(session, 'warn', `无法保存顶号后的登录状态：${error.message}`); }
      }
      session.stages.stop('连接已断开'); session.mutualAid.stop('连接已断开');
      for (const task of session.trials.values()) task.stop('连接已断开');
      for (const task of session.heroRaids.values()) task.stop('连接已断开');
      session.pirateAdvance?.stop('连接已断开');
      cancelAdWaits(instance);
      if(loop.running&&!loop.controller.signal.aborted){
        const recoveryKind=kind==='kicked'?'kicked':['network','heartbeat-timeout','sequence-gap'].includes(kind)?'network':null;
        if(recoveryKind&&loop.rounds===0&&session.preferences?.reconnect?.enabled&&
          (recoveryKind!=='kicked'||session.preferences.reconnect.reclaimAfterKick)){
          loop.connectionFailure={kind:recoveryKind,reason:disconnectReason};
          loop.attemptController?.abort();
        }else stopLoop(session,'连接已断开');
      }
      emit(session, 'state', '连接已断开 · '+disconnectReason, { ...(kind==='kicked'?{pauseChanged:true}:{}), disconnectCause:kind,
        ...(closeCode?{closeCode}:{}) });
    });
  }

  // 每次连接把服务端给的昵称/等级/区服写回账号文件，账号列表里就能看到人话标记。
  function confirmConnectedRole(account, player, owner) {
    const roleId = exactAutomationId(player?.playerId ?? player?.id);
    const known = ownership.confirmedRoleOf(account.id);
    const bornWorldId = exactAutomationId(player?.bornWorldId);
    if ((account.roleId && roleId !== account.roleId)
      || (known && (roleId !== known.roleId || bornWorldId && bornWorldId !== known.bornWorldId)))
      throw Error('服务器返回的角色与保存的角色不一致');
    const proof = { id:account.id, roleId, bornWorldId:bornWorldId ?? known?.bornWorldId };
    if (!exactRoleIdentity(proof)) return;
    withFileLock(ACCOUNTS_PATH, () => {
      const store = loadStore();
      const current = store.accounts.find(row => row.id === account.id);
      if (!current || loginIdentity(current) !== loginIdentity(account) || profileWorld(current) !== profileWorld(account))
        throw Error('角色凭据已更新，请重新连接');
      assertRunnableAccount(account.id, owner);
      ownership.claim([account.id], owner, store.accounts, { accounts:[current], proofs:[proof] });
    });
  }

  function persistIdentity(account, player) {
    try {
      withFileLock(ACCOUNTS_PATH, () => {
        const store = loadStore();
        const target = store.accounts.find((entry) => entry.id === account.id);
        if (!target || !ownership.ownerOf(account.id)) return;
        const role = describeRole(player);
        target.lastSeen = { nickname: role?.nickname ?? null, level: role?.level ?? null, power: role?.power ?? null, worldId: role?.worldId ?? null, at: new Date().toISOString() };
        if (!target.label && role?.nickname) target.label = role.nickname;
        saveStore(store);
      });
    } catch {
      /* 回填失败不影响连接 */
    }
  }

  async function loginSession(session, account, { recoveryValid = () => true, resume = false } = {}) {
    const generation = session.generation;
    const manualHandoff = resume || session.loginBlocked;
    const valid = () => session.generation === generation && session.paused === resume && recoveryValid();
    const checkAuth = auth.requestCheck();
    const owner = assertRunnableAccount(account.id, auth.activePrincipal());
    if (resume) {
      await session.pauseDrain;
      checkAuth();
      if (!valid()) throw Error('恢复托管已取消');
    }
    if (session.client?.connected) throw new Error('这个账号已经连上了');
    const client = new GameClient({ url: account.url, protocol:refreshProtocol(), acquireRequestSlot:wireSlotsFor(account.id,owner),
      authorizeSend:() => session.client === client && assertRunnableAccount(account.id, owner) === owner });
    bindWorldBossFleetLock(client,usageFor(session));
    bindChallengePacing(client, session.challengePacing);
    wire(session, client);
    cancelAdWaits(session.client);
    session.client = client;
    session.player = null;
    observeGuildShipPreview(session, client);
    const response = await client.connect(account.login);
    if (session.client !== client || !valid()) {
      client.stop();
      throw new Error('连接已取消');
    }
    const player = response.playerInfo || null;
    try {
      checkAuth();
      assertRunnableAccount(account.id, owner);
      confirmConnectedRole(account, player, owner);
    } catch (error) {
      client.stop();
      if (session.client === client) session.client = null;
      throw error;
    }
    let archived = 0, archivedForge = 0;
    if (manualHandoff) {
      try {
        client.send('LoginFinishRequest', {});
        const ledger = usageFor(session);
        const enabled = () => {
          checkAuth();
          return session.client === client && valid();
        };
        if (resume) {
          emit(session, 'info', '正在同步工厂、农田和库存');
          archived = await syncProductionAfterHandoff(client, player, ledger, { enabled });
        }
        archivedForge = await syncForgeAfterHandoff(client, protocolFor(client), loadConfigSafe(), player, ledger, enabled);
        if (session.client !== client || !valid() || !client.connected) throw Error('恢复托管已取消');
      } catch (error) { client.stop(); throw error; }
    }
    session.player = player;
    scheduleCityWarAssignmentEnd(session);
    try {dailyResources.observe(session.id,session.player,client,'playerBaseline',session.player,null,Date.now()+(client.serverClockOffsetMs??0));}
    catch { /* 统计异常不影响登录 */ }
    restoreHeroBadgeGoldReservations(session.player,usageFor(session));
    watchResidentRefreshes(client,usageFor(session),session.player);
    if (!manualHandoff) client.send('LoginFinishRequest', {});
    try {
      if (readLineupRuntime(session.id).pending) {
        await recoverSessionLineup(session, client, { enabled: () => { checkAuth(); return valid(); } });
      }
    } catch (error) { emit(session, 'warn', '原阵容待恢复：' + error.message); }
    try {
      await recoverLeagueOrder(client, loadConfigSafe(), session.player, usageFor(session),
        () => { checkAuth(); return valid() && client.connected && session.client === client; });
    } catch (error) { emit(session, 'warn', '积分赛队序待恢复 · ' + error.message); }
    try {
      const samePrefix = loadStore().accounts.filter(a => a.id.slice(0,8) === account.id.slice(0,8));
      if (samePrefix.length === 1) traceLog.flush();
      const recovered = recoverPirateHunts(client, session.player, usageFor(session), account.id,
        samePrefix.length === 1 ? TRACE_PATH : null);
      for (const result of recovered) emit(session,'info','已核对首杀战报 '+result.reportId+'，已结算汽油并释放历史首杀占用');
    } catch (error) { emit(session,'warn','首杀历史战果待核对：'+error.message); }

    try {
      const ledger = usageFor(session);
      await checkFleetSettlement(client,session.player,ledger);
      const options={
        enabled:()=>{checkAuth();return session.client===client&&valid()&&client.connected;},
        report:entry=>emit(session,entry.ok?'info':'warn',entry.label+' · '+(entry.reason||entry.error),{taskKey:'worldBoss'}),
      };
      if(readWorldBossAutoBatch(ledger))await recoverWorldBossAutoBatch(client,session.player,ledger,options);
      else await recoverWorldBossLineups(client,session.player,ledger,options);
    }
    catch(error){emit(session,'warn','舰队历史占用待核对：'+error.message);}
    if (session.client !== client || !client.connected || !valid()) {
      client.stop();
      throw Object.assign(Error('连接已取消或中断'),{recoverable:!session.paused&&recoveryValid()});
    }
    const wasLoginBlocked = session.loginBlocked;
    if (resume || wasLoginBlocked) {
      try {
        if (resume) checkAuth();
        saveAutomation(session.id, { ...(resume ? { paused: false } : {}), loginBlocked: false, loginRecovery: null });
      }
      catch (error) { client.stop(); throw error; }
      session.loginBlocked = false;
      session.loginRecovery = null;
    }
    if (resume) {
      session.paused = false;
      session.pauseDrain = null;
      emit(session, 'state', `已恢复托管，同步了工厂、农田和库存${archived ? `，归档 ${archived} 条旧生产记录` : ''}`, { pauseChanged: true });
    }
    if (archivedForge) emit(session, 'info', `已同步装备厂，归档 ${archivedForge} 条旧锻造记录。历史用量继续计入预算。`);
    persistIdentity(account, session.player);
    session.stageFormationVersion++;
    const role = describeRole(session.player);
    emit(session, 'info', `已进入游戏：${role?.nickname ?? '未知角色'}（${role?.level ?? '?'} 级）`, wasLoginBlocked ? { pauseChanged: true } : undefined);
    return { url: account.url, result: response.result, initSeqNo: response.initSeqNo, playerInfo: session.player };
  }

  function assertRoleConnection(session, account) {
    const transition = roleTransitions.get(loginIdentity(account));
    if (transition && transition !== session.id) throw Error('同一登录账号正在切换角色');
    for (const profile of loginProfiles(loadStore(), account)) {
      if (profile.id === session.id) continue;
      const sibling = sessions.get(profile.id);
      if (sibling && (sibling.client?.connected || sibling.connecting || sibling.worldClient || sibling.loop.running))
        throw Error('同一登录账号已有角色连接，请使用「切换并托管」');
    }
  }

  async function pauseAccountHosting(session) {
    if (!session.paused || session.connecting || session.client?.connected || session.worldClient || session.loop.running) {
      saveAutomation(session.id, { paused:true });
      session.paused = true;
      ++session.generation;
      cancelWaiting(session.id);
      const draining = [session.pauseDrain, session.loop.job, session.queueTail, session.client?.readTail, session.connecting];
      stopLoop(session, '账号暂停，结束挂机');
      session.stages.stop('账号已暂停');
      session.mutualAid.stop('账号已暂停');
      for (const task of session.trials.values()) task.stop('账号已暂停');
      for (const task of session.heroRaids.values()) task.stop('账号已暂停');
      const restoring = pendingLineupJob(session);
      session.pauseDrain = Promise.allSettled([...draining, restoring]);
      if (restoring) await Promise.allSettled([restoring]);
      session.client?.stop();
      session.worldClient?.stop();
      session.worldClient = session.connecting = session.client = session.player = null;
      emit(session, 'state', '账号已暂停，可以自行上号', { pauseChanged:true });
    }
  }

  function runUserDisposition(plan) {
    if (handoffJob) return handoffJob;
    handoffOwner=plan.source;
    handoffJob=(async()=>{
      const inflight=[...(ownerRequests.get(plan.source) ?? [])];
      const retiring=new Set(plan.ids);
      for (const s of sessions.values()) {
        if (s.loop.running && s.loop.owner===plan.source || ownership.assignedOwnerOf(s.id)===plan.source) retiring.add(s.id);
      }
      for (const id of retiring) {
        const s=sessions.get(id);if (!s) continue;
        clearTimeout(s.cityWarAssignmentTimer);
        const tasks=[s.pirateAdvance,s.stages,s.mutualAid,...s.trials.values(),...s.heroRaids.values()];
        const operations=[s.loop.job,s.queueTail,s.client?.readTail,s.connecting,s.lineupJob,s.heroJob,s.appointmentJob,
          ...s.progressionJobs.values(),...s.residentJobs.values(),pendingGiftCodeJob(id),...tasks.map(task=>task.settled())];
        for (const task of tasks) task.stop('游戏账号正在交接');
        await pauseAccountHosting(s);
        inflight.push(s.pauseDrain,...operations);
      }
      await Promise.allSettled(inflight);
      await sceneLedgers?.releaseForTransfer(plan.source,plan.ids);
      const {settleUserGameStorage}=await import('./user-game-storage.mjs');
      if (closing) throw new AuthError('服务正在关闭，启动后继续原交接',409);
      ownership.finishDisposition(plan.id,loadStore,(p,rows)=>{
        if (!p.target) {settleUserGameStorage(DATA_DIR,p,rows);return;}
        dailyResources.prepareTransfer?.(p.source);dailyResources.prepareTransfer?.(p.target);
        try {settleUserGameStorage(DATA_DIR,p,rows);}
        finally {dailyResources.reloadAfterTransfer?.(p.source);dailyResources.reloadAfterTransfer?.(p.target);}
      },saveStore,auth.finishDisposition);
      for (const id of retiring) {
        const s=sessions.get(id);
        s?.worldClient?.stop();s?.client?.stop();s?.chatView?.chat.dispose();
        sessions.delete(id);logAccountNames.delete(id);
      }
      if (plan.mode!=='transfer') ownerResources.delete(plan.source);
      for (const stream of streams) if (stream.owner===plan.source || stream.owner===plan.target) stream.end();
      handoffOwner=null;
      return {ok:true,mode:plan.mode,count:plan.ids.length};
    })().catch(error=>{
      if (error instanceof AuthError) throw error;
      emit(null,'error','系统用户游戏账号交接尚待完成：'+redactText(error.message),undefined,plan.source);
      throw new AuthError('游戏账号交接待续接：'+redactText(error.message),409);
    }).finally(()=>{handoffJob=null;});
    return handoffJob;
  }

  async function resumeAccountHosting(account, session, start) {
    const resuming = session.paused, generation = session.generation;
    if (resuming && start) assertLoopTasksEnabled(session);
    if (resuming) await connect(session, account, { resume:true });
    if (generation === session.generation && !session.paused && !session.loop.running && (start || resuming && canResumeLoop(account))) {
      auth.requestCheck()();
      ownership.assert(session.id, currentOwner());
      startLoop(session, account, start ? { rounds:0 } : undefined);
    }
  }

  async function switchProfileHosting(account, session) {
    const identity = loginIdentity(account);
    if (!identity || roleTransitions.has(identity)) throw Error('角色切换正在进行');
    const owner = currentOwner(), check = auth.requestCheck(), generation = session.generation;
    assertLoopTasksEnabled(session);
    const others = loginProfiles(loadStore(), account).filter(row => row.id !== account.id);
    for (const row of others) ownership.assert(row.id, owner);
    roleTransitions.set(identity, account.id);
    try {
      for (const row of others) {
        check();
        const sibling = sessionFor(row.id);
        await pauseAccountHosting(sibling);
        await sibling.pauseDrain;
      }
      check();
      const latest = ownedAccount(loadStore(), account.id, owner);
      if (!latest || loginIdentity(latest) !== identity || generation !== session.generation)
        throw Error('角色状态已变化，请重新选择');
      await resumeAccountHosting(latest, session, true);
    } finally {
      roleTransitions.delete(identity);
    }
  }

  async function connect(session, account, { recoveryValid, allowLoginAfterKick = false, resume = false } = {}) {
    if (session.disconnecting) throw new Error('正在结束当前连接，请稍后重试');
    if (session.paused && !resume) throw new Error('账号已暂停，请先恢复托管');
    if (!resume && !recoveryValid && session.loop.connectionFailure) throw new Error('后台正在恢复连接，请稍后重试');
    if (!resume && session.loginBlocked && !recoveryValid && !allowLoginAfterKick) throw new Error('账号在别处登录，请退出游戏后点击「开始挂机」');
    assertRoleConnection(session, account);
    if (session.connecting) return session.connecting;
    const connecting = loginSession(session, account, { recoveryValid, resume });
    session.connecting = connecting;
    try {
      return await connecting;
    } finally {
      if (session.connecting === connecting) {
        session.connecting = null;
        void withResourceSource('automation', () => cachedGuildRoster(session, { background:true })).catch(() => {});
      }
    }
  }

  async function ensureConnected(session, account, options) {
    auth.requestCheck()();
    assertRunnableAccount(account.id, auth.activePrincipal());
    if (session.disconnecting) throw new Error('正在结束当前连接，请稍后重试');
    if (session.paused) throw new Error('账号已暂停，请先恢复托管');
    if (!session.connecting && session.client?.connected && session.player) return session.client;
    await connect(session, account, options);
    return session.client;
  }

  // 每个请求都带 ?account=<id>；不给就是当前选中的那个账号。
  function resolve(url, accountId = url.searchParams.get('account')) {
    const store = loadStore();
    const account = ownedAccount(store, accountId);
    if (!account) throw new Error('还没有任何账号，先在「账号」页添加一个');
    return { store, account, session: sessionFor(account.id) };
  }

  function accountStatus(session) {
    return {
      paused: session.paused,
      loginBlocked: session.loginBlocked,
      connected: !session.paused && !session.loginBlocked && Boolean(session.client?.connected),
      connecting: Boolean(session.connecting),
      roleLevel: positive(session.player?.level) ? session.player.level : null,
      state: session.client?.snapshot?.().state ?? 'IDLE',
      busy: session.busy,
      ...(session.manualGift && {manualGift:session.manualGift}),
      looping: session.loop.running,
      loopStopping: !!session.loop.controller?.signal.aborted,
      reconnect: session.reconnect?.view() ?? { pending:false, attempt:0, nextAt:null },
    };
  }

  function copyRoleLabel(account) {
    const { id, lastSeen } = describeAccount(account);
    return { id, name:accountDisplayName(account), role:lastSeen?.nickname ?? null,
      world:lastSeen?.worldName || lastSeen?.worldId || null };
  }

  function accountSettingsCopyState(owner, account) {
    const entry = readAutomationSettingsForCopy(account);
    const session = sessions.get(account.id);
    if (!entry.revision && session?.preferencesRevision > 0)
      throw new SettingsError({ revision:'该角色的已保存配置缺失，请先在配置页核对' });
    const version = createHash('sha256').update(JSON.stringify([
      owner, account.id, account.addedAt, account.lastSeen?.worldId, account.lastSeen?.nickname,
      exactAutomationId(session?.player?.playerId), entry.revision, entry.recovery?.id,
      entry.settings, giftAutomation.enabled(owner, account.id),
    ])).digest('hex');
    return { entry, version };
  }

  function loadConfigSafe() {
    try {
      return getConfig();
    } catch {
      return null;
    }
  }

  function stageFormationReady(session) {
    return !!session.client?.connected && !!session.player && !session.connecting && !session.disconnecting && !session.paused && !session.loginBlocked;
  }

  function lockedExpeditionWorkbench(config, player) {
    const unlockLevel = moduleUnlockLevel(config, '远征');
    const requiredLevel = positive(unlockLevel) ? unlockLevel : null;
    const playerLevel = positive(player?.level) ? player.level : null;
    if (requiredLevel !== null && playerLevel !== null && playerLevel >= requiredLevel) return null;
    const reason = requiredLevel !== null && playerLevel !== null
      ? `远征 ${requiredLevel} 级开放 · 当前 ${playerLevel} 级` : '等待同步远征开放条件';
    return { locked:true, requiredLevel, playerLevel, reason };
  }

  function stageView(session) {
    const online = session.client?.connected && !session.paused;
    return {
      ...session.stages.view(),
      manualPreferences: session.manualStagePreferences,
      automaticBusy: !!session.loop.mainline?.inFlight,
      formationReady: stageFormationReady(session),
      formationVersion: session.stageFormationVersion,
      formationSaving: session.stageFormationSaving,
      next: online ? nextMainlineStage(session.player) : null,
      dailyRounds: online ? advanceRoundsUsed(usageFor(session).snapshot(), session.player, 'mainline') : null,
    };
  }

  function saveManualStagePreferences(session, preferences) {
    withFileLock(ACCOUNTS_PATH, () => {
      const store = loadStore();
      const account = ownedAccount(store, session.id);
      account.manualStagePreferences = preferences;
      saveStore(store);
    });
    session.manualStagePreferences = preferences;
  }

  // ---- 只读汇总 -------------------------------------------------------------

  async function overview(session, account) {
    const instance = await ensureConnected(session, account);
    const { ok, failed } = await collectState(instance, protocolFor(instance), { queries: overviewQueries, signals: [], timeout: 8000 });
    const sections = { AllResourceRequest: '资源', AllItemRequest: '仓库', AllHeroRequest: '英雄', MainTaskInfoRequest: '主线任务',
      DailyTaskInfoRequest: '每日任务', AchievementInfoRequest: '成就', EmailBoxRequest: '邮件', AfkInfoRequest: '挂机收益',
      OnWaterRequest: '海面建筑', MyResFieldsRequest: '资源田', MonthCardRequest: '月卡' };
    for (const [name, error] of Object.entries(failed)) emit(session, 'warn', `总览：未能读取${sections[name] ?? '游戏数据'}：${error}`, { diagnostic: name });
    const config = loadConfigSafe();
    const view = summarize({ ok }, { config });
    const daily = view.daily;
    const inventory=normalize(ok.AllItemRequest)?.items;
    const worldResources=['种子','公会科技点','汽油'].map(id=>{
      const quantities=Array.isArray(inventory)?inventory.filter(item=>item.itemId===id).map(item=>item.num):null;
      const total=quantities?.reduce((sum,n)=>sum+n,0);
      const amount=quantities?.every(n=>Number.isSafeInteger(n)&&n>=0)&&Number.isSafeInteger(total)?total:null;
      return {res:id,name:displayMaterial(config,id),amount,sources:config?.materialSources(id),icon:itemIcon(id)};
    });
    return {
      account: describeAccount(account, { active: account.id === visibleStore().activeId }),
      status: accountStatus(session),
      player: describeRole(session.player),
      weekCalendar: await readWeekCalendar(instance).then(items=>({items})).catch(error=>({items:[],error:error.message})),
      resources: [...view.resources.map((entry) => ({ ...entry, sources: config?.materialSources(entry.res), icon: resourceIcon(entry.res) })), ...worldResources],
      items: {
        ...view.items,
        top: view.items.top.map((item) => ({ itemId: item.itemId, name: displayMaterial(config, item.itemId), num: item.num, sources: config?.materialSources(item.itemId), icon: itemIcon(item.itemId) })),
      },
      claimable: {
        mainTask: view.mainTask ? 1 : 0,
        daily: daily?.claimable ?? 0,
        achievement: view.achievements?.claimable ?? 0,
        email: view.email?.unclaimed ?? 0,
        afk: view.afk ? Math.max((view.afk.level ?? 0) - (view.afk.rewardedLevel ?? 0), 0) : 0,
      },
      afk: view.afk,
      heroes: {
        count: view.heroes.count,
        power: view.heroes.power,
        list: view.heroes.list.slice(0, 12).map((hero) => ({ ...hero, icon: heroCard(hero.heroId) ?? heroIcon(hero.heroId) })),
      },
      water: view.water,
      resFields: view.resFields,
      monthCard: view.monthCard,
      unreadable: Object.keys(failed),
      text: formatState(view),
    };
  }

  async function tasks(session, account) {
    const instance = await ensureConnected(session, account);
    const survey = selectTaskSettings(await surveyTasks(instance, protocolFor(instance), { config: loadConfigSafe(), player: session.player }), session.preferences);
    return { ...survey, text: formatTaskPlan(survey) };
  }

  function factoryShortageView(worldPlan, allowed, ledger, player, includePetRecovery = true,
    pending = pendingBaseMaterialSpends(ledger, player), recoveryCandidates) {
    const stepsByProduct = new Map();
    for (const step of worldPlan.actions) {
      if (step.request !== 'StartFactoryProduceRequest') continue;
      const id = step.body.productId;
      if (!stepsByProduct.has(id)) stepsByProduct.set(id, []);
      stepsByProduct.get(id).push(step);
    }
    return worldPlan.factoryShortages.map(row => {
      const icon = materialIcon(row.id);
      if (!row.planned) return { ...row, icon };
      const conditions = new Set(row.reason ? [row.reason] : []);
      let planned = 0;
      for (const step of (stepsByProduct.get(row.id) ?? []).slice(0, row.planned)) {
        if (!allowed.has(step)) {
          conditions.add(petFeedPendingReason(step, ledger, player, pending, includePetRecovery, recoveryCandidates) || '等待满足消耗与库存限制');
          continue;
        }
        const reason = factoryPendingReason(step, ledger, player, includePetRecovery, pending, recoveryCandidates);
        if (reason) conditions.add(reason);
        else planned++;
      }
      return { ...row, icon, planned, reason: [...conditions].join('；') };
    });
  }

  function factoryPlanView(plan, ledger, player, includePetRecovery = true,
    pending = pendingBaseMaterialSpends(ledger, player), recoveryCandidates) {
    return {
      factoryBacklog:plan.factoryBacklog.map(row => ({ ...row,icon:materialIcon(row.id) })),
      factoryShortages:factoryShortageView(plan,new Set(plan.actions),ledger,player,includePetRecovery,pending,recoveryCandidates),
      factoryPlans:plan.actions.filter(step => step.request === 'StartFactoryProduceRequest').map(step => {
        const blocked = petFeedPendingReason(step, ledger, player, pending, includePetRecovery);
        return {
          id:step.body.productId, buildingId:step.body.buildingId, product:step.displayProduct, num:1,
          icon:materialIcon(step.body.productId), fastStock:step.fastStock === true,
          seconds:step.productionSeconds, timingSource:step.timingSource,
          blocked: !!blocked, reason: blocked || factoryPendingReason(step,ledger,player,true,pending,recoveryCandidates) || '等待执行（尚未发送）',
        };
      }),
    };
  }

  function stockView(survey, config, includeSources) {
    return inventoryStockRows(survey,config).map(row => ({ ...row,name:displayMaterial(config,row.id),icon:materialIcon(row.id),
      ...(includeSources ? { sources:config?.materialSources(row.id) } : {}) }));
  }

  function readWorldView(session, view, work) {
    const reads = session.worldReads ??= new Map();
    const key = [session.generation,session.worldReadRevision ?? 0,view].join(':');
    if (!reads.has(key)) {
      const job = readJob(session,work).finally(() => { if (reads.get(key) === job) reads.delete(key); });
      reads.set(key,job);
    }
    return reads.get(key);
  }

  function residentOrdersView(session, survey, { config, settings, usage, extraDemand }) {
    const tasks = session.loop.tasks;
    const autoOrders = survey.orders.length ? planWorld(survey, {
      config, settings, usage, extraDemand, enabled:kind => tasks[worldTaskKey(kind)] === true,
      allowReroll:tasks.denyOrder, minOrderExp:null, orderDecisionsOnly:true,
    }).orderDecisions : [];
    const reservations = survey.orders.length && !survey.orderCheckError && survey.stockKnown
      ? createInventoryReservations({ ...survey,orders:[] },settings,{ config,usage,extraDemand }) : null;
    const manualOptions = { config,settings,usage,extraDemand,reservations };
    const material = need => ({ ...need,name:displayMaterial(config,need.id),sources:config?.materialSources(need.id),icon:materialIcon(need.id) });
    const level = survey.player?.level;
    const progress = survey.residentOrderProgress;
    const tiers = nextOrderTier(config, {...survey.orderOfTheDay,player:survey.player,now:survey.serverNow}).reqNums;
    return {
      residentOrderProgress:{...progress, configuredCap:settings?.resident.dailyCap ?? null, tiers},
      orders:survey.orders.map(order => {
        const manualDecision = planManualResidentOrder(survey,order,manualOptions).decision;
        return {
        ...order, workerIcon:residentOrderIcon(order.workerId), decision:autoOrders.find(row => row.index === order.index),
        manualRefresh:{ allowed:!!order.orderKey && !order.refreshTime && !order.refreshPending && order.requirements.length > 0 && level >= 12,
          reason:order.refreshPending ? '上次换单待确认' : order.refreshTime ? '等待新订单' : level < 12 ? '角色12级开放'
            : !order.orderKey ? '订单身份待确认' : !order.requirements.length ? '订单需求未同步' : '' },
        manualDecision:manualDecision.materials ? {...manualDecision,materials:manualDecision.materials.map(row=>({...row,name:displayMaterial(config,row.id)}))} : manualDecision,
        requirements:order.requirements.map(material), missing:(order.missing ?? []).map(material),
      }; }),
      idleRunning:session.loop.running && !session.loop.controller?.signal.aborted,
      autoDeliverOrders:tasks.finishOrder,
    };
  }

  async function world(session, account, allowAccelerators = false, view = 'full') {
    const instance = await ensureConnected(session, account);
    const config = loadConfigSafe(), protocol = protocolFor(instance);
    const { player, generation, preferences:settings } = session;
    const active = () => {
      if (session.client !== instance || session.player !== player || session.generation !== generation ||
          instance.connected === false || session.paused || session.disconnecting) throw Error('账号连接已变化，请刷新后重试');
    };
    if (view === 'inventory') {
      const inventory = await surveyInventory(instance,protocol,{config,player});
      active();
      return { stock:stockView(inventory,config,false) };
    }
    if (view === 'forge') {
      const {building} = await instance.request('OnWaterRequest', {}, 'OnWaterResponse', 8000);
      active();
      if (!Array.isArray(building)) throw Error('装备厂状态未同步');
      const ids = new Set(config.tables.BuildingUnlockCfg?.data.filter(row => row.buildingType === '装备厂').map(row => row.buildingId));
      const buildings = building.filter(row => ids.has(row.buildingId)).map(row => ({
        buildingId:row.buildingId, type:'装备厂', level:row.level, auto:row.auto,
        buildFinishTime:row.buildFinishTime, equipMaking:row.equipMaking,
      }));
      const serverNow = Math.floor((Date.now() + (instance.serverClockOffsetMs || 0)) / 1000);
      return { serverNow, craftQueues:baseCraftQueues({buildings,serverNow},config) };
    }
    const survey = await surveyWorld(instance,protocol,{ config,player,view,
      includeCargo:view !== 'base' && (session.loop.tasks.cargo || needsCargoDemand(settings) || redShipSupplyEnabled(settings)) });
    active();
    const ledger = usageFor(session);
    const usage = ledger.snapshot();
    const extra = view !== 'base' && settings
      ? await surveyBaseAutomation(instance,protocol,config,player,settings,survey,{ledger,demandsOnly:view === 'orders'}) : null;
    active();
    const extraDemand = extra ? baseDemands(extra,config,settings) : [];
    if (view === 'orders') return { serverNow:survey.serverNow,
      ...residentOrdersView(session,survey,{config,settings,usage,extraDemand}) };
    let plan;
    if (view === 'full') {
      plan = planWorld(survey, { config,settings,usage,extraDemand,factoryDemandKnown:extra?.demandKnown,
        farmSpeedArchiveKeys:allowAccelerators ? ledger.keyRecords({ kinds:['farmSpeedRebased'] }) : undefined,
        allowSpeedUp:allowAccelerators && (!settings || session.loop.tasks.speedUp),
        ...(settings ? { enabled:kind => session.loop.tasks[worldTaskKey(kind)] === true,
          allowReroll:settings.resident.reroll,minOrderExp:settings.resident.minExp } : {}) });
      plan.actions = plan.actions.filter(step => allowAccelerators || !(step.costs ?? []).some(cost => cost.id === '加速器' && cost.num > 0));
    }
    let map = null, mapError;
    if (view === 'full') {
      try { map = await loadMapAsset(Number(player?.scenarioId ?? 0),config?.resources); }
      catch (error) { mapError = error.message; }
    }
    const guildId = exactAutomationId(player?.guildId);
    const hasGuild = guildId && BigInt(guildId) % 1000n !== 0n;
    const [guilds, cities, outputs, tech] = await Promise.all([
      instance.request('AllGuildAbstractionRequest',{},'AllGuildAbstractionResponse').then(result=>result.guilds).catch(()=>null),
      hasGuild || survey.resFields?.fields?.length ? readResourceFieldCities(instance).catch(()=>null) : null,
      Array.isArray(survey.resFields?.fields) && protocolFor(instance).WorldResRequest && protocolFor(instance).WorldResResponse
        ? instance.request('WorldResRequest', {}, 'WorldResResponse', 8000).then(result => result.resOutputs).catch(() => null)
        : null,
      hasGuild && config?.tables?.GuildTechCfg && protocolFor(instance).GuildTechInfoRequest && protocolFor(instance).GuildTechInfoResponse
        ? instance.request('GuildTechInfoRequest', {}, 'GuildTechInfoResponse', 8000).then(result => result.tech).catch(() => null)
        : null,
    ]);
    active();
    const fieldRows = resourceFieldRows(config,player,survey.resFields,guilds,cities);
    const groups = resourceFieldGroups(survey.resFields,fieldRows,outputs,
      guildId === exactAutomationId(player?.guildId) ? { config,player,cities,tech } : undefined);
    const fields = view === 'full'
      ? { ...survey.resFields,text:formatFieldReport(survey,map,mapError),rows:fieldRows,totals:resourceFieldTotals(survey.resFields,fieldRows),groups }
      : { owned:survey.resFields?.fields?.length ?? null,maxNum:survey.resFields?.maxNum ?? null,groups };
    const typeNames = new Map(config?.tables?.BuildingCfg?.data.map(row => [row.buildingType, row.name]));
    const now = Date.now() / 1000;
    const farmCounts = { owned: 0, building: 0 };
    const endTime = value => Number.isSafeInteger(value) && value > 0 ? value : null;
    const farms = survey.buildings.filter(b => b.type === '农田').map(b => {
      const built = b.level > 0;
      const constructing = !built && (b.buildStartTime > 0 || b.buildFinishTime > 0);
      if (built) farmCounts.owned++;
      else if (constructing) farmCounts.building++;
      const crop = built && b.farm?.productId ? displayMaterial(config, b.farm.productId) : null;
      const ripeAt = crop ? endTime(b.farm.ripeTime) : null;
      const buildEndsAt = constructing ? endTime(b.buildFinishTime) : null;
      const growth = ripeAt == null ? '时间待同步' : ripeAt <= survey.serverNow ? '已成熟' : '生长中';
      const status = crop ? crop + ' · ' + growth : built ? '空闲' : !constructing ? '未建成'
        : buildEndsAt != null && buildEndsAt <= survey.serverNow ? '待竣工' : '建造中';
      return { plot: b.buildingId, status, crop, ripeAt, buildEndsAt, productId: crop ? b.farm.productId : null,
        plantTime: crop ? endTime(b.farm.plantTime) : null };
    });
    const confirmed = ledger.confirmedCounters();
    const forgeLimit = settings?.forge.dailyLimit ?? DEFAULT_SETTINGS.forge.dailyLimit;
    const breedLimit = settings?.pet.dailyLimit ?? DEFAULT_SETTINGS.pet.dailyLimit;
    return {
      serverNow:survey.serverNow,
      population: `${survey.population}/${survey.maxPopulation}`,
      farms,
      farmCounts,
      autoFarming: survey.autoFarming,
      factories: survey.factories.map((b) => ({ buildingId: b.buildingId, type: b.type, typeName: typeNames.get(b.type), level: b.level,
        queue: Array.isArray(b.factory.factoryQ) ? b.factory.factoryQ.length : null, capacity: survey.factorySlots || null,
        auto: (survey.autoProduceForever || survey.autoProduceEndTime > survey.serverNow) && b.factory.autoProductId
          ? displayMaterial(config, b.factory.autoProductId) : null, icon: buildingIcon(b.type),
        detail: factoryDetailView(b, survey, config, materialIcon) })),
      craftQueues: baseCraftQueues(survey, config, buildingIcon),
      craftProgress: {
        forge: { count: confirmed.forgeStarts ?? 0, limit: forgeLimit, gold: confirmed.forgeGold ?? 0, cleanup: confirmed.forgeDecomposed ?? 0 },
        breed: { count: confirmed.petBreedStarts ?? 0, limit: breedLimit || null, gold: confirmed.petBreedGold ?? 0, cleanup: confirmed.petReleased ?? 0 },
      },
      factoryBatches:(usage.factoryBatches ?? []).filter(row => row.worldId === exactAutomationId(player?.worldId) &&
        row.playerId === exactAutomationId(player?.playerId)).map(row => ({ ...row,name:displayMaterial(config,row.productId) })),
      buildings: (view === 'base' ? survey.buildings.filter(b => b.level === 0 || b.buildFinishTime > 0) : survey.buildings).map((b) => ({
        buildingId: b.buildingId, type: b.type ?? null, level: b.level,
        typeName: typeNames.get(b.type),
        finishAt: endTime(b.buildFinishTime),
        building: b.buildFinishTime > (survey.serverNow ?? now),
        awaitingFinish: b.buildFinishTime > 0 && b.buildFinishTime <= (survey.serverNow ?? now),
        icon: buildingIcon(b.type),
      })),
      resFields: fields,
      ...(plan ? {
        materialRecipes:configuredMaterialRecipes(config,id => displayMaterial(config,id)),
        ...factoryPlanView(plan,ledger,player), ...residentOrdersView(session,survey,{config,settings,usage,extraDemand}),
        stock:stockView(survey,config,true), plan:plan.actions, notes:[...survey.notes,...plan.notes], text:formatWorldPlan(survey,plan),
      } : {}),
    };
  }

  async function heroes(session, account) {
    const instance = await ensureConnected(session, account);
    const heroList = await instance.request('AllHeroRequest', {}, 'AllHeroResponse', 15000);
    const itemList = await instance.request('AllItemRequest', {}, 'AllItemResponse', 15000);
    const counts = new Map();
    for (const item of itemList.items ?? []) {
      const id = item.itemId ?? item.id;
      counts.set(id, (counts.get(id) ?? 0) + Number(item.num ?? item.count ?? 0));
    }
    const config = loadConfigSafe();
    if (!config) throw new Error('没有配置表，算不出英雄养成计划');
    const plan = planHeroes({ config, heroes: heroList.heroes ?? [], itemNum: (id) => counts.get(id) ?? 0, playerLevel: describeRole(session.player)?.level ?? 1, settings: session.preferences });
    return {
      steps: plan.steps,
      notes: plan.notes,
      maxLevel: plan.maxLevel,
      maxStar: plan.maxStar,
      text: formatHeroPlan(plan),
      heroes: (heroList.heroes ?? []).map((hero) => ({ ...hero, icon: heroCard(hero.heroId), head: heroIcon(hero.heroId) })),
    };
  }

  async function dailies(session, account) {
    const instance = await ensureConnected(session, account);
    const survey = await surveyDailies(instance, protocolFor(instance), { config: loadConfigSafe(), player: session.player, settings: session.preferences, shopSeparate:true });
    return { ...addDailyOptions(survey, session.dailySingle), text: formatSurvey(survey) };
  }

  // ---- 路由 -----------------------------------------------------------------

  async function handle(req, res, body, parsed) {
    const route = `${req.method} ${parsed.pathname}`;
    const operationHeader = req.headers['x-cw-operation'];
    const manualPriority = req.method === 'POST' && manualPriorityPaths.includes(parsed.pathname);
    const operationId = manualPriority && typeof operationHeader === 'string' && /^[a-f0-9]{32}$/.test(operationHeader) ? operationHeader : null;
    const json = (value, code = 200) => {
      auth.requestCheck()();
      auth.authorize(req, { csrf: false });
      if (scoped) ownership.assert(scoped.id, currentOwner());
      const bytes = Buffer.from(JSON.stringify(value));
      const zipped = bytes.length >= 1024 && acceptsGzip(req.headers['accept-encoding']);
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', vary: 'Accept-Encoding', ...(zipped ? { 'content-encoding': 'gzip' } : {}) });
      res.end(zipped ? gzipSync(bytes) : bytes);
    };
    const jsonBody = () => JSON.parse(body || '{}');
    const needConfirm = (payload) => {
      if (payload.confirm !== true) throw new Error('这个操作会改动游戏里的状态，需要先确认');
    };
    const longRunning = /^(GET|POST) \/api\/(heroes|dailies|tasks|world|overview|loop)(\/|$)/.test(route);
    let scoped = null;
    let releaseWrite, manualSlots, requestAccountId;
    const enterManual = id => {
      const release = resourcesFor(currentOwner()).enterManual(id);
      (manualSlots ??= []).push(release);
    };
    // 所有账号相关的路由都先过这里：拿到账号、对应会话，长请求再挂个忙碌标记。
    const scoped_ = (url) => {
      const found = resolve(url, requestAccountId);
      requestAccountId = found.account.id;
      scoped = found.session;
      if (longRunning) found.session.busy = route;
      return found;
    };
    try {
      auth.authorize(req);
      const requestedId = parsed.searchParams.get('account');
      const selected = requestedId ? ownedAccount(loadStore(), requestedId) : null;
      const version = req.headers['x-cw-console-version'];
      const browser = ['sec-fetch-site', 'sec-fetch-dest', 'referer'].some(header => req.headers[header] !== undefined);
      const reads = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
      if (parsed.pathname.startsWith('/api/') && !reads && (browser || version !== undefined) && version !== pageVersion) {
        const stopping = req.method === 'POST' && (oldPageSafePosts.has(parsed.pathname) ||
          parsed.pathname === '/api/accounts/pause' && (() => {
            const payload = jsonBody();
            return payload?.paused === true && (payload.start === undefined || payload.start === false);
          })());
        if (!stopping) {
          const error = '控制台已重启或更新。请先保留未保存的草稿，再刷新页面。';
          json({ code:'CONSOLE_VERSION_MISMATCH', error, fields:{ revision:error } }, 409);
          return;
        }
      }
      if (resourceSource() === 'manual' && manualSlotScope(req.method, parsed.pathname, jsonBody) === 'account') {
        const id = selected?.id ?? visibleStore().activeId;
        if (id) {
          if (res.destroyed) return;
          if (closing) throw new AuthError('控制台正在关闭', 409);
          assertRunnableAccount(id, currentOwner());
          enterManual(id);
          requestAccountId = id;
        }
      }
      if (['POST /api/dailies/run', 'POST /api/tasks/run', 'POST /api/world/run', 'POST /api/worlds/enter'].includes(route)) {
        const { session } = resolve(parsed, requestAccountId);
        parsed.searchParams.set('account', session.id);
        await new Promise((acquired, reject) => {
          enqueue(session, () => new Promise(release => { releaseWrite = release; acquired(); })).catch(reject);
        });
        auth.authorize(req);
      }
      if(req.method==='GET'&&parsed.pathname===CHAT_ASSET.path){
        auth.authorize(req,{csrf:false});
        const zipped=acceptsGzip(req.headers['accept-encoding']);
        res.writeHead(200,{'content-type':'text/javascript; charset=utf-8','cache-control':'private, max-age=31536000, immutable',
          vary:'Accept-Encoding',...(zipped?{'content-encoding':'gzip'}:{})});
        res.end(zipped?gzipSync(CHAT_ASSET.bytes):CHAT_ASSET.bytes);return;
      }
      if (route === 'GET /') {
        const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', vary: 'Accept-Encoding' };
        const zipped = acceptsGzip(req.headers['accept-encoding']);
        res.writeHead(200, { ...headers, ...(zipped ? { 'content-encoding': 'gzip' } : {}) });
        res.end(zipped ? pageGzip : pageBytes);
        return;
      }
      if (parsed.pathname.startsWith('/api/settings') && body.length > 262144) throw new SettingsError({ import: '配置文件不能超过 256 KB' });
      if (route === 'GET /api/settings') {
        const { session, account } = scoped_(parsed);
        json(settingsView(session, { editable:true, account }));
        return;
      }
      if (route === 'GET /api/settings/fleets') {
        const { session } = scoped_(parsed);
        json(await readSettingsFleets(session));
        return;
      }
      if (route === 'GET /api/settings/protection-guilds') {
        const { session } = scoped_(parsed);
        json(await readSettingsProtectionGuilds(session));
        return;
      }
      if (route === 'GET /api/usage-ledger') {
        const { session } = scoped_(parsed);
        const selected = parsed.searchParams.get('scope') ?? 'cityWar', scope = selected==='all' ? null : selected;
        const limit = Number(parsed.searchParams.get('limit') ?? 60);
        const current = usageFor(session).consumptionReport({scope,limit,after:historyCutoff(Date.now())});
        if (!sceneLedgers) { json(current);return; }
        const prior = sceneLedgers.history(session.id,{scope,limit});
        const checking = !scope || scope==='verification' ? sceneLedgers.recentVerification(session.id,limit) : [];
        const combined = new Map();
        for (const event of [...prior,...current.events,...checking]) combined.set(event.operationId+':'+event.phase,event);
        const groups = new Map();
        for (const event of combined.values()) {
          const history = groups.get(event.operationId)??[];
          history.push(event);
          groups.set(event.operationId,history);
        }
        const rows = [...groups.values()].map(events=>events.sort((a,b)=>b.observedAt-a.observedAt))
          .sort((a,b)=>b[0].observedAt-a[0].observedAt).slice(0,limit);
        json({backend:current.backend==='sqlite'||prior.length||checking.length?'sqlite':'json',events:rows.flat()});
        return;
      }
      if (route === 'GET /api/settings/history' || route === 'POST /api/settings/history') {
        if (!parsed.searchParams.has('account')) throw Error('请选择当前角色');
        const { account } = scoped_(parsed);
        const owner = currentOwner(), history = createSettingsHistory(DATA_DIR);
        const id = parsed.searchParams.get('id');
        if (req.method === 'GET' && !id) json({ entries:history.list(owner, account.id) });
        else {
          const catalog = settingsCatalog(loadConfigSafe());
          if (req.method === 'GET') json(history.preview(owner, account.id, id, catalog));
          else {
            const payload = jsonBody(); needConfirm(payload);
            json(history.save(owner, account.id, payload.name, payload.settings, catalog));
          }
        }
        return;
      }
      if (route === 'GET /api/settings/players') {
        const { session } = scoped_(parsed);
        const { client, player, generation } = session;
        const sameRole = client && lineupConnection(session, client, player);
        const identityKnown = exactAutomationId(player?.playerId) && exactAutomationId(player?.worldId);
        const current = () => identityKnown && stageFormationReady(session) && sameRole?.() && session.generation === generation;
        if (parsed.searchParams.get('scope') === 'world') {
          if (!current()) throw Error('请连接当前角色后读取玩家名单');
          const page=Number(parsed.searchParams.get('page')??1);
          if (!Number.isSafeInteger(page)||page<1||page>1000) throw Error('战力榜页码无效');
          const roster = page === 1 ? await cachedGuildRoster(session, { cachedOnly:true }) : null;
          const readMembers = () => roster?.guildId === exactAutomationId(player.guildId) ? roster : null;
          const data=await readJob(session, () => readWorldPlayerChoices(client, protocolFor(client), loadConfigSafe(), player, current,page,{readMembers}));
          if(!current())throw Error('账号已切换，请重新读取名单');
          try{updateSelectedPlayerLabels(session.id,player,settingsView(session).settings,data);}catch{/* 候选列表仍可使用 */}
          json(data);
          return;
        }
        const roster = await cachedGuildRoster(session, { force:parsed.searchParams.get('refresh') === '1' });
        if (!current() || roster.guildId !== exactAutomationId(player.guildId)) throw Error('账号连接或联盟已变化，请重新读取盟友名单');
        const data = { ...roster, members:roster.members.map(member => ({ ...member })) };
        try{updateSelectedPlayerLabels(session.id,player,effectiveConsoleSettings(session).settings,data);}catch{/* 正式盟友名单仍可使用 */}
        json(data);
        return;
      }
      if (route === 'POST /api/settings/validate') {
        const { session } = scoped_(parsed);
        const payload = jsonBody();
        const options = { catalog: settingsCatalog(loadConfigSafe()) };
        let settings;
        try { settings = payload.document ? importAutomationSettings(payload.document, options) : validateSettings(payload.settings, options); }
        catch (error) {
          if (payload.recheck !== true || !(error instanceof SettingsError)) throw error;
          json({ error:redactText(error.message), fields:redactLog(error.fields) }, 400);
          return;
        }
        json({ settings, revision: session.preferencesRevision });
        return;
      }
      if (route === 'GET /api/settings/export') {
        const { session } = scoped_(parsed);
        res.setHeader('content-disposition', "attachment; filename*=UTF-8''" + encodeURIComponent('疯狂水世界-游戏配置.json'));
        const current = settingsView(session);
        json(exportAutomationSettings(current.revision ? session.preferences : current.settings));
        return;
      }
      if (route === 'POST /api/settings') {
        const { session, account } = scoped_(parsed);
        const payload = jsonBody();
        const current = settingsView(session, { editable:true, account });
        if (!current.revision && payload.baseRevision !== current.baseRevision) throw new SettingsError({ revision: '现有挂机开关已变化，请重新载入后再保存' });
        if (Object.hasOwn(payload, 'cityWarAssignmentEndTime') && payload.cityWarAssignmentEndTime !== (current.cityWarAssignment?.endTime ?? null))
          throw new SettingsError({ revision: '临时城战设定已变化，请重新载入后再保存' });
        const entry = saveConsoleSettings(session, payload.settings, { revision: payload.revision, catalog: current.catalog,
          recoveryId:payload.recoveryId, editable:true });
        adoptPreferences(session, entry);
        if (session.client) for (const task of automationTasks) rewardSchedule(session.client).clearTask(task.key);
        emit(session, 'info', '游戏配置已保存。正在运行的任务从下次检查开始使用新配置。');
        json(settingsView(session, { editable:true, account }));
        return;
      }
      if (route === 'GET /api/merchant/overview') {
        const { session } = scoped_(parsed);
        const { client, player, generation } = session, config=loadConfigSafe();
        const current = () => client?.connected && session.client === client && session.player === player && session.generation === generation && !session.paused;
        if (!current()) throw Error('请连接当前角色后刷新海商王');
        const window = () => sessionMerchantWindow(session,config,clock(client));
        const first = window(), available = merchantOverview(first,null,null,clock(client),false);
        if (!available.active) { json(merchantOverviewSummary(first,clock(client))); return; }
        const { period, startTime, endTime } = first.event;
        const scope = [generation,period,startTime,endTime].join(':');
        const previous = session.merchantOverviewRead;
        if (previous?.scope !== scope || previous.client !== client || previous.player !== player || previous.expiresAt <= Date.now()) {
          const valid = () => {
            const fresh = window();
            return current() && fresh.status === '进行中' && fresh.event?.period === period
              && fresh.event.startTime === startTime && fresh.event.endTime === endTime;
          };
          const batch = { scope,client,player,expiresAt:Infinity };
          batch.promise = readJob(session,async()=>{
            if (!valid()) throw Error('角色或海商王期次已变化');
            const state = normalize(await client.request('TradeInfoRequest', {}, 'TradeInfoResponse', 8000));
            if (!valid() || state.period !== period || !state.cargo || !state.player) throw Error('船况或活动期次尚未同步');
            const now=clock(client), cargo=state.cargo;
            const sailing=Number.isSafeInteger(cargo.moveToCityId) && cargo.moveToCityId>0 && cargo.moveToCityId!==cargo.cityId;
            return { ...merchantOverviewSummary(first,now), checkedAt:now, profit:state.player.profit,
              cargo:readMerchantCargo(config,usageFor(session),first.event,state,now),
              batches:Array.isArray(state.player.goods)?state.player.goods.length:null,
              ship:sailing ? cargo.moveEndTime>now ? '航行中 · 预计 '+new Date(cargo.moveEndTime*1000).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+' 到港'
                : '等待到港确认' : cargo.cityId>0?'已停靠港口':'船况待同步' };
          }).then(result=>{
            // 同一轮到达的请求可能在上一笔刚完成后才进入路由。
            batch.expiresAt=Date.now()+1000;
            return result;
          },error=>{
            if(session.merchantOverviewRead===batch)session.merchantOverviewRead=null;
            throw error;
          });
          session.merchantOverviewRead=batch;
        }
        json(await session.merchantOverviewRead.promise);
        return;
      }
      if (route === 'GET /api/merchant/history' || route === 'GET /api/merchant') {
        const { session } = scoped_(parsed);
        const config = loadConfigSafe();
        if (route === 'GET /api/merchant/history' && parsed.searchParams.get('view') === 'trades') {
          const now = Math.floor((Date.now() + (session.client?.serverClockOffsetMs || 0)) / 1000);
          const {status,event}=sessionMerchantWindow(session,config,now);
          json(readMerchantTrades(config, usageFor(session), { event:status==='进行中'?event:null,
            period:Number(parsed.searchParams.get('period') ?? 0), startTime:Number(parsed.searchParams.get('start') ?? 0),
            page:Number(parsed.searchParams.get('page') ?? 1), pageSize:Number(parsed.searchParams.get('pageSize') ?? 20),
            kind:parsed.searchParams.get('kind') ?? '',
            scenario:session.player?.scenarioId || 1 }));
          return;
        }
        const settings = syncSavedSettings(session).settings;
        if (route === 'GET /api/merchant/history') {
          json(readMerchantHistory(config, usageFor(session), {
            replay: parsed.searchParams.get('replay') === '1', settings,
            period: Number(parsed.searchParams.get('period')), startTime: Number(parsed.searchParams.get('start')),
          }));
          return;
        }
        const client = session.client, generation = session.generation;
        const current = () => client?.connected && session.client === client && session.generation === generation && !session.paused;
        if (!current()) throw new Error('请先连接当前账号，再读取海商王状态');
        const result = await readJob(session, async () => {
          if (!current()) throw new Error('账号连接已变化，请刷新后再试');
          const state = await readMerchantPreview(client, config, settings, usageFor(session), session.player, session.loop.everyMs);
          if (!current()) throw new Error('账号连接已变化，请刷新后再试');
          return state;
        });
        json(result);
        return;
      }
      if (route === 'GET /api/homeland' || route === 'POST /api/homeland/action') {
        const { session } = scoped_(parsed);
        const write = req.method === 'POST';
        const payload = write ? jsonBody() : null;
        if (write && (payload.confirm !== true || typeof payload.token !== 'string' || !/^[a-f\d]{64}$/.test(payload.token)))
          throw Error('请先刷新家园状态，再确认要执行的动作');
        const client = session.client, generation = session.generation, player = session.player;
        const enabled = () => !!client?.connected && !!player && session.client === client && session.generation === generation
          && !session.paused && !session.disconnecting;
        if (!enabled()) throw Error('请先连接当前账号，再读取家园');
        const work = async () => {
          if (!enabled()) throw Error('账号连接已变化，请重新读取家园');
          const config = loadConfigSafe();
          const options = { player, getPlayer: () => session.player, ledger: usageFor(session),
            getSettings: () => syncSavedSettings(session).settings, enabled };
          if (!write) return readHomeland(client, config, options);
          const result = await executeHomeland(client, config, { ...options, token: payload.token });
          emit(session, result.ok ? 'info' : 'warn', '家园 · ' + result.label + '：' + result.reason, { taskKey: 'homeland.enabled' });
          return result;
        };
        json(await (write ? enqueue(session, work, '家园操作') : readJob(session, work)));
        return;
      }
      if (route === 'POST /api/settings/preview') {
        const { session } = scoped_(parsed);
        const payload = jsonBody();
        const config = loadConfigSafe();
        if (!config) throw new Error('缺少游戏配置表，暂时不能预览');
        const draft = validateSettings(payload.settings ?? settingsView(session, { editable:true }).settings, { catalog: settingsCatalog(config) });
        const assignment = activeCityWarAssignment(session);
        const cityWarDraft = assignment ? saveCityWarAssignmentDraft(draft, session.preferences, assignment, { projected:false }) : null;
        const settings = cityWarDraft ? applyCityWarAssignment(cityWarDraft.settings, cityWarDraft.assignment) : draft;
        const category = payload.category ?? 'base';
        if (!['base', 'world', 'heroes', 'daily', 'trialSweeps', 'runtime', 'cityWar', 'forge', 'antique', 'heroTickets','antiqueTickets','activity', 'radar', 'pirateHunt', 'fleetDispatch','worldBoss','pirateSweep','heroExtra','petRoom','trialAuto','leagueBattle','guildRecruit','guildFort','guildTech','chipMine','limitedBoss','pirateRoutine','merchant','guildMutual','guildShip','weekMerchant','heroRaidAuto','welfareExtras','passStage','expedition','appoint','snap','ultra','blindBox','catcher','resourceFieldUpgrade','weekRotation','military','discountShop','shopSweep','homeland','seasonRewards'].includes(category)) throw new Error('不支持的预览分类');

        if (category === 'runtime') {
          json({ checkedAt: new Date().toISOString(), usage: usageFor(session).snapshot(), actions: [], counts: {}, viewOnly: true, scopeLabel: '运行安排（仅查看，不执行）',
            notes: [`当前${session.loop.running ? '正在托管' : '未在托管'}，每轮间隔 ${settings.loop.everySeconds} 秒。`,
              '已启用：' + automationTasks.filter(task => nativeTaskValues(settings, session.loop.tasks)[task.key]).map(task => task.label).join('、'),
              '运行安排不是游戏动作计划。基地、英雄、日常、活动、联盟/城战和锻造请在范围中分别选择。'] }); return;
        }
        if (!session.client?.connected || session.paused) throw new Error('请先连接当前账号，再读取真实游戏状态');
        const result = await enqueue(session, async () => {
          const client = session.client;
          const usage = usageFor(session).snapshot();
          const output = (plan, counts, scopeLabel) => ({ checkedAt: new Date().toISOString(), usage, pendingUsage:usageFor(session).pendingCounters(), counts, scopeLabel,
            actions: plan.actions.map(step => ({ label: step.label, kind: step.kind,detail:step.detail, costs: (step.costs ?? []).map(item => ({ name: displayMaterial(config, item.id), num: item.num })) })),
            ...(plan.blockers ? {blockers:plan.blockers} : {}),
            notes: [...new Set(plan.notes ?? [])],
          });
          if (category === 'guildTech') {
            const view = await readGuildTech(client,config,session.player,{ledger:usageFor(session),reconcile:false});
            const plan = planGuildTech(view,settings.guildTech);
            return output(plan,{candidates:plan.actions.length},'联盟科技');
          }
          if (category === 'heroTickets' || category === 'antiqueTickets') {
            let entry;
            const context={config, player:session.player,getSettings:()=>settings,ledger:usageFor(session),
              dryRun:true,enabled:()=>true,report:result=>{entry=result;}};
            const hero=category==='heroTickets';
            if(hero)await runHeroTicketRecruit(client,protocolFor(client),context);
            else await runAntiqueTicketRecruit(client,config,context);
            const actions=entry?.action?[entry.action]:[],notes=[entry?.progress,entry?.reason].filter(Boolean);
            return {...output({actions,notes,blockers:entry?.reason?[entry.reason]:[]},{},hero?'英雄招募':'藏品招募'),progress:entry?.progress};
          }
          if (category === 'homeland') {
            const player = session.player, generation = session.generation;
            const plan = await readHomeland(client, config, { player, getPlayer: () => session.player, ledger: usageFor(session),
              settings, automatic: true, enabled: () => session.client === client && client?.connected
                && generation === session.generation && !session.paused });
            const actions = (plan.nextAction ? [plan.nextAction] : []).map(action => ({
              label: action.title, kind: action.kind, costs: action.cost ? [{ id:'家园币', num:action.cost }]
                : action.staminaCost ? [{ id:'DUAL_COMBINE_STAMINA', num:action.staminaCost }] : [],
              detail: ' · 确认后重新计算后续动作',
            }));
            const preview = output({ actions, notes: [plan.reason,
              settings.loop.world && settings.homeland.enabled ? '' : '基地执行或家园总开关未开启',
              ...(plan.pending ?? []).map(title => title + '结果待确认'),
              ...(plan.arrangementNotes ?? []),
              ...(plan.supply?.reason && !plan.supply.guidance ? [plan.supply.reason] : []),
              ...plan.actions.filter(action => action.reason).map(action => action.title + '：' + action.reason),
              ...(settings.homeland.submitOrders ? plan.orders?.map(order => {
                const title = '工坊订单 ' + (order.slot + 1) + ' · ';
                if (order.status === 'optimal') return title + '最少 ' + order.steps + ' 步';
                if (order.status === 'feasible') return title + '可行方案 ' + order.steps + ' 步，尚未证明最少';
                return order.reason ? title + order.reason : '';
              }) ?? [] : []),
            ].filter(Boolean) }, { homeland: actions.length }, '家园');
            return { ...preview, homelandSupply:plan.supply?.guidance };
          }
          const dailyPreview = (plan, group, activity, targetKey) => {
            const notes = [...(plan.notes ?? [])];
            const reasonFor = action => action.kind!=='battle'&&action.kind!=='trialAuto' ? '' : advanceRoundBlocker(
              usage,session.loop.advanceRounds,session.player,activity,action[targetKey],settings[group].oncePerDay);
            const actions = (plan.actions??[]).filter(action=>{
              const reason=reasonFor(action);
              if(!reason)return true;
              notes.push(action.label+'：'+reason);
              return false;
            });
            return {...plan,actions,notes,...(plan.candidates ? {candidates:plan.candidates.filter(action=>!reasonFor(action))} : {})};
          };
          if (category === 'resourceFieldUpgrade') {
            const plan = await readResourceFieldUpgrade(client, config, session.player, usageFor(session), settings.resources);
            const field = row => row.cityName + ' · ' + row.name + (row.level != null ? ' ' + row.level + ' 级' : '') + ' #' + row.grid;
            const actions = (plan.mergeReason ? [] : plan.queue).map(({ from, to }, index) => {
              if (!to) {
                const status = index === 0 && plan.pending ? (plan.pending.released ? '核对已放弃 · ' : '等待放弃结果 · ') : '放弃失效资源田 · ';
                return { label: status + field(from) };
              }
              if (index === 0 && plan.action?.verify) return { label:'核对已占领的' + field(to) };
              if (index === 0 && plan.pending?.occupying) return { label:'等待占领结果 · ' + field(to) };
              const prefix = index === 0 && plan.pending?.released ? '已放弃' : '放弃';
              return { label:(from ? prefix + field(from) + ' → ' : '') + '占领' + field(to),
                costs:plan.fuel?.perFleet != null ? [{ id:'汽油', num:plan.fuel.perFleet }] : [] };
            });
            const fleetNote = plan.fleetIds?.length ? '参与舰队：' + plan.fleetIds.join('、') + ' · 并行上限 ' + plan.parallel : '自动选一支空闲舰队';
            const flights = (plan.inFlight ?? []).map(pair => pair.fleetId + '等待占领结果 · ' + field(pair.to));
            return { ...output({ actions, notes:[fleetNote, ...flights, plan.heldLosses > 0 && '失地后自动补齐已关闭，保留 ' + plan.heldLosses + ' 个名额',
              plan.fallbackCount > 0 && '按占领比例补满空位 ' + plan.fallbackCount + ' 块', plan.reason, plan.fuel?.issue,
              !plan.inWindow && '当前不在自动执行时段'].filter(Boolean) },
              { candidates:plan.candidates.length, low:plan.low.length, queued:plan.queue.length, inFlight:flights.length }, '资源地'), viewOnly:true };
          }
          if (category === 'weekRotation') {
            const state = await readActivityStatistics(client, config, session.player, usageFor(session), {settings,weekRotationOnly:true});
            return {...output({actions:[],notes:state.notes},{activities:state.items.length},'周轮换奖励'),
              viewOnly:true, weekRotation:state.items};
          }
          if (category === 'seasonRewards') {
            const plan = await planSeasonRewards(client,config,session.player,settings,usageFor(session));
            return {...output(plan,{candidates:plan.actions.length},'赛季奖励'),viewOnly:true};
          }
          if (category === 'military') {
            const planned = await planMilitaryScoring(client, protocolFor(client), config, session.player, settings, usageFor(session), { preview:true });
            const notes = [planned.state.reason, ...planned.notes].filter(Boolean);
            return { ...output({ actions:planned.actions, notes }, {}, '军备竞赛'), military:planned.state };
          }
          if (category === 'trialSweeps') {
            const { account } = scoped_(parsed);
            const { actions, ...sweeps } = await readTrialSweepPreview(client, protocolFor(client), config, session.player, settings, {
              channel: { clientInfo: account.login?.eworldClientInfo, language: account.login?.language },
              ledger: usageFor(session), freeEnabled: nativeTaskValues(settings, session.loop.tasks).trialSweep,
            });
            return { ...output({ actions }, { raids: sweeps.items.length }, '试炼扫荡'), trialSweeps: sweeps };
          }
          if (category === 'leagueBattle') {
            const ledger = usageFor(session), { leagueBattle } = settings;
            const pending = await readPendingLeagueFights(client, session.player, ledger);
            const notes = [];
            const used = usage.counters.leagueFights ?? 0, confirmed = ledger.confirmedCounters().leagueFights ?? 0;
            const progress = '本工具今日已确认挑战 ' + confirmed + (leagueBattle.dailyLimit ? '/' + leagueBattle.dailyLimit : '') + ' 次';
            if (!leagueBattle.enabled) notes.push('跨服积分赛自动挑战未开启');
            if (used >= limitOrUnlimited(leagueBattle.dailyLimit)) notes.push(leagueFightLimitText(used, leagueBattle.dailyLimit));
            const waiting = pending.some(row => row.evidence || row.blocksNewActions);
            const pendingCount = pending.filter(row => row.evidence || !row.verificationExpired).length;
            const fightNotes = pending.map(row => row.evidence ? row.text + '，等待挂机结算原记录' : row.text);
            if (waiting) {
              notes.push(...fightNotes);
              if (pending.some(row => row.blocksNewActions)) notes.push('核实期间暂停新增挑战和刷新');
              let league;
              try { ({ overview: league } = await readLeagueBattles(client, config, session.player, leagueBattle, [], { preview:true, omitRivals:true })); }
              catch (error) { notes.push('积分赛概况待同步 · ' + error.message); }
              return { ...output({ actions: [], notes }, { pending:pendingCount }, '跨服积分赛'), progress, league };
            }
            const excludedTargets = pending.filter(row => row.excludeOpponent).map(row => row.details.target);
            const state = await readLeagueBattles(client, config, session.player, leagueBattle, excludedTargets, { preview:true, ledger });
            const actions = notes.length ? [] : state.actions;
            if (notes.length && state.overview) delete state.overview.order;
            return { ...output({ actions, notes: [...notes, ...state.notes, ...fightNotes] },
              { candidates: actions.filter(action => action.kind === 'leagueFight').length, pending: pendingCount + (state.pendingRefresh ? 1 : 0) }, '跨服积分赛'), progress, league:state.overview };
          }
          if(['weekMerchant','heroRaidAuto','welfareExtras'].includes(category)){
            const state=category==='weekMerchant'?await readWeekMerchant(client,config,settings,{player:session.player,ledger:usageFor(session)})
              :category==='heroRaidAuto'?await readHeroRaidAuto(client,config,session.player,settings,undefined,usageFor(session),{
                advanceRounds:session.loop.advanceRounds,manualRunning:id=>session.heroRaids.get(id)?.view().running??false})
              :await readWelfareExtras(client,config,session.player,settings,{ledger:usageFor(session),churnOnly:payload.welfareScope==='churn'});
            return output(state,{candidates:state.actions.length},({weekMerchant:'不差钱商人',heroRaidAuto:'限时英雄活动',welfareExtras:payload.welfareScope==='churn'?'回归／成长助力':'补充福利'})[category]);
          }
          if(category==='passStage'){
            const {enabled,dailyLimit,passStage}=settings.welfareExtras;
            const state=await readWelfareExtras(client,config,session.player,{...settings,welfareExtras:{enabled,dailyLimit,passStage:true}},
              {ledger:usageFor(session),includeGrowth:false});
            if(!passStage){state.actions=[];state.notes.push('闯关达标自动领取未开启');}
            return output(state,
              {candidates:state.actions.length},'商城 · 闯关达标');
          }
          if (category === 'guildShip') {
            const player = session.player, ledger = usageFor(session);
            const generation = session.generation;
            const revision = observeGuildShipPreview(session, client);
            const readBoardStock = redShipSupplyEnabled(settings) ? async () => {
              const world = await surveyWorld(client, protocolFor(client), { config, player, ordersOnly: true, includeCargo: true });
              const available = guildShipFreeStock(world, settings, ledger, player)?.stock;
              return available ? { available, total: world.stock } : null;
            } : null;
            const state = await readGuildShipPreview(client, config, player, settings, ledger, { readBoardStock });
            if (session.client !== client || session.generation !== generation) throw new Error('账号连接已变化，请重新预览');
            return { ...output(state, { ships:state.view.ships.length }, '联盟商船'), guildShipPreviewRevision: revision };
          }
          if (category === 'guildMutual') {
            const plan = await readAutomaticGuildMutualPreview({client, config, player:session.player, ledger:usageFor(session)}, settings,
              () => session.mutualAid.view().running);
            return output(plan, plan.counts ?? {}, '常驻联盟互助');
          }
          if(category==='discountShop'){
            const ledger = usageFor(session), view = await readShopCatalog(client,config,session.player,'discount');
            const plan = planDiscountShop(view,session.player,settings,ledger);
            return { ...output(plan,{products:view.products.length},'折扣商店'),viewOnly:true };
          }
          if (category === 'shopSweep') {
            const shop = shopCatalog.find(row => row.id !== 'discount' && row.id === payload.shop);
            if (!shop) throw Error('请选择要预览的商店');
            const view = await readShopCatalog(client,config,session.player,shop.id);
            if (shop.id === 'ad') {
              const ready = view.products.filter(row => row.rewardKnown && row.remaining > 0).length;
              const reason = view.reason || (settings.activityAutomation.adRewards === false ? '广告奖励总开关已关闭'
                : !settings.schedule.adShop ? '领取广告商店资源已关闭'
                  : ready ? '有 '+ready+' 种商品尚有领取次数，执行前核对广告权益' : '今天没有可领取的商品');
              return { ...output({ actions:[],notes:[reason] },{ products:view.products.length },'广告商店'), viewOnly:true };
            }
            const plan = planShopSweep(view,session.player,settings,usageFor(session));
            return { ...output(plan,{ products:view.products.length },shop.name+'商店'), viewOnly:true };
          }
          if(category==='merchant'){
            const state=await readMerchantPreview(client,config,settings,usageFor(session),session.player,session.loop.everyMs);
            return {...output(state,{actions:state.actions.length},'海商王'),merchant:state.status};
          }
          if(category==='pirateRoutine')return {...output({actions:[],notes:['旧版重复派遣已停用']},{},'海盗派遣'),viewOnly:true};
          if (category === 'chipMine' || category === 'limitedBoss') {
            const ledger = usageFor(session), mine = category === 'chipMine';
            const checked = await (mine ? readChipMine : readLimitedBoss)(client, config, session.player, settings, ledger);
            const state = mine ? capMinePreview(checked, settings.chipMine, ledger) : checked;
            return { ...output(state, { fleets: state.fleets.length }, mine ? '硅矿采集' : state.activityName),
              dispatch: { fleets: state.fleets, fuel: state.fuel, pending: pendingPetrol(ledger) },
              ...(mine ? { progress: state.reason || `本次已核对 ${state.mines.length} 个矿区`,
                chipMine: { reason: state.reason, reward: state.reward, fightTimes: state.fightTimes,
                maxFightTimes: state.maxFightTimes, forecast:forecastChipMine(state,config,settings.chipMine,clock(client)) } } : {}) };
          }
          if(category==='appoint'){const state=await appointmentActivityPlan(client,config,session.player,activityAppointmentOptions(settings),usageFor(session));return {...output(state,{priorities:state.current.priors.length},'活动委任'),viewOnly:true};}
          if(category==='catcher'){const state=await readCatcherPlan(client,config,settings.catcher);return {...output(state,{candidates:state.actions.length},'海底捞月'),physicsStatus:catcherPlayStatus(usageFor(session),session.player),viewOnly:true,notes:[...state.notes,'执行时还会核对当日次数及未决账本。']};}
          if(category==='blindBox'){const state=await readBlindBoxPlan(client,config,settings.blindBox);return {...output(state,{candidates:state.actions.length},'双节盲盒'),viewOnly:true,notes:[...state.notes,'执行时还会核对当日次数及未决账本。']};}
          if(category==='ultra'){
            const state=dailyPreview(await readUltraPlan(client,config,session.player,settings.ultra,readUltraResultRecords(usageFor(session))),'ultra','ultra','lv');
            return {...output(state,{candidates:state.actions.length},'极限试炼'),viewOnly:true,candidates:state.candidates??[],notes:[...state.notes,'执行时还会核对当日次数、未决账本及活动窗口。']};
          }
          if(category==='snap'){const state=await readSnapPlan(client,config,settings.snap);return {...output(state,{candidates:state.actions.length},'水世界牌'),viewOnly:true,notes:[...state.notes,'执行时还会核对当日次数、未决账本及资源预算。']};}
          if(category==='expedition'){
            const scope='expedition:'+exactAutomationId(session.player.worldId)+':'+exactAutomationId(session.player.playerId);
            const records=usageFor(session).keyRecords({details:{scope}});
            const state=await readExpedition(client,config,session.player,settings.expedition,{presets:settings.lineups?.presets,records}),notes=[...state.notes];
            const pending=Object.values(records).filter(r=>!r.confirmed&&!r.expired);
            if(!settings.expedition.enabled)notes.unshift('本模块未启用；预览不会开启或执行');
            if(pending.length)notes.push('有'+pending.length+'笔结果待核实，执行器会先核实，不提交新动作');
            const actions=!settings.expedition.enabled || pending.length ? [] : state.actions.filter(action=>{
              const reason=expeditionAdvanceBlocker(action,usage,session.loop.advanceRounds,session.player,settings.expedition,records);
              if(reason)notes.push(action.label+'：'+reason);
              return !reason;
            });
            return output({actions,notes,blockers:state.stopReason?[state.stopReason]:undefined},{candidates:state.actions.length,pending:pending.length},'远征');
          }
          if(category==='heroExtra'){
            const state = await readHeroExtraGrowth(client,config,session.player,settings,usageFor(session));
            return { ...output(state,{candidates:state.actions.length+state.later.length,pending:state.pending.length},'英雄专项养成'), heroGrowthLater:state.later };
          }
          if(category==='guildFort'){
            const state=await readGuildFort(client,config,session.player,settings.guildFort,{ledger:usageFor(session)});
            return output(state,{candidates:state.actions.length,pending:state.pending.length},'联盟工事捐料');
          }
          const additions={
            petRoom:['海兽战备室',()=>readPetRoomTargets(client,config,session.player,settings.petRoom),'petRoomActions',settings.petRoom.dailyLimit],
            trialAuto:['试炼推关',async()=>dailyPreview(await readTrialTargets(client,config,session.player,settings.trialAuto,readTrialTargetRecords(usageFor(session),session.player),settings),'trialAuto','trial','raidId'),'trialAutoChallenges',settings.trialAuto.dailyLimit],
            guildRecruit:['联盟自助募兵',()=>readGuildRecruit(client,config,session.player,settings.guildRecruit),'guildRecruitOrders',settings.guildRecruit.dailyLimit],
          };
          if(additions[category]){
            const[label,load,counter,limit]=additions[category],state=await load(),notes=[...(state.notes??[])],used=usage.counters?.[counter]??0;
            if(!settings[category].enabled)notes.unshift('本模块未启用；预览不会开启或执行');
            if(used>=limitOrUnlimited(limit))notes.push('今日额度不足：'+used+'/'+limit);
            const scopePrefix=({'petRoom':'pet-room:','trialAuto':'trial-auto:','guildRecruit':'guild-recruit:'})[category];
            const pending=Object.values(usageFor(session).keyRecords({scopePrefix,unconfirmedOnly:true}))
              .filter(r=>!r.confirmed&&r.details?.scope?.startsWith(scopePrefix));
            if(pending.length)notes.push('有'+pending.length+'笔结果待核实，执行器会先核实，不提交新动作');
            return output({actions:used<limitOrUnlimited(limit)&&!pending.length?(state.actions??[]):[],notes},{candidates:state.actions?.length??0,pending:pending.length},label);
          }
          // 草稿预览的预留结果仅在本请求使用，绝不写入运行中的调度缓存。
          let previewCityReserved=[];
          if(['radar','pirateHunt','worldBoss'].includes(category)&&cityWarEnabled(settings)&&settings.cityWar.reserveDuringWar){
            const war=await readCityWar(client,protocolFor(client),config,session.player,settings.cityWar);
            previewCityReserved=war.reason?eligibleWarFleets(settings.cityWar):cityWarReservedFleets(war,settings);
          }
          if(category==='fleetDispatch'){
            const own=await client.request('MyFleetsRequest',{},'MyFleetsResponse');
            if(!Array.isArray(own.fleets))throw Error('舰队状态未同步');
            const table=fleetDispatchView(client,settings,usageFor(session),own.fleets,exactAutomationId(session.player.worldId));
            return {...output({actions:[],notes:['任务顺序：'+dispatchOrder(settings).map(k=>dispatchLabels[k]).join(' → '),'意向仅表示配置允许；派遣前仍核对目标和费用，正在执行的任务不抢占。']},{fleets:table.length},'舰队调度'),viewOnly:true,dispatch:{fleets:table.map(f=>({name:f.buildingId,reason:[f.reason,...f.reserved.map(r=>'预留给'+r),'允许顺序：'+(f.intents.map(i=>i.label).join(' → ')||'无'),'当前目标：'+(f.targetGrid??'主城')].filter(Boolean).join('；')}))}};
          }
          if(category==='pirateSweep'){
            const state=await readPirateSweeps(client,config,session.player,settings,readPirateSweepRecords(usageFor(session),session.player?.worldId));
            const notes=['今日已用 '+(state.used??'未同步')+'/'+(state.limit??'未同步')+' 次，剩余 '+(state.left??'未同步')+' 次'];
            for(const row of state.allocations) notes.push(row.name+' · 控制台已确认 '+(row.used-row.pending)+' 次'
              +(row.pending?' · 待核对 '+row.pending+' 次':'')+' · '
              +(row.quota===-1?'用剩余次数':'固定 '+row.quota+' 次')+(row.reason?' · '+row.reason:' · 最高已首杀 '+row.level+' 级'));
            if(state.reason)notes.push(state.reason);if(!settings.schedule.pirate)notes.push('海盗日常扫荡开关未开启');
            notes.push('三种海盗共用每日次数，不派遣舰队，不消耗汽油、耐久或钻石。');
            return output({actions:!state.reason&&settings.schedule.pirate?[{kind:'pirateSweep',label:'优先扫荡'+state.name+' '+state.level+'级（逐次回读确认）',costs:[]}]:[],notes},{remaining:state.left},'海盗扫荡');
          }
          if(category==='worldBoss'){
            const ledger=usageFor(session), batch=worldBossAutoBatchView(ledger);
            if(batch)return output({actions:[],notes:[batch.reason,'批次已完成 '+batch.completed+'/'+batch.total+' 场 · 全队保护中']},{},'世界Boss自动连战');
            const state=await readWorldBoss(client,config,session.player,settings,ledger,{cityReservedFleetIds:previewCityReserved});
            const rule=worldBossFirstBattleRule(settings,clock(client));
            const plan={actions:[],notes:[
              ...(rule.presets.length&&rule.presets.every(Boolean)?['出战顺序 '+rule.presets.map(p=>p.name).join(' → ')]:[]),
              rule.time?'每日 '+rule.time+'（北京时间）':'随托管检查',
              ...new Set([rule.reason,state.reason].filter(Boolean)),
            ]};
            if(!settings.worldBoss.enabled)plan.notes.push('世界Boss自动连战未开启');
            else if(!state.reason&&!rule.reason)plan.actions.push({kind:'worldBoss',label:state.fleets.find(f=>!f.reason).buildingId+' · 原队返航后续接 '+rule.presets.length+' 场 → 世界Boss '+state.boss.bossId,costs:[{id:'汽油',num:state.cost*rule.presets.length}]});
            return {...output(plan,{fleets:state.fleets.length},'世界Boss自动连战'),dispatch:{fleets:state.fleets,fuel:state.fuel,pending:pendingPetrol(ledger)}};
          }
          if (category === 'radar') {
            const ledger=usageFor(session),state=await readAllianceRadar(client,config,session.player,{settings,ledger,protocol:protocolFor(client)});
            const radarEntitlement=await readRadarBatchEntitlement(client,protocolFor(client),session.player,state);
            const plan=planRadarPreview(state,settings,ledger,client,{cityReservedFleetIds:previewCityReserved,radarEntitlement});
            if(!settings.radar.enabled)plan.notes.push(radarEntitlement.reason);
            return {...output(plan,{fleets:state.fleets.length,targets:state.events.length},'联盟情报'),dispatch:{fleets:plan.fleets,fuel:state.fuel,pending:pendingPetrol(ledger)}};
          }
          if (category === 'pirateHunt') {
            const snapshot=await inspectHunt(client,config,session.player),ledger=usageFor(session);
            const fleets=snapshot.view.fleets??[], worldId=exactAutomationId(session.player.worldId);
            const records=readFleetPlanRecords(ledger,worldId,fleets.map(fleet=>fleet.buildingId));
            for(const fleet of fleets)fleet.reason ||= (!settings.pirateHunt.fleetIds.includes(fleet.buildingId)?'未选择此舰队':'')|| fleetRecordReason(records,fleet.buildingId,worldId)||(previewCityReserved.includes(fleet.buildingId)?'城战时段预留':dispatchReservationReason(client,settings,'pirateHunt',fleet.buildingId,{ignoreOwners:['cityWar']}));
            const advance=session.pirateAdvance.view(), usage=ledger.snapshot({includeFactoryTasks:false}), player=session.player;
            const limit=advanceRoundBlocker(usage,session.loop.advanceRounds,player,'pirate',null,settings.pirateHunt.oncePerDay)
              || (!worldTimeWindow(clock(client),settings.pirateHunt).open?'不在所设海盗首杀执行时段':'');
            const selection=limit?{reason:limit}:selectPirateAdvance(snapshot,settings.pirateHunt,{
              spent:advance.running?advance.spent:0,pendingFuel:pendingPetrol(ledger),
              progress:advance.running&&advance.source==='loop'?advance:null,
            });
            const plan={actions:selection.reason?[]:[{kind:'pirateFirst',label:'首杀 · '+selection.fleet.name+' → '+selection.target.name+' '+selection.target.level+'级',costs:[{id:'汽油',num:selection.cost}]}],notes:[selection.reason||'首杀支持随挂机推进或在「手动 → 挑战」启动']};
            const rounds=advanceRoundsUsed(usage,player,'pirate');
            if(rounds!==null)plan.notes.push('今日自动首杀已开始 '+rounds+' 轮');
            return {...output(plan,{fleets:snapshot.view.fleets?.length??0,targets:snapshot.view.targets?.length??0},'海盗派遣'),dispatch:{fleets:snapshot.view.fleets,fuel:snapshot.view.fuel,pending:pendingPetrol(ledger)}};
          }
          if (category === 'cityWar') {
            const ledger = usageFor(session);
            const online = await readWorldOnlineReward(client, config, session.player);
            const guild = settings.schedule.guildWelfare ? await readGuild(client, config, session.player) : null;
            const withSpeed = cityWarSpeedEnabled(settings);
            const state = withSpeed
              ? await readCityWarSpeed(client, protocolFor(client), config, session.player, settings, { ledger })
              : await readCityWar(client, protocolFor(client), config, session.player, settings.cityWar);
            if (online.ready && state.now >= online.endTime) {
              online.ready = false;
              online.reason = '当前不在服务器城战在线奖励时段';
            }
            const plan = planCityWar(state, settings, { usage, keys: readCityWarPlanRecords(ledger, state, settings), pendingPetrol: pendingPetrol(ledger) });
            let speedBlockers;
            if (withSpeed) {
              const speedPlan = planCityWarSpeed(state, config, settings, ledger);
              plan.actions.push(...speedPlan.actions);
              speedBlockers = speedPlan.blockers;
              const linked = new Set(speedBlockers.map(row => row.reason));
              plan.notes.push(...speedPlan.notes.filter(note => !linked.has(note)));
            }
            if (!settings.schedule.worldOnlineRewards) plan.notes.push('城战在线奖励自动领取未开启');
            else if (online.ready && worldOnlineRewardKey(session.player, online)) {
              if (ledger.hasKey(worldOnlineRewardKey(session.player, online))) plan.notes.push('本档在线奖励已发送，等待计数确认，不重复领取');
              else plan.actions.push({ kind: 'worldOnlineReward', label: `领取城战在线奖励第 ${online.stage} 档`, costs: [] });
            }
            if (online.reason) plan.notes.push('城战在线奖励：' + online.reason);
            if (guild) {
              if (guild.welfareCount > 0) plan.actions.push({ kind: 'guildWelfare', label: `领取联盟福利礼包（${guild.welfareCount}份）`, costs: [] });
              else plan.notes.push('联盟福利：' + (guild.reason || (guild.welfareCount === 0 ? '当前无待领礼包' : '待领数量未确认')));
            }
            return { ...output(plan, { fleets: state.fleets.length, targets: state.targets.length }, '联盟城战'), onlineReward: online, cityWar: {
              fleets: plan.fleets, targets: plan.targets, nativeLimit: state.nativeLimit, startTime: state.startTime,
              endTime: state.endTime, inWindow: state.inWindow, fuel: state.fuel, reservedFleetIds: plan.reservedFleetIds,
              reason: state.reason, speedBlockers, defenceEnabled: cityWarDirectionEnabled(settings.cityWar, 'defence'), defenceTargets: plan.defenceTargets, defenceReservedFleetIds: plan.defenceReservedFleetIds } };
          }
          if (category === 'activity') {
            const state = await activityView(client, client.festivals ?? [], config);
            return { ...output({ actions: [], notes: ['此范围只读取活动开放状态，不推算充值、抽奖、消耗道具或付费动作。',
              ...(state.activities?.length ? state.activities.map(row => row.name + (row.endTime ? '：截至' + new Date(row.endTime * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '：开放时间未确认')) : ['当前未读到开放活动']),
              ...(state.lotteryError ? ['周抽奖状态未确认：' + state.lotteryError] : []), ...(state.orderError ? ['周订单状态未确认：' + state.orderError] : [])] }, { activities: state.activities?.length ?? 0 }, '活动状态（只读）'), viewOnly: true };
          }
          if (category === 'forge') {
            const protocol = protocolFor(client), ledger = usageFor(session);
            const state = await readEquipmentForge(client, protocol, config, session.player);
            const plan = planEquipmentForge(state, config, settings, { usage, keys:readForgePlanRecords(ledger,state) });
            return { ...output(plan, { factories:state.buildings.length }, '装备锻造'),
              forge:{ factories:plan.factories, gold:state.gold, season:state.season, forgeLevel:state.forgeLevel } };
          }
          if (category === 'antique') {
            const state = await readAntiqueUpgrade(client, protocolFor(client), config, session.player);
            const plan = planAntiqueUpgrade(state, config, settings,
              { usage, keys:usageFor(session).keyRecords({prefixes:['antique:'],unconfirmedOnly:true}) });
            return { ...output(plan, { antiques: state.antiques.length, suits: state.suits.length }, '藏品养成'),
              antique: { count: state.antiques.length, suits: state.suits.length, masterLv: state.masterLv, gold: state.gold } };
          }
          if (category === 'world') {
            const snapshot = await readTreasureLoot(client, protocolFor(client), config, session.player, { preferences: settings.treasure, opponentPreview: true });
            const ledger = usageFor(session);
            const pendingFuel = pendingPetrol(ledger);
            let reservedFleetIds = [];
            if (cityWarEnabled(settings) && settings.cityWar.reserveDuringWar) {
              const war = await readCityWar(client, protocolFor(client), config, session.player, settings.cityWar);
              reservedFleetIds = war.reason ? eligibleWarFleets(settings.cityWar) : cityWarReservedFleets(war, settings);
            }
            const task = settings.treasure.follow ? 'follow' : 'treasure';
            const unavailableFleets = Object.fromEntries(settings.treasure.fleetIds.map(id=>[id,dispatchReservationReason(client,settings,task,id)]));
            const unavailableRepairSpeedFleets = Object.fromEntries(settings.treasure.fleetIds.map(id=>
              [id,dispatchReservationReason(client,settings,task,id,{ignoreOwners:['maintenance']})]));
            const plan = planTreasureLoot(snapshot, config, settings, { usage, keys: readTreasurePlanRecords(ledger, snapshot, settings), pendingFuel,
              pendingDiamonds: ledger.pendingCounters().diamonds ?? 0, reservedFleetIds, unavailableFleets, unavailableRepairSpeedFleets });
            return { ...output(plan, plan.counts, '万吨巨轮'), treasure: { targets: plan.targets, fleets: plan.fleets, fuel: snapshot.fuel,
              checkWindow: plan.window, opponentPreview: previewTreasureOpponents(snapshot, settings.treasure, plan),
              fuelPerFleet: snapshot.fuelPerFleet, todayRewardTimes: snapshot.todayRewardTimes, rewardLimit: snapshot.rewardLimit,
              onlyTenThousand: settings.treasure.onlyTenThousand, participationMode: settings.treasure.participationMode, nextRefreshTime: snapshot.nextRefreshTime,
              shipTypes:settings.treasure.useSelectedTypes ? settings.treasure.shipTypes : null, fallback:plan.fallback,
              marchSpeed: settings.treasure.marchSpeedUp || settings.treasure.returnSpeedUp || settings.treasure.repairSpeedUp ? { balance: snapshot.diamonds,
                targetSeconds: settings.treasure.marchSpeedUp ? settings.treasure.marchTargetSeconds : null,
                returnTargetSeconds: settings.treasure.returnSpeedUp ? settings.treasure.returnTargetSeconds : null,
                used: usage.counters.treasureDiamonds ?? 0, limit: settings.treasure.dailyDiamondLimit,
                globalUsed: usage.counters.diamonds ?? 0, globalLimit: settings.resources.diamondDailyLimit,
                allowed: settings.resources.allowDiamonds } : null } };
          }
          if (category === 'heroes') {
            const list = normalize(await client.request('AllHeroRequest', {}, 'AllHeroResponse'));
            const bag = normalize(await client.request('AllItemRequest', {}, 'AllItemResponse'));
            const stock = new Map((bag.items ?? []).map(item => [item.itemId, Number(item.num)]));
            const plan = planHeroes({ config, heroes: list.heroes ?? [], itemNum: id => stock.get(id) ?? 0, playerLevel: session.player?.level ?? 1, settings });
            const actions = plan.steps.map(step => ({ ...step, label: step.kind === 'level' ? `${step.heroId} 从 ${step.from} 级升至 ${step.to} 级` : step.kind === 'star' ? `${step.heroId} 升至 ${step.to} 星` : `${step.heroId} 技能 ${step.slot + 1} 升至 ${step.to} 级` }));
            const checked = budgetPreview(actions, stock, settings, usage);
            return output({ ...checked, notes: [...plan.notes, ...checked.notes, ...(settings.loop.heroes ? [] : ['英雄养成未加入挂机，可在英雄页手动按本配置执行'])] }, { heroes: list.heroes?.length ?? 0 }, '英雄养成');
          }
          if (category === 'daily') {
            const flags = nativeTaskValues(settings, session.loop.tasks);
            const arenaOnly=payload.dailyScope==='arena', rewardsOnly=payload.dailyScope==='rewards';
            const reportArena=arenaOnly||payload.arenaReports===true&&!rewardsOnly;
            const includeTask=arenaOnly?id=>id===1005:rewardsOnly?id=>id===1006:undefined;
            const arenaEnabled=flags.arena && nativePreferenceEnabled(settings,'arena');
            const arenaLedger=usageFor(session);
            const daily = await surveyDailies(client, protocolFor(client), { config, player: session.player, settings,
              arenaRewards: settings.dailies.arenaMode==='reward' && arenaEnabled,
              arenaClimb: settings.dailies.arenaFastClimb && arenaEnabled,
              includeTask, probeGift:!arenaOnly, readArena:reportArena, arenaLedger, applyArenaDailyLimit: true, shopSeparate:true });
            const tasks = arenaOnly||rewardsOnly ? {plan:[],notes:[]}
              : selectTaskSettings(await surveyTasks(client, protocolFor(client), { config, player: session.player }), settings);
            const actions = [...tasks.plan];
            const notes = [...tasks.notes];
            for (const entry of daily.tasks) for (const action of entry.actions ?? []) {
              const key = dailyTaskKey(entry.task.id, action);
              if (!key || !flags[key] || !nativePreferenceEnabled(settings, key)) continue;
              if (rewardsOnly && key === 'paidGold') continue;
              actions.push({ ...action, kind: 'daily', label: `${entry.task.title}：${action.note ?? '执行一次'}` });
            }
            const bonus = reportArena ? arenaTopBonusPlan(daily.arenaInfo, config, session.player,
              Math.floor((Date.now() + (client.serverClockOffsetMs || 0))/1000)) : null;
            if (bonus?.scope) {
              const pending = Object.values(arenaLedger.keyRecords({ details:{scope:bonus.scope}, unconfirmedOnly:true }))
                .some(record=>record.details?.scope===bonus.scope && !record.confirmed && !bonus.claimed.includes(record.details.expected?.rank));
              if (pending) bonus.reason='前次冲榜奖励领取结果待确认';
              else if (flags.arenaTopBonus && nativePreferenceEnabled(settings,'arenaTopBonus')) {
                for (const rank of bonus.tiers) actions.push({ kind:'reward', label:`竞技场冲榜奖励 · 第 ${rank} 名档`, costs:[] });
              }
            }
            if (!arenaOnly && settings.dailies.enabled) {
              if (settings.dailies.claimTasks) for (const task of daily.daily?.dailyTask ?? []) if (task.progress >= task.targetProgress && !task.rewardClaimed) actions.push({ kind: 'reward', label: `领取每日任务 ${task.id} 奖励` });
              for (const action of daily.chests?.actions ?? []) if (action.request === 'DrawWeeklyRewardRequest' ? settings.dailies.claimWeeklyChest : settings.dailies.claimDailyChest) actions.push({ ...action, kind: 'reward', label: action.note });
              if (settings.dailies.claimGift) for (const action of daily.gift?.actions ?? []) actions.push({ ...action, kind: 'reward', label: action.note });
            }
            if (rewardsOnly) {
              const {enabled,dailyLimit,monthCard,seasonCard}=settings.welfareExtras;
              const used=usage.counters.welfareExtraActions??0;
              notes.push('补充福利今日已用 '+used+(dailyLimit?'/'+dailyLimit:'')+' 次');
              if (!enabled) notes.push('补充福利总开关未开启');
              else if (used>=limitOrUnlimited(dailyLimit)) notes.push('补充福利今日额度已用完');
              else {
                try {
                  const welfare=await readWelfareExtras(client,config,session.player,{...settings,welfareExtras:{enabled,dailyLimit,monthCard,seasonCard}},
                    {ledger:usageFor(session),includeGrowth:false});
                  actions.push(...welfare.actions.slice(0,limitOrUnlimited(dailyLimit)-used));
                  notes.push(...welfare.notes);
                } catch(error) { notes.push('补充福利读取失败 · '+error.message); }
              }
            }
            if (!arenaOnly && !rewardsOnly && (settings.trials.paid || settings.trials.ads)) {
              const account = scoped_(parsed).account, ledger = usageFor(session);
              for (const id of settings.trials.raidIds) {
                const state = await readTrialSweeps(client, protocolFor(client), config, session.player, settings, Number(id), {
                  channel:{clientInfo:account.login?.eworldClientInfo,language:account.login?.language},usage,
                  records:readTrialSweepRecords(ledger,session.player),pendingDiamonds:ledger.pendingCounters().diamonds ?? 0 });
                for (const mode of ['ad','paid']) {
                  if (!(mode==='paid'?settings.trials.paid:settings.trials.ads)) continue;
                  const option=state[mode], label=state.name+(mode==='paid'?'钻石扫荡':'免广告扫荡');
                  if (!option.allowed) { notes.push(label+'：'+option.reason); continue; }
                  actions.push({kind:mode==='paid'?'trialPaidSweep':'trialAdSweep',label,costs:mode==='paid'?[{id:'RUBY',num:option.cost}]:[]});
                }
              }
            }
            const checked = budgetPreview(actions, new Map([['RUBY', daily.ruby], ['ARENA_POINT', daily.arenaTickets]]), settings, usage);
            notes.push(...daily.tasks.filter(entry => entry.reason).map(entry => entry.task.title + '：' + entry.reason),...checked.notes);
            if(!arenaOnly&&!rewardsOnly)notes.push('此处预览日常任务与领奖。限时活动、挑战的开放状态可在对应页面查看。');
            const result=output({...checked,notes},{dailyTasks:daily.tasks.length},arenaOnly?'竞技场':rewardsOnly?'每日任务与福利':'日常与任务奖励');
            if(reportArena){
              const entry=daily.tasks.find(item=>item.task.id===1005);
              const task=daily.daily.dailyTask?.find(row=>row.id===1005);
              const arena={progress:task?`${task.progress}/${task.targetProgress}`:null,tickets:daily.arenaTickets,
                rewardUsed:daily.arena.used, rewardLimit:ARENA_REWARD_LIMIT, dailyLimit:daily.arenaLimit,
                condition:entry?.reason??(entry?.status==='done'?'今日任务已完成':entry?'':'今日任务未同步'),reports:null,
                bonus:{ endTime:bonus.endTime, open:bonus.open, bestRank:bonus.bestRank, tiers:bonus.tiers, reason:bonus.reason }};
              try{
                const reply=await client.request('ArenaReportRequest',{},'ArenaReportResponse',8000);
                if(Array.isArray(reply?.reports))arena.reports=reply.reports.filter(row=>row.isAttack===true&&Number.isSafeInteger(row.fightTime)&&row.fightTime>0)
                  .sort((a,b)=>b.fightTime-a.fightTime).slice(0,10)
                  .map(row=>({time:row.fightTime,opponent:row.nickname,result:row.isWin===true?'胜利':row.isWin===false?'战败':'待确认'}));
              }catch{ /* 独立战报读取失败不影响日常预览。 */ }
              result.arena=arena;
            }
            return result;
          }
          const ledger = usageFor(session);
          const survey = await surveyWorld(client, protocolFor(client), { config, player: session.player,
            includeCargo: settings.cargo.enabled || settings.factory.demandPriority.includes('cargo') || redShipSupplyEnabled(settings) });
          const extra = await surveyBaseAutomation(client, protocolFor(client), config, session.player, settings, survey, { ledger });
          const flags = nativeTaskValues(settings, session.loop.tasks);
          const spendKeys = ledger.keyRecords({ kinds:['farmSpeedRebased', 'factoryRebased'] });
          const worldPlan = planWorld(survey, { config, settings, usage, extraDemand: baseDemands(extra, config, settings), factoryDemandKnown: extra.demandKnown,
            farmSpeedArchiveKeys:spendKeys,
            enabled: kind => flags[worldTaskKey(kind)] === true, allowSpeedUp: flags.speedUp, allowReroll: settings.resident.reroll, minOrderExp: settings.resident.minExp });
          const extraPlan = planBaseAutomation(extra, config, settings, usage, { ledger });
          const nativePlan = await previewNativeAutomation(client, config, session.player, settings, flags, survey, usage, ledger);
          const pendingSpends = await currentBaseMaterialSpends(client, session.player, ledger);
          const farmSpeedBlockers = new Set(worldPlan.farmSpeedArchiveBlockers);
          const factorySpeedBlockers = new Set();
          const petFeedBlockers = new Map();
          const accelerator = { costs:[{ id:SPEED_UP_ITEM, num:1 }] };
          const factoryPending = factorySpeedUpBlockReason(accelerator, pendingSpends);
          if (factoryPending) factorySpeedBlockers.add(factoryPending);
          const worldActions = worldPlan.actions.filter(step => {
            if (step.request === 'StartFactoryProduceRequest') {
              const reason = petFeedPendingReason(step, ledger, session.player, pendingSpends);
              if (reason) { petFeedBlockers.set(step, reason); return false; }
            }
            const farm = step.request === 'FarmSpeedUpRequest';
            if (!farm && step.request !== 'SpeedUpFactoryProduceRequest') return true;
            const reason = farmSpeedUpBlockReason(step, pendingSpends) || factorySpeedUpBlockReason(step, pendingSpends) ||
              archivedFactorySpeedUpBlockReason(step, spendKeys, session.player);
            if (reason) (farm ? farmSpeedBlockers : factorySpeedBlockers).add(reason);
            return !reason;
          });
          if (flags.farm && settings.farm.enabled && (settings.farm.speedUp || settings.farm.speedUpAll) &&
              !worldPlan.actions.some(step => step.request === 'FarmSpeedUpRequest')) {
            const reason = farmSpeedUpBlockReason(accelerator, pendingSpends) || factoryPending;
            if (reason) farmSpeedBlockers.add(reason);
          }
          const plan = budgetPreview([...worldActions, ...extraPlan.actions.filter(step => !step.reconcileOnly), ...nativePlan.actions], survey.stock, settings, usage);
          const factoryBacklog = new Map(worldPlan.factoryBacklog.map(row => [row.id, { ...row }]));
          const included = new Set(plan.actions);
          const petBlockedProducts = new Map([...petFeedBlockers].map(([step, reason]) => [step.body.productId, reason]));
          const sourceNames = new Map(DEMAND_SOURCES);
          for (const step of worldPlan.actions) {
            if (step.request !== 'StartFactoryProduceRequest' || included.has(step) || step.demandPriority === undefined) continue;
            const id = step.body.productId, source = step.productionSourceLabel ?? sourceNames.get(step.productionSource) ?? step.productionSource;
            const previous = factoryBacklog.get(id);
            factoryBacklog.set(id, { id, name: step.displayProduct, num: (previous?.num ?? 0) + 1,
              factories: [...new Set([...(previous?.factories ?? []), step.displayFactory])],
              sources: [...new Set([...(previous?.sources ?? []), source])], reason: petBlockedProducts.get(id) || '等待满足消耗与库存限制',
              dependencyTargets: [...new Set([...(previous?.dependencyTargets ?? []), ...(step.dependencyTargets ?? [])])],
              priority: Math.min(previous?.priority ?? Infinity, step.demandPriority) });
          }
          return { checkedAt: new Date().toISOString(), usage, scopeLabel: '基地与点金',
            actions: plan.actions.map(step => ({ label: step.label, kind: step.kind, setting:step.setting,detail:step.detail, costs: (step.costs ?? []).map(item => ({ name: displayMaterial(config, item.id), num: item.num })) })),
            factoryQueue: worldPlan.factoryQueue.map(row => ({ ...row,
              reason: [...new Set(worldPlan.actions.filter(step => step.request === 'StartFactoryProduceRequest'
                && step.body.buildingId === row.buildingId && (included.has(step) || petFeedBlockers.has(step)))
                .map(step => petFeedBlockers.get(step) || factoryPendingReason(step, ledger, session.player)).filter(Boolean))].join('；') || row.reason,
              planned: plan.actions.filter(step => step.request === 'StartFactoryProduceRequest' && step.body.buildingId === row.buildingId).length })),
            factoryBacklog: [...factoryBacklog.values()].sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name, 'zh-CN'))
              .map(row => ({ ...row, icon: materialIcon(row.id) })),
            factoryShortages: factoryShortageView(worldPlan, included, ledger, session.player),
            gatherNotes: [...new Set([...(extraPlan.moduleNotes.gather ?? []), ...nativePlan.gatherNotes])],
            cargoNotes:nativePlan.cargoNotes,
            farmSpeedBlockers: [...farmSpeedBlockers],
            factorySpeedBlockers: [...factorySpeedBlockers],
            factoryPetFeedBlockers: [...new Set(petFeedBlockers.values())],
            museumDrops: museumDropPreview(config,extra.museum,settings.museum.targetFragments)
              .map(row=>({...row,name:displayMaterial(config,row.id)})),
            notes: [...new Set([...farmSpeedBlockers, ...factorySpeedBlockers, ...petFeedBlockers.values(),
              ...survey.notes, ...worldPlan.notes, ...extraPlan.notes, ...nativePlan.notes, ...plan.notes])],
            counts: { buildings: survey.buildings.length, factories: survey.factories.length, orders: survey.orders.length, maps: extra.museum?.exploreStages?.length ?? 0 },
          };
        }, '读取配置执行计划');
        json(result);
        return;
      }
      if (route === 'GET /api/art/index') {
        json(iconIndex());
        return;
      }
      if (route.startsWith('GET /api/art/icon/')) {
        const png = await iconThumb(decodeURIComponent(parsed.pathname.slice('/api/art/icon/'.length)));
        auth.authorize(req, { csrf: false });
        if (!png) { json({ error: 'not found' }, 404); return; }
        const etag = '"' + createHash('sha256').update(png).digest('hex').slice(0,24) + '"';
        const headers = { 'content-type': 'image/png', 'cache-control': 'no-store', etag };
        if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
        res.writeHead(200, headers); res.end(png); return;
      }
      // 保留旧图集接口兼容缓存中的旧页面。
      if (route.startsWith('GET /api/art/atlas/')) {
        const [, , , , bundle, file] = route.split('/').map((part) => decodeURIComponent(part));
        const found = atlasFile(bundle, file);
        if (!found) {
          json({ error: 'not found' }, 404);
          return;
        }
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
        res.end(fs.readFileSync(found));
        return;
      }
      if (route === 'GET /api/logs' || route === 'GET /api/logs/detail') {
        const owner = currentOwner(), context = journalContext(owner);
        const scope = parsed.searchParams.get('scope');
        const account = parsed.searchParams.get('account') ? scoped_(parsed).account.id : null;
        if (scope !== null && (account || !['owned','system'].includes(scope))) throw Error('日志范围无效');
        const allowedSessions = journalSessions(owner);
        if (route === 'GET /api/logs/detail') {
          const ids = parsed.searchParams.getAll('id').map(cursor => journalCursorId(cursor, context));
          if (!ids.length || ids.length > 32 || ids.some(id => !id)) {
            json({ error:'日志详情已失效，请刷新列表' }, 404); return;
          }
          const requested = new Set(ids);
          const items = journalEntries(owner, allowedSessions, scope, account).filter(row => requested.has(row.id))
            .map(({id,message,detail}) => ({id,message,detail}));
          if (!items.length) { json({ error:'日志已清空或超出留存范围' }, 404); return; }
          json({ context, items });
          return;
        }
        const before = parsed.searchParams.get('before'), after = parsed.searchParams.get('after');
        if (before !== null && after !== null) throw Error('日志分页游标冲突');
        const cursor = before ?? after;
        const sequence = cursor === null ? null : journalCursorId(cursor, context);
        if (cursor !== null && sequence === null) { json({ reset:true, context }); return; }
        const category = parsed.searchParams.get('category') ?? 'all';
        const grouped = Object.hasOwn(LOG_FILTER_CATEGORIES,category) ? LOG_FILTER_CATEGORIES[category] : null;
        const issuesOnly = parsed.searchParams.get('issues') === '1';
        const features = new Map(), oldestBySource = new Map(), matching = [];
        for (const entry of journalEntries(owner, allowedSessions, scope, account)) {
          if (!oldestBySource.has(entry.account)) oldestBySource.set(entry.account, entry.id);
          const key = journalCategory(entry), feature = journalFeature(entry,key);
          if (feature) features.set(feature, [feature,key,entry.feature.label]);
          if (issuesOnly && entry.level !== 'error' && entry.level !== 'warn') continue;
          if (category === 'all' || category === key || feature && category === feature || grouped?.includes(key)) matching.push(entry);
        }
        matching.sort((a,b) => b.id - a.id);
        const page = matching.filter(entry => sequence === null || (before !== null ? entry.id < sequence : entry.id > sequence))
          .slice(0, LOG_PAGE_SIZE);
        const tail = page.at(-1)?.id;
        const nextBefore = tail && matching.at(-1).id < tail ? context + tail : null;
        json({ context, ...journalSummary(owner, allowedSessions), matching:matching.length, nextBefore,
          items:page.map(logListItem), features:[...features.values()], oldestBySource:[...oldestBySource] });
        return;
      }
      if (route === 'POST /api/logs/clear') {
        needConfirm(jsonBody());
        const cleared = { before: logId, at: Date.now() }, owner = currentOwner();
        const scope = parsed.searchParams.get('scope');
        if (scope === 'system') {
          auth.authorize(req,{admin:true});
          const note = {...cleared,scope:'system'};
          systemLogClears.set(owner,note);
          for (const stream of streams) if (stream.owner === owner) {
            if (writeStream(stream, `event: logs-cleared\ndata: ${JSON.stringify(note)}\n\n`) && stream.liveJournal) queueJournalSummary(stream);
          }
          json(note);
          return;
        }
        if (scope !== null && scope !== 'owned') throw Error('日志范围无效');
        const targets = scope === 'owned' ? visibleStore(owner).accounts.map(account=>sessions.get(account.id)).filter(Boolean)
          : [scoped_(parsed).session];
        for (const session of targets) {
          session.log.length = 0;
          logCounts.delete(session.log);
          session.logClearBefore = cleared.before;
          session.logClearAt = cleared.at;
        }
        for (const stream of streams) {
          if (stream.owner !== owner) continue;
          if (!stream.ownedLogs && !targets.some(session=>session.id===stream.account)) continue;
          const note = !stream.ownedLogs ? cleared : scope==='owned'
            ? {...cleared,accounts:targets.map(session=>session.id)} : {...cleared,account:targets[0].id};
          if (writeStream(stream, `event: logs-cleared\ndata: ${JSON.stringify(note)}\n\n`) && stream.liveJournal) queueJournalSummary(stream);
        }
        json(scope === 'owned' ? {...cleared,accounts:targets.map(session=>session.id)} : cleared);
        return;
      }
      if (route === 'GET /api/events') {
        res.owner = currentOwner();
        res.account = parsed.searchParams.get('account') ? ownedAccount(loadStore(), parsed.searchParams.get('account')).id : null;
        res.ownedLogs = parsed.searchParams.get('scope') === 'owned';
        res.liveJournal = res.ownedLogs && parsed.searchParams.get('view') === 'live';
        // 重建订阅时允许传入游标，但只能沿用本次服务及当前系统用户的游标。
        res.logPrefix = res.ownedLogs ? journalContext(res.owner) : '';
        const logSession = sessions.get(res.account);
        const allowedSessions = res.ownedLogs
          ? journalSessions(res.owner)
          : logSession ? [logSession] : [];
        auth.bindStream(req, res);
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
          ...(res.liveJournal ? { 'x-accel-buffering':'no' } : {}),
        });
        streams.add(res);
        res.once('close', () => { streams.delete(res); pendingLogSummaries.delete(res); });
        const cursor = String(req.headers['last-event-id'] ?? (res.ownedLogs ? parsed.searchParams.get('cursor') : null) ?? '');
        const ownedSequence = res.ownedLogs && cursor.startsWith(res.logPrefix) ? Number(cursor.slice(res.logPrefix.length)) : 0;
        const since = res.ownedLogs
          ? (Number.isSafeInteger(ownedSequence) && ownedSequence > 0 && ownedSequence <= logId ? ownedSequence : 0)
          : Math.max(Number(cursor) || 0, logSession?.logClearBefore ?? 0);
        if (res.ownedLogs && !writeStream(res, `retry: 1000\nevent: log-context\ndata: ${JSON.stringify({ version: RUN_VERSION, owner: res.owner,
          ...(res.liveJournal ? { context:res.logPrefix } : {}) })}\n\n`)) return;
        if (logSession?.client) {
          const revision = observeGuildShipPreview(logSession, logSession.client, { announce: false });
          if (!writeStream(res, guildShipPreviewEvent(revision))) return;
        }
        for (const item of allowedSessions) {
          if (!item.logClearAt) continue;
          const note = { before: item.logClearBefore, at: item.logClearAt, ...(res.ownedLogs ? { account: item.id } : {}) };
          if (!writeStream(res, `event: logs-cleared\ndata: ${JSON.stringify(note)}\n\n`)) return;
        }
        const systemClear = systemLogClears.get(res.owner);
        if (systemClear && !writeStream(res, `event: logs-cleared\ndata: ${JSON.stringify(systemClear)}\n\n`)) return;
        if (res.liveJournal) {
          for (const event of logSession?.manualOperationEvents?.values() ?? []) {
            if (event.owner === res.owner && event.generation === logSession.generation && Date.now()-event.at <= 120000 &&
                !writeStream(res,event.payload)) return;
          }
          if (!writeStream(res, `event: log-summary\ndata: ${JSON.stringify(journalSummary(res.owner, allowedSessions))}\n\n`)) return;
          const heartbeat = setInterval(() => writeStream(res, ': keep-alive\n\n'), 25000).unref();
          res.once('close', () => clearInterval(heartbeat));
          res.flushHeaders();
          return;
        }
        const entries = [...globalLog, ...allowedSessions.flatMap(item => item.log)]
          .filter(entry => entry.owner === null || entry.owner === res.owner)
          .filter(entry => entry.account != null || entry.id > (systemClear?.before ?? 0))
          .sort((a, b) => a.id - b.id).slice(-LOG_LIMIT * (res.ownedLogs ? allowedSessions.length + 1 : 1));
        if (res.ownedLogs) {
          res.flushHeaders();
          replayLogHistory(res, entries.filter(entry => entry.id > since));
          return;
        }
        for (const entry of entries) {
          if (entry.id > since && !writeStream(res,`id: ${entry.id}\ndata: ${JSON.stringify(entry)}\n\n`)) return;
        }
        res.flushHeaders();
        return;
      }

      // ---- 通用 ----
      if (route === 'GET /api/resources') {
        auth.authorize(req, { admin: true });
        json(await resourcesView(undefined, parsed.searchParams.get('check') === '1', parsed.searchParams.get('release') === '1'));
        return;
      }
      if (route === 'POST /api/resources/wxapkg') {
        auth.authorize(req, { admin:true });
        if (body === null) throw new Error('微信包上传超过大小限制');
        let form;
        try { form = await new Response(body, { headers:{ 'content-type':req.headers['content-type'] } }).formData(); }
        catch { throw new Error('无法读取上传文件，请重新选择同一版本的两个微信包'); }
        const main = form.get('main'), protocol = form.get('protocol');
        if (Array.from(form.keys()).length !== 2 || !(main instanceof File) || !(protocol instanceof File) ||
          main.name !== WECHAT_MAIN_FILE || protocol.name !== WECHAT_PROTOCOL_FILE ||
          [main, protocol].some(file => !file.size || file.size > WECHAT_UPLOAD_FILE_LIMIT))
          throw new Error('请选择同版 __APP__.wxapkg 和 _src_chunks_.wxapkg，单个文件最大 16 MiB');
        const mainBytes = Buffer.from(await main.arrayBuffer()), protocolBytes = Buffer.from(await protocol.arrayBuffer());
        auth.requestCheck()();
        auth.authorize(req, { admin:true });
        installWechatPackage(mainBytes, protocolBytes);
        packageRevision++;
        publishedRelease = null;
        json(await resourcesView());
        return;
      }
      if (route === 'POST /api/resources/sync' || route === 'POST /api/resources/auto-update' || route === 'POST /api/resources/art-sync') {
        auth.authorize(req, { admin: true });
        const payload = jsonBody();
        if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json' || payload?.confirm !== true)
          throw new Error('需要确认资源更新操作');
        if (route === 'POST /api/resources/art-sync') {
          if (typeof payload.fetchMissing !== 'boolean') throw new Error('请选择本地同步或从 CDN 补图');
          const result = await syncResourceArt(payload.fetchMissing);
          json({ result, resources:await resourcesView(result) });
        } else if (route === 'POST /api/resources/auto-update') {
          resourceUpdates.setEnabled(payload.enabled);
          json(await resourcesView());
        } else {
          const result = await resourceUpdates.check();
          json({ result, resources: await resourcesView() });
        }
        return;
      }

      // ---- 账号 ----
      if (route === 'GET /api/accounts') {
        const store = visibleStore();
        if (parsed.searchParams.get('view') === 'status') {
          json({manualPolicy:manualPolicy(currentOwner()), accounts:store.accounts.map(({ id })=>({ id,status:accountStatus(sessionFor(id)) })) });
          return;
        }
        store.accounts.forEach(rememberLogName);
        json({
          activeId: store.activeId,
          manualPolicy:manualPolicy(currentOwner()),
          pendingAccounts: ownership.pendingFor(loadStore(), currentOwner()),
          accounts: store.accounts.map((account) => ({
            ...describeAccount(account, { active: account.id === store.activeId }),
            manualSlotKey:manualSlotKey(account.id),
            hasSiblingRoles:loginProfiles(store, account).length > 1,
            status: accountStatus(sessionFor(account.id)),
          })),
        });
        return;
      }
      if (route === 'GET /api/accounts/copy-settings' || route === 'POST /api/accounts/copy-settings') {
        const owner = currentOwner(), sourceId = parsed.searchParams.get('account');
        if (!sourceId) throw new Error('请选择配置来源角色');
        const findRole = (store, id) => {
          const account = store.accounts.find(row => row.id === id);
          if (!account) throw new AuthError('游戏账号不存在或不属于当前系统用户', 403);
          return account;
        };
        if (req.method === 'GET') {
          const store = visibleStore(owner), source = findRole(store, sourceId);
          const state = accountSettingsCopyState(owner, source);
          if (state.entry.recovery) throw new Error('来源角色的配置待恢复，请先核对并保存');
          const targets = store.accounts.filter(row => row.id !== sourceId).map(account => {
            const role = copyRoleLabel(account);
            try { return { ...role, version:accountSettingsCopyState(owner, account).version }; }
            catch { return { ...role, reason:'配置需先核对' }; }
          });
          json({ source:{ ...copyRoleLabel(source), version:state.version }, targets, fields:settingsCopyPaths });
          return;
        }
        const origin = (req.socket.encrypted ? 'https://' : 'http://') + req.headers.host;
        if (req.headers.origin && req.headers.origin !== origin || req.headers['sec-fetch-site'] === 'cross-site')
          throw new AuthError('请求来源不匹配，请从控制台复制配置', 403);
        const payload = jsonBody();
        const preview = payload?.preview === true;
        const mode = payload?.mode ?? 'all';
        if (!['all','fields'].includes(mode) || (mode === 'all' && payload?.fields !== undefined))
          throw new Error('请选择有效的复制范围');
        const fields = mode === 'fields' ? payload.fields : null;
        if (mode === 'fields' && (!Array.isArray(fields) || !fields.length || fields.length > settingsCopyPaths.length ||
            new Set(fields).size !== fields.length || !fields.every(key => settingsCopyPaths.includes(key))))
          throw new Error('请选择要复制的配置参数');
        if (!preview && payload?.confirm !== true) throw new Error('请确认覆盖目标角色的已保存配置');
        const selected = payload.targets;
        if (!Array.isArray(selected) || !selected.length || selected.some(row => typeof row?.id !== 'string'
          || !row.id || row.id === sourceId || typeof row.version !== 'string') ||
          new Set(selected.map(row => row.id)).size !== selected.length) throw new Error('请选择要复制配置的其他角色');
        const file = settingsFile(owner);
        const prepare = () => {
          const store = visibleStore(owner), source = findRole(store, sourceId);
          const targets = selected.map(row => findRole(store, row.id));
          const state = accountSettingsCopyState(owner, source);
          if (state.entry.recovery || state.version !== payload.sourceVersion) throw new Error('来源角色配置已变化，请重新打开复制窗口');
          const entries = targets.map((account, index) => {
            const target = accountSettingsCopyState(owner, account);
            if (target.version !== selected[index].version) throw new Error('目标角色配置已变化，请重新打开复制窗口');
            if (fields && target.entry.recovery) throw new Error(accountDisplayName(account) + ' 的配置待恢复，请先核对');
            const result = planCopiedAutomationSettings(state.entry.settings, target.entry.settings, fields);
            if (!fields) {
              const before = giftAutomation.enabled(owner, account.id), after = giftAutomation.enabled(owner, sourceId);
              if (before !== after) result.changes.push({ key:'giftCodes.automatic', before, after });
            }
            return { id:account.id, revision:target.entry.revision, recoveryId:target.entry.recovery?.id, ...result };
          });
          const previewKey = createHash('sha256').update(JSON.stringify([owner,sourceId,state.version,mode,
            fields ? [...fields].sort() : null, selected.map(row => [row.id,row.version])])).digest('hex');
          return { entries, previewKey, sourceName:accountDisplayName(source), settings:state.entry.settings };
        };
        if (preview) {
          const { entries, previewKey } = prepare();
          json({ previewKey, targets:entries.map(({ id,changes }) => ({ id,changes })) });
          return;
        }
        const { saved, sourceName } = withFileLock(ACCOUNTS_PATH, () => withFileLock(ownership.file, () =>
          withFileLock(file, () => withFileLock(giftAutomation.fileFor(owner), () => {
            const { entries, previewKey, sourceName, settings } = prepare();
            if ((payload.mode !== undefined || payload.previewKey !== undefined) && payload.previewKey !== previewKey)
              throw new Error('复制范围已变化，请重新预览差异');
            const changed = fields ? entries.filter(row => row.changes.length) : entries;
            const saved = fields
              ? (changed.length ? saveCopiedAutomationSettings(null, changed, {file}) : [])
              : giftAutomation.copyEnabled(owner, sourceId, changed.map(row => row.id),
                () => saveCopiedAutomationSettings(settings, changed, {file}));
            return { saved, sourceName };
          }))));
        let pending = 0;
        for (const { id, entry } of saved) {
          const session = sessions.get(id);
          if (!session) continue;
          try {
            adoptPreferences(session, entry);
            if (!fields && session.client) for (const task of automationTasks) rewardSchedule(session.client).clearTask(task.key);
            emit(session, 'info', '已从「' + sourceName + '」复制角色配置', { settingsCopied:true });
          } catch {
            session.preferencesRevision = 0;
            pending++;
            emit(session, 'warn', '角色配置已复制，运行状态同步待重试', { settingsCopied:true });
          }
        }
        json({ copied:saved.length, ids:saved.map(row => row.id), pending });
        return;
      }
      if (route === 'POST /api/accounts/export') {
        const { id, all, ids, includeSettings } = jsonBody();
        const store = visibleStore();
        if (includeSettings !== undefined && typeof includeSettings !== 'boolean') throw new Error('请选择有效的导出方式');
        let selected;
        if (ids !== undefined) {
          if (id !== undefined || all === true || !Array.isArray(ids) || !ids.length
            || ids.some(value => typeof value !== 'string' || !value) || new Set(ids).size !== ids.length)
            throw new Error('请选择要导出的账号');
          const requested = new Set(ids);
          selected = store.accounts.filter(account => requested.has(account.id));
          if (selected.length !== requested.size) throw new AuthError('游戏账号不存在或不属于当前系统用户', 403);
        } else {
          if (all !== true) ownedAccount(loadStore(), id);
          selected = all === true ? store.accounts : store.accounts.filter(a => a.id === id);
        }
        if (!selected.length) throw new Error('没有可导出的账号');
        const activeId = selected.some(a => a.id === store.activeId) ? store.activeId : selected[0].id;
        const backup = ids !== undefined || includeSettings !== undefined
          ? exportAccountBundle(selected, activeId, includeSettings === true, currentOwner())
          : { version: store.version, activeId, accounts: selected };
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
          'content-disposition': 'attachment; filename="accounts.json"' });
        res.end(JSON.stringify(backup, null, 2));
        return;
      }
      if (route === 'POST /api/accounts/import') {
        if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)
          throw new Error('仅接受本地控制台的账号导入请求');
        if (body === null || Buffer.byteLength(body) > ACCOUNT_BACKUP_MAX_BYTES) { json({ error: '账号备份不能超过 4 MB' }, 413); return; }
        if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
          throw new Error('请选择 JSON 账号备份文件');
        let payload;
        try { payload = jsonBody(); } catch { throw new Error('无法读取账号备份，请选择有效的 JSON 文件'); }
        const owner = currentOwner();
        if (payload?.preview === true) {
          const plan = planAccountImport(loadStore(), payload.backup, owner, ownership);
          json({ previewToken: plan.token, added: plan.added, skipped: plan.skipped,
            rows: plan.entries.map(({ id, title, existing, pending, settings, revision }) => ({
              id, title, existing, pending, hasSettings: settings !== null, confirmRestore: settings !== null && (existing || revision > 0),
            })) });
          return;
        }
        if (payload?.confirm !== true) throw new Error('请确认导入账号备份');
        const configFile = settingsFile(owner);
        const { result, saved } = withFileLock(ACCOUNTS_PATH, () => withFileLock(ownership.file, () => withFileLock(configFile, () => {
          const store = loadStore();
          const plan = planAccountImport(store, payload.backup, owner, ownership);
          const previewRequired = plan.modern || Object.hasOwn(payload, 'previewToken') || Object.hasOwn(payload, 'restoreIds');
          if (previewRequired && payload.previewToken !== plan.token) throw new Error('账号或配置已变化，请重新预览备份后导入');
          const restoreIds = payload.restoreIds ?? [];
          const optional = new Set(plan.entries.filter(row => row.settings && (row.existing || row.revision > 0)).map(row => row.id));
          if (!Array.isArray(restoreIds) || new Set(restoreIds).size !== restoreIds.length || restoreIds.some(id => !optional.has(id)))
            throw new Error('请选择备份预览中的有效账号配置');
          const confirmed = new Set(restoreIds);
          const entries = plan.entries.filter(row => !row.pending && row.settings && (!optional.has(row.id) || confirmed.has(row.id)));
          const next = confirmPendingImportSettings(plan, restoreIds);
          const accounts = next.accounts.filter(row => plan.ids.includes(row.id));
          const publish = () => {
            if (plan.pendingIds.length) saveStore(next);
            try {
              return entries.length ? saveCopiedAutomationSettings(null, entries, { file:configFile })
                .map(({ id, entry }) => ({ id, value:entry })) : [];
            } catch (error) {
              if (plan.pendingIds.length) saveStore(store);
              throw error;
            }
          };
          const saved = plan.ids.length ? ownership.commit({ ids:plan.ids, owner, existing:store.accounts, accounts,
            trustedFamily:false, readPublished:() => loadStore().accounts, publish }) : publish();
          const result = { added: plan.added, skipped: plan.skipped, ...(previewRequired ? { settingsRestored: saved.length } : {}) };
          return { result, saved };
        })));
        for (const { id, value } of saved) if (sessions.has(id)) adoptPreferences(sessions.get(id), value);
        if (result.added || saved.length) emit(null, 'info', '导入账号 ' + result.added + ' 个，恢复配置 ' + saved.length + ' 份');
        json(result);
        return;
      }
      if (route === 'GET /api/accounts/resources') {
        const { session } = scoped_(parsed), { client, player, generation } = session;
        const sameRole = client && lineupConnection(session, client, player);
        const current = () => stageFormationReady(session) && sameRole?.() && session.generation === generation;
        json(await readJob(session, async () => {
          if (!current()) throw Error('连接这个角色后可读取资源');
           const read = (stem,timeout=8000) => client.request(stem + 'Request', {}, stem + 'Response', timeout)
            .then(normalize).catch(() => null);
           const [resources, inventory, idle] = await Promise.all([read('AllResource'), read('AllItem'), read('AfkInfo',4000)]);
          if (!current()) throw Error('账号或区服已变化，请重新读取资源');
          if (!Array.isArray(resources?.list) && !Array.isArray(inventory?.items)) throw Error('资源余额未同步');
          const get = (rows, match, field) => {
            if (!Array.isArray(rows)) return null;
            const matches = rows.filter(match);
            if (matches.length === 0) return 0;
            return matches.length === 1 && Number.isSafeInteger(matches[0][field]) && matches[0][field] >= 0
              ? matches[0][field] : null;
          };
           const info = idle?.afkInfo, claimAt = afkClaimAt(info, session.preferences?.afk?.claimIntervalHours);
           const afk = claimAt ? { level:info.level, claimAt, fullAt:info.afkFinishTime,
             serverNow:Math.floor((Date.now() + (client.serverClockOffsetMs || 0))/1000) } : null;
           return { checkedAt: Date.now(), afk, balances: [
            ...[[3,'金币'], [4,'钻石']].map(([id,name]) => ({
              name, amount:get(resources?.list, row => row?.res === id, 'amount'), icon:resourceIcon(id),
            })),
            ...[['种子','种子'], ['汽油','汽油'], ['公会科技点','科技点'], ['加速器','加速器']].map(([id,name]) => ({
              name, amount:get(inventory?.items, row => row?.itemId === id, 'num'), icon:materialIcon(id),
            })),
          ] };
        }));
        return;
      }
      if (route === 'GET /api/accounts/month-cards') {
        const { session } = scoped_(parsed), { client, player, generation } = session;
        const sameRole = client && lineupConnection(session, client, player);
        const current = () => stageFormationReady(session) && sameRole?.() && session.generation === generation;
        const cards = await readJob(session, async () => {
          if (!current()) throw Error('连接该角色后可读取月卡');
          const cards = await readMonthCards(client, protocolFor(client));
          if (!current()) throw Error('账号或区服已变化，请重新读取月卡');
          return cards;
        });
        // 首充只读查询走同账号队列。没取得回包时标为待核对，不在并行时隙中以超时断开托管。
        const adPrivilege = await readRoleAdPrivilege({
          request: (...args) => enqueue(session, () => {
            if (!current()) throw Error('账号或区服已变化');
            return client.request(...args);
          }),
        }, loadConfigSafe()?.tables, player);
        if (!current()) throw Error('账号或区服已变化，请重新读取角色权益');
        json({ cards, adPrivilege });
        return;
      }
      if (route === 'GET /api/accounts/credential') {
        const store = visibleStore();
        const account = ownedAccount(loadStore(), parsed.searchParams.get('account'));
        if (!account) throw new Error('没有这个账号');
        json(parsed.searchParams.get('reveal') === '1' ? revealAccount(account) : describeAccount(account, { active: account.id === store.activeId }));
        return;
      }
      if (route === 'POST /api/accounts/active') {
        const payload = jsonBody();
        needConfirm(payload);
        const store = loadStore();
        const account = ownedAccount(store, payload.id);
        if (!account) throw new Error('没有这个账号');
        ownership.select(account.id, currentOwner());
        emit(null, 'info', `当前账号切到 ${describeAccount(account).title}`);
        json({ ok: true, activeId: account.id });
        return;
      }
      if (route === 'POST /api/accounts/label') {
        const payload = jsonBody();
        needConfirm(payload);
        withFileLock(ACCOUNTS_PATH, () => {
          const store = loadStore();
          const account = ownedAccount(store, payload.id);
          account.label = String(payload.label ?? '').trim() || null;
          saveStore(store);
          rememberLogName(account);
        });
        json({ ok: true });
        return;
      }
      if (route === 'POST /api/accounts/remove') {
        const payload = jsonBody();
        needConfirm(payload);
        const account = withFileLock(ACCOUNTS_PATH, () => {
          const store = loadStore();
          const row = ownedAccount(store, payload.id);
          const existing = [...store.accounts];
          removeAccount(store, row.id);
          ownership.commit({ ids:[row.id], owner:currentOwner(), existing, accounts:[row], publishedAccounts:[],
            publish:() => saveStore(store), readPublished:() => loadStore().accounts });
          ownership.clearSelection(row.id);
          return row;
        });
        const removed = sessions.get(account.id);
        if (removed) removed.generation += 1;
        cancelWaiting(account.id);
        removed?.loop.controller?.abort();
        removed?.pirateAdvance.stop('账号已删除'); removed?.stages.stop('账号已删除'); removed?.mutualAid.stop('账号已删除'); for (const task of removed?.trials.values() ?? []) task.stop('账号已删除');
        const restoring = pendingLineupJob(removed);
        if (restoring) await Promise.allSettled([restoring]);
        removed?.client?.stop();
        clearTimeout(removed?.cityWarAssignmentTimer);
        sessions.delete(account.id);
        emit(null, 'info', `已删除账号 ${describeAccount(account).title}`);
        json({ ok: true });
        return;
      }

      // ---- 手机号登录 ----
      if (route === 'POST /api/accounts/phone-login') {
        const payload = jsonBody();
        needConfirm(payload);
        const permit = auth.captureSession();
        const owner = permit.owner;
        if (phoneLoginBusy.has(owner)) throw new Error('已有手机号登录正在进行，请稍候');
        phoneLoginBusy.add(owner);
        let pending;
        try {
          prunePhonePending();
          const phone = String(payload.phone ?? '').trim();
          const password = String(payload.password ?? '');
          const code = String(payload.code ?? '').trim();
          if (!phone) throw new Error('请输入手机号或账号');
          if (!password && !code) throw new Error('请输入密码或短信验证码');
          const client = phoneLoginFactory({deviceDirectory:deviceDirectoryFor(owner)}), check = permit.check;
          pending = { id: randomUUID(), phone, owner, permit, createdAt: Date.now(), entries: [], errors: [], controller: new AbortController() };
          pending.release = permit.onRevoke(() => disposePhonePending(pending));
          pending.timer = setTimeout(() => disposePhonePending(pending), PHONE_PENDING_MS);
          pending.timer.unref?.();
          const accounts = password ? [{ label: 'APP 账号', account: await client.loginWithPassword(phone, password) }]
            : await client.loginWithSmsAccounts(phone, code);
          for (const result of accounts) {
            pending.controller.signal.throwIfAborted();
            check();
            if (result.error) {
              pending.errors.push({ account: result.label, error: result.error });
              continue;
            }
            try {
              const game = await client.gameLogin(result.account);
              check();
              const credential = client.credential(game, { account: phone });
              const openId = credential.login.eworldParams.openId;
              if (pending.entries.some(entry => entry.credential.login.eworldParams.openId === openId)) continue;
              const entry = { id: randomUUID(), label: result.label, credential, roles: [] };
              await readPhoneRoles(entry, owner, check, pending.controller.signal);
              pending.entries.push(entry);
            } catch (error) {
              check();
              pending.errors.push({ account: result.label, error: describeLogError(redactText(error.message)).message });
            }
          }
          check();
          pending.controller.signal.throwIfAborted();
          if (pending.entries.length) pendingPhoneLogins.set(pending.id, pending);
          json(phoneRoleView(pending));
        } finally {
          phoneLoginBusy.delete(owner);
          if (pending && !pendingPhoneLogins.has(pending.id)) disposePhonePending(pending);
        }
        return;
      }
      if (route === 'POST /api/accounts/phone-login/retry') {
        const payload = jsonBody();
        needConfirm(payload);
        const pending = pendingPhone(payload.id), owner = pending.owner;
        if (phoneLoginBusy.has(owner)) throw new Error('已有 APP 登录正在进行，请稍候');
        const entry = pending.entries.find(row => row.id === payload.account);
        if (!entry?.error) throw new Error('请选择读取失败的关联账号');
        phoneLoginBusy.add(owner);
        try {
          await readPhoneRoles(entry, owner, pending.permit.check, pending.controller.signal);
          pending.permit.check();
          json(phoneRoleView(pending));
        } finally { phoneLoginBusy.delete(owner); }
        return;
      }
      if (route === 'POST /api/accounts/phone-login/send-code') {
        const payload = jsonBody();
        needConfirm(payload);
        const permit = auth.captureSession();
        const phone = String(payload.phone ?? '').trim();
        if (!/^1[3-9]\d{9}$/.test(phone)) throw new Error('手机号格式不正确');
        const last = smsSendAt.get(phone) ?? 0;
        if (Date.now() - last < 60000) throw new Error('验证码已发送，请 60 秒后再试');
        if (smsSending.has(phone)) throw new Error('验证码正在发送，请稍候');
        smsSending.add(phone);
        try {
          const client = phoneLoginFactory({deviceDirectory:deviceDirectoryFor(permit.owner)});
          await client.requestSmsCode(phone);
          smsSendAt.set(phone, Date.now());
          permit.check();
          json({ ok: true, cooldown: 60 });
        } finally { smsSending.delete(phone); }
        return;
      }
      if (route === 'POST /api/accounts/phone-login/save') {
        const payload = jsonBody();
        needConfirm(payload);
        const pending = pendingPhone(payload.id);
        const selection = JSON.stringify(loginRoleIds(payload));
        if (pending.result) {
          if (pending.selection !== selection) throw new AuthError('该会话已保存所选角色', 409);
          json(await pending.result);
          return;
        }
        if (phoneLoginBusy.has(pending.owner)) throw new Error('角色读取尚未完成，请稍候');
        const selected = selectedLoginRoles(pending.entries, payload);
        pending.permit.check();
        const fallback = /^1[0-9]{10}$/.test(pending.phone) ? '手机 ' + maskPhone(pending.phone) : pending.phone;
        const saved = saveLoginProfiles(selected, pending.owner, fallback);
        pending.entries = [];
        pending.selection = selection;
        pending.result = savedLoginView(saved, pending.owner, 'APP 登录');
        json(await pending.result);
        return;
      }
      if (route === 'POST /api/accounts/phone-login/cancel') {
        const payload = jsonBody();
        if (payload.id) {
          const pending = pendingPhone(payload.id);
          if (!pending.result) disposePhonePending(pending);
        }
        json({ ok: true });
        return;
      }

      if (route === 'POST /api/accounts/alipay-login/devices') {
        const payload = jsonBody();
        if (payload?.confirm !== true) throw Error('请确认退出所选网页登录设备');
        const { id, deviceIds } = payload;
        if (!Array.isArray(deviceIds) || !deviceIds.length
          || deviceIds.some(deviceId => typeof deviceId !== 'string' || !deviceId || deviceId.length > 128)
          || new Set(deviceIds).size !== deviceIds.length) throw Error('请选择要退出的旧设备');
        const flow = requireScanFlow(scanChannels.alipay, id);
        const state = flow.login.status(id);
        if (state.phase !== 'devices') throw new AuthError('该扫码会话已离开设备管理，请查看当前登录进度', 409);
        const options = new Set((state.devices ?? []).map(device => device.id));
        if (deviceIds.some(deviceId => !options.has(deviceId))) throw Error('设备列表已变化，请重新选择');
        const check = auth.requestCheck();
        await flow.login.removeDevices(id, deviceIds, { check() { check(); flow.permit.check(); } });
        json(scanRoleView(flow, id));
        return;
      }
      if (route === 'POST /api/accounts/douyin-login/verification') {
        const payload = jsonBody();
        needConfirm(payload);
        const flow = requireScanFlow(scanChannels.douyin, payload.id);
        const check = auth.requestCheck();
        json(await flow.login.verifyInline(payload.id, {
          key:payload.key, input:payload.input, frame:payload.frame, frameId:payload.frameId,
          viewerId:payload.viewerId, manualViewKey:payload.manualViewKey, viewClosed:payload.viewClosed,
        }, () => {
          check();
          flow.permit.check();
        }));
        return;
      }
      if (route === 'POST /api/accounts/douyin-login/verification/frames') {
        const payload = jsonBody();
        const { id, viewerId, manualViewKey } = payload;
        needConfirm(payload);
        if (typeof viewerId !== 'string' || !/^[0-9a-f]{16}$/.test(viewerId)) throw Error('验证窗口编号无效');
        const flow = requireScanFlow(scanChannels.douyin,id);
        const requestCheck = auth.requestCheck();
        const check = () => { requestCheck(); flow.permit.check(); };
        check();
        if (res.destroyed) return;
        flow.verificationStream?.abort();
        const stream = flow.verificationStream = new AbortController();
        const { signal } = stream;
        const disconnect = () => stream.abort();
        const destroy = () => res.destroy();
        const release = flow.permit.onRevoke(disconnect);
        res.once('close',disconnect);
        signal.addEventListener('abort',destroy,{once:true});
        let key, frameId, lastMetadata, lastWriteAt = performance.now();
        try {
          res.writeHead(200,{ 'content-type':'application/vnd.cw.verification-frames',
            'cache-control':'no-store', 'x-accel-buffering':'no' });
          res.flushHeaders();
          while (!signal.aborted && flow.login.status(id).phase === 'verifying') {
            const streamSignal = AbortSignal.any([signal,AbortSignal.timeout(8500)]);
            let interrupt, result;
            const interrupted = new Promise((resolve,reject) => {
              interrupt = () => reject(streamSignal.reason);
              streamSignal.addEventListener('abort',interrupt,{once:true});
            });
            try {
              result = await Promise.race([flow.login.verifyInline(id,{viewerId,key,frameId,manualViewKey,streamSignal},check),interrupted]);
            } finally { streamSignal.removeEventListener('abort',interrupt); }
            if (signal.aborted) break;
            check();
            const { frame, ...metadata } = result;
            const serialized = frame || metadata.framePending || !metadata.active ? JSON.stringify(metadata) : null;
            const changed = serialized && serialized !== lastMetadata;
            if (frame || changed || performance.now() - lastWriteAt >= 5000) {
              if (frame && (!Buffer.isBuffer(frame) || frame.length > 2_000_000)) throw Error('验证画面格式无效');
              const details = Buffer.from(frame || changed ? serialized : '{"active":true}');
              const header = Buffer.alloc(8);
              header.writeUInt32BE(details.length,0);
              header.writeUInt32BE(frame?.length ?? 0,4);
              // 当前帧还没写完时不取下一帧，恢复后直接读取最新画面。
              res.cork();
              let ready;
              try {
                const headerReady = res.write(header);
                const metaReady = res.write(details);
                const frameReady = !frame || res.write(frame);
                ready = headerReady && metaReady && frameReady;
              }
              finally { res.uncork(); }
              if (!ready) await once(res,'drain',{signal:AbortSignal.any([signal,AbortSignal.timeout(5000)])});
              lastMetadata = serialized ?? lastMetadata;
              lastWriteAt = performance.now();
            }
            if (metadata.viewerClosed) break;
            if (!metadata.active || metadata.framePending) key = frameId = undefined;
            else if (frame) ({ key, frameId } = metadata);
            if (!metadata.pushed) await waitBeforeVerificationFrame(metadata.framePending ? 400 : 250,undefined,{signal});
          }
        } catch {
          res.destroy();
        } finally {
          signal.removeEventListener('abort',destroy);
          res.off('close',disconnect);
          release?.();
          if (flow.verificationStream === stream) flow.verificationStream = null;
          stream.abort();
          if (!res.destroyed) res.end();
        }
        return;
      }
      const scanRoute = /^(POST|GET) \/api\/accounts\/(alipay|douyin|wechat)-login\/(start|status|cancel|roles|save)$/.exec(route);
      const scanSource = scanRoute?.[2], scanChannel = scanChannels[scanSource];
      const scanAction = scanRoute?.[3];
      const browserScan = scanSource === 'alipay' || scanSource === 'douyin';
      if (req.method === 'POST' && scanAction === 'start') {
        const payload = jsonBody();
        needConfirm(payload);
        const scanRequestId = browserScan ? payload.scanRequestId : undefined;
        if (scanRequestId !== undefined && (typeof scanRequestId !== 'string' || !/^[a-f0-9]{32}$/.test(scanRequestId)))
          throw Error(scanChannel.label + '扫码请求编号无效');
        if (scanRequestId && res.destroyed) return;
        if (scanSource === 'douyin' && payload.showBrowser !== undefined && typeof payload.showBrowser !== 'boolean')
          throw Error('扫码窗口选项无效');
        const permit = auth.captureSession();
        const owner = permit.owner;
        let flow = scanChannel.sessions.get(permit.key);
        if (!flow) {
          flow = { owner, permit, source:scanSource, label:scanChannel.label, login:scanChannel.create(owner), pending:null, saving:false };
          scanChannel.sessions.set(permit.key, flow);
          const created = flow;
          flow.release = permit.onRevoke(() => {
            scanChannel.sessions.delete(permit.key);
            clearScanPage(created);
            clearScanRoles(created);
            created.completed = null;
            void Promise.resolve(created.login.close()).catch(() => {});
          });
        }
        if (flow.saving) throw Error('正在保存扫码角色，请稍候');
        const previous = flow.login.status();
        const replacing = scanSource === 'alipay' && scanRequestId && flow.page?.requestId !== scanRequestId && previous.id;
        if (replacing) {
          clearScanPage(flow);
          // 先标记旧会话取消。扫码控制器会等旧浏览器结束后再启动新会话。
          void flow.login.cancel(previous.id).catch(() => {});
        }
        if (replacing || previous.phase !== 'captured') clearScanRoles(flow);
        const starting = Promise.resolve(scanSource === 'douyin'
          ? flow.login.start({ showBrowser:payload.showBrowser === true })
          : flow.login.start());
        const state = flow.login.status();
        if (flow.pending && flow.pending.id !== state.id) clearScanRoles(flow);
        if (flow.page && (flow.page.id !== state.id || scanRequestId && flow.page.requestId !== scanRequestId)) clearScanPage(flow);
        if (scanRequestId && state.id && !flow.page) {
          flow.page = { id:state.id, requestId:scanRequestId };
          expireScanPageAfter(flow, SCAN_PAGE_START_MS);
        }
        // 先返回会话编号，浏览器启动期间也可取消。
        if (state.id) { void starting.catch(() => {}); json(state); }
        else json(await starting);
        return;
      }
      if (req.method === 'GET' && scanAction === 'status') {
        const id = parsed.searchParams.get('id');
        const flow = requireScanFlow(scanChannel, id);
        const state = scanRoleView(flow, id);
        if (flow.page && flow.page.requestId === parsed.searchParams.get('scanRequestId')) {
          if (SCAN_BROWSER_PHASES.has(state.phase)) expireScanPageAfter(flow, SCAN_PAGE_IDLE_MS);
          else clearScanPage(flow);
        }
        json(state);
        return;
      }
      if (req.method === 'POST' && scanAction === 'cancel') {
        let { id, scanRequestId } = jsonBody();
        if (browserScan && scanRequestId !== undefined) {
          const page = scanChannel.sessions.get(auth.captureSession().key)?.page;
          if (!page || page.requestId !== scanRequestId) { json({ ok: true }); return; }
          id = page.id;
        }
        const flow = requireScanFlow(scanChannel, id, { allowCompleted: true });
        if (flow.completed?.id === id) { json({ ok: true }); return; }
        clearScanPage(flow);
        clearScanRoles(flow);
        await flow.login.cancel(id);
        json({ ok: true });
        return;
      }
      if (req.method === 'POST' && scanAction === 'roles') {
        const payload = jsonBody();
        needConfirm(payload);
        const flow = requireScanFlow(scanChannel, payload.id);
        if (flow.saving) throw Error('正在保存扫码角色，请稍候');
        const state = scanRoleView(flow, payload.id);
        if (state.phase === 'captured') readScanRoles(flow);
        json(scanRoleView(flow, payload.id));
        return;
      }
      if (req.method === 'POST' && scanAction === 'save') {
        const payload = jsonBody();
        needConfirm(payload);
        const flow = requireScanFlow(scanChannel, payload.id, { allowCompleted: true });
        const selection = JSON.stringify(loginRoleIds(payload));
        if (flow.completed?.id === payload.id) {
          if (flow.completed.selection !== selection) throw new AuthError('该会话已保存所选角色', 409);
          json(await flow.completed.result);
          return;
        }
        if (flow.saving) throw Error('正在保存扫码角色，请稍候');
        const pending = flow.pending;
        if (!pending || pending.reading || pending.entry.error) throw Error('请先读取并选择区服角色');
        const selected = selectedLoginRoles([pending.entry], payload);
        const check = auth.requestCheck();
        const session = sessions.get(pending.accountId);
        flow.saving = true;
        try {
          const save = () => {
            check();
            flow.permit.check();
            if (flow.pending !== pending || pending.reading || flow.login.status(pending.id).phase !== 'captured'
              || selected.some(({choice}) => !pending.entry.roles.includes(choice)))
              throw Error('扫码结果已过期或角色已变化，请重新读取');
            const profiles = saveLoginProfiles(selected, flow.owner, flow.label + '账号');
            clearScanRoles(flow);
            const result = savedLoginView(profiles, flow.owner, flow.label + '扫码');
            flow.completed = { id:payload.id, selection, result, until:Date.now() + PHONE_PENDING_MS };
            return result;
          };
          // 保存扫码凭据只更新账号数据，暂停托管时也可执行。
          const saved = await (session ? enqueue(session, save, null, { allowPaused:true }) : save());
          try { await flow.login.cancel(payload.id); } catch { /* The completed session can already be expired. */ }
          json(saved);
        } finally { flow.saving = false; }
        return;
      }

      // ---- 连接 ----
      if (route === 'POST /api/accounts/pause') {
        const { account, session } = scoped_(parsed);
        const payload = jsonBody();
        const { paused, start = false } = payload;
        if (typeof paused !== 'boolean') throw new Error('请选择暂停或恢复');
        if (typeof start !== 'boolean' || (start && paused)) throw new Error('托管操作无效');
        if (start) needConfirm(payload);
        if (payload.switchRole === true && (!start || paused)) throw Error('角色切换需要启动托管');
        if (paused) await pauseAccountHosting(session);
        else if (payload.switchRole === true) await switchProfileHosting(account, session);
        else await resumeAccountHosting(account, session, start);
        json(accountStatus(session));
        return;
      }
      if (route === 'POST /api/connect') {
        const payload = jsonBody();
        const { account, session } = scoped_(parsed);
        const result = await connect(session, account, { allowLoginAfterKick: true });
        json({ ...result, status: accountStatus(session) });
        return;
      }
      if (route === 'POST /api/disconnect') {
        const { session } = scoped_(parsed);
        if (session.disconnecting) throw new Error('正在结束当前连接，请稍后重试');
        ++session.generation;
        cancelWaiting(session.id);
        stopLoop(session, '账号已断开');
        session.stages.stop('账号已断开'); session.mutualAid.stop('账号已断开'); for (const task of session.trials.values()) task.stop('账号已断开');
        const restoring = pendingLineupJob(session);
        if (restoring) {
          session.disconnecting = true;
          await Promise.allSettled([restoring]);
          session.disconnecting = false;
        }
        session.client?.stop();
        session.connecting = null;
        session.client = null;
        session.player = null;
        json({ ok: true, status: accountStatus(session) });
        return;
      }

      // ---- 旧采集环境恢复 ----
      if (route === 'GET /api/capture') {
        json({ running: false, phase: 'idle', log: [], recovery: captureRecoveryView(req) });
        return;
      }
      if (route === 'POST /api/capture/recover') {
        needConfirm(jsonBody());
        if (captureStarting) throw new Error('采集环境正在更改，请稍后再试');
        const record = captureRecovery.inspect();
        if (!record.pending) throw new Error('当前没有待恢复的采集记录');
        if (!canRecoverCapture(req, record)) throw new AuthError('仅采集发起用户或管理员可恢复', 403);
        if (!record.recoverable) throw new Error(record.error || '无法确认采集恢复记录');
        const checkAuth = auth.requestCheck();
        captureStarting = true;
        try { await captureRecovery.recover(record.id, checkAuth); }
        finally { captureStarting = false; }
        emit(null, 'info', '已恢复上次采集留下的系统设置');
        json({ running: false, phase: 'idle', log: [] });
        return;
      }
      if (route === 'POST /api/capture/start' || route === 'POST /api/capture/stop') {
        throw new AuthError('共享采集已停用，请使用对应平台的扫码登录或 APP 登录', 403);
      }

      // ---- 只读视图 ----
      if (route === 'GET /api/gift-codes/library') {
        res.setHeader('cache-control', 'no-store');
        json(giftLibraryView(req));
        return;
      }
      if (route === 'POST /api/gift-codes/library/refresh') {
        needConfirm(jsonBody());
        const check = auth.requestCheck();
        const result = await giftLibrary.refresh().then(added => ({ added }), error => ({ lastError:error.message }));
        check();
        json({ ...giftLibraryView(req), ...result });
        return;
      }
      if (route === 'POST /api/gift-codes/library/manual') {
        const payload = jsonBody();
        needConfirm(payload);
        const owner = currentOwner(), added = giftLibrary.addManual(owner, payload.codes);
        json({ ...giftLibraryView(req), added });
        return;
      }
      if (route === 'POST /api/gift-codes/library/channels/preview') {
        auth.authorize(req,{admin:true});
        json(await giftLibrary.previewChannel(jsonBody()));
        return;
      }
      if (route === 'POST /api/gift-codes/library/channels/save' || route === 'POST /api/gift-codes/library/channels/toggle') {
        auth.authorize(req,{admin:true});
        const payload = jsonBody();
        if (payload?.confirm !== true) throw Error('请确认礼包渠道变更');
        if (route.endsWith('/save')) json({key:giftLibrary.saveChannel(payload)});
        else json({enabled:giftLibrary.setChannelEnabled(payload.key,payload.enabled)});
        return;
      }
      if (route === 'GET /api/gift-codes/candidates') {
        const selected = parsed.searchParams.getAll('selected');
        const known = new Set(visibleStore().accounts.map(account => account.id));
        if (!selected.length || selected.some(id => !known.has(id))) throw new AuthError('请选择当前用户自己的兑换账号', 403);
        const ids = [...new Set(selected)];
        if (resourceSource() === 'manual') ids.forEach(enterManual);
        res.setHeader('cache-control', 'no-store');
        json(giftCodeCandidates(ids, Date.now(), giftLibrary.view(currentOwner())));
        return;
      }
      if(route==='GET /api/gift-codes'){
        const {session}=scoped_(parsed);
        json(giftCodeStatus(session.id));return;
      }
      if(route==='GET /api/gift-codes/accounts'){
        const owner = currentOwner();
        json({accounts:visibleStore(owner).accounts.map(account=>{
          const session=sessionFor(account.id);
          const base={id:account.id,title:accountDisplayName(account),paused:session.paused,connected:Boolean(session.client?.connected)};
          try{return {...base,...giftCodeSummary(account.id),automatic:giftAutomation.enabled(owner, account.id)};}
          catch(error){return {...base,running:false,total:0,counts:{},error:error.message};}
        })});return;
      }
      if (route === 'POST /api/gift-codes/automatic') {
        if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) throw Error('仅接受本地控制台的兑换设置');
        const payload = jsonBody();
        needConfirm(payload);
        if (!parsed.searchParams.get('account')) throw Error('请选择要设置自动兑换的账号');
        const { account } = scoped_(parsed);
        json({ automatic:giftAutomation.setEnabled(currentOwner(), account.id, payload.enabled) });
        return;
      }
      if(route==='POST /api/gift-codes/redeem' || route==='POST /api/gift-codes/preview'){
        const preview = route === 'POST /api/gift-codes/preview';
        if(req.headers.origin && req.headers.origin!=='http://'+req.headers.host)throw Error('仅接受本地控制台的兑换请求');
        const payload=jsonBody();
        if (!preview) needConfirm(payload);
        // 旧单账号调用不带 accounts，继续使用 URL 指定/当前账号；显式空数组不回退。
        const legacy=!Object.hasOwn(payload,'accounts');
        const ids=legacy?[scoped_(parsed).account.id]:payload.accounts;
        if(!Array.isArray(ids)||!ids.length||ids.some(id=>typeof id!=='string'))throw Error('请至少选择一个账号');
        const owner = currentOwner();
        const known=new Map(visibleStore().accounts.map(account=>[account.id,account]));
        if(ids.some(id=>!known.has(id)))throw new AuthError('批量操作包含不属于当前用户的游戏账号',403);
        const targets=[...new Set(ids)].map(id=>{
          const account=known.get(id);
          if(!account)return {id,title:id,blocked:'账号不存在'};
          const session=sessionFor(id),generation=session.generation;
          return {id,session,title:accountDisplayName(account),blocked:session.paused?'账号已暂停托管':'',dispatch:action=>{
            ownership.assert(id, owner);
            const latest=loadStore().accounts.find(item=>item.id===id);
            if(!latest||session.generation!==generation||session.paused)throw Error('原账号连接已变化');
            return progressionJob(session,latest,'gift-code-redeem',null,action);
          }};
        });
        const options = { retryCodes:payload.retryCodes, now:Date.now() };
        if (preview || Object.hasOwn(payload,'quote')) {
          if (preview && resourceSource() === 'manual') targets.forEach(({id}) => enterManual(id));
          const plan = previewGiftCodeBatch(targets,payload.codes,options);
          const contexts = targets.map(({id,session})=>[id,session?.generation,Boolean(session?.client?.connected)]);
          const quote = createHash('sha256').update(JSON.stringify([contexts,plan.items])).digest('hex');
          if (preview) {
            res.setHeader('cache-control','no-store');
            json({ ...plan, quote, accounts:targets.map(({id,title})=>({id,title})) });
            return;
          }
          if (payload.quote !== quote) throw Error('兑换清单已变化，请重新核对本轮');
        }
        // 本地已满的账号仍用于核对原报价，但不能进入兑换。旧客户端继续使用原来的全部目标。
        if (Object.hasOwn(payload,'executeAccounts')) {
          if (!Array.isArray(payload.executeAccounts) || !payload.executeAccounts.length ||
              payload.executeAccounts.some(id=>!ids.includes(id))) throw Error('本次兑换账号不在原清单中');
          const allowed=new Set(payload.executeAccounts);
          for (const target of targets) if (!allowed.has(target.id)) target.blocked='操作频繁';
        }
        const results=startGiftCodeBatch(targets,payload.codes,{...options,enterAccount:resourcesFor(owner).enterManual})
          .map((result,index)=>({...result,...targets[index]}));
        const started=results.filter(result=>result.accepted);
        if (results.every(row => row.code === 'ACCOUNT_RESOURCE_BUSY')) {
          json({code:results[0].code, error:results[0].error},429);
          return;
        }
        if(!started.length && results.every(result=>result.error))
          throw Error(results.map(result=>result.title+'：'+result.error).join('；'));
        const clientTicket=req.headers['x-cw-manual-ticket'];
        const ticket=typeof clientTicket==='string' && /^[0-9a-f-]{36}$/i.test(clientTicket) ? clientTicket : randomUUID();
        for(const result of started) {
          const {done,session}=result;
          result.manualGift=setManualGift(session,owner,ticket);
          const finish=()=>{
            const current=sessions.get(session.id) ?? session;
            if ((current.manualGift?.revision ?? 0)<=result.manualGift.revision) setManualGift(current,owner,null);
          };
          done.then(()=>{ finish(); emit(session,'info','礼包兑换完成，请查看兑换记录'); },
            ()=>{ finish(); emit(session,'error','礼包兑换中断，请核对记录'); });
        }
        if(started.length>1)Promise.allSettled(started.map(result=>result.done)).then(()=>emit(null,'info','批量礼包兑换结束：共 '+started.length+' 个账号，请查看兑换记录'));
        json({accepted:legacy?started.length>0:started.length,results:results.map(({id,title,accepted,error,planned,skipped,manualGift})=>({id,title,accepted,error,planned,skipped,manualGift}))});return;
      }
      if (route === 'GET /api/activity-history') {
        const { account, session } = scoped_(parsed);
        const world = exactAutomationId(session.player?.worldId ?? account.lastSeen?.worldId ?? account.login?.worldId);
        const now = Math.floor((Date.now() + (session.client?.serverClockOffsetMs || 0)) / 1000);
        json({ rows: activityHistory(account.id, world, now, {includeCurrent:parsed.searchParams.get('includeCurrent')==='1'}) });
        return;
      }
      if (['GET /api/league/order','POST /api/league/order','GET /api/league/formation','POST /api/league/formation'].includes(route)) {
        const { session } = scoped_(parsed);
        const { client, player, generation } = session;
        const editing = parsed.pathname === '/api/league/formation', epoch = client?.connectionEpoch;
        const current = () => client?.connected && session.client === client && session.player === player
          && session.generation === generation && client.connectionEpoch === epoch && !session.paused;
        if (!player || !current()) throw Error('请先连接当前账号，再核对积分赛阵容');
        const config = loadConfigSafe();
        if (!config) throw Error('游戏配置尚未同步');
        if (req.method === 'GET') json(await readJob(session, async () => {
          if (!current()) throw Error('账号连接已变化');
          const state = editing ? await readLeagueTeamEditor(client,config,player,{
            index:Number(parsed.searchParams.get('index')), token:parsed.searchParams.get('token'),
          },current) : await readLeagueTeamOrder(client,config,player,usageFor(session));
          if (!current()) throw Error('账号连接已变化');
          return state;
        }));
        else {
          const payload = jsonBody();
          needConfirm(payload);
          json(await enqueue(session, async () => {
            if (!current()) throw Error('账号连接已变化');
            return editing ? saveLeagueTeamFormation(client,config,player,usageFor(session),payload,current)
              : moveLeagueTeam(client,config,player,usageFor(session),payload,current);
          }, editing ? '积分赛阵容保存' : '积分赛队序换位'));
        }
        return;
      }
      if (route === 'GET /api/shops/catalog') {
        const { session } = scoped_(parsed);
        const { client, player, generation } = session;
        const current = () => client?.connected && session.client === client && session.player === player
          && session.generation === generation && !session.paused;
        if (!player || !current()) throw Error('请先连接当前账号，再读取商店');
        const config = loadConfigSafe();
        if (!config) throw Error('游戏配置尚未同步');
        const shop = parsed.searchParams.get('shop') ?? 'discount';
        const rulesOnly = parsed.searchParams.get('rules') === '1';
        json(await readJob(session, async () => {
          if (!current()) throw Error('账号连接已变化，请重新读取商店');
          const data = rulesOnly ? await readShopCatalog(client,config,player,shop)
            : await readShopTradingView(client,config,player,shop,session.preferences ?? settingsView(session).settings,usageFor(session));
          if (!current()) throw Error('账号连接已变化，请重新读取商店');
          return {
            ...data,
            products: data.products.map(product => ({
              ...product,
              rewards: product.rewards.map(reward => ({ ...reward, icon: materialIcon(reward.id) })),
              price: product.price?.count > 0
                ? { ...product.price, icon: materialIcon(product.price.id) }
                : product.price,
            })),
            refresh: data.refresh?.cost > 0 ? { ...data.refresh, icon: materialIcon('RUBY') } : data.refresh,
          };
        }));
        return;
      }
      if (route === 'POST /api/shops/action' || route === 'POST /api/shops/check') {
        const { account, session } = scoped_(parsed), payload = jsonBody();
        const trading = route.endsWith('/action');
        if (trading) needConfirm(payload);
        const config = loadConfigSafe();
        if (!config) throw Error('游戏配置尚未同步');
        const key = trading ? 'shop:'+String(payload.quote).slice(0,90) : 'shop-check:'+String(payload.shop).slice(0,25);
        json(await progressionJob(session,account,key,null,async (client, enabled) => {
          const player = session.player, allowed = () => enabled() && session.player === player;
          const ledger = usageFor(session), getSettings = () => session.preferences ?? settingsView(session).settings;
          const result = trading ? await executeShopTrade(client,config,player,payload,{
            getSettings,ledger,allowed,clientInfo:account.login?.eworldClientInfo,language:account.login?.language,
          }) : await reconcileShopTrades(client,config,player,payload.shop,ledger,allowed);
          if (trading) emit(session,result.status === 'confirmed' ? 'info' : 'warn',
            result.label || ('商店 · '+(result.reason ?? '等待结果核对')), { taskKey:'shopSweep.'+payload.shop });
          return result;
        },{connectedOnly:true,manualShop:trading}));
        return;
      }
      if (route === 'GET /api/week-chip' || route === 'POST /api/week-chip/execute') {
        const {account,session}=scoped_(parsed);
        const preview = req.method === 'GET';
        const miningForecast = preview && parsed.searchParams.get('mining') === '1';
        const payload = preview ? null : jsonBody();
        if (!preview) {
          needConfirm(payload);
          if (!/^[a-f0-9]{32}$/.test(payload.planKey ?? '')) throw Error('请先重新预览本轮加工方案');
        }
        const key = preview ? route + (miningForecast ? ':mining' : '') : route+':'+payload.planKey;
        json(await progressionJob(session,account,key,preview ? null : '硅晶达标加工',async (client,enabled)=>{
          const config=loadConfigSafe(), player=session.player, ledger=usageFor(session);
          if (preview) {
            const plan = await readWeekChipPlan(client,config,player,ledger);
            if (!miningForecast) return plan;
            if (!enabled()) throw Error('账号连接已变化，请重新读取');
            const settings = effectiveConsoleSettings(session).settings;
            let mining;
            try {
              const state = capMinePreview(await readChipMine(client,config,player,settings,ledger),settings.chipMine,ledger);
              mining = forecastChipMine(state,config,settings.chipMine,clock(client),plan.eventEndAt);
            } catch (error) { mining = {reason:error.message}; }
            if (!enabled() || session.player !== player) throw Error('账号连接已变化，请重新读取');
            return { ...plan, mining };
          }
          const result=await executeWeekChipPlan(client,config,player,ledger,payload.planKey,enabled);
          session.activityStatistics=null;
          for (const step of result.results) emit(session,step.status==='confirmed' ? 'info' : 'warn','硅晶达标 · '+step.label+(step.reason ? ' · '+step.reason : ' · 已确认'),{taskKey:'welfareChip'});
          return result;
        },{read:preview,connectedOnly:true}));
        return;
      }
      if(route==='GET /api/activity-statistics'){
        const {account,session}=scoped_(parsed);
        const directory=parsed.searchParams.get('directory')==='1';
        const catalogOnly=directory&&parsed.searchParams.get('catalog')==='1';
        const refresh=parsed.searchParams.get('refresh')==='1';
        const load=async (client, enabled)=>{
          const player = session.player;
          const settings = session.preferences;
          const cached=session.activityStatistics;
          if (!refresh && cached?.client===client && cached.player===player && cached.settings===settings &&
              Date.now()-cached.at<60000 && (!directory||cached.value.directory)) return cached.value;
          const recent = session.activityCalendar;
          const reuseCalendar = !refresh&&recent?.client===client&&recent.player===player
            &&Date.now()-recent.at<10000 ? recent.calendar : undefined;
          let calendarRead;
          const value=await readActivityStatistics(client,loadConfigSafe(),player,usageFor(session),{
            directory,settings,catalogOnly,reuseCalendar,
            onCalendar:calendar=>{calendarRead={client,player,calendar,at:Date.now()};},
          });
          if (!enabled() || session.player !== player) throw Error('账号连接已变化，请刷新活动进度');
          if (calendarRead) session.activityCalendar=calendarRead;
          if(catalogOnly)return value;
          if (value.directory) {
            try { rememberActivityWindows(account.id, exactAutomationId(player?.worldId), value.directory); }
            catch (error) { emit(session, 'warn', '活动期次保存失败：' + error.message); }
          }
          session.activityStatistics={client,player,settings,at:Date.now(),value};return value;
        };
        const key=JSON.stringify([route,directory,catalogOnly,refresh]);
        json(await progressionJob(session,account,key,null,load,{read:true,connectedOnly:directory}));return;
      }
      if(parsed.pathname==='/api/activity-automation'&&['GET','POST'].includes(req.method)){
        const {session}=scoped_(parsed), current=settingsView(session);
        if(req.method==='POST'){
          const payload=jsonBody();
          const definition = ACTIVITY_DIRECTORY_CONTROLS.find(row => row.key === payload?.key);
          if(!definition||typeof payload.enabled!=='boolean'
            ||Object.keys(payload).some(key=>!['key','enabled','revision','baseRevision'].includes(key)))throw Error('请选择有效的活动总开关');
          if(payload.revision!==current.revision||!current.revision&&payload.baseRevision!==current.baseRevision)throw new SettingsError({revision:'设置已更新，请刷新活动后重试'});
          const next = setAutomationControl(current.settings, definition.setting ?? 'activityAutomation.' + payload.key, payload.enabled);
          adoptPreferences(session,saveConsoleSettings(session,next,{revision:current.revision,catalog:current.catalog}));
          if (session.client) for (const task of definition.tasks) rewardSchedule(session.client).clearTask(task);
        }
        const fresh=settingsView(session);
        json({settings:{...fresh.settings.activityAutomation,guildShip:fresh.settings.guildShip.enabled},revision:fresh.revision,baseRevision:fresh.baseRevision,controls:ACTIVITY_DIRECTORY_CONTROLS,
          idleModules:activityIdleModules(fresh.settings)});return;
      }
      if(parsed.pathname==='/api/appointments/settings'&&['GET','POST'].includes(req.method)){
        const {session}=scoped_(parsed), current=settingsView(session);
        if(req.method==='POST'){
          const payload=jsonBody();
          if(!payload?.settings||Object.keys(payload).some(key=>!['settings','revision','baseRevision'].includes(key)))throw Error('委任设置格式不正确');
          if(payload.revision!==current.revision||!current.revision&&payload.baseRevision!==current.baseRevision)throw new SettingsError({revision:'委任设置已更新，请重新载入'});
          const next=structuredClone(current.settings);next.appointments=payload.settings;
          adoptPreferences(session,saveConsoleSettings(session,next,{revision:current.revision}));
        }
        const fresh=settingsView(session);
        json({settings:fresh.settings.appointments,revision:fresh.revision,baseRevision:fresh.baseRevision,
          options:APPOINTMENT_PRIORITIES.map(({id,label})=>({value:id,label}))});return;
      }
      if (route === 'GET /api/activity-ranks') {
        const { session } = scoped_(parsed);
        if (!stageFormationReady(session)) {
          json({ tabs: [], reason: '连接账号后查看排行榜' });
          return;
        }
        const tabs = activityRankCatalog(session.client, loadConfigSafe(), session.player);
        json({ tabs: tabs.map(({ key, label }) => ({ key, label })) });
        return;
      }
      if (route === 'GET /api/activity-ranks/view') {
        const { account, session } = scoped_(parsed);
        const rankKey = parsed.searchParams.get('key');
        const openRank = ['orders','stages','pirate','war'].includes(rankKey);
        const name = rankKey === 'merchant' ? '海商王个人利润榜' : openRank ? '开服冲榜'
          : rankKey === 'week-cross' ? '军备竞赛排行' : '活动排行榜';
        if (!stageFormationReady(session)) throw Error('请先连接当前账号，再查看' + name);
        const { client, player, generation } = session;
        const sameConnection = lineupConnection(session, client, player);
        const current = () => stageFormationReady(session) && session.generation === generation && sameConnection();
        const check = auth.requestCheck();
        const page = rankKey === 'week-cross' && parsed.searchParams.get('connectedOnly') === '1'
          ? 1 : Number(parsed.searchParams.get('page') || 1);
        const key = JSON.stringify([route, generation, client.connectionEpoch, rankKey, String(page)]);
        const changed = '账号连接已变化，请刷新' + name;
        const ranking = await progressionJob(session, account, key, null, async (readyClient, enabled) => {
          const beforeSend = () => enabled() && current();
          if (!beforeSend()) throw Error(changed);
          return readActivityRanking(readyClient, loadConfigSafe(), player, rankKey, page, { timeout: 10_000, beforeSend });
        }, { read:true, connectedOnly:true, readOptions:{ acquireTimeout:5_000 } });
        check();
        ownership.assert(account.id, currentOwner());
        if (!current()) throw Error(changed);
        json(ranking);
        return;
      }
      if (route === 'GET /api/season/view') {
        const { account, session } = scoped_(parsed);
        const kind = parsed.searchParams.get('view') ?? 'overview';
        if (!['overview','merit','tech','mail','team'].includes(kind)) throw Error('请选择赛季总览页签');
        const check = auth.requestCheck();
        const view = await progressionJob(session, account, 'season-view:' + kind, null, (client, enabled) =>
          kind === 'team' ? readSeasonTeam(client, loadConfigSafe(), session.player, usageFor(session))
            : readSeasonPreview(client, session.player, kind, enabled), { read:true, connectedOnly:true });
        check();
        ownership.assert(account.id, currentOwner());
        json(view);
        return;
      }
      if (route === 'POST /api/season/team/action') {
        const { account, session } = scoped_(parsed);
        const payload = jsonBody(); needConfirm(payload);
        const operation = seasonTeamOperation(payload), player = session.player;
        json(await progressionJob(session, account, 'season-team:' + JSON.stringify(operation), '赛季组队',
          (client, enabled) => runSeasonTeamOperation(client, loadConfigSafe(), player, operation, {
            enabled:() => enabled() && session.player === player,
            getSettings:() => {
              const saved = syncSavedSettings(session);
              return currentPreferences(session) ?? saved.settings;
            },
            ledger:usageFor(session),
          }), { connectedOnly:true }));
        return;
      }
      if (route === 'GET /api/resources/today') {
        const {account,session}=scoped_(parsed);
        const now=Date.now()+(session.client?.serverClockOffsetMs??0);
        const view = dailyResources.view(account.id,session.player,loadConfigSafe(),now,
          (first,last) => usageFor(session).diamondDebits(first,last));
        json({...view,connected:!!session.client?.connected&&!session.paused});return;
      }
      if (route === 'GET /api/overview') {
        const { account, session } = scoped_(parsed);
        if (session.claiming) await session.claiming;
        session.overviewRead ??= readJob(session, () => overview(session, account)).finally(() => { session.overviewRead = null; });
        json(await session.overviewRead);
        return;
      }
      if (['GET /api/chat', 'GET /api/chat/profile', 'GET /api/chat/emojis', 'POST /api/chat/send'].includes(route)) {
        const requestedAccount = parsed.searchParams.get('account');
        if (!requestedAccount) throw Error('请选择当前聊天账号');
        const { session } = scoped_(parsed);
        if (session.id !== requestedAccount) throw Error('聊天账号已变化，请重新选择');
        const { client, player, generation } = session;
        const epoch = client?.connectionEpoch;
        const active = () => client?.connected && !!player && !session.paused && !session.disconnecting
          && session.client === client && session.player === player && session.generation === generation && client.connectionEpoch === epoch;
        const checkAuth = auth.requestCheck();
        const current = () => {
          checkAuth();
          ownership.assert(session.id, currentOwner());
          if (!active()) throw Error('请先连接当前角色，再查看聊天');
        };
        current();
        if (session.chatView?.client !== client || session.chatView.player !== player
          || session.chatView.generation !== generation || session.chatView.epoch !== epoch) {
          session.chatView?.chat.dispose();
          const chat = createGameChat(client, { player, config:loadConfigSafe(), changed(channels) {
            if (!active()) return;
            const event = 'event: chat-changed\ndata: ' + JSON.stringify({ channels }) + '\n\n';
            for (const stream of streams) if (stream.account === session.id) writeStream(stream, event);
          } });
          session.chatView = { client, player, generation, epoch, chat, scope: randomUUID() };
        }
        const { chat, scope } = session.chatView;
        if (route === 'POST /api/chat/send') {
          const payload = jsonBody();
          needConfirm(payload);
          if (payload.scope !== scope) throw Error('聊天角色已变化，请重新打开频道。');
          json(await chat.send(payload, work => enqueue(session, work), current));
          return;
        }
        // 聊天历史与资料回包不带请求目标。使用读取时隙，超时后隔离旧连接的迟到回包。
        const schedule = work => readJob(session, () => client.interleaveRead ? client.interleaveRead(work) : work());
        const channel = parsed.searchParams.get('channel') ?? 'world', peer = parsed.searchParams.get('peer');
        if (route === 'GET /api/chat/profile') {
          const openedScope = parsed.searchParams.get('scope');
          if (openedScope && openedScope !== scope) throw Error('聊天角色已变化，请重新打开频道。');
          json(await chat.profile(peer, channel, schedule, current, parsed.searchParams.get('conversation')));
        } else {
          const data = route === 'GET /api/chat/emojis'
            ? await chat.emojis(schedule, current)
            : await chat.read(channel, schedule, current, { peer, refresh: parsed.searchParams.get('refresh') === '1' });
          json({ ...data, scope });
        }
        return;
      }
      if (route === 'GET /api/heroes') {
        const { account, session } = scoped_(parsed);
        json(await heroes(session, account));
        return;
      }
      if (route === 'GET /api/world/pet-level-roster') {
        const {session} = scoped_(parsed), {client,player,generation} = session;
        const current = () => stageFormationReady(session) && session.client === client && session.player === player && session.generation === generation;
        if (!current()) throw Error('连接此角色后可读取海兽名单');
        json(await readJob(session,async () => {
          const {pets} = await client.request('AllPetRequest',{},'AllPetResponse',8000);
          if (!current() || !Array.isArray(pets)) throw Error('角色已变化或海兽名单未同步');
          const tables = loadConfigSafe()?.tables;
          const species = new Map((tables?.PetSpeciesCfg?.data ?? []).map(row=>[row.spId,row.name]));
          const names = new Map((tables?.PetBreedCfg?.data ?? []).map(row=>[row.petId,species.get(row.spId)]));
          return {pets:pets.map(pet=>({value:exactAutomationId(pet.uid),label:(names.get(pet.petId) ?? pet.petId)+' · '+pet.level+' 级'})).filter(row=>row.value)};
        }));
        return;
      }
      if (route === 'GET /api/heroes/owned') {
        const { account, session } = scoped_(parsed);
        json(await progressionJob(session, account, route, null, async client => ({
          heroes: await readOwnedHeroOptions(client, loadConfigSafe()),
        }), { read: true, connectedOnly: true }));
        return;
      }
      if (route === 'GET /api/hero-details') {
        const { account, session } = scoped_(parsed);
        json(await progressionJob(session, account, route, null, client =>
          readHeroDetails(client, loadConfigSafe(), session.player, settingsView(session).settings),
        { read: true, connectedOnly: true }));
        return;
      }
      if (route === 'GET /api/pet-room/assignment' || route === 'POST /api/pet-room/assignment') {
        const {session} = scoped_(parsed), {client,player,generation} = session;
        const saving = req.method === 'POST', data = saving ? jsonBody() : {};
        if (saving) needConfirm(data);
        const buildingId = saving ? data.buildingId : parsed.searchParams.get('buildingId');
        if (typeof buildingId!=='string' || !buildingId || buildingId.length>128) throw Error('请选择战备室位置');
        const connected = client && lineupConnection(session,client,player), checkAuth = auth.requestCheck();
        const current = () => {
          checkAuth();
          return stageFormationReady(session) && connected?.() && generation===session.generation;
        };
        if (!current()) throw Error('连接当前角色后再安排海兽上阵');
        const options = {...data,buildingId,generation:RUN_VERSION+':'+generation,enabled:current};
        if (!saving) {
          json(await readJob(session,async()=>{
            if (!current()) throw Error('账号已切换，请刷新战备室');
            return readPetRoomChoices(client,loadConfigSafe(),player,options);
          },petRoomReadOptions));
          return;
        }
        const blocked = () => session.gearAutomation?.running && session.gearAutomation.kind==='pet'
          ? '请先停止海兽自动洗炼，再更换战备室海兽'
          : session.lineupJob || session.stageFormationSaving || readLineupRuntime(session.id).pending
            ? '当前挑战或阵容操作尚未结束，请稍后更换海兽' : '';
        const execute = () => withLineupLock(session.id,()=>{
          if (!current()) throw Error('账号已切换，请刷新战备室');
          const reason = blocked();
          if (reason) throw Error(reason);
          return changePetRoomOccupant(client,loadConfigSafe(),player,{...options,enabled:()=>current() && !blocked()});
        });
        const result = await queueManualAction(session, async()=>{
          const outcome = client.protocolWindow
            ? await client.protocolWindow(execute,{...petRoomWriteOptions,whileCurrent:current}) : await execute();
          if (!outcome) throw Error('账号状态已变化，未发送战备室操作');
          return outcome;
        },'安排战备室海兽',{startTimeout:5000});
        emit(session,result.status==='confirmed'?'info':'warn',result.label,{taskKey:'petRoom.enabled'});
        json(result);
        return;
      }
      if (route === 'GET /api/gear-warehouse' || route === 'GET /api/pet-reroll') {
        const { account, session } = scoped_(parsed);
        const pet = route === 'GET /api/pet-reroll';
        const reader = pet ? readPetRerolls : readGearWarehouse;
        const view = pet ? 'full' : parsed.searchParams.get('view') ?? 'full';
        if (!['full','list','detail'].includes(view)) throw Error('未知的仓库读取范围');
        const kind=parsed.searchParams.get('kind'),uid=parsed.searchParams.get('uid');
        if (view === 'detail' && (!['equipment','badge'].includes(kind) || !/^[1-9]\d{0,18}$/.test(uid??''))) throw Error('物品编号无效，请刷新仓库');
        const key = JSON.stringify([route,session.generation,view,view==='detail'?[kind,uid]:null]);
        json(await progressionJob(session, account, key, null, (client, enabled) =>
          reader(client, loadConfigSafe(), session.player, { enabled, ledger: usageFor(session), view, kind:view==='detail'?kind:null, uid }),
        { read: true, connectedOnly: true }));
        return;
      }
      if (['GET /api/gear-warehouse/auto', 'POST /api/gear-warehouse/auto', 'POST /api/gear-warehouse/stop',
        'POST /api/gear-warehouse/roll', 'POST /api/gear-warehouse/decision'].includes(route)) {
        const { account, session } = scoped_(parsed);
        const player = session.player, role = gearRole(player), client = session.client, generation = session.generation;
        const view = () => {
          const job = session.gearAutomation;
          return job?.role === role ? { running:job.running, uid:job.uid, rolls:job.rolls, limit:job.limit,
            stopping:job.running && job.stop, reason:job.reason, candidate:job.candidate,
            ...(job.kind === 'pet' ? {kind:'pet'} : {}) } : { running:false };
        };
        if (route === 'GET /api/gear-warehouse/auto') { json(view()); return; }
        const payload = jsonBody();
        needConfirm(payload);
        const kind = payload.kind ?? 'equipment';
        if (kind !== 'equipment' && kind !== 'pet') throw Error('未知的洗炼类型');
        const subject = kind === 'pet' ? '海兽' : '装备';
        if (route === 'POST /api/gear-warehouse/stop') {
          const job = session.gearAutomation;
          if (job?.role === role && job.uid === payload.uid && (job.kind ?? 'equipment') === kind) job.stop = true;
          json(view());
          return;
        }
        const enabled = () => !!client?.connected && generation === session.generation && session.client === client
          && session.player === player && !session.paused && !session.disconnecting;
        if (!enabled()) throw Error('连接当前角色后再操作' + subject);
        if (session.gearAutomation?.running) throw Error('本账号正在自动洗炼，请先停止并核对结果');
        if (typeof payload.uid !== 'string' || !exactAutomationId(payload.uid) || typeof payload.token !== 'string')
          throw Error(subject + '已变化，请刷新后再操作');
        if (kind === 'pet' && (typeof payload.buildingId !== 'string' || !payload.buildingId || payload.buildingId.length > 128))
          throw Error('战备室信息无效，请刷新后再操作');
        if (route === 'POST /api/gear-warehouse/auto') {
          if (!Number.isInteger(payload.limit) || payload.limit < 1 || payload.limit > 500) throw Error('洗炼次数上限须为 1–500');
          const job = { role, kind, uid:payload.uid, running:true, stop:false, rolls:0, limit:payload.limit, reason:'正在核对' + subject + '和材料', candidate:[] };
          session.gearAutomation = job;
          const step = (action, input) => enqueue(session, () =>
            gearOperation(client, loadConfigSafe(), player, usageFor(session), action, input,
              { enabled, permit:() => !job.stop, automatic:true }), subject + '自动洗炼');
          void runGearAutomation(job, payload, step, message => emit(session, 'info', subject + '自动洗炼 · ' + message,
            { taskKey:kind==='pet'?'petRoom.enabled':'heroExtra' }));
          json(view());
          return;
        }
        const action = route.endsWith('/roll') ? 'roll' : payload.save === true ? 'save' : payload.save === false ? 'discard' : null;
        if (!action) throw Error('请选择保存或放弃词条');
        const key = JSON.stringify([route, action, kind, payload.uid, payload.token]);
        json(await progressionJob(session, account, key, subject + '手动洗炼', (active, ready) => {
          if (session.gearAutomation?.running) throw Error('本账号正在自动洗炼，请先停止并核对结果');
          return gearOperation(active, loadConfigSafe(), player, usageFor(session), action, payload, { enabled:() => ready() && enabled() });
        }, { connectedOnly:true }));
        return;
      }
      if (route === 'POST /api/hero-details/upgrade') {
        const { account, session } = scoped_(parsed);
        const payload = jsonBody();
        needConfirm(payload);
        if (typeof payload.heroId !== 'string' || typeof payload.key !== 'string') throw Error('请刷新英雄详情后重新选择');
        json(await progressionJob(session, account, JSON.stringify([route,payload.heroId,payload.key]), '手动英雄养成', async (client, enabled, flow) => {
          const player = session.player, preferences = session.preferences;
          const result = await upgradeHeroDetail(client, loadConfigSafe(), player, settingsView(session).settings, {
            ...payload, enabled: () => enabled() && player === session.player && preferences === session.preferences,
            guard:actionGuard(session,client), ledger:usageFor(session), protocol:protocolFor(client), flow,
          });
          emit(session, result.ok ? 'info' : 'warn', result.label);
          return result;
        }, { connectedOnly:true, manual:true, operationId }));
        return;
      }
      if (route === 'POST /api/hero-details/gear') {
        const { account, session } = scoped_(parsed);
        const payload = jsonBody();
        needConfirm(payload);
        const key = JSON.stringify([route, payload.kind, payload.heroId, payload.slot, payload.uid, payload.previousUid, payload.owner, payload.ownerSlot]);
        json(await progressionJob(session, account, key, '手动更换装备或徽章', async (client, enabled) => {
          const player = session.player;
          const result = await changeHeroGear(client, loadConfigSafe(), player, settingsView(session).settings, {
            ...payload, enabled: () => enabled() && player === session.player, ledger: usageFor(session), protocol: protocolFor(client),
          });
          emit(session, result.ok ? 'info' : 'warn', result.label);
          return result;
        }, { connectedOnly: true }));
        return;
      }
      if (route === 'GET /api/material-sources') {
        const config = loadConfigSafe();
        if (!config) throw new Error('缺少游戏材料配置');
        json(config.tables.ItemJumpCfg.data.map(r => ({ name: displayMaterial(config, r.id), sources: config.materialSources(r.id) }))
          .filter(r => r.name !== '未知材料' && r.sources.length));
        return;
      }
      if (route === 'GET /api/pirates') {
        const { account, session } = scoped_(parsed);
        const result = await progressionJob(session, account, route, null, client => pirateTracker(client, loadConfigSafe(), session.player));
        for (const message of result.errors) emit(session, 'warn', '海盗首杀查询：' + message);
        json(result);
        return;
      }
      if (route === 'GET /api/guild/ship') {
        // 纯读路由走只读通道：挂机轮进行中也插在两次请求之间刷新，不排写队列。
        const { account, session } = scoped_(parsed);
        json(await progressionJob(session, account, route, null, async client =>
          guildShipSnapshot(client, loadConfigSafe(), session.player), { read: true }));
        return;
      }
      if(route==='GET /api/snap'){
        const {session}=scoped_(parsed);if(session.paused||!session.client?.connected)throw Error('请先连接当前账号，再查看水世界牌盘面');
        json(await readJob(session,()=>snapBoardView(session.client,loadConfigSafe(),session.preferences?.snap,usageFor(session).snapshot())));return;
      }
      if(route==='POST /api/snap/step'){
        const {account,session}=scoped_(parsed),payload=jsonBody();needConfirm(payload);if(session.paused||!session.client?.connected)throw Error('当前账号未连接');if(!session.preferences?.snap?.enabled)throw Error('请先在游戏配置开启水世界牌模块并设置每日操作额度');
        json(await progressionJob(session,account,'snap-step','水世界牌执行一步',async(client,enabled)=>{const viewed=await snapBoardView(client,loadConfigSafe(),session.preferences.snap,usageFor(session).snapshot());if(!viewed.executionReady)throw Error('水世界牌当前无可执行动作或今日操作额度不足');if(typeof payload.actionKey!=='string'||payload.actionKey!==viewed.actionKey)throw Error('水世界牌盘面或保存策略已变化，请刷新后再确认');const reports=[];await serviceSnap(client,loadConfigSafe(),{player:session.player,getSettings:()=>session.preferences,ledger:usageFor(session),enabled,report:entry=>{reports.push(entry);emit(session,entry.ok||entry.skipped?'info':'error','水世界牌 · '+(entry.reason||entry.error||entry.label));}});return{reports,view:await snapBoardView(client,loadConfigSafe(),session.preferences.snap,usageFor(session).snapshot())};}));return;
      }
      if (route === 'GET /api/snowball') {
        const { account, session } = scoped_(parsed);
        const recommend = parsed.searchParams.get('plan') === '1';
        json(await progressionJob(session, account, recommend ? route + ':plan' : route, null, async client => {
          const config = loadConfigSafe();
          if (!recommend) return snowballView(client, config, session.player);
          const { plan, search, reason, ...view } = await planSnowballStep(client, config, session.player);
          return { ...view, recommendation:plan?.length ? describeSnowballAction(plan[0].action) : reason };
        }, { read: true }));
        return;
      }
      if (route === 'POST /api/snowball/start' || route === 'POST /api/snowball/step' || route === 'POST /api/snowball/claim') {
        const { account, session } = scoped_(parsed);
        const payload = jsonBody(); needConfirm(payload);
        const label = operationLabels[parsed.pathname];
        const key = JSON.stringify([route, payload.multiplier, payload.width]);
        json(await progressionJob(session, account, key, label, async (client, enabled) => {
          if (route === 'POST /api/snowball/start') {
            const result = await startSnowballSession(client, payload.multiplier);
            emit(session, 'info', '走江踏浪：已开新局（倍率 ' + (result.multiplier || 1) + '）');
            return result;
          }
          if (route === 'POST /api/snowball/step') {
            const result = await applySnowballAction(client, loadConfigSafe(), session.player, { width: Number(payload.width) || 2200, enabled });
            emit(session, 'info', '走江踏浪：' + result.label + (result.scoreGain ? '（+' + result.scoreGain + ' 分）' : ''));
            return result;
          }
          const claimed = await claimSnowballRewards(client);
          emit(session, 'info', '走江踏浪：已领取积分档奖励');
          return claimed;
        }));
        return;
      }
      if (route === 'POST /api/snowball/solve') {
        const { account, session } = scoped_(parsed);
        const payload = jsonBody(); needConfirm(payload);
        const label = operationLabels[parsed.pathname];
        const settings = settingsView(session).settings.snowball ?? {};
        json(await progressionJob(session, account, route, label, async (client, enabled) => {
          const result = await new Promise(resolve => {
            const reports = [];
            runSnowballSolve(client, loadConfigSafe(), {
              label: '走江踏浪自动求解', ...settings, player:session.player,
              maxSteps:Math.min(limitOrUnlimited(payload.maxSteps == null ? settings.maxSteps ?? 60 : Number(payload.maxSteps)),500),
              enabled: () => enabled(),
              report: entry => { reports.push(entry); emit(session, entry.ok === false ? 'warn' : 'info', '走江踏浪 · ' + (entry.reason || entry.error || '')); },
            }).then(final => resolve({ ...final, reports }));
          });
          return result;
        }));
        return;
      }
      if (route === 'GET /api/equipment/forge/manual' || route === 'POST /api/equipment/forge/manual') {
        const {session,account}=scoped_(parsed), {client,player,generation}=session;
        const current=()=>stageFormationReady(session) && session.client===client && session.player===player && session.generation===generation;
        if(!current()) throw Error('连接此角色后可操作装备厂');
        const protocol=protocolFor(client), config=loadConfigSafe(), ledger=usageFor(session);
        const revision=session.preferencesRevision, settings=session.preferences ?? settingsView(session).settings;
        if (req.method==='GET') {
          const buildingId=parsed.searchParams.get('buildingId');
          if (!/^[1-9]\d*装备厂$/.test(buildingId ?? '')) throw Error('请选择有效的装备厂');
          const result=await readJob(session,async()=>{
            const state=await readEquipmentForge(client,protocol,config,player);
            return manualForgeOptions(state,config,settings,ledger,buildingId);
          });
          if (!current() || session.preferencesRevision!==revision) throw Error('角色或锻造设置已变化');
          const token=result.choices.length ? randomUUID() : null;
          session.manualForgeQuote=token ? {token,choices:result.choices,buildingId,generation,client,player,revision,expires:Date.now()+120000} : null;
          json({token,reason:result.reason,autoUniversal:result.autoUniversal,autoForge:result.autoForge,
            recipes:result.recipes.map(({icon,material,universal,...recipe})=>({...recipe,icon:iconEntry(icon),
              material:{name:displayMaterial(config,material.id),need:material.need,count:material.count,usable:material.usable},
              universal:universal?{name:displayMaterial(config,universal.id),count:universal.count,usable:universal.usable}:null})),
            choices:result.choices.map(row=>({id:row.id,label:row.step.label,universal:row.step.body.universal === true,
            type:row.step.recipeType, quality:row.step.recipeQuality, icon:iconEntry(row.step.recipeIcon),
            costs:row.step.costs.map(cost=>({name:displayMaterial(config,cost.id),num:cost.num}))}))});
          return;
        }
        const payload=jsonBody();needConfirm(payload);
        const quote=session.manualForgeQuote, choice=quote?.choices.find(row=>row.id===payload.selection);
        const allowed=()=>current() && quote===session.manualForgeQuote && quote.client===client && quote.player===player &&
          quote.generation===generation && quote.revision===session.preferencesRevision && quote.expires>Date.now();
        if (!quote || !choice || payload.token!==quote.token || !allowed()) throw Error('装备厂报价已过期，请重新读取');
        if (choice.step.body.universal && payload.allowUniversal!==true) throw Error('请先勾选本次允许万能材料补足');
        json(await progressionJob(session,account,'manual-forge:'+quote.token,'装备厂手动操作',async()=>{
          const result=await executeManualForge(client,protocol,config,player,settings,ledger,quote.buildingId,choice,allowed);
          if (quote===session.manualForgeQuote) session.manualForgeQuote=null;
          const entry=result.results.find(row=>row.step?.kind===choice.step.kind && row.step?.uniqueKey===choice.step.uniqueKey);
          if (!entry) throw Error('装备厂批次、额度或原料已变化，请重新读取');
          const label=entry.note ?? entry.error ?? entry.step.label;
          emit(session,entry.ok?'info':'warn',entry.step.label+' · '+label,{worldUpdated:true});
          return {ok:entry.ok,status:entry.status,label};
        }));
        return;
      }
      if (route === 'POST /api/equipment/forge/recover') {
        const { session } = scoped_(parsed);
        const { buildingId, recordId, confirm } = jsonBody();
        if (confirm !== true) throw new Error('请先确认上一件锻造产物已处理');
        if (typeof buildingId !== 'string' || !/^([1-9]\d*)装备厂$/.test(buildingId) || typeof recordId !== 'string' || !recordId) {
          throw new Error('请先读取装备锻造预览');
        }
        const client = session.client, player = session.player, generation = session.generation;
        const playerId = exactAutomationId(player?.playerId), worldId = exactAutomationId(player?.worldId);
        const current = () => client?.connected && playerId && worldId && !session.paused && generation === session.generation
          && client === session.client && player === session.player && exactAutomationId(player.playerId) === playerId
          && exactAutomationId(player.worldId) === worldId;
        if (!current()) throw new Error('请先连接当前账号并重新预览');
        json(await enqueue(session, async () => {
          if (!current()) throw new Error('账号连接已变化，请重新预览');
          const config = loadConfigSafe();
          const state = await readEquipmentForge(client, protocolFor(client), config, player);
          if (!current() || state.worldId !== worldId || state.playerId !== playerId) {
            throw new Error('账号或区服已变化，请重新预览');
          }
          const result = releaseStaleEquipmentForge(state, config, usageFor(session), buildingId, recordId);
          if (result.status === 'released') {
            emit(session, 'info', buildingId + '旧锻造记录已解除，已确认的消耗和次数仍计入用量');
          }
          return result;
        }, operationLabels[parsed.pathname]));
        return;
      }
      if (route === 'GET /api/fleets/current-formation') {
        const { session } = scoped_(parsed), { client, player, generation } = session;
        const buildingId = parsed.searchParams.get('buildingId');
        if (!/^[1-9]\d*远征船$/.test(buildingId ?? '')) throw Error('舰队编号无效');
        const connection = client && lineupConnection(session, client, player);
        const active = () => stageFormationReady(session) && connection?.() && generation === session.generation;
        json(await readLineupJob(session, res, route, async () => {
          if (!active()) throw Error('请先连接当前账号，再查看舰队阵容');
          const result = await readCurrentFleetLineup(client, loadConfigSafe(), buildingId);
          if (!active()) throw Error('账号或连接已变化');
          return result;
        }));
        return;
      }
      if (parsed.pathname === '/api/fleets/formation-editor' && ['GET','POST'].includes(req.method)) {
        const { session } = scoped_(parsed), { client, player, generation } = session;
        const saving = req.method === 'POST';
        const payload = saving ? jsonBody() : { buildingId:parsed.searchParams.get('buildingId') };
        if (saving) needConfirm(payload);
        if (!/^[1-9]\d*远征船$/.test(payload.buildingId ?? '')) throw Error('舰队编号无效');
        const connection = client && lineupConnection(session, client, player);
        const enabled = () => stageFormationReady(session) && connection?.() && generation === session.generation;
        const run = async () => {
          if (!enabled()) throw Error('请连接当前账号后编排舰队');
          const options = { ...payload, generation:RUN_VERSION + ':' + generation, enabled, blocked:id => fleetEditBlock(session, client, id) };
          const config = loadConfigSafe();
          if (!saving) return readFleetFormationEditor(client, config, player, { ...options, reuseAssets:true });
          const result = await saveFleetFormation(client, config, player, options);
          emit(session, 'info', payload.buildingId + ' · ' + result.label);
          return result;
        };
        json(await (saving ? enqueue(session, run, '保存舰队编队') : readLineupJob(session, res, route, run, lineupEditorOptions)));
        return;
      }
      if (route === 'GET /api/guild') {
        const { account, session } = scoped_(parsed);
        const section = parsed.searchParams.get('section') ?? 'full';
        if (!['full','aid','personal','roster'].includes(section)) throw Error('不支持的联盟读取范围');
        const supplemental = section === 'personal' || section === 'roster';
        const requestedGuild = parsed.searchParams.get('guild');
        const guildChanged = '角色或联盟已变化，请刷新求助';
        if (supplemental && (!requestedGuild || requestedGuild !== exactAutomationId(session.player?.guildId))) throw Error(guildChanged);
        if (section === 'roster') {
          const roster = await cachedGuildRoster(session, { force:parsed.searchParams.get('refresh') === '1' });
          if (roster.guildId !== requestedGuild) throw Error(guildChanged);
          json({ ...roster, members:roster.members.map(({id,name,power})=>({id,name,power})) });
          return;
        }
        const key = route + ':' + section + (supplemental ? ':' + requestedGuild : '');
        const data = await progressionJob(session, account, key, null, async (client, enabled) => {
          const config = loadConfigSafe(), player = session.player, epoch = client.connectionEpoch;
          const guildId = exactAutomationId(player.guildId), roleId = exactAutomationId(player.playerId), worldId = exactAutomationId(player.worldId);
          const current = () => enabled() && session.player === player && client.connectionEpoch === epoch &&
            exactAutomationId(player.guildId) === guildId && exactAutomationId(player.playerId) === roleId &&
            exactAutomationId(player.worldId) === worldId;
          if (supplemental && requestedGuild !== guildId) throw Error(guildChanged);
          const guild = section === 'personal' ? await readMyGuildAidView(client, config, player, guildId)
            : await readGuild(client, config, player, { includeMyAid:section === 'full' });
          if (!current()) throw Error(guildChanged);
          if (guild.aidError) emit(session, 'warn', '读取联盟求助失败：' + guild.aidError);
          if (guild.myAidError) emit(session, 'warn', '读取我的求助失败：' + guild.myAidError);
          if (section === 'personal') return { guildId, ...guild };
          return { ...guild, mutualAid:mutualView(session, account) };
        }, { read:section !== 'full', connectedOnly:supplemental });
        if (section === 'full' && data.state === 'member') {
          const roster = await cachedGuildRoster(session).catch(() => null);
          const usable = roster?.state === 'member' && roster.guildId === data.id;
          json({ ...data, onlineCount:usable ? roster.onlineCount : null,
            aidMembers:usable ? roster.members.map(({id,name,power})=>({id,name,power})) : null });
        } else json(data);
        return;
      }
      if (route === 'GET /api/guild/tech' || route === 'GET /api/trials' || route === 'GET /api/equipment' || route === 'GET /api/pirates/hunt' || route === 'GET /api/fleets/formation') {
        const { account, session } = scoped_(parsed);
        json(await progressionJob(session, account, route, null, async client => {
          const config = loadConfigSafe(), player = session.player;
          if(route==='GET /api/guild/tech')return readGuildTech(client,config,player,{ledger:usageFor(session),reconcile:false});
          if (route === 'GET /api/equipment') return readHeroEquipment(client, config, player.level);
          if (route === 'GET /api/fleets/formation') return readFleetFormations(client, config, player, { blocked:id => fleetEditBlock(session, client, id) });
          if (route === 'GET /api/pirates/hunt') {
            const settings = settingsView(session).settings;
            const blocked = manualPirateReason(session);
            if (blocked) return { reason: blocked, targets: [], fleets: [] };
            let reservedFleetIds = [];
            if (cityWarEnabled(settings) && settings.cityWar.reserveDuringWar) {
              const war = await readCityWar(client, protocolFor(client), config, player, settings.cityWar);
              reservedFleetIds = war.reason ? eligibleWarFleets(settings.cityWar) : cityWarReservedFleets(war, settings);
            }
            return readSinglePirateHunt(client, config, player, settings, usageFor(session),
              { reservedFleetIds, advancing: session.pirateAdvance.view().running });
          }
          const sweepSettings = settingsView(session).settings, ledger = usageFor(session);
          const rows = await trialProgress(client, config, player.level, player), usage = ledger.snapshot();
          for (const row of rows) {
            row.task = session.trials.get(row.raidId)?.view() ?? { running: false, reason: '尚未开启', wins: 0, failures: 0 };
            row.dailyRounds = advanceRoundsUsed(usage, player, 'trial', row.raidId);
          }
          for (const row of rows) row.sweeps = await readTrialSweeps(client, protocolFor(client), config, player, sweepSettings, row.raidId, {
            channel: { clientInfo: account.login?.eworldClientInfo, language: account.login?.language },
                usage: ledger.snapshot({includeFactoryTasks:false}), records:readTrialSweepRecords(ledger,session.player), pendingDiamonds: ledger.pendingCounters().diamonds ?? 0 });
          for (const row of rows.filter(r => r.failed)) emit(session, 'warn', row.name + '：' + row.reason);
          return rows;
        }, { read:route==='GET /api/guild/tech', connectedOnly:route==='GET /api/guild/tech' }));
        return;
      }
      if (route === 'POST /api/guild/tech/upgrade' || route === 'POST /api/equipment/wear' || route === 'POST /api/equipment/enhance' || route === 'POST /api/guild/welfare' || route === 'POST /api/guild/aid/claim' || route === 'POST /api/pirates/hunt' || route === 'POST /api/fleets/formation' || route === 'POST /api/guild/ship/board') {
        const { account, session } = scoped_(parsed);
        const payload = jsonBody();
        needConfirm(payload);
        const label = operationLabels[parsed.pathname];
        const key = JSON.stringify([route, payload.techId, payload.heroId, payload.uid, payload.expectedLevel, payload.maxCost, payload.targetKey, payload.fleetKey, payload.buildingId, payload.previewKey, payload.shipId, payload.crewId]);
        json(await progressionJob(session, account, key, label, async (client, enabled, flow) => {
          const config = loadConfigSafe(), player = session.player;
          if(route==='POST /api/guild/ship/board'){const result=await boardGuildShipCabin(client,config,player,{...payload,enabled,ledger:usageFor(session)});emit(session,'info',result.label);return result;}
          if(route==='POST /api/guild/tech/upgrade'){const {techId,expectedLevel,maxCost}=payload;const result=await upgradeGuildTech(client,config,player,{techId,expectedLevel,maxCost,enabled,ledger:usageFor(session),onConfirmed:flow?.confirmed});emit(session,'info',result.label+' · '+result.note);return result;}
          if (route === 'POST /api/equipment/wear') {
            const result = await equipHeroEmptySlots(client, config, player.level, payload.heroId, enabled);
            for (const line of result.lines) emit(session, 'info', line);
            return result;
          }
          if (route === 'POST /api/equipment/enhance') {
            const result = await enhanceHeroEquipment(client, config, player.level, { ...payload, enabled });
            emit(session, 'info', result.label);
            return result;
          }
          if (route === 'POST /api/guild/welfare') {
            const result = await claimGuildWelfare(client, config, { player, enabled });
            emit(session, 'info', result.skipped ? result.reason : result.label);
            return result;
          }
          if (route === 'POST /api/guild/aid/claim') {
            if (guildMutualTaskBusy(session)) throw Error('请先停止本次互助，再手动操作');
            const result = await manualGuildAidClaim({ client, config, player, enabled, ledger:usageFor(session) });
            emit(session, result.ok ? 'info' : 'warn', result.label);
            return result;
          }
          if (route === 'POST /api/fleets/formation') {
            const result = await initializeFleetFormation(client, config, player, { ...payload, enabled, blocked:id => fleetEditBlock(session, client, id) });
            emit(session, 'info', result.label);
            return result;
          }
          const blocked = manualPirateReason(session);
          if (blocked) throw new Error(blocked);
          const result = await runSinglePirateHunt(client, config, player, {
            ...payload, enabled: () => enabled() && !manualPirateReason(session),
            getSettings: () => settingsView(session).settings, ledger: usageFor(session),
            prepareDispatch: () => refreshFleetReservations(session, settingsView(session).settings),
            report: entry => emit(session, 'info', typeof entry === 'string' ? entry : entry.label),
          });
          return result;
        }, { guildTech:route==='POST /api/guild/tech/upgrade', connectedOnly:route==='POST /api/guild/tech/upgrade', manual:manualPriority, operationId }));
        return;
      }
      if(route==='POST /api/week-order/buy'||route==='POST /api/week-order/submit'){
        const payload=jsonBody();needConfirm(payload);
        const {account,session}=scoped_(parsed),action=route.endsWith('/buy')?'buy':'submit';
        const result=await progressionJob(session,account,route+':'+payload.orderKey+':'+String(payload.itemId||''),null,
          (client,enabled)=>runWeekOrder(client,loadConfigSafe(),session.preferences,usageFor(session),enabled,action,payload,
            {player:session.player,getSettings:()=>session.preferences}));
        emit(session,'info','周订单 · '+result.message);json(result);return;
      }
      if (route === 'GET /api/activities') {
        const { account, session } = scoped_(parsed);
        json(await progressionJob(session, account, route, null, async (client, enabled) => {
          const config = loadConfigSafe();
          const player = session.player;
          const active = () => enabled() && session.player === player;
          const check = () => { if (!active()) throw Error('账号连接已变化，请刷新活动进度'); };
          const orderSnapshot={};
          const view = await activityView(client, client.festivals, config, orderSnapshot);
          check();
          let buildings;
          if(view.order?.ready&&session.preferences){
            try{
              const availability=await manualWeekAvailability(client,config,session.preferences,usageFor(session),player,view.order,orderSnapshot);
              buildings=availability.buildings;
              if(availability.reason){view.order.ready=false;view.order.reservationReason=availability.reason;}
            }catch(error){view.order.ready=false;view.order.reservationReason=error.message;}
          }
          check();
          view.newbie = newbieView(client);
          if (view.newbie) view.activities.push({ name: '新手七日登录', taskKey: 'newbieLogin', endTime: view.newbie.end });
          try { view.fish = await fishView(client, config); }
          catch (error) { emit(session, 'error', '读取钓鱼图鉴失败：' + error.message); }
          check();
          if (view.order?.materials.length && !view.order.finished) {
            if (!buildings) {
              const typeOf = makeTypeResolver(config);
              try {
                const water = await client.request('OnWaterRequest', {}, 'OnWaterResponse');
                buildings = (water.building ?? []).map(b => ({ ...b, type: typeOf(b.buildingId) }));
              } catch (error) {
                emit(session, 'error', '读取周订单工厂等级失败：' + error.message);
              }
            }
            for (const row of view.order.materials) {
              row.factory = weekFactoryInfo(config, row.id, buildings);
              if (!row.seed) continue;
              const plots = buildings?.filter(b => b.type === '农田' && b.level > 0);
              const growing = plots?.find(b => b.farm?.productId === row.id);
              row.farmStatus = !plots ? '状态未知' : !plots.length ? '农田未建成' : growing ? '已种植，等待收获'
                : row.seed.count ? '种子库存 ' + row.seed.count : '缺' + row.seed.name;
            }
          }
          check();
          if (view.lotteryError) emit(session, 'error', '读取周抽奖进度失败：' + view.lotteryError);
          if (view.orderError) emit(session, 'error', '读取周订单失败：' + view.orderError);
          view.eventTasks = automationTasks.filter(task => task.group === '限时活动').map(({ key, label }) => ({ key, label, enabled: session.loop.tasks[key] }));
          view.serverNow = (Date.now() + (client.serverClockOffsetMs || 0)) / 1000;
          return view;
        }, { read:true }));
        return;
      }
      if (route === 'GET /api/dailies') {
        const { account, session } = scoped_(parsed);
        json(await dailies(session, account));
        return;
      }
      if (route === 'GET /api/tasks') {
        const { account, session } = scoped_(parsed);
        json(await tasks(session, account));
        return;
      }
      if(route==='GET /api/world/target'){
        const {session}=scoped_(parsed);
        if(!session.client?.connected||session.paused)throw Error('请先连接当前账号，再读取目标详情');
        const result=await readJob(session,()=>readWorldTarget(session.client,protocolFor(session.client),loadConfigSafe(),session.player,settingsView(session).settings,usageFor(session),{layer:parsed.searchParams.get('layer'),key:parsed.searchParams.get('key'),pirateSpent:session.pirateAdvance.view().running?session.pirateAdvance.view().spent:0}));json(result);return;
      }
      if (route === 'POST /api/world/cities/action') {
        const { session } = scoped_(parsed), payload = jsonBody();
        needConfirm(payload);
        const client = session.client, player = session.player, generation = session.generation;
        const current = () => !!(client?.connected && player && session.client === client && session.player === player
          && !session.paused && generation === session.generation);
        const war = ['attack', 'defence'].includes(payload.action);
        json(await enqueue(session, async () => {
          if (!current()) throw new Error('请先连接当前账号，再操作地图城市');
          const settings = settingsView(session);
          const result = await runWorldCityAction(client, protocolFor(client), loadConfigSafe(), player, settings.settings, usageFor(session), payload, {
            enabled: () => current() && (!war || (session.preferencesRevision ?? 0) === settings.revision),
          });
          if (war) {
            const cityWarAssignment = mergeCityWarAssignment(activeCityWarAssignment(session), result.cityWarAssignment);
            if (!current() || cityWarAssignmentExpired(cityWarAssignment, player, client)) throw new Error('本次城战已结束或账号连接已变化');
            const base = settings.revision ? session.preferences : settings.settings;
            validateSettings(applyCityWarAssignment(base, cityWarAssignment), { catalog: settings.catalog });
            const entry = saveAutomationSettings(session.id, base, { revision: settings.revision, catalog: settings.catalog, cityWarAssignment });
            adoptCityWarAssignment(session, entry);
            result.settingsRevision = entry.revision;
            result.cityWarAssignmentEndTime = cityWarAssignment.endTime;
            delete result.cityWarAssignment;
          }
          emit(session, result.status === 'confirmed' ? 'info' : 'warn', result.label,
            { worldUpdated: true, ...(war ? { cityWarSettingsChanged: true } : {}) });
          return result;
        }, '地图城市操作'));
        return;
      }
      if (route === 'GET /api/world/overview') {
        const { session } = scoped_(parsed);
        const { client, player, generation } = session;
        if (!client?.connected || session.paused) throw new Error('请先连接当前账号，再读取世界概览');
        const checkAuth = auth.requestCheck();
        const owner = assertRunnableAccount(session.id, auth.activePrincipal());
        const epoch = client.connectionEpoch;
        const current = () => {
          checkAuth();
          assertRunnableAccount(session.id, owner);
          return session.client===client && client.connected && client.connectionEpoch===epoch
            && !session.paused && !session.disconnecting && session.player===player && session.generation===generation;
        };
        const { saved, assignment, settings } = effectiveConsoleSettings(session);
        const { loop } = session;
        const settingsRevision = JSON.stringify([saved.revision,assignment,
          session.preferences ? null : [loop.tasks,loop.rounds,loop.everyMs,loop.fishingGoldReserve]]);
        const overview = await readWorldOverviewDisplay(session,loadConfigSafe(),settings,usageFor(session),{
          force:parsed.searchParams.get('refresh')==='1',current,run:task=>readJob(session,task),
          pirateSpent:session.pirateAdvance.view().spent??0,settingsRevision,
        });
        if (!current()) throw Error('账号已切换，请刷新世界概览');
        json(parsed.searchParams.get('delta') === '1' ? liveViewResponse(session,'map',overview,parsed.searchParams.get('since'),{
          delta:true, rows:{ points:'key', routes:'key', fleets:'id', regions:'cityId', cityWars:'cityId' },
        }) : overview);
        return;
      }
      if (route === 'POST /api/world/chip-mine/preview' || route === 'POST /api/world/chip-mine/action') {
        const { session } = scoped_(parsed);
        const body = jsonBody();
        const { client, player, generation } = session, epoch = client?.connectionEpoch;
        const actor = () => JSON.stringify([exactAutomationId(player?.worldId), exactAutomationId(player?.playerId), exactAutomationId(player?.guildId)]);
        const identity = actor();
        const checkAuth = auth.requestCheck();
        const connected = () => stageFormationReady(session) && session.client === client && session.player === player &&
          session.generation === generation && client.connectionEpoch === epoch && actor() === identity;
        if (!connected()) throw Error('请连接当前账号后操作硅矿');
        if (route.endsWith('/preview')) {
          const { action, grid, index, displayIndex, fleetId } = body;
          if (!Number.isSafeInteger(grid) || grid <= 0 ||
              !(['dispatch','occupy'].includes(action) && Number.isSafeInteger(index) && index >= 0 && index <= 2147483647 &&
                  (displayIndex === undefined || (Number.isSafeInteger(displayIndex) && displayIndex >= 0 && displayIndex < 100)) ||
                action === 'recall' && typeof fleetId === 'string' && /^[1-9]\d{0,8}远征船$/.test(fleetId))) throw Error('硅矿目标无效');
          const target = { action, grid, index, displayIndex, fleetId };
          json(await readJob(session, async () => {
            if (!connected()) throw Error('账号连接已变化，请刷新硅矿');
            const { settings, revision, baseRevision } = settingsView(session);
            const state = await readChipMine(client, loadConfigSafe(), player, settings, usageFor(session), { manual: target });
            if (!connected()) throw Error('账号连接已变化，请刷新硅矿');
            const available = new Set(state.actions.map(row => row.buildingId));
            const token = available.size ? randomUUID() : null;
            if (token) session.manualMine = { token, target, revision, baseRevision, client, player, generation, epoch, identity,
              actions: state.actions, expiresAt: Date.now() + 120000 };
            const fleets = state.fleets.filter(row => action !== 'recall' || row.buildingId === fleetId).map(row => ({
              id: row.buildingId, power: exactAutomationId(row.power), durability: row.durability ?? null, total: row.maxDura ?? null,
              available: available.has(row.buildingId), reason: available.has(row.buildingId) ? '' : row.reason || state.reason || '当前不可用',
            }));
            return { token, fleets, reason: state.notes.join('、'), petrol: action === 'recall' ? 0 : state.cost ?? null };
          }));
          return;
        }
        needConfirm(body);
        const preview = session.manualMine;
        if (!preview || body.token !== preview.token || preview.expiresAt < Date.now() ||
            preview.client !== client || preview.player !== player || preview.generation !== generation || preview.epoch !== epoch || preview.identity !== identity)
          throw Error('硅矿确认已过期，请重新预览');
        const choice = preview.actions.find(row => row.buildingId === body.fleetId);
        if (!choice) throw Error('请选择预览中的可用舰队');
        if (preview.job && choice !== preview.choice) throw Error('该确认已提交');
        preview.choice = choice;
        preview.job ??= enqueue(session, async () => {
          const { settings, revision, baseRevision } = settingsView(session);
          if (!connected() || preview.expiresAt < Date.now() || preview.revision !== revision || preview.baseRevision !== baseRevision)
            throw Error('账号连接或配置已变化，请重新预览');
          const preferences = session.preferences, reports = [];
          const enabled = () => { checkAuth(); return connected() && session.preferences === preferences && Date.now() < preview.expiresAt; };
          await serviceWorldExtra(client, loadConfigSafe(), player, { group: 'chipMine', getSettings: () => settings,
            ledger: usageFor(session), enabled, manual: { ...preview.target, expected: choice }, report: row => reports.push(row) });
          wakeChipMineCheck(client, preferences?.chipMine);
          const result = reports.at(-1);
          const message = result?.error || result?.reason || (result?.ok ? choice.label + '已确认' : '当前状态已变化，请刷新硅矿');
          if (result?.ok || result?.error) emit(session, result.ok ? 'info' : 'warn', '硅矿手动操作 · ' + message);
          return { status: result?.status || 'skipped', message };
        }, '硅矿手动操作');
        json(await preview.job);
        return;
      }
      if (route === 'GET /api/world/chip-mine') {
        const { session } = scoped_(parsed);
        const { client, player, generation } = session;
        const identity = value => JSON.stringify([exactAutomationId(value?.worldId), exactAutomationId(value?.playerId),
          exactAutomationId(value?.guildId), value?.scenarioId]);
        const key = identity(player), epoch = client?.connectionEpoch;
        const current = () => stageFormationReady(session) && session.client === client && session.player === player &&
          session.generation === generation && client.connectionEpoch === epoch && identity(player) === key;
        if (!current()) throw new Error('请连接当前账号后读取硅矿概览');
        if (parsed.searchParams.get('view') === 'choices') {
          json(await readJob(session, async () => {
            if (!current()) throw Error('账号或区服已变化，请重新读取矿区');
            const choices = await readChipMineChoices(client, loadConfigSafe(), player);
            if (!current()) throw Error('账号或区服已变化，请重新读取矿区');
            return choices;
          }));
          return;
        }
        let pending = session.chipMineOverviewRead;
        if (!pending || pending.client !== client || pending.player !== player || pending.generation !== generation ||
            pending.key !== key || pending.epoch !== epoch) {
          pending = { client, player, generation, key, epoch };
          const request = pending;
          request.job = readJob(session, async () => {
            if (!current()) throw new Error('账号或区服已变化，请刷新硅矿概览');
            const view = await readChipMineOverview(client, loadConfigSafe(), player, current, usageFor(session));
            if (!current()) throw new Error('账号或区服已变化，请刷新硅矿概览');
            return view;
          }).finally(() => { if (session.chipMineOverviewRead === request) session.chipMineOverviewRead = null; });
          session.chipMineOverviewRead = request;
        }
        json(await pending.job); return;
      }
      if (route === 'GET /api/world/production-plan' || route === 'GET /api/world/order/materials') {
        const { session } = scoped_(parsed);
        const { client, player, generation } = session;
        const epoch = client?.connectionEpoch;
        const current = () => stageFormationReady(session) && session.client === client && session.player === player && session.generation === generation && client?.connectionEpoch === epoch;
        if (!current()) throw new Error('请连接当前账号后计算排产');
        const resident = route === 'GET /api/world/order/materials';
        const index = parsed.searchParams.get('index'), orderKey = parsed.searchParams.get('orderKey');
        if (resident && (!/^\d+$/.test(index ?? '') || !Number.isSafeInteger(Number(index)) || !orderKey || orderKey.length > 100))
          throw Error('请先刷新居民订单');
        const since = resident ? null : parsed.searchParams.get('since');
        const viewKey = resident ? 'resident-materials:' + index + ':' + orderKey : since ? 'production-plan-check' : 'production-plan';
        const result = await readWorldView(session, viewKey, async () => {
          if (!current()) throw new Error('账号连接已变化，请重新计算');
          const { settings, revision, baseRevision } = settingsView(session);
          const config = loadConfigSafe(), ledger = usageFor(session);
          const verifyContext = () => {
            if (!current()) throw Error('账号连接或配置已变化，请重新计算');
            const saved = settingsView(session);
            if (revision !== saved.revision || baseRevision !== saved.baseRevision || loadConfigSafe() !== config)
              throw Error('账号连接或配置已变化，请重新计算');
          };
          const { survey, extra, bonusAudit } = await readStableProductionSnapshot(client, verifyContext, async () => {
            const survey = await surveyWorld(client, protocolFor(client), { config, player, view:'production',
              includeCargo: session.loop.tasks.cargo || needsCargoDemand(settings) || redShipSupplyEnabled(settings) });
            const extra = await surveyBaseAutomation(client, protocolFor(client), config, player, settings, survey, { ledger, demandsOnly:true });
            const bonusAudit = resident ? null : await readProductionBonusAudit(client, protocolFor(client), config, player, survey);
            return { survey, extra, bonusAudit };
          });
          const { usage, pending, recoveryCandidates } = readProductionLedger(ledger, player);
          const extraDemand = baseDemands(extra,config,settings);
          const order = resident && survey.orders.find(row => row.index === Number(index) && row.orderKey === orderKey);
          if (resident && !order) throw Error('本单已完成、换单或身份已变化，请刷新订单');
          const fingerprint = productionPreviewFingerprint(survey,[revision,baseRevision,usage,pending,recoveryCandidates,
            session.loop.tasks,extraDemand,extra.demandKnown]);
          const previous = session.productionPreview;
          const reuse = previous?.generation === generation && previous.epoch === epoch && previous.player === player && previous.config === config &&
              previous.fingerprint === fingerprint && survey.productionInputsKnown && survey.stockKnown &&
              survey.serverNow >= previous.at && survey.serverNow < previous.until;
          const auditKey = resident ? null : JSON.stringify(bonusAudit);
          if (since && reuse && previous.data && previous.auditKey === auditKey) return previous.data;
          const detail = plan => {
            const {decision} = planManualResidentOrder(survey,order,{config,settings,usage,extraDemand});
            return residentProductionDetail(survey,order,decision,plan,settings,id => displayMaterial(config,id));
          };
          if (resident && reuse) return detail(previous.plan ?? {jointProduction:previous.data,orderDecisions:previous.orderDecisions});
          const pendingPetMaterials = new Map();
          for (const [, record] of pending) {
            if (record.details.evidence?.request !== 'PetFeedRequest') continue;
            for (const id of record.details.materials ?? []) {
              if (!pendingPetMaterials.has(id)) pendingPetMaterials.set(id, petFeedPendingReason({ costs: [{ id }] }, ledger, player, pending, true, recoveryCandidates));
            }
          }
          const plan = (reuse && previous.plan) || planWorld(survey, { config, settings, usage,
            extraDemand, factoryDemandKnown: extra.demandKnown, jointPreview: true, pendingPetMaterials,
            enabled: kind => session.loop.tasks[worldTaskKey(kind)] === true, allowReroll: settings.resident.reroll, minOrderExp: settings.resident.minExp });
          const { jointProduction } = plan;
          const cache = { generation,epoch,player,config,fingerprint,at:jointProduction.snapshotTime,
            until:reuse && previous.plan ? previous.until : productionPreviewValidUntil(survey) };
          if (resident) {
            session.productionPreview = { ...cache, plan };
            return detail(plan);
          }
          const factoryDay = factoryDayPlan({ ...survey,serverNow:cache.at },config,plan,usage);
          for (const factory of factoryDay.factories) for (const row of factory.rows) if (row.id) row.icon = materialIcon(row.id);
          const names = new Map(config?.tables?.BuildingCfg?.data?.map(row => [row.buildingType,row.name]));
          const factoryPlan = { ...factoryPlanView(plan,ledger,player,false,pending,recoveryCandidates),
            factories:survey.factories.map(row => ({ buildingId:row.buildingId,typeName:names.get(row.type) })) };
          const feedNotes = plan.actions.filter(step => step.request === 'StartFactoryProduceRequest')
            .map(step => petFeedPendingReason(step, ledger, player, pending, true, recoveryCandidates)).filter(Boolean);
          const material = item => ({ ...item, ...(item.itemId ? { name: displayMaterial(config, item.itemId) } : {}) });
          const data = { ...jointProduction, factoryDay, factoryPlan, bonusAudit, materialRecipes:configuredMaterialRecipes(config, id => displayMaterial(config, id)),
            reasons: [...new Set([...(jointProduction.reasons ?? []), ...feedNotes])],
            snapshotRevision:randomUUID(),
            orders: (jointProduction.orders ?? []).map(order => ({ ...order, shortage: order.shortage.map(material),
              blocks:(order.blocks ?? []).map(material) })),
            timeline: (jointProduction.timeline ?? []).map(job => ({ ...material(job), inputs: job.inputs.map(material) })),
            blockedOrders: (jointProduction.blockedOrders ?? []).map(material),
          };
          session.productionPreview = { ...cache,data,auditKey,orderDecisions:plan.orderDecisions };
          return data;
        });
        json(since === result.snapshotRevision ? { snapshotRevision:since, unchanged:true } : result);
        return;
      }
      if (route === 'GET /api/world') {
        const { account, session } = scoped_(parsed);
        const view = parsed.searchParams.get('view') ?? 'full';
        if (!['full','base','inventory','orders','forge'].includes(view)) throw Error('未知的海面页面读取范围');
        const allowAccelerators = view === 'full' && parsed.searchParams.get('speedUp') === 'true';
        const key = allowAccelerators ? 'full-speed-up' : view;
        json(await readWorldView(session,key,() => world(session,account,allowAccelerators,view)));
        return;
      }
      if (parsed.pathname === '/api/world/buildings/actions' && ['GET','POST'].includes(req.method)) {
        const { session } = scoped_(parsed);
        const preview = req.method === 'GET', payload = preview ? null : jsonBody();
        if (!preview) {
          needConfirm(payload);
          if (typeof payload.buildingId !== 'string' || !payload.buildingId.trim() || payload.buildingId.length > 80)
            throw Error('建筑信息不完整，请刷新基地数据');
        }
        const {client,player,generation} = session;
        const world = exactAutomationId(player?.worldId), actor = exactAutomationId(player?.playerId);
        const scope = world + ':' + actor;
        const enabled = () => Boolean(world && actor && client?.connected && session.client === client && session.player === player &&
          !session.paused && session.generation === generation && world === exactAutomationId(player.worldId) && actor === exactAutomationId(player.playerId));
        const run = async (_guard,flow) => {
          if (!enabled() || (!preview && payload.scope !== scope)) throw Error('当前角色已变化，请刷新基地数据');
          const config = loadConfigSafe(), protocol = protocolFor(client), ledger = usageFor(session);
          const fallback = settingsView(session).settings;
          const getSettings = () => session.preferences ?? fallback;
          if (preview) {
            const buildings = await readBuildingActions(client,protocol,config,getSettings(),player,ledger);
            if (!enabled()) throw Error('当前角色已变化，请刷新基地数据');
            return {scope,buildings};
          }
          const result = await executeBuildingAction(client,protocol,config,getSettings,player,ledger,enabled,payload,flow);
          emit(session,result.ok ? 'info' : 'warn',result.label,{worldUpdated:result.ok || !flow});
          return result;
        };
        json(await (preview ? readJob(session,run) : manualActionJob(session,run,'手动建设',operationId)));
        return;
      }
      if (parsed.pathname === '/api/world/buildings/speed-up' && ['GET','POST'].includes(req.method)) {
        const { session } = scoped_(parsed);
        const preview = req.method === 'GET';
        const payload = preview ? { buildingId:parsed.searchParams.get('buildingId') } : jsonBody();
        if (!preview) needConfirm(payload);
        const { buildingId } = payload;
        if (typeof buildingId !== 'string' || !buildingId.trim() || buildingId.length > 80) throw Error('建筑信息不完整，请刷新基地数据');
        const client = session.client, generation = session.generation, player = session.player;
        const enabled = () => !!(client?.connected && player && session.client === client && session.player === player
          && !session.paused && generation === session.generation);
        const run = async (_guard,flow) => {
          if (!enabled()) throw Error('请先连接当前账号，再操作建筑加速');
          const config = loadConfigSafe(), ledger = usageFor(session);
          const fallback = settingsView(session).settings;
          const getSettings = () => session.preferences ?? fallback;
          if (preview) return readBuildingSpeedUp(client, config, getSettings(), ledger, buildingId);
          const result = await speedUpBuilding(client, config, player, ledger, getSettings, enabled, payload, flow);
          emit(session, result.ok ? 'info' : 'warn', result.label, { worldUpdated:result.ok || !flow });
          return result;
        };
        json(await (preview ? readJob(session, run) : manualActionJob(session,run,'手动建筑加速',operationId)));
        return;
      }
      if (parsed.pathname==='/api/world/native-work'&&['GET','POST'].includes(req.method)) {
        const {session,account}=scoped_(parsed), {client,player,generation}=session;
        const current=()=>stageFormationReady(session)&&session.client===client&&session.player===player&&session.generation===generation;
        const settings = () => session.preferences ?? settingsView(session).settings;
        if(!current())throw Error('连接当前角色后查看游戏内自动');
        if(req.method==='GET'){
          const buildingId=parsed.searchParams.get('buildingId'),kind=parsed.searchParams.get('kind');
          const module = buildingId === null && ['factory','forge','farm','pet','radar','daily-challenges'].includes(kind);
          if(!module&&(!buildingId||buildingId.length>80||!['factory','forge'].includes(kind)))throw Error('工厂标识无效');
          const view = await readJob(session, () => {
            const protocol = protocolFor(client), config = loadConfigSafe();
            return module ? readNativeModuleWork(client, protocol, config, player, kind, settings())
              : readNativeWork(client, protocol, config, player, buildingId, kind);
          });
          if(!current())throw Error('账号已变化，请重新读取');
          if(module&&(parsed.searchParams.get('quote')!=='1'||!(view.canEnable||view.canDisable))){json(view);return;}
          const token=randomUUID();
          session.nativeWorkQuote={data:module?{kind,view}:view,module,token,client,generation,expires:Date.now()+120000};
          if(!module&&kind==='factory'){
            const options=view.options.map(option=>({...option,icon:materialIcon(option.id)}));
            const targetProduct=view.target&&!options.some(option=>option.id===view.target)
              ? {id:view.target,name:displayMaterial(loadConfigSafe(),view.target),icon:materialIcon(view.target)} : null;
            json({...view,token,options,targetProduct});return;
          }
          json({...view,token});return;
        }
        const payload=jsonBody();needConfirm(payload);
        const quote=session.nativeWorkQuote;
        const active=()=>current()&&quote===session.nativeWorkQuote&&quote.client===client&&quote.expires>Date.now();
        if(!quote||quote.token!==payload.token||typeof payload.target!==(quote.module?'boolean':'string')||!active())throw Error('游戏内自动状态已变化，请重新打开');
        const result=await progressionJob(session,account,'native-work:'+quote.token,'游戏内自动设置',async()=>{
          const args = [client,protocolFor(client),loadConfigSafe(),player,usageFor(session),quote.data,payload.target,active];
          const data = quote.module ? await setNativeModuleWork(...args, settings) : await setNativeWork(...args);
          if(active())session.nativeWorkQuote=null;
          emit(session,data.ok?'info':'warn',data.label,{worldUpdated:true});
          return data;
        });
        json(result);return;
      }
      if (route === 'GET /api/world/production-start' || route === 'POST /api/world/production-start') {
        const { session } = scoped_(parsed), { client, player, generation } = session;
        const sameRole = client && lineupConnection(session, client, player);
        const connected = () => stageFormationReady(session) && sameRole?.() && session.generation === generation;
        if (!connected()) throw Error('连接当前角色后可手动排产');
        const current = quote => connected() && quote.client === client && quote.player === player &&
          quote.generation === generation && Date.now() < quote.expiresAt &&
          (session.preferencesRevision ?? 0) === quote.revision;
        if (req.method === 'GET') {
          const buildingId = parsed.searchParams.get('buildingId');
          if (typeof buildingId !== 'string' || !buildingId || buildingId.length > 80) throw Error('请选择有效的工厂');
          const batch = parsed.searchParams.get('batch') === '1', before = parsed.searchParams.get('before');
          const beforeIndex = before == null ? null : (/^\d+$/.test(before) ? Number(before) : NaN);
          if (beforeIndex !== null && (!batch || !Number.isSafeInteger(beforeIndex))) throw Error('插单位置无效');
          json(await readJob(session, async () => {
            if (!connected()) throw Error('角色连接已变化，请刷新工厂');
            const { settings, revision, baseRevision } = settingsView(session);
            const active = () => connected() && (session.preferencesRevision ?? 0) === revision;
            const config = loadConfigSafe();
            const ledger = usageFor(session);
            const existing = ledger.snapshot().factoryBatches?.find(row => row.buildingId === buildingId &&
              row.worldId === exactAutomationId(player.worldId) && row.playerId === exactAutomationId(player.playerId));
            if (existing) throw Error(existing.note || '该工厂还有手动待排项目，请等当前批次完成');
            const prepared = await readManualFactoryProducts(client, protocolFor(client), config, player, settings, ledger, buildingId, active,
              { batch,beforeIndex });
            const token = prepared.products.some(row => !row.reason) ? randomUUID() : null;
            session.factoryStartQuote = token ? { buildingId, batch, beforeIndex, stateKey:prepared.stateKey, products:prepared.products,
              token, client, player, generation, revision, baseRevision, expiresAt:Date.now() + 120000 } : null;
            return { token, buildingId, moves:prepared.remove.length, products:prepared.products.map(({ recipe, ...product }) => ({
              ...product, icon:materialIcon(product.id),
              inputs:product.inputs.map(input => ({ ...input, icon:materialIcon(input.id) })),
            })) };
          }));
          return;
        }
        const payload = jsonBody();
        needConfirm(payload);
        const quote = session.factoryStartQuote;
        if (!quote || payload.token !== quote.token || !current(quote)) throw Error('排产预览已变化或到期，请重新读取');
        const productId = payload.productId, quantity = payload.quantity ?? 1;
        if (!Number.isSafeInteger(quantity) || quantity < 1 || (!quote.batch && quantity !== 1) ||
            !quote.products.some(row => row.id === productId && !row.reason && quantity <= row.max)) throw Error('请选择预览中可排产的产物和数量');
        if (quote.job && (productId !== quote.productId || quantity !== quote.quantity)) throw Error('这个排产预览已提交');
        quote.productId = productId;
        quote.quantity = quantity;
        quote.job ??= enqueue(session, async () => {
          const { settings, revision, baseRevision } = settingsView(session);
          const active = () => current(quote) && quote === session.factoryStartQuote &&
            revision === quote.revision && baseRevision === quote.baseRevision;
          if (!active()) throw Error('角色或配置已变化，请重新预览');
          if (quote.batch) {
            const config = loadConfigSafe(), protocol = protocolFor(client), ledger = usageFor(session);
            const key = await saveManualFactoryBatch(client,protocol,config,player,settings,ledger,quote,productId,quantity,active);
            const label = quote.buildingId + ' · 已登记 ' + displayMaterial(config,productId) + ' ×' + quantity;
            emit(session,'info',label,{ taskKey:'startProduce',worldUpdated:true });
            void enqueue(session,async () => {
              await serviceManualFactoryBatches(client,protocol,config,player,() => session.preferences ?? settings,ledger,
                { enabled:connected, only:key, report:entry => emit(session,entry.warning ? 'warn' : 'info',entry.label,{ taskKey:'startProduce',worldUpdated:true }) });
              client.emit?.('factorySettingsChanged');
            },'继续手动排产').catch(error => {
              emit(session,'warn',quote.buildingId + ' · 手动队列待复查 · ' + error.message,{ taskKey:'startProduce',worldUpdated:true });
              if (connected()) client.emit?.('factorySettingsChanged');
            });
            return { ok:true,label };
          }
          const result = await startManualFactoryProduct(client, protocolFor(client), loadConfigSafe(), player, settings,
            usageFor(session), quote, productId, active);
          emit(session, result.ok ? 'info' : 'warn', result.label, { taskKey:'startProduce', worldUpdated:true });
          return result;
        }, '手动排产');
        json(await quote.job);
        return;
      }
      if (parsed.pathname === '/api/world/production-speed-up' && ['GET', 'POST'].includes(req.method)) {
        const { session } = scoped_(parsed);
        const preview = req.method === 'GET';
        const payload = preview ? Object.fromEntries(parsed.searchParams) : jsonBody();
        if (preview) {
          for (const key of ['index', 'plantTime', 'finishAt']) {
            if (payload[key] != null) payload[key] = /^\d+$/.test(payload[key]) ? Number(payload[key]) : NaN;
          }
        } else needConfirm(payload);
        const { client, player, generation } = session;
        const enabled = () => !!(client?.connected && player && session.client === client && session.player === player &&
          session.generation === generation && !session.paused);
        const run = async (_guard,flow) => {
          if (!enabled()) throw Error('请先连接当前账号，再操作生产加速');
          const fallback = settingsView(session).settings;
          const getSettings = () => session.preferences ?? fallback;
          if (preview) {
            const quote = await readProductionSpeedUp(client, protocolFor(client), getSettings(), payload);
            const ledger = usageFor(session), target = quote.target;
            const keys = ledger.keyRecords({ kinds:[target.kind === 'farm' ? 'farmSpeedRebased' : 'factoryRebased'] });
            const step = { request:target.kind === 'farm' ? 'FarmSpeedUpRequest' : 'SpeedUpFactoryProduceRequest',
              body:{ buildingId:target.buildingId, index:target.index }, costs:[{ id:SPEED_UP_ITEM, num:quote.cost }],
              verify:{ productId:target.productId, finishTime:target.finishAt } };
            const pending = pendingBaseMaterialSpends(ledger, player);
            const reason = archivedFarmSpeedUpBlockReason(step, keys, player, target) || archivedFactorySpeedUpBlockReason(step, keys, player) ||
              (quote.cost > 0 ? farmSpeedUpBlockReason(step, pending) || factorySpeedUpBlockReason(step, pending) : '');
            if (reason) throw new Error(reason);
            return quote;
          }
          const result = await speedUpProduction(client, protocolFor(client), player, usageFor(session), getSettings, enabled, payload, flow);
          emit(session, result.ok ? 'info' : 'warn', result.label, { worldUpdated:result.ok || !flow });
          return result;
        };
        json(await (preview ? readJob(session, run) : manualActionJob(session,run,'手动生产加速',operationId)));
        return;
      }
      if (route === 'POST /api/world/order/submit' || route === 'POST /api/world/order/reroll') {
        const { session } = scoped_(parsed);
        const payload = jsonBody();
        needConfirm(payload);
        const { index, orderKey, reservationKey = null } = payload;
        if (!Number.isSafeInteger(index) || index < 0 || index > 2147483647 || typeof orderKey !== 'string' || !orderKey.length || orderKey.length > 512) {
          throw new Error('订单信息不完整，请刷新居民订单');
        }
        const isReroll=route.endsWith('/reroll');
        if (!isReroll && reservationKey !== null && (typeof reservationKey !== 'string' || !/^[0-9a-f]{64}$/.test(reservationKey)))
          throw new Error('订单预留确认信息无效，请刷新居民订单');
        const key = JSON.stringify([route, index, orderKey, reservationKey]);
        let job = session.residentJobs.get(key);
        if (!job) {
          const client = session.client, generation = session.generation;
          const enabled = () => client?.connected && session.client === client && !session.paused && session.generation === generation;
          job = enqueue(session, async () => {
            if (!enabled()) throw new Error('账号连接已变化，请刷新居民订单');
            const result = await (isReroll?rerollResidentOrder:submitResidentOrder)(client, protocolFor(client), { index, orderKey, reservationKey, enabled, ledger:usageFor(session),
              config: loadConfigSafe(), player: session.player, settings:session.preferences, getSettings:()=>session.preferences,
              cargoEnabled: () => session.loop.tasks.cargo });
            emit(session, 'info', result.label, { worldUpdated: true });
            return { ok: true, ...result };
          }, (isReroll?'手动换单 #':'手动提交居民订单 #') + index).finally(() => session.residentJobs.delete(key));
          session.residentJobs.set(key, job);
        }
        json(await job);
        return;
      }
      if (route === 'GET /api/world/fields/available') {
        const { session, account } = scoped_(parsed);
        const type = Number(parsed.searchParams.get('type'));
        json(await progressionJob(session, account, route + ':' + type, null, async client => {
          const config = loadConfigSafe(), ledger = usageFor(session);
          const [available, fuel] = await Promise.all([availableResourceFields(client, config, session.player, type, ledger),
            readFieldFuelQuote(client, config, ledger)]);
          return { ...available, fuel };
        }, { read: true }));
        return;
      }
      if (route === 'GET /api/world/fields/upgrade-plan') {
        const { session } = scoped_(parsed);
        const { client, player } = session;
        json(await readJob(session, async () => {
          if (!client?.connected || !player || session.client !== client || session.player !== player)
            throw Error('请连接账号后查看资源田更新方案');
          const resources = {...settingsView(session).settings.resources,manualSameType:parsed.searchParams.get('sameType')==='1'};
          const plan = await readResourceFieldUpgrade(client, loadConfigSafe(), player, usageFor(session), resources, { manual:true });
          if (session.client !== client || session.player !== player || !client.connected)
            throw Error('账号连接已变化，请刷新后再试');
          return { ...plan, status: session.loop.controlStatus?.get('resources.fieldUpgradeLoop')?.text };
        }));
        return;
      }
      if (route === 'POST /api/world/fields/upgrade') {
        const { session, account } = scoped_(parsed), payload = jsonBody();
        needConfirm(payload);
        const all = Object.hasOwn(payload,'planKey'), key = all ? payload.planKey : payload.actionKey;
        if (typeof key !== 'string' || (all ? !/^[0-9a-f]{64}$/.test(key) : !key||key.length>256))
          throw Error('请先刷新资源田方案');
        const player = session.player;
        if (!session.client?.connected || !player) throw Error('请先连接账号');
        const result = await progressionJob(session, account, route + ':' + key, '手动更新资源田', async (client, enabled) => {
          const current = () => enabled() && session.player === player;
          if (!current()) throw Error('账号连接已变化，请刷新后再试');
          const getSettings = () => {
            const settings=settingsView(session).settings;
            return payload.sameType===true?{...settings,resources:{...settings.resources,manualSameType:true}}:settings;
          };
          const taskKey = 'resources.fieldUpgradeLoop';
          const options = {
            protocol:protocolFor(client), enabled:current, ledger:usageFor(session), getSettings,
            onRelease: note => emit(session, 'info', '手动更新资源田 · ' + note, { taskKey }),
            onDispatch: note => emit(session, 'info', '手动更新资源田 · ' + note, { taskKey, worldUpdated:true }),
            onSettled: (note, ok) => emit(session, ok?'info':'warn', '手动更新资源田 · ' + note, { taskKey, worldUpdated:ok }),
          };
          const config = loadConfigSafe();
          const result = all ? await runResourceFieldUpgradePlan(client, config, player, {
            ...options, planKey:key,
            onStep: (step, completed, total) => emit(session, 'info',
              '手动更新资源田 · ' + completed + '/' + total + ' 笔 · ' + step.note, { taskKey }),
          }) : await runResourceFieldUpgrade(client, config, player, { ...options, actionKey:key });
          const status = result.note || result.reason || result.error;
          const state = result.status === 'pending' ? 'pending' : result.skipped ? 'waiting' : result.ok ? 'ok' : 'error';
          session.loop.controlStatus ??= new Map();
          session.loop.controlStatus.set(taskKey, { text:status, state, checkedAt:Math.floor(Date.now()/1000) });
          emit(session, result.ok || result.skipped || result.inProgress ? 'info' : 'warn', '手动更新资源田 · ' + status,
            { taskKey, worldUpdated:result.worldUpdated });
          return result;
        });
        json(result);
        return;
      }
      if (route === 'POST /api/world/fields/occupy' || route === 'POST /api/world/fields/give-up') {
        const { session, account } = scoped_(parsed);
        const payload = jsonBody(); needConfirm(payload);
        const giveUp = route.endsWith('/give-up'), name = giveUp ? '放弃' : '占领';
        const grids = giveUp ? [payload.grid] : payload.grids;
        const result = await progressionJob(session, account, JSON.stringify([route,payload.type,grids]), name + '资源田', async (client, enabled) => {
          const changed = await changeResourceFields(client, loadConfigSafe(), session.player, {
            grids, type:payload.type, giveUp, enabled, ledger:usageFor(session), settings:settingsView(session).settings,
          });
          for(const row of changed.results) emit(session, row.status==='confirmed'||row.inProgress?'info':'warn', name + '资源田 #' + row.grid
            + (row.status==='confirmed'?' 已确认':' · ' + row.reason));
          return changed;
        });
        json(result);
        return;
      }
      if (route === 'GET /api/world/fleet-speed/preview' || route === 'POST /api/world/fleet-speed') {
        const { session } = scoped_(parsed), { client, player, generation } = session;
        const preview = req.method === 'GET';
        const payload = preview ? { buildingId:parsed.searchParams.get('buildingId') } : jsonBody();
        if (!preview) needConfirm(payload);
        const { buildingId, quoteKey, maxCost } = payload;
        const worldId = exactAutomationId(player?.worldId), playerId = exactAutomationId(player?.playerId);
        const current = () => stageFormationReady(session) && session.client === client && session.player === player
          && session.generation === generation && exactAutomationId(player.worldId) === worldId && exactAutomationId(player.playerId) === playerId;
        if (!current() || !worldId || !playerId || typeof buildingId !== 'string' || !/^[1-9]\d*远征船$/.test(buildingId))
          throw Error('请选择当前角色的舰队');
        if (!preview && (typeof quoteKey !== 'string' || !/^[0-9a-f]{64}$/.test(quoteKey) || !Number.isSafeInteger(maxCost) || maxCost <= 0))
          throw Error('请重新打开舰队加速报价');
        const run = async (_guard,flow) => {
          if (!current()) throw Error('账号已切换，请重新查看报价');
          const preferences = session.preferences;
          const config = loadConfigSafe(), settings = settingsView(session).settings, ledger = usageFor(session);
          const watcher = watchFleetSpeed(client), version = watcher.fleetVersion(buildingId);
          const snapshot = { ...await readFleetSpeedStatus(client), worldId, playerId };
          if (!current()) throw Error('账号已切换，请重新查看报价');
          const { step, reason, diamondQuota } = planManualFleetSpeed(snapshot, config, settings, ledger, buildingId);
          if (preview) return { diamondQuota, notes:reason ? [reason] : [], quotes:step ? [{
            label:step.label, cost:step.cost, uncertain:!step.quote.exact, quoteKey:step.quoteKey,
          }] : [] };
          if (!step) throw Error(reason);
          if (step.quoteKey !== quoteKey) throw Error('舰队行军或维修状态已变化，请重新查看报价');
          if (step.cost > maxCost) throw Error('加速费用上升，请重新确认');
          const display = ({ok,status,note,reason,error}) => ({ok:!!ok,status,reason:note || reason || error});
          const result = display(await runFleetSpeed(client, step, { config, settings, snapshot, ledger,
            allowed: (sending = true) => current() && (!sending || session.preferences === preferences && watcher.fleetVersion(buildingId) === version),
            manualOperation:flow?.id,
            onPending:flow && ((pending,verify) => flow.pending(display(pending),async () => display(await verify()))),
          }));
          emit(session, result.ok ? 'info' : 'warn', '手动' + step.label + ' · ' + buildingId + ' · ' + result.reason,
            { taskKey:'舰队调度', worldUpdated:result.ok || !flow });
          return result;
        };
        json(await (preview ? readJob(session, run) : manualActionJob(session,run,'手动舰队加速',operationId)));
        return;
      }
      if (route === 'GET /api/worlds' || route === 'POST /api/worlds/add-role') {
        const { account, session } = scoped_(parsed);
        const add = req.method === 'POST';
        const payload = add ? jsonBody() : null;
        if (add) needConfirm(payload);
        const instance = add ? session.client : await ensureConnected(session, account);
        const roleId = exactAutomationId(session.player?.playerId ?? session.player?.id);
        if (!instance?.connected || session.paused || add && !roleId) throw Error('请先连接当前角色并加载区服');
        const generation = session.generation;
        const data = await readJob(session, () => listWorlds(instance, 10000, raw => ({ ...describeWorld(raw),
          roleId:exactAutomationId(raw.roleInfo?.id ?? raw.roleInfo?.playerId) })));
        if (session.client !== instance || generation !== session.generation || !instance.connected)
          throw Error('当前角色已变化，请重新加载区服');
        const store = loadStore(), owner = currentOwner(), source = ownedAccount(store, account.id, owner);
        if (!source || source.id !== account.id) throw Error('当前角色已变化');
        const family = loginProfiles(store, source);
        if (!add) {
          json({ ...data, multipleRoles:family.length > 1, currentPlayer:describeRole(session.player),
            recentWorlds:data.recentWorlds.map(({ roleId:worldRole, ...world }) => ({
              ...world, canAdd:!!worldRole && !!roleId,
              saved:!!savedWorldRole({ accounts:family.filter(row => ownership.ownerOf(row.id) === owner) },
                source, { ...world, roleId:worldRole }, roleId),
            })) });
          return;
        }
        const check = auth.requestCheck();
        check();
        const batch = payload.worldIds !== undefined;
        const ids = batch ? payload.worldIds : [Number(payload.worldId)];
        if (!Array.isArray(ids) || !ids.length || ids.length > data.recentWorlds.length || ids.some(id=>!Number.isSafeInteger(id)||id<1))
          throw Error('请选择服务器列表里的有效区服');
        const results = withFileLock(ACCOUNTS_PATH, () => {
          const next = loadStore();
          const targetSource = ownedAccount(next, account.id, owner);
          if (targetSource.id !== source.id || loginIdentity(targetSource) !== loginIdentity(source)
            || profileWorld(targetSource) !== profileWorld(source)) throw Error('角色凭据已变化，请重新加载区服');
          const prior = structuredClone(next.accounts);
          const proofById = new Map();
          ownership.assertClaim([credentialAccountId(targetSource), ...loginProfiles(next,targetSource).map(row => row.id)], owner, prior);
          const added = [...new Set(ids)].map(worldId => {
            const world = data.recentWorlds.find(item => item.worldId === worldId && item.roleId);
            if (!world) throw Error('该区服没有经游戏服务器确认的角色');
            const proof = { roleId:world.roleId, bornWorldId:String(worldId) };
            const retainedId = ownership.roleAccount(proof, owner);
            const retained = retainedId && next.accounts.find(row => row.id === retainedId);
            const result = retained ? { account:retained, created:false } : addRoleProfile(next, targetSource, data.recentWorlds, worldId, roleId);
            if (retainedId && result.created) result.account.id = retainedId;
            if (!result.account.roleId) result.account.roleId = world.roleId;
            proofById.set(result.account.id, { ...proof, id:result.account.id });
            return result;
          });
          const currentOrigins = data.recentWorlds.filter(world => world.roleId === roleId);
          const born = exactAutomationId(session.player?.bornWorldId)
            ?? (currentOrigins.length === 1 ? exactAutomationId(currentOrigins[0].worldId) : null);
          if (born && roleId) proofById.set(targetSource.id, { id:targetSource.id, roleId, bornWorldId:born });
          const previous = new Map(prior.map(row => [row.id, JSON.stringify(row)]));
          const accounts = next.accounts.filter(row => proofById.has(row.id) || previous.get(row.id) !== JSON.stringify(row));
          ownership.commit({ ids:accounts.map(row => row.id), owner, existing:prior, accounts,
            proofs:[...proofById.values()], publish:() => saveStore(next), readPublished:() => loadStore().accounts });
          return added;
        });
        const created = results.filter(result=>result.created);
        json(batch ? {createdCount:created.length, accounts:results.map(result=>describeAccount(result.account))}
          : {created:results[0].created, account:describeAccount(results[0].account)});
        return;
      }
      // 只允许已确认的原始区服入口，其他已有角色先从区服列表登记。
      if (route === 'POST /api/worlds/enter') {
        const payload = jsonBody();
        needConfirm(payload);
        const { account, session } = scoped_(parsed);
        const worldId = exactAutomationId(payload.worldId);
        if (session.paused) throw new Error('账号已暂停，请先恢复托管');
        const bornWorldId = exactAutomationId(session.player?.bornWorldId);
        if (!worldId || worldId !== (bornWorldId ?? (account.roleId && exactAutomationId(profileWorld(account)))))
          throw Error('请从区服列表登记已有角色，再使用目标角色卡片连接');
        if (session.client?.connected && session.player) { json({ player:describeRole(session.player) }); return; }
        if (!account.roleId) throw Error('角色身份尚未确认，请使用角色卡片连接');
        const owner = assertRunnableAccount(account.id, currentOwner());
        const check = auth.requestCheck();
        if (ownership.roleAccount({ roleId:account.roleId, bornWorldId:worldId }, owner) !== account.id)
          throw Error('区服入口尚未确认，请使用角色卡片连接');
        assertRoleConnection(session, account);
        if (session.worldClient) throw Error('正在读取区服角色，请稍后再试');
        const generation = session.generation;
        const client = new GameClient({ url: account.url, protocol:refreshProtocol(), acquireRequestSlot:wireSlotsFor(account.id,owner),
          authorizeSend:() => {
            check();
            return session.worldClient === client && assertRunnableAccount(account.id, owner) === owner;
          } });
        session.worldClient = client;
        try {
          const entered = await client.connect({ ...account.login, worldId:automationWireId(worldId) });
          check();
          if (session.worldClient !== client || session.generation !== generation) throw Error('角色连接已变化，请重新打开');
          if (entered.playerInfo?.newRole) throw Error('区服入口与已登记角色不一致');
          confirmConnectedRole(account, entered.playerInfo, owner);
          json({ player: describeRole(entered.playerInfo) });
        } finally {
          client.stop();
          if (session.worldClient === client) session.worldClient = null;
        }
        return;
      }

      // ---- 写操作 ----
      if (route === 'GET /api/pirates/advance') {json(pirateAdvanceView(scoped_(parsed).session));return;}
      if (route === 'GET /api/pirates/advance/options') {
        const {session,account}=scoped_(parsed);
        const data=await progressionJob(session,account,route,null,async (client,enabled)=>{
          const blocked=pirateAdvanceBusyReason(session);
          if(blocked)throw Error(blocked);
          const config=loadConfigSafe(),player=session.player,ledger=usageFor(session),settings=settingsView(session).settings;
          const {view}=await inspectHunt(client,config,player);
          if(!enabled()||session.player!==player)throw Error('账号连接已变化，请刷新后再试');
          const worldId=exactAutomationId(player?.worldId),playerId=exactAutomationId(player?.playerId);
          const keys=readFleetPlanRecords(ledger,worldId,view.fleets.map(fleet=>fleet.buildingId));
          const fleets=view.fleets.map(({buildingId,name,durability,maxDura,reason})=>({buildingId,name,durability,maxDura,
            reason:reason||fleetRecordReason(keys,buildingId,worldId)||dispatchReservationReason(client,settings,'pirateHunt',buildingId)}));
          const types=[...new Map(view.targets.filter(t=>!t.reason).map(t=>[String(t.type),t.name])).entries()];
          const cost=view.fuelPerFleet,pending=pendingPetrol(ledger);
          const quote=worldId&&playerId&&Number.isSafeInteger(cost)&&cost>0?{worldId,playerId,cost}:null;
          return {quote,fleets,types,fuel:view.fuel,availableFuel:Math.max(0,(view.fuel??0)-pending),reason:view.reason};
        },{read:true});
        json(data);return;
      }
      if (route === 'POST /api/pirates/advance/start' || route === 'POST /api/pirates/advance/stop') {
        const payload=jsonBody();needConfirm(payload);const {session,account}=scoped_(parsed);
        if(route.endsWith('/stop')){
          const advance = session.pirateAdvance.view();
          if (advance.running && advance.source === 'loop') throw new Error('请在挂机页关闭海盗首杀');
          session.pirateAdvance.stop(); json(pirateAdvanceView(session)); return;
        }
        if(session.paused)throw new Error('账号已暂停，请先恢复托管');
        const blocked = pirateAdvanceBusyReason(session);
        if (blocked) throw new Error(blocked);
        if ([...session.progressionJobs.keys()].some(key => key.startsWith('["POST /api/pirates/hunt",')))
          throw new Error('单次首杀正在提交，请等待回执');
        const {quote,fleetIds,types=[],maxLevel=0,fuelBudget=0}=payload;
        const player=session.player,config=loadConfigSafe();
        const cost=config?.tables?.WorldParamCfg?.data?.find(row=>row.paramName==='打野怪消耗汽油')?.paramValue;
        const sameRole=()=>session.player===player&&quote?.worldId===exactAutomationId(player?.worldId)&&quote?.playerId===exactAutomationId(player?.playerId);
        if(!session.client?.connected||!quote?.worldId||!quote.playerId||!sameRole()||!Number.isSafeInteger(cost)||cost<=0||quote.cost!==cost)
          throw Error('首杀角色或汽油报价已变化，请重新选择舰队');
        if(!Array.isArray(fleetIds)||!fleetIds.length)throw Error('请选择参与手动首杀的舰队');
        const {pirateHunt:options}=validateSettings({pirateHunt:{fleetIds,types,maxLevel,fuelBudget,windowEnabled:false,
          minDurabilityPercent:0,minPowerPercent:0,petrolReserve:0}},
          {partial:true,catalog:settingsCatalog(config)});
        if(fuelBudget>0&&fuelBudget<cost)throw Error('本次汽油上限低于一队的出征费用');
        const generation=session.generation;
        let lastReason='';
        session.pirateAdvance.start(options,async()=>{
          const client=await ensureConnected(session,account);
          return {client,player,config,ledger:usageFor(session),getSettings:()=>settingsView(session).settings,getOptions:()=>options,maxCost:cost,
            enabled:()=>!session.paused && session.generation===generation && session.client===client && client.connected && sameRole(),
            prepareDispatch:()=>refreshFleetReservations(session,settingsView(session).settings),
            schedule:work=>enqueue(session,work)};
        },state=>{if(state.reason!==lastReason){emit(session,'info','海盗首杀 · '+state.reason+'（已首杀'+state.wins+'级，本次汽油'+state.spent+'）');lastReason=state.reason;}});
        json(pirateAdvanceView(session));return;
      }
      if (route === 'GET /api/guild/mutual/history' || route === 'POST /api/guild/mutual/history') {
        const { account } = scoped_(parsed);
        if (route.startsWith('GET')) json({ entries: readGuildMutualHistory(account.id) });
        else { const payload = jsonBody(); needConfirm(payload); json({ entries: saveGuildMutualHistory(account.id, payload) }); }
        return;
      }
      if (route === 'POST /api/guild/aid/cancel-all') {
        const { account, session } = scoped_(parsed), payload = jsonBody(); needConfirm(payload);
        if (guildMutualTaskBusy(session)) throw Error('请先停止本次互助，再撤销求助');
        json(await progressionJob(session, account, route, operationLabels[parsed.pathname], async (client, enabled) => {
          const available = () => enabled() && !guildMutualTaskBusy(session);
          if (!available()) throw Error('请先停止本次互助，再撤销求助');
          const player = session.player, ledger = usageFor(session);
          const actor = {worldId:exactAutomationId(player.worldId),playerId:exactAutomationId(player.playerId),
            day:ledger.snapshot().day};
          if (hasPending(ledger, actor, 'guildAidAsk') || hasPending(ledger, actor, 'guildAidClaim'))
            throw Error('有求助或领取结果待确认，请核对后再撤销');
          try {
            const result = await cancelMyGuildAid(client, loadConfigSafe(), {player, requestIds:payload.requestIds, enabled:available});
            emit(session, result.ok ? 'info' : 'warn', result.label);
            return result;
          } finally { session.mutualCounter = null; }
        }, { connectedOnly:true }));
        return;
      }
      if (route === 'POST /api/guild/aid/ask' || route === 'POST /api/guild/aid/gift') {
        const { account, session } = scoped_(parsed), payload = jsonBody(); needConfirm(payload);
        const action = route.endsWith('/ask') ? 'ask' : 'gift';
        if (guildMutualTaskBusy(session)) throw Error('请先停止本次互助，再手动操作');
        json(await progressionJob(session, account, JSON.stringify([route, payload.requestId, payload.memberId, payload.itemId, payload.useSavedSettings === true]), operationLabels[parsed.pathname], async (client, enabled) => {
          if (guildMutualTaskBusy(session)) throw Error('请先停止本次互助，再手动操作');
          const config = loadConfigSafe();
          let askTarget;
          if (action === 'ask' && payload.useSavedSettings === true) {
            const options = savedMutualOptions(session, config);
            if (!options.askEnabled) throw Error('本次领取数量为 0，请先调整单次互赠配置');
            if (options.askItemId !== payload.itemId) throw Error('已保存的求助材料已变化，请刷新后再试');
            askTarget = options.askTarget;
          }
          const result = await manualGuildAid({ client, config, player: session.player, ledger: usageFor(session), enabled, askTarget }, action, payload);
          if (action === 'ask') session.mutualCounter = null;
          emit(session, result.ok ? 'info' : 'warn', result.label); return result;
        }));
        return;
      }
      if (route === 'GET /api/guild/mutual') {
        const {session, account} = scoped_(parsed);
        const counter = parsed.searchParams.get('counter');
        if (counter === '1' || counter === 'refresh') await syncGuildMutualCounter(session, account, counter === 'refresh');
        json(mutualView(session, account)); return;
      }
      if (route === 'GET /api/guild/mutual/options') {
        const {session,account}=scoped_(parsed);
        json(await progressionJob(session,account,route,null,client=>readMutualOptions(client,loadConfigSafe(),session.player)));return;
      }
      if (route === 'POST /api/guild/mutual/start' || route === 'POST /api/guild/mutual/stop') {
        const payload=jsonBody();needConfirm(payload);const {session,account}=scoped_(parsed);
        if (route.endsWith('/stop')) {
          if (session.mutualAid.view().running) session.mutualAid.stop();
          else stopActiveGuildMutual(usageFor(session), session.player, session.client, '已手动停止本次定时互助');
          json(mutualView(session, account)); return;
        }
        if(session.paused)throw new Error('账号已暂停，请先恢复托管');
        if (guildMutualTaskBusy(session)) throw Error('当前角色已有互助任务，请先停止或等待完成');
        const options = payload.useSavedSettings === true ? savedMutualOptions(session, loadConfigSafe()) : payload;
        const generation=session.generation;
        json(session.mutualAid.start(options,async()=>{
          const client=await ensureConnected(session,account),player=session.player;
          return {client,player,config:loadConfigSafe(),ledger:usageFor(session),schedule:work=>enqueue(session,work),
            enabled:()=>!session.paused && session.generation===generation && session.client===client && session.player===player && client.connected};
        }, guildMutualTaskReporter(session, '单次联盟互助')));
        return;
      }
      if (route === 'POST /api/trials/sweep') {
        const payload = jsonBody(); needConfirm(payload);
        const { session, account } = scoped_(parsed);
        if (!['paid','ad'].includes(payload.mode) || !payload.expected || !Number.isSafeInteger(payload.expected.cost)) throw new Error('请刷新试炼状态并核对扫荡方式与费用');
        if (session.trials.get(payload.raidId)?.view().running) throw new Error('该副本正在连续推关，请先停止后再扫荡');
        json(await progressionJob(session, account, JSON.stringify([route,payload.raidId,payload.mode,payload.expected]), '试炼扫荡', async (client, enabled) => {
          const initial = settingsView(session).settings;
          const result = await executeTrialSweep(client, protocolFor(client), loadConfigSafe(), session.player, payload.raidId, payload.mode, {
            getSettings: () => session.preferences ?? initial, ledger: usageFor(session), enabled, expected: payload.expected, manual: true,
            channel: { clientInfo: account.login?.eworldClientInfo, language: account.login?.language } });
          emit(session, result.ok || result.skipped ? 'info' : 'error', `试炼 · ${result.title || '扫荡'}：${result.note || result.reason || result.error}`);
          return result;
        })); return;
      }
      if (route === 'GET /api/trials/tasks') {
        const {session} = scoped_(parsed);
        const tasks = Object.fromEntries([...session.trials].map(([id, task]) => [id, task.view()]));
        if(parsed.searchParams.get('summary')==='1'&&stageFormationReady(session)){
          const usage=usageFor(session).snapshot(), player=session.player;
          tasks.summary=trialStageSummary(loadConfigSafe(),player).map(row=>({
            ...row,dailyRounds:advanceRoundsUsed(usage,player,'trial',row.raidId),
          }));
        }
        json(tasks); return;
      }
      if (route === 'POST /api/trials/start' || route === 'POST /api/trials/stop') {
        const payload = jsonBody(); needConfirm(payload);
        const { session, account } = scoped_(parsed), config = loadConfigSafe();
        const raid = config?.tables?.TrialRaidCfg?.data?.find(r => r.raidId === payload.raidId);
        if (!raid) throw new Error('请选择有效试炼副本');
        if (route.endsWith('/stop')) { json(session.trials.get(payload.raidId)?.stop() ?? { running: false }); return; }
        if (session.paused) throw new Error('账号已暂停，请先恢复托管');
        const lineupId = manualLineupId(session, payload);
        let task = session.trials.get(payload.raidId);
        if (!task) { task = createTrialTask(payload.raidId); session.trials.set(payload.raidId, task); }
        const generation = session.generation;
        json(task.start(payload, async () => {
          const client = await ensureConnected(session, account);
          return { client, player: session.player, config, schedule: work => enqueue(session, work),
            executeBattle: sessionLineupExecutor(session, client, lineupId),
            enabled: () => !session.paused && session.generation === generation && session.client === client && client.connected };
        }, state => emit(session, state.failed ? 'error' : 'info', `试炼 · ${raid.title}：${state.reason}（通过${state.wins}关，连续失败${state.failures}次）`)));
        return;
      }
      if (route === 'POST /api/trials/challenge') {
        const { session, account } = scoped_(parsed);
        const payload = jsonBody();
        const { raidId, stageId } = payload;
        const lineupId = manualLineupId(session, payload);
        if (session.trials.get(raidId)?.view().running) throw new Error('该试炼正在连续推关，请先停止再单次挑战');
        const message = await progressionJob(session, account, JSON.stringify([route, raidId, stageId]), '试炼挑战', async (client, enabled) => {
          const message = await challengeTrial(client, loadConfigSafe(), session.player?.level ?? 0, raidId, stageId, enabled,
            sessionLineupExecutor(session, client, lineupId));
          emit(session, 'info', message);
          return message;
        });
        json({ message });
        return;
      }
      if (route === 'GET /api/hero-raid') {
        const { session } = scoped_(parsed);
        const config = loadConfigSafe();
        if (!config?.tables?.HeroRaidCfg) throw new Error('缺少限时英雄副本配置');
        const client = session.client;
        const now = Math.floor((Date.now() + (client?.serverClockOffsetMs ?? 0)) / 1000);
        const raids = client?.heroRaids ?? [];
        for (const state of raids) {
          restoreHeroRaidProgress(client,session.player,state,heroRaidStages(config,state.raidId));
        }
        const rows = heroRaidRows(config, raids, now);
        for (const row of rows) if (row.raidId != null) row.task = session.heroRaids.get(row.raidId)?.view() ?? { running: false, reason: '尚未开启', wins: 0, failures: 0 };
        json(rows); return;
      }
      if (route === 'GET /api/world-boss/reports' || route === 'GET /api/world-boss/report-detail') {
        const {session} = scoped_(parsed), {client,player,generation} = session;
        const epoch = client?.connectionEpoch, checkAuth = auth.requestCheck();
        const active = () => {
          checkAuth();
          return client?.connected && player && client === session.client && player === session.player &&
            generation === session.generation && epoch === client.connectionEpoch && !session.paused && !session.disconnecting;
        };
        if (!active()) throw Error('请连接当前账号后读取世界 Boss 战报');
        const data = await readJob(session, () => {
          const config = loadConfigSafe();
          return route.endsWith('/report-detail')
            ? readWorldBossReportDetail(client,config,player,{id:parsed.searchParams.get('id'),battle:parsed.searchParams.get('battle'),active})
            : readWorldBossReportList(client,config,player,{page:parsed.searchParams.get('page'),active});
        }, {preferWindow:true,acquireTimeout:5000,replyGraceMs:2000,allowedRequests:worldBossReportRequests});
        if (!active()) throw Error('账号连接已变化，请重新打开战报');
        json(data); return;
      }
      if (route === 'GET /api/world-boss' || route === 'POST /api/world-boss/challenge') {
        const { session, account } = scoped_(parsed), ledger = usageFor(session);
        if (req.method === 'GET' && parsed.searchParams.get('returnOnly') === '1') {
          const ids = parsed.searchParams.getAll('fleet');
          if (!ids.length || ids.length>10 || new Set(ids).size!==ids.length || ids.some(id=>!/^[1-9]\d*远征船$/.test(id)))
            throw Error('请选择需要等待返航的舰队');
          const state = await readJob(session, async () => {
            const {client,player,generation} = session;
            if (!client?.connected || !player || session.paused || session.disconnecting)
              return {ready:false,reason:'账号未连接或已暂停'};
            const data = await readWorldBossReturn(client,player,ledger,ids);
            if (client!==session.client || player!==session.player || generation!==session.generation
              || session.paused || session.disconnecting || !client.connected)
              return {ready:false,reason:'账号连接已变化，请刷新后再试'};
            return data;
          }, {preferWindow:true,acquireTimeout:5000,replyGraceMs:2000,allowedRequests:new Set(['MyFleetsRequest'])});
          json(state); return;
        }
        const config = loadConfigSafe();
        const getBossSettings = () => currentPreferences(session) ?? DEFAULT_SETTINGS;
        const readCityReserved = async (client, settings) => {
          if (!cityWarEnabled(settings) || !settings.cityWar.reserveDuringWar) return [];
          const war = await readCityWar(client, protocolFor(client), config, session.player, settings.cityWar);
          return war.reason ? eligibleWarFleets(settings.cityWar) : cityWarReservedFleets(war, settings);
        };
        if (req.method === 'GET') {
          const batch=worldBossAutoBatchView(ledger);
          if(batch){json({reason:batch.reason,fleets:[],batch});return;}
          const state = await readJob(session, async () => {
            const client = session.client, player = session.player;
            if (!client?.connected || !player || session.paused || session.disconnecting)
              return { reason: '请连接当前账号后读取世界Boss', fleets: [] };
            const settings = getBossSettings();
            const cityReservedFleetIds = await readCityReserved(client, settings);
            const data = await readWorldBoss(client, config, player, settings, ledger, { manual: true, cityReservedFleetIds });
            if (client !== session.client || player !== session.player || session.paused || !client.connected)
              return { reason: '账号连接已变化，请刷新后再试', fleets: [] };
            const name = config?.tables?.WorldBossCfg?.data?.find(row => row.bossId === data.boss?.bossId)?.actName;
            return { name, bossId: data.boss?.bossId, count: data.count, fuel: data.fuel, cost: data.cost, reason: data.reason,
              availableFuel:data.availableFuel, presetRevision:session.preferencesRevision,
              lineups:(settings.lineups?.presets??[]).map(({id,name})=>({id,name})),
              quote: worldBossQuote(data, player), fleets: data.fleets.map(({ buildingId, durability, maxDura, reason }) =>
                ({ id: buildingId, durability, maxDura, reason })) };
          });
          json(state); return;
        }
        const payload = jsonBody(); needConfirm(payload);
        if(readWorldBossAutoBatch(ledger))throw Error('世界Boss自动连战或原阵容待恢复，暂不可手动派遣');
        const { quote } = payload;
        const fleetIds = quote?.fleetIds ?? [quote?.fleetId], lineups = quote?.lineups ?? [];
        if (!quote || !Array.isArray(fleetIds) || fleetIds.length!==1 ||
          typeof fleetIds[0]!=='string'||!/^[1-9]\d*远征船$/.test(fleetIds[0]) ||
          !exactAutomationId(quote.worldId) || !exactAutomationId(quote.playerId) ||
          ['day', 'bossId', 'grid', 'count', 'cost'].some(key => !Number.isSafeInteger(quote[key]) || quote[key] < 0) ||
          (quote.totalCost ?? quote.cost) !== quote.cost*fleetIds.length ||
          !Array.isArray(lineups) || lineups.length!==1 || lineups[0]?.buildingId!==fleetIds[0] ||
          typeof lineups[0].presetId!=='string'||!lineups[0].presetId||lineups[0].presetId.length>120)
          throw new Error('请刷新世界Boss状态并选择有效阵容预设');
        if (!session.client?.connected || !session.player || session.paused || session.disconnecting)
          throw new Error('账号连接已变化，请重新连接后刷新');
        const result = await progressionJob(session, account, JSON.stringify([route, quote.day, quote.bossId, quote.count, fleetIds, lineups, quote.presetRevision]),
          '世界Boss手动挑战', async (client, enabled) => {
            if(quote.presetRevision!==session.preferencesRevision)throw Error('出战阵容已变化，请刷新后重新确认');
            let outcome;
            await runWorldBoss(client, config, session.player, {
              getSettings: getBossSettings, ledger, enabled, manualQuote: quote,
              readCityReserved: settings => readCityReserved(client, settings),
              report(entry) {
                const message = entry.reason || entry.error;
                if(entry.label.startsWith('世界Boss手动挑战'))outcome={status:entry.status??(entry.skipped?'skipped':'unknown'),message};
                emit(session, entry.ok ? 'info' : entry.skipped ? 'info' : 'warn', entry.label + ' · ' + message,{taskKey:'worldBoss'});
              },
            });
            return outcome ?? { status: 'skipped', message: '账号状态已变化，请刷新后再试' };
          });
        json(result); return;
      }
      if (route === 'GET /api/hero-raid/tasks') {
        json(Object.fromEntries([...scoped_(parsed).session.heroRaids].map(([id, task]) => [id, task.view()]))); return;
      }
      if (route === 'POST /api/hero-raid/start' || route === 'POST /api/hero-raid/stop') {
        const payload = jsonBody(); needConfirm(payload);
        const { session, account } = scoped_(parsed), config = loadConfigSafe();
        const definition = heroRaidDefinition(config, payload.raidId);
        const stages = heroRaidStages(config,payload.raidId);
        if (!definition || !stages.length) throw new Error('请选择有效的限时英雄副本');
        if (route.endsWith('/stop')) { json(session.heroRaids.get(payload.raidId)?.stop() ?? { running: false }); return; }
        if (session.paused) throw new Error('账号已暂停，请先恢复托管');
        const snapshot = session.client?.heroRaids?.find(row => row.raidId === payload.raidId);
        if (!snapshot) throw new Error('活动进度未同步，请刷新后再试');
        const now = Math.floor((Date.now() + (session.client?.serverClockOffsetMs ?? 0)) / 1000);
        if (snapshot.startTime && now < snapshot.startTime) throw new Error(definition.name + '活动尚未开始');
        if (snapshot.finishTime && now >= snapshot.finishTime) throw new Error(definition.name + '活动已结束');
        const lineupId = manualLineupId(session, payload);
        let task = session.heroRaids.get(payload.raidId);
        if (!task) { task = createHeroRaidTask(); session.heroRaids.set(payload.raidId, task); }
        const generation = session.generation;
        json(task.start(payload, async () => {
          const client = await ensureConnected(session, account);
          const readState = () => session.client === client
            ? client.heroRaids?.find(row => row.raidId === payload.raidId) ?? null : null;
          restoreHeroRaidProgress(client,session.player,readState(),stages);
          return { client, config, readState, schedule: work => enqueue(session, work),
            executeBattle: sessionLineupExecutor(session, client, lineupId),
            enabled: () => !session.paused && session.generation === generation && session.client === client && client.connected };
        }, state => emit(session, state.failed ? 'error' : 'info', `限时副本 · ${definition.name}：${state.reason}（通过${state.wins}关，连续失败${state.failures}次）`)));
        return;
      }
      if (route === 'POST /api/hero-raid/challenge') {
        const { session, account } = scoped_(parsed);
        const payload = jsonBody();
        const { raidId, stageId } = payload;
        const lineupId = manualLineupId(session, payload);
        if (session.heroRaids.get(raidId)?.view().running) throw new Error('该副本正在自动推进，请先停止再单次挑战');
        const message = await progressionJob(session, account, JSON.stringify([route, raidId, stageId]), '限时副本挑战', async (client, enabled) => {
          const readState = () => session.client === client ? (client.heroRaids?.find(row => row.raidId === raidId) ?? null) : null;
          const config = loadConfigSafe();
          restoreHeroRaidProgress(client,session.player,readState(),heroRaidStages(config,raidId));
          const message = await challengeHeroRaidOnce(client, config, raidId, readState, stageId, enabled,
            sessionLineupExecutor(session, client, lineupId));
          emit(session, 'info', message);
          return message;
        });
        json({ message });
        return;
      }
      if (route === 'GET /api/appointments' || route === 'POST /api/appointments/run') {
        const assign = req.method === 'POST';
        if (assign) needConfirm(jsonBody());
        const { session, account } = scoped_(parsed);
        const previous = session.appointmentJob;
        // 查看可复用任命的最终状态；任命遇到在途查询则等它结束再写。
        if (previous && (!assign || previous.assign)) {
          json(await previous.promise);
          return;
        }
        const job = { assign };
        job.promise = enqueue(session, async () => {
          const client = await ensureConnected(session, account);
          const player=session.player,generation=session.generation,preferences=session.preferences;
          const result = await appointments(client, loadConfigSafe(), player?.level, { assign,priorities:preferences?.appointments?.priorities,
            enabled:()=>client===session.client&&client.connected&&!session.paused&&session.player===player&&session.generation===generation&&session.preferences===preferences });
          if (assign) emit(session, 'info', `英雄任命 · ${result.occupied}/${result.slots.length} 个开放职位有人，${result.changed} 个职位有变化`);
          return result;
        }).finally(() => {
          if (session.appointmentJob === job) session.appointmentJob = null;
        });
        session.appointmentJob = job;
        json(await job.promise);
        return;
      }
      if (route === 'POST /api/loot/run') {
        needConfirm(jsonBody());
        const { account, session } = scoped_(parsed);
        session.claiming ??= enqueue(session, async () => {
          if (session.overviewRead) await session.overviewRead;
          const instance = await ensureConnected(session, account);
          emit(session, 'info', '开始一键领取');
          const results = await claimRewards(instance, protocolFor(instance), loadConfigSafe(), ({ label, ok, error, skipped, status, reason }) =>
            emit(session, ok || skipped ? 'info' : status === 'unknown' ? 'warn' : 'error', `领取 · ${label}` + (reason || error ? ' · ' + (reason || error) : '')),
            () => !session.paused && instance.connected && session.client === instance, undefined, undefined, session.player,
            {settings:session.preferences,getSettings:()=>session.preferences??settingsView(session).settings,source:'手动'});
          try { await claimReportRewards(instance,loadConfigSafe(),{enabled:()=>!session.paused&&instance.connected,ledger:usageFor(session),report:entry=>{results.push(entry);emit(session,entry.ok||entry.skipped?'info':'error','战报 · '+(entry.reason||entry.error||entry.label));}}); }
          catch(error){results.push({label:'战报奖励',ok:false,error:error.message});}
          const failed = results.filter((entry) => !entry.ok&&!entry.skipped).length;
          const summary = `本轮确认成功 ${results.filter(entry=>entry.ok).length} 项，跳过 ${results.filter(entry=>entry.skipped).length} 项，失败或待确认 ${failed} 项`;
          emit(session, failed ? 'warn' : 'info', summary);
          return { results, summary };
        }, '一键领取').finally(() => { session.claiming = null; });
        json(await session.claiming);
        return;
      }
      if (route === 'POST /api/heroes/run') {
        const payload = jsonBody();
        needConfirm(payload);
        const { account, session } = scoped_(parsed);
        session.heroJob ??= enqueue(session, async () => {
          const instance = await ensureConnected(session, account);
          const plan = await heroes(session, account);
          const started = Date.now();
          const steps = [];
          const guard = actionGuard(session, instance);
          const results = await runHeroPlan(instance, protocolFor(instance), plan, {
            allowMutate: true,
            timeout: 8000,
            enabled: () => !session.paused && instance.connected,
            getSettings: () => session.preferences, beforeAction: guard.before, afterAction: guard.after,
            onStep: (entry) => {
              const step = entry.step;
              const label = step.kind === 'level' ? `${step.heroId} 升级请求 · 目标 ${entry.targetLevel} 级` : step.kind === 'star' ? `${step.heroId} 升到 ${step.to} 星` : `${step.heroId} 技能 ${step.slot + 1}`;
              steps.push({ label, ok: entry.ok, skipped: entry.skipped === true, error: entry.error });
              if (entry.skipped) emit(session, 'warn', `英雄 ${label} 已跳过：${entry.error}`);
              else emit(session, entry.ok ? 'info' : 'error', entry.ok ? `英雄 ${label}` : `英雄 ${label} 失败：${entry.error}`);
            },
          });
          const after = await instance.request('AllHeroRequest', {}, 'AllHeroResponse', 15000);
          const upgraded = new Set(results.filter((r) => r.targetLevel != null).map((r) => r.step.heroId));
          for (const hero of after.heroes ?? []) {
            if (upgraded.has(hero.heroId)) emit(session, 'info', `养成后 · ${hero.heroId} 当前 ${hero.level} 级`);
          }
          const skipped = results.filter((r) => r.skipped).length;
          return { sent: results.length - skipped, failed: results.filter((r) => !r.ok && !r.skipped).length,
            skipped, ms: Date.now() - started, steps, heroes: after.heroes ?? [] };
        }, '英雄养成').finally(() => { session.heroJob = null; });
        json(await session.heroJob);
        return;
      }
      if (route === 'POST /api/dailies/single') {
        const payload = jsonBody();
        needConfirm(payload);
        if (typeof payload.token !== 'string') throw new Error('请先刷新日常并选择一项操作');
        const { account, session } = scoped_(parsed);
        json(await progressionJob(session, account, route + ':' + payload.token, '完成单项日常', async (client, enabled) => {
          const result = await runDailySingle(client, protocolFor(client), { state: session.dailySingle, token: payload.token, paid: payload.paid === true,
            config: loadConfigSafe(), player: session.player, settings: session.preferences, guard: actionGuard(session, client), enabled });
          emit(session, result.ok ? 'info' : 'warn', result.label);
          return result;
        }));
        return;
      }
      if (route === 'POST /api/dailies/run') {
        const payload = jsonBody();
        needConfirm(payload);
        const { account, session } = scoped_(parsed);
        const instance = await ensureConnected(session, account);
        const config = loadConfigSafe();
        const survey = await surveyDailies(instance, protocolFor(instance), { config, player: session.player, settings: session.preferences, shopSeparate:true });
        const started = Date.now();
        const guard = actionGuard(session, instance);
        const results = await runDailies(instance, protocolFor(instance), survey, {
          allowMutate: true,
          allowPaid: payload.paid === true,
          settings: session.preferences, getSettings: () => session.preferences, beforeAction: guard.before, afterAction: guard.after,
          onStep: (entry) => {
            if (entry.skipped) emit(session, 'warn', `日常「${entry.title}」跳过：${entry.reason}`);
            else emit(session, entry.ok ? 'info' : 'error', entry.ok ? `日常「${entry.title}」${entry.note}` : `日常「${entry.title}」${entry.note ?? ''}失败：${entry.error}`,
              entry.ok ? undefined : { request: entry.request, way: entry.way });
          },
        });
        // 任务奖励、活跃度宝箱与每日赠礼的领取都在 runDailies 内部收尾，这里只把结果重新读一遍给页面。
        await new Promise((resolve) => setTimeout(resolve, 1200));
        const after = await surveyDailies(instance, protocolFor(instance), { config, player: session.player, settings: session.preferences });
        const claimed = results
          .filter((entry) => entry.ok && (entry.request === 'DrawDailyTaskRewardRequest' || entry.id === 'activityChest' || entry.id === 'freeDailyPack'))
          .map((entry) => entry.note);
        json({ results, claimed, ms: Date.now() - started, ...addDailyOptions(after, session.dailySingle) });
        return;
      }
      if (route === 'POST /api/tasks/run') {
        const payload = jsonBody();
        needConfirm(payload);
        const { account, session } = scoped_(parsed);
        const instance = await ensureConnected(session, account);
        const survey = await tasks(session, account);
        const results = await runTasks(instance, protocolFor(instance), survey, {
          allowMutate: true,
          settings: session.preferences,
          onStep: (entry) => {
            if (entry.skipped) emit(session, 'warn', `任务「${entry.step.label}」跳过：${entry.error}`);
            else emit(session, entry.ok ? 'info' : 'error', entry.ok ? `领取 ${entry.step.label}` : `领取 ${entry.step.label} 失败：${entry.error}`);
          },
        });
        await new Promise((resolve) => setTimeout(resolve, 1200));
        const after = await tasks(session, account);
        json({ results: results.map((r) => ({ label: r.step.label, ok: r.ok, skipped: r.skipped, error: r.error })), plan: after.plan, text: after.text });
        return;
      }
      if (route === 'POST /api/world/run') {
        const payload = jsonBody();
        needConfirm(payload);
        const allowAccelerators = payload.speedUp === true;
        const { account, session } = scoped_(parsed);
        const generation = session.generation;
        const instance = await ensureConnected(session, account);
        const config = loadConfigSafe();
        const protectCargo = session.loop.tasks.cargo || needsCargoDemand(session.preferences) || redShipSupplyEnabled(session.preferences);
        const survey = await surveyWorld(instance, protocolFor(instance), { config, player: session.player, includeCargo: protectCargo });
        const settings = session.preferences;
        const ledger = usageFor(session), usage = ledger.snapshot();
        const extra = settings ? await surveyBaseAutomation(instance, protocolFor(instance), config, session.player, settings, survey, { ledger }) : null;
        const plan = planWorld(survey, { config, settings, usage, extraDemand: extra ? baseDemands(extra, config, settings) : [],
          factoryDemandKnown: extra?.demandKnown,
          farmSpeedArchiveKeys: allowAccelerators ? ledger.keyRecords({ kinds:['farmSpeedRebased'] }) : undefined,
          allowSpeedUp: allowAccelerators && (!settings || session.loop.tasks.speedUp), allowReroll: settings ? settings.resident.reroll : payload.reroll === true,
          ...(settings ? { enabled: kind => session.loop.tasks[worldTaskKey(kind)] === true, minOrderExp: settings.resident.minExp } : {}) });
        plan.actions = plan.actions.filter(step => allowAccelerators || !(step.costs ?? []).some(cost => cost.id === '加速器' && cost.num > 0));
        const guard = actionGuard(session, instance);
        const { results } = await runWorldRound(instance, protocolFor(instance), plan, {
          config, player: session.player, allowMutate: true,
          materialLedger: usageFor(session),
          materialEnabled: () => generation === session.generation && !session.paused && session.client === instance,
          settings, getSettings: () => session.preferences, getUsage: () => usageFor(session).snapshot(),
          beforeStep: (step, { waterSnapshot, itemSnapshot } = {}) => {
            if (!allowAccelerators && (step.costs ?? []).some(cost => cost.id === '加速器' && cost.num > 0)) throw new AutomationSkip('本轮未允许花加速器');
            return guard.before(step, { waterSnapshot, itemSnapshot });
          }, afterStep: guard.after, cancelStep: guard.cancel,
          cargoEnabled: () => protectCargo || session.loop.tasks.cargo,
          enabled: kind => generation === session.generation && !session.paused &&
            (!['finishOrder', 'denyOrder'].includes(kind) || protectCargo || !session.loop.tasks.cargo),
          onStep: (entry) => {
            if (entry.skipped) emit(session, 'warn', `海面「${entry.step.label}」跳过：${entry.error}`);
            else emit(session, entry.ok ? 'info' : 'error', entry.ok ? `海面 ${entry.step.label}` : `海面 ${entry.step.label} 失败：${entry.error}`);
          },
        });
        await new Promise((resolve) => setTimeout(resolve, 1200));
        let after;
        try {
          if (generation !== session.generation || session.paused) throw new Error('账号托管状态已变更');
          after = await world(session, account, allowAccelerators);
        } catch (error) {
          emit(session, 'warn', '海面操作已结束，刷新状态失败：' + error.message);
          after = { refreshError: error.message };
        }
        json({ ...after, results: results.map((r) => ({ label: r.step.label, ok: r.ok, skipped: r.skipped, error: r.error })) });
        return;
      }
      if (route === 'GET /api/expedition/workbench') {
        const { account, session } = scoped_(parsed);
        const config = loadConfigSafe();
        const locked = lockedExpeditionWorkbench(config, session.player);
        if (locked) { json(locked); return; }
        const data = await progressionJob(session, account, route, null, async (client, enabled) => {
          const player = session.player;
          const locked = lockedExpeditionWorkbench(config, player);
          if (locked) return locked;
          const view = await readExpeditionWorkbench(client, config, player, settingsView(session).settings, usageFor(session));
          if (!enabled() || session.player !== player) throw Error('角色已变化，请刷新远征');
          return {...view, task:expeditionWorkbenchStatus(session.expeditionWork)};
        }, {read:true,connectedOnly:true});
        json(data);
        return;
      }
      if (route === 'POST /api/expedition/workbench/start') {
        const { account, session } = scoped_(parsed);
        const body = jsonBody(); needConfirm(body);
        const player = session.player;
        const jobKey = route + ':' + JSON.stringify([body.role, body.world, body.mode, body.raidId, body.targetStage, body.presets, body.buffIds]);
        json(await progressionJob(session, account, jobKey, '手动远征', (client, enabled) => {
          if (session.expeditionWork?.running) throw Error('已有手动远征在运行');
          const world=exactAutomationId(player?.worldId), role=exactAutomationId(player?.playerId);
          if (!world || !role || body.world!==world || body.role!==role || session.player !== player)
            throw Error('角色已变化，请重新读取远征');
          const settings=settingsView(session).settings, revision=session.preferencesRevision;
          const config=loadConfigSafe();
          const locked = lockedExpeditionWorkbench(config, player);
          if (locked) throw Error(locked.reason);
          const draft=expeditionWorkbenchDraft(config,settings,body);
          const current=()=>enabled() && session.player===player && session.preferencesRevision===revision
            && exactAutomationId(player.worldId)===world && exactAutomationId(player.playerId)===role;
          session.expeditionWork=startExpeditionWorkbench(client,config,player,draft,{
            mode:body.mode,ledger:usageFor(session),enabled:current,schedule:work=>enqueue(session,work),
            report:entry=>emit(session,entry.ok?'info':'warn','手动远征 · '+entry.label+' · '+(entry.reason||entry.error||'已核对'),{taskKey:'expedition.enabled'}),
          });
          return expeditionWorkbenchStatus(session.expeditionWork);
        }, {connectedOnly:true}));
        return;
      }
      if (route === 'POST /api/expedition/workbench/stop') {
        const { session } = scoped_(parsed);
        const task=session.expeditionWork;
        if (task?.running) {
          task.stopping=true;
          task.status='正在暂停，等待本步核对';
        }
        json(expeditionWorkbenchStatus(task));
        return;
      }
      if (route === 'GET /api/stages') {
        const { session } = scoped_(parsed);
        json({ ...stageView(session), expeditionRequiredLevel:moduleUnlockLevel(loadConfigSafe(), '远征') ?? null });
        return;
      }
      if (route === 'GET /api/lineup-presets') {
        const { session } = scoped_(parsed);
        if (parsed.searchParams.get('view') === 'pets') {
          const { client, player, generation } = session;
          const connected = client && lineupConnection(session, client, player);
          const active = () => stageFormationReady(session) && connected?.() && generation === session.generation;
          json(await readLineupJob(session, res, route, async () => {
            if (!active()) throw Error('请连接当前账号后查看海兽');
            const pets = await readLineupAsset(client, 'pets', true);
            const data = await readLineupPetChoices(client,getLineupPets(loadConfigSafe(),pets));
            if (!active()) throw Error('账号或连接已变化');
            return data;
          }));
        } else json(lineupPresetsView(session));
        return;
      }
      if (route === 'GET /api/lineup-game' || route === 'GET /api/lineup-editor' || ['POST /api/lineup-presets/capture', 'POST /api/lineup-presets/save',
        'POST /api/lineup-presets/delete', 'POST /api/lineup-presets/recover', 'POST /api/lineup-game/save'].includes(route)) {
        const { session } = scoped_(parsed);
        const payload = req.method === 'POST' ? jsonBody() : {};
        const { client, player, generation } = session;
        const epoch = client?.connectionEpoch;
        const checkAuth = auth.requestCheck();
        const current = () => {
          checkAuth();
          return stageFormationReady(session) && session.client === client && session.player === player &&
            session.generation === generation && client.connectionEpoch === epoch;
        };
        const gameLineupReady = () => current() && !session.lineupJob && !session.stageFormationSaving && !readLineupRuntime(session.id).pending;
        const readGameLineup = async (target, overview = false) => {
          if (!gameLineupReady()) throw Error('当前连接或挑战阵容状态未确认，请稍后刷新');
          const version=session.stageFormationVersion, config=loadConfigSafe();
          const targets=[{id:'shared',title:'主线与试炼通用阵容'}, ...settingsCatalog(config).expeditionFleets.map(row=>({id:row.value,title:row.label}))];
          if (!overview && !targets.some(row=>row.id===target)) throw Error('请选择已支持的游戏阵容');
          let result;
          if (overview) {
            const shared = await client.request('GetFormationRequest',{module:1},'GetFormationResponse')
              .then(({formation})=>({formation:normalizeFormation(formation,{allowEmpty:true})}))
              .catch(()=>({reason:'主线阵容暂未同步'}));
            const water = targets.length > 1 ? await client.request('OnWaterRequest',{},'OnWaterResponse').catch(()=>null) : null;
            if (water && gameLineupReady()) rememberLineupPetRooms(client, water.building);
            const heroes = await readLineupAsset(client,'heroes',true).catch(()=>[]);
            const preview = getLineupCatalog(config, heroes);
            const teams = [];
            for (const row of targets) {
              let team = shared;
              if (row.id !== 'shared') {
                team = await readCurrentFleetLineup(client,config,row.id,{building:water?.building,preview})
                  .catch(()=>({state:'unavailable',reason:'舰队阵容读取失败，请刷新重试'}));
              }
              const formation = team.formation?.heroPositions.length ? team.formation : null;
              teams.push({ ...row, formation, signature:formation ? formationSignature(formation) : null, state:team.state, reason:team.reason });
            }
            if (teams.some(team=>team.formation && team.formation.petUid !== '0')) {
              preview.pets = await readLineupAsset(client,'pets',true)
                .then(pets=>getLineupPets(config,pets)).catch(()=>null);
            }
            result = { teams, preview };
          } else if (target === 'shared') {
            const {formation}=await client.request('GetFormationRequest',{module:1},'GetFormationResponse');
            const normalized=normalizeFormation(formation,{allowEmpty:true});
            const heroes=await client.request('AllHeroRequest',{},'AllHeroResponse');
            result = {formation:normalized,preview:getLineupCatalog(config,heroes.heroes ?? [])};
          } else result = await readCurrentFleetLineup(client,config,target);
          if (!gameLineupReady() || version!==session.stageFormationVersion)
            throw Error('游戏阵容已变化，请重新读取');
          if (overview) return result;
          const formation=result.formation?.heroPositions.length ? result.formation : null;
          return {...result,targets,target,formation,signature:formation ? formationSignature(formation) : null};
        };
        if (route==='GET /api/lineup-game') {
          const overview = parsed.searchParams.get('view') === 'overview';
          json(await readLineupJob(session, res, route, () => readGameLineup(parsed.searchParams.get('target') ?? 'shared',overview)));
          return;
        }
        const gamePreviewKey = (version, formation) => createHash('sha256').update(JSON.stringify([
          RUN_VERSION, session.id, generation, epoch, version, formationSignature(formation),
        ])).digest('hex');
        const readEditor = async () => {
          if (!current()) throw new Error('账号连接已变化，请重新读取阵容');
          if (session.lineupJob || readLineupRuntime(session.id).pending) throw new Error('挑战阵容尚待恢复，请在「我的阵容」处理');
          if (session.stageFormationSaving) throw new Error('游戏阵容正在保存，请稍后重新读取');
          const version = session.stageFormationVersion;
          const viewing = req.method === 'GET';
          const gameEditor = viewing && parsed.searchParams.get('target') === 'shared';
          const editor = await readLineupEditor(client, loadConfigSafe(), player, {includeRecommendations:viewing && !gameEditor,reuseAssets:viewing});
          if (viewing) Object.assign(editor, await readLineupPetChoices(client,editor.pets,{servingOnly:gameEditor}));
          if (!current() || session.lineupJob || session.stageFormationSaving || version !== session.stageFormationVersion || readLineupRuntime(session.id).pending)
            throw new Error('游戏阵容已变化，请重新读取');
          return { ...editor, gamePreviewKey:gamePreviewKey(version,editor.formation) };
        };
        if (req.method === 'GET') {
          // 挑战中的共享阵容仍须等恢复。普通托管则只等下一个协议请求间隙。
          json(await (session.lineupJob ? enqueue(session, readEditor) : readLineupJob(session, res, route, readEditor, lineupEditorOptions)));
          return;
        }
        if (route === 'POST /api/lineup-game/save') {
          needConfirm(payload);
          if (typeof payload.previewKey !== 'string' || !/^[a-f0-9]{64}$/.test(payload.previewKey)) throw Error('请重新打开游戏阵容编辑');
          const connected = client && lineupConnection(session, client, player);
          const canSave = () => current() && connected?.() && !session.lineupJob && !readLineupRuntime(session.id).pending
            && !session.stages.view().running && !session.loop.mainline?.inFlight;
          if (session.stageFormationSaving || !canSave()) throw Error('挑战或阵容保存进行中，请稍后编辑游戏阵容');
          session.stageFormationSaving = true;
          try {
            const save = () => withLineupLock(session.id, async () => {
              if (!canSave()) throw Error('账号或挑战状态已变化，请重新编辑');
              const version = session.stageFormationVersion;
              const beforeSend = () => canSave() && version === session.stageFormationVersion;
              const { formation:raw } = await client.request('GetFormationRequest',{module:1},'GetFormationResponse',8000,{beforeSend});
              const fresh = normalizeFormation(raw,{allowEmpty:true});
              if (payload.previewKey !== gamePreviewKey(version,fresh)) throw Error('游戏阵容已变化，请重新编辑');
              const target = normalizeFormation(payload.formation);
              if (formationSignature(target) === formationSignature(fresh)) return { label:'游戏阵容与当前一致' };
              const formation = await validateGameLineupChange(client, loadConfigSafe(), player, fresh, target);
              if (!beforeSend()) throw Error('账号或游戏阵容已变化，请重新编辑');
              try { await saveSharedGameFormation(client, formation, { beforeSend, enabled:canSave }); }
              finally { session.stageFormationVersion++; }
              emit(session, 'info', '已保存主线与试炼通用阵容');
              return { label:'已保存游戏阵容' };
            });
            json(await queueManualAction(session, async () => {
              const result = client.protocolWindow
                ? await client.protocolWindow(save, { ...lineupSaveOptions, whileCurrent:canSave }) : await save();
              if (!result) throw Error('账号或挑战状态已变化，未保存阵容');
              return result;
            }, '保存游戏阵容', {startTimeout:5000}));
          } finally { session.stageFormationSaving = false; }
          return;
        }
        if (route.endsWith('/recover')) {
          needConfirm(payload);
          if (typeof payload.transactionId !== 'string' || !payload.transactionId || !['auto', 'restore', 'keep'].includes(payload.resolution))
            throw new Error('请刷新当前阵容恢复记录');
          if (!current() || session.lineupJob) throw new Error('请连接对应角色，等待当前挑战结束');
          await enqueue(session, async () => {
            if (!current()) throw new Error('角色连接已变化');
            await recoverSessionLineup(session, client, { resolution: payload.resolution,
              expectedTransactionId: payload.transactionId, enabled: current });
          });
          json(lineupPresetsView(session));
          return;
        }
        if (route.endsWith('/delete')) {
          json(saveLineupPreferences(session, payload, (lineups, settings) => {
            if (!lineups.presets.some(preset => preset.id === payload.id)) throw new Error('所选阵容已不存在');
            lineups.presets = lineups.presets.filter(preset => preset.id !== payload.id);
            lineups.trialPresets = lineups.trialPresets.flatMap(row => {
              if (!row.presetIds) return row.presetId === payload.id ? [] : [row];
              const presetIds = row.presetIds.filter(id => id !== payload.id);
              return presetIds.length ? [{...row,presetIds}] : [];
            });
            if (lineups.mainlinePresetId === payload.id) lineups.mainlinePresetId = '';
            if (lineups.mainlinePresetIds) lineups.mainlinePresetIds = lineups.mainlinePresetIds.filter(id => id !== payload.id);
            if (settings.worldBoss.presetId === payload.id) settings.worldBoss.presetId = '';
            settings.worldBoss.presetIds = settings.worldBoss.presetIds.filter(id=>id!==payload.id);
          }));
          return;
        }
        const formation = await enqueue(session, async () => {
          if (route.endsWith('/capture') && payload.target !== undefined) {
            const view=await readGameLineup(payload.target);
            if (!view.formation || view.signature !== payload.signature) throw Error('游戏阵容已变化，请刷新后再另存');
            return view.formation;
          }
          const editor = await readEditor();
          return validateEditorFormation(route.endsWith('/capture') ? editor.formation : payload.formation, editor);
        });
        if (!current()) throw new Error('当前角色已变化，请重新读取阵容');
        json(saveLineupPreferences(session, payload, lineups => {
          const existing = lineups.presets.find(preset => preset.id === payload.id);
          if (payload.id !== undefined && !existing) throw new Error('所选阵容已不存在');
          if (existing) Object.assign(existing, { name: payload.name, formation });
          else lineups.presets.push({ id: randomUUID(), name: payload.name, formation });
        }));
        return;
      }
      if (route === 'GET /api/stages/formation' || route === 'POST /api/stages/formation') {
        const { session } = scoped_(parsed);
        const { client, player, generation } = session;
        const checkAuth = auth.requestCheck();
        const current = () => {
          checkAuth();
          return stageFormationReady(session) && session.client === client && session.player === player && session.generation === generation;
        };
        if (!current()) throw Error('请连接当前账号后查看主线阵容');
        if (req.method === 'GET') {
          json(await enqueue(session, async () => {
            if (!current()) throw Error('账号连接已变化，请重新读取阵容');
            if (session.lineupJob || readLineupRuntime(session.id).pending) throw Error('挑战阵容尚待恢复，请在「我的阵容」处理');
            const version = session.stageFormationVersion;
            const view = await readMainlineFormation(client, loadConfigSafe());
            if (!current()) throw Error('账号连接已变化，请重新读取阵容');
            if (version !== session.stageFormationVersion || readLineupRuntime(session.id).pending) throw Error('游戏阵容已变化，请重新读取');
            return { ...view, version };
          }));
          return;
        }
        const payload = jsonBody();
        needConfirm(payload);
        if (!Number.isSafeInteger(payload.presetId) || payload.presetId < 1 || !/^[a-f0-9]{64}$/.test(payload.previewKey ?? ''))
          throw Error('请选择有效阵型并刷新当前阵容');
        const canSwitch = () => current() && !session.stages.view().running && !session.loop.mainline?.inFlight;
        if (session.stageFormationSaving || !canSwitch()) throw Error('推关或阵型切换进行中，请稍后再试');
        session.stageFormationSaving = true;
        try {
          await enqueue(session, async () => {
            if (!canSwitch()) throw Error('推关或账号连接状态已变化，请稍后再试');
            const view = await sessionLineupExecutor(session, client, '')(
              () => switchMainlineFormation(client, loadConfigSafe(), { ...payload, enabled: canSwitch }), { enabled: canSwitch });
            const version = ++session.stageFormationVersion;
            emit(session, 'info', `主线阵型已切换为${view.presetName}`);
            json({ ...view, version });
          }, '切换主线阵型');
        } finally { session.stageFormationSaving = false; }
        return;
      }
      if (route === 'POST /api/stages/start') {
        const payload = jsonBody();
        needConfirm(payload);
        const { session, account } = scoped_(parsed);
        if (session.paused) throw new Error('账号已暂停，请先恢复托管');
        if (session.stageFormationSaving) throw Error('正在切换主线阵型，请稍后开始推关');
        if (session.loop.mainline?.inFlight) throw new Error('随挂机的主线挑战正在等待战果，请稍后手动推关');
        const lineupIds = manualLineupIds(session, payload);
        const lineupId = lineupIds[0] ?? '';
        const maxFailures = stageFailureLimit(payload.maxFailures);
        if (!session.stages.view().running)
          saveManualStagePreferences(session, { maxFailures, lineupPresetId: lineupId, lineupPresetIds: lineupIds });
        const generation = session.generation;
        session.stages.start({ maxFailures, presetIds: lineupIds }, async () => {
          const client = await ensureConnected(session, account);
          const player = session.player;
          const config = loadConfigSafe();
          let nextCheck = 0;
          return { client, player, config, schedule: work => enqueue(session, work),
            executeBattle: sessionLineupExecutor(session, client),
            enabled: () => !session.paused && session.generation === generation && session.client === client && session.player === player && client.connected,
            async beforeBattle(signal) {
            const enabled = key => key === 'afk' && session.loop.tasks.afk && !session.loop.running && !signal.aborted;
            if (!enabled('afk') || Date.now() < nextCheck) return;
            nextCheck = Date.now() + 60_000;
            await claimRewards(client, protocolFor(client), config, ({ label, ok, error }) =>
              emit(session, ok ? 'info' : 'error', ok ? label : label + '：' + error),
               enabled, time => { nextCheck = time; }, undefined, player, { getSettings:() => session.preferences });
          } };
        }, (error) => emit(session, 'error', `主线推关失败：${error.message}`));
        json(stageView(session));
        return;
      }
      if (route === 'POST /api/stages/stop') {
        needConfirm(jsonBody());
        const { session } = scoped_(parsed);
        session.stages.stop();
        json(stageView(session));
        return;
      }
      // 循环：开启后立刻返回，进度走 /api/loop 与事件流。
      if (route === 'GET /api/loop') {
        const { session } = scoped_(parsed);
        refreshTreasureRewards(session).catch(() => {});
        const client=session.client;
        if(client?.connected && session.player && (!client.freeRecruitTimes || !Number.isSafeInteger(client.freeRecruitTimes.hero) || !Number.isSafeInteger(client.freeRecruitTimes.antique))
          && Date.now()-(client.recruitTimeAttempt||0)>60000){
          client.recruitTimeAttempt=Date.now();
          readJob(session,async()=>{
            if(session.client!==client || !client.connected)return;
            try {const r=await client.request('RecruitInfoRequest',{},'RecruitInfoResponse',8000);
              client.freeRecruitTimes={hero:r.hero?.freeEndTimeSeconds,antique:r.antique?.freeEndTimeSeconds};
            }catch { /* 未取到时间时沿用已有的实际观察，不推算冷却。 */ }
          }).catch(() => {});
        }
        if (parsed.searchParams.get('view') === 'live') {
          json(loopLiveResponse(session,parsed.searchParams.get('since'),parsed.searchParams.get('delta') === '1'));
        } else json(loopView(session));
        return;
      }
      if (route === 'POST /api/loop/start') {
        const payload = jsonBody();
        needConfirm(payload);
        const { account, session } = scoped_(parsed);
        startLoop(session, account, { rounds: payload.rounds, everySeconds: payload.everySeconds });
        json(loopView(session));
        return;
      }
      if (route === 'POST /api/loop/stop') {
        const payload = jsonBody();
        needConfirm(payload);
        const { session } = scoped_(parsed);
        stopLoop(session, '已暂停挂机', { stopManualPirates: false });
        json({ ok: true, running: session.loop.running });
        return;
      }

      if (route === 'POST /api/loop/fishing-reserve') {
        const { session } = scoped_(parsed);
        const { fishingGoldReserve } = jsonBody();
        if (!Number.isSafeInteger(fishingGoldReserve) || fishingGoldReserve < 0) throw new Error('预留金币必须是非负整数');
        if (session.preferences) {
          const next = structuredClone(settingsView(session).settings);
          next.gather.fishingGoldReserve = fishingGoldReserve;
          adoptPreferences(session, saveConsoleSettings(session, next, { revision: session.preferencesRevision }));
        } else saveAutomation(session.id, { fishingGoldReserve });
        session.loop.fishingGoldReserve = fishingGoldReserve;
        emit(session, 'info', '钓具强化将保留 ' + fishingGoldReserve.toLocaleString('zh-CN') + ' 金币');
        json({ fishingGoldReserve });
        return;
      }
      if (route === 'POST /api/loop/control') {
        const payload=jsonBody();needConfirm(payload);const {session}=scoped_(parsed);
        const current=settingsView(session);
        if(payload.revision!==current.revision) throw new SettingsError({revision:'配置已变化，请刷新挂机设置后再操作'});
        const next=setAutomationControl(current.settings,payload.key,payload.enabled);
        adoptPreferences(session,saveConsoleSettings(session,next,{revision:current.revision,catalog:current.catalog}));
        if(session.client) for(const task of automationTasks) rewardSchedule(session.client).clearTask(task.key);
        if (payload.key === 'resources.fieldUpgradeLoop')
          emit(session,'info','资源田更新挂机总开关已' + (payload.enabled ? '开启' : '关闭'),{ taskKey:payload.key });
        else emit(session,'info','挂机设置已保存，下次检查使用新设置');
        json(loopView(session));return;
      }
      if (route === 'POST /api/loop/task') {
        const payload = jsonBody();
        needConfirm(payload);
        const { session } = scoped_(parsed);
        const task = automationTasks.find(item => item.key === payload.key);
        if (!task || typeof payload.enabled !== 'boolean') throw new Error('无效的自动任务设置');
        const tasks = { ...session.loop.tasks, [task.key]: payload.enabled };
        if (session.preferences) {
          const current = settingsView(session);
          const next = applyNativeTask(current.settings, task.key, payload.enabled);
          adoptPreferences(session, saveConsoleSettings(session, next, { revision: current.revision }));
        } else {
          saveAutomation(session.id, { tasks });
          session.loop.tasks = tasks;
        }
        if (session.client && payload.enabled) rewardSchedule(session.client).clearTask(task.key);
        if (!hasEnabledLoopTasks(session)) stopLoop(session, '全部自动项目已暂停', { stopManualPirates: false });
        emit(session, 'info', task.label + (payload.enabled ? nativePreferenceEnabled(session.preferences, task.key) ? '已启用' : '已保存为开启，当前分组总开关仍暂停此动作' : '已暂停'));
        json(loopView(session));
        return;
      }

      json({ error: 'not found' }, 404);
    } catch (error) {
      if (res.destroyed) return;
      if (error.code === 'ACCOUNT_RESOURCE_BUSY' || error.code === 'ACCOUNT_RESOURCE_CANCELLED') {
        json({ error:error.message, code:error.code }, error.status);
        return;
      }
      if (error.code === 'SYSTEM_AUTH') { auth.reject(req, res, error); return; }
      const entry = emit(scoped, 'error', (operationLabels[parsed.pathname] ?? '控制台操作') + '失败：' + error.message, { diagnostic: route });
      const detail = redactText(error.message);
      const message = route === 'POST /api/lineup-game/save' && error.prompt ? describeLogError(detail).message : detail;
      json({ error: message, ...(error.fields ? { fields: redactLog(error.fields) } : {}), log: entry }, 400);
    } finally {
      releaseWrite?.();
      if (manualSlots) for (const release of manualSlots) release();
      if (scoped && scoped.busy === route) scoped.busy = null;
    }
  }

  function saveAutomation(id, change) {
    withFileLock(ACCOUNTS_PATH, () => {
      const store = loadStore();
      const account = store.accounts.find(item => item.id === id);
      if (!account) return;
      account.automation = { ...account.automation, ...change };
      saveStore(store);
    });
    cancelAdWaits(sessions.get(id)?.client);
  }

  function loopPirateActive(session) {
    return session.preferences?.pirateHunt?.autoAdvance === true && session.loop.running && !session.loop.controller?.signal.aborted;
  }

  function pirateAdvanceBusyReason(session) {
    const advance = session.pirateAdvance.view();
    if (advance.running) {
      if (advance.stopping) return '首杀推进正在停止，请等待';
      return advance.source === 'loop' ? '挂机首杀正在推进，请等待结束或在挂机页关闭海盗首杀'
        : '连续首杀正在运行，请等待或先停止推进';
    }
    return '';
  }
  function manualPirateReason(session) {
    return pirateAdvanceBusyReason(session) || (loopPirateActive(session) && !session.loop.pirateAdvanceStarted
      ? '挂机首杀尚待执行，请在挂机页关闭后再手动出征' : '');
  }

  function pirateAdvanceView(session) {
    const advance = session.pirateAdvance.view();
    const autoActive = loopPirateActive(session);
    const autoWaiting = autoActive && !session.loop.pirateAdvanceStarted && !advance.running;
    return { ...advance, autoActive, autoWaiting, manualBlock: pirateAdvanceBusyReason(session),
      ...(autoWaiting ? { autoReason: session.loop.controlStatus?.get('pirateHunt.autoAdvance')?.text ?? '等待挂机检查' } : {}) };
  }

  async function checkLoopPirateAdvance(session, client, config, signal) {
    const { loop } = session;
    if (signal.aborted || !loopPirateActive(session) || session.pirateAdvance.view().running) return;
    const options = session.preferences.pirateHunt;
    const observe = text => {
      loop.controlStatus ??= new Map();
      loop.controlStatus.set('pirateHunt.autoAdvance', { text, state: 'waiting', checkedAt: Math.floor(Date.now() / 1000) });
    };
    const player = session.player, ledger = usageFor(session);
    const refreshDaily = () => dailyAdvanceRound(ledger, loop.advanceRounds, player, 'pirate', null, options.oncePerDay);
    let daily;
    try {
      daily = refreshDaily();
      const day = daily?.day ?? ledger.snapshot().day;
      if (loop.pirateAdvanceDay !== day) {
        if (!loop.pirateAdvanceDay || options.oncePerDay) loop.pirateAdvanceStarted = false;
        loop.pirateAdvanceDay = day;
      }
    } catch (error) { observe(error.message); return; }
    if (loop.pirateAdvanceStarted) return;
    if (daily?.reason) {
      loop.pirateAdvanceStarted = true;
      observe(daily.reason);
      return;
    }
    if (!worldTimeWindow(clock(client), options).open) {
      observe('等待进入首杀执行时段');
      return;
    }
    loop.pirateAdvanceStarted = true;
    const generation = session.generation, controller = loop.controller;
    let firstCheck = true, lastReason = '';
    await new Promise(resolve => {
      session.pirateAdvance.start(options, async () => ({
        client, player, config, ledger, daily, refreshDaily, getSettings: () => session.preferences,
        enabled: () => !signal.aborted && loopPirateActive(session) && !session.paused && session.generation === generation
          && session.client === client && session.player === player && client.connected,
        prepareDispatch: () => refreshFleetReservations(session, session.preferences),
        schedule(work) {
          // 首次检查已在本轮挂机队列中。后续战果检查再经账号队列排队。
          if (!firstCheck) return enqueue(session, work);
          firstCheck = false;
          return work();
        },
      }), state => {
        resolve();
        if (loop.controller !== controller || state.reason === lastReason) return;
        lastReason = state.reason;
        observe(state.reason);
        emit(session, 'info', '挂机首杀 · ' + state.reason + '（已首杀' + state.wins + '级，本次汽油' + state.spent + '）',
          { taskKey: 'pirateHunt.autoAdvance' });
      }, 'loop');
    });
  }

  function stopLoop(session, reason, { persist = true, stopManualPirates = true } = {}) {
    session.reconnect?.cancel();
    saveKickRecovery(session, null);
    cancelAdWaits(session.client);
    if (stopManualPirates || session.pirateAdvance?.view().source === 'loop') session.pirateAdvance?.stop(reason);
    const loop = session.loop;
    if (!loop.running || loop.controller.signal.aborted) return;
    if (persist && !session.paused) saveAutomation(session.id, { enabled: false });
    loop.controller.abort();
    loop.attemptController?.abort();
    stopScheduledMutual(session, reason);
    if (loop.connectionFailure && session.connecting) session.client?.stop();
    emit(session, 'info', reason);
  }

  function canResumeLoop(account) {
    const saved = account.automation;
    return saved?.enabled === true && (saved.rounds ?? 0) === 0;
  }

  function hasEnabledLoopTasks(session) {
    const settings = session.preferences;
    const temporaryCityWar = session.cityWarAssignment && !cityWarAssignmentExpired(session.cityWarAssignment, session.player, session.client);
    return Object.values(session.loop.tasks).some(Boolean) || hasExtraWork(settings) || hasScheduledShopSweep(settings)
      || settings?.heroTickets?.enabled || settings?.radar?.enabled ||
      resourceFieldUpgradeEnabled(settings) ||
      settings?.worldBoss?.enabled || treasureAutomationEnabled(settings) || cityWarEnabled(settings) || temporaryCityWar ||
      forgeEnabled(settings) || antiqueEnabled(settings);
  }

  function assertLoopTasksEnabled(session) {
    if (session.settingsCompatibilityError) syncSavedSettings(session);
    if (session.settingsRecovery) throw Error(session.settingsRecovery.message);
    if (!hasEnabledLoopTasks(session)) throw new Error('请至少启用一个自动项目，可在「挂机」中设置');
  }

  function saveKickRecovery(session, recovery) {
    if (!recovery && !session.loginRecovery) return;
    try {
      saveAutomation(session.id, { loginRecovery: recovery });
      session.loginRecovery = recovery;
    } catch (error) { emit(session, 'warn', '保存顶号重试进度失败：' + error.message); }
  }

  function startLoop(session, account, request) {
    const owner = assertRunnableAccount(account.id, auth.activePrincipal());
    if (session.paused) throw new Error('账号已暂停，请先恢复托管');
    const loop = session.loop;
    if (loop.running) throw new Error('这个账号的挂机已在运行');
    const saved = syncSavedSettings(session);
    const rounds = request?.rounds ?? 0;
    const everySeconds = request?.everySeconds ?? loop.everyMs / 1000;
    if (!Number.isSafeInteger(rounds) || rounds < 0 || rounds > 100000) throw new Error('轮数需要为 0–100000 的整数');
    if (!Number.isSafeInteger(everySeconds) || everySeconds < 1 || everySeconds > 86400) throw new Error('间隔秒数需要为 1–86400 的整数');
    assertLoopTasksEnabled(session);
    const { automation = {} } = account;
    if (request) {
      const nextRun = { enabled: rounds === 0, rounds, everySeconds };
      const changed = Object.keys(nextRun).some(key => automation[key] !== nextRun[key]);
      if (changed) saveAutomation(account.id, nextRun);
      if (saved.revision && (saved.settings.loop.rounds !== rounds || saved.settings.loop.everySeconds !== everySeconds)) {
        saved.settings.loop.rounds = rounds;
        saved.settings.loop.everySeconds = everySeconds;
        try {
          adoptPreferences(session, saveAutomationSettings(account.id, saved.settings, { revision: saved.revision }));
        } catch (error) {
          // 写入运行标记后，详细设置若保存失败，恢复旧标记再返回错误。
          if (changed) {
            const store = loadStore();
            const previous = store.accounts.find(item => item.id === account.id);
            if (previous) {
              if (account.automation) previous.automation = account.automation;
              else delete previous.automation;
              saveStore(store);
            }
          }
          throw error;
        }
      }
    }
    const pendingRecovery = session.loginBlocked && !request ? session.loginRecovery : null;
    session.reconnect?.cancel({ preserve: !!pendingRecovery });
    if (request) saveKickRecovery(session, null);
    const connectionFailure = session.loginBlocked && !request ? { kind: 'kicked', reason: '账号在别处登录', recovery: pendingRecovery } : null;
    Object.assign(loop, { running: true, owner, rounds, completed: 0, everyMs: everySeconds * 1000,
      history: [], error: null, connectionFailure, controller: new AbortController(), mainline: createMainlineRun(),
      advanceRounds: new Map(), pirateAdvanceStarted: false, pirateAdvanceDay: null });
    loop.controlStatus?.delete('mainlineAuto.enabled');
    loop.controlStatus?.delete('pirateHunt.autoAdvance');
    const { signal } = loop.controller;
    emit(session, 'info', `自动挂机开始，每 ${everySeconds} 秒检查一次`);
    loop.job = withResourceSource('automation', async () => {
      try {
        let client;
        let allowLoginAfterKick = Boolean(request);
        while (!signal.aborted && (rounds===0 || loop.completed<rounds)) {
          assertRunnableAccount(account.id, owner);
          const activeAccount = loadStore().accounts.find(row=>row.id===account.id);
          if(!activeAccount)throw Error('账号已移除');
          if (!loop.connectionFailure) {
            try { client = await ensureConnected(session, activeAccount, { allowLoginAfterKick }); }
            catch (error) {
              if (signal.aborted) break;
              if (rounds !== 0 || !session.preferences?.reconnect?.enabled || error.recoverable !== true) throw error;
              loop.connectionFailure = { kind: 'network', reason: error.message };
            }
            allowLoginAfterKick = false;
          }
          if(signal.aborted)break;
          if(loop.connectionFailure){
            const failure=loop.connectionFailure;
            if(!await reconnectFor(session).schedule(failure.kind, failure.recovery)){
              if(signal.aborted)break;
              throw Error('连接未恢复：'+failure.reason);
            }
            if(signal.aborted)break;
            client=session.client;
            loop.connectionFailure=null;
          }
          const attemptController=loop.attemptController=new AbortController();
          const attemptSignal=AbortSignal.any([signal,attemptController.signal]);
          const completedBefore=loop.completed;
          const { appId, channelId, originVersion } = activeAccount.login?.eworldClientInfo ?? {};
          let activeLoopJob = null;
          try {
            await runLoop(client, protocolFor(client), {
              config: loadConfigSafe(),
              refreshConfig: loadConfigSafe,
              player: session.player,
              adChannel: { clientInfo: { appId, channelId, originVersion }, language: activeAccount.login?.language },
              rounds:rounds===0?0:rounds-completedBefore, everyMs: loop.everyMs, allowMutate: true, stop: attemptSignal,
              schedule: work => {
                const job = enqueue(session, async () => {
                  activeLoopJob = job;
                  try {
                    const saved = syncSavedSettings(session);
                    if (saved.recovery) throw Error(saved.recovery.message);
                    return await work();
                  } finally { activeLoopJob = null; }
                });
                return job;
              },
              shouldYieldQueue: () => !!activeLoopJob && session.queueTail !== activeLoopJob,
              scheduleObservation:work => resourcesFor(owner).job(session.id, work, {independent:true}),
              manualCheckpoint: () => session.manualPriorityQueue?.checkpoint(),
              isEnabled: key => loop.tasks[key] === true,
              getFishingGoldReserve: () => loop.fishingGoldReserve,
              getSettings: () => currentPreferences(session),
              onFishBookComplete: () => {
                const saved = syncSavedSettings(session);
                if (!saved.settings.gather.fishBook || session.client !== client) return;
                saved.settings.gather.fishBook = false;
                adoptPreferences(session, saveAutomationSettings(session.id, saved.settings, { revision: saved.revision }));
                emit(session, 'info', '大鱼图鉴已集齐，已关闭满仓开拓');
              },
              usageLedger: usageFor(session),
              guildMutualBusy:()=>session.mutualAid.view().running,
              startGuildMutualPassive:(options, context) => startPassiveMutual(session, options, context),
              heroRaidBusy:id=>session.heroRaids.get(id)?.view().running??false,
              trialBusy:id=>session.trials.get(id)?.view().running??false,
              mainlineState: loop.mainline,
              advanceRounds: loop.advanceRounds,
              mainlineBusy: () => session.stages.view().running,
              executeBattle: sessionLineupExecutor(session, client),
              checkPirateAdvance: config => checkLoopPirateAdvance(session, client, config, attemptSignal),
              roundOffset: completedBefore,
              getEveryMs: () => loop.everyMs,
              onMaintenance:view=>{loop.fleetMaintenance=view;},
              onWorldUpdated: () => {
                if (session.client === client && !attemptSignal.aborted) notifyWorldUpdated(session);
              },
              onRound(summary) {
                summary = { ...summary, round: completedBefore + summary.round };
                if (summary.world.factories?.length) {
                  try {
                    fs.writeFileSync(factoryReportFile(session.id), JSON.stringify({ time: new Date().toLocaleString('zh-CN'), lines: summary.world.factories }));
                  } catch (error) { emit(session, 'warn', '保存工厂核对记录失败：' + error.message); }
                }
                loop.completed = summary.round;
                loop.history.push(summary);
                if (loop.history.length > 50) loop.history.shift();
                const journalResults = [...summary.tasks.results, ...summary.dailies.results, ...summary.world.results].filter(shouldJournalStep);
                if (journalResults.length) {
                  const visible = journalResults.map(entry => {
                    if (['pending', 'unknown'].includes(entry.status)) return { ...entry, skipped: false, ok: false };
                    if (entry.status === 'sent') return { ...entry, skipped: false, ok: true, sent: true };
                    if (entry.skipped && entry.status === 'confirmed') return { ...entry, skipped: false, ok: true };
                    return entry;
                  });
                  emit(session, 'info', formatLoopRound(summary, visible), summary.world.population ? { worldUpdated: true } : undefined);
                } else if (summary.world.population) {
                  // 无动作轮仍通知页面更新世界状态，通知不占日志条目。
                  notifyWorldUpdated(session);
                }
              },
              onStep(entry) {
                entry = { ...entry, round: completedBefore + entry.round };
                if (entry.taskKey === 'guildMutual.enabled' && entry.published) session.mutualCounter = null;
                const statusKey = (entry.step?.request === 'SetFactoryAutoProduceRequest' ? 'nativeProduce' : null) || entry.taskKey
                  || (['万吨巨轮', '城战接续', '装备锻造', '联盟情报'].includes(entry.category) ? entry.category : null)
                  || (entry.step?.kind ? worldTaskKey(entry.step.kind) : null) || entry.category || entry.title || entry.label;
                loop.controlStatus ??= new Map();
                const previous = loop.controlStatus.get(statusKey);
                const text = entry.reason || entry.error || entry.note || (entry.ok ? '最近执行成功' : '等待检查');
                const pending = ['pending', 'unknown'].includes(entry.status);
                const warning = entry.warning === true;
                loop.controlStatus.set(statusKey, { text, state: pending ? 'pending' : entry.skipped ? 'waiting' : entry.ok ? 'ok' : 'error',
                  checkedAt: Math.floor(Date.now() / 1000) });
                const meta = { taskKey: statusKey, feature: entry.category, request: entry.step?.request ?? entry.request, way: entry.way,
                  ...(entry.worldUpdated ? { worldUpdated: true } : {}) };
                if (previous?.state === 'error' && (entry.ok || entry.skipped) && !entry.unavailable && !pending && !warning) {
                  emit(session, 'info', (entry.title || entry.label || entry.step?.label || '任务') + '已恢复', meta);
                }
                if (!shouldJournalStep(entry) || (warning && previous?.state === 'waiting' && previous.text === text) ||
                    (entry.inProgress && previous?.state === 'pending' && previous.text === text)) return;
                const production = entry.ok && !entry.skipped && entry.step?.request === 'StartFactoryProduceRequest';
                const batch = production ? JSON.stringify([entry.round, entry.step.body.buildingId, entry.step.body.productId]) : undefined;
                const level = entry.inProgress ? 'info' : pending || warning ? 'warn' : entry.ok === false && !entry.skipped ? 'error' : 'info';
                const visible = entry.status === 'confirmed' && entry.skipped ? { ...entry, skipped: false, ok: true } : entry;
                emit(session, level, formatLoopStep(visible), batch ? { ...meta, batch, factory: entry.step.displayFactory, product: entry.step.displayProduct } : meta);
              },
            });
          } catch(error) {
            if(!signal.aborted&&!loop.connectionFailure)throw error;
          } finally {
            if (session.pirateAdvance.view().source === 'loop')
              session.pirateAdvance.stop(loop.connectionFailure ? '连接中断，已停止本次挂机首杀' : '本次挂机结束');
            loop.attemptController = null;
          }
          if(!loop.connectionFailure||signal.aborted)break;
        }
      } catch (error) {
        if (!signal.aborted) {
          loop.error = error.message;
          saveAutomation(account.id, { enabled: false });
          emit(session, 'error', `自动挂机中止：${error.message}`);
        }
      } finally {
        loop.running = false;
        loop.controller = null;
        loop.attemptController = null;
        loop.connectionFailure = null;
        session.reconnect?.cancel({ preserve: closing });
        if (session.preferences) {
          loop.rounds = session.preferences.loop.rounds;
          loop.everyMs = session.preferences.loop.everySeconds * 1000;
        }
        loop.job = null;
        emit(session, 'info', '自动挂机结束');
      }
    });
  }

  function savedMutualOptions(session, config) {
    return configuredSingleGuildMutual(config, session.player, syncSavedSettings(session).settings.guildMutualOnce);
  }

  function automaticMutualView(session, ledger = usageFor(session)) {
    const result = guildMutualAutomaticStatus(ledger, session.player, session.client, session.preferences);
    if (!result?.running) return result;
    const running = result.trigger === 'active' ? session.loop.running : session.mutualAid.view().source === 'passive' && session.mutualAid.view().running;
    return running ? result : {...result, running:false, reason:'本次常驻单一互助已中断'};
  }

  function guildMutualTaskBusy(session) {
    return session.mutualAid.view().running || automaticMutualView(session)?.running === true;
  }

  function stopScheduledMutual(session, reason) {
    if (session.mutualAid.view().source === 'passive') session.mutualAid.stop(reason);
    try { stopActiveGuildMutual(usageFor(session), session.player, session.client, reason); }
    catch (error) { emit(session, 'warn', '无法保存定时互助停止状态：' + error.message); }
  }

  function guildMutualTaskReporter(session, label) {
    let published = 0;
    return state => {
      if (published !== state.published) session.mutualCounter = null;
      published = state.published;
      emit(session, state.failed || state.pending || state.resultError ? 'warn' : 'info',
        state.resultError || label + ' · ' + state.reason + '（本次发起' + state.published + '条，已确认赠送' + state.sent + '次，领取' + state.received + '份）');
    };
  }

  function startPassiveMutual(session, options, context) {
    const generation = session.generation;
    session.mutualAid.start(options, async () => ({...context,
      enabled:() => !session.paused && session.generation === generation && session.client === context.client &&
        session.player === context.player && context.enabled(),
      schedule:work => enqueue(session, () => {
        if (syncSavedSettings(session).recovery) throw Error('配置待恢复，停止被动互助');
        return work();
      }),
    }), guildMutualTaskReporter(session, '被动联盟互助'), {
      source:'passive',
      onFinish:state => context.singleRun.finish(state.reason, state.pending ? 'pending' : state.timedOut ? 'timeout' : state.stopped || state.failed ? 'stopped' : 'done'),
    });
  }

  function currentGuildMutualCounter(session, maxAge) {
    const sample = session.mutualCounter, client = session.client;
    if (sample && !session.paused && client?.connected && sample.client === client && sample.epoch === client.connectionEpoch &&
      sample.player === session.player && sample.day === beijingDay(Date.now() + (client.serverClockOffsetMs ?? 0)) &&
      Date.now() - sample.checkedAt < maxAge) return sample;
    return null;
  }

  async function syncGuildMutualCounter(session, account, force) {
    if (!session.client?.connected || !session.player || session.paused || (!force && currentGuildMutualCounter(session, 12000))) return;
    await progressionJob(session, account, 'guild-mutual-counter', null, async (client, enabled) => {
      const player = session.player, epoch = client.connectionEpoch;
      const clockDay = () => beijingDay(Date.now() + (client.serverClockOffsetMs ?? 0));
      const day = clockDay();
      const counter = await readGuildAidCounter(client, loadConfigSafe());
      if (enabled() && session.player === player && client.connectionEpoch === epoch && day === clockDay()) {
        session.mutualCounter = {client, epoch, player, day, checkedAt:Date.now(), counter};
      }
    }, {read:true, connectedOnly:true});
  }

  function mutualView(session, account) {
    const player = session.player ?? {playerId:account?.roleId, worldId:account?.lastSeen?.worldId ?? account?.login?.worldId};
    const { totals:{day, gifted, received, pending, dailyUsed}, automatic } = usageFor(session).withReadView(ledger => ({
      totals:guildMutualTotals(ledger, player), automatic:automaticMutualView(session, ledger),
    }));
    const counter = currentGuildMutualCounter(session, 20000);
    const task = session.mutualAid.view();
    let lastResult = null, resultError = task.resultError;
    if (!task.running) {
      try { lastResult = readGuildMutualResult(session.id, player); }
      catch (error) { resultError = '读取上次互助结果失败：' + error.message; }
    }
    let configured;
    try {
      const config = loadConfigSafe();
      const { target, mode, memberIds, askEnabled, askTarget, askItemId, giftCount, claimCount } = savedMutualOptions(session, config);
      configured = { target, mode, memberCount:memberIds.length, askEnabled, askTarget, askItemId, giftCount, claimCount,
        askMaterial:askItemId ? displayMaterial(config, askItemId) : '' };
    } catch (error) { configured = { reason:error.message }; }
    return { ...task, day, dailyUsed, pendingGifts:pending.gifts, configured, pendingOperations:pending, lastResult, resultError,
      automatic,
      daily:{day, gifted, received, askUsed:counter?.counter.askUsed ?? null, askLimit:counter?.counter.askLimit ?? null,
        askReason:counter?.counter.askReason ?? '', askCheckedAt:counter?.checkedAt ?? null} };
  }

  // 活动统计与自动参与的真实回包也会刷新此连接的当日领奖数。
  const treasureRewards = new WeakMap();
  const rewardClock = client => Date.now() + (client.serverClockOffsetMs || 0);
  function recordTreasureRewards(client, stats) {
    const limit = loadConfigSafe()?.tables?.TreasureLootParamCfg?.data?.find(row => row.paramName === '每日宝藏奖励次数')?.paramValue;
    const total = stats?.todayRewardTimes;
    const at = rewardClock(client);
    const text = Number.isSafeInteger(total) && total >= 0 && Number.isSafeInteger(limit) && limit > 0
      ? '今日奖励 ' + total + '/' + limit : '今日奖励未同步';
    treasureRewards.set(client, { at, day: beijingDay(at), text });
  }
  async function refreshTreasureRewards(session) {
    const client = session.client;
    if (!client?.connected || !session.player) return;
    const at = rewardClock(client);
    const cached = treasureRewards.get(client);
    if (cached?.day === beijingDay(at) && at >= cached.at && at - cached.at < 60000) return;
    const level = loadConfigSafe()?.tables?.ModuleOpenCfg?.data?.find(row => row.moduleId === '世界宝藏')?.playerLevel;
    if (!Number.isSafeInteger(level) || !(session.player.level >= level)) return;
    treasureRewards.set(client, { at, day: beijingDay(at), text: '今日奖励未同步' });
    try {
      await readJob(session, async () => {
        if (session.client !== client || !client.connected) return;
        const stats = await client.request('TreasureLootStatsRequest', {}, 'TreasureLootStatsResponse', 8000);
        recordTreasureRewards(client, stats);
      });
    } catch { /* 保留未同步状态，下一分钟重试。 */ }
  }
  function sessionMerchantWindow(session, config, now) {
    const level = config?.tables?.ModuleOpenCfg?.data?.find(row => row.moduleId === '海商王')?.playerLevel;
    const unlocked = Number.isSafeInteger(level) && Number.isSafeInteger(session.player?.level) ? session.player.level >= level : null;
    return merchantActivityWindow(session.client?.connected && !session.paused ? session.client : {},now,unlocked);
  }

  function merchantOverviewSummary(window, now) {
    const overview=merchantOverview(window,null,null,now,false);
    return { active:overview.active, period:window.event?.period??null, startTime:window.event?.startTime??null,
      endTime:window.event?.endTime??null, text:overview.progress??overview.observation?.text??'' };
  }

  function loopLiveResponse(session, since, delta) {
    const { client, player, loop } = session, now = performance.now();
    const context = [client,player,client?.connectionEpoch,client?.connected,session.generation,
      session.preferencesRevision,session.paused,session.loginBlocked,loop.running,loop.completed,
      loop.controller?.signal.aborted,loop.error,logId];
    const previous = session.loopLiveView;
    const current = previous && now - previous.at < 1000
      && context.every((value,index)=>value===previous.context[index]);
    if (current && since === previous.revision) return {revision:previous.revision,unchanged:true};
    const state = current ? previous.state : loopView(session,{includeHistory:false});
    const response = liveViewResponse(session,'loop',state,since,{
      delta, rows:{ controls:'key', tasks:'key' },
    });
    if (!current) {
      const snapshot = readLiveViewSnapshot(session,'loop',response.revision) ?? JSON.parse(JSON.stringify(state));
      session.loopLiveView = { at:now,context,state:snapshot,revision:response.revision };
    }
    return response;
  }

  function loopView(session, { includeHistory = true } = {}) {
    const loop = session.loop;
    const client = session.client, connected = !!client?.connected;
    const now = connected ? rewardClock(client) : Date.now();
    const nowSeconds = Math.floor(now / 1000);
    const rewards = client ? rewardSchedule(client) : null;
    const displayUsage = usageFor(session).todayCounters();
    const observedReward = connected ? treasureRewards.get(client) : null;
    const treasureReward = observedReward && observedReward.day === displayUsage.day ? observedReward.text : '今日奖励未同步';
    const config = connected ? loadConfigSafe() : null;
    const sameDayAd = connected && client.adRecruitToday?.day === displayUsage.day ? client.adRecruitToday.adv : null;
    const adRecruit = adRecruitCounts(Array.isArray(sameDayAd) ? sameDayAd : null, config);
    const merchantWindow = sessionMerchantWindow(session,config,nowSeconds);
    const { settings } = effectiveConsoleSettings(session);
    const controls = automationControlView(settings);
    const closedActivityControls = new Set();
    if (connected) {
      const unlocked = module => {
        const level = config?.tables?.ModuleOpenCfg?.data?.find(row=>row.moduleId===module)?.playerLevel;
        return Number.isSafeInteger(level)&&Number.isSafeInteger(session.player?.level) ? session.player.level>=level : null;
      };
      const directory = buildActivityDirectory(client,{
        now:nowSeconds, snapshotDay:client.festivalPushDay??null,
        rankUnlocked:unlocked('冲榜活动'), beautyUnlocked:unlocked('海上风采大赛'), bossUnlocked:unlocked('尾刀BOSS'),
      });
      const cached = session.activityStatistics;
      if (cached?.client===client&&cached.player===session.player&&Date.now()-cached.at<60000) {
        for (const id of ['ultra','limited-boss']) {
          const entry = cached.value?.directory?.[id];
          if (entry&&directory[id].status==='待同步') directory[id] = entry;
        }
      }
      for (const control of controls) {
        if (limitedActivityControlClosed(client,control.taskKey||control.key,nowSeconds,directory)) closedActivityControls.add(control.key);
      }
    }
    return {
      runVersion: RUN_VERSION,
      merchantOverview:merchantOverviewSummary(merchantWindow,nowSeconds),
      fleetMaintenance:{...(loop.fleetMaintenance??{rows:[],reason:'等待首次检查'}),enabled:loop.running&&connected&&fleetMaintenanceEnabled(settings,nowSeconds)},
      singleTasks: {pirate:session.pirateAdvance.view(), stages:session.stages?.view?.(), mutual:session.mutualAid?.view?.()},
      pirateAdvance: pirateAdvanceView(session),
      closedActivityControls:[...closedActivityControls],
      controls: controls.filter(control=>!closedActivityControls.has(control.key)).map(control=>{
        const aliases={'factory.produce':'startProduce','factory.cooperateNative':'nativeProduce','factory.gain':'collect','factory.speedUp':'speedUp','building.build':'build','building.upgrade':'upgrade','building.finish':'finishUpgrade','resident.enabled':'finishOrder','resident.reroll':'denyOrder','farm.enabled':'farm','radar.enabled':'联盟情报','treasure.enabled':'万吨巨轮','cityWar.enabled':'城战接续','forge.enabled':'装备锻造','antique.enabled':'藏品养成','dailies.claimTasks':'dailyRewards','dailies.claimDailyChest':'chests','dailies.claimWeeklyChest':'chests','dailies.claimGift':'gift','resident.rewards':'orderDaily','trials.paid':'trialPaidSweep','trials.ads':'trialAdSweep'};
        const key=control.taskKey||aliases[control.key]||({'worldBoss.enabled':'worldBoss','gather.fishing':'autoFish','gather.upgradeFishing':'fishEnhance','gather.diving':'autoDive','gather.salvage':'autoSalvage','gather.upgradeDiving':'diveEnhance','gather.upgradeSalvage':'salvageEnhance','gather.floaters':'floaters','gather.antiqueFloaters':'antiqueFloaters','cargo.enabled':'cargo','building.collect':'collect','building.supply':'buildSupply','building.speedUp':'speedUp','gold.enabled':'paidGold'})[control.key]||control.key;
        const recorded=loop.controlStatus?.get(key),observed=rewards?.status(key);
        let state=(observed?.checkedAt??0)>(recorded?.checkedAt??0)?observed:recorded||observed;
        if (key === 'orderDaily' && observed) state = observed;
        if(state?.checkedAt && beijingDay(state.checkedAt*1000)!==displayUsage.day)state=null;
        const merchant = key === 'merchantTrade' || key === 'merchantRewards'
          ? merchantOverview(merchantWindow, client?.merchantShip, state, nowSeconds, key === 'merchantTrade')
          : null;
        if (merchant) state = merchant.observation;
        state??={text:control.group==='总控制'?'控制项，不单独执行':control.key.endsWith('.enabled')&&['building','factory','gather','heroes','pet'].includes(control.key.split('.')[0])?'分组控制，具体动作状态见下方子项':'本次连接尚无检查结果',state:'unseen',checkedAt:null};
        if(control.key==='events.enabled'&&session.client){const events=watchBasePushes(session.client);state={text:events.choiceObserved?'已同步 '+events.choices.size+' 条事件（等待匹配可处理选项）':'未同步：本次连接尚未收到随机事件状态',state:events.choiceObserved?'waiting':'pending'};}
        const display = runtimeProgress(control,state,displayUsage,{running:loop.running,connected,treasureReward,freeTimes:client?.freeRecruitTimes,adRecruit,now});
        if (merchant?.progress) display.progress = merchant.progress;
        const canCheck = loop.running && connected && control.enabled && !control.blockedBy.length && merchant?.active !== false;
        const scanKey = key === 'cityWar.defenceEnabled' ? '城战接续' : key;
        const scan = canCheck ? fleetScanView(client, scanKey) : null;
        const nextCheck = canCheck ? scan?.nextCheck ?? rewards?.nextCheck(key) ?? null : null;
        if (scan) {
          const clock = seconds => new Date(seconds * 1000).toLocaleTimeString('zh-CN', { timeZone:'Asia/Shanghai', hour12:false });
          const timings = [scan.checkedAt ? '扫描 ' + clock(scan.checkedAt) : '待首次扫描',
            scan.checking ? '正在复查' : scan.due ? '等待派遣复核' : nextCheck ? '下次 ' + clock(nextCheck) : null];
          scan.timing = timings.filter(Boolean).join(' · ');
          display.progress = [display.progress === '—' ? null : display.progress, scan.timing].filter(Boolean).join(' · ');
        }
        return { ...control, observation: state, ...display, nextCheck, ...(scan ? { scan } : {}), stale: !loop.running || !connected };
      }),
      running: loop.running,
      recovery: session.reconnect?.view() ?? null,
      stopping: !!loop.controller?.signal.aborted,
      tasks: automationTasks.map(({ key, label, group }) => ({
        key, label, group, enabled: loop.tasks[key], blockedBySettings: loop.tasks[key] && !nativePreferenceEnabled(session.preferences, key),
        nextCheck: loop.tasks[key] && nativePreferenceEnabled(session.preferences, key) ? rewards?.nextCheck(key) : null,
      })),
      fishingGoldReserve: loop.fishingGoldReserve,
      settingsRevision: session.preferencesRevision,
      rounds: loop.rounds,
      completed: loop.completed,
      everyMs: loop.everyMs,
      ...(includeHistory ? { history:loop.history.map(summary => ({ ...summary,text:formatLoopRound(summary) })) } : {}),
      error: loop.error,
    };
  }

  const server = http.createServer((req, res) => {
    res.on('error', () => { streams.delete(res); res.destroy(); });
    req.on('error', () => res.destroy());
    void receive(req, res).catch(error => auth.reject(req, res, error));
  });
  async function receive(req, res) {
    if (await auth.intercept(req, res)) return;
    const parsed = new URL(req.url, 'http://localhost');
    const accountImport = req.method === 'POST' && parsed.pathname === '/api/accounts/import';
    const packageUpload = req.method === 'POST' && parsed.pathname === '/api/resources/wxapkg';
    if (packageUpload) {
      const {user:{id:owner}} = auth.authorize(req, { admin:true });
      const selector = parsed.searchParams.get('account');
      if (selector) ownedAccount(loadStore(), selector, owner);
      if (!/^multipart\/form-data;/i.test(req.headers['content-type'] ?? ''))
        throw new AuthError('请选择微信主包和协议分包上传', 400);
      if (Number(req.headers['content-length']) > WECHAT_UPLOAD_LIMIT)
        throw new AuthError('微信包上传超过大小限制', 413);
    } else req.setEncoding('utf8');
    let body = packageUpload ? [] : '';
    let length = 0;
    req.on('data', (chunk) => {
      if (accountImport || packageUpload) {
        if (body === null) return;
        length += Buffer.byteLength(chunk);
        if (length > (packageUpload ? WECHAT_UPLOAD_LIMIT : ACCOUNT_BACKUP_MAX_BYTES)) { body = null; return; }
      }
      if (packageUpload) body.push(chunk);
      else body += chunk;
    });
    req.on('end', async () => {
      const complete = packageUpload && body !== null ? Buffer.concat(body, length) : body;
      const source = consoleRequestSource(req.method, parsed.pathname, req.headers[MANUAL_REFRESH_HEADER]);
      try {
        await auth.run(req,res,async()=>{
          const owner=currentOwner();
          if (handoffOwner===owner && parsed.pathname.startsWith('/api/')) throw new AuthError('游戏账号正在交接，请稍后刷新',409);
          const job=withResourceSource(source,()=>handle(req,res,complete,parsed));
          let requests=ownerRequests.get(owner);
          if (!requests) ownerRequests.set(owner,requests=new Set());
          requests.add(job);
          try {return await job;}
          finally {requests.delete(job);if (!requests.size) ownerRequests.delete(owner);}
        });
      } catch(error) {auth.reject(req,res,error);}
    });
  }

  return {
    server,
    async listen() {
      if (!sceneLedgers) {
        tenantLease = tenantLayout(DATA_DIR) ? claimTenantStorage(DATA_DIR) : null;
        try {
          sceneLedgers = startSceneLedgers(DATA_DIR,message=>emit(null,'warn','核验流水同步：'+message));
        } catch (error) {
          tenantLease?.release();
          tenantLease = null;
          throw error;
        }
      }
      const pending=ownership.pendingDisposition();
      if (pending) {
        try {await runUserDisposition(pending);}
        catch (error) {emit(null,'warn',error.message,undefined,pending.source);}
      }
      return new Promise((resolve) => {
        server.listen(port, host, () => {
          const address=`http://${host}:${server.address().port}`;
          emit(null, 'info', `控制台已启动 ${address}`);
          resourceUpdates.start();
          giftLibrary.start();
          giftAutomation.start();
          guildRosterTimer = setInterval(() => {
            for (const session of sessions.values()) void cachedGuildRoster(session, { background:true }).catch(() => {});
          }, 60_000).unref();
          if (captureRecovery.inspect().pending) emit(null, 'warn', '检测到上次采集残留，请在账号页由发起用户或管理员恢复');
          for (const account of loadStore().accounts) {
            if (!canResumeLoop(account) || account.automation.paused) continue;
            try {
              assertRunnableAccount(account.id);
              const session = sessionFor(account.id);
              if (session.loginBlocked && !(session.preferences?.reconnect?.enabled && session.preferences.reconnect.reclaimAfterKick)) continue;
              startLoop(session, account);
            } catch (error) { emit(sessions.get(account.id) ?? null, 'error', `无法恢复挂机：${error.message}`); }
          }
          resolve(address);
        });
      });
    },
    close: () => {
      closing = true;
      cancelWaiting();
      clearInterval(guildRosterTimer);
      clearTimeout(logSummaryTimer);
      pendingLogSummaries.clear();
      const resourceClosing = resourceUpdates.close();
      const artClosing = artJob?.promise;
      artJob?.controller.abort();
      const giftClosing = Promise.allSettled([giftLibrary.close(), giftAutomation.close()]);
      const scanClosing = Promise.allSettled(Object.values(scanChannels).flatMap(channel => {
        const waiting = [...channel.sessions.values()].map(flow => {
          flow.verificationStream?.abort();
          clearScanPage(flow);
          clearScanRoles(flow);
          flow.release?.();
          return flow.login.close();
        });
        channel.sessions.clear();
        return waiting;
      }));
      auth.close();
      dailyResources.close();
      for (const stream of streams) stream.destroy();
      streams.clear();
      const disconnected = [];
      for (const session of sessions.values()) {
        clearTimeout(session.cityWarAssignmentTimer);
        ++session.generation;
        session.reconnect?.cancel({ preserve: true });
        session.loop.controller?.abort();
        session.pirateAdvance.stop('控制台已关闭'); session.stages.stop('控制台已关闭'); session.mutualAid.stop('控制台已关闭'); for (const task of session.trials.values()) task.stop('控制台已关闭');
        for (const task of session.heroRaids.values()) task.stop('控制台已关闭');
        session.worldClient?.stop();
        const client = session.client;
        const restoring = pendingLineupJob(session);
        if (restoring) disconnected.push(restoring.then(() => client?.stop(), () => client?.stop()));
        else client?.stop();
      }
      return new Promise((resolve) => {
        server.close(() => {
          const settling = [...sessions.values()].flatMap(session=>[session.queueTail,session.loop.job]);
          Promise.allSettled([traceLog.close(), scanClosing, resourceClosing, artClosing, giftClosing, handoffJob, ...disconnected,...settling])
            .then(()=>sceneLedgers?.close()).finally(()=>tenantLease?.release())
            .then(resolve, error=>{ emit(null,'warn','核验账本关闭：'+error.message); resolve(); });
        });
        server.closeAllConnections();
      });
    },
    emit,
    sessions,
    captureState,
  };
}

export function findAppBrowser(env = process.env, platform = process.platform) {
  if (platform === 'linux') return findLinuxBrowser(env);
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
  for (const app of [['Microsoft','Edge','Application','msedge.exe'], ['Google','Chrome','Application','chrome.exe']]) {
    for (const root of roots) { const file = path.join(root, ...app); if (fs.existsSync(file)) return file; }
  }
  return null;
}

export function openBrowser(url) {
  const launch = (command, args, onFail) => {
    try {
      const child = spawn(command, args, { detached: true, stdio: 'ignore' });
      child.on('error', onFail); child.unref();
    } catch { onFail(); }
  };
  if (process.platform === 'darwin') {
    launch('/usr/bin/open', [url], () => {});
    return 'open';
  }
  const fallback = () => launch('cmd', ['/c','start','',url], () => {});
  const app = findAppBrowser();
  if (app) { launch(app, ['--app=' + url], fallback); return path.basename(app, '.exe'); }
  fallback(); return 'cmd';
}
