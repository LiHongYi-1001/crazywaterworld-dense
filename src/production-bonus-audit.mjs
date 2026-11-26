import { exactAutomationId } from './automation-policy.mjs';
import { createProductionTiming, productionSkinRates } from './production-timing.mjs';
import { readSpendState } from './spend-evidence.mjs';

const rows = (config, name) => config?.tables?.[name]?.data ?? [];
const amount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const list = value => Array.isArray(value) ? value : [];
const productionEffects = new Map([['生产速度提高', 'speed'], ['生产时间减少', 'reduction']]);

export async function readProductionBonusAudit(client, protocol, config, player, survey) {
  const get = async name => {
    if (!protocol?.[name + 'Request'] || !protocol?.[name + 'Response']) return null;
    try { return await readSpendState(client, name); } catch { return null; }
  };
  const guildId = exactAutomationId(player?.guildId);
  const inGuild = guildId && BigInt(guildId) % 1000n !== 0n;
  const [guild, appoint, antique, antiqueDetail, env] = await Promise.all([
    inGuild ? get('GuildTechInfo') : null,
    get('AppointInfo'), get('AntiqueAttrSummary'), get('AllAntique'), get('EnvSkinList'),
  ]);
  const sources = [], missing = [];
  const add = (name, speed = 0, reduction = 0) => {
    if (amount(speed) && amount(reduction) && (speed || reduction)) sources.push({ name, speed, reduction });
  };
  if (inGuild && !Array.isArray(guild?.tech)) missing.push('联盟科技');
  const techs = new Map(rows(config,'GuildTechCfg').filter(row => productionEffects.has(row.effectId)).map(row=>[row.techId,row]));
  for (const {techId, level} of list(guild?.tech)) {
    const cfg = techs.get(techId);
    if (!cfg || !Number.isSafeInteger(level) || level <= 0) continue;
    const value = cfg.effectInit + cfg.effectGrowth * (level - 1);
    add('联盟科技 · ' + cfg.name + ' ' + level + ' 级', cfg.effectId === '生产速度提高' ? value : 0,
      cfg.effectId === '生产时间减少' ? value : 0);
  }
  const roster = survey.productionTiming?.heroes, heroes = new Map(list(roster).map(row=>[row.heroId,row]));
  if (!Array.isArray(appoint?.heroes) || !Array.isArray(roster)) missing.push('英雄任命');
  const positions = new Set(rows(config,'AppointPosCfg').filter(row=>row.effectId==='生产时间').map(row=>row.posId));
  const appointment = rows(config,'AppointEffectCfg').find(row=>row.effectId==='生产时间');
  const heroConfigs = new Map(rows(config,'HeroCfg').map(row=>[row.id,row]));
  for (const {heroId, posId} of list(appoint?.heroes)) {
    if (!positions.has(posId)) continue;
    const hero = heroes.get(heroId), definition = heroConfigs.get(heroId);
    const index = definition?.qualityIndex - 1;
    const base = appointment?.heroAdd?.[index], perStar = appointment?.starAdd?.[index];
    if (amount(hero?.star) && amount(base) && amount(perStar)) add('英雄任命 · ' + (definition.name || heroId), 0, base + perStar * hero.star);
  }
  if (!Array.isArray(antique?.effects)) missing.push('藏品效果汇总');
  for (const {effectId, value} of list(antique?.effects)) {
    if (effectId === '生产速度提高') add('藏品 · 生产速度', value);
    if (effectId === '生产时间减少') add('藏品 · 生产时间', 0, value);
  }
  const suitConfigs = new Map(rows(config,'AntiqueSuitCfg').map(row=>[row.suitId,row]));
  const suits = list(antiqueDetail?.suits).flatMap(suit => {
    const def = suitConfigs.get(suit.id), key = productionEffects.get(def?.seniorInitEffect?.[0]);
    if (!key || !amount(suit.advEffectValue) || suit.advEffectValue === 0) return [];
    return [{ name:def.suitName, level:suit.level, [key]:suit.advEffectValue }];
  });
  if (!Array.isArray(antiqueDetail?.suits)) missing.push('藏品套装明细');
  if (!Array.isArray(antique?.effects)) for (const suit of suits) {
    add('藏品套装 · ' + suit.name, suit.speed, suit.reduction);
  }
  if (!Array.isArray(env?.skins) || survey.stockKnown === false) missing.push('皮肤');
  for (const skin of productionSkinRates(config, survey.stock, null, list(env?.skins).map(row=>row.skinId))) {
    add('全厂皮肤 · ' + skin.name, skin.rate);
  }
  const effects = list(survey.productionTiming?.effects?.effects);
  const speed = effects.find(row=>row.id===1)?.value, reduction = effects.find(row=>row.id===2)?.value;
  const timing = createProductionTiming({ config, ...survey.productionTiming, stock:survey.stock });
  const residual = (value, sum) => amount(value) ? Number((value - sum).toFixed(6)) : null;
  const factories = survey.factories.map(building => ({ buildingId:building.buildingId, ...timing.factoryBonuses(building) }))
    .filter(row=>row.skill || row.skins.length);
  return { speed:amount(speed) ? speed : null, reduction:amount(reduction) ? reduction : null, sources, suits, missing, factories,
    residualSpeed:residual(speed,sources.reduce((sum,row)=>sum+row.speed,0)),
    residualReduction:residual(reduction,sources.reduce((sum,row)=>sum+row.reduction,0)) };
}
