import { RESOURCE } from './config.mjs';
import { rewardData } from './missing-rewards.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { shopCatalog } from './shop-types.mjs';
import { observeMaterials, observedMaterials } from './observed-materials.mjs';

const amount = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const resourceNames = { RUBY:'钻石', GOLD:'金币', ARENA_POINT:'竞技场积分', LEAGUE_POINT:'积分赛积分', EXP:'经验' };
const nameOf = (config, id) => resourceNames[id] ?? config?.materialName?.(id) ?? id;

function balances(resources, items) {
  if (!Array.isArray(resources?.list) || !Array.isArray(items?.items)) return null;
  const stock = new Map();
  for (const item of resources.list) {
    const id = RESOURCE[item.res];
    if (id) stock.set(id, stock.has(id) ? null : amount(item.amount));
  }
  for (const item of items.items) {
    if (typeof item.itemId === 'string' && item.itemId) stock.set(item.itemId, stock.has(item.itemId) ? null : amount(item.num));
  }
  return stock;
}

export function isShopVipLocked(requiredLevel, currentLevel) {
  return requiredLevel > 0 && !(currentLevel >= requiredLevel);
}

function itemRow(config, row, shop, halfPrice, stock, currentVipLevel) {
  const discount = shop.id === 'discount', ad = shop.id === 'ad';
  const assets = discount ? row.reward?.asset : [row.asset];
  const rewards = Array.isArray(assets) ? assets.flatMap(asset => typeof asset?.id === 'string' && asset.id
    && amount(asset.num) > 0 ? [{ id:asset.id, name: nameOf(config, asset.id), count: asset.num }] : []) : [];
  const currency = discount ? 'RUBY' : ad ? '' : typeof row.price?.id === 'string' ? row.price.id : '';
  const cost = discount ? (amount(row.price) !== null && Number.isFinite(row.discount) && row.discount >= 0
    ? amount(Math.floor(row.price * row.discount)) : null) : ad ? 0
    : amount(row.price?.num) !== null ? amount(Math.floor(row.price.num * (halfPrice ? .5 : 1))) : null;
  const used = discount ? (typeof row.isBuy === 'boolean' ? Number(row.isBuy) : null)
    : amount(ad ? row.gotTimes : row.buyTimes);
  const limit = discount ? 1 : amount(ad ? row.max : row.limitBuyTimes);
  const unlimited = !discount && !ad && limit === 0;
  const remaining = !unlimited && used !== null && limit !== null && used <= limit ? limit - used : null;
  const stockAmount = stock && currency ? stock.has(currency) ? stock.get(currency) : (row.price?.type === 1 || discount ? null : 0) : null;
  const vipLevel = amount(row.vipLevel);
  return { id:row.id, rewards, used, limit, vipLevel, vipLocked:isShopVipLocked(vipLevel,currentVipLevel), dan:amount(row.dan),
    discountPercent:discount && cost !== null ? Math.round(row.discount * 100 * 100) / 100 : null,
    price: cost === null || cost > 0 && !currency ? null : { id:currency, count: cost, name: ad ? '广告' : cost === 0 ? '免费' : nameOf(config, currency) },
    currency:stockAmount === null ? null : { name:nameOf(config,currency), count:stockAmount },
    remaining, unlimited, soldOut:remaining === 0, rewardKnown:rewards.length > 0 && rewards.length === assets?.length,
    requirements:[vipLevel > 0 ? 'VIP ' + vipLevel : '', amount(row.dan) > 0 ? '积分赛段位 ' + row.dan : ''].filter(Boolean),
  };
}

function refreshBonus(effects) {
  const value = effects?.filter(row => Array.isArray(row) && row[0] === '折扣商店刷新次数');
  if (!value || value.length > 1 || value.length && amount(value[0][1]) === null) throw Error('折扣商店刷新权益未确认');
  return value[0]?.[1] ?? 0;
}

async function gameRefresh(config, player, { read, clock, count, resetAt }) {
  const cfg = config?.tables?.ShopRefreshCfg?.data, cards = config?.tables?.MonthCardCfg?.data;
  try {
    if (!cfg?.length || cfg.some((row,i) => !(row.times > 0) || amount(row.times) === null || i && row.times <= cfg[i-1].times))
      throw Error('折扣货架刷新次数配置未同步');
    if (count === null) throw Error('今日刷新次数未同步');
    const vipLevel = amount(player.vip?.vipLevel);
    const vip = config?.tables?.VipLevelCfg?.data?.find(row => row.level === vipLevel);
    if (vipLevel === null || vipLevel > 0 && !vip || !Array.isArray(cards)) throw Error('VIP 或月卡刷新权益未同步');
    let limit = cfg.at(-1).times + (vip ? refreshBonus(vip.effects) : 0);
    if (cards.some(row => refreshBonus(row.effectList) > 0)) {
      const response = await read('MonthCard'), active = response?.cardItem;
      if (!Array.isArray(active) || new Set(active.map(row=>row.type??1)).size !== active.length) throw Error('月卡刷新权益未同步');
      for (const card of active) {
        if (![1,2].includes(card.type ?? 1) || card.endTime !== -1 && amount(card.endTime) === null) throw Error('月卡刷新权益未同步');
        if (card.endTime === -1 || card.endTime > clock()) {
          const row = cards.find(rule => rule.id === ((card.type ?? 1) === 1 ? '普通月卡' : '高级月卡'));
          limit += refreshBonus(row?.effectList);
        }
      }
    }
    if (amount(limit) === null) throw Error('折扣商店刷新上限未确认');
    const priceAt = times => {
      const cost = (cfg.find(row=>row.times >= times) ?? cfg.at(-1)).cost;
      if (!Array.isArray(cost) || cost.length && (cost.length !== 2 || cost[0] !== 'RUBY' || amount(cost[1]) === null))
        throw Error('折扣货架刷新费用未确认');
      return cost[1] ?? 0;
    };
    const cost = priceAt(count + 1), remaining = Math.max(0, limit - count);
    const reason = !remaining ? '今日刷新次数已耗尽' : resetAt > 0 && resetAt <= clock() ? '货架周期已结束，请重新读取' : '';
    return { count, limit, remaining, cost, reason,
      lastFreeShelf: count > 0 && count <= limit && (!resetAt || resetAt > clock())
        && priceAt(count) === 0 && (!remaining || cost > 0) };
  } catch (error) { return { count, cost:null, remaining:null, reason:error.message }; }
}

export async function readShopCatalog(client, config, player, shopId) {
  const shop = shopCatalog.find(row => row.id === shopId);
  if (!shop) throw Error('未知商店');
  const clock = () => Math.floor((Date.now() + (client.serverClockOffsetMs ?? 0)) / 1000);
  const guild = exactAutomationId(player.guildId);
  if (shopId === 'guild' && (!guild || BigInt(guild) % 1000n === 0n)) return { shop, products: [], reason:'加入联盟后可查看', checkedAt:clock() };
  const module = shopId === 'league' ? '跨服积分赛' : shopId === 'guild' ? '联盟' : null;
  const opens = config?.tables?.ModuleOpenCfg?.data?.find(row => row.moduleId === module)?.playerLevel;
  if (module && amount(opens) > 0 && amount(player.level) !== null && player.level < opens)
    return { shop, products: [], reason:'角色 ' + opens + ' 级后开放', checkedAt:clock() };
  const read = (name, body = {}) => client.request(name+'Request',body,name+'Response',8000).then(rewardData);
  const name = shopId === 'discount' ? 'DiscountShop' : shopId === 'ad' ? 'AdvShopInfo' : 'ShopInfo';
  const response = await read(name, shop.type === undefined ? {} : { type:shop.type });
  const items = shopId === 'discount' ? response?.shopItem : response?.product;
  if (!Array.isArray(items) || items.some(item => !item || amount(item.id) === null)
    || new Set(items.map(item=>item.id)).size !== items.length) throw Error('商店货架尚未完整同步');
  const [resources, inventory] = await Promise.all([read('AllResource').catch(()=>null), read('AllItem').catch(()=>null)]);
  const now = clock(), stock = balances(resources, inventory);
  const halfPriceUntil = shopId === 'shuimu' && amount(response.halfEndTime) > now ? response.halfEndTime : null;
  const nextRefreshTime = amount(shopId === 'discount' ? response.refreshTime : response.nextRefreshTime);
  const refreshCount = shopId === 'discount' ? amount(response.refreshCount) : null;
  const products = items.map(row => itemRow(config, row, shop, halfPriceUntil !== null, stock, player.vip?.vipLevel));
  if (shopId === 'discount') observeMaterials(client,'discount',products.filter(row=>row.rewardKnown).flatMap(row=>row.rewards.map(x=>x.id)));
  const currencies = new Map();
  if (shopId === 'discount') currencies.set('RUBY', { id:'RUBY', name:resourceNames.RUBY, count:stock?.get('RUBY') ?? null });
  for (const product of products) {
    const price = product.price;
    if (price?.id && price.count > 0 && !currencies.has(price.id))
      currencies.set(price.id, { id:price.id, name:price.name, count:product.currency?.count ?? null });
  }
  const view = { shop, checkedAt:now, halfPriceUntil, nextRefreshTime, refreshCount,
    refresh:shopId === 'discount' ? await gameRefresh(config,player,{ read,clock,count:refreshCount,resetAt:nextRefreshTime }) : null,
    products, currencies:[...currencies.values()],
    ...(shopId === 'discount' ? { ruleOptions:observedMaterials(client,'discount').map(value=>({value,label:nameOf(config,value)})) } : {}),
  };
  Object.defineProperty(view, 'stock', { value: stock });
  return view;
}
