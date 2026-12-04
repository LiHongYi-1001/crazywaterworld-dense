import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {EventEmitter} from 'node:events';
import {loadProtocol} from '../src/proto.mjs';import {defaultSettings,createUsageLedger,validateSettings} from '../src/automation-settings.mjs';import {automationWireId} from '../src/automation-policy.mjs';import {chipMineCheckAt,readChipMine,serviceWorldExtra} from '../src/world-extras.mjs';import {mineOccupantIdentity} from '../src/chip-mine-combat.mjs';import {fleetRecordReason} from '../src/fleet-availability.mjs';import {settleFleetSnapshot} from '../src/fleet-settlement.mjs';
import {runLoop} from '../src/loop.mjs';
const protocol=loadProtocol(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-mine-combat-'));let total=0,serial=0;const test=async(name,fn)=>{await fn();console.log('通过：'+name);total++;};
function fixture(){const settings=defaultSettings();Object.assign(settings.chipMine,{enabled:true,occupy:true,gridIds:['77'],fleetIds:['1远征船','2远征船'],attackPlayerIds:['9007199254741111'],dailyAttackLimit:5,dailyDispatchLimit:10,dailyPetrolLimit:5000,minPowerPercent:120});const time=Math.floor(Date.now()/1000),player={worldId:'3000001',worldOpenTime:time-86400,playerId:'9007199254740993',guildId:'9007199254741001',scenarioId:1,level:50},table=data=>({data}),config={tables:{ModuleOpenCfg:table([{moduleId:'世界',playerLevel:16}]),GameplayOpenCfg:table([{gameplay:'芯片',openDays:[0,0,1,1]}]),WorldParamCfg:table([{paramName:'采集硅矿消耗汽油',paramValue:500}])}},map={width:100,height:100,tileWidth:100,tileHeight:75,cityInfo:{}},enemy={nickname:'目标',power:100,guildIdx:2,skinId:'敌方舰船',fleetId:'',rewardTimes:1},positions=[{index:0,player:enemy}],fleets=[1,2].map(n=>({buildingId:n+'远征船',state:1,cityId:1,curGridIdx:0,targetGridIdx:0,power:500,durability:100,maxDura:100,chipWar:{rewardTs:0}})),world=[{buildingId:'3远征船',state:1,curGridIdx:77,power:100,skinId:'敌方舰船',chipWar:{rewardTs:time},owner:{nickname:'目标',playerId:automationWireId('9007199254741111'),guildId:automationWireId('9007199254741002')}}],reports=[],writes=[],observations=[],detail=new Map(),mine={gridId:77,color:4,occupiedNum:1,positionNum:1},game={fightTimes:0,maxFightTimes:10};let fuel=5000,mode='',hook=null;
 const reward={myRewardTimes:0,maxRewardTimes:10,rewardResetTime:time+3*86400};
 const merge={worldIds:[],matchMaking:false,executeTs:0};
 const client=new EventEmitter();client.connected=true;client.serverClockOffsetMs=(Math.floor((time+28800)/86400)*86400-28800+12*3600-time)*1000;client.request=async(name,body={})=>{if(name==='MyFleetsRequest')return{fleets};if(name==='OnWaterRequest')return{building:fleets.map(f=>({buildingId:f.buildingId,level:1,fleet:{formation:{heroPositions:[{heroId:'已编队'}]}}}))};if(name==='AllItemRequest')return{items:[{itemId:'汽油',num:fuel}]};if(name==='UniteWorldsPlanRequest')return merge;if(name==='ChipMineRewardRequest')return{rewardInfo:reward};if(name==='ChipMineListRequest')return{chipMines:[mine]};if(name==='ChipMineRequest')return{occupiedNum:positions.length,positionNum:mine.positionNum,occupiedPositions:positions,rewardInfo:{...reward},...game};if(name==='WorldInfoRequest')return{fleets:world,cities:[]};if(name==='CampaignReportsRequest')return{reports,total:reports.length};if(name==='CampaignReportDetailRequest'){const wire=protocol[name].decode(protocol[name].encode(body).finish());return detail.get(wire.campaignId.toString());}throw Error('未声明读取 '+name);};
 client.sendWatch=async(name,body,opts)=>{hook?.();assert.equal(opts.beforeSend(),true);protocol[name].decode(protocol[name].encode(body).finish());writes.push({name,body});if(mode==='unknown')throw Error('未知');const f=fleets.find(f=>f.buildingId===body.fleetId);Object.assign(f,{state:2,targetGridIdx:body.gridId});fuel-=500;game.fightTimes++;};
 const ledger=createUsageLedger('qa',{file:path.join(dir,++serial+'.json')}),run=()=>serviceWorldExtra(client,config,player,{group:'chipMine',mapLoader:async()=>map,getSettings:()=>settings,ledger,enabled:()=>true,report:r=>observations.push(r)}).finally(()=>{client.serverClockOffsetMs=(client.serverClockOffsetMs??0)+601000;});
 const finish=(win=false,target='9007199254741111',fleetId='1远征船')=>{const id=String(9007199254750000n+BigInt(reports.length)),at=Math.floor((Date.now()+(client.serverClockOffsetMs||0))/1000);reports.push({uid:id,type:11,win,createTime:at,chipWar:{fleetId,color:mine.color},mySide:1});detail.set(id,{battles:[{leftCamp:{player:{playerId:player.playerId}},rightCamp:{player:{playerId:target}},win}]});Object.assign(fleets.find(f=>f.buildingId===fleetId),{state:1,curGridIdx:0,targetGridIdx:0});};
 return{settings,player,config,map,client,ledger,enemy,reward,merge,positions,fleets,world,reports,detail,mine,game,writes,observations,run,finish,mode:v=>mode=v,hook:v=>hook=v};}

function addOpponent(f, {id, nickname, power, guildIdx = 2, identified = true}) {
  const index = f.mine.positionNum++;
  f.mine.occupiedNum++;
  f.positions.push({index, player:{...f.enemy,nickname,power,guildIdx}});
  if (identified) f.world.push({...f.world[0],power,owner:{nickname,playerId:automationWireId(id),
    guildId:automationWireId(String(9007199254741000n+BigInt(guildIdx)))}});
  return index;
}

await test('同矿公开快照唯一关联64位角色ID后才向指定矿位派遣',async()=>{const f=fixture();await f.run();assert.equal(f.writes.length,1,JSON.stringify(f.observations));assert.deepEqual(f.writes[0].body,{gridId:77,index:0,fleetId:'1远征船'});assert.equal(f.ledger.snapshot().counters.chipMineAttacks,1);assert.equal(Object.values(f.ledger.keyRecords())[0].details.targetPlayerId,'9007199254741111');});
await test('按真实协议解析数字皮肤和缺省皮肤，皮肤冲突或角色不唯一时仍不派遣', async () => {
  const wire = (name, data) => protocol[name].decode(protocol[name].encode(data).finish());
  for (const [slotSkin, fleetSkin] of [[0,undefined],[undefined,0],[12,12]]) {
    const f = fixture(), originalFleet = f.world[0];
    f.positions[0].player = wire('DispChipMinePlayer',{...f.enemy,avatar:{},skinId:slotSkin});
    f.world[0] = wire('WorldFleet',{...originalFleet,skinId:fleetSkin});
    const preview = () => readChipMine(f.client,f.config,f.player,f.settings,f.ledger,{mapLoader:async()=>f.map});
    f.world[0].skinId = 37;
    assert.equal((await preview()).actions.length,0);
    f.world[0].skinId = fleetSkin;
    f.world.push(wire('WorldFleet',{...originalFleet,skinId:fleetSkin,owner:{
      ...originalFleet.owner,playerId:automationWireId('9007199254741112'),
    }}));
    assert.equal((await preview()).actions.length,0);
    f.world.pop();
    assert.equal((await preview()).actions[0]?.targetPlayerId,'9007199254741111');
    assert.deepEqual(f.writes,[]);
    await f.run();
    assert.deepEqual(f.writes.map(row=>row.body.index),[0]);
  }
});
await test('抢占名单留空可以保存，按战力择弱并跳过受保护、身份待确认和超线目标', async () => {
  const f = fixture(), preferences = f.settings.chipMine;
  Object.assign(preferences,{attackPlayerIds:[],protectedPlayerNames:['受保护']});
  addOpponent(f,{id:'9007199254741112',nickname:'第二目标',power:200});
  addOpponent(f,{id:'9007199254741113',nickname:'本盟',power:20,guildIdx:1});
  addOpponent(f,{id:'9007199254741114',nickname:'受保护',power:30});
  addOpponent(f,{id:'9007199254741115',nickname:'身份未确认',power:40,identified:false});
  addOpponent(f,{id:'9007199254741116',nickname:'战力超线',power:420});
  Object.assign(f.settings,validateSettings(f.settings));
  const preview = await readChipMine(f.client,f.config,f.player,f.settings,f.ledger,{mapLoader:async()=>f.map});
  assert.deepEqual([...new Set(preview.actions.map(row=>row.targetPlayerId))],['9007199254741111','9007199254741112']);
  assert.match(preview.actions[0].label,/抢占矿位「目标」/);
  assert.deepEqual(f.ledger.keyRecords(),{});
  await f.run();
  assert.deepEqual(f.writes.map(row=>row.body.index),[0]);
});
await test('抢占和追踪可仅用完整玩家名称，名称名单优先于旧角色 ID', async () => {
  for (const mode of ['occupy', 'chase']) {
    const f = fixture(), settings = f.settings.chipMine;
    Object.assign(settings, { occupy: mode === 'occupy', chase: mode === 'chase', attackPlayerIds: ['9007199254741999'],
      [mode === 'occupy' ? 'attackPlayerNames' : 'chasePlayerNames']: [' 目标 '] });
    Object.assign(f.settings, validateSettings(f.settings));
    await f.run();
    assert.equal(f.writes.length, 1, mode);
    assert.equal(Object.values(f.ledger.keyRecords())[0].details.targetPlayerId, '9007199254741111');
  }
});
await test('保护名称、同名角色或未能识别的同名矿位阻止按名称抢占', async () => {
  for (const cause of ['protected', 'anotherFleet', 'unverifiedOccupant']) {
    const f = fixture();
    Object.assign(f.settings.chipMine, { attackPlayerIds: [], attackPlayerNames: ['目标'] });
    if (cause === 'protected') f.settings.chipMine.protectedPlayerNames = ['目标'];
    if (cause === 'anotherFleet') {
      const fleet = f.world[0];
      f.world.push({ ...fleet, curGridIdx: 78, owner: { ...fleet.owner, playerId: automationWireId('9007199254741112') } });
    }
    if (cause === 'unverifiedOccupant') {
      f.mine.positionNum++;
      f.positions.push({ index: 1, player: { ...f.enemy, guildIdx: 1 } });
    }
    await f.run();
    assert.equal(f.writes.length, 0, cause);
  }
});
await test('同名快照重复、多个角色匹配或没有世界舰队均不猜身份',async()=>{for(const kind of ['positions','fleets','missing']){const f=fixture();if(kind==='positions'){f.positions.push({index:1,player:{...f.enemy}});f.mine.positionNum=2;f.mine.occupiedNum=2;}if(kind==='fleets')f.world.push({...f.world[0],owner:{...f.world[0].owner,playerId:automationWireId('9007199254741112')}});if(kind==='missing')f.world.length=0;await f.run();assert.equal(f.writes.length,0,kind);}});
await test('本盟、安全角色、安全阵营、名单外目标与满员初等矿均不攻击',async()=>{for(const kind of ['guild','player','guildSafe','unselected','blue']){const f=fixture(),p=f.settings.chipMine;if(kind==='guild')f.enemy.guildIdx=1;if(kind==='player')p.protectedPlayerIds=['9007199254741111'];if(kind==='guildSafe')p.protectedGuildIndices=['2'];if(kind==='unselected')p.attackPlayerIds=['9007199254741112'];if(kind==='blue'){f.mine.color=3;f.mine.positionNum=999;f.positions.push({index:1,player:{...f.enemy}},{index:2,player:{...f.enemy}});}await f.run();assert.equal(f.writes.length,0,kind);}});
await test('真实战力比例、游戏剩余战次及工具日限同时限制',async()=>{for(const kind of ['power','game','day','fuel']){const f=fixture();if(kind==='power')f.fleets.forEach(x=>x.power=119);if(kind==='game')f.game.fightTimes=10;if(kind==='day')f.settings.chipMine.dailyAttackLimit=0;if(kind==='fuel')f.settings.chipMine.dailyPetrolLimit=499;await f.run();assert.equal(f.writes.length,0,kind);}});
await test('只有新战报且本人、指定对手和舰队均匹配才核销胜败',async()=>{const f=fixture();await f.run();f.finish(false);await f.run();assert.equal(Object.values(f.ledger.keyRecords())[0].details.outcome,'lost');assert.equal(f.writes.length,1);await f.run();assert.equal(f.writes.length,1,'同一对手失败到限不重试');});
await test('战报实际对手不同则保留未知，不能以返航或空闲猜胜败',async()=>{const f=fixture();await f.run();f.finish(true,'9007199254741999');await f.run();const d=Object.values(f.ledger.keyRecords())[0].details;assert.equal(d.outcome,'sent');settleFleetSnapshot(f.ledger,{worldId:f.player.worldId,fleets:f.fleets});assert.match(fleetRecordReason(f.ledger.keyRecords(),'1远征船',f.player.worldId),/未结束/);await f.run();assert.equal(f.writes.length,1);});
await test('抢占战败后提前核对下一个合格目标，换舰或换矿位也不会重打原玩家', async () => {
  for (const listed of [false,true]) {
    const f = fixture(), p = f.settings.chipMine, next = '9007199254741112';
    p.attackPlayerIds = listed ? ['9007199254741111',next] : [];
    p.perTargetFailureLimit = 3;
    p.perFleetFailureLimit = listed ? 3 : 1;
    addOpponent(f,{id:next,nickname:'第二目标',power:200});
    await f.run();
    f.finish(false);
    await serviceWorldExtra(f.client,f.config,f.player,{group:'chipMine',mapLoader:async()=>f.map,
      getSettings:()=>f.settings,ledger:f.ledger,enabled:()=>true,report:row=>f.observations.push(row)});
    assert.equal(f.writes.length,1);
    assert(chipMineCheckAt(f.client,p) <= Date.now()+5000);
    [f.positions[0].index,f.positions[1].index] = [f.positions[1].index,f.positions[0].index];
    const preview = await readChipMine(f.client,f.config,f.player,f.settings,f.ledger,{mapLoader:async()=>f.map});
    assert(preview.actions.length > 0 && preview.actions.every(row=>row.targetPlayerId===next));
    assert(preview.notes.some(note=>note.includes('本日确认战败')));
    f.client.serverClockOffsetMs += 6000;
    await f.run();
    const fleetId = listed ? '1远征船' : '2远征船';
    assert.deepEqual(f.writes[1].body,{gridId:77,index:0,fleetId});
    f.finish(false,next,fleetId);
    await f.run();
    await f.run();
    assert.equal(f.writes.length,2);
  }
});
await test('追踪失败按对手和舰队分别累计，不换舰绕过对手上限',async()=>{const f=fixture();Object.assign(f.settings.chipMine,{occupy:false,chase:true,chasePlayerIds:f.settings.chipMine.attackPlayerIds,perTargetFailureLimit:2});await f.run();f.finish(false);await f.run();await f.run();assert.equal(f.writes[1].body.fleetId,'2远征船');f.finish(false,'9007199254741111','2远征船');await f.run();await f.run();assert.equal(f.writes.length,2);});
await test('已发未知保留共享汽油及舰队，不换目标或重启再打',async()=>{const f=fixture();f.mode('unknown');await f.run();f.mode('');await f.run();assert.equal(f.writes.length,1);assert.equal(f.ledger.pendingCounters().chipMinePetrol,500);assert.equal(f.ledger.pendingCounters().chipMineAttacks,1);});
await test('读取门后改设置或矿位推送使旧计划失效，未发释放预算',async()=>{for(const kind of ['settings','push']){const f=fixture();f.hook(()=>{if(kind==='settings')f.settings.chipMine={...f.settings.chipMine};else f.client.emit('message',{name:'SCChipMine',body:{}});});await f.run();assert.equal(f.writes.length,0);assert.equal(f.ledger.snapshot().counters.chipMineAttacks,0);assert.equal(f.ledger.pendingCounters().chipMinePetrol??0,0);}});
await test('追踪只在所选矿区/ID/时段生效，时段外回到原空矿策略',async()=>{const f=fixture();Object.assign(f.settings.chipMine,{occupy:false,chase:true,chasePlayerIds:['9007199254741111']});await f.run();assert.equal(f.writes.length,1);const g=fixture(),minute=Math.floor((((Date.now()+g.client.serverClockOffsetMs)/1000+28800)%86400)/60);Object.assign(g.settings.chipMine,{occupy:false,chase:true,chasePlayerIds:['9007199254741111'],chaseWindowEnabled:true,chaseStartMinute:(minute+30)%1440,chaseEndMinute:(minute+60)%1440});await g.run();assert.equal(g.writes.length,0);});
await test('预览只读且非法角色ID/空追踪名单拒绝保存',async()=>{const f=fixture();await readChipMine(f.client,f.config,f.player,f.settings,f.ledger,{mapLoader:async()=>f.map});assert.deepEqual(f.ledger.keyRecords(),{});assert.equal(f.writes.length,0);validateSettings(f.settings);f.settings.chipMine.chase=true;assert.throws(()=>validateSettings(f.settings));f.settings.chipMine.chasePlayerIds=['昵称'];assert.throws(()=>validateSettings(f.settings));});
await test('只采空位的舰队不参加抢占，其他舰队继承精确角色名单', async () => {
  const f = fixture();
  f.settings.chipMine.fleetModes['1远征船'] = 'empty';
  await f.run();
  assert.equal(f.writes[0]?.body.fleetId, '2远征船');
  assert.equal(Object.values(f.ledger.keyRecords())[0].details.targetPlayerId, '9007199254741111');
});
await test('追踪返航保留同一目标和仅剩的一次预算，回港复核后才计实际派遣', async () => {
  const f = fixture(), p = f.settings.chipMine;
  Object.assign(p, { occupy: false, chase: true, chasePlayerIds: p.attackPlayerIds,
    recall: true, dailyAttackLimit: 1, dailyDispatchLimit: 1, dailyPetrolLimit: 500,
    fleetModes: { '1远征船': 'chase', '2远征船': 'empty' }, fleetReturnModes: { '1远征船': 'onTarget' } });
  f.mine.positionNum = 3;
  f.positions.push({ index: 1, player: { ...f.enemy, nickname: '本人舰队', fleetId: '1远征船', guildIdx: 1 } });
  const fleet = f.fleets[0];
  Object.assign(fleet, { state: 5, curGridIdx: 77, chipWar: { rewardTs: 1 } });
  const sendWatch = f.client.sendWatch;
  f.client.sendWatch = async (name, body, options) => {
    if (name !== 'ChipMineRetreatRequest') return sendWatch(name, body, options);
    assert.equal(options.beforeSend(), true);
    f.writes.push({ name, body });
    f.positions.splice(1, 1);
    Object.assign(fleet, { state: 2, targetGridIdx: 0, chipWar: { rewardTs: 0 } });
  };
  await f.run();
  assert.equal(f.writes[0]?.name, 'ChipMineRetreatRequest');
  const getReturn = () => Object.values(f.ledger.keyRecords()).find(r => r.details.kind === 'chipMineRecall');
  assert.equal(getReturn().details.intent.targetPlayerId, '9007199254741111');
  assert.match(fleetRecordReason(f.ledger.keyRecords(), '1远征船', f.player.worldId), /返航方案/);
  assert.equal(f.ledger.snapshot().counters.chipMineDispatches, undefined);
  await f.run();
  assert.equal(f.writes.length, 1);
  Object.assign(fleet, { state: 1, curGridIdx: 0 });
  await f.run();
  assert.deepEqual(f.writes[1], { name: 'ChipMineSendFleetRequest', body: { gridId: 77, index: 0, fleetId: '1远征船' } });
  assert.equal(getReturn().details.active, false);
  assert.equal(f.ledger.snapshot().counters.chipMinePetrol, 500);
});
await test('未开放赛季、开服日未到和合服匹配拦截，奖励周期变化使计划失效', async () => {
  const cases = [
    [f => { f.player.worldId = '2000001'; }, /第 2 赛季尚未开放硅矿/],
    [f => { f.config.tables.GameplayOpenCfg.data[0].openDays[2] = 8; }, /第 8 天开放/],
    [f => { f.merge.matchMaking = true; }, /合服/],
    [f => { const request = f.client.request; f.client.request = async (...args) => {
      const reply = await request(...args);
      if (args[0] === 'ChipMineRequest') reply.rewardInfo.rewardResetTime++;
      return reply;
    }; }, /奖励周期在读取期间已变化/],
  ];
  for (const [modify, message] of cases) {
    const f = fixture();
    modify(f);
    await f.run();
    assert.match(f.observations[0].reason, message);
    assert.equal(f.writes.length, 0);
  }
});
await test('全矿共享抢占额度包含另一矿的服务器次数及另一队的返航意向', async () => {
  for (const mode of ['other-counter', 'other-intent']) {
    const f = fixture();
    f.settings.chipMine.gridIds.push('78');
    const request = f.client.request;
    const extra = { gridId: 78, color: 4, occupiedNum: 0, positionNum: 1 };
    f.client.request = async (name, body) => {
      if (name === 'ChipMineListRequest') return { chipMines: [f.mine, extra] };
      if (name === 'ChipMineRequest' && body.gridId === 78)
        return { ...extra, occupiedPositions: [], rewardInfo: f.reward, fightTimes: mode === 'other-counter' ? 10 : 9, maxFightTimes: 10 };
      return request(name, body);
    };
    if (mode === 'other-intent') {
      const ticket = f.ledger.reserve({}, {}, {}, { uniqueKey: 'mine-recall:' + f.player.worldId + ':fixture',
        details: { kind: 'chipMineRecall', world: f.player.worldId, player: f.player.playerId,
          buildingId: '2远征船', grid: 78, active: true, intent: { grid: 78, index: 0, cost: 500, targetPlayerId: '9007199254741112' } } });
      f.ledger.confirm(ticket);
      Object.assign(f.fleets[1], { state: 2, curGridIdx: 78 });
    }
    const view = await readChipMine(f.client, f.config, f.player, f.settings, f.ledger, { mapLoader: async () => f.map });
    assert.equal(view.actions.some(action => action.kind === 'chipMineCombat'), false, mode);
  }
});
await test('同形完整角色名称可关联，名称冲突或关联角色 ID 不明时不授权', async () => {
  const f = fixture();
  f.enemy.nickname = 'Café';
  f.world[0].owner.nickname = ' Cafe\u0301 ';
  assert.equal(mineOccupantIdentity({ gridId: 77, occupiedPositions: f.positions }, f.positions[0], f.world)?.playerId, '9007199254741111');
  f.world.push({ ...f.world[0], owner: { ...f.world[0].owner, playerId: null } });
  assert.equal(mineOccupantIdentity({ gridId: 77, occupiedPositions: f.positions }, f.positions[0], f.world), null);
  f.world.pop();
  f.world[0].owner.nickname = 'Café.其他';
  assert.equal(mineOccupantIdentity({ gridId: 77, occupiedPositions: f.positions }, f.positions[0], f.world), null);
});
await test('逐队多选矿级、暂停选矿和指定矿区兼容旧单选配置', async () => {
  const f = fixture(), p = f.settings.chipMine, request = f.client.request;
  const high = { gridId: 78, color: 5, occupiedNum: 1, positionNum: 2 };
  const medium = { ...high, gridId: 79, color: 4 };
  let available = high;
  f.client.request = async (name, body) => {
    if (name === 'ChipMineListRequest') return { chipMines: [f.mine, available] };
    if (name === 'ChipMineRequest' && body.gridId === available.gridId)
      return { ...available, occupiedPositions: [{ index: 0, player: { nickname: '已占位', guildIdx: 2 } }], rewardInfo: f.reward, ...f.game };
    return request(name, body);
  };
  p.occupy = false;
  const read = () => readChipMine(f.client, f.config, f.player, f.settings, f.ledger, { mapLoader: async () => f.map });
  assert.deepEqual((await read()).actions, []);
  p.fleetMineQuality['2远征船'] = '5';
  assert.deepEqual((await read()).actions.map(a => [a.buildingId, a.grid]), [['2远征船', 78]]);
  p.gridIds = [];
  assert.throws(() => validateSettings(f.settings), /指定矿区/);
  p.fleetMineQuality['1远征船'] = '4';
  const saved = validateSettings(f.settings);
  assert.equal(saved.chipMine.fleetMineQuality['2远征船'], '5');
  assert.deepEqual((await read()).actions.map(a => [a.buildingId, a.grid]), [['2远征船', 78]]);
  p.fleetMineQuality['2远征船'] = ['4', '5'];
  assert.deepEqual(validateSettings(f.settings).chipMine.fleetMineQuality['2远征船'], ['4', '5']);
  assert.deepEqual((await read()).actions.map(a => [a.buildingId, a.grid]), [['2远征船', 78]]);
  available = medium;
  p.fleetMineQuality['1远征船'] = [];
  assert.deepEqual((await read()).actions.map(a => [a.buildingId, a.grid]), [['2远征船', 79]]);
  p.minQuality = 5;
  assert.deepEqual((await read()).actions, []);
  available = high;
  p.fleetMineQuality['2远征船'] = [];
  assert.deepEqual((await read()).actions, []);
  for (const invalid of [['4','4'], ['inherit','4'], ['6']]) {
    p.fleetMineQuality['2远征船'] = invalid;
    assert.throws(() => validateSettings(f.settings), /策略选项/);
  }
});
await test('矿位推送合并，唤醒同一挂机轮内的串行读取', async () => {
  const f = fixture(), start = Math.floor(Date.now() / 1000) * 1000;
  const request = f.client.request, realNow = Date.now, controller = new AbortController();
  Object.assign(f.settings.loop, { world: false, dailies: false, tasks: false, heroes: false });
  Object.assign(f.settings.chipMine, { occupy: false, dailyDispatchLimit: 0 });
  f.client.serverClockOffsetMs = 0;
  let now = start, pushed = false;
  const reads = [];
  f.client.request = async (name, body, response) => {
    if (name === 'ChipMineListRequest') {
      reads.push(now);
      if (reads.length > 1) controller.abort();
    }
    return request(name, body, response);
  };
  try {
    Date.now = () => now;
    await runLoop(f.client, protocol, { config: f.config, player: f.player, getSettings: () => f.settings,
      usageLedger: f.ledger, allowMutate: true, isEnabled: () => false, everyMs: 30_000, rounds: 2, stop: controller.signal,
      sleep: async ms => {
        if (!pushed) {
          pushed = true;
          for (let i = 0; i < 4; i++) f.client.emit('message', { name: 'SCChipMine', body: {} });
        } else now += ms;
      } });
    assert.deepEqual(reads, [start, start + 5000]);
    assert.equal(f.writes.length, 0);
  } finally { Date.now = realNow; }
});
console.log(total+'组硅矿矿战专项通过');
