import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { DATA_DIR } from './accounts.mjs';
import { beijingDay } from './automation-settings.mjs';
import { giftCodeCatalog } from './gift-code-catalog.mjs';
import { parseCodes } from './gift-codes.mjs';
import { fetchGiftChannel, giftChannelConfig, parseGiftChannel } from './gift-code-channel.mjs';
import { defaultGiftPattern, giftArticleRule, giftSourceTime } from './gift-code-extraction.mjs';
import { writeLedgerJson as atomicJson, readLedgerJson as readJson, scopedBusinessFile,
  withLedgerLock as withFileLock } from './business-ledger-store.mjs';

const WIKI = 'https://fkssj.game-wiki.cn/api/public/codes';
const ALI213 = 'https://m.ali213.net/news/gl2602/1747967.html';
const builtInSources = [
  { name:'疯狂水世界 Wiki', url:WIKI, key:'wiki', builtin:true },
  { name:'游侠网', url:ALI213, key:'ali213', builtin:true, ...giftArticleRule },
];
const channelState = (saved, source) => saved[source.key] ?? {};
function updateChannel(saved, source, update) {
  return { ...saved, [source.key]:{ ...channelState(saved, source), ...update } };
}
function customSources(saved) {
  return Array.isArray(saved.channels) ? saved.channels.filter(row=>/^custom-[a-f0-9-]{36}$/.test(row?.key ?? '')) : [];
}
function configuredSources(saved) {
  return [...builtInSources,...customSources(saved)].map(source=>({
    ...source,enabled:channelState(saved,source).enabled !== false,
  }));
}
function historyEntries(state, time, timed = false) {
  if (timed) {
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
    historyEntries(saved.xiaomi ?? {},time),
    historyEntries(saved,time),
    historyEntries({ ...giftCodeCatalog, lastSyncedAt:giftCodeCatalog.updatedAt },time),
    ...configuredSources(saved).map(source=>historyEntries(channelState(saved,source),time,true)),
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
  const beforeStart = new Set(configuredSources(saved).flatMap(source=>(channelState(saved,source).rows ?? [])
    .filter(row=>row.startsAt > time).map(row=>row.code)));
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
const hourlyTime = time => Math.floor(time / HOUR) * HOUR;

function parseGiftCodeWiki(json, time) {
  let data;
  try { data = JSON.parse(json); }
  catch { throw Error('礼包码来源返回的 JSON 格式异常'); }
  if (!Array.isArray(data?.codes)) throw Error('礼包码来源未返回码表');
  let published = time;
  try { published = giftSourceTime(data.updated_at) ?? time; } catch { /* 来源时间是可选元数据。 */ }
  const rows = new Map();
  for (const row of data.codes) {
    if (typeof row?.status !== 'string') throw Error('礼包码来源的条目状态异常');
    if (row.status !== 'valid') continue;
    if (typeof row.code !== 'string' || !/^[\p{L}\p{N}_-]{1,128}$/u.test(row.code))
      throw Error('礼包码来源含有无效条目');
    const startsAt = giftSourceTime(row.starts_at), expiresAt = giftSourceTime(row.expires_at,true);
    if (startsAt !== null && expiresAt !== null && startsAt > expiresAt)
      throw Error('礼包码来源的生效时间晚于到期时间');
    rows.set(row.code, { code:row.code, startsAt, expiresAt });
  }
  return { updatedAt:new Date(published).toISOString(), rows:[...rows.values()] };
}

export function createGiftCodeLibrary({ directory = DATA_DIR, fetcher, now = Date.now,
  setTimer = setTimeout, clearTimer = clearTimeout, onSync } = {}) {
  const publicFile = scopedBusinessFile(path.join(directory, 'gift-code-library.json'));
  const manualFile = owner => scopedBusinessFile(
    path.join(directory, 'gift-code-manual-' + createHash('sha256').update(owner).digest('hex') + '.json'),{owner});
  const savedPublic = () => readJson(publicFile, { rows:[] });
  function view(owner, { includeHistory = false, manageChannels = false } = {}) {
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
    const configured = configuredSources(saved);
    for (const source of configured) {
      const state = channelState(saved,source), collectedAt = beijingDay(Date.parse(state.updatedAt) || time);
      for (const {code,startsAt,expiresAt} of state.rows ?? []) {
        if ((startsAt !== null && startsAt > time) || (expiresAt !== null && expiresAt < time)) continue;
        const known = rows.get(code);
        const expiry = expiresAt === null ? null : beijingDay(expiresAt);
        const syncedAt = state.lastSyncedAt ?? collectedAt;
        if (!known) rows.set(code,[code,collectedAt,expiry,false,syncedAt]);
        else {
          if (!known[2] && expiry) known[2] = expiry;
          if (!known[4] || syncedAt > known[4]) known[4] = syncedAt;
        }
      }
    }
    const manualRows = manual.map(([code, collectedAt, addedAt]) => {
      const known = rows.get(code);
      rows.delete(code);
      return [code, known?.[1] ?? collectedAt, known?.[2] ?? null, true, addedAt ?? collectedAt];
    });
    const sources = configured.map(source => {
      const state = channelState(saved, source);
      return {key:source.key,name:source.name,url:source.url,enabled:source.enabled,builtin:source.builtin === true,
        lastSuccessAt:state.lastSyncedAt ?? null,lastError:source.enabled ? state.lastError ?? '' : '',
        ...(manageChannels && !source.builtin ? {mode:source.mode,pattern:source.pattern,jsonField:source.jsonField} : {})};
    });
    const currentRows = [...manualRows, ...rows.values()];
    return { source:sources.find(row=>row.enabled)?.url ?? WIKI,canManageChannels:manageChannels,
      ...(manageChannels ? {defaultChannelPattern:defaultGiftPattern} : {}),
      updatedAt:[saved.updatedAt ?? giftCodeCatalog.updatedAt,saved.xiaomi?.updatedAt,
        ...configured.map(source=>channelState(saved,source).updatedAt)].filter(Boolean).sort().at(-1),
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

  function saveChannel(input) {
    const config = giftChannelConfig(input);
    return withFileLock(publicFile,()=>{
      const saved = savedPublic(), custom = customSources(saved);
      const previous = input.key == null ? null : custom.find(source=>source.key===input.key);
      if (input.key != null && !previous) throw Error('请选择已有的自定义渠道');
      if (configuredSources(saved).some(source=>source.key !== input.key && source.url === config.url))
        throw Error('这个网址已有采集渠道');
      if (!previous && custom.length >= 16) throw Error('最多可添加 16 个自定义渠道');
      const source = {key:previous?.key ?? 'custom-'+randomUUID(),...config};
      if (previous && Object.keys(config).every(key=>config[key]===previous[key])) return source.key;
      const channels = previous ? custom.map(row=>row.key===source.key ? source : row) : [...custom,source];
      atomicJson(publicFile,updateChannel({...saved,channels},source,{attempt:null,attemptedAt:null,lastError:''}));
      return source.key;
    });
  }

  function setChannelEnabled(key, enabled) {
    if (typeof enabled !== 'boolean') throw Error('请选择是否启用渠道');
    return withFileLock(publicFile,()=>{
      const saved = savedPublic(), source = configuredSources(saved).find(row=>row.key===key);
      if (!source) throw Error('采集渠道不存在');
      if (source.enabled !== enabled) atomicJson(publicFile,updateChannel(saved,source,{
        enabled,attempt:null,attemptedAt:null,lastError:'',
      }));
      return enabled;
    });
  }

  async function readChannel(source,signal) {
    const body = await fetchGiftChannel(source.url,fetcher,signal), time = now();
    return source.key === 'wiki' ? parseGiftCodeWiki(body,time) : parseGiftChannel(source,body,time,signal);
  }

  let preview;
  async function previewChannel(input) {
    const config = giftChannelConfig(input);
    if (preview) throw Error('已有渠道正在预览，请稍后再试');
    const controller = new AbortController();
    const job = readChannel(config,controller.signal);
    preview = {controller,job};
    try {
      const {rows} = await job;
      return {count:rows.length,codes:rows.slice(0,20).map(row=>row.code)};
    } finally { preview = undefined; }
  }

  let pending, controller, timer, started = false;
  async function refresh({ daily:scheduled = false } = {}) {
    if (pending) return pending;
    const time = now(), attempt = randomUUID();
    const due = withFileLock(publicFile, () => {
      let saved = savedPublic();
      const sources = configuredSources(saved).filter(source => source.enabled &&
        (!scheduled || !(channelState(saved,source).attemptedAt >= hourlyTime(time))));
      for (const source of sources) saved = updateChannel(saved, source, { attempt, attemptedAt:time });
      if (sources.length) atomicJson(publicFile, saved);
      return sources;
    });
    if (!due.length) return 0;
    const request = new AbortController();
    controller = request;
    pending = (async () => {
      const results = [];
      for (let i=0; i<due.length && !request.signal.aborted; i+=2) {
        results.push(...await Promise.all(due.slice(i,i+2).map(async source=>{
          try {
            const parsed = await readChannel(source,request.signal);
            return {source,update:{...parsed,lastSyncedAt:new Date(now()).toISOString(),lastError:''}};
          } catch(error) {
            const message = /^(礼包码来源|来源|未匹配|匹配超过|匹配结果|渠道|响应缺少)/.test(error.message)
              ? error.message : '暂时无法读取礼包码来源';
            return {source,update:{lastError:message}};
          }
        })));
      }
      if (request.signal.aborted) return 0;
      const { addedCodes, failures, succeeded } = withFileLock(publicFile, () => {
        const saved = savedPublic();
        const applied = results.filter(({ source }) => channelState(saved, source).attempt === attempt);
        if (!applied.length) return { addedCodes:[], failures:[], succeeded:false };
        let next = saved;
        for (const { source, update } of applied) next = updateChannel(next, source, update);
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

  return { view, addManual, refresh, saveChannel, setChannelEnabled, previewChannel,
    start() { if (!started) { started = true; schedule(true); } },
    close() {
      started = false;
      clearTimer(timer);
      controller?.abort();
      preview?.controller.abort();
      return Promise.allSettled([pending,preview?.job]);
    },
  };
}
