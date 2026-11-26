import { createHash } from 'node:crypto';
import { exactAutomationId, nativePreferenceEnabled } from './automation-policy.mjs';
import { displayMaterial } from './config.mjs';
import { factoryRecipeAvailability,makeTypeResolver } from './world.mjs';
import { normalize } from './worlds.mjs';
import { monthCardEffect, readMonthCards } from './month-card.mjs';

const rows=(config,table)=>config?.tables?.[table]?.data??[];
const requestOf=(kind,value)=>kind==='farm'?'SetAutoFarmingRequest':
  ['forge','pet'].includes(kind)?'SetBuildingAutoWorkRequest':
  value?'SetFactoryAutoProduceRequest':'CancelFactoryAutoProduceRequest';
const vipEffect = (config, player, name) => {
  const level = player?.vip?.vipLevel;
  const effects = rows(config, 'VipLevelCfg').find(row => row.level === level)?.effects;
  if (level === 0) return false;
  return Array.isArray(effects) ? effects.some(([effect, value]) => effect === name && value > 0) : null;
};
const buildingType = { forge: '装备厂', pet: '宠物培育室' };
const moduleType = {
  forge: ['自动锻造', '大月卡'], pet: ['自动培育', 'VIP 8'], farm: ['自动种植', 'VIP 6'],
};
const farmConflict = settings => !!settings && nativePreferenceEnabled(settings, 'farm') &&
  (settings.farm.customPlant || !settings.farm.autoPlant);
const actorOf = player => [exactAutomationId(player.worldId), exactAutomationId(player.playerId)];

async function readForgeEntitlement(client, protocol, config) {
  return monthCardEffect(await readMonthCards(client, protocol), config, '装备工厂自动锻造');
}

function readNativeBuildings(water, config, type) {
  if (!Array.isArray(water?.building)) throw Error('建筑状态待同步');
  const resolveType = makeTypeResolver(config);
  const buildings = water.building.filter(row => typeof row?.buildingId === 'string' &&
    row.level > 0 && resolveType(row.buildingId) === type).map(row => ({
    buildingId: row.buildingId,
    enabled: typeof row.auto === 'boolean' ? row.auto : null,
    blocked: row.buildStartTime > 0 || row.buildFinishTime > 0,
  }));
  return buildings.sort((a, b) => a.buildingId.localeCompare(b.buildingId, 'zh-CN', { numeric:true }));
}

export async function readNativeModuleWork(client, protocol, config, player, kind, settings) {
  const available = {supported:false, canEnable:false, canDisable:false, enabled:null};
  if (kind === 'radar') {
    const entitlement = monthCardEffect(await readMonthCards(client, protocol), config, '联盟情报自动执行');
    const status = entitlement === null ? '小月卡权益待核对' : !entitlement ? '小月卡权益未开通'
      : !(player.level >= 30) ? '情报权益 30 级可用' : !exactAutomationId(player.guildId) ? '情报权益待入盟' : '小月卡情报权益有效';
    return {...available, entitlement, status, detail:'小月卡有效、已入盟且角色达到 30 级时，可在游戏内一键领取已完成的情报。'};
  }
  if (kind === 'daily-challenges') {
    const entitlement = monthCardEffect(await readMonthCards(client, protocol), config, '试炼扫荡次数');
    const status = entitlement === null ? '小月卡扫荡权益待核对' : entitlement ? '小月卡扫荡加成有效' : '小月卡扫荡加成未开通';
    return {...available, entitlement, status, detail:'小月卡额外扫荡次数随权益生效，可用次数以游戏回包为准。'};
  }
  const water = await client.request('OnWaterRequest', {}, 'OnWaterResponse', 8000);
  if (kind === 'factory') {
    if (!Array.isArray(water?.building)) throw Error('工厂状态待同步');
    const entitlement = monthCardEffect(await readMonthCards(client, protocol), config, '第二生产位');
    const status = entitlement === true ? '双倍生产有效' : entitlement === false ? '双倍生产未开通' : '双倍生产权益待核对';
    const autoProduceEndTime = normalize(water.autoProduceEndTime);
    const now = Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
    const active = water.autoProduceForever === true || autoProduceEndTime > now;
    const count = water.building.filter(row => row?.level > 0 && row.factory?.autoProductId).length;
    return {...available, entitlement, enabled:active && count > 0,
      status:status + (active && count ? ' · 自动 '+count+' 厂' : ' · 游戏内自动未开'),
      detail:'小月卡提供第二生产位。游戏内自动生产另有时效或永久授权，由各厂指定产物，当前'+
        (active ? '有自动生产授权，' + count + ' 座工厂设置了产物。' : '无有效的自动生产授权。')};
  }
  const [feature, source] = moduleType[kind];
  const entitlement = kind === 'forge' ? await readForgeEntitlement(client, protocol, config)
    : vipEffect(config, player, kind === 'farm' ? '农田自动种植' : '宠物自动培育');
  const buildings = kind === 'farm' ? [{buildingId:'',enabled:typeof water?.autoFarming === 'boolean' ? water.autoFarming : null,blocked:false}]
    : readNativeBuildings(water, config, buildingType[kind]);
  const known = buildings.length > 0 && buildings.every(row => row.enabled !== null);
  const on = buildings.filter(row => row.enabled === true).length;
  const partial = on > 0 && on < buildings.length;
  const supported = !!protocol[requestOf(kind, '')];
  const conflict = kind === 'farm' && farmConflict(settings);
  const status = !known ? (buildings.length ? '游戏内状态待核对' : '暂无已建成建筑')
    : partial ? '游戏内已开 '+on+'/'+buildings.length : on ? '已开启游戏内自动'
      : entitlement === true ? '游戏内自动已关' : entitlement === null ? source+'权益待核对' : '自动未开 · '+source+'权益未满足';
  const effect = kind === 'forge' ? '开启后由游戏自动锻造，控制台跳过该厂的下单、领取和加速。'
    : kind === 'pet' ? '开启后由游戏自动培育，控制台暂停培育、领取和喂养。'
      : '开启后由游戏负责自动种植，控制台跳过自行种植。';
  return {entitlement, enabled:known ? on > 0 : null, partial, supported, status, buildings,
    canEnable:supported && known && entitlement === true && !conflict && on < buildings.length &&
      buildings.every(row => row.enabled || !row.blocked),
    canDisable:supported && known && on > 0 && buildings.every(row => !row.enabled || !row.blocked),
    detail:feature+'需要'+source+'权益。'+effect+
      (conflict ? ' 当前已保存的农田托管设置会关闭游戏内自动种植，调整保存后可开启。' : '')};
}

export async function setNativeModuleWork(client, protocol, config, player, ledger, quoted, target, enabled, getSettings) {
  const {kind, view} = quoted;
  const active = () => enabled() && !(kind === 'farm' && target && farmConflict(getSettings()));
  const current = await readNativeModuleWork(client, protocol, config, player, kind, getSettings());
  if (!active() || JSON.stringify(view) !== JSON.stringify(current)) throw Error('游戏内开关或权益已变化，请重新核对');
  if (!(target ? current.canEnable : current.canDisable)) throw Error('当前条件无法切换游戏内自动');
  const changes = current.buildings.filter(row => row.enabled !== target);
  const desired = target ? 'on' : '', action = target ? '开启' : '关闭';
  let done = 0;
  for (const row of changes) {
    try {
      const quote = await readNativeWork(client, protocol, config, player, row.buildingId, kind);
      if ((quote.target === 'on') !== row.enabled) throw Error('游戏开关状态已变化');
      const result = await setNativeWork(client, protocol, config, player, ledger, quote, desired, active);
      if (!result.ok) return {ok:false,label:'已确认'+done+'/'+changes.length+'项，下一项待确认'};
      done++;
    } catch (error) {
      if (!done) throw error;
      return {ok:false,label:'已确认'+done+'/'+changes.length+'项，剩余未完成：'+error.message};
    }
  }
  return {ok:true,label:'已'+action+'游戏内'+moduleType[kind][0]+'（'+done+'项）'};
}

export async function readNativeForgeStatus(client, protocol, config) {
  const water = await client.request('OnWaterRequest', {}, 'OnWaterResponse', 8000);
  return { entitlement: await readForgeEntitlement(client, protocol, config),
    buildings: readNativeBuildings(water, config, '装备厂'),
    canToggle: !!protocol.SetBuildingAutoWorkRequest };
}

export async function readNativeWork(client,protocol,config,player,buildingId,kind) {
  const raw = await client.request('OnWaterRequest',{},'OnWaterResponse',8000);
  const water=normalize(raw);
  const actor=actorOf(player);
  if (kind === 'farm') {
    if (typeof raw?.autoFarming !== 'boolean') throw Error('游戏内自动种植状态待同步');
    const supported=!!protocol.SetAutoFarmingRequest;
    return {kind,buildingId,actor,active:vipEffect(config,player,'农田自动种植')===true,
      target:raw.autoFarming?'on':'',options:supported?[{id:'on'}]:[],canStop:supported,blocked:false};
  }
  const buildings=water?.building?.filter(row=>row.buildingId===buildingId)??[];
  const building=buildings.length===1?buildings[0]:null,type=makeTypeResolver(config)(buildingId);
  if(!building||!(building.level>0)||!type||buildingType[kind]&&type!==buildingType[kind]||kind==='factory'&&!building.factory)
    throw Error('工厂类型、等级或生产状态未确认');
  const now=Math.floor((Date.now()+(client.serverClockOffsetMs||0))/1000);
  let active=false, target='', price=null,duration=null,endTime=null;
  let options=[];
  if(kind==='factory'){
    active=water.autoProduceForever===true||water.autoProduceEndTime>now;
    endTime=water.autoProduceForever?null:water.autoProduceEndTime??null;
    target=building.factory.autoProductId||'';
    const param=name=>rows(config,'BuildingProduceParamCfg').find(row=>row.paramName===name)?.paramValue;
    const priceConfig=param('自动生产钻石消耗'),timeConfig=param('自动生产时间');
    price=Number.isSafeInteger(priceConfig)&&priceConfig>0?priceConfig:null;
    duration=Number.isSafeInteger(timeConfig)&&timeConfig>0?timeConfig:null;
    options=rows(config,'BuildingProduceCfg').filter(row=>row.buildType===type&&row.unlockLevel<=building.level&&
      factoryRecipeAvailability(row,client.festivals,now).allowed).map(row=>({id:row.itemId,name:displayMaterial(config,row.itemId)}));
  }else{
    const state = raw.building.find(row => row.buildingId === buildingId)?.auto;
    if(typeof state!=='boolean')throw Error('游戏内开关状态待同步');
    target=state?'on':'';
    options=[{id:'on',name:'开启游戏内'+moduleType[kind][0]}];
    active = (kind === 'pet' ? vipEffect(config, player, '宠物自动培育') : await readForgeEntitlement(client, protocol, config)) === true;
  }
  return {kind,buildingId,actor,active,target,
    price,duration,endTime,options:options.filter(row=>protocol[requestOf(kind,row.id)]),canStop:!!protocol[requestOf(kind,'')],
    blocked:building.buildStartTime>0||building.buildFinishTime>0};
}

export async function setNativeWork(client,protocol,config,player,ledger,quoted,value,enabled) {
  const fresh=await readNativeWork(client,protocol,config,player,quoted.buildingId,quoted.kind);
  if(!enabled()||JSON.stringify(fresh)!==JSON.stringify(quoted)||fresh.actor.some(id=>!id))throw Error('工厂属性或权益已变化，请重新核对');
  const {kind,buildingId,target}=fresh;
  if(fresh.blocked)throw Error('工厂正在施工，等待状态稳定后再试');
  if(value?(!fresh.active||!fresh.options.some(row=>row.id===value)):!fresh.canStop)throw Error('原生权益或选项未确认');
  const key='native-work:'+createHash('sha256').update(JSON.stringify([...fresh.actor,kind,buildingId])).digest('hex');
  const prior=ledger.keyRecords()[key];
  if(prior){
    if(!prior.confirmed && prior.details?.target!==target)throw Error('上次原生开关结果待确认');
    if(!prior.confirmed)ledger.resolveKey(key,true);
    ledger.releaseCompletedKey(key);
  }
  if(target===value)return {ok:true,label:'游戏状态已符合所选设置'};
  const request=requestOf(kind,value);
  const body=kind==='farm'?{isOn:value==='on'}:buildingType[kind]?{buildingId,isOn:value==='on'}:
    value?{buildingId,productId:value}:{buildingId};
  const ticket=ledger.reserve({}, {}, {}, {uniqueKey:key,details:{kind:'nativeWork',buildingId,target:value}});
  try{
    await client.sendWatch(request,body,{window:600,beforeSend:enabled});
    if(!enabled())throw Error('连接已变化');
    const after=await readNativeWork(client,protocol,config,player,buildingId,kind);
    if(after.target!==value)throw Error('原生开关回执待同步');
    ledger.confirm(ticket);
    ledger.releaseCompletedKey(key);
    return {ok:true,label:moduleType[kind]?('已'+(value?'开启':'关闭')+'游戏内'+moduleType[kind][0]):
      value?'已核对游戏原生目标':'已核对该工厂关闭'};
  }catch(error){
    if(error.notSent||error.prompt&&error.request===request){ledger.cancel(ticket);throw error;}
    return {ok:false,label:'原生开关结果待确认，请刷新该工厂'};
  }
}
