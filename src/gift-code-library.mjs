import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { DATA_DIR } from './accounts.mjs';
import { beijingDay } from './automation-settings.mjs';
import { giftCodeCatalog } from './gift-code-catalog.mjs';
import { parseCodes } from './gift-codes.mjs';
import { writeLedgerJson as atomicJson, readLedgerJson as readJson, scopedBusinessFile,
  withLedgerLock as withFileLock } from './business-ledger-store.mjs';

const XIAOMI_GAME = '62416703';
const XIAOMI_PUBLISHER = '1672495402';
const SOURCE = 'https://game.xiaomi.com/gamePost/' + XIAOMI_GAME;
const LEGACY_SOURCE = 'https://m.ali213.net/news/gl2602/1747967.html';
const WIKI = 'https://fkssj.game-wiki.cn/api/public/codes';
const publicSources = [
  { name:'小米游戏中心', url:SOURCE, parse:parseXiaomiGiftCodes, key:'xiaomi' },
  { name:'疯狂水世界 Wiki', url:WIKI, parse:parseGiftCodeWiki, key:'wiki' },
];
const channelState = (saved, source) => saved[source.key] ?? {};
function updateChannel(saved, source, update) {
  return { ...saved, [source.key]:{ ...channelState(saved, source), ...update } };
}
function historyEntries(state, key, time) {
  if (key === 'wiki') {
    const day = beijingDay(Date.parse(state.updatedAt) || time);
    return (state.rows ?? []).map(({ code, expiresAt }) => ({
      code, collectedAt:day, expiresAt:expiresAt === null ? null : beijingDay(expiresAt),
      syncedAt:state.lastSyncedAt ?? day,
    }));
  }
  return (state.rows ?? []).map(([code, collectedAt, expiresAt]) => ({
    code, collectedAt, expiresAt:expiresAt ?? null, syncedAt:state.lastSyncedAt ?? collectedAt,
  }));
}

function publicCodeSnapshot(saved, time) {
  const entries = new Map();
  const lists = [
    historyEntries(saved.xiaomi ?? {rows:[]}, 'xiaomi', time),
    historyEntries(saved, null, time),
    historyEntries({ ...giftCodeCatalog, lastSyncedAt:giftCodeCatalog.updatedAt }, null, time),
    historyEntries(saved.wiki ?? {}, 'wiki', time),
  ];
  for (const list of lists) for (const entry of list) {
    const known = entries.get(entry.code);
    if (!known) entries.set(entry.code, entry);
    else {
      known.expiresAt ??= entry.expiresAt;
      if (entry.syncedAt > known.syncedAt) known.syncedAt = entry.syncedAt;
    }
  }
  return entries;
}

function rememberCodes(history, entries, trackNew = false) {
  const added = [];
  for (const entry of entries.values()) {
    const previous = history.get(entry.code);
    const expiresAt = entry.expiresAt ?? previous?.expiresAt ?? null;
    if (previous && ((previous.expiresAt ?? null) === expiresAt || previous.syncedAt > entry.syncedAt)) continue;
    if (!previous) added.push(entry.code);
    history.set(entry.code, {
      ...entry, collectedAt:previous?.collectedAt ?? entry.collectedAt, expiresAt,
      firstSeenAt:previous ? previous.firstSeenAt ?? null : trackNew ? entry.syncedAt : null,
    });
  }
  return added;
}

function readCodeHistory(saved, entries) {
  const history = new Map((saved.codeHistory ?? []).map(row => [row.code, row]));
  // 旧码库的已知条目作为基线，首次收录时间未知的条目不计为新增。
  rememberCodes(history, entries);
  return history;
}

function libraryHistoryView(saved, rows, time) {
  const history = readCodeHistory(saved, publicCodeSnapshot(saved, time)), today = beijingDay(time);
  const beforeStart = new Set((saved.wiki?.rows ?? []).filter(row => row.startsAt > time).map(row => row.code));
  const entries = rows.map(([code, , expiresAt, manual, syncedAt]) => {
    const known = history.get(code);
    let firstSeenAt = known ? known.firstSeenAt : manual ? syncedAt : null;
    if (manual && firstSeenAt && syncedAt < firstSeenAt) firstSeenAt = syncedAt;
    return { code, expiresAt, manual, syncedAt:manual ? syncedAt : known?.syncedAt ?? syncedAt, firstSeenAt };
  });
  const visible = new Set(entries.map(row => row.code));
  for (const entry of history.values()) {
    if (!visible.has(entry.code)) entries.push({ ...entry, manual:false, state:beforeStart.has(entry.code) ? '待生效' : '历史' });
  }
  let newCount = 0;
  for (const row of entries) {
    const first = Date.parse(row.firstSeenAt);
    row.isNew = Number.isFinite(first) && beijingDay(first) === today;
    if (row.isNew) newCount++;
  }
  entries.sort((a,b) => (b.firstSeenAt ?? '').localeCompare(a.firstSeenAt ?? ''));
  return { historyRows:entries, newCount, syncHistory:[...(saved.syncHistory ?? [])].reverse() };
}

const HOUR = 3600_000;
const MAX_SOURCE_BYTES = 1024 * 1024;
const hourlyTime = time => Math.floor(time / HOUR) * HOUR;

export function parseXiaomiGiftCodes(html) {
  const match = /<script\b[^>]*>\s*window\.__INITIAL_STATE__\s*=\s*([\s\S]*?)\s*<\/script>/i.exec(html);
  let page;
  try { page = JSON.parse(match?.[1].trim().replace(/;$/, '')); }
  catch { throw Error('礼包码来源缺少小米社区公告数据'); }
  const featured = page?.game?.official?.viewpoints?.infos;
  if (String(page?.gameId) !== XIAOMI_GAME || !Array.isArray(featured)) throw Error('礼包码来源的游戏或公告列表未确认');
  const posts = new Map();
  for (const post of [...featured, ...(Array.isArray(page.communityGroup) ? page.communityGroup : [])]) {
    if (String(post?.userInfo?.uuid ?? post?.userInfo?.userId) !== XIAOMI_PUBLISHER || !post.viewpointId) continue;
    const previous = posts.get(post.viewpointId);
    if (!previous || post.updateTime > previous.updateTime) posts.set(post.viewpointId, post);
  }
  const rows = new Map();
  let updatedAt = 0;
  for (const post of [...posts.values()].sort((a,b) => a.createTime - b.createTime)) {
    if (!Number.isSafeInteger(post.createTime) || post.createTime <= 0) continue;
    const blocks = post.mixedContent?.horizontal ?? [];
    const paragraphs = blocks.flatMap(block => (block.verticalInRow ?? []).filter(cell => cell.contentType === 1).map(cell => cell.content));
    const lines = [post.content, ...paragraphs].filter(value => typeof value === 'string').join('\n')
      .replace(/[※＊*（( \t]*有效期(?=至|截止)/g, '\n有效期').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const collected = beijingDay(post.createTime);
    for (let i = 0; i < lines.length; i++) {
      const labeled = /^(?:【(?:礼包码|兑换码|福利码)】\s*[：:]?|(?:礼包码|兑换码|福利码)\s*[：:])\s*(.*)$/u.exec(lines[i]);
      const code = labeled ? labeled[1] || lines[i + 1] : lines[i];
      const following = lines[i + (labeled && !labeled[1] ? 2 : 1)] ?? '';
      const expiry = /^有效期(?:至|截止[至到]?)\s*[：:]?\s*(\d{4})[年\/-](\d{1,2})[月\/-](\d{1,2})(?!\d)/u.exec(following);
      if (!code || !/^[\p{L}\p{N}_-]{1,128}$/u.test(code)) continue;
      if (!labeled && !(expiry && /^[a-zA-Z0-9_-]{4,128}$/.test(code) && /礼包码|输入兑换/.test(following+' '+(lines[i+2]??'')))) continue;
      if (following.startsWith('有效期') && !expiry) throw Error('礼包码来源的有效期格式异常');
      const end = expiry ? `${expiry[1]}-${expiry[2].padStart(2,'0')}-${expiry[3].padStart(2,'0')}` : null;
      if (end) wikiTime(end, true);
      rows.set(code, [code, rows.get(code)?.[1] ?? collected, end ?? rows.get(code)?.[2] ?? null]);
      updatedAt = Math.max(updatedAt, post.createTime, Number.isSafeInteger(post.updateTime) ? post.updateTime : 0);
    }
  }
  if (!rows.size) throw Error('来源页面未找到发行方公布的礼包码');
  return { updatedAt:new Date(updatedAt).toISOString(), rows:[...rows.values()] };
}

function wikiTime(value, endOfDay = false) {
  if (value == null || value === '') return null;
  const parts = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?)(Z|[+-]\d{2}:\d{2})?)?$/.exec(value);
  if (!parts) throw Error('礼包码来源的时间格式异常');
  const [, date, time, zone] = parts;
  const day = Date.parse(date + 'T00:00:00Z');
  const stamp = Date.parse(date + 'T' + (time ?? (endOfDay ? '23:59:59.999' : '00:00:00')) + (zone ?? '+08:00'));
  if (!Number.isFinite(stamp) || !Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== date)
    throw Error('礼包码来源的时间格式异常');
  return stamp;
}

function parseGiftCodeWiki(json, time) {
  let data;
  try { data = JSON.parse(json); }
  catch { throw Error('礼包码来源返回的 JSON 格式异常'); }
  if (!Array.isArray(data?.codes)) throw Error('礼包码来源未返回码表');
  let published = time;
  try { published = wikiTime(data.updated_at) ?? time; } catch { /* 来源时间是可选元数据。 */ }
  const rows = new Map();
  for (const row of data.codes) {
    if (typeof row?.status !== 'string') throw Error('礼包码来源的条目状态异常');
    if (row.status !== 'valid') continue;
    if (typeof row.code !== 'string' || !/^[\p{L}\p{N}_-]{1,128}$/u.test(row.code))
      throw Error('礼包码来源含有无效条目');
    const startsAt = wikiTime(row.starts_at), expiresAt = wikiTime(row.expires_at, true);
    if (startsAt !== null && expiresAt !== null && startsAt > expiresAt)
      throw Error('礼包码来源的生效时间晚于到期时间');
    rows.set(row.code, { code:row.code, startsAt, expiresAt });
  }
  return { updatedAt:new Date(published).toISOString(), rows:[...rows.values()] };
}

async function readSourceBody(response) {
  if (!response.ok || !response.body) throw Error('礼包码来源暂时不可用（HTTP ' + response.status + '）');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_SOURCE_BYTES) throw Error('礼包码来源页面超过读取上限');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createGiftCodeLibrary({ directory = DATA_DIR, fetcher = fetch, now = Date.now,
  setTimer = setTimeout, clearTimer = clearTimeout, onSync } = {}) {
  const publicFile = scopedBusinessFile(path.join(directory, 'gift-code-library.json'));
  const manualFile = owner => scopedBusinessFile(
    path.join(directory, 'gift-code-manual-' + createHash('sha256').update(owner).digest('hex') + '.json'),{owner});
  const savedPublic = () => readJson(publicFile, { rows:[] });
  function view(owner, { includeHistory = false } = {}) {
    const saved = savedPublic();
    const manual = readJson(manualFile(owner), []);
    const rows = new Map();
    // 旧渠道最后一次成功快照仍可查用，以原时间和有效期展示。
    for (const snapshot of [saved.xiaomi, saved, giftCodeCatalog]) {
      for (const [code, collectedAt, expiresAt] of snapshot?.rows ?? []) {
        const known = rows.get(code);
        if (!known) rows.set(code,[code,collectedAt,expiresAt,false,snapshot.lastSyncedAt ?? snapshot.updatedAt ?? collectedAt]);
        else if (!known[2] && expiresAt) known[2] = expiresAt;
      }
    }
    const time = now();
    const wikiDay = beijingDay(Date.parse(saved.wiki?.updatedAt) || time);
    for (const { code, startsAt, expiresAt } of saved.wiki?.rows ?? []) {
      if ((startsAt !== null && startsAt > time) || (expiresAt !== null && expiresAt < time)) continue;
      const known = rows.get(code);
      const expiry = expiresAt === null ? null : beijingDay(expiresAt);
      const syncedAt = saved.wiki?.lastSyncedAt ?? wikiDay;
      if (!known) rows.set(code, [code, wikiDay, expiry, false, syncedAt]);
      else {
        if (!known[2] && expiry) known[2] = expiry;
        if (!known[4] || syncedAt > known[4]) known[4] = syncedAt;
      }
    }
    const manualRows = manual.map(([code, collectedAt, addedAt]) => {
      const known = rows.get(code);
      rows.delete(code);
      return [code, known?.[1] ?? collectedAt, known?.[2] ?? null, true, addedAt ?? collectedAt];
    });
    const sources = publicSources.map(source => {
      const state = channelState(saved, source);
      return { name:source.name, url:source.url,
        lastSuccessAt:state.lastSyncedAt ?? null, lastError:state.lastError ?? '' };
    });
    const currentRows = [...manualRows, ...rows.values()];
    return { source:saved.xiaomi?.lastSyncedAt ? SOURCE : saved.lastSyncedAt ? LEGACY_SOURCE : giftCodeCatalog.source,
      updatedAt:[saved.updatedAt ?? giftCodeCatalog.updatedAt, saved.xiaomi?.updatedAt, saved.wiki?.updatedAt].filter(Boolean).sort().at(-1),
      lastSyncedAt:sources.map(row => row.lastSuccessAt).filter(Boolean).sort().at(-1) ?? null,
      lastError:sources.filter(row => row.lastError).map(row => row.name + ' · ' + row.lastError).join(' / '),
      sources, rows:currentRows, ...(includeHistory ? libraryHistoryView(saved, currentRows, time) : {}) };
  }

  function addManual(owner, input) {
    const codes = parseCodes(input);
    const file = manualFile(owner), time = now(), today = beijingDay(time);
    const addedAt = new Date(time).toISOString();
    return withFileLock(file, () => {
      const rows = readJson(file, []);
      const known = new Set(rows.map(row => row[0]));
      const additions = codes.filter(code => !known.has(code)).map(code => [code, today, addedAt]);
      if (additions.length) atomicJson(file, [...rows, ...additions]);
      return additions.length;
    });
  }

  let pending, controller, timer, started = false;
  async function refresh({ daily:scheduled = false } = {}) {
    if (pending) return pending;
    const time = now(), attempt = randomUUID();
    const due = withFileLock(publicFile, () => {
      let saved = savedPublic();
      const sources = publicSources.filter(source => !scheduled || !(channelState(saved, source).attemptedAt >= hourlyTime(time)));
      for (const source of sources) saved = updateChannel(saved, source, { attempt, attemptedAt:time });
      if (sources.length) atomicJson(publicFile, saved);
      return sources;
    });
    if (!due.length) return 0;
    const request = new AbortController();
    controller = request;
    pending = (async () => {
      const results = await Promise.all(due.map(async source => {
        try {
          const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);
          const response = await fetcher(source.url, { signal, redirect:'error' });
          const parsed = source.parse(await readSourceBody(response), now());
          return { source, update:{ ...parsed, lastSyncedAt:new Date(now()).toISOString(), lastError:'' } };
        } catch (error) {
          const message = /^礼包码来源|^来源页面/.test(error.message) ? error.message : '暂时无法读取礼包码来源';
          return { source, update:{ lastError:message } };
        }
      }));
      if (request.signal.aborted) return 0;
      const { addedCodes, failures, succeeded } = withFileLock(publicFile, () => {
        const saved = savedPublic();
        const applied = results.filter(({ source }) => channelState(saved, source).attempt === attempt);
        if (!applied.length) return { addedCodes:[], failures:[], succeeded:false };
        let next = saved;
        for (const { source, update } of applied) {
          if (source.key === 'xiaomi' && update.rows) {
            // 公告页只列近期帖子，已公布且仍在有效期内的码继续可用。
            const published = new Set(update.rows.map(([code])=>code));
            const today = beijingDay(now());
            const retained = (channelState(saved,source).rows ?? []).filter(([code,,end])=>end && end>=today && !published.has(code));
            next = updateChannel(next, source, {...update,rows:[...update.rows,...retained]});
          } else next = updateChannel(next, source, update);
        }
        const failures = applied.filter(({ update }) => update.lastError);
        const succeeded = failures.length < applied.length;
        const completedAt = now();
        let addedCodes = [], archivedCodes = [];
        if (succeeded) {
          const previous = publicCodeSnapshot(saved, completedAt), current = publicCodeSnapshot(next, completedAt);
          const history = readCodeHistory(saved, previous);
          addedCodes = rememberCodes(history, current, true);
          archivedCodes = [...previous.keys()].filter(code => !current.has(code));
          next.codeHistory = [...history.values()];
        }
        next.syncHistory = [...(saved.syncHistory ?? []), {
          at:new Date(completedAt).toISOString(), daily:scheduled, addedCodes, archivedCodes,
          failedSources:failures.map(({ source }) => source.name),
        }];
        atomicJson(publicFile, next);
        return { addedCodes, failures, succeeded };
      });
      if (succeeded || failures.length) onSync?.();
      if (!succeeded && failures.length)
        throw Error(failures.map(({ source, update }) => source.name + ' · ' + update.lastError).join(' / '));
      return addedCodes.length;
    })();
    try { return await pending; }
    finally { pending = controller = undefined; }
  }

  function schedule(catchUp = false) {
    const time = now();
    const delay = catchUp ? 0 : hourlyTime(time) + HOUR - time;
    timer = setTimer(() => {
      if (!started) return;
      schedule();
      void refresh({ daily:true }).catch(() => { /* 失败原因保存在码库状态，供页面显示。 */ });
    }, delay);
    timer?.unref?.();
  }

  return { view, addManual, refresh,
    start() { if (!started) { started = true; schedule(true); } },
    close() { started = false; clearTimer(timer); controller?.abort(); return pending?.catch(() => {}); },
  };
}
