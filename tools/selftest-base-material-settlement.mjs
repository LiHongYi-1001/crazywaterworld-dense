import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUsageLedger, defaultSettings, validateSettings } from '../src/automation-settings.mjs';
import { createActionGuard, pendingBaseMaterialSpends } from '../src/automation-policy.mjs';
import { baseDemands, planBaseAutomation, runBaseAutomation } from '../src/base-automation.mjs';
import { serviceCargo } from '../src/cargo.mjs';
import { loadProtocol } from '../src/proto.mjs';
import { runWorld } from '../src/world.mjs';
import { shouldJournalStep } from '../src/log-categories.mjs';

const protocol = loadProtocol();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-base-material-'));
const config = {
  tables: { FarmlandPlantCfg: { data: [{ id: '小麦', material: ['小麦种子', 1] }, { id: '番茄', material: ['番茄种子', 1] }] } },
  materialName: id => id,
};
const asset = id => ({ asset: [{ type: 0, id, num: 1 }] });
const now = () => Math.floor(Date.now() / 1000);
const plant = (productId = '小麦', buildingId = '1农田') => ({
  kind: 'farm', request: 'FarmPlantRequest', response: 'OkResponse',
  body: { args: [{ buildingId, productId }] }, costs: [{ id: productId + '种子', num: 1 }],
});
const explore = (stageId = 1, heroIds = ['甲', '乙'], id = '木板', factor = 2) => ({
  kind: 'museumStart', scope: 'base', setting: 'museum.enabled', request: 'MuseumStartExploreRequest',
  response: 'MuseumStartExploreResponse', body: { stageId, heroIds, factor }, costs: [{ id, num: factor }],
});

let serial = 0;
function fixture() {
  const settings = defaultSettings();
  settings.farm.enabled = settings.museum.enabled = settings.cargo.enabled = true;
  const player = { playerId: '9007199254740993', worldId: '1000001' };
  const file = path.join(dir, ++serial + '.json');
  const ledger = () => createUsageLedger('qa', { file });
  const stock = new Map([['小麦种子', 5], ['番茄种子', 5], ['木板', 10], ['铜锭', 10]]);
  const state = {
    buildings: [{ buildingId: '1农田', level: 1 }, { buildingId: '2农田', level: 1 }],
    stages: [{ stageId: 1, expedition: { cost: asset('木板') } }, { stageId: 2, expedition: { cost: asset('铜锭') } }],
    ship: { index: 1, status: 0, orderItem: [{ asset: { id: '木板', num: 1 } }, { asset: { id: '铜锭', num: 1 } }] },
    farmMode: '', museumMode: '', inventoryError: false, enabled: true,
  };
  const writes = [], reads = [], notes = [];
  const sow = ({ buildingId, productId }) => {
    state.buildings.find(plot => plot.buildingId === buildingId).farm = { productId, plantTime: now(), ripeTime: now() + 600 };
  };
  const dispatch = ({ stageId, heroIds, factor }) => {
    const stage = state.stages.find(row => row.stageId === stageId);
    Object.assign(stage.expedition, { heroIds, factor, startTime: now(), endTime: now() + 600 });
    return stage.expedition;
  };
  const enabled = () => state.enabled;
  const client = { connected: true, async request(name, body, response, timeout, options) {
    const read = () => { reads.push(name); state.onRead?.(name); };
    switch (name) {
      case 'OnWaterRequest': read(); return { building: structuredClone(state.buildings) };
      case 'MuseumInfoRequest':
        read();
        if (state.museumReadError) throw Error('探宝读取超时');
        return { exploreStages: structuredClone(state.stages) };
      case 'AllItemRequest':
        read();
        if (state.inventoryError) return {};
        return { items: [...stock].map(([itemId, num]) => ({ itemId, num })) };
      case 'WeekInfoRequest': return { activityTime: [] };
      case 'CargoShipsRequest': return { ship: [structuredClone(state.ship)] };
    }
    if (name !== 'FillCargoShipRequest') {
      if (state.beforeSend) state.beforeSend();
      if (!options.beforeSend()) throw Object.assign(Error('未发送'), { notSent: true });
      protocol[name].decode(protocol[name].encode(body).finish());
    }
    writes.push({ name, body, response });
    if (name === 'FarmPlantRequest') {
      if (state.farmMode === 'reject') throw Object.assign(Error('种植被拒'), { prompt: {}, request: name });
      if (state.farmMode === 'lost') throw Error('播种回包超时');
      for (const plot of body.args) sow(plot);
      if (state.farmMode === 'inventoryMissing') state.inventoryError = true;
      if (state.farmMode === 'replyLostAfterPlant') throw Error('回包丢失，地块已种植');
      return {};
    }
    if (name === 'MuseumStartExploreRequest') {
      if (state.museumMode === 'lost') throw Error('探宝回包超时');
      return { expedition: state.museumMode === 'stale' ? { endTime: now() + 600 } : structuredClone(dispatch(body)) };
    }
    assert.equal(name, 'FillCargoShipRequest');
    for (const slot of body.cargoIndex) state.ship.orderItem[slot - 1].filled = true;
    return {};
  } };
  function farm(actions = [plant()], p = protocol) {
    const book = ledger();
    const guard = createActionGuard(client, () => settings, book, { enabled, player });
    return runWorld(client, p, { actions }, {
      allowMutate: true, settings, config, player, enabled, materialLedger: book, materialEnabled: enabled,
      beforeStep: guard.before, afterStep: guard.after, cancelStep: guard.cancel,
    }).then(result => result.results);
  }
  function museum(actions = [explore()]) {
    return runBaseAutomation(client, protocol, config, { actions }, { player, ledger: ledger(), enabled, getSettings: () => settings });
  }
  function cargo(dryRun = false) {
    const book = ledger();
    const guard = createActionGuard(client, () => settings, book, { enabled, player });
    return serviceCargo(client, config, { player, ledger: book, enabled, getSettings: () => settings, dryRun,
      beforeAction: guard.before, afterAction: guard.after, log: (text, info) => notes.push({ text, ...info }) });
  }
  return { player, settings, client, state, stock, writes, reads, notes, farm, museum, cargo, sow, dispatch, ledger,
    pending: () => pendingBaseMaterialSpends(ledger(), player) };
}

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('通过：' + name); };
await test('博物馆独立于两种订单挂机核验旧期预留，取得新期证据后正常派遣',async()=>{
  const f=fixture(),book=f.ledger(),end=now()-60,start=end-86400;
  f.settings.heroRaidAuto.enabled=false;f.settings.weekMerchant.enabled=false;
  const scope='hero-raid-auto:'+f.player.worldId+':'+f.player.playerId+':1001:'+start,key=scope+':unanswered';
  book.reserve({},{},{},{uniqueKey:key,details:{...f.player,scope,kind:'activityOrderSpend',materials:['木板'],
    expected:{kind:'order',raidId:1001,start,end,target:1,costs:[{id:'木板',num:5}]}}});
  await f.museum();assert.equal(f.writes.length,0);
  f.client.heroRaids=[{raidId:1001,startTime:end+1,finishTime:now()+3600}];
  await f.museum();
  assert.deepEqual(f.writes.map(row=>row.name),['MuseumStartExploreRequest']);
  const old=book.keyRecord(key);assert.equal(old.confirmed,false);assert.equal(old.details.orderHoldReleased,true);
});
await test('播种等 OkResponse 并按地块和随后库存确认，补货后余额持平也能结算', async () => {
  const f = fixture();
  assert.equal((await f.farm())[0].status, 'confirmed');
  assert.equal(f.writes[0].response, 'OkResponse');
  assert.deepEqual(f.reads.slice(-2), ['OnWaterRequest', 'AllItemRequest']);
  assert.equal(f.stock.get('小麦种子'), 5);
  assert.equal(f.pending().length, 0);
});
await test('缺少可用收割回包时提示更新协议并保留连接，之后仍可播种', async () => {
  const harvest = { kind: 'farm', request: 'FarmHarvestRequest', response: 'FarmHarvestResponse',
    body: { buildingId: ['1农田'] }, label: '农田收获 小麦' };
  for (const response of [undefined, { encode() {} }]) {
    const f = fixture();
    f.settings.farm.harvest = true;
    f.client.sendWatch = async name => {
      f.writes.push({ name });
      f.client.connected = false;
      throw Error('Unknown message type: FarmHarvestResponse');
    };
    const oldProtocol = { ...protocol, FarmHarvestResponse: response };
    const [skipped, planted] = await f.farm([harvest, plant('番茄', '2农田')], oldProtocol);
    assert.equal(skipped.skipped, true);
    assert.equal(skipped.warning, true);
    assert.match(skipped.error, /FarmHarvestResponse.*更新协议包/);
    assert(shouldJournalStep(skipped));
    assert.equal(planted.status, 'confirmed');
    assert.deepEqual(f.writes.map(row => row.name), ['FarmPlantRequest']);
    assert.equal(f.client.connected, true);
  }
});
await test('播种回包丢失后可用正确作物确认，错误作物和旧时间保持占用', async () => {
  const f = fixture();
  f.state.farmMode = 'lost';
  assert.equal((await f.farm())[0].status, 'unknown');
  f.state.farmMode = '';
  assert.equal((await f.farm([plant('番茄')]))[0].skipped, true);
  assert.equal((await f.farm([plant('小麦', '2农田')]))[0].skipped, true);
  assert.equal((await f.farm([plant('番茄', '2农田')]))[0].status, 'confirmed');
  f.sow({ buildingId: '1农田', productId: '番茄' }); await f.farm([]);
  assert.equal(f.pending().length, 1);
  f.sow({ buildingId: '1农田', productId: '小麦' });
  f.state.buildings[0].farm.plantTime -= 86400; await f.farm([]);
  assert.equal(f.pending().length, 1);
  f.sow({ buildingId: '1农田', productId: '小麦' }); await f.farm([]);
  assert.equal(f.pending().length, 0); assert.equal(f.writes.length, 2);
});
await test('播种业务已核实但库存未同步时保留记录，下一轮完整库存恢复后才结算', async () => {
  const f = fixture();
  f.state.farmMode = 'inventoryMissing';
  assert.equal((await f.farm())[0].status, 'unknown');
  assert.equal(f.pending()[0][1].details.observed, true);
  delete f.state.buildings[0].farm;
  f.state.inventoryError = false; await f.farm([]);
  assert.equal(f.pending().length, 0); assert.equal(f.writes.length, 1);
});
await test('明确拒绝与发送前取消释放预留，协议缺失不降级发送', async () => {
  const f = fixture(); f.state.farmMode = 'reject';
  assert.equal((await f.farm())[0].ok, false); assert.equal(f.pending().length, 0);
  f.state.beforeSend = () => { f.state.enabled = false; };
  assert.equal((await f.farm())[0].ok, false); assert.equal(f.pending().length, 0);
  f.state.enabled = true; f.state.beforeSend = null;
  assert.equal((await f.farm([plant()], { ...protocol, OkResponse: undefined }))[0].skipped, true);
  assert.equal(f.writes.length, 1);
});
await test('探宝核对地图、同一组英雄、倍率及新库存，补货不妨碍结算', async () => {
  const f = fixture();
  assert.equal((await f.museum())[0].status, 'confirmed');
  assert.deepEqual(f.reads.slice(-2), ['MuseumInfoRequest', 'AllItemRequest']);
  assert.equal(f.stock.get('木板'), 10);
  assert.equal(f.pending().length, 0);
});
await test('探宝超时或只有出发回执时保留记录，跨轮不重复派出同地图或队伍', async () => {
  for (const mode of ['lost', 'stale']) {
    const f = fixture(); f.state.museumMode = mode;
    assert.equal((await f.museum())[0].status, 'unknown');
    f.state.museumMode = '';
    assert.equal((await f.museum())[0].skipped, true);
    assert.equal((await f.museum([explore(2, ['甲', '丙'], '铜锭')]))[0].skipped, true);
    assert.equal(f.writes.length, 1);
  }
});
await test('贸易港跳过待确认的木板货格，仍装同船铜锭，材料核实后恢复装木板', async () => {
  const f = fixture(); f.state.museumMode = 'stale';
  await f.museum();
  f.state.museumReadError = true;
  await f.cargo();
  assert.deepEqual(f.writes.at(-1).body.cargoIndex, [2]);
  assert.match(f.notes[0].reason, /木板/);
  assert.equal(f.pending().length, 1);
  f.state.museumReadError = false;
  f.dispatch({ ...explore().body, factor: 1 });
  await f.cargo();
  assert.equal(f.writes.length, 2, '错倍率和库存存在都不释放木板');
  f.dispatch({ ...explore().body, heroIds: ['乙', '甲'] });
  await f.cargo(true);
  assert.equal(f.writes.length, 2); assert.equal(f.pending().length, 1, '只读预览不更新账本');
  await f.cargo();
  assert.deepEqual(f.writes.at(-1).body.cargoIndex, [1]);
  assert.equal(f.pending().length, 0);
});
await test('库存或角色切换不能误结算，已实际播种的超时动作可回读确认', async () => {
  const f = fixture();
  f.state.farmMode = 'replyLostAfterPlant';
  assert.equal((await f.farm())[0].status, 'confirmed');
  const other = fixture();
  other.state.museumMode = 'lost';
  await other.museum();
  other.dispatch(explore().body);
  const id = other.player.playerId;
  other.state.onRead = name => { if (name === 'AllItemRequest') other.player.playerId = '9007199254740995'; };
  await other.farm([]);
  other.player.playerId = id;
  assert.equal(other.pending().length, 1);
  assert.equal(other.writes.length, 1);
});
await test('只有无关货格时，贸易港无需等待探宝接口', async () => {
  const f = fixture(); f.state.museumMode = 'lost';
  await f.museum();
  f.state.ship.orderItem[0].filled = true;
  f.state.museumReadError = true; f.reads.length = 0;
  await f.cargo();
  assert.deepEqual(f.writes.at(-1).body.cargoIndex, [2]);
  assert(!f.reads.includes('MuseumInfoRequest'));
  assert.equal(f.pending().length, 1);
});
await test('旧进阶配置可读入，但不再安排投喂或预留材料', () => {
  const settings = defaultSettings();
  Object.assign(settings.pet, { enabled:true, advance:true });
  settings.museum.upgrade = true;
  settings.factory.demandFirst = true;
  settings.factory.demandPriority = ['petAdvance','museum','petFeed'];
  const table = data => ({data});
  const cfg = { ...config, tables:{ ...config.tables,
    PetFeedAttrCfg:table([{ level:0, attrCounts:[1] }]), PetAdvancedCfg:table([{ grade:1, level:1 }]),
    MuseumAreaIndicatorCfg:table([{ areaId:1, areaLevel:1, level:1 }]),
    MuseumAreaCfg:table([{ areaId:1, level:2, playerLevelReq:1, costArr:[['木板',1]] }]),
  } };
  const snapshot = { notes:[], choices:[], raids:[], now:Math.floor(Date.now()/1000), player:{level:30,worldId:1001001},
    world:{ stock:new Map([['木板',1]]), factories:[], buildings:[{ buildingId:'1海兽战备室',
      petServe:{petUid:'17',upgradeRequirements:[['木板',1]]} }] },
    pets:[{ uid:'17', petId:'海兽', grade:0, level:1 }], museum:{ exhibitions:[{ exhibitionId:1, level:1, keywordLevels:[1,1,1] }] },
  };
  const loaded = validateSettings(settings);
  assert.equal(loaded.pet.advance, true);
  const actions = planBaseAutomation(snapshot, cfg, loaded).actions;
  assert(actions.some(action => action.kind === 'museumExhibition'));
  assert(!actions.some(action => action.setting === 'pet.advance'));
  assert(!baseDemands(snapshot, cfg, loaded).some(demand => demand.source === 'petAdvance'));
});
console.log('播种与探宝材料专项 ' + passed + '/' + passed + ' 通过');
