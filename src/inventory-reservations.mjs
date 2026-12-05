import { limitOrUnlimited } from './configured-limits.mjs';
import { residentFilter, productsUsingCrops, resourceReserve } from './automation-policy.mjs';
import { normalize } from './worlds.mjs';
import { activityProductionEnabled } from './activity-automation.mjs';
import { surveyProductionEligibility } from './production-eligibility.mjs';

export function readyStockFirst(rows, available, requirements = row => row.requirements, eligible = () => true) {
  const ready = [], waiting = [], used = new Map();
  for (const row of rows) {
    const need = requirements(row);
    if (!eligible(row) || !need?.length || need.some(item => !item?.id || !Number.isSafeInteger(item.num) || item.num <= 0)) {
      waiting.push(row);
      continue;
    }
    const totals = new Map();
    for (const { id, num } of need) totals.set(id, (totals.get(id) ?? 0) + num);
    if ([...totals].some(([id, num]) => !(available(id) - (used.get(id) ?? 0) >= num))) {
      waiting.push(row);
      continue;
    }
    for (const [id, num] of totals) used.set(id, (used.get(id) ?? 0) + num);
    ready.push(row);
  }
  return [...ready, ...waiting];
}

function constructionNeeds(survey, config, settings) {
  if (!settings.loop.world || !settings.building.enabled) return [];
  const buildings=survey.buildings??[], definitions=config?.tables??{};
  const levels=new Map(buildings.map(building=>[building.buildingId,building.level]));
  const byType=new Map();
  for(const building of buildings)byType.set(building.type,Math.max(byType.get(building.type)??0,building.level));
  const candidates=[];
  for(const building of buildings){
    if(!building.type||building.buildStartTime||building.buildFinishTime||settings.building.disabledTypes.some(id=>id===building.type||id===building.buildingId))continue;
    const fresh=building.level===0;
    if(fresh?!settings.building.build:!settings.building.upgrade)continue;
    const row=fresh?(definitions.BuildingUnlockCfg?.data??[]).find(row=>row.buildingId===building.buildingId)
      :(definitions.BuildingUpgradeCfg?.data??[]).find(row=>row.buildingType===building.type&&row.level===building.level+1);
    if(!row||row.playerLevel>(survey.player?.level??0)||row.curPeople>survey.population
      ||(row.condition??[]).some(([id,level])=>(fresh?levels:byType).get(id)<level||!(fresh?levels:byType).has(id)))continue;
    const target=(definitions.BuildingUpgradeCfg?.data??[]).find(row=>row.buildingType===building.type&&row.level===building.level+1);
    const gain=Math.max(0,(target?.effect??[]).filter(([effect])=>effect==='人口增加').reduce((sum,[,value])=>sum+value,0)-(building.population??0));
    candidates.push({buildingId:building.buildingId,fresh,gain,people:row.curPeople??0,time:row.costTime??0,requirements:(row.consume??[]).map(([id,num])=>({id,num}))});
  }
  candidates.sort((a,b)=>a.people-b.people||a.time-b.time);
  let builds=0,upgrades=0,population=survey.futurePopulation??survey.population;
  return candidates.filter(row=>{
    if(row.fresh?builds>=limitOrUnlimited(settings.building.maxBuilds):upgrades>=limitOrUnlimited(settings.building.maxUpgrades))return false;
    if(population+row.gain>survey.maxPopulation)return false;
    if(row.fresh)builds++;else upgrades++;
    population+=row.gain;return true;
  }).map(row=>({source:'building',buildingId:row.buildingId,requirements:row.requirements}));
}

export function createInventoryReservations(survey, settings, { extraDemand = [], usage = {}, config } = {}) {
  const priority = settings?.factory?.demandPriority;
  if (!Array.isArray(priority)) return null;
  if (settings.resident?.skipCropIngredients && !survey.cropProducts) {
    const crops = survey.cropIds ?? config?.tables?.FarmlandPlantCfg?.data?.map(row => row.id) ?? [];
    survey = { ...survey, cropProducts:productsUsingCrops(crops, config?.tables?.BuildingProduceCfg?.data ?? []) };
  }
  const rank = source => priority.includes(source) ? priority.indexOf(source) : priority.length;
  const records = [
    ...survey.orders.map(order => ({source:'resident', order, requirements:order.requirements})),
    {source:'merchant', requirements:[...(survey.weekOrder ?? [])].map(([id,num])=>({id,num}))},
    ...(survey.cargoOrders ?? [{requirements:[...(survey.cargoOrder ?? [])].map(([id,num])=>({id,num}))}])
      .map(row=>({...row,source:'cargo'})),
    ...constructionNeeds(survey,config,settings),
    ...extraDemand.filter(row => !row.speedUpOnly && row.source !== 'factory' && priority.includes(row.source)),
  ].filter(row=>activityProductionEnabled(settings,row.source)).sort((a,b) => rank(a.source)-rank(b.source));
  const bySource = new Map(), held = new Map(), needs = new Map(), spent = new Map();
  const inputHolds = new Map();
  const cargoMaterials = new Set(records.filter(row => row.source === 'cargo').flatMap(row => (row.requirements ?? []).map(item => item.id)));
  const existingFactoryPlan = settings.loop?.world && settings.factory.enabled && settings.factory.demandFirst &&
    (settings.factory.produce || settings.factory.cooperateNative);
  const nativeActive = survey.autoProduceForever || survey.autoProduceEndTime > (survey.serverNow ?? survey.now);
  const canPlan = recipe => (survey.factories ?? survey.buildings ?? []).some(building =>
    building.factory && building.type === recipe.buildType && building.level >= Math.max(1,recipe.unlockLevel) &&
    !settings.factory.disabledTypes.includes(building.type) && !settings.factory.disabledTypes.includes(building.buildingId) &&
    (nativeActive && building.factory.autoProductId ? settings.factory.cooperateNative : settings.factory.produce));
  const eligibility=surveyProductionEligibility(survey,config,settings), accepted=[], skipped=[];
  let residentCount = Math.max(survey.orderOfTheDay?.orderNum ?? 0, usage.counters?.residentOrders ?? 0);
  const available = id => Math.max(0, survey.have(id) - resourceReserve(settings,id) - (held.get(id) ?? 0));
  const residentAllowed = row => !row.order || (!row.order.refreshTime && !row.order.refreshPending && row.order.orderKey !== null &&
    !residentFilter(row.order,{...survey, available, orderOfTheDay:{...survey.orderOfTheDay,orderNum:residentCount}}, settings, usage));
  function* prioritizedRecords() {
    for (const source of new Set(records.map(row => row.source))) {
      const group = records.filter(row => row.source === source);
      yield* source === 'resident' || source === 'cargo' ? readyStockFirst(group, available, undefined, residentAllowed) : group;
    }
  }
  for (const row of prioritizedRecords()) {
    if (!row.requirements?.length || row.requirements.some(item => !item.id || !Number.isSafeInteger(item.num) || item.num <= 0)) continue;
    if (!residentAllowed(row)) continue;
    let inputs;
    const reserveInputs = existingFactoryPlan && priority.includes(row.source) && rank(row.source) < rank('cargo') && cargoMaterials.size;
    const blockers=eligibility(row.requirements,{reserve:true, onFactoryInputs:reserveInputs ? (value,recipes) => {
      if ([...recipes].every(canPlan)) inputs = value;
    } : undefined});
    if(blockers.length){skipped.push({record:row,blockers});continue;}
    accepted.push(row);
    const source = bySource.get(row.source) ?? new Map();
    const required = needs.get(row.source) ?? new Map();
    if (row.order && row.requirements.every(item => available(item.id) >= item.num)) residentCount++;
    for (const {id,num} of row.requirements) {
      const amount = Math.min(num, available(id));
      source.set(id, (source.get(id) ?? 0) + amount);
      required.set(id,(required.get(id)??0)+num);
      held.set(id, (held.get(id) ?? 0) + amount);
    }
    bySource.set(row.source,source);
    needs.set(row.source,required);
    if (inputs) for (const [id, num] of inputs) {
      if (!cargoMaterials.has(id)) continue;
      const amount = Math.min(num, available(id));
      if (!amount) continue;
      const items = inputHolds.get(row.source) ?? new Map();
      items.set(id, (items.get(id) ?? 0) + amount);
      inputHolds.set(row.source, items);
      held.set(id, (held.get(id) ?? 0) + amount);
    }
  }
  const availableHolds = (source, fastInputs = false) => [inputHolds, bySource].flatMap((group, index) =>
    [...group].filter(([owner]) => (fastInputs && index === 0) || owner === source || rank(owner) > rank(source))
      .sort(([a],[b]) => Number(b===source)-Number(a===source) || rank(b)-rank(a)));
  const credit = (source, id, fastInputs = false) => {
    let amount = 0;
    for (const [owner, items] of bySource) if (owner === source || rank(owner) > rank(source)) amount += items.get(id) ?? 0;
    for (const [owner, items] of inputHolds) if (fastInputs || owner === source || rank(owner) > rank(source)) amount += items.get(id) ?? 0;
    return amount;
  };
  return { bySource, inputHolds, held, needs, spent, rank, credit, accepted, skipped,
    consume(source, id, amount, fastInputs = false) {
      const consumed=spent.get(source)??new Map();
      consumed.set(id,(consumed.get(id)??0)+amount); spent.set(source,consumed);
      let remaining = amount;
      for (const [,items] of availableHolds(source,fastInputs)) {
        const used = Math.min(remaining,items.get(id) ?? 0);
        items.set(id,(items.get(id) ?? 0)-used); remaining -= used;
      }
      return remaining;
    },
    available(source, id) { return Math.max(0, survey.have(id)-resourceReserve(settings,id)-(held.get(id)??0)+credit(source,id)); },
  };
}

export async function readInventoryReservations(client, config, settings, player, ledger, source, {
  replies, protocol:providedProtocol, view, includeCargo = true, includeWeekOrder,
} = {}) {
  if (!settings?.factory?.demandPriority || !player) return null;
  const priority=settings.factory.demandPriority, position=priority.indexOf(source);
  const higher=priority.filter((_,index)=>position<0||index<position);
  if (!higher.length && source === 'cargo' && !config?.tables?.BuildingProduceCfg?.data?.length) {
    const bag=normalize(await client.request('AllItemRequest',{},'AllItemResponse'));
    if(!Array.isArray(bag?.items)||bag.items.some(item=>!Number.isSafeInteger(item.num)||item.num<0)) throw Error('库存未完整同步');
    const stock=new Map(bag.items.map(item=>[item.itemId,item.num]));
    const survey={stock,have:id=>stock.get(id)??0,orders:[]};
    return {survey,reservations:createInventoryReservations(survey,settings)};
  }
  const [{surveyWorld},{surveyBaseAutomation,baseDemands},{loadProtocol}] = await Promise.all([
    import('./world.mjs'),import('./base-automation.mjs'),import('./proto.mjs'),
  ]);
  const protocol=providedProtocol ?? loadProtocol();
  const survey=await surveyWorld(client,protocol,{config,player,ordersOnly:true,includeCargo,includeWeekOrder,replies,view});
  if (survey.orderCheckError) throw Error(survey.orderCheckError);
  if(!higher.length)return {survey,reservations:createInventoryReservations(survey,settings,{config,usage:ledger?.snapshot()})};
  const readSettings={...settings,factory:{...settings.factory,demandFirst:true,demandPriority:higher}};
  const extra=await surveyBaseAutomation(client,protocol,config,player,readSettings,survey,{ledger,demandsOnly:source==='refugee'||source==='heroRaid'});
  if (!extra.demandKnown) throw Error('高优需求尚未完整同步，请稍后重新核对预留');
  const extraDemand=baseDemands(extra,config,readSettings);
  const reservations=createInventoryReservations(survey,settings,{config,extraDemand,usage:ledger?.snapshot()});
  return {survey,reservations,extraDemand};
}
