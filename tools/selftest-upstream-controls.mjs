import assert from 'node:assert/strict';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {defaultSettings,validateSettings,importAutomationSettings,SETTINGS_FORMAT,createUsageLedger} from '../src/automation-settings.mjs';
import {ACTIVITY_AUTOMATION,ACTIVITY_CATEGORIES,activityTaskEnabled,weeklyActivityEnabled} from '../src/activity-automation.mjs';
import { activityIdleModules, automationControlView, idleAutomationControls, setAutomationControl } from '../src/automation-controls.mjs';
import {nativePreferenceEnabled, worldActionAllowed} from '../src/automation-policy.mjs';
import {consoleMenu} from '../src/menu-navigation.mjs';
import {readWelfareExtras} from '../src/welfare-extras.mjs';
import {createInventoryReservations} from '../src/inventory-reservations.mjs';
import {planWorld} from '../src/world.mjs';
import {serviceAppointments} from '../src/appointments.mjs';
import {DEFAULT_APPOINTMENT_PRIORITIES} from '../src/appointment-priorities.mjs';

const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cw-upstream-controls-'));
process.env.CW_DATA_DIR=directory;
let passed=0,app;
const test=async(name,run)=>{await run();passed++;console.log('通过：'+name);};
function factoryFixture(){
  const settings=defaultSettings();
  Object.assign(settings.factory,{keepStock:0,cooperateNative:true,demandPriority:['merchant','heroRaid','cargo']});
  const config={materialName:id=>id,tables:{BuildingCfg:{data:[{buildingType:'材料厂'}]},BuildingProduceCfg:{data:[
    {itemId:'商品',buildType:'材料厂',unlockLevel:1,produceTime:1800,costItem:[['原料',1]]},
  ]},FarmlandPlantCfg:{data:[]}}};
  const building={buildingId:'1材料厂',type:'材料厂',level:1,factory:{autoProductId:'',factoryQ:[],finishedProducts:[]}};
  const stock=new Map([['原料',10],['商品',0]]);
  const survey={now:100,serverNow:100,stock,have:id=>stock.get(id)??0,stockKnown:true,productionInputsKnown:true,
    player:{level:30},buildings:[building],factories:[building],orders:[],notes:[],weekOrder:new Map([['商品',1]]),cargoOrder:new Map(),
    orderOfTheDay:{orderNum:0,rewardedNum:0},stockCap:50,factorySlots:6,population:1,futurePopulation:1,maxPopulation:10,
    autoProduceForever:true,cropIds:new Set(),floaters:[],fleets:[]};
  return {settings,config,survey,stock,plan:()=>planWorld(survey,{config,settings,enabled:kind=>kind==='startProduce'})};
}
function appointFixture(){
  let settings=defaultSettings();settings.appointments.enabled=true;
  const player={worldId:'1',playerId:'2',level:50};
  const positions=DEFAULT_APPOINTMENT_PRIORITIES.flatMap((effectId,i)=>[1,2,3].map(n=>({effectId,posId:i*3+n,playerLevel:1})));
  const config={tables:{AppointPosCfg:{data:positions}}};
  let state={priorPosIds:[],heroes:[{heroId:'甲',posId:1}]},heroLevel=1,fail='',after=false,reads=0;
  const writes=[],reports=[];
  const ledger=createUsageLedger('test',{file:path.join(directory,'appoint-'+Math.random()+'.json')});
  const client={connected:true,request:async(name,body,response,timeout,options)=>{
    if(name==='AppointInfoRequest'){
      reads++;
      if(after&&fail==='readback'){after=false;throw Error('回读超时');}
      return structuredClone(state);
    }
    if(name==='AllHeroRequest')return {heroes:[{heroId:'甲',level:heroLevel},{heroId:'乙',level:3}]};
    assert.equal(name,'AutoAppointRequest');
    if(fail==='closed')settings={...settings,appointments:{...settings.appointments,enabled:false}};
    if(!options.beforeSend())throw Object.assign(Error('已关闭'),{notSent:true});
    writes.push(structuredClone(body));
    if(fail==='rejected')throw Object.assign(Error('委任已被服务端拒绝'),{prompt:true,request:name});
    if(fail==='unknown')throw Error('发送结果未知');
    state={...state,heroes:[{heroId:'乙',posId:body.posId[0]},{heroId:'甲',posId:body.posId[1]}]};after=true;
    return structuredClone(state);
  }};
  return {ledger,writes,reports,player,config,client,get settings(){return settings;},setFail:value=>fail=value,
    grow:()=>heroLevel++,reads:()=>reads,run:()=>serviceAppointments(client,config,{player,getSettings:()=>settings,ledger,enabled:()=>true,report:entry=>reports.push(entry)})};
}
try {
  await test('旧配置导入只补新增默认值，海商王自定义策略不充当总开关',()=>{
    const old=validateSettings(defaultSettings());delete old.activityAutomation;delete old.appointments;old.merchant.enabled=false;
    const next=importAutomationSettings({format:SETTINGS_FORMAT,version:1,settings:old});
    assert.equal(next.appointments.enabled,false);assert.equal(next.activityAutomation.merchant,true);
    assert.equal(activityTaskEnabled(next,'merchantTrade'),true);
    const original={...next};delete original.activityAutomation;delete original.appointments;assert.deepEqual(original,old);
  });
  await test('每项总开关关闭只阻断所属任务，重新打开保留原细项',()=>{
    for(const row of ACTIVITY_AUTOMATION){
      const key = 'activityAutomation.' + row.key;
      const matches = idleAutomationControls.filter(item => item.key === key);
      assert.equal(matches.length, 1, key);
      assert.equal(matches[0].idleGroup, row.category === 'daily-actions' ? '日常' : '活动');
      assert.equal(matches[0].group, ACTIVITY_CATEGORIES.find(category => category.id === row.category).title);
      assert.equal(consoleMenu.daily.find(family => family.id === row.category).groups.includes(matches[0].configTarget), true);
      const before = defaultSettings();
      const settings = setAutomationControl(before, key, false);
      for(const task of row.tasks)assert.equal(activityTaskEnabled(settings,task),false,task);
      assert.deepEqual(setAutomationControl(settings, key, true), before);
    }
    const settings=defaultSettings();settings.activityAutomation.weekLottery=false;
    assert.equal(weeklyActivityEnabled(settings,4),false);assert.equal(weeklyActivityEnabled(settings,6),true);
    assert.equal(activityTaskEnabled(settings,'weekSupplyFree'),true);
  });
  await test('关闭活动总开关后跳过签到领奖及常驻扫荡，保留已有细项', async () => {
    const settings = defaultSettings();
    Object.assign(settings.welfareExtras, {enabled:true,dailyLimit:8,snapPass:true,catcherPass:true,skinActivity:true,skinPaidDaily:true,churnTasks:true,churnFreePacks:true,wheel:true,chipMilestones:true});
    for (const key of ['snap','catcher','skin','churn','weekLottery','weekChip','trials','league']) settings.activityAutomation[key] = false;
    const client = {request: () => assert.fail('已关闭的活动仍查询领奖或转盘')};
    const plan = await readWelfareExtras(client, {}, {}, settings);
    assert.deepEqual(plan, {actions:[], notes:[]});
    assert.equal(settings.welfareExtras.churnFreePacks, true);
    assert.equal(nativePreferenceEnabled(settings,'trialSweep'), false);
    assert.equal(nativePreferenceEnabled(settings,'leagueCollect'), false);
  });
  await test('活动目录与挂机说明对应同一个活动限制，保留各自的开关值', () => {
    const settings = defaultSettings();
    assert.equal(activityIdleModules(settings).snap.enabled, false);
    settings.snap.enabled = true;
    settings.activityAutomation.snap = false;
    const control = automationControlView(settings).find(row => row.key === 'snap.enabled');
    assert.equal(control.enabled, true);
    assert.equal(control.activityBlocker, '水世界牌总开关');
    assert.deepEqual(control.blockedBy, ['水世界牌总开关']);
    assert.equal(activityIdleModules(settings).snap.enabled, true);
    assert.equal(activityTaskEnabled(settings, 'snap.enabled'), false);
    settings.activityAutomation.snap = true;
    assert.equal(automationControlView(settings).find(row => row.key === 'snap.enabled').activityBlocker, null);
  });
  await test('关闭周订单释放未消费预留，并停止其备料；贸易需求保持独立',()=>{
    const f=factoryFixture();f.stock.set('商品',1);f.survey.cargoOrder.set('商品',1);
    assert.equal(createInventoryReservations(f.survey,f.settings).available('cargo','商品'),0);
    f.settings.activityAutomation.weekMerchant=false;
    assert.equal(createInventoryReservations(f.survey,f.settings).available('cargo','商品'),1);
    f.stock.set('商品',0);f.survey.cargoOrder.clear();assert.equal(f.plan().actions.length,0);
    f.settings.activityAutomation.weekMerchant=true;
    const step=f.plan().actions.find(row=>row.request==='StartFactoryProduceRequest');assert(step);
    assert.deepEqual(step.demandSources,['merchant']);
    f.settings.activityAutomation.weekMerchant=false;assert.equal(worldActionAllowed(f.settings,step,f.config),false);
    assert.equal(worldActionAllowed(f.settings,{...step,demandSources:['merchant','cargo']},f.config),false);
    f.survey.cargoOrder.set('商品',1);assert(f.plan().actions.some(row=>row.request==='StartFactoryProduceRequest'));
  });
  await test('红卡活动关闭时从统一库存预留排除',()=>{
    const f=factoryFixture();f.stock.set('商品',1);f.survey.weekOrder.clear();f.survey.cargoOrder.set('商品',1);
    const extra={extraDemand:[{source:'heroRaid',requirements:[{id:'商品',num:1}]}]};
    assert.equal(createInventoryReservations(f.survey,f.settings,extra).available('cargo','商品'),0);
    f.settings.activityAutomation.heroRaid=false;assert.equal(createInventoryReservations(f.survey,f.settings,extra).available('cargo','商品'),1);
  });
  await test('常驻委任按七类顺序发送，无变化不重复，养成变化后重新核对',async()=>{
    const f=appointFixture();f.settings.appointments.priorities.reverse();await f.run();
    assert.equal(f.writes.length,1);assert.deepEqual(f.writes[0].posId.slice(0,3),[19,20,21]);
    await f.run();assert.equal(f.writes.length,1);f.grow();await f.run();assert.equal(f.writes.length,2);
  });
  await test('活动委任接管、恢复和人工差异均优先；完成恢复后才允许常驻',async()=>{
    const f=appointFixture(),key='activity-fixture';
    f.ledger.reserve({},{},{},{uniqueKey:key,details:{scope:'appoint:1:2',kind:'appointJournal',phase:'active'}});
    for(const phase of ['active','restore','manual','unknown']){f.ledger.updateKeyDetails(key,{scope:'appoint:1:2',kind:'appointJournal',phase});await f.run();assert.equal(f.writes.length,0);}
    assert.equal(f.reads(),0);
    f.ledger.updateKeyDetails(key,{scope:'appoint:1:2',kind:'appointJournal',phase:'restored'});await f.run();assert.equal(f.writes.length,1);
  });
  await test('委任有回包但回读失败时下轮精确结清，不再发送',async()=>{
    const f=appointFixture();f.setFail('readback');await f.run();assert.equal(f.ledger.keyRecords()['standing-appoint:1:2'].confirmed,false);
    f.setFail('');await f.run();assert.equal(f.ledger.keyRecords()['standing-appoint:1:2'].confirmed,true);assert.equal(f.writes.length,1);
  });
  await test('未知委任结果保留待核对；发送前关闭则取消记录且不发送',async()=>{
    const f=appointFixture();f.setFail('unknown');await f.run();f.setFail('');await f.run();assert.equal(f.writes.length,1);assert.equal(f.ledger.keyRecords()['standing-appoint:1:2'].confirmed,false);
    const closed=appointFixture();closed.setFail('closed');await closed.run();assert.equal(closed.writes.length,0);assert.deepEqual(closed.ledger.keyRecords(),{});
    const rejected=appointFixture();rejected.setFail('rejected');await rejected.run();assert.equal(rejected.reports.at(-1).status,'rejected');assert.deepEqual(rejected.ledger.keyRecords(),{});
  });
  const {saveStore}=await import('../src/accounts.mjs');
  saveStore({version:1,activeId:'controls-a',accounts:['controls-a','controls-b'].map(id=>({id,label:'隔离测试',url:'ws://127.0.0.1:1',login:{},automation:{enabled:false}}))});
  await bindConsoleFixtureGuests();
  const {createConsole}=await import('../src/server.mjs');app=createConsole({port:0});const origin=await app.listen();
  async function call(route,account='controls-a',body){const res=await fetch(origin+'/api/'+route+'?account='+account,body?{method:'POST',body:JSON.stringify(body)}:{});return {status:res.status,data:await res.json()};}
  await test('活动开关按账号独立保存，旧版本冲突不覆盖，子设置保持不变',async()=>{
    const before=(await call('settings')).data,controls=(await call('activity-automation')).data;
    const result=await call('activity-automation','controls-a',{key:'weekMerchant',enabled:false,revision:controls.revision,baseRevision:controls.baseRevision});assert.equal(result.status,200);
    const other=(await call('activity-automation','controls-b')).data;assert.equal(other.settings.weekMerchant,true);
    const expected=structuredClone(before.settings);expected.activityAutomation.weekMerchant=false;
    assert.deepEqual((await call('settings')).data.settings,expected);
    assert.notEqual((await call('activity-automation','controls-a',{key:'weekMerchant',enabled:true,revision:controls.revision,baseRevision:controls.baseRevision})).status,200);
    assert.equal((await call('activity-automation')).data.settings.weekMerchant,false);
    const idle = (await call('loop')).data;
    const key = 'activityAutomation.weekMerchant';
    assert.equal(idle.controls.find(row => row.key === key).enabled, false);
    const reopened = await call('loop/control','controls-a',{confirm:true,key,enabled:true,revision:idle.settingsRevision});
    assert.equal(reopened.status, 200);
    assert.equal((await call('activity-automation')).data.settings.weekMerchant, true);
    assert.deepEqual((await call('settings')).data.settings,before.settings);
  });
  await test('委任排序完整保存；活动设置与委任设置共用版本冲突检查',async()=>{
    const before=(await call('appointments/settings')).data;
    assert.equal(before.settings.enabled,false);assert.equal(before.options.length,7);
    const settings={enabled:true,priorities:[...DEFAULT_APPOINTMENT_PRIORITIES].reverse()};
    const saved=await call('appointments/settings','controls-a',{settings,revision:before.revision,baseRevision:before.baseRevision});assert.equal(saved.status,200);assert.deepEqual(saved.data.settings,settings);
    assert.equal((await call('appointments/settings','controls-b')).data.settings.enabled,false);
    assert.notEqual((await call('activity-automation','controls-a',{key:'merchant',enabled:false,revision:before.revision,baseRevision:before.baseRevision})).status,200);
    assert.notEqual((await call('appointments/settings','controls-a',{settings:{enabled:true,priorities:['未知']},revision:saved.data.revision,baseRevision:saved.data.baseRevision})).status,200);
  });
  await test('联盟商船归入周期性活动，沿用原开关',async()=>{
    const before=(await call('settings')).data.settings;
    const current=(await call('activity-automation')).data;
    assert.equal(current.settings.guildShip,false);
    const saved=await call('activity-automation','controls-a',{key:'guildShip',enabled:true,revision:current.revision,baseRevision:current.baseRevision});
    assert.equal(saved.status,200);
    const expected=structuredClone(before);
    expected.guildShip.enabled=true;
    assert.deepEqual((await call('settings')).data.settings,expected);
    const loop=(await call('loop')).data;
    assert.equal(loop.controls.filter(row=>row.key==='guildShip.enabled').length,1);
    assert.equal(loop.controls.find(row=>row.key==='guildShip.enabled').enabled,true);
    assert.equal((await call('activity-automation','controls-b')).data.settings.guildShip,false);
    assert.deepEqual(consoleMenu.daily.filter(row=>row.groups.includes('guild-ship')).map(row=>row.id),['activity-periodic']);
  });
  console.log('上游活动与委任增量专项 '+passed+'/'+passed+' 通过');
} finally {
  if(app){app.server.closeAllConnections();await app.close();}
  const target=fs.realpathSync(directory),root=fs.realpathSync(os.tmpdir());
  if(path.dirname(target)!==root||!path.basename(target).startsWith('cw-upstream-controls-'))throw Error('测试目录边界不匹配');
  fs.rmSync(target,{recursive:true,force:true});
}
