import { AsyncLocalStorage } from 'node:async_hooks';

export const defaultResourceLimits = Object.freeze({ automationConcurrency:1, manualConcurrency:2, accountsPerUser:2 });
export const MAX_MANUAL_CONCURRENCY = 10;
export const MANUAL_REFRESH_HEADER = 'x-cw-manual-refresh';

export const queryPosts = new Set([
  '/api/settings/preview', '/api/settings/validate', '/api/shops/check',
  '/api/world/chip-mine/preview', '/api/gift-codes/preview', '/api/gift-codes/library/channels/preview',
]);
export function consoleRequestSource(method, pathname, refreshHeader) {
  const query = method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || method === 'POST' && queryPosts.has(pathname);
  return query && refreshHeader !== '1' ? 'view' : 'manual';
}

// 供路由和页面共用。同一个批量请求按实际目标账号占用，停止操作始终可用。
export function manualSlotScope(method, pathname, jsonBody) {
  if (!pathname.startsWith('/api/')) return null;
  if (method === 'POST' && (pathname.endsWith('/stop') || pathname === '/api/disconnect')) return null;
  if (pathname === '/api/accounts/pause') return jsonBody().paused === true ? null : 'account';
  if (/^\/api\/accounts(?:\/|$)/.test(pathname)) return ['/api/accounts/month-cards','/api/accounts/resources'].includes(pathname) ? 'account' : null;
  if (/^\/api\/(?:art|events|logs|capture|resources)(?:\/|$)/.test(pathname)) return pathname === '/api/resources/today' ? 'account' : null;
  if (pathname === '/api/gift-codes/candidates') return 'candidates';
  if (pathname === '/api/gift-codes/preview') return 'preview';
  if (pathname === '/api/gift-codes/redeem') return 'redeem';
  if (/^\/api\/gift-codes\//.test(pathname)) return null;
  return 'account';
}

export function validResourceLimits(value) {
  return value && Number.isSafeInteger(value.automationConcurrency) && value.automationConcurrency >= 1
    && Number.isSafeInteger(value.manualConcurrency) && value.manualConcurrency >= 1 && value.manualConcurrency <= MAX_MANUAL_CONCURRENCY
    && Number.isSafeInteger(value.accountsPerUser) && value.accountsPerUser >= 0;
}

let source;
export const withResourceSource = (kind, work) => (source ??= new AsyncLocalStorage()).run(kind, work);
export const resourceSource = () => source?.getStore() ?? 'automation';

const busy = () => Object.assign(Error('操作频繁'), {
  status:429, code:'ACCOUNT_RESOURCE_BUSY', notSent:true, released:true,
});
const releaseView = () => {};
// 只有真正发往游戏的页面读取需要保护网关。独立维持原默认的两笔在途请求。
const VIEW_WIRE_CONCURRENCY = 2;

// 各账号独立。HTTP 准入、挂机步骤和在途游戏请求分别计数，长连接不占名额。
export function createAccountResources(initial = defaultResourceLimits) {
  let limits = typeof initial === 'function' ? null : initial;
  const lanes = new Map();
  const jobs = new AsyncLocalStorage();
  const limitOf = lane => {
    if (lane === 'viewWire') return VIEW_WIRE_CONCURRENCY;
    const policy = limits ??= initial();
    return lane.startsWith('manual') ? policy.manualConcurrency : policy.automationConcurrency;
  };

  function pump(state) {
    while (state.active < limitOf(state.lane) && state.waiting.size) {
      const waiter = state.waiting.values().next().value;
      state.waiting.delete(waiter);
      waiter.grant();
    }
    if (!state.active && !state.waiting.size) lanes.delete(state.key);
  }

  function acquireSlot(id, lane, { deadline = Infinity, signal, timeoutError = busy } = {}) {
    if (signal?.aborted) throw signal.reason;
    if (Date.now() >= deadline) throw timeoutError();
    // 页面自动读取仍走原有协议时隙和回包校验，不占手动或挂机的执行名额。
    if (lane === 'viewJob') return releaseView;
    const limit = limitOf(lane);
    const key = lane + ':' + id;
    let state = lanes.get(key);
    if (!state) {
      state = { id, key, lane, active:0, waiting:new Set() };
      lanes.set(key, state);
    }
    const take = () => {
      state.active++;
      let open = true;
      return () => {
        if (!open) return;
        open = false;
        state.active--;
        pump(state);
      };
    };
    if (!state.waiting.size && state.active < limit) return take();
    if (lane === 'manualHttp') throw busy();
    return new Promise((resolve, reject) => {
      let timer;
      const clear = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
      const abort = () => waiter.cancel(signal?.aborted ? signal.reason : timeoutError());
      const waiter = { cancel(error) {
        if (state.waiting.delete(waiter)) { clear(); reject(error); }
      }, grant() {
        clear();
        if (signal?.aborted || Date.now() >= deadline) reject(signal?.aborted ? signal.reason : timeoutError());
        else resolve(take());
      } };
      state.waiting.add(waiter);
      if (Number.isFinite(deadline)) timer = setTimeout(abort, Math.max(0, deadline-Date.now()));
      signal?.addEventListener('abort', abort, { once:true });
    });
  }

  function acquire(id, lane, options) {
    try { return acquireSlot(id, lane, options); }
    catch (error) { return Promise.reject(error); }
  }

  async function run(id, lane, work, options) {
    const release = await acquire(id, lane, options);
    try { return await work(); } finally { release(); }
  }
  return {
    acquire, run,
    manualLimit:() => limitOf('manualHttp'),
    enterManual:id => acquireSlot(id, 'manualHttp'),
    job(id, work, {independent = false} = {}) {
      const lane = resourceSource()+'Job', parent = jobs.getStore();
      if (!independent && parent?.active && parent.id === id && parent.lane === lane) return work();
      return run(id, lane, async () => {
        const scope = {id, lane, active:true};
        try { return await jobs.run(scope, work); } finally { scope.active = false; }
      });
    },
    cancelWaiting(id) {
      for (const state of lanes.values()) {
        if (id !== undefined && state.id !== id) continue;
        for (const waiter of state.waiting) waiter.cancel(Object.assign(Error('账号状态已变化，排队操作已取消'), {
          status:409, code:'ACCOUNT_RESOURCE_CANCELLED', notSent:true, released:true,
        }));
      }
    },
    update(next) {
      limits = next;
      for (const state of lanes.values()) pump(state);
    },
  };
}
