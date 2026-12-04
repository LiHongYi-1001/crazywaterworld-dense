import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { automationWireId, exactAutomationId } from '../src/automation-policy.mjs';
import { createUsageLedger, defaultSettings, importAutomationSettings } from '../src/automation-settings.mjs';
import { getConfig } from '../src/config.mjs';
import { loadProtocol } from '../src/proto.mjs';
import { planSeasonRewards, runSeasonRewards } from '../src/season-rewards.mjs';
import { activateUsageLedgerSQLite, prepareUsageLedgerSQLite } from '../src/usage-ledger-migration.mjs';
import { closeSQLiteUsageStorage } from '../src/usage-ledger-sqlite.mjs';

const directory = fs.mkdtempSync(path.join(os.tmpdir(),'cw-season-rewards-test-'));
const config = getConfig(), protocol = loadProtocol();
const [key1,key2,key3,key4] = config.tables.SeasonChestKeyLibCfg.data.map(row=>row.key);
const gears = '赛季工厂_齿轮';
const actor = '9007199254741993', ally = '9007199254741995';
const now = Date.parse('2026-12-04T14:00:00+08:00')/1000;
const definitions = config.tables['1_SeasonTaskCfg'].data.filter(row=>row.season===3);
const reportReward = {reward:{asset:[{id:key1,num:1}]}};
let count = 0;
async function test(name,work) { await work(); count++; console.log('通过：'+name); }

function fixture({sqlite=false} = {}) {
  const player = {playerId:actor,worldId:'3001001',guildId:'1007',scenarioId:1,level:50,worldOpenTime:now-86400*4};
  const settings = defaultSettings();
  settings.schedule.seasonChest = true;
  Object.assign(settings.seasonRewards,{claimGoals:false,openChests:false,exchangeKeys:false});
  const file = path.join(directory,'ledger-'+count+'.json');
  if (sqlite) {
    fs.writeFileSync(file,JSON.stringify({version:1,accounts:{}}));
    prepareUsageLedgerSQLite(file);
    activateUsageLedgerSQLite(file);
  }
  let ledger = createUsageLedger('season-fixture',{file});
  const state = {writes:[],reports:[],stock:{},stage:1,cost:[key1,key1,key2],offers:[],got:[],lost:null,hook:null};
  const saved = (id,delta) => { state.stock[id]=(state.stock[id]??0)+delta; assert(state.stock[id]>=0); };
  const atom = (name,body,options) => {
    if (!options?.beforeSend?.()) throw Object.assign(Error('测试阻止过期发送'),{notSent:true});
    assert(protocol[name],name);
    const wire = protocol[name].decode(protocol[name].encode(body).finish());
    state.writes.push({name,body:wire});
    return wire;
  };
  const drop = name => { if (state.lost===name) { state.lost=null; throw Error('模拟已经执行后丢回包'); } };
  const client = {connected:true,connectionEpoch:1,serverClockOffsetMs:now*1000-Date.now(),
    async request(name,body,_response,_timeout,options) {
      state.hook?.(name);
      if (name==='AllItemRequest') return {items:Object.entries(state.stock).map(([itemId,num])=>({itemId,num}))};
      if (name==='SeasonTaskRequest') return {stage:1,got:structuredClone(state.got),task:definitions.slice(0,2)
        .map(row=>({stage:row.stage,teamProgress:row.teamTarget,personProgress:row.personTarget}))};
      if (name==='SeasonChestInfoRequest') return {flow:{stage:state.stage,costItemId:[...state.cost]}};
      if (name==='SeasonChestListRequest') return {chests:state.offers.map(row=>({...row,askPid:automationWireId(row.askPid)}))};
      if (name==='GotSeasonTaskRequest') {
        atom(name,body,options);
        state.got=[{stage:1,gotTeam:true,gotPerson:true}];
        drop(name);
        return {...reportReward,got:structuredClone(state.got)};
      }
      if (name==='SeasonChestOpenRequest') {
        atom(name,body,options);
        for (const id of state.cost) saved(id,-1);
        state.stage++;
        drop(name);
        return reportReward;
      }
      throw Error('未知夹具读取 '+name);
    },
    async sendWatch(name,body,options) {
      const wire = atom(name,body,options);
      if (name==='SeasonChestAskRequest') {
        assert(!state.offers.some(row=>row.askPid===actor));
        saved(wire.exItemId,-1);
        state.offers.push({askPid:actor,askItemId:wire.askItemId,exItemId:wire.exItemId,exNick:''});
      } else if (name==='SeasonChestExchangeRequest') {
        const id=exactAutomationId(wire.askPid);
        const row=state.offers.find(row=>row.askPid===id && !row.exNick);
        assert(row,'必须使用精确盟友编号');
        saved(row.exItemId,1);
        saved(row.askItemId,-1);
        state.offers=state.offers.filter(entry=>entry.askPid!==id);
      } else if (name==='SeasonChestGotExchangeRequest') {
        const row=state.offers.find(row=>row.askPid===actor && row.exNick);
        assert(row);
        saved(row.askItemId,1);
        state.offers=state.offers.filter(entry=>entry!==row);
      } else if (name==='SeasonFactoryComposeRequest') {
        const row=config.tables.SeasonFactoryCfg.data.find(row=>row.itemId===wire.itemId);
        saved(row.cost[0],-row.cost[1]*wire.num);
        saved(row.material[0],-row.material[1]*wire.num);
        saved(wire.itemId,wire.num);
      } else throw Error('未知夹具写入 '+name);
      drop(name);
    },
  };
  const ctx = () => ({player,ledger,key:'seasonChest',label:'赛季奖励',enabled:()=>settings.schedule.seasonChest,
    getSettings:()=>settings,report:entry=>state.reports.push(entry)});
  return {player,settings,state,client,file,ctx,ledger:()=>ledger,
    reopen() { if (sqlite) closeSQLiteUsageStorage(file); ledger=createUsageLedger('season-fixture',{file}); },
    run:()=>runSeasonRewards(client,config,ctx()),preview:()=>planSeasonRewards(client,config,player,settings,ledger),
  };
}

await test('旧配置兼容总开关，新交换和兑换默认关闭，赛季商店保留原有扫货规则',()=>{
  const old=defaultSettings();
  delete old.seasonRewards;
  delete old.shopSweep.season;
  old.schedule.seasonChest=true;
  old.shopSweep.arena.budgets.RUBY=125;
  const value=importAutomationSettings({format:'crazywaterword-automation',version:1,settings:old});
  assert(value.schedule.seasonChest && value.seasonRewards.claimGoals && value.seasonRewards.openChests);
  assert(!value.seasonRewards.exchangeKeys && !value.seasonRewards.composeEquipment && !value.shopSweep.season.enabled);
  assert.equal(value.shopSweep.arena.budgets.RUBY,125);
});

await test('目标只领已开放且达标的个人与团队项目，回包丢失重开 SQLite 后只补确认',async()=>{
  const f=fixture({sqlite:true});
  try {
    f.settings.seasonRewards.claimGoals=true;
    f.state.got=[{stage:1,gotTeam:true}];
    const preview=await f.preview();
    assert.match(preview.actions[0].label,/1 项/);
    assert.deepEqual(f.state.writes,[]);
    assert.deepEqual(f.ledger().keyRecords(),{});
    f.state.lost='GotSeasonTaskRequest';
    await f.run();
    assert.equal(f.state.writes.length,1);
    assert(Object.values(f.ledger().keyRecords()).some(row=>!row.confirmed));
    f.reopen();
    await f.run();
    await f.run();
    assert.equal(f.state.writes.length,1);
    assert(Object.values(f.ledger().keyRecords()).every(row=>row.confirmed));
  } finally { closeSQLiteUsageStorage(f.file); }
});

await test('开箱按服务器三项计数，同一种需两把，丢包确认原阶段与实扣后停一轮',async()=>{
  const f=fixture();
  f.settings.seasonRewards.openChests=true;
  f.state.stock={[key1]:1,[key2]:2};
  assert.deepEqual((await f.preview()).actions,[]);
  await f.run();
  assert.deepEqual(f.state.writes,[]);
  f.state.stock[key1]=6;
  f.state.lost='SeasonChestOpenRequest';
  await f.run();
  assert.equal(f.state.stock[key1],4);
  assert.equal(f.state.stock[key2],1);
  assert.equal(f.state.writes.length,1);
  f.reopen();
  await f.run();
  assert.equal(f.state.writes.length,1);
  assert(Object.values(f.ledger().keyRecords()).every(row=>row.confirmed));
});

await test('响应盟友优先补本箱短缺，保护保留量和本箱钥匙，保留准确的64位盟友编号',async()=>{
  const f=fixture();
  Object.assign(f.settings.seasonRewards,{exchangeKeys:true,keepKeys:2});
  f.state.stock={[key1]:1,[key2]:1,[key3]:2};
  f.state.offers=[{askPid:ally,askItemId:key3,exItemId:key1,exNick:''}];
  await f.run();
  assert.deepEqual(f.state.writes,[]);
  f.state.stock[key3]=3;
  await f.run();
  assert.equal(exactAutomationId(f.state.writes[0].body.askPid),ally);
  assert.deepEqual([f.state.stock[key1],f.state.stock[key3]],[2,2]);
  await f.run();
  assert.deepEqual(f.state.writes.map(row=>row.name),['SeasonChestExchangeRequest']);
});

await test('找不到可换盟友时只发起一笔，盟友响应后自动领取且能开箱',async()=>{
  const f=fixture();
  Object.assign(f.settings.seasonRewards,{exchangeKeys:true,openChests:true,keepKeys:2});
  f.state.stock={[key1]:1,[key2]:1,[key4]:3};
  await f.run();
  await f.run();
  assert.deepEqual(f.state.writes.map(row=>row.name),['SeasonChestAskRequest']);
  assert.equal(f.state.writes[0].body.exItemId,key4);
  assert.equal(f.state.writes[0].body.askItemId,key1);
  f.state.offers[0].exNick='已响应的盟友';
  await f.run();
  assert.deepEqual(f.state.writes.map(row=>row.name),['SeasonChestAskRequest','SeasonChestGotExchangeRequest','SeasonChestOpenRequest']);
  assert.equal(f.state.stock[key4],2);
});

await test('两种兑换共享齿轮保留量，传说洗刷皂不足时减少份数',async()=>{
  const f=fixture();
  Object.assign(f.settings.seasonRewards,{composeEquipment:true,composePet:true,keepGears:5});
  f.state.stock={[gears]:12,'装备洗炼石':20,'宠物洗炼石':100};
  const plan=await f.preview();
  assert.equal(plan.actions.length,2);
  assert.deepEqual(f.state.writes,[]);
  await f.run();
  assert.equal(f.state.stock[gears],5);
  assert.equal(f.state.stock['红装备洗炼石'],2);
  assert.equal(f.state.stock['红宠物洗炼石'],5);
  assert.deepEqual(f.state.writes.map(row=>row.body.num),[2,5]);
});

await test('兑换丢包后核对两种材料与产出，挂起时不把齿轮花给另一件',async()=>{
  const f=fixture();
  Object.assign(f.settings.seasonRewards,{composeEquipment:true,composePet:true,keepGears:1});
  f.state.stock={[gears]:5,'装备洗炼石':100,'宠物洗炼石':100};
  f.state.lost='SeasonFactoryComposeRequest';
  await f.run();
  assert.equal(f.state.writes.length,1);
  f.reopen();
  await f.run();
  assert.equal(f.state.writes.length,1);
  assert(Object.values(f.ledger().keyRecords()).every(row=>row.confirmed));
});

await test('确认前设置改变或关闭总开关时没有游戏写操作',async()=>{
  const f=fixture();
  f.settings.seasonRewards.exchangeKeys=true;
  f.state.stock={[key1]:1,[key2]:1,[key3]:3};
  let reads=0;
  f.state.hook=name=>{if (name==='SeasonChestListRequest' && ++reads===2) f.settings.seasonRewards.keepKeys=3;};
  await f.run();
  assert.deepEqual(f.state.writes,[]);
  assert.deepEqual(f.ledger().keyRecords(),{});
  f.settings.schedule.seasonChest=false;
  await f.run();
  assert.deepEqual(f.state.writes,[]);
});

console.log('赛季奖励专项 '+count+'/'+count+' 通过');
