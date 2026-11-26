// 保留旧版军备字段的读入兼容。执行时使用对应模块的明细配置。
export const MILITARY_TOPICS = {
  farm: {
    actions: [
      { key:'farmAccelerate', label:'加速农田作物', fields:['farm.customPlant', 'farm.crops'] },
      { key:'farmRecruit', label:'联盟城市募兵', fields:['guildRecruit.cityRefs', 'guildRecruit.keepStock', 'guildRecruit.blockedMaterials', 'guildRecruit.dailyLimit'] },
    ],
  },
  pet: {
    actions: [
      { key:'petBreed', label:'开始培育海兽', fields:['pet.species', 'pet.quality', 'pet.universal', 'pet.dailyLimit', 'pet.claim', 'pet.feed'] },
      { key:'petLevel', label:'消耗海兽经验升级', fields:['petRoom.levels', 'petRoom.keepExp', 'petRoom.dailyLimit'] },
    ],
  },
  antique: {
    fields:['antique.maxActions'],
    actions: [
      { key:'antiqueStar', label:'消耗藏品碎片升星', fields:['antique.starQualities', 'antique.targetStar', 'antique.universal'] },
      { key:'antiqueSuit', label:'消耗藏品经验升级套装', fields:['antique.suitQualities', 'antique.goldReserve', 'antique.dailyGoldLimit'] },
    ],
  },
  order: {
    fields:['factory.demandPriority', 'factory.speedUpSources'],
    actions: [
      { key:'orderResident', label:'提交居民订单', fields:['resident.skipCrops', 'resident.skipProduction', 'resident.blockedMaterials', 'resident.minExp', 'resident.minGold', 'resident.dailyCap'] },
      { key:'orderCargo', label:'完成基地货轮贸易', fields:['cargo.dailyLoadLimit'] },
      { key:'orderFactorySpeed', label:'加速工厂生产', fields:['factory.disabledTypes', 'factory.speedUpItems'] },
    ],
  },
  forge: {
    fields:['forge.buildingIds'],
    actions: [
      { key:'forgeStart', label:'开始锻造装备', fields:['forge.recipeIds', 'forge.universal', 'forge.materialReserve', 'forge.universalReserve', 'forge.goldReserve', 'forge.dailyLimit', 'forge.dailyGoldLimit'] },
      { key:'forgeSpeed', label:'加速锻造批次', fields:[] },
    ],
  },
  hero: {
    actions: [
      { key:'heroStar', label:'消耗英雄碎片升星', fields:['heroes.heroIds', 'heroes.targetStar', 'heroes.universal'] },
      { key:'heroRecruit', label:'使用英雄招募卡', fields:[] },
    ],
  },
  city: {
    fields:['cityWar.fleetIds', 'cityWar.fleetRoles', 'cityWar.fleetTargets', 'cityWar.fleetSpeedLimits', 'cityWar.nativeCount',
      'cityWar.autoRepair', 'cityWar.repairBelowPercent', 'cityWar.maxRepairCost', 'cityWar.petrolReserve', 'cityWar.dailyPetrolLimit',
      'cityWar.dailyDispatchLimit', 'cityWar.reserveDuringWar'],
    actions: [
      { key:'cityAttack', label:'进攻接续', fields:['cityWar.targetMode', 'cityWar.targetPriority', 'cityWar.cityRefs'] },
      { key:'cityDefence', label:'防守接续', fields:['cityWar.defenceTargetMode', 'cityWar.defenceTargetPriority', 'cityWar.defenceCityRefs'] },
      { key:'cityMarch', label:'派遣钻石加速', fields:['cityWar.dispatchTargetSeconds', 'cityWar.dispatchSpeedUpWaitSeconds'] },
      { key:'cityRepair', label:'维修钻石加速', fields:['cityWar.repairSpeedUpWaitSeconds'] },
    ],
  },
};

export function militaryOptionKey(path) {
  const [group, key] = path.split('.');
  return group + key[0].toUpperCase() + key.slice(1);
}

export function militaryTopicFields(topic) {
  return [...(topic.fields ?? []), ...topic.actions.flatMap(action => action.fields)];
}

