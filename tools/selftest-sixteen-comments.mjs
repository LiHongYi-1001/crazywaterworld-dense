import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {loadProtocol} from '../src/proto.mjs';import {getConfig} from '../src/config.mjs';
import {guildTechView,readGuildTech,upgradeGuildTech,planGuildTech,serviceGuildTech} from '../src/guild-tech.mjs';
import {resourceFieldRows} from '../src/resource-fields.mjs';
import {createUsageLedger,defaultSettings} from '../src/automation-settings.mjs';
import {EventEmitter} from 'node:events';
import {runLoop} from '../src/loop.mjs';
import {prepareUsageLedgerSQLite,activateUsageLedgerSQLite} from '../src/usage-ledger-migration.mjs';
import {closeSQLiteUsageStorage,sqliteLedgerPath} from '../src/usage-ledger-sqlite.mjs';
import {registerSQLiteWriter} from '../src/sqlite-writers.mjs';
import {automationWireId} from '../src/automation-policy.mjs';
import {loadMapAsset} from '../src/world.mjs';import {mapRegions} from '../src/world-map-geometry.mjs';
import {PAGE as page} from '../src/page.mjs';
const protocol=loadProtocol(),config=getConfig(),folder=fs.mkdtempSync(path.join(os.tmpdir(),'cw-sixteen-'));let count=0,serial=0;
const test=async(name,fn)=>{await fn();count++;console.log('通过：'+name);};
function fixture(){
 const player={playerId:123,guildId:1001,worldId:2002001001,scenarioId:1},state={levels:new Map([[2010101,5]]),points:999999,titlePoints:1234,stage:5,writes:[],reject:false,unknown:false,afterRead:null};
 const client={request:async(name,body={},response=name.replace(/Request$/,'Response'),timeout,guards)=>{
  if(guards?.beforeSend&&!guards.beforeSend())throw Object.assign(Error('发送前取消'),{notSent:true});
  protocol[name].decode(protocol[name].encode(body).finish());let value;
  if(name==='GuildInfoRequest')value={guild:{guildId:automationWireId(player.guildId)}};
  else if(name==='GuildTechInfoRequest')value={tech:[...state.levels].map(([techId,level])=>({techId,level}))};
  else if(name==='SeasonTaskStageRequest')value={stage:state.stage};
  else if(name==='AllItemRequest'){value={items:[{itemId:'公会科技点',num:state.points},{itemId:'联盟职级科技点',num:state.titlePoints}]};await state.afterRead?.();}
  else if(name==='UpgradeGuildTechRequest'){state.writes.push(body);if(state.reject)throw Object.assign(Error('拒绝'),{prompt:{prompt:1},request:name});if(state.unknown)throw Error('网络结果未知');const level=(state.levels.get(body.techId)??0)+1;const cfg=config.tables.GuildTechCfg.data.find(r=>r.techId===body.techId);state[cfg.type.startsWith('职级')?'titlePoints':'points']-=cfg.techPointCost+(level-1)*cfg.techPointCostGrowth;state.levels.set(body.techId,level);value={tech:{techId:body.techId,level}};}
  else throw Error('未允许请求 '+name);
  return protocol[response].decode(protocol[response].encode(value).finish());
 }};
 const file=path.join(folder,++serial+'.json'),ledger=createUsageLedger('fixture',{file});
 return{client,player,state,ledger,file};
}
const options=(f,more={})=>({techId:2010102,expectedLevel:0,maxCost:2000,enabled:()=>true,ledger:f.ledger,...more});
await test('实际赛季配置、缺省零级、科技点与职级科技点分别统计',async()=>{const f=fixture(),v=await readGuildTech(f.client,config,f.player);assert.equal(v.season,2);assert.equal(v.rows.find(r=>r.id===2010102).cost,2000);assert.equal(v.rows.find(r=>r.id===2010102).canUpgrade,true);assert.equal(v.balances[1].value,1234);assert(v.rows.every(r=>config.tables.GuildTechCfg.data.some(c=>c.techId===r.id&&c.season===2)));});
await test('前置等级、阶段上限和科技点不足都阻断升级',async()=>{for(const change of [f=>f.state.levels.clear(),f=>{f.state.stage=1;f.state.levels.set(2010102,10);},f=>f.state.points=1999]){const f=fixture();change(f);await assert.rejects(upgradeGuildTech(f.client,config,f.player,options(f,{expectedLevel:f.state.levels.get(2010102)??0})));assert.equal(f.state.writes.length,0);}});
await test('阶段零采用全部开放上限，最终满级禁止升级',async()=>{const f=fixture();f.state.stage=0;f.state.levels.set(2010102,50);const v=await readGuildTech(f.client,config,f.player);assert.equal(v.rows.find(r=>r.id===2010102).reason,'已满级');});
await test('只升级一级；旧等级的重复点击不能再消费',async()=>{const f=fixture();const r=await upgradeGuildTech(f.client,config,f.player,options(f));assert.equal(r.level,1);await assert.rejects(upgradeGuildTech(f.client,config,f.player,options(f)),/等级已变化/);assert.equal(f.state.writes.length,1);});
await test('费用上限变化、暂停与读取时切换联盟都不发送',async()=>{const a=fixture();await assert.rejects(upgradeGuildTech(a.client,config,a.player,options(a,{maxCost:1999})),/费用/);const b=fixture();await assert.rejects(upgradeGuildTech(b.client,config,b.player,options(b,{enabled:()=>false})),/暂停/);const c=fixture();c.state.afterRead=()=>c.player.guildId=1002;await assert.rejects(upgradeGuildTech(c.client,config,c.player,options(c)),/变化/);assert.equal(a.state.writes.length+b.state.writes.length+c.state.writes.length,0);});
await test('未决跨重启按科技和币种核对，超时保留疑账，迟到的等级回读只结清原单',async()=>{
 const f=fixture(),start=Date.now(),id=2010102,title=2030101,other=2020101;
 f.state.titlePoints=5000;
 f.state.unknown=true;
 await assert.rejects(upgradeGuildTech(f.client,config,f.player,options(f)),/未知/);
 const now=()=>start+240000;
 f.ledger=createUsageLedger('fixture',{file:f.file,now});
 const get=async(reconcile=true)=>readGuildTech(f.client,config,f.player,{ledger:f.ledger,reconcile});
 const [key]=Object.keys(f.ledger.keyRecords());
 let v=await get(false);
 assert.match(v.rows.find(r=>r.id===id).reason,/超时/);
 assert(!f.ledger.keyRecord(key).expired,'只读预览不能结算或回写超时');
 v=await get();
 assert(f.ledger.keyRecord(key).expired);
 assert.equal(v.balances[0].held,2000);
 assert(v.rows.find(r=>r.id===title).canUpgrade);
 f.state.points=3000;
 assert(!(await get()).rows.find(r=>r.id===other).canUpgrade);
 await assert.rejects(upgradeGuildTech(f.client,config,f.player,options(f)),/超时/);
 assert.equal(f.state.writes.length,1);
 f.state.levels.set(id,1);
 v=await get();
 assert.equal(v.pending,false);assert.equal(v.balances[0].held,0);
 assert.equal(f.ledger.confirmedCounters().guildTechPoints,2000);assert(!f.ledger.hasKey(key));
});
await test('自动研究按优先清单每轮一级，两币种保留量独立，达到目标即停',async()=>{
 const f=fixture(),policy={enabled:true,targets:[{id:'2010102',target:1},{id:'2030101',target:1}],keepPoints:4000,keepTitlePoints:1000};
 f.state.points=5900;f.state.titlePoints=3000;
 const settings={guildTech:policy},reports=[],run=()=>serviceGuildTech(f.client,config,{player:f.player,enabled:()=>true,
   ledger:f.ledger,getSettings:()=>settings,report:r=>reports.push(r)});
 const v=await readGuildTech(f.client,config,f.player,{ledger:f.ledger,reconcile:false});
 assert.deepEqual(planGuildTech(v,policy).actions.map(x=>x.techId),[2030101]);assert.equal(f.state.writes.length,0);
 await run();assert.deepEqual(f.state.writes.map(r=>r.techId),[2030101]);
 f.state.points=6000;await run();await run();
 assert.deepEqual(f.state.writes.map(r=>r.techId),[2030101,2010102]);
 assert(reports.at(-1).skipped);assert.equal(f.ledger.confirmedCounters().guildTechTitlePoints,2000);
});
await test('常驻挂机入口按科技目标执行单级，达标后下轮停手',async()=>{
 const f=fixture(),client=Object.assign(new EventEmitter(),f.client,{connected:true}),settings=defaultSettings();
 client.setMaxListeners(40);
 for(const policy of Object.values(settings)) if(Object.hasOwn(policy,'enabled'))policy.enabled=false;
 Object.assign(settings.loop,{tasks:false,dailies:false,world:false,heroes:false});
 Object.assign(settings.guildTech,{enabled:true,targets:[{id:'2010102',target:1}]});
 const events=[];
 await runLoop(client,protocol,{player:f.player,config,usageLedger:f.ledger,isEnabled:()=>false,allowMutate:true,
   getSettings:()=>settings,rounds:2,everyMs:1,sleep:async()=>{},onStep:event=>events.push(event)});
 assert.deepEqual(f.state.writes.map(row=>row.techId),[2010102]);
 assert(events.some(e=>e.taskKey==='guildTech.enabled'&&e.status==='confirmed'));
});
await test('科技挂机日志只把精确余额差额显示为实扣',async()=>{
 for(const balanceAvailable of [true,false]){
  const f=fixture(), events=[];
  const settings={guildTech:{enabled:true,targets:[{id:'2010102',target:1}],keepPoints:0,keepTitlePoints:0}};
  f.state.afterRead=()=>{if(!balanceAvailable&&f.state.writes.length)throw Error('模拟余额暂未同步');};
  await serviceGuildTech(f.client,config,{player:f.player,ledger:f.ledger,getSettings:()=>settings,enabled:()=>true,report:e=>events.push(e)});
  assert.equal(events[0]?.status,'confirmed');
  assert.equal(events[0]?.note,balanceAvailable?'实扣 2000 科技点':'报价 2000 科技点 · 实扣未核实');
 }
});
await test('SQLite 重开后旧版科技未决仍占原币，超时保留同级防重并接受迟到回读',async()=>{
 const f=fixture(),key='manual-tech:123:1001:2002001001:2010102:0';
 let now=Date.now(),open=()=>createUsageLedger('fixture',{file:f.file,now:()=>now});
 const ledger=open();
 ledger.reserve({},{},{},{uniqueKey:key,details:{kind:'manualGuildTech',identity:'123:1001:2002001001',
   techId:2010102,beforeLevel:0,cost:2000,itemId:'公会科技点'}});
 prepareUsageLedgerSQLite(f.file);activateUsageLedgerSQLite(f.file);
 let close=registerSQLiteWriter(sqliteLedgerPath(f.file),'usage');
 try{
  f.ledger=open();now+=181000;f.state.titlePoints=4000;
  const readonly=await readGuildTech(f.client,config,f.player,{ledger:f.ledger,reconcile:false});
  assert.equal(readonly.balances[0].held,2000);assert(!f.ledger.keyRecord(key).expired);
  await readGuildTech(f.client,config,f.player,{ledger:f.ledger});
  assert(f.ledger.keyRecord(key).expired);
  await close();closeSQLiteUsageStorage(f.file);close=registerSQLiteWriter(sqliteLedgerPath(f.file),'usage');f.ledger=open();
  await assert.rejects(upgradeGuildTech(f.client,config,f.player,options(f)),/超时/);
  await upgradeGuildTech(f.client,config,f.player,options(f,{techId:2030101}));
  assert.deepEqual(f.state.writes.map(r=>r.techId),[2030101]);
  f.state.levels.set(2010102,1);
  const final=await readGuildTech(f.client,config,f.player,{ledger:f.ledger});
  assert.equal(final.pending,false);assert.equal(final.balances[0].held,0);
  const records=f.ledger.consumptionEvents({scope:'activity'}).filter(r=>r.uniqueKey===key);
  assert.equal(records.filter(r=>r.phase==='confirmed').length,1);
  assert.equal(records.find(r=>r.phase==='confirmed').business.evidence,'科技等级回读');
  assert.equal(records.find(r=>r.phase==='confirmed').business.actualCost,null);
  const title=f.ledger.consumptionEvents({scope:'activity'}).find(r=>r.business.techId===2030101&&r.phase==='confirmed');
  assert.deepEqual(title.business.actualCost,{id:'联盟职级科技点',count:2000});
 }finally{await close();closeSQLiteUsageStorage(f.file);}
});
await test('明确拒绝释放记录，并发调用只发一个请求',async()=>{const f=fixture();f.state.reject=true;await assert.rejects(upgradeGuildTech(f.client,config,f.player,options(f)));assert.equal(Object.keys(f.ledger.keyRecords()).length,0);f.state.reject=false;const values=await Promise.allSettled([upgradeGuildTech(f.client,config,f.player,options(f)),upgradeGuildTech(f.client,config,f.player,options(f))]);assert.equal(values.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.state.writes.length,2);});
await test('协议缺失或异常等级不能伪造可升级状态',()=>{assert.throws(()=>guildTechView(config,{season:2,stage:5,tech:[{techId:2010101,level:-1}],items:[]}));assert.throws(()=>guildTechView(config,{season:2,stage:undefined,tech:[],items:[]}));});
await test('真实资源田样本按城市与联盟等级显示建筑、基础产出，缺数据标未知',()=>{const f=fixture(),info={fields:[{gridIdx:49952,cityId:39,type:3},{gridIdx:5764,cityId:1,type:1}]},r=resourceFieldRows(config,f.player,info,[{id:1001,level:8}]);assert.equal(r[0].level,6);assert.match(r[0].product,/小时/);assert.equal(r[1].level,8);assert.notEqual(r[0].name,'资源田');assert.equal(resourceFieldRows(config,f.player,info,null)[1].level,null);});
await test('真实地图共享边界完全重合，长边水平垂直且保留城市数量',async()=>{const map=await loadMapAsset(1),regions=mapRegions(map),segments=new Map();assert.equal(regions.length,Object.keys(map.cityInfo).length);let long=0;for(const r of regions){const points=[...r.path.matchAll(/[ML]([\d.]+),([\d.]+)/g)].map(m=>[+m[1],+m[2]]);for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i];if(Math.hypot(b[0]-a[0],b[1]-a[1])>5){assert(a[0]===b[0]||a[1]===b[1]);long++;}const key=[a.join(','),b.join(',')].sort().join('|');segments.set(key,(segments.get(key)||0)+1);}}assert(long>300);assert([...segments.values()].filter(n=>n===2).length>100);});
await test('手动子菜单顺序、周订单入口和页面脚本正确', () => {
  for (const id of ['loop-view', 'page-heading', 'tab-activities', 'source-query']) assert(!page.includes('id="' + id + '"'));
  for (const id of ['guild-aid-view', 'account-details', 'tab-guild', 'tab-manual', 'tab-stages', 'tab-activity-hub', 'tab-snap', 'tab-snowball']) {
    assert(page.includes('id="' + id + '"'));
  }
  assert(!/data-tab="(?:manual|stages)"/.test(page));
  const manual = page.match(/<nav id="resource-tabs"[^>]*>[\s\S]*?<\/nav>/)[0];
  assert.deepEqual([...manual.matchAll(/data-resource-tab="([^"]+)"/g)].slice(0, 4).map(match => match[1]),
    ['stages', 'activity-hub', 'manual', 'dailies']);
  assert(!manual.includes('data-resource-tab="activities"'));
  assert.match(page, /<section id="tab-dailies"[^>]*>(?:(?!<\/section>)[\s\S])*?id="world-orders"(?:(?!<\/section>)[\s\S])*?不差钱商人(?:(?!<\/section>)[\s\S])*?id="activities-order"/);
  assert.match(page, /aria-expanded="false"[^>]*>展开/);
  for (const script of page.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(script[1]);
});
console.log('十六条批注专项 '+count+'/'+count+' 通过');
