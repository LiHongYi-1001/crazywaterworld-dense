import { createHash, randomUUID } from 'node:crypto';
import { exactAutomationId, resourceReserve } from './automation-policy.mjs';
import { adAccess, adAccessValid, prepareAd, takeAdSlot, coolAd, isAdNotFinished, AD_MASTER_OFF } from './ad-shop.mjs';
import { adRewardsEnabled } from './activity-automation.mjs';
import { rewardData } from './missing-rewards.mjs';
import { isShopVipLocked, readShopCatalog } from './shop-catalog.mjs';
import { RESOURCE } from './config.mjs';
import { scheduledShops } from './shop-types.mjs';

const runtimes = new WeakMap();
const whole = n => Number.isSafeInteger(n) && n >= 0;
const clock = client => Math.floor((Date.now() + (client.serverClockOffsetMs ?? 0)) / 1000);
const dayOf = time => Math.floor((time + 28800) / 86400);
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const resources = new Set(Object.values(RESOURCE));
const stockAmount = (view,id) => view.stock?.has(id) ? view.stock.get(id) : view.stock && !resources.has(id) ? 0 : null;
const read = (client, name, body = {}) => client.request(name+'Request',body,name+'Response',8000).then(rewardData);

function roleOf(player) {
  const role = exactAutomationId(player?.playerId), world = exactAutomationId(player?.worldId);
  if (!role || !world) throw Error('商店角色或区服未同步');
  return world + ':' + role;
}

function runtime(client) {
  if (!runtimes.has(client)) runtimes.set(client, { tokens:new Map(), inFlight:false, sweepRetry:new Map() });
  return runtimes.get(client);
}

function expiry(view) {
  const dayEnd = (dayOf(view.checkedAt)+1)*86400-28800;
  return Math.min(dayEnd, view.nextRefreshTime > 0 ? view.nextRefreshTime : Infinity, view.halfPriceUntil ?? Infinity);
}

function tradeCycle(view) {
  return view.nextRefreshTime > 0 ? 's'+view.nextRefreshTime : 'd'+dayOf(view.checkedAt);
}

function pendingTrades(ledger, role, shop) {
  return Object.entries(ledger?.keyRecords() ?? {}).filter(([, r]) => !r.confirmed && !r.expired
    && r.details?.kind === 'shopTrade' && r.details.role === role && (!shop || r.details.shop === shop));
}

function applies(d, view) {
  if (view.nextRefreshTime > 0 && d.resetAt > 0) return view.nextRefreshTime <= d.resetAt;
  return d.cycle === tradeCycle(view);
}

function rowBlocked(product, view, player) {
  if (!product?.rewardKnown || !product.price || !whole(product.used) || !whole(product.limit)) return '商品、价格或限购未同步';
  if (product.soldOut || !product.unlimited && product.remaining === null) return product.soldOut ? '已售罄' : '限购未同步';
  if (isShopVipLocked(product.vipLevel,player.vip?.vipLevel)) return 'VIP 等级未达购买条件';
  return view.reason || '';
}

function makeTrade(view, player, operation, id, quantity) {
  if (view.reason) throw Error(view.reason);
  if (view.checkedAt >= expiry(view)) throw Error('货架已到更新时间，请重新读取');
  if (operation === 'refresh') {
    if (view.shop.id !== 'discount' || !view.refresh || view.refresh.reason || !whole(view.refresh.cost) || !view.refresh.remaining)
      throw Error(view.refresh?.reason || '这家商店按游戏时间更新');
    return { operation, id:0, quantity:1, used:view.refresh.count, price:{id:'RUBY',count:view.refresh.cost},
      rewards:[], cap:view.refresh.limit };
  }
  if (operation !== 'buy' || !whole(id) || id === 0 || !whole(quantity) || quantity === 0 || quantity > 10000) throw Error('商品或数量无效');
  const product = view.products.find(row => row.id === id);
  const reason = rowBlocked(product,view,player);
  if (reason) throw Error(reason);
  if (view.shop.id === 'discount' || view.shop.id === 'ad' || product.unlimited) {
    if (quantity !== 1) throw Error('该商品每次只能操作一份');
  } else if (quantity > product.remaining) throw Error('购买份数超过剩余限购');
  const cost = product.price.count * quantity;
  if (!whole(cost) || product.rewards.some(row => !whole(row.count * quantity))) throw Error('商品费用或数量超出可确认范围');
  return { operation,id,quantity,used:product.used,price:{id:product.price.id,count:cost},
    rewards:product.rewards.map(row=>({id:row.id,name:row.name,count:row.count*quantity})),cap:product.limit,
    dan:product.dan, offer:digest([product.price,product.rewards,product.discountPercent]) };
}

function quoteMatch(view, trade) {
  return digest([view.shop.id, tradeCycle(view), expiry(view), view.refreshCount,
    trade.operation, trade.id, trade.used, trade.price.id, trade.price.count / trade.quantity, trade.cap,
    trade.rewards.map(row=>[row.id,row.count / trade.quantity]), trade.dan, trade.offer]);
}

function pendingForTrade(ledger, role, view, trade) {
  return pendingTrades(ledger,role,view.shop.id).some(([, { details:d }]) => applies(d,view)
    && (d.operation === 'refresh' || trade.operation === 'refresh' || d.productId === trade.id));
}

function currencyHold(ledger, role, currency) {
  if (currency === 'RUBY') return ledger?.pendingCounters()?.diamonds ?? 0;
  return pendingTrades(ledger,role).reduce((total,[, row]) => total + (row.details.price?.id === currency ? row.details.price.count : 0),0);
}

function availableBalance(view, role, currency, settings, ledger) {
  const balance = view.stock?.get(currency);
  return whole(balance) ? balance - currencyHold(ledger,role,currency) - resourceReserve(settings,currency) : -1;
}

function budgetIssue(view, player, trade, settings, ledger, automatic) {
  const role = roleOf(player);
  if (view.shop.id === 'ad' && !adRewardsEnabled(settings)) return AD_MASTER_OFF;
  if (pendingForTrade(ledger,role,view,trade)) return '前次货架操作结果待核对';
  if (view.shop.id === 'ad' && Object.values(ledger.keyRecords()).some(record => {
    const d = record.details;
    return !record.confirmed && d?.kind === 'adShop' && d.id === trade.id && d.day === dayOf(view.checkedAt) && trade.used <= d.used;
  })) return '前次广告商店领取结果待核对';
  const { id, count } = trade.price;
  if (!count) return '';
  if (availableBalance(view,role,id,settings,ledger) < count) return '余额不足、待同步或会低于保留量';
  if (id !== 'RUBY') return '';
  const resources = settings?.resources;
  if (!resources?.allowDiamonds) return '全局钻石消费权限已关闭';
  const used = ledger.snapshot().counters;
  if ((used.diamonds ?? 0) + count > resources.diamondDailyLimit) return '超过全局每日钻石上限';
  if (automatic && view.shop.id === 'discount' && (used.discountShopDiamonds ?? 0) + count > settings.discountShop.dailyDiamondLimit) return '超过折扣店自动购买钻石上限';
  return '';
}

function purchaseLimit(view, role, product, settings, ledger, budget = Infinity) {
  const oneAtATime = view.shop.id === 'discount' || view.shop.id === 'ad' || product.unlimited;
  const stockLimit = oneAtATime ? 1 : Math.min(product.remaining, 10000);
  const { id, count } = product.price;
  const rewardLimit = Math.min(...product.rewards.map(row => Math.floor(Number.MAX_SAFE_INTEGER / row.count)));
  if (!count) return Math.min(stockLimit, rewardLimit);
  let spendable = Math.min(availableBalance(view,role,id,settings,ledger), budget);
  if (id === 'RUBY') spendable = settings.resources.allowDiamonds
    ? Math.min(spendable, settings.resources.diamondDailyLimit - (ledger.snapshot().counters.diamonds ?? 0)) : 0;
  return Math.max(0, Math.min(stockLimit, rewardLimit, Math.floor(spendable / count)));
}

function scheduledPolicy(settings, shop) {
  const policy = settings?.shopSweep?.[shop];
  return policy?.enabled && policy.times.length && policy.rules.length ? policy : null;
}

export function hasScheduledShopSweep(settings) {
  return scheduledShops.some(({id}) => scheduledPolicy(settings,id));
}

const sweepCounter = (kind, role, shop, key) => 'shopSweep' + kind + '_' + digest([role,shop,key]).slice(0,32);
const matchingRule = (rule, trade) => rule.id === trade.id && trade.rewards.length === 1 && trade.rewards[0].id === rule.itemId;
const quantityCounter = (role, shop, rule) => sweepCounter('Units',role,shop,[rule.id,rule.itemId]);
const currencyCounter = (role, shop, id) => sweepCounter('Spend',role,shop,id);
function shopCurrencyLimit(policy, id) {
  const configured = Object.hasOwn(policy.budgets ?? {},id) ? policy.budgets[id] : 0;
  return configured === 0 ? Infinity : configured;
}

function sweepReservation(view, role, trade, settings, ledger) {
  const shop = view.shop.id, policy = scheduledPolicy(settings,shop);
  const rule = policy?.rules.find(rule => matchingRule(rule,trade));
  if (!rule) throw Error('本次商品已不符合自动扫货规则');
  const units = quantityCounter(role,shop,rule), used = ledger.snapshot().counters;
  if ((used[units] ?? 0) + trade.quantity > rule.quantity) throw Error('该商品超过每日设定份数');
  const counters = { [units]:trade.quantity }, limits = { [units]:rule.quantity };
  if (trade.price.count) {
    const currency = currencyCounter(role,shop,trade.price.id);
    const budget = shopCurrencyLimit(policy,trade.price.id);
    if ((used[currency] ?? 0) + trade.price.count > budget) throw Error('超过该商店的每日货币额度');
    counters[currency] = trade.price.count;
    if (Number.isFinite(budget)) limits[currency] = budget;
  }
  return { counters, limits };
}

export async function readShopTradingView(client, config, player, shop, settings, ledger) {
  const view = await readShopCatalog(client,config,player,shop);
  const state = runtime(client), role = roleOf(player), until = Date.now()+90000;
  for (const [token,quote] of state.tokens) if (quote.until <= Date.now() || quote.shop === shop) state.tokens.delete(token);
  const issue = (operation, id, product) => {
    try {
      const trade = makeTrade(view,player,operation,id,1), reason = budgetIssue(view,player,trade,settings,ledger,false);
      if (reason) return { blockedReason:reason };
      const maxQuantity = product ? purchaseLimit(view,role,product,settings,ledger) : 1;
      if (!maxQuantity) return { blockedReason:'余额不足、待同步或会低于保留量' };
      const token = randomUUID();
      state.tokens.set(token, { role, shop, operation, id, fingerprint:quoteMatch(view,trade), until });
      return product ? { quote:token, maxQuantity } : { quote:token };
    } catch (error) { return { blockedReason:error.message }; }
  };
  const pending = pendingTrades(ledger,role,shop).map(([, {details:d}]) =>
    ({ label:d.label, at:d.at, previousCycle:!applies(d,view) }));
  return { ...view, products:view.products.map(row=>({ ...row, ...issue('buy',row.id,row) })),
    refresh:view.refresh ? { ...view.refresh, ...issue('refresh',0) } : null, pending, quoteValidForMs:Math.max(0,until-Date.now()) };
}

function sweepWindow(shop, policy, role, now, counters) {
  const dayStart = dayOf(now)*86400-28800;
  const minute = Math.min(...policy.times);
  const at = dayStart + minute*60, key = sweepCounter('Slot',role,shop,minute);
  if (now < at) return { key:null, at };
  return counters[key] ? { key:null, at:at+86400 } : { key, at };
}

export function nextShopSweepAt(client, player, settings, ledger) {
  if (!ledger || !client?.connected || !hasScheduledShopSweep(settings)
    || !exactAutomationId(player?.worldId) || !exactAutomationId(player?.playerId)) return Infinity;
  const now = clock(client), role = roleOf(player), counters = ledger.snapshot().counters;
  const retry = runtime(client).sweepRetry;
  const deadlines = scheduledShops.flatMap(({id}) => {
    const policy = scheduledPolicy(settings,id);
    if (!policy) return [];
    const { key, at } = sweepWindow(id,policy,role,now,counters);
    const delayed = retry.get(id);
    return [Math.max(at, key && delayed?.key === key ? delayed.at : 0)];
  });
  return Math.min(...deadlines)*1000 - (client.serverClockOffsetMs ?? 0);
}

export function planShopSweep(view, player, settings, ledger) {
  const shop = view.shop.id, policy = scheduledPolicy(settings,shop);
  const skip = reason => ({ actions:[], notes:[reason] });
  if (!policy) return skip('定时扫货未开启');
  if (view.reason) return skip(view.reason);
  const role = roleOf(player), { counters } = ledger.snapshot();
  const window = sweepWindow(shop,policy,role,view.checkedAt,counters);
  if (!window.key) return skip('下次扫货 ' + new Intl.DateTimeFormat('zh-CN', {
    timeZone:'Asia/Shanghai', month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
  }).format(window.at*1000));
  if (pendingTrades(ledger,role,shop).some(([, row]) => applies(row.details,view)))
    return skip('前次货架操作结果待核对');
  const notes = [];
  for (const rule of policy.rules) {
    const product = view.products.find(row => matchingRule(rule,row));
    if (!product || product.soldOut) {
      notes.push(rule.itemId + (product ? '已售罄' : '当前货架无此商品'));
      continue;
    }
    const remaining = rule.quantity - (counters[quantityCounter(role,shop,rule)] ?? 0);
    if (remaining <= 0) continue;
    try {
      const one = makeTrade(view,player,'buy',product.id,1);
      const issue = budgetIssue(view,player,one,settings,ledger,true);
      if (issue) return skip(rule.itemId + ' · ' + issue);
      const currency = product.price.id;
      const budget = shopCurrencyLimit(policy,currency);
      const allowance = budget - (counters[currencyCounter(role,shop,currency)] ?? 0);
      const quantity = Math.min(remaining,purchaseLimit(view,role,product,settings,ledger,allowance));
      if (!quantity) return skip(rule.itemId + ' · 商店每日货币额度不足');
      const trade = makeTrade(view,player,'buy',product.id,quantity);
      const label = '购买 ' + product.rewards[0].name + ' · ' + quantity + ' 份';
      return { actions:[{ shop, role, operation:'buy', id:product.id, quantity, label, fingerprint:quoteMatch(view,trade),
        costs:trade.price.count ? [{ id:currency, num:trade.price.count }] : [] }], notes };
    } catch (error) { return skip(rule.itemId + ' · ' + error.message); }
  }
  return { actions:[], notes:notes.length ? notes : ['本日设定的商品份数已完成'] };
}

export async function runShopSweeps(client, config, player, { getSettings, ledger, allowed, report }) {
  const saved = getSettings();
  if (!allowed() || !ledger || !hasScheduledShopSweep(saved)
    || !exactAutomationId(player?.worldId) || !exactAutomationId(player?.playerId)) return;
  const role = roleOf(player), retry = runtime(client).sweepRetry;
  for (const { id, name } of scheduledShops) {
    const policy = scheduledPolicy(saved,id);
    if (!policy || !allowed() || getSettings() !== saved) continue;
    const now = clock(client), day = dayOf(now);
    const { key } = sweepWindow(id,policy,role,now,ledger.snapshot().counters);
    const delayed = retry.get(id);
    if (!key || (delayed?.key === key && delayed.at > now)) continue;
    const active = () => allowed() && getSettings() === saved && roleOf(player) === role && dayOf(clock(client)) === day
      && sweepWindow(id,policy,role,clock(client),{}).key === key;
    const log = entry => report({ shop:id, label:name+'商店扫货', ...entry });
    retry.set(id,{ key, at:now+30 });
    let retryAfter = 0, traded = false;
    try {
      let view = await readShopCatalog(client,config,player,id);
      if (!active()) continue;
      for (const label of reconcileView(ledger,role,view)) log({ ok:true, note:'补确认 · '+label });
      for (let attempt = 0; attempt < 5 && active(); attempt++) {
        const plan = planShopSweep(view,player,saved,ledger), action = plan.actions[0];
        if (!action) {
          if (!traded || !plan.notes.includes('本日设定的商品份数已完成'))
            log({ skipped:true, reason:plan.notes.join(' · ') });
          break;
        }
        const result = await executeShopTrade(client,config,player,action,{
          getSettings,ledger,allowed:active,automatic:true,
        });
        log({ status:result.status, ok:result.status==='confirmed', note:result.label, reason:result.reason });
        if (result.status !== 'confirmed') break;
        view = result.view;
        traded = true;
        if (attempt === 4) retryAfter = 30;
      }
    } catch (error) { log({ skipped:true, reason:error.message }); }
    if (!active()) continue;
    if (retryAfter) retry.set(id,{ key, at:clock(client)+retryAfter });
    else {
      retry.delete(id);
      if (!ledger.snapshot().counters[key]) ledger.confirm(ledger.reserve({ [key]:1 },{ [key]:1 }));
    }
  }
}

function changesFor(trade) {
  const changes = new Map();
  for (const {id,count} of trade.rewards) changes.set(id,(changes.get(id)??0)+count);
  if (trade.price.count) changes.set(trade.price.id,(changes.get(trade.price.id)??0)-trade.price.count);
  return Object.fromEntries([...changes].filter(([,count])=>count!==0));
}

function observed(d, view) {
  if (d.cycle !== tradeCycle(view) || !view.stock && Object.keys(d.changes).length) return false;
  if (d.operation === 'refresh') {
    if (!whole(view.refreshCount) || view.refreshCount <= d.used) return false;
  } else {
    const row = view.products.find(row=>row.id===d.productId);
    const replaced = d.shop === 'discount' && row?.price && row.rewardKnown &&
      digest([row.price,row.rewards,row.discountPercent]) !== d.offer;
    if (!replaced && !(whole(row?.used) && row.used >= d.used+d.quantity)) return false;
    if (!Object.keys(d.changes).length) return false;
  }
  return Object.entries(d.changes).every(([id, delta]) => {
    const after = stockAmount(view,id);
    if (!whole(after) || !whole(d.balances[id])) return false;
    const change = after-d.balances[id];
    return delta < 0 ? change === delta : change >= delta;
  });
}

function reconcileView(ledger, role, view) {
  const settled = [];
  for (const [key, { id, details }] of pendingTrades(ledger,role,view.shop.id)) {
    if (!observed(details,view)) continue;
    ledger.confirm({ id });
    ledger.releaseCompletedKey(key);
    settled.push(details.label);
  }
  return settled;
}

export async function reconcileShopTrades(client,config,player,shop,ledger,allowed) {
  const role = roleOf(player), view = await readShopCatalog(client,config,player,shop);
  if (!allowed() || roleOf(player) !== role) throw Error('账号或角色已变化，请重新读取');
  return { confirmed:reconcileView(ledger,role,view) };
}

function receiptMatches(reply, trade) {
  if (reply?.shopItem?.id !== trade.id || !Array.isArray(reply.reward?.asset)) return false;
  const total = rows => {
    const result = new Map();
    for (const row of rows) result.set(row.id, (result.get(row.id) ?? 0)+row.count);
    return JSON.stringify([...result].sort(([a],[b])=>a.localeCompare(b)));
  };
  const assets = reply.reward.asset;
  return assets.every(row=>typeof row?.id==='string' && whole(row.num) && row.num > 0) &&
    total(assets.map(row=>({id:row.id,count:row.num}))) === total(trade.rewards);
}

export async function executeShopTrade(client, config, player, input, { getSettings, ledger, allowed, clientInfo, language, automatic = false }) {
  const state = runtime(client), shop = input.shop, role = roleOf(player);
  if (state.inFlight) throw Error('已有商店操作正在核对');
  const saved = getSettings();
  const sweeping = automatic && shop !== 'discount';
  const policyOf = settings => JSON.stringify([settings.resources,settings.discountShop,settings.ads,settings.schedule.shop,
    sweeping ? settings.shopSweep?.[shop] : null]);
  const policy = policyOf(saved);
  const current = () => allowed() && client.connected !== false && roleOf(player) === role
    && policyOf(getSettings()) === policy;
  const operation = input.operation, id = operation === 'refresh' ? 0 : input.id, quantity = operation === 'refresh' ? 1 : input.quantity;
  const quote = automatic ? input : state.tokens.get(input.quote);
  if (!quote || quote.role !== role || quote.shop !== shop || quote.operation !== operation || quote.id !== id
    || !automatic && quote.until <= Date.now()) throw Error('购买或更新报价已失效，请重新读取');
  state.inFlight = true;
  let ticket, request, quotaKey, adGrant;
  try {
    let view = await readShopCatalog(client,config,player,shop);
    if (!current()) throw Error('账号或设置已变化');
    let trade = makeTrade(view,player,operation,id,quantity);
    const validate = () => {
      if (!current() || quoteMatch(view,trade) !== quote.fingerprint) throw Error('价格、限购或货架已变化，请重新读取');
      const reason = budgetIssue(view,player,trade,saved,ledger,automatic);
      if (reason) throw Error(reason);
      if (automatic && operation === 'refresh' && trade.price.count !== 0) throw Error('自动规则只使用免费刷新');
      return sweeping ? sweepReservation(view,role,trade,saved,ledger) : null;
    };
    let sweep = validate();
    if (trade.dan > 0) {
      const league = await read(client,'LeagueInfo');
      const playerId = exactAutomationId(league?.mine?.playerId);
      if ((playerId && playerId !== exactAutomationId(player.playerId)) || !whole(league?.dan) || league.dan < trade.dan)
        throw Error('当前积分赛段位未满足购买条件');
    }
    if (shop === 'ad') {
      adGrant = await adAccess(client,config.tables,{player,clientInfo,language,getSettings,ledger});
      if (adGrant.reason) throw Error(adGrant.reason);
      const target = 'shop:'+id;
      const slot = takeAdSlot(client,adGrant,{target});
      if (!slot || !await prepareAd(client,adGrant,{type:2,id},current))
        throw Error('广告授权尚未完成，未购买商品');
      view = await readShopCatalog(client,config,player,shop);
      trade = makeTrade(view,player,operation,id,quantity);
      sweep = validate();
    }
    const changes = changesFor(trade), balances = {};
    for (const resource of Object.keys(changes)) {
      const value = stockAmount(view,resource);
      if (!whole(value)) throw Error('交易相关货币或奖励库存未同步');
      balances[resource] = value;
    }
    const label = view.shop.name + '商店 · ' + (operation === 'refresh' ? '刷新货架'
      : trade.rewards.map(row=>row.name+' ×'+row.count).join('、'));
    const details = { kind:'shopTrade', role, shop, operation, productId:id, cycle:tradeCycle(view), resetAt:view.nextRefreshTime,
      used:trade.used, quantity, price:trade.price, offer:trade.offer, changes, balances,label,at:view.checkedAt };
    quotaKey = 'shop-trade:'+role+':'+shop+':'+details.cycle+':'+operation+':'+id;
    const diamonds = trade.price.id === 'RUBY' ? trade.price.count : 0;
    const counters = { ...sweep?.counters, ...(diamonds ? { diamonds, ...(automatic && !sweeping ? {discountShopDiamonds:diamonds} : {}) } : {}) };
    if (automatic && quote.fallback) counters.discountFallback = 1;
    ticket = ledger.reserve(counters,{...sweep?.limits,diamonds:saved.resources.diamondDailyLimit,discountShopDiamonds:saved.discountShop?.dailyDiamondLimit,discountFallback:1},
      {},{uniqueKey:quotaKey,details});
    // 底层可能多次调用校验。发送前只读授权，货架令牌在发送结束时一次作废。
    const beforeSend = () => current() && (!adGrant || adAccessValid(adGrant))
      && clock(client) < expiry(view) && ledger.snapshot().day === ticket.day;
    let reply;
    if (operation === 'refresh') {
      request = 'DiscountShopRefreshRequest';
      reply = await client.request(request,{},'DiscountShopResponse',8000,{beforeSend});
    } else if (shop === 'discount') {
      request = 'DiscountShopBuyRequest';
      reply = rewardData(await client.request(request,{id},'DiscountShopBuyResponse',8000,{beforeSend}));
    } else {
      request = shop === 'ad' ? 'GotAdvRewardRequest' : 'BuyShopProductRequest';
      await client.sendWatch(request,shop==='ad'?{id}:{type:view.shop.type,id,num:quantity},{window:600,beforeSend});
    }
    if (!current()) throw Error('连接或账号已变化，等待交易结果核对');
    let after;
    if (!(operation === 'buy' && shop === 'discount' && receiptMatches(reply,trade))) {
      after = await readShopCatalog(client,config,player,shop);
      if (!current() || !observed(details,after)) throw Error('服务器商品、奖励或扣款尚未同时确认');
    }
    ledger.confirm(ticket);
    try { ledger.releaseCompletedKey(quotaKey); } catch { /* 确认的用量已入账。 */ }
    return sweeping ? { status:'confirmed',label,view:after } : { status:'confirmed',label };
  } catch (error) {
    if (!ticket) throw error;
    if (error.notSent || error.prompt && error.request === request) {
      ledger.cancel(ticket);
      if (shop === 'ad' && isAdNotFinished(error)) coolAd(client,'shop:'+id);
      return { status:'rejected',reason:error.message };
    }
    return { status:'pending',reason:error.message };
  } finally {
    if (ticket) for (const [key, row] of state.tokens) if (row.shop === shop) state.tokens.delete(key);
    state.inFlight = false;
  }
}

export function planDiscountShop(view, player, settings, ledger) {
  const skip = reason => ({ actions:[], notes:[reason] });
  const p = settings.discountShop;
  if (!p.enabled || !settings.schedule.shop) return skip('折扣店自动规则未开启');
  if (!p.rules.length) return skip('请先设置折扣商品购买规则');
  const role = roleOf(player), matchKey = 'shop-match:'+role+':'+dayOf(view.checkedAt);
  const matched = view.products.filter(row=>row.rewards.some(asset=>p.rules.some(rule=>rule.id===asset.id &&
    (rule.maxPercent !== null && row.discountPercent !== null && row.discountPercent <= rule.maxPercent ||
      rule.maxDiamonds !== null && row.price && row.price.count <= rule.maxDiamonds))));
  const picked = matched.filter(row=>!row.soldOut);
  let fallback = false;
  if (!matched.length && p.fallbackCheapest && view.refresh?.lastFreeShelf && !ledger.hasKey(matchKey)
    && !ledger.snapshot().counters.discountFallback) {
    const cheapest = view.products.filter(row=>row.price && !row.soldOut).sort((a,b)=>a.price.count-b.price.count||a.id-b.id)[0];
    if (cheapest) { fallback = true; picked.push(cheapest); }
  }
  const choices = picked.sort((a,b)=>(a.price?.count??Infinity)-(b.price?.count??Infinity)).map(row=>({operation:'buy',id:row.id}));
  if (!choices.length && !matched.length && p.freeRefresh && view.refresh?.cost === 0 && view.refresh.remaining)
    choices.push({operation:'refresh',id:0});
  const notes = [];
  for (const choice of choices) {
    try {
      const trade = makeTrade(view,player,choice.operation,choice.id,1), reason = budgetIssue(view,player,trade,settings,ledger,true);
      if (reason) { notes.push(reason); continue; }
      const label = trade.operation === 'refresh' ? '免费刷新折扣货架'
        : (fallback?'兜底购买 ':'购买 ')+trade.rewards.map(row=>row.name+' ×'+row.count).join('、');
      return { actions:[{ ...choice, role, shop:'discount', quantity:1, fingerprint:quoteMatch(view,trade),fallback,label,
        costs:trade.price.count ? [{ id:trade.price.id,num:trade.price.count }] : [] }],notes,matchKey,matched:matched.length>0 };
    } catch (error) { notes.push(error.message); }
  }
  return { actions:[], notes:notes.length?notes:[matched.length?'符合规则的商品已售罄':view.refresh?.reason||'没有符合规则的折扣商品'],
    matchKey,matched:matched.length>0 };
}

export async function runDiscountShop(client,config,player,{getSettings,ledger,allowed,report}) {
  const settings = getSettings(), role = roleOf(player);
  if (!allowed() || !settings.discountShop?.enabled || !settings.schedule.shop) return;
  const view = await readShopCatalog(client,config,player,'discount');
  if (!allowed() || getSettings() !== settings || roleOf(player) !== role) return;
  const confirmed = reconcileView(ledger,role,view);
  for (const label of confirmed) report({ label, status:'confirmed',ok:true,note:'已核对前次交易' });
  const plan = planDiscountShop(view,player,settings,ledger), step = plan.actions[0];
  if (plan.matched && !ledger.hasKey(plan.matchKey))
    ledger.confirm(ledger.reserve({}, {}, {}, { uniqueKey:plan.matchKey,details:{kind:'discountMatch'} }));
  if (!step) { report({ label:'折扣店自动购买', skipped:true, reason:plan.notes[0] }); return; }
  const result = await executeShopTrade(client,config,player,step,{getSettings,ledger,allowed,automatic:true});
  report({ label:step.label, ...result, ok:result.status === 'confirmed' });
}
