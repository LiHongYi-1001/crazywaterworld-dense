import './offline-test-guard.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {GameClient} from '../src/client.mjs';
import {runLoop} from '../src/loop.mjs';
import {defaultSettings,createUsageLedger} from '../src/automation-settings.mjs';
import {automationWireId,exactAutomationId} from '../src/automation-policy.mjs';
import {runWorldBossAutoBatch,recoverWorldBossAutoBatch,worldBossAutoBatchView} from '../src/world-boss-auto-batch.mjs';
import {reconcileBossFleets} from '../src/fleet-availability.mjs';
import {assertWorldBossFleetWrite,bindWorldBossFleetLock,ownWorldBossFleetLock,readWorldBossAutoBatch} from '../src/world-boss-fleet-lock.mjs';
import {prepareUsageLedgerSQLite,activateUsageLedgerSQLite} from '../src/usage-ledger-migration.mjs';
import {registerSQLiteWriter} from '../src/sqlite-writers.mjs';
import {sqliteLedgerPath,closeSQLiteUsageStorage} from '../src/usage-ledger-sqlite.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'cw-world-boss-batch-'));
const ids=['1远征船','2远征船','3远征船'];
const uid=['9007199254740993','9007199254740995','9007199254740997'];
const letters=['甲','乙','丙','丁','戊','己'];
const form=(heroes,petUid)=>({presetId:1,heroPositions:heroes.map((heroId,i)=>({heroId,pos:{x:i+1,y:1}})),
  ...(petUid&&{petUid:automationWireId(petUid)})});
const table=data=>({data});
const config={tables:{
  ModuleOpenCfg:table([{moduleId:'世界',playerLevel:16}]),
  WorldParamCfg:table([{paramName:'进攻首领消耗汽油',paramValue:300}]),
  HeroCfg:table(letters.map(id=>({id}))), FormationHeroNumCfg:table([{mainlineStage:1,heroNum:3}]),
  FormationTypePositionCfg:table([1,2,3].map(index=>({id:1,index,position:[index,1]}))),
}};
const player={worldId:'31',playerId:'9007199254741001',mainlineStage:100,level:30};
const slot=Date.parse('2026-12-06T12:30:00+08:00');
let serial=0, passed=0;
const check=async(name,work)=>{await work();passed++;console.log('通过：'+name);};

function fixture({sqlite=false}={}) {
  const original=[form(['甲'],uid[0]),form(['乙','丙'],uid[1]),form(['丁'],uid[2])];
  const docks=ids.map((buildingId,index)=>({buildingId,level:1,fleet:{formation:structuredClone(original[index])}}));
  const fleets=ids.map((buildingId,i)=>({buildingId,state:i===2?2:1,curGridIdx:0,targetGridIdx:i===2?188:0,durability:100,maxDura:100}));
  const settings=defaultSettings();
  settings.lineups.presets=[{id:'first',name:'第一套',formation:form(['乙'],uid[1])},
    {id:'next',name:'第二套',formation:form(['戊'],uid[2])}];
  Object.assign(settings.worldBoss,{enabled:true,presetIds:['first','next'],fixedTime:true,startMinute:750});
  const writes=[],notes=[],reads=[];
  const file=path.join(root,'case-'+ ++serial+'.json');
  const open=()=>createUsageLedger('boss-fixture',{file,now:()=>state.now});
  const state={now:slot-1000,mode:'',count:0,last:0,client:null,ledger:open(),pending:null};
  let stopWriter;
  if(sqlite){
    // 改造到真实 SQLite 写线程，仍只在临时目录存储虚构舰队。
    const t=state.ledger.reserve({},{},{},{uniqueKey:'fixture',details:{kind:'fixture'}});
    state.ledger.confirm(t);
    prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);
    stopWriter=registerSQLiteWriter(sqliteLedgerPath(file),'usage');
    state.ledger=open();
  }
  const client=()=>Object.assign(new EventEmitter(),{
    connected:true,connectionEpoch:1,
    serverClockOffsetMs:state.now-Date.now(),
    async request(name,body,_response,_timeout,options={}) {
      reads.push(name);
      assert(this.connected,'测试客户端已经断开');
      assertWorldBossFleetWrite(this,name);
      const replies={
        OnWaterRequest:{building:docks},MyFleetsRequest:{fleets},AllItemRequest:{items:[{itemId:'汽油',num:8000}]},
        WorldBossInfoRequest:{info:{bossId:7,gridIdx:81}},
        CounterInfoRequest:{counters:[{type:'DAILY_WORLD_BOSS_TIMES',num:state.count,updateTime:state.last}]},
        GetFormationRequest:{formation:original[0]},MyFormationPresetRequest:{ids:[1]},
        AllHeroRequest:{heroes:letters.map(heroId=>({heroId}))},AllPetRequest:{pets:[]},
      };
      if(replies[name])return structuredClone(replies[name]);
      assert.equal(name,'ChallengeWorldBossRequest','隔离夹具拒绝其它游戏写入');
      assert(options.beforeSend());
      assert.deepEqual(body.fleetBuildingIds,[ids[0]]);
      const batch=readWorldBossAutoBatch(state.ledger).details;
      assert.equal(batch.fight.mayBeSent,true);
      assert.equal(batch.snapshots.length,3);
      writes.push({name,id:ids[0],heroes:docks[0].fleet.formation.heroPositions.map(p=>p.heroId)});
      if(state.mode==='unknownNoEvidence')throw Error('模拟发包后回执消失');
      state.count++;
      state.last=Math.floor(state.now/1000);
      Object.assign(fleets[0],{state:2,targetGridIdx:81});
      if(state.mode==='unknownFight')throw Error('模拟出征回包丢失');
      return {};
    },
    async sendWatch(name,body,{beforeSend}) {
      assertWorldBossFleetWrite(this,name);
      assert.equal(name,'FleetSaveFormationRequest');
      assert(beforeSend());
      const index=ids.indexOf(body.buildingId), target=structuredClone(body.formation);
      assert(index>=0&&fleets[index].state===1,'在途队不允许改编');
      assert.equal(exactAutomationId(target.petUid),uid[index]);
      const batch=readWorldBossAutoBatch(state.ledger).details;
      assert.equal(batch.pendingWrite.id,ids[index]);
      assert.deepEqual(batch.snapshots.map(row=>row.original.petUid),uid);
      writes.push({name,id:ids[index],heroes:target.heroPositions.map(p=>p.heroId)});
      if(state.mode==='unknownWrite'){state.pending={index,target};throw Error('模拟换阵回包丢失');}
      docks[index].fleet.formation=target;
      return {};
    },
  });
  state.client=client();
  const report=entry=>notes.push(entry);
  const clock=work=>{state.client.serverClockOffsetMs=state.now-Date.now();return work();};
  const run=()=>clock(()=>runWorldBossAutoBatch(state.client,config,player,{
    ledger:state.ledger,getSettings:()=>settings,enabled:()=>settings.worldBoss.enabled,canRestore:()=>state.client.connected,report,
  }));
  const recover=()=>clock(()=>recoverWorldBossAutoBatch(state.client,player,state.ledger,{enabled:()=>state.client.connected,report}));
  const home=()=>{
    reconcileBossFleets(state.ledger,fleets,player.worldId);
    Object.assign(fleets[0],{state:1,curGridIdx:0,targetGridIdx:0});
    reconcileBossFleets(state.ledger,fleets,player.worldId);
  };
  const reconnect=()=>{state.client.connected=false;state.ledger=open();state.client=client();bindWorldBossFleetLock(state.client,state.ledger);};
  const applyDelayedFormation=()=>{const {index,target}=state.pending;docks[index].fleet.formation=target;state.pending=null;};
  const shutdown=async()=>{if(stopWriter){await stopWriter();await closeSQLiteUsageStorage(file);}};
  return {state,docks,fleets,original,settings,writes,reads,notes,run,recover,home,reconnect,applyDelayedFormation,shutdown,
    view:()=>worldBossAutoBatchView(state.ledger),record:()=>readWorldBossAutoBatch(state.ledger)};
}
const battles=f=>f.writes.filter(w=>w.name==='ChallengeWorldBossRequest');
const homes=f=>f.docks.map(d=>d.fleet.formation);
function sameFleets(f){assert.deepEqual(homes(f),f.original);}

await check('固定时点、同一舰队多预设按序、只借冲突英雄并保存全队精确海兽 UID（SQLite）',async()=>{
  const f=fixture({sqlite:true});
  try{
    await f.run();assert.deepEqual(f.reads,[]);assert.equal(f.view(),null);
    f.state.now=slot;await f.run();
    assert.deepEqual(battles(f).map(w=>[w.id,w.heroes]),[[ids[0],['乙']]],JSON.stringify({notes:f.notes,writes:f.writes,reads:f.reads}));
    assert.deepEqual(f.docks[1].fleet.formation.heroPositions.map(p=>p.heroId),['丙']);
    assert(f.view()?.locked);
    await assert.rejects(f.state.client.request('MoveFleetsToCityRequest',{}),{code:'WORLD_BOSS_FLEET_LOCKED',notSent:true});
    await assert.rejects(f.state.client.sendWatch('FleetSaveFormationRequest',{},{}),{code:'WORLD_BOSS_FLEET_LOCKED'});
    const writes=f.writes.length;await f.run();assert.equal(f.writes.length,writes,'原队未返航不换阵');
    f.home();await f.run();
    assert.deepEqual(battles(f).map(w=>[w.id,w.heroes]),[[ids[0],['乙']],[ids[0],['戊']]]);
    assert.equal(f.view().completed,1);
    assert(f.writes.every(w=>w.id!==ids[2]));
    f.home();await f.run();sameFleets(f);assert.equal(f.view(),null);
    await f.run();assert.equal(battles(f).length,2);
    assert.equal(f.state.ledger.confirmedCounters().worldBossPetrol,600);
  }finally{await f.shutdown();}
});

await check('未来预设需借在途队英雄时不开始，不修改任何舰队',async()=>{
  const f=fixture();f.state.now=slot;
  f.settings.lineups.presets[1].formation=form(['丁']);
  await f.run();
  assert.deepEqual(f.writes,[]);sameFleets(f);assert.equal(f.view(),null);
  assert(f.notes.some(n=>n.reason?.includes('3远征船未空闲返航')));
});

await check('关闭自动开关时等当前返航再恢复，不补打下一套',async()=>{
  const f=fixture();f.state.now=slot;await f.run();
  f.settings.worldBoss.enabled=false;await f.run();
  assert(f.view()?.locked);assert.equal(battles(f).length,1);
  f.home();await f.run();sameFleets(f);assert.equal(battles(f).length,1);assert.equal(f.view(),null);
});

await check('断线重开账本后锁仍生效，返航后只恢复不继续挑战',async()=>{
  const f=fixture();f.state.now=slot;await f.run();f.reconnect();await f.recover();
  assert(f.view()?.locked);assert.equal(battles(f).length,1);
  assert.throws(()=>assertWorldBossFleetWrite(f.state.client,'RadarSendFleetsRequest'),{code:'WORLD_BOSS_FLEET_LOCKED'});
  f.home();await f.recover();sameFleets(f);assert.equal(f.view(),null);
  assert.equal(battles(f).length,1);
});

await check('战斗未知可回读后恢复，但同日不接着打；一直未知时不释放锁',async()=>{
  for(const mode of ['unknownFight','unknownNoEvidence']){
    const f=fixture();f.state.now=slot;f.state.mode=mode;
    await f.run();assert(f.view()?.locked);assert.equal(battles(f).length,1);
    if(mode==='unknownFight'){f.home();await f.run();sameFleets(f);assert.equal(f.view(),null);}
    else{f.state.now+=3*86400000;f.reconnect();await f.recover();assert.equal(f.view().phase,'pending');}
    assert.equal(battles(f).length,1);
  }
});

await check('换阵回执不明不盲目重复，回读到确凿变更后仅恢复实际改过的舰队',async()=>{
  const f=fixture();f.state.now=slot;f.state.mode='unknownWrite';await f.run();
  assert(f.record()?.details.pendingWrite);assert.equal(f.writes.length,1);assert.equal(battles(f).length,0);
  f.state.mode='';f.reconnect();await f.recover();assert.equal(f.writes.length,1);assert(f.view()?.locked);
  f.applyDelayedFormation();await f.recover();sameFleets(f);
  assert.equal(f.view(),null);assert.deepEqual(f.writes.map(w=>w.id),[ids[1],ids[1]]);
});

await check('人工改过海兽或阵容时不覆盖、不解锁',async()=>{
  const f=fixture();f.state.now=slot;await f.run();f.home();
  f.docks[1].fleet.formation.petUid=automationWireId('9007199254741003');
  f.settings.worldBoss.enabled=false;
  const before=f.writes.length;await f.run();
  assert.equal(f.writes.length,before);assert.equal(f.view().phase,'pending');
  assert.match(f.view().reason,/海兽已变化/);
});

await check('已另行恢复到原阵容和海兽的舰队只回读，不重复保存',async()=>{
  const f=fixture();f.state.now=slot;await f.run();f.home();
  f.docks[0].fleet.formation=structuredClone(f.original[0]);
  f.settings.worldBoss.enabled=false;
  const before=f.writes.length;await f.run();sameFleets(f);
  assert.deepEqual(f.writes.slice(before).map(w=>w.id),[ids[1]]);
  assert.equal(f.view(),null);
});

await check('真实发包关口在发送前拒绝其他舰队请求、授权只属于本批次和当前连接',async()=>{
  const f=fixture();f.state.now=slot;await f.run();
  function wireClient(){
    const c=new GameClient({protocol:{}}), emitted=[];
    c.state='READY';
    c.socket={readyState:1,send:bytes=>emitted.push(bytes)};
    c.codec={encode:()=>Uint8Array.of(1)};
    return {c,emitted};
  }
  const own=wireClient(),other=wireClient();
  bindWorldBossFleetLock(own.c,f.state.ledger);
  for(const name of ['MoveFleetsToCityRequest','FleetSaveFormationRequest','ChallengeWorldBossRequest','TreasureLootDefenceRequest','SetFleetAutoFightRequest'])
    assert.throws(()=>own.c.send(name,{}),{code:'WORLD_BOSS_FLEET_LOCKED',notSent:true});
  await assert.rejects(own.c.sendWatch('ChallengePirateRequest',{}),{code:'WORLD_BOSS_FLEET_LOCKED',notSent:true});
  assert.deepEqual(own.emitted,[]);
  own.c.send('MyFleetsRequest',{});
  other.c.send('ChallengePirateRequest',{});
  await ownWorldBossFleetLock(own.c,f.record().id,()=>{
    own.c.send('FleetSaveFormationRequest',{});
    assert.throws(()=>own.c.send('MoveFleetsToCityRequest',{}),{code:'WORLD_BOSS_FLEET_LOCKED'});
  });
  assert.throws(()=>own.c.send('FleetSaveFormationRequest',{}),{code:'WORLD_BOSS_FLEET_LOCKED'});
  assert.equal(own.emitted.length,2);assert.equal(other.emitted.length,1);
});

await check('全队锁期间其它舰队任务到期也不会空转，返航按独立节奏轮询',async()=>{
  const f=fixture();f.state.now=slot;await f.run();assert(f.view()?.locked);
  const settings=f.settings, reads=[];
  settings.radar.enabled=true;
  settings.loop.world=settings.loop.dailies=settings.loop.tasks=settings.loop.heroes=false;
  const realNow=Date.now;
  try{
    Date.now=()=>f.state.now;
    f.state.client.serverClockOffsetMs=0;
    await runLoop(f.state.client,{},{
      config,player,rounds:2,everyMs:35000,allowMutate:true,isEnabled:()=>false,getSettings:()=>settings,
      usageLedger:f.state.ledger,sleep:async ms=>{
        assert(ms>0,'被锁定的其它舰队任务不应触发 0 毫秒轮询');
        reads.push(ms);f.state.now+=ms;
      },
    });
  }finally{Date.now=realNow;}
  assert(reads.some(ms=>ms===10000));assert.equal(battles(f).length,1);assert(f.view()?.locked);
});

console.log('世界Boss自动连战专项 '+passed+'/'+passed+' 通过');
