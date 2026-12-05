import { displayMaterial } from './config.mjs';
import { normalize } from './worlds.mjs';
import { automationWireId, exactAutomationId } from './automation-policy.mjs';

const task = 'guildWelfare';
const title = '联盟福利礼包';
const claiming = new WeakSet();
const lastClaims = new WeakMap();
const aidClaims = new WeakMap();
const skipped = reason => ({ label: title, skipped: true, reason });

// Guild/player IDs are int64, so don't identify accounts by a rounded double.
function idText(value) {
  if (value && typeof value.low === 'number' && typeof value.high === 'number') {
    return ((BigInt(value.high) << 32n) + BigInt(value.low >>> 0)).toString();
  }
  if (typeof value === 'bigint' || Number.isSafeInteger(value) || (typeof value === 'string' && /^\d+$/.test(value))) return String(value);
  return null;
}

function notJoined() { return { state: 'notJoined', reason: '当前账号未加入联盟' }; }
function isNoGuild(client, error) { return client.promptNames?.[error.prompt?.prompt] === 'NO_GUILD'; }

async function guildStatus(client, config, player, { timeout, beforeSend } = {}) {
  const required = config?.tables?.ModuleOpenCfg?.data?.find(row => row.moduleId === '联盟')?.playerLevel;
  if (!(required > 0 && player?.level > 0)) return { state: 'unknown', reason: '无法确认联盟开放条件' };
  if (player.level < required) return { state: 'locked', reason: '联盟在角色 ' + required + ' 级开放，当前 ' + player.level + ' 级' };
  const id = idText(player.guildId);
  if (id === '0') return notJoined();
  if (id === null) return { state: 'unknown', reason: '无法确认当前账号的联盟身份' };
  let response;
  try {
    response = await client.request('GuildInfoRequest', {}, 'GuildInfoResponse', timeout, { beforeSend });
  } catch (error) {
    if (isNoGuild(client, error)) return notJoined();
    throw error;
  }
  const guild = response?.guild;
  if (idText(guild?.guildId) !== id || idText(player.guildId) !== id) {
    return { state: 'unknown', reason: '联盟信息已变化，请稍后重新查看' };
  }
  const recorded = lastClaims.get(client);
  const times = Array.isArray(guild.welfarePack) ? guild.welfarePack.map(pack => pack.createTime) : null;
  const pending = Number.isSafeInteger(guild.gotWelfareTime) && guild.gotWelfareTime >= 0 && times?.every(t => Number.isSafeInteger(t) && t > 0)
    ? times.filter(t => t > Math.max(guild.gotWelfareTime, recorded?.id === id ? recorded.time : 0)) : null;
  return { state: 'member', id, name: guild.name || '当前联盟', level: guild.level ?? null, memberCount: guild.memberCount ?? null,
    welfareCount: pending?.length ?? null, pending };
}

export async function readGuild(client, config, player, { includeOnline = false, includeMyAid = true } = {}) {
  const { pending, ...status } = await guildStatus(client, config, player);
  const view = { ...status, requests: [], myRequests: [], myAidCount: null };
  if (status.state !== 'member') return view;
  try {
    const reply = await client.request('GuildAidListRequest', { type: 0 }, 'GuildAidListResponse');
    if (idText(player.guildId) !== status.id) return { state: 'unknown', reason: '联盟信息已变化，请重新查看', requests: [] };
    if (!Array.isArray(reply?.askItems)) throw new Error('服务器未返回联盟求助列表');
    const now = Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
    // GuildHelpPop budgets one unit of reqItemId per request (including "help all").
    for (const row of reply.askItems) {
      if (!row.reqItemId || !(row.endTime >= now) || idText(row.asker?.playerId) === idText(player.playerId)) continue;
      view.requests.push({ id: idText(row.reqId), memberId: idText(row.asker?.playerId), itemId: row.reqItemId,
        requester: row.asker?.nickname || '联盟成员', material: displayMaterial(config, row.reqItemId),
        quantity: 1, endTime: row.endTime });
    }
  } catch (error) {
    if (isNoGuild(client, error)) return { ...notJoined(), requests: [] };
    view.aidError = error.message;
  }
  if (includeMyAid) Object.assign(view, await readMyGuildAidView(client, config, player, status.id));
  if (includeOnline) {
    try {
      const roster = await readGuildMembers(client, config, player, { status });
      view.onlineCount = roster.onlineCount ?? null;
      view.aidMembers = roster.members.map(({id,name,power})=>({id,name,power}));
    } catch {
      view.onlineCount = null;
      view.aidMembers = null;
    }
  }
  return view;
}

// 用于配置页的真实盟友选择；只读取成员，不修改原有名单或触发联盟操作。
export async function readGuildMembers(client, config, player, { status, timeout, current = () => true } = {}) {
  const ownId = idText(player.playerId), worldId = idText(player.worldId);
  const guildId = idText(player.guildId), epoch = client.connectionEpoch;
  const sameRoster = () => current() && idText(player.guildId) === guildId && idText(player.playerId) === ownId
    && idText(player.worldId) === worldId && epoch === client.connectionEpoch;
  status ??= await guildStatus(client, config, player, { timeout, beforeSend: sameRoster });
  if (!sameRoster()) throw new Error('角色或联盟已变化，请重新读取盟友名单');
  if (status.state !== 'member') return { state: status.state, reason: status.reason, members: [] };
  if (status.id !== guildId) throw new Error('角色或联盟已变化，请重新读取盟友名单');
  const response = await client.request('GuildMemberRequest', {}, 'GuildMemberResponse', timeout, { beforeSend: sameRoster });
  if (!sameRoster()) throw new Error('角色或联盟已变化，请重新读取盟友名单');
  if (!Array.isArray(response?.titleList) || !Number.isSafeInteger(response.total) || response.total < 0) throw new Error('服务器未返回完整盟友名单');
  if (response.titleList.some(group => !Array.isArray(group?.members))) throw new Error('盟友分组数据不完整');
  const members = new Map();
  const onlineById = new Map();
  const blocked = new Set(response.titleList.flatMap(group => group.members
    .filter(member => group.guildTitle === 1 || (member && Object.hasOwn(member, 'guildTitle') && member.guildTitle === 1))
    .map(member => idText(member?.playerId))));
  for (const group of response.titleList) {
    // BLACK为黑名单，不属于可跟随的本盟成员。
    if (![2, 3, 4, 5].includes(group.guildTitle)) continue;
    for (const member of group.members) {
      const id = idText(member.playerId);
      if (!id || !/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > (1n << 63n) - 1n || typeof member.nickname !== 'string' || !member.nickname.trim()) throw new Error('盟友身份未能精确读取，请稍后重试');
      if (blocked.has(id)) continue;
      const online = typeof member.online === 'boolean' ? member.online : null;
      onlineById.set(id, onlineById.has(id) && onlineById.get(id) !== online ? null : online);
      if (id === ownId) continue;
      if (members.has(id) && members.get(id).name !== member.nickname) throw new Error('盟友身份重复且昵称冲突，请重新读取');
      const reported = Object.hasOwn(member, 'power') ? idText(member.power) : null;
      const power = /^\d+$/.test(reported ?? '') ? reported : null;
      members.set(id, { id, name: member.nickname, power, online: member.online === true, title: group.guildTitle });
    }
  }
  const onlineStates = [...onlineById.values()];
  const onlineCount = onlineById.has(ownId) && onlineStates.length === status.memberCount && onlineStates.every(state => state !== null)
    ? onlineStates.filter(Boolean).length : null;
  return { state: 'member', guildName: status.name, total: response.total, onlineCount, checkedAt: new Date().toISOString(),
    members: [...members.values()].sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id)) };
}

function guildAidClaims(client, player, guildId) {
  const playerId = idText(player.playerId), epoch = client.connectionEpoch;
  let state = aidClaims.get(client);
  if (!state || state.guildId !== guildId || state.playerId !== playerId || state.epoch !== epoch) {
    state = { guildId, playerId, epoch, pending: new Set(), confirmed: new Set() };
    aidClaims.set(client, state);
  }
  return state;
}

export async function readMyGuildAidView(client, config, player, guildId) {
  try {
    const myRequests = await readMyGuildAid(client, config, player, guildId);
    const ready = myRequests.filter(row => row.ready);
    const { pending } = guildAidClaims(client, player, guildId);
    return { myRequests, myAidCount:ready.length, myAidPending:ready.some(row => pending.has(row.id)) };
  } catch (error) {
    return { myRequests:[], myAidCount:null, myAidPending:false, myAidError:error.message };
  }
}

export async function readMyGuildAid(client, config, player, guildId) {
  if (idText(player.guildId) !== guildId) throw new Error('联盟信息已变化，请重新查看');
  const claims = guildAidClaims(client, player, guildId);
  const reply = await client.request('MyGuildAidRequest', { type: 0 }, 'MyGuildAidResponse');
  if (idText(player.guildId) !== guildId || idText(player.playerId) !== claims.playerId || client.connectionEpoch !== claims.epoch)
    throw new Error('角色、联盟或连接已变化，请重新查看');
  if (!Array.isArray(reply?.aids)) throw new Error('服务器未返回我的求助列表');
  const now = Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
  const rows = new Map();
  for (const row of reply.aids) {
    const id = idText(row.reqId);
    if (!id || !/^[1-9]\d*$/.test(id) || !row.reqItemId) throw new Error('无法完整确认个人求助记录');
    const helperId = idText(row.helper?.playerId), ready = !!row.helper && helperId !== '0';
    if (ready && !helperId) throw new Error('无法确认个人求助的协助者');
    const previous = rows.get(id);
    if (previous && (previous.item.itemId !== row.reqItemId || (previous.item.ready && ready && previous.helperId !== helperId)))
      throw new Error('同一条求助的记录内容冲突，请刷新后再试');
    // 相同请求的等待和已协助快照同时返回时，按已协助的一条计算。
    if (!previous || ready) rows.set(id, { helperId, item: {
      id, itemId: row.reqItemId, material: displayMaterial(config, row.reqItemId), quantity: 1, endTime: row.endTime,
      helper: ready ? row.helper.nickname || '联盟成员' : '', ready,
      status: ready ? '待领取' : row.endTime > now ? '等待援助' : '已过期',
    } });
  }
  for (const id of claims.pending) if (!rows.has(id)) claims.pending.delete(id);
  return [...rows.values()].map(row => row.item).filter(row => !claims.confirmed.has(row.id));
}

export async function cancelMyGuildAid(client, config, { player, requestIds, enabled }) {
  if (!Array.isArray(requestIds) || !requestIds.length || requestIds.length > 100 ||
      new Set(requestIds).size !== requestIds.length || requestIds.some(id => typeof id !== 'string' || exactAutomationId(id) !== id))
    throw Error('求助编号无效，请刷新我的求助');
  const worldId = idText(player.worldId), playerId = idText(player.playerId), guildId = idText(player.guildId);
  const epoch = client.connectionEpoch;
  const current = () => enabled() && client.connected !== false && client.connectionEpoch === epoch &&
    worldId === idText(player.worldId) && playerId === idText(player.playerId) && guildId === idText(player.guildId);
  if (!worldId || !playerId || !current()) throw Error('角色或连接已变化，请重新查看');
  const status = await guildStatus(client, config, player);
  if (status.state !== 'member' || status.id !== guildId) throw Error(status.reason || '联盟已变化，请重新查看');

  const helped = new Set();
  const onHelp = ({name, body}) => {
    if (name === 'SCGuildAidHelp' && (body?.type ?? 0) === 0 && exactAutomationId(body?.aid?.helper?.playerId))
      helped.add(idText(body.aid.reqId));
  };
  const now = () => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
  const cancellable = row => row && !row.ready && row.endTime > now() && !helped.has(row.id);
  let canceled = 0, skipped = 0, reason = '';
  client.on?.('message', onHelp);
  try {
    let rows = await readMyGuildAid(client, config, player, guildId);
    for (const id of requestIds) {
      if (!current()) { reason = '角色、连接或互助状态已变化'; break; }
      const original = rows.find(row => row.id === id);
      if (!cancellable(original)) { skipped++; continue; }
      try {
        await client.sendWatch('CancelMyGuildAidRequest', { reqId:automationWireId(id), type:0 }, {
          window:400, beforeSend:() => current() && cancellable(original),
        });
      } catch (error) {
        if (error.notSent && current() && !cancellable(original)) { skipped++; continue; }
        reason = error.notSent || error.prompt ? error.message : '撤销结果待确认，请刷新求助';
        break;
      }
      if (!current()) { reason = '已提交的撤销待回读，请刷新求助'; break; }
      try { rows = await readMyGuildAid(client, config, player, guildId); }
      catch { reason = '撤销结果待确认，请刷新求助'; break; }
      const remaining = rows.find(row => row.id === id);
      if (!remaining && original.endTime > now() && !helped.has(id)) canceled++;
      else if (!cancellable(remaining)) skipped++;
      else { reason = '撤销结果待确认，请刷新求助'; break; }
    }
  } finally { client.off?.('message', onHelp); }
  return { ok:!reason, canceled, skipped, remaining:requestIds.length-canceled-skipped,
    label:'已撤销 ' + canceled + ' 条求助' + (skipped ? ' · 已获助、过期或已移除 ' + skipped + ' 条' : '') + (reason ? ' · ' + reason : '') };
}

function guildAidReceipt(reply, candidates) {
  const materials = new Set(candidates.map(row => row.itemId));
  const counts = new Map();
  for (const asset of reply?.reward?.asset ?? []) {
    if (!materials.has(asset.id)) continue;
    const amount = Number(idText(asset.num)), total = (counts.get(asset.id) ?? 0) + amount;
    if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(total)) throw Error('领取回执的物资数量无效');
    counts.set(asset.id, total);
  }
  return [...counts];
}

export function guildAidClaimCount(details, confirmed) {
  if (details.receiptItems?.length) return details.receiptItems.reduce((total, [, amount]) => total + amount, 0);
  return new Set(confirmed ? details.ids : details.claimedIds).size;
}

// 整批领取时，已发布的求助可能在读列表和服务器结算之间收到回赠。
export function guildAidSettlement(details, after, now) {
  const visible = new Set(after.map(row => row.id));
  const claimed = new Set(details.ids.filter(id => !visible.has(id)));
  let complete = claimed.size === details.ids.length;
  if (details.receiptItems?.length && details.candidates.some(row => row.ready && !details.receiptItems.some(([item])=>item===row.itemId))) complete = false;
  for (const [itemId, amount] of details.receiptItems ?? []) {
    const batch = details.candidates.filter(row => row.itemId === itemId);
    const extra = amount - batch.filter(row => row.ready).length;
    if (extra === 0) continue;
    const gone = batch.filter(row => !row.ready && !visible.has(row.id) && row.endTime > now);
    if (gone.length === extra) for (const row of gone) claimed.add(row.id);
    else complete = false;
  }
  return { complete, claimedIds:[...claimed] };
}

export async function claimMyGuildAid(client, config, { player, enabled = () => true, beforeSend, afterSend } = {}) {
  if (!enabled()) throw new Error('账号已暂停');
  const status = await guildStatus(client, config, player);
  if (status.state !== 'member') throw new Error(status.reason);
  const before = await readMyGuildAid(client, config, player, status.id);
  const ready = before.filter(row => row.ready);
  if (!ready.length) return { ok: true, count: 0, label: '目前没有待领取的求助物资' };
  const { pending, confirmed, playerId, epoch } = guildAidClaims(client, player, status.id);
  const current = () => enabled() && client.connected !== false && client.connectionEpoch === epoch && idText(player.guildId) === status.id && idText(player.playerId) === playerId;
  if (ready.some(row => pending.has(row.id))) throw new Error('上次领取结果仍待确认，请稍后刷新，暂不重复领取');
  if (!current()) throw new Error('账号或联盟状态已变化');
  const ids = ready.map(row => row.id);
  const candidates = before.map(({id,itemId,ready,endTime}) => ({id,itemId,ready,endTime}));
  beforeSend?.(ids, ready, before, candidates);
  ready.forEach(row => pending.add(row.id));
  let receiptItems = [], sent = false, replied = false;
  try {
    const reply = await client.request('GotMyGuildAidRequest', {type:0}, ['GotRewardResponse','OkResponse'], 8000, {
      beforeSend:current, onSent:()=>{sent=true;},
    });
    replied = true;
    receiptItems = guildAidReceipt(reply, candidates);
  } catch (error) {
    if (error.prompt || error.notSent) ready.forEach(row => pending.delete(row.id));
    // 兼容仅静默结算的服务器。已发的同一批只回读本人列表，绝不重新提交。
    if (!sent || replied || !current() || error.prompt || error.notSent || !error.message?.endsWith('(sent GotMyGuildAidRequest)')) throw error;
  }
  if (replied) afterSend?.(receiptItems);
  if (!current()) throw new Error('领取请求已发送，账号状态已变化，请重新连接后核对结果');
  const after = await readMyGuildAid(client, config, player, status.id);
  const {complete,claimedIds} = guildAidSettlement({ids,candidates,receiptItems}, after, Math.floor((Date.now()+(client.serverClockOffsetMs||0))/1000));
  if (!replied && complete) afterSend?.(receiptItems);
  for (const id of claimedIds) confirmed.add(id);
  const count = guildAidClaimCount({ids,claimedIds,receiptItems}, false);
  return { ok:complete, count, claimedIds, receiptItems, label:complete
    ? '已领取 ' + count + ' 份求助物资' : '已确认领取 ' + count + ' 份，其余结果待确认，请稍后刷新' };
}

export async function claimGuildWelfare(client, config, { player, enabled = () => true, scheduler } = {}) {
  if (!enabled()) return skipped('已暂停');
  if (scheduler && !scheduler.due(task)) return skipped('等待下次检查');
  if (claiming.has(client)) return skipped('正在核对联盟福利');
  const recheck = seconds => scheduler?.defer(task, scheduler.now() + seconds);
  claiming.add(client);
  try {
    const status = await guildStatus(client, config, player);
    if (status.state !== 'member') {
      recheck(status.state === 'unknown' ? 180 : 1800);
      return skipped(status.reason);
    }
    if (status.welfareCount === null) throw new Error('无法确认联盟福利的领取记录');
    if (!status.welfareCount) { recheck(300); return skipped('当前没有新的联盟福利礼包'); }
    if (!enabled() || idText(player.guildId) !== status.id) return skipped('账号或联盟状态已变化');
    const result = normalize(await client.request('GotGuildWelfarePackRequest', {}, 'GotGuildWelfarePackResponse'));
    const confirmed = Number.isSafeInteger(result?.lastGotTime) && status.pending.filter(t => t <= result.lastGotTime).length;
    if (!confirmed || !result?.reward?.asset?.length) throw new Error('服务端未确认联盟福利的领取时间和奖励');
    lastClaims.set(client, { id: status.id, time: result.lastGotTime });
    const rewards = result.reward.asset.map(item => displayMaterial(config, item.id) + ' ×' + item.num);
    if (confirmed === status.welfareCount) recheck(300);
    return { label: title + ' · 已领取，获得' + rewards.join('、'), ok: true };
  } catch (error) {
    if (isNoGuild(client, error)) { recheck(1800); return skipped(notJoined().reason); }
    recheck(180);
    throw error;
  } finally {
    claiming.delete(client);
  }
}
