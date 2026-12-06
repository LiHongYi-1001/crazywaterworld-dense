import fs from 'node:fs';
import { normalize } from './worlds.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { restorePirateFlight, reconcilePirateFlights } from './pirates.mjs';
import { savePirateOutcome } from './pirate-advance.mjs';
import { recordsInWorld } from './fleet-settlement.mjs';
import { pirateFirstWaitMs } from './automation-settings.mjs';

const SECOND = 1000;
// 历史回包关联窗口独立于舰队占用的等待时限。
const WINDOW = 15 * 60 * SECOND;
const maxTraceRead = 8 * 1024 * 1024;

// 历史协议日志的正文最多400字符。只采用截断前已完整记录的 JSON 字段。
function readPrefix(text) {
  try {
    return JSON.parse(text);
  } catch {
    /* 尝试读取最后一个完整字段之前的内容。 */
  }
  const stack = [];
  let quoted = false,
    escaped = false,
    complete = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') stack.push('}');
    else if (char === '[') stack.push(']');
    else if (char === '}' || char === ']') {
      if (stack.pop() !== char) return null;
    } else if (char === ',') complete = text.slice(0, i) + [...stack].reverse().join('');
  }
  try {
    return JSON.parse(complete);
  } catch {
    return null;
  }
}

// 一次读取两份轮转日志的最近窗口，保留长行及同一毫秒内的原始顺序。
function traceWindow(tracePath, from, until, accountId) {
  const files = [tracePath, tracePath + '.1'].flatMap(file => {
    try { return [{ file, modified: fs.statSync(file).mtimeMs }]; }
    catch { return []; }
  }).sort((a, b) => a.modified - b.modified);
  const prefix = ' [' + accountId.slice(0, 8) + '] ';
  const selected = [];
  for (const { file } of files) {
    let fd;
    try {
      fd = fs.openSync(file, 'r');
      const size = fs.fstatSync(fd).size;
      const buffer = Buffer.alloc(Math.min(size, maxTraceRead));
      const start = size - buffer.length;
      const read = fs.readSync(fd, buffer, 0, buffer.length, start);
      const lines = buffer.toString('utf8', 0, read).split('\n');
      if (start) lines.shift();
      for (const line of lines) {
        if (!line.startsWith(prefix, 24)) continue;
        const at = Date.parse(line.slice(0, 24));
        if (at >= from && at <= until) selected.push({ at, line });
      }
    } catch { /* 轮转或读取失败时，继续使用另一份日志。 */ }
    finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* 已完成读取 */ } } }
  }
  return selected.sort((a, b) => a.at - b.at);
}

export function replayPirateReceipt(lines, { accountId, player, record, sentAt, offset = 0 }) {
  const d = record.details;
  const owner = exactAutomationId(player.playerId);
  if (!owner || String(normalize(player.worldId)) !== d.world || !Number.isFinite(sentAt)) return null;
  const prefix = ' [' + accountId.slice(0, 8) + '] ';
  const events = [];
  for (const line of lines) {
    if (!line.startsWith(prefix, 24)) continue;
    const entry = line.slice(24 + prefix.length);
    const match = /^(-> )?\[(\w+)\] seq=\d+ (.*)$/.exec(entry);
    if (!match) continue;
    const at = Date.parse(line.slice(0, 24)) + offset;
    events.push({ at, name: match[2], out: !!match[1], text: match[3] });
  }
  const sends = events.filter(
    (e) => e.out && e.name === 'ChallengePirateRequest' && Math.abs(e.at - sentAt) <= 2 * SECOND
  );
  if (sends.length !== 1) return null;
  let grid = null,
    begin = null,
    fought = false,
    end = null,
    returned = false,
    personalWin = false;
  const reports = new Map();
  for (const e of events) {
    if (e.at < sends[0].at) continue;
    if (e.out) {
      if (e !== sends[0] && e.name === 'ChallengePirateRequest' && !returned) return null;
      continue;
    }
    if (
      ![
        'SCMyFleetUpdate',
        'SCPirateCampaignBegin',
        'SCPirateCampaignEnd',
        'CampaignReportsResponse',
        'PirateKillRecordResponse',
        'SCPirateKillRecordUpdate'
      ].includes(e.name)
    )
      continue;
    if (/ \[(?:日志过长，已截断|正文已截断)\]$/.test(e.text)) continue;
    const body = readPrefix(e.text);
    if (!body) continue;
    if (e.name === 'SCMyFleetUpdate') {
      const fleet = body.fleets?.find(
        (f) => f.buildingId === d.buildingId && exactAutomationId(f.owner?.playerId) === owner
      );
      if (!fleet) continue;
      if (
        grid === null &&
        fleet.state === 2 &&
        fleet.targetGridIdx > 0 &&
        Math.abs(fleet.moveStartTs * SECOND - sentAt) <= 2 * SECOND
      ) {
        if (d.grid != null && d.grid !== fleet.targetGridIdx) return null;
        grid = fleet.targetGridIdx;
      }
      if (grid !== null && fleet.state === 3 && fleet.curGridIdx === grid && !end) fought = true;
      if (end && fleet.state === 2 && fleet.startGridIdx === grid && fleet.targetGridIdx !== grid)
        returned = true;
    } else if (e.name === 'SCPirateCampaignBegin' && grid !== null && body.uid === d.uid && !end) {
      if (begin !== null) return null;
      begin = Math.floor(e.at / SECOND);
    } else if (
      e.name === 'SCPirateCampaignEnd' &&
      body.uid === d.uid &&
      begin !== null &&
      fought &&
      !end &&
      typeof body.isWin === 'boolean'
    ) {
      end = { win: body.isWin };
    } else if (end?.win && ['PirateKillRecordResponse', 'SCPirateKillRecordUpdate'].includes(e.name)) {
      const records = body.records ?? [body.record];
      if (records.some((r) => r?.type === d.type && r.maxKilledLevel >= d.level)) personalWin = true;
    } else if (e.name === 'CampaignReportsResponse' && end) {
      for (const report of body.reports ?? []) {
        const id = exactAutomationId(report.uid),
          time = normalize(report.createTime);
        if (
          id &&
          report.type === 1 &&
          report.pirate?.type === d.type &&
          report.pirate.level === d.level &&
          report.scenarioId === (player.scenarioId || 1) &&
          Math.abs(time - begin) <= 1 &&
          typeof report.win === 'boolean'
        )
          reports.set(id, report);
      }
    }
  }
  if (
    !returned ||
    reports.size !== 1 ||
    !end ||
    [...reports.values()][0].win !== end.win ||
    (end.win && !personalWin)
  )
    return null;
  return { outcome: end.win ? 'won' : 'lost', grid, reportId: [...reports.keys()][0], battleAt: begin };
}

export function recoverPirateHunts(client, player, ledger, accountId, tracePath) {
  if (!player) return [];
  const world = String(normalize(player.worldId)),
    offset = client.serverClockOffsetMs || 0,
    results = [];
  const pending = [];
  const candidates = ledger.keyRecords({kinds:['pirateFirst'],prefixes:['pirate-first:' + world + ':']});
  for (const [key, record] of Object.entries(recordsInWorld(candidates, world))) {
    const d = record.details;
    if (
      record.expired ||
      d?.kind !== 'pirateFirst' ||
      d.world !== world ||
      ['won', 'lost'].includes(d.outcome)
    )
      continue;
    const sentAt = d.sentAt ?? ledger.reservationTime(key);
    if (!Number.isFinite(sentAt)) continue;
    pending.push({ key, record, sentAt, from: sentAt - offset, window: Math.max(WINDOW, pirateFirstWaitMs(d.resultWaitMinutes)) });
  }
  const traceLines = tracePath && pending.length ? traceWindow(tracePath,
    Math.min(...pending.map(entry => entry.from)) - 2 * SECOND,
    Math.max(...pending.map(entry => entry.from + entry.window)), accountId) : [];
  for (const { key, record, sentAt, from, window } of pending) {
    const d = record.details;
    if (traceLines.length) {
      const lines = traceLines.filter(entry => entry.at >= from - 2 * SECOND && entry.at <= from + window).map(entry => entry.line);
      const proof = replayPirateReceipt(lines, {
        accountId,
        player,
        record,
        sentAt,
        offset
      });
      if (proof) {
        ledger.resolveKey(key, true, { ...d, ...proof });
        results.push({ key, ...proof });
        continue;
      }
    }
    // 重连时仍在途的新版派遣继续监听本人舰队和个人记录，不发起新挑战。
    const age = Date.now() + offset - sentAt;
    if (d.active !== false && age >= 0 && age <= window && Number.isSafeInteger(d.grid) && d.grid >= 0)
      restorePirateFlight(client, d, (event) => savePirateOutcome(ledger, key, event, record.id),record.id);
  }
  reconcilePirateFlights(client,ledger.keyRecord,world);
  return results;
}
