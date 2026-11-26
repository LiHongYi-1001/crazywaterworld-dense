import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import{loadProtocol}from '../src/proto.mjs';import{defaultSettings,createUsageLedger,validateSettings}from '../src/automation-settings.mjs';import{readGuildRecruit,serviceGuildRecruit,serviceGuildFort,guildRecruitLimit}from '../src/guild-contributions.mjs';import{automationWireId}from '../src/automation-policy.mjs';
const p=loadProtocol(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-guild-contribute-'));let total=0;async function test(name,fn){await fn();console.log('通过：'+name);total++;}
function setup(){const player={playerId:'9007199254740993',guildId:'9007199254741001',worldId:'2002001001',scenarioId:1,level:50},settings=defaultSettings();Object.assign(settings.guildRecruit,{enabled:true,cityRefs:['1:10'],dailyLimit:2});Object.assign(settings.guildFort,{enabled:true,cityRefs:['1:10'],materials:['木材'],perRoundLimit:2,dailyLimit:4});const config={tables:{ModuleOpenCfg:{data:[{moduleId:'联盟',playerLevel:16}]},GuildOrderNumCfg:{data:[{season:2,playerLevel:1,maxNum:10},{season:2,playerLevel:25,maxNum:-1}]},WorldFortCfg:{data:[{fortId:'测试工事',donateCost:[['木材',3]]}]}}};let stock=10,recruitUsed=0,donateUsed=0,progress=0,owner=1,writes=[],reports=[],mode='',hook=null;const now=Math.floor(Date.now()/1000);
const client={connected:true,request:async(name,body={},response=name.replace(/Request$/,'Response'),timeout,opts)=>{if(name==='GuildInfoRequest')return{guild:{guildId:automationWireId(player.guildId)}};if(name==='GuildCityInfoRequest')return{cities:[{cityId:10,recommended:false,defenceNum:10}]};if(name==='WorldInfoRequest')return{cities:[{id:10,guildIdx:owner}]};if(name==='GuildOrderRequest')return{order:{requirements:[{id:'木材',num:2}],nextRefreshTime:now+300}};if(name==='CounterInfoRequest')return{counters:[{type:'DAILY_FINISH_GUILD_ORDER',num:recruitUsed}]};if(name==='AllItemRequest')return{items:[{itemId:'木材',num:stock}]};if(name==='CityFortInfoRequest')return{fort:{cityId:10,type:'测试工事',state:0,process:[{itemId:'木材',num:progress}]},dailyDonateNum:donateUsed};p[name].decode(p[name].encode(body).finish());hook?.();assert.equal(opts.beforeSend(),true);writes.push({name,body});if(mode==='unknown')throw new Error('未知');if(mode==='reject')throw Object.assign(new Error('拒绝'),{prompt:{prompt:1},request:name});if(name==='FinishGuildOrderRequest'){recruitUsed++;stock-=2;return{reward:{asset:[{id:'功勋',num:10}]}};}if(name==='DonateFortRequest'){progress+=body.item.num;donateUsed+=body.item.num;stock-=body.item.num;return{process:[{itemId:'木材',num:progress}],reward:{asset:[{id:'功勋',num:10}]}};}throw new Error('未声明请求 '+name);}};
const ledger=createUsageLedger('qa',{file:path.join(dir,Math.random()+'.json')}),ctx={player,getSettings:()=>settings,ledger,enabled:()=>true,report:r=>reports.push(r)};return{settings,config,player,client,ledger,writes,reports,mode:v=>mode=v,hook:v=>hook=v,owner:v=>owner=v,stock:v=>stock=v,used:v=>recruitUsed=v,recruit:()=>serviceGuildRecruit(client,config,ctx),fort:()=>serviceGuildFort(client,config,ctx)};}

function useCities(f, cities, foreign = []) {
 const request = f.client.request;
 f.client.request = async (name, ...args) => {
  if (name === 'GuildCityInfoRequest') return {cities};
  if (name === 'WorldInfoRequest') return {cities:cities.map(({cityId}) => ({id:cityId,guildIdx:foreign.includes(cityId) ? 2 : 1}))};
  return request(name, ...args);
 };
}

await test('空选只采用游戏推荐的本盟城市，最多三座', async () => {
 const f = setup();
 f.settings.guildRecruit.cityRefs = [];
 assert.deepEqual(validateSettings(f.settings).guildRecruit.cityRefs, []);
 const cities = [
  {cityId:30,recommended:false,defenceNum:1},
  ...[10,20,40,50,60].map(cityId=>({cityId,recommended:true,defenceNum:cityId})),
 ];
 useCities(f,cities,[40]);
 const plan = () => readGuildRecruit(f.client,f.config,f.player,f.settings.guildRecruit);
 assert.deepEqual((await plan()).cities.map(city=>city.cityId),[10,20,50]);
 assert.equal((await plan()).actions[0].cityId,10);
 assert.equal(f.writes.length,0);
 for (const city of cities) city.recommended = false;
 assert.deepEqual((await plan()).actions,[]);
 assert.match((await plan()).notes.join(' '),/暂无可用的本盟推荐城市/);
});

await test('循环遵循勾选顺序，当日完成次数推进且预览不推进', async () => {
 const f = setup();
 delete f.settings.guildRecruit.selectionMode;
 assert.equal(validateSettings(f.settings).guildRecruit.selectionMode,'cycle');
 Object.assign(f.settings.guildRecruit,{cityRefs:['1:20','1:10','1:30'],dailyLimit:4});
 useCities(f,[10,20,30].map(cityId=>({cityId,recommended:false,defenceNum:cityId})));
 const plan = () => readGuildRecruit(f.client,f.config,f.player,f.settings.guildRecruit);
 assert.equal((await plan()).actions[0].cityId,20);
 assert.equal((await plan()).actions[0].cityId,20);
 for (let i=0;i<4;i++) await f.recruit();
 assert.deepEqual(f.writes.map(row=>row.body.cityId),[20,10,30,20]);
});

await test('最低按实时驻军数选择，同数按候选顺序，缺数据时等待', async () => {
 const f = setup();
 Object.assign(f.settings.guildRecruit,{cityRefs:['1:20','1:10'],selectionMode:'lowest'});
 const cities=[{cityId:10,recommended:true,defenceNum:0},{cityId:20,recommended:false,defenceNum:5}];
 useCities(f,cities);
 const plan=()=>readGuildRecruit(f.client,f.config,f.player,f.settings.guildRecruit);
 assert.equal((await plan()).actions[0].cityId,10);
 cities[1].defenceNum=0;
 assert.equal((await plan()).actions[0].cityId,20);
 delete cities[1].defenceNum;
 assert.deepEqual((await plan()).actions,[]);
 assert.match((await plan()).notes.join(' '),/驻军数未完整返回/);
 f.settings.guildRecruit.cityRefs=['2:10'];
 assert.deepEqual((await plan()).actions,[], '有显式城市但不在本场景时，不改用推荐城市');
});

await test('工事城市留空时不借用募兵推荐名单', async () => {
 const f=setup();
 f.settings.guildFort.cityRefs=[];
 assert.throws(()=>validateSettings(f.settings), error=>!!error.fields?.['guildFort.cityRefs']);
 useCities(f,[{cityId:10,recommended:true,defenceNum:5}]);
 await f.fort();
 assert.deepEqual(f.writes,[]);
});
await test('募兵按实际赛季等级上限、已有次数和设置上限取小值',async()=>{const f=setup();assert.equal(guildRecruitLimit(f.config,f.player),-1);f.used(1);await f.recruit();await f.recruit();assert.equal(f.writes.length,1);assert.equal(f.ledger.snapshot().counters.guildRecruitOrders,2);});
await test('募兵只回退到适用的赛季，异常或重复档位在读取订单前拦截', async () => {
 const fixture = setup();
 const rows = fixture.config.tables.GuildOrderNumCfg.data;
 rows.push({ season:4, playerLevel:1, maxNum:99 });
 fixture.player.worldId = '2003001001';
 assert.equal(guildRecruitLimit(fixture.config, fixture.player), -1);
 for (const invalid of [{ season:2, playerLevel:'55级', maxNum:2 }, { season:2, playerLevel:25, maxNum:3 }]) {
  rows.push(invalid);
  assert.equal(guildRecruitLimit(fixture.config, fixture.player), null);
  fixture.client.request = () => assert.fail('异常额度不得继续读取订单');
  await assert.rejects(fixture.recruit(), /联盟募兵次数配置缺失或异常/);
  rows.pop();
 }
});
await test('募兵库存保留、禁料、错场景、非本盟城市都不交料',async()=>{for(const kind of ['keep','block','scene','guild']){const f=setup();if(kind==='keep')f.settings.guildRecruit.keepStock=10;if(kind==='block')f.settings.guildRecruit.blockedMaterials=['木材'];if(kind==='scene')f.settings.guildRecruit.cityRefs=['2:10'];if(kind==='guild')f.owner(2);await f.recruit();assert.equal(f.writes.length,0);}});
await test('募兵未知请求保留次数，不切目标重发',async()=>{const f=setup();f.mode('unknown');await f.recruit();f.mode('');await f.recruit();assert.equal(f.writes.length,1);assert.equal(f.ledger.snapshot().counters.guildRecruitOrders,1);});
await test('工事只补实际缺口，每轮和每日上限均生效',async()=>{const f=setup();await f.fort();await f.fort();await f.fort();assert.deepEqual(f.writes.map(r=>r.body.item.num),[2,1]);assert(f.writes.every(r=>r.body.selectPackNum===0));assert.equal(f.ledger.snapshot().counters.guildFortMaterials,3);});
await test('工事白名单空、库存保留或日限0不捐赠',async()=>{for(const kind of ['list','stock','limit']){const f=setup();if(kind==='list')f.settings.guildFort.materials=[];if(kind==='stock')f.settings.guildFort.keepStock=10;if(kind==='limit')f.settings.guildFort.dailyLimit=0;await f.fort();assert.equal(f.writes.length,0);}});
await test('工事未知跨轮阻止再次捐赠',async()=>{const f=setup();f.mode('unknown');await f.fort();f.mode('');await f.fort();assert.equal(f.writes.length,1);assert.equal(f.ledger.snapshot().counters.guildFortMaterials,2);});
await test('读取门后关闭两类任务均不发，明确拒绝释放预留',async()=>{for(const name of ['guildRecruit','guildFort']){const f=setup();f.hook(()=>f.settings[name]={...f.settings[name]});await(name==='guildRecruit'?f.recruit():f.fort());assert.equal(f.writes.length,0);assert.equal(f.ledger.snapshot().counters[name==='guildRecruit'?'guildRecruitOrders':'guildFortMaterials'],0);const g=setup();g.mode('reject');await(name==='guildRecruit'?g.recruit():g.fort());assert.equal(g.ledger.snapshot().counters[name==='guildRecruit'?'guildRecruitOrders':'guildFortMaterials'],0);}});
console.log(total+'组联盟募兵/工事专项通过');
