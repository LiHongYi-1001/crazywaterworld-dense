export const CITY_WAR_CHECK_MS = 8_000;
export const CITY_WAR_READ_MS = 2_500;
export const CITY_WAR_CONFIRM_MS = 1_500;
export const CITY_WAR_RETRY_MS = 1_500;

const cityWarTimeout = () => Object.assign(Error('本轮城战复核超时'), { code:'CITY_WAR_TIMEOUT' });

export function cityWarReadTimeout(deadline, cap = CITY_WAR_READ_MS) {
  const remaining = Math.min(cap, Math.floor(deadline - Date.now()));
  if (!Number.isFinite(remaining) || remaining < 1) throw cityWarTimeout();
  return remaining;
}

export function cityWarDeadlineError(error) {
  return ['CITY_WAR_TIMEOUT','REQUEST_PRE_SEND_TIMEOUT','REQUEST_RESPONSE_TIMEOUT','READ_ACQUIRE_TIMEOUT']
    .includes(error?.code) || /超时|timeout waiting|安全读取时隙/i.test(error?.message ?? '');
}

// 地图加载不使用游戏连接，超时后本轮停止使用其结果。
export async function waitCityWarMap(work, deadline) {
  const ms = cityWarReadTimeout(deadline);
  let timer;
  const expiry = new Promise((_, reject) => { timer = setTimeout(() => reject(cityWarTimeout()), ms); });
  try { return await Promise.race([work(), expiry]); }
  finally { clearTimeout(timer); }
}
