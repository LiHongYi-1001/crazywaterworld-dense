import assert from 'node:assert/strict';
import path from 'node:path';
import { createUsageLedger, defaultSettings } from '../src/automation-settings.mjs';
import { reconcileTrackedSpends } from '../src/automation-policy.mjs';
import { executeBuildingAction, readBuildingActions } from '../src/manual-building.mjs';
import { createTestArtifactDirectory } from './test-artifacts.mjs';

const dir = createTestArtifactDirectory('manual-building-test');
const player = {worldId:7,playerId:'9007199254740999',level:15};
const config = {materialName:id=>id,tables:{
  GameParamCfg:{data:[{paramName:'初始人口',paramValue:3},{paramName:'初始人口上限',paramValue:7}]},
  BuildingCfg:{data:['民居','工厂','仓库'].map(buildingType => ({buildingType,name:buildingType}))},
  BuildingUnlockCfg:{data:[
    {buildingId:'1工厂',buildingType:'工厂',playerLevel:12,curPeople:6,condition:[['1民居',2]],consume:[['铁锭',9]]},
    {buildingId:'2工厂',buildingType:'工厂',playerLevel:5,curPeople:3,condition:[],consume:[['建筑蓝图',3]]},
    {buildingId:'1仓库',buildingType:'仓库',playerLevel:5,curPeople:1,condition:[],consume:[]},
  ]},
  BuildingUpgradeCfg:{data:[
    {buildingType:'民居',level:1,effect:[['人口增加',1]]},
    {buildingType:'民居',level:2,effect:[['人口增加',3]],playerLevel:5,condition:[],consume:[['铁锭',1]]},
    {buildingType:'工厂',level:1,effect:[]},
    {buildingType:'仓库',level:1,effect:[]},
  ]},
}};
const requests = ['OnWater','AllItem','AllResource','GameEffect','WeekInfo','WeekOrderInfo'].flatMap(name => [name+'Request',name+'Response']);
const protocol = Object.fromEntries([...requests,'BuildBuildingRequest','UpgradeBuildingRequest','FinishUpgradeBuildingRequest'].map(name=>[name,{}]));
const settings = defaultSettings();
settings.factory.demandPriority = ['building'];
settings.building.keepBlueprints = 3;
settings.building.enabled = false;
const now = Math.floor(Date.now()/1000);
const buildings = [{buildingId:'1民居',level:1},{buildingId:'3仓库',buildStartTime:now-40,buildFinishTime:now-1}];
const stock = {'铁锭':2,'建筑蓝图':5};
const sends = [];
let unknown = false;
const client = {
  connected:true,connectionEpoch:1,
  async request(name) {
    if (name === 'OnWaterRequest') return {building:structuredClone(buildings),workerOrder:[]};
    if (name === 'AllItemRequest') return {items:Object.entries(stock).map(([itemId,num])=>({itemId,num}))};
    if (name === 'AllResourceRequest') return {list:[]};
    if (name === 'GameEffectRequest') return {effects:[]};
    if (name === 'WeekInfoRequest') return {activityTime:[]};
    assert.fail('意外的只读请求 ' + name);
  },
  async sendWatch(name, {buildingId}, {beforeSend}) {
    assert(beforeSend());
    sends.push([name,buildingId]);
    if (unknown) throw Error('模拟发送后断线');
    const row = buildings.find(row => row.buildingId === buildingId);
    if (name === 'UpgradeBuildingRequest') {
      row.buildStartTime = now;
      row.buildFinishTime = now+30;
      stock.铁锭--;
    } else if (name === 'FinishUpgradeBuildingRequest') {
      Object.assign(row,{level:(row.level ?? 0)+1,buildStartTime:0,buildFinishTime:0});
    } else assert.fail('本用例未授权发起建造');
  },
};
const file = path.join(dir,'usage.json');
const ledger = createUsageLedger('building-fixture',{file});
const read = () => readBuildingActions(client,protocol,config,settings,player,ledger);
const act = (target, useLedger = ledger) => executeBuildingAction(client,protocol,config,()=>settings,player,useLedger,()=>true,target);
const quote = row => ({buildingId:row.buildingId,action:row.action,level:row.level,startAt:row.startAt,finishAt:row.finishAt,
  costs:row.materials.map(({id,num})=>({id,num}))});

const visible = await read();
const missing = visible.find(row => row.buildingId === '1工厂');
assert(missing.locked);
assert.deepEqual(missing.blockers,['人口需 6 人，当前 4','民居需 2 级，当前 1 级','铁锭缺 7']);
const reserved = visible.find(row => row.buildingId === '2工厂');
assert.equal(reserved.materials[0].available,2);
assert.deepEqual(reserved.blockers,['建筑蓝图缺 1']);
await assert.rejects(act(quote(reserved)),/建筑蓝图缺 1/);

const upgrade = quote(visible.find(row => row.buildingId === '1民居'));
await assert.rejects(act({...upgrade,costs:[]}),/材料用量已变化/);
await assert.rejects(act({...upgrade,level:0}),/施工状态已变化/);
assert.equal(sends.length,0);
assert.equal((await act(upgrade)).status,'confirmed');
assert.equal(stock.铁锭,1);
await assert.rejects(act(upgrade),/施工状态已变化/);

const finish = quote(visible.find(row => row.buildingId === '3仓库'));
assert.equal((await act(finish)).status,'confirmed');
await assert.rejects(act(finish),/施工状态已变化/);
assert.deepEqual(sends,[['UpgradeBuildingRequest','1民居'],['FinishUpgradeBuildingRequest','3仓库']]);

const build = quote(visible.find(row => row.buildingId === '1仓库'));
unknown = true;
assert.equal((await act(build)).status,'unknown');
const reopened = createUsageLedger('building-fixture',{file});
const pending = reopened.keyRecords({kinds:['baseSpend'],pendingOnly:true});
assert.equal(Object.keys(pending).length,1);
await assert.rejects(act(build,reopened),/上次操作的目标或用料待确认/);
assert.equal(sends.filter(([name])=>name==='BuildBuildingRequest').length,1);
buildings.push({buildingId:'1仓库',buildStartTime:now,buildFinishTime:now+30});
await reconcileTrackedSpends(client,player,reopened);
assert.equal(Object.keys(reopened.keyRecords({kinds:['baseSpend'],pendingOnly:true})).length,0);
console.log('建设专项通过：前置与缺料、蓝图保留、报价复核、升级与竣工确认、免费建造未知结果跨重启防重');
