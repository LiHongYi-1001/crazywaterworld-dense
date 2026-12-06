import { AsyncResource } from 'node:async_hooks';

// 手动动作登记在账号队列，也可以在挂机结束一个安全步骤后先执行一笔。
export function createManualShopQueue() {
  const waiting = new Set();
  return {
    schedule(enqueue, work, { startTimeout = 0 } = {}) {
      let resolve, reject;
      const result = new Promise((ok, fail) => { resolve = ok; reject = fail; });
      const run = AsyncResource.bind(() => {
        if (waiting.delete(run)) {
          clearTimeout(timer);
          Promise.resolve().then(work).then(resolve,reject);
        }
        return result;
      });
      const cancel = error => { if (waiting.delete(run)) { clearTimeout(timer); reject(error); } };
      const timer = startTimeout > 0 ? setTimeout(() => cancel(Object.assign(
        Error('账号忙，未取得安全操作时隙，请稍后重试'),{notSent:true})),startTimeout) : null;
      waiting.add(run);
      try { Promise.resolve(enqueue(run)).catch(cancel); }
      catch (error) { cancel(error); }
      return result;
    },
    async checkpoint() {
      const next = waiting.values().next().value;
      // 请求出错由该笔 HTTP 请求报告，已在队列中的挂机动作可以继续。
      if (next) await next().catch(() => {});
    },
  };
}
