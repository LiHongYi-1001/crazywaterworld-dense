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
  return String(value ?? '')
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

export function formatTraceMessage(name, body) {
  if (name === 'LoginRequest' || name === 'LoginResponse') return '[登录正文已省略]';
  if (chatTrace.has(name)) return '[聊天或玩家资料正文已省略]';
  try {
    const text = traceJson(body) ?? '';
    return fullTrace.has(name) || text.length <= 400 ? text : text.slice(0, 400) + ' [正文已截断]';
  } catch {
    return '[正文无法序列化]';
  }
}

const longLine = Buffer.from(' [日志过长，已截断]\n');

// Two files alternate so a long-running console never has to rename an open
// stream on Windows. Each file is capped independently.
export function createTraceLog(file, { maxBytes = 5 * 1024 * 1024 } = {}) {
  const limit = Number.isSafeInteger(maxBytes) && maxBytes > 0 ? maxBytes : 5 * 1024 * 1024;
  const files = [file, file + '.1'];
  let index = 0, fd = null, bytes = 0, initialized = false, closed = false;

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
    if(fd!==null){try{fs.closeSync(fd);}catch{/* 旧句柄已关闭 */}}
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
      try {
        if(fd===null)open(index);
        if(bytes>0 && bytes+size>limit)open(1-index,true);
      } catch { return; }
      try { fs.writeSync(fd, data); bytes += size; }
      catch {
        try { fs.closeSync(fd); } catch { /* 下次写入重新打开 */ }
        fd = null;
      }
    },
    close() {
      closed = true;
      if (fd !== null) { try { fs.closeSync(fd); } catch { /* 忽略关闭错误 */ } }
      fd = null;
      return Promise.resolve();
    },
    get files() { return [...files]; },
    get current() { return files[index]; },
  };
}
