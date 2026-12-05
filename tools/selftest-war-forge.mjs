// 城战与锻造专项：隔离目录、虚构账号、真实协议编解码，无真实游戏连接。
import assert from 'node:assert/strict';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { warForgeFixture, warForgeSettings } from './fixtures/war-forge.mjs';
import { defaultSettings, validateSettings, importAutomationSettings, createUsageLedger, saveAutomationSettings, loadAutomationSettings, nativeTaskValues } from '../src/automation-settings.mjs';
import { cityPetrolCost, readCityWar, planCityWar, runCityWar, cityWarEnabled, cityWarReservedFleets } from '../src/city-war.mjs';
import { readEquipmentForge, planEquipmentForge, runEquipmentForge, syncForgeAfterHandoff, manualForgeOptions, executeManualForge } from '../src/equipment-forge.mjs';
import { readTreasureLoot, planTreasureLoot, runTreasureLoot } from '../src/treasure-loot.mjs';
import { runLoop } from '../src/loop.mjs';
import { planMilitaryScoring, runMilitaryScoring } from '../src/military-competition.mjs';
import { MILITARY_TOPICS, militaryOptionKey, militaryTopicFields } from '../src/military-settings.mjs';
import { planWorld, runWorld, surveyWorld } from '../src/world.mjs';
import { watchBasePushes } from '../src/base-automation.mjs';
import { worldActionAllowed } from '../src/automation-policy.mjs';
import { watchFleetMaintenance } from '../src/fleet-maintenance.mjs';
import { prepareUsageLedgerSQLite,activateUsageLedgerSQLite } from '../src/usage-ledger-migration.mjs';
import { closeSQLiteUsageStorage } from '../src/usage-ledger-sqlite.mjs';

import { createTestArtifactDirectory } from './test-artifacts.mjs';
const parent = createTestArtifactDirectory('war-forge-test-runs');
const directory = fs.mkdtempSync(path.join(parent, 'run-')); process.env.CW_DATA_DIR = directory;
const results = []; let sequence = 0;
const ledger = (options = {}) => createUsageLedger('模拟账号', { file: path.join(directory, 'usage-' + (++sequence) + '.json'), ...options });
const check = async (name, action) => {
  try { await action(); results.push({ name, passed: true }); console.log('通过：' + name); }
  catch (error) { results.push({ name, passed: false, error: error.stack }); console.error('失败：' + name + '\n' + error.stack); }
};
const warRead = (f, s) => readCityWar(f.client, f.protocol, f.config, f.player, s.cityWar, { mapLoader: f.mapLoader });
const warPlan = async (f, s, usage = ledger()) => planCityWar(await warRead(f, s), s, { usage: usage.snapshot(), keys: usage.keyRecords(), pendingPetrol: (usage.pendingCounters().cityWarPetrol ?? 0) + (usage.pendingCounters().treasurePetrol ?? 0) });
const warRun = (f, s, usage = ledger(), options = {}) => runCityWar(f.client, f.protocol, f.config, f.player, { getSettings: () => s, ledger: usage, mapLoader: f.mapLoader, ...options });
const forgeRead = f => readEquipmentForge(f.client, f.protocol, f.config, f.player);
const forgePlan = async (f, s, usage = ledger()) => planEquipmentForge(await forgeRead(f), f.config, s, { usage: usage.snapshot(), keys: usage.keyRecords() });
const forgeRun = (f, s, usage = ledger(), options = {}) => runEquipmentForge(f.client, f.protocol, f.config, f.player, { getSettings: () => s, ledger: usage, ...options });

function militaryForgeFixture() {
  const f=warForgeFixture(), settings=warForgeSettings();
  f.client.setMaxListeners(30);
  f.player.worldId=2002001001;
  f.config.tables.ModuleOpenCfg.data.push({moduleId:'每日跨服比拼',playerLevel:1});
  f.config.tables.CrossRankSubjectCfg={data:[{subjectId:2,name:'装备锻造'},{subjectId:3,name:'海兽培养'}]};
  f.config.tables.CrossRankDailyRwdCfg={data:[{subjectId:2,level:1,needScore:1000}]};
  const rank={grouping:false,subjectId:2,roomLevel:1,settleTime:Math.floor(Date.now()/1000)+1800,
    rankList:[{playerId:f.player.playerId,score:10}]};
  const request=f.client.request;
  let rankReads=0;
  f.client.request=async (name,...args)=>{
    if(name!=='CrossRankInfoRequest')return request(name,...args);
    rankReads++;
    await f.beforeRead?.(name,rankReads);
    return structuredClone(rank);
  };
  settings.cityWar.enabled=false;settings.forge.enabled=false;settings.forge.dailyLimit=1;
  Object.assign(settings.military,{enabled:true,forge:true,forgeScore:100});
  return {f,settings,rank};
}

await check('军备锻造独立于普通开关，达到目标后普通领取照常执行', async () => {
  const { f, settings, rank }=militaryForgeFixture(), usage=ledger();
  settings.forge.claimOnly=true;
  assert.deepEqual((await planMilitaryScoring(f.client,f.protocol,f.config,f.player,settings,usage)).actions, []);
  settings.forge.claimOnly=false;
  const planned=await planMilitaryScoring(f.client,f.protocol,f.config,f.player,settings,usage);
  assert.deepEqual([planned.state.name,planned.state.score,planned.state.target],['装备锻造',10,100]);
  assert.deepEqual(planned.actions.map(row=>row.kind),['forgeStart']);
  assert.equal(f.client.writes.length,0);
  f.beforeSend=()=>{rank.rankList[0].score=100;};
  const run=()=>runLoop(f.client,f.protocol,{config:f.config,player:f.player,rounds:1,allowMutate:true,
    isEnabled:()=>false,getSettings:()=>settings,usageLedger:usage});
  await run();
  assert.deepEqual(f.client.writes.map(row=>row.name),['MakeEquipRequest']);
  assert.equal(settings.forge.enabled,false);
  assert.equal(settings.forge.claimOnly,false);
  assert.equal(usage.confirmedCounters().forgeStarts,1);
  f.finishForge();
  settings.forge.enabled=true;
  await run();
  assert.deepEqual(f.client.writes.map(row=>row.name),['MakeEquipRequest','PickMadeEquipRequest']);
  assert.equal(usage.confirmedCounters().forgeStarts,1);
});

await check('军备计分下单前重新核对服务端主题，切换场次时不消耗', async () => {
  const { f, settings, rank }=militaryForgeFixture(), usage=ledger(), reports=[];
  f.beforeRead=(name,count)=>{if(name==='CrossRankInfoRequest'&&count===2)rank.subjectId=3;};
  await runMilitaryScoring(f.client,f.protocol,f.config,f.player,{getSettings:()=>settings,ledger:usage,
    enabled:()=>true,report:entry=>reports.push(entry)});
  assert.deepEqual(f.client.writes,[]);
  assert.equal(usage.snapshot().counters.forgeStarts,undefined);
  assert(reports.some(entry=>entry.skipped));
});

await check('军备装备加速按主题授权，更正已确认批次的完工时间', async () => {
  const { f, settings } = militaryForgeFixture(), usage = ledger();
  const now = Math.floor(Date.now() / 1000), finishTime = now + 560;
  const buildingId = '1装备厂', worldId = String(f.player.worldId);
  const key = 'forge:' + worldId + ':1';
  f.state.factory.equipMaking = { makeId:1001, finishTime, equipId:'测试武器', star:2 };
  f.state.materials.加速器 = 2;
  usage.reserve({}, {}, {}, { uniqueKey:key, details:{ kind:'forgeStart', worldId, playerId:String(f.player.playerId),
    buildingId, makeId:1001, finishTime, beforeFinishTime:0, beforeUids:[], sentAt:now - 60 } });
  usage.resolveKey(key, true);
  const getPlan = () => planMilitaryScoring(f.client, f.protocol, f.config, f.player, settings, usage);
  assert.deepEqual((await getPlan()).actions, []);
  settings.military.forgeUseAccelerators = true;
  const [speed] = (await getPlan()).actions;
  assert.equal(speed.request, 'SpeedMakeEquipRequest');
  assert.deepEqual(speed.costs, [{ id:'加速器', num:2 }]);
  const request = f.client.request;
  f.client.request = async (name, body, response, timeout, options) => {
    if (name !== speed.request) return request(name, body, response, timeout, options);
    assert(options.beforeSend());
    assert.deepEqual(body, speed.body);
    f.state.factory.equipMaking.finishTime -= 120;
    f.state.materials.加速器 -= 2;
    return {};
  };
  await runMilitaryScoring(f.client, f.protocol, f.config, f.player, {
    getSettings:() => settings, ledger:usage, enabled:() => true, report:() => {},
  });
  assert.equal(f.state.materials.加速器, 0);
  assert.equal(usage.keyRecords()[key].details.finishTime, finishTime - 120);
  assert.equal(settings.forge.enabled, false);
});

await check('锻造钻石加速确认批次和余额后保存实扣流水', async()=>{
  const {f,settings}=militaryForgeFixture();
  const file=path.join(directory,'forge-diamond-usage.json'), worldId=String(f.player.worldId);
  const playerId=String(f.player.playerId), buildingId='1装备厂', key='forge:'+worldId+':1';
  const finishTime=Math.floor(Date.now()/1000)+550;
  fs.writeFileSync(file,JSON.stringify({version:1,accounts:{}}));
  prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);
  const usage=ledger({file});
  try{
    settings.military.forgeAllowDiamonds=true;
    Object.assign(settings.resources,{allowDiamonds:true,diamondThreshold:0,diamondDailyLimit:20});
    f.config.tables.SpeedUpRubyCfg={data:[{minute:0,equip:1}]};
    f.state.factory.equipMaking={makeId:1001,finishTime,equipId:'测试武器',star:2};
    const ticket=usage.reserve({},{},{},{uniqueKey:key,details:{kind:'forgeStart',worldId,playerId,buildingId,
      makeId:1001,finishTime,beforeFinishTime:0,beforeUids:[]}});
    usage.confirm(ticket);
    let ruby=1000;
    const request=f.client.request;
    f.client.request=async(name,body,response,timeout,options)=>{
      if(name==='AllResourceRequest')return {list:[{res:3,amount:f.state.gold},{res:4,amount:ruby}]};
      if(name!=='SpeedMakeEquipRequest')return request(name,body,response,timeout,options);
      assert(options.beforeSend());
      assert.equal(body.speedUp.type,1);
      f.state.factory.equipMaking.finishTime-=120;
      ruby-=10;
      return {};
    };
    await runMilitaryScoring(f.client,f.protocol,f.config,f.player,{
      getSettings:()=>settings,ledger:usage,enabled:()=>true,report:()=>{},
    });
    const [debit]=usage.consumptionEvents({scope:'diamond'}).filter(row=>row.phase==='confirmed');
    assert.equal(debit.business.action,'装备锻造加速');
    assert.equal(debit.playerId,playerId);
    assert.deepEqual(debit.business.actualCost,{id:'RUBY',count:10});
    assert.equal(debit.business.balanceAfter,990);
  }finally{closeSQLiteUsageStorage(file);}
});

await check('普通农田催熟选低费用地块，预计收成覆盖缺口就停止，执行前核对库存', async () => {
  const { f, settings } = militaryForgeFixture();
  const now = Math.floor(Date.now() / 1000);
  const plots = [590, 55, 170].map((remaining, i) => ({ buildingId:(i+1)+'农田', level:1,
    farm:{productId:'小麦', plantTime:now-400, ripeTime:now+remaining} }));
  let wheat = 0, accelerators = 20, merchantNeedsPotatoes = false;
  const original = f.client.request;
  f.client.request = async (name, body, response, ...args) => {
    const reply = name === 'OnWaterRequest' ? {building:plots,workerOrder:[]}
      : name === 'AllItemRequest' ? {items:[{itemId:'小麦',num:wheat},{itemId:'加速器',num:accelerators}]}
      : name === 'WeekInfoRequest' ? {activityTime:merchantNeedsPotatoes?[{type:5,period:1,startTime:now-80,endTime:now+7200}]:[]}
      : name === 'WeekOrderInfoRequest' ? {order:[{id:'土豆',num:1}],gotRwdId:[],isGotFinal:false}
      : name === 'CargoShipsRequest' ? {ship:[]} : null;
    if (!reply) return original(name, body, response, ...args);
    return f.protocol[response].decode(f.protocol[response].encode(reply).finish());
  };
  f.config.tables.FarmlandPlantCfg = {data:[{id:'小麦',produceNum:5,material:['小麦种子',1]}]};
  settings.loop.world = true;
  Object.assign(settings.farm,{enabled:true,speedUp:true,customPlant:true,crops:[{id:'小麦',target:1}]});
  const enabled = kind => kind === 'farm';
  async function plan() {
    const survey = await surveyWorld(f.client,f.protocol,{config:f.config,player:f.player});
    const actions = planWorld(survey,{config:f.config,settings,enabled,
      extraDemand:[{source:'heroRaid',requirements:[{id:'小麦',num:6}]}]}).actions;
    return actions.filter(step=>step.request==='FarmSpeedUpRequest');
  }
  const costs = steps => steps.map(step=>[step.body.buildingId,step.body.param.useNum]);
  const initial = await plan();
  assert.deepEqual(costs(initial),[['2农田',1]]);
  settings.farm.crops[0].target = 6;
  assert.deepEqual(costs(await plan()),[['2农田',1],['3农田',3]]);
  settings.farm.customPlant = false;
  assert.deepEqual(costs(await plan()),[['2农田',1],['3农田',3]],'订单缺 6 件，需两份收成');
  settings.farm.customPlant = true;
  settings.resources.keepAccelerators = accelerators-1;
  assert.deepEqual(costs(await plan()),[['2农田',1]],'不动用保留量');
  settings.resources.keepAccelerators = 0;
  settings.farm.crops[0].target = 1;
  plots[0].farm.ripeTime = now-1;
  assert.deepEqual(await plan(),[],'已成熟待收足够补缺');
  plots[0].farm.ripeTime = now+590;
  f.client.sendWatch = async (name,body,{beforeSend}) => {
    assert.equal(name,'FarmSpeedUpRequest');assert(beforeSend());
    f.client.writes.push(body);accelerators-=body.param.useNum;
  };
  const run = (beforeStep=async()=>null) => runWorld(f.client,f.protocol,{actions:initial},{config:f.config,settings,player:f.player,
    enabled,allowMutate:true,beforeStep,afterStep:async()=>{}});
  wheat=1;
  const stopped=await run();
  assert.match(stopped.results[0].error,/已补足缺口/);
  assert.equal(f.client.writes.length,0);
  wheat=0;
  const lateStock=await run(async()=>{wheat=1;f.client.emit('message',{name:'SCUpdateItem',body:{}});return null;});
  assert.equal(lateStock.results[0].ok,false);assert.equal(f.client.writes.length,0);
  assert.equal(accelerators,20,'自定义水位在预算检查后补齐，也不花加速器');
  wheat=0;
  const offset=f.client.serverClockOffsetMs??0;
  plots[0].farm.ripeTime=now+15;
  const lateHarvest=await run(async()=>{f.client.serverClockOffsetMs=offset+20000;return null;});
  assert.equal(lateHarvest.results[0].ok,false);assert.equal(accelerators,20,'等待发送时已有另一块成熟');
  f.client.serverClockOffsetMs=offset;plots[0].farm.ripeTime=now+590;
  const usage=ledger(),sendFarm=f.client.sendWatch;
  let checkedReserved=false;
  f.client.sendWatch=async(name,body,options)=>{
    checkedReserved=Object.values(usage.keyRecords()).some(r=>!r.confirmed&&r.details.evidence?.request===name);
    wheat=1;f.client.emit('message',{name:'SCUpdateItem',body:{items:[{itemId:'小麦',num:1}]}});
    if(!options.beforeSend())throw Object.assign(Error('水位已变化，未发送'),{notSent:true,request:name});
    return sendFarm(name,body,options);
  };
  const reserved=await runWorld(f.client,f.protocol,{actions:initial},{config:f.config,settings,player:f.player,
    enabled,allowMutate:true,materialLedger:usage});
  assert.equal(checkedReserved,true);assert.equal(reserved.results[0].ok,false);assert.equal(accelerators,20);
  assert.deepEqual(usage.keyRecords(),{},'明确未发送的催熟撤回预占');
  f.client.sendWatch=sendFarm;wheat=0;
  const executed=await run(async()=>{
    f.client.emit('message',{name:'SCUpdateResource',body:{list:[{res:3,amount:12345}]}});
    f.client.emit('message',{name:'SCUpdateItem',body:{items:[{itemId:'木材',num:12}]}});
    return null;
  });assert.equal(executed.results[0]?.ok,true,executed.results[0]?.error);
  assert.deepEqual(f.client.writes,[initial[0].body]);assert.equal(accelerators,19);

  settings.farm.customPlant=false;
  settings.factory.demandPriority=['merchant','heroRaid'];
  f.config.tables.HeroRaidOrderCfg={data:[{raidId:1,orderId:1,orderList:[['小麦',6]],unlockDay:1}]};
  watchBasePushes(f.client);
  const raid={raidId:1,startTime:now-100,finishTime:now+7200,order:{orderId:1,gotOrderId:0}};
  f.client.emit('message',{name:'SCHeroRaidOpen',body:{raid}});
  const [orderStep]=await plan();
  const runOrder = (beforeStep=async()=>null) => runWorld(f.client,f.protocol,{actions:[orderStep]},{config:f.config,
    settings,player:f.player,enabled,allowMutate:true,beforeStep,afterStep:async()=>{}});
  raid.order.gotOrderId=1;
  const canceled=await runOrder();
  assert.match(canceled.results[0]?.error,/订单、生产缺料或地块优先级已变化/);
  assert.equal(f.client.writes.length,1,'订单结案时，库存仍为 0 也不得沿用旧计划');
  raid.order.gotOrderId=0;
  raid.finishTime=now-1;
  assert.match((await runOrder()).results[0]?.error,/订单、生产缺料或地块优先级已变化/);
  assert.equal(f.client.writes.length,1,'活动结束即释放原需求');
  raid.finishTime=now+7200;
  merchantNeedsPotatoes=true;
  settings.resources.keepAccelerators=accelerators-1;
  f.config.tables.FarmlandPlantCfg.data.push({id:'土豆',produceNum:5,material:['土豆种子',1]});
  plots.push({buildingId:'4农田',level:1,farm:{productId:'土豆',plantTime:now-400,ripeTime:now+58}});
  const higher=await runOrder();
  assert.match(higher.results[0]?.error,/订单、生产缺料或地块优先级已变化/);
  assert.equal(f.client.writes.length,1,'最后一个加速器让给刚出现的高优订单');
  merchantNeedsPotatoes=false;
  settings.resources.keepAccelerators=0;
  const changed=await runOrder(async()=>{f.client.emit('message',{name:'SCWorkerOrder',body:{}});return null;});
  assert.equal(changed.results[0]?.ok,false);assert.equal(f.client.writes.length,1,'发送前的订单推送使本次报价失效');
  const live=await runOrder();
  assert.equal(live.results[0]?.ok,true,live.results[0]?.error);
  assert.equal(f.client.writes.length,2,'订单有效时仍可催熟');
});

await check('种田加速方式和消耗授权与日常独立，自动加速只跳过需求判断', async () => {
  const { f, settings, rank } = militaryForgeFixture(), usage = ledger();
  const now = Math.floor(Date.now() / 1000);
  const farm = { productId:'小麦', plantTime:now - 20, ripeTime:now + 580 };
  const farmRequest = 'FarmSpeedUpRequest';
  f.config.tables.CrossRankSubjectCfg.data.push({ subjectId:6, name:'种田发育' });
  f.config.tables.SpeedUpRubyCfg = { data:[{ minute:0, common:1 }, { minute:60, common:1 }] };
  rank.subjectId = 6;
  Object.assign(settings.military, {farm:true, farmScore:100, farmCustomPlant:true, farmCrops:[{id:'小麦',target:0}]});
  Object.assign(settings.farm, {enabled:false, speedUp:false, customPlant:true, crops:[{id:'小麦',target:0}]});
  settings.resident.enabled = true;
  Object.assign(settings.resources, { allowDiamonds:true, diamondDailyLimit:10 });
  let accelerators = 20;
  let diamonds = 1000;
  let needsCrop = true;
  const request = f.client.request;
  f.client.request = async (name, body, response) => {
    const value = name === 'OnWaterRequest' ? { building:[{ buildingId:'1农田', level:1, farm }],
      workerOrder:needsCrop ? [{workerId:11, textId:100, requirements:[{id:'小麦',num:100}]}] : [] }
      : name === 'AllItemRequest' ? { items:[{ itemId:'加速器', num:accelerators }] }
      : name === 'CargoShipsRequest' ? { ship:[] }
      : name === 'AllResourceRequest' ? { list:[{ res:4, amount:diamonds }] } : null;
    if (!value) return request(name, body, response);
    const type = f.protocol[response];
    return type.decode(type.encode(value).finish());
  };
  const actions = async () => (await planMilitaryScoring(f.client, f.protocol, f.config, f.player, settings, usage)).actions;
  settings.military.farm = false;
  assert.deepEqual(await actions(), []);
  settings.military.farm = true;
  settings.military.allowDiamondSpeedUp = true;
  settings.military.orderUseAccelerators = settings.military.orderAllowDiamonds = true;
  settings.farm.enabled = settings.farm.speedUp = true;
  assert.deepEqual(await actions(), [], '日常、旧字段和其他主题的授权均不能代替种田授权');
  settings.farm.enabled = settings.farm.speedUp = false;
  settings.military.farmAllowDiamonds = true;
  settings.resources.allowDiamonds = false;
  assert.deepEqual(await actions(), [], '钻石全局权限仍适用');
  settings.resources.allowDiamonds = true;
  assert.deepEqual((await actions())[0].body.param, { type:1, useNum:0 });
  settings.resources.diamondDailyLimit = 9;
  assert.deepEqual(await actions(), [], '军备使用账号的全局额度');
  settings.resources.diamondDailyLimit = 10;
  settings.military.farmAllowDiamonds = false;
  settings.military.farmUseAccelerators = true;
  settings.resources.keepAccelerators = 20;
  assert.deepEqual(await actions(), []);
  settings.resources.keepAccelerators = 0;
  const [planned] = await actions();
  assert.deepEqual(planned.body.param, { type:2, useNum:10 });
  needsCrop = false;
  settings.farm.speedUpAll = true;
  assert.deepEqual(await actions(), [], '日常无限需求模式不能改变军备的需求模式');
  settings.military.farmSpeedMode = 'all';
  assert.deepEqual((await actions()).map(a=>a.body.param), [{type:2,useNum:10}]);
  settings.military.farmUseAccelerators = false;
  assert.deepEqual(await actions(), [], '模式不能代替消耗授权');
  settings.military.farmUseAccelerators = true;

  const daily = structuredClone(settings);
  daily.loop.world = true;
  Object.assign(daily.farm, {enabled:true,speedUp:true,speedUpAll:false});
  const survey = await surveyWorld(f.client, f.protocol, {config:f.config,player:f.player});
  const dailyPlan = () => planWorld(survey,{config:f.config,settings:daily,enabled:kind=>kind==='farm'}).actions.filter(a=>a.request===farmRequest);
  assert.deepEqual(dailyPlan(), []);
  daily.farm.speedUpAll = true;
  const allPlots = dailyPlan();
  assert.equal(allPlots.length,1,'两个日常开关都开启时只安排一次');
  assert.equal(worldActionAllowed(daily,allPlots[0],f.config),true);
  daily.farm.speedUp = false;
  daily.building.speedUp = daily.factory.speedUp = false;
  assert.equal(nativeTaskValues(daily,{}).speedUp,true);
  daily.farm.speedUp = true;
  daily.farm.speedUpAll = false;
  assert.equal(worldActionAllowed(daily,allPlots[0],f.config),false,'关闭全量模式后拒绝原计划');
  settings.farm.speedUpAll = false;
  settings.military.farmSpeedMode = 'demand';
  needsCrop = true;
  const pending = usage.reserve({}, {}, {}, { uniqueKey:'base-spend:other-plot',
    details:{ kind:'baseSpend', worldId:String(f.player.worldId), playerId:String(f.player.playerId),
      materials:['加速器'], targets:['building:5农田'],
      evidence:{ request:'FarmSpeedUpRequest', probe:'OnWater',
        body:{ buildingId:'5农田', param:{ type:2, useNum:47 } },
        before:{ productId:'胡萝卜', plantTime:now - 4800, ripeTime:now - 80 }, verify:{} } } });
  const locked = usage.keyRecords();
  const preview = await planMilitaryScoring(f.client, f.protocol, f.config, f.player, settings, usage, { preview:true });
  assert.deepEqual(preview.actions, []);
  assert.match(preview.notes[0], /5农田.*待确认|待确认.*5农田/);
  assert.deepEqual(usage.keyRecords(), locked);
  assert.equal(f.client.writes.length, 0);
  assert.deepEqual(await actions(), [planned], '执行候选保留，由发送入口自动核销和拦截');
  farm.ripeTime = now - 1;
  const noCropPreview = await planMilitaryScoring(f.client, f.protocol, f.config, f.player, settings, usage, { preview:true });
  assert.deepEqual(noCropPreview.actions, []);
  assert.match(noCropPreview.notes[0], /待确认.*5农田.*47 个加速器/);
  assert.deepEqual(usage.keyRecords(), locked);
  farm.ripeTime = now + 580;
  usage.cancel(pending);
  f.client.sendWatch = async (name, body, { beforeSend }) => {
    assert.equal(name, farmRequest);
    f.protocol[name].decode(f.protocol[name].encode(body).finish());
    if (!beforeSend()) throw Object.assign(new Error('隔离样本取消发送'), { notSent:true });
    f.client.writes.push({ name, body });
    f.client.emit('request-sent', { name, body });
    if (body.param.type === 2) accelerators -= body.param.useNum;
    else diamonds -= 10;
    farm.ripeTime = now;
  };
  const run = () => runMilitaryScoring(f.client, f.protocol, f.config, f.player, {
    getSettings:() => settings, ledger:usage, enabled:() => true, report:() => {},
  });
  await run();
  assert.deepEqual(f.client.writes, [{ name:farmRequest, body:planned.body }]);
  assert.equal(accelerators, 10);
  assert.equal(usage.confirmedCounters().diamonds ?? 0, 0);
  settings.military.farmUseAccelerators = false;
  settings.military.farmAllowDiamonds = true;
  Object.assign(farm, { plantTime:now - 10, ripeTime:now + 580 });
  await run();
  assert.deepEqual(f.client.writes[1].body.param, { type:1, useNum:0 });
  assert.equal(usage.confirmedCounters().diamonds, 10);
  assert.equal(diamonds, 990);
  assert.equal(accelerators, 10);
  assert.equal(settings.farm.enabled, false);
  assert.equal(settings.farm.speedUp, false);
});

await check('军备种田沿用联盟自助募兵的城市、保留量、禁料和次数', async () => {
  const { f, settings, rank } = militaryForgeFixture(), usage = ledger();
  rank.subjectId = 6;
  f.config.tables.CrossRankSubjectCfg.data.push({subjectId:6,name:'种田发育'});
  f.config.tables.ModuleOpenCfg.data.push({moduleId:'联盟',playerLevel:1});
  f.config.tables.GuildOrderNumCfg = {data:[{season:2,playerLevel:1,maxNum:3}]};
  Object.assign(settings.military,{farm:true,farmScore:100,farmRecruit:false,guildRecruitCityRefs:[],guildRecruitDailyLimit:0});
  Object.assign(settings.guildRecruit,{enabled:false,cityRefs:['1:1'],keepStock:12,blockedMaterials:[],dailyLimit:1});
  settings.factory.demandPriority=['guildRecruit'];
  const request=f.client.request;
  f.client.request=async(name,...args)=>{
    if(name==='GuildInfoRequest')return {guild:{guildId:f.player.guildId}};
    if(name==='GuildCityInfoRequest')return {cities:[{cityId:1,recommended:true,defenceNum:20}]};
    if(name==='GuildOrderRequest')return {order:{requirements:[{id:'木材',num:3}],nextRefreshTime:Math.floor(Date.now()/1000)+600}};
    if(name==='CounterInfoRequest')return {counters:[]};
    if(name==='AllItemRequest')return {items:[{itemId:'木材',num:15}]};
    if(name==='CargoShipsRequest')return {ship:[]};
    return request(name,...args);
  };
  const plan=()=>planMilitaryScoring(f.client,f.protocol,f.config,f.player,settings,usage);
  const before=structuredClone(settings.guildRecruit);
  const initial=await plan();
  assert.deepEqual(initial.actions.map(({kind,cityId})=>[kind,cityId]),[['guildRecruit',1]],initial.notes.join(' / '));
  assert.deepEqual(settings.guildRecruit,before);
  settings.guildRecruit.cityRefs=[];
  assert.deepEqual((await plan()).actions.map(({kind,cityId})=>[kind,cityId]),[['guildRecruit',1]]);
  settings.guildRecruit.keepStock=13;
  assert.deepEqual((await plan()).actions,[]);
  settings.guildRecruit.keepStock=12;
  settings.guildRecruit.blockedMaterials=['木材'];
  assert.deepEqual((await plan()).actions,[]);
  settings.guildRecruit.blockedMaterials=[];
  settings.guildRecruit.dailyLimit=0;
  assert.deepEqual((await plan()).actions.map(({kind,cityId})=>[kind,cityId]),[['guildRecruit',1]]);
});

await check('军备城战临时启用对应接续，达到目标后停止本轮派遣', async () => {
  const { f, settings, rank } = militaryForgeFixture(), usage = ledger();
  f.config.tables.CrossRankSubjectCfg.data.push({ subjectId:7, name:'城战杀敌' });
  rank.subjectId = 7;
  Object.assign(settings.military, {city:true, cityScore:100});
  for (const fleet of f.state.fleets.filter(row => settings.cityWar.fleetIds.includes(row.buildingId))) {
    Object.assign(fleet, { state:1, cityId:1, curGridIdx:0, targetCityId:0, moveEndTs:0 });
  }
  const planned = await planMilitaryScoring(f.client, f.protocol, f.config, f.player, settings, usage, { mapLoader:f.mapLoader });
  assert.equal(planned.state.kind, 'city');
  assert.equal(planned.actions.filter(step => step.kind === 'cityDispatch').length, 2);
  assert.equal(f.client.writes.length, 0);
  f.beforeSend = () => { rank.rankList[0].score = 100; };
  await runMilitaryScoring(f.client, f.protocol, f.config, f.player, {
    getSettings:() => settings, ledger:usage, enabled:() => true, report:() => {}, mapLoader:f.mapLoader,
  });
  assert.deepEqual(f.client.writes.map(entry => entry.name), ['MoveFleetsToCityRequest']);
  assert.equal(usage.confirmedCounters().cityWarDispatches, 1);
  assert.equal(settings.cityWar.enabled, false);
});

await check('军备城战共用舰队占用判断，跳过原因可见且未占用舰队仍可执行', async () => {
  const { f, settings, rank } = militaryForgeFixture(), usage = ledger(), reports = [];
  f.config.tables.CrossRankSubjectCfg.data.push({ subjectId:7, name:'城战杀敌' });
  rank.subjectId = 7;
  Object.assign(settings.military, {city:true, cityScore:100});
  settings.cityWar.dailyDispatchLimit = 1;
  const [first, second] = settings.cityWar.fleetIds;
  for (const fleet of f.state.fleets.filter(row => settings.cityWar.fleetIds.includes(row.buildingId)))
    Object.assign(fleet, {state:1, cityId:1, curGridIdx:0, targetCityId:0, moveEndTs:0});
  const maintenance = watchFleetMaintenance(f.client);
  const preview = () => planMilitaryScoring(f.client, f.protocol, f.config, f.player, settings, usage,
    { mapLoader:f.mapLoader, preview:true });
  const run = () => runMilitaryScoring(f.client, f.protocol, f.config, f.player, {
    getSettings:() => settings, ledger:usage, enabled:() => true, report:entry => reports.push(entry), mapLoader:f.mapLoader,
  });
  maintenance.hold([first, second]);
  const blocked = await preview();
  assert.deepEqual(blocked.actions, []);
  assert.equal(blocked.notes.filter(note => note.includes('战后维修')).length, 2);
  await run();
  assert.equal(f.client.writes.length, 0);
  assert.match(reports[0]?.reason, /战后维修/);

  maintenance.hold([first]);
  assert.deepEqual((await preview()).actions.map(step => step.buildingId), [second]);
  const sendWatch = f.client.sendWatch;
  f.client.sendWatch = (name, body, options) => {
    maintenance.hold([first, second]);
    return sendWatch(name, body, options);
  };
  reports.length = 0;
  await run();
  assert.equal(f.client.writes.length, 0);
  assert.equal(usage.snapshot().counters.cityWarDispatches ?? 0, 0);
  assert.ok(reports.some(entry => entry.reason?.includes(second) && entry.reason.includes('战后维修')));

  f.client.sendWatch = sendWatch;
  maintenance.hold([first]);
  await run();
  assert.deepEqual(f.client.writes.map(({body}) => body.buildingId), [[second]]);
  assert.equal(usage.confirmedCounters().cityWarDispatches, 1);
});

await check('军备城战维修、去程和回程分别授权，沿用城战秒数并保持日常开关独立', async () => {
  const old = defaultSettings();
  delete old.military.cityRepairAllowDiamonds;
  delete old.military.cityDispatchAllowDiamonds;
  delete old.military.cityReturnAllowDiamonds;
  old.military.cityAllowDiamonds = true;
  old.cityWar.repairSpeedUp = true;
  const migrated = validateSettings(old);
  assert.equal(migrated.military.cityRepairAllowDiamonds,true);
  assert.equal(migrated.military.cityDispatchAllowDiamonds,false);
  assert.equal(migrated.military.cityReturnAllowDiamonds,false);
  assert.equal(migrated.military.cityAllowDiamonds,true);
  old.military.cityRepairAllowDiamonds = false;
  assert.equal(validateSettings(old).military.cityRepairAllowDiamonds,false);
  old.military.cityDispatchAllowDiamonds = true;
  assert.equal(validateSettings(old).military.cityReturnAllowDiamonds,true);

  const { f, settings, rank } = militaryForgeFixture(), usage=ledger();
  f.config.tables.CrossRankSubjectCfg.data.push({ subjectId:7,name:'城战杀敌' });
  rank.subjectId=7;
  Object.assign(settings.military,{city:true,cityScore:100,cityRepairAllowDiamonds:true});
  settings.resources.allowDiamonds=true;
  settings.cityWar.fleetSpeedLimits={'1远征船':{repair:20,dispatch:10}};
  settings.cityWar.dispatchTargetSeconds=90;
  settings.cityWar.returnTargetSeconds=135;
  const normal=structuredClone(settings.cityWar), read=()=>planMilitaryScoring(f.client,f.protocol,f.config,f.player,settings,usage,{mapLoader:f.mapLoader});
  let projected=(await read()).settings.cityWar;
  const speedFlags = war => [war.repairSpeedUp,war.dispatchSpeedUp,war.returnSpeedUp];
  assert.deepEqual(speedFlags(projected),[true,false,false]);
  settings.military.cityRepairAllowDiamonds=false;
  settings.military.cityDispatchAllowDiamonds=true;
  projected=(await read()).settings.cityWar;
  assert.deepEqual(speedFlags(projected),[false,true,false]);
  settings.military.cityDispatchAllowDiamonds=false;
  settings.military.cityReturnAllowDiamonds=true;
  projected=(await read()).settings.cityWar;
  assert.deepEqual(speedFlags(projected),[false,false,true]);
  assert.deepEqual([projected.dispatchTargetSeconds,projected.returnTargetSeconds],[90,135]);
  assert.deepEqual(projected.fleetSpeedLimits,normal.fleetSpeedLimits);
  settings.resources.allowDiamonds=false;
  projected=(await read()).settings.cityWar;
  assert.deepEqual(speedFlags(projected),[false,false,false]);
  assert.deepEqual(settings.cityWar,normal);
  assert.deepEqual(f.client.writes,[]);
});

await check('旧军备字段可读，主题开启就复用模块的配方和额度', async () => {
  const { f, settings } = militaryForgeFixture();
  const old = structuredClone(settings);
  old.military.forgeAllowDiamonds = true;
  for (const topic of Object.values(MILITARY_TOPICS)) {
    for (const {key} of topic.actions) delete old.military[key];
    for (const path of militaryTopicFields(topic)) delete old.military[militaryOptionKey(path)];
  }
  old.military.petLevel = true;
  delete old.military.petAllowLevel;
  delete old.military.petAllowAdvance;
  old.military.forgeRecipeIds = ['99999999'];
  const loaded = validateSettings(old);
  assert.equal(loaded.military.forgeAllowDiamonds, true);
  assert.equal(loaded.military.forgeStart, false);
  assert.equal(loaded.military.heroAllowUniversal, false);
  assert.equal(loaded.military.petLevel, true);
  assert.equal(loaded.military.petAllowLevel, false);
  assert.equal(loaded.military.petAllowAdvance, false);
  assert.deepEqual(loaded.military.forgeRecipeIds, ['99999999']);
  assert.deepEqual(loaded.forge, old.forge);
  const planned = await planMilitaryScoring(f.client, f.protocol, f.config, f.player, loaded, ledger());
  assert.deepEqual(planned.actions.map(action=>action.kind), ['forgeStart']);
  assert.deepEqual(planned.settings.forge.recipeIds, old.forge.recipeIds);
  assert.deepEqual(f.client.writes, []);
});

await check('军备独立授权海兽升级，复用等级目标和经验保留量，达标即停', async () => {
  const { f, settings, rank } = militaryForgeFixture(), usage = ledger();
  const buildingId = '1宠物战备室';
  rank.subjectId = 3;
  f.config.tables.BuildingUnlockCfg = {data:[{buildingId,buildingType:'宠物战备室'}]};
  f.config.tables.PetLevelCfg = {data:[6,7].map(level=>({level,playerLevel:1,cost:['宠物经验',120]}))};
  Object.assign(settings.military, {pet:true, petScore:100, petLevel:true});
  Object.assign(settings.petRoom, {enabled:true, level:true,
    levels:[{id:buildingId,target:7}],keepExp:100,dailyLimit:2});
  const pet = {uid:'10101001',petId:'测试海兽',level:5,grade:0,profFeed:[]};
  let exp = 220, writes = 0;
  const request = f.client.request;
  f.client.request = async (name, ...args) => {
    if (name === 'OnWaterRequest') return {building:[{buildingId,level:1,petServe:{petUid:pet.uid}}]};
    if (name === 'AllPetRequest') return {pets:[pet]};
    if (name === 'AllItemRequest') return {items:[{itemId:'宠物经验',num:exp}]};
    return request(name,...args);
  };
  f.client.sendWatch = async (name, body, options) => {
    assert.equal(name,'PetLevelUpRequest');
    assert.deepEqual(body,{buildingId});
    assert(options.beforeSend());
    writes++;
    pet.level++;
    exp -= 120;
    rank.rankList[0].score = 100;
  };
  const plan = () => planMilitaryScoring(f.client,f.protocol,f.config,f.player,settings,usage);
  const run = () => runMilitaryScoring(f.client,f.protocol,f.config,f.player,{getSettings:()=>settings,ledger:usage,enabled:()=>true,report:()=>{}});
  assert.deepEqual((await plan()).actions, []);
  Object.assign(settings.petRoom, {enabled:false, level:false});
  const ordinary = structuredClone(settings.petRoom);
  settings.military.petAllowLevel = true;
  exp = 219;
  assert.deepEqual((await plan()).actions, []);
  exp = 220;
  assert.deepEqual((await plan()).actions.map(action=>action.request), ['PetLevelUpRequest']);
  await run();
  assert.equal(writes, 1);
  assert.equal(exp, 100);
  exp = 220;
  assert.match((await plan()).state.reason, /已达本场计分目标/);
  await run();
  assert.equal(writes, 1);
  assert.equal(usage.confirmedCounters().petRoomActions, 1);
  assert.deepEqual(settings.petRoom, ordinary);
});

await check('军备两项授权同时开启时，经验不足转投喂进阶并遵守原有目标和额度', async () => {
  const { f, settings, rank } = militaryForgeFixture(), usage = ledger();
  const buildingId = '1宠物战备室';
  rank.subjectId = 3;
  f.config.tables.BuildingUnlockCfg = {data:[{buildingId,buildingType:'宠物战备室'}]};
  f.config.tables.PetLevelCfg = {data:[{level:6,playerLevel:1,cost:['宠物经验',120]}]};
  f.config.tables.PetAdvancedCfg = {data:[{grade:1,level:5}]};
  f.config.tables.PetFeedAttrCfg = {data:[{level:0,attrCounts:[10]}]};
  Object.assign(settings.military, {pet:true, petScore:100, petAllowAdvance:true});
  Object.assign(settings.petRoom, {enabled:false, level:false, advance:false,
    levels:[{id:buildingId,target:6}],grades:[{id:buildingId,target:1}],keepExp:100,keepMaterials:8,dailyLimit:1});
  const pet = {uid:'10101001',petId:'测试海兽',level:5,grade:0,profFeed:[]};
  const building = {buildingId,level:1,petServe:{petUid:pet.uid,upgradeRequirements:[{id:'木材',num:2}]}};
  const writes = [], reports = [];
  let wood = 10, exp = 220;
  const request = f.client.request;
  f.client.request = async (name, ...args) => {
    if (name === 'OnWaterRequest') return {building:[building]};
    if (name === 'AllPetRequest') return {pets:[pet]};
    if (name === 'AllItemRequest') return {items:[{itemId:'木材',num:wood},{itemId:'宠物经验',num:exp}]};
    return request(name,...args);
  };
  f.client.sendWatch = async (name, body, options) => {
    assert.deepEqual(body,{buildingId});
    f.protocol[name].decode(f.protocol[name].encode(body).finish());
    assert(options.beforeSend());
    writes.push(name);
    if (name === 'PetUpgradeFeedRequest') {
      wood -= 2;
      pet.profFeed = [{attrFeed:[{times:10}]}];
    } else if (name === 'PetUpgradeRequest') pet.grade++;
  };
  const plan = () => planMilitaryScoring(f.client,f.protocol,f.config,f.player,settings,usage,{preview:true});
  const run = () => runMilitaryScoring(f.client,f.protocol,f.config,f.player,{getSettings:()=>settings,ledger:usage,enabled:()=>true,report:entry=>reports.push(entry)});
  assert.deepEqual((await plan()).actions.map(action=>action.request), ['PetUpgradeFeedRequest']);
  settings.military.petAllowLevel = true;
  assert.deepEqual((await plan()).actions.map(action=>action.request), ['PetLevelUpRequest']);
  exp = 219;
  wood = 9;
  assert.deepEqual((await plan()).actions, []);
  wood = 10;
  const feedingPlan = await plan();
  assert.deepEqual(feedingPlan.actions.map(action=>action.request), ['PetUpgradeFeedRequest']);
  assert.match(feedingPlan.notes.join(' '), /经验不足或需保留，跳过升级/);
  await run();
  assert.deepEqual(writes, ['PetUpgradeFeedRequest']);
  assert.equal(wood, 8);
  assert.match((await plan()).notes.join(' '), /每日次数上限/);
  await run();
  assert.deepEqual(writes, ['PetUpgradeFeedRequest']);

  settings.petRoom.dailyLimit = 2;
  assert.deepEqual((await plan()).actions.map(action=>action.request), ['PetUpgradeRequest']);
  let rankReads = 0;
  f.beforeRead = name => { if (name === 'CrossRankInfoRequest' && ++rankReads === 2) rank.rankList[0].score = 100; };
  await run();
  assert.deepEqual(writes, ['PetUpgradeFeedRequest']);
  assert.ok(reports.some(entry=>entry.reason?.includes('已达本场计分目标')));
  rank.rankList[0].score = 10;
  f.beforeRead = null;
  const ordinary = structuredClone(settings.petRoom);
  await run();
  assert.deepEqual(writes, ['PetUpgradeFeedRequest','PetUpgradeRequest']);
  assert.equal(pet.grade, 1);
  assert.equal(usage.confirmedCounters().petRoomActions, 2);
  assert.deepEqual(settings.petRoom, ordinary);
});

await check('军备按英雄招募计分规则耗券，遵守保留和共用日限，达标后仅核对未知结果', async () => {
  const { f, settings, rank } = militaryForgeFixture(), usage = ledger();
  f.config.tables.CrossRankSubjectCfg.data.push({subjectId:5,name:'英雄培养',accessArr:[['英雄招募'],['英雄升星']]});
  const recruitRule = {accessId:'英雄招募',score:60};
  f.config.tables.CrossRankAccessCfg = {data:[recruitRule]};
  rank.subjectId = 5;
  Object.assign(settings.military, {hero:true,heroScore:1000,heroRecruit:true,heroRecruitKeepTickets:999,heroRecruitDailyLimit:0});
  settings.heroTickets = {enabled:false,keepTickets:2,dailyLimit:0};
  const ordinary = structuredClone(settings.schedule);
  let cards = 4, recruits = 9, writes = 0, dailyReads = 0;
  const request = f.client.request;
  f.client.request = async (name, ...args) => {
    if (name === 'OnWaterRequest') return {building:[{buildingId:'1广播站',level:1}]};
    if (name === 'DailyTaskInfoRequest') { dailyReads++; return {dailyTask:[{id:1002,progress:3,targetProgress:3}]}; }
    if (name === 'RecruitInfoRequest') return {hero:{recruitTimes:recruits,freeEndTimeSeconds:0}};
    if (name === 'AllItemRequest') return {items:[{itemId:'抽卡券',num:cards}]};
    if (name === 'RecruitStartRequest') {
      assert.deepEqual(args[0],{way:2});
      assert(args[3].beforeSend());
      writes++;
      recruits++;
      cards--;
      throw Error('模拟招募回执丢失');
    }
    return request(name,...args);
  };
  const plan = () => planMilitaryScoring(f.client,f.protocol,f.config,f.player,settings,usage);
  const run = () => runMilitaryScoring(f.client,f.protocol,f.config,f.player,{getSettings:()=>settings,ledger:usage,enabled:()=>true,report:()=>{}});
  assert.deepEqual((await plan()).actions, []);
  assert((await plan()).notes.some(note=>note.includes('每日最多消耗为 0')));
  settings.heroTickets.dailyLimit = 2;
  const ordinaryQuota = structuredClone(settings.heroTickets);
  cards = 2;
  assert((await plan()).notes.some(note=>note.includes('已达保留数量')));
  cards = 4;
  recruitRule.score = 0;
  assert((await plan()).notes.some(note=>note.includes('计分规则待确认')));
  recruitRule.score = 60;
  const [recruit] = (await plan()).actions;
  assert.equal(recruit.kind, 'heroTicketRecruit');
  assert.match(recruit.label, /预计 \+60 分/);
  await run();
  assert.equal(writes, 1);
  assert.equal(usage.pendingCounters().heroTickets, 1);
  assert.deepEqual((await plan()).actions, []);
  rank.rankList[0].score = 1000;
  await run();
  assert.equal(usage.confirmedCounters().heroTickets, 1);
  cards = 8;
  await run();
  assert.equal(writes, 1);
  rank.rankList[0].score = 10;
  usage.confirm(usage.reserve({heroTickets:1}, {heroTickets:2}));
  assert((await plan()).notes.some(note=>note.includes('耗券额度已用完')));
  await run();
  assert.equal(writes, 1);
  assert.equal(dailyReads, 0);
  assert.deepEqual(settings.heroTickets, ordinaryQuota);
  assert.deepEqual(settings.schedule, ordinary);
});

function defenceFixture() {
  const f = warForgeFixture(), s = warForgeSettings();
  f.state.cities.find(row => row.id === 3).guildIdx = 7;
  f.state.war.declarations = [{ attackGuildIdx: 8, defenceGuildIdx: 7, cityId: 3 }, { attackGuildIdx: 9, defenceGuildIdx: 7, cityId: 3 }];
  Object.assign(s.cityWar, { enabled: false, defenceEnabled: true, fleetIds: ['1远征船'] });
  s.forge.enabled = false;
  return { f, s };
}

await check('只领取成品可以保留空配方，领完不下单或分解', async () => {
  const f=warForgeFixture(),s=warForgeSettings();
  Object.assign(s.forge,{claimOnly:true,recipeIds:[],decompose:true,decomposeQualities:['BLUE']});
  f.state.factory.equipMaking={makeId:1001,finishTime:Math.floor(Date.now()/1000)-5,equipId:'测试武器',star:2};
  assert.deepEqual((await forgePlan(f,s)).actions.map(step=>step.kind),['forgeClaim']);
  await forgeRun(f,s);
  assert.deepEqual(f.client.writes.map(entry=>entry.name),['PickMadeEquipRequest']);
});

await check('手动交接读全后按新锻造批次接续，旧用量不退款', async () => {
  const f = warForgeFixture(), s = warForgeSettings(), u = ledger();
  const now = Math.floor(Date.now() / 1000);
  f.state.factory.equipMaking = { makeId: 1002, finishTime: now - 30, equipId: '测试紫武器', star: 0 };
  const state = await forgeRead(f), key = 'forge:' + state.worldId + ':1';
  const ticket = u.reserve({ forgeStarts: 1, forgeGold: 2000 }, {}, {}, {
    uniqueKey: key, details: { kind: 'forgeStart', buildingId: '1装备厂', makeId: 1001, finishTime: now - 60, costs: [] }
  });
  assert.equal((await forgePlan(f, s, u)).actions.length, 0);
  f.beforeRead = name => { if (name === 'EquipsRequest') throw Error('测试装备库存读取失败'); };
  await assert.rejects(syncForgeAfterHandoff(f.client, f.protocol, f.config, f.player, u, () => true), /锻造状态未确认/);
  assert.equal(u.keyRecords()[key].id, ticket.id);
  f.beforeRead = null;
  assert.equal(await syncForgeAfterHandoff(f.client, f.protocol, f.config, f.player, u, () => true), 1);
  assert.equal(u.keyRecords()['forgeRebased:' + ticket.id].confirmed, false);
  assert.equal(u.snapshot().counters.forgeGold, 2000);
  assert.equal(u.confirmedCounters().forgeGold, undefined);
  assert.deepEqual((await forgePlan(f, s, u)).actions.map(action => [action.kind, action.makeId]), [['forgeClaim', 1002]]);
  assert.equal(f.client.writes.length, 0);
});

await check('进攻城市与防守城市独立，防守白名单同时约束预留和派遣', async () => {
  const { f, s } = defenceFixture();
  f.state.war.declarations.push({ attackGuildIdx: 7, defenceGuildIdx: 8, cityId: 2 });
  for (const fleet of f.state.fleets) fleet.autoFight.isOn = false;
  Object.assign(s.cityWar, {
    enabled: true, targetMode: 'selected', targetPriority: 'original', cityRefs: ['1:2'],
    fleetIds: ['1远征船', '2远征船'], fleetRoles: { '1远征船': 'attack', '2远征船': 'defence' },
    defenceTargetMode: 'selected', defenceCityRefs: ['1:3']
  });
  const saved = validateSettings(s);
  assert.deepEqual((await warPlan(f, saved)).actions.map(step => [step.cityId, step.defence ?? false]), [[2, false], [3, true]]);
  saved.cityWar.defenceCityRefs = ['1:1'];
  const excluded = await warPlan(f, saved);
  assert.deepEqual(excluded.actions.map(step => step.cityId), [2]);
  assert.deepEqual(excluded.defenceReservedFleetIds, []);
  assert.equal(excluded.reservedFleetIds.includes('2远征船'), false);
  assert.equal(f.client.writes.length, 0);
});

await check('默认关闭、旧设置和版本1导入兼容且不写旧文件', () => {
  const original = defaultSettings(); delete original.cityWar; delete original.forge;
  const file = path.join(directory, 'old.json'); fs.writeFileSync(file, JSON.stringify({ version: 1, accounts: { a: { revision: 9, settings: original } } }));
  const before = fs.readFileSync(file); const loaded = loadAutomationSettings('a', { file });
  assert.equal(loaded.revision, 9); assert.equal(loaded.settings.cityWar.enabled, false); assert.equal(loaded.settings.forge.enabled, false);
  assert.deepEqual(loaded.settings.treasure, original.treasure); assert.deepEqual(fs.readFileSync(file), before);
  const imported = importAutomationSettings({ format: 'crazywaterword-automation', version: 1, settings: original });
  assert.equal(imported.cityWar.enabled, false); assert.equal(imported.forge.enabled, false);
  const stopped = warForgeSettings(); stopped.cityWar.fleetIds = [];
  assert.equal(cityWarEnabled(validateSettings(stopped)), false);
  const badForge = warForgeSettings(); badForge.forge.recipeIds = []; assert.throws(() => validateSettings(badForge), /配方/);
  badForge.forge.recipeIds = ['1001']; badForge.forge.dailyLimit = 0;
  assert.equal(validateSettings(badForge).forge.dailyLimit, 0);
  badForge.forge.dailyLimit = -1; assert.throws(() => validateSettings(badForge), /0–1000/);
});
await check('关闭两功能不产生任何游戏请求', async () => {
  const f = warForgeFixture(), s = defaultSettings(); await warRun(f, s); await forgeRun(f, s);
  assert.equal(f.calls.length, 0); assert.equal(f.client.writes.length, 0);
});
await check('城战汽油按客户端错列坐标距离及场景档位计算', () => {
  const f = warForgeFixture(); assert.equal(cityPetrolCost(f.map, 1, 2, [{ dist: 1, cost: .4 }]), 40);
  assert.equal(cityPetrolCost(f.map, 1, 3, [{ dist: 1, cost: .4 }]), 25);
  assert.equal(cityPetrolCost(f.map, 1, 2, [{ dist: 1, cost: .4 }, { dist: 100, cost: .5 }]), 50);
  assert.equal(cityPetrolCost(f.map, 1, 99, [{ dist: 1, cost: .4 }]), null);
});
await check('真实登录协议VIP额度动态读取，未用完不接续，不硬编码4', async () => {
  const f = warForgeFixture(), s = warForgeSettings();
  assert.equal((await warRead(f, s)).nativeLimit, 4); assert.equal((await warPlan(f, s)).actions.length, 2);
  f.player.vip.vipLevel = 4;
  s.cityWar.nativeCount=3;assert.equal((await warPlan(f,s)).actions.length,2);
  s.cityWar.nativeCount=6;
  assert.equal((await warRead(f, s)).nativeLimit, 6); assert.equal((await warPlan(f, s)).actions.length, 0);
  await warRun(f, s); assert.equal(f.client.writes.length, 0);
  for (const fleet of f.state.fleets) fleet.autoFight.todayTimes = 6;
  assert.equal((await warPlan(f, s)).actions.length, 2);
  delete f.player.vip;
  assert.equal((await warPlan(f, s)).actions.length, 0);
  s.cityWar.nativeCount=0;
  for(const fleet of f.state.fleets)delete fleet.autoFight;
  assert.equal((await warPlan(f,s)).actions.length,2);
  await warRun(f,s);assert(f.client.writes.length>0);

});
await check('城战预览按服务器逐队显示原生委任开关和次数，独立于等待策略', async () => {
  const f = warForgeFixture(), s = warForgeSettings();
  const [first, second] = f.state.fleets;
  first.autoFight = { isOn:true, todayTimes:2 };
  second.autoFight = { isOn:false, todayTimes:0 };
  for (const count of [0, 3, -1]) {
    s.cityWar.nativeCount = count;
    const plan = await warPlan(f, s);
    assert.deepEqual(plan.fleets.map(row => [row.nativeOn, row.used, row.limit]), [[true,2,4], [false,0,4]]);
  }
  delete first.autoFight;
  second.autoFight = { isOn:false };
  assert.deepEqual((await warPlan(f, s)).fleets.map(row => [row.nativeOn, row.used]), [[null,null], [false,null]]);
  assert.equal(f.client.writes.length, 0);
});
await check('城战时间、开服、合服、联盟和有效宣战目标均需满足', async () => {
  const changes = [
    f => { f.state.war.startTime += 10000; f.state.war.endTime += 10000; },
    f => { f.state.war.endTime = Math.floor(Date.now()/1000) - 1; f.state.war.startTime -= 10000; },
    f => { f.player.worldOpenTime = Math.floor(Date.now()/1000); },
    f => { f.state.merge.matchMaking = true; }, f => { f.state.guild.guild.guildId = '9007199254741008'; },
    f => { f.state.war.declarations = []; }, f => { f.state.cities[1].guildIdx = 7; }, f => { f.state.cities[1].guildIdx = 9; },
  ];
  for (const change of changes) { const f = warForgeFixture(), s = warForgeSettings(); change(f); await warRun(f, s); assert.equal(f.client.writes.length, 0); }
});
await check('缺场景城市表、费用表或联盟主城分别给出准确诊断', async () => {
  for (const [modify, expected] of [
    [f => { delete f.config.tables['1_CityCfg']; }, /城市表 1_CityCfg/],
    [f => { delete f.config.tables['1_AttackCityConsumeCfg']; }, /行军费用表 1_AttackCityConsumeCfg/],
    [f => { f.config.tables['1_CityCfg'].data[0].guildIndex = 0; }, /缺少联盟 7 的主城/],
  ]) {
    const f = warForgeFixture(), s = warForgeSettings();
    modify(f);
    assert.match((await warRead(f,s)).reason, expected);
    assert.equal((await warPlan(f,s)).actions.length,0);
    assert.equal(f.client.writes.length,0);
  }
});
await check('防守独立开关只选仍归我盟的受攻城，多敌盟同城只列一次', async () => {
  const { f, s } = defenceFixture();
  f.state.war.declarations.push({ attackGuildIdx: 7, defenceGuildIdx: 7, cityId: 1 },
    { attackGuildIdx: 0, defenceGuildIdx: 7, cityId: 1 }, { attackGuildIdx: 8, defenceGuildIdx: 7, cityId: 2 });
  const snapshot = await warRead(f,s);
  assert.deepEqual(snapshot.defenceTargets.map(t => [t.id, t.attackers]), [[3,[8,9]]]);
  s.cityWar.targetMode = 'selected'; s.cityWar.cityRefs = [];
  assert.equal(validateSettings(s).cityWar.defenceEnabled,true);
  const plan = await warPlan(f,s);
  assert.deepEqual(plan.actions.map(a => [a.cityId,a.defence,a.cost]),[[3,true,0]]);
  assert.deepEqual(plan.defenceReservedFleetIds,['1远征船']);
  assert.deepEqual(cityWarReservedFleets(snapshot,s),['1远征船']);
  s.cityWar.reserveDuringWar = false;
  assert.deepEqual((await warPlan(f,s)).defenceReservedFleetIds,[]);
  s.cityWar.reserveDuringWar = true;
  s.cityWar.defenceEnabled = false;
  assert.equal((await warPlan(f,s)).actions.length,0);
  assert.deepEqual(cityWarReservedFleets(snapshot,s),[]);
});
await check('攻守并存沿用进攻优先，防守共用次数、汽油保留、维修和原生委任限制', async () => {
  const { f, s } = defenceFixture(), u = ledger();
  s.cityWar.enabled = true;
  f.state.war.declarations.push({ attackGuildIdx: 7, defenceGuildIdx: 8, cityId: 2 });
  assert.deepEqual((await warPlan(f,s,u)).actions.map(a => a.cityId),[2]);
  s.cityWar.enabled = false;
  s.cityWar.dailyDispatchLimit = 1;
  u.confirm(u.reserve({ cityWarDispatches: 1 }));
  assert.equal((await warPlan(f,s,u)).actions.length,0);
  s.cityWar.dailyDispatchLimit = 2;
  s.cityWar.petrolReserve = f.state.fuel+1;
  assert.equal((await warPlan(f,s,u)).actions.length,0);
  s.cityWar.petrolReserve = 0;
  f.state.fleets[0].autoFight.todayTimes = 3;
  assert.equal((await warPlan(f,s,u)).actions.length,0);
  f.state.fleets[0].autoFight.todayTimes = 4;
  f.state.fleets[0].durability = 1000;
  s.cityWar.dailyPetrolLimit = 1999;
  assert.equal((await warPlan(f,s,u)).actions.length,0);
  s.cityWar.dailyPetrolLimit = 2000;
  assert.deepEqual((await warPlan(f,s,u)).actions.map(a=>[a.kind,a.defence,a.cost]),[['cityRepair',true,2000]]);
});
await check('逐队职责约束预留和派遣，防守开关关闭时仅防守队不转攻', async () => {
  const { f, s } = defenceFixture();
  f.state.war.declarations.push({ attackGuildIdx: 7, defenceGuildIdx: 8, cityId: 2 });
  Object.assign(s.cityWar, { enabled: true, fleetIds: ['1远征船', '2远征船'],
    fleetRoles: { '1远征船': 'defence', '2远征船': 'attack' } });
  const plan = await warPlan(f, validateSettings(s));
  assert.deepEqual(plan.actions.map(a => [a.buildingId, a.cityId]), [['1远征船', 3], ['2远征船', 2]]);
  assert.deepEqual(plan.defenceReservedFleetIds, ['1远征船']);
  s.cityWar.defenceEnabled = false;
  const off = await warPlan(f, s);
  assert.deepEqual(off.reservedFleetIds, ['2远征船']);
  assert.deepEqual(off.actions.map(a => [a.buildingId, a.cityId]), [['2远征船', 2]]);
  s.cityWar.defenceEnabled = true;
  const sendWatch = f.client.sendWatch;
  f.client.sendWatch = (name, body, options) => {
    s.cityWar.fleetRoles[body.buildingId[0]] = 'inherit';
    return sendWatch(name, body, options);
  };
  await warRun(f, s);
  assert.deepEqual(f.client.writes, []);
});
await check('防守开战接管只关闭指定防守队，关闭待确认时其它舰队继续', async () => {
  const { f,s }=defenceFixture(), usage=ledger();
  f.leaveNativeOn=true;
  f.state.war.declarations.push({attackGuildIdx:7,defenceGuildIdx:8,cityId:2});
  Object.assign(s.cityWar,{enabled:true,defenceTakeover:true,fleetIds:['1远征船','2远征船'],
    fleetRoles:{'1远征船':'defence','2远征船':'attack'}});
  f.state.fleets[0].autoFight.todayTimes=0;
  const plan=await warPlan(f,validateSettings(s),usage);
  assert.deepEqual(plan.nativeOff,[{buildingId:'1远征船',cityId:3}]);
  assert.equal(f.client.writes.length,0,'预览没有实际关闭原生委任');
  const first=await warRun(f,s,usage);
  assert.deepEqual(f.client.writes.map(({name,body})=>[name,body.buildingIds??body.buildingId]),[
    ['SetFleetAutoFightRequest',['1远征船']],['MoveFleetsToCityRequest',['2远征船']]]);
  assert.match(first.notes.join(' '),/等待确认本队状态/);
  await warRun(f,s,usage);
  assert.equal(f.client.writes.filter(row=>row.name==='SetFleetAutoFightRequest').length,1);
  f.state.fleets[0].autoFight.isOn=false;
  assert.equal((await warRun(f,s,usage)).results[0]?.status,'confirmed');
  assert.deepEqual(f.client.writes.at(-1).body,{buildingId:['1远征船'],cityId:3});
});
await check('防守派遣回读确认，易主、撤战、发送前推送均取消', async () => {
  const { f, s } = defenceFixture(), u = ledger();
  assert.equal((await warRun(f,s,u)).results[0]?.status,'confirmed');
  await warRun(f,s,u);
  assert.equal(f.client.writes.length,1);
  assert.equal(u.snapshot().counters.cityWarDispatches,1);
  assert.equal(u.snapshot().counters.cityWarPetrol,0);
  for (const change of [g => {g.state.cities.find(row=>row.id===3).guildIdx=8;}, g => {g.state.war.declarations=[];}]) {
    const { f: g, s: prefs } = defenceFixture(); let reads = 0;
    g.beforeRead = name => { if (name==='WarDeclarationRequest' && ++reads===2) change(g); };
    await warRun(g,prefs);
    assert.equal(g.client.writes.length,0);
  }
  const { f: g, s: prefs } = defenceFixture(), use = ledger();
  const send = g.client.sendWatch;
  g.client.sendWatch = (...args) => {g.client.emit('message',{name:'SCRemoveDeclaration',body:{all:true}}); return send(...args);};
  await warRun(g,prefs,use);
  assert.equal(g.client.writes.length,0);
  assert.equal(use.snapshot().uncertain,0);
});
await check('联盟集结目标优先，指定城市不能越过场景或宣战范围', async () => {
  const f = warForgeFixture(), s = warForgeSettings();
  s.cityWar.targetPriority = 'original';
  f.state.war.declarations.push({ attackGuildIdx: 7, defenceGuildIdx: 8, cityId: 3 });
  assert((await warPlan(f, s)).actions.every(row => row.cityId === 2));
  s.cityWar.targetMode = 'selected'; s.cityWar.cityRefs = ['1:3'];
  assert((await warPlan(f, s)).actions.every(row => row.cityId === 3));
  s.cityWar.cityRefs = ['2:2']; assert.equal((await warPlan(f, s)).actions.length, 0);
});
await check('不抢占行军战斗维修排队巨轮驻外矿场或其他角色舰队', async () => {
  const changes = [f=>{f.state.fleets[0].state=2;}, f=>{f.state.fleets[0].state=3;}, f=>{f.state.fleets[0].state=4;}, f=>{f.state.fleets[0].state=5;},
    f=>{f.state.fleets[0].treasureLootUid=71;}, f=>{f.state.fleets[0].curGridIdx=20;}, f=>{f.state.fleets[0].chipWar={rewardTs:10};},
    f=>{f.state.fleets[0].owner.playerId='9007199254741999';}, f=>{f.state.buildings[0].fleet.formation.heroPositions=[];}];
  for (const change of changes) { const f=warForgeFixture(),s=warForgeSettings();s.cityWar.fleetIds=['1远征船'];change(f);await warRun(f,s);assert.equal(f.client.writes.length,0); }
});
await check('完整维修报价、汽油保留、单次与每日预算均生效', async () => {
  const f=warForgeFixture(),s=warForgeSettings();s.cityWar.fleetIds=['1远征船'];f.state.fleets[0].durability=1000;
  const plan=await warPlan(f,s);assert.equal(plan.actions[0].request,'RepairFleetRequest');assert.equal(plan.actions[0].cost,2000);
  s.cityWar.maxRepairCost=1999;assert.equal((await warPlan(f,s)).actions.length,0);
  s.cityWar.maxRepairCost=3000;s.cityWar.dailyPetrolLimit=1999;assert.equal((await warPlan(f,s)).actions.length,0);
  s.cityWar.dailyPetrolLimit=5000;s.cityWar.petrolReserve=49000;assert.equal((await warPlan(f,s)).actions.length,0);
  s.cityWar.petrolReserve=0;s.cityWar.autoRepair=false;assert.equal((await warPlan(f,s)).actions.length,0);
});
await check('城战派遣确认、防重复与返航后继续接续', async () => {
  const f=warForgeFixture(),s=warForgeSettings(),u=ledger();s.cityWar.fleetIds=['1远征船'];
  assert.equal((await warRun(f,s,u)).results[0].status,'confirmed');
  await warRun(f,s,u);assert.equal(f.client.writes.length,1);
  f.returnFleet('1远征船');await warRun(f,s,u);assert.equal(f.client.writes.length,2);assert.equal(u.snapshot().counters.cityWarDispatches,2);
  assert(f.client.writes.every(row=>row.name==='MoveFleetsToCityRequest'));
});
await check('维修确认后等待完成，完成后出战且不篡改委任开关', async () => {
  const f=warForgeFixture(),s=warForgeSettings(),u=ledger();s.cityWar.fleetIds=['1远征船'];f.state.fleets[0].durability=900;
  assert.equal((await warRun(f,s,u)).results[0].status,'confirmed');await warRun(f,s,u);assert.equal(f.client.writes.length,1);
  f.finishRepair('1远征船');await warRun(f,s,u);assert.deepEqual(f.client.writes.map(row=>row.name),['RepairFleetRequest','MoveFleetsToCityRequest']);
  assert.equal(f.state.fleets[0].autoFight.isOn,true);
});
await check('城战未知结果跨重建与换日保留预算和舰队锁定', async () => {
  let now=Date.UTC(2026,10,3,15,59,59);const file=path.join(directory,'war-midnight.json');
  const f=warForgeFixture(),s=warForgeSettings();s.cityWar.fleetIds=['1远征船'];f.unknown=true;
  let u=createUsageLedger('a',{file,now:()=>now});await warRun(f,s,u);assert.equal(u.snapshot().uncertain,1);
  now+=3000;u=createUsageLedger('a',{file,now:()=>now});await warRun(f,s,u);
  assert.equal(f.client.writes.length,1);assert.equal(u.pendingCounters().cityWarPetrol,40);
  assert.equal(u.snapshot().counters.cityWarDispatches??0,0);
  f.state.fleets[0].state=2;f.state.fleets[0].targetCityId=2;
  await warRun(f,s,u);assert.equal(u.snapshot().uncertain,1);
  const sentAt=Object.values(u.keyRecords()).find(record=>record.details?.kind==='cityDispatch').details.sentAt;
  Object.assign(f.state.fleets[0],{moveStartTs:sentAt,moveEndTs:sentAt+30});
  await warRun(f,s,u);assert.equal(u.snapshot().uncertain,0);
});
await check('城战明确拒绝释放预约，暂停或目标变化时不发送', async () => {
  const f=warForgeFixture(),s=warForgeSettings(),u=ledger();s.cityWar.fleetIds=['1远征船'];f.reject=true;
  assert.equal((await warRun(f,s,u)).results[0].status,'rejected');assert.equal(u.pendingCounters().cityWarPetrol??0,0);
  await warRun(f,s,u);assert.equal(f.client.writes.length,1,'明确拒绝后不立即重复打同一目标');
  const g=warForgeFixture();await warRun(g,s,ledger(),{enabled:()=>false});assert.equal(g.calls.length,0);
  let reads=0;g.beforeRead=name=>{if(name==='WarDeclarationRequest'&&++reads===2)g.state.war.declarations=[];};
  await warRun(g,s);assert.equal(g.client.writes.length,0);
});
await check('战期结束后未确认城战记录随归队释放，巨轮不再被阻断', async () => {
  let ledgerTime=Date.UTC(2026,10,25,4);
  const f=warForgeFixture(),s=warForgeSettings(),u=ledger({now:()=>ledgerTime});
  s.cityWar.fleetIds=['1远征船'];f.unknown=true;
  f.state.war.endTime=Math.floor(Date.now()/1000)+5;
  await warRun(f,s,u);assert.equal(u.snapshot().uncertain,1,'战期内未知结果保持锁定');
  const original = Object.values(u.keyRecords())[0];
  f.client.serverClockOffsetMs=125000;
  ledgerTime+=125000;
  Object.assign(s.treasure,{enabled:true,autoJoin:true,fleetIds:['1远征船','2远征船'],petrolReserve:0});
  f.state.fleets[0].targetCityId=2;
  await warRun(f,s,u);
  assert.equal(u.snapshot().uncertain,1,'仍有目标城的舰队不可解除占用');
  f.state.fleets[0].targetCityId=0;
  await warRun(f,s,u);
  assert.equal(u.snapshot().uncertain,1,'首次完整归队快照只登记观察');
  f.client.serverClockOffsetMs+=2000;
  ledgerTime+=2000;
  await warRun(f,s,u);
  const snap=await readTreasureLoot(f.client,f.protocol,f.config,f.player);
  const plan=planTreasureLoot(snap,f.config,s,{keys:u.keyRecords(),pendingFuel:u.pendingCounters().cityWarPetrol??0});
  assert.equal(plan.actions.length,2,'归队舰队解除城战占用后两支均可派巨轮');
  assert.ok(!plan.notes.some(n=>n.includes('城战任务结果待确认')),'不再出现城战待确认阻断');
  assert.equal(u.pendingCounters().cityWarPetrol,undefined);
  assert.equal(u.snapshot().counters.cityWarPetrol,40,'原日汽油预留保持用量，未确认或退款');
  assert.equal(u.confirmedCounters().cityWarPetrol,undefined);
  const history=u.keyRecords()['city-war-history:'+original.id];
  assert.equal(history.expired,true);
  assert.equal(history.confirmed,false);
  assert.equal(history.details.outcome,'unknown');
  assert.equal(f.client.writes.length,1);
});
await check('城战与巨轮共用舰队锁定及未知汽油预算', async () => {
  const f=warForgeFixture(),s=warForgeSettings(),u=ledger();s.cityWar.fleetIds=['1远征船'];f.unknown=true;await warRun(f,s,u);
  Object.assign(s.treasure,{enabled:true,autoJoin:true,fleetIds:['1远征船','2远征船'],petrolReserve:0});
  const snap=await readTreasureLoot(f.client,f.protocol,f.config,f.player);
  const plan=planTreasureLoot(snap,f.config,s,{keys:u.keyRecords(),pendingFuel:u.pendingCounters().cityWarPetrol});
  assert.equal(plan.actions.length,1);assert.equal(plan.actions[0].body.fleetBuildingIds[0],'2远征船');
  const war=await warPlan(f,s,u);assert(war.reservedFleetIds.includes('1远征船'));
});
await check('巨轮未知结果反向阻止同队城战出征与维修，包括发送前新出现的锁', async () => {
  for (const durability of [2000, 900]) {
    const f=warForgeFixture(),s=warForgeSettings(),u=ledger();s.cityWar.fleetIds=['1远征船'];f.state.fleets[0].durability=durability;
    u.reserve({treasureDispatches:1,treasurePetrol:500},{},{},{uniqueKey:'treasure:1001001:71:1'});
    const plan=await warPlan(f,s,u);assert.equal(plan.actions.length,0);assert.match(plan.fleets[0].reason,/巨轮派遣结果待确认/);
    await warRun(f,s,u);assert.equal(f.client.writes.length,0);
  }
  const f=warForgeFixture(),s=warForgeSettings(),u=ledger();s.cityWar.fleetIds=['1远征船'];let reads=0;
  f.beforeRead=name=>{if(name==='MyFleetsRequest'&&++reads===2)u.reserve({treasurePetrol:500},{},{},{uniqueKey:'treasure:1001001:71:1'});};
  await warRun(f,s,u);assert.equal(f.client.writes.length,0);
});
await check('读取期间城战结束或VIP额度增加时，不沿用旧窗口和旧额度出征', async () => {
  for(const change of ['time','vip']){
    const f=warForgeFixture(),s=warForgeSettings();s.cityWar.fleetIds=['1远征船'];let reads=0;
    f.beforeRead=name=>{if(name==='MyFleetsRequest'&&++reads===2){if(change==='time')f.client.serverClockOffsetMs=7200000;else f.player.vip.vipLevel=4;}};
    await warRun(f,s);assert.equal(f.client.writes.length,0,change);
  }
});
await check('装备厂手动报价复用预算与批次锁，设置关闭时可单次制作',async()=>{
  const f=warForgeFixture(),s=warForgeSettings(),u=ledger(),buildingId='1装备厂';
  s.forge.enabled=false;
  const read=()=>readEquipmentForge(f.client,f.protocol,f.config,f.player);
  const {choices}=manualForgeOptions(await read(),f.config,s,u,buildingId);
  const choice=choices.find(row=>row.id==='1001');
  assert(choice);
  assert.equal(choice.step.recipeType,'武器');
  assert.equal(choice.step.recipeQuality,'BLUE');
  assert.equal(f.client.writes.length,0);
  f.state.materials['蓝武器材料']=1;
  assert.equal((await executeManualForge(f.client,f.protocol,f.config,f.player,s,u,buildingId,choice,()=>true)).results.length,0);
  f.state.materials['蓝武器材料']=400;
  const started=await executeManualForge(f.client,f.protocol,f.config,f.player,s,u,buildingId,choice,()=>true);
  assert.equal(started.results[0].status,'confirmed');
  f.finishForge();
  const claim=manualForgeOptions(await read(),f.config,s,u,buildingId).choices[0];
  assert.equal(claim.id,'claim');
  const collected=await executeManualForge(f.client,f.protocol,f.config,f.player,s,u,buildingId,claim,()=>true);
  assert.equal(collected.results[0].status,'confirmed');
  assert.deepEqual(f.client.writes.map(row=>row.name),['MakeEquipRequest','PickMadeEquipRequest']);
  assert.equal(s.forge.enabled,false);
});
await check('手动万能补足复核现场材料比例，报价期间库存增加也需重新查看',async()=>{
  const f=warForgeFixture(),settings=warForgeSettings(),usage=ledger(),buildingId='1装备厂';
  f.state.materials['蓝武器材料']=30;
  const state=await forgeRead(f);
  const result=manualForgeOptions(state,f.config,settings,usage,buildingId);
  assert.equal(result.autoUniversal,false);
  assert.deepEqual(result.recipes[0].material,{id:'蓝武器材料',need:40,count:30,usable:30});
  assert.deepEqual(result.recipes[0].universal,{id:'蓝装材料自选包',count:100,usable:10});
  const [choice]=result.choices;
  assert.equal(choice.step.body.universal,true);
  let reads=0;
  f.beforeRead=name=>{if(name==='OnWaterRequest'&&++reads===2)f.state.materials['蓝武器材料']=35;};
  const attempt=await executeManualForge(f.client,f.protocol,f.config,f.player,settings,usage,buildingId,choice,()=>true);
  assert.equal(attempt.results.length,0);
  assert.equal(f.client.writes.length,0);
  assert.equal(settings.forge.universal,false);
});
await check('手动锻造材料进度覆盖部分补足和保留量，不能改变下单资格',async()=>{
  const f=warForgeFixture(), settings=warForgeSettings(), usage=ledger(), buildingId='1装备厂';
  const read=async()=>manualForgeOptions(await forgeRead(f),f.config,settings,usage,buildingId);
  f.state.materials['蓝武器材料']=30;
  f.state.materials['蓝装材料自选包']=7;
  const incomplete=await read();
  const recipe=incomplete.recipes.find(row=>row.id==='1001');
  assert.deepEqual([recipe.material.usable,recipe.universal.usable],[30,7]);
  assert.equal(incomplete.choices.some(row=>row.id===recipe.id),false);
  settings.forge.universalReserve=2;
  const reserved=(await read()).recipes.find(row=>row.id===recipe.id);
  assert.deepEqual([reserved.universal.count,reserved.universal.usable],[7,5]);
  settings.forge.materialReserve=5;
  const dedicatedReserve=(await read()).recipes.find(row=>row.id===recipe.id);
  assert.deepEqual([dedicatedReserve.material.usable,dedicatedReserve.universal.usable],[25,0]);
  assert.equal(f.client.writes.length,0);
});
await check('手动锻造金币进度独立显示余额、未确认占用、保留量及预算限制', async () => {
  const f=warForgeFixture(), settings=warForgeSettings(), usage=ledger(), buildingId='1装备厂';
  const status=async()=>manualForgeOptions(await forgeRead(f),f.config,settings,usage,buildingId)
    .recipes.find(row=>row.id==='1001');
  f.state.materials['蓝武器材料']=30;
  f.state.materials['蓝装材料自选包']=0;
  f.state.gold=1900;
  const short=await status();
  assert.equal(short.gold,2000);
  assert.match(short.reason,/材料不足/);
  assert.deepEqual(short.goldStatus,{balance:1900,usable:1900,reason:'金币余额不足'});

  f.state.gold=3000;
  settings.forge.goldReserve=1200;
  assert.deepEqual((await status()).goldStatus,{balance:3000,usable:1800,reason:'扣除保留量后金币不足'});
  settings.forge.goldReserve=0;
  const spent=usage.reserve({forgeGold:1000});
  usage.confirm(spent);
  settings.forge.dailyGoldLimit=2500;
  assert.deepEqual((await status()).goldStatus,{balance:3000,usable:1500,reason:'今日锻造金币预算不足'});
  settings.forge.dailyGoldLimit=100000;
  const pending=usage.reserve({forgeGold:1500},{},{},{
    uniqueKey:'forge:1001001:2',details:{costs:[{id:'GOLD',num:1500}]},
  });
  assert.deepEqual((await status()).goldStatus,{balance:3000,usable:1500,reason:'扣除未确认锻造占用后金币不足'});
  usage.cancel(pending);
  assert.deepEqual((await status()).goldStatus,{balance:3000,usable:3000,reason:''});
  usage.reserve({forgeGold:1500},{},{},{uniqueKey:'forge:1001001:2'});
  assert.deepEqual((await status()).goldStatus,{balance:3000,usable:null,reason:'金币可用量待核对'});
  assert.equal(f.client.writes.length,0);
});
await check('锻造真实协议材料金币与配方赛季校验', async () => {
  const f=warForgeFixture(),s=warForgeSettings();let plan=await forgePlan(f,s);
  assert.equal(plan.actions.length,1);assert.deepEqual(plan.actions[0].costs,[{id:'GOLD',num:2000},{id:'蓝武器材料',num:40}]);
  s.forge.recipeIds=['1002'];assert.equal((await forgePlan(f,s)).actions.length,0);
  s.forge.recipeIds=['1001'];f.state.gold=1999;assert.equal((await forgePlan(f,s)).actions.length,0);
  f.state.gold=100000;s.forge.materialReserve=370;assert.equal((await forgePlan(f,s)).actions.length,0);
});
await check('万能材料仅补不足，不能绕过普通材料保留量', async () => {
  const f=warForgeFixture(),s=warForgeSettings();f.state.materials.蓝武器材料=30;
  assert.equal((await forgePlan(f,s)).actions.length,0);s.forge.universal=true;
  const plan=await forgePlan(f,s);assert(plan.actions[0].body.universal);assert.deepEqual(plan.actions[0].costs.at(-1),{id:'蓝装材料自选包',num:10});
  s.forge.materialReserve=1;assert.equal((await forgePlan(f,s)).actions.length,0);
  s.forge.materialReserve=0;s.forge.universalReserve=95;assert.equal((await forgePlan(f,s)).actions.length,0);
});
await check('锻造开始确认，制作中不重复，入库后才继续下一件', async () => {
  const f=warForgeFixture(),s=warForgeSettings(),u=ledger();
  assert.equal((await forgeRun(f,s,u)).results.at(-1).status,'confirmed');await forgeRun(f,s,u);assert.equal(f.client.writes.length,1);
  f.finishForge();assert.equal(f.state.equipment.length,1,'时间推进本身不能生成仓库装备');
  const next=await forgeRun(f,s,u);assert(next.results.some(row=>row.step.kind==='forgeClaim'&&row.status==='confirmed'));
  assert.deepEqual(f.client.writes.map(row=>row.name),['MakeEquipRequest','PickMadeEquipRequest','MakeEquipRequest']);
  assert.equal(f.state.equipment.length,2);
  assert.equal(u.snapshot().counters.forgeStarts,2);assert.equal(u.snapshot().counters.forgeGold,4000);
});
await check('锻造次数预算、金币预算、原生自动和工厂占用均约束', async () => {
  const f=warForgeFixture(),s=warForgeSettings(),u=ledger();s.forge.dailyLimit=1;
  await forgeRun(f,s,u);f.finishForge();await forgeRun(f,s,u);
  assert.deepEqual(f.client.writes.map(row=>row.name),['MakeEquipRequest','PickMadeEquipRequest'],'每日下单上限不阻断已完成装备领取');
  const g=warForgeFixture();s.forge.dailyLimit=5;s.forge.dailyGoldLimit=1999;assert.equal((await forgePlan(g,s)).actions.length,0);
  s.forge.dailyGoldLimit=100000;g.state.factory.auto=true;assert.equal((await forgePlan(g,s)).actions.length,0);
  g.state.factory.auto=false;g.state.factory.level=0;assert.equal((await forgePlan(g,s)).actions.length,0);
});
await check('锻造未知结果跨重建不重发，明确拒绝释放预算', async () => {
  const file=path.join(directory,'forge-unknown.json');const f=warForgeFixture(),s=warForgeSettings();f.unknown=true;
  await forgeRun(f,s,createUsageLedger('a',{file}));await forgeRun(f,s,createUsageLedger('a',{file}));
  assert.equal(f.client.writes.length,1);assert.equal(createUsageLedger('a',{file}).pendingCounters().forgeGold,2000);
  const g=warForgeFixture(),u=ledger();g.reject=true;await forgeRun(g,s,u);assert.equal(u.pendingCounters().forgeGold??0,0);assert.equal(u.snapshot().counters.forgeStarts??0,0);
});
await check('暂停或设置变更发生在锻造复核中时不发送', async () => {
  const f=warForgeFixture(),s=warForgeSettings();let read=0;
  f.beforeRead=name=>{if(name==='OnWaterRequest'&&++read===2)s.forge.enabled=false;};
  await forgeRun(f,s);assert.equal(f.client.writes.length,0);
  const g=warForgeFixture();s.forge.enabled=true;await forgeRun(g,s,ledger(),{enabled:()=>false});assert.equal(g.calls.length,0);
});
await check('真实协议超大或负库存拒绝锻造，不把Long转为不精确数量', async () => {
  for (const amount of ['9007199254740993','-1']) {const f=warForgeFixture(),s=warForgeSettings();f.state.materials.蓝武器材料=amount;assert.equal((await forgePlan(f,s)).actions.length,0);await forgeRun(f,s);assert.equal(f.client.writes.length,0);}
});
await check('同账号并发运行合并为一轮，不重复出战或下单', async () => {
  const f=warForgeFixture(),s=warForgeSettings(),u=ledger();s.cityWar.fleetIds=['1远征船'];
  await Promise.all([warRun(f,s,u),warRun(f,s,u)]);assert.equal(f.client.writes.length,1);
  await Promise.all([forgeRun(f,s,u),forgeRun(f,s,u)]);assert.equal(f.client.writes.filter(row=>row.name==='MakeEquipRequest').length,1);
});
await check('开始时未揭示随机产出仍可确认任务，旧同款装备不冒充新产出', async () => {
  const f=warForgeFixture(),s=warForgeSettings(),u=ledger();
  f.state.equipment[0].equipId='测试武器';f.state.equipment[0].star=2;
  const send=f.client.sendWatch;f.client.sendWatch=async(name,body)=>{await send(name,body);if(name==='MakeEquipRequest')f.state.factory.equipMaking.equipId='';};
  assert.equal((await forgeRun(f,s,u)).results.at(-1).status,'confirmed');
  f.finishForge();f.claimStale=true;
  await forgeRun(f,s,u);assert.equal(f.client.writes.length,2,'只发领取，不用旧同款UID冒充产出后下单');
  assert.equal(u.snapshot().uncertain,1);
  f.deliverForge();await forgeRun(f,s,u);
  assert.deepEqual(f.client.writes.map(row=>row.name),['MakeEquipRequest','PickMadeEquipRequest','MakeEquipRequest']);
});
await check('类型和星级独立入账，后续回读同一批次可以补齐字段', async () => {
  for (const known of [{ equipId: '测试武器' }, { star: 0 }]) {
    const f = warForgeFixture(), s = warForgeSettings(), u = ledger();
    const send = f.client.sendWatch;
    f.client.sendWatch = async (name, body) => {
      await send(name, body);
      const batch = f.state.factory.equipMaking;
      delete batch.equipId;
      delete batch.star;
      Object.assign(batch, known);
    };
    await forgeRun(f, s, u);
    const key = 'forge:1001001:1', before = u.keyRecords()[key];
    assert.equal(before.confirmed, true);
    assert.equal(before.details.equipId, known.equipId);
    assert.equal(before.details.star, known.star);
    Object.assign(f.state.factory.equipMaking, { equipId: '测试武器', star: 0 });
    await forgeRun(f, s, u);
    const { id, details } = u.keyRecords()[key];
    assert.equal(id, before.id);
    assert.equal(details.equipId, '测试武器');
    assert.equal(details.star, 0);
    assert.equal(f.client.writes.length, 1);
  }
});
await check('缺少产物字段时，只接受配方范围内的唯一新装备', async () => {
  const cases = [
    { equipment: ['活动赠送装备'], starts: 1 },
    { equipment: ['测试武器', '测试武器2'], starts: 1 },
    { equipment: ['测试武器'], starts: 1, noLibrary: true },
    { equipment: ['活动赠送装备', '测试武器'], starts: 2 },
  ];
  for (const { equipment, starts, noLibrary } of cases) {
    const f = warForgeFixture(), s = warForgeSettings(), u = ledger();
    if (noLibrary) delete f.config.tables.EquipMakeLibCfg;
    const send = f.client.sendWatch;
    f.client.sendWatch = async (name, body) => {
      await send(name, body);
      delete f.state.factory.equipMaking.equipId;
      delete f.state.factory.equipMaking.star;
    };
    await forgeRun(f, s, u);
    const key = 'forge:1001001:1', started = u.keyRecords()[key];
    f.finishForge();
    f.state.factory.equipMaking = null;
    equipment.forEach((equipId, i) => f.state.equipment.push({ uid: String(9007199254743200n + BigInt(i)), equipId, star: 2, level: 0 }));
    const plan = await forgePlan(f, s, u);
    assert.equal(plan.factories[0].recoveryRecordId, starts === 1 ? started.id : undefined);
    await forgeRun(f, s, u);
    assert.equal(f.client.writes.filter(row => row.name === 'MakeEquipRequest').length, starts);
    assert.equal(u.keyRecords()[key].id === started.id, starts === 1);
    assert.equal(u.snapshot().counters.forgeStarts, starts);
  }
});
await check('唯一新装备同时符合两座空闲工厂时保留两个批次', async () => {
  const f = warForgeFixture(), s = warForgeSettings(), u = ledger();
  await forgeRun(f, s, u);
  const firstKey = 'forge:1001001:1', secondKey = 'forge:1001001:2';
  const first = u.keyRecords()[firstKey];
  const buildingId = '2装备厂';
  f.config.tables.BuildingUnlockCfg.data.push({ buildingId, buildingType: '装备厂', playerLevel: 17 });
  f.state.buildings.push({ buildingId, level: 1, auto: false });
  u.confirm(u.reserve({}, {}, {}, { uniqueKey: secondKey, details: { ...first.details, buildingId } }));
  f.finishForge();
  f.state.factory.equipMaking = null;
  f.state.equipment.push({ uid: '9007199254743204', equipId: '测试武器', star: 2, level: 0 });
  await forgeRun(f, s, u);
  assert.equal(u.keyRecords()[firstKey].id, first.id);
  assert(u.hasKey(secondKey));
  assert.equal(f.client.writes.length, 1);
});
await check('领取回执精确匹配产物类型并保留已知星级，未入库前保留记录', async () => {
  const f = warForgeFixture(), s = warForgeSettings(), u = ledger();
  delete f.config.tables.EquipMakeLibCfg;
  await forgeRun(f, s, u);
  f.finishForge();
  f.claimStale = true;
  const key = 'forgeClaim:1001001:1';
  await forgeRun(f, s, u);
  const saved = u.keyRecords()[key];
  assert.equal(saved.confirmed, false);
  assert.equal(saved.details.receiptEquipId, '测试武器');
  assert.equal(saved.details.star, 2);
  f.state.factory.equipMaking = null;
  f.state.equipment.push({ uid: '9007199254743206', equipId: '测试武器', star: 1, level: 0 });
  await forgeRun(f, s, u);
  assert.equal(u.keyRecords()[key].id, saved.id);
  assert.equal(f.client.writes.length, 2);
  f.state.equipment.push({ uid: '9007199254743207', equipId: '测试武器', star: 2, level: 0 });
  await forgeRun(f, s, u);
  assert.equal(u.hasKey(key), false);
  assert.deepEqual(f.client.writes.map(row => row.name), ['MakeEquipRequest', 'PickMadeEquipRequest', 'MakeEquipRequest']);
});
await check('领取前已有完成批次也可收取，金币预算不足仍不阻断免费领取', async () => {
  const f=warForgeFixture(),s=warForgeSettings(),u=ledger();s.forge.dailyGoldLimit=1;
  f.state.factory.equipMaking={makeId:1001,finishTime:Math.floor(Date.now()/1000)-5,equipId:'测试武器',star:2};
  const result=await forgeRun(f,s,u);
  assert.equal(result.results[0].status,'confirmed');assert.deepEqual(f.client.writes.map(row=>row.name),['PickMadeEquipRequest']);
  assert.equal(u.snapshot().counters.forgeStarts??0,0);assert.equal(u.snapshot().counters.forgeGold??0,0);
});
await check('领取未知跨午夜和重建不重发，后续新UID确认后才继续下单', async () => {
  let now=Date.UTC(2026,10,3,15,59,59);const file=path.join(directory,'forge-claim-midnight.json');
  const f=warForgeFixture(),s=warForgeSettings();let u=createUsageLedger('a',{file,now:()=>now});
  await forgeRun(f,s,u);f.finishForge();f.claimStale=true;await forgeRun(f,s,u);assert.equal(u.snapshot().uncertain,1);
  now+=3000;u=createUsageLedger('a',{file,now:()=>now});await forgeRun(f,s,u);assert.equal(f.client.writes.filter(row=>row.name==='PickMadeEquipRequest').length,1);
  f.deliverForge();await forgeRun(f,s,u);assert.equal(u.snapshot().uncertain,0);assert.equal(f.client.writes.filter(row=>row.name==='MakeEquipRequest').length,2);
  assert.equal(u.snapshot().counters.forgeStarts,1,'前一天已确认的下单不重计到新一天');
});
await check('领取空回包需真实入库证据，明确拒绝不撤销已花的锻造预算', async () => {
  const f=warForgeFixture(),s=warForgeSettings(),u=ledger();await forgeRun(f,s,u);f.finishForge();f.omitClaimReply=true;
  assert((await forgeRun(f,s,u)).results.some(row=>row.step.kind==='forgeClaim'&&row.status==='confirmed'));
  const g=warForgeFixture(),v=ledger();await forgeRun(g,s,v);g.finishForge();g.reject=true;
  assert.equal((await forgeRun(g,s,v)).results[0].status,'rejected');assert.equal(v.snapshot().counters.forgeStarts,1);assert.equal(v.snapshot().counters.forgeGold,2000);
  assert.equal(v.snapshot().uncertain,0);await forgeRun(g,s,v);assert.equal(g.client.writes.filter(row=>row.name==='PickMadeEquipRequest').length,1);
});
await check('领取复核期间暂停阻止领取，并发检查只领取一次', async () => {
  const f=warForgeFixture(),s=warForgeSettings(),u=ledger();await forgeRun(f,s,u);f.finishForge();let reads=0,active=true;
  f.beforeRead=name=>{if(name==='OnWaterRequest'&&++reads===2)active=false;};
  await forgeRun(f,s,u,{enabled:()=>active});assert.equal(f.client.writes.length,1);
  f.beforeRead=null;await Promise.all([forgeRun(f,s,u),forgeRun(f,s,u)]);
  assert.equal(f.client.writes.filter(row=>row.name==='PickMadeEquipRequest').length,1);
});
await check('未知锻造跨午夜保留金币及材料预算，不因日额度重置而重发', async () => {
  let now=Date.UTC(2026,10,3,15,59,59);const file=path.join(directory,'forge-midnight.json');
  const f=warForgeFixture(),s=warForgeSettings();f.unknown=true;
  await forgeRun(f,s,createUsageLedger('a',{file,now:()=>now}));now+=3000;
  const u=createUsageLedger('a',{file,now:()=>now});await forgeRun(f,s,u);
  assert.equal(f.client.writes.length,1);assert.equal(u.pendingCounters().forgeGold,2000);assert.equal(u.snapshot().counters.forgeStarts??0,0);
});
await check('轮间15秒检查在原生额度耗尽后接续，暂停立即阻止后续动作', async () => {
  const original=Date.now;let clock=original();Date.now=()=>clock;
  try {
    const f=warForgeFixture(),s=warForgeSettings(),u=ledger(),stop={aborted:false};s.forge.enabled=false;s.cityWar.fleetIds=['1远征船'];
    f.state.fleets[0].autoFight.todayTimes=3;
    const start=clock;
    await runLoop(f.client,f.protocol,{config:f.config,player:f.player,rounds:2,allowMutate:true,getSettings:()=>s,usageLedger:u,isEnabled:()=>false,stop,
      sleep:async ms=>{clock+=ms;if(clock-start>=15000)f.state.fleets[0].autoFight.todayTimes=4;},
      onStep:entry=>{if(entry.step?.kind==='cityDispatch')stop.aborted=true;}});
    assert.equal(clock-start,15000);assert.equal(f.client.writes.length,1);assert.equal(f.client.writes[0].name,'MoveFleetsToCityRequest');
  } finally {Date.now=original;}
});
await check('独立于基地开关的完整挂机链路，城战优先保护巨轮舰队', async () => {
  const f=warForgeFixture(),s=warForgeSettings(),u=ledger();
  Object.assign(s.treasure,{enabled:true,autoJoin:true,fleetIds:['1远征船','2远征船']});
  await runLoop(f.client,f.protocol,{config:f.config,player:f.player,rounds:1,allowMutate:true,getSettings:()=>s,usageLedger:u,isEnabled:()=>false});
  assert(f.client.writes.some(row=>row.name==='MakeEquipRequest'));
  assert(f.client.writes.some(row=>row.name==='MoveFleetsToCityRequest'));
  assert(!f.client.writes.some(row=>row.name==='TreasureLootSendFleetsRequest'));
});
await check('城战窗口内无有效目标不阻断巨轮，跨入有效窗口时发送前仍保留', async () => {
  const f=warForgeFixture(),s=warForgeSettings();s.forge.enabled=false;s.cityWar.fleetIds=['1远征船'];f.state.war.declarations=[];
  Object.assign(s.treasure,{enabled:true,autoJoin:true,fleetIds:['1远征船']});
  await runLoop(f.client,f.protocol,{config:f.config,player:f.player,rounds:1,allowMutate:true,getSettings:()=>s,usageLedger:ledger(),isEnabled:()=>false});
  assert(f.client.writes.some(row=>row.name==='TreasureLootSendFleetsRequest'));
  const g=warForgeFixture();g.state.war.startTime=Math.floor(Date.now()/1000)+5;let mapReads=0;
  g.beforeRead=name=>{if(name==='WorldInfoRequest'&&++mapReads===2)g.client.serverClockOffsetMs=10000;};
  await runLoop(g.client,g.protocol,{config:g.config,player:g.player,rounds:1,allowMutate:true,getSettings:()=>s,usageLedger:ledger(),isEnabled:()=>false});
  assert.equal(g.client.writes.filter(row=>row.name==='TreasureLootSendFleetsRequest').length,0,
    '读取期间跨入有效城战窗口仍不能把保留舰队派往巨轮');
});

fs.writeFileSync(path.join(directory,'accounts.json'),JSON.stringify({version:1,activeId:'a',accounts:['a','b'].map(id=>({id,label:'城战锻造模拟'+id,url:'ws://127.0.0.1:1',login:{},automation:{enabled:false,paused:true}}))}));
await bindConsoleFixtureGuests();
const { createConsole } = await import('../src/server.mjs');const app=createConsole({port:0});await app.listen();
const base='http://127.0.0.1:'+app.server.address().port;
const api=async(route,account='a',body)=>{const response=await fetch(base+'/api/'+route+'?account='+account,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined});return{status:response.status,data:await response.json()};};
try {
  await check('手动锻造接口按装备类型列库存，万能补足必须明确勾选且不改挂机设置',async()=>{
    const account='b', before=await api('settings',account), session=app.sessions.get(account), f=warForgeFixture();
    Object.assign(session,{client:f.client,player:f.player,paused:false});
    f.state.materials['蓝武器材料']=30;
    const route='equipment/forge/manual';
    const response=await fetch(base+'/api/'+route+'?account='+account+'&buildingId='+encodeURIComponent('1装备厂'));
    const quote=await response.json();
    assert.equal(response.status,200,JSON.stringify(quote));
    assert.equal(quote.autoUniversal,false);
    assert.deepEqual(quote.recipes.filter(row=>row.type==='武器').map(row=>[row.quality,row.material.count,row.universal.count]),
      [['BLUE',30,100],['PURPLE',400,0],['ORANGE',0,0]]);
    const firstGrade=quote.recipes.find(row=>row.id==='1001');
    assert.deepEqual([firstGrade.material.usable,firstGrade.universal.usable],[30,10]);
    assert.deepEqual(firstGrade.goldStatus,{balance:100000,usable:100000,reason:''});
    const selection='1001', payload={confirm:true,token:quote.token,selection};
    assert.equal(quote.choices.find(row=>row.id===selection).universal,true);
    const refused=await api(route,account,payload);
    assert.equal(refused.status,400);
    assert.match(JSON.stringify(refused.data),/允许万能材料补足/);
    assert.equal(f.client.writes.length,0);
    const execution=await api(route,account,{...payload,allowUniversal:true});
    assert.equal(execution.status,200,JSON.stringify(execution.data));
    assert.equal(execution.data.status,'confirmed');
    assert.deepEqual(f.client.writes.map(row=>[row.name,row.body.universal]),[['MakeEquipRequest',true]]);
    assert.equal(f.state.materials['蓝装材料自选包'],90);
    const after=await api('settings',account);
    assert.deepEqual(after.data.settings.forge,before.data.settings.forge);
    assert.equal(after.data.revision,before.data.revision);
  });
  await check('新设置API按账号隔离、保存不启动、只读预览不写游戏',async()=>{
    const before=fs.readFileSync(path.join(directory,'accounts.json'));const a=(await api('settings')).data;
    assert.equal(a.settings.cityWar.enabled,false);assert.equal(a.settings.forge.enabled,false);
    const s=warForgeSettings();const saved=await api('settings','a',{settings:s,revision:a.revision,baseRevision:a.baseRevision});assert.equal(saved.status,200,JSON.stringify(saved.data));
    assert.equal((await api('settings','b')).data.settings.cityWar.enabled,false);assert.equal(app.sessions.get('a').loop.running,false);
    const f=warForgeFixture(),session=app.sessions.get('a');f.alignScenarioOne();session.client=f.client;session.player=f.player;session.paused=false;
    const war=await api('settings/preview','a',{category:'cityWar'}),forge=await api('settings/preview','a',{category:'forge'});
    assert.equal(war.status,200,JSON.stringify(war.data));assert.equal(forge.status,200,JSON.stringify(forge.data));assert.equal(war.data.cityWar.nativeLimit,4);
    assert.equal(war.data.actions.length,2,'真实场景配置下也应生成两项有效城战计划');assert(forge.data.actions.length);assert(forge.data.forge.factories.length);assert.equal(f.client.writes.length,0);assert.deepEqual(fs.readFileSync(path.join(directory,'accounts.json')),before);
  });
  await check('防守只读预览列出己方受攻城和预留队，保存记录和用量保持', async () => {
    const { f } = defenceFixture(), session=app.sessions.get('a');
    f.alignScenarioOne();
    const ownGuildIdx = Number(BigInt(String(f.player.guildId))%1000n);
    const city = f.state.cities.find(row => row.id !== f.state.fleets[0].cityId);
    city.guildIdx = ownGuildIdx;
    f.state.war.declarations = [{ attackGuildIdx: ownGuildIdx === 1 ? 2 : 1, defenceGuildIdx: ownGuildIdx, cityId: city.id }];
    session.client=f.client;session.player=f.player;session.paused=false;
    const saved=(await api('settings')).data;
    const settings=structuredClone(saved.settings);
    Object.assign(settings.cityWar,{enabled:false,defenceEnabled:true,fleetIds:['1远征船']});
    const preview=await api('settings/preview','a',{category:'cityWar',settings});
    assert.equal(preview.status,200,JSON.stringify(preview.data));
    assert.equal(preview.data.cityWar.defenceEnabled,true);
    assert.deepEqual(preview.data.cityWar.defenceTargets.map(t=>t.id),[city.id]);
    assert.deepEqual(preview.data.cityWar.defenceReservedFleetIds,['1远征船']);
    assert.match(preview.data.actions.find(a=>a.kind==='cityDispatch')?.label ?? '',/接续防守/);
    const after=(await api('settings')).data;
    assert.equal(after.revision,saved.revision);
    assert.deepEqual(after.settings,saved.settings);
    assert.deepEqual(after.usage.counters,saved.usage.counters);
    assert.equal(f.client.writes.length,0);
  });
  await check('手动恢复只解除已预览的空闲旧记录，保留用量，禁止越账号或解除未决领取', async () => {
    const f = warForgeFixture(), session = app.sessions.get('a');
    session.client = f.client;
    session.player = f.player;
    const usage = createUsageLedger('a', { file: path.join(directory, 'automation-usage.json') });
    const buildingId = '1装备厂', key = 'forge:1001001:1', claimKey = 'forgeClaim:1001001:1';
    const details = { kind: 'forgeStart', buildingId, makeId: 1001, beforeFinishTime: 0, finishTime: Math.floor(Date.now() / 1000) - 5,
      beforeUids: f.state.equipment.map(row => row.uid), equipId: '蓝武器1', star: 2 };
    const open = usage.reserve({ forgeStarts: 1, forgeGold: 2000 }, {}, {}, { uniqueKey: key, details });
    const route = 'equipment/forge/recover', input = { buildingId, recordId: open.id, confirm: true };
    const settingsPath = path.join(directory, 'automation-settings.json'), settingsBefore = fs.readFileSync(settingsPath);
    assert.equal((await api(route, 'a', { ...input, confirm: false })).status, 400);
    assert.equal((await api(route, 'b', input)).status, 400);
    assert.match((await api(route, 'a', input)).data.error, /开工结果尚未确认/);
    usage.confirm(open);
    f.state.factory.equipMaking = { makeId: 1001, finishTime: details.finishTime };
    assert.match((await api(route, 'a', input)).data.error, /仍有锻造批次/);
    f.state.factory.equipMaking = null;
    const claim = usage.reserve({}, {}, {}, { uniqueKey: claimKey, details: { ...details, kind: 'forgeClaim' } });
    assert.match((await api(route, 'a', input)).data.error, /领取记录仍待核对/);
    usage.cancel(claim);
    f.state.equipment.push({ uid: '9007199254743208', equipId: '蓝武器1', star: 2, level: 0 });
    assert.match((await api(route, 'a', input)).data.error, /装备入库证据/);
    f.state.equipment.pop();
    assert.match((await api(route, 'a', { ...input, recordId: 'stale' })).data.error, /记录已变化/);
    const preview = await api('settings/preview', 'a', { category: 'forge' });
    assert.equal(preview.status, 200, JSON.stringify(preview.data));
    assert.equal(preview.data.forge.factories[0].recoveryRecordId, open.id);
    const role = session.player;
    f.beforeRead = name => { if (name === 'OnWaterRequest') session.player = { ...role, worldId: '1001002' }; };
    assert.match((await api(route, 'a', input)).data.error, /账号或区服已变化/);
    f.beforeRead = null;
    session.player = role;
    const concurrent = await Promise.all([api(route, 'a', input), api(route, 'a', input)]);
    assert.deepEqual(concurrent.map(r => r.data.status).sort(), ['absent', 'released']);
    assert.equal(usage.hasKey(key), false);
    assert.equal(usage.snapshot().counters.forgeStarts, 1);
    assert.equal(usage.snapshot().counters.forgeGold, 2000);
    assert.deepEqual(usage.confirmedCounters(), { forgeStarts: 1, forgeGold: 2000 });
    const next = usage.reserve({}, {}, {}, { uniqueKey: key, details });
    usage.confirm(next);
    assert.match((await api(route, 'a', input)).data.error, /记录已变化/);
    assert.equal(usage.keyRecords()[key].id, next.id);
    assert.deepEqual(fs.readFileSync(settingsPath), settingsBefore);
    assert.equal(session.loop.running, false);
    assert.deepEqual(f.client.writes, []);
  });
} finally {app.server.closeAllConnections();await app.close();}
const report=path.join(parent,'result-'+Date.now()+'.json');fs.writeFileSync(report,JSON.stringify({time:new Date().toISOString(),results},null,2));
console.log(results.filter(r=>r.passed).length+'/'+results.length+' 通过；'+report);
if(results.some(r=>!r.passed))process.exitCode=1;
