const giftLabels={queued:'待兑换',sending:'兑换中',success:'兑换成功',used:'已处理',rejected:'受限',unknown:'待确认',skipped:'未发送'};
const giftSections=['redeem','library','records'];
let giftPage=1,giftRows=[],giftAccounts=[],giftSelected=new Set(),giftChosen=false,giftViewed='',giftStarting=false;
let giftSection = 'redeem', giftResult = '';
let giftCandidateRequest = null, giftPreviewRequest = null, giftPlan = null;
let giftUseCandidates = false, giftCandidateCodes = [], giftPinned = [];
let giftLibraryEntries = [], giftLibraryPage = 1;
const GIFT_PAGE_SIZE = 10;
const giftTableClock = new Intl.DateTimeFormat('zh-CN', {
  timeZone:'Asia/Shanghai', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23',
});
const giftLibrarySelected = new Set();
let giftLibraryBusy = false, giftLibraryDraft = '';
let giftLibraryRefreshQueued = false;
const giftAutomaticPending = new Set();
const giftLibraryRoute = '/api/gift-codes/library';
let giftChannelToggleBusy = false;

const postGiftChannel = (action,values,signal) => call(giftLibraryRoute+'/channels/'+action,{
  method:'POST',body:JSON.stringify({confirm:true,...values}),signal,
},{quiet:true});

async function toggleGiftChannel(source,button) {
  if (giftChannelToggleBusy) return;
  giftChannelToggleBusy = true;button.disabled = true;
  try {
    await postGiftChannel('toggle',{key:source.key,enabled:!source.enabled});
    showFeedback('gift-library',source.name+(source.enabled?'已停用':'已启用'),'success');
    refreshVisibleGiftLibrary();
  } catch(error) { showFeedback('gift-library',error.message,'error'); }
  finally { giftChannelToggleBusy = false;button.disabled = false; }
}

function openGiftChannelEditor(source,defaultPattern) {
  const editor = el('div','gift-channel-editor');
  const field = (label,control) => {
    const row = el('label','gift-channel-field');
    row.append(el('span','',label),control);
    editor.append(row);
    return row;
  };
  const name = el('input','config-input'),url = el('input','config-input'),mode = el('select','config-select');
  name.required = url.required = true;name.maxLength = 80;url.maxLength = 4096;url.type = 'url';
  name.value = source?.name ?? '';url.value = source?.url ?? '';
  for (const [value,label] of [['text','网页正文'],['raw','原始响应']]) {
    const option = el('option','',label);option.value = value;mode.append(option);
  }
  mode.value = source?.mode ?? 'text';
  field('渠道名称',name);field('公开网址',url);field('提取方式',mode);
  const jsonField = el('input','config-input');jsonField.maxLength = 128;jsonField.value = source?.jsonField ?? '';
  const jsonRow = field('JSON 数组字段（可选）',jsonField);
  jsonRow.hidden = mode.value !== 'raw';
  const pattern = el('textarea','config-input');pattern.rows = 3;pattern.maxLength = 2000;pattern.required = true;
  pattern.value = source?.pattern ?? defaultPattern ?? '';
  field('提取正则',pattern);
  const status = el('p','dim gift-channel-preview'), preview = smallButton('预览提取');
  status.setAttribute('role','status');
  editor.append(el('p','dim','可用 code 捕获码值，startsAt 与 expiresAt 捕获生效和到期时间。'),preview,status);
  openConfirm(source ? '编辑礼包渠道' : '新增礼包渠道',[editor],null);
  const modal = $('modal'), ok = $('m-ok'), previewAbort = new AbortController();
  modal.addEventListener('close',()=>previewAbort.abort(),{once:true});
  ok.hidden = false;ok.textContent = '保存';
  const controls = [name,url,mode,jsonField,pattern];
  const active = () => modal.open && $('m-body').contains(editor);
  const draft = () => ({key:source?.key,name:name.value,url:url.value,mode:mode.value,
    jsonField:mode.value==='raw' ? jsonField.value : '',pattern:pattern.value});
  let busy = false;
  const setBusy = value => {
    busy = value;
    for (const control of [...controls,preview,ok]) control.disabled = value;
  };
  for (const control of controls) control.oninput = ()=>{status.textContent='';};
  mode.onchange = ()=>{jsonRow.hidden = mode.value!=='raw';status.textContent='';};
  preview.onclick = async () => {
    if (busy || !controls.every(control=>control.reportValidity())) return;
    setBusy(true);status.textContent = '正在读取并提取…';
    try {
      const result = await postGiftChannel('preview',draft(),previewAbort.signal);
      if (active()) status.textContent = ['识别 '+result.count+' 个礼包码',
        result.count > result.codes.length ? '显示前 '+result.codes.length+' 个' : '',result.codes.join('、')]
        .filter(Boolean).join(' · ');
    } catch(error) { if (active()) status.textContent=error.message; }
    finally { if (active()) setBusy(false); }
  };
  ok.onclick = async () => {
    if (busy || !controls.every(control=>control.reportValidity())) return;
    setBusy(true);status.textContent = '正在保存…';
    try {
      await postGiftChannel('save',draft());
      if (active()) closeModal();
      showFeedback('gift-library','礼包渠道已保存','success');
      refreshVisibleGiftLibrary();
    } catch(error) { if (active()) status.textContent=error.message; }
    finally { if (active()) setBusy(false); }
  };
  name.focus();
}

function paintGiftSources(data) {
  const sources = clear($('gift-library-sources'));
  if (data.canManageChannels) {
    const add = smallButton('新增渠道');
    add.onclick = () => openGiftChannelEditor(null,data.defaultChannelPattern);
    sources.append(add);
  }
  for (const source of data.sources ?? []) {
    const row = el('div','gift-source-row');
    const info = el('div','bar'),link = el('a','',source.name);
    link.href = source.url;link.target = '_blank';link.rel = 'noopener noreferrer';
    const time = when(source.lastSuccessAt),description = time ? '最近成功 '+time : '尚未同步';
    info.append(link,el('span','dim',source.enabled === false ? '已停用 · '+description : description));
    if (data.canManageChannels) {
      if (!source.builtin) {
        const edit = smallButton('编辑');
        edit.setAttribute('aria-label','编辑 '+source.name);
        edit.onclick = () => openGiftChannelEditor(source,data.defaultChannelPattern);
        info.append(edit);
      }
      const label = source.enabled ? '停用' : '启用',toggle = smallButton(label);
      toggle.setAttribute('aria-label',label+' '+source.name);
      toggle.onclick = () => toggleGiftChannel(source,toggle);
      info.append(toggle);
    }
    row.append(info);
    if (source.lastError) row.append(el('div','warn',source.lastError));
    sources.append(row);
  }
}

function refreshVisibleGiftLibrary() {
  if (document.hidden || giftSection !== 'library' || $('tab-giftcodes').classList.contains('hidden')) return;
  if (giftLibraryBusy) giftLibraryRefreshQueued = true;
  else void refreshGiftLibrary();
}

async function refreshGiftLibrary(path = giftLibraryRoute, payload) {
  if (giftLibraryBusy) return null;
  giftLibraryBusy = true;
  const status = $('gift-library-status');
  $('gift-library-refresh').disabled = $('gift-library-add').disabled = true;
  if (payload) showFeedback('gift-library', path.endsWith('/refresh') ? '正在同步公共礼包码…' : '正在保存礼包码…');
  try {
    const data = await call(path, payload ? { method:'POST', body:JSON.stringify(payload) } : undefined, { quiet:true });
    paintGiftSources(data);
    giftLibraryEntries = data.historyRows ?? data.rows.map(([code, , expiresAt, manual, syncedAt]) => ({code,expiresAt,manual,syncedAt}));
    const selectable = new Set(giftLibraryEntries.filter(giftLibrarySelectable).map(row=>row.code));
    for (const code of giftLibrarySelected) if (!selectable.has(code)) giftLibrarySelected.delete(code);
    paintGiftLibrary();
    const runs = data.syncHistory ?? [];
    const latest = runs[0];
    const lastAutomatic = latest?.daily === false ? runs.find(row => row.daily) : null;
    const lastSync = latest?.at ?? data.lastSyncedAt;
    const syncLabel = latest ? (latest.daily ? '自动同步' : '手动同步') : '最近同步';
    status.textContent = [
      lastSync ? syncLabel + ' ' + giftTableClock.format(new Date(lastSync)) : '使用本地快照',
      latest && '本次新增 ' + latest.addedCodes.length,
      lastAutomatic && '上次自动 ' + giftTableClock.format(new Date(lastAutomatic.at)),
      Number.isInteger(data.newCount) && '今日新增 ' + data.newCount,
      '每小时整点同步（北京时间）',
      data.lastError && '有渠道同步失败',
    ].filter(Boolean).join(' · ');
    status.className = data.lastError ? 'warn' : 'dim';
    if (payload) {
      const error = path.endsWith('/refresh') && data.lastError;
      const summary = Number.isInteger(data.added) ? '新增 ' + data.added + ' 个礼包码' : '礼包码库已刷新';
      showFeedback('gift-library', error ? (Number.isInteger(data.added) ? summary + ' · ' + error : error) : summary, error ? 'warning' : 'success');
    }
    return data;
  } catch (error) {
    if (payload) showFeedback('gift-library', error.message, 'error');
    else { status.className = 'warn'; status.textContent = '礼包码库未读取'; }
    return null;
  } finally {
    giftLibraryBusy = false;
    $('gift-library-refresh').disabled = $('gift-library-add').disabled = false;
    if (giftLibraryRefreshQueued) {
      giftLibraryRefreshQueued = false;
      refreshVisibleGiftLibrary();
    }
  }
}

$('gift-library-sources-toggle').onclick = () => {
  const sources = $('gift-library-sources');
  sources.hidden = !sources.hidden;
  $('gift-library-sources-toggle').setAttribute('aria-expanded', String(!sources.hidden));
};
$('gift-library-refresh').onclick = () => refreshGiftLibrary(giftLibraryRoute + '/refresh', { confirm:true });
$('gift-library-add').onclick = () => {
  if (giftLibraryBusy) return;
  const input = el('textarea','w-full');
  input.id = 'gift-library-entry';
  input.rows = 5;
  input.maxLength = 12000;
  input.value = giftLibraryDraft;
  const label = el('label','','礼包码（换行或逗号分隔，每批最多 100 个）');
  label.htmlFor = input.id;
  input.oninput = () => {
    giftLibraryDraft = input.value;
    $('m-ok').disabled = !input.value.trim();
  };
  openConfirm('批量录入礼包码', [label, input], async () => {
    const saved = await refreshGiftLibrary(giftLibraryRoute + '/manual', { confirm:true, codes:input.value });
    if (saved) giftLibraryDraft = '';
  }, '保存');
  input.oninput();
};


function paintGiftPager(prefix, page, count) {
  const pages = Math.max(1, Math.ceil(count / GIFT_PAGE_SIZE));
  page = Math.min(pages, Math.max(1, page));
  $(prefix+'-prev').disabled = page === 1;
  $(prefix+'-next').disabled = page === pages;
  $(prefix+'-page').textContent = page+' / '+pages+' 页 · '+count+' 个码';
  return page;
}

function giftTimeCell(stamp, firstSeenAt = null) {
  const date = new Date(stamp);
  if (!stamp || !Number.isFinite(date.getTime())) return el('td','gift-table-time','—');
  const dayOnly = /^\d{4}-\d{2}-\d{2}$/.test(stamp);
  const time = el('time','',dayOnly ? stamp.slice(5).replace('-','/') : giftTableClock.format(date));
  time.dateTime = stamp;
  const full = dayOnly ? stamp : date.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
  const first = firstSeenAt ? new Date(firstSeenAt) : null;
  const description = first && Number.isFinite(first.getTime())
    ? full+' · 首次入库 '+first.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}) : full;
  time.title = description;
  time.setAttribute('aria-label',description);
  const cell = el('td','gift-table-time');
  cell.append(time);
  return cell;
}

function giftLibrarySelectable(row) {
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0,10);
  return !row.state && (!row.expiresAt || row.expiresAt >= today);
}

function paintGiftLibrarySelection() {
  $('gift-library-count').textContent = giftLibrarySelected.size ? '已选 '+giftLibrarySelected.size+' 个' : '';
  $('gift-library-pick').disabled = !giftLibrarySelected.size || giftStarting;
}

function paintGiftLibrary() {
  const body = clear($('gift-library-rows')), query = $('gift-library-search').value.trim().toLowerCase();
  const filter = $('gift-library-filter').value || 'all';
  const stateFilter = $('gift-library-state-filter').value || 'all';
  const visible = giftLibraryEntries.filter(row => (!query || row.code.toLowerCase().includes(query)) &&
    (filter === 'all' || (filter === 'manual') === !!row.manual) &&
    (stateFilter !== 'new' || row.isNew) &&
    (stateFilter !== 'active' || giftLibrarySelectable(row)) &&
    (stateFilter !== 'history' || row.state !== '待生效' && !giftLibrarySelectable(row)));
  giftLibraryPage = paintGiftPager('gift-library',giftLibraryPage,visible.length);
  const start = (giftLibraryPage-1)*GIFT_PAGE_SIZE;
  for (const entry of visible.slice(start,start+GIFT_PAGE_SIZE)) {
    const {code,expiresAt,manual,syncedAt,firstSeenAt,isNew,state} = entry;
    const row = el('tr'), codeCell = el('td','break-all'), source = el('td','',manual ? '手动' : '公共');
    const label = el('label','gift-library-code'), input = el('input');
    input.type = 'checkbox';
    input.disabled = !giftLibrarySelectable(entry);
    input.checked = giftLibrarySelected.has(code);
    input.setAttribute('aria-label','选择 '+code);
    input.onchange = () => {
      if (input.checked) giftLibrarySelected.add(code);
      else giftLibrarySelected.delete(code);
      paintGiftLibrarySelection();
    };
    const codeText = el('span','',code);
    if (isNew) codeText.append(el('span','gift-library-new','新增'));
    if (state || input.disabled) codeText.append(el('small','dim gift-library-state',state || '已过期'));
    label.append(input,codeText);
    codeCell.append(label);
    row.append(codeCell,source,el('td','',expiresAt || '未知'),giftTimeCell(syncedAt,firstSeenAt));
    body.append(row);
  }
  if (!visible.length) {
    const row = el('tr'), message = el('td','dim',giftLibraryEntries.length ? '没有符合筛选的礼包码' : '码库暂无礼包码');
    message.colSpan = 4;
    row.append(message);
    body.append(row);
  }
  paintGiftLibrarySelection();
}
$('gift-library-search').oninput = $('gift-library-filter').onchange = $('gift-library-state-filter').onchange = () => {
  giftLibraryPage = 1;
  paintGiftLibrary();
};
$('gift-library-prev').onclick = () => { giftLibraryPage--; paintGiftLibrary(); };
$('gift-library-next').onclick = () => { giftLibraryPage++; paintGiftLibrary(); };

function giftCodesFrom(text) {
  return [...new Set(text.trim().split(/[\s,，;；]+/u).filter(Boolean))];
}
function giftCanStart(account) { return !account.paused && !account.running && !account.error; }
function giftTargets() { return giftAccounts.filter(a => giftSelected.has(a.id) && giftCanStart(a)).map(a=>a.id); }
function giftDraft() {
  const manual = giftCodesFrom($('gift-code-input').value);
  const codes = [...new Set([...manual,...giftPinned,...giftCandidateCodes])];
  const input = codes.join('\n');
  const problem = codes.length > 100 || input.length > 12000 ? '本轮最多 100 个码，请减少后再核对'
    : codes.some(code=>code.length>128) ? '每个礼包码最多 128 个字符' : '';
  const payload = { accounts:giftTargets(), codes:input, retryCodes:$('gift-retry').checked ? manual : [] };
  return { manual,codes,problem,payload,key:JSON.stringify(payload) };
}
function appendGiftCodes(base, candidates) {
  const seen = new Set(base), additions = [];
  let length = base.join('\n').length;
  for (const code of candidates) {
    if (seen.has(code) || code.length > 128) continue;
    const next = length + Number(length > 0) + code.length;
    if (seen.size >= 100 || next > 12000) break;
    seen.add(code);
    additions.push(code);
    length = next;
  }
  return additions;
}
function currentGiftPlan(draft = giftDraft()) {
  return giftPlan?.key === draft.key ? giftPlan.data : null;
}

function paintGiftControls() {
  const draft = giftDraft(), plan = currentGiftPlan(draft);
  const {codes,problem,payload} = draft;
  $('gift-draft-count').textContent = codes.length ? '本轮 '+codes.length+' 个码' : '';
  $('gift-clear-picks').hidden = !giftPinned.length && !giftCandidateCodes.length;
  $('gift-clear-picks').disabled = giftStarting;
  $('gift-load-candidates').disabled = !!giftCandidateRequest || giftStarting || !payload.accounts.length;
  $('gift-check-plan').disabled = giftStarting || !!giftPreviewRequest || !!giftCandidateRequest
    || !payload.accounts.length || !codes.length || !!problem;
  $('gift-code-start').disabled = giftStarting || !!giftPreviewRequest || !plan?.quote || !plan.ready;
  $('gift-plan-summary').textContent = problem || (giftPreviewRequest ? '正在核对本轮兑换清单…'
    : plan ? plan.ready+' 次待提交 · 跳过 '+plan.skipped+' 项'
      : codes.length ? '核对本轮后查看每个码的提交账号' : '');
  $('gift-plan-rows').hidden = !plan;
  const retryable = plan?.items.some(item => draft.manual.includes(item.code) && item.skipped.some(row=>row.retryable));
  $('gift-retry-row').hidden = !retryable && !$('gift-retry').checked;
  $('gift-retry').disabled = giftStarting;
  const ready = plan && new Set(plan.items.flatMap(item=>item.ready));
  $('gift-login-warning').hidden = !giftAccounts.some(a => !a.connected && (ready ? ready.has(a.id) : payload.accounts.includes(a.id)));
  paintGiftLibrarySelection();
}
function invalidateGiftPlan(resetRetry = true) {
  giftPlan = giftPreviewRequest = null;
  if (resetRetry) $('gift-retry').checked = false;
  dismissFeedback('gift-plan');
  paintGiftControls();
}
function giftSelectionChanged() {
  giftCandidateRequest = null;
  giftCandidateCodes = [];
  invalidateGiftPlan();
  if (giftUseCandidates && giftSection === 'redeem') void loadGiftCandidates();
}

function paintGiftPlan(plan) {
  const names = new Map(plan.accounts.map(a=>[a.id,a.title]));
  const title = id => names.get(id) || id;
  const root = clear($('gift-plan-rows'));
  for (const item of plan.items) {
    const row = el('li');
    row.append(el('strong','',item.code));
    if (item.ready.length) row.append(el('div','dim','提交给 '+item.ready.map(title).join('、')));
    if (item.skipped.length) row.append(el('div','dim','跳过 '+item.skipped.map(({id,reason})=>title(id)+'（'+reason+'）').join('、')));
    root.append(row);
  }
}

async function loadGiftPreview(queryApi = call) {
  const draft = giftDraft();
  if (giftStarting || giftPreviewRequest || giftCandidateRequest || draft.problem || !draft.codes.length || !draft.payload.accounts.length) return;
  const owner = current, request = {};
  giftPlan = null;
  giftPreviewRequest = request;
  paintGiftControls();
  const active = () => current === owner && giftPreviewRequest === request && giftDraft().key === draft.key;
  try {
    const data = await queryApi('/api/gift-codes/preview',{method:'POST',body:JSON.stringify(draft.payload)},{quiet:true});
    if (!active()) return;
    giftPlan = {key:draft.key,data};
    paintGiftPlan(data);
  } catch (error) {
    if (active()) showFeedback('gift-plan','兑换清单读取失败 · '+error.message,'error');
  } finally {
    if (giftPreviewRequest === request) {
      giftPreviewRequest = null;
      paintGiftControls();
    }
  }
}
async function loadGiftCandidates(queryApi = call) {
  const targets = giftTargets();
  if (!targets.length || giftCandidateRequest || giftStarting) return;
  giftUseCandidates = true;
  const owner = current, selection = JSON.stringify(targets), request = {};
  giftCandidateRequest = request;
  giftCandidateCodes = [];
  invalidateGiftPlan();
  const active = () => giftCandidateRequest === request && current === owner && JSON.stringify(giftTargets()) === selection;
  showFeedback('gift-candidates','正在核对所选账号的候选码…');
  try {
    const query = targets.map(id=>'selected='+encodeURIComponent(id)).join('&');
    const data = await queryApi('/api/gift-codes/candidates?'+query,undefined,{quiet:true});
    if (!active()) return;
    const base = giftDraft().codes;
    const available = data.candidates.map(row=>row.code).filter(code=>!base.includes(code));
    giftCandidateCodes = appendGiftCodes(base, available);
    const total = giftCandidateCodes.length;
    showFeedback('gift-candidates',total ? '已加入 '+total+' 个候选码'+(available.length>total?' · 本轮已满':'')
      : '当前没有可追加的候选码',total?'success':'info');
    giftCandidateRequest = null;
    paintGiftControls();
    await loadGiftPreview();
  } catch (error) {
    if (active()) showFeedback('gift-candidates','候选码读取失败 · '+error.message,'error');
  } finally {
    if (giftCandidateRequest === request) {
      giftCandidateRequest = null;
      paintGiftControls();
    }
  }
}

$('gift-load-candidates').onclick = () => loadGiftCandidates(manualRefreshCall);
$('gift-check-plan').onclick = () => loadGiftPreview(manualRefreshCall);
$('gift-code-input').oninput = () => invalidateGiftPlan();
$('gift-retry').onchange = () => { invalidateGiftPlan(false); void loadGiftPreview(); };
$('gift-clear-picks').onclick = () => {
  giftUseCandidates = false;
  giftCandidateRequest = null;
  giftPinned = [];
  giftCandidateCodes = [];
  invalidateGiftPlan();
};
$('gift-library-pick').onclick = () => {
  if (giftStarting || !giftLibrarySelected.size) return;
  const base = giftDraft().codes;
  const codes = appendGiftCodes(base, giftLibrarySelected);
  for (const code of [...base,...codes]) giftLibrarySelected.delete(code);
  if (!codes.length) {
    paintGiftLibrary();
    showFeedback('gift-library',giftLibrarySelected.size ? '本轮已满' : '所选礼包码已在本轮','info');
    return;
  }
  giftPinned.push(...codes);
  invalidateGiftPlan();
  paintGiftLibrary();
  selectGiftSection('redeem',true);
  showFeedback('gift-library','已加入 '+codes.length+' 个码'+(giftLibrarySelected.size?' · 余码保留勾选':''));
  if (!giftCandidateRequest) void loadGiftPreview();
};

function giftRecordStatus(row) {
  if (row.status === 'queued' || row.status === 'sending') return 'pending';
  if (row.status === 'skipped' && row.detail === '已有兑换记录，未重发') return 'used';
  if (row.status === 'skipped' && row.detail === '上次结果待确认，未重发') return 'unknown';
  return row.status;
}
function giftRecordedTime(row) { return Date.parse(row.at) || 0; }
function giftRecordRank(row) {
  if (row.status === 'success') return 3;
  if (giftRecordStatus(row) === 'used') return 2;
  return row.status === 'skipped' ? 0 : 1;
}

function filteredGiftRecords() {
  const byCode = new Map();
  for (const row of giftRows) {
    if (!row.code) continue;
    const previous = byCode.get(row.code);
    const rank = giftRecordRank(row), previousRank = previous ? giftRecordRank(previous) : -1;
    if (rank > previousRank || (rank === previousRank && giftRecordedTime(row) > giftRecordedTime(previous))) {
      byCode.set(row.code,row);
    }
  }
  const filter = $('gift-record-filter').value || 'all';
  return [...byCode.values()].filter(row=>filter === 'all' || giftRecordStatus(row) === filter)
    .sort((a,b)=>giftRecordedTime(b)-giftRecordedTime(a));
}
function paintGiftPage() {
  const records=filteredGiftRecords();
  $('gift-export').disabled=!records.length;
  giftPage = paintGiftPager('gift',giftPage,records.length);
  const start = (giftPage-1)*GIFT_PAGE_SIZE, visible = records.slice(start,start+GIFT_PAGE_SIZE);
  const body = $('gift-code-history'), render = JSON.stringify([giftViewed,giftPage,visible]);
  if (render === body.pageKey) return;
  body.pageKey = render;
  clear(body);
  if (!visible.length) {
    const row = el('tr'), message = el('td','dim','当前筛选下没有兑换记录');
    message.colSpan = 4;
    row.append(message);
    body.append(row);
    return;
  }
  for (const record of visible) {
    const row = el('tr'), label = giftLabels[giftRecordStatus(record)] || giftLabels[record.status] || record.status;
    row.append(el('td','break-all',record.code),el('td','',label),el('td','',record.detail || '—'),giftTimeCell(record.at));
    body.append(row);
  }
}
$('gift-prev').onclick = () => { giftPage--; paintGiftPage(); };
$('gift-next').onclick = () => { giftPage++; paintGiftPage(); };
$('gift-record-filter').onchange = () => { giftPage=1; paintGiftPage(); };
$('gift-export').onclick=()=>{
  const records=filteredGiftRecords();
  if(!records.length)return;
  const csv=value=>{
    const text=String(value??'');
    const safe=/^[\t\r\n ]*[=+@-]/.test(text)?"'"+text:text;
    return '"'+safe.replaceAll('"','""')+'"';
  };
  const rows=[['礼包码','状态','结果','时间'],...records.map(row=>[row.code,giftLabels[giftRecordStatus(row)]??row.status,row.detail,row.at])];
  const href=URL.createObjectURL(new Blob(['\uFEFF'+rows.map(row=>row.map(csv).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const link=el('a');link.href=href;link.download='礼包兑换记录.csv';link.click();
  setTimeout(()=>URL.revokeObjectURL(href),1000);
};
$('gift-record-account').onchange = () => {
  giftViewed=$('gift-record-account').value; giftRows=[]; giftPage=1; paintGiftPage(); void refreshGiftCodes();
};

function selectGiftSection(value, focus = false) {
  giftSection = value;
  for (const id of giftSections) {
    const button = $('gift-tab-'+id), active = id === value;
    button.tabIndex = active ? 0 : -1;
    button.setAttribute('aria-selected',String(active));
    $('gift-section-'+id).hidden = !active;
    if (active && focus) button.focus({preventScroll:true});
  }
  if (value === 'library') void refreshGiftLibrary();
  if (value === 'records') void refreshGiftCodes();
  if (value === 'redeem' && giftUseCandidates && !giftCandidateCodes.length && !currentGiftPlan()) void loadGiftCandidates();
}
for (const [index,id] of giftSections.entries()) {
  const button = $('gift-tab-'+id);
  button.onclick = () => selectGiftSection(id);
  button.onkeydown = event => {
    const length = giftSections.length;
    const next = event.key === 'ArrowRight' ? (index+1)%length : event.key === 'ArrowLeft' ? (index+length-1)%length
      : event.key === 'Home' ? 0 : event.key === 'End' ? length-1 : null;
    if (next !== null) { event.preventDefault(); selectGiftSection(giftSections[next],true); }
  };
}

function giftAccountNote(account) {
  if (account.error) return account.error;
  if (account.running) return '兑换中 '+(account.total-(account.counts.queued??0)-(account.counts.sending??0))+'/'+account.total;
  return account.paused ? '已暂停' : account.connected ? '已连接' : '未连接';
}
function paintGiftState() {
  const running = giftAccounts.filter(a=>a.running).length;
  $('gift-code-state').textContent = running ? '正在兑换 · '+running+' 个账号' : giftResult;
}
async function toggleGiftAutomatic(id) {
  const account=giftAccounts.find(row=>row.id===id);
  if (!account || account.error || giftAutomaticPending.has(id)) return;
  giftAutomaticPending.add(id);
  dismissFeedback('gift-automatic');
  paintGiftAccounts();
  try {
    const {automatic} = await call('/api/gift-codes/automatic?account='+encodeURIComponent(id),{
      method:'POST',body:JSON.stringify({confirm:true,enabled:!account.automatic}),
    });
    const row = giftAccounts.find(a=>a.id===id);
    if (row) row.automatic = automatic;
  } catch (error) { showFeedback('gift-automatic',error.message,'error'); }
  finally {
    giftAutomaticPending.delete(id);
    paintGiftAccounts();
    if (!$('tab-giftcodes').classList.contains('hidden')) void refreshGiftCodes();
  }
}
function paintGiftAccounts() {
  const box = $('gift-account-list');
  const key = JSON.stringify(giftAccounts.map(a=>[a.id,a.title]));
  if (box.accountsKey !== key) {
    box.accountsKey = key;
    clear(box);
    for (const a of giftAccounts) {
      const input=el('input'); input.type='checkbox';
      input.onchange=()=>{
        giftChosen=true;
        if(input.checked) giftSelected.add(a.id); else giftSelected.delete(a.id);
        giftSelectionChanged(); paintGiftAccounts();
      };
      const choice=el('label','gift-account-choice'), indicator=el('span','gift-account-indicator');
      indicator.setAttribute('aria-hidden','true');
      choice.append(input,indicator,el('span','gift-account-name',a.title));
      const automatic=component('ui-switch');
      automatic.setAttribute('aria-label',a.title+'自动兑换');
      automatic.onclick=()=>toggleGiftAutomatic(a.id);
      const setting=el('label','gift-automatic');
      setting.append(el('span','dim','自动'),automatic);
      const row=el('div','gift-account-row');
      row.append(choice,setting);
      box.append(row);
    }
  }
  giftAccounts.forEach((a,index)=>{
    const row = box.children[index], choice = row.firstChild, automatic = row.lastChild.lastChild;
    const [input,indicator,title] = choice.children;
    const note = giftAccountNote(a);
    const state = a.error ? 'error' : a.running ? 'busy' : a.paused ? 'paused' : a.connected ? 'online' : 'offline';
    input.checked=giftSelected.has(a.id);
    input.disabled=giftStarting||!giftCanStart(a);
    input.setAttribute('aria-label',a.title+' · '+note);
    indicator.setAttribute('data-state',state);
    choice.title=a.title+' · '+note;
    title.textContent=a.running || a.error ? choice.title : a.title;
    setTaskSwitch(automatic,a.automatic===true);
    automatic.disabled=!!a.error||giftAutomaticPending.has(a.id);
  });
  $('gift-select-all').disabled=giftStarting||!giftAccounts.some(giftCanStart);
  $('gift-select-none').disabled=giftStarting||!giftSelected.size;
  $('gift-selected-count').textContent='本轮账号 '+giftTargets().length+' / '+giftAccounts.length;
  const picker=$('gift-record-account'), choices=giftAccounts.map(a=>[a.id,a.title]);
  if (picker.options.length!==choices.length || choices.some(([id,title],index)=>picker.options[index]?.value!==id||picker.options[index]?.text!==title)) {
    picker.replaceChildren(...choices.map(([id,title])=>new Option(title,id)));
  }
  picker.value=giftViewed;
  paintGiftControls();
}
$('gift-select-all').onclick=()=>{giftChosen=true;giftSelected=new Set(giftAccounts.filter(giftCanStart).map(a=>a.id));giftSelectionChanged();paintGiftAccounts();};
$('gift-select-none').onclick=()=>{giftChosen=true;giftSelected.clear();giftSelectionChanged();paintGiftAccounts();};

let giftTimer, giftVersion=0, giftContext=0;
function giftAccountChanged() {
  ++giftContext;
  ++giftVersion;
  clearTimeout(giftTimer);
  giftViewed=current||'';
  giftResult='';
  dismissFeedback('gift-redeem');
  dismissFeedback('gift-automatic');
  giftChosen=false;
  giftSelected=new Set(current?[current]:[]);
  giftRows=[];giftPage=1;paintGiftPage();paintGiftState();
  giftSelectionChanged();
  paintGiftAccounts();
  if (!$('tab-giftcodes').classList.contains('hidden')) void refreshGiftCodes();
}
async function refreshGiftCodes() {
  const version=++giftVersion;
  clearTimeout(giftTimer);
  if (!accounts.some(a=>a.id===giftViewed)) giftViewed=current||'';
  if (!giftChosen) giftSelected=new Set(current?[current]:[]);
  const viewed=giftViewed;
  if (!viewed) {
    giftAccounts=[];giftSelected.clear();giftRows=[];giftPage=1;giftResult='请先添加账号';
    paintGiftPage();paintGiftAccounts();paintGiftState();return;
  }
  try {
    const [list,data]=await Promise.all([
      call('/api/gift-codes/accounts'),giftSection==='records' ? call('/api/gift-codes?account='+encodeURIComponent(viewed)) : null,
    ]);
    if (version!==giftVersion) return;
    const previous = JSON.stringify(giftTargets());
    giftAccounts=list.accounts;
    for (const id of [...giftSelected]) if (!giftAccounts.some(a=>a.id===id&&!a.paused)) giftSelected.delete(id);
    if (previous!==JSON.stringify(giftTargets())) giftSelectionChanged();
    if (data) {giftRows=data.rows;paintGiftPage();}
    paintGiftAccounts();paintGiftState();
    if (!$('tab-giftcodes').classList.contains('hidden') && !giftStarting) {
      if (giftAccounts.some(a=>a.running)) giftTimer=setTimeout(refreshGiftCodes,750);
      else if (giftAccounts.some(a=>a.automatic&&a.connected&&!a.paused)) giftTimer=setTimeout(refreshGiftCodes,7500);
    }
  } catch(error) { if(version===giftVersion)$('gift-code-state').textContent=error.message; }
}
$('gift-code-start').onclick=async()=>{
  const draft=giftDraft(), plan=currentGiftPlan(draft);
  if (giftStarting || !plan?.quote || !plan.ready) return;
  const context=giftContext;
  ++giftVersion;
  clearTimeout(giftTimer);
  giftStarting=true;
  dismissFeedback('gift-redeem');
  paintGiftAccounts();
  try {
    const data=await call('/api/gift-codes/redeem',{method:'POST',body:JSON.stringify({confirm:true,...draft.payload,quote:plan.quote})},{quiet:true});
    if (context!==giftContext) return;
    const started=data.results.filter(row=>row.accepted), failed=data.results.filter(row=>row.error);
    const planned=started.reduce((n,row)=>n+row.planned,0), skipped=data.results.reduce((n,row)=>n+(row.skipped??0),0);
    giftResult='已入队 '+planned+' 次 · 跳过 '+skipped+' 项';
    if (failed.length) showFeedback('gift-redeem',failed.map(row=>row.title+'（'+row.error+'）').join('、'),'warning');
    if (!failed.length && giftDraft().key===draft.key) {
      $('gift-code-input').value='';
      giftPinned=[];
      giftCandidateCodes=[];
      giftUseCandidates=false;
    }
    if (started.length && !started.some(row=>row.id===giftViewed)) {
      giftViewed=started[0].id;
      giftRows=[];giftPage=1;
    }
  } catch(error){if(context===giftContext)showFeedback('gift-redeem',error.message,'error');}
  finally {
    giftStarting=false;
    if (context===giftContext) invalidateGiftPlan();
    paintGiftAccounts();
    paintGiftState();
    if (!$('tab-giftcodes').classList.contains('hidden')) {
      await refreshGiftCodes();
      if (context!==giftContext && giftUseCandidates && giftSection==='redeem') void loadGiftCandidates();
    }
  }
};
