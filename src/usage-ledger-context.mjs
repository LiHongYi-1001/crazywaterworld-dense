const cityActions = { cityDispatch:'派遣', cityRepair:'维修', cityWarSpeed:'加速' };
const factoryActions = {
  StartFactoryProduceRequest:'入队', CancelFactoryProduceRequest:'退队', SpeedUpFactoryProduceRequest:'队列加速',
};

const fleetActions = {
  cityMove:'手动派遣', treasureDispatch:'巨轮出征',treasureFollow:'巨轮跟随',treasureRepair:'巨轮维修',
  treasureSpeed:'巨轮加速',resourceFieldDispatch:'资源田占领',radarSend:'联盟情报派遣',
  manualFleetSpeed:'手动舰队加速',
  pirateFirst:'海盗首杀出征',pirateRepeat:'海盗出征',worldBoss:'世界首领出征',
  chipMine:'硅矿采集',chipMineCombat:'硅矿争夺',chipMineRecall:'硅矿撤回',
  limitedBoss:'入侵首领出征',limitedBossStage:'入侵预部署',limitedBossSpeed:'入侵行军加速',limitedBossRecall:'入侵舰队撤回',
};
const namedRequests = {ClickGoldRequest:'付费点金',FinishWorkerOrderRequest:'居民订单交付',
  FarmSpeedUpRequest:'农田催熟',SpeedUpUpgradeBuildingRequest:'建筑加速',FillCargoShipRequest:'贸易港装货',
  SpeedMakeEquipRequest:'装备锻造加速',CommonBuyGoodsRequest:'不差钱商人补料',
  MatchMakingCreateTeamRequest:'赛季 · 创建战队',TradeBuySpeedItemRequest:'海商王 · 购买商会指针',
  TradeCargoUpgradeRequest:'海商王 · 升级商船',
  DualCombineBuyStaminaRequest:'购买家园体力'};
const journeyName = {outbound:'去程出发',arrived:'抵达',returning:'返航出发',returned:'归队'};

export const usageLedgerScopes = ['cityWar','shop','production','fleet','diamond','activity','verification','usage'];

function price(value) {
  return typeof value?.id === 'string' && Number.isSafeInteger(value.count) && value.count >= 0
    ? { id:value.id, count:value.count } : null;
}

// 账本额度可能重复计入多个计数项。这里按已有凭据记录一份报价和一份实际消耗。
export function usageLedgerContext(details, { phase, reserved, actual, observation }) {
  if (!details) return null;
  const { kind } = details;
  const expected = details.expected ?? {}, route = details.observedRoute ?? {};
  const source = details.manual === true || details.origin === '手动' ? '手动' : details.origin;
  const journey = journeyName[phase];
  const location = journey ? route : {
    fromCityId:details.fromCityId??details.startCityId,cityId:details.cityId??expected.cityId,
    fromGrid:details.startGridIdx,toGrid:details.targetGridIdx??details.grid??expected.grid,
  };
  if (kind === 'guildAidClaim') {
    const confirmed = phase === 'confirmed';
    return { scope:'activity', action:'领取联盟互助物资', request:'GotMyGuildAidRequest',
      worldId:details.worldId, playerId:details.playerId, guildId:details.guildId, runKey:details.runKey,
      requestIds:details.ids, quantity:confirmed ? details.ids?.length : undefined,
      receivedItems:confirmed ? details.receiptItems?.map(([id,count])=>({id,count})) : undefined,
      evidence:confirmed ? (details.receiptItems?.length ? '物资回执与本人求助列表回读' : '本人求助列表回读') : null };
  }
  if (kind === 'manualGuildTech') {
    return {scope:'activity', action:'联盟科技研究', source:source??'手动', request:'UpgradeGuildTechRequest',
      techId:details.techId, techName:details.techName, beforeLevel:details.beforeLevel, targetLevel:details.beforeLevel+1,
      quotedCost:price({id:details.itemId,count:details.cost}),
      actualCost:phase==='confirmed'?price({id:details.itemId,count:details.observedDebit}):null,
      evidence:phase==='confirmed'?(observation==='guild-tech-level'?'科技等级回读':'升级回执'):null};
  }
  if (Object.hasOwn(cityActions, kind)) {
    const speed = kind === 'cityWarSpeed', confirmed = phase === 'confirmed';
    return {
      scope:'cityWar', action:journey ?? (speed ? (details.repair ? '维修加速' : details.returning ? '返航加速' : '去程加速') : cityActions[kind]),
      source:source ?? (speed ? undefined : '挂机'),buildingId:details.buildingId,...location,
      flightAt:route.at,
      phase:details.phase, originId:details.originId, warStartTime:details.warStartTime, warEndTime:details.warEndTime,
      ...(details.repairEvidence ? { source:source ?? '挂机', ...details.repairEvidence } : {}),
      quotedCost:price({ id:speed ? 'RUBY' : 'PETROL', count:speed ? details.cost : reserved?.cityWarPetrol }),
      actualCost:speed && confirmed ? price({ id:'RUBY', count:actual?.diamonds }) : null,
      evidence:journey ? '舰队航程回读' : confirmed ? (speed && actual?.diamonds != null ? '舰队与余额回读' : '舰队状态回读') : null,
    };
  }
  if (kind === 'shopTrade') {
    const [worldId, playerId] = /^\d+:\d+$/.test(details.role ?? '') ? details.role.split(':') : [];
    const quotedCost = price(details.price), confirmed = phase === 'confirmed';
    const matchedDebit = quotedCost && ((observation === 'shop-state' &&
      (quotedCost.count === 0 || details.changes?.[quotedCost.id] === -quotedCost.count)) ||
      (observation === 'shop-receipt-balance' && quotedCost.id === 'RUBY' && details.observedDiamondDebit === quotedCost.count));
    const balanceBefore = quotedCost?.id === 'RUBY' && details.changes?.RUBY === -quotedCost.count &&
      Number.isSafeInteger(details.balances?.RUBY) && details.balances.RUBY >= quotedCost.count ? details.balances.RUBY : undefined;
    return {
      scope:'shop', action:details.operation === 'refresh' ? '刷新货架' : details.shop === 'ad' ? '领取' : '购买',
      source,request:details.request,label:details.label, shop:details.shop, cycle:details.cycle, productId:details.productId, quantity:details.quantity,
      worldId, playerId, quotedCost, actualCost:confirmed && matchedDebit ? quotedCost : null, balanceBefore,
      balanceAfter:confirmed && matchedDebit && balanceBefore !== undefined ? balanceBefore-quotedCost.count : undefined,
      evidence:confirmed ? ({ 'shop-state':'货架与库存回读', 'shop-receipt':'服务器购买回执',
        'shop-receipt-balance':'服务器购买回执与钻石余额回读' })[observation] ?? null : null,
    };
  }
  if (kind === 'manualFactoryBatch') {
    return { scope:'production', action:'登记排产批次',source:'手动', buildingId:details.buildingId, productId:details.productId,
      quantity:details.remaining, supply:details.supply === true, evidence:phase === 'confirmed' ? '已登记本地批次' : null };
  }
  const { request, body, verify } = details.evidence ?? {};
  const name = request ?? expected.request ?? details.request;
  const estimatedDiamonds = reserved?.diamonds ?? details.quotedDiamonds ??
    (kind==='treasureSpeed' ? details.cost : expected.diamonds);
  const rubyQuote = estimatedDiamonds>0 ? price({id:'RUBY',count:estimatedDiamonds}) : null;
  const rubyActual = phase==='confirmed' ? price({id:'RUBY',count:actual?.diamonds??details.observedDiamondDebit}) : null;
  const balanceBefore = details.diamondBalanceBefore ?? (kind === 'homeland' && expected.kind === 'buyStamina'
    ? expected.diamondsBefore : undefined);
  const balanceAfter = rubyActual && Number.isSafeInteger(balanceBefore) && balanceBefore >= rubyActual.count
    ? balanceBefore - rubyActual.count : undefined;
  if (kind === 'baseSpend' && Object.hasOwn(factoryActions, request)) {
    return { scope:'production', action:factoryActions[request],source,request, buildingId:body?.buildingId,
      productId:body?.productId ?? verify?.productId, slot:body?.index, batchId:details.factoryBatchId,
      materials:details.materials, quotedItems:details.quotedItems,actualItems:phase==='confirmed'?details.observedItems:undefined,
      quotedCost:rubyQuote,actualCost:rubyActual,evidence:phase === 'confirmed' && details.observed === true ? '队列与库存回读' : null };
  }
  if (Object.hasOwn(fleetActions,kind)) {
    const actionLabel = kind === 'manualFleetSpeed' ? details.label ?? fleetActions[kind] : fleetActions[kind];
    const action = journey ?? (['treasureSpeed','limitedBossSpeed'].includes(kind)
      ? details.repair ? '维修加速' : details.returning || expected.returning ? '返航加速' : '去程加速' : actionLabel);
    return {scope:'fleet',action,source,request:name,label:details.label??expected.label,activity:details.activity??kind,
      buildingId:details.buildingId,...location,originId:details.originId,uid:details.uid,
      worldId:details.worldId??details.world,playerId:details.playerId??details.player,
      flightAt:route.at??details.moveStartTs,quotedCost:rubyQuote??price({id:'PETROL',count:details.quotedPetrol??expected.petrol}),
      actualCost:rubyActual,balanceBefore,balanceAfter,evidence:journey?'舰队航程回读':phase==='confirmed' ? observation??(kind==='manualFleetSpeed'?'舰队与余额回读':null) : null};
  }
  const debit = rubyQuote || rubyActual;
  return { scope:debit?'diamond':'activity', action:namedRequests[name] ?? (kind==='trialSweep' ?
    (details.mode==='paid'?'试炼钻石扫荡':'试炼免广告扫荡') : details.label??expected.label??kind??name??'业务动作'),
    source,request:name,label:details.label??expected.label,originId:details.originId,activity:typeof details.scope==='string'?details.scope.split(':')[0]:undefined,
    buildingId:details.buildingId??body?.buildingId,productId:details.productId,
    target:typeof details.target==='string'||typeof details.target==='number' ? details.target : expected.raidId??details.raidId,
    worldId:details.worldId??details.world,playerId:details.playerId??details.player,
    quotedCost:rubyQuote,actualCost:rubyActual,balanceBefore,balanceAfter,quotedItems:details.quotedItems,
    evidence:phase==='confirmed'?observation??(details.observed?'业务状态回读':null):null };
}
