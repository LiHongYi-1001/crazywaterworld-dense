import { limitOrUnlimited } from './configured-limits.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { readSpendState } from './spend-evidence.mjs';

const chip = '挂机徽章';
const upgradeRequest = 'UpgradeAfkLevelRequest';
const upgradeResponse = 'UpgradeAfkLevelResponse';

export function afkClaimAt(info, hours = 0) {
  const finish = Number(info?.afkFinishTime), start = Number(info?.afkStartTime);
  if (!Number.isSafeInteger(finish) || finish <= 0) return null;
  return Number.isSafeInteger(start) && start > 0 && Number.isSafeInteger(hours) && hours > 0
    ? Math.min(start + hours * 3600, finish) : finish;
}

export function planAfkUpgrade(config, level, mainlineStage, owned, reserve, remaining) {
  const cap = config?.afkMaxLevel?.(mainlineStage);
  const levels = config?.tables?.OfflineCfg?.data;
  if (!Array.isArray(levels) || ![level, cap, owned, reserve, remaining].every(Number.isSafeInteger) || level < 1 || mainlineStage < 1) return null;
  const rows = new Map(levels.map(row => [row.level, row.consume]));
  let cost = 0, choice = null;
  for (let count = 1; count <= Math.min(remaining, cap - level, 10); count++) {
    const need = rows.get(level + count);
    if (!Array.isArray(need) || need.length !== 2 || need[0] !== chip ||
        !Number.isSafeInteger(need[1]) || need[1] <= 0) break;
    cost += need[1];
    if (cost > owned - reserve) break;
    if (count === 1 || count === 5 || count === 10) choice = { count, cost, target:level + count };
  }
  return choice;
}

export async function runAfkUpgrades(client, protocol, config, player, { ledger, getSettings, enabled, report, changed }) {
  const actor = [exactAutomationId(player?.worldId), exactAutomationId(player?.playerId)];
  if (!actor.every(Boolean) || !protocol?.[upgradeRequest] || !protocol?.[upgradeResponse] || !ledger) return;
  const epoch = client.connectionEpoch, options = getSettings().afk;
  const beforeSend = () => enabled() && client.connected !== false && client.connectionEpoch === epoch && getSettings()?.afk === options;
  const prefix = 'afkUpgrade:' + actor.join(':') + ':';
  let confirmedStock = Infinity;
  for (let remaining = limitOrUnlimited(options.maxLevelsPerRound); remaining > 0 && beforeSend();) {
    const { afkInfo } = await readSpendState(client, 'AfkInfo');
    const level = afkInfo?.level;
    if (!Number.isSafeInteger(level) || level < 1) return;
    for (const [key, record] of Object.entries(ledger.keyRecords({prefixes:[prefix]}))) {
      if (!key.startsWith(prefix)) continue;
      if (!Number.isSafeInteger(record.details?.target) || level < record.details.target) {
        report({ label:'升级挂机等级', skipped:true, reason:'上次挂机升级结果待核对' });
        return;
      }
      if (!record.confirmed) ledger.resolveKey(key, true);
      ledger.releaseCompletedKey(key);
    }
    const bag = await readSpendState(client, 'AllItem');
    if (!Array.isArray(bag?.items)) return;
    const rows = bag.items.filter(item => item.itemId === chip);
    if (rows.some(row => !Number.isSafeInteger(row.num) || row.num < 0)) return;
    const owned = Math.min(confirmedStock, rows.reduce((total, row) => total + row.num, 0));
    const plan = planAfkUpgrade(config, level, player.mainlineStage, owned, options.keepChips, remaining);
    if (!plan || !beforeSend()) return;
    const fresh = await readSpendState(client, 'AfkInfo');
    if (fresh?.afkInfo?.level !== level || !beforeSend()) return;
    const key = prefix + level;
    const ticket = ledger.reserve({}, {}, {}, { uniqueKey:key, details:{ kind:'afkUpgrade', target:plan.target } });
    const label = '挂机等级 ' + level + ' → ' + plan.target + '，消耗定位芯片 ×' + plan.cost;
    try {
      const reply = await client.request(upgradeRequest, { level:plan.count }, upgradeResponse, 15000, { beforeSend });
      if (reply?.level !== plan.target) throw Error('升级回执未确认目标等级');
      ledger.confirm(ticket);
      confirmedStock = owned - plan.cost;
      changed?.();
      report({ label, ok:true, status:'confirmed' });
      remaining -= plan.count;
    } catch (error) {
      const rejected = error.notSent || error.prompt && error.request === upgradeRequest;
      if (rejected) ledger.cancel(ticket);
      else changed?.();
      report({ label, ok:false, status:rejected ? 'rejected' : 'pending', error:error.message });
      return;
    }
  }
}
