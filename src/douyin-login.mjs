import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { DEFAULT_GATEWAY } from './client.mjs';
import { DouyinLoginError, exchangeDouyinGameLogin, readDouyinGameCache } from './douyin-game-login.mjs';

const home = 'https://www.douyin.com/';
const active = new Set(['starting', 'waiting', 'verifying', 'authorizing']);
const durations = { starting:90_000, waiting:5*60_000, verifying:10*60_000, authorizing:2*60_000, captured:10*60_000 };
const imageValid = value => typeof value === 'string' && value.length <= 1_500_000 && /^data:image\/png;base64,[a-z0-9+/]+=*$/i.test(value);

async function launchBrowser(findBrowser) {
  const executablePath = findBrowser?.();
  if (!executablePath) throw new DouyinLoginError('请先安装 Microsoft Edge 或 Google Chrome，再生成抖音登录二维码。');
  const { chromium } = await import('playwright-core');
  return chromium.launch({ executablePath, headless:process.platform !== 'win32', timeout:30_000 });
}

function officialPage(page) {
  try {
    const url = new URL(page.url());
    return url.protocol === 'https:' && (url.hostname === 'douyin.com' || url.hostname.endsWith('.douyin.com') || url.hostname === 'api.amemv.com');
  } catch { return false; }
}

async function readLoginPage(page) {
  const state = await page.evaluate(() => {
    const visible = element => {
      const box = element.getBoundingClientRect(), style = getComputedStyle(element);
      if (!box.width || !box.height || style.visibility !== 'visible' || style.display === 'none' || Number(style.opacity) === 0) return false;
      const at = document.elementFromPoint(box.x + box.width * 0.24, box.y + box.height * 0.24);
      return at && (at === element || element.contains(at) || at.contains(element));
    };
    const verification = /安全验证|访问验证|人机验证|验证码中间页/.test(document.title) ||
      [...document.querySelectorAll('h1,h2,h3,div,span,p')].some(element => {
        const text = element.innerText?.trim() ?? '';
        return text.length > 0 && text.length < 120 && /手机刷脸验证|身份验证|安全验证|完成验证/.test(text) && visible(element);
      });
    const images = [...document.querySelectorAll('img[alt*="二维码"],img[aria-label*="二维码"],#douyin_login_comp_scan_code_qrcode img')];
    const image = images.findLast(element => element.complete && element.naturalWidth >= 80 && visible(element));
    const expired = [...document.querySelectorAll('div,span,p')].some(element => {
      const text = element.innerText?.trim() ?? '';
      return text.length > 0 && text.length < 100 && /二维码已过期|二维码已失效/.test(text) && visible(element);
    });
    if (!image) return { verification, expired };
    const clip = image.getBoundingClientRect();
    if (clip.left < 0 || clip.top < 0 || clip.right > innerWidth || clip.bottom > innerHeight || clip.width > 450 || clip.height > 450)
      return { verification, expired };
    return { verification, expired, qr:image.src, clip:{ x:clip.x, y:clip.y, width:clip.width, height:clip.height } };
  });
  if (!imageValid(state.qr) && state.clip) {
    state.qr = 'data:image/png;base64,' + (await page.screenshot({ clip:state.clip, type:'png', timeout:4000 })).toString('base64');
  }
  return { ...state, qr:imageValid(state.qr) ? state.qr : null };
}

export function createDouyinLogin({ findBrowser, launch = () => launchBrowser(findBrowser), readPage = readLoginPage,
  prepare = readDouyinGameCache, exchange = exchangeDouyinGameLogin, now = Date.now, pollEvery = 1000 } = {}) {
  let current = null, closed = false;
  const jobs = new Set();
  const view = session => ({ id:session?.id ?? null, phase:session?.phase ?? 'cancelled', qrImage:session?.qrImage ?? null,
    expiresAt:session?.expiresAt ?? null, error:session?.error ?? null, verification:session?.verification ?? null });
  const live = session => !closed && current === session && !session.abort.signal.aborted && active.has(session.phase);

  function phase(session, value) {
    clearTimeout(session.timer);
    session.phase = value;
    session.expiresAt = durations[value] ? now() + durations[value] : null;
    if (session.expiresAt) {
      session.timer = setTimeout(() => expire(session), durations[value]);
      session.timer.unref?.();
    }
  }

  function stop(session, value, error = null) {
    phase(session, value);
    session.error = error;
    session.credential = session.qrImage = session.verification = null;
    session.abort.abort();
    void disposeBrowser(session);
  }

  function disposeBrowser(session) {
    if (!session.browser) return session.disposing;
    const browser = session.browser;
    session.browser = null;
    session.disposing = browser.close().catch(() => {});
    return session.disposing;
  }

  function expire(session) {
    if (session?.expiresAt != null && now() >= session.expiresAt) stop(session, 'expired', '本次抖音扫码已过期，请重新生成二维码。');
  }

  function requireSession(id) {
    if (id != null && current?.id !== id) throw new DouyinLoginError('扫码会话已失效，请重新扫码。');
    expire(current);
    return current;
  }

  async function run(session) {
    try {
      const cache = await prepare();
      if (!live(session)) return;
      const browser = await launch();
      session.browser = browser;
      if (!live(session)) return;
      const context = await browser.newContext({ viewport:{width:1280,height:900}, locale:'zh-CN', acceptDownloads:false });
      const page = await context.newPage();
      await page.goto(home, { waitUntil:'domcontentloaded', timeout:45_000 });
      let lastEntryCheck = -Infinity, readErrors = 0;
      while (live(session)) {
        expire(session);
        if (!live(session)) break;
        const cookies = await context.cookies(home);
        if (!live(session)) break;
        const account = cookies.find(row => row.name === 'sessionid' && /^(?:\.?douyin\.com|www\.douyin\.com)$/.test(row.domain)
          && row.value && (row.expires <= 0 || row.expires * 1000 > now()));
        if (account) {
          session.qrImage = session.verification = null;
          phase(session, 'authorizing');
          const credential = await exchange({ browser, cache, sessionId:account.value, signal:session.abort.signal });
          if (!live(session)) return;
          if (credential?.source !== 'douyin' || credential.url !== DEFAULT_GATEWAY || !credential.login?.eworldParams?.openId)
            throw new DouyinLoginError('抖音游戏登录未返回有效账号。');
          session.credential = structuredClone(credential);
          phase(session, 'captured');
          return;
        }
        const pages = context.pages().filter(officialPage).reverse();
        if (page.isClosed() && !pages.length) throw new DouyinLoginError('抖音官方登录窗口已关闭，请重新扫码。');
        let state;
        try {
          for (const item of pages) {
            state = await readPage(item);
            if (state?.verification || state?.qr || state?.expired) break;
          }
          readErrors = 0;
        } catch {
          if (++readErrors >= 5) throw new DouyinLoginError('抖音官方登录页面暂不可用，请重新扫码。');
        }
        if (!live(session)) break;
        if (state?.expired) {
          stop(session, 'expired', '抖音二维码已过期，请重新生成。');
        } else if (state?.verification) {
          if (session.phase !== 'verifying') phase(session, 'verifying');
          session.qrImage = imageValid(state.qr) ? state.qr : null;
          session.verification = session.qrImage ? '请用手机抖音扫描验证二维码并完成官方验证。' : '请在临时抖音官方窗口完成安全验证。';
        } else if (imageValid(state?.qr)) {
          if (session.phase !== 'waiting' || session.qrImage !== state.qr) phase(session, 'waiting');
          session.qrImage = state.qr;
          session.verification = null;
        } else if (session.phase === 'starting' && now() - lastEntryCheck >= 5000 && officialPage(page)) {
          lastEntryCheck = now();
          const header = page.locator('#douyin-header').getByText('登录', { exact:true });
          const entry = await header.first().isVisible() ? header.first() : page.getByRole('button', { name:'登录', exact:true }).first();
          if (await entry.isVisible()) await entry.click({ timeout:2000 }).catch(() => {});
        }
        if (live(session)) await delay(pollEvery, undefined, { signal:session.abort.signal });
      }
    } catch (error) {
      if (live(session)) stop(session, 'error', error instanceof DouyinLoginError ? error.message : '抖音登录未完成，请检查浏览器后重新扫码。');
    } finally {
      await disposeBrowser(session);
    }
  }

  return {
    start() {
      if (closed) throw new DouyinLoginError('扫码窗口已关闭。');
      if (current) stop(current, 'cancelled');
      const session = current = { id:randomUUID(), abort:new AbortController(), browser:null, timer:null,
        credential:null, error:null, qrImage:null, verification:null };
      phase(session, 'starting');
      const job = run(session);
      jobs.add(job);
      void job.then(() => jobs.delete(job));
      return view(session);
    },
    status(id) { return view(requireSession(id)); },
    takeCredential(id) {
      const session = requireSession(id);
      if (session?.phase !== 'captured' || !session.credential) throw new DouyinLoginError('扫码返回的结果已失效，请重新扫码。');
      return structuredClone(session.credential);
    },
    cancel(id) {
      const session = requireSession(id);
      if (session) stop(session, 'cancelled');
      return view(session);
    },
    async close() {
      closed = true;
      if (current) stop(current, 'cancelled');
      await Promise.allSettled([...jobs]);
    },
  };
}
