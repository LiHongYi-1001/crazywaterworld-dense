import { createActionGuard, finishManualSpend, resourceReserve, usageLimits } from './automation-policy.mjs';
import { runBuildingFinishes } from './building-finish.mjs';
import { displayMaterial, RESOURCE } from './config.mjs';
import { readInventoryReservations } from './inventory-reservations.mjs';
import { readSpendState } from './spend-evidence.mjs';
import { displayBuilding, makeTypeResolver, surveyWorld, topLevel, upgradeRow } from './world.mjs';

const builds = { build:'BuildBuildingRequest', upgrade:'UpgradeBuildingRequest', finish:'FinishUpgradeBuildingRequest' };
const labels = { build:'建造', upgrade:'升级', finish:'竣工' };
const natural = value => Number.isSafeInteger(value) && value >= 0;
const clock = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
const rows = (config, table) => config?.tables?.[table]?.data ?? [];

function finishAction(building, config, now, protocol) {
  const { buildingId, level, buildStartTime: startAt = 0, buildFinishTime: finishAt = 0 } = building;
  const name = displayBuilding(config,building);
  const timingKnown = finishAt > 0 && finishAt >= startAt;
  const action = timingKnown && finishAt <= now ? 'finish' : null;
  const blockers = [];
  if (!timingKnown) blockers.push('施工时间待同步');
  if (action && !protocol[builds.finish]) blockers.push('当前协议缺少竣工入口');
  return {
    buildingId, name, level, startAt, finishAt, action, materials:[],
    blockers,
  };
}

async function buildingPlan(client, protocol, config, settings, player, ledger, target) {
  const water = await readSpendState(client,'OnWater');
  if (!Array.isArray(water?.building) || water.building.some(row => typeof row?.buildingId !== 'string' || !row.buildingId ||
      !natural(row.level ?? 0) || !natural(row.buildStartTime ?? 0) || !natural(row.buildFinishTime ?? 0)) ||
      new Set(water.building.map(row => row.buildingId)).size !== water.building.length) throw Error('建筑清单未完整同步');
  if (target?.action === 'finish') {
    const building = water.building.find(row => row.buildingId === target.buildingId);
    const row = building && finishAction({level:0,...building,type:makeTypeResolver(config)(building.buildingId)},config,clock(client),protocol);
    return row ? [row] : [];
  }

  const [bag, resources] = await Promise.all([
    readSpendState(client,'AllItem').catch(() => null),
    readSpendState(client,'AllResource').catch(() => null),
  ]);
  const replies = { OnWaterRequest:water, AllItemRequest:bag, AllResourceRequest:resources };
  let allocation, reservationError;
  const priority = settings.factory.demandPriority ?? [];
  const position = priority.indexOf('building');
  const higher = position < 0 ? priority : priority.slice(0,position);
  const includeCargo = higher.includes('cargo');
  try {
    allocation = await readInventoryReservations(client,config,settings,player,ledger,'building',{
      replies,protocol,view:'orders',includeCargo,includeWeekOrder:includeCargo || higher.includes('merchant'),
    });
  } catch (error) { reservationError = error.message; }
  const survey = allocation?.survey ?? await surveyWorld(client,protocol,{config,player,view:'orders',ordersOnly:true,includeWeekOrder:false,replies});
  const unlocks = new Map(rows(config,'BuildingUnlockCfg').map(row => [row.buildingId,row]));
  const types = new Map(rows(config,'BuildingCfg').map(row => [row.buildingType,row.name]));
  const buildings = new Map(survey.buildings.map(row => [row.buildingId,row]));
  const levelsByType = new Map();
  for (const row of buildings.values()) levelsByType.set(row.type,Math.max(levelsByType.get(row.type) ?? 0,row.level));
  for (const row of unlocks.values()) if (!buildings.has(row.buildingId)) {
    buildings.set(row.buildingId,{buildingId:row.buildingId,type:row.buildingType,level:0,population:0});
  }
  const actorLevel = player?.level;
  const bagKnown = survey.stockKnown && new Set(bag.items.map(item => item.itemId ?? item.id)).size === bag.items.length;
  const resourceKeys = new Set(Object.values(RESOURCE));
  const knownResources = new Set();
  const balanceRows = Array.isArray(resources?.list) ? resources.list : [];
  for (const row of balanceRows) if (natural(row.amount) && balanceRows.filter(other => other.res === row.res).length === 1) {
    knownResources.add(RESOURCE[row.res]);
  }
  let diamondsUsed;
  const result = [];
  for (const building of buildings.values()) {
    const { buildingId, type, level } = building;
    if (target && buildingId !== target.buildingId) continue;
    if (building.buildStartTime > 0 || building.buildFinishTime > 0) {
      result.push(finishAction(building,config,survey.serverNow,protocol));
      continue;
    }
    const action = level === 0 ? 'build' : 'upgrade';
    const rule = level === 0 ? unlocks.get(buildingId) : upgradeRow(config,type,level + 1);
    if (!rule && level > 0 && level === topLevel(config,type)) continue;
    const row = {buildingId,name:displayBuilding(config,building),level,startAt:0,finishAt:0,action,materials:[],blockers:[]};
    result.push(row);
    const { blockers } = row;
    if (!rule) { blockers.push('缺少建设配置'); continue; }
    if (!protocol[builds[action]]) blockers.push('当前协议缺少' + labels[action] + '入口');
    if (!natural(actorLevel) || actorLevel < (rule.playerLevel ?? 0)) {
      blockers.push(natural(actorLevel) ? '角色需 ' + rule.playerLevel + ' 级，当前 ' + actorLevel + ' 级' : '角色等级待同步');
      row.locked = true;
    }
    if (!natural(survey.population) || survey.population < (rule.curPeople ?? 0)) {
      blockers.push('人口需 ' + rule.curPeople + ' 人，当前 ' + (natural(survey.population) ? survey.population : '待同步'));
      row.locked = true;
    }
    for (const [id, required] of rule.condition ?? []) {
      const prerequisite = level === 0 ? buildings.get(id) : null;
      const current = (level === 0 ? prerequisite?.level : levelsByType.get(id)) ?? 0;
      const name = prerequisite ? displayBuilding(config,prerequisite) : types.get(id) ?? id;
      if (current < required) {
        blockers.push(name + '需 ' + required + ' 级，当前 ' + current + ' 级');
        row.locked = true;
      }
    }
    const effects = upgradeRow(config,type,level+1)?.effect ?? [];
    const population = effects.reduce((count,[name,value]) => name === '人口增加' ? count + Number(value) : count,0);
    const gain = Math.max(0,population - building.population);
    const projected = survey.futurePopulation + gain;
    if (gain > 0 && (!natural(projected) || !natural(survey.maxPopulation) || projected > survey.maxPopulation)) {
      blockers.push('人口上限需 ' + projected + '，当前 ' + survey.maxPopulation);
      row.locked = true;
    }
    if (rule.consume != null && (!Array.isArray(rule.consume) || rule.consume.some(item => !item?.[0] || !natural(Number(item[1]))))) {
      blockers.push('建材配置未完整同步');
      continue;
    }
    const requirements = new Map();
    for (const [id, count] of rule.consume ?? []) if (Number(count) > 0) requirements.set(id,(requirements.get(id) ?? 0)+Number(count));
    if (requirements.size && reservationError) blockers.push(reservationError);
    for (const [id,num] of requirements) {
      const known = resourceKeys.has(id) ? knownResources.has(id) : bagKnown;
      const owned = known ? survey.have(id) : null;
      const available = owned == null ? null : allocation?.reservations?.available('building',id)
        ?? Math.max(0,owned-resourceReserve(settings,id));
      const name = displayMaterial(config,id);
      row.materials.push({id,name,num,owned,available});
      if (available == null) blockers.push(name + '余额待同步');
      else if (available < num) blockers.push(name + '缺 ' + (num-available));
      if (id === 'RUBY') {
        if (!settings.resources.allowDiamonds) blockers.push('钻石消耗总开关已关闭');
        else {
          diamondsUsed ??= ledger.snapshot({includeFactoryTasks:false}).counters.diamonds ?? 0;
          if (diamondsUsed + num > usageLimits(settings).diamonds) blockers.push('超过今日钻石额度');
        }
      }
    }
  }
  return result;
}

export async function readBuildingActions(client, protocol, config, settings, player, ledger) {
  return buildingPlan(client,protocol,config,settings,player,ledger);
}

export async function executeBuildingAction(client, protocol, config, getSettings, player, ledger, enabled, target, flow) {
  if (!Object.hasOwn(builds,target.action) || !Array.isArray(target.costs)) throw Error('建筑操作信息不完整，请刷新后重试');
  const settings = getSettings(), epoch = client.connectionEpoch;
  const current = () => enabled() && getSettings() === settings && client.connectionEpoch === epoch;
  const [row] = await buildingPlan(client,protocol,config,settings,player,ledger,target);
  if (!current() || !row || ['action','level','startAt','finishAt'].some(key => row[key] !== target[key])) {
    throw Error('账号或施工状态已变化，请重新确认');
  }
  if (row.blockers.length) throw Error(row.blockers.join('、'));
  const costs = row.materials.map(({id,num}) => ({id,num}));
  if (costs.length !== target.costs.length || costs.some(({id,num},index) => id !== target.costs[index]?.id || num !== target.costs[index]?.num)) {
    throw Error('材料用量已变化，请重新确认');
  }
  const { action, buildingId, level, startAt, finishAt } = row;
  const label = labels[action] + row.name;
  const request = builds[action];
  const step = {kind:'manualBuildingConstruction',request,body:{buildingId},costs,verify:{level:level+1,startAt,finishAt},label,manualOperation:flow?.id};
  const display = outcome => ({ok:outcome.ok,status:outcome.status,reason:outcome.reason,label:label + (outcome.ok ? '已确认' : '结果待核验')});
  let outcome;
  if (action === 'finish') {
    [outcome] = await runBuildingFinishes(client,protocol,[{...step,kind:'finishUpgrade'}],{
      player,config,enabled:current,getSettings,window:400,timeout:8000,rejected:new Set(),manual:true,
    });
  } else {
    const guard = createActionGuard(client,getSettings,ledger,{player,enabled:current});
    step.materialReserves = Object.fromEntries(row.materials.map(({id,owned,available}) => [id,owned-available]));
    const ticket = await guard.before(step);
    let error;
    try { await client.sendWatch(request,step.body,{window:400,beforeSend:() => current() && ticket.beforeSend()}); }
    catch (cause) { error = cause; }
    return finishManualSpend(guard,step,ticket,error,flow,display);
  }
  if (!outcome.ok && outcome.status !== 'unknown') throw Error(outcome.error ?? outcome.reason ?? '建筑操作未发送');
  return display(outcome);
}
