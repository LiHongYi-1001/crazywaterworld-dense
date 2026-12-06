import { EventEmitter } from 'node:events';
import { AsyncLocalStorage } from 'node:async_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { publicChatType } from './chat-channel.mjs';
import { assertWorldBossFleetWrite } from './world-boss-fleet-lock.mjs';

const readScope = new AsyncLocalStorage();
const requestTimingScope = new AsyncLocalStorage();
export function measureGameRequests(work, record) {
  const scope = { record };
  return requestTimingScope.run(scope, async () => {
    try { return await work(); }
    finally { scope.record = null; }
  });
}
export const READ_GATE_LIMIT_MS = 20_000;
const preSendTimeout = request => Object.assign(new Error('等待发送时隙超时，未发送请求'), {
  code:'REQUEST_PRE_SEND_TIMEOUT', request, notSent:true, released:true,
});
const readAcquireTimeout = () => Object.assign(new Error('账号忙，未取得安全读取时隙，请稍后重试'), {
  code:'READ_ACQUIRE_TIMEOUT', notSent:true,
});
function assertSendTime(request, deadline) {
  if (deadline !== undefined && (!Number.isFinite(deadline) || Date.now() >= deadline)) throw preSendTimeout(request);
}
function waitForTurn(previous, deadline, timeoutError, run) {
  let timer, canceled = false;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => { canceled = true; reject(timeoutError()); }, Math.max(0, deadline - Date.now()));
  });
  const scheduled = previous.then(() => {
    clearTimeout(timer);
    if (canceled || Date.now() >= deadline) throw timeoutError();
    return run();
  });
  scheduled.then(() => clearTimeout(timer), () => clearTimeout(timer));
  // 调用者可先收到未发送超时，串行尾部仍等前序真实操作结束。
  return { scheduled, result:Promise.race([scheduled, expired]) };
}
// 仅同步授权谓词；失败发生在socket.send之前，调用者可安全撤销未发送预留。
function assertBeforeSend(name, beforeSend) {
  if (!beforeSend) return;
  let allowed = false;
  try { allowed = beforeSend() === true; } catch { /* 授权检查失败一律不发送。 */ }
  if (!allowed) throw Object.assign(new Error('操作授权已取消，未发送请求'), { code:'REQUEST_NOT_SENT', request:name, notSent:true, released:true });
}
import { createCodec } from './codec.mjs';
import { inspectGameFrame } from './frame-header.mjs';

export const MAX_SEQ = 2147483647;
const HALF_SEQ = (MAX_SEQ - 1) / 2;
const MEMBER_REQUESTS = new Set([
  'GuildInfoRequest', 'GotGuildWelfarePackRequest', 'GuildAidListRequest', 'GuildCityInfoRequest',
  'GuildTechInfoRequest', 'UpgradeGuildTechRequest', 'GuildOrderRequest', 'TradeGuildRadarRequest', 'TradeCityReportRequest',
  'GuildAidHelpRequest', 'GuildAidAskRequest', 'MyGuildAidRequest', 'GotMyGuildAidRequest', 'GotGuildTitleRewardRequest',
]);
const guildChat = (name, body) => (name === 'SendChatRequest' || name === 'ChatRecordRequest') && publicChatType(body?.channel) === 2;

export const TICK_INTERVAL_MS = 1000;
export const PING_TIMEOUT_MS = 10000;
export const MAX_MISSED_PINGS = 3;
export const LOGIN_TIMEOUT_MS = 15000;
export const ACK_DELAY_MS = 1000;
export const HEARTBEAT_DEADLINE_MS = PING_TIMEOUT_MS * MAX_MISSED_PINGS;

export const DEFAULT_GATEWAY = 'wss://dhyaoj-gate.khlgamen.com/ws';

export function nextSeqNo(seq) {
  return seq === MAX_SEQ ? 1 : seq + 1;
}

// protobufjs decodes int64 into { low, high, unsigned } when no Long library is
// installed, so values echoed back by the server need converting before compare.
export function toNumber(value) {
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object' && typeof value.low === 'number') {
    return value.high * 4294967296 + (value.low >>> 0);
  }
  return Number(value);
}

export function isSeqNoInRange(seq, right) {
  if (!(right > 0 && right <= MAX_SEQ)) throw new RangeError(`Invalid seqNoRight=${right}`);
  const left = right - HALF_SEQ;
  if (left > 0) return seq >= left && seq <= right;
  return (seq >= 1 && seq <= right) || (seq >= MAX_SEQ + left && seq <= MAX_SEQ);
}

export class GameClient extends EventEmitter {
  constructor({ url = DEFAULT_GATEWAY, protocol, login = null, authorizeSend, acquireRequestSlot } = {}) {
    super();
    // 控制台会为每个连接挂多个 message/state 监听（推送缓存、舰队归队、活动同步、协议跟踪等），
    // 正常就超过EventEmitter默认10条上限；这里是预期用量，不是泄漏。监听随连接实例销毁。
    this.setMaxListeners(50);
    this.url = url;
    this.login = login;
    this.authorizeSend = authorizeSend;
    this.acquireRequestSlot = acquireRequestSlot;
    this.protocol = protocol;
    // v71 lacks this unsolicited v74 update. Reward claims read their state
    // from DailyTaskInfoResponse, so they don't need to consume its payload.
    this.codec = createCodec(protocol, { optionalPush: 'SCTierTaskUpdate' });
    this.promptNames = protocol.Prompt ?? {};
    this.warnedAboutSkippedPush = false;
    this.state = 'IDLE';
    this.socket = null;
    this.sendSeqNo = Math.floor(1000 * Math.random()) + 1;
    this.recvSeqNo = null;
    this.nextAckSeqNo = null;
    this.ackTimer = null;
    this.gapTimer = null;
    this.tickTimer = null;
    this.lastPingTimestamp = 0;
    this.pingAttempts = new Map();
    this.heartbeatNow = () => performance.now();
    this.lastResponseAt = 0;
    this.latencyMs = 0;
    this.serverClockOffsetMs = 0;
    this.pending = [];
    this.watchers = [];
    this.sendOrder = 0;
    this.readGate = null;
    this.readTail = null;
    this.stopping = false;
    this.closeReason = null;
    this.loginAbort = null;
    this.connectionEpoch = 0;
  }

  get connected() {
    return this.socket !== null && this.socket.readyState === 1;
  }

  setState(state, detail) {
    this.state = state;
    this.emit('state', { state, detail });
  }

  async connect(loginBody = this.login, { timeout = LOGIN_TIMEOUT_MS } = {}) {
    if (this.connected || this.loginAbort) throw new Error('already connected or connecting');
    this.releaseRequests('旧连接已替换');
    this.discardSocket('replaced');
    this.stopping = false;
    this.closeReason = null;
    const epoch = ++this.connectionEpoch;
    this.setState('CONNECTING', this.url);

    let socket;
    try { socket = new WebSocket(this.url); }
    catch (error) {
      this.closeReason = 'protocol';
      this.setState('FAILED', '游戏连接地址或协议无效');
      throw Object.assign(error, { recoverable: false });
    }
    socket.binaryType = 'arraybuffer';
    this.socket = socket;

    let frame;
    try { frame = this.codec.encode('LoginRequest', this.bumpSeqNo(), loginBody || {}); }
    catch (error) {
      this.discardSocket('loginEncodingFailed');
      this.closeReason = 'protocol';
      this.setState('FAILED', error.message);
      throw Object.assign(error, { recoverable: false });
    }

    const body = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('login timeout'));
      }, timeout);
      const cleanup = () => {
        clearTimeout(timer);
        if (this.loginAbort === abort) this.loginAbort = null;
        socket.onopen = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.onmessage = null;
      };
      const abort = () => { cleanup(); reject(new Error('client stopped')); };
      this.loginAbort = abort;
      socket.onopen = () => {
        try {
          assertBeforeSend('LoginRequest', this.authorizeSend);
          this.emit('frame', { dir: 'out', name: 'LoginRequest', seq: this.sendSeqNo, bytes: frame });
          socket.send(frame);
        } catch (error) { cleanup(); reject(error); }
      };
      socket.onerror = () => {
        cleanup();
        reject(new Error('socket error during login'));
      };
      socket.onclose = (event) => {
        cleanup();
        reject(new Error(`socket closed during login: ${event.code} ${event.reason || ''}`));
      };
      socket.onmessage = (event) => {
        let decoded;
        try {
          decoded = this.codec.decode(event.data);
        } catch (error) {
          this.reportDecodeError(event.data, error, 'login');
          cleanup();
          error.recoverable = false;
          reject(error);
          return;
        }
        cleanup();
        if (decoded.name !== 'LoginResponse') {
          reject(Object.assign(new Error(`unexpected auth reply: ${decoded.name}`), { recoverable: false }));
          return;
        }
        resolve(decoded.body);
      };
    }).catch((error) => {
      const cause = this.stopping || epoch !== this.connectionEpoch ? 'stopped' : error.recoverable === false ? 'protocol' : 'network';
      error.recoverable = cause === 'network';
      // 旧登录的 Promise 可能在 stop 后、下一次 connect 已开始时才拒绝。
      if (epoch === this.connectionEpoch) {
        if (this.socket === socket) this.discardSocket('loginFailed');
        this.closeReason = cause;
        if (!this.stopping) this.setState('FAILED', error.message);
      }
      throw error;
    });

    if (this.stopping || this.socket !== socket) throw Object.assign(new Error('client stopped'), { recoverable: false });

    if (body.result !== 0) {
      this.discardSocket('loginRejected');
      this.closeReason = 'login-rejected';
      this.setState('REJECTED', `result=${body.result} ${body.errorMessage || ''}`);
      const error = new Error(`login rejected: result=${body.result} ${body.errorMessage || ''}`);
      error.loginResponse = body;
      error.recoverable = false;
      throw error;
    }

    this.sendSeqNo = body.initSeqNo ?? 0;
    this.recvSeqNo = null;
    this.nextAckSeqNo = null;

    socket.onmessage = (event) => { if (this.socket === socket) this.onMessage(event.data); };
    socket.onclose = (event) => { if (this.socket === socket) this.onClose(event); };
    socket.onerror = () => { if (this.socket === socket) this.failConnection('游戏连接网络异常', 'network'); };

    this.setState('READY', `player=${body.playerInfo?.nickname ?? ''} initSeqNo=${body.initSeqNo}`);
    if (this.stopping || this.socket !== socket) throw Object.assign(new Error('client stopped'), { recoverable: false });
    this.lastPingTimestamp = 0;
    try { this.sendPing(Date.now()); }
    catch (error) { this.failConnection('发送心跳失败：' + error.message, 'network'); throw error; }
    this.tickTimer = setInterval(() => { if (this.socket === socket) this.tick(); }, TICK_INTERVAL_MS);
    this.emit('login', body);
    return body;
  }

  bumpSeqNo() {
    this.sendSeqNo = nextSeqNo(this.sendSeqNo);
    return this.sendSeqNo;
  }

  send(name, body, { beforeSend, onSent, deadline } = {}) {
    assertSendTime(name, deadline);
    assertBeforeSend(name, beforeSend);
    assertWorldBossFleetWrite(this,name,body);
    if (this.heldByRead()) throw new Error('页面读取进行中，直接发送已拒绝，请通过请求队列重试');
    const context = readScope.getStore();
    if (context?.client === this && (!context.active || context.epoch !== this.connectionEpoch)) {
      throw Object.assign(new Error('读取任务已结束'), { notSent: true, request: name });
    }
    if (context?.client === this && context.allowedRequests && !context.allowedRequests.has(name)) {
      throw Object.assign(new Error('当前安全时隙不允许发送此请求'), { notSent:true, request:name });
    }
    if (!this.connected) throw Object.assign(new Error('not connected'), { notSent: true, request: name });
    const previousSeq = this.sendSeqNo;
    const seq = this.bumpSeqNo();
    let frame;
    try { frame = this.codec.encode(name, seq, body || {}); }
    catch (error) {
      this.sendSeqNo = previousSeq;
      throw Object.assign(error, { notSent: true, request: name });
    }
    this.emit('frame', { dir: 'out', name, seq, bytes: frame, body });
    try {
      assertBeforeSend(name, this.authorizeSend);
      assertWorldBossFleetWrite(this,name,body);
      assertBeforeSend(name, beforeSend);
      assertSendTime(name, deadline);
    }
    catch (error) { if (this.sendSeqNo === seq) this.sendSeqNo = previousSeq; throw error; }
    try { this.socket.send(frame); }
    finally { onSent?.(); }
    this.emit('request-sent', { name, body });
    return seq;
  }

  sendNoSeq(name, body) {
    if (!this.connected) return false;
    assertWorldBossFleetWrite(this,name,body);
    const frame = this.codec.encode(name, 0, body || {});
    this.emit('frame', { dir: 'out', name, seq: 0, bytes: frame, body });
    this.socket.send(frame);
    return true;
  }

  // 只在协议请求间隙执行真正只读的任务；超时获取不到时隙就拒绝，绝不强行插入。
  // 运行中的读任务必须结算后才释放门，不能用20秒定时器提前放行写请求。
  interleaveRead(work, options) {
    return this.protocolWindow(work, options);
  }

  interleaveGuildTech(work, options) {
    return this.protocolWindow(work, { ...options, allowedRequests:new Set([
      'GuildInfoRequest', 'GuildTechInfoRequest', 'SeasonTaskStageRequest', 'AllItemRequest', 'UpgradeGuildTechRequest',
    ]) });
  }

  protocolWindow(work, { acquireTimeout = READ_GATE_LIMIT_MS, whileCurrent = () => true, allowedRequests = null, replyGraceMs = 0 } = {}) {
    const parent = readScope.getStore();
    if (parent?.client === this && parent.active) {
      if (allowedRequests) return Promise.reject(new Error('联盟科技时隙不能在其他协议时隙中启动'));
      return Promise.resolve().then(() => whileCurrent() ? work() : undefined);
    }
    const epoch = this.connectionEpoch;
    const deadline = Date.now() + acquireTimeout;
    const run = async () => {
      if (!whileCurrent()) return;
      if (epoch !== this.connectionEpoch) throw new Error('旧连接读取已取消');
      let open;
      this.readGate = new Promise(resolve => { open = resolve; });
      const context = { client: this, active: true, epoch, allowedRequests, replyGraceMs };
      let started = false;
      try {
        while (epoch === this.connectionEpoch && this.connected && (this.pending.length || this.watchers.length)) {
          if (!whileCurrent()) return;
          if (Date.now() >= deadline) throw readAcquireTimeout();
          await sleep(5);
        }
        if (!whileCurrent()) return;
        if (epoch !== this.connectionEpoch || !this.connected) throw new Error('not connected');
        if (Date.now() >= deadline) throw readAcquireTimeout();
        started = true;
        return await readScope.run(context, work);
      } finally {
        // 防御遗漏await的读取：所有已发送请求先结算，再让普通写请求进入。
        context.active = false;
        await context.wireTail;
        while (started && epoch === this.connectionEpoch && this.connected && (this.pending.length || this.watchers.length)) await sleep(5);
        this.readGate = null;
        open();
      }
    };
    const waiting = this.readTail?.catch(() => {}) ?? Promise.resolve();
    const {scheduled, result} = waitForTurn(waiting, deadline, readAcquireTimeout, run);
    this.readTail = scheduled;
    const clear = () => { if (this.readTail === scheduled) this.readTail = null; };
    scheduled.then(clear, clear);
    return result;
  }

  heldByRead() {
    return this.readGate != null && readScope.getStore()?.client !== this;
  }

  queueProtocolSend(name, deadline, beforeSend, work) {
    try {
      assertSendTime(name, deadline);
      assertBeforeSend(name, beforeSend);
    } catch (error) { return Promise.reject(error); }
    const context = readScope.getStore();
    const epoch = this.connectionEpoch;
    const timeoutError = () => preSendTimeout(name);
    const inactive = () => Object.assign(new Error('读取任务已结束'), { notSent:true, request:name });
    if (context?.client === this && (!context.active || context.epoch !== epoch)) return Promise.reject(inactive());
    const send = this.acquireRequestSlot ? async () => {
      const release = await this.acquireRequestSlot(deadline, timeoutError);
      try {
        if (epoch !== this.connectionEpoch || (context?.client === this && !context.active)) throw inactive();
        assertSendTime(name, deadline);
        assertBeforeSend(name, beforeSend);
        if (!this.heldByRead()) return await work();
      } finally { release(); }
      // 等待配额期间有只读窗口插入。先交还配额，再等窗口结束，避免互相等待。
      return run();
    } : work;
    const run = () => {
      if (epoch !== this.connectionEpoch) throw Object.assign(new Error('连接已变化，未发送请求'), { notSent:true, request:name });
      assertSendTime(name, deadline);
      return this.heldByRead() ? waitForTurn(this.readGate, deadline, timeoutError, run).result : send();
    };
    if (context?.client === this) {
      const {scheduled, result} = waitForTurn(context.wireTail ?? Promise.resolve(), deadline, timeoutError, () => {
        if (!context.active || context.epoch !== this.connectionEpoch) throw inactive();
        return send();
      });
      context.wireTail = scheduled.catch(() => {});
      return result;
    }
    try { return run(); } catch (error) { return Promise.reject(error); }
  }

  request(name, body, responseName = `${name.slice(0, -7)}Response`, timeout = 15000, { beforeSend, onSent, deadline } = {}) {
    const sendDeadline = deadline === undefined ? Date.now() + Math.max(1, Number(timeout) || 1) : deadline;
    const timing = requestTimingScope.getStore();
    const queuedAt = timing?.record ? performance.now() : null;
    let sentAt = null;
    const sent = queuedAt === null ? onSent : () => { sentAt = performance.now(); onSent?.(); };
    const result = this.queueProtocolSend(name, sendDeadline, beforeSend, () =>
      this.requestNow(name, body, responseName, timeout, { beforeSend, onSent:sent, deadline, sendDeadline }));
    if (queuedAt === null) return result;
    const record = (outcome) => {
      const ended = performance.now();
      timing.record?.({ name, outcome, wireQueueMs:(sentAt ?? ended)-queuedAt, sentWaitMs:sentAt === null ? 0 : ended-sentAt });
    };
    return result.then(value => { record('reply'); return value; }, error => {
      record(sentAt === null ? 'not-sent' : error?.prompt ? 'reply' : 'no-reply');
      throw error;
    });
  }

  requestNow(name, body, responseName, timeout, { beforeSend, onSent, deadline, sendDeadline } = {}) {
    const context = readScope.getStore();
    return new Promise((resolve, reject) => {
      assertSendTime(name, sendDeadline);
      assertBeforeSend(name, beforeSend);
      // 有限延迟仍由原请求在独占窗口内接收，防止与后续同名回包混淆。显式执行期限不延长。
      const grace = context?.client === this && context.allowedRequests?.has(name) ? context.replyGraceMs : 0;
      const replyTimeout = deadline === undefined ? Number(timeout) + grace : Math.min(timeout, deadline - Date.now());
      const entry = { name, responseName, resolve, reject, timer: null, order: this.sendOrder, guildChat:guildChat(name,body) };
      entry.timer = setTimeout(() => {
        this.pending = this.pending.filter((item) => item !== entry);
        reject(Object.assign(new Error(`timeout waiting for ${[responseName].flat().join(' or ')} (sent ${name})`), {
          code:'REQUEST_RESPONSE_TIMEOUT', request:name, sent:true,
        }));
        // 读取超时后旧回包可能迟到；断开旧连接，避免被归到后续写操作。
        if (context?.client === this || deadline !== undefined) this.failConnection('请求复核超时（'+name+'），已关闭旧连接以隔离迟到回包');
      }, replyTimeout);
      this.pending.push(entry);
      this.sendOrder += 1;
      try {
        this.send(name, body, { beforeSend, onSent, deadline:sendDeadline });
      } catch (error) {
        clearTimeout(entry.timer);
        this.pending = this.pending.filter((item) => item !== entry);
        reject(error);
      }
    });
  }

  // 有一部分请求服务端没有配套的 *Response，成功时静默，失败时只推一条 PromptResponse。
  // 这类请求用 sendWatch：发送后守着 prompt 一小段时间，守到了就是被拒，没守到就当作成功。
  sendWatch(name, body, { window = 350, beforeSend, onSent, deadline } = {}) {
    // 必须留足 Prompt 观察窗口。提前结束观察无法区分静默成功与尚未返回的拒绝。
    const sendDeadline = deadline === undefined ? Date.now() + READ_GATE_LIMIT_MS : deadline - window;
    return this.queueProtocolSend(name, sendDeadline, beforeSend, () =>
      this.sendWatchNow(name, body, { window, beforeSend, onSent, sendDeadline }));
  }

  sendWatchNow(name, body, { window, beforeSend, onSent, sendDeadline }) {
    assertSendTime(name, sendDeadline);
    assertBeforeSend(name, beforeSend);
    const order = this.sendOrder;
    this.sendOrder += 1;
    const seq = this.send(name, body, { beforeSend, onSent, deadline:sendDeadline });
    return new Promise((resolve, reject) => {
      const watcher = { name, order, resolve, reject, timer: null, guildChat:guildChat(name,body) };
      watcher.timer = setTimeout(() => {
        this.watchers = this.watchers.filter((item) => item !== watcher);
        resolve({ sent: seq, name });
      }, window);
      this.watchers.push(watcher);
    });
  }

  // PromptResponse has no request ID. NO_GUILD can only belong to an
  // operation requiring membership. A late guild prompt need not match any
  // current send. Other prompts keep their ordinary send-order attribution.
  attributePrompt(body) {
    const promptName = this.promptNames[body?.prompt];
    const reason = (body?.args ?? []).join(' ') || `prompt=${body?.prompt}${promptName ? ' ' + promptName : ''}${promptName === 'NO_GUILD' ? '（未加入联盟）' : ''}`;
    const error = new Error(`server prompt: ${reason}`);
    error.prompt = body;
    const firstEligible = entries => promptName === 'NO_GUILD'
      ? entries.find(entry => entry.guildChat || MEMBER_REQUESTS.has(entry.name)) : entries[0];
    const pendingEntry = firstEligible(this.pending);
    const firstWatch = firstEligible(this.watchers);
    const watcher = firstWatch && (!pendingEntry || firstWatch.order < pendingEntry.order) ? firstWatch : null;
    if (watcher) {
      this.watchers = this.watchers.filter((item) => item !== watcher);
      clearTimeout(watcher.timer);
      error.request = watcher.name;
      watcher.reject(error);
      return;
    }
    if (pendingEntry) {
      this.pending.splice(this.pending.indexOf(pendingEntry), 1);
      clearTimeout(pendingEntry.timer);
      error.request = pendingEntry.name;
      pendingEntry.reject(error);
    }
  }

  sendPing(timestamp) {
    // 重试保留旧 nonce，迟到的有效应答仍能确认连接；连续失败最多保留三项。
    while (this.pingAttempts.has(timestamp)) timestamp++;
    this.lastPingTimestamp = timestamp;
    this.pingAttempts.set(timestamp, this.heartbeatNow());
    if (!this.sendNoSeq('PingRequest', { clientTimestamp: timestamp })) {
      this.pingAttempts.delete(timestamp);
      this.lastPingTimestamp = 0;
    }
  }

  tryHandlePong(body) {
    if (!this.lastPingTimestamp) return false;
    // The server echoes our timestamp back as an int64, which decodes to the
    // long-form { low, high } object when no Long library is installed.
    const echoed = toNumber(body?.clientTimestamp);
    const sentAt = this.pingAttempts.get(echoed);
    if (sentAt === undefined) return false;
    const now = Date.now();
    this.lastPingTimestamp = 0;
    const sample = 0.4 * (this.heartbeatNow() - sentAt) + 0.6 * this.latencyMs;
    this.pingAttempts.clear();
    this.latencyMs = Math.round(Math.max(sample, 0));
    this.serverClockOffsetMs = Math.round(toNumber(body.serverTimestamp) - now + sample / 2);
    this.emit('pong', { latencyMs: this.latencyMs, offsetMs: this.serverClockOffsetMs });
    return true;
  }

  reportDecodeError(data, error, phase) {
    try {
      this.emit('decode-error', {
        phase, error: error.message, header: inspectGameFrame(data), frameBytes: data?.byteLength ?? 0,
        sendSeqNo: this.sendSeqNo, recvSeqNo: this.recvSeqNo,
        pending: this.pending.slice(0, 32).map(({ name, responseName }) => ({ name, responseName })),
        watchers: this.watchers.slice(0, 32).map(({ name }) => name),
      });
    } catch { /* 诊断故障不影响原来的连接处理。 */ }
  }

  onMessage(data) {
    let decoded;
    try {
      decoded = this.codec.decode(data);
    } catch (error) {
      this.reportDecodeError(data, error, 'message');
      this.failConnection(`服务器消息解码失败：${error.message}`, 'protocol');
      return;
    }
    this.lastResponseAt = Date.now();
    const { seq, name, body } = decoded;
    if (name === 'PingResponse') { this.tryHandlePong(body); return; }

    // The server can report a terminal failure precisely because a sequence is
    // missing. Handle it before rejecting out-of-order business responses.
    if (name === 'ResendFailed' || name === 'SCChannelExpired') {
      this.emit('fatal', { reason: name, seqNo: body.seqNo, detail: body.reason });
      this.failConnection(name === 'ResendFailed' ? '服务器无法重传缺失消息，请重新连接' : '游戏会话已失效，请重新连接', name === 'ResendFailed' ? 'sequence-gap' : 'kicked');
      return;
    }
    if (!this.handleSeqNo(seq, name)) return;
    if (decoded.skipped) {
      if (!this.warnedAboutSkippedPush) {
        this.warnedAboutSkippedPush = true;
        this.emit('warn', `当前协议缺少 ${name}，已跳过该推送内容并继续等待业务响应`);
      }
      return;
    }
    this.emit('message', { seq, name, body });
    // 业务拦截：服务端拒绝一个请求时不回 *Response，而是推一条 PromptResponse。
    // 不处理的话每次被拒都要干等满超时。
    if (name === 'PromptResponse') {
      this.emit('prompt', body);
      this.attributePrompt(body);
      return;
    }
    const index = this.pending.findIndex((item) => Array.isArray(item.responseName)
      ? item.responseName.includes(name) : item.responseName === name);
    if (index >= 0) {
      const [entry] = this.pending.splice(index, 1);
      clearTimeout(entry.timer);
      entry.resolve(body);
    }
  }

  handleSeqNo(seq, name) {
    if (seq > 0 && seq <= MAX_SEQ) {
      if (this.recvSeqNo === null) {
        this.recvSeqNo = seq;
      } else if (seq !== nextSeqNo(this.recvSeqNo)) {
        if (isSeqNoInRange(seq, this.recvSeqNo)) {
          this.ack(this.recvSeqNo);
          this.emit('drop', { reason: 'duplicate', name, seq, recvSeqNo: this.recvSeqNo });
        } else {
          if (!this.gapTimer) {
            this.emit('drop', { reason: 'gap', name, seq, recvSeqNo: this.recvSeqNo });
            this.sendNack(this.recvSeqNo);
            let retries = 0;
            this.gapTimer = setInterval(() => {
              if (++retries < 3) this.sendNack(this.recvSeqNo);
              else this.failConnection(`缺少服务器消息序号 ${nextSeqNo(this.recvSeqNo)}，重传未恢复，请重新连接`, 'sequence-gap');
            }, 1000);
          }
        }
        return false;
      } else {
        clearInterval(this.gapTimer);
        this.gapTimer = null;
        this.recvSeqNo = seq;
        this.ack(seq);
      }
    }
    return true;
  }

  ack(seq) {
    if (this.nextAckSeqNo === null) {
      this.nextAckSeqNo = seq;
    } else if (!isSeqNoInRange(seq, this.nextAckSeqNo)) {
      this.nextAckSeqNo = seq;
    }
    if (this.ackTimer === null) {
      this.ackTimer = setTimeout(() => {
        this.ackTimer = null;
        if (this.nextAckSeqNo !== null) {
          this.sendNoSeq('Ack', { seqNo: this.nextAckSeqNo });
          this.nextAckSeqNo = null;
        }
      }, ACK_DELAY_MS);
    }
  }

  sendNack(seqNo) {
    this.sendNoSeq('Nack', { seqNo });
  }

  tick() {
    if (!this.stopping && this.connected) {
      try {
        if (this.lastPingTimestamp > 0) {
          if (this.heartbeatNow() - this.pingAttempts.get(this.lastPingTimestamp) >= PING_TIMEOUT_MS) {
            if (this.pingAttempts.size >= MAX_MISSED_PINGS) this.failConnection('连续心跳无应答，连接已断开', 'heartbeat-timeout');
            else {
              this.emit('warn', '心跳应答延迟，正在重新探测（' + this.pingAttempts.size + '/' + MAX_MISSED_PINGS + '）');
              this.sendPing(Date.now());
            }
          }
        } else {
          this.sendPing(Date.now());
        }
      } catch (error) { this.failConnection('发送心跳失败：' + error.message, 'network'); }
    }
    this.emit('tick', this.snapshot());
  }

  snapshot() {
    return {
      state: this.state,
      url: this.url,
      connected: this.connected,
      latencyMs: this.latencyMs,
      offsetMs: this.serverClockOffsetMs,
      sendSeqNo: this.sendSeqNo,
      recvSeqNo: this.recvSeqNo,
      lastResponseAt: this.lastResponseAt,
    };
  }

  discardSocket(reason) {
    if (!this.socket) return;
    const socket = this.socket;
    this.socket = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    socket.onopen = null;
    try {
      socket.close(4001, reason);
    } catch {
      /* already closing */
    }
  }

  onClose(event) {
    this.closeReason ??= 'network';
    this.releaseRequests(`游戏连接已断开（${event?.code ?? ''}）`);
    this.socket = null;
    this.emit('close', { code: event?.code, reason: event?.reason, cause: this.closeReason });
    if (!this.stopping) this.setState('CLOSED', `code=${event?.code ?? ''}`);
  }

  releaseRequests(reason) {
    clearInterval(this.gapTimer);
    this.gapTimer = null;
    if (this.tickTimer !== null) clearInterval(this.tickTimer);
    if (this.ackTimer !== null) clearTimeout(this.ackTimer);
    this.tickTimer = null;
    this.ackTimer = null;
    this.lastPingTimestamp = 0;
    this.pingAttempts.clear();
    this.nextAckSeqNo = null;
    for (const entry of this.pending.splice(0)) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    for (const watcher of this.watchers.splice(0)) {
      clearTimeout(watcher.timer);
      watcher.reject(new Error(reason));
    }
  }

  failConnection(reason, cause = 'network') {
    if (this.stopping || (!this.socket && this.closeReason)) return;
    this.closeReason = cause;
    this.emit('warn', reason);
    this.releaseRequests(reason);
    this.discardSocket('connectionLost');
    this.emit('close', { reason, cause });
    this.setState('CLOSED', reason);
  }

  stop() {
    this.stopping = true;
    this.closeReason = 'stopped';
    this.loginAbort?.();
    this.releaseRequests('client stopped');
    this.discardSocket('stop');
    this.setState('STOPPED');
  }
}
