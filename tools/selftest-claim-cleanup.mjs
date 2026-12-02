import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {loadProtocol} from '../src/proto.mjs';
import {getConfig} from '../src/config.mjs';
import {automationWireId,exactAutomationId} from '../src/automation-policy.mjs';
import {createUsageLedger,defaultSettings,validateSettings,importAutomationSettings,exportAutomationSettings} from '../src/automation-settings.mjs';
import {cleanupAfterClaim,reconcileCleanup} from '../src/claim-cleanup.mjs';
import {withTemporaryLineup,recoverLineup,readLineupRuntime,withLineupLock} from '../src/lineup-runtime.mjs';
import {migrateBusinessLedgers} from '../src/business-ledger-migration.mjs';
import {closeBusinessLedger} from '../src/business-ledger-store.mjs';
import {prepareUsageLedgerSQLite,activateUsageLedgerSQLite} from '../src/usage-ledger-migration.mjs';
import {closeSQLiteUsageStorage} from '../src/usage-ledger-sqlite.mjs';
import {rememberTournament} from '../src/side-rewards.mjs';
import {fishOnce} from '../src/fishing.mjs';
import {runtimeProgress} from '../src/runtime-progress.mjs';
const protocol=loadProtocol(),config=getConfig(),settings=defaultSettings(),folder=fs.mkdtempSync(path.join(os.tmpdir(),'cw-claim-'));
process.env.CW_DATA_DIR=folder;
const player={worldId:'1000001',playerId:'101'};
const uid=n=>automationWireId((9007199254740992n+BigInt(n)).toString());
for(const kind of ['forge','pet']){
  const equip=kind==='forge',group=settings[kind],toggle=equip?'decompose':'release',choice=equip?'decomposeQualities':'releaseQualities';
  const counter=equip?'forgeDecomposed':'petReleased';
  let now=Date.UTC(2026,10,5,8);
  const ledger=createUsageLedger('fixture',{file:path.join(folder,kind+'.json'),now:()=>now});
  const ids=equip?[1,2,3,4,5,6]:[1,2,3,4,5,6,7,8,10];
  let allowRemove=true,sent=[],disabled=false,ultraSynced=true;
  const table=config.tables[equip?'EquipCfg':'PetBreedCfg'].data;
  const value=idx=>table.find(r=>r.quality===(idx===4?'ORANGE':'BLUE'))[equip?'id':'petId'];
  const rows=ids.map(i=>({uid:uid(i),[equip?'equipId':'petId']:value(i),level:i===3?4:1,star:i===5?3:0,grade:0,refineLv:0}));
  const client={connected:true,async request(n,b,resp){
    const reply=n==='AllHeroRequest'?{heroes:[{equips:[{uid:uid(2),equipId:value(2)}]}]}:
      n==='EquipsRequest'?{equip:rows}:n==='AllPetRequest'?{pets:rows}:
      n==='OnWaterRequest'?{building:[{buildingId:'1海兽值守',level:1,petServe:{petUid:uid(2)}}]}:
      n==='GetFormationRequest'?{formation:{}}:n==='LeagueInfoRequest'?{ownFormations:[{petUid:uid(6)}]}:
      n==='ExpeditionInfoRequest'?{raidId:1001,formation:{petUid:uid(7)}}:
      n==='UltraOpenRequest'?{raidId:1}:n==='UltraInfoRequest'?{forms:[{petUid:uid(8)}],easyForm:{hero:[],power:0}}:
      n==='TournamentFormationRequest'?{team:[{formation:{petUid:uid(10)}}]}:null;
    if(n==='UltraInfoRequest'&&!ultraSynced) return {};
    if(reply)return protocol[resp].decode(protocol[resp].encode(reply).finish());
    assert.equal(n,'DecomposeEquipRequest');apply(n,b);return {};
  },async sendWatch(n,b){assert.equal(n,'FreePetRequest');apply(n,b)}};
  function apply(n,b){const x=protocol[n].decode(protocol[n].encode(b).finish());const picked=(x.uid??x.petUid).map(exactAutomationId);sent.push(picked);if(allowRemove)for(let i=rows.length-1;i>=0;i--)if(picked.includes(exactAutomationId(rows[i].uid)))rows.splice(i,1);}
  const go=()=>cleanupAfterClaim(client,config,settings,ledger,kind,()=>!disabled,[],player);
  assert.equal(await go(),null);group[toggle]=true;assert.throws(()=>validateSettings(settings));
  group[choice]=['BLUE'];disabled=true;assert.equal(await go(),null);disabled=false;
  if(!equip){
    allowRemove=false;
    rememberTournament(client,'SCTournamentOpen',{state:{currentStageId:2},contestant:{qualified:false}});
    rememberTournament(client,'SCTournamentContestantUpdate',{contestant:{qualified:true}});
    ultraSynced=false;
    assert.match((await go()).error,/极限试炼编队未同步/);
    assert.equal(sent.length,0);
    ultraSynced=true;
  }
  const result=await go();assert.ok(result?.status,JSON.stringify({kind,result}));assert.deepEqual(sent,[equip?[1,5,6].map(n=>exactAutomationId(uid(n))):[exactAutomationId(uid(1))]]);
  assert.equal(result.status,equip?'confirmed':'unknown');await go();assert.equal(sent.length,1);
  assert.equal(ledger.confirmedCounters()[counter]??0,equip?3:0);
  if(!equip){
    allowRemove=true;
    const pet={petId:value(1),level:1,star:1,grade:0};
    rows.push({uid:uid(9),...pet,star:3,extAttrs:[{attrValue:{attr:1,value:1,rating:0}}]},
      ...[14,15,16].map(id=>({uid:uid(id),...pet})));
    settings.lineups.presets=[{id:'reserve',name:'备用',formation:{presetId:1,heroPositions:[{heroId:'兰博',pos:{x:0,y:0}}],petUid:exactAutomationId(uid(14))}},
      {id:'empty',name:'无海兽',formation:{presetId:1,heroPositions:[{heroId:'兰博',pos:{x:0,y:0}}],petUid:'0'}}];
    settings.petRoom.levelUids=[exactAutomationId(uid(15))];
    await cleanupAfterClaim(client,config,settings,ledger,kind,()=>true,[uid(14),uid(15),uid(16)],player);
    assert.deepEqual(sent[1],[exactAutomationId(uid(16))],'未上阵的保存阵容、战备室目标即使刚领取也受到保护');
    await go();assert.equal(sent.length,2);
    await cleanupAfterClaim(client,config,settings,ledger,kind,()=>true,[uid(9)],player);
    assert.deepEqual(sent[2],[exactAutomationId(uid(9))]);
  }
  if(equip){
    const gear=(id,star,ratings)=>({uid:uid(id),equipId:value(4),level:1,star,refineLv:0,attr:ratings.map(rating=>({rating}))});
    group[choice]=['ORANGE'];
    rows.find(row=>exactAutomationId(row.uid)===exactAutomationId(uid(4))).level=2;
    rows.push(gear(9,5,[3,3]),gear(14,5,[3,3]));
    await go();assert.equal(sent.length,1);
    await cleanupAfterClaim(client,config,settings,ledger,kind,()=>true,[uid(9)]);
    assert.equal(sent.length,1,'默认规则统一保护新旧带评级装备');
    Object.assign(group,{keepMinStar:5,keepMinA:2});
    rows.push(gear(15,5,[]), gear(16,1,[4,3]), gear(17,4,[3,2]), gear(18,4,[3,2]),
      {...gear(19,1,[1]),rerollAttrs:[{rating:2}]});
    await cleanupAfterClaim(client,config,settings,ledger,kind,()=>true,[uid(14),uid(15),uid(16),uid(17),uid(19)]);
    assert.deepEqual(sent[1],[17,18].map(id=>exactAutomationId(uid(id))),'新旧装备统一按星级或 A/S 条数保留，有待选词条始终保留');
  }
  const confirmedBefore=ledger.confirmedCounters()[counter];
  const pendingKey=(equip?'equip-dispose:':'pet-release:')+exactAutomationId(uid(11));
  ledger.reserve({}, {}, {}, {uniqueKey:pendingKey});
  const trackedKey=(equip?'equip-dispose:':'pet-release:')+exactAutomationId(uid(12));
  ledger.reserve({[counter]:1}, {}, {}, {uniqueKey:trackedKey});
  const writesBefore=sent.length;
  const checked=await reconcileCleanup(client,ledger,kind,()=>true);
  assert.match(checked.note,/核销 2 条/);
  assert.equal(ledger.keyRecords()[pendingKey].confirmed,true);
  assert.equal(ledger.confirmedCounters()[counter],confirmedBefore+1);
  assert.equal(sent.length,writesBefore,'核销已消失 UID 不发送游戏动作');
  if(!equip)assert.equal(ledger.keyRecords()['pet-release:'+exactAutomationId(uid(1))].confirmed,false,'仍在库存的未知操作保留');
  const olderKey=(equip?'equip-dispose:':'pet-release:')+exactAutomationId(uid(13));
  ledger.reserve({[counter]:1}, {}, {}, {uniqueKey:olderKey});
  now+=86400000;
  assert.equal((await reconcileCleanup(client,ledger,kind,()=>true)).ok,true);
  assert.equal(ledger.keyRecords()[olderKey].confirmed,true);
  assert.equal(ledger.confirmedCounters()[counter]??0,0);
}
{
  const accountId='recovery',file=path.join(folder,'automation-usage.json');
  fs.writeFileSync(file,JSON.stringify({version:1,accounts:{}}));
  prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);
  const ledger=createUsageLedger(accountId,{file});
  const petId=config.tables.PetBreedCfg.data.find(p=>p.quality==='BLUE').petId;
  const owned=new Map();
  function add(...ids){for(const id of ids)owned.set(String(id),{uid:String(id),petId,level:1,star:1,grade:0});}
  function form(id){return{presetId:1,petUid:String(id),heroPositions:[{heroId:'兰博',pos:{x:0,y:0}}]};}
  add(111,222,333);
  let active=form(111),rejectRestore=true,onGate;
  const sent=[];
  const client={connected:true,connectionEpoch:1,async request(name,body){
    if(name==='GetFormationRequest')return{formation:active};
    if(name==='SaveFormationRequest'){
      const id=exactAutomationId(body.formation.petUid);
      if(!owned.has(id))throw Error('该海兽不在库存');
      if(id==='111'&&rejectRestore)throw Error('模拟恢复时断线');
      active=form(id);return{};
    }
    if(name==='OnWaterRequest')return{building:[{level:1}]};
    if(name==='LeagueInfoRequest')return{ownFormations:[]};
    if(name==='ExpeditionInfoRequest'||name==='UltraOpenRequest')return{raidId:0};
    if(name==='AllPetRequest')return{pets:[...owned.values()]};
    throw Error(name);
  },async sendWatch(name,body,{beforeSend}){
    assert.equal(name,'FreePetRequest');onGate?.();onGate=null;
    if(!beforeSend())throw Object.assign(Error('发送前保护名单变化'),{notSent:true});
    const ids=body.petUid.map(exactAutomationId);sent.push(ids);for(const id of ids)owned.delete(id);
  }};
  const pref=defaultSettings();Object.assign(pref.pet,{release:true,releaseQualities:['BLUE']});
  const clean=(as=player,claimed=[])=>cleanupAfterClaim(client,config,pref,ledger,'pet',()=>true,claimed,as);
  await assert.rejects(withTemporaryLineup(client,{accountId,role:player,formation:form(222)},async()=>{}),e=>e.lineupRestorePending);
  migrateBusinessLedgers(folder);
  assert.equal(readLineupRuntime(accountId).phase,'pending');
  active=form(0); // 人工暂时清空出战位，原阵与临时阵只能从恢复快照识别。
  await clean(player,['333']);assert.deepEqual(sent,[['333']]);assert(owned.has('111')&&owned.has('222'));
  rejectRestore=false;await recoverLineup(client,{accountId,role:player,resolution:'restore'});
  await clean();assert.deepEqual(sent.at(-1),['222']);assert.equal(active.petUid,'111');

  add(444);
  const scope='ultra-tactics:'+player.worldId+':'+player.playerId;
  const journal=ledger.reserve({}, {}, {}, {uniqueKey:'ultra-test',details:{kind:'ultraTactics',phase:'restored',scope,before:[form(444)],target:[form(0)]}});
  ledger.confirm(journal);
  onGate=()=>ledger.updateKeyDetails('ultra-test',{...ledger.keyRecord('ultra-test').details,phase:'restoring'});
  assert.equal((await clean()).status,'rejected');
  assert(owned.has('444'));assert.equal(ledger.hasKey('pet-release:444'),false);
  await withLineupLock(accountId,async()=>{add(555);assert.equal((await clean()).skipped,true);assert(owned.has('555'));});
  await clean();assert.deepEqual(sent.at(-1),['555']);
  assert.equal((await clean({worldId:player.worldId})).ok,false);
  assert.deepEqual(sent,[['333'],['222'],['555']]);
  // 另一角色的恢复记录不会保留本角色同号的闲置海兽。
  await clean({...player,playerId:'102'});assert.deepEqual(sent.at(-1),['444']);
  const changingRole={...player};add(666);onGate=()=>{changingRole.playerId='103';};
  assert.equal((await clean(changingRole)).status,'rejected');
  assert(owned.has('666'));assert.equal(ledger.hasKey('pet-release:666'),false);
  const events=new EventEmitter();client.on=events.on.bind(events);client.off=events.off.bind(events);
  add(777);
  const sendsBefore=sent.length;
  function petUpdate(target,level) {
    owned.get(target).level=level;
    const body=protocol.SCPetsUpdate.decode(protocol.SCPetsUpdate.encode({pets:[owned.get(target)]}).finish());
    events.emit('message',{name:'SCPetsUpdate',body});
  }
  onGate=()=>petUpdate('666',40);
  assert.equal((await clean(player,['777'])).skipped,true);
  assert.equal(sent.length,sendsBefore,'候选宠升级后禁止整批发包');
  assert(owned.has('666')&&owned.has('777'));
  assert(!ledger.hasKey('pet-release:666')&&!ledger.hasKey('pet-release:777'),'撤回未发送批次的全部预占');
  onGate=()=>{
    const raw={building:[{buildingId:'1宠物战备室',petServe:{petUid:'777'}}]};
    const body=protocol.SCUpdateWaterBuilding.decode(protocol.SCUpdateWaterBuilding.encode(raw).finish());
    events.emit('message',{name:'SCUpdateWaterBuilding',body});
  };
  assert.equal((await clean()).skipped,true);
  assert.equal(sent.length,sendsBefore);assert(!ledger.hasKey('pet-release:777'),'刚派去值守的海兽不能放生');
  onGate=()=>petUpdate('666',41);
  await clean();
  assert.deepEqual(sent.at(-1),['777'],'重新筛选后无关海兽的更新不阻塞放生');
  assert.equal(events.listenerCount('message'),0);
  closeSQLiteUsageStorage(file);closeBusinessLedger(folder);
}
const now=Date.UTC(2026,10,5,8);
for(const key of ['schedule.freeRecruit','schedule.freeAntiqueRecruit']){
 const value=Math.floor(Date.UTC(2026,10,5,10,53,28)/1000);
 assert.equal(runtimeProgress({key,enabled:true},{text:'2/2 · 今日目标已完成'},{counters:{}},{connected:true,running:true,now,freeTimes:{hero:value,antique:value}}).progress,'下次 18:53:28');
}
const catalog=config.tables.FishBaseCfg.data.map(x=>x.fishId);let fishIds=catalog.slice(1),casts=0,closed=0;
const c={async request(n){switch(n){case 'OnWaterRequest':return {building:[{buildingId:'1钓鱼椅',level:1}],fishingLevel:{level:10}};case 'GameEffectRequest':return {effects:[{id:16,value:100}]};case 'AllItemRequest':return {items:[{itemId:'鱼',num:100}]};case 'FishEncyclopediaRequest':return {fishList:fishIds,rewardId:0};case 'StartFishingRequest':casts++;return {fishId:catalog[0]};case 'GainBigFishRequest':fishIds=catalog;return {isNew:true};default:throw Error(n);}}};
await fishOnce(c,config,()=>true);assert.equal(casts,0);
await fishOnce(c,config,()=>true,{fishBook:true,dryRun:true});assert.equal(casts,0);
await fishOnce(c,config,()=>true,{fishBook:true,onBookComplete:()=>closed++});assert.equal(casts,1);assert.equal(closed,1);
await fishOnce(c,config,()=>true,{fishBook:true,dryRun:true,onBookComplete:()=>closed++});assert.equal(casts,1);assert.equal(closed,1);
const old=exportAutomationSettings(defaultSettings());delete old.settings.pet.release;delete old.settings.pet.releaseQualities;delete old.settings.forge.decompose;delete old.settings.forge.decomposeQualities;delete old.settings.gather.fishBook;
delete old.settings.forge.keepMinStar;delete old.settings.forge.keepMinA;
assert.equal(importAutomationSettings(old).forge.decompose,false);
assert.equal(importAutomationSettings(old).forge.keepMinA,0);
assert.equal(importAutomationSettings(old).forge.keepMinStar,0);
for(const field of ['keepMinStar','keepMinA']){
 const draft=defaultSettings();
 draft.forge[field]=field==='keepMinStar'?6:4;
 assert.throws(()=>validateSettings(draft),e=>!!e.fields['forge.'+field]);
}
console.log('通过：双招募时间、旧配置、满仓开拓及集齐停用、预览只读、精确品质/UID、SQLite 待恢复阵容海兽保护、发送前核验、未知结果不重发。');
