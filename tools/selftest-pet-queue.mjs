// 海兽队列回归：实际协议编解码的受控数据，不连接真实游戏。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createTestArtifactDirectory } from './test-artifacts.mjs';
import { EventEmitter } from 'node:events';
import { getConfig } from '../src/config.mjs';
import { loadProtocol } from '../src/proto.mjs';
import { createUsageLedger, defaultSettings, validateSettings } from '../src/automation-settings.mjs';
import { planBaseAutomation, runBaseAutomation } from '../src/base-automation.mjs';
import { createActionGuard, pendingBaseMaterialSpends, reconcileTrackedSpends } from '../src/automation-policy.mjs';
import { factoryPendingReason, syncProductionAfterHandoff } from '../src/factory-recovery.mjs';
import { describeLogError } from '../src/log-errors.mjs';
const config = getConfig(), protocol = loadProtocol(), results = [];
const fixtureDir = createTestArtifactDirectory('pet-queue');
let fixtureId = 0;
function fixture() {
  const settings = defaultSettings(); settings.loop.world = true; settings.loop.dailies = false; settings.events.enabled = false;
  const player = { playerId: 29, worldId: 1002001, level: 36 };
  const ledger = createUsageLedger('fixture-' + ++fixtureId, { file: path.join(fixtureDir, 'usage.json') });
  Object.assign(settings.pet, { enabled: true, claim: true, breed: true, species: ['1'], quality: 'BLUE', universal: false, feed: false, advance: false });
  const recipe = config.tables.PetBreedCfg.data.find(r => r.spId === 1 && r.quality === 'BLUE');
  const stock = new Map(recipe.cost.map(([id]) => [id, 1000000]));
  const room = { buildingId: '1宠物培育室', type: '宠物培育室', level: 3, petBreed: { maxQLength: 3, breedQ: [], maturePets: [] } };
  const noise = { buildingId: '5农田', type: '农田', level: 1, petBreed: { maxQLength: 3, breedQ: [], maturePets: [] } };
  const buildings = [noise, room], client = new EventEmitter(); client.connected = true; client.writes = [];
  client.request = async (name, body = {}) => {
    await client.beforeRead?.(name);
    let value;
    if (name === 'OnWaterRequest') value = { building: buildings.map(b => ({ ...b, petBreed: { ...b.petBreed,
      breedQ: b.petBreed.breedQ.map(job => ({ petId: '蓝宠物1', startTime: 1, finishTime: 999999999, ...job })),
      maturePets: b.petBreed.maturePets.map(pet => typeof pet === 'string' ? { petId: pet, star: 1 } : pet) } })) };
    else if (name === 'AllItemRequest') value = { items: [...stock].filter(([id]) => id !== 'GOLD').map(([itemId, num]) => ({ itemId, num })) };
    else if (name === 'AllResourceRequest') value = { list: [{ res: 3, amount: stock.get('GOLD') || 1000000 }] };
    else throw new Error('夹具禁止请求：' + name);
    const type = protocol[name.replace(/Request$/, 'Response')]; return type.decode(type.encode(value).finish());
  };
  client.sendWatch = async (name, body, { beforeSend } = {}) => {
    if (beforeSend && beforeSend() !== true) throw Object.assign(Error('未发送'), { notSent: true });
    protocol[name].decode(protocol[name].encode(body).finish()); client.writes.push(name);
    if (client.onSend) return client.onSend(name, body);
    if (name === 'GetMaturePetRequest') room.petBreed.maturePets = [];
    else if (name === 'PetBreedRequest') room.petBreed.breedQ.push({ idx: 1, petId: body.petId, finishTime: Math.floor(Date.now()/1000) + 3600, feedRequirements: [] });
    else throw new Error('夹具禁止发送：' + name);
  };
  const plan = (usage = {}) => planBaseAutomation({ now: Math.floor(Date.now()/1000), player, world: { buildings, stock, factories: [], stockCap: 1000000 }, notes: [], choices: [], pets: [], raids: [] }, config, settings, usage);
  const run = (p = plan(), options = {}) => runBaseAutomation(client, protocol, config, p, { getSettings: () => settings, player, ledger, ...options });
  return { settings, stock, room, noise, buildings, client, plan, run, ledger, player };
}

function feedingFixture() {
  const f = fixture(), now = Math.floor(Date.now() / 1000);
  Object.assign(f.settings.pet, { breed:false, claim:false, feed:true });
  f.stock.set('木材', 20);
  const job = { idx:2, petId:'蓝宠物1', startTime:now - 60, finishTime:now + 3600,
    feedRequirements:[{ type:0, id:'木材', num:2 }] };
  f.room.petBreed.breedQ.push(job);
  f.client.onSend = () => {};
  const ready = async () => {
    const [result] = await f.run();
    assert.equal(result.status, 'unknown');
    assert.deepEqual(f.client.writes, ['PetFeedRequest']);
    return pendingBaseMaterialSpends(f.ledger, f.player)[0];
  };
  return { ...f, job, ready, sync:() => syncProductionAfterHandoff(f.client, f.player, f.ledger) };
}
async function check(name, fn) { try { await fn(); results.push({ name, passed: true }); console.log('通过：'+name); } catch(e) { results.push({ name, passed: false, error: e.stack }); console.error('失败：'+name+'\n'+e.stack); } }
await check('民居农田空字段不冒充培育空位，真实3/3满队列只等待', async()=>{
  const f=fixture(); f.room.petBreed.breedQ=[{idx:1},{idx:2},{idx:3}]; assert.equal(f.plan().actions.length,0); assert.match(f.plan().notes.join(' '),/队列已满（3\/3）/); await f.run(); assert.equal(f.client.writes.length,0);
  f.buildings.splice(1,1); assert.equal(f.plan().actions.length,0);
});
await check('最大长度不越过等级已解锁容量，状态不全不培育',()=>{
  const f=fixture(); f.room.level=1; f.room.petBreed.breedQ=[{idx:1}]; assert.equal(f.plan().actions.length,0);
  f.room.petBreed.breedQ=[]; delete f.room.petBreed.maxQLength; assert.equal(f.plan().actions.length,0);
});
await check('已到时间但仍占队列时等待，服务端转为待领取后先领再续',async()=>{
  const f=fixture(); f.room.petBreed.breedQ=[1,2,3].map(idx=>({idx,finishTime:1})); assert.equal(f.plan().actions.length,0);
  f.room.petBreed.breedQ=[]; f.room.petBreed.maturePets=['蓝宠物1']; assert.deepEqual(f.plan().actions.map(a=>a.kind),['petClaim']);
  const claim=await f.run(); assert.equal(claim[0].ok,true,JSON.stringify(claim)); assert.deepEqual(f.plan().actions.map(a=>a.kind),['petBreed']);
  assert.equal((await f.run())[0].ok,true); assert.deepEqual(f.client.writes,['GetMaturePetRequest','PetBreedRequest']);
});
await check('关闭自动领取时保留待领海兽，不继续下单',async()=>{
  const f=fixture(); f.settings.pet.claim=false; f.room.petBreed.maturePets=['蓝宠物1']; await f.run(); assert.equal(f.client.writes.length,0); assert.match(f.plan().notes.join(' '),/自动领取已关闭/);
});
await check('发送前队列已满或出现待领时拦截旧计划',async()=>{
  for(const mature of [false,true]){const f=fixture(),p=f.plan(); if(mature) f.room.petBreed.maturePets=['蓝宠物1']; else f.room.petBreed.breedQ=[{idx:1},{idx:2},{idx:3}]; const r=await f.run(p); assert.equal(f.client.writes.length,0); assert.equal(r[0].skipped,true,JSON.stringify(r));}
});
await check('领取没有确认时不续单，普通建筑伪变化不能当操作成功',async()=>{
  const f=fixture(); f.room.petBreed.maturePets=['蓝宠物1']; f.client.onSend=()=>{}; assert.equal((await f.run())[0].ok,false); assert(!f.plan().actions.some(a=>a.kind==='petBreed'));
  const g=fixture(); g.client.onSend=()=>{g.noise.petBreed.breedQ=[{idx:1}];}; assert.equal((await g.run())[0].ok,false);
});
await check('复核期间暂停或关闭开关时不发请求',async()=>{
  const f=fixture(); f.client.beforeRead=name=>{if(name==='OnWaterRequest')f.settings.pet.breed=false;}; await f.run(); assert.equal(f.client.writes.length,0);
  const g=fixture(); await g.run(g.plan(),{enabled:()=>false}); assert.equal(g.client.writes.length,0);
});
await check('培育队列满提示明确且不改原始错误',()=>{
  const raw='server prompt: breed queue full'; assert.match(describeLogError(raw).message,/海兽培育队列已满/); assert.equal(raw,'server prompt: breed queue full');
});

await check('投喂身份、计时或用料变化，发送前终止且不占用材料', async () => {
  for (const change of [
    f => { f.job.startTime++; },
    f => { f.job.feedRequirements[0].num++; },
    f => { f.room.petBreed.breedQ.push({ ...f.job, petId:'其他海兽' }); },
  ]) {
    const f = feedingFixture(), plan = f.plan();
    change(f);
    const [result] = await f.run(plan);
    assert.equal(result.skipped, true);
    assert.deepEqual(f.client.writes, []);
    assert.equal(f.ledger.snapshot().uncertain, 0);
  }
});

await check('普通投喂未知只阻塞共用材料，重新托管完整回读后归档', async () => {
  const f = feedingFixture();
  const diagnostics = [];
  f.client.on('pet-feed-check', detail => diagnostics.push(detail.reason));
  const [key] = await f.ready();
  const order = { request:'StartFactoryProduceRequest', kind:'startProduce', body:{ buildingId:'1食品厂', productId:'面板' },
    costs:[{ id:'木材', num:1 }] };
  assert.match(factoryPendingReason(order, f.ledger, f.player), /投喂材料待确认.*暂停托管后恢复/);
  assert.equal(factoryPendingReason({ ...order, costs:[{ id:'石头', num:1 }] }, f.ledger, f.player), '');
  await reconcileTrackedSpends(f.client, f.player, f.ledger);
  assert.equal(diagnostics.length, 1);
  assert.equal(f.ledger.snapshot().uncertain, 1);

  f.room.petBreed.breedQ[0] = { ...f.job, petId:'新的培育目标' };
  await reconcileTrackedSpends(f.client, f.player, f.ledger);
  assert.match(diagnostics.at(-1), /其他培育任务/);
  assert.equal(await f.sync(), 1);
  const archive = f.ledger.keyRecords()[key];
  assert.equal(archive.confirmed, false);
  assert.equal(archive.details.kind, 'petFeedRebased');
  assert.equal(archive.details.outcome, 'unknown');
  assert.equal(archive.details.snapshot.stock.木材, 20);
  assert.equal(factoryPendingReason(order, f.ledger, f.player), '');
  assert.deepEqual(f.ledger.confirmedCounters(), {});
  assert.deepEqual(f.client.writes, ['PetFeedRequest']);
});

await check('目标已缩时照常确认，旧队列消失不能据此判为成功', async () => {
  const f = feedingFixture();
  f.client.onSend = () => { f.job.finishTime -= 60; f.stock.set('木材',18); };
  const [result] = await f.run();
  assert.equal(result.status, 'confirmed');
  assert.equal(f.ledger.snapshot().uncertain, 0);
  const g = feedingFixture(), [key] = await g.ready();
  g.room.petBreed.breedQ = [];
  await reconcileTrackedSpends(g.client, g.player, g.ledger);
  assert.equal(g.ledger.keyRecords()[key].confirmed, false);
  assert.equal(await g.sync(), 1);
  assert.equal(g.ledger.keyRecords()[key].details.outcome, 'unknown');
});

await check('培育室、待领取海兽、库存缺失或连接与占用变化时保留记录', async () => {
  for (const type of ['room', 'queue', 'mature', 'stock', 'epoch', 'newHold']) {
    const f = feedingFixture(), [key, record] = await f.ready();
    const request = f.client.request;
    f.client.request = async (...args) => {
      const data = await request(...args);
      if (args[0] === 'OnWaterRequest') {
        const room = data.building.find(row => row.buildingId === f.room.buildingId);
        if (type === 'room') data.building = data.building.filter(row => row !== room);
        if (type === 'queue') delete room.petBreed.breedQ;
        if (type === 'mature') delete room.petBreed.maturePets;
      } else if (args[0] === 'AllItemRequest') {
        if (type === 'stock') return {};
        if (type === 'epoch') f.client.connectionEpoch = 2;
        if (type === 'newHold') f.ledger.reserve({}, {}, {}, { uniqueKey:'new-feed', details:record.details });
      }
      return data;
    };
    await assert.rejects(f.sync());
    assert.equal(f.ledger.keyRecords()[key].details.kind, 'baseSpend');
    assert.deepEqual(f.client.writes, ['PetFeedRequest']);
  }
});

await check('金币、钻石、有次数预算和其他角色的投喂占用仍受保护', async () => {
  const f = feedingFixture(), [,record] = await f.ready();
  for (const [id, counters, materials, role] of [
    ['gold', {}, ['GOLD'], f.player],
    ['diamond', { diamonds: 4 }, ['RUBY'], f.player],
    ['budget', { petBreedStarts: 1 }, ['木材'], f.player],
    ['other-role', {}, ['木材'], { ...f.player, playerId: 30 }],
  ]) {
    f.ledger.reserve(counters, {}, {}, { uniqueKey:id, details:{ ...record.details, materials,
      playerId:String(role.playerId), worldId:String(role.worldId) } });
  }
  assert.equal(await f.sync(), 1);
  assert.equal(f.ledger.snapshot().uncertain, 4);
  assert.deepEqual(f.ledger.pendingCounters(), { diamonds:4, petBreedStarts:1 });
  assert.equal(f.ledger.keyRecords().gold.details.kind, 'baseSpend');
  assert.equal(f.ledger.keyRecords()['other-role'].details.kind, 'baseSpend');
  const order = { request:'StartFactoryProduceRequest', body:{ buildingId:'1食品厂' }, costs:[{ id:'木材', num:1 }] };
  assert.doesNotMatch(factoryPendingReason(order, f.ledger, f.player), /暂停托管/);
});

await check('缺少角色账本时禁止发送投喂', async () => {
  const f = feedingFixture(), step = f.plan().actions.find(row => row.kind === 'petFeed');
  await assert.rejects(createActionGuard(f.client, () => f.settings, null).before(step), /角色或用量记录/);
  assert.deepEqual(f.client.writes, []);
});
await check('培育上限兼容旧配置，计入确认的次数和金币，旧计划不能超过上限', async () => {
  const f = fixture(), dir = createTestArtifactDirectory('pet-daily-limit');
  const player = { playerId: 29, worldId: 1002001, level: 36 };
  const ledger = createUsageLedger('confirmed', { file: path.join(dir, 'usage.json') });
  delete f.settings.pet.dailyLimit;
  assert.equal(validateSettings(f.settings).pet.dailyLimit, 0);
  f.settings.pet.dailyLimit = 1;
  const plan = f.plan();
  const gold = plan.actions[0].costs.find(item => item.id === 'GOLD').num;
  assert.equal((await f.run(plan, { player, ledger }))[0].ok, true);
  assert.deepEqual(ledger.confirmedCounters(), { petBreedStarts: 1, petBreedGold: gold });
  f.room.petBreed.breedQ = [];
  assert.equal(f.plan(ledger.snapshot()).actions.length, 0);
  assert.equal((await f.run(plan, { player, ledger }))[0].skipped, true);
  assert.equal(f.client.writes.length, 1);

  const pending = createUsageLedger('pending', { file: path.join(dir, 'usage.json') });
  f.client.onSend = () => {};
  assert.equal((await f.run(plan, { player, ledger: pending }))[0].status, 'unknown');
  assert.equal(pending.snapshot().counters.petBreedStarts, 1);
  assert.deepEqual(pending.confirmedCounters(), {});
});
const report={at:new Date().toISOString(),kind:'实际协议的受控海兽队列回归，无真实游戏操作',total:results.length,passed:results.filter(r=>r.passed).length,results};
const reportFile = path.join(fixtureDir, 'pet-queue-test-result.json');
fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
console.log('测试报告：' + reportFile);
console.log(`${report.passed}/${report.total}通过`); if(report.passed!==report.total) process.exitCode=1;
