import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serviceHeroRecruitRewards } from '../src/hero-recruit-rewards.mjs';
import { runHeroTicketRecruit } from '../src/hero-ticket-recruit.mjs';
import { createUsageLedger, newAccountSettings, validateSettings } from '../src/automation-settings.mjs';
import { createActionGuard, hasPendingHeroTicketRecruit, nativePreferenceEnabled } from '../src/automation-policy.mjs';
import { runLoop } from '../src/loop.mjs';
import { loadProtocol } from '../src/proto.mjs';
import { rewardSchedule } from '../src/reward-schedule.mjs';
const protocol=loadProtocol();
const config={tables:{HeroRecruitTaskCfg:{data:[{season:1,id:1,times:200},{season:1,id:2,times:400},{season:2,id:1,times:600}]}},materialName:id=>id};
async function run({times=400,gotId=0,worldId=1000001,enabled=true,badReply=false,stale=false,timeout=false,missing=false}={}){
 const writes=[],entries=[];let task={times,gotId};
 const client={async request(name,body,response){
  if(name==='RecruitInfoRequest')return missing?{}:{hero:{task:{...task}}};
  assert.equal(name,'GotHeroRecruitTaskRequest');assert.equal(response,'GotRecruitTaskResponse');assert.deepEqual(body,{});
  protocol[name].decode(protocol[name].encode(body).finish());writes.push(name);
  if(!stale)task.gotId++;if(timeout)throw Error('超时');
  return protocol[response].decode(protocol[response].encode({gotId:badReply?99:task.gotId,reward:{asset:[]}}).finish());
 }};
 await serviceHeroRecruitRewards(client,config,{player:{worldId},enabled:()=>enabled,report:x=>entries.push(x),scheduler:rewardSchedule(client)});
 return{writes,entries,task};
}
assert.equal((await run()).writes.length,2);
assert.equal((await run({times:199})).writes.length,0);
assert.equal((await run({enabled:false})).writes.length,0);
assert.equal((await run({gotId:2})).writes.length,0);
assert.equal((await run({worldId:2000001})).writes.length,0);
assert.equal((await run({worldId:0})).writes.length,0);
assert.equal((await run({missing:true})).writes.length,0);
assert.equal((await run({gotId:9})).writes.length,0);
for(const option of [{badReply:true},{stale:true},{timeout:true}]){const r=await run(option);assert.equal(r.writes.length,1);assert(r.entries.some(e=>e.ok===false));}
let loopGot=0,loopWrites=0;
const loopClient={connected:true,async request(name){
 if(name==='RecruitInfoRequest')return{hero:{task:{times:200,gotId:loopGot}}};
 assert.equal(name,'GotHeroRecruitTaskRequest');loopWrites++;return{gotId:++loopGot};
}};
await runLoop(loopClient,protocol,{config,player:{worldId:1000001},allowMutate:true,rounds:2,everyMs:1,sleep:async()=>{},isEnabled:key=>key==='heroRecruitRewards'});
assert.equal(loopWrites,1);
console.log('英雄累计招募奖励专项 12/12 通过（真实协议、虚构业务数据，含挂机链路）');

const ticketTests = fs.mkdtempSync(path.join(os.tmpdir(),'cw-hero-ticket-recruit-'));
let caseNumber = 0;
function ticketFixture({ lost = false, level = 1 } = {}) {
  const settings = newAccountSettings();
  settings.heroTickets = { enabled:true,keepTickets:2,dailyLimit:1 };
  const player = { worldId:'1000001',playerId:'9007199254740993' };
  const id = '虚构角色'+(++caseNumber), file = path.join(ticketTests,'usage.json');
  const ledger = createUsageLedger(id,{file});
  const state = { balance:4,times:9,writes:0,entries:[] };
  const client = { connected:true, async request(name, body, response, _timeout, options) {
    if (name === 'OnWaterRequest') return { building:[{ buildingId:'1广播站',level }] };
    if (name === 'AllItemRequest') return { items:[{ itemId:'抽卡券',num:state.balance }] };
    if (name === 'RecruitInfoRequest') return { hero:{ recruitTimes:state.times } };
    assert.equal(name,'RecruitStartRequest'); assert.equal(response,'RecruitStartResponse');
    const wire = protocol[name].decode(protocol[name].encode(body).finish());
    assert.equal(wire.way,2); assert.equal(options.beforeSend(),true); state.writes++;
    if (lost) throw Error('模拟招募结果丢失');
    state.balance--; state.times++;
    return protocol[response].decode(protocol[response].encode({ recruitData:{ recruitTimes:state.times },reward:[{}] }).finish());
  } };
  const context = { player, getSettings:()=>settings, ledger, enabled:()=>true, report:entry=>state.entries.push(entry) };
  return { settings, player, ledger, client, state, context, reopened:()=>createUsageLedger(id,{file}),
    run:(fresh=client,usage=ledger)=>runHeroTicketRecruit(fresh,protocol,{...context,ledger:usage}) };
}
try {
  const f = ticketFixture();
  await runLoop(f.client,protocol,{ config,player:f.player,allowMutate:true,rounds:2,everyMs:1,
    getSettings:()=>f.settings,usageLedger:f.ledger,sleep:async()=>{},isEnabled:()=>false });
  assert.equal(f.state.writes,1); assert.equal(f.state.balance,3);
  assert.equal(f.ledger.confirmedCounters().heroTickets,1);
  f.settings.heroTickets.dailyLimit=5; f.settings.heroTickets.keepTickets=3;
  await f.run(); assert.equal(f.state.writes,1);
  const closed = ticketFixture({level:0});
  await closed.run(); assert.equal(closed.state.writes,0);
  assert.match(closed.state.entries[0].reason,/广播站/);
  const legacyMilitary = ticketFixture();
  legacyMilitary.ledger.confirm(legacyMilitary.ledger.reserve({militaryHeroRecruitCards:1}, {}));
  await legacyMilitary.run(); assert.equal(legacyMilitary.state.writes,0);
  assert.match(legacyMilitary.state.entries[0].reason,/额度已用完/);

  const unknown = ticketFixture({lost:true});
  await unknown.run(); assert.equal(unknown.ledger.pendingCounters().heroTickets,1);
  const reconnected = {...unknown.client}, ledger = unknown.reopened();
  await unknown.run(reconnected,ledger); assert.equal(unknown.state.writes,1);
  assert.equal(hasPendingHeroTicketRecruit(ledger,unknown.player),true);
  assert.equal(hasPendingHeroTicketRecruit(ledger,{...unknown.player,playerId:'2'}),false);
  const guard=createActionGuard(reconnected,()=>unknown.settings,ledger,{player:unknown.player});
  await assert.rejects(guard.before({request:'RecruitStartRequest',body:{way:2}}),/待核对/);
  unknown.state.balance--; unknown.state.times++;
  await unknown.run(reconnected,ledger);
  assert.equal(unknown.state.writes,1); assert.equal(ledger.confirmedCounters().heroTickets,1);

  const legacy = newAccountSettings();
  legacy.loop.dailies=true; legacy.dailies.enabled=true; legacy.schedule.ticketRecruit=true;
  delete legacy.heroTickets;
  const saved = validateSettings(legacy);
  assert.equal(saved.heroTickets.enabled,false);
  assert.equal(nativePreferenceEnabled(saved,'ticketRecruit'),true);
  saved.heroTickets.enabled=true;
  assert.equal(nativePreferenceEnabled(saved,'ticketRecruit'),false);
  console.log('常规英雄招募回归通过（挂机入口、耗券、保留与日限、待确认防重、旧配置）');
} finally {
  const resolved = fs.realpathSync(ticketTests);
  assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));
  assert(path.basename(resolved).startsWith('cw-hero-ticket-recruit-'));
  fs.rmSync(resolved,{recursive:true,force:true});
}

