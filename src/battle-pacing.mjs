import { setTimeout as sleep } from 'node:timers/promises';

export const CHALLENGE_INTERVAL_MS = 5000;
export const MAINLINE_CHALLENGE = 'ChallengeStageRequest';
export const TRIAL_CHALLENGE = 'TrialRaidChallengeRequest';
const pacingByClient = new WeakMap();

export function createChallengePacing({ now = () => performance.now(), wait = sleep } = {}) {
  return { now, wait, nextAt: 0, tail: null };
}

export function bindChallengePacing(client, pacing) {
  pacingByClient.set(client, pacing);
}

export const challengeRejected = (error, request) => Boolean(error.prompt && error.request === request);
export function unknownChallengeResult(message, cause) {
  return Object.assign(new Error('挑战战果未确认，已停止：' + message, { cause }), { code: 'CHALLENGE_OUTCOME_UNKNOWN' });
}

export function requestChallenge(client, request, body, {
  enabled = () => true, signal, wait, prepare,
} = {}) {
  if (!pacingByClient.has(client)) bindChallengePacing(client, createChallengePacing());
  const pacing = pacingByClient.get(client), epoch = client.connectionEpoch;
  const authorized = () => !signal?.aborted && client.connected !== false && epoch === client.connectionEpoch && enabled();
  const notSent = () => Object.assign(new Error('账号状态已变化，未发送挑战'), { notSent: true, request });
  const run = async () => {
    for (let remaining = pacing.nextAt - pacing.now(); remaining > 0; remaining = pacing.nextAt - pacing.now()) {
      if (!authorized()) throw notSent();
      try { await (wait ?? pacing.wait)(Math.ceil(remaining), undefined, { signal }); }
      catch (error) { if (signal?.aborted) throw notSent(); throw error; }
    }
    if (!authorized()) throw notSent();
    const prepared = await prepare?.();
    if (prepared === false) return;
    if (!authorized()) throw notSent();
    let sent = false;
    // 已通过最后一次授权，记录调用套接字的时刻。读取门延迟和回包耗时都不会缩短发送间隔。
    const onSent = () => {
      pacing.nextAt = pacing.now() + CHALLENGE_INTERVAL_MS;
      sent = true;
    };
    try {
      const reply = await client.request(request, prepared ?? body, request.replace(/Request$/, 'Response'), 15000, {
        beforeSend: authorized, onSent,
      });
      if (!sent) onSent();
      return reply;
    } catch (error) {
      if (!sent && !error.notSent) onSent();
      if (error.notSent || challengeRejected(error, request)) throw error;
      throw unknownChallengeResult(error.message, error);
    }
  };
  const job = (pacing.tail ?? Promise.resolve()).then(run, run);
  pacing.tail = job;
  const clear = () => { if (pacing.tail === job) pacing.tail = null; };
  job.then(clear, clear);
  return job;
}
