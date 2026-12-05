import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {loadProtocol} from '../src/proto.mjs';import {defaultSettings,createUsageLedger} from '../src/automation-settings.mjs';import {readWelfareProgression,churnTaskProgress} from '../src/welfare-progression.mjs';import {readWelfareExtras,serviceWelfareExtras} from '../src/welfare-extras.mjs';
import { executeWeekChipPlan, readWeekChipPlan } from '../src/week-chip.mjs';
const protocol=loadProtocol(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-progress-welfare-'));let total=0,serial=0;const test=async(name,fn)=>{await fn();console.log('通过：'+name);total++;};
function fixture(){const settings=defaultSettings();Object.assign(settings.welfareExtras,{enabled:true,churnTasks:true,churnFreePacks:true,passStage:true,dailyLimit:20});const now=Math.floor(Date.now()/1000),dayStart=Math.floor((now+28800)/86400)*86400-28800,player={worldId:'1000001',playerId:'9007199254740993',level:50,mainlineStage:11,vip:{vipLevel:0}},churn={type:1,startTime:dayStart,endTime:dayStart+3*86400,taskSeason:1,task:[{type:'登录天数',num:1,stats:[]},{type:'抢占货轮',num:999,stats:[{color:3,num:1},{color:4,num:2}]},{type:'单笔支付',num:999,stats:[{level:5,num:1},{level:6,num:1}]}],gotTaskId:[],paidPack:[]},passes={1:{maxOpenStage:1,activePay:false,got:[],rwdStage:[1]}},table=data=>({data}),config={tables:{ChurnSevenDayTaskCfg:table([{taskId:101,season:1,day:1,order:1,taskType:'登录天数',target:1,param:'',desc:'登录'},{taskId:102,season:1,day:1,order:2,taskType:'抢占货轮',target:2,param:'紫',desc:'紫货轮'},{taskId:103,season:1,day:2,order:1,taskType:'登录天数',target:1,param:'',desc:'第二天'},{taskId:104,season:1,day:1,order:3,taskType:'单笔支付',target:1,param:'6',desc:'已发生的单笔支付'}]),ChurnLimitPaidPackCfg:table([{paidPackId:1000,price:0,limitCount:1,vip:0,season:1,name:'免费'},{paidPackId:1001,price:128,limitCount:1,vip:0,season:1,name:'付费'},{paidPackId:1002,price:0,limitCount:1,vip:5,season:1,name:'VIP资格包'},{paidPackId:2000,price:0,limitCount:1,vip:0,season:2,name:'后续赛季'}]),PassStagePackCfg:table([{stage:1,rwdId:1,needStage:10,freeReward:[['GOLD',1]],payReward:[['GOLD',1]]},{stage:1,rwdId:2,needStage:11,freeReward:[['GOLD',1]],payReward:[]}])}},writes=[],reports=[];let mode='',hook=null;
 const client={connected:true,serverClockOffsetMs:(dayStart+12*3600-now)*1000,request:async(name,body={},response,timeout,opts)=>{if(name==='ChurnInfoRequest')return churn;if(name==='PassStageStateRequest')return{isOver:false,maxOpenStage:1};if(name==='PassStageRequest')return passes[body.stage];hook?.();if(opts.beforeSend()!==true)throw Object.assign(Error('未发送'),{notSent:true});protocol[name].decode(protocol[name].encode(body).finish());writes.push({name,body});if(mode==='unknown')throw Error('结果未知');if(name==='ChurnGotTaskRequest')churn.gotTaskId.push(body.taskId);else if(name==='ChurnGotFreeRequest')churn.paidPack.push({packId:body.id,times:1});else if(name==='PassStageGotRewardRequest'){passes[1].got=[{id:1,freeGot:true,payGot:passes[1].activePay}];}else throw Error('未声明动作');return{reward:{asset:[{id:'GOLD',num:1}]},got:passes[1].got};}};
 const ledger=createUsageLedger('qa',{file:path.join(dir,++serial+'.json')}),run=()=>serviceWelfareExtras(client,config,{player,getSettings:()=>settings,ledger,enabled:()=>true,report:r=>reports.push(r)});return{settings,player,churn,passes,config,client,ledger,writes,reports,run,mode:v=>mode=v,hook:v=>hook=v};}
await test('成长助力只领已完成且已开放日的任务，不执行支付等任务动作',async()=>{const f=fixture();for(let i=0;i<6;i++)await f.run();assert.deepEqual(f.writes.filter(r=>r.name==='ChurnGotTaskRequest').map(r=>r.body.taskId),[101,102,104]);assert.ok(f.writes.every(r=>['ChurnGotTaskRequest','ChurnGotFreeRequest','PassStageGotRewardRequest'].includes(r.name)));});
await test('品质和数额任务依据对应统计，不用总num999绕过参数',async()=>{const f=fixture(),cfg=f.config.tables.ChurnSevenDayTaskCfg.data;assert.equal(churnTaskProgress(f.config,f.churn,cfg[1]),2);f.churn.task[1].stats=[{color:3,num:100}];assert.equal(churnTaskProgress(f.config,f.churn,cfg[1]),0);f.churn.task[2].stats=[{level:5,num:100}];assert.equal(churnTaskProgress(f.config,f.churn,cfg[3]),0);});
await test('零元包严格限制当前赛季、VIP与price0，不读取付费购买入口',async()=>{const f=fixture();Object.assign(f.settings.welfareExtras,{churnTasks:false,passStage:false});await f.run();await f.run();assert.deepEqual(f.writes,[{name:'ChurnGotFreeRequest',body:{id:1000}}]);});
await test('通关礼包门槛是mainlineStage严格大于needStage，不能提前领',async()=>{const f=fixture();Object.assign(f.settings.welfareExtras,{churnTasks:false,churnFreePacks:false});f.player.mainlineStage=10;await f.run();assert.equal(f.writes.length,0);f.player.mainlineStage=11;await f.run();assert.equal(f.writes.length,1);assert.deepEqual(f.passes[1].got,[{id:1,freeGot:true,payGot:false}]);});
await test('已购通关档随现有领取接口一并领取，不发购买请求',async()=>{const f=fixture();Object.assign(f.settings.welfareExtras,{churnTasks:false,churnFreePacks:false});f.passes[1].activePay=true;await f.run();assert.equal(f.passes[1].got[0].payGot,true);assert.equal(f.writes[0].name,'PassStageGotRewardRequest');});
await test('闯关达标结束后不读档位，每日额度已用完时不领已达标奖励',async()=>{
 const f=fixture();
 Object.assign(f.settings.welfareExtras,{churnTasks:false,churnFreePacks:false,dailyLimit:1});
 f.ledger.confirm(f.ledger.reserve({welfareExtraActions:1}));
 const eligible=await readWelfareProgression(f.client,f.config,f.player,f.settings);
 assert.equal(eligible.actions.length,1);
 assert.match(eligible.notes[0],/达标未领 1 组/);
 await f.run();assert.deepEqual(f.writes,[]);
 f.client.request=async name=>{
  assert.equal(name,'PassStageStateRequest');
  return{isOver:true,maxOpenStage:1};
 };
 const closed=await readWelfareProgression(f.client,f.config,f.player,f.settings);
 assert.deepEqual(closed.actions,[]);assert.match(closed.notes[0],/已结束/);
});
await test('未知只阻同一期同奖励，其他成长任务继续，回读后核销',async()=>{
 const f=fixture();f.mode('unknown');await f.run();f.mode('');
 await f.run();assert.deepEqual(f.writes.map(w=>w.body.taskId),[101,102]);
 const before=structuredClone(f.ledger.keyRecords());
 const plan=await readWelfareExtras(f.client,f.config,f.player,f.settings,{ledger:f.ledger,churnOnly:true});
 assert.ok(plan.actions.every(a=>a.body.taskId!==101));assert.ok(plan.actions.some(a=>a.body.taskId===104));
 assert.deepEqual(f.ledger.keyRecords(),before);f.churn.gotTaskId.push(101);await f.run();
 assert.equal(Object.values(f.ledger.keyRecords()).some(r=>!r.confirmed),false);assert.equal(f.writes.length,2);
});
await test('闯关整组领取跨档防重，全部旧档确认后可以接续新增档',async()=>{
 const f=fixture();Object.assign(f.settings.welfareExtras,{churnTasks:false,churnFreePacks:false});
 f.mode('unknown');await Promise.all([f.run(),f.run()]);assert.equal(f.writes.length,1);
 f.player.mainlineStage=12;f.mode('');
 const preview=()=>readWelfareExtras(f.client,f.config,f.player,f.settings,{ledger:f.ledger});
 assert.deepEqual((await preview()).actions,[]);await f.run();assert.equal(f.writes.length,1);
 f.passes[1].got=[{id:1,freeGot:true,payGot:false}];await f.run();
 assert.deepEqual((await preview()).actions[0].eligible.map(t=>t.id),[2]);
 f.passes[1].got=[];assert.deepEqual((await preview()).actions,[]);await f.run();
 assert.equal(f.writes.length,1,'曾确认的旧档出现在重叠批次中不会重复发送');
 const previous=Object.values(f.ledger.keyRecords()).find(r=>r.details?.expected?.kind==='passStage');
 assert.throws(()=>f.ledger.reserve({welfareExtraActions:1},{},{},{
  uniqueKey:previous.details.welfareSlot+'concurrent',details:{...previous.details,
   expected:{...previous.details.expected,eligible:[...previous.details.expected.eligible,{id:2,free:true,paid:false}]}}
 }),/已记账档位/,'在预览后由另一个执行者确认的档位也在同一写事务拦截');
});
await test('过期活动和读取门撤销均不发，未发送释放操作日限',async()=>{const f=fixture();f.churn.endTime=f.churn.startTime;f.settings.welfareExtras.passStage=false;await f.run();assert.equal(f.writes.length,0);const g=fixture();g.hook(()=>g.settings.welfareExtras={...g.settings.welfareExtras});await g.run();assert.equal(g.writes.length,0);assert.equal(g.ledger.snapshot().counters.welfareExtraActions,0);});
await test('只读映射计划不写账本或制造达标进度',async()=>{const f=fixture(),old=structuredClone(f.churn);const plan=await readWelfareProgression(f.client,f.config,f.player,f.settings);assert.ok(plan.actions.length);assert.deepEqual(f.ledger.keyRecords(),{});assert.deepEqual(f.churn,old);assert.equal(f.writes.length,0);});
await test('硅晶达标按轮次和已有积分领档，不为积分采购或重复领',async()=>{const f=fixture();Object.assign(f.settings.welfareExtras,{churnTasks:false,churnFreePacks:false,passStage:false,chipMilestones:true});const now=Math.floor((Date.now()+f.client.serverClockOffsetMs)/1000),event={type:6,period:3001,startTime:now-60,endTime:now+3600},chip={round:1,score:1000,gotTaskId:[],gifts:[]},old=f.client.request;f.config.tables.WeekChipPeriodCfg={data:[{periodId:3001,round:5}]};f.config.tables.WeekChipPointsCfg={data:[{rwdId:1,amount:1000},{rwdId:2,amount:2000}]};f.client.request=async(name,body,...rest)=>{if(name==='WeekInfoRequest')return{activityTime:[event]};if(name==='WeekChipInfoRequest')return chip;if(name==='WeekChipGotTaskRequest'){assert.equal(rest[2].beforeSend(),true);protocol[name].decode(protocol[name].encode(body).finish());f.writes.push({name,body});chip.gotTaskId.push(body.taskId);return{round:chip.round,gotTaskId:chip.gotTaskId,reward:{asset:[{id:'GOLD',num:1}]}};}return old(name,body,...rest);};await f.run();await f.run();assert.deepEqual(f.writes,[{name:'WeekChipGotTaskRequest',body:{round:1,taskId:1}}]);});
function chipFixture() {
 const f=fixture(), start=Math.floor((Date.now()+f.client.serverClockOffsetMs)/1000);
 const event={type:6,period:3001,startTime:start-30,endTime:start+1800};
 const info={round:2,score:110,gotTaskId:[],gifts:[]}, stock=new Map([['绿芯片宝箱',4]]);
 const table=data=>({data});
 Object.assign(f.config.tables,{
  WeekChipPeriodCfg:table([{periodId:3001,round:5}]),
  WeekChipPointsCfg:table([{rwdId:1,amount:50,reward:[['绿芯片宝箱',5]]},{rwdId:2,amount:100}]),
  WeekChipPackCfg:table([{packId:1000,price:0,buyLimit:1,reward:[['白芯片宝箱',10]]}]),
  BuildingUnlockCfg:table([{buildingId:'1芯片厂',buildingType:'芯片厂'}]),
 });
 let unknown=false;
 const applyOpen=({item})=>{
  assert.equal(item.itemId,'绿芯片宝箱');
  assert.ok(stock.get(item.itemId)>=item.num);
  stock.set(item.itemId,stock.get(item.itemId)-item.num);info.score+=item.num*10;
 };
 f.client.request=async (name,body,response,timeout,options)=>{
  let reply;
  if(name==='WeekInfoRequest')reply={activityTime:[event]};
  else if(name==='WeekChipInfoRequest')reply=info;
  else if(name==='OnWaterRequest')reply={building:[{buildingId:'1芯片厂',level:1}]};
  else if(name==='AllItemRequest')reply={items:[...stock].map(([itemId,num])=>({itemId,num}))};
  else {
   assert.ok(options.beforeSend());
   protocol[name].decode(protocol[name].encode(body).finish());
   f.writes.push({name,body});
   if(name==='WeekChipGotFreeRequest'){info.gifts=[{giftId:1000,paidTimes:1}];stock.set('白芯片宝箱',10);reply={};}
   else if(name==='ChipChestOpenRequest'){
    if(unknown)throw Error('模拟回包超时');
    applyOpen(body);reply={addScore:body.item.num*10};
   } else if(name==='WeekChipGotTaskRequest'){
    assert.equal(body.round,2);
    assert.ok(info.score>=100+body.taskId*50);
    if(body.taskId===1){info.gotTaskId.push(1);stock.set('绿芯片宝箱',stock.get('绿芯片宝箱')+5);}
    else {info.round++;info.gotTaskId=[];}
    reply={round:info.round,gotTaskId:info.gotTaskId};
   } else assert.fail('意外请求 '+name);
  }
  return protocol[response].decode(protocol[response].encode(reply).finish());
 };
 return {...f,event,info,applyOpen,timeoutOpen:()=>{unknown=true;},
  plan:()=>readWeekChipPlan(f.client,f.config,f.player,f.ledger),
  execute:key=>executeWeekChipPlan(f.client,f.config,f.player,f.ledger,key,()=>true)};
}
await test('硅晶本轮加工由档位返晶接续，最后领奖跨到下一轮即停',async()=>{
 const f=chipFixture(), plan=await f.plan();
 assert.deepEqual(plan.progress,{round:2,total:110,score:10,target:100});
 assert.deepEqual({stock:plan.inventoryPoints,tier:plan.nextTier,end:plan.eventEndAt},
  {stock:40,tier:{amount:50,gap:40,gapAfterInventory:0},end:f.event.endTime});
 assert.deepEqual(plan.steps.map(step=>step.kind),['gift','open','tier','open','tier']);
 assert.deepEqual(f.writes,[]);
 const result=await f.execute(plan.key);
 assert.equal(result.progress.round,3);
 assert.equal(result.results.length,5);
 assert.ok(result.results.every(row=>row.status==='confirmed'));
 assert.deepEqual(f.writes.filter(row=>row.name==='ChipChestOpenRequest').map(row=>row.body.item.num),[4,5]);
 assert.equal(f.ledger.snapshot().uncertain,0);
 await assert.rejects(f.execute(plan.key),/重新预览|不足|已结束/);
 assert.equal(f.writes.length,5);
});
await test('硅晶缺口只算下一未领档，库存折分与已加工进度分开',async()=>{
 const f=chipFixture();f.info.gotTaskId=[1];f.info.score=150;
 const plan=await f.plan();
 assert.equal(plan.inventoryPoints,40);
 assert.deepEqual(plan.nextTier,{amount:100,gap:50,gapAfterInventory:10});
 f.info.score=200;
 assert.deepEqual((await f.plan()).nextTier,{amount:100,gap:0,gapAfterInventory:0});
 assert.deepEqual(f.writes,[]);
});
await test('加工超时后拒绝重复提交，库存和本轮积分回读吻合才出现后续领奖',async()=>{
 const f=chipFixture(), plan=await f.plan();
 f.timeoutOpen();
 assert.equal((await f.execute(plan.key)).results.at(-1).status,'unknown');
 const blocked=await f.plan();
 assert.deepEqual(blocked.steps,[]);
 assert.match(blocked.reason,/待确认/);
 await assert.rejects(f.execute(plan.key),/待确认/);
 assert.equal(f.writes.length,2);
 f.applyOpen(f.writes.at(-1).body);
 assert.equal((await f.plan()).steps[0].kind,'tier');
});
console.log(total+'组成长助力与通关福利专项通过');
