import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createTestArtifactDirectory } from './test-artifacts.mjs';

const dir = fs.mkdtempSync(path.join(createTestArtifactDirectory('manual-priority-test'),'run-'));
process.env.CW_DATA_DIR = dir;
const {bindConsoleFixtureGuests} = await import('./fixtures/console-guests.mjs');
const {createConsole} = await import('../src/server.mjs');
const {createUsageLedger,defaultSettings,saveAutomationSettings} = await import('../src/automation-settings.mjs');
const {loadProtocol} = await import('../src/proto.mjs');
const {getConfig} = await import('../src/config.mjs');
const {guildTechView} = await import('../src/guild-tech.mjs');
const id = 'manual-priority-fixture';
fs.writeFileSync(path.join(dir,'accounts.json'),JSON.stringify({version:1,activeId:id,accounts:[{
  id,label:'手动优先通道验收',url:'ws://127.0.0.1:1',login:{},automation:{enabled:false,paused:true},
}]}));
await bindConsoleFixtureGuests();
saveAutomationSettings(id,defaultSettings(),{revision:0});
const now = Math.floor(Date.now()/1000), buildingId = '1种子厂', productId = '小麦种子', finishAt = now+90;
const config = getConfig(), season = config.tables.GuildTechCfg.data[0].season;
const techItems = [{itemId:'公会科技点',num:1_000_000},{itemId:'联盟职级科技点',num:1000}];
const stage = 0;
const tech = guildTechView(config,{season,stage,tech:[],items:techItems}).rows
  .find(row => row.canUpgrade && row.itemId === '公会科技点');
assert(tech, '使用当前游戏配置选择可升的科技');
const state = { techLevel:0, techPoints:techItems[0].num, nextFinish:finishAt, accelerators:10, writes:[] };
let allowReadback, allowDebit, releaseRound;
const nextDebit = new Promise(resolve => { allowDebit = resolve; });
const nextBatch = new Promise(resolve => { allowReadback = resolve; });
const round = new Promise(resolve => { releaseRound = resolve; });
const client = Object.assign(new EventEmitter(),{
  connected:true,connectionEpoch:1,protocol:loadProtocol(),stop(){this.connected=false;},
  async interleaveGuildTech(work,{whileCurrent}) { assert(whileCurrent()); return work(); },
  async request(name, body, _response, _timeout, options) {
    if (name==='OnWaterRequest') return {building:[{buildingId,level:7,factory:{
      factoryQ:[{idx:0,productId,finishTime:state.nextFinish}],finishedProducts:[],
    }}],workerOrder:[]};
    if (name==='AllItemRequest') {
      if (state.techLevel===1) await nextDebit;
      return {items:[{itemId:'加速器',num:state.accelerators},{itemId:'公会科技点',num:state.techPoints},{itemId:'联盟职级科技点',num:1000}]};
    }
    if (name==='GuildInfoRequest') return {guild:{guildId:1001}};
    if (name==='GuildTechInfoRequest') return {tech:[{techId:tech.id,level:state.techLevel}]};
    if (name==='SeasonTaskStageRequest') return {stage};
    if (name==='UpgradeGuildTechRequest') {
      assert(options.beforeSend());
      assert.equal(body.techId,tech.id);
      state.writes.push(name);
      state.techLevel = 1;
      return {tech:{techId:tech.id,level:1}};
    }
    assert.fail('隔离验收收到未约定的请求 '+name);
  },
  async sendWatch(name, body, {beforeSend}) {
    assert.equal(name,'SpeedUpFactoryProduceRequest');
    assert(beforeSend());
    state.writes.push(name);
    void nextBatch.then(() => { state.nextFinish = finishAt-70; state.accelerators-=body.speedUp.useNum; });
  },
});
const app = createConsole({port:0});
await app.listen();
const url = 'http://127.0.0.1:'+app.server.address().port;
const stream = new AbortController(), messages = [];
let streamed;
async function until(test) {
  const deadline = Date.now()+5000;
  while (!test()) { assert(Date.now()<deadline,'等不到预期操作状态'); await sleep(10); }
}
const post = (route, body, op) => fetch(url+route,{ method:'POST',signal:AbortSignal.timeout(6000),
  headers:{'Content-Type':'application/json',Origin:url,'x-cw-operation':op},body:JSON.stringify({...body,confirm:true}),
}).then(async response => ({code:response.status,data:await response.json()}));
const seen = (op, wanted) => messages.some(event => event.id===op && event.status===wanted);
try {
  assert((await fetch(url+'/api/settings')).ok);
  const session = app.sessions.get(id), ledger = createUsageLedger(id);
  Object.assign(session,{player:{worldId:2_000_001_001+season*1_000_000,playerId:123,guildId:1001,level:36},client,paused:false,queueTail:round});
  const events = await fetch(url+'/api/events?account='+id+'&journal=1',{signal:stream.signal});
  assert(events.ok);
  streamed = (async () => {
    let buffer = '';
    const decoder = new TextDecoder();
    for await (const chunk of events.body) {
      buffer += decoder.decode(chunk,{stream:true});
      for (;;) {
        const end = buffer.indexOf('\n\n');
        if (end===-1) break;
        const message = buffer.slice(0,end);
        buffer = buffer.slice(end+2);
        const match = /^event: manual-operation\ndata: (.+)$/.exec(message);
        if (match) messages.push(JSON.parse(match[1]));
      }
    }
  })().catch(error => { if (!stream.signal.aborted) throw error; });
  const speedRoute = '/api/world/production-speed-up';
  const quote = {kind:'factory',buildingId,productId,finishAt,index:0,maxCost:2};
  const speedId = 'a'.repeat(32), duplicateId = 'b'.repeat(32);
  const first = post(speedRoute,quote,speedId);
  await until(()=>seen(speedId,'queued') && session.manualPriorityQueue);
  assert.deepEqual(state.writes,[]);
  await session.manualPriorityQueue.checkpoint();
  const sent = await first;
  assert.equal(sent.code,200,sent.data.error);
  assert.equal(sent.data.operation.status,'pending');
  assert.deepEqual(state.writes,['SpeedUpFactoryProduceRequest']);
  assert.equal(Object.keys(ledger.keyRecords({kinds:['baseSpend'],pendingOnly:true})).length,1);

  const duplicate = post(speedRoute,quote,duplicateId);
  await until(()=>seen(duplicateId,'queued'));
  // 检查点最多取一笔。先处理已经排入的回读，再取用户请求。
  for (let checks=0; !seen(duplicateId,'running') && checks<20; checks++) {
    await session.manualPriorityQueue.checkpoint();
    if (!seen(duplicateId,'running')) await sleep(10);
  }
  assert.equal((await duplicate).code,400);
  assert.equal(state.writes.length,1);
  releaseRound();
  allowReadback();
  await until(()=>seen(speedId,'confirmed'));
  assert.equal(state.accelerators,8);
  assert.equal(Object.keys(ledger.keyRecords({kinds:['baseSpend'],pendingOnly:true})).length,0);
  assert.deepEqual(messages.filter(event=>event.id===speedId).map(event=>event.status),['queued','running','pending','confirmed']);

  const techId = 'c'.repeat(32);
  const upgraded = await post('/api/guild/tech/upgrade',{techId:tech.id,expectedLevel:0,maxCost:tech.cost},techId);
  assert.equal(upgraded.code,200,upgraded.data.error);
  assert.equal(upgraded.data.level,1);
  assert.equal(upgraded.data.actualCost,null);
  assert.equal(upgraded.data.operation.status,'confirmed');
  assert.deepEqual(state.writes,['SpeedUpFactoryProduceRequest','UpgradeGuildTechRequest']);
  state.techPoints -= tech.cost;
  allowDebit();
  await until(()=>messages.some(event=>event.id===techId && event.message.includes('实扣 '+tech.cost+' ')));
  assert.equal(ledger.confirmedCounters().guildTechPoints,tech.cost);
  console.log('手动优先专项通过：挂机让位、等待核验时防重、同一笔结果续接、科技等级先返回且实扣随后确认');
} finally {
  allowReadback(); allowDebit(); releaseRound(); stream.abort();
  await streamed;
  app.server.closeAllConnections();
  await app.close();
}
