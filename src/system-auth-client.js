// 业务页面统一处理系统登录；不接触游戏账号和挂机状态。
(() => {
  const originalFetch = window.fetch.bind(window);
  let statusPromise = null, leaving = false, identityKey;
  function changeIdentity() {
    if (leaving) return;
    leaving = true; document.body.replaceChildren(); history.replaceState(null, '', '/#tab-general'); location.reload();
  }
  function expire() {
    if (leaving) return;
    leaving = true;
    document.body.replaceChildren();
    location.replace('/login');
  }
  async function status() {
    const res = await originalFetch('/api/auth/status', { cache: 'no-store' });
    if (!res.ok) throw Error('系统认证状态不可用');
    const data = await res.json();
    const nextIdentity = data.authenticated ? data.user.id : '__guest__';
    if (identityKey !== undefined && identityKey !== nextIdentity) changeIdentity();
    identityKey = nextIdentity;
    if (data.enabled && !data.authenticated) expire();
    return data;
  }
  window.systemAuth = { expire, check: status, changeIdentity };
  window.fetch = async (input, options = {}) => {
    if (leaving) throw Error('登录已失效');
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.href);
    const method = (options.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (url.origin === location.origin && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      statusPromise ??= status().finally(() => { statusPromise = null; });
      const current = await statusPromise;
      if (leaving) throw Error('请先登录');
      const headers = new Headers(options.headers || (input instanceof Request ? input.headers : undefined));
      if (current.csrf) headers.set('x-system-csrf', current.csrf);
      options = { ...options, headers };
    }
    const res = await originalFetch(input, options);
    if (url.origin === location.origin && res.status === 401 && !url.pathname.startsWith('/api/auth/')) expire();
    return res;
  };
  status().catch(expire);
  setInterval(() => { if (!leaving) status().catch(expire); }, 5000);
  window.addEventListener('pageshow', event => { if (event.persisted) status().catch(expire); });
})();
