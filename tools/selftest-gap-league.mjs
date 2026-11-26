import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import{loadProtocol}from '../src/proto.mjs';import{defaultSettings,createUsageLedger}from '../src/automation-settings.mjs';import{automationWireId}from '../src/automation-policy.mjs';import{readLeagueBattles,readPendingLeagueFights,serviceLeagueBattles}from '../src/league-battles.mjs';
const p=loadProtocol(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-gap-league-'));let total=0;async function test(name,fn){await fn();console.log('通过：'+name);total++;}
function setup(){const now=Math.floor(Date.UTC(2026,10,10,4)/1000),settings=defaultSettings(),player={level:50,playerId:'9007199254740993',worldId:'2002001001'},other='9007199254740995';Object.assign(settings.leagueBattle,{enabled:true,dailyLimit:2});const me={rank:1,playerId:automationWireId(player.playerId),nickname:'我',score:1000,power:1000,worldId:automationWireId(player.worldId),avatar:{},title:0};let info={settleTime:now+10000,mine:me,roomDan:1,ownFormations:[{index:0,heroPositions:[]}]},rivals={refreshTimes:1,rivals:[{playerId:automationWireId(other),nickname:'对手',score:2000,power:800,worldId:automationWireId('2002001002'),avatar:{}}]},points=4,writes=[],reports=[],mode='',hook=null;
const encode=(name,value)=>p[name].decode(p[name].encode(value).finish());const client={connected:true,serverClockOffsetMs:now*1000-Date.now(),request:async(name,body={},response=name.replace(/Request$/,'Response'),timeout,opts)=>{if(name==='LeagueInfoRequest')return encode(response,info);if(name==='AllResourceRequest')return{list:[{res:6,amount:points}]};if(name==='LeagueRefreshRivalRequest'&&!body.isRefresh)return encode(response,rivals);hook?.();if(opts?.beforeSend)assert.equal(opts.beforeSend(),true);writes.push(name);if(mode==='unknown')throw new Error('未知');if(mode==='reject')throw Object.assign(new Error('拒绝'),{prompt:{prompt:1},request:name});if(name==='LeagueRefreshRivalRequest'){rivals.refreshTimes++;return encode(response,rivals);}if(name==='LeagueFightRequest'){p[name].decode(p[name].encode(body).finish());points--;return encode(response,{lPlayer:{playerId:me.playerId,worldId:me.worldId,nickname:'我',avatar:{},score:1000,finalScore:1010},rPlayer:{playerId:automationWireId(other),worldId:automationWireId('2002001002'),nickname:'对手',avatar:{},score:2000,finalScore:1990},win:1,records:[]});}throw new Error('未声明请求 '+name);}};
const config={tables:{ModuleOpenCfg:{data:[{moduleId:'跨服积分赛',playerLevel:36}]},LeagueDanCfg:{data:[{dan:1,teamCount:1}]}}},ledger=createUsageLedger('qa',{file:path.join(dir,Math.random()+'.json')});return{config,settings,player,other,info,rivals,writes,reports,ledger,client,mode:v=>mode=v,hook:v=>hook=v,points:v=>points=v,run:()=>serviceLeagueBattles(client,config,{player,getSettings:()=>settings,ledger,enabled:()=>true,report:x=>reports.push(x)})};}
await test('精确双方ID、比例、已有券扣减与日限',async()=>{const f=setup();await f.run();await f.run();await f.run();assert.equal(f.writes.length,2);assert.equal(f.ledger.snapshot().counters.leagueFights,2);assert(f.reports.some(r=>r.status==='confirmed'));assert.equal(f.reports.at(-1).reason,'跨服积分赛今日挑战次数已用完（2/2）');});
await test('保留券、不完整编队或过强对手不挑战',async()=>{const f=setup();f.settings.leagueBattle.keepPoints=4;await f.run();assert.equal(f.writes.length,0);f.settings.leagueBattle.keepPoints=0;f.info.ownFormations=[];await f.run();assert.equal(f.writes.length,0);const g=setup();g.rivals.rivals[0].power=2000;await g.run();assert.equal(g.writes.length,0);});
await test('免费档可刷新一次，付费档即使开关打开也不发',async()=>{const f=setup();f.rivals.rivals[0].power=2000;Object.assign(f.settings.leagueBattle,{freeRefresh:true,refreshDailyLimit:10});await f.run();await f.run();assert.deepEqual(f.writes,['LeagueRefreshRivalRequest']);assert.equal(f.ledger.snapshot().counters.leagueFreeRefresh,1);});
await test('未知战斗保留额度并阻止下一次挑战',async()=>{const f=setup();const base=f.client.request;f.client.request=async(name,...args)=>name==='LeagueReportListRequest'?{reports:[]}:base(name,...args);f.mode('unknown');await f.run();f.mode('');await f.run();assert.deepEqual(f.writes,['LeagueFightRequest']);assert.equal(f.ledger.snapshot().counters.leagueFights,1);});
await test('读取门后撤销不发，明确拒绝释放当日次数',async()=>{const f=setup();f.hook(()=>f.settings.leagueBattle={...f.settings.leagueBattle});await f.run();assert.equal(f.writes.length,0);assert.equal(f.ledger.snapshot().counters.leagueFights,0);const g=setup();g.mode('reject');await g.run();assert.equal(g.ledger.snapshot().counters.leagueFights,0);});
await test('非开放时段不匹配、不花券',async()=>{const f=setup();f.client.serverClockOffsetMs-=8*3600000;await f.run();assert.equal(f.writes.length,0);});

const REPORT_ID = '9007199254741201';
function historicalFight(f, { ageDays = 2, suffix = 0, details = {} } = {}) {
  const now = Date.UTC(2026, 10, 14, 4);
  const recordedAt = now - ageDays * 86400_000, recordedSecond = recordedAt / 1000;
  const settle = now / 1000 + 36 * 3600;
  f.info.settleTime = settle;
  const scope = 'league:' + f.player.worldId + ':' + f.player.playerId + ':' + settle;
  const key = scope + ':fight:' + Math.floor((recordedSecond + 28800) / 86400) + ':' + suffix;
  let at = recordedAt;
  const ledger = createUsageLedger('history', { file: path.join(dir, Math.random() + '.json'), now: () => at });
  ledger.reserve({ leagueFights: 1 }, { leagueFights: 10 }, {}, { uniqueKey: key,
    details: { scope, target: f.other, kind: 'fight', points: 1, ...details } });
  at = now;
  f.client.serverClockOffsetMs = now - Date.now();
  return { ledger, key, recordedSecond };
}
function useReports(f, response, { fail = false, profile = { nickname: '原对手', worldId: 2002001002, power: 800 } } = {}) {
  const base = f.client.request, reads = [];
  f.client.request = async (name, body, ...args) => {
    reads.push(name);
    if (name === 'LeagueReportListRequest') {
      assert.deepEqual(body, {});
      if (fail) throw new Error('模拟战报超时');
      return p.LeagueReportListResponse.decode(p.LeagueReportListResponse.encode({ reports: response }).finish());
    }
    if (name === 'OtherPlayerInfoRequest') {
      assert.deepEqual(body.playerId, automationWireId(f.other));
      return p.OtherPlayerInfoResponse.decode(p.OtherPlayerInfoResponse.encode(profile).finish());
    }
    return base(name, body, ...args);
  };
  return reads;
}
const reportAt = (sec, extras = {}) => ({ fightTime: sec + 2, isAttack: true, win: 2, rvName: '原对手',
  rvWorldId: 2002001002, rvPower: 800, records: [{ reportId: automationWireId(REPORT_ID) }], ...extras });
const reconcile = (f, ledger) => serviceLeagueBattles(f.client, { tables: {} }, {
  player: f.player, getSettings: () => f.settings, ledger, enabled: () => true, report: row => f.reports.push(row),
});

await test('旧挑战只读识别原战报，预览保留账本，结算只解除原日占用', async () => {
  const f = setup(), { ledger, key, recordedSecond } = historicalFight(f);
  const reads = useReports(f, [reportAt(recordedSecond)]);
  const pending = await readPendingLeagueFights(f.client, f.player, ledger);
  assert.equal(pending.length, 1);
  assert.match(pending[0].text, /战报已核实，未获胜/);
  assert.equal(ledger.keyRecords()[key].confirmed, false);
  assert.equal(ledger.pendingCounters().leagueFights, 1);
  await reconcile(f, ledger);
  assert.equal(ledger.keyRecords()[key].confirmed, true);
  assert.deepEqual(ledger.keyRecords()[key].details.settledReportIds, [REPORT_ID]);
  assert.equal(ledger.pendingCounters().leagueFights, undefined);
  assert.equal(ledger.snapshot().counters.leagueFights, undefined);
  assert.equal(ledger.confirmedCounters().leagueFights, undefined);
  assert.equal(f.writes.length, 0);
  assert.deepEqual(reads, ['LeagueReportListRequest', 'OtherPlayerInfoRequest', 'LeagueReportListRequest', 'OtherPlayerInfoRequest']);
});
await test('缺战报、金额变化、相似对手、重复战报或超时都不能解除拦截', async () => {
  const scenarios = [
    { result: sec => [reportAt(sec, { isAttack: false }), reportAt(sec - 60)], reason: /没有该时段/ },
    { result: sec => [reportAt(sec, { rvWorldId: 2002001102 })], reason: /与原对手资料或回包编号不匹配/ },
    { result: sec => [reportAt(sec), reportAt(sec, { records: [{ reportId: automationWireId('9007199254741202') }] })], reason: /多份匹配战报/ },
    { result: sec => [reportAt(sec, { win: undefined })], reason: /缺少可核对的编号或胜负/ },
    { result: () => [], reason: /读取游戏战报失败/, fail: true },
  ];
  for (const { result, reason, fail } of scenarios) {
    const f = setup(), { ledger, key, recordedSecond } = historicalFight(f, { ageDays: 0 });
    const reads = useReports(f, result(recordedSecond), { fail });
    f.points(0);
    await reconcile(f, ledger);
    assert.equal(f.reports.at(-1).status, 'pending');
    assert.match(f.reports.at(-1).reason, reason);
    assert.equal(ledger.keyRecords()[key].confirmed, false);
    assert.equal(ledger.pendingCounters().leagueFights, 1);
    assert(!reads.includes('LeagueRefreshRivalRequest'));
    assert.equal(f.writes.length, 0);
  }
});
await test('回包战报编号优先，当天核对后仍占用原本的今日挑战额度', async () => {
  const f = setup();
  const { ledger, key, recordedSecond } = historicalFight(f, { ageDays: 0, details: { receiptIds: [REPORT_ID], receiptWin: 1 } });
  const reads = useReports(f, [reportAt(recordedSecond + 90, { win: 1, rvName: '战斗时的名字' })]);
  await reconcile(f, ledger);
  assert.equal(ledger.keyRecords()[key].confirmed, true);
  assert.equal(ledger.snapshot().counters.leagueFights, 1);
  assert.equal(ledger.confirmedCounters().leagueFights, 1);
  assert.deepEqual(reads, ['LeagueReportListRequest']);
  assert.equal(f.writes.length, 0);
});

await test('跨日未知记录保留，今日候选避开原对手，日限仍按今天计', async () => {
 const f=setup(), {ledger,key,recordedSecond}=historicalFight(f);
 useReports(f,[]);
 const entries=await readPendingLeagueFights(f.client,f.player,ledger);
 assert.equal(entries[0].historical,true);
 const alternate={...f.rivals.rivals[0],playerId:automationWireId('9007199254741101'),nickname:'新对手'};
 f.rivals.rivals.push(alternate);
 const plan=await readLeagueBattles(f.client,f.config,f.player,f.settings.leagueBattle,entries.map(e=>e.details.target));
 assert.equal(plan.actions.length,1);
 assert.equal(plan.actions[0].playerId,'9007199254741101');
 assert.equal(ledger.keyRecords()[key].confirmed,false);
 assert.equal(ledger.pendingCounters().leagueFights,1);
 assert.equal(ledger.snapshot().counters.leagueFights,undefined);
 assert.equal(f.writes.length,0);
 const request=f.client.request;
 f.client.request=async(name,body,...args)=>{
  const reply=await request(name,body,...args);
  if(name==='LeagueFightRequest'){
   assert.deepEqual(body.playerId,alternate.playerId);
   reply.rPlayer.playerId=alternate.playerId;
  }
  return reply;
 };
 await serviceLeagueBattles(f.client,f.config,{player:f.player,getSettings:()=>f.settings,ledger,enabled:()=>true,report:row=>f.reports.push(row)});
 assert.deepEqual(f.writes,['LeagueFightRequest']);
 assert.equal(ledger.keyRecords()[key].confirmed,false);
 assert.equal(ledger.confirmedCounters().leagueFights,1);
 assert.equal(ledger.snapshot().counters.leagueFights,1);
});
await test('只读概况显示段位、积分、券余量和可领战令，无需匹配或领奖', async () => {
  const f=setup(), base=f.client.request, reads=[];
  Object.assign(f.info,{predictDan:2,bonusItemNum:12});
  f.config.tables.LeagueDanCfg.data[0].name='青铜';
  f.config.tables.LeagueDanCfg.data.push({dan:2,teamCount:1,name:'白银'});
  f.config.tables.LeaguePassCfg={data:[{dan:1,reqScore:5,rwdId:1,freeReward:[1]},
    {dan:1,reqScore:10,rwdId:2,freeReward:[1]},{dan:2,reqScore:5,rwdId:3,freeReward:[1]}]};
  f.client.request=async(name,...args)=>{
    reads.push(name);
    if(name==='LeagueBattlePassInfoRequest')return {score:12,got:[{id:1,freeGot:true}],activePay:false};
    return base(name,...args);
  };
  const before=JSON.stringify(f.ledger.keyRecords());
  let state=await readLeagueBattles(f.client,f.config,f.player,f.settings.leagueBattle,[],{preview:true,omitRivals:true});
  assert.deepEqual(state.actions,[]);
  assert.deepEqual(state.overview,{roomDan:'青铜',predictDan:'白银',rank:1,score:1000,tickets:4,collect:12,passScore:12,claimableTiers:1});
  assert.deepEqual(reads,['LeagueInfoRequest','AllResourceRequest','LeagueBattlePassInfoRequest']);
  assert.deepEqual(f.writes,[]);
  assert.equal(JSON.stringify(f.ledger.keyRecords()),before);
});
console.log(total+'组积分赛专项通过');
