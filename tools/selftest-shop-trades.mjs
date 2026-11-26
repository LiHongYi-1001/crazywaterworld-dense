import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUsageLedger, defaultSettings, validateSettings } from '../src/automation-settings.mjs';
import { executeShopTrade, nextShopSweepAt, planDiscountShop, planShopSweep, readShopTradingView, reconcileShopTrades,
  runDiscountShop, runShopSweeps } from '../src/shop-trades.mjs';
import { readShopCatalog } from '../src/shop-catalog.mjs';
import { surveyDailies } from '../src/dailies.mjs';
import { claimAdShop } from '../src/ad-shop.mjs';
import { activityTaskEnabled } from '../src/activity-automation.mjs';
import { rewardSchedule } from '../src/reward-schedule.mjs';
import { automationControlView, setAutomationControl } from '../src/automation-controls.mjs';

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
  await test('七个商店在挂机集中管理，修改开关保留日期、额度和商品规则',()=>{
    const settings=defaultSettings();
    settings.shopSweep.arena={enabled:false,times:[720],budgets:{竞技币:20},rules:[{id:7,itemId:'GOLD',quantity:2}]};
    const expected=['discount-shop','ad-shop','arena-shop','guild-shop','shuimu-shop','league-shop','vip-shop'];
    const view=automationControlView(settings).filter(row=>row.idleGroup==='日常'&&expected.includes(row.configTarget));
    assert.deepEqual(view.map(row=>row.configTarget),expected);
    const changed=validateSettings(setAutomationControl(settings,'shopSweep.arena.enabled',true));
    assert.deepEqual(changed.shopSweep.arena,{...settings.shopSweep.arena,enabled:true});
    assert.equal(settings.shopSweep.arena.enabled,false);
    const discounted=setAutomationControl(settings,'discountShop.enabled',true);
    assert.equal(discounted.discountShop.enabled,true);assert.equal(discounted.schedule.shop,true);
    assert.equal(setAutomationControl(settings,'schedule.adShop',true).schedule.adShop,true);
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
