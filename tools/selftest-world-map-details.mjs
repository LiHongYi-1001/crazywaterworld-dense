import assert from 'node:assert/strict';
import { readMapParticipants } from '../src/world-map-participants.mjs';
import { readWorldOverview } from '../src/world-overview.mjs';
import { readWorldTarget } from '../src/world-target.mjs';
import { commentsEighteenFixture } from './fixtures/comments-eighteen.mjs';
let passed=0;
const test=async(label,work)=>{await work();passed++;console.log('通过：'+label);};
await test('城池驻军区分玩家和NPC，战力大整数不损失精度',async()=>{
 const f=await commentsEighteenFixture();
 f.responses.CityDefenceRequest={fleets:[{name:'测试玩家甲',guildIdx:1,power:'9007199254740993',isNpc:false},{name:'测试NPC',guildIdx:2,power:5000,isNpc:true}]};
 const result=await readMapParticipants(f.client,f.protocol,f.config,f.player,{layer:'cities',key:'city-'+f.targetCity});
 assert.equal(result.defenders[0].power,'9007199254740993');assert.equal(result.defenders[0].isNpc,false);assert.equal(result.defenders[1].isNpc,true);assert.equal(result.ranking,null);
 assert(f.reads.some(row=>row.name==='CityDefenceRequest'&&row.body.cityId===f.targetCity));
});
await test('小型货轮不受自动万吨筛选限制，驻场与完整排名独立显示',async()=>{
 const f=await commentsEighteenFixture();f.responses.TreasureLootListRequest.treasure[0].color=3;
 f.responses.TreasureLootDefenceRequest={fleets:[{name:'测试驻场玩家',guildIdx:2,power:12345,isNpc:false}]};
 const result=await readMapParticipants(f.client,f.protocol,f.config,f.player,{layer:'treasure',key:'treasure-101'});
 assert.equal(result.defenders[0].name,'测试驻场玩家');assert.equal(result.ranking[0].rank,2);assert.equal(result.ranking[0].progress,15);assert.equal(result.ranking[0].estimatedProgress,20);assert.equal(result.ranking[0].rewardTimes,2);
 assert(!f.reads.some(row=>/Send|Move|Buy|Upgrade|Claim/.test(row.name)));
});
await test('驻军失败不掩盖排名；货轮消失后不查询旧目标',async()=>{
 const f=await commentsEighteenFixture();f.fail.add('TreasureLootDefenceRequest');
 const result=await readMapParticipants(f.client,f.protocol,f.config,f.player,{layer:'treasure',key:'treasure-101'});
 assert.equal(result.defenders,null);assert.equal(result.ranking.length,1);assert(result.notes.some(note=>note.includes('驻场舰队未同步')));
 f.responses.TreasureLootListRequest.treasure=[];f.reads.length=0;
 const gone=await readMapParticipants(f.client,f.protocol,f.config,f.player,{layer:'treasure',key:'treasure-101'});
 assert.equal(gone.ranking,null);assert(!f.reads.some(row=>/Defence|RankRequest/.test(row.name)));
});
await test('快速切换不同城池时，目标无标识的驻军回包串行读取',async()=>{
 const f=await commentsEighteenFixture(),ids=f.config.tables[(f.player.scenarioId||1)+'_CityCfg'].data.slice(0,2).map(c=>c.id);
 let active=0,max=0;
 const client={request:async(name,body)=>{if(name==='AllGuildAbstractionRequest')return{guilds:[]};assert.equal(name,'CityDefenceRequest');active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,5));active--;return{fleets:[{name:'城市'+body.cityId,power:1,isNpc:false,guildIdx:1}]};}};
 const results=await Promise.all(ids.map(id=>readMapParticipants(client,f.protocol,f.config,f.player,{layer:'cities',key:'city-'+id})));
 assert.equal(max,1);assert.deepEqual(results.map(r=>r.defenders[0].name),ids.map(id=>'城市'+id));
});
await test('地图货轮奖励使用金币、钻石中文名称',async()=>{
 const f=await commentsEighteenFixture();f.responses.TreasureLootListRequest.treasure[0].reward={asset:[{id:'GOLD',num:100},{id:'RUBY',num:20}]};
 const ledger={keyRecords:()=>({}),snapshot:()=>({counters:{}}),pendingCounters:()=>({})};
 const result=await readWorldOverview(f.client,f.config,f.player,f.settings,ledger,{mapLoader:async()=>f.map});
 const point=result.points.find(p=>p.layer==='treasure');assert.match(point.detail,/金币 ×100/);assert.match(point.detail,/钻石 ×20/);assert(!/GOLD|RUBY/.test(point.detail));
});
await test('随机和固定情报各用游戏名称，地图与只读执行预览共用名称',async()=>{
 const f=await commentsEighteenFixture(),now=Math.floor(Date.now()/1000);
 const grid=f.responses.TreasureLootListRequest.treasure[0].gridIdx;
 f.player.level=200;f.player.guildId='2002';
 Object.assign(f.settings.radar,{enabled:true,fleetIds:['1远征船'],types:['pirate','fixed'],petrolReserve:0});
 f.responses.UniteWorldsPlanRequest={worldIds:[],matchMaking:false,executeTs:0};
 f.responses.RadarInfoRequest={radarInfo:{events:[{uid:'1',eventId:10001,createTime:now-10,state:1,gridIdx:grid,
  pirate:{},reward:{asset:[{id:'GOLD',num:100}]}}],
  fixedEvent:{eventId:1,createTime:now-10,state:4,gridIdx:grid,reward:{asset:[{id:'RUBY',num:10}]}}}};
 const fleet=f.responses.MyFleetsRequest.fleets.find(row=>row.buildingId==='1远征船');
 Object.assign(fleet,{state:1,curGridIdx:0,treasureLootUid:0,durability:100,maxDura:100});
 const port=f.responses.OnWaterRequest.building.find(row=>row.buildingId==='1远征船');
 port.fleet.formation.heroPositions=[{heroId:'兰博',pos:{x:1,y:1}}];
 const ledger={keyRecords:()=>({}),snapshot:()=>({counters:{}}),pendingCounters:()=>({})};
 const map=await readWorldOverview(f.client,f.config,f.player,f.settings,ledger,{mapLoader:async()=>f.map});
 const points=map.points.filter(row=>row.layer==='radar');
 assert.deepEqual(points.map(row=>[row.key,row.name]),[['radar-1','击退海盗'],['radar-fixed-1','路易斯的行踪·1']]);
 const target=key=>readWorldTarget(f.client,f.protocol,f.config,f.player,f.settings,ledger,{layer:'radar',key});
 const random=await target('radar-1'), fixed=await target('radar-fixed-1');
 assert.equal(random.radarInfo.name,points[0].name);
 assert.equal(random.radarInfo.rewards[0].name,'金币');
 assert.match(random.actions[0].label,/击退海盗/);
 assert.equal(fixed.radarInfo.name,points[1].name);
 assert.equal(fixed.radarInfo.status,'可领奖');
 assert.equal(fixed.radarInfo.rewardsFromConfig,true);
 assert(fixed.radarInfo.rewards.some(row=>row.id==='波雅碎片' && row.count===3));
 assert(!f.reads.some(row=>/Send|Move|Buy|Upgrade|Claim/.test(row.name)));
});
console.log('地图点位详情专项 '+passed+'/'+passed+' 通过；仅查询协议');
