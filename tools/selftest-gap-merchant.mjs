import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import{seasonalFixture}from './fixtures/seasonal-suite.mjs';import{merchantActivity,planMerchant,readMerchantPreview}from '../src/merchant-activity.mjs';import{merchantArrivalPlan}from '../src/merchant-strategy.mjs';import{createUsageLedger,defaultSettings,importAutomationSettings}from '../src/automation-settings.mjs';
import {prepareUsageLedgerSQLite,activateUsageLedgerSQLite} from '../src/usage-ledger-migration.mjs';
import {closeSQLiteUsageStorage} from '../src/usage-ledger-sqlite.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-gap-merchant-'));let total=0;
async function test(name,fn){await fn();total++;console.log('通过：'+name);}
function setup(sqlite=false){const f=seasonalFixture(),file=path.join(dir,Math.random()+'.json'),reports=[];
 if(sqlite){fs.writeFileSync(file,JSON.stringify({version:1,accounts:{}}));prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);}
 const ledger=createUsageLedger('qa',{file});const settings=f.settings;Object.assign(settings.merchant,{enabled:true,mode:'window',dailyDiamondBudget:10000});Object.assign(settings.resources,{allowDiamonds:true,diamondDailyLimit:10000});let ruby=10000;f.state.stock.海商王加速=10;f.state.trade.player.buySpeedTimes=0;const old=f.client.request;
 f.client.request=async(name,body={},response=name.replace(/Request$/,'Response'),timeout,opts)=>{
  if(name==='AllResourceRequest')return {list:[{res:4,amount:ruby}]};
  if(['TradeSpeedRequest','TradeBuySpeedItemRequest','TradeCargoUpgradeRequest'].includes(name)){
   f.protocol[name].decode(f.protocol[name].encode(body).finish());await f.state.beforeExtra?.(name);if(opts?.beforeSend)assert.equal(opts.beforeSend(),true);f.state.writes.push({name,body});if(f.state.mode==='rejectExtra')throw Object.assign(new Error('拒绝'),{request:name,prompt:{prompt:1}});if(f.state.mode==='unknownExtra')throw new Error('丢包');let reply;
   if(name==='TradeSpeedRequest'){f.state.stock.海商王加速-=body.useNum;f.state.trade.cargo.moveEndTime=Math.max(f.now,f.state.trade.cargo.moveEndTime-body.useNum*1800);reply={moveEndTime:f.state.trade.cargo.moveEndTime};}
   if(name==='TradeBuySpeedItemRequest'){f.state.stock.海商王加速+=body.buyNum;f.state.trade.player.buySpeedTimes+=body.buyNum;ruby-=body.buyNum*800;reply={buySpeedTimes:f.state.trade.player.buySpeedTimes};}
   if(name==='TradeCargoUpgradeRequest'){f.state.trade.cargo.cargoLv++;ruby-=300;reply={cargo:f.state.trade.cargo};}
   if(f.state.mode==='lostExtra')throw new Error('已执行丢包');return f.protocol[response].decode(f.protocol[response].encode(reply).finish());
  }
  if(opts?.beforeSend)assert.equal(opts.beforeSend(),true);return old(name,body,response,timeout,opts);
 };
 return {...f,file,ledger,reports,run:()=>merchantActivity(f.client,f.config,{player:f.player,key:'merchantTrade',label:'海商王',settings:()=>settings,enabled:()=>true,ledger,report:x=>reports.push(x)}),sail:()=>{
  Object.assign(f.state.trade.cargo,{moveToCityId:20,moveEndTime:f.now+7200,moveStartTime:f.now});
  f.state.trade.player.goods=[{pid:1,goodsId:1001,cityId:10,buyPrice:10,num:100}];
 }};}
function profitableUpgrade(f) {
 Object.assign(f.state.trade.player,{profit:20000,coins:200000});
 Object.assign(f.settings.merchant,{upgradeCoinValuePerDiamond:1,upgradeMinReturnPercent:100,upgrade:true,targetLevel:2});
}
await test('买指针和升船实扣进入 SQLite，回包丢失只补核对一次',async()=>{
 for(const [request,label,amount] of [['TradeBuySpeedItemRequest','海商王 · 购买商会指针',2400],
  ['TradeCargoUpgradeRequest','海商王 · 升级商船',300]]){
  for(const lost of [false,true]){
   const f=setup(true);
   try{
    if(request==='TradeBuySpeedItemRequest'){
     f.sail();f.state.stock.海商王加速=0;
     Object.assign(f.settings.merchant,{allowSpeed:true,speedDailyLimit:3,buySpeed:true,buySpeedDailyLimit:3});
    }else{
     profitableUpgrade(f);
    }
    if(lost)f.state.mode='lostExtra';
    await f.run();
    if(lost){
     assert.equal(f.ledger.pendingCounters().diamonds,amount);
     f.state.mode='';await f.run();
    }
    assert.deepEqual(f.state.writes.map(row=>row.name),[request]);
    const [event]=f.ledger.consumptionEvents({scope:'diamond'}).filter(row=>row.phase==='confirmed');
    assert.equal(event.business.action,label);
    assert.equal(event.playerId,String(f.player.playerId));
    assert.deepEqual(event.business.actualCost,{id:'RUBY',count:amount});
    assert.equal(event.business.balanceAfter,10000-amount);
   }finally{closeSQLiteUsageStorage(f.file);}
  }
 }
});
await test('旧导出保持旧走商开关，精细策略与消费默认关闭',()=>{const s=defaultSettings();delete s.merchant;s.schedule.merchantTrade=false;const t=importAutomationSettings({format:'crazywaterword-automation',version:1,settings:s});assert.equal(t.merchant.enabled,false);assert.equal(t.merchant.allowSpeed,false);assert.equal(t.schedule.merchantTrade,false);});
await test('最少指针按效果计算，免费稳定模式没有新增消费',async()=>{const f=setup();f.sail();assert.equal(merchantArrivalPlan(f.config,f.state.trade.cargo,f.now,f.settings.merchant).count,3);Object.assign(f.settings.merchant,{mode:'stable',allowSpeed:true,speedDailyLimit:10,buySpeed:true,upgrade:true,targetLevel:5});await f.run();assert.equal(f.state.writes.length,0);});
await test('恰够三枚可加速，预算差一枚不发请求',async()=>{const f=setup();f.sail();Object.assign(f.settings.merchant,{allowSpeed:true,speedDailyLimit:3});await f.run();assert.equal(f.state.stock.海商王加速,7);assert.equal(f.ledger.snapshot().counters.merchantSpeedUsed,3);assert.equal(f.state.writes.length,1);const g=setup();g.sail();Object.assign(g.settings.merchant,{allowSpeed:true,speedDailyLimit:2,buySpeed:true,buySpeedDailyLimit:50});g.state.stock.海商王加速=0;await g.run();assert.equal(g.state.writes.length,0);});
await test('指针保留线、钻石全局与专项上限同时限制购买',async()=>{for(const limit of [0,2399,2400]){const f=setup();f.sail();f.state.stock.海商王加速=0;Object.assign(f.settings.merchant,{allowSpeed:true,speedDailyLimit:3,buySpeed:true,buySpeedDailyLimit:3,dailyDiamondBudget:limit});await f.run();assert.equal(f.state.writes.length,limit===2400?1:0);if(limit===2400){assert.equal(f.ledger.snapshot().counters.diamonds,2400);await f.run();assert.equal(f.state.writes.length,2);}}const g=setup();g.sail();g.state.stock.海商王加速=0;Object.assign(g.settings.merchant,{allowSpeed:true,speedDailyLimit:3,buySpeed:true,buySpeedDailyLimit:3});g.settings.resources.allowDiamonds=false;await g.run();assert.equal(g.state.writes.length,0);});
await test('服务器已买次数进入购买上限，不因重建账本绕过',async()=>{const f=setup();f.sail();f.state.stock.海商王加速=0;f.state.trade.player.buySpeedTimes=3;Object.assign(f.settings.merchant,{allowSpeed:true,speedDailyLimit:3,buySpeed:true,buySpeedDailyLimit:3});await f.run();assert.equal(f.state.writes.length,0);});
await test('首趟等待起点跨重建保留，等待商情策略不盲买',async()=>{const f=setup();Object.assign(f.settings.merchant,{firstTrip:'delay',firstWaitMinutes:15});await f.run();await f.run();assert.equal(f.state.writes.length,0);f.client.serverClockOffsetMs+=16*60000;await f.run();assert.equal(f.state.writes[0].name,'TradeBuyRequest');const g=setup();g.settings.merchant.firstTrip='report';g.state.radar.radar.forEach(r=>r.rareGoodsId=0);await g.run();assert.equal(g.state.writes.length,0);});
await test('利润目标恰达不新增风险，日基线从首次检查持久计量',async()=>{const f=setup();f.settings.merchant.profitTarget=6000;await f.run();assert.equal(f.state.writes.length,0);const g=setup();Object.assign(g.settings.merchant,{profitTarget:100,targetPeriod:'day'});await g.run();g.state.trade.player.goods=[];g.state.trade.player.profit+=100;await g.run();assert.equal(g.state.writes.length,1);});
await test('升级前核实利润，余额保留与预算；升级后回读等级',async()=>{const f=setup();Object.assign(f.settings.merchant,{upgrade:true,targetLevel:2});await f.run();assert.equal(f.state.writes[0].name,'TradeBuyRequest');const g=setup();profitableUpgrade(g);await g.run();assert.equal(g.state.trade.cargo.cargoLv,2);assert.equal(g.ledger.snapshot().counters.diamonds,300);});
await test('加速已发未知保留额度，核实到港与扣减后才继续',async()=>{const f=setup();f.sail();Object.assign(f.settings.merchant,{allowSpeed:true,speedDailyLimit:3});f.state.mode='lostExtra';await f.run();assert.equal(f.ledger.snapshot().counters.merchantSpeedUsed,3);f.state.mode='';await f.run();await f.run();assert.equal(f.state.writes.length,1);assert.equal(Object.values(f.ledger.keyRecords()).filter(r=>!r.confirmed).length,0);});
await test('读取门后关闭再开启设置不复活旧消费，确认未发才释放',async()=>{const f=setup();f.sail();Object.assign(f.settings.merchant,{allowSpeed:true,speedDailyLimit:3});f.state.beforeExtra=()=>{f.settings.merchant={...f.settings.merchant};};await f.run();assert.equal(f.state.writes.length,0);assert.equal(f.ledger.snapshot().counters.merchantSpeedUsed,0);});
await test('历史参考价策略回放保留逐笔拼舱和原目的港',()=>{
 const table=data=>({data}),now=Math.floor(Date.UTC(2026,10,5,4)/1000),cfg={tables:{ActivityTradeCfg:table([{key:'海商王贸易时间',value:'10-22'},{key:'海商王行驶时间',value:'120'}]),TradeShipCfg:table([{lv:1,capacity:10,profitMargin:0}]),TradeGoodsCfg:table([{goodsId:1,itemName:'甲',capacity:2,unitPrice:100,maxCount:10},{goodsId:2,itemName:'乙',capacity:1,unitPrice:80,maxCount:10}])}},event={period:1,startTime:now-10,endTime:now+86400},state={period:1,cargo:{cityId:10,cargoLv:1,moveEndTime:0},player:{coins:1000,profit:0,goods:[]}},market={goods:[{goodsId:1,price:50,stock:8},{goodsId:2,price:50,stock:0}]},radar={radar:[{cityId:20,rareGoodsId:1}]},options={enabled:true,packing:'reference',minDiscountPercent:0};
 let p=planMerchant(cfg,event,state,market,radar,now,[],options);assert.equal(p.goodsId,1);assert.equal(p.count,2);assert.equal(p.destination,20);state.player.goods=[{pid:1,goodsId:1,num:2,buyPrice:50,cityId:10}];state.player.coins=900;market.goods[0].stock=10;p=planMerchant(cfg,event,state,market,radar,now,[],options);assert.equal(p.goodsId,2);assert.equal(p.count,6);assert.match(p.label,/预计折价不等于/);state.player.goods.push({pid:2,goodsId:2,num:6,buyPrice:50,cityId:10});p=planMerchant(cfg,event,state,market,radar,now,[],options);assert.equal(p.kind,'move');assert.equal(p.destination,20);
});
await test('旧晚间选港设置下仍须有货才能发船',async()=>{
 const f=setup(),goods=f.config.tables.TradeGoodsCfg.data.find(g=>g.qualityIndex>=5);
 assert.ok(goods);assert.equal(f.settings.merchant.nightPrepare,false);
 f.client.serverClockOffsetMs+=7*3600*1000;
 Object.assign(f.settings.merchant,{nightPrepare:true,nightStartMinute:1140});
 f.state.markets[10].goods=[];
 f.state.radar.radar[1].specGoodsId=goods.goodsId;
 for(const packing of ['single','reference','optimized']){
  f.settings.merchant.packing=packing;
  const preview=await readMerchantPreview(f.client,f.config,f.settings,f.ledger,f.player,60_000);
  assert.deepEqual(preview.actions,[]);
  await f.run();assert.deepEqual(f.state.writes,[]);
 }
});
await test('走商预览只读，旧参考价选择按整船收益展示且不创建基线',async()=>{const f=setup();Object.assign(f.settings.merchant,{targetPeriod:'day',profitTarget:1,firstTrip:'delay',firstWaitMinutes:10,packing:'reference'});const before=f.ledger.keyRecords();const plan=await readMerchantPreview(f.client,f.config,f.settings,f.ledger);assert.deepEqual(f.ledger.keyRecords(),before);assert.equal(f.state.writes.length,0);assert.match(plan.quote.source,/本港实价/);assert.equal(plan.status.comparison.find(row=>row.current)?.name,'整船收益');assert.ok(plan.notes.some(n=>/整船净利/.test(n)));});
await test('船况按当前地图显示目标城，抵达时刻过去后仍以停靠回读为准',async()=>{
 const f=setup(), cargo=f.state.trade.cargo;
 f.config.tables['1_CityCfg']={data:[{id:10,name:'太阳岛'},{id:34,name:'要塞D6'}]};
 f.config.tables['2_CityCfg']={data:[{id:10,name:'太阳岛'},{id:34,name:'哨塔B0'}]};
 f.state.radar.radar[1].cityId=34;
 const status=async()=> (await readMerchantPreview(f.client,f.config,f.settings,f.ledger,f.player)).status;
 Object.assign(cargo,{cityId:10,moveToCityId:34,moveStartTime:f.now,moveEndTime:f.now+7200});
 f.player.scenarioId=1;
 const sailing=await status();
 assert.deepEqual(sailing.shipPort,{cityId:34,name:'要塞D6',state:'target',arrivalAt:f.now+7200});
 assert.equal(sailing.portIntel.find(row=>row.cityId===34)?.name,sailing.shipPort.name);
 cargo.moveEndTime=f.now-1;
 assert.deepEqual((await status()).shipPort,{cityId:34,name:'要塞D6',state:'target',arrivalAt:null});
 Object.assign(cargo,{cityId:34,moveToCityId:34});
 f.player.scenarioId=2;
 assert.deepEqual((await status()).shipPort,{cityId:34,name:'哨塔B0',state:'docked',arrivalAt:null});
 assert.deepEqual(f.ledger.keyRecords(),{});
 assert.equal(f.state.writes.length,0);
});
await test('另一个模块未决钻石也扣除，不能突破余额保留线',async()=>{const f=setup();f.sail();f.state.stock.海商王加速=0;Object.assign(f.settings.merchant,{allowSpeed:true,speedDailyLimit:3,buySpeed:true,buySpeedDailyLimit:3,dailyDiamondBudget:3000});f.settings.resources.diamondThreshold=7500;f.ledger.reserve({diamonds:1000},{},{},{uniqueKey:'other:pending'});await f.run();assert.equal(f.state.writes.length,0);assert.equal(f.ledger.pendingCounters().diamonds,1000);});
console.log(total+'组海商王策略专项通过');
