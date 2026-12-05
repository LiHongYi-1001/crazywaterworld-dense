import { createHash } from 'node:crypto';
import path from 'node:path';
import { exactAutomationId } from './automation-policy.mjs';
import { readLedgerJson, scopedBusinessFile, writeLedgerJson } from './business-ledger-store.mjs';
import { tenantLayout } from './tenant-data.mjs';

const base = [
  ['GOLD', '金币', '通用资源'], ['RUBY', '钻石', '通用资源'], ['EXP', '经验', '通用资源'],
  ['加速器', '加速器', '通用资源'],
  ['种子', '种子', '联盟资源'], ['汽油', '汽油', '联盟资源'], ['公会科技点', '科技点', '联盟资源'],
  ['英雄经验', '英雄经验', '成长资源', '经验与强化'], ['宠物经验', '海兽经验', '成长资源', '经验与强化'],
  ['精铁', '装备强化材料（精铁）', '成长资源', '经验与强化'],
];
const groupByType = {
  英雄万能碎片: '万能碎片', 藏品万能碎片: '万能碎片', 装备材料: '装备各品阶材料', 宠物基因: '海兽各品阶基因',
};
const DAY_MS = 86400000, BEIJING_OFFSET_MS = 28800000;
const dayOf = now => new Date(now + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
const digest = value => createHash('sha256').update(value).digest('hex');
const validAmount = n => Number.isSafeInteger(n) && n >= 0;
const itemIds = new Set(base.slice(3).map(([id]) => id));
const spendResources = new Set(['RUBY', '加速器']);
const accelerationNames = new Map([
  ['FarmSpeedUpRequest', '农田催熟'], ['SpeedUpFactoryProduceRequest', '工厂生产加速'],
  ['SpeedMakeEquipRequest', '装备锻造加速'],
  ['SpeedUpUpgradeBuildingRequest', '建筑加速'], ['SpeedUpShipRequest', '贸易船加速'],
  ['SpeedUpRepairRequest', '舰队维修加速'], ['SpeedUpFleetRequest', '舰队行军加速'],
]);
const spendHintMs = 15000;
const homeStaminaRequest = 'DualCombineBuyStaminaRequest';
const homeStaminaLabel = '购买家园体力';

export function dailyResourceCatalog(config) {
  const result = base.map(([id, name, category, group]) => ({id, name, category, group}));
  for (const item of config?.tables?.ItemCfg?.data ?? []) {
    if (typeof item.id !== 'string' || itemIds.has(item.id)) continue;
    const group = Object.hasOwn(groupByType,item.type) ? groupByType[item.type] : /万能.*碎片/.test(item.id) ? '万能碎片' : null;
    if (group) result.push({id:item.id, name:config.materialName?.(item.id) || item.id, category:'成长资源', group});
  }
  return [...new Map(result.map(row=>[row.id,row])).values()];
}

function amount(value) {
  if (validAmount(value)) return value;
  if (!Number.isInteger(value?.low) || !Number.isInteger(value?.high)) return null;
  const bits = (BigInt(value.high) << 32n) + BigInt(value.low >>> 0);
  const n = value.unsigned ? BigInt.asUintN(64,bits) : bits;
  return n >= 0n && n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null;
}

function roleKey(account, player) {
  const world = exactAutomationId(player?.worldId), id = exactAutomationId(player?.playerId);
  return world && id ? digest(account) + ':' + digest(world + ':' + id) : null;
}

function labelDiamondSpending(entries, player, readDebits) {
  const times = entries.filter(entry => !entry.label).map(entry => entry.at);
  const world = exactAutomationId(player?.worldId), actor = exactAutomationId(player?.playerId);
  if (!times.length || !readDebits || !world || !actor) return entries;
  let debits;
  try { debits = readDebits(Math.min(...times),Math.max(...times)); }
  catch { return entries; }
  const matches = new Map();
  for (const debit of debits) {
    const { phase, business, reservedAt, observedAt, worldId, playerId } = debit;
    if (phase !== 'confirmed' || !business || exactAutomationId(worldId) !== world ||
        exactAutomationId(playerId) !== actor || !validAmount(reservedAt) || !validAmount(observedAt)) continue;
    const proof = diamondSpendProof(debit);
    if (!proof) continue;
    const candidates = entries.filter(entry => entry.used === proof.used && entry.at >= reservedAt &&
      entry.at <= observedAt && entry.at - reservedAt <= spendHintMs &&
      (proof.balanceAfter == null || proof.balanceAfter === entry.balance));
    for (const entry of candidates) {
      // 一条凭据只关联一笔余额变动。同额的多笔扣款无法唯一对应时保留待核对。
      const unique = candidates.length === 1 && !matches.has(entry);
      matches.set(entry, unique ? proof.label : null);
    }
  }
  return entries.map(entry => !entry.label && matches.get(entry) ? {...entry,label:matches.get(entry)} : entry);
}

function diamondSpendProof({business,kind,uniqueKey,reservedCounters,settledCounters,reservedAt,observedAt}) {
  const label = business.request === homeStaminaRequest ? homeStaminaLabel : business.label ?? business.action;
  const actual = business.actualCost;
  if (actual?.id === 'RUBY' && validAmount(actual.count) && actual.count > 0)
    return {used:actual.count,balanceAfter:business.balanceAfter,label};
  const quoted = business.quotedCost;
  if (actual || quoted?.id !== 'RUBY' || !validAmount(quoted.count) || quoted.count === 0) return null;
  const used = quoted.count;
  const shopReceipt = kind === 'shopTrade' && business.shop === 'discount' && business.action === '购买' &&
    business.request === 'DiscountShopBuyRequest' && business.evidence === '服务器购买回执';
  const confirmedAction = shopReceipt ||
    business.request === 'SnapStartMatchmakingRequest' && business.evidence === '钻石匹配已生效' ||
    kind === 'limitedBossSpeed' && business.request === 'SpeedUpFleetRequest' && business.evidence === '入侵首领行军加速已生效';
  if (confirmedAction && validAmount(business.balanceBefore) && business.balanceBefore >= used)
    return {used,balanceAfter:business.balanceBefore-used,label};

  if (reservedCounters?.diamonds !== used || settledCounters?.diamonds !== used) return null;
  // 旧折扣店流水只保存了成功收据。用收据完成前的唯一一笔等额真实扣款核对。
  if (shopReceipt && business.balanceBefore == null && observedAt-reservedAt <= spendHintMs)
    return {used,label};
  // 旧锻造和建队入口在精确核对扣款后才结案。
  if (kind === 'baseSpend' && business.request === 'SpeedMakeEquipRequest' && uniqueKey?.startsWith('forgeSpeed:'))
    return {used,label:'装备锻造加速'};
  if (kind === 'seasonTeamCreate' && business.action === 'seasonTeamCreate' && uniqueKey?.startsWith('season-team-create:'))
    return {used,label:'赛季 · 创建战队'};
  return null;
}

export function createDailyResourceStats(file, { now = Date.now } = {}) {
  if (!tenantLayout(path.dirname(file))) return resourceStats(file,now);
  const owners = new Map();
  const scoped = account => {
    const target = scopedBusinessFile(file,{account});
    if (!owners.has(target)) owners.set(target,resourceStats(target,now));
    return owners.get(target);
  };
  return {
    noteSent(account,...args) { return scoped(account).noteSent(account,...args); },
    observe(account,...args) { return scoped(account).observe(account,...args); },
    view(account,...args) { return scoped(account).view(account,...args); },
    flush() { for (const stats of owners.values()) stats.flush(); },
    prepareTransfer(owner) {
      const target=scopedBusinessFile(file,{owner});
      owners.get(target)?.flushForTransfer();
    },
    reloadAfterTransfer(owner) {
      const target=scopedBusinessFile(file,{owner});
      owners.get(target)?.reload();
    },
    close() { for (const stats of owners.values()) stats.close(); owners.clear(); },
  };
}

function resourceStats(file, now) {
  let data = {};
  let warning = '';
  try {
    const saved = readLedgerJson(file, { version:1, roles:{} });
    if (saved?.version !== 1 || !saved.roles || typeof saved.roles !== 'object' || Array.isArray(saved.roles)) throw Error('格式无效');
    if (Object.values(saved.roles).some(record => typeof record?.day!=='string'||!validAmount(record.startedAt)||!validAmount(record.updatedAt)||
      !validAmount(record.segments)||!record.rows||typeof record.rows!=='object'||Array.isArray(record.rows)||
      Object.values(record.rows).some(row=>!validAmount(row?.balance)||!validAmount(row?.increase)||!validAmount(row?.decrease)))) throw Error('统计记录无效');
    data = saved.roles;
  } catch (error) {
    if (error.code !== 'ENOENT') warning = '历史统计文件读取失败，本次只在内存中记录';
  }
  const connections = new WeakMap();
  let timer = null, expiryTimer = null, dirty = false;
  function discardOldSpending() {
    const day = dayOf(now());
    for (const record of Object.values(data)) {
      if (record.day < day && record.spending) {
        delete record.spending;
        dirty = true;
      }
    }
  }
  function flush() {
    if (timer) clearTimeout(timer); timer = null;
    discardOldSpending();
    if (!dirty || warning.startsWith('历史')) return;
    try {
      writeLedgerJson(file,{version:1,roles:data});dirty=false;warning='';
    } catch { warning='今日统计暂未保存到磁盘'; }
  }
  function changed() {
    dirty=true;
    if (!timer && !warning.startsWith('历史')) {timer=setTimeout(flush,1000);timer.unref?.();}
  }
  function scheduleSpendingExpiry() {
    if (expiryTimer || !Object.values(data).some(record => record.spending)) return;
    const delay = DAY_MS - ((now() + BEIJING_OFFSET_MS) % DAY_MS);
    expiryTimer = setTimeout(() => {
      expiryTimer = null;
      flush();
      scheduleSpendingExpiry();
    }, delay);
    expiryTimer.unref?.();
  }
  discardOldSpending();
  if (dirty) changed();
  scheduleSpendingExpiry();

  function connectionState(account, player, connection, now) {
    const scope=roleKey(account,player);
    if(!scope)return;
    const day=dayOf(now);
    let state=connections.get(connection);
    if(state?.day!==day||state.scope!==scope){
      state={scope,day,values:new Map(),level:null,started:false,catalog:null,config:null,spendHints:[]};connections.set(connection,state);
    }
    return state;
  }

  function noteSent(account, player, connection, name, body, at, diamondCost) {
    const acceleration = accelerationNames.get(name);
    const speed = body?.param ?? body?.speedUp;
    const paidTrial = name === 'TrialRaidBuySweepRequest' && body?.useAdvCard === false;
    const paidGold = name === 'ClickGoldRequest' && body?.free === false;
    const paidStamina = name === homeStaminaRequest && body?.isDailyFree === false;
    const label = acceleration ?? (paidTrial ? '试炼钻石扫荡' : paidGold ? '付费点金' : paidStamina ? homeStaminaLabel : null);
    if (!label || (acceleration && ![1, 2].includes(speed?.type))) return;
    const id = speed?.type === 2 ? '加速器' : 'RUBY';
    const used = id === '加速器' ? speed.useNum : diamondCost?.(paidStamina ? name : undefined);
    if (!validAmount(used) || used === 0) return;
    const state = connectionState(account, player, connection, at);
    if (!state) return;
    state.spendHints = state.spendHints.filter(hint => at - hint.at <= spendHintMs);
    state.spendHints.push({ id, used, at, label });
  }

  function recordSpending(record, state, id, used, balance, at) {
    state.spendHints = state.spendHints.filter(hint => at - hint.at <= spendHintMs);
    const matches = state.spendHints.filter(hint => hint.id === id && hint.used === used && hint.at <= at);
    const hint = matches.length === 1 ? matches[0] : null;
    if (matches.length) state.spendHints = state.spendHints.filter(item => !matches.includes(item));
    record.spending ??= {};
    record.spending[id] ??= [];
    record.spending[id].push({ at, used, balance, ...(hint ? { label: hint.label } : {}) });
    scheduleSpendingExpiry();
  }

  function observe(account, player, connection, name, body, config, now) {
    const state=connectionState(account,player,connection,now);
    if(!state)return;
    const {scope,day}=state;
    const values=new Map();
    let level=null;
    if(name==='SCPlayerExpUpdate'||name==='playerBaseline'){
      const exp=amount(body?.exp);
      if(exp===null||!Number.isSafeInteger(body?.level)||body.level<1)return;
      values.set('EXP',exp);level=body.level;
    }else if(name==='AllResourceResponse'||name==='SCUpdateResource'){
      if(!Array.isArray(body?.list))return;
      for(const row of body.list){
        const id=row?.res===3?'GOLD':row?.res===4?'RUBY':null;
        if(!id)continue;
        const n=amount(row.amount);if(n===null||values.has(id))return;
        values.set(id,n);
      }
    }else if(name==='AllItemResponse'||name==='SCUpdateItem'){
      if(!Array.isArray(body?.items))return;
      if(!state.catalog||state.config!==config){state.config=config;state.catalog=new Set(dailyResourceCatalog(config).slice(3).map(row=>row.id));}
      const full=name==='AllItemResponse';
      for(const row of body.items){
        if(typeof row?.itemId!=='string')return;
        if(!state.catalog.has(row.itemId))continue;
        const n=amount(row.num),prior=values.get(row.itemId);
        if(n===null||(!full&&prior!==undefined)||!validAmount(n+(prior??0)))return;
        values.set(row.itemId,n+(prior??0));
      }
      if(full)for(const id of state.catalog)if(!values.has(id))values.set(id,0);
    }else return;
    if(!values.size)return;
    let record=data[scope];
    if(record?.day!==day){
      record={day,startedAt:now,updatedAt:now,segments:0,experienceGap:false,rows:{}};data[scope]=record;
      for(const [key,value] of Object.entries(data))if(value?.day<day)delete data[key];
    }
    let updated=false;
    if(!state.started){record.segments++;state.started=true;updated=true;}
    for(const [id,n] of values){
      let row=Object.hasOwn(record.rows,id)?record.rows[id]:null;
      if(!row){row={increase:0,decrease:0,balance:n};Object.defineProperty(record.rows,id,{value:row,enumerable:true,writable:true,configurable:true});updated=true;}
      const previous=state.values.get(id);
      if(id==='EXP'&&state.level!==null&&level!==state.level){record.experienceGap=true;updated=true;}
      else if(previous!==undefined&&previous!==n){
        const field=n>previous?'increase':'decrease',total=row[field]+Math.abs(n-previous);
        if(validAmount(total))row[field]=total;else row.incomplete=true;
        if (n < previous && spendResources.has(id)) recordSpending(record, state, id, previous - n, n, now);
        updated=true;
      }
      if(id==='EXP')state.level=level;
      state.values.set(id,n);
      if(row.balance!==n){row.balance=n;updated=true;}
    }
    if(updated){record.updatedAt=now;changed();}
  }

  function view(account, player, config, now, readDiamondDebits) {
    const day=dayOf(now),scope=roleKey(account,player);
    const record=scope ? data[scope] : Object.entries(data).filter(([key,r])=>key.startsWith(digest(account)+':')&&r.day===day).map(([,r])=>r).sort((a,b)=>b.updatedAt-a.updatedAt)[0];
    const today=record?.day===day?record:null;
    const spending = id => Array.isArray(today?.spending?.[id]) ? today.spending[id] : [];
    return {day,startedAt:today?.startedAt??null,updatedAt:today?.updatedAt??null,segments:today?.segments??0,experienceGap:today?.experienceGap??false,warning,
      rows:dailyResourceCatalog(config).map(row=>({...row,values:today&&Object.hasOwn(today.rows,row.id)?today.rows[row.id]:null,
        ...(spendResources.has(row.id) ? { spending:row.id === 'RUBY'
          ? labelDiamondSpending(spending(row.id),player,readDiamondDebits) : spending(row.id) } : {})}))};
  }
  return {observe,noteSent,view,flush,
    flushForTransfer(){flush();if(dirty || warning)throw Error('今日资源统计尚未保存，请核对后再移交');},
    reload(){data=readLedgerJson(file,{version:1,roles:{}}).roles;},
    close() { clearTimeout(expiryTimer); expiryTimer = null; flush(); }};
}
