import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { readRoundSnapshot, withRoundSnapshots } from '../src/automation-round-snapshots.mjs';
import { newAccountSettings } from '../src/automation-settings.mjs';
import { surveyWorld } from '../src/world.mjs';
import { surveyBaseAutomation } from '../src/base-automation.mjs';
import { fishOnce } from '../src/fishing.mjs';
import { readProductionHeroes } from '../src/production-timing.mjs';

const water = 'OnWaterRequest', bag = 'AllItemRequest', heroes = 'AllHeroRequest';
class Fixture extends EventEmitter {
  connected = true;
  connectionEpoch = 1;
  pending = [];
  watchers = [];
  fish = 10;
  heroLevel = 1;
  calls = [];
  changeWhileReading = false;
  failNext = false;
  malformed = false;
  count(name) { return this.calls.filter(call => call === name).length; }
  async request(name, body, responseName = name.replace(/Request$/, 'Response')) {
    this.calls.push(name);
    this.emit('frame', { dir:'out', name });
    let reply;
    if (name === bag) {
      if (this.failNext) { this.failNext = false; throw Error('受控读取失败'); }
      reply = this.malformed ? {} : { items:[{ itemId:'鱼', num:this.fish }] };
      if (this.changeWhileReading) {
        this.changeWhileReading = false;
        this.fish++;
        this.emit('message', { name:'SCUpdateItem' });
      }
    } else if (name === water) {
      reply = { building:[{ buildingId:'1钓鱼椅', level:1 }], workerOrder:[], fishingLevel:{ level:1 } };
    } else if (name === 'GameEffectRequest') {
      reply = { effects:[{ id:16, value:20 }] };
    } else if (name === 'AllPetRequest') {
      reply = { pets:[] };
    } else if (name === heroes) {
      reply = { heroes:[{ heroId:'fixtureHero', level:this.heroLevel }] };
    } else if (name === 'MuseumInfoRequest') {
      reply = { exhibitions:[], exploreStages:[] };
    } else if (name === 'HeroLevelUpRequest') {
      this.heroLevel++;
      reply = { accepted:true };
    } else if (name === 'StartFactoryProduceRequest') {
      this.fish--;
      reply = { accepted:true };
    } else throw Error('没有隔离回执 ' + name);
    this.emit('message', { name:responseName, body:reply });
    return reply;
  }
}

const client = new Fixture(), other = new Fixture();
other.fish = 15;
const stock = async (target = client) => (await readRoundSnapshot(target, bag)).items[0].num;
await withRoundSnapshots(client, async () => {
  assert.equal(await stock(), 10);
  assert.equal(await stock(), 10);
  assert.equal(client.count(bag), 1);
  assert.equal(await stock(other), 15);
  assert.equal(await stock(other), 15);
  assert.equal(other.count(bag), 2, '不能借用另一账号的轮次');
  client.fish = 12;
  client.emit('message', { name:'SCUpdateItem' });
  assert.equal(await stock(), 12);
  assert.equal(client.count(bag), 2, '库存推送后重读');
  await client.request('StartFactoryProduceRequest', {});
  assert.equal(await stock(), 11);
  assert.equal(client.count(bag), 3, '写操作不依赖推送也应使快照失效');
  client.fish = 9;
  assert.equal((await readRoundSnapshot(client, bag, 8000, { fresh:true })).items[0].num, 9);
  assert.equal(await stock(), 9);
  assert.equal(client.count(bag), 4, '强制回读发包一次，可作为之后的规划快照');
  client.fish = 8;
  await client.request(bag, {});
  assert.equal(await stock(), 8, '不得盖过同连接的其他新回执');
  assert.equal(client.count(bag), 6);
});
assert.equal(client.listenerCount('frame'), 0);
await withRoundSnapshots(client, stock.bind(null,client));
assert.equal(client.count(bag), 7, '新轮不能沿用旧轮');

await withRoundSnapshots(client, async () => {
  client.changeWhileReading = true;
  assert.equal(await stock(), 8);
  assert.equal(await stock(), 9, '与状态推送交错的在途回包不进入复用');
  client.watchers.push({ name:'StartFactoryProduceRequest' });
  client.fish = 7;
  assert.equal(await stock(), 7, '静默写操作尚未结算时不复用');
  client.watchers.length = 0;
  client.pending.push({ name:'StartFactoryProduceRequest' });
  client.fish = 6;
  assert.equal(await stock(), 6, '尚未确认的写操作不复用');
  client.pending.length = 0;
  assert.equal(await stock(), 6, '在途操作结束后也不能恢复旧值');
  client.readGate = Promise.resolve();
  client.fish = 4;
  assert.equal(await stock(), 4, '安全时隙内仍直接请求');
  client.readGate = null;
  client.connectionEpoch++;
  client.fish = 5;
  assert.equal(await stock(), 5, '旧连接上下文不复用');
  client.fish = 4;
  assert.equal(await stock(), 4, '重连后的首次规划从新轮开始缓存');
});
await withRoundSnapshots(client, async () => {
  assert.equal(await stock(), 4);
  client.failNext = true;
  await assert.rejects(readRoundSnapshot(client, bag, undefined, { fresh:true }), /受控读取失败/);
  client.fish = 3;
  assert.equal(await stock(), 3, '失败后不退回旧回执');
  client.malformed = true;
  client.emit('message', { name:'SCUpdateWaterBuilding' });
  assert.deepEqual(await readRoundSnapshot(client, bag), {});
  client.malformed = false;
  assert.equal(await stock(), 3, '不完整回包不缓存');
  client.fish = 2;
  await wait(2040);
  assert.equal(await stock(), 2, '同一轮内也不能无期限复用');
});
await assert.rejects(withRoundSnapshots(client, async () => { throw Error('离开轮次'); }), /离开轮次/);
assert.equal(client.listenerCount('message'), 0);
await withRoundSnapshots(client, async () => {
  client.serverClockOffsetMs = Date.parse('2026-12-06T23:59:59+08:00') - Date.now();
  assert.equal(await stock(), 2);
  client.fish = 1;
  client.serverClockOffsetMs = Date.parse('2026-12-07T00:00:01+08:00') - Date.now();
  assert.equal(await stock(), 1, '不能沿用跨日的库存或次数');
});
await withRoundSnapshots(client, async () => {
  const level = async () => (await readRoundSnapshot(client, heroes)).heroes[0].level;
  assert.equal(await level(), 1);
  assert.equal(await level(), 1);
  assert.equal(client.count(heroes), 1);
  client.heroLevel = 2;
  client.emit('message', { name:'SCUpdateHero' });
  assert.equal(await level(), 2);
  await client.request('HeroLevelUpRequest', {});
  assert.equal(await level(), 3, '英雄养成发送后不能继续使用旧名单');
  client.heroLevel = 4;
  await client.request(heroes, {});
  assert.equal(await level(), 4, '独立阵容读到的新回包淘汰旧名单');
});

// 实际海面、基地专项、钓鱼规划联合回放。同样的隔离回包，同样的规划结果。
const protocol = Object.fromEntries([water, bag, heroes, 'GameEffectRequest', 'AllPetRequest', 'MuseumInfoRequest']
  .flatMap(name => [[name, true], [name.replace(/Request$/, 'Response'), true]]));
const config = { tables:{
  BuildingCfg:{ data:[{ buildingType:'钓鱼椅' }] },
  FishParamCfg:{ data:[{ paramName:'自动钓鱼', paramValue:1 }] },
} };
const settings = newAccountSettings();
Object.assign(settings.factory, { demandFirst:false, cooperateNative:false, speedUpSources:[] });
Object.assign(settings.museum, { enabled:true, collectRevenue:false, upgrade:false, unlockCases:false });
settings.gold.enabled = false;
settings.petRoom.enabled = true;
const player = { level:8 };
async function planning(target) {
  const options = { config, player, includeWeekOrder:false, reuseRoundSnapshot:true };
  const survey = await surveyWorld(target, protocol, options);
  const extra = await surveyBaseAutomation(target, protocol, config, player, settings, survey, { reuseRoundSnapshot:true });
  const fish = await fishOnce(target, config, () => true, { dryRun:true });
  const second = await surveyWorld(target, protocol, options);
  const inventory = await readRoundSnapshot(target, bag);
  const roster = await readRoundSnapshot(target, heroes);
  return { buildings:second.buildings, planned:extra.world.buildings, fish, stock:inventory.items, have:survey.have('鱼'),
    museumHeroes:extra.heroes, heroes:roster.heroes };
}
const before = new Fixture(), after = new Fixture();
assert.deepEqual(await planning(before), await withRoundSnapshots(after, () => planning(after)));
assert.deepEqual([before.count(bag),before.count(water),after.count(bag),after.count(water)], [4,4,1,1]);
assert.deepEqual([before.count(heroes),after.count(heroes)], [3,1]);
assert(!after.calls.some(name => name === 'StartFishingRequest'));
await withRoundSnapshots(after, async () => {
  await readRoundSnapshot(after, heroes);
  await readProductionHeroes(after, protocol, null);
});
assert.equal(after.count(heroes),3, '未开启复用的生产读取保持直接发包');
console.log('同轮快照隔离回归通过。海面、基地与钓鱼方案一致，背包与基地各从 4 次降为 1 次，英雄名单从 3 次降为 1 次，确认路径保留发包。');
