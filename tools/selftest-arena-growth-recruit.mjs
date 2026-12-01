import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadProtocol } from '../src/proto.mjs';
import { getConfig } from '../src/config.mjs';
import { createUsageLedger, defaultSettings, validateSettings } from '../src/automation-settings.mjs';
import { prepareUsageLedgerSQLite, activateUsageLedgerSQLite } from '../src/usage-ledger-migration.mjs';
import { closeSQLiteUsageStorage } from '../src/usage-ledger-sqlite.mjs';
import { arenaTopBonusPlan, claimArenaTopBonus } from '../src/arena-top-bonus.mjs';
import { runArenaClimbFollowup, runDailies, surveyDailies } from '../src/dailies.mjs';
import { rememberGrowthPacks } from '../src/growth-free-packs.mjs';
import { readWelfareExtras, serviceWelfareExtras } from '../src/welfare-extras.mjs';
import { runHeroTicketRecruit } from '../src/hero-ticket-recruit.mjs';
import { runAntiqueTicketRecruit } from '../src/antique-ticket-recruit.mjs';

const config = getConfig(), protocol = loadProtocol();
const wire = (name, body) => protocol[name].decode(protocol[name].encode(body).finish());
const player = { worldId:'3000001',playerId:'9007199254740993',level:60 };
const now = Math.floor(Date.now()/1000), end = now+3600;
const parent = fs.realpathSync(os.tmpdir()), dir = fs.mkdtempSync(path.join(parent,'cw-arena-growth-recruit-'));
const file = path.join(dir,'usage.json');
const ledgerFor = name => createUsageLedger(name,{file});
const receipt = () => wire('GotRewardResponse',{ reward:{asset:[{id:'GOLD',num:1}]} });
const rejected = () => Object.assign(Error('没有发送'),{notSent:true});

function arenaFixture(name, { used=3, bestRank=9500, outcome='win' }={}) {
  const settings=defaultSettings(), ledger=ledgerFor(name), reports=[], writes=[];
  Object.assign(settings.dailies,{ arenaFastClimb:true,arenaMaxPowerPercent:80,arenaKeepTickets:1 });
  const state={cutoff:end,used,rank:8,claimed:[],tickets:20};
  const client={connected:true,async request(request,body,response,_timeout,opts){
    if (request==='DailyTaskInfoRequest') return { dailyTask:[{id:1005,progress:3,targetProgress:3}],dailyResetTime:end+3600 };
    if (request==='AllResourceRequest') return { list:[{res:5,amount:state.tickets}] };
    if (request==='ArenaInfoRequest') return wire(response,{ myself:{id:player.playerId,rankNo:state.rank,power:100},
      dailyChallengeTimes:state.used,topBonusRank:bestRank,bonusEndTime:state.cutoff,gotBonusRank:state.claimed,top3:[],
      challenges:[{id:9,rankNo:1,power:101},{id:10,rankNo:Math.max(1,state.rank-2),power:60},{id:11,rankNo:state.rank-1,power:10},{id:12,rankNo:state.rank+1,power:1}] });
    assert(opts.beforeSend());
    writes.push(request);
    if (request==='GotTopBonusRequest') {
      state.claimed.push(wire(request,body).rank);
      if (outcome==='lost') throw Error('模拟丢回执');
      return receipt();
    }
    assert.equal(request,'ArenaChallengeRequest');
    const oldRankNo=state.rank;
    if (outcome!=='stale') state.used++;
    state.tickets--;
    if (outcome!=='loss') state.rank=wire(request,body).rank;
    return wire(response,{oldRankNo,rankNo:state.rank,isWin:outcome!=='loss',reportId:10});
  }};
  const options={allowMutate:true,claimRewards:false,settings,getSettings:()=>settings,allowAction:()=>true,arenaLedger:ledger};
  const scan=()=>surveyDailies(client,protocol,{config,player,settings,idle:true,probeGift:false,arenaClimb:true,applyArenaDailyLimit:true,arenaLedger:ledger});
  const claim=(usage=ledger)=>claimArenaTopBonus(client,config,{player,ledger:usage,enabled:()=>true,report:r=>reports.push(r)});
  return {settings,client,ledger,state,writes,reports,scan,options,claim};
}

function recruitmentFixture(kind,batchSize, {lost=false}={}) {
  const settings=defaultSettings(), ledgerId=`${kind}:${batchSize}:${lost}`, ledger=ledgerFor(ledgerId);
  const hero=kind==='hero', counter=hero?'heroTickets':'antiqueTickets';
  const pref=settings[counter], reports=[], state={tickets:batchSize+5,times:10,writes:0};
  Object.assign(pref,{enabled:true,keepTickets:5,dailyLimit:batchSize,batchSize});
  const client={connected:true,async request(name,body,response,_timeout,options){
    if(name==='OnWaterRequest')return {building:[{buildingId:'1广播站',level:6}]};
    if(name==='RecruitInfoRequest')return {[kind]:{recruitTimes:state.times}};
    if(name==='AllItemRequest')return {items:[{itemId:hero?'抽卡券':'藏品券',num:state.tickets}]};
    assert.equal(name,hero?'RecruitStartRequest':'AntiqueRecruitRequest');
    const decoded=wire(name,body);
    assert.equal(decoded.way,batchSize===10?protocol.RecruitWay.RECRUIT_BATCH_10:protocol.RecruitWay.RECRUIT_BATCH_50);
    if(!hero)assert.equal(decoded.type,protocol.AntiqueRecruitType.RECRUIT_ANTIQUE);
    if(!options.beforeSend())throw rejected();
    state.writes++;
    if(lost)throw Error('模拟回执丢失');
    state.times+=batchSize;state.tickets-=batchSize;
    return wire(response,{recruitData:{recruitTimes:state.times},reward:[{}]});
  }};
  const run=(usage=ledger)=> (hero?runHeroTicketRecruit(client,protocol,context(usage)):runAntiqueTicketRecruit(client,config,context(usage)));
  const context=usage=>({player,getSettings:()=>settings,ledger:usage,enabled:()=>true,report:r=>reports.push(r)});
  return {state,ledger,pref,reports,run,counter,reopen:()=>ledgerFor(ledgerId)};
}

try {
  fs.writeFileSync(file,JSON.stringify({version:1,accounts:{}}));
  prepareUsageLedgerSQLite(file);activateUsageLedgerSQLite(file);

  const legacy=defaultSettings();
  delete legacy.schedule.arenaTopBonus;delete legacy.dailies.arenaFastClimb;
  delete legacy.heroTickets.batchSize;delete legacy.antiqueTickets.batchSize;
  const compatible=validateSettings(legacy);
  assert.equal(compatible.schedule.arenaTopBonus,false);assert.equal(compatible.dailies.arenaFastClimb,false);
  assert.equal(compatible.heroTickets.batchSize,1);assert.equal(compatible.antiqueTickets.batchSize,1);

  for(const [name,scenario,count] of [['burst',{},3],['cap',{used:9},1],['defeat',{outcome:'loss'},1],['stale',{outcome:'stale'},1]]){
    const f=arenaFixture(name,scenario),survey=await f.scan();
    assert.equal(survey.tasks[0].actions[0].body.rank,6);
    const initial=await runDailies(f.client,protocol,survey,f.options);
    await runArenaClimbFollowup(f.client,protocol,survey,initial,f.options);
    assert.deepEqual(f.writes,Array(count).fill('ArenaChallengeRequest'));
    f.state.cutoff=now-1;
    assert.equal((await f.scan()).tasks[0].status,'done');
  }
  const closing=arenaFixture('closing');
  const beforeClose=await closing.scan();closing.state.cutoff=now-1;
  await runDailies(closing.client,protocol,beforeClose,closing.options);assert.deepEqual(closing.writes,[]);
  const higherCap=arenaFixture('custom-cap',{used:10});higherCap.settings.dailies.arenaDailyLimit=12;
  const custom=await higherCap.scan();assert.equal(custom.arenaLimit,12);
  const start=await runDailies(higherCap.client,protocol,custom,higherCap.options);
  await runArenaClimbFollowup(higherCap.client,protocol,custom,start,higherCap.options);
  assert.equal(higherCap.writes.length,2);
  console.log('竞技场冲榜：优先较高排名，三场上限，战败、次数未同步或时段变化时停止；结束后回到原目标');

  const bonus=arenaFixture('bonus');bonus.state.cutoff=now-1;
  const info=await bonus.client.request('ArenaInfoRequest',{},'ArenaInfoResponse');
  assert.deepEqual(arenaTopBonusPlan(info,config,player,now).tiers,[9500,10000]);
  await bonus.claim();await bonus.claim();assert.deepEqual(bonus.state.claimed,[9500,10000]);
  const pending=arenaFixture('bonus-lost',{bestRank:10000,outcome:'lost'});
  await pending.claim();assert.equal(pending.ledger.snapshot().uncertain,1);
  closeSQLiteUsageStorage(file);await pending.claim(ledgerFor('bonus-lost'));
  assert.equal(pending.ledger.snapshot().uncertain,0);assert.equal(pending.writes.length,1);
  console.log('竞技场奖励：按本赛季档位领取，截止后已达标档仍可领，丢回执经 SQLite 重开后核销');

  const settings=defaultSettings(), growth=ledgerFor('growth'), writes=[];
  Object.assign(settings.welfareExtras,{enabled:true,churnFreePacks:true,dailyLimit:10});
  const chainId=660102,state={chainId,finishTime:end,gotGiftId:0};
  let loseReceipt=false;
  const client={connected:true,async request(name,body,_response,_timeout,opts){
    if(name==='ChurnInfoRequest')throw Error('回归任务读取超时');
    assert.equal(name,'GotChainPackRequest');assert.equal(wire(name,body).chainId,chainId);assert(opts.beforeSend());
    writes.push(++state.gotGiftId);
    if(loseReceipt)throw Error('模拟免费领取回执丢失');
    return receipt();
  }};
  const preview = () => readWelfareExtras(client,config,player,settings,{ledger:growth,churnOnly:true});
  const claim = (usage=growth) => serviceWelfareExtras(client,config,{player,getSettings:()=>settings,ledger:usage,enabled:()=>true,report:()=>{}});
  rememberGrowthPacks(client,'SCAllActivity',wire('SCAllActivity',{chainPack:[state]}));
  assert.equal((await preview()).actions[0].target,1);assert.deepEqual(writes,[]);
  await claim();await claim();assert.equal((await preview()).actions.length,0);assert.deepEqual(writes,[1,2]);
  state.gotGiftId=3;
  rememberGrowthPacks(client,'SCEWorldOrderDelivery',wire('SCEWorldOrderDelivery',{chainPack:state}));
  assert.equal((await preview()).actions[0].target,4);
  loseReceipt=true;await claim();assert.equal(growth.pendingCounters().welfareExtraActions,1);
  assert.equal((await preview()).actions.length,0);
  closeSQLiteUsageStorage(file);
  rememberGrowthPacks(client,'SCAllActivity',wire('SCAllActivity',{chainPack:[state]}));
  loseReceipt=false;await claim(ledgerFor('growth'));
  assert.deepEqual(writes,[1,2,4,5]);assert.equal(growth.snapshot().uncertain,0);
  console.log('成长助力：回归读取超时时仍可领连续免费档，遇付费档停止，回包丢失后按同一期进度核销');

  for(const kind of ['hero','antique']) for(const size of [10,50]) {
    const f=recruitmentFixture(kind,size);f.pref.dailyLimit=size-1;
    await f.run();f.pref.dailyLimit=size;f.state.tickets--;
    await f.run();assert.equal(f.state.writes,0);
    f.state.tickets++;await f.run();await f.run();
    assert.equal(f.state.writes,1);assert.equal(f.state.tickets,5);assert.equal(f.ledger.confirmedCounters()[f.counter],size);
    const g=recruitmentFixture(kind,size,{lost:true});
    await g.run();assert.equal(g.ledger.pendingCounters()[g.counter],size);
    closeSQLiteUsageStorage(file);g.pref.batchSize=1;
    await g.run(g.reopen());assert.equal(g.state.writes,1);
    g.state.tickets-=size;g.state.times+=size;
    await g.run(g.reopen());assert.equal(g.state.writes,1);assert.equal(g.ledger.confirmedCounters()[g.counter],size);
  }
  console.log('英雄与藏品招募：十连、五十连走真实协议枚举；额度与保留线按整组，切回单抽后仍核对原批次');
} finally {
  closeSQLiteUsageStorage(file);
  const resolved=fs.realpathSync(dir);
  assert.equal(path.dirname(resolved),parent);
  assert(path.basename(resolved).startsWith('cw-arena-growth-recruit-'));
  fs.rmSync(resolved,{recursive:true,force:true});
}
