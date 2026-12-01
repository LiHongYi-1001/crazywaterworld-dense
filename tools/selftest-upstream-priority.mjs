import assert from 'node:assert/strict';
import {planCityWar,refreshCityWarReservations} from '../src/city-war.mjs';
import {EventEmitter} from 'node:events';
import {settleFleetSnapshot} from '../src/fleet-settlement.mjs';
import {restorePirateFlight,reconcilePirateFlights} from '../src/pirates.mjs';
import {savePirateOutcome} from '../src/pirate-advance.mjs';
let passed=0;const test=async(name,fn)=>{await fn();console.log('通过：'+name);passed++;};
await test('城战人数未知阻止选点，但不能释放已选舰队预留',()=>{
 const snapshot={worldId:'2002006638',now:150,startTime:100,endTime:200,inWindow:true,reason:'',notes:[],fleets:[],targets:[{id:9,ref:'1:9',name:'测试城池',alliedCount:null,inbound:null,petrol:100}],defenceTargets:[],nativeLimit:0,fuel:10000};
 const settings={cityWar:{enabled:true,reserveDuringWar:true,fleetIds:['1远征船'],targetMode:'alliance',cityRefs:[],targetPriority:'fewestAllied',nativeCount:0,dailyDispatchLimit:10,dailyPetrolLimit:0}};
 const plan=planCityWar(snapshot,settings);assert.deepEqual(plan.reservedFleetIds,['1远征船']);assert.equal(plan.actions.length,0);
 assert.deepEqual(planCityWar({...snapshot,now:201,inWindow:false},settings).reservedFleetIds,[]);
});
await test('发送前预留核对期间修改配置必须取消原派遣',async()=>{
 let reads=0;const settings={cityWar:{enabled:true,reserveDuringWar:true,fleetIds:['1远征船'],checkEverySeconds:15}};
 const client={connected:true,connectionEpoch:1,request:async()=>{throw Error('受控未同步');}};
 await assert.rejects(()=>refreshCityWarReservations(client,{},null,{worldId:1,playerId:2},()=>++reads===1?settings:{cityWar:{...settings.cityWar,fleetIds:[]}}),error=>error.notSent===true);
});
await test('权威首杀记录可结算未收到派遣确认的任务',()=>{
 const key='pirate-first:1:1:10:99',records={[key]:{id:'one',confirmed:false,details:{kind:'pirateFirst',world:'1',buildingId:'1远征船',type:1,level:10,uid:99,outcome:'sent'}}};
 const ledger={keyRecords:()=>structuredClone(records),resolveKey:(k,confirmed,details)=>{records[k]={...records[k],confirmed,details};}};
 const changes=settleFleetSnapshot(ledger,{worldId:'1',fleets:[{buildingId:'1远征船',state:1,curGridIdx:0,cityId:1}],kills:[{type:1,maxKilledLevel:10}],now:100000});
 assert.equal(changes.length,1);assert.equal(records[key].confirmed,true);assert.equal(records[key].details.outcome,'won');
});
await test('持久终态清除同次内存占用，旧编号不能结算新任务',()=>{
 const client=new EventEmitter(),d={kind:'pirateFirst',world:'1',buildingId:'1远征船',type:1,level:10,uid:99,outcome:'won'},key='pirate-first:1:1:10:99';let old=0,next=0;
 restorePirateFlight(client,d,()=>old++,'one');reconcilePirateFlights(client,{[key]:{id:'one',confirmed:true,details:d}},'1');assert.equal(old,1);
 restorePirateFlight(client,{...d,outcome:'sent'},()=>next++,'two');reconcilePirateFlights(client,{[key]:{id:'one',confirmed:true,details:d}},'1');assert.equal(next,0);
 client.emit('message',{name:'SCPirateKillRecordUpdate',body:{record:{type:1,maxKilledLevel:10}}});assert.equal(next,1);
 const record={id:'two',confirmed:false,details:{...d,outcome:'sent'}};
 const ledger={keyRecord:name=>name===key?record:undefined,resolveKey:()=>assert.fail('旧编号不得写入新任务'),updateKeyDetails:()=>assert.fail('旧编号不得覆盖')};
 savePirateOutcome(ledger,key,{status:'won'},'one');assert.equal(record.details.outcome,'sent');
});
console.log('上游派遣修复专项 '+passed+'/'+passed+' 通过');
