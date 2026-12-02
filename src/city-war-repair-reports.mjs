import { exactAutomationId } from './automation-policy.mjs';

const maxRows = 128, pagesPerCheck = 2, maxPages = 8;
const timeoutMs = 5000, retryMs = 15000;
const natural = n => Number.isSafeInteger(n) && n >= 0;

// 这里只保存战报身份与时间。领取状态和奖励内容变化不影响维修归属。
function reportRow(row) {
  const id = exactAutomationId(row?.uid), at = Number(exactAutomationId(row?.createTime));
  if (!id || !natural(at) || !at) return null;
  const war = row.type === 2 ? row.cityWar : null;
  if (row.type === 2 && (!/^[1-9]\d*远征船$/.test(war?.buildingId ?? '')
    || !natural(war.cityId) || !war.cityId)) return null;
  return { id, at, buildingId:war?.buildingId, cityId:war?.cityId, scenarioId:row.scenarioId || undefined };
}

export function createCityRepairReports(client) {
  const known = new Map();
  let proof, passive, scan, pending, grouped, observedTotal, retryAt = 0, generation = 0;
  const now = () => Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);

  function remember(row) {
    const previous = known.get(row.id);
    if (!previous) known.set(row.id, row);
    else if (previous.buildingId !== row.buildingId || previous.at !== row.at || previous.cityId !== row.cityId
      || previous.scenarioId !== row.scenarioId) {
      // 同一编号的回包自相矛盾，涉及的舰队在这份列表内均不能据此扣钻。
      previous.conflict ??= new Set();
      if (previous.buildingId) previous.conflict.add(previous.buildingId);
      if (row.buildingId) previous.conflict.add(row.buildingId);
      grouped = undefined;
    }
  }

  function publish(ids, since, until) {
    if ([...ids].every(id => known.has(id))) {
      proof = { ids:new Set(ids), since, until };
      grouped = undefined;
    }
  }

  function observe(rows, total) {
    if (!Array.isArray(rows)) return;
    const parsed = rows.map(reportRow);
    if ((natural(total) && observedTotal != null && observedTotal !== total) || (proof && parsed.some(row =>
      row && row.at >= proof.since && row.at <= proof.until && !proof.ids.has(row.id)))) {
      proof = grouped = passive = undefined;
    }
    if (natural(total)) observedTotal = total;
    for (const row of parsed) if (row) remember(row);
    // 复用同一连接正常分页读取的完整个人战报。总数变化、新战报通知均重置覆盖范围。
    if (natural(total) && total <= maxRows && parsed.every(Boolean)) {
      if (passive?.total !== total || now() - passive.startedAt > 15) passive = { total, startedAt:now(), ids:new Set() };
      for (const row of parsed) passive.ids.add(row.id);
      if (passive.ids.size >= total) {
        if (passive.ids.size === total) publish(passive.ids, 0, passive.startedAt);
        passive = undefined;
      }
    }
    if (known.size > maxRows * 2) {
      for (const id of known.keys()) {
        if (!proof?.ids.has(id) && !scan?.ids.has(id)) known.delete(id);
        if (known.size <= maxRows * 2) break;
      }
    }
  }

  function snapshot() {
    if (grouped) return grouped;
    grouped = Object.create(null);
    if (!proof) return grouped;
    const blocked = new Set();
    for (const id of proof.ids) {
      const row = known.get(id);
      if (row.conflict) for (const fleet of row.conflict) blocked.add(fleet);
      else if (row.buildingId && row.at >= proof.since && row.at <= proof.until) {
        (grouped[row.buildingId] ??= []).push({ id, at:row.at, cityId:row.cityId, scenarioId:row.scenarioId,
          coveredSince:proof.since, coveredUntil:proof.until });
      }
    }
    for (const fleet of blocked) delete grouped[fleet];
    return grouped;
  }

  function invalidate() {
    proof = passive = scan = grouped = observedTotal = undefined;
    retryAt = 0;
  }

  function clear() {
    generation++;
    pending = undefined;
    known.clear();
    invalidate();
  }

  async function refresh(fleets, state, current = () => true, { deadline: cycleDeadline = Infinity } = {}) {
    if (!fleets?.length || !current()) return;
    const earliest = Math.min(...fleets.map(f => f.earliest ?? f.moveStartTs));
    const latest = Math.max(...fleets.map(f => f.moveStartTs));
    if (!natural(earliest) || !natural(latest) || earliest < state.startTime || latest >= state.endTime) return;
    // 缺失战报可能晚于返航入库。即使漏收新战报推送，维修仍在进行时也会限频复查。
    if (proof && proof.since <= earliest && proof.until >= latest && (now() - proof.until) * 1000 < retryMs) return;
    if (pending || Date.now() < retryAt) return;
    const deadline = Math.min(cycleDeadline, Date.now() + timeoutMs);
    if (Date.now() >= deadline) return;
    const signature = JSON.stringify([state.worldId,state.playerId,state.guildId,state.startTime,state.endTime,earliest,latest]);
    if (scan?.signature !== signature) scan = { signature, pageNo:0, ids:new Set(), until:now(), descending:true, last:Infinity };
    const batch = scan, epoch = generation;
    let finished = false;
    const active = () => !finished && epoch === generation && batch === scan && Date.now() < deadline && current();
    retryAt = Date.now() + retryMs;
    let timer;
    const wait = new Promise(resolve => { timer = setTimeout(resolve, Math.max(1, deadline - Date.now())); });
    const read = async () => {
      for (let i = 0; i < pagesPerCheck && active(); i++) {
        const page = await client.request('CampaignReportsRequest', { pageNo:batch.pageNo }, 'CampaignReportsResponse',
          Math.max(1, deadline - Date.now()), { beforeSend:active, deadline });
        if (!active()) return;
        if (!Array.isArray(page?.reports) || !natural(page.total) || batch.total != null && page.total !== batch.total) {
          scan = undefined;
          return;
        }
        batch.total = page.total;
        for (const raw of page.reports) {
          const row = reportRow(raw);
          if (!row || batch.ids.size >= maxRows) { scan = undefined; return; }
          remember(row);
          if (batch.ids.has(row.id)) { scan = undefined; return; }
          batch.ids.add(row.id);
          if (row.at > batch.last) batch.descending = false;
          batch.last = row.at;
        }
        batch.pageNo++;
        const complete = batch.ids.size === batch.total;
        // 服务器按新到旧分页。页末与候选下界同秒时继续翻页，时序混乱则要求整表齐全。
        if (complete || batch.descending && batch.last < earliest && batch.ids.size < batch.total) {
          publish(batch.ids, complete ? 0 : batch.last + 1, batch.until);
          scan = undefined;
          return;
        }
        if (!page.reports.length || batch.ids.size > batch.total || batch.pageNo >= maxPages) { scan = undefined; return; }
      }
    };
    pending = Promise.race([read(), wait]).catch(() => {}); // 战报读取失败时仍可按原派遣凭据核对。
    try { await pending; }
    finally {
      finished = true;
      clearTimeout(timer);
      if (epoch === generation) pending = undefined;
    }
  }

  return { observe, clear, snapshot, refresh, invalidate, nextCheckAt:() => retryAt };
}
