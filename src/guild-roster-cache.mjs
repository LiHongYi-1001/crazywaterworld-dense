const refreshInterval = 60 * 60_000;
const retryInterval = 5 * 60_000;

export function createGuildRosterCache({ now = () => Date.now() } = {}) {
  const roles = new WeakMap();

  async function read(session, scope, load, { force = false, background = false, cachedOnly = false } = {}) {
    const { key, client, epoch, generation, current } = scope;
    let entry = roles.get(session);
    if (!entry || entry.key !== key || entry.client !== client || entry.epoch !== epoch || entry.generation !== generation) {
      const previous = entry?.key === key ? entry : null;
      entry = { key, client, epoch, generation, data: previous?.data ?? null,
        updatedAt: previous?.updatedAt ?? null, dueAt: 0, error: '', job: null };
      roles.set(session, entry);
    }
    const assertCurrent = () => {
      if (!current() || roles.get(session) !== entry) throw Error('角色或联盟已变化，请重新读取盟友名单');
    };
    const view = () => ({
      ...(entry.data ?? { state: 'unknown', members: [], reason: entry.error || '盟友名单待同步' }),
      updatedAt: entry.updatedAt, refreshing: Boolean(entry.job), refreshError: entry.error,
      stale: entry.updatedAt != null && (Boolean(entry.error) || now() - entry.updatedAt >= refreshInterval),
    });
    const refresh = () => {
      if (entry.job) return entry.job;
      entry.job = Promise.resolve().then(() => {
        assertCurrent();
        return load();
      }).then(data => {
        assertCurrent();
        if (data.state === 'unknown') throw Error(data.reason || '盟友名单未同步');
        entry.data = data;
        entry.updatedAt = now();
        entry.dueAt = entry.updatedAt + refreshInterval;
        entry.error = '';
      }).catch(error => {
        assertCurrent();
        entry.error = error.message;
        entry.dueAt = now() + retryInterval;
      }).finally(() => { entry.job = null; });
      return entry.job;
    };

    assertCurrent();
    if (cachedOnly) return view();
    if (background && (entry.job || now() < entry.dueAt)) return;
    if (!force && !background && entry.data) {
      if (!entry.job && now() >= entry.dueAt) void refresh().catch(() => {});
      return view();
    }
    if (force || entry.job || now() >= entry.dueAt) await refresh();
    assertCurrent();
    return view();
  }

  return { read, invalidate: session => roles.delete(session) };
}
