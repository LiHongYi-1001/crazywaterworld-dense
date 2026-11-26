import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {loadProtocol} from '../src/proto.mjs';import {defaultSettings,createUsageLedger,settingsCatalog} from '../src/automation-settings.mjs';import {readExpedition,serviceExpedition} from '../src/expedition-auto.mjs';
const protocol=loadProtocol(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-expedition-'));let total=0;const test=async(name,fn)=>{await fn();console.log('通过：'+name);total++;};
function setup(){const settings=defaultSettings();Object.assign(settings.expedition,{enabled:true,raidId:1001,targetStage:2});const time=Math.floor(Date.now()/1000),player={worldId:'2002001001',playerId:'9007199254740993',level:50,power:1000},hero={heroId:'指定英雄',level:50,star:10,power:1000},state={raidId:1001,endTime:time+3600,passedStage:0,hero:[{heroId:hero.heroId,hp:100}],buff:[],stageBuff:[],formation:{heroPositions:[{heroId:hero.heroId,pos:{x:0,y:0}}],presetId:1},gotFinal:false,passedRaid:[]},table=data=>({data}),config={tables:{ModuleOpenCfg:table([{moduleId:'远征',playerLevel:30}]),ExpeditionRaidCfg:table([{raidId:1001,unlockLv:30,heroCount:1,oraRequir:[1,10]}]),ExpeditionStageCfg:table([1,2].map(n=>({raidId:1001,stageId:100100+n}))),ExpeditionBuffsCfg:table([{buffId:1,maxLayer:2},{buffId:2,maxLayer:1}]),HeroCfg:table([{id:hero.heroId,qualityIndex:3}])}};
 let writes=[],reports=[],mode='',hook=null;
 const client={connected:true,request:async(name,body={},response,timeout,opts)=>{if(name==='ExpeditionInfoRequest')return protocol.ExpeditionInfoResponse.decode(protocol.ExpeditionInfoResponse.encode(state).finish());if(name==='AllHeroRequest')return{heroes:[hero]};if(name==='ExpeditionChallengeRequest'){hook?.();assert.equal(opts.beforeSend(),true);protocol[name].decode(protocol[name].encode(body).finish());writes.push({name,body});if(mode==='unknown')throw Error('未知');if(mode==='loss')state.hero[0].hp--;else state.passedStage=body.stageId;return{raidId:body.raidId,stageId:body.stageId};}throw Error('未声明读取 '+name);},sendWatch:async(name,body,opts)=>{hook?.();assert.equal(opts.beforeSend(),true);protocol[name].decode(protocol[name].encode(body).finish());writes.push({name,body});if(mode==='unknown')throw Error('未知');if(name==='ExpeditionChooseBuffRequest'){const b=state.buff.find(b=>b.buffId===body.buffId);if(b)b.num++;else state.buff.push({buffId:body.buffId,num:1});state.stageBuff=[];}if(name==='ExpeditionGotFinalRewardRequest')state.gotFinal=true;if(name==='ExpeditionSweepRequest'){state.endTime=time+7200;state.raidId=body.raidId;state.passedStage=100102;}if(name==='ExpeditionChooseRaidRequest'){state.endTime=time+7200;state.raidId=body.raidId;state.passedStage=0;state.hero=body.heroId.map(heroId=>({heroId,hp:100}));}}};const ledger=createUsageLedger('qa',{file:path.join(dir,Math.random()+'.json')});return{settings,player,hero,state,client,config,ledger,writes,reports,mode:v=>mode=v,hook:v=>hook=v,run:()=>serviceExpedition(client,config,{player,getSettings:()=>settings,ledger,enabled:()=>true,report:r=>reports.push(r)})};}
await test('续接当前远征逐关推进并领取最终奖励',async()=>{const f=setup();await f.run();await f.run();await f.run();await f.run();assert.deepEqual(f.writes.map(w=>w.name),['ExpeditionChallengeRequest','ExpeditionChallengeRequest','ExpeditionGotFinalRewardRequest']);assert.equal(f.state.gotFinal,true);});
await test('远征重开托管后只限制挑战，已达成的最终奖励仍可领取',async()=>{
 const f=setup(),runs=new Map();f.settings.expedition.oncePerDay=true;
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
await test('其他进行中副本、阵亡英雄和零目标不挑战',async()=>{for(const kind of ['other','dead','target']){const f=setup();if(kind==='other')f.settings.expedition.raidId=2001;if(kind==='dead')f.state.hero[0].hp=0;if(kind==='target')f.settings.expedition.targetStage=0;await f.run();assert.equal(f.writes.length,0,kind);}});
await test('远征目标按游戏名称显示，进行中的不同副本仍等待', async () => {
 const f = setup(), raids = f.config.tables.ExpeditionRaidCfg.data;
 Object.assign(raids[0], { dungeonName:'远征·副本{0}', dungeonParam:'1' });
 raids.push({ raidId:3001, dungeonName:'远征·副本{0}', dungeonParam:'3', unlockLv:34 });
 f.config.tables.ExpeditionStageCfg.data.push({ raidId:3001, stageId:300101 });
 assert.deepEqual(settingsCatalog(f.config).expeditionRaids, [
  { value:'1001', label:'远征·副本1' }, { value:'3001', label:'远征·副本3' },
 ]);
 f.state.raidId = 3001;
 const preview = await readExpedition(f.client, f.config, f.player, f.settings.expedition);
 assert.deepEqual(preview.actions, []);
 assert.match(preview.notes.join(''), /远征·副本3进行中，配置目标为远征·副本1/);
 assert.equal(f.settings.expedition.raidId, 1001);
 assert.equal(f.writes.length, 0);
});
await test('旧每日额度为0时，已通关副本到期仍可扫荡，未通关不扫荡',async()=>{const f=setup();assert.equal(f.settings.expedition.dailyLimit,0);f.state.endTime=1;f.state.passedRaid=[1001];f.settings.expedition.sweep=true;await f.run();await f.run();await f.run();assert.deepEqual(f.writes.map(w=>w.name),['ExpeditionSweepRequest','ExpeditionGotFinalRewardRequest']);const g=setup();g.state.endTime=1;g.settings.expedition.sweep=true;await g.run();assert.equal(g.writes.length,0);});
await test('新开远征必须明确英雄人数和星级条件',async()=>{const f=setup();f.state.raidId=0;f.state.endTime=0;f.state.passedStage=0;f.settings.expedition.autoStart=true;await f.run();assert.equal(f.writes.length,0);f.settings.expedition.heroIds=[f.hero.heroId];await f.run();assert.equal(f.writes[0].name,'ExpeditionChooseRaidRequest');assert.deepEqual(f.writes[0].body.heroId,[f.hero.heroId]);});
await test('读取门后撤销释放每日次数；预览不写账本',async()=>{const f=setup();await readExpedition(f.client,f.config,f.player,f.settings.expedition);assert.deepEqual(f.ledger.keyRecords(),{});f.hook(()=>f.settings.expedition={...f.settings.expedition});await f.run();assert.equal(f.writes.length,0);assert.equal(f.ledger.snapshot().counters.expeditionActions,0);});

function passFixture(activePay = false) {
  const f = setup();
  // 保留一个非目标远征，确认领奖不需要切换副本。
  Object.assign(f.settings.expedition, { claimPass:true, raidId:2001 });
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
