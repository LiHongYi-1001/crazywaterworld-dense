import { limitOrUnlimited } from './configured-limits.mjs';
import { worldTimeWindow } from './world-strategy.mjs';

export function pendingKickRecovery(value) {
  if (value?.kind !== 'kicked' || !Number.isSafeInteger(value.attempt) || value.attempt < 0 ||
      !Number.isSafeInteger(value.waitStartedAt) || value.waitStartedAt < 0) return null;
  if (value.nextAt === null ? value.attempt === 0 : !Number.isSafeInteger(value.nextAt) || value.nextAt < value.waitStartedAt) return null;
  return { kind: 'kicked', attempt: value.attempt, waitStartedAt: value.waitStartedAt, nextAt: value.nextAt };
}

// 仅为用户仍授权的持续挂机恢复连接；每个账号一个控制器，取消后旧定时任务不能复活。
export function createReconnectController({ getSettings, allowed, connect, report, save = () => {}, setTimer = setTimeout, clearTimer = clearTimeout, random = Math.random, now = Date.now }) {
  let timer = null, version = 0, attempt = 0, pending = false, nextAt = null, waitStartedAt = null, kind = null, finish = null;
  const policyAllows = () => getSettings()?.enabled === true && (kind === 'network' || kind === 'kicked' && getSettings().reclaimAfterKick === true);
  const permit = () => allowed() && policyAllows();
  const settle = (result, preserve = false) => {
    if (kind === 'kicked' && !preserve) save(null);
    pending=false; nextAt=null; waitStartedAt=null; const resolve=finish; finish=null; resolve?.(result);
  };
  const cancel = ({ preserve = false } = {}) => { version++; clearTimer(timer); timer=null; settle(false, preserve); attempt=0; kind=null; };
  function arm(v, startedAt, resumedNextAt) {
    if (v!==version) return;
    if (!permit()) { settle(false); return; }
    const pref=getSettings();
    if (attempt>=limitOrUnlimited(pref.maxAttempts)) { settle(false);report('重连次数已达上限，请检查连接后手动启动');return; }
    const currentTime = now();
    const waitingFrom = startedAt ?? currentTime;
    const inWindow = pref.windowEnabled && worldTimeWindow(waitingFrom / 1000, pref).open;
    const interval = inWindow ? pref.windowIntervalSeconds : pref.intervalSeconds || pref.intervalMinutes * 60;
    const backoff = Math.min(86400000, interval * 1000 * 2 ** attempt);
    const fraction = Math.max(0, Math.min(1, random()));
    const jitter = pref.jitterSeconds >= 0 ? Math.round(fraction * pref.jitterSeconds * 2000) - pref.jitterSeconds * 1000 : backoff * fraction * .05;
    const delay = Math.max(1000, backoff + jitter);
    waitStartedAt = waitingFrom;
    nextAt = resumedNextAt ?? waitingFrom + delay;
    pending = true;
    if (kind === 'kicked') save({ kind, attempt, waitStartedAt, nextAt });
    report('等待第'+(attempt+1)+'次重连');
    timer=setTimer(async()=>{
      if(v!==version)return;
      timer=null;nextAt=null;
      if(!permit()){settle(false);return;}
      if (attempt >= limitOrUnlimited(getSettings().maxAttempts)) { arm(v); return; }
      attempt++;
      if (kind === 'kicked') save({ kind, attempt, waitStartedAt, nextAt });
      try {
        const restored = await connect(() => v === version);
        if (v === version && restored !== false) { attempt=0;settle(true);report('重连成功，已同步账号后恢复挂机'); }
        else if (v === version) settle(false);
      }
      catch(error){if(v===version){if(error.loginResponse||error.recoverable===false||/^unexpected auth reply:/.test(error.message??'')){settle(false);kind='rejected';report('服务器拒绝登录或认证回复异常，已停止自动重连，请手动检查登录凭据和服务状态');return;}report('重连失败：'+error.message);arm(v);}}
    }, Math.max(0, nextAt - currentTime));
    timer?.unref?.();
  }
  return { cancel, refresh() {
    if (!pending) return;
    if (!policyAllows()) { cancel(); return; }
    if (nextAt === null) return;
    clearTimer(timer);
    timer = null;
    arm(++version, waitStartedAt);
  }, schedule(reason='network', saved) {
    const resume = reason === 'kicked' ? pendingKickRecovery(saved) : null;
    cancel({ preserve: !!resume });
    kind=reason;
    attempt = resume?.attempt ?? 0;
    return new Promise(resolve => { finish=resolve; arm(version, resume?.nextAt == null ? undefined : resume.waitStartedAt, resume?.nextAt); });
  }, view:()=>({pending,attempt,nextAt,kind}) };
}
