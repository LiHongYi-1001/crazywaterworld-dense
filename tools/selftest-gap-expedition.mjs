import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {loadProtocol} from '../src/proto.mjs';import {defaultSettings,createUsageLedger,settingsCatalog,validateSettings} from '../src/automation-settings.mjs';import {readExpedition,serviceExpedition} from '../src/expedition-auto.mjs';
import {expeditionWorkbenchDraft,startExpeditionWorkbench} from '../src/expedition-workbench.mjs';
const protocol=loadProtocol(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-expedition-'));let total=0;const test=async(name,fn)=>{await fn();console.log('通过：'+name);total++;};
function setup(){const settings=defaultSettings();Object.assign(settings.expedition,{enabled:true,autoStart:true,raidId:1001,targetStage:2});const time=Math.floor(Date.now()/1000),player={worldId:'2002001001',playerId:'9007199254740993',level:50,power:1000},hero={heroId:'指定英雄',level:50,star:10,power:1000},state={raidId:1001,endTime:time+3600,passedStage:0,hero:[{heroId:hero.heroId,hp:100}],buff:[],stageBuff:[],formation:{heroPositions:[{heroId:hero.heroId,pos:{x:0,y:0}}],presetId:1},gotFinal:false,passedRaid:[]},table=data=>({data}),config={tables:{ModuleOpenCfg:table([{moduleId:'远征',playerLevel:30}]),ExpeditionRaidCfg:table([{raidId:1001,unlockLv:30,heroCount:1,oraRequir:[1,10]}]),ExpeditionStageCfg:table([1,2].map(n=>({raidId:1001,stageId:100100+n}))),ExpeditionBuffsCfg:table([{buffId:1,maxLayer:2},{buffId:2,maxLayer:1}]),HeroCfg:table([{id:hero.heroId,qualityIndex:3}])}};
 let writes=[],reports=[],mode='',hook=null;
 const client={connected:true,request:async(name,body={},response,timeout,opts)=>{if(name==='ExpeditionInfoRequest')return protocol.ExpeditionInfoResponse.decode(protocol.ExpeditionInfoResponse.encode(state).finish());if(name==='AllHeroRequest')return{heroes:[hero]};if(name==='ExpeditionChallengeRequest'){hook?.();assert.equal(opts.beforeSend(),true);protocol[name].decode(protocol[name].encode(body).finish());writes.push({name,body});if(mode==='unknown')throw Error('未知');if(mode==='loss')state.hero[0].hp--;else state.passedStage=body.stageId;return{raidId:body.raidId,stageId:body.stageId};}throw Error('未声明读取 '+name);},sendWatch:async(name,body,opts)=>{hook?.();assert.equal(opts.beforeSend(),true);protocol[name].decode(protocol[name].encode(body).finish());writes.push({name,body});if(mode==='unknown')throw Error('未知');if(name==='ExpeditionChooseBuffRequest'){const b=state.buff.find(b=>b.buffId===body.buffId);if(b)b.num++;else state.buff.push({buffId:body.buffId,num:1});state.stageBuff=[];}if(name==='ExpeditionGotFinalRewardRequest')state.gotFinal=true;if(name==='ExpeditionSweepRequest'){state.endTime=time+7200;state.raidId=body.raidId;state.passedStage=100102;}if(name==='ExpeditionChooseRaidRequest'){state.endTime=time+7200;state.raidId=body.raidId;state.passedStage=0;state.hero=body.heroId.map(heroId=>({heroId,hp:100}));}}};const ledger=createUsageLedger('qa',{file:path.join(dir,Math.random()+'.json')});return{settings,player,hero,state,client,config,ledger,writes,reports,mode:v=>mode=v,hook:v=>hook=v,run:()=>serviceExpedition(client,config,{player,getSettings:()=>settings,ledger,enabled:()=>true,report:r=>reports.push(r)})};}
await test('续接当前远征逐关推进并领取最终奖励',async()=>{const f=setup();await f.run();await f.run();await f.run();await f.run();assert.deepEqual(f.writes.map(w=>w.name),['ExpeditionChallengeRequest','ExpeditionChallengeRequest','ExpeditionGotFinalRewardRequest']);assert.equal(f.state.gotFinal,true);});
await test('远征重开托管后只限制挑战，已达成的最终奖励仍可领取',async()=>{
 const f=setup(),runs=new Map();Object.assign(f.settings.expedition,{oncePerDay:true,targetStage:0});
 const run=advanceRounds=>serviceExpedition(f.client,f.config,{player:f.player,getSettings:()=>f.settings,
  ledger:f.ledger,advanceRounds,enabled:()=>true,report:row=>f.reports.push(row)});
 await run(runs);await run(new Map());
 assert.equal(f.writes.length,1);assert.match(f.reports.at(-1).reason,/今日已开始一轮/);
 await run(runs);await run(new Map());
 assert.deepEqual(f.writes.map(row=>row.name),['ExpeditionChallengeRequest','ExpeditionChallengeRequest','ExpeditionGotFinalRewardRequest']);
});
await test('优先选择合法未满层增益，候选之外的优先项不发送',async()=>{const f=setup();f.state.stageBuff=[1,2];f.state.buff=[{buffId:2,num:1}];f.settings.expedition.buffIds=['999','2','1'];await f.run();assert.equal(f.writes[0].body.buffId,1);});
await test('战败HP变化不绕过同阵容失败上限，实际养成变化才重试',async()=>{const f=setup();f.mode('loss');await f.run();await f.run();assert.equal(f.writes.length,1);f.hero.power++;await f.run();assert.equal(f.writes.length,2);});
await test('未知挑战不重复发送，后续已通过才核销',async()=>{const f=setup();f.mode('unknown');await f.run();f.mode('');await f.run();assert.equal(f.writes.length,1);f.state.passedStage=100101;await f.run();assert.equal(Object.values(f.ledger.keyRecords()).some(r=>!r.confirmed),false);});
await test('自动挑战关闭不续打或扫荡进行中的远征，没有存活阵容时也不挑战',async()=>{
 const f=setup();Object.assign(f.settings.expedition,{autoStart:false,sweep:true});
 f.state.stageBuff=[1];
 await f.run();assert.deepEqual(f.writes,[]);assert.match(f.reports.at(-1).reason,/自动挑战未开启/);
 f.state.stageBuff=[];f.settings.expedition.autoStart=true;f.state.hero[0].hp=0;
 await f.run();assert.deepEqual(f.writes,[]);
});
await test('挂机默认推完副本，旧目标值不改写，手动仍在指定关数停止',async()=>{
 const f=setup();
 f.settings.expedition.targetStage=1;
 await f.run();await f.run();await f.run();
 assert.deepEqual(f.writes.filter(row=>row.name==='ExpeditionChallengeRequest').map(row=>row.body.stageId),[100101,100102]);
 assert.equal(f.state.gotFinal,true);
 assert.equal(f.settings.expedition.targetStage,1);
 const g=setup();g.settings.expedition.targetStage=1;g.state.passedStage=100101;
 const manual=await readExpedition(g.client,g.config,g.player,g.settings.expedition,{manualMode:'push'});
 assert.deepEqual(manual.actions,[]);
 assert.match(manual.notes.join(''),/已达到目标 1 关/);
 const legacy=setup().settings;
 delete legacy.expedition.stopOnHeroDeath;delete legacy.expedition.minTeamHpPercent;
 const {expedition:normalized}=validateSettings(legacy);
 assert.deepEqual(normalized,{...legacy.expedition,minTeamHpPercent:0,stopOnHeroDeath:false});
 assert.throws(()=>validateSettings({expedition:{minTeamHpPercent:101}},{partial:true}),error=>!!error.fields['expedition.minTeamHpPercent']);
 assert.throws(()=>validateSettings({expedition:{stopOnHeroDeath:1}},{partial:true}),error=>!!error.fields['expedition.stopOnHeroDeath']);
});
await test('自动续接进行中的副本，手动另选副本仍等待，名称来自游戏配置', async () => {
 const f = setup(), raids = f.config.tables.ExpeditionRaidCfg.data;
 Object.assign(raids[0], { dungeonName:'远征·副本{0}', dungeonParam:'1' });
 raids.push({ raidId:3001, dungeonName:'远征·副本{0}', dungeonParam:'3', unlockLv:34 });
 f.config.tables.ExpeditionStageCfg.data.push({ raidId:3001, stageId:300101 });
 assert.deepEqual(settingsCatalog(f.config).expeditionRaids, [
  { value:'1001', label:'远征·副本1' }, { value:'3001', label:'远征·副本3' },
 ]);
 f.state.raidId = 3001;
 const preview = await readExpedition(f.client, f.config, f.player, f.settings.expedition);
 assert.deepEqual(preview.actions.map(row=>[row.kind,row.label]),[['battle','远征·副本3 第1关']]);
 const manual=await readExpedition(f.client,f.config,f.player,f.settings.expedition,{manualMode:'push'});
 assert.deepEqual(manual.actions,[]);
 assert.match(manual.notes.join(''),/远征·副本3进行中，所选为远征·副本1/);
 assert.equal(f.settings.expedition.raidId, 1001);
 assert.equal(f.writes.length, 0);
});
await test('只开扫荡时，旧每日额度0不拦已通关副本，未通关不扫荡',async()=>{const f=setup();assert.equal(f.settings.expedition.dailyLimit,0);f.state.endTime=1;f.state.passedRaid=[1001];Object.assign(f.settings.expedition,{sweep:true,autoStart:false});await f.run();await f.run();await f.run();assert.deepEqual(f.writes.map(w=>w.name),['ExpeditionSweepRequest','ExpeditionGotFinalRewardRequest']);const g=setup();g.state.endTime=1;Object.assign(g.settings.expedition,{sweep:true,autoStart:false});await g.run();assert.equal(g.writes.length,0);});

function expeditionTiers() {
 const f=setup();
 Object.assign(f.state,{raidId:0,endTime:0,passedStage:0,passedRaid:[2001,1001]});
 Object.assign(f.settings.expedition,{sweep:true,heroIds:[f.hero.heroId]});
 const raids=f.config.tables.ExpeditionRaidCfg.data;
 for(const raidId of [4001,3001,2001]){
  raids.push({...raids[0],raidId,dungeonName:'远征·副本{0}',dungeonParam:String(Math.floor(raidId/1000))});
  f.config.tables.ExpeditionStageCfg.data.push({raidId,stageId:raidId*100+1});
 }
 const preview=(options=f.settings.expedition,manualMode)=>readExpedition(f.client,f.config,f.player,options,{manualMode});
 return {...f,raids,preview};
}

await test('两项都开时只挑战满足条件的最高档，暂停时也不会回退成扫荡',async()=>{
 const f=expeditionTiers();
 assert.deepEqual((await f.preview()).actions.map(row=>[row.kind,row.raidId]),[['start',3001]]);
 f.raids.find(raid=>raid.raidId===3001).oraRequir=[1,11];
 assert.deepEqual((await f.preview()).actions.map(row=>[row.kind,row.raidId]),[['start',2001]]);
 f.settings.expedition.heroIds=[];
 const waiting=await f.preview();assert.deepEqual(waiting.actions,[]);assert.match(waiting.notes.join(''),/星级条件/);
 await f.run();assert.deepEqual(f.writes,[]);
 f.settings.expedition.heroIds=[f.hero.heroId];
 await f.run();
 assert.deepEqual(f.writes.map(row=>[row.name,row.body.raidId]),[['ExpeditionChooseRaidRequest',2001]]);
});

await test('自动扫荡只取无序通关记录中的最高档，发包前开挑战会取消旧扫荡',async()=>{
 const f=expeditionTiers();
 f.settings.expedition.autoStart=false;
 assert.deepEqual((await f.preview()).actions.map(row=>[row.kind,row.raidId]),[['sweep',2001]]);
 const manual={...f.settings.expedition,raidId:1001};
 assert.deepEqual((await f.preview(manual,'sweep')).actions.map(row=>[row.kind,row.raidId]),[['sweep',1001]]);
 f.state.passedRaid.push(71001);
 const missing=await f.preview();assert.deepEqual(missing.actions,[]);assert.match(missing.notes.join(''),/最高已通关副本的配置未同步/);
 f.state.passedRaid.pop();
 f.hook(()=>{f.settings.expedition.autoStart=true;});
 await f.run();assert.deepEqual(f.writes,[]);assert.equal(f.ledger.snapshot().counters.expeditionActions??0,0);
 f.hook(null);f.settings.expedition.autoStart=false;
 await f.run();
 assert.deepEqual(f.writes.map(row=>[row.name,row.body.raidId]),[['ExpeditionSweepRequest',2001]]);
});
await test('游戏推荐未同步时不开新局，手选完整名单仍可开局',async()=>{const f=setup();f.state.raidId=0;f.state.endTime=0;f.state.passedStage=0;f.settings.expedition.autoStart=true;await f.run();assert.equal(f.writes.length,0);assert.match(f.reports.at(-1).reason,/推荐英雄待同步/);f.settings.expedition.heroIds=[f.hero.heroId];await f.run();assert.equal(f.writes[0].name,'ExpeditionChooseRaidRequest');assert.deepEqual(f.writes[0].body.heroId,[f.hero.heroId]);});
await test('读取门后撤销释放每日次数；预览不写账本',async()=>{const f=setup();await readExpedition(f.client,f.config,f.player,f.settings.expedition);assert.deepEqual(f.ledger.keyRecords(),{});f.hook(()=>f.settings.expedition={...f.settings.expedition});await f.run();assert.equal(f.writes.length,0);assert.equal(f.ledger.snapshot().counters.expeditionActions,0);});

function formationFixture() {
 const f=setup(), reserve='后备英雄';
 const makeTeam=(id,name,heroId,presetId)=>({id,name,formation:{presetId,petUid:'0',heroPositions:[{heroId,pos:{x:0,y:0}}]}});
 const main=makeTeam('main','主力阵容',f.hero.heroId,1),backup=makeTeam('backup','后备阵容',reserve,2);
 f.settings.lineups.presets=[main,backup];
 f.settings.expedition.presetIds=['main','backup'];
 f.state.hero.push({heroId:reserve,hp:100});
 f.config.tables.ExpeditionRaidCfg.data[0].heroCount=2;
 f.config.tables.HeroCfg.data.push({id:reserve,qualityIndex:3});
 f.config.tables.ExpeditionBuffsCfg.data[0].buffName='攻速 +{0}%';
 f.config.tables.ExpeditionBuffsCfg.data[0].buffNameParam='10';
 f.config.tables.ExpeditionBuffsCfg.data[1].buffName='生命恢复';
 const request=f.client.request,send=f.client.sendWatch;
 f.client.request=async(name,...args)=>name==='AllHeroRequest'?{heroes:[f.hero,{...f.hero,heroId:reserve}]}:request(name,...args);
 f.client.sendWatch=async(name,body,opts)=>{
  if(name!=='ExpeditionSaveFormationRequest')return send(name,body,opts);
  assert(opts.beforeSend());
  f.writes.push({name,body});
  f.state.formation=protocol[name].decode(protocol[name].encode(body).finish()).formation;
 };
 const preview=(options=f.settings.expedition,manualMode)=>readExpedition(f.client,f.config,f.player,options,{presets:f.settings.lineups.presets,manualMode});
 return {...f,main,backup,preview};
}

function recommendedRosterFixture() {
 const f=formationFixture(), third={...f.hero,heroId:'第三队高战力',power:f.hero.power*10};
 Object.assign(f.state,{raidId:0,endTime:0,passedStage:0,hero:[{heroId:third.heroId,hp:100}]});
 f.settings.expedition.presetIds=[];
 const dock=(i,formation)=>({buildingId:i+'远征船',level:1,fleet:{formation}});
 const thirdFormation={...f.main.formation,heroPositions:[{heroId:third.heroId,pos:{x:0,y:0}}]};
 const docks=[dock(3,thirdFormation),dock(2,f.backup.formation),dock(1,f.main.formation)];
 const request=f.client.request;
 let waterReads=0;
 f.client.request=async(name,...args)=>{
  if(name==='OnWaterRequest'){
   waterReads++;
   return {building:docks};
  }
  if(name==='AllHeroRequest')return {heroes:[third,...(await request(name,...args)).heroes]};
  return request(name,...args);
 };
 return {...f,docks,third,thirdFormation,waterReads:()=>waterReads};
}

await test('新局留空按游戏推荐采用第 1、2 队，第三队战力更高也不代替',async()=>{
 const f=recommendedRosterFixture();
 const next=(await f.preview()).actions[0];
 const wanted=[f.hero.heroId,'后备英雄'];
 assert.match(next.label,/游戏推荐英雄/);
 assert.deepEqual(next.body.heroId,wanted);
 assert.equal(f.waterReads(),1,'同次预览只读一次编队快照');
 assert.deepEqual(f.writes,[]);
 await f.run();
 assert.deepEqual(f.writes,[{name:'ExpeditionChooseRaidRequest',body:{raidId:1001,heroId:wanted}}]);
 assert.deepEqual(f.settings.expedition.heroIds,[],'不回写推荐为手选配置');
 const reads=f.waterReads();
 assert.equal((await f.preview()).actions[0].kind,'battle');
 assert.equal(f.waterReads(),reads,'续接时不再读推荐');
});

await test('手选名单优先于推荐，推荐人数不足、重复或不包含指定主力时不开局',async()=>{
 const explicit=recommendedRosterFixture();
 explicit.settings.expedition.heroIds=[explicit.third.heroId,explicit.hero.heroId];
 await explicit.run();
 assert.deepEqual(explicit.writes[0].body.heroId,explicit.settings.expedition.heroIds);
 assert.equal(explicit.waterReads(),0);
 const blocked=recommendedRosterFixture();
 blocked.docks[1].fleet.formation=null;
 await blocked.run();
 assert.equal(blocked.writes.length,0);
 assert.match(blocked.reports.at(-1).reason,/游戏推荐须有 2 名/);
 blocked.docks[1].fleet.formation=blocked.main.formation;
 assert.equal((await blocked.preview()).actions.length,0);
 blocked.docks[1].fleet.formation=blocked.backup.formation;
 blocked.docks[2].fleet.formation=blocked.thirdFormation;
 blocked.settings.expedition.presetIds=['main'];
 assert.match((await blocked.preview()).notes.join(''),/推荐名单不含所选主力/);
});

await test('推荐名单在开局前回读变化，不发送旧名单也不预占额度',async()=>{
 const f=recommendedRosterFixture(), request=f.client.request;
 f.client.request=async(name,...args)=>{
  if(name==='OnWaterRequest'&&f.waterReads()===1)f.docks[1].fleet.formation=f.thirdFormation;
  return request(name,...args);
 };
 await f.run();
 assert.equal(f.waterReads(),2);
 assert.deepEqual(f.writes,[]);
 assert.deepEqual(f.ledger.keyRecords(),{});
 assert.match(f.reports.at(-1).reason,/阵容.*变化/);
});

await test('常驻与手动按同一主备顺序，阵亡只换完整存活后备，两队均失效时停止',async()=>{
 const f=formationFixture();
 f.state.formation={...f.backup.formation,petUid:0};
 const draft=expeditionWorkbenchDraft(f.config,f.settings,{mode:'push',raidId:1001,presets:['main','backup'],targetStage:2});
 const manual=(await f.preview(draft.expedition,'push')).actions[0], automatic=(await f.preview()).actions[0];
 assert.equal(automatic.kind,'formation');assert.deepEqual(automatic.body,manual.body);
 await f.run();assert.equal(f.writes[0].body.formation.heroPositions[0].heroId,f.hero.heroId);
 await f.run();assert.equal(f.state.passedStage,100101);
 f.state.hero[0].hp=0;await f.run();
 assert.equal(f.writes.at(-1).name,'ExpeditionSaveFormationRequest');
 assert.equal(f.writes.at(-1).body.formation.heroPositions[0].heroId,'后备英雄');
 f.state.hero[1].hp=0;f.state.stageBuff=[1,2];
 const blocked=await f.preview();assert.equal(blocked.actions.length,0);assert.match(blocked.notes.join(''),/暂停推进/);
 await f.run();assert.equal(f.writes.length,3);
});

await test('血线按每名出战英雄的比例取平均，等于阈值允许，缺少上限不猜测',async()=>{
 const f=setup(), hp=protocol.BattleAttr.attri_healthPoint, request=f.client.request;
 Object.assign(f.settings.expedition,{targetStage:0,minTeamHpPercent:76});
 f.hero.attributes=[{attr:hp,value:1000}];f.state.hero[0].hp=500;
 const ally={...f.hero,heroId:'第二上阵',attributes:[{attr:hp,value:100}]};
 const bench={...f.hero,heroId:'未上阵',attributes:[{attr:hp,value:1000}]};
 f.state.formation.heroPositions.push({heroId:ally.heroId,pos:{x:1,y:0}});
 f.state.hero.push({heroId:ally.heroId,hp:100},{heroId:bench.heroId,hp:1000});
 f.client.request=async(name,...args)=>name==='AllHeroRequest'
  ?protocol.AllHeroResponse.decode(protocol.AllHeroResponse.encode({heroes:[f.hero,ally,bench]}).finish())
  :request(name,...args);
 const preview=()=>readExpedition(f.client,f.config,f.player,f.settings.expedition);
 f.state.stageBuff=[1];
 assert.match((await preview()).stopReason,/平均血量 75%.*76%/);
 await f.run();assert.deepEqual(f.writes,[]);
 assert.deepEqual(f.ledger.keyRecords(),{});
 f.settings.expedition.minTeamHpPercent=75;f.state.stageBuff=[];
 assert.equal((await preview()).actions[0].kind,'battle');
 f.client.request=async(name,...args)=>name==='AllHeroRequest'
  ?{heroes:[f.hero,{...ally,attributes:[]},bench]}:request(name,...args);
 assert.match((await preview()).stopReason,/满血上限未完整同步/);
 await f.run();assert.deepEqual(f.writes,[]);
});

await test('发送前回读跌破血线不挑战，结算后跌破立即结束推进轮',async()=>{
 const f=setup(),request=f.client.request;let reads=0;
 f.settings.expedition.minTeamHpPercent=60;
 f.hero.attributes=[{attr:protocol.BattleAttr.attri_healthPoint,value:1000}];
 f.state.hero[0].hp=700;
 f.client.request=async(name,...args)=>{
  if(name==='ExpeditionInfoRequest'&&++reads===2)f.state.hero[0].hp=500;
  return request(name,...args);
 };
 await f.run();assert.deepEqual(f.writes,[]);assert.match(f.reports.at(-1).reason,/50%.*60%/);
 f.state.hero[0].hp=700;
 f.client.request=async(name,...args)=>{
  const reply=await request(name,...args);
  if(name==='ExpeditionChallengeRequest')f.state.hero[0].hp=500;
  return reply;
 };
 await f.run();
 assert.equal(f.reports.at(-1).stop,true);
 assert.match(f.reports.at(-1).reason,/本关已通过.*50%.*60%/);
 await f.run();assert.equal(f.writes.length,1);
 f.state.hero[0].hp=650;
 await f.run();assert.equal(f.writes.length,2);
});

await test('单局结算阵亡即使回读失败也保留，确认后不换后备，新的远征可推进',async()=>{
 const f=formationFixture(),request=f.client.request;let lostRead=false;
 Object.assign(f.settings.expedition,{targetStage:0,stopOnHeroDeath:true});
 f.client.request=async(name,...args)=>{
  if(name==='ExpeditionInfoRequest'&&lostRead){lostRead=false;throw Error('模拟关后回读丢失');}
  const reply=await request(name,...args);
  if(name!=='ExpeditionChallengeRequest'||f.writes.length!==1)return reply;
  lostRead=true;
  return protocol.ExpeditionChallengeResponse.decode(protocol.ExpeditionChallengeResponse.encode({
   ...reply,hero:[{heroId:f.hero.heroId,hp:0},{heroId:'后备英雄',hp:100}],
  }).finish());
 };
 const storage=path.join(dir,'expedition-death-resume.json');
 const run=ledger=>serviceExpedition(f.client,f.config,{player:f.player,getSettings:()=>f.settings,ledger,
  enabled:()=>true,report:row=>f.reports.push(row)});
 await run(createUsageLedger('death', {file:storage}));
 assert.equal(f.state.hero[0].hp,100,'模拟回读不会再反映结算已确认的阵亡');
 assert.equal(f.reports.at(-1).status,'unknown');
 assert.equal(f.reports.at(-1).stop,true);
 const ledger=createUsageLedger('death',{file:storage});
 const marker=()=>Object.values(ledger.keyRecords()).find(row=>row.details?.expeditionDeathStop);
 assert.deepEqual(marker().details.heroDeaths,[f.hero.heroId]);
 assert.equal(marker().confirmed,false);
 await run(ledger);assert.equal(marker().confirmed,true);
 f.state.formation=f.backup.formation;f.state.stageBuff=[1];
 const stopped=await readExpedition(f.client,f.config,f.player,f.settings.expedition,{presets:f.settings.lineups.presets,records:ledger.keyRecords()});
 assert.match(stopped.stopReason,/上阵英雄阵亡/);assert.deepEqual(stopped.actions,[]);
 await run(ledger);assert.deepEqual(f.writes.map(row=>row.name),['ExpeditionChallengeRequest']);
 f.state.passedStage=100102;
 await run(ledger);assert.equal(f.writes.at(-1).name,'ExpeditionGotFinalRewardRequest');
 f.state.endTime+=3600;f.state.passedStage=0;f.state.gotFinal=false;f.state.stageBuff=[];f.state.formation=f.main.formation;
 await run(ledger);assert.equal(f.writes.at(-1).name,'ExpeditionChallengeRequest');
});

await test('手动推关随结算立即停止，忽略本局未上阵前已阵亡的英雄',async()=>{
 const f=formationFixture(),request=f.client.request;
 Object.assign(f.settings.expedition,{stopOnHeroDeath:true});
 f.state.hero[1].hp=0;
 f.client.request=async(name,...args)=>{
  const reply=await request(name,...args);
  if(name!=='ExpeditionChallengeRequest')return reply;
  return {...reply,hero:[{heroId:f.hero.heroId,hp:0},{heroId:'后备英雄',hp:0}]};
 };
 const draft=expeditionWorkbenchDraft(f.config,f.settings,{mode:'push',raidId:1001,presets:['main'],targetStage:2});
 const task=startExpeditionWorkbench(f.client,f.config,f.player,draft,{mode:'push',ledger:f.ledger,
  enabled:()=>true,schedule:work=>work(),report:row=>f.reports.push(row)});
 await task.job;
 assert.equal(task.running,false);assert.equal(task.history.length,1);
 assert.match(task.status,/上阵英雄阵亡（指定英雄）/);
 assert.deepEqual(f.writes.map(row=>row.name),['ExpeditionChallengeRequest']);
 assert.equal(f.ledger.confirmedCounters().expeditionActions,1);
});

await test('缺失与重叠预设不回退到未授权阵容，新局拒绝残缺名单',async()=>{
 const f=formationFixture();
 f.settings.expedition.presetIds=['已删除的主力','backup'];
 assert.match((await f.preview()).actions[0].label,/后备阵容/);
 f.settings.expedition.presetIds=['已删除的主力'];assert.equal((await f.preview()).actions.length,0);
 f.settings.expedition.presetIds=['main','backup'];f.backup.formation=f.main.formation;
 assert.throws(()=>validateSettings(f.settings),/同一英雄/);
 assert.match((await f.preview()).notes.join(''),/同一英雄/);await f.run();assert.equal(f.writes.length,0);
 const g=formationFixture();g.state.raidId=0;g.state.endTime=0;g.settings.expedition.autoStart=true;
 g.settings.expedition.presetIds=['main','已删除的后备'];g.settings.expedition.heroIds=[g.hero.heroId,'后备英雄'];
 assert.equal((await g.preview()).actions.length,0);await g.run();assert.equal(g.writes.length,0);
 g.settings.expedition.presetIds=['main','backup'];g.settings.expedition.heroIds=[];await g.run();
 assert.deepEqual(g.writes[0].body.heroId,[g.hero.heroId,'后备英雄']);
});

await test('中文增益按所选顺序执行，旧配置无预设仍用游戏阵容及原增益编号',async()=>{
 const f=formationFixture();f.settings.expedition.buffIds=['2','1'];f.state.stageBuff=[1,2];
 const catalog=settingsCatalog(f.config);
 assert.deepEqual(catalog.expeditionBuffs,[{value:'1',label:'攻速 +10%'},{value:'2',label:'生命恢复'}]);
 assert.match((await f.preview()).actions[0].label,/生命恢复/);
 await f.run();assert.equal(f.writes[0].body.buffId,2);
 delete f.settings.expedition.presetIds;f.state.stageBuff=[1,2];
 assert.deepEqual(validateSettings(f.settings).expedition.presetIds,[]);
 assert.match((await f.preview()).actions[0].label,/攻速 \+10%/);
 await f.run();await f.run();assert.equal(f.writes[1].body.buffId,1);assert.equal(f.writes[2].name,'ExpeditionChallengeRequest');
});

function passFixture(activePay = false) {
  const f = setup();
  // 保留一个非目标远征，确认领奖不需要切换副本。
  Object.assign(f.settings.expedition, { claimPass:true, raidId:2001, autoStart:false });
  const pass = { score:100, activePay, endTime:Math.floor(Date.now()/1000)+3600, got:[{id:1,freeGot:true,payGot:false}] };
  const tiers = [1,2,3].map(rwdId => ({ rwdId, reqScore:rwdId*50, freeReward:[['英雄经验',100]], payReward:[['远征币',10]] }));
  f.config.tables.ExpeditionBattlePassCfg = { data:tiers };
  const read = f.client.request;
  const encode = (name, value) => protocol[name].decode(protocol[name].encode(value).finish());
  let failure = '';
  f.client.request = async (name, body, response, timeout, options) => {
    if (!['BattlePassRequest','BattlePassGotRewardRequest'].includes(name)) return read(name, body, response, timeout, options);
    assert.equal(encode(name, body).type, protocol.BattlePassType.BP_EXPEDITION);
    if (name === 'BattlePassRequest') return encode('BattlePassResponse', pass);
    assert.equal(response, 'BattlePassGotRewardResponse');
    assert(options.beforeSend());
    f.writes.push({ name, body });
    if (failure === 'uncertain') throw Error('模拟回包丢失');
    for (const tier of tiers.filter(row => row.reqScore <= pass.score)) {
      const got = pass.got.find(row => row.id === tier.rwdId);
      if (got) { got.freeGot = true; got.payGot = pass.activePay; }
      else pass.got.push({ id:tier.rwdId, freeGot:true, payGot:pass.activePay });
    }
    return encode(response, { got:pass.got, reward:{ asset:[{id:'英雄经验',num:100}] } });
  };
  return { ...f, pass, failPass:value => { failure=value; }, preview:() => readExpedition(f.client,f.config,f.player,f.settings.expedition) };
}

await test('其他远征进行中也能领取战令，付费档只在已解锁时计入，预览不发送', async () => {
  for (const paid of [false,true]) {
    const f = passFixture(paid);
    const plan = await f.preview();
    assert.equal(plan.actions[0].kind, 'pass');
    assert.deepEqual(plan.actions[0].entitled, paid
      ? [{id:1,free:false,paid:true},{id:2,free:true,paid:true}]
      : [{id:2,free:true,paid:false}]);
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.ledger.keyRecords(), {});
    await f.run();
    await f.run();
    assert.deepEqual(f.writes.map(row => row.name), ['BattlePassGotRewardRequest']);
    assert.equal(f.ledger.confirmedCounters().expeditionActions, 1);
  }
});

await test('战令未知结果会保留，积分新增和关闭开关后都先核对前次档位', async () => {
  const f = passFixture();
  f.failPass('uncertain');
  await f.run();
  f.failPass('');
  f.pass.score = 150;
  await f.run();
  assert.equal(f.writes.length, 1);
  assert.equal(f.ledger.snapshot().uncertain, 1);
  f.pass.got.push({id:2,freeGot:true,payGot:false});
  f.settings.expedition.claimPass = false;
  await f.run();
  assert.equal(f.writes.length, 1);
  assert.equal(f.ledger.snapshot().uncertain, 0);
});

await test('未启用或已过期的战令不会领取，换期后不重发旧期请求', async () => {
  const closed = passFixture();
  closed.settings.expedition.claimPass = false;
  await closed.run();
  closed.settings.expedition.claimPass = true;
  closed.pass.endTime = 1;
  await closed.run();
  assert.deepEqual(closed.writes, []);

  const f = passFixture();
  f.failPass('uncertain');
  await f.run();
  f.failPass('');
  f.client.serverClockOffsetMs = 3601*1000;
  f.pass.endTime += 7200;
  f.pass.got = [];
  await f.run();
  assert.equal(f.writes.length, 1);
  assert(Object.values(f.ledger.keyRecords()).some(row => row.expired && !row.confirmed));
  await f.run();
  assert.equal(f.writes.length, 2);
});
console.log(total+'组远征专项通过');
