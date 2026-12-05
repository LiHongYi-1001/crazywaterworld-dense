// 扫描只读服务器时间和名单。派遣仍由挂机的账号队列重新读取完整状态后执行。
const currentSchedules = new WeakMap();

export function fleetScanView(client, key) {
  return currentSchedules.get(client)?.get(key)?.view() ?? null;
}

export function createFleetScanSchedule(client, { active, wake, scheduleObservation = work => work(), now = Date.now, armTimer = setTimeout, clearTimer = clearTimeout }) {
  const scans = new Map();
  currentSchedules.set(client, scans);
  const offset = () => client.serverClockOffsetMs || 0;
  const serverNow = () => now() + offset();
  let mainBusy = false, timer = null, reading = null, disposed = false;
  const running = () => !disposed && active() && client.connected !== false;

  function arm() {
    clearTimer(timer);
    timer = null;
    if (!mainBusy || reading || !running() || !client.interleaveRead) return;
    const upcoming = [...scans.values()].sort((a, b) => a.readAt() - b.readAt())[0];
    if (!upcoming || !Number.isFinite(upcoming.readAt())) return;
    timer = armTimer(() => {
      timer = null;
      if (!mainBusy || !running() || upcoming.readAt() > now()) return arm();
      reading = upcoming.observe().finally(() => { reading = null; arm(); });
    }, Math.max(0, Math.min(2147483647, upcoming.readAt() - now())));
    timer?.unref?.();
  }

  function track(key, { enabled, intervalMs, deferAt = () => 0, canRead = () => true, read, hourlyFallback = false }) {
    let pollAt = 0, serverAt = Infinity, requestedAt = Infinity, scanAfter = 0;
    let version = 0, checking = false, checked = null;
    const ready = () => running() && enabled();
    const nextAt = () => ready() && !checking
      ? Math.max(deferAt(), Math.min(pollAt, serverAt - offset(), requestedAt)) : Infinity;
    const delay = () => {
      const value = intervalMs();
      return Number.isFinite(value) && value > 0 ? value : 15000;
    };
    const boundary = (seconds, started) => Math.min(Infinity, ...(seconds ?? [])
      .filter(time => Number.isSafeInteger(time) && time * 1000 > started).map(time => time * 1000));
    const nextHour = timestamp => (Math.floor(timestamp / 3600000) + 1) * 3600000;

    const scan = {
      nextAt,
      readAt: () => canRead() ? Math.max(nextAt(), scanAfter) : Infinity,
      view: () => {
        if (!ready()) return null;
        const at = nextAt();
        return { ...checked, checking, due:at <= now(),
          nextCheck: Number.isFinite(at) ? Math.ceil((Math.max(now(), at) + offset()) / 1000) : null };
      },
      invalidate(waitMs = 0) {
        version++;
        requestedAt = Math.min(requestedAt, now() + waitMs);
        scanAfter = 0;
        arm();
        if (ready()) wake();
      },
      async observe() {
        const readingVersion = version, started = serverNow();
        const current = () => mainBusy && ready() && !checking && version === readingVersion
          && nextAt() <= now() && canRead();
        let result;
        try {
          await scheduleObservation(() => current() && client.interleaveRead(async () => {
            if (current()) result = await read(current);
          }, { acquireTimeout: 2000, whileCurrent: current }));
        } catch { /* 无安全读取时隙或回包失败，仍交给账号队列复核。 */ }
        if (!current()) return;
        const nextBoundary = boundary(result?.times, started);
        const retry = result ? delay() : Math.min(delay(), 2000);
        scanAfter = Math.min(now() + retry, nextBoundary - offset());
        if (scanAfter <= now()) scanAfter = now() + delay();
        if (result?.note) checked = { checkedAt: Math.floor(serverNow() / 1000), note: result.note };
      },
      async check(work) {
        if (nextAt() > now()) return false;
        const started = serverNow(), checkingVersion = version;
        checking = true;
        requestedAt = Infinity;
        arm();
        let result;
        try { result = await work(); }
        finally {
          checking = false;
          const nextBoundary = boundary(result?.times, started);
          if (result?.times || !Number.isFinite(serverAt) || serverAt <= started) {
            serverAt = Number.isFinite(nextBoundary) ? nextBoundary : hourlyFallback ? nextHour(started) : Infinity;
          }
          pollAt = result?.quiet && Number.isFinite(nextBoundary) ? Infinity : now() + delay();
          if (Number.isFinite(result?.earlierAt) && result.earlierAt > now())
            pollAt = Math.min(pollAt, result.earlierAt);
          if (checkingVersion === version) scanAfter = 0;
          if (result?.note && ready()) checked = { checkedAt: Math.floor(serverNow() / 1000), note: result.note };
          arm();
        }
        return true;
      },
    };
    scans.set(key, scan);
    return scan;
  }

  return {
    track,
    async duringMain(work) {
      mainBusy = true;
      arm();
      try { return await work(); }
      finally { mainBusy = false; arm(); }
    },
    clockChanged() { arm(); wake(); },
    dispose() {
      disposed = true;
      clearTimer(timer);
      if (currentSchedules.get(client) === scans) currentSchedules.delete(client);
    },
  };
}
