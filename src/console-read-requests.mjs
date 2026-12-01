export function createConsoleReadRequests({ timeoutMs = 30_000, now = () => Date.now() } = {}) {
  const pending = new Set();
  const timeout = () => Object.assign(Error('读取控制台超时，请重试'), { name:'TimeoutError' });

  async function read(work, signal) {
    const controller = new AbortController();
    let cancel;
    const cancelled = new Promise((_, reject) => {
      cancel = reason => { controller.abort(reason); reject(reason); };
    });
    const request = { started:now(), cancel };
    const abort = () => cancel(signal.reason);
    const timer = setTimeout(() => cancel(timeout()), timeoutMs);
    pending.add(request);
    signal?.addEventListener('abort', abort, { once:true });
    if (signal?.aborted) abort();
    try {
      return await Promise.race([cancelled, Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return work(controller.signal);
      })]);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      pending.delete(request);
    }
  }

  function abortStale() {
    const current = now();
    for (const request of pending) {
      if (current - request.started >= timeoutMs) request.cancel(timeout());
    }
  }

  return { read, abortStale };
}
