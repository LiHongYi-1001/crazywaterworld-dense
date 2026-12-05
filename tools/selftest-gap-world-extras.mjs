import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {loadProtocol} from '../src/proto.mjs';import {defaultSettings,createUsageLedger,validateSettings} from '../src/automation-settings.mjs';
import {serviceWorldExtra,readChipMine,readLimitedBoss} from '../src/world-extras.mjs';import {pendingPetrol} from '../src/dispatch-preview.mjs';import {fleetRecordReason} from '../src/fleet-availability.mjs';import {settleFleetSnapshot} from '../src/fleet-settlement.mjs';
import {capMinePreview,mineMiningWindow} from '../src/chip-mine-combat.mjs';
import {dispatchReservationReason,recordDispatchDemand,reserveDispatch} from '../src/fleet-availability.mjs';
import {forecastChipMine} from '../src/chip-mine-forecast.mjs';
import {runLoop,formatLoopStep} from '../src/loop.mjs';
import {rewardSchedule} from '../src/reward-schedule.mjs';
import {prepareUsageLedgerSQLite,activateUsageLedgerSQLite} from '../src/usage-ledger-migration.mjs';
import {closeSQLiteUsageStorage} from '../src/usage-ledger-sqlite.mjs';
const protocol=loadProtocol(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-world-extras-'));let total=0;const test=async(name,fn)=>{await fn();console.log('通过：'+name);total++;};
function setup(group='chipMine',sqlite=false){
 const settings=defaultSettings();Object.assign(settings[group],{enabled:true,fleetIds:['1远征船','2远征船'],dailyPetrolLimit:2000,dailyDispatchLimit:2});settings.chipMine.gridIds=['77'];
 const time=Math.floor(Date.now()/1000),player={playerId:'9007199254740993',worldId:group==='chipMine'?'2003001001':'2002001001',worldOpenTime:time-86400,guildId:'2002001001',scenarioId:1,level:50},table=data=>({data}),config={tables:{ModuleOpenCfg:table([{moduleId:'世界',playerLevel:18},{moduleId:'尾刀BOSS',playerLevel:18}]),GameplayOpenCfg:table([{gameplay:'芯片',openDays:[0,0,1,1]}]),WorldParamCfg:table([{paramName:'采集硅矿消耗汽油',paramValue:500},{paramName:'尾刀BOSS消耗汽油',paramValue:500},{paramName:'行军加速消耗',paramValue:30}]),'1_CityCfg':table([{id:1,guildIndex:1},{id:2,guildIndex:1},{id:3,guildIndex:2}]),'1_AttackCityConsumeCfg':table([{dist:0,cost:0.01}]),LimitedBossChallengeRewardCfg:table([{season:1,challengeTimes:1},{season:1,challengeTimes:3},{season:1,challengeTimes:5}])}};
 const fleets=[1,2].map(n=>({buildingId:n+'远征船',state:1,curGridIdx:0,targetGridIdx:0,treasureLootUid:0,durability:100,maxDura:100})),positions=[],reward={myRewardTimes:0,maxRewardTimes:3,rewardResetTime:time+3*86400},boss={bossId:1,gridIdx:88,todayStartTs:time-60,todayEndTs:time+3600,leftHp:'900719925474099300',maxHp:'9007199254740993000'},bossReward={myTroopsNum:0,myGotRewardLevel:0};
 const map={width:100,height:100,tileWidth:100,tileHeight:75,cityInfo:{1:{gridIdx:11},2:{gridIdx:87},3:{gridIdx:88}}};
 let ruby=1000,fuel=2000,writes=[],mode='',hook=null,reports=[];
 const pack=(name,body)=>protocol[name].decode(protocol[name].encode(body).finish());
 const client={connected:true,request:async name=>{
  if(name==='WorldInfoRequest')return{cities:[{id:1,guildIdx:1},{id:2,guildIdx:1},{id:3,guildIdx:2}],fleets:[]};
  if(name==='MyFleetsRequest')return pack('MyFleetsResponse',{fleets});
  if(name==='OnWaterRequest')return{building:fleets.map(f=>({buildingId:f.buildingId,level:1,fleet:{formation:{heroPositions:[{heroId:'已编队'}]}}}))};
  if(name==='AllResourceRequest')return{list:[{res:4,amount:ruby}]};
  if(name==='AllItemRequest')return{items:[{itemId:'汽油',num:fuel}]};
  if(name==='UniteWorldsPlanRequest')return{worldIds:[],matchMaking:false,executeTs:0};
  if(name==='ChipMineRewardRequest')return{rewardInfo:{...reward}};
  if(name==='ChipMineListRequest')return{chipMines:[{gridId:77,color:4,occupiedNum:positions.length,positionNum:3}]};
  if(name==='ChipMineRequest')return{occupiedNum:positions.length,positionNum:3,occupiedPositions:structuredClone(positions),rewardInfo:{...reward},fightTimes:0,maxFightTimes:10};
  if(name==='LimitedBossOpenRequest')return pack('LimitedBossOpenResponse',{activityStartTs:time-1000,activityEndTs:time+10000,bossInfo:boss,rewardInfo:bossReward,scheduleId:1});
  if(name==='LimitedBossInfoRequest')return pack('LimitedBossInfoResponse',{bossInfo:boss});throw Error('未声明读取 '+name);
 },sendWatch:async(name,body,options)=>{pack(name,body);hook?.();assert.equal(options.beforeSend(),true);writes.push({name,body});if(mode==='unknown')throw Error('连接中断');if(name==='LimitedBossGetRewardRequest'){bossReward.myGotRewardLevel=bossReward.myTroopsNum;return;}const f=fleets.find(f=>f.buildingId===((Array.isArray(body.buildingId)?body.buildingId[0]:body.buildingId)??body.fleetId??body.fleetBuildingIds?.[0]));if(name==='MoveFleetsToCityRequest'){Object.assign(f,{state:2,targetCityId:body.cityId,targetGridIdx:87});fuel-=76;return;}if(name==='SpeedUpFleetRequest'){f.moveEndTs-=60;ruby-=30;if(mode==='lostSpeed')throw Error('已加速但回包丢失');return;}if(name==='ChipMineRetreatRequest'){f.state=2;f.targetGridIdx=1;f.curGridIdx=0;f.chipWar={rewardTs:0};positions.length=0;}else{f.state=2;f.targetGridIdx=name==='ChipMineSendFleetRequest'?body.gridId:boss.gridIdx;fuel-=500;if(name==='LimitedBossSendFleetsRequest'){
  bossReward.myTroopsNum++;
  const moveStartTs=Math.floor((Date.now()+(client.serverClockOffsetMs||0))/1000);
  Object.assign(f,{startCityId:1,startGridIdx:11,moveStartTs,moveEndTs:moveStartTs+600});
 }}}};
 const file=path.join(dir,Math.random()+'.json');
 if(sqlite){fs.writeFileSync(file,JSON.stringify({version:1,accounts:{}}));prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);}
 const ledger=createUsageLedger('qa',{file});return{settings,player,config,client,ledger,file,fleets,positions,reward,boss,bossReward,writes,reports,time,mode:v=>mode=v,hook:v=>hook=v,fuel:v=>fuel=v,run:()=>serviceWorldExtra(client,config,player,{group,mapLoader:async()=>map,getSettings:()=>settings,ledger,enabled:()=>true,report:r=>reports.push(r)}).finally(()=>{if(group==='chipMine')client.serverClockOffsetMs=(client.serverClockOffsetMs??0)+601000;})};
}
function zeroBasedMine() {
 const f = setup();
 f.positions.push({index:0,player:{nickname:'现有占位',guildIdx:2}});
 return f;
}
await test('确认零基编号后按指定矿区与槽位派遣，预算限制到第二队',async()=>{const f=zeroBasedMine();await f.run();await f.run();await f.run();assert.equal(f.writes.length,2);assert.equal(f.writes[0].body.gridId,77);assert.equal(f.writes[0].body.index,1);assert.equal(f.ledger.snapshot().counters.chipMinePetrol,1000);});
await test('硅矿预览按现有顺序累计草稿次数和汽油，已经满的矿仍跳过',async()=>{
 const f=zeroBasedMine(), p=f.settings.chipMine, request=f.client.request;
 p.gridIds=['78','79','77'];
 f.client.request=async(name,body)=>{
  if(name==='ChipMineListRequest')return {chipMines:[77,78,79].map(gridId=>({gridId,color:4,positionNum:3,occupiedNum:gridId===79?3:1}))};
  const reply=await request(name,body);
  if(name!=='ChipMineRequest'||body.gridId!==79)return reply;
  return {...reply,occupiedNum:3,occupiedPositions:[0,1,2].map(index=>({index,player:{}}))};
 };
 for(const [dailyDispatchLimit,dailyPetrolLimit,reason] of [[1,500,'派遣次数不足'],[1,1000,'派遣次数不足'],[2,500,'可用汽油不足'],[2,1000,'']]) {
  Object.assign(p,{dailyDispatchLimit,dailyPetrolLimit});
  const candidates=await readChipMine(f.client,f.config,f.player,f.settings,f.ledger);
  const preview=capMinePreview(candidates,p,f.ledger);
  assert.deepEqual(candidates.actions.map(action=>action.grid),[78,77]);
  assert.deepEqual(preview.actions.map(action=>action.grid),reason?[78]:[78,77]);
  assert(preview.notes.some(note=>note.includes('矿区 79 已满')));
  if(reason)assert(preview.notes.some(note=>note.includes(reason)));
  assert.equal(preview.actions.flatMap(action=>action.costs).reduce((sum,cost)=>sum+cost.num,0),reason?500:1000);
  const forecast=forecastChipMine(preview,f.config,p,f.time);
  assert.equal(forecast.plannedDispatches,reason?1:2);
  assert.equal(forecast.petrol,reason?500:1000);
  assert.equal(forecast.times,0,'未知行军时间不能折成可确认的产奖');
  assert(forecast.rows.every(row=>row.reason==='行军时间待确认' && row.latestArrivalAt<f.reward.rewardResetTime));
 }
 assert.equal(f.writes.length,0);
 assert.deepEqual(f.ledger.keyRecords(),{});
});
await test('硅矿预测按回读和全账号次数截断，活动截止秒及撤回后不重复计奖',async()=>{
 const f=setup(), p=f.settings.chipMine, now=f.time, request=f.client.request;
 f.config.tables.ChipMineCfg={data:[
  {qualityIndex:4,name:'中等硅矿',reward:[['白芯片宝箱',5],['绿芯片宝箱',1],['蓝芯片宝箱',1]],probability:[10000,5400,2200]},
  {qualityIndex:5,name:'高等硅矿',reward:[['白芯片宝箱',5],['绿芯片宝箱',1],['蓝芯片宝箱',1],['紫芯片宝箱',1]],probability:[10000,6000,2700,300]},
 ]};
 f.reward.myRewardTimes=1;f.reward.rewardResetTime=now+1800;
 Object.assign(f.fleets[0],{state:5,curGridIdx:77,chipWar:{rewardTs:now+600}});
 f.positions.push({index:0,player:{fleetId:'1远征船',rewardTimes:0}});
 Object.assign(f.fleets[1],{state:2,targetGridIdx:80,moveStartTs:now-120,moveEndTs:now+300});
 f.client.request=async(name,body)=>{
  const reply=await request(name,body);
  if(name==='ChipMineListRequest')reply.chipMines.push({gridId:80,color:5,occupiedNum:0,positionNum:4});
  return reply;
 };
 const forecast=async end=>forecastChipMine(await readChipMine(f.client,f.config,f.player,f.settings,f.ledger),f.config,p,now,end);
 const full=await forecast();
 assert.deepEqual([full.remaining,full.times,full.points,full.finishAt,full.petrol],[2,2,32.7,now+1200,0]);
 assert.deepEqual(full.rows.map(row=>[row.status,row.firstAt,row.times]),[['在矿',now+600,1],['在途',now+1200,1]]);
 const early=await forecast(now+1200);
 assert.deepEqual([early.times,early.points,early.finishAt],[1,14.8,null]);
 assert.equal(early.rows[1].reason,'截止前来不及产奖');
 f.reward.myRewardTimes=0;p.recall=true;p.fleetReturnModes={'1远征船':'afterReward','2远征船':'never'};
 assert.deepEqual((await forecast()).rows.map(row=>row.times),[1,1]);
 f.positions[0].player.rewardTimes=1;
 const recalling=await forecast();
 assert.deepEqual([recalling.rows[0].status,recalling.rows[0].times,recalling.times,recalling.points],['拟撤回',0,1,17.9]);
 assert.equal(f.writes.length,0);
});
await test('硅矿预览按候选顺序去重，矿区不同的同编号槽位分别计入预算', () => {
 const f=setup(), p=f.settings.chipMine;
 Object.assign(p,{dailyDispatchLimit:2,dailyPetrolLimit:1000,dailyAttackLimit:2});
 const first={kind:'chipMineCombat',buildingId:'1远征船',grid:77,index:0,costs:[{id:'汽油',num:500}]};
 const second={...first,buildingId:'2远征船',grid:78};
 const actions=[first,{...first,grid:78},{...first,buildingId:'2远征船'},second];
 const state={world:f.player.worldId,actor:[f.player.worldId,f.player.playerId],cost:500,fuel:2000,
  maxFightTimes:10,fightTimes:0,actions,notes:[]};
 const preview=capMinePreview(state,p,f.ledger);
 assert.deepEqual(preview.actions,[first,second]);
 assert.equal(preview.actions.reduce((sum,row)=>sum+row.costs[0].num,0),1000);
 assert.deepEqual(preview.notes,[]);
 assert.equal(state.actions.length,4);
 p.dailyPetrolLimit=500;
 const limited=capMinePreview(state,p,f.ledger);
 assert.deepEqual(limited.actions,[first]);
 assert.deepEqual(limited.notes,['本次预览剩余可用汽油不足']);
 assert.deepEqual(f.ledger.keyRecords(),{});
 assert.deepEqual(f.writes,[]);
});
await test('服务器矿战次数耗尽不预占舰队，用户上限填零不另设上限', () => {
 const f=setup(), p=f.settings.chipMine;
 Object.assign(p,{dailyDispatchLimit:1,dailyPetrolLimit:500,dailyAttackLimit:0});
 const dispatch={kind:'chipMine',buildingId:'1远征船',grid:78,index:0};
 const state={world:f.player.worldId,actor:[f.player.worldId,f.player.playerId],cost:500,fuel:2000,
  maxFightTimes:10,fightTimes:10,actions:[{...dispatch,kind:'chipMineCombat',grid:77},dispatch],notes:[]};
 const preview=capMinePreview(state,p,f.ledger);
 assert.deepEqual(preview.actions,[dispatch]);
 assert.deepEqual(preview.notes,['本次预览剩余矿战次数不足']);
 assert.equal(capMinePreview({...state,fightTimes:0},p,f.ledger).actions[0].kind,'chipMineCombat');
 assert.deepEqual(f.writes,[]);
});
await test('追踪撤回的起点和意向矿位各只排一次，普通撤回仍可排入', () => {
 const f=setup(), p=f.settings.chipMine;
 Object.assign(p,{dailyDispatchLimit:2,dailyPetrolLimit:1000,dailyAttackLimit:1});
 const recall={kind:'chipMineRecall',buildingId:'1远征船',grid:77,index:0,intent:{grid:78,index:0,cost:500}};
 const next={kind:'chipMine',buildingId:'2远征船',grid:79,index:0};
 const plain={kind:'chipMineRecall',buildingId:'3远征船',grid:80,index:0};
 const actions=[recall,{...next,grid:78},{...next,grid:77},{...next,buildingId:'1远征船'},next,plain];
 const preview=capMinePreview({world:f.player.worldId,actor:[f.player.worldId,f.player.playerId],cost:500,fuel:2000,
  maxFightTimes:10,fightTimes:0,actions,notes:[]},p,f.ledger);
 assert.deepEqual(preview.actions,[recall,next,plain]);
 assert.deepEqual(preview.notes,[]);
 assert.deepEqual(f.writes,[]);
});
await test('硅矿预览将返航预留转入已排额度，普通撤回不占用派遣额度',async()=>{
 const f=setup(), p=f.settings.chipMine;
 Object.assign(p,{dailyDispatchLimit:1,dailyPetrolLimit:500,dailyAttackLimit:1});
 const uniqueKey='test-return', ticket=f.ledger.reserve({},{},{},{uniqueKey,details:{kind:'chipMineRecall',
  world:f.player.worldId,player:f.player.playerId,active:true,intent:{cost:500}}});
 f.ledger.confirm(ticket);
 const actions=[{kind:'chipMineCombat',returnKey:uniqueKey},{kind:'chipMineRecall'},{kind:'chipMine'}];
 const preview=capMinePreview({world:f.player.worldId,actor:[f.player.worldId,f.player.playerId],cost:500,fuel:2000,
  maxFightTimes:10,fightTimes:0,actions,notes:[]},p,f.ledger);
 assert.deepEqual(preview.actions,actions.slice(0,2));
 assert.deepEqual(preview.notes,['本次预览剩余派遣次数不足']);
 assert.ok(f.ledger.keyRecord(uniqueKey).details.active);
});
await test('硅矿合服预告不提前暂停，执行日结束后恢复派遣',async()=>{
 const f=zeroBasedMine(), request=f.client.request;
 const merge={worldIds:[f.player.worldId],matchMaking:true,executeTs:f.time+7200};
 f.client.request=(name,...args)=>name==='UniteWorldsPlanRequest'?Promise.resolve(merge):request(name,...args);
 const view=()=>readChipMine(f.client,f.config,f.player,f.settings,f.ledger);
 assert.ok((await view()).actions.length);
 merge.executeTs=f.time+1800;
 assert.match((await view()).reason,/合服/);
 const nextDay=(Math.floor((merge.executeTs+28800)/86400)+1)*86400-28800;
 f.client.serverClockOffsetMs=(nextDay-f.time)*1000;
 assert.ok((await view()).actions.length);
 assert.deepEqual(f.writes,[]);
});
function personalMine(f) {
 const request = f.client.request;
 f.settings.chipMine.minQuality = 3;
 f.client.request = async (name, ...args) => {
  if (name === 'ChipMineListRequest') return {chipMines:[{gridId:77,color:3,occupiedNum:51,positionNum:0}]};
  const reply = await request(name, ...args);
  return name === 'ChipMineRequest' ? {...reply,occupiedNum:51,positionNum:0} : reply;
 };
}
await test('初等矿总占用 51，本人明细为空，预览和挂机都选第一个个人矿位',async()=>{
 const f = setup(); personalMine(f);
 const preview = await readChipMine(f.client,f.config,f.player,f.settings,f.ledger);
 assert.deepEqual(preview.mines.map(mine=>[mine.capacity,mine.occupiedPositions.length]),[[3,0]]);
 assert.deepEqual(preview.actions.map(action=>action.index),[0]);
 assert.equal(f.writes.length,0);
 assert.deepEqual(f.ledger.keyRecords(),{});
 await f.run();
 assert.deepEqual(f.writes,[{name:'ChipMineSendFleetRequest',body:{gridId:77,index:0,fleetId:'1远征船'}}]);
});
await test('初等矿超过三个本人矿位时明确拦截，撤回后按本人矿位确认',async()=>{
 const f = setup(); personalMine(f);
 f.positions.push(...[9,15,32,40].map(index=>({index,player:{}})));
 const rejected = await readChipMine(f.client,f.config,f.player,f.settings,f.ledger);
 assert.match(rejected.reason,/矿区 77.*本人矿位明细有 4 条/);
 assert.deepEqual(rejected.actions,[]);
 f.settings.chipMine.recall = true;
 f.positions.splice(0,4,{index:40,player:{fleetId:'1远征船',rewardTimes:1}});
 Object.assign(f.fleets[0],{state:5,curGridIdx:77,chipWar:{rewardTs:123}});
 await f.run();
 assert.equal(f.writes[0]?.name,'ChipMineRetreatRequest');
 assert.equal(f.reports.at(-1)?.status,'confirmed');
});
await test('中等矿明细只有索引 2 到 15 时识别两个空位，派遣前发现目标变化则停派',async()=>{
 const f=setup(), request=f.client.request, gridId=70913, positionNum=16;
 const occupant=index=>({index,player:{nickname:'占位角色 '+index,guildIdx:2}});
 f.settings.chipMine.gridIds=[String(gridId)];
 f.positions.push(...Array.from({length:14},(_,i)=>occupant(i+2)));
 let changeOnReadback=false, reads=0;
 f.client.request=async(name,body)=>{
  if(name==='ChipMineListRequest')return {chipMines:[{gridId,color:4,positionNum,occupiedNum:f.positions.length}]};
  if(name==='ChipMineRequest'){
   assert.equal(body.gridId,gridId);
   if(changeOnReadback && ++reads===2)f.positions.push(occupant(0));
   return {...await request(name,body),positionNum};
  }
  return request(name,body);
 };
 const view=()=>readChipMine(f.client,f.config,f.player,f.settings,f.ledger);
 const preview=await view(), mine=preview.mines[0];
 assert.equal(mine.numberingVerified,true);
 assert.equal(mine.occupancyComplete,true);
 assert.deepEqual(mine.slotIndexes.filter(i=>!mine.occupiedPositions.some(row=>row.index===i)),[0,1]);
 assert.deepEqual([preview.actions[0].index,preview.actions[0].grid], [0,gridId]);
 assert.deepEqual(f.writes,[]);
 changeOnReadback=true;
 await f.run();
 assert.equal(reads,2);
 assert.deepEqual(f.writes,[]);
 assert.equal(Object.keys(f.ledger.keyRecords()).length,0);
 assert.match(f.reports.at(-1)?.reason,/派遣前目标或资源状态已变化/);
 assert.equal((await view()).actions[0].index,1);
});
await test('没有任何已占位的公共矿从索引 0 开始排空位',async()=>{
 const f=setup(), view=await readChipMine(f.client,f.config,f.player,f.settings,f.ledger);
 assert.deepEqual(view.mines[0].slotIndexes,[0,1,2]);
 assert.equal(view.actions[0].index,0);
 assert.deepEqual(f.writes,[]);
});
await test('公共矿局部占位仍可读取，明细不全或索引越界时手动及自动均停派',async()=>{
 for (const [occupiedNum, indexes, message] of [[2,[0],/公共矿占用数为 2，矿位明细有 1 条/],
   [1,[92],/公共矿位索引 92 越界/],[2,[0,3],/公共矿位索引 3 越界/],
   [2,[0,null],/部分公共矿位索引或占领者未同步/],[1,[-1],/部分公共矿位索引或占领者未同步/]]) {
  const f = setup(), request = f.client.request;
  f.positions.push(...indexes.map(index=>({index,player:{}})));
  f.client.request=async(name,...args)=>{
   const reply = await request(name,...args);
   return name === 'ChipMineRequest' ? {...reply,occupiedNum} : reply;
  };
  const preview = await readChipMine(f.client,f.config,f.player,f.settings,f.ledger);
    assert.equal(preview.mines[0].occupiedPositions.length,indexes.filter(i=>Number.isSafeInteger(i) && i>=0).length);
    assert.equal(preview.mines[0].occupancyComplete,false);
   assert.match(preview.notes.join(' '),/矿区 77/);
   assert.match(preview.notes.join(' '),message);
  assert.deepEqual(preview.actions,[]);
   const manual = await readChipMine(f.client,f.config,f.player,f.settings,f.ledger,{
     manual:{action:'dispatch',grid:77,index:1,displayIndex:1},
   });
   assert.deepEqual(manual.actions,[]);
   assert.match(manual.reason,message);
  await f.run();
   assert.match(f.reports[0]?.reason,message);
  assert.equal(f.writes.length,0);
 }
});
await test('公共矿重复索引仍拦截，零基空位用原始编号并保留在途预占',async()=>{
 const f = setup();
 f.positions.push({index:2,player:{nickname:'现有占位',guildIdx:2}});
 const view = (manual) => readChipMine(f.client,f.config,f.player,f.settings,f.ledger,{manual});
 const preview = await view();
 assert.deepEqual(preview.mines[0].slotIndexes,[0,1,2]);
 assert.equal(preview.actions[0].index,0);
 assert.equal(preview.mines[0].occupiedPositions[0].displayIndex,2);
 const manual = {action:'dispatch',grid:77,index:0,displayIndex:0};
 assert.equal((await view(manual)).actions[0].index,0);
 assert.match((await view({...manual,displayIndex:1})).reason,/索引待同步/);
 f.positions.push({...f.positions[0]});
 assert.match((await view()).reason,/索引 2 重复/);
 await f.run();
 assert.deepEqual(f.writes,[]);
 f.positions.pop();
 const eligible = (await view(manual)).actions[0];
 await serviceWorldExtra(f.client,f.config,f.player,{group:'chipMine',getSettings:()=>f.settings,ledger:f.ledger,
   enabled:()=>true,manual:{...manual,expected:eligible},report:row=>f.reports.push(row)});
 assert.deepEqual(f.writes[0],{name:'ChipMineSendFleetRequest',body:{gridId:77,index:0,fleetId:'1远征船'}});
 assert.match((await view(manual)).reason,/该矿位已预留/);
 await f.run();
 assert.deepEqual(f.writes[1],{name:'ChipMineSendFleetRequest',body:{gridId:77,index:1,fleetId:'2远征船'}});
});
await test('满矿、游戏奖励满或低品质不派遣，配置零日限允许',async()=>{for(const kind of ['full','reward','quality','limit']){const f=kind==='full'?setup():zeroBasedMine();if(kind==='full')f.positions.push(...[0,1,2].map(index=>({index,player:{nickname:'敌人',guildIdx:2}})));if(kind==='reward')f.reward.myRewardTimes=3;if(kind==='quality')f.settings.chipMine.minQuality=5;if(kind==='limit')f.settings.chipMine.dailyDispatchLimit=0;await f.run();assert.equal(f.writes.length,kind==='limit'?1:0,kind);}});
await test('未知派遣跨重建仍占用，不用另一舰队绕过',async()=>{const f=zeroBasedMine();f.mode('unknown');await f.run();f.mode('');await f.run();assert.equal(f.writes.length,1);assert.equal(pendingPetrol(f.ledger),500);assert.match(fleetRecordReason(f.ledger.keyRecords(),'1远征船',f.player.worldId),/待确认/);});
await test('共用汽油同时扣除采矿与蛞蝓未决额',async()=>{const f=zeroBasedMine();f.fuel(1200);f.ledger.reserve({limitedBossPetrol:500});f.ledger.reserve({chipMinePetrol:300});await f.run();assert.equal(pendingPetrol(f.ledger),800);assert.equal(f.writes.length,0);});
await test('读取门后撤销不发送并释放资源次数',async()=>{const f=zeroBasedMine();f.hook(()=>f.settings.chipMine={...f.settings.chipMine});await f.run();assert.equal(f.writes.length,0);assert.equal(f.ledger.snapshot().counters.chipMinePetrol,0);});
await test('只撤回所选本人矿舰，敌人fleetId缺失不使用昵称匹配',async()=>{const f=setup();Object.assign(f.settings.chipMine,{recall:true,recallAfterRewards:1});Object.assign(f.fleets[0],{state:3,curGridIdx:77,chipWar:{rewardTs:123}});f.positions.push({index:0,player:{fleetId:'1远征船',rewardTimes:1}},{index:1,player:{nickname:'1远征船',rewardTimes:9}});await f.run();assert.ok(f.writes.length,JSON.stringify(f.reports));assert.equal(f.writes[0].name,'ChipMineRetreatRequest');assert.deepEqual(f.writes[0].body,{fleetId:'1远征船'});});
const mineOccupied=f=>{
 Object.assign(f.fleets[0],{state:5,curGridIdx:77,chipWar:{rewardTs:f.time+30}});
 f.positions.push({index:0,player:{fleetId:'1远征船',rewardTimes:0}});
 return f;
};
const minuteText=n=>[Math.floor(n%1440/60),n%60].map(x=>String(x).padStart(2,'0')).join(':');
await test('多时段跨午夜和交叠按北京时钟触发，时段外未领首奖也只撤回',async()=>{
 const time=Date.parse('2026-12-05T23:30:00+08:00')/1000;
 const p={checkWindowEnabled:true,checkWindows:['22:00-01:00','00:45-02:00','10:00-12:00']};
 assert.equal(mineMiningWindow(p,time).open,true);
 assert.equal(mineMiningWindow(p,time).nextAt,Date.parse('2026-12-06T02:00:00+08:00')/1000);
 const f=mineOccupied(setup()),m=Math.floor((f.time+28800)%86400/60);
 Object.assign(f.settings.chipMine,{checkWindowEnabled:true,checkWindows:[minuteText(m+60)+'-'+minuteText(m+90)]});
 await f.run();
 assert.deepEqual(f.writes,[{name:'ChipMineRetreatRequest',body:{fleetId:'1远征船'}}]);
});
await test('只让位给有实际需求且排名更高的任务，配置预约不触发',async()=>{
 for(const mode of ['hold','lower','need']){
  const f=mineOccupied(setup());
  f.settings.worldBoss.enabled=true;
  f.settings.chipMine.fleetIds=['1远征船'];
  f.settings.chipMine.recallForPriority=true;
  f.settings.fleetDispatch.priority=mode==='lower'?['chipMine','worldBoss']:['worldBoss','chipMine'];
  if(mode==='hold')reserveDispatch(f.client,'worldBoss',['1远征船']);
  else recordDispatchDemand(f.client,'worldBoss',['1远征船']);
  await f.run();
  assert.equal(f.writes.length,mode==='need'?1:0,mode);
  if(mode==='need'){
   assert.equal(f.writes[0].name,'ChipMineRetreatRequest');
   assert.match(dispatchReservationReason(f.client,f.settings,'chipMine','1远征船'),/让位/);
   assert.equal(dispatchReservationReason(f.client,f.settings,'chipMine','2远征船'),'');
   recordDispatchDemand(f.client,'worldBoss',[]);
   assert.equal(dispatchReservationReason(f.client,f.settings,'chipMine','1远征船'),'');
  }
 }
});
await test('本人手动撤回不看首轮奖励、时段或维修预约，仍须确认本人矿位',async()=>{
 const f=mineOccupied(setup()), target={action:'recall',grid:77,fleetId:'1远征船'};
 f.settings.chipMine.enabled=false;
 reserveDispatch(f.client,'maintenance',['1远征船']);
 const view=await readChipMine(f.client,f.config,f.player,f.settings,f.ledger,{manual:target});
 assert.equal(view.actions[0]?.kind,'chipMineRecall');
 assert.equal(f.writes.length,0);
 await serviceWorldExtra(f.client,f.config,f.player,{group:'chipMine',getSettings:()=>f.settings,ledger:f.ledger,
  enabled:()=>true,manual:{...target,expected:view.actions[0]},report:r=>f.reports.push(r)});
 assert.deepEqual(f.writes,[{name:'ChipMineRetreatRequest',body:{fleetId:'1远征船'}}]);
});
await test('蛞蝓达五次停止新增，赛季奖励使用最近可用配置',async()=>{const f=setup('limitedBoss');f.bossReward.myTroopsNum=5;f.settings.limitedBoss.claimRewards=false;await f.run();assert.equal(f.writes.length,0);f.settings.limitedBoss.claimRewards=true;await f.run();assert.equal(f.writes[0].name,'LimitedBossGetRewardRequest');assert.equal(f.bossReward.myGotRewardLevel,5);});
await test('蛞蝓预部署时间和64位血量阈值精确比较',async()=>{const f=setup('limitedBoss');Object.assign(f.settings.limitedBoss,{mode:'lastStrike',lastHpPercent:5});await f.run();assert.equal(f.writes.length,0);f.boss.leftHp='450359962737049650';await f.run();assert.equal(f.writes.length,1);assert.equal(f.writes[0].name,'LimitedBossSendFleetsRequest');});
await test('蛞蝓尚未进入预部署时段与活动结束不派遣',async()=>{for(const kind of ['future','over']){const f=setup('limitedBoss');if(kind==='future'){f.boss.todayStartTs=f.time+600;f.boss.todayEndTs=f.time+3600;}else f.boss.todayEndTs=f.time-1;await f.run();assert.equal(f.writes.length,0);}});
await test('关闭模块后通用舰队结算仍释放已观察返航占用',async()=>{const f=zeroBasedMine();await f.run();const key=Object.keys(f.ledger.keyRecords())[0];assert.equal(f.ledger.keyRecords()[key].details.observed,true);Object.assign(f.fleets[0],{state:1,targetGridIdx:0,curGridIdx:0});settleFleetSnapshot(f.ledger,{worldId:f.player.worldId,fleets:f.fleets,now:f.time});assert.equal(fleetRecordReason(f.ledger.keyRecords(),'1远征船',f.player.worldId),'');});
await test('只读预览不写账本、不发送协议写请求',async()=>{const f=setup();const before=f.ledger.keyRecords();await readChipMine(f.client,f.config,f.player,f.settings,f.ledger);await readLimitedBoss(f.client,f.config,f.player,f.settings,f.ledger);assert.deepEqual(f.ledger.keyRecords(),before);assert.equal(f.writes.length,0);});
await test('新增开关默认关闭，非法矿区和未选择舰队拒绝保存',async()=>{const s=defaultSettings();assert.equal(s.chipMine.enabled,false);assert.equal(s.limitedBoss.enabled,false);validateSettings(s);s.chipMine.enabled=true;assert.throws(()=>validateSettings(s));s.chipMine.fleetIds=['1远征船'];s.chipMine.gridIds=['昵称'];assert.throws(()=>validateSettings(s));});
function readySpeed(sqlite=false){const f=setup('limitedBoss',sqlite);Object.assign(f.settings.limitedBoss,{tailSpeed:true,lastHpPercent:10,speedDailyLimit:2,dailyDiamondBudget:60});f.settings.resources.allowDiamonds=true;f.settings.resources.diamondDailyLimit=100;Object.assign(f.fleets[0],{state:2,targetGridIdx:f.boss.gridIdx,moveEndTs:f.time+600});const key='limited-boss:'+f.player.worldId+':test';const t=f.ledger.reserve({limitedBossPetrol:500},{},{},{uniqueKey:key,details:{kind:'limitedBoss',world:f.player.worldId,player:f.player.playerId,buildingId:'1远征船',grid:f.boss.gridIdx,active:true,observed:true}});f.ledger.confirm(t);return f;}
await test('尾刀加速只处理本工具已确认派遣，钻石与行军时间双回读',async()=>{const f=readySpeed();await f.run();assert.equal(f.writes[0].name,'SpeedUpFleetRequest');assert.equal(f.ledger.snapshot().counters.diamonds,30);assert.equal(f.ledger.snapshot().counters.limitedBossSpeed,1);await f.run();await f.run();assert.equal(f.writes.filter(w=>w.name==='SpeedUpFleetRequest').length,2);});
await test('入侵首领往返独立保留秒数，回程核对原路且可在本场结束后结算',async()=>{
 const f=setup('limitedBoss'), p=f.settings.limitedBoss, fleet=f.fleets[0];
 Object.assign(p,{dailyDispatchLimit:1,claimRewards:false,speed:true,speedAfterMinutes:0,speedTargetSeconds:650,
   speedDailyLimit:3,dailyDiamondBudget:90,returnTargetSeconds:400});
 Object.assign(f.settings.resources,{allowDiamonds:true,diamondDailyLimit:90});
 const preview=async()=> (await readLimitedBoss(f.client,f.config,f.player,f.settings,f.ledger)).actions.filter(x=>x.kind==='limitedBossSpeed');
 const speeds=()=>f.writes.filter(x=>x.name==='SpeedUpFleetRequest');
 await f.run();
 const departure=Object.values(f.ledger.keyRecords()).find(row=>row.details.kind==='limitedBoss');
 assert.equal(departure.details.moveStartTs,fleet.moveStartTs);
 assert.equal(departure.details.startGridIdx,11);
 assert.deepEqual(await preview(),[],'去程达到保留秒数');
 Object.assign(p,{speed:false,returnSpeedUp:true});
 assert.deepEqual(await preview(),[],'回程授权不能加速去程');
 Object.assign(p,{speed:true,returnSpeedUp:false,speedTargetSeconds:120});
 assert.equal((await preview())[0].returning,false);
 await f.run();
 assert.equal(speeds().length,1);

 const returnStart=departure.details.moveStartTs+10;
 f.client.serverClockOffsetMs=12_000;
 f.boss.todayEndTs=f.time+5;
 f.boss.leftHp='0';
 Object.assign(fleet,{startGridIdx:f.boss.gridIdx,targetGridIdx:11,targetCityId:1,moveStartTs:returnStart,moveEndTs:returnStart+310});
 assert.deepEqual(await preview(),[],'去程授权不能加速回程');
 Object.assign(p,{speed:false,returnSpeedUp:true});
 assert.deepEqual(await preview(),[],'回程达到自己的保留秒数');
 p.returnTargetSeconds=140;
 fleet.targetGridIdx=87;
 assert.deepEqual(await preview(),[],'回程终点与原出发点不同');
 fleet.targetGridIdx=11;
 fleet.moveStartTs=0;
 assert.deepEqual(await preview(),[],'回程起始时刻缺失');
 fleet.moveStartTs=returnStart;
 const [action]=await preview();
 assert.equal(action.returning,true);
 assert.equal(action.targetSeconds,140);
 f.mode('lostSpeed'); await f.run();
 assert.equal(speeds().length,2);
 assert.equal(f.ledger.pendingCounters().diamonds,30);
 f.mode(''); await f.run();
 assert.equal(speeds().length,2);
 assert.equal(f.ledger.confirmedCounters().limitedBossSpeed,2);
 assert.equal(f.ledger.confirmedCounters().limitedBossDiamonds,60);
});
await test('未知加速保留全局与专项钻石，下一轮不换舰绕过',async()=>{const f=readySpeed();f.mode('unknown');await f.run();f.mode('');await f.run();assert.equal(f.writes.length,1);assert.equal(f.ledger.pendingCounters().diamonds,30);});
await test('加速必须同时获得总授权、专项额度、余额保留和本场派遣凭据',async()=>{for(const kind of ['global','budget','reserve','evidence']){const f=readySpeed();f.settings.limitedBoss.dailyDispatchLimit=1;f.ledger.confirm(f.ledger.reserve({limitedBossDispatches:1}));if(kind==='global')f.settings.resources.allowDiamonds=false;if(kind==='budget')f.settings.limitedBoss.dailyDiamondBudget=29;if(kind==='reserve')f.settings.resources.diamondThreshold=980;if(kind==='evidence'){const key=Object.keys(f.ledger.keyRecords())[0];f.ledger.updateKeyDetails(key,{...f.ledger.keyRecords()[key].details,grid:999});}await f.run();assert.equal(f.writes.length,0,kind);}});
await test('读取门后撤销钻石总权限不发加速并释放预留',async()=>{const f=readySpeed();f.hook(()=>f.settings.resources.allowDiamonds=false);await f.run();assert.equal(f.writes.length,0);assert.equal(f.ledger.pendingCounters().diamonds??0,0);assert.equal(f.ledger.snapshot().counters.limitedBossSpeed,0);});
await test('预部署窗口从硅矿只召回已获奖励的所选本人舰队',async()=>{const f=setup('limitedBoss');f.settings.limitedBoss.recallMines=true;f.boss.todayStartTs=f.time+120;Object.assign(f.fleets[0],{state:3,curGridIdx:77,chipWar:{rewardTs:123}});f.positions.push({index:0,player:{fleetId:'1远征船',rewardTimes:1}});await f.run();assert.equal(f.writes[0].name,'ChipMineRetreatRequest');assert.equal(f.writes[0].body.fleetId,'1远征船');const g=setup('limitedBoss');g.settings.limitedBoss.recallMines=true;g.boss.todayStartTs=g.time+120;Object.assign(g.fleets[0],{state:3,curGridIdx:77,chipWar:{rewardTs:123}});g.positions.push({index:0,player:{fleetId:'1远征船',rewardTimes:0}});g.settings.limitedBoss.dailyDispatchLimit=0;await g.run();assert.equal(g.writes.length,0);});
await test('蛞蝓反复模式每场及每舰上限独立，零不额外设限',async()=>{const f=setup('limitedBoss');Object.assign(f.settings.limitedBoss,{mode:'repeat',perSceneLimit:2,perFleetSceneLimit:1,dailyDispatchLimit:10,dailyPetrolLimit:5000,claimRewards:false});await f.run();await f.run();assert.equal(f.writes.length,2);for(const fleet of f.fleets)Object.assign(fleet,{state:1,curGridIdx:0,targetGridIdx:0});await f.run();await f.run();assert.equal(f.writes.length,2);const g=setup('limitedBoss');g.settings.limitedBoss.mode='repeat';g.settings.limitedBoss.claimRewards=false;await g.run();assert.equal(g.writes.length,1);});
await test('预部署只选实时本盟最近城并核算行军，不提前攻打BOSS',async()=>{const f=setup('limitedBoss');f.boss.todayStartTs=f.time+120;Object.assign(f.settings.limitedBoss,{predeploy:true,claimRewards:false});await f.run();assert.equal(f.writes[0].name,'MoveFleetsToCityRequest');assert.equal(f.writes[0].body.cityId,2);assert.equal(f.ledger.snapshot().counters.limitedBossPetrol,76);const key=Object.keys(f.ledger.keyRecords()).find(k=>k.startsWith('limited-stage:'));assert.equal(f.ledger.keyRecords()[key].details.active,true);Object.assign(f.fleets[0],{state:1,cityId:2,curGridIdx:0,targetGridIdx:0,targetCityId:0});settleFleetSnapshot(f.ledger,{worldId:f.player.worldId,fleets:f.fleets});assert.equal(f.ledger.keyRecords()[key].details.active,false);const g=setup('limitedBoss');g.boss.todayStartTs=g.time+120;await g.run();assert.equal(g.writes.length,0);});
await test('预部署读取门跨过开战时刻取消移动，未发送才释放预算',async()=>{const f=setup('limitedBoss');f.boss.todayStartTs=f.time+120;f.settings.limitedBoss.predeploy=true;f.hook(()=>{f.client.serverClockOffsetMs=180000;});await f.run();assert.equal(f.writes.length,0);assert.equal(f.ledger.snapshot().counters.limitedBossPetrol,0);});
await test('已实际加速但回包丢失，后续核对目标时刻和钻石实扣再写入 SQLite',async()=>{
 const f=readySpeed(true);
 try{
  f.mode('lostSpeed');await f.run();assert.equal(f.ledger.pendingCounters().diamonds,30);
  f.mode('');await f.run();assert.equal(f.writes.length,1);assert.equal(f.ledger.pendingCounters().diamonds??0,0);
  const [event]=f.ledger.consumptionEvents({scope:'diamond'}).filter(row=>row.phase==='confirmed');
  assert.match(event.business.label,/入侵首领.*去程加速/);
  assert.equal(event.playerId,f.player.playerId);
  assert.deepEqual(event.business.actualCost,{id:'RUBY',count:30});
  assert.equal(event.business.balanceAfter,970);
 }finally{closeSQLiteUsageStorage(f.file);}
});
await test('硅矿快捷派遣只按预览的空位和队伍，自动开关保持关闭', async () => {
  const f = zeroBasedMine(), target = { action:'dispatch', grid:77, index:1, displayIndex:1 };
  Object.assign(f.settings.chipMine, { enabled:false, fleetIds:[] });
  const preview = await readChipMine(f.client, f.config, f.player, f.settings, f.ledger, { manual:target });
  assert.equal(preview.actions.length, 2);
  assert.equal(f.writes.length, 0);
  const manual = { ...target, expected:preview.actions[1] };
  const run = () => serviceWorldExtra(f.client, f.config, f.player, { group:'chipMine', manual,
    getSettings:() => f.settings, ledger:f.ledger, enabled:() => true, report:row => f.reports.push(row) });
  f.positions.push({ index:1, player:{ nickname:'后来到达的玩家', guildIdx:2 } });
  await run(); assert.equal(f.writes.length, 0);
  f.positions.pop();
  await run(); await run();
  assert.deepEqual(f.writes, [{ name:'ChipMineSendFleetRequest', body:{ gridId:77, index:1, fleetId:'2远征船' } }]);
  assert.equal(f.ledger.snapshot().counters.chipMinePetrol, 500);
  assert.equal(f.settings.chipMine.enabled, false);
});
await test('硅矿快捷撤回必须同队同矿，尚无首奖也能撤回', async () => {
  const f = setup(), target = { action:'recall', grid:77, fleetId:'1远征船' };
  f.settings.chipMine.enabled = false;
  Object.assign(f.fleets[0], { state:5, curGridIdx:77, chipWar:{ rewardTs:f.time+100 } });
  f.positions.push({ index:0, player:{ fleetId:'1远征船', rewardTimes:0 } });
  const read = () => readChipMine(f.client,f.config,f.player,f.settings,f.ledger,{ manual:target });
  assert.equal((await read()).actions.length,1);
  const ready = await read();
  assert.equal(ready.actions.length, 1);
  await serviceWorldExtra(f.client,f.config,f.player,{ group:'chipMine', getSettings:() => f.settings,
    ledger:f.ledger, enabled:() => true, manual:{ ...target, expected:ready.actions[0] }, report:row => f.reports.push(row) });
  assert.deepEqual(f.writes,[{name:'ChipMineRetreatRequest',body:{fleetId:'1远征船'}}]);
});
await test('公共矿稀疏占位可核对本人撤回，缺明细的回读仍保留待确认', async () => {
  for (const completeAfter of [true,false]) {
    const f = setup(), request = f.client.request;
    const target = { action:'recall', grid:77, fleetId:'1远征船' };
    Object.assign(f.fleets[0],{state:5,curGridIdx:77,chipWar:{rewardTs:f.time+100}});
    f.positions.push({index:92,player:{fleetId:'1远征船',rewardTimes:1}});
    f.client.request = async (name,...args) => {
      const reply = await request(name,...args);
      return name === 'ChipMineRequest' && !(completeAfter && f.writes.length) ? {...reply,occupiedNum:2} : reply;
    };
    const preview = await readChipMine(f.client,f.config,f.player,f.settings,f.ledger,{manual:target});
    assert.equal(preview.actions[0]?.index,92);
    await serviceWorldExtra(f.client,f.config,f.player,{group:'chipMine',getSettings:()=>f.settings,ledger:f.ledger,
      enabled:()=>true,manual:{...target,expected:preview.actions[0]},report:row=>f.reports.push(row)});
    assert.deepEqual(f.writes,[{name:'ChipMineRetreatRequest',body:{fleetId:'1远征船'}}]);
    assert.equal(f.reports.at(-1)?.status,completeAfter ? 'confirmed' : 'unknown');
  }
});
await test('未开放入侵按角色间隔复查，只记一次等待，开放后的超时保留错误', async () => {
  const f = setup('limitedBoss'), realNow = Date.now, started = Date.now();
  let now = started;
  const read = f.client.request, probes = [], steps = [];
  f.player.level = 11;
  Object.assign(f.settings.loop, { world:false, dailies:false, tasks:false, heroes:false, unavailableCheckMinutes:30 });
  const old = structuredClone(f.settings);
  delete old.loop.unavailableCheckMinutes;
  assert.equal(validateSettings(old).loop.unavailableCheckMinutes, 20);
  f.client.request = async (name, ...args) => {
    if (name === 'LimitedBossOpenRequest') {
      probes.push(now - started);
      throw Error('首领查询超时');
    }
    return read(name, ...args);
  };
  try {
    Date.now = () => now;
    await runLoop(f.client, protocol, {
      config:f.config, player:f.player, getSettings:() => f.settings, usageLedger:f.ledger,
      isEnabled:() => false, allowMutate:true, everyMs:60000, rounds:32,
      sleep:async ms => { now += ms; },
      onStep:entry => { if (entry.taskKey === 'limitedBoss.enabled') steps.push(entry); },
      onRound:({round}) => {
        if (round === 1) assert.equal(rewardSchedule(f.client).nextCheck('limitedBoss.enabled'), Math.floor(started/1000) + 1800);
        if (round === 31) f.player.level = 18;
      },
    });
    assert.equal(steps.filter(row => row.unavailable && row.journal).length, 1);
    assert.equal(steps.filter(row => row.unavailable).length, 2, '到期仍锁定时续排，重复日志被抑制');
    assert.match(formatLoopStep(steps[0]), /达到 18 级开放.*下次复查/);
    assert.deepEqual(probes, [], '第二次排期内即使升级也等本次复查');
    now = started + 3600000;
    await runLoop(f.client, protocol, {
      config:f.config, player:f.player, getSettings:() => f.settings, usageLedger:f.ledger,
      isEnabled:() => false, allowMutate:true, rounds:1, onStep:entry => {
        if (entry.taskKey === 'limitedBoss.enabled') steps.push(entry);
      },
    });
    assert.deepEqual(probes, [3600000]);
    assert.equal(steps.at(-1).skipped, undefined);
    assert.match(formatLoopStep(steps.at(-1)), /失败.*首领查询超时/);
    assert.equal(f.writes.length, 0);
  } finally { Date.now = realNow; }
});
await test('确认的活动开放时间优先，排期与等待记录按角色隔离', () => {
  const first = rewardSchedule({}), second = rewardSchedule({}), now = first.now();
  first.setUnavailableInterval(30);
  assert.equal(first.deferUnavailable('limitedBoss.enabled','活动未开放',now+300).nextCheck,now+300);
  assert.equal(first.due('limitedBoss.enabled'),false);
  assert.equal(second.due('limitedBoss.enabled'),true);
  assert.equal(first.deferUnavailable('limitedBoss.enabled','活动未开放').first,false);
  first.setUnavailableInterval(10);
  assert.equal(first.nextCheck('limitedBoss.enabled'),now+600);
  first.observe('limitedBoss.enabled','已开放','ok');
  assert.equal(first.due('limitedBoss.enabled'),true);
});
await test('积分赛累计和战令按等级或明确未解锁排期，普通错误照常记录', async () => {
  for (const kind of ['level', 'locked', 'closed', 'timeout']) {
    const f = setup(), realNow = Date.now;
    let now = Date.now(), reads = 0;
    f.settings.chipMine.enabled = false;
    Object.assign(f.settings.loop, { world:false, dailies:false, tasks:false, heroes:false, unavailableCheckMinutes:30 });
    f.player.level = kind === 'level' ? 17 : 50;
    f.config.tables.ModuleOpenCfg.data.push({ moduleId:'跨服积分赛', playerLevel:25 });
    const base = f.client.request, notices = [], keys = ['leagueCollect','leaguePassRewards'];
    f.client.request = async (name, ...args) => {
      if (name !== 'LeagueInfoRequest') return base(name, ...args);
      reads++;
      if (kind === 'locked') throw Object.assign(Error('server prompt: feature locked'), {
        request:name, prompt:{ args:['feature locked'] },
      });
      if (kind === 'closed') throw Object.assign(Error('server prompt: ACTIVITY_NOT_OPEN'), {
        request:name, prompt:{ prompt:protocol.Prompt.ACTIVE_NOT_OPEN },
      });
      throw Error('积分赛读取超时');
    };
    try {
      Date.now = () => now;
      await runLoop(f.client, protocol, { config:f.config, player:f.player, getSettings:()=>f.settings, usageLedger:f.ledger,
        allowMutate:true, isEnabled:key=>keys.includes(key), rounds:3, everyMs:60000,
        sleep:async ms=>{ now += ms; }, onStep:entry=>{ if (keys.includes(entry.taskKey)) notices.push(entry); },
      });
      assert.equal(reads, kind === 'level' ? 0 : kind === 'timeout' ? 6 : 2, kind);
      if (kind === 'timeout') assert.equal(notices.filter(row=>!row.skipped && row.error?.includes('超时')).length,6);
      else {
        assert.deepEqual(notices.filter(row=>row.journal && row.unavailable).map(row=>row.taskKey),keys);
        for (const key of keys) assert.equal(rewardSchedule(f.client).due(key),false);
      }
      assert.equal(f.writes.length,0);
    } finally { Date.now = realNow; }
  }
});
await test('贸易港区分等级未开与本轮无货，复查前不读取船只', async () => {
  const f = setup('cargo'), realNow = Date.now, start = Date.now();
  let now = start;
  f.player.level = 10;
  f.config.tables.CargoUnlockCfg = {data:[{playerLevel:12}]};
  f.settings.factory.demandPriority = [];
  Object.assign(f.settings.loop,{world:true,tasks:false,dailies:false,heroes:false,unavailableCheckMinutes:2});
  const reads = [], reports = [], originalRead = f.client.request;
  f.client.request = async (name,...args) => {
    if (name === 'CargoShipsRequest') { reads.push(now - start); return {ship:[]}; }
    return originalRead(name,...args);
  };
  try {
    Date.now = () => now;
    await runLoop(f.client,protocol,{config:f.config,player:f.player,getSettings:()=>f.settings,usageLedger:f.ledger,
      isEnabled:key=>key==='cargo',allowMutate:true,rounds:3,everyMs:60000,sleep:async ms=>{now+=ms;},
      onRound:({round})=>{if(round===1)f.player.level=12;},
      onStep:entry=>{if(entry.taskKey==='cargo')reports.push(entry);},
    });
    assert.deepEqual(reads,[120000]);
    assert.equal(reports.length,2);
    assert.match(reports[0].reason,/12 级开放/);
    assert.equal(reports[0].journal,true);
    assert.match(reports[1].reason,/暂无可交付或领取/);
    assert.equal(reports[1].skipped,true);
    assert.equal(f.writes.length,0);
  } finally {Date.now=realNow;}
});
console.log(total+'组世界专项通过');
