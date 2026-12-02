import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { DEFAULT_GATEWAY } from './client.mjs';
import { DouyinLoginError, exchangeDouyinGameLogin, readDouyinGameCache } from './douyin-game-login.mjs';
import { LinuxBrowserError, launchLinuxBrowser, linuxBrowserDisplay } from './linux-browser.mjs';

const home = 'https://www.douyin.com/';
const active = new Set(['starting', 'waiting', 'verifying', 'authorizing']);
const durations = { starting:90_000, waiting:5*60_000, verifying:10*60_000, authorizing:2*60_000, captured:10*60_000 };
const imageValid = value => typeof value === 'string' && value.length <= 1_500_000 && /^data:image\/png;base64,[a-z0-9+/]+=*$/i.test(value);
const viewport = { width:1280, height:900 };
const verificationKeys = new Set(['Tab','Enter','Backspace','Delete','ArrowLeft','ArrowRight','ArrowUp','ArrowDown']);

async function launchBrowser(findBrowser, { headless = true } = {}) {
  const executablePath = findBrowser?.();
  const linux = process.platform === 'linux';
  if (!linux && !executablePath) throw new DouyinLoginError('请先安装 Microsoft Edge 或 Google Chrome，再生成抖音登录二维码。');
  const { chromium } = await import('playwright-core');
  if (linux) return launchLinuxBrowser(chromium, executablePath, { headless });
  return chromium.launch({ executablePath, headless, timeout:30_000 });
}

function officialPage(page) {
  try {
    const url = new URL(page.url());
    return url.protocol === 'https:' && (url.hostname === 'douyin.com' || url.hostname.endsWith('.douyin.com') || url.hostname === 'api.amemv.com');
  } catch { return false; }
}

function signedInCookie(cookies, time) {
  return cookies.find(row => row.name === 'sessionid' && /^(?:\.?douyin\.com|www\.douyin\.com)$/.test(row.domain)
    && row.value && (row.expires <= 0 || row.expires * 1000 > time));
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

export function createDouyinLogin({ findBrowser, launch = options => launchBrowser(findBrowser, options), readPage = readLoginPage,
  canShowBrowser = () => process.platform !== 'linux' || !!linuxBrowserDisplay(),
  prepare = readDouyinGameCache, exchange = exchangeDouyinGameLogin, now = Date.now, pollEvery = 1000 } = {}) {
  let current = null, closed = false;
  const jobs = new Set();
  const view = session => ({ id:session?.id ?? null, phase:session?.phase ?? 'cancelled', qrImage:session?.qrImage ?? null,
    expiresAt:session?.expiresAt ?? null, error:session?.error ?? null, verification:session?.verification ?? null,
    inlineVerification:!!session?.verificationTarget,
    needsBrowserVerification:session?.phase === 'verifying' && !session.qrImage && !session.showBrowser && canShowBrowser() });
  const live = session => !closed && current === session && !session.abort.signal.aborted && active.has(session.phase);

  function phase(session, value) {
    clearTimeout(session.timer);
    if (value !== 'verifying') clearVerification(session);
    session.phase = value;
    session.expiresAt = durations[value] ? now() + durations[value] : null;
    if (session.expiresAt) {
      session.timer = setTimeout(() => expire(session), durations[value]);
      session.timer.unref?.();
    }
  }

  function releaseMouse(target) {
    clearTimeout(target.holdTimer);
    if (!target.pressed) return;
    target.pressed = false;
    return target.page.mouse.up().catch(() => {});
  }

  function clearVerification(session) {
    const target = session.verificationTarget;
    if (!target) return;
    session.verificationTarget = null;
    target.page.off?.('framenavigated', target.onNavigation);
    void releaseMouse(target);
  }

  function bindVerification(session, page, url) {
    const saved = session.verificationTarget;
    if (saved?.page === page && saved.url === url) return;
    clearVerification(session);
    const target = { key:randomUUID(), page, url, pressed:false, busy:false, lastFrameAt:-Infinity };
    target.onNavigation = frame => {
      if (session.verificationTarget === target && frame === page.mainFrame()) clearVerification(session);
    };
    session.verificationTarget = target;
    page.on?.('framenavigated', target.onNavigation);
  }

  function verificationActive(session, target) {
    return !!target && live(session) && session.phase === 'verifying' && session.verificationTarget === target
      && !session.qrImage && !target.page.isClosed() && target.page.url() === target.url && officialPage(target.page);
  }

  function validInput(event) {
    if (!event || typeof event !== 'object') return false;
    if (event.type === 'release') return true;
    if (event.type === 'text') return typeof event.text === 'string' && event.text.length > 0
      && event.text.length <= 64 && !/[\x00-\x1f\x7f]/.test(event.text);
    if (event.type === 'key') return verificationKeys.has(event.key);
    if (event.type === 'wheel') return Number.isInteger(event.amount) && Math.abs(event.amount) <= 512;
    return ['down','move','up'].includes(event.type) && Number.isInteger(event.x) && event.x >= 0 && event.x < viewport.width
      && Number.isInteger(event.y) && event.y >= 0 && event.y < viewport.height;
  }

  async function verifyInline(id, { key, input = [] }, check) {
    if (!Array.isArray(input) || input.length > 24 || !input.every(validInput)) throw new DouyinLoginError('验证操作格式无效');
    const session = requireSession(id);
    const target = session?.verificationTarget;
    if (!verificationActive(session, target)) return { active:false };
    if (target.busy) return { active:true, busy:true };
    if (!input.length && now() - target.lastFrameAt < 180) return { active:true };
    target.busy = true;
    try {
      const { page } = target, context = session.context;
      check();
      if (signedInCookie(await context.cookies(home),now())) return { active:false };
      // 只处理用户在当前验证页上提交的输入，页面换过后先返回新画面。
      for (const event of key === target.key ? input : []) {
        check();
        if (!verificationActive(session, target)) return { active:false };
        if (event.type === 'release') await releaseMouse(target);
        else if (event.type === 'text') await page.keyboard.insertText(event.text);
        else if (event.type === 'key') await page.keyboard.press(event.key);
        else if (event.type === 'wheel') await page.mouse.wheel(0, event.amount);
        else {
          await page.mouse.move(event.x, event.y);
          check();
          if (!verificationActive(session, target)) return { active:false };
          if (event.type === 'down' && !target.pressed) {
            target.pressed = true;
            await page.mouse.down();
          }
          if (event.type === 'up') await releaseMouse(target);
          if (target.pressed) {
            clearTimeout(target.holdTimer);
            target.holdTimer = setTimeout(() => { void releaseMouse(target); }, 1500);
            target.holdTimer.unref?.();
          }
        }
      }
      check();
      if (!verificationActive(session, target)) return { active:false };
      if (now() - target.lastFrameAt < 180) return { active:true };
      const frame = await page.screenshot({ type:'jpeg', quality:65, scale:'css', timeout:3000 });
      check();
      if (!verificationActive(session, target)) return { active:false };
      if (signedInCookie(await context.cookies(home),now())) return { active:false };
      check();
      if (!verificationActive(session, target)) return { active:false };
      target.lastFrameAt = now();
      return { active:true, key:target.key, ...viewport, frame:'data:image/jpeg;base64,' + frame.toString('base64') };
    } catch (error) {
      await releaseMouse(target);
      if (!verificationActive(session, target)) return { active:false };
      throw error;
    } finally { target.busy = false; }
  }

  function stop(session, value, error = null) {
    phase(session, value);
    session.error = error;
    session.credential = session.qrImage = session.verification = null;
    session.abort.abort();
    void disposeBrowser(session);
  }

  function disposeBrowser(session) {
    session.context = null;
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
      const browser = await launch({ headless: !session.showBrowser });
      session.browser = browser;
      if (!live(session)) return;
      const context = await browser.newContext({ viewport, locale:'zh-CN', acceptDownloads:false });
      session.context = context;
      const page = await context.newPage();
      await page.goto(home, { waitUntil:'domcontentloaded', timeout:45_000 });
      let lastEntryCheck = -Infinity, readErrors = 0;
      while (live(session)) {
        expire(session);
        if (!live(session)) break;
        const cookies = await context.cookies(home);
        if (!live(session)) break;
        const account = signedInCookie(cookies,now());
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
        let state, verificationPage, verificationUrl;
        try {
          for (const item of pages) {
            const url = item.url();
            state = await readPage(item);
            if (state?.verification && item.url() === url && officialPage(item)) {
              verificationPage = item;
              verificationUrl = url;
            }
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
          if (!session.qrImage && !session.showBrowser && verificationPage)
            bindVerification(session, verificationPage, verificationUrl);
          else clearVerification(session);
          session.verification = session.qrImage ? '请用手机抖音扫描验证二维码并完成官方验证。'
            : session.showBrowser ? '请在临时抖音官方窗口完成安全验证。'
            : '抖音要求在网页完成安全验证。请打开控制台内的验证窗口。';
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
        if (!state?.verification) clearVerification(session);
        if (live(session)) await delay(pollEvery, undefined, { signal:session.abort.signal });
      }
    } catch (error) {
      if (live(session)) stop(session, 'error', error instanceof DouyinLoginError || error instanceof LinuxBrowserError
        ? error.message : '抖音登录未完成，请检查浏览器后重新扫码。');
    } finally {
      await disposeBrowser(session);
    }
  }

  return {
    start({ showBrowser = false } = {}) {
      if (closed) throw new DouyinLoginError('扫码窗口已关闭。');
      if (showBrowser && !canShowBrowser()) throw new DouyinLoginError('控制台服务尚未接入私有图形会话，请按部署指南接入。');
      if (current) stop(current, 'cancelled');
      const session = current = { id:randomUUID(), abort:new AbortController(), browser:null, timer:null, showBrowser:showBrowser === true,
        credential:null, error:null, qrImage:null, verification:null };
      phase(session, 'starting');
      const job = run(session);
      jobs.add(job);
      void job.then(() => jobs.delete(job));
      return view(session);
    },
    status(id) { return view(requireSession(id)); },
    verifyInline,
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
