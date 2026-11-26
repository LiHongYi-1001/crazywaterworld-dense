// 手动按钮只发送一次指定动作，与互助任务共用日限和未知结果记录。
import { readMutualAid, mutualOptions, reconcileGuildAid, recordGuildGiftRejection } from './guild-mutual.mjs';
import { exactAutomationId, automationWireId } from './automation-policy.mjs';
import { beijingDay, guildAidGiftLimitKey } from './automation-settings.mjs';

export async function manualGuildAid({ client, config, player, ledger, enabled, askTarget = 20 }, action, input) {
  if (!['ask', 'gift'].includes(action)) throw Error('无效的联盟求助动作');
  if (typeof input.itemId !== 'string' || !input.itemId) throw Error('请先选择求助材料');
  if (action === 'gift' && (!exactAutomationId(input.requestId) || !exactAutomationId(input.memberId))) throw Error('求助或成员标识无效，请刷新列表');
  const actor = { playerId: exactAutomationId(player.playerId), guildId: exactAutomationId(player.guildId), worldId: exactAutomationId(player.worldId) };
  const day = beijingDay(Date.now() + (client.serverClockOffsetMs || 0));
  const allowed = () => enabled() && client.connected && Object.entries(actor).every(([key, value]) => value && exactAutomationId(player[key]) === value)
    && beijingDay(Date.now() + (client.serverClockOffsetMs || 0)) === day && ledger.snapshot().day === day;
  if (!allowed()) throw Error('账号、联盟或日期已变化，请刷新');
  const options = mutualOptions({ askEnabled: action === 'ask', askItemId: input.itemId });
  const state = await readMutualAid(client, config, player, options);
  if (!allowed()) throw Error('操作已取消，未发送');
  const matching = record => record.details?.worldId === actor.worldId && record.details?.playerId === actor.playerId;
  const kind = action === 'ask' ? 'guildAidAsk' : 'guildAidGift';
  // 只按既有规则核实，不因重试清除未知记录。
  reconcileGuildAid(ledger, state);
  if (Object.values(ledger.keyRecords()).some(record => !record.confirmed && matching(record) && record.details.kind === kind)) throw Error('上次' + (action === 'ask' ? '求助' : '赠送') + '结果待确认，请先刷新，暂不重复发送');
  let ticket;
  const guard = endTime => {
    if (!allowed() || (endTime && endTime <= Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000))) throw Object.assign(Error('操作已取消或求助已过期，未发送'), { notSent: true, released: true });
    return true;
  };
  const requestName = action === 'ask' ? 'GuildAidAskRequest' : 'GuildAidHelpRequest';
  if (action === 'ask') {
    if (state.askReason || !Number.isSafeInteger(state.askUsed) || !Number.isSafeInteger(state.askLimit)) throw Error('今日求助次数未确认，请刷新后重试');
    const limit = Math.min(20, state.askLimit, askTarget);
    if (state.askUsed >= limit) throw Error('今日求助次数已达上限');
    const key = `guildAidAsk:${state.worldId}:${state.playerId}:${day}:${state.askUsed}`;
    if (ledger.hasKey(key)) throw Error('本次求助已有提交记录，请刷新后核对');
    ticket = ledger.reserve({ guildAidAsks: 1 }, {}, {}, { uniqueKey: key, details: { kind, ...actor, day, itemId: input.itemId, nextCount: state.askUsed + 1, beforeIds: state.ownRequests.map(row => row.id) } });
  } else {
    if (ledger.hasKey(guildAidGiftLimitKey(state))) throw Error('游戏今日赠送已达上限');
    const chosen = state.candidates.find(row => row.id === input.requestId && row.memberId === input.memberId && row.itemId === input.itemId);
    if (!chosen) throw Error('这条求助已变化、已结束或材料库存不足，请刷新列表');
    const key = `guildAidGift:${state.worldId}:${state.playerId}:${chosen.id}`;
    if (ledger.hasKey(key)) throw Error('这条求助已有赠送记录，请刷新列表');
    const details = { kind, ...actor, day, reqId: chosen.id, memberId: chosen.memberId, itemId: chosen.itemId };
    ticket = ledger.reserve({ guildAidGifts: 1 }, { guildAidGifts: 20 }, {}, { uniqueKey: key, details });
    let returned = false;
    try {
      const reply = await client.request(requestName, { reqId: [automationWireId(chosen.id)], type: 0 }, 'GotRewardResponse', 8000, { beforeSend: () => guard(chosen.endTime) });
      returned = true;
      if (!Array.isArray(reply?.reward?.asset) || !reply.reward.asset.some(row => Number(row.num?.toString() ?? row.num) > 0)) throw Error('服务端未返回可确认的互助奖励');
      ledger.updateKeyDetails(key, { ...details, acknowledged:true });
      if (!allowed()) throw Error('赠送请求已发送，账号状态已变化，请刷新核对');
      const after = await readMutualAid(client, config, player, options);
      if (after.liveIds.includes(chosen.id)) throw Error('求助完成状态尚未确认');
      // readMutualAid 已读取并校验最新库存；额外按材料核对本次扣减。
      const bag = await client.request('AllItemRequest', {}, 'AllItemResponse');
      if (!Array.isArray(bag.items)) throw Error('赠送后库存未确认');
      let remaining = 0;
      for (const item of bag.items.filter(row => row.itemId === chosen.itemId)) {
        const count = Number(item.num?.toString() ?? item.num);
        if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(remaining + count)) throw Error('赠送后库存数量无效');
        remaining += count;
      }
      if (remaining > chosen.stockBefore - 1) throw Error('库存扣减尚未确认');
      ledger.confirm(ticket);
      return { ok: true, label: `已赠给${chosen.name}：${chosen.material} ×1` };
    } catch (error) {
      if (!returned && error.notSent) ledger.cancel(ticket);
      else if (!returned && error.prompt && error.request === requestName)
        throw Error(recordGuildGiftRejection(ledger, ticket, error), { cause:error });
      else return { ok: false, pending: true, label: '赠送结果待确认，请刷新核对：' + error.message };
      throw error;
    }
  }
  let sent = false;
  try {
    await client.sendWatch(requestName, { reqItemId: input.itemId, type: 0 }, { window: 400, beforeSend: () => guard() });
    sent = true;
    if (!allowed()) throw Error('求助请求已发送，账号状态已变化，请刷新核对');
    const after = await readMutualAid(client, config, player, options);
    if (after.askUsed !== state.askUsed + 1 || !after.ownRequests.some(row => row.itemId === input.itemId && (row.ready || row.endTime > after.now) && !state.ownRequests.some(old => old.id === row.id))) throw Error('计数或新求助记录尚未确认');
    ledger.confirm(ticket);
    return { ok: true, label: `已发起1条求助，游戏今日 ${after.askUsed}/${state.askLimit} 次` };
  } catch (error) {
    if (!sent && (error.notSent || (error.prompt && error.request === requestName))) ledger.cancel(ticket);
    else return { ok: false, pending: true, label: '发起求助结果待确认，请刷新核对：' + error.message };
    throw error;
  }
}
