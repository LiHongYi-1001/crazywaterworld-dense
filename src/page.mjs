import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createConsoleReadRequests } from './console-read-requests.mjs';
import { MANUAL_REFRESH_HEADER, consoleRequestSource, manualSlotScope, queryPosts } from './account-resource-limits.mjs';
import { createManualTabSlots } from './manual-tab-slots.mjs';
import { systemManagementScript, systemManagementCss } from './system-auth-pages.mjs';
import { feedbackCss, feedbackScript } from './ui/feedback.mjs';
import { automationControls } from './automation-controls.mjs';
import { consoleMenu, configMenu } from './menu-navigation.mjs';
import { dispatchLabels } from './fleet-availability.mjs';
import { ACTIVITY_DIRECTORY_CONTROLS } from './activity-automation.mjs';
import { MERCHANT_PRESETS } from './merchant-presets.mjs';
import { isRoutineJournalRecord, LOG_CATEGORIES, LOG_GROUPS, LOG_SECTIONS } from './log-categories.mjs';
import { manualPriorityPaths, operationLabels } from './operation-labels.mjs';
import { scheduledShops } from './shop-types.mjs';
import { chrome, journal, dialogs, templates, giftCodesPage, overviewPage, manualPage, inventoryPage, heroesPage, dailiesPage, homelandPage, guildPage, chatPage, seasonPage, snowballPage, snapPage, activityHubPage, accountPage, generalPage, idlePanel, stagePanel, settingsPage } from './ui/dist/console.mjs';
const componentCss = readFileSync(new URL('./ui/dist/theme.css', import.meta.url), 'utf8');
const consoleCss = readFileSync(new URL('./console.css', import.meta.url), 'utf8');
const progressionScript = readFileSync(new URL('./ui/progression.js', import.meta.url), 'utf8');
const lineupPresetsScript = readFileSync(new URL('./ui/lineup-presets.js', import.meta.url), 'utf8');
const lineupEditorScript = readFileSync(new URL('./ui/lineup-editor.js', import.meta.url), 'utf8');
const productionPreviewScript = readFileSync(new URL('./ui/production-preview.js', import.meta.url), 'utf8');
const settingsScript = readFileSync(new URL('./settings-ui.js', import.meta.url), 'utf8');
const appointmentsScript = readFileSync(new URL('./appointments-ui.js', import.meta.url), 'utf8');
const alipayLoginScript = readFileSync(new URL('./alipay-login-ui.js', import.meta.url), 'utf8');
const settingsCss = readFileSync(new URL('./settings.css', import.meta.url), 'utf8');
const giftCodeScript=readFileSync(new URL('./gift-codes-ui.js',import.meta.url),'utf8');
const systemAuthScript=readFileSync(new URL('./system-auth-client.js',import.meta.url),'utf8');
const rankingScript=readFileSync(new URL('./activity-rankings-ui.js',import.meta.url),'utf8');
const seasonScript=readFileSync(new URL('./ui/season-preview.js',import.meta.url),'utf8');
const seasonTeamScript=readFileSync(new URL('./ui/season-team.js',import.meta.url),'utf8');
const expeditionWorkbenchScript=readFileSync(new URL('./ui/expedition-workbench.js',import.meta.url),'utf8');
const activityStatisticsScript=readFileSync(new URL('./activity-statistics-ui.js',import.meta.url),'utf8');
const dailyResourceScript=readFileSync(new URL('./daily-resource-ui.js',import.meta.url),'utf8');
const inventoryScript=readFileSync(new URL('./inventory-ui.js',import.meta.url),'utf8');
const gearWarehouseScript=readFileSync(new URL('./ui/gear-warehouse.js',import.meta.url),'utf8');
const quickSearchScript=readFileSync(new URL('./ui/quick-search.js',import.meta.url),'utf8');
const homelandScript = readFileSync(new URL('./ui/homeland.js', import.meta.url), 'utf8');
const chatScript=readFileSync(new URL('./ui/chat.js',import.meta.url),'utf8');
const chatAssetBytes=Buffer.from('(function(){\n'+chatScript+'\nwindow.cwChatPanel={sync:syncChatView,reset:resetChatView,changed(channels){if(channels.includes(chatChannel))requestChatRefresh();if(channels.includes("emojis")&&!chatEmojiPanel.hidden)void readChatEmojis(chatView);}};\n})();');
export const CHAT_ASSET={path:'/console-assets/chat-'+createHash('sha256').update(chatAssetBytes).digest('hex').slice(0,24)+'.js',bytes:chatAssetBytes};
const snapScript=readFileSync(new URL('./snap-ui.js',import.meta.url),'utf8');
const worldMapScript=readFileSync(new URL('./world-map-ui.js',import.meta.url),'utf8');
const chipMineOverviewScript=readFileSync(new URL('./chip-mine-overview-ui.js',import.meta.url),'utf8');
import {mapMotionPosition} from './world-map-geometry.mjs';
const helpTipsScript = readFileSync(new URL('./help-tips.js', import.meta.url), 'utf8');
const mastIconUrl = 'data:image/png;base64,' + readFileSync(new URL('./ui/assets/mast-water-jade.png', import.meta.url), 'base64');

export const PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'%3E%3Crect fill='%23102d39' width='40' height='40' rx='8'/%3E%3Cpath fill='%23ffbd77' d='m20 3 4 13 13 4-13 4-4 13-4-13-13-4 13-4z'/%3E%3C/svg%3E">
<title>疯狂水世界</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>@layer theme, legacy, utilities; @layer legacy { ${consoleCss} ${settingsCss} ${systemManagementCss} ${feedbackCss} } ${componentCss}</style>
<style>
#homeland-title { margin-inline-end:auto }
#homeland-status { margin:0 0 8px }
#homeland-status:empty { display:none }
#homeland-status.homeland-status-pending {
  padding:5px 8px;
  border-radius:4px;
  background:color-mix(in srgb, var(--signal) 22%, white);
  color:#694321;
  overflow-wrap:anywhere;
}
#homeland-content {
  display:grid;
  gap:8px;
  min-width:0;
  container:homeland / inline-size;
}
#homeland-content :is(h3,h4,p,dl,ul) { margin:0 }
#homeland-content button { max-width:100%; height:auto; min-height:var(--control-height); white-space:normal }
.homeland-overview, .homeland-section, .homeland-workshop-state, .homeland-orders {
  display:grid;
  gap:6px;
  min-width:0;
}
.homeland-identity, .homeland-section-heading, .homeland-order-heading,
.homeland-inline-actions, .homeland-order-info, .homeland-floor-task {
  display:flex;
  align-items:baseline;
  flex-wrap:wrap;
  gap:4px 8px;
  min-width:0;
}
.homeland-identity h3 { font-size:16px; overflow-wrap:anywhere }
.homeland-section-heading, .homeland-floor-task { justify-content:space-between }
.homeland-section { padding-block-start:7px; border-top:1px solid var(--line) }
.homeland-summary {
  display:grid;
  grid-template-columns:repeat(auto-fit,minmax(min(100%,86px),1fr));
  gap:4px 8px;
  padding:6px;
  background:var(--paper);
  border-radius:4px;
}
.homeland-summary dt { font-size:12px; color:var(--muted) }
.homeland-summary dd { margin:0; font-size:14px; font-weight:600; font-variant-numeric:tabular-nums; overflow-wrap:anywhere }
.homeland-summary small { display:block; font-size:11px; font-weight:400 }
.homeland-workshop-layout { display:grid; gap:8px; align-items:start; min-width:0 }
.homeland-workshop-row { display:grid; gap:3px; min-width:0; justify-items:start }
.homeland-workshop-row + .homeland-workshop-row { padding-block-start:5px; border-top:1px solid var(--line) }
.homeland-warehouse-pieces {
  display:flex;
  flex-wrap:wrap;
  gap:4px;
  padding:0;
  list-style:none;
}
.homeland-warehouse-pieces li { padding:1px 6px; background:var(--paper); border-radius:3px; overflow-wrap:anywhere }
.homeland-supply-guidance { padding:5px 8px; background:var(--paper); border-radius:4px }
.homeland-order {
  display:grid;
  gap:3px;
  padding-block-start:4px;
  border-top:1px solid var(--line);
  min-width:0;
}
#homeland-content .homeland-order-heading h4 { margin-inline-end:auto }
.homeland-order-needs { display:grid; gap:1px; padding:0; list-style:none }
.homeland-order-needs li {
  display:grid;
  grid-template-columns:minmax(0,1fr) auto minmax(3em,auto);
  align-items:baseline;
  gap:2px 8px;
  min-width:0;
  font-variant-numeric:tabular-nums;
}
.homeland-order-needs strong { overflow-wrap:anywhere }
.homeland-order-needs span { font-size:12px }
.homeland-order-needs li > :last-child { justify-self:end }
.homeland-need-missing { color:#8e462c; font-weight:600 }
.homeland-order-info > button { margin-inline-start:auto }
.homeland-growth-steps {
  display:grid;
  grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));
  gap:8px;
  align-items:start;
}
.homeland-growth-step { min-width:0; padding:6px 8px; border:1px solid var(--line); border-radius:4px }
.homeland-technology { display:grid; gap:4px; justify-items:start }
.homeland-floor { min-width:0; padding-block-start:4px; border-top:1px solid var(--line) }
.homeland-floor-label { display:inline-flex; justify-content:space-between; flex-wrap:wrap; gap:0 8px; width:calc(100% - 20px) }
.homeland-floor-tasks { display:grid; gap:4px; justify-items:start; margin-block-start:5px; padding-inline-start:14px }
.homeland-floor-task { width:100%; padding:3px 0 }
@container homeland (min-width:620px) {
  .homeland-workshop-layout { grid-template-columns:minmax(225px,.9fr) minmax(0,1.1fr); gap:16px }
  .homeland-orders { padding-inline-start:16px; border-inline-start:1px solid var(--line) }
}
@container homeland (max-width:300px) {
  .homeland-order-needs li { grid-template-columns:minmax(0,1fr) auto }
  .homeland-need-stock { grid-area:2 / 1 / auto / -1 }
}
@media (pointer:coarse) {
  .homeland-floor summary, .homeland-growth-step summary { min-height:44px }
}
</style>
</head>
<body>
${chrome(mastIconUrl)}
<div class="deck"><main>
  <nav id="resource-tabs" class="resource-tabs segmented-tabs" aria-label="手动功能分类" hidden>
    <button type="button" data-resource-tab="stages">挑战</button><button type="button" data-resource-tab="activity-hub">活动</button><button type="button" data-resource-tab="manual">资源</button><button type="button" data-resource-tab="dailies">日常</button><button type="button" data-resource-tab="homeland">家园</button><button type="button" data-resource-tab="guild">联盟</button><button type="button" data-resource-tab="inventory">仓库</button><button type="button" data-resource-tab="heroes">英雄</button><button type="button" data-resource-tab="snowball" hidden>走江踏浪</button><button type="button" data-resource-tab="snap" hidden>水世界牌</button><button type="button" data-resource-tab="giftcodes">礼包</button><button type="button" data-resource-tab="season">赛季</button><button type="button" data-resource-tab="chat">聊天</button>
  </nav>
  <section id="tab-overview">
    ${overviewPage()}
  </section>

  <section id="tab-idle" class="hidden">
    ${idlePanel(automationControls, configMenu)}
  </section>

  <section id="tab-settings" class="hidden">
    ${settingsPage()}
  </section>

  <section id="tab-manual" class="hidden">
    ${manualPage()}
  </section>

  <section id="tab-stages" class="hidden">
    ${stagePanel()}
    <section id="challenge-expedition" class="expedition-workbench" aria-labelledby="challenge-expedition-title">
      <div class="bar expedition-work-actions"><strong id="challenge-expedition-title">远征</strong><button class="config-small-button" type="button" id="expedition-work-refresh" disabled>刷新</button><button class="config-small-button" type="button" data-menu-route="#config-group-expedition">挂机设置</button></div>
      <p id="expedition-work-status" class="dim" role="status">尚未读取远征</p>
      <div id="expedition-work-content"></div>
    </section>
  </section>

  <section id="tab-inventory" class="hidden">
    ${inventoryPage()}
  </section>

  <section id="tab-heroes" class="hidden">
    ${heroesPage()}
  </section>

  <section id="tab-activity-hub" class="hidden">${activityHubPage()}</section>
  <section id="tab-homeland" class="hidden" aria-labelledby="homeland-title">${homelandPage()}</section>
  <section id="tab-dailies" class="hidden">
    ${dailiesPage()}
  </section>

  <section id="tab-guild" class="hidden">${guildPage()}</section>

  <section id="tab-season" class="hidden">${seasonPage()}</section>
  <section id="tab-chat" class="hidden">${chatPage()}</section>

  <section id="tab-snowball" class="hidden">
    ${snowballPage()}
  </section>

  <section id="tab-snap" class="hidden">${snapPage()}</section>

  <section id="tab-giftcodes" class="hidden">
    ${giftCodesPage()}
  </section>
  <section id="tab-account" class="hidden">
    ${accountPage()}
  </section>
  <section id="tab-general" class="hidden">
    ${generalPage()}
  </section>
</main></div>
${journal()}
${dialogs()}
${templates()}

<script>
${feedbackScript}
${systemAuthScript}
${systemManagementScript}
const $ = (id) => document.getElementById(id);
new ResizeObserver(([{ target }]) => {
  document.documentElement.style.setProperty('--console-header-height', target.offsetHeight + 'px');
}).observe(document.querySelector('body > header'));
const logEl = $('log');
const operationNames = ${JSON.stringify(operationLabels)};
const manualPaths = new Set(${JSON.stringify(manualPriorityPaths)});
const manualOperations = new Map();
const consolePageVersion = document.querySelector('meta[name="cw-console-version"]')?.content;
const queryPosts = new Set(${JSON.stringify([...queryPosts])});
const requestSource = (${consoleRequestSource.toString()});
const slotScope = (${manualSlotScope.toString()});
const tabSlots = (${createManualTabSlots.toString()})(consolePageVersion);
let manualPage = new AbortController();
window.addEventListener('cw-manual-policy', event => tabSlots.setPolicy(event.detail));
window.addEventListener('pagehide', () => {manualPage.abort(); tabSlots.close();});
window.addEventListener('pageshow', () => {if (manualPage.signal.aborted) manualPage=new AbortController();});
const consoleReadRequests = (${createConsoleReadRequests.toString()})();
const consoleIdentity = new AbortController();
let consoleSuspended = document.hidden, consoleResumeTimer = 0, lastConsoleResume = 0;

// 同一个页面只伺候一个账号：所有请求都带 ?account=<当前选中>。
let current = null;
let consoleAccountSelection = new AbortController();
function selectConsoleAccount(account) {
  if (current === account) return;
  const previous = consoleAccountSelection;
  current = account;
  consoleAccountSelection = new AbortController();
  previous.abort(Error('已切换账号'));
}
let accounts = [];
let pendingAccounts = [];
let stream = null;
let dailyAccount = null, dailyVersion = 0;
const pendingDailyAccounts = new Set();

function num(v) {
  if (v == null || typeof v !== 'object') return v;
  return (v.low >>> 0) + (v.high >>> 0) * 4294967296;
}

function fmt(v) {
  const n = num(v);
  if (typeof n !== 'number') return String(n == null ? '-' : n);
  return n.toLocaleString('zh-CN');
}

function when(value) {
  if (!value || (typeof value !== 'number' && typeof value !== 'string')) return '';
  const timestamp = typeof value === 'number' || /^[+-]?[0-9]+$/.test(value) ? Number(value) : null;
  if (timestamp !== null && (!Number.isFinite(timestamp) || timestamp <= 0)) return '';
  const date = new Date(timestamp !== null && timestamp < 1e11 ? timestamp * 1000 : (timestamp ?? value));
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN', { hour12: false });
}

function receiveManualOperation(update, account) {
  const operation = manualOperations.get(update?.id);
  if (!operation || operation.account !== account || !Number.isSafeInteger(update.revision) || update.revision <= operation.revision) return;
  const stages = {queued:['已受理','info'],running:['执行中','info'],pending:['待核验','warning'],confirmed:['已确认','success'],failed:['未完成','warning']};
  const stage = stages[update.status];
  if (!stage) return;
  const wasConfirmed = operation.status === 'confirmed';
  operation.revision = update.revision;
  operation.status = update.status;
  if (account === current) {
    showFeedback('manual-'+update.id,stage[0]+' · '+(update.message || operation.label),stage[1]);
    if (update.status === 'confirmed' && !wasConfirmed) {
      if (operation.path === '/api/world/fleet-speed') void refreshWorldMap();
      else if (operation.path.startsWith('/api/world/')) {
        void refreshManualWorld(true);
        const panel = $('world-building-actions');
        if (panel?.open) void panel.refreshBuildingActions(true);
      } else if (operation.path === '/api/hero-details/upgrade') void refreshProgression('equipment');
    }
  }
  if (update.status === 'failed') manualOperations.delete(update.id);
}

function manualRefreshCall(path, options, feedback) {
  return call(path, options, {...feedback, manualRefresh:true});
}

// 同一个按钮的两次读取共用一次点击。手动逐笔读取，满额就结束；页面自行加载时仍可并行。
function pairedQueries(queryApi, first, second) {
  const primary = first();
  const follow = queryApi === manualRefreshCall ? primary.then(second, error => {
    if (error.code === 'ACCOUNT_RESOURCE_BUSY') throw error;
    return second();
  }) : second();
  return [primary, follow];
}

async function call(path, options, { quiet = false, manualRefresh = false } = {}) {
  const opts = { ...options };
  opts.signal = opts.signal ? AbortSignal.any([opts.signal, consoleIdentity.signal]) : consoleIdentity.signal;
  opts.signal.throwIfAborted();
  let url = path;
  const globalRoute = ['/api/resources', '/api/resources/sync', '/api/resources/auto-update', '/api/resources/art-sync', '/api/resources/wxapkg',
    '/api/logs', '/api/logs/detail', '/api/logs/clear'].includes(path.split('?')[0]);
  if (current && !globalRoute && url.indexOf('/api/') === 0 && url.indexOf('account=') < 0) {
    url += (url.indexOf('?') < 0 ? '?' : '&') + 'account=' + encodeURIComponent(current);
  }
  const stampVersion = consolePageVersion && opts.method && opts.method !== 'GET';
  if (stampVersion || manualRefresh) {
    const headers = new Headers(opts.headers);
    if (stampVersion) headers.set('x-cw-console-version', consolePageVersion);
    if (manualRefresh) headers.set(${JSON.stringify(MANUAL_REFRESH_HEADER)}, '1');
    opts.headers = headers;
  }
  const account = current;
  const method = (opts.method || 'GET').toUpperCase(), pathname = path.split('?')[0];
  let manualId, lease;
  if (method === 'POST' && account && manualPaths.has(pathname)) {
    manualId = Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
    const headers = new Headers(opts.headers);
    headers.set('x-cw-operation',manualId);
    opts.headers = headers;
    const label = operationNames[pathname] || '手动操作';
    if (manualOperations.size >= 48) manualOperations.delete(manualOperations.keys().next().value);
    manualOperations.set(manualId,{account,path:pathname,label,revision:-1});
  }
  try {
    if (requestSource(method,pathname,manualRefresh?'1':'')==='manual') {
      const body=()=>JSON.parse(opts.body || '{}');
      const scope=slotScope(method,pathname,body);
      if (scope) {
        const parsed=new URL(url,location.href), id=parsed.searchParams.get('account') || account;
        const selected=scope==='candidates' ? parsed.searchParams.getAll('selected')
          : scope==='preview' || scope==='redeem' ? body().accounts ?? [id] : [id];
        const targets=[...new Set(selected.filter(Boolean))].map(id=>{
          const row=accounts.find(item=>item.id===id);
          if (!row?.manualSlotKey) throw Error('无法核对该账号的手动名额，请刷新账号列表');
          return row;
        });
        opts.signal=AbortSignal.any([opts.signal,manualPage.signal]);
        lease=await tabSlots.acquire(targets.map(row=>row.manualSlotKey),{partial:scope==='redeem',signal:opts.signal});
        opts.signal.throwIfAborted();
        if (current!==account) throw Error('已切换账号，请重新操作');
        if (scope==='redeem' && lease) {
          const headers=new Headers(opts.headers);
          headers.set('x-cw-manual-ticket',lease.ticket);
          opts.headers=headers;
          if (lease.granted.length<targets.length) opts.body=JSON.stringify({...body(),
            executeAccounts:targets.filter(row=>lease.granted.includes(row.manualSlotKey)).map(row=>row.id)});
        }
      }
    }
    const read = async signal => {
      const res = await fetch(url, { ...opts, signal });
      const data = await res.json();
      signal?.throwIfAborted();
      return { res, data };
    };
    const { res, data } = await (method === 'GET' || method === 'HEAD'
      ? consoleReadRequests.read(read, opts.signal) : read(opts.signal));
    if (!res.ok) {
      showConsoleVersionError(data);
      const error = new Error(data.error || res.statusText);
      error.code = data.code;
      if (data.fields) error.fields = data.fields;
      if (data.log && (!data.log.account || account === current)) appendLog(data.log);
      error.logged = true;
      if (error.code !== 'ACCOUNT_RESOURCE_BUSY' && !quiet && !data.log && account === current && error.code !== 'CONSOLE_VERSION_MISMATCH') {
        reportError(new Error(data.error || ('控制台返回 HTTP ' + res.status)), path, { notify:false });
      }
      throw error;
    }
    if (pathname==='/api/accounts' && method==='GET') {
      tabSlots.setPolicy(data.manualPolicy);
      for (const row of data.accounts) {
        if (row.status?.manualGift) void tabSlots.syncGift(row.manualSlotKey ?? accounts.find(item=>item.id===row.id)?.manualSlotKey,row.status.manualGift)?.catch(()=>{});
      }
      if (!new URL(url,location.href).searchParams.has('view'))
        void tabSlots.recover(data.accounts.map(row=>row.manualSlotKey).filter(Boolean));
    }
    if (pathname==='/api/gift-codes/redeem' && lease) {
      await Promise.all((data.results || []).filter(row=>row.manualGift).map(row=>
        tabSlots.syncGift(accounts.find(item=>item.id===row.id)?.manualSlotKey,row.manualGift)?.catch(()=>{})));
    }
    if (manualId) {
      if (data.operation?.id === manualId) receiveManualOperation(data.operation,account);
      else {
        receiveManualOperation({id:manualId,revision:Number.MAX_SAFE_INTEGER,
          status:data.pending || ['unknown','pending','unconfirmed'].includes(data.status) ? 'pending' : data.skipped || data.ok === false ? 'failed' : 'confirmed',
          message:data.label || data.reason,
        },account);
        manualOperations.delete(manualId);
      }
    }
    return data;
  } catch (error) {
    if (manualId && manualOperations.has(manualId)) {
      manualOperations.delete(manualId);
      dismissFeedback('manual-'+manualId);
    }
    if (opts.signal?.aborted) throw error;
    if (error.code==='ACCOUNT_RESOURCE_BUSY') {
      if ((!quiet || manualRefresh || method==='POST') && account===current) {
        showFeedback('account-resource-busy','操作频繁','warning');
        error.notified=true;
      }
      error.logged=true;
    }
    if (!quiet && !error.logged && account === current) reportError(error, path, { notify:false });
    error.logged = true;
    throw error;
  } finally {
    if (lease) await lease.release().catch(()=>{});
  }
}

function showConsoleVersionError(data) {
  if (data?.code !== 'CONSOLE_VERSION_MISMATCH') return;
  const action = configEditor.owner === current && configIsDirty()
    ? { label:'下载配置草稿', run:() => {
      if (configEditor.owner === current && configIsDirty()) downloadConfigDraft(configEditor.draft, '疯狂水世界-未保存配置草稿.json');
    } }
    : undefined;
  showFeedback('console-version', data.error, 'error', action);
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function clear(node) {
  node.textContent = '';
  return node;
}

// ---- 图标 ------------------------------------------------------------------
// 图集页整张给到浏览器，靠 CSS 裁。FGUI 里约 15% 的图是转 90 度打包的，
// 这些要把裁好的矩形转回来再摆正，否则显示出来是躺着的。

function iconEl(entry, size, name, decorative = false) {
  const box = el('span', 'ico');
  if (decorative) box.setAttribute('aria-hidden', 'true');
  box.style.width = size + 'px';
  box.style.height = size + 'px';
  if (!entry) {
    box.appendChild(el('span', 'fallback', (name || '?').slice(0, 1)));
    box.title = name || '';
    return box;
  }
  if (entry.thumb) {
    const image = document.createElement('img');
    image.src = entry.thumb; image.alt = ''; image.loading = 'lazy'; image.decoding = 'async';
    image.style.width = '100%'; image.style.height = '100%'; image.style.objectFit = 'contain';
    image.onerror = () => { clear(box); box.appendChild(el('span', 'fallback', (name || '?').slice(0, 1))); };
    box.title = name || ''; box.appendChild(image); return box;
  }
  // 兼容旧接口返回的图集坐标。
  const k = size / Math.max(entry.w, entry.h);
  const wrap = el('span', 'ico');
  if (decorative) wrap.setAttribute('aria-hidden', 'true');
  wrap.style.width = Math.round(entry.w * k) + 'px';
  wrap.style.height = Math.round(entry.h * k) + 'px';
  const inner = el('i', 'atlas');
  // 但旋转打包的贴图在图集里占的是 h 宽、w 高（跟显示尺寸正好差一个 90 度），
  // 所以元素盒子要按 h×w 铺，再整体转回来：占位 [0,w*k]×[0,h*k] 就是显示尺寸。
  inner.style.width = (entry.rotated ? entry.h : entry.w) + 'px';
  inner.style.height = (entry.rotated ? entry.w : entry.h) + 'px';
  inner.style.backgroundImage = 'url(' + entry.url + ')';
  inner.style.backgroundPosition = '-' + entry.x + 'px -' + entry.y + 'px';
  inner.style.transform = entry.rotated
    ? 'translate(0,' + Math.round(entry.h * k) + 'px) rotate(-90deg) scale(' + k + ')'
    : 'scale(' + k + ')';
  inner.title = name || '';
  wrap.appendChild(inner);
  return wrap;
}

// 一项东西：图标 + 名字 + 数量
function cell(entry, size, name, qty, showPlaceholder = true) {
  const node = el('div', 'cell');
  if (entry || showPlaceholder) node.appendChild(iconEl(entry, size || 34, name));
  const txt = el('div', 'txt');
  txt.appendChild(el('span', 'nm', name || '?'));
  if (qty != null) txt.appendChild(el('span', 'qty', qty));
  node.appendChild(txt);
  return node;
}

function component(id) {
  return $(id).content.firstElementChild.cloneNode(true);
}
function smallButton(label, danger = false) {
  const button = component(danger ? 'ui-delete' : 'ui-button');
  button.textContent = label;
  return button;
}
function chip(status, text) {
  const badge = component('ui-badge');
  badge.classList.add('chip', status);
  badge.textContent = text;
  return badge;
}

// ---- 弹窗 ------------------------------------------------------------------
function closeModal() {
  $('modal').close();
  $('m-ok').onclick = null;
  $('m-ok').hidden = false;
  $('m-factory-auto').onclick = null;
  $('m-factory-auto').hidden = true;
}
function openConfirm(title, bodyNodes, onOk, confirmText = '确认', { extraActions, cancelText = '取消' } = {}) {
  $('m-title').textContent = title;
  const body = clear($('m-body'));
  for (const node of bodyNodes) body.appendChild(node);
  $('m-ok').disabled = false;
  $('m-factory-auto').onclick = null;
  $('m-factory-auto').hidden = true;
  $('m-ok').hidden = !onOk;
  $('m-ok').textContent = confirmText;
  const extra = clear($('m-extra-actions'));
  extra.hidden = !extraActions;
  if (extraActions) extra.append(extraActions);
  $('m-cancel').textContent = cancelText;
  $('m-ok').onclick = onOk ? async () => {
    const run = onOk;
    closeModal();
    try {
      await run();
    } catch (error) {
      reportError(error);
    }
  } : null;
  if (!$('modal').open) $('modal').showModal();
  $('m-cancel').focus();
}
$('m-cancel').onclick = closeModal;
$('modal').oncancel = event => { event.preventDefault(); closeModal(); };
function isChecked(control) {
  return control.getAttribute('aria-checked') === 'true';
}
for (const control of document.querySelectorAll('[data-local-switch]')) {
  control.onclick = () => setTaskSwitch(control, !isChecked(control));
}

function accountDialog(title, message, value) {
  const dialog = $('account-dialog'), input = $('account-label-input');
  $('account-title').textContent = title;
  $('account-message').textContent = message;
  input.hidden = value === undefined;
  input.value = value ?? '';
  dialog.returnValue = '';
  dialog.showModal();
  if (!input.hidden) input.select();
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok' ? input.value : null), { once: true });
  });
}

function bindGameAction(id, action) {
  const button = $(id);
  button.onclick = async () => {
    if (!current || button.disabled) return;
    button.disabled = true;
    try { await action(); }
    catch (error) { reportError(error); }
    finally { button.disabled = false; }
  };
}

// ---- 运行记录 --------------------------------------------------------------
const logTime = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const logClearances = new Map();
const logClearing = new Set();
const logLabels = new Map();
const journalScopes = ${JSON.stringify(Object.fromEntries([
  ...Object.entries(LOG_GROUPS).map(([name, keys]) => ['group:' + name, keys]),
  ...Object.entries(LOG_SECTIONS).map(([name, keys]) => ['section:' + name, keys]),
]))};
const journalCategories = ${JSON.stringify(LOG_CATEGORIES)};
const journalPageSize = 50;
const localJournal = [];
let logSource = 'all';
let onlyIssues = false;
let logCategory = 'all';
let logReturnFocus;
let journalContext = '', journalLatest = 0, journalTotal = 0, journalUpdate = 0;
let journalPage = null, journalRequest = null, journalFailure = null;
let journalDetails = new AbortController();
let canClearSystemLogs = false;
function openJournal() {
  if ($('journal-dialog').open) return;
  closeHelpTip(false); logReturnFocus = document.activeElement;
  document.body.classList.add('has-log-dialog'); $('journal-dialog').showModal(); $('logs-close').focus({ preventScroll: true });
  syncJournalAccounts();
  if (!journalRequest) void readJournalPage();
  void window.systemAuth?.check().then(state => { canClearSystemLogs = state.user?.role === 'admin'; updateLogSummary(); }).catch(()=>{});
}
$('logs-open').onclick = openJournal;
$('logs-close').onclick = () => $('journal-dialog').close();
$('journal-dialog').addEventListener('close', () => {
  resetJournalPage();
  document.body.classList.remove('has-log-dialog');
  (logReturnFocus?.isConnected ? logReturnFocus : $('logs-open')).focus();
});
const sourceKey = account => account ? 'account:' + account : 'system';
function selectJournalSource(source) {
  if (source === logSource) return;
  logSource = source;
  reloadJournalPage();
  revealSelectedJournalSource();
}
function revealLogTag(button) {
  if (!button) return;
  const bar = button.parentElement, bounds = bar.getBoundingClientRect(), target = button.getBoundingClientRect();
  if (target.left < bounds.left + 2) bar.scrollLeft += target.left - bounds.left - 2;
  else if (target.right > bounds.right - 2) bar.scrollLeft += target.right - bounds.right + 2;
}
function revealSelectedJournalSource() {
  if ($('journal-dialog').open) revealLogTag($('log-account-filters').querySelector('[aria-pressed="true"]'));
}
window.addEventListener('resize', revealSelectedJournalSource);
function syncJournalAccounts() {
  const previous = [...logLabels.keys()];
  const names = accounts.map(account => (account.label || account.lastSeen?.nickname || '未命名账号').trim() || '未命名账号');
  const totals = new Map(), ordinals = new Map();
  for (const name of names) totals.set(name, (totals.get(name) ?? 0) + 1);
  logLabels.clear();
  accounts.forEach((account, index) => {
    const name = names[index], number = (ordinals.get(name) ?? 0) + 1;
    ordinals.set(name, number);
    logLabels.set(sourceKey(account.id), totals.get(name) > 1 ? name + '（' + number + '）' : name);
  });
  if (!$('journal-dialog').open) return;
  const bar = $('log-account-filters');
  const choices = [['all','全部'], ['system','系统'], ...logLabels];
  if (!choices.some(([key]) => key === logSource)) logSource = 'all';
  const existing = new Map([...bar.children].map(button => [button.dataset.logSource, button]));
  choices.forEach(([key, title], index) => {
    const button = existing.get(key) ?? el('button','log-tag');
    button.type = 'button'; button.dataset.logSource = key; button.title = title;
    if (button.textContent !== title) button.textContent = title;
    button.onclick = () => selectJournalSource(key);
    if (bar.children[index] !== button) bar.insertBefore(button, bar.children[index] ?? null);
    existing.delete(key);
  });
  for (const button of existing.values()) button.remove();
  if ((journalPage || journalRequest) && (previous.length !== logLabels.size || previous.some(key => !logLabels.has(key)))) {
    reloadJournalPage();
    return;
  }
  for (const row of [...logEl.children]) {
    if (row.dataset.source === 'system') continue;
    const title = logLabels.get(row.dataset.source);
    if (!title) { row.remove(); continue; }
    const tag = row.querySelector('.log-account-tag');
    if (tag) tag.textContent = tag.title = title;
  }
  updateLogSummary();
  revealSelectedJournalSource();
}
$('log-account-filters').onkeydown = event => {
  const buttons = [...$('log-account-filters').querySelectorAll('button')], index = buttons.indexOf(event.target);
  if (index < 0) return;
  const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: buttons.length - 1 }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  const button = buttons[(next + buttons.length) % buttons.length];
  button.focus({ preventScroll: true }); button.click();
};
function selectJournalCategory(key) {
  const select = $('log-category');
  if (key === logCategory || ![...select.options].some(option => option.value === key)) return;
  select.value = logCategory = key;
  reloadJournalPage();
}
$('log-category').onchange = () => selectJournalCategory($('log-category').value);
let guildRefreshTimer;
const journalCategoryLabels = Object.fromEntries([...$('log-category').options].map(option => [option.value, option.textContent.trim()]));
const journalFeatureLabels = {
  'feature:building:collect':'建筑收产',
  'feature:production:collect':'工厂收产',
  'feature:gather:floaters':'海面拾取',
  'feature:gather:autoDive':'潜水打捞',
  'feature:gather:autoSalvage':'自动拾荒',
  'feature:gather:autoFish':'自动钓鱼',
};
function syncJournalFeatures(rows) {
  const select = $('log-category');
  const features = new Map(rows.map(([key, category, label]) => [key, [category, journalFeatureLabels[key] ?? label]]));
  const selected = [...select.options].find(option => option.value === logCategory);
  if (selected?.dataset.logFeature && !features.has(logCategory)) {
    features.set(logCategory,[logCategory.split(':')[1],selected.textContent.trim()]);
  }
  const ordered = [...features].sort((a,b) => a[1][1].localeCompare(b[1][1], 'zh-CN'));
  const signature = JSON.stringify(ordered);
  if (select.featureSignature === signature) return;
  select.featureSignature = signature;
  for (const option of select.querySelectorAll('[data-log-feature]')) option.remove();
  const anchors = new Map([...select.options].map(option => [option.value, option]));
  for (const [key, [category, label]] of ordered) {
    const anchor = anchors.get(category);
    if (!anchor) continue;
    const indent = anchor.dataset.logIndent ?? '　';
    const option = new Option(indent + '　' + label, key);
    option.dataset.logFeature = 'true';
    option.dataset.logIndent = indent;
    anchor.after(option);
    anchors.set(category, option);
  }
  if (![...select.options].some(option => option.value === logCategory)) {
    logCategory = logCategory.startsWith('feature:') && anchors.has(logCategory.split(':')[1]) ? logCategory.split(':')[1] : 'all';
  }
  select.value = logCategory;
}

function updateLogSummary() {
  const total = String(journalTotal + localJournal.length);
  if ($('log-top-count').textContent !== total) $('log-top-count').textContent = total;
  if (!$('journal-dialog').open) return;
  $('log-count').textContent = String((journalPage?.matching ?? 0) + localJournal.filter(matchesJournalFilter).length);
  const empty = $('log-empty');
  empty.hidden = !!logEl.children.length && !journalFailure;
  empty.textContent = journalFailure?.message || (journalRequest ? '正在读取日志…'
    : logSource !== 'all' || logCategory !== 'all' || onlyIssues ? '暂无符合筛选条件的记录' : '暂无有效运行记录');
  const latest = $('log-latest'), older = $('log-older'), retry = $('log-retry');
  latest.hidden = !journalPage || !journalPage.before && !journalHasUpdates();
  older.hidden = !journalPage?.older;
  retry.hidden = !journalFailure;
  latest.disabled = older.disabled = retry.disabled = !!journalRequest;
  $('log-pages').hidden = latest.hidden && older.hidden && retry.hidden;
  for (const button of $('log-account-filters').children) button.setAttribute('aria-pressed', String(button.dataset.logSource === logSource));
  const label = logSource === 'all' ? '我管理的全部账号' : logSource === 'system' && canClearSystemLogs ? '系统' : logLabels.get(logSource);
  $('log-clear').disabled = !label || logClearing.has(logSource);
  $('log-clear').title = label ? '清空「' + label + '」的运行日志' : '选择一个账号后可清空日志';
}
${isRoutineJournalRecord.toString()}
function journalMessage(entry, category) {
  const label = entry.feature?.label ?? journalCategories[category];
  let message = entry.message;
  if (entry.feature) message = message.replace(/^(?:海面|任务|日常|挂机) · (?=.)/u, '');
  for (const suffix of [' · ', '：', ': ']) {
    const prefix = label + suffix;
    if (message.startsWith(prefix) && message.length > prefix.length) return message.slice(prefix.length);
  }
  return message;
}

function matchesJournalFilter(entry) {
  const category = Object.hasOwn(journalCategories, entry.category) ? entry.category : 'system';
  const feature = entry.feature?.label && entry.feature.label !== journalCategories[category]
    ? 'feature:' + category + ':' + entry.feature.key : '';
  return (!onlyIssues || entry.level === 'error' || entry.level === 'warn') &&
    (logSource === 'all' || sourceKey(entry.account) === logSource) &&
    (logCategory === 'all' || logCategory === category || logCategory === feature || journalScopes[logCategory]?.includes(category));
}
function appendLog(entry) {
  if (entry.id || isRoutineJournalRecord(entry) || entry.t <= (logClearances.get(sourceKey(entry.account))?.at ?? 0)) return;
  localJournal.push(entry);
  if (localJournal.length > 16) localJournal.shift();
  if ($('journal-dialog').open && !document.hidden && atJournalHead()) renderJournalPage();
  updateLogSummary();
}

function cancelJournalRead() {
  journalRequest?.abort();
  journalRequest = null;
}
function clearJournalRows() {
  journalDetails.abort();
  journalDetails = new AbortController();
  clear(logEl);
}
function resetJournalPage() {
  cancelJournalRead();
  journalPage = journalFailure = null;
  clearJournalRows();
}
function resetJournalData() {
  resetJournalPage();
  journalContext = '';
  journalLatest = journalTotal = 0;
  journalUpdate++;
  localJournal.length = 0;
  logClearances.clear();
  if (logCategory.startsWith('feature:')) logCategory = 'all';
  syncJournalFeatures([]);
  updateLogSummary();
}
function reloadJournalPage() {
  resetJournalPage();
  if ($('journal-dialog').open) void readJournalPage();
}
function journalQuery() {
  return logSource.startsWith('account:') ? new URLSearchParams({account:logSource.slice('account:'.length)})
    : new URLSearchParams({scope:logSource === 'system' ? 'system' : 'owned'});
}
function atJournalHead() {
  return !journalPage?.before && logEl.scrollTop < 30 && !logEl.querySelector('details[open]');
}
function journalHasUpdates() {
  return journalPage && (journalLatest !== journalPage.latest || journalTotal !== journalPage.total);
}
function maybeReadJournalUpdates() {
  if (!$('journal-dialog').open || document.hidden || consoleSuspended || journalRequest || journalFailure ||
    !journalContext || !atJournalHead() || !journalHasUpdates()) return;
  void readJournalPage({after:journalContext+journalPage.latest});
}
async function readJournalPage({before = null, after = null} = {}) {
  if (!$('journal-dialog').open || document.hidden || consoleSuspended) return;
  cancelJournalRead();
  const request = journalRequest = new AbortController();
  const revision = journalUpdate;
  journalFailure = null;
  const query = journalQuery();
  query.set('category',logCategory);
  if (onlyIssues) query.set('issues','1');
  if (before) query.set('before',before);
  if (after) query.set('after',after);
  updateLogSummary();
  let follow = false;
  try {
    const data = await call('/api/logs?' + query, {signal:request.signal}, {quiet:true});
    if (journalRequest !== request || !$('journal-dialog').open) return;
    if (data.reset || journalContext && journalContext !== data.context) {
      resetJournalData();
      journalContext = data.context;
      void readJournalPage();
      return;
    }
    journalContext = data.context;
    if (revision === journalUpdate || data.latest > journalLatest) {
      journalTotal = data.total;
      journalLatest = data.latest;
    }
    const previous = journalPage;
    // 新日志到达时，已经滚动或展开详情的页面交给「返回最新」。
    if (after && !atJournalHead()) return;
    const floors = new Map(data.oldestBySource);
    const retained = after ? previous.items.filter(entry => entry.id >= (floors.get(entry.account) ?? Infinity)) : [];
    const items = [...data.items, ...retained].slice(0,journalPageSize);
    if (after && items.length < Math.min(journalPageSize,data.matching)) return readJournalPage();
    const nextBefore = after ? (items.length && data.matching > items.length ? data.context + items.at(-1).id : null) : data.nextBefore;
    journalPage = { before, latest:data.latest, total:data.total, matching:data.matching, items, nextBefore,
      older:previous?.older === previous?.nextBefore ? nextBefore : previous?.older ?? nextBefore };
    syncJournalFeatures(data.features);
    if (!after || items.length !== previous.items.length || items.some((row,index) => row !== previous.items[index])) renderJournalPage();
    follow = revision !== journalUpdate && journalHasUpdates();
  } catch (error) {
    if (journalRequest === request && !request.signal.aborted)
      journalFailure = {before, after, message:error.message || '日志读取失败'};
  } finally {
    if (journalRequest === request) {
      journalRequest = null;
      updateLogSummary();
      if (follow) maybeReadJournalUpdates();
    }
  }
}
function renderJournalPage() {
  clearJournalRows();
  const local = journalPage?.before ? [] : localJournal.filter(matchesJournalFilter);
  const available = journalPageSize - local.length;
  const items = journalPage?.items?.slice(0,available) ?? [];
  if (journalPage) journalPage.older = items.length < journalPage.items.length ? journalContext + items.at(-1).id : journalPage.nextBefore;
  for (const entry of [...local.toReversed(), ...items].toReversed()) paintLogEntry(entry);
  logEl.scrollTop = 0;
}
$('log-latest').onclick = () => void readJournalPage();
$('log-older').onclick = () => { if (journalPage?.older) void readJournalPage({before:journalPage.older}); };
$('log-retry').onclick = () => { if (journalFailure) void readJournalPage(journalFailure); };
logEl.addEventListener('scroll', maybeReadJournalUpdates);
function paintLogEntry(entry) {
  const source = sourceKey(entry.account);
  const category = Object.hasOwn(journalCategories, entry.category) ? entry.category : 'system';
  const batch = entry.batch;
  const namedFeature = entry.feature?.label && entry.feature.label !== journalCategories[category] ? entry.feature : null;
  const featureKey = namedFeature ? 'feature:' + category + ':' + namedFeature.key : '';
  const featureLabel = namedFeature
    ? journalFeatureLabels[featureKey] ?? namedFeature.label
    : journalCategoryLabels[category] ?? journalCategories[category];
  const first = logEl.firstElementChild;
  if (batch && first?.dataset.batch === String(batch) && first.dataset.source === source && first.dataset.category === category &&
      first.dataset.feature === featureKey && first.classList.contains(entry.level) && first.logEntries.length < 32) {
    first.logEntries.unshift(entry);
    updateLogRow(first);
  } else {
    const row = el('div', 'row ' + entry.level);
    row.dataset.category = category;
    row.dataset.source = source;
    row.dataset.feature = featureKey;
    row.dataset.featureLabel = featureLabel;
    row.logEntries = [entry];
    if (batch) row.dataset.batch = batch;
    const timestamp = logTime.format(entry.t);
    row.appendChild(el('time', 'ts', timestamp));
    const body = el('div', 'log-body');
    if (entry.account) {
      const title = logLabels.get(source) || entry.accountName || '未命名账号';
      const tag = el('button', 'log-account-tag', title); tag.type = 'button'; tag.title = title;
      tag.onclick = () => { if (logLabels.has(source)) selectJournalSource(source); };
      body.append(tag);
    }
    const feature = el('button', 'log-function', featureLabel);
    feature.type = 'button'; feature.title = featureLabel;
    feature.onclick = () => selectJournalCategory(featureKey || category);
    body.append(feature);
    const levelName = { error: '错误', warn: '提醒' }[entry.level];
    if (levelName) body.appendChild(el('span', 'log-level', levelName));
    body.appendChild(el('span', 'log-message', journalMessage(entry, category)));
    if (entry.hasDetail || entry.detail || batch) {
      const details = el('details', 'log-details');
      details.hidden = !entry.hasDetail && !entry.detail;
      details.append(el('summary', null, batch ? '查看逐次排产' : '查看详情'),
        el('div', 'log-detail-text'));
      details.ontoggle = () => {
        if (details.open) void readJournalDetails(row, details);
        else if (details.isConnected) maybeReadJournalUpdates();
      };
      body.appendChild(details);
    }
    row.appendChild(body);
    logEl.insertBefore(row, first || null);
  }
}
function updateLogRow(row) {
  const entry = row.logEntries[0];
  row.querySelector('time').textContent = logTime.format(entry.t);
  row.querySelector('.log-message').textContent = row.logEntries.length > 1
    ? entry.factory + '：连续安排生产' + entry.product + '，共 ' + row.logEntries.length + ' 次' : journalMessage(entry, row.dataset.category);
  const details = row.querySelector('.log-details');
  if (details) details.hidden = row.logEntries.length < 2 && !entry.hasDetail && !entry.detail;
}
async function readJournalDetails(row, details) {
  if (details.loaded || details.loading || !details.isConnected || document.hidden) return;
  details.loading = true;
  const signal = journalDetails.signal;
  const out = row.querySelector('.log-detail-text');
  const records = row.logEntries;
  const query = journalQuery();
  for (const entry of records) if (entry.id && entry.hasDetail) query.append('id', journalContext+entry.id);
  try {
    const requested = query.has('id');
    if (requested) out.textContent = '正在读取详情…';
    const data = requested ? await call('/api/logs/detail?' + query, {signal}, {quiet:true}) : {items:[]};
    if (signal.aborted || !details.isConnected || requested && data.context !== journalContext) return;
    const byId = new Map(data.items.map(item => [item.id,item]));
    const full = records.map(entry => ({...entry,...byId.get(entry.id)}));
    out.textContent = full.length === 1 ? full[0].detail || full[0].message : full.map(entry =>
      logTime.format(entry.t) + ' ' + entry.message + (entry.detail ? String.fromCharCode(10) + entry.detail : '')).join(String.fromCharCode(10));
    details.loaded = true;
  } catch (error) {
    if (!signal.aborted && details.isConnected) out.textContent = error.message || '日志详情读取失败';
  } finally { details.loading = false; }
}
function clearLogBefore(data) {
  if (!Number.isFinite(data.before) || !Number.isFinite(data.at)) return;
  const sources = new Set(data.scope === 'system' ? ['system'] : (data.accounts ?? (data.account ? [data.account] : [])).map(sourceKey));
  let changed = false;
  for (const source of sources) {
    const previous = logClearances.get(source);
    if (previous && data.before <= previous.before && data.at <= previous.at) continue;
    logClearances.set(source,{before:Math.max(previous?.before ?? 0, data.before),at:Math.max(previous?.at ?? 0,data.at)});
    changed = true;
  }
  if (!changed) return;
  for (let index = localJournal.length - 1; index >= 0; index--) {
    const source = sourceKey(localJournal[index].account);
    if (sources.has(source) && localJournal[index].t <= logClearances.get(source).at) localJournal.splice(index,1);
  }
  journalLatest = 0;
  journalUpdate++;
  if ($('journal-dialog').open && (logSource === 'all' || sources.has(logSource))) reloadJournalPage();
  else updateLogSummary();
}
$('log-clear').onclick = () => {
  const source = logSource;
  const label = source === 'all' ? '我管理的全部账号' : source === 'system' && canClearSystemLogs ? '系统' : logLabels.get(source);
  if (!label || logClearing.has(source)) return;
  const account = source.startsWith('account:') ? source.slice('account:'.length) : null;
  const query = account ? 'account=' + encodeURIComponent(account) : 'scope=' + (source === 'system' ? 'system' : 'owned');
  openConfirm('清空运行日志',[el('p','','清空「'+label+'」的运行日志？')],async ()=>{
    logClearing.add(source); updateLogSummary();
    try {
      const data = await call('/api/logs/clear?' + query, { method:'POST', body:JSON.stringify({confirm:true}) });
      clearLogBefore(account ? {...data,account} : data);
    } finally { logClearing.delete(source); updateLogSummary(); }
  },'确认清空');
};
function reportError(error, context, { notify = true } = {}) {
  if (consoleIdentity.signal.aborted) return;
  const api = context?.startsWith('/api/');
  const action = api ? operationNames[context.split('?')[0]] || '控制台操作' : context;
  const raw = error?.message || String(error);
  const reason = raw === 'Failed to fetch' ? '无法连接本地控制台，请检查控制台是否仍在运行' : raw;
  const message = (action ? action + '失败：' : '') + reason;
  if (!error?.logged) {
    appendLog({ t: Date.now(), level: 'error', message, detail: api ? context + ' · ' + raw : undefined });
    if (error instanceof Error) error.logged = true;
  }
  if (notify && !error?.notified && error?.code !== 'CONSOLE_VERSION_MISMATCH') {
    showFeedback('console-operation-error', message, 'error');
    if (error instanceof Error) error.notified = true;
  }
}
window.addEventListener('unhandledrejection', (event) => { reportError(event.reason); event.preventDefault(); });
for (const [id, filtered] of [['log-all', false], ['log-issues', true]]) {
  $(id).onclick = () => {
    if (onlyIssues === filtered) return;
    onlyIssues = filtered;
    $('journal').classList.toggle('issues', filtered);
    $('log-all').setAttribute('aria-pressed', String(!filtered));
    $('log-issues').setAttribute('aria-pressed', String(filtered));
    reloadJournalPage();
  };
}
let logReconnectTimer = 0;
function stopConsoleLogStream(account = current) {
  clearTimeout(logReconnectTimer); logReconnectTimer = 0;
  if (!stream) return;
  stream.close(); stream = null;
  configGuildShipPreviewSyncLost(account);
}
function retryConsoleLogStream(account) {
  logReconnectTimer = setTimeout(async () => {
    logReconnectTimer = 0;
    const canRetry = () => !stream && current === account && !document.hidden && !consoleSuspended && !consoleIdentity.signal.aborted;
    if (!canRetry()) return;
    const state = await window.systemAuth.check().catch(() => null);
    if (!canRetry() || logReconnectTimer) return;
    if (!state) retryConsoleLogStream(account);
    else if (state.authenticated || !state.enabled) subscribe({ recheck:true });
  }, 3000);
}
function subscribe({ recheck = false } = {}) {
  const account = current;
  stopConsoleLogStream(account);
  if (document.hidden || consoleSuspended || consoleIdentity.signal.aborted) return;
  const query = new URLSearchParams({ scope: 'owned', view:'live' });
  if (account) query.set('account', account);
  const source = new EventSource('/api/events?' + query);
  stream = source;
  let opened = false;
  source.addEventListener('manual-policy', event => { if (stream===source) tabSlots.setPolicy(JSON.parse(event.data)); });
  source.addEventListener('manual-gift', event => {
    if (stream!==source) return;
    const {key,notice}=JSON.parse(event.data);
    void tabSlots.syncGift(key,notice)?.catch(()=>{});
  });
  source.addEventListener('log-context', event => {
    if (stream !== source) return;
    const { context } = JSON.parse(event.data);
    if (!context || journalContext === context) return;
    if (journalContext) resetJournalData();
    journalContext = context;
    if ($('journal-dialog').open && !journalPage && !journalRequest) void readJournalPage();
  });
  source.addEventListener('log-summary', event => {
    if (stream !== source) return;
    const { latest, total } = JSON.parse(event.data);
    if (!Number.isSafeInteger(latest) || latest < 0 || !Number.isSafeInteger(total) || total < 0) return;
    journalLatest = latest; journalTotal = total; journalUpdate++;
    updateLogSummary();
    maybeReadJournalUpdates();
  });
  source.addEventListener('auth-required', () => {
    if (stream !== source) return;
    stopConsoleLogStream(account);
    resetChatView();
    resetJournalData();
    void window.systemAuth.revalidate().then(state => {
      if (account === current && (state.authenticated || !state.enabled)) subscribe();
    }).catch(() => {});
  });
  source.onerror = () => {
    if (stream !== source) return;
    configGuildShipPreviewSyncLost(account);
    void window.systemAuth.check().catch(() => {});
    if (source.readyState === EventSource.CLOSED) {
      stopConsoleLogStream(account);
      retryConsoleLogStream(account);
    }
  };
  source.addEventListener('logs-cleared', event => { if (stream === source) clearLogBefore(JSON.parse(event.data)); });
  source.addEventListener('account-status-changed', () => { if (stream === source) void refreshAccountStatuses(); });
  source.addEventListener('world-updated', () => { if (stream === source && account === current) queueManualWorldRefresh(); });
  source.addEventListener('manual-operation',event => { if (stream === source) receiveManualOperation(JSON.parse(event.data),account); });
  source.addEventListener('settings-changed', () => {
    if (stream !== source || account !== current) return;
    if (configVisible() && !configIsDirty()) void configLoad();
    void refreshLoop();
  });
  source.addEventListener('fleets-changed', () => { if (stream === source && account === current) worldMapRefreshRequested=true; });
  source.addEventListener('open', () => {
    if (stream !== source || account !== current) return;
    syncChatView(true);
    refreshVisibleGiftLibrary();
    if (opened || recheck) {
      void refreshAccountStatuses();
      queueManualWorldRefresh();
      if (configVisible() && !configIsDirty()) void configLoad();
      void refreshLoop();
    }
    opened = true;
  });
  source.addEventListener('gift-library-synced', () => {
    if (stream === source && account === current) refreshVisibleGiftLibrary();
  });
  source.addEventListener('chat-changed', event => {
    if (stream !== source || account !== current) return;
    try {
      const { channels } = JSON.parse(event.data);
      if (!Array.isArray(channels)) return;
      window.cwChatPanel?.changed(channels);
    } catch { /* 忽略无效的刷新事件。 */ }
  });
  source.addEventListener('guild-ship-preview-changed', event => {
    if (stream === source && account === current) configGuildShipPreviewChanged(account, JSON.parse(event.data).revision);
  });
  source.addEventListener('guild-aid-changed', () => {
    if (stream !== source) return;
    clearTimeout(guildRefreshTimer);
    guildRefreshTimer = setTimeout(() => {
      if (account === current && !snapshot.paused && !$('tab-guild').classList.contains('hidden')) {
        void refreshProgression('guild');
      }
    }, 300);
  });
}

// ---- 账号 ------------------------------------------------------------------
let snapshot = { connected: false, state: 'IDLE', busy: null, looping: false };
const disconnected = new Set();
const accountOperations = new Map();
let accountStatusRevision = 0;
let accountStatusRead = null;
let accountListVersion = 0;
let accountListsLoading = 0;

let resourceVersion = null, resourceVersionRequest = null, resourceVersionBusy = false;
function paintResourceVersionControls() {
  const background = resourceVersion?.background;
  const automatic = $('resource-auto-update');
  if (background && isChecked(automatic) !== background.enabled) setTaskSwitch(automatic, background.enabled);
  const disabled = resourceVersionBusy || !background || (!!background.blockedReason && !background.enabled);
  if (automatic.disabled !== disabled) automatic.disabled = disabled;
  const artDisabled = resourceVersionBusy || !resourceVersion?.art || !!resourceVersion.art.busy;
  $('resource-art-sync').disabled = artDisabled || resourceVersion.art.cacheAvailable === false;
  $('resource-art-fetch').disabled = artDisabled;
  $('resource-wxapkg-upload').disabled = resourceVersionBusy;
}
function paintResourceArt(art) {
  const target = $('resource-art-status');
  const rows = [['', art?.generatedAt
    ? '游戏图片 · ' + art.icons + ' 个图标、' + art.pages + ' 张图集'
      + (art.missing ? ' · ' + art.missing + ' 项素材待补' : '') + ' · 同步于 ' + when(art.generatedAt)
    : '游戏图片 · 尚无素材索引']];
  if (art?.busy) rows.push(['dim', '正在同步图片…']);
  if (art?.cacheAvailable === false) rows.push(['dim', '服务器暂无微信缓存，可直接从 CDN 补图。']);
  if (art?.needsConfig) rows.push(['dim', '缺少道具配置，请先同步配置与地图。']);
  const signature = JSON.stringify(rows);
  if (target.resourceVersionSignature === signature) return;
  target.resourceVersionSignature = signature;
  target.replaceChildren(...rows.map(([cls, text]) => el('p', cls, text)));
}
function resourceReadinessRows(readiness) {
  if (!readiness) return [];
  const rows = [];
  const runtime = readiness.runtime;
  if (runtime) {
    const version = ['运行版本', runtime.version, runtime.fingerprint && '页面指纹 ' + runtime.fingerprint,
      runtime.startedAt && '启动于 ' + when(runtime.startedAt)].filter(Boolean);
    rows.push(['', version.join(' · ')]);
    const uiStates = {
      current: ['', '界面产物已核对'],
      stale: ['bad', '界面产物需重建'],
      restart: ['bad', '界面产物待重启生效'],
      missing: ['bad', '界面产物缺失'],
      unverified: ['dim', '界面产物待核对'],
    };
    const [uiClass, label] = uiStates[runtime.uiState] ?? uiStates.unverified;
    rows.push([uiClass, [label, runtime.uiDetail].filter(Boolean).join(' · ')]);
  }
  const states = { ready:['', '就绪'], warning:['bad', '需处理'], unknown:['dim', '待核对'] };
  for (const item of readiness.checks ?? []) {
    const [cls, status] = states[item.status] ?? states.unknown;
    rows.push([cls, [item.label, status, item.detail].filter(Boolean).join(' · ')]);
  }
  return rows;
}
function paintResourceVersion(data) {
  resourceVersion = data;
  paintResourceVersionControls();
  paintResourceArt(data.art);
  const background = data.background;
  const target = $('resource-version-status');
  const sources = { specified: '指定配置文件', managed: '成套同步', local: '项目同步副本', wechat: '微信缓存', unavailable: '未找到可用配置' };
  const rows = [];
  const release = data.release;
  if (release?.error) rows.push(['bad', '官方发布清单暂无法核对 · ' + release.error]);
  else if (release?.version) {
    const state = release.status === 'available' && release.packageBehind ? '待更新微信包'
      : { available:'配置与地图待同步', current:'配置与地图已同步', older:'本机资源版本较新' }[release.status];
    rows.push([release.status === 'available' ? 'bad' : '', '官方 CDN · ' + release.version + ' · ' + state]);
  } else rows.push(['dim', '官方发布 · 尚未检查']);
  if (data.clientUpdate || release?.packageBehind) {
    const notice = data.clientUpdate;
    rows.push(['bad', notice
      ? '游戏服务器通知' + (notice.required ? '需要更新客户端' : '可更新客户端') + (notice.version ? ' · ' + notice.version : '')
      : '官方已知客户端分支 ' + release.appVersion + ' 高于当前主包 ' + release.client.appVersion]);
    rows.push(['dim', '请先上传新版微信的同版主包和协议分包，再同步相关资源。']);
  } else if (release?.client?.source === 'portable') {
    rows.push(['dim', '已读取手动放置的微信主包 · 客户端分支 ' + release.client.appVersion]);
  } else if (release?.version && !release.client) {
    rows.push(['dim', '尚未识别微信主包，仅检查 ' + release.appVersion + ' 分支。可上传同版两包，或将主包放到协议分包旁。']);
  }
  if (release?.checkedAt) rows.push(['dim', '发布清单检查于 ' + when(release.checkedAt)]);
  rows.push(['', '当前配置 · ' + (sources[data.source] || '未同步')
    + (data.source !== 'managed' && data.modifiedAt ? ' · 更新于 ' + when(data.modifiedAt) : '')]);
  const bundle = data.managed;
  rows.push(['', bundle
    ? (data.source === 'managed' ? '当前成套版本 ' : '已保存的成套版本 ') + bundle.version
      + ' · 配置 ' + bundle.configVersion + ' · 地图 ' + bundle.mapVersion + ' · 场景 ' + bundle.scenarios.join('、')
      + ' · 同步于 ' + when(bundle.activatedAt)
    : '尚无成套同步记录']);
  const protocol = data.protocol;
  if (protocol?.error) rows.push(['bad', '本机协议读取失败：' + protocol.error]);
  else if (protocol) rows.push(['', '协议 · ' + protocol.type + (protocol.version == null ? '' : ' v' + protocol.version)
    + ' · ' + protocol.types + ' 个类型' + (protocol.pendingConnections ? ' · ' + protocol.pendingConnections + ' 个连接待重连' : '')]);
  if (data.uploadedWxapkg) rows.push(['dim', '微信包上传于 ' + when(data.uploadedWxapkg.installedAt)
    + (protocol?.type === '指定协议包' ? ' · 当前优先使用指定协议' : '')]);
  const schedule = background.updating ? '正在检查资源版本' : background.blockedReason || (background.active
    ? '每 ' + background.intervalMinutes + ' 分钟检查' + (background.nextCheckAt ? ' · 下次 ' + when(background.nextCheckAt) : '') : '');
  if (schedule) rows.push(['dim', schedule]);
  if (background.settingsError || (background.active && background.error)) {
    rows.push(['bad', background.settingsError || '上次检查失败：' + background.error]);
  }
  const readiness = resourceReadinessRows(data.readiness);
  const signature = JSON.stringify([rows, readiness]);
  if (target.resourceVersionSignature === signature) return;
  target.resourceVersionSignature = signature;
  const content = rows.map(([cls, text]) => el('p', cls, text));
  if (readiness.length) {
    const section = el('section', 'mt-2');
    section.setAttribute('aria-labelledby', 'resource-readiness-title');
    const title = el('h3', 'font-semibold', '首启与升级检查');
    title.id = 'resource-readiness-title';
    section.append(title, ...readiness.map(([cls, text]) => el('p', cls, text)));
    content.push(section);
  }
  target.replaceChildren(...content);
}

async function refreshResourceVersion(action = 'read', quietly = false, form) {
  const check = action === 'check' || action === 'read' && !resourceVersion && !$('general-resource-content').hidden;
  if ($('admin-resource-panel').hidden || resourceVersionBusy ||
      (quietly && resourceVersionRequest && (!check || resourceVersionRequest.check))) return;
  const refresh = $('resource-version-refresh'), update = $('resource-version-sync');
  const automatic = $('resource-auto-update');
  const syncArt = action === 'art' || action === 'art-fetch';
  if (action === 'toggle' && (!resourceVersion || automatic.disabled)) return;
  if (syncArt && (!resourceVersion?.art || resourceVersion.art.busy)) return;
  const request = { check };
  resourceVersionRequest = request;
  if (!quietly) {
    resourceVersionBusy = true;
    refresh.disabled = update.disabled = true;
    paintResourceVersionControls();
    const progress = { check:'正在检查官方发布版本…', sync:'正在同步配置与地图…',
      art:'正在同步本机图片…', 'art-fetch':'正在从 CDN 补图…', package:'正在上传并校验微信包…' };
    showFeedback('resource-version', progress[action] || '');
  }
  try {
    if (action === 'package') {
      paintResourceVersion(await call('/api/resources/wxapkg', { method:'POST', body:form }));
      showFeedback('resource-version', '微信包已更新。刷新版本状态后可同步配置与地图。', 'success');
    } else if (action === 'sync') {
      const { result, resources } = await call('/api/resources/sync', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm: true }),
      });
      paintResourceVersion(resources);
      const summary = result.status === 'updated'
        ? '已同步 ' + result.version + ' · ' + result.tables + ' 张配置表、' + result.maps + ' 张地图'
        : '配置与地图已是 ' + result.version + ' · 共 ' + result.maps + ' 张地图';
      showFeedback('resource-version', summary + (resources.source === 'specified' ? ' · 当前仍使用指定配置文件' : ''), 'success');
    } else if (syncArt) {
      const { result, resources } = await call('/api/resources/art-sync', {
        method:'POST', headers:{ 'content-type':'application/json' },
        body:JSON.stringify({ confirm:true, fetchMissing:action === 'art-fetch' }),
      });
      paintResourceVersion(resources);
      const summary = result.missing ? '图片索引已更新，仍有 ' + result.missing + ' 项素材待补。' : '图片同步完成。';
      showFeedback('resource-version', summary + '刷新控制台查看新图片。', result.missing ? 'warning' : 'success');
    } else if (action === 'toggle') {
      paintResourceVersion(await call('/api/resources/auto-update', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirm: true, enabled: !resourceVersion.background.enabled }),
      }));
      showFeedback('resource-version', resourceVersion.background.enabled ? '已开启资源自动更新' : '已关闭资源自动更新', 'success');
    } else {
      const data = await call(action === 'check' ? '/api/resources?check=1&release=1' : check ? '/api/resources?check=1' : '/api/resources');
      if (request !== resourceVersionRequest || $('admin-resource-panel').hidden) return;
      paintResourceVersion(data);
      if (!quietly) showFeedback('resource-version', data.release?.error
        ? '本机状态已刷新，官方版本暂无法核对' : '版本状态已刷新', data.release?.error ? 'warning' : 'success');
    }
  } catch (error) {
    if (!quietly) showFeedback('resource-version', (action === 'sync' ? '同步失败，继续使用原资源。' : '') + error.message, 'error');
  } finally {
    if (request === resourceVersionRequest) resourceVersionRequest = null;
    if (!quietly) {
      resourceVersionBusy = false;
      refresh.disabled = update.disabled = false;
      paintResourceVersionControls();
    }
  }
}
$('resource-version-refresh').onclick = () => void refreshResourceVersion('check');
$('resource-wxapkg-upload').onclick = () => {
  const files = $('resource-wxapkg-files');
  files.value = '';
  files.click();
};
$('resource-wxapkg-files').onchange = event => {
  const chosen = Array.from(event.target.files || []);
  const main = chosen.find(file => file.name === '__APP__.wxapkg');
  const protocol = chosen.find(file => file.name === '_src_chunks_.wxapkg');
  if (chosen.length !== 2 || !main || !protocol) {
    if (chosen.length) showFeedback('resource-version', '请选择同版主包和协议分包各一份。', 'error');
    return;
  }
  const form = new FormData();
  form.append('main', main);
  form.append('protocol', protocol);
  void refreshResourceVersion('package', false, form);
};
$('resource-version-sync').onclick = () => void refreshResourceVersion('sync');
$('resource-auto-update').onclick = () => void refreshResourceVersion('toggle');
$('resource-art-sync').onclick = () => void refreshResourceVersion('art');
$('resource-art-fetch').onclick = () => void refreshResourceVersion('art-fetch');
setInterval(() => {
  if (!document.hidden && !$('tab-general').classList.contains('hidden') && !$('general-system').hidden &&
      !$('general-resource-content').hidden &&
      (resourceVersion?.background.active || resourceVersion?.background.updating || resourceVersion?.art?.busy)) {
    void refreshResourceVersion('read', true);
  }
}, 5000);

let accountDetailsOwner=null,credentialVersion=0,accountRole=null;
let accountMonthCardView = null;
function accountOptionStatus(id, status = {}) {
  const operation = accountOperations.get(id);
  if (operation) return operation;
  if (status.paused) return '已暂停 · 可自行上号';
  if (status.reconnect?.pending) {
    if (!Number.isFinite(status.reconnect.nextAt)) return '自动重连中';
    return '重连倒计时 ' + Math.max(0, Math.ceil((status.reconnect.nextAt - Date.now()) / 1000)) + ' 秒';
  }
  if (status.connecting || status.state === 'CONNECTING') return '连接中';
  if (status.loginBlocked) return '异地登录 · 等待恢复';
  return status.connected ? '已连接' : '未连接';
}

function accountDisplayName(account) {
  return account?.label || account?.lastSeen?.nickname || account?.title || '';
}

function renderAccountOptions() {
  const box = $('account');
  const choices = accounts.length ? accounts.map(row => {
    const title = accountDisplayName(row);
    const state = accountOptionStatus(row.id, row.id === current ? snapshot : row.status);
    return [row.id, title + '（' + (row.id === current ? '当前 · ' : '') + state + '）'];
  }) : [['', '没有账号']];
  if (box.options.length !== choices.length || choices.some(([id], i) => box.options[i]?.value !== id)) {
    box.replaceChildren(...choices.map(([id, label]) => new Option(label, id)));
  } else choices.forEach(([, label], i) => {
    if (box.options[i].text !== label) box.options[i].text = label;
  });
  box.disabled = !accounts.length;
  if (box.value !== (current || '')) box.value = current || '';
  box.title = box.selectedOptions[0]?.text || '选择账号并查看状态';
}

function updateAccountStatus(account, status) {
  accountStatusRevision++;
  const row = accounts.find(item => item.id === account);
  if (row) row.status = status;
  if (account === current) snapshot = status;
}

function refreshAccountStatuses() {
  if (document.hidden || !accounts.length || accountListsLoading || accountStatusRead) return accountStatusRead;
  const revision = accountStatusRevision;
  accountStatusRead = call('/api/accounts?view=status').then(data => {
    if (revision !== accountStatusRevision) return;
    const statuses = new Map(data.accounts.map(({id,status})=>[id,status]));
    let changed = false;
    let expeditionChanged = false;
    for (const row of accounts) {
      const status = statuses.get(row.id);
      const previous = row.id === current ? snapshot : row.status;
      if (!status || accountOperations.has(row.id) || JSON.stringify(status) === JSON.stringify(previous)) continue;
      if (row.id === current && (status.roleLevel !== previous?.roleLevel || status.connected !== previous?.connected
        || status.paused !== previous?.paused)) expeditionChanged = true;
      updateAccountStatus(row.id, status);
      if (status.connected) disconnected.delete(row.id);
      changed = true;
    }
    if (changed) renderAccountSelect();
    if (expeditionChanged) refreshExpeditionWorkbench();
  }).catch(() => { /* call 已记录错误。 */ }).finally(() => { accountStatusRead = null; });
  return accountStatusRead;
}

function paintManagementButton(button, id) {
  const account = accounts.find(row => row.id === id);
  const status = (id === current ? snapshot : account?.status) ?? {};
  const operation = accountOperations.get(id);
  const switchRole = account?.hasSiblingRoles && !status.looping;
  const title = switchRole ? '切换并托管' : status.paused ? '恢复托管' : status.looping ? '暂停托管' : '开始挂机';
  const label = operation || (status.loopStopping ? '暂停中…' : title);
  const hint = switchRole ? '暂停同一登录账号的其他角色后接续托管' : status.paused ? '退出游戏后，恢复持续托管' : status.looping
    ? '停止托管并断开游戏连接，方便自行上号' : '按此账号保存的间隔持续托管';
  button.disabled = !account || !!operation || !!status.loopStopping;
  if (button.dataset.accountManagement) {
    button.dataset.managementAction = status.looping || status.loopStopping ? 'pause' : 'play';
    button.setAttribute('aria-label', label + ' · ' + (account?.label || account?.lastSeen?.nickname || account?.title || '账号'));
    button.title = label + ' · ' + hint;
  } else {
    button.textContent = label;
    button.title = hint;
  }
}

function paintAccountCardStatus() {
  const cards = $('accounts');
  for (const button of cards.querySelectorAll('[data-account-management]')) {
    paintManagementButton(button, button.dataset.accountManagement);
  }
  for (const indicator of cards.querySelectorAll('[data-account-presence]')) {
    const id = indicator.dataset.accountPresence;
    const connected = (id === current ? snapshot : accounts.find(row => row.id === id)?.status)?.connected;
    const label = connected === true ? '已连接' : connected === false ? '未连接' : '连接状态待同步';
    indicator.dataset.state = connected === true ? 'online' : connected === false ? 'offline' : 'unknown';
    if (indicator.title !== label) {
      indicator.title = label;
      indicator.setAttribute('aria-label', label);
    }
  }
}

function renderAccountSelect() {
  if (dailyAccount !== current || snapshot.paused || disconnected.has(current)) {
    dailyAccount = current; dailyVersion++;
    clear($('dailies-table'));
    $('dailies-hint').textContent = snapshot.paused ? '账号已暂停' : '点击探测查看当前日常';
  }
  renderAccountOptions();
  if(accountDetailsOwner!==current){
    accountDetailsOwner=current;credentialVersion++;
    accountRole=null;
    accountMonthCardView=null;
    clear($('cred'));clear($('worlds'));dismissFeedback('account-world');$('world-input').value='';
    $('who').textContent=current?'等待连接':'未选择账号';
    $('cred-show').disabled=!current;
    renderAccounts();
  }
  if(activityStatsOwner!==null&&activityStatsOwner!==current)resetActivityStatistics();
  if(leagueOrderOwner!==null&&leagueOrderOwner!==current)resetLeagueOrder();
  if(shopCatalogOwner!==null&&shopCatalogOwner!==current)resetShopCatalog();
  if(worldMapOwner!==null&&worldMapOwner!==current)resetWorldMap();
  syncChipMineOverview();
  appointmentsAccountChanged();
  paintManagementButton($('account-pause'), current);
  paintAccountCardStatus();
  void refreshAccountMonthCards();
  if (dailyResourceOwner !== current) void refreshDailyResourceStats();
  if (!$('tab-activity-hub').classList.contains('hidden')) paintActivityHub();
  syncChatView();
  syncGearWarehouse();
  homelandPanel.accountChanged();
}

async function loadAccounts(reload) {
  const version = ++accountListVersion;
  const revision = ++accountStatusRevision;
  accountListsLoading++;
  let data;
  try { data = await call('/api/accounts'); }
  finally { accountListsLoading--; }
  if (version !== accountListVersion) return;
  if (revision !== accountStatusRevision) {
    for (const row of data.accounts) {
      const status = row.id === current ? snapshot : accounts.find(item => item.id === row.id)?.status;
      if (status) row.status = status;
    }
  }
  accountStatusRevision++;
  const previous = current;
  accounts = data.accounts;
  pendingAccounts = data.pendingAccounts ?? [];
  for (const id of parkedConfigDrafts.keys()) if (!accounts.some(account => account.id === id)) parkedConfigDrafts.delete(id);
  syncJournalAccounts();
  if (!current && data.activeId) selectConsoleAccount(data.activeId);
  if (current && !accounts.some((a) => a.id === current)) selectConsoleAccount(data.activeId);
  snapshot = accounts.find(a => a.id === current)?.status ?? {};
  renderAccountSelect();
  if (previous !== current || reload) refreshProgression();
  if (previous !== current) {
    for (const [id,operation] of manualOperations) if (operation.account !== current) dismissFeedback('manual-'+id);
    refreshManualWorld();
  }
  if (previous !== current) { refreshSeasonView(); refreshExpeditionWorkbench(); }
  if (previous !== current) {configAccountChanged();giftAccountChanged();snapAccountChanged();lineupAccountChanged();resetProductionPreview();}
  if (previous !== current && !$('tab-activity-hub').classList.contains('hidden')) void syncMenuActivities();
  if (reload) {
    subscribe();
    if (menuRoutes.get(location.hash)?.[0] !== 'general') refreshOverview();
  }
}

$('account').onchange = async () => {
  if (!configMayChangeAccount($('account').value)) { $('account').value = current || ''; return; }
  const account = $('account').value;
  selectConsoleAccount(account);
  accountStatusRevision++;
  giftAccountChanged();
  snapAccountChanged();
  configAccountChanged();
  lineupAccountChanged();
  resetProductionPreview();
  snapshot = accounts.find(a => a.id === current)?.status ?? {};
  renderAccountSelect();
  if (!$('tab-activity-hub').classList.contains('hidden')) void syncMenuActivities();
  refreshProgression();
  refreshManualWorld();
  refreshWeekOrder();
  refreshSeasonView();
  refreshStages();
  refreshExpeditionWorkbench();
  refreshLoop();
  await call('/api/accounts/active', { method: 'POST', body: JSON.stringify({ confirm: true, id: account }) });
  if (account !== current) return;
  subscribe();
  refreshOverview();
  void refreshAccountStatuses();
};
$('account').addEventListener('focus', refreshAccountStatuses);
$('account').addEventListener('pointerdown', refreshAccountStatuses);
$('account').addEventListener('keydown', event => {
  if (['ArrowUp', 'ArrowDown', 'Enter', ' ', 'F4'].includes(event.key)) void refreshAccountStatuses();
});

function beginAccountOperation(account, label) {
  if (!account || accountOperations.has(account)) return false;
  accountOperations.set(account, label);
  accountStatusRevision++;
  renderAccountSelect();
  return true;
}

function endAccountOperation(account) {
  accountOperations.delete(account);
  accountStatusRevision++;
  renderAccountSelect();
  void refreshAccountStatuses();
}

async function changeAccountManagement(account) {
  const row = accounts.find(item => item.id === account);
  if (!row) return;
  const currentStatus = (account === current ? snapshot : row.status) ?? {};
  const paused = !currentStatus.paused && !!currentStatus.looping;
  if (currentStatus.loopStopping || !beginAccountOperation(account, paused ? '暂停中' : currentStatus.paused ? '恢复中' : '启动中')) return;
  try {
    const status = await call('/api/accounts/pause?account=' + encodeURIComponent(account), {
      method: 'POST', body: JSON.stringify({ paused, start: !paused, confirm: true, ...(!paused && row.hasSiblingRoles ? { switchRole:true } : {}) }),
    });
    updateAccountStatus(account, status);
    if (!status.paused) disconnected.delete(account);
    if (current !== account) return;
    if (status.looping && !status.paused) await syncContinuousSettings(account);
    if (current !== account) return;
    refreshProgression();
    refreshManualWorld();
    refreshOverview();
    refreshLoop();
    refreshWeekOrder();
  } catch { /* call 已记录错误。 */ }
  finally { endAccountOperation(account); }
}
$('account-pause').onclick = () => changeAccountManagement(current);

// ---- 总览 ------------------------------------------------------------------
function accountMonthCardScope() {
  const world = accounts.find(account => account.id === current)?.lastSeen?.worldId;
  return JSON.stringify([current, accountRole?.id, accountRole?.worldId, world]);
}

function paintAccountMonthCards() {
  const box = $('who');
  const view = accountMonthCardView?.key === accountMonthCardScope() ? accountMonthCardView : null;
  for (const [type, label] of [['普通月卡', '小月卡'], ['高级月卡', '大月卡'], [null, '免广告权益']]) {
    let value = box.querySelector('[data-account-month-card="' + label + '"]');
    if (!value) {
      const item = el('div', 'item');
      value = el('span', 'v');
      value.dataset.accountMonthCard = label;
      value.setAttribute('aria-live', 'polite');
      item.append(el('span', 'k', label), value);
      box.append(item);
    }
    if (!type) {
      value.textContent = view?.adPrivilege === true ? '有'
        : view?.adPrivilege === false ? '无' : view?.loading ? '核对中…' : '待核对';
      value.title = '按角色 VIP 和首充状态核对。持有权益不代表此渠道能自动领取广告奖励。';
      continue;
    }
    const card = view?.cards?.find(row => row.name === type);
    if (card?.state === 'active' && card.endTime === -1) value.textContent = '已开通 · 永久有效';
    else if (card?.state === 'active' || card?.state === 'expired') {
      const date = new Date(card.endTime * 1000);
      const end = Number.isFinite(card.endTime) && card.endTime > 0 && !Number.isNaN(date.getTime())
        ? date.toLocaleString('zh-CN', { timeZone:'Asia/Shanghai', hour12:false, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }) : '';
      value.textContent = card.state === 'active' ? '已开通' + (end ? ' · ' + end + ' 到期' : '')
        : '已过期' + (end ? ' · ' + end : '');
    } else value.textContent = card?.state === 'inactive' ? '未开通' : view?.loading ? '核对中…' : '待核对';
  }
}

async function refreshAccountMonthCards() {
  if (!current || !$('account-details').open || $('tab-account').classList.contains('hidden')) return;
  if (!snapshot.connected || snapshot.paused || snapshot.loginBlocked) {
    accountMonthCardView = null;
    paintAccountMonthCards();
    return;
  }
  const key = accountMonthCardScope();
  if (accountMonthCardView?.key === key) return;
  const view = { key, loading:true, cards:null };
  accountMonthCardView = view;
  paintAccountMonthCards();
  try {
    const data = await call('/api/accounts/month-cards?account=' + encodeURIComponent(current), undefined, { quiet:true });
    view.cards = data.cards;
    view.adPrivilege = data.adPrivilege;
  } catch { /* 保留「待核对」。 */ }
  finally {
    view.loading = false;
    if (accountMonthCardView === view && accountMonthCardScope() === key) paintAccountMonthCards();
  }
}

$('account-details').ontoggle = () => {
  if ($('account-details').open) void refreshAccountMonthCards();
  else accountMonthCardView = null;
};

function renderWho(role, title, connected) {
  const box = clear($('who'));
  const items = [
    ...(role.nickname && role.nickname !== title ? [['角色', role.nickname]] : []),
    ['等级', role.level == null ? '-' : String(role.level)],
    ['战力', fmt(role.power)],
    ['区服', role.worldId == null ? '-' : (role.worldName ? role.worldName + '（' + role.worldId + '）' : String(role.worldId))],
    ['状态', connected ? '已连接' : '未连接'],
  ];
  for (const [k, v] of items) {
    const cellBox = el('div', 'item');
    cellBox.appendChild(el('span', 'k', k));
    cellBox.appendChild(el('span', 'v', v));
    box.appendChild(cellBox);
  }
  paintAccountMonthCards();
}

function renderOverview(data) {
  accountRole = data.player ?? null;
  syncChipMineOverview();
  renderWho(accountRole ?? {}, accounts.find(account => account.id === current)?.title ?? data.account?.title, data.status?.connected);
  void refreshAccountMonthCards();
}

let overviewPending = false;
async function refreshOverview() {
  if (overviewPending===current || !current || snapshot.paused || snapshot.loginBlocked || disconnected.has(current) || document.hidden || ($('tab-overview').classList.contains('hidden')&&$('tab-heroes').classList.contains('hidden')&&$('tab-account').classList.contains('hidden'))) return;
  const account = current;
  const statusRevision = accountStatusRevision;
  overviewPending = account;
  try {
    const data = await call('/api/overview');
    if (account !== current || snapshot.paused || disconnected.has(account)) return;
    if (statusRevision === accountStatusRevision) updateAccountStatus(account, data.status);
    else data.status = snapshot;
    renderAccountSelect();
    renderOverview(data);
    if(!$('tab-overview').classList.contains('hidden'))void refreshActivityRanks();
    if(!$('tab-overview').classList.contains('hidden'))void refreshActivityStatistics();
    if(!$('tab-overview').classList.contains('hidden'))maybeRefreshWorldMap();
  } catch (error) {
    reportError(error, '刷新总览', { notify:false });
  } finally { if(overviewPending===account)overviewPending=false; }
}


// ---- 挂机 ------------------------------------------------------------------
const HERO_STATUS = { ready: '可做', done: '已完成', blocked: '不可做' };

let stageVersion = 0;
let stageAccount = null;
let stageSelection = null;
let stagePreferencesReady = false;
let stageData = null;
let stageCommandPending = null;

function ensureStageChallengeLineupsHost() {
  let host = $('stage-challenge-lineups');
  if (host) return host;
  const oldSelect = $('stage-challenge-lineup');
  if (!oldSelect) return null;
  host = document.createElement('div');
  host.id = 'stage-challenge-lineups';
  host.setAttribute('aria-label', '主线挑战阵容');
  host.style.cssText = 'width:100%;max-width:100%;box-sizing:border-box;';
  const label = oldSelect.closest('label');
  if (label) {
    const wrap = document.createElement('div');
    wrap.className = 'world-boss-fleet-picker';
    wrap.style.cssText = 'width:100%;max-width:100%;box-sizing:border-box;min-width:0;';
    wrap.append(host);
    label.replaceWith(wrap);
  } else {
    oldSelect.replaceWith(host);
  }
  return host;
}
function stagePreferences() {
  const host = ensureStageChallengeLineupsHost();
  const ids = Array.isArray(host?.selectedIds) ? host.selectedIds : [];
  return {
    maxFailures: Number($('stage-failures').value),
    lineupPresetId: ids[0] ?? '',
    lineupPresetIds: ids,
  };
}
function updateStageCommands() {
  const selected = stageAccount === current && stageSelection === consoleAccountSelection.signal;
  const data = selected && stagePreferencesReady ? stageData : null;
  const pending = stageCommandPending === consoleAccountSelection.signal;
  const waitingPrefs = ($('stage-challenge-lineups')?.savedPreferenceIds?.length ?? 0) > 0;
  $('stage-start').disabled = !data || pending || Boolean(data.running || data.automaticBusy || data.formationSaving) || waitingPrefs;
  $('stage-stop').disabled = !data?.running || pending || Boolean(data.stopping);
}
function renderStages(data) {
  if (stageAccount !== current || stageSelection !== consoleAccountSelection.signal) return;
  stageData = data;
  const host = ensureStageChallengeLineupsHost();
  $('stage-failures').min = '0';
  $('stage-failures').disabled = data.running;
  if (host) {
    const nextDisabled = String(Boolean(data.running || data.automaticBusy));
    if (host.dataset.disabled !== nextDisabled) {
      host.dataset.disabled = nextDisabled;
      if (typeof renderStageChallengeLineups === 'function') renderStageChallengeLineups();
    }
  }
  if (data.running) {
    $('stage-failures').value = data.maxFailures;
  }
  const next = data.next;
  const nextText = next ? '下一关 ' + next.stage + ' · 参考战力 ' + (next.power == null ? '未同步' : fmt(next.power)) : '下一关未同步';
  if ($('stage-next').textContent !== nextText) $('stage-next').textContent = nextText;
  const status = compactChallengeStatus(data, { runningLabel:'推关中', showStage:true });
  if ($('stage-view').textContent !== status) $('stage-view').textContent = status;
  updateStageCommands();
}
async function refreshStages() {
  if(document.hidden)return;
  if ($('tab-stages').classList.contains('hidden')) return;
  const version = ++stageVersion;
  const account = current;
  const selection = consoleAccountSelection.signal;
  if (stageAccount !== account || stageSelection !== selection) {
    stageAccount = account;
    stageSelection = selection;
    stageData = null;
    stagePreferencesReady = false;
    $('stage-failures').value = 3;
    $('stage-failures').disabled = true;
    const host = ensureStageChallengeLineupsHost();
    if (host) {
      host.selectedIds = [];
      delete host.savedPreferenceIds;
      host.dataset.disabled = 'true';
      if (typeof renderStageChallengeLineups === 'function') renderStageChallengeLineups();
    }
    updateStageCommands();
    $('stage-view').textContent = '正在读取状态';
    $('stage-next').textContent = '下一关未同步';
  }
  if (!account) { $('stage-view').textContent = '请先选择账号'; return; }
  try {
    const data = await call('/api/stages');
    if (selection.aborted || current !== account || stageVersion !== version) return;
    setExpeditionAccess(account, data.expeditionRequiredLevel);
    if (!stagePreferencesReady) {
      stagePreferencesReady = true;
      $('stage-failures').value = data.manualPreferences?.maxFailures ?? 3;
      const host = ensureStageChallengeLineupsHost();
      if (host) {
        const savedList = Array.isArray(data.manualPreferences?.lineupPresetIds)
          ? data.manualPreferences.lineupPresetIds
          : (data.manualPreferences?.lineupPresetId ? [data.manualPreferences.lineupPresetId] : []);
        if (savedList.length) host.savedPreferenceIds = savedList;
        else delete host.savedPreferenceIds;
        host.selectedIds = [...savedList];
        if (typeof renderStageChallengeLineups === 'function') renderStageChallengeLineups();
      }
    }
    renderStages(data);
  } catch (error) {
    if (!selection.aborted && current === account && stageVersion === version) reportError(error, undefined, { notify:false });
  }
}
async function stageCommand(start) {
  const account = current;
  const selection = consoleAccountSelection.signal;
  if (!account || stageSelection !== selection || $(start ? 'stage-start' : 'stage-stop').disabled) return;
  const prefs = stagePreferences();
  if (start && (!Number.isSafeInteger(prefs.maxFailures) || prefs.maxFailures < 0)) {
    reportError(new Error('失败上限请输入非负整数，0 不限'), '主线推关');
    return;
  }
  ++stageVersion;
  stageCommandPending = selection;
  updateStageCommands();
  try {
    const data = await call('/api/stages/' + (start ? 'start' : 'stop'), {
      method: 'POST', body: JSON.stringify({ confirm: true, ...prefs }),
    });
    if (!selection.aborted && account === current) {
      ++stageVersion;
      renderStages(data);
    }
  } catch (error) {
    if (!selection.aborted && account === current) reportError(error);
  } finally {
    if (stageCommandPending === selection) stageCommandPending = null;
    if (!selection.aborted && account === current) {
      updateStageCommands();
      refreshStages();
    }
  }
}
ensureStageChallengeLineupsHost();
$('stage-start').onclick = () => stageCommand(true);
$('stage-stop').onclick = () => stageCommand(false);

let loopVersion = 0;
let loopAccount = null;
let renderedLoopState = null;
const savingTasks = new Set();
let loopSettingsRevision = null;
function selectIdleGroup(value) {
  document.querySelector('[aria-label="挂机设置分组"]').hidden=false;
  $('idle-search').value='';$('idle-filter').value='all';
  document.querySelectorAll('[data-idle-group]').forEach(tab=>tab.setAttribute('aria-selected',String(tab.dataset.idleGroup===String(value))));
  document.querySelectorAll('[data-idle-panel]').forEach(panel=>panel.hidden=panel.dataset.idlePanel!==String(value));
  filterIdleControls();
}
for(const button of document.querySelectorAll('[data-idle-group]')) {
  button.onclick=()=>selectIdleGroup(button.dataset.idleGroup);
  button.onkeydown=event=>{
    const buttons=[...document.querySelectorAll('[data-idle-group]')],at=buttons.indexOf(button);
    const next=event.key==='ArrowRight'?(at+1)%buttons.length:event.key==='ArrowLeft'?(at+buttons.length-1)%buttons.length:event.key==='Home'?0:event.key==='End'?buttons.length-1:null;
    if (next !== null) {
      event.preventDefault();
      const target = buttons[next];
      target.click();
      target.focus({ preventScroll:true });
      configRevealTab(target);
    }
  };
}
const controlInputs = [...document.querySelectorAll('[data-auto-task]')];
const mapControlInputs = controlInputs.filter(input => input.dataset.mapSetting !== undefined);
const taskInputs = controlInputs.filter(input => input.closest('.task-setting'));
const savingMapControl = account => mapControlInputs.some(input => savingTasks.has(account + ':' + input.dataset.autoTask));
function setTaskSwitch(input, enabled) {
  input.setAttribute('aria-checked', String(enabled));
  input.dataset.state = enabled ? 'checked' : 'unchecked';
  input.querySelector('[data-slot=switch-thumb]').dataset.state = input.dataset.state;
}
const pirateAdvanceErrors=new Map();
const pirateAdvanceOptionReads=new Set();
function renderPirateAdvance(data) {
  if(!data)return;
  const start=$('pirate-advance-start'), blocked=snapshot.paused ? '账号已暂停，请先恢复托管' : data.manualBlock;
  start.disabled=!current || data.running || !!blocked || pirateAdvanceOptionReads.has(current);
  start.title=blocked || '';
  $('pirate-advance-stop').disabled=!data.running || data.stopping || data.source === 'loop';
  const ended=data.source==='loop'&&!data.running;
  const status=data.stopping?'正在停止':ended?'上次随挂机推进已结束':data.running?(data.source==='loop'?'随挂机推进中':'手动推进中'):'未运行';
  const auto=data.autoWaiting?'随挂机推进 · '+data.autoReason:'';
  const detail=[status,data.target,'本次已首杀 '+data.wins+' 级 · 已用汽油 '+data.spent,pirateAdvanceErrors.get(current)||data.reason].filter(Boolean).join(' · ');
  $('pirate-advance-state').textContent=data.source==='manual'?detail+(auto?' · '+auto:''):auto||detail;
}
async function chooseManualPirateAdvance() {
  const account=current, start=$('pirate-advance-start');
  if(!account||start.disabled||$('modal').open||pirateAdvanceOptionReads.has(account))return;
  pirateAdvanceOptionReads.add(account);start.disabled=true;
  try{
    const data=await call('/api/pirates/advance/options');
    if(account!==current||snapshot.paused||$('modal').open)return;
    const picker=el('fieldset','world-city-fleet-picker');
    picker.append(el('legend','','选择舰队'));
    for(const fleet of data.fleets){
      const row=el('label'), check=el('input'), text=el('span','',fleet.name+' · 耐久 '+fmt(fleet.durability)+'/'+fmt(fleet.maxDura));
      check.type='checkbox';check.value=fleet.buildingId;check.disabled=!!fleet.reason;
      if(fleet.reason)text.append(el('span','dim',fleet.reason));
      row.append(check,text);picker.append(row);
    }
    const type=el('select','config-select');type.id='manual-pirate-type';
    type.add(new Option('全部类型',''));
    for(const [value,name] of data.types)type.add(new Option(name,value));
    const level=el('input','w-20');level.id='manual-pirate-level';level.type='number';level.min='0';level.max='1000';level.value='0';
    const budget=el('input','w-20');budget.id='manual-pirate-budget';budget.type='number';budget.min='0';budget.max='1000000000';budget.value='0';
    const settings=el('div','bar manual-pirate-options');
    for(const [text,input] of [['海盗类型',type],['等级上限',level],['汽油上限',budget]]){
      const label=el('label','',text);label.htmlFor=input.id;label.append(input);settings.append(label);
    }
    const cost=data.quote?.cost;
    const summary=el('p','dim',cost==null?'单队汽油费用待同步':'每次派一队，预计汽油 '+fmt(cost)+' · 当前可用 '+fmt(data.availableFuel));
    const status=el('p','dim');
    const fleetIds=()=>[...picker.querySelectorAll('input:checked')].map(input=>input.value);
    const update=()=>{
      const cap=Number(budget.value), reason=data.reason||(!data.fleets.some(f=>!f.reason)?'当前没有可用舰队'
        :data.availableFuel<cost?'当前可用汽油不足':cap>0&&cap<cost?'本次上限低于一队出征费用':'');
      status.textContent=reason||'等级和汽油上限填 0 表示不限';
      $('m-ok').disabled=!data.quote||!!reason||!fleetIds().length||!level.checkValidity()||!budget.checkValidity();
    };
    openConfirm('手动连续推进海盗首杀',[summary,picker,settings,status],()=>{
      if(account!==current||snapshot.paused)return;
      return pirateAdvanceCommand(true,{quote:data.quote,fleetIds:fleetIds(),types:type.value?[type.value]:[],
        maxLevel:Number(level.value),fuelBudget:Number(budget.value)});
    },'开始推进');
    picker.onchange=update;settings.oninput=update;update();
  }catch(error){if(account===current)reportError(error);}
  finally{pirateAdvanceOptionReads.delete(account);if(account===current)void refreshLoop();}
}
async function pirateAdvanceCommand(start, payload = {}) {
  const account=current;
  pirateAdvanceErrors.delete(account);
  $('pirate-advance-start').disabled=$('pirate-advance-stop').disabled=true;
  try{const data=await call('/api/pirates/advance/'+(start?'start':'stop'),{method:'POST',body:JSON.stringify({...payload,confirm:true})});if(account===current)renderPirateAdvance(data);}
  catch(error){if(account===current){pirateAdvanceErrors.set(account,error.message);$('pirate-advance-state').textContent='未启动：'+error.message;reportError(error);}}
  finally{if(account===current)refreshLoop();}
}
$('pirate-advance-start').onclick=chooseManualPirateAdvance;
$('pirate-advance-stop').onclick=()=>pirateAdvanceCommand(false);
let overviewLoopData=null,overviewLoopOwner=null,overviewRenderKey="";
function compactOverviewText(text){
 return String(text||'—').replaceAll('本次连接尚无检查结果','待检查').replaceAll('尚未同步当前条件','待同步')
   .replaceAll('当前没有可读取的万吨货轮','暂无万吨货轮').replaceAll('当前不在服务器','未到')
   .replaceAll('受总控限制：','受限：').replaceAll('当前没有新的联盟福利礼包','暂无联盟福利礼包');
}
function overviewConditionCell(task, opened){
 const text=compactOverviewText(task.condition||task.observation?.text||'待同步');
 const ids=new Set(),other=[];
 for(const part of text.split('；')){
  const reason=part.trim();
  const match=/^活动 ([0-9]+) 尚未同步到有效开放窗口$/.exec(reason);
  if(match)ids.add(match[1]);
  else if(reason)other.push(reason);
 }
 if(ids.size<2)return text;
 const details=el('details','overview-condition-details');
 details.dataset.conditionKey=task.key;details.open=opened.has(task.key);
 details.append(el('summary','',ids.size+' 项待同步'),el('div','dim','开放时间待同步 · 活动编号 '+[...ids].join('、')));
 const content=el('div');content.append(details);
 if(other.length)content.append(el('div','',other.join('；')));
 return content;
}
function renderAutomationOverview(data){
 const sameAccount=overviewLoopOwner===current;
 overviewLoopData=data;overviewLoopOwner=current;
 const root=$('overview-task-groups'),existing=[...root.querySelectorAll('details[data-group]')];
 const opened=new Set(sameAccount?existing.filter(d=>d.open).map(d=>d.dataset.group):[]);
 const query=$('overview-task-search').value.trim().toLowerCase(),mode=$('overview-task-filter').value;
 const issue=t=>t.enabled&&(t.blockedBy?.length||['error','pending'].includes(t.observation?.state));
 const configGroupsById = new Map(configGroups.map(group => [group.id, group]));
 const configTargets = new Map(configGroups.flatMap(group => group.fields.map(field => [field.key, group.id])));
 const scheduleTargets = new Map();
 for (const task of data.tasks ?? []) {
  const [id,title] = configScheduleDestinations[configScheduleTaskGroup(task)] ?? ['daily-other','其他项目'];
  if (!configGroupsById.has(id)) configGroupsById.set(id,{id,title,category:'daily'});
  scheduleTargets.set('schedule.'+task.key,id);
 }
 const controls = (data.controls ?? []).map(control => ({...control,
  target:menuControlTargets[control.key] ?? configTargets.get(control.key) ?? scheduleTargets.get(control.key),
 }));
 const shownControls=controls.map(task=>[task.key,task.target,task.label,task.enabled,task.blockedBy,task.progress,
  task.condition,task.observation?.state,task.observation?.text]);
 const maintenanceState=data.fleetMaintenance;
 const renderKey=JSON.stringify([current,data.running,query,mode,shownControls,
  maintenanceState?.enabled,maintenanceState?.reason,maintenanceState?.rows]);if(renderKey===overviewRenderKey)return;overviewRenderKey=renderKey;
 const filterKey=JSON.stringify([current,query,mode]);
 const previousGroups=root.filterKey===filterKey?new Set(existing.map(s=>s.dataset.group)):new Set();
 root.filterKey=filterKey;
 const expanded=key=>previousGroups.has(key)?opened.has(key):!!query||mode==='issues'||opened.has(key);
 const openedConditions=new Set(sameAccount?Array.from(root.querySelectorAll('details[open][data-condition-key]'),d=>d.dataset.conditionKey):[]);
 const focusedGroup=document.activeElement?.closest('.overview-task-group')?.dataset.group;
 const focusedCondition=document.activeElement?.closest('[data-condition-key]')?.dataset.conditionKey;
 clear(root);
 if(!Array.isArray(data.controls)){clear(root);$('overview-task-summary').textContent='未同步';return;}
 const selected=controls.filter(t=>(mode==='all'||mode==='enabled'&&t.enabled||mode==='issues'&&issue(t))&&(!query||(t.label+' '+(t.observation?.text??'')).toLowerCase().includes(query)));
 $('overview-task-summary').textContent=(data.running?'运行中':'已停止')+' · 已开 '+controls.filter(t=>t.enabled).length+' · 异常/受限 '+controls.filter(issue).length+((query||mode!=='enabled')?' · 筛出 '+selected.length:'');
 const maintenance=data.fleetMaintenance,repairRows=(maintenance?.rows??[]).filter(r=>(!query||('舰队调度 战后维修 '+r.name+' '+r.source+' '+r.condition).toLowerCase().includes(query))&&(mode!=='issues'||['waiting','unknown'].includes(r.state)));
 const maintenanceShown=maintenance&&(mode==='all'||maintenance.enabled)&&(repairRows.length||(!query||'舰队调度 战后维修'.includes(query))&&maintenance.reason);
 const itemsByTarget=new Map();
 for(const item of selected){
  const target=Object.hasOwn(overviewConfigCategories,configGroupsById.get(item.target)?.category)?item.target:null;
  if(!itemsByTarget.has(target))itemsByTarget.set(target,[]);
  itemsByTarget.get(target).push(item);
 }
 function disclosure(parent,key,title,build){
  const section=el('details','overview-task-group');section.dataset.group=key;section.open=expanded(key);
  section.append(el('summary','',title));parent.append(section);
  if(build){
   const showRows=()=>{if(section.open&&section.childElementCount===1)build(section);};
   section.addEventListener('toggle',showRows);showRows();
  }
  return section;
 }
 function controlTable(items){
  return table(['功能','当前进度','当前条件'],items.map(t=>{
   const name=t.target?el('a','inline-link menu-overview-link',t.label):el('span','',t.label);
   if(t.target)name.href='#config-group-'+t.target;
   return [name,compactOverviewText(t.progress),overviewConditionCell(t,openedConditions)];
  }));
 }
 function renderMaintenance(section){
  const link=el('a','inline-link menu-overview-link','舰队调度配置');link.href='#config-group-fleet-dispatch';section.append(link);
  section.append(el('p','dim','沿用城战/巨轮所选舰队和自动维修参数；重复选择按调度优先级取参数。'));
  if(maintenance.reason)section.append(el('p','dim',maintenance.reason));
  if(repairRows.length)section.append(table(['舰队','当前进度','当前条件'],repairRows.map(r=>[r.name+' · '+r.source,(r.durability??'未同步')+'/'+(r.maxDura??'未同步'),maintenance.enabled?r.condition:'监控未运行；'+r.condition])));
 }
 for(const [category,title] of Object.entries(overviewConfigCategories)){
  const groups=[...configGroupsById.values()].filter(group=>group.category===category);
  const families=configFamilies(category,groups,consoleMenu.daily);
  const assigned=new Set(families.flatMap(family=>family.groups));
  const sections=[...families,...groups.filter(group=>!assigned.has(group.id)).map(group=>({...group,groups:[group.id]}))];
  const count=groups.reduce((total,group)=>total+(itemsByTarget.get(group.id)?.length??0),0);
  const showFleets=category==='world'&&maintenanceShown;
  if(!count&&!showFleets)continue;
  const outer=disclosure(root,category,title+(count?' · '+count+' 项':'')+(showFleets?' · '+repairRows.length+' 队':''));
  const inner=el('div','overview-config-subgroups');outer.append(inner);
  for(const family of sections){
   const modules=family.groups.filter(id=>itemsByTarget.has(id));
   const rows=modules.reduce((total,id)=>total+itemsByTarget.get(id).length,0);
   const fleet=showFleets&&family.id==='fleet-dispatch';
   if(!rows&&!fleet)continue;
   const title=family.title+(rows?' · '+rows+' 项':'')+(fleet?' · '+repairRows.length+' 队':'');
   disclosure(inner,category+':'+family.id,title,section=>{
    for(const id of modules){
     const group=configGroupsById.get(id);
     if(group.title!==family.title)section.append(el('h4','overview-config-module',group.title));
     section.append(controlTable(itemsByTarget.get(id)));
    }
    if(fleet)renderMaintenance(section);
   });
  }
 }
 const general=itemsByTarget.get(null);
 if(general?.length)disclosure(root,'permission','运行范围与权限 · '+general.length+' 项',section=>section.append(controlTable(general)));
 if(focusedGroup){
  const section=root.querySelector('details[data-group="'+CSS.escape(focusedGroup)+'"]');
  const condition=section?.querySelector('details[data-condition-key="'+CSS.escape(focusedCondition??'')+'"]');
  (condition??section)?.firstElementChild.focus({preventScroll:true});
 }
 if(!selected.length&&!maintenanceShown)root.append(el('p','dim','没有符合当前筛选的项目。'));
}
$('overview-task-search').oninput=()=>{if(overviewLoopData&&overviewLoopOwner===current)renderAutomationOverview(overviewLoopData);};
$('overview-task-filter').onchange=$('overview-task-search').oninput;
function filterIdleControls(){
 const query=$('idle-search').value.trim().toLowerCase(),mode=$('idle-filter').value;let count=0;
 const closed = new Set(loopAccount===current ? renderedLoopState?.closedActivityControls??[] : []);
 for(const input of taskInputs){
  const row=input.closest('.task-setting'),enabled=input.getAttribute('aria-checked');
  const match=!closed.has(input.dataset.autoTask)&&(!query||row.textContent.toLowerCase().includes(query))&&(mode!=='enabled'||enabled==='true')
   &&(mode!=='disabled'||enabled==='false'&&!input.disabled)&&(mode!=='blocked'||row.dataset.blocked==='true');
  row.hidden=!match;if(match)count++;
 }
 const filtering=!!query||mode!=='all';
 document.querySelector('[aria-label="挂机设置分组"]').hidden=filtering;
 for(const panel of document.querySelectorAll('[data-idle-panel]'))panel.hidden=filtering?![...panel.querySelectorAll('.task-setting')].some(row=>!row.hidden):document.querySelector('[data-idle-group="'+panel.dataset.idlePanel+'"]').getAttribute('aria-selected')!=='true';
 for (const family of document.querySelectorAll('.idle-family')) {
   family.hidden = !family.querySelector('.task-setting:not([hidden])');
   if (filtering && !family.hidden) family.open = true;
 }
 $('idle-filter-count').textContent=filtering?'跨分组找到 '+count+' 项':'';
}
$('idle-search').oninput=filterIdleControls;$('idle-filter').onchange=filterIdleControls;
function renderLoop(data) {
  renderedLoopState = data;
  renderAutomationOverview(data);
  paintMenuStatus(data);
  renderPirateAdvance(data.pirateAdvance);
  loopSettingsRevision = data.settingsRevision;
  if (!$('tab-activity-hub').classList.contains('hidden') && configEditor.owner === current && configEditor.data &&
      data.settingsRevision != null && configEditor.data.revision !== data.settingsRevision && !configIsDirty()) void configLoad();
  const controlsByKey = new Map((data.controls ?? []).map(task=>[task.key,task]));
  for (const input of controlInputs) {
    if (savingTasks.has(current + ':' + input.dataset.autoTask)) continue;
    const task = controlsByKey.get(input.dataset.autoTask);
    setTaskSwitch(input, task?.enabled === true);
    const row = input.closest('.task-setting');
    if (row) row.dataset.blocked=String(task?.enabled&&!!task?.blockedBy?.length);
    input.title=task?.modeManaged?'由联盟城战的全局或逐队模式控制':task?.blockedBy?.length?'需先开启：'+task.blockedBy.join('、'):'';
    const blocker = $('activity-blocker-' + input.dataset.autoTask);
    if (blocker) {
      blocker.hidden = !task?.enabled || !task.activityBlocker;
      blocker.textContent = blocker.hidden ? '' : '活动总开关已关';
      if (blocker.hidden) input.removeAttribute('aria-describedby');
      else input.setAttribute('aria-describedby', blocker.id);
    }
    const scan = $('idle-fleet-scan-' + input.dataset.autoTask);
    if (scan) {
      const sameCityScan = input.dataset.autoTask === 'cityWar.defenceEnabled' &&
        controlsByKey.get('cityWar.enabled')?.scan;
      const timing = sameCityScan ? '' : task?.scan?.timing ?? '';
      if (scan.dataset.timing !== timing) {
        scan.dataset.timing = timing;
        scan.replaceChildren(...timing.split(' · ').filter(Boolean).map(part => el('span', '', part)));
      }
      scan.hidden = !timing;
    }
    input.disabled = !task || task.modeManaged === true || input.dataset.mapSetting !== undefined && savingMapControl(current);
  }
  loopAccount = current;
  filterIdleControls();
}

const loopReads = new Set();
const loopStatusReads = new Map(), loopStatusCache = new Map();
// 自动查询合并相同的在途读取。每次主动刷新独立申请名额，晚到的旧结果不覆盖新缓存。
function shareDisplayRead(reads, key, queryApi, load) {
  const automatic = queryApi === call;
  let batch = reads.get(key);
  if (automatic && batch?.automatic) return batch.automatic;
  if (!batch) {
    batch = {automatic:null, active:0, sequence:0, applied:0};
    reads.set(key,batch);
  }
  const sequence = ++batch.sequence;
  batch.active++;
  const update = save => {
    if (reads.get(key) === batch && sequence > batch.applied) {
      batch.applied = sequence;
      save();
    }
  };
  const job = load(update).finally(() => {
    if (batch.automatic === job) batch.automatic = null;
    if (--batch.active === 0 && reads.get(key) === batch) reads.delete(key);
  });
  if (automatic) batch.automatic = job;
  return job;
}
function mergeLiveView(previous, reply) {
  if (reply.state) return reply;
  if (reply.unchanged && previous?.revision === reply.revision) return previous;
  if (!reply.patch || !previous || previous.revision !== reply.base) return null;
  const { fields, lists, remove } = reply.patch;
  const state = { ...previous.state,...fields };
  for (const key of remove) delete state[key];
  for (const [name,update] of Object.entries(lists)) {
    const rows = new Map(state[name].map(row=>[row[update.key],row]));
    for (const id of update.remove) rows.delete(id);
    for (const row of update.upsert) rows.set(row[update.key],row);
    state[name] = update.order ? update.order.map(id=>rows.get(id)) : [...rows.values()];
  }
  return { revision:reply.revision,state };
}
function readLoopStatus(account, queryApi = call) {
  return shareDisplayRead(loopStatusReads, account, queryApi, async update => {
    const cached = loopStatusCache.get(account);
    const query = new URLSearchParams({view:'live',delta:'1',account});
    if (cached) query.set('since',cached.revision);
    let result = await queryApi('/api/loop?' + query);
    let frame = mergeLiveView(cached,result);
    if (!frame && (result.patch || result.unchanged)) {
      query.delete('since');
      result = await queryApi('/api/loop?' + query);
      frame = mergeLiveView(null,result);
    }
    if (frame) update(() => loopStatusCache.set(account,frame));
    return frame?.state ?? result;
  });
}

async function refreshLoop() {
  if(document.hidden || loopReads.has(current))return;
  const account = current, version = ++loopVersion;
  if (['idle','overview','stages','guild'].every(tab => $('tab-'+tab).classList.contains('hidden'))) return;
  if (loopAccount !== account || !account) {
    for (const input of controlInputs) {
      input.disabled = true;
      setTaskSwitch(input, false);
      const blocker = $('activity-blocker-' + input.dataset.autoTask);
      if (blocker) blocker.hidden = true;
      const scan = $('idle-fleet-scan-' + input.dataset.autoTask);
      if (scan) scan.hidden = true;
      input.removeAttribute('aria-describedby');

    }
    filterIdleControls();
    if(overviewLoopOwner!==account){overviewLoopData=null;overviewLoopOwner=account;overviewRenderKey='';clear($('overview-task-groups'));$('overview-task-summary').textContent=account?'正在读取运行状态':'请先选择账号';}
    loopSettingsRevision = null;
    $('pirate-advance-start').disabled=$('pirate-advance-stop').disabled=true;
    $('pirate-advance-state').textContent=account?'正在读取首杀状态':'请选择账号';
  }
  if (!account) return;
  loopReads.add(account);
  try {
    const data = await readLoopStatus(account);
    if (account === current && version === loopVersion && (loopAccount !== account || data !== renderedLoopState)) renderLoop(data);
  } catch {
    /* call 已记录错误 */
  } finally { loopReads.delete(account); }
}

async function toggleAutoTask(input) {
  const account = current, key = input.dataset.autoTask, saving = account + ':' + key;
  const mapSetting = input.dataset.mapSetting !== undefined;
  if (!account || savingTasks.has(saving) || mapSetting && savingMapControl(account)) return;
  if (configIsDirty()) { reportError(new Error('游戏配置有未保存草稿，请先保存或重新载入，再修改挂机开关')); return; }
  const enabled = input.getAttribute('aria-checked') !== 'true';
  setTaskSwitch(input, enabled);
  savingTasks.add(saving);
  const locked = mapSetting ? mapControlInputs : [input];
  for (const control of locked) control.disabled = true;
  ++loopVersion;
  let updated;
  try {
    updated = await call('/api/loop/control?account=' + encodeURIComponent(account), { method: 'POST', body: JSON.stringify({ confirm: true, key, enabled, revision: loopSettingsRevision }) });
    if (account === current) {
      loopSettingsRevision = updated.settingsRevision; configEditor.owner = null;
      if (!$('tab-idle').classList.contains('hidden')) void configLoad();
    }
  } catch (error) { if(account===current){setTaskSwitch(input, !enabled); reportError(error);} }
  finally {
    savingTasks.delete(saving);
    if (account === current) {
      if (input.dataset.eventTask) {
        for (const toggle of document.querySelectorAll('[data-event-task]')) {
          if (toggle.dataset.autoTask !== key) continue;
          setTaskSwitch(toggle, input.getAttribute('aria-checked') === 'true');
          toggle.disabled = false;
        }
      }
      else if (mapSetting && updated) renderLoop(updated);
      else { for (const control of locked) control.disabled = false; void refreshLoop(); }
    }
  }
}
for (const input of controlInputs) input.onclick = () => toggleAutoTask(input);

let orderClockOffset=0;
function orderRefreshLabel(at){
 const left=Math.max(0,Math.ceil(at-(Date.now()+orderClockOffset)/1000));
 const time=new Date(at*1000).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
 return time+' 刷新 · '+(left?('剩余 '+Math.floor(left/60)+'分'+left%60+'秒'):'已到时，等待同步');
}
setInterval(()=>{
  if(document.hidden)return;
  if(!$('tab-dailies').classList.contains('hidden'))for(const node of document.querySelectorAll('[data-order-refresh-at]'))node.textContent=orderRefreshLabel(Number(node.dataset.orderRefreshAt));
  if(!$('tab-manual').classList.contains('hidden'))paintProductionTimes();
},1000);
function orderState(order, data) {
  const box = el('div', 'order-state');
  const decision = order.decision;
  const labels = { ready: data.idleRunning ? '等待自动交付' : '等待开启挂机', disabled: '自动交付已关闭', refreshing: '订单刷新中',
    unknown: '等待核对', missing: '材料不足', reserved: '材料已预留', reroll: '等待换单', productionSkipped:'暂不排产' };
  const state = decision?.status ?? 'unknown';
  const label = !data.autoDeliverOrders && !['reroll','refreshing','productionSkipped'].includes(state) ? labels.disabled : labels[state] || labels.unknown;
  box.appendChild(chip(state === 'ready' && data.idleRunning && data.autoDeliverOrders ? 'ready' : 'waiting', label));
  if(order.refreshTime>0){const time=el('span','order-refresh-time',orderRefreshLabel(order.refreshTime));time.dataset.orderRefreshAt=String(order.refreshTime);box.append(time);}
  if (decision?.reason) box.appendChild(el('span', 'dim', decision.reason));
  if (decision?.shortages?.length) {
    for (const material of decision.shortages) {
      const reserved = Math.max(0, material.owned - material.available - (material.canBorrow ?? 0));
      box.append(el('small', 'dim', material.name + ' · 需 ' + fmt(material.required) +
        ' · 缺 ' + fmt(material.missing) + ' · 留 ' + fmt(reserved)));
    }
  }
  return box;
}

const pendingResidentOrders = new Set();
function residentOrderButton(order) {
  const account = current, key = account + ':' + order.index;
  const pending = pendingResidentOrders.has(key);
  const decision = order.manualDecision;
  const ready = Boolean(order.orderKey) && decision?.status === 'ready';
  const inspect = ['missing','unknown'].includes(decision?.status);
  const button = smallButton(pending ? '提交中…' : inspect ? (decision.status === 'missing' ? '查看缺料' : '查看条件') : '提交订单');
  button.dataset.residentOrder = String(order.index);
  if (order.orderKey) button.dataset.orderKey = order.orderKey;
  button.disabled = pending || !(ready || inspect) || !account || snapshot.paused || disconnected.has(account);
  button.title = pending ? '账号忙时自动排队，结果见运行日志'
    : order.manualDecision?.reason || '请先刷新订单状态';
  button.setAttribute('aria-label', (inspect ? '查看' : '提交') + (order.workerName || '居民') + '的订单 #' + order.index);
  const { reservationKey, impactText } = order.manualDecision ?? {};
  const submit = async () => {
    if (!ready || button.disabled || pendingResidentOrders.has(key) || current !== account || snapshot.paused || disconnected.has(account)) return;
    pendingResidentOrders.add(key);
    button.disabled = true;
    button.textContent = '提交中…';
    try {
      await call('/api/world/order/submit', { method: 'POST', body: JSON.stringify({ confirm:true, index:order.index, orderKey:order.orderKey, reservationKey }) });
    } catch (error) {
      if (current === account) reportError(error, '提交居民订单');
    } finally {
      pendingResidentOrders.delete(key);
      if (current === account) {
        const displayed = $('world-orders').querySelector('[data-resident-order="' + order.index + '"]');
        if (displayed) {
          displayed.disabled = true;
          displayed.textContent = '待刷新';
        }
        refreshManualWorld(true);
      }
    }
  };
  button.onclick = () => {
    if (inspect) {
      if (decision.status === 'missing' && order.orderKey) return viewResidentMaterials(account,order);
      const content = [el('p','',decision.reason)];
      if (decision.materials?.length) {
        const detail = table(['材料','需要','可用','预留','缺口'],decision.materials.map(row=>[
          row.name,fmt(row.required),fmt(row.available),fmt(row.reserved),fmt(row.shortage),
        ]));
        detail.classList.add('resident-shortage-table');
        content.push(detail);
      }
      return openConfirm('居民订单 #' + order.index, content, () => {
        if (current === account) return refreshManualWorld(true);
      },'刷新核对');
    }
    if (!reservationKey) return submit();
    const list = el('ul');
    for (const line of impactText ?? []) list.append(el('li','',line));
    openConfirm('使用预留材料', [el('p','','交付居民订单 #' + order.index + ' 会使用以下预留材料。'), list], submit, '确认交付');
  };
  return button;
}

function viewResidentMaterials(account, order) {
  const body = el('div','resident-materials');
  const tableFor = rows => {
    const materials = table(['材料','需要','可用','预留','缺口'],rows.map(r => [r.name,fmt(r.required),fmt(r.available),fmt(r.reserved),fmt(r.shortage)]));
    materials.classList.add('resident-shortage-table');
    return materials;
  };
  const status = el('p','dim','正在重新核对库存与排产…');
  body.append(status);
  if (order.manualDecision.materials?.length) body.append(tableFor(order.manualDecision.materials));
  openConfirm('居民订单 #' + order.index, [body], () => {
    if (current === account) return refreshManualWorld(true);
  },'刷新订单');
  const active = () => current === account && !snapshot.paused && !disconnected.has(account)
    && $('modal').open && body.parentElement === $('m-body');
  const params = new URLSearchParams({index:String(order.index),orderKey:order.orderKey});
  void call('/api/world/order/materials?' + params,undefined,{quiet:true}).then(data => {
    if (!active()) return;
    const row = $('world-orders').querySelector('[data-resident-order="' + order.index + '"]');
    if (data.orderKey !== order.orderKey || row?.dataset.orderKey !== order.orderKey) {
      body.textContent = '订单已变化，请刷新订单';
      return;
    }
    clear(body).append(el('p','',data.decisionReason));
    if (Number.isFinite(data.readyAt)) {
      const minutes = Math.ceil((data.readyAt - data.snapshotTime) / 60);
      body.append(el('p','', '预计齐料 ' + productionSnapshotClock.format(data.readyAt * 1000) + '（约 ' + fmt(minutes) + ' 分钟）'));
    } else if (data.reason && data.reason !== data.decisionReason) body.append(el('p','dim','预计齐料 · ' + data.reason));
    if (data.materials.length) body.append(tableFor(data.materials));
    if (data.sources.length) body.append(table(['缺料','生产来源','状态'],data.sources.map(r => [r.name,r.buildingId,r.status + ' ×' + fmt(r.quantity)])));
    if (data.snapshotTime) body.append(el('p','dim','库存与队列快照 ' + productionSnapshotClock.format(data.snapshotTime * 1000)));
  }).catch(error => { if (active()) status.textContent = error.message + ' · 材料数量为上次读取值'; });
}

function residentOrderActions(order){
 const root=el('div','order-manual-actions');root.append(residentOrderButton(order));
 const account=current,key=account+':'+order.index,button=smallButton('换单');button.setAttribute('aria-label','刷新'+(order.workerName||'居民')+'的订单 #'+order.index);
 button.disabled=pendingResidentOrders.has(key)||!order.manualRefresh?.allowed||!account||snapshot.paused||disconnected.has(account);button.title=order.manualRefresh?.reason||'放弃当前需求，等待新订单';
 button.onclick=()=>{if(button.disabled||current!==account||pendingResidentOrders.has(key))return;
  openConfirm('刷新居民订单',[el('p','','确认放弃'+(order.workerName||'居民')+'的订单 #'+order.index+'并换一单？'),el('p','dim','新需求按游戏刷新时间到达，不使用付费加速。')],async()=>{
   if(current!==account||snapshot.paused||disconnected.has(account)||pendingResidentOrders.has(key))throw Error('账号或订单状态已变化，请刷新后再试');
   pendingResidentOrders.add(key);button.disabled=true;button.textContent='换单中…';
   try{await call('/api/world/order/reroll',{method:'POST',body:JSON.stringify({confirm:true,index:order.index,orderKey:order.orderKey})});}
   finally{pendingResidentOrders.delete(key);if(current===account)await refreshManualWorld(true);}
  });
 };root.append(button);return root;
}

function renderResidentOrders(data){
  const obox = clear($('world-orders'));
  if (!Array.isArray(data.orders)){obox.textContent='订单未同步，请刷新重试';return;}
  const { delivered, dailyLimit } = data.residentOrderProgress ?? {};
  const summary = Number.isSafeInteger(delivered) ? '今日已交 ' + fmt(delivered) + (Number.isSafeInteger(dailyLimit)
    ? '/' + fmt(dailyLimit) + ' 单 · ' + (delivered >= dailyLimit ? '已达每日上限' : '还可交 ' + fmt(dailyLimit-delivered) + ' 单')
    : ' 单 · 每日上限未同步') : '今日交付进度未同步';
  obox.append(el('p','',summary));
  if (data.orders.length) {
    obox.appendChild(el('p', 'dim', '可手动提交材料已齐的订单。账号忙时自动排队，交付结果见运行日志。'));
    obox.appendChild(table(['订单', '居民', '需求', '挂机交付', '手动操作'], data.orders.map((o) => [
      '#' + o.index,
      residentOrderSummary(o),
      o.requirements.length && o.decision?.status !== 'refreshing' ? { cells: o.requirements } : '—',
      orderState(o, data),
      residentOrderActions(o),
    ])));
  } else obox.append(el('p','dim','暂无居民订单'));
}
function residentOrderSummary(order) {
  const cell = el('div'), identity = el('div','bar');
  if (order.workerIcon) identity.append(iconEl(order.workerIcon,18));
  identity.append(el('span','',(order.workerName || '未知居民') + (order.isSpecial ? '（特殊）' : '')));
  cell.append(identity);
  const rewards = [order.rewardExp == null ? '' : '经验 ' + fmt(order.rewardExp),
    order.rewardGold == null ? '' : '金币 ' + fmt(order.rewardGold)].filter(Boolean).join(' · ');
  if (rewards) cell.append(el('div','dim',rewards));
  return cell;
}
function paintProductionTimes() {
  const now = (Date.now() + orderClockOffset) / 1000;
  const duration = (seconds, compact = false) => {
    const left = Math.max(0, Math.ceil(seconds));
    const hours = Math.floor(left / 3600), minutes = Math.floor(left / 60) % 60;
    if (compact) {
      return (hours ? hours + ':' : '') + String(minutes).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0');
    }
    return (hours ? hours + ' 小时 ' : '') + (minutes || hours ? minutes + ' 分 ' : '') + left % 60 + ' 秒';
  };
  for (const node of document.querySelectorAll('#world-factories [data-craft-end], #warehouse-forge-queues [data-craft-end]')) {
    const start = Number(node.dataset.craftStart), end = Number(node.dataset.craftEnd), active = node.dataset.craftStatus;
    const percent = start > 0 && end > start ? Math.floor((now - start) * 100 / (end - start)) : null;
    const label = end <= now ? (node.dataset.craftExpired || '已到结束时间，待领取')
      : start > now && start < end ? '排队中 · ' + duration(start - now) + ' 后开始'
        : node.dataset.craftCompact ? duration(end - now, true)
          : active + ' · 剩余 ' + duration(end - now) + (percent === null ? '' : ' · ' + Math.max(0, percent) + '%');
    if (node.textContent !== label) node.textContent = label;
    if (end <= now) node.parentElement.querySelector('[data-production-speed]')?.setAttribute('disabled', '');
    const claim = node.parentElement.querySelector('[data-forge-claim]');
    if (claim) claim.hidden = end > now;
  }
  for (const node of $('world-factories').querySelectorAll('[data-farm-end]')) {
    const end = Number(node.dataset.farmEnd), done = node.dataset.farmDone;
    if (end <= now && done === '待竣工') {
      node.closest('li').querySelector('.farm-crop').textContent = done;
      node.remove();
      continue;
    }
    const label = end <= now ? done : '剩 ' + duration(end - now, true);
    if (node.textContent !== label) node.textContent = label;
    node.classList.toggle('is-ripe', label === '已成熟');
    if (end <= now) node.closest('li').querySelector('[data-production-speed]')?.setAttribute('disabled', '');
  }
  for (const node of $('world-factories').querySelectorAll('[data-building-end]')) {
    const end = Number(node.dataset.buildingEnd);
    const label = end <= now ? '待竣工' : duration(end - now, true);
    if (node.textContent !== label) node.textContent = label;
    if (end <= now) {
      const button = node.closest('tr')?.querySelector('[data-building-speed-up]');
      if (button) button.disabled = true;
    }
  }
}

function renderCraftQueues(root, queues, progress, forgeOnly = false) {
  if (!queues) return;
  const section = el('section');
  if (!forgeOnly) { section.id = 'world-craft-queues'; section.append(el('h2', '', '锻造 / 培育')); }
  for (const [key, title] of [['forge', '装备厂'], ['breed', '海兽培育室']]) {
    if (forgeOnly && key !== 'forge') continue;
    const heading = el(forgeOnly ? 'p' : 'h3', forgeOnly ? 'dim' : '', forgeOnly ? '' : title), stats = progress?.[key];
    {
      const built = (queues[key] ?? []).filter(row => row.level > 0);
      const enabled = built.filter(row => row.nativeAuto === true).length;
      const source = key === 'forge' ? '月卡自动锻造' : '游戏内自动培育';
      const status = enabled ? source + (enabled === built.length ? '已开' : ' ' + enabled + ' 座已开')
        : built.length && built.every(row => row.nativeAuto === false) ? source + '未开' : '';
      if (status) heading.append(el('span', forgeOnly ? '' : 'world-section-stat', forgeOnly ? status : '（' + status + '）'));
    }
    if (stats) {
      const limit = stats.limit == null ? '不限' : fmt(stats.limit);
      const label = key === 'forge' ? '分解' : '放生';
      const summary = el('span', 'world-section-stat', '进度：' + fmt(stats.count) + '/' + limit
        + '，消耗金币 ' + fmt(stats.gold) + '，' + label + ' ' + fmt(stats.cleanup));
      summary.title = '按北京时间统计控制台已确认的操作。培育、分解和放生从新版开始累计。';
      heading.append(summary);
    }
    if (!forgeOnly || heading.children.length) section.append(heading);
    if (!queues[key]?.length) { section.append(el('p', 'dim', '暂无已同步的' + title)); continue; }
    section.append(table(['建筑', '队列', '项目与时间'], queues[key].map(row => {
      const name = row.buildingId.replace('宠物培育室', '海兽培育室') + (row.level > 0 ? ' · lv' + row.level : '');
      const queue = row.used === null ? row.state || '未同步' : row.used + (row.capacity === null ? ' 格' : ' / ' + row.capacity)
        + (row.mature ? ' · 待领 ' + row.mature : '');
      const jobs = el('div');
      for (const job of row.jobs) {
        const item = el('div', 'craft-queue-item'), status = el('div', 'dim craft-queue-time', job.status);
        if (job.endAt) {
          status.dataset.craftEnd = String(job.endAt);
          if (job.startAt) status.dataset.craftStart = String(job.startAt);
          status.dataset.craftStatus = job.status;
          status.title = '结束时间 ' + new Date(job.endAt * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
        } else if (job.status !== '待领取') status.textContent += ' · 结束时间未同步';
        item.append(el('strong', '', job.name), status);
        if (key === 'forge' && job.endAt && !row.nativeAuto) {
          const button = smallButton('领取装备');
          button.dataset.forgeClaim = '';
          button.hidden = true;
          button.onclick = () => void openManualForge(row.buildingId,button);
          item.append(button);
        }
        jobs.append(item);
      }
      if (key==='forge' && row.level>0 && !row.nativeAuto && !row.jobs.length) {
        const idle = el('div', 'forge-idle-action');
        const button = component('ui-factory-start');
        button.type = 'button';
        button.title = '制作装备';
        button.setAttribute('aria-label', '制作装备');
        button.onclick = () => void openManualForge(row.buildingId, button);
        idle.append(el('span', 'dim', row.state || '空闲'), button);
        jobs.append(idle);
      } else if (row.state || !row.jobs.length) jobs.append(el('div', 'dim', row.state || '空闲'));
      return [row.icon ? { cell: row.icon, text: name } : name, queue, jobs];
    })));
  }
  root.append(section);
}

function manualForgeRecipePicker({recipes,choices,autoUniversal,autoForge}) {
  const grades = { BLUE:'稀有', PURPLE:'史诗', ORANGE:'传说', RED:'超凡' };
  const picker = el('div', 'manual-forge-picker');
  const types = el('div', 'manual-factory-products manual-forge-options');
  const qualities = el('div', 'manual-factory-products manual-forge-options');
  const stock = el('dl','manual-forge-stock');
  stock.setAttribute('aria-label','所选配方库存');
  const materialProgress = el('div','manual-forge-progress');
  const progressInfo = el('div','manual-forge-progress-info');
  const progressCount = el('strong'), progressNote = el('span','dim');
  progressInfo.setAttribute('aria-live','polite');
  progressInfo.append(progressCount,progressNote);
  const progressBar = el('div','manual-forge-progress-track');
  progressBar.setAttribute('role','progressbar');
  progressBar.setAttribute('aria-label','锻造材料进度');
  progressBar.setAttribute('aria-valuemin','0');
  const dedicatedFill = el('span'), universalFill = el('span','manual-forge-progress-universal');
  progressBar.append(dedicatedFill,universalFill);
  materialProgress.append(progressInfo,progressBar);
  const goldProgress = el('div','manual-forge-progress');
  const goldInfo = el('div','manual-forge-progress-info');
  const goldCount = el('strong'), goldNote = el('span','dim');
  goldInfo.setAttribute('aria-live','polite');
  goldInfo.append(goldCount,goldNote);
  const goldBar = el('div','manual-forge-progress-track');
  goldBar.setAttribute('role','progressbar');
  goldBar.setAttribute('aria-label','锻造金币进度');
  goldBar.setAttribute('aria-valuemin','0');
  const goldFill = el('span');
  goldBar.append(goldFill);
  goldProgress.append(goldInfo,goldBar);
  const universal = el('label','config-option');
  const allow = el('input'); allow.type='checkbox';
  universal.append(allow,el('span','','本次允许万能材料补足'));
  const auto = el('span','dim',!autoUniversal?'挂机万能补足关闭':autoForge?'挂机万能补足开启':'挂机已允许补足 · 当前不自动下单');
  const costs = el('p'), notice = el('p','dim');
  for (const [group, label] of [[types,'装备'], [qualities,'品级']]) {
    const section = el('div');
    group.setAttribute('role','group');
    group.setAttribute('aria-label','选择' + label);
    section.append(el('h4','',label), group);
    picker.append(section);
  }
  const quoteView = el('div','manual-forge-quote');
  quoteView.setAttribute('aria-live','polite'); quoteView.append(costs,notice);
  const authorization = el('div','bar manual-forge-universal'); authorization.append(universal,auto);
  picker.append(stock,materialProgress,goldProgress,authorization,quoteView);

  const byType = new Map(), typeButtons = new Map(), qualityButtons = new Map();
  const quoteById = new Map(choices.map(choice=>[choice.id,choice]));
  for (const recipe of recipes) {
    const type = recipe.type || '装备';
    if (!byType.has(type)) byType.set(type, []);
    byType.get(type).push(recipe);
  }
  const initial = choices.find(choice=>!choice.universal) ?? choices[0];
  let selected = recipes.find(recipe=>recipe.id===initial?.id) ?? recipes[0];
  const isAllowed = () => {
    const quote = quoteById.get(selected.id);
    return !!quote && (!quote.universal || allow.checked);
  };
  function paintQuote() {
    const quote = quoteById.get(selected.id), ready = isAllowed();
    const needs = [{name:'金币',num:selected.gold},{name:selected.material.name,num:selected.material.need}];
    costs.textContent = (ready?'本次消耗 ':'配方需要 ') + (ready?quote.costs:needs).map(row=>row.name+' ×'+fmt(row.num)).join('、');
    const {need,usable:dedicated} = selected.material;
    const known = Number.isSafeInteger(dedicated);
    const universal = allow.checked ? selected.universal?.usable ?? 0 : 0;
    progressBar.hidden = !known;
    progressCount.textContent = known ? '材料进度 '+fmt(dedicated+universal)+' / '+fmt(need) : '材料进度待核对';
    progressNote.textContent = known ? [
      universal ? '万能补足 '+fmt(universal) : '',
      dedicated+universal < need ? '还缺 '+fmt(need-dedicated-universal) : '材料已齐',
    ].filter(Boolean).join(' · ') : '';
    if (known) {
      progressBar.setAttribute('aria-valuemax',String(need));
      progressBar.setAttribute('aria-valuenow',String(dedicated+universal));
      progressBar.setAttribute('aria-valuetext',progressCount.textContent+' · '+progressNote.textContent);
      dedicatedFill.style.width = dedicated/need*100+'%';
      universalFill.style.width = universal/need*100+'%';
    }
    const condition = quote?.universal ? (ready?'':'勾选后使用 '+selected.universal.name+' ×'+fmt(quote.costs.at(-1).num)+' 补足') : selected.reason;
    notice.textContent = condition;
    notice.hidden = !notice.textContent;
    if ($('modal').open && picker.parentElement===$('m-body')) $('m-ok').disabled = !ready;
  }
  allow.onchange = paintQuote;
  function option(choice, label, withQuality) {
    const button = smallButton('');
    button.type = 'button';
    button.classList.add('manual-factory-card');
    const icon = withQuality ? gearPicture({name:label,icon:choice.icon,qualityCode:choice.quality},24)
      : iconEl(choice.icon,24,label,true);
    icon.setAttribute('aria-hidden','true');
    button.append(icon, el('span','manual-factory-card-name',label));
    return button;
  }
  function select(choice) {
    if (choice!==selected) allow.checked=false;
    selected = choice;
    for (const [id, button] of qualityButtons) button.setAttribute('aria-pressed',String(id===choice.id));
    clear(stock);
    for (const [label, count] of [
      [choice.material.name+'库存', fmt(choice.material.count)],
      ['万能材料库存', choice.universal ? fmt(choice.universal.count) : '—'],
    ]) {
      const item = el('div');
      item.append(el('dt','dim',label), el('dd','',count));
      stock.append(item);
    }
    const {balance,usable,reason} = choice.goldStatus ?? {};
    const covered = Number.isSafeInteger(usable) ? Math.min(usable,choice.gold) : null;
    goldBar.hidden = covered === null;
    goldCount.textContent = covered === null ? '金币进度待核对' : '金币进度 '+fmt(covered)+' / '+fmt(choice.gold);
    goldNote.textContent = [
      Number.isSafeInteger(balance) ? '余额 '+fmt(balance) : '',
      covered === null ? '' : covered < choice.gold ? '还缺 '+fmt(choice.gold-covered) : '金币已齐',
      reason,
    ].filter(Boolean).join(' · ');
    if (covered !== null) {
      goldBar.setAttribute('aria-valuemax',String(choice.gold));
      goldBar.setAttribute('aria-valuenow',String(covered));
      goldBar.setAttribute('aria-valuetext',goldCount.textContent+' · '+goldNote.textContent);
      goldFill.style.width = covered/choice.gold*100+'%';
    }
    paintQuote();
  }
  function selectType(type) {
    const recipes = byType.get(type);
    const next = recipes.includes(selected) ? selected : recipes.find(row=>row.quality===selected.quality) ?? recipes[0];
    for (const [name, button] of typeButtons) button.setAttribute('aria-pressed',String(name===type));
    clear(qualities);
    qualityButtons.clear();
    for (const recipe of recipes) {
      const button = option(recipe,grades[recipe.quality] ?? recipe.quality,true);
      button.onclick = ()=>select(recipe);
      qualityButtons.set(recipe.id,button);
      qualities.append(button);
    }
    select(next);
  }
  for (const [type, recipes] of byType) {
    const button = option(recipes[0],type,false);
    button.onclick = ()=>selectType(type);
    typeButtons.set(type,button);
    types.append(button);
  }
  selectType(selected.type || '装备');
  return { picker,paintQuote,selection:()=>isAllowed()?{selection:selected.id,allowUniversal:allow.checked}:null };
}

async function openManualForge(buildingId, button) {
  const account=current, route='/api/equipment/forge/manual';
  const same=()=>account===current && !snapshot.paused && !disconnected.has(account);
  button.disabled=true;
  try {
    const result=await call(route+'?buildingId='+encodeURIComponent(buildingId));
    if (!same() || $('modal').open) return;
    const claim = result.choices[0]?.id==='claim';
    if (!claim && !result.recipes?.length) {
      openConfirm(buildingId,[el('p','',result.reason || '当前没有可用锻造操作')],()=>{},'知道了');
      return;
    }
    const recipe = claim ? null : manualForgeRecipePicker(result);
    const body = claim ? [el('p','',result.choices[0].label), el('p','dim','本次领取无消耗')] : [recipe.picker];
    openConfirm(buildingId,body,async()=>{
      if (!same()) return;
      const choice = claim ? {selection:'claim'} : recipe.selection();
      if (!choice || !result.token) return;
      const data=await call(route,{method:'POST',body:JSON.stringify({confirm:true,token:result.token,...choice})});
      if (!same()) return;
      showFeedback('manual-forge',data.label,data.ok?'success':'warning');
      void refreshManualWorld(true);
      if (gearPanelVisible()) void loadGearWarehouse();
    },claim?'确认领取':'确认制作');
    recipe?.paintQuote();
  } catch(error) { if(same()) reportError(error); }
  finally { button.disabled=false; }
}

const openFactoryRows = new Set();
const manualFactoryBusy = new Set();

function setManualFactoryBusy(account, key, busy) {
  if (busy) manualFactoryBusy.add(key);
  else manualFactoryBusy.delete(key);
  if (current !== account) return;
  const disabled = busy || snapshot.paused || disconnected.has(account);
  // 托管刷新可能替换按钮，两个排产入口共用按账号和工厂的忙碌状态。
  for (const button of document.querySelectorAll('#tab-manual [data-manual-factory-key]')) {
    if (button.dataset.manualFactoryKey === key) button.disabled = disabled || button.dataset.manualFactoryBatch === 'true';
  }
}

async function chooseManualFactoryProduct(factory, beforeIndex = null, preferNative = false) {
  const account = current, key = JSON.stringify([account, factory.buildingId]);
  const active = () => current === account && !snapshot.paused && !disconnected.has(account);
  if (!account || !active() || manualFactoryBusy.has(key) || $('modal').open) return;
  const route = '/api/world/production-start', nativeRoute = '/api/world/native-work';
  const form = el('div', 'manual-factory-recipe'), cards = el('div','manual-factory-products');
  cards.setAttribute('role','group');
  cards.setAttribute('aria-label','选择生产产物');
  const notice = el('p','dim'); notice.setAttribute('role','status');
  const quantity = el('input','config-input'); quantity.type='number'; quantity.min='1'; quantity.step='1'; quantity.value='1';
  quantity.setAttribute('aria-label','排产数量');
  const count = el('label','manual-factory-quantity','件数'); count.append(quantity);
  const details = el('div'); details.setAttribute('aria-live','polite');
  const nativeLine = el('div','bar manual-factory-native'), nativeStatus = el('span','dim');
  const stop = smallButton('关闭自动'); stop.type='button'; stop.hidden=true;
  nativeLine.append(nativeStatus,stop);
  const retry = component('ui-button'); retry.type='button'; retry.textContent='重新核对'; retry.hidden=true;
  form.append(notice,cards,count,details,nativeLine,retry);
  openConfirm(factory.buildingId + (beforeIndex == null ? ' · 生产设置' : ' · 插入排产'), [form], () => {}, '加入队列');
  const submit = $('m-ok'), automatic = $('m-factory-auto');
  automatic.hidden = false;
  const visible = () => active() && $('modal').open && form.parentElement === $('m-body') && !$('tab-manual').classList.contains('hidden');
  const params = new URLSearchParams({ buildingId:factory.buildingId,batch:'1' });
  const nativeParams = new URLSearchParams({ kind:'factory',buildingId:factory.buildingId });
  if (beforeIndex != null) params.set('before',String(beforeIndex));
  let quote, nativeQuote, selection = '';
  const buttons = new Map();
  const product = () => quote?.products.find(row => row.id === selection);

  function paint() {
    const busy = manualFactoryBusy.has(key), chosen = product(), n = quantity.valueAsNumber;
    for (const [id,button] of buttons) {
      button.setAttribute('aria-pressed',String(id === selection));
      button.disabled = busy;
    }
    count.hidden = !chosen;
    quantity.disabled = busy || !chosen;
    stop.hidden = !(nativeQuote?.canStop && nativeQuote.target);
    stop.disabled = busy || !nativeQuote?.token || nativeQuote.blocked;
    automatic.disabled = busy || !nativeQuote?.token || nativeQuote.blocked || !nativeQuote.active ||
      selection === nativeQuote.target || !nativeQuote.options.some(row => row.id === selection);
    clear(details);
    quantity.max = String(chosen?.max || 1);
    submit.disabled = busy || !quote?.token || !chosen || !!chosen.reason || !Number.isSafeInteger(n) || n < 1 || n > chosen.max;
    if (!chosen) return;
    if (Number.isFinite(chosen.seconds)) details.append(el('p','dim','基础耗时 ' + fmt(chosen.seconds) + ' 秒/件 · 可排 ' + fmt(chosen.max) + ' 件'));
    if (chosen.inputs.length) details.append(table(['原料','需要','可用'],chosen.inputs.map(row => [
      { cell:row.icon,text:row.name,iconSize:18 },fmt(row.num * (Number.isSafeInteger(n) && n > 0 && n <= chosen.max ? n : 1)),
      row.available == null ? '待同步' : fmt(row.available),
    ])));
    else details.append(el('p','dim','无需原料'));
    if (chosen.reason) details.append(el('p','warn',chosen.reason));
    else if (n>chosen.immediate&&chosen.supplies) {
      details.append(el('p','dim','将同时登记上游补料。实际数量按提交时的库存、生产队列和订单预留复核。'));
      if(chosen.supplies.length)details.append(el('p','dim',chosen.supplies.map(row=>row.location+' · '+row.id).join('、')));
    }
    else if (chosen.full) details.append(el('p','dim','成品满仓，腾仓后继续排产'));
  }

  function drawCards() {
    const rows = new Map((quote?.products ?? []).map(row => [row.id,row]));
    for (const row of nativeQuote?.options ?? []) if (!rows.has(row.id)) rows.set(row.id,row);
    if (nativeQuote?.targetProduct && !rows.has(nativeQuote.target)) rows.set(nativeQuote.target,nativeQuote.targetProduct);
    if (!rows.has(selection)) {
      selection = (preferNative && nativeQuote?.target) || quote?.products.find(row => !row.reason)?.id || rows.keys().next().value || '';
    }
    clear(cards);
    buttons.clear();
    for (const row of rows.values()) {
      const button = smallButton(''); button.type='button'; button.classList.add('manual-factory-card');
      button.append(iconEl(row.icon,18,row.name,true));
      button.append(el('span','manual-factory-card-name',row.name));
      if (row.id === nativeQuote?.target) {
        const mark = el('span','manual-factory-auto-mark','自动');
        mark.title = '当前游戏内自动生产目标';
        button.append(mark);
      }
      if (row.owned != null) {
        const stock = el('span','dim manual-factory-card-stock',fmt(row.owned)+(row.stockCap ? '/'+fmt(row.stockCap) : ''));
        stock.title = '成品库存';
        button.append(stock);
      }
      button.onclick = () => { selection = row.id; paint(); };
      buttons.set(row.id,button);
      cards.append(button);
    }
    cards.hidden = !buttons.size;
  }

  async function refreshQuote(queryApi = call) {
    if (!visible() || manualFactoryBusy.has(key)) return;
    quote = nativeQuote = null;
    cards.hidden=true; retry.hidden=true; nativeStatus.textContent='';
    notice.className='dim';
    notice.textContent = '正在核对队列和可用原料…';
    setManualFactoryBusy(account,key,true);
    paint();
    try {
      const [manual, native] = await Promise.allSettled(pairedQueries(queryApi,
        () => queryApi(route + '?' + params,undefined,{quiet:true}),
        () => queryApi(nativeRoute + '?' + nativeParams,undefined,{quiet:true})));
      if (!visible()) return;
      if (manual.status === 'fulfilled') quote = manual.value;
      if (native.status === 'fulfilled') nativeQuote = native.value;
      drawCards();
      notice.className = manual.status === 'rejected' ? 'warn' : 'dim';
      notice.textContent = manual.status === 'rejected' ? manual.reason.message
        : !buttons.size ? '当前没有可选产物'
        : quote.moves ? '先撤下 ' + quote.moves + ' 件待开工任务，插单后按原顺序补回。' : '按队尾排产，制造位满时等空位。';
      nativeStatus.textContent = native.status === 'rejected' ? '游戏内自动生产暂不可核对'
        : nativeQuote.blocked ? '施工中，自动生产暂不可调整'
        : nativeQuote.active ? '游戏内自动生产权益有效'
        : nativeQuote.price ? '游戏内开通 · ' + fmt(nativeQuote.price) + ' 钻石' +
          (nativeQuote.duration ? ' · ' + fmt(nativeQuote.duration/3600) + ' 小时' : '') : '游戏内自动生产权益未开通';
      retry.hidden = !!quote?.token && !!nativeQuote;
    } finally {
      setManualFactoryBusy(account,key,false);
      if (visible()) paint();
    }
  }
  quantity.oninput=paint;
  retry.onclick=()=>refreshQuote(manualRefreshCall);

  async function apply(button, endpoint, payload, feedback) {
    if (!visible() || button.disabled || manualFactoryBusy.has(key)) return;
    setManualFactoryBusy(account,key,true);
    paint();
    retry.hidden=true;
    notice.className='dim';
    notice.textContent=endpoint===route?'正在再次核对排产…':'正在核对游戏内自动生产…';
    try {
      const result = await call(endpoint,{method:'POST',body:JSON.stringify({ ...payload, confirm:true })},{quiet:true});
      if (visible()) {
        closeModal();
        showFeedback(feedback,result.label,result.ok ? 'success' : 'warning');
      }
    } catch(error) {
      if (visible()) {
        if (quote) quote.token = null;
        if (nativeQuote) nativeQuote.token = null;
        notice.textContent=error.message;
        notice.className='warn';
        retry.hidden=false;
      }
    } finally {
      setManualFactoryBusy(account,key,false);
      if (visible()) paint();
      if (current===account) refreshManualWorld(true);
    }
  }
  submit.onclick = () => apply(submit,route,{ token:quote?.token,productId:selection,quantity:quantity.valueAsNumber },'manual-factory');
  automatic.onclick = () => apply(automatic,nativeRoute,{ token:nativeQuote?.token,target:selection },'native-work');
  stop.onclick = () => apply(stop,nativeRoute,{ token:nativeQuote?.token,target:'' },'native-work');
  await refreshQuote();
}

function manualFactoryButton(factory, label, beforeIndex = null, text = '', preferNative = false) {
  const button = component(preferNative ? 'ui-factory-settings' : text ? 'ui-button' : 'ui-factory-start');
  const key = JSON.stringify([current,factory.buildingId]), batch = !!factory.manualBatch && !preferNative;
  button.dataset.manualFactoryKey=key;
  button.dataset.manualFactoryBatch=String(batch);
  button.type='button';
  button.setAttribute('aria-label',label);
  button.setAttribute('aria-haspopup','dialog');
  button.title=label;
  if (text) button.textContent=text;
  button.disabled=!current || snapshot.paused || disconnected.has(current) || manualFactoryBusy.has(key) || batch;
  button.onclick=()=>void chooseManualFactoryProduct(factory,beforeIndex,preferNative);
  return button;
}

function factoryDetails(factory) {
  const { detail, buildingId, capacity } = factory;
  const content = el('div', 'factory-detail-content');
  const queue = el('section');
  const headingQueue = el('h3', '', '生产队列'), batch = el('small', 'factory-detail-note');
  batch.dataset.factoryBatch = buildingId;
  if (detail?.queue?.length && detail.queue.every(job => job.endAt > 0))
    batch.dataset.currentBatch = String(Math.max(...detail.queue.map(job => job.endAt)));
  paintProductionBatch(batch);
  headingQueue.append(batch);
  headingQueue.append(manualFactoryButton(factory,buildingId + ' · 游戏内自动生产设置',null,'',true));
  queue.append(headingQueue);
  if (factory.manualBatch) {
    const work=factory.manualBatch;
    queue.append(el('p','dim','手动待排 ' + work.name + ' ×' + work.remaining +
      (work.restore ? ' · 待补回 ' + work.restore + ' 件' : '') + (work.note ? ' · ' + work.note : '')));
  }
  if (Array.isArray(detail?.queue) && (detail.queue.length || capacity > 0)) {
    const list = el('ol', 'factory-detail-grid');
    list.setAttribute('role', 'list');
    for (const job of detail.queue) {
      const item = el('li');
      const status = el('span', 'factory-tile-meta', job.status === '排队中' ? '排队' : job.status);
      const name = el('strong', 'factory-tile-name', job.name);
      if (job.icon) name.prepend(iconEl(job.icon, 14, job.name, true));
      item.append(name);
      const timing = el('div', 'production-tile-timing');
      timing.append(status);
      if (job.itemId && job.status === '生产中' && Number.isSafeInteger(job.index) && job.index >= 0 && job.endAt > (Date.now() + orderClockOffset) / 1000)
        timing.append(productionSpeedButton({ kind:'factory', buildingId, productId:job.itemId, finishAt:job.endAt, index:job.index }, job.name));
      if (job.status === '排队中' && Number.isSafeInteger(job.index) && job.index >= 0 && job !== detail.queue[0])
        timing.append(manualFactoryButton(factory,'在' + job.name + '之前插单',job.index));
      item.append(timing);
      if (job.endAt) {
        status.dataset.craftEnd = String(job.endAt);
        status.dataset.craftCompact = 'true';
        status.dataset.craftExpired = '待同步';
      }
      list.append(item);
    }
    if (Number.isSafeInteger(capacity)) for (let index = detail.queue.length; index < capacity; index++) {
      const item = el('li','factory-empty-slot');
      const button = manualFactoryButton(factory,buildingId + ' 空闲格 ' + (index + 1) + ' · 手动排产');
      item.append(button);
      list.append(item);
    }
    queue.append(list);
  } else queue.append(el('p', 'dim', detail?.queue ? '空闲' : '待同步'));

  const products = el('section');
  const heading = el('h3', '', '库存');
  products.append(heading);
  if (detail?.products?.length) {
    const list = el('ul', 'factory-detail-grid');
    list.setAttribute('role', 'list');
    const stockMissing = detail.products.every(product => product.stock == null);
    const readyMissing = detail.products.every(product => product.ready == null);
    if (stockMissing || readyMissing) {
      const notice = stockMissing && readyMissing ? '均待同步' : stockMissing ? '仓库待同步' : '待领未同步';
      heading.append(el('small', 'factory-detail-note', notice));
    }
    for (const product of detail.products) {
      const item = el('li');
      const name = el('strong', 'factory-tile-name', product.name);
      if (product.icon) name.prepend(iconEl(product.icon, 14, product.name, true));
      item.append(name);
      const counts = el('div', 'factory-tile-counts');
      if (product.stock != null) {
        const quantity = el('strong', 'factory-tile-quantity', fmt(product.stock));
        quantity.title = '仓库库存';
        counts.append(quantity);
      } else if (!stockMissing) counts.append(el('span', 'factory-tile-meta', '待同步'));
      if (product.ready > 0) counts.append(el('span', 'factory-tile-meta', '待领 ' + fmt(product.ready)));
      if (counts.childElementCount) item.append(counts);
      list.append(item);
    }
    products.append(list);
  } else products.append(el('p', 'dim', detail?.products ? '暂无产品' : '待同步'));
  content.append(queue, products);
  return content;
}

async function openNativeModuleWork(kind, target, trigger) {
  const actor = current, route = '/api/world/native-work';
  const title = configNativeWorkGroups[kind].title;
  const active = () => actor === current && trigger.isConnected &&
    configVisible() && configEditor.selectedGroups[configEditor.category] === kind;
  trigger.disabled = true;
  try {
    const quote = await call(route + '?kind=' + kind + '&quote=1');
    if (!active() || $('modal').open) return;
    const choose = target === null && quote.partial && quote.canEnable && quote.canDisable;
    if (!quote.token || (!choose && !(target ? quote.canEnable : target === false && quote.canDisable))) {
      void refreshConfigNativeWork();
      return;
    }
    const content = [el('p', '', quote.detail)];
    const action = choose ? '设置' : target ? '开启' : '关闭';
    let selection;
    if (choose) {
      selection = el('select', 'config-select');
      selection.setAttribute('aria-label', '游戏内自动设置');
      selection.append(new Option('关闭全部', 'off'), new Option('开启全部', 'on'));
      content.push(selection);
    }
    openConfirm(action + title, content, async () => {
      if (!active()) return;
      trigger.disabled = true;
      try {
        const body = {confirm:true, token:quote.token, target:choose ? selection.value === 'on' : target};
        const result = await call(route, {method:'POST', body:JSON.stringify(body)});
        if (actor === current) showFeedback('native-work', result.label, result.ok ? 'success' : 'warning');
      } finally {
        if (active()) {
          configEditor.previewSummary = null;
          clear($('config-preview-result'));
          configRenderUsage();
          void refreshConfigNativeWork();
        }
      }
    }, '确认' + action);
  } catch (error) {
    if (active()) reportError(error);
  } finally {
    if (!trigger.closest('.config-native-work-title')?.loading) trigger.disabled = false;
  }
}

function renderFactoryTable(factories) {
  const headers = ['建筑', '类型', '等级', '游戏队列', '自动目标', '明细'];
  const buttons = factories.map(() => smallButton('▸'));
  const box = table(headers, factories.map((b, index) => [
    { cell: b.icon, text: b.buildingId }, b.typeName || b.type, 'lv' + b.level,
    b.queue == null ? '待同步' : b.capacity == null ? String(b.queue) : b.queue + ' / ' + b.capacity,
    b.auto || '未启用', buttons[index],
  ]));
  box.classList.add('factory-table');
  const rows = [...box.querySelector('tbody').rows];
  factories.forEach((factory, index) => {
    const row = rows[index], button = buttons[index];
    const detailRow = el('tr', 'factory-detail-row');
    const cell = el('td'); cell.colSpan = headers.length;
    detailRow.id = 'world-factory-detail-' + index;
    detailRow.append(cell);
    row.after(detailRow);
    button.type = 'button';
    button.classList.add('factory-detail-toggle');
    button.setAttribute('aria-controls', detailRow.id);
    const paint = () => {
      const open = openFactoryRows.has(factory.buildingId);
      button.textContent = open ? '▾' : '▸';
      button.setAttribute('aria-label', (open ? '收起' : '展开') + ' ' + factory.buildingId + '明细');
      button.setAttribute('aria-expanded', String(open));
      detailRow.hidden = !open;
      cell.replaceChildren(...(open ? [factoryDetails(factory)] : []));
    };
    button.onclick = () => {
      if (openFactoryRows.has(factory.buildingId)) openFactoryRows.delete(factory.buildingId);
      else openFactoryRows.add(factory.buildingId);
      paint();
      paintProductionTimes();
    };
    paint();
  });
  return box;
}

const openResourceFieldGroups = new Set();

async function submitResourceFieldChange(account, action, payload) {
  if (account !== current) throw Error('账号已切换，请刷新后重试');
  const result = await call('/api/world/fields/' + (action === '占领' ? 'occupy' : 'give-up'), {
    method: 'POST', body: JSON.stringify({ confirm: true, ...payload }),
  });
  if (account !== current) return;
  const count = result.results.filter(row => row.status === 'confirmed').length;
  const issue = result.results.find(row => row.status !== 'confirmed');
  showFeedback('resource-field', [action + '已确认 ' + count + ' 块', issue?.reason,
    result.notSent ? '其余 ' + result.notSent + ' 块未派遣' : ''].filter(Boolean).join(' · '), issue || result.notSent ? 'warning' : 'success');
  refreshManualWorld(true);
}

async function selectResourceFields(group, button) {
  const account = current;
  button.disabled = true;
  try {
    const data = await call('/api/world/fields/available?type=' + group.type);
    if (account !== current || $('modal').open) return;
    const remaining = data.remaining, selected = new Set();
    const {perFleet, available} = data.fuel;
    const knownFuel = perFleet !== null && available !== null;
    const maxSelection = knownFuel && !data.dispatchReason ? Math.min(remaining, perFleet ? Math.floor(available / perFleet) : remaining) : 0;
    const status = el('p', 'dim'); status.setAttribute('role', 'status');
    const list = el('div', 'resource-field-candidates');
    const checks = [];
    const updateSelection = () => {
      status.textContent = '已占 ' + data.owned + '/' + data.maxNum + ' · 可占 ' + remaining + ' 块 · 已选 ' + selected.size + ' 块';
      status.textContent += knownFuel ? ' · 预计汽油 ' + fmt(selected.size * perFleet) + '/' + fmt(available) + '（可用）'
        + (remaining > 0 && maxSelection === 0 && !data.dispatchReason ? ' · 汽油不足' : '') : ' · 汽油费用或库存待同步';
      if (data.dispatchReason) status.textContent += ' · ' + data.dispatchReason;
      $('m-ok').disabled = selected.size === 0;
      for (const check of checks) check.disabled = !check.checked && selected.size >= maxSelection;
    };
    if (data.fields.length) {
      list.append(table(['选择', '城池', '等级', '产出'], data.fields.map(field => {
        const check = el('input'); check.type = 'checkbox';
        check.setAttribute('aria-label', '选择' + field.cityName + '资源田 ' + field.grid);
        checks.push(check);
        check.onchange = () => {
          if (check.checked && selected.size < maxSelection) selected.add(field.grid);
          else { selected.delete(field.grid); check.checked = false; }
          updateSelection();
        };
        return [check, field.cityName + ' · ' + field.grid, field.level ?? '待同步', field.product];
      })));
    } else list.append(el('p', 'dim', '本盟城池内暂无本人未占领的' + group.name));
    openConfirm('占领' + group.name, [status, list], () => submitResourceFieldChange(account, '占领', {
      type: group.type, grids: [...selected],
    }));
    updateSelection();
  } catch (error) { if (account === current) reportError(error); }
  finally { button.disabled = false; }
}

function renderResourceFields(info) {
  const fields=clear($('world-fields'));
  fields.append(el('p','dim','已占资源田 '+(info.owned??info.fields?.length??'?')+'/'+(info.maxNum??'?')));
  const groups = info.groups ?? [];
  if (!groups.length) { fields.append(el('p', 'dim', '资源田分组待同步')); return; }
  const toggles = groups.map(() => smallButton('▸'));
  const headers = ['建筑', '实际时产', '已占', '操作'];
  const box = table(headers, groups.map((group, index) => {
    const actions = el('div', 'resource-field-actions'), occupy = smallButton('占领');
    occupy.setAttribute('aria-label', '占领' + group.name);
    occupy.onclick = () => selectResourceFields(group, occupy);
    actions.append(toggles[index], occupy);
    return [group.name, group.actualPerHour == null ? '待同步' : group.productName + ' ' + fmt(group.actualPerHour) + '/小时', group.owned ?? '待同步', actions];
  }));
  box.classList.add('factory-table');
  const rows = [...box.querySelector('tbody').rows];
  const account = current;
  groups.forEach((group, index) => {
    const row = el('tr', 'factory-detail-row'), cell = el('td'), toggle = toggles[index];
    row.id = 'resource-field-group-' + group.type;
    cell.colSpan = headers.length; row.append(cell); rows[index].after(row);
    toggle.classList.add('factory-detail-toggle'); toggle.setAttribute('aria-controls', row.id);
    const paint = () => {
      const expanded = openResourceFieldGroups.has(group.type);
      row.hidden = !expanded; toggle.textContent = expanded ? '▾' : '▸';
      toggle.setAttribute('aria-expanded', String(expanded));
      toggle.setAttribute('aria-label', (expanded ? '收起' : '展开') + group.name + '资源田');
      if (!expanded || cell.childElementCount) return;
      const production = el('dl', 'resource-field-production');
      production.setAttribute('aria-label', group.name + '时产明细');
      for (const [label, value, prefix] of [
        ['地块基础产出', group.perHour, ''],
        ['联盟城池产出', group.cityPerHour, ''],
        ['世界科技', group.worldTechPerHour, '+'],
        ['职级世界科技', group.rankTechPerHour, '+'],
      ]) {
        const item = el('div');
        item.append(el('dt', '', label), el('dd', '', value == null ? '待同步' : prefix + fmt(value) + '/小时'));
        production.append(item);
      }
      cell.append(production);
      if (!group.rows.length) { cell.append(el('p','dim',group.owned===null?'资源田待同步':'暂无已占领的'+group.name)); return; }
      cell.append(table(['建筑', '基础产出', '等级', '生效状态', '操作'], group.rows.map(field => {
        const name = field.name + ' · ' + field.cityName;
        const release = smallButton('放弃', true);
        release.setAttribute('aria-label', '放弃' + name + '资源田 ' + field.grid);
        release.onclick = () => openConfirm('放弃资源田', [el('p', '', name + '，格子 ' + field.grid)],
          () => submitResourceFieldChange(account, '放弃', { grid: field.grid }));
        return [name, field.active===false?'—':field.product, field.level??'未同步', field.active===true?'生效':field.active===false?'失效':'待同步', release];
      })));
    };
    toggle.onclick = () => {
      if (openResourceFieldGroups.has(group.type)) openResourceFieldGroups.delete(group.type);
      else openResourceFieldGroups.add(group.type);
      paint();
    };
    paint();
  });
  fields.append(box);
  void refreshResourceFieldUpgrade();
}

let resourceFieldUpgradeRead = null, resourceFieldUpgradePlan = null;
const runningFieldUpgrades = new Set();
const upgradeFieldText = field => field.name + (field.level == null ? '' : ' ' + field.level + ' 级') + ' · ' + field.cityName + ' #' + field.grid;
function resourceFieldQueueRows(queue, pending, action) {
  return queue.map(({ from, to }, index) => {
    const first = index === 0;
    const release = first && pending?.released ? '已放弃 · ' : !to ? '失效 · ' : '';
    const occupy = first && action?.verify ? '核对已占领 · ' : first && pending?.occupying ? '等待占领结果 · ' : '';
    return [from ? release + upgradeFieldText(from) : first && action?.verify ? '—' : '空余名额',
      to ? occupy + upgradeFieldText(to) : '—'];
  });
}
async function refreshResourceFieldUpgrade(queryApi = call) {
  const account = current, root = $('resource-field-upgrade-plan'), button = $('resource-field-upgrade-refresh');
  if ($('tab-manual').classList.contains('hidden') || !account || snapshot.paused
    || disconnected.has(account) || resourceFieldUpgradeRead?.account === account) return;
  const read = resourceFieldUpgradeRead = { account };
  const active = () => read === resourceFieldUpgradeRead && account === current;
  button.disabled = true;
  try {
    const data = await queryApi('/api/world/fields/upgrade-plan?sameType=1');
    if (!active()) return;
    resourceFieldUpgradePlan = data.planKey && (data.action?.releaseOnly || !data.fuel?.issue) ? data : null;
    const open = new Set([...root.querySelectorAll('details[open]')].map(node => node.dataset.list));
    const first = !root.querySelector('details');
    clear(root);
    if (data.reason || data.status || data.pending) {
      const pending = data.pending && (data.pending.to ? '待核对占领 · ' + upgradeFieldText(data.pending.to)
        : '待核对放弃 · ' + upgradeFieldText(data.pending.from));
      root.append(el('div', 'dim', (data.pending && data.status) || pending || data.reason || data.status));
    }
    if (data.fallbackCount) root.append(el('div','dim','按占领比例补满空位 ' + data.fallbackCount + ' 块'));
    if (data.returnChecks?.length) root.append(el('div','dim','返航复查 · ' + data.returnChecks.map(row => row.buildingId + ' #' + row.grid).join('、')));
    if (data.pausedFleets?.length) root.append(el('div','dim','今日占田暂缓 · ' + data.pausedFleets.join('、')));
    if (data.queue.length && data.fuel) root.append(el('div', 'dim', data.fuel.issue ||
      '预计汽油 ' + fmt(data.fuel.total) + ' · 可用 ' + fmt(data.fuel.available)));
    if (data.fleetIds?.length) root.append(el('div','dim','更新舰队 ' + data.fleetIds.join('、') + ' · 最多并行 ' + data.parallel + ' 队'));
    const groups = [[1,'工厂'], [2,'绿洲'], [3,'油罐']];
    const counts = fields => groups.map(([type, name]) => name + ' ' + fields.filter(field => field?.type === type).length).join(' · ');
    const section = (id, title, headers, rows) => {
      const details = el('details');
      details.dataset.list = id;
      details.open = open.has(id) || first && id === 'queue' && rows.length > 0;
      details.append(el('summary', '', title + ' · ' + rows.length + ' 块'));
      if (rows.length) {
        const panel = el('div', 'resource-field-candidates');
        const grid = table(headers, rows);
        grid.classList.add('factory-table');
        panel.append(grid);
        details.append(panel);
      }
      root.append(details);
    };
    const fieldRows = fields => fields.map(field => [field.name, field.cityName + ' · ' + field.grid, field.level]);
    section('candidates', '可占领', ['类型','城池 · 地块','等级'], fieldRows(data.candidates));
    section('low', '可替换低级田', ['类型','城池 · 地块','等级'], fieldRows(data.low));
    if (data.inFlight?.length) section('in-flight', '占领在途', ['舰队','目标'],
      data.inFlight.map(pair => [pair.fleetId, upgradeFieldText(pair.to)]));
    section('queue', '更新队列', ['放弃','占领'], resourceFieldQueueRows(data.queue, data.pending, data.action));
    if (data.queue.length) {
      const list = root.querySelector('[data-list=queue]');
      const replacements = data.queue.map(pair => pair.from).filter(Boolean);
      list.querySelector('summary').after(el('div', 'dim',
        '放弃 ' + counts(replacements) + '，占领 ' + counts(data.queue.map(pair => pair.to))));
    }
  } catch (error) {
    if (active()) {
      resourceFieldUpgradePlan = null;
      clear(root); root.append(el('div', 'warn', error.message));
    }
  } finally {
    if (active()) {
      resourceFieldUpgradeRead = null;
      button.disabled = false;
      const run = $('resource-field-upgrade-run'), running = runningFieldUpgrades.has(account);
      run.disabled = !resourceFieldUpgradePlan || running;
      run.textContent = running ? '执行中…' : '执行全部方案';
    }
  }
}
$('resource-field-upgrade-refresh').onclick = () => refreshResourceFieldUpgrade(manualRefreshCall);
$('resource-field-upgrade-run').onclick = () => {
  const account = current, plan = resourceFieldUpgradePlan, button = $('resource-field-upgrade-run');
  if (!account || !plan || button.disabled || $('modal').open) return;
  const list = el('div','resource-field-candidates');
  const grid = table(['放弃','占领'],resourceFieldQueueRows(plan.queue,plan.pending,plan.action));
  grid.classList.add('factory-table'); list.append(grid);
  const fuel = plan.fuel.issue || '预计汽油 ' + fmt(plan.fuel.total);
  openConfirm('执行全部资源田方案', [el('p','','按顺序核对并执行 ' + plan.queue.length + ' 笔 · ' + fuel
    + (plan.parallel > 1 ? ' · 最多并行 ' + plan.parallel + ' 队' : '') + '。遇到未确认结果、方案变化或汽油不足时暂停。'),list], async () => {
    if (account !== current || runningFieldUpgrades.has(account)) return;
    runningFieldUpgrades.add(account);
    button.disabled = true;
    button.textContent = '执行中…';
    try {
      await call('/api/world/fields/upgrade', { method:'POST', body:JSON.stringify({ confirm:true, planKey:plan.planKey,sameType:true }) });
    } finally {
      runningFieldUpgrades.delete(account);
      if (account === current) {
        resourceFieldUpgradeRead = resourceFieldUpgradePlan = null;
        button.textContent = '执行全部方案';
        refreshManualWorld(true);
        void refreshResourceFieldUpgrade();
      }
    }
  }, '执行全部方案');
};

function buildingProgress(level) {
  return level > 0 ? '升级 ' + level + '→' + (level + 1) + ' 级' : '建造中';
}

async function selectBuildingSpeedUp(building, button) {
  const account = current;
  const path = '/api/world/buildings/speed-up';
  button.disabled = true;
  try {
    const quote = await call(path + '?buildingId=' + encodeURIComponent(building.buildingId));
    if (account !== current || $('modal').open || $('tab-manual').classList.contains('hidden')) return;
    const options = el('div', 'building-speed-options');
    options.setAttribute('role', 'radiogroup');
    options.setAttribute('aria-label', '加速方式');
    let selected;
    for (const option of quote.options) {
      const diamond = option.mode === 'diamond';
      const radio = el('input');
      radio.type = 'radio'; radio.name = 'building-speed-up'; radio.disabled = !!option.reason;
      radio.onchange = () => { if (radio.checked) { selected = option; $('m-ok').disabled = false; } };
      const content = el('span');
      const cost = option.cost > 0 ? (diamond ? '最多 ' + fmt(option.cost) + ' 钻石 · 至完工'
        : fmt(option.cost) + ' 个 · 缩短 ' + fmt(option.cost) + ' 分钟') : '';
      content.append(el('strong', '', diamond ? '钻石加速' : '加速器加速'));
      if (cost) content.append(el('span', 'building-speed-cost', cost));
      if (diamond && quote.diamondQuota) {
        const { used, limit } = quote.diamondQuota;
        const quota = el('span', 'dim building-speed-note', '今日已用 ' + fmt(used) + ' / ' + fmt(limit));
        quota.title = '今日已用 / 今日总额度';
        content.append(quota);
      }
      if (!diamond && quote.acceleratorQuota) {
        const { stock, reserve, available } = quote.acceleratorQuota;
        if (stock !== null) content.append(el('span', 'dim building-speed-note', '可用 ' + fmt(available) + ' / 库存 ' + fmt(stock)));
        content.append(el('span', 'dim building-speed-note', '保留 ' + fmt(reserve) + ' 个'));
      }
      if (option.reason) content.append(el('span', 'dim building-speed-note', option.reason));
      const label = el('label', 'building-speed-option');
      label.append(radio, content);
      options.append(label);
    }
    openConfirm('加速 ' + quote.target.buildingId + ' · ' + buildingProgress(quote.target.level), [options], async () => {
      if (!selected || current !== account || snapshot.paused || disconnected.has(account)) throw Error('账号状态已变化，请刷新后再试');
      button.disabled = true;
      let pending = false;
      try {
        const result = await call(path, {method:'POST', body:JSON.stringify({ ...quote.target, mode:selected.mode, maxCost:selected.cost, confirm:true })});
        pending = result.operation?.status === 'pending';
        if (!result.ok && !pending) throw Error(result.reason || result.label);
      } finally {
        if (!pending && current === account) refreshManualWorld(true);
      }
    });
    $('m-ok').disabled = true;
  } catch (error) { if (account === current) reportError(error); }
  finally { button.disabled = building.finishAt <= (Date.now() + orderClockOffset) / 1000; }
}

function productionSpeedButton(target, title) {
  const button = component('ui-speed-up-icon');
  button.classList.add('production-speed-inline');
  button.dataset.productionSpeed = target.kind;
  button.setAttribute('aria-label', '加速 ' + target.buildingId + ' 的' + title);
  button.onclick = async () => {
    const account = current;
    const path = '/api/world/production-speed-up';
    button.disabled = true;
    try {
      const quote = await call(path + '?' + new URLSearchParams(target));
      if (current !== account || $('modal').open || $('tab-manual').classList.contains('hidden')) return;
      const note = quote.cost > 0 ? '最多使用 ' + fmt(quote.cost) + ' 个加速器，缩短约 ' + fmt(quote.cost) + ' 分钟。' : '没有可用的加速器。';
      openConfirm('加速 ' + target.buildingId + ' · ' + title, [
        el('p', '', note), el('p', 'dim', '库存 ' + fmt(quote.stock) + ' · 保留 ' + fmt(quote.reserve)),
      ], async () => {
        if (current !== account || snapshot.paused || disconnected.has(account)) throw Error('账号状态已变化，请刷新后再试');
        button.disabled = true;
        let pending = false;
        try {
          const result = await call(path, { method:'POST', body:JSON.stringify({ ...quote.target, maxCost:quote.cost, confirm:true }) });
          pending = result.operation?.status === 'pending';
          if (!result.ok && !pending) throw Error(result.reason || result.label);
        } finally {
          if (!pending && current === account) refreshManualWorld(true);
        }
      }, '确认加速');
      $('m-ok').disabled = quote.cost <= 0;
    } catch (error) {
      if (current === account) reportError(error);
    } finally {
      button.disabled = target.finishAt <= (Date.now() + orderClockOffset) / 1000;
    }
  };
  return button;
}

function manualBuildingPanel() {
  const panel = el('details','config-dispatch-fold');
  panel.id = 'world-building-actions';
  const account = current, path = '/api/world/buildings/actions';
  const refresh = component('ui-button');
  refresh.type = 'button';
  refresh.textContent = '刷新条件';
  const status = el('span','dim');
  status.setAttribute('role','status');
  const bar = el('div','bar');
  bar.append(refresh,status);
  const list = el('div');
  panel.append(el('summary','','建设与升级'),bar,list);
  const names = {build:'建造',upgrade:'升级',finish:'竣工'};
  const active = () => account === current && panel.isConnected && !snapshot.paused && !disconnected.has(account);
  let loaded = false, readVersion = 0;
  const read = async (force = false, queryApi = call) => {
    if (!active() || (refresh.disabled && !force)) return;
    const version = ++readVersion, currentRead = () => active() && version === readVersion;
    refresh.disabled = true;
    status.textContent = '正在核对建设条件';
    clear(list);
    try {
      const {scope,buildings} = await queryApi(path);
      if (!currentRead()) return;
      const render = (rows) => {
        const grid = table(['建筑','条件与缺料','操作'],rows.map(row => {
          const name = names[row.action], button = component('ui-button');
          button.type = 'button';
          button.textContent = name || '施工中';
          button.disabled = !name || row.blockers.length > 0;
          button.setAttribute('aria-label',(name || '施工中') + ' ' + row.buildingId);
          button.onclick = () => {
            if (!active()) return;
            const costs = row.materials.map(({id,num}) => ({id,num}));
            const nodes = [el('p','dim',row.buildingId + ' · ' + row.level + ' → ' + (row.level+1) + ' 级')];
            if (row.materials.length) nodes.push(table(['材料','需要','可用'],row.materials.map(item => [item.name,fmt(item.num),fmt(item.available)])));
            openConfirm(name + ' ' + row.name,nodes,async () => {
              if (!active()) throw Error('账号状态已变化，请刷新后再试');
              button.disabled = true;
              let pending = false;
              try {
                const {buildingId,action,level,startAt,finishAt} = row;
                const result = await call(path,{method:'POST',body:JSON.stringify({scope,buildingId,action,level,startAt,finishAt,costs,confirm:true})});
                pending = result.operation?.status === 'pending';
              } finally {
                if (!pending && active()) { void read(); void refreshManualWorld(true); }
              }
            },name);
          };
          const building = row.name === row.buildingId ? row.name : row.name + ' · ' + row.buildingId;
          const condition = row.blockers.join('、') || (row.action === 'finish' ? '待竣工' : !row.action ? '施工中' : '条件已满足');
          return [building + (row.level > 0 ? ' · ' + row.level + ' 级' : ''),condition,button];
        }));
        grid.classList.add('factory-table','building-action-table');
        return grid;
      };
      loaded = true;
      status.textContent = '';
      const ready = buildings.filter(row => !row.locked), locked = buildings.filter(row => row.locked);
      if (ready.length) list.append(render(ready));
      if (locked.length) {
        const missing = el('details');
        missing.append(el('summary','','前置条件未满足 · ' + locked.length + ' 项'),render(locked));
        list.append(missing);
      }
      if (!buildings.length) status.textContent = '暂无待建设、升级或竣工的建筑';
    } catch (error) {
      if (currentRead()) status.textContent = error.message;
    } finally { if (version === readVersion) refresh.disabled = false; }
  };
  panel.refreshBuildingActions = read;
  refresh.onclick = () => void read(false, manualRefreshCall);
  panel.ontoggle = () => { if (panel.open && !loaded) void read(); };
  return panel;
}

function renderWorld(data) {
  orderClockOffset=Number.isFinite(data.serverNow)?data.serverNow*1000-Date.now():0;
  $('world-view').textContent = '';
  const buildingPanel = $('world-building-actions') ?? manualBuildingPanel();
  const fbox = clear($('world-factories'));
  if (data.farms?.length) {
    const heading = el('h2', '', '农田');
    if (typeof data.autoFarming === 'boolean') heading.append(el('span', 'world-section-stat', data.autoFarming ? '（游戏内自动已开）' : '（游戏内自动未开）'));
    if (data.farmCounts) heading.append(el('span', 'world-section-stat', '已有' + data.farmCounts.owned + '/在建' + data.farmCounts.building));
    fbox.append(heading);
    const plots = [...data.farms].sort((a, b) => a.plot.localeCompare(b.plot, 'zh-CN', { numeric: true }));
    const grid = el('ul', 'farm-grid');
    grid.setAttribute('role', 'list');
    grid.setAttribute('aria-label', '农田状态');
    for (const plot of plots) {
      const planted = /^(.*) · (生长中|已成熟|时间待同步)$/.exec(plot.status);
      const crop = plot.crop || planted?.[1];
      const end = crop ? plot.ripeAt : plot.status === '建造中' ? plot.buildEndsAt : null;
      const item = el('li');
      const heading = el('div', 'farm-crop-bar');
      heading.append(el('strong', 'farm-crop', crop || plot.status));
      if (crop && plot.productId && plot.plantTime && end > data.serverNow) {
        heading.append(productionSpeedButton({ kind:'farm', buildingId:plot.plot, productId:plot.productId, finishAt:end, plantTime:plot.plantTime }, crop));
      }
      item.append(heading);
      if (crop || end) {
        const done = crop ? '已成熟' : '待竣工';
        const status = el('span', 'farm-status', planted?.[2] === '已成熟' ? '已成熟' : '时间待同步');
        status.classList.toggle('is-ripe', status.textContent === '已成熟');
        if (end) {
          status.dataset.farmEnd = String(end);
          status.dataset.farmDone = done;
          status.title = (crop ? '预计成熟 ' : '预计完工 ') + new Date(end * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
        }
        item.append(status);
      }
      grid.append(item);
    }
    fbox.appendChild(grid);
  }
  const buildings = data.buildings || [];
  fbox.append(buildingPanel);
  const inProgress = buildings.filter(b => b.building || b.awaitingFinish).sort((a, b) => (a.finishAt ?? Infinity) - (b.finishAt ?? Infinity));
  fbox.append(el('h2', '', '在建'));
  if (inProgress.length) {
    const builds = table(['建筑', '进度', '剩余', '操作'], inProgress.map(b => {
      const time = el('span', 'building-time', b.awaitingFinish ? '待竣工' : '时间待同步');
      if (b.finishAt) time.dataset.buildingEnd = String(b.finishAt);
      const speedUp = component('ui-speed-up-icon');
      speedUp.dataset.buildingSpeedUp = 'true';
      speedUp.setAttribute('aria-label', '加速 ' + b.buildingId);
      speedUp.disabled = b.awaitingFinish || !b.finishAt;
      speedUp.onclick = () => selectBuildingSpeedUp(b, speedUp);
      return [{cell:b.icon, text:b.buildingId}, buildingProgress(b.level), time, speedUp];
    }));
    builds.classList.add('factory-table');
    fbox.append(builds);
  } else fbox.append(el('p', 'dim', '暂无在建建筑'));
  if (data.factories.length) {
    const title = el('h2', null, '工厂'), auto = data.factories.filter(row => row.auto).length;
    if (auto) title.append(el('span', 'world-section-stat', '（游戏内自动 ' + auto + ' 厂）'));
    fbox.appendChild(title);
    const batches=new Map((data.factoryBatches ?? []).map(row=>[row.buildingId,row]));
    fbox.appendChild(renderFactoryTable(data.factories.map(row => ({ ...row, manualBatch:batches.get(row.buildingId) }))));
  }
  renderCraftQueues(fbox, data.craftQueues, data.craftProgress);
  paintProductionTimes();
  renderResourceFields(data.resFields);
}

function renderFactoryProduction(root, data) {
  const products = new Map();
  const productRow = (id, name, icon) => {
    if (!products.has(id)) products.set(id, { name, icon, plans: new Map() });
    return products.get(id);
  };
  for (const shortage of data.factoryShortages ?? []) productRow(shortage.id, shortage.name, shortage.icon).shortage = shortage;
  for (const item of data.factoryPlans ?? []) {
    const { plans } = productRow(item.id ?? item.product, item.product, item.icon);
    const key = JSON.stringify([item.buildingId, item.reason]);
    if (plans.has(key)) plans.get(key).num += item.num;
    else plans.set(key, { ...item });
  }
  for (const backlog of data.factoryBacklog ?? []) productRow(backlog.id, backlog.name, backlog.icon).backlog = backlog;
  if (!products.size) return;

  const heading = el('h3', 'factory-production-heading', '本轮排产');
  if (data.factoryPlans?.some(item => !item.blocked)) heading.append(el('span', 'world-section-stat', '本轮拟排尚未发送'));
  const box = table(['产品', '数量', '需求与条件'], [...products.values()].map(({ name, icon, shortage, plans, backlog }) => {
    const counts = el('div', 'factory-production-counts');
    const planned = [...plans.values()].filter(item => !item.blocked).reduce((sum, item) => sum + item.num, 0);
    if (shortage) counts.append(el('div', '', '下游缺口 ' + fmt(shortage.missing)));
    if (planned) counts.append(el('div', '', '本轮拟排 ' + fmt(planned)));
    if (backlog) counts.append(el('div', '', '仍待排 ' + fmt(backlog.num)));

    const conditions = el('div');
    const sources = (backlog?.sources ?? []).filter(source => !shortage || source !== '下游工厂缺料');
    const targets = shortage?.targets ?? backlog?.dependencyTargets ?? [];
    const reasons = new Set([targets.join('、'), sources.join('、')]);
    if (shortage?.planned && shortage.planned !== planned) reasons.add('其中下游拟补 ' + fmt(shortage.planned));
    if (shortage?.reason) reasons.add(shortage.reason.replace(/；本计划尚未发送$/, ''));
    for (const item of plans.values()) {
      const type = data.factories.find(b => b.buildingId === item.buildingId)?.typeName;
      const ambiguous = type && data.factories.some(b => b.buildingId !== item.buildingId && b.typeName === type);
      const factory = ambiguous ? item.buildingId : type || item.buildingId;
      const reason = item.reason === '等待执行（尚未发送）' ? '' : item.reason?.replace(/；本计划尚未发送$/, '');
      reasons.add(factory + (item.blocked ? ' 暂缓 ' : ' ×') + fmt(item.num) + (reason ? ' · ' + reason : ''));
      if (item.fastStock) reasons.add('秒级优先 · ' + (item.timingSource === 'observed' ? '同厂实测 ' : '加成计算约 ')
        + fmt(item.seconds) + ' 秒/件');
    }
    if (backlog?.reason && (!shortage?.reason || backlog.reason !== '等待材料、仓容或队列同步')) {
      reasons.add(backlog.reason.replace(/（计划尚未发送）$/, ''));
    }
    for (const reason of reasons) if (reason) conditions.append(el('div', '', reason));
    return [{ cell:icon, text:name, iconSize:18 }, counts, conditions];
  }));
  box.classList.add('factory-table', 'factory-production-table');
  root.append(heading, box);
}

function renderFactoryBacklog(root, backlog, shortages = []) {
  if (shortages.length) {
    root.append(el('h4', '', '下游缺料待补'), table(['缺料', '缺口', '下游需求', '当前等待'], shortages.map(item => [
      { cell:item.icon, text:item.name, iconSize:18 }, String(item.missing), item.targets?.join('、') || '下游生产',
      [item.planned ? '拟排 ' + item.planned + '（尚未发送）' : '', item.reason].filter(Boolean).join('；'),
    ])));
    const shown = new Set(shortages.map(item => item.id));
    backlog = backlog?.filter(item => !shown.has(item.id) || !item.dependencyTargets?.length || item.sources.length > 1);
  }
  if (!backlog?.length) return;
  const details = el('details');
  details.append(el('summary', '', '控制台待排产 · ' + backlog.length + ' 种产品'),
    table(['产品', '待排数量', '需求来源', '当前条件'], backlog.map(item => [
      { cell:item.icon, text:item.name, iconSize:18 }, String(item.num), item.sources.join('、')
        + (item.dependencyTargets?.length ? '（' + item.dependencyTargets.join('、') + '）' : ''), item.reason,
    ])));
  root.append(details);
}

const worldReads = new Map();
let displayedWorldAccount;
let queuedWorldRefresh = null;
function activeWorldView() {
  if (!$('tab-manual').classList.contains('hidden')) return 'base';
  if (!$('tab-dailies').classList.contains('hidden')) return 'orders';
  if (!$('tab-inventory').classList.contains('hidden')) {
    if (!$('inventory-materials').hidden) return 'inventory';
    if (!$('warehouse-forge').hidden && $('warehouse-forge').open) return 'forge';
  }
  return null;
}
function queueManualWorldRefresh() {
  const account = current, view = activeWorldView();
  if (!account || !view || snapshot.paused || disconnected.has(account)) return;
  const read = worldReads.get(view);
  if (read?.account === account) {
    read.again = true;
    return;
  }
  if (queuedWorldRefresh?.account === account && queuedWorldRefresh.view === view) return;
  const refresh = { account, view };
  queuedWorldRefresh = refresh;
  setTimeout(() => {
    if (queuedWorldRefresh !== refresh) return;
    queuedWorldRefresh = null;
    if (account !== current || view !== activeWorldView() || snapshot.paused || disconnected.has(account)) return;
    const pending = worldReads.get(view);
    if (pending?.account === account) pending.again = true;
    else void refreshManualWorld();
  }, 250);
}
function refreshManualWorld(force = false, queryApi = call) {
  const view = activeWorldView();
  const account = current;
  const available = account && !snapshot.paused && !disconnected.has(account);
  if (displayedWorldAccount !== account || view && !available) {
    $('inventory-status').textContent='正在读取库存';
    if (displayedWorldAccount !== account) { openFactoryRows.clear(); openResourceFieldGroups.clear(); }
    displayedWorldAccount = account;
    resetInventory();
    worldReads.clear();
    resourceFieldUpgradeRead = null;
    resourceFieldUpgradePlan = null;
    $('resource-field-upgrade-run').disabled = true;
    $('resource-field-upgrade-run').textContent = runningFieldUpgrades.has(account) ? '执行中…' : '执行全部方案';
    clear($('resource-field-upgrade-plan'));
    for (const id of ['world-factories', 'world-orders', 'world-stock', 'world-fields', 'warehouse-forge-queues']) clear($(id));
    $('world-orders').textContent=!account?'请选择账号':!available?'连接账号后查看订单':'正在读取订单…';
    $('world-view').textContent = !account ? '请先选择账号' : !available ? '账号已断开连接' : '正在读取基地数据…';
    $('warehouse-forge-queues').textContent = available ? '正在读取装备厂…' : '连接当前角色后查看装备厂';
  }
  $('resource-field-upgrade-refresh').disabled = !available || resourceFieldUpgradeRead?.account === account;
  if (!available || !view) return;
  const pending = worldReads.get(view);
  if (!force && pending) return pending.job;
  const read = { account, again:false };
  worldReads.set(view,read);
  const active = () => worldReads.get(view) === read && current === account && activeWorldView() === view &&
    !snapshot.paused && !disconnected.has(account);
  read.job = queryApi('/api/world?view=' + view).then(data => {
    if (!active()) return;
    if (view === 'orders') {
      orderClockOffset = Number.isFinite(data.serverNow) ? data.serverNow * 1000 - Date.now() : 0;
      renderResidentOrders(data);
    } else if (view === 'inventory') renderInventory(data.stock);
    else if (view === 'forge') {
      orderClockOffset = Number.isFinite(data.serverNow) ? data.serverNow * 1000 - Date.now() : 0;
      renderCraftQueues(clear($('warehouse-forge-queues')), data.craftQueues, null, true);
      paintProductionTimes();
    }
    else {
      productionBatchEnds.clear();
      renderWorld(data);
    }
  }).catch(error => {
    if (!active()) return;
    if (view === 'orders') $('world-orders').textContent = '订单读取失败，请刷新重试';
    else if (view === 'inventory') $('inventory-status').textContent = '库存读取失败，请重试';
    else if (view === 'forge') $('warehouse-forge-queues').textContent = '装备厂读取失败，请刷新重试';
    else $('world-view').textContent = '基地数据读取失败，可点「刷新数据」重试。';
    reportError(error, undefined, { notify:force });
  }).finally(() => {
    if (worldReads.get(view) !== read) return;
    const again = read.again && active();
    worldReads.delete(view);
    if (again) queueManualWorldRefresh();
  });
  return read.job;
}
$('resident-orders-refresh').onclick=()=>refreshManualWorld(true, manualRefreshCall);
$('inventory-refresh').onclick=()=>refreshManualWorld(true, manualRefreshCall);
$('warehouse-forge').ontoggle=()=>{ if (activeWorldView() === 'forge') void refreshManualWorld(); };
$('world-plan').onclick = () => refreshManualWorld(true, manualRefreshCall);

// ---- 英雄 ------------------------------------------------------------------
function renderAppointments(data) {
  const box = clear($('appoint-table'));
  box.appendChild(el('div', 'dim', '已任命 ' + data.occupied + '/' + data.slots.length + ' 个开放职位'));
  if (data.slots.length) box.appendChild(table(['职位', '效果', '英雄'], data.slots.map(slot => [String(slot.id), slot.effect, slot.hero || '空缺'])));
}
bindGameAction('appoint-view', async () => {
  const account = current;
  const result = await manualRefreshCall('/api/appointments');
  if (account === current) renderAppointments(result);
});
bindGameAction('appoint-run', async () => {
  const account = current;
  const result = await call('/api/appointments/run', { method: 'POST', body: JSON.stringify({ confirm: true }) });
  if (account === current) renderAppointments(result);
});
// 技能是一串等级，原始形状是 [1,0,0,0]，直接摆给用户看没意义，只说练了几项。
function skillText(levels) {
  const list = levels || [];
  if (!list.length) return '—';
  const raised = list.filter((level) => level > 0);
  return raised.length ? '已升 ' + raised.length + '/' + list.length : '未升级';
}

function renderHeroes(data) {
  const box = clear($('hero-table'));
  const planned = new Map();
  for (const step of data.steps) {
    if (!planned.has(step.heroId)) planned.set(step.heroId, []);
    const change = step.from + ' → ' + step.to;
    const action = step.kind === 'level' ? '升级 ' + change + ' 级 · ' + fmt(step.exp) + ' 经验'
      : step.kind === 'star' ? '升星 ' + change + ' 星 · ' + fmt(step.fragments) + ' 碎片' + (step.universal ? '（含万能）' : '')
      : '技能 ' + (step.slot + 1) + ' · ' + change + ' · ' + step.item + ' ×' + fmt(step.num);
    planned.get(step.heroId).push(action);
  }
  $('hero-view').textContent = planned.size ? '涉及 ' + planned.size + ' 位英雄' : data.text;
  if (!planned.size) return;
  box.appendChild(table(['英雄', '等级', '星级', { label: '战力', num: true }, '技能', '计划'], data.heroes.filter(hero => planned.has(hero.heroId)).map((hero) => [
    { cell: hero.head || hero.icon, text: hero.heroId },
    'lv' + hero.level,
    hero.star + ' 星',
    { num: true, text: fmt(hero.power) },
    skillText(hero.skillLevels),
    planned.get(hero.heroId).reduce((details, action) => {
      details.append(el('div', '', action));
      return details;
    }, el('div')),
  ])));
}

async function refreshHeroPlan(interactive = false) {
  if (interactive) showFeedback('hero-preview', '正在计算养成计划…');
  try {
    renderHeroes(await call('/api/heroes',undefined,{manualRefresh:interactive}));
    if (interactive) showFeedback('hero-preview', '养成计划已更新', 'success');
  } catch (error) {
    dismissFeedback('hero-preview');
    reportError(error);
  }
}
$('hero-plan').onclick = () => void refreshHeroPlan(true);
bindGameAction('hero-run', async () => {
  showFeedback('hero-action', '正在执行养成计划…');
  try {
    const data = await call('/api/heroes/run', { method: 'POST', body: JSON.stringify({ confirm: true }) });
    showFeedback('hero-action', '发出 ' + data.sent + ' 个请求，失败 ' + data.failed + '，跳过 ' + data.skipped
      + '，耗时 ' + Math.round(data.ms / 1000) + ' 秒', data.failed ? 'warning' : 'success');
    void refreshHeroPlan();
  } catch (error) {
    dismissFeedback('hero-action');
    reportError(error);
  }
});

// ---- 日常 ------------------------------------------------------------------
const DAILY_LABEL = { ready: '可做', paid: '需付费', partial: '部分可做', waiting: '等待中', done: '已完成', blocked: '不可用', error: '出错', unknown: '未知' };

function dailyOperation(entry, account) {
  const cell = el('div', 'daily-operation');
  if (!entry.manual?.token) {
    const reason = entry.manual?.reason || '请重新探测';
    cell.textContent = reason === entry.reason ? '暂无操作' : reason;
    cell.title = reason; return cell;
  }
  const button = smallButton(entry.manual.label);
  button.disabled = pendingDailyAccounts.has(account) || snapshot.paused || disconnected.has(account);
  button.onclick = async () => {
    if (account !== current || snapshot.paused || disconnected.has(account) || pendingDailyAccounts.has(account)) return;
    pendingDailyAccounts.add(account); button.disabled = true; button.textContent = '执行中…';
    showFeedback('daily-action', '正在处理“' + entry.task.title + '”…');
    let outcome;
    try {
      outcome = await call('/api/dailies/single', { method: 'POST', body: JSON.stringify({ confirm: true, token: entry.manual.token, paid: isChecked($('dailies-paid')) }) });
    } catch (error) { if (account === current) { dismissFeedback('daily-action'); reportError(error); } }
    finally {
      pendingDailyAccounts.delete(account);
      if (account === current) {
        await refreshDailyView();
        if (account === current && outcome) showFeedback('daily-action', outcome.label, outcome.ok === false ? 'warning' : 'success');
      }
    }
  };
  cell.appendChild(button); return cell;
}
function renderDailies(data, account = current) {
  if (account !== current) return;
  dailyAccount = account;
  const box = clear($('dailies-table'));
  const taskTable = table(['任务', '进度', '状态', '动作 / 原因', '完成操作'], data.tasks.map((entry) => [
    entry.task.title,
    entry.task.progress + '/' + entry.task.targetProgress,
    chip(entry.status, DAILY_LABEL[entry.status] || entry.status),
    entry.status === 'ready' || entry.status === 'paid' || entry.status === 'partial'
      ? (entry.actions || []).map((a) => a.cost || a.request).join('；') || '直接完成'
      : (entry.reason || ''),
    dailyOperation(entry, account),
  ]));
  taskTable.classList.add('daily-tasks');
  box.appendChild(taskTable);
  if (data.chests) {
    const line = (label, chest) => {
      const tiers = chest.tiers || [];
      const tail = tiers.length
        ? '第 ' + tiers.map((t2) => t2.id).join(' / ') + ' 档'
        : (chest.nextAt == null ? '这一季的档位都领完了' : '下一档要 ' + chest.nextAt + ' 点活跃');
      return [label, chest.activity + ' 活跃', chip(tiers.length ? 'ready' : 'done', tiers.length ? '可领' : '不欠'), tail];
    };
    box.appendChild(table(['活跃奖励', '活跃度', '状态', '动作 / 原因'], [
      line('每日宝箱', data.chests.daily),
      line('每周宝箱', data.chests.weekly),
    ]));
  }
  if (data.gift) {
    const free = data.gift.freeAvailable;
    box.appendChild(table(['每日礼包', '状态', '动作 / 原因'], [
      ['每日精选赠礼', chip(free ? 'ready' : 'done', free ? '可领' : '已领'),
        free ? '免费，一键领取会顺手领掉' : '今天那份已经领过了，明天 0 点重置'],
    ]));
  }
}

async function refreshDailyView(queryApi = call) {
  const account = current, version = ++dailyVersion;
  if (!account || snapshot.paused || disconnected.has(account)) {
    clear($('dailies-table')); $('dailies-hint').textContent = snapshot.paused ? '账号已暂停' : '请先连接当前账号'; return;
  }
  $('dailies-hint').textContent = '';
  try {
    const data = await queryApi('/api/dailies');
    if (account !== current || version !== dailyVersion) return;
    renderDailies(data, account);
    $('dailies-hint').textContent = '';
  } catch (error) {
    if (account !== current || version !== dailyVersion) return;
    reportError(error);
  }
}
$('dailies-plan').onclick = () => refreshDailyView(manualRefreshCall);

let shopKind = 'discount', shopCatalogOwner = null, shopCatalogVersion = 0;
const shopCatalogCache = new Map(), shopCatalogReads = new Map();
const shopRefreshTime = new Intl.DateTimeFormat('zh-CN', { timeZone:'Asia/Shanghai',
  month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
function resetShopCatalog(preserveCache = false) {
  if (!preserveCache) { shopCatalogCache.clear(); shopCatalogReads.clear(); }
  shopCatalogOwner = null;
  shopCatalogVersion++;
  clear($('shop-catalog-results'));
  $('shop-catalog-summary').textContent = '';
  $('shop-catalog-status').textContent = '';
  $('shop-catalog-read').disabled = false;
}
function shopShelfCurrent(data, receivedAt) {
  if (!Number.isFinite(data?.checkedAt)) return false;
  const now = data.checkedAt + (Date.now()-receivedAt)/1000;
  const dayEnd = (Math.floor((data.checkedAt+28800)/86400)+1)*86400-28800;
  return now < dayEnd && [data.nextRefreshTime,data.halfPriceUntil].every(end => !(end > data.checkedAt) || now < end);
}
function cachedShopCatalog(shop) {
  const entry = shopCatalogCache.get(shop);
  return entry?.owner === current && shopShelfCurrent(entry.data,entry.receivedAt) ? entry : null;
}
function readShopShelf(shop, queryApi = call) {
  return shareDisplayRead(shopCatalogReads, shop, queryApi, async update => {
    const owner = current, startedAt = Date.now();
    const data = await queryApi('/api/shops/catalog?shop='+encodeURIComponent(shop),undefined,{quiet:true});
    if (current === owner) update(() => {
      if (data.reason) shopCatalogCache.delete(shop);
      else shopCatalogCache.set(shop,{ owner,data,receivedAt:Date.now(),quoteUntil:startedAt+(data.quoteValidForMs??0) });
    });
    return data;
  });
}
function shopAsset(icon, text) {
  if (!icon) return el('span', '', text);
  const node = el('span', 'shop-asset');
  const image = iconEl(icon, 18, text);
  image.setAttribute('aria-hidden', 'true');
  image.querySelector('img')?.addEventListener('error', () => image.remove(), { once: true });
  node.append(image, el('span', '', text));
  return node;
}
function shopRewards(rewards, quantity = 1) {
  if (!rewards?.length) return el('span', '', '商品待同步');
  const node = el('span');
  rewards.forEach((reward, index) => {
    if (index) node.append('、');
    node.append(shopAsset(reward.icon, reward.name + ' ×' + fmt(reward.count * quantity)));
  });
  return node;
}
function shopQuantityPicker(limit, label, onChange) {
  const controls = el('div','shop-quantity');
  const value = el('span','shop-quantity-value','1 份');
  const range = el('input');
  range.type = 'range'; range.min = '1'; range.max = String(limit); range.step = '1'; range.value = '1';
  range.setAttribute('aria-label',label);
  range.setAttribute('aria-valuetext',value.textContent);
  const setQuantity = next => {
    range.value = String(next);
    value.textContent = fmt(next)+' 份';
    range.setAttribute('aria-valuetext',value.textContent);
    onChange(next);
  };
  range.oninput = () => setQuantity(range.valueAsNumber);
  const max = smallButton('最大'); max.type = 'button'; max.onclick = () => setQuantity(limit);
  controls.append(range,value,max);
  return controls;
}
async function openShopTrade(shop, row) {
  const owner = current, cached = cachedShopCatalog(shop);
  if (shop !== 'ad' && cached && Date.now() < cached.quoteUntil) return confirmShopTrade(shop,row);
  const latest = await refreshShopCatalog({ preserve:true });
  if (!latest || owner !== current || shop !== shopKind) return;
  const fresh = row.id ? latest.products.find(item=>item.id===row.id) : latest.refresh;
  const rewardKey = item => JSON.stringify(item?.rewards?.map(({id,count})=>[id,count]));
  if (!fresh?.quote || (row.id && rewardKey(fresh) !== rewardKey(row))) {
    $('shop-catalog-status').textContent = fresh?.blockedReason || '货架已更新，请重新选择';
    return;
  }
  confirmShopTrade(shop,fresh);
}
function confirmShopTrade(shop, row) {
  const account = current, version = shopCatalogVersion;
  const refresh = !row.id, operation = refresh ? 'refresh' : 'buy';
  const costName = refresh ? '钻石' : row.price.name;
  const title = refresh ? '刷新游戏货架' : shop === 'ad' ? '领取商品' : '购买商品';
  const limit = refresh ? 1 : row.maxQuantity ?? 1;
  let quantity = 1;
  const goods = el('p'), payment = el('p');
  const drawQuote = () => {
    if (refresh) goods.textContent = '确认更换本期折扣商店货架';
    else clear(goods).append(shopRewards(row.rewards, quantity));
    const cost = refresh ? row.cost : row.price.count*quantity;
    if (cost) clear(payment).append('合计 ', shopAsset(refresh ? row.icon : row.price.icon, costName + ' ' + fmt(cost)));
    else payment.textContent = shop === 'ad' ? '按账号广告权益处理' : '本次免费';
  };
  const body = [goods];
  if (!refresh && limit > 1) {
    body.push(shopQuantityPicker(limit,'购买数量',next => {
      quantity = next;
      drawQuote();
    }));
  }
  drawQuote();
  body.push(payment);
  openConfirm(title,body,async()=>{
    if (account !== current || shop !== shopKind || version !== shopCatalogVersion) return;
    const status = $('shop-catalog-status'), button = $('shop-catalog-read');
    const actions = [...$('shop-catalog-results').querySelectorAll('button,input')];
    actions.forEach(node=>{node.disabled=true;});button.disabled=true;status.textContent='正在核对交易…';
    let result;
    try {
      result=await call('/api/shops/action',{ method:'POST',body:JSON.stringify({
        shop,operation,id:row.id,quantity,quote:row.quote,confirm:true,
      }) },{quiet:true});
    } catch (error) { result={ status:'rejected', reason:error.message }; }
    if (account === current) {
      shopCatalogCache.delete(shop);
      for (const entry of shopCatalogCache.values()) entry.quoteUntil = 0;
    }
    if (account !== current || shop !== shopKind || version !== shopCatalogVersion) return;
    const refreshed=await refreshShopCatalog({ preserve:result.status === 'confirmed' && !refresh && shop === 'discount' });
    if (account === current && shop === shopKind && shopCatalogVersion === version+1) {
      status.textContent = result.status === 'confirmed' ? '交易已核对'+(refreshed ? '' : ' · 货架待刷新')
        : (result.status === 'pending' ? '交易待核对 · ' : '')+(result.reason ?? '操作未完成');
    }
  },refresh?'确认换货架':shop==='ad'?'领取':'购买');
}
async function checkShopTrade() {
  const owner=current, shop=shopKind, version=shopCatalogVersion;
  const status=$('shop-catalog-status'), button=$('shop-catalog-check');
  button.disabled=true;
  try {
    const data=await manualRefreshCall('/api/shops/check',{method:'POST',body:JSON.stringify({shop})},{quiet:true});
    if(current!==owner||shopKind!==shop||shopCatalogVersion!==version)return;
    await refreshShopCatalog();
    if(current===owner&&shopKind===shop&&shopCatalogVersion===version+1)
      status.textContent=data.confirmed.length?'已确认 '+data.confirmed.length+' 笔交易':'暂无足够证据确认原交易';
  }catch(error){if(current===owner&&shopKind===shop&&shopCatalogVersion===version)status.textContent=error.message;}
  finally{button.disabled=false;}
}
function shopOffer(shop, item, select) {
  const offer = el('li', 'shop-offer');
  offer.dataset.shopOffer = String(item.id);
  const action = item.vipLocked ? null : (select ?? (item.quote ? () => openShopTrade(shop,item) : null));
  const card = el(action ? 'button' : 'div', 'shop-offer-card');
  if (action) {
    card.type = 'button';
    card.onclick = action;
  } else card.setAttribute('aria-disabled','true');
  const goods = el('span', 'shop-offer-goods');
  for (const reward of item.rewards) {
    const product = el('span', 'shop-offer-product');
    const name = el('span', '', reward.name + ' ');
    name.append(el('span', 'qty', '×' + fmt(reward.count)));
    product.append(iconEl(reward.icon, 26, reward.name, true), name);
    goods.append(product);
  }
  if (!item.rewards.length) goods.append(el('span', 'dim', '商品待同步'));

  const price = el('span', 'shop-offer-price');
  const unitPrice = item.price
    ? item.price.name + (item.price.count ? ' ' + fmt(item.price.count) : '') : '价格待同步';
  if (item.price?.icon && item.price.count > 0) {
    const coin = iconEl(item.price.icon, 14, item.price.name, true);
    const currency = el('span', 'sr-only', item.price.name + ' ');
    price.append(coin, currency, el('span', '', fmt(item.price.count)));
    price.title = unitPrice;
    coin.querySelector('img')?.addEventListener('error', () => {
      coin.remove();
      currency.classList.remove('sr-only');
    }, { once: true });
  } else {
    price.textContent = unitPrice;
  }
  const limit = item.soldOut ? (shop === 'ad' ? '已领完' : '已售罄') : item.unlimited ? '不限购'
    : item.remaining === null ? '待同步' : '余' + fmt(item.remaining) + '份';
  const meta = el('span', 'shop-offer-meta');
  meta.append(price, el('span', 'dim', limit));
  card.append(goods, meta);
  if (item.requirements.length) card.append(el('span','dim',item.requirements.join(' · ')));
  const blockedReason = item.blockedReason || '暂不可操作';
  if (!action && !item.soldOut && !item.vipLocked && !blockedReason.startsWith('余额不足'))
    card.append(el('span','dim',blockedReason));
  offer.append(card);
  return offer;
}
async function refreshShopCatalog({ preserve = false, useCache = false, queryApi = call } = {}) {
  const target = $('shop-catalog-results');
  const previous = preserve ? target.querySelector('[data-shop-offers]') : null;
  if (previous) shopCatalogVersion++; else resetShopCatalog(true);
  const owner = current, shop = shopKind, version = shopCatalogVersion;
  shopCatalogOwner = owner;
  const status = $('shop-catalog-status'), button = $('shop-catalog-read'), summary = $('shop-catalog-summary');
  if (!previous) summary.textContent = '';
  if (!owner || snapshot.paused || disconnected.has(owner)) { status.textContent = '连接账号后可读取'; return; }
  const stored = useCache ? cachedShopCatalog(shop) : null;
  if (!stored) { status.textContent = '读取商品中…'; button.disabled = true; }
  const active = () => current === owner && shopCatalogVersion === version;
  try {
    const data = stored?.data ?? await readShopShelf(shop, queryApi);
    if (!active()) return;
    if (data.reason) { status.textContent = data.reason; return; }
    const root=previous ? el('div') : target;
    if (data.refresh) {
      const shelf=data.refresh, bar=el('div','bar');
      const label=shelf.cost==null?'刷新游戏货架':'刷新游戏货架 · '+(shelf.cost?'钻石 '+fmt(shelf.cost):'免费')
        +(shelf.remaining==null?'':' · 余 '+fmt(shelf.remaining)+' 次');
      const change=smallButton(label);
      change.disabled=!shelf.quote;change.onclick=()=>openShopTrade(data.shop.id,shelf);
      bar.append(change);
      if(shelf.blockedReason) bar.append(el('span','dim',shelf.blockedReason));
      root.append(bar);
    }
    if (data.pending?.length) {
      const check=smallButton('核对交易');check.id='shop-catalog-check';check.onclick=checkShopTrade;
      const bar=el('div','bar');bar.append(el('span','dim',data.pending.length+' 笔交易待核对'),check);root.append(bar);
    }
    const notes = [];
    const refreshAt = new Date(data.nextRefreshTime * 1000);
    if (data.nextRefreshTime > data.checkedAt && Number.isFinite(refreshAt.getTime()))
      notes.push('刷新 ' + shopRefreshTime.format(refreshAt));
    if (Number.isSafeInteger(data.refreshCount)) notes.push('已刷新 ' + fmt(data.refreshCount) + ' 次');
    for (const { name, count } of data.currencies ?? []) notes.push(name + ' ' + (count == null ? '待同步' : fmt(count)));
    summary.textContent = notes.join(' · ');
    if (!data.products.length) {
      if (previous) target.replaceChildren(...root.children);
      status.textContent = '当前货架没有商品';
      return data;
    }
    status.textContent = notes.length ? '' : '已读取';
    const offers = el('ul', 'shop-catalog-grid');
    offers.setAttribute('role', 'list');
    const updated = data.products.map(item => shopOffer(data.shop.id, item));
    offers.append(...updated);
    offers.dataset.shopOffers = data.shop.id;
    if (!previous) { root.append(offers); return data; }
    const existing = [...previous.children];
    if (existing.length !== updated.length || updated.some((offer, index) => offer.dataset.shopOffer !== existing[index].dataset.shopOffer)) {
      target.replaceChildren(...root.children,offers);
      return data;
    }
    for (const sibling of [...target.children]) if (sibling !== previous) sibling.remove();
    previous.before(...root.children);
    updated.forEach((offer, index) => existing[index].replaceChildren(...offer.children));
    return data;
  } catch (error) { if (active()) status.textContent = error.message; }
  finally { if (active()) button.disabled = false; }
}
$('shop-catalog-read').onclick = () => refreshShopCatalog({preserve:true,queryApi:manualRefreshCall});
$('shop-catalog-tabs').onclick = event => {
  const button = event.target.closest('[data-shop-catalog]');
  if (!button || button.dataset.shopCatalog === shopKind) return;
  shopKind = button.dataset.shopCatalog;
  $('shop-catalog-settings').dataset.menuRoute = '#config-group-' + shopKind + '-shop';
  for (const tab of $('shop-catalog-tabs').querySelectorAll('[data-shop-catalog]')) tab.setAttribute('aria-selected', String(tab === button));
  void refreshShopCatalog({ useCache:true });
};

let leagueOrderOwner = null, leagueOrderVersion = 0;
function resetLeagueOrder() {
  leagueOrderOwner = null;
  leagueOrderVersion++;
  clear($('league-order-list'));
  $('league-order-status').textContent = '';
  $('league-order-read').disabled = false;
}
function paintLeagueOrder(state, owner) {
  if (current !== owner) return;
  const root = clear($('league-order-list'));
  $('league-order-status').textContent = state.recoveryPending ? '前次队伍操作待核对' : '';
  const preview = { ...(state.preview ?? {formations:[]}), pets:lineupPetCatalog };
  const heroes = new Map((preview.heroes ?? []).map(hero=>[hero.heroId,hero]));
  for (const [index,team] of (state.teamDetails ?? []).entries()) {
    const edit = smallButton('编辑阵容');
    edit.setAttribute('aria-label','编辑积分赛 ' + team.title);
    edit.onclick = () => { if (current === owner) void openGameFormationEditor(team,edit,state); };
    const controls = [edit];
    for (const offset of [-1,1]) {
      const to = index + offset, move = smallButton(offset < 0 ? '↑' : '↓');
      move.setAttribute('aria-label',(offset < 0 ? '上移' : '下移') + '第 ' + (index+1) + ' 队');
      move.disabled = to < 0 || to >= state.teams.length;
      move.onclick = () => openConfirm('调整积分赛队序', [el('p','','交换第 '+(index+1)+' 队和第 '+(to+1)+' 队')], async () => {
        if (current !== owner) return;
        const version = ++leagueOrderVersion;
        for (const action of root.querySelectorAll('button')) action.disabled = true;
        $('league-order-read').disabled = true;
        try {
          const next = await call('/api/league/order',{ method:'POST',body:JSON.stringify({ from:index+1,to:to+1,token:state.token,confirm:true }) });
          if (current === owner && version === leagueOrderVersion) paintLeagueOrder(next,owner);
        } catch (error) { if (current === owner && version === leagueOrderVersion) $('league-order-status').textContent = error.message; }
        finally { if (version === leagueOrderVersion) $('league-order-read').disabled = false; }
      }, '确认换位');
      controls.push(move);
    }
    root.append(renderGameLineupTeam(team,preview,heroes,()=>current===owner,controls));
  }
}
$('league-order-read').onclick = async () => {
  resetLeagueOrder();
  const owner = leagueOrderOwner = current, version = leagueOrderVersion;
  const button = $('league-order-read'), status = $('league-order-status');
  if (!owner || snapshot.paused || disconnected.has(owner)) { status.textContent = '连接账号后可读取'; return; }
  button.disabled = true;
  status.textContent = '读取队序中…';
  try {
    const state = await manualRefreshCall('/api/league/order',undefined,{quiet:true});
    if (current === owner && version === leagueOrderVersion) paintLeagueOrder(state,owner);
  } catch (error) { if (current === owner && version === leagueOrderVersion) status.textContent = error.message; }
  finally { if (version === leagueOrderVersion) button.disabled = false; }
};

bindGameAction('dailies-run', async () => {
  const account = current;
  const paid = isChecked($('dailies-paid'));
  showFeedback('daily-action', '正在执行日常任务…');
  try {
    const data = await call('/api/dailies/run', { method: 'POST', body: JSON.stringify({ confirm: true, paid }) });
    if (account !== current) return;
    const failures = data.results.filter(r => r.ok === false).length;
    showFeedback('daily-action', '完成 ' + data.results.filter(r => r.ok).length + ' 个动作，失败 ' + failures
      + '，领取奖励 ' + data.claimed.length + ' 个，耗时 ' + Math.round(data.ms / 1000) + ' 秒', failures ? 'warning' : 'success');
    renderDailies(data);
  } catch (error) {
    dismissFeedback('daily-action');
    reportError(error);
  }
});

// ---- 表格 ------------------------------------------------------------------
// 单元格可以是字符串、{num}、{chip}、{cell: 图标项}、{cells: [图标项]}
function putCell(td, spec) {
  if (spec == null) return;
  if (spec instanceof Node) {
    td.appendChild(spec);
    return;
  }
  if (typeof spec !== 'object') {
    td.textContent = spec;
    return;
  }
  if (spec.num) {
    td.classList.add('num');
    td.textContent = spec.text;
    return;
  }
  if (spec.chip) {
    td.appendChild(chip(spec.chip, spec.text));
    return;
  }
  if ('cell' in spec || spec.cells) {
    const list = spec.cells ?? [{ name: spec.text, icon: spec.cell }];
    if (spec.prefix) td.appendChild(el('span', 'dim', spec.prefix));
    for (const entry of list) {
      const who = el('span', 'who-cell');
      if (entry?.icon) who.appendChild(iconEl(entry.icon, spec.iconSize ?? 26, entry.name, spec.iconSize != null));
      who.appendChild(el('span', null, entry ? entry.name + (entry.num != null ? ' x' + fmt(entry.num) : '') : spec.text));
      td.appendChild(who);
      td.appendChild(document.createTextNode(' '));
    }
    if (!list.length) td.appendChild(el('span', 'dim', '齐'));
    return;
  }
  td.textContent = spec.text || '';
}

let weekOrderVersion = 0;
function weekOrderContent() {
  return activityHubContent('week-merchant') ?? (!$('tab-dailies').classList.contains('hidden') ? $('activities-order') : null);
}
async function refreshWeekOrder(queryApi = call) {
  const materials = weekOrderContent();
  if (!materials) return;
  const inActivity = materials === activityHubContent('week-merchant');
  const version=++weekOrderVersion,account=current;
  const valid = () => version === weekOrderVersion && account === current && weekOrderContent() === materials;
  if(materials.dataset.owner!==account){clear(materials);materials.dataset.owner=account||'';}
  if(!account||snapshot.paused||disconnected.has(account)){materials.textContent='连接账号后查看材料需求';return;}
  if(!materials.children.length)materials.textContent='正在读取周订单材料…';
  try{
    const data=await queryApi('/api/activities');
    if(!valid())return;
    clear(materials);
    if (data.orderProgress) {
      const { delivered, total } = data.orderProgress;
      const status = el('div', 'week-order-progress', delivered == null ? '订单交付进度待同步'
        : '已交付 ' + fmt(delivered) + (total ? '/' + fmt(total) + ' 单' : ' 单 · 总数待同步'));
      if (inActivity && delivered != null && total) {
        const meter = el('progress');
        meter.max = total;
        meter.value = delivered;
        meter.setAttribute('aria-label', '本期商人订单交付进度');
        status.append(meter);
      }
      materials.append(status);
    }
    if(data.order?.materials.length&&!data.order.finished){
      const order=data.order;
      const run=(action,payload,detail)=>openConfirm(action==='buy'?'钻石购买材料':'提交整份周订单',[el('p','',detail)],async()=>{
        if(account!==current)throw Error('账号已切换，请刷新');
        const result=await call('/api/week-order/'+action,{method:'POST',body:JSON.stringify({confirm:true,orderKey:order.orderKey,...payload})});
        if(account===current){showFeedback('week-order',result.message);await refreshWeekOrder();}
      });
      const submit=smallButton('提交整单');submit.disabled=!order.ready;
      submit.onclick=()=>run('submit',{},order.materials.map(r=>r.name+' ×'+r.required).join('、'));
      if (inActivity) {
        const missing = order.materials.filter(row => row.missing > 0).length;
        const status = order.reservationReason || (order.ready ? '材料已齐，可以提交整单。'
          : missing ? '当前订单还缺 ' + missing + ' 种材料。' : '当前订单暂不可提交。');
        const header = el('div', 'activity-order-status');
        header.append(el('p', 'dim', status), submit);
        materials.append(header);
      } else {
        materials.append(submit);
        if (order.reservationReason) materials.append(el('p', 'dim', order.reservationReason));
      }
      const headers = inActivity ? ['材料','需用','库存','还缺','生产来源','钻石补购'] : ['材料','需要','库存','缺口','来源','购买'];
      materials.append(table(headers,order.materials.map(r=>{
        const cost=r.price*r.missing,buy=smallButton((inActivity ? fmt(cost) : cost)+' 钻');
        buy.onclick=()=>run('buy',{itemId:r.id,quantity:r.missing,cost},r.name+' ×'+r.missing+'，共 '+cost+' 钻石');
        let source=r.seed?'农田 · '+r.farmStatus:r.factory?r.factory.name+' · 需'+r.factory.required+'级（'+(r.factory.level==null?'未同步':r.factory.level+'级')+'）':'—';
        if (inActivity && (r.seed || r.factory)) {
          source = el('div', 'activity-order-source');
          const state = r.seed ? r.farmStatus : (r.factory.level == null ? '等级待同步' : '当前 ' + r.factory.level + ' 级') + ' / 需 ' + r.factory.required + ' 级';
          source.append(el('span', '', r.seed ? '农田' : r.factory.name), el('span', 'dim', state));
        }
        const shortage = r.missing ? (inActivity ? el('strong', 'activity-order-shortage', String(r.missing)) : String(r.missing)) : inActivity ? '已齐' : '齐';
        return [r.name,String(r.required),String(r.owned),shortage,source,r.missing&&r.price?buy:r.missing?'无售价':'—'];
      })));
    }else materials.append(el('p','',data.orderError?'材料未同步，请刷新重试':!data.order?'本期未开放周订单':data.order.finalReady?'本期周订单已全部交付，最终奖励待领取。':data.order.finished?'本期周订单已完成':'当前没有材料需求'));
  }catch{if(valid())materials.textContent='材料需求读取失败，请刷新重试';}
}
$('activities-refresh').onclick=()=>refreshWeekOrder(manualRefreshCall);

function table(headers, rows) {
  const box = component('ui-table');
  const head = box.querySelector('thead tr');
  const headCell = head.firstElementChild;
  headCell.remove();
  for (const h of headers) {
    const th = headCell.cloneNode(false);
    th.textContent = typeof h === 'string' ? h : h.label;
    if (h.num) th.classList.add('num');
    head.appendChild(th);
  }
  const body = box.querySelector('tbody');
  const rowTemplate = body.firstElementChild;
  const cellTemplate = rowTemplate.firstElementChild;
  rowTemplate.remove();
  for (const row of rows) {
    const tr = rowTemplate.cloneNode(false);
    for (const spec of row) {
      const td = cellTemplate.cloneNode(false);
      putCell(td, spec);
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
  return box;
}

// ---- 账号页 ----------------------------------------------------------------
function backupCheckbox(text, checked = false) {
  const label = el('label', 'config-option');
  const input = el('input'); input.type = 'checkbox'; input.checked = checked;
  label.append(input, el('span', '', text));
  return { label, input };
}
async function openAccountSettingsCopy(account, button) {
  const url = '/api/accounts/copy-settings?account=' + encodeURIComponent(account.id);
  const roleTitle = row => [row.name, row.role === row.name ? null : row.role, row.world].filter(Boolean).join(' · ');
  button.disabled = true;
  try {
    const { source, targets, fields } = await call(url);
    if (!button.isConnected || $('tab-account').classList.contains('hidden') || $('modal').open) return;
    const available = new Set(fields), selected = new Set();
    const mode = el('select', 'config-select');
    mode.setAttribute('aria-label', '复制范围');
    mode.add(new Option('按模块选择参数', 'fields'));
    mode.add(new Option('复制整套配置', 'all'));
    const modulePicker = el('select', 'config-select');
    modulePicker.setAttribute('aria-label', '选择复制模块');
    modulePicker.add(new Option('选择模块', ''));
    const groups = new Map(), labels = new Map([['giftCodes.automatic','礼包码自动兑换']]);
    for (const group of configGroups) {
      const items = new Map();
      for (const field of group.fields) {
        if (field.kind === 'shopSweep') {
          for (const [suffix, title] of [['rules','商品优先清单与购买份数'],['times','扫货时间'],['budgets','货币每日上限'],['enabled','启用定时扫货']])
            items.set(field.key + '.' + suffix, title);
        } else if (available.has(field.key)) items.set(field.key, field.label);
      }
      if (!items.size) continue;
      groups.set(group.id, items);
      modulePicker.add(new Option((configCategories[configNavigationCategory(group.category,group.id)] || '通用') + ' · ' + group.title, group.id));
      for (const [key,title] of items) labels.set(key, group.title + ' · ' + title);
    }
    const controls = el('div'), choices = el('div','config-option-list'), selection = el('span','dim');
    const toggleGroup = smallButton('全选本组参数');
    const groupSelection = () => {
      const items = groups.get(modulePicker.value);
      const all = items && [...items.keys()].every(key => selected.has(key));
      toggleGroup.hidden = !items;
      toggleGroup.textContent = all ? '取消本组' : '全选本组参数';
      selection.textContent = '已选 ' + selected.size + ' 项参数';
    };
    const updateGroup = () => {
      clear(choices);
      const items = groups.get(modulePicker.value);
      groupSelection();
      if (items) for (const [key,title] of items) {
        const { label,input } = backupCheckbox(title, selected.has(key));
        input.onchange = () => { if (input.checked) selected.add(key); else selected.delete(key); groupSelection(); updateNext(); };
        choices.append(label);
      }
    };
    toggleGroup.onclick = () => {
      const items = [...groups.get(modulePicker.value).keys()];
      const remove = items.every(key => selected.has(key));
      for (const key of items) { if (remove) selected.delete(key); else selected.add(key); }
      updateGroup(); updateNext();
    };
    modulePicker.onchange = updateGroup;
    const groupBar = el('div','bar'); groupBar.append(modulePicker,toggleGroup,selection);
    controls.append(el('p','dim','只复制勾选的参数，保留目标角色的其他设置。'),groupBar,choices);
    const fullHint = el('p','dim','整套复制会覆盖玩法配置、挂机开关、登录设置、保存阵容和自动兑换开关。');
    const list = el('div','config-option-list');
    list.setAttribute('role','group'); list.setAttribute('aria-label','目标角色');
    const options = [];
    const updateNext = () => {
      const full = mode.value === 'all';
      controls.hidden = full; fullHint.hidden = !full;
      $('m-ok').disabled = !options.some(row => row.input.checked) || (!full && !selected.size);
    };
    mode.onchange = updateNext;
    for (const target of targets) {
      if (target.reason) { list.append(el('p','config-option dim',roleTitle(target) + ' · ' + target.reason)); continue; }
      const { label,input } = backupCheckbox(roleTitle(target));
      list.append(label);
      options.push({ input, ...target });
      input.onchange = updateNext;
    }
    if (!options.length) throw new Error('没有可复制配置的其他角色');
    const valueText = (key, value) => {
      if (value == null) return '—';
      if (typeof value === 'boolean') return value ? '开' : '关';
      if (Array.isArray(value)) {
        if (key.startsWith('shopSweep.') && key.endsWith('.times'))
          return value.map(n => [Math.floor(n/60),n%60].map(v => String(v).padStart(2,'0')).join(':')).join('、') || '未设置';
        return value.map(v => v?.itemId && v?.quantity ? v.itemId + ' ×' + v.quantity : typeof v === 'object' ? JSON.stringify(v) : String(v)).join('、') || '未设置';
      }
      return typeof value === 'object' ? (Object.keys(value).length ? JSON.stringify(value) : '未设置') : String(value);
    };
    const select = () => {
      openConfirm('复制角色配置 · ' + roleTitle(source), [el('p','dim','使用来源角色已保存的设置。'),mode,controls,fullHint,el('strong','','目标角色'),list], async () => {
        const chosen = options.filter(row => row.input.checked);
        const payload = { sourceVersion:source.version, targets:chosen.map(({id,version})=>({id,version})), mode:mode.value };
        if (payload.mode === 'fields') payload.fields = [...selected];
        const post = data => call(url, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(data) });
        const preview = await post({ ...payload, preview:true });
        if ($('tab-account').classList.contains('hidden') || $('modal').open) return;
        const body = [el('p','dim',roleTitle(source) + ' → ' + chosen.length + ' 个角色 · ' + (payload.mode === 'all' ? '整套配置' : selected.size + ' 项参数'))];
        let different = false;
        for (const { id, changes } of preview.targets) {
          const target = chosen.find(row => row.id === id);
          const detail = el('details'); detail.open = chosen.length === 1;
          detail.append(el('summary','',roleTitle(target) + ' · ' + (changes.length ? changes.length + ' 项差异' : '一致')));
          if (changes.length) {
            different = true;
            detail.append(table(['参数','当前值','复制后'], changes.map(({key,before,after}) => [
              labels.get(key) || key,el('span','break-all',valueText(key,before)),el('span','break-all',valueText(key,after)),
            ])));
          }
          body.push(detail);
        }
        const back = smallButton('返回选择'); back.onclick = select; body.push(back);
        openConfirm('核对复制差异', body, different ? async () => {
          const result = await post({ ...payload, previewKey:preview.previewKey, confirm:true });
          if (result.ids.includes(current) && configEditor.owner === current && !configEditor.busy && !configEditor.loading) {
            if (configIsDirty()) { parkConfigDraft(); await configLoad(true); }
            else configEditor.owner = null;
          }
          showFeedback('account-copy-settings','已复制配置到 ' + result.copied + ' 个角色' +
            (result.pending ? ' · ' + result.pending + ' 个运行状态待同步' : ''),result.pending ? 'warning' : 'success');
        } : null,'确认复制');
      },'预览差异');
      updateGroup(); updateNext();
    };
    select();
  } catch (error) { showFeedback('account-copy-settings', error.message, 'error'); }
  finally { button.disabled = false; }
}
function exportAccounts() {
  const choices = accounts;
  if (!choices.length) { reportError(Error('没有可导出的账号')); return; }
  const list = el('div', 'config-option-list');
  list.setAttribute('role', 'group'); list.setAttribute('aria-label', '导出账号范围');
  const options = choices.map(account => {
    const { label, input } = backupCheckbox(account.label || account.lastSeen?.nickname || account.title, true);
    list.append(label);
    input.onchange = () => { $('m-ok').disabled = !options.some(option => option.input.checked); };
    return { id: account.id, input };
  });
  const settings = backupCheckbox('同时备份玩法配置');
  openConfirm('导出账号', [list, settings.label, el('p','dim','备份含登录凭证。')], async () => {
    const ids = options.filter(option => option.input.checked).map(option => option.id);
    if (!ids.length) throw Error('请至少选择一个账号');
    const response = await fetch('/api/accounts/export', { method: 'POST', headers: { 'content-type': 'application/json',
      ...(consolePageVersion && { 'x-cw-console-version':consolePageVersion }) },
      body: JSON.stringify({ ids, includeSettings: settings.input.checked }) });
    if (!response.ok) {
      const data = await response.json();
      showConsoleVersionError(data);
      throw new Error(data.error || '账号导出失败');
    }
    const url = URL.createObjectURL(await response.blob());
    const link = el('a');
    link.href = url;
    link.download = (ids.length === 1 ? 'account-' : 'accounts-') + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }, '导出');
}
$('export-accounts').onclick = () => exportAccounts();
$('import-accounts').onclick = () => $('import-accounts-file').click();
$('import-accounts-file').onchange = async event => {
  const input = event.currentTarget;
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  const button = $('import-accounts');
  dismissFeedback('account-import');
  button.disabled = true;
  try {
    if (file.size > 4 * 1024 * 1024) throw new Error('账号备份不能超过 4 MB');
    let backup;
    try { backup = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); }
    catch { throw new Error('无法读取账号备份，请选择有效的 JSON 文件'); }
    if (backup?.version !== 1 || !Array.isArray(backup.accounts) || !backup.accounts.length)
      throw new Error('请选择控制台导出的账号备份文件');
    const post = body => call('/api/accounts/import', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ backup, ...body }) });
    const preview = await post({ preview: true });
    const summary = el('p', '', '待确认 ' + preview.added + ' 个 · 已有角色 ' + preview.skipped + ' 个');
    const list = el('div', 'config-option-list');
    const choices = new Map();
    for (const row of preview.rows) {
      const description = row.title + (row.pending ? ' · 待确认角色' : ' · 已有账号');
      if (row.confirmRestore) {
        const { label, input } = backupCheckbox(description + ' · 恢复备份配置');
        list.append(label); choices.set(row.id, input);
      } else list.append(el('p', 'config-option', description + (row.hasSettings ? ' · 含配置' : '')));
    }
    const notes = el('p', 'dim', '待确认角色需用原登录渠道选中角色，确认后才能使用。' + (choices.size ? '勾选后恢复对应备份配置。' : ''));
    openConfirm('导入预览', [summary, list, notes], async () => {
      button.disabled = true;
      try {
        const restoreIds = [...choices].filter(([, option]) => option.checked).map(([id]) => id);
        const result = await post({ confirm: true, previewToken: preview.previewToken, restoreIds });
        const summary = '待确认 ' + result.added + ' 个 · 已有角色 ' + result.skipped + ' 个 · 已恢复配置 ' + result.settingsRestored + ' 份';
        if (result.settingsRestored && !configIsDirty()) configEditor.owner = null;
        try {
          const previous = current;
          await loadAccounts(false);
          renderAccounts();
          if (current !== previous) subscribe();
          showFeedback('account-import', summary, 'success');
        } catch { showFeedback('account-import', summary + ' · 账号列表待刷新', 'warning'); }
      } catch (error) {
        showFeedback('account-import', error.message, 'error');
      } finally { button.disabled = false; }
    }, '确认导入');
  } catch (error) {
    showFeedback('account-import', error.message, 'error');
  } finally {
    button.disabled = false;
  }
};

const accountResourceViews = new Map();
function accountResourcesPanel(account) {
  const key = JSON.stringify([account.lastSeen?.worldId, account.roleId, account.lastSeen?.nickname]);
  let view = accountResourceViews.get(account.id);
  if (view?.key !== key) {
    view = { key, open: false };
    accountResourceViews.set(account.id, view);
  }
  const panel = el('details','account-resources account-card-disclosure'), status = el('span','dim');
  status.setAttribute('role','status');
  const balances = el('dl','account-resource-balances'), refresh = smallButton('刷新余额');
  refresh.setAttribute('aria-label','刷新 ' + account.title + ' 的余额');
  const toolbar = el('div','bar account-resource-toolbar');
  toolbar.append(refresh,status);
  const idle = el('p','dim account-afk-summary');
  idle.hidden = true;
  panel.append(el('summary','','常用资源'),toolbar,balances,idle);
  panel.open = view.open;
  view.paint = () => {
    clear(balances);
    for (const row of view.data?.balances ?? []) {
      const pair = el('div');
      const label = el('dt','dim',row.name);
      if (row.icon) label.prepend(iconEl(row.icon, 15, row.name, true));
      pair.append(label,el('dd','',row.amount == null ? '待同步' : fmt(row.amount)));
      balances.append(pair);
    }
    status.textContent = view.loading ? '正在读取余额…' : view.error
      ? view.error + (view.data ? ' · 显示上次余额' : '')
      : view.data ? '更新于 ' + logTime.format(view.data.checkedAt) : '尚未读取余额';
    const afk = view.data?.afk;
    idle.hidden = !view.data;
    idle.textContent = afk ? '挂机收益 · ' + afk.level + ' 级 · ' +
      (afk.fullAt <= afk.serverNow ? '已存满' : afk.claimAt <= afk.serverNow ? '可领取'
        : logTime.format(afk.claimAt * 1000) + ' 可领取') : '挂机收益待同步';
    refresh.disabled = view.loading === true;
  };
  const readResources = async (queryApi = call) => {
    if (view.loading) return;
    view.loading = true; view.error = ''; view.paint();
    try {
      const result = await queryApi('/api/accounts/resources?account='+encodeURIComponent(account.id), undefined, {quiet:true});
      if (accountResourceViews.get(account.id) === view) view.data = result;
    } catch (error) {
      if (accountResourceViews.get(account.id) === view) view.error = error.message;
    } finally {
      view.loading = false;
      if (accountResourceViews.get(account.id) === view) view.paint();
    }
  };
  refresh.onclick = () => readResources(manualRefreshCall);
  panel.ontoggle = () => {
    if (!panel.isConnected) return;
    view.open = panel.open;
    if (panel.open && !view.data && !view.loading && !view.error) void readResources();
  };
  view.paint();
  return panel;
}

async function renderAccounts() {
  $('export-accounts').disabled = !accounts.length;
  const ids = new Set(accounts.map(account => account.id));
  for (const id of accountResourceViews.keys()) if (!ids.has(id)) accountResourceViews.delete(id);
  const signature=JSON.stringify([current,accounts.map(a=>[a.id,a.label,a.title,a.roleId,a.lastSeen]),pendingAccounts]);
  if($('accounts').cardSnapshot===signature){paintAccountCardStatus();return;}
  $('accounts').cardSnapshot=signature;
  const details=$('account-details');$('account-detail-home').append(details);
  const box = clear($('accounts'));
  if (pendingAccounts.length) {
    const pending = el('div', 'acct');
    pending.append(el('strong', null, '待确认角色 · ' + pendingAccounts.length),
      el('p', 'dim', '请用原登录渠道重新登录并选择对应角色。确认后会出现在账号列表。'));
    const list = el('ul');
    for (const account of pendingAccounts) list.append(el('li', null, account.label || '待确认角色'));
    pending.append(list);
    box.append(pending);
  }
  if (!accounts.length) {
    if (!pendingAccounts.length) box.appendChild(el('div', 'dim', '还没有账号。请在上方选择登录渠道。'));
    return;
  }
  for (const account of accounts) {
    const seen = account.lastSeen;
    const title = account.label || seen?.nickname || account.title;
    const card = el('div', 'acct' + (account.id === current ? ' on' : ''));
    const top = el('div', 'top');
    const heading = el('div', 'account-card-heading');
    const identity = el('div', 'account-card-identity');
    const actions = el('div', 'account-card-actions');
    actions.setAttribute('role', 'group');
    actions.setAttribute('aria-label', title + ' · 账号操作');
    const accountTitle = el('span','title',title);
    accountTitle.title = title;
    const presence = el('span', 'account-card-presence');
    presence.dataset.accountPresence = account.id;
    presence.setAttribute('role', 'img');
    const name = el('span', 'account-card-name');
    name.append(accountTitle, presence);
    identity.append(name);
    if (account.id === current) identity.append(chip('done', '当前'));
    heading.append(identity, actions);
    top.append(heading);
    const seenInfo = el('div', 'id account-last-seen');
    if (seen) {
      const role = el('div', 'account-last-seen-line');
      role.append(el('span', '', '角色 ' + (seen.nickname || title)),
        el('span', '', '等级 ' + (seen.level ?? '—')), el('span', '', '战力 ' + fmt(seen.power)));
      const server = el('div', 'account-last-seen-line');
      const seenWorld = seen.worldName || seen.worldId;
      if (seenWorld) server.append(el('span', '', '区服 ' + seenWorld));
      if (seen.at) {
        const time = el('time', '', '上次连接 ' + when(seen.at));
        time.dateTime = seen.at;
        server.append(time);
      }
      seenInfo.append(role);
      if (server.childElementCount) seenInfo.append(server);
    } else seenInfo.textContent = '还没连过';
    top.append(seenInfo);
    const use = component('ui-account-switch');
    use.disabled = account.id === current;
    if (use.disabled) use.title = '已选中';
    use.setAttribute('aria-label', title + ' · ' + use.title);
    use.onclick = async () => {
      if (!configMayChangeAccount(account.id)) return;
      selectConsoleAccount(account.id);
      snapshot=account.status??{};renderAccountSelect();
      giftAccountChanged();
      configAccountChanged();
      await call('/api/accounts/active', { method: 'POST', body: JSON.stringify({ confirm: true, id: account.id }) });
      await loadAccounts(true);
      renderAccounts();
    };
    const rename = component('ui-account-rename');
    rename.setAttribute('aria-label', title + ' · 改备注');
    rename.onclick = async () => {
      const label = await accountDialog('修改账号备注', '留空可清除备注。', account.label ?? '');
      if (label == null) return;
      try {
        await call('/api/accounts/label', { method: 'POST', body: JSON.stringify({ confirm: true, id: account.id, label }) });
        await loadAccounts(false);
        renderAccounts();
      } catch (error) { reportError(error); }
    };
    const drop = component('ui-account-delete');
    drop.setAttribute('aria-label', title + ' · 删除');
    drop.onclick = async () => {
      if (await accountDialog('删除本机账号', '删除「' + account.title + '」保存在本机的凭证？') === null) return;
      await call('/api/accounts/remove', { method: 'POST', body: JSON.stringify({ confirm: true, id: account.id }) });
      await loadAccounts(true);
      renderAccounts();
    };
    const manage = component('ui-account-management');
    manage.dataset.accountManagement = account.id;
    manage.onclick = () => void changeAccountManagement(account.id);
    const loginSettings = component('ui-account-login-settings');
    loginSettings.setAttribute('aria-label', title + ' · 登录设置');
    loginSettings.onclick = () => void openAccountLoginSettings(account);
    const copySettings = component('ui-account-copy');
    copySettings.disabled = accounts.length < 2;
    copySettings.setAttribute('aria-label', title + ' · 复制配置');
    copySettings.onclick = () => void openAccountSettingsCopy(account, copySettings);
    actions.append(use, manage, loginSettings, copySettings, rename, drop);
    card.appendChild(top);
    if(account.id===current){
      if(accountRole)renderWho(accountRole,account.title,snapshot.connected);
      card.append(details);
    }
    card.append(accountResourcesPanel(account));
    box.appendChild(card);
  }
  paintAccountCardStatus();
}

$('cred-show').onclick = async () => {
  const owner=current,version=++credentialVersion;
  $('cred-show').disabled = true;
  try {
    const data = await call('/api/accounts/credential?reveal=1');
    if(owner!==current||version!==credentialVersion)return;
    const box = clear($('cred'));
    const rows = [
      ['账号', data.title + '（' + data.id + '）'],
      ['openId', data.raw.openId || '-'],
      ['token', data.raw.token || '-'],
      ['sign', data.raw.sign || '-'],
      ['timestamp', data.raw.timestamp == null ? '-' : String(num(data.raw.timestamp))],
      ['网关', data.url],
      ['抓于', when(data.capturedAt)],
    ];
    const kv = el('div', 'kv');
    for (const [k, v] of rows) {
      kv.appendChild(el('div', 'k', k));
      kv.appendChild(el('div', 'v', v));
    }
    box.appendChild(kv);
    box.appendChild(el('div', 'dim', '登录帧原始数据（' + (data.loginFrameHex || '').length + ' 个十六进制字符）'));
    box.appendChild(el('pre', null, data.loginFrameHex || '（没有保存）'));
  } catch (error) {
    reportError(error);
  }
  if(owner===current&&version===credentialVersion)$('cred-show').disabled = false;
};
$('cred-hide').onclick=()=>{credentialVersion++;clear($('cred'));$('cred-show').disabled=!current;};

async function renderWorlds(queryApi = call) {
  const owner=current;
  const data = await queryApi('/api/worlds');
  if(owner!==current)return;
  const box = clear($('worlds'));
  const selected=new Set(), controls=[];
  const batch=smallButton('添加所选角色'); batch.disabled=true;
  let submitting=false;
  const updateBatch=()=>{batch.disabled=submitting || !selected.size; batch.textContent=selected.size ? '添加所选 '+selected.size+' 个角色' : '添加所选角色';};
  const addRoles=async ids=>{
    if (owner!==current || !ids.length || submitting) return;
    submitting=true; updateBatch();
    for (const control of controls) control.disabled=true;
    try {
      const result=await call('/api/worlds/add-role?account='+encodeURIComponent(owner),{
        method:'POST', body:JSON.stringify({confirm:true,worldIds:ids}),
      });
      if (owner!==current) return;
      await loadAccounts(false);
      if (owner!==current) return;
      renderAccounts(); await renderWorlds();
      showFeedback('account-world',result.createdCount ? '已添加 '+result.createdCount+' 个角色，处于暂停托管。' : '所选角色已在账号列表。','success');
    } catch(error) { if(owner===current) reportError(error); }
    finally { submitting=false; for(const control of controls) control.disabled=false; updateBatch(); }
  };
  batch.onclick=()=>void addRoles([...selected]);
  for (const world of data.recentWorlds) {
    const role = world.role || {};
    const row = el('div', 'acct');
    const top = el('div', 'top');
    top.appendChild(el('span', 'title', world.worldName ? world.worldName + '（' + world.worldId + '）' : String(world.worldId)));
    if (role.worldId && role.worldId !== world.worldId) top.appendChild(el('span', 'id', '合服后 -> ' + (role.worldName ? role.worldName + '（' + role.worldId + '）' : role.worldId)));
    top.appendChild(el('span', 'id', (role.nickname || '') + ' lv' + (role.level ?? '') + ' 战力' + fmt(role.power) + ' 上次登录 ' + (when(role.lastLoginTime) || '未知')));
    if (!data.multipleRoles) {
      const enter = smallButton('进入');
      enter.onclick = () => enterWorld(world.worldId);
      top.appendChild(enter);
    }
    if (world.canAdd || world.saved) {
      const add = smallButton(world.saved ? '已添加' : '添加角色');
      add.disabled = world.saved;
      add.title = '添加后暂停托管';
      if (!world.saved) {
        const check=el('input'); check.type='checkbox';
        check.setAttribute('aria-label','选择 '+(role.nickname || '角色')+' '+(world.worldName || world.worldId));
        check.onchange=()=>{if(check.checked)selected.add(world.worldId);else selected.delete(world.worldId);updateBatch();};
        controls.push(check,add); top.prepend(check);
        add.onclick=()=>void addRoles([world.worldId]);
      }
      top.appendChild(add);
    }
    row.appendChild(top);
    box.appendChild(row);
  }
  if (controls.length) { const actions=el('div','bar'); actions.append(batch); box.prepend(actions); }
  if (!data.recentWorlds.length) box.appendChild(el('div', 'dim', '这个账号下没有区服'));
  else box.appendChild(el('div', 'dim', '共 ' + data.recentWorlds.length + ' 个区服，分组 ' + data.latestGroupId));
}

async function enterWorld(worldId) {
  const owner=current;
  showFeedback('account-world', '正在进入区服 ' + worldId + '…');
  try {
    const data = await call('/api/worlds/enter', { method: 'POST', body: JSON.stringify({ confirm: true, worldId, fromWorldId: 0 }) });
    if(owner!==current)return;
    const role = data.player || {};
    showFeedback('account-world', '已在 ' + (role.worldName ? role.worldName + '（' + worldId + '）' : worldId)
      + ' · ' + (role.nickname || '') + ' lv' + (role.level ?? '') + ' 战力' + fmt(role.power), 'success');
    await loadAccounts(false);
    renderAccounts();
    refreshOverview();
  } catch (error) {
    dismissFeedback('account-world');
    reportError(error);
  }
}

$('load-worlds').onclick = async () => {
  showFeedback('account-world', '正在读取区服…');
  try {
    await renderWorlds(manualRefreshCall);
    dismissFeedback('account-world');
  } catch (error) {
    dismissFeedback('account-world');
    reportError(error);
  }
};
$('enter-world').onclick = () => {
  const worldId = Number($('world-input').value.trim());
  if (!worldId) {
    showFeedback('account-world', '请填写区服 ID。', 'warning');
    return;
  }
  enterWorld(worldId);
};

// ---- 登录渠道 --------------------------------------------------------------
const loginChoices = [...$('login-channel-choices').querySelectorAll('[data-login-channel]')];
const loginWizard = $('account-add-dialog');
const loginWizardBody = $('login-channel-body');
let loginChannel = null;
let loginLeaving = false, phoneLoginBusy = false;

function loginWizardFeedback(text = '') {
  showFeedback('login-wizard', text, 'warning');
}

function sizeLoginWizard() {
  const viewport = window.visualViewport;
  if (!viewport || !loginWizard.open) return;
  const bottom = Math.max(0, document.documentElement.clientHeight - viewport.offsetTop - viewport.height);
  loginWizard.style.setProperty('--login-visible-height', Math.round(viewport.height) + 'px');
  loginWizard.style.setProperty('--login-visible-top', Math.round(viewport.offsetTop) + 'px');
  loginWizard.style.setProperty('--login-visible-bottom', Math.round(bottom) + 'px');
}

function openLoginChannel(choice, focus = true) {
  const previous = loginChannel;
  loginChannel = choice?.dataset.loginChannel ?? null;
  loginWizardFeedback();
  $('login-channel-choices').hidden = Boolean(choice);
  $('login-channel-step').hidden = !choice;
  $('login-channel-footer').hidden = !choice;
  $('login-wechat').hidden = loginChannel !== 'wechat';
  $('login-douyin').hidden = loginChannel !== 'douyin';
  $('login-alipay').hidden = loginChannel !== 'alipay';
  $('login-phone').hidden = loginChannel !== 'phone';
  loginWizardBody.scrollTop = 0;
  const heading = $('login-channel-title');
  heading.textContent = choice ? choice.getAttribute('aria-label') || choice.textContent : '添加账号';
  if (!focus) return;
  if (choice) heading.focus();
  else (loginChoices.find(button => button.dataset.loginChannel === previous) ?? loginChoices[0])?.focus();
}

async function leaveLoginWizard(close) {
  if (!loginWizard.open || loginLeaving) return;
  if (loginChannel === 'wechat' && wechatScan.busy || loginChannel === 'alipay' && alipayScan.busy
    || loginChannel === 'douyin' && douyinScan.busy || loginChannel === 'phone' && phoneLoginBusy) {
    loginWizardFeedback('登录请求正在处理，请稍候。'); return;
  }
  loginLeaving = true;
  $('login-channel-back').disabled = $('login-wizard-close').disabled = true;
  try {
    if (loginChannel === 'wechat') await wechatScan.reset();
    if (loginChannel === 'alipay') await alipayScan.reset();
    if (loginChannel === 'douyin') await douyinScan.reset();
    if (loginChannel === 'phone') {
      if (phonePending?.id) await call('/api/accounts/phone-login/cancel', {
        method:'POST', body:JSON.stringify({id:phonePending.id, confirm:true}),
      });
      phonePending = null;
      $('phone-password').value = $('phone-code').value = '';
      $('phone-save').disabled = true;
      clear($('phone-result'));
      phoneHint('登录后选择要保存的区服角色。');
    }
    openLoginChannel(null, !close);
    if (close) { loginWizard.close(); $('account-add').focus(); }
  } catch (error) {
    loginWizardFeedback(error.message);
  } finally {
    loginLeaving = false;
    $('login-channel-back').disabled = $('login-wizard-close').disabled = false;
  }
}
$('account-add').onclick = () => {
  if (loginWizard.open) return;
  openLoginChannel(null, false);
  loginWizard.showModal();
  sizeLoginWizard();
  loginChoices[0]?.focus();
};
for (const choice of loginChoices) choice.onclick = () => { if (loginWizard.open && !loginLeaving) openLoginChannel(choice); };
$('login-channel-back').onclick = () => void leaveLoginWizard(false);
$('login-wizard-close').onclick = () => void leaveLoginWizard(true);
loginWizard.oncancel = event => { event.preventDefault(); void leaveLoginWizard(true); };
window.visualViewport?.addEventListener('resize', sizeLoginWizard);
window.visualViewport?.addEventListener('scroll', sizeLoginWizard);

// ---- 旧采集环境恢复 --------------------------------------------------------
function renderCapture({ recovery }) {
  const captureNeedsAttention = Boolean(recovery?.pending || recovery?.recoverable);
  $('login-capture-notice').hidden = !captureNeedsAttention;
  $('login-capture-status').hidden = !captureNeedsAttention;
  $('cap-recover').hidden = !recovery?.recoverable;
  $('cap-hint').textContent = captureNeedsAttention ? recovery.message || '旧采集环境需要恢复。' : '';
}

async function pollCapture() {
  try {
    const state = await call('/api/capture');
    renderCapture(state);
  } catch (error) {
    const hint = $('cap-hint');
    if (hint) hint.textContent = '';
    reportError(error, undefined, { notify:false });
  }
}


$('cap-recover').onclick = async () => {
  const button = $('cap-recover');
  button.disabled = true;
  try {
    const state = await call('/api/capture/recover', { method: 'POST', body: JSON.stringify({ confirm: true }) });
    renderCapture(state);
    showFeedback('capture-recovery', '上次采集留下的设置已恢复', 'success');
  } catch (error) {
    reportError(error);
  } finally { button.disabled = false; }
};

// ---- 手机号登录 -----------------------------------------------------------
let phonePending = null;
function phoneHint(text, bad = false) {
  const hint = $('phone-hint');
  hint.textContent = text;
  hint.className = bad ? 'bad' : 'warn';
}
function phoneError(message) {
  const text = message || '登录失败';
  phoneHint(text, true);
  const box = clear($('phone-result'));
  box.appendChild(el('div', 'bad', text));
}
const selectedPhoneRoles = new Set();
function renderPhonePending(data) {
  if (phonePending?.id !== data.id) selectedPhoneRoles.clear();
  phonePending = data;
  const box = clear($('phone-result'));
  $('phone-save').disabled = true;
  if (data.roles?.length) {
    const list = el('div', 'config-option-list');
    list.id = 'phone-role-choice';
    list.setAttribute('role','group');
    list.setAttribute('aria-label', 'APP 区服角色');
    paintLoginRoles(list, data.roles, selectedPhoneRoles, false, () => {
      $('phone-save').disabled = !selectedPhoneRoles.size;
    });
    box.append(list);
  } else {
    box.append(el('div', 'dim', '当前没有可保存的角色，请核对游戏 APP 的区服或重试读取。'));
  }
  for (const failure of data.errors ?? []) {
    const row = el('div', 'bar');
    row.append(el('span', 'warn', failure.account + ' · ' + failure.error));
    if (failure.retryable) {
      const retry = el('button', '', '重读' + failure.account + '角色');
      retry.type = 'button';
      retry.onclick = async () => {
        if (phoneLoginBusy) return;
        phoneLoginBusy = true;
        retry.disabled = true;
        try {
          const next = await call('/api/accounts/phone-login/retry', { method: 'POST',
            body: JSON.stringify({ confirm: true, id: data.id, account: failure.id }) });
          phoneHint('已刷新区服角色');
          renderPhonePending(next);
        } catch (error) {
          phoneHint(error.message, true);
          retry.disabled = false;
        } finally { phoneLoginBusy = false; }
      };
      row.append(retry);
    }
    box.append(row);
  }
}
async function phoneLogin(payload) {
  if (phoneLoginBusy) return;
  phoneLoginBusy = true;
  $('phone-login').disabled = true;
  $('phone-sms-login').disabled = true;
  $('phone-save').disabled = true;
  phoneHint('正在登录 APP 账号并读取区服角色…');
  try {
    const data = await call('/api/accounts/phone-login', { method: 'POST', body: JSON.stringify({ confirm: true, ...payload }) });
    phoneHint('请选择要保存的区服角色');
    renderPhonePending(data);
    $('phone-password').value = '';
    $('phone-code').value = '';
  } catch (error) {
    phoneError(error.message);
    reportError(error);
  } finally {
    phoneLoginBusy = false;
    $('phone-login').disabled = false;
    $('phone-sms-login').disabled = false;
  }
}
$('phone-login').onclick = () => {
  if (phoneLoginBusy || loginLeaving) return;
  const body = {
    phone: $('phone-account').value.trim(),
    password: $('phone-password').value,
  };
  if (!body.phone) { phoneHint('先填手机号或账号'); return; }
  if (!body.password) { phoneHint('填登录密码'); return; }
  phonePending = null;
  $('phone-save').disabled = true;
  clear($('phone-result'));
  phoneLogin(body);
};
let smsTimer = null;
function startSmsCountdown(seconds = 60) {
  if (smsTimer) clearInterval(smsTimer);
  const button = $('phone-send-code');
  let left = Number(seconds) || 60;
  button.disabled = true;
  const tick = () => {
    button.textContent = left > 0 ? '重新发送(' + left + 's)' : '发送验证码';
    if (left <= 0) {
      clearInterval(smsTimer);
      smsTimer = null;
      button.disabled = false;
      return;
    }
    left -= 1;
  };
  tick();
  smsTimer = setInterval(tick, 1000);
}
$('phone-send-code').onclick = () => {
  if (phoneLoginBusy || loginLeaving) return;
  const phone = $('phone-account').value.trim();
  if (!/^1[3-9][0-9]{9}$/.test(phone)) { phoneHint('先填 11 位手机号', true); return; }
  const body = [el('div', null, '将向 ' + phone + ' 发送登录验证码。')];
  openConfirm('发送短信验证码', body, async () => {
    if (phoneLoginBusy) return;
    phoneLoginBusy = true;
    try {
      const data = await call('/api/accounts/phone-login/send-code', { method: 'POST', body: JSON.stringify({ confirm: true, phone }) });
      phoneHint('验证码已发送，请查收短信');
      startSmsCountdown(data.cooldown || 60);
    } catch (error) {
      phoneError(error.message);
      reportError(error);
    } finally { phoneLoginBusy = false; }
  });
};
$('phone-sms-login').onclick = () => {
  if (phoneLoginBusy || loginLeaving) return;
  const phone = $('phone-account').value.trim();
  const code = $('phone-code').value.trim();
  if (!/^1[3-9][0-9]{9}$/.test(phone)) { phoneHint('先填 11 位手机号', true); return; }
  if (!code) { phoneHint('填短信验证码', true); return; }
  phonePending = null;
  $('phone-save').disabled = true;
  clear($('phone-result'));
  phoneLogin({ phone, code });
};
$('phone-save').onclick = () => {
  if (phoneLoginBusy || loginLeaving) return;
  const roles = phonePending?.roles?.filter(row => selectedPhoneRoles.has(row.id));
  if (!roles?.length || !configMayChangeAccount(null)) return;
  const id = phonePending.id;
  const body = [
    ...roles.map(role => el('p', '', loginRoleTitle(role))),
    el('div', 'dim', '切换同一账号的角色时，会结束旧角色的连接和运行任务。'),
  ];
  openConfirm('保存所选 APP 角色', body, async () => {
    if (phoneLoginBusy) return;
    phoneLoginBusy = true;
    try {
      const previous = current;
      const data = await call('/api/accounts/phone-login/save', { method: 'POST', body: JSON.stringify({ confirm: true, id, ...loginRolePayload(roles) }) });
      if (current === previous) {
        selectConsoleAccount(data.account.id);
        configAccountChanged();
        giftAccountChanged();
        snapAccountChanged();
      }
      phonePending = null;
      $('phone-save').disabled = true;
      clear($('phone-result'));
      await loadAccounts(true);
      renderAccounts();
    } catch (error) {
      phoneError(error.message);
      reportError(error);
    } finally { phoneLoginBusy = false; }
  });
};

// ---- 启动 ------------------------------------------------------------------
${alipayLoginScript}
${lineupPresetsScript}
${lineupEditorScript}
${productionPreviewScript}
${progressionScript}
${helpTipsScript}
${mapMotionPosition.toString()}
${worldMapScript}
${chipMineOverviewScript}
${rankingScript}
${activityStatisticsScript}
${dailyResourceScript}
${inventoryScript}
${gearWarehouseScript}
const consoleMenu = ${JSON.stringify(consoleMenu)};
const configMenu = ${JSON.stringify(configMenu)};
const scheduledShops = ${JSON.stringify(scheduledShops)};
const fleetDispatchLabels = ${JSON.stringify(dispatchLabels)};
const activityAutomationDefinitions = ${JSON.stringify(ACTIVITY_DIRECTORY_CONTROLS)};
const merchantPresetChoices = ${JSON.stringify(MERCHANT_PRESETS)};
const menuControlTargets = ${JSON.stringify(Object.fromEntries(automationControls.filter(item => item.configTarget).map(item => [item.key, item.configTarget])))};
${appointmentsScript}
${settingsScript}
${snapScript}
for (const button of document.querySelectorAll('[data-panel-toggle]')) button.onclick = () => {
  const panel = $(button.dataset.panelToggle), open = panel.hidden;
  panel.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
  button.textContent = open ? '收起' : '展开';
  if (open && panel.id === 'general-resource-content') void refreshResourceVersion('check', true);
};
${giftCodeScript}
${seasonTeamScript}
${expeditionWorkbenchScript}
${seasonScript}
let selectedResource = 'activity-hub';
let menuReturnLink = null;
const menuRoutes = new Map(Object.entries({
  '#tab-general': ['general', '', 'general-system'],
  '#general-system': ['general', '', 'general-system'],
  '#general-users': ['general', '', 'general-users'],
  '#general-logs': ['general', '', 'general-logs'],
  '#general-reconnect': ['account', '', 'accounts'],
  '#general-resource-version': ['general', '', 'resource-version'],
  '#account-reconnect': ['account', '', 'accounts'],
  '#resource-version': ['general', '', 'resource-version'],
  '#config-group-reconnect': ['account', '', 'accounts'],
  '#loop-schedule': ['account', '', 'accounts'],
  '#config-group-runtime': ['account', '', 'accounts'],
  '#activity-hub': ['resources', 'activity-hub'],
  '#resources': ['resources', 'activity-hub'],
  '#tab-resources': ['resources', 'activity-hub'],
  '#activities-order': ['resources', 'dailies', 'activities-order'],
  '#activities': ['resources', 'dailies'],
  '#tab-activities': ['resources', 'dailies'],
  '#resources/activities': ['resources', 'dailies'],
  '#snap-board': ['resources', 'snap', 'snap-board'],
  '#snowball-view': ['resources', 'snowball', 'snowball-view'],
  '#hero-raid-view': ['resources', 'stages', 'hero-raid-view'],
  '#manual-mainline': ['resources', 'stages', 'manual-mainline'],
  '#manual-pirate-hunt': ['resources', 'stages', 'manual-pirate-hunt'],
  '#pirate-first-kill': ['resources', 'stages', 'manual-pirate-hunt'],
  '#challenge-config-ultra': ['resources', 'stages'],
}));
for (const button of document.querySelectorAll('[data-resource-tab]')) {
  const page = button.dataset.resourceTab;
  const destination = ['resources', page];
  for (const hash of ['#' + page, '#tab-' + page, '#resources/' + page]) menuRoutes.set(hash, destination);
}

function openMenuRoute(hash, source) {
  const destination = menuRoutes.get(hash);
  if (!destination) return false;
  if (source && location.hash !== hash) {
    history.replaceState({ ...history.state, menuPage: rememberMenuPage(source) }, '');
    history.pushState(null, '', hash);
  }
  openMenuDestination(destination, true);
  return true;
}

function paintMenuStatus(data) {
  for (const node of document.querySelectorAll('[data-menu-status]')) {
    const controls = data?.controls?.filter(item => menuControlTargets[item.key] === idleModuleTarget(node.dataset.menuStatus)) ?? [];
    const masters = controls.filter(item => item.activityMaster);
    const main = masters[0] ?? controls[0];
    const revenue = node.dataset.menuStatus === 'museum' && !main?.enabled
      ? data?.controls?.find(item => item.key === 'museum.collectRevenue' && item.enabled) : null;
    const control = revenue ?? main;
    const enabled = masters.length ? masters.filter(item => item.enabled).length : Number(control?.enabled ?? false);
    const label = masters.length > 1 ? '总开关 ' + enabled + '/' + masters.length + ' 开启' :
      !control ? '状态未同步' : control.enabled ? (revenue ? '展品产物领取已开启' : '随挂机检查') : '总开关已关';
    const condition = control?.enabled && !masters.length ? compactOverviewText(control.condition || control.observation?.text) : '';
    const text = [label, enabled && !data.running ? '挂机已停止' : '', condition === '—' ? '' : condition].filter(Boolean).join(' · ');
    if (node.textContent !== text) node.textContent = text;
  }
}

function focusMenuTarget(target) {
  if (!target) return;
  const generalPanel = target.closest('[data-general-panel]');
  if (generalPanel) window.selectGeneralTab(generalPanel.dataset.generalPanel);
  if (target.id === 'resource-version') {
    $('general-resource-content').hidden = false;
    const toggle = document.querySelector('[data-panel-toggle="general-resource-content"]');
    toggle.setAttribute('aria-expanded', 'true'); toggle.textContent = '收起';
    void refreshResourceVersion('check', true);
  }
  target.scrollIntoView({ block: 'nearest' });
  const focus = target.matches('button, a, input, select') ? target : target.querySelector('h3, summary, a, button') || target;
  if (focus.tabIndex < 0) focus.tabIndex = -1;
  focus.focus({ preventScroll: true });
}

function rememberMenuPage(source) {
  const tab = document.querySelector('#tabs [aria-current="page"]')?.dataset.tab || 'overview';
  const page = { tab, resource: selectedResource, scroll: window.scrollY, focus: source?.id, account: current };
  if (tab === 'idle') {
    page.idleGroup = document.querySelector('[data-idle-group][aria-selected=true]')?.dataset.idleGroup;
    page.search = $('idle-search').value;
    page.filter = $('idle-filter').value;
  }
  return page;
}

function restoreMenuPage(page) {
  if (!page || page.account !== current) return false;
  if (['manual', 'stages'].includes(page.tab)) page = { ...page, tab: 'resources', resource: page.tab };
  if (page.tab === 'resources' && page.resource === 'activities') {
    page = { ...page, resource: 'dailies', scroll: null, focus: 'activities-order' };
  }
  const tab = [...document.querySelectorAll('#tabs [data-tab]')].find(button => button.dataset.tab === page.tab);
  if (!tab) return false;
  activateConsolePage(tab, page.resource);
  if (page.tab === 'idle' && page.idleGroup !== undefined) {
    const panel = page.focus && $(page.focus)?.closest('[data-idle-panel]');
    selectIdleGroup(panel?.dataset.idlePanel ?? page.idleGroup);
    $('idle-search').value = page.search;
    $('idle-filter').value = page.filter;
    filterIdleControls();
  }
  requestAnimationFrame(() => {
    const focus = (page.focus && $(page.focus)) || menuReturnLink;
    const family = focus?.closest('.idle-family');
    if (family) family.open = true;
    if (focus?.isConnected && focus.getClientRects().length) focus.focus({ preventScroll: true });
    if (page.scroll !== null) window.scrollTo({ top: page.scroll });
    else focusMenuTarget(focus);
  });
  return true;
}

function openMenuConfig(hash, source) {
  if (openMenuRoute(hash, source)) return;
  if (source && !configVisible()) {
    history.replaceState({ ...history.state, menuPage: rememberMenuPage(source) }, '');
    history.pushState({ menuConfigFrom: current }, '', hash);
    menuReturnLink = source;
  } else if (location.hash !== hash) {
    history.replaceState(history.state, '', hash);
  }
  activateConsolePage(document.querySelector('#tabs [data-tab="settings"]'));
  $('config-return').hidden = history.state?.menuConfigFrom !== current || !current;
  if (configEditor.owner === current && configEditor.data) configApplyHash();
  const target = document.querySelector('#tab-settings [data-config-panel]:not([hidden]) .config-section:not([hidden]) h3');
  if (target && source) focusMenuTarget(target);
  else if (source) window.scrollTo(0, 0);
}

function openMenuDestination([tab, resource, target], keepHash = false) {
  if (!keepHash && location.hash.startsWith('#config-group-')) {
    const panel = $(target)?.closest('[data-idle-panel]');
    const page = { tab, resource, scroll: null, focus: target, account: current };
    if (panel) Object.assign(page, { idleGroup: panel.dataset.idlePanel, search: '', filter: 'all' });
    history.pushState({ menuPage: page }, '', location.pathname + location.search);
  }
  activateConsolePage(document.querySelector('#tabs [data-tab="' + tab + '"]'), resource || selectedResource);
  if (!target) return;
  const node = $(target);
  if (node?.dataset.generalPanel) window.selectGeneralTab(node.dataset.generalPanel);
  else focusMenuTarget(node);
}

function idleModuleTarget(id) {
  return id === 'daily-challenges' ? 'trial-auto' : id;
}

function openIdleModule(id) {
  const input = taskInputs.find(item => menuControlTargets[item.dataset.autoTask] === idleModuleTarget(id));
  const target = input?.id;
  if (!target) return;
  openMenuDestination(['idle', '', target]);
  const panel = $(target).closest('[data-idle-panel]');
  if (panel) selectIdleGroup(panel.dataset.idlePanel);
  const family = $(target).closest('.idle-family');
  if (family) family.open = true;
  focusMenuTarget($(target));
}

function handleConsoleRoute() {
  if (!location.hash.startsWith('#config-group-') && restoreMenuPage(history.state?.menuPage)) return;
  if (openMenuRoute(location.hash)) return;
  if (location.hash.startsWith('#config-group-')) { openMenuConfig(location.hash); return; }
  activateConsolePage(document.querySelector('#tabs [data-tab="overview"]'));
  if (location.hash === '#journal') openJournal();
}

function activateConsolePage(button, resource = selectedResource) {
    const isResource = button.dataset.tab === 'resources';
    const target = isResource ? resource : button.dataset.tab;
    const openingActivityHub = target === 'activity-hub' && !activityHubVisible();
    if (target !== 'activity-hub') releaseActivitySettings();
    if (target !== 'heroes' && $('lineup-dialog').open) closeLineupEditor();
    if (isResource) selectedResource = resource;
    $('resource-tabs').hidden = !isResource;
    const resourceTab = ['snap', 'snowball'].includes(target) ? 'activity-hub' : target;
    for (const tab of document.querySelectorAll('[data-resource-tab]')) tab.setAttribute('aria-current', tab.dataset.resourceTab === resourceTab ? 'page' : 'false');
    closeHelpTip(false);
    for (const other of document.querySelectorAll('#tabs button')) other.removeAttribute('aria-current');
    button.setAttribute('aria-current', 'page');
    configRevealTab(button);
    for (const section of document.querySelectorAll('main > section')) {
      section.classList.toggle('hidden', section.id !== 'tab-' + target);
    }
    syncChatView(target === 'chat');
    syncGearWarehouse();
    if (target !== 'activity-hub') refreshProgression();
    if (button.dataset.tab === 'overview') {refreshOverview();refreshLoop();void refreshDailyResourceStats();void refreshChipMineOverview();}
    if(['manual','inventory','dailies'].includes(target))refreshManualWorld();
    if(target==='dailies')void refreshWeekOrder();
    if(isResource&&resource==='heroes'){refreshOverview();void appointmentsLoad(true);void refreshLineupPresets();}
    if (button.dataset.tab === 'account') {
      accountMonthCardView = null;
      refreshOverview();
      renderAccounts();
      void refreshAccountMonthCards();
      pollCapture();
    }
    if (button.dataset.tab === 'general') {
      void refreshResourceVersion($('general-resource-content').hidden ? 'read' : 'check', true);
    }
    if (button.dataset.tab === 'idle' || target === 'stages' || target === 'guild') refreshLoop();
    if (button.dataset.tab === 'idle') void configLoad();
    if (button.dataset.tab === 'settings') { void configLoad(); void refreshConfigNativeWork(); paintMenuActivities(); }
    if (target === 'activity-hub') {
      const detail = $('activity-hub-detail');
      const previousActivity = detail.dataset.owner === current ? detail.dataset.activity : null;
      if (openingActivityHub) resetActivityHubSelection();
      paintActivityHub();
      if (previousActivity && detail.dataset.activity === previousActivity) refreshSelectedActivity();
      void configLoad();
      if (menuActivitySnapshot?.scope !== activityAccountScope() || Date.now() - (menuActivitySnapshot.receivedAt ?? 0) >= 60000)
        void syncMenuActivities();
    }
    if(target==='snap')void refreshSnapBoard();
    if(target==='homeland')void homelandPanel.refresh();
    if(target==='giftcodes'){void refreshGiftCodes(); void refreshGiftLibrary();}
    if (target === 'season') refreshSeasonView();
    if (target === 'stages') { refreshStages(); refreshExpeditionWorkbench(); void refreshLineupPresets(); }
}
document.querySelectorAll('#tabs button').forEach(button => { button.onclick = () => {
  if (menuRoutes.has(location.hash) || button.dataset.tab !== 'settings' && location.hash.startsWith('#config-group-')) history.replaceState(null, '', location.pathname + location.search);
  activateConsolePage(button);
  if (button.dataset.tab === 'settings') $('config-return').hidden = history.state?.menuConfigFrom !== current || !current;
}; });
document.addEventListener('click', event => {
  const button = event.target.closest('button[data-menu-route]');
  if (button && !button.disabled && !event.defaultPrevented) {
    openMenuConfig(button.dataset.menuRoute, button);
    return;
  }
  const link = event.target.closest('a[href^="#"]');
  if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const hash = link.getAttribute('href');
  if (!menuRoutes.has(hash) && !hash.startsWith('#config-group-')) return;
  event.preventDefault();
  openMenuConfig(hash, link);
});
$('config-return').onclick = () => { if (history.state?.menuConfigFrom === current) history.back(); };
window.addEventListener('hashchange', handleConsoleRoute);
document.querySelectorAll('[data-resource-tab]').forEach(button => { button.onclick = () => openMenuRoute('#tab-' + button.dataset.resourceTab, button); });

let chatAssetLoading=false;
function resetChatView(){window.cwChatPanel?.reset();}
function syncChatView(refresh=false,manualRefresh=false){
  if(window.cwChatPanel){window.cwChatPanel.sync(refresh,manualRefresh);return;}
  if(chatAssetLoading||document.hidden||$('tab-chat').classList.contains('hidden'))return;
  chatAssetLoading=true;
  const script=el('script'), account=current;
  script.src=${JSON.stringify(CHAT_ASSET.path)};
  script.onload=()=>{chatAssetLoading=false;window.cwChatPanel?.sync(true,manualRefresh);};
  script.onerror=()=>{
    chatAssetLoading=false;script.remove();
    if(account===current&&!$('tab-chat').classList.contains('hidden')){
      $('chat-status').textContent='聊天页面加载失败，可点刷新重试。';
      $('chat-refresh').onclick=()=>syncChatView(true,true);
    }
  };
  document.head.append(script);
}
${quickSearchScript}
${homelandScript}

let booted = false, booting = false;
async function boot() {
  if (booting || booted) return;
  booting = true;
  try {
    // 旧格式只有角色编号，无法确认写入者，清理后从角色接口读取参数。
    try {
      for (const key of Object.keys(localStorage)) if (key.startsWith('stages:')) localStorage.removeItem(key);
    } catch { /* 浏览器可能禁用本地存储。 */ }
    await window.systemAuth.check();
    await loadAccounts(true);
  } catch (error) {
    reportError(error);
    return;
  } finally {
    booting = false;
  }
  booted = true;
  handleConsoleRoute();
  pollCapture();
}
boot();
setInterval(refreshOverview, 20000);
function suspendConsolePage() {
  consoleSuspended = true;
  clearTimeout(consoleResumeTimer); consoleResumeTimer = 0;
  cancelJournalRead();
  stopConsoleLogStream();
}
function resumeConsolePage() {
  if (consoleIdentity.signal.aborted || document.hidden || consoleResumeTimer || !consoleSuspended && Date.now() - lastConsoleResume < 1000) return;
  consoleReadRequests.abortStale();
  consoleResumeTimer = setTimeout(async () => {
    // 只读复核可与可见性恢复共用请求，普通窗口聚焦时无需隐藏页面。
    const state = await window.systemAuth.check().catch(() => null);
    consoleResumeTimer = 0;
    if (!state || consoleIdentity.signal.aborted || document.hidden) return;
    consoleSuspended = false; lastConsoleResume = Date.now();
    if (!stream || stream.readyState === EventSource.CLOSED) subscribe();
    if ($('journal-dialog').open && !journalPage && !journalRequest) void readJournalPage();
    else maybeReadJournalUpdates();
    void refreshAccountStatuses(); refreshLoop(); refreshStages(); void refreshOverview();
    queueManualWorldRefresh();
    syncChatView(); refreshVisibleGiftLibrary();
  }, 0);
}
window.addEventListener('cw-system-identity-invalidated', () => {
  consoleIdentity.abort();
  suspendConsolePage();
  resetChatView();
  resetJournalData();
  logLabels.clear();
  accounts = [];
  pendingAccounts = [];
  selectConsoleAccount(null);
});
window.addEventListener('cw-system-auth-recovered', () => {
  if (!booted) { void boot(); return; }
  consoleSuspended = true;
  resumeConsolePage();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) suspendConsolePage(); else resumeConsolePage(); });
document.addEventListener('freeze', suspendConsolePage);
document.addEventListener('resume', resumeConsolePage);
window.addEventListener('pagehide', suspendConsolePage);
window.addEventListener('pageshow', event => { if (event.persisted) resumeConsolePage(); });
window.addEventListener('focus', resumeConsolePage);
window.addEventListener('online', resumeConsolePage);
setInterval(refreshAccountStatuses, 3000);
setInterval(() => {
  if (!document.hidden && accounts.some(row => (row.id === current ? snapshot : row.status)?.reconnect?.pending)) renderAccountOptions();
}, 1000);
setInterval(refreshLoop, 3000);
setInterval(refreshStages, 3000);
</script>
</body>
</html>`;
