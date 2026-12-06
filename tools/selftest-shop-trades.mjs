import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUsageLedger, defaultSettings, settingsCatalog, validateSettings } from '../src/automation-settings.mjs';
import { executeShopTrade, nextShopSweepAt, planDiscountShop, planShopSweep, readShopTradingView, reconcileShopTrades,
  runDiscountShop, runShopSweeps } from '../src/shop-trades.mjs';
import { readShopCatalog } from '../src/shop-catalog.mjs';
import { surveyDailies } from '../src/dailies.mjs';
import { claimAdShop } from '../src/ad-shop.mjs';
import { activityTaskEnabled } from '../src/activity-automation.mjs';
import { rewardSchedule } from '../src/reward-schedule.mjs';
import { automationControlView, setAutomationControl } from '../src/automation-controls.mjs';
import { loadConfig } from '../src/config.mjs';
import { createManualShopQueue } from '../src/manual-shop-queue.mjs';
import { activateUsageLedgerSQLite, prepareUsageLedgerSQLite } from '../src/usage-ledger-migration.mjs';
import { closeSQLiteUsageStorage, sqliteLedgerPath } from '../src/usage-ledger-sqlite.mjs';
import { registerSQLiteWriter } from '../src/sqlite-writers.mjs';

const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cw-shop-trades-'));
const serverTime=Date.parse('2026-11-23T12:00:00+08:00')/1000;
let serial=0, passed=0;
async function test(name, work){await work();console.log('通过：'+name);passed++;}

function fixture() {
  const player={worldId:'2002001001',playerId:'9007199254740991',guildId:'1007',level:50,vip:{vipLevel:3}};
  const settings=defaultSettings();
  Object.assign(settings.resources,{allowDiamonds:true,diamondDailyLimit:140,diamondThreshold:20});
  const ledgerFile=path.join(directory,String(++serial)+'.json');
  const ledger=createUsageLedger('验证商店',{file:ledgerFile,now:()=>serverTime*1000});
  const config={tables:{
    ShopRefreshCfg:{data:[{times:1,cost:[]},{times:2,cost:['RUBY',30]}]},
    MonthCardCfg:{data:[{id:'普通月卡',effectList:[]}]},
    VipLevelCfg:{data:[{level:3,effects:[['免广告',1],['折扣商店刷新次数',1]]}]},
    AdvChannelCfg:{data:[{key:'1400',isOpen:true,minAppVersion:''}]},
    ModuleOpenCfg:{data:[{moduleId:'广告',playerLevel:9}]},
  }};
  const state={ ruby:200,gold:10,adGot:0,refreshCount:0,used:{},writes:[],discountBuy:false,ignoreStock:false,changed:false,paused:false };
  const material={id:'GOLD',num:10,type:1};
  const standard=type=>({id:7,price:{id:'RUBY',num:20,type:1},asset:material,buyTimes:state.used[type]??0,limitBuyTimes:3});
  const diamondStore=()=>({ refreshCount:state.refreshCount,refreshTime:serverTime+3600,
    shopItem:[{ id:2,price:state.changed?50:40,discount:.5,isBuy:state.discountBuy,reward:{asset:[material]} }] });
  const client={connected:true,serverClockOffsetMs:serverTime*1000-Date.now(),
    async request(name,body,_response,_timeout,opts) {
      if(name==='ShopInfoRequest')return {product:[standard(body.type)],nextRefreshTime:serverTime+3600};
      if(name==='DiscountShopRequest')return diamondStore();
      if(name==='AdvShopInfoRequest')return {product:[{id:5,asset:material,gotTimes:state.adGot,max:2}]};
      if(name==='AllResourceRequest')return {list:[{res:3,amount:state.gold},{res:4,amount:state.ruby}]};
      if(name==='AllItemRequest')return {items:[]};
      assert.equal(opts.beforeSend(),true);
      assert.equal(opts.beforeSend(),true,'重复发送前检查必须无副作用');
      state.writes.push(name);
      if(name==='DiscountShopRefreshRequest'){
        if(state.refreshCount>=1)state.ruby-=30;
        state.refreshCount++;state.discountBuy=false;
        return diamondStore();
      }
      if(name==='DiscountShopBuyRequest'){
        state.discountBuy=true;state.ruby-=state.changed?25:20;state.gold+=10;
        return {shopItem:{id:2},reward:{asset:[material]}};
      }
      if(name==='WatchAdvRequest') return {};
      throw Error('非夹具请求 '+name);
    },
    async sendWatch(name,body,opts){
      assert.equal(opts.beforeSend(),true);
      assert.equal(opts.beforeSend(),true);
      state.writes.push(name);
      if(name==='BuyShopProductRequest'){
        state.used[body.type]=(state.used[body.type]??0)+body.num;
        if(!state.ignoreStock){ state.ruby-=20*body.num;state.gold+=10*body.num; }
        return;
      }
      if(name==='GotAdvRewardRequest') {
        assert.equal(body.id,5);state.adGot++;state.gold+=10;return;
      }
      throw Error('非夹具请求 '+name);
    },
  };
  const allowed=()=>!state.paused&&client.connected;
  const context={ledger,getSettings:()=>settings,allowed,clientInfo:{channelId:'1400',appId:'14021170',originVersion:''},language:'zh_CN'};
  const view=shop=>readShopTradingView(client,config,player,shop,settings,ledger);
  const act=input=>executeShopTrade(client,config,player,input,context);
  return { player,settings,config,ledger,ledgerFile,client,state,allowed,view,act,context };
}

function sweepHarness(f) {
  const reports=[];
  const run=(client=f.client,ledger=f.ledger)=>runShopSweeps(client,f.config,f.player,{...f.context,ledger,report:row=>reports.push(row)});
  const move=(minutes,client=f.client)=>{ client.serverClockOffsetMs=(serverTime+minutes*60)*1000-Date.now(); };
  return { run,move,reports };
}

try {
  await test('手动商店在原操作回执核对后优先，重复请求和队列回退只扣费一次', async()=>{
    const f=fixture(), item=(await f.view('arena')).products[0], queue=createManualShopQueue();
    const input={shop:'arena',operation:'buy',id:item.id,quantity:1,quote:item.quote};
    const events=[];
    let settleEarlier, readyForCheckpoint;
    const earlierReceipt=new Promise(resolve=>{settleEarlier=resolve;});
    const continueRound=new Promise(resolve=>{readyForCheckpoint=resolve;});
    let tail=(async()=>{
      events.push('挂机请求已发');
      await earlierReceipt;
      events.push('挂机回执已核对');
      await queue.checkpoint();
      await continueRound;
    })();
    const enqueue=work=>tail=tail.then(work,work);
    enqueue(()=>{events.push('后一项挂机');});
    const buy=queue.schedule(enqueue,async()=>{
      events.push('手动购买');
      return f.act(input);
    });
    const duplicate=assert.rejects(queue.schedule(enqueue,()=>f.act(input)),/报价已失效/);
    assert.deepEqual(events,['挂机请求已发']);
    assert.deepEqual(f.state.writes,[]);
    settleEarlier();
    try {
      assert.equal((await buy).status,'confirmed');
      assert.deepEqual(events,['挂机请求已发','挂机回执已核对','手动购买']);
    } finally { readyForCheckpoint(); }
    await duplicate;
    assert.deepEqual(f.state.writes,['BuyShopProductRequest']);
    assert.equal(f.ledger.confirmedCounters().diamonds,20);
  });
  await test('手动优先检查点拒绝变化报价，未知回执保留一次共享额度', async()=>{
    for (const stale of [true,false]) {
      const f=fixture(), shop=stale?'discount':'arena', item=(await f.view(shop)).products[0], queue=createManualShopQueue();
      const input={shop,operation:'buy',id:item.id,quantity:1,quote:item.quote};
      let fallback;
      const enqueue=work=>{fallback=work; return Promise.resolve();};
      const result=queue.schedule(enqueue,()=>f.act(input));
      const checked=stale ? assert.rejects(result,/价格.*变化/) : result;
      if (stale) f.state.changed=true;
      else f.state.ignoreStock=true;
      await queue.checkpoint();
      if (!stale) {
        assert.equal((await checked).status,'pending');
        assert.equal(f.ledger.pendingCounters().diamonds,20);
        assert.equal((await f.view(shop)).products[0].quote,undefined);
      } else await checked;
      await fallback().catch(()=>{});
      assert.deepEqual(f.state.writes,stale?[]:['BuyShopProductRequest']);
    }
  });
  await test('排队过期的报价和其他商品回执均不能确认当前购买', async()=>{
    const expired=fixture(), stale=(await expired.view('discount')).products[0];
    const buy = (item, quote) => ({shop:'discount',operation:'buy',id:item,quantity:1,quote});
    const expiredQueue=createManualShopQueue();
    const scan=assert.rejects(expiredQueue.schedule(()=>Promise.resolve(),()=>expired.act(buy(stale.id,stale.quote))),/报价已失效/);
    const now=Date.now;
    try { Date.now=()=>now()+300001; await expiredQueue.checkpoint(); }
    finally { Date.now=now; }
    await scan;
    assert.deepEqual(expired.state.writes,[]);

    const f=fixture(), item=(await f.view('discount')).products[0], request=f.client.request;
    f.client.request=async (name,...args)=>{
      if (name!=='DiscountShopBuyRequest') return request(name,...args);
      f.state.writes.push(name);
      return {shopItem:{id:item.id+1},reward:{asset:[{id:'GOLD',num:10}]}};
    };
    const queue=createManualShopQueue();
    const result=queue.schedule(()=>Promise.resolve(),()=>f.act(buy(item.id,item.quote)));
    await queue.checkpoint();
    assert.equal((await result).status,'pending');
    assert.equal(f.ledger.confirmedCounters().diamonds??0,0);
    assert.equal(f.ledger.pendingCounters().diamonds,20);
  });
  await test('货架只汇总相关货币，重复币种合并并显示已确认零余额', async()=>{
    const f=fixture(), original=f.client.request;
    f.state.ruby=0;
    f.client.request=async(name,body,...args)=>{
      const data=await original(name,body,...args);
      if(name==='ShopInfoRequest')data.product.push(
        {...data.product[0],id:8},
        {...data.product[0],id:9,price:{id:'竞技币',num:1}},
      );
      if(name==='AllItemRequest')data.items.push({itemId:'竞技币',num:15},{itemId:'无关材料',num:600});
      return data;
    };
    assert.deepEqual((await f.view('arena')).currencies,[
      {id:'RUBY',name:'钻石',count:0},{id:'竞技币',name:'竞技币',count:15},
    ]);
    assert.deepEqual((await f.view('ad')).currencies,[]);
    assert.equal(f.state.writes.length,0);
  });
  await test('家园体力从资源编号 8 读取，货架用已确认余额计算购买份数', async()=>{
    const id='DUAL_COMBINE_STAMINA', file=path.join(directory,'resource-8.json');
    for (const rows of [[],[{id,show_name:'体力'}]]) {
      fs.writeFileSync(file,JSON.stringify([[0,'ResourceCfg',{data:rows}]]));
      const material=loadConfig({file}), f=fixture(), request=f.client.request;
      const label=rows.length?'体力':'家园体力';
      assert.equal(material.resourceId(8),id);
      assert.equal(material.resourceName(8),label);
      f.config.materialName=material.materialName;
      f.client.request=async(name,body,...args)=>{
        const result=await request(name,body,...args);
        if (name==='AllResourceRequest') result.list.push({res:8,amount:6});
        if (name==='ShopInfoRequest') result.product[0].price={id,num:3,type:1};
        return result;
      };
      const view=await f.view('arena');
      assert.deepEqual(view.currencies,[{id,name:label,count:6}]);
      assert.equal(view.products[0].maxQuantity,2);
      assert.deepEqual(f.state.writes,[]);
    }
  });
  await test('五种通用商店数量受限，读取报价不扣款，购买消费只确认一次', async()=>{
    for(const shop of ['arena','guild','shuimu','league','vip']){
      const f=fixture(), view=await f.view(shop), item=view.products[0];
      assert.equal(f.state.writes.length,0);
      const input={shop,operation:'buy',id:item.id,quantity:2,quote:item.quote};
      await assert.rejects(f.act({...input,quantity:4}),/限购/);
      assert.equal((await f.act(input)).status,'confirmed');
      assert.equal(f.state.ruby,160);
      assert.equal(f.ledger.confirmedCounters().diamonds,40);
      assert.deepEqual(f.state.writes,['BuyShopProductRequest']);
      await assert.rejects(f.act(input),/报价已失效/);
    }
  });
  await test('折扣店购买回执补读钻石，只按对应余额记录实扣', async()=>{
    for (const readBalance of [true,false]) {
      const f=fixture(), file=f.ledgerFile;
      fs.writeFileSync(file,JSON.stringify({version:1,accounts:{}}));
      prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);
      try {
        const item=(await f.view('discount')).products[0], request=f.client.request;
        f.client.request=async(name,...args)=>{
          if(!readBalance&&f.state.discountBuy&&name==='AllResourceRequest')throw Error('模拟余额回读超时');
          return request(name,...args);
        };
        assert.equal((await f.act({shop:'discount',operation:'buy',id:item.id,quantity:1,quote:item.quote})).status,'confirmed');
        assert.deepEqual(f.state.writes,['DiscountShopBuyRequest']);
        const [event]=f.ledger.consumptionEvents({scope:'shop'}).filter(row=>row.phase==='confirmed');
        assert.equal(event.business.balanceBefore,200);
        assert.match(event.business.label,/折扣.*金币/);
        assert.deepEqual(event.business.actualCost,readBalance?{id:'RUBY',count:20}:null);
        assert.equal(event.business.balanceAfter,readBalance?180:undefined);
      }finally{closeSQLiteUsageStorage(file);}
    }
  });
  await test('旧报价、额度和角色校验失败均不购买', async()=>{
    const f=fixture(), item=(await f.view('discount')).products[0];
    f.state.changed=true;
    await assert.rejects(f.act({shop:'discount',operation:'buy',id:item.id,quantity:1,quote:item.quote}),/价格.*变化/);
    f.settings.resources.diamondDailyLimit=15;
    const view=await f.view('discount');
    assert.match(view.products[0].blockedReason,/上限/);
    assert.deepEqual(f.state.writes,[]);
  });
  await test('标准店缺奖励和扣款时保留记录，再次读取只展示，显式核对后结清', async()=>{
    const f=fixture(), item=(await f.view('arena')).products[0];
    f.state.ignoreStock=true;
    const result=await f.act({shop:'arena',operation:'buy',id:item.id,quantity:1,quote:item.quote});
    assert.equal(result.status,'pending');
    assert.equal(f.ledger.pendingCounters().diamonds,20);
    const view=await f.view('arena');
    assert.equal(view.pending.length,1);
    assert.equal(view.products[0].quote,undefined);
    assert.equal(f.ledger.snapshot().uncertain,1);
    f.state.gold+=10;f.state.ruby-=20;
    const verified=await reconcileShopTrades(f.client,f.config,f.player,'arena',f.ledger,f.allowed);
    assert.equal(verified.confirmed.length,1);
    assert.equal(f.ledger.confirmedCounters().diamonds,20);
    assert.deepEqual(f.state.writes,['BuyShopProductRequest']);
  });
  await test('折扣货架读取不刷新，免费与付费刷新独立确认，明价回执购买结清', async()=>{
    const f=fixture(), shelf=(await f.view('discount')).refresh;
    assert.equal(shelf.cost,0);assert.equal(shelf.remaining,3);assert.equal(f.state.writes.length,0);
    assert.equal((await f.act({shop:'discount',operation:'refresh',quote:shelf.quote})).status,'confirmed');
    assert.equal(f.state.ruby,200);
    let view=await f.view('discount');assert.equal(view.refresh.cost,30);
    assert.equal((await f.act({shop:'discount',operation:'refresh',quote:view.refresh.quote})).status,'confirmed');
    view=await f.view('discount');assert.equal(view.refresh.remaining,1);
    assert.equal((await f.act({shop:'discount',operation:'buy',id:2,quantity:1,quote:view.products[0].quote})).status,'confirmed');
    assert.equal(f.ledger.confirmedCounters().diamonds,50);
    assert.deepEqual(f.state.writes,['DiscountShopRefreshRequest','DiscountShopRefreshRequest','DiscountShopBuyRequest']);
  });
  await test('广告店手动领取遵从原权益，领取次数和奖励共同核对', async()=>{
    const f=fixture(), item=(await f.view('ad')).products[0];
    assert.equal((await f.act({shop:'ad',operation:'buy',id:item.id,quantity:1,quote:item.quote})).status,'confirmed');
    assert.deepEqual(f.state.writes,['WatchAdvRequest','GotAdvRewardRequest']);
    assert.equal((await f.view('ad')).products[0].remaining,1);
  });
  await test('已读取的广告商品受最新总开关控制，关闭后停止报价与发包',async()=>{
    const f=fixture(), row=(await f.view('ad')).products[0];
    assert(row.quote);
    f.settings.activityAutomation.adRewards=false;
    assert.match((await f.view('ad')).products[0].blockedReason,/广告奖励总开关/);
    f.settings.activityAutomation.adRewards=true;
    const fresh=(await f.view('ad')).products[0];
    f.settings.activityAutomation.adRewards=false;
    await assert.rejects(f.act({shop:'ad',operation:'buy',id:fresh.id,quantity:1,quote:fresh.quote}),/广告奖励总开关/);
    assert.deepEqual(f.state.writes,[]);
  });
  await test('八个商店在挂机集中管理，修改开关保留日期、额度和商品规则',()=>{
    const settings=defaultSettings();
    settings.shopSweep.arena={enabled:false,times:[720],budgets:{竞技币:20},rules:[{id:7,itemId:'GOLD',quantity:2}]};
    const expected=['discount-shop','ad-shop','arena-shop','guild-shop','shuimu-shop','league-shop','vip-shop','season-shop'];
    const view=automationControlView(settings).filter(row=>row.idleGroup==='日常'&&expected.includes(row.configTarget));
    assert.deepEqual(view.map(row=>row.configTarget),expected);
    const changed=validateSettings(setAutomationControl(settings,'shopSweep.arena.enabled',true));
    assert.deepEqual(changed.shopSweep.arena,{...settings.shopSweep.arena,enabled:true});
    assert.equal(settings.shopSweep.arena.enabled,false);
    const discounted=setAutomationControl(settings,'discountShop.enabled',true);
    assert.equal(discounted.discountShop.enabled,true);assert.equal(discounted.schedule.shop,true);
    assert.equal(setAutomationControl(settings,'schedule.adShop',true).schedule.adShop,true);
  });
  await test('折扣选项保留白名单和工厂产物，仅加入真实货架观察，兼容旧规则', async()=>{
    const f=fixture(), {tables}=f.config;
    tables.ItemCfg={data:[{id:'精铁',show_name:'强化石'},{id:'抽卡券',show_name:'招募卡'},{id:'原料自选包'},{id:'玉米'},{id:'日礼包'},{id:'产品甲',show_name:'工厂产品甲'}]};
    tables.ResourceCfg={data:[{id:'GOLD',show_name:'金币'}]};
    tables.ItemJumpCfg={data:[{id:'日礼包',accessList:['折扣商店']}]};
    tables.FarmlandPlantCfg={data:[{id:'玉米'},{id:'小麦'},{id:'不完整',itemId:'日礼包'}]};
    tables.BuildingProduceCfg={data:[{buildType:'建材厂',itemId:'产品甲'},{buildType:'建材厂',itemId:'产品甲'},{buildType:'建材厂',itemId:''}]};
    const request=f.client.request;
    let shelfId='玉米';
    f.client.request=async (name,...args)=>{
      const result=await request(name,...args);
      if(name==='DiscountShopRequest') result.shopItem[0].reward={asset:[{id:shelfId,num:1}]};
      return result;
    };
    const initial=[{value:'GOLD',label:'金币'},{value:'抽卡券',label:'招募卡'},{value:'精铁',label:'强化石'},{value:'产品甲',label:'工厂产品甲'}];
    assert.deepEqual(settingsCatalog(f.config).discountProducts,initial);
    const shelf=await readShopCatalog(f.client,f.config,f.player,'discount');
    assert.deepEqual(shelf.products.flatMap(item=>item.rewards.map(reward=>reward.id)),['玉米']);
    const catalog=settingsCatalog(f.config,{client:f.client});
    const observed=[...initial,{value:'玉米',label:'玉米'}];
    assert.deepEqual(catalog.discountProducts,observed);
    shelfId='GOLD';
    await readShopCatalog(f.client,f.config,f.player,'discount');
    assert.deepEqual(settingsCatalog(f.config,{client:f.client}).discountProducts,observed);
    assert.deepEqual(settingsCatalog(f.config,{client:fixture().client}).discountProducts,initial);
    f.client.connectionEpoch=1;
    assert.deepEqual(settingsCatalog(f.config,{client:f.client}).discountProducts,initial);
    f.settings.discountShop.rules=[{id:'玉米',maxPercent:50,maxDiamonds:null}];
    assert.deepEqual(validateSettings(f.settings,{catalog:settingsCatalog(f.config,{client:f.client})}).discountShop.rules,f.settings.discountShop.rules);
    f.settings.discountShop.rules.push({id:'产品甲',maxPercent:30,maxDiamonds:null});
    assert.deepEqual(validateSettings(f.settings,{catalog}).discountShop.rules,f.settings.discountShop.rules);
    f.settings.schedule.shop=true;
    f.settings.discountShop.enabled=true;
    f.settings.discountShop.rules=[{id:'产品甲',maxPercent:30,maxDiamonds:null}];
    assert(!planDiscountShop(shelf,f.player,f.settings,f.ledger).actions.some(row=>row.operation==='buy'));
    f.settings.discountShop.rules=[{id:'玉米',maxPercent:null,maxDiamonds:0}];
    assert.equal(planDiscountShop(shelf,f.player,f.settings,f.ledger).actions[0]?.operation,'buy','零值价格条件未开启，不是仅匹配免费商品');
    assert.deepEqual(f.state.writes,[]);
  });
  await test('自动折扣规则、免费刷新和最后免费货架的兜底共享同一额度', async()=>{
    const f=fixture();
    f.settings.schedule.shop=true;
    Object.assign(f.settings.discountShop,{enabled:true,freeRefresh:true,fallbackCheapest:true,dailyDiamondLimit:25,
      rules:[{id:'不在本期货架',maxPercent:50,maxDiamonds:null}]});
    const plan=planDiscountShop(await readShopCatalog(f.client,f.config,f.player,'discount'),f.player,f.settings,f.ledger);
    assert.equal(plan.actions[0].operation,'refresh');
    assert.equal(f.state.writes.length,0);
    const reports=[];
    const run=()=>runDiscountShop(f.client,f.config,f.player,{getSettings:()=>f.settings,ledger:f.ledger,allowed:f.allowed,report:r=>reports.push(r)});
    await run();await run();await run();
    assert.deepEqual(f.state.writes,['DiscountShopRefreshRequest','DiscountShopBuyRequest']);
    assert.equal(f.ledger.confirmedCounters().discountShopDiamonds,20);
    assert.equal(f.ledger.confirmedCounters().discountFallback,1);
    assert.equal(reports.filter(row=>row.ok).length,2);
  });
  await test('旧账号加载保持原购买规则，新增字段默认关闭', ()=>{
    const settings=defaultSettings();delete settings.discountShop;delete settings.shopSweep;delete settings.merchant.guardLastPointer;
    settings.schedule.adShop=true; settings.schedule.shop=true;
    const current=validateSettings(settings);
    assert.equal(current.discountShop.enabled,false);
    assert.equal(current.merchant.guardLastPointer,false);
    assert.equal(current.schedule.adShop,true);
    assert.equal(current.schedule.shop,true);
    assert.deepEqual(current.shopSweep.ad,{times:[],rules:[]});
    assert.equal(current.shopSweep.arena.enabled,false);
  });
  await test('手动购买最大份数受限购、余额保留和全局额度约束', async()=>{
    const f=fixture();
    f.settings.resources.diamondDailyLimit=48;
    assert.equal((await f.view('arena')).products[0].maxQuantity,2);
    f.state.ruby=55;
    assert.equal((await f.view('arena')).products[0].maxQuantity,1);
    assert.equal((await f.view('ad')).products[0].maxQuantity,1);
    assert.equal((await f.view('discount')).products[0].maxQuantity,1);
  });
  await test('赛季货架使用 10 号类型，手动购买和定时扫货都核对赛季币与限购',async()=>{
    const f=fixture(), sweep=sweepHarness(f), buys=[];
    let seasonCoins=45, used=0;
    const request=f.client.request;
    f.client.request=async(name,body,...args)=>{
      if (name==='ShopInfoRequest') {
        assert.equal(body.type,10);
        return {product:[{id:7,price:{id:'赛季币',num:10},asset:{id:'GOLD',num:20},buyTimes:used,limitBuyTimes:3}],
          nextRefreshTime:serverTime+3600};
      }
      if (name==='AllItemRequest') return {items:[{itemId:'赛季币',num:seasonCoins}]};
      return request(name,body,...args);
    };
    f.client.sendWatch=async(name,body,options)=>{
      assert.equal(name,'BuyShopProductRequest');
      assert.equal(body.type,10);
      assert(options.beforeSend());
      buys.push(body.num);
      used+=body.num;
      seasonCoins-=10*body.num;
      f.state.gold+=20*body.num;
    };
    const view=await f.view('season');
    assert.equal(view.shop.name,'赛季');
    assert.equal(view.currencies[0].count,45);
    assert.equal(view.products[0].maxQuantity,3);
    assert.equal((await f.act({shop:'season',operation:'buy',id:7,quantity:1,quote:view.products[0].quote})).status,'confirmed');
    f.settings.shopSweep.season={enabled:true,times:[720],budgets:{赛季币:20},rules:[{id:7,itemId:'GOLD',quantity:3}]};
    assert.equal(planShopSweep(await readShopCatalog(f.client,f.config,f.player,'season'),f.player,f.settings,f.ledger).actions[0].quantity,2);
    await sweep.run();
    await sweep.run();
    assert.deepEqual(buys,[1,2]);
    assert.equal(seasonCoins,15);
    assert.equal((await f.view('season')).products[0].remaining,0);
  });
  await test('商店每天按一个时点，旧时点名单采用最早时间并按优先级扫货', async()=>{
    const f=fixture(), sweep=sweepHarness(f);
    const used=new Map(), coins=new Map([['竞技币',100],['徽章币',40]]), bought=[];
    const offers=[{id:7,currency:'竞技币',limit:2,unit:10},{id:8,currency:'徽章币',limit:7,unit:5},{id:9,currency:'竞技币',limit:7,unit:10}];
    const request=f.client.request;
    f.client.request=async (name,body,...args)=>{
      if(name==='ShopInfoRequest')return {nextRefreshTime:serverTime+3600, product:offers.map(row=>({
        id:row.id,price:{id:row.currency,num:row.unit},asset:{id:'GOLD',num:10},buyTimes:used.get(row.id)??0,limitBuyTimes:row.limit,
      }))};
      if(name==='AllItemRequest')return {items:[...coins].map(([id,num])=>({itemId:id,num}))};
      return request(name,body,...args);
    };
    f.client.sendWatch=async (name,body,options)=>{
      assert.equal(name,'BuyShopProductRequest'); assert.equal(body.type,1); assert.equal(options.beforeSend(),true);
      const row=offers.find(offer=>offer.id===body.id);
      bought.push([row.id,body.num]);used.set(row.id,(used.get(row.id)??0)+body.num);
      coins.set(row.currency,coins.get(row.currency)-row.unit*body.num);f.state.gold+=10*body.num;
    };
    f.settings.shopSweep.arena={enabled:true,times:[735,720],budgets:{竞技币:20,徽章币:10},
      rules:[{id:7,itemId:'GOLD',quantity:3},{id:8,itemId:'GOLD',quantity:3},{id:9,itemId:'GOLD',quantity:1}]};
    validateSettings(f.settings);
    sweep.move(-1);
    assert(nextShopSweepAt(f.client,f.player,f.settings,f.ledger)>Date.now());
    await sweep.run(); assert.deepEqual(bought,[]);
    sweep.move(0);
    const view=await readShopCatalog(f.client,f.config,f.player,'arena');
    const plan=planShopSweep(view,f.player,f.settings,f.ledger);
    assert.deepEqual(plan.actions.map(row=>[row.id,row.quantity]),[[7,2]]);
    assert.deepEqual(f.ledger.snapshot().counters,{});
    await sweep.run();await sweep.run();
    assert.deepEqual(bought,[[7,2],[8,2]]);
    assert.deepEqual([...coins.values()],[80,30]);
    assert(sweep.reports.some(row=>row.reason?.includes('每日货币额度不足')));
    const reports=sweep.reports.length;
    sweep.move(15);
    await sweep.run();
    assert.deepEqual(bought,[[7,2],[8,2]]);
    assert.equal(sweep.reports.length,reports);
  });
  await test('自动交易待确认时按角色保留用量，重启或修改时点也不重复购买', async()=>{
    const f=fixture(), sweep=sweepHarness(f);
    f.settings.shopSweep.arena={enabled:true,times:[720],budgets:{RUBY:100},rules:[{id:7,itemId:'GOLD',quantity:2}]};
    f.state.ignoreStock=true;
    await sweep.run();
    assert.equal(sweep.reports[0].status,'pending');
    assert.equal(f.ledger.pendingCounters().diamonds,40);
    assert.equal(f.ledger.snapshot().counters.discountShopDiamonds,undefined);
    const reconnected={...f.client}, ledger=createUsageLedger('验证商店',{file:f.ledgerFile,now:()=>serverTime*1000});
    f.settings.shopSweep.arena.times=[735];
    sweep.move(15,reconnected);
    await sweep.run(reconnected,ledger);
    assert.deepEqual(f.state.writes,['BuyShopProductRequest']);
    assert(sweep.reports.some(row=>row.reason?.includes('结果待核对')));
  });
  await test('读货架超时不结清当日时点，SQLite 重开后按间隔续查并且只买一次', async()=>{
    const f=fixture(), sweep=sweepHarness(f), file=f.ledgerFile;
    f.settings.shopSweep.arena={enabled:true,times:[720],budgets:{RUBY:100},rules:[{id:7,itemId:'GOLD',quantity:1}]};
    fs.writeFileSync(file,JSON.stringify({version:1,accounts:{}}));
    prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);
    const open=()=>createUsageLedger('验证商店',{file,now:()=>Date.now()+f.client.serverClockOffsetMs});
    let close=registerSQLiteWriter(sqliteLedgerPath(file),'usage');
    try{
      let reads=0;
      const request=f.client.request;
      f.client.request=async(name,...args)=>{
        if(name==='ShopInfoRequest' && ++reads===1)throw Error('模拟货架读取超时');
        return request(name,...args);
      };
      await sweep.run(f.client,open());
      assert.equal(reads,1);assert.deepEqual(f.state.writes,[]);
      assert(!Object.keys(open().snapshot().counters).some(key=>key.startsWith('shopSweepSlot_')));
      await close();closeSQLiteUsageStorage(file);close=registerSQLiteWriter(sqliteLedgerPath(file),'usage');
      const ledger=open(), reconnected={...f.client};
      sweep.move(.25,reconnected);await sweep.run(reconnected,ledger);
      assert.equal(reads,1);
      assert(nextShopSweepAt(reconnected,f.player,f.settings,ledger)>Date.now());
      sweep.move(1,reconnected);await sweep.run(reconnected,ledger);await sweep.run(reconnected,ledger);
      assert.deepEqual(f.state.writes,['BuyShopProductRequest']);
      assert.equal(ledger.confirmedCounters().diamonds,20);
      assert.equal(ledger.consumptionEvents({scope:'shop'}).filter(row=>row.phase==='confirmed').length,1);
    }finally{await close();closeSQLiteUsageStorage(file);}
  });
  await test('SQLite 重开后接续旧版已确认但未释放的同商品键，货架入账后仅买剩余一份',async()=>{
    const f=fixture(), sweep=sweepHarness(f), file=f.ledgerFile;
    f.settings.shopSweep.arena={enabled:true,times:[720],budgets:{RUBY:40},rules:[{id:7,itemId:'GOLD',quantity:2}]};
    let stale=false;
    const read=f.client.request;
    f.client.request=async(name,...args)=>{
      const value=await read(name,...args);
      if(name==='ShopInfoRequest'){
        value.product[0].limitBuyTimes=0; // 不限购商品每次协议只买一份。
        if(stale)value.product[0].buyTimes=0;
      }
      return value;
    };
    fs.writeFileSync(file,JSON.stringify({version:1,accounts:{}}));
    prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);
    const open=()=>createUsageLedger('测试旧确认键',{file,now:()=>serverTime*1000});
    let close=registerSQLiteWriter(sqliteLedgerPath(file),'usage');
    try{
      const first=open(), before=await readShopCatalog(f.client,f.config,f.player,'arena');
      const [one]=planShopSweep(before,f.player,f.settings,first).actions;
      const interrupted={...first,resolveKey(key,successful,details,options){
        assert.equal(successful,true);assert.equal(options.expectedPendingId,first.keyRecord(key).id);
        first.confirm({id:options.expectedPendingId},null,{observation:options.observation});
        throw Error('模拟旧版在确认落库后、释放商品键前退出');
      }};
      await executeShopTrade(f.client,f.config,f.player,one,{...f.context,ledger:interrupted,automatic:true});
      assert.deepEqual(f.state.writes,['BuyShopProductRequest']);
      assert.equal(first.confirmedCounters().diamonds,20);assert.equal(first.pendingCounters().diamonds??0,0);
      await close();closeSQLiteUsageStorage(file);close=registerSQLiteWriter(sqliteLedgerPath(file),'usage');
      const ledger=open(),client={...f.client};
      const [[key,old]]=Object.entries(ledger.keyRecords({kinds:['shopTrade']}));
      assert.equal(old.confirmed,true);
      ledger.releaseCompletedKey(key,{expectedRecordId:'另一笔交易'});
      assert.equal(ledger.keyRecord(key).id,old.id);
      stale=true;await sweep.run(client,ledger);
      assert.equal(f.state.writes.length,1);assert.equal(ledger.keyRecord(key).id,old.id);
      stale=false;sweep.move(1,client);await sweep.run(client,ledger);await sweep.run(client,ledger);
      assert.equal(ledger.keyRecord(key),undefined);
      assert.deepEqual(f.state.writes,['BuyShopProductRequest','BuyShopProductRequest']);
      assert.equal(ledger.confirmedCounters().diamonds,40);assert.equal(ledger.pendingCounters().diamonds??0,0);
      const events=ledger.consumptionEvents({scope:'shop'}), confirmed=events.filter(row=>row.phase==='confirmed');
      assert.equal(new Set(confirmed.map(row=>row.operationId)).size,2);
      assert.deepEqual(confirmed.map(row=>[row.business.quantity,row.business.actualCost.count]),[[1,20],[1,20]]);
      assert.equal(events.filter(row=>row.phase==='released').length,2);
    }finally{await close();closeSQLiteUsageStorage(file);}
  });
  await test('回执丢失只核对原单，确认后继续下一商品，逐项遵守本店预算', async()=>{
    const f=fixture(), sweep=sweepHarness(f), bought=[];
    f.settings.shopSweep.arena={enabled:true,times:[720],budgets:{RUBY:40},rules:[{id:7,itemId:'GOLD',quantity:1},{id:8,itemId:'GOLD',quantity:2}]};
    const request=f.client.request, used={7:0,8:0};
    f.client.request=async(name,...args)=>{
      const reply=await request(name,...args);
      if(name==='ShopInfoRequest') reply.product=[7,8].map(id=>({...reply.product[0], id, buyTimes:used[id]}));
      return reply;
    };
    f.client.sendWatch=async(name,{id,num},opts)=>{
      assert.equal(name,'BuyShopProductRequest');assert.equal(opts.beforeSend(),true);
      bought.push([id,num]);used[id]+=num;
      if(id===7)throw Error('模拟已发送后失联');
      f.state.gold+=10*num;f.state.ruby-=20*num;
    };
    await sweep.run();
    assert.deepEqual(bought,[[7,1]]);assert.equal(f.ledger.pendingCounters().diamonds,20);
    sweep.move(1);await sweep.run();
    assert.deepEqual(bought,[[7,1]]);assert(sweep.reports.at(-1).reason.includes('结果待核对'));
    f.state.gold+=10;f.state.ruby-=20;
    sweep.move(4);await sweep.run();await sweep.run();
    assert.deepEqual(bought,[[7,1],[8,1]]);
    assert.equal(f.ledger.pendingCounters().diamonds??0,0);assert.equal(f.ledger.confirmedCounters().diamonds,40);
  });
  await test('库存读取失败有界补查，到上限保留未完成状态，次日独立计时', async()=>{
    const f=fixture(), sweep=sweepHarness(f), request=f.client.request;
    f.settings.shopSweep.arena={enabled:true,times:[720],budgets:{RUBY:80},rules:[{id:7,itemId:'GOLD',quantity:1}]};
    const ledger=createUsageLedger('验证商店',{file:f.ledgerFile,now:()=>Date.now()+f.client.serverClockOffsetMs});
    let failed=true, reads=0;
    f.client.request=async(name,...args)=>{
      if(name==='AllItemRequest'&&failed)throw Error('库存回读超时');
      const view=await request(name,...args);
      if(name==='ShopInfoRequest'){
        reads++;view.nextRefreshTime=serverTime+2*86400;
      }
      return view;
    };
    for(const mins of [0,1,4,10,26,57,120]){sweep.move(mins);await sweep.run(f.client,ledger);}
    assert.equal(reads,6);assert.deepEqual(f.state.writes,[]);
    assert(!Object.keys(ledger.confirmedCounters()).some(k=>k.startsWith('shopSweepSlot_')));
    const preview=planShopSweep(await readShopCatalog(f.client,f.config,f.player,'arena'),f.player,f.settings,ledger);
    assert.match(preview.notes.join(' '),/补查次数已用完/);
    failed=false;sweep.move(1440);await sweep.run(f.client,ledger);
    assert.deepEqual(f.state.writes,['BuyShopProductRequest']);assert.equal(ledger.confirmedCounters().diamonds,20);
  });
  await test('定时扫货缺省或填 0 均不设本店日限，仍核对全局钻石额度', async()=>{
    for (const budgets of [{},{RUBY:0}]) {
      const f=fixture(), sweep=sweepHarness(f);
      f.settings.shopSweep.arena={enabled:true,times:[720],budgets,rules:[{id:7,itemId:'GOLD',quantity:3}]};
      f.settings.resources.diamondDailyLimit=45;
      const view=await readShopCatalog(f.client,f.config,f.player,'arena');
      assert.equal(planShopSweep(view,f.player,f.settings,f.ledger).actions[0].quantity,2);
      await sweep.run();
      assert.deepEqual(f.state.writes,['BuyShopProductRequest']);
      const confirmed=f.ledger.confirmedCounters();
      assert.equal(confirmed.diamonds,40);
      assert(Object.entries(confirmed).some(([key,value])=>key.startsWith('shopSweepSpend_')&&value===40));
      assert.equal(f.state.ruby,160);
    }
  });
  await test('只读 VIP 货架标记锁定商品，购买前仍核对最新等级', async()=>{
    const f=fixture(), request=f.client.request;
    f.client.request=async (name,body,...args)=>{
      const view=await request(name,body,...args);
      if (name==='ShopInfoRequest') view.product[0].vipLevel=8;
      return view;
    };
    const locked=(await readShopCatalog(f.client,f.config,f.player,'vip')).products[0];
    assert.equal(locked.vipLocked,true);
    assert.deepEqual(locked.requirements,['VIP 8']);
    assert.equal((await f.view('vip')).products[0].quote,undefined);
    f.player.vip.vipLevel=8;
    const unlocked=(await f.view('vip')).products[0];
    assert.equal(unlocked.vipLocked,false);
    assert(unlocked.quote);
    f.player.vip.vipLevel=3;
    await assert.rejects(f.act({shop:'vip',operation:'buy',id:unlocked.id,quantity:1,quote:unlocked.quote}),/VIP 等级未达/);
    assert.deepEqual(f.state.writes,[]);
  });
  await test('历史广告定时规则仍可读取，广告店只按开关和剩余次数领取', async()=>{
    const f=fixture(), sweep=sweepHarness(f);
    f.settings.schedule.adShop=true;
    f.settings.shopSweep.ad={times:[720],rules:[{id:5,itemId:'GOLD',quantity:2}]};
    assert.deepEqual(validateSettings(f.settings).shopSweep.ad,f.settings.shopSweep.ad);
    assert.equal(nextShopSweepAt(f.client,f.player,f.settings,f.ledger),Infinity);
    await sweep.run();
    assert.deepEqual(f.state.writes,[]);
    const claim=()=>claimAdShop(f.client,f.config,{ ...f.context,player:f.player,schedule:rewardSchedule(f.client),
      enabled:()=>f.settings.schedule.adShop && activityTaskEnabled(f.settings,'adShop'),report:()=>{} });
    f.settings.activityAutomation.adRewards=false;
    await claim(); assert.equal(f.state.writes.length,0);
    f.settings.activityAutomation.adRewards=true;
    await claim(); await claim();
    assert.deepEqual(f.state.writes,['WatchAdvRequest','GotAdvRewardRequest','WatchAdvRequest','GotAdvRewardRequest']);
  });
  await test('每日任务仍显示折扣进度，商店购买交给独立入口', async()=>{
    const client={ request:async name=>{
      if(name==='DailyTaskInfoRequest')return {dailyTask:[{id:1007,progress:0,targetProgress:1}]};
      if(name==='AllItemRequest')return {items:[]};
      if(name==='AllResourceRequest')return {list:[]};
      throw Error('不应探测独立商店 '+name);
    } };
    const view=await surveyDailies(client,{}, { shopSeparate:true,probeGift:false });
    assert.equal(view.tasks[0].task.id,1007);assert.equal(view.tasks[0].status,'waiting');
    assert.deepEqual(view.tasks[0].actions,[]);
  });
  console.log('商店交易专项 '+passed+'/'+passed+' 通过');
} finally {
  const resolved=fs.realpathSync(directory);
  assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));
  assert(path.basename(resolved).startsWith('cw-shop-trades-'));
  fs.rmSync(resolved,{recursive:true,force:true});
}
