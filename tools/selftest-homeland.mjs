import './offline-test-guard.mjs';
import assert from 'node:assert/strict';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-homeland-test-'));
process.env.CW_DATA_DIR = directory;
const oldOptions = { version: 1, activeId: 'homeland-fixture', accounts: [{
  id: 'homeland-fixture', label: '离线家园夹具', url: 'ws://127.0.0.1:1', login: {}, automation: { enabled: false, paused: true },
}] };
const pieceRows = [
  { pieceId: '木料1', level: 1, name: '木料', type: '普通', nextId: '木料2' },
  { pieceId: '木料2', level: 2, name: '木板', type: '产品', nextId: '木料3' },
  { pieceId: '木料3', level: 3, name: '木箱', type: '产品' },
  { pieceId: '碎屑1', level: 1, name: '碎屑', type: '普通', nextId:'碎屑2' },
  { pieceId: '碎屑2', level: 2, name: '再生板', type: '普通' },
  { pieceId: '石头1', pieceGroup:'石头', level:1, name:'碎石', type:'普通', nextId:'石头2' },
  { pieceId: '石头2', pieceGroup:'石头', level:2, name:'海石', type:'普通', nextId:'石头3' },
  { pieceId: '石头3', pieceGroup:'石头', level:3, name:'石堆', type:'普通' },
  { pieceId: '生产器1', level: 1, name: '生产器', type: '生产器' },
  { pieceId: '有限生产器', level: 1, name: '有限生产器', type: '生产器' },
  { pieceId: '生产工具1', pieceGroup:'生产工具', level:1, name:'生产工具零件', type:'普通', nextId:'生产工具2' },
  { pieceId: '生产工具2', pieceGroup:'生产工具', level:2, name:'木料生产工具', type:'生产器' },
  { pieceId: '零件台1', pieceGroup:'零件台', level:1, name:'零件台', type:'生产器' },
  { pieceId: '备用工具1', pieceGroup:'备用工具', level:1, name:'备用工具', type:'生产器', nextId:'备用工具2' },
  { pieceId: '备用工具2', pieceGroup:'备用工具', level:2, name:'高级备用工具', type:'生产器' },
  { pieceId: '体力箱1', pieceGroup:'体力箱', level:1, name:'体力箱', type:'生产器' },
  { pieceId: '体力瓶1', pieceGroup:'体力', level:1, name:'小体力瓶', type:'可使用', nextId:'体力瓶2', desc:'点击收集2点体力。' },
  { pieceId: '体力瓶2', pieceGroup:'体力', level:2, name:'体力瓶', type:'可使用', desc:'点击收集6点体力。' },
  { pieceId:'鱼1', pieceGroup:'鱼', level:1, name:'鱼', type:'普通', nextId:'鱼2' },
  { pieceId:'鱼2', pieceGroup:'鱼', level:2, name:'生鱼片', type:'普通', nextId:'鱼3' },
  { pieceId:'鱼3', pieceGroup:'鱼', level:3, name:'鱼饼', type:'产品', nextId:'鱼4' },
  { pieceId:'鱼4', pieceGroup:'鱼', level:4, name:'鱼丸', type:'产品', nextId:'鱼5' },
  { pieceId:'鱼5', pieceGroup:'鱼', level:5, name:'烤鱼丸', type:'产品', nextId:'鱼6' },
  { pieceId:'鱼6', pieceGroup:'鱼', level:6, name:'烤鱼', type:'产品', product:['家园币',1] },
  { pieceId:'鱼皮1', pieceGroup:'鱼皮', level:1, name:'鱼皮', type:'普通', nextId:'鱼皮2' },
  { pieceId:'鱼皮2', pieceGroup:'鱼皮', level:2, name:'鱼露', type:'普通', nextId:'鱼皮3' },
  { pieceId:'鱼皮3', pieceGroup:'鱼皮', level:3, name:'鱼油', type:'产品', nextId:'鱼皮4' },
  { pieceId:'鱼皮4', pieceGroup:'鱼皮', level:4, name:'鱼胶', type:'产品', nextId:'鱼皮5', product:['家园币',1] },
  { pieceId:'鱼皮5', pieceGroup:'鱼皮', level:5, name:'鱼胶汤', type:'产品', product:['家园币',1] },
  { pieceId:'钩5', pieceGroup:'钩', level:5, name:'咸鱼风干机', type:'生产器' },
];
const fixtureTables = {
  ModuleOpenCfg: [{ moduleId: '家园', playerLevel: 20 }],
  GameplayOpenCfg: [{ gameplay: '家园', openDays: [2, 1] }],
  HomelandLevelCfg: [{ level: 1, name: '木板房', cost: 0, playerLevel: 20, capacity:200 },
    { level: 2, name: '木板房', cost: 100, playerLevel: 21, capacity:300 }],
  HomelandFloorCfg: [{ floor: 1, unlockLevel: 1, taskIds: [1], showHeroNum:2 },
    { floor: 2, unlockLevel: 2, taskIds: [2], showHeroNum:2 }],
  HomelandCleanTaskCfg: [{ id: 1, cost: ['家园币', 3] }, { id: 2, cost: ['家园币', 4] }],
  HomelandTechCfg: [{ level: 1, name: '生命', homelandLevel: 2, unlockCost: ['家园币', 50] }],
  DualCombinePieceCfg: pieceRows,
  DualCombineProduceCfg: [
    { produceid:'生产器1', libId:'木料库', cost:2, count:0, cd:0 },
    { produceid:'有限生产器', libId:'木料库', cost:2, count:3, cd:0 },
    { produceid:'生产工具2', libId:'木料库', cost:2, count:0, cd:0 },
    { produceid:'零件台1', libId:'生产零件', cost:1, count:0, cd:0 },
    { produceid:'备用工具1', libId:'碎屑库', cost:1, count:3, cd:0 },
    { produceid:'备用工具2', libId:'木料库', cost:2, count:0, cd:0 },
    { produceid:'体力箱1', libId:'体力补给', cost:0, count:1, cd:0 },
    { produceid:'钩5', libId:'鱼皮掉落', cost:1, count:0, cd:0 },
  ],
  DualCombineProduceLibCfg: [
    {libId:'木料库',pieceId:'木料1',weight:100}, {libId:'体力补给',pieceId:'体力瓶2',weight:100},
    {libId:'生产零件',pieceId:'生产工具1',weight:100}, {libId:'碎屑库',pieceId:'碎屑1',weight:100},
    {libId:'鱼皮掉落',pieceId:'鱼皮1',weight:100},
  ],
  DualCombineShopItemCfg: [1, 2, 3].map(shelfId => ({ shelfId })),
  DualCombineStaminaBuyCfg: [1, 2, 3].map(buyCount => ({ id:buyCount, buyCount, price:['RUBY', 100 * buyCount] })),
  DualCombineParamCfg: [{ paramName:'二合体力单次购买量', paramValue:100 }],
  HomelandFurnitureCfg: [
    { id:10002, furnitureId:'凳子1001', name:'木凳', type:'地面摆件', capacity:'100' },
    { id:30001, furnitureId:'木地板', name:'木地板', type:'地面', capacity:'100' },
  ],
  HomelandShopCfg: [{ id:1, furnitureId:'木地板', price:['家园币',20], unlockLevel:1, limitCount:1 }],
  ItemCfg: [{ id: '家园币', show_name: '家园币' }],
};
fs.writeFileSync(path.join(directory, 'accounts.json'), JSON.stringify(oldOptions));
const configPack = path.join(directory, 'fixture-config.json');
fs.writeFileSync(configPack, JSON.stringify(Object.entries(fixtureTables).map(([name, data], index) => [index, name, { data }])));
process.env.CW_CONFIG_PACK = configPack;

const { loadConfig } = await import('../src/config.mjs');
const { loadProtocol } = await import('../src/proto.mjs');
const { createUsageLedger, defaultSettings, saveAutomationSettings, validateSettings } = await import('../src/automation-settings.mjs');
const { executeHomeland, homelandResourceStatus, homelandWakeAt, readHomeland, serviceHomeland } = await import('../src/homeland.mjs');
const { planWorkshopOrder, workshopReservations } = await import('../src/homeland-orders.mjs');
const config = loadConfig({ file: configPack }), protocol = loadProtocol();
const protocolRoundTrip = (name, body) => protocol[name].decode(protocol[name].encode(body).finish());

function fixture() {
  const client = new EventEmitter();
  Object.assign(client, { connected: true, protocol, connectionEpoch: 1, serverClockOffsetMs: 0 });
  const now = () => Math.floor((Date.now() + client.serverClockOffsetMs) / 1000);
  const player = { playerId: 321, worldId: 100200001, level: 50, worldOpenTime: now() - 10 * 86400, mainlineStage: 301 };
  const state = {
    requests: [], writes: [], home: { level:1, floor:1, techLevel:0, task:[], orna:[], hero:[], feat:0 },
    workshop: { cells: [
      { cellId: 0, state: 2, piece: { pieceCfgId: '木料1', uid: 1 } },
      { cellId: 1, state: 2, piece: { pieceCfgId: '木料1', uid: 2 } },
      { cellId: 2, state: 1, piece: { pieceCfgId: '木料1', uid: 3 } },
      { cellId: 3, state: 2 }, { cellId: 4, state: 2 },
    ], warehouse: { pieces: [{ pieceCfgId: '木料2', uid: 20 }], warehouseCap: 6 }, orders: [
      { slot: 0, orderId: 10, orderType: 0, reqs: [{ pieceCfgId: '木料1', count: 1 }] },
      { slot: 1, orderId: 11, orderType: 1, expireTs: now() + 3 * 3600, reqs: [{ pieceCfgId: '木料2', count: 1 }] },
    ], lastFreeStaminaTime: 0, chestCount: 0 },
    shop: [1, 2, 3].map(id => ({ id, buyTimes: 0, limitBuyTimes: 1, asset: { id: '宝箱' + id, num: 1 } })),
    heroes:[], furniture:[], decorShop:[{ id:1, asset:{type:1,id:'木地板',num:1}, price:{type:1,id:'家园币',num:20},
      buyTimes:0, limitBuyTimes:1, homelandLv:1 }], coins:200, spent:105, stamina:17, diamonds:1000, serial:30,
  };
  const settings = defaultSettings();
  const ledger = createUsageLedger(crypto.randomUUID(), { file: path.join(directory, 'fixture-usage.json'), now: () => now() * 1000 });
  const options = { player, ledger, getSettings: () => settings, enabled: () => client.connected };
  const newPiece = pieceCfgId => {
    const producer=fixtureTables.DualCombineProduceCfg.find(row=>row.produceid===pieceCfgId);
    return {pieceCfgId,uid:++state.serial,...(producer ? {produceLeft:producer.count||-1,produceCdTs:0} : {})};
  };
  function apply(name, wire) {
    if (name === 'DualCombineBuyStaminaRequest') {
      if (wire.isDailyFree === false) {
        const buyStaminaTimes = (state.workshop.buyStaminaTimes ?? 0) + 1;
        const cost = fixtureTables.DualCombineStaminaBuyCfg.find(row => row.buyCount === buyStaminaTimes).price[1];
        state.workshop.buyStaminaTimes = buyStaminaTimes;
        state.stamina += 100;
        state.diamonds -= cost;
        return { buyStaminaTimes };
      }
      assert.equal(wire.isDailyFree, true);
      state.workshop.lastFreeStaminaTime = now(); state.stamina += 15;
      return { lastFreeStaminaTime: now() };
    }
    if (name === 'BuyShopProductRequest') {
      assert.equal(wire.type, 15); assert.equal(wire.num, 1);
      const shelf = state.shop.find(row => row.id === wire.id);
      assert.ok(!shelf.price);
      shelf.buyTimes++; state.workshop.chestCount++;
    } else if (name === 'HomelandLevelUpRequest') {
      state.home.level++;
    } else if (name === 'HomelandFinishTaskRequest') {
      state.home.task.push(wire.taskId); state.coins -= wire.taskId === 1 ? 3 : 4;
    } else if (name === 'HomelandUnlockRequest') {
      state.home.floor = wire.floor;
    } else if (name === 'HomelandTechUpRequest') {
      state.coins -= 50; state.spent += 50; state.home.techLevel++;
    } else if (name === 'HomelandPutHeroRequest') {
      assert.equal(wire.on,true);
      assert.ok(!state.home.hero.some(row => row.heroId === wire.hero.heroId));
      state.home.hero.push(wire.hero);
    } else if (name === 'HomelandPutRequest') {
      assert.equal(wire.fromFloor,0);
      const placed = { ornaId:wire.ornaId, floor:wire.floor, pos:wire.pos, index:state.home.orna.length+1 };
      state.home.orna.push(placed);
      return { orna:placed };
    } else if (name === 'HomelandShopBuyRequest') {
      const quote = state.decorShop.find(row => row.id === wire.id);
      assert.equal(wire.num,1);
      quote.buyTimes++;
      state.coins -= quote.price.num;
      state.spent += quote.price.num;
      state.furniture.push({itemId:quote.asset.id,num:1});
    } else if (name === 'DualCombineSubmitOrderRequest') {
      const order = state.workshop.orders.find(row => row.slot === wire.slot);
      assert.ok(order);
      for (const { pieceCfgId, count } of order.reqs) for (let i = 0; i < count; i++) {
        const cell = state.workshop.cells.find(row => row.state === 2 && row.piece?.pieceCfgId === pieceCfgId);
        assert.ok(cell);
        delete cell.piece;
      }
      state.workshop.orders = state.workshop.orders.filter(row => row.slot !== wire.slot);
    } else if (name === 'DualCombineProduceRequest') {
      const src=state.workshop.cells.find(cell=>cell.cellId===wire.cellId);
      const drop=state.workshop.cells.find(cell=>cell.state===2&&!cell.piece);
      assert.ok(src?.piece && drop);
      const rule=fixtureTables.DualCombineProduceCfg.find(row=>row.produceid===src.piece.pieceCfgId);
      assert.ok(rule);
      state.stamina-=rule.cost;
      drop.piece=newPiece(fixtureTables.DualCombineProduceLibCfg.find(row=>row.libId===rule.libId).pieceId);
      if (rule.count>0 && --src.piece.produceLeft===0 && rule.cd===0) delete src.piece;
      return {cellId:src.cellId,newPiece:drop,produceCell:src};
    } else if (name === 'DualCombineTakeFromChestRequest') {
      const cell=state.workshop.cells.find(row=>row.state===2&&!row.piece);
      assert.ok(cell && state.workshop.chestCount && state.workshop.newestPieceCfgId);
      cell.piece=newPiece(state.workshop.newestPieceCfgId);
      if (--state.workshop.chestCount===0) state.workshop.newestPieceCfgId='';
    } else if (name === 'DualCombineUsePieceRequest') {
      const cell=state.workshop.cells.find(row=>row.cellId===wire.cellId);
      const piece=pieceRows.find(row=>row.pieceId===cell.piece.pieceCfgId);
      const amount=Number(piece.desc.match(/收集(\d+)/)[1]);
      state.stamina+=amount;
      delete cell.piece;
      return {cell,reward:{asset:[{type:1,id:'DUAL_COMBINE_STAMINA',num:amount}]}};
    } else if (name === 'DualCombineMoveRequest') {
      const from = state.workshop.cells.find(cell => cell.cellId === wire.fromCellId);
      const to = state.workshop.cells.find(cell => cell.cellId === wire.toCellId);
      assert.equal(from.state,2);
      assert.ok([1,2].includes(to.state));
      assert.equal(from.piece.pieceCfgId, to.piece.pieceCfgId);
      to.piece = newPiece(pieceRows.find(row => row.pieceId === from.piece.pieceCfgId).nextId);
      to.state = 2;
      delete from.piece;
      return { cells: [from, to] };
    } else if (name === 'DualCombineTakeFromWarehouseRequest') {
      const piece = state.workshop.warehouse.pieces.find(row => row.uid === wire.pieceUid);
      const cell = state.workshop.cells.find(row => row.state === 2 && !row.piece);
      assert.ok(piece && cell);
      cell.piece = piece;
      state.workshop.warehouse.pieces = state.workshop.warehouse.pieces.filter(row => row.uid !== wire.pieceUid);
      return { pieceUid: wire.pieceUid, cell };
    } else if (name === 'DualCombinePutToWarehouseRequest') {
      const cell = state.workshop.cells.find(row => row.cellId === wire.cellId);
      const piece = cell.piece;
      state.workshop.warehouse.pieces.push(piece);
      delete cell.piece;
      return { pieceUid: piece.uid, cell };
    } else throw Error('夹具未声明变更 ' + name);
  }
  const write = async (name, body, beforeSend) => {
    const wire = protocolRoundTrip(name, body);
    await state.beforeSend?.(name);
    assert.equal(beforeSend?.(), true, '发送前必须明确返回 true');
    state.writes.push(name);
    if (state.writeHook) return state.writeHook(name, wire, () => apply(name, wire));
    return apply(name, wire);
  };
  client.request = async (name, body, response, timeout, { beforeSend } = {}) => {
    state.requests.push(name);
    if (beforeSend) return protocolRoundTrip(response, await write(name, body, beforeSend));
    protocolRoundTrip(name, body);
    const value = {
      HomelandRequest: state.home,
      DualCombineInfoRequest: state.workshop,
      ShopInfoRequest: { product: state.shop },
      CounterInfoRequest: { counters: [{ type: 'HOMELAND_COIN', num: state.spent }] },
      AllItemRequest: { items: [{ itemId: '家园币', num: state.coins }, ...state.furniture] },
      AllResourceRequest: { list: [{ res: 8, amount: state.stamina }, { res:4, amount:state.diamonds }] },
      AllHeroRequest: { heroes:state.heroes },
      HomelandShopRequest: { product:state.decorShop },
    }[name];
    if (!value) throw Error('夹具未声明读取 ' + name);
    return protocolRoundTrip(response, value);
  };
  client.sendWatch = (name, body, { beforeSend }) => write(name, body, beforeSend);
  client.stop = () => { client.connected = false; };
  return { client, player, state, settings, ledger, options, now };
}

function productionFixture(finite = false) {
  const f = fixture();
  f.state.workshop.cells = [
    {cellId:0,state:2,piece:{pieceCfgId:finite?'有限生产器':'生产器1',uid:8,produceLeft:-1,produceCdTs:0}},
    {cellId:1,state:2,piece:{pieceCfgId:'木料1',uid:9}}, {cellId:2,state:2},
  ];
  f.state.workshop.warehouse.pieces=[];
  f.state.workshop.orders.shift();
  f.settings.loop.world=true;
  Object.assign(f.settings.homeland,{enabled:true,submitOrders:true,mergeOrders:true,maxActions:4});
  return f;
}

function suppliesFixture() {
  const f = fixture();
  f.state.workshop.cells=[0,1,2].map(cellId=>({cellId,state:2}));
  f.state.workshop.orders=[];
  f.state.workshop.chestCount=1;
  f.state.workshop.newestPieceCfgId='体力箱1';
  f.settings.loop.world=true;
  Object.assign(f.settings.homeland,{enabled:true,maxActions:4});
  return f;
}

function spaceFixture(free = 0) {
  const f = suppliesFixture();
  const pairs = [[302, 303], [402, 405]];
  const cells = pairs.flatMap(([left, right], index) => index < free ? [
    { cellId:left, state:2 }, { cellId:right, state:2, piece:{ pieceCfgId:'鱼2', uid:right } },
  ] : [left, right].map(cellId => ({ cellId, state:2, piece:{ pieceCfgId:'鱼1', uid:cellId } })));
  const warehouse = { warehouseCap:5, pieces:Array.from({ length:5 }, (_, i) => ({ pieceCfgId:'鱼1', uid:60+i })) };
  const order = { slot:1, orderId:12, reqs:[{ pieceCfgId:'鱼6', count:1 }, { pieceCfgId:'鱼皮3', count:1 }] };
  Object.assign(f.state.workshop, { cells:[...cells, { cellId:404, state:2, piece:{ pieceCfgId:'鱼皮1', uid:404 } }, { cellId:406, state:0 }],
    orders:[order], warehouse, chestCount:4, lastFreeStaminaTime:f.now() });
  for (const row of f.state.shop) row.buyTimes = row.limitBuyTimes;
  return f;
}

function fullStorageFixture(board = ['木料1','木料1','鱼1','鱼1'], stored = ['木料1']) {
  const f = fixture();
  Object.assign(f.state.workshop, {
    cells:board.map((pieceCfgId, cellId) => ({ cellId, state:2, piece:{ pieceCfgId, uid:100+cellId } })),
    warehouse:{ warehouseCap:stored.length, pieces:stored.map((pieceCfgId, i) => ({ pieceCfgId, uid:200+i })) },
    orders:[], lastFreeStaminaTime:f.now(),
  });
  for (const row of f.state.shop) row.buyTimes = row.limitBuyTimes;
  f.settings.loop.world = true;
  Object.assign(f.settings.homeland, { enabled:true, submitOrders:true, mergeOrders:true, takeWarehouse:true, maxActions:8 });
  return f;
}

function unlockFixture(board = ['石头2','石头2','石头2'], stored = []) {
  const f = fullStorageFixture(board, stored);
  f.state.workshop.cells.at(-2).state = 1;
  f.state.workshop.cells.at(-1).state = 0;
  return f;
}

function fishSoupFixture(paired = true) {
  const f = productionFixture();
  f.state.workshop.cells = [
    { cellId:401, state:2, piece:{ pieceCfgId:'鱼皮4', uid:10 } },
    paired ? { cellId:402, state:2, piece:{ pieceCfgId:'鱼皮4', uid:11 } }
      : { cellId:704, state:2, piece:{ pieceCfgId:'钩5', uid:11, produceLeft:-1, produceCdTs:0 } },
    { cellId:403, state:2 },
    { cellId:404, state:2 },
  ];
  f.state.workshop.orders = [{ slot:1, orderId:16, reqs:[{ pieceCfgId:'鱼皮5', count:1 }] }];
  Object.assign(f.settings.homeland, { produceOrders:true, dailyStaminaLimit:1 });
  return f;
}

function arrangementFixture() {
  const f = fixture();
  f.state.home.task.push(1);
  f.state.home.hero.push({ heroId:'原住英雄', floor:1 });
  f.state.heroes = [
    { heroId:'原住英雄', showName:'原住英雄', power:90, level:1, star:0 },
    { heroId:'新入住', showName:'新入住', power:80, level:1, star:0 },
    { heroId:'后备', showName:'后备', power:10, level:1, star:0 },
  ];
  f.state.furniture.push({ itemId:'凳子1001', num:1 });
  f.settings.loop.world = true;
  Object.assign(f.settings.homeland, { enabled:true, settleHeroes:true, decorate:true, buyDecorations:true, dailyCoinLimit:60 });
  return f;
}

async function fixtureConsole(f) {
  const { createConsole } = await import('../src/server.mjs');
  await bindConsoleFixtureGuests();
  const app = createConsole({ host: '127.0.0.1', port: 0 });
  await app.listen();
  const url = 'http://127.0.0.1:' + app.server.address().port;
  await fetch(url + '/api/settings');
  const session = app.sessions.get('homeland-fixture');
  Object.assign(session, { client: f.client, player: f.player, paused: false });
  return { app, url };
}

if (process.argv.includes('--serve')) {
  const production = process.argv.includes('--production');
  const supplies = process.argv.includes('--supplies');
  const arrangement = process.argv.includes('--arrangement');
  const fishSoup = process.argv.includes('--fish-soup');
  const fullStorage = process.argv.includes('--full-storage');
  const unlockBoard = process.argv.includes('--unlock-board');
  const automaticSpace = process.argv.includes('--space-auto');
  const f = unlockBoard ? unlockFixture() : fullStorage ? fullStorageFixture() : automaticSpace || process.argv.includes('--space') ? spaceFixture(process.argv.includes('--space-ready') ? 2 : 0)
    : fishSoup ? fishSoupFixture() : arrangement ? arrangementFixture() : supplies ? suppliesFixture() : production ? productionFixture() : fixture();
  if (production) {
    Object.assign(f.settings.homeland, { produceOrders:true, dailyStaminaLimit:2 });
  }
  if (supplies) f.settings.homeland.useSupplies=true;
  if (automaticSpace) Object.assign(f.settings.homeland, { useSupplies:true, mergeOrders:true, submitOrders:true });
  if (production || supplies || arrangement || fishSoup || fullStorage || unlockBoard || automaticSpace) saveAutomationSettings('homeland-fixture', f.settings, { revision:0 });
  const { url } = await fixtureConsole(f);
  console.log('离线家园浏览器验证 ' + url);
} else {
  const check = async (label, run) => { await run(); console.log('通过：' + label); };
  const view = (f, automatic = false) => readHomeland(f.client, config, { ...f.options, automatic });
  await check('家园币优先级按拖拽顺序，前项条件不足就尝试后项',async()=>{
    const f=fixture();
    Object.assign(f.settings.homeland,{enabled:true,clean:true,tech:true,upgrade:true,coinPriority:['tech','upgrade','clean']});
    assert.equal((await view(f,true)).nextAction?.kind,'upgrade');
    f.state.home.level=2;
    assert.equal((await view(f,true)).nextAction?.kind,'tech');
    f.settings.homeland.coinPriority=['clean','tech','upgrade'];
    assert.equal((await view(f,true)).nextAction?.kind,'clean');
    assert.deepEqual(f.state.writes,[]);
  });
  await check('家具可排到任一顺位，旧三项顺序原样保留',async()=>{
    const f=arrangementFixture();
    Object.assign(f.state.home,{level:2,floor:2});
    f.state.furniture=[];
    const legacy = ['tech','upgrade','clean'];
    Object.assign(f.settings.homeland,{clean:true,tech:true,settleHeroes:false,maxActions:1,coinPriority:legacy});
    assert.deepEqual(validateSettings(f.settings).homeland.coinPriority,legacy);
    assert.equal((await view(f,true)).nextAction?.kind,'tech');
    const furnitureFirst=['buyDecorations','tech','upgrade','clean'];
    f.settings.homeland.coinPriority=furnitureFirst;
    assert.deepEqual(validateSettings(f.settings).homeland.coinPriority,furnitureFirst);
    const buying=await view(f,true);
    assert.equal(buying.nextAction?.kind,'buyDecorations');
    assert.equal(buying.nextAction?.cost,20);
    assert.ok(buying.actions.some(row=>row.kind==='tech'&&!row.reason));
    f.settings.homeland.dailyCoinLimit=19;
    assert.equal((await view(f,true)).nextAction?.kind,'clean');
    f.settings.homeland.dailyCoinLimit=60;
    f.settings.homeland.buyDecorations=false;
    assert.equal((await view(f,true)).nextAction?.kind,'tech');
    f.settings.homeland.buyDecorations=true;
    f.settings.homeland.freeStamina=true;
    assert.equal((await view(f,true)).nextAction?.kind,'freeStamina');
    f.settings.homeland.freeStamina=false;
    assert.deepEqual(f.state.writes,[]);
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['HomelandShopBuyRequest']);
    assert.equal(f.ledger.confirmedCounters().homelandCoins,20);
  });
  await check('排队后调整家园币顺序会撤回未发的购买预占',async()=>{
    const f=arrangementFixture();
    Object.assign(f.state.home,{level:2,floor:2});
    f.state.furniture=[];
    Object.assign(f.settings.homeland,{tech:true,settleHeroes:false,maxActions:1,
      coinPriority:['buyDecorations','tech','upgrade','clean']});
    f.state.beforeSend=()=>{
      f.settings.homeland.coinPriority=['tech','upgrade','clean','buyDecorations'];
    };
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,[]);
    assert.equal(f.ledger.snapshot().counters.homelandCoins??0,0);
    assert.equal((await view(f,true)).nextAction?.kind,'tech');
  });
  const manual = async (f, kind) => {
    const action = (await view(f)).actions.find(row => row.kind === kind && !row.reason);
    assert.ok(action, kind);
    return executeHomeland(f.client, config, { ...f.options, token: action.token });
  };
  await check('旧配置兼容，资源不足、等级不足和家园引导分别识别', async () => {
    const f = fixture();
    delete f.settings.homeland;
    const restored = validateSettings(f.settings).homeland;
    assert.equal(restored.enabled, false);
    assert.equal(restored.dailyCoinLimit, 0);
    assert.deepEqual(restored.coinPriority,['clean','tech','upgrade','buyDecorations']);
    assert.ok(Object.values(restored).filter(value => typeof value === 'boolean').every(value => value === false));
    assert.equal(homelandResourceStatus(config).reason, undefined);
    assert.match((await readHomeland(f.client, { tables: {} }, f.options)).reason, /成套资源/);
    f.player.level = 19;
    assert.match((await view(f)).reason, /20 级/);
    assert.equal(f.state.requests.length, 0);
    f.player.level = 50;
    f.state.home.level = 0;
    assert.match((await view(f)).reason, /引导/);
    assert.deepEqual(f.state.requests, ['HomelandRequest']);
  });
  await check('限时优先、多级需求、半锁目标、空位与仓库中转', () => {
    const pieces = new Map(pieceRows.map(row => [row.pieceId, row]));
    const piece = (id, uid) => ({ id, uid });
    const cell = (cellId, id, state = 2) => ({ cellId, state, piece: id ? piece(id, cellId + 1) : null });
    const order = (slot, id, count, limited = false) => ({ slot, limited, expiresAt: limited ? 60 : 0, requirements: [{ id, count }] });
    const primary = order(1, '木料2', 1, true), secondary = order(0, '木料1', 1);
    const cells = [cell(0, '木料1'), cell(1, '木料1'), cell(2, '木料1', 1)];
    const allocations = workshopReservations([secondary, primary], cells);
    const result = planWorkshopOrder(primary, { cells, warehouse: [], warehouseCapacity: 2 }, pieces, allocations, { merge: true });
    assert.equal(result.status, 'optimal');
    assert.equal(result.steps, 1);
    assert.equal(result.next.target.state, 1);
    const needsBoth = { ...primary, requirements: [{ id: '木料2', count: 1 }, { id: '木料1', count: 1 }] };
    assert.equal(planWorkshopOrder(needsBoth, { cells, warehouse: [], warehouseCapacity: 2 }, pieces, allocations, { merge: true }).status, 'blocked');
    const bufferCells = [cell(0, '木料1'), cell(1, '碎屑1')];
    const store = { cells: bufferCells, warehouse: [piece('木料1', 8)], warehouseCapacity: 2 };
    assert.equal(planWorkshopOrder(primary, store, pieces, new Map(), { take: true, merge: true }).status, 'blocked');
    const buffered = planWorkshopOrder(primary, store, pieces, new Map(), { take: true, merge: true, buffer: true });
    assert.equal(buffered.steps, 3);
    assert.equal(buffered.next.kind, 'warehouseBuffer');
    assert.equal(buffered.next.source.piece.id, '碎屑1');
    assert.equal(planWorkshopOrder(primary, { ...store, cells: [cell(0, '木料1'), cell(1, '生产器1')] },
      pieces, new Map(), { take: true, merge: true, buffer: true }).status, 'blocked');
    const four = [0, 1, 2, 3].map(id => cell(id, '木料1'));
    const multi = planWorkshopOrder(order(0, '木料3', 1), { cells:four, warehouse:[], warehouseCapacity:2 },
      pieces, new Map(), { merge:true });
    assert.equal(multi.steps, 3);
    assert.equal(multi.status, 'optimal');
  });
  await check('只读预览与挂牌计划无写入，限时准备和交单逐步回读', async () => {
    const f = fixture();
    const ready = await view(f);
    assert.equal(ready.orders[0].limited, true);
    assert.equal(ready.orders[0].steps, 1);
    assert.equal(ready.orders[0].needs[0].warehouse, 1);
    assert.ok(ready.actions.every(row => !Object.hasOwn(row, 'body') && !Object.hasOwn(row, 'expected')));
    assert.deepEqual(f.state.writes, []);
    assert.deepEqual(f.ledger.keyRecords(), {});
    f.settings.loop.world = true;
    Object.assign(f.settings.homeland, { enabled: true, submitOrders: true, mergeOrders: true, maxActions: 2 });
    assert.equal((await view(f, true)).actions[0].kind, 'mergeOrders');
    const readsBefore = f.state.requests.length;
    await serviceHomeland(f.client, config, f.options);
    assert.deepEqual(f.state.writes, ['DualCombineMoveRequest', 'DualCombineSubmitOrderRequest']);
    assert.equal(f.state.workshop.orders[0].slot, 0);
    assert.equal(f.state.requests.slice(readsBefore).filter(name => name === 'HomelandRequest').length, 1);
    assert.equal(f.ledger.snapshot().uncertain, 0);
  });
  await check('已开始的限时订单继续使用本单产生的中间棋子', async () => {
    const f = fixture();
    f.state.workshop.cells = [1, 2, 3, 4].map(uid => ({ cellId:uid - 1, state:2, piece:{ pieceCfgId:'木料1', uid } }));
    f.state.workshop.warehouse.pieces = [];
    const [other, limited] = f.state.workshop.orders;
    other.reqs[0].pieceCfgId = '木料2';
    limited.reqs[0].pieceCfgId = '木料3';
    f.settings.loop.world = true;
    Object.assign(f.settings.homeland, { enabled:true, submitOrders:true, mergeOrders:true, maxActions:2 });
    await serviceHomeland(f.client, config, f.options);
    assert.deepEqual(f.state.writes, ['DualCombineMoveRequest', 'DualCombineMoveRequest']);
    f.client.serverClockOffsetMs += 301000;
    await serviceHomeland(f.client, config, f.options);
    assert.deepEqual(f.state.writes, ['DualCombineMoveRequest', 'DualCombineMoveRequest', 'DualCombineMoveRequest', 'DualCombineSubmitOrderRequest']);
    assert.deepEqual(f.state.workshop.orders.map(row => row.slot), [other.slot]);
  });
  await check('仓库中转逐笔确认，家园与楼层按实际条件推进', async () => {
    const f = fixture();
    f.state.workshop.cells = [
      { cellId:0, state:2, piece:{ pieceCfgId:'木料1', uid:1 } },
      { cellId:1, state:2, piece:{ pieceCfgId:'碎屑1', uid:2 } },
    ];
    f.state.workshop.warehouse.pieces = [{ pieceCfgId:'木料1', uid:20 }];
    f.state.workshop.orders.shift();
    f.settings.loop.world = true;
    Object.assign(f.settings.homeland, { enabled:true, submitOrders:true, mergeOrders:true, takeWarehouse:true, warehouseBuffer:true,
      upgrade:true, targetLevel:2, unlockFloors:true, maxActions:8 });
    await serviceHomeland(f.client, config, f.options);
    assert.deepEqual(f.state.writes, [
      'DualCombinePutToWarehouseRequest', 'DualCombineTakeFromWarehouseRequest',
      'DualCombineMoveRequest', 'DualCombineSubmitOrderRequest',
    ]);
    f.client.serverClockOffsetMs += 1100;
    await serviceHomeland(f.client, config, f.options);
    assert.deepEqual(f.state.writes, [
      'DualCombinePutToWarehouseRequest', 'DualCombineTakeFromWarehouseRequest',
      'DualCombineMoveRequest', 'DualCombineSubmitOrderRequest', 'HomelandLevelUpRequest', 'HomelandUnlockRequest',
    ]);
    assert.deepEqual(f.state.workshop.warehouse.pieces.map(row => row.uid), [2]);
    assert.equal(f.state.home.level, 2);
    assert.equal(f.state.home.floor, 2);
  });
  await check('不限次数生产器保留负标记，按预算生产后合成并交单', async () => {
    const f=productionFixture();
    assert.match((await view(f,true)).orders[0].reason,/生产原料未开启/);
    f.settings.homeland.produceOrders=true;
    f.settings.homeland.dailyStaminaLimit=1;
    assert.match((await view(f,true)).orders[0].reason,/体力预算不足/);
    f.settings.homeland.dailyStaminaLimit=2;
    const preview=await view(f,true);
    assert.equal(preview.actions.find(row=>row.kind==='produceOrders').staminaCost,2);
    assert.deepEqual(f.state.writes,[]);
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['DualCombineProduceRequest','DualCombineMoveRequest','DualCombineSubmitOrderRequest']);
    assert.equal(f.ledger.confirmedCounters().homelandStamina,2);
    assert.equal(f.state.workshop.orders.length,0);
  });
  await check('有限生产器负值与冷却拦截，丢包通过真实落子和库存回读', async () => {
    const bad=productionFixture(true);
    Object.assign(bad.settings.homeland,{produceOrders:true,dailyStaminaLimit:5});
    assert.match((await view(bad,true)).orders[0].reason,/次数或冷却待同步/);
    bad.state.workshop.cells[0].piece.produceLeft=1;
    bad.state.workshop.cells[0].piece.produceCdTs=bad.now()+60;
    assert.match((await view(bad,true)).orders[0].reason,/冷却中/);
    const f=productionFixture();
    Object.assign(f.settings.homeland,{produceOrders:true,dailyStaminaLimit:2});
    f.state.writeHook=(_name,_body,apply)=>{apply();throw Error('回包丢失');};
    assert.equal((await manual(f,'produceOrders')).status,'confirmed');
    assert.equal(f.ledger.confirmedCounters().homelandStamina,2);
    const pending=productionFixture();
    Object.assign(pending.settings.homeland,{produceOrders:true,dailyStaminaLimit:5});
    pending.state.writeHook=()=>{pending.state.stamina-=2;throw Error('只有体力变化');};
    assert.equal((await manual(pending,'produceOrders')).status,'pending');
    assert.equal((await view(pending,true)).actions.filter(action=>!action.reason).length,0);
  });
  await check('体力回升时只凭对应生产回执和落子完成核对', async () => {
    for (const [receipt, balanceChange, status] of [
      ['matching', 1, 'confirmed'], ['missing', 1, 'pending'],
      ['wrongUid', 1, 'pending'], ['matching', -1, 'pending'],
    ]) {
      const f = productionFixture();
      Object.assign(f.settings.homeland, { produceOrders:true, dailyStaminaLimit:2 });
      f.state.writeHook = (_name, _body, apply) => {
        const reply = structuredClone(apply());
        f.state.stamina += balanceChange;
        if (receipt === 'missing') throw Error('生产回执丢失');
        if (receipt === 'wrongUid') reply.newPiece.piece.uid += 100;
        return reply;
      };
      assert.equal((await manual(f,'produceOrders')).status, status, receipt + ' · ' + balanceChange);
      assert.equal(f.ledger.confirmedCounters().homelandStamina ?? 0, status === 'confirmed' ? 2 : 0);
      if (status === 'pending') {
        const plan = await view(f,true);
        assert.equal(plan.pending.length, 1);
        assert.ok(plan.actions.every(action => action.reason));
      }
    }
  });
  await check('旧生产回执在恢复回读后结算一次并放行工坊与打扫', async () => {
    const f = productionFixture();
    Object.assign(f.settings.homeland, { produceOrders:true, dailyStaminaLimit:2, clean:true, dailyCoinLimit:3 });
    let failReadback = true;
    const read = f.client.request;
    f.client.request = async (name, ...args) => {
      if (failReadback && name === 'AllResourceRequest' && f.state.writes.includes('DualCombineProduceRequest')) {
        throw Error('生产后体力回读超时');
      }
      return read(name, ...args);
    };
    assert.equal((await manual(f,'produceOrders')).status, 'pending');
    assert.equal(f.ledger.pendingCounters().homelandStamina, 2);
    assert.ok(Object.values(f.ledger.keyRecords()).some(record => record.details.expected.receipt?.cellId === 2));

    failReadback = false;
    f.state.stamina = 120;
    const plan = await view(f,true);
    assert.deepEqual(plan.pending, []);
    for (const kind of ['mergeOrders','clean']) assert.ok(plan.actions.some(action => action.kind === kind && !action.reason), kind);
    assert.equal(f.ledger.pendingCounters().homelandStamina, 2, '只读预览不结算账本');
    assert.deepEqual(f.state.writes, ['DualCombineProduceRequest']);

    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes, ['DualCombineProduceRequest','DualCombineMoveRequest','DualCombineSubmitOrderRequest','HomelandFinishTaskRequest']);
    assert.equal(f.ledger.pendingCounters().homelandStamina ?? 0, 0);
    assert.equal(f.ledger.confirmedCounters().homelandStamina, 2);
    assert.equal(f.ledger.confirmedCounters().homelandProductions, 1);
    assert.equal(f.state.stamina, 120);
  });
  await check('已开始的订单跨轮优先，受限时只交其他齐备订单', async () => {
    const f = productionFixture();
    Object.assign(f.settings.homeland, { produceOrders:true, dailyStaminaLimit:2, maxActions:1 });
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['DualCombineProduceRequest']);
    delete f.state.workshop.cells.find(cell=>cell.cellId===2).piece;
    f.state.workshop.cells.push(
      {cellId:3,state:2,piece:{pieceCfgId:'鱼1',uid:41}},
      {cellId:4,state:2,piece:{pieceCfgId:'鱼1',uid:42}},
      {cellId:5,state:2,piece:{pieceCfgId:'碎屑1',uid:43}});
    f.state.workshop.orders.push(
      {slot:0,orderId:20,orderType:1,expireTs:f.now()+3600,reqs:[{pieceCfgId:'鱼2',count:1}]},
      {slot:2,orderId:21,reqs:[{pieceCfgId:'碎屑1',count:1}]});
    const next=await view(f,true);
    assert.equal(next.orders.find(row=>row.focused)?.slot,1);
    assert.match(next.orders.find(row=>row.slot===1).reason,/体力预算不足/);
    assert.match(next.orders.find(row=>row.slot===0).reason,/正在为订单 2 备料/);
    assert.equal(next.nextAction?.title,'提交工坊订单 3');
    f.client.serverClockOffsetMs+=301000;
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['DualCombineProduceRequest','DualCombineSubmitOrderRequest']);
    assert.equal(f.ledger.confirmedCounters().homelandStamina,2);
    f.state.workshop.orders=f.state.workshop.orders.filter(order=>order.slot!==1);
    assert.equal((await view(f,true)).nextAction?.kind,'mergeOrders');
  });
  await check('按订单合成所需生产器，制造开关和体力预算独立生效', async () => {
    const f=productionFixture();
    f.state.workshop.cells=[
      {cellId:0,state:2,piece:{pieceCfgId:'生产工具1',uid:8}},
      {cellId:1,state:2,piece:{pieceCfgId:'生产工具1',uid:9}},
      {cellId:2,state:2,piece:{pieceCfgId:'木料1',uid:10}},
      {cellId:3,state:2},
    ];
    Object.assign(f.settings.homeland,{produceOrders:true,dailyStaminaLimit:2,maxActions:4});
    assert.equal((await view(f,true)).actions.length,0);
    f.settings.homeland.buildProducers=true;
    assert.match((await view(f,true)).actions[0].title,/合成木料生产工具/);
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['DualCombineMoveRequest','DualCombineProduceRequest','DualCombineMoveRequest','DualCombineSubmitOrderRequest']);
    assert.equal(f.ledger.confirmedCounters().homelandStamina,2);
  });
  await check('制造链可从上游生产零件，保留已用过的有限次数生产器', async () => {
    const f=productionFixture();
    f.state.workshop.cells=[
      {cellId:0,state:2,piece:{pieceCfgId:'零件台1',uid:8,produceLeft:-1,produceCdTs:0}},
      {cellId:1,state:2,piece:{pieceCfgId:'木料1',uid:9}}, {cellId:2,state:2}, {cellId:3,state:2},
    ];
    Object.assign(f.settings.homeland,{produceOrders:true,buildProducers:true,dailyStaminaLimit:4,maxActions:6});
    assert.match((await view(f,true)).actions[0].title,/使用零件台生产/);
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['DualCombineProduceRequest','DualCombineProduceRequest','DualCombineMoveRequest','DualCombineProduceRequest']);
    f.client.serverClockOffsetMs+=1100;
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes.slice(4),['DualCombineMoveRequest','DualCombineSubmitOrderRequest']);
    assert.equal(f.ledger.confirmedCounters().homelandStamina,4);
    const retained=productionFixture();
    retained.state.workshop.cells=[
      {cellId:0,state:2,piece:{pieceCfgId:'备用工具1',uid:20,produceLeft:2,produceCdTs:0}},
      {cellId:1,state:2,piece:{pieceCfgId:'备用工具1',uid:21,produceLeft:3,produceCdTs:0}},
      {cellId:2,state:2,piece:{pieceCfgId:'木料1',uid:22}}, {cellId:3,state:2},
    ];
    Object.assign(retained.settings.homeland,{produceOrders:true,buildProducers:true,dailyStaminaLimit:4});
    assert.deepEqual((await view(retained,true)).actions,[]);
  });
  await check('工坊补给逐件取奖、免费开箱并回读体力，默认不自动处理', async () => {
    const f=suppliesFixture();
    assert.deepEqual((await view(f,true)).actions,[]);
    f.settings.homeland.useSupplies=true;
    assert.match((await view(f,true)).actions[0].title,/取出奖励区的体力箱/);
    assert.deepEqual(f.state.writes,[]);
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['DualCombineTakeFromChestRequest','DualCombineProduceRequest','DualCombineUsePieceRequest']);
    assert.equal(f.ledger.confirmedCounters().homelandRewardTakes,1);
    assert.equal(f.state.stamina,23);
  });
  await check('资源棋子优先合并，错误奖励回包不会结算领取', async () => {
    const f=suppliesFixture();
    f.state.workshop.chestCount=0;
    for(const cellId of [0,1]) f.state.workshop.cells[cellId].piece={pieceCfgId:'体力瓶1',uid:100+cellId};
    f.settings.homeland.useSupplies=true;
    assert.equal((await manual(f,'mergeSupplies')).status,'confirmed');
    f.state.writeHook=(_request,_body,apply)=>{const receipt=apply();receipt.reward.asset[0].num=12;return receipt;};
    assert.equal((await manual(f,'useSupplies')).status,'pending');
    assert.equal((await view(f,true)).pending.length,1);
  });
  await check('两次合成腾位先显示格位和预计空位，空位实到两格才提示领奖', async () => {
    const expectedItems = [{ name:'鱼', count:5 }];
    const f = spaceFixture(), full = await view(f);
    assert.equal(full.boardFree, 0);
    assert.deepEqual(full.warehouse, { used:5, capacity:5, items:expectedItems });
    assert.deepEqual(full.supply.guidance.steps, [
      { label:'将格位 302 和 303 的鱼合成生鱼片', freeAfter:1 },
      { label:'将格位 402 和 405 的鱼合成生鱼片', freeAfter:2 },
    ]);
    assert.equal(full.actions.some(row => row.kind === 'takeRewards'), false);
    f.settings.homeland.useSupplies = true;
    const automatic = await view(f, true);
    assert.deepEqual(automatic.supply.guidance.steps, full.supply.guidance.steps);
    assert.match(automatic.supply.guidance.note, /自动授权/);
    assert.deepEqual(automatic.actions, []);
    const one = await view(spaceFixture(1));
    assert.equal(one.boardFree, 1);
    assert.deepEqual(one.supply.guidance.steps, full.supply.guidance.steps.slice(1));
    assert.equal(one.actions.some(row => row.kind === 'takeRewards'), false);
    const ready = await view(spaceFixture(2));
    assert.equal(ready.boardFree, 2);
    assert.match(ready.supply.guidance.summary, /可领取奖励区的体力箱/);
    assert.equal(ready.actions.find(row => row.token === ready.supply.token)?.kind, 'takeRewards');
    assert.deepEqual(ready.warehouse.items, expectedItems);
    assert.deepEqual(f.state.writes, []);
  });
  await check('满盘满仓两步都安全才开始，逐次回读后领奖再重排订单', async () => {
    const f=spaceFixture(), workshop=f.state.workshop;
    Object.assign(f.settings.homeland,{useSupplies:true,mergeOrders:true,submitOrders:true,maxActions:4});
    workshop.newestPieceCfgId='木料2';
    workshop.orders[0].reqs=[{pieceCfgId:'木料2',count:1},{pieceCfgId:'鱼皮1',count:1}];
    const first=await view(f,true);
    assert.equal(first.boardFree,0);
    assert.match(first.nextAction?.title,/奖励区腾位/);
    assert.deepEqual(first.supply.guidance.steps.map(step=>step.freeAfter),[1,2]);
    assert.equal(first.actions.some(action=>action.kind==='takeRewards'),false);
    assert.deepEqual(f.state.writes,[]);
    let stage=0, checkpoint=0;
    f.state.writeHook=(name,body,apply)=>{
      const free=workshop.cells.filter(cell=>cell.state===2&&!cell.piece).length;
      assert.equal(workshop.cells.find(cell=>cell.cellId===404).piece.uid,404,'已保留的订单材料不能被腾位使用');
      if (stage>0) assert.ok(f.state.requests.slice(checkpoint).filter(x=>x==='DualCombineInfoRequest').length>=2,
        '前一步回读和本步发送前校验都必须发生');
      if (stage<2) {
        assert.equal(name,'DualCombineMoveRequest');
        assert.equal(free,stage);
        assert.deepEqual([body.fromCellId,body.toCellId],[[302,303],[402,405]][stage]);
      } else if (stage===2) {
        assert.equal(name,'DualCombineTakeFromChestRequest');
        assert.equal(free,2);
        assert.equal(workshop.chestCount,4);
      } else {
        assert.equal(name,'DualCombineSubmitOrderRequest');
        assert.equal(workshop.chestCount,3);
      }
      stage++; checkpoint=f.state.requests.length;
      return apply();
    };
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['DualCombineMoveRequest','DualCombineMoveRequest','DualCombineTakeFromChestRequest','DualCombineSubmitOrderRequest']);
    assert.equal(f.ledger.confirmedCounters().homelandRewardTakes,1);
    assert.equal(workshop.orders.length,0);
    assert.equal(workshop.warehouse.pieces.length,5);
  });
  await check('满盘缺少被授权的第二步或涉及订单预留时不先合一次', async () => {
    for (const blocked of ['onePair','reserved','missingSecondProtocol']) {
      const f=spaceFixture(), workshop=f.state.workshop;
      Object.assign(f.settings.homeland,{useSupplies:true,mergeOrders:true,submitOrders:false,maxActions:3});
      if (blocked==='reserved') workshop.orders[0].reqs.push({pieceCfgId:'鱼1',count:1});
      else {
        workshop.cells.find(cell=>cell.cellId===402).piece.pieceCfgId=blocked==='onePair'?'木料3':'体力瓶2';
        workshop.cells.find(cell=>cell.cellId===405).piece.pieceCfgId='碎屑2';
        if (blocked!=='onePair') {
          f.client.protocol={...f.client.protocol};
          delete f.client.protocol.DualCombineUsePieceResponse;
        }
      }
      const preview=await view(f,true);
      assert.equal(preview.boardFree,0,blocked);
      assert.equal(preview.nextAction,undefined,blocked);
      await serviceHomeland(f.client,config,f.options);
      assert.deepEqual(f.state.writes,[],blocked);
    }
  });
  await check('满盘开工后跨轮保留已确认的腾位链，先补第二格不抢跑订单', async () => {
    const f=spaceFixture(), workshop=f.state.workshop;
    const file=path.join(directory,'reward-space-zero-resume.json');
    const reopen=()=>createUsageLedger('reward-space-zero-resume',{file,now:()=>f.now()*1000});
    f.options.ledger=reopen();
    Object.assign(f.settings.homeland,{useSupplies:true,mergeOrders:true,submitOrders:false,maxActions:1});
    workshop.orders[0].reqs=[{pieceCfgId:'鱼2',count:1}];
    const advance=()=>{f.client.serverClockOffsetMs+=(f.settings.homeland.checkEverySeconds+1)*1000;f.options.ledger=reopen();};
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['DualCombineMoveRequest']);
    advance();
    f.settings.homeland.submitOrders=true;
    const middle=await view(f,true);
    assert.equal(middle.boardFree,1);
    assert.ok(middle.actions.some(action=>action.kind==='submitOrders'&&!action.reason));
    assert.match(middle.nextAction?.title,/奖励区腾位/);
    await serviceHomeland(f.client,config,f.options);
    advance();
    const ready=await view(f,true);
    assert.equal(ready.boardFree,2);
    assert.equal(ready.nextAction?.kind,'takeRewards');
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['DualCombineMoveRequest','DualCombineMoveRequest','DualCombineTakeFromChestRequest']);
  });
  await check('满盘腾位回读不实或第二组失效，不领奖、不重发未决合成', async () => {
    for (const scenario of ['missFirst','missSecond','pairChanged']) {
      const f=spaceFixture(), workshop=f.state.workshop;
      Object.assign(f.settings.homeland,{useSupplies:true,mergeOrders:true,submitOrders:false,maxActions:4});
      let calls=0;
      f.state.writeHook=(name,_body,apply)=>{
        assert.equal(name,'DualCombineMoveRequest',scenario);
        calls++;
        if (scenario==='missFirst' || scenario==='missSecond'&&calls===2) return {cells:[]};
        const reply=apply();
        if (scenario==='pairChanged') workshop.cells.find(cell=>cell.cellId===402).piece={pieceCfgId:'木料3',uid:990};
        return reply;
      };
      await serviceHomeland(f.client,config,f.options);
      const attempted=scenario==='missSecond'?2:1;
      assert.equal(f.state.writes.length,attempted,scenario);
      f.client.serverClockOffsetMs+=(f.settings.homeland.checkEverySeconds+1)*1000;
      await serviceHomeland(f.client,config,f.options);
      assert.equal(f.state.writes.length,attempted,scenario);
      const current=await view(f,true);
      assert.equal(current.pending.length,scenario==='pairChanged'?0:1,scenario);
      assert.equal(current.boardFree,scenario==='missFirst'?0:1,scenario);
      assert.equal(workshop.chestCount,4,scenario);
    }
  });
  await check('棋盘只剩一格时自动合成腾位，核对空位后领奖并重新规划订单', async () => {
    const f = spaceFixture(1), workshop = f.state.workshop;
    Object.assign(f.settings.homeland, { useSupplies:true, mergeOrders:true, submitOrders:true, maxActions:3 });
    workshop.newestPieceCfgId = '木料2';
    workshop.orders[0].reqs = [{ pieceCfgId:'木料2', count:1 }];
    const before = await view(f, true);
    assert.equal(before.boardFree, 1);
    assert.equal(before.warehouse.used, before.warehouse.capacity);
    assert.equal(before.nextAction?.kind, 'mergeOrders');
    assert.match(before.nextAction.title, /奖励区腾位/);
    assert.equal(before.actions.some(action => action.kind === 'takeRewards'), false);
    assert.deepEqual(f.state.writes, []);
    const report = [];
    f.state.writeHook = (request, _body, apply) => {
      if (request === 'DualCombineTakeFromChestRequest') {
        assert.equal(workshop.cells.filter(cell => cell.state === 2 && !cell.piece).length, 2);
        assert.equal(f.state.requests.at(-1), 'DualCombineInfoRequest');
      }
      return apply();
    };
    await serviceHomeland(f.client, config, { ...f.options, report:entry => report.push(entry) });
    assert.deepEqual(f.state.writes, [
      'DualCombineMoveRequest', 'DualCombineTakeFromChestRequest', 'DualCombineSubmitOrderRequest',
    ]);
    assert.ok(report.every(entry => entry.status === 'confirmed'));
    assert.equal(workshop.chestCount, 3);
    assert.deepEqual(workshop.orders, []);
  });
  await check('奖励区腾位保护订单预留且仍受合成和补给开关约束', async () => {
    for (const blocked of ['reserved', 'mergeDisabled', 'suppliesDisabled']) {
      const f = spaceFixture(1), workshop = f.state.workshop;
      Object.assign(f.settings.homeland, { useSupplies:true, mergeOrders:true, submitOrders:true, maxActions:2 });
      workshop.newestPieceCfgId = '木料2';
      workshop.orders[0].reqs = [{ pieceCfgId:'木料2', count:1 }];
      if (blocked === 'reserved') workshop.orders[0].reqs.push({ pieceCfgId:'鱼1', count:1 });
      if (blocked === 'mergeDisabled') f.settings.homeland.mergeOrders = false;
      if (blocked === 'suppliesDisabled') f.settings.homeland.useSupplies = false;
      const blockedPlan = await view(f, true);
      assert.equal(blockedPlan.actions.some(action => /奖励区腾位/.test(action.title)), false, blocked);
      await serviceHomeland(f.client, config, f.options);
      assert.deepEqual(f.state.writes, [], blocked);
    }
  });
  await check('合成只收到回执或回读仍少一格时都不取奖励', async () => {
    for (const confirmedMerge of [false, true]) {
      const f = spaceFixture(1), workshop = f.state.workshop;
      Object.assign(f.settings.homeland, { useSupplies:true, mergeOrders:true, submitOrders:true, maxActions:2 });
      workshop.newestPieceCfgId = '木料2';
      workshop.orders[0].reqs = [{ pieceCfgId:'木料2', count:1 }];
      workshop.cells.find(cell => cell.cellId === 303).piece.pieceCfgId = '碎屑2';
      const vacancy = workshop.cells.find(cell => cell.state === 2 && !cell.piece);
      f.state.writeHook = (request, _body, apply) => {
        assert.equal(request, 'DualCombineMoveRequest');
        if (!confirmedMerge) return { cells:[] };
        const receipt = apply();
        vacancy.piece = { pieceCfgId:'木料3', uid:909 };
        return receipt;
      };
      await serviceHomeland(f.client, config, f.options);
      assert.deepEqual(f.state.writes, ['DualCombineMoveRequest']);
      const after = await view(f, true);
      assert.equal(after.boardFree, 1);
      assert.equal(after.pending.length, confirmedMerge ? 0 : 1);
      assert.equal(after.actions.some(action => action.kind === 'takeRewards'), false);
      assert.equal(workshop.chestCount, 4);
    }
  });
  await check('奖励区可先安全腾位，奖品身份未同步时仍不发领取请求', async () => {
    const f = spaceFixture(1);
    Object.assign(f.settings.homeland, { useSupplies:true, mergeOrders:true, maxActions:2 });
    f.state.workshop.newestPieceCfgId = '';
    await serviceHomeland(f.client, config, f.options);
    assert.deepEqual(f.state.writes, ['DualCombineMoveRequest']);
    const after = await view(f, true);
    assert.equal(after.boardFree, 2);
    assert.equal(after.actions.some(action => action.kind === 'takeRewards'), false);
  });
  await check('分轮确认奖励区腾位后先领取，再恢复原订单优先级', async () => {
    const f = spaceFixture(1);
    Object.assign(f.settings.homeland, { useSupplies:true, mergeOrders:true, submitOrders:false, maxActions:1 });
    f.state.workshop.orders[0].reqs = [{ pieceCfgId:'鱼2', count:1 }];
    await serviceHomeland(f.client, config, f.options);
    assert.deepEqual(f.state.writes, ['DualCombineMoveRequest']);
    f.settings.homeland.submitOrders = true;
    const next = await view(f, true);
    assert.equal(next.boardFree, 2);
    assert.equal(next.nextAction?.kind, 'takeRewards');
    assert.ok(next.actions.some(action => action.kind === 'submitOrders' && !action.reason));
  });
  await check('腾位保留订单现成棋子和待合成资源，信息缺失时显示待同步', async () => {
    const f = spaceFixture();
    f.state.workshop.orders[0].reqs.push({ pieceCfgId:'鱼1', count:2 }, { pieceCfgId:'体力瓶2', count:1 });
    f.state.workshop.cells.push({ cellId:503, state:2, piece:{ pieceCfgId:'体力瓶1', uid:503 } });
    const held = await view(f);
    assert.deepEqual(held.supply.guidance.steps, [{ label:'将格位 402 和 405 的鱼合成生鱼片', freeAfter:1 }]);
    assert.match(held.supply.guidance.note, /仍缺 1 格/);
    assert.deepEqual(f.state.writes, []);
    f.state.workshop.cells = [];
    delete f.state.workshop.warehouse;
    const unknown = await view(f);
    assert.equal(unknown.boardFree, null);
    assert.equal(unknown.warehouse.items, null);
    assert.match(unknown.supply.reason, /空位待同步/);
  });
  await check('满盘满仓无订单时先腾棋盘，留出盘仓配对，分轮确认后两处都有空位', async () => {
    const f = fullStorageFixture();
    f.settings.homeland.maxActions = 1;
    const file = path.join(directory, 'space-resume.json');
    const reopen = () => createUsageLedger('space-resume', { file, now:() => f.now()*1000 });
    f.options.ledger = reopen();
    const full = await view(f,true);
    assert.equal(full.boardFree,0);
    assert.equal(full.warehouse.used,full.warehouse.capacity);
    assert.match(full.nextAction.title,/鱼 ×2 → 生鱼片/);
    assert.deepEqual(f.state.writes,[]);
    for (const [kind, free, used] of [['mergeOrders',1,1],['takeWarehouse',0,0],['mergeOrders',1,0]]) {
      const plan = await view(f,true);
      assert.equal(plan.nextAction.kind,kind);
      await serviceHomeland(f.client,config,f.options);
      const actual = await view(f);
      assert.deepEqual([actual.boardFree,actual.warehouse.used],[free,used]);
      f.client.serverClockOffsetMs += (f.settings.homeland.checkEverySeconds + 1)*1000;
      f.options.ledger = reopen();
    }
    assert.deepEqual(f.state.writes,['DualCombineMoveRequest','DualCombineTakeFromWarehouseRequest','DualCombineMoveRequest']);
    assert.equal((await view(f,true)).space,undefined);
    await serviceHomeland(f.client,config,f.options);
    assert.equal(f.state.writes.length,3);
    assert.equal(f.state.stamina,17);
  });
  await check('纯仓库配对先核足两个棋盘空位，只有一格时暂停取料', async () => {
    const short = fullStorageFixture(['木料1','木料1','生产器1'], ['鱼1','鱼1']);
    await serviceHomeland(short.client,config,short.options);
    assert.deepEqual(short.state.writes,['DualCombineMoveRequest']);
    assert.match((await view(short,true)).space.reason,/还需要一个棋盘空位/);

    const f = fullStorageFixture(['木料1','木料1','碎屑1','碎屑1','生产器1'], ['鱼1','鱼1']);
    await serviceHomeland(f.client,config,f.options);
    f.client.serverClockOffsetMs += (f.settings.homeland.checkEverySeconds + 1)*1000;
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['DualCombineMoveRequest','DualCombineMoveRequest',
      'DualCombineTakeFromWarehouseRequest','DualCombineTakeFromWarehouseRequest','DualCombineMoveRequest']);
    assert.equal((await view(f,true)).boardFree,1);
    assert.equal(f.state.workshop.warehouse.pieces.length,0);
  });
  await check('订单优先且余料整理保留成品、低阶用料、锁定棋子和生产器', async () => {
    const ready = fullStorageFixture(['木料1','木料1','碎屑2'], ['鱼1']);
    ready.state.workshop.orders = [{ slot:0, orderId:17, reqs:[{ pieceCfgId:'碎屑2', count:1 }] }];
    assert.equal((await view(ready,true)).nextAction.kind,'submitOrders');
    await serviceHomeland(ready.client,config,ready.options);
    assert.deepEqual(ready.state.writes,['DualCombineSubmitOrderRequest']);

    const f = fullStorageFixture(['木料1','木料1','木料2','碎屑1','碎屑1','生产器1','生产器1','鱼1','鱼1'], ['体力瓶1']);
    f.state.workshop.cells.at(-1).state = 1;
    f.state.workshop.orders = [{ slot:0, orderId:18, reqs:[{ pieceCfgId:'木料3', count:1 },{ pieceCfgId:'鱼6', count:1 }] }];
    assert.match((await view(f,true)).nextAction.title,/碎屑 ×2 → 再生板/);
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['DualCombineMoveRequest']);
    const pieces = f.state.workshop.cells.filter(cell => cell.piece).map(cell => cell.piece.pieceCfgId);
    assert.deepEqual(pieces,['木料1','木料1','木料2','碎屑2','生产器1','生产器1','鱼1','鱼1']);
    assert.equal(f.state.workshop.cells.at(-1).state,1);

    const blocked = fullStorageFixture(['木料1','木料2','鱼1'], ['鱼1','鱼1']);
    delete blocked.state.workshop.warehouse.warehouseCap;
    assert.equal((await view(blocked,true)).space,undefined);
    blocked.state.workshop.warehouse.warehouseCap = 2;
    assert.match((await view(blocked,true)).space.reason,/棋盘没有可安全合成的余料配对/);
    await serviceHomeland(blocked.client,config,blocked.options);
    assert.deepEqual(blocked.state.writes,[]);

    const disabled = fullStorageFixture();
    disabled.settings.homeland.mergeOrders = false;
    assert.equal((await view(disabled,true)).space,undefined);
    await serviceHomeland(disabled.client,config,disabled.options);
    assert.deepEqual(disabled.state.writes,[]);

    const dish = fullStorageFixture(['鱼5','鱼5','鱼皮4','鱼皮4'], ['体力瓶1']);
    assert.match((await view(dish,true)).nextAction.title,/烤鱼丸 ×2 → 烤鱼/);
    await serviceHomeland(dish.client,config,dish.options);
    assert.deepEqual(dish.state.writes,['DualCombineMoveRequest']);
    assert.equal(dish.state.workshop.cells.filter(cell => cell.piece?.pieceCfgId === '鱼皮4').length,2);
  });
  await check('满仓取料回包未知先等核验，确认后续接原配对，回读变化时停下', async () => {
    const f = fullStorageFixture();
    let applyLate;
    f.state.writeHook = (name, _body, apply) => {
      if (name !== 'DualCombineTakeFromWarehouseRequest') return apply();
      applyLate = apply;
      throw Error('模拟取料回执超时');
    };
    await serviceHomeland(f.client,config,f.options);
    assert.equal((await view(f,true)).pending.length,1);
    f.client.serverClockOffsetMs += (f.settings.homeland.checkEverySeconds + 1)*1000;
    await serviceHomeland(f.client,config,f.options);
    assert.equal(f.state.writes.length,2);
    applyLate();
    assert.match((await view(f,true)).nextAction.title,/木料 ×2 → 木板/);
    f.client.serverClockOffsetMs += (f.settings.homeland.checkEverySeconds + 1)*1000;
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['DualCombineMoveRequest','DualCombineTakeFromWarehouseRequest','DualCombineMoveRequest']);
    assert.deepEqual((await view(f,true)).pending,[]);

    const changed = fullStorageFixture();
    changed.state.writeHook = (name, _body, apply) => {
      const reply = apply();
      if (name === 'DualCombineTakeFromWarehouseRequest') {
        changed.state.workshop.orders.push({ slot:0, orderId:19, reqs:[{ pieceCfgId:'木料1', count:4 }] });
      }
      return reply;
    };
    await serviceHomeland(changed.client,config,changed.options);
    assert.deepEqual(changed.state.writes,['DualCombineMoveRequest','DualCombineTakeFromWarehouseRequest']);
    assert.equal(changed.state.workshop.cells.filter(cell => cell.piece?.pieceCfgId === '木料1').length,3);
  });
  await check('开局没有订单也可解锁带网格，服务器露出下一格后才继续', async () => {
    const f = unlockFixture(['石头2','石头2','石头2','石头2']);
    const cells = f.state.workshop.cells;
    [cells[1].state, cells[2].state, cells[3].state] = [1,0,2];
    const plan = await view(f,true);
    assert.deepEqual(plan.orders,[]);
    assert.match(plan.nextAction.title,/解锁格位 1 · 合成石堆/);
    assert.deepEqual(f.state.writes,[]);
    f.state.writeHook = (name, body, apply) => {
      const result = apply();
      if (name === 'DualCombineMoveRequest' && body.toCellId === 1) cells[2].state = 1;
      return result;
    };
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['DualCombineMoveRequest','DualCombineMoveRequest']);
    assert.equal(cells[1].piece.pieceCfgId,'石头3');
    assert.equal(cells[2].piece.pieceCfgId,'石头3');
    assert.equal((await view(f,true)).boardFree,2);
  });
  await check('带网格缺配对棋子时可用仓库现货或低阶材料，按现有权限逐步回读', async () => {
    const stored = unlockFixture(['碎屑1','石头2','石头2'],['石头2']);
    delete stored.state.workshop.cells[0].piece;
    stored.settings.homeland.takeWarehouse = false;
    assert.match((await view(stored,true)).unlock.reason,/缺少可用的同级配对棋子/);
    assert.deepEqual(stored.state.writes,[]);
    stored.settings.homeland.takeWarehouse = true;
    assert.equal((await view(stored,true)).nextAction.kind,'takeWarehouse');
    await serviceHomeland(stored.client,config,stored.options);
    assert.deepEqual(stored.state.writes,['DualCombineTakeFromWarehouseRequest','DualCombineMoveRequest']);
    assert.equal(stored.state.workshop.cells[1].piece.pieceCfgId,'石头3');

    const combined = unlockFixture(['石头1','石头1','石头2','石头2']);
    const plan = await view(combined,true);
    assert.match(plan.nextAction.title,/配对备料 · 合成海石/);
    await serviceHomeland(combined.client,config,combined.options);
    assert.deepEqual(combined.state.writes,['DualCombineMoveRequest','DualCombineMoveRequest']);
    assert.equal(combined.state.workshop.cells[2].piece.pieceCfgId,'石头3');
    assert.equal(combined.state.workshop.cells[3].state,0);
  });
  await check('带网格解锁保留订单所需低阶材料，只能从可用格移动', async () => {
    const f = unlockFixture();
    f.state.workshop.orders = [{ slot:0, orderId:21, reqs:[{ pieceCfgId:'石头3', count:1 },{ pieceCfgId:'木料3', count:1 }] }];
    assert.equal((await view(f,true)).nextAction,undefined);
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,[]);
    f.state.workshop.orders = [];
    f.state.workshop.cells[0].state = 1;
    assert.match((await view(f,true)).unlock.reason,/缺少可用的同级配对棋子/);
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,[]);
  });
  await check('满盘补料先合成解锁，烤鱼可作为合成产物交单', async () => {
    const f = productionFixture();
    f.settings.homeland.produceOrders = true;
    f.settings.homeland.dailyStaminaLimit = 2;
    f.state.workshop.cells.splice(2,1,
      { cellId:2, state:2, piece:{ pieceCfgId:'碎屑1', uid:10 } },
      { cellId:3, state:1, piece:{ pieceCfgId:'碎屑1', uid:11 } });
    f.state.workshop.warehouse = { pieces:[{ pieceCfgId:'鱼1', uid:20 }], warehouseCap:1 };
    const full = await view(f,true);
    assert.equal(full.boardFree,0);
    assert.match(full.actions.find(row=>row.kind==='mergeOrders')?.title,/解锁格位 3/);
    assert.deepEqual(f.state.writes,[]);
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['DualCombineMoveRequest','DualCombineProduceRequest','DualCombineMoveRequest','DualCombineSubmitOrderRequest']);
    assert.equal(f.state.workshop.cells.find(cell=>cell.cellId===3)?.piece?.pieceCfgId,'碎屑2');
    assert.equal(f.ledger.confirmedCounters().homelandStamina,2);

    const fish = spaceFixture();
    fish.state.workshop.cells.find(cell=>cell.cellId===302).piece.pieceCfgId = '鱼5';
    fish.state.workshop.cells.find(cell=>cell.cellId===303).piece.pieceCfgId = '鱼5';
    fish.state.workshop.cells.find(cell=>cell.cellId===404).piece.pieceCfgId = '鱼皮3';
    const planned = await view(fish);
    assert.match(planned.actions.find(row=>row.token===planned.orders[0].token)?.title,/合成烤鱼/);
    assert.equal((await manual(fish,'mergeOrders')).status,'confirmed');
    assert.equal((await view(fish)).orders[0].status,'ready');
  });
  await check('两份产币鱼胶可按订单合成鱼胶汤并交单，其他订单的成品仍预留', async () => {
    const f = fishSoupFixture();
    const manualPlan = await view(f), automationPlan = await view(f,true);
    assert.equal(manualPlan.actions.find(row=>row.token===manualPlan.orders[0].token)?.title,'合成鱼胶汤');
    assert.equal(automationPlan.actions.find(row=>!row.reason)?.kind,'mergeOrders');
    assert.deepEqual(f.state.writes,[]);
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['DualCombineMoveRequest','DualCombineSubmitOrderRequest']);
    assert.deepEqual(f.state.workshop.orders,[]);
    assert.equal(f.state.stamina,17);

    const reserved = fishSoupFixture();
    reserved.state.workshop.orders.push({ slot:0, orderId:17, reqs:[{ pieceCfgId:'鱼皮4', count:1 }] });
    const held = await view(reserved,true);
    assert.equal(held.orders.find(row=>row.slot===0).status,'ready');
    assert.ok(!held.actions.some(row=>row.kind==='mergeOrders'));
  });
  await check('鱼胶汤缺料能计划生产鱼皮并遵守体力限额，其他订单腾位保留产币棋子', async () => {
    const f = fishSoupFixture(false);
    const next = await view(f,true);
    assert.deepEqual(next.orders[0].productionNeeds.at(-1),{id:'鱼皮1',name:'鱼皮',count:8});
    assert.equal(next.actions.find(row=>!row.reason)?.title,'使用咸鱼风干机生产');
    f.settings.homeland.dailyStaminaLimit = 0;
    assert.equal((await view(f,true)).actions.find(row=>!row.reason)?.title,'使用咸鱼风干机生产');
    f.settings.homeland.dailyStaminaLimit = 1;
    assert.equal((await manual(f,'produceOrders')).status,'confirmed');
    assert.equal(f.ledger.confirmedCounters().homelandStamina,1);
    assert.deepEqual(f.state.writes,['DualCombineProduceRequest']);
    assert.match((await view(f,true)).orders[0].reason,/今日工坊生产体力预算不足/);

    const other = productionFixture();
    Object.assign(other.settings.homeland,{produceOrders:true,dailyStaminaLimit:4,takeWarehouse:true,warehouseBuffer:true});
    other.state.workshop.cells.splice(2,1,
      { cellId:2, state:2, piece:{ pieceCfgId:'鱼皮4', uid:10 } },
      { cellId:3, state:2, piece:{ pieceCfgId:'鱼皮4', uid:11 } });
    other.state.workshop.warehouse = { pieces:[{ pieceCfgId:'鱼1', uid:20 }], warehouseCap:1 };
    const full = await view(other,true);
    assert.match(full.orders[0].reason,/仓库已满/);
    assert.ok(!full.actions.some(row=>row.kind==='mergeOrders' || row.kind==='warehouseBuffer'));
  });
  await check('入住房间与摆放选闲置项，关闭开关或满容量停止', async () => {
    const defaults = defaultSettings().homeland;
    assert.ok(['settleHeroes','decorate','buyDecorations'].every(key=>defaults[key]===false));
    const f = arrangementFixture();
    f.settings.homeland.buyDecorations = false;
    const plan = await view(f,true);
    assert.match(plan.actions.find(row=>row.kind==='settleHeroes')?.title,/新入住.*第 1 层/);
    assert.equal(plan.actions.find(row=>row.kind==='decorate')?.title,'在第 1 层摆放木凳');
    assert.ok(!f.state.requests.includes('HomelandShopRequest'));
    assert.deepEqual(f.state.writes,[]);
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['HomelandPutHeroRequest','HomelandPutRequest']);
    assert.deepEqual(f.state.home.hero.map(hero=>hero.heroId),['原住英雄','新入住']);
    assert.equal(f.state.home.orna[0].ornaId,10002);
    f.state.home.orna.push({ ornaId:30001, floor:1, pos:0, index:2 });
    f.settings.homeland.buyDecorations = true;
    const full = await view(f,true);
    assert.deepEqual(full.actions,[]);
    assert.ok(full.arrangementNotes.some(note=>note.includes('容量')));
  });
  await check('装扮购买核对报价与币预算，到账后才安排摆放', async () => {
    const f = arrangementFixture();
    f.settings.homeland.settleHeroes = false;
    f.state.furniture = [];
    f.settings.homeland.keepCoins = 190;
    const blocked = await view(f,true);
    assert.match(blocked.actions.find(row=>row.kind==='buyDecorations')?.reason,/低于保留量/);
    f.settings.homeland.keepCoins = 0;
    f.settings.homeland.dailyCoinLimit = 19;
    assert.match((await view(f,true)).actions.find(row=>row.kind==='buyDecorations')?.reason,/预算不足/);
    f.settings.homeland.dailyCoinLimit = 60;
    f.state.decorShop[0].price.num = 21;
    assert.deepEqual((await view(f,true)).actions,[]);
    assert.deepEqual(f.state.writes,[]);
    f.state.decorShop[0].price.num = 20;
    await serviceHomeland(f.client,config,f.options);
    assert.deepEqual(f.state.writes,['HomelandShopBuyRequest','HomelandPutRequest']);
    assert.equal(f.ledger.confirmedCounters().homelandCoins,20);
    assert.equal(f.state.home.orna[0].ornaId,30001);

    const unknown = arrangementFixture();
    unknown.state.furniture = [];
    unknown.state.writeHook = name => {
      assert.equal(name,'HomelandShopBuyRequest');
      unknown.state.coins -= 20; unknown.state.spent += 20;
      throw Error('购买回执丢失');
    };
    assert.equal((await manual(unknown,'buyDecorations')).status,'pending');
    assert.equal((await view(unknown,true)).pending.length,1);
    assert.equal((await view(unknown,true)).actions.every(action=>action.reason),true);
  });
  await check('业务回包并发读取但排空失败组，之后才读取库存', async () => {
    const f=fixture(), read=f.client.request;
    let release, shopStarted, finished=false;
    const held=new Promise(resolve=>{ release=resolve; });
    const notified=new Promise(resolve=>{ shopStarted=resolve; });
    f.client.request=async (name,...args)=>{
      if(name==='DualCombineInfoRequest') await held;
      if(name==='ShopInfoRequest'){shopStarted();throw Error('商店读取失败');}
      return read(name,...args);
    };
    const pending=view(f).catch(error=>error).finally(()=>{finished=true;});
    await notified;
    assert.equal(finished,false);
    assert.ok(!f.state.requests.includes('AllItemRequest'));
    release();
    assert.match((await pending).message,/商店读取失败/);
    assert.ok(!f.state.requests.includes('AllItemRequest'));
  });
  await check('家园确认一步后让出队列，下一秒接续且累计遵守本轮上限', async () => {
    const f=suppliesFixture();
    Object.assign(f.settings.homeland,{useSupplies:true,maxActions:2});
    const options={...f.options,shouldYield:()=>true};
    await serviceHomeland(f.client,config,options);
    assert.deepEqual(f.state.writes,['DualCombineTakeFromChestRequest']);
    assert.ok(homelandWakeAt(f.client,options)-Date.now()<=1000);
    f.client.serverClockOffsetMs+=1100;
    await serviceHomeland(f.client,config,options);
    assert.deepEqual(f.state.writes,['DualCombineTakeFromChestRequest','DualCombineProduceRequest']);
    assert.ok(homelandWakeAt(f.client,options)-Date.now()>250000);
  });
  await check('仅领取回包免费商品，零预算不限，关开关或保留量不足时正确拦截', async () => {
    const f = fixture();
    f.state.home.level = 2;
    f.state.shop[2].price = { id: 'RUBY', num: 1 };
    const defaultView = await view(f);
    assert.equal(defaultView.actions.filter(row => row.kind === 'freeBox').length, 2);
    assert.equal(defaultView.actions.find(row => row.kind === 'tech').reason, '');
    f.settings.homeland.dailyCoinLimit = 53;
    f.settings.homeland.keepCoins = 180;
    assert.match((await view(f)).actions.find(row => row.kind === 'tech').reason, /保留量/);
    f.settings.homeland.keepCoins = 100;
    assert.equal((await manual(f, 'clean')).status, 'confirmed');
    assert.equal((await manual(f, 'tech')).status, 'confirmed');
    assert.equal(f.ledger.confirmedCounters().homelandCoins, 53);
    assert.match((await view(f)).actions.find(row => row.kind === 'unlockFloors').title, /第 2 层/);
    Object.assign(f.settings.homeland, { enabled: true, freeStamina: true });
    f.settings.loop.world = false;
    assert.deepEqual((await view(f, true)).actions, []);
    await serviceHomeland(f.client, config, f.options);
    assert.equal(f.state.writes.length, 2);
  });
  await check('发送前撤销授权撤回预留，回包丢失用对应证据确认', async () => {
    const f = fixture();
    f.settings.loop.world = true;
    Object.assign(f.settings.homeland, { enabled: true, freeStamina: true });
    f.state.beforeSend = () => { f.settings.homeland.freeStamina = false; };
    await serviceHomeland(f.client, config, f.options);
    assert.deepEqual(f.state.writes, []);
    assert.deepEqual(f.ledger.keyRecords(), {});
    f.state.beforeSend = null;
    f.state.writeHook = (name, wire, apply) => { apply(); throw Error('模拟回包丢失'); };
    assert.equal((await manual(f, 'freeStamina')).status, 'confirmed');
    assert.equal((await view(f)).freeStamina, true);
  });
  await check('仅订单消失仍待确认；昨日免费未知归档，新日可领', async () => {
    const order = fixture();
    order.state.writeHook = () => { order.state.workshop.orders = order.state.workshop.orders.filter(row => row.slot !== 0); };
    assert.equal((await manual(order, 'submitOrders')).status, 'pending');
    assert.equal((await view(order)).actions.filter(row => !row.reason).length, 0);
    assert.equal(order.ledger.snapshot().uncertain, 1);
    const f = fixture();
    f.state.writeHook = () => { throw Error('模拟交易结果未知'); };
    assert.equal((await manual(f, 'freeStamina')).status, 'pending');
    assert.equal((await view(f)).pending.length, 1);
    f.client.serverClockOffsetMs += 86400000;
    assert.equal((await view(f)).pending.length, 0);
    assert.equal(f.ledger.snapshot().uncertain, 1);
    f.state.writeHook = null;
    assert.equal((await manual(f, 'freeStamina')).status, 'confirmed');
    assert.ok(Object.values(f.ledger.keyRecords()).some(row => row.expired && row.details.outcome === 'unknown' && !row.confirmed));
    assert.equal(f.ledger.snapshot().uncertain, 0);
  });
  await check('钻石购体力按日分档，复核授权、余额保留和额度，拒绝旧报价', async () => {
    const f = fixture();
    const quote = async () => (await view(f)).staminaPurchase;
    const initial = await quote();
    assert.deepEqual([initial.bought, initial.limit, initial.diamondCost, initial.staminaGain], [0, 3, 100, 100]);
    assert.match(initial.reason, /权限/);
    const buy = token => executeHomeland(f.client, config, { ...f.options, token });
    await assert.rejects(buy(initial.token), /权限/);
    Object.assign(f.settings.resources, { allowDiamonds:true, diamondDailyLimit:99 });
    assert.match((await quote()).reason, /额度/);
    Object.assign(f.settings.resources, { diamondDailyLimit:600, diamondThreshold:901 });
    assert.match((await quote()).reason, /保留量/);
    f.settings.resources.diamondThreshold = 0;
    f.state.beforeSend = () => { f.settings.resources.allowDiamonds = false; };
    assert.equal((await buy((await quote()).token)).status, 'waiting');
    assert.deepEqual(f.state.writes, []);
    assert.equal(f.ledger.pendingCounters().diamonds ?? 0, 0);
    f.state.beforeSend = null;
    f.settings.resources.allowDiamonds = true;

    assert.ok(!(await view(f, true)).actions.some(row => row.kind === 'buyStamina'));
    const first = await quote();
    f.state.stamina++;
    assert.equal((await buy(first.token)).status, 'confirmed');
    assert.deepEqual([f.state.stamina, f.state.diamonds, f.state.workshop.lastFreeStaminaTime], [118, 900, 0]);
    await assert.rejects(buy(first.token), /状态已变化/);
    assert.equal((await quote()).diamondCost, 200);
    assert.equal((await manual(f, 'buyStamina')).status, 'confirmed');
    assert.equal((await quote()).diamondCost, 300);
    assert.equal((await manual(f, 'buyStamina')).status, 'confirmed');
    assert.match((await quote()).reason, /次数已用完/);
    assert.equal(f.ledger.confirmedCounters().diamonds, 600);
    assert.equal(f.ledger.confirmedCounters().homelandStamina ?? 0, 0);
    assert.equal(f.state.writes.length, 3);
  });
  await check('付费体力丢回包仍可凭真实变化确认，未知同日防重、跨日保留原记录', async () => {
    const f = fixture();
    f.settings.resources.allowDiamonds = true;
    f.state.writeHook = (name, wire, apply) => { apply(); throw Error('模拟付费回包丢失'); };
    assert.equal((await manual(f, 'buyStamina')).status, 'confirmed');
    f.state.writeHook = () => { throw Error('模拟付费结果未知'); };
    assert.equal((await manual(f, 'buyStamina')).status, 'pending');
    const pending = await view(f);
    assert.match(pending.staminaPurchase.reason, /待确认/);
    assert.equal(f.ledger.pendingCounters().diamonds, 200);
    assert.equal(f.state.writes.length, 2);
    f.client.serverClockOffsetMs += 86400000;
    f.state.workshop.buyStaminaTimes = 0;
    f.state.diamonds = 100;
    f.state.writeHook = null;
    assert.equal((await manual(f, 'buyStamina')).status, 'confirmed');
    assert.ok(Object.values(f.ledger.keyRecords()).some(row => row.expired && !row.confirmed &&
      row.details.expected.kind === 'buyStamina' && row.details.outcome === 'unknown'));
    assert.equal(f.ledger.confirmedCounters().diamonds, 100);
    assert.equal(f.ledger.pendingCounters().diamonds ?? 0, 0);
  });
  await check('真实控制台 HTTP 读、预览、防重与手动确认', async () => {
    const f = fixture();
    f.settings.resources.allowDiamonds = true;
    saveAutomationSettings('homeland-fixture', f.settings, { revision:0 });
    const { app, url } = await fixtureConsole(f);
    const post = (route, payload) => fetch(url + route, { method: 'POST', body: JSON.stringify(payload),
      headers: { 'content-type': 'application/json' } });
    try {
      const before = fs.readFileSync(path.join(directory, 'accounts.json'), 'utf8');
      const saved = path.join(directory, 'automation-settings.json');
      const beforeSaved = fs.existsSync(saved) ? fs.readFileSync(saved, 'utf8') : null;
      const html = await fetch(url).then(response => response.text());
      assert.match(html, /data-resource-tab="homeland"/);
      assert.match(html, /id="homeland-buy-stamina"/);
      const home = await fetch(url + '/api/homeland').then(response => response.json());
      assert.equal(home.available, true, home.error);
      assert.equal(home.staminaPurchase.reason, '');
      assert.equal(home.staminaPurchase.diamondCost, 100);
      const token = home.actions.find(row => row.kind === 'freeStamina').token;
      assert.equal((await post('/api/homeland/action', { token })).status, 400);
      const settings = defaultSettings();
      settings.loop.world = true;
      Object.assign(settings.homeland, { enabled: true, submitOrders: true, mergeOrders: true });
      const preview = await post('/api/settings/preview', { settings, category: 'homeland' }).then(response => response.json());
      assert.equal(preview.actions.length, 1, preview.error);
      assert.equal(preview.actions[0].kind, 'mergeOrders');
      assert.deepEqual(f.state.writes, []);
      assert.equal((await post('/api/homeland/action', { token, confirm: true }).then(response => response.json())).status, 'confirmed');
      assert.equal((await post('/api/homeland/action', { token, confirm: true })).status, 400);
      assert.deepEqual(f.state.writes, ['DualCombineBuyStaminaRequest']);
      f.state.workshop = spaceFixture().state.workshop;
      const full = await fetch(url + '/api/homeland').then(response => response.json());
      const room = await post('/api/settings/preview', { settings:defaultSettings(), category:'homeland' }).then(response => response.json());
      assert.equal(room.homelandSupply.steps.length, 2, room.error);
      assert.deepEqual(room.homelandSupply.steps, full.supply.guidance.steps);
      assert.match(room.homelandSupply.note, /自动授权/);
      assert.deepEqual(room.actions, []);
      settings.homeland.useSupplies = true;
      const autoRoom = await post('/api/settings/preview', { settings, category:'homeland' }).then(response => response.json());
      assert.deepEqual(autoRoom.homelandSupply.steps, full.supply.guidance.steps);
      assert.equal(autoRoom.actions.length,1);
      assert.match(autoRoom.actions[0].label,/奖励区腾位/);
      assert.deepEqual(f.state.writes, ['DualCombineBuyStaminaRequest']);
      const paid = { token:full.staminaPurchase.token, confirm:true };
      assert.equal((await post('/api/homeland/action', paid).then(response => response.json())).status, 'confirmed');
      assert.equal((await post('/api/homeland/action', paid)).status, 400);
      const next = await fetch(url + '/api/homeland').then(response => response.json());
      assert.deepEqual([next.staminaPurchase.bought, next.staminaPurchase.balance, next.staminaPurchase.diamondCost], [1, 900, 200]);
      assert.deepEqual(f.state.writes, ['DualCombineBuyStaminaRequest', 'DualCombineBuyStaminaRequest']);
      assert.equal(fs.readFileSync(path.join(directory, 'accounts.json'), 'utf8'), before);
      assert.equal(fs.existsSync(saved) ? fs.readFileSync(saved, 'utf8') : null, beforeSaved);
    } finally { await app.close(); }
  });
}
