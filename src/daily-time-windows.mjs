// 每日时段用北京时间，开始分钟包含在内，结束分钟除外。
export const dailyWindowPattern = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;

function windowBounds(window) {
  const match = dailyWindowPattern.exec(window);
  if (!match) return null;
  return [Number(match[1]) * 3600 + Number(match[2]) * 60, Number(match[3]) * 3600 + Number(match[4]) * 60];
}

export function inDailyWindows(windows, now) {
  if (!windows?.length) return true;
  if (!Number.isFinite(now)) return false;
  const second = (now + 28800) % 86400;
  return windows.some(window => {
    const bounds = windowBounds(window);
    if (!bounds) return false;
    const [start, end] = bounds;
    return start === end || (start < end ? second >= start && second < end : second >= start || second < end);
  });
}

export function nextDailyWindowStart(windows, now) {
  if (!windows?.length || !Number.isFinite(now)) return null;
  const dayStart = Math.floor((now + 28800) / 86400) * 86400 - 28800;
  let next = Infinity;
  for (const window of windows) {
    const bounds = windowBounds(window);
    if (!bounds) continue;
    const [start, end] = bounds;
    if (start === end) return null;
    const today = dayStart + start;
    next = Math.min(next, today > now ? today : today + 86400);
  }
  return Number.isFinite(next) ? next : null;
}

export function nextDailyWindowChange(windows, now) {
  if (!windows?.length || !Number.isFinite(now)) return null;
  const day = Math.floor((now + 28800) / 86400) * 86400 - 28800;
  const open = inDailyWindows(windows, now);
  const candidates = windows.flatMap(value => windowBounds(value) ?? []).map(boundary => {
    const today = day + boundary;
    return today > now ? today : today + 86400;
  });
  return candidates.sort((a, b) => a - b).find(boundary => inDailyWindows(windows, boundary) !== open) ?? null;
}
