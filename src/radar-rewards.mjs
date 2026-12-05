import { createHash } from 'node:crypto';
import { automationWireId, exactAutomationId } from './automation-policy.mjs';
import { radarEvents, radarKey } from './fleet-settlement.mjs';

const batchRequest = 'RadarGetAllRewardsRequest';
const time = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
const cardActive = (client, endAt) => endAt === -1 || endAt > time(client);
const freshWindow = (client, nextRefreshAt) => Number.isSafeInteger(nextRefreshAt) && nextRefreshAt > time(client);
const itemClaimKey = (world, id) => 'radar-claim:' + world + ':' + id;

function sameRole(snapshot, player) {
  return snapshot.playerId === exactAutomationId(player?.playerId) &&
    snapshot.world === exactAutomationId(player?.worldId) && snapshot.guild === exactAutomationId(player?.guildId);
}

export async function readRadarBatchEntitlement(client, protocol, player, snapshot) {
  const type = protocol?.MonthCardType?.MONTH_CARD_NORMAL;
  if (!snapshot.playerId || !snapshot.guild || player?.level < 30 || !Number.isSafeInteger(player?.level)) {
    return { reason: '一键领取需要角色 30 级、已加入联盟且普通月卡有效' };
  }
  if (!Number.isSafeInteger(type) || !protocol.MonthCardRequest || !protocol.MonthCardResponse || !protocol[batchRequest]) {
    return { reason: '当前协议无法核对普通月卡一键领取' };
  }
  const epoch = client.connectionEpoch;
  const reply = await client.request('MonthCardRequest', {}, 'MonthCardResponse').catch(() => null);
  if (client.connectionEpoch !== epoch || !sameRole(snapshot, player)) throw Error('角色、连接或联盟身份已变化');
  if (!Array.isArray(reply?.cardItem)) return { reason: '普通月卡状态待同步，当前逐条领取' };
  const cards = reply.cardItem.filter(card => card?.type === type);
  const endAt = cards.length === 1 ? cards[0].endTime : null;
  if (!cards.length || endAt === 0) return { reason: '普通月卡未生效，当前逐条领取' };
  if (!Number.isSafeInteger(endAt) || endAt < -1) return { reason: '普通月卡有效期待确认，当前逐条领取' };
  if (!cardActive(client, endAt)) return { reason: '普通月卡已到期，当前逐条领取' };
  return { endAt, reason: '普通月卡有效，可一键领取已完成的情报' };
}

function rewardsInScope(snapshot, records) {
  return Object.entries(records).filter(([, { details }]) => details?.kind === 'radarBatchClaim' &&
    details.world === snapshot.world && details.guild === snapshot.guild && details.playerId === snapshot.playerId &&
    Array.isArray(details.events) && details.events.length > 0);
}

export function readRadarRewardRecords(ledger, snapshot) {
  return ledger.keyRecords({kinds:['radarBatchClaim'],names:snapshot.events
    .filter(event=>event.state===4).map(event=>itemClaimKey(snapshot.world,radarKey(event)))});
}

export function planRadarRewards(client, snapshot, records, entitlement) {
  const ready = snapshot.events.filter(event => event.state === 4);
  const batchClaims = new Set(rewardsInScope(snapshot, records).flatMap(([, record]) => record.details.events));
  const items = ready.filter(event => {
    const id = radarKey(event);
    return !batchClaims.has(id) && !records[itemClaimKey(snapshot.world, id)];
  });
  if (entitlement.endAt == null) return { items, batch: [], note: entitlement.reason };
  if (!cardActive(client, entitlement.endAt)) return { items, batch: [], note: '普通月卡已到期，当前逐条领取' };
  if (!freshWindow(client, snapshot.nextRefreshAt)) return { items, batch: [], note: '情报刷新时间待确认，当前逐条领取' };
  if (items.length !== ready.length) {
    return { items: [], batch: [], note: '前次情报领奖等待列表更新' };
  }
  return { items: [], batch: ready.map(radarKey).sort(), note: ready.length ? entitlement.reason : '普通月卡有效，当前无待领情报' };
}

function settleRadarBatches(client, snapshot, records, ledger, report) {
  const visible = new Set(snapshot.events.map(radarKey));
  for (const [key, record] of rewardsInScope(snapshot, records)) {
    if (record.confirmed || record.details.events.some(id => visible.has(id))) continue;
    const sameWave = snapshot.nextRefreshAt === record.details.nextRefreshAt && freshWindow(client, snapshot.nextRefreshAt);
    const details = { ...record.details, resolution: sameWave ? '列表已更新' : '列表已换批，领奖结果未确认' };
    if (ledger.resolveKey(key, true, details, { expectedPendingId: record.id })) {
      if (sameWave) report({ label: '已回读确认一键领奖状态 · ' + details.events.length + ' 项', ok: true });
      else report({ label: '联盟情报一键领取', skipped: true, reason: details.resolution });
    }
  }
}

async function readEventList(client, snapshot) {
  const reply = await client.request('RadarInfoRequest', {}, 'RadarInfoResponse');
  const events = radarEvents(reply?.radarInfo);
  if (!events) throw Error('情报列表未完整返回');
  return { ...snapshot, events, nextRefreshAt: reply.radarInfo.nextRefreshTime };
}

export async function runRadarRewards(client, protocol, player, snapshot, { ledger, baseline, enabled, report }) {
  const batchLabel = '联盟情报一键领取';
  settleRadarBatches(client, snapshot, baseline, ledger, report);
  if (!snapshot.events.some(event => event.state === 4) || !enabled()) return;
  const epoch = client.connectionEpoch;
  const allowed = () => enabled() && client.connected !== false && client.connectionEpoch === epoch && sameRole(snapshot, player);
  const entitlement = await readRadarBatchEntitlement(client, protocol, player, snapshot);
  if (!allowed()) return;
  const plan = planRadarRewards(client, snapshot, readRadarRewardRecords(ledger, snapshot), entitlement);
  if (plan.batch.length) {
    const fresh = await readEventList(client, snapshot);
    if (!allowed()) return;
    const batch = planRadarRewards(client, fresh, readRadarRewardRecords(ledger, fresh), entitlement).batch;
    if (!batch.length || batch.join(',') !== plan.batch.join(',')) {
      report({ label: batchLabel, skipped: true, reason: '待领情报已变化，下一轮重新核对' });
      return;
    }
    const hash = createHash('sha256').update(batch.join(',')).digest('hex');
    const key = ['radar-batch', snapshot.world, snapshot.guild, snapshot.playerId, hash].join(':');
    const details = { kind: 'radarBatchClaim', world: snapshot.world, guild: snapshot.guild,
      playerId: snapshot.playerId, nextRefreshAt: fresh.nextRefreshAt, events: batch };
    const ticket = ledger.reserve({}, {}, {}, { uniqueKey: key, details });
    try {
      await client.sendWatch(batchRequest, {}, { window: 600, beforeSend: () =>
        allowed() && cardActive(client, entitlement.endAt) && freshWindow(client, fresh.nextRefreshAt) });
    } catch (error) {
      if (error.notSent || (error.prompt && error.request === batchRequest)) {
        ledger.cancel(ticket);
        report({ label: batchLabel, ok: false, error: error.message });
      } else report({ label: batchLabel, status: 'pending', reason: '批量领奖结果待核对' });
      return;
    }
    const after = await readEventList(client, fresh).catch(() => null);
    if (after && allowed()) settleRadarBatches(client, after, { [key]: { id: ticket.id, details } }, ledger, report);
    if (!ledger.keyRecord(key)?.confirmed) report({ label: batchLabel, status: 'pending', reason: '等待游戏更新情报列表' });
    return;
  }
  for (const event of plan.items) {
    if (!allowed()) return;
    const key = itemClaimKey(snapshot.world, radarKey(event));
    if (ledger.hasKey(key)) continue;
    const ticket = ledger.reserve({}, {}, {}, { uniqueKey: key, details: { kind: 'radarClaim' } });
    try {
      const body = event.fixed ? {} : { uid: automationWireId(event.uid) };
      const reply = await client.request('RadarGetRewardRequest', body, 'GotRewardResponse', 8000, { beforeSend: allowed });
      if (!reply?.reward?.asset?.length) throw Error('情报奖励回执未确认');
      ledger.confirm(ticket);
      report({ label: '已领取完成的联盟情报奖励', ok: true });
    } catch (error) {
      if (error.notSent || (error.prompt && error.request === 'RadarGetRewardRequest')) ledger.cancel(ticket);
      report({ label: '联盟情报领奖', ok: false, error: error.message });
    }
  }
}
