// 奖励开放日期的最小公共依赖；不注册旧主线奖励执行器。
import { exactAutomationId } from './automation-policy.mjs';
export function seasonOf(player) {
  const id = exactAutomationId(player?.worldId);
  return id ? Number((BigInt(id) / 1000000n) % 1000n) : 0;
}
export function gameplayOpenDay(config, player, gameplay) {
  const days = config?.tables?.GameplayOpenCfg?.data?.find(row => row.gameplay === gameplay)?.openDays;
  if (!Array.isArray(days) || !days.length) return 0;
  const value = days[Math.min(Math.max(seasonOf(player), 1), days.length) - 1];
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}
export function worldOpenDays(player, now) {
  const exact = exactAutomationId(player?.worldOpenTime);
  if (!exact || BigInt(exact) > BigInt(Number.MAX_SAFE_INTEGER) || !Number.isSafeInteger(now)) return null;
  const opened = Number(exact);
  if (opened > now) return null;
  const start = Math.floor((opened + 28800) / 86400) * 86400 - 28800;
  return Math.floor((now - start) / 86400) + 1;
}
