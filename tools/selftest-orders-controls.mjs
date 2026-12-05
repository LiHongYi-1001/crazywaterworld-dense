import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import{EventEmitter}from'node:events';
import{loadProtocol}from'../src/proto.mjs';import{getConfig}from'../src/config.mjs';
import{surveyWorld,rerollResidentOrder,watchResidentRefreshes,planWorld,planFieldOccupy,loadMapAsset}from'../src/world.mjs';
import{createUsageLedger,defaultSettings,settingsUiRules,validateSettings}from'../src/automation-settings.mjs';
import{idleAutomationControls,automationControls,setAutomationControl}from'../src/automation-controls.mjs';
import{availableResourceFields,changeResourceFields,planResourceFieldUpgrades,readResourceFieldUpgrade,resourceFieldGroups,resourceFieldRows,resourceFieldTotals,resourceFieldUpgradeEnabled,runResourceFieldUpgrade,runResourceFieldUpgradePlan}from'../src/resource-fields.mjs';import{PAGE}from'../src/page.mjs';
import { readBuildingSpeedUp, speedUpBuilding } from '../src/building-speed-up.mjs';
import { runLoop } from '../src/loop.mjs';
import { dispatchOrder, fleetDispatchView, reserveDispatch } from '../src/fleet-availability.mjs';
const config=getConfig(),protocol=loadProtocol(),folder=fs.mkdtempSync(path.join(os.tmpdir(),'cw-orders-controls-'));let count=0,seq=0;
const test=async(name,fn)=>{await fn();count++;console.log('通过：'+name);};
await test('主城委任开启仍可占田，驻外或残留目标格的空闲枚举不可派遣',()=>{
 const home={buildingId:'1远征船',state:1,curGridIdx:0,targetGridIdx:0,durability:10,autoFight:{isOn:true}};
 const outward={...home,buildingId:'2远征船',curGridIdx:19};
 const target={...home,buildingId:'3远征船',targetGridIdx:11};
 const survey={resFields:{fields:[],maxNum:3},fleets:[outward,target,home],player:{level:40},worldOpenLevel:10};
 assert.deepEqual(planFieldOccupy(survey,20).action.body.fleetBuildingIds,[home.buildingId]);
 for(const fleet of [outward,target]) assert.match(planFieldOccupy(survey,20,{fleetBuildingIds:[fleet.buildingId]}).error,/未在主城空闲/);
});
function fixture(existing){
 const client=new EventEmitter(),player={playerId:123,worldId:2002001001,level:37,scenarioId:1};
 const state={orders:[{index:1,workerId:1,textId:0,isSpecial:false,refreshTime:0,requirements:[{id:'木材',num:3}]}],writes:[],mode:'ok',reads:0,beforeRead:null};
 client.request=async(name,body={},response=name.replace(/Request$/,'Response'))=>{
  let reply;if(name==='OnWaterRequest'){state.reads++;await state.beforeRead?.();reply={building:[],workerOrder:state.orders};}
  else if(name==='AllItemRequest')reply={items:[{itemId:'木材',num:100}]};else if(name==='AllResourceRequest')reply={list:[]};else if(name==='WeekInfoRequest')reply={activityTime:[]};else if(name==='MyResFieldsRequest')reply={info:{fields:[],maxNum:15}};else if(name==='MyFleetsRequest')reply={fleets:[]};else throw Error('未允许请求 '+name);
  return protocol[response].decode(protocol[response].encode(reply).finish());
 };
 client.sendWatch=async(name,body,{beforeSend,onSent})=>{assert.equal(name,'DenyOrderRequest');await state.beforeSend?.();if(!beforeSend())throw Object.assign(Error('发送前订单已变化'),{notSent:true});protocol[name].decode(protocol[name].encode(body).finish());state.writes.push(body);onSent();if(state.mode==='reject')throw Object.assign(Error('明确拒绝'),{prompt:{prompt:5},request:name});if(state.mode==='unknown')throw Error('结果未知');if(state.mode==='silent')return;state.orders[0].refreshTime=Math.floor(Date.now()/1000)+60;client.emit('message',{name:'SCWorkerOrder',body:{order:state.orders}});};
 const file=existing||path.join(folder,++seq+'.json'),ledger=createUsageLedger('fixture',{file});watchResidentRefreshes(client,ledger,player);
 const read=()=>surveyWorld(client,protocol,{config,player,ordersOnly:true,includeWeekOrder:false});
 const refresh=key=>rerollResidentOrder(client,protocol,{index:1,orderKey:key,config,player,ledger,enabled:()=>true});
 return{client,player,state,ledger,file,read,refresh};
}
await test('当前订单手动换单，真实协议推送刷新时间后才确认',async()=>{const f=fixture(),s=await f.read(),r=await f.refresh(s.orders[0].orderKey);assert.equal(r.status,'confirmed');assert.equal(f.state.writes.length,1);assert((await f.read()).orders[0].refreshTime>0);await assert.rejects(f.refresh(s.orders[0].orderKey),/变化|刷新/);assert.equal(f.state.writes.length,1);});
await test('预检期间订单变化、角色等级不足、暂停均不发送',async()=>{const a=fixture(),s=await a.read();a.state.beforeRead=()=>a.state.orders[0].textId=123;await assert.rejects(a.refresh(s.orders[0].orderKey),/刷新|变化/);assert.equal(a.state.writes.length,0);const b=fixture(),t=await b.read();b.player.level=11;await assert.rejects(b.refresh(t.orders[0].orderKey),/12级/);b.player.level=37;await assert.rejects(rerollResidentOrder(b.client,protocol,{index:1,orderKey:t.orders[0].orderKey,config,player:b.player,ledger:b.ledger,enabled:()=>false}),/取消/);assert.equal(b.state.writes.length,0);});
await test('居民换单排队后推送替换同一槽位时不发包，支付凭据不留在待核对',async()=>{
 const f=fixture(), previous=(await f.read()).orders[0];
 f.state.beforeSend=()=>{
  f.state.orders[0]={...f.state.orders[0],textId:44};
  f.client.emit('message',{name:'SCWorkerOrder',body:{order:f.state.orders}});
 };
 await assert.rejects(f.refresh(previous.orderKey),/发送前订单已变化/);
 assert.equal(f.state.writes.length,0);
 assert.equal(Object.keys(f.ledger.keyRecords()).length,0);
 assert((await f.read()).orders[0].orderKey);
});
await test('静默未更新不能报成功，未知结果阻断自动与手动，跨重启保持',async()=>{const f=fixture();f.state.mode='silent';const s=await f.read();await assert.rejects(f.refresh(s.orders[0].orderKey),/待确认/);const after=await f.read();assert.equal(after.orders[0].refreshPending,true);assert.equal(after.orders[0].orderKey,null);const plan=planWorld(after,{config,allowReroll:true,enabled:()=>true});assert(!plan.actions.some(a=>['finishOrder','denyOrder'].includes(a.kind)));const g=fixture(f.file),resumed=await g.read();assert.equal(resumed.orders[0].orderKey,null);g.state.orders[0].refreshTime=Math.floor(Date.now()/1000)+60;const updated=await g.read();assert.equal(updated.orders[0].refreshPending,false);assert.equal(Object.keys(g.ledger.keyRecords()).length,0);assert.equal(g.state.writes.length,0);});
await test('明确拒绝允许重新读取，未知错误保持待确认',async()=>{for(const mode of ['reject','unknown']){const f=fixture();f.state.mode=mode;const s=await f.read();await assert.rejects(f.refresh(s.orders[0].orderKey));const r=await f.read();assert.equal(r.orders[0].refreshPending,mode==='unknown');assert.equal(f.state.writes.length,1);}});
await test('并发换同一单最多发送一次',async()=>{const f=fixture(),s=await f.read();await Promise.allSettled([f.refresh(s.orders[0].orderKey),f.refresh(s.orders[0].orderKey)]);assert.equal(f.state.writes.length,1);});
await test('挂机保留各业务入口，修改模块开关只写对应配置值',()=>{
 const keys = new Set(idleAutomationControls.map(control => control.key));
 assert.equal(keys.size, idleAutomationControls.length);
 for (const key of ['gather','welfareExtras','appoint','expedition','chipMine','heroExtra','petRoom','guildRecruit','guildFort','mainlineAuto','guildMutual','antiqueTickets','antique','guildShip']) assert(keys.has(key+'.enabled'));
 assert(!keys.has('pirateRoutine.enabled'));
 for (const key of ['weekMerchant','heroRaid','snap','ultra','blindBox','catcher','limitedBoss','trials','league','river']) assert(keys.has('activityAutomation.'+key));
 assert(idleAutomationControls.some(c=>c.key==='pirateHunt.autoAdvance'&&c.idleGroup==='世界'&&c.configTarget==='pirate-hunt'));
 assert.deepEqual(new Set(idleAutomationControls.map(c=>c.idleGroup)), new Set(['基地','世界','英雄','日常','活动']));
 const before=defaultSettings();
 Object.assign(before.resident,{minExp:400,reroll:true});
 before.factory.produce=false;
 const expected=structuredClone(before);
 expected.factory.enabled=false;
 assert.deepEqual(setAutomationControl(before,'factory.enabled',false),expected);
 for (const key of ['resident.reroll','building.upgrade','snap.enabled','snowball.enabled']) assert(!settingsUiRules().controlFields.includes(key));
 assert(automationControls.some(c=>c.key==='resident.reroll'));
});
await test('三类基础小时合计来自结构化数值，缺数据不伪造零',()=>{const info={fields:[{cityId:39,type:3},{cityId:18,type:2},{cityId:1,type:1}]},player={worldId:2002001001,scenarioId:1};const rows=resourceFieldRows(config,player,info,[{id:1001,level:8}]);assert.deepEqual(resourceFieldTotals(info,rows).map(r=>r.perHour),[660,540,780]);assert.equal(resourceFieldTotals(info,resourceFieldRows(config,player,info,null))[2].perHour,null);assert(resourceFieldTotals(null,[]).every(r=>r.perHour===null));assert(resourceFieldTotals({fields:[]},[]).every(r=>r.perHour===0));});
await test('资源田分组读取游戏实际时产，区分零产量与未同步', () => {
 const info = { fields: [{ cityId:39, type:3 }, { cityId:18, type:2 }, { cityId:1, type:1 }] };
 const player = { worldId:2002001001, scenarioId:1 };
 const fields = resourceFieldRows(config, player, info, [{ id:1001, level:8 }]);
 const resOutputs = [{ itemId:'种子', speed:0 }, { itemId:'公会科技点', speed:1080 }];
 const reply = protocol.WorldResResponse.decode(protocol.WorldResResponse.encode({ resOutputs }).finish());
 const groups = resourceFieldGroups(info, fields, reply.resOutputs);
 assert.deepEqual(groups.map(group => group.actualPerHour), [1080, 0, null]);
 assert.deepEqual(groups.map(group => group.perHour), [780, 540, 660]);
 assert.equal(groups[0].rows[0].perHour, 780);
 assert(resourceFieldGroups(info, fields).every(group => group.actualPerHour === null));
 assert.equal(resourceFieldGroups(info, fields, [{ itemId:'汽油', speed:-1 }])[2].actualPerHour, null);
});
await test('资源田产出明细按城池归属、当前赛季和科技类别分别统计', () => {
 const info = {fields:[{type:1}, {type:1}, {type:2}]};
 const fields = [
  {type:1, resourceId:'公会科技点', perHour:780, active:true},
  {type:1, resourceId:'公会科技点', perHour:960, active:false},
  {type:2, resourceId:'种子', perHour:540, active:true},
 ];
 const cityRows = [
  {id:1, output:[['公会科技点',180], ['种子',240], ['汽油',300]]},
  {id:2, output:[['公会科技点',300], ['种子',360], ['汽油',420]]},
  {id:3, output:[['公会科技点',600], ['种子',600], ['汽油',600]]},
 ];
 const mockConfig = {tables:{...config.tables, '1_CityCfg':{data:cityRows}}};
 const player = {worldId:2002001001, scenarioId:1, guildId:1001};
 const cities = [{id:1, guildIdx:1}, {id:2, guildIdx:1}, {id:3, guildIdx:2}];
 const tech = [
  {techId:2010103, level:45}, {techId:2030103, level:30},
  {techId:2010101, level:30}, {techId:2030101, level:16},
  {techId:10102, level:50},
 ];
 const summary = groups => groups.map(g => [g.perHour, g.cityPerHour, g.worldTechPerHour, g.rankTechPerHour]);
 const source = {config:mockConfig, player, cities, tech};
 assert.deepEqual(summary(resourceFieldGroups(info, fields, [], source)), [[780,480,4500,3000], [540,600,3000,1600], [0,720,0,0]]);
 assert.deepEqual(summary(resourceFieldGroups({fields:[]}, [], [], source))[0], [0,480,4500,3000]);
 assert.deepEqual(summary(resourceFieldGroups(info, fields, [], {...source, cities:cities.slice(0,2), tech:null}))[0], [780,null,null,null]);
});
await test('资源田选单、容量和本盟校验，逐笔确认后继续，失效田也可放弃', async () => {
 const client=new EventEmitter(), player={playerId:123,worldId:2002001001,guildId:1001,level:42,scenarioId:1};
 const cities=[{id:1,guildIdx:1},{id:18,guildIdx:2}], guilds=[{id:1001,level:8}];
 const info={maxNum:1,fields:[]}, writes=[];
 let pending=false;
 const replies={MyResFieldsRequest:()=>({info:structuredClone(info)}),WorldInfoRequest:()=>({cities}),
  UniteWorldsPlanRequest:()=>({worldIds:[],executeTs:0}),
  AllItemRequest:()=>({items:[{itemId:'汽油',num:10000}]}),
  AllGuildAbstractionRequest:()=>({guilds}),MyFleetsRequest:()=>({fleets:[{buildingId:'1远征船',state:1,durability:10}]})};
 client.request=async name=>replies[name]();
 client.sendWatch=async (name,body,{beforeSend})=>{
  assert(beforeSend()); protocol[name].decode(protocol[name].encode(body).finish());
  const gridIdx=body.resFieldGridIdx;
  writes.push({name,gridIdx});
  if(name==='ChallengeResFieldRequest'){
   if(!pending)info.fields.push({gridIdx,type:1,cityId:1});
   client.emit('message',{name:'SCResFieldCampaignEnd',body:{resFieldGridIdx:gridIdx,isWin:true}});
  }else info.fields=info.fields.filter(row=>row.gridIdx!==gridIdx);
 };
 const options={type:1,enabled:()=>true,ledger:createUsageLedger('field-manual',{file:path.join(folder,++seq+'.json')}),settings:defaultSettings()};
 const available=await availableResourceFields(client,config,player,1);
 assert.equal(available.remaining,1);
 assert(available.fields.length>=2&&available.fields.every(row=>row.cityId===1));
 assert(available.fields.every((row,index)=>index===0||(row.level??0)<=(available.fields[index-1].level??0)));
 const grids=available.fields.slice(0,2).map(row=>row.grid);
 await assert.rejects(changeResourceFields(client,config,player,{...options,grids}),/名额/);
 assert.equal(writes.length,0);
 info.maxNum=3;
 cities[0].guildIdx=2;
 await assert.rejects(changeResourceFields(client,config,player,{...options,grids}),/城池/);
 assert.equal(writes.length,0);
 cities[0].guildIdx=1;
 pending=true;
 const uncertain=await changeResourceFields(client,config,player,{...options,grids});
 assert.equal(uncertain.results[0].status,'pending');assert.equal(uncertain.notSent,1);
 assert.equal(writes.length,1);
 const fee=config.tables.WorldParamCfg.data.find(r=>r.paramName==='资源地消耗汽油').paramValue;
 assert.equal(options.ledger.pendingCounters().resourceFieldPetrol,fee);
 await assert.rejects(changeResourceFields(client,config,player,{...options,grids}),/结果待确认/);
 assert.equal(writes.length,1);
 info.fields.push({gridIdx:grids[0],type:1,cityId:1});
 pending=false;
 const occupied=await changeResourceFields(client,config,player,{...options,grids:grids.slice(1)});
 assert.deepEqual(occupied.results.map(row=>row.status),['confirmed']);
 assert.equal(options.ledger.confirmedCounters().resourceFieldPetrol,2*fee);
 assert.equal((await availableResourceFields(client,config,player,1)).remaining,1);
 cities[0].guildIdx=2;
 const group=resourceFieldGroups(info,resourceFieldRows(config,player,info,guilds,cities))[0];
 assert.equal(group.owned,2);assert.equal(group.perHour,0);assert(group.rows.every(row=>row.active===false));
 const released=await changeResourceFields(client,config,player,{...options,grids:[grids[0]],giveUp:true});
 assert.equal(released.results[0].status,'confirmed');assert.equal(info.fields.length,1);
});
await test('资源田队列在数量较多的一侧平摊，严格升档，并优先补空位', () => {
 const fields = (levels, start) => levels.map(([level, type], index) => ({ grid: start + index, level, type }));
 const counts = list => [1, 2, 3].map(type => list.filter(row => row.type === type).length);
 const three = [[10,1],[10,2],[10,3]];
 const low = fields([...three, ...three, ...three], 0);
 const high = fields(Array(6).fill([12,1]), 100);
 const scarce = planResourceFieldUpgrades({ ownedRows:low, fields:high, remaining:0 });
 assert.deepEqual(counts(scarce.queue.map(pair => pair.from)), [2,2,2]);
 assert.equal(scarce.low.length, 9);
 assert.equal(scarce.candidates.length, 6);

 const plentiful = planResourceFieldUpgrades({
  ownedRows: fields(three, 0), fields: fields([[14,1],[14,1],[14,1],[13,2],[13,2],[12,3],[10,3]],100), remaining:0,
 });
 assert.deepEqual(counts(plentiful.queue.map(pair => pair.to)), [1,1,1]);
 assert.equal(plentiful.candidates.length, 6);

 const mixed = planResourceFieldUpgrades({ ownedRows: fields([[1,1],[9,2],[9,3]],0),
  fields: fields([[2,1],[2,2],[10,3]],100), remaining:1 });
 assert.equal(mixed.queue.length, 3);
 assert.equal(mixed.queue[0].from, null);
 for (const pair of mixed.queue.slice(1)) assert(pair.to.level > pair.from.level);
 assert.equal(new Set(mixed.queue.map(pair => pair.to.grid)).size, 3);
 const legacy = defaultSettings();
 delete legacy.resources.autoUpgradeFields;
 assert.equal(validateSettings(legacy).resources.autoUpgradeFields, false);
});
await test('十份制按已有田计目标，失效先清、空位后补、只以高级换低级',()=>{
 const ownedRows=[{grid:1,type:1,level:4},{grid:2,type:1,level:5},
  {grid:3,type:2,level:5},{grid:4,type:3,level:6,active:false}];
 const fields=[{grid:10,type:2,level:8},{grid:11,type:1,level:7},{grid:12,type:3,level:9},{grid:13,type:2,level:3}];
 const plan=planResourceFieldUpgrades({ownedRows,fields,maxNum:4,reserved:0},{fieldShares:[5,5,0]});
 assert.deepEqual(plan.queue.map(pair=>[pair.from?.grid??null,pair.to?.grid??null]),[[4,null],[null,10],[1,11]]);
 const switchType=planResourceFieldUpgrades({ownedRows:[...ownedRows.slice(0,3),{grid:4,type:3,level:6}],fields,maxNum:4,reserved:0},{fieldShares:[5,5,0]});
 assert.deepEqual(switchType.queue.map(pair=>[pair.from?.grid,pair.to?.grid]),[[4,10],[1,11]]);
 assert(!planResourceFieldUpgrades({ownedRows:[...ownedRows.slice(0,3),{grid:4,type:3,level:9}],fields,maxNum:4,reserved:0},{fieldShares:[5,5,0]}).queue.some(pair=>pair.from?.grid===4));
});

await test('十份制整体配对保住两笔升档；同样的配比和总等级只做必要的替换',()=>{
 const plan=(oldRows,newRows,fieldShares,maxNum=oldRows.length)=>planResourceFieldUpgrades({
  ownedRows:oldRows.map(([grid,type,level])=>({grid,type,level,active:true})),
  fields:newRows.map(([grid,type,level])=>({grid,type,level,active:true})),maxNum,reserved:0,
 },{fieldShares});
 const pairs=queue=>queue.map(({from,to})=>[from?.grid??null,to?.grid??null]);
 assert.deepEqual(pairs(plan([[1,1,1],[2,1,8]],[[3,2,9],[4,3,2]],[0,5,5]).queue),[[2,3],[1,4]]);
 assert.deepEqual(pairs(plan([[1,1,1],[2,1,2]],[[3,1,2],[4,1,3]],[10,0,0]).queue),[[1,4]]);
 assert.deepEqual(pairs(plan([[1,1,1],[2,2,3]],[[3,1,8],[4,1,7]],[3,3,4],3).queue),[[1,3]]);
});

await test('资源田放弃和占领各用自己的比例，0 排除，旧账号开关与原值兼容', () => {
 const fields = (counts, level, first) => counts.flatMap((count, index) => Array.from({ length:count },
  (_, offset) => ({ grid:first + index * 10 + offset, type:index + 1, level })));
 const counts = rows => [1,2,3].map(type => rows.filter(row => row.type === type).length);
 const releasePlan = planResourceFieldUpgrades({ ownedRows:fields([6,6,6],10,0), fields:fields([2,2,2],12,100), remaining:0 },
  { fieldReleaseRatio:[2,1,0], fieldOccupyRatio:[1,1,1] });
 assert.deepEqual(counts(releasePlan.queue.map(pair => pair.from)), [4,2,0]);
 const occupyPlan = planResourceFieldUpgrades({ ownedRows:fields([2,2,2],10,0), fields:fields([6,6,6],12,100), remaining:0 },
  { fieldReleaseRatio:[1,1,1], fieldOccupyRatio:[0,1,2] });
 assert.deepEqual(counts(occupyPlan.queue.map(pair => pair.to)), [0,2,4]);
 assert.equal(occupyPlan.candidates.some(field => field.type === 1), false);
 const legacy = defaultSettings();
 Object.assign(legacy.resources, { autoUpgradeFields:true, keepAccelerators:39 });
 for (const key of ['fieldUpgradeLoop','fieldUpgradeStartMinute','fieldUpgradeEndMinute','fieldReleaseRatio','fieldOccupyRatio']) delete legacy.resources[key];
 const saved = validateSettings(legacy);
 assert.equal(saved.resources.keepAccelerators, 39);
 assert.equal(resourceFieldUpgradeEnabled(saved), true);
 assert.deepEqual(saved.resources.fieldReleaseRatio, [40,30,30]);
 assert.deepEqual(saved.resources.fieldOccupyRatio, [40,30,30]);
 const oldWeights = validateSettings({resources:{fieldReleaseRatio:[1,1,1],fieldOccupyRatio:[2,1,1]}},{partial:true});
 assert.deepEqual(oldWeights.resources.fieldReleaseRatio, [1,1,1]);
 assert.deepEqual(oldWeights.resources.fieldOccupyRatio, [2,1,1]);
 const releaseDefault = planResourceFieldUpgrades({ownedRows:fields([6,6,6],10,0),fields:fields([4,3,3],12,100),remaining:0});
 const occupyDefault = planResourceFieldUpgrades({ownedRows:fields([4,3,3],10,0),fields:fields([6,6,6],12,100),remaining:0});
 assert.deepEqual(counts(releaseDefault.queue.map(pair => pair.from)), [4,3,3]);
 assert.deepEqual(counts(occupyDefault.queue.map(pair => pair.to)), [4,3,3]);
 assert.throws(() => validateSettings({ resources:{ fieldOccupyRatio:[0,0,0] } }, { partial:true }), error => Boolean(error.fields['resources.fieldOccupyRatio']));
 assert(idleAutomationControls.some(row => row.key === 'resources.fieldUpgradeLoop' && row.idleGroup === '世界'));
});

const upgradeMap = await loadMapAsset(1, config.resources);
await test('同级或较低的田按占领比例补空位，各类取最高等级，不放弃有效旧田', () => {
 const ownedRows = [{ grid:1, type:1, level:12, active:true }];
 const fields = [1,2,3].flatMap(type => [12,11,10,9,8].map((level,i) => ({ grid:type*100+i, type, level, active:true })));
 const plan = planResourceFieldUpgrades({ ownedRows, fields, remaining:10 });
 assert.equal(plan.fallbackCount,10);
 assert(plan.queue.every(pair => pair.from===null));
 assert.deepEqual([1,2,3].map(type=>plan.queue.filter(pair=>pair.to.type===type).length),[4,3,3]);
 assert.deepEqual(plan.queue.filter(pair=>pair.to.type===1).map(pair=>pair.to.level),[12,11,10,9]);
 assert.equal(planResourceFieldUpgrades({ ownedRows,fields,remaining:0 }).queue.length,0);
});

function fieldUpgradeFixture() {
 const client = new EventEmitter().setMaxListeners(50);
 client.connected = true;
 client.connectionEpoch = 1;
 const player = { playerId:123, worldId:2002001001, guildId:1001, level:42, scenarioId:1 };
 const cities = [{ id:24, guildIdx:1 }, { id:34, guildIdx:1 }, { id:35, guildIdx:2 }];
 const info = { fields:[{ gridIdx:33921, cityId:24, type:1 }, { gridIdx:39194, cityId:24, type:2 }, { gridIdx:34407, cityId:24, type:3 }], maxNum:3 };
 const fleets = [{ buildingId:'1远征船', state:1, durability:10 }];
 const writes = [], reads = [], settings = defaultSettings();
 const dataFile = path.join(folder, 'resource-upgrade-' + (++seq) + '.json');
 let now = Date.now(), afterRelease, occupy;
 const wallet = { fuel:10000 };
 const merge = { worldIds:[], executeTs:0, matchMaking:false };
 const ledger = () => createUsageLedger('resource-test', { file:dataFile, now:() => now });
 client.request = async (name, _body, response) => {
  reads.push(name);
  const reply = {
   MyResFieldsRequest:{ info }, WorldInfoRequest:{ cities }, AllGuildAbstractionRequest:{ guilds:[] }, MyFleetsRequest:{ fleets },
   UniteWorldsPlanRequest:merge,
   AllItemRequest:{items:[{itemId:'汽油',num:wallet.fuel}]},
  }[name];
  assert(reply, name);
  return protocol[response].decode(protocol[response].encode(reply).finish());
 };
 const claim = gridIdx => {
  const field = upgradeMap.fieldAt(gridIdx);
  assert(field);
  info.fields.push({ gridIdx, type:field.resType, cityId:field.cityId });
 };
 client.sendWatch = async (name, body, { beforeSend }) => {
  assert(beforeSend());
  protocol[name].decode(protocol[name].encode(body).finish());
  const grid = body.resFieldGridIdx;
  writes.push([name, grid]);
  if (name === 'GiveUpResFieldRequest') {
   info.fields = info.fields.filter(field => field.gridIdx !== grid);
   afterRelease?.();
  } else {
   assert.equal(name, 'ChallengeResFieldRequest');
   assert(info.fields.length < info.maxNum);
   if (occupy) return occupy(grid, body.fleetBuildingIds[0]);
   claim(grid);
  }
 };
 const preview = () => readResourceFieldUpgrade(client, config, player, ledger(), settings.resources);
 const run = options => runResourceFieldUpgrade(client, config, player, {
  protocol, ledger:ledger(), getSettings:() => settings, enabled:() => resourceFieldUpgradeEnabled(settings), ...options,
 });
 return { client, player, settings, info, cities, fleets, reads, writes, preview, ledger, claim, wallet, merge,
  onRelease:callback => { afterRelease = callback; }, onOccupy:callback => { occupy = callback; },
  nextDay:() => { now += 24 * 3600_000; },
   advance:seconds => { now += seconds * 1000; client.serverClockOffsetMs = (client.serverClockOffsetMs ?? 0) + seconds * 1000; },
  serverMinute(minute) {
   const localNow = Date.now(), day = Math.floor((localNow + 8 * 3600_000) / 86400_000);
   client.serverClockOffsetMs = day * 86400_000 - 8 * 3600_000 + minute * 60000 + 10000 - localNow;
  },
  run, manual:actionKey => run({ actionKey, enabled:() => true }),
  batch:(planKey,onStep) => runResourceFieldUpgradePlan(client,config,player,{
   protocol,ledger:ledger(),getSettings:()=>settings,enabled:()=>true,planKey,onStep,
  }),
 };
}

await test('十份制无足够候选时留空，执行升档仍按已核对的配对换田', async () => {
 const f=fieldUpgradeFixture(), old=f.info.fields[0];
 f.info.fields=[old];f.info.maxNum=10;
 Object.assign(f.settings.resources,{autoUpgradeFields:true,fieldShares:[1,9,0]});
 const first=await f.preview(),fills=first.queue.filter(pair=>!pair.from);
 assert(fills.length>0&&fills.length+1<f.info.maxNum);
 for(const {to} of fills) {
  assert.equal(to.type,2);
  assert.equal((await f.run()).status,'confirmed');
 }
 const next=await f.preview();
 assert.equal(next.queue[0].from.grid,old.gridIdx);
 assert.equal(next.queue[0].to.type,1);
 assert.equal((await f.run()).status,'confirmed');
 assert.deepEqual(f.writes.slice(-2).map(([name])=>name),['GiveUpResFieldRequest','ChallengeResFieldRequest']);
 assert.equal(f.info.fields.filter(row=>row.type===1).length,1);
});

await test('合服预告可查看换田，进入暂停区间后不先放弃旧田', async () => {
 const f=fieldUpgradeFixture();
 f.settings.resources.autoUpgradeFields=true;
 f.serverMinute(600);
 const now=Math.floor((Date.now()+f.client.serverClockOffsetMs)/1000);
 Object.assign(f.merge,{worldIds:[f.player.worldId],matchMaking:true,executeTs:now+7200});
 const open=await f.preview();
 assert.ok(open.planKey,open.reason);
 f.merge.executeTs=now+1800;
 const blocked=await f.preview();
 assert.equal(blocked.planKey,null);
 assert.match(blocked.reason,/合服/);
 assert.match((await f.run()).reason,/合服/);
 assert.deepEqual(f.writes,[]);
 f.advance(14*3600);
 assert.ok((await f.preview()).planKey);
});

await test('关闭失地后补齐时跨重启保留失地名额，仍可使用新增容量', async () => {
 const f = fieldUpgradeFixture();
 f.settings.resources.autoUpgradeFields = true;
 f.settings.resources.fieldRefillAfterLoss = false;
 f.fleets[0].state = 2;
 await f.run();
 const lost = f.info.fields.shift();
 const before = f.ledger().keyRecords();
 const held = await f.preview();
 assert.equal(held.heldLosses,1);
 assert(!held.queue.some(pair=>!pair.from && pair.to));
 assert.deepEqual(f.ledger().keyRecords(),before,'只读预览不写持有记录');
 f.info.maxNum++;
 assert.equal((await f.preview()).queue.filter(pair=>!pair.from && pair.to).length,1);
 await f.run();
 assert.equal(f.writes.length,0);
 f.settings.resources.fieldRefillAfterLoss = true;
 assert.equal((await f.preview()).queue.filter(pair=>!pair.from && pair.to).length,2);
 assert(!f.info.fields.includes(lost));
});

await test('失效田确认后可独立放弃，汽油不足仍完成清理，补位待可用后执行', async () => {
 const f = fieldUpgradeFixture();
 f.cities[0].guildIdx = 2;
 f.wallet.fuel = 0;
 const plan = await f.preview();
 assert.equal(plan.invalid.length,3);
 assert(plan.action.releaseOnly && plan.fuel.issue);
 assert(plan.queue.slice(0,3).every(pair=>pair.from.active===false && pair.to===null));
 assert.equal(plan.fallbackCount,3);
 const first = await f.batch(plan.planKey);
 assert.equal(first.completed,3);
 assert.deepEqual(f.writes.map(([request])=>request),Array(3).fill('GiveUpResFieldRequest'));
 assert.equal(f.info.fields.length,0);
 f.wallet.fuel=10000;
 const next=await f.preview();
 assert.equal((await f.batch(next.planKey)).completed,3);
 assert.equal(f.info.fields.length,3);
});

await test('自动更新读取本盟归属，只放弃确认失效的田，再按空位补占', async () => {
 const f = fieldUpgradeFixture();
 f.info.fields = f.info.fields.slice(0,1);
 f.info.maxNum = 1;
 f.settings.resources.autoUpgradeFields = true;
 f.cities[0].guildIdx = 2;
 // 城池归属重复或未知都不能当成失效。
 f.cities.push({id:f.cities[0].id,guildIdx:1});
 assert.equal((await f.preview()).invalid.length,0);
 f.cities.pop();
 assert.equal((await f.run()).status,'confirmed');
 assert.deepEqual(f.writes.map(([request])=>request),['GiveUpResFieldRequest']);
 assert.equal((await f.run()).status,'confirmed');
 assert.deepEqual(f.writes.map(([request])=>request),['GiveUpResFieldRequest','ChallengeResFieldRequest']);
});

await test('失效田放弃前复核城池归属，结果不明时续读但不重发', async () => {
 const f = fieldUpgradeFixture();
 f.settings.resources.autoUpgradeFields = true;
 f.cities[0].guildIdx = 2;
 const original = f.client.request;
 let cityReads = 0;
 f.client.request = (name,...args) => {
  if (name==='WorldInfoRequest' && ++cityReads===2) f.cities[0].guildIdx=1;
  return original(name,...args);
 };
 assert.match((await f.run()).reason,/失效状态已变化/);
 assert.equal(f.writes.length,0);

 f.cities[0].guildIdx = 2;
 f.client.request = original;
 f.client.sendWatch = async (name,body,{beforeSend}) => {
  assert(beforeSend());
  f.writes.push([name,body.resFieldGridIdx]);
  throw Error('模拟超时');
 };
 assert.equal((await f.run()).status,'pending');
 const next = await f.preview();
 assert(next.action.releaseOnly && next.pending.to===null);
 assert.match((await f.run()).reason,/上一笔放弃失效/);
 assert.equal(f.writes.length,1);
 f.info.fields=f.info.fields.filter(row=>row.gridIdx!==f.writes[0][1]);
 assert.equal((await f.run()).status,'confirmed');
 assert.equal(f.writes.length,1);
});

await test('资源田开关默认关闭，容量充足时先补占，舰队不可用时保留旧田', async () => {
 const f = fieldUpgradeFixture();
 assert.equal((await f.run()).status, 'waiting');
 assert.deepEqual(f.reads, []);
 const plan = await f.preview();
 assert.equal(plan.candidates.length, 9);
 assert(plan.candidates.every(field => field.cityId === 34));
 assert.equal(plan.low.length, 3);
 f.settings.resources.autoUpgradeFields = true;
 f.fleets[0].state = 2;
 assert.match((await f.run()).reason, /没有闲置/);
 assert.deepEqual(f.writes, []);
 f.fleets[0].state = 1;
 f.info.maxNum = 4;
 assert.equal((await f.run()).status, 'confirmed');
 assert.equal(f.info.fields.length, 4);
 assert.deepEqual(f.writes.map(([name]) => name), ['ChallengeResFieldRequest']);
});

await test('占领未确认时保留跨日队列，恢复后只继续原方案', async () => {
 const f = fieldUpgradeFixture();
 const plan = await f.preview();
 f.settings.resources.autoUpgradeFields = true;
 f.onOccupy(() => {
  f.fleets[0].state = 3;
  throw Error('模拟连接中断，结果未知');
 });
 assert.equal((await f.run()).status, 'pending');
 assert.deepEqual(f.writes, [['GiveUpResFieldRequest',plan.queue[0].from.grid],['ChallengeResFieldRequest',plan.queue[0].to.grid]]);
 f.nextDay();
 assert.match((await f.run()).reason, /上一笔占领仍待确认/);
 assert.equal(f.writes.length, 2);
 f.fleets[0].state = 1;
 assert.match((await f.run()).reason, /上一笔占领仍待确认/);
 assert.equal(f.writes.length, 2);
 assert.equal(f.ledger().pendingCounters().resourceFieldPetrol,plan.fuel.perFleet);
 f.claim(plan.queue[0].to.grid);
 f.fleets[0].state = 1;
 f.onOccupy(null);
 assert.equal((await f.run()).status, 'confirmed');
 assert.equal(f.writes.length, 2);
 assert.equal((await f.run()).status, 'confirmed');
 assert.deepEqual(f.writes.slice(2), [['GiveUpResFieldRequest',plan.queue[1].from.grid],['ChallengeResFieldRequest',plan.queue[1].to.grid]]);
});

await test('放弃前核对汽油与共享预留，整批金额按队列合计', async () => {
 const f=fieldUpgradeFixture();
 const quote=await f.preview();
 assert.equal(quote.fuel.total,quote.fuel.perFleet*quote.queue.length);
 f.settings.resources.autoUpgradeFields=true;
 f.wallet.fuel=quote.fuel.total-1;
 await assert.rejects(f.batch(quote.planKey),/汽油不足/);
 assert.equal(f.writes.length,0);
 f.wallet.fuel=quote.fuel.perFleet;
 f.ledger().reserve({treasurePetrol:1},{},{},{uniqueKey:'test-pending'});
 assert.match((await f.run()).reason,/汽油不足/);
 assert.equal(f.writes.length,0);
 assert.equal(f.info.fields.length,3);
});

await test('已出发的占田显示进行中，仍以实际持有回读为准', async () => {
 const f=fieldUpgradeFixture(), plan=await f.preview();
 const target=plan.queue[0].to.grid;
 f.settings.resources.autoUpgradeFields=true;
 f.onOccupy(grid=>{
  Object.assign(f.fleets[0],{state:2,targetGridIdx:grid});
 });
 const sent=await f.run();
 assert.equal(sent.status,'pending');
 assert.equal(sent.inProgress,true);
 assert.match(sent.reason,/舰队正在前往或作战/);
 const waiting=await f.run();
 assert.equal(waiting.inProgress,true);
 assert.equal(waiting.reason,sent.reason);
 assert.equal(f.writes.length,2);
 f.claim(target);
 assert.equal((await f.run()).status,'confirmed');
 assert.equal(f.writes.length,2);
});

await test('已观测出征的舰队返航后等待一个检查周期，再换其他地块', async () => {
 const f=fieldUpgradeFixture(), plan=await f.preview();
 f.settings.resources.autoUpgradeFields=true;
 f.onOccupy(grid=>{Object.assign(f.fleets[0],{state:2,targetGridIdx:grid});});
 assert.equal((await f.run()).inProgress,true);
 Object.assign(f.fleets[0],{state:1,targetGridIdx:0,curGridIdx:0});
 assert.match((await f.run()).reason,/已返航，保留名额/);
 assert.equal((await f.preview()).returnChecks.length,1);
 assert.equal(f.ledger().confirmedCounters().resourceFieldPetrol,plan.fuel.perFleet);
 assert.equal(f.writes.length,2);
 f.onOccupy(null);
 f.advance(61);
 assert.equal((await f.run()).ok,true);
 assert.notEqual(f.writes.at(-1)[1],plan.queue[0].to.grid);
});

await test('返航复查保留原名额，其他舰队可出征到另一空位', async () => {
 const f = fieldUpgradeFixture();
 f.info.maxNum = 5;
 f.fleets.push({ buildingId:'2远征船', state:1, durability:10 });
 f.settings.resources.fieldUpgradeFleetIds = ['1远征船','2远征船'];
 f.settings.resources.autoUpgradeFields = true;
 const sent = [];
 f.onOccupy((grid, id) => {
  sent.push({ grid, id });
  Object.assign(f.fleets.find(row=>row.buildingId===id),{state:2,targetGridIdx:grid});
  f.client.emit('message',{name:'SCResFieldCampaignBegin',body:{resFieldGridIdx:grid}});
 });
 assert.equal((await f.run()).dispatched,true);
 Object.assign(f.fleets[0],{state:1,curGridIdx:0,targetGridIdx:0});
 assert.equal((await f.run()).dispatched,true);
 assert.deepEqual(sent.map(row=>row.id),['1远征船','2远征船']);
 assert.notEqual(sent[0].grid,sent[1].grid);
 assert.deepEqual((await f.preview()).returnChecks.map(row=>row.grid),[sent[0].grid]);
 assert.equal(f.writes.filter(([name])=>name==='GiveUpResFieldRequest').length,0);
});

await test('放弃后目标城池易手，先等更高等级备选并补原名额', async () => {
 const f = fieldUpgradeFixture();
 const plan = await f.preview();
 f.settings.resources.autoUpgradeFields = true;
 f.onRelease(() => { f.cities[1].guildIdx = 2; });
 assert.equal((await f.run()).status, 'pending');
 assert.deepEqual(f.writes, [['GiveUpResFieldRequest',plan.queue[0].from.grid]]);
 assert.match((await f.run()).reason, /等待更高等级/);
 assert.equal(f.writes.length, 1);
 f.cities[2].guildIdx = 1;
 assert.equal((await f.run()).status, 'confirmed');
 assert.equal(f.writes.at(-1)[0], 'ChallengeResFieldRequest');
 assert.equal(f.writes.length, 2);
 assert.equal(f.info.fields.length, 3);
 assert(f.info.fields.some(field => field.cityId === 35));
});

await test('手动全量方案一次确认，依次执行所有已预览的配对', async () => {
 const f=fieldUpgradeFixture(), plan=await f.preview(), progress=[];
 assert.equal(plan.queue.length,3);
 const result=await f.batch(plan.planKey,(_step,completed,total)=>progress.push([completed,total]));
 assert.equal(result.status,'confirmed');
 assert.equal(result.completed,3);
 assert.deepEqual(progress,[[1,3],[2,3],[3,3]]);
 assert.deepEqual(f.writes,plan.queue.flatMap(({from,to})=>[['GiveUpResFieldRequest',from.grid],['ChallengeResFieldRequest',to.grid]]));
 assert.equal(f.info.fields.length,3);
});

await test('整队确认也覆盖后续配对，首笔相同但尾部有变化仍要求重确认', async () => {
 const f=fieldUpgradeFixture(), plan=await f.preview();
 const key='resource-field-upgrade:2002001001:123:1';
 const ledger=f.ledger();
 const [first,second,third]=plan.queue;
 ledger.reserve({},{},{},{uniqueKey:key,details:{kind:'resourceFieldUpgrade',queue:[first,third,second],phase:null,ratios:'40,30,30/40,30,30'}});
 const changed=await f.preview();
 assert.equal(plan.action.key,changed.action.key);
 assert.notEqual(plan.planKey,changed.planKey);
 await assert.rejects(f.batch(plan.planKey),/方案已变化/);
 assert.deepEqual(f.writes,[]);
});

await test('第二笔占领未知时整队暂停，后续旧田保留并可再次确认续跑', async () => {
 const f=fieldUpgradeFixture(), plan=await f.preview();
 const [first,second,third]=plan.queue;
 f.onOccupy(grid=>{
  if(grid===second.to.grid){
   f.fleets[0].state=3;
   throw Error('模拟占领结果未知');
  }
  f.claim(grid);
 });
 const result=await f.batch(plan.planKey);
 assert.equal(result.completed,1);
 assert.equal(result.status,'pending');
 assert.match(result.reason,/第 2 笔暂停/);
 assert.deepEqual(f.writes,[first,second].flatMap(({from,to})=>[['GiveUpResFieldRequest',from.grid],['ChallengeResFieldRequest',to.grid]]));
 assert(f.info.fields.some(row=>row.gridIdx===third.from.grid));
 f.claim(second.to.grid);
 f.fleets[0].state=1;
 f.onOccupy(null);
 const remaining=await f.preview();
 assert.equal(remaining.action.verify,true);
 assert.equal((await f.batch(remaining.planKey)).status,'confirmed');
 assert.deepEqual(f.writes.slice(-2),[['GiveUpResFieldRequest',third.from.grid],['ChallengeResFieldRequest',third.to.grid]]);
});

await test('资源地与既有任务共享优先级，仅所选舰队进入更新候选', async () => {
 const f = fieldUpgradeFixture();
 f.fleets.push({buildingId:'2远征船',state:1,durability:10});
 const previous = f.settings.fleetDispatch.priority.filter(key => key !== 'resField');
 f.settings.fleetDispatch.priority = previous;
 assert.deepEqual(validateSettings(f.settings).fleetDispatch.priority, previous);
 assert.deepEqual(dispatchOrder(f.settings), [...previous,'resField']);
 f.settings.resources.autoUpgradeFields = true;
 f.settings.resources.fieldUpgradeFleetIds = ['2远征船'];
 reserveDispatch(f.client,'radar',['2远征船']);
 assert.match((await f.run()).reason,/没有闲置/);
 assert.equal(f.writes.length,0);
 f.settings.fleetDispatch.priority = ['resField', ...previous];
 assert.deepEqual(fleetDispatchView(f.client,f.settings,f.ledger(),f.fleets,'2002001001')
   .map(row=>row.intents.some(intent=>intent.key==='resField')),[false,true]);
 let dispatched;
 f.onOccupy((grid,fleetId)=>{dispatched=fleetId;f.claim(grid);});
 assert.equal((await f.run()).ok,true);
 assert.equal(dispatched,'2远征船');
});

await test('同一轮向不同地块派两支所选舰队，返航后再补占', async () => {
 const f = fieldUpgradeFixture();
 f.fleets.push(...[2,3].map(id=>({buildingId:id+'远征船',state:1,durability:10})));
 f.settings.resources.fieldUpgradeFleetIds = ['1远征船','3远征船'];
 f.settings.resources.autoUpgradeFields = true;
 const plan = await f.preview(), sends = [];
 assert.equal(plan.parallel,2);
 f.onOccupy((grid,fleetId)=>{
   sends.push([grid,fleetId]);
   Object.assign(f.fleets.find(row=>row.buildingId===fleetId),{state:2,targetGridIdx:grid});
   f.client.emit('message',{name:'SCResFieldCampaignBegin',body:{resFieldGridIdx:grid}});
 });
 const result = await f.batch(plan.planKey);
 assert.equal(result.status,'pending');
 assert.equal(result.started,2);
 assert.deepEqual(sends.map(row=>row[1]),['1远征船','3远征船']);
 assert.deepEqual(sends.map(row=>row[0]),plan.queue.slice(0,2).map(pair=>pair.to.grid));
 assert.equal((await f.preview()).inFlight.length,2);
 assert.equal(f.writes.length,4);
 assert(f.info.fields.some(row=>row.gridIdx===plan.queue[2].from.grid));
 assert.match((await f.run()).reason,/已有 2 笔/);
 assert.equal(f.writes.length,4);
 const [won, lost] = sends;
 f.claim(won[0]);
 for (const fleet of [f.fleets[0],f.fleets[2]]) Object.assign(fleet,{state:1,targetGridIdx:0,curGridIdx:0});
 const settled = [];
 assert.equal((await f.run({onSettled:(note,ok)=>settled.push([note,ok])})).dispatched,true);
 assert.deepEqual(settled.map(row=>row[1]),[true,false]);
 assert.notEqual(sends.at(-1)[0],lost[0]);
 assert.equal(f.writes.length,5,'回补已放弃的名额时不再放弃下一块旧田');
});

await test('多队模式仍在首笔结果不明时保护后续旧田', async () => {
 const f = fieldUpgradeFixture();
 f.fleets.push({buildingId:'2远征船',state:1,durability:10});
 f.settings.resources.fieldUpgradeFleetIds = ['1远征船','2远征船'];
 const plan = await f.preview();
 f.onOccupy(()=>{throw Error('回包中断');});
 const result = await f.batch(plan.planKey);
 assert.equal(result.status,'pending');
 assert.equal(result.started,0);
 assert.equal(f.writes.length,2);
 assert.equal(f.info.fields.length,2);
 assert.equal(f.ledger().pendingCounters().resourceFieldPetrol,plan.fuel.perFleet);
});

await test('托管循环遵守三层开关与跨午夜时段，选择两队后同轮派出', async () => {
 const f = fieldUpgradeFixture();
 for (const group of Object.values(f.settings)) {
  if (group && typeof group === 'object' && Object.hasOwn(group, 'enabled')) group.enabled = false;
 }
 Object.assign(f.settings.loop, { world:false, dailies:false, heroes:false, tasks:false });
 Object.assign(f.settings.resources, {
  autoUpgradeFields:true, fieldUpgradeLoop:true, fieldUpgradeStartMinute:23*60, fieldUpgradeEndMinute:60,
 });
 f.serverMinute(30);
 const round = () => runLoop(f.client, protocol, {
  config, player:f.player, rounds:1, allowMutate:true, isEnabled:() => false,
  usageLedger:f.ledger(), getSettings:() => f.settings,
 });
 await round();
 assert.equal(f.writes.length, 0);
 f.settings.loop.world = true;
 f.settings.resources.fieldUpgradeLoop = false;
 await round();
 assert.equal(f.writes.length, 0);
 f.settings.resources.fieldUpgradeLoop = true;
 f.serverMinute(12*60);
 await round();
 assert.equal(f.writes.length, 0);
 f.serverMinute(30);
 await round();
 assert.deepEqual(f.writes.map(([name]) => name), ['GiveUpResFieldRequest', 'ChallengeResFieldRequest']);
 assert.equal(f.info.fields.length, 3);
 f.fleets.push({buildingId:'2远征船',state:1,durability:10});
 f.settings.resources.fieldUpgradeFleetIds = ['1远征船','2远征船'];
 const launched = [];
 f.onOccupy((grid,fleetId)=>{
  launched.push(fleetId);
  Object.assign(f.fleets.find(row=>row.buildingId===fleetId),{state:2,targetGridIdx:grid});
  f.client.emit('message',{name:'SCResFieldCampaignBegin',body:{resFieldGridIdx:grid}});
 });
 await round();
 assert.deepEqual(launched,['1远征船','2远征船']);
 assert.equal((await f.preview()).inFlight.length,2);
});

await test('手动一笔独立于挂机，确认前后的名额变化不会误放弃', async () => {
 const f = fieldUpgradeFixture();
 Object.assign(f.settings.resources, { fieldUpgradeLoop:false, fieldUpgradeStartMinute:0, fieldUpgradeEndMinute:60 });
 f.serverMinute(12*60);
 const original = await f.preview();
 assert(original.action.giveUp);
 assert.equal(original.inWindow, false);
 f.info.maxNum = 4;
 await assert.rejects(f.manual(original.action.key), /方案已变化/);
 assert.equal(f.writes.length, 0);
 const next = await f.preview();
 assert.equal(next.action.giveUp, null);
 assert.equal(next.queue[0].from, null);
 assert.equal((await f.manual(next.action.key)).status, 'confirmed');
 assert.deepEqual(f.writes, [['ChallengeResFieldRequest',next.action.target.grid]]);
});

await test('手动放弃后目标变化，下一次确认补位，比例变化保留在途这一笔', async () => {
 const f = fieldUpgradeFixture();
 f.onRelease(() => { f.cities[1].guildIdx = 2; f.cities[2].guildIdx = 1; });
 const first = (await f.preview()).action;
 const pending = await f.manual(first.key);
 assert.equal(pending.status, 'pending');
 assert.match(pending.reason, /原目标已变化/);
 assert.deepEqual(f.writes, [['GiveUpResFieldRequest',first.giveUp.grid]]);
 f.settings.resources.fieldOccupyRatio = [1,0,0];
 const retry = await f.preview();
 assert.equal(retry.queue.length, 1);
 assert.equal(retry.pending.released, true);
 assert.equal(retry.action.giveUp, null);
 assert.equal(retry.action.target.type, 1);
 assert.equal(retry.action.target.cityId, 35);
 assert.equal((await f.manual(retry.action.key)).status, 'confirmed');
 assert.deepEqual(f.writes.at(-1), ['ChallengeResFieldRequest',retry.action.target.grid]);
 assert.equal(f.writes.length, 2);
});
function speedUpFixture(outcome = 'success') {
 const client = new EventEmitter(), player = {playerId:123,worldId:2002001001};
 const ledger = createUsageLedger('speed-up-test', {file:path.join(folder,'speed-up-'+(++seq)+'.json')});
 const settings = defaultSettings(), getSettings = () => settings;
 settings.resources.keepAccelerators = 2;
 const now = Math.floor(Date.now() / 1000);
 const building = {buildingId:'13农田',level:0,buildStartTime:now-20,buildFinishTime:now+590};
 let items = 7, rubies = 100;
 const writes = [];
 client.connected = true;
 client.request = async (request, _body, response) => {
  const replies = {OnWaterRequest:{building:[building]},AllItemRequest:{items:[{itemId:'加速器',num:items}]},AllResourceRequest:{list:[{res:4,amount:rubies}]}};
  assert(Object.hasOwn(replies,request));
  return protocol[response].decode(protocol[response].encode(replies[request]).finish());
 };
 client.sendWatch = async (request, body, {beforeSend}) => {
  assert.equal(request,'SpeedUpUpgradeBuildingRequest');
  assert(beforeSend());
  assert.deepEqual(protocol[request].decode(protocol[request].encode(body).finish()).speedUp.type,body.speedUp.type);
  writes.push(body.speedUp);
  if (outcome === 'rejected') throw Object.assign(Error('服务端拒绝'),{prompt:{},request});
  if (outcome === 'unknown') return;
  if (body.speedUp.type === 1) {
   rubies -= 15;
   Object.assign(building,{level:1,buildStartTime:0,buildFinishTime:0});
  } else {
   items -= body.speedUp.useNum;
   building.buildFinishTime -= body.speedUp.useNum * 60;
  }
 };
 return {settings,ledger,writes,
  quote:() => readBuildingSpeedUp(client,config,settings,ledger,building.buildingId),
  run:(quote, mode, maxCost, enabled=()=>true) => speedUpBuilding(client,config,player,ledger,getSettings,enabled,{...quote.target,mode,maxCost}),
 };
}
await test('单栋建筑可只读报价，钻石上限及加速器保留量经执行前校验', async () => {
 const f = speedUpFixture();
 const quote = await f.quote();
 assert.deepEqual(quote.diamondQuota,{used:0,limit:2000});
 assert.deepEqual(quote.acceleratorQuota,{stock:7,reserve:2,available:5});
 assert.deepEqual(quote.options,[{mode:'diamond',cost:15,reason:'钻石总开关已关闭'},{mode:'item',cost:5,reason:''}]);
 await assert.rejects(f.run(quote,'diamond',15),/钻石总开关/);
 await assert.rejects(f.run(quote,'item',4),/费用已变化/);
 await assert.rejects(f.run(quote,'item',5,()=>false),/账号连接已变化/);
 assert.equal(f.writes.length,0);
 assert.equal((await f.run(quote,'item',5)).status,'confirmed');
 assert.deepEqual(f.writes,[{type:2,useNum:5}]);
 await assert.rejects(f.run(quote,'item',5),/任务已变化/);
 assert.equal(f.writes.length,1);
 const reserved = speedUpFixture();
 reserved.settings.resources.keepAccelerators = 10;
 const unavailable = await reserved.quote();
 assert.deepEqual(unavailable.acceleratorQuota,{stock:7,reserve:10,available:0});
 assert.equal(unavailable.options[1].reason, '没有可用的加速器');
 const paid = speedUpFixture();
 paid.settings.resources.allowDiamonds = true;
 paid.settings.resources.diamondDailyLimit = 20;
 paid.ledger.confirm(paid.ledger.reserve({diamonds:6}));
 const paidQuote = await paid.quote();
 assert.deepEqual(paidQuote.diamondQuota,{used:6,limit:20});
 assert.equal(paidQuote.options[0].reason,'超过今日钻石额度');
 await assert.rejects(paid.run(paidQuote,'diamond',15),/今日钻石额度/);
 paid.settings.resources.diamondDailyLimit = 21;
 assert.equal((await paid.run(paidQuote,'diamond',15)).status,'confirmed');
 assert.deepEqual(paid.writes,[{type:1,useNum:0}]);
 assert.equal(paid.ledger.confirmedCounters().diamonds,21);
});
await test('建筑加速明确被拒释放占用，结果未知时拦截同一笔重发', async () => {
 const rejected = speedUpFixture('rejected');
 const rejectedQuote = await rejected.quote();
 await assert.rejects(rejected.run(rejectedQuote,'item',5),/服务端拒绝/);
 assert.equal(rejected.ledger.snapshot().uncertain,0);
 const unknown = speedUpFixture('unknown');
 const unknownQuote = await unknown.quote();
 assert.equal((await unknown.run(unknownQuote,'item',5)).status,'unknown');
 assert.equal(unknown.ledger.snapshot().uncertain,1);
 await assert.rejects(unknown.run(unknownQuote,'item',5),/上次操作.*待确认/);
 assert.equal(unknown.writes.length,1);
});
await test('页面和倒计时脚本可解析，旧总控区域消失，细项没有丢失',()=>{assert(!PAGE.includes('id="idle-master-controls"'));assert(PAGE.includes('data-idle-group="3"'));assert(PAGE.includes('不达最低经验或金币时自动换单'));assert(PAGE.includes('data-order-refresh-at'));for(const block of PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g))new Function(block[1]);});
console.log('订单与模块分工专项 '+count+'/'+count+' 通过');
