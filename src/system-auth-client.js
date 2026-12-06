// 业务页面统一处理系统登录；不接触游戏账号和挂机状态。
(() => {
  const originalFetch = window.fetch.bind(window);
  const storageEventKey = 'cw-system-identity-changed';
  const identityWrites = new Set(['/api/auth/login', '/api/auth/logout', '/api/auth/password']);
  const identityRequests = new AbortController();
  const checkTimeout = 6000;
  let notices;
  try { notices = new BroadcastChannel('cw-system-identity'); } catch { /* 仍可接收 storage 事件。 */ }
  let pending, statusSnapshot, leaving = false, identityKey, hiddenDisplay, waitView;
  let retryMessage = '';

  function showWait(text, retry = false) {
    if (!waitView) {
      const panel = document.createElement('dialog');
      panel.id = 'system-auth-wait';
      panel.setAttribute('aria-label','系统登录检查');
      panel.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;box-sizing:border-box;margin:0;border:0;display:grid;place-items:center;padding:16px;background:#f0f5f4;color:#18343c;font:14px/1.5 system-ui,sans-serif';
      const content = document.createElement('div');
      content.style.cssText = 'max-width:24rem;padding:16px 20px;background:white;border:1px solid #c8d9d7;border-radius:8px';
      const message = document.createElement('div');
      message.setAttribute('role','status');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = '重试';
      button.style.marginTop = '10px';
      button.onclick = recheck;
      content.append(message,button);
      panel.append(content);
      panel.addEventListener('cancel', event => event.preventDefault());
      // 身份尚未确认时隐藏业务内容，在其外部显示不含账号数据的等待提示。
      document.documentElement.append(panel);
      panel.showModal();
      waitView = { panel, message, button };
    }
    waitView.message.textContent = text;
    waitView.button.hidden = !retry;
  }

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
    waitView?.panel.close();
    waitView?.panel.remove();
    waitView = null;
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
    pending?.controller.abort();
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
    if (retryMessage && !fresh) throw Error(retryMessage);
    const previous = pending;
    const request = { controller: new AbortController() };
    pending = request;
    previous?.controller.abort();
    if (hiddenDisplay) showWait('正在核对系统登录…');
    const timeout = AbortSignal.timeout(checkTimeout);
    const signal = AbortSignal.any([request.controller.signal, timeout]);
    request.result = (async () => {
      try {
        let res;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            res = await originalFetch('/api/auth/status', { cache: 'no-store', signal });
            if (res.status === 401 || res.ok || attempt === 2) break;
          } catch (err) {
            if (signal.aborted || attempt === 2) throw err;
          }
          await new Promise((r) => setTimeout(r, 500));
        }
        if (pending !== request) return pending?.result ?? (retryMessage || leaving ? null : statusSnapshot);
        signal.throwIfAborted();
        if (res.status === 401) expire();
        if (!res.ok) throw Error('系统认证状态不可用');
        const data = await res.json();
        if (pending !== request) return pending?.result ?? (retryMessage || leaving ? null : statusSnapshot);
        signal.throwIfAborted();
        const nextIdentity = data.authenticated ? data.user.id + ':' + data.csrf : '__guest__';
        if (data.enabled && !data.authenticated) expire();
        else if (identityKey !== undefined && identityKey !== nextIdentity) changeIdentity();
        if (leaving) return data;
        const recovered = Boolean(retryMessage);
        retryMessage = '';
        identityKey = nextIdentity;
        statusSnapshot = data;
        reveal();
        if (recovered) window.dispatchEvent(new Event('cw-system-auth-recovered'));
        return data;
      } catch (error) {
        if (pending !== request) return pending?.result ?? (retryMessage || leaving ? null : statusSnapshot);
        if (leaving) throw error;
        retryMessage = timeout.aborted ? '系统登录检查超时。' : '暂时无法核对系统登录。';
        cloak();
        showWait(retryMessage, true);
        throw Error(retryMessage);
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
  function recheck() {
    if (!leaving) void revalidate().catch(() => {});
  }
  function postOnPageExit(path, payload) {
    if (leaving || !statusSnapshot) return;
    const url = new URL(path, location.href);
    if (url.origin !== location.origin) return;
    const headers = { 'content-type':'application/json' };
    if (statusSnapshot.csrf) headers['x-system-csrf'] = statusSnapshot.csrf;
    // 离页时直接发送请求，避免等待认证复核或被页面请求的 AbortSignal 取消。
    void originalFetch(url, { method:'POST', headers, body:JSON.stringify(payload), keepalive:true }).catch(() => {});
  }
  window.systemAuth = { expire, check: status, revalidate, changeIdentity, postOnPageExit };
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
  if (notices) notices.onmessage = recheck;
  window.addEventListener('storage', event => {
    if (event.key === storageEventKey) recheck();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cloak();
    else recheck();
  });
  window.addEventListener('pagehide', cloak);
  window.addEventListener('pageshow', event => { if (event.persisted) recheck(); });
  recheck();
  setInterval(() => { if (!leaving && !retryMessage) status().catch(() => {}); }, 5000);
})();
