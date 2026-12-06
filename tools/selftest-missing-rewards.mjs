import {treasureCycleFixture,treasureCycleSettings} from './fixtures/treasure-cycle.mjs';
import {runLoop,formatLoopStep} from '../src/loop.mjs';
import {rewardSchedule} from '../src/reward-schedule.mjs';
import {readWorldTarget} from '../src/world-target.mjs';
process.on('uncaughtException',error=>{console.error(error.stack);process.exitCode=1;});
// 新增领奖与首战专项：协议编解码、持久防重、派遣条件均使用隔离数据。
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {EventEmitter} from 'node:events';
import {automationWireId,nativePreferenceEnabled} from '../src/automation-policy.mjs';
import {loadProtocol} from '../src/proto.mjs';
import {createCodec} from '../src/codec.mjs';
import {protocolFromWxapkgSchema} from '../src/wxapkg-protocol-schema.mjs';
import {createUsageLedger,defaultSettings,importAutomationSettings,SETTINGS_FORMAT,validateSettings} from '../src/automation-settings.mjs';
import {claimOpenRank,claimFestivalActive,claimReportRewards,claimLeagueCollect,claimLeaguePass,claimWeekSupply,readWeekCalendar,rewardData} from '../src/missing-rewards.mjs';
import {runWorldBoss,claimWorldBossDamage,readWorldBoss,worldBossFirstBattleRule,worldBossQuote} from '../src/world-boss.mjs';
import {prepareWorldBossLineups,recoverWorldBossLineups} from '../src/world-boss-lineups.mjs';
import {reserveDispatch,fleetRecordReason,reconcileBossFleets,dispatchOrder} from '../src/fleet-availability.mjs';
const protocol=loadProtocol(),root=fs.mkdtempSync(path.join(os.tmpdir(),'cw-missing-rewards-'));let total=0,serial=0;
const reward={reward:{asset:[{id:'RUBY',num:20}]}},now=()=>Math.floor(Date.now()/1000),player={level:37,worldId:1001001};
const test=async(name,fn)=>{await fn();total++;console.log('通过：'+name);};
await test('上传协议的活动推送跳过 $type 并保留原型默认值',()=>{
 const codec=createCodec(protocolFromWxapkgSchema({
  SCAllActivity:{fields:{skinActive:{id:11,type:'DispSkinActive'}}},
  DispSkinActive:{fields:{startTime:{id:2,type:'int32'},paid:{id:4,type:'bool'}}},
 }));
 const {body}=codec.decode(codec.encode('SCAllActivity',1,{skinActive:{}}));
 const activity=body.skinActive;
 assert.equal(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(activity),'$type')?.enumerable,true);
 assert.equal(Object.hasOwn(activity,'startTime'),false);
 assert.equal(Object.hasOwn(activity,'paid'),false);
 assert.deepEqual(rewardData(body),{skinActive:{startTime:0,paid:false}});
});
function fixture(handler){const client=new EventEmitter();client.connected=true;client.writes=[];client.request=async(n,b={},r)=>{assert(protocol[n],n);protocol[n].decode(protocol[n].encode(b).finish());const value=await handler(n,b,client);return r?protocol[r].decode(protocol[r].encode(value??{}).finish()):value;};const ledger=createUsageLedger('isolation',{file:path.join(root,++serial+'.json')}),output=[];return {client,ledger,output,options:{player,ledger,enabled:()=>true,report:e=>output.push(e)}};}
await test('剿匪榜和杀敌榜逐档领取，未达标不领，重复检查不重领',async()=>{
 for(const type of [3,4]){const got=[],f=fixture((n,b,c)=>{if(n==='OpenRankInfoRequest'){assert.equal(b.type,type);return {progress:200,endTime:now()+3600,gotRewardId:got};}assert.equal(n,'GotOpenRankRewardRequest');assert.equal(b.type,type);got.push(b.id);c.writes.push(n);return reward;});
 const config={tables:{[type===3?'OpenRankPirateTaskCfg':'OpenRankWarTaskCfg']:{data:[100,200,300].map(score=>({season:1,score}))}}};await claimOpenRank(f.client,config,f.options,type);await claimOpenRank(f.client,config,f.options,type);assert.deepEqual(got,[100,200]);assert.equal(f.client.writes.length,2);}
});
await test('酆都签到活跃与签到分离，按服务器回执连续领取已达标档位',async()=>{
 let got=0;const f=fixture((n,b,c)=>{assert.equal(n,'ClaimActivityDailyActiveRewardRequest');c.writes.push(n);return {...reward,claimedId:++got};});
 f.client.festivals=[{activityId:'9007199254740993',type:'捞尸人联动活动',startTime:now()-100,endTime:now()+100,subActivity:[{subActivityType:11,dailyActive:{activeScore:160,claimedRewardId:0}}]}];
 const cfg={tables:{LinkageLSRActiveRewardCfg:{data:[{rewardId:1,score:80},{rewardId:2,score:160},{rewardId:3,score:240}]}}};await claimFestivalActive(f.client,cfg,f.options);await claimFestivalActive(f.client,cfg,f.options);assert.equal(got,2);assert(f.output.some(e=>e.skipped));
});
await test('战报独立接口一键领取，完整分页和大编号不丢精度',async()=>{
 let claimed=false;const f=fixture((n,b,c)=>{if(n==='CampaignReportsRequest')return {total:2,reports:[{uid:automationWireId(String(9007199254740993n+BigInt(b.pageNo))),received:claimed,rewards:{assetPackage:reward.reward}}]};assert.equal(n,'QuickGotCampaignReportRequest');assert.equal(b.all,true);claimed=true;c.writes.push(n);return reward;});
 await claimReportRewards(f.client,{},f.options);await claimReportRewards(f.client,{},f.options);assert.equal(f.client.writes.length,1);assert.equal(rewardData({uid:automationWireId('9007199254740993')}).uid,'9007199254740993');
});
await test('战报未知结果持久防重，不假报成功',async()=>{let sends=0;const f=fixture(n=>{if(n==='CampaignReportsRequest')return {total:1,reports:[{uid:1,received:false,rewards:{assetPackage:reward.reward}}]};sends++;throw Error('timeout');});await claimReportRewards(f.client,{},f.options);await claimReportRewards(f.client,{},f.options);assert.equal(sends,1);assert(!f.output.some(e=>e.ok));});
await test('战报显式关闭优先于旧调度，发包时关闭则撤回预留',async()=>{
 const settings=defaultSettings(), f=fixture(name=>{
  assert.equal(name,'CampaignReportsRequest');
  return {total:1,reports:[{uid:1,received:false,rewards:{assetPackage:reward.reward}}]};
 });
 const read=f.client.request;
 f.client.request=async(name,body,response,timeout,{beforeSend}={})=>{
  if(name!=='QuickGotCampaignReportRequest')return read(name,body,response);
  settings.schedule.battleReportRewards=false;
  assert.equal(beforeSend(),false);
  throw Object.assign(Error('战报领取已关闭'),{notSent:true});
 };
 const enabled=()=>nativePreferenceEnabled(settings,'battleReportRewards');
 assert.equal(enabled(),true);
 await claimReportRewards(f.client,{},{...f.options,enabled});
 assert.equal(enabled(),false);
 assert.equal(f.ledger.snapshot().uncertain,0);
 assert.deepEqual(f.ledger.keyRecords(),{});
 assert.deepEqual(f.client.writes,[]);
});
await test('战报第 201 页有奖励时仍读完整并一键领取', async () => {
 let lastPage=0,claimed=false;
 const f=fixture((name,body,client)=>{
  if(name==='CampaignReportsRequest'){
   lastPage=Math.max(lastPage,body.pageNo);
   return {total:201,reports:[{uid:body.pageNo+1,received:claimed||body.pageNo!==200,rewards:{assetPackage:reward.reward}}]};
  }
  assert.equal(body.all,true);
  client.writes.push(name); claimed=true; return reward;
 });
 await claimReportRewards(f.client,{},f.options);
 assert.equal(lastPage,200); assert.equal(f.client.writes.length,1); assert(f.output.some(r=>r.ok));
});
await test('战报持续返回重复页，仅按精确编号领取，暂停仍回读本批', async () => {
 const records=Array.from({length:12},(_,i)=>({uid:automationWireId(String(9007199254740993n+BigInt(i))),received:false,rewards:{assetPackage:reward.reward}}));
 let enabled=true,scans=0;
 const f=fixture((name,body,client)=>{
  if(name==='CampaignReportsRequest'){
   if(!body.pageNo)scans++;
   return {total:13,reports:body.pageNo===0?records:records.slice(0,1)};
  }
  assert.equal(body.all,false);assert.deepEqual(body.campaignId.map(String),records.slice(0,10).map(r=>String(r.uid)));
  for(const row of records.slice(0,10))row.received=true;
  client.writes.push(name); enabled=false; return reward;
 });
 await claimReportRewards(f.client,{},{...f.options,enabled:()=>enabled});
 assert.equal(scans,4); assert.equal(f.client.writes.length,1); assert.equal(f.ledger.snapshot().uncertain,0);
 assert.match(f.output.find(r=>r.ok)?.reason,/已确认领取 10 份.*其余战报待同步/);
});
await test('积分赛累计收集后回读减少，零值不重复领取',async()=>{let amount=100;const f=fixture((n,b,c)=>{if(n==='LeagueInfoRequest')return {bonusItemNum:amount,settleTime:now()+3600,nextPointTime:now()+60};assert.equal(n,'GotLeagueBonusItemRequest');amount=0;c.writes.push(n);return reward;});await claimLeagueCollect(f.client,{},f.options);await claimLeagueCollect(f.client,{},f.options);assert.equal(f.client.writes.length,1);});
await test('积分赛战令按roomDan和积分领取，仅已解锁奖励，不购买战令',async()=>{let got=[];const f=fixture((n,b,c)=>{if(n==='LeagueInfoRequest')return {roomDan:2,dan:3,settleTime:now()+3600};if(n==='LeagueBattlePassInfoRequest')return {score:100,got,activePay:false};assert.equal(n,'LeagueGotPassRewardRequest');got=[{id:1,freeGot:true,payGot:false}];c.writes.push(n);return {...reward,got};});const cfg={tables:{LeaguePassCfg:{data:[{dan:2,rwdId:1,reqScore:50,freeReward:[['RUBY',1]],payReward:[['RUBY',2]]},{dan:2,rwdId:2,reqScore:200,freeReward:[['RUBY',1]]}]}}};await claimLeaguePass(f.client,cfg,f.options);await claimLeaguePass(f.client,cfg,f.options);assert.equal(f.client.writes.length,1);});
await test('日历展示当前阶段，转盘芯片翻牌三种补给仅领免费项',async()=>{for(const type of [4,6,7]){let got=false;const f=fixture((n,b,c)=>{if(n==='WeekInfoRequest')return {activityTime:[{type,startTime:now()-60,endTime:now()+3600,period:1}]};if(n==='WeekLotteryInfoRequest')return {gift:got?[{giftId:1000,gotTimes:1}]:[]};if(n==='WeekChipInfoRequest')return {gifts:got?[{giftId:1000,paidTimes:1}]:[]};if(n==='WeekUniqueLotteryRequest')return {gotFree:got};assert.equal(n,({4:'WeekLotteryFreePackRequest',6:'WeekChipGotFreeRequest',7:'GotUniqueLotteryFreeRequest'})[type]);got=true;c.writes.push(n);return reward;});const table=({4:'WeekLotteryPackCfg',6:'WeekChipPackCfg',7:'WeekUniquePackCfg'})[type],cfg={tables:{[table]:{data:[{packId:1000,price:0,limitedTimes:1},{packId:1001,price:30,limitedTimes:1}]}}};assert.equal((await readWeekCalendar(f.client))[0].stage,'进行中');await claimWeekSupply(f.client,cfg,f.options);await claimWeekSupply(f.client,cfg,f.options);assert.equal(f.client.writes.length,1);}});
function bossFixture(mode='ok'){
 let count=0,damageGot=0,lastFight=0;
 const fleet={buildingId:'1远征船',state:1,curGridIdx:0,durability:100,maxDura:100},settings=defaultSettings();
 const actor={...player,playerId:'21',mainlineStage:100};
 const formation=heroId=>({presetId:1,heroPositions:[{heroId,pos:{x:1,y:1}}]});
 const original=formation('瑞文'), picked=formation('测试英雄');
 const dock={buildingId:fleet.buildingId,level:1,fleet:{formation:original}};
 const roster=['瑞文','测试英雄'].map(heroId=>({heroId}));
 Object.assign(settings.worldBoss,{enabled:true,presetId:'fixture-preset'});
 settings.lineups.presets=[{id:'fixture-preset',name:'首战测试预设',formation:picked}];
 const config={tables:{ModuleOpenCfg:{data:[{moduleId:'世界',playerLevel:16}]},WorldParamCfg:{data:[{paramName:'进攻首领消耗汽油',paramValue:300}]},
  WorldBossDamageRewardCfg:{data:[{season:1,bossId:2,level:1,damage:100},{season:1,bossId:2,level:2,damage:1000}]},
  HeroCfg:{data:roster.map(({heroId})=>({id:heroId}))},FormationTypePositionCfg:{data:[{id:1,index:1,position:[1,1]}]},
  FormationHeroNumCfg:{data:[{mainlineStage:1,heroNum:1}]}}};
 const reads=[], sent=[];
 const f=fixture((name,body,client)=>{
  const response={
   WorldBossInfoRequest:{info:{bossId:2,gridIdx:100,bestDamage:500,gotRewardLevel:damageGot}},
   CounterInfoRequest:{counters:[{type:'DAILY_WORLD_BOSS_TIMES',num:count,updateTime:lastFight}]},
   MyFleetsRequest:{fleets:[fleet]},OnWaterRequest:{building:[dock]},AllItemRequest:{items:[{itemId:'汽油',num:1000}]},
   GetFormationRequest:{formation:original},MyFormationPresetRequest:{ids:[1]},AllHeroRequest:{heroes:roster},AllPetRequest:{pets:[]},
  };
  if(response[name]){reads.push(name);return response[name];}
  if(name==='WorldBossGetDamageRewardRequest'){damageGot=1;client.writes.push(name);return reward;}
  assert.equal(name,'ChallengeWorldBossRequest');
  assert.deepEqual(body,{bossId:2,fleetBuildingIds:['1远征船']});
  sent.push({at:Date.now(),hero:dock.fleet.formation.heroPositions[0].heroId});
  client.writes.push(name);
  if(mode==='unknown')throw Error('timeout');
  lastFight=Math.floor((Date.now()+(client.serverClockOffsetMs||0))/1000);count++;
  Object.assign(fleet,{state:2,targetGridIdx:100});return {};
 });
 f.client.sendWatch=async(name,body,options)=>{
  assert.equal(name,'FleetSaveFormationRequest');
  assert(options.beforeSend());
  const wire=protocol[name].decode(protocol[name].encode(body).finish());
  assert.equal(wire.buildingId,fleet.buildingId);
  dock.fleet.formation=wire.formation;
  f.client.writes.push(name);
 };
 return {...f,actor,fleet,dock,settings,config,reads,sent,args:{...f.options,getSettings:()=>settings}};
}
await test('手动双队按总汽油核对，临时编队持久记录并在各队返航后恢复',async()=>{
 const actor={...player,playerId:123,mainlineStage:100}, settings=defaultSettings();
 const formation=heroId=>({presetId:1,heroPositions:[{heroId,pos:{x:1,y:1}}]});
 settings.lineups.presets=[{id:'saved',name:'临时阵容',formation:formation('测试丙')}];
 const fleets=['1远征船','2远征船'].map(buildingId=>({buildingId,state:1,curGridIdx:0,durability:100,maxDura:100}));
 const docks=fleets.map((fleet,index)=>({buildingId:fleet.buildingId,level:1,fleet:{formation:formation(index?'测试乙':'测试甲')}}));
 const table=data=>({data}), config={tables:{
  ModuleOpenCfg:table([{moduleId:'世界',playerLevel:16}]),WorldParamCfg:table([{paramName:'进攻首领消耗汽油',paramValue:300}]),
  HeroCfg:table(['测试甲','测试乙','测试丙'].map(id=>({id}))),FormationTypePositionCfg:table([{id:1,index:1,position:[1,1]}]),
  FormationHeroNumCfg:table([{mainlineStage:1,heroNum:1}]),
 }};
 let count=0,rejectDispatch=false;
 const f=fixture((name,body,client)=>{
  const reads={
   WorldBossInfoRequest:{info:{bossId:2,gridIdx:100}},CounterInfoRequest:{counters:[{type:'DAILY_WORLD_BOSS_TIMES',num:count,updateTime:now()}]},
   MyFleetsRequest:{fleets},OnWaterRequest:{building:docks},AllItemRequest:{items:[{itemId:'汽油',num:1000}]},
   GetFormationRequest:{formation:formation('测试甲')},MyFormationPresetRequest:{ids:[1]},
   AllHeroRequest:{heroes:['测试甲','测试乙','测试丙'].map(heroId=>({heroId}))},AllPetRequest:{pets:[]},
  };
  if(reads[name])return reads[name];
  assert.equal(name,'ChallengeWorldBossRequest');
  assert.deepEqual(body.fleetBuildingIds,fleets.map(row=>row.buildingId));
  assert.equal(docks[0].fleet.formation.heroPositions[0].heroId,'测试丙');
  if(rejectDispatch)throw Object.assign(Error('模拟派遣明确拒绝'),{prompt:{},request:name});
  count++;client.writes.push(name);
  fleets.forEach(fleet=>{fleet.state=2;fleet.targetGridIdx=100;});
  return {};
 });
 f.client.sendWatch=async(name,body,options)=>{
  assert.equal(name,'FleetSaveFormationRequest');
  assert.equal(options.beforeSend(), true);
  assert(Object.values(f.ledger.keyRecords()).some(row=>row.details?.kind==='worldBossLineup'));
  const wire=protocol[name].decode(protocol[name].encode(body).finish());
  docks.find(row=>row.buildingId===wire.buildingId).fleet.formation=wire.formation;
  f.client.writes.push(name);
 };
 const view=await readWorldBoss(f.client,config,actor,settings,f.ledger,{manual:true});
 const quote={...worldBossQuote(view,actor),fleetIds:fleets.map(row=>row.buildingId),totalCost:600,
  lineups:[{buildingId:'1远征船',presetId:'saved'}]};
 const args={...f.options,getSettings:()=>settings,manualQuote:quote};
 settings.worldBoss.petrolReserve=500;
 await runWorldBoss(f.client,config,actor,args);
 assert.deepEqual(f.client.writes,[]);
 settings.worldBoss.petrolReserve=0;
 rejectDispatch=true;
 await runWorldBoss(f.client,config,actor,args);
 assert.deepEqual(f.client.writes,['FleetSaveFormationRequest','FleetSaveFormationRequest']);
 assert.equal(docks[0].fleet.formation.heroPositions[0].heroId,'测试甲');
 assert.equal(f.ledger.snapshot().counters.worldBossPetrol,0);
 assert.deepEqual(f.ledger.keyRecords(),{});
 f.client.writes.length=0; rejectDispatch=false;
 await runWorldBoss(f.client,config,actor,args);
 assert.deepEqual(f.client.writes,['FleetSaveFormationRequest','ChallengeWorldBossRequest']);
 assert.equal(f.ledger.snapshot().counters.worldBossPetrol,600);
 assert.equal((await recoverWorldBossLineups(f.client,actor,f.ledger)).restored.length,0);
 Object.assign(fleets[0],{state:1,targetGridIdx:0});
 reconcileBossFleets(f.ledger,fleets,String(actor.worldId));
 assert.equal((await recoverWorldBossLineups(f.client,actor,f.ledger)).restored.length,1);
 assert.equal(docks[0].fleet.formation.heroPositions[0].heroId,'测试甲');
 assert.match(fleetRecordReason(f.ledger.keyRecords(),'2远征船',String(actor.worldId)),/尚未结束/);
});
await test('世界Boss借用空闲舰队英雄，优先交换或补最强替补，归来成组恢复',async()=>{
 const actor={...player,playerId:123,mainlineStage:100};
 const formation=(...heroes)=>({presetId:1,heroPositions:heroes.map((heroId,i)=>({heroId,pos:{x:i+1,y:1}}))});
 const roster=['甲','乙','丙','丁'], table=data=>({data});
 const config={tables:{HeroCfg:table(roster.map(id=>({id}))),
  FormationTypePositionCfg:table([1,2].map(index=>({id:1,index,position:[index,1]}))),
  FormationHeroNumCfg:table([{mainlineStage:1,heroNum:2}])}};
 for(const mode of ['swap','cycle','substitute','busy','changed']){
  const fleets=['1远征船','2远征船'].map(buildingId=>({buildingId,state:1,curGridIdx:0}));
  const docks=fleets.map((fleet,i)=>({buildingId:fleet.buildingId,level:1,fleet:{formation:formation(roster[i])}}));
  const f=fixture(name=>({
   MyFleetsRequest:{fleets},OnWaterRequest:{building:docks},GetFormationRequest:{formation:formation('甲')},
   MyFormationPresetRequest:{ids:[1]}, AllPetRequest:{pets:[]},
   AllHeroRequest:{heroes:roster.map((heroId,i)=>({heroId,power:i*10+1}))}
  })[name]);
  f.client.sendWatch=async(name,body,{beforeSend})=>{
   assert.equal(beforeSend(),true);
   const {buildingId,formation:next}=protocol[name].decode(protocol[name].encode(body).finish());
   const other=docks.find(row=>row.buildingId!==buildingId);
   assert(!next.heroPositions.some(slot=>other.fleet.formation.heroPositions.some(hero=>hero.heroId===slot.heroId)));
   docks.find(row=>row.buildingId===buildingId).fleet.formation=next;
   f.client.writes.push(name);
  };
  const settings=defaultSettings();
  settings.lineups.presets=[{id:'saved',name:'借用英雄',formation:mode==='substitute'?formation('甲','乙'):formation('乙')}];
  const options={settings,ledger:f.ledger,fleetIds:['1远征船'],bindings:[{buildingId:'1远征船',presetId:'saved'}]};
  if(mode==='cycle'){
   settings.lineups.presets.push({id:'exchange',name:'互换英雄',formation:formation('甲')});
   options.fleetIds.push('2远征船');
   options.bindings.push({buildingId:'2远征船',presetId:'exchange'});
  }
  if(mode==='busy'){
   fleets[1].state=2;
   await assert.rejects(prepareWorldBossLineups(f.client,config,actor,options),/在途/);
   assert.deepEqual(f.client.writes,[]);
   continue;
  }
  const keys=await prepareWorldBossLineups(f.client,config,actor,options);
  assert.equal(keys.length,2);
  assert.equal(docks[1].fleet.formation.heroPositions[0].heroId,mode==='substitute'?'丁':'甲');
  if(mode==='changed'){
   docks[1].fleet.formation=formation('丙');
   const writes=f.client.writes.length;
   assert.equal((await recoverWorldBossLineups(f.client,actor,f.ledger)).pending.length,2);
   assert.equal(f.client.writes.length,writes);
   continue;
  }
  assert.equal((await recoverWorldBossLineups(f.client,actor,f.ledger)).restored.length,2);
  assert.deepEqual(docks.map(row=>row.fleet.formation.heroPositions[0].heroId),roster.slice(0,2));
 }
});
await test('世界Boss自动首战换入选定预设，确认后不重派，原队返航后恢复阵容',async()=>{
 const f=bossFixture(), run=()=>runWorldBoss(f.client,f.config,f.actor,f.args);
 await run();await run();
 assert.deepEqual(f.client.writes,['FleetSaveFormationRequest','ChallengeWorldBossRequest']);
 assert.equal(f.sent[0].hero,'测试英雄');assert(f.output.some(e=>e.ok));
 assert(fleetRecordReason(f.ledger.keyRecords(),'1远征船'));
 Object.assign(f.fleet,{state:1,targetGridIdx:0});
 reconcileBossFleets(f.ledger,[f.fleet],String(f.actor.worldId));
 assert.equal((await recoverWorldBossLineups(f.client,f.actor,f.ledger)).restored.length,1);
 assert.equal(f.dock.fleet.formation.heroPositions[0].heroId,'瑞文');
 assert.equal(fleetRecordReason(f.ledger.keyRecords(),'1远征船'),'');
});
await test('世界Boss未选或丢失预设时直接等待，旧设置补默认且保留舰队范围和油耗规则',async()=>{
 const old=defaultSettings();
 old.worldBoss={enabled:true,fleetIds:['2远征船'],minDurabilityPercent:60,petrolReserve:1200};
 const settings=validateSettings(old);
 assert.deepEqual(settings.worldBoss,{...old.worldBoss,presetId:'',presetIds:[],fixedTime:false,startMinute:0});
 assert.throws(()=>validateSettings({...settings,worldBoss:{...settings.worldBoss,startMinute:1440}}),
  error=>/0–1439/.test(error.fields?.['worldBoss.startMinute']));
 for(const id of ['','gone']){
  const f=bossFixture();f.settings.worldBoss.presetId=id;
  await runWorldBoss(f.client,f.config,f.actor,f.args);
  assert.deepEqual(f.reads,[]);assert.deepEqual(f.client.writes,[]);
  assert.match(f.output[0].reason,id?/已失效/:/尚未选择/);
 }
});
await test('世界Boss固定时点按北京时间和服务端时钟，不到点或回读跨日不出战',async()=>{
 const f=bossFixture(), run=()=>runWorldBoss(f.client,f.config,f.actor,f.args);
 Object.assign(f.settings.worldBoss,{fixedTime:true,startMinute:8*60+15});
 const slot=Date.parse('2026-12-06T08:15:00+08:00');
 const setTime=time=>{f.client.serverClockOffsetMs=time-Date.now();};
 setTime(slot-1000);await run();
 assert.match(f.output.at(-1).reason,/等待北京时间 08:15/);
 assert.deepEqual(f.reads,[]);assert.equal(worldBossFirstBattleRule(f.settings,slot/1000).reason,'');
 assert.match(worldBossFirstBattleRule(f.settings,slot/1000+23*3600).reason,/等待/);
 const read=f.client.request;setTime(slot);
 f.client.request=async(name,...args)=>{
  const response=await read(name,...args);
  if(name==='WorldBossInfoRequest')setTime(slot+23*3600000);
  return response;
 };
 await run();
 assert.deepEqual(f.client.writes,[]);
 assert.match(f.output.at(-1).reason,/日期或时点已变化/);
});
await test('世界Boss固定时点可在两轮间唤醒，照常按每日首战防重',async()=>{
 const slot=Date.parse('2026-12-06T08:15:00+08:00'), realNow=Date.now, f=bossFixture();
 let time=slot-45000;
 Object.assign(f.settings.worldBoss,{fixedTime:true,startMinute:8*60+15});
 f.settings.loop.world=f.settings.loop.dailies=f.settings.loop.tasks=f.settings.loop.heroes=false;
 try{
  Date.now=()=>time;
  await runLoop(f.client,protocol,{config:f.config,player:f.actor,rounds:2,everyMs:120000,
   allowMutate:true,isEnabled:()=>false,getSettings:f.args.getSettings,usageLedger:f.ledger,
   sleep:async ms=>{assert(Number.isFinite(ms));time+=Math.max(ms,1);}});
  assert.deepEqual(f.sent,[{at:slot,hero:'测试英雄'}]);
 }finally{Date.now=realNow;}
});
await test('世界Boss只读计划不写账本；城战预留、低耐久、汽油保留分别阻断',async()=>{for(const mode of ['reserved','durability','fuel']){const f=bossFixture();if(mode==='reserved'){f.settings.cityWar.enabled=true;f.settings.cityWar.fleetIds=['1远征船'];reserveDispatch(f.client,'cityWar',['1远征船']);}if(mode==='durability')f.fleet.durability=1;if(mode==='fuel')f.settings.worldBoss.petrolReserve=900;const before=JSON.stringify(f.ledger.keyRecords());await readWorldBoss(f.client,f.config,f.actor,f.settings,f.ledger);assert.equal(JSON.stringify(f.ledger.keyRecords()),before);await runWorldBoss(f.client,f.config,f.actor,f.args);assert.equal(f.client.writes.length,0);assert(f.output.some(e=>e.skipped));}});
await test('世界Boss未知派遣保留汽油及舰队占用，重试不会再次发送',async()=>{const f=bossFixture('unknown');await runWorldBoss(f.client,f.config,f.actor,f.args);await runWorldBoss(f.client,f.config,f.actor,f.args);assert.deepEqual(f.client.writes,['FleetSaveFormationRequest','ChallengeWorldBossRequest']);assert.equal(f.ledger.pendingCounters().worldBossPetrol,300);assert(!f.output.some(e=>e.ok&&e.label.startsWith('世界Boss每日首战')));});
await test('世界Boss手动挑战独立于自动首战，费用和计数变化拒绝旧确认',async()=>{
 const f=bossFixture(),actor={...player,playerId:21};
 f.settings.worldBoss.enabled=false; f.settings.worldBoss.fleetIds=['2远征船'];
 const read=()=>readWorldBoss(f.client,f.config,actor,f.settings,f.ledger,{manual:true});
 const quote=state=>({...worldBossQuote(state,actor),fleetId:'1远征船'});
 const run=manualQuote=>runWorldBoss(f.client,f.config,actor,{...f.args,manualQuote});
 const first=quote(await read()); assert.equal(first.cost,300);
 await run({...first,cost:200}); assert.equal(f.client.writes.length,0);
 await run(first); assert.equal(f.client.writes.length,1);
 Object.assign(f.fleet,{state:1,targetGridIdx:0});reconcileBossFleets(f.ledger,[f.fleet],String(actor.worldId));
 await run(first); assert.equal(f.client.writes.length,1);
 const again=quote(await read()); assert.equal(again.count,1);
 await run(again); assert.equal(f.client.writes.length,2);
 assert.equal(f.ledger.confirmedCounters().worldBossPetrol,600);
});
await test('世界Boss伤害达标领取并回读确认，未达第二档不再领',async()=>{const f=bossFixture();await claimWorldBossDamage(f.client,f.config,f.options);await claimWorldBossDamage(f.client,f.config,f.options);assert.deepEqual(f.client.writes,['WorldBossGetDamageRewardRequest']);});
await test('新免费项目默认开启，原有四项调度相对顺序保留并支持跟随和Boss',()=>{const s=defaultSettings();for(const key of ['pirateRankRewards','warRankRewards','festivalActiveRewards','battleReportRewards','worldBossRewards','weekSupplyFree','leagueCollect','leaguePassRewards'])assert.equal(s.schedule[key],true);s.fleetDispatch.priority=['radar','cityWar','treasure','pirateHunt'];assert.deepEqual(dispatchOrder(s),['radar','cityWar','treasure','pirateHunt','worldBoss','follow','resField']);});
await test('新增项目经过真实整轮执行入口，等待状态和下次检查均可读取',async()=>{
 const keys=['pirateRankRewards','warRankRewards','festivalActiveRewards','battleReportRewards','worldBossRewards','weekSupplyFree','leagueCollect','leaguePassRewards'];
 const f=fixture(n=>{if(n==='OpenRankInfoRequest')return{progress:0,gotRewardId:[],endTime:now()+300};if(n==='CampaignReportsRequest')return{reports:[],total:0};if(n==='LeagueInfoRequest')return{roomDan:1,bonusItemNum:0,settleTime:now()+300};if(n==='LeagueBattlePassInfoRequest')return{score:0,got:[]};if(n==='WeekInfoRequest')return{activityTime:[]};if(n==='WorldBossInfoRequest')return{info:{bossId:0}};throw Error('意外请求 '+n);});f.client.festivals=[];
 const settings=defaultSettings();settings.loop.world=settings.loop.dailies=settings.loop.tasks=false;const entries=[];
 await runLoop(f.client,protocol,{config:{tables:{}},player,rounds:1,allowMutate:true,isEnabled:k=>keys.includes(k),getSettings:()=>settings,usageLedger:f.ledger,onStep:e=>entries.push(e)});
 for(const key of keys){assert(entries.some(e=>e.taskKey===key),key);assert(rewardSchedule(f.client).status(key)?.checkedAt,key);assert(rewardSchedule(f.client).nextCheck(key)>now(),key);}
});
await test('地图目标详情只读，无草稿或账本副作用，返回费用与逐舰队阻断',async()=>{
 const f=bossFixture(),before=JSON.stringify(f.ledger.keyRecords()),settings=JSON.stringify(f.settings);
 const view=await readWorldTarget(f.client,protocol,f.config,player,f.settings,f.ledger,{layer:'boss',key:'boss-2'});
 assert.equal(view.cost,300);assert.equal(view.fleets.length,1);assert.equal(JSON.stringify(f.ledger.keyRecords()),before);assert.equal(JSON.stringify(f.settings),settings);assert.equal(f.client.writes.length,0);
});
await test('前一版本导入补齐新项但保留已有开关、预算、文字表达与调度相对顺序',()=>{
 const old=defaultSettings();delete old.worldBoss;for(const key of ['pirateRankRewards','warRankRewards','festivalActiveRewards','worldBossRewards','battleReportRewards','weekSupplyFree','leagueCollect','leaguePassRewards'])delete old.schedule[key];old.schedule.limitedFreeGifts=false;old.trials.dailyDiamondBudget=200;old.fleetDispatch.priority=['radar','cityWar','treasure','pirateHunt'];
 const next=importAutomationSettings({format:SETTINGS_FORMAT,version:1,settings:old});assert.equal(next.schedule.limitedFreeGifts,false);assert.equal(next.trials.dailyDiamondBudget,200);assert.deepEqual(next.fleetDispatch.priority.slice(0,4),old.fleetDispatch.priority);assert.equal(next.schedule.leagueCollect,true);assert.equal(next.worldBoss.enabled,false);
});
await test('旧领奖读取失败保持错误状态，不被正常无动作说明覆盖',async()=>{
 const f=fixture(()=>{throw Error('隔离读取失败');}),settings=defaultSettings();settings.loop.world=settings.loop.dailies=settings.loop.tasks=false;
 await runLoop(f.client,protocol,{config:{tables:{}},player,rounds:1,allowMutate:true,isEnabled:k=>k==='mail',getSettings:()=>settings,usageLedger:f.ledger});
 assert.equal(rewardSchedule(f.client).status('mail').state,'error');assert.match(rewardSchedule(f.client).status('mail').text,/隔离读取失败/);
});
await test('地图巨轮字符串编号转换为协议数值，保留指定目标且不写游戏',async()=>{
 const f=treasureCycleFixture(),settings=treasureCycleSettings(),ledger=createUsageLedger('map-treasure',{file:path.join(root,++serial+'.json')});
 const target=f.state.targets[0],before=JSON.stringify(ledger.keyRecords());
 const view=await readWorldTarget(f.client,f.protocol,f.config,f.player,settings,ledger,{layer:'treasure',key:'treasure-'+target.uid});
 assert.equal(view.targets.length,1);assert(!view.notes.some(n=>n.includes('没有可读取')));assert.equal(JSON.stringify(ledger.keyRecords()),before);assert(!f.calls.some(c=>/SendFleets|MoveFleets|RepairFleet/.test(c.name)));
});
await test('确认与等待日志明确显示结果，工坊等待正文不重复两遍',()=>{
 assert.match(formatLoopStep({label:'Boss奖励',ok:true,status:'confirmed'}),/已确认/);
 const title='活动工坊：当前活动未开放此配方',text=formatLoopStep({title,reason:title,skipped:true});assert.equal(text.split(title).length-1,1);assert.match(text,/等待/);
});
console.log('新增领奖与首战专项 '+total+'/'+total+' 通过');
