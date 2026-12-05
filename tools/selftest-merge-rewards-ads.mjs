// 迁移纵切专属离线测试；不导入账号、不联网、不写真实数据。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'cw-merge-rewards-'));
process.env.CW_DATA_DIR=temp;
process.env.CW_CONFIG_PACK=path.join(temp,'config.json');fs.writeFileSync(process.env.CW_CONFIG_PACK,'[]');
const {createUsageLedger,defaultSettings,importAutomationSettings,SETTINGS_FORMAT}=await import('../src/automation-settings.mjs');
const {automationTasks}=await import('../src/automation.mjs');
const {automationControls}=await import('../src/automation-controls.mjs');
const {claimComicDrama,claimTournamentDaily,rememberTournament,openSeasonChests}=await import('../src/side-rewards.mjs');
const {edictPassActivity,compassActivity,riverActivity}=await import('../src/seasonal-activities.mjs');
const {claimAfkAd,claimAdSpeedUps}=await import('../src/ad-rewards.mjs');
const {adAccess,prepareAd}=await import('../src/ad-shop.mjs');
const {seasonOf,worldOpenDays}=await import('../src/reward-calendar.mjs');
const {nativePreferenceEnabled}=await import('../src/automation-policy.mjs');
const {runLoop}=await import('../src/loop.mjs');
const {claimDailies}=await import('../src/dailies.mjs');
const now=()=>Math.floor(Date.now()/1000), reward={reward:{asset:[{id:'GOLD',num:1}]}};
const player={level:40,worldId:'2001001',worldOpenTime:now()-30*86400,vip:{vipLevel:3}};
let serial=0,passed=0;
async function test(name,fn){await fn();console.log('PASS '+name);passed++;}
function fixture(handler){
 const client=new EventEmitter();client.connected=true;client.sent=[];
 client.request=async(name,body={},response)=>{client.sent.push({name,body,response});return structuredClone(await handler(name,body,client));};
 client.sendWatch=async(name,body)=>client.request(name,body);
 const file=path.join(temp,'ledger-'+(++serial)+'.json'),ledger=createUsageLedger('test',{file}),output=[];
 const ctx={player,ledger,enabled:()=>true,report:r=>output.push(r),scheduler:{defer(){},clear(){},nextDay:()=>now()+86400,now},key:'seasonChest',label:'测试'};
 return {client,ledger,file,output,ctx};
}
const count=(f,name)=>f.client.sent.filter(x=>x.name===name).length;
const chestConfig={tables:{GameplayOpenCfg:{data:[{gameplay:'赛季交换宝箱',openDays:[0,1]}]},SeasonChestKeyLibCfg:{data:['K1','K2','K3'].map(key=>({key}))},SeasonExchangeChestCfg:{data:[1,2,3,4,5].map(stage=>({stage,name:'箱'+stage}))}}};
function chestServer({badItems=null,cost=['K1','K1','K2'],timeout=false,noDebit=false}={}){
 const s={stage:1,stock:{K1:20,K2:10},opened:0};
 s.handler=(name)=>{if(name==='SeasonChestInfoRequest')return {flow:{stage:s.stage,costItemId:cost}};if(name==='AllItemRequest')return {items:badItems??Object.entries(s.stock).map(([itemId,num])=>({itemId,num}))};if(name==='SeasonChestOpenRequest'){s.opened++;if(timeout)throw Error('timeout');if(!noDebit)for(const id of cost)s.stock[id]--;s.stage=s.stage%5+1;return reward;}throw Error(name);};return s;
}
const adConfig={materialName:id=>id,tables:{AdvChannelCfg:{data:[{key:'1400',isOpen:true}]},ModuleOpenCfg:{data:[{moduleId:'广告',playerLevel:9}]},VipLevelCfg:{data:[{level:0,effects:[]},{level:3,effects:[['免广告',1]]}]},AdvEffectCfg:{data:[{id:1,dailyLimit:1},{id:6,dailyLimit:1},{id:8,dailyLimit:1}]},BuildingUnlockCfg:{data:[{buildingType:'博物馆',buildingId:'1博物馆'}]}}};
const channel={clientInfo:{channelId:'1400',appId:'14021170',originVersion:'1.0'},language:'zh_CN'};
function adServer(){const s={used:{1:0,6:0,8:0},start:now()-5,building:[{buildingId:'1木工厂',type:'木工厂',factory:{factoryQ:[{idx:0,productId:'木板',finishTime:now()+3600}]}},{buildingId:'1民居',type:'民居',buildFinishTime:now()+3600}],onWatch:null,timeout:false};s.handler=(name,b)=>{if(name==='FirstChargeRequest')return {firstCharge:{record:[]}};if(name==='OnWaterRequest')return {building:s.building,adv:Object.entries(s.used).map(([id,gotTimes])=>({id:Number(id),gotTimes}))};if(name==='AfkInfoRequest')return {afkInfo:{level:1,afkStartTime:s.start}};if(name==='WatchAdvRequest'){s.onWatch?.(b);return {};}if(name==='DrawAfkRewardRequest'){if(s.timeout)throw Error('timeout');s.used[1]++;return {afkStartTime:s.start,reward:{assetPackage:{asset:[{id:'GOLD',num:1}]}}};}if(name==='SpeedUpFactoryProduceRequest'){assert.deepEqual(b.speedUp,{type:3,useNum:0});s.used[6]++;s.building[0].factory.factoryQ[0].finishTime-=1800;return {};}if(name==='SpeedUpUpgradeBuildingRequest'){assert.deepEqual(b.speedUp,{type:3,useNum:0});s.used[8]++;s.building[1].buildFinishTime-=1800;return {};}throw Error(name);};return s;}
try {
await test('默认值、旧导入、显式false与本地城战字段保持',()=>{const s=defaultSettings();assert.equal(s.cityWar.nativeCount,0);assert.deepEqual(s.ads,{noPrivilege:false,waitSeconds:15,heroRecruitConfirmed:'',antiqueRecruitConfirmed:''});for(const k of ['edictPass','comicDrama','tournamentDailyGift'])assert.equal(s.schedule[k],true);for(const k of ['seasonChest','afkAd','compassAdGift','adSpeedUpProduce','adSpeedUpBuilding','adSpeedUpMuseum'])assert.equal(s.schedule[k],false);for(const k of ['edictPass','comicDrama','tournamentDailyGift','seasonChest','afkAd','compassAdGift','adSpeedUpProduce','adSpeedUpBuilding','adSpeedUpMuseum'])assert(automationControls.some(c=>c.key==='schedule.'+k));s.cityWar.nativeCount=7;s.schedule.comicDrama=false;delete s.schedule.edictPass;delete s.schedule.afkAd;const restored=importAutomationSettings({format:SETTINGS_FORMAT,version:1,settings:s});assert.equal(restored.cityWar.nativeCount,7);assert.equal(restored.schedule.comicDrama,false);assert.equal(restored.schedule.edictPass,true);assert.equal(restored.schedule.afkAd,false);s.loop.world=false;assert.equal(nativePreferenceEnabled(s,'adSpeedUpProduce'),false);});

await test('每日精选赠礼在四渠道走免费入口、不等广告、只按回读确认',async()=>{
 const {loadProtocol}=await import('../src/proto.mjs'), protocol=loadProtocol();
 const cases=[['1400','14021170'],['1422','14021167'],['1711','14021588'],['17001784','14021105']];
 for(const [channelId,appId] of cases){
  for(const observed of [true,false]){
   const drawnPack=[];
   const f=fixture((name,body)=>{
    if(name==='DailyGiftPackRequest')return protocol.DailyGiftPackResponse.decode(protocol.DailyGiftPackResponse.encode({
     drawnPack,heroId:'马斯克',resetTime:now()+3600,
    }).finish());
    assert.equal(name,'GotFreeDailyPackRequest');
    assert.deepEqual(body,{packId:'赠礼'});
    if(observed)drawnPack.push(body.packId);
    return {};
   });
   f.client.login={eworldClientInfo:{channelId,appId}};
   const settings=defaultSettings();
   settings.dailies.enabled=true;settings.dailies.claimGift=true;
   settings.activityAutomation.adRewards=false;settings.ads.noPrivilege=false;
   const claim=()=>claimDailies(f.client,protocol,{enabled:key=>key==='gift',settings});
   const result=await claim();
   assert.equal(result[0].ok,observed,[channelId,result[0].error].filter(Boolean).join(' '));
   assert.deepEqual(f.client.sent.map(row=>row.name),['DailyGiftPackRequest','GotFreeDailyPackRequest','DailyGiftPackRequest']);
   if(observed){assert.deepEqual(await claim(),[]);assert.equal(count(f,'GotFreeDailyPackRequest'),1);}
  }
 }
});
await test('日期helper精确处理大worldId并拒绝未来开服',()=>{const id='9007199254740993';assert.equal(seasonOf({worldId:id}),Number(BigInt(id)/1000000n%1000n));assert.equal(worldOpenDays({worldOpenTime:now()+10},now()),null);});
await test('宝箱每轮5次且重复钥匙严格扣减',async()=>{const s=chestServer(),f=fixture(s.handler);await openSeasonChests(f.client,chestConfig,f.ctx);assert.equal(s.opened,5);assert.deepEqual(s.stock,{K1:10,K2:5});assert(f.output.every(r=>r.ok));});
await test('宝箱未知超过600秒/跨日/重载账本都不重发',async()=>{const s=chestServer({timeout:true}),f=fixture(s.handler);await openSeasonChests(f.client,chestConfig,f.ctx);f.client.serverClockOffsetMs=2*86400000;await openSeasonChests(f.client,chestConfig,{...f.ctx,ledger:createUsageLedger('test',{file:f.file})});assert.equal(s.opened,1);assert(Object.values(f.ledger.keyRecords()).some(r=>!r.confirmed));});
await test('阶段改变但没有扣钥匙仍unknown且不续开',async()=>{const s=chestServer({noDebit:true}),f=fixture(s.handler);await openSeasonChests(f.client,chestConfig,f.ctx);await openSeasonChests(f.client,chestConfig,f.ctx);assert.equal(s.opened,1);assert(f.output.some(r=>r.status==='unknown'));});
await test('异常钥匙数量/非钥匙/非3把均不发送',async()=>{for(const badItems of [[{itemId:'K1',num:-1}],[{itemId:'K1',num:'20'}],[{itemId:'K1',num:NaN}],[{itemId:'K1',num:20},{itemId:'K1',num:20}],[{itemId:'K1',num:Number.MAX_SAFE_INTEGER+1}]]){const s=chestServer({badItems}),f=fixture(s.handler);await assert.rejects(openSeasonChests(f.client,chestConfig,f.ctx),/库存/);assert.equal(s.opened,0);}for(const cost of [['K1'],['K1','K2','RUBY']]){const s=chestServer({cost}),f=fixture(s.handler);await openSeasonChests(f.client,chestConfig,f.ctx);assert.equal(s.opened,0);}});
await test('关开关不发宝箱',async()=>{const s=chestServer(),f=fixture(s.handler);await openSeasonChests(f.client,chestConfig,{...f.ctx,enabled:()=>false});assert.equal(s.opened,0);});
await test('擂台推送缓存与日礼包只领一次',async()=>{const f=fixture(name=>{assert.equal(name,'TournamentClaimDailyGiftRequest');return reward;});const c={tables:{ModuleOpenCfg:{data:[{moduleId:'巅峰擂台赛',playerLevel:30}]}}};await claimTournamentDaily(f.client,c,f.ctx);assert.equal(f.client.sent.length,0);rememberTournament(f.client,'SCTournamentOpen',{state:{currentStageId:2},lastClaimDailyGiftTime:0});await claimTournamentDaily(f.client,c,f.ctx);await claimTournamentDaily(f.client,c,f.ctx);assert.equal(count(f,'TournamentClaimDailyGiftRequest'),1);rememberTournament(f.client,'SCTournamentUpdate',{state:{currentStageId:8}});assert.equal(f.client.tournament.stageId,8);});
await test('漫剧集数与每日奖励不重复领取',async()=>{const drama={comics:[],isRead:false,gotDaily:false};const f=fixture((n,b)=>{if(n==='MainTaskInfoRequest')return {comicDrama:drama};if(n==='ComicDramaReadRequest'){drama.isRead=true;drama.comics.push({comicId:b.comicId,state:false});return {};}if(n==='ComicDramaGotRewardRequest'){drama.comics[0].state=true;return reward;}if(n==='ComicDramaGotDailyRequest'){drama.gotDaily=true;return reward;}throw Error(n);});const c={tables:{ModuleOpenCfg:{data:[{moduleId:'漫剧',playerLevel:1}]},ComicDramaCfg:{data:[{id:1,title:'test',unlockLevel:1,unlockTime:'2020-01-01',unlockHours:'00:00:00'}]}}};await claimComicDrama(f.client,c,f.ctx);await claimComicDrama(f.client,c,f.ctx);assert.equal(count(f,'ComicDramaGotRewardRequest'),1);assert.equal(count(f,'ComicDramaGotDailyRequest'),1);});
await test('法旨战令只领取类型11，未知后新增档也不重发',async()=>{let score=10;const f=fixture((n,b)=>{assert.equal(b.type,11);if(n==='BattlePassRequest')return {score,activePay:false,endTime:now()+1000,got:[]};throw Error('timeout');});f.client.festivals=[{activityId:'99',type:'捞尸人联动活动',startTime:now()-100,endTime:now()+1000,subActivity:[{subActivityType:29}]}];const c={tables:{LinkageLSREdictBattlePassCfg:{data:[1,2].map(x=>({rwdId:x,reqScore:x*10,freeReward:[['GOLD',1]],payReward:[]}))}}};await edictPassActivity(f.client,c,{...f.ctx,key:'edictPass'});score=20;await edictPassActivity(f.client,c,{...f.ctx,key:'edictPass'});assert.equal(count(f,'BattlePassGotRewardRequest'),1);});
await test('无权益广告默认拒绝，显式授权取得等待通道',async()=>{const s=adServer(),f=fixture(s.handler),p={...player,vip:{vipLevel:0}};await claimAfkAd(f.client,adConfig,{...f.ctx,...channel,player:p,getSettings:()=>defaultSettings()});assert.equal(count(f,'WatchAdvRequest'),0);assert.equal(count(f,'DrawAfkRewardRequest'),0);const settings=defaultSettings();settings.ads={noPrivilege:true,waitSeconds:5};const access=await adAccess(f.client,adConfig.tables,{...channel,player:p,getSettings:()=>settings,ledger:f.ledger});assert.equal(access.waitMs,5000);});
await test('权益挂机收益确认且同次数不重发',async()=>{const s=adServer(),f=fixture(s.handler);await claimAfkAd(f.client,adConfig,{...f.ctx,...channel});await claimAfkAd(f.client,adConfig,{...f.ctx,...channel});assert.equal(count(f,'DrawAfkRewardRequest'),1);assert(f.output.some(r=>r.status==='confirmed'));});
await test('广告准备后暂停不领奖',async()=>{const s=adServer(),f=fixture(s.handler);let enabled=true;s.onWatch=()=>{enabled=false;};await claimAfkAd(f.client,adConfig,{...f.ctx,...channel,enabled:()=>enabled});assert.equal(count(f,'DrawAfkRewardRequest'),0);assert.equal(Object.keys(f.ledger.keyRecords()).length,0);});
await test('广告准备后AFK过窗口不领奖',async()=>{const s=adServer(),f=fixture(s.handler);s.onWatch=()=>{f.client.serverClockOffsetMs=70000;};await claimAfkAd(f.client,adConfig,{...f.ctx,...channel});assert.equal(count(f,'DrawAfkRewardRequest'),0);});
await test('权益工厂/建筑加速只用type3，更新任务身份会取消',async()=>{const s=adServer(),f=fixture(s.handler),settings=defaultSettings();await claimAdSpeedUps(f.client,adConfig,{...f.ctx,...channel,getSettings:()=>settings,enabled:k=>['adSpeedUpProduce','adSpeedUpBuilding'].includes(k)});assert.equal(count(f,'SpeedUpFactoryProduceRequest'),1);assert.equal(count(f,'SpeedUpUpgradeBuildingRequest'),1);const s2=adServer(),g=fixture(s2.handler);s2.onWatch=()=>{s2.building[0].factory.factoryQ[0].productId='新任务';};await claimAdSpeedUps(g.client,adConfig,{...g.ctx,...channel,getSettings:()=>settings,enabled:k=>k==='adSpeedUpProduce'});assert.equal(count(g,'SpeedUpFactoryProduceRequest'),0);});
await test('广告未知不重发、prepare拒绝未授权access',async()=>{const s=adServer(),f=fixture(s.handler);s.timeout=true;await claimAfkAd(f.client,adConfig,{...f.ctx,...channel});await claimAfkAd(f.client,adConfig,{...f.ctx,...channel});assert.equal(count(f,'DrawAfkRewardRequest'),1);assert.equal(await prepareAd(f.client,{waitMs:15000},{type:1,id:1},()=>true),false);});
await test('新请求与回包存在于本机真实协议',async()=>{const {loadProtocol}=await import('../src/proto.mjs');const p=loadProtocol();for(const name of ['ComicDramaReadRequest','ComicDramaGotRewardRequest','ComicDramaGotDailyRequest','TournamentClaimDailyGiftRequest','SCTournamentOpen','SCTournamentUpdate','SeasonChestInfoRequest','SeasonChestInfoResponse','SeasonChestOpenRequest','SeasonChestOpenResponse','BattlePassRequest','BattlePassGotRewardRequest','BattlePassGotRewardResponse','WatchAdvRequest','GotAdvRewardRequest','GotRewardResponse','SpeedUpFactoryProduceRequest','SpeedUpUpgradeBuildingRequest','MuseumSpeedUpCaseRequest','MuseumFinishCaseUpgradeRequest','OkResponse'])assert(p[name],name);});
await test('宝箱预留后库存变化取消，未发写请求',async()=>{const s=chestServer(),f=fixture(s.handler),original=f.client.request;let bags=0;f.client.request=async(...args)=>{if(args[0]==='AllItemRequest'&&++bags===2)s.stock.K1--;return original(...args);};await openSeasonChests(f.client,chestConfig,f.ctx);assert.equal(s.opened,0);assert.equal(Object.keys(f.ledger.keyRecords()).length,0);});
await test('博物馆广告加速确认展柜并使用共享次数',async()=>{const s=adServer();s.building.push({buildingId:'1博物馆',level:1});const target={exhibitionId:1,caseIndex:0,upgradeFinishTime:now()+3600};const f=fixture((n,b)=>{if(n==='MuseumInfoRequest')return {exhibitions:[{exhibitionId:1,cases:[target]}]};if(n==='MuseumSpeedUpCaseRequest'){assert.deepEqual(b.speedUp,{type:3,useNum:0});s.used[8]++;target.upgradeFinishTime-=1800;return {};}return s.handler(n,b);});const settings=defaultSettings();await claimAdSpeedUps(f.client,adConfig,{...f.ctx,...channel,getSettings:()=>settings,enabled:k=>k==='adSpeedUpMuseum'});assert.equal(count(f,'MuseumSpeedUpCaseRequest'),1);assert(f.output.some(r=>r.status==='confirmed'));});
await test('罗盘权益广告拒绝不假记已领，成功才更新计数',async()=>{const f=fixture((n)=>{if(n==='WatchAdvRequest')return {};throw Object.assign(Error('server refused'),{prompt:{},request:n});});f.client.festivals=[{activityId:'33',type:'捞尸人联动活动',startTime:now()-50,endTime:now()+1000,subActivity:[{subActivityType:28},{subActivityType:10,dailySelectGift:{boughtTimes:{}}}]}];const cfg={...adConfig,tables:{...adConfig.tables,LinkageLSRLimitPackCfg:{data:[{packId:100,price:-1,limitCount:1}]}}};await compassActivity(f.client,cfg,{...f.ctx,...channel,key:'compassAdGift'});assert.equal(count(f,'GotAdvRewardRequest'),1);assert.equal(f.client.festivals[0].subActivity[1].dailySelectGift.boughtTimes[100],undefined);const g=fixture(()=>reward);g.client.festivals=structuredClone(f.client.festivals);await compassActivity(g.client,cfg,{...g.ctx,...channel,key:'compassAdGift'});assert.equal(g.client.festivals[0].subActivity[1].dailySelectGift.boughtTimes[100],1);});
await test('擂台与权益AFK经过整轮入口，未启用宝箱不读取',async()=>{const f=fixture(n=>{if(n==='TournamentClaimDailyGiftRequest')return reward;throw Error('unexpected '+n);});rememberTournament(f.client,'SCTournamentOpen',{state:{currentStageId:2},lastClaimDailyGiftTime:0});await runLoop(f.client,{}, {config:{tables:{ModuleOpenCfg:{data:[{moduleId:'巅峰擂台赛',playerLevel:1}]}}},player,allowMutate:true,rounds:1,usageLedger:f.ledger,isEnabled:k=>k==='tournamentDailyGift'});assert.equal(count(f,'TournamentClaimDailyGiftRequest'),1);assert.equal(count(f,'SeasonChestInfoRequest'),0);const s=adServer(),g=fixture(s.handler);await runLoop(g.client,{}, {config:adConfig,player,adChannel:channel,allowMutate:true,rounds:1,usageLedger:g.ledger,isEnabled:k=>k==='afkAd'});assert.equal(count(g,'DrawAfkRewardRequest'),1);});
await test('旧日广告试炼不阻新日，旧日付费未知仍阻断',async()=>{const {trialModesFixture}=await import('./fixtures/trial-modes.mjs');const {readTrialSweeps}=await import('../src/trial-sweeps.mjs');const f=trialModesFixture();const current=await readTrialSweeps(f.client,f.protocol,f.config,f.player,f.settings,1,{channel:f.channel});const details={kind:'trialSweep',worldId:current.worldId,playerId:current.playerId,raidId:1,day:current.day-1,mode:'ad'};const ad=await readTrialSweeps(f.client,f.protocol,f.config,f.player,f.settings,1,{channel:f.channel,records:{old:{confirmed:false,details}}});assert.equal(ad.ad.allowed,true);const paid=await readTrialSweeps(f.client,f.protocol,f.config,f.player,f.settings,1,{channel:f.channel,records:{old:{confirmed:false,details:{...details,mode:'paid'}}}});assert.equal(paid.ad.allowed,false);assert.equal(paid.paid.allowed,false);});
console.log('PASS merge rewards/ads: '+passed+' cases');
} finally {fs.rmSync(temp,{recursive:true,force:true});}
