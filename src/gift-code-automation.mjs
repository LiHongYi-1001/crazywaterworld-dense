import path from 'node:path';
import { DATA_DIR } from './accounts.mjs';
import { giftCodeCandidates, startGiftCodes, GIFT_LIMIT_WAIT_MS } from './gift-codes.mjs';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';
import { tenantDirectory, tenantLayout } from './tenant-data.mjs';

const CHECK_MS = 60_000;

export function createGiftCodeAutomation({ library, targets, report = () => {}, directory = DATA_DIR, now = Date.now }) {
  const file = path.join(directory, 'gift-code-auto.json');
  const fileFor = owner => tenantLayout(directory) ? path.join(tenantDirectory(directory,owner),path.basename(file)) : file;
  const key = (owner, id) => JSON.stringify([owner, id]);
  function enabledKeys(owner) {
    const data = readJson(fileFor(owner), []);
    if (!Array.isArray(data) || data.some(item => typeof item !== 'string')) throw Error('自动兑换设置格式异常');
    return new Set(data);
  }
  const enabled = (owner, id) => enabledKeys(owner).has(key(owner, id));
  function setEnabled(owner, id, value) {
    if (typeof value !== 'boolean') throw Error('请选择是否开启自动兑换');
    const file = fileFor(owner);
    withFileLock(file, () => {
      const keys = enabledKeys(owner), entry = key(owner, id);
      if (keys.has(entry) === value) return;
      if (value) keys.add(entry);
      else keys.delete(entry);
      atomicJson(file, [...keys]);
    });
    return value;
  }
  function copyEnabled(owner, sourceId, targetIds, saveSettings) {
    const file = fileFor(owner);
    return withFileLock(file, () => {
      const previous = enabledKeys(owner), next = new Set(previous);
      const automatic = previous.has(key(owner, sourceId));
      let changed = false;
      for (const id of targetIds) {
        const entry = key(owner, id);
        if (next.has(entry) === automatic) continue;
        if (automatic) next.add(entry);
        else next.delete(entry);
        changed = true;
      }
      if (changed) atomicJson(file, [...next]);
      try { return saveSettings(); }
      catch (error) {
        if (changed) atomicJson(file, [...previous]);
        throw error;
      }
    });
  }

  let timer, running, closed = false;
  const lastAttempt = new Map();
  async function run() {
    const shared = { stop:'' };
    for (const target of targets()) {
      if (closed || shared.stop) break;
      const { owner, id, ready, dispatch } = target;
      const shouldContinue = () => !closed && ready() && enabled(owner, id);
      try {
        const at = now(), entry = key(owner, id);
        if (!shouldContinue() || at - (lastAttempt.get(entry) ?? -Infinity) < GIFT_LIMIT_WAIT_MS) continue;
        const { candidates } = giftCodeCandidates([id], at, library.view(owner));
        const batch = [];
        let length = 0;
        for (const { code } of candidates) {
          if (batch.length === 100 || length + code.length + Number(length > 0) > 12_000) break;
          length += code.length + Number(length > 0);
          batch.push(code);
        }
        if (!batch.length) continue;
        lastAttempt.set(entry, at);
        const job = startGiftCodes(id, batch.join('\n'), dispatch, shared, { shouldContinue, now:at });
        await job.done;
        if (job.planned) report(target, 'info', '自动兑换已检查 ' + job.planned + ' 个码，结果见兑换记录');
      } catch (error) { report(target, 'warn', '自动兑换检查失败：' + error.message); }
    }
  }
  function check() {
    if (closed) return;
    if (!running) running = run().catch(error => report(null, 'warn', '读取自动兑换设置失败：' + error.message))
      .finally(() => { running = undefined; });
    return running;
  }
  return {
    fileFor, enabled, setEnabled, copyEnabled, check,
    start() { if (!closed && !timer) { timer = setInterval(check, CHECK_MS); timer.unref?.(); } },
    close() { closed = true; clearInterval(timer); return running; },
  };
}
