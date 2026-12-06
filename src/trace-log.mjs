import fs from 'node:fs';
import path from 'node:path';

const fullTrace = new Set([
  'MyFleetsResponse', 'SCFleet', 'SCMyFleetUpdate', 'TreasureLootListResponse', 'TreasureLootStatsResponse',
  'CampaignReportsResponse', 'SCNewCampaignReport', 'PirateKillRecordResponse', 'SCPirateKillRecordUpdate',
  'SCPirateCampaignBegin', 'SCPirateCampaignEnd',
]);
const chatTrace = new Set([
  'ChatRecordResponse', 'SCChatReceive', 'SCBatchChatReceive', 'OtherPlayerInfoResponse', 'BlackListResponse',
  'PrivateChatListResponse', 'PrivateChatRecordResponse', 'SCPrivateChatMessage',
  'SendChatRequest', 'PrivateChatSendRequest',
]);
const secretField = /(?:password|passwd|pwd|token|secret|sign|signature|sessionkey|sessionid|apikey|authorization|cookie|openid|unionid|phone|mobile|credentials|login|loginframehex|anonymouscode|cloudcode|logincode|authorizationcode|qrimage)$/i;

export function redactText(value) {
  const text = String(value ?? '');
  // 现有脱敏规则都需要键值分隔符、URL 的冒号或 Bearer 前缀。
  if (!text.includes(':') && !text.includes('=') && !/\bBearer\s/i.test(text)) return text;
  return text
    .replace(/(^|\n)([\t ]*(?:set-cookie|cookie)\s*:\s*)[^\r\n]+/gi, '$1$2[已脱敏]')
    .replace(/\b(Bearer\s+)[^\s"'<>]+/gi, '$1[已脱敏]')
    .replace(/(["']?)\b((?:[\w-]*token|password|passwd|pwd|secret|sign|signature|(?:host[_-]?)?session[_-]?(?:key|id)|api[_-]?key|authorization|(?:set-)?cookie|open[_-]?id|union[_-]?id|phone|mobile|login[_-]?frame[_-]?hex|(?:cloud[_-]?)?anonymous[_-]?code|(?:cloud|login|authorization)[_-]?code|qr[_-]?image))\1(\s*[:=]\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|data:image\/[^\s"'&;]+;base64,[a-z\d+/=]+|[^\s&,;]+)/gi,
      (_match, keyQuote, field, separator, previous) => {
        const quote = previous[0] === '"' || previous[0] === "'" ? previous[0] : '';
        return keyQuote + field + keyQuote + separator + quote + '[已脱敏]' + quote;
      })
    .replace(/((?:https?|wss?):\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[已脱敏]@');
}

function traceJson(value) {
  const ancestors = [];
  return JSON.stringify(value, function (key, item) {
    if (secretField.test(key.replace(/[_-]/g, ''))) return '[已脱敏]';
    if (typeof item === 'string') return redactText(item);
    if (typeof item === 'bigint') return item.toString();
    if (item instanceof Error) return { name: redactText(item.name), message: redactText(item.message), stack: redactText(item.stack) };
    if (item && typeof item === 'object') {
      while (ancestors.length && ancestors.at(-1) !== this) ancestors.pop();
      if (ancestors.includes(item)) return '[循环引用]';
      ancestors.push(item);
    }
    return item;
  });
}

export function redactLog(value) {
  try {
    const text = traceJson(value);
    return text === undefined ? undefined : JSON.parse(text);
  } catch { return '[日志细节无法序列化]'; }
}

function tracePreview(value) {
  const limit = 400, chunks = [], ancestors = new WeakSet();
  let written = 0, truncated = false;
  const append = text => {
    const left = limit - written;
    chunks.push(text.slice(0, left));
    written += Math.min(left, text.length);
    if (text.length > left) truncated = true;
  };
  const omitted = item => item === undefined || typeof item === 'function' || typeof item === 'symbol';
  function visit(item) {
    if (omitted(item)) return append('null');
    if (typeof item === 'string') {
      // 不对半截原文脱敏，超长文本整段省略，避免截断凭据名称或值。
      if (item.length > limit) { truncated = true; return append('"[长文本已省略]"'); }
      return append(JSON.stringify(redactText(item)));
    }
    if (typeof item === 'bigint') return append(JSON.stringify(item.toString()));
    if (item === null || typeof item !== 'object') return append(JSON.stringify(item));
    if (item instanceof Date) return append(JSON.stringify(item.toJSON()));
    if (item instanceof Error) return visit({ name:item.name, message:item.message, stack:item.stack });
    if (ArrayBuffer.isView(item) && item.byteLength > limit) {
      truncated = true;
      return append('"[长字节串已省略]"');
    }
    if (Buffer.isBuffer(item)) return visit(item.toJSON());
    if (ancestors.has(item)) return append('"[循环引用]"');
    ancestors.add(item);
    if (Array.isArray(item)) {
      append('[');
      for (let i = 0; i < item.length && written < limit; i++) {
        if (i) append(',');
        if (written < limit) visit(item[i]);
      }
      append(']');
    } else {
      append('{');
      let first = true;
      // protobuf 的 toJSON 会先转换完整回包。短日志只读实际要展示的自有字段。
      for (const key of Object.keys(item)) {
        if (written >= limit) { truncated = true; break; }
        if (key.length > limit) { truncated = true; continue; }
        const child = secretField.test(key.replace(/[_-]/g, '')) ? '[已脱敏]' : item[key];
        if (omitted(child)) continue;
        if (!first) append(',');
        first = false;
        append(JSON.stringify(key));
        append(':');
        if (written < limit) visit(child);
      }
      append('}');
    }
    ancestors.delete(item);
  }
  if (!omitted(value)) visit(value);
  return chunks.join('') + (truncated ? ' [正文已截断]' : '');
}

export function formatTraceMessage(name, body) {
  if (name === 'LoginRequest' || name === 'LoginResponse') return '[登录正文已省略]';
  if (chatTrace.has(name)) return '[聊天或玩家资料正文已省略]';
  try {
    return fullTrace.has(name) ? traceJson(body) ?? '' : tracePreview(body);
  } catch {
    return '[正文无法序列化]';
  }
}

const longLine = Buffer.from(' [日志过长，已截断]\n');
const batchBytes = 64 * 1024;
const flushDelayMs = 250;

// Two files alternate so a long-running console never has to rename an open
// stream on Windows. Each file is capped independently.
export function createTraceLog(file, { maxBytes = 5 * 1024 * 1024 } = {}) {
  const limit = Number.isSafeInteger(maxBytes) && maxBytes > 0 ? maxBytes : 5 * 1024 * 1024;
  const files = [file, file + '.1'];
  let index = 0, fd = null, bytes = 0, initialized = false, closed = false;
  let queued = [], queuedBytes = 0, timer = null;

  function trim(target) {
    try { if (fs.statSync(target).size > limit) fs.truncateSync(target, 0); } catch { /* 文件不存在 */ }
  }
  function open(nextIndex, truncate = false) {
    const target = files[nextIndex];
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const next=fs.openSync(target,'a');
    let size;
    try {
      if(truncate)fs.truncateSync(target,0);
      size=fs.fstatSync(next).size;
    } catch(error) {
      fs.closeSync(next);
      throw error;
    }
    closeFile();
    fd=next;
    index=nextIndex;
    bytes=size;
  }
  function initialize() {
    if (initialized) return;
    initialized = true;
    const modified = files.map(target => {
      try {
        const stat = fs.statSync(target);
        return stat.size > 0 && stat.size <= limit ? stat.mtimeMs : -1;
      } catch { return -1; }
    });
    if (modified[1] > modified[0]) index = 1;
    for (const target of files) trim(target);
  }

  function closeFile() {
    if (fd === null) return;
    try { fs.closeSync(fd); } catch { /* 忽略关闭错误 */ }
    fd = null;
  }

  function flush() {
    if (timer !== null) { clearTimeout(timer); timer = null; }
    if (!queuedBytes) return true;
    const buffer = queued.length === 1 ? queued[0] : Buffer.concat(queued, queuedBytes);
    let offset = 0;
    try {
      if (fd === null) open(index);
      while (offset < buffer.length) {
        const count = fs.writeSync(fd, buffer, offset, buffer.length - offset);
        if (!count) throw Error('协议日志写入未完成');
        offset += count;
        bytes += count;
      }
    } catch {
      // 保留尚未写入的尾部，后续追加前先从该位置继续。
      queued = [buffer.subarray(offset)];
      queuedBytes = buffer.length - offset;
      closeFile();
      return false;
    }
    queued = [];
    queuedBytes = 0;
    return true;
  }

  return {
    write(text) {
      if (closed) return;
      initialize();
      let data = Buffer.from(String(text));
      if (data.length > limit) {
        if (longLine.length > limit) return;
        let end = limit - longLine.length;
        while (end > 0 && (data[end] & 0xc0) === 0x80) end--;
        data = Buffer.concat([data.subarray(0, end), longLine]);
      }
      const size = data.length;
      if (!size) return;
      try {
        if (fd === null) {
          if (queuedBytes && !flush()) return;
          if (fd === null) open(index);
        }
        if (bytes + queuedBytes > 0 && bytes + queuedBytes + size > limit) {
          if (!flush()) return;
          open(1 - index, true);
        }
      } catch { return; }
      if (queuedBytes && queuedBytes + size > batchBytes && !flush()) return;
      queued.push(data);
      queuedBytes += size;
      if (queuedBytes >= batchBytes) flush();
      else if (timer === null) {
        timer = setTimeout(flush, flushDelayMs);
        timer.unref?.();
      }
    },
    flush,
    close() {
      if (!closed) {
        flush();
        closed = true;
        closeFile();
        queued = [];
        queuedBytes = 0;
      }
      return Promise.resolve();
    },
    get files() { return [...files]; },
    get current() { return files[index]; },
  };
}
