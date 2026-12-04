import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { DEFAULT_GATEWAY } from './client.mjs';
import { DouyinLoginError, exchangeDouyinGameLogin, readDouyinGameCache } from './douyin-game-login.mjs';
import { LinuxBrowserError, launchLinuxBrowser, linuxBrowserDisplay } from './linux-browser.mjs';
import { startVerificationCast } from './douyin-verification-cast.mjs';

const home = 'https://www.douyin.com/';
const qrEndpoint = '/passport/web/get_qrcode/';
const qrRequestWait = 10_000;
const qrImageLimit = 1_500_000;
const active = new Set(['starting', 'waiting', 'verifying', 'authorizing']);
const durations = { starting:90_000, waiting:5*60_000, verifying:10*60_000, authorizing:2*60_000, captured:10*60_000 };
const imageValid = value => typeof value === 'string' && value.length <= qrImageLimit && /^data:image\/png;base64,[a-z0-9+/]+=*$/i.test(value);
const viewport = { width:1280, height:900 };
const verificationFrameInterval = 140;
const verificationIdleFrameInterval = 800;
const verificationInteractionWindow = 1500;
const verificationFrameGrace = 500;
const verificationFrameTimeout = 6500;
const verificationScreenshotTimeout = 5000;
const verificationInputTimeout = 5000;
const verificationRecoveryTimeout = 60_000;
const verificationLoginLoadTimeout = 30_000;
const viewerIdleMs = 3000;
const verificationKeys = new Set(['Tab','Enter','Backspace','Delete','ArrowLeft','ArrowRight','ArrowUp','ArrowDown']);

async function launchBrowser(findBrowser, { headless = true, signal } = {}) {
  const executablePath = findBrowser?.();
  const linux = process.platform === 'linux';
  if (!linux && !executablePath) throw new DouyinLoginError('请先安装 Microsoft Edge 或 Google Chrome，再生成抖音登录二维码。');
  const { chromium } = await import('playwright-core');
  if (linux) {
    const browser = await launchLinuxBrowser(chromium, executablePath, { headless, signal });
    if (headless) console.info('[抖音扫码] 使用完整无头浏览器');
    return browser;
  }
  return chromium.launch({ executablePath, headless, timeout:30_000 });
}

function officialPage(page) {
  try {
    const url = new URL(page.url());
    return url.protocol === 'https:' && (url.hostname === 'douyin.com' || url.hostname.endsWith('.douyin.com') || url.hostname === 'api.amemv.com');
  } catch { return false; }
}

function isQrEndpoint(value) {
  try {
    const url = new URL(value);
    return url.origin === 'https://www.douyin.com' && url.pathname === qrEndpoint;
  } catch { return false; }
}

async function readQrImage(response) {
  const type = (await response.headerValue('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'image/png' && type !== 'application/json' && !type.endsWith('+json')) return null;
  if (Number(await response.headerValue('content-length')) > qrImageLimit) return null;
  const body = await response.body();
  if (body.length > qrImageLimit) return null;
  const payload = type === 'image/png' ? null : JSON.parse(body.toString('utf8'));
  if (payload?.message === 'error' || Number(payload?.status_code ?? 0) !== 0) return null;
  const png = type === 'image/png' ? body : payload?.data?.qrcode;
  if (!Buffer.isBuffer(png) && typeof png !== 'string') return null;
  const prefix = 'data:image/png;base64,';
  const data = Buffer.isBuffer(png) ? prefix + png.toString('base64')
    : png.startsWith(prefix) ? png : prefix + png;
  if (!imageValid(data)) return null;
  const bytes = Buffer.isBuffer(png) ? png : Buffer.from(data.slice(prefix.length),'base64');
  if (bytes.length < 45 || bytes.toString('hex',0,8) !== '89504e470d0a1a0a'
    || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii',12,16) !== 'IHDR'
    || bytes.toString('ascii',bytes.length-8,bytes.length-4) !== 'IEND') return null;
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  return width === height && width >= 80 && width <= 2048 ? data : null;
}

function watchQrResponses(context, isLive, now) {
  let latest, watchedPage;
  const onNavigation = frame => {
    if (latest && (frame === latest.frame || frame === watchedPage.mainFrame())) latest = null;
  };
  const current = () => isLive() && latest && !latest.page.isClosed() && !latest.frame.isDetached?.()
    && latest.page.url() === latest.pageUrl && latest.frame.url() === latest.frameUrl ? latest : null;
  function onRequest(request) {
    if (!isLive() || request.method() !== 'GET' || !['fetch','xhr'].includes(request.resourceType())
      || !isQrEndpoint(request.url())) return;
    let frame;
    try { frame = request.frame(); }
    catch { return; }
    const page = frame.page();
    if (!officialPage(page) || !officialPage(frame)) return;
    if (watchedPage !== page) {
      watchedPage?.off('framenavigated',onNavigation);
      watchedPage = page;
      page.on('framenavigated',onNavigation);
    }
    latest = { request, page, frame, pageUrl:page.url(), frameUrl:frame.url(), at:now(), step:'request' };
  }
  async function onResponse(response) {
    if (!latest || latest.request !== response.request()) return;
    const attempt = current();
    if (!attempt || !isQrEndpoint(response.url())) return;
    attempt.status = response.status();
    attempt.at = now();
    attempt.step = response.ok() ? 'response' : 'http';
    if (attempt.step === 'http') return;
    try {
      const image = await readQrImage(response);
      if (current() !== attempt || attempt.step !== 'response') return;
      attempt.image = image;
      attempt.step = attempt.image ? 'image' : 'missing';
    } catch {
      if (current() === attempt && attempt.step === 'response') attempt.step = 'unreadable';
    }
  }
  function onFailed(request) {
    const attempt = current();
    if (!attempt || attempt.request !== request) return;
    const failure = request.failure()?.errorText;
    attempt.failure = /^net::ERR_[A-Z_]+$/.test(failure ?? '') ? failure : '';
    attempt.step = 'network';
  }
  const events = { request:onRequest, response:onResponse, requestfailed:onFailed };
  for (const [event,listener] of Object.entries(events)) context.on(event,listener);
  return {
    current,
    close() {
      for (const [event,listener] of Object.entries(events)) context.off(event,listener);
      watchedPage?.off('framenavigated',onNavigation);
      latest = watchedPage = null;
    },
  };
}

function qrProgress(session, now) {
  if (!session?.qrResponses || session.qrImage || !['starting','verifying'].includes(session.phase)) return null;
  const attempt = session.qrResponses.current();
  const validating = session.verificationTarget && !session.verificationTarget.manualLogin;
  if (!attempt && validating) return null;
  switch (attempt?.step) {
    case 'request':
      return now() - attempt.at >= qrRequestWait ? '二维码请求已发出，超过 10 秒未收到响应。'
        : '二维码请求已发出，正在等待抖音响应。';
    case 'response': return now() - attempt.at >= qrRequestWait ? '已收到出码响应，超过 10 秒未读完回包。'
      : '已收到出码响应，正在读取回包。';
    case 'http': return '抖音二维码请求失败（HTTP ' + attempt.status + '）。';
    case 'network': return attempt.failure ? '二维码请求失败（' + attempt.failure + '）。' : '二维码请求失败，连接未完成。';
    case 'unreadable': return '二维码回包无法读取，正在等待网页出码。';
    case 'missing': return '抖音回包没有可显示的二维码图片，正在等待网页出码。';
    case 'image': return validating ? '抖音已返回登录二维码，等待安全验证结束。' : '抖音已返回二维码，正在核对当前扫码页面。';
    default: return session.qrPageReady ? '尚未观察到抖音页面发起二维码请求。' : '正在打开抖音官方登录页。';
  }
}

function signedInCookie(cookies, time) {
  return cookies.find(row => row.name === 'sessionid' && /^(?:\.?douyin\.com|www\.douyin\.com)$/.test(row.domain)
    && row.value && (row.expires <= 0 || row.expires * 1000 > time));
}

function inspectLoginDocument({ verifying, previousDialog, observeLoginUi, includeDialog = false }) {
  const visible = element => {
    const box = element.getBoundingClientRect(), style = getComputedStyle(element);
    if (!box.width || !box.height || style.visibility !== 'visible' || style.display === 'none' || Number(style.opacity) === 0) return false;
    const at = document.elementFromPoint(box.x + box.width * 0.24, box.y + box.height * 0.24);
    return at && (at === element || element.contains(at) || at.contains(element));
  };
  const hasPrompt = (scope, selector, pattern, maxLength, named = false) => {
    const elements = [...scope.querySelectorAll(selector)];
    if (scope !== document) elements.unshift(scope);
    return elements.some(element => {
      const label = named && ['aria-label','title','placeholder'].some(name => {
        const value = element.getAttribute(name) ?? '';
        return value.length < maxLength && pattern.test(value);
      });
      if (label) return visible(element);
      if (!pattern.test(element.textContent ?? '')) return false;
      const text = element.innerText?.trim() ?? '';
      return text.length < maxLength && pattern.test(text) && visible(element);
    });
  };
  const showsVerification = scope => hasPrompt(scope,'h1,h2,h3,div,span,p', /手机刷脸验证|身份验证|安全验证|完成验证/, 120)
    || (verifying && hasPrompt(scope,'h1,h2,h3,div,span,p,label,button,input,[role="button"]',
      /选择验证方式|验证身份|身份核验|短信验证|输入(?:手机|短信)验证码/,120,true));
  const title = /安全验证|访问验证|人机验证|验证码中间页/.test(document.title);
  const dialogs = [...document.querySelectorAll('dialog[open],[role="dialog"],[aria-modal="true"]')].filter(visible);
  const dialog = dialogs.find(showsVerification) ?? (dialogs.includes(previousDialog) ? previousDialog : null)
    ?? (title && dialogs.length === 1 ? dialogs[0] : null);
  const verification = !!dialog || title || showsVerification(document);
  // 已确认的验证弹窗仍显示时，忽略弹窗外残留的扫码和过期提示。
  const scope = dialog ?? document;
  const images = [...scope.querySelectorAll('img[alt*="二维码"],img[aria-label*="二维码"],#douyin_login_comp_scan_code_qrcode img')];
  const image = images.findLast(element => element.complete && element.naturalWidth >= 80 && visible(element));
  const expired = hasPrompt(scope,'div,span,p', /二维码已过期|二维码已失效/, 100);
  const state = { verification, expired, hasDialog:!!dialog, sameDialog:!!dialog && dialog === previousDialog };
  if (observeLoginUi) {
    state.loginUi = {
      ready:document.readyState,
      dialogs:dialogs.length,
      qrContainers:scope.querySelectorAll('#douyin_login_comp_scan_code_qrcode').length,
      images:images.length,
      readableImages:Number(!!image),
      qrCanvases:[...scope.querySelectorAll('#douyin_login_comp_scan_code_qrcode canvas')].filter(visible).length,
      frames:[...document.querySelectorAll('iframe')].filter(visible).length,
    };
  }
  if (image) {
    const clip = image.getBoundingClientRect();
    if (clip.left >= 0 && clip.top >= 0 && clip.right <= innerWidth && clip.bottom <= innerHeight && clip.width <= 450 && clip.height <= 450) {
      state.qr = image.src;
      state.clip = {x:clip.x,y:clip.y,width:clip.width,height:clip.height};
    }
  }
  return { state, dialog:includeDialog ? dialog : null };
}

function disposeVerificationDialog(dialog) {
  if (dialog) void dialog.dispose().catch(() => {});
}

async function readLoginPage(page, { verifying = false, previousDialog = null, observeLoginUi = false, replyImageReady = false } = {}) {
  let args = { verifying, previousDialog, observeLoginUi };
  let result;
  try {
    result = await page.evaluate(inspectLoginDocument,args);
  } catch (error) {
    if (!previousDialog) throw error;
    // 顶层文档可能已经更换，按当前文档重新识别官方验证步骤。
    args = { ...args, previousDialog:null };
    result = await page.evaluate(inspectLoginDocument,args);
  }
  let {state} = result;
  let dialog = state.sameDialog ? args.previousDialog : null;
  try {
    if (state.hasDialog && !dialog && !state.clip && !state.expired) {
      const probe = await page.evaluateHandle(inspectLoginDocument,{...args,includeDialog:true});
      try {
        state = await probe.evaluate(result => result.state);
        if (state.sameDialog) dialog = args.previousDialog;
        else if (state.hasDialog) {
          const handle = await probe.getProperty('dialog');
          dialog = handle.asElement();
          if (!dialog) disposeVerificationDialog(handle);
        }
      } finally { await probe.dispose(); }
    }
    if (!imageValid(state.qr) && state.clip && (state.verification || !replyImageReady)) {
      state.qr = 'data:image/png;base64,' + (await page.screenshot({ clip:state.clip, type:'png', timeout:4000 })).toString('base64');
    }
    return { ...state, dialog, qr:imageValid(state.qr) ? state.qr : null };
  } catch (error) {
    if (dialog !== previousDialog) disposeVerificationDialog(dialog);
    throw error;
  }
}

export function createDouyinLogin({ findBrowser, launch = options => launchBrowser(findBrowser, options), readPage = readLoginPage,
  canShowBrowser = () => process.platform !== 'linux' || !!linuxBrowserDisplay(),
  prepare = readDouyinGameCache, exchange = exchangeDouyinGameLogin, now = Date.now, pollEvery = 1000,
  onDiagnostic = message => console.warn('[抖音验证] ' + message) } = {}) {
  let current = null, closed = false, browserWork = Promise.resolve();
  const jobs = new Set();
  const view = session => ({ id:session?.id ?? null, phase:session?.phase ?? 'cancelled', qrImage:session?.qrImage ?? null,
    expiresAt:session?.expiresAt ?? null, error:session?.error ?? null,
    verification:session?.verificationRecoveryUntil != null ? '正在重新接入抖音验证页面…' : session?.verification ?? null,
    qrProgress:qrProgress(session,now) ?? session?.qrFinalProgress ?? null,
    inlineVerification:!!session?.verificationTarget,
    manualViewKey:session?.verificationTarget?.manualLogin ? session.verificationTarget.key : null,
    needsBrowserVerification:session?.phase === 'verifying' && !session.qrImage && !session.showBrowser
      && !session.verificationTarget?.manualLogin && canShowBrowser() });
  const live = session => !closed && current === session && !session.abort.signal.aborted && active.has(session.phase);

  function phase(session, value) {
    clearTimeout(session.timer);
    if (value !== 'verifying') {
      clearVerificationRecovery(session);
      clearVerification(session);
    }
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

  function requestMouseRelease(target) {
    if (target.inputBusy) target.releasePending = true;
    else return releaseMouse(target);
  }

  function stopFrameViewer(target, keepViewer = false) {
    const viewer = target.frameViewer;
    if (!keepViewer) target.frameViewer = null;
    target.frameData = target.lastScreenshot = null;
    target.inputRefresh = null;
    if (!viewer) return;
    clearTimeout(viewer.timer);
    const cast = viewer.cast;
    viewer.cast = viewer.generation = null;
    void cast?.stop();
  }

  function retireViewerId(target, id) {
    target.closedViewers.add(id);
    if (target.closedViewers.size > 16) target.closedViewers.delete(target.closedViewers.values().next().value);
  }

  function verificationInteracting(target) {
    return target.pressed || target.inputBusy || now() - target.lastInputAt < verificationInteractionWindow;
  }

  function openFrameViewer(session, target, id) {
    let viewer = target.frameViewer;
    if (viewer?.id !== id) {
      if (viewer) {
        retireViewerId(target, viewer.id);
        stopFrameViewer(target);
        void requestMouseRelease(target);
      }
      viewer = { id, reads:0 };
      target.frameViewer = viewer;
    }
    if (!viewer.cast && !viewer.screenshotOnly) {
      const generation = viewer.generation = {};
      viewer.cast = startVerificationCast(session.context, target.page, {
        viewport, isCurrent:() => target.frameViewer === viewer && viewer.generation === generation
          && verificationActive(session, target),
        isInteracting:() => verificationInteracting(target),
        isStreaming:() => viewer.streamSignal != null && !viewer.streamSignal.aborted,
      });
    }
    clearTimeout(viewer.timer);
    return viewer;
  }

  function clearVerification(session) {
    const target = session.verificationTarget;
    if (!target) return;
    session.verificationTarget = null;
    target.page.off?.('framenavigated', target.onNavigation);
    target.page.off?.('close', target.onClose);
    disposeVerificationDialog(target.dialog);
    stopFrameViewer(target);
    void releaseMouse(target);
  }

  function clearVerificationRecovery(session, reboundDialog = null) {
    clearTimeout(session.verificationRecoveryTimer);
    const dialog = session.verificationRecoveryTarget?.dialog;
    if (dialog !== reboundDialog) disposeVerificationDialog(dialog);
    session.verificationRecoveryTarget = null;
    session.verificationRecoveryUntil = null;
    session.verificationRecoveryReason = null;
  }

  function setVerificationRecoveryDeadline(session, until) {
    clearTimeout(session.verificationRecoveryTimer);
    session.verificationRecoveryUntil = Math.min(until, session.expiresAt);
    session.verificationRecoveryTimer = setTimeout(() => expire(session), Math.max(0, session.verificationRecoveryUntil - now()));
    session.verificationRecoveryTimer.unref?.();
  }

  function waitForVerificationTarget(session, reason = '未识别到可操作的验证步骤') {
    clearVerification(session);
    if (!live(session) || session.phase !== 'verifying' || session.qrImage || session.showBrowser
      || session.verificationRecoveryUntil != null) return;
    session.verificationRecoveryReason = reason;
    setVerificationRecoveryDeadline(session, now() + verificationRecoveryTimeout);
  }

  function bindVerification(session, page, url, dialog = null, { manualLogin = false } = {}) {
    clearVerificationRecovery(session, dialog);
    const saved = session.verificationTarget;
    if (saved?.page === page && saved.url === url && saved.manualLogin === manualLogin) {
      if (saved.dialog !== dialog) disposeVerificationDialog(saved.dialog);
      saved.dialog = dialog;
      return;
    }
    clearVerification(session);
    const target = { key:randomUUID(), page, url, dialog, manualLogin, pressed:false, inputBusy:false,
      frameBusy:false, lastFrameAt:-Infinity, lastInputAt:-Infinity, frameId:0, closedViewers:new Set() };
    target.onClose = () => {
      if (session.verificationTarget === target) waitForVerificationTarget(session,'原验证页已关闭');
    };
    target.onNavigation = frame => {
      if (session.verificationTarget !== target || frame !== page.mainFrame()) return;
      const official = officialPage(page);
      // 停止旧画面和输入。仅在官方页面保留可供重新确认的原弹窗。
      session.verificationRecoveryTarget = { page, dialog:official ? target.dialog : null, loginEntryTried:false };
      if (official) target.dialog = null;
      waitForVerificationTarget(session,official ? '顶层验证页已跳转' : '顶层验证页已跳转至未识别来源');
    };
    session.verificationTarget = target;
    page.on?.('framenavigated', target.onNavigation);
    page.on?.('close', target.onClose);
  }

  function verificationActive(session, target) {
    return !!target && live(session) && session.phase === 'verifying' && session.verificationTarget === target
      && !session.qrImage && !target.page.isClosed() && target.page.url() === target.url && officialPage(target.page)
      && (!target.manualLogin || target.url.startsWith(home));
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

  async function verificationAvailable(session, target, check) {
    check();
    if (!verificationActive(session, target)) return false;
    const cookies = await session.context.cookies(home);
    check();
    return verificationActive(session, target) && !signedInCookie(cookies, now());
  }

  async function forwardVerificationInput(session, target, input, viewerId, check) {
    const { page } = target;
    const currentInput = () => verificationActive(session, target)
      && (viewerId == null || target.frameViewer?.id === viewerId);
    target.inputBusy = true;
    try {
      for (const event of input) {
        check();
        if (!currentInput()) return false;
        if (event.type === 'release') await releaseMouse(target);
        else if (event.type === 'text') await page.keyboard.insertText(event.text);
        else if (event.type === 'key') await page.keyboard.press(event.key);
        else if (event.type === 'wheel') await page.mouse.wheel(0, event.amount);
        else {
          await page.mouse.move(event.x, event.y);
          check();
          if (!currentInput()) return false;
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
      return currentInput();
    } catch (error) {
      await releaseMouse(target);
      if (!currentInput()) return false;
      throw error;
    } finally {
      if (target.releasePending) await releaseMouse(target);
      target.releasePending = false;
      target.inputBusy = false;
    }
  }

  function rememberFrame(target, data) {
    if (target.frameData === data) return;
    target.frameData = data;
    target.frameId++;
  }

  function frameResponse(target, key, frameId, pushed = false, binary = false) {
    const view = pushed ? { active:true, pushed:true } : { active:true };
    return target.frameData && (key !== target.key || frameId !== target.frameId)
      ? { ...view, key:target.key, ...viewport, frameId:target.frameId,
        frame:binary ? Buffer.from(target.frameData,'base64') : 'data:image/jpeg;base64,' + target.frameData } : view;
  }

  async function readVerificationFrame(session, target, key, frameId, viewerId, check, streamSignal) {
    check();
    if (streamSignal?.aborted || !verificationActive(session, target) || target.closedViewers.has(viewerId)) return { active:false };
    const viewer = viewerId == null ? null : openFrameViewer(session, target, viewerId);
    if (viewer) {
      viewer.reads++;
      viewer.streamSignal = streamSignal;
    }
    try {
      return await captureVerificationFrame(session, target, key, frameId, viewer, check, streamSignal);
    } finally {
      // 取图和会话复核尚未完成时不能回收当前查看窗口。
      if (viewer && --viewer.reads === 0 && target.frameViewer === viewer && verificationActive(session, target)) {
        viewer.timer = setTimeout(() => {
          if (target.frameViewer === viewer) stopFrameViewer(target, true);
        }, viewerIdleMs);
        viewer.timer.unref?.();
      }
    }
  }

  async function captureVerificationFrame(session, target, key, frameId, viewer, check, streamSignal) {
    const refresh = target.inputRefresh;
    if (refresh && refresh.cast === viewer?.cast) {
      if (refresh.cast.snapshot().data !== refresh.data) target.inputRefresh = null;
      else if (now() - refresh.at >= verificationFrameGrace) {
        // 验证操作后仍停在同一帧时，改用当前页面截图，避免旧画面一直覆盖进度。
        viewer.screenshotOnly = true;
        stopFrameViewer(target, true);
      }
    }
    const source = viewer?.cast;
    const currentFrame = () => !streamSignal?.aborted && verificationActive(session, target) &&
      (!viewer || target.frameViewer === viewer && viewer.cast === source);
    const binary = Boolean(streamSignal);
    const useLatest = () => {
      const cast = source?.snapshot();
      if (!cast?.data || cast.state !== 'ready') return null;
      target.lastScreenshot = null;
      rememberFrame(target, cast.data);
      return frameResponse(target, key, frameId, true, binary);
    };
    const ready = useLatest();
    if (ready) {
      if (!streamSignal || ready.frame) return ready;
      await source.waitForUpdate(source.snapshot().data,streamSignal,verificationInteracting(target) ? 200 : 850);
      if (!currentFrame()) return { active:false };
      const next = useLatest();
      if (next?.frame && (!await verificationAvailable(session,target,check) || !currentFrame())) return { active:false };
      return next ?? { active:true, framePending:true };
    }
    const waitingForPush = source?.snapshot().state === 'starting';
    const interval = !target.frameData || verificationInteracting(target) ? verificationFrameInterval : verificationIdleFrameInterval;
    if (target.frameBusy || now() - target.lastFrameAt < interval) return frameResponse(target, key, frameId, false, binary);
    const { page } = target;
    target.frameBusy = true;
    target.lastFrameAt = now();
    let timer;
    const timeout = new Promise(resolve => {
      timer = setTimeout(() => {
        if (currentFrame()) stop(session, 'error', '抖音验证画面响应超时，请重新扫码。');
        resolve(null);
      }, verificationFrameTimeout);
      timer.unref?.();
    });
    const capture = async () => {
      // 先等推帧启动，避免首帧和截图同时占用渲染进程。
      if (waitingForPush) await source.firstFrame;
      const frame = waitingForPush ? null : await page.screenshot({
        type:'jpeg', quality:65, scale:'css', timeout:verificationScreenshotTimeout,
      }).catch(error => {
        if (error.name !== 'TimeoutError') throw error;
        return null;
      });
      if (!currentFrame() || !await verificationAvailable(session, target, check) || !currentFrame()) return { active:false };
      const latest = useLatest();
      if (latest) return latest;
      if (!frame) return { active:true, framePending:true };
      if (!target.lastScreenshot?.equals(frame)) {
        target.lastScreenshot = frame;
        rememberFrame(target, frame.toString('base64'));
      }
      return frameResponse(target, key, frameId, false, binary);
    };
    try {
      const response = await Promise.race([capture(), timeout]);
      if (!response || !currentFrame()) return { active:false };
      if (response.framePending && !waitingForPush && viewer && !viewer.retriedPush
        && typeof session.context?.newCDPSession === 'function') {
        viewer.retriedPush = true;
        viewer.screenshotOnly = false;
        stopFrameViewer(target, true);
      }
      return response;
    } catch (error) {
      if (!currentFrame()) return { active:false };
      throw error;
    } finally {
      clearTimeout(timer);
      target.frameBusy = false;
    }
  }

  async function verifyInline(id, { key, input = [], frame = true, frameId, viewerId, manualViewKey, viewClosed = false, streamSignal }, check) {
    if (!Array.isArray(input) || input.length > 24 || !input.every(validInput) || typeof frame !== 'boolean'
      || frameId != null && (!Number.isSafeInteger(frameId) || frameId < 1)
      || viewerId != null && (typeof viewerId !== 'string' || !/^[0-9a-f]{16}$/.test(viewerId))
      || manualViewKey != null && (typeof manualViewKey !== 'string' || manualViewKey.length !== 36)
      || typeof viewClosed !== 'boolean' || viewClosed && (!viewerId || frame || input.length > 1 || input[0] && input[0].type !== 'release'))
      throw new DouyinLoginError('验证操作格式无效');
    const started = performance.now();
    const session = requireSession(id);
    const target = session?.verificationTarget;
    // 返回主站后，旧验证流和旧页面的请求都不能开始抓取新页面。
    if ((manualViewKey ?? null) !== (target?.manualLogin ? target.key : null)) {
      check();
      return frame ? { active:false, viewerClosed:true } : { active:false };
    }
    if (!await verificationAvailable(session, target, check)) return { active:false };
    if (viewClosed) {
      retireViewerId(target, viewerId);
      if (target.frameViewer?.id === viewerId) {
        stopFrameViewer(target);
        await requestMouseRelease(target);
      }
      return { active:false };
    }
    if (target.closedViewers.has(viewerId)) return frame ? { active:false, viewerClosed:true } : { active:false };
    // 只处理当前验证画面上的真实用户输入，截图可以同时进行。
    if (input.length) {
      if (key !== target.key) return { active:false };
      if (viewerId != null && target.frameViewer?.id !== viewerId) return { active:false };
      if (target.inputBusy) {
        // 单独的释放请求常来自关闭窗口，须在现有输入结束后释放鼠标。
        if (input.length === 1 && input[0].type === 'release') {
          void requestMouseRelease(target);
          return { active:true };
        }
        return { active:true, busy:true };
      }
      const remaining = verificationInputTimeout - (performance.now() - started);
      if (remaining <= 0) throw new DouyinLoginError('抖音验证操作等待超时，请重试。');
      const cast = target.frameViewer?.cast;
      const data = cast?.snapshot().data;
      if (input.some(event => event.type !== 'release')) {
        target.lastInputAt = now();
        cast?.wake?.();
      }
      let timer;
      const timeout = new Promise(resolve => {
        timer = setTimeout(() => {
          if (verificationActive(session, target)) stop(session, 'error', '抖音验证页面操作超时，请重新扫码。');
          resolve(false);
        }, remaining);
        timer.unref?.();
      });
      try {
        if (!await Promise.race([forwardVerificationInput(session, target, input, viewerId, check), timeout])) return { active:false };
      } finally { clearTimeout(timer); }
      if (data && cast === target.frameViewer?.cast && input.some(event => ['up','wheel','key','text'].includes(event.type)))
        target.inputRefresh ??= { cast, data, at:now() };
    }
    check();
    if (!verificationActive(session, target)) return { active:false };
    return frame ? readVerificationFrame(session, target, key, frameId, viewerId, check, streamSignal) : { active:true };
  }

  function stop(session, value, error = null) {
    session.qrFinalProgress = value === 'error' || value === 'expired' ? qrProgress(session,now) : null;
    phase(session, value);
    session.error = error;
    session.credential = session.qrImage = session.verification = null;
    session.abort.abort();
    void disposeBrowser(session);
  }

  function disposeBrowser(session) {
    session.qrResponses?.close();
    session.qrResponses = null;
    session.context = null;
    if (!session.browser) return session.disposing;
    const browser = session.browser;
    session.browser = null;
    session.disposing = browser.close().catch(() => {});
    browserWork = Promise.all([browserWork, session.disposing]).then(() => {});
    return session.disposing;
  }

  function expire(session) {
    if (!session) return;
    const time = now();
    if (session.verificationRecoveryUntil != null && time >= session.verificationRecoveryUntil) {
      const reason = session.verificationRecoveryReason;
      const recovery = session.verificationRecoveryTarget;
      const landing = recovery?.page;
      let detail;
      if (landing) {
        if (landing.isClosed()) detail = '后续页面已关闭';
        else if (landing.url().startsWith(home)) detail = recovery.loginEntryTried
          ? '抖音主站已尝试扫码入口' : '抖音主站未识别到扫码入口';
        else detail = officialPage(landing) ? '其他抖音官方页面' : '后续页面来源未识别';
      }
      const ui = recovery?.loginUi;
      const layout = ui ? `页面结构 ready=${ui.ready} 弹窗=${ui.dialogs} 扫码容器=${ui.qrContainers} 图片=${ui.images} 可读图=${ui.readableImages} 画布=${ui.qrCanvases} 子框架=${ui.frames}`
        : recovery?.loginEntryTried ? '点击后未能读取页面结构' : null;
      stop(session, 'error', '抖音验证页面长时间未能接入，请重新扫码。');
      try { onDiagnostic(['页面接入超时',reason,detail,layout].filter(Boolean).join(' · ')); } catch { /* 诊断输出不影响登录状态。 */ }
    } else if (session.expiresAt != null && time >= session.expiresAt)
      stop(session, 'expired', '本次抖音扫码已过期，请重新生成二维码。');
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
      // 先结束上一轮浏览器启动和回收，再用新的浏览器上下文扫码。
      const opening = browserWork.then(async () => {
        if (!live(session)) return;
        const browser = await launch({ headless: !session.showBrowser, signal:session.abort.signal });
        session.browser = browser;
        if (!live(session)) await disposeBrowser(session);
        return browser;
      });
      browserWork = opening.then(() => {}, () => {});
      const browser = await opening;
      if (!live(session)) return;
      const { signal } = session.abort;
      let context, page, onAbort;
      const cancelled = new Promise(resolve => {
        onAbort = resolve;
        signal.addEventListener('abort', onAbort, { once:true });
      });
      try {
        // 刷新取消时，关闭浏览器后仍未返回的页面请求不能继续占用扫码任务。
        context = await Promise.race([browser.newContext({ viewport, locale:'zh-CN', acceptDownloads:false }), cancelled]);
        if (!live(session)) return;
        session.context = context;
        if (typeof context.on === 'function' && typeof context.off === 'function') {
          session.qrResponses = watchQrResponses(context,() => live(session) && session.phase !== 'authorizing',now);
        }
        page = await Promise.race([context.newPage(), cancelled]);
        if (!live(session)) return;
        await Promise.race([page.goto(home, { waitUntil:'domcontentloaded', timeout:45_000 }), cancelled]);
        session.qrPageReady = true;
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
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
        let verification, fallback, replyQr, manualLanding, inspected = false, readFailed = false, verificationReadFailed = false;
        for (const item of pages) {
          const url = item.url();
          const target = session.verificationTarget;
          const checkingTarget = target?.page === item && verificationActive(session,target);
          const recovery = session.verificationRecoveryTarget;
          const previousDialog = checkingTarget ? target.dialog : recovery?.page === item ? recovery.dialog : null;
          const observeLoginUi = recovery?.page === item && recovery.loginEntryChecked;
          const received = session.qrResponses?.current();
          const replyImageReady = received?.page === item && Boolean(received.image);
          let navigated = false;
          const watch = frame => { if (frame === item.mainFrame?.()) navigated = true; };
          item.on?.('framenavigated',watch);
          try {
            const result = await readPage(item,{verifying:session.phase === 'verifying',previousDialog,observeLoginUi,replyImageReady});
            if (!live(session) || navigated || item.isClosed() || item.url() !== url || !officialPage(item)) {
              if (result?.dialog !== previousDialog) disposeVerificationDialog(result?.dialog);
              if (!live(session)) break;
              continue;
            }
            inspected = true;
            if (observeLoginUi && session.verificationRecoveryTarget === recovery) {
              recovery.loginUi = result?.loginUi;
              if (url.startsWith(home) && ['interactive','complete'].includes(recovery.loginUi?.ready))
                manualLanding = { page:item, url };
            }
            if (result?.verification) {
              verification = {state:result,page:item,url};
              break;
            }
            const reply = session.qrResponses?.current();
            if (reply?.image && reply.page === item && !result?.expired) replyQr = reply;
            if (!fallback && (imageValid(result?.qr) || result?.expired)) fallback = result;
          } catch {
            readFailed = true;
            verificationReadFailed ||= checkingTarget && verificationActive(session,target);
          } finally {
            item.off?.('framenavigated',watch);
          }
        }
        if (!live(session)) break;
        if (!verification && (verificationReadFailed || !inspected && readFailed)) {
          if (session.verificationRecoveryUntil == null && ++readErrors >= 5)
            throw new DouyinLoginError('抖音官方登录页面暂不可用，请重新扫码。');
          if (live(session)) await delay(pollEvery, undefined, { signal:session.abort.signal });
          continue;
        }
        readErrors = 0;
        const issued = replyQr && session.qrResponses?.current() === replyQr && !fallback?.expired
          ? { qr:replyQr.image } : fallback;
        const state = verification?.state ?? issued;
        if (state?.dialog && (state.expired || imageValid(state.qr) || session.showBrowser) &&
          state.dialog !== session.verificationTarget?.dialog && state.dialog !== session.verificationRecoveryTarget?.dialog)
          disposeVerificationDialog(state.dialog);
        if (state?.expired) {
          stop(session, 'expired', '抖音二维码已过期，请重新生成。');
        } else if (state?.verification) {
          if (session.phase !== 'verifying') phase(session, 'verifying');
          session.qrImage = imageValid(state.qr) ? state.qr : null;
          if (session.qrImage || session.showBrowser) {
            clearVerificationRecovery(session);
            clearVerification(session);
          } else bindVerification(session, verification.page, verification.url, state.dialog ?? null);
          session.verification = session.qrImage ? '请用手机抖音扫描验证二维码并完成官方验证。'
            : session.showBrowser ? '请在临时抖音官方窗口完成安全验证。'
            : '抖音要求在网页完成安全验证。请打开控制台内的验证窗口。';
        } else if (imageValid(state?.qr)) {
          if (session.phase !== 'waiting' || session.qrImage !== state.qr) phase(session, 'waiting');
          session.qrImage = state.qr;
          session.verification = null;
        } else if (manualLanding && !manualLanding.page.isClosed() && manualLanding.page.url() === manualLanding.url) {
          // 原会话继续等二维码，用户需要操作时才打开主站画面。
          bindVerification(session, manualLanding.page, manualLanding.url, null, { manualLogin:true });
          session.verification = '已接回抖音主站，正在后台等待二维码。需要操作时可打开画面。';
          try { onDiagnostic('验证跳转后已接回抖音官方页面，等待用户继续登录'); } catch { /* 诊断输出不影响登录状态。 */ }
        } else if (session.phase === 'starting' && now() - lastEntryCheck >= 5000 && officialPage(page)) {
          lastEntryCheck = now();
          const header = page.locator('#douyin-header').getByText('登录', { exact:true });
          const entry = await header.first().isVisible() ? header.first() : page.getByRole('button', { name:'登录', exact:true }).first();
          if (await entry.isVisible()) await entry.click({ timeout:2000 }).catch(() => {});
        } else if (session.verificationRecoveryTarget && now() - lastEntryCheck >= 5000) {
          const recovery = session.verificationRecoveryTarget;
          const returnPage = recovery.page;
          const url = returnPage.url();
          if (!recovery.loginEntryTried && !returnPage.isClosed() && url.startsWith(home)) {
            // 完成人工安全验证后，抖音可能回到普通登录页。仅恢复同一窗口的官方扫码入口。
            lastEntryCheck = now();
            const entry = returnPage.locator('#douyin-header').getByText('登录', { exact:true }).first();
            const visible = await entry.isVisible();
            if (live(session) && session.verificationRecoveryTarget === recovery && returnPage.url() === url) {
              recovery.loginEntryChecked = true;
              if (visible) {
                recovery.loginEntryTried = true;
                const reopened = await entry.click({ timeout:2000 }).then(() => true, () => false);
                if (reopened && live(session) && session.verificationRecoveryTarget === recovery) {
                  const until = session.verificationRecoveryUntil;
                  const loadUntil = Math.min(now() + verificationLoginLoadTimeout, until + verificationLoginLoadTimeout);
                  if (loadUntil > until) setVerificationRecoveryDeadline(session, loadUntil);
                  try { onDiagnostic('验证页跳转后已点击官方登录入口'); } catch { /* 诊断输出不影响登录状态。 */ }
                }
              }
            }
          }
        }
        const target = session.verificationTarget;
        if (!state?.verification && !(target?.manualLogin && verificationActive(session,target))) waitForVerificationTarget(session);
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
