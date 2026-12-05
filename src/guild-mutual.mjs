// 单次与常驻互助共用赠送流水及待确认记录。
import { setTimeout as sleep } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { exactAutomationId, automationWireId } from './automation-policy.mjs';
import { readGuildMembers, readMyGuildAid, claimMyGuildAid, guildAidClaimCount, guildAidSettlement } from './guild.mjs';
import { displayMaterial, guildAidMaterialOptions } from './config.mjs';
import { beijingDay, guildAidGiftLimitKey } from './automation-settings.mjs';
import { readInventoryReservations } from './inventory-reservations.mjs';
import { limitOrUnlimited } from './configured-limits.mjs';
const nowOf = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
const recheckSeconds = 3;
const manualAskIntervalMs = 200;
const valid = n => Number.isSafeInteger(n) && n >= 0;
const identity = player => ({ playerId: exactAutomationId(player?.playerId), guildId: exactAutomationId(player?.guildId), worldId: exactAutomationId(player?.worldId) });
function same(a,b) { return a.playerId === b.playerId && a.guildId === b.guildId && a.worldId === b.worldId; }
function quantity(v) {
  if (valid(v)) return v;
  let n;
  if (typeof v === 'string' && /^\d+$/.test(v)) n = BigInt(v);
  else if (Number.isInteger(v?.low) && Number.isInteger(v?.high)) n = (BigInt(v.high) << 32n) + BigInt(v.low >>> 0);
  return n >= 0n && n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null;
}
export function mutualOptions(input = {}) {
  const target = input.target ?? 20, mode = input.mode ?? 'all', memberIds = input.memberIds ?? [];
  const {giftCount, claimCount} = input;
  const limited = giftCount !== undefined || claimCount !== undefined;
  const askEnabled = limited ? claimCount > 0 : input.askEnabled ?? false;
  const askTarget = input.askTarget ?? 20, askItemId = input.askItemId ?? '';
  const {publishMode = 'full', batchSize = 3, scanSeconds = recheckSeconds, timeoutMinutes = 30} = input;
  if (!['full','batch'].includes(publishMode) || !Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 20)
    throw new Error('求助发起方式或每批条数无效');
  if (!Number.isSafeInteger(scanSeconds) || scanSeconds < 1 || scanSeconds > 3600 ||
      !Number.isSafeInteger(timeoutMinutes) || timeoutMinutes < 1 || timeoutMinutes > 1440)
    throw new Error('单次互助的扫描间隔或超时时间无效');
  if (!Number.isSafeInteger(target) || target < 0 || target > 20) throw new Error('今日赠送目标请输入0–20；0表示不赠送');
  if (!['all','selected'].includes(mode) || !Array.isArray(memberIds) || memberIds.length > 100 || new Set(memberIds).size !== memberIds.length || memberIds.some(id => typeof id !== 'string' || exactAutomationId(id) !== id)) throw new Error('请选择有效的盟友范围');
  if (target > 0 && mode === 'selected' && !memberIds.length) throw new Error('指定盟友模式至少选择一位盟友');
  if (typeof askEnabled !== 'boolean' || !Number.isSafeInteger(askTarget) || askTarget < 0 || askTarget > 20 || typeof askItemId !== 'string' || askItemId.length > 120 || (askEnabled && !askItemId)) throw new Error('请选择求助材料，并填写0–20之间的今日求助目标');
  if (limited) {
    if (![giftCount, claimCount].every(count => valid(count) && count <= 20)) throw new Error('本次赠送和领取数量须为 0–20 的整数');
    if (giftCount === 0 && claimCount === 0) throw new Error('请至少设置一种大于 0 的赠送或领取数量');
    if (mode !== 'selected' || memberIds.length !== 1 || !askItemId) throw new Error('请选定一位本盟盟友和一种互助物品');
  }
  const keepStock=input.keepStock??0, allowedItems=input.allowedItems??[], blockedItems=input.blockedItems??[], continuous=input.continuous??false;
  const blockedMemberIds=input.blockedMemberIds??[], nameIncludes=input.nameIncludes??[], nameExcludes=input.nameExcludes??[];
  if(!Array.isArray(blockedMemberIds)||blockedMemberIds.some(id=>typeof id!=='string'||exactAutomationId(id)!==id)||[nameIncludes,nameExcludes].some(a=>!Array.isArray(a)||a.length>100||a.some(v=>typeof v!=='string'||!v.trim()||v.length>40)))throw new Error('互助对象过滤无效');
  if(!valid(keepStock) || typeof continuous!=='boolean' || [allowedItems,blockedItems].some(list=>!Array.isArray(list)||list.length>300||new Set(list).size!==list.length||list.some(v=>typeof v!=='string'||!v||v.length>120)))throw new Error('互助保留量或材料名单无效');
  return { target, mode, memberIds: mode === 'selected' ? [...memberIds] : [], askEnabled, askTarget, askItemId, keepStock, allowedItems:[...allowedItems], blockedItems:[...blockedItems], blockedMemberIds:[...blockedMemberIds],nameIncludes:[...nameIncludes],nameExcludes:[...nameExcludes],continuous,
    scanSeconds, timeoutMinutes, ...(limited && {giftCount, claimCount, publishMode, batchSize}) };
}

export function configuredSingleGuildMutual(config, player, settings) {
  const {memberId, itemId, giftCount, claimCount, publishMode, batchSize, scanSeconds, timeoutMinutes} = settings;
  if (!memberId || memberId === exactAutomationId(player?.playerId)) throw new Error('请在单次互赠中选定一位本盟盟友');
  if (!itemId) throw new Error('请在单次互赠中选定一种互助物品');
  if (!guildHelpMaterialChoice(config, player).materials.some(row => row.id === itemId))
    throw new Error('所选物品在当前赛季不可求助，请重新选择');
  return mutualOptions({mode:'selected', memberIds:[memberId], askItemId:itemId, giftCount, claimCount, publishMode, batchSize, scanSeconds, timeoutMinutes});
}

export function guildAidSeason(player) {
  const world = exactAutomationId(player?.worldId);
  return world ? Number(BigInt(world) / 1000000n % 1000n) : 0;
}

export function guildHelpMaterialChoice(config,player) {
  const season = guildAidSeason(player);
  const cfg=config?.tables?.GuildHelpCfg?.data;
  if (!season || !Array.isArray(cfg) || !cfg.length) throw new Error('联盟互助材料或赛季未确认');
  const materials = guildAidMaterialOptions(config).filter(row => row.season <= season)
    .map(({value,label,group}) => ({id:value, name:label, group}));
  const current=[...new Set(cfg.filter(r=>r.season===season).map(r=>r.id))];
  return {season,materials,recommended:current.length===1?current[0]:null,reason:current.length===1?'当前赛季材料已确认':'当前赛季未能唯一确定推荐材料，请手动选择'};
}
const helpMaterials=(config,player)=>guildHelpMaterialChoice(config,player).materials;
function guildAidDailyLimit(config) {
  const limit = config?.tables?.GuildParamCfg?.data?.find(row => row.paramName === '每日求助次数上限')?.paramValue;
  return valid(limit) && limit > 0 ? limit : null;
}

export async function readGuildAidCounter(client, config) {
  const limit = guildAidDailyLimit(config);
  if (limit === null) return {askUsed:null,askLimit:null,askReason:'游戏每日求助上限未确认'};
  try {
    const reply=await client.request('CounterInfoRequest',{},'CounterInfoResponse');
    if (!Array.isArray(reply.counters)) throw new Error('求助计数未完整返回');
    const matches=reply.counters.filter(r=>r.type==='DAILY_GUILD_AID');
    const used=matches.length===0?0:matches.length===1?quantity(matches[0].num):null;
    if (!valid(used)) throw new Error('今日发起求助计数无效或重复');
    return {askUsed:used,askLimit:limit,askReason:''};
  } catch(error) {return {askUsed:null,askLimit:limit,askReason:error.message};}
}

async function readOwnAskState(client, config, player, actor) {
  const epoch = client.connectionEpoch;
  const [ownRequests, counter] = await Promise.all([
    readMyGuildAid(client, config, player, actor.guildId),
    readGuildAidCounter(client, config),
  ]);
  if (!client.connected || client.connectionEpoch !== epoch || !same(actor, identity(player))) {
    throw new Error('角色、联盟或连接已变化，互助已停止');
  }
  const now = nowOf(client);
  return { ...actor, now, day: beijingDay(now * 1000), ownRequests, ownRead:true,
    ready: ownRequests.filter(row => row.ready).map(row => row.id), ...counter };
}

export async function readMutualOptions(client,config,player) {
  const actor=identity(player),members=await readGuildMembers(client,config,player);
  if(members.state!=='member')throw new Error(members.reason||'无法读取盟友');
  const counter=await readGuildAidCounter(client,config);
  if(!same(actor,identity(player)))throw new Error('联盟已变化，请重新读取');
  return {...members,...guildHelpMaterialChoice(config,player),...counter};
}

export async function readMutualAid(client, config, player, options) {
  const actor = identity(player), epoch = client.connectionEpoch, day = beijingDay(nowOf(client) * 1000);
  if (Object.values(actor).some(v => !v)) throw new Error('角色、区服或联盟身份未确认');
  const giftsEnabled = options.target > 0 || options.giftShareLimit != null;
  const readGifts = !options.continuous || giftsEnabled;
  const ownRead = !options.continuous || options.claimEnabled || options.askEnabled;
  const members = readGifts ? await readGuildMembers(client, config, player) : {state:'member', members:[]};
  if (members.state !== 'member') throw new Error(members.reason || '当前无法读取盟友');
  const [asks, bag, ownAid, counter] = await Promise.all([
    readGifts ? client.request('GuildAidListRequest', { type:0 }, 'GuildAidListResponse') : {askItems:[]},
    readGifts ? client.request('AllItemRequest', {}, 'AllItemResponse') : {items:[]},
    ownRead ? readMyGuildAid(client, config, player, actor.guildId) : [],
    options.askEnabled ? readGuildAidCounter(client,config) : {askUsed:null,askLimit:null,askReason:''},
  ]);
  if (client.connectionEpoch !== epoch || !same(actor, identity(player))) throw new Error('角色、联盟或连接已变化，互助已停止');
  const now = nowOf(client);
  if (![asks.askItems,bag.items].every(Array.isArray)) throw new Error('求助或库存状态未完整返回');
  const roster = new Map(members.members.map(row => [row.id,row]));
  const selected = new Set(options.memberIds);
  const staleMembers = giftsEnabled && options.mode === 'selected' && options.memberIds.some(id => !roster.has(id));
  if (staleMembers && !options.continuous) throw new Error('所选盟友已不在当前可互助名单，请重新选择');
  const stock = new Map();
  for (const item of bag.items) {
    if (typeof item.itemId !== 'string') continue;
    const n = quantity(item.num), before = stock.get(item.itemId) ?? 0;
    stock.set(item.itemId, n == null || stock.get(item.itemId) === null || !valid(before+n) ? null : before+n);
  }
  const allowed = new Set(readGifts || options.askEnabled ? helpMaterials(config,player).map(r=>r.id) : []);
  if ((options.askEnabled || options.giftCount !== undefined) && (!options.continuous || options.askItemId) && !allowed.has(options.askItemId))
    throw new Error('所选材料不在当前赛季允许的联盟求助范围内');
  const ids = new Set(), requests = [], candidates = [];
  for (const row of asks.askItems) {
    const id = exactAutomationId(row.reqId), memberId = exactAutomationId(row.asker?.playerId);
    if (!id || !memberId || ids.has(id)) throw new Error('求助标识无效或重复，停止赠送'); ids.add(id);
    if (memberId === actor.playerId || !roster.has(memberId) || !valid(row.endTime) || row.endTime <= now || !allowed.has(row.reqItemId)) continue;
    if (staleMembers || (options.mode === 'selected' && !selected.has(memberId))) continue;
    const name=roster.get(memberId).name;
    const searchable = options.continuous ? name.toLocaleLowerCase() : name;
    const matchesName = term => searchable.includes(options.continuous ? term.toLocaleLowerCase() : term);
    if (options.blockedMemberIds.includes(memberId) || options.nameExcludes.some(matchesName) || (options.nameIncludes.length && !options.nameIncludes.some(matchesName))) continue;
    if (!options.continuous && (options.askEnabled || options.giftCount !== undefined) && row.reqItemId !== options.askItemId) continue;
    if(options.blockedItems.includes(row.reqItemId) || (options.allowedItems.length && !options.allowedItems.includes(row.reqItemId)))continue;
    const request = { id, memberId, name:roster.get(memberId).name, itemId:row.reqItemId, material:displayMaterial(config,row.reqItemId), endTime:row.endTime, askTime:valid(row.askTime)?row.askTime:0 };
    requests.push(request);
    if (stock.get(row.reqItemId) >= 1 + options.keepStock) candidates.push({...request,stockBefore:stock.get(row.reqItemId)});
  }
  candidates.sort((a,b)=>a.askTime-b.askTime || a.id.localeCompare(b.id));
  const ownRequests = ownAid.map(({ id, itemId, ready, endTime }) => ({ id, itemId, ready, endTime }));
  const ready = ownRequests.filter(row => row.ready).map(row => row.id);
  const shareMemberNames = options.giftShareLimit != null
    ? Object.fromEntries(options.memberIds.filter(id => roster.has(id)).map(id => [id, roster.get(id).name]))
    : null;
  return { ...actor, now, day, requests, candidates, ready, ownRequests, ownRead, liveIds:readGifts ? [...ids] : null, shareMemberNames, ...counter,
    reason:staleMembers ? '所选盟友已不在当前可互助名单，请重新选择' :
      requests.length ? '符合范围的求助暂时缺少库存材料' : '当前没有符合盟友范围的有效求助' };
}

function matching(record, state) {
  return record.details?.worldId === state.worldId && record.details?.playerId === state.playerId;
}

const aidOperations = ['guildAidAsk', 'guildAidGift', 'guildAidClaim'];
const aidHistoryKinds = [...aidOperations, 'guildAidGiftLimit', 'guildAidRun'];
const readAidHistory = ledger => ledger.keyRecords({ kinds:aidHistoryKinds, prefixes:aidHistoryKinds.map(kind=>kind+':') });

export function recordGuildGiftRejection(ledger, ticket, error) {
  const prompt = [error.message, ...(Array.isArray(error.prompt?.args) ? error.prompt.args : [])].join(' ');
  const dailyLimit = !/对方|该盟友|该成员|接收|领取|求助次数|请求频率/.test(prompt) &&
    /(?:赠送|援助|帮助|互助)(?:的)?(?:次数|数量|额度).{0,12}(?:上限|已满|用完|用尽|耗尽)|(?:今日|当日|每日).{0,8}(?:赠送|援助|帮助|互助).{0,12}(?:上限|用完|用尽|耗尽)/.test(prompt);
  ledger.rejectGuildAidGift(ticket, dailyLimit);
  return dailyLimit ? '游戏今日赠送已达上限' : '服务器拒绝本条赠送，已跳过：' + error.message;
}

const pastGuildAidAsk = (details, currentDay) => details.kind === 'guildAidAsk'
  && typeof currentDay === 'string' && typeof details.day === 'string'
  && /^\d{4}-\d{2}-\d{2}$/.test(details.day) && details.day < currentDay;

function pendingRecords(records, state) {
  return Object.entries(records).filter(([, record]) => !record.confirmed && matching(record, state)
    && (record.details.kind !== 'guildAidAsk' || !record.expired && !pastGuildAidAsk(record.details, state.day)));
}

function verifiedRecords(pending, state) {
  return pending.filter(([, { details }]) => {
    if (details.kind === 'guildAidClaim') {
      return state.ownRead && details.acknowledged === true && details.guildId === state.guildId &&
        guildAidSettlement(details, state.ownRequests, state.now).complete;
    }
    if (details.kind === 'guildAidAsk') {
      return valid(state.askUsed) && details.day === state.day && state.askUsed >= details.nextCount &&
        state.ownRequests.some(row => row.itemId === details.itemId && !details.beforeIds.includes(row.id));
    }
    // 仅有求助消失无法判断是谁赠送。必须有当前账号的奖励回执。
    return details.kind === 'guildAidGift' && details.acknowledged === true && details.guildId === state.guildId &&
      state.liveIds?.includes(String(details.reqId)) === false;
  });
}

export function reconcileGuildAid(ledger, state, verified = verifiedRecords(pendingRecords(
  ledger.keyRecords({kinds:aidOperations,unconfirmedOnly:true}), state), state)) {
  for (const [key, record] of verified) {
    const d = record.details;
    const details = d.kind === 'guildAidClaim' ? {...d, ids:guildAidSettlement(d, state.ownRequests, state.now).claimedIds} : undefined;
    ledger.resolveKey(key, true, details, {expectedPendingId:record.id});
  }
  for (const [key, record] of Object.entries(ledger.keyRecords({ kinds:['guildAidAsk'],
    details:{ worldId:state.worldId, playerId:state.playerId }, unconfirmedOnly:true }))) {
    if (!record.expired && matching(record, state) && pastGuildAidAsk(record.details, state.day))
      ledger.archiveGuildAidAsk(key, record.id, state.day);
  }
}

export function guildMutualTotals(ledger, player) {
  const {day, counters} = ledger.snapshot({ includeFactoryTasks:false });
  const {guildAidGifts:gifted = 0} = ledger.confirmedCounters();
  const pending = {gifts:0, asks:0, claims:0};
  const actor = identity(player);
  let received = 0;
  const details = actor.worldId && actor.playerId ? { worldId:actor.worldId, playerId:actor.playerId } : {};
  const todayClaims = ledger.keyRecords({ kinds:['guildAidClaim'], details:{ ...details, day } });
  const unresolved = ledger.keyRecords({ kinds:['guildAidAsk','guildAidGift','guildAidClaim'], details, unconfirmedOnly:true });
  for (const record of Object.values({ ...todayClaims, ...unresolved })) {
    if (!matching(record, actor)) continue;
    const {kind, ids, claimedIds = []} = record.details;
    if (kind === 'guildAidGift' && !record.confirmed) pending.gifts++;
    if (kind === 'guildAidAsk' && !record.confirmed && !record.expired && !pastGuildAidAsk(record.details, day)) pending.asks++;
    if (kind === 'guildAidClaim') {
      const confirmed = guildAidClaimCount(record.details, record.confirmed);
      if (record.details.day === day) received += confirmed;
      if (!record.confirmed) pending.claims += Math.max(1, ids.length - claimedIds.length, confirmed - claimedIds.length);
    }
  }
  return { day, gifted, received, pending, dailyUsed:counters.guildAidGifts ?? 0 };
}

const askCounterMismatch = '游戏求助计数与个人求助列表尚未对齐，请刷新求助';
function askKey(state, records) {
  const base = 'guildAidAsk:' + state.worldId + ':' + state.playerId + ':' + state.day + ':' + state.askUsed;
  if (!Object.hasOwn(records, base)) return base;
  // 游戏撤销求助后会回退计数。复用前核对本人列表，保存为独立的新尝试。
  if (!state.ownRead || state.ownRequests.filter(row => row.ready || row.endTime > state.now).length > state.askUsed) return null;
  let key = base;
  for (let attempt = 2; Object.hasOwn(records, key); attempt++) {
    if (!records[key].confirmed) return null;
    key = base + ':' + attempt;
  }
  return key;
}
const giftKey = (state, id) => 'guildAidGift:' + state.worldId + ':' + state.playerId + ':' + id;
const claimKey = (state, ids) => 'guildAidClaim:' + state.worldId + ':' + state.playerId + ':' +
  createHash('sha256').update([...ids].sort().join(',')).digest('hex').slice(0, 32);
const outstandingAsks = (state, itemId) => state.ownRequests.filter(row => row.itemId === itemId && (row.ready || row.endTime > state.now)).length;
export const hasPending = (ledger, state, kind) => pendingRecords(ledger.keyRecords({kinds:[kind],unconfirmedOnly:true}), state)
  .some(([, record]) => record.details.kind === kind);
const previouslyClaimed = (records, state, ids) => Object.values(records).some(record =>
  record.confirmed && matching(record, state) && record.details.kind === 'guildAidClaim' &&
  record.details.ids.some(id => ids.includes(id)));
const sendDay = (client, ledger, day) => beijingDay(nowOf(client) * 1000) === day && ledger.snapshot({includeFactoryTasks:false}).day === day;
const notSent = message => Object.assign(new Error(message), {notSent:true, released:true});

function claimBatchLimit(requests, now, itemId, remaining) {
  // 未过期的求助可能在领取发出前收到回赠，也要计入整批上限。
  const eligible = requests.filter(row => row.ready || row.endTime > now);
  if (eligible.some(row => row.itemId !== itemId)) return '还有其他物品的有效求助，游戏只能整批领取，本次互赠已停止';
  if (eligible.length > remaining) return '共有 ' + eligible.length + ' 条有效求助，超过本次剩余可领的 ' + remaining + ' 件，本次互赠已停止';
  return '';
}

async function claimMutualAid(context, state, allowed, askItemId = '', claimLimit = Infinity) {
  const {client, config, player, ledger} = context;
  if (hasPending(ledger, state, 'guildAidClaim')) {
    return { ok:false, pending:true, reason:'上次领取结果待确认，暂不重复领取' };
  }
  let ticket, key, details, selected = new Set(), received = 0;
  try {
    const enabled = () => allowed() && sendDay(client, ledger, state.day);
    const result = await claimMyGuildAid(client, config, {player, enabled, beforeSend:(ids, _ready, allRequests, candidates) => {
      if (!enabled()) throw notSent('领取前状态已变化');
      if (previouslyClaimed(ledger.keyRecords({kinds:['guildAidClaim']}), state, ids)) throw notSent('求助列表仍含已领取的记录，请刷新后再试');
      if (claimLimit !== Infinity) {
        const reason = claimBatchLimit(allRequests, nowOf(client), askItemId, claimLimit);
        if (reason) throw notSent(reason);
      }
      key = claimKey(state, ids);
      details = {kind:'guildAidClaim', ...identity(player), day:state.day, ids, candidates, ...(context.runKey && {runKey:context.runKey})};
      selected = new Set(allRequests.filter(row => row.itemId === askItemId).map(row => row.id));
      ticket = ledger.reserve({}, {}, {}, {uniqueKey:key, details});
    }, afterSend:receiptItems => {
      details.acknowledged = true;
      if (receiptItems.length) details.receiptItems = receiptItems;
      received = guildAidClaimCount(details, false);
      ledger.updateKeyDetails(key, details);
    }});
    received = result.count;
    if (ticket && result.ok) ledger.resolveKey(key, true, {...details, ids:result.claimedIds}, {expectedPendingId:ticket.id});
    else if (ticket && received) ledger.updateKeyDetails(key, {...details, claimedIds:result.claimedIds});
    const returned = result.receiptItems?.length ? result.receiptItems.find(([id])=>id===askItemId)?.[1] ?? 0
      : result.claimedIds?.filter(id => selected.has(id)).length ?? 0;
    return { ok:result.ok, pending:!result.ok, received, returned, reason:result.label };
  } catch (error) {
    const rejected = error.notSent || (error.prompt && error.request === 'GotMyGuildAidRequest');
    if (ticket && rejected && !details.acknowledged) ledger.cancel(ticket);
    return { ok:false, pending:!!ticket && (!rejected || !!details.acknowledged), received, reason:'领取待核对：' + error.message };
  }
}

export async function manualGuildAidClaim(context) {
  const {client, config, player, ledger, enabled} = context;
  const actor = identity(player), epoch = client.connectionEpoch, day = beijingDay(nowOf(client) * 1000);
  const allowed = () => enabled() && client.connected && client.connectionEpoch === epoch && same(actor, identity(player));
  const ownRequests = await readMyGuildAid(client, config, player, actor.guildId);
  if (!allowed() || !sendDay(client, ledger, day)) throw new Error('领取前状态已变化');
  const state = {...actor, day, now:nowOf(client), ownRequests, ownRead:true};
  reconcileGuildAid(ledger, state);
  const result = await claimMutualAid(context, state, allowed);
  return { ok:result.ok, pending:result.pending, count:result.received ?? 0, label:result.reason };
}

export async function publishMutualAsk(context, options, state, allowed, {
  window = options.continuous ? 400 : manualAskIntervalMs, throwUnsent = false, onConfirmed,
} = {}) {
  const {client, config, player, ledger} = context;
  if (!allowed() || !sendDay(client, ledger, state.day)) return {done:true, reason:'发起求助前状态已变化'};
  const records = ledger.keyRecords({kinds:['guildAidAsk'],prefixes:['guildAidAsk:' + state.worldId + ':' + state.playerId + ':']});
  if (pendingRecords(records, state).some(([,record]) => record.details.kind === 'guildAidAsk')) {
    return {done:true, pending:true, reason:'上次发起求助结果待确认，不重复发布'};
  }
  const key = askKey(state, records);
  if (!key) return {done:true, pending:true, reason:askCounterMismatch};
  // 游戏计数决定可用次数，本地记录占用本次尝试并负责防重。
  const ticket = ledger.reserve({guildAidAsks:1}, {}, {}, {uniqueKey:key, details:{
    kind:'guildAidAsk', ...identity(player), day:state.day, itemId:options.askItemId, nextCount:state.askUsed + 1, beforeIds:state.ownRequests.map(row => row.id),
    ...(context.runKey && {runKey:context.runKey}),
  }});
  const current = () => allowed() && sendDay(client, ledger, state.day);
  let sendError;
  try {
    await client.sendWatch('GuildAidAskRequest', {reqItemId:options.askItemId, type:0}, {
      window, beforeSend:() => {
        if (!current()) throw notSent('求助已取消，未发送');
        return true;
      },
    });
  } catch (error) {
    if (error.notSent || (error.prompt && error.request === 'GuildAidAskRequest')) {
      ledger.cancel(ticket);
      if (throwUnsent) throw error;
      return {done:true, pending:false, reason:'发起求助未完成：' + error.message};
    }
    sendError = error;
  }
  try {
    if (!current()) throw Error('求助确认前状态已变化');
    const after = await readOwnAskState(client, config, player, state);
    if (!current() || after.day !== state.day || after.askUsed !== state.askUsed + 1 || !after.ownRequests.some(row =>
      row.itemId === options.askItemId && (row.ready || row.endTime > after.now) && !state.ownRequests.some(old => old.id === row.id))) {
      throw new Error('计数或新求助记录尚未确认');
    }
    ledger.confirm(ticket);
    onConfirmed?.(after);
    return {published:1, askUsed:after.askUsed, askLimit:state.askLimit,
      reason:'已发起' + displayMaterial(config, options.askItemId) + '求助，游戏今日' + after.askUsed + '/' + state.askLimit + '次'};
  } catch (error) {
    return {done:true, pending:true, reason:'发起求助未完成：' + [sendError?.message, error.message].filter(Boolean).join('。')};
  }
}

async function publishMixedAsks(context, options, state, allowed) {
  let result, published = 0;
  for (let count = 0; count < options.askCount; count++) {
    result = await publishMutualAsk(context, options, state, allowed, {onConfirmed: after => { state = after; }});
    if (!result.published) break;
    published += result.published;
  }
  if (options.askCount === 1 || !published) return result;
  const summary = '已发起 ' + published + ' 条' + displayMaterial(context.config, options.askItemId) + '求助';
  return {...result, published, askUsed:state.askUsed, askLimit:state.askLimit,
    reason:summary + (result.published ? '，游戏今日' + state.askUsed + '/' + state.askLimit + '次' : '。' + result.reason)};
}

async function giftMutualMaterial(context, options, state, chosen, allowed) {
  const {client, ledger} = context;
  const canSend = () => allowed() && sendDay(client, ledger, state.day) && chosen.endTime > nowOf(client);
  if (!canSend()) return {done:true, reason:'赠送前状态或日期已变化，本次结束'};
  if (ledger.hasKey(guildAidGiftLimitKey(state))) return {waiting:true, reason:'游戏今日赠送已达上限'};
  if (hasPending(ledger, state, 'guildAidGift')) return {done:true, pending:true, reason:'前次赠送结果待确认，保留次数，停止新增赠送'};
  const key = giftKey(state, chosen.id);
  const details = {kind:'guildAidGift', ...identity(state), day:state.day, reqId:chosen.id, memberId:chosen.memberId, itemId:chosen.itemId,
    ...(context.runKey && {runKey:context.runKey})};
  const limits = options.giftShareLimit != null ? {} : {guildAidGifts:options.target};
  const ticket = ledger.reserve({guildAidGifts:1}, limits, {}, {uniqueKey:key, details});
  let giftReturned = false;
  try {
    const reply = await client.request('GuildAidHelpRequest', {reqId:[automationWireId(chosen.id)], type:0}, 'GotRewardResponse', 8000, {
      beforeSend:() => {
        if (!canSend()) throw notSent('赠送已取消，未发送');
        return true;
      },
    });
    giftReturned = true;
    if (!Array.isArray(reply?.reward?.asset) || !reply.reward.asset.some(row => typeof row.id === 'string' && quantity(row.num) > 0))
      throw new Error('服务端未返回可确认的互助奖励');
    ledger.updateKeyDetails(key, {...details, acknowledged:true});
    const [after, afterBag] = await Promise.all([client.request('GuildAidListRequest', {type:0}, 'GuildAidListResponse'), client.request('AllItemRequest', {}, 'AllItemResponse')]);
    if (!Array.isArray(after.askItems) || after.askItems.some(row => !exactAutomationId(row.reqId) || exactAutomationId(row.reqId) === chosen.id))
      throw new Error('求助完成状态尚未确认');
    if (!Array.isArray(afterBag.items)) throw new Error('赠送后库存未确认');
    let remaining = 0;
    for (const item of afterBag.items.filter(row => row.itemId === chosen.itemId)) {
      const count = quantity(item.num);
      if (count == null || !valid(remaining + count)) throw new Error('赠送后库存数量无效');
      remaining += count;
    }
    if (remaining > chosen.stockBefore - 1) throw new Error('库存扣减尚未确认');
    ledger.confirm(ticket);
    return {sent:1, reason:'已赠给' + chosen.name + '：' + chosen.material + ' ×1'};
  } catch (error) {
    if (!giftReturned && error.notSent) {
      ledger.cancel(ticket);
      return {waiting:true, reason:'本次赠送未完成：' + error.message + '；稍后重新检查'};
    }
    if (!giftReturned && error.prompt && error.request === 'GuildAidHelpRequest') {
      const reason=recordGuildGiftRejection(ledger,ticket,error);
      return {waiting:true,rejected:!ledger.hasKey(guildAidGiftLimitKey(state)),reason};
    }
    return {done:true, pending:true, reason:'赠送结果未知，已保留1次额度并停止：' + error.message};
  }
}

export function planSingleGuildMutual(context, options, state, progress, {openBatch = true} = {}) {
  const {ledger, config, singleRun, replyToAidFirst} = context;
  const usage = ledger.snapshot({includeFactoryTasks:false}), records = readAidHistory(ledger), pending = pendingRecords(records, state);
  const verified = verifiedRecords(pending, state);
  const unresolved = new Set(pending.filter(row => !verified.includes(row)).map(([, row]) => row.details.kind));
  const totals = singleRun ? singleRun.progress(records, verified) : progress;
  const used = usage.counters.guildAidGifts ?? 0;
  const giftLeft = options.giftCount - totals.sent, claimLeft = options.claimCount - totals.received;
  const outstanding = outstandingAsks(state, options.askItemId);
  const plan = {state, verified, totals};
  const stop = (reason, pending = false) => ({...plan, done:true, pending, reason});
  const choose = (kind, label, chosen) => ({...plan, action:{kind, label,
    costs:chosen ? [{id:chosen.itemId,num:1}] : []}, chosen});
  if (state.day !== usage.day) return stop('游戏和本地额度日期尚未对齐');
  if (!valid(used)) return stop('今日赠送记录异常');
  if (giftLeft <= 0 && claimLeft <= 0) return stop('已达到本次互赠设定数量');

  const giftLimited = Object.hasOwn(records, guildAidGiftLimitKey(state));
  const canGift = giftLeft > 0 && used < options.target && !giftLimited;
  const giftPending = unresolved.has('guildAidGift');
  const chosen = canGift && !giftPending ? state.candidates.find(row => !Object.hasOwn(records, giftKey(state, row.id))) : null;
  if (replyToAidFirst && chosen) return choose('guildAidGift', '向' + chosen.name + '赠送' + chosen.material, chosen);

  if (claimLeft > 0) {
    const issue = claimBatchLimit(state.ownRequests, state.now, options.askItemId, claimLeft);
    if (issue) return stop(issue);
    if (unresolved.has('guildAidClaim')) return stop('上次领取结果待确认，已停止本次互赠', true);
    if (state.ready.length) {
      if (previouslyClaimed(records, state, state.ready)) return stop('求助列表仍含已领取的记录，请刷新后再试');
      return choose('guildAidClaim', '领取已收到的联盟互助材料');
    }
  }

  const known = valid(state.askUsed) && valid(state.askLimit);
  const remainingAsks = claimLeft > 0 && known ? Math.max(0, Math.min(options.askTarget, state.askLimit) - state.askUsed) : 0;
  const toPublish = Math.max(0, Math.min(claimLeft - outstanding, remainingAsks));
  let askThrough = totals.askThrough;
  if (claimLeft > 0 && known) {
    if (unresolved.has('guildAidAsk')) return stop('上次发起求助结果待确认，不重复发布', true);
    if (options.publishMode === 'full' && askThrough == null) {
      askThrough = totals.published + toPublish;
      plan.askThrough = askThrough;
    } else if (options.publishMode === 'batch' && openBatch && totals.published >= (askThrough ?? 0) && !outstanding && toPublish > 0) {
      askThrough = totals.published + Math.min(toPublish, options.batchSize);
      plan.askThrough = askThrough;
    }
    if (toPublish > 0 && totals.published < (askThrough ?? 0)) {
      if (!askKey(state, records)) return stop(askCounterMismatch, true);
      return choose('guildAidAsk', '发起' + displayMaterial(config, options.askItemId) + '求助');
    }
  }

  if (canGift) {
    if (giftPending) return stop('前次赠送结果待确认，保留次数，停止新增赠送', true);
    if (chosen) return choose('guildAidGift', '向' + chosen.name + '赠送' + chosen.material, chosen);
  }
  if (!canGift && claimLeft > 0 && !outstanding && known) {
    if (!remainingAsks) return stop('今日求助额度已用完，本次领取目标还有 ' + claimLeft + ' 份缺少确认记录');
    if (options.publishMode === 'full' && totals.published >= (askThrough ?? 0))
      return stop('本次一次性求助额度已发起，尚有 ' + claimLeft + ' 件未领取');
  }
  if (!canGift && claimLeft <= 0) return stop((giftLimited ? '游戏今日赠送已达上限' : '今日赠送额度已用完') + '，本次已赠送 ' + totals.sent + ' 件');
  const giftWait = state.candidates.length ? '已处理当前可赠送的求助，等待列表刷新' : state.reason;
  const reason = claimLeft > 0 && outstanding ? '等待回赠，本次还需领取 ' + claimLeft + ' 件'
    : claimLeft > 0 && !known ? '等待同步游戏求助计数'
    : canGift ? giftWait
    : '本批求助已结束，下次检查补发';
  return {...plan, waiting:true, reason:replyToAidFirst && canGift && giftWait !== reason ? reason + '；' + giftWait : reason};
}

export async function executeSingleGuildMutualStep(context, options, state, progress, {allowed, openBatch = true} = {}) {
  const plan = planSingleGuildMutual(context, options, state, progress, {openBatch});
  if (!allowed() || !sendDay(context.client, context.ledger, state.day)) return {done:true, reason:'账号、配置或日期已变化'};
  reconcileGuildAid(context.ledger, state, plan.verified);
  if (plan.askThrough !== undefined) {
    if (context.singleRun) context.singleRun.update({askThrough:plan.askThrough});
    else progress.askThrough = plan.askThrough;
  }
  const next = {...(plan.askThrough !== undefined && {startedBatch:true})};
  if (plan.action?.kind === 'guildAidClaim') {
    const claim = await claimMutualAid(context, state, allowed, options.askItemId, options.claimCount - plan.totals.received);
    return {...next, received:claim.received, done:!claim.ok, pending:claim.pending, reason:claim.reason};
  }
  if (plan.action?.kind === 'guildAidAsk') return {...next, ...await publishMutualAsk(context, options, state, allowed)};
  if (plan.action?.kind === 'guildAidGift') return {...next, ...await giftMutualMaterial(context, options, state, plan.chosen, allowed)};
  return {...next, done:plan.done, pending:plan.pending, waiting:plan.waiting, reason:plan.reason};
}

async function legacyMutualStep(context, options, startIdentity, day, signal, exchange) {
  const {client, config, player, ledger, enabled} = context;
  const epoch = client.connectionEpoch;
  const allowed = () => !signal?.aborted && enabled() && client.connected && client.connectionEpoch === epoch && same(startIdentity, identity(player));
  if (!allowed()) throw new Error('账号、连接或联盟已变化');
  let state;
  if (exchange.publishing) {
    exchange.publishing = false;
    const own = await readOwnAskState(client, config, player, startIdentity);
    if (!own.ready.length && !own.askReason && valid(own.askUsed) && valid(own.askLimit)
        && own.askUsed < Math.min(options.askTarget, own.askLimit)) state = own;
  }
  state ??= await readMutualAid(client, config, player, options);
  if (state.day !== day || !sendDay(client, ledger, day)) return {done:true, reason:'已跨日或日期尚未对齐，本次互助结束，请重新开启'};
  reconcileGuildAid(ledger, state);
  let received = 0;
  if (state.ready.length) {
    const claim = await claimMutualAid(context, state, allowed, options.askItemId);
    received = claim.received ?? 0;
    if (!claim.ok) return {done:true, pending:claim.pending, received, reason:claim.reason};
    exchange.received += claim.returned;
    if (!allowed()) return {done:true, received, reason:'账号已暂停，本次互助结束'};
    state = await readMutualAid(client, config, player, options);
  }
  const outstanding = options.askEnabled ? outstandingAsks(state, options.askItemId) : 0;
  if (options.askEnabled) {
    if (state.askReason || !valid(state.askUsed) || !valid(state.askLimit))
      return {done:true, received, reason:'无法确认今日求助次数：' + (state.askReason || '状态未知')};
    if (outstanding) exchange.seen = true;
    const limit = Math.min(options.askTarget, state.askLimit);
    if (hasPending(ledger, state, 'guildAidAsk')) return {done:true, pending:true, received, reason:'上次发起求助结果待确认，不重复发布'};
    if (state.askUsed < limit) {
      if (state.day !== day) return {done:true, received, reason:'发起求助前状态已变化'};
      const result = await publishMutualAsk(context, options, state, allowed);
      if (result.published) {
        exchange.seen = true;
        exchange.publishing = result.askUsed < limit;
      }
      return {...result, received};
    }
  }
  const used = ledger.snapshot({includeFactoryTasks:false}).counters.guildAidGifts ?? 0;
  if (!valid(used)) throw new Error('今日赠送记录异常，未发送材料');
  if (options.target === 0) return {done:true, received, reason:'本次发起/领取检查完成，赠送目标为0'};
  if (hasPending(ledger, state, 'guildAidGift')) return {done:true, pending:true, received, reason:'前次赠送结果待确认，保留次数，停止新增赠送'};
  if (ledger.hasKey(guildAidGiftLimitKey(state))) {
    if (outstanding && exchange.received < exchange.sent) return {received, waiting:true, reason:'游戏今日赠送已达上限，等待领取回赠'};
    return {done:true, received, reason:'游戏今日赠送已达上限'};
  }
  if (used >= options.target) {
    if (outstanding && exchange.received < exchange.sent) return {received, waiting:true,
      reason:'赠送目标已达，等待领取' + (exchange.sent - exchange.received) + '份' + displayMaterial(config, options.askItemId) + '回赠'};
    return {done:true, received, reason:'已达到今日赠送目标' + options.target + '次'};
  }
  if (options.askEnabled && !exchange.seen) return {done:true, received, reason:'今日已不能再发起所选材料求助，且没有该材料的有效求助，请核对后再开启互赠'};
  if (options.askEnabled && !outstanding && exchange.received <= exchange.sent)
    return {done:true, received, reason:'所选材料的求助已领完且不能继续发布，本次互赠结束；保留手头材料'};
  const chosen = state.candidates.find(row => !ledger.hasKey(giftKey(state, row.id)));
  if (!chosen) return {received, waiting:true, reason:(state.candidates.length ? '可赠送的求助已有处理记录，等待列表刷新' : state.reason) + '，' + recheckSeconds + '秒后再检查'};
  if (state.day !== day) return {done:true, received, reason:'赠送前日期已变化，本次结束'};
  return {...await giftMutualMaterial(context, options, state, chosen, allowed), received};
}

async function missingMutualMaterial({client, config, player, ledger}, settings, allowed) {
  const allocation = await readInventoryReservations(client, config, settings, player, ledger, 'guildMutual');
  const reservations = allocation?.reservations;
  for (const [source, needs] of reservations?.needs ?? []) {
    const stock = reservations.bySource.get(source);
    for (const [id, need] of needs) if (allowed.has(id) && (stock?.get(id) ?? 0) < need) return id;
  }
  return '';
}

const mixedKinds = ['guildAidClaim', 'guildAidGift', 'guildAidAsk'];

function mixedGiftShares(options, state, records) {
  const members = [state.playerId, ...options.memberIds].sort();
  const self = members.indexOf(state.playerId);
  const partners = [...members.slice(self + 1), ...members.slice(0, self)];
  const count = partners.length;
  const base = Math.floor(options.giftShareLimit / count);
  const extra = options.giftShareLimit % count;
  // 相同小组按角色排序，从各自下一位开始排。余数按游戏日轮换。
  const rotation = Math.floor(Date.parse(state.day) / 86_400_000) % count;
  const shares = new Map(partners.map((id, index) => [id, {
    limit: Object.hasOwn(options.memberGiftLimits,id)?limitOrUnlimited(options.memberGiftLimits[id])
      : (base + Number((index - rotation + count) % count < extra)),
    sent: 0,
    pending: 0,
  }]));
  for (const record of Object.values(records)) {
    const details = record.details;
    if (details?.kind !== 'guildAidGift' || details.day !== state.day ||
        details.guildId !== state.guildId || !matching(record, state)) continue;
    const share = shares.get(details.memberId);
    if (!share) continue;
    if (record.confirmed) share.sent++;
    else share.pending++;
  }
  return shares;
}

async function planAutomaticMutual(context, preferences, manualRunning, stages = new Set(mixedKinds), excluded = new Set()) {
  const {client, config, player, ledger} = context;
  const settings = preferences?.guildMutual;
  const notes = [];
  if (!settings?.enabled) return {notes:['常驻联盟互助未启用']};
  if (manualRunning()) return {notes:['单次互助运行中，常驻等待']};

  const exchange = settings.mutualMode === 'exchange';
  const canGift = stages.has('guildAidGift') && settings.giftEnabled;
  const memberIds = (settings.memberIds ?? []).filter(id => id !== exactAutomationId(player?.playerId));
  const memberGiftLimits = settings.memberGiftLimits ?? {};
  const usesMemberLimits = canGift && settings.mode === 'selected' &&
    (memberIds.length >= 2 || memberIds.some(id => Object.hasOwn(memberGiftLimits, id)));
  let giftAuthorized = canGift && !usesMemberLimits && (settings.mode!=='selected'||memberIds.length>0);
  let target = giftAuthorized ? settings.target : 0;
  let giftShareLimit = null;
  if (usesMemberLimits) {
    const autoLimit = memberIds.some(id => !Object.hasOwn(memberGiftLimits, id)) ? guildAidDailyLimit(config) : 0;
    if (autoLimit === null) notes.push('每日求助上限未确认，暂缓向使用自动份额的盟友赠送');
    if (autoLimit > 0 || memberIds.some(id => Object.hasOwn(memberGiftLimits,id))) giftShareLimit = autoLimit ?? 0;
  }
  let askEnabled = stages.has('guildAidAsk') && settings.askEnabled;
  const claimEnabled = stages.has('guildAidClaim') && settings.claimEnabled;
  let askItemId = '', legalMaterials, allowedItems = settings.allowedItems;
  if (askEnabled || (exchange && (giftAuthorized || giftShareLimit != null))) {
    try {
      const choice = guildHelpMaterialChoice(config, player);
      legalMaterials = new Set(choice.materials.map(row => row.id));
      if (exchange) {
        const material = choice.season >= 4 ? '灭火器' : choice.season === 3 ? '珍珠胸针' : '橡胶圈';
        if (!legalMaterials.has(material)) throw new Error('本赛季贡献材料尚未开放');
        allowedItems = [material];
        if (askEnabled) askItemId = material;
      } else if (settings.askItems?.length) {
        askItemId = settings.askItems.find(id => legalMaterials.has(id)) ?? '';
        if (!askItemId) throw new Error('已选求助物品在当前赛季不可用');
      }
    } catch (error) {
      askEnabled = false;
      if (exchange) {
        target = 0;
        giftAuthorized = false;
        giftShareLimit = null;
      }
      notes.push((exchange ? '刷贡献互助：' : '自动求助：') + error.message);
    }
  }
  const options = {...mutualOptions({...settings, ...(usesMemberLimits && {memberIds}), continuous:true, target, allowedItems,
    askItemId, askEnabled:Boolean(askItemId)}), ...(giftAuthorized ? {target:limitOrUnlimited(target)} : {}),
    askEnabled, askTarget:limitOrUnlimited(settings.askTarget), claimEnabled, giftShareLimit, memberGiftLimits};
  if (!options.target && giftShareLimit == null && !options.askEnabled && !options.claimEnabled) {
    return {notes:notes.length ? notes : ['没有已启用且有剩余目标的自动互助动作']};
  }

  const state = await readMutualAid(client, config, player, options);
  const usage = ledger.snapshot({includeFactoryTasks:false}), records = readAidHistory(ledger);
  const used = usage.counters.guildAidGifts ?? 0;
  const counts = {gifts:used, candidates:state.candidates.length, ready:state.ready.length};
  if (manualRunning()) return {notes:['单次互助运行中，常驻等待'], counts};
  if (state.day !== usage.day || !sendDay(client, ledger, state.day)) return {notes:['游戏与本地额度日期尚未对齐'], counts};
  const pending = pendingRecords(ledger.keyRecords({unconfirmedOnly:true,
    details:{worldId:state.worldId,playerId:state.playerId}}), state);
  const verified = verifiedRecords(pending, state);
  const unresolved = new Set(pending.filter(entry => !verified.includes(entry)).map(([, record]) => record.details.kind));
  const shares = giftShareLimit != null ? mixedGiftShares(options, state, records) : null;
  if (shares) {
    for (const [id, name] of Object.entries(state.shareMemberNames)) {
      const {sent, pending:waiting, limit} = shares.get(id);
      notes.push(`已赠 ${name} ${sent}/${limit === limitOrUnlimited(0) ? '不限' : limit}${waiting ? ' · 待确认 ' + waiting : ''}`);
    }
  }
  const plan = {notes, options, state, counts, verified};
  const select = (kind, label, costs = [], chosen) => ({...plan, action:{kind, label, costs}, chosen});

  if (options.claimEnabled) {
    if (unresolved.has('guildAidClaim')) notes.push('领取结果待确认');
    else if (previouslyClaimed(records, state, state.ready)) notes.push('求助列表仍含已领取的记录');
    else if (state.ready.length) return select('guildAidClaim', '领取已收到的联盟互助材料');
    else notes.push('没有待领取的求助材料');
  }
  if (options.target > 0 || shares) {
    const available = state.candidates.filter(row => !excluded.has(row.id) && !Object.hasOwn(records, giftKey(state, row.id)));
    let chosen = available[0];
    if (shares) {
      chosen = undefined;
      let least = Infinity;
      for (const row of available) {
        const {sent, pending:waiting, limit} = shares.get(row.memberId);
        const used = sent + waiting;
        if (used >= limit || used >= least) continue;
        chosen = row;
        least = used;
      }
    }
    if (unresolved.has('guildAidGift')) notes.push('赠送结果待确认，保留额度');
    else if (Object.hasOwn(records, guildAidGiftLimitKey(state))) notes.push('游戏今日赠送已达上限');
    else if (!valid(used)) notes.push('今日赠送记录异常');
    else if (!shares && used >= options.target) notes.push('已达到今日赠送目标');
    else if (chosen) return select('guildAidGift', '向' + chosen.name + '赠送' + chosen.material, [{id:chosen.itemId, num:1}], chosen);
    else if (shares && [...shares.values()].every(share => share.sent >= share.limit)) notes.push('已达到各盟友的今日赠送上限');
    else if (shares && available.length) notes.push('当前可赠盟友已用完各自份额，等待其他盟友求助');
    else notes.push(state.candidates.length ? '符合范围的求助已有处理记录' : state.reason);
  }
  if (options.askEnabled) {
    if (state.askReason || !valid(state.askUsed) || !valid(state.askLimit)) notes.push('求助次数待同步：' + (state.askReason || '游戏计数不可用'));
    else if (unresolved.has('guildAidAsk')) notes.push('发起求助结果待确认');
    else if (state.askUsed >= Math.min(options.askTarget, state.askLimit)) notes.push('已达到今日求助目标');
    else if (!askKey(state, records)) notes.push(askCounterMismatch);
    else {
      const full = settings.askPublishMode === 'full';
      const available = full ? legalMaterials : new Set([...legalMaterials].filter(id => !outstandingAsks(state, id)));
      if (exchange || settings.askItems?.length) {
        const items = exchange ? [askItemId] : settings.askItems;
        askItemId = items.find(id => available.has(id));
        if (!askItemId) notes.push('所选物品已有有效求助，等待盟友回应');
      } else if (available.size) {
        if (options.allowedItems.length) askItemId = options.allowedItems.find(id => available.has(id));
        else {
          try { askItemId = await missingMutualMaterial(context, preferences, available); }
          catch (error) { notes.push('订单缺料未同步：' + error.message); }
        }
      }
      if (manualRunning()) return {notes:['单次互助运行中，常驻等待'], counts};
      if (askItemId) {
        options.askItemId = askItemId;
        options.askCount = full ? Math.min(options.askTarget, state.askLimit) - state.askUsed : 1;
        return select('guildAidAsk', '发起' + displayMaterial(config, askItemId) + '求助' + (options.askCount > 1 ? ' ×' + options.askCount : ''));
      }
      if (!exchange && !settings.askItems?.length) notes.push('当前没有适合补发的约定物品或已确认缺料');
    }
  }
  return {...plan, pending:unresolved.size > 0};
}

export async function readGuildMutualPreview(client, config, player, settings, ledger, {manualRunning = () => false} = {}) {
  const plan = await planAutomaticMutual({client, config, player, ledger}, settings, manualRunning);
  return {actions:plan.action ? [plan.action] : [], notes:plan.notes, counts:plan.counts, state:plan.state};
}

export async function serviceGuildMutual(context, {getSettings, manualRunning = () => false, report = () => {}}) {
  const preferences = getSettings(), initial = preferences?.guildMutual, {client, player, ledger} = context;
  if (!initial?.enabled || manualRunning()) return;
  const actor = identity(player), epoch = client.connectionEpoch;
  const allowed = () => context.enabled() && client.connected && client.connectionEpoch === epoch &&
    same(actor, identity(player)) && getSettings()?.guildMutual === initial && initial.enabled && !manualRunning();
  const stages = new Set(mixedKinds);
  const rejected=new Set();
  let result;
  while (stages.size) {
    const plan = await planAutomaticMutual(context, preferences, manualRunning, stages,rejected);
    const {action, state, options, chosen} = plan;
    if (!allowed()) {
      result ??= {reason:'互助设置、角色或连接已变化'};
      break;
    }
    if (state) reconcileGuildAid(ledger, state, plan.verified);
    if (!action) {
      result ??= {pending:plan.pending, reason:plan.notes.join('；')};
      break;
    }
    stages.delete(action.kind);
    if (action.kind === 'guildAidClaim') result = await claimMutualAid(context, state, allowed);
    else if (action.kind === 'guildAidGift') result = await giftMutualMaterial(context, options, state, chosen, allowed);
    else result = await publishMixedAsks(context, options, state, allowed);
    const ok = Boolean(result.sent || result.received || result.published);
    report({label:'常驻联盟互助', ...result, ok, skipped:!ok});
    if (result.pending) break;
    if(action.kind==='guildAidGift'&&result.rejected&&chosen) {
      rejected.add(chosen.id);
      if(rejected.size<3&&allowed())stages.add('guildAidGift');
    }
  }
  if (stages.size === mixedKinds.length && result)
    report({label:'常驻联盟互助', ...result, ok:false, skipped:true});
  return result;
}

async function scheduleMutualStep(schedule, signal, work) {
  let leaveQueue;
  const canceled = new Promise((_, reject) => {
    leaveQueue = () => reject(signal.reason);
    signal.addEventListener('abort', leaveQueue, {once:true});
  });
  try {
    signal.throwIfAborted();
    return await Promise.race([canceled, schedule(() => {
      signal.removeEventListener('abort', leaveQueue);
      signal.throwIfAborted();
      return work();
    })]);
  } finally {
    signal.removeEventListener('abort', leaveQueue);
  }
}

export async function runGuildMutual(context, options, {signal,wait=sleep,onStep=()=>{}}={}) {
  options = mutualOptions({...options, continuous:false});
  const {client, config, player, ledger, singleRun} = context;
  const actor = identity(player), epoch = client.connectionEpoch, day = beijingDay(nowOf(client) * 1000);
  const deadline = context.deadline ?? Date.now() + options.timeoutMinutes * 60_000;
  const timeout = new AbortController();
  const reason = new Error('本次互助扫描超时，已停止');
  const timer = setTimeout(() => timeout.abort(reason), Math.max(0, deadline - Date.now()));
  timer.unref?.();
  const taskSignal = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal;
  const allowed = () => !taskSignal.aborted && Date.now() < deadline && context.enabled() && client.connected &&
    epoch === client.connectionEpoch && same(actor, identity(player));
  const schedule = context.schedule ?? (work => work());
  const progress = {sent:0, received:0, published:0, askThrough:null};
  const legacy = {seen:false, sent:0, received:0};
  const counts = () => {
    const {sent, received, published} = singleRun ? singleRun.progress(readAidHistory(ledger)) : progress;
    return {sent, received, published, day};
  };
  try {
    for (;;) {
      if (Date.now() >= deadline) timeout.abort(reason);
      taskSignal.throwIfAborted();
      if (!context.enabled()) throw new Error('账号已暂停或连接已变化');
      const result = await scheduleMutualStep(schedule, taskSignal, async () => {
        if (options.giftCount === undefined) return legacyMutualStep(context, options, actor, day, taskSignal, legacy);
        const state = await readMutualAid(client, config, player, options);
        if (state.day !== day) return {done:true, reason:'已跨日，本次互助结束'};
        if (allowed()) singleRun?.remember(state);
        return executeSingleGuildMutualStep(context, options, state, progress, {allowed});
      });
      progress.sent += result.sent ?? 0;
      progress.received += result.received ?? 0;
      progress.published += result.published ?? 0;
      legacy.sent = progress.sent;
      if (Date.now() >= deadline) timeout.abort(reason);
      if (taskSignal.reason === reason) throw reason;
      const summary = {...result, ...counts()};
      onStep(summary);
      if (result.done) return summary;
      if (result.published) continue;
      await wait(result.waiting ? options.scanSeconds * 1000 : 1000, undefined, {signal:taskSignal});
    }
  } catch (error) {
    if (taskSignal.reason !== reason) throw error;
    return {...counts(), done:true, timedOut:true, reason:reason.message};
  } finally {
    clearTimeout(timer);
  }
}

export function createGuildMutualTask({saveResult = () => {}} = {}) {
  let job=null;
  let controller=null,state={running:false,stopping:false,sent:0,received:0,published:0,reason:'尚未开启',options:mutualOptions()};
  const view=()=>({...state,options:{...state.options,memberIds:[...state.options.memberIds]}});
  return {
    view, settled:()=>job,
    start(input,open,report,{source = 'manual', onFinish} = {}){
      if(controller)throw new Error('当前账号已有互助任务，请先停止或等待完成');
      const options=mutualOptions({...input, continuous:false});controller=new AbortController();const {signal}=controller;
      const startedAt = new Date().toISOString();
      state={running:true,stopping:false,sent:0,received:0,published:0,reason:'正在核对盟友、求助和库存',options,startedAt,source};
      let last='', actor;
      const update = next => {
        Object.assign(state, next);
        const {running, sent, received, published, reason, pending, failed, stopped, startedAt, finishedAt, day, timedOut} = state;
        const signature = JSON.stringify([running, reason, sent, received, published, pending]);
        if (signature === last) return;
        last = signature;
        if (actor) {
          try {
            saveResult(actor, {running, sent, received, published, reason, pending, failed, stopped, startedAt, finishedAt, day, timedOut, source, runKey:state.runKey,
              giftCount:options.giftCount, claimCount:options.claimCount});
            delete state.resultError;
          } catch (error) {
            state.resultError = '单次互助结果未能保存：' + error.message;
          }
        }
        report?.(view());
      };
      job=(async()=>{try{
        const context=await open();
        actor=identity(context.player);
        signal.throwIfAborted();
        update({day:beijingDay(nowOf(context.client) * 1000),runKey:context.runKey});
        update(await runGuildMutual({...context, deadline:context.deadline ?? Date.parse(startedAt) + options.timeoutMinutes * 60_000},
          options,{signal,onStep:update,wait:context.wait??sleep}));
      } catch(error){state.reason=error.message;state.failed=!signal.aborted;}
        finally{
          if(signal.aborted)state.reason=signal.reason.message;
          controller=null;job=null;
          update({running:false, stopping:false, stopped:signal.aborted, finishedAt:new Date().toISOString()});
          try { onFinish?.(view()); }
          catch (error) { state.resultError = '本次互助结束状态未能保存：' + error.message; report?.(view()); }
        }})();
      return view();
    },
    stop(reason='已手动停止'){if(controller){state.stopping=true;controller.abort(new Error(reason));}return view();},
  };
}
