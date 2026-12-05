// 实时地图只读表达：时间位置推算、官方默认名称、汽油记账和城战数据。
import assert from 'node:assert/strict';import vm from 'node:vm';
import {mapMotionPosition,mapPosition} from '../src/world-map-geometry.mjs';
import {invalidateWorldOverviewDisplay,readWorldOverview,readWorldOverviewDisplay} from '../src/world-overview.mjs';
import { readChipMineChoices, readChipMineOverview } from '../src/chip-mine-overview.mjs';
import {commentsEighteenFixture} from './fixtures/comments-eighteen.mjs';
import {PAGE} from '../src/page.mjs';
let count=0;const test=async(name,fn)=>{await fn();count++;console.log('通过：'+name);};
const ledger={keyRecords:()=>({}),snapshot:()=>({day:'2026-11-04',counters:{treasurePetrol:8000,treasureRepairPetrol:4000,cityWarPetrol:5000,radarPetrol:1000,worldBossPetrol:300}}),confirmedCounters:()=>({treasurePetrol:6000,treasureRepairPetrol:2000,cityWarPetrol:5000,radarPetrol:1000,worldBossPetrol:300}),pendingCounters:()=>({treasurePetrol:2000,treasureRepairPetrol:2000})};
await test('行军中点按时间推算；开始前不倒走，到时只标待同步不假报已抵达',()=>{
 const p={x:0,y:0,motion:{start:{x:0,y:10},end:{x:100,y:30},startAt:100,endAt:290}};
 assert.deepEqual(mapMotionPosition(p,195),{x:50,y:20,estimated:true,progress:.5,remaining:95,awaitingSync:false});assert.equal(mapMotionPosition(p,50).progress,0);assert.equal(mapMotionPosition(p,300).remaining,0);assert.equal(mapMotionPosition(p,300).awaitingSync,true);
 assert.equal(mapMotionPosition({...p,motion:{...p.motion,endAt:100}},150).estimated,false);
});
await test('空联盟名按游戏出生主城取名，不再使用联盟2/4；有自定义名时保留',async()=>{
 const f=await commentsEighteenFixture();const cities=f.config.tables['1_CityCfg'].data;
 for(const id of [3,4])f.responses.WorldInfoRequest.cities.push({id:cities.find(c=>c.guildIndex===id).id,guildIdx:id,battlePoints:[],attackFleetNum:0,defenceFleetNum:0});
 f.responses.AllGuildAbstractionRequest.guilds=[{id:1001,name:'自定义联盟'},{id:1002},{id:1003,name:'青玄'},{id:1004}];
 const d=await readWorldOverview(f.client,f.config,f.player,f.settings,ledger,{mapLoader:async()=>f.map});assert.equal(d.owners.find(o=>o.id===2).name,'铁锈湾');assert.equal(d.owners.find(o=>o.id===4).name,'风栖港');assert.match(d.owners.find(o=>o.id===1).name,/自定义联盟/);
});
await test('世界概览合并重复读取，推送只刷新动态状态，手动刷新和操作核对仍读取联盟名称',async()=>{
 const f=await commentsEighteenFixture(),session={client:f.client,player:f.player,generation:1};
 const mapLoader=async()=>f.map;
 const load=(options={})=>readWorldOverviewDisplay(session,f.config,f.settings,ledger,{mapLoader,...options});
 const reads=name=>f.reads.filter(row=>row.name===name).length;
 f.responses.AllGuildAbstractionRequest.guilds=[{id:1001,name:'联盟旧名'}];
 const [first,same]=await Promise.all([load(),load()]);
 assert.equal(first,same);assert.equal(reads('WorldInfoRequest'),1);assert.equal(reads('AllGuildAbstractionRequest'),1);
 assert.equal(await load(),first);assert.equal(reads('WorldInfoRequest'),1);
 f.responses.MyFleetsRequest.fleets[0].durability=1900;
 f.responses.AllGuildAbstractionRequest.guilds[0].name='联盟新名';
 invalidateWorldOverviewDisplay(session);
 const updated=await load();
 assert.equal(updated.fleets[0].durability,1900);assert.match(updated.owners[0].name,/联盟旧名/);
 assert.equal(reads('WorldInfoRequest'),2);assert.equal(reads('AllGuildAbstractionRequest'),1);
 assert.match((await load({force:true})).owners[0].name,/联盟新名/);
 assert.equal(reads('WorldInfoRequest'),3);assert.equal(reads('AllGuildAbstractionRequest'),2);
 await readWorldOverview(f.client,f.config,f.player,f.settings,ledger,{mapLoader});
 assert.equal(reads('WorldInfoRequest'),4);assert.equal(reads('AllGuildAbstractionRequest'),3);
});

await test('世界概览账号重连、范围变更和不完整响应均无旧快照复用',async()=>{
 const f=await commentsEighteenFixture(),session={client:f.client,player:f.player,generation:1};
 const mapLoader=async()=>f.map;
 const load=(options={})=>readWorldOverviewDisplay(session,f.config,f.settings,ledger,{mapLoader,...options});
 f.fail.add('WorldInfoRequest');
 assert.equal((await load()).layers.cities,'未同步');
 f.fail.clear();
 assert.equal((await load()).layers.cities,'已同步');
 await assert.rejects(load({current:()=>false}),/账号已切换/);
 f.client.connectionEpoch=1;
 const next=await load({run:async work=>{
  const data=await work();f.client.connectionEpoch=2;return data;
 }}).catch(error=>error);
 assert.match(next.message,/账号已切换/);
 f.responses.AllGuildAbstractionRequest.guilds=[{id:1001,name:'新连接联盟'}];
 const refreshed=await load();assert.match(refreshed.owners[0].name,/新连接联盟/);
 const differentSettings=await load({settingsRevision:'new-settings'});
 assert.notEqual(refreshed,differentSettings);
 assert.equal(f.reads.filter(row=>row.name==='WorldInfoRequest').length,5);
});
await test('同区服复用底图，并从新快照更新资源田归属',async()=>{
 const f=await commentsEighteenFixture();
 let gridReads=0;
 const map={...f.map,fieldAt(grid){gridReads++;return f.map.fieldAt(grid);}};
 const load=(player=f.player)=>readWorldOverview(f.client,f.config,player,f.settings,ledger,{mapLoader:async()=>map});
 const first=await load(), field=first.points.find(row=>row.layer==='fields'), initialReads=gridReads;
 assert(field&&initialReads>0);
 assert.match(field.detail,/归属未同步/);
 f.responses.MyResFieldsRequest.info.fields=[{gridIdx:field.grid}];
 const second=await load();
 assert.equal(gridReads,initialReads);
 assert.match(second.points.find(row=>row.key===field.key).detail,/本人已占领/);
 const other=await load({...f.player,worldId:'2002999999'});
 assert.equal(other.worldId,'2002999999');
 assert(gridReads>initialReads);
});
await test('本日耗油合入资源地，不重复加巨轮维修，未决费用单列',async()=>{
 const f=await commentsEighteenFixture();
 const withFields={...ledger,confirmedCounters:()=>({...ledger.confirmedCounters(),resourceFieldPetrol:600}),
  pendingCounters:()=>({...ledger.pendingCounters(),resourceFieldPetrol:300})};
 const d=await readWorldOverview(f.client,f.config,f.player,f.settings,withFields,{mapLoader:async()=>f.map});
 assert.equal(d.fuelUsage.confirmed,12900);assert.equal(d.fuelUsage.pending,2300);assert.equal(d.fuelUsage.stock,99999);
 assert.deepEqual(d.fuelUsage.activities.find(row=>row.name==='资源地占领'),{name:'资源地占领',confirmed:600,pending:300});
});
await test('舰队归队位置和待确认派遣限制分开显示',async()=>{
 const f=await commentsEighteenFixture();
 const home={buildingId:'1远征船',state:1,curGridIdx:0,targetGridIdx:0,durability:1000,maxDura:1000};
 f.responses.MyFleetsRequest={fleets:[home]};
 const pending={...ledger,keyRecords:()=>({['resource-field-send:'+f.player.worldId+':20']:{
   confirmed:false,details:{kind:'resourceFieldDispatch',buildingId:home.buildingId,grid:20},
 }})};
 const view=await readWorldOverview(f.client,f.config,f.player,f.settings,pending,{mapLoader:async()=>f.map});
 assert.equal(view.fleets[0].state,'主城空闲');
 assert.equal(view.fleets[0].dispatchNote,'占田结果待核对');
 assert.equal(view.fleets[0].task,'空闲');
});
await test('世界地图按矿区格位标记硅矿，区分个人与公共矿位，只读矿区列表',async()=>{
 const f=await commentsEighteenFixture(), player={...f.player,worldId:'2003001001'};
 const mines=[{gridId:76690,color:3,positionNum:0,occupiedNum:10},
  {gridId:70913,color:4,positionNum:16,occupiedNum:16},{gridId:82432,color:5,positionNum:7,occupiedNum:7}];
 f.responses.ChipMineListRequest={chipMines:mines};
 const load=(role=player)=>readWorldOverview(f.client,f.config,role,f.settings,ledger,{mapLoader:async()=>f.map});
 const view=await load(), points=view.points.filter(point=>point.layer==='chipMine');
 assert.deepEqual(points.map(point=>[point.grid,point.x,point.y]),mines.map(mine=>{
  const position=mapPosition(f.map,mine.gridId);
  return [mine.gridId,position.x,position.y];
 }));
 assert.deepEqual(points.map(point=>point.name),['初等硅矿','中等硅矿','高等硅矿']);
 assert.match(points[0].detail,/个人矿位$/);
 assert.match(points[1].detail,/公共矿位 · 空位 0\/16$/);
 assert.equal(view.layers.chipMine,'已同步');
 assert.deepEqual(f.reads.filter(row=>row.name.startsWith('ChipMine')).map(row=>row.name),['ChipMineListRequest']);

 f.responses.ChipMineListRequest.chipMines=[...mines,mines[1],{gridId:f.map.width*f.map.height,color:4}];
 const partial=await load();
 assert.deepEqual(partial.points.filter(point=>point.layer==='chipMine').map(point=>point.grid),[76690,82432]);
 assert.equal(partial.layers.chipMine,'部分硅矿点位未同步');
 f.reads.length=0;
 const closed=await load({...player,level:1});
 assert.equal(closed.points.some(point=>point.layer==='chipMine'),false);
 assert.equal(f.reads.some(row=>row.name.startsWith('ChipMine')),false);
});
await test('硅矿概览独立读取全部矿区，逐矿串行，冲突联盟回退主城并保留真实倒计时', async () => {
 const now=Math.floor(Date.now()/1000), rewardInfo={myRewardTimes:8,maxRewardTimes:36,rewardResetTime:now+7200};
 const player={level:42,worldId:'2003001001',worldOpenTime:now-86400,playerId:'123',guildId:'2003001001',nickname:'模拟本人',scenarioId:1};
 const table=data=>({data});
 const config={tables:{ModuleOpenCfg:table([{moduleId:'世界',playerLevel:18}]),GameplayOpenCfg:table([{gameplay:'芯片',openDays:[0,0,1,1]}]),
  ChipMineCfg:table([{qualityIndex:3,name:'初等硅矿'},{qualityIndex:5,name:'高等硅矿'}]),
  '1_CityCfg':table([{guildIndex:2,name:'出生主城'}])}};
 const requests=[];let concurrent=0, publicIndex=5, publicCount=1;
 const client={connected:true,async request(name,body){
  requests.push(name);
  if(name==='ChipMineListRequest')return {chipMines:[{gridId:23,color:5,positionNum:6,occupiedNum:publicCount},{gridId:21,color:3}]};
  if(name==='ChipMineRewardRequest')return {rewardInfo};
  if(name==='AllGuildAbstractionRequest')return {guilds:[{id:'1002',name:'旧名称'},{id:'2002',name:'重号联盟'}]};
  if(name==='MyFleetsRequest')return {fleets:[{buildingId:'1远征船',state:5,curGridIdx:21,chipWar:{rewardTs:now+600},durability:900,maxDura:1000},
    {buildingId:'2远征船',state:2,targetGridIdx:23,moveEndTs:now+180},{buildingId:'3远征船',state:1}]};
  if(name==='ChipMineRequest'){
   assert.equal(++concurrent,1,'无矿区编号的回包不能并发读取'); await Promise.resolve(); concurrent--;
   const player=body.gridId===21?{nickname:'模拟本人',guildIdx:1,fleetId:'1远征船',rewardTimes:2,power:'9007199254740993'}
     :{nickname:'矿位玩家',guildIdx:2,rewardTimes:1,power:18000};
   return {positionNum:body.gridId===21?0:6,occupiedNum:body.gridId===21?51:publicCount,occupiedPositions:[{index:body.gridId===21?12:publicIndex,player}],
     rewardInfo,fightTimes:2,maxFightTimes:30};
  }
  assert.fail('概览调用非预期协议 ' + name);
 }};
 const dispatch=(index,buildingId,confirmed,override={})=>({confirmed,details:{kind:'chipMine',world:player.worldId,
  player:player.playerId,active:true,grid:23,buildingId,expected:{index},...override}});
 const records={current:dispatch(1,'2远征船',true),pending:dispatch(0,'3远征船',false),
  returned:dispatch(3,'3远征船',true),otherRole:dispatch(4,'2远征船',false,{player:'124'}),
  otherWorld:dispatch(5,'2远征船',false,{world:'2003001002'})};
 const view=await readChipMineOverview(client,config,player,()=>true,{keyRecords:()=>records});
 assert.deepEqual(view.dispatches,[
  {grid:23,index:1,fleetId:'2远征船',status:'已派遣'},
  {grid:23,index:0,fleetId:'3远征船',status:'待确认'},
 ]);
 assert.deepEqual(view.mines.map(mine=>[mine.id,mine.capacity,mine.occupied]),[[21,3,1],[23,6,1]]);
 assert.deepEqual(view.mines[1].slotIndexes,[0,1,2,3,4,5]);
 assert.equal(view.mines[1].numberingVerified,true);
 assert.deepEqual([view.mines[1].slots[0].displayIndex,view.mines[1].slots[0].index],[5,5]);
 assert.equal(view.mines[1].slots[0].guild,'出生主城');
 assert.equal(view.mines[0].slots[0].power,'9007199254740993');
 assert.equal(view.fleets[0].times,2);
 assert.equal(view.fleets[0].timer.at,now+600);
 assert.deepEqual(view.fights,{used:2,max:30});
 assert.equal(view.reward.resetAt,now+7200);
 assert.equal(requests.length,6);
 const blocked=await readChipMineOverview(client,config,{...player,worldId:'2002001001'});
 assert.match(blocked.reason,/第 2 赛季尚未开放/);
 assert.equal(requests.length,6,'关闭赛季不派发硅矿读取');
 publicIndex=92; publicCount=2;
 const partial=await readChipMineOverview(client,config,player,()=>true,{keyRecords:()=>records});
 assert.deepEqual(partial.mines[1].slotIndexes,[92,null,null,null,null,null]);
 assert.equal(partial.mines[1].numberingVerified,false);
 assert.equal(partial.mines[1].slots[0].displayIndex,0);
 assert.equal(partial.mines[1].slots[0].index,92);
 assert.equal(partial.mines[1].occupancyComplete,false);
 assert.match(partial.mines[1].vacancyReason,/矿位明细有 1 条占用/);
 assert.deepEqual(partial.dispatches,[]);
});
await test('己方与其他行军都有起终点时间；静止舰队不生成虚构征程',async()=>{
 const f=await commentsEighteenFixture(),d=await readWorldOverview(f.client,f.config,f.player,f.settings,ledger,{mapLoader:async()=>f.map});assert.equal(d.fleets[0].journey,null);assert(d.fleets[1].journey.from);assert.equal(d.fleets[2].journey.to,'万吨货轮');
 const foreign=d.points.find(p=>p.layer==='traffic');assert(foreign.motion);assert.equal(foreign.motion.to,'万吨货轮');assert.equal(mapMotionPosition(foreign,foreign.motion.startAt).x,foreign.motion.start.x);
});
await test('指定矿区仅用列表和本地地图生成名称，重名按坐标区分', async () => {
 const f=await commentsEighteenFixture();
 f.player.worldId='2003001001';
 const cityName=f.config.tables['1_CityCfg'].data.find(city=>city.id===f.targetCity).name;
 f.responses.ChipMineListRequest={chipMines:[{gridId:23,color:4},{gridId:24,color:4},{gridId:25,color:5},
  {gridId:26,color:3},{gridId:26,color:5}]};
 const choices=await readChipMineChoices(f.client,f.config,f.player,{mapLoader:async()=>({width:20,height:20,cityAt:()=>f.targetCity})});
 assert.deepEqual(choices,{options:[{value:'23',label:`中等硅矿 · ${cityName} · 坐标 4, 2`},
  {value:'24',label:`中等硅矿 · ${cityName} · 坐标 5, 2`},{value:'25',label:`高等硅矿 · ${cityName}`}],reason:''});
 assert.deepEqual(f.reads.map(row=>row.name),['ChipMineListRequest']);
});
await test('静止舰队按在场活动编号和坐标显示万吨、硅矿或城池，主城空闲留空', async () => {
 const f=await commentsEighteenFixture(), now=Math.floor(Date.now()/1000), mineGrid=23;
 f.player.worldId='2003001001';
 const ship=f.responses.TreasureLootListRequest.treasure[0];
 f.responses.ChipMineListRequest={chipMines:[{gridId:mineGrid,color:5,occupiedNum:1,positionNum:7}]};
 f.responses.MyFleetsRequest.fleets=[
  {...f.fleets[0],state:5,curGridIdx:ship.gridIdx,treasureLootUid:ship.uid},
  {...f.fleets[1],state:1,curGridIdx:mineGrid,cityId:f.targetCity,chipWar:{rewardTs:now+60}},
  {...f.fleets[2],state:5,curGridIdx:0,cityId:f.targetCity,treasureLootUid:0},
  {...f.fleets[0],buildingId:'4远征船',cityId:f.targetCity},
 ];
 const data=await readWorldOverview(f.client,f.config,f.player,f.settings,ledger,{mapLoader:async()=>f.map});
 const cityName=f.config.tables['1_CityCfg'].data.find(city=>city.id===f.targetCity).name;
 assert.deepEqual(data.fleets.map(row=>row.location??null),['万吨货轮','高等硅矿',cityName,null]);
 assert(data.fleets.every(row=>row.journey===null));
 assert.equal(data.fleets[2].state,'城战 · 排队');
 assert.equal(data.fleets[3].state,'主城空闲');
 assert.equal(data.fleets[1].target,'高等硅矿');
});
await test('宣战/交战/集结及攻守优先+普通排队来自独立字段',async()=>{
 const f=await commentsEighteenFixture(),d=await readWorldOverview(f.client,f.config,f.player,f.settings,ledger,{mapLoader:async()=>f.map}),city=d.points.find(p=>p.cityId===f.targetCity);assert(city.declared&&city.fighting&&city.assemble);assert.equal(city.warRole,'attack');assert.deepEqual([city.cityInfo.priorityAttack,city.cityInfo.attack,city.cityInfo.priorityDefence,city.cityInfo.defence],[2,8,3,7]);assert.equal(city.cityInfo.fighters.length,1);
});
await test('生成页面包含同一推算函数、10秒刷新和征程，所有内嵌脚本可解析',()=>{
 for(const m of PAGE.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g))new vm.Script(m[1]);assert(PAGE.includes(mapMotionPosition.toString()));assert(PAGE.includes('world-map-refresh-seconds'));assert(PAGE.includes('worldMapRefreshEvery=10'));assert(PAGE.includes("'征程'"));
});
console.log('实时地图展示专项 '+count+'/'+count+' 通过');
