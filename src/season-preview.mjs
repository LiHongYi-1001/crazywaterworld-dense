import { exactAutomationId } from './automation-policy.mjs';
import { readMailbox } from './mail.mjs';
import { readReportSnapshot } from './missing-rewards.mjs';

function quantity(value) {
  if (value === 0 || value === '0' || (value?.high === 0 && value.low === 0)) return '0';
  const amount = exactAutomationId(value);
  if (!amount) throw Error('赛季分数或功勋数量待确认');
  return amount;
}

function rankRow(row) {
  if (!Number.isSafeInteger(row?.rank) || row.rank < 1) throw Error('赛季名次待确认');
  return { rank:row.rank, playerId:exactAutomationId(row.playerId), name:row.nickname || '未知玩家',
    score:row.score == null ? null : quantity(row.score) };
}

async function playerRank(read, playerId, type, list) {
  const rows = [], ids = new Set();
  let mine = null, totalPages;
  for (let page = 1; page <= 50; page++) {
    const result = await read('SeasonRankPlayer', { type, page });
    if (!Array.isArray(result?.player)) throw Error('赛季榜单待同步');
    if (result.myRank?.rank > 0) {
      const row = rankRow(result.myRank);
      if (row.playerId && row.playerId !== playerId) throw Error('榜单中的本人身份已变化');
      if (mine && (mine.rank !== row.rank || mine.score !== row.score)) throw Error('本人排名正在变化，请刷新');
      mine = row;
    }
    const maxPage = result.maxPage ?? (page === 1 && !result.player.length ? 0 : null);
    if (list && (!Number.isSafeInteger(maxPage) || maxPage < 0 || totalPages != null && maxPage !== totalPages
      || maxPage < page && (page !== 1 || result.player.length))) throw Error('赛季榜单分页待同步');
    totalPages ??= maxPage;
    if (list && !result.player.length && maxPage > 0) throw Error('赛季榜单分页不完整');
    for (const entry of result.player) {
      const row = rankRow(entry);
      if (row.rank !== rows.length + 1 || (row.playerId && ids.has(row.playerId)))
        throw Error('赛季榜单正在变化，请刷新');
      rows.push(row);
      if (row.playerId) ids.add(row.playerId);
      if (rows.length === 50) break;
    }
    if (!list || rows.length === 50 || page >= maxPage) break;
  }
  const ownRow = rows.find(row => row.playerId === playerId);
  if (mine && ownRow && (mine.rank !== ownRow.rank || mine.score !== ownRow.score)) throw Error('本人排名正在变化，请刷新');
  return { rows, mine:mine ?? ownRow ?? null };
}

async function guildRank(read, player) {
  const id = exactAutomationId(player.guildId);
  if (player.guildId == null) throw Error('当前联盟待同步');
  if (!id || BigInt(id) % 1000n === 0n) return { status:'未加入联盟' };
  const result = await read('SeasonRankGuild');
  if (!Array.isArray(result?.guild)) throw Error('赛季联盟榜待同步');
  const own = result.guild.filter(row => exactAutomationId(row.guildId) === id);
  if (own.length > 1) throw Error('联盟榜返回重复名次');
  if (!own.length) return { status:'本盟未上榜' };
  return rankRow(own[0]);
}

async function pendingMerit(client, enabled) {
  const mail = await readMailbox(client, enabled);
  const reports = await readReportSnapshot(client, enabled);
  if (!mail || !reports.complete) throw Error(reports.reason || '邮件或战报未完整同步');
  const sources = [];
  function collect(label, time, claimed, assets) {
    const merits = (assets ?? []).filter(row => row.id === '功勋');
    if (!merits.length) return;
    if (typeof claimed !== 'boolean') throw Error('功勋领取状态待确认');
    if (claimed) return;
    const amount = merits.reduce((sum, row) => sum + BigInt(quantity(row.num)), 0n);
    if (amount > 0n) sources.push({ label, time:exactAutomationId(time), amount:String(amount) });
  }
  for (const row of mail.values()) collect(row.subject || '系统邮件', row.sendTime, row.got, row.attachment?.assets?.asset);
  for (const row of reports.reports.values()) collect(row.cityWar ? '城战战报' : row.treasureLoot ? '货轮战报' : '战斗战报',
    row.createTime, row.received, row.rewards?.assetPackage?.asset);
  return { pending:String(sources.reduce((sum, row) => sum + BigInt(row.amount), 0n)), sources };
}

export async function readSeasonPreview(client, player, kind, enabled = () => true) {
  const playerId = exactAutomationId(player?.playerId), worldId = exactAutomationId(player?.worldId);
  if (!playerId || !worldId) throw Error('请连接当前角色后查看赛季');
  const actor = () => enabled() && exactAutomationId(player.playerId) === playerId && exactAutomationId(player.worldId) === worldId;
  const read = async (name, body = {}) => {
    if (!actor()) throw Error('当前角色连接已变化，请刷新');
    const result = await client.request(name + 'Request', body, name + 'Response', 8000);
    if (!actor()) throw Error('当前角色连接已变化，请刷新');
    return result;
  };
  const season = Number(BigInt(worldId) / 1000000n % 1000n) || null;
  if (kind === 'mail') {
    let changed = false;
    const observe = ({name}) => {
      if (name === 'QuickGotReadEmailRequest' || name === 'QuickGotCampaignReportRequest') changed = true;
    };
    client.on?.('request-sent', observe);
    try {
      const result = await pendingMerit(client, actor);
      if (changed || !actor()) throw Error('邮件或战报领取状态已变化，请刷新');
      return { season, ...result };
    } finally { client.off?.('request-sent', observe); }
  }
  if (kind === 'merit' || kind === 'tech') return { season, ...await playerRank(read, playerId, kind === 'merit' ? 0 : 1, true) };
  if (kind !== 'overview') throw Error('请选择赛季总览页签');
  const info = await read('SeasonRankInfo');
  const overview = { season, midEndTime:exactAutomationId(info?.midEndTime), endTime:exactAutomationId(info?.endTime) };
  for (const [key, loader] of [
    ['merit', async () => (await playerRank(read, playerId, 0, false)).mine],
    ['tech', async () => (await playerRank(read, playerId, 1, false)).mine],
    ['guild', () => guildRank(read, player)],
  ]) {
    try { overview[key] = await loader(); }
    catch (error) {
      if (!actor()) throw error;
      overview[key] = { status:error.message };
    }
  }
  return overview;
}
