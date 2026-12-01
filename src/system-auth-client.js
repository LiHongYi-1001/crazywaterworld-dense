// 业务页面统一处理系统登录；不接触游戏账号和挂机状态。
(() => {
  const originalFetch = window.fetch.bind(window);
  const storageEventKey = 'cw-system-identity-changed';
  const identityWrites = new Set(['/api/auth/login', '/api/auth/logout', '/api/auth/password']);
  const identityRequests = new AbortController();
  let notices;
  try { notices = new BroadcastChannel('cw-system-identity'); } catch { /* 仍可接收 storage 事件。 */ }
  let pending, statusSnapshot, leaving = false, identityKey, hiddenDisplay;

  function cloak() {
    if (hiddenDisplay) return;
    const style = document.body.style;
    hiddenDisplay = { value: style.getPropertyValue('display'), priority: style.getPropertyPriority('display') };
    style.setProperty('display', 'none', 'important');
  }
  function reveal() {
    if (!hiddenDisplay || document.hidden || leaving) return;
    document.body.style.setProperty('display', hiddenDisplay.value, hiddenDisplay.priority);
    hiddenDisplay = null;
  }
  function notifyIdentityChange() {
    if (notices) notices.postMessage(null);
    else {
      try { localStorage.setItem(storageEventKey, Date.now() + ':' + Math.random()); } catch { /* 定时复核继续可用。 */ }
    }
  }
  function leave() {
    if (leaving) return;
    leaving = true;
    cloak();
    identityRequests.abort();
    window.dispatchEvent(new Event('cw-system-identity-invalidated'));
    document.body.replaceChildren();
    return true;
  }
  function changeIdentity() {
    if (!leave()) return;
    history.replaceState(null, '', '/#tab-general');
    location.reload();
  }
  function expire(returnToSystem = false) {
    if (leave()) location.replace(returnToSystem === true ? '/login?next=%2Fsystem' : '/login');
  }
  async function status(fresh = false) {
    if (leaving) throw Error('登录已失效');
    if (pending && !fresh) return pending.result;
    const previous = pending;
    const request = { controller: new AbortController() };
    pending = request;
    previous?.controller.abort();
    request.result = (async () => {
      try {
        const res = await originalFetch('/api/auth/status', { cache: 'no-store', signal: request.controller.signal });
        if (!res.ok) throw Error('系统认证状态不可用');
        const data = await res.json();
        if (pending !== request) return pending?.result ?? statusSnapshot;
        const nextIdentity = data.authenticated ? data.user.id + ':' + data.csrf : '__guest__';
        if (data.enabled && !data.authenticated) expire();
        else if (identityKey !== undefined && identityKey !== nextIdentity) changeIdentity();
        else reveal();
        identityKey = nextIdentity;
        statusSnapshot = data;
        return data;
      } catch (error) {
        if (pending !== request) return pending?.result ?? statusSnapshot;
        throw error;
      } finally {
        if (pending === request) pending = null;
      }
    })();
    return request.result;
  }
  function revalidate() {
    cloak();
    return status(true);
  }
  window.systemAuth = { expire, check: status, revalidate, changeIdentity };
  window.fetch = async (input, options = {}) => {
    if (leaving) throw Error('登录已失效');
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.href);
    if (url.origin !== location.origin) return originalFetch(input, options);
    const method = (options.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const writing = !['GET', 'HEAD', 'OPTIONS'].includes(method);
    if (writing || hiddenDisplay || !statusSnapshot) {
      const current = await status();
      if (leaving || !current) throw Error('请先登录');
      const headers = new Headers(options.headers || (input instanceof Request ? input.headers : undefined));
      if (writing && current.csrf) headers.set('x-system-csrf', current.csrf);
      options = { ...options, headers };
    }
    const signal = options.signal ?? (input instanceof Request ? input.signal : undefined);
    options = { ...options, signal: signal ? AbortSignal.any([identityRequests.signal, signal]) : identityRequests.signal };
    const res = await originalFetch(input, options);
    if (leaving) throw Error('登录已失效');
    if (writing && res.ok && identityWrites.has(url.pathname)) notifyIdentityChange();
    if (res.status === 401 && !url.pathname.startsWith('/api/auth/')) expire();
    return res;
  };
  if (notices) notices.onmessage = () => { if (!leaving) revalidate().catch(expire); };
  window.addEventListener('storage', event => {
    if (event.key === storageEventKey && !leaving) revalidate().catch(expire);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cloak();
    else if (!leaving) revalidate().catch(expire);
  });
  window.addEventListener('pagehide', cloak);
  window.addEventListener('pageshow', event => { if (event.persisted && !leaving) revalidate().catch(expire); });
  revalidate().catch(expire);
  setInterval(() => { if (!leaving) status().catch(expire); }, 5000);
})();
