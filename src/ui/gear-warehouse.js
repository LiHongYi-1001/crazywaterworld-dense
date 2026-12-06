const gearSectionTabs = [...$('inventory-sections').querySelectorAll('[data-gear-kind]')];
const gearDialog = $('gear-detail-dialog');
const gearPageSize = 20;
let gearKind = 'materials', gearState = null;
let gearTimer = null;

function gearPanelVisible() {
  return gearKind !== 'materials' && !$('tab-inventory').classList.contains('hidden') && !document.hidden;
}

function gearDetailVisible() {
  if (!gearDialog.open || document.hidden) return false;
  return gearState?.item?.source === 'heroes' ? !$('tab-heroes').classList.contains('hidden') : gearPanelVisible();
}

function petRerollsVisible() { return !$('tab-heroes').classList.contains('hidden') && !document.hidden; }
function gearViewVisible() { return gearPanelVisible() || gearDetailVisible() || petRerollsVisible(); }
function gearStore(view, kind) { return kind === 'pet' ? view.pets : view; }
function gearDetailStore(view, kind) { return kind === 'pet' ? view.pets : view.item?.read; }

function syncGearWarehouse() {
  const scope = activityAccountScope();
  if (gearState?.scope !== scope) {
    if (gearDialog.open) gearDialog.close();
    gearState = { scope, data:null, run:null, page:0, loading:false, writing:false, error:'', item:null,
      pets:{ data:null, loading:false, error:'' } };
    $('gear-search').value = '';
    clear($('gear-results')); clear($('gear-filters')); clear($('gear-pages'));
    clear($('pet-reroll-results'));
    $('pet-reroll-status').textContent='等待读取战备室';
    paintGearRun();
  }
  if (gearDialog.open && !gearDetailVisible()) gearDialog.close();
  if (!gearViewVisible()) { clearTimeout(gearTimer); gearTimer = null; return; }
  if (!current || !snapshot.connected || snapshot.paused || disconnected.has(current)) {
    $('gear-status').textContent = '连接当前角色后查看仓库';
    $('pet-reroll-status').textContent='连接当前角色后查看战备室';
    if (gearDialog.open) gearDialog.close();
    return;
  }
  if (gearPanelVisible() && !gearState.data && !gearState.error) void loadGearWarehouse();
  if (petRerollsVisible() && !gearState.pets.data && !gearState.pets.error) void loadGearWarehouse('pet');
  if (gearState.run?.running) queueGearStatus();
}

function chooseGearSection(button) {
  gearKind = button.dataset.gearKind;
  for (const tab of gearSectionTabs) {
    tab.setAttribute('aria-selected', String(tab === button));
    tab.tabIndex = tab === button ? 0 : -1;
  }
  const materials = gearKind === 'materials';
  $('inventory-materials').hidden = !materials;
  $('gear-warehouse-panel').hidden = materials;
  $('warehouse-forge').hidden = gearKind !== 'equipment';
  $('gear-warehouse-panel').setAttribute('aria-labelledby', button.id);
  syncGearWarehouse();
  if (!$('tab-inventory').classList.contains('hidden')) void refreshManualWorld();
  if (!materials && gearState?.data) { gearState.page = 0; paintGearFilters(); paintGearRows(); queueGearStatus(); }
}

for (const [index, button] of gearSectionTabs.entries()) {
  button.onclick = () => chooseGearSection(button);
  button.onkeydown = event => {
    const count = gearSectionTabs.length;
    const at = event.key === 'ArrowRight' ? (index + 1) % count : event.key === 'ArrowLeft' ? (index + count - 1) % count
      : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : null;
    if (at !== null) {
      event.preventDefault();
      const next = gearSectionTabs[at];
      next.focus({ preventScroll:true });
      configRevealTab(next);
      chooseGearSection(next);
    }
  };
}

async function loadGearWarehouse(kind = 'equipment', repeatAfterLoad = false, queryApi = call) {
  const view = gearState;
  if (!view || !current || !gearViewVisible()) return;
  const pet = kind === 'pet', store = gearStore(view,kind);
  if (store.loading) {
    if (repeatAfterLoad) store.reload = true;
    return;
  }
  const refresh = $(pet?'pet-reroll-refresh':'gear-refresh'), status = $(pet?'pet-reroll-status':'gear-status');
  const previous = view.run;
  store.loading = true;
  paintGearDetailState();
  refresh.disabled = true;
  status.textContent = pet ? '正在读取战备室…' : '正在读取仓库…';
  try {
    const [data, run] = await Promise.all(pairedQueries(queryApi,
      () => queryApi(pet?'/api/pet-reroll':'/api/gear-warehouse?view=list'), () => queryApi('/api/gear-warehouse/auto')));
    if (view !== gearState || view.scope !== activityAccountScope()) return;
    store.data = data; store.error = '';
    if (view.run === previous) view.run = run;
    if (pet) paintPetRerolls();
    else if (gearKind !== 'materials') { paintGearFilters(); paintGearRows(); }
    paintGearRun();
    if (view.run?.running) queueGearStatus();
  } catch (error) {
    if (view === gearState) {
      store.error = error.message;
      status.textContent = error.message;
    }
  } finally {
    store.loading = false;
    if (view === gearState && view.scope === activityAccountScope()) {
      refresh.disabled = false;
      if (pet && gearDetailVisible() && view.item.kind === 'pet') paintGearDetail();
      else paintGearDetailState();
      if (store.reload) {
        store.reload = false;
        void loadGearWarehouse(kind);
      }
    }
  }
}

async function loadSelectedGear(repeatAfterLoad = false, queryApi = call) {
  const owner=gearState, selection=owner?.item, store=selection?.read;
  const active=()=>owner===gearState && selection===owner.item && owner.scope===activityAccountScope() && gearDetailVisible();
  if (!store || selection.kind === 'pet' || !active()) return;
  if (store.pending) {
    await store.pending.catch(()=>{});
    if (repeatAfterLoad && active()) return loadSelectedGear();
    return;
  }
  store.loading = true;
  paintGearDetailState();
  const previous=owner.run, query=new URLSearchParams({ view:'detail',kind:selection.kind,uid:selection.uid });
  store.pending = Promise.all(pairedQueries(queryApi,
    () => queryApi('/api/gear-warehouse?'+query), () => queryApi('/api/gear-warehouse/auto')));
  try {
    const [data,run]=await store.pending;
    if (!active()) return;
    store.data=data;
    store.error='';
    if (owner.run === previous) owner.run=run;
    paintGearRun();
    if (owner.run?.running) queueGearStatus();
  } catch(error) {
    if (active()) store.error=error.message;
  } finally {
    store.loading=false;
    store.pending=null;
    if (active()) paintGearDetail();
  }
}

async function refreshGearResult(kind) {
  if (kind === 'pet') return loadGearWarehouse(kind,true);
  const owner=gearState;
  if (!owner) return;
  const reads=[];
  if (gearPanelVisible()) reads.push(loadGearWarehouse(kind,true));
  else { owner.data=null; owner.error=''; }
  if (gearDetailVisible()) reads.push(loadSelectedGear(true));
  await Promise.all(reads);
}

function gearSelect(label, choices, selected = '') {
  const select = el('select');
  select.setAttribute('aria-label', label);
  for (const [value, name] of choices) { const option = el('option', '', name); option.value = value; select.append(option); }
  select.value = selected;
  return select;
}

function gearViewRows() { return gearState.data.rows.filter(row => row.kind === gearKind); }
function gearAttributeNames(row) { return row.attributeNames ?? [...row.baseAttrs,...row.attrs].map(attr=>attr.name); }

function paintGearFilters() {
  const rows = gearViewRows(), host = $('gear-filters');
  const previous = new Map([...host.querySelectorAll('select')].map(control => [control.dataset.filter, control.value]));
  clear(host);
  const filters = [
    ['qualityName', '品质', rows.map(row => row.qualityName)], ['star', '星级', rows.map(row => row.star)],
    ['rank', '评级', [1, 2, 3, 4]], ['type', '部位', gearKind === 'equipment' ? rows.map(row => row.type) : []],
    ['career', '职业', rows.map(row => row.career)], ['attr', '属性', rows.flatMap(gearAttributeNames)],
  ];
  for (const [key, label, values] of filters) {
    const list = [...new Set(values.filter(value => value !== '' && value != null))];
    if (!list.length) continue;
    const options = list.map(value => [String(value), key === 'rank' ? ['', 'C', 'B', 'A', 'S'][value] + ' 及以上' : key === 'star' ? value + ' 星' : String(value)]);
    const selected = previous.get(key);
    const control = gearSelect(label, [['', '全部' + label], ...options], options.some(([value]) => value === selected) ? selected : '');
    control.dataset.filter = key;
    control.onchange = () => { gearState.page = 0; paintGearRows(); };
    host.append(control);
  }
  $('gear-filter-panel').hidden = !host.children.length;
}

function gearQualityName(item) {
  return ({ GREEN:'绿', BLUE:'蓝', PURPLE:'紫', ORANGE:'金', RED:'红' })[item.qualityCode] ?? item.qualityName ?? '';
}

function gearPicture(item, size) {
  const picture = el('span','gear-picture');
  picture.dataset.quality = item.qualityCode ?? '';
  const stars = Number.isSafeInteger(item.star) && item.star >= 0 ? item.star : null;
  const description = [gearQualityName(item), stars === null ? '' : stars + ' 星'].filter(Boolean).join(' · ');
  const art = iconEl(item.icon, size, item.name, true);
  if (description) {
    picture.setAttribute('role','img');
    picture.setAttribute('aria-label',description);
    art.title = item.name + ' · ' + description;
  }
  picture.append(art);
  if (stars > 0) picture.append(el('span','gear-picture-stars',stars <= 5 ? '★'.repeat(stars) : '★' + stars));
  return picture;
}

function gearMeta(row, includeRoom = true) {
  if (row.kind === 'pet') return [gearQualityName(row), row.level == null ? '' : row.level + ' 级', includeRoom ? row.room : '',
    row.scheme === 1 || row.scheme === 2 ? '方案 ' + row.scheme : '方案待同步',
    row.pending.length ? '有待选词条' : ''].filter(Boolean).join(' · ');
  return [gearQualityName(row), row.level == null ? '' : row.level + ' 级', row.career,
    row.owner ? '穿戴 · ' + row.owner : '未穿戴', row.hasPending || row.pending?.length ? '有待选词条' : ''].filter(Boolean).join(' · ');
}

function paintPetRerolls() {
  const {rows,rooms,pendingAssignment} = gearState.pets.data, host = clear($('pet-reroll-results'));
  const petsByRoom = new Map(rows.map(row=>[row.buildingId,row]));
  $('pet-reroll-status').textContent = '在岗海兽 ' + rows.length + '/' + rooms.length
    + (pendingAssignment ? ' · 前次操作待确认' : '');
  for (const room of rooms) {
    const row = petsByRoom.get(room.buildingId), position = room.position + ' 号位';
    const entry = el('div','gear-list-row'), title = el('div','gear-item-label'), labels = el('div');
    labels.append(el('strong','',position + (row ? ' · ' + row.name : '')));
    if (row) title.append(gearPicture(row,26));
    labels.append(el('span','gear-item-note dim',row ? gearMeta(row,false) : room.reason || '空位'));
    title.append(labels);
    const actions = el('div','pet-room-actions');
    const change = smallButton(row ? '更换' : '上阵');
    change.setAttribute('aria-label',position + (row ? '更换海兽' : '海兽上阵'));
    change.disabled = !room.level || !!pendingAssignment || !!gearState.pets.assigning;
    change.onclick = () => void openPetRoomChange(room,row);
    actions.append(change);
    if (row) {
      const inspect = smallButton(row.quotes.length || row.pending.length ? '洗炼' : '查看');
      inspect.setAttribute('aria-label',inspect.textContent + row.room + '的' + row.name);
      inspect.onclick = () => openGearDetail(row,'heroes');
      actions.append(inspect);
    }
    entry.append(title,actions); host.append(entry);
  }
}

async function openPetRoomChange(room, pet) {
  const owner = gearState, position = room.position + ' 号位';
  if (!owner || owner.pets.assigning) return;
  const active = () => gearState===owner && owner.scope===activityAccountScope();
  const picker = el('fieldset','hero-gear-picker pet-room-picker');
  picker.hidden = true;
  picker.append(el('legend','sr-only','选择海兽'));
  const selected = () => picker.querySelector('input:checked')?.value;
  const status = el('p','dim','正在读取未上阵海兽…');
  status.setAttribute('role','status');
  const currentPet = el('p','dim',pet ? '当前海兽 ' + pet.name : '当前位置为空');
  const route = '/api/pet-room/assignment';
  let choices;
  openConfirm(position + (pet ? '更换海兽' : '海兽上阵'),[currentPet,picker,status],async()=>{
    const uid = selected();
    if (!active() || !choices?.previewKey || !uid || owner.pets.assigning) return;
    owner.pets.assigning = true;
    paintPetRerolls();
    try {
      const result = await call(route,{method:'POST',body:JSON.stringify({
        confirm:true,buildingId:room.buildingId,uid,previewKey:choices.previewKey,
      })});
      if (active()) showFeedback('pet-room-assignment',result.label,result.status==='confirmed'?'success':'info');
    } finally {
      owner.pets.assigning = false;
      if (active()) await loadGearWarehouse('pet',true);
    }
  },pet ? '确认更换' : '确认上阵');
  const modalActive = () => active() && $('modal').open && picker.isConnected;
  $('m-ok').disabled = true;
  try {
    choices = await call(route+'?buildingId='+encodeURIComponent(room.buildingId),undefined,{quiet:true});
    if (!modalActive()) return;
    if (choices.room.uid!==room.uid) {
      status.textContent = '该位置状态已变化，请重新打开选择海兽';
      void loadGearWarehouse('pet',true);
      return;
    }
    if (choices.pending || !choices.pets.length) {
      status.textContent = choices.pending ? '前次战备室操作待确认，请刷新后查看' : '没有可上阵的空闲海兽';
      return;
    }
    const identities = new Map();
    for (const pet of choices.pets) {
      const key = JSON.stringify([pet.name,pet.grade]);
      identities.set(key,(identities.get(key) ?? 0)+1);
    }
    for (const pet of choices.pets) {
      const card = el('label','hero-gear-choice-card hero-gear-choice-item pet-room-choice');
      const radio = el('input'); radio.type='radio'; radio.name='pet-room-choice'; radio.value=pet.uid;
      const name = pet.speciesName ?? pet.name;
      const quality = gearQualityName({qualityCode:pet.quality,qualityName:pet.quality});
      const picture = gearPicture({...pet,name,qualityCode:pet.quality},32);
      picture.setAttribute('aria-hidden','true');
      const details = el('span','hero-gear-choice-name');
      const meta = [quality,pet.grade==null ? '' : pet.grade+' 阶',pet.star+' 星',pet.level+' 级'].filter(Boolean).join(' · ');
      details.append(el('strong','',name),el('small','dim',meta));
      if (identities.get(JSON.stringify([pet.name,pet.grade]))>1)
        details.append(el('small','dim','编号 '+pet.uid));
      card.append(radio,picture,details);
      picker.append(card);
    }
    picker.hidden = false;
    picker.onchange = () => { if (modalActive()) $('m-ok').disabled = !selected(); };
    status.textContent = '';
  } catch (error) {
    if (modalActive()) status.textContent = error.message;
  }
}

function paintGearRows() {
  if (!gearState?.data) return;
  const selector = [...$('gear-filters').querySelectorAll('select')].filter(control => control.value);
  const term = $('gear-search').value.trim().toLocaleLowerCase();
  const shown = gearViewRows().filter(row => [row.name, row.owner].some(name => name.toLocaleLowerCase().includes(term)) && selector.every(control => {
    const field = control.dataset.filter, value = control.value;
    if (field === 'rank') return row.rank >= Number(value);
    if (field === 'attr') return gearAttributeNames(row).includes(value);
    return String(row[field]) === value;
  }));
  const sort = $('gear-sort').value;
  shown.sort((a,b) => (b[sort] ?? -1) - (a[sort] ?? -1) || a.name.localeCompare(b.name, 'zh-CN'));
  const pages = Math.max(1, Math.ceil(shown.length / gearPageSize));
  gearState.page = Math.min(gearState.page, pages - 1);
  const host = clear($('gear-results')), nav = clear($('gear-pages'));
  $('gear-status').textContent = (gearState.data.hints[gearKind] || '共 ' + shown.length + ' 件');
  if (!shown.length && !gearState.data.hints[gearKind]) host.append(el('p','dim','没有符合条件的物品'));
  for (const row of shown.slice(gearState.page * gearPageSize, (gearState.page + 1) * gearPageSize)) {
    const entry = el('div','gear-list-row'), title = el('div','gear-item-label'), labels = el('div');
    labels.append(el('strong','',row.name), el('span','gear-item-note dim',gearMeta(row)));
    title.append(gearPicture(row, 26), labels);
    const button = smallButton('查看');
    button.setAttribute('aria-label', '查看' + row.name);
    button.onclick = () => openGearDetail(row);
    entry.append(title, button); host.append(entry);
  }
  if (pages > 1) {
    const prev = smallButton('上一页'), next = smallButton('下一页');
    prev.disabled = gearState.page === 0; next.disabled = gearState.page === pages - 1;
    prev.onclick = () => { gearState.page--; paintGearRows(); };
    next.onclick = () => { gearState.page++; paintGearRows(); };
    nav.append(prev, el('span','dim',(gearState.page + 1) + '/' + pages + ' 页'), next);
  }
}

function gearRunStatus(job) {
  return job?.reason ? job.reason + (job.limit ? ' · ' + job.rolls + '/' + job.limit + ' 次' : '') : '';
}

function paintGearRun() {
  const job = gearState?.run;
  for (const [prefix, kind] of [['gear','equipment'],['pet-reroll','pet']]) {
    const matching = (job?.kind ?? 'equipment') === kind ? job : null;
    $(prefix+'-run-panel').hidden = !matching?.reason;
    $(prefix+'-stop').hidden = !matching?.running;
    $(prefix+'-stop').disabled = !!matching?.stopping;
    $(prefix+'-run-status').textContent = gearRunStatus(matching);
  }
}

function paintGearDetailState() {
  if (gearDetailVisible()) gearState.item?.detail?.updateControls();
}

function queueGearStatus() {
  if (gearTimer !== null || !gearViewVisible()) return;
  const view = gearState;
  gearTimer = setTimeout(async () => {
    gearTimer = null;
    if (!gearViewVisible() || view !== gearState) return;
    try {
      const previous = view.run;
      const job = await call('/api/gear-warehouse/auto', undefined, { quiet:true });
      if (view !== gearState || previous !== view.run) return;
      view.run = job; paintGearRun();
      if (job.running) {
        paintGearDetailState();
        queueGearStatus();
      } else if (previous?.running) {
        await refreshGearResult(previous.kind);
        if (view === gearState && gearDetailVisible()) showFeedback('gear-warehouse', gearRunStatus(job));
      }
    } catch { if (view === gearState && view.run?.running) queueGearStatus(); }
  }, 1000);
}

function gearAttributes(host, title, attrs, empty = '—') {
  host.append(el('strong','',title));
  if (!attrs.length) { host.append(el('p','dim',empty)); return; }
  const summary = el('dl','gear-attribute-list');
  for (const attr of attrs) {
    const row = el('div'); row.append(el('dt','',attr.name), el('dd','',attr.text), el('dd','',attr.grade ?? ''));
    summary.append(row);
  }
  host.append(summary);
}

async function gearCommand(route, body, owner) {
  if (gearState !== owner || owner.scope !== activityAccountScope() || owner.writing) return;
  const store = gearDetailStore(owner,body.kind);
  if (route !== 'stop' && (!store || owner.item?.uid!==body.uid || store.loading || store.error || owner.run?.running)) return;
  owner.writing = true;
  paintGearDetailState();
  try {
    const result = await call('/api/gear-warehouse/' + route, { method:'POST', body:JSON.stringify({ confirm:true, ...body }) });
    if (gearState !== owner) return;
    if (route === 'auto' || route === 'stop') {
      owner.run = result;
      paintGearRun();
      if (result.running) { queueGearStatus(); return; }
    } else if (result.reason) showFeedback('gear-warehouse', result.reason);
    await refreshGearResult(body.kind);
  } finally {
    owner.writing = false;
    if (owner === gearState) paintGearDetailState();
  }
}

function stopGearRun() {
  if (gearState?.run?.running) void gearCommand('stop', { uid:gearState.run.uid, kind:gearState.run.kind }, gearState).catch(reportError);
}

function gearNumber(label, initial, min = 0) {
  const input = el('input'); input.type = 'number'; input.min = min; input.step = 1; input.value = initial;
  input.setAttribute('aria-label', label);
  const wrapper = el('label'); wrapper.append(el('span','',label), input);
  return { input, wrapper };
}

function gearDetailFrame(name, item) {
  const host = clear($('gear-detail-content')), header = el('div','bar');
  const title = el('h3','',name); title.id = 'gear-detail-title';
  const label = el('div','gear-item-label');
  if (item) label.append(gearPicture(item, 30));
  label.append(title);
  const close = smallButton('关闭'); close.onclick = () => gearDialog.close();
  header.append(label, close); host.append(header);
  return host;
}

function gearPayload(item) {
  return { uid:item.uid, token:item.token, ...(item.kind==='pet' ? { kind:'pet',buildingId:item.buildingId } : {}) };
}

function gearResultActions(item, owner) {
  const group = el('div','gear-result-actions');
  group.setAttribute('role','group');
  group.setAttribute('aria-label','处理洗炼结果');
  const note = el('p','dim gear-result-note');
  note.setAttribute('role','status');
  const save = smallButton('保存'), discard = smallButton('放弃');
  let disabled = false;

  function setDisabled(value) {
    disabled = value;
    for (const button of group.children) button.disabled = value;
  }

  function showChoices() {
    note.hidden = true;
    clear(group).append(save, discard);
    setDisabled(disabled);
  }

  function choose(apply, previous) {
    note.textContent = apply ? '保存后，待选词条会替换当前词条。' : '放弃后保留当前词条，已用材料不退回。';
    note.hidden = false;
    const confirm = smallButton(apply ? '确认保存' : '确认放弃', !apply);
    const cancel = smallButton('取消');
    cancel.onclick = () => { showChoices(); previous.focus(); };
    confirm.onclick = async () => {
      if (gearState !== owner || owner.item?.uid !== item.uid || !gearDetailVisible() || owner.writing || !confirm.isConnected) return;
      confirm.disabled = cancel.disabled = true;
      try { await gearCommand('decision', { ...gearPayload(item), save:apply }, owner); }
      catch (error) { reportError(error); await refreshGearResult(item.kind); }
      finally { if (confirm.isConnected) { showChoices(); previous.focus(); } }
    };
    clear(group).append(confirm, cancel);
    cancel.focus();
  }

  save.onclick = () => choose(true, save);
  discard.onclick = () => choose(false, discard);
  showChoices();
  return { group, note, setDisabled };
}

function openGearDetail(item, source = 'inventory') {
  syncGearWarehouse();
  if (gearDialog.open || !current || !snapshot.connected || snapshot.paused) return;
  gearState.item = { uid:item.uid, kind:item.kind, buildingId:item.buildingId, name:item.name, source,
    read:{data:null,loading:false,error:'',pending:null} };
  if (item.kind === 'pet') paintGearDetail();
  else gearDetailFrame(item.name,item).append(el('p','dim','正在读取属性和待选词条…'));
  gearDialog.showModal();
  if (item.kind === 'pet') void loadGearWarehouse('pet');
  else void loadSelectedGear();
}

function paintGearDetail() {
  const owner = gearState, selection = owner.item;
  if (!selection) return;
  const pet = selection.kind === 'pet', store = gearDetailStore(owner,selection.kind);
  const item = store.data?.rows.find(row => row.uid === selection?.uid && row.kind === selection?.kind
    && (!pet || row.buildingId === selection.buildingId));
  if (item?.kind === 'equipment' || item?.kind === 'pet') {
    const layout = JSON.stringify([item.name, item.icon, item.qualityCode, item.star, item.attrs.length,
      item.slotOptions, item.quotes.length > 0, item.quotes.some(quote => quote.locks), item.scheme]);
    const scrollTop = gearDialog.scrollTop;
    if (selection.detail?.layout !== layout) selection.detail = { layout, ...mountGearEquipment(owner, item) };
    selection.detail.update(item);
    gearDialog.scrollTop = scrollTop;
    return;
  }
  if (selection) selection.detail = null;
  const host = gearDetailFrame(item?.name ?? (store.error ? selection?.name : pet ? '在岗海兽已变化' : '物品已变化'), item);
  if (store.error) {
    const retry = smallButton('重试');
    retry.onclick = () => pet ? void loadGearWarehouse('pet',false,manualRefreshCall) : void loadSelectedGear(false,manualRefreshCall);
    host.append(el('p','dim',store.error), retry);
  }
  if (!item) return;
  host.append(el('p','dim',gearMeta(item) + ' · 首次发现 ' + when(item.firstSeen)));
  gearAttributes(host, '基础属性', item.baseAttrs);
  gearAttributes(host, '当前随机词条', item.attrs);
  if (item.pending.length) gearAttributes(host, '待选词条', item.pending);
}

function mountGearEquipment(owner, initial) {
  let item = initial, pendingToken = null, pendingActions;
  const pet = initial.kind === 'pet', store=gearDetailStore(owner,initial.kind);
  const host = gearDetailFrame(item.name, item);
  const meta = el('p','dim'), base = el('div');
  const affixes = el('div','gear-affix-pair');
  const currentAffixes = el('section','gear-affix-block'), rollResult = el('section','gear-affix-block');
  affixes.append(currentAffixes, rollResult); host.append(meta, base, affixes);

  const singleRoll = el('div','bar gear-single-roll');
  const quoteText = el('p','dim'), rollActions = el('div','gear-single-roll-actions');
  singleRoll.append(quoteText, rollActions);
  function invoke(route, label, note, fields) {
    const payload = { ...gearPayload(item), ...fields };
    openConfirm(label, [el('p','',note)], () => gearCommand(route, payload, owner));
  }

  const locks = [], lockBar = el('div','bar gear-roll-options');
  const roll = smallButton('洗炼一次'), auto = smallButton('开始自动洗炼');
  const panel = el('fieldset','gear-auto-settings'), autoHint=el('p','dim');
  panel.setAttribute('aria-label','自动洗炼设置');
  const activity = el('div','bar gear-detail-activity'), status = el('span','dim');
  status.setAttribute('role','status');
  const stop = smallButton('停止洗炼'), refresh = smallButton('刷新结果');
  stop.onclick = stopGearRun;
  refresh.onclick = () => pet ? void loadGearWarehouse('pet',false,manualRefreshCall) : void loadSelectedGear(false,manualRefreshCall);
  activity.append(status, stop, refresh);
  const targetOptions = new Map(item.slotOptions.flat().map(option => [option.id, option.name]));
  const choice = () => {
    const lockedSlots = locks.flatMap(({ input },index) => input.checked ? [index] : []);
    return { lockedSlots, quote:item.quotes.find(row => row.locks === lockedSlots.length) };
  };
  function updateControls() {
    const { run, writing } = owner, { loading,error,data } = store;
    const busy = loading || writing;
    const blocked = busy || !!error || !!run?.running || !!item.blocked;
    const editDisabled = blocked || item.pending.length > 0;
    const { quote, lockedSlots } = choice();
    const affordable = quote?.materials.every(cost => data.materials.find(row => row.id === cost.id)?.num >= cost.num);
    const autoReason = pet ? data.autoReason || (lockedSlots.length ? '取消锁定词条后可开始自动洗炼' : '') : '';
    roll.disabled = editDisabled || !affordable;
    auto.disabled = !affordable || !!autoReason;
    autoHint.textContent = autoReason;
    autoHint.hidden = !autoReason;
    panel.disabled = editDisabled;
    for (const { input } of locks) input.disabled = editDisabled;
    pendingActions?.setDisabled(blocked);
    quoteText.textContent = quote ? quote.materials.map(cost => cost.name + ' ' + fmt(cost.num) + '（持有 ' + fmt(data.materials.find(row => row.id === cost.id)?.num ?? 0) + '）').join(' · ')
      : item.quotes.length ? '所选词条的锁定组合不可用' : pet ? '当前海兽暂无可用的洗炼费用' : '这件装备暂无可用的洗炼费用';
    const message = loading ? '正在核对词条和材料…' : writing ? '正在处理洗炼…'
      : error || item.blocked || (run?.running ? gearRunStatus(run) : '');
    if (status.textContent !== message) status.textContent = message;
    stop.hidden = !run?.running;
    stop.disabled = writing || !!run?.stopping;
    refresh.hidden = !error && !item.blocked;
    refresh.disabled = busy;
    activity.hidden = !message && stop.hidden && refresh.hidden;
  }
  if (item.quotes.some(row => row.locks)) item.attrs.forEach(() => {
    const input = el('input'); input.type = 'checkbox'; input.onchange = updateControls;
    const name = el('span'), label = el('label');
    label.append(input, name); lockBar.append(label);
    locks.push({ input, name });
  });
  roll.onclick = () => {
    const { lockedSlots, quote } = choice();
    if (quote) invoke('roll','洗炼一次',quoteText.textContent + '。可在「洗炼结果」中查看新词条。',{ lockedSlots, quote:quote.key });
  };
  if (lockBar.children.length) host.append(lockBar);
  if (item.quotes.length) rollActions.append(roll);
  host.append(singleRoll);
  if (targetOptions.size && item.quotes.length) {
    const requirements = el('div'), add = smallButton('加一条需求');
    function addTarget() {
      if (requirements.children.length >= item.attrs.length) return;
      const kind = gearSelect('需求词条', [['*','全部'], ...targetOptions], targetOptions.keys().next().value);
      const grade = gearSelect('最低评级', [['1','C 及以上'],['2','B 及以上'],['3','A 及以上'],['4','S']], '3');
      kind.dataset.gearTarget = ''; grade.dataset.gearGrade = '';
      const line = el('div','gear-requirement'), remove = smallButton('移除');
      remove.onclick = () => { if (requirements.children.length > 1) line.remove(); add.disabled = requirements.children.length >= item.attrs.length; };
      line.append(kind, grade, remove); requirements.append(line); add.disabled = requirements.children.length >= item.attrs.length;
    }
    add.onclick = addTarget;
    addTarget();
    const limit = gearNumber('次数上限',20,1), reserve = gearNumber(pet?'保留洗刷皂':'保留洗炼石',0);
    const lockReserve = locks.length && !pet ? gearNumber('保留锁定石',0) : null;
    const options = el('div','bar gear-roll-options'); options.append(limit.wrapper, reserve.wrapper);
    if (lockReserve) options.append(lockReserve.wrapper);
    auto.onclick = () => {
      const { lockedSlots, quote } = choice();
      const fields = [...requirements.children].map(line => [line.querySelector('[data-gear-target]'), line.querySelector('[data-gear-grade]')]);
      const targets = fields.map(([kind, grade]) => ({ id:kind.value, rating:Number(grade.value) }));
      const count = limit.input.valueAsNumber;
      const keepStones = reserve.input.valueAsNumber, keepLocks = lockReserve?.input.valueAsNumber ?? 0;
      if (!quote || !Number.isInteger(count) || count < 1 || count > 500 || [keepStones,keepLocks].some(value => !Number.isSafeInteger(value) || value < 0)) {
        showFeedback('gear-warehouse','次数须为 1–500，保留量须为非负整数'); return;
      }
      const needs = fields.map(controls => controls.map(control => control.selectedOptions[0].textContent).join(' · ')).join('、');
      invoke('auto','开始自动洗炼','需求 ' + needs + '。最多 ' + count + ' 次。每次费用 ' + quote.materials.map(cost => cost.name + ' ×' + cost.num).join('、') + '。命中后停下，待选词条由你决定是否保存。',
        { targets, limit:count, lockedSlots, quote:quote.key, keepStones, keepLocks });
    };
    const heading = el('div','bar gear-auto-heading');
    heading.append(el('strong','','自动洗炼'), el('span','dim','「全部」匹配任意词条，每条需求占一个词条位。'));
    const autoActions = el('div','bar gear-auto-actions');
    autoActions.append(add, auto);
    panel.append(heading, requirements, options, autoHint, autoActions); host.append(panel);
  }
  host.append(activity);

  function update(next) {
    item = next;
    meta.textContent = gearMeta(item) + (pet ? '' : ' · 首次发现 ' + when(item.firstSeen));
    gearAttributes(clear(base), '基础属性', item.baseAttrs);
    gearAttributes(clear(currentAffixes), '当前词条', item.attrs);
    gearAttributes(clear(rollResult), '洗炼结果', item.pending, '暂无结果');
    locks.forEach(({ name }, index) => { name.textContent = '锁定 ' + (index + 1) + ' · ' + item.attrs[index].name; });
    const token = item.pending.length ? item.token : null;
    if (token !== pendingToken) {
      pendingActions?.group.remove();
      pendingActions?.note.remove();
      pendingActions = token === null ? null : gearResultActions(item, owner);
      if (pendingActions) {
        rollActions.prepend(pendingActions.group);
        singleRoll.append(pendingActions.note);
      }
      pendingToken = token;
    }
    updateControls();
  }
  return { update, updateControls };
}

$('gear-refresh').onclick = () => {
  void loadGearWarehouse('equipment',false,manualRefreshCall);
  if (activeWorldView() === 'forge') void refreshManualWorld(true);
};
$('gear-search').oninput = $('gear-sort').onchange = () => { if (gearState) { gearState.page = 0; paintGearRows(); } };
$('gear-stop').onclick = stopGearRun;
$('pet-reroll-refresh').onclick = () => void loadGearWarehouse('pet',false,manualRefreshCall);
$('pet-reroll-stop').onclick = stopGearRun;
document.addEventListener('visibilitychange', syncGearWarehouse);
