import assert from'node:assert/strict';import fs from'node:fs';import os from'node:os';import path from'node:path';
import{pirateAdvanceFixture}from'./fixtures/pirate-advance.mjs';import{readAllianceRadar,runAllianceRadar}from'../src/alliance-radar.mjs';import{createUsageLedger}from'../src/automation-settings.mjs';import{exactAutomationId}from'../src/automation-policy.mjs';
import { planRadarPreview } from '../src/dispatch-preview.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'radar-parallel-'));let total=0;
for(const [name,options,want]of [['三队不同目标同时行军',{},3],['一队忙碌只派其余两队',{busy:true},2],['每日预算只够两队',{budget:1000},2],['仅有一个目标',{targets:1},1],['第一队未知不阻塞其余空闲队',{unknown:true},3],['库存回写慢也不能重复分配同一份材料',{material:true},1]]){
 const f=pirateAdvanceFixture(),s=f.settings;s.factory.demandPriority=['refugee'];s.radar={enabled:true,fleetIds:['1远征船','2远征船','3远征船'],types:['pirate','refugee'],allowMaterials:true,minDurabilityPercent:80,petrolReserve:0,dailyPetrolLimit:options.budget??1500,checkEverySeconds:30};f.player.guildId='1001007';f.config.tables.ModuleOpenCfg.data.push({moduleId:'联盟情报',playerLevel:18});f.config.tables.WorldParamCfg.data.push({paramName:'情报事件消耗汽油',paramValue:500});
 const fleets=[1,2,3].map(i=>({...structuredClone(f.fleet),buildingId:i+'远征船',state:options.busy&&i===1?3:1}));const buildings=fleets.map(v=>({...structuredClone(f.building),buildingId:v.buildingId}));const events=Array.from({length:options.targets??3},(_,i)=>({uid:String(9001+i),eventId:10001,gridIdx:100+i,state:1,createTime:10,...(options.material?{refugee:{requirements:[{id:'木材',num:1}]}}:{pirate:{type:1,level:1}})}));
 const read=f.client.request;f.client.request=async(n,b,r)=>n==='RadarInfoRequest'?{radarInfo:{events}}:n==='MyFleetsRequest'?{fleets}:n==='OnWaterRequest'?{building:buildings}:n==='AllItemRequest'?{items:[{itemId:'汽油',num:1500},{itemId:'木材',num:1}]}:read(n,b,r);
 f.client.sendWatch=async(n,b)=>{assert.equal(n,'RadarSendFleetsRequest');const id=exactAutomationId(b.uid),e=events.find(x=>x.uid===id),fleet=fleets.find(x=>x.buildingId===b.fleetBuildingIds[0]);assert.equal(e.state,1);assert.equal(fleet.state,1);f.client.writes.push({id,fleet:fleet.buildingId});if(options.unknown&&f.client.writes.length===1)throw Error('网络超时');e.state=2;fleet.state=2;fleet.targetGridIdx=e.gridIdx;};
 const ledger=createUsageLedger('a',{file:path.join(dir,String(total)+'.json')}),reports=[],args={getSettings:()=>s,enabled:()=>true,ledger,report:e=>reports.push(e)};await runAllianceRadar(f.client,f.config,f.player,args);assert.equal(f.client.writes.length,want);assert.equal(new Set(f.client.writes.map(x=>x.id)).size,want);assert.equal(new Set(f.client.writes.map(x=>x.fleet)).size,want);assert.equal(ledger.snapshot().counters.radarPetrol,want*500);await runAllianceRadar(f.client,f.config,f.player,args);assert.equal(f.client.writes.length,want);total++;console.log('通过：'+name);
}
for (const scenario of ['周订单已预留','难民优先','重复材料合计','未决库存上限','预留回读失败','临发送出现周订单','临发送出现未决消耗']) {
 const f=pirateAdvanceFixture(), settings=f.settings, now=Math.floor(Date.now()/1000);
 const ledger=createUsageLedger('隔离雷达',{file:path.join(dir,String(total)+'.json')});
 Object.assign(f.player,{guildId:'1001007',playerId:'100101'});
 Object.assign(settings.radar,{enabled:true,types:['refugee','pirate'],fleetIds:['1远征船'],allowMaterials:true,petrolReserve:0});
 settings.factory.demandPriority=scenario==='难民优先'?['refugee','merchant']:['merchant','refugee'];
 f.config.tables.ModuleOpenCfg.data.push({moduleId:'联盟情报',playerLevel:18});
 f.config.tables.WorldParamCfg.data.push({paramName:'情报事件消耗汽油',paramValue:500});
 let need=['周订单已预留','难民优先','未决库存上限'].includes(scenario)?1:0;
 const stock=scenario==='未决库存上限'?2:1;
 if (scenario==='未决库存上限') ledger.reserve({},{},{},{uniqueKey:'radar-send:'+f.player.worldId+':7000',
   details:{kind:'radarSend',eventKey:'7000',buildingId:'2远征船',materialCeilings:{木材:1},active:true}});
 const requirements=[{id:'木材',num:1}];
 if(scenario==='重复材料合计') requirements.push({id:'木材',num:1});
 const events=[{uid:'8001',eventId:81,gridIdx:101,state:1,createTime:10,refugee:{requirements}},
   {uid:'8002',eventId:82,gridIdx:102,state:1,createTime:10,pirate:{level:1}}];
 const reads=[], original=f.client.request, reports=[];
 f.client.request=async(name,...args)=>{
   reads.push(name);
   if(name==='RadarInfoRequest')return {radarInfo:{events}};
   if(name==='MyFleetsRequest')return {fleets:[f.fleet]};
   if(name==='OnWaterRequest')return {building:[f.building],workerOrder:[]};
   if(name==='AllItemRequest')return {items:[{itemId:'汽油',num:1800},{itemId:'木材',num:stock}]};
   if(name==='WeekInfoRequest')return {activityTime:need?[{type:5,period:1,startTime:now-60,endTime:now+3600}]:[]};
   if(name==='WeekOrderInfoRequest')return {order:[{id:'木材',num:need}],gotRwdId:[],isGotFinal:false};
   if(name==='CargoShipsRequest') {
     if(scenario==='预留回读失败')throw Error('模拟贸易港回读超时');
     return {ship:[]};
   }
   return original(name,...args);
 };
 f.client.sendWatch=async(name,body,{beforeSend})=>{
   const uid=exactAutomationId(body.uid);
   if(uid==='8001' && scenario==='临发送出现周订单') {
     need=1;f.client.emit('message',{name:'FinishWeekOrderResponse',body:{}});
   }
   if(uid==='8001' && scenario==='临发送出现未决消耗') {
     ledger.reserve({},{},{},{uniqueKey:'base-spend:radar-test',details:{kind:'baseSpend',worldId:String(f.player.worldId),playerId:String(f.player.playerId),materials:['木材']}});
   }
   if(!beforeSend())throw Object.assign(Error('发送前状态已变'),{notSent:true});
   assert.equal(name,'RadarSendFleetsRequest');f.client.writes.push(uid);
   const event=events.find(e=>e.uid===uid);event.state=2;Object.assign(f.fleet,{state:2,targetGridIdx:event.gridIdx});
 };
 const before=await readAllianceRadar(f.client,f.config,f.player,{settings,ledger,protocol:f.protocol});
 const preview=planRadarPreview(before,settings,ledger,f.client);
 assert.equal(reads.filter(n=>n==='AllItemRequest').length,1,'计算库存与预留只能读取一次库存');
 const previewId=['临发送出现周订单','临发送出现未决消耗','难民优先'].includes(scenario)?81:82;
 assert.deepEqual(preview.actions.filter(a=>a.kind==='radarSend').map(a=>a.label),['1远征船 → 情报 '+previewId],scenario+':'+preview.notes.join('；'));
 if(scenario==='周订单已预留') assert.match(preview.notes.join('；'),/木材需 1，可用 0.*不差钱商人预留 1/);
 if(scenario==='难民优先') assert(!reads.includes('WeekInfoRequest'),'难民最高优先无需读低优需求');
 assert.equal(f.client.writes.length,0);
 await runAllianceRadar(f.client,f.config,f.player,{getSettings:()=>settings,ledger,enabled:()=>true,protocol:f.protocol,report:e=>reports.push(e)});
 assert.deepEqual(f.client.writes,[scenario==='难民优先'?'8001':'8002'],scenario+':'+reports.map(r=>r.reason??r.error).join('；'));
 assert.equal(ledger.confirmedCounters().radarPetrol,500);
 if(scenario.startsWith('临发送'))assert.equal(ledger.hasKey('radar-send:'+f.player.worldId+':8001'),false);
 total++;console.log('通过：'+scenario+'，按当前材料预留安排情报');
}
console.log('情报多舰队专项 '+total+'/'+total+' 通过');
