import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUsageLedger, defaultSettings, validateSettings } from '../src/automation-settings.mjs';
import { exactAutomationId } from '../src/automation-policy.mjs';
import { settleFleetSnapshot } from '../src/fleet-settlement.mjs';
import { fieldReturnReview } from '../src/resource-fields.mjs';
import { moveLeagueTeam, readLeagueTeamOrder, recoverLeagueOrder, withLeagueOrder } from '../src/league-order.mjs';
import { readLeagueBattles, serviceLeagueBattles } from '../src/league-battles.mjs';
import { shopCatalog } from '../src/shop-types.mjs';
import { readShopCatalog } from '../src/shop-catalog.mjs';
import { merchantRewardProgress, readMerchantPreview } from '../src/merchant-activity.mjs';

const folder = fs.mkdtempSync(path.join(os.tmpdir(),'cw-upstream-adoptions-'));
const time = Date.parse('2026-11-22T12:00:00+08:00')/1000;
const player = { playerId:'9007199254740993', worldId:'2002001001', scenarioId:1, guildId:'1007', level:45 };
let serial = 0, passed = 0;
const ledger = () => createUsageLedger('隔离验证', { file:path.join(folder,'usage-'+(++serial)+'.json'), now:()=>time*1000 });
async function test(name,work) { await work(); passed++; console.log('通过：'+name); }

function leagueFixture() {
  const other = '9007199254740995', config = { tables:{
    ModuleOpenCfg:{data:[{moduleId:'跨服积分赛',playerLevel:36}]}, LeagueDanCfg:{data:[{dan:2,name:'测试段位',teamCount:2}]},
    HeroCfg:{data:[{id:'强队',name:'强队英雄'},{id:'弱队',name:'弱队英雄'}]},
  } };
  const formations = ['强队','弱队'].map((heroId,index)=>({ index:index+1,presetId:1,petUid:'9007199254740997',
    heroPositions:[{ heroId,pos:{ x:0,y:0 } }] }));
  const state = { points:4, formations, writes:[], refreshTimes:1, formationReads:[],
    rivals:[{playerId:other,worldId:'2002001002',nickname:'测试对手',power:600,score:400}],
    rivalPowers:new Map(), expectedFightOrder:['弱队','强队'] };
  const info = () => ({ settleTime:time+3600,roomDan:2,mine:{playerId:player.playerId,power:1000,score:200,rank:2},ownFormations:state.formations });
  const orderName = includes => includes.map(team=>team.heroPositions[0].heroId);
  const client = { connected:true, serverClockOffsetMs:time*1000-Date.now(),
    async request(name,body,_response,_timeout,options) {
      if (name === 'LeagueInfoRequest') return structuredClone(info());
      if (name === 'LeagueRefreshRivalRequest' && !body.isRefresh)
        return {refreshTimes:state.refreshTimes,rivals:structuredClone(state.rivals)};
      if (name === 'AllResourceRequest') return {list:[{res:6,amount:state.points}]};
      if (name === 'AllHeroRequest') return {heroes:[{heroId:'强队',power:220},{heroId:'弱队',power:120}]};
      if (name === 'LeagueOtherFormationRequest') {
        const id = exactAutomationId(body.playerId);
        state.formationReads.push(id);
        const powers = state.rivalPowers.has(id) ? state.rivalPowers.get(id) : [100,180];
        return { formation:powers?.map(power => ({power})) };
      }
      for (let repeat=0;repeat<2;repeat++) assert.equal(options?.beforeSend(),true);
      state.writes.push(name);
      if (name === 'LeagueRefreshRivalRequest') return {refreshTimes:++state.refreshTimes,rivals:structuredClone(state.rivals)};
      if (name === 'LeagueFormationSequenceRequest') {
        state.formations = body.index.map((position,index)=>({ ...state.formations[position-1],index:index+1 }));
        return {};
      }
      if (name === 'LeagueFightRequest') {
        assert.deepEqual(orderName(state.formations),state.expectedFightOrder);
        state.points--;
        return {lPlayer:{playerId:player.playerId},rPlayer:{playerId:exactAutomationId(body.playerId)},win:1,records:[]};
      }
      throw Error('未声明请求 '+name);
    },
  };
  return { client,config,state,info,orderName,usage:ledger() };
}

try {
  await test('返航后保留一个检查周期，两个未确认目标只暂停该舰队，晚回包补认', () => {
    const usage = ledger(), scope='resource-field-send:'+player.worldId+':'+player.playerId+':1:';
    const fleet = {buildingId:'1远征船',state:1,curGridIdx:0,targetGridIdx:0,treasureLootUid:0};
    const context = {worldId:player.worldId,playerId:player.playerId,guildId:player.guildId,scenarioId:1,fleets:[fleet]};
    for (const grid of [101,102]) {
      usage.confirm(usage.reserve({resourceFieldPetrol:10}, {}, {}, { uniqueKey:scope+grid,
        details:{ kind:'resourceFieldDispatch',playerId:player.playerId,guildId:player.guildId,scenarioId:1,
          grid,buildingId:fleet.buildingId,active:true,observed:true,returnCheckSeconds:60 } }));
    }
    const reconcile = (now, fields = []) => settleFleetSnapshot(usage,{...context,now,resourceFields:fields});
    const review = (now,fields = []) => fieldReturnReview(usage.keyRecords(),player,{fields},now);
    reconcile(time);
    assert.deepEqual(review(time+59).pending.map(row=>row.grid),[101,102]);
    assert.deepEqual(review(time+59).paused,[]);
    reconcile(time+60);
    assert.deepEqual(review(time+60).pending,[]);
    assert.deepEqual(review(time+60).paused,['1远征船']);
    assert.deepEqual([...review(time+60).skippedGrids],[101,102]);
    reconcile(time+70,[{gridIdx:101}]);
    assert.deepEqual(review(time+70,[{gridIdx:101}]).paused,[]);
    assert.equal(usage.keyRecords()[scope+'101'].details.outcome,'owned');
    assert.equal(usage.snapshot().counters.resourceFieldPetrol,20);
  });

  await test('七类商店使用读取请求，校验限购、售罄、钻石余额和半价', async () => {
    const calls = [];
    const client = { connected:true, serverClockOffsetMs:time*1000-Date.now(), async request(name,body) {
      calls.push(name);
      if (name === 'DiscountShopRequest') return { refreshCount:2, shopItem:[
        { id:1,price:100,discount:.5,isBuy:true,reward:{asset:[{id:'GOLD',num:200}]}}] };
      if (name === 'AdvShopInfoRequest') return {product:[{id:4,max:3,gotTimes:1,asset:{id:'GOLD',num:400}}]};
      if (name === 'ShopInfoRequest') return { halfEndTime:time+3600, product:[
        {id:body.type,asset:{id:'GOLD',num:20},price:{id:'RUBY',num:30,type:1},buyTimes:1,limitBuyTimes:3}] };
      if (name === 'AllResourceRequest') return { list:[{res:4,amount:123}] };
      if (name === 'AllItemRequest') return { items:[] };
      throw Error('商店读取路径发出了意外请求 '+name);
    } };
    const data = [];
    for (const shop of shopCatalog) data.push(await readShopCatalog(client,{},player,shop.id));
    assert.equal(data.length,7);
    assert.equal(data[0].products[0].soldOut,true);
    assert.deepEqual(data[0].products[0].currency,{name:'钻石',count:123});
    assert.equal(data[1].products[0].remaining,2);
    assert.equal(data.find(row=>row.shop.id==='shuimu').products[0].price.count,15);
    assert.equal(calls.filter(name=>name==='ShopInfoRequest').length,5);
  });

  await test('积分赛只读预测两路占优，手动换位使用当前快照', async () => {
    const f = leagueFixture(), opts = { keepPoints:0, minPowerPercent:120 };
    const result = await readLeagueBattles(f.client,f.config,player,opts,[],{preview:true});
    assert.deepEqual(result.overview.order.order,[2,1]);
    assert.equal(result.overview.order.wins,2);
    assert.deepEqual(f.state.writes,[]);
    const state = await readLeagueTeamOrder(f.client,f.config,player,f.usage);
    await assert.rejects(moveLeagueTeam(f.client,f.config,player,f.usage,{token:'旧令牌',from:1,to:2},()=>true),/已变化/);
    const next = await moveLeagueTeam(f.client,f.config,player,f.usage,{token:state.token,from:1,to:2},()=>true);
    assert.deepEqual(next.teams,[['弱队英雄'],['强队英雄']]);
    assert.deepEqual(f.state.writes,['LeagueFormationSequenceRequest']);
    assert.deepEqual(f.usage.keyRecords(),{});
  });

  await test('积分赛挂机在额度内临时换位，挑战完恢复，由已花挑战券确认', async () => {
    const f = leagueFixture(), settings = defaultSettings(), observations = [];
    Object.assign(settings.leagueBattle,{ enabled:true,autoOrder:true,dailyLimit:1,keepPoints:2 });
    await serviceLeagueBattles(f.client,f.config,{player,getSettings:()=>settings,ledger:f.usage,enabled:()=>true,report:row=>observations.push(row)});
    assert.deepEqual(f.state.writes,['LeagueFormationSequenceRequest','LeagueFightRequest','LeagueFormationSequenceRequest']);
    assert.deepEqual(f.orderName(f.state.formations),['强队','弱队']);
    assert.equal(f.usage.confirmedCounters().leagueFights,1);
    assert(observations.some(row=>row.ok));
  });

  await test('旧积分赛配置维持硬筛选，显式同意超线争平时不开启临场换位', async () => {
    const f = leagueFixture(), settings = defaultSettings(), reports = [];
    delete settings.leagueBattle.allowAboveCapTie;
    assert.equal(validateSettings(settings).leagueBattle.allowAboveCapTie,false);
    const opts = settings.leagueBattle;
    Object.assign(opts,{ enabled:true,dailyLimit:1,keepPoints:3 });
    f.state.rivals[0].power = 1500;
    f.state.expectedFightOrder = ['强队','弱队'];
    const preview = () => readLeagueBattles(f.client,f.config,player,opts,[],{preview:true,ledger:f.usage});
    const run = () => serviceLeagueBattles(f.client,f.config,{player,getSettings:()=>settings,ledger:f.usage,
      enabled:()=>true,report:row=>reports.push(row)});
    assert.deepEqual((await preview()).actions,[]);
    opts.allowAboveCapTie = true;
    const ready = await preview();
    assert.equal(ready.actions[0].aboveCap,true);
    assert.equal(ready.proposal.wins,1);
    assert.deepEqual(ready.overview.order.order,[1,2]);
    assert.match(ready.notes.join('；'),/筛选线内 0\/1 人.*已核对 1\/1 人.*1\/2 路战力占优/);
    assert.deepEqual(f.state.writes,[]);
    await run();
    assert.deepEqual(f.state.writes,['LeagueFightRequest']);
    assert.equal(f.usage.confirmedCounters().leagueFights,1);
    assert(Object.values(f.usage.keyRecords()).some(row=>row.details?.aboveCap===true && row.confirmed));
    await run();
    assert.equal(f.state.writes.length,1);
  });

  await test('超线兜底前先用已授权的免费刷新，换位只在授权后发生并恢复', async () => {
    const f = leagueFixture(), settings = defaultSettings(), reports = [];
    const opts = settings.leagueBattle, inside = f.state.rivals[0];
    Object.assign(opts,{ enabled:true,autoOrder:true,allowAboveCapTie:true,dailyLimit:1,keepPoints:2,
      freeRefresh:true,refreshDailyLimit:1 });
    const aboveId = '9007199254741123';
    f.state.rivals.push({...inside,playerId:aboveId,power:1500,nickname:'超线对手'});
    f.state.rivalPowers.set(inside.playerId,[250,300]);
    const run = () => serviceLeagueBattles(f.client,f.config,{player,getSettings:()=>settings,ledger:f.usage,
      enabled:()=>true,report:row=>reports.push(row)});
    await run();
    assert.deepEqual(f.state.writes,['LeagueRefreshRivalRequest']);
    assert(!f.state.formationReads.includes(aboveId));
    assert.equal(f.usage.confirmedCounters().leagueFreeRefresh,1);
    await run();
    assert.deepEqual(f.state.writes,['LeagueRefreshRivalRequest','LeagueFormationSequenceRequest','LeagueFightRequest','LeagueFormationSequenceRequest']);
    assert.deepEqual(f.orderName(f.state.formations),['强队','弱队']);
    assert.equal(f.usage.confirmedCounters().leagueFights,1);
  });

  await test('超线兜底缺队战证据、查阅额度、换位授权或挑战券时留券', async () => {
    for (const scenario of ['队战未确认','查阅额度','未授权换位','挑战券保留线','赛期已结束']) {
      const f = leagueFixture(), settings = defaultSettings(), opts = settings.leagueBattle;
      const inside = f.state.rivals[0], above = {...inside,playerId:'9007199254741123',power:1500};
      Object.assign(opts,{ enabled:true,autoOrder:true,allowAboveCapTie:true,dailyLimit:1 });
      f.state.rivals.push(above);
      f.state.rivalPowers.set(inside.playerId,scenario==='队战未确认'?null:[250,300]);
      if (scenario==='查阅额度') for (let i=0;i<4;i++) {
        const playerId = String(9007199254742000n+BigInt(i));
        f.state.rivals.push({...inside,playerId});
        f.state.rivalPowers.set(playerId,[250,300]);
      }
      if (scenario==='未授权换位') {
        opts.autoOrder=false;
        f.state.rivals.shift();
        f.state.rivalPowers.set(above.playerId,[230,130]);
      }
      if (scenario==='挑战券保留线') opts.keepPoints=f.state.points;
      if (scenario==='赛期已结束') f.client.serverClockOffsetMs+=3601*1000;
      const observations = [];
      await serviceLeagueBattles(f.client,f.config,{player,getSettings:()=>settings,ledger:f.usage,
        enabled:()=>true,report:row=>observations.push(row)});
      assert.deepEqual(f.state.writes,[],scenario);
      assert(f.state.formationReads.length<=5,scenario);
      assert(observations.some(row=>row.skipped),scenario);
    }
  });

  await test('断线保留积分赛恢复记录，重连只恢复临时队序，人工修改优先', async () => {
    for (const manual of [false,true]) {
      const f = leagueFixture();
      const result = await readLeagueBattles(f.client,f.config,player,{minPowerPercent:120,keepPoints:0,autoOrder:true});
      await assert.rejects(withLeagueOrder(f.client,f.config,player,f.usage,result.proposal,()=>f.client.connected,
        ()=>f.client.connected,async()=>{ f.client.connected=false; throw Error('连接中断'); }),/待恢复/);
      assert(Object.keys(f.usage.keyRecords()).length === 1);
      f.client.connected = true;
      if (manual) f.state.formations[0].heroPositions[0].heroId = '玩家手动调整';
      await recoverLeagueOrder(f.client,f.config,player,f.usage);
      assert.deepEqual(f.orderName(f.state.formations),manual?['玩家手动调整','强队']:['强队','弱队']);
      assert.deepEqual(f.usage.keyRecords(),{});
    }
  });

  await test('海商王对照同一货架，在无报缺普通港估算整船，利润目标按本期奖励档位', async () => {
    const tables = {
      ActivityTradeCfg:{data:[{key:'海商王贸易时间',value:'9-21'},{key:'海商王行驶时间',value:30},{key:'海商王刷新时间',value:'8,12,16'}]},
      ModuleOpenCfg:{data:[{moduleId:'海商王',playerLevel:30}]},
      TradeAchieveRewardCfg:{data:[{id:2,rewardId:1,target:500},{id:2,rewardId:2,target:1000}]},
      TradeGoodsCfg:{data:[{goodsId:1,itemName:'商货甲',unitPrice:100,maxCount:10,capacity:1}]},
      TradeShipCfg:{data:[{lv:1,capacity:10,profitMargin:0,upMoney:0}]},
    };
    const config = { tables }, settings = defaultSettings(), usage = ledger();
    Object.assign(settings.merchant,{enabled:true,packing:'optimized'});
    settings.schedule.merchantTrade = true;
    const event = { period:2,startTime:time-3600,endTime:time+86400-7200 };
    const state = { period:2,player:{coins:200,profit:600,goods:[]},cargo:{cityId:1,cargoLv:1,moveEndTime:0},gotAchieveRwdId:1 };
    const client = { tradeWindow:event, serverClockOffsetMs:time*1000-Date.now(), async request(name) {
      if (name === 'TradeInfoRequest') return state;
      if (name === 'TradeCityRequest') return {specGoodsId:1,goods:[{goodsId:1,price:40,stock:0}]};
      if (name === 'TradeGuildRadarRequest') return {radar:[{cityId:1,specGoodsId:1,rareGoodsId:0},{cityId:2,specGoodsId:2,rareGoodsId:0}]};
      throw Error('海商王预览发出了意外请求 '+name);
    } };
    const before = usage.snapshot();
    const view = await readMerchantPreview(client,config,settings,usage,player,60000);
    assert.deepEqual(view.actions,[]);
    assert.equal(view.status.comparison[1].estimated,true);
    assert(view.status.comparison[1].profit > 0);
    assert.deepEqual(usage.snapshot(),before);
    const progress = merchantRewardProgress(config,event,state,time);
    assert.equal(progress.tier,2);
    assert.equal(progress.remaining,400);
    assert.equal(progress.tradingSeconds,36000);
    assert.equal(progress.requiredPerHour,40);
  });

  console.log('上游采纳专项 '+passed+'/'+passed+' 通过');
} finally {
  const resolved = fs.realpathSync(folder);
  assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));
  assert(path.basename(resolved).startsWith('cw-upstream-adoptions-'));
  fs.rmSync(resolved,{recursive:true,force:true});
}
