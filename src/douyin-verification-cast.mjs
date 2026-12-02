const captureTimeout = 1500;
const closeTimeout = 600;
const frameAckInterval = 80;
const maxFrameLength = 1_500_000;
const base64 = /^[A-Za-z0-9+/]+={0,2}$/;
const pages = new WeakMap();
const unavailable = {
  snapshot: () => ({ state:'unavailable', data:null }),
  stop: async () => {},
};

function fitsViewport(metadata, viewport) {
  return metadata?.offsetTop === 0 && metadata.pageScaleFactor === 1
    && metadata.deviceWidth === viewport.width && metadata.deviceHeight === viewport.height;
}

function waitForClose(commands) {
  let timer;
  const deadline = new Promise(resolve => {
    timer = setTimeout(resolve, closeTimeout);
    timer.unref?.();
  });
  return Promise.race([Promise.allSettled(commands), deadline]).finally(() => clearTimeout(timer));
}

export function startVerificationCast(context, page, { viewport, isCurrent }) {
  if (typeof context?.newCDPSession !== 'function') return unavailable;

  const surface = pages.get(page) ?? {};
  pages.set(page, surface);
  void surface.active?.stop();
  if (surface.blocked) return unavailable;

  let cdp, closing, ackTimer, latest = null, stopped = false, lastAckAt = -Infinity;
  const pendingAcks = [];
  const previousClose = surface.closing;
  const timer = setTimeout(() => { void stop(); }, captureTimeout);
  timer.unref?.();

  function current() {
    return !stopped && surface.active === controller && isCurrent();
  }

  function flushAck() {
    if (!current() || ackTimer || !pendingAcks.length) return;
    const wait = frameAckInterval - (performance.now() - lastAckAt);
    if (wait > 0) {
      ackTimer = setTimeout(() => { ackTimer = null; flushAck(); }, Math.ceil(wait));
      ackTimer.unref?.();
      return;
    }
    lastAckAt = performance.now();
    void cdp.send('Page.screencastFrameAck', { sessionId:pendingAcks.shift() }).catch(() => { void stop(); });
    flushAck();
  }

  function onFrame({ data, metadata, sessionId }) {
    if (!current()) {
      void stop();
      return;
    }
    if (!Number.isSafeInteger(sessionId) || sessionId < 0 || pendingAcks.length >= 8
      || !fitsViewport(metadata, viewport) || typeof data !== 'string'
      || data.length > maxFrameLength || !base64.test(data)) {
      void stop();
      return;
    }
    latest = data;
    clearTimeout(timer);
    pendingAcks.push(sessionId);
    flushAck();
  }

  function onClose() {
    const session = cdp;
    cdp = null;
    session.off('Page.screencastFrame', onFrame);
    session.off('close', onClose);
    void stop();
  }

  function stop() {
    if (stopped) return closing ?? Promise.resolve();
    stopped = true;
    latest = null;
    clearTimeout(timer);
    clearTimeout(ackTimer);
    pendingAcks.length = 0;
    if (surface.active === controller) surface.active = null;
    if (!cdp) return Promise.resolve();

    const session = cdp;
    cdp = null;
    session.off('Page.screencastFrame', onFrame);
    session.off('close', onClose);
    const commands = [
      Promise.resolve().then(() => session.send('Page.stopScreencast')),
      Promise.resolve().then(() => session.detach()),
    ];
    // At least one command must confirm the old capture is gone before the
    // next viewer can start on this page. Each viewer can still fall back.
    const fence = surface.closing = Promise.any(commands).then(
      () => { if (surface.closing === fence) surface.closing = null; },
      () => { surface.blocked = true; },
    );
    closing = waitForClose(commands);
    return closing;
  }

  const controller = {
    snapshot() {
      if (!current()) void stop();
      return { state:stopped ? 'unavailable' : latest ? 'ready' : 'starting', data:latest };
    },
    stop,
  };
  surface.active = controller;

  async function open() {
    try {
      await previousClose;
      if (!current() || surface.blocked) {
        void stop();
        return;
      }
      const session = await context.newCDPSession(page);
      if (!current()) {
        await session.detach();
        void stop();
        return;
      }
      cdp = session;
      cdp.on('Page.screencastFrame', onFrame);
      cdp.on('close', onClose);
      // 静止页面可能只生成一帧。保留首帧，用确认节奏限制后续帧。
      await cdp.send('Page.startScreencast', {
        format:'jpeg', quality:65, maxWidth:960, maxHeight:675, everyNthFrame:1,
      });
    } catch {
      void stop();
    }
  }
  void open();
  return controller;
}
