import './offline-test-guard.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { defaultSettings, createUsageLedger } from '../src/automation-settings.mjs';
import { automationWireId, exactAutomationId } from '../src/automation-policy.mjs';
import { loadProtocol } from '../src/proto.mjs';
import { readWorldBoss, readWorldBossReturn, runWorldBoss, worldBossQuote } from '../src/world-boss.mjs';
import { recoverWorldBossLineups } from '../src/world-boss-lineups.mjs';
import { runWorldBossAutoBatch, recoverWorldBossAutoBatch } from '../src/world-boss-auto-batch.mjs';
import { assertWorldBossFleetWrite, bindWorldBossFleetLock, worldBossPetSwaps } from '../src/world-boss-fleet-lock.mjs';
import { reconcileBossFleets } from '../src/fleet-availability.mjs';
import { prepareUsageLedgerSQLite, activateUsageLedgerSQLite } from '../src/usage-ledger-migration.mjs';
import { registerSQLiteWriter } from '../src/sqlite-writers.mjs';
import { sqliteLedgerPath, closeSQLiteUsageStorage } from '../src/usage-ledger-sqlite.mjs';
import { bindSceneVerification, startSceneLedgers } from '../src/scene-verification.mjs';
import { verificationHistoryRows, verificationTrimReady } from '../src/verification-db.mjs';
import { captureWorldBossPetProfiles, pendingWorldBossPetAudit } from '../src/world-boss-pet-audit.mjs';
import { planWorldBossPetSwap, restoreWorldBossPetSwap } from '../src/world-boss-pets.mjs';

const parent=fs.realpathSync(os.tmpdir()), root=fs.mkdtempSync(path.join(parent,'cw-boss-pets-'));
const protocol=loadProtocol(), player={playerId:'9007199254740989',worldId:'31',mainlineStage:100,level:30};
const [a,b,c,idle,other]=['9007199254740993','9007199254740995','9007199254740997','9007199254740999','9007199254741001'];
const first='1远征船', ids=[first,'2远征船','3远征船'];
const rooms=[1,2,3].map(i=>i+'宠物战备室');
const form=(heroId,petUid='0')=>({presetId:1,petUid,heroPositions:[{heroId,pos:{x:1,y:1}}]});
const table=data=>({data});
const heroes=['甲','乙','丙','丁'];
const config={tables:{
  ModuleOpenCfg:table([{moduleId:'世界',playerLevel:16}]),
  WorldParamCfg:table([{paramName:'进攻首领消耗汽油',paramValue:300}]),
  HeroCfg:table(heroes.map(id=>({id}))),
  FormationHeroNumCfg:table([{mainlineStage:1,heroNum:3}]),
  FormationTypePositionCfg:table([1,2,3].map(index=>({id:1,index,position:[index,1]}))),
}};
let serial=0,passed=0;
const scenes=new Set();
const test=async(name,run)=>{await run();passed++;console.log('通过：'+name);};

function fixture({sqlite=false,manual=false,pet=idle,hero='甲',withAudit=true}={}) {
  const file=path.join(root,'case-'+ ++serial+'.json');
  const open=()=>createUsageLedger('boss-pet-fixture',{file});
  const state={ledger:open(),client:null,count:0,mode:'',late:null,enabled:true};
  const sceneDirectory=path.join(root,'scene-'+serial);
  const newScene=()=>{const service=startSceneLedgers(sceneDirectory);scenes.add(service);return service;};
  let scene=withAudit?newScene():null;
  let close;
  if(sqlite){
    const ticket=state.ledger.reserve({},{},{},{uniqueKey:'sqlite-fixture',details:{kind:'fixture'}});
    state.ledger.confirm(ticket);
    prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);
    close=registerSQLiteWriter(sqliteLedgerPath(file),'usage');state.ledger=open();
  }
  const fleets=ids.map(buildingId=>({buildingId,state:1,curGridIdx:0,targetGridIdx:0,durability:100,maxDura:100}));
  const docks=ids.map((buildingId,i)=>({buildingId,level:1,fleet:{formation:form(heroes[i])}}));
  const original=structuredClone(docks);
  const occupants=[a,b,c];
  const term=(attr,value,rating=2)=>({attrValue:{attr,value,rating},heroProf:'坦克',heroCamp:'自由者'});
  const inventory=[a,b,c,idle,other].map((uid,i)=>({uid:automationWireId(uid),petId:'夹具'+i,star:i,
    level:uid===a?116:uid===idle?1:20+i,grade:uid===a?5:0,extAttrIdx:uid===a?2:0,
    profFeed:uid===a?[{heroProf:'坦克',attrFeed:[{attr:1,times:2,value:0.12},{attr:2,times:4,value:12}]}]:[],
    extAttrs:uid===a?[term(1,0.1)]:[],extAttrs2:uid===a?[term(2,0.24,3)]:[],
    rerollAttrs:uid===a?[term(3,0.3)]:[]}));
  const owned=structuredClone(inventory);
  const settings=defaultSettings();
  settings.worldBoss.enabled=true;
  settings.worldBoss.presetIds=['use'];
  settings.lineups.presets=[{id:'use',name:'预设一',formation:form(hero,pet)}];
  const writes=[],battle=[],notes=[];
  const auditQuery=work=>scene?.read(scene.file('challenge',{readOnly:true}),work)??null;
  const auditRows=()=>auditQuery(db=>db.prepare("SELECT id, status, closed_at, payload FROM verification_operation WHERE kind='worldBossPetRestore' ORDER BY created_at")
    .all().map(row=>({...row,facts:JSON.parse(row.payload)})))??[];
  const auditEvidence=(id,phase)=>auditQuery(db=>{
    const entry=db.prepare('SELECT evidence FROM verification_event WHERE operation=? AND phase=?').get(id,phase);
    return entry?.evidence?JSON.parse(entry.evidence):null;
  });
  function occupy(uid){
    occupants[0]=uid;
    if(uid===idle){
      // 模拟原生换位时等级、进阶随 1 号位转移。返航时不能把这份过渡态当作已恢复。
      inventory[3].level=owned[0].level;inventory[3].grade=owned[0].grade;
      inventory[0].level=owned[3].level;inventory[0].grade=owned[3].grade;
    }else if(uid===a){
      inventory[0]=structuredClone(owned[0]);inventory[3]=structuredClone(owned[3]);
      if(state.mode==='cultivation-diff'){
        inventory[0].grade++;
        inventory[0].profFeed[0].attrFeed[0].times++;
        inventory[0].profFeed[0].attrFeed[0].value+=0.2;
        inventory[0].extAttrIdx=1;
        inventory[0].extAttrs[0].attrValue.value=0.21;
        inventory[0].extAttrs2[0].attrValue.rating++;
        inventory[0].rerollAttrs=[];
        inventory[3].profFeed=[{heroProf:'战士',attrFeed:[{attr:3,times:1,value:4}]}];
      }
    }
  }
  const setup=()=>{
    state.client=Object.assign(new EventEmitter(),{
      connected:true,connectionEpoch:1,protocol,
      async request(name,body,_response,_timeout,options={}) {
        assert(this.connected);
        assertWorldBossFleetWrite(this,name,body);
        if(name==='AllPetRequest'&&(state.mode==='missing-before'||state.mode==='missing-after'&&writes.length>=2)){
          const partial=structuredClone(inventory);delete partial[3].profFeed;
          return {pets:partial};
        }
        const reads={
          OnWaterRequest:{building:[...docks,...rooms.map((buildingId,i)=>({buildingId,level:1,
            petServe:occupants[i]?{petUid:automationWireId(occupants[i])}:null}))]},
          MyFleetsRequest:{fleets:[fleets[1],fleets[2],fleets[0]]},
          AllItemRequest:{items:[{itemId:'汽油',num:8000}]},
          WorldBossInfoRequest:{info:{bossId:7,gridIdx:81}},
          CounterInfoRequest:{counters:[{type:'DAILY_WORLD_BOSS_TIMES',num:state.count,updateTime:state.count?Math.floor(Date.now()/1000):0}]},
          GetFormationRequest:{formation:form('甲')},MyFormationPresetRequest:{ids:[1]},
          AllHeroRequest:{heroes:heroes.map(heroId=>({heroId}))},AllPetRequest:{pets:inventory},
        };
        if(Object.hasOwn(reads,name))return structuredClone(reads[name]);
        assert.equal(name,'ChallengeWorldBossRequest');
        assert(options.beforeSend());
        const fighting=manual?first:settings.worldBoss.fleetIds[0]??first;
        assert.deepEqual(body.fleetBuildingIds,[fighting]);
        if(state.mode==='reject-dispatch')throw Object.assign(Error('模拟拒绝派遣'),{prompt:true,request:name});
        const index=ids.indexOf(fighting);
        battle.push(occupants[index]);state.count++;
        Object.assign(fleets[index],{state:2,targetGridIdx:81});
        return {};
      },
      async sendWatch(name,body,options) {
        assertWorldBossFleetWrite(this,name,body);
        assert(options.beforeSend());
        assert.equal(fleets[0].state,1,'在途时不换阵或海兽');
        if(name==='FleetSaveFormationRequest') {
          const dock=docks.find(d=>d.buildingId===body.buildingId);
          dock.fleet.formation={...dock.fleet.formation,presetId:body.formation.presetId,heroPositions:structuredClone(body.formation.heroPositions)};
          return;
        }
        assert.equal(name,'ChangeServePetRequest');
        const sent=protocol[name].decode(protocol[name].encode(body).finish());
        const uid=exactAutomationId(sent.petUid);
        assert.equal(sent.buildingId,rooms[0]);assert(!occupants.includes(uid));
        const protectedSwap=worldBossPetSwaps(state.ledger).at(0)?.details.petSwap;
        assert.equal(protectedSwap?.originalUid,a);
        assert.equal(protectedSwap?.targetUid,idle);
        assert.equal(protectedSwap?.phase,uid===idle?'applying':'restoring');
        const audit=auditRows().find(row=>row.id===protectedSwap.auditId);
        if(uid===idle){
          assert.equal(audit?.status,'prepared','发送前 SQLite 已提交两只海兽的快照');
          assert.deepEqual(audit.facts.before,captureWorldBossPetProfiles(owned,a,idle));
        }else if(protectedSwap.auditId)assert.equal(audit?.status,'sent');
        writes.push(uid);
        if(state.mode==='apply-delayed'&&uid===idle || state.mode==='restore-delayed'&&uid===a) {
          state.late=()=>occupy(uid);
          throw Error('模拟已发送但同步滞后');
        }
        occupy(uid);
        if(state.mode==='lost-ack')throw Error('模拟游戏已改位但丢回包');
      },
    });
    bindWorldBossFleetLock(state.client,state.ledger);
    if(scene)bindSceneVerification(state.client,{account:'boss-pet-fixture',player:()=>player,ledgers:scene});
  };
  setup();
  const options=()=>({ledger:state.ledger,getSettings:()=>settings,enabled:()=>state.enabled,
    canRestore:()=>state.client.connected,report:e=>notes.push(e)});
  const run=async()=>{
    if(!manual)return runWorldBossAutoBatch(state.client,config,player,options());
    const view=await readWorldBoss(state.client,config,player,settings,state.ledger,{manual:true});
    const quote={...worldBossQuote(view,player),fleetIds:[first],totalCost:view.cost,lineups:[{buildingId:first,presetId:'use'}]};
    return runWorldBoss(state.client,config,player,{...options(),manualQuote:quote});
  };
  const recover=()=>manual?recoverWorldBossLineups(state.client,player,state.ledger,{report:options().report})
    : recoverWorldBossAutoBatch(state.client,player,state.ledger,{enabled:()=>state.client.connected,report:options().report});
  const home=()=>{
    reconcileBossFleets(state.ledger,fleets,player.worldId);
    for(const fleet of fleets)Object.assign(fleet,{state:1,curGridIdx:0,targetGridIdx:0});
    reconcileBossFleets(state.ledger,fleets,player.worldId);
  };
  const reconnect=()=>{state.client.connected=false;state.ledger=open();setup();};
  const reopenAudit=async()=>{await scene.close();scenes.delete(scene);scene=newScene();reconnect();};
  const clean=async()=>{if(close){await close();await closeSQLiteUsageStorage(file);} };
  const assertOriginal=()=>{
    assert.deepEqual(occupants,[a,b,c]);assert.deepEqual(inventory,owned);assert.deepEqual(docks,original);
    assert.equal(worldBossPetSwaps(state.ledger).length,0);
  };
  return {state,settings,occupants,inventory,writes,battle,notes,run,recover,home,reconnect,reopenAudit,clean,assertOriginal,
    auditRows,auditEvidence,auditQuery,readReturn:()=>readWorldBossReturn(state.client,player,state.ledger,[first])};
}

try {
  await test('自动优先空闲舰队 1，1号位临时上闲置海兽，跨轮恢复后忽略2号位预设',async()=>{
    const f=fixture({hero:'乙'});
    f.settings.worldBoss.presetIds.push('next');
    f.settings.lineups.presets.push({id:'next',name:'预设二',formation:form('丁',b)});
    await f.run();assert.deepEqual(f.battle,[idle],JSON.stringify(f.notes));assert.deepEqual(f.occupants,[idle,b,c]);
    assert.throws(()=>assertWorldBossFleetWrite(f.state.client,'FreePetRequest',{petUid:[automationWireId(a)]}),{notSent:true});
    assert.throws(()=>assertWorldBossFleetWrite(f.state.client,'ChangeServePetRequest',{buildingId:rooms[0],petUid:other}),{notSent:true});
    assert.doesNotThrow(()=>assertWorldBossFleetWrite(f.state.client,'ChangeServePetRequest',{buildingId:rooms[1],petUid:other}));
    await f.run();assert.deepEqual(f.writes,[idle],'舰队未返航不恢复');
    f.home();await f.run();assert.deepEqual(f.battle,[idle,a]);assert.deepEqual(f.writes,[idle,a]);
    f.home();await f.run();f.assertOriginal();assert.deepEqual(f.writes,[idle,a]);
  });
  await test('预设使用1号位无需换；2/3号位与无预设海兽都保持出战前状态',async()=>{
    for(const pet of [a,b,c,'0']){
      const f=fixture({pet});await f.run();assert.deepEqual(f.battle,[a]);assert.deepEqual(f.writes,[]);
      f.home();await f.recover();f.assertOriginal();
    }
  });
  await test('没有可确认恢复的1号位海兽，不为了出战临时占空位',async()=>{
    const f=fixture();f.occupants[0]=null;await f.run();
    assert.deepEqual(f.battle,[null]);assert.deepEqual(f.writes,[]);assert(f.notes.some(x=>x.reason?.includes('没有可确认恢复')));
  });
  await test('保留显式指定的舰队 2，并不因预设选择了闲置海兽而切换战备室',async()=>{
    const f=fixture({hero:'乙'});f.settings.worldBoss.fleetIds=[ids[1]];
    await f.run();assert.deepEqual(f.battle,[b]);assert.deepEqual(f.writes,[]);
    f.home();await f.recover();f.assertOriginal();
  });
  await test('手动只有海兽差异也留记录，明确拒绝派遣后立即恢复',async()=>{
    const f=fixture({manual:true});f.state.mode='reject-dispatch';
    await f.run();assert.deepEqual(f.writes,[idle,a]);assert.deepEqual(f.battle,[]);f.assertOriginal();
  });
  await test('手动借用英雄的分组事务同时还原海兽，返航前不得动',async()=>{
    const f=fixture({manual:true,hero:'乙'});
    await f.run();assert.deepEqual(f.battle,[idle]);
    await f.recover();assert.deepEqual(f.writes,[idle]);
    f.home();await f.recover();assert.deepEqual(f.writes,[idle,a]);f.assertOriginal();
  });
  await test('SQLite 回包丢失但已换位，经回读正常出战，重连后返航恢复',async()=>{
    const f=fixture({sqlite:true});try{
      f.state.mode='lost-ack';await f.run();assert.deepEqual(f.battle,[idle]);f.reconnect();
      assert.equal(worldBossPetSwaps(f.state.ledger).length,1);
      await f.recover();assert.deepEqual(f.writes,[idle],'重启也不能抢在返航前恢复');
      f.home();await f.recover();f.assertOriginal();assert.deepEqual(f.writes,[idle,a]);
      assert.deepEqual(f.battle,[idle],'恢复时不补打一场');
    }finally{await f.clean();}
  });
  await test('换位和恢复的未知结果不重发，迟到状态确认后才解锁',async()=>{
    const f=fixture();f.state.mode='apply-delayed';
    await f.run();assert.deepEqual(f.battle,[]);assert.deepEqual(f.writes,[idle]);
    f.reconnect();await f.recover();assert.deepEqual(f.writes,[idle]);assert.equal(worldBossPetSwaps(f.state.ledger).length,1);
    f.state.late();f.state.mode='restore-delayed';await f.recover();assert.deepEqual(f.writes,[idle,a]);
    await f.recover();assert.deepEqual(f.writes,[idle,a]);assert.equal(worldBossPetSwaps(f.state.ledger).length,1);
    f.state.late();await f.recover();f.assertOriginal();assert.deepEqual(f.battle,[]);
  });
  await test('返航后发现1号位已被人工改动，保留恢复记录且不覆盖',async()=>{
    const f=fixture();await f.run();f.home();f.occupants[0]=other;
    await f.recover();assert.deepEqual(f.occupants,[other,b,c]);assert.deepEqual(f.writes,[idle]);
    assert.equal(worldBossPetSwaps(f.state.ledger).length,1);
  });
  await test('快照不全或 SQLite 未绑定时，未发换位也不将预定海兽用于出战',async()=>{
    for(const withAudit of [true,false]){
      const f=fixture({withAudit});
      if(withAudit)f.state.mode='missing-before';
      await f.run();assert.deepEqual(f.writes,[]);assert.deepEqual(f.battle,[]);f.assertOriginal();
      assert.equal(f.auditRows().length,0);
    }
  });
  await test('两只海兽的换位前快照和返航后全字段证据都落入 SQLite',async()=>{
    const f=fixture({manual:true});
    await f.run();const [starting]=f.auditRows();
    assert.equal(starting.status,'sent');assert.equal(starting.facts.source,'手动');
    assert.equal(starting.facts.before[0].level,116);assert.equal(starting.facts.before[1].level,1);
    assert.equal(f.inventory[3].level,116);
    f.home();await f.reopenAudit();await f.recover();
    const [ended]=f.auditRows(), evidence=f.auditEvidence(ended.id,'confirmed');
    assert.equal(ended.id,starting.id);assert.equal(ended.status,'confirmed');assert(ended.closed_at);
    assert.deepEqual(evidence.after,starting.facts.before);assert.deepEqual(evidence.differences,[]);
    assert(!pendingWorldBossPetAudit(f.state.client));f.assertOriginal();
  });
  await test('等级一样仍逐项列出进阶、投喂、生效及待选词条差异，重开账本保留且不补打',async()=>{
    const f=fixture({hero:'乙',sqlite:true});
    try{
      f.settings.worldBoss.presetIds.push('use-two');
      f.settings.lineups.presets.push({id:'use-two',name:'不应出战',formation:form('丁',idle)});
      f.state.mode='cultivation-diff';await f.run();f.home();await f.run();
      assert.deepEqual(f.battle,[idle]);assert.deepEqual(f.occupants,[a,b,c]);assert.deepEqual(f.writes,[idle,a]);
      assert.equal(worldBossPetSwaps(f.state.ledger).length,0,'岗位和英雄已恢复，不保持全舰队占用');
      assert.match((await f.readReturn()).reason,/待核验/);
      await f.reopenAudit();await f.recover();
      const [pending]=f.auditRows(), mismatch=f.auditEvidence(pending.id,'unknown');
      assert.equal(pending.status,'unknown');assert.equal(pending.closed_at,null);
      assert.equal(mismatch.after[0].level,116);assert.equal(mismatch.after[1].level,1);
      assert(mismatch.differences.some(x=>x.field==='进阶'&&x.before===5&&x.after===6));
      assert(mismatch.differences.some(x=>x.field==='启用洗炼方案'&&x.before===2&&x.after===1));
      assert(mismatch.differences.some(x=>/投喂.*次数/.test(x.field)&&x.uid===idle));
      assert(mismatch.differences.some(x=>x.field.includes('方案1（生效方案）')));
      assert(mismatch.differences.some(x=>x.field.includes('方案2（生效方案）')));
      assert(mismatch.differences.some(x=>x.field.includes('待选词条')&&x.after===null));
      assert(f.notes.some(x=>x.label.includes('养成核验')&&!x.ok&&x.reason.includes('原海兽 进阶 5 → 6')));
      assert(f.auditQuery(db=>verificationHistoryRows(db,0,20).some(e=>e.phase==='unknown'&&e.business.result.includes('待选词条'))));
      assert.equal(f.auditQuery(db=>verificationTrimReady(db,{now:Date.now()+3*86400000,through:1000})),false,'未闭环差异不按 48 小时清理');
      assert.deepEqual(f.writes,[idle,a]);
    }finally{await f.clean();}
  });
  await test('换回后的养成回读缺字段时，保留 SQLite 基线和待核验，不把缺省当作原值',async()=>{
    const f=fixture({manual:true});f.state.mode='missing-after';await f.run();f.home();await f.recover();
    const [pending]=f.auditRows(), evidence=f.auditEvidence(pending.id,'unknown');
    assert.equal(pending.closed_at,null);assert.equal(evidence.after,null);assert.match(evidence.result,/投喂进度未完整同步/);
    assert.equal(pending.facts.before.length,2);assert.deepEqual(f.writes,[idle,a]);assert.deepEqual(f.occupants,[a,b,c]);
    f.state.mode='';
    const plan=await planWorldBossPetSwap(f.state.client,first,idle,null,()=>true,e=>f.notes.push(e));
    assert(plan,'下一次考虑临时换位时只读复核已经同步的养成字段');
    assert.equal(f.auditRows().at(0).status,'confirmed');assert(f.auditEvidence(pending.id,'unknown'));
    assert.deepEqual(f.writes,[idle,a],'再次比对没有发出任何换位');
  });
  await test('旧版记录没有战前基线时，仅确认岗位，建立待核验而不声称养成已还原',async()=>{
    const f=fixture();
    const legacy={buildingId:rooms[0],phase:'restoring',originalUid:a,targetUid:idle};
    let record=legacy;
    const verified=await restoreWorldBossPetSwap(f.state.client,legacy,{
      check:()=>true,persist:value=>{record=value;},report:e=>f.notes.push(e),
    });
    assert.equal(verified,false);assert.equal(record,null);
    const [row]=f.auditRows(), evidence=f.auditEvidence(row.id,'unknown');
    assert.match(evidence.result,/没有留下两只海兽的养成基线/);
    assert.deepEqual(f.writes,[]);
  });
  await test('原生 protobuf 的零阶、空投喂及未启用方案能按真实默认值记账',async()=>{
    const t=protocol.AllPetResponse, encoded=t.encode({pets:[a,idle].map(uid=>({
      uid:automationWireId(uid),petId:'夹具',level:1,star:0,
    }))}).finish();
    const profiles=captureWorldBossPetProfiles(t.decode(encoded).pets,a,idle);
    assert(profiles.every(p=>p.grade===0&&p.scheme===0&&p.feed.length===0&&p.plan1.length===0&&p.plan2.length===0&&p.pending.length===0));
  });
  console.log('世界Boss海兽专项 '+passed+'/15 通过');
} finally {
  await Promise.all([...scenes].map(scene=>scene.close()));
  const resolved=fs.realpathSync(root);
  if(path.dirname(resolved)!==parent||!path.basename(resolved).startsWith('cw-boss-pets-'))throw Error('拒绝清理测试目录以外的位置');
  fs.rmSync(resolved,{recursive:true,force:true});
}
