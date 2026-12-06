import './offline-test-guard.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';

const directory = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'cw-pet-rooms-'));
process.env.CW_DATA_DIR = directory;
process.env.CW_CONFIG_PACK = path.join(directory,'config.json');
const ids = [1,2,3].map(index=>index+'宠物战备室');
const uids = ['9007199254740993','9007199254740994','9007199254740995'];
const tables = {
  BuildingUnlockCfg: ids.map(buildingId=>({buildingId,buildingType:'宠物战备室',playerLevel:23})),
  PetBreedCfg:[{petId:'blue',spId:1,quality:'BLUE'},{petId:'red',spId:2,quality:'RED'}],
  PetSpeciesCfg:[{spId:1,name:'声波海豚'},{spId:2,name:'机械章鱼'}],
};
fs.writeFileSync(process.env.CW_CONFIG_PACK,JSON.stringify(Object.entries(tables).map(([name,data],i)=>[i,name,{data}])));
const {saveStore} = await import('../src/accounts.mjs');
const {createAccountOwnership,GUEST_OWNER} = await import('../src/account-ownership.mjs');
const {createConsole} = await import('../src/server.mjs');
const {loadProtocol} = await import('../src/proto.mjs');
const {exactAutomationId} = await import('../src/automation-policy.mjs');
const {bindSceneVerification,startSceneLedgers,sceneVerification} = await import('../src/scene-verification.mjs');
const {activateUsageLedgerSQLite,prepareUsageLedgerSQLite} = await import('../src/usage-ledger-migration.mjs');
const usageFile = path.join(directory,'automation-usage.json');
fs.writeFileSync(usageFile,JSON.stringify({version:1,accounts:{}}));
prepareUsageLedgerSQLite(usageFile);
activateUsageLedgerSQLite(usageFile);
const protocol = loadProtocol();
const buildings = [
  {buildingId:ids[0],level:1,petServe:{petUid:uids[0]}},
  {buildingId:ids[1],level:1,petServe:{petUid:{low:0,high:0}}},
  {buildingId:ids[2],level:0},
];
const pets = uids.map((uid,i)=>({uid,petId:i===2?'red':'blue',star:i+1,grade:i,level:25+i,extAttrIdx:1}));
const sent = [];
const client = Object.assign(new EventEmitter(),{
  connected:true,connectionEpoch:1,protocol,delayResult:false,
  stop(){this.connected=false;},
  async request(name) {
    if (name==='OnWaterRequest') return {building:structuredClone(buildings)};
    if (name==='AllPetRequest') return {pets:structuredClone(pets)};
    if (name==='AllItemRequest') return {items:[]};
    if (name==='AllHeroRequest') return {heroes:[]};
    throw Error('非预期测试请求 '+name);
  },
  async sendWatch(name,body,{beforeSend}) {
    assert.equal(name,'ChangeServePetRequest');
    this.onBeforeSend?.();
    if (!beforeSend()) throw Object.assign(Error('未发送，状态已变化'),{notSent:true});
    const decoded=protocol[name].decode(protocol[name].encode(body).finish());
    const uid=exactAutomationId(decoded.petUid);
    sent.push({buildingId:decoded.buildingId,uid});
    if (this.delayResult) throw Error('测试模拟结果暂未回包');
    buildings.find(row=>row.buildingId===decoded.buildingId).petServe={petUid:uid};
  },
});
saveStore({activeId:'fixture',accounts:[{id:'fixture',label:'隔离角色',url:'ws://127.0.0.1:1',login:{},automation:{enabled:false}}]});
createAccountOwnership(directory).bindLegacy('fixture',GUEST_OWNER);
const app=createConsole({port:0}), url=await app.listen();
const ledgers=startSceneLedgers(directory);
async function request(route, body) {
  const response=await fetch(url+'/api/'+route,{
    ...(body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
    signal:AbortSignal.timeout(8000),
  });
  return {status:response.status,body:await response.json()};
}
function ok(result) {
  assert.equal(result.status,200,JSON.stringify(result.body));
  return result.body;
}
await request('accounts');
const session=app.sessions.get('fixture');
Object.assign(session,{client,player:{worldId:'2002006638',playerId:'9007199254740999',level:80,mainlineStage:1}});
bindSceneVerification(client,{account:'fixture',player:()=>session.player,ledgers});
const route='pet-room/assignment';
const readRoom=(buildingId)=>request(route+'?buildingId='+encodeURIComponent(buildingId));
const assign=(quote,uid,more={})=>request(route,{buildingId:quote.room.buildingId,previewKey:quote.previewKey,uid,confirm:true,...more});

try {
  const original = ok(await request('pet-reroll'));
  assert.deepEqual(original.rooms.map(room=>[room.position, room.level, room.uid]),[[1,1,uids[0]],[2,1,null],[3,0,null]]);
  assert.deepEqual(original.rows.map(row=>row.uid),[uids[0]]);
  assert.equal((await readRoom(ids[2])).status,400);
  const empty = ok(await readRoom(ids[1]));
  assert.deepEqual(empty.pets.map(pet=>pet.uid),uids.slice(1));
  assert.deepEqual(empty.pets.map(({speciesName,quality,grade,star})=>[speciesName,quality,grade,star]),
    [['声波海豚','BLUE',1,2],['机械章鱼','RED',2,3]]);
  assert.equal((await assign(empty,uids[1],{confirm:false})).status,400);
  assert.match((await assign(empty,uids[0])).body.error,/已在战备室上阵/);
  assert.equal(sent.length,0);
  assert.equal(ok(await assign(empty,uids[1])).status,'confirmed');
  assert.deepEqual(sent,[{buildingId:ids[1],uid:uids[1]}]);
  assert.equal((await assign(empty,uids[1])).status,400);
  assert.equal(sent.length,1);

  const occupied=ok(await readRoom(ids[0]));
  assert.deepEqual(occupied.pets.map(pet=>pet.uid),[uids[2]]);
  session.gearAutomation={kind:'pet',running:true};
  assert.match((await assign(occupied,uids[2])).body.error,/停止海兽自动洗炼/);
  session.gearAutomation=null;
  client.onBeforeSend=()=>client.emit('message',{name:'SCPetDelete',body:{uids:[uids[2]]}});
  assert.match((await assign(occupied,uids[2])).body.error,/未发送/);
  client.onBeforeSend=null;
  assert.equal(sent.length,1);
  assert.equal(ok(await assign(occupied,uids[2])).status,'confirmed');
  assert.equal(ok(await request('pet-reroll')).rooms[0].uid,uids[2]);

  const swap=ok(await readRoom(ids[1]));
  assert.deepEqual(swap.pets.map(pet=>pet.uid),[uids[0]]);
  client.delayResult=true;
  assert.equal(ok(await assign(swap,uids[0])).status,'pending');
  assert.equal(ok(await assign(swap,uids[0])).status,'pending');
  assert.equal(sent.length,3);
  const journal=sceneVerification(client,'petRoomAssignment','rooms','手动',{readOnly:true});
  assert.equal(journal.pending()[0].expectedUid,uids[0]);
  assert.equal(ok(await request('pet-reroll')).pendingAssignment,ids[1]);
  buildings[1].petServe={petUid:uids[0]};
  const result=ok(await request('pet-reroll'));
  assert.equal(result.rooms[1].uid,uids[0]);
  assert.equal(result.pendingAssignment,null);
  assert.deepEqual(journal.pending(),[]);
  assert.equal(sent.length,3);
  buildings[2].level=1;
  client.delayResult=false;
  const third=ok(await readRoom(ids[2]));
  assert.equal(third.room.position,3);
  assert.deepEqual(third.pets.map(pet=>pet.uid),[uids[1]]);
  assert.equal(ok(await assign(third,uids[1])).status,'confirmed');
  assert.deepEqual(ok(await request('pet-reroll')).rooms.map(room=>room.uid),[uids[2],uids[0],uids[1]]);
  assert.deepEqual(ok(await readRoom(ids[2])).pets,[]);
  console.log('战备室专项通过：三位置、空位上阵、在岗更换、精确海兽编号、过期预览和 SQLite 未决核对');
} finally {
  app.server.closeAllConnections();
  await app.close();
  await ledgers.close();
  const resolved=fs.realpathSync(directory);
  if (path.dirname(resolved)===fs.realpathSync(os.tmpdir()) && path.basename(resolved).startsWith('cw-pet-rooms-'))
    fs.rmSync(resolved,{recursive:true,force:true});
}
