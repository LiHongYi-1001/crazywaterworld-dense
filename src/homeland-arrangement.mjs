import { toNumber } from './client.mjs';

const natural = value => Number.isSafeInteger(value) && value >= 0;
const floorTiles = [[0, 0]];
const groundSlots = [[620, 65], [310, 65], [930, 65]];
const wallSlots = [[530, 345], [230, 345], [830, 345], [530, 190], [230, 190], [830, 190]];
const layout = {
  地面: { layer:'地面', slots:floorTiles }, 墙面: { layer:'墙面', slots:floorTiles },
  地面摆件: { layer:'地面摆件', slots:groundSlots }, 地毯: { layer:'地毯', slots:groundSlots },
  墙饰: { layer:'墙饰', slots:wallSlots }, 涂鸦: { layer:'墙饰', slots:wallSlots },
};

export function homelandFurnitureCount(items, id) {
  if (!Array.isArray(items)) return null;
  const counts = items.filter(item => item.itemId === id).map(item => item.num == null ? NaN : toNumber(item.num));
  const total = counts.reduce((sum, count) => sum + count, 0);
  return counts.every(natural) && natural(total) ? total : null;
}

function roomSlot(type, rooms, placed, furniture) {
  const rule = layout[type];
  if (!rule) return null;
  for (const { floor } of rooms) {
    const sameLayer = placed.filter(piece => piece.floor === floor && layout[furniture.get(piece.ornaId)?.type]?.layer === rule.layer);
    const slot = rule.slots.find(([x,y]) => sameLayer.every(piece => rule.slots !== floorTiles && piece.pos >= 65536
      && (Math.abs((piece.pos >>> 16) - x) >= 250 || Math.abs(((piece.pos << 16) >> 16) - y) >= 140)));
    if (slot) return { floor, pos:(slot[0] << 16) | slot[1] };
  }
  return null;
}

function residentAction(home, heroes, rooms) {
  if (!home.residents || !heroes || home.residents.some(row => !row.heroId || !natural(row.floor))) {
    return { reason:'入住英雄或英雄列表待同步' };
  }
  const existing = new Set(home.residents.map(row => row.heroId));
  if (existing.size !== home.residents.length) return { reason:'入住英雄名单重复，等待同步' };
  const eligible = rooms.map(room => ({ ...room, count:home.residents.filter(row => row.floor === room.floor).length }))
    .filter(room => natural(room.showHeroNum) && room.count < room.showHeroNum)
    .sort((a,b) => a.count - b.count || a.floor - b.floor);
  if (!eligible.length) return { reason:'已打扫楼层暂无入住名额' };
  const hero = heroes.filter(hero => typeof hero.heroId === 'string' && hero.heroId && !existing.has(hero.heroId) && natural(toNumber(hero.power)))
    .sort((a,b) => toNumber(b.power) - toNumber(a.power) || a.heroId.localeCompare(b.heroId))[0];
  if (!hero) return { reason:'暂无可确认可入住的英雄' };
  const { floor } = eligible[0];
  return { kind:'settleHeroes', title:'安排' + (hero.showName || hero.heroId) + '入住第 ' + floor + ' 层',
    body:{ hero:{ heroId:hero.heroId, floor }, on:true }, evidence:{ heroId:hero.heroId, floor, previous:home.residents.length } };
}

function decorationAction({ home, items, decorShop, spent }, catalog, rooms, pref, canPlace) {
  if (!rooms.length) return { reason:'等待楼层打扫完成后摆放装扮' };
  if (!canPlace) return { reason:'当前协议不支持摆放装扮' };
  const furniture = new Map(catalog.furniture.map(row => [row.id, row]));
  const capacity = catalog.levels.get(home.level)?.capacity;
  const weight = def => typeof def?.capacity === 'string' && /^\d+$/.test(def.capacity) ? Number(def.capacity) : def?.capacity;
  if (!furniture.size || furniture.size !== catalog.furniture.length || !natural(capacity)
    || home.ornas.some(piece => !Object.hasOwn(layout, furniture.get(piece.ornaId)?.type)
      || !natural(piece.floor) || !natural(piece.pos) || !natural(weight(furniture.get(piece.ornaId))))) {
    return { reason:'家园装扮和容量待同步' };
  }
  const used = home.ornas.reduce((sum, piece) => sum + weight(furniture.get(piece.ornaId)), 0);
  const vacancies = new Map(Object.keys(layout).map(type => [type, roomSlot(type, rooms, home.ornas, furniture)]));
  const placeable = new Map();
  for (const def of furniture.values()) {
    const spot = vacancies.get(def.type);
    if (!spot || !natural(def.id) || !def.furnitureId || !natural(weight(def)) || used + weight(def) > capacity) continue;
    const owned = homelandFurnitureCount(items, def.furnitureId);
    const placed = home.ornas.filter(piece => piece.ornaId === def.id).length;
    if (owned === null || owned < placed) continue;
    if (owned > placed) return { kind:'decorate', title:'在第 ' + spot.floor + ' 层摆放' + (def.name || def.furnitureId),
      body:{ ornaId:def.id, ...spot, fromFloor:0 }, evidence:{ ornaId:def.id, ...spot, previous:home.ornas.length } };
    placeable.set(def.furnitureId, { def, owned, spot });
  }
  if (!placeable.size) return { reason:'没有符合容量和空位条件的装扮' };
  if (!pref.buyDecorations) return { reason:'没有可摆放的闲置家具' };
  if (!decorShop) return { reason:'装扮商店报价待同步' };
  const quotes = new Map(decorShop.map(row => [row.id,row]));
  if (quotes.size !== decorShop.length) return { reason:'装扮商店报价重复，等待同步' };
  const offers = [];
  for (const entry of catalog.furnitureOffers) {
    const choice = placeable.get(entry.furnitureId), quote = quotes.get(entry.id);
    if (!choice || !quote || !Array.isArray(entry.price)) continue;
    const [currency, cost] = entry.price;
    if (!natural(entry.unlockLevel) || !natural(quote.homelandLv ?? 0) || home.level < Math.max(entry.unlockLevel, quote.homelandLv ?? 0)
      || currency !== '家园币' || !natural(cost) || !cost || quote.price?.id !== currency || toNumber(quote.price?.num) !== cost
      || quote.asset?.id !== entry.furnitureId || toNumber(quote.asset?.num) !== 1 || !natural(quote.buyTimes)
      || !natural(entry.limitCount) || !natural(quote.limitBuyTimes)
      || entry.limitCount > 0 && quote.buyTimes >= entry.limitCount
      || quote.limitBuyTimes > 0 && quote.buyTimes >= quote.limitBuyTimes) continue;
    offers.push({ ...choice, id:entry.id, cost, bought:quote.buyTimes });
  }
  const offer = offers.sort((a,b) => a.cost - b.cost || a.id - b.id)[0];
  if (!offer) return { reason:'暂无可核实报价且适合当前空位的家园币商品' };
  return { kind:'buyDecorations', title:'购买' + (offer.def.name || offer.def.furnitureId), cost:offer.cost,
    body:{ id:offer.id, num:1 }, evidence:{ itemId:offer.def.furnitureId, owned:offer.owned, bought:offer.bought, spent, ...offer.spot } };
}

export function planHomelandArrangement(state, catalog, pref, canPlace) {
  if (!pref.settleHeroes && !pref.decorate) return [];
  const rooms = [...catalog.floors.values()].filter(room => room.floor <= state.home.floor && room.taskIds.every(id => state.home.cleaned.includes(id)))
    .sort((a,b) => a.floor - b.floor);
  const steps = [];
  if (pref.settleHeroes) steps.push(residentAction(state.home, state.heroes, rooms));
  if (pref.decorate) steps.push(decorationAction(state, catalog, rooms, pref, canPlace));
  return steps;
}
