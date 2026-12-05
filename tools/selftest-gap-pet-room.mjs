import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import{loadProtocol}from '../src/proto.mjs';import{getConfig}from '../src/config.mjs';import{defaultSettings,createUsageLedger}from '../src/automation-settings.mjs';import{servicePetRoomTargets,planPetRooms,petRoomNeedsAdvance}from '../src/pet-room-targets.mjs';import{automationWireId}from '../src/automation-policy.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-pet-target-')),protocol=loadProtocol(),config=getConfig();let total=0;
async function test(name,fn){await fn();console.log('通过：'+name);total++;}
function setup(){const uid='9007199254740993',player={playerId:'9007199254741001',worldId:'2002001001',level:37},pet={uid:automationWireId(uid),petId:'测试',level:1,grade:0,profFeed:[]},building={buildingId:'1宠物战备室',level:1,petServe:{petUid:automationWireId(uid),upgradeRequirements:[{id:'木材',num:2}]}};const settings=defaultSettings(),stock={宠物经验:10000,木材:10};Object.assign(settings.petRoom,{enabled:true,dailyLimit:10,levels:[{id:building.buildingId,target:2}],grades:[{id:building.buildingId,target:1}]});let writes=[],reports=[],unknown=false,hook=null;
 const client={connected:true,request:async(name)=>{if(name==='OnWaterRequest')return protocol.OnWaterResponse.decode(protocol.OnWaterResponse.encode({building:[building]}).finish());if(name==='AllPetRequest')return protocol.AllPetResponse.decode(protocol.AllPetResponse.encode({pets:[pet]}).finish());if(name==='AllItemRequest')return {items:Object.entries(stock).map(([itemId,num])=>({itemId,num}))};throw new Error('未声明读请求 '+name);},sendWatch:async(name,body,opts)=>{protocol[name].decode(protocol[name].encode(body).finish());hook?.();assert.equal(opts.beforeSend(),true);writes.push(name);if(unknown)throw new Error('未知');if(name==='PetLevelUpRequest'){pet.level++;stock.宠物经验-=config.tables.PetLevelCfg.data.find(r=>r.level===pet.level).cost[1];}if(name==='PetUpgradeFeedRequest'){stock.木材-=2;pet.profFeed=[{heroProf:'战士',attrFeed:[{attr:'ATK',times:60,value:0}]}];}if(name==='PetUpgradeRequest')pet.grade++;}};
 const ledger=createUsageLedger('qa',{file:path.join(dir,Math.random()+'.json')});return{uid,player,pet,building,settings,stock,client,ledger,writes,reports,unknown:v=>unknown=v,hook:v=>hook=v,run:()=>servicePetRoomTargets(client,config,{player,getSettings:()=>settings,ledger,enabled:()=>true,report:x=>reports.push(x)})};}
await test('每个战备室独立目标，0和未列出的位置不参与',()=>{const f=setup();const water={building:[f.building,{...f.building,buildingId:'2宠物战备室'}]};let p=planPetRooms(config,water,[f.pet],f.player,f.settings.petRoom);assert.equal(p.actions.length,1);assert.equal(p.actions[0].buildingId,'1宠物战备室');f.settings.petRoom.levels[0].target=0;p=planPetRooms(config,water,[f.pet],f.player,f.settings.petRoom);assert.equal(p.actions.length,0);});
await test('阶数目标 0 在海兽等级已满足时也不投喂、不进阶', async ()=>{
 const f=setup();f.pet.level=5;f.settings.petRoom.levels[0].target=0;f.settings.petRoom.grades[0].target=0;
 assert.equal(petRoomNeedsAdvance(f.building,[f.pet],f.settings.petRoom,config),false);
 await f.run();assert.deepEqual(f.writes,[]);
});
await test('升级核对完整海兽编号，等级到目标后不继续',async()=>{const f=setup();await f.run();assert.equal(f.pet.level,2);await f.run();assert.deepEqual(f.writes,['PetLevelUpRequest']);assert.equal(f.ledger.snapshot().counters.petRoomActions,1);});
await test('升级与投喂进阶分别使用等级和阶数目标', () => {
  const f = setup(), options = f.settings.petRoom;
  const actionKinds = () => planPetRooms(config, {building:[f.building]}, [f.pet], f.player, options).actions.map(action => action.kind);
  f.pet.level = 5;
  options.levels[0].target = 6;
  options.level = false;
  assert.deepEqual(actionKinds(), ['feed']);
  options.level = true;
  options.advance = false;
  assert.deepEqual(actionKinds(), ['level']);
  options.levels[0].target = f.pet.level;
  assert.deepEqual(actionKinds(), []);
});
await test('经验保留和日限耗尽阻止新操作',async()=>{const f=setup();f.settings.petRoom.keepExp=10000;await f.run();assert.equal(f.writes.length,0);f.settings.petRoom.keepExp=0;f.settings.petRoom.dailyLimit=1;f.ledger.confirm(f.ledger.reserve({petRoomActions:1}));await f.run();assert.equal(f.writes.length,0);});
await test('等级未达不备料，达阶后需求停止',()=>{const f=setup();assert.equal(petRoomNeedsAdvance(f.building,[f.pet],f.settings.petRoom,config),false);f.pet.level=5;assert.equal(petRoomNeedsAdvance(f.building,[f.pet],f.settings.petRoom,config),true);f.pet.grade=1;assert.equal(petRoomNeedsAdvance(f.building,[f.pet],f.settings.petRoom,config),false);});
await test('先投喂再进阶，达目标停止且每笔只用一次材料',async()=>{const f=setup();f.pet.level=5;await f.run();assert.equal(f.stock.木材,8);await f.run();assert.equal(f.pet.grade,1);await f.run();assert.deepEqual(f.writes,['PetUpgradeFeedRequest','PetUpgradeRequest']);});
await test('投喂未知保留额度，未核实进度不重复',async()=>{const f=setup();f.pet.level=5;f.unknown(true);await f.run();f.unknown(false);await f.run();assert.equal(f.writes.length,1);assert.equal(f.ledger.snapshot().counters.petRoomActions,1);});
await test('读取门后更改配置，确认未发并释放额度',async()=>{const f=setup();f.hook(()=>f.settings.petRoom={...f.settings.petRoom,enabled:false});await f.run();assert.equal(f.writes.length,0);assert.equal(f.ledger.snapshot().counters.petRoomActions,0);});
console.log(total+'组战备室目标专项通过');
