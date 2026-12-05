const chipMineOverviewClock = new Intl.DateTimeFormat('zh-CN', { timeZone:'Asia/Shanghai', hourCycle:'h23', hour:'2-digit', minute:'2-digit', second:'2-digit' });
const chipMineResetClock = new Intl.DateTimeFormat('zh-CN', { timeZone:'Asia/Shanghai', hourCycle:'h23', month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' });
const chipMineSeconds = $('chip-overview-seconds');
let chipMineAuto = true, chipMineEvery = 30, chipMineOverview = null;
try {
  const saved = JSON.parse(localStorage.getItem('cw-chip-mine-refresh') || '{}');
  chipMineAuto = saved.auto !== false;
  if (Number.isSafeInteger(saved.seconds) && saved.seconds >= 5 && saved.seconds <= 300) chipMineEvery = saved.seconds;
} catch { /* 存储不可用时继续使用本页刷新设置。 */ }

function paintChipMineRefreshSettings() {
  const control = $('chip-overview-auto');
  control.setAttribute('aria-pressed', String(chipMineAuto));
  control.textContent = '自动刷新：' + (chipMineAuto ? '开' : '关');
  chipMineSeconds.value = String(chipMineEvery);
}
function saveChipMineRefreshSettings() {
  try { localStorage.setItem('cw-chip-mine-refresh', JSON.stringify({ auto:chipMineAuto, seconds:chipMineEvery })); } catch { /* 本页仍可操作。 */ }
}
function syncChipMineOverview() {
  const ready = !!current && snapshot.connected && !snapshot.paused && !disconnected.has(current);
  const role = accountRole ?? accounts.find(account => account.id === current)?.lastSeen;
  const key = JSON.stringify([current, !!ready, snapshot.paused, role?.worldId, role?.playerId, role?.nickname]);
  if (key !== chipMineOverview?.key) {
    chipMineOverview = { key, ready, requesting:false, received:0, lastAttempt:0, data:null, detail:null };
    clear($('chip-overview-body'));
    $('chip-overview-status').textContent = ready ? '尚未读取' : snapshot.paused ? '账号已暂停托管' : '请连接当前账号后读取硅矿';
  }
  $('chip-overview-refresh').disabled = !ready || chipMineOverview.requesting;
  return chipMineOverview;
}

function closeChipMineDetail(view, restore = false) {
  if (!view.detail) return;
  const { button, panel } = view.detail;
  button.setAttribute('aria-expanded', 'false'); panel.hidden = true;
  view.detail = null;
  if (restore) button.focus({ preventScroll:true });
}
function chipMinePower(value) {
  return BigInt(value).toLocaleString('zh-CN');
}
function paintChipMineTimers(view) {
  const localAge = Date.now() - view.received;
  const now = view.data.checkedAt + Math.floor(localAge / 1000);
  for (const item of $('chip-overview-body').querySelectorAll('[data-chip-timer]')) {
    const remaining = Number(item.dataset.chipTimer) - now;
    const label = item.dataset.label;
    if (localAge > Math.max(90, chipMineEvery * 3) * 1000 || remaining <= 0) {
      item.textContent = label + '待同步';
      continue;
    }
    const clock = [Math.floor(remaining / 3600), Math.floor(remaining / 60) % 60, remaining % 60];
    item.textContent = label + ' ' + clock.map((value, index) => String(value).padStart(index ? 2 : 1, '0')).join(':');
  }
}

function openChipMineAction(view, title, target) {
  if (view.actionPending || $('modal').open) return;
  const account = current, status = el('p','dim'), select = el('select'), refresh = smallButton('刷新舰队');
  status.setAttribute('role','status');
  select.setAttribute('aria-label', '选择硅矿舰队');
  const controls = el('div','chip-mine-quote-controls');
  controls.append(select,refresh);
  let preview;
  const active = () => current === account && syncChipMineOverview() === view && $('modal').open && select.isConnected;
  const sync = () => { if (active()) $('m-ok').disabled = !preview?.token || !select.value || view.actionPending; };
  const nodes = [status, controls];
  if (target.action === 'recall') nodes.push(el('p', 'dim', '硅矿自动化仍开启时，舰队返航后可能再次出发。'));
  openConfirm(title, nodes, async () => {
    if (account !== current || syncChipMineOverview() !== view || !preview?.token || !select.value) throw Error('账号或舰队已变化，请重新预览');
    view.actionPending = true;
    try {
      const result = await call('/api/world/chip-mine/action', { method:'POST', body:JSON.stringify({ confirm:true, token:preview.token, fleetId:select.value }) });
      if (account === current) {
        await refreshChipMineOverview(true);
        if (account === current) $('chip-overview-status').textContent = result.message;
      }
    } finally { view.actionPending = false; }
  }, target.action === 'recall' ? '确认撤回' : target.action === 'occupy' ? '确认抢占' : '确认派遣');
  select.onchange = sync;
  const read = async (queryApi = call) => {
    if (!active() || view.actionPending) return;
    const choice = select.value || (target.action === 'recall' ? target.fleetId : '');
    view.actionPending = true;
    select.disabled = refresh.disabled = true;
    status.textContent = '正在核对舰队…';
    sync();
    try {
      preview = await queryApi('/api/world/chip-mine/preview', { method:'POST', body:JSON.stringify(target) }, {quiet:true});
      if (!active()) return;
      select.replaceChildren(new Option('请选择舰队',''));
      for (const fleet of preview.fleets) {
        const label = [fleet.id, fleet.power ? '战力 ' + chipMinePower(fleet.power) : '',
          fleet.durability == null || fleet.total == null ? '' : '耐久 ' + fmt(fleet.durability) + '/' + fmt(fleet.total), fleet.reason].filter(Boolean).join(' · ');
        const option = new Option(label,fleet.id);
        option.disabled = !fleet.available;
        select.add(option);
      }
      if (preview.fleets.some(fleet => fleet.id === choice && fleet.available)) select.value = choice;
      status.textContent = preview.token ? '汽油 ' + fmt(preview.petrol) : preview.reason || '暂无可用舰队';
    } catch (error) {
      preview = null;
      if (active()) status.textContent = error.message;
    } finally {
      view.actionPending = false;
      if (active()) {
        select.disabled = !preview?.token;
        refresh.disabled = false;
        sync();
      }
    }
  };
  refresh.onclick = () => void read(manualRefreshCall);
  void read();
}

function renderChipMineOverview(view) {
  const { data } = view, body = $('chip-overview-body');
  const opened = view.detail?.button.dataset.chipSlot;
  const focus = document.activeElement;
  const focused = body.contains(focus) ? focus.dataset.chipSlot ?? (view.detail?.panel.contains(focus) ? opened : null) : null;
  closeChipMineDetail(view);
  clear(body);
  if (data.reward || data.fights || data.mines.length) {
    const summary = el('div','chip-mine-summary');
    summary.append(el('span','',data.reward
      ? '本周期奖励 ' + data.reward.used + '/' + data.reward.max + ' · 剩 ' + Math.max(0,data.reward.max - data.reward.used)
      : '奖励周期待同步'));
    if (data.reward) summary.append(el('span','', '重置 ' + chipMineResetClock.format(data.reward.resetAt * 1000)));
    summary.append(el('span','',data.fights ? '今日共享抢占 ' + data.fights.used + '/' + data.fights.max : '共享抢占次数待同步'));
    body.append(summary);
  }
  const mines = el('div','chip-mine-grids');
  const dispatches = new Map((data.dispatches ?? []).map(row => [row.grid + ':' + row.index,row]));
  for (const mine of data.mines) {
    const card = el('section','chip-mine-grid'), title = el('div','chip-mine-grid-heading');
    card.id = 'chip-mine-grid-' + mine.id;
    card.dataset.quality = mine.quality;
    title.append(el('strong','',mine.name),el('span','dim',mine.quality === 3 ? '个人矿位' : '公共矿位'));
    title.title = '矿区 ' + mine.id;
    card.append(title,el('p','dim chip-mine-grid-count',mine.capacity === null ? '矿位待同步' :
      mine.occupancyComplete ? '已占 ' + mine.occupied + '/' + mine.capacity + ' · 空位 ' + (mine.capacity - mine.occupied)
        : '已确认占位 ' + mine.occupied + '/' + mine.capacity + ' · 空位待核对'));
    if (mine.reason || mine.vacancyReason) card.append(el('p','dim chip-mine-note',mine.reason || mine.vacancyReason));
    if (mine.capacity !== null) {
      const slots = el('div','chip-mine-slots');
      slots.setAttribute('aria-label',mine.name + '矿位');
      const panel = el('div','chip-slot-detail'); panel.id = 'chip-slot-detail-' + mine.id; panel.hidden = true;
      const positions = new Map(mine.slots.map(position => [position.displayIndex, position]));
      for (let displayIndex = 0; displayIndex < mine.capacity; displayIndex++) {
        const index = mine.slotIndexes?.[displayIndex] ?? null;
        const position = positions.get(displayIndex), key = mine.id + ':' + index, dispatch = dispatches.get(key);
        const canDispatch = !mine.vacancyReason && index !== null && !position && !dispatch;
        const title = mine.numberingVerified ? String(displayIndex + 1) + '号' : index === null ? '待核对' : '协议位 ' + index;
        const label = dispatch?.status ?? (!position ? (canDispatch ? '空位' : index === null ? '' : '待核对')
          : { self:'己方', ally:'同盟', other:'已占' }[position.relation]);
        const slot = el(position || dispatch || canDispatch ? 'button' : 'span','chip-mine-slot');
        slot.append(el('span','',title));
        if (label) slot.append(el('span','chip-mine-slot-state',label));
        if (canDispatch) {
          slot.type = 'button'; slot.setAttribute('aria-label', mine.name + ' ' + title + '空位 · 派遣采集');
          slot.onclick = () => void openChipMineAction(view, '派遣 ' + mine.name + ' ' + title, { action:'dispatch', grid:mine.id, index, displayIndex });
        }
        if (position || dispatch) {
          slot.type = 'button'; slot.dataset.relation = position?.relation ?? 'pending'; slot.dataset.chipSlot = key;
          slot.setAttribute('aria-label', mine.name + ' ' + title + '矿位 · ' + (dispatch?.status ?? position.name));
          slot.setAttribute('aria-controls', panel.id); slot.setAttribute('aria-expanded','false');
          slot.onclick = () => {
            if (view.detail?.button === slot) { closeChipMineDetail(view); return; }
            closeChipMineDetail(view);
            const details = position ? [position.guild + (position.defaultGuildName ? '（主城默认名）' : ''),
              position.power === null ? '战力待同步' : '战力 ' + chipMinePower(position.power),
              position.times === null ? '采集次数待同步' : '本次采集 ' + position.times + ' 次'] : [];
            clear(panel).append(el('strong','',position?.name ?? title + '矿位'));
            if (dispatch) panel.append(el('p','dim',[dispatch.fleetId,dispatch.status].filter(Boolean).join(' · ')));
            if (details.length) panel.append(el('p','dim',details.join(' · ')));
            const close = smallButton('收起');
            close.onclick = () => closeChipMineDetail(view, true);
            const actions = el('div', 'bar');
            if (position?.fleetId && position.relation === 'self' && !dispatch) {
              const fleet = data.fleets.find(row => row.id === position.fleetId && row.mineId === mine.id && row.slot === displayIndex + 1);
              if (fleet?.timer) {
                const timer = el('span','dim chip-mine-countdown');
                timer.dataset.chipTimer = fleet.timer.at;
                timer.dataset.label = fleet.timer.label;
                panel.append(timer);
              }
              const recall = smallButton('撤回');
              recall.title = '回读本人舰队和矿位后撤回';
              recall.onclick = () => void openChipMineAction(view, '撤回 ' + position.fleetId, { action:'recall', grid:mine.id, fleetId:position.fleetId });
              actions.append(recall);
            }
            if (position?.relation === 'other' && mine.quality >= 4 && Number.isSafeInteger(index) && !dispatch) {
              const occupy = smallButton('抢占');
              occupy.onclick = () => void openChipMineAction(view,'抢占 ' + mine.name + ' ' + title,
                { action:'occupy', grid:mine.id, index, displayIndex });
              actions.append(occupy);
            }
            const refresh = smallButton('刷新矿位'); refresh.onclick = () => void refreshChipMineOverview(true, manualRefreshCall);
            actions.append(refresh,close);
            panel.append(actions); panel.hidden = false; slot.setAttribute('aria-expanded','true');
            view.detail = { button:slot, panel };
            paintChipMineTimers(view);
          };
        }
        slots.append(slot);
      }
      card.append(slots,panel);
    }
    mines.append(card);
  }
  if (mines.childElementCount) body.append(mines);
  if (data.notes.length) body.append(el('p','dim chip-mine-note',data.notes.join(' · ')));
  paintChipMineTimers(view);
  const slots = [...body.querySelectorAll('[data-chip-slot]')];
  if (opened) slots.find(button => button.dataset.chipSlot === opened)?.click();
  if (focused) slots.find(button => button.dataset.chipSlot === focused)?.focus({ preventScroll:true });
}

async function refreshChipMineOverview(force = false, queryApi = call) {
  const view = syncChipMineOverview();
  if (!view.ready || document.hidden || $('tab-overview').classList.contains('hidden') || view.requesting) return;
  if (!force && (!chipMineAuto || view.detail || view.actionPending || Date.now() - view.lastAttempt < chipMineEvery * 1000)) return;
  view.requesting = true;
  $('chip-overview-refresh').disabled = true;
  if (!view.data) $('chip-overview-status').textContent = '正在读取…';
  try {
    const data = await queryApi('/api/world/chip-mine');
    if (syncChipMineOverview() !== view) return;
    view.received = Date.now(); view.data = data;
    $('chip-overview-status').textContent = data.reason || '更新 ' + chipMineOverviewClock.format(data.checkedAt * 1000);
    renderChipMineOverview(view);
  } catch (error) {
    if (syncChipMineOverview() === view)
      $('chip-overview-status').textContent = view.data ? '读取失败，显示上次同步结果' : error.message;
  } finally {
    view.requesting = false;
    view.lastAttempt = Date.now();
    syncChipMineOverview();
  }
}

paintChipMineRefreshSettings();
$('chip-overview-refresh').onclick = () => void refreshChipMineOverview(true, manualRefreshCall);
$('chip-overview-auto').onclick = () => {
  chipMineAuto = !chipMineAuto;
  paintChipMineRefreshSettings(); saveChipMineRefreshSettings();
  if (chipMineAuto) { syncChipMineOverview().lastAttempt = 0; void refreshChipMineOverview(); }
};
chipMineSeconds.onchange = () => {
  if (chipMineSeconds.checkValidity() && Number.isSafeInteger(chipMineSeconds.valueAsNumber)) chipMineEvery = chipMineSeconds.valueAsNumber;
  paintChipMineRefreshSettings(); saveChipMineRefreshSettings();
};
$('chip-overview-body').addEventListener('keydown', event => {
  if (event.key === 'Escape' && chipMineOverview?.detail) { event.preventDefault(); closeChipMineDetail(chipMineOverview, true); }
});
setInterval(() => {
  if (document.hidden || $('tab-overview').classList.contains('hidden')) return;
  if (chipMineOverview?.data) paintChipMineTimers(chipMineOverview);
  void refreshChipMineOverview();
}, 1000);
