import { automationWireId, exactAutomationId } from './automation-policy.mjs';
import { getLineupPets } from './saved-lineups.mjs';

const campaignType = 5, replayType = 5;
const nativePageSize = 10, pagesPerRead = 3, seenLimit = 120, seenTtlMs = 10 * 60 * 1000;
const seenByClient = new WeakMap();
const table = (config, name) => config?.tables?.[name]?.data ?? [];
const natural = n => Number.isSafeInteger(n) && n >= 0;

export const worldBossReportRequests = new Set([
  'CampaignReportsRequest', 'CampaignReportDetailRequest', 'BattleReportRequest',
]);

function numberOption(value, limit, label) {
  if (value === null) return 0;
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,9})$/.test(value) || Number(value) >= limit)
    throw Error(label + '无效，请重新选择');
  return Number(value);
}

function scope(client, player) {
  const actor = exactAutomationId(player?.playerId ?? player?.id), world = exactAutomationId(player?.worldId);
  if (!actor || !world) throw Error('角色或区服未确认，无法读取世界 Boss 战报');
  const prior = seenByClient.get(client);
  if (prior?.actor === actor && prior.world === world && prior.epoch === client.connectionEpoch) return prior.rows;
  const rows = new Map();
  seenByClient.set(client, { actor, world, epoch:client.connectionEpoch, rows });
  return rows;
}

async function read(client, active, name, body) {
  if (!active()) throw Error('账号连接已变化，请重新打开战报');
  const response = await client.request(name + 'Request', body, name + 'Response', 8000);
  if (!active()) throw Error('账号连接已变化，请重新打开战报');
  return response;
}

function summary(config, report) {
  if (report?.type !== campaignType || !Number.isSafeInteger(report.worldBoss?.bossId) || report.worldBoss.bossId < 1)
    return null;
  const id = exactAutomationId(report.uid), time = Number(exactAutomationId(report.createTime)), bossId = report.worldBoss.bossId;
  if (!id || !natural(time) || time === 0 || time > 8_640_000_000_000) return null;
  const rawDamage = report.worldBoss.damage;
  const damage = rawDamage === 0 || rawDamage === '0' || rawDamage?.low === 0 && rawDamage.high === 0
    ? '0' : exactAutomationId(rawDamage);
  const name = table(config,'WorldBossCfg').find(row=>row.bossId===bossId)?.actName || '世界 Boss ' + bossId;
  return { id, time, name, bossId, damage };
}

export async function readWorldBossReportList(client, config, player, { page = null, active }) {
  page = numberOption(page, Math.floor(2 ** 31 / pagesPerRead), '战报页码');
  const seen = scope(client,player), reports = new Map();
  let hasNext = false;
  for (let i = 0; i < pagesPerRead; i++) {
    const pageNo = page * pagesPerRead + i;
    const {reports:items,total} = await read(client,active,'CampaignReports',{pageNo});
    if (!Array.isArray(items) || !natural(total)) throw Error('世界 Boss 战报列表未完整返回');
    for (const item of items) {
      const row = summary(config,item);
      if (row && !reports.has(row.id)) reports.set(row.id,row);
    }
    hasNext = items.length > 0 && pageNo * nativePageSize + items.length < total;
    if (!hasNext) break;
  }
  const expires = Date.now() + seenTtlMs;
  for (const [id, report] of reports) {
    seen.delete(id);
    seen.set(id,{report,expires});
  }
  while (seen.size > seenLimit) seen.delete(seen.keys().next().value);
  return { page, hasNext, reports:[...reports.values()] };
}

export async function readWorldBossReportDetail(client, config, player, { id, battle = null, active }) {
  const index = numberOption(battle, 2 ** 31, '战斗编号');
  if (typeof id !== 'string' || exactAutomationId(id) !== id) throw Error('请选择有效的世界 Boss 战报');
  const ticket = scope(client,player).get(id);
  if (!ticket || ticket.expires <= Date.now()) throw Error('请从当前账号的世界 Boss 战报列表选择明细');
  const report = ticket.report;
  const {battles} = await read(client,active,'CampaignReportDetail',{campaignId:automationWireId(id)});
  if (!Array.isArray(battles)) throw Error('世界 Boss 战报明细未完整返回');
  const info = { report, battle:index, battleCount:battles.length, pet:null, evidence:'unknown' };
  if (!battles.length) return { ...info, reason:'游戏未返回本场战斗回放，无法确认参战海兽' };
  if (index >= battles.length) throw Error('该段战斗不存在，请返回战报列表');
  const replayId = exactAutomationId(battles[index]?.replayId);
  if (!replayId) return { ...info, reason:'本场战报没有可读的回放，无法确认参战海兽' };
  const {initialData} = await read(client,active,'BattleReport',{reportId:automationWireId(replayId)});
  // 原生的世界 Boss 战报固定左方为出战玩家，右方为 Boss。只用对应类型回放中的左方队伍。
  const team = initialData?.leftTeam;
  if (initialData?.battleType !== (client.protocol?.BattleType?.BT_WORLD_BOSS ?? replayType) || !Array.isArray(team?.members) || !team.members.length)
    return { ...info, reason:'回放没有完整的己方出战队伍，无法确认参战海兽' };
  if (team.pet == null) return { ...info, evidence:'none' };
  if (typeof team.pet.petId !== 'string' || !team.pet.petId || !exactAutomationId(team.pet.uid)
    || !natural(team.pet.star) || !natural(team.pet.level))
    return { ...info, reason:'回放的己方海兽字段不完整，无法确认参战海兽' };
  const [pet] = getLineupPets(config,[team.pet]);
  return { ...info, pet, evidence:'replay' };
}
