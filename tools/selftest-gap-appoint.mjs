import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {loadProtocol} from '../src/proto.mjs';import {defaultSettings,createUsageLedger} from '../src/automation-settings.mjs';import {serviceActivityAppointments,appointmentActivityPlan} from '../src/appointment-activity.mjs';
import {EventEmitter} from 'node:events';
const protocol=loadProtocol(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-appoint-'));let total=0;const test=async(name,fn)=>{await fn();console.log('通过：'+name);total++;};
function setup(){const settings=defaultSettings();Object.assign(settings.appoint,{enabled:true,dailyLimit:5});const player={worldId:'2002001001',playerId:'9007199254740993',level:50},time=Math.floor(Date.now()/1000),effects=['生产时间','建造速度','贸易时间','训练产量','锻造时间','种田时间','宠物培育速度'],positions=effects.flatMap((effectId,i)=>[1,2,3].map(n=>({effectId,posId:i*3+n,playerLevel:1}))),config={tables:{ModuleOpenCfg:{data:[{moduleId:'每日跨服比拼',playerLevel:10}]},AppointPosCfg:{data:positions}}},state={priorPosIds:[1,2,3],heroes:[{heroId:'甲',posId:1},{heroId:'乙',posId:2}]};const original=structuredClone(state);let subject=3,week=false,unknown='',hook=null,writes=[],reports=[];
 const mutate=(name,body)=>{if(['AppointPriorRequest','UnAppointPriorRequest'].includes(name))state.priorPosIds=[...body.posId];if(name==='AutoAppointRequest')state.heroes=[{heroId:'乙',posId:body.posId[0]},{heroId:'甲',posId:body.posId[1]}];if(name==='UnAppointHeroRequest')state.heroes=state.heroes.filter(h=>h.heroId!==body.heroId);if(name==='AppointHeroRequest')state.heroes.push({...body});};
 const send=(name,body,opts)=>{hook?.();if(!opts.beforeSend())throw Object.assign(Error('授权已取消'),{notSent:true,request:name});protocol[name].decode(protocol[name].encode(body).finish());writes.push({name,body});if(unknown==='notApplied')throw Error('未知');mutate(name,body);if(unknown==='applied')throw Error('已发未知');};
 const client={connected:true,request:async(name,body={},response,timeout,opts)=>{if(name==='AppointInfoRequest')return protocol.AppointInfoResponse.decode(protocol.AppointInfoResponse.encode(state).finish());if(name==='CrossRankInfoRequest')return{subjectId:subject,roomLevel:1,settleTime:time+3600,grouping:false};if(name==='WeekInfoRequest')return{activityTime:week?[{type:5,startTime:time-100,endTime:time+7200}]:[]};if(name==='AllHeroRequest')return{heroes:[{heroId:'甲'},{heroId:'乙'}]};send(name,body,opts);return protocol.AppointInfoResponse.decode(protocol.AppointInfoResponse.encode(state).finish());},sendWatch:async(name,body,opts)=>send(name,body,opts)};
 const ledger=createUsageLedger('qa',{file:path.join(dir,Math.random()+'.json')});return{settings,player,config,state,original,writes,reports,ledger,client,subject:v=>subject=v,week:v=>week=v,unknown:v=>unknown=v,hook:v=>hook=v,run:(forceRestore=false)=>serviceActivityAppointments(client,config,{player,getSettings:()=>settings,ledger,enabled:()=>true,report:r=>reports.push(r),forceRestore})};}
const finish=async(f,restore=false)=>{for(let i=0;i<50;i++){const r=await f.run(restore);if(r?.done)break;}};
await test('活动开始先存原快照，只改顺序；结束恢复原顺序',async()=>{const f=setup();await finish(f);assert.deepEqual(f.state.priorPosIds.slice(0,3),[19,20,21]);assert.deepEqual(f.state.heroes,f.original.heroes);f.subject(1);await finish(f);assert.deepEqual(f.state,f.original);assert.equal(f.ledger.snapshot().counters.appointSwitches,1);});
await test('显式一键委任后逐步恢复原英雄归属',async()=>{const f=setup();f.settings.appoint.assign=true;await finish(f);assert.notDeepEqual(f.state.heroes,f.original.heroes);f.subject(1);await finish(f);assert.deepEqual(f.state.priorPosIds,f.original.priorPosIds);assert.deepEqual(f.state.heroes.slice().sort((a,b)=>a.posId-b.posId),f.original.heroes);assert(f.writes.some(w=>w.name==='UnAppointHeroRequest'));assert(f.writes.some(w=>w.name==='AppointHeroRequest'));});
await test('人工调整优先级或归属后自动恢复让位',async()=>{const f=setup();await finish(f);f.state.heroes[0].posId=4;f.subject(1);const before=f.writes.length;await finish(f);assert.equal(f.writes.length,before);assert.equal(Object.values(f.ledger.keyRecords()).at(-1).details.phase,'manual');});
await test('未知优先级请求可凭精确快照核销，不重复发',async()=>{const f=setup();f.unknown('applied');await f.run();assert.equal(f.writes.length,1);f.unknown('');await finish(f);assert.equal(f.writes.length,1);});
await test('未知自动分配不能证明归属时不猜测恢复',async()=>{const f=setup();f.settings.appoint.assign=true;await f.run();f.unknown('applied');await f.run();f.unknown('');f.subject(1);await finish(f,true);assert.equal(f.writes.length,2);assert.equal(Object.values(f.ledger.keyRecords()).at(-1).details.phase,'unknown');});
await test('关闭或停止挂机仍按原版本快照恢复',async()=>{const f=setup();await finish(f);f.settings.appoint.enabled=false;await finish(f,true);assert.deepEqual(f.state,f.original);});
await test('重叠活动按用户优先顺序选，预览不落执行账本',async()=>{const f=setup();f.week(true);const p=await appointmentActivityPlan(f.client,f.config,f.player,f.settings.appoint);assert.equal(p.selected.type,'pet');f.settings.appoint.priority=['weekOrder','pet','forge','farm'];const q=await appointmentActivityPlan(f.client,f.config,f.player,f.settings.appoint);assert.equal(q.selected.type,'weekOrder');assert.equal(f.writes.length,0);assert.deepEqual(f.ledger.keyRecords(),{});});
await test('读取门后设置变化不发送，日限0不开新预设',async()=>{const f=setup();f.hook(()=>f.settings.appoint={...f.settings.appoint});await f.run();assert.equal(f.writes.length,0);const g=setup();g.settings.appoint.dailyLimit=0;await g.run();assert.equal(g.writes.length,0);});
await test('周订单达标提前恢复，旧开关保留整期模式',async()=>{
 for(const early of [true,false]){
  const f=setup();f.week(true);f.subject(0);f.settings.appoint.restoreOnGoal=early;
  let final=false,reads=0;const request=f.client.request;
  f.client.request=async(name,...rest)=>{
   if(name==='WeekOrderInfoRequest'){reads++;return{gotRwdId:[],isGotFinal:final};}
   return request(name,...rest);
  };
  await finish(f);assert.notDeepEqual(f.state.priorPosIds,f.original.priorPosIds);
  final=true;await finish(f);const after=f.writes.length;await finish(f);
  assert.equal(f.writes.length,after);assert.equal(f.ledger.snapshot().counters.appointSwitches,1);
  assert.equal(reads>0,early);assert.equal(JSON.stringify(f.state)===JSON.stringify(f.original),early);
 }
});
await test('提前恢复使用本人军备目标，缺本人证据时保留，达标后让位下一活动',async()=>{
 const f=setup();f.settings.appoint.restoreOnGoal=true;f.week(true);
 let rankList=[],threshold=200;const request=f.client.request;
 f.config.tables.CrossRankDailyRwdCfg={data:[{subjectId:3,level:1,needScore:80},{subjectId:3,level:1,needScore:200}]};
 f.client.request=async(name,...rest)=>{
  if(name==='WeekOrderInfoRequest')return{gotRwdId:[],isGotFinal:false};
  const state=await request(name,...rest);return name==='CrossRankInfoRequest'?{...state,rankList}:state;
 };
 const plan=()=>appointmentActivityPlan(f.client,f.config,f.player,{...f.settings.appoint,military:{petScore:threshold}});
 await finish(f);assert.equal((await plan()).selected.type,'pet');
 rankList=[{playerId:'555',score:999},{playerId:f.player.playerId,score:199}];
 assert.equal((await plan()).selected.type,'pet');threshold=150;
 assert.equal((await plan()).selected.type,'weekOrder');
 threshold=0;rankList[1].score=200;
 assert.equal((await plan()).selected.type,'weekOrder');await finish(f);await finish(f);
 assert.deepEqual(f.state.priorPosIds.slice(0,3),[1,2,3]);assert.equal(f.ledger.snapshot().counters.appointSwitches,2);
});
await test('已收齐周订单档位可结束，人工改动保持优先',async()=>{
 const f=setup();f.week(true);f.subject(0);f.settings.appoint.restoreOnGoal=true;
 const request=f.client.request;let got=[1];
 f.config.tables.WeekOrderRwdCfg={data:[{periodId:8,rwdId:1},{periodId:8,rwdId:2}]};
 f.client.request=async(name,...args)=>{
  if(name==='WeekOrderInfoRequest')return{gotRwdId:got,isGotFinal:false};
  const state=await request(name,...args);
  if(name==='WeekInfoRequest')state.activityTime[0].period=8;
  return state;
 };
 await finish(f);f.state.heroes[0].posId=4;got=[1,2];const writes=f.writes.length;
 const plan=await appointmentActivityPlan(f.client,f.config,f.player,f.settings.appoint);
 assert.equal(plan.selected,undefined);assert(plan.notes.some(n=>n.includes('达标')));
 await finish(f);assert.equal(f.writes.length,writes);assert.equal(f.state.heroes[0].posId,4);
});
await test('周订单达标核对期间人工调整岗位，旧恢复计划让位',async()=>{
 const f=setup();f.week(true);f.subject(0);await finish(f);
 const before=f.writes.length,request=f.client.request;
 f.settings.appoint.restoreOnGoal=true;
 f.client.request=async(name,...args)=>{
  if(name==='WeekOrderInfoRequest'){f.state.priorPosIds=[3,2,1];return{isGotFinal:true};}
  return request(name,...args);
 };
 await finish(f);await finish(f);
 assert.deepEqual(f.state.priorPosIds,[3,2,1]);assert.equal(f.writes.length,before);
 assert.equal(Object.values(f.ledger.keyRecords()).at(-1).details.phase,'manual');
});
await test('委任发送排队时收到新岗位状态或人工委任请求，仅取消旧动作',async()=>{
 for(const event of ['message','request-sent']){
  const f=setup(),changes=new EventEmitter();
  f.client.on=changes.on.bind(changes);f.client.off=changes.off.bind(changes);
  await finish(f);f.subject(1);const before=f.writes.length;
  f.hook(()=>{
   f.state.heroes[0].posId=5;
   if(event==='message')changes.emit(event,{name:'AppointInfoResponse',body:f.state});
   else changes.emit(event,{name:'AppointHeroRequest'});
  });
  await finish(f);f.hook(null);await finish(f);
  assert.equal(f.state.heroes[0].posId,5);
  assert.equal(f.writes.length,before);assert.equal(Object.values(f.ledger.keyRecords()).at(-1).details.phase,'manual');
  assert.equal(changes.listenerCount(event),0);
 }
});
await test('并发委任请求未改变岗位时，下一轮核实后仍可恢复',async()=>{
 const f=setup(),changes=new EventEmitter();f.client.on=changes.on.bind(changes);f.client.off=changes.off.bind(changes);
 await finish(f);f.subject(1);const before=f.writes.length;
 f.hook(()=>changes.emit('request-sent',{name:'AppointPriorRequest'}));
 await finish(f);assert.equal(f.writes.length,before);
 f.hook(null);await finish(f);
 assert.deepEqual(f.state,f.original);assert.equal(Object.values(f.ledger.keyRecords()).at(-1).details.phase,'restored');
});
await test('碰到人工调整时预览与挂机都让位，预览不会将原快照或阶段写回',async()=>{
 const f=setup(),preview=()=>appointmentActivityPlan(f.client,f.config,f.player,f.settings.appoint,f.ledger);
 await finish(f);f.subject(2);
 assert.equal((await preview()).actions[0]?.label,'恢复原委任优先级');
 f.state.heroes[0].posId=5;
 const before=f.ledger.keyRecords(),writes=f.writes.length;
 const changed=await preview();
 assert.deepEqual(changed.actions,[]);assert.match(changed.blockers[0],/不同/);
 assert.deepEqual(f.ledger.keyRecords(),before);
 await finish(f);
 const manual=f.ledger.keyRecords();assert.equal(Object.values(manual).at(-1).details.phase,'manual');
 const gated=await preview();
 assert.deepEqual(gated.actions,[]);assert.match(gated.blockers[0],/人工/);
 assert.deepEqual(f.ledger.keyRecords(),manual);assert.equal(f.writes.length,writes);
});
console.log(total+'组活动委任专项通过');
