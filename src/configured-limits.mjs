// 只用于用户设置的上限。服务器返回的 0 次、余额 0 和未同步值不转换。
export const limitOrUnlimited = value => value === 0 ? Number.MAX_SAFE_INTEGER : value;

const groups = {
  afk:'maxLevelsPerRound', building:'maxBuilds maxUpgrades', gather:'keyOpenPerRound',
  resident:'dailyCap', cargo:'dailyLoadLimit', pet:'dailyLimit', museum:'dailyGuideLimit maxDispatches',
  resources:'diamondDailyLimit', gold:'times', dailies:'arenaDailyLimit arenaSweepLimit arenaMaxPowerPercent',
  trials:'paidPerRaidLimit', radar:'dailyPetrolLimit',
  pirateHunt:'fuelBudget maxLevel typeFailureLimit', pirateSweep:'quota1 quota2 quota3',
  treasure:'maxProgress personalProgressLimit dailyDispatchLimit maxRepairCost dailyRepairPetrolLimit dailyDiamondLimit',
  cityWar:'maxRepairCost dailyPetrolLimit dailyDispatchLimit',
  forge:'dailyLimit dailyGoldLimit', antique:'maxActions dailyGoldLimit',
  appoint:'dailyLimit', catcher:'dailyLimit', blindBox:'dailyStarts dailyActions', ultra:'dailyLimit',
  snap:'dailyCards dailyStarts dailyActions dailyPaidMatches dailyDiamondBudget',
  expedition:'maxFailures dailyLimit', weekMerchant:'dailyLimit',
  heroRaidAuto:'maxFailures dailyTickets dailyLimit', welfareExtras:'wheelDailyCoins dailyLimit',
  pirateRoutine:'dailyLimit dailyPetrolLimit', chipMine:'dailyAttackLimit perTargetFailureLimit perFleetFailureLimit dailyPetrolLimit dailyDispatchLimit',
  limitedBoss:'perSceneLimit perFleetSceneLimit speedDailyLimit dailyDiamondBudget dailyPetrolLimit dailyDispatchLimit',
  heroExtra:'badgeDailyGoldLimit dailyLimit', guildRecruit:'dailyLimit', guildFort:'dailyLimit perRoundLimit',
  mainlineAuto:'maxFailures', trialAuto:'maxFailures dailyLimit', leagueBattle:'dailyLimit refreshDailyLimit',
  discountShop:'dailyDiamondLimit', petRoom:'dailyLimit', homeland:'maxActions dailyCoinLimit dailyStaminaLimit',
  merchant:'speedDailyLimit buySpeedDailyLimit dailyDiamondBudget speedPeriodLimit speedUpMaxPerLeg', guildMutual:'target askTarget',
  antiqueTickets:'dailyLimit', heroTickets:'dailyLimit', reconnect:'maxAttempts', snowball:'maxSteps',
};
export const zeroUnlimitedFields = new Set(Object.entries(groups).flatMap(([group, fields]) =>
  fields.split(' ').map(field => group + '.' + field)));
