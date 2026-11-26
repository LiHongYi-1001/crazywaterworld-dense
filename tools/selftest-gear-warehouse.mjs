import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createUsageLedger } from '../src/automation-settings.mjs';
import { loadConfig } from '../src/config.mjs';
import { gearOperation, matchesGearTargets, readGearWarehouse, readPetRerolls, runGearAutomation } from '../src/gear-warehouse.mjs';
import { uidText } from '../src/hero-equipment.mjs';
import { loadProtocol } from '../src/proto.mjs';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-gear-test-'));
process.env.CW_DATA_DIR = directory;
const config = loadConfig(), protocol = loadProtocol();
const player = { worldId:'2002006638', playerId:'9007199254740999', level:80 };
const red = config.tables.EquipCfg.data.find(row => row.qualityIndex === 5);
const growth = config.tables.EquipAttrCfg.data.find(row => row.id === red.id && Number(row.star) === 0);
const attrId = config.tables.EquipRandomAttrLibCfg.data.find(row => row.libId === growth.extraAtts[0]).baseAttr[0];
const attrKey = config.tables.AdditionAttrOverviewCfg.data.find(row => row.id === attrId).enhanceAttr;
const code = protocol.EnhanceAttr[attrKey];
const uid = '9007199254740997';

function fixture(account) {
  const row = { uid, equipId:red.id, level:135, star:0, attr:[{ attr:code, value:100, rating:1 }, { attr:code, value:120, rating:1 }], rerollAttrs:[] };
  const client = new EventEmitter(), sent = [], spent = { '红装备洗炼石':100, '锁定石':3 };
  client.protocol = protocol;
  const bag = () => Object.entries(spent).map(([itemId, num]) => ({ itemId, num }));
  client.request = async name => {
    if (name === 'EquipsRequest') return { equip:[structuredClone(row)] };
    if (name === 'BadgesRequest') return { badge:[] };
    if (name === 'AllHeroRequest') return { heroes:[{ heroId:'hero', equips:[{ uid }] }] };
    if (name === 'AllItemRequest') return { items:bag() };
    throw Error('非预期请求 ' + name);
  };
  client.sendWatch = async (name, body, { beforeSend }) => {
    if (!beforeSend()) throw Object.assign(Error('未发送'), { notSent:true });
    assert.equal(uidText(body.uid), uid);
    protocol[name].decode(protocol[name].encode(body).finish());
    sent.push(name);
    if (client.unknown) throw Error('模拟超时');
    if (name === 'EquipRerollAttrRequest') {
      spent['红装备洗炼石'] -= body.lockedSlots.length ? 50 : 10;
      spent['锁定石'] -= body.lockedSlots.length;
      const rating = sent.filter(value => value === name).length >= 2 ? 3 : 2;
      row.rerollAttrs = row.attr.map((value, index) => body.lockedSlots.includes(index) ? value : { ...value, rating: index === 0 ? 3 : rating });
    } else {
      if (body.saveOrNot) row.attr = row.rerollAttrs;
      row.rerollAttrs = [];
    }
  };
  const ledger = createUsageLedger(account), enabled = () => true;
  return { client, row, sent, spent, ledger,
    read:() => readGearWarehouse(client, config, player, { enabled, ledger }),
    step:(action, payload) => gearOperation(client, config, player, ledger, action, payload, { enabled }),
  };
}

function petFixture(account) {
  const breed = config.tables.PetBreedCfg.data.find(row=>row.quality==='RED');
  const buildingId = config.tables.BuildingUnlockCfg.data.find(row=>row.buildingType==='宠物战备室').buildingId;
  const attrs = breed.extraAtts.map((libId,index)=>{
    const [id,value] = config.tables.PetRandomAttrLibCfg.data.find(row=>row.libId===libId).baseAttr;
    const definition = config.tables.AdditionAttrOverviewCfg.data.find(row=>row.id===id);
    return { attrValue:{attr:protocol.EnhanceAttr[definition.enhanceAttr],value,rating:1},
      ...(index===0 ? { heroProf:'战士',heroCamp:'阵营B' } : {}) };
  });
  const row = { uid,petId:breed.petId,level:45,star:2,extAttrIdx:2,extAttrs:structuredClone(attrs),extAttrs2:attrs,rerollAttrs:[] };
  const room = { buildingId,level:1,petServe:{petUid:uid} };
  const client = new EventEmitter(), sent = [], stock = { '红宠物洗炼石':500, '锁定石':8 };
  client.protocol=protocol;
  const ledger=createUsageLedger(account), enabled=()=>true;
  let rolls=0;
  client.request=async name=>{
    if (name==='OnWaterRequest') return { building:[structuredClone(room)] };
    if (name==='AllPetRequest') return protocol.AllPetResponse.decode(protocol.AllPetResponse.encode({pets:[row]}).finish());
    if (name==='AllItemRequest') return { items:Object.entries(stock).map(([itemId,num])=>({itemId,num})) };
    if (name==='MonthCardRequest') return { cardItem:client.noCard ? [] : [
      {type:protocol.MonthCardType.MONTH_CARD_SENIOR,endTime:client.cardEndTime ?? -1},
    ] };
    throw Error('非预期请求 ' + name);
  };
  client.sendWatch=async (name,body,{beforeSend})=>{
    client.beforeWrite?.();
    if (!beforeSend()) throw Object.assign(Error('未发送'),{notSent:true});
    const decoded=protocol[name].decode(protocol[name].encode(body).finish());
    assert.equal(decoded.buildingId,buildingId);
    sent.push({ name,body:structuredClone(body) });
    if (client.unknown) throw Error('模拟超时');
    if (name==='PetRerollAttrRequest') {
      rolls++;
      stock['红宠物洗炼石'] -= [10,50,100][decoded.lockedSlots.length];
      stock['锁定石'] -= decoded.lockedSlots.length*2;
      row.rerollAttrs=row.extAttrs2.map((attr,index)=>decoded.lockedSlots.includes(index+1) ? attr
        : { ...attr, attrValue:{ ...attr.attrValue,rating:index===0 || (index===1 && rolls>=2) ? 3 : 2 } });
    } else if (name==='SavePetRerollRequest') {
      if (decoded.saveOrNot) row.extAttrs2=row.rerollAttrs;
      row.rerollAttrs=[];
    } else assert.fail(name);
  };
  const read=()=>readPetRerolls(client,config,player,{enabled,ledger});
  const step=(action,body,options={})=>gearOperation(client,config,player,ledger,action,
    {kind:'pet',buildingId,uid,...body},{enabled,...options});
  return { client,row,room,stock,sent,read,step,ledger,buildingId };
}

try {
  const manual = fixture('test-gear-manual');
  const [view, same] = [await manual.read(), await manual.read()];
  const item = view.rows[0], lockQuote = item.quotes.find(row => row.locks === 1);
  assert.equal(item.owner, 'hero');
  assert.equal(item.firstSeen, same.rows[0].firstSeen);
  assert.deepEqual(lockQuote.materials.map(({ num }) => num), [50, 1]);
  const reads=[], request=manual.client.request, badge=config.tables.HeroBadgeCfg.data[0];
  manual.client.request=async name=>{
    reads.push(name);
    if(name==='BadgesRequest')return {badge:[{badgeId:badge.id,uid,level:1,star:0}]};
    return request(name);
  };
  const scoped=options=>readGearWarehouse(manual.client,config,player,{ledger:manual.ledger,enabled:()=>true,...options});
  const list=await scoped({view:'list'});
  assert.equal(list.rows.length,2);
  assert(!reads.includes('AllItemRequest'));
  assert.deepEqual(list.rows[0].attributeNames,[...new Set([...item.baseAttrs,...item.attrs].map(row=>row.name))]);
  for(const row of list.rows)for(const key of ['baseAttrs','attrs','pending','slotOptions','quotes','token'])assert(!(key in row));
  reads.length=0;
  const detail=await scoped({view:'detail',kind:'equipment',uid});
  assert.deepEqual(detail.rows,[item]);
  assert.deepEqual(detail.materials,view.materials);
  assert(!reads.includes('BadgesRequest'));
  reads.length=0;
  const badgeDetail=await scoped({view:'detail',kind:'badge',uid});
  assert.deepEqual(badgeDetail.rows.map(({kind,uid})=>[kind,uid]),[['badge',uid]]);
  assert(!reads.includes('EquipsRequest')&&!reads.includes('AllItemRequest'));
  manual.client.request=request;
  const input = { uid, token:item.token, quote:lockQuote.key, lockedSlots:[0] };
  await assert.rejects(manual.step('roll', { ...input, keepStones:51 }), /保留 51/);
  await assert.rejects(manual.step('roll', { ...input, keepLocks:3 }), /保留 3/);
  assert.equal(manual.sent.length, 0);
  const result = await manual.step('roll', input);
  assert.equal(result.status, 'confirmed');
  assert.equal(result.item.pending[0].rating, 1);
  assert.equal(result.item.pending[1].rating, 2);
  assert.equal((await manual.step('save', { uid, token:result.item.token })).status, 'confirmed');
  assert.deepEqual(manual.sent, ['EquipRerollAttrRequest', 'SaveEquipRerollRequest']);

  const unknown = fixture('test-gear-unknown');
  unknown.client.unknown = true;
  const unread = (await unknown.read()).rows[0];
  const uncertain = { uid, token:unread.token, quote:unread.quotes[0].key };
  assert.equal((await unknown.step('roll', uncertain)).status, 'unknown');
  await assert.rejects(unknown.step('roll', uncertain), /前次操作待核对/);
  assert.equal(unknown.sent.length, 1);

  const auto = fixture('test-gear-auto');
  const candidate = (await auto.read()).rows[0];
  const job = { uid, limit:4, running:true, stop:false, rolls:0, candidate:[] };
  const anyA = { id:'*', rating:3 }, namedA = { id:attrId, rating:3 };
  const targets = [anyA, anyA];
  const oneA = [{ id:attrId, rating:3 }, { id:'other', rating:2 }];
  const twoA = [oneA[0], { id:'other', rating:4 }];
  assert.equal(matchesGearTargets(oneA, [anyA]), true);
  assert.equal(matchesGearTargets(oneA, targets), false);
  assert.equal(matchesGearTargets(twoA, targets), true);
  assert.equal(matchesGearTargets(twoA, [anyA, namedA]), true);
  assert.equal(matchesGearTargets(twoA, [namedA, namedA]), false);
  await assert.rejects(auto.step('prepare', { uid, token:candidate.token, lockedSlots:[0],
    quote:candidate.quotes.find(row => row.locks === 1).key, targets }), /无法同时满足需求/);
  assert.equal(auto.sent.length, 0);

  // 旧词条已达标时也要洗。首轮 A/B 放弃，次轮 A/A 才停下。
  auto.row.attr[0].rating = 3;
  auto.row.attr[1].rating = 4;
  const applied = structuredClone(auto.row.attr);
  const alreadyQualified = (await auto.read()).rows[0];
  assert.equal(matchesGearTargets(alreadyQualified.attrs, targets), true);
  await runGearAutomation(job, { uid, token:alreadyQualified.token, quote:alreadyQualified.quotes[0].key, targets }, auto.step, () => {});
  assert.equal(job.rolls, 2);
  assert.equal(job.running, false);
  assert.match(job.reason, /等待保存或放弃/);
  assert.deepEqual(auto.row.attr, applied);
  assert.equal(auto.row.rerollAttrs[0].rating, 3);
  assert.equal(auto.row.rerollAttrs[1].rating, 3);
  assert.equal(auto.spent['红装备洗炼石'], 80);
  assert.deepEqual(auto.sent, ['EquipRerollAttrRequest', 'SaveEquipRerollRequest', 'EquipRerollAttrRequest']);

  const pet=petFixture('test-pet-manual'), petView=await pet.read(), petItem=petView.rows[0];
  assert.equal(petItem.uid,uid);
  assert.equal(petItem.scheme,2);
  assert.equal(petItem.attrs[0].heroProf,'战士');
  assert.equal(petItem.attrs[0].heroCamp,'阵营B');
  assert.match(petItem.attrs[0].name,/（自由者 · 战士）$/);
  const petLock=petItem.quotes.find(quote=>quote.locks===1);
  assert.deepEqual(petLock.materials.map(({id,num})=>[id,num]),[['红宠物洗炼石',50],['锁定石',2]]);
  const petInput={token:petItem.token,quote:petLock.key,lockedSlots:[0]};
  await assert.rejects(pet.step('prepare',{...petInput,targets}),/解锁词条/);
  const petResult=await pet.step('roll',petInput);
  assert.equal(petResult.status,'confirmed');
  assert.deepEqual(pet.sent[0].body.lockedSlots,[1]);
  assert.equal(pet.stock['红宠物洗炼石'],450);
  assert.equal(pet.stock['锁定石'],6);
  assert.deepEqual(petResult.item.pending[0],petItem.attrs[0]);
  const originalPlan=structuredClone(pet.row.extAttrs);
  assert.equal((await pet.step('save',{token:petResult.item.token})).status,'confirmed');
  assert.deepEqual(pet.row.extAttrs,originalPlan);
  assert.equal(pet.row.rerollAttrs.length,0);
  const updatedPet=(await pet.read()).rows[0];
  const newPetResult=await pet.step('roll',{token:updatedPet.token,quote:updatedPet.quotes[0].key});
  assert.equal(newPetResult.status,'confirmed');
  assert.equal((await pet.step('discard',{token:newPetResult.item.token})).status,'confirmed');
  assert.deepEqual((await pet.read()).rows[0].attrs,updatedPet.attrs);

  const guarded=petFixture('test-pet-guarded'), ready=(await guarded.read()).rows[0];
  const guardedInput={token:ready.token,quote:ready.quotes[0].key,targets};
  guarded.client.noCard=true;
  assert.match((await guarded.read()).autoReason,/高级月卡/);
  await assert.rejects(guarded.step('prepare',guardedInput),/高级月卡/);
  guarded.client.noCard=false;
  guarded.client.cardEndTime=1;
  await assert.rejects(guarded.step('roll',guardedInput,{automatic:true}),/高级月卡/);
  guarded.row.extAttrIdx=1;
  await assert.rejects(guarded.step('roll',guardedInput),/词条已变化/);
  guarded.row.extAttrIdx=2;
  guarded.client.beforeWrite=()=>guarded.client.emit('message',{name:'SCUpdateWaterBuilding',
    body:{building:[{buildingId:guarded.buildingId,petServe:{petUid:'1'}}]}});
  await assert.rejects(guarded.step('roll',guardedInput),/未发送/);
  assert.equal(guarded.sent.length,0);
  guarded.client.beforeWrite=null;
  guarded.client.unknown=true;
  assert.equal((await guarded.step('roll',guardedInput)).status,'unknown');
  assert.match((await guarded.read()).rows[0].blocked,/待核对/);
  await assert.rejects(guarded.step('roll',guardedInput),/待核对/);
  assert.equal(guarded.sent.length,1);

  const petAuto=petFixture('test-pet-auto');
  petAuto.row.extAttrs2[0].attrValue.rating=3;
  petAuto.row.extAttrs2[1].attrValue.rating=4;
  const appliedPetAttrs=structuredClone(petAuto.row.extAttrs2), autoPetItem=(await petAuto.read()).rows[0];
  assert.equal(matchesGearTargets(autoPetItem.attrs, targets), true);
  const petJob={uid,limit:4,running:true,stop:false,rolls:0,candidate:[]};
  await runGearAutomation(petJob,{kind:'pet',buildingId:petAuto.buildingId,uid,token:autoPetItem.token,
    quote:autoPetItem.quotes[0].key,targets},(action,body)=>petAuto.step(action,body,{automatic:true}),()=>{});
  assert.equal(petJob.rolls,2);
  assert.match(petJob.reason,/等待保存或放弃/);
  assert.equal(petAuto.stock['红宠物洗炼石'],480);
  assert.deepEqual(petAuto.sent.map(row=>row.name),['PetRerollAttrRequest','SavePetRerollRequest','PetRerollAttrRequest']);
  assert.equal(petAuto.sent[1].body.saveOrNot,false);
  assert.deepEqual(petAuto.row.extAttrs2, appliedPetAttrs);
  assert.equal(petAuto.row.rerollAttrs[1].attrValue.rating,3);
  console.log('装备仓库专项通过：首次发现、64 位物品、锁定费用、保留量、确认后保存、未知结果防重、仅待选双 A 达标停下。');
  console.log('海兽洗炼专项通过：战备室与方案复核、职业阵营词条、锁位与扣料、月卡、保存放弃、防重及仅待选双 A 达标停下。');
} finally {
  const resolved = fs.realpathSync(directory);
  const parent = fs.realpathSync(os.tmpdir());
  if (path.dirname(resolved) !== parent || !path.basename(resolved).startsWith('cw-gear-test-')) throw Error('测试目录路径异常');
  fs.rmSync(resolved, { recursive:true, force:true, maxRetries:3, retryDelay:100 });
}
