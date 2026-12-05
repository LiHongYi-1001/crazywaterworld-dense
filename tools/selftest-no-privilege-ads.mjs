// 无权益广告授权与安全边界：假时钟/假client，不连接游戏、不等待真实15秒。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-no-privilege-'));
process.env.CW_DATA_DIR=dir;
const {defaultSettings,validateSettings,importAutomationSettings,SETTINGS_FORMAT,createUsageLedger}=await import('../src/automation-settings.mjs');
const {adAccess,prepareAd,takeAdSlot,coolAd,beginAdRound,endAdRound,claimAdShop,cancelAdWaits}=await import('../src/ad-shop.mjs');
const {claimAfkAd,claimAdSpeedUps}=await import('../src/ad-rewards.mjs');
const {recruitWithSkipAds}=await import('../src/extra-free-rewards.mjs');
const {riverActivity,compassActivity}=await import('../src/seasonal-activities.mjs');
const {executeTrialSweep}=await import('../src/trial-sweeps.mjs');
const {trialModesFixture}=await import('./fixtures/trial-modes.mjs');
const {runLoop}=await import('../src/loop.mjs');
const {GameClient}=await import('../src/client.mjs');
let serial=0,passed=0;
const channel={clientInfo:{channelId:'1400',appId:'14021170',originVersion:'1.0'},language:'zh_CN'};
const config={materialName:x=>x,tables:{AdvChannelCfg:{data:[{key:'1400',isOpen:true}]},ModuleOpenCfg:{data:[{moduleId:'广告',playerLevel:9}]},VipLevelCfg:{data:[{level:0,effects:[]},{level:3,effects:[['免广告',1]]}]},AdvEffectCfg:{data:[1,2,3,4,5,6,7,8].map(id=>({id,dailyLimit:3}))},BuildingUnlockCfg:{data:[{buildingType:'博物馆',buildingId:'1博物馆'}]},SnowBallGiftCfg:{data:[{packId:40,price:-1,limitCount:1}]},LinkageLSRLimitPackCfg:{data:[{packId:30,price:-1,limitCount:1}]}}};
const now=()=>Math.floor(Date.now()/1000), reward={reward:{asset:[{id:'GOLD',num:1}]}};
async function clocked(work,tick=()=>{}) {
 const realNow=Date.now,realTimer=globalThis.setTimeout;let time=Date.UTC(2026,10,7,4),elapsed=0;
 Date.now=()=>time;
 globalThis.setTimeout=(fn,ms,...args)=>{queueMicrotask(()=>{time+=ms;elapsed+=ms;tick(elapsed);fn(...args);});return 0;};
 try {return await work({advance:ms=>{time+=ms;},elapsed:()=>elapsed});}finally{Date.now=realNow;globalThis.setTimeout=realTimer;}
}
async function test(name,fn){await fn();passed++;console.log('通过：'+name);}
function fixture(){
 const id='case-'+(++serial),settings=defaultSettings();settings.ads={noPrivilege:true,waitSeconds:15};
 const player={playerId:id,worldId:'2001001',level:40,vip:{vipLevel:0}},client=new EventEmitter();client.connected=true;client.sent=[];
 const state={used:Object.fromEntries([1,2,3,4,5,6,7,8].map(x=>[x,0])),shop:0,river:0,hero:0,antique:0,start:now()-5,timeout:null,reject:null,onWatch:null,
  buildings:[{buildingId:'1木工厂',type:'木工厂',factory:{factoryQ:[{idx:0,productId:'木板',finishTime:now()+3600}]}},{buildingId:'1民居',type:'民居',buildFinishTime:now()+3600},{buildingId:'1博物馆',level:1}],museum:{caseIndex:0,upgradeFinishTime:now()+3600}};
 client.festivals=[{activityId:'33',type:'捞尸人联动活动',startTime:now()-10,endTime:now()+10000,subActivity:[{subActivityType:27},{subActivityType:28},{subActivityType:10,dailySelectGift:{boughtTimes:{}}}]}];
 client.request=async(n,b={})=>{client.sent.push({n,b,at:Date.now()});if(state.timeout===n)throw Error('timeout');if(state.reject===n)throw Object.assign(Error('adv not finished'),{prompt:{args:['adv not finished']},request:n});
  if(n==='FirstChargeRequest')return {firstCharge:{record:[]}};
  if(n==='WatchAdvRequest'){state.onWatch?.(b);return {};}
  if(n==='OnWaterRequest')return structuredClone({building:state.buildings,adv:Object.entries(state.used).map(([id,gotTimes])=>({id:+id,gotTimes}))});
  if(n==='AfkInfoRequest')return {afkInfo:{level:1,afkStartTime:state.start}};
  if(n==='DrawAfkRewardRequest'){state.used[1]++;return {afkStartTime:state.start,reward:{assetPackage:{asset:[{id:'GOLD',num:1}]}}};}
  if(n==='AdvShopInfoRequest')return {product:[{id:10,max:3,gotTimes:state.shop,asset:{id:'GOLD',num:1}}]};
  if(n==='GotAdvRewardRequest'){if(b.type===4)state.river++;else if(!b.type)state.shop++;return reward;}
  if(n==='SnowballDetailRequest')return {giftBuy:[{packId:40,bought:state.river}]};
  if(n==='RecruitInfoRequest')return {hero:{recruitTimes:state.hero},antique:{recruitTimes:state.antique}};
  if(n==='RecruitStartRequest'){state.hero++;state.used[2]++;return {recruitData:{}};}
  if(n==='AntiqueRecruitRequest'){state.antique++;state.used[7]++;return {recruitData:{}};}
  if(n==='SpeedUpFactoryProduceRequest'){state.used[6]++;state.buildings[0].factory.factoryQ[0].finishTime-=1800;return {};}
  if(n==='SpeedUpUpgradeBuildingRequest'){state.used[8]++;state.buildings[1].buildFinishTime-=1800;return {};}
  if(n==='MuseumInfoRequest')return structuredClone({exhibitions:[{exhibitionId:1,cases:[state.museum]}]});
  if(n==='MuseumSpeedUpCaseRequest'){state.used[8]++;state.museum.upgradeFinishTime-=1800;return {};}
  throw Error('unexpected '+n);
 };
 client.sendWatch=(n,b)=>client.request(n,b);
 const file=path.join(dir,id+'.json'),ledger=createUsageLedger(id,{file}),out=[];
 const schedule={due:()=>true,now,nextDay:()=>Math.floor((Date.now()+28800000)/86400000)*86400+57600,defer(){},clear(){}};
 const ctx={...channel,player,ledger,getSettings:()=>settings,settings:()=>settings,enabled:()=>true,report:x=>out.push(x),scheduler:schedule,schedule};
 return {id,client,state,settings,player,file,ledger,out,ctx,count:n=>client.sent.filter(x=>x.n===n).length};
}
// 真GameClient方法+假socket/codec：验证读取门排队与发送前同步复核，不碰真实网络。
function gatedFixture({privileged=false}={}){
  const id='gated-'+(++serial),settings=defaultSettings();settings.ads={noPrivilege:!privileged,waitSeconds:5};
  const player={playerId:id,worldId:'2001001',level:40,vip:{vipLevel:privileged?3:0}},out=[];
  const client=Object.setPrototypeOf(new EventEmitter(),GameClient.prototype),sent=[];
  const replies={'FirstChargeRequest':['FirstChargeResponse',{firstCharge:{record:[]}}],'AfkInfoRequest':['AfkInfoResponse',{afkInfo:{level:1,afkStartTime:Math.floor(Date.now()/1000)-5}}],'OnWaterRequest':['OnWaterResponse',{adv:[{id:1,gotTimes:0}]}],'WatchAdvRequest':['OkResponse',{}]};
  const f={id,client,sent,settings,player,out,hook:null};
  Object.assign(client,{socket:{readyState:1,send:frame=>{sent.push(frame);try{f.hook?.(frame);}catch(e){throw e;}const reply=replies[frame.name];if(reply)queueMicrotask(()=>client.onMessage({seq:0,name:reply[0],body:structuredClone(reply[1])}));},close:()=>{client.socket=null;}},codec:{encode:(name,seq,body)=>({name,seq,body}),decode:value=>value},pending:[],watchers:[],readGate:null,readTail:null,sendOrder:0,sendSeqNo:1,recvSeqNo:null,ackTimer:null,gapTimer:null,tickTimer:null,promptNames:{},state:'READY',stopping:false,serverClockOffsetMs:0,pingAttempts:new Map(),connectionEpoch:0});
  const file=path.join(dir,id+'.json');
  f.ledger=createUsageLedger(id,{file});
  f.ctx={...channel,player,ledger:f.ledger,getSettings:()=>settings,enabled:()=>true,report:x=>out.push(x)};
  f.frames=n=>sent.filter(x=>x.name===n).length;
  return f;
}
try {
await test('默认关闭/15秒，5和120有效，越界/字符串拒绝；旧配置只补默认',async()=>{const s=defaultSettings(),expected={noPrivilege:false,waitSeconds:15,heroRecruitConfirmed:'',antiqueRecruitConfirmed:''};assert.deepEqual(s.ads,expected);for(const n of [5,120]){s.ads.waitSeconds=n;validateSettings(s);}for(const n of [4,121,'15',NaN]){s.ads.waitSeconds=n;assert.throws(()=>validateSettings(s));}delete s.ads;const result=importAutomationSettings({format:SETTINGS_FORMAT,version:1,settings:s});assert.deepEqual(result.ads,expected);});
await test('默认拒绝，明确授权15秒后才能领取；不播放视频',()=>clocked(async c=>{const f=fixture();f.settings.ads.noPrivilege=false;await claimAfkAd(f.client,config,f.ctx);assert.equal(f.count('WatchAdvRequest'),0);f.settings.ads.noPrivilege=true;beginAdRound(f.client);await claimAfkAd(f.client,config,f.ctx);assert.equal(f.count('DrawAfkRewardRequest'),1);assert.equal(c.elapsed(),15000);assert.equal(f.client.sent.find(x=>x.n==='DrawAfkRewardRequest').at-f.client.sent.find(x=>x.n==='WatchAdvRequest').at,15000);}));
await test('有权益立即领取且不占用无权益轮次名额',()=>clocked(async c=>{const f=fixture();f.player.vip.vipLevel=3;beginAdRound(f.client);await claimAfkAd(f.client,config,f.ctx);assert.equal(c.elapsed(),0);f.player.vip.vipLevel=0;const access=await adAccess(f.client,config.tables,f.ctx);assert(takeAdSlot(f.client,access,{target:'another'}));}));
for(const mode of ['总开关','任务开关','暂停断线','跨日','角色切换','等待时间变更'])await test('等待期间'+mode+'取消最终领奖',async()=>{let f,on=true;await clocked(async()=>{f=fixture();f.ctx.enabled=()=>on;beginAdRound(f.client);await claimAfkAd(f.client,config,f.ctx);assert.equal(f.count('DrawAfkRewardRequest'),0);assert.equal(Object.values(f.ledger.keyRecords()).filter(x=>x.details?.kind==='adEffect').length,0);},elapsed=>{if(elapsed!==200)return;if(mode==='总开关')f.settings.ads.noPrivilege=false;else if(mode==='任务开关')on=false;else if(mode==='暂停断线')f.client.connected=false;else if(mode==='跨日')f.client.serverClockOffsetMs=86400000;else if(mode==='角色切换')f.player.playerId='changed';else f.settings.ads.waitSeconds=5;});});
await test('AFK不绕过共享名额；所有入口整轮总计一次等待',()=>clocked(async c=>{const f=fixture();beginAdRound(f.client);await claimAfkAd(f.client,config,f.ctx);await claimAdShop(f.client,config,f.ctx);await recruitWithSkipAds(f.client,config,f.ctx);await riverActivity(f.client,config,{...f.ctx,key:'riverHelp'});await compassActivity(f.client,config,{...f.ctx,key:'compassAdGift'});await claimAdSpeedUps(f.client,config,f.ctx);assert.equal(f.count('WatchAdvRequest'),1);assert.equal(c.elapsed(),15000);endAdRound(f.client);beginAdRound(f.client);await claimAdShop(f.client,config,f.ctx);assert.equal(f.count('WatchAdvRequest'),2);}));
for(const [label,key,fn,request] of [
 ['商店','adShop',claimAdShop,'GotAdvRewardRequest'],['英雄招募','heroAdRecruit',recruitWithSkipAds,'RecruitStartRequest'],['藏品招募','antiqueAdRecruit',recruitWithSkipAds,'AntiqueRecruitRequest'],
 ['走江','riverHelp',riverActivity,'GotAdvRewardRequest'],['罗盘','compassAdGift',compassActivity,'GotAdvRewardRequest'],
 ['生产','adSpeedUpProduce',claimAdSpeedUps,'SpeedUpFactoryProduceRequest'],['建筑','adSpeedUpBuilding',claimAdSpeedUps,'SpeedUpUpgradeBuildingRequest'],['展柜','adSpeedUpMuseum',claimAdSpeedUps,'MuseumSpeedUpCaseRequest']
])await test(label+'接入真实等待通道',()=>clocked(async c=>{const f=fixture();beginAdRound(f.client);await fn(f.client,config,{...f.ctx,key,enabled:k=>!k||k===key});assert.equal(f.count(request),1);assert.equal(c.elapsed(),15000);}));
for(const [label,key,fn,request] of [
 ['商店','adShop',claimAdShop,'GotAdvRewardRequest'],['英雄','heroAdRecruit',recruitWithSkipAds,'RecruitStartRequest'],['藏品','antiqueAdRecruit',recruitWithSkipAds,'AntiqueRecruitRequest'],['走江','riverHelp',riverActivity,'GotAdvRewardRequest'],['罗盘','compassAdGift',compassActivity,'GotAdvRewardRequest'],['生产','adSpeedUpProduce',claimAdSpeedUps,'SpeedUpFactoryProduceRequest'],['建筑','adSpeedUpBuilding',claimAdSpeedUps,'SpeedUpUpgradeBuildingRequest'],['展柜','adSpeedUpMuseum',claimAdSpeedUps,'MuseumSpeedUpCaseRequest']
])await test(label+'等待期间关闭总开关均取消最终发送',async()=>{let f;await clocked(async()=>{f=fixture();beginAdRound(f.client);await fn(f.client,config,{...f.ctx,key,enabled:k=>!k||k===key});assert.equal(f.count(request),0);assert.equal(Object.values(f.ledger.keyRecords()).filter(r=>!r.confirmed&&r.details?.kind!=='adCooldown').length,0);},n=>{if(n===200)f.settings.ads.noPrivilege=false;});});
await test('AFK等待超过60秒窗口不领取；生产槽换任务不加速',async()=>{await clocked(async()=>{const f=fixture();f.settings.ads.waitSeconds=120;beginAdRound(f.client);await claimAfkAd(f.client,config,f.ctx);assert.equal(f.count('DrawAfkRewardRequest'),0);});let f;await clocked(async()=>{f=fixture();beginAdRound(f.client);await claimAdSpeedUps(f.client,config,{...f.ctx,enabled:k=>k==='adSpeedUpProduce'});assert.equal(f.count('SpeedUpFactoryProduceRequest'),0);},n=>{if(n===200)f.state.buildings[0].factory.factoryQ[0].productId='替换任务';});});
await test('拒绝冷却5分钟，手动参数和重连新client不能绕过',()=>clocked(async c=>{const f=fixture();f.state.reject='DrawAfkRewardRequest';beginAdRound(f.client);await claimAfkAd(f.client,config,f.ctx);const other=new EventEmitter();other.connected=true;other.request=f.client.request;const context={...f.ctx,ledger:createUsageLedger(f.id,{file:f.file})};let access=await adAccess(other,config.tables,context);assert.equal(takeAdSlot(other,access,{target:'effect:1',manual:true}),false);c.advance(300001);access=await adAccess(other,config.tables,context);assert.equal(takeAdSlot(other,access,{target:'effect:1',manual:true}),true);}));
await test('商店未知持久防重，重建client与ledger不重复申请领取',()=>clocked(async()=>{const f=fixture();f.state.timeout='GotAdvRewardRequest';beginAdRound(f.client);await claimAdShop(f.client,config,f.ctx);const other=new EventEmitter();other.connected=true;other.request=f.client.request;other.sendWatch=f.client.sendWatch;beginAdRound(other);await claimAdShop(other,config,{...f.ctx,ledger:createUsageLedger(f.id,{file:f.file})});assert.equal(f.count('GotAdvRewardRequest'),1);assert.equal(f.count('WatchAdvRequest'),1);}));
await test('招募等待取消明确未发送释放领取预留，发出未知保留',async()=>{let f;await clocked(async()=>{f=fixture();await recruitWithSkipAds(f.client,config,{...f.ctx,enabled:k=>k==='heroAdRecruit'});assert.equal(f.count('RecruitStartRequest'),0);assert.equal(Object.keys(f.ledger.keyRecords()).length,0);},n=>{if(n===200)f.settings.ads.noPrivilege=false;});await clocked(async()=>{f=fixture();f.state.timeout='RecruitStartRequest';await recruitWithSkipAds(f.client,config,{...f.ctx,enabled:k=>k==='heroAdRecruit'});await recruitWithSkipAds(f.client,config,{...f.ctx,enabled:k=>k==='heroAdRecruit'});assert.equal(f.count('RecruitStartRequest'),1);assert(Object.values(f.ledger.keyRecords()).some(x=>!x.confirmed&&x.details.kind==='adRecruit'));});});
await test('走江等待取消释放checkedAction领取预留',async()=>{let f;await clocked(async()=>{f=fixture();await riverActivity(f.client,config,{...f.ctx,key:'riverHelp'});assert.equal(f.count('GotAdvRewardRequest'),0);assert.equal(Object.keys(f.ledger.keyRecords()).length,0);},n=>{if(n===200)f.settings.ads.noPrivilege=false;});});
await test('试炼无权益等待成功及取消预留，付费路径不受影响',async()=>{
 for(const cancel of [false,true]){let f;await clocked(async c=>{f=trialModesFixture();f.settings.ads={noPrivilege:true,waitSeconds:15};f.config={...f.config,tables:{...f.config.tables,VipLevelCfg:{data:f.config.tables.VipLevelCfg.data.map(x=>({...x,effects:x.effects.filter(e=>e[0]!=='免广告')}))}}};const request=f.client.request.bind(f.client);f.client.request=async(n,...rest)=>n==='FirstChargeRequest'?{firstCharge:{record:[]}}:request(n,...rest);const ledger=createUsageLedger('trial-'+(++serial),{file:path.join(dir,'trial-'+serial+'.json')});beginAdRound(f.client);const r=await executeTrialSweep(f.client,f.protocol,f.config,f.player,1,'ad',{getSettings:()=>f.settings,ledger,channel:f.channel,enabled:()=>true});if(cancel){assert(r.skipped);assert.equal(Object.keys(ledger.keyRecords()).length,0);}else{assert(r.ok,JSON.stringify(r));assert.equal(c.elapsed(),15000);}},n=>{if(cancel&&n===200)f.settings.ads.noPrivilege=false;});}
});
await test('正常loop入口共享轮次令牌，不因AFK优先而再等商店',()=>clocked(async c=>{const f=fixture();for(const key of ['afkAd','adShop'])f.settings.schedule[key]=true;f.settings.loop.world=false;await runLoop(f.client,{}, {config,player:f.player,adChannel:channel,allowMutate:true,rounds:1,getSettings:()=>f.settings,usageLedger:f.ledger,isEnabled:k=>['afkAd','adShop'].includes(k)});assert.equal(f.count('WatchAdvRequest'),1);assert.equal(c.elapsed(),15000);}));
await test('设置保存后旧授权不可逆：关闭又立即重新开启也不能续领旧等待',async()=>{
  const f=gatedFixture();beginAdRound(f.client);
  const watchSent=new Promise(resolve=>{f.hook=frame=>{if(frame.name==='WatchAdvRequest')resolve();};});
  const claim=claimAfkAd(f.client,config,f.ctx);
  await watchSent;
  cancelAdWaits(f.client);f.settings.ads.noPrivilege=false; // 第一次保存：关闭
  cancelAdWaits(f.client);f.settings.ads.noPrivilege=true; // 第二次保存：重新开启
  f.client.onMessage({seq:0,name:'OkResponse',body:{}}); // 服务器此刻才确认广告申请
  await claim;
  assert.equal(f.frames('DrawAfkRewardRequest'),0);
  assert(!Object.values(f.ledger.keyRecords()).some(r=>!r.confirmed&&r.details?.kind==='adEffect'));
  f.client.stop();
});
await test('最终领奖在读取门排队时撤销授权，放行后不发送且释放预留',async()=>{
  const f=gatedFixture({privileged:true});beginAdRound(f.client);
  let water=0;let openGate;
  const gateHeld=new Promise(resolve=>{openGate=resolve;});
  const release={promise:null,resolve:null};release.promise=new Promise(r=>release.resolve=r);
  f.hook=frame=>{if(frame.name!=='OnWaterRequest')return;if(++water!==2)return;
  f.readJob=f.client.interleaveRead(async()=>{openGate();await release.promise;});};
  const claim=claimAfkAd(f.client,config,f.ctx);
  await gateHeld; // 复核请求已挂在读取门后，最终领奖尚未发送
  cancelAdWaits(f.client);f.settings.ads.noPrivilege=false; // 保存关闭，连接仍保持
  release.resolve();await f.readJob;
  await claim;
  assert.equal(f.frames('DrawAfkRewardRequest'),0);
  assert(!Object.values(f.ledger.keyRecords()).some(r=>!r.confirmed&&r.details?.kind==='adEffect'));
  assert(f.out.some(x=>x.skipped));
  f.client.stop();
});
await test('beforeSend在真正发送前同步拦截：过读取门后撤销则标notSent并不上线',async()=>{
  const f=gatedFixture();let ok=true;
  let openGate;const gateHeld=new Promise(resolve=>{openGate=resolve;});
  const release={promise:null,resolve:null};release.promise=new Promise(r=>release.resolve=r);
  const read=f.client.interleaveRead(async()=>{openGate();await release.promise;});
  await gateHeld;
  const pendingWrite=f.client.request('DrawAfkRewardRequest',{},'DrawAfkRewardResponse',1000,{beforeSend:()=>ok});
  assert.equal(f.frames('DrawAfkRewardRequest'),0);
  ok=false; // 排队期间撤销授权
  release.resolve();await read;
  await assert.rejects(pendingWrite,error=>error.notSent===true&&error.released===true);
  assert.equal(f.frames('DrawAfkRewardRequest'),0);
  f.client.stop();
});
console.log(`无权益广告专项 ${passed}/${passed} 通过（假时钟，无真实账号网络）`);
}finally{fs.rmSync(dir,{recursive:true,force:true});}
