import { randomBytes, createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { AuthError, REMEMBER_LOGIN_DAYS, openAuthStore, passwordMatches, passwordRecord, publicUser, usernameOf, displayNameOf, audit, initializeAdmin, canonicalHttpOrigin, verifyAdminSetup, userLimitFields, effectiveResourceLimits } from './system-auth-store.mjs';
import { atomicJson, cachedFileReader, readJson, withFileLock } from './json-store.mjs';
import { loginPage } from './system-auth-pages.mjs';
import { MAX_MANUAL_CONCURRENCY, validResourceLimits } from './account-resource-limits.mjs';

const COOKIE = 'cw_system_session';
const LIFETIME = 12 * 60 * 60 * 1000;
const REMEMBER_LIFETIME = REMEMBER_LOGIN_DAYS * 24 * 60 * 60 * 1000;
const digest = value => createHash('sha256').update(value).digest('hex');
const rememberCsrf = token => digest('cw-system-remember-csrf:' + token);

const sessionCookies = req => (req.headers.cookie ?? '').split(';').map(v => v.trim()).filter(v => v.startsWith(COOKIE + '='));
const readToken = req => {
  const values = sessionCookies(req);
  const token = values.length === 1 ? values[0].slice(COOKIE.length + 1) : '';
  return /^[a-f0-9]{64}$/.test(token) ? token : '';
};
function json(res, value, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(value));
}
function html(res, content) {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin',
    'content-security-policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" });
  res.end(content);
}
async function readBody(req) {
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16384) throw new AuthError('请求内容过大', 413);
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try { const value = JSON.parse(text || '{}'); if (!value || Array.isArray(value) || typeof value !== 'object') throw Error(); return value; }
  catch { throw new AuthError('请求格式错误'); }
}

export function createSystemAuth(directory, { now = Date.now, withUserDeletion = (_id, remove) => remove(),
  gameAccountCounts = () => new Map(), resourceLimitsChanged = () => {}, previewUserGames, manageUserGames,
  pendingDisposition = () => null } = {}) {
  const store = openAuthStore(directory), sessions = new Map(), attempts = new Map(), streams = new Map();
  const revocationWatches = new Set();
  let closed = false;
  const context = new AsyncLocalStorage();
  const rememberFile = path.join(directory, 'system-remember-sessions.json');
  function readRememberRecords() {
    const data = readJson(rememberFile, { version:1, sessions:{} });
    if (data?.version !== 1 || !data.sessions || typeof data.sessions !== 'object' || Array.isArray(data.sessions))
      throw new AuthError('记住登录记录不可用', 503);
    return data.sessions;
  }
  const rememberRecords = cachedFileReader(rememberFile, readRememberRecords);
  function changeRememberRecords(update) {
    try {
      return withFileLock(rememberFile, () => {
        const records = readRememberRecords();
        update(records);
        atomicJson(rememberFile, { version:1, sessions:records });
      });
    } catch { throw new AuthError('记住登录记录暂不可用，请稍后重试', 503); }
  }
  function rememberedSession(key) {
    try {
      const record = rememberRecords()[key];
      return record && typeof record.userId === 'string' && Number.isSafeInteger(record.version)
        && Number.isSafeInteger(record.expiresAt) ? record : null;
    } catch { return null; }
  }
  function sessionByKey(key, data = store.read()) {
    const transient = sessions.get(key);
    const remembered = transient ? null : rememberedSession(key);
    const session = transient ?? remembered;
    if (!session) return null;
    const user = data.users.find(u => u.id === session.userId);
    if (now() >= session.expiresAt || !user?.enabled || user.authVersion !== session.version) { sessions.delete(key); return null; }
    return { user, session, key, remembered:!!remembered };
  }
  function identity(req, data = store.read()) {
    const token = readToken(req);
    if (!token) return null;
    const who = sessionByKey(digest(token), data);
    if (who?.remembered) who.session = { ...who.session, csrf:rememberCsrf(token) };
    return who;
  }
  function sameOrigin(req, publicOrigin) {
    const { host, origin, referer } = req.headers;
    const protocol = req.socket.encrypted ? 'https://' : 'http://';
    const expected = host && canonicalHttpOrigin(protocol + host);
    // Origin 存在时优先核对它。只有确实未发送 Origin，才使用 Referer。
    const source = origin === undefined
      ? canonicalHttpOrigin(referer, { allowPath:true })
      : canonicalHttpOrigin(origin);
    const fetchSite = req.headers['sec-fetch-site'];
    // 代理可能终止 TLS 或改写 Host。只接受部署人员登记过的外部地址。
    const registered = source === publicOrigin && (!fetchSite || fetchSite === 'same-origin');
    if (!expected || !source || fetchSite === 'cross-site' || (source !== expected && !registered))
      throw new AuthError('请求来源不匹配，请从本系统页面操作', 403);
    return source;
  }
  function authorize(req, { admin = false, required = false, csrf = true } = {}) {
    const data = store.read(), who = identity(req, data);
    const writing = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (!who && (data.enabled || required || admin || writing && sessionCookies(req).length)) throw new AuthError('请先登录系统', 401);
    if (admin && who.user.role !== 'admin') throw new AuthError('仅管理员可执行此操作', 403);
    if (csrf && writing && who) {
      who.origin = sameOrigin(req, data.publicOrigin);
      if (req.headers['x-system-csrf'] !== who.session.csrf) throw new AuthError('登录校验已失效，请刷新页面后重试', 403);
    }
    return who;
  }
  function cookie(res, token, lifetime, origin) {
    res.setHeader('set-cookie', COOKIE + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + lifetime / 1000 + (origin.startsWith('https://') ? '; Secure' : ''));
  }
  function reject(req, res, error) {
    if (res.headersSent || res.destroyed) { res.end(); return; }
    if (error.status === 401 && req.method === 'GET' && !req.url.startsWith('/api/')) {
      res.writeHead(303, { location: '/login?next=' + (req.url.startsWith('/system') ? '%2Fsystem' : '%2F'), 'cache-control': 'no-store' }); res.end();
    } else json(res, { error: error.code === 'SYSTEM_AUTH' ? error.message : '系统认证暂不可用', code: 'SYSTEM_AUTH' }, error.status ?? 503);
  }
  function checkStream(res) {
    const entry = streams.get(res);
    if (!entry) return true;
    try {
      authorize(entry.req, { required: entry.authenticated, csrf: false });
      return true;
    } catch {
      streams.delete(res);
      if (!res.destroyed && !res.writableEnded) res.end('event: auth-required\ndata: {}\n\n');
      return false;
    }
  }
  function cancelWatch(watch) {
    revocationWatches.delete(watch);
    try { Promise.resolve(watch.cancel()).catch(() => {}); } catch { /* 单笔清理异常不影响其他会话。 */ }
  }
  function sweep() {
    for (const res of streams.keys()) checkStream(res);
    for (const watch of revocationWatches) {
      try { watch.check(); } catch { cancelWatch(watch); }
    }
    for (const [key, session] of sessions) if (session.expiresAt <= now()) sessions.delete(key);
    for (const [key, entry] of attempts) if (entry.until <= now()) attempts.delete(key);
  }
  const timer = setInterval(sweep, 1000); timer.unref();
  function throttle(req, username) {
    for (const [key, limit] of [['ip:' + req.socket.remoteAddress, 30], ['user:' + username, 8]]) {
      let entry = attempts.get(key);
      if (!entry || entry.until <= now()) { entry = { count: 0, until: now() + 600000 }; attempts.set(key, entry); }
      if (++entry.count > limit) throw new AuthError('登录尝试过于频繁，请 10 分钟后重试', 429);
    }
    if (attempts.size > 10000) throw new AuthError('登录繁忙，请稍后重试', 429);
  }
  const invalidate = id => { for (const [key, session] of sessions) if (session.userId === id) sessions.delete(key); sweep(); };
  function activeAdmin(data) {
    if (!data.users.some(u => u.enabled && u.role === 'admin')) throw new AuthError('必须保留至少一个启用的管理员');
  }
  function checkDispositionUsers(data, plan) {
    const source=data.users.find(u=>u.id===plan.source);
    if (!source) throw new AuthError('原系统用户已不存在',409);
    if (plan.mode!=='transfer' && !data.users.some(u=>u.id!==plan.source && u.enabled && u.role==='admin'))
      throw new AuthError('必须保留至少一个启用的管理员');
    if (plan.target && (plan.target===plan.source || !data.users.some(u=>u.id===plan.target)))
      throw new AuthError('请选择其他现有系统用户作为接收方');
  }
  async function intercept(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost'), route = req.method + ' ' + url.pathname;
      // 读取失败时包括登录页在内均失败关闭，不回退到匿名业务访问。
      const data = store.read();
      if (route === 'GET /login') { html(res, loginPage); return true; }
      if (route === 'GET /api/auth/status') {
        const who = identity(req, data);
        json(res, { enabled: data.enabled, authenticated: !!who, initialized: data.users.length > 0,
          canInitialize: !data.enabled && !data.users.length && data.setupGrant?.expiresAt > now(),
          ...(who ? { user: publicUser(who.user), csrf: who.session.csrf, expiresAt: who.session.expiresAt } : {}) }); return true;
      }
      if (url.pathname === '/api/auth/bootstrap' && ['GET', 'POST'].includes(req.method)) {
        if (data.enabled || data.users.length) throw new AuthError('管理员已创建，请登录系统管理', 409);
        if (req.method === 'GET') {
          res.setHeader('allow', 'POST');
          throw new AuthError('请在部署终端生成一次性设置码', 405);
        }
        const origin = sameOrigin(req, data.setupGrant?.origin);
        const body = await readBody(req);
        const setup = { origin, code: body.setupCode, now };
        verifyAdminSetup(data, setup);
        if (body.password !== body.passwordConfirm) throw new AuthError('两次密码不一致');
        throttle(req, '__initial_admin__');
        await initializeAdmin(directory, body.username, body.password, false, { setup });
        json(res, { ok: true }, 201); return true;
      }
      if (route === 'POST /api/auth/login') {
        const origin = sameOrigin(req, data.publicOrigin);
        const body = await readBody(req);
        if (body.remember !== undefined && typeof body.remember !== 'boolean') throw new AuthError('记住密码选项不合法');
        const username = typeof body.username === 'string' ? body.username.toLowerCase().slice(0, 80) : '';
        throttle(req, username);
        const before = store.read().users.find(u => u.username === username);
        const valid = await passwordMatches(body.password, before?.password);
        const fresh = store.read(), user = fresh.users.find(u => u.id === before?.id);
        if (!valid || !user?.enabled || user.authVersion !== before.authVersion || user.password.hash !== before.password.hash) {
          store.update(d => audit(d, '匿名', '登录失败')); throw new AuthError('用户名或密码错误', 401);
        }
        const old = identity(req, fresh), remember = body.remember === true;
        const token = randomBytes(32).toString('hex'), key = digest(token);
        const csrf = remember ? rememberCsrf(token) : randomBytes(32).toString('hex');
        const at = now(), lifetime = remember ? REMEMBER_LIFETIME : LIFETIME, expiresAt = at + lifetime;
        const record = { userId:user.id, version:user.authVersion, expiresAt };
        if (remember || old?.remembered) changeRememberRecords(records => {
          if (old?.remembered) delete records[old.key];
          for (const [id, entry] of Object.entries(records)) {
            if (!Number.isSafeInteger(entry?.expiresAt) || entry.expiresAt <= at) delete records[id];
          }
          if (remember) records[key] = record;
        });
        if (old) sessions.delete(old.key);
        if (!remember) sessions.set(key, { ...record, csrf });
        attempts.delete('user:' + username);
        store.update(d => { d.users.find(u => u.id === user.id).lastLoginAt = new Date(now()).toISOString(); audit(d, user.username, '登录'); });
        cookie(res, token, lifetime, origin); json(res, { user: publicUser(user), csrf, expiresAt }); sweep(); return true;
      }
      if (route === 'POST /api/auth/logout') {
        const who = authorize(req, { required: true });
        if (who.remembered) changeRememberRecords(records => { delete records[who.key]; });
        sessions.delete(who.key); cookie(res, '', 0, who.origin);
        store.update(d => audit(d, who.user.username, '退出登录')); sweep(); json(res, { ok: true }); return true;
      }
      if (route === 'POST /api/auth/password') {
        const who = authorize(req, { required: true }), body = await readBody(req);
        if (!await passwordMatches(body.currentPassword, who.user.password)) throw new AuthError('当前密码错误');
        const password = await passwordRecord(body.password);
        authorize(req, { required: true });
        store.update(d => { const u = d.users.find(u => u.id === who.user.id); u.password = password; u.authVersion++; audit(d, u.username, '修改本人密码'); });
        invalidate(who.user.id); cookie(res, '', 0, who.origin); json(res, { ok: true }); return true;
      }
      if (route === 'GET /system') { authorize(req); res.writeHead(303, { location: '/#tab-general', 'cache-control': 'no-store' }); res.end(); return true; }
      if (url.pathname === '/api/system' || url.pathname.startsWith('/api/system/')) {
        const who = authorize(req, { admin: true });
        const games=url.pathname.match(/^\/api\/system\/users\/([a-zA-Z0-9-]+)\/game-accounts$/);
        if (games && previewUserGames && manageUserGames) {
          const source=games[1];
          if (!data.users.some(u=>u.id===source)) throw new AuthError('用户不存在',404);
          if (req.method==='GET') {json(res,previewUserGames(source));return true;}
          if (req.method==='POST') {
            const body=await readBody(req), actor=authorize(req,{admin:true}).user.username;
            if (body.confirm!==true || !['transfer','transfer-delete','remove-delete'].includes(body.mode) ||
                typeof body.selection!=='string' || (body.mode==='remove-delete' ? body.target!=null : typeof body.target!=='string' || !body.target))
              throw new AuthError('请确认处理方式、游戏账号清单和接收用户');
            const result=await manageUserGames({source,target:body.target ?? null,mode:body.mode,selection:body.selection,actor});
            json(res,result);return true;
          }
        }
        if (route === 'GET /api/system/users') {
          if (url.searchParams.get('view') === 'game-counts') {
            const counts = gameAccountCounts();
            const pending=pendingDisposition();
            json(res, {counts:Object.fromEntries(data.users.map(u => [u.id, counts.get(u.id) ?? {added:0,hosting:0}])),
              ...(pending && {handoff:{source:pending.source,mode:pending.mode}})});
          } else json(res, {users:data.users.map(publicUser)});
          return true;
        }
        if (route === 'GET /api/system/settings') { json(res, { enabled: data.enabled, lifetimeHours: 12, resourceLimits:store.resourceLimits() }); return true; }
        if (route === 'POST /api/system/resource-limits') {
          const body = await readBody(req); authorize(req, { admin:true });
          const limits = { automationConcurrency:body.automationConcurrency, manualConcurrency:body.manualConcurrency, accountsPerUser:body.accountsPerUser };
          if (!validResourceLimits(limits)) throw new AuthError('挂机并发须为正整数，手动并发须为 1 至 '+MAX_MANUAL_CONCURRENCY+' 的整数，账号名额须为非负整数');
          store.update(d => {
            activeAdmin(d);
            d.resourceLimits = limits;
            audit(d, who.user.username, '修改资源限制', '挂机 '+limits.automationConcurrency+' · 手动 '+limits.manualConcurrency+' · 账号 '+limits.accountsPerUser);
          });
          const manualPolicy=resourceLimitsChanged(null,who.user.id);
          json(res, { resourceLimits:limits, manualPolicy }); return true;
        }
        const quotaMatch = url.pathname.match(/^\/api\/system\/users\/([a-zA-Z0-9-]+)\/game-account-limit$/);
        if (req.method === 'POST' && quotaMatch) {
          const {gameAccountLimit} = await readBody(req); authorize(req, {admin:true});
          if (gameAccountLimit !== null && (!Number.isSafeInteger(gameAccountLimit) || gameAccountLimit < 0))
            throw new AuthError('账号名额须为非负整数，留空使用默认名额');
          store.update(d => {
            activeAdmin(d);
            const user = d.users.find(u => u.id === quotaMatch[1]);
            if (!user) throw new AuthError('用户不存在', 404);
            if (gameAccountLimit === null) delete user.gameAccountLimit;
            else user.gameAccountLimit = gameAccountLimit;
            audit(d, who.user.username, '修改游戏账号名额', user.username+' · '+(gameAccountLimit ?? '默认'));
          });
          json(res, {gameAccountLimit}); return true;
        }
        if (route === 'GET /api/system/audit') { json(res, { entries: data.audit.slice().reverse() }); return true; }
        if (route === 'POST /api/system/audit/clear') {
          const body = await readBody(req); authorize(req, { admin: true });
          if (body.confirm !== true) throw new AuthError('清理日志需要确认');
          let removed = 0;
          store.update(d => { removed = d.audit.length; d.audit = []; });
          json(res, { ok: true, removed }); return true;
        }
        if (route === 'POST /api/system/settings') {
          const body = await readBody(req); authorize(req, { admin: true });
          if (typeof body.enabled !== 'boolean') throw new AuthError('登录保护开关不合法');
          store.update(d => { activeAdmin(d); d.enabled = body.enabled; audit(d, who.user.username, body.enabled ? '开启登录保护' : '关闭登录保护'); });
          sweep(); json(res, { enabled: body.enabled }); return true;
        }
        if (route === 'POST /api/system/users') {
          const body = await readBody(req), username = usernameOf(body.username);
          const displayName = body.displayName === undefined ? username : displayNameOf(body.displayName);
          if (!['admin', 'member'].includes(body.role)) throw new AuthError('用户角色不合法');
          const password = await passwordRecord(body.password); authorize(req, { admin: true });
          let added;
          store.update(d => {
            if (d.users.length >= 100) throw new AuthError('最多创建 100 个系统用户');
            if (d.users.some(u => u.username === username)) throw new AuthError('用户名已存在');
            added = { id: randomBytes(16).toString('hex'), username, displayName, role: body.role, enabled: true, password, authVersion: 1, createdAt: new Date(now()).toISOString() };
            d.users.push(added); audit(d, who.user.username, '创建用户', username);
          }); json(res, { user: publicUser(added) }, 201); return true;
        }
        const match = url.pathname.match(/^\/api\/system\/users\/([a-zA-Z0-9-]+)(\/revoke)?$/);
        if (match && (req.method === 'PATCH' && !match[2] || req.method === 'DELETE' && !match[2] || req.method === 'POST' && match[2])) {
          const body = await readBody(req);
          const password = body.password !== undefined ? await passwordRecord(body.password) : null;
          authorize(req, { admin: true });
          const deleting = req.method === 'DELETE';
          const fields = userLimitFields.filter(key => Object.hasOwn(body,key));
          let limitsChanged = false, revokeSessions = deleting || Boolean(match[2]);
          const commit = () => store.update(d => {
            const u = d.users.find(u => u.id === match[1]); if (!u) throw new AuthError('用户不存在', 404);
            if (deleting) d.users = d.users.filter(v => v.id !== u.id);
            else if (match[2]) u.authVersion++;
            else {
              revokeSessions = Boolean(password) || ['displayName','role','enabled'].some(key => body[key] !== undefined && body[key] !== u[key]);
              if (body.displayName !== undefined) u.displayName = displayNameOf(body.displayName);
              if (body.role !== undefined) { if (!['admin', 'member'].includes(body.role)) throw new AuthError('用户角色不合法'); u.role = body.role; }
              if (body.enabled !== undefined) { if (typeof body.enabled !== 'boolean') throw new AuthError('用户状态不合法'); u.enabled = body.enabled; }
              if (password) u.password = password;
              for (const field of fields) {
                if ((u[field] ?? null) !== body[field]) limitsChanged = true;
                if (body[field] === null) delete u[field];
                else u[field] = body[field];
              }
              if (!validResourceLimits(effectiveResourceLimits(d.resourceLimits,u)))
                throw new AuthError('挂机并发须为正整数，手动并发须为 1 至 '+MAX_MANUAL_CONCURRENCY+' 的整数，账号名额须为非负整数');
              if (revokeSessions) u.authVersion++;
            }
            activeAdmin(d);
            const pending=pendingDisposition();
            if (pending && d.lastGameDisposition!==pending.id) checkDispositionUsers(d,pending);
            audit(d, who.user.username, deleting ? '删除用户' : match[2] ? '强制退出用户' : password ? '重置用户密码' : limitsChanged && !revokeSessions ? '修改用户资源限制' : '修改用户', u.username);
          });
          if (deleting) withUserDeletion(match[1],commit);
          else commit();
          if (revokeSessions) invalidate(match[1]);
          const manualPolicy = limitsChanged ? resourceLimitsChanged(match[1],who.user.id) : undefined;
          json(res, {ok:true,sessionsInvalidated:revokeSessions,manualPolicy}); return true;
        }
        throw new AuthError('接口不存在', 404);
      }
      authorize(req);
      return false;
    } catch (error) { reject(req, res, error); return true; }
  }
  return {
    intercept, authorize, reject, checkStream,
    checkDisposition(plan) {checkDispositionUsers(store.read(),plan);},
    finishDisposition(plan) {
      store.update(d=>{
        if (d.lastGameDisposition===plan.id) return;
        checkDispositionUsers(d,plan);
        const source=d.users.find(u=>u.id===plan.source), target=d.users.find(u=>u.id===plan.target);
        if (plan.mode!=='transfer') d.users=d.users.filter(u=>u.id!==plan.source);
        const action=plan.mode==='transfer'?'移交游戏账号':target?'移交游戏账号并删除用户':'删除用户及关联游戏账号';
        audit(d,plan.actor,action,source.username+(target?' → '+target.username:'')+' · '+plan.ids.length+' 个');
        d.lastGameDisposition=plan.id;
      });
      if (plan.mode!=='transfer') invalidate(plan.source);
    },
    userExists: store.hasUser, resourceLimits:store.resourceLimits, gameAccountLimit:store.gameAccountLimit,
    canRunFor(owner) {
      const data = store.read();
      return owner === '__guest__' ? !data.enabled : data.users.some(user => user.id === owner && user.enabled);
    },
    principal(req) { return authorize(req, { csrf: false })?.user.id ?? '__guest__'; },
    requestPrincipal() { return context.getStore()?.owner ?? null; },
    activePrincipal() { const entry = context.getStore(); return entry?.active ? entry.owner : null; },
    bindStream(req, res) { streams.set(res, { req, authenticated: !!identity(req) }); res.once('close', () => streams.delete(res)); },
    run(req, res, work) {
      const entry = { req, owner: authorize(req, { csrf: false })?.user.id ?? '__guest__', active: true };
      // 挂机会继承发起请求的异步上下文，响应结束后只需保留归属。
      const release = () => { entry.active = false; entry.req = null; };
      res.once('finish', release); res.once('close', release);
      return context.run(entry, work);
    },
    requestCheck() {
      const entry = context.getStore();
      if (!entry?.active) return () => {};
      const { req, owner } = entry;
      return () => {
        const who = authorize(req);
        if ((who?.user.id ?? '__guest__') !== owner) throw new AuthError('系统登录身份已变化，请重新操作', 401);
      };
    },
    captureSession() {
      const entry = context.getStore();
      if (closed || !entry?.active) throw new AuthError('请先登录系统', 401);
      const { key, user: { id: owner } } = authorize(entry.req, { required: true });
      const check = () => {
        if (closed || sessionByKey(key)?.user.id !== owner) throw new AuthError('系统登录会话已失效，请重新操作', 401);
      };
      return { owner, key, check, onRevoke(cancel) {
        check();
        const watch = { check, cancel };
        revocationWatches.add(watch);
        return () => revocationWatches.delete(watch);
      } };
    },
    close() {
      closed = true;
      clearInterval(timer);
      for (const res of streams.keys()) res.end();
      streams.clear();
      sessions.clear();
      for (const watch of revocationWatches) cancelWatch(watch);
    },
  };
}
