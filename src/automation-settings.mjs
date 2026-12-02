import { automationControlFields, automationControls, idleControlFields } from './automation-controls.mjs';
import { dailyWindowPattern } from './daily-time-windows.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { treasureRewardOptions } from './treasure-reward-filter.mjs';
import { taskSettings } from './automation.mjs';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';
import { usageLedgerContext, usageLedgerScopes } from './usage-ledger-context.mjs';
import { scopedBusinessFile, sqliteMerchantJournal } from './business-ledger-store.mjs';
import { isSQLiteUsageMarker, openSQLiteUsageStorage, sqliteLedgerPath, verifyLegacyUsageAuthority } from './usage-ledger-sqlite.mjs';
import { ensureUsageShardWriter, resolveUsageShardFile } from './usage-ledger-shards.mjs';
import { tenantDirectory, tenantLayout, tenantOwner } from './tenant-data.mjs';
import { sqliteWriterRegistered, writeSQLiteSync } from './sqlite-writers.mjs';
import { activityAutomationDefaults } from './activity-automation.mjs';
import { checkOrderSpendConflict } from './order-material-spends.mjs';
import { DEFAULT_APPOINTMENT_PRIORITIES, normalizeAppointmentPriorities } from './appointment-priorities.mjs';
import { expeditionFormations, validateLineupSettings } from './saved-lineups.mjs';
import { cityWarFleetMode, cityWarFollowFleet, normalizeCityWarAssignment } from './city-war-assignment.mjs';
import { expeditionBuffName, expeditionRaidName, guildAidMaterialOptions, RESOURCE } from './config.mjs';
import { DEFAULT_UNAVAILABLE_CHECK_MINUTES } from './reward-schedule.mjs';
import { MILITARY_TOPICS, militaryOptionKey, militaryTopicFields } from './military-settings.mjs';
import { scheduledShops } from './shop-types.mjs';
import { recruitRewardTiers, ticketRecruitSizes } from './ticket-recruitment.mjs';

// 设置与登录凭据分开保存。导出只包含设置，不包含账号、凭据或用量账本。
export const dataDirectory = () => process.env.CW_DATA_DIR ? path.resolve(process.env.CW_DATA_DIR) : path.resolve(import.meta.dirname, '../data');
export function settingsFile(owner) {
  const directory = dataDirectory();
  return path.join(tenantLayout(directory) ? tenantDirectory(directory,owner) : directory, 'automation-settings.json');
}

function accountSettingsFile(accountId) {
  const directory = dataDirectory();
  return settingsFile(tenantLayout(directory) ? tenantOwner(directory, accountId) : undefined);
}
export const usageFile = () => path.join(dataDirectory(), 'automation-usage.json');
export const SETTINGS_FORMAT = 'crazywaterword-automation';
const RELATED_SETTINGS_FORMAT = 'crazywaterworld-automation';
export const DEMAND_SOURCES = [
  ['cargo', '贸易港口 / 货船'], ['guildRecruit', '联盟募兵'], ['museum', '博物馆探宝'],
  ['guildShip', '联盟商船'], ['heroRaid', '超凡英雄订单'], ['resident', '居民订单'],
  ['merchant', '不差钱商人'], ['building', '建筑建造 / 升级'], ['refugee', '救援难民'],
  ['petAdvance', '海兽进阶'], ['petFeed', '海兽喂养'], ['factory', '工厂补料'],
];

const guildMutualOptions = { target:0, mode:'all', memberIds:[], blockedMemberIds:[], nameIncludes:[], nameExcludes:[],
  askEnabled:false, askTarget:0, askMode:'season', askItems:[], keepStock:0, allowedItems:[], blockedItems:[] };
const guildMutualLaunch = {automationMode:'mixed', singleTrigger:'active', singleStartMinute:0};
const guildMutualOnceOptions = {...guildMutualOptions, memberId:'', itemId:'', giftCount:20, claimCount:20,
  publishMode:'full', batchSize:3, scanSeconds:3, timeoutMinutes:30};

export const DEFAULT_SETTINGS = {
  activityAutomation: activityAutomationDefaults,
  appointments: {enabled:false,priorities:[...DEFAULT_APPOINTMENT_PRIORITIES]},
  // 种田的两项旧授权只用于兼容已有配置。
  military: { enabled:false, farmSpeedUp:false, allowDiamondSpeedUp:false,
    farm:false, farmScore:0, farmUseAccelerators:false, farmAllowDiamonds:false, farmSpeedMode:'demand',
    pet:false, petScore:0, petUseAccelerators:false, petAllowDiamonds:false, petAllowLevel:false, petAllowAdvance:false,
    antique:false, antiqueScore:0, antiqueUseAccelerators:false, antiqueAllowDiamonds:false,
    order:false, orderScore:0, orderUseAccelerators:false, orderAllowDiamonds:false,
    forge:false, forgeScore:0, forgeUseAccelerators:false, forgeAllowDiamonds:false,
    hero:false, heroScore:0, heroUseAccelerators:false, heroAllowDiamonds:false, heroAllowUniversal:false,
    city:false, cityScore:0, cityUseAccelerators:false, cityAllowDiamonds:false,
    cityRepairAllowDiamonds:false, cityDispatchAllowDiamonds:false, cityReturnAllowDiamonds:false },
  schedule: taskSettings(),
  afk: { claimIntervalHours:0, keepChips:0, maxLevelsPerRound:10 },
  eventActions: { compassThreshold: 10, compassDrawCount: 10, keepTribute: 0 },
  loop: { rounds: 0, everySeconds: 60, unavailableCheckMinutes: DEFAULT_UNAVAILABLE_CHECK_MINUTES, tasks: true, dailies: true, world: true, heroes: false },
  building: { enabled: true, collect: true, build: true, upgrade: true, finish: true, supply: false, disabledTypes: [], speedUp: true, keepBlueprints: 0, maxBuilds: 5, maxUpgrades: 2 },
  factory: { enabled: true, gain: true, blockedCollectionTypes: [], produce: true, cooperateNative: false, disabledTypes: [], keepStock: 50, demandFirst: true, demandPriority: DEMAND_SOURCES.map(([id]) => id), speedUpSources: [], speedUp: true, speedUpItems: [], refillRules:[], refillSpeedUp:false },
  farm: { enabled: false, harvest: true, autoPlant: true, customPlant: false, crops: [], speedUp: false, speedUpAll: false },
  gather: { enabled: true, fishing: false, fishBook: false, floaters: false, antiqueFloaters: false, continueWhenFull: false, diving: false, keyOpen: false, keyOpenPerRound: 1, salvage: false, upgradeFishing: false, upgradeDiving: false, upgradeSalvage: false, targetLevel: 2, fishingGoldReserve: 10000 },
  resident: { enabled: true, skipCrops: false, skipCropIngredients: false, skipProduction: false, blockedMaterials: [], minExp: 0, minGold: 0, dailyCap: 0, rewards: true, reroll: false },
  cargo: { enabled: false, dailyLoadLimit: 0, lastLoadCompleteOnly: false },
  events: { enabled: false, otherOption: 1 },
  // pet.advance 保留旧配置读入兼容，自动进阶由 petRoom 控制。
  pet: { release: false, releaseQualities: [], enabled: false, claim: true, breed: false, species: [], quality: 'BLUE', universal: false, dailyLimit: 0, feed: false, advance: false },
  museum: { enabled: false, collectRevenue: false, upgrade: false, factor: 1, materialFactor: false, factorMaterials: [], stockThreshold: 0, matchedFactor: 1, maps: [], useGuide: false, dailyGuideLimit: 0,
    maxDispatches:0, factorMode:'materials', fullRecommendedFactor:3, partialRecommendedFactor:2, noRecommendedFallback:false, noRecommendedFactor:1,
    targetFragments:[],unlockCases:false,guideTargetOnly:true,guideMinMinutes:0 },
  resources: { keepAccelerators: 0, allowDiamonds: false, diamondThreshold: 0, diamondDailyLimit: 2000, autoUpgradeFields: false,
    fieldUpgradeLoop: true, fieldUpgradeStartMinute: 0, fieldUpgradeEndMinute: 0, fieldUpgradeFleetIds: [], fieldRefillAfterLoss:true,
    fieldReleaseRatio: [40,30,30], fieldOccupyRatio: [40,30,30] },
  gold: { enabled: false, times: 3 },
  ads: { noPrivilege: false, waitSeconds: 15 },
  heroes: { enabled: true, level: true, star: true, skill: true, heroIds: [], universal: true, keepExp: 0, targetLevel: 0, targetStar: 0, levelOrder:'current' },
  dailies: { enabled: true, mailAttachmentsOnly: false, claimTasks: true, claimDailyChest: true, claimWeeklyChest: true, claimGift: true, vipRewardScope: 'current', arenaMode: 'daily', arenaTarget: 'weakest', arenaMaxPowerPercent: 0, arenaKeepTickets: 0, arenaDailyLimit: -1, arenaSweepLower:false,arenaSweepLimit:0,arenaFastClimb:false },
  tasks: { main: true, branch: true, achievements: true },
  // 旧版试炼费用字段用于配置兼容，执行时依据次数与账号钻石规则。
  trials: { paid: false, ads: false, raidIds: ['1','2','3'], paidPerRaidLimit: 1, dailyDiamondBudget: 450, maxSingleCost: 50 },
  fleetDispatch: { priority: ['cityWar','pirateHunt','worldBoss','follow','treasure','radar','resField'] },
  worldBoss: { enabled: false, fleetIds: [], minDurabilityPercent: 80, petrolReserve: 0 },
  radar: { enabled:false, fleetIds:[], types:['pirate','collect','refugee','spy','fixed'], allowMaterials:false, minDurabilityPercent:80, petrolReserve:1000, dailyPetrolLimit:10000, checkEverySeconds:30 },
  pirateSweep: { type: '1',windowEnabled:false,startMinute:0,endMinute:1440, allocateByType:false, quota1:0, quota2:0, quota3:0 },
  pirateHunt: { autoAdvance: false, fleetIds: [], types: [], maxLevel: 0,minPowerPercent:0,windowEnabled:false,startMinute:0,endMinute:1440, minDurabilityPercent: 80, petrolReserve: 0, fuelBudget: 10000, checkEverySeconds: 15, resultWaitMinutes: 3, advanceOrder:'lowest', typeFailureLimit:3, oncePerDay:false },
  treasure: { enabled: false, autoJoin: true, onlyTenThousand: true, follow: false, followMode: 'trigger', fleetIds: [], followNames: [], followPlayerIds: [], chasePreviewNames: [], chasePreviewWindows: [], avoidPlayerIds: [], 
    rewardItems: [], rewardMatchMode: 'any', rewardMinHits: 2, avoidNames: [], allowHostile: false, minDurabilityPercent: 80, petrolReserve: 0,
    useSelectedTypes:false, shipTypes:['ORANGE'], fallbackEnabled:false, fallbackShipTypes:['BLUE','PURPLE'], fallbackWindows:[],
    maxProgress: 90, personalProgressLimit: 20, dailyDispatchLimit: 0, checkEverySeconds: 15, checkWindowEnabled: false, checkWindows: [], participationMode: 'untilFull', repeatAttack: true,
    autoRepair: true, maxRepairCost: 15000, dailyRepairPetrolLimit: 20000,
    repairSpeedUp: false, repairSpeedUpWaitSeconds: 5, marchSpeedUp: false, marchTargetSeconds: 60, marchSpeedUpWaitSeconds: 0,
    returnSpeedUp: false, returnTargetSeconds: 60,
    dailyDiamondLimit: 0, fleetSpeedLimits: {} },
  cityWar: { enabled: false, defenceEnabled: false, defenceTakeover: false, nativeCount: 0, fleetIds: [], fleetRoles: {}, fleetTargets: {}, targetMode: 'alliance', targetPriority: 'fewestAllied', cityRefs: [],
    mode:'legacy', fleetModes:{},
    followEnabled:false, followPlayerId:'', followDefault:'same', fleetFollow:{},
    defenceTargetMode: 'alliance', defenceTargetPriority: 'original', defenceCityRefs: [], autoRepair: true,
    repairSpeedUp: false, repairSpeedUpWaitSeconds: 5, dispatchSpeedUp: false, dispatchTargetSeconds: 60, dispatchSpeedUpWaitSeconds: 0,
    returnSpeedUp: false, returnTargetSeconds: 60, fleetSpeedLimits: {},
    repairBelowPercent: 80, petrolReserve: 0, maxRepairCost: 15000, dailyPetrolLimit: 20000,
    dailyDispatchLimit: 10, reserveDuringWar: true, checkEverySeconds: 15 },
  forge: { decompose: false, decomposeQualities: [], keepMinStar: 0, keepMinA: 0, enabled: false, claimOnly:false, buildingIds: [], recipeIds: [], universal: false, materialReserve: 0,
    universalReserve: 0, goldReserve: 0, dailyLimit: 5, dailyGoldLimit: 100000, checkEverySeconds: 30 },
  antique: { enabled: false, activate: false, activateQualities: [], star: false, starQualities: [], targetStar: 0, universal: false, smallGapFirst: false,
    master: false, targetMasterLevel: 0, suit: false, suitQualities: [], goldReserve: 0, dailyGoldLimit: 20000,
    maxActions: 20, checkEverySeconds: 60 },
  guildShip: { enabled: false, autoCrew: true, autoSeekLeader: false, produceMissing: false, checkEverySeconds:60, mode: 'red-first', redShipWaitMinutes: 30,
    reserveRedSeat:false,redReserveBeforeMinutes:180,redArrivalBufferSeconds:30,minJelly: 0, rewardIncludes: [], blockedMaterials: [], perTypeJelly: false, minRedJelly: 60, minOrangeJelly: 45, minPurpleJelly: 15 },
  appoint:{"enabled":false,"assign":false,"restore":true,"restoreOnGoal":false,"priority":["pet","forge","farm","weekOrder"],"petEffects":["宠物培育速度","生产时间","锻造时间","训练产量","种田时间","贸易时间","建造速度"],"forgeEffects":["锻造时间","生产时间","宠物培育速度","训练产量","种田时间","贸易时间","建造速度"],"farmEffects":["种田时间","生产时间","宠物培育速度","锻造时间","训练产量","贸易时间","建造速度"],"weekOrderEffects":["生产时间","建造速度","贸易时间","训练产量","锻造时间","种田时间","宠物培育速度"],"dailyLimit":0},
  catcher:{enabled:false,autoPlay:false,playTargetStage:1,playStars:3,sweep:false,sweepBeforeComplete:false,stage:0,keepHooks:0,dailyLimit:0},
  blindBox:{enabled:false,autoStart:false,claimReward:true,keepCards:0,dailyStarts:0,dailyActions:0},
  ultra:{enabled:false,normalSwap:false,hardBalance:false,initializeEmpty:false,challenge:false,claimReward:true,formationOrder:'keep',restoreFormation:true,levels:['0','1','2'],dailyLimit:0,oncePerDay:false},
  snap:{enabled:false,pve:true,pvp:false,autoStart:false,rate:'0',keepCards:0,dailyCards:0,dailyStarts:0,dailyActions:0,paidMatch:false,dailyPaidMatches:0,dailyDiamondBudget:0},
  expedition:{enabled:false,raidId:1001,targetStage:0,autoStart:false,heroIds:[],presetIds:[],sweep:false,claimReward:true,claimPass:false,buffIds:[],maxFailures:1,dailyLimit:0,oncePerDay:false},
  weekMerchant:{enabled:false,claimReward:true,keepStock:0,allowedMaterials:[],blockedMaterials:[],dailyLimit:0},
  heroRaidAuto:{enabled:false,raidIds:[],challenge:false,targetStage:0,maxFailures:3,orders:false,draw:false,claimRewards:true,keepStock:0,blockedMaterials:[],keepTickets:0,dailyTickets:0,dailyLimit:0,oncePerDay:false},
  welfareExtras:{enabled:false,catcherPass:false,chipMilestones:false,churnTasks:false,churnFreePacks:false,passStage:false,monthCard:false,skinActivity:false,skinPaidDaily:false,seasonCard:false,snapPass:false,wheel:false,wheelKeep:0,wheelDailyCoins:0,dailyLimit:0},
  pirateRoutine:{enabled:false,mode:'checkin',fleetIds:[],types:[],level:0,minPowerPercent:100,minDurabilityPercent:80,petrolReserve:0,dailyLimit:0,dailyPetrolLimit:0,windowEnabled:false,startMinute:0,endMinute:1440},
  chipMine:{enabled:false,occupy:false,chase:false,attackPlayerNames:[],chasePlayerNames:[],protectedPlayerNames:[],attackPlayerIds:[],chasePlayerIds:[],protectedPlayerIds:[],protectedGuildIndices:[],attackMinQuality:4,minPowerPercent:120,dailyAttackLimit:0,perTargetFailureLimit:1,perFleetFailureLimit:1,chaseCheckEverySeconds:120,chaseWindowEnabled:false,chaseStartMinute:0,chaseEndMinute:1440,checkEverySeconds:600,fleetIds:[],fleetModes:{},fleetReturnModes:{},fleetMineQuality:{},gridIds:[],minQuality:3,minDurabilityPercent:80,petrolReserve:0,dailyPetrolLimit:0,dailyDispatchLimit:0,recall:false,recallAfterRewards:1},
  limitedBoss:{enabled:false,predeploy:false,perSceneLimit:0,perFleetSceneLimit:0,recallMines:false,speed:false,tailSpeed:false,speedAfterMinutes:15,
    speedTargetSeconds:0,returnSpeedUp:false,returnTargetSeconds:0,speedDailyLimit:0,dailyDiamondBudget:0,fleetIds:[],mode:'achievement',targetParticipations:5,deployBeforeMinutes:5,lastHpPercent:5,minDurabilityPercent:80,petrolReserve:0,dailyPetrolLimit:0,dailyDispatchLimit:0,claimRewards:true},
  heroExtra:{enabled:false,useHeroList:false,badge:false,badgeTarget:0,keepBadgeExp:0,keepBadgeGold:0,badgeDailyGoldLimit:0,heroIds:[],skillAdvance:false,skillTarget:0,exclusiveLevel:false,exclusiveLevelTarget:0,exclusiveStar:false,exclusiveStarTarget:0,equipment:false,equipmentTarget:0,keepMaterials:0,keepFragments:0,dailyLimit:0},
  guildRecruit:{enabled:false,cityRefs:[],selectionMode:'cycle',keepStock:0,dailyLimit:0,blockedMaterials:[]},
  guildFort:{enabled:false,cityRefs:[],materials:[],keepStock:0,perRoundLimit:1,dailyLimit:0,preferCompletable:false},
  guildTech:{enabled:false,targets:[],keepPoints:0,keepTitlePoints:0},
  mainlineAuto: { enabled: false, maxFailures: 3, oncePerDay:false },
  lineups: { presets: [], mainlinePresetId: '', trialPresets: [] },
  trialAuto:{enabled:false,targets:[],maxFailures:1,dailyLimit:0,oncePerDay:false},
  leagueBattle:{enabled:false,autoOrder:false,allowAboveCapTie:false,keepPoints:0,dailyLimit:0,minPowerPercent:120,freeRefresh:false,refreshDailyLimit:0},
  discountShop: { enabled:false, rules:[], freeRefresh:false, fallbackCheapest:false, dailyDiamondLimit:0 },
  shopSweep: { ad:{ times:[], rules:[] }, ...Object.fromEntries(scheduledShops.map(({ id }) =>
    [id, { enabled:false, times:[], budgets:{}, rules:[] }])) },
  petRoom: {enabled:false,level:true,advance:true,levels:[],grades:[],keepExp:0,keepMaterials:0,dailyLimit:0,levelMode:'rooms',levelUids:[]},
  homeland: { enabled:false, freeStamina:false, freeBox:false, submitOrders:false, takeWarehouse:false, mergeOrders:false,
    warehouseBuffer:false, produceOrders:false, buildProducers:false, useSupplies:false,
    settleHeroes:false, decorate:false, buyDecorations:false,
    unlockFloors:false, clean:false, tech:false, upgrade:false, checkEverySeconds:300,
    maxActions:20, dailyCoinLimit:0, keepCoins:0, dailyStaminaLimit:0, keepStamina:0, targetLevel:30, targetTech:180 },
  merchant: { enabled:false, shareFirstReport:false, shareOnArrival:false, packing:'single',nightPrepare:false,nightStartMinute:1140, mode:'stable', firstTrip:'immediate', firstWaitMinutes:0, profitTarget:0, targetPeriod:'event', closeout:'sell', minDiscountPercent:0, allowSpeed:false, speedDailyLimit:0, keepSpeed:0, speedUpIntelPorts:0, eveningVoyage:false, closeAndOvernight:false, arrivalWindowMinutes:30, buySpeed:false, buySpeedDailyLimit:0, upgrade:false, targetLevel:1, dailyDiamondBudget:0, guardLastPointer:false },
  guildMutual: { enabled:false, giftEnabled:false, claimEnabled:false, mutualMode:'custom', ...guildMutualOptions, ...guildMutualLaunch },
  guildMutualOnce: guildMutualOnceOptions,
  antiqueTickets: { enabled: false, keepTickets: 0, dailyLimit: 0, batchSize:1, targetTimes:0, allowSingleTail:false },
  heroTickets: { enabled: false, keepTickets: 0, dailyLimit: 0, batchSize:1, targetTimes:0, allowSingleTail:false },
  reconnect: { enabled: false, intervalMinutes: 15, maxAttempts: 5, reclaimAfterKick: false,
    intervalSeconds: 0, jitterSeconds: -1, windowEnabled: false, startMinute: 120, endMinute: 420, windowIntervalSeconds: 60 },
  snowball: { enabled: false, autoStart: false, multiplier: 1, useIce: true, useFire: true, keepStamina: 0,
    width: '2200', maxSteps: 60, claimTiers: false },
};

const militaryFields = Object.values(MILITARY_TOPICS).flatMap(militaryTopicFields);
for (const path of militaryFields) {
  const [group, key] = path.split('.');
  DEFAULT_SETTINGS.military[militaryOptionKey(path)] = structuredClone(DEFAULT_SETTINGS[group][key]);
}
for (const {actions} of Object.values(MILITARY_TOPICS)) {
  for (const {key} of actions) DEFAULT_SETTINGS.military[key] = false;
}
Object.assign(DEFAULT_SETTINGS.military, {heroRecruitKeepTickets:0, heroRecruitDailyLimit:0});

const int = (max = 1_000_000_000, min = 0) => ({ kind: 'number', min, max });
const strings = (max = 300) => ({ kind: 'list', max });
const followFleetIdPattern = /^[1-9]\d{0,8}远征船$/;
const mineNameFields = ['attackPlayerNames', 'chasePlayerNames', 'protectedPlayerNames'];

export function mineRoleName(value) {
  return typeof value === 'string' && !/[\p{Cc}\p{Bidi_Control}]/u.test(value) ? value.normalize('NFC').trim() : '';
}

const settingsWithNewDefaults = new Set(['heroes.levelOrder', 'treasure.checkWindowEnabled', 'treasure.checkWindows', 'treasure.chasePreviewNames', 'treasure.chasePreviewWindows', 'dailies.arenaDailyLimit', 'treasure.rewardMatchMode', 'treasure.rewardMinHits', 'loop.unavailableCheckMinutes', 'dailies.arenaMode', 'dailies.arenaTarget', 'dailies.arenaMaxPowerPercent', 'dailies.arenaKeepTickets', 'gather.enabled', 'gather.keyOpenPerRound', 'heroExtra.useHeroList', 'cityWar.defenceEnabled', 'cityWar.fleetRoles', 'treasure.onlyTenThousand', 'merchant.shareFirstReport', 'merchant.shareOnArrival', 'chipMine.fleetModes', 'chipMine.fleetReturnModes', 'chipMine.fleetMineQuality', 'pirateHunt.autoAdvance',
  'schedule.heroShowRewards', 'forge.claimOnly', 'forge.keepMinStar', 'forge.keepMinA', 'dailies.vipRewardScope', 'farm.speedUpAll', 'guildRecruit.selectionMode',
  'factory.blockedCollectionTypes', 'leagueBattle.allowAboveCapTie', 'guildFort.preferCompletable', 'dailies.mailAttachmentsOnly',
  'pirateSweep.allocateByType', 'pirateSweep.quota1', 'pirateSweep.quota2', 'pirateSweep.quota3',
  'pirateHunt.advanceOrder', 'pirateHunt.typeFailureLimit',
  'expedition.presetIds', 'appoint.restoreOnGoal',
  ...['pirateHunt','mainlineAuto','trialAuto','heroRaidAuto','ultra','expedition'].map(group => group + '.oncePerDay'),
  'merchant.guardLastPointer', 'merchant.speedUpIntelPorts', 'merchant.eveningVoyage', 'merchant.closeAndOvernight',
  ...Object.keys(DEFAULT_SETTINGS.discountShop).map(key=>'discountShop.'+key),
  ...Object.keys(DEFAULT_SETTINGS.shopSweep).map(id => 'shopSweep.' + id),
  ...Object.keys(DEFAULT_SETTINGS.military).map(key => 'military.' + key),
  ...Object.keys(DEFAULT_SETTINGS.homeland).map(key => 'homeland.' + key),
  'museum.maxDispatches', 'museum.factorMode', 'museum.fullRecommendedFactor', 'museum.partialRecommendedFactor', 'museum.noRecommendedFallback', 'museum.noRecommendedFactor','museum.guideTargetOnly','museum.guideMinMinutes',
   'museum.targetFragments','museum.unlockCases','dailies.arenaSweepLower','dailies.arenaSweepLimit','dailies.arenaFastClimb','schedule.arenaTopBonus','heroTickets.batchSize','antiqueTickets.batchSize',
   'heroTickets.targetTimes','heroTickets.allowSingleTail','antiqueTickets.targetTimes','antiqueTickets.allowSingleTail',
   'schedule.afkUpgrade', ...Object.keys(DEFAULT_SETTINGS.afk).map(key => 'afk.' + key), 'petRoom.levelMode', 'petRoom.levelUids',
   ...['useSelectedTypes','shipTypes','fallbackEnabled','fallbackShipTypes','fallbackWindows'].map(key=>'treasure.'+key),
  'cityWar.repairSpeedUp', 'cityWar.repairSpeedUpWaitSeconds', 'cityWar.dispatchSpeedUp', 'cityWar.dispatchTargetSeconds', 'cityWar.dispatchSpeedUpWaitSeconds',
  'cityWar.fleetTargets', 'cityWar.fleetSpeedLimits', 'cityWar.mode', 'cityWar.fleetModes',
  'cityWar.followEnabled', 'cityWar.followPlayerId', 'cityWar.followDefault', 'cityWar.fleetFollow',
  'cityWar.returnSpeedUp', 'cityWar.returnTargetSeconds', 'treasure.returnSpeedUp', 'treasure.returnTargetSeconds',
  'limitedBoss.speedTargetSeconds', 'limitedBoss.returnSpeedUp', 'limitedBoss.returnTargetSeconds',
  'treasure.followMode', 'treasure.marchSpeedUp', 'treasure.marchTargetSeconds', 'treasure.dailyDiamondLimit',
  'treasure.repairSpeedUp', 'treasure.repairSpeedUpWaitSeconds', 'treasure.marchSpeedUpWaitSeconds', 'treasure.fleetSpeedLimits',
  'pirateHunt.resultWaitMinutes', ...mineNameFields.map(key => 'chipMine.' + key),
  ...Object.keys(activityAutomationDefaults).map(key => 'activityAutomation.' + key),
  'cityWar.defenceTakeover', 'cityWar.defenceTargetMode', 'cityWar.defenceTargetPriority', 'cityWar.defenceCityRefs', 'pet.dailyLimit', 'museum.collectRevenue', 'resources.autoUpgradeFields',
  'resources.fieldUpgradeLoop', 'resources.fieldUpgradeStartMinute', 'resources.fieldUpgradeEndMinute', 'resources.fieldUpgradeFleetIds', 'resources.fieldReleaseRatio', 'resources.fieldOccupyRatio',
  'resources.fieldRefillAfterLoss', 'factory.refillRules', 'factory.refillSpeedUp',
  'resident.skipCropIngredients', 'cargo.lastLoadCompleteOnly', 'antique.smallGapFirst',
  'guildShip.produceMissing', 'guildShip.checkEverySeconds', 'reconnect.intervalSeconds', 'reconnect.jitterSeconds', 'reconnect.windowEnabled', 'reconnect.startMinute', 'reconnect.endMinute', 'reconnect.windowIntervalSeconds']);
const constraints = {
  'afk.claimIntervalHours':int(720), 'afk.keepChips':int(), 'afk.maxLevelsPerRound':int(100,1),
  'petRoom.levelMode':{kind:'choice',values:['rooms','group']}, 'petRoom.levelUids':strings(100),
  'homeland.checkEverySeconds':int(3600,30), 'homeland.maxActions':int(200,1),
  'homeland.dailyCoinLimit':int(), 'homeland.keepCoins':int(), 'homeland.targetLevel':int(1000), 'homeland.targetTech':int(1000),
  'homeland.dailyStaminaLimit':int(), 'homeland.keepStamina':int(),
  'military.farmScore':int(), 'military.petScore':int(), 'military.antiqueScore':int(),
  'military.farmSpeedMode':{kind:'choice',values:['demand','all']},
  'military.orderScore':int(), 'military.forgeScore':int(), 'military.heroScore':int(), 'military.cityScore':int(),
  'military.heroRecruitKeepTickets':int(), 'military.heroRecruitDailyLimit':int(1000),
  'appointments.priorities': {...strings(7),values:DEFAULT_APPOINTMENT_PRIORITIES},
  'chipMine.attackPlayerNames':strings(100),'chipMine.chasePlayerNames':strings(100),'chipMine.protectedPlayerNames':strings(100),
  'appoint.priority':{...strings(4),values:['pet','forge','farm','weekOrder']},'appoint.dailyLimit':int(100),
  'appoint.petEffects':{...strings(7),values:["生产时间","建造速度","贸易时间","训练产量","锻造时间","种田时间","宠物培育速度"]},'appoint.forgeEffects':{...strings(7),values:["生产时间","建造速度","贸易时间","训练产量","锻造时间","种田时间","宠物培育速度"]},'appoint.farmEffects':{...strings(7),values:["生产时间","建造速度","贸易时间","训练产量","锻造时间","种田时间","宠物培育速度"]},'appoint.weekOrderEffects':{...strings(7),values:["生产时间","建造速度","贸易时间","训练产量","锻造时间","种田时间","宠物培育速度"]},
  'catcher.playTargetStage':int(30),'catcher.playStars':int(3,1),
  'catcher.stage':int(30),'catcher.keepHooks':int(),'catcher.dailyLimit':int(1000),
  'blindBox.keepCards':int(),'blindBox.dailyStarts':int(1000),'blindBox.dailyActions':int(10000),
  'ultra.formationOrder':{kind:'choice',values:['keep','strongFirst']},
  'ultra.levels':{...strings(3),values:['0','1','2']},'ultra.dailyLimit':int(1000),
  'snap.rate':{kind:'choice',values:['0','1','max']},'snap.keepCards':int(),'snap.dailyCards':int(),'snap.dailyStarts':int(1000),'snap.dailyActions':int(10000),'snap.dailyDiamondBudget':int(),'snap.dailyPaidMatches':int(1000),
  'expedition.raidId':int(100000,1),'expedition.targetStage':int(1000),'expedition.heroIds':strings(30),'expedition.presetIds':strings(2),'expedition.buffIds':strings(100),'expedition.maxFailures':int(10,1),'expedition.dailyLimit':int(1000),
  'weekMerchant.keepStock':int(),'weekMerchant.dailyLimit':int(1000),'weekMerchant.allowedMaterials':strings(300),'weekMerchant.blockedMaterials':strings(300),
  'heroRaidAuto.raidIds':strings(100),'heroRaidAuto.targetStage':int(1000),'heroRaidAuto.maxFailures':int(20,1),'heroRaidAuto.keepStock':int(),'heroRaidAuto.blockedMaterials':strings(300),'heroRaidAuto.keepTickets':int(),'heroRaidAuto.dailyTickets':int(1000),'heroRaidAuto.dailyLimit':int(1000),
  'welfareExtras.wheelKeep':int(),'welfareExtras.wheelDailyCoins':int(1000),'welfareExtras.dailyLimit':int(1000),
  'pirateRoutine.mode':{kind:'choice',values:['checkin','ranking']},'pirateRoutine.fleetIds':strings(10),'pirateRoutine.types':strings(20),'pirateRoutine.level':int(1000),'pirateRoutine.minPowerPercent':int(10000),'pirateRoutine.minDurabilityPercent':int(100),'pirateRoutine.petrolReserve':int(),'pirateRoutine.dailyLimit':int(1000),'pirateRoutine.dailyPetrolLimit':int(),'pirateRoutine.startMinute':int(1439),'pirateRoutine.endMinute':int(1440),
  'chipMine.fleetIds':strings(10),'chipMine.gridIds':strings(100),'chipMine.minQuality':int(5,3),'chipMine.minDurabilityPercent':int(100),'chipMine.petrolReserve':int(),'chipMine.dailyPetrolLimit':int(),'chipMine.dailyDispatchLimit':int(1000),'chipMine.recallAfterRewards':int(1000,1),
  'chipMine.fleetModes': { kind: 'fleetChoices', values: ['inherit', 'empty', 'occupy', 'chase'] },
  'chipMine.fleetReturnModes': { kind: 'fleetChoices', values: ['inherit', 'never', 'afterReward', 'onTarget'] },
  'chipMine.fleetMineQuality': { kind: 'fleetChoices', values: ['inherit', '3', '4', '5'], multiple: true },
  'chipMine.attackPlayerIds':strings(100),'chipMine.chasePlayerIds':strings(100),'chipMine.protectedPlayerIds':strings(100),'chipMine.protectedGuildIndices':strings(100),'chipMine.attackMinQuality':int(5,4),'chipMine.minPowerPercent':int(10000,1),'chipMine.dailyAttackLimit':int(1000),'chipMine.perTargetFailureLimit':int(1000),'chipMine.perFleetFailureLimit':int(1000),'chipMine.chaseCheckEverySeconds':int(3600,15),'chipMine.chaseStartMinute':int(1439),'chipMine.chaseEndMinute':int(1440),
  'chipMine.checkEverySeconds':int(3600,15),'limitedBoss.perSceneLimit':int(1000),'limitedBoss.perFleetSceneLimit':int(1000),
  'limitedBoss.speedAfterMinutes':int(1440),'limitedBoss.speedDailyLimit':int(1000),'limitedBoss.dailyDiamondBudget':int(),
  'limitedBoss.speedTargetSeconds':int(86400),'limitedBoss.returnTargetSeconds':int(86400),
  'limitedBoss.fleetIds':strings(10),'limitedBoss.mode':{kind:'choice',values:['achievement','lastStrike','repeat']},'limitedBoss.targetParticipations':int(5,1),'limitedBoss.deployBeforeMinutes':int(60),'limitedBoss.lastHpPercent':int(100,1),'limitedBoss.minDurabilityPercent':int(100),'limitedBoss.petrolReserve':int(),'limitedBoss.dailyPetrolLimit':int(),'limitedBoss.dailyDispatchLimit':int(1000),
  'pirateSweep.startMinute':int(1439),'pirateSweep.endMinute':int(1440),'pirateHunt.startMinute':int(1439),'pirateHunt.endMinute':int(1440),'pirateHunt.minPowerPercent':int(10000),
  'heroExtra.badgeTarget':int(1000),'heroExtra.keepBadgeExp':int(),'heroExtra.keepBadgeGold':int(),'heroExtra.badgeDailyGoldLimit':int(),
  'heroExtra.heroIds':strings(200),'heroExtra.skillTarget':int(100),'heroExtra.exclusiveLevelTarget':int(1000),'heroExtra.exclusiveStarTarget':int(100),'heroExtra.equipmentTarget':int(1000),'heroExtra.keepMaterials':int(),'heroExtra.keepFragments':int(),'heroExtra.dailyLimit':int(1000),
  'guildRecruit.cityRefs':strings(100),'guildRecruit.selectionMode':{kind:'choice',values:['cycle','lowest']},
  'guildRecruit.keepStock':int(),'guildRecruit.dailyLimit':int(1000),'guildRecruit.blockedMaterials':strings(),
  'guildFort.cityRefs':strings(100),'guildFort.materials':strings(),'guildFort.keepStock':int(),'guildFort.perRoundLimit':int(10000,1),'guildFort.dailyLimit':int(),
  'guildTech.targets':{kind:'crops'}, 'guildTech.keepPoints':int(), 'guildTech.keepTitlePoints':int(),
  'mainlineAuto.maxFailures': int(1_000_000_000, 1),
  'trialAuto.targets':{kind:'crops'}, 'trialAuto.maxFailures':int(10,1), 'trialAuto.dailyLimit':int(1000),
  'leagueBattle.keepPoints':int(), 'leagueBattle.dailyLimit':int(1000), 'leagueBattle.minPowerPercent':int(10000,1), 'leagueBattle.refreshDailyLimit':int(10),
  'petRoom.levels':{kind:'crops'}, 'petRoom.grades':{kind:'crops'}, 'petRoom.keepExp':int(), 'petRoom.keepMaterials':int(), 'petRoom.dailyLimit':int(1000),
  'merchant.packing':{kind:'choice',values:['single','reference','optimized','wholeCargo']},'merchant.nightStartMinute':int(1439),
  'merchant.mode':{kind:'choice',values:['stable','window','before','race','full','finalCargo']}, 'merchant.firstTrip':{kind:'choice',values:['immediate','delay','report']},
  'discountShop.rules':{kind:'shopRules'}, 'discountShop.dailyDiamondLimit':int(),
  ...Object.fromEntries(Object.keys(DEFAULT_SETTINGS.shopSweep).map(id => ['shopSweep.' + id, { kind:'shopSweep', shop:id }])),
  'merchant.firstWaitMinutes':int(1440), 'merchant.profitTarget':int(1000000000), 'merchant.targetPeriod':{kind:'choice',values:['event','day']}, 'merchant.closeout':{kind:'choice',values:['sell','hold']},
  'merchant.minDiscountPercent':int(99), 'merchant.speedDailyLimit':int(1000), 'merchant.keepSpeed':int(), 'merchant.arrivalWindowMinutes':int(120,1), 'merchant.buySpeedDailyLimit':int(50), 'merchant.targetLevel':int(5,1), 'merchant.dailyDiamondBudget':int(),
  'merchant.speedUpIntelPorts':int(100),
  'guildMutual.target':int(20), 'guildMutual.askTarget':int(20), 'guildMutual.keepStock':int(),
  'guildMutual.mode':{kind:'choice',values:['all','selected']}, 'guildMutual.askMode':{kind:'choice',values:['season','manual']},
  'guildMutual.mutualMode':{kind:'choice',values:['custom','exchange']},
  'guildMutual.automationMode':{kind:'choice',values:['single','mixed']},
  'guildMutual.singleTrigger':{kind:'choice',values:['active','passive']},
  'guildMutual.singleStartMinute':int(1439),
  'guildMutual.blockedMemberIds':strings(100), 'guildMutual.nameIncludes':strings(100), 'guildMutual.nameExcludes':strings(100), 'guildMutual.memberIds':strings(100), 'guildMutual.askItems':strings(), 'guildMutual.allowedItems':strings(), 'guildMutual.blockedItems':strings(),
  'guildMutualOnce.memberId':{kind:'text',max:19}, 'guildMutualOnce.itemId':{kind:'text',max:120},
  'guildMutualOnce.giftCount':int(20), 'guildMutualOnce.claimCount':int(20),
  'guildMutualOnce.publishMode':{kind:'choice',values:['full','batch']},
  'guildMutualOnce.batchSize':int(20,1), 'guildMutualOnce.scanSeconds':int(3600,1), 'guildMutualOnce.timeoutMinutes':int(1440,1),
  'ads.waitSeconds': int(120, 5),
  'dailies.arenaMode': { kind: 'choice', values: ['daily', 'reward'] },
  'dailies.arenaTarget': { kind: 'choice', values: ['weakest', 'rank'] },
  'dailies.arenaMaxPowerPercent': int(1000), 'dailies.arenaKeepTickets': int(), 'dailies.arenaDailyLimit': int(1000, -1),
  'dailies.arenaSweepLimit': int(100),
  'eventActions.keepTribute': int(),
  'guildShip.minRedJelly': int(), 'guildShip.minOrangeJelly': int(), 'guildShip.minPurpleJelly': int(),
  'antiqueTickets.keepTickets': int(), 'antiqueTickets.dailyLimit': int(1000),
  'heroTickets.keepTickets': int(), 'heroTickets.dailyLimit': int(1000),
  'heroTickets.targetTimes': int(), 'antiqueTickets.targetTimes': int(),
  'heroTickets.batchSize': { kind:'choice',values:ticketRecruitSizes },
  'antiqueTickets.batchSize': { kind:'choice',values:ticketRecruitSizes },
  'reconnect.intervalMinutes': int(1440, 1), 'reconnect.maxAttempts': int(100, 1),
  'reconnect.intervalSeconds': int(86400), 'reconnect.jitterSeconds': int(86400, -1),
  'reconnect.startMinute': int(1439), 'reconnect.endMinute': int(1439), 'reconnect.windowIntervalSeconds': int(86400, 1),
  'eventActions.compassThreshold':int(999999,1), 'eventActions.compassDrawCount':int(50,1),
  'fleetDispatch.priority': {...strings(10),values:['pirateRoutine','cityWar','pirateHunt','worldBoss','follow','treasure','radar','limitedBoss','chipMine','resField']},
  'worldBoss.fleetIds': strings(10), 'worldBoss.minDurabilityPercent': int(100), 'worldBoss.petrolReserve': int(),
  'events.otherOption': int(2,1), 'radar.fleetIds': strings(10), 'radar.types': {...strings(5),values:['pirate','collect','refugee','spy','fixed']},
  'radar.minDurabilityPercent':int(100), 'radar.petrolReserve':int(), 'radar.dailyPetrolLimit':int(), 'radar.checkEverySeconds':int(300,10),
  'loop.rounds': int(100000), 'loop.everySeconds': int(86400, 1), 'loop.unavailableCheckMinutes': int(1440, 1),
  'building.keepBlueprints': int(), 'building.maxBuilds': int(100), 'building.maxUpgrades': int(100),
  'building.disabledTypes': strings(), 'factory.disabledTypes': strings(), 'factory.blockedCollectionTypes': strings(), 'factory.keepStock': int(100000),
  'factory.demandPriority': { ...strings(12), values: DEMAND_SOURCES.map(([id]) => id) },
  'factory.speedUpSources': { ...strings(12), values: DEMAND_SOURCES.map(([id]) => id) },
  'factory.refillRules': { kind:'factoryRefillRules' },
  'factory.speedUpItems': strings(), 'farm.crops': { kind: 'crops' }, 'gather.targetLevel': int(1000, 1), 'gather.fishingGoldReserve': int(), 'gather.keyOpenPerRound': int(1),
  'resident.blockedMaterials': strings(), 'resident.minExp': int(), 'resident.minGold': int(), 'resident.dailyCap': int(),
  'pet.releaseQualities': { ...strings(4), values: ['BLUE','PURPLE','ORANGE','RED'] }, 'pet.dailyLimit': int(1000),
  'forge.decomposeQualities': { ...strings(4), values: ['BLUE','PURPLE','ORANGE','RED'] },
  'forge.keepMinStar': int(5), 'forge.keepMinA': int(3),
  'cargo.dailyLoadLimit': int(), 'pet.species': strings(), 'pet.quality': { kind: 'choice', values: ['BLUE', 'PURPLE', 'ORANGE', 'RED'] },
  'museum.factor': int(3, 1), 'museum.factorMaterials': strings(), 'museum.stockThreshold': int(), 'museum.matchedFactor': int(3, 1),
  'museum.maxDispatches': int(100), 'museum.factorMode': { kind:'choice', values:['materials','recommended'] },
  'museum.fullRecommendedFactor': int(3, 1), 'museum.partialRecommendedFactor': int(3, 1), 'museum.noRecommendedFactor': int(3, 1),
  'museum.maps': strings(), 'museum.targetFragments':strings(100),'museum.dailyGuideLimit': int(), 'museum.guideMinMinutes':int(30), 'resources.keepAccelerators': int(), 'resources.diamondThreshold': int(),
  'resources.fieldUpgradeStartMinute': int(1439), 'resources.fieldUpgradeEndMinute': int(1439),
  'resources.fieldUpgradeFleetIds': strings(10),
  'resources.fieldReleaseRatio': { kind:'fieldRatio' }, 'resources.fieldOccupyRatio': { kind:'fieldRatio' },
  'resources.diamondDailyLimit': int(), 'gold.times': int(1000), 'heroes.heroIds': strings(), 'heroes.keepExp': int(),
  'heroes.targetLevel': int(10000), 'heroes.targetStar': int(1000),
  'heroes.levelOrder': { kind:'choice', values:['current','balanced'] },
  'dailies.vipRewardScope': { kind:'choice', values:['current','all'] },
  'trials.raidIds': { ...strings(3), values: ['1','2','3'] }, 'trials.paidPerRaidLimit': int(100),
  'trials.dailyDiamondBudget': int(100000), 'trials.maxSingleCost': int(10000),
  'pirateSweep.type': {kind:'choice',values:['1','2','3']},
  'pirateSweep.quota1': int(1000,-1), 'pirateSweep.quota2': int(1000,-1), 'pirateSweep.quota3': int(1000,-1),
  'pirateHunt.fleetIds': strings(10), 'pirateHunt.types': strings(20), 'pirateHunt.maxLevel': int(1000),
  'pirateHunt.advanceOrder': {kind:'choice',values:['lowest','byType']}, 'pirateHunt.typeFailureLimit': int(100,1),
  'pirateHunt.minDurabilityPercent': int(100), 'pirateHunt.petrolReserve': int(), 'pirateHunt.fuelBudget': int(), 'pirateHunt.checkEverySeconds': int(60, 5),
  'pirateHunt.resultWaitMinutes': int(undefined, 1),
  'treasure.fleetIds': strings(10), 'treasure.followNames': strings(30), 'treasure.followPlayerIds': strings(30),
  'treasure.followMode': { kind: 'choice', values: ['trigger', 'eachTime'] },
  'treasure.chasePreviewNames': strings(30), 'treasure.chasePreviewWindows': strings(12), 'treasure.checkWindows': strings(12),
  'treasure.shipTypes': {...strings(3),values:['ORANGE','PURPLE','BLUE']},
  'treasure.fallbackShipTypes': {...strings(2),values:['PURPLE','BLUE']}, 'treasure.fallbackWindows': strings(12),
  'treasure.rewardItems': strings(100), 'treasure.rewardMatchMode': { kind:'choice', values:['any','all','multiple'] },
  'treasure.rewardMinHits': int(100, 1), 'treasure.avoidNames': strings(30),
  'treasure.minDurabilityPercent': int(100), 'treasure.petrolReserve': int(), 'treasure.maxProgress': int(100, 1),
  'treasure.personalProgressLimit': int(100),
  'treasure.dailyDispatchLimit': int(1000), 'treasure.checkEverySeconds': int(300, 5),
  'treasure.marchTargetSeconds': int(3600), 'treasure.returnTargetSeconds': int(3600), 'treasure.dailyDiamondLimit': int(),
  'treasure.repairSpeedUpWaitSeconds': int(60), 'treasure.marchSpeedUpWaitSeconds': int(60),
  'treasure.fleetSpeedLimits': { kind: 'fleetSpeedLimits' },
  'treasure.avoidPlayerIds': strings(100), 'treasure.participationMode': { kind: 'choice', values: ['untilFull', 'always'] },
  'treasure.maxRepairCost': int(10000000), 'treasure.dailyRepairPetrolLimit': int(100000000),
  'cityWar.fleetIds': strings(10), 'cityWar.fleetRoles': { kind: 'fleetChoices', values: ['inherit', 'attack', 'defence'] },
  'cityWar.mode': { kind: 'choice', values: ['legacy', 'off', 'attack', 'defence', 'follow'] },
  'cityWar.fleetModes': { kind: 'fleetChoices', values: ['inherit', 'attack', 'defence', 'follow'] },
  'cityWar.followPlayerId': { kind: 'text', max: 19 },
  'cityWar.followDefault': { kind: 'choice', values: ['off', 'same'], pattern: followFleetIdPattern },
  'cityWar.fleetFollow': { kind: 'fleetChoices', values: ['inherit', 'off', 'same'], pattern: followFleetIdPattern },
  'cityWar.fleetTargets': { kind: 'fleetTargets' },
  'cityWar.fleetSpeedLimits': { kind: 'fleetSpeedLimits' },
  'cityWar.targetMode': { kind: 'choice', values: ['alliance', 'selected'] },
  'cityWar.targetPriority': { kind: 'choice', values: ['fewestAllied', 'original'] },
  'cityWar.defenceTargetMode': { kind: 'choice', values: ['alliance', 'selected'] },
  'cityWar.defenceTargetPriority': { kind: 'choice', values: ['fewestAllied', 'original'] },
  'cityWar.defenceCityRefs': strings(100),
  'cityWar.cityRefs': strings(100), 'cityWar.repairBelowPercent': int(100, 1), 'cityWar.petrolReserve': int(),
  'cityWar.repairSpeedUpWaitSeconds': int(60), 'cityWar.dispatchTargetSeconds': int(86400, 1), 'cityWar.dispatchSpeedUpWaitSeconds': int(60),
  'cityWar.returnTargetSeconds': int(86400, 1),
  'cityWar.nativeCount': int(1000, -1), 'cityWar.maxRepairCost': int(10000000), 'cityWar.dailyPetrolLimit': int(100000000),
  'cityWar.dailyDispatchLimit': int(1000, 1), 'cityWar.checkEverySeconds': int(300, 5),
  'forge.buildingIds': strings(10), 'forge.recipeIds': strings(100), 'forge.materialReserve': int(),
  'forge.universalReserve': int(), 'forge.goldReserve': int(), 'forge.dailyLimit': int(1000, 1),
  'forge.dailyGoldLimit': int(1000000000, 1), 'forge.checkEverySeconds': int(300, 10),
  'antique.activateQualities': { ...strings(4), values: ['BLUE', 'PURPLE', 'ORANGE', 'RED'] },
  'antique.starQualities': { ...strings(4), values: ['BLUE', 'PURPLE', 'ORANGE', 'RED'] },
  'antique.suitQualities': { ...strings(4), values: ['BLUE', 'PURPLE', 'ORANGE', 'RED'] },
  'antique.targetStar': int(25), 'antique.targetMasterLevel': int(100), 'antique.goldReserve': int(),
  'antique.dailyGoldLimit': int(100000000), 'antique.maxActions': int(100, 1), 'antique.checkEverySeconds': int(3600, 10),
  'guildShip.mode': { kind: 'choice', values: ['red-first', 'big-only', 'always', 'small-medium'] },
  'guildShip.redReserveBeforeMinutes':int(1440,1),'guildShip.redArrivalBufferSeconds':int(600),
  'guildShip.redShipWaitMinutes': int(360, 0), 'guildShip.minJelly': int(),
  'guildShip.checkEverySeconds': int(3600, 5),
  'guildShip.rewardIncludes': strings(20), 'guildShip.blockedMaterials': strings(50),
  'snowball.multiplier': int(10, 1), 'snowball.keepStamina': int(), 'snowball.maxSteps': int(500, 1),
  'snowball.width': { kind: 'choice', values: ['350', '2200', '9500'] },
};
for (const path of militaryFields) {
  if (constraints[path]) constraints['military.' + militaryOptionKey(path)] = constraints[path];
}

export function pirateFirstWaitMs(minutes) {
  const { min, max } = constraints['pirateHunt.resultWaitMinutes'];
  const wait = Number.isSafeInteger(minutes) && minutes >= min && minutes <= max ? minutes : DEFAULT_SETTINGS.pirateHunt.resultWaitMinutes;
  return wait * 60_000;
}

export class SettingsError extends Error {
  constructor(errors) {
    super(Object.values(errors)[0] || '设置不合法');
    this.name = 'SettingsError';
    this.fields = errors;
  }
}

const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const copy = (value) => structuredClone(value);
export function defaultSettings() { return copy(DEFAULT_SETTINGS); }

// 兼容上游已有的快捷开关。未保存细化配置时，执行仍沿用上游行为。
const nativeFields = {
  trialPaidSweep: ['trials.paid'], trialAdSweep: ['trials.ads'],
  diveEnhance: ['gather.upgradeDiving'], autoDive: ['gather.diving'], salvageEnhance: ['gather.upgradeSalvage'],
  autoSalvage: ['gather.salvage'], autoFish: ['gather.fishing'], fishEnhance: ['gather.upgradeFishing'],
  floaters: ['gather.floaters'], antiqueFloaters: ['gather.antiqueFloaters'], cargo: ['cargo.enabled'], farm: ['farm.enabled'],
  collect: ['building.collect', 'factory.gain'], finishUpgrade: ['building.finish'], build: ['building.build'],
  buildSupply: ['building.supply'],
  upgrade: ['building.upgrade'], finishOrder: ['resident.enabled'], startProduce: ['factory.produce'],
  speedUp: ['building.speedUp', 'factory.speedUp'], denyOrder: ['resident.reroll'], paidGold: ['gold.enabled'],
  dailyRewards: ['dailies.claimTasks'], chests: ['dailies.claimDailyChest', 'dailies.claimWeeklyChest'], gift: ['dailies.claimGift'],
  tasks: ['loop.tasks', 'resident.rewards'],
};
export function applyNativeTask(settings, key, enabled) {
  const result = copy(settings);
  if (Object.hasOwn(result.schedule, key)) result.schedule[key] = enabled;
  for (const field of nativeFields[key] ?? []) { const [group, name] = field.split('.'); result[group][name] = enabled; }
  if (key === 'speedUp' && !enabled) {
    result.factory.speedUpSources = [];
    result.farm.speedUp = false;
    result.farm.speedUpAll = false;
  }
  return result;
}
export function settingsFromNative(tasks, { rounds = 0, everySeconds = 60, fishingGoldReserve = 10000 } = {}) {
  let result = defaultSettings();
  for (const [key, value] of Object.entries(taskSettings(tasks))) result = applyNativeTask(result, key, value);
  result.loop.rounds = rounds;
  result.loop.everySeconds = Math.max(1, Number.isSafeInteger(everySeconds) ? everySeconds : 60);
  result.gather.fishingGoldReserve = fishingGoldReserve;
  return result;
}

export function newAccountSettings(runtime = {}) {
  const tasks = Object.fromEntries(Object.keys(taskSettings()).map(key => [key, false]));
  const result = settingsFromNative(tasks, runtime);
  // 停用新账号的自动动作。策略、预算与保护条件沿用原默认值。
  const inactive = {
    loop: ['world', 'dailies'], building: ['enabled'], factory: ['enabled'], farm: ['harvest', 'autoPlant'],
    gather: ['enabled'], pet: ['claim'], heroes: ['enabled', 'level', 'star', 'skill'], dailies: ['enabled'],
    tasks: ['main', 'branch', 'achievements'], treasure: ['autoJoin', 'repeatAttack', 'autoRepair'], cityWar: ['autoRepair'],
    guildShip: ['autoCrew'], blindBox: ['claimReward'], ultra: ['claimReward'], expedition: ['claimReward'],
    weekMerchant: ['claimReward'], heroRaidAuto: ['claimRewards'], limitedBoss: ['claimRewards'],
  };
  for (const [group, keys] of Object.entries(inactive)) for (const key of keys) result[group][key] = false;
  result.heroExtra.useHeroList = true;
  return result;
}
export function nativeTaskValues(settings, current) {
  const result = { ...current, ...settings.schedule };
  for (const [key, fields] of Object.entries(nativeFields)) result[key] = fields.some(field => { const [group, name] = field.split('.'); return settings[group][name]; });
  result.startProduce = settings.factory.produce || settings.factory.cooperateNative;
  result.speedUp = settings.building.speedUp || settings.factory.speedUp || settings.farm.speedUp || settings.farm.speedUpAll === true || settings.factory.speedUpSources.length > 0;
  return result;
}

export function hasExtraWork(settings) {
  if (settings?.military?.enabled && settings.activityAutomation?.military !== false) return true;
  if (settings?.appointments?.enabled || settings?.guildShip?.enabled) return true;
  if (settings?.mainlineAuto?.enabled || settings?.pirateHunt?.autoAdvance) return true;
  if (settings?.heroTickets?.enabled) return true;
  if (settings?.loop?.world && settings?.homeland?.enabled) return true;
  return !!settings && (settings.weekMerchant?.enabled || settings.heroRaidAuto?.enabled || settings.welfareExtras?.enabled || settings.catcher?.enabled || settings.blindBox?.enabled || settings.ultra?.enabled || settings.snap?.enabled || settings.appoint?.enabled || settings.chipMine?.enabled || settings.limitedBoss?.enabled || settings.expedition?.enabled || settings.heroExtra?.enabled || settings.guildRecruit?.enabled || settings.guildFort?.enabled || settings.guildTech?.enabled || settings.trialAuto?.enabled || settings.leagueBattle?.enabled || settings.petRoom?.enabled || settings.guildMutual?.enabled || settings.antiqueTickets?.enabled || (settings.loop.world && (settings.museum.enabled || settings.museum.collectRevenue || settings.museum.upgrade || settings.museum.unlockCases || settings.events.enabled || settings.pet.enabled || (settings.gather.enabled !== false && settings.gather.keyOpen))) || (settings.loop.heroes && settings.heroes.enabled));
}
for (const key of Object.keys(guildMutualOptions)) {
  const rule = constraints['guildMutual.' + key];
  if (rule) constraints['guildMutualOnce.' + key] = key === 'askItems' ? strings(1) : rule;
}

function withGuildMutualDefaults(input) {
  if (!plain(input)) return input;
  const legacy = input.guildMutual;
  const previous = Object.hasOwn(input, 'guildMutualOnce') ? input.guildMutualOnce : Object.fromEntries(
    Object.entries(guildMutualOptions).map(([key, value]) => [key, plain(legacy) && Object.hasOwn(legacy, key) ? legacy[key] : value]),
  );
  const once = plain(previous) ? {
    ...guildMutualOnceOptions,
    memberId:previous.mode === 'selected' && Array.isArray(previous.memberIds) && previous.memberIds.length === 1 ? previous.memberIds[0] : '',
    itemId:previous.askMode === 'manual' && Array.isArray(previous.askItems) && previous.askItems.length === 1 ? previous.askItems[0] : '',
    ...previous,
  } : previous;
  if (!plain(legacy)) return { ...input, guildMutualOnce: once };
  return { ...input, guildMutualOnce: once, guildMutual: {
    ...guildMutualLaunch,
    giftEnabled: legacy.target > 0,
    claimEnabled: legacy.enabled === true || legacy.askEnabled === true,
    mutualMode: legacy.askEnabled === true && legacy.askMode === 'season' ? 'exchange' : 'custom',
    ...legacy,
  } };
}

function shopSweepError(value, shop) {
  const paid = shop !== 'ad';
  const fields = paid ? ['enabled','times','budgets','rules'] : ['times','rules'];
  if (!plain(value) || Object.keys(value).some(key => !fields.includes(key)) || paid && typeof value.enabled !== 'boolean')
    return '商店扫货设置无效';
  const { times, budgets, rules } = value;
  if (!Array.isArray(times) || times.length > 24 || times.some(minute => !Number.isInteger(minute) || minute < 0 || minute >= 1440)
    || new Set(times).size !== times.length) return '扫货时间不能重复，每天最多设置 24 个时间点';
  const itemId = id => typeof id === 'string' && id.length <= 120 && !!id && id === id.trim()
    && !/[\p{Cc}\p{Bidi_Control}]/u.test(id) && !['__proto__','constructor','prototype'].includes(id);
  if (paid && (!plain(budgets) || Object.keys(budgets).length > 100 || Object.entries(budgets).some(([id, limit]) =>
    !itemId(id) || !Number.isSafeInteger(limit) || limit < 0 || limit > 1_000_000_000)))
    return '每日货币额度必须是 0–1000000000 之间的整数';
  if (!Array.isArray(rules) || rules.length > 100 || rules.some(row => !plain(row)
    || Object.keys(row).some(key => !['id','itemId','quantity'].includes(key))
    || !Number.isSafeInteger(row.id) || row.id <= 0 || !itemId(row.itemId)
    || !Number.isSafeInteger(row.quantity) || row.quantity < 1 || row.quantity > 10000)
    || new Set(rules.map(row => row.id)).size !== rules.length)
    return '商品不可重复，每日份数必须是 1–10000 之间的整数';
  return '';
}

export function settingsUiRules() {
  return { controlFields: idleControlFields, controlGroups: Object.fromEntries(automationControls.flatMap(c=>c.fields.map(path=>[path,c.idleGroup??c.group]))), mappedTasks: Object.keys(nativeFields),
    numbers: Object.fromEntries(Object.entries(constraints).filter(([, rule]) => rule.kind === 'number').map(([key, rule]) => [key, { min: rule.min, max: rule.max }])) };
}

export function validateSettings(input, { partial = false, catalog = null } = {}) {
  const errors = Object.create(null);
  const output = defaultSettings();
  if (!plain(input)) throw new SettingsError({ settings: '配置必须是 JSON 对象' });
  input = withGuildMutualDefaults(input);
  for (const group of Object.keys(input)) if (!Object.hasOwn(DEFAULT_SETTINGS, group)) errors[group] = `不支持的设置分组：${group}`;
  for (const [group, defaults] of Object.entries(DEFAULT_SETTINGS)) {
    if (group === 'lineups') {
      if (Object.hasOwn(input, group)) {
        try { output.lineups = validateLineupSettings(input[group]); }
        catch (error) { errors.lineups = error.message; }
      }
      continue;
    }
    if (!Object.hasOwn(input, group)) { if (!partial && !['mainlineAuto','military','discountShop','shopSweep','heroTickets','afk','homeland','guildTech'].includes(group)) errors[group] = `缺少设置分组：${group}`; continue; }
    if (!plain(input[group])) { errors[group] = `${group} 必须是对象`; continue; }
    for (const key of Object.keys(input[group])) if (!Object.hasOwn(defaults, key)) errors[`${group}.${key}`] = `不支持的设置项：${group}.${key}`;
    for (const [key, initial] of Object.entries(defaults)) {
      const name = `${group}.${key}`;
      if (!Object.hasOwn(input[group], key)) {
        if (!partial && !settingsWithNewDefaults.has(name)) errors[name] = '缺少此设置项';
        continue;
      }
      const rawValue = input[group][key];
      const value = name==='forge.decomposeQualities' && Array.isArray(rawValue) ? rawValue.filter(q=>q!=='GREEN') : rawValue;
      const rule = constraints[name];
      if (typeof initial === 'boolean') {
        if (typeof value !== 'boolean') errors[name] = '开关值必须为 true 或 false';
        else output[group][key] = value;
      } else if (rule?.kind === 'number') {
        if (!Number.isSafeInteger(value) || value < rule.min || value > rule.max) errors[name] = `请输入 ${rule.min}–${rule.max} 之间的整数`;
        else output[group][key] = value;
      } else if (rule?.kind === 'factoryRefillRules') {
        const validName = name => typeof name === 'string' && name.trim() === name && name.length > 0 && name.length <= 120;
        const validQuantity = amount => Number.isSafeInteger(amount) && amount >= 0 && amount <= 100000;
        if (!Array.isArray(value) || value.length > 200 || value.some(row => !plain(row) ||
          !validName(row.buildingId) || !validName(row.productId) || !validQuantity(row.trigger) ||
          (row.target !== null && (!validQuantity(row.target) || row.target <= row.trigger))) ||
          new Set(value.map(row => JSON.stringify([row.buildingId,row.productId]))).size !== value.length) {
          errors[name] = '请选择不同的工厂产物，补至库存须高于触发库存，留空为仓容上限';
        } else output[group][key] = value.map(({buildingId,productId,trigger,target}) => ({buildingId,productId,trigger,target}));
      } else if (rule?.kind === 'fieldRatio') {
        if (!Array.isArray(value) || value.length !== 3 || value.some(weight => !Number.isFinite(weight) || weight < 0 || weight > 100) || !value.some(Boolean))
          errors[name] = '工厂、绿洲、油罐的比例须在 0–100 之间，至少一项大于 0';
        else output[group][key] = [...value];
      } else if (rule?.kind === 'choice') {
        if (!rule.values.includes(value) && !(typeof value === 'string' && rule.pattern?.test(value))) errors[name] = '请选择有效选项';
        else output[group][key] = value;
      } else if (rule?.kind === 'text') {
        if (typeof value !== 'string' || value !== value.trim() || value.length > rule.max) errors[name] = '请选择有效选项';
        else output[group][key] = value;
      } else if (rule?.kind === 'fleetChoices') {
        const validChoice = choice => rule.values.includes(choice) || (typeof choice === 'string' && rule.pattern?.test(choice)) ||
          (rule.multiple && Array.isArray(choice) &&
          new Set(choice).size === choice.length && choice.every(option => option !== 'inherit' && rule.values.includes(option)));
        if (!plain(value) || Object.keys(value).length > 10 ||
            Object.entries(value).some(([id, choice]) => !/^[1-9]\d*远征船$/.test(id) || !validChoice(choice)))
          errors[name] = '每支舰队只能使用有效的策略选项';
        else output[group][key] = rule.multiple ? copy(value) : { ...value };
      } else if (rule?.kind === 'fleetTargets') {
        if (!plain(value) || Object.keys(value).length > 10 || Object.entries(value).some(([id, targets]) =>
          !/^[1-9]\d*远征船$/.test(id) || !plain(targets) || Object.entries(targets).some(([direction, ref]) =>
            !['attack', 'defence'].includes(direction) || typeof ref !== 'string' || !/^[1-9]\d{0,3}:[1-9]\d{0,5}$/.test(ref)))) {
          errors[name] = '逐队目标必须使用有效舰队和城市选项';
        } else output[group][key] = copy(value);
      } else if (rule?.kind === 'fleetSpeedLimits') {
        if (!plain(value) || Object.keys(value).length > 10 || Object.entries(value).some(([id, limits]) =>
          !/^[1-9]\d{0,8}远征船$/.test(id) || !plain(limits) || Object.entries(limits).some(([mode, amount]) =>
            !['repair', 'dispatch', 'repairSingle', 'dispatchSingle'].includes(mode) || !Number.isSafeInteger(amount) || amount < 0 || amount > 1_000_000_000))) {
          errors[name] = '逐队单次和每日额度必须为 0–1000000000 的整数';
        } else output[group][key] = copy(value);
      } else if (rule?.kind === 'list') {
        if (!Array.isArray(value) || value.length > rule.max || value.some(v => typeof v !== 'string' || !v.trim() || v.length > 120) || new Set(value).size !== value.length) errors[name] = '选项必须为不重复的有效列表';
        else if (rule.values && value.some(v => !rule.values.includes(v))) errors[name] = '列表中含有不支持的选项';
        else output[group][key] = [...value];
      } else if (rule?.kind === 'shopSweep') {
        const reason = shopSweepError(value, rule.shop);
        if (reason) errors[name] = reason;
        else output[group][key] = copy(value);
      } else if (rule?.kind === 'shopRules') {
        const validLimit = (value, max) => value === null || Number.isSafeInteger(value) && value >= 0 && value <= max;
        if (!Array.isArray(value) || value.length > 100 || value.some(row => !plain(row)
          || Object.keys(row).some(k => !['id','maxPercent','maxDiamonds'].includes(k))
          || typeof row.id !== 'string' || !row.id.trim() || row.id.trim() !== row.id || row.id.length > 120
          || !validLimit(row.maxPercent,100) || !validLimit(row.maxDiamonds,1000000000)
          || row.maxPercent === null && row.maxDiamonds === null) || new Set(value.map(row=>row.id)).size !== value.length)
          errors[name] = '商品不可重复，每项须填写折后百分比或单份钻石上限';
        else output[group][key] = copy(value);
      } else if (rule?.kind === 'crops') {
        if (!Array.isArray(value) || value.length > 100) errors[name] = '作物列表不合法';
        else {
          const ids = new Set();
          for (const row of value) {
            if (!plain(row) || Object.keys(row).some(k => !['id', 'target'].includes(k)) || typeof row.id !== 'string' || !row.id.trim() || row.id.length > 120 || ids.has(row.id) || !Number.isSafeInteger(row.target) || row.target < 0 || row.target > 100000) { errors[name] = '作物不能重复，备货数量必须是 0–100000 的整数'; break; }
            ids.add(row.id);
          }
          if (!errors[name]) output[group][key] = copy(value);
        }
      }
    }
  }
  if (output.discountShop.enabled && !output.discountShop.rules.length) errors['discountShop.rules'] = '请至少添加一项折扣购买规则';
  for (const { id } of scheduledShops) {
    const policy = output.shopSweep[id];
    if (policy.enabled && (!policy.times.length || !policy.rules.length)) errors['shopSweep.' + id] = '开启定时扫货前，请选择每日扫货时间并添加商品';
  }
  if(output.heroRaidAuto.raidIds.some(v=>! /^[1-9]\d*$/.test(v))||output.heroRaidAuto.enabled&&!output.heroRaidAuto.raidIds.length)errors['heroRaidAuto.raidIds']='必须明确选择有效限时英雄活动';
  output.appointments.priorities=normalizeAppointmentPriorities(output.appointments.priorities);
  if(output.appoint.enabled&&!output.appoint.priority.length)errors['appoint.priority']='请选择活动优先顺序';
  if(['petEffects','forgeEffects','farmEffects','weekOrderEffects'].some(k=>output.appoint[k].length!==7))errors['appoint.petEffects']='委任预设必须保留全部七类效果组，只调整顺序';
  if(output.expedition.buffIds.some(v=>! /^[1-9]\d{0,8}$/.test(v)))errors['expedition.buffIds']='请输入有效远征增益编号';
  try {
    const presets = output.lineups.presets;
    expeditionFormations(presets, output.expedition.presetIds.filter(id => presets.some(row => row.id === id)));
  } catch (error) { errors['expedition.presetIds'] = error.message; }
  for(const name of ['chipMine','limitedBoss','pirateRoutine']){if(output[name].fleetIds.some(v=>! /^[1-9]\d*远征船$/.test(v)))errors[name+'.fleetIds']='请选择有效舰队';if(output[name].enabled&&!output[name].fleetIds.length)errors[name+'.fleetIds']='必须明确选择参与舰队';}
  if(output.pirateRoutine.types.some(v=>! /^[1-9]\d*$/.test(v))||output.pirateRoutine.enabled&&!output.pirateRoutine.types.length)errors['pirateRoutine.types']='必须明确选择有效海盗类型';
  for(const key of ['attackPlayerIds','chasePlayerIds','protectedPlayerIds'])if(output.chipMine[key].some(v=>! /^[1-9]\d{0,18}$/.test(v)||BigInt(v)>(1n<<63n)-1n))errors['chipMine.'+key]='请输入精确角色ID';
  for (const key of mineNameFields) {
    const names = output.chipMine[key].map(mineRoleName);
    if (names.some(name => !name) || new Set(names).size !== names.length) errors['chipMine.' + key] = '请逐行填写完整且不重复的玩家名称';
    else output.chipMine[key] = names;
  }
  if(output.chipMine.protectedGuildIndices.some(v=>! /^[1-9]\d{0,2}$/.test(v)))errors['chipMine.protectedGuildIndices']='请输入1至999的阵营编号';
  if(output.chipMine.chase&&!output.chipMine.chasePlayerNames.length&&!output.chipMine.chasePlayerIds.length)errors['chipMine.chasePlayerNames']='请填写追踪的玩家名称';
  if(output.chipMine.gridIds.some(v=>! /^[1-9]\d{0,8}$/.test(v)))errors['chipMine.gridIds']='请输入有效矿区编号';
  if (output.chipMine.enabled && !output.chipMine.gridIds.length && output.chipMine.fleetIds.some(id =>
    (output.chipMine.fleetMineQuality[id] ?? 'inherit') === 'inherit'))
    errors['chipMine.gridIds']='按指定矿区执行的舰队需要至少选择一个矿区';
  if (output.heroExtra.enabled && !(output.heroExtra.useHeroList ? output.heroes.heroIds : output.heroExtra.heroIds).length) {
    errors[output.heroExtra.useHeroList ? 'heroes.heroIds' : 'heroExtra.heroIds'] = '请选择专项养成使用的英雄名单';
  }
  for (const name of ['guildRecruit', 'guildFort']) {
    if (output[name].cityRefs.some(v => !/^[1-9]\d{0,3}:[1-9]\d{0,5}$/.test(v))) errors[name + '.cityRefs'] = '请选择有效城市';
  }
  if (output.guildFort.enabled && !output.guildFort.cityRefs.length) errors['guildFort.cityRefs'] = '请选择可操作的本盟城市';
  if(output.guildFort.enabled&&!output.guildFort.materials.length)errors['guildFort.materials']='请明确选择可捐材料';
  if(output.guildTech.targets.some(r=>!/^\d{1,12}$/.test(r.id)||Number(r.id)<1||String(Number(r.id))!==r.id))errors['guildTech.targets']='请选择有效的联盟科技';
  if(output.trialAuto.targets.some(r=>!['1','2','3'].includes(r.id)))errors['trialAuto.targets']='请选择有效试炼副本';
  for(const name of ['levels','grades'])if(output.petRoom[name].some(r=>! /^[1-9]\d*宠物战备室$/.test(r.id) || r.target>(name==='levels'?1000:100)))errors['petRoom.'+name]='请选择有效战备室和目标';
  if(output.petRoom.levelUids.some(id=>!/^[1-9]\d{0,19}$/.test(id)))errors['petRoom.levelUids']='请选择有效的海兽';
  for (const group of ['guildMutual', 'guildMutualOnce']) {
    const options = output[group];
    for (const field of ['nameIncludes', 'nameExcludes'])
      if (options[field].some(v => v.length > 40 || v !== v.trim() || /[\r\n\u0000-\u001f]/.test(v))) errors[group + '.' + field] = '昵称关键词不能超过40字或包含换行';
    if ([...options.memberIds, ...options.blockedMemberIds].some(v => !/^[1-9]\d{0,18}$/.test(v) || BigInt(v) > (1n << 63n) - 1n)) errors[group + '.memberIds'] = '请输入完整角色ID';
    if (options.enabled && options.automationMode === 'mixed' && options.giftEnabled && options.target > 0 && options.mode === 'selected' && !options.memberIds.length) errors[group + '.memberIds'] = '指定盟友模式至少选择一人';
  }
  const onceAlly = output.guildMutualOnce.memberId;
  if (onceAlly && (!/^[1-9]\d{0,18}$/.test(onceAlly) || BigInt(onceAlly) > (1n<<63n)-1n)) errors['guildMutualOnce.memberId'] = '请选择一位本盟盟友';
  if (output.guildMutual.enabled && output.guildMutual.automationMode === 'single') {
    if (!onceAlly) errors['guildMutualOnce.memberId'] = '单一互助需要选定一位盟友';
    if (!output.guildMutualOnce.itemId) errors['guildMutualOnce.itemId'] = '单一互助需要选定一种物品';
    if (!output.guildMutualOnce.giftCount && !output.guildMutualOnce.claimCount)
      errors['guildMutualOnce.giftCount'] = '赠送和领取数量至少有一项大于 0';
  }
  if(output.forge.decompose && !output.forge.decomposeQualities.length)errors['forge.decomposeQualities']='请选择可自动分解的装备品质';
  if(output.pet.release && !output.pet.releaseQualities.length)errors['pet.releaseQualities']='请选择可自动放生的海兽品质';
  if (output.antique.enabled && ![output.antique.activate, output.antique.star, output.antique.master, output.antique.suit].some(Boolean)) errors['antique.enabled'] = '请至少开启一项藏品养成动作';
  if (output.antique.activate && !output.antique.activateQualities.length) errors['antique.activateQualities'] = '请选择自动激活的藏品品质';
  if (output.antique.star && !output.antique.starQualities.length) errors['antique.starQualities'] = '请选择自动升星的藏品品质';
  if (output.antique.suit && !output.antique.suitQualities.length) errors['antique.suitQualities'] = '请选择自动升级的藏品套装品质';
  if (['cityWar','pirateHunt','treasure','radar'].some(k=>!output.fleetDispatch.priority.includes(k))) errors['fleetDispatch.priority']='请保留全部任务，只调整顺序';
  for(const key of ['worldBoss','follow'])if(!output.fleetDispatch.priority.includes(key))output.fleetDispatch.priority.push(key);
  for(const key of ['limitedBoss','chipMine'])if(output[key].enabled&&!output.fleetDispatch.priority.includes(key))output.fleetDispatch.priority.push(key);
  if (output.resources.fieldUpgradeFleetIds.some(id => !/^[1-9]\d*远征船$/.test(id)))
    errors['resources.fieldUpgradeFleetIds'] = '请选择有效的远征舰队';
  if (output.pirateHunt.fleetIds.some(value=>! /^[1-9]\d*远征船$/.test(value))) errors['pirateHunt.fleetIds']='请选择有效的海盗首杀舰队';
  else if (output.pirateHunt.autoAdvance && !output.pirateHunt.fleetIds.length) errors['pirateHunt.fleetIds']='请先在配置中选择随挂机首杀的舰队';
  if (output.pirateHunt.types.some(value=>! /^[1-9]\d*$/.test(value))) errors['pirateHunt.types']='请选择有效的海盗类型';
  if (![1,5,10,50].includes(output.eventActions.compassDrawCount)) errors['eventActions.compassDrawCount']='请选择1、5、10或50次';
  if (output.farm.autoPlant && output.farm.customPlant) errors['farm.customPlant'] = '自动种植和自定义种植只能开启一种';
  if (output.factory.speedUpSources.some(source => !output.factory.demandPriority.includes(source))) errors['factory.speedUpSources'] = '加速来源必须保留在需求优先级列表中';
  if (output.farm.customPlant && !output.farm.crops.length) errors['farm.crops'] = '启用自定义种植前，请至少添加一种作物';
  if (output.pet.enabled && output.pet.breed && !output.pet.species.length) errors['pet.species'] = '启用自动培育前，请选择培育种类';
  if (output.treasure.enabled && !output.treasure.autoJoin && !output.treasure.follow && !output.treasure.fallbackEnabled)
    errors['treasure.autoJoin'] = '请开启自动参加、跟随或中小货轮兜底';
  if (output.treasure.enabled && !output.treasure.fleetIds.length) errors['treasure.fleetIds'] = '请明确选择参与巨轮的舰队，空名单不会派遣';
  if (output.treasure.follow && !output.treasure.followNames.length && !output.treasure.followPlayerIds.length && !errors['treasure.followNames'] && !errors['treasure.followPlayerIds']) errors['treasure.followNames'] = '开启跟随前，请添加玩家完整昵称或角色ID';
  for (const field of ['followNames', 'chasePreviewNames', 'avoidNames']) if (output.treasure[field].some(value => value !== value.trim() || value.length > 40 || /[\r\n\u0000-\u001f]/.test(value))) errors['treasure.' + field] = '请输入不重复的完整昵称，每项不超过40字符，不含首尾空格或换行';
  for (const field of ['chasePreviewWindows', 'checkWindows', 'fallbackWindows']) {
    if (output.treasure[field].some(value => !dailyWindowPattern.test(value))) errors['treasure.' + field] = '每行一个北京时间时段，格式如 22:00-01:00';
  }
  if (output.treasure.checkWindowEnabled && !output.treasure.checkWindows.length) errors['treasure.checkWindows'] ||= '开启限时检查后请至少填写一个时段';
  for (const field of ['followPlayerIds', 'avoidPlayerIds']) if (output.treasure[field].some(value => !/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > (1n << 63n) - 1n)) errors['treasure.' + field] = '角色ID必须为完整的正整数文本，不能使用科学计数法';
  if (output.treasure.fleetIds.some(value => !/^[1-9]\d*远征船$/.test(value))) errors['treasure.fleetIds'] = '请选择有效的远征舰队';
  const war = output.cityWar;
  const legacy = war.mode === 'legacy';
  const fleetModes = new Map(war.fleetIds.map(id => [id, cityWarFleetMode(war, id)]));
  const legacyOrdinaryFleets = war.fleetIds.filter(id => fleetModes.get(id) === 'legacy' && !cityWarFollowFleet(war, id));
  const legacyRole = id => war.fleetModes[id] === 'inherit' ? undefined : war.fleetRoles[id];
  if (war.fleetIds.some(value => !/^[1-9]\d*远征船$/.test(value))) errors['cityWar.fleetIds'] = '请选择有效的远征舰队';
  const needsFollowPlayer = (legacy && war.followEnabled && war.fleetIds.length > 0) || [...fleetModes.values()].includes('follow');
  if ((needsFollowPlayer || war.followPlayerId) &&
      (!/^[1-9]\d{0,18}$/.test(war.followPlayerId) || BigInt(war.followPlayerId) > (1n << 63n) - 1n))
    errors['cityWar.followPlayerId'] = '请选择一位本盟盟友';
  const explicitCityFleets = war.fleetIds.filter(id => ['attack','defence'].includes(war.fleetModes[id]));
  if (explicitCityFleets.some(id => !war.fleetTargets[id]?.[war.fleetModes[id]]))
    errors['cityWar.fleetTargets'] ||= '请为每支单独设定攻守的舰队选择目标城市';
  const needsGlobalCity = (direction, opposite, legacyEnabled) =>
    war.fleetIds.some(id => fleetModes.get(id) === direction && war.fleetModes[id] !== direction) ||
    legacyEnabled && legacyOrdinaryFleets.some(id =>
      legacyRole(id) !== opposite && (legacyRole(id) !== direction || !war.fleetTargets[id]?.[direction]));
  const needsGlobalAttack = war.targetMode === 'selected' && needsGlobalCity('attack', 'defence', legacy && war.enabled);
  const needsGlobalDefence = war.defenceTargetMode === 'selected' && needsGlobalCity('defence', 'attack', legacy && war.defenceEnabled);
  if (needsGlobalAttack && !war.cityRefs.length)
    errors['cityWar.cityRefs'] = '沿用全局目标的进攻舰队需要至少一座全局城市';
  if (output.cityWar.cityRefs.some(value => !/^[1-9]\d{0,3}:[1-9]\d{0,5}$/.test(value))) errors['cityWar.cityRefs'] = '城市选项必须包含有效场景和城市编号';
  if (needsGlobalDefence && !war.defenceCityRefs.length)
    errors['cityWar.defenceCityRefs'] = '沿用全局目标的防守舰队需要至少一座全局城市';
  if (output.cityWar.defenceCityRefs.some(value => !/^[1-9]\d{0,3}:[1-9]\d{0,5}$/.test(value)))
    errors['cityWar.defenceCityRefs'] = '防守城市必须包含有效场景和城市编号';
  if (output.forge.enabled && !output.forge.buildingIds.length) errors['forge.buildingIds'] = '请选择装备锻造工厂';
  if (output.forge.enabled && !output.forge.claimOnly && !output.forge.recipeIds.length) errors['forge.recipeIds'] = '请选择至少一种锻造配方';
  if (output.forge.recipeIds.some(value => !/^[1-9]\d{0,8}$/.test(value))) errors['forge.recipeIds'] = '请选择有效的锻造配方';
  if (catalog) {
    const collections = {
      'heroRaidAuto.raidIds':'heroRaidActivities','heroRaidAuto.blockedMaterials':'materials','weekMerchant.allowedMaterials':'materials','weekMerchant.blockedMaterials':'materials',
      'building.disabledTypes': 'buildings', 'factory.disabledTypes': 'factories', 'factory.blockedCollectionTypes': 'collectionBuildings', 'factory.speedUpItems': 'materials',
      'resident.blockedMaterials': 'materials', 'museum.factorMaterials': 'materials', 'museum.maps': 'maps',
      'heroes.heroIds': 'heroes', 'pet.species': 'petSpecies',
      'treasure.fleetIds': 'expeditionFleets', 'treasure.rewardItems': 'treasureRewards',
      'cityWar.fleetIds': 'expeditionFleets', 'cityWar.cityRefs': 'cityTargets', 'cityWar.defenceCityRefs': 'cityTargets',
      'chipMine.fleetIds':'expeditionFleets','limitedBoss.fleetIds':'expeditionFleets','radar.fleetIds':'expeditionFleets','worldBoss.fleetIds':'expeditionFleets',
      'resources.fieldUpgradeFleetIds':'expeditionFleets',
      'pirateHunt.fleetIds': 'expeditionFleets', 'pirateHunt.types': 'pirateTypes',
      'forge.buildingIds': 'forgeBuildings', 'forge.recipeIds': 'forgeRecipes',
      'guildShip.rewardIncludes': 'guildShipRewards', 'guildShip.blockedMaterials': 'materials',
    };
    const limitWarCatalog = !legacy || !war.fleetIds.length || Object.keys(war.fleetModes).length > 0 ||
      legacyOrdinaryFleets.length < war.fleetIds.length;
    for (const [name, collection] of Object.entries(collections)) {
      if (limitWarCatalog && name === 'cityWar.cityRefs' && !needsGlobalAttack) continue;
      if (limitWarCatalog && name === 'cityWar.defenceCityRefs' && !needsGlobalDefence) continue;
      const [group, key] = name.split('.');
      const options = collection === 'treasureRewards' ? catalog.treasureRewards ?? catalog.materials : catalog[collection];
      const allowed = new Set((options ?? []).map(v => String(v.value)));
      if (output[group][key].some(v => !allowed.has(v))) errors[name] = '包含当前游戏配置中不存在的选项，请重新选择';
    }
    const crops = new Set((catalog.crops ?? []).map(v => v.value));
    if (output.farm.crops.some(v => !crops.has(v.id))) errors['farm.crops'] = '包含当前游戏中不存在的作物';
    const cities = new Set((catalog.cityTargets ?? []).map(city => city.value));
    if (explicitCityFleets.some(id => {
      const ref = war.fleetTargets[id]?.[war.fleetModes[id]];
      return ref && !cities.has(ref);
    }) || legacyOrdinaryFleets.some(id => {
      const direction = legacyRole(id);
      const directionEnabled = direction === 'attack' && war.enabled || direction === 'defence' && war.defenceEnabled;
      if (limitWarCatalog && !directionEnabled) return false;
      const ref = war.fleetTargets[id]?.[direction];
      return ref && !cities.has(ref);
    }))
      errors['cityWar.fleetTargets'] = '逐队目标含当前游戏配置中不存在的城市，请重新选择';
  }
  if (Object.keys(errors).length) throw new SettingsError(errors);
  // 城战与巨轮的旧派遣加速同时控制往返。显式设置的回程值优先。
  for (const [group, outbound, target] of [['cityWar', 'dispatchSpeedUp', 'dispatchTargetSeconds'], ['treasure', 'marchSpeedUp', 'marchTargetSeconds']]) {
    if (!input[group]) continue;
    if (!Object.hasOwn(input[group], 'returnSpeedUp')) output[group].returnSpeedUp = output[group][outbound];
    if (!Object.hasOwn(input[group], 'returnTargetSeconds')) output[group].returnTargetSeconds = output[group][target];
  }
  if (input.military?.cityAllowDiamonds === true) {
    // 旧总授权只继承当时通过普通城战开关授权的加速方式。
    if (!Object.hasOwn(input.military, 'cityRepairAllowDiamonds')) output.military.cityRepairAllowDiamonds = output.cityWar.repairSpeedUp;
    if (!Object.hasOwn(input.military, 'cityDispatchAllowDiamonds')) output.military.cityDispatchAllowDiamonds = output.cityWar.dispatchSpeedUp;
  }
  if (input.military && !Object.hasOwn(input.military, 'cityReturnAllowDiamonds'))
    output.military.cityReturnAllowDiamonds = output.military.cityDispatchAllowDiamonds;
  output.schedule = nativeTaskValues(output, output.schedule);
  return output;
}

export function settingsCatalog(config, {guildAidSeason = 0} = {}) {
  const rows = name => config?.tables?.[name]?.data ?? [];
  const option = (value, label = value) => ({ value: String(value), label: String(label) });
  const unique = list => [...new Map(list.map(x => [x.value, x])).values()];
  const buildable = new Set(rows('BuildingUnlockCfg').map(r => r.buildingType));
  const buildings = unique(rows('BuildingCfg').filter(r => !buildable.size || buildable.has(r.buildingType)).map(r => option(r.buildingType, r.name || r.buildingType)));
  const counts = new Map();
  for (const item of buildings) counts.set(item.label, (counts.get(item.label) ?? 0) + 1);
  for (const item of buildings) if (counts.get(item.label) > 1) item.label += `（${item.value}）`;
  const factoryTypes = new Set(rows('BuildingProduceCfg').map(r => r.buildType));
  const refillFactories = rows('BuildingUnlockCfg').filter(row => factoryTypes.has(row.buildingType) && row.buildingId)
    .map(row => ({ ...option(row.buildingId), products:unique(rows('BuildingProduceCfg')
      .filter(recipe => recipe.buildType === row.buildingType && recipe.itemId)
      .map(recipe => option(recipe.itemId, config?.materialName?.(recipe.itemId) ?? recipe.itemId))) }));
  const collectionTypes = new Set([...factoryTypes, '农田']);
  for (const row of rows('BuildingUpgradeCfg')) if (row.product?.length) collectionTypes.add(row.buildingType);
  const materials = unique([...rows('ItemCfg').map(r => option(r.id, r.show_name || r.showName || r.name || r.id)), ...rows('ResourceCfg').map(r => option(r.id, r.show_name || r.id))]);
  const recruitTiers = kind => recruitRewardTiers(config,kind,guildAidSeason).map(row => option(row.times,'第 '+row.id+' 档 · '+row.times+' 次'));
  return {
    heroRecruitTiers:recruitTiers('hero'), antiqueRecruitTiers:recruitTiers('antique'),
    buildings, factories: buildings.filter(r => factoryTypes.has(r.value)), refillFactories,
    collectionBuildings: buildings.filter(r => collectionTypes.has(r.value)),
    materials, treasureRewards: treasureRewardOptions(config, materials),
    treasureShipTypes: [{value:'ORANGE',label:'万吨'},{value:'PURPLE',label:'中型'},{value:'BLUE',label:'小型'}],
    treasureFallbackTypes: [{value:'PURPLE',label:'中型'},{value:'BLUE',label:'小型'}],
    guildAidMaterials: guildAidMaterialOptions(config).filter(row => !guildAidSeason || row.season <= guildAidSeason),
    guildTechnologies: rows('GuildTechCfg').filter(row=>!guildAidSeason||row.season===guildAidSeason)
      .map(row=>option(row.techId,(!guildAidSeason?'S'+row.season+' · ':'')+row.type+' · '+row.name)),
    heroRaidActivities:rows('HeroRaidCfg').map(r=>option(r.id,r.name+'（'+r.id+'）')),
    petRooms:rows('BuildingUnlockCfg').filter(r=>r.buildingType==='宠物战备室').map(r=>option(r.buildingId,r.buildingId)),
    crops: rows('FarmlandPlantCfg').map(r => option(r.id)),
    maps: rows('MuseumExpeditionStageCfg').map(r => option(r.stageId, r.name)),
    museumFragments:[...new Set(rows('MuseumExpeditionRewardCfg').flatMap(row=>(row.randomRewards??[])
      .map(([id])=>id).filter(id=>typeof id==='string'&&id.endsWith('碎片'))))].map(id=>option(id,config?.materialName?.(id)??id)),
    heroes: rows('HeroCfg').filter(r => r.universalItemId || r.quality).map(r => option(r.id, r.showName || r.name || r.id)),
    petSpecies: unique(rows('PetBreedCfg').map(r => option(r.spId, rows('PetSpeciesCfg').find(s => s.id === r.spId || s.spId === r.spId)?.name || `海兽种类 ${r.spId}`))),
    radarTypes: [['pirate','击退海盗'],['collect','收集资源'],['refugee','解救难民'],['spy','城战试探'],['fixed','固定情报']].map(([value,label])=>option(value,label)),
    pirateTypes: unique(rows('WorldPirateCfg').map(r=>option(r.type,r.showName))),
    trialRaids: rows('TrialRaidCfg').map(r => option(r.raidId, r.title)),
    expeditionBuffs: unique(rows('ExpeditionBuffsCfg').filter(r => Number.isSafeInteger(r.buffId) && r.buffId > 0)
      .map(r => option(r.buffId, expeditionBuffName(r)))),
    expeditionRaids: unique(rows('ExpeditionRaidCfg').filter(r => Number.isSafeInteger(r.raidId) && r.raidId > 0)
      .map(r => option(r.raidId, expeditionRaidName(r))).filter(item => item.label)),
    demandSources: DEMAND_SOURCES.map(([value, label]) => option(value, label)),
    ultraLevels:[option('0','简单'),option('1','普通'),option('2','困难')],
    expeditionFleets: rows('BuildingUnlockCfg').filter(r => r.buildingType === '远征船' && /^[1-9]\d*远征船$/.test(r.buildingId)).map(r => option(r.buildingId, '远征舰队 ' + r.buildingId.replace('远征船', '') + ' 队')),
    cityTargets: Object.entries(config?.tables ?? {}).filter(([name]) => /^\d+_CityCfg$/.test(name)).flatMap(([name, table]) => (table.data ?? []).map(row => option(name.split('_')[0] + ':' + row.id, '场景' + name.split('_')[0] + ' · ' + row.name + '（' + row.id + '）'))),
    forgeBuildings: rows('BuildingUnlockCfg').filter(r => r.buildingType === '装备厂').map(r => option(r.buildingId, r.buildingId)),
    equipQualities: [['BLUE','蓝色'],['PURPLE','紫色'],['ORANGE','橙色'],['RED','红色']].map(([v,n])=>option(v,n)),
    petQualities: [['BLUE','蓝色'],['PURPLE','紫色'],['ORANGE','橙色'],['RED','红色']].map(([v,n])=>option(v,n)),
    antiqueQualities: [['BLUE','蓝色'],['PURPLE','紫色'],['ORANGE','橙色'],['RED','红色']].map(([v,n])=>option(v,n)),
    forgeRecipes: rows('BuildingEquipMakeCfg').map(r => option(r.makeId, r.type + ' · ' + (r.costItem ?? []).map(([id, num]) => (config?.materialName?.(id) || id) + '×' + num).join('、') + ' · 赛季' + r.season + '起')),
    guildShipRewards: [['水姆币','水姆币'],['RUBY','钻石'],['GOLD','金币'],['中级专武材料','中级专武材料'],['初级专武材料','初级专武材料'],['橙卡万能碎片','橙卡万能碎片'],['紫装材料自选包','紫装材料自选包'],['宠物经验','宠物经验'],['徽章经验','徽章经验'],['精铁','精铁']].map(([v,n])=>option(v,n)),
  };
}

export function accountKey(accountId) {
  if (typeof accountId !== 'string' || !accountId || accountId.length > 200 || ['__proto__', 'prototype', 'constructor'].includes(accountId)) throw new Error('账号标识不合法');
  return accountId;
}

export function loadAutomationSettings(accountId, { file = accountSettingsFile(accountId) } = {}) {
  const key = accountKey(accountId);
  const { store } = readSettingsSnapshot(file, target => ({ store:readJson(target, { version:1, accounts:{} }) }));
  checkSettingsStore(store);
  const present = Object.hasOwn(store.accounts, key), entry = present ? store.accounts[key] : null;
  if (present && store.version > 1 && !plain(entry)) throw incompatibleSettings(store.version, { settings:'账号配置条目不完整' });
  return readSettingsEntry(copy(entry), store.version);
}

const validSettingsVersion = version => Number.isSafeInteger(version) && version >= 1;

function incompatibleSettings(version, fields) {
  const error = new SettingsError(fields);
  const field = Object.keys(fields)[0] || 'settings';
  error.message = `配置版本 ${version} 无法安全兼容 · ${field} · ${error.message}`;
  error.code = 'SETTINGS_INCOMPATIBLE';
  return error;
}

function validSettingsStore(store) {
  return plain(store) && validSettingsVersion(store.version) && plain(store.accounts);
}

function checkSettingsStore(store) {
  if (validSettingsStore(store)) return;
  if (Number(store?.version) > 1) throw incompatibleSettings(store.version, validSettingsVersion(store.version)
    ? { accounts:'配置文件结构不完整' } : { version:'配置文件格式编号须为正整数' });
  throw new Error('设置文件格式不支持，未覆盖原文件');
}

// 每次读取先比较文件标识和时间。替换或原地改写后，下一次读取重新解析。
const settingsReadCache = new Map();
function readSettingsSnapshot(file, read) {
  const resolved = path.resolve(file), stamp = fileStamp(resolved);
  const cached = settingsReadCache.get(resolved);
  if (stamp !== null && cached?.stamp === stamp) {
    return { store:cached.store };
  }
  settingsReadCache.delete(resolved);
  const snapshot = read(resolved);
  if (stamp !== null && validSettingsStore(snapshot.store) && stamp === fileStamp(resolved)) {
    settingsReadCache.set(resolved,{ stamp,store:snapshot.store });
  }
  return snapshot;
}

function readRecoverableSettingsSnapshot(file) {
  const bytes = fs.readFileSync(file);
  try { return { bytes, store:JSON.parse(bytes.toString('utf8')) }; }
  catch { return { bytes }; }
}

function preserveExplicitSettings(input, output, field = '') {
  const keyOf = name => field ? field + '.' + name : name;
  if (plain(input) && plain(output) || Array.isArray(input) && Array.isArray(output) && input.length === output.length) {
    for (const name of Object.keys(input)) {
      if (!Object.hasOwn(output, name)) throw new SettingsError({ [keyOf(name)]:'当前版本无法保留此设置项' });
      preserveExplicitSettings(input[name], output[name], keyOf(name));
    }
  } else if (!Object.is(input, output)) {
    throw new SettingsError({ [field || 'settings']:'当前版本无法原样保留此设置值' });
  }
}

function compatibleSettings(input, version, options = {}) {
  try {
    const output = validateSettings(input, options);
    preserveExplicitSettings(input, output);
    return output;
  } catch (error) {
    throw incompatibleSettings(version, error.fields ?? { settings:'配置内容无法校验' });
  }
}

function entrySettingsVersion(entry, storeVersion) {
  const declared = entry?.settingsVersion ?? storeVersion;
  if (!validSettingsVersion(declared) || entry && Object.hasOwn(entry, 'settingsVersion') && !validSettingsVersion(entry.settingsVersion)) {
    throw incompatibleSettings(storeVersion, { settingsVersion:'账号配置格式编号须为正整数' });
  }
  return Math.max(storeVersion, declared);
}

function readSettingsEntry(entry, storeVersion = 1) {
  const version = entrySettingsVersion(entry, storeVersion);
  if (entry && version > 1 && (!plain(entry) || !Number.isSafeInteger(entry.revision) || entry.revision < 0 ||
    entry.recovery !== undefined && (!plain(entry.recovery) || typeof entry.recovery.id !== 'string' || typeof entry.recovery.message !== 'string'))) {
    throw incompatibleSettings(version, { revision:'账号配置修订号或恢复记录无效' });
  }
  const assignment = normalizeCityWarAssignment(entry?.cityWarAssignment);
  if (version > 1 && entry?.cityWarAssignment != null) {
    try { preserveExplicitSettings(entry.cityWarAssignment, assignment, 'cityWarAssignment'); }
    catch (error) { throw incompatibleSettings(version, error.fields); }
  }
  const settings = !entry ? defaultSettings() : version > 1
    ? compatibleSettings(entry.settings, version, { partial:true }) : validateSettings(entry.settings, { partial:true });
  return { settings, revision: entry?.revision ?? 0, savedAt: entry?.savedAt ?? null,
    ...(entry?.recovery ? { recovery: copy(entry.recovery) } : {}),
    ...(assignment ? { cityWarAssignment: assignment } : {}) };
}

const settingsIndexFile = file => file + '.saved.json';

function savedSettingsIndex(file) {
  const index = readJson(settingsIndexFile(file), { version:1, accounts:{} });
  if (index?.version !== 1 || !plain(index.accounts)) throw Error('设置保存记录无法读取，已保护原文件');
  return index;
}

export function loadRecoverableAutomationSettings(accountId, {
  file = accountSettingsFile(accountId), previouslySaved = false, knownAccounts = [],
} = {}) {
  const key = accountKey(accountId);
  const inspect = (useCache = true) => {
    let snapshot;
    try { snapshot = useCache ? readSettingsSnapshot(file, readRecoverableSettingsSnapshot) : readRecoverableSettingsSnapshot(file); }
    catch (error) {
      if (error.code !== 'ENOENT') throw new Error('无法读取设置文件，已保护原文件', { cause:error });
      const saved = savedSettingsIndex(file).accounts;
      return previouslySaved || Object.hasOwn(saved, key)
        ? { missing:true, affected:[...knownAccounts.filter(id => Object.hasOwn(saved, id)), key] } : { entry:readSettingsEntry(null) };
    }
    const { bytes, store } = snapshot;
    if (!validSettingsStore(store)) {
      if (Number(store?.version) > 1) checkSettingsStore(store);
      return { bytes, affected:[...knownAccounts, key] };
    }
    if (!Object.hasOwn(store.accounts, key)) {
      const missing = previouslySaved || Object.hasOwn(savedSettingsIndex(file).accounts, key);
      if (missing && store.version > 1) throw incompatibleSettings(store.version, { accounts:'已保存的账号配置条目缺失' });
      return missing ? { bytes, store, missing:true, affected:[key] } : { entry:readSettingsEntry(null) };
    }
    const entry = store.accounts[key];
    const version = entrySettingsVersion(entry, store.version);
    try {
      if (!plain(entry) || !plain(entry.settings) || !Number.isSafeInteger(entry.revision) || entry.revision < 0 ||
        entry.recovery !== undefined && (!plain(entry.recovery) || typeof entry.recovery.id !== 'string' || typeof entry.recovery.message !== 'string')) {
        throw new Error('账号配置无效');
      }
      return { entry:readSettingsEntry(copy(entry), store.version) };
    } catch (error) {
      if (error.code === 'SETTINGS_INCOMPATIBLE') throw error;
      if (version > 1) throw incompatibleSettings(version, { settings:'账号配置条目不完整' });
      return { bytes, store, affected:[key] };
    }
  };
  const initial = inspect();
  if (initial.entry) return initial.entry;
  return withFileLock(file, () => {
    const state = inspect(false);
    if (state.entry) return state.entry;
    const store = state.store ?? { version:1, accounts:{} };
    let backup;
    if (state.bytes) {
      const target = file + '.corrupt-' + Date.now() + '-' + crypto.randomUUID() + '.bak';
      const descriptor = fs.openSync(target, 'wx', 0o600);
      try { fs.writeFileSync(descriptor, state.bytes); fs.fsyncSync(descriptor); }
      finally { fs.closeSync(descriptor); }
      backup = path.basename(target);
    }
    for (const id of new Set(state.affected)) {
      accountKey(id);
      const previous = Object.hasOwn(store.accounts, id) ? store.accounts[id] : null;
      const revision = Number.isSafeInteger(previous?.revision) && previous.revision >= 0 ? previous.revision + 1 : 1;
      if (!Number.isSafeInteger(revision)) throw new Error('配置修订号超出范围，已保护原文件');
      const message = (state.missing ? '已保存的配置缺失。' : '配置损坏，原文件已备份到数据目录。') +
        '请在配置页检查并保存，再手动开始托管。';
      Object.defineProperty(store.accounts, id, { value:{ revision, savedAt:null, settings:newAccountSettings(),
        recovery:{ id:crypto.randomUUID(), message, ...(backup && { backup }) } },
        enumerable:true, configurable:true, writable:true });
    }
    atomicJson(file, store);
    return readSettingsEntry(store.accounts[key]);
  });
}

export function saveAutomationSettings(accountId, input, {
  revision, file = accountSettingsFile(accountId), catalog = null, cityWarAssignment, recoveryId,
} = {}) {
  const settings = validateSettings(input, { catalog });
  const nextAssignment = normalizeCityWarAssignment(cityWarAssignment);
  if (cityWarAssignment != null && !nextAssignment) throw new SettingsError({ cityWar: '临时城战设定缺少有效时段或舰队' });
  const key = accountKey(accountId);
  return withFileLock(file, () => {
    const store = readJson(file, { version: 1, accounts: {} });
    checkSettingsStore(store);
    const current = Object.hasOwn(store.accounts, key) ? store.accounts[key] : null;
    const version = entrySettingsVersion(current, store.version);
    if (version > 1) {
      if (Object.hasOwn(store.accounts, key)) {
        if (!plain(current)) throw incompatibleSettings(version, { settings:'账号配置条目不完整' });
        readSettingsEntry(current, store.version);
      }
      try { preserveExplicitSettings(input, settings); }
      catch (error) { throw incompatibleSettings(version, error.fields); }
    }
    if (!Number.isSafeInteger(revision) || revision !== (current?.revision ?? 0)) throw new SettingsError({ revision: '设置已在其他页面更新，请重新载入后再保存' });
    if (current?.recovery?.id !== recoveryId) throw new SettingsError({ revision:'配置恢复状态已变化，请重新载入后保存' });
    const entry = { ...current, revision: revision + 1, savedAt: new Date().toISOString(), settings };
    delete entry.recovery;
    if (cityWarAssignment !== undefined) {
      if (nextAssignment) entry.cityWarAssignment = nextAssignment;
      else delete entry.cityWarAssignment;
    }
    Object.defineProperty(store.accounts, key, { value: entry, enumerable: true, configurable: true, writable: true });
    const index = savedSettingsIndex(file);
    const unindexed = Object.keys(store.accounts).filter(id => !Object.hasOwn(index.accounts, id));
    if (unindexed.length) {
      for (const id of unindexed) Object.defineProperty(index.accounts, id, { value:true, enumerable:true });
      atomicJson(settingsIndexFile(file), index);
    }
    atomicJson(file, store);
    return copy(entry);
  });
}

function settingsCopyEntry(store, index, id) {
  const key = accountKey(id);
  const present = Object.hasOwn(store.accounts, key);
  const entry = present ? store.accounts[key] : null;
  if ((!present && Object.hasOwn(index.accounts, key)) ||
      (present && (!plain(entry) || !plain(entry.settings) || !Number.isSafeInteger(entry.revision) || entry.revision < 0))) {
    throw new SettingsError({ revision:'该角色的配置缺失或损坏，请先在配置页核对' });
  }
  return readSettingsEntry(entry, store.version);
}

export function readAutomationSettingsForCopy(account, { file = accountSettingsFile(account.id) } = {}) {
  const store = readJson(file, { version:1, accounts:{} });
  checkSettingsStore(store);
  const entry = settingsCopyEntry(store, savedSettingsIndex(file), account.id);
  const legacy = account.automation ?? {};
  if (!entry.revision) entry.settings = legacy.optInDefaults
    ? newAccountSettings(legacy) : settingsFromNative(taskSettings(legacy.tasks), legacy);
  return entry;
}

// 以已有设置字段为最小复制单位。商店的商品、时间、额度和开关各自独立。
export const settingsCopyPaths = Object.entries(DEFAULT_SETTINGS).flatMap(([group, values]) =>
  Object.keys(values).flatMap(key => group === 'shopSweep'
    ? Object.keys(values[key]).map(field => [group,key,field].join('.'))
    : [group + '.' + key]));

export function planCopiedAutomationSettings(source, target, fields) {
  let next = source;
  if (fields) {
    next = copy(target);
    for (const path of fields) {
      if (!settingsCopyPaths.includes(path)) throw new SettingsError({ fields:'包含未识别的配置字段' });
      const parts = path.split('.'), name = parts.pop();
      const groupOf = root => parts.reduce((group,key) => group[key], root);
      groupOf(next)[name] = copy(groupOf(source)[name]);
    }
    next = validateSettings(next);
  }
  const changes = [];
  for (const key of settingsCopyPaths) {
    const parts = key.split('.');
    const before = parts.reduce((value,part) => value[part], target);
    const after = parts.reduce((value,part) => value[part], next);
    if (JSON.stringify(before) !== JSON.stringify(after)) changes.push({ key, before, after });
  }
  return { settings:next, changes };
}

export function saveCopiedAutomationSettings(input, targets, { file } = {}) {
  if (file === undefined) {
    if (!targets.length) return [];
    file = accountSettingsFile(targets[0].id);
    if (targets.some(({ id }) => accountSettingsFile(id) !== file)) throw Error('不能跨系统用户保存配置');
  }
  const common = input == null ? null : validateSettings(input);
  return withFileLock(file, () => {
    const store = readJson(file, { version:1, accounts:{} });
    checkSettingsStore(store);
    const indexFile = settingsIndexFile(file);
    const indexExisted = fs.existsSync(indexFile);
    const index = savedSettingsIndex(file);
    const savedAt = new Date().toISOString();
    const entries = targets.map(({ id, revision, recoveryId, settings }) => {
      const current = settingsCopyEntry(store, index, id);
      if (current.revision !== revision || current.recovery?.id !== recoveryId || !Number.isSafeInteger(revision + 1)) {
        throw new SettingsError({ revision:'目标角色配置已变化，请重新选择后复制' });
      }
      const entry = { ...(Object.hasOwn(store.accounts, id) ? store.accounts[id] : null),
        revision:revision + 1, savedAt, settings:common ? copy(common) : validateSettings(settings) };
      delete entry.recovery;
      return { id, entry };
    });
    for (const { id, entry } of entries) {
      Object.defineProperty(store.accounts, id, { value:entry, enumerable:true, configurable:true, writable:true });
    }
    const unindexed = Object.keys(store.accounts).filter(id => !Object.hasOwn(index.accounts, id));
    if (unindexed.length) atomicJson(indexFile, { ...index,
      accounts:{ ...index.accounts, ...Object.fromEntries(unindexed.map(id => [id,true])) } });
    try { atomicJson(file, store); }
    catch (error) {
      if (unindexed.length) {
        if (indexExisted) atomicJson(indexFile, index);
        else fs.unlinkSync(indexFile);
      }
      throw error;
    }
    return entries;
  });
}

export function exportAutomationSettings(settings) { return { format: SETTINGS_FORMAT, version: 1, settings: validateSettings(settings) }; }
export function importAutomationSettings(document, options) {
  if (!plain(document) || ![SETTINGS_FORMAT, RELATED_SETTINGS_FORMAT].includes(document.format) || !validSettingsVersion(document.version) || Object.keys(document).some(k => !['format', 'version', 'settings'].includes(k))) {
    throw new SettingsError({ import:'请选择合法的游戏配置文件，文件不能包含账号或凭据' });
  }
  if (document.version > 1 || document.format === RELATED_SETTINGS_FORMAT) return compatibleSettings(document.settings, document.version, options);
  // 原版本1导出没有巨轮分组，只补新增默认值；既有分组仍严格校验。
  const input = withGuildMutualDefaults(document.settings);
  if(plain(input))for(const group of ['activityAutomation','appointments']){
    if(!Object.hasOwn(input,group))input[group]=copy(DEFAULT_SETTINGS[group]);
    else if(plain(input[group]))input[group]={...copy(DEFAULT_SETTINGS[group]),...input[group]};
  }
  if (plain(input)) for (const group of ['treasure', 'cityWar', 'forge', 'antique', 'trials', 'pirateHunt', 'radar','worldBoss','pirateSweep','eventActions','ads','guildShip','snowball','antiqueTickets','reconnect','guildMutual','merchant','petRoom','leagueBattle','trialAuto','guildRecruit','guildFort','heroExtra','chipMine','limitedBoss','expedition','appoint','snap','ultra','blindBox','catcher','pirateRoutine','weekMerchant','heroRaidAuto','welfareExtras']) if (!Object.hasOwn(input, group)) input[group] = copy(DEFAULT_SETTINGS[group]);
  for(const group of ['guildMutual','merchant','petRoom','leagueBattle','trialAuto','guildRecruit','guildFort','heroExtra','chipMine','limitedBoss','expedition','appoint','snap','ultra','blindBox','catcher','pirateRoutine','weekMerchant','heroRaidAuto','welfareExtras'])if(plain(input?.[group]))input[group]={...copy(DEFAULT_SETTINGS[group]),...input[group]};
  if(plain(input?.pirateSweep))input.pirateSweep={windowEnabled:false,startMinute:0,endMinute:1440,...input.pirateSweep};
  if(plain(input?.pirateHunt))input.pirateHunt={minPowerPercent:0,windowEnabled:false,startMinute:0,endMinute:1440,...input.pirateHunt};
  if (plain(input?.eventActions)) input.eventActions = { keepTribute: 0, ...input.eventActions };
  if (plain(input?.guildShip)) input.guildShip = {reserveRedSeat:false,redReserveBeforeMinutes:180,redArrivalBufferSeconds:30, perTypeJelly: false, minRedJelly: 60, minOrangeJelly: 45, minPurpleJelly: 15, ...input.guildShip };
  if (plain(input?.antique)) input.antique = { ...DEFAULT_SETTINGS.antique, ...input.antique };
  if (plain(input?.treasure)) {
    input.treasure = { ...input.treasure };
    for (const key of ['avoidPlayerIds', 'participationMode', 'repeatAttack', 'autoRepair', 'maxRepairCost', 'dailyRepairPetrolLimit', 'personalProgressLimit']) {
      if (!Object.hasOwn(input.treasure, key)) input.treasure[key] = copy(DEFAULT_SETTINGS.treasure[key]);
    }
  }
  if (plain(input?.cityWar)) input.cityWar={nativeCount:0,...input.cityWar};
  if (plain(input?.cityWar) && !Object.hasOwn(input.cityWar, 'targetPriority')) input.cityWar = { ...input.cityWar, targetPriority: DEFAULT_SETTINGS.cityWar.targetPriority };
  if (plain(input?.schedule) && !Object.hasOwn(input.schedule, 'worldOnlineRewards')) input.schedule = { ...input.schedule, worldOnlineRewards: false };
  if (plain(input?.schedule)) input.schedule = { edictPass:true,comicDrama:true,tournamentDailyGift:true,seasonChest:false,afkAd:false,adSpeedUpProduce:false,adSpeedUpBuilding:false,adSpeedUpMuseum:false,compassAdGift:false,armsRaceRewards:true, riverScore:true, riverPass:true, riverHelp:true, compassDaily:true, compassSpin:true, merchantTrade:true, merchantRewards:true, beautyVotes:true, beautyGift:true, pirateRankRewards:true,warRankRewards:true,festivalActiveRewards:true,worldBossRewards:true,battleReportRewards:true,weekSupplyFree:true,leagueCollect:true,leaguePassRewards:true,trialPaidSweep: false, trialAdSweep: false, heroRecruitRewards: false, antiqueFloaters: false, weekHeroStar:false, festivalSign:false, festivalFreeGift:false, limitedFreeGifts:true, vipDailyGift:true, heroAdRecruit:false, antiqueAdRecruit:false, ...input.schedule };
  if (plain(input?.events)) input.events = {otherOption:1,...input.events};
  if (plain(input?.pet)) input.pet={release:false,releaseQualities:[],...input.pet};
  if (plain(input?.forge)) input.forge={decompose:false,decomposeQualities:[],...input.forge};
  if (plain(input?.gather)) input.gather = { fishBook:false, antiqueFloaters: false, ...input.gather };
  return validateSettings(input, options);
}

export function beijingDay(now = Date.now()) { return new Date(now + 8 * 3600_000).toISOString().slice(0, 10); }
export const leagueFightVerificationMs = 5 * 60_000;
export function leagueFightLimitText(used, limit) { return `跨服积分赛今日挑战次数已用完（${used}/${limit}）`; }

// 只读查询共享未变化的磁盘快照，所有写入仍在锁内重新读盘。
let usageReadCache;
function fileStamp(file) {
  try {
    const stat = fs.statSync(file, { bigint:true, throwIfNoEntry:false });
    return stat ? [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':') : null;
  } catch { return null; }
}
function readUsageSnapshot(file) {
  const resolved = path.resolve(file), stamp = fileStamp(resolved);
  if (stamp !== null && usageReadCache?.file === resolved && usageReadCache.stamp === stamp) return usageReadCache.store;
  usageReadCache = undefined;
  const store = readJson(resolved, { version:1, accounts:{} });
  if (stamp !== null && stamp === fileStamp(resolved)) usageReadCache = { file:resolved, stamp, store };
  return store;
}

// 用量在发送前占用；未收到确定结果时保留额度，避免网络超时或重启造成重复消费。
export const guildAidGiftLimitKey = ({ worldId, playerId, day }) => 'guildAidGiftLimit:' + worldId + ':' + playerId + ':' + day;

export function factorySpeedBatchEnded(evidence, queue, time) {
  const before = evidence?.before;
  const old = Array.isArray(before) ? before.find(job => job?.idx === (evidence.body?.index ?? 0)) : null;
  if (!old?.productId || !Number.isSafeInteger(old.finishTime) || old.finishTime <= 0 || !Array.isArray(queue) ||
      queue.some(job => !job?.productId || !Number.isSafeInteger(job.idx) || !Number.isSafeInteger(job.finishTime) ||
        job.productId === old.productId && (job.idx === old.idx || job.finishTime === old.finishTime))) return false;
  return time >= old.finishTime * 1000 || before.some(job => job?.idx !== old.idx && job?.finishTime === 0 &&
    queue.some(active => active.idx === job.idx && active.productId === job.productId && active.finishTime * 1000 > time));
}

const resourcesExcludedFromPetHandoff = new Set([...Object.values(RESOURCE), '金币', '钻石']);

function petFeedHandoffJob(record, pending) {
  const { details } = record ?? {};
  const evidence = details?.evidence;
  const materials = details?.materials;
  if (record?.confirmed || record?.expired || details?.kind !== 'baseSpend' || evidence?.request !== 'PetFeedRequest'
    || evidence.probe !== 'OnWater' || details.deferredFactoryKey || details.manualFactoryBatch
    || !plain(pending?.counters) || Object.values(pending.counters).some(value => value !== 0)
    || !Array.isArray(materials) || !materials.length || materials.some(id =>
      typeof id !== 'string' || !id.trim() || resourcesExcludedFromPetHandoff.has(id))
    || !Number.isSafeInteger(evidence.body?.jobIdx) || evidence.body.jobIdx < 0
    || !Array.isArray(evidence.before?.jobs) || !Array.isArray(evidence.before?.mature)) return null;
  const matches = evidence.before.jobs.filter(job => job?.idx === evidence.body.jobIdx);
  const [job] = matches;
  if (matches.length !== 1 || typeof job.room !== 'string' || !job.room || typeof job.petId !== 'string' || !job.petId
    || !Number.isSafeInteger(job.startTime) || job.startTime <= 0 || !Number.isSafeInteger(job.finishTime)
    || job.finishTime < job.startTime || job.finishTime !== evidence.verify?.finishTime) return null;
  return job;
}

function fleetOccupancyCandidate(name, record, names, { activeKinds, pirateKinds, finishedOutcomes }) {
  const details = record?.details, kind = details?.kind;
  if (names.includes(name) || kind === 'resourceFieldUpgrade' && details.phase === 'occupying' && !details.dispatchLedger) return true;
  if (record?.expired) return false;
  if (!record?.confirmed || name.startsWith('cityWar:') || kind === 'worldBossLineup') return true;
  if (kind === 'chipMineRecall' && details.active && details.intent) return true;
  if (activeKinds.includes(kind) && details.active !== false) return true;
  return (pirateKinds.includes(kind) || !kind && name.startsWith('pirate-first:')) && !finishedOutcomes.includes(details?.outcome);
}

function usageKeyRecords(entry, selectKeys, selection) {
  if (!selection) return selectKeys ? { ...entry.keys } : copy(entry.keys);
  const { kinds = [], prefixes = [], names = [], fleetIds = [], pendingOnly = false, unconfirmedOnly = false,
    details:fields = {}, omitClosedKinds = [], fleetOccupancy, fieldReturnWindow } = selection;
  if (selectKeys) return selectKeys({ kinds, prefixes, names, fleetIds, pendingOnly, unconfirmedOnly,
    details:fields, omitClosedKinds, fleetOccupancy, fieldReturnWindow });
  const scoped = kinds.length || prefixes.length || names.length || fleetIds.length;
  const checks = Object.entries(fields).map(([field, value]) => [field.split('.'), Array.isArray(value) ? value : [value]]);
  return copy(Object.fromEntries(Object.entries(entry.keys).filter(([name, record]) => {
    const details = record?.details, kind = details?.kind;
    if (scoped && !kinds.includes(kind) && !names.includes(name) &&
        !fleetIds.includes(details?.buildingId) && !fleetIds.includes(details?.fleetId) &&
        !prefixes.some(prefix => name.startsWith(prefix))) return false;
    if ((pendingOnly || unconfirmedOnly) && record?.confirmed) return false;
    if (pendingOnly && record?.expired) return false;
    if (checks.some(([path, values]) => !values.includes(path.reduce((value, part) => value?.[part], details)))) return false;
    if (fleetOccupancy && !fleetOccupancyCandidate(name, record, names, fleetOccupancy)) return false;
    if (fieldReturnWindow && !names.includes(name) && details?.active !== true && details?.outcome !== 'returnChecking' &&
      !(details?.outcome === 'returned' && Number.isFinite(details.returnedAt) &&
        details.returnedAt >= fieldReturnWindow[0] && details.returnedAt < fieldReturnWindow[1])) return false;
    return !(record?.confirmed && record.details?.active === false && omitClosedKinds.includes(kind));
  })));
}

const usageSummary = entry => ({ day:entry.day, counters:copy(entry.counters), uncertain:Object.keys(entry.pending).length });
const findUsageKeyById = (entry, id) => Object.entries(entry.keys).find(([, record]) => record.id === id) ?? [];

function usageSnapshot(entry, taskEntries, options) {
  const summary = usageSummary(entry);
  if (options?.shopSweepRetries) summary.shopSweepRetries = copy(entry.shopSweepRetries ?? {});
  if (options?.includeFactoryTasks === false) return summary;
  const records = taskEntries ? taskEntries() : Object.entries(entry.keys);
  const factoryDeferrals = records.flatMap(([key, { confirmed, details }]) => {
    const { kind, evidence, worldId, playerId } = details ?? {};
    if (kind === 'factoryDeferred') return [{ key, confirmed, worldId, playerId, buildingId:details.buildingId, productId:details.productId,
      ...(details.priorityTarget ? { priorityTarget:details.priorityTarget } : {}) }];
    if (kind === 'baseSpend' && evidence?.request === 'CancelFactoryProduceRequest')
      return [{ key, confirmed:false, worldId, playerId, buildingId:evidence.body.buildingId, productId:evidence.verify.productId }];
    return [];
  });
  const factoryBatches = records.flatMap(([, { id, details }]) =>
    details?.kind === 'manualFactoryBatch' ? [{ id, worldId:details.worldId, playerId:details.playerId, buildingId:details.buildingId,
    productId:details.productId, remaining:details.remaining, restore:details.restore.length,
    nextId:details.remaining > 0 ? details.productId : details.restore[0], note:details.note,
    locked:!!(details.flight || details.remove.length || details.anchorPending), inFlight:!!details.flight,
    ...(Array.isArray(details.supplyPlan)?{supplies:details.supplyPlan}:{}) }] : []);
  const factoryRefills = records.flatMap(([, { details }]) =>
    details?.kind === 'factoryRefill' && Array.isArray(details.active) ? [copy(details)] : []);
  return { ...summary, ...(factoryRefills.length ? { factoryRefills } : {}),
    ...(factoryDeferrals.length ? { factoryDeferrals } : {}), ...(factoryBatches.length ? { factoryBatches } : {}) };
}

function petFeedHandoffs(entry, selectKeys, worldId, playerId) {
  const names = [...new Set(Object.values(entry.pending).map(row => row.uniqueKey).filter(Boolean))];
  if (!names.length) return [];
  return Object.entries(usageKeyRecords(entry, selectKeys, { names })).flatMap(([key, record]) => {
    const pending = entry.pending[record.id];
    if (!pending || pending.uniqueKey !== key || record.details?.worldId !== worldId
      || record.details?.playerId !== playerId) return [];
    const job = petFeedHandoffJob(record, pending);
    return job ? [{ key, id: record.id, room: job.room, jobIdx: job.idx }] : [];
  });
}

export function createUsageLedger(accountId, { file = usageFile(), now = Date.now, sqliteStorage } = {}) {
  const key = accountKey(accountId);
  const prepare = original => {
    const day = beijingDay(now());
    let entry = original;
    if (entry && (!plain(entry.counters) || !plain(entry.pending) || !plain(entry.confirmed))) throw new Error('额度账本损坏，已停止消费动作');
    if (entry?.keys != null && !plain(entry.keys)) throw new Error('派遣记录损坏，已停止消费动作');
    if (!entry || entry.day !== day) {
      // 每日统计换日，未决派遣不换日；保留汽油占用与待确认状态，且不计入新一天的出征次数。
      const pending = {};
      for (const [id, reservation] of Object.entries(entry?.pending ?? {})) {
        if (reservation.uniqueKey) pending[id] = { ...reservation, day: reservation.day ?? entry.day };
      }
      entry = { day, counters: {}, pending, confirmed: {}, keys: entry?.keys ?? {} };
    }
    if (!plain(entry.counters) || !plain(entry.pending) || !plain(entry.confirmed) || (entry.keys != null && !plain(entry.keys))) throw new Error('额度账本损坏，已停止消费动作');
    return entry.keys == null ? { ...entry, keys:{} } : entry;
  };
  const legacyEntry = store => {
    if (store.version !== 1 || !plain(store.accounts)) throw new Error('额度账本格式异常，已停止消费动作');
    return prepare(Object.hasOwn(store.accounts, key) ? store.accounts[key] : null);
  };
  const inspect = visit => {
    const target = resolveUsageShardFile(file, key);
    if (!target) return visit(prepare(null));
    const store = readUsageSnapshot(target);
    if (isSQLiteUsageMarker(store)) {
      return openSQLiteUsageStorage(target,{readOnly:target !== file,idleClose:true})
        .read(store, key, (original, taskEntries, selectKeys) => visit(prepare(original), taskEntries, selectKeys));
    }
    return visit(legacyEntry(store));
  };
  const consumptionReport = ({ limit = 100, scope = null, after } = {}) => {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw Error('流水查询数量无效');
    if (scope !== null && !usageLedgerScopes.includes(scope)) throw Error('流水分类无效');
    const target = resolveUsageShardFile(file, key);
    if (!target) return { backend:'sqlite', events:[] };
    const marker = readUsageSnapshot(target);
    if (!isSQLiteUsageMarker(marker)) {
      legacyEntry(marker);
      return { backend:'json', events:[] };
    }
    return { backend:'sqlite', events:openSQLiteUsageStorage(target,{readOnly:target !== file,idleClose:true}).events(marker, key, limit, scope, after) };
  };
  const mutate = (method, write) => (...args) => {
    const target = resolveUsageShardFile(file, key, {create:true});
    const dbFile = target === file ? sqliteLedgerPath(file) : ensureUsageShardWriter(target);
    if (sqliteWriterRegistered(dbFile)) {
      if (['confirm','cancel','rejectGuildAidGift'].includes(method) && args[0]) {
        const { id, day } = args[0];
        args[0] = { id, day };
      }
      return writeSQLiteSync(dbFile,'usage',{file:target,method,account:key,now:now(),args});
    }
    const marker = fs.existsSync(dbFile) ? readUsageSnapshot(file) : null;
    if (isSQLiteUsageMarker(marker)) {
      const storage = sqliteStorage ? sqliteStorage() : openSQLiteUsageStorage(file);
      return storage.mutate(marker, key, (original, persist, addEvent, selectKeys, lookup) => {
        const entry = prepare(original);
        const save = () => persist(entry);
        const audit = (phase, { id, uniqueKey, reservation, details, settled, actual = null, countedDay = null, observation }) => {
          const reserved = reservation?.counters ?? {};
          const business = usageLedgerContext(details, { phase, reserved, actual, observation });
          addEvent({
            phase, operationId:id, uniqueKey:uniqueKey ?? null, observedAt:now(),
            bookedDay:reservation?.day ?? null, reservedAt:reservation?.at ?? null, countedDay,
            worldId:details?.worldId ?? business?.worldId ?? null, playerId:details?.playerId ?? business?.playerId ?? null,
            kind:typeof details?.kind === 'string' ? details.kind : uniqueKey?.split(':', 1)[0] ?? null,
            reservedCounters:reserved, settledCounters:settled ?? null, actualCounters:actual,
            ...(business ? { business } : {}),
          });
        };
        const findKeyById = id => typeof id === 'string' ? lookup(id) : findUsageKeyById(entry, id);
        return write({ entry, save, audit, selectKeys, findKeyById }, ...args);
      });
    }
    return withFileLock(file, () => {
      const store = readJson(file, { version:1, accounts:{} });
      const entry = legacyEntry(store);
      verifyLegacyUsageAuthority(file);
      Object.defineProperty(store.accounts, key, { value:entry, enumerable:true, writable:true, configurable:true });
      return write({ entry, save:() => atomicJson(file, store), findKeyById:id => findUsageKeyById(entry, id) }, ...args);
    });
  };
  return {
    accountId: key,
    merchantJournal(event, { recent } = {}) {
      if (recent !== undefined && (!Number.isSafeInteger(recent) || recent < 1)) throw Error('海商王历史期数无效');
      const target = file + '.merchant.json', database = sqliteMerchantJournal(scopedBusinessFile(target,{account:key}));
      if (database) return database.read(key, event, recent);
      const journals = readJson(target, { version: 1, accounts: {} });
      if (journals.version !== 1 || !plain(journals.accounts)) throw new Error('海商王历史文件格式异常');
      const periods = Object.hasOwn(journals.accounts, key) ? journals.accounts[key] : {};
      if (!plain(periods)) throw new Error('海商王账号历史格式异常');
      if (event) return copy(periods[event] ?? null);
      const rows = Object.values(periods);
      return copy(recent === undefined ? rows : rows.sort((a,b) => a.event.startTime - b.event.startTime).slice(-recent));
    },
    saveMerchantJournal(event, journal) {
      if (!/^\d+:\d+$/.test(event) || !plain(journal)) throw new Error('海商王历史期数无效');
      const target = file + '.merchant.json';
      const database = sqliteMerchantJournal(scopedBusinessFile(target,{account:key}));
      if (database) return database.save(key, event, journal);
      withFileLock(target, () => {
        const journals = readJson(target, { version: 1, accounts: {} });
        if (journals.version !== 1 || !plain(journals.accounts)) throw new Error('海商王历史文件格式异常');
        const periods = Object.hasOwn(journals.accounts, key) ? journals.accounts[key] : {};
        if (!plain(periods)) throw new Error('海商王账号历史格式异常');
        Object.defineProperty(journals.accounts, key, { value: { ...periods, [event]: journal }, enumerable: true, configurable: true });
        atomicJson(target, journals);
      });
    },
    snapshot: options => inspect((entry, taskEntries) => usageSnapshot(entry, taskEntries, options)),
    confirmedCounters() { return inspect(entry => copy(entry.confirmed)); },
    withReadView(work) {
      return inspect((entry, taskEntries, selectKeys) => work({
        snapshot:options => usageSnapshot(entry, taskEntries, options),
        confirmedCounters:() => copy(entry.confirmed),
        keyRecords:selection => usageKeyRecords(entry, selectKeys, selection),
        petFeedHandoffCandidates:(worldId, playerId) => petFeedHandoffs(entry, selectKeys, worldId, playerId),
      }));
    },
    hasDailyCompletion(name) {
      return inspect(entry => entry.dailyCompletions?.[name] === true);
    },
    deferShopSweep: mutate('deferShopSweep', ({ save, entry }, slot, day, retry) => {
      if (!/^shopSweepSlot_[a-f0-9]{32}$/.test(slot) || !Number.isSafeInteger(retry?.failures) || retry.failures < 0 ||
          !Number.isSafeInteger(retry.at) || retry.at < 0 || typeof retry.reason !== 'string') throw Error('商店扫货续查记录无效');
      if (entry.day !== day || entry.counters[slot]) return;
      entry.shopSweepRetries = { ...entry.shopSweepRetries, [slot]:copy(retry) };
      save();
    }),
    markDailyCompletion: mutate('markDailyCompletion', ({ save, entry }, name) => {
      if (typeof name !== 'string' || !/^[a-z][A-Za-z0-9:_-]{1,159}$/.test(name)) throw Error('每日完成标识无效');
      if (entry.dailyCompletions?.[name] === true) return;
      entry.dailyCompletions = { ...entry.dailyCompletions, [name]:true };
      save();
    }),
    recentDiamondCost: () => inspect(entry => {
      const at = now();
      const recent = Object.values(entry.pending).filter(row => row.day === entry.day && row.at <= at && at - row.at <= 5000
        && Number.isSafeInteger(row.counters.diamonds) && row.counters.diamonds > 0);
      return recent.length === 1 ? recent[0].counters.diamonds : null;
    }),
    hasKey(uniqueKey) { return inspect(entry => Object.hasOwn(entry.keys, uniqueKey)); },
    keyRecord(uniqueKey) {
      return inspect((entry, taskEntries) => {
        if (!Object.hasOwn(entry.keys, uniqueKey)) return undefined;
        return taskEntries ? entry.keys[uniqueKey] : copy(entry.keys[uniqueKey]);
      });
    },
    // 类型、键名、前缀和关联舰队取并集，再按记录字段和状态筛选。
    keyRecords(selection) {
      return inspect((entry, _tasks, selectKeys) => usageKeyRecords(entry, selectKeys, selection));
    },
    consumptionReport,
    consumptionEvents: options => consumptionReport(options).events,
    reservationNow() { return now(); },
    reservationTime(uniqueKey) {
      return inspect(entry => entry.pending[entry.keys[uniqueKey]?.id]?.at ?? null);
    },
    petFeedHandoffCandidates(worldId, playerId) {
      return inspect((entry, _tasks, selectKeys) => petFeedHandoffs(entry, selectKeys, worldId, playerId));
    },
    pendingCounters: () => inspect(entry => {
      const totals = {};
      for (const reservation of Object.values(entry.pending)) {
        const record = entry.keys[reservation.uniqueKey];
        // 超时加速留在原日的用量和防重记录内，跨日按新回读的实际余额计算。
        if (record?.expired && record.details?.timedOutAt && ['cityWarSpeed', 'treasureSpeed'].includes(record.details.kind)
          && reservation.day !== entry.day) continue;
        for (const [name, amount] of Object.entries(reservation.counters)) totals[name] = (totals[name] ?? 0) + amount;
      }
      return totals;
    }),
    resolveKey: mutate('resolveKey', ({ save, entry, audit }, uniqueKey, confirmed, details,
      { expectedPendingId, expectedRecordId, releaseCompleted = false, observation } = {}) => {
      if (!Object.hasOwn(entry.keys, uniqueKey)) return false;
      const record = entry.keys[uniqueKey];
      if (expectedRecordId !== undefined && record.id !== expectedRecordId) return false;
      if (expectedPendingId !== undefined && (record.id !== expectedPendingId || record.confirmed || record.expired ||
          !Object.hasOwn(entry.pending, record.id))) return false;
      const wasConfirmed = record.confirmed, wasExpired = record.expired;
      const wasActive = record.details?.active !== false || record.details?.outcome === 'returnChecking';
      const pending = entry.pending[record.id];
      if (details !== undefined) {
        if (!plain(details)) throw new Error('任务记录内容不合法');
        record.details = { ...copy(details),...(record.details?.journey ? { journey:record.details.journey } : {}) };
      }
      const auditDetails = record.details;
      if (confirmed) {
        if (pending) {
          if ((pending.day ?? entry.day) === entry.day) for (const [name, amount] of Object.entries(pending.counters)) entry.confirmed[name] = Number(entry.confirmed[name] ?? 0) + amount;
          delete entry.pending[record.id];
        }
        record.confirmed = true;
        const details = record.details;
        if (details?.kind === 'baseSpend' && details.evidence?.request === 'CancelFactoryProduceRequest' && !details.alreadyQueued) {
          record.details = { kind:'factoryDeferred', worldId:details.worldId, playerId:details.playerId,
            buildingId:details.evidence.body.buildingId, productId:details.evidence.verify.productId,
            ...(details.evidence.verify.priorityShift ? { priorityTarget:details.evidence.verify.fastProducts[0] } : {}) };
        } else if (details?.kind === 'baseSpend' && details.evidence?.request === 'StartFactoryProduceRequest' && details.deferredFactoryKey) {
          const deferred = entry.keys[details.deferredFactoryKey];
          const job = deferred?.details;
          if (deferred?.confirmed && job?.kind === 'factoryDeferred' && job.worldId === details.worldId && job.playerId === details.playerId
            && job.buildingId === details.evidence.body.buildingId && job.productId === details.evidence.body.productId) {
            delete entry.keys[details.deferredFactoryKey];
          }
        }
      } else record.expired = true;
      const released = confirmed && releaseCompleted && record.details?.kind !== 'factoryDeferred';
      if (released) delete entry.keys[uniqueKey];
      save();
      if (confirmed && (pending || !wasConfirmed)) {
        audit?.('confirmed', { id:record.id, uniqueKey, reservation:pending, details:auditDetails, settled:pending?.counters, observation,
          countedDay:pending && (pending.day ?? entry.day) === entry.day ? entry.day : null });
      } else if (!confirmed && !wasExpired) {
        audit?.('expired', { id:record.id, uniqueKey, reservation:pending, details:record.details });
      }
      if (released || confirmed && wasConfirmed && wasActive && record.details?.active === false && record.details.outcome !== 'returnChecking')
        audit?.('released', { id:record.id, uniqueKey, details:record.details });
      return true;
    }),
    archiveCityWarHold: mutate('archiveCityWarHold', ({ save, entry, audit }, uniqueKey, expectedId, observation) => {
      const record = entry.keys[uniqueKey], historyKey = 'city-war-history:' + expectedId;
      const pending = entry.pending[expectedId];
      if (!/^cityWar:\d+:[1-9]\d*$/.test(uniqueKey) || record?.id !== expectedId || record.confirmed ||
          !['cityDispatch', 'cityRepair'].includes(record.details?.kind) || pending?.uniqueKey !== uniqueKey ||
          Object.hasOwn(entry.keys, historyKey)) return false;
      entry.keys[historyKey] = { ...record, expired:true, details:{ ...record.details, originalKey:uniqueKey,
        outcome:'unknown', archivedAt:now(), observation:copy(observation) } };
      delete entry.keys[uniqueKey];
      delete entry.pending[expectedId];
      save();
      audit?.('expired', { id:expectedId, uniqueKey, reservation:pending, details:record.details });
      return true;
    }),
    recordJourney: mutate('recordJourney', ({ save, entry, audit }, uniqueKey, expectedId, phase, route) => {
      if (!['outbound','arrived','returning','returned'].includes(phase) || !plain(route)) return false;
      const record = entry.keys[uniqueKey], details=record?.details;
      if (!record?.confirmed || record.id!==expectedId || !plain(details) || details.journey?.[phase] ||
        !audit && !(details.kind === 'cityDispatch' && details.follow)) return false;
      record.details = { ...details,journey:{...details.journey,[phase]:copy(route)} };
      save();
      audit?.(phase,{id:expectedId,uniqueKey,details:{ ...details,observedRoute:route }});
      return true;
    }),
    archiveHomelandDaily: mutate('archiveHomelandDaily', ({ save, entry, audit }, uniqueKey, expectedId, currentDay) => {
      const record = entry.keys[uniqueKey], pending = entry.pending[expectedId], expected = record?.details?.expected;
      if (!uniqueKey.startsWith('homeland:') || record?.id !== expectedId || record.confirmed || record.expired
          || record.details?.kind !== 'homeland' || pending?.uniqueKey !== uniqueKey
          || !['freeStamina', 'freeBox', 'buyStamina'].includes(expected?.kind) || !Number.isSafeInteger(expected.day)
          || !Number.isSafeInteger(currentDay) || expected.day >= currentDay) return false;
      const counters = Object.keys(pending.counters);
      const paid = expected.kind === 'buyStamina';
      if (paid ? (counters.length !== 1 || !Number.isSafeInteger(expected.diamondCost) || expected.diamondCost <= 0
        || pending.counters.diamonds !== expected.diamondCost || pending.day >= entry.day) : counters.length) return false;
      record.expired = true;
      record.details.outcome = 'unknown';
      delete entry.pending[expectedId];
      save();
      if (paid) audit?.('expired', { id:expectedId, uniqueKey, reservation:pending, details:record.details });
      return true;
    }),
    archiveGuildAidAsk: mutate('archiveGuildAidAsk', ({ save, entry, audit }, uniqueKey, expectedId, currentDay) => {
      const record = entry.keys[uniqueKey], pending = entry.pending[expectedId];
      const day = record?.details?.day;
      if (!uniqueKey.startsWith('guildAidAsk:') || record?.id !== expectedId || record.confirmed || record.expired
          || record.details?.kind !== 'guildAidAsk' || pending?.uniqueKey !== uniqueKey
          || entry.day !== currentDay || typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)
          || day >= currentDay || (pending.day ?? day) !== day) return false;
      record.expired = true;
      record.details.outcome = 'unknown';
      delete entry.pending[expectedId];
      save();
      audit?.('expired', { id:expectedId, uniqueKey, reservation:pending, details:record.details });
      return true;
    }),
    archiveLeagueFight: mutate('archiveLeagueFight', ({ save, entry, audit }, uniqueKey, expectedId, reason) => {
      const record = entry.keys[uniqueKey], pending = entry.pending[expectedId], details = record?.details;
      const at = now();
      if (record?.id !== expectedId || record.confirmed || record.expired || details?.kind !== 'fight'
          || typeof details.scope !== 'string' || !details.scope.startsWith('league:') || !uniqueKey.startsWith(details.scope + ':fight:')
          || pending?.uniqueKey !== uniqueKey || pending.counters.leagueFights !== 1
          || !Number.isSafeInteger(pending.at) || pending.at <= 0 || at < pending.at + leagueFightVerificationMs) return false;
      record.expired = true;
      record.details = { ...details, outcome:'unknown', recordedAt:pending.at, verificationTimedOutAt:at, verificationFailure:reason };
      // 原尝试仍计入原日上限，原键保留用于防重。
      delete entry.pending[expectedId];
      save();
      audit?.('expired', { id:expectedId, uniqueKey, reservation:pending, details:record.details });
      return true;
    }),
    reserve: mutate('reserve', ({ save, entry, audit, selectKeys }, counters, limits = {}, minimums = {}, { uniqueKey = null, details = null, replaceCompletedId = null } = {}) => {
      if (uniqueKey !== null) {
        if (typeof uniqueKey !== 'string' || !/^[A-Za-z0-9:_-]{1,160}$/.test(uniqueKey) || ['__proto__', 'constructor', 'prototype'].includes(uniqueKey)) throw new Error('派遣记录标识不合法');
      }
      const hasPrevious = uniqueKey !== null && Object.hasOwn(entry.keys, uniqueKey);
      const previous = hasPrevious ? entry.keys[uniqueKey] : null;
      // 同一账本锁内替换已结清的记录，先前的消费保留在每日用量。
      if (replaceCompletedId !== null) {
        if (previous?.id !== replaceCompletedId || previous.confirmed !== true || previous.details?.active !== false ||
            Object.hasOwn(entry.pending, previous.id)) throw new Error('前次派遣记录已变化，请重新核对');
      } else if (hasPrevious) throw new Error('该目标已有派遣记录，已阻止重复发送');
      if (details !== null && (!uniqueKey || !plain(details))) throw new Error('任务记录内容不合法');
      checkOrderSpendConflict(details,selection=>usageKeyRecords(entry,selectKeys,selection));
      if (details?.welfareSlot) {
        const slot=details.welfareSlot;
        if (typeof slot!=='string' || !/^welfare-slot:\d+:\d+:[a-f0-9]{32}:$/.test(slot) || !uniqueKey.startsWith(slot))
          throw Error('福利领取记录的档位无效');
        if (Object.values(entry.pending).some(item=>item.uniqueKey?.startsWith(slot))) throw Error('对应福利前次领取结果待核实');
        const tiers=details.expected?.eligible;
        if(Array.isArray(tiers)){
          const records=usageKeyRecords(entry,selectKeys,{prefixes:[slot]});
          if(Object.values(records).some(row=>row.details?.expected?.eligible?.some(old=>
            tiers.some(t=>old.id===t.id&&(old.free&&t.free||old.paid&&t.paid)))))
            throw Error('该组福利含有已记账档位，等待领取状态更新');
        }
      }
      if (details?.kind === 'homeland') {
        const scope = details.scope;
        if (typeof scope !== 'string' || !/^homeland:\d+:\d+:$/.test(scope) || !uniqueKey?.startsWith(scope))
          throw Error('无法确认家园角色记录');
        if (Object.values(entry.pending).some(item => item.uniqueKey?.startsWith(scope))) throw Error('前次家园操作待确认');
      }
      for (const [name, amount] of Object.entries(counters)) {
        if (!/^[A-Za-z][A-Za-z0-9_]{0,50}$/.test(name) || ['constructor', 'prototype', '__proto__'].includes(name) || !Number.isSafeInteger(amount) || amount < 0) throw new Error('消费计数不合法');
        const used = Math.max(Number(entry.counters[name] ?? 0), Number(minimums[name] ?? 0));
        if (!Number.isSafeInteger(used) || used < 0) throw new Error('历史消费计数不合法，已停止消费动作');
        if (limits[name] != null && used + amount > limits[name]) throw new Error(name === 'leagueFights' ? leagueFightLimitText(used, limits[name]) : `达到今日上限：${({ diamonds: '钻石', residentOrders: '居民订单', cargoLoads: '贸易港装货', museumGuides: '探险指南', goldPaidTimes: '付费点金次数', treasureDispatches: '巨轮出征次数' })[name] ?? name}`);
      }
      const id = crypto.randomUUID();
      for (const [name, amount] of Object.entries(counters)) entry.counters[name] = Math.max(Number(entry.counters[name] ?? 0), Number(minimums[name] ?? 0)) + amount;
      entry.pending[id] = { at: now(), day: entry.day, counters: copy(counters), ...(uniqueKey ? { uniqueKey } : {}) };
      if (uniqueKey) entry.keys[uniqueKey] = { id, confirmed: false, ...(details ? { details: copy(details) } : {}) };
      save();
      audit?.('reserved', { id, uniqueKey, reservation:entry.pending[id], details, countedDay:entry.day });
      return { id, day: entry.day };
    }),
    rebaseFactoryProduction: mutate('rebaseFactoryProduction', ({ save, entry, audit }, uniqueKey, expectedId, snapshot) => {
      const record = entry.keys[uniqueKey], pending = entry.pending[record?.id];
      if (!record || record.id !== expectedId || record.confirmed || !pending
        || record.details?.kind !== 'baseSpend'
        || record.details.deferredFactoryKey
        || Object.values(pending.counters).some(value => value !== 0)) return false;
      const { evidence, materials, observed } = record.details;
      const originalDetails = record.details;
      if (evidence?.request === 'SpeedUpFactoryProduceRequest') {
        const { buildingId, speedUp } = evidence.body ?? {};
        const stock = snapshot?.stock?.['加速器'];
        if (observed || speedUp?.type !== 2 || !Number.isSafeInteger(speedUp.useNum) || speedUp.useNum <= 0
          || materials?.length !== 1 || materials[0] !== '加速器' || !buildingId
          || !Number.isSafeInteger(pending.at) || now() - pending.at < 120000
          || snapshot?.buildingId !== buildingId || !Number.isSafeInteger(stock) || stock < 0
          || !factorySpeedBatchEnded(evidence, snapshot.queue, now())) return false;
      } else if (!['StartFactoryProduceRequest','CancelFactoryProduceRequest'].includes(evidence?.request)) return false;
      // 以实测队列和库存重新核对；历史请求的结果仍保留为未知。
      record.details = { ...record.details, kind: 'factoryRebased',
        resolution: '历史结果未知，已按当前队列和库存重新核对', rebasedAt: now(), snapshot: copy(snapshot) };
      delete entry.pending[record.id];
      save();
      audit?.('expired', { id:expectedId, uniqueKey, reservation:pending, details:originalDetails });
      return true;
    }),
    archiveEndedFarmSpeedUp: mutate('archiveEndedFarmSpeedUp', ({ save, entry }, uniqueKey, expectedId, snapshot) => {
      if (typeof uniqueKey !== 'string' || !Object.hasOwn(entry.keys, uniqueKey) ||
          typeof expectedId !== 'string' || !Object.hasOwn(entry.pending, expectedId) || !plain(snapshot)) return false;
      const record = entry.keys[uniqueKey], pending = entry.pending[expectedId], details = record?.details;
      if (record?.id !== expectedId || record.confirmed !== false || record.expired || pending?.uniqueKey !== uniqueKey ||
          details?.kind !== 'baseSpend' || details.observed || details.farmSpeedDebit != null ||
          !plain(pending.counters) || Object.values(pending.counters).some(value => value !== 0)) return false;

      const { worldId, playerId, buildingId, farm, accelerators } = snapshot;
      const { evidence, materials } = details;
      const payment = evidence?.body?.param;
      const roleId = value => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) &&
        (value.length < 19 || value <= '9223372036854775807');
      if (!roleId(worldId) || !roleId(playerId) || details.worldId !== worldId || details.playerId !== playerId ||
          typeof buildingId !== 'string' || !/^[1-9]\d*农田$/.test(buildingId) ||
          evidence?.request !== 'FarmSpeedUpRequest' || evidence.body?.buildingId !== buildingId ||
          payment?.type !== 2 || !Number.isSafeInteger(payment.useNum) || payment.useNum <= 0 ||
          !Array.isArray(materials) || materials.length !== 1 || materials[0] !== '加速器' ||
          !Number.isSafeInteger(accelerators) || accelerators < 0) return false;

      const validCrop = crop => plain(crop) && typeof crop.productId === 'string' && crop.productId.trim() !== '' &&
        Number.isSafeInteger(crop.plantTime) && crop.plantTime > 0 &&
        Number.isSafeInteger(crop.ripeTime) && crop.ripeTime >= crop.plantTime;
      const before = evidence.before, rebasedAt = now();
      if (!validCrop(before) || before.ripeTime <= before.plantTime || !Number.isSafeInteger(rebasedAt) ||
          before.plantTime > Math.floor(rebasedAt / 1000) ||
          (farm !== null && (!validCrop(farm) || farm.plantTime <= before.plantTime ||
            farm.plantTime > Math.floor(rebasedAt / 1000)))) return false;

      const { productId, plantTime } = before;
      const batch = { worldId, playerId, buildingId, productId, plantTime };
      const historyKey = 'farmSpeedRebased:' + crypto.createHash('sha256').update(JSON.stringify(batch)).digest('hex');
      if (Object.hasOwn(entry.keys, historyKey)) return false;
      // 归档使用独立编号，迟到的取消或确认仍只针对原活动记录。
      entry.keys[historyKey] = { id:crypto.randomUUID(), confirmed:false, details:{
        ...details, kind:'farmSpeedRebased', outcome:'unknown', originalKey:uniqueKey, originalId:expectedId,
        batch, rebasedAt, resolution:'历史结果未知，已按当前农田和库存重新核对',
        snapshot:copy({ worldId, playerId, buildingId, farm, accelerators }),
      } };
      delete entry.pending[expectedId];
      delete entry.keys[uniqueKey];
      save();
      return true;
    }),
    rebaseProductionAfterHandoff: mutate('rebaseProductionAfterHandoff', ({ save, entry, audit, selectKeys }, worldId, playerId, snapshots, expectedPending = null) => {
      if (!snapshots.length) return 0;
      if (expectedPending) {
        const current = Object.entries(usageKeyRecords(entry, selectKeys, { kinds:['farmPlant', 'museumStart', 'baseSpend'],
          unconfirmedOnly:true, details:{ worldId, playerId } }));
        if (current.length !== expectedPending.size || current.some(([key, record]) => expectedPending.get(key) !== record.id))
          throw Error('同步期间材料占用已变化，请重新同步生产状态');
      }
      let archived = 0;
      for (const { key: uniqueKey, id, snapshot } of snapshots) {
        const record = entry.keys[uniqueKey], pending = entry.pending[record?.id];
        const details = record?.details;
        const farm = details?.kind === 'farmPlant';
        const factory = details?.kind === 'baseSpend' && details.evidence?.request === 'StartFactoryProduceRequest';
        const petJob = petFeedHandoffJob(record, pending);
        const pet = petJob && pending.uniqueKey === uniqueKey && plain(snapshot) && snapshot.buildingId === petJob.room
          && Array.isArray(snapshot.jobs) && Array.isArray(snapshot.mature) && plain(snapshot.stock)
          && details.materials.every(item => Object.hasOwn(snapshot.stock, item)
            && Number.isSafeInteger(snapshot.stock[item]) && snapshot.stock[item] >= 0);
        if ((!farm && !factory && !pet) || details.deferredFactoryKey || details.worldId !== worldId || details.playerId !== playerId
          || record.id !== id || record.confirmed || !pending || Object.values(pending.counters).some(value => value !== 0)) continue;
        record.details = { ...details, kind: pet ? 'petFeedRebased' : farm ? 'farmRebased' : 'factoryRebased',
          ...(pet ? { outcome: 'unknown' } : {}),
          resolution: '恢复托管时已同步生产状态，历史结果未知', rebasedAt: now(), snapshot: copy(snapshot) };
        delete entry.pending[record.id];
        if (factory) audit?.('expired', { id, uniqueKey, reservation:pending, details });
        archived++;
      }
      if (archived) save();
      return archived;
    }),
    archiveForgeAfterHandoff: mutate('archiveForgeAfterHandoff', ({ save, entry }, worldId, playerId, inspections) => {
      for (const { key: uniqueKey, record, batch } of inspections) {
        const current = entry.keys[uniqueKey], details = current?.details;
        const factory = /^([1-9]\d*)装备厂$/.exec(details?.buildingId ?? '');
        const prefix = details?.kind === 'forgeStart' ? 'forge' : details?.kind === 'forgeClaim' ? 'forgeClaim' : null;
        if (!factory || !prefix || uniqueKey !== prefix + ':' + worldId + ':' + factory[1]
          || (details.playerId != null && details.playerId !== playerId) || (details.worldId != null && details.worldId !== worldId)
          || current.id !== record.id || current.confirmed !== record.confirmed
          || JSON.stringify(details) !== JSON.stringify(record.details) || !plain(batch)
          || Object.hasOwn(entry.keys, 'forgeRebased:' + record.id)) throw new Error('旧锻造记录已变化，保留原记录并重新同步');
      }
      for (const { key: uniqueKey, record, batch } of inspections) {
        entry.keys['forgeRebased:' + record.id] = { ...record, details: { ...record.details,
          kind: 'forgeRebased', originalKind: record.details.kind, worldId, playerId, rebasedAt: now(), batch: copy(batch) } };
        // 日用量已经记账。同步只解除旧批次的占用，历史结果保留原状态。
        delete entry.pending[record.id];
        delete entry.keys[uniqueKey];
      }
      if (inspections.length) save();
      return inspections.length;
    }),
    reconcileMissingCleanup: mutate('reconcileMissingCleanup', ({ save, entry }, missing) => {
      let count = 0;
      for (const { key: uniqueKey, id } of missing) {
        if (!/^(equip-dispose|pet-release):[1-9]\d*$/.test(uniqueKey)) continue;
        const record = entry.keys[uniqueKey], pending = entry.pending[id];
        const counter = uniqueKey.startsWith('equip-dispose:') ? 'forgeDecomposed' : 'petReleased';
        if (!record || record.id !== id || record.confirmed || !pending || pending.uniqueKey !== uniqueKey
          || Object.entries(pending.counters).some(([name, value]) => value !== 0 && (name !== counter || value !== 1))) continue;
        if ((pending.day ?? entry.day) === entry.day && pending.counters[counter] === 1) {
          entry.confirmed[counter] = Number(entry.confirmed[counter] ?? 0) + 1;
        }
        record.confirmed = true;
        record.details = { ...record.details, resolution: '完整库存中已无此对象', checkedAt: now() };
        delete entry.pending[id];
        count++;
      }
      if (count) save();
      return count;
    }),
    updateKeyDetails: mutate('updateKeyDetails', ({ save, entry, audit }, uniqueKey, details, { expectedActivePendingId } = {}) => {
      if (!plain(details)) throw new Error('任务记录内容不合法');
      const record = Object.hasOwn(entry.keys, uniqueKey) ? entry.keys[uniqueKey] : null;
      if (expectedActivePendingId !== undefined && (record?.id !== expectedActivePendingId || record.confirmed ||
          record.expired || record.details?.active === false || !Object.hasOwn(entry.pending, record.id))) return false;
      if (!record) throw new Error('任务记录已不存在');
      const deactivated = record.confirmed && details.active === false && details.outcome !== 'returnChecking'
        && (record.details?.active !== false || record.details?.outcome === 'returnChecking');
      record.details = { ...copy(details),...(record.details?.journey ? { journey:record.details.journey } : {}) };
      save();
      if (deactivated) audit?.('released', {id:record.id,uniqueKey,details:record.details});
      return true;
    }),
    releaseCompletedKey: mutate('releaseCompletedKey', ({ save, entry, audit }, uniqueKey, { expectedRecordId, followReturned } = {}) => {
      const record = Object.hasOwn(entry.keys, uniqueKey) ? entry.keys[uniqueKey] : null;
      if (!record) return;
      if (expectedRecordId !== undefined && record.id !== expectedRecordId) return;
      if (!record.confirmed || Object.hasOwn(entry.pending, record.id)) throw new Error('待确认任务不可释放');
      if (record.details?.kind === 'factoryDeferred') return;
      const d = record.details;
      if (d?.kind === 'cityDispatch' && d.follow && !(followReturned === true && expectedRecordId === record.id)) {
        const slot = /^cityWar:(\d+):([1-9]\d*)$/.exec(uniqueKey);
        const { allyFleet, startedAt } = d.follow;
        if (!slot || slot[1] !== d.worldId || !/^[1-9]\d{0,18}$/.test(d.playerId) ||
            !/^[1-9]\d{0,18}:[1-9]\d*$/.test(allyFleet) || !Number.isSafeInteger(startedAt) ||
            !Number.isSafeInteger(d.warStartTime) || startedAt < d.warStartTime)
          throw Error('城战跟随记录未能核对，保留本队占用');
        const scope = 'cityWarFollow:' + d.worldId + ':' + d.playerId + ':' + slot[2];
        const prior = entry.keys[scope]?.details;
        const trips = prior?.kind === 'cityWarFollow' && prior.guildId === d.guildId &&
          prior.warStartTime === d.warStartTime && prior.scenarioId === d.scenarioId ? { ...prior.trips } : {};
        trips[allyFleet] = Math.max(trips[allyFleet] ?? 0, startedAt);
        entry.keys[scope] = { id:record.id, confirmed:true, details:{ kind:'cityWarFollow',
          worldId:d.worldId, playerId:d.playerId, guildId:d.guildId, scenarioId:d.scenarioId, warStartTime:d.warStartTime, trips } };
      }
      delete entry.keys[uniqueKey];
      save();
      audit?.('released', { id:record.id, uniqueKey, details:record.details });
    }),
    confirm: mutate('confirm', ({ save, entry, audit, findKeyById }, ticket, actualCounters = null, { observation } = {}) => {
      if (!ticket) return;
      if (!Object.hasOwn(entry.pending, ticket.id)) {
        const [uniqueKey, record] = findKeyById(ticket.id);
        if (record && (!audit || !record.confirmed)) {
          record.confirmed = true;
          save();
          audit?.('confirmed', { id:ticket.id, uniqueKey, reservation:{ day:ticket.day }, details:record.details, observation });
        }
        return;
      }
      const pending = entry.pending[ticket.id];
      const reserved = audit && { ...pending, counters:{ ...pending.counters }, day:pending.day ?? ticket.day };
      if (actualCounters !== null) {
        if (!plain(actualCounters) || Object.entries(actualCounters).some(([name, amount]) =>
          !Object.hasOwn(pending.counters, name) || !Number.isSafeInteger(amount) || amount < 0 || amount > pending.counters[name])) {
          throw new Error('实际消费必须在本次预留额度内');
        }
        for (const [name, amount] of Object.entries(actualCounters)) {
          if ((pending.day ?? ticket.day) === entry.day) entry.counters[name] -= pending.counters[name] - amount;
          pending.counters[name] = amount;
        }
      }
      if ((pending.day ?? ticket.day) === entry.day) for (const [name, amount] of Object.entries(pending.counters)) entry.confirmed[name] = Number(entry.confirmed[name] ?? 0) + amount;
      const uniqueKey = entry.pending[ticket.id].uniqueKey;
      const record = uniqueKey ? entry.keys[uniqueKey] : null;
      if (record?.id === ticket.id) record.confirmed = true;
      delete entry.pending[ticket.id];
      save();
      audit?.('confirmed', { id:ticket.id, uniqueKey, reservation:reserved, details:record?.id === ticket.id ? record.details : undefined,
        settled:pending.counters, actual:actualCounters, observation, countedDay:(pending.day ?? ticket.day) === entry.day ? entry.day : null });
    }),
    rejectGuildAidGift: mutate('rejectGuildAidGift', ({ save, entry }, ticket, dailyLimit) => {
      const pending = entry.pending[ticket?.id];
      const key = pending?.uniqueKey;
      const record = entry.keys[key];
      const details = record?.details;
      if (record?.id !== ticket?.id || details?.kind !== 'guildAidGift' || record.confirmed ||
          details.acknowledged || pending?.counters.guildAidGifts !== 1) throw Error('赠送预留已变化，请先核对');
      const day = pending.day ?? ticket.day;
      if (day === entry.day) entry.counters.guildAidGifts = Math.max(entry.confirmed.guildAidGifts ?? 0, entry.counters.guildAidGifts - 1);
      delete entry.pending[ticket.id];
      if (dailyLimit) {
        const limit = { kind:'guildAidGiftLimit', worldId:details.worldId, playerId:details.playerId, day };
        entry.keys[guildAidGiftLimitKey(limit)] = { id:ticket.id, confirmed:true, details:limit };
        delete entry.keys[key];
      } else {
        record.confirmed = true;
        record.details = { ...details, kind:'guildAidGiftRejected' };
      }
      save();
    }),
    cancel: mutate('cancel', ({ save, entry, audit, findKeyById }, ticket) => {
      if (!ticket) return;
      if (!Object.hasOwn(entry.pending, ticket.id)) {
        const [uniqueKey, record] = findKeyById(ticket.id);
        if (uniqueKey && (!audit || !record.confirmed)) {
          delete entry.keys[uniqueKey];
          save();
          audit?.('canceled', { id:ticket.id, uniqueKey, reservation:{ day:ticket.day }, details:record.details });
        }
        return;
      }
      const pending = entry.pending[ticket.id], countedDay = (pending.day ?? ticket.day) === entry.day ? entry.day : null;
      if (countedDay) for (const [name, amount] of Object.entries(pending.counters)) entry.counters[name] = Math.max(0, Number(entry.counters[name] ?? 0) - amount);
      const uniqueKey = pending.uniqueKey;
      const details = entry.keys[uniqueKey]?.id === ticket.id ? entry.keys[uniqueKey].details : undefined;
      if (uniqueKey && entry.keys[uniqueKey]?.id === ticket.id) delete entry.keys[uniqueKey];
      delete entry.pending[ticket.id];
      save();
      audit?.('canceled', { id:ticket.id, uniqueKey, reservation:{ ...pending, day:pending.day ?? ticket.day }, details, countedDay });
    }),
  };
}
