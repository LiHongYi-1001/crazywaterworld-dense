import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createActionGuard } from '../src/automation-policy.mjs';
import { createUsageLedger, defaultSettings } from '../src/automation-settings.mjs';
import { changeHeroGear, readHeroDetails, readOwnedHeroOptions, upgradeHeroDetail } from '../src/hero-details.mjs';
import { loadProtocol } from '../src/proto.mjs';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-hero-detail-test-'));
const settings = defaultSettings();
const player = { playerId:'9007199254740995', worldId:2002008001, level:44 };
const table = data => ({data});
const config = { materialName:id=>id==='GOLD'?'金币':id, tables:{
  HeroCfg: table([{id:'蜜雪',name:'蜜雪儿',quality:'ORANGE',skillNames:['冰城','提高技能强度','提高抗性穿透','冰城增强']}]),
  HeroUpgradeCfg: table([{level:1,reqPlayerLv:1,exp:0},{level:2,reqPlayerLv:1,exp:300},{level:3,reqPlayerLv:50,exp:400}]),
  HeroStarCfg: table([{star:1,maxSkillLevel:[2,2,2]},{star:15,consumeOra:1,maxSkillLevel:[4,4,4,4]},{star:16,consumeOra:2,maxSkillLevel:[4,4,4,4]},
    {star:20,consumeOra:3,maxSkillLevel:[5,5,5,5]}]),
  HeroSkillUpCfg: table([
    ...[10,30,90,150].map((num,index)=>({quality:'ORANGE',level:index+2,
      costArr:Array.from({length:4},()=>['橙技能书',num])})),
  ]),
  HeroSkillCfg: table([{heroId:'蜜雪',level:1,awakenSuperBehavior:'sample-awaken-behavior',
    skillDescs:['','','','[b]冰城[/b]增强 {0}'],skill4EffectDesc:[['效果','10%']]}]),
  ModuleOpenCfg: table([{moduleId:'英雄装备',playerLevel:16},{moduleId:'英雄徽章',playerLevel:12}]),
  HeroBadgeCfg: table([{id:'徽章甲',name:'佩戴徽章'}]),
  HeroBadgeAttrCfg: table([{id:'徽章甲',star:0,maxLevel:6}]),
  HeroBadgeLevelCfg: table([{level:2,exp:5,goldExpRadio:20}]),
}};
settings.heroes.keepExp = 0;
settings.heroExtra.keepMaterials = settings.heroExtra.keepBadgeExp = settings.heroExtra.keepBadgeGold = 0;
const hero = {heroId:'蜜雪',level:1,star:15,power:100,skillLevels:[1,1,4,1],badges:[{uid:'9007199254740993',badgeId:'徽章甲',pos:1}]};
const badge = {uid:'9007199254740993',badgeId:'徽章甲',level:1,exp:1,star:0};
const stock = new Map([['英雄经验',1000],['精铁',80],['徽章经验',20],['橙技能书',200],['蜜雪碎片',10]]);
const requests = [];
let gold = 1000, unknown = false, expectedSkillSlot;
const client = Object.assign(new EventEmitter(), {
  connected:true,
  async request(name, body, response, timeout, options) {
    if (name==='AllHeroRequest') return {heroes:[structuredClone(hero)]};
    if (name==='AllItemRequest') return {items:[...stock].map(([itemId,num])=>({itemId,num}))};
    if (name==='AllResourceRequest') return {list:[{res:3,amount:gold}]};
    if (name==='BadgesRequest') return {badge:[structuredClone(badge)]};
    if (name==='EquipsRequest') return {equip:[]};
    assert.equal(name,'EnhanceBadgeRequest');
    assert.equal(options.beforeSend(),true);
    requests.push([name,body]);
    assert.deepEqual(body,{uid:{low:1,high:2097152,unsigned:false},decomposeUid:[],expItemNum:4});
    badge.level++;
    stock.set('徽章经验',16);
    gold -= 80;
    client.emit('message',{name:'SCUpdateBadge'});
    return {};
  },
  async sendWatch(name, body, { beforeSend }) {
    assert.equal(beforeSend(),true);
    requests.push([name,body]);
    if (unknown) throw Error('等待服务器回读');
    if (name==='HeroLevelUpRequest') {
      hero.level++;
      stock.set('英雄经验',700);
    } else {
      assert.equal(name,'HeroSkillLevelUpRequest');
      assert.deepEqual(body,{heroId:'蜜雪',skillIdx:expectedSkillSlot});
      hero.skillLevels[body.skillIdx-1]++;
      stock.set('橙技能书',stock.get('橙技能书')-10);
    }
    client.emit('message',{name:'SCUpdateHero'});
  },
});
const ledger = createUsageLedger('hero-details-test',{file:path.join(directory,'usage.json')});
const enabled = () => true;
const protocol = {HeroLevelUpRequest:true,HeroSkillLevelUpRequest:true,EnhanceBadgeRequest:true};
const details = () => readHeroDetails(client,config,player,settings);
const action = async (kind,slot) => (await details()).heroes[0].actions.find(row=>row.kind===kind&&(slot===undefined||row.target===slot));
const upgrade = key => upgradeHeroDetail(client,config,player,settings,{heroId:'蜜雪',key,enabled,ledger,protocol,
  guard:createActionGuard(client,()=>settings,ledger,{player,enabled})});

async function checkGearChanges() {
  const game = loadProtocol();
  const itemUid = index => (9007199254741220n + BigInt(index)).toString();
  const gearConfig = { ...config, tables: { ...config.tables,
    HeroCfg: table([
      { id:'屠夫', name:'机器屠夫', career:'坦克' },
      { id:'兰博', name:'兰博', career:'坦克' },
      { id:'未拥有', name:'配置中存在的英雄', career:'坦克' },
    ]),
    EquipCfg: table([{ id:'原武器', name:'旧武器', type:'武器' }, { id:'新武器', name:'新武器', type:'武器' },
      { id:'防具', name:'闲置防具', type:'防具' }]),
    HeroBadgeCfg: table([{ id:'坦克徽章', name:'坦克徽章', career:'坦克' }, { id:'法师徽章', name:'法师徽章', career:'法师' }]),
    AdditionAttrOverviewCfg: table([
      { id:'生命比例', name:'生命', type:'百分比', enhanceAttr:'attriGain_healthPoint_ratio' },
      { id:'基础攻击', name:'攻击', type:'数值', enhanceAttr:'attriGain_attackDamage_base' },
    ]),
    HeroBadgeUnlockCfg: table([{ pos:1, level:1 }, { pos:2, level:70 }, { pos:3, level:90 }]),
  }};
  const life = game.EnhanceAttr.attriGain_healthPoint_ratio, attack = game.EnhanceAttr.attriGain_attackDamage_base;
  const equips = [{ uid:itemUid(1), equipId:'原武器', level:3 },
    { uid:itemUid(2), equipId:'新武器', level:6,
      attr:[{ attr:life, value:0.042, rating:3 }, { attr:attack, value:20, rating:1 }],
      rerollAttrs:[{ attr:life, value:0.075, rating:4 }] },
    { uid:itemUid(3), equipId:'防具', level:1 }];
  const badges = [{ uid:itemUid(4), badgeId:'坦克徽章', level:3, exp:0, star:0 },
    { uid:itemUid(5), badgeId:'坦克徽章', level:4, exp:0, star:0, attr:{ attr:attack, value:36, rating:2 } },
    { uid:itemUid(6), badgeId:'法师徽章', level:4, exp:0, star:0 }];
  const roster = [
    { heroId:'屠夫', level:60, equips:[equips[0]], badges:[{ ...badges[0], pos:1 }] },
    { heroId:'兰博', showName:'兰博', level:110, equips:[equips[1]], badges:[{ ...badges[1], pos:2 }] },
  ];
  const calls = [], reads = [];
  let loseReply = false, interrupt = false, finish;
  const checkSend = (message, body, beforeSend) => {
    if (interrupt) conn.emit('message', { name:'SCUpdateHero' });
    if (!beforeSend()) throw Object.assign(Error('状态已变化'), { notSent:true });
    const encoded = game[message].decode(game[message].encode(body).finish());
    calls.push({ message, down:encoded.downUid?.toString(), up:encoded.upUid?.toString(), uid:encoded.uid?.toString() });
  };
  const conn = Object.assign(new EventEmitter(), {
    protocol:game,
    async request(message, body, response, _timeout, options) {
      reads.push(message);
      if (message === 'AllHeroRequest') return { heroes:structuredClone(roster) };
      if (message === 'EquipsRequest') return { equip:structuredClone(equips) };
      if (message === 'BadgesRequest') return { badge:structuredClone(badges) };
      if (message === 'AllItemRequest') return { items:[{ itemId:'精铁', num:100 }] };
      if (message === 'AllResourceRequest') return { list:[{ res:3, amount:1000 }] };
      checkSend(message, body, options.beforeSend);
      const isBadge = message === 'BadgeReplaceRequest';
      assert.equal(response, isBadge ? 'BadgeReplaceResponse' : 'EquipReplaceResponse');
      const field = isBadge ? 'badges' : 'equips';
      const sourceItem = roster[1][field][0], destItem = roster[0][field][0];
      assert.equal(calls.at(-1).down, sourceItem.uid);
      assert.equal(calls.at(-1).up, destItem.uid);
      finish = () => {
        roster[0][field][0] = { ...sourceItem, ...(isBadge ? { pos:1 } : {}) };
        roster[1][field][0] = { ...destItem, ...(isBadge ? { pos:2 } : {}) };
      };
      if (loseReply) throw Error('模拟回包丢失');
      finish();
      return {};
    },
    async sendWatch(message, body, options) {
      assert.equal(message, 'PutOnEquipRequest');
      checkSend(message, body, options.beforeSend);
      assert.equal(calls.at(-1).uid, equips[2].uid);
      roster[0].equips.push(equips[2]);
    },
  });
  const gearLedger = createUsageLedger('hero-gear-test', {file:path.join(directory,'gear.json')});
  const change = input => changeHeroGear(conn, gearConfig, player, settings, {
    kind:'equipment', heroId:'屠夫', slot:'武器', uid:itemUid(2), previousUid:itemUid(1), owner:'兰博',
    ...input, enabled, ledger:gearLedger, protocol:game,
  });
  assert.deepEqual(await readOwnedHeroOptions(conn, gearConfig), [
    { value:'屠夫', label:'机器屠夫' }, { value:'兰博', label:'兰博' },
  ]);
  assert.deepEqual(reads, ['AllHeroRequest']);
  const snapshot = await readHeroDetails(conn, gearConfig, player, settings);
  assert.deepEqual(snapshot.heroes[0].badgeSlots.map(row=>[row.pos,row.locked,row.item?.uid]), [[1,false,itemUid(4)],[2,true,undefined],[3,true,undefined]]);
  const candidate = snapshot.items.find(item=>item.uid===itemUid(2));
  assert.deepEqual(candidate.affixes,[{name:'生命',text:'4.20%',grade:'A'}, {name:'攻击',text:'20',grade:'C'}]);
  const badgeCandidate = snapshot.badgeInventory.find(item=>item.uid===itemUid(5));
  assert.equal(badgeCandidate.owner,'兰博');
  assert.deepEqual(badgeCandidate.affixes,[{name:'攻击',text:'36',grade:'B'}]);
  assert.deepEqual(snapshot.items.find(item=>item.uid===itemUid(3)).affixes,[]);
  assert.equal(reads.filter(message=>message==='EquipsRequest').length,1);
  assert.equal(reads.filter(message=>message==='BadgesRequest').length,1);
  assert.equal(calls.length,0);
  await assert.rejects(change({ owner:null }), /穿戴对象已变化/);
  interrupt = true;
  await assert.rejects(change({}), /状态已变化/);
  assert.equal(gearLedger.snapshot().uncertain,0);
  assert.equal(calls.length,0);
  interrupt = false;
  assert.equal((await change({})).ok,true);
  await assert.rejects(change({}), /穿戴对象已变化/);
  assert.equal((await change({ slot:'防具', uid:itemUid(3), previousUid:null, owner:null })).ok,true);

  const badgeInput = { kind:'badge', slot:1, uid:itemUid(5), previousUid:itemUid(4), ownerSlot:2 };
  await assert.rejects(change({ ...badgeInput, slot:2, previousUid:null }), /穿戴对象已变化/);
  await assert.rejects(change({ ...badgeInput, uid:itemUid(6), owner:null }), /穿戴对象已变化/);
  loseReply = true;
  assert.equal((await change(badgeInput)).status,'unknown');
  await assert.rejects(change(badgeInput), /前次更换结果待确认/);
  assert.equal(calls.length,3);
  finish();
  await assert.rejects(change(badgeInput), /已核对前次更换/);
  assert.equal(gearLedger.snapshot().uncertain,0);
  assert.equal(calls.length,3);
  loseReply = false;
  assert.equal((await change({ ...badgeInput, uid:itemUid(4), previousUid:itemUid(5) })).ok,true);
  assert.equal(calls.length,4);
}

try {
  const before = await details();
  const view = before.heroes[0];
  assert.deepEqual(view.skills.map(skill=>[skill.slot,skill.name,skill.level]),
    [[1,'冰城',1],[2,'提高技能强度',1],[3,'提高抗性穿透',4],[4,'冰城增强',1]]);
  assert.equal(view.skillAdvance,null);
  assert.equal(view.awakening.unlocked,true);
  assert.equal(view.awakening.description,'冰城增强 10%');
  assert.deepEqual(view.awakening.materials.map(row=>[row.id,row.num]),[['橙技能书',10]]);
  assert.deepEqual(view.skills.map(row=>row.awakeningEffect),[false,false,false,true]);
  assert.equal(view.skills[2].reason,'需达到 20 星');
  assert.equal(view.actions.find(row=>row.kind==='skill'&&row.target===3).key,'');
  assert.deepEqual(view.skills[3].nextTiers.map(tier=>[tier.level,tier.requiredStar,tier.costs[0].num]),
    [[2,15,10],[3,15,30],[4,15,90],[5,20,150]]);
  assert.equal(before.resources.find(row=>row.id==='精铁').num,80);
  assert.equal(before.heroes[0].badges[0].uid,'9007199254740993');
  assert.equal(before.heroes[0].actions.find(row=>row.kind==='badge').nextLevel,2);
  assert.equal(requests.length,0);
  const level = await action('level');
  assert((await upgrade(level.key)).ok);
  await assert.rejects(upgrade(level.key),/已变化/);
  const sameCost = await Promise.all([action('skill',1),action('skill',2),action('skill',4)]);
  assert.equal(new Set(sameCost.map(row=>row.key)).size,3,'等价材料的不同技能位不能共用报价');
  expectedSkillSlot=2;
  assert((await upgrade(sameCost[1].key)).ok);
  assert.deepEqual(hero.skillLevels,[1,2,4,1]);
  const wake = await action('skill',4);
  unknown = true;
  await assert.rejects(upgrade(wake.key),/待确认/);
  unknown = false;
  await assert.rejects(upgrade(wake.key),/待确认/);
  assert.deepEqual(requests.filter(([name])=>name==='HeroSkillLevelUpRequest').map(([,body])=>body.skillIdx),[2,4]);
  hero.skillLevels[3]++;
  stock.set('橙技能书',180);
  const badgeAction = await action('badge');
  assert((await upgrade(badgeAction.key)).ok);
  assert.equal((await details()).heroes[0].badges[0].level,2);
  hero.star = 1;
  hero.skillLevels[3] = 0;
  assert.equal((await details()).heroes[0].skills[3].reason,'需达到 15 星解锁');
  assert.equal(await action('skill',4),undefined);
  hero.star = 14;
  const awakening = (await details()).heroes[0].awakening;
  assert.equal(awakening.unlocked,false);
  assert.equal(awakening.unlockStar,15);
  assert.deepEqual(awakening.materials.map(row=>[row.id,row.num,row.available]),[['蜜雪碎片',1,10]]);
  config.tables.HeroSkillAdvanceCfg = table([{heroId:'蜜雪',skillLv:1,season:3},{heroId:'蜜雪',skillLv:2,season:4}]);
  config.tables.HeroSkillAdvanceCostCfg = table([{level:1,advanceCosts:[['技能进阶石',1]]},{level:2,advanceCosts:[['技能进阶石',2]]}]);
  stock.set('技能进阶石',4);
  assert.equal((await details()).heroes[0].skillAdvance.reason,'主技能达到 5 级后可进阶');
  hero.skillLevels[0] = 5;
  const advance = (await details()).heroes[0].skillAdvance;
  assert.deepEqual(advance.nextTiers.map(tier=>[tier.level,tier.requiredSeason,tier.costs[0].num,tier.costs[0].available]),
    [[2,3,1,4],[3,4,2,4]]);
  assert.equal(advance.level,1);
  assert.equal(advance.reason,'需进入第 3 赛季');
  hero.skillUpgrades = [1];
  assert.equal((await details()).heroes[0].skillAdvance.level,2);
  await checkGearChanges();
  console.log('英雄详细专项通过：已拥有英雄名单、觉醒材料及门槛、装备和徽章换装、旧报价拦截及丢包防重');
} finally {
  fs.rmSync(directory,{recursive:true,force:true});
}
