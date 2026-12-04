import assert from 'node:assert/strict';
import { mkdtempSync,readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createUsageLedger,defaultSettings } from '../src/automation-settings.mjs';
import { dailyAdvanceRound } from '../src/advance-rounds.mjs';
import { DAILY_DRIVERS } from '../src/dailies.mjs';
import { comparePortIntel,merchantTradeStage } from '../src/merchant-activity.mjs';
import { museumDropPreview,museumMatchesTarget,museumBoothActions } from '../src/museum-planning.mjs';
import { readNativeForgeStatus,readNativeModuleWork,readNativeWork,setNativeModuleWork,setNativeWork } from '../src/native-work.mjs';
import { readMonthCards } from '../src/month-card.mjs';
import { baseCraftQueues } from '../src/base-automation.mjs';
import { planManualProductionSupply } from '../src/manual-production-supply.mjs';
import { planResourceFieldUpgrades } from '../src/resource-fields.mjs';
import { readWorldPlayerChoices } from '../src/world-map-participants.mjs';
import { CHAT_ASSET,PAGE } from '../src/page.mjs';
import { afkClaimAt,planAfkUpgrade,runAfkUpgrades } from '../src/afk-progression.mjs';
import { createInventoryReservations } from '../src/inventory-reservations.mjs';
import { planPetRooms } from '../src/pet-room-targets.mjs';

const testDirectory=mkdtempSync(path.join(os.tmpdir(),'cw-adoption-'));
process.env.CW_DATA_DIR=testDirectory;
const player={worldId:'2001001',playerId:'123',level:40};
const prefs=defaultSettings();
const ledger=createUsageLedger('adoption-fixture',{file:path.join(testDirectory,'usage.json')});

const table=data=>({data});
const building={type:'材料厂',buildingId:'1材料厂',level:3,factory:{factoryQ:[],finishedProducts:[]}};
const recipe={itemId:'成品',costItem:[['中间品',2]]};
const stock=new Map([['原料',3]]);
const factoryCfg={tables:{
  BuildingCfg:table([{buildingType:'材料厂'}]),
  BuildingProduceCfg:table([{itemId:'中间品',buildType:'材料厂',unlockLevel:1,produceTime:8,costItem:[['原料',1]]}]),
  BuildingProduceParamCfg:table([{paramName:'自动生产钻石消耗',paramValue:100},{paramName:'自动生产时间',paramValue:3600}]),
}};
const survey={have:id=>stock.get(id)??0,stockCap:10,serverNow:1,buildings:[building],factories:[building]};
assert.deepEqual(planManualProductionSupply(factoryCfg,prefs,survey,new Map(),recipe,1),
  [{id:'中间品',location:'1材料厂',count:2,crop:false,seconds:8}]);
assert.equal(planManualProductionSupply(factoryCfg,prefs,survey,new Map([['原料',2]]),recipe,1),null);
assert.equal(planManualProductionSupply(factoryCfg,prefs,survey,new Map(),recipe,2),null);

const rounds=new Map(),round=dailyAdvanceRound(ledger,rounds,player,'pirate',null,true);
const reservation=round.reservation();
ledger.confirm(ledger.reserve(reservation.counters,reservation.limits,{}, {uniqueKey:'first-pirate',details:{kind:'pirateFirst',...reservation.details}}));
round.markStarted();
round.saveProgress({state:{currentType:2,spent:90,typeFailures:{2:1}},active:{key:'first-pirate'}});
const revived=dailyAdvanceRound(createUsageLedger('adoption-fixture',{file:path.join(testDirectory,'usage.json')}),new Map(),player,'pirate',null,true);
assert.equal(revived.reason,'');
assert.equal(revived.progress.state.typeFailures[2],1);
assert.deepEqual(revived.reservation(),{});
assert.equal(dailyAdvanceRound(ledger,new Map(),{...player,playerId:'124'},'pirate',null,true).progress,null);

const museumCfg={tables:{
  MuseumStageStarCfg:table([{exploreValue:0,star:1},{exploreValue:50,star:2}]),
  MuseumExpeditionRewardCfg:table([{stageId:1,star:2,randomRewards:[['文物碎片',1]],randomRewardWeights:[2]}]),
  MuseumDisplayCaseCfg:table([{areaId:1,level:1,displayCaseId:2,areaLevelReq:2,prevCaseId:[1,1],costArr:[['建筑蓝图',1]]}]),
}};
assert.equal(museumMatchesTarget(museumCfg,{stageId:1,progress:20},['文物碎片']),false);
assert.equal(museumMatchesTarget(museumCfg,{stageId:1,progress:51},['文物碎片']),true);
const exhibit={exhibitions:[{exhibitionId:1,level:2,cases:[{caseIndex:1,unlocked:true,level:1}]}]};
assert.equal(museumBoothActions(museumCfg,exhibit,100)[0].request,'MuseumUpgradeCaseRequest');
exhibit.exhibitions[0].cases.push({caseIndex:2,unlocked:false,level:0,upgradeFinishTime:99});
assert.equal(museumBoothActions(museumCfg,exhibit,100)[0].request,'MuseumFinishCaseUpgradeRequest');

const batch={pid:1,cityId:1,goodsId:1,buyPrice:4,num:5};
const cargo={cityId:1,moveEndTime:0,moveToCityId:0};
const before={coins:20,profit:0,goods:[batch],cargo};
const expected={request:'TradeSellRequest',pid:1,city:1,count:2,minProceeds:12,coins:20,profit:0};
assert.equal(merchantTradeStage({expected,before},before,100),'pending');
assert.equal(merchantTradeStage({expected,before},{...before,coins:32,profit:4,goods:[{...batch,num:3}]},100),'confirmed');
assert.equal(merchantTradeStage({expected,before},{...before,cargo:{...cargo,cityId:2}},100),'superseded');

const rankProtocol={RankType:{PLAYER_POWER:1},RankRequest:{},RankResponse:{},PrivateChatListRequest:{},PrivateChatListResponse:{}};
const picker=await readWorldPlayerChoices({request:async request=>request==='RankRequest'
  ?{rankData:[{playerId:'124',nickname:'战力榜角色',rankValue:'9007199254741993'},
    {playerId:'125',nickname:'战力榜中的联系人',rankValue:800}],maxPage:3}
  :{chats:[{peer:{playerId:'125',nickname:'联系人'}},{peer:{playerId:'126',nickname:'无战力联系人'}}]}},rankProtocol,{},player,()=>true);
assert.equal(picker.rankPages,3);
assert.equal(picker.members.find(row=>row.id==='125').source,'私聊联系人');
assert.equal(picker.members.find(row=>row.id==='125').power,'800');
assert.equal(picker.members.find(row=>row.id==='124').power,'9007199254741993');
assert.equal(picker.members.find(row=>row.id==='126').power,null);

const arena={myself:{id:'123',rankNo:6,power:100},challenges:[{id:'124',rankNo:7,power:110}]};
const arenaPrefs={dailies:{arenaSweepLower:true,arenaSweepLimit:1}};
const arenaUsage={roleId:'123',day:'2026-11-24',used:0};
const options={task:{progress:1,targetProgress:1},probe:()=>arena,arenaTickets:3,arenaUsage,
  arenaBudget:{...arenaUsage,limit:0},arenaLedger:ledger,settings:arenaPrefs};
assert.equal(DAILY_DRIVERS[1005].evaluate(options).actions[0].request,'ArenaSweepRequest');
ledger.confirm(ledger.reserve({},{},{},{uniqueKey:'test-sweep',details:{...arenaUsage,kind:'arenaSweep'}}));
assert.equal(DAILY_DRIVERS[1005].evaluate(options).actions,undefined);

const from={grid:1,type:1,level:2,active:true},newOther={grid:2,type:2,level:20,active:true},newSame={grid:3,type:1,level:10,active:true};
const fields={ownedRows:[from],fields:[newOther,newSame],maxNum:1,reserved:0,remaining:0};
const ratios={fieldOccupyRatio:[1,98,1],fieldReleaseRatio:[100,0,0]};
assert.equal(planResourceFieldUpgrades(fields,ratios).queue[0].to.grid,2);
assert.equal(planResourceFieldUpgrades(fields,{...ratios,manualSameType:true}).queue[0].to.grid,3);
const protocol={SetFactoryAutoProduceRequest:{},CancelFactoryAutoProduceRequest:{}};
let nativeTarget='',writes=0;
const client={connected:true,request:async()=>({autoProduceForever:true,building:[{...building,factory:{...building.factory,autoProductId:nativeTarget}}]}),
  async sendWatch(name,body,{beforeSend}){assert(beforeSend());assert.equal(name,'SetFactoryAutoProduceRequest');nativeTarget=body.productId;writes++;}};
const quote=await readNativeWork(client,protocol,factoryCfg,player,building.buildingId,'factory');
assert.equal(quote.price,100);
assert.equal((await setNativeWork(client,protocol,factoryCfg,player,ledger,quote,'中间品',()=>true)).ok,true);
assert.equal(writes,1);
await assert.rejects(setNativeWork(client,protocol,factoryCfg,player,ledger,quote,'中间品',()=>true),/已变化/);

const forgeProtocol={MonthCardRequest:{},MonthCardResponse:{},SetBuildingAutoWorkRequest:{},
  MonthCardType:{MONTH_CARD_NORMAL:0,MONTH_CARD_SENIOR:1}};
const forgeConfig={tables:{
  BuildingCfg:table([{buildingType:'装备厂'},{buildingType:'材料厂'}]),
  MonthCardCfg:table([{id:'普通月卡',effectList:[['装备工厂自动锻造',1]]}]),
}};
const forgeBuildings=[
  {buildingId:'1装备厂',level:1,auto:false},
  {buildingId:'2装备厂',level:1,auto:true,buildFinishTime:100},
  {buildingId:'3装备厂',level:1},
  {buildingId:'4装备厂',level:0,auto:false},
  building,
];
const forgeReads=[], forgeWrites=[];
let cards=[{type:0,endTime:-1}];
const forgeClient={
  async request(name) {
    forgeReads.push(name);
    if (name==='OnWaterRequest') return {building:forgeBuildings};
    assert.equal(name,'MonthCardRequest');
    if (!cards) throw Error('模拟月卡请求超时');
    return {cardItem:cards};
  },
  async sendWatch(name,body,{beforeSend}) {
    assert(beforeSend());
    assert.equal(name,'SetBuildingAutoWorkRequest');
    forgeWrites.push(body);
    forgeBuildings.find(row=>row.buildingId===body.buildingId).auto=body.isOn;
  },
};
const forgeStatus=await readNativeForgeStatus(forgeClient,forgeProtocol,forgeConfig);
assert.deepEqual(forgeReads,['OnWaterRequest','MonthCardRequest']);
assert.equal(forgeWrites.length,0);
assert.deepEqual(forgeStatus,{entitlement:true,canToggle:true,buildings:[
  {buildingId:'1装备厂',enabled:false,blocked:false},
  {buildingId:'2装备厂',enabled:true,blocked:true},
  {buildingId:'3装备厂',enabled:null,blocked:false},
]});
const forgeQuote=await readNativeWork(forgeClient,forgeProtocol,forgeConfig,player,'1装备厂','forge');
assert.equal((await setNativeWork(forgeClient,forgeProtocol,forgeConfig,player,ledger,forgeQuote,'on',()=>true)).ok,true);
cards=null;
const pendingForgeStatus=await readNativeForgeStatus(forgeClient,forgeProtocol,forgeConfig);
assert.equal(pendingForgeStatus.entitlement,null);
assert.equal(pendingForgeStatus.buildings[0].enabled,true);
cards=[{type:0,endTime:1}];
assert.equal((await readNativeForgeStatus(forgeClient,forgeProtocol,forgeConfig)).entitlement,false);
const stopForgeQuote=await readNativeWork(forgeClient,forgeProtocol,forgeConfig,player,'1装备厂','forge');
assert.equal((await setNativeWork(forgeClient,forgeProtocol,forgeConfig,player,ledger,stopForgeQuote,'',()=>true)).ok,true);
assert.deepEqual(forgeWrites,[{buildingId:'1装备厂',isOn:true},{buildingId:'1装备厂',isOn:false}]);
const forgeQueues=baseCraftQueues({buildings:forgeBuildings.slice(0,3).map(row=>({...row,type:'装备厂'}))},forgeConfig);
assert.deepEqual(forgeQueues.forge.map(row=>row.nativeAuto),[false,true,null]);

forgeProtocol.SetAutoFarmingRequest={};
forgeConfig.tables.BuildingCfg.data.push({buildingType:'宠物培育室'});
forgeConfig.tables.VipLevelCfg=table([{level:8,effects:[['农田自动种植',1],['宠物自动培育',1]]}]);
forgeConfig.tables.MonthCardCfg=table([
  {id:'普通月卡',effectList:[['第二生产位',1],['联盟情报自动执行',1],['试炼扫荡次数',3]]},
  {id:'高级月卡',effectList:[['装备工厂自动锻造',1]]},
]);
const prototypeFarm = Object.create({autoFarming:false});
const workBuildings = [{buildingId:'1装备厂',level:1,auto:false},{buildingId:'2装备厂',level:1,auto:true},
  {buildingId:'1宠物培育室',level:2,auto:false}, building];
const nativeWrites = [];
const vipPlayer = {...player,guildId:'55',vip:{vipLevel:8}};
const nativeClient = {
  async request(name) {
    if(name==='MonthCardRequest') return {cardItem:[{type:0,endTime:-1},{type:1,endTime:1}]};
    assert.equal(name,'OnWaterRequest');
    return Object.assign(prototypeFarm,{building:workBuildings,autoProduceForever:false});
  },
  async sendWatch(name,body,{beforeSend}) {
    assert(beforeSend());
    nativeWrites.push([name,body]);
    if (name==='SetAutoFarmingRequest') prototypeFarm.autoFarming=body.isOn;
    else workBuildings.find(row=>row.buildingId===body.buildingId).auto=body.isOn;
  },
};
const nativeSettings=defaultSettings();
const readModule = kind => readNativeModuleWork(nativeClient,forgeProtocol,forgeConfig,vipPlayer,kind,nativeSettings);
const toggleModule = async (kind,target) => {
  const view=await readModule(kind);
  return setNativeModuleWork(nativeClient,forgeProtocol,forgeConfig,vipPlayer,ledger,{kind,view},target,()=>true,()=>nativeSettings);
};
assert.deepEqual((await readMonthCards(nativeClient,forgeProtocol)).map(row=>row.state),['active','expired']);
const mixed=await readModule('forge');
assert.equal(mixed.partial,true);
assert.equal(mixed.canEnable,false);
assert.equal(mixed.canDisable,true);
assert.equal((await readModule('factory')).entitlement,true);
assert.equal((await readModule('factory')).supported,false);
assert.equal((await readModule('radar')).supported,false);
assert.equal((await readModule('daily-challenges')).entitlement,true);
assert.deepEqual(nativeWrites,[]);
assert.equal((await toggleModule('forge',false)).ok,true);
assert.equal((await toggleModule('pet',true)).ok,true);
assert.equal((await toggleModule('farm',true)).ok,true);
nativeSettings.loop.world=true;
nativeSettings.farm.enabled=true;
nativeSettings.farm.customPlant=true;
assert.equal((await toggleModule('farm',false)).ok,true);
assert.equal((await readModule('farm')).canEnable,false);
await assert.rejects(toggleModule('farm',true),/当前条件|已变化/);
assert.deepEqual(nativeWrites,[
  ['SetBuildingAutoWorkRequest',{buildingId:'2装备厂',isOn:false}],
  ['SetBuildingAutoWorkRequest',{buildingId:'1宠物培育室',isOn:true}],
  ['SetAutoFarmingRequest',{isOn:true}],
  ['SetAutoFarmingRequest',{isOn:false}],
]);

const stageUi=readFileSync(new URL('../src/ui/progression.js',import.meta.url),'utf8');
const supplySettings=defaultSettings();
supplySettings.factory.demandPriority=['merchant','cargo','factory'];
supplySettings.cargo.enabled=true;
const materials={stock:new Map([['原料',2]]),have:id=>id==='原料'?2:0,stockKnown:true,orders:[],
  buildings:[building],weekOrder:new Map([['中间品',1]]),cargoOrders:[{requirements:[{id:'原料',num:2}]}]};
const held=createInventoryReservations(materials,supplySettings,{config:factoryCfg});
assert.equal(held.available('cargo','原料'),1,'低优货轮只可取高优补料后的余额');
assert.equal(held.credit('factory','原料',true),1,'秒级需求可优先于新增上游预留');
const queued={...materials,buildings:[{...building,factory:{...building.factory,factoryQ:[{productId:'中间品'}]}}]};
assert.equal(createInventoryReservations(queued,supplySettings,{config:factoryCfg}).available('cargo','原料'),2);
supplySettings.factory.demandPriority=['cargo','merchant','factory'];
assert.equal(createInventoryReservations(materials,supplySettings,{config:factoryCfg}).available('cargo','原料'),2);

assert.equal(afkClaimAt({afkStartTime:100,afkFinishTime:5000},1),3700);
assert.equal(afkClaimAt({afkStartTime:100,afkFinishTime:5000},2),5000);
assert.equal(afkClaimAt({afkStartTime:100,afkFinishTime:5000}),5000);
const idleConfig={afkMaxLevel:()=>20,tables:{OfflineCfg:table(Array.from({length:20},(_,i)=>({level:i+1,consume:['挂机徽章',1]})))}};
assert.deepEqual(planAfkUpgrade(idleConfig,1,30,12,6,6),{count:5,cost:5,target:6});
const idleSettings=defaultSettings(), idlePlayer={...player,mainlineStage:30};
idleSettings.afk.maxLevelsPerRound=6; idleSettings.afk.keepChips=3;
let idleLevel=1, ownedChips=15, idleWrites=0, uncertain=true;
const idleClient={connected:true,async request(request,args,response,timeout,options){
  if(request==='AfkInfoRequest') return {afkInfo:{level:idleLevel}};
  if(request==='AllItemRequest') return {items:[{itemId:'挂机徽章',num:ownedChips}]};
  assert.equal(request,'UpgradeAfkLevelRequest');assert(options.beforeSend());idleWrites++;
  if(uncertain) throw Error('模拟丢失升级回执');
  idleLevel+=args.level;ownedChips-=args.level;
  return {level:idleLevel};
}};
const runIdle=()=>runAfkUpgrades(idleClient,{UpgradeAfkLevelRequest:{},UpgradeAfkLevelResponse:{}},idleConfig,idlePlayer,
  {ledger,getSettings:()=>idleSettings,enabled:()=>true,report(){}});
await runIdle();await runIdle();
assert.equal(idleWrites,1,'前次未知时不得重复升级');
uncertain=false;idleLevel=6;ownedChips=10;
await runIdle();
assert.equal(idleLevel,12);assert.equal(ownedChips,4);

const petPrefs={level:true,levelMode:'group',levelUids:['101','102'],advance:false,levels:[],grades:[]};
const petRooms={building:[{buildingId:'1宠物战备室',level:1,petServe:{petUid:'101'}}]};
const petConfig={tables:{
  BuildingUnlockCfg:table([{buildingId:'1宠物战备室',buildingType:'宠物战备室'}]),
  PetLevelCfg:table([30,31].map(level=>({level,playerLevel:1,cost:['宠物经验',1]}))),
}};
const groupPets=[{uid:'101',level:29},{uid:'102',level:25}];
assert.equal(planPetRooms(petConfig,petRooms,groupPets,player,petPrefs).actions[0].target,30);
groupPets[0].level=30;
assert.equal(planPetRooms(petConfig,petRooms,groupPets,player,petPrefs).actions.length,0);
groupPets[1].level=30;
assert.equal(planPetRooms(petConfig,petRooms,groupPets,player,petPrefs).actions[0].target,31);
museumCfg.tables.MuseumExpeditionStageCfg=table([{stageId:1,name:'测试地图'}]);
assert.equal(museumDropPreview(museumCfg,{exploreStages:[{stageId:1,progress:49}]},['文物碎片'])[0].missing,1);
assert.equal(museumDropPreview(museumCfg,{exploreStages:[{stageId:1,progress:50}]},['文物碎片'])[0].current,true);

const intelClient={}, intelPlayer={...player,guildId:'33'}, intelEvent={period:4,startTime:100};
const intelCfg={tables:{
  TradeGoodsCfg:table([{goodsId:1,itemName:'甲'},{goodsId:2,itemName:'乙'}]),
  '1_CityCfg':table([{id:1,name:'太阳岛'},{id:10,name:'铁锈湾'}]),
  '2_CityCfg':table([{id:1,name:'净水城A0'}]),
}};
const ports=comparePortIntel(intelClient,intelCfg,[{cityId:10},{cityId:999},{cityId:1,specGoodsId:1}],intelPlayer,intelEvent,300);
assert.deepEqual(ports.map(row=>row.name),['太阳岛','铁锈湾','港口 999']);
assert.equal(ports[0].previous,null);
assert.equal(comparePortIntel(intelClient,intelCfg,[{cityId:1,specGoodsId:2}],intelPlayer,intelEvent,400)[0].previous.specialty,'甲');
assert.equal(comparePortIntel(intelClient,intelCfg,[{cityId:1,specGoodsId:1}],{...intelPlayer,playerId:'124'},intelEvent,500)[0].previous,null);
const nextMap=comparePortIntel(intelClient,intelCfg,[{cityId:1,specGoodsId:2}],{...intelPlayer,playerId:'124',scenarioId:2},intelEvent,600)[0];
assert.equal(nextMap.name,'净水城A0');
assert.equal(nextMap.previous,null);

const status=vm.runInNewContext(stageUi.slice(stageUi.indexOf('function compactChallengeStatus'),stageUi.indexOf('function paintTrialTask'))+'\ncompactChallengeStatus');
assert.match(status({stopping:true}),/战报与阵容复核/);
const paintTask=vm.runInNewContext(stageUi.slice(stageUi.indexOf('function compactChallengeStatus'),stageUi.indexOf('async function refreshTrialTasks'))+'\npaintTrialTask');
const heroRaid={row:{},status:{dataset:{heroRaidTask:'example'}},details:{querySelectorAll:()=>[]},manual:{querySelectorAll:()=>[]},start:{},stop:{},input:{}};
paintTask(heroRaid,{reason:'第 8 关连续失败 90 次，已停止',wins:0,failures:90});
assert.equal(heroRaid.status.textContent,'8关连败90次 · 已停止');
new vm.Script(CHAT_ASSET.bytes.toString());
assert(PAGE.includes(CHAT_ASSET.path)&&!PAGE.includes('const chatMessageList ='));
console.log('通过：上游采纳专项，含原料优先级、挂机领取和升级防重、海兽分档、港口情报隔离、博物馆掉落预览及上次增量');
