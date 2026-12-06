import { clock, digest, moduleOpen, moduleUnlockLevel, natural, positive, read, table } from './activity-actions.mjs';
import { exactAutomationId, automationWireId, finishManualSpend } from './automation-policy.mjs';
import { displayMaterial } from './config.mjs';
import { iconEntry } from './art.mjs';
import { gearAffixFormatter } from './gear-warehouse.mjs';
import { cancelUnsentGold, reconcileGold, rejectGold, reserveGold } from './gold-reservations.mjs';
import { badgeGrowthMatched, readWornBadgePlan, watchBadgeGrowth } from './hero-badge-growth.mjs';
import { readHeroEquipment, uidText } from './hero-equipment.mjs';
import { exclusiveFragmentReserve } from './hero-extra-growth.mjs';
import { HERO_EXP_ITEM, QUALITY_CONSUME, maxHeroLevelFor, maxHeroStar, skillLevelMinStar } from './heroes.mjs';
import { gameplayOpenDay, seasonOf, worldOpenDays } from './reward-calendar.mjs';
import { exclusiveUpgradeFields } from './spend-evidence.mjs';

function inventory(items) {
  const balances = new Map();
  if (!Array.isArray(items)) return null;
  for (const { itemId, num } of items) {
    if (!itemId || !natural(num) || balances.has(itemId)) return null;
    balances.set(itemId, num);
  }
  return balances;
}

const manualBadgeSettings = (settings, heroIds) => ({
  ...settings,
  heroExtra: {
    ...settings.heroExtra, useHeroList: false, heroIds, badge: true, badgeTarget: Number.MAX_SAFE_INTEGER,
    badgeDailyGoldLimit: Number.MAX_SAFE_INTEGER,
  },
});

async function readHeroRoster(client) {
  const { heroes } = await read(client, 'AllHero');
  if (!Array.isArray(heroes) || heroes.some(hero => typeof hero?.heroId !== 'string' || !hero.heroId)
    || new Set(heroes.map(hero => hero.heroId)).size !== heroes.length) throw Error('英雄列表未完整返回');
  return heroes;
}

const heroName = (hero, definition) => hero.showName || definition?.name || hero.heroId;

export async function readOwnedHeroOptions(client, config) {
  const definitions = new Map(table(config, 'HeroCfg').map(row => [row.id, row]));
  return (await readHeroRoster(client)).map(hero => ({ value: hero.heroId, label: heroName(hero, definitions.get(hero.heroId)) }));
}

function skillDescription(text, values) {
  return String(text ?? '')
    .replace(/\{(\d+)\}/g, (placeholder, index) => values?.[Number(index)]?.[1] ?? placeholder)
    .replace(/\[\/?(?:color(?:=[^\]]+)?|b|i|u)\]/gi, '').trim();
}

const weaponMaterial = price => Array.isArray(price) && typeof price[0] === 'string' && price[0] && positive(price[1]);

function exclusiveWeaponCatalog(config) {
  const shows = new Map(table(config, 'ExclusiveShowCfg').map(row => [row.heroId, row]));
  const levels = table(config, 'ExclusiveUpgradeCfg').filter(row => positive(row.level)).sort((a,b) => a.level-b.level);
  const stars = table(config, 'ExclusiveStarCfg').filter(row => natural(row.star));
  const effects = new Map(table(config, 'ExclusiveWeaponCfg').map(row => [row.heroId+':'+row.skillLv, row]));
  const materials = [...levels, ...stars].flatMap(row => Array.isArray(row.cost) ? row.cost.filter(weaponMaterial).map(([id]) => id) : []);
  return { shows, levels, stars, effects, materials };
}

function exclusiveWeaponOpening(config, player, client) {
  const module = '英雄专武', requiredLevel = moduleUnlockLevel(config, module);
  if (!positive(requiredLevel)) return '专武开放等级待同步';
  if (player.level < requiredLevel) return `角色达到 ${requiredLevel} 级开放`;
  const requiredDay = gameplayOpenDay(config, player, module);
  if (!requiredDay || !seasonOf(player)) return '专武开放条件待同步';
  if (requiredDay === 1) return '';
  const day = worldOpenDays(player, clock(client));
  return day === null ? '开服天数待同步' : day < requiredDay ? `本赛季第 ${requiredDay} 天开放` : '';
}

function exclusiveWeaponView(hero, definition, catalog, opening, cost) {
  const show = catalog.shows.get(hero.heroId);
  if (!show) return null;
  const rawLevel = hero.exclusive?.level ?? 0, rawStar = hero.exclusive?.star ?? 0;
  const level = natural(rawLevel) ? rawLevel : null;
  const star = natural(rawStar) && (level !== 0 || rawStar === 0) ? rawStar : null;
  const {levels, stars, effects} = catalog;
  const current = levels.find(row => row.level === level);
  const cap = stars.find(row => row.star === star)?.unlockLv;
  const color = { ORANGE:0, RED:1 }[definition?.quality];
  const quote = (tier, prices) => tier ? { heroStar:tier.heroStar,
    costs:prices.length && prices.every(weaponMaterial) ? prices.map(([id,num]) => cost({id,num})) : [] } : null;
  const upgrade = level === null ? null : levels.find(row => row.level === level+1);
  const promote = star === null ? null : stars.find(row => row.star === star+1);
  const levelQuote = quote(upgrade, [upgrade?.cost?.[color]]);
  const starPrices = !natural(promote?.piece) ? [] : [promote.cost?.[color]];
  if (positive(promote?.piece)) starPrices.unshift([hero.heroId+'碎片',promote.piece]);
  const starQuote = quote(promote, starPrices);
  const skills = (show.skillNames ?? []).map((name,index) => {
    const skillLevel = level === 0 ? 0 : (natural(current?.skillLvs?.[index]) ? current.skillLvs[index] : null);
    const next = skillLevel === null ? null : levels.find(row => row.level > level && row.skillLvs?.[index] > skillLevel);
    const effect = skillLevel === null ? null : effects.get(hero.heroId+':'+(skillLevel || 1));
    const values = effect?.['attrDesc'+(index+1)];
    const effectSummary = Array.isArray(values) ? values.map(([label,value]) => `${label} ${value}`).join(' · ') : '';
    return { name, level:skillLevel, maxLevel:levels.at(-1)?.skillLvs?.[index] ?? null, nextAt:next?.level ?? null,
      effectSummary, description:skillDescription(effect?.descList?.[index],values) };
  });
  return { name:show.name, level, star, levelCap:positive(cap) ? cap : null,
    starCap:stars.length ? Math.max(...stars.map(row => row.star)) : null, opening, levelQuote, starQuote, skills };
}

export async function readHeroDetails(client, config, player, settings, actions) {
  if (!config || !positive(player?.level)) throw Error('无法确认当前角色的英雄养成条件');
  const [heroes, bag, wallet] = await Promise.all([
    readHeroRoster(client), read(client, 'AllItem').catch(() => null),
    read(client, 'AllResource').catch(() => null),
  ]);
  const items = inventory(bag?.items);
  const goldRows = Array.isArray(wallet?.list) ? wallet.list.filter(row => row.res === 3) : [];
  const gold = goldRows?.length === 1 && natural(goldRows[0].amount) ? goldRows[0].amount : null;
  const balance = id => id === 'GOLD' ? gold : items ? items.get(id) ?? 0 : null;
  const material = (id, num = balance(id)) => ({ id, name: displayMaterial(config, id), num });
  const cost = ({id, num}) => ({ ...material(id, num), available: balance(id) });
  const formatAffixes = gearAffixFormatter(config, client.protocol);

  const [equipmentRead, badgeRead] = await Promise.allSettled([
    readHeroEquipment(client, config, player.level, { roster: heroes, bag: bag?.items, formatAffixes }),
    readWornBadgePlan(client, config, player, manualBadgeSettings(settings, heroes.map(hero=>hero.heroId)), heroes, {bag, wallet}),
  ]);
  const equipment = equipmentRead.status === 'fulfilled' ? equipmentRead.value
    : { items: [], heroes: [], iron: balance('精铁'), ironName: displayMaterial(config, '精铁'), equipmentReason: equipmentRead.reason.message };
  const badges = badgeRead.status === 'fulfilled' ? badgeRead.value : null;
  const badgeReason = !moduleOpen(config, player, '英雄徽章') ? '英雄徽章尚未开放'
    : badgeRead.status === 'rejected' ? badgeRead.reason.message : '';
  const badgeDefinitions = new Map(table(config, 'HeroBadgeCfg').map(row => [row.id, row]));
  const badgeInventory = (badges?.items ?? []).map(item => {
    const definition = badgeDefinitions.get(item.badgeId);
    return { uid: item.uid, badgeId: item.badgeId, name: definition?.name || item.badgeId, career: definition?.career, qualityIndex: definition?.qualityIndex,
      qualityCode: definition?.quality ?? '', icon: iconEntry(definition?.icon), owner: item.owner, pos: item.pos, level: item.level, star: item.star,
      affixes: formatAffixes(item.attr ? [item.attr] : []) };
  });
  const badgeUnlocks = table(config, 'HeroBadgeUnlockCfg').filter(row => positive(row.pos) && positive(row.level))
    .sort((a, b) => a.pos - b.pos);

  const actor = [exactAutomationId(player.worldId), exactAutomationId(player.playerId)];
  const definitions = new Map(table(config,'HeroCfg').map(row => [row.id,row]));
  const equipmentByHero = new Map(equipment.heroes.map(hero => [hero.heroId,hero]));
  const levels = new Map(table(config,'HeroUpgradeCfg').map(row => [row.level,row]));
  const byStar = new Map(table(config,'HeroStarCfg').map(row => [row.star,row]));
  const skillCaps = byStar.get(maxHeroStar(config))?.maxSkillLevel ?? [];
  const skillCosts = new Map(table(config,'HeroSkillUpCfg').map(row => [row.quality + ':' + row.level,row.costArr]));
  const skillConfigs = new Map(table(config,'HeroSkillCfg').map(row => [row.heroId + ':' + row.level,row]));
  const advancesByHero = new Map();
  for (const row of table(config,'HeroSkillAdvanceCfg')) {
    if (!positive(row.skillLv) || !natural(row.season)) continue;
    if (!advancesByHero.has(row.heroId)) advancesByHero.set(row.heroId,[]);
    advancesByHero.get(row.heroId).push(row);
  }
  const advanceCosts = new Map(table(config,'HeroSkillAdvanceCostCfg').map(row => [row.level,row.advanceCosts]));
  const season = actor[0] ? Number(BigInt(actor[0])/1000000n%1000n) : null;
  const levelCap = maxHeroLevelFor(player.level, config);
  const resourceIds = new Set([HERO_EXP_ITEM,'精铁','徽章经验','GOLD']);
  const weaponCatalog = exclusiveWeaponCatalog(config);
  const weaponOpening = weaponCatalog.shows.size ? exclusiveWeaponOpening(config,player,client) : '';

  function offer(step, reason = '', target = step.next) {
    const costs = step.costs.map(cost);
    const fragment = step.heroId+'碎片';
    for (const {id} of costs) if (step.kind !== 'star' && (step.kind !== 'exclusiveStar' || id !== fragment)) resourceIds.add(id);
    const insufficient = costs.find(item => item.available === null || item.available < item.num);
    if (!reason && insufficient) reason = insufficient.available === null ? '材料余额待同步' : insufficient.name + '不足';
    const withheld = costs.find(item => item.available !== null && item.available - item.num < (step.materialReserves?.[item.id] ?? 0));
    if (!reason && withheld) reason = withheld.name + '将低于保留量';
    if (!reason && actor.some(id => !id)) reason = '当前角色或区服未确认';
    const identity = [actor, step.kind, step.heroId, step.slot, step.uid, step.pos, step.badgeId, step.before, step.next, step.costs];
    if (step.verify?.weapon) identity.push(step.verify.weapon);
    const key = reason ? '' : digest(identity);
    if (key) actions?.set(key, step);
    return { kind: step.kind, target, nextLevel: step.next, key, label: step.label, costs, reason };
  }

  function offerWeaponActions(entries, hero, definition, weapon, heroStar) {
    if (!weapon) return;
    const {level,star,levelCap} = weapon;
    const status = {level,star,heroStar};
    const options = [
      { kind:'exclusiveLevel', request:'HeroExclusiveLevelUpRequest', before:level, tier:weapon.levelQuote,
        label:level === 0 ? '激活专武 ' + weapon.name : weapon.name + `升至 ${level+1} 级`,
        limit:level >= levelCap ? '升星后提高等级上限' : '' },
      { kind:'exclusiveStar', request:'HeroExclusiveStarUpRequest', before:star, tier:weapon.starQuote,
        label:weapon.name + `升至 ${star+1} 星`, limit:level === 0 ? '先激活专武' : '' },
    ];
    for (const {kind,request,before,tier,label,limit} of options) {
      if (!tier) continue;
      let reason = weapon.opening || limit;
      if (!natural(level) || !natural(star) || !positive(levelCap)) reason ||= '专武状态待同步';
      if (!reason && (!natural(heroStar) || !natural(tier.heroStar))) reason = '星级条件待同步';
      if (!reason && heroStar < tier.heroStar) reason = `英雄需 ${tier.heroStar} 星`;
      if (!reason && !tier.costs.length) reason = '材料待同步';
      const costs = tier.costs.map(({id,num}) => ({id,num}));
      const fragment = hero.heroId+'碎片';
      const materialReserves = Object.fromEntries(costs.map(({id}) => [id, id === fragment
        ? exclusiveFragmentReserve(config,settings,hero,definition?.quality) : settings.heroExtra.keepMaterials]));
      entries.push(offer({ heroId:hero.heroId, kind, request, before, next:before+1, label, costs,
        materialReserves, verify:{weapon:status} },reason));
    }
  }

  const details = heroes.map(hero => {
    const { heroId } = hero, cfg = definitions.get(heroId);
    const name = heroName(hero, cfg);
    const level = positive(hero.level) ? hero.level : null;
    const star = natural(hero.star) ? hero.star : null;
    const entries = [];
    const next = level === null ? null : levels.get(level + 1);
    if (level !== null && level < levelCap && positive(next?.exp) && next.reqPlayerLv <= player.level) {
      const keep = settings.heroes?.keepExp ?? 0;
      entries.push(offer({ heroId, kind:'level', before:level, next:level+1, request:'HeroLevelUpRequest',
        label:`${name}升至 ${level+1} 级`, costs:[{id:HERO_EXP_ITEM,num:next.exp}] },
      items && balance(HERO_EXP_ITEM) - next.exp < keep && keep > 0 ? '升级后低于英雄经验保留量' : ''));
    }
    const starCost = star === null ? null : byStar.get(star + 1)?.[QUALITY_CONSUME[cfg?.quality]];
    if (positive(starCost)) entries.push(offer({ heroId, kind:'star', before:star, next:star+1, request:'HeroStarUpRequest',
      label:`${name}升至 ${star+1} 星`, costs:[{ id:heroId+'碎片', num:starCost }] }));

    const skillLevels = Array.isArray(hero.skillLevels) ? hero.skillLevels : [];
    const skillNames = Array.isArray(cfg?.skillNames) ? cfg.skillNames : [];
    const skills = [];
    for (let index = 0; index < Math.min(4,Math.max(skillLevels.length,skillNames.length)); index++) {
      const slot = index+1, skillName = skillNames[index] || '技能 '+slot;
      const unlockStar = skillLevelMinStar(config,index,1);
      const maxLevel = skillCaps[index] ?? null;
      const current = natural(skillLevels[index]) ? skillLevels[index]
        : star !== null && natural(unlockStar) && star < unlockStar ? 0 : null;
      const requiredStar = skillLevelMinStar(config,index,(current ?? 0)+1);
      const nextTiers = [];
      if (skillNames[index] && current !== null) for (let target = Math.max(2,current+1); target <= maxLevel; target++) {
        const [id,num] = skillCosts.get(cfg.quality+':'+target)?.[index] ?? [];
        const stars = skillLevelMinStar(config,index,target);
        if (typeof id !== 'string' || !id || !positive(num) || !natural(stars)) continue;
        resourceIds.add(id);
        nextTiers.push({level:target, requiredStar:stars, costs:[cost({id,num})]});
      }
      const tier = nextTiers.find(row => row.level === current+1);
      const reason = current === null ? '技能等级待同步'
        : current === 0 ? (star !== null && natural(unlockStar) && star < unlockStar ? `需达到 ${unlockStar} 星解锁` : '技能尚未解锁')
        : positive(maxLevel) && current >= maxLevel ? '已达最高等级'
        : !tier ? '下一等级条件或费用待确认'
        : star === null ? '英雄星级待同步'
        : star < tier.requiredStar ? `需达到 ${tier.requiredStar} 星` : '';
      if (current > 0 && tier) entries.push(offer({
        heroId, kind:'skill', slot, before:current, next:tier.level, request:'HeroSkillLevelUpRequest',
        label:`${skillName}升至 ${tier.level} 级`, costs:tier.costs.map(({id,num})=>({id,num})),
      },reason,slot));
      const effect = slot === 4 ? skillConfigs.get(heroId + ':' + Math.max(1, current ?? 0)) : null;
      const awakeningEffect = Boolean(effect?.awakenSuperBehavior || effect?.awakenSuperPassiveIds?.length || effect?.awakenEffectFlagList?.length);
      skills.push({slot,name:skillName,level:current,maxLevel,requiredStar,nextTiers,reason,awakeningEffect});
    }
    const awakenedSkill = skills.find(skill => skill.awakeningEffect);
    let awakening = null;
    if (awakenedSkill) {
      const unlockStar = skillLevelMinStar(config, awakenedSkill.slot - 1, 1);
      const effect = skillConfigs.get(heroId + ':' + Math.max(1, awakenedSkill.level ?? 0));
      let materials = awakenedSkill.nextTiers.find(tier => tier.level === awakenedSkill.level + 1)?.costs ?? [];
      if (awakenedSkill.level === 0 && star !== null && positive(unlockStar) && star < unlockStar) {
        const fragmentCosts = [...byStar.entries()].filter(([tier]) => tier > star && tier <= unlockStar)
          .map(([, tier]) => tier[QUALITY_CONSUME[cfg?.quality]]);
        if (fragmentCosts.length === unlockStar - star && fragmentCosts.every(positive)) {
          materials = [cost({id:heroId+'碎片',num:fragmentCosts.reduce((sum, num) => sum + num, 0)})];
        }
      }
      awakening = { slot: awakenedSkill.slot, unlocked: awakenedSkill.level === null ? null : awakenedSkill.level > 0,
        unlockStar, description: skillDescription(effect?.skillDescs?.[3],effect?.skill4EffectDesc), materials };
    }

    // 游戏的主技能进阶使用独立的 skillUpgrades[0]，四个普通技能仍使用 skillLevels。
    const advances = advancesByHero.get(heroId) ?? [];
    const rawProgress = hero.skillUpgrades?.[0];
    const progress = rawProgress === undefined ? 0 : natural(rawProgress) ? rawProgress : null;
    const nextAdvance = progress === null ? null : advances.find(row=>row.skillLv===progress+1);
    const skillAdvance = advances.length ? {
      level:progress === null ? null : progress+1,
      maxLevel:Math.max(...advances.map(row=>row.skillLv))+1,
      currentSeason:season,
      nextTiers:advances.filter(row=>progress!==null&&row.skillLv>progress).sort((a,b)=>a.skillLv-b.skillLv).map(row=>{
        const [id,num] = advanceCosts.get(row.skillLv)?.[0] ?? [];
        const costs = typeof id === 'string' && id && positive(num) ? [cost({id,num})] : [];
        if (costs.length) resourceIds.add(id);
        return {level:row.skillLv+1,requiredSeason:row.season,costs};
      }),
      reason:progress === null ? '进阶档位待同步' : !natural(skillLevels[0]) ? '主技能等级待同步'
        : skillLevels[0] < 5 ? '主技能达到 5 级后可进阶' : season === null ? '当前赛季待同步'
        : nextAdvance?.season > season ? `需进入第 ${nextAdvance.season} 赛季` : '',
    } : null;

    const wornBadges = badgeInventory.filter(row => row.owner === heroId);
    const wornByPos = new Map(wornBadges.map(item => [item.pos, item]));
    const badgeSlotsKnown = !badgeReason && Boolean(cfg?.career) && badgeUnlocks.length > 0 && new Set(badgeUnlocks.map(row => row.pos)).size === badgeUnlocks.length
      && wornBadges.length === (hero.badges?.length ?? 0) && wornByPos.size === wornBadges.length
      && wornBadges.every(item => badgeUnlocks.some(row => row.pos === item.pos) && item.career && item.career === cfg?.career)
      && (hero.badges ?? []).every(item => wornByPos.get(item.pos)?.badgeId === item.badgeId);
    const badgeSlots = badgeSlotsKnown ? badgeUnlocks.map(row => ({
      pos: row.pos, requiredLevel: row.level, locked: level === null || level < row.level, item: wornByPos.get(row.pos) ?? null,
    })) : [];
    for (const quote of (badges?.quotes ?? []).filter(row => row.heroId === heroId)) {
      entries.push(offer({ ...quote, next:quote.target, label:quote.label.replace(heroId,name) }, quote.reason, quote.uid));
    }
    const wornEquipment = equipmentByHero.get(heroId);
    const exclusiveWeapon = exclusiveWeaponView(hero,cfg,weaponCatalog,weaponOpening,cost);
    offerWeaponActions(entries,hero,cfg,exclusiveWeapon,star);
    return { heroId, name, career:cfg?.career, level, star, power:natural(hero.power)?hero.power:null, levelCap,
      slots:wornEquipment?.slots ?? [], slotsKnown:wornEquipment?.slotsKnown === true,
      badges:wornBadges, badgeSlots, skills, skillAdvance, awakening,
      exclusiveWeapon, actions:entries };
  });
  for (const id of weaponCatalog.materials) resourceIds.add(id);
  return { ...equipment, heroes:details, steel:equipment.iron, resources:[...resourceIds].map(id=>material(id)), badgeInventory, badgeReason };
}

async function upgradeBadge(client, config, player, settings, step, beforeSend, enabled, ledger) {
  const scope = 'hero-extra:' + [exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':');
  const readBadges = async () => {
    const { heroes } = await read(client,'AllHero');
    if (!Array.isArray(heroes)) throw Error('英雄徽章归属待同步');
    return readWornBadgePlan(client,config,player,manualBadgeSettings(settings,[step.heroId]),heroes);
  };
  for (const [key,record] of Object.entries(ledger.keyRecords({details:{scope},unconfirmedOnly:true}))) {
    if (record.confirmed || record.details?.scope !== scope) continue;
    const old = record.details.expected;
    if (old?.kind === 'badge' && badgeGrowthMatched(old,await readBadges())) ledger.resolveKey(key,true);
    throw Error('前次养成记录已占用，请刷新核对后再操作');
  }
  const key = scope + ':manual-badge:' + digest([step.uid,step.before,step.next,step.costs]);
  const ticket = ledger.reserve({}, {}, {}, {uniqueKey:key,details:{scope,expected:step}});
  let goldTicket;
  try {
    if (!beforeSend()) throw Object.assign(Error('角色状态已变化，请刷新'),{notSent:true});
    if (step.goldCost) {
      try { goldTicket = reserveGold(player,step.goldBefore,step.goldCost,step.request); }
      catch(error) { throw Object.assign(error,{notSent:true}); }
    }
    await client.request(step.request,{uid:automationWireId(step.uid),decomposeUid:[],expItemNum:step.expItemNum},
      'EnhanceBadgeResponse',15000,{beforeSend});
    const after = await readBadges();
    if (step.goldCost) reconcileGold(player,after.gold);
    if (!enabled() || !badgeGrowthMatched(step,after)
      || !after.items.some(item => item.uid === step.uid && item.owner === step.heroId && item.pos === step.pos))
      throw Error('徽章强化结果待确认，请刷新查看');
    ledger.confirm(ticket);
  } catch(error) {
    if (error.notSent || error.prompt && error.request === step.request) ledger.cancel(ticket);
    if (error.notSent) cancelUnsentGold(goldTicket);
    else rejectGold(goldTicket,error);
    throw error;
  }
}

function checkPendingAutomaticWeapon(player, step, snapshot, ledger) {
  const scope = 'hero-extra:' + [exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':');
  const pending = Object.entries(ledger.keyRecords({details:{scope},unconfirmedOnly:true})).filter(([,record]) => {
    const expected = record.details?.expected;
    return !record.confirmed && record.details?.scope === scope && Object.hasOwn(exclusiveUpgradeFields, expected?.request)
      && (expected.heroId === step.heroId || expected.costs?.some(old => step.costs.some(cost => cost.id === old.id)));
  });
  for (const [key,record] of pending) {
    const expected = record.details.expected;
    const progress = snapshot.heroes.find(hero => hero.heroId === expected.heroId)?.exclusiveWeapon;
    const actual = progress?.[exclusiveUpgradeFields[expected.request]];
    if (!natural(actual) || !positive(expected.target) || actual < expected.target)
      throw Error('上次专武挂机养成结果待确认，请刷新英雄详情');
    ledger.resolveKey(key,true,undefined,{expectedPendingId:record.id});
  }
  if (pending.length) throw Error('已核对前次专武养成，请刷新后重新确认');
}

export async function upgradeHeroDetail(client, config, player, settings, { heroId, key, enabled, guard, ledger, protocol, flow }) {
  if (typeof heroId !== 'string' || !heroId || typeof key !== 'string' || !/^[0-9a-f]{32}$/.test(key))
    throw Error('请刷新英雄详情后重新选择');
  const watch = watchBadgeGrowth(client), revision = watch.revision;
  const current = () => enabled() && watch.revision === revision;
  const actions = new Map();
  const snapshot = await readHeroDetails(client,config,player,settings,actions);
  const step = actions.get(key);
  if (!current() || step?.heroId !== heroId || !protocol[step.request]) throw Error('英雄、材料或升级条件已变化，请刷新确认');
  if (step.kind === 'badge') {
    await upgradeBadge(client,config,player,settings,step,current,enabled,ledger);
  } else {
    const exclusive = Object.hasOwn(exclusiveUpgradeFields, step.request);
    if (exclusive) checkPendingAutomaticWeapon(player,step,snapshot,ledger);
    const body = {heroId,...(['star','exclusiveStar'].includes(step.kind)?{universal:false}:step.kind==='skill'?{skillIdx:step.slot}:{})};
    const budgetStep = {...step,body,from:step.before,to:step.next,manualOperation:flow?.id};
    let balanceChanged = false;
    const watchMaterials = ({name,body}) => {
      if (name === 'SCUpdateItem' && (!Array.isArray(body?.items)
        || body.items.some(item => step.costs.some(cost => cost.id === item.itemId)))) balanceChanged = true;
    };
    if (exclusive) client.on?.('message',watchMaterials);
    let outcome;
    try {
      const ticket = await guard.before(budgetStep);
      const beforeSend = () => current() && !balanceChanged && (ticket?.beforeSend?.() ?? true);
      if (!ticket?.spendKey || !beforeSend()) {
        await guard.cancel(budgetStep,ticket);
        throw Error('无法确认操作目标或材料记录，请刷新');
      }
      let error;
      try {
        if (step.kind==='star') await client.request(step.request,body,'HeroStarUpResponse',15000,{beforeSend});
        else await client.sendWatch(step.request,body,{window:500,beforeSend});
      } catch (cause) { error = cause; }
      outcome = await finishManualSpend(guard,budgetStep,ticket,error,flow,result => ({...result,
        label:step.label + (result.ok ? '已确认' : '结果待核验'),
      }));
    } finally {
      if (exclusive) client.off?.('message',watchMaterials);
    }
    if (flow && outcome?.status === 'unknown') return outcome;
    if (!outcome?.ok || outcome.status !== 'confirmed') throw Error(outcome?.error ?? '养成结果待确认，请刷新查看');
  }
  return { ok:true, status:'confirmed', label:step.label };
}

function gearChangeObserved(heroes, { kind, heroId, slot, uid, previousUid }) {
  const field = kind === 'badge' ? 'badges' : 'equips';
  const wearers = heroes.filter(hero => hero[field]?.some(item => uidText(item.uid) === uid));
  if (wearers.length !== 1 || wearers[0].heroId !== heroId) return false;
  const worn = wearers[0][field];
  return (!previousUid || !worn.some(item => uidText(item.uid) === previousUid))
    && (kind !== 'badge' || worn.some(item => uidText(item.uid) === uid && item.pos === slot));
}

export async function changeHeroGear(client, config, player, settings, {
  kind, heroId, slot, uid, previousUid, owner, ownerSlot = null, enabled, ledger, protocol,
}) {
  const badge = kind === 'badge';
  const identity = [player?.worldId, player?.playerId].map(exactAutomationId);
  if (identity.some(id => !id) || typeof heroId !== 'string' || !heroId || !['equipment', 'badge'].includes(kind)
    || typeof uid !== 'string' || uidText(uid) !== uid || previousUid !== null && uidText(previousUid) !== previousUid
    || owner !== null && (typeof owner !== 'string' || !owner || owner === heroId)
    || (badge ? !positive(slot) : !['武器', '防具', '饰品'].includes(slot))) throw Error('请刷新英雄详情后重新选择');

  const scope = 'hero-gear:' + identity.join(':') + ':' + kind;
  const pending = ledger.keyRecord(scope);
  if (pending) {
    if (!pending.confirmed) {
      if (!gearChangeObserved(await readHeroRoster(client), pending.details) || !enabled()) {
        throw Error('前次更换结果待确认，等待游戏状态更新');
      }
      ledger.resolveKey(scope, true);
    }
    ledger.releaseCompletedKey(scope);
    throw Error('已核对前次更换，请刷新英雄详情');
  }

  let changed = false;
  const onMessage = ({ name }) => {
    if (['SCUpdateHero', 'SCUpdateEquip', 'SCEquipDelete', 'SCUpdateBadge', 'SCBadgeDelete'].includes(name)) changed = true;
  };
  client.on?.('message', onMessage);
  const beforeSend = () => !changed && enabled() &&
    exactAutomationId(player.worldId) === identity[0] && exactAutomationId(player.playerId) === identity[1];
  try {
    const fresh = await readHeroDetails(client, config, player, settings);
    const hero = fresh.heroes.find(row => row.heroId === heroId);
    const destination = badge ? hero?.badgeSlots.find(row => row.pos === slot && !row.locked)
      : hero?.slotsKnown ? hero.slots.find(row => row.type === slot) : null;
    const candidate = (badge ? fresh.badgeInventory : fresh.items).find(row => row.uid === uid);
    const source = candidate?.owner && fresh.heroes.find(row => row.heroId === candidate.owner);
    const validSource = !owner || (badge
      ? source?.badgeSlots.some(row => row.pos === ownerSlot && row.item?.uid === uid)
      : source?.slotsKnown && source.slots.some(row => row.type === slot && row.item?.uid === uid));
    if (!beforeSend() || !destination || (destination.item?.uid ?? null) !== previousUid || uid === previousUid
      || !candidate || candidate.owner !== owner || owner && !previousUid || !validSource
      || (badge ? !hero.career || candidate.career !== hero.career : candidate.type !== slot)) {
      throw Error('装备、徽章或穿戴对象已变化，请刷新后重新选择');
    }

    // 游戏的更换请求以 downUid 指定候选物品，以 upUid 指定当前已佩戴物品。
    const family = badge ? 'Badge' : 'Equip';
    const request = previousUid ? family + 'ReplaceRequest' : 'PutOn' + family + 'Request';
    const response = previousUid ? family + 'ReplaceResponse' : null;
    if (!protocol?.[request] || response && !protocol[response]) throw Error('当前游戏协议不支持此穿戴操作');
    const body = previousUid ? { downUid: automationWireId(uid), upUid: automationWireId(previousUid) }
      : { uid: automationWireId(uid), heroId, ...(badge ? { pos: slot } : {}) };
    const details = { kind, heroId, slot, uid, previousUid };
    const ticket = ledger.reserve({}, {}, {}, { uniqueKey: scope, details });
    try {
      if (!beforeSend()) throw Object.assign(Error('穿戴状态已变化，请刷新'), { notSent: true });
      if (response) await client.request(request, body, response, 15000, { beforeSend });
      else await client.sendWatch(request, body, { window: 500, beforeSend });
      if (!gearChangeObserved(await readHeroRoster(client), details) || !enabled()) throw Error('更换结果待确认，请刷新英雄详情');
    } catch (error) {
      if (error.notSent || error.prompt && error.request === request) {
        ledger.cancel(ticket);
        throw error;
      }
      return { ok: false, status: 'unknown', label: hero.name + '更换' + candidate.name + '待确认' };
    }
    ledger.confirm(ticket);
    ledger.releaseCompletedKey(scope);
    return { ok: true, status: 'confirmed', label: hero.name + '已穿戴' + candidate.name };
  } finally {
    client.off?.('message', onMessage);
  }
}
