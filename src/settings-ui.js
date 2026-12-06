// 游戏配置编辑器：所有输入先进入当前账号草稿，保存与预览分别请求不同接口。
const configEditor = { owner: null, data: null, draft: null, baseline: null, category: 'base', busy: false, loading: false, serial: 0, fields: new Map(), widgets: new Map(), groups: new Map(), selectedGroups: {}, errors: {}, playerData: null, playerRequest: null, playerError: '', playerWidgets: [] };
// 草稿只存在当前登录页面；切换系统用户会重载整个页面。
const parkedConfigDrafts = new Map();
const configDraftConflicts = new Map();
let configFleetRead = null;
const overviewConfigCategories = { base: '基地', world: '世界', heroes: '英雄', daily: '日常与活动' };
const configCategories = Object.fromEntries(Object.entries(configMenu).map(([id,category]) => [id,category.title]));
const activityConfigGroupIds = new Set(configMenu.activity.families.flatMap(family => family.groups));
function configNavigationCategory(category, id) {
  return category === 'daily' && activityConfigGroupIds.has(id) ? 'activity' : category;
}
const configScheduleDestinations = {
  '联盟': ['cityWar', '联盟城战'], '海面': ['building', '建筑'], '领奖': ['rewards', '每日任务与福利'],
  '周期活动': ['daily-weekly', '周轮换奖励'], '限时活动': ['daily-events', '开服活动'],
  '藏品': ['antique-recruit', '藏品招募'], '招募': ['hero-recruit', '英雄招募'],
  '日常': ['rewards', '每日任务与福利'], '挑战': ['daily-challenges', '试炼扫荡'],
};
const ticketRecruitOptions = [[1,'单抽'], [10,'十连'], [50,'五十连']];
const merchantCanSpend = draft => draft.merchant.enabled && draft.merchant.mode !== 'stable';
const merchantPointerMode = draft => merchantCanSpend(draft) && draft.merchant.mode !== 'free' && draft.merchant.allowSpeed;
const merchantUsesPreset = draft => merchantPresetChoices.some(preset => preset.rules.mode === draft.merchant.mode);
const ticketRecruitHelp = '固定批次每轮执行一组，余券或每日额度不足整组时等待。按奖励档时，此设置为每轮最大批量，按剩余缺口选批次。';
function recruitTargetOptions(group,catalog) {
  const rows=(configEditor.data?.catalog?.[catalog]??[]).map(row=>[Number(row.value),row.label]);
  const current=configGet(group+'.targetTimes');
  if(current>0&&!rows.some(([value])=>value===current))rows.unshift([current,'已设 '+current+' 次 · 档位待确认']);
  return [[0,'固定批次'],...rows];
}
function configScheduleTaskGroup(task) {
  if (task.key === 'antiqueAdRecruit') return '藏品';
  return ['freeRecruit', 'ticketRecruit'].includes(task.key) ? '招募' : task.group;
}
const configLegacyGroups = new Map(Object.entries({
  'new-rewards': 'rewards', 'welfare-extras': 'rewards', 'privileged-ads': 'rewards',
  'pirate-routine': 'pirate-hunt',
  'guild-mutual-once': 'guild-mutual',
  'schedule-58': 'daily-weekly', 'schedule-59': 'daily-events', 'schedule-60': 'rewards',
  'daily-collections': 'hero-recruit', 'antique-tickets': 'antique-recruit',
  'schedule-61': 'hero-recruit', 'schedule-62': 'hero-recruit',
  'schedule-63': 'daily-actions', 'schedule-64': 'daily-challenges',
}));
const defaultFoldedFields = ['guildMutual.giftEnabled', 'guildMutual.askEnabled', 'expedition.autoStart', 'cityWar.fleetSpeedLimits',
  'antique.activate', 'antique.star', 'antique.master', 'antique.suit'];
const configFoldedFields = new Set(defaultFoldedFields);
let menuActivitySnapshot = null;
let menuActivityRequest = null;
let menuActivityMessage = '';
let menuActivityBoundaryTimer;
let savedActivityWindows = null;
const activityHubDefinitions = new Map(activityAutomationDefinitions.filter(row => row.directory !== false).map(row => [row.id, row]));
const openRankSettings = ['open:3', 'open:4'];
activityHubDefinitions.set('open-rank', {id:'open-rank', parent:'daily-events', category:'activity-limited', label:'开服冲榜'});
const activitySettingsGroupIds = new Set([...activityHubDefinitions.values()].map(row => row.parent ?? row.id));

function activityAccountScope() {
  const role = accounts.find(account => account.id === current)?.lastSeen;
  return JSON.stringify([current, role?.worldId, role?.nickname]);
}

function menuActivityEntry(id, data) {
  const parent = activityAutomationDefinitions.find(row => row.id === id)?.parent;
  return data?.directory?.[id] ?? data?.directory?.[parent]?.children?.find(row => row.id === id);
}

function menuActivityPhase(id, data) {
  const entry = menuActivityEntry(id, data);
  const confirmed = entry?.status;
  if (id === 'military-week' && confirmed === '进行中' && entry.endTime > 0 && entry.endTime <= activityClockSeconds(data)) return '已结束';
  if (['进行中', '即将开始', '分组中', '公示中', '已结束', '未开放', '暂无期次', '待同步'].includes(confirmed)) return confirmed;
  let states;
  if (id === 'hero-raid-auto') {
    states = (data?.heroRaids ?? []).filter(row => row.raidId != null).map(row => {
      if (row.open === true) return '进行中';
      if (row.reason === '活动尚未开始') return '即将开始';
      if (row.reason === '活动已结束') return '未开放';
      return '待同步';
    });
  } else {
    const names = consoleMenu.activityNames[id];
    states = (data?.items ?? []).filter(row => names?.includes(row.name)).map(row => row.status);
  }
  if (states.includes('进行中')) return '进行中';
  if (states.some(state => ['未开始', '即将开始'].includes(state))) return '即将开始';
  if (states.length && states.every(state => ['已结束', '未开放'].includes(state))) return '未开放';
  return '待同步';
}

const activityDateFormat = new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai', month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});

function activityClockSeconds(data) {
  return Number.isFinite(data?.checkedAt) && Number.isFinite(data.receivedAt)
    ? data.checkedAt + (Date.now() - data.receivedAt) / 1000 : Date.now() / 1000;
}

function activityDirectoryPeriod(entry, now) {
  const periods = (entry?.periods ?? []).filter(row => row.startTime > 0 && row.endTime > row.startTime)
    .sort((a,b) => a.startTime - b.startTime);
  return periods.find(row => row.startTime <= now && now < row.endTime)
    ?? periods.filter(row => row.endTime <= now && now < row.rewardEndTime).at(-1)
    ?? periods.find(row => row.startTime > now) ?? periods.at(-1);
}

function activityCurrentPhase(status, period, now) {
  if (!period || !['进行中','即将开始','未开放','公示中'].includes(status)) return status;
  if (period.endTime <= now) return period.rewardEndTime > now ? '公示中' : '已结束';
  if (status === '未开放') return status;
  return now < period.startTime ? '即将开始' : '进行中';
}

function activityTabStatus(phase, period, entry, now) {
  const deadline = phase === '进行中' ? period?.endTime ?? entry?.endTime
    : phase === '即将开始' ? period?.startTime : phase === '公示中' ? period?.rewardEndTime : null;
  if (deadline > now) {
    const minutes = Math.ceil((deadline - now) / 60), hours = Math.floor(minutes / 60), days = Math.floor(hours / 24);
    const remaining = days ? days + ' 天 ' + hours % 24 + ' 小时' : (hours ? hours + ' 小时 ' : '') + minutes % 60 + ' 分钟';
    return phase + ' · ' + remaining;
  }
  return phase;
}

function menuAction(label, hash, ariaLabel) {
  const button = el('button', 'config-small-button', label);
  button.type = 'button'; button.dataset.menuRoute = hash;
  if (ariaLabel) button.setAttribute('aria-label', ariaLabel);
  return button;
}

let activityHistoryRequest;
async function refreshActivityHistory(force = false) {
  const panel = $('activity-history'), account = current;
  const scope = activityAccountScope(), list = $('activity-history-list');
  if (!account) { if (panel.open) list.textContent = '请先选择账号'; return; }
  if (activityHistoryRequest?.scope === scope) { if (panel.open) list.textContent = '正在读取…'; return; }
  if (force || savedActivityWindows?.scope !== scope) {
    const request = activityHistoryRequest = {scope};
    if (panel.open) list.textContent = '正在读取…';
    try {
      const {rows, checkedAt} = await call('/api/activity-history?includeCurrent=1');
      if (activityHistoryRequest !== request || activityAccountScope() !== scope) return;
      savedActivityWindows = {scope, rows:Array.isArray(rows)?rows:[], checkedAt, receivedAt:Date.now()};
    } catch {
      if (activityHistoryRequest !== request || activityAccountScope() !== scope) return;
      savedActivityWindows = {scope, rows:savedActivityWindows?.scope === scope ? savedActivityWindows.rows : [], error:true};
    } finally {
      if (activityHistoryRequest === request) activityHistoryRequest = null;
    }
    if (activityHubVisible()) paintActivityHub();
  }
  if (!panel.open) return;
  const now = activityClockSeconds(savedActivityWindows);
  const history = savedActivityWindows.rows.filter(row => activityHubDefinitions.has(row.id) && row.endTime <= now);
  if (!history.length) { list.textContent = savedActivityWindows.error ? '期次记录读取失败，请刷新活动。' : '暂无已留存的结束期次'; return; }
  clear(list).append(table(['活动', '玩法开始', '玩法结束', '奖励展示截止'], history.map(row =>
    [activityHubDefinitions.get(row.id).label, when(row.startTime * 1000), when(row.endTime * 1000), row.rewardEndTime ? when(row.rewardEndTime * 1000) : '—'])));
}
$('activity-history').ontoggle = () => void refreshActivityHistory();

const activityHubDetails = {
  'week-merchant': {refresh:'刷新材料需求', load:queryApi => refreshWeekOrder(queryApi)},
  'merchant-week': {refresh:'刷新船况与只读计划', load:queryApi => refreshMerchantActivity(queryApi)},
  'guild-ship': {refresh:'刷新商船', load:queryApi => refreshGuildShipView(true,queryApi)},
  'week:6': {refresh:'刷新硅晶和本轮计划', load:queryApi => refreshWeekChipActivity(queryApi)},
  'hero-raid-auto': {refresh:'刷新限时副本进度', load:queryApi => refreshProgression('hero-raid', {interactive:true,queryApi})},
};
const activityHubSelections = new Map();
let merchantActivityRequest = null;

function activityHubVisible() { return !$('tab-activity-hub').classList.contains('hidden'); }

function resetActivityHubSelection() {
  activityHubSelections.delete(current);
  const directory = $('activity-hub-list');
  directory.scrollTop = 0;
  for (const row of directory.querySelectorAll('.activity-hub-nav-row')) row.scrollLeft = 0;
}

function activityHubContent(id) {
  const panel = $('activity-hub-detail');
  return activityHubVisible() && !panel.hidden && panel.dataset.activity === id && panel.dataset.owner === current
    ? $('activity-hub-data') : null;
}

function refreshSelectedActivity(queryApi = call) {
  const id = $('activity-hub-detail').dataset.activity;
  if (activityHubContent(id)) void activityHubDetails[id]?.load(queryApi);
}

const mineForecastClock = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const mineForecastTime = seconds => mineForecastClock.format(seconds * 1000);
const mineForecastPoints = points => fmt(Math.round(points * 10) / 10);

function paintMineForecast(root, forecast) {
  if (!forecast) return;
  if (forecast.reason) { root.append(el('p','dim',forecast.reason)); return; }
  const count = forecast.remaining ? '按已知时间预计再产奖 '+fmt(forecast.times)+' 次 · 需 '+fmt(forecast.remaining)+' 次挖满' : '本周期已挖满';
  const points = forecast.points === null ? '折分待核对' : '预计可折 '+mineForecastPoints(forecast.points)+' 分';
  const finish = forecast.finishAt ? '预计挖满 '+mineForecastTime(forecast.finishAt) : '';
  const petrol = '拟派 '+fmt(forecast.plannedDispatches)+' 队 · 汽油 '+fmt(forecast.petrol);
  root.append(el('p','dim',[count,points,finish,petrol].filter(Boolean).join(' · ')));
  if (!forecast.rows.length) return;
  const details=el('details','config-preview-more'), rows=el('ul','config-preview-list');
  for (const row of forecast.rows) {
    const mine = row.mineName ?? (row.grid ? '矿区 '+row.grid : '');
    rows.append(el('li','',[row.fleetId,mine,row.status,
      row.firstAt && '预计首奖 '+mineForecastTime(row.firstAt),
      row.times > 0 && '预计 '+fmt(row.times)+' 次',
      row.pointsPerReward !== null && '约 '+mineForecastPoints(row.pointsPerReward)+' 分/次',
      row.latestArrivalAt && '最晚需 '+mineForecastTime(row.latestArrivalAt)+' 抵达',
      row.reason].filter(Boolean).join(' · ')));
  }
  details.append(el('summary','','逐队产奖预计'),rows);
  root.append(details);
}

function paintWeekChipActivity(panel, data, visible) {
  clear(panel).append(el('p','','第 '+data.progress.round+' / '+data.roundLimit+' 轮 · 已加工 '+fmt(data.progress.score)+' / '+fmt(data.progress.target)+' 分'));
  const tier=data.nextTier;
  const next = tier && (tier.gap === 0 ? fmt(tier.amount)+' 分档已达标'
    : fmt(tier.amount)+' 分档'+(tier.gapAfterInventory ? '计入库存还差 '+fmt(tier.gapAfterInventory)+' 分' : '库存折分已够'));
  panel.append(el('p','dim',['库存可折 '+fmt(data.inventoryPoints)+' 分',next].filter(Boolean).join(' · ')));
  if (data.inventory.length) panel.append(el('p','dim','库存 '+data.inventory.map(([id,count])=>id+' ×'+fmt(count)).join('、')));

  const details=el('details','config-preview-more');
  details.append(el('summary','','采矿收益预测'),el('p','dim','按已保存的硅矿设置估算。'));
  if (data.mining) {
    if (data.mining.cutoff) details.append(el('p','dim','预测截至 '+mineForecastTime(data.mining.cutoff)));
    paintMineForecast(details,data.mining);
    if (tier?.gapAfterInventory > 0 && data.mining.points > 0) {
      const gap=tier.gapAfterInventory-data.mining.points;
      details.append(el('p','dim',gap > 0 ? '计入预计产奖后还差约 '+mineForecastPoints(gap)+' 分' : '按期望可补到本档'));
    }
    details.open=true;
  } else {
    const status=el('p','dim'); status.setAttribute('role','status');
    details.append(status);
    let loading=false;
    details.ontoggle=async()=>{
      if (!details.open || loading || !visible()) return;
      loading=true; status.textContent='正在核对矿位和舰队…';
      try {
        const result=await call('/api/week-chip?mining=1',undefined,{quiet:true});
        if (visible() && details.isConnected && details.open) paintWeekChipActivity(panel,result,visible);
      } catch(error) { if (visible() && details.isConnected) status.textContent=error.message; }
      finally { loading=false; }
    };
  }
  panel.append(details);
  if (data.reason) panel.append(el('p','dim',data.reason));
  if (!data.key) return;
  const list=()=>{
    const rows=el('ol','activity-plan-steps');
    for (const step of data.steps) rows.append(el('li','',step.label));
    return rows;
  };
  const result=el('p','dim'); result.setAttribute('role','status');
  const apply=smallButton('按本轮方案加工与领奖');
  apply.onclick=()=>openConfirm('确认硅晶达标方案',[el('p','','仅执行当前第 '+data.progress.round+' 轮的所列步骤。'),list()],async()=>{
    if (!visible()) return;
    apply.disabled=true; result.textContent='正在核对本轮步骤…';
    try {
      const done=await call('/api/week-chip/execute',{method:'POST',body:JSON.stringify({confirm:true,planKey:data.key})},{quiet:true});
      if (!visible()) return;
      result.textContent='已回读确认 '+done.results.filter(row=>row.status==='confirmed').length+' 项'
        + (done.results.find(row=>row.reason)?.reason ? ' · '+done.results.find(row=>row.reason).reason : '')+'。可刷新查看新方案。';
      void syncMenuActivities(true);
    } catch(error) { if(visible()) result.textContent=error.message; }
  });
  panel.append(el('p','dim','方案预计达到 '+fmt(data.score)+' 分'),list(),apply,result);
}

let weekChipActivityRead = null;
async function refreshWeekChipActivity(queryApi = call) {
  const panel=activityHubContent('week:6'), account=current;
  if (!panel || weekChipActivityRead?.account===account) return;
  if (!snapshot.connected || snapshot.paused) { panel.textContent='连接当前账号后可核对本轮硅晶库存和积分'; return; }
  const request={account}; weekChipActivityRead=request;
  const visible=()=>current===account && activityHubContent('week:6')===panel;
  panel.textContent='读取硅晶和本轮计划…';
  try {
    const data=await queryApi('/api/week-chip',undefined,{quiet:true});
    if (visible()) paintWeekChipActivity(panel,data,visible);
  } catch(error) { if(visible()) panel.textContent=error.message; }
  finally { if(weekChipActivityRead===request) weekChipActivityRead=null; }
}

async function refreshMerchantActivity(queryApi = call) {
  const box = activityHubContent('merchant-week'), account = current;
  if (!box || !account) return;
  if (!snapshot.connected || snapshot.paused || disconnected.has(account)) {
    box.textContent = snapshot.paused ? '账号已暂停' : '连接账号后查看海商王船况';
    return;
  }
  if (merchantActivityRequest?.account === account) return;
  const request = merchantActivityRequest = {account};
  const currentView = () => account === current && activityHubContent('merchant-week') === box;
  if (!box.children.length) box.textContent = '正在读取船况与报价…';
  box.setAttribute('aria-busy', 'true');
  try {
    const data = await queryApi('/api/merchant');
    if (!currentView()) return;
    const openPacking = box.querySelector('.merchant-packing-comparison')?.open;
    clear(box);
    renderMerchantPreview(box, data.status, { interactive:true, openPacking });
    if (data.actions?.length) {
      const next = el('details', 'activity-hub-plan');
      const actions = el('ul');
      for (const action of data.actions) actions.append(el('li', '', action.label));
      next.append(el('summary', '', '只读计划 · ' + data.actions.length + ' 项'), actions);
      box.append(next);
    }
    for (const note of data.notes ?? []) box.append(el('p', 'config-help', note));
  } catch (error) {
    if (currentView()) {
      box.textContent = '海商王状态读取失败，请刷新重试';
      reportError(error, '海商王只读查看', {notify:false});
    }
  } finally {
    if (merchantActivityRequest === request) {
      merchantActivityRequest = null;
      if (currentView()) box.removeAttribute('aria-busy');
      else if (activityHubContent('merchant-week') === box) void refreshMerchantActivity();
    }
  }
}

function paintActivityHub() {
  if (!activityHubVisible()) return;
  const scope = activityAccountScope();
  if (current && savedActivityWindows?.scope !== scope && activityHistoryRequest?.scope !== scope) void refreshActivityHistory();
  const root = $('activity-hub-list');
  const ready = !!current && snapshot.connected && !snapshot.paused;
  const pending = menuActivityRequest?.scope === scope;
  const data = ready && menuActivitySnapshot?.scope === scope ? menuActivitySnapshot : null;
  $('activity-hub-refresh').disabled = !current || pending;
  const now = activityClockSeconds(data);
  const saved = savedActivityWindows?.scope === scope ? savedActivityWindows.rows : [];
  const entries = consoleMenu.daily.flatMap(family => [...activityHubDefinitions.values()]
    .filter(definition => definition.category === family.id && !openRankSettings.includes(definition.id)).map(definition => {
      const entry = menuActivityEntry(definition.id, data);
      const period = activityDirectoryPeriod(entry, now);
      const status = menuActivityPhase(definition.id, data);
      const phase = !period && status === '进行中' && entry?.endTime > 0 && entry.endTime <= now
        ? '待同步' : activityCurrentPhase(status, period, now);
      const savedPeriod = !period && !entry?.endTime ? saved.find(row => row.id === definition.id) : null;
      const readiness = phase === '进行中' ? [entry?.claimable && '可领', entry?.drawable && '可抽'].filter(Boolean) : [];
      return {definition, entry, title:entry?.name ?? definition.label, type:family.title, phase, period, savedPeriod, readiness, now,
        timeLabel:activityTabStatus(phase, period, entry, now)};
    }));
  const groups = ['进行中','即将开始','分组中','公示中','未开放','已结束','暂无期次','待同步']
    .map(phase => ({phase, rows:entries.filter(row => row.phase === phase)}))
    .filter(group => group.rows.length);
  const selected = entries.find(row => row.definition.id === activityHubSelections.get(current)) ?? groups[0]?.rows[0];
  if (!selected) return;
  const unknown = entries.filter(row => row.phase === '待同步').length;
  const summary = unknown ? unknown + ' 项活动待同步' : '活动状态已同步';
  $('activity-hub-status').textContent = !current ? '请选择账号' : snapshot.paused ? '已暂停托管' : !ready ? '连接后可同步活动状态'
    : pending ? '正在同步…' : [menuActivityMessage, summary].filter(Boolean).join(' · ');
  const signature = JSON.stringify([scope, entries.map(({definition, title, phase, readiness}) => [definition.id, title, phase, readiness]), selected.definition.id]);
  if (root.menuSignature !== signature) {
    root.menuSignature = signature;
    const focusedId = root.contains(document.activeElement) ? document.activeElement.dataset.activity : null;
    const opened = root.openedPhases ??= new Map();
    const scrollTop = root.scrollTop;
    const offsets = new Map([...root.querySelectorAll('.activity-hub-nav-row')].map(row => [row.dataset.phase, row.scrollLeft]));
    clear(root);
    for (const {phase, rows} of groups) {
      if (phase === '进行中') {
        root.append(activityHubTabRow(rows, selected, phase));
        continue;
      }
      const list = el('details', 'activity-hub-phase-group');
      const key = scope + ':' + phase;
      list.open = rows.includes(selected) || (opened.get(key) ?? false);
      const title = el('summary');
      title.append(el('span', '', phase), el('span', 'dim', rows.length + ' 项'));
      title.onclick = () => opened.set(key, !list.open);
      list.append(title, activityHubTabRow(rows, selected, phase));
      root.append(list);
    }
    const shortcuts = el('div', 'activity-hub-shortcuts');
    const permanent = consoleMenu.daily.find(family => family.id === 'activity-permanent');
    shortcuts.append(menuAction('常驻活动设置', '#config-group-' + permanent.groups[0]), menuAction('每日任务与福利', '#config-group-rewards'));
    root.append(shortcuts);
    root.scrollTop = scrollTop;
    for (const row of root.querySelectorAll('.activity-hub-nav-row')) row.scrollLeft = offsets.get(row.dataset.phase) ?? 0;
    if (focusedId) [...root.querySelectorAll('[role="tab"]')].find(node => node.dataset.activity === focusedId)?.focus({preventScroll:true});
  } else {
    for (const row of entries) {
      const label = $('activity-choice-' + row.definition.id)?.querySelector('.activity-hub-tab-time');
      if (label && label.textContent !== row.timeLabel) label.textContent = row.timeLabel;
    }
  }
  paintActivityHubDetail(selected);
  if (ready && !data && !pending && !menuActivityMessage) void syncMenuActivities();
}

function activityHubTabRow(rows, selected, phase) {
  const group = el('div', 'activity-hub-nav-row');
  group.dataset.phase = phase;
  let type;
  for (const row of rows) {
    if (row.type !== type) {
      type = row.type;
      const label = el('div', 'activity-hub-category', type);
      label.setAttribute('aria-hidden', 'true');
      group.append(label);
    }
    group.append(activityHubTab(row, selected));
  }
  return group;
}

function activityHubTab(row, selected) {
  const {definition, title, type, timeLabel, readiness} = row;
  const button = el('button', 'activity-hub-tab');
  button.type = 'button'; button.id = 'activity-choice-' + definition.id; button.dataset.activity = definition.id;
  button.setAttribute('role', 'tab');
  button.setAttribute('aria-controls', 'activity-hub-detail');
  button.setAttribute('aria-selected', String(row === selected)); button.tabIndex = row === selected ? 0 : -1;
  const heading = el('span', 'activity-hub-tab-heading');
  const badge = el('span', 'activity-hub-type', type.replace(/性?活动$/, ''));
  badge.setAttribute('aria-hidden', 'true');
  badge.dataset.category = definition.category;
  const badges = el('span','activity-hub-tab-badges');
  badges.append(badge);
  if (readiness.includes('可抽')) badges.append(activityReadinessBadge('可抽'));
  heading.append(el('span', 'activity-hub-tab-title', title), badges);
  const status = el('span', 'activity-hub-tab-meta');
  status.append(el('span', 'activity-hub-tab-time', timeLabel));
  for (const label of readiness) if (label !== '可抽') status.append(activityReadinessBadge(label));
  button.append(heading, status);
  button.onclick = () => {
    activityHubSelections.set(current, definition.id);
    paintActivityHub();
    const tab = $(button.id);
    tab.focus({preventScroll:true});
    configRevealTab(tab);
    const directory = $('activity-hub-list');
    const bounds = directory.getBoundingClientRect(), item = tab.getBoundingClientRect();
    if (item.top < bounds.top + 4) directory.scrollTop -= bounds.top + 4 - item.top;
    else if (item.bottom > bounds.bottom - 4) directory.scrollTop += item.bottom - bounds.bottom + 4;
  };
  button.onkeydown = event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
    const tabs = [...$('activity-hub-list').querySelectorAll('[role="tab"]')].filter(node => node.getClientRects().length);
    const index = tabs.indexOf(button);
    if (index < 0) return;
    event.preventDefault();
    const offset = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
    tabs[event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + offset + tabs.length) % tabs.length].click();
  };
  return button;
}

function activityReadinessBadge(text) {
  const badge = el('span', 'activity-hub-ready', text);
  badge.dataset.ready = text;
  return badge;
}

function paintActivityHubDetail(selected) {
  const {definition, entry, title, phase, period, savedPeriod, now} = selected, {id} = definition;
  const panel = $('activity-hub-detail'), box = $('activity-hub-data'), actions = $('activity-hub-actions');
  const view = activityHubDetails[id];
  const changed = panel.dataset.activity !== id || panel.dataset.owner !== (current || '');
  panel.hidden = false;
  if (changed) {
    releaseActivitySettings();
    panel.dataset.activity = id; panel.dataset.owner = current || '';
    panel.setAttribute('aria-labelledby', 'activity-choice-' + id);
    clear(box).removeAttribute('aria-busy');
    clear(actions);
    $('activity-hub-military-ranking')?.remove();
    if (id === 'military-week') $('activity-hub-reward-status').before(
      configMilitaryRanking('activity-hub-military-ranking', () => !!activityHubContent(id)));
    const configRoute = '#config-group-' + (definition.parent ?? id);
    const link = consoleMenu.activityLinks[id];
    if (view) {
      const refresh = smallButton(view.refresh);
      refresh.onclick = () => refreshSelectedActivity(manualRefreshCall);
      actions.append(refresh);
      refreshSelectedActivity();
    } else if (link && link[0] !== configRoute) {
      const [route, label] = link;
      actions.append(menuAction(label, route, label + ' · ' + title));
    }
    const config = menuAction('前往配置', configRoute, '前往配置 · ' + definition.label);
    config.id = 'activity-hub-config-link';
    actions.append(config);
    movedSettingsMessage(id, '');
  }
  $('activity-hub-title').textContent = title;
  $('activity-hub-phase').textContent = phase;
  $('activity-hub-phase').dataset.phase = phase;
  const window = period ?? savedPeriod;
  $('activity-hub-window').toggleAttribute('data-round-settlement', id === 'military-week' && !window);
  activityDetailText('activity-hub-window', window ? (!period ? '留存期次 · ' : '')
    + '玩法开始 ' + activityDateFormat.format(window.startTime * 1000)
    + ' · 玩法结束 ' + activityDateFormat.format(window.endTime * 1000) + '（北京时间）'
    : entry?.endTime ? '本轮结算 ' + activityDateFormat.format(entry.endTime * 1000) + '（北京时间）' : '');
  activityDetailText('activity-hub-reward-end', window?.rewardEndTime > window?.endTime
    ? '奖励展示截止 ' + activityDateFormat.format(window.rewardEndTime * 1000) + '（北京时间）' : '');
  activityDetailText('activity-hub-state-note', phase === '待同步' ? (!snapshot.connected || snapshot.paused
    ? '连接账号后可核对本期状态。' : menuActivityRequest ? '正在同步本期状态…' : '本期状态尚未返回，可刷新活动重试。')
    : entry?.sceneStart ? '本场开战 ' + activityDateFormat.format(entry.sceneStart * 1000) + '（北京时间）' : '');
  const active = ['进行中','分组中','公示中'].includes(phase);
  activityDetailText('activity-hub-progress', active && entry?.progress && entry.progress !== '—' ? entry.progress
    : active && !view && !entry?.children?.length ? '任务进度待同步' : '');
  paintActivityRewardStatus(entry, active);
  paintActivityChildStatus(id === 'open-rank' ? [] : entry?.children, now);
  if (id === 'open-rank') paintOpenRankActivity(box, entry?.children ?? [], now, changed);
  paintActivitySettingsState();
  if (id === 'military-week') void $('activity-hub-military-ranking')?.loadRanking();
  if (changed && current && configEditor.owner !== current) void configLoad();
}

function activityDetailText(id, value) {
  const node = $(id);
  if (node.textContent !== value) node.textContent = value;
  node.hidden = !value;
}

function paintActivityRewardStatus(entry, active) {
  const panel = $('activity-hub-reward-status');
  const rows = active ? [['福利',entry?.welfare],['奖励',entry?.rewards],['抽取',entry?.drawInfo],['排名',entry?.rank]]
    .filter(([,text]) => text && text !== '—') : [];
  const signature = JSON.stringify(rows);
  if (panel.signature === signature) return;
  panel.signature = signature;
  panel.hidden = !rows.length;
  clear(panel);
  for (const [label, value] of rows) {
    const row = el('div');
    if (label === '排名') row.classList.add('activity-hub-reward-rank');
    row.append(el('dt', '', label), el('dd', '', value));
    panel.append(row);
  }
}

function paintActivityChildStatus(children = [], now) {
  const panel = $('activity-hub-child-status');
  const rows = children.map(child => ({...child, phase:activityCurrentPhase(child.status, activityDirectoryPeriod(child, now), now)}));
  const signature = JSON.stringify(rows);
  if (panel.signature === signature) return;
  panel.signature = signature;
  panel.hidden = !rows.length;
  clear(panel);
  for (const child of rows) {
    const row = el('li');
    row.append(el('strong', '', child.name), el('span', 'dim', child.phase));
    if (child.phase === '进行中') {
      for (const text of [child.progress, child.rewards, child.drawInfo].filter(value => value && value !== '—')) row.append(el('span', '', text));
      if (child.claimable) row.append(activityReadinessBadge('可领'));
      if (child.drawable) row.append(activityReadinessBadge('可抽'));
    }
    panel.append(row);
  }
}

async function renderActivityRankReadOnly(root, key) {
  const scope = activityAccountScope();
  const request = Symbol(key);
  root.rankRequest = request;
  const show = () => root.isConnected && root.rankRequest === request && activityAccountScope() === scope;
  root.textContent = '正在读取榜单…';
  try {
    const data = await call('/api/activity-ranks/view?connectedOnly=1&key=' + encodeURIComponent(key));
    if (!show()) return;
    const score = value => value == null ? '—' : value.toLocaleString('zh-CN');
    const {mine,rows} = data;
    clear(root).append(el('p', 'config-help', mine ? '本人 ' + (mine.rank > 0 ? '第 ' + mine.rank + ' 名' : '未上榜') +
      ' · ' + data.scoreLabel + ' ' + score(mine.score) : '暂无已确认的本人名次'));
    if (rows.length) root.append(table(['名次','玩家',data.scoreLabel], rows.map(row => [
      row.rank > 0 ? String(row.rank) : '—', row.name + (row.own ? '（我）' : ''), score(row.score),
    ])));
    if (data.reason) root.append(el('p', 'config-help', data.reason));
  } catch (error) {
    if (show()) root.textContent = '榜单读取失败 · ' + error.message;
  }
}

function paintOpenRankActivity(root, children, now, changed) {
  const live = children.filter(row => activityDirectoryPeriod(row,now) &&
    activityCurrentPhase(row.status,activityDirectoryPeriod(row,now),now) === '进行中');
  const signature = JSON.stringify(live);
  if (!changed && root.openRankSignature === signature) return;
  root.openRankSignature = signature;
  const active = live.find(row => row.id === root.openRankId) ?? live[0];
  clear(root);
  if (!active) { root.textContent = '暂无进行中的子榜'; return; }
  const nav = el('nav', 'segmented-tabs'), status = el('p', 'config-help');
  nav.setAttribute('aria-label', '开服冲榜子榜');
  nav.setAttribute('role', 'tablist');
  const board = el('div');
  board.id = 'open-rank-board';
  board.setAttribute('role', 'tabpanel');
  const select = row => {
    root.openRankId = row.id;
    for (const button of nav.children) {
      const selected = button.dataset.rank === row.id;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      if (selected) board.setAttribute('aria-labelledby', button.id);
    }
    const period = activityDirectoryPeriod(row,now);
    status.textContent = [row.progress, row.rewards, '结束 ' + activityDateFormat.format(period.endTime * 1000)]
      .filter(value => value && value !== '—').join(' · ');
    void renderActivityRankReadOnly(board, row.rankKey);
  };
  for (const row of live) {
    const button = el('button', '', row.name);
    button.type = 'button';
    button.id = 'open-rank-subtab-' + row.rankKey;
    button.dataset.rank = row.id;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', board.id);
    button.onclick = () => select(row);
    nav.append(button);
  }
  nav.onkeydown = event => {
    const index = live.findIndex(row => row.id === root.openRankId);
    const next = event.key === 'ArrowRight' ? (index + 1) % live.length
      : event.key === 'ArrowLeft' ? (index + live.length - 1) % live.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? live.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    select(live[next]);
    nav.children[next].focus();
  };
  root.append(nav, status, board);
  select(active);
}

let activitySettingsMount = null;

function activitySettingsScope() {
  const id = $('activity-hub-detail').dataset.activity;
  return activityHubContent(id) && activityHubDefinitions.has(id) ? id : null;
}

const activityWeeklySettings = {
  'week:4': ['welfareExtras.wheel', 'welfareExtras.wheelKeep', 'welfareExtras.wheelDailyCoins', 'schedule.weekSupplyFree'],
  'week:6': ['welfareExtras.chipMilestones', 'schedule.weekSupplyFree'],
  'week:7': ['schedule.weekSupplyFree'],
};

function activitySettingsFields(definition, group) {
  if (definition.id === 'open-rank') return openRankSettings.flatMap(id => activitySettingsFields(activityHubDefinitions.get(id), group));
  const master = definition.setting ?? 'activityAutomation.' + definition.key;
  const fields = [...group.activityControls, ...group.fields];
  const keys = new Set([master, ...definition.tasks.map(task => task.includes('.') ? task : 'schedule.' + task),
    ...(activityWeeklySettings[definition.id] ?? [])]);
  const own = definition.parent ? fields.filter(field => keys.has(field.key)) : fields;
  return own.some(field => field.key === master) ? own : [configField(master, '活动总开关', 'switch'), ...own];
}

function releaseActivitySettings() {
  if (!activitySettingsMount) return;
  const {group, fields, moved, previousSpecs} = activitySettingsMount;
  if (group.fieldHost) group.fieldHome.append(group.fieldHost);
  for (const [key, placeholder] of moved) placeholder.replaceWith(configEditor.widgets.get(key).row);
  for (const field of fields) {
    configEditor.widgets.delete(field.key);
    const previous = previousSpecs.get(field.key);
    if (previous) configEditor.fields.set(field.key, previous);
    else configEditor.fields.delete(field.key);
  }
  clear($('activity-hub-fields'));
  activitySettingsMount = null;
}

function paintActivitySettingsState() {
  const scope = activitySettingsScope(), definition = activityHubDefinitions.get(scope);
  const group = configEditor.groups.get(definition?.parent ?? scope);
  const ready = !!scope && !!current && configEditor.owner === current && !!configEditor.draft && !!group;
  if (activitySettingsMount && (!ready || activitySettingsMount.scope !== scope || activitySettingsMount.group !== group)) releaseActivitySettings();
  const button = $('activity-hub-save'), state = $('activity-hub-config-state'), host = $('activity-hub-fields');
  button.disabled = true;
  if (!scope) return;
  if (!ready) {
    host.textContent = !current ? '请选择账号' : configEditor.loading ? '正在读取挂机设置…' : '暂无可显示的挂机设置';
    state.textContent = '';
    return;
  }
  if (!activitySettingsMount) {
    const specs = activitySettingsFields(definition, group);
    const keys = new Set(specs.map(field => field.key));
    const fields = specs.filter(field => !configEditor.widgets.has(field.key))
      .map(field => ({...field, category:group.category, groupId:group.id}));
    const previousSpecs = new Map(fields.map(field => [field.key, configEditor.fields.get(field.key)]));
    clear(host);
    for (const field of fields) configEditor.fields.set(field.key, field);
    if (group.id === 'merchant-week' && !group.fieldHost) configRenderMerchantFields(host, fields);
    else configRenderFields(host, fields);
    const moved = [];
    if (group.fieldHost) host.append(group.fieldHost);
    else for (const spec of specs) {
      const row = configEditor.widgets.get(spec.key).row;
      if (host.contains(row)) continue;
      const placeholder = document.createComment('活动设置');
      row.replaceWith(placeholder);
      host.append(row);
      moved.push([spec.key, placeholder]);
    }
    if (keys.has('schedule.weekSupplyFree'))
      host.append(el('p', 'config-help', '「周活动补给免费礼包」为幸运转盘、硅晶补给和幸运翻翻乐共用。'));
    activitySettingsMount = {scope, group, fields, moved, keys, previousSpecs};
    configUpdateVisibility();
  }
  const dirty = [...activitySettingsMount.keys].some(key => {
    const [section, field] = key.split('.');
    return JSON.stringify(configGet(key)) !== JSON.stringify(configEditor.baseline[section]?.[field]);
  });
  const saving = configEditor.busy || configEditor.loading;
  button.disabled = saving || !dirty || !!configEditor.data.recovery;
  state.textContent = saving ? '正在处理…' : configEditor.data.recovery?.message || (dirty ? '本活动有未保存更改' : '');
}

function paintMenuActivities() {
  if (!$('tab-activity-hub').classList.contains('hidden')) paintActivityHub();
  const root = $('config-activity-menu');
  if (!root || root.hidden) return;
  const data = menuActivitySnapshot?.scope === activityAccountScope() ? menuActivitySnapshot : null;
  const activeGroup = configEditor.selectedGroups.activity;
  const phase = menuActivityPhase(activeGroup, data);
  const signature = JSON.stringify([current, activeGroup, snapshot.connected, snapshot.paused, menuActivityRequest?.account, phase, menuActivityMessage]);
  if (root.menuSignature === signature) return;
  root.menuSignature = signature;
  clear(root);
  const toolbar = el('div', 'bar');
  const refresh = configButton('同步活动状态', () => void syncMenuActivities(false,manualRefreshCall));
  refresh.disabled = !current || !snapshot.connected || snapshot.paused || menuActivityRequest?.account === current;
  const directory = menuAction('活动目录', '#activity-hub');
  toolbar.append(refresh, directory);
  const notice = menuActivityMessage || (!snapshot.connected ? '连接后可同步活动状态' : phase);
  if (notice) toolbar.append(el('span', 'dim', notice));
  root.append(toolbar);
}

async function syncMenuActivities(refresh = false, queryApi = call) {
  const account = current, scope = activityAccountScope();
  if (!account || !snapshot.connected || snapshot.paused || menuActivityRequest?.scope === scope) return;
  const request = { account, scope };
  const viewIsCurrent = () => menuActivityRequest === request && activityAccountScope() === scope;
  menuActivityRequest = request; menuActivityMessage = '正在同步…'; paintMenuActivities();
  try {
    if (menuActivitySnapshot?.scope !== scope && queryApi !== manualRefreshCall) {
      const catalog = await call('/api/activity-statistics?directory=1&catalog=1').catch(()=>null);
      if (!viewIsCurrent()) return;
      if (catalog?.directory) {
        menuActivitySnapshot = {scope, receivedAt:Date.now(), checkedAt:catalog.checkedAt, items:catalog.items, directory:catalog.directory};
        paintMenuActivities();
      }
    }
    const [statistics, heroRaids] = await Promise.allSettled(pairedQueries(queryApi,
      () => queryApi('/api/activity-statistics?directory=1' + (refresh ? '&refresh=1' : '')),
      () => queryApi('/api/hero-raid')));
    if (!viewIsCurrent()) return;
    if ([statistics,heroRaids].some(result=>result.reason?.code==='ACCOUNT_RESOURCE_BUSY')) {
      menuActivityMessage = '操作频繁'; return;
    }
    const previous = menuActivitySnapshot?.scope === scope ? menuActivitySnapshot : {};
    const fresh = statistics.value?.directory;
    menuActivitySnapshot = { ...previous, scope, ...(fresh ? {receivedAt:Date.now(), checkedAt:statistics.value.checkedAt,
      items:statistics.value.items, directory:fresh} : {}), heroRaids:heroRaids.value ?? previous.heroRaids ?? [] };
    if (fresh) void refreshActivityHistory(true);
    clearTimeout(menuActivityBoundaryTimer);
    const now = activityClockSeconds(menuActivitySnapshot);
    const activities = Object.values(menuActivitySnapshot.directory ?? {}).flatMap(entry => [entry, ...(entry.children ?? [])]);
    const boundaries = activities.flatMap(entry => [entry.endTime, ...(entry.periods ?? [])
      .flatMap(period => [period.startTime,period.endTime,period.rewardEndTime])]).filter(time => time > now);
    if (boundaries.length) menuActivityBoundaryTimer = setTimeout(() => {
      if (activityAccountScope() === scope && (activityHubVisible() || configVisible())) void syncMenuActivities(true);
    }, Math.min(2147483647, Math.max(1000, (Math.min(...boundaries) - now) * 1000 + 250)));
    if (statistics.status === 'rejected' && heroRaids.status === 'rejected') menuActivityMessage = '活动状态读取失败，可重试';
    else menuActivityMessage = statistics.status === 'rejected' || heroRaids.status === 'rejected' || statistics.value?.notes?.length ? '部分活动数据读取不完整' : '';
    return true;
  } finally {
    if (menuActivityRequest === request) {
      if (activityAccountScope() !== scope) menuActivityMessage = '';
      menuActivityRequest = null; paintMenuActivities();
    }
  }
}
function configFamilies(category, groups, dailyFamilies = configMenu.daily.families) {
  const definitions = category === 'daily' ? dailyFamilies : configMenu[category]?.families ?? [];
  const families = definitions.map(family => ({ ...family, groups: family.groups.filter(id => groups.some(group => group.id === id)) }));
  if (category === 'activity') {
    const order = { 'activity-permanent':0, 'activity-periodic':1, 'activity-limited':2 };
    families.sort((a,b) => (order[a.id] ?? 3) - (order[b.id] ?? 3));
  }
  if (category === 'daily') {
    const assigned = new Set(families.flatMap(family => family.groups));
    families[0].groups.push(...groups.filter(group => !assigned.has(group.id)).map(group => group.id));
  }
  return families.filter(family => family.groups.length);
}

function configSearchMenu() {
  const root = clear($('config-menu-results'));
  const query = $('config-menu-search').value.trim().toLocaleLowerCase();
  root.hidden = !query;
  if (!query) return;
  for (const group of configEditor.groups.values()) {
    const family = configFamilies(group.category, [group])[0];
    const search = [group.title, family?.title, consoleMenu.aliases[group.id], ...group.fields.map(field => field.label)].join(' ').toLocaleLowerCase();
    if (!search.includes(query)) continue;
    const category = configCategories[group.category] || (group.id === 'reconnect' ? '通用' : '挂机');
    const link = menuAction([category, family?.title, group.title].filter(Boolean).join(' → '), '#config-group-' + group.id);
    root.append(link);
  }
  if (!root.childElementCount) root.append(el('p', 'dim', configEditor.groups.size ? '没有找到对应配置' : '配置载入后可查找'));
}

function configGroupLinks(group, section) {
  const actions = el('div', 'bar menu-detail-actions');
  if (group.id === 'hero-extra') actions.append(menuAction('培养优先级', '#config-group-heroes'));
  if (group.id === 'cityWar') {
    const note = el('p', 'dim'); note.id = 'config-city-war-assignment'; section.append(note);
    paintCityWarAssignment(note);
  }
  const target = idleModuleTarget(group.id);
  const inputs = taskInputs.filter(input => menuControlTargets[input.dataset.autoTask] === target);
  if (inputs.length) {
    actions.append(configButton('挂机开关', () => openIdleModule(group.id)));
  }
  const destination = consoleMenu.manual[group.id];
  if (destination) actions.append(configButton('前往' + destination[3], () => openMenuDestination(destination)));
  if (group.id !== 'rewards' && group.controlKeys.some(key => key.startsWith('welfareExtras.'))) {
    actions.append(menuAction('每日任务与福利', '#config-group-rewards'));
  }
  if (consoleMenu.diamondGroups.includes(group.id) && group.id !== 'resources') {
    actions.append(menuAction('全局钻石权限 · ' + (configEditor.baseline?.resources?.allowDiamonds ? '开' : '关'), '#config-group-resources'));
  }
  if (consoleMenu.adGroups.includes(group.id)) {
    actions.append(menuAction('全局广告权限 · 无权益等待' + (configEditor.baseline?.ads?.noPrivilege ? '已开' : '已关'), '#config-group-privileged-ads'));
  }
  if (!actions.childElementCount) return;
  if (inputs.length && !['rewards','pirate-hunt','cityWar','worldBoss','radar'].includes(group.id)) {
    const status = el('p', 'dim', '状态未同步'); status.dataset.menuStatus = group.id; section.append(status);
  }
  if (group.id === 'shop-rewards') {
    const status=el('p','dim');status.id='config-shop-rewards-status';section.append(status);
  }
  section.append(actions);
}

function paintCityWarAssignment(node = $('config-city-war-assignment')) {
  if (!node) return;
  const active = configEditor.data?.cityWarAssignment;
  const orders = Object.entries(active?.fleets ?? {}).sort(([a], [b]) => a.localeCompare(b, 'zh-CN', { numeric: true }))
    .map(([id, order]) => id.replace(/^(\d+)远征船$/, '舰队$1') + ' ' + cityWarAssignmentText(order));
  node.hidden = !orders.length;
  node.textContent = orders.length ? '本场临时 · ' + orders.join('、') + ' · ' + cityWarEndText(active.endTime) + ' 恢复' : '';
}

const configField = (key, label, kind = 'switch', options = {}) => ({ key, label, kind, ...options });
const farmSpeedOptions = [['demand','需求加速'], ['all','自动加速']];
const militaryAcceleration = ['UseAccelerators', 'AllowDiamonds'];
const militaryThemes = [
  ['farm', '种田发育', ['SpeedMode', ...militaryAcceleration],
    '联动「农田」催熟和「联盟自助募兵」交料。催熟按本主题的加速方式和消耗授权。', ['farm', 'guild-recruit']],
  ['pet', '海兽培养', ['Universal', 'AllowLevel', 'AllowAdvance'],
    '联动「海兽自动培育」，领取沿用原开关。战备室养成按本主题授权，沿用「海兽战备室」的目标、保留量和每日上限。', ['pet', 'pet-room']],
  ['antique', '藏品培养', ['Universal', 'Suit'],
    '联动「藏品养成」升星。开启藏品经验授权后，也会按模块设置升级套装。', ['antique']],
  ['order', '基地订单', militaryAcceleration,
    '联动「居民需求」交单和「贸易港口」装货、收取收益。「工厂」按授权加速在产工单。', ['resident', 'cargo', 'factory']],
  ['forge', '装备锻造', [...militaryAcceleration, 'Universal'],
    '按「装备自动锻造」的工厂、配方和领取模式安排下单与领取，有授权时加速已确认的批次。', ['forge']],
  ['hero', '英雄培养', ['AllowUniversal', 'Recruit'],
    '联动「英雄养成」升星和「英雄招募」耗券单抽。招募按本场积分目标、招募券保留量和每日上限执行。', ['heroes', 'hero-recruit']],
  ['city', '城战杀敌', ['RepairAllowDiamonds', 'DispatchAllowDiamonds', 'ReturnAllowDiamonds'],
    '联动「联盟城战」的全局与逐队模式。旧配置的攻守两个方向都关闭时检查进攻。维修、去程和回程各按本主题授权，保留秒数和逐队额度沿用联盟城战。', ['cityWar']],
];
const militaryAuthorizationLabels = {
  UseAccelerators: ['使用加速器', '遵守全局加速器保留量。'],
  AllowDiamonds: ['允许消耗钻石', '需要全局钻石授权，遵守每日额度和保留量。'],
  RepairAllowDiamonds: ['维修钻石加速', '按联盟城战的维修加速额度和等待时间执行，另需全局钻石授权。'],
  DispatchAllowDiamonds: ['去程加速', '沿用联盟城战的去程保留秒数和逐队额度，另需全局钻石授权。'],
  ReturnAllowDiamonds: ['回程加速', '沿用联盟城战的回程保留秒数和逐队额度，另需全局钻石授权。'],
  Universal: ['允许使用万能碎片', '普通碎片不足时才用万能碎片补足。'],
  AllowLevel: ['允许升级海兽', '在当期海兽培养未达标时，按战备室目标等级和经验保留量升级在岗海兽。'],
  AllowAdvance: ['允许投喂与进阶', '在当期海兽培养未达标时，按战备室目标阶数和材料保留量投喂并进阶。'],
  AllowUniversal: ['允许使用万能碎片', '按英雄养成的培养名单和目标星级升星。'],
  Suit: ['允许消耗藏品经验', '按藏品养成配置的套装品质、金币保留量和预算升级。'],
  Recruit: ['允许消耗英雄招募卡', '本场英雄培养未达标时，每次使用 1 张已有招募卡。沿用「英雄招募」的保留量和每日上限。'],
};
const guildMutualMixed = draft => draft.guildMutual.automationMode === 'mixed';
const guildMutualCustom = draft => guildMutualMixed(draft) && draft.guildMutual.mutualMode === 'custom';
const expeditionChallengeEnabled = draft => draft.expedition.autoStart;
const loginSettingsSections = [
  ['挂机与重连', ['loop.everySeconds', 'loop.unavailableCheckMinutes', 'reconnect.enabled', 'reconnect.reclaimAfterKick', 'reconnect.intervalSeconds', 'reconnect.jitterSeconds']],
  ['指定时段', ['reconnect.windowEnabled', 'reconnect.startMinute', 'reconnect.endMinute', 'reconnect.windowIntervalSeconds']],
  ['重试限制', ['reconnect.maxAttempts']],
];
const configFieldChildren = {
  'schedule.afk': ['afk.claimIntervalHours'],
  'schedule.afkUpgrade': ['afk.keepChips','afk.maxLevelsPerRound'],
  ...Object.fromEntries(militaryThemes.map(([key, , authorizations]) => [
    'military.' + key, ['Score', ...authorizations].map(suffix => 'military.' + key + suffix),
  ])),
  'guildMutual.giftEnabled': ['target', 'mode', 'blockedMemberIds', 'nameIncludes', 'nameExcludes', 'keepStock', 'allowedItems', 'blockedItems'].map(key => 'guildMutual.' + key),
  'guildMutual.askEnabled': ['guildMutual.askPublishMode', 'guildMutual.askTarget', 'guildMutual.askItems'],
  'guildMutual.mode': ['guildMutual.memberIds'],
  'reconnect.windowEnabled': ['reconnect.startMinute', 'reconnect.endMinute', 'reconnect.windowIntervalSeconds'],
  'ads.noPrivilege': ['ads.waitSeconds'],
  'merchant.firstTrip': ['merchant.firstWaitMinutes'],
  'merchant.mode': ['merchant.arrivalWindowMinutes', 'merchant.eveningVoyage'],
  'merchant.allowSpeed': ['merchant.speedDailyLimit', 'merchant.keepSpeed', 'merchant.speedUpIntelPorts'],
  'merchant.buySpeed': ['merchant.buySpeedDailyLimit'],
  'merchant.upgrade': ['merchant.targetLevel'],
  'guildShip.mode': ['guildShip.produceMissing', 'guildShip.redShipWaitMinutes'],
  'guildShip.reserveRedSeat': ['guildShip.redReserveBeforeMinutes', 'guildShip.redArrivalBufferSeconds'],
  'guildShip.perTypeJelly': ['guildShip.minRedJelly', 'guildShip.minOrangeJelly', 'guildShip.minPurpleJelly'],
  'snowball.enabled': ['snowball.autoStart', 'snowball.useIce', 'snowball.useFire', 'snowball.keepStamina', 'snowball.width', 'snowball.maxSteps', 'snowball.claimTiers'],
  'snowball.autoStart': ['snowball.multiplier'],
  'expedition.autoStart': ['heroIds','presetIds','buffIds','oncePerDay','minTeamHpPercent','stopOnHeroDeath','maxFailures']
    .map(key=>'expedition.'+key),
  'factory.speedUp': ['factory.speedUpItems'],
  'farm.customPlant': ['farm.crops'],
  'gather.fishing': ['gather.fishBook'],
  'gather.floaters': ['gather.continueWhenFull'],
  'gather.keyOpen': ['gather.keyOpenPerRound'],
  'gather.upgradeFishing': ['gather.fishingGoldReserve'],
  'pet.breed': ['pet.species', 'pet.quality', 'pet.universal', 'pet.dailyLimit'],
  'pet.release': ['pet.releaseQualities'],
  'petRoom.level': ['petRoom.levelMode', 'petRoom.levels', 'petRoom.levelUids', 'petRoom.keepExp'],
  'petRoom.advance': ['petRoom.grades', 'petRoom.keepMaterials'],
  'homeland.submitOrders': ['homeland.takeWarehouse', 'homeland.mergeOrders', 'homeland.warehouseBuffer'],
  'homeland.mergeOrders': ['homeland.produceOrders'],
  'homeland.produceOrders': ['homeland.buildProducers', 'homeland.keepStamina', 'homeland.dailyStaminaLimit'],
  'homeland.decorate': ['homeland.buyDecorations'],
  'homeland.tech': ['homeland.targetTech'],
  'homeland.upgrade': ['homeland.targetLevel'],
  'forge.decompose': ['forge.decomposeQualities','forge.keepMinStar','forge.keepMinA'],
  'forge.universal': ['forge.universalReserve'],
  'museum.materialFactor': ['museum.factorMaterials', 'museum.stockThreshold', 'museum.matchedFactor'],
  'treasure.checkWindowEnabled': ['treasure.checkWindows'],
  'chipMine.checkWindowEnabled': ['chipMine.checkWindows'],
  'treasure.follow': ['treasure.followMode', 'treasure.followPlayerIds', 'treasure.followNames'],
  'treasure.autoRepair': ['treasure.maxRepairCost', 'treasure.dailyRepairPetrolLimit'],
  'treasure.repairSpeedUp': ['treasure.repairSpeedUpWaitSeconds'],
  'treasure.marchSpeedUp': ['treasure.marchTargetSeconds'],
  'treasure.returnSpeedUp': ['treasure.returnTargetSeconds'],
  'limitedBoss.speed': ['limitedBoss.speedAfterMinutes'],
  'limitedBoss.returnSpeedUp': ['limitedBoss.returnTargetSeconds'],
  'pirateSweep.windowEnabled': ['pirateSweep.startMinute', 'pirateSweep.endMinute'],
  'pirateHunt.windowEnabled': ['pirateHunt.startMinute', 'pirateHunt.endMinute'],
  'cityWar.mode': ['cityWar.targetMode', 'cityWar.targetPriority', 'cityWar.cityRefs',
    'cityWar.defenceTargetMode', 'cityWar.defenceTargetPriority', 'cityWar.defenceCityRefs',
    'cityWar.followPlayerId', 'cityWar.followDefault'],
  'cityWar.fleetIds': ['cityWar.fleetModes'],
  'cityWar.autoRepair': ['cityWar.maxRepairCost'],
  'cityWar.repairSpeedUp': ['cityWar.repairSpeedUpWaitSeconds'],
  'cityWar.dispatchSpeedUp': ['cityWar.dispatchTargetSeconds'],
  'cityWar.returnSpeedUp': ['cityWar.returnTargetSeconds'],
  'antique.activate': ['antique.activateQualities'],
  'antique.star': ['antique.starQualities', 'antique.targetStar', 'antique.universal', 'antique.smallGapFirst'],
  'antique.master': ['antique.targetMasterLevel'],
  'antique.suit': ['antique.suitQualities', 'antique.goldReserve', 'antique.dailyGoldLimit'],
};
const configZeroHints={
 'welfareExtras.wheelKeep':'0 表示不额外保留周转盘币。',
 'dailies.arenaKeepTickets':'0 表示不额外保留挑战券，挑战仍须有券。',
 'gather.fishingGoldReserve':'0 表示不保留强化金币。','forge.materialReserve':'0 表示不保留普通材料。','forge.universalReserve':'0 表示不保留万能材料。','forge.goldReserve':'0 表示不保留金币。',
 'museum.stockThreshold':'0 表示关闭库存条件。','resources.keepAccelerators':'0 表示不保留加速器。','resources.diamondThreshold':'0 表示不保留钻石。','gold.times':'0 表示不自动付费点金。',
 'treasure.minDurabilityPercent':'0 表示不设比例门槛，零耐久仍需维修。','treasure.petrolReserve':'0 表示不保留汽油。','radar.minDurabilityPercent':'0 表示不设比例门槛，仍须有耐久。','radar.petrolReserve':'0 表示不保留汽油。',
 'pirateHunt.minDurabilityPercent':'0 表示不设比例门槛，仍须有耐久。','pirateHunt.petrolReserve':'0 表示不保留汽油。','cityWar.petrolReserve':'0 表示不保留汽油。','heroes.keepExp':'0 表示不保留英雄经验。',
 'chipMine.chaseStartMinute':'从北京时间 00:00 起计分钟，0 是当天午夜。',
 'chipMine.chaseEndMinute':'0 是午夜，1440 是当天结束。支持跨午夜，起止相同按全天处理。',
 'limitedBoss.deployBeforeMinutes':'0 表示不提前部署，开场后仍按所选模式检查。',
 'limitedBoss.speedAfterMinutes':'0 表示开场即检查是否满足去程加速条件。',
 'heroExtra.exclusiveLevelTarget':'0 表示不自动升级专武。',
 'heroExtra.exclusiveStarTarget':'0 表示不自动给专武升星。',
 'homeland.targetLevel':'0 表示不自动升级家园，不影响其他家园动作。',
 'homeland.targetTech':'0 表示不自动升级家园科技。',
 'merchant.firstWaitMinutes':'0 表示不额外等待，其他采购条件仍须满足。',
 'merchant.estimateDiscountPercent':'0 表示不对预计卖价额外打折。',
 'merchant.minPurchaseReturnPercent':'0 表示不设最低回报率门槛，仍须有可核实的正收益。',
 'guildShip.redArrivalBufferSeconds':'0 表示不额外提前，仍须核对预计到港时间。',
 'museum.guideMinMinutes':'0 表示不设最低节省分钟数，仍须能缩短实际剩余时间。',
};
const configZeroStated=/(?<!\d)0\s*(?:表示|不|关闭|取消|禁用|禁止|跳过|使用|沿用|采用|暂停|立即|等于|为|时|或|按)/;
const configNumericGroupHelp={
  'resources.fieldShares':'某类填 0 表示该类型不占目标份额，不是不限。三项都要填写。',
  'trialAuto.targets':'每个副本填整数，留空不能保存。',
  'guildTech.targets':'目标等级填 0 不自动研究该项，留空不能保存。',
  'petRoom.levels':'每个已添加目标须填写 0 至 1000 的整数。',
  'petRoom.grades':'每个已添加目标须填写 0 至 100 的整数。',
  'farm.crops':'水位填写非负整数，留空不能保存。',
  'factory.refillRules':'触发值 0 表示库存为 0 才触发；补至 0 无效，正数须大于触发值，留空才表示补至仓容。',
  'discountShop.rules':'折后比例填写 0 至 100 的整数，30% 即 3 折。两个正数条件任一满足即可。单项填 0 或留空表示不设置该项门槛；两项都没有正数时不加价格筛选，并非只买免费商品。两项都留空不能保存，购买仍受实际报价、限购、每日预算和钻石权限约束。',
  'snap.rate':'0 对应「零消耗练习」，不扣打牌券；仍受开局与对局规则限制。',
};
const configNumericChoiceZero={
  'forge.keepMinStar':'0 表示不因星级保留，仍受词条与其他保护条件约束。',
  'forge.keepMinA':'0 表示有任意已评级词条就保留，不要求达到 A 的条数。',
  'heroTickets.targetTimes':'0 对应「固定批次」，不按累计奖励档停手，仍受每轮批次、保留量和每日上限约束。',
  'antiqueTickets.targetTimes':'0 对应「固定批次」，不按累计奖励档停手，仍受每轮批次、保留量和每日上限约束。',
};
const configUnlimitedZeroCopy=/(?<![\d.])(?:填(?:写)?\s*)?0\s*(?:表示\s*)?(?:禁止|暂停|停用|关闭|跳过|不开新局|不新增|不自动|不执行|不使用|不消耗|不补)[^。；，、,]*/g;
function configNumericFieldHelp(spec, rule) {
  let description = spec.help ?? '';
  if (spec.kind === 'number') {
    const {min, max, zeroUnlimited} = rule ?? {min:0,max:1000000000};
    const delay = spec.key === 'reconnect.intervalSeconds';
    let zero = '';
    if (delay) zero = '旧配置的 0 会沿用原来的分钟设置，此处须填至少 1 秒，不表示立即重连。';
    else if (min > 0) zero = '0 不可用。';
    else if (/^pirateSweep\.quota[123]$/.test(spec.key) || ['merchant.speedPeriodLimit','heroTickets.dailyLimit'].includes(spec.key)) {
      // 这些零值有场景差异，保留该字段的专项说明。
    } else if (zeroUnlimited) {
      description = description.replace(configUnlimitedZeroCopy, '0 表示不设此项上限');
      if (!/(?<!\d)0\s*(?:表示)?\s*(?:不设|不限|不限制)/.test(description))
        zero = '0 表示不设此项上限，游戏和其他额度仍生效。';
    } else if (!configZeroStated.test(description)) {
      const field=spec.key.split('.').at(-1);
      zero=configZeroHints[spec.key]
        || (/^(?:keep[A-Z]|.*Reserve$)/.test(field) ? '0 表示不额外保留该项资源。' : '')
        || (field==='minDurabilityPercent' ? '0 表示不设耐久比例门槛，仍须满足玩法自身的舰队状态与耐久要求。' : '');
    }
    return [description, zero, '可填 '+(delay?1:min)+' 至 '+max+' 的整数，留空不能保存。'].filter(Boolean).join(' ');
  }
  if (spec.kind === 'time')
    return [description,'使用北京时间时、分；00:00 是午夜，不表示不限。'].filter(Boolean).join(' ');
  if (spec.kind === 'names' && /Windows$/.test(spec.key))
    return [description,'时段中的 00:00 是北京时间午夜。'].filter(Boolean).join(' ');
  if (spec.kind === 'choice' && spec.numeric)
    return [description, configNumericChoiceZero[spec.key] ?? '只接受列表中的选项，0 不是可设值。'].filter(Boolean).join(' ');
  if (spec.kind === 'shopSweep')
    return [description,'扫货时间按北京时间，00:00 是午夜，留空不定时扫货。购买份数填 0 不设该商品每日份数上限；货币上限填 0 或留空，不设本店此货币的每日上限。仍遵守游戏限购、余额及全局消费规则。'].filter(Boolean).join(' ');
  const extra=configNumericGroupHelp[spec.key];
  if (spec.key==='discountShop.rules') return extra;
  return [description,extra].filter(Boolean).join(' ');
}
const configGroups = [
  {id:'week-merchant',title:'不差钱商人',category:'daily',fields:[
    configField('weekMerchant.enabled','自动处理周订单','switch',{help:'每次提交已有材料的整单，按下方选项领取最终奖励。备料由工厂的“不差钱商人”需求源控制。'}),configField('weekMerchant.claimReward','全部订单集齐后领取最终奖励','switch'),configField('weekMerchant.dailyLimit','每日整单提交上限','number',{help:'0 禁止交单；未知结果跨重启保留。最终领奖不占用交单额度。'}),configField('weekMerchant.keepStock','每种材料保留量','number',{help:'与全局材料保留量取更大值。'}),configField('weekMerchant.allowedMaterials','允许消耗材料','multi',{catalog:'merchantMaterials',help:'空名单允许库存内的非禁用材料。'}),configField('weekMerchant.blockedMaterials','禁止消耗材料','multi',{catalog:'merchantMaterials'}),
    configField('schedule.weekFactory','为周订单升级工厂','switch',{help:'同时需要开启基地运行和建筑自动升级。'}),
  ]},
  {id:'hero-raid-auto',title:'超凡英雄',category:'daily',fields:[
    configField('heroRaidAuto.enabled','自动处理所选英雄活动','switch',{help:'按服务器开放的期次执行，每轮一步；已有手动副本任务时让位。'}),configField('heroRaidAuto.raidIds','指定活动','multi',{catalog:'heroRaidActivities',help:'必须明确选择；未开放的活动等待服务器推送。'}),configField('heroRaidAuto.claimRewards','领取已有招募和订单达标奖励','switch'),configField('heroRaidAuto.challenge','自动推进已有副本','switch'),configField('heroRaidAuto.targetStage','副本目标关数','number',{help:'0 不挑战；按每个活动实际关数计算。'}),configField('heroRaidAuto.maxFailures','同阵容同关失败上限','number'),configField('heroRaidAuto.orders','自动交当前已有材料订单','switch'),configField('heroRaidAuto.keepStock','订单每种材料保留量','number'),configField('heroRaidAuto.blockedMaterials','订单禁用材料','multi',{catalog:'heroRaidMaterials'}),configField('heroRaidAuto.draw','消耗已有英雄副本抽卡券','switch'),configField('heroRaidAuto.keepTickets','保留英雄副本抽卡券','number'),configField('heroRaidAuto.dailyTickets','每日抽卡券消耗上限','number',{help:'0 禁止。逐张抽取，不购券。'}),configField('heroRaidAuto.dailyLimit','每日活动操作上限','number',{help:'0 禁止；挑战、交单、抽卡和达标领奖各计一次。未知结果先核实。'}),
    configField('heroRaidAuto.oncePerDay','各英雄副本每日最多推进一轮','switch',{when:d=>d.heroRaidAuto.challenge,help:'按活动副本记录挑战轮次，交单、抽卡和领奖各走已有额度。'}),
  ]},
  {id:'skin-event',title:'皮肤活动',category:'daily',fields:[
    configField('welfareExtras.skinActivity','领取当前皮肤活动免费礼包','switch',{help:'按本期开放时间领取。开启后可选择领取已购皮肤活动奖励。'}),
    configField('welfareExtras.skinPaidDaily','同时领取已购皮肤活动日奖励','switch',{when:d=>d.welfareExtras.skinActivity,help:'只领取活动已开放日期的已购奖励。'}),
  ]},
  {id:'return-event',title:'回归／成长助力',category:'daily',fields:[
    configField('welfareExtras.churnTasks','领取已完成的七日任务奖励','switch',{help:'只领取服务器进度已达标、已开放日期的任务奖励。'}),
    configField('welfareExtras.churnFreePacks','领取回归与成长助力免费礼包','switch',{help:'回归礼包核对赛季和 VIP 资格。成长助力按顺序领取当前免费档，遇到付费档停止。'}),
  ]},
  {id:'daily-weekly',title:'周轮换奖励',category:'daily',fields:[
    configField('welfareExtras.wheel','幸运转盘消耗已有周转盘币','switch',{help:'与免费礼包、次数达标奖励各自设置。每轮最多使用一枚已有的币。'}),
    configField('welfareExtras.wheelKeep','保留周转盘币','number'),
    configField('welfareExtras.wheelDailyCoins','每日周转盘币消耗上限','number',{help:'0 禁止；未知操作保留额度。'}),
    configField('welfareExtras.chipMilestones','硅晶补给达标积分奖励','switch',{help:'按本期轮次、服务器已有积分及已领奖集合领取。'}),
  ]},

  {id:'catcher',title:'海底捞月',category:'daily',fields:[
    configField('catcher.enabled','执行捞月闯关与扫荡','switch',{help:'闯关与三星扫荡独立控制。已有非本工具当前连接创建的局保留现场，请在游戏内续接。'}),configField('catcher.sweep','消耗已有捞月钩扫荡','switch'),configField('catcher.sweepBeforeComplete','仍有未三星关卡时允许先扫荡','switch',{help:'默认关闭，优先等游戏内完成闯关；开启后仍只扫荡已经三星的关卡。'}),
    configField('welfareExtras.catcherPass','领取捞月已达标战令奖励','switch',{help:'只领取本期已达标的免费或已购档位。'}),
    configField('catcher.autoPlay','按本地物理场景自动抓取闯关','switch',{help:'默认关闭。根据当前版本原界面几何、随机生成和碰撞流程计算，只提交回放中实际碰到并收回的对象；先模拟达标再耗钩，等待实际物理时长。服务器结果与模型不同、断线换连接或外部变更时停止，旧局不伪造全抓。实服接受性尚待验。'}),configField('catcher.playTargetStage','自动闯关到第几关','number',{help:'0 不开闯关新局；只处理活动日已开放的关卡。'}),configField('catcher.playStars','每关目标星级','choice',{numeric:true,options:[[1,'1星'],[2,'2星'],[3,'3星']]}),
    configField('catcher.stage','指定扫荡关数','number',{help:'0 使用当前活动日已开放的最高三星关；指定关卡未三星时不替换目标。'}),configField('catcher.keepHooks','保留捞月钩','number'),configField('catcher.dailyLimit','每日闯关与扫荡耗钩上限','number',{help:'0 禁止；未知结果保留预留，不重复发。不会买钩。'}),
  ]},
  {id:'blind-box',title:'双节盲盒',category:'daily',fields:[
    configField('blindBox.enabled','处理盲盒开局、开盒与领奖','switch',{help:'已有未完成轮次优先续接，每轮最多打开一个未开盒位，不重复扣卡开局。'}),configField('blindBox.autoStart','无局时使用已有盲盒卡开局','switch'),configField('blindBox.claimReward','领取已达标积分奖励','switch'),
    configField('blindBox.keepCards','保留盲盒卡','number'),configField('blindBox.dailyStarts','每日新开局上限','number',{help:'0 不开新局；续接未完成轮次不重复扣卡。不买卡。'}),configField('blindBox.dailyActions','每日开局、开盒和领奖操作上限','number',{help:'0 禁止；未知结果先核实，不直接重发。'}),
  ]},
  {id:'ultra',title:'极限试炼',category:'daily',fields:[
    configField('ultra.enabled','执行词条挑战与领奖','switch'),configField('ultra.challenge','按已有阵容连续挑战','switch',{help:'默认关闭。只尝试严格高于历史积分的合法词条组合；相同阵容和养成状态不重复尝试。有限搜索，不承诺战力或胜率。'}),
    configField('ultra.oncePerDay','各难度每日最多挑战一轮','switch',{when:d=>d.ultra.challenge}),
    configField('ultra.normalSwap','普通难度允许强弱队前后排换人','switch',{help:'独立策略：按基础战力选弱队前排和强队后排各一人逐步交换，不保证胜率。先保存原队伍，换难度、关闭或停止后逐步恢复。'}),configField('ultra.hardBalance','困难难度允许平衡现有英雄队伍','switch',{help:'仅在我方平均英雄战力达到读取到的敌方平均时，按各队原人数、预设位置和职业重配现有活动英雄；保留海兽。先下阵再换队，防止重复占用。'}),configField('ultra.initializeEmpty','空队按游戏默认规则初始化','switch',{help:'默认关闭。只有活动全部空队时，复制已有主线队到首队并选最强未占用英雄建第二队；不抽取世界舰队或其他活动英雄。完整保存原空阵，结束后逐步清回原空阵；服务器拒绝恢复时保留日志等待核实。'}),
    configField('ultra.formationOrder','出战顺序策略','choice',{options:[['keep','保留游戏当前顺序'],['strongFirst','已有队伍按总战力从高到低排序']],help:'保留当前顺序或按总战力排序；换人另由上方独立开关控制。先保存原阵容，人工修改后让位。'}),configField('ultra.restoreFormation','每难度结束、关闭或停止时恢复原阵容','switch',{help:'仅在当前英雄、位置、预设和海兽仍与自动化版本完全一致时恢复。断线保留记录，下次先恢复。'}),configField('ultra.levels','参与难度','multi',{catalog:'ultraLevels'}),configField('ultra.claimReward','领取已达标积分奖励','switch'),configField('ultra.dailyLimit','每日极限试炼操作上限','number',{help:'0 禁止；每次挑战或批量领奖计一次。未知结果暂停，等待回读确认。默认使用游戏已有阵容；换人、困难重配和空队初始化须分别开启，逐步调阵也计操作额度。'}),
  ]},
  {id:'snap',title:'水世界牌',category:'daily',fields:[
    configField('snap.enabled','执行水世界牌对局','switch',{help:'默认关闭；每轮至多一步，已有对局优先。未知结果跨重启保留，不重复开局。'}),
    configField('welfareExtras.snapPass','领取水世界牌已达标战令奖励','switch',{help:'只领取本期已达标的免费或已购档位。'}),
    configField('snap.pve','续接人机对局','switch',{help:'按服务器棋盘、能量和放置限制，使用基础战力估值；不保证胜率或最优。已有草稿时让位。'}),configField('snap.pvp','匹配并续接真人对局','switch',{help:'仅在游戏匹配时段申请；已匹配对局交由游戏内置托管。'}),
    configField('snap.autoStart','无局时自动开人机局','switch'),configField('snap.rate','人机开局倍率','choice',{options:[['0','零消耗练习'],['1','消耗1张打牌券'],['max','保留线内最多10张，至少2张']]}),
    configField('snap.keepCards','保留打牌券','number'),configField('snap.dailyCards','每日打牌券上限','number',{help:'0 禁止耗券；不购买打牌券。'}),configField('snap.dailyStarts','每日开局与匹配申请上限','number',{help:'0 禁止新开局，零消耗练习也计数。'}),
    configField('snap.dailyActions','每日对局操作上限','number',{help:'0 禁止操作；开局、单回合、匹配申请及启用托管各计一次。'}),configField('snap.paidMatch','免费次数耗尽后允许钻石匹配','switch'),configField('snap.dailyPaidMatches','每日钻石匹配次数上限','number',{help:'0 禁止付费匹配；免费次数按本日首见剩余与本工具已发申请交叉核对，回涨时暂停。'}),configField('snap.dailyDiamondBudget','每日匹配钻石上限','number',{help:'0 禁止；同时受钻石总授权、总日限及保留线约束。'}),
  ]},

  {id:'appoint-activity',title:'活动委任',category:'heroes',fields:[
    configField('appoint.enabled','按活动切换委任优先级','switch',{help:'默认关闭。核对每日跨服比拼的海兽、装备、种田主题及周订单；重叠时按下方顺序择一。'}),
    configField('appoint.priority','活动预设优先顺序','dispatchOrder',{labels:{pet:'海兽培养主题',forge:'装备锻造主题',farm:'种田发育主题',weekOrder:'周订单'},wide:true}),
    configField('appoint.petEffects','海兽活动效果顺序','dispatchOrder',{wide:true,foldOrder:true}),
    configField('appoint.forgeEffects','装备活动效果顺序','dispatchOrder',{wide:true,foldOrder:true}),
    configField('appoint.farmEffects','种田活动效果顺序','dispatchOrder',{wide:true,foldOrder:true}),
    configField('appoint.weekOrderEffects','周订单效果顺序','dispatchOrder',{wide:true,foldOrder:true}),
    configField('appoint.assign','切换后按预设一键委任','switch',{help:'额外授权调整英雄归属；关闭时只改变优先顺序。原顺序与归属先保存，恢复时逐步回读。'}),
    configField('appoint.restore','活动结束、关闭或停止挂机时恢复','switch',{help:'只恢复本工具最后确认的委任；检测到人工差异或未知分配时让位并保留原快照，不强行覆盖。断线期间不能恢复，重连后核对。'}),
    configField('appoint.restoreOnGoal','目标达成后提前归还岗位','switch',{when:d=>d.appoint.restore,help:'周订单全部达标，或本场军备竞赛达到对应主题目标积分时，按原快照归还岗位。还有其他活动时，按活动优先顺序接续。'}),
    configField('appoint.dailyLimit','每日活动预设切换上限','number',{help:'0 禁止应用新预设；恢复原快照不占用此额度。'}),
  ]},
  {id:'expedition',title:'远征',category:'daily',fields:[
    configField('expedition.enabled','远征常驻总开关','switch',{help:'按下方开关挑战、扫荡和领奖，每轮最多一步，不购买资源。'}),
    configField('expedition.autoStart','自动挑战','switch',{help:'优先续接当前副本，目标为打完全部关卡。无进行中副本时自动选择可挑战的最高档。开启后不执行自动扫荡。'}),
    configField('expedition.heroIds','新远征参战英雄','multi',{when:expeditionChallengeEnabled,catalog:'heroes',empty:'使用游戏推荐英雄',
      help:'主备阵容合计符合开局人数时沿用主备阵容，否则优先使用手选名单。留空时按游戏推荐，使用第 1、2 支远征舰队当前编队中的英雄。推荐名单须达到人数要求并包含所选主备英雄，不满足时不自动开局。'}),
    configField('expedition.presetIds','远征主备阵容','expeditionLineups',{when:expeditionChallengeEnabled,wide:true,help:'按主力、后备顺序选择全员存活的队伍。都无法出战时暂停推进。'}),
    configField('expedition.buffIds','增益优先级','multi',{when:expeditionChallengeEnabled,catalog:'expeditionBuffs',ordered:true,empty:'按服务器候选顺序',help:'按所选顺序优先采用本次提供且未满层的增益。'}),
    configField('expedition.oncePerDay','各远征副本每日最多推进一轮','switch',{when:expeditionChallengeEnabled}),
    configField('expedition.minTeamHpPercent','英雄最低血线','number',{when:expeditionChallengeEnabled,unit:'%',help:'按出战英雄各自的剩余血量百分比取平均，低于设定值就停止推进。0 不启用血线保护。'}),
    configField('expedition.stopOnHeroDeath','英雄阵亡后停手','switch',{when:expeditionChallengeEnabled,help:'开启后，单局有上阵英雄阵亡就停止本期推关，不自动换后备继续打。不会挡住已达标的领奖。'}),
    configField('expedition.maxFailures','同一阵容与战力每关最多失败','number',{when:expeditionChallengeEnabled}),
    configField('expedition.sweep','自动扫荡','switch',{help:'仅在自动挑战关闭、没有进行中远征时，扫荡服务器确认已通关的最高级副本。'}),
    configField('expedition.claimReward','领取已通关最终奖励','switch'),
    configField('expedition.claimPass','领取远征战令奖励','switch',{help:'领取积分已达标的免费奖励和已经解锁的付费奖励。'}),
  ]},
  {id:'chip-mine',title:'硅矿采集',category:'world',fields:[
    configField('chipMine.enabled','硅矿自动任务总开关','switch',{help:'默认只向选中矿区空位派遣。矿战和角色ID追踪另有独立授权；未知派遣保留舰队与预算。'}),
    configField('chipMine.fleetIds','允许参与舰队','multi',{catalog:'expeditionFleets'}),
    configField('chipMine.fleetMineQuality','逐队选矿范围','fleetChoices',{fleets:'chipMine.fleetIds',wide:true,multiple:true,
      options:[['inherit','按指定矿区'],['3','初等矿'],['4','中等矿'],['5','高等矿']],
      help:'默认按指定矿区。可以同时勾选多个矿级，清空则暂停该队选矿。仍按最低矿区品质和派遣预算筛选。'}),
    configField('chipMine.gridIds','指定矿区优先顺序','multi',{catalog:'chipMineAreas',ordered:true,wide:true,empty:'选择矿区',
      when:d=>d.chipMine.fleetIds.some(id=>(d.chipMine.fleetMineQuality[id] ?? 'inherit') === 'inherit'),
      help:'展开后按矿级和地图位置选矿。上移或下移调整优先顺序，使用「按指定矿区」的舰队按此顺序检查。'}),
    configField('chipMine.fleetModes','逐队采矿策略','fleetChoices',{fleets:'chipMine.fleetIds',wide:true,
      options:[['inherit','沿用全局'],['empty','只采空位'],['occupy','抢占矿位'],['chase','追踪名单']],
      help:'每支舰队按对应的抢占或追踪开关、矿区、战力、保护名单及预算行动。'}),
    configField('chipMine.fleetReturnModes','逐队撤回策略','fleetChoices',{fleets:'chipMine.fleetIds',wide:true,
      options:[['inherit','沿用全局'],['never','持续采集'],['afterReward','首次产奖后撤回'],['onTarget','发现追踪目标时撤回']],
      help:'撤回需先开启下方撤回开关，并且本舰已产奖。发现目标时才撤回的舰队会保留后续用油、次数和目标，返港后重新核对。'}),
    configField('chipMine.recallForPriority','高优先级任务需要时撤回','switch',{help:'按舰队调度顺序，只在更高优先级任务确认需要本队时撤回。仅在设置中勾选舰队不算实际需求。'}),
    configField('chipMine.checkWindowEnabled','限定硅矿时段','switch',{help:'时段外不派遣、抢占或追踪，并撤回正在采矿的本人舰队。只读查询不受影响。'}),
    configField('chipMine.checkWindows','硅矿时段（北京时间）','names',{when:d=>d.chipMine.checkWindowEnabled,placeholder:'08:00-10:00\n22:00-01:00',help:'每行一个时段，最多 12 个。支持跨午夜，起止相同表示全天。'}),
    configField('chipMine.occupy','允许抢占矿位','switch',{help:'开启后，能核实的名单目标优先于采空位。名单留空时优先采空位。本盟始终不抢占。'}),
    configField('chipMine.occupyWindows','自动抢占时段（北京时间）','names',{
      fallback:d=>{
        const hm=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
        return [hm(d.chipMine.occupyStartMinute??1260)+'-'+hm(d.chipMine.occupyEndMinute??1200)];
      },
      placeholder:'21:00-20:00\n08:00-10:00',
      help:'每行一个时段，最多 12 个。可跨午夜，起止相同为全天。默认 21:00-20:00，留空沿用原起止时间。仅限制自动抢占，还须在全局硅矿时段内。'}),
    configField('chipMine.attackPlayerNames','抢占玩家名称（可选）','names',{help:'每行填写一个其他联盟玩家的完整昵称。填写时只匹配这些昵称，仍校验矿级、战力和本盟保护。'}),
    configField('chipMine.chase','按玩家名称追踪指定目标','switch',{help:'默认关闭，在所选矿区范围和时段内优先追踪；目标不在可唯一关联快照中时等待，不扩展到其他人。进攻瞬间矿位可能换人；战报对手不匹配则暂停。'}),configField('chipMine.chasePlayerNames','追踪玩家名称优先顺序','names',{help:'每行一个完整名称，按填写顺序追踪。同名或无法核实身份时等待，空名单沿用原来保存的 ID。'}),configField('chipMine.protectedPlayerNames','禁止攻击的玩家名称','names',{help:'每行一个完整名称。该名称的同名玩家均受保护，已有 ID 保护名单也会生效。'}),
    configField('chipMine.protectedGuildIndices','额外保护联盟','multi',{catalog:'chipMineProtectionGuilds',empty:'选择联盟',
      help:'可按名称或编号搜索。抢占和追踪会跳过已选联盟。本盟默认保护，不需选择。未同步名称的旧编号仍保留。'}),
    configField('chipMine.attackMinQuality','矿战最低品质','choice',{numeric:true,options:[[4,'中级'],[5,'高级']],help:'不对低级矿主动抢占。'}),configField('chipMine.minPowerPercent','矿战最低战力比例','number',{unit:'%'}),configField('chipMine.dailyAttackLimit','每日矿战尝试上限','number',{help:'0 禁止。还需满足服务器全矿区共用的抢占次数，以及本地派遣和汽油预算。'}),
    configField('chipMine.perTargetFailureLimit','每日同一对手失败上限','number',{help:'0 禁止矿战。追踪按对手累计失败；普通抢占按对手和矿位判定，当日在原矿位确认战败后跳过。'}),
    configField('chipMine.perFleetFailureLimit','每日每舰失败上限','number',{help:'达到上限的舰队当日停止矿战，由仍符合条件的舰队接续。'}),
    configField('chipMine.chaseCheckEverySeconds','追踪时自动检查间隔','number',{unit:'秒'}),configField('chipMine.chaseWindowEnabled','限制追踪执行时段','switch'),configField('chipMine.chaseStartMinute','追踪开始分钟（北京时间）','number'),configField('chipMine.chaseEndMinute','追踪结束分钟（北京时间）','number'),
    configField('chipMine.chasePlayerIds','指定追踪角色','players',{worldPlayers:true,when:d=>d.chipMine.chase,help:'当已填写追踪昵称时，原昵称规则继续生效。留空昵称可按选中 ID 的顺序追踪。'}),
    configField('chipMine.protectedPlayerIds','指定保护角色','players',{worldPlayers:true}),
    configField('chipMine.checkEverySeconds','采矿自动检查间隔','number',{unit:'秒',help:'15至3600，默认600；预览按钮仍实时读取，不改变其他世界任务频率。'}),
    configField('chipMine.minQuality','最低矿区品质','choice',{numeric:true,options:[[3,'低级'],[4,'中级'],[5,'高级']]}),
    configField('chipMine.minDurabilityPercent','最低耐久比例','number',{unit:'%'}),configField('chipMine.petrolReserve','汽油保留量','number'),
    configField('chipMine.dailyPetrolLimit','每日采矿及矿战汽油上限','number',{help:'0 禁止新派遣，其他任务的未决汽油也扣除。'}),configField('chipMine.dailyDispatchLimit','每日采矿及矿战派遣上限','number',{help:'0 禁止新派遣。'}),
    configField('chipMine.recall','达到本人采矿目标后撤回','switch',{help:'独立授权撤回所选本人舰队，不影响其他驻守舰队。'}),configField('chipMine.recallAfterRewards','本舰累计奖励次数后撤回','number'),
  ]},
  {id:'limited-boss',title:'远古邪龟入侵',category:'daily',fields:[
    configField('limitedBoss.enabled','限时入侵首领自动派遣','switch',{help:'默认关闭；默认按成就或血量每场每舰至多一次；反复攻打需另设每场/每舰和每日预算，不抢占其他任务。'}),configField('limitedBoss.fleetIds','允许参与舰队','multi',{catalog:'expeditionFleets'}),
    configField('limitedBoss.mode','派遣策略','choice',{options:[['achievement','按本期参与目标'],['lastStrike','按剩余血量派遣'],['repeat','预算内反复攻打']]}),configField('limitedBoss.targetParticipations','本期参与次数目标','number',{help:'1至5，以服务器参与次数为准；不保证成就或战果。'}),
    configField('limitedBoss.perSceneLimit','反复模式每场总派遣上限','number',{help:'0 禁止；请求已发即预留，未知不视为失败重发。'}),configField('limitedBoss.perFleetSceneLimit','反复模式每舰每场上限','number',{help:'0 禁止；舰队返航并核销上一任务后才可再派。其他模式每场每舰最多一次。'}),
    configField('limitedBoss.predeploy','开战前预部署到最近本盟城市','switch',{help:'只移动所选空闲舰队，以实时归属筛选本盟城市并按地图距离选点；使用实际行军费用，计入入侵首领每日派遣/用油上限。不提前发起BOSS战。'}),
    configField('limitedBoss.deployBeforeMinutes','开始前预部署时间','number',{unit:'分钟'}),configField('limitedBoss.lastHpPercent','尾刀模式血量不高于','number',{unit:'%',help:'决定尾刀派遣和独立尾刀加速的血量阈值，不保证最终一击；加速另须单独授权。'}),
    configField('limitedBoss.recallMines','活动前从硅矿召回所选舰队','switch',{help:'只在预部署窗口内撤回已获得至少一次采矿奖励的本人所选舰队；不撤其他任务。'}),
    configField('limitedBoss.speed','定时去程加速','switch',{help:'达到本场设定的开始时间后，用钻石加速已确认派往首领的所选舰队。'}),
    configField('limitedBoss.speedAfterMinutes','去程加速开始时间','number',{unit:'分钟',when:d=>d.limitedBoss.speed}),
    configField('limitedBoss.tailSpeed','尾刀去程加速','switch',{help:'达到上方血量阈值时，加速已确认派往本场首领的所选舰队。'}),
    configField('limitedBoss.speedTargetSeconds','去程保留秒数','number',{unit:'秒',when:d=>d.limitedBoss.speed||d.limitedBoss.tailSpeed,help:'定时与尾刀去程共用。剩余时间达到此值时停止加速。0 表示可以加速到抵达。'}),
    configField('limitedBoss.returnSpeedUp','回程加速','switch',{help:'用钻石加速已确认从首领位置返回原出发点的所选舰队。'}),
    configField('limitedBoss.returnTargetSeconds','回程保留秒数','number',{unit:'秒',when:d=>d.limitedBoss.returnSpeedUp,help:'回程剩余时间达到此值时停止加速。0 表示可以加速到抵达。'}),
    configField('limitedBoss.speedDailyLimit','每日行军加速次数上限','number',{help:'去程与回程合计。0 禁止。每次按游戏固定钻石费用预留，结果待确认时暂停本模块新增动作。'}),
    configField('limitedBoss.dailyDiamondBudget','每日入侵首领加速钻石上限','number',{help:'去程与回程共用。0 禁止，同时受全局钻石开关、日限与保留量限制。'}),
    configField('limitedBoss.minDurabilityPercent','最低耐久比例','number',{unit:'%'}),configField('limitedBoss.petrolReserve','汽油保留量','number'),configField('limitedBoss.dailyPetrolLimit','每日入侵首领汽油上限','number',{help:'0 禁止新派遣。'}),configField('limitedBoss.dailyDispatchLimit','每日派遣上限','number',{help:'0 禁止新派遣。'}),configField('limitedBoss.claimRewards','领取已达标参与奖励','switch'),
  ]},
  {id:'hero-extra',title:'英雄专项养成',category:'heroes',fields:[
    configField('heroExtra.enabled','专项养成总开关','switch',{help:'默认关闭；只处理明确选中的英雄。与已有等级、升星和普通技能升级分别控制，不换装。'}),
    configField('heroExtra.skillAdvance','允许技能进阶','switch'),configField('heroExtra.skillTarget','技能进阶目标档数','number',{help:'0 不进阶；普通一技能达到5级、赛季允许后才执行。'}),
    configField('heroExtra.exclusiveLevel','允许专武激活与升级','switch'),configField('heroExtra.exclusiveLevelTarget','专武目标等级','number'),
    configField('heroExtra.exclusiveStar','允许专武升星','switch'),configField('heroExtra.exclusiveStarTarget','专武目标星数','number',{help:'只消耗已有专属英雄碎片，不用万能碎片；额外保留下一次英雄升星所需碎片。'}),
    configField('heroExtra.equipment','强化当前穿戴装备','switch'),configField('heroExtra.equipmentTarget','穿戴装备目标等级','number',{help:'0 不强化，不穿戴新装备；穿戴对象变化时重新核对。'}),
    configField('heroExtra.badge','强化指定英雄当前佩戴徽章','switch',{help:'徽章是英雄佩戴物，与全局藏品养成分开。只用已有徽章经验和金币；不分解、换装或升星徽章。'}),configField('heroExtra.badgeTarget','佩戴徽章目标等级','number',{help:'0 不强化；逐级执行并受每件徽章的星级等级上限限制。'}),configField('heroExtra.keepBadgeExp','保留徽章经验','number'),configField('heroExtra.keepBadgeGold','徽章强化后保留金币','number'),configField('heroExtra.badgeDailyGoldLimit','每日徽章强化金币上限','number',{help:'0 禁止有金币费用的强化；已发未知结果保留用量，且与既有金币扣款屏障共享。'}),
    configField('heroExtra.keepMaterials','每种养成材料保留','number'),configField('heroExtra.keepFragments','专属英雄碎片保留','number'),configField('heroExtra.dailyLimit','每日专项养成操作上限','number',{unit:'次',help:'0 禁止；每轮最多一次，未知操作保留次数。'}),
  ]},
  {id:'guild-recruit',title:'联盟自助募兵',category:'daily',fields:[
    configField('guildRecruit.enabled','自动提交募兵订单','switch',{help:'按选城规则向本盟城市交料，只使用库存材料。'}),
    configField('guildRecruit.cityRefs','募兵城市','multi',{catalog:'cityTargets',empty:'使用游戏推荐城市',
      help:'留空使用游戏推荐的本盟城市，最多三座。选中后以已选城市为准。'}),
    configField('guildRecruit.selectionMode','募兵选择规则','choice',{options:[['cycle','循环'],['lowest','最低']],
      help:'循环按当日完成次数轮换，已选城市按勾选顺序排列。最低选实时驻军数最少的城市，兵数相同时按候选顺序。'}),
    configField('guildRecruit.keepStock','每种材料保留量','number'),configField('guildRecruit.dailyLimit','每天募兵总上限','number',{unit:'次',help:'0 禁止，服务器已经完成的募兵也计入；按实际赛季等级上限取更小值。'}),
    configField('guildRecruit.blockedMaterials','禁止消耗材料','multi',{catalog:'guildRecruitMaterials'}),
  ]},
  {id:'guild-tech',title:'联盟科技',category:'daily',fields:[
    configField('guildTech.enabled','自动研究所选科技','switch'),
    configField('guildTech.targets','研究优先级与目标等级','crops',{catalog:'guildTechnologies',subject:'科技',unit:'级',wide:true,
      help:'拖动把手调整顺序，也可聚焦把手后按上下方向键。进度显示当前等级与本阶段上限。每轮研究首项符合条件的科技一级，前置科技须单独加入清单。'}),
    configField('guildTech.keepPoints','自动研究保留科技点','number',{unit:'点'}),
    configField('guildTech.keepTitlePoints','自动研究保留职级科技点','number',{unit:'点'}),
  ]},
  {id:'guild-fort',title:'联盟工事捐料',category:'daily',fields:[
    configField('guildFort.enabled','自动向本盟在建工事捐料','switch',{help:'只捐库存，不开自选包、不购买材料，不创建、拆除或完成工事。'}),
    configField('guildFort.cityRefs','允许捐料城市','multi',{catalog:'cityTargets'}),configField('guildFort.materials','允许捐献材料','multi',{catalog:'guildFortMaterials',help:'必须明确选择；每笔重新核对缺口。'}),
    configField('guildFort.preferCompletable','优先凑齐一座','switch',{help:'库存扣除保留量后，优先捐给本轮额度内能补齐全部材料、剩余缺口较小的工事。其余按城市原顺序分配。'}),
    configField('guildFort.keepStock','每种材料保留量','number'),configField('guildFort.perRoundLimit','每轮最多捐料','number',{unit:'件'}),configField('guildFort.dailyLimit','每日捐料总上限','number',{unit:'件',help:'0 禁止，游戏记录的已捐材料和未决量都计入。'}),
  ]},
  {id:'mainline-auto',title:'主线推关',category:'daily',fields:[
    configField('mainlineAuto.enabled','随挂机每轮挑战一次','switch'),
    configField('mainlineAuto.oncePerDay','每日最多一轮自动推进','switch',{help:'有挑战发送后才计入一轮，重开挂机也沿用今日记录。按北京时间零点换日。'}),
    configField('lineups.mainlinePresetIds','挂机挑战阵容','mainlineLineups',{help:'可勾选多套，未选择时使用当前游戏阵容。每轮只挑战一次，优先试同一关失败次数少的阵容，挑战后恢复原阵容。'}),
    configField('mainlineAuto.maxFailures','同一关每套阵容战败上限','number',{unit:'次',help:'同一关的阵容均达到上限才停止。通关后次数清零，挂机断线恢复会保留。战果未确认时不换阵补打。'}),
  ]},
  {id:'trial-auto',title:'试炼推关',category:'daily',fields:[
    configField('trialAuto.oncePerDay','各副本每日最多一轮自动推进','switch',{help:'三个副本各自记轮次。一次推进可包含多关，重开挂机沿用今日记录。'}),
    configField('trialAuto.targets','副本设定','trialSettings',{wide:true,help:'-1 关闭，0 不设目标关数，正数达到该关后停止。可勾选多套阵容，未选用当前阵容；仍遵守失败上限、每日次数和游戏开放条件。'}),
    configField('trialAuto.maxFailures','同一战力每关最多失败','number',{unit:'次',help:'失败上限跨重启保留，达到后等待英雄战力变化；未知结果先停下核实。'}),
    configField('trialAuto.dailyLimit','每日推关尝试上限','number',{unit:'次',help:'0 禁止新增挑战；战败和未知结果均计入尝试。'}),
  ]},
  {id:'league-battle',title:'跨服积分赛',category:'daily',fields:[
    configField('leagueBattle.enabled','自动挑战积分赛对手','switch',{help:'独立于竞技场；只使用已有挑战券，不购买券或付费刷新。每轮最多挑战一人。'}),
    configField('leagueBattle.autoOrder','按对手分队战力临场换位','switch',{parent:'leagueBattle.enabled',help:'默认关闭。临时调整出战队序，挑战结束后回读并恢复原队序。分队战力未同步时等待。'}),
    configField('schedule.leagueCollect','领取积分赛累计收集'),
    configField('schedule.leaguePassRewards','领取已达标积分赛战令'),
    configField('leagueBattle.keepPoints','保留挑战券','number',{unit:'张'}),configField('leagueBattle.dailyLimit','每日挑战上限','number',{unit:'次',help:'0 禁止；已发送结果未明也占用次数。'}),
    configField('leagueBattle.minPowerPercent','我方战力至少达到对手的','number',{unit:'%',help:'120 表示我方至少为对手1.2倍，不保证获胜；缺少战力或编队时等待。'}),
    configField('leagueBattle.allowAboveCapTie','允许超出总战力筛选线争平','switch',{help:'默认关闭。范围内无法出战且已无可用免费刷新时，才比较超线对手；分队战力须确认，2 队至少 1 路占优、3 队至少 2 路占优。临场换位仍由对应开关授权。'}),
    configField('leagueBattle.freeRefresh','无合适对手时使用免费刷新','switch',{help:'仅服务器刷新计数不超过免费档时使用；不会转为消耗钻石刷新。'}),
    configField('leagueBattle.refreshDailyLimit','每日免费刷新上限','number',{unit:'次',help:'0 禁止刷新。'}),
  ]},
  {id:'homeland',title:'家园',category:'base',fields:[
    configField('homeland.enabled','家园总开关','switch',{help:'开启基地执行后，按下方已授权的动作运行。'}),
    configField('homeland.freeStamina','领取每日免费工坊体力','switch'),
    configField('homeland.freeBox','领取免费工坊宝箱','switch',{help:'只在游戏回包确认免费且有可领次数时领取。'}),
    configField('homeland.submitOrders','自动完成工坊订单','switch',{help:'先处理限时订单。备料按下方已开启的选项逐步执行，棋子齐备后提交。'}),
    configField('homeland.takeWarehouse','允许从仓库取出棋子','switch',{help:'用于订单备料和满盘满仓时的余料合成。'}),
    configField('homeland.mergeOrders','自动合成棋子','switch',{help:'按订单合成，也会用可用配对棋子解锁带网格。棋盘和仓库都满且订单无法推进时，合并余料腾位。保留订单成品及所需原料，每步回读确认。'}),
    configField('homeland.produceOrders','按订单生产原料','switch',{help:'确认现有棋子凑不齐时，从可用生产器逐件补料，每次按真实产物重新规划。'}),
    configField('homeland.buildProducers','按订单合成生产器','switch',{help:'缺少合适的生产器时，只沿需要的制造链备料，保留已使用的有限次数生产器。'}),
    configField('homeland.keepStamina','保留工坊体力','number',{unit:'点'}),
    configField('homeland.dailyStaminaLimit','每日生产体力上限','number',{unit:'点',help:'0 禁止消耗工坊体力。手动和挂机共用额度。'}),
    configField('homeland.warehouseBuffer','使用仓库中转腾位','switch',{help:'需同时允许取料和合成。只暂存普通棋子，并预先校验棋盘和仓库空位。',
      when:d=>d.homeland.takeWarehouse&&d.homeland.mergeOrders}),
    configField('homeland.useSupplies','整理并领取资源补给','switch',{help:'逐件取出奖励、打开免费补给，合并并领取体力瓶和家园币棋子。'}),
    configField('homeland.unlockFloors','自动开放楼层','switch'),
    configField('homeland.clean','自动打扫楼层','switch'),
    configField('homeland.settleHeroes','自动入住英雄','switch',{help:'优先安排高战力的未入住英雄，填补已打扫楼层的空余名额。'}),
    configField('homeland.decorate','自动装扮','switch',{help:'只在已打扫楼层的空位摆放闲置家具，并核对装扮容量。'}),
    configField('homeland.buyDecorations','允许使用家园币购买装扮','switch',{help:'没有可摆放的闲置家具时，核对实时价格、购买次数、家园币保留量和每日预算，逐件购买。'}),
    configField('homeland.tech','自动升级科技','switch'),
    configField('homeland.targetTech','目标科技等级','number',{unit:'级'}),
    configField('homeland.upgrade','自动升级家园','switch'),
    configField('homeland.targetLevel','目标家园等级','number',{unit:'级'}),
    configField('homeland.coinPriority','家园币使用与升级顺序','dispatchOrder',{wide:true,appendMissing:['buyDecorations'],
      labels:{clean:'打扫楼层',tech:'科技升级',upgrade:'家园升级',buyDecorations:'购买家具'},
      help:'从上到下选择已启用且满足条件的动作。打扫、科技和购买家具扣家园币；家园升级仅核对累计消费等条件，不额外扣币。不改变领奖、补给、订单和腾位的优先顺序。'}),
    configField('homeland.dailyCoinLimit','每日家园币预算','number',{unit:'币',help:'0 表示不限。手动和挂机共用打扫、科技升级和购买家具的预算。'}),
    configField('homeland.keepCoins','保留家园币','number',{unit:'币'}),
    configField('homeland.checkEverySeconds','检查间隔','number',{unit:'秒',help:'无可执行动作或达到本轮上限后按此间隔检查。短批确认后可在下一秒接续。'}),
    configField('homeland.maxActions','每轮动作上限','number',{unit:'项'}),
  ]},
  {id:'pet-room',title:'海兽战备室',category:'base',fields:[
    configField('petRoom.enabled','按战备室目标养成','switch',{help:'按各战备室分别设置的目标等级和阶数养成在岗海兽。'}),
    configField('petRoom.level','允许升级海兽','switch',{help:'使用海兽经验升级在岗海兽，达到该战备室的目标等级后停止。'}),
    configField('petRoom.levelMode','升级策略','choice',{options:[['rooms','按战备室目标'],['group','集体升至 30、65、100 级']]}),
    configField('petRoom.levels','各战备室目标等级','crops',{catalog:'petRooms',subject:'战备室',unit:'级',wide:true,when:d=>d.petRoom.levelMode==='rooms',help:'目标填 0 或未添加，均不自动升级该战备室的海兽。'}),
    configField('petRoom.levelUids','海兽升级名单','multi',{catalog:'ownedPetLevels',wide:true,when:d=>d.petRoom.levelMode==='group',empty:'选择海兽',help:'每档先升级已值守且等级最低的成员，全组达标后进下一档。名单中的海兽会受到放生保护。'}),
    configField('petRoom.keepExp','保留海兽经验','number'),
    configField('petRoom.advance','允许投喂与进阶','switch',{help:'按各战备室的目标阶数投喂进阶材料并进阶，达到目标后停止。'}),
    configField('petRoom.grades','各战备室目标阶数','crops',{catalog:'petRooms',subject:'战备室',unit:'阶',wide:true,help:'目标填 0 或未添加，均不为该战备室投喂进阶材料，也不自动进阶。'}),
    configField('petRoom.keepMaterials','进阶材料每种保留','number'),
    configField('petRoom.dailyLimit','每天养成操作上限','number',{unit:'次',help:'0 不新增操作；升级、投喂和进阶每次各计一次，未知结果保留次数。'}),
  ]},
  {id:'guild-mutual',title:'联盟互助',category:'daily',fields:[
    configField('guildMutualOnce.memberId','盟友','players',{single:true}),
    configField('guildMutualOnce.itemId','互赠物品','aidMaterial',{catalog:'guildAidMaterials'}),
    configField('guildMutualOnce.giftCount','本次赠送数量','number',{unit:'件',help:'0 不赠送。实际赠送还受今日剩余额度和库存限制。'}),
    configField('guildMutualOnce.claimCount','本次领取数量','number',{unit:'件',help:'0 跳过求助和领取。按本次尚缺的数量补发求助。游戏一次领取整批物品，超出剩余数量或混有其他物品时会停止。'}),
    configField('guildMutualOnce.publishMode','求助发起方式','choice',{options:[['full','一次性发起'],['batch','分批发起']],help:'手动单次和常驻单一都使用这里的数量与发起方式。一次性发起只计算启动时可发的数量，逐条确认。'}),
    configField('guildMutualOnce.batchSize','每批发起条数','number',{unit:'条',when:d=>d.guildMutualOnce.publishMode==='batch',help:'上一批已领完或已失效，经核对后才继续发下一批。'}),
    configField('guildMutualOnce.scanSeconds','高频扫描间隔','number',{unit:'秒',help:'手动发起或被动触发后的等待检查间隔。'}),
    configField('guildMutualOnce.timeoutMinutes','高频扫描超时','number',{unit:'分钟',help:'从本次任务启动计时，超时停止扫描并保留已完成和待确认记录。'}),
    configField('guildMutual.enabled','挂机时持续检查互助','switch',{help:'单次互助运行时，常驻任务等待。每日求助次数以游戏计数为准。'}),
    configField('guildMutual.automationMode','常驻互助模式','choice',{options:[['single','单一互助'],['mixed','混合互助']],help:'单一与一位指定盟友互赠，沿用上方单次的盟友、物品和数量。混合用于多位盟友按挂机周期互助。'}),
    configField('guildMutual.singleTrigger','单一触发方式','choice',{options:[['active','定时主动'],['passive','被动响应']],when:d=>!guildMutualMixed(d),help:'被动在挂机轮次检测指定盟友的同物品新求助，触发后按上方高频设置运行。'}),
    configField('guildMutual.singleStartMinute','主动发起时间','time',{when:d=>!guildMutualMixed(d)&&d.guildMutual.singleTrigger==='active',help:'按北京时间在设定分钟启动当日互赠。暂停、离线或排队错过后等待次日。'}),
    configField('guildMutual.mutualMode','混合选材策略','choice',{options:[['custom','自定义'],['exchange','刷贡献互助']],when:guildMutualMixed,help:'刷贡献互助自动选材。S1～S2 用橡胶圈，S3 用珍珠胸针，S4 起用灭火器。赠送仍遵守禁止名单和库存保留。'}),
    configField('guildMutual.giftEnabled','自动赠送','switch',{when:guildMutualMixed,help:'按盟友、物品和库存条件响应求助。'}),
    configField('guildMutual.target','每日赠送上限','number',{when:d=>guildMutualMixed(d)&&d.guildMutual.mode==='all',unit:'次',help:'0 表示不限，仍遵守游戏上限。今日已赠和仍占用额度的赠送都计入上限。'}),
    configField('guildMutual.allowedItems','允许赠送物品','multi',{catalog:'guildAidMaterials',empty:'未选择，不限可互助物品',when:guildMutualCustom}),
    configField('guildMutual.blockedItems','禁止赠送物品','multi',{when:guildMutualMixed,catalog:'guildAidMaterials',empty:'未选择，无额外禁用物品'}),
    configField('guildMutual.keepStock','赠送后每种库存保留量','number',{when:guildMutualMixed,unit:'件'}),
    configField('guildMutual.mode','赠送对象','choice',{when:guildMutualMixed,options:[['all','本盟成员'],['selected','指定盟友']]}),
    configField('guildMutual.memberIds','指定盟友','players',{when:d=>guildMutualMixed(d)&&d.guildMutual.mode==='selected',help:'自动赠送仅处理所选盟友，优先补足当日赠送进度较少的盟友。'}),
    configField('guildMutual.memberGiftLimits','逐盟友每日赠送上限','memberGiftLimits',{wide:true,when:d=>guildMutualMixed(d)&&d.guildMutual.mode==='selected'&&d.guildMutual.memberIds.length>0,help:'填 0 不单独限制该盟友。留空沿用原额度，选多位时按游戏每日求助上限自动均分。当天手动赠送和待确认赠送都占用该盟友额度。'}),
    configField('guildMutual.blockedMemberIds','禁止赠送对象','players',{when:guildMutualMixed,help:'禁止名单优先于指定名单，按完整角色 ID 匹配。'}),
    configField('guildMutual.nameIncludes','昵称包含任一关键词','names',{when:guildMutualMixed,help:'留空不限，关键词匹配忽略大小写。'}),
    configField('guildMutual.nameExcludes','昵称排除关键词','names',{when:guildMutualMixed}),
    configField('guildMutual.askEnabled','自动发起求助','switch',{when:guildMutualMixed,help:'每轮先收、再送，最后按所选方式发起求助。'}),
    configField('guildMutual.askPublishMode','求助发起方式','choice',{options:[['single','每次 1 条'],['full','一次性发起']],when:guildMutualMixed,help:'每次 1 条时，同物品仍有有效求助就等待。一次性发起会逐条核对并补到当日目标，遇到未确认即停止。'}),
    configField('guildMutual.askTarget','每日求助上限','number',{when:guildMutualMixed,unit:'次',help:'包含游戏内已发起的求助。0 表示不限，仍遵守游戏上限。'}),
    configField('guildMutual.askItems','主动求助物品','multi',{catalog:'guildAidMaterials',empty:'未选择，优先约定物品',when:guildMutualCustom,help:'按选择顺序补发当前可求助的物品。留空时沿用允许赠送物品，再按已确认的订单缺料选择。'}),
    configField('guildMutual.claimEnabled','自动领取','switch',{when:guildMutualMixed,help:'每轮先领取已收到的个人求助材料，再检查赠送和求助。'}),
  ]},
  {id:'reconnect',title:'连接恢复',category:'general',fields:[
    configField('loop.everySeconds','托管每轮间隔','number',{unit:'秒',help:'从上一轮结束起计算。托管中保存也会更新下一轮的等待时间。'}),
    configField('loop.unavailableCheckMinutes','未开放复查间隔（分钟）','number',{help:'确认功能或活动未开放后，按此间隔复查。服务器给出的开场时间更早时，开场后即可检查。'}),
    configField('reconnect.enabled','断线自动恢复','switch',{help:'当前账号处于托管中时，允许在连接中断后自动重试。'}),
    configField('reconnect.intervalSeconds','基础重连间隔','number',{unit:'秒',help:'首次重连使用此等待时间。失败后等待时间逐次加倍。'}),
    configField('reconnect.jitterSeconds','间隔抖动','number',{unit:'秒',help:'正数表示在等待时间上下浮动指定秒数。0 关闭抖动，-1 使用自动抖动（0–5%）。'}),
    configField('reconnect.windowEnabled','指定时段独立等待','switch'),
    configField('reconnect.startMinute','时段开始','time',{when:d=>d.reconnect.windowEnabled}),
    configField('reconnect.endMinute','时段结束','time',{when:d=>d.reconnect.windowEnabled,help:'按北京时间判断，支持跨午夜。开始与结束相同表示全天。'}),
    configField('reconnect.windowIntervalSeconds','时段内等待','number',{unit:'秒',when:d=>d.reconnect.windowEnabled,help:'在该时段安排重试时，使用此值作为退避的起始间隔。'}),
    configField('reconnect.maxAttempts','最多重连尝试','number',{unit:'次'}),
    configField('reconnect.reclaimAfterKick','被顶号后自动重连','switch',{help:'开启断线自动恢复后生效。重新登录可能顶掉当前游戏连接。'}),
  ]},
  {id:'tournament',title:'擂台赛',category:'daily',fields:[
    configField('schedule.tournamentDailyGift','擂台赛每日礼包','switch',{help:'仅在已同步的正赛至公示阶段领取；未知记录当日不重发。'}),
  ]},
  {id:'season-chest',title:'赛季奖励',category:'daily',fields:[
    configField('schedule.seasonChest','赛季奖励总开关'),
    configField('seasonRewards.claimGoals','领取赛季目标奖励','switch',{help:'领取已达标的个人目标及全服或联盟目标奖励。'}),
    configField('seasonRewards.openChests','自动开启赛季宝箱','switch',{help:'按本箱要求的三把钥匙扣减，重复钥匙按实际数量算。每轮最多开 5 箱。'}),
    configField('seasonRewards.exchangeKeys','自动交换钥匙','switch',{help:'按当前宝箱缺少的钥匙优先响应盟友，找不到合适挂单时自动发起一笔。已完成的本人交换会自动领取。'}),
    configField('seasonRewards.keepKeys','每种换出钥匙保留量','number',{unit:'把',parent:'seasonRewards.exchangeKeys',help:'响应和发起都遵守此下限，并优先留足本箱所需的钥匙。'}),
    configField('seasonRewards.composeEquipment','兑换超凡装备洗刷皂','switch'),
    configField('seasonRewards.composePet','兑换超凡海兽洗刷皂','switch'),
    configField('seasonRewards.keepGears','精密齿轮保留量','number',{unit:'个',help:'兑换同时核对同类传说洗刷皂。两种都可换时，按可用齿轮分别安排。'}),
  ]},
  {id:'shop-rewards',title:'商城奖励',category:'daily',keepControlFields:true,fields:[
    configField('welfareExtras.passStage','领取商城闯关达标奖励','switch',{help:'领取已通关档的免费奖励及已购奖励，与「每日任务与福利」共用补充福利总开关和每日上限。上限为 0 时不设额外限制。'}),
  ]},
  {id:'military-week',title:'军备竞赛',category:'daily',fields:[
    configField('schedule.armsRaceRewards','达标奖励与免费补给','switch',{help:'按本人积分、房间等级与当日主题领取奖励。补给只领免费礼包。'}),
    configField('military.enabled','自动计分','switch',{help:'需开启挂机页的「军备竞赛总开关」。当前主题也开启且未达标时，沿用对应模块的明细配置，按本页的授权计分。'}),
    ...militaryThemes.flatMap(([key,label,authorizations,themeHelp,configLinks]) => {
      const path = 'military.' + key;
      const when = draft => draft.military.enabled && draft.military[key];
      return [
        configField(path,label,'switch',{when:d=>d.military.enabled,help:themeHelp,configLinks}),
        configField(path + 'Score','目标积分','number',{when,unit:'分',
          help:'0 表示以同一场次最高奖励档为目标。计分按服务端回读结算，单笔动作可能超过目标。'}),
        ...authorizations.map(suffix => {
          if (suffix === 'SpeedMode') return configField(path + suffix,'加速方式','choice',{when,
            options:farmSpeedOptions,help:'仍按主题的加速器和钻石授权执行。自动加速会催熟仍在生长的作物。'});
          let [title, help] = militaryAuthorizationLabels[suffix];
          if (key === 'order' && militaryAcceleration.includes(suffix)) {
            title = suffix === 'UseAccelerators' ? '工厂生产加速（加速器）' : '工厂生产加速（钻石）';
            help = '仅用于加速工厂的在产工单。' + help;
          }
          if (suffix === 'Universal' && key === 'pet') [title, help] = ['允许消耗万能基因', '按海兽自动培育所选物种和品质尝试补足。'];
          if (suffix === 'Universal' && key === 'forge') [title, help] = ['允许万能材料补足', '沿用装备自动锻造的普通材料与万能材料保留量。'];
          return configField(path + suffix,title,'switch',{when,help});
        }),
      ];
    }),
  ]},
  {id:'river-series',title:'酆都法旨与联动活动',category:'daily',fields:[
    configField('schedule.festivalSign','酆都诡事 · 每日签到'),configField('schedule.festivalFreeGift','酆都诡事 · 免费特惠'),
    configField('schedule.festivalActiveRewards','酆都诡事 · 活跃奖励'),
    configField('schedule.evilExpel','酆都诡事 · 驱邪除祟与累计奖励','switch',{help:'在驱邪除祟开放时消灭场上已出现的邪祟，并领取达标的累计奖励。'}),
    configField('schedule.edict','酆都法旨 · 解符'),
    configField('schedule.edictPass','酆都法旨 · 战令奖励','switch',{help:'只领取达标免费或已购权益奖励，不购买战令、不消耗贡品。'}),
    configField('schedule.compassDaily','龙王罗盘 · 每日免费礼包'),configField('schedule.compassReward','龙王罗盘 · 积分奖励'),
    configField('schedule.compassAdGift','龙王罗盘 · 广告礼包','switch',{help:'需要当前渠道支持。无免广告权益时，另需广告奖励中的等待权限。'}),
    configField('schedule.compassSpin','龙王罗盘 · 自动抽取'),
    configField('eventActions.keepTribute','酆都法旨保留贡品','number',{unit:'份',help:'新开局扣除后仍须达到保留量；已有对局优先续接，不重复扣贡品。0 不额外保留。'}),
    configField('eventActions.compassThreshold','铜钱达到多少开始抽取','number',{unit:'枚',help:'每轮先核对活动、道具单价与库存，默认10枚。'}),
    configField('eventActions.compassDrawCount','每批最多抽取','choice',{numeric:true,options:[[1,'1次'],[5,'5次'],[10,'10次'],[50,'50次']],help:'按实际铜钱和游戏支持的批次选择，每轮最多一批。'}),
  ]},
  {id:'merchant-week',title:'海商王',category:'daily',keepControlFields:true,fields:[
    configField('activityAutomation.merchant','海商王总开关','switch'),
    configField('schedule.merchantTrade','根据商情自动走商','switch',{help:'在贸易时段核对本港报价、船舱和可达港口，按所选装货策略采购和出航。船舱确认有货后才发船，到港按实价判断是否出售。'}),
    configField('merchant.shareFirstReport','首趟自动共享商情','switch',{help:'默认关闭。自动走商开启时，本期首趟离港前可共享当前港口尚未上报的有效商情。与「使用自定义走商规则」分别控制。上报后回读港口状态，结果待确认时保留记录并跳过重复上报。'}),
    configField('merchant.shareOnArrival','到港自动共享商情','switch',{help:'启用自动走商后，商船在交易时段停靠港口时可共享本港紧缺商情。同一角色和联盟每天每港检查一次有效上报，同日价格刷新不会重复提交。共享待确认时仍可买卖。'}),
    configField('schedule.merchantRewards','领取战令、利润和联盟奖励','switch',{help:'按本期利润、战令分数和联盟任务进度领奖。联盟商情礼包按游戏返回的联盟共享进度领取。'}),
    configField('merchant.enabled','使用自定义走商规则','switch',{help:'开启后使用下方自定义规则。关闭时采用默认的整船收益配货。自动走商、共享商情和领奖由各自开关控制。'}),
    configField('merchant.mode','旧版到港方式','choice',{when:d=>!merchantUsesPreset(d),options:[
      ['stable','正常航行（省指针、省钻石）'],['window','赶在刷新后的窗口内到港'],['before','赶在刷新前到港'],['race','抢在同港同盟船前到港'],['full','在额度内尽快到港'],['finalCargo','最后一船收盘前到港'],
      ...merchantPresetChoices.map(({label,rules})=>[rules.mode,label]),
    ],help:[
      '正常航行：假设船正常 15:00 到港，就等到 15:00；此模式停用自动用指针、买指针和升船。',
      '赶在刷新后的窗口内到港：假设正常 15:00 到港，行情 14:00 刷新，窗口设 30 分钟，尝试用指针赶到 14:30 之前。',
      '赶在刷新前到港：同样正常 15:00 到港、行情 14:00 刷新，尝试用指针赶到 14:00 之前。',
      '抢先模式使用刚好能早于已确认同盟船到港的数量。尽快到港与抢先都需另开指针权限，并服从交易时段、保留量和额度。',
      '最后一船：平时留针。按本期最后交易时段的收盘倒推，余针够一次到港且来得及按实际价格逐批出售时才用针。'
    ].join('\n\n')}),
    configField('merchant.firstTrip','首趟什么时候开始买货','choice',{options:[['immediate','立即按报价'],['delay','等待指定分钟'],['report','等待有效商情']],help:[
      '立即按报价：开市后按本港报价选货。等待指定分钟：从本期首次检查计时。等待有效商情：空舱时等联盟有有效的紧缺货商情，再考虑采购。',
      '主动共享由「首趟自动共享商情」单独控制，也可以在游戏内的港口贸易页手动上报。'
    ].join('\n\n')}),
    configField('merchant.firstWaitMinutes','首趟等待','number',{unit:'分钟',when:d=>d.merchant.firstTrip==='delay',help:'从本期首次检查计时，重启不会重新等待。'}),
    configField('merchant.packing','一船怎么装货','choice',{options:[['wholeCargo','整船收益（默认）'],['optimized','按紧缺走商']],help:[
      '整船收益：默认按同一目的港组合多种货，优先本程净利，核对本金、库存、舱位与收盘前可售批次。',
      '按紧缺走商：优先装他港明确报缺的本港特产，再选有报缺的折价货。',
      '到活动页展开「配货策略对照」，可用当前报价试算满舱双向。',
    ].join('\n')}),
    configField('merchant.minDiscountPercent','采购最低折价','number',{unit:'%',help:'相对配置参考价；参考价不代表异地确定卖价。0 沿用原折价条件。'}),
    configField('merchant.profitTarget','利润目标','number',{help:'0 不设目标，达到后不再采购或发船。'}),
    configField('merchant.targetPeriod','利润目标周期','choice',{options:[['event','本期累计利润'],['day','本日首次检查后的新增利润']],help:'日目标从保存的首次检查基线计，不冒充服务器全日利润。'}),
    configField('merchant.closeout','达标后持货处理','choice',{options:[['sell','只在当前港盈利时出售'],['hold','保留持货，人工处理']]}),
    configField('merchant.allowSpeed','使用商会指针','switch',{when:d=>merchantCanSpend(d)&&d.merchant.mode!=='free'}),
    configField('merchant.speedDailyLimit','每天最多使用指针','number',{when:merchantPointerMode,unit:'枚',help:'0 禁止。含未确认用量，没有夜间额外消费。'}),
    configField('merchant.speedPeriodLimit','整期用针上限','number',{when:d=>merchantPointerMode(d)&&merchantUsesPreset(d),unit:'枚',
      help:'含本期已经使用和待确认的数量，跨日和切换方案继续累计。0 或 -1 均不单独限制整期用量，仍受库存、单程和每日上限约束。'}),
    configField('merchant.speedUpMaxPerLeg','每程用针上限','number',{when:d=>merchantPointerMode(d)&&merchantUsesPreset(d),unit:'枚'}),
    configField('merchant.keepSpeed','保留商会指针','number',{when:merchantPointerMode,unit:'枚'}),
    configField('merchant.speedUpIntelPorts','用针所需紧缺港数','number',{when:merchantPointerMode,unit:'个港',min:0,max:100,help:'0 表示不限制。游戏内手动共享的有效商情一并计入。港数不足时照常自然走商，暂缓用针。按实际收盘时间倒推 7 小时后解除门槛。'}),
    configField('merchant.guardLastPointer','最后一根指针直接到港','switch',{parent:'merchant.allowSpeed',
      when:d=>merchantPointerMode(d)&&d.merchant.mode!=='finalCargo'&&!merchantUsesPreset(d),
      help:'剩余航程一根即可完成，并且到港后仍有可执行交易时才使用。服从保留量、单程和每日上限。'}),
    configField('merchant.arrivalWindowMinutes','行情刷新后几分钟内到港','number',{unit:'分钟',when:d=>merchantPointerMode(d)&&d.merchant.mode==='window'}),
    configField('merchant.closeAndOvernight','收市与跨日接续','switch',{help:'当日最后一次刷新后核对销港和可成交时间。次日仍开市时按已确认的现货和销港自然航行接续。用针遵守所选方案和各项额度。'}),
    configField('merchant.eveningVoyage','收盘前加速载货航次','switch',{when:d=>merchantPointerMode(d)&&d.merchant.mode!=='finalCargo'&&!merchantUsesPreset(d),
      help:'次日仍可交易时，已有持货且本港无可执行交易，才比较加速到港后能否逐批卖出。使用库存指针并遵守保留量和额度。船货、紧缺情报或时间变化时重新核对。'}),
    configField('merchant.buySpeed','指针不足时允许购买','switch',{when:d=>merchantPointerMode(d)&&!merchantUsesPreset(d),help:'另受钻石总开关、全局日限、余额保留和海商王钻石日限约束。'}),
    configField('merchant.buySpeedDailyLimit','每天最多购买指针','number',{when:d=>merchantPointerMode(d)&&!merchantUsesPreset(d),unit:'枚',help:'0 禁止购买，服务器已经购买的次数也计入。'}),
    configField('merchant.upgrade','允许升级商船','switch',{when:merchantCanSpend,
      help:'三个走商方案在贸易时段到港后，按累计利润解锁和钻石额度逐级升船。旧版自定义方案仍可使用回本评估。'}),
    configField('merchant.targetLevel','商船目标等级','number',{when:merchantCanSpend,unit:'级'}),
    configField('merchant.dailyDiamondBudget','海商王每日钻石上限','number',{when:d=>merchantCanSpend(d)&&
      (d.merchant.upgrade || merchantPointerMode(d)&&!merchantUsesPreset(d)&&d.merchant.buySpeed),unit:'钻',help:'0 禁止新增购买和升船。与全局日限共同生效。'}),
    configField('merchant.monitorSeconds','走商检查间隔','number',{when:merchantUsesPreset,unit:'秒'}),
    configField('merchant.knownPortChains','优先可接续走商的港口','switch',{when:merchantUsesPreset}),
    configField('merchant.estimateDiscountPercent','预计卖价风险折扣','number',{when:merchantUsesPreset,unit:'%'}),
    configField('merchant.minPurchaseReturnPercent','预计采购最低回报率','number',{when:merchantUsesPreset,unit:'%'}),
  ]},
  {id:'beauty-contest',title:'海上风采大赛',category:'daily',fields:[
    configField('schedule.beautyVotes','每天投给当前最高票选手','switch',{help:'限时活动，每天投够3票即停；已投票数计入目标，同票按编号升序选择。'}),
    configField('schedule.beautyGift','领取每日投票礼包'),
  ]},
  {id:'snowball',title:'走江踏浪',category:'daily',fields:[
    configField('snowball.enabled','自动求解盘面','switch',{help:'挂机时读取当前棋局并自动落子。盘面与手动操作见手动页。'}),
    configField('snowball.autoStart','没有棋局时自动开局','switch',{when:d=>d.snowball.enabled,help:'默认关闭。开局消耗打雪仗体力×倍率；体力不超过保留量时不开。'}),
    configField('snowball.multiplier','开局倍率','number',{unit:'倍',when:d=>d.snowball.enabled&&d.snowball.autoStart,min:1,max:10,help:'每次开局消耗的体力数量，积分按倍率放大。'}),
    configField('snowball.useIce','允许使用冰冻符','switch',{when:d=>d.snowball.enabled,help:'每局最多 5 张、每回合 1 张；关闭后求解器不安排冰冻。'}),
    configField('snowball.useFire','允许使用火焰符','switch',{when:d=>d.snowball.enabled,help:'每局最多 5 张；清整列怪物。关闭后求解器不安排火焰。'}),
    configField('snowball.keepStamina','保留体力','number',{unit:'点',when:d=>d.snowball.enabled,help:'0 表示用到没体力为止；大于 0 时体力降到该值即停手，自动开局也遵守。'}),
    configField('snowball.width','搜索宽度','choice',{when:d=>d.snowball.enabled,options:[['350','快速'],['2200','标准'],['9500','深入']],help:'束搜索宽度：越宽越可能找到制胜路线，单步耗时越长。'}),
    configField('snowball.maxSteps','单次执行步数上限','number',{unit:'步',when:d=>d.snowball.enabled,help:'防止异常局面无限落子；到顶停止，下一轮继续。'}),
    configField('snowball.claimTiers','自动求解后立即领积分奖励','switch',{when:d=>d.snowball.enabled,help:'在自动处理盘面时领取已达成的积分档。'}),
    configField('schedule.riverScore','随挂机检查并领积分奖励'),
    configField('schedule.riverPass','领取走江战令'),
    configField('schedule.riverHelp','领取走江助力礼包','switch',{help:'广告档要求当前渠道支持。无免广告权益时另需广告奖励中的等待权限。'}),
  ]},
  {id:'guild-ship',title:'联盟商船',category:'daily',fields:[
    configField('guildShip.enabled','联盟商船总开关','switch',{help:'开启后按波次自动占舱做船员并备货。占舱后无法退舱，货物从背包消耗；船况见「联盟」页的联盟商船面板。'}),
    configField('guildShip.autoCrew','自动做船员','switch',{help:'开启总开关后按坐船模式与筛选条件选有空位的船并占舱；只在服务端给出空舱订单、且背包已备齐该舱全部货物时才占舱。占舱后无法退舱，货物从背包消耗；工厂会按「联盟商船」需求来源优先生产舱内订单用料。'}),
    configField('guildShip.autoSeekLeader','自动应聘船长','switch',{help:'默认关闭。仅对自己已乘坐且还没有船长的船应聘。应聘成功即开始备货倒计时，倒计时结束整船开走；货物没备齐会影响同船盟友，请谨慎开启。'}),
    configField('guildShip.mode','坐船模式','choice',{options:[['red-first','红船优先，中小船灵活分配'],['big-only','只坐中大船，优先等红船'],['always','全程可兜底坐船'],['small-medium','只坐中小船']]}),
    configField('guildShip.checkEverySeconds','船位检查间隔','number',{unit:'秒',help:'只影响挂机检查商船。船位推送和已确认的下一阶段时间仍可提前唤醒。'}),
    configField('guildShip.produceMissing','红船缺料时提前备货','switch',{when:d=>d.guildShip.mode!=='small-medium',
      help:'开启自动做船员后，只为符合筛选且仍在备货时段的红船空舱准备材料。工厂需要开启按需优先生产，并保留「联盟商船」需求来源。可在工厂只读预览核对需求。'}),
    configField('guildShip.redShipWaitMinutes','为红船等待','number',{unit:'分钟',when:d=>d.guildShip.mode==='red-first'||d.guildShip.mode==='big-only',help:'本波出现可上的中小船后，先为红船保留这段等待时间，超时按模式兜底上船。0 表示不等待。'}),
    configField('guildShip.reserveRedSeat','按到港时间为下一波红船留位','switch',{help:'默认关闭，仅红船优先/只坐中大船模式生效。可先坐一艘中小船；若下一波前已乘船不能确认到港，保留最后一个名额。未知到港按仍占用，不估新候选航程。'}),
    configField('guildShip.redReserveBeforeMinutes','下一波前开始留位','number',{unit:'分钟',help:'默认180分钟，仅在该时间范围内按到港预测保留一个红船名额；不保证下一波一定有红船或能抢到舱。'}),configField('guildShip.redArrivalBufferSeconds','到港释放名额安全提前量','number',{unit:'秒',help:'本人已乘船须在下一波前至少提前该秒数到港，才计为可释放名额。到港预测不替代当前占舱状态确认。'}),
    configField('guildShip.minJelly','水姆币筛选','number',{unit:'枚',help:'0 表示不筛选；大于 0 时只上整船水姆币奖励达到该数量的船。'}),
    configField('guildShip.perTypeJelly','按船型筛选水姆币'),
    ...[['minRedJelly','红船'],['minOrangeJelly','橙船'],['minPurpleJelly','紫船']].map(([key,label])=>configField('guildShip.'+key,label+'最低水姆币','number',{unit:'枚',when:d=>d.guildShip.perTypeJelly,help:'0 不限制该船型；关闭分型筛选时仍使用原单一门槛。'})),
    configField('guildShip.rewardIncludes','奖励筛选','multi',{catalog:'guildShipObservedRewards',empty:'未选择，不筛选',help:'勾选后只上奖励包含所选物品之一的船。'}),
    configField('guildShip.blockedMaterials','禁用材料','multi',{catalog:'guildShipMaterials',empty:'未选择，不限材料',help:'舱内订单含有所选材料的舱位不占。'}),
  ]},
  { id: 'building', title: '建筑', category: 'base', fields: [
    configField('schedule.adSpeedUpBuilding','建筑升级广告加速','switch',{help:'仅加速已有任务。需要渠道支持，有免广告权益立即领取，无权益须允许等待领取。'}),
    configField('building.enabled', '总开关'), configField('building.collect', '自动领取产出'), configField('building.build', '自动建造'),
    configField('building.upgrade', '自动升级'), configField('building.finish', '自动完工'),
    configField('building.supply', '缺料时为建筑备料', 'switch', { help: '为符合等级和前置条件的建造、升级补产材料，遵守工厂开关、禁用名单和需求优先级。' }),
    configField('building.disabledTypes', '不自动建造或升级', 'multi', { catalog: 'buildings', empty: '未选择，允许全部建筑', help: '所选类型不再自动建造、升级或备料。产出领取与已有施工的完工分别设置。' }),
    configField('building.speedUp', '自动加速', 'switch', { help: '只使用已有加速器，并遵守公共保留数量。' }),
    configField('building.keepBlueprints', '保留建筑蓝图数量', 'number', { unit: '张', help: '消耗后的蓝图数量不得低于此值，0 表示不保留。' }),
    configField('building.maxBuilds', '每轮最多建造', 'number', { unit: '座', help: '填 0 时本轮不新增建造。' }),
    configField('building.maxUpgrades', '每轮最多升级', 'number', { unit: '座', help: '包含为订单升级的工厂，填 0 时本轮不升级。' }),
  ] },
  { id: 'factory', title: '工厂', category: 'base', fields: [
    configField('schedule.adSpeedUpProduce','工厂生产广告加速','switch',{help:'仅加速已有生产。需要渠道支持，有免广告权益立即领取，无权益须允许等待领取。'}),
    configField('factory.enabled', '总开关'), configField('factory.gain', '自动领取产品'),
    configField('factory.blockedCollectionTypes', '禁止自动领取', 'multi', { catalog: 'collectionBuildings', empty: '未禁止任何建筑类型', help: '按类型保留建筑产出、工厂成品或成熟作物。保留的产物入库后才可用于排产和交单。' }),
    configField('factory.produce', '自动生产', 'switch', { help: '按真实配方提前汇总明确的下游缺料。队列满时可在预览查看缺口和等待原因。腾出空位后按最新库存优先补料，再安排常规备货。' }),
    configField('factory.refillRules', '逐厂强制补库', 'factoryRefillRules', { wide:true, help:'库存不高于触发值时补到目标。目标留空表示补至仓容。同厂从上到下优先，缺料时先安排上游补料。' }),
    configField('factory.refillSpeedUp', '补库时加速腾位', 'switch', { help:'启用自动加速后，可用保留量外的加速器逐个加速占位旧工单。' }),
    configField('factory.cooperateNative', '按需求调整游戏自动生产目标', 'switch', { help:'协同游戏中已启用的自动生产。需求满足后以首个已解锁产品兜底，满仓由游戏自动换产。控制台按优先需求和秒级补仓安排空位。' }),
    configField('factory.disabledTypes', '禁用工厂', 'multi', { catalog: 'factories', empty: '未选择，允许全部工厂', help: '控制台不再新增生产或加速，已完成产品仍按领取开关处理。游戏内已有的原生自动生产设置保持原状。' }),
    configField('factory.keepStock', '备货水位', 'number', { unit: '件 / 产品', help: '计入库存、待领取与在产数量。高优需求先占用料。0 表示普通产物不按水位备货，按实际需求生产；开启备货时，当前加成或同厂实测在 10 秒内的秒级产物仍按仓容补满，逐厂强制补库按各自规则执行。' }),
    configField('factory.demandFirst', '按需优先生产', 'switch', { help: '普通排产优先填补需求，再补备货水位。游戏自动目标由原生协同开关单独控制。' }),
    configField('factory.demandPriority', '需求优先级', 'priority', { wide: true, help: '按列表顺序优先补料，可拖动调整。勾选“加速”后，会加速该来源仍缺少的在产物品。移除的来源不会自动补回。' }),
    configField('factory.speedUp', '自动加速生产', 'switch', { help: '与按来源加速独立；两种方式都遵守加速器保留量。' }),
    configField('factory.speedUpItems', '加速物品', 'multi', { catalog:'factoryProducts', empty: '未选择，允许全部在产物品', when: d => d.factory.speedUp }),
  ] },
  { id: 'farm', title: '农田', category: 'base', fields: [
    configField('farm.enabled', '总开关'), configField('farm.harvest', '自动收割'),
    configField('farm.autoPlant', '自动种植', 'switch', { help: '按需求与现有种子安排作物；与自定义种植互斥，也可都关闭。' }),
    configField('farm.customPlant', '自定义种植', 'switch', { help: '开启后按下方顺序与水位种植，并暂停游戏内的自动种植。' }),
    configField('farm.crops', '种植优先级与备货水位', 'crops', { wide: true, when: d => d.farm.customPlant, help: '从上向下补足所需作物，计入田间预计产量。水位 0 表示不备货。' }),
    configField('farm.speedUp', '加速方式', 'choice', {
      options:[['off','关闭'], ...farmSpeedOptions],
      help:'需求加速按种植或需求优先级补缺，同一优先级先选离成熟最近的地块。库存、成熟待收和本轮催熟的收成足够时停止。自动加速可催熟仍在生长的作物。两种方式都遵守加速器保留量和待确认防重。',
      getChoiceValue:() => configGet('farm.speedUpAll') ? 'all' : configGet('farm.speedUp') ? 'demand' : 'off',
      setChoiceValue:mode => {
        configEditor.draft.farm.speedUpAll = mode === 'all';
        configSet('farm.speedUp', mode === 'demand');
      },
    }),
  ] },
  { id: 'gather', title: '采集', category: 'base', fields: [
    configField('gather.enabled', '采集总开关', 'switch', { help: '关闭时暂停钓鱼、潜水、拾荒、海面打捞、钥匙开箱和工具养成，保留细项设置。' }),
    configField('gather.fishing', '自动钓鱼', 'switch', { help: '钓具达到 2 级后，每轮一竿；鱼库存满时跳过。' }),
    configField('gather.fishBook','满仓继续开拓大鱼图鉴','switch',{when:d=>d.gather.fishing,help:'每轮最多一竿。图鉴集齐后自动关闭此项，常规钓鱼仍按仓储上限执行。'}),
    configField('gather.floaters', '自动打捞'), configField('gather.antiqueFloaters','打捞藏品宝箱'),
    configField('gather.continueWhenFull', '满仓继续打捞', 'switch', { help: '关闭时跳过仓库已满的原料。', when: d => d.gather.floaters }),
    configField('gather.diving', '自动潜水', 'switch', { help: '按游戏当前的原料仓储上限和空位安排采集。' }),
    configField('gather.keyOpen', '钥匙开箱', 'switch', { help: '独立检查已有保险箱钥匙。原料满仓时也可以开箱。' }),
    configField('gather.keyOpenPerRound', '每轮开箱上限', 'number', { unit: '把钥匙', when: d => d.gather.keyOpen, help: '可设 0 或 1。0 表示暂不使用钥匙。' }),
    configField('gather.salvage', '自动拾荒', 'switch', { help: '按游戏当前的原料仓储上限和空位安排采集。' }),
    configField('gather.upgradeFishing', '钓鱼升级'), configField('gather.upgradeDiving', '潜水升级'), configField('gather.upgradeSalvage', '拾荒升级'),
    configField('gather.targetLevel', '目标等级', 'number', { unit: '级', help: '达到目标后停止强化和升级；仍需满足游戏建筑数量与等级条件。' }),
    configField('gather.fishingGoldReserve', '钓具强化后保留金币', 'number', { unit: '金币', when: d => d.gather.upgradeFishing }),
  ] },
  { id: 'resident', title: '居民需求', category: 'base', fields: [
    configField('resident.enabled', '自动满足'), configField('resident.skipCrops', '跳过农作物订单'), configField('resident.skipProduction', '跳过需生产的订单'),
    configField('resident.skipCropIngredients', '也跳过含农作物原料的加工品', 'switch', { when:d=>d.resident.skipCrops, help:'逐层核对配方，命中时整单退出备料，并按已设置的换单规则处理。' }),
    configField('resident.blockedMaterials', '不准消耗', 'multi', { catalog:'residentMaterials', empty: '未选择，允许消耗所有材料', help: '订单包含所选材料时，不自动交付。' }),
    configField('resident.minExp', '最低经验', 'number', { help: '奖励低于此值或无法确认奖励时跳过，0 表示不限制。' }),
    configField('resident.minGold', '最低金币', 'number', { unit: '金币', help: '0 表示不限制。' }),
    configField('resident.reroll', '不达最低经验或金币时自动换单', 'switch', { help: '任一最低奖励不满足时自动换单，也用于跳过农作物、需生产及禁用材料等不符合条件的订单；达到每日上限不会换单。角色12级起可用，关闭时只跳过并保留原订单。' }),
    configField('resident.dailyCap', '每日满足上限', 'number', { unit: '单', help: '同时参考游戏今日完成数和本工具记录，0 表示不限。' }),
    configField('resident.rewards', '自动领取进度奖励'),
  ] },
  { id: 'cargo', title: '贸易港口', category: 'base', fields: [
    configField('cargo.enabled', '自动贸易'), configField('cargo.dailyLoadLimit', '每日装货上限', 'number', { unit: '次', help: '本工具每批装货请求计 1 次，收货不计；0 表示不限。北京时间每日零点重置。' }),
    configField('cargo.lastLoadCompleteOnly', '最后一次装货只装齐套船', 'switch', { help: '设置每日上限后生效。只剩一次时，等一艘船剩余的货格全部可装再提交。' }),
  ] },
  { id: 'events', title: '随机事件', category: 'base', fields: [
    configField('events.otherOption','其他随机事件默认选项','choice',{options:[[1,'第一个选项'],[2,'第二个选项']],numeric:true,help:'海上资源补给仍选建造居民房，居民离开仍选让他离开；其他已知事件按此选项处理，不把选项名称推断为收益高低。'}),
    configField('events.enabled', '自动处理', 'switch', { help: '海上资源补给选择“建造居民房”；居民离开选择“让他离开”；其他服务器事件按上方默认选项处理，不等待手选。' }),
  ] },
  { id: 'pet', title: '海兽自动培育', category: 'base', fields: [
    configField('pet.enabled', '总开关'), configField('pet.claim', '自动领取'), configField('pet.breed', '自动培育'),
    configField('pet.species', '培育种类', 'multi', { catalog: 'petSpecies', empty: '请选择要培育的海兽', when: d => d.pet.breed }),
    configField('pet.release','自动放生','switch',{help:'确认领取后只处理所选品质的闲置未养成海兽。已保存阵容引用的海兽、战备室培养目标，以及值守、主线、舰队、积分赛、远征、极限试炼和擂台赛正在使用的海兽均会保留。游戏客户端本地锁定名单不可读。'}),
    configField('pet.releaseQualities','处理品质','multi',{catalog:'petQualities',empty:'未选择，不处理',when:d=>d.pet.release}),
    configField('pet.quality', '培育品质上限', 'choice', { options: [['BLUE', '蓝色'], ['PURPLE', '紫色'], ['ORANGE', '橙色'], ['RED', '红色']], when: d => d.pet.breed, help: '在所选品质及以下，从材料足够的低品质开始尝试。' }),
    configField('pet.universal', '允许消耗万能基因', 'switch', { help: '仅在普通基因不足时，用对应的已有自选基因补足。', when: d => d.pet.breed }),
    configField('pet.dailyLimit', '每日培育次数上限', 'number', { unit: '次', when: d => d.pet.breed, help: '0 表示不限次数。仅统计控制台发起的培育，待确认的请求也占用额度。' }),
    configField('pet.feed', '自动喂养', 'switch', { help: '消耗服务器列出的喂养材料，加快当前培育。' }),
  ] },
  { id: 'forge', title: '装备自动锻造', category: 'base', fields: [
    configField('forge.enabled', '自动锻造总开关', 'switch', { help: '开始挂机后生效，自动领取所选工厂已完成的装备，再安排下一件。下方选择“装备锻造”预览；不会开启游戏原生自动锻造。' }),
    configField('forge.buildingIds', '锻造工厂', 'multi', { catalog: 'forgeBuildings', empty: '请选择装备工厂' }),
    configField('forge.claimOnly','只领取成品','switch',{help:'启用后领取选定装备厂的已完成批次。续产和自动分解暂停，原来的配方和分解配置会保留。'}),
    configField('forge.decompose','自动分解','switch',{help:'确认领取后扫描全部库存，只处理所选品质的闲置未养成对象。游戏客户端本地锁定名单不可读。'}),
    configField('forge.decomposeQualities','处理品质','multi',{catalog:'equipQualities',empty:'未选择，不处理',when:d=>d.forge.decompose}),
    configField('forge.keepMinStar','保留星级','choice',{numeric:true,options:[[0,'不按星级保留'],...[1,2,3,4,5].map(n=>[n,n+' 星及以上'])],when:d=>d.forge.decompose,
      help:'达到所选星级即保留。星级和词条满足任一条件都保留，适用于新领取和库存中的装备。'}),
    configField('forge.keepMinA','保留词条','choice',{numeric:true,options:[[0,'任意评级'],[1,'至少 1 条 A 及以上'],[2,'至少 2 条 A 及以上'],[3,'至少 3 条 A 及以上']],when:d=>d.forge.decompose,
      help:'默认保留所有带评级词条的装备。选择条数后，A 和 S 都计数。符合处理品质且两项保留条件均未达到的闲置未养成装备可分解。有待选洗炼结果的装备始终保留。'}),
    configField('forge.recipeIds', '配方优先顺序', 'multi', { catalog: 'forgeRecipes', empty: '请选择锻造配方', help: '按勾选先后依次尝试，使用首个满足赛季、材料和预算的配方。产出装备和星级遵守游戏随机规则。' }),
    configField('forge.universal', '允许万能材料补足', 'switch', { help: '仅补实际不足的对应品质材料，不用来绕过普通材料保留量。' }),
    configField('forge.materialReserve', '普通材料保留量', 'number', { unit: '每种', help: '一次锻造后，每种消耗的普通材料不得低于此值。' }),
    configField('forge.universalReserve', '万能材料保留量', 'number', { unit: '每种', when: d => d.forge.universal }),
    configField('forge.goldReserve', '锻造后保留金币', 'number', { unit: '金币' }),
    configField('forge.dailyLimit', '每日锻造次数上限', 'number', { unit: '次', help: '至少1次；只计本工具下单，未知结果仍占额度。' }),
    configField('forge.dailyGoldLimit', '每日锻造金币预算', 'number', { unit: '金币', help: '至少1金币，跨轮和重启保留；不自动购买材料、不消耗钻石或加速器。' }),
    configField('forge.checkEverySeconds', '锻造检查间隔', 'number', { unit: '秒', help: '制作完成后正常领取，确认新装备入库再继续；领取不受新下单次数上限阻断。' }),
  ] },
  { id: 'museum', title: '博物馆探宝', category: 'base', fields: [
    configField('museum.collectRevenue', '自动领取展品产物', 'switch', { help: '开启基地运行后，每轮核对未领取收益，有收益时才领取。' }),
    configField('schedule.adSpeedUpMuseum','博物馆展柜广告加速','switch',{help:'仅加速已开始的展柜升级。需要渠道支持，有免广告权益立即领取，无权益须允许等待领取。'}),
    configField('museum.enabled', '自动探宝'), configField('museum.upgrade', '自动升级技能与展区'),
    configField('museum.maxDispatches','每轮探宝派遣上限','number',{unit:'队',help:'0 表示不另设上限，按游戏已解锁的队列容量派遣。'}),
    configField('museum.factorMode','探宝倍率策略','radio',{options:[['materials','常规与材料'],['recommended','推荐英雄倍率']],
      help:'选择推荐英雄倍率后，按派出的英雄是否满足地图推荐条件设置倍率。'}),
    configField('museum.factor', '常规探宝倍数', 'number', { unit: '倍', when:d=>d.museum.factorMode!=='recommended', help: '可选 1–3 倍；未解锁时按当前最高可用倍数执行，保留已选设置。' }),
    configField('museum.materialFactor', '根据材料调整倍数','switch',{when:d=>d.museum.factorMode!=='recommended'}),
    configField('museum.fullRecommendedFactor','全队符合推荐倍率','number',{unit:'倍',when:d=>d.museum.factorMode==='recommended'}),
    configField('museum.partialRecommendedFactor','部分符合推荐倍率','number',{unit:'倍',when:d=>d.museum.factorMode==='recommended'}),
    configField('museum.noRecommendedFallback','允许无推荐英雄时派遣','switch',{when:d=>d.museum.factorMode==='recommended'}),
    configField('museum.noRecommendedFactor','无推荐英雄倍数','number',{unit:'倍',when:d=>d.museum.factorMode==='recommended'&&d.museum.noRecommendedFallback}),
    configField('museum.factorMaterials', '命中材料名单', 'multi', { catalog:'museumMaterials', empty: '未选择，仅检查库存阈值', when: d => d.museum.factorMode!=='recommended'&&d.museum.materialFactor }),
    configField('museum.stockThreshold', '库存阈值', 'number', { when: d => d.museum.factorMode!=='recommended'&&d.museum.materialFactor, help: '任一所需材料库存不高于此值时使用命中倍数；0 关闭库存条件。' }),
    configField('museum.matchedFactor', '命中时倍数', 'number', { unit: '倍', when: d => d.museum.factorMode!=='recommended'&&d.museum.materialFactor }),
    configField('museum.maps', '探宝地图', 'multi', { catalog: 'maps', empty: '未选择，不限制地图', help: '控制新派遣与指南使用；已经完成的探宝仍可领取。' }),
    configField('museum.targetFragments','目标文物碎片','multi',{catalog:'museumFragments',empty:'不限掉落',help:'选图和碎片条件同时生效。按当前地图星级确认掉落，备料、预览和挂机共用筛选。'}),
    configField('museum.unlockCases','自动解锁展位','switch',{help:'核对前置展位、展区等级与蓝图保留量，符合时开工，到期完工。默认关闭。'}),
    configField('museum.useGuide', '使用探险指南'),
    configField('museum.guideTargetOnly', '指南只用于目标碎片地图','switch',{when:d=>d.museum.useGuide,help:'已选碎片时，只给当前星级可掉落目标碎片的地图用指南。未选碎片时按实际省时分配。'}),
    configField('museum.guideMinMinutes','每本指南至少节省','number',{unit:'分钟',when:d=>d.museum.useGuide,help:'0–30 分钟。最后一本按实际剩余时间判断，达不到门槛就等自然返航。'}),
    configField('museum.dailyGuideLimit', '每日指南上限', 'number', { unit: '本', help: '每本缩短 30 分钟，填 0 表示不使用；保存配置或重启不会清零当日记录。' }),
  ] },
  { id: 'resources', title: '加速与钻石', category: 'base', fields: [
    configField('resources.keepAccelerators', '保留加速器数量', 'number', { unit: '个', help: '所有自动加速共用保留量，消耗后不得低于此值。' }),
    configField('resources.allowDiamonds', '允许自动消耗钻石'),
    configField('resources.diamondThreshold', '钻石保留阈值', 'number', { unit: '钻石', help: '本工具消费后余额不得低于此值。游戏内手动消费不受此开关限制。' }),
    configField('resources.diamondDailyLimit', '每日钻石使用量', 'number', { unit: '钻石', help: '0 表示禁止自动花钻石。统计启用本版本后的自动消费，升级前与游戏内手动消费不计入。北京时间零点重置；结果不明的已发送消费仍占额度。' }),
  ] },
  { id: 'gold', title: '每日点金', category: 'base', fields: [
    configField('gold.enabled', '每日付费点金'), configField('gold.times', '点金次数', 'number', { unit: '次 / 天', help: '0 表示不执行自动付费点金。正数按游戏当天已付费次数补足目标，包含手动次数。免费点金不受影响。结果不明的请求保留次数与钻石额度。' }),
  ] },
  { id: 'treasure', title: '万吨巨轮', category: 'world', fields: [
    configField('treasure.enabled', '巨轮自动化总开关', 'switch', { help: '开始挂机后生效，独立于基地自动化。按所选舰队、参与模式和预算出征；耐久不足可先普通维修。不会召回、补油或修改编队。' }),
    configField('treasure.checkWindowEnabled', '限定参与时段', 'switch', { help:'开启后，巨轮自动检查、派遣、跟随、维修和行军加速均在所设时段内执行。' }),
    configField('treasure.checkWindows', '参与时段（北京时间）', 'names', { when:d=>d.treasure.checkWindowEnabled, placeholder:'08:00-10:00\n22:00-01:00', help:'每行一个时段，最多 12 个。支持跨午夜，开始和结束相同表示全天。' }),
    configField('treasure.useSelectedTypes','自选货轮类型','switch'),
    configField('treasure.onlyTenThousand', '只抢万吨货轮', 'switch', { when:d=>!d.treasure.useSelectedTypes,help: '开启时常规参战和跟随均只参加万吨货轮。关闭可参加已确认的三类货轮。' }),
    configField('treasure.shipTypes','常规参与货轮','multi',{catalog:'treasureShipTypes',when:d=>d.treasure.useSelectedTypes,empty:'暂停常规参与'}),
    configField('treasure.fallbackEnabled','中小货轮兜底','switch',{help:'今日还有奖励次数且舰队无合格常规目标时，可按选定中小船型补足，继续检查奖励、避战、汽油和舰队条件。'}),
    configField('treasure.fallbackShipTypes','兜底货轮类型','multi',{catalog:'treasureFallbackTypes',when:d=>d.treasure.fallbackEnabled,empty:'暂停兜底'}),
    configField('treasure.fallbackWindows','兜底时段（北京时间）','names',{when:d=>d.treasure.fallbackEnabled,placeholder:'20:00-22:30',help:'每行一个时段。留空沿用巨轮参与时段。'}),
    configField('treasure.autoJoin', '常规自动参加', 'switch', { when:d=>!d.treasure.follow, help:'仅在未开启指定跟随时生效。跟随模式下，首次出征需要匹配名单。' }),
    configField('treasure.participationMode', '参与模式', 'radio', { options: [['untilFull', '打满就停'], ['always', '每次参与']], help: '打满就停：达到游戏今日领奖上限后不再派遣或维修。每次参与：领奖已满仍可参加，但不增加奖励次数，其他限制仍有效。' }),
    configField('treasure.repeatAttack', '反复攻占', 'switch', { help: '已确认出征后，舰队回到主城空闲时可再次参与同一货轮，仍遵守跟随策略。出征结果待确认时继续等待。' }),
    configField('treasure.follow', '跟随指定玩家', 'switch', { help: '按名单识别正在前往本轮货轮或已驻守的玩家。出征仍须符合预算、避战和舰队占用限制。' }),
    configField('treasure.followMode', '跟随策略', 'choice', { when: d => d.treasure.follow,
      options: [['trigger', '首次跟随后可接续'], ['eachTime', '每次重新跟随']],
      help: '开启反复攻占时，首次跟随后可接续允许同一舰队继续参加已确认的同一轮货轮。每次重新跟随要求每次派遣前，名单成员仍在前往或驻守该货轮。' }),
    configField('treasure.fleetIds', '参与舰队', 'multi', { catalog: 'expeditionFleets', empty: '请选择参与舰队，空选不派遣', help: '只使用已建成、有英雄编队且实际空闲的舰队；行军、战斗、维修和驻外等占用会跳过。游戏自动作战开关开启不等于正在作战。' }),
    configField('treasure.followPlayerIds', '跟随名单', 'players', { when: d => d.treasure.follow, help: '按选择顺序优先跟随。下拉名单来自当前联盟，显示昵称和战力。' }),
    configField('treasure.followNames', '补充跟随昵称（可选）', 'names', { when: d => d.treasure.follow, help: '保留原有手填名单。每行一个完整昵称，角色 ID 名单优先；同名无法确认身份时跳过。', placeholder: '每行输入一位其他玩家的完整昵称' }),
    configField('treasure.chasePreviewNames', '对手预览名单', 'names', { help: '每行输入一个完整昵称，只在执行预览核对对手位置和出征费用。' }),
    configField('treasure.chasePreviewWindows', '对手预览时段（北京时间）', 'names', { when: d => d.treasure.chasePreviewNames.length > 0, placeholder: '22:00-01:00', help: '每行一个时段。留空为全天，支持跨午夜。' }),
    configField('treasure.rewardItems', '目标奖励', 'multi', { catalog: 'treasureRewards', empty: '不筛选奖励', help: '选择「垃圾袋（任意品质）」可匹配货轮实际掉落的垃圾袋。指定品质时只匹配该品质，跟随也遵守奖励和船型筛选。' }),
    configField('treasure.rewardMatchMode', '奖励匹配方式', 'choice', { options:[['any','任一命中'],['all','全部命中'],['multiple','至少命中指定项数']] }),
    configField('treasure.rewardMinHits', '至少命中', 'number', { unit:'项', when:d=>d.treasure.rewardMatchMode==='multiple',
      help:'只计算同一艘货轮中的不同奖励。任意品质与具体品质只能各使用不同的奖励完成匹配。目标奖励留空时不筛选。' }),
    configField('treasure.avoidNames', '避战玩家名称', 'names', { help: '每行填写一位玩家的完整昵称，按名称完全匹配，同名玩家都会避开。只判断货轮当前守军和战斗者；历史排名中已离开的玩家不会单独触发。避战优先于跟随。', placeholder: '每行输入一位玩家的完整昵称' }),
    configField('treasure.avoidPlayerIds', '指定避战玩家', 'players', { worldPlayers:true, help: '从当前世界搜索昵称，可用战力区分同名玩家。已选玩家改名后仍可按原角色匹配。' }),
    configField('treasure.allowHostile', '允许争夺其他联盟货轮', 'switch', { help: '默认关闭，只参与无人占领或本联盟货轮。开启后可能与其他联盟交战，跟随名单也受此开关约束。' }),
    configField('treasure.minDurabilityPercent', '最低舰队耐久', 'number', { unit: '%', help: '低于此比例时先维修；关闭自动维修则跳过。0 不设比例阈值，但零耐久仍需维修。未知耐久上限不会自动维修或出征。' }),
    configField('treasure.autoRepair', '耐久不足自动维修', 'switch', { help: '按服务器汽油报价普通维修至满耐久，完成后重新检查目标。维修钻石加速由独立开关控制。' }),
    configField('treasure.maxRepairCost', '单次维修汽油上限', 'number', { when: d => d.treasure.autoRepair, unit: '汽油', help: '0表示不限单次费用；非零上限超过时跳过，不分段修理。' }),
    configField('treasure.dailyRepairPetrolLimit', '每日维修汽油上限', 'number', { when: d => d.treasure.autoRepair, unit: '汽油', help: '0表示不限制每日维修费用；只计算巨轮普通维修，出征仍受每日出征上限和汽油保留量限制。未知维修结果继续占用预算。' }),
    configField('treasure.repairSpeedUp', '维修钻石加速', 'switch', { help: '加速本工具已确认的巨轮维修，遵守巨轮参与时段，按游戏当天累计加速分钟的阶梯价扣钻。' }),
    configField('treasure.repairSpeedUpWaitSeconds', '维修省钻最多等待', 'number', { unit:'秒', when:d=>d.treasure.repairSpeedUp, help:'短等可以跨过计费分钟边界或等到自然修好。0 表示立即核对加速。' }),
    configField('treasure.marchSpeedUp', '去程加速', 'switch', { help: '用钻石加速本工具已确认派往巨轮的舰队。' }),
    configField('treasure.marchTargetSeconds', '去程保留秒数', 'number', { unit:'秒', when:d=>d.treasure.marchSpeedUp, help:'去程剩余时间达到此值时停止加速。0 表示可以加速到抵达。' }),
    configField('treasure.returnSpeedUp', '回程加速', 'switch', { help: '用钻石加速已确认沿原路线返航的巨轮舰队。' }),
    configField('treasure.returnTargetSeconds', '回程保留秒数', 'number', { unit:'秒', when:d=>d.treasure.returnSpeedUp, help:'回程剩余时间达到此值时停止加速。0 表示可以加速到抵达。' }),
    configField('treasure.marchSpeedUpWaitSeconds', '行军省钻最多等待', 'number', { unit:'秒', when:d=>d.treasure.marchSpeedUp||d.treasure.returnSpeedUp, help:'去程与回程共用。能在这段时间自然达到本段保留秒数时优先等待。0 表示关闭等待。' }),
    configField('treasure.dailyDiamondLimit', '每日巨轮加速钻石额度', 'number', { unit:'钻石', when:d=>d.treasure.repairSpeedUp||d.treasure.marchSpeedUp||d.treasure.returnSpeedUp, help:'维修及往返行军共用，0 表示不使用钻石。使用量同时计入全局每日额度。' }),
    configField('treasure.fleetSpeedLimits', '逐队加速额度', 'fleetSpeedLimits', { wide:true,
      when:d=>d.treasure.fleetIds.length>0&&(d.treasure.repairSpeedUp||d.treasure.marchSpeedUp||d.treasure.returnSpeedUp),
      help:'维修和派遣分别设单次、每日上限。去程和返航共用派遣额度。留空沿用总额度，0 不设本队上限。' }),
    configField('treasure.petrolReserve', '出征后保留汽油', 'number', { unit: '汽油', help: '每支舰队的出征费用读取游戏配置。结果未确认的派遣仍保留汽油预算。' }),
    configField('treasure.maxProgress', '巨轮整体进度阈值', 'number', { unit: '%', help: '货轮达到此占领进度后不再派遣，减少临近结束时白跑。' }),
    configField('treasure.personalProgressLimit', '个人进度上限', 'number', { unit: '%', help: '本人在单艘货轮的实际占领进度达到上限后，不再新派遣或为该货轮备战维修，反复攻占也不例外。0表示禁止新派遣。只读取实际个人进度，查询失败先等待核对；已出发、排队或驻守的舰队不会被强制召回。' }),
    configField('treasure.dailyDispatchLimit', '每日舰队出征上限', 'number', { unit: '次', help: '每次派遣一支舰队计 1 次，重复参与也计数；0 表示不限制工具次数，仍遵守参与模式。北京时间零点换日。' }),
    configField('treasure.checkEverySeconds', '检查间隔', 'number', { unit: '秒', help: '挂机运行时每 5–300 秒检查一次。保存配置不会开始挂机。' }),
  ] },
  { id:'radar',title:'联盟情报',category:'world',fields:[
    configField('radar.enabled','联盟情报总开关'),
    configField('radar.fleetIds','情报参与舰队','multi',{catalog:'expeditionFleets',empty:'未选择，仅领取完成奖励',help:'使用空闲且已编队舰队；可与巨轮、城战、首杀共用舰队，只使用实际空闲且无待确认任务的舰队。'}),
    configField('radar.types','情报类型','multi',{catalog:'radarTypes',empty:'未选择，暂停新派遣'}),
    configField('radar.allowMaterials','允许交付难民情报材料','switch',{help:'仅使用现有足量材料，不购买，不交付钻石。'}),
    configField('radar.minDurabilityPercent','最低舰队耐久','number',{unit:'%'}),
    configField('radar.petrolReserve','出征后保留汽油','number',{unit:'汽油'}),
    configField('radar.dailyPetrolLimit','每日情报汽油预算','number',{unit:'汽油',help:'0表示不限制每日汽油用量；仍须满足实际库存和保留量，已完成奖励始终可领取。'}),
    configField('radar.checkEverySeconds','情报检查间隔','number',{unit:'秒'}),
  ] },
  { id:'pirate-sweep',title:'海盗扫荡',category:'daily',keepControlFields:true,fields:[
    configField('schedule.pirate','海盗免费扫荡','switch',{help:'使用游戏每日免费扫荡次数，三种海盗共用。无需舰队，不消耗汽油、耐久或钻石；日常任务完成后仍按剩余扫荡次数执行。'}),
    configField('pirateSweep.allocateByType','按种类分配免费次数','switch',{help:'先锋、精锐和头目共享服务器的每日免费次数。固定配额优先保留，剩余次数再按分配规则使用。'}),
    configField('pirateSweep.type','扫荡海盗种类','choice',{options:[['1','海盗先锋'],['2','海盗精锐'],['3','海盗头目']],when:d=>!d.pirateSweep.allocateByType,help:'自动使用所选种类已首杀的最高等级。地图暂时没有该等级目标时等待。'}),
    ...['海盗先锋','海盗精锐','海盗头目'].map((name,index)=>configField('pirateSweep.quota'+(index+1),name+'每日免费次数','number',{
      unit:'次',when:d=>d.pirateSweep.allocateByType,help:'正整数为固定配额，0 或 -1 使用分配后的剩余免费次数，不是跳过。多个种类使用剩余次数时，优先本日控制台扫荡较少的种类。',
    })),
    configField('pirateSweep.windowEnabled','限定免费扫荡时段','switch'),configField('pirateSweep.startMinute','扫荡开始时间','time',{when:d=>d.pirateSweep.windowEnabled}),configField('pirateSweep.endMinute','扫荡结束时间','time',{when:d=>d.pirateSweep.windowEnabled,help:'北京时间，允许跨午夜，起止相同视为全天；未开启时段时保持原行为。'}),
  ]},
  { id: 'pirate-hunt', title: '海盗派遣', category: 'world', keepControlFields: true, fields: [
    configField('pirateHunt.autoAdvance','随挂机连续推进','switch'),
    configField('pirateHunt.advanceOrder','自动首杀顺序','choice',{options:[['lowest','优先较低等级'],['byType','按海盗种类推进']],help:'按种类时依次推进已选的先锋、精锐、头目；该类到达等级上限或连败上限后转下一类。'}),
    configField('pirateHunt.typeFailureLimit','每类连续战败上限','number',{unit:'次',when:d=>d.pirateHunt.advanceOrder==='byType',help:'同一类型胜利后清零；只累计已确认的战败。'}),
    configField('pirateHunt.oncePerDay','每日最多一轮自动首杀','switch',{help:'准备发送当日首笔出征时预留一轮，明确未发送或被拒绝时退回。按北京时间零点换日。'}),
    configField('pirateHunt.fleetIds','首杀参与舰队','multi',{catalog:'expeditionFleets',empty:'请选择首杀舰队',help:'每次只派一支空闲舰队。可与巨轮、城战、情报共用舰队；实际占用或结果待确认时跳过，不抢占任务。'}),
    configField('pirateHunt.types','海盗类型','multi',{catalog:'pirateTypes',empty:'所有类型',help:'按所选顺序策略挑战这些类型本人尚未首杀的下一等级。空选表示所有类型。'}),
    configField('pirateHunt.maxLevel','推进等级上限','number',{unit:'级',help:'0表示推进到游戏当前允许的等级。每次必须确认本人首杀记录更新后才推进下一级。'}),
    configField('pirateHunt.minPowerPercent','我方战力至少达到对手的','number',{unit:'%',help:'0 不校验这一战力比例。填正数时，120 表示至少为对手 1.2 倍，缺少战力数据时不放行。仍不保证获胜。'}),
    configField('pirateHunt.windowEnabled','限定首杀执行时段','switch'),configField('pirateHunt.startMinute','首杀开始时间','time',{when:d=>d.pirateHunt.windowEnabled}),configField('pirateHunt.endMinute','首杀结束时间','time',{when:d=>d.pirateHunt.windowEnabled,help:'北京时间，允许跨午夜，起止相同视为全天。到时间停止新派遣，不召回在途舰队。'}),
    configField('pirateHunt.minDurabilityPercent','最低舰队耐久','number',{unit:'%',help:'低于阈值停止，不自动修理；零耐久或无法确认上限也不派遣。'}),
    configField('pirateHunt.petrolReserve','出征后保留汽油','number',{unit:'汽油'}),
    configField('pirateHunt.fuelBudget','本次推进汽油预算','number',{unit:'汽油',help:'每次连续推进共用一份预算。随挂机推进结束后不会在同一次挂机反复开启。0 表示不限额，仍检查库存、保留量与未决占用。'}),
    configField('pirateHunt.checkEverySeconds','战果检查间隔','number',{unit:'秒',help:'按类型时在目标尚未刷新或舰队返回期间继续检查。每次出征均检查时段、预算、耐久、战力与战果。'}),
    configField('pirateHunt.resultWaitMinutes','无结果等待时间','number',{unit:'分钟',help:'默认 3 分钟。达到时限仍无战果会停止推进。出征结果未确认时，达到时限并确认舰队已归队才解除占用。每次派遣沿用出征时的设置。'}),
  ] },
  { id: 'cityWar', title: '联盟城战', category: 'world', fields: [
    configField('schedule.guildWelfare', '领取联盟福利礼包'),
    configField('schedule.guildTitleReward', '联盟每日职级礼包', 'switch', { help:'默认开启。按服务器提供的可领取职级核对每日礼包，不以当前职位替代；确认奖励回执及当日领取时间后才记为成功。' }),
    configField('schedule.worldOnlineRewards', '领取城战在线奖励', 'switch', { help: '在服务器城战时段内，按实际计时逐档领取免费在线奖励。独立于舰队城战模式；默认关闭，保存后随挂机检查，不自动启动挂机。请求结果未知时等待计数确认，不重复领取。' }),
    configField('cityWar.mode', '全局默认模式', 'choice', { options: configCityWarDefaultModes,
      getChoiceValue: () => configCityWarModeSelection(configEditor.draft.cityWar), refreshChoices:true,
      setChoiceValue: mode => {
        if (!configCityWarModes.some(([value]) => value === mode)) return;
        configFoldedFields.delete('cityWar.mode');
        configSet('cityWar.mode', mode);
      },
      help: '用于没有单独设定的舰队。逐队设定优先，地图临时指派在本场优先执行。' }),
    configField('cityWar.fleetIds', '城战参与舰队', 'multi', { catalog: 'expeditionFleets', empty: '请选择参与城战的舰队',
      help: '清空参与舰队即可停止派遣，并保留目标设置。本场临时指派单独显示在上方。' }),
    configField('cityWar.fleetModes', '逐队模式和目标', 'cityWarModes', { wide: true,
      help: '每队可沿用全局，或单独设进攻、防守、跟随。进攻和防守选择城池。跟随盟友由各队共用，盟友舰队可分别选择。' }),
    configField('cityWar.followPlayerId', '跟随盟友', 'players', { single: true,
      when: d => configCityWarUsesGlobal(d.cityWar, 'follow') }),
    configField('cityWar.followDefault', '全局跟随目标来源', 'choice', { when: d => configCityWarUsesGlobal(d.cityWar, 'follow'),
      options: () => [['same', '盟友同号舰队'], ...configCityWarFollowFleets()],
      getChoiceValue: () => configGet('cityWar.followDefault') === 'off' ? 'same' : configGet('cityWar.followDefault'), refreshChoices:true,
      help: '己方 1、2、3 队可分别跟随盟友的同号舰队，也可同跟盟友的某一队。' }),
    configField('cityWar.targetMode', '全局进攻目标来源', 'choice', { when:d=>configCityWarUsesGlobal(d.cityWar,'attack'), options: [['alliance', '跟随联盟已宣战目标'], ['selected', '只进攻指定城市']], help: '决定全局允许进攻哪些城市，具体顺序由进攻目标优先策略决定。' }),
    configField('cityWar.nativeCount','接续前等待原生委任次数','number',{unit:'次/队',help:'0 表示直接按城战条件检查。正数表示每队今日累计达到该次数后接续。-1 表示每队用满 VIP 委任额度后接续。'}),
    configField('cityWar.targetPriority', '全局进攻目标优先', 'choice', { when:d=>configCityWarUsesGlobal(d.cityWar,'attack'), options: [['fewestAllied', '排队接近就近，差距大选少'], ['original', '沿用集结／指定城市顺序']], help: '在目标来源允许的已宣战城市中，以本盟最少队数为基准，差0至9队的城市优先选距离舰队出发城最近的；差10队及以上不参与就近比较；计入本盟普通及优先队列、交战、已同步路途及本轮已安排舰队。多联盟同攻、无法拆分本盟数量时跳过此城。' }),
    configField('cityWar.cityRefs', '全局指定进攻城池', 'multi', { catalog: 'cityTargets', empty: '请选择当前场景城市', when: d => configCityWarUsesGlobal(d.cityWar,'attack') && d.cityWar.targetMode === 'selected', help: '只在勾选的城市中选择。场景不匹配或未被本联盟宣战时跳过。' }),
    configField('cityWar.defenceTargetMode', '全局防守目标来源', 'choice', { when:d=>configCityWarUsesGlobal(d.cityWar,'defence'), options: [['alliance', '本盟所有有效受宣战城市'], ['selected', '只防守指定城市']], help: '只有受到有效宣战且仍归本盟的城市可选出战。' }),
    configField('cityWar.defenceTargetPriority', '全局防守目标优先', 'choice', { when:d=>configCityWarUsesGlobal(d.cityWar,'defence'), options: [['original', '沿用集结或指定顺序'], ['fewestAllied', '队数少优先，接近时就近']], help: '按人数选城时，需要确认本盟的防守、交战和在途队数。' }),
    configField('cityWar.defenceCityRefs', '全局指定防守城池', 'multi', { catalog: 'cityTargets', empty: '请选择当前场景城市', when: d => configCityWarUsesGlobal(d.cityWar,'defence') && d.cityWar.defenceTargetMode === 'selected' }),
    configField('cityWar.defenceTakeover', '防守队开战接管', 'switch', { when:d=>configCityWarUses(d.cityWar,'defence'), help:'仅在服务器城战时段内，对已分配防守目标且满足派遣条件的舰队生效。若该队仍开着游戏原生委任，先关闭并回读确认，再安排驻防。' }),
    configField('cityWar.autoRepair', '耐久不足时维修', 'switch', { help: '按服务器普通维修报价核对汽油预算，维修完成后再出战。维修中的钻石加速可在下方单独开启。' }),
    configField('cityWar.repairBelowPercent', '低于此耐久比例先维修', 'number', { unit: '%', help: '还必须满足一次攻城的实际耐久消耗；已在行军、战斗、维修、驻外或其他任务中的舰队不被抢占。' }),
    configField('cityWar.maxRepairCost', '单次维修汽油上限', 'number', { unit: '汽油', when: d => d.cityWar.autoRepair, help: '0表示不限单次费用；超过非零预算就跳过整次，不假设可指定部分维修量。' }),
    configField('cityWar.repairSpeedUp', '维修钻石加速', 'switch', { help: '仅在服务器返回的城战时段内，对已参与跟随或攻守接续的舰队维修生效。需要全局钻石权限，消费计入每日钻石总额度。按当天累计加速分钟数的实际阶梯价核算。' }),
    configField('cityWar.repairSpeedUpWaitSeconds', '省钻最多等待', 'number', { unit: '秒', when: d => d.cityWar.repairSpeedUp, help: '默认最多等5秒跨过分钟计费临界点。例如剩2:01时等2秒再加速，初始费率下由30钻降至20钻；剩1:01时同理。可在此时间内自然修好时直接等待。0表示立即加速。' }),
    configField('cityWar.dispatchSpeedUp', '去程加速', 'switch', { help: '用钻石加速所选舰队前往有效城战目标的已确认行军。' }),
    configField('cityWar.dispatchTargetSeconds', '去程保留秒数', 'number', { unit: '秒', when: d => d.cityWar.dispatchSpeedUp, help: '去程剩余时间达到此值时停止加速，默认 60 秒。' }),
    configField('cityWar.returnSpeedUp', '回程加速', 'switch', { help: '用钻石加速所选舰队战后沿已确认路线的返航。' }),
    configField('cityWar.returnTargetSeconds', '回程保留秒数', 'number', { unit: '秒', when: d => d.cityWar.returnSpeedUp, help: '回程剩余时间达到此值时停止加速，默认 60 秒。' }),
    configField('cityWar.dispatchSpeedUpWaitSeconds', '行军省钻最多等待', 'number', { unit: '秒', when: d => d.cityWar.dispatchSpeedUp || d.cityWar.returnSpeedUp, help: '去程与回程共用。能在这段时间自然达到本段保留秒数时优先等待。0 表示关闭等待。' }),
    configField('cityWar.fleetSpeedLimits', '逐队加速额度', 'fleetSpeedLimits', { wide: true, foldControl: true,
      when: d => d.cityWar.fleetIds.length > 0,
      help: '每队分别设置维修加速和行军加速的每日钻石额度。去程、回程共用行军日额。留空沿用总额度，0 不设本队日上限。已保存的单次额度仍按原值生效。' }),
    configField('cityWar.petrolReserve', '出战或维修后保留汽油', 'number', { unit: '汽油' }),
    configField('cityWar.dailyPetrolLimit', '每日城战汽油预算', 'number', { unit: '汽油', help: '接续出战与工具维修共用，0表示不限额；未知请求继续占用，库存与保留量仍检查。' }),
    configField('cityWar.dailyDispatchLimit', '每日工具接续出战上限', 'number', { unit: '次', help: '至少1次，不包含游戏原生委任次数。原生额度按账号真实VIP规则读取，不固定为4。' }),
    configField('cityWar.reserveDuringWar', '城战期间为所选舰队保留任务', 'switch', { help: '有效城战时段内，优先为跟随或有有效目标的攻守接续预留舰队。已出发的舰队等空闲后再安排。' }),
    configField('cityWar.checkEverySeconds', '城战检查间隔', 'number', { unit: '秒' }),
  ] },
  { id: 'heroes', title: '英雄养成', category: 'heroes', fields: [
    configField('schedule.heroShowRewards','英雄技能展示领奖','switch',{help:'随挂机检查所有已拥有英雄的免费技能展示奖励，领取结果会回读已领名单。'}),
    configField('heroes.enabled', '养成总开关'), configField('loop.heroes', '加入自动挂机', 'switch', { help: '关闭时仍可在“英雄”页手动按本配置执行养成。' }),
    configField('heroes.level', '允许升级'), configField('heroes.star', '允许升星'), configField('heroes.skill', '允许提升技能'),
    configField('heroes.heroIds', '培养英雄与优先级', 'multi', { catalog: 'heroes', ordered:true, empty: '未选择，允许全部已拥有英雄', help:'上移或拖动已选英雄调整培养顺序；均衡升级时先补低等级，同级按名单顺序。' }),
    configField('heroExtra.useHeroList', '专项养成沿用培养名单', 'switch', { help: '专项养成按上方已选英雄的顺序检查。关闭时使用独立的专项名单和顺序。' }),
    configField('heroExtra.heroIds', '专项英雄与优先级', 'multi', { catalog: 'heroes', ordered:true, when: d => !d.heroExtra.useHeroList, help: '从上到下选择首项可执行的养成，每轮一步。空名单暂停专项养成。' }),
    configField('heroes.universal', '允许使用万能碎片'),
    configField('heroes.keepExp', '保留英雄经验', 'number'), configField('heroes.targetLevel', '目标等级', 'number', { unit: '级', help: '0 表示采用游戏当前允许的上限。' }),
    configField('heroes.levelOrder','升级顺序','choice',{options:[['current','依次升级'],['balanced','均衡升级']],help:'均衡升级先补齐等级较低的英雄，同级按培养名单的顺序轮流升一级。'}),
    configField('heroes.targetStar', '目标星级', 'number', { unit: '星', help: '0 表示采用游戏上限。' }),
  ] },
  { id:'hero-recruit', title:'英雄招募', category:'daily', keepControlFields:true, fields:[
    configField('schedule.freeRecruit','英雄免费招募'),
    configField('schedule.heroAdRecruit','英雄广告招募','switch',{help:'按今日剩余广告次数执行。支付宝、APP 仅使用已确认的免广告权益，不使用等待领取。'}),
    configField('ads.heroRecruitConfirmed','官方端已确认可免广告招募','recruitConfirmation',{
      recruit:'hero',when:()=>!!configEditor.data?.catalog?.adRecruitConfirmations?.hero,
      help:'确认支付宝或 APP 官方客户端的英雄招募入口对当前角色支持免广告后勾选。仅绑定该入口、角色、渠道与客户端版本，运行时仍核对权益。'}),
    configField('heroTickets.enabled','使用已有英雄招募券自动招募','switch'),
    configField('heroTickets.targetTimes','耗券目标','choice',{numeric:true,options:()=>recruitTargetOptions('heroTickets','heroRecruitTiers'),help:'已完成的招募均计入本赛季进度，达到所选档后停止常规耗券。军备招募按军备积分目标执行。'}),
    configField('heroTickets.batchSize','每轮招募方式','choice',{numeric:true,options:ticketRecruitOptions,help:ticketRecruitHelp}),
    configField('heroTickets.allowSingleTail','允许单抽补尾','switch',{when:d=>d.heroTickets.targetTimes>0&&d.heroTickets.batchSize>1,help:'按目标、余券和日限选批次。可用量不够十连时允许单抽，每次回读后再算。'}),
    configField('heroTickets.keepTickets','保留英雄招募券','number',{unit:'张'}),
    configField('heroTickets.dailyLimit','每日最多消耗','number',{unit:'张',help:'0 不设置常规耗券招募的每日上限，但军备英雄培养不会耗券。填正数时两者共用额度，待确认的预留也计入。'}),
    configField('schedule.ticketRecruit','用招募券补足每日招募','switch',{help:'常规耗券招募关闭时，才按每日任务缺口补足。'}),
    configField('schedule.heroRecruitRewards','领取英雄累计招募奖励','switch',{help:'只领取本赛季已达标的英雄累计招募奖励。'}),
  ]},
  { id:'antique-recruit', title:'藏品招募', category:'daily', keepControlFields:true, fields:[
    configField('schedule.freeAntiqueRecruit','藏品免费招募'),
    configField('schedule.antiqueAdRecruit','藏品广告招募','switch',{help:'按今日剩余广告次数执行。支付宝、APP 仅使用已确认的免广告权益，不使用等待领取。'}),
    configField('ads.antiqueRecruitConfirmed','官方端已确认可免广告招募','recruitConfirmation',{
      recruit:'antique',when:()=>!!configEditor.data?.catalog?.adRecruitConfirmations?.antique,
      help:'确认支付宝或 APP 官方客户端的藏品招募入口对当前角色支持免广告后勾选。仅绑定该入口、角色、渠道与客户端版本，运行时仍核对权益。'}),
    configField('antiqueTickets.enabled','使用已有藏品券自动招募','switch'),
    configField('antiqueTickets.targetTimes','耗券目标','choice',{numeric:true,options:()=>recruitTargetOptions('antiqueTickets','antiqueRecruitTiers'),help:'选择本赛季累计奖励档。已完成的免费、广告和耗券招募均以游戏进度为准，达标即停。'}),
    configField('antiqueTickets.batchSize','每轮招募方式','choice',{numeric:true,options:ticketRecruitOptions,help:ticketRecruitHelp}),
    configField('antiqueTickets.allowSingleTail','允许单抽补尾','switch',{when:d=>d.antiqueTickets.targetTimes>0&&d.antiqueTickets.batchSize>1,help:'按目标、余券和日限选批次。可用量不够十连时允许单抽，每次回读后再算。'}),
    configField('antiqueTickets.keepTickets','保留藏品券','number',{unit:'张'}),
    configField('antiqueTickets.dailyLimit','每日最多消耗','number',{unit:'张',help:'0 禁止耗券；包含已发但结果未确认的预留。'}),
    configField('schedule.antiqueRecruitRewards','领取藏品累计招募奖励'),
  ]},
  { id: 'antique', title: '藏品养成', category: 'heroes', fields: [
    configField('antique.enabled', '藏品养成总开关', 'switch', { help: '只在已有碎片、经验或金币足够时操作，不购买、不消耗钻石。结果未知时保留记录，不重复发送。' }),
    configField('antique.activate', '自动激活藏品', 'switch', { help: '使用对应藏品碎片激活；万能碎片不会自动兑换。' }),
    configField('antique.activateQualities', '激活品质', 'multi', { catalog: 'antiqueQualities', empty: '未选择，不激活' }),
    configField('antique.star', '自动升星', 'switch', { help: '按当前星级消耗对应颜色碎片；已激活藏品按品质和顺序处理。' }),
    configField('antique.starQualities', '升星品质', 'multi', { catalog: 'antiqueQualities', empty: '未选择，不升星' }),
    configField('antique.targetStar', '升星目标星级', 'number', { unit: '星', help: '0 表示升到当前配置最高星级。' }),
    configField('antique.universal', '允许万能碎片补足升星', 'switch', { help: '只在普通碎片不足时使用；不会用于激活。' }),
    configField('antique.smallGapFirst', '万能碎片优先补小缺口', 'switch', { when:d=>d.antique.universal, help:'使用同一种万能碎片升星时，先处理所需万能碎片较少的藏品，缺口相同按图鉴顺序。' }),
    configField('antique.master', '自动提升藏品大师等级', 'switch', { help: '消耗藏品大师徽章，并满足下一等级要求的总星级。' }),
    configField('antique.targetMasterLevel', '大师目标等级', 'number', { unit: '级', help: '0 表示升到当前配置最高等级。' }),
    configField('antique.suit', '自动激活/升级套装', 'switch', { help: '普通套装需集齐本套装藏品；红色套装至少激活 2 件。升级消耗金币和对应颜色藏品经验。' }),
    configField('antique.suitQualities', '套装品质', 'multi', { catalog: 'antiqueQualities', empty: '未选择，不升级套装' }),
    configField('antique.goldReserve', '套装升级后保留金币', 'number', { unit: '金币' }),
    configField('antique.dailyGoldLimit', '每日套装金币预算', 'number', { unit: '金币', help: '0 表示不限额；跨日重置，未确认的消耗仍占预算。' }),
    configField('antique.maxActions', '每轮最多执行动作', 'number', { unit: '项', help: '包含激活、升星、大师和套装升级。' }),
    configField('antique.checkEverySeconds', '藏品检查间隔', 'number', { unit: '秒' }),
  ] },
  { id: 'tasks-rewards', title: '任务成就', category: 'daily', fields: [
    configField('tasks.main', '领取主线奖励'), configField('tasks.branch', '领取支线奖励'), configField('tasks.achievements', '领取成就奖励'),
  ] },
  { id: 'daily-actions', title: '竞技场', category: 'daily', fields: [
    configField('schedule.arena','竞技场挑战','switch',{help:'按下方目标使用已有挑战券。只读预览可查看今日次数、冲榜档位和战报。'}),
    configField('schedule.arenaTopBonus','领取竞技场冲榜奖励','switch',{help:'按服务器记录的历史最高名次领取本期达标档位。'}),
    configField('dailies.arenaFastClimb','赛季初快速冲榜','switch',{help:'开启竞技场挑战后，冲榜时段内优先挑战符合战力条件的最高排名，每轮最多 3 场。战败、名次未提升或结果待确认时停止本轮。冲榜结束后恢复下方挑战目标。'}),
    configField('dailies.arenaMode','竞技场挑战目标','choice',{
      options:[['daily','完成日常任务（通常 3 次）'],['reward','打满每日奖励挑战（10 次）']],
      help:'当天挑战总数包含游戏内已完成的挑战。已有挑战券用完后等待补充。',
    }),
    configField('dailies.arenaDailyLimit','每日自动挑战上限','number',{unit:'次',help:'包含游戏已记录的手动挑战。0 暂停。-1 沿用所选目标，快速冲榜时默认 10 次。冲榜可另填上限。'}),
    configField('dailies.arenaSweepLower','扫荡低排名对手','switch',{help:'与挑战共用挑战券保留量。普通挑战达到上限或没有合适对象后检查扫荡。'}),
    configField('dailies.arenaSweepLimit','每日自动扫荡上限','number',{unit:'次',when:d=>d.dailies.arenaSweepLower,help:'只统计本工具扫荡，待确认的扫荡也占用次数。填 0 暂停。'}),
    configField('dailies.arenaTarget','选对手策略','choice',{options:[['weakest','优先战力最低'],['rank','优先排名最高']]}),
    configField('dailies.arenaMaxPowerPercent','对手战力上限','number',{unit:'%',help:'按己方竞技场战力计算。70 表示只选战力不超过己方 70% 的对手。0 表示不限。'}),
    configField('dailies.arenaKeepTickets','保留竞技场挑战券','number',{unit:'张',help:'每场用 1 张，余量达到保留值时等待。'}),
  ] },
  { id: 'rewards', title: '每日任务与福利', category: 'daily', keepControlFields: true, fields: [
    configField('dailies.enabled', '日常总开关', 'switch', { help: '控制本组每日任务与奖励。基地页的付费点金独立设置。' }), configField('dailies.claimTasks', '领取每日任务奖励'),
    configField('dailies.claimDailyChest', '领取每日活跃宝箱'), configField('dailies.claimWeeklyChest', '领取每周活跃宝箱'), configField('dailies.claimGift', '领取每日免费赠礼'),
    configField('schedule.vipDailyGift','VIP每日免费礼包'),
    configField('dailies.vipRewardScope','VIP 免费礼包范围','choice',{parent:'schedule.vipDailyGift',options:[['current','当前档'],['all','全部已解锁档']],help:'只领取游戏尚未标记为已领取的免费档位。旧账号默认沿用当前档。'}),
    configField('schedule.freeGold','免费点金'),
    configField('schedule.comicDrama','漫剧奖励'),
    configField('schedule.mail','邮件附件'),
    configField('dailies.mailAttachmentsOnly','仅领取附件，保留无附件通知未读','switch',{parent:'schedule.mail',help:'逐封核对邮件编号。有待确认的旧邮件时，其他邮件仍可领取。关闭时也处理普通未读邮件。'}),
    configField('schedule.afk','闯关挂机收益','switch',{help:'按领取间隔或收益存满时间领取，已达到等级的奖励同时核对。'}),
    configField('afk.claimIntervalHours','挂机收益领取间隔','number',{unit:'小时',help:'0 表示存满再领。设置小时数后，收益提前存满则按游戏时间先领取。'}),
    configField('schedule.afkUpgrade','自动升级挂机等级','switch',{help:'默认关闭。按主线解锁的挂机等级和现有定位芯片选择 1、5 或 10 级档位。'}),
    configField('afk.keepChips','保留定位芯片','number',{unit:'枚'}),
    configField('afk.maxLevelsPerRound','每轮升级上限','number',{unit:'级'}),
    configField('welfareExtras.enabled','补充福利总开关'),
    configField('welfareExtras.dailyLimit','每日操作上限','number',{help:'0 暂停。月卡、赛季卡、商城闯关，以及归入各活动的战令、皮肤、回归、转盘和硅晶等补充福利共用此额度。'}),
    configField('welfareExtras.monthCard','已生效普通与高级月卡每日奖励','switch',{help:'按服务器卡种和今日领取状态分别处理，不购买或续费。'}),
    configField('welfareExtras.seasonCard','已购赛季卡每日奖励','switch',{help:'在游戏内选满并覆盖各奖励组后领取。'}),
    configField('activityAutomation.adRewards','广告奖励总开关','switch',{help:'统一控制广告领取、广告招募、广告加速、试炼广告扫荡和活动广告奖励，手动与挂机均适用。开启后优先使用已确认的免广告权益，无权益时按下方等待授权处理。'}),
    configField('ads.noPrivilege','无免广告权益时也等待领取','switch',{help:'默认关闭。开启后提交广告申请，不播放视频，等待后请求领奖；不是游戏客户端正常流程，可能被识别并处罚账号，等待不保证成功。整轮所有入口共用一次无权益等待，手动和自动都遵守5分钟拒绝冷却；暂停、断线、关闭本开关或对应任务会取消后续领奖。'}),
    configField('ads.waitSeconds','广告申请后等待','number',{unit:'秒',when:d=>d.ads.noPrivilege,help:'默认15秒，范围5–120秒。等待占用账号操作队列；有权益账号不等待。期间改动此值取消本次后续领取。'}),
    configField('schedule.afkAd','领取挂机广告收益','switch',{help:'需要渠道支持。有免广告权益立即领取，无权益须允许等待领取。'}),
  ] },
  { id:'discount-shop',title:'折扣商店',category:'daily',keepControlFields:true,fields:[
    configField('discountShop.rules','商品与购买条件','shopRules',{wide:true,help:'按游戏商品名称选择。达到折后百分比或单份钻石价上限即可；填写任一项。折后 30% 即 3 折。'}),
    configField('discountShop.dailyDiamondLimit','折扣店自动购买每日额度','number',{unit:'钻',help:'0 禁止自动花钻。仍受全局钻石日限和保留量约束。'}),
    configField('discountShop.freeRefresh','没有命中时使用免费刷新','switch'),
    configField('discountShop.fallbackCheapest','最后一轮免费货架兜底买一件','switch',{help:'当天从未命中规则时才挑最低价商品。每日最多一次，仍受消费额度约束。'}),
  ] },
  { id:'ad-shop', title:'广告商店', category:'daily', shop:'ad', fields:[] },
  ...scheduledShops.map(shop => ({
    id:shop.id+'-shop', title:shop.name+'商店', category:'daily', shop:shop.id, keepControlFields:true,
    help:'每天按一个北京时间点检查。商品从上到下执行，达到每日份数或售罄后检查下一件。',
    fields:[
      configField('shopSweep.'+shop.id,'自动扫货规则','shopSweep',{shop:shop.id,wide:true}),
    ],
  })),
  { id:'worldBoss',title:'世界Boss',category:'world',fields:[
    configField('worldBoss.enabled','每日自动连战'),
    configField('schedule.worldBossRewards','领取伤害达标奖励'),
    configField('worldBoss.presetIds','自动连战预设顺序','worldBossLineups',{help:'按勾选顺序由原舰队逐套挑战，每套一场，返航核对后再打下一场。取消勾选再勾选可调顺序。未选择或预设失效时不派遣。'}),
    configField('worldBoss.fixedTime','固定挑战时间','switch',{help:'关闭时沿用原检查节奏。开启时每天到达北京时间设定时点后才检查，若暂不能出战，当天可再查。'}),
    configField('worldBoss.startMinute','每日挑战时间（北京时间）','time',{when:d=>d.worldBoss.fixedTime}),
    configField('worldBoss.minDurabilityPercent','最低耐久','number',{unit:'%',help:'0表示不设百分比门槛，仍须有耐久。'}),
    configField('worldBoss.petrolReserve','汽油保留量','number',{unit:'汽油',help:'0表示不保留，仍核对实际库存和其他任务待确认费用。'}),
  ]},
  { id:'resource-field-upgrade',title:'资源地',category:'world',fields:[
    configField('resources.autoUpgradeFields','开启资源田更新','switch',{help:'开启后，托管在基地总开关和「资源田更新」挂机开关开启时，每轮处理一笔。'}),
    configField('resources.fieldRefillAfterLoss','失地后自动补齐','switch',{help:'已占田失守或从本人列表消失后，开启时按占领比例补齐。关闭时为失地保留名额，其他空位和旧田升级照常处理。'}),
    configField('resources.fieldUpgradeStartMinute','执行开始（北京时间）','time'),
    configField('resources.fieldUpgradeEndMinute','执行结束（北京时间）','time',{help:'开始与结束相同表示全天，支持跨午夜。在时段内发起的同一笔替换可以收尾。'}),
    configField('resources.fieldUpgradeFleetIds','更新参与舰队','multi',{catalog:'expeditionFleets',empty:'自动选一支空闲舰队',help:'选择多支舰队后，各队可同时占领不同地块。只使用空闲且可调度的舰队，任务顺序在舰队调度中设置。'}),
    configField('resources.fieldShares','资源地目标配比','fieldRatio',{wide:true,help:'三类合计 10 份，5 表示一半。补占和换田共用配比，只用高级田换低级田。已确认失效的田单独放弃。编辑并保存后使用新配比，旧配置不自动改写。'}),
  ]},
  { id:'fleet-dispatch',title:'舰队调度',category:'world',fields:[configField('fleetDispatch.priority','任务优先顺序','dispatchOrder',{wide:true,help:'从上到下检查，已出征舰队不抢占。有效城战时段预留优先；已启动首杀对较低优先级任务预留舰队，无目标后释放。巨轮跟随独立排序；当天世界Boss首战完成后释放舰队。'})]},
  { id: 'runtime', title: '运行安排', category: 'runtime', fields: [
    configField('loop.tasks', '领取主线、支线与成就'), configField('loop.dailies', '日常行动与钻石点金', 'switch', { help: '控制英雄免费/招募券招募、免费点金、竞技场、海盗日常、折扣店及钻石点金。开启本项不会单独触发消费：钻石点金还需开启基地中的付费点金及钻石总开关，并满足次数、余额和预算限制。' }), configField('loop.world', '基地生产与收取', 'switch', { help: '控制建筑、工厂、居民订单、农田、贸易港、漂浮物与采集船等基地动作，各分项开关仍有效。不是整个挂机的总开关；暂停全部托管请用页面的“暂停托管”。' }),
  ] },
];

function configValueAt(settings, key) { return key.split('.').reduce((value, part) => value?.[part], settings); }
function configGet(key) { return configValueAt(configEditor.draft, key); }
function configLineupOptions() {
  return [['', '当前游戏阵容'], ...(configGet('lineups.presets') ?? []).map(preset => [preset.id, preset.name])];
}
function configStageLineupPicker(label, selection, change, {ordered=false}={}) {
  const picker=el('details',ordered?'config-multi':'config-multi config-trial-picker'), summary=el('summary'),
    panel=el('div','config-multi-panel'), choices=el('div','config-option-list'), checks=[];
  const options = configLineupOptions().slice(1);
  if(ordered)for(const id of selection())if(!options.some(row=>row[0]===id))options.push([id,'预设已失效']);
  summary.setAttribute('aria-label',label);
  const refresh = () => {
    const selected=selection();
    const order=[...selected];
    summary.textContent=ordered
      ? order.map((id,index)=>(index+1)+'. '+(options.find(row=>row[0]===id)?.[1]??'预设已失效')).join('、')||'选择阵容预设'
      : selected.size?'阵容 · '+selected.size+' 套':'当前阵容';
    for(const [id,input,text,name] of checks){
      input.checked=selected.has(id);
      if(ordered)text.textContent=input.checked?(order.indexOf(id)+1)+'. '+name:name;
    }
  };
  for (const [value, name] of options) {
    const row=el('label','config-option'), input=el('input');input.type='checkbox';
    input.onchange=()=>{
      const selected=selection();
      if(input.checked)selected.add(value);else selected.delete(value);
      change([...selected]);
      refresh();
    };
    const text=el('span','',name);
    if(ordered)input.setAttribute('aria-label',name);
    checks.push([value,input,text,name]);row.append(input,text);choices.append(row);
  }
  if(!options.length)choices.append(el('span','dim','暂无保存的阵容'));
  panel.append(choices);picker.append(summary,panel);
  refresh();
  return {picker, refresh};
}
function configCityWarFollowFleets() {
  const ids = new Set([
    '1远征船', '2远征船', '3远征船',
    ...(configEditor.data.catalog.expeditionFleets ?? []).map(row => row.value),
    configGet('cityWar.followDefault'), ...Object.values(configGet('cityWar.fleetFollow') ?? {}),
  ].filter(id => /^[1-9]\d{0,8}远征船$/.test(id)));
  return [...ids].map(id => [id, '跟随盟友 ' + id.slice(0, -3) + ' 队']);
}
const configCityWarModes = [['attack', '进攻'], ['defence', '防守'], ['follow', '跟随']];
function configCityWarGlobalMode(war) {
  if (war.mode && war.mode !== 'legacy') return war.mode;
  return war.enabled || war.defenceEnabled || war.followEnabled ? 'legacy' : 'off';
}
function configCityWarDefaultModes() {
  return configCityWarModeSelection(configEditor.draft.cityWar)
    ? configCityWarModes : [['', '请选择全局模式', true], ...configCityWarModes];
}
function configCityWarModeSelection(war) {
  const mode = configCityWarGlobalMode(war);
  if (mode !== 'legacy') return mode === 'off' ? '' : mode;
  if (war.followEnabled && war.followPlayerId && war.followDefault !== 'off') return 'follow';
  if (war.enabled && war.defenceEnabled) return '';
  return war.enabled ? 'attack' : war.defenceEnabled ? 'defence' : '';
}
function configCityWarUsesGlobal(war, mode) {
  return configCityWarModeSelection(war) === mode;
}
function configCityWarFleetSetting(war, id) {
  return war.fleetModes?.[id] ?? (configCityWarGlobalMode(war) === 'legacy' ? 'legacy' : 'inherit');
}
function configCityWarLegacyFollow(war, id) {
  const override = configCityWarFleetSetting(war, id) === 'legacy' ? war.fleetFollow?.[id] : null;
  return override && override !== 'inherit' ? override : war.followDefault ?? 'same';
}
function configCityWarFleetUses(war, id, mode) {
  const setting = configCityWarFleetSetting(war, id);
  if (setting !== 'inherit' && setting !== 'legacy') return setting === mode;
  const global = configCityWarGlobalMode(war);
  if (global !== 'legacy') return global === mode;
  const follow = war.followEnabled && configCityWarLegacyFollow(war, id) !== 'off';
  if (mode === 'follow') return follow;
  if (follow && war.followPlayerId) return false;
  const role = setting === 'legacy' ? war.fleetRoles?.[id] : 'inherit';
  return mode === 'attack' ? war.enabled && role !== 'defence' : war.defenceEnabled && role !== 'attack';
}
function configCityWarFleetSelection(war, id) {
  const setting = configCityWarFleetSetting(war, id);
  if (setting !== 'legacy') return setting;
  const role = war.fleetRoles?.[id], follow = war.fleetFollow?.[id];
  if (configCityWarFleetUses(war, id, 'follow') && war.followPlayerId)
    return follow && follow !== 'inherit' ? 'follow' : 'inherit';
  const global = configCityWarModeSelection(war);
  if (role === 'attack' || role === 'defence') {
    if (!configCityWarFleetUses(war, id, role)) return '';
    return global === role && !war.fleetTargets?.[id]?.[role] ? 'inherit' : role;
  }
  if (global === 'follow') {
    if (war.enabled && war.defenceEnabled) return '';
    return war.enabled ? 'attack' : war.defenceEnabled ? 'defence' : '';
  }
  return 'inherit';
}
function configCityWarUses(war, mode) {
  const ids = war.fleetIds ?? [];
  return ids.length ? ids.some(id => configCityWarFleetUses(war, id, mode)) : configCityWarUsesGlobal(war, mode);
}
function configCityWarAllyInFleet() {
  const war = configEditor.draft?.cityWar;
  return !!war && !configCityWarUsesGlobal(war, 'follow') &&
    (war.fleetIds ?? []).some(id => configCityWarFleetSelection(war, id) === 'follow');
}
function configClearFieldErrors() {
  configEditor.errors = {};
  configEditor.errorScope = null;
  for (const widget of configEditor.widgets.values()) widget.clearError?.();
}
function configSet(key, value) {
  const [group, field] = key.split('.');
  configEditor.draft[group][field] = value;configEditor.previewSummary=null;
  if (key === 'guildMutual.memberIds') {
    const mutual = configEditor.draft.guildMutual;
    mutual.memberGiftLimits = Object.fromEntries(Object.entries(mutual.memberGiftLimits ?? {}).filter(([id]) => value.includes(id)));
  }
  if (key === 'farm.autoPlant' && value) configEditor.draft.farm.customPlant = false;
  if (key === 'farm.customPlant' && value) configEditor.draft.farm.autoPlant = false;
  const revisionError = configEditor.errors.revision;
  const widget = configEditor.widgets.get(key);
  if (widget?.error.dataset.inputValidity && [...widget.row.querySelectorAll('input[type=number]')].every(input => input.checkValidity())) {
    delete configEditor.errors[key];
    widget.clearError();
  }
  if (!revisionError && !configIsDirty() && Object.keys(configEditor.errors).length) {
    const scope = configEditor.errorScope;
    configClearFieldErrors();
    if (scope) movedSettingsMessage(scope, '');
    else configMessage('');
  } else if (!revisionError && Object.hasOwn(configEditor.errors, key) && key !== 'cityWar.fleetTargets') {
    configRecheckErrors();
  }
  configRenderUsage();
  if ($('config-preview-result').childNodes.length) clear($('config-preview-result')).append(el('p', 'config-help', '草稿已更改，请重新预览计划。'));
  if (feedbackKind('config-message') === 'success') configMessage('');
  if (widget && $('activity-hub-fields').contains(widget.row) && $('activity-hub-config-message').dataset.kind === 'success')
    movedSettingsMessage(activitySettingsScope(), '');
  configUpdateVisibility();
  configUpdateState();
}

function configRecheckErrors() {
  clearTimeout(configEditor.recheckTimer);
  const account = current, serial = configEditor.serial, errors = configEditor.errors;
  const revision = configEditor.data.revision, scope = configEditor.errorScope;
  configEditor.recheckTimer = setTimeout(async () => {
    if (account !== current || serial !== configEditor.serial || errors !== configEditor.errors || configEditor.busy) return;
    const draft = JSON.stringify(configEditor.draft);
    let remaining;
    try {
      await call('/api/settings/validate', { method:'POST', body:JSON.stringify({ settings:configEditor.draft, recheck:true }) }, { quiet:true });
      remaining = {};
    } catch (error) { remaining = error.fields; }
    if (!remaining || account !== current || serial !== configEditor.serial || errors !== configEditor.errors ||
        revision !== configEditor.data?.revision || JSON.stringify(configEditor.draft) !== draft || configEditor.busy) return;
    for (const key of Object.keys(errors)) {
      if (remaining[key] || key === 'cityWar.fleetTargets' || key === 'revision') continue;
      delete errors[key];
      const field = key === 'factory.speedUpSources' ? 'factory.demandPriority'
        : key === 'cityWar.followPlayerId' && configCityWarAllyInFleet() ? 'cityWar.fleetModes' : key;
      configEditor.widgets.get(field)?.clearError();
    }
    if (!Object.keys(errors).length && !Object.keys(remaining).length) {
      if (scope) movedSettingsMessage(scope, '');
      else if (feedbackKind('config-message') === 'error') configMessage('');
    }
    configUpdateVisibility();
  }, 250);
}
function configIsDirty() { return !!configEditor.draft && JSON.stringify(configEditor.draft) !== JSON.stringify(configEditor.baseline); }
function setParkedConfigValue(draft, key, value) {
  const parts = key.split('.'), field = parts.pop();
  const group = parts.reduce((settings, part) => settings?.[part], draft);
  if (group && Object.hasOwn(group, field)) group[field] = structuredClone(value);
}
function parkConfigDraft() {
  const { owner, baseline, draft, data } = configEditor;
  if (!owner || !data || !draft || !accounts.some(account => account.id === owner)) return;
  const edits = [];
  for (const [group, fields] of Object.entries(draft)) {
    const keys = Object.keys(fields).flatMap(field => group === 'shopSweep'
      ? Object.keys(fields[field]).map(part => [group,field,part].join('.')) : [group + '.' + field]);
    for (const key of keys) {
      const saved = configValueAt(baseline, key), value = configValueAt(draft, key);
      if (JSON.stringify(value) === JSON.stringify(saved)) continue;
      const before = configDraftConflicts.has(key) ? configDraftConflicts.get(key) : saved;
      edits.push({ key, before, value });
    }
  }
  if (edits.length) parkedConfigDrafts.set(owner, structuredClone({ edits,
    assignmentEndTime:data.cityWarAssignment?.endTime ?? null, unresolved:[...configDraftConflicts.keys()] }));
  else parkedConfigDrafts.delete(owner);
}

function restoreConfigDraft(data, parked) {
  configDraftConflicts.clear();
  const draft = structuredClone(data.settings);
  for (const { key, before, value } of parked?.edits ?? []) {
    const saved = configValueAt(draft, key);
    if (saved === undefined) continue;
    if (JSON.stringify(saved) === JSON.stringify(value)) continue;
    if (parked.unresolved.includes(key) || JSON.stringify(saved) !== JSON.stringify(before) ||
        (key.startsWith('cityWar.') && parked.assignmentEndTime !== (data.cityWarAssignment?.endTime ?? null)))
      configDraftConflicts.set(key, before);
    setParkedConfigValue(draft, key, value);
  }
  return draft;
}

function reviewConfigDraftConflicts(keys) {
  const draft = configEditor.draft, data = configEditor.data;
  const choices = new Map();
  const rows = keys.map(key => {
    const [group, field, detail] = key.split('.');
    const shopLabel = group === 'shopSweep' && scheduledShops.find(shop => shop.id === field)?.name;
    const label = shopLabel ? shopLabel + '商店 · ' + ({rules:'商品清单',times:'扫货时间',enabled:'定时扫货',budgets:'货币每日上限'}[detail] ?? detail)
      : configEditor.fields.get(key)?.label ?? key;
    const saved = configValueAt(data.settings, key), local = configGet(key);
    const text = value => value == null ? '—' : typeof value === 'boolean' ? (value ? '开' : '关')
      : typeof value === 'object' ? JSON.stringify(value) : String(value);
    const pick = el('select','config-select');
    pick.setAttribute('aria-label', label + '使用的值');
    pick.add(new Option('请选择','')); pick.add(new Option('保留草稿','draft')); pick.add(new Option('采用已保存值','saved'));
    choices.set(key, pick);
    pick.onchange = () => { $('m-ok').disabled = [...choices.values()].some(input => !input.value); };
    return [label, el('span','break-all',text(local)), el('span','break-all',text(saved)), pick];
  });
  openConfirm('核对草稿冲突', [el('p','dim','以下设置在编辑期间发生变化。选择各项要保留的值，核对后再保存。'),
    table(['设置','草稿','已保存','选择'],rows)], () => {
    if (draft !== configEditor.draft || data !== configEditor.data || configEditor.owner !== current)
      throw Error('当前角色或配置已变化，请重新核对');
    for (const [key, choice] of choices) {
      if (choice.value === 'saved') setParkedConfigValue(draft, key, configValueAt(data.settings, key));
      configDraftConflicts.delete(key);
    }
    configRender();
    configMessage('已按选择更新草稿。');
  }, '应用到草稿');
  $('m-ok').disabled = true;
}
function configVisible() { return !$('tab-settings').classList.contains('hidden'); }
function configMessage(text, kind = 'info') {
  showFeedback('config-message', text, kind);
}
function configBusy(value) {
  configEditor.busy = value;
  for (const id of ['config-save', 'config-import', 'config-export', 'config-reload', 'config-preview', 'config-history']) $(id).disabled = value || configEditor.loading || !configEditor.draft;
  $('config-save').setAttribute('aria-busy', String(value));
}
function configUpdateState() {
  for (const key of configDraftConflicts.keys()) {
    if (JSON.stringify(configGet(key)) === JSON.stringify(configValueAt(configEditor.baseline, key))) configDraftConflicts.delete(key);
  }
  const dirty = configIsDirty();
  const node = $('config-state'); node.dataset.dirty = String(dirty);
  node.textContent = configEditor.loading ? '正在载入…' : configEditor.busy ? '正在处理…' : dirty
    ? '有未保存更改' + (configDraftConflicts.size ? ' · ' + configDraftConflicts.size + ' 项保存前需核对' : '') : '';
  node.hidden = !node.textContent;
  node.title = node.textContent;
  const recovery = configEditor.data?.recovery;
  const recoveryNotice = $('config-recovery');
  recoveryNotice.textContent = recovery?.message ?? '';
  recoveryNotice.hidden = !recovery;
  $('config-save').disabled = configEditor.busy || configEditor.loading || !configEditor.draft || (!dirty && !!configEditor.data?.revision && !recovery);
  $('config-history').disabled = configEditor.busy || configEditor.loading || !configEditor.draft || !current;
  const at = configEditor.data?.savedAt;
  $('config-saved-time').textContent = at ? '上次保存：' + new Date(at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '';
  paintActivitySettingsState();
  $('config-merchant-presets')?.paint();
}

function configMilitaryRanking(id = 'config-military-ranking', visible = () => configVisible() &&
  configEditor.selectedGroups[configEditor.category] === 'military-week') {
  const account = current, root = el('section', 'config-military-ranking');
  root.id = id;
  const header = el('div', 'bar');
  const button = configButton('刷新榜单', () => void root.loadRanking(true,manualRefreshCall));
  const status = el('p', 'dim', '等待查看榜单'); status.setAttribute('role', 'status');
  const body = el('div');
  header.append(el('strong', '', '军备竞赛排行'), button);
  root.append(header, status, body);
  let nextRead = 0, scope;
  const reset = () => {
    clear(body);
    delete root.dataset.hasMine;
    delete root.dataset.hasEndTime;
  };
  root.loadRanking = async (force = false, queryApi = call) => {
    const active = () => root.isConnected && account === current && visible();
    if (!active() || button.disabled) return;
    const readScope = activityAccountScope();
    if (scope !== readScope) { reset(); scope = readScope; nextRead = 0; }
    if (!account || !snapshot.connected || snapshot.paused) {
      reset(); status.textContent = '账号连接后可查看榜单'; nextRead = 0; return;
    }
    if (!force && Date.now() < nextRead) return;
    button.disabled = true;
    nextRead = Date.now() + 30000;
    status.textContent = '正在读取榜单…';
    try {
      const view = await queryApi('/api/activity-ranks/view?key=week-cross&connectedOnly=1', undefined, {quiet:true});
      if (!active() || readScope !== activityAccountScope() || !snapshot.connected || snapshot.paused) return;
      const goalsOpen = body.querySelector('[data-rank-goals]')?.open ?? false;
      const rowsOpen = body.querySelector('[data-rank-rows]')?.open ?? false;
      reset();
      const loadedAt = Date.now();
      const untilSettle = view.status === 'active' && view.endTime ? Math.max(0, (view.endTime - view.checkedAt) * 1000) : 30000;
      nextRead = loadedAt + Math.min(untilSettle, 30000);
      status.textContent = [view.subjectName || '主题待同步', view.roomLevel ? '房间 ' + view.roomLevel + ' 级' : '', view.endTime ? '结算 ' + when(view.endTime * 1000) : '', view.reason].filter(Boolean).join(' · ');
      if (view.endTime) root.dataset.hasEndTime = 'true';
      if (view.status !== 'active') return;
      if (view.mine?.score != null) root.dataset.hasMine = 'true';
      const score = value => value == null ? '—' : String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      if (view.mine || !view.reason) body.append(el('p', 'dim', view.mine ? `本人第 ${view.mine.rank ?? '—'} 名 · 积分 ${score(view.mine.score)}` : '服务器榜单未列出本人'));
      if (view.goals?.length) {
        const next = view.goals.find(goal => goal.met === false);
        const status = next ? `第 ${next.tier} 档 · ${score(view.mine?.score)} / ${score(next.score)} 分`
          : view.goals.every(goal => goal.met) ? '已达到全部积分档位' : '本人积分待同步';
        const goals = el('details');
        goals.dataset.rankGoals = '';
        goals.open = goalsOpen;
        goals.append(el('summary', '', '积分奖励档位 · ' + status), table(['档位', '所需积分', '进度'],
          view.goals.map(goal => [goal.tier, score(goal.score), goal.met === true ? '已达标' : goal.met === false ? '未达标' : '待同步'])));
        body.append(goals);
      }
      if (view.rows.length) {
        const details = el('details');
        details.dataset.rankRows = '';
        details.open = rowsOpen;
        details.append(el('summary', '', '榜单 · ' + view.rows.length + ' 人'), table(['名次','玩家','积分'],
          view.rows.map(row => [row.rank ?? '—', row.name + (row.own ? '（我）' : ''), score(row.score)])));
        body.append(details);
      }
    } catch (error) {
      if (active() && readScope === activityAccountScope()) { reset(); status.textContent = error.message; }
    } finally { button.disabled = false; }
  };
  return root;
}

async function syncContinuousSettings(account) {
  const previous = configEditor.data;
  if (configEditor.owner !== account || configEditor.busy || !configEditor.baseline?.loop.rounds) return;
  const latest = await call('/api/settings?account=' + encodeURIComponent(account));
  if (account !== current || configEditor.data !== previous || configEditor.busy || latest.revision !== previous.revision + 1) return;
  const expected = structuredClone(configEditor.baseline);
  expected.loop.rounds = 0;
  if (JSON.stringify(expected) !== JSON.stringify(latest.settings)) return;
  configEditor.data = latest;
  configEditor.baseline = expected;
  configEditor.draft.loop.rounds = 0;
  configUpdateState();
}

function movedSettingsMessage(scope, text, kind = 'info') {
  if (activityHubDefinitions.has(scope)) {
    if ($('activity-hub-detail').dataset.activity !== scope) return;
    const message = $('activity-hub-config-message');
    message.textContent = text;
    message.dataset.kind = kind;
    message.classList.toggle('bad', kind === 'error');
    message.hidden = !text;
    return;
  }
  showFeedback(scope + '-message', text, kind);
}
function configRevealTab(tab) {
  const bar = tab.parentElement, item = tab.getBoundingClientRect(), bounds = bar.getBoundingClientRect();
  if (!bounds.width || !item.width) return;
  if (item.left < bounds.left + 4) bar.scrollLeft -= bounds.left + 4 - item.left;
  else if (item.right > bounds.right - 4) bar.scrollLeft += item.right - bounds.right + 4;
}

const configNativeWorkGroups = {
  factory: {
    title: '工厂游戏内生产',
    help: '双倍生产随小月卡的第二生产位权益生效。单座工厂的游戏内自动生产目标在资源页设置。',
    pending: '游戏内生产待核对',
  },
  farm: {
    title: '游戏内自动种植',
    help: '开启后由游戏自动种植。启用控制台的自定义种植时，挂机会暂停游戏内自动种植。',
    toggle: true,
  },
  forge: {
    title: '游戏内自动锻造',
    help: '开启后由游戏按自身规则锻造。控制台会跳过该厂的下单、领取和加速，配方和预算只约束控制台挂机。',
    toggle: true,
  },
  pet: {
    title: '游戏内自动培育',
    help: '达到对应 VIP 等级后可由游戏自动培育海兽，生效条件和消耗遵循游戏规则。',
    toggle: true,
  },
  radar: {
    title: '联盟情报一键领取',
    help: '已加入联盟、角色达到 30 级且小月卡有效时，可使用一键领取已完成的情报奖励。',
    pending: '一键领取权益待核对',
  },
  'daily-challenges': {
    title: '试炼月卡扫荡权益',
    help: '有效月卡增加对应的游戏普通扫荡次数，次数与费用按服务器状态和报价核对。',
    pending: '月卡扫荡权益待核对',
  },
};

function configNativeWorkHeading(kind) {
  const { title, help, toggle, pending = '游戏内自动待核对' } = configNativeWorkGroups[kind];
  const host = el('span', 'config-native-work-title');
  host.id = 'config-native-work-' + kind;
  const status = el('span', 'config-native-work-note', '（' + pending + '）');
  status.id = host.id + '-status';
  status.setAttribute('role', 'status');
  host.append(status);
  if (toggle) {
    const button = $('config-switch-template').content.firstElementChild.cloneNode(true);
    button.setAttribute('aria-label', title + '总开关');
    button.setAttribute('aria-describedby', status.id);
    button.setAttribute('aria-haspopup', 'dialog');
    button.hidden = true;
    host.append(button);
  }
  host.append(makeHelpTip(title, help));
  return host;
}

async function refreshConfigNativeWork() {
  const kind = configEditor.selectedGroups[configEditor.category], account = current;
  if (!Object.hasOwn(configNativeWorkGroups, kind) || !account || configEditor.owner !== account || !configVisible()) return;
  const host = $('config-native-work-' + kind);
  if (!host || host.loading) return;
  const status = host.querySelector('[role="status"]');
  const switchButton = host.querySelector('[role="switch"]');
  const info = host.querySelector('.help-tip');
  const { title, help, pending = '游戏内自动待核对' } = configNativeWorkGroups[kind];
  const currentPanel = () => account === current && host.isConnected;
  host.loading = true;
  if (switchButton) switchButton.disabled = true;
  try {
    const data = await call('/api/world/native-work?kind=' + kind, undefined, { quiet: true });
    if (!currentPanel()) return;
    const partial = data.partial === true, enabled = data.enabled === true || partial;
    const known = partial || typeof data.enabled === 'boolean';
    const defaultStatus = partial ? '部分开启游戏内自动' : !known ? pending
      : enabled ? '已开启游戏内自动' : '游戏内自动未开启';
    if (typeof data.status === 'string' && data.status) status.textContent = '（' + data.status + '）';
    else status.textContent = '（' + defaultStatus + '）';
    info.dataset.helpText = data.detail ? help + '\n' + data.detail : help;
    if (switchButton) {
      const canEnable = data.canEnable === true, canDisable = data.canDisable === true;
      const target = partial ? (canEnable && canDisable ? null : canEnable) : !enabled;
      switchButton.hidden = !known || data.supported === false;
      switchButton.disabled = target !== null && (target ? !canEnable : !canDisable);
      switchButton.setAttribute('aria-label', title + '总开关' + (partial ? '（部分开启）' : ''));
      configPaintSwitch(switchButton, enabled);
      if (partial) switchButton.dataset.state = 'mixed';
      switchButton.onclick = () => void openNativeModuleWork(kind, target, switchButton);
    }
  } catch (error) {
    if (!currentPanel()) return;
    status.textContent = '（' + pending + '）';
    info.dataset.helpText = help + '\n' + (error.message || '当前暂时无法同步游戏内状态。');
    if (switchButton) switchButton.hidden = true;
  } finally {
    host.loading = false;
  }
}

function configActivate(category, focus = false, writeHash = true, first = false, requestedGroup = null) {
  if (!Object.hasOwn(configCategories, category)) return;
  closeHelpTip(false);
  const changed = category !== configEditor.category;
  if (changed) clear($('config-preview-result'));
  configEditor.category = category;
  for (const node of document.querySelectorAll('[data-config-tab]')) {
    const selected = node.dataset.configTab === category;
    node.setAttribute('aria-selected', String(selected)); node.tabIndex = selected ? 0 : -1;
    if (selected) { if (focus) node.focus({ preventScroll: true }); configRevealTab(node); }
  }
  for (const node of document.querySelectorAll('[data-config-panel]')) node.hidden = node.dataset.configPanel !== category;
  const choices = [...configEditor.groups.values()].filter(group => group.category === category);
  const firstId = $('config-panel-' + category)?.menuFamilies?.[0]?.groups[0] ?? choices[0]?.id;
  const previous = configEditor.selectedGroups[category];
  const selectedId = requestedGroup ?? (!first && choices.some(group => group.id === previous) ? previous : firstId);
  if (selectedId) configActivateGroup(selectedId, false, writeHash, changed);
}
function configActivateGroup(id, focus = false, writeHash = true, forcePreview = false) {
  const group = configEditor.groups.get(id);
  if (!group || group.category !== configEditor.category) return;
  closeHelpTip(false);
  const changed = configEditor.selectedGroups[group.category] !== id;
  configEditor.selectedGroups[group.category] = id;
  const panel = $('config-panel-' + group.category);
  const family = panel.menuFamilies.find(item => item.groups.includes(id));
  if (family) {
    panel.querySelector('.config-family-content').setAttribute('aria-labelledby', 'config-family-' + family.id);
  }
  const direct = group.direct;
  const subtabs = panel.querySelector('.config-subtabs');
  if (subtabs) subtabs.hidden = Boolean(direct);
  for (const tab of panel.querySelectorAll('[data-config-family]')) {
    const selected = tab.dataset.configFamily === family?.id;
    tab.setAttribute('aria-selected', String(selected)); tab.tabIndex = selected || !family && tab === panel.querySelector('[data-config-family]') ? 0 : -1;
    if(selected&&direct&&focus)tab.focus({preventScroll:true});
  }
  for (const tab of panel.querySelectorAll('[data-config-group]')) {
    tab.hidden = !!family && !family.groups.includes(tab.dataset.configGroup);
    const selected = tab.dataset.configGroup === id;
    tab.setAttribute('aria-selected', String(selected)); tab.tabIndex = selected ? 0 : -1;
    if (selected) { if (focus) tab.focus({ preventScroll: true }); configRevealTab(tab); }
  }
  for (const section of panel.querySelectorAll('.config-section')) {
    section.hidden = section.id !== 'config-group-' + id;
  }
  const visible = configVisible();
  if (visible && configMountGroup(group)) {
    configUpdateVisibility();
    paintMenuStatus(configEditor.runtime);
  }
  if (visible && id === 'military-week') void $('config-military-ranking')?.loadRanking();
  if (visible && id === 'guild-tech') void $('config-field-guildTech-targets')?.refreshProgress();
  if (visible && Object.hasOwn(configNativeWorkGroups, id)) void refreshConfigNativeWork();
  if (visible && id === 'treasure' && !configEditor.playerData && snapshot.connected &&
      !snapshot.paused && !disconnected.has(current) && configGet('treasure.followPlayerIds')?.length) void configRefreshPlayers();
  if (visible && id === 'cityWar' && !configEditor.playerData && snapshot.connected &&
      !snapshot.paused && !disconnected.has(current) && configCityWarUses(configEditor.draft.cityWar,'follow') && configGet('cityWar.followPlayerId')) void configRefreshPlayers();
  if (id === 'guild-mutual' && configVisible() && !configEditor.playerData && !configEditor.playerError &&
      !snapshot.paused && !disconnected.has(current)) void configRefreshPlayers();
  if (group.category === 'activity') {
    const activities = $('config-activity-menu');
    activities.hidden = !activityAutomationDefinitions.some(row => row.directory !== false && (row.parent ?? row.id) === id);
  }
  if (changed || forcePreview) {
    clear($('config-preview-result'));
    $('config-preview-scope').value = 'module:'+id;
  }
  configRenderUsage();
  if (visible && group.category === 'activity' && !$('config-activity-menu').hidden) {
    paintMenuActivities();
    if (menuActivitySnapshot?.scope !== activityAccountScope() && !menuActivityMessage) void syncMenuActivities();
  }
  if (writeHash && configVisible()) history.replaceState(history.state, '', '#config-group-' + id);
  scrollConsoleSearchSetting(id);
}
function configApplyHash() {
  let requested;
  try { requested = decodeURIComponent(location.hash.replace(/^#config-group-/, '')); } catch { return; }
  if (requested === 'runtime' || requested === 'reconnect') return;
  const id = configLegacyGroups.get(requested) || requested;
  if (!location.hash.startsWith('#config-group-') || !configEditor.groups.has(id)) return;
  const group = configEditor.groups.get(id);
  configActivate(group.category, false, false, false, id);
  return true;
}
function configUpdateVisibility() {
  if (!configEditor.draft) return;
  const inlineAlly = configCityWarAllyInFleet();
  for (const [key, widget] of configEditor.widgets) {
    const error = (key !== 'cityWar.followPlayerId' || !inlineAlly) && configEditor.errors[key] ||
      (key === 'factory.demandPriority' && configEditor.errors['factory.speedUpSources']) ||
      (key === 'cityWar.fleetModes' && (configEditor.errors['cityWar.fleetTargets'] || configEditor.errors['cityWar.fleetFollow'] ||
        inlineAlly && configEditor.errors['cityWar.followPlayerId']));
    widget.row.hidden = !!widget.spec.when && !widget.spec.when(configEditor.draft) && !error;
    if (error && widget.error.hidden) {
      widget.error.textContent = error;
      widget.error.hidden = false;
      widget.control?.setAttribute('aria-invalid','true');
    }
    if (widget.spec.kind === 'switch') configPaintSwitch(widget.control, !!configGet(key));
    widget.refresh?.();
  }
  configPaintFolds();
  paintCityWarSpeedNotice();
  const merchantSwitch=configEditor.widgets.get('merchant.enabled');
  if(merchantSwitch){
    let notice=$('merchant-custom-rules-status');
    if(!notice){
      notice=el('p','config-help');notice.id='merchant-custom-rules-status';notice.style.gridColumn='1 / -1';
      merchantSwitch.row.append(notice);
    }
    notice.textContent=configGet('merchant.enabled')
      ?'下方自定义规则已启用。指针使用、购买和升船还需各自开关及额度允许。'
      :'当前按整船收益配货。自动走商、共享商情和领奖由各自开关控制。';
  }
  const shopStatus=$('config-shop-rewards-status');
  if(shopStatus){
    const limit=configGet('welfareExtras.dailyLimit');
    shopStatus.textContent='补充福利每日操作上限 '+(limit===0?'不限':limit+' 次')+(!configGet('welfareExtras.enabled')?' · 总开关已关闭':'');
  }
}

function cityWarSpeedNotice(reason, setting) {
  const row = el('div', 'bar', reason);
  const widget = configEditor.widgets.get(setting);
  if (widget) row.append(configButton('定位设置', () => {
    configRevealField(widget);
    widget.control?.focus?.({ preventScroll:true });
    widget.row.scrollIntoView({ block:'center' });
  }));
  else if (setting === 'cityWar.enabled') row.append(configButton('挂机开关', () => openIdleModule('cityWar')));
  return row;
}

function paintCityWarSpeedNotice() {
  const notice = $('config-city-war-speed-notice');
  if (!notice) return;
  const { cityWar:war, resources } = configEditor.draft;
  const issues = [];
  if (war.repairSpeedUp || war.dispatchSpeedUp || war.returnSpeedUp) {
    if (!war.fleetIds.length) issues.push(['请先选择城战舰队', 'cityWar.fleetIds']);
    else if (configCityWarUses(war,'follow') && !war.followPlayerId) issues.push(['请先选择跟随盟友', 'cityWar.followPlayerId']);
    else if (!['attack','defence','follow'].some(mode => configCityWarUses(war,mode)))
      issues.push(['请设定全局或逐队城战模式', 'cityWar.mode']);
    if (!resources.allowDiamonds) issues.push(['全局钻石权限已关闭', 'resources.allowDiamonds']);
  }
  const text = JSON.stringify(issues);
  if (notice.dataset.issues === text) return;
  notice.dataset.issues = text;
  notice.hidden = !issues.length;
  clear(notice).append(...issues.map(([reason, setting]) => cityWarSpeedNotice(reason, setting)));
}
function configPaintSwitch(button, checked) {
  button.setAttribute('aria-checked', String(checked)); button.dataset.state = checked ? 'checked' : 'unchecked';
  for (const thumb of button.querySelectorAll('[data-state]')) thumb.dataset.state = button.dataset.state;
}
function configButton(text, onClick, extra = '') {
  const button = el('button', 'config-small-button ' + extra, text); button.type = 'button'; button.onclick = onClick; return button;
}

function configSetChipMineFold(group, open) {
  const button = group.firstElementChild.querySelector('.config-fold-button');
  const caption = open ? '收起' : '展开';
  group.lastElementChild.hidden = !open;
  button.textContent = caption;
  button.setAttribute('aria-expanded', String(open));
  button.setAttribute('aria-label', caption + '「' + group.dataset.title + '」参数');
}

function configPaintFolds() {
  // 子组先计算可见状态，父组才能判断有没有可展开的参数。
  for (const widget of [...configEditor.widgets.values()].reverse()) {
    if (!widget.fold) continue;
    const { panel, button, children } = widget.fold;
    const available = children ? children.some(child => !child.row.hidden || child.fold?.panel.hidden === false) : !widget.row.hidden;
    const open = available && (widget.row.hidden || !configFoldedFields.has(widget.spec.key));
    button.hidden = !available;
    button.textContent = open ? '收起' : '展开';
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', button.textContent + '「' + widget.spec.label + '」参数');
    panel.hidden = !open;
  }
}

function configRenderFields(host, fields) {
  const keys = new Set(fields.map(field => field.key));
  const parents = new Map();
  const children = new Map();
  for (const parent of fields) {
    for (const key of configFieldChildren[parent.key] ?? []) {
      if (keys.has(key)) parents.set(key, parent.key);
    }
  }
  for (const field of fields) {
    const parent = parents.get(field.key);
    if (!parent) continue;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(field);
  }

  function append(container, field, parent) {
    const row = configRenderField(field);
    container.append(row);
    const widget = configEditor.widgets.get(field.key);
    widget.parent = parent;
    const childFields = children.get(field.key);
    if (!childFields && !field.foldControl) return widget;

    const panel = field.foldControl ? row.lastElementChild : el('div', 'config-child-fields');
    if (field.foldControl) panel.classList.add('config-child-fields');
    panel.id = 'config-children-' + field.key.replaceAll('.', '-');
    const button = configButton('收起', () => {
      closeHelpTip(false);
      if (configFoldedFields.has(field.key)) configFoldedFields.delete(field.key);
      else configFoldedFields.add(field.key);
      configPaintFolds();
    }, 'config-fold-button');
    button.setAttribute('aria-controls', panel.id);
    row.firstElementChild.append(button);
    if (field.configLinks?.length) {
      row.classList.add('has-config-links');
      for (const target of field.configLinks) {
        const title = configEditor.groups.get(target).title;
        row.firstElementChild.append(menuAction(title, '#config-group-' + target, '配置' + title));
      }
    }
    if (!field.foldControl) container.append(panel);
    widget.fold = { panel, button, children: childFields?.map(child => append(panel, child, widget)) };
    return widget;
  }
  for (const field of fields) if (!parents.has(field.key)) append(host, field, null);
}

function configRenderMerchantFields(host, fields) {
  const switches = fields.filter(field => field.key === 'activityAutomation.merchant' || field.key.startsWith('schedule.'));
  configRenderFields(host, switches);
  const presets = el('fieldset','config-merchant-presets');
  presets.id = 'config-merchant-presets';
  presets.append(el('legend','','走商方案'));
  const actions = el('div','bar config-merchant-preset-options');
  const status = el('p','config-help');
  status.setAttribute('role','status');
  const diamondSettings = menuAction('修改全局钻石设置','#config-group-resources');
  const sprintUpgradeCost = () => configEditor.data?.catalog?.merchantSprintUpgradeCost;
  const blocked = () => configEditor.busy || configEditor.loading || configEditor.owner !== current || !!configEditor.data?.recovery;
  const buttons = merchantPresetChoices.map(({label, detail, rules}) => {
    const button = configButton(label, () => {
      if (blocked()) return;
      const budget = sprintUpgradeCost();
      const applied = rules.mode === 'targetFirst' && Number.isSafeInteger(budget) && budget > 0
        ? { ...rules, dailyDiamondBudget:budget } : rules;
      for (const [field, value] of Object.entries(applied)) {
        const key = 'merchant.' + field;
        if (configGet(key) === value) continue;
        const control = configEditor.widgets.get(key)?.control;
        if (control?.matches('select, input[type=number]')) control.value = String(value);
        configSet(key, value);
      }
      for (const key of ['schedule.merchantTrade','schedule.merchantRewards']) if (!configGet(key)) configSet(key,true);
    });
    button.title = detail;
    return button;
  });
  actions.append(...buttons);
  presets.append(actions, status, diamondSettings,
    el('p','config-help','三套方案默认都按整船收益配货，主要区别是何时用针。套用后保存生效，升船遵守账号的钻石权限及额度。'));
  presets.paint = () => {
    const draft = configEditor.draft?.merchant;
    if (!draft) return;
    const active = draft.enabled ? merchantPresetChoices.findIndex(preset => draft.mode === preset.rules.mode) : -1;
    buttons.forEach((button,index) => {
      button.disabled = blocked();
      button.setAttribute('aria-pressed', String(index === active));
    });
    const text = active < 0 ? (draft.enabled ? '按下方所选到港方式走商。' : '当前按整船收益配货。')
      : merchantPresetChoices[active].detail;
    const notice = [text];
    const sprint = draft.enabled && draft.mode === 'targetFirst';
    diamondSettings.hidden = !sprint;
    if (merchantCanSpend(configEditor.draft)) {
      if (draft.mode !== 'free' && (!draft.allowSpeed || !draft.speedDailyLimit)) notice.push(draft.allowSpeed ? '每日上限为 0，暂不用针。' : '用针已关闭。');
      const buying = active < 0 && draft.allowSpeed && draft.buySpeed && draft.buySpeedDailyLimit > 0 && draft.speedDailyLimit > 0;
      if (buying || draft.upgrade) {
        const options = [buying ? '缺针补购' : '', draft.upgrade ? '升船至 ' + draft.targetLevel + ' 级' : ''].filter(Boolean).join('、');
        const {allowDiamonds,diamondDailyLimit}=configEditor.draft.resources;
        notice.push(allowDiamonds && diamondDailyLimit > 0 && draft.dailyDiamondBudget > 0
          ? '已授权' + options + '，受钻石额度限制。' : options + '等待钻石权限和额度。');
      }
    } else if (draft.enabled && (draft.buySpeed || draft.upgrade)) notice.push('正常航行暂停买针和升船。');
    if (sprint) {
      const budget = sprintUpgradeCost();
      const {allowDiamonds,diamondDailyLimit} = configEditor.draft.resources;
      if (!allowDiamonds) notice.push('请在全局设置开启「允许自动消耗钻石」。');
      if (Number.isSafeInteger(budget) && budget > 0) {
        const amount = fmt(budget);
        notice.push(diamondDailyLimit < budget
          ? '从 1 级当天升满需 '+amount+' 钻，请调高全局「每日钻石使用量」。'
          : '从 1 级当天升满需预留 '+amount+' 钻全局额度。');
      } else notice.push('升船费用待同步，请核对海商王每日钻石上限。');
    }
    const message = notice.join(' ');
    if (status.textContent !== message) status.textContent = message;
  };
  host.append(presets);
  const pointerLimit = fields.find(field => field.key === 'merchant.speedDailyLimit');
  if (pointerLimit) configRenderFields(host,[pointerLimit]);
  const advanced = el('details','config-dispatch-fold config-merchant-advanced');
  advanced.append(el('summary','config-label','高级设置'));
  configRenderFields(advanced, fields.filter(field => field !== pointerLimit && !switches.includes(field)).map(field =>
    ['merchant.enabled','merchant.shareFirstReport','merchant.shareOnArrival'].includes(field.key) ? field :
      {...field,when:d=>d.merchant.enabled && (field.when?.(d) ?? true)}));
  host.append(advanced);
  presets.paint();
}

function configMountGroup(group) {
  const section = $('config-group-' + group.id);
  if (group.mounted || !section || configEditor.owner !== current || !configEditor.draft) return false;
  const fields = group.fieldSpecs;
  const hasNativeWork = Object.hasOwn(configNativeWorkGroups, group.id);
  if (!group.direct || hasNativeWork) {
    const heading = el('div', 'config-group-heading title-with-help'), title = el('h3', '', group.title);
    title.id = section.id + '-title';
    heading.append(title);
    if (hasNativeWork) heading.append(configNativeWorkHeading(group.id));
    if (group.help) heading.append(makeHelpTip(group.title, group.help));
    section.append(heading);
  }
  if (group.id !== 'guild-mutual') configGroupLinks(group, section);
  if (group.id === 'military-week') section.append(configMilitaryRanking());
  if (group.id === 'guild-mutual') {
    const once = el('section', 'config-mutual-settings'), auto = el('section', 'config-mutual-settings');
    const manualTitle = el('h4', 'config-subsection-title', '单次互赠');
    const autoTitle = el('h4', 'config-subsection-title', '常驻自动互助');
    manualTitle.id = 'guild-mutual-once-title'; autoTitle.id = 'guild-mutual-auto-title';
    once.setAttribute('aria-labelledby', manualTitle.id); auto.setAttribute('aria-labelledby', autoTitle.id);
    once.append(manualTitle); auto.append(autoTitle);
    configRenderFields(once, fields.filter(field => field.key.startsWith('guildMutualOnce.')));
    configGroupLinks(group, auto);
    configRenderFields(auto, fields.filter(field => field.key.startsWith('guildMutual.')));
    section.append(once, auto);
  } else if (group.id === 'rewards') {
    const supplements = fields.filter(field => field.key.startsWith('welfareExtras.'));
    const ads = fields.filter(field => field.key.startsWith('ads.') ||
      ['activityAutomation.adRewards','schedule.afkAd'].includes(field.key));
    configRenderFields(section, fields.filter(field => !supplements.includes(field) && !ads.includes(field)));
    section.append(el('h4', 'config-subsection-title', '补充福利'));
    configRenderFields(section, supplements);
    section.append(el('h4', 'config-subsection-title', '广告奖励'));
    configRenderFields(section, ads);
  } else if (group.id === 'chip-mine') {
    const folds = [
      ['selection','舰队与选矿',['fleetMineQuality','gridIds','fleetModes','minQuality','checkEverySeconds']],
      ['combat','抢占与追踪',['occupy','occupyWindows','attackPlayerNames','chase','chasePlayerNames','attackMinQuality','minPowerPercent',
        'chaseCheckEverySeconds','chaseWindowEnabled','chaseStartMinute','chaseEndMinute','chasePlayerIds']],
      ['recall','撤回策略',['fleetReturnModes','recallForPriority','recall','recallAfterRewards']],
      ['budget','预算与保护',['protectedPlayerNames','protectedGuildIndices','protectedPlayerIds','dailyAttackLimit','perTargetFailureLimit',
        'perFleetFailureLimit','minDurabilityPercent','petrolReserve','dailyPetrolLimit','dailyDispatchLimit']],
    ];
    const foldedKeys=new Set(folds.flatMap(([, ,keys])=>keys.map(key=>'chipMine.'+key)));
    configRenderFields(section,fields.filter(field=>!foldedKeys.has(field.key)));
    for(const [key,title,keys] of folds){
      const fold=el('div','config-row is-wide config-chip-mine-fold');
      fold.dataset.title=title;
      const header=el('div','config-label-line');
      const body=el('div','config-child-fields');
      body.id='config-chip-mine-fold-'+key;
      const button=configButton('展开',()=>{
        closeHelpTip(false);
        configSetChipMineFold(fold, body.hidden);
      },'config-fold-button');
      button.setAttribute('aria-controls', body.id);
      header.append(el('span','config-label',title),button);
      configRenderFields(body,fields.filter(field=>keys.some(key=>field.key==='chipMine.'+key)));
      fold.append(header,body);
      configSetChipMineFold(fold,false);
      section.append(fold);
    }
  } else if (activityHubDefinitions.has(group.id)) {
    group.fieldHost = el('div', 'activity-config-fields');
    group.fieldHome = section;
    if (group.id === 'merchant-week') configRenderMerchantFields(group.fieldHost, fields);
    else configRenderFields(group.fieldHost, fields);
    section.append(group.fieldHost);
  } else configRenderFields(section, fields);
  if (group.id === 'cityWar') {
    const notice = el('div', 'config-message');
    notice.id = 'config-city-war-speed-notice'; notice.hidden = true; notice.setAttribute('role', 'status');
    configEditor.widgets.get('cityWar.repairSpeedUp').row.before(notice);
  }
  group.mounted = true;
  if (fields.some(field=>field.catalog==='expeditionFleets')) void configLoadFleets();
  return true;
}

function configRender() {
  releaseActivitySettings();
  closeHelpTip(false);
  clear($('config-preview-result'));
  configEditor.fields.clear(); configEditor.widgets.clear(); configEditor.groups.clear(); configEditor.playerWidgets = [];
  const root = clear($('config-fields'));
  const groups = configGroups.map(group => ({ ...group, category:configNavigationCategory(group.category, group.id), fields: [...group.fields] }));
  const mapped = new Set(configEditor.data.rules?.mappedTasks ?? []);
  const staticFields=new Set(groups.flatMap(g=>g.fields.map(f=>f.key)));
  const tasks = (configEditor.data.tasks ?? []).filter(task => !['snowballPlay','shop','adShop'].includes(task.key) && !mapped.has(task.key) && !staticFields.has('schedule.'+task.key))
    .map(task => ({ ...task, group: configScheduleTaskGroup(task) }));
  for (const name of new Set(tasks.map(task => task.group))) {
    const [id, title] = configScheduleDestinations[name] || ['daily-other', '其他项目'];
    let group = groups.find(item => item.id === id);
    if (!group) { group = { id, title, category:configNavigationCategory('daily', id), fields: [] }; groups.push(group); }
    for (const task of tasks.filter(task => task.group === name)) if (!group.fields.some(field => field.key === 'schedule.' + task.key))
      group.fields.push(configField('schedule.' + task.key, task.label));
  }
  const trialGroup = groups.find(g => g.id === 'daily-challenges');
  if (trialGroup) trialGroup.fields.push(
    configField('trials.ads', '试炼广告扫荡', 'switch', { help:'渠道开放且该副本广告次数有剩余时执行。有免广告权益立即扫荡，无权益须另开“广告奖励”中的等待总开关；仅提交广告申请并等待，不播放视频，存在账号处罚风险且不保证成功。不花钻石，先完成普通首轮免费扫荡；手动入口也遵守等待授权和拒绝冷却。' }),
    configField('trials.paid', '试炼钻石扫荡', 'switch', { help:'普通首轮免费之后才执行付费扫荡；还需开启“基础→加速与钻石”中的钻石总开关，并遵守保留量与全局每日预算。新开关默认关闭。' }),
    configField('trials.raidIds', '自动额外扫荡副本', 'multi', { catalog:'trialRaids', empty:'未选择，不安排自动额外扫荡', help:'选择自动免广告与钻石扫荡的副本。手动钻石扫荡也受次数上限和全局钻石设置约束。' }),
    configField('trials.paidPerRaidLimit', '每副本每日钻石扫荡上限', 'number', { unit:'次', help:'仅统计本工具的付费扫荡；同时遵守游戏基础、VIP和有效月卡次数限制。0禁止钻石扫荡。' }),
  );
  const movedFields = new Set(configEditor.data.rules?.controlFields ?? []);
  for (const group of groups) {
    group.controlGroup = configEditor.data.rules?.controlGroups?.[group.fields.find(field=>movedFields.has(field.key))?.key] ?? '总控制';
    const target = idleModuleTarget(group.id);
    group.controlKeys = [...new Set([...group.fields.map(field => field.key), ...Object.keys(menuControlTargets).filter(key => menuControlTargets[key] === target)])];
    group.movedCount = group.fields.filter(field=>movedFields.has(field.key)).length;
    if (activitySettingsGroupIds.has(group.id)) group.activityControls = group.keepControlFields ? [] : group.fields.filter(field => movedFields.has(field.key));
    if (!group.keepControlFields) group.fields = group.fields.filter(field=>!movedFields.has(field.key));
    configEditor.groups.set(group.id, group);
  }
  const scopeSelect=$('config-preview-scope');
  for(const opt of [...scopeSelect.options])if(!['base','daily','activity'].includes(opt.value))opt.remove();
  for (const group of groups) if (Object.hasOwn(configCategories, group.category)) scopeSelect.add(new Option(group.title, 'module:' + group.id));
  for (const [category, label] of Object.entries(configCategories)) {
    const panel = el('div'); panel.id = 'config-panel-' + category; panel.dataset.configPanel = category; panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', 'config-tab-' + category);
    const categoryGroups = groups.filter(group => group.category === category);
    panel.menuFamilies = configFamilies(category, categoryGroups);
    const order = (configMenu[category].groups ?? panel.menuFamilies.flatMap(family => family.groups))
      .filter(id => categoryGroups.some(group => group.id === id));
    const selected = [...order.map(id => configEditor.groups.get(id)), ...categoryGroups.filter(group => !order.includes(group.id))];
    panel.oneConfigGroup = selected.length === 1;
    let groupHost = panel;
    if (panel.menuFamilies.length) {
      const families = el('div', 'config-families segmented-tabs'); families.setAttribute('role', 'tablist'); families.setAttribute('aria-label', label + '分类');
      const familyContentId = category === 'base' ? 'config-base-sections' : 'config-family-content-' + category;
      panel.menuFamilies.forEach((family, index, choices) => {
        const tab = el('button', '', family.title); tab.type = 'button'; tab.id = 'config-family-' + family.id; tab.dataset.configFamily = family.id; tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', 'false'); tab.setAttribute('aria-controls', familyContentId);
        tab.onclick = () => configActivateGroup(family.groups[0]);
        tab.onkeydown = event => { const i = event.key === 'ArrowRight' ? (index + 1) % choices.length : event.key === 'ArrowLeft' ? (index + choices.length - 1) % choices.length : event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : null;
          if (i != null) {
            event.preventDefault(); configActivateGroup(choices[i].groups[0]);
            families.children[i].focus({ preventScroll:true }); configRevealTab(families.children[i]);
          }
        };
        families.append(tab);
      }); panel.append(families);
      groupHost = el('div', 'config-family-content'); groupHost.id = familyContentId; groupHost.setAttribute('role', 'tabpanel'); panel.append(groupHost);
    }
    const tabs = el('div', 'config-subtabs segmented-tabs'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', label + '分组');
    for (const group of selected) {
      const family = panel.menuFamilies.find(item => item.groups.includes(group.id));
      group.direct = panel.oneConfigGroup || (family?.groups.length === 1 && !family.showSubtabs);
      if (group.direct) continue;
      const tab = el('button', '', group.title); tab.type = 'button'; tab.id = 'config-subtab-' + group.id; tab.dataset.configGroup = group.id;
      tab.setAttribute('role', 'tab'); tab.setAttribute('aria-controls', 'config-group-' + group.id); tab.setAttribute('aria-selected', 'false'); tab.tabIndex = -1;
      tab.onclick = () => configActivateGroup(group.id);
      tab.onkeydown = event => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const choices = [...tabs.querySelectorAll('[data-config-group]:not([hidden])')].map(item => configEditor.groups.get(item.dataset.configGroup));
        const at = choices.findIndex(item => item.id === configEditor.selectedGroups[category]);
        const next = event.key === 'ArrowRight' ? (at + 1) % choices.length : event.key === 'ArrowLeft' ? (at + choices.length - 1) % choices.length : event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : null;
        if (next !== null) { event.preventDefault(); event.stopPropagation(); configActivateGroup(choices[next].id, true); }
      };
      tabs.append(tab);
    }
    if (tabs.childElementCount) groupHost.append(tabs);
    if (category === 'activity') {
      const activities = el('nav', 'config-activity-menu'); activities.id = 'config-activity-menu'; activities.hidden = true;
      activities.setAttribute('aria-label', '活动开放状态'); groupHost.append(activities);
    }
    for (const group of selected) {
      const family = panel.menuFamilies.find(item => item.groups.includes(group.id));
      const section = el('section', 'config-section');
      section.id = 'config-group-' + group.id;
      section.hidden = true;
      section.setAttribute('role', group.direct ? 'group' : 'tabpanel');
      section.setAttribute('aria-labelledby', group.direct ? (family ? 'config-family-' + family.id : 'config-tab-' + category) : 'config-subtab-' + group.id);
      group.fieldSpecs = group.fields.map(spec => ({ ...spec, category, groupId:group.id }));
      for (const field of group.fieldSpecs) configEditor.fields.set(field.key, field);
      groupHost.append(section);
    }
    root.append(panel);
  }
  if (!configApplyHash()) configActivate(configEditor.category, false, false);
  scopeSelect.value='module:'+configEditor.selectedGroups[configEditor.category];
  configUpdateVisibility(); configUpdateState(); configRenderUsage();
  configSearchMenu();
  paintMenuStatus(configEditor.runtime);
}

function configRenderField(spec) {
  const description=configNumericFieldHelp(spec,configEditor.data.rules?.numbers?.[spec.key]);

  const row = el('div', 'config-row' + (spec.wide ? ' is-wide' : '')); row.dataset.kind = spec.kind;
  const id = 'config-field-' + spec.key.replaceAll('.', '-');
  const name = el('div', 'config-label-line'); const label = el('label', 'config-label', spec.label); label.htmlFor = id; name.append(label);
  if (description) { const help = el('span', '', description); help.id = id + '-help'; help.hidden = true; name.append(makeHelpTip(spec.label, description), help); }
  const box = el('div', 'config-control'); const error = el('div', 'config-field-error'); error.id = id + '-error'; error.hidden = true;
  let control, refresh;
  if (spec.kind === 'switch') {
    control = $('config-switch-template').content.firstElementChild.cloneNode(true); control.id = id; control.type = 'button';
    control.setAttribute('aria-label', spec.label); configPaintSwitch(control, !!configGet(spec.key));
    control.onclick = () => { configSet(spec.key, !configGet(spec.key)); };
    box.append(control);
  } else if (spec.kind === 'recruitConfirmation') {
    control = $('config-switch-template').content.firstElementChild.cloneNode(true); control.id = id; control.type = 'button';
    control.setAttribute('aria-label', spec.label);
    const proof = () => configEditor.data?.catalog?.adRecruitConfirmations?.[spec.recruit];
    refresh = () => configPaintSwitch(control, !!proof() && configGet(spec.key) === proof());
    control.onclick = () => {
      const confirmation=proof();
      if(!confirmation)return;
      configSet(spec.key, configGet(spec.key)===confirmation?'':confirmation);
      refresh();
    };
    refresh(); box.append(control);
  } else if (spec.kind === 'number') {
    const line = el('div', 'config-number'); control = el('input'); control.type = 'number'; control.required = true; control.step = '1';
    const rule = configEditor.data.rules?.numbers?.[spec.key] ?? { min: 0, max: 1000000000 };
    const reconnectDelay = spec.key === 'reconnect.intervalSeconds';
    const saved = configGet(spec.key);
    const displayed = reconnectDelay && saved === 0 ? configGet('reconnect.intervalMinutes') * 60 : saved;
    control.min = String(reconnectDelay ? 1 : rule.min); control.max = String(rule.max); control.id = id; control.value = String(displayed ?? ''); control.dataset.configNumber = spec.key;
    control.oninput = () => { configSet(spec.key, control.value === '' ? null : Number(control.value)); };
    line.append(control); if (spec.unit) line.append(el('span', '', spec.unit)); box.append(line);

  } else if (spec.kind === 'fieldRatio') {
    control = el('div', 'config-field-ratios');
    control.id = id; control.tabIndex = -1;
    control.setAttribute('role', 'group'); control.setAttribute('aria-label', spec.label);
    const inputs = ['工厂','绿洲','油罐'].map(type => {
      const label = el('label');
      const input = el('input', 'config-input'); input.type = 'number'; input.min = '0'; input.max = '10'; input.step = '1';
      input.setAttribute('aria-label', spec.label + ' · ' + type);
      input.oninput = () => {
        const values = inputs.map(field => field.value === '' ? null : field.valueAsNumber);
        const complete = values.every(Number.isSafeInteger) && values.reduce((sum, value) => sum + value, 0) === 10;
        for (const field of inputs) field.setCustomValidity(complete ? '' : '三类比例须合计 10 份');
        configSet(spec.key, values);
      };
      label.append(el('span', '', type), input); control.append(label);
      return input;
    });
    refresh = () => {
      const values = configGet(spec.key) ?? [];
      const legacy = configGet('resources.fieldOccupyRatio') ?? [40,30,30];
      const sum = legacy.reduce((a,b)=>a+b,0);
      const scaled = sum>0?legacy.map(weight=>weight/sum*10):[4,3,3];
      const parts=scaled.map(Math.floor), order=[0,1,2].sort((a,b)=>(scaled[b]-parts[b])-(scaled[a]-parts[a]));
      for(let rest=10-parts.reduce((a,b)=>a+b,0),i=0;i<rest;i++)parts[order[i]]++;
      const displayed=values.length?values:parts;
      inputs.forEach((input, index) => {
        if (input !== document.activeElement) input.value = displayed[index] ?? '';
        const complete = !values.length || values.every(Number.isSafeInteger) && values.reduce((a,b)=>a+b,0)===10;
        input.setCustomValidity(complete ? '' : '三类比例须合计 10 份');
      });
    };
    refresh(); box.append(control);
  } else if(spec.kind==='time'){
    control = configTimePicker(configGet(spec.key), spec.label, minute => configSet(spec.key,minute));
    control.id = id; box.append(control);
  } else if (spec.kind === 'names') {
    control = el('textarea', 'config-input'); control.id = id; control.rows = 2; control.maxLength = 3600;
    const displayed=()=>{const values=configGet(spec.key);return (values.length?values:spec.fallback?.(configEditor.draft)??values).join('\n');};
    control.placeholder = spec.placeholder || '每行一项'; control.value = displayed(); control.spellcheck = false;
    control.oninput = () => configSet(spec.key, control.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean));
    if(spec.fallback){
      refresh=()=>{if(control!==document.activeElement)control.value=displayed();};
      control.onblur=refresh;
    }
    box.append(control);
  } else if (spec.kind === 'choice') {
    control = el('select', 'config-select'); control.id = id;
    let previousOptions = '';
    const paint = () => {
      const options = typeof spec.options === 'function' ? spec.options() : spec.options;
      const optionsKey = JSON.stringify(options);
      if (optionsKey !== previousOptions) {
        previousOptions = optionsKey;
        clear(control).append(...options.map(([value, text, placeholder]) => {
          const option = new Option(text, value);
          if (placeholder === true) option.hidden = option.disabled = true;
          return option;
        }));
      }
      control.value = spec.getChoiceValue?.() ?? configGet(spec.key);
    };
    paint();
    if (spec.refreshChoices) refresh = paint;
    const setValue = spec.setChoiceValue ?? (value => configSet(spec.key, value));
    control.onchange = () => setValue(spec.numeric ? Number(control.value) : control.value);
    box.append(control);
  } else if (spec.kind === 'aidMaterial') {
    const empty = configEditor.data.catalog[spec.catalog]?.length ? '选择一种互助物品' : '互助物品未同步';
    control = configMultiselect({ ...spec, single:true, empty }, id);
    box.append(control);
  } else if (spec.kind === 'expeditionLineups') {
    control = el('div','config-fleet-choices'); control.id = id;
    const paint = () => {
      clear(control);
      const ids = configGet(spec.key), presets = configGet('lineups.presets') ?? [];
      ['主力阵容','后备阵容'].forEach((label,index)=>{
        const row = el('label','config-fleet-choice'), select = el('select','config-select');
        select.setAttribute('aria-label', '远征' + label);
        select.add(new Option(index ? '未选择后备' : '当前游戏阵容',''));
        for (const preset of presets) if (!index || preset.id !== ids[0]) select.add(new Option(preset.name,preset.id));
        if (ids[index] && !presets.some(row=>row.id===ids[index])) select.add(new Option('已删除的阵容',ids[index]));
        select.value = ids[index] ?? ''; select.disabled = index === 1 && !ids[0];
        select.onchange = () => {
          const next = index ? [ids[0],select.value] : [select.value,ids[1]===select.value ? '' : ids[1]];
          configSet(spec.key,next[0] ? next.filter(Boolean) : []);
          paint();
        };
        row.append(el('span','',label),select); control.append(row);
      });
    };
    paint(); box.append(control);
  } else if (spec.kind === 'mainlineLineups') {
    const selected=()=>new Set(configGet(spec.key) ?? (configGet('lineups.mainlinePresetId')?[configGet('lineups.mainlinePresetId')]:[]));
    const stagePicker=configStageLineupPicker(spec.label, selected, ids=>configSet(spec.key,ids));
    control=stagePicker.picker;control.id=id;refresh=stagePicker.refresh;box.append(control);
  } else if (spec.kind === 'worldBossLineups') {
    const selected=()=>new Set(configGet(spec.key)?.length?configGet(spec.key):
      (configGet('worldBoss.presetId')?[configGet('worldBoss.presetId')]:[]));
    const stagePicker=configStageLineupPicker(spec.label,selected,ids=>{
      configSet('worldBoss.presetId',ids[0]??'');
      configSet(spec.key,ids);
    },{ordered:true});
    control=stagePicker.picker;control.id=id;refresh=stagePicker.refresh;
    box.append(control,el('p','config-help','舰队 1 可临时使用 1 号位或未上阵海兽，返航后恢复。2、3 号位不会调动。'));
  } else if (spec.kind === 'trialSettings') {
    control = el('div', 'config-order-list config-trial-settings'); control.id = id; control.tabIndex = -1;
    control.setAttribute('role','group');control.setAttribute('aria-label',spec.label);
    const bindingsKey='lineups.trialPresets';
    const refreshRows=[];
    for (const [raidId, name] of [['1','英雄经验'],['2','强化石'],['3','海兽经验']]) {
      const raid = el('div','config-order-row config-trial-setting-row');
      const target=el('input'); target.type='number'; target.step='1'; target.min='-1'; target.max='100000'; target.required=true;
      target.setAttribute('aria-label',name+'目标关数');
      target.oninput=()=>{
        const value=target.value===''?null:target.valueAsNumber, before=configGet(spec.key)??[];
        const next=before.some(row=>row.id===raidId)?before.map(row=>row.id===raidId?{id:raidId,target:value}:row):[...before,{id:raidId,target:value}];
        configSet(spec.key,next);
      };
      const quantity=el('label','config-crop-quantity');quantity.append(target,el('span','','关'));
      const selection=()=>{
        const binding=(configGet(bindingsKey)??[]).find(row=>row.raidId===raidId);
        return new Set(binding?.presetIds ?? (binding?.presetId?[binding.presetId]:[]));
      };
      const stagePicker=configStageLineupPicker(name+'挂机阵容', selection, selected=>{
        const next=(configGet(bindingsKey)??[]).filter(row=>row.raidId!==raidId);
        if(selected.length===1)next.push({raidId,presetId:selected[0]});
        else if(selected.length)next.push({raidId,presetIds:selected});
        configSet(bindingsKey,next);
      });
      const update=()=>{
        const row=(configGet(spec.key)??[]).find(row=>row.id===raidId);
        if(target!==document.activeElement)target.value=row?(row.target??''):-1;
        stagePicker.refresh();
      };
      refreshRows.push(update);
      raid.append(el('span','config-order-name',name),quantity,stagePicker.picker);control.append(raid);
    }
    refresh=()=>refreshRows.forEach(update=>update());refresh();box.append(control);
  } else if (spec.kind === 'radio') {
    control = el('div', 'config-radio'); control.id = id; control.setAttribute('role', 'radiogroup'); control.setAttribute('aria-label', spec.label); control.tabIndex = -1;
    for (const [value, text] of spec.options) {
      const option = el('label', 'config-option'); const input = el('input'); input.type = 'radio'; input.name = id; input.value = value; input.checked = configGet(spec.key) === value;
      input.onchange = () => { if (input.checked) configSet(spec.key, value); }; option.append(input, el('span', '', text)); control.append(option);
    }
    box.append(control);
  } else if (spec.kind === 'players') {
    control = configPlayerPicker(spec, id, paint => {
      configEditor.playerWidgets.push(paint);
      if (spec.key === 'cityWar.followPlayerId') refresh = paint;
    }); box.append(control);
  } else if (spec.kind === 'multi') {
    control = configMultiselect(spec, id); box.append(control);
  } else if (spec.kind === 'cityWarModes') {
    const fleetPlan = configCityWarModePicker(id);
    control = fleetPlan.control; refresh = fleetPlan.refresh; box.append(control);
  } else if (spec.kind === 'fleetChoices') {
    control = el('div', 'config-fleet-choices'); control.id = id; control.tabIndex = -1;
    const opts = new Map();
    const options = typeof spec.options === 'function' ? spec.options() : spec.options;
    let previousIds = '';
    refresh = () => {
      const ids = configGet(spec.fleets) ?? [];
      const idsKey = JSON.stringify(ids);
      if (idsKey !== previousIds) {
        previousIds = idsKey;
        clear(control); opts.clear();
        if (!ids.length) control.append(el('p', 'config-help', '请先选择参与舰队。'));
        for (const fleetId of ids) {
          const fleet = configEditor.data.catalog.expeditionFleets?.find(item => item.value === fleetId);
          const fleetName = fleet?.label || fleetId;
          if (spec.multiple) {
            const row = el('div', 'config-fleet-choice');
            const picker = configFleetMinePicker(spec, fleetId, fleetName);
            row.append(el('span', '', fleetName), picker.control);
            opts.set(fleetId, picker);
            control.append(row);
            continue;
          }
          const select = el('select', 'config-select');
          for (const [value, text] of options) {
            const option = el('option', '', text); option.value = value; select.append(option);
          }
          select.onchange = () => {
            const next = { ...configGet(spec.key) };
            if (select.value === 'inherit') delete next[fleetId];
            else next[fleetId] = select.value;
            configSet(spec.key, next);
          };
          const label = el('label', 'config-fleet-choice');
          label.append(el('span', '', fleetName), select);
          opts.set(fleetId, { select });
          control.append(label);
        }
      }
      for (const [fleetId, { select, paint }] of opts) {
        const choice = configGet(spec.key)?.[fleetId] ?? 'inherit';
        if (paint) paint(choice);
        else select.value = choice;
      }
    };
    refresh(); box.append(control);
  } else if (spec.kind === 'fleetSpeedLimits') {
    control = el('div', 'config-fleet-choices'); control.id = id; control.tabIndex = -1;
    const group = spec.key.split('.')[0];
    const compact = group === 'cityWar';
    if (compact) { control.classList.add('config-war-daily-limits'); control.setAttribute('role', 'group'); control.setAttribute('aria-label', spec.label); }
    const dispatchKey = group === 'treasure' ? 'treasure.marchSpeedUp' : 'cityWar.dispatchSpeedUp';
    let shown = '';
    refresh = () => {
      const fleets = configGet(group + '.fleetIds');
      const limits = configGet(spec.key);
      const repair = configGet(group + '.repairSpeedUp'), dispatch = configGet(dispatchKey) || configGet(group + '.returnSpeedUp');
      const enabledModes = (compact ? [['repair', '维修日额', true], ['dispatch', '行军日额', true]]
        : [['repairSingle', '维修单次', repair], ['repair', '维修每日', repair],
          ['dispatchSingle', '行军单次', dispatch], ['dispatch', '行军每日', dispatch]]).filter(([, , enabled]) => enabled);
      const signature = JSON.stringify([fleets, enabledModes]);
      if (signature !== shown) {
        shown = signature;
        clear(control);
        for (const fleetId of fleets) {
          const fleetName = configEditor.data.catalog.expeditionFleets?.find(item => item.value === fleetId)?.label ?? fleetId;
          const row = el('div', 'config-fleet-plan' + (compact ? ' config-war-limit-row' : '')), fields = el('div', 'config-fleet-speed-limits');
          for (const [mode, title, enabled] of enabledModes) {
            const label = el('label');
            const input = el('input', 'config-input'); input.type = 'number'; input.min = '0'; input.max = '1000000000'; input.step = '1';
            input.setAttribute('aria-label', fleetName + ' ' + title + '钻石额度');
            input.placeholder = compact ? (mode === 'repair' ? '维修额度' : '行军额度') : '沿用总额度';
            if (compact) input.title = fleetName + ' ' + title + '（钻石），留空沿用总额度';
            input.disabled = !enabled;
            input.dataset.fleetId = fleetId; input.dataset.mode = mode;
            input.oninput = () => {
              const next = { ...configGet(spec.key) }, pair = { ...next[fleetId] };
              if (input.value === '') delete pair[mode];
              else pair[mode] = input.valueAsNumber;
              if (Object.keys(pair).length) next[fleetId] = pair;
              else delete next[fleetId];
              configSet(spec.key, next);
            };
            if (!compact) label.append(el('span', '', title));
            label.append(input); fields.append(label);
          }
          row.append(el('span', '', fleetName), fields); control.append(row);
        }
      }
      for (const input of control.querySelectorAll('input')) {
        if (input !== document.activeElement) input.value = limits[input.dataset.fleetId]?.[input.dataset.mode] ?? '';
      }
    };
    refresh(); box.append(control);
  } else if (spec.kind === 'dispatchOrder') {
    control = configDispatchOrder(spec, id); box.append(control);
  } else if (spec.kind === 'priority') {
    control = configPriorityEditor(spec, id); box.append(control);
  } else if (spec.kind === 'crops') {
    control = configCropEditor(spec, id); box.append(control);
  } else if (spec.kind === 'memberGiftLimits') {
    control = el('div', 'config-fleet-choices'); control.id = id; control.tabIndex = -1;
    control.setAttribute('role', 'group'); control.setAttribute('aria-label', spec.label);
    let previousRows;
    refresh = () => {
      const members = configEditor.playerData;
      const labels = new Map([...(members?.selectedLabels ?? []), ...(members?.members ?? [])].map(row => [row.id, row]));
      const ids = configGet('guildMutual.memberIds');
      const names = ids.map(id => labels.get(id)?.name), occurrences = new Map();
      const rows = ids.map((memberId, index) => {
        const member = labels.get(memberId);
        const name = member?.name || '盟友 ' + (index + 1) + ' · 昵称待同步';
        const label = member && names.indexOf(name) !== names.lastIndexOf(name) ? name + ' · ' + configPlayerPowerLabel(member.power) : name;
        const count = (occurrences.get(label) ?? 0) + 1;
        occurrences.set(label, count);
        return [memberId, label + (count > 1 ? ' · 第 ' + count + ' 位' : '')];
      });
      const snapshot = JSON.stringify(rows);
      if (snapshot !== previousRows) {
        previousRows = snapshot;
        clear(control);
        for (const [memberId, name] of rows) {
          const row = el('div', 'config-fleet-choice'), quantity = el('label', 'config-crop-quantity'), input = el('input');
          input.type = 'number'; input.min = '0'; input.max = String(Number.MAX_SAFE_INTEGER); input.step = '1'; input.dataset.memberId = memberId;
          input.setAttribute('aria-label', name + '每日赠送上限');
          input.oninput = () => {
            const limits = { ...configGet(spec.key) };
            if (input.value === '') delete limits[memberId];
            else limits[memberId] = Number(input.value);
            configSet(spec.key, limits);
          };
          quantity.append(input, el('span', 'config-help', '次'));
          row.append(el('span', 'config-order-name', name), quantity); control.append(row);
        }
      }
      const limits = configGet(spec.key) ?? {};
      for (const input of control.querySelectorAll('input')) {
        input.placeholder = ids.length === 1 ? String(configGet('guildMutual.target')) : '自动';
        if (input !== document.activeElement) input.value = limits[input.dataset.memberId] ?? '';
      }
    };
    refresh(); configEditor.playerWidgets.push(refresh); box.append(control);
  } else if (spec.kind === 'factoryRefillRules') {
    control = configFactoryRefillEditor(spec, id); box.append(control);
  } else if (spec.kind === 'shopRules') {
    control = configShopRules(spec, id); box.append(control);
  } else if (spec.kind === 'shopSweep') {
    control = configShopSweep(spec, id); box.append(control);
  }
  if (control) {
    control.dataset.configKey = spec.key;
    control.setAttribute('aria-describedby', (description ? id + '-help ' : '') + id + '-error');
  }
  box.append(error);
  let disclosure;
  if (spec.foldOrder) {
    disclosure = el('details', 'config-dispatch-fold');
    disclosure.append(el('summary', 'config-label', spec.label), box);
    row.append(disclosure);
  } else row.append(name, box);
  const widget = { row, control, error, spec, refresh, disclosure, clearError() {
    error.hidden = true; error.textContent = ''; delete error.dataset.inputValidity; control?.removeAttribute('aria-invalid');
  } };
  configEditor.widgets.set(spec.key, widget);
  return row;
}

function configRenderUsage() {
  const group=configEditor.groups.get(configEditor.selectedGroups[configEditor.category]),preview=configEditor.previewSummary;
  const usePreview=preview?.group===group?.id&&preview?.scope===$('config-preview-scope').value;
  const arena=usePreview&&group?.id==='daily-actions'?preview.arena:null;
  const root=clear($('config-usage'));
  if(group?.id==='daily-challenges'&&(!usePreview||preview.trialSweeps)){
    root.append(el('div','','任务类型：'+group.title));
    const progress=usePreview?preview.progress+' · 本次可排 '+preview.moduleActions.length+' 项扫荡':'点「只读预览」查看各副本的今日次数';
    root.append(el('div','','进度：'+progress));
    return;
  }
  if(group?.id==='daily-weekly'&&!usePreview){
    root.append(el('div','','任务类型：'+group.title),el('div','','点「只读预览」查看本期活动、进度和领奖情况'));
    return;
  }
  const relevant=(configEditor.runtime?.controls??[]).filter(c=>group?.controlKeys?.includes(c.key));
  const active=relevant.filter(c=>c.enabled&&!/^(控制项|分组控制)/.test(c.observation?.text??''));
  const success=active.filter(c=>c.observation?.state==='ok').length,waiting=active.filter(c=>c.observation?.state==='waiting').length,pending=active.filter(c=>['pending','error'].includes(c.observation?.state)).length;
  const type=usePreview?preview.scopeLabel:group?.title||'当前模块';
  const unseen=active.filter(c=>!c.observation?.checkedAt).length;
  let progress=active.length?(unseen===active.length?'尚无执行检查记录':'最近结果：成功 '+success+' 项 · 等待 '+waiting+' 项 · 未确认/失败 '+pending+' 项'+(unseen?' · 未检查 '+unseen+' 项':'')):relevant.length?'当前未开启具体执行项目':'尚无执行记录';
  if (arena) {
    const {rewardUsed,dailyLimit}=arena;
    progress=rewardUsed==null?'今日挑战次数待同步':'今日挑战 '+rewardUsed+(dailyLimit==null?'':'/'+dailyLimit)+' 次';
    if (rewardUsed==null&&dailyLimit!=null) progress+=' · 本次上限 '+dailyLimit+' 次';
  } else {
    const actualProgress=usePreview?((preview.notes??[]).find(text=>/今日已用|已领至|已领取至|今日.*已完成|当前进度|^跨服积分赛今日挑战次数已用完（/.test(text))||preview.progress):null;
    if(actualProgress)progress=actualProgress;else if(active.length===1&&active[0].observation?.checkedAt)progress=active[0].observation.text;
  }
  const notes=usePreview?[...(preview.notes??[]),...(preview.dispatch?.fleets??[]).map(f=>f.reason).filter(Boolean)]:relevant.flatMap(c=>[...(c.blockedBy?.map(name=>'需开启'+name)??[]),...(['waiting','error','pending'].includes(c.observation?.state)?[c.observation.text]:[])]);
  const building = group?.id === 'building';
  const military = group?.id === 'military-week';
  const entries = building ? notes.flatMap(note=>String(note??'').split('；')) : notes;
  const mineReason = usePreview ? preview.chipMine?.reason : '';
  const mineNotes = usePreview && preview.chipMine ? preview.notes ?? [] : [];
  const reasons=[...new Set([...(usePreview ? preview.blockers??[] : []),mineReason,...mineNotes,...entries.filter(n=>/不足|已达|已用完|未开启|未开放|未同步|待确认|待核实|不能|不允许|不在|尚未|禁用|禁止|关闭|暂停|缺少|缺料|等待|失败|受限|已按需求优先级预留/.test(n)
    || building && /需要人口|人口超过|已有施工任务|缺.*×/.test(n) || military && /舰队预留给/.test(n))].filter(Boolean))];
  const more = reasons.length > 3 ? (building?'；另有 '+(reasons.length-3)+' 项':'；其余见下方条件') : '';
  const previewCount=arena?' · 本次可排 '+(preview.moduleActions?.length??0)+' 项（仅预览）':usePreview?'；本次'+(preview.viewOnly?'只读查看':preview.actions.length+'项待执行（仅预览）'):'';
  root.append(el('div','','任务类型：'+type),el('div','','进度：'+progress+previewCount),el('div','','受限：'+(reasons.length?reasons.slice(0,3).join('；')+more:usePreview?'无已报限制':'预览后核对')));
}

async function configLoad(force = false, queryApi = call) {
  if (!current) { configMessage('请先添加或选择账号。'); return; }
  if (configEditor.owner === current && configEditor.draft) {
    const selected = configEditor.selectedGroups[configEditor.category];
    if (configVisible() && !configEditor.groups.get(selected)?.mounted && !configApplyHash())
      configActivate(configEditor.category, false, false);
  }
  if (configEditor.busy || configEditor.loading) return;
  if (!force && configEditor.owner === current && configIsDirty()) return;
  const account = current, version = ++configEditor.serial;
  let loaded = false;
  configEditor.loading = true; configBusy(true); configMessage(''); configUpdateState();
  try {
    const data = await queryApi('/api/settings');
    if (account !== current || version !== configEditor.serial) return;
    loaded = true;
    if(!force&&configEditor.owner===account&&configEditor.draft&&
      (configIsDirty() || (data.revision===configEditor.data?.revision && data.baseRevision===configEditor.data?.baseRevision && JSON.stringify(data.settings)===JSON.stringify(configEditor.baseline) && JSON.stringify(data.catalog)===JSON.stringify(configEditor.data.catalog)))){
      configEditor.data.usage=data.usage;configEditor.data.pendingUsage=data.pendingUsage;
      configRenderUsage();
      if (configVisible() && configEditor.selectedGroups[configEditor.category] === 'military-week')
        void $('config-military-ranking')?.loadRanking();
      return;
    }
    configEditor.previewSummary=null;
    const parked = parkedConfigDrafts.get(account);
    configEditor.owner = account; configEditor.data = data; configEditor.draft = restoreConfigDraft(data, parked); configEditor.baseline = structuredClone(data.settings); configEditor.errors = {};
    parkedConfigDrafts.delete(account);
    configEditor.playerData = null; configEditor.playerRequest = null; configEditor.playerError = '';
    configEditor.worldPlayerData = null; configEditor.worldPlayerRequest = null; configEditor.worldPlayerError = '';
    configRender();
    if (parked) configMessage(configDraftConflicts.size ? '草稿已恢复，部分设置已变化，保存前需核对。'
      : configIsDirty() ? '已恢复该角色的未保存草稿。' : '已保存的设置与这份草稿一致。');
  } catch (error) {
    if (account === current && version === configEditor.serial) {
      if (configVisible()) configMessage(error.message, 'error');
      else if (activitySettingsScope()) movedSettingsMessage(activitySettingsScope(), error.message, 'error');
    }
  }
  finally {
    if (version === configEditor.serial) {
      configEditor.loading = false; configBusy(false); configUpdateState();
      const data = configEditor.data;
      if (loaded) void readLoopStatus(account).then(runtime=>{
        if (!runtime || account !== current || configEditor.owner !== account || version !== configEditor.serial ||
            data !== configEditor.data) return;
        configEditor.runtime = runtime;
        configRenderUsage();
        paintMenuStatus(runtime);
      }).catch(()=>{});
    }
  }
}

async function configLoadFleets() {
  const account = current, version = configEditor.serial, data = configEditor.data;
  if (!account || configEditor.owner !== account || !data) return;
  if (data.ownedFleets?.known && Date.now() - data.ownedFleets.checkedAt <= 30000) return;
  if (configFleetRead?.account === account && configFleetRead.version === version) return;
  const read = {account,version};
  configFleetRead = read;
  try {
    const fleets = await call('/api/settings/fleets',{}, {quiet:true});
    if (account !== current || configEditor.owner !== account || configEditor.serial !== version || configEditor.data !== data) return;
    data.ownedFleets = {known:fleets.known===true && Array.isArray(fleets.ids), ids:fleets.ids, checkedAt:Date.now()};
    for (const widget of configEditor.widgets.values()) widget.control?.refreshFleetLabels?.();
  } catch { /* 保持草稿可编辑，待下次打开舰队选择时补读。 */ }
  finally { if (configFleetRead === read) configFleetRead = null; }
}

function configMayChangeAccount(next) {
  if (next === current) return true;
  if (configEditor.busy && !configEditor.loading) { configMessage('当前配置正在处理，请完成后再切换账号。'); return false; }
  return true;
}
function configAccountChanged() {
  resetWorldMap();resetActivityRanks();
  if (configEditor.owner === current) return;
  parkConfigDraft();
  configDraftConflicts.clear();
  releaseActivitySettings();
  configFoldedFields.clear();
  for (const key of defaultFoldedFields) configFoldedFields.add(key);
  menuActivitySnapshot = null; menuActivityRequest = null; menuActivityMessage = ''; savedActivityWindows = null;
  clearTimeout(menuActivityBoundaryTimer);
  $('config-return').hidden = true;
  paintMenuStatus(null);
  configEditor.serial++; configEditor.owner = null; configEditor.data = null; configEditor.draft = null; configEditor.baseline = null; configEditor.loading = false; configEditor.errors = {};
  configEditor.fields.clear(); configEditor.widgets.clear(); configEditor.groups.clear();
  configEditor.runtime=null;configEditor.previewSummary=null;
  configEditor.playerData = null; configEditor.playerRequest = null; configEditor.playerError = ''; configEditor.playerWidgets = [];
  configEditor.worldPlayerData = null; configEditor.worldPlayerRequest = null; configEditor.worldPlayerError = '';
  clear($('config-fields')).append(el('p', 'config-empty', '正在切换账号配置…')); clear($('config-preview-result')); clear($('config-usage')); configBusy(false); configUpdateState();
  if (activityHubVisible() || configVisible() || !$('tab-idle').classList.contains('hidden')) void configLoad(true);
}

function configErrors(error, scope) {
  configClearFieldErrors();
  configEditor.errors = error.fields ?? {};
  configEditor.errorScope = scope;
  if (scope) movedSettingsMessage(scope, error.message, 'error');
  else configMessage(error.message, 'error');
  let first;
  for (const [key, text] of Object.entries(configEditor.errors)) {
    const lookup = key === 'factory.speedUpSources' ? 'factory.demandPriority'
      : ['cityWar.fleetTargets','cityWar.fleetFollow'].includes(key) || key === 'cityWar.followPlayerId' && configCityWarAllyInFleet()
        ? 'cityWar.fleetModes' : key;
    let widget = configEditor.widgets.get(lookup);
    if (!widget && !first && !scope && configVisible()) {
      const field = configEditor.fields.get(lookup);
      if (field) configActivate(field.category, false, false, false, field.groupId);
      widget = configEditor.widgets.get(lookup);
    }
    if (!widget) continue;
    widget.row.hidden = false; widget.error.textContent = text; widget.error.hidden = false; widget.control?.setAttribute('aria-invalid', 'true'); first ??= widget;
  }
  if (first && (!activityHubDefinitions.has(scope) || activitySettingsScope() === scope)) {
    configRevealField(first); first.control?.focus?.(); first.row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

function configFleetCityOptions() {
  const select = el('select', 'config-select');
  select.add(new Option('请选择目标城市', ''));
  const groups = new Map();
  for (const city of configEditor.data.catalog.cityTargets ?? []) {
    const scene = String(city.value).split(':')[0];
    if (!groups.has(scene)) {
      const group = el('optgroup'); group.label = '场景' + scene;
      select.append(group); groups.set(scene, group);
    }
    groups.get(scene).append(new Option(city.label, city.value));
  }
  return select;
}

function configCityWarModePicker(id) {
  const control = el('div','config-fleet-choices');
  control.id = id; control.tabIndex = -1;
  const rows = new Map();
  let fleetIds = '';
  function refresh() {
    const war = configEditor.draft.cityWar, ids = war.fleetIds ?? [];
    const idsKey = JSON.stringify(ids);
    if (idsKey !== fleetIds) {
      fleetIds = idsKey;
      clear(control); rows.clear();
      if (!ids.length) control.append(el('p','config-help','请先选择参与舰队。'));
      for (const fleetId of ids) {
        const fleetName = configEditor.data.catalog.expeditionFleets?.find(row => row.value === fleetId)?.label ?? fleetId;
        const shortName = '舰队 ' + fleetId.replace(/远征船$/, '');
        const row = el('div','config-fleet-plan config-war-role-row');
        const mode = el('select','config-select');
        const placeholder = new Option('请选择逐队模式','');
        placeholder.hidden = placeholder.disabled = true;
        mode.append(placeholder,new Option('沿用全局','inherit'),...configCityWarModes
          .map(([value,label]) => new Option(label,value)));
        mode.setAttribute('aria-label',fleetName+'城战模式');
        mode.onchange = () => {
          if (mode.value) configSet('cityWar.fleetModes',{...configGet('cityWar.fleetModes'),[fleetId]:mode.value});
        };
        const recordMode = value => {
          if (configCityWarFleetSetting(configEditor.draft.cityWar, fleetId) === 'legacy')
            configSet('cityWar.fleetModes',{...configGet('cityWar.fleetModes'),[fleetId]:value});
        };
        const options = el('div','config-fleet-city-targets');
        const city = configFleetCityOptions();
        city.onchange = () => {
          const direction = mode.value;
          if (direction !== 'attack' && direction !== 'defence') return;
          const targets = {...configGet('cityWar.fleetTargets')}, target = {...targets[fleetId]};
          if (city.value) target[direction] = city.value;
          else delete target[direction];
          if (Object.keys(target).length) targets[fleetId] = target;
          else delete targets[fleetId];
          configSet('cityWar.fleetTargets',targets);
          recordMode(direction);
        };
        let paintAlly;
        const ally = configPlayerPicker({key:'cityWar.followPlayerId',label:fleetName+'跟随盟友',single:true,compact:true},
          id + '-ally-' + fleetId, paint => { paintAlly = paint; });
        const follow = el('select','config-select');
        follow.append(new Option('同号舰队','same'),
          ...configCityWarFollowFleets().map(([value]) => new Option('舰队 ' + value.slice(0, -3),value)));
        follow.setAttribute('aria-label',fleetName+'盟友舰队');
        follow.onchange = () => {
          configSet('cityWar.fleetFollow',{...configGet('cityWar.fleetFollow'),[fleetId]:follow.value});
          recordMode('follow');
        };
        const temporary = el('p','dim config-fleet-temporary');
        options.append(city);
        row.append(el('span','config-war-role-name',shortName),mode,options,ally,follow,temporary); control.append(row);
        rows.set(fleetId,{row,fleetName,mode,options,city,ally,follow,paintAlly,temporary});
      }
    }
    for (const [fleetId, row] of rows) {
      const setting = configCityWarFleetSelection(war,fleetId);
      row.mode.value = setting;
      const hasCity = setting === 'attack' || setting === 'defence';
      row.city.hidden = row.city.disabled = !hasCity;
      row.options.hidden = !hasCity;
      const following = setting === 'follow';
      row.row.classList.toggle('config-war-follow-row',following);
      row.ally.hidden = row.follow.hidden = row.follow.disabled = !following;
      if (hasCity) {
        const value = war.fleetTargets?.[fleetId]?.[setting] ?? '';
        row.city.setAttribute('aria-label',row.fleetName + (setting === 'attack' ? '进攻城市' : '防守城市'));
        if (value && !Array.from(row.city.options).some(option => option.value === value))
          row.city.add(new Option(value + '（未同步）',value));
        row.city.value = value;
        row.city.title = row.city.selectedOptions[0]?.text ?? '';
      } else if (following) {
        const value = war.fleetFollow?.[fleetId];
        row.follow.value = /^[1-9]\d{0,8}远征船$/.test(value) ? value : 'same';
        row.paintAlly();
      }
      const order = configEditor.data.cityWarAssignment?.fleets?.[fleetId];
      row.temporary.hidden = !order;
      row.temporary.textContent = order ? '本场临时 · ' + cityWarAssignmentText(order) : '';
    }
  }
  configEditor.playerWidgets.push(() => {
    for (const row of rows.values()) if (!row.ally.hidden) row.paintAlly();
  });
  refresh();
  return {control,refresh};
}

function configRevealField(widget) {
  for (let parent = widget.parent; parent; parent = parent.parent) configFoldedFields.delete(parent.spec.key);
  if (widget.spec.foldControl) configFoldedFields.delete(widget.spec.key);
  if (widget.disclosure) widget.disclosure.open = true;
  const fold = widget.row.closest('.config-merchant-advanced');
  if (fold) fold.open = true;
  const mineFold = widget.row.closest('.config-chip-mine-fold');
  if (mineFold) configSetChipMineFold(mineFold,true);
  configUpdateVisibility();
  if ($('activity-hub-fields').contains(widget.row)) return;
  configActivate(widget.spec.category); configActivateGroup(widget.spec.groupId);
}

function configCheckForm(scope, activityKeys) {
  for (const [key, widget] of configEditor.widgets) {
    if (activityKeys ? !activityKeys.has(key) : scope && widget.spec.groupId !== scope) continue;
    for (const input of widget.row.querySelectorAll('input[type=number]')) {
      if (!input.checkValidity()) {
        if (!configEditor.errors.revision) configEditor.errorScope = scope;
        configEditor.errors[key] = widget.spec.kind === 'fieldRatio'
          ? '请输入 0–10 的整数，三类合计 10 份。' : '请填写有效整数，并遵守输入范围。';
        widget.row.hidden = false;
        widget.error.dataset.inputValidity = 'true';
        configRevealField(widget); widget.control?.setAttribute('aria-invalid', 'true'); widget.error.textContent = configEditor.errors[key]; widget.error.hidden = false;
        input.focus(); input.reportValidity(); return false;
      }
    }
  }
  return true;
}

async function configRefreshPlayers(world = false, page = 1, force = false, queryApi = call) {
  const account = configEditor.owner, serial = configEditor.serial;
  const prefix = world ? 'worldPlayer' : 'player';
  const requestKey = prefix + 'Request', dataKey = prefix + 'Data', errorKey = prefix + 'Error';
  if (!account || !configEditor.draft) return;
  if (configEditor[requestKey]?.account === account && configEditor[requestKey].serial === serial) return configEditor[requestKey].promise;
  const job = { account, serial, promise: null };
  configEditor[requestKey] = job; configEditor[errorKey] = '';
  for (const paint of configEditor.playerWidgets) paint();
  job.promise = (async () => {
    try {
      const data = await queryApi('/api/settings/players' + (world ? '?scope=world&page='+page : force ? '?refresh=1' : ''),
        undefined, { quiet:!world });
      if (account !== current || account !== configEditor.owner || serial !== configEditor.serial) return;
      if (page>1) {
        const members=new Map((configEditor[dataKey]?.members??[]).map(row=>[row.id,row]));
        for (const row of data.members) {
          const previous = members.get(row.id);
          if (!previous || previous.source === '上次记录') members.set(row.id, row);
          else if (previous.power == null && row.power != null) members.set(row.id, {...previous, power:row.power});
        }
        data.members=[...members.values()].sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
      }
      configEditor[dataKey] = data;
    } catch (error) {
      if (account === current && serial === configEditor.serial) configEditor[errorKey] = error.message;
    } finally {
      if (configEditor[requestKey] === job) { configEditor[requestKey] = null; for (const paint of configEditor.playerWidgets) paint(); }
    }
  })();
  return job.promise;
}

function focusConfigSearch(input) {
  if (!window.matchMedia?.('(any-pointer: coarse)').matches) input.focus({ preventScroll:true });
}

function configPlayerPower(power) {
  return Number.isSafeInteger(power) && power >= 0 ? BigInt(power)
    : typeof power === 'string' && /^\d{1,20}$/.test(power) ? BigInt(power) : null;
}

function configPlayerPowerLabel(power) {
  const count = configPlayerPower(power);
  return count === null ? '战力待同步' : '战力 ' + count.toLocaleString('zh-CN');
}

function guildRosterSyncText(data) {
  const time = new Date(data?.updatedAt ?? data?.checkedAt ?? NaN);
  const updated = Number.isFinite(time.getTime()) ? '更新 ' + time.toLocaleString('zh-CN', {
    timeZone:'Asia/Shanghai', hour12:false, month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit',
  }) : '';
  if (data?.refreshError) return [data.state === 'member' ? '更新失败，沿用上次名单' : '名单读取失败',
    updated, data.refreshError].filter(Boolean).join(' · ');
  return [data?.reason, updated, data?.stale ? '显示上次名单' : ''].filter(Boolean).join(' · ');
}

function configPlayerPicker(spec, id, register = paint => configEditor.playerWidgets.push(paint)) {
  const compact = spec.single && spec.compact === true;
  const root = el('div', 'config-player-picker' + (compact ? ' config-player-picker-compact' : '')); root.id = id; root.tabIndex = -1; root.setAttribute('role', 'group'); root.setAttribute('aria-label', spec.label);
  const world = spec.worldPlayers === true, labelKind = world ? '玩家' : '盟友';
  const prefix = world ? 'worldPlayer' : 'player';
  const currentList = () => configEditor[prefix + 'Data'];
  const selected = compact ? null : el('div', 'config-player-tags');
  const details = el('details', 'config-multi'); const summary = el('summary', '', '选择' + labelKind); summary.setAttribute('aria-label', '选择' + spec.label); details.append(summary);
  if (compact) details.setAttribute('name', 'config-compact-' + spec.key);
  const panel = el('div', 'config-multi-panel'); const search = el('input', 'config-input'); search.type = 'search'; search.placeholder = '搜索昵称或角色 ID'; search.setAttribute('aria-label', '搜索' + spec.label);
  const status = el('p', 'config-help'); status.setAttribute('role', 'status');
  const list = el('div', 'config-option-list');
  const refreshLabel = world ? '刷新玩家名单' : '更新盟友名单';
  const refresh = configButton(refreshLabel, () => { void configRefreshPlayers(world, 1, true, manualRefreshCall); });
  refresh.setAttribute('aria-label', world ? '刷新' + spec.label + '玩家名单' : refreshLabel);
  const nextRank = configButton('加载下一页战力榜',()=>{const page=currentList()?.rankPage;if(page)void configRefreshPlayers(true,page+1);});
  const manual = el('div', 'config-add'); const input = el('input', 'config-input'); input.type = 'text'; input.inputMode = 'numeric'; input.maxLength = 19; input.placeholder = '补充完整角色 ID'; input.setAttribute('aria-label', '补充' + spec.label + '角色ID');
  const manualError = el('p', 'config-field-error'); manualError.hidden = true;
  const limit = spec.key === 'treasure.followPlayerIds' ? 30 : 100;
  const selections = () => spec.single ? [configGet(spec.key)].filter(Boolean) : configGet(spec.key);
  const clearSelection = compact ? configButton('清除选择', () => change('', false)) : null;
  function change(value, checked) {
    if (spec.single) {
      configSet(spec.key, checked ? value : '');
      if (checked || compact) { details.open = false; summary.focus(); }
      paint();
      return;
    }
    const values = selections();
    if (checked && !values.includes(value) && values.length >= limit) { manualError.textContent = '最多选择' + limit + '位玩家'; manualError.hidden = false; paint(); return; }
    configSet(spec.key, checked ? [...new Set([...values, value])] : values.filter(item => item !== value)); manualError.hidden = true; paint();
  }
  const add = configButton('添加 ID', () => {
    const value = input.value.trim();
    if (!/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > (1n << 63n) - 1n) { manualError.textContent = '请输入完整的正整数角色 ID，不能使用科学计数法'; manualError.hidden = false; input.focus(); return; }
    change(value, true); if (configGet(spec.key).includes(value)) input.value = '';
  }); add.setAttribute('aria-label', '添加' + spec.label + '角色ID');
  manual.append(input, add);
  function paintList() {
    const focusId = list.contains(document.activeElement) ? document.activeElement.value : null;
    const scrollTop = list.scrollTop;
    clear(list);
    const query = search.value.trim().toLocaleLowerCase(), values = selections();
    const data = currentList();
    const matches = (data?.members ?? [])
      .filter(member => [member.name,member.id,...(member.aliases??[])].join(' ').toLocaleLowerCase().includes(query));
    if (!world) matches.sort((a, b) => {
      const left = configPlayerPower(a.power) ?? -1n;
      const right = configPlayerPower(b.power) ?? -1n;
      if (left === right) return 0;
      return left > right ? -1 : 1;
    });
    for (const member of matches) {
      const option = el('label', 'config-option'); const check = el('input'); check.type = spec.single ? 'radio' : 'checkbox';
      if (spec.single) check.name = id;
      check.value = member.id; check.checked = values.includes(member.id); check.onchange = () => change(member.id, check.checked);
      const label = el('span'); label.append(el('span', 'config-player-name', member.name),
        el('small', 'config-help', configPlayerPowerLabel(member.power) + (member.source ? ' · ' + member.source : member.online ? ' · 在线' : '')));
      if(member.aliases?.length)label.append(el('small','config-help','曾用名 '+member.aliases.join('、')));
      option.append(check, label); list.append(option);
      if (member.id === focusId) check.focus({ preventScroll: true });
    }
    if (data && (world || data.state === 'member') && !matches.length) list.append(el('p', 'config-help', world ?
      (query ? '没有匹配的玩家，可刷新名单或输入完整角色 ID。' : '当前未发现可选玩家。') : query ?
      spec.single ? '没有匹配的盟友，试试其他名称。' : '没有匹配的盟友，可改用完整角色 ID 或补充昵称。' : '当前没有可选择的盟友，已排除自己及联盟黑名单。'));
    list.scrollTop = scrollTop;
  }
  function paint() {
    const values = selections(), members = currentList()?.members ?? [], labels = currentList()?.selectedLabels ?? [];
    if (!values) return;
    if (selected) clear(selected);
    else {
      summary.textContent = '选择' + labelKind;
      summary.removeAttribute('title');
      summary.setAttribute('aria-label', '选择' + spec.label);
      clearSelection.hidden = !values.length;
    }
    for (const [index, value] of values.entries()) {
      const candidate = members.find(row => row.id === value);
      const member = candidate ?? labels.find(row => row.id === value);
      const duplicateName = member && [...members, ...labels].some(row => row.id !== value && row.name === member.name);
      const name = member ? member.name + (duplicateName ? ' · ' + configPlayerPowerLabel(member.power) : '')
        : '角色 ID ' + value;
      const historical = member && !candidate;
      if (compact) {
        summary.textContent = name;
        summary.title = name + (historical ? '（上次同步）' : '');
        summary.setAttribute('aria-label', '选择' + spec.label + '，当前' + name);
        continue;
      }
      const tag = el('span', 'config-player-tag');
      const text = el('span', '', name + (historical ? (!world && currentList()?.state === 'member' ? ' · 名单外' : ' · 上次同步') : ''));
      if (member) text.title = historical ? '上次同步 · ' + configPlayerPowerLabel(member.power) : configPlayerPowerLabel(member.power);
      const remove = configButton('移除', () => { change(value, false); summary.focus(); }, 'remove');
      remove.setAttribute('aria-label', '从' + spec.label + '移除' + name + (duplicateName ? ' · 第 ' + (index + 1) + ' 位' : ''));
      tag.append(text, remove); selected.append(tag);
    }
    if (selected) {
      selected.hidden = !values.length;
      summary.textContent = values.length ? spec.single ? '更换盟友' : '选择' + labelKind + ' · 已选 ' + values.length + ' 位' : '选择' + labelKind;
    }
    const request = configEditor[prefix + 'Request'], data = currentList();
    refresh.disabled = !!request; refresh.textContent = request ? (world ? '正在读取…' : '更新中…') : refreshLabel;
    nextRank.hidden=!world || !(data?.rankPage>0 && data.rankPage<data.rankPages);
    nextRank.disabled=!!request;
    const error = configEditor[prefix + 'Error'];
    if (world) status.textContent = error || (request ? '正在读取玩家…' :
      data?.reason || (data ? '当前世界 · 可选 ' + members.length + ' 位玩家' : '尚未读取玩家名单'));
    else {
      const count = data?.state === 'member' ? (data.guildName || '当前联盟') + ' · 可选 ' + members.length + ' 位盟友' : '';
      const message = error ? (count ? '更新失败，沿用上次名单 · ' : '读取失败 · ') + error
        : request ? (count ? '更新中，可继续选人' : '正在读取盟友…')
        : guildRosterSyncText(data) || (!count ? '尚未读取盟友名单' : '');
      status.textContent = [count, message].filter(Boolean).join(' · ');
    }
    if (details.open) paintList();
  }
  search.oninput = paintList;
  details.ontoggle = () => {
    if (!details.open) return;
    if (!world || !currentList()) void configRefreshPlayers(world);
    else paintList();
    focusConfigSearch(search);
  };
  details.onkeydown = event => { if (event.key === 'Escape') { details.open = false; summary.focus(); event.stopPropagation(); } };
  panel.append(search, status, list, refresh);
  if (clearSelection) panel.append(clearSelection);
  if(world)panel.append(nextRank);
  if (!spec.single) panel.append(manual, manualError);
  details.append(panel);
  if (selected) root.append(selected);
  root.append(details);
  register(paint); paint(); return root;
}

function configFleetMineText(options, choice) {
  const values = Array.isArray(choice) ? choice : [choice];
  return values.map(value => options.find(([key]) => key === value)?.[1] ?? value).join('、') || '暂停选矿';
}

function configFleetMinePicker(spec, fleetId, fleetName) {
  const control = el('details', 'config-multi'), summary = el('summary'), panel = el('div', 'config-multi-panel');
  summary.setAttribute('aria-label', fleetName + '选矿范围');
  const inputs = spec.options.map(([value, name]) => {
    const option = el('label', 'config-option'), input = el('input');
    input.type = 'checkbox';
    input.onchange = () => {
      const next = { ...configGet(spec.key) };
      const current = next[fleetId] ?? 'inherit';
      const selected = Array.isArray(current) ? current : [current];
      const values = input.checked ? (value === 'inherit' ? ['inherit'] : [...selected.filter(item => item !== 'inherit'), value])
        : selected.filter(item => item !== value);
      if (values[0] === 'inherit') delete next[fleetId];
      else next[fleetId] = values.length === 1 ? values[0] : values;
      configSet(spec.key, next);
    };
    option.append(input, el('span', '', name));
    panel.append(option);
    return [value, input];
  });
  control.onkeydown = event => {
    if (event.key === 'Escape' && control.open) {
      control.open = false; summary.focus(); event.stopPropagation();
    }
  };
  control.append(summary, panel);
  return { control, paint(choice) {
    const selected = Array.isArray(choice) ? choice : [choice];
    for (const [value, input] of inputs) input.checked = selected.includes(value);
    summary.textContent = configFleetMineText(spec.options, choice);
  } };
}

let configHeroRequest;
function configOwnedHeroes(account) {
  if (configHeroRequest?.account === account) return configHeroRequest.promise;
  const job = { account, promise: null };
  job.promise = call('/api/heroes/owned').then(data => data.heroes).finally(() => {
    if (configHeroRequest === job) configHeroRequest = null;
  });
  configHeroRequest = job;
  return job.promise;
}

function configMultiselect(spec, id) {
  const root = el('details', 'config-multi'); root.id = id; root.setAttribute('aria-label', spec.label); root.tabIndex = -1;
  const summary = el('summary'); summary.setAttribute('aria-label', spec.label); root.append(summary);
  const panel = el('div', 'config-multi-panel');
  const search = el('input', 'config-input'); search.type = 'search'; search.placeholder = '搜索' + spec.label; search.setAttribute('aria-label', '搜索' + spec.label);
  const list = el('div', 'config-option-list'); const foot = el('div', 'config-select-foot');
  const count = el('span'); let limit = 120;
  const selectedValues = () => spec.single ? [configGet(spec.key)].filter(Boolean) : configGet(spec.key);
  const chooseSingle = value => {
    if (configGet(spec.key) !== value) configSet(spec.key, value);
    paintSummary();
    root.open = false;
    summary.focus();
  };
  const orderBox = spec.ordered ? el('div') : null;
  const more = configButton('显示更多选项', () => { limit += 120; paintList(); });
  const heroPicker = spec.catalog === 'heroes';
  const petPicker = spec.catalog === 'ownedPetLevels';
  const rosterPicker = heroPicker || petPicker;
  const minePicker = spec.catalog === 'chipMineAreas';
  const guildPicker = spec.catalog === 'chipMineProtectionGuilds';
  const fleetPicker = spec.catalog === 'expeditionFleets';
  const livePicker = rosterPicker || minePicker || guildPicker;
  const account = current;
  let liveOptions = null, optionsStatus = '', optionsRequest, liveOwnGuildIndex;
  if (guildPicker) search.placeholder = '搜索联盟名称或编号';
  const ownGuildIndex = () => liveOwnGuildIndex ?? configEditor.data?.catalog?.chipMineOwnGuildIndex ?? '';
  const listedValues = () => guildPicker ? selectedValues().filter(value=>value!==ownGuildIndex()) : selectedValues();
  const status = el('p', 'config-help');
  status.hidden = true;
  status.setAttribute('role', 'status');
  const fleetLabels = new Map();
  const all = () => {
    const catalog = configEditor.data.catalog[spec.catalog] ?? [];
    const available = livePicker ? liveOptions ?? [] : catalog;
    const options = guildPicker ? available.filter(item=>item.value!==ownGuildIndex()) : [...available];
    for (const value of listedValues()) {
      if (options.some(item => item.value === value)) continue;
      const label = catalog.find(item => item.value === value)?.label ?? (guildPicker ? '联盟编号 ' + value : minePicker ? '原矿区 ' + value : value);
      const suffix = guildPicker ? '（名称待同步）' : minePicker ? '（位置待同步）' : rosterPicker ? (liveOptions ? '（未拥有）' : '') : spec.single ? '（当前不可选）' : '（当前配置中未找到）';
      options.unshift({ value, label: label + suffix });
    }
    const owned = fleetPicker && configEditor.data.ownedFleets;
    return owned?.known ? options.map(item=>owned.ids.includes(item.value) ? item
      : {...item,label:item.label+'（未建成）'}) : options;
  };
  function paintSummary() {
    const values = listedValues(), options = all();
    if (minePicker && !liveOptions && values.length) {
      summary.textContent = '已选 ' + values.length + ' 个矿区';
      return;
    }
    const names = values.map(value => options.find(item => item.value === value)?.label || value);
    summary.textContent = names.length ? names.slice(0, 2).join('、') + (names.length > 2 ? ' 等 ' + names.length + ' 项' : '') : spec.empty || '请选择';
  }
  function paintOrder() {
    if (!orderBox) return;
    clear(orderBox);
    if (!configGet(spec.key).length) return;
    const labels = Object.fromEntries(all().map(item => [item.value,item.label]));
    orderBox.append(configDispatchOrder({ ...spec, labels }, id + '-priority', paintSummary));
  }
  function paintList() {
    const oldScroll = list.scrollTop; clear(list);
    fleetLabels.clear();
    const query = search.value.trim().toLocaleLowerCase();
    const matches = all().filter(item => [item.label, item.value, item.group].join(' ').toLocaleLowerCase().includes(query));
    const selected = new Set(listedValues());
    let group;
    for (const item of matches.slice(0, limit)) {
      if (item.group && item.group !== group) list.append(el('p', 'config-option-category', item.group));
      group = item.group;
      const label = el('label', 'config-option'); const input = el('input'); input.checked = selected.has(item.value);
      if (spec.single) {
        input.type = 'radio'; input.name = id; input.value = item.value;
        input.onclick = () => chooseSingle(item.value);
      } else {
        input.type = 'checkbox';
        input.onchange = () => {
        const values = selectedValues();
          configSet(spec.key, input.checked ? [...values, item.value] : values.filter(value => value !== item.value));
          paintOrder();
          paintSummary(); count.textContent = '已选 ' + listedValues().length + ' 项 · 匹配 ' + matches.length + ' 项';
        };
      }
      const text = el('span', '', item.label);
      if (fleetPicker) fleetLabels.set(item.value,text);
      label.append(input,text); list.append(label);
    }
    if (!matches.length && !optionsStatus) list.append(el('p', 'config-help',
      guildPicker && !query ? '当前没有可选联盟。' : rosterPicker && !query ? '当前角色暂无' + (heroPicker ? '英雄' : '海兽') : '没有匹配项，试试其他名称。'));
    count.textContent = '已选 ' + selected.size + ' 项 · 匹配 ' + matches.length + ' 项';
    more.hidden = matches.length <= limit; list.scrollTop = oldScroll;
  }
  async function refreshOptions() {
    if (optionsRequest) return;
    optionsRequest = true;
    const editorData = configEditor.data;
    const active = () => root.isConnected && account === current && (!guildPicker || editorData === configEditor.data);
    const kind = guildPicker ? '联盟' : heroPicker ? '英雄' : petPicker ? '海兽' : '矿区';
    optionsStatus = '正在读取' + (rosterPicker ? '已拥有' : '') + kind + '…';
    status.hidden = false;
    status.textContent = optionsStatus;
    paintList();
    try {
      const data = heroPicker ? { options:await configOwnedHeroes(account) }
        : petPicker ? { options:(await call('/api/world/pet-level-roster')).pets }
          : guildPicker ? await call('/api/settings/protection-guilds', {}, {quiet:true})
          : await call('/api/world/chip-mine?view=choices', {}, {quiet:true});
      if (!active()) return;
      liveOptions = data.options;
      if (guildPicker) liveOwnGuildIndex = data.ownIndex;
      optionsStatus = data.reason || '';
    } catch {
      if (!active()) return;
      liveOptions = null;
      optionsStatus = kind + '名单未同步，连接账号后重新打开。';
    } finally { optionsRequest = false; }
    status.textContent = optionsStatus;
    status.hidden = !optionsStatus;
    paintOrder();
    paintSummary();
    paintList();
  }
  search.oninput = () => { limit = 120; paintList(); };
  root.ontoggle = () => {
    if (root.open) {
      if (spec.single) search.value = '';
      if (livePicker) void refreshOptions();
      else paintList();
      if (fleetPicker) void configLoadFleets();
      focusConfigSearch(search);
    }
  };
  root.onkeydown = event => { if (event.key === 'Escape') { root.open = false; summary.focus(); event.stopPropagation(); } };
  foot.append(count, configButton('清空选择', () => {
    if (spec.single) chooseSingle('');
    else {
      const values = guildPicker ? selectedValues().filter(value=>value===ownGuildIndex()) : [];
      configSet(spec.key, values); paintSummary(); paintOrder(); paintList();
    }
  }));
  if (orderBox) { panel.append(orderBox); paintOrder(); }
  panel.append(search);
  if (heroPicker || minePicker || guildPicker) panel.append(status);
  if (fleetPicker) root.refreshFleetLabels = () => {
    paintSummary();
    for (const item of all()) {
      const text = fleetLabels.get(item.value);
      if (text) text.textContent = item.label;
    }
  };
  panel.append(list, more, foot); root.append(panel); paintSummary(); return root;
}

function configOrderControls({ list, row, label, index, count, read, editable, move, showButtons = true }) {
  const handle = configButton('⠿', () => {}, 'config-dispatch-handle');
  handle.setAttribute('aria-label', '拖动排序 ' + label);
  handle.title = '拖动排序，或按上下方向键移动';
  let drag = null;
  const clearDrop = () => { for (const item of list.children) delete item.dataset.drop; };
  const cancel = () => { drag = null; clearDrop(); delete row.dataset.dragging; };
  handle.onpointerdown = event => {
    if (event.button !== 0 || event.isPrimary === false || !editable()) return;
    drag = { pointerId:event.pointerId, start:event.clientY, original:read(), target:index };
    handle.setPointerCapture(event.pointerId);
  };
  handle.onpointermove = event => {
    if (drag?.pointerId !== event.pointerId || !editable()) return;
    if (!row.dataset.dragging && Math.abs(event.clientY - drag.start) < 5) return;
    row.dataset.dragging = 'true';
    const others = [...list.children].filter(item => item !== row);
    const to = others.findIndex(item => {
      const rect = item.getBoundingClientRect(); return event.clientY < rect.top + rect.height / 2;
    });
    drag.target = to < 0 ? others.length : to;
    clearDrop();
    if (others.length) (to < 0 ? others.at(-1) : others[to]).dataset.drop = to < 0 ? 'after' : 'before';
  };
  handle.onpointerup = event => {
    if (drag?.pointerId !== event.pointerId) return;
    const completed = drag;
    cancel();
    if (read() === completed.original) move(completed.target);
  };
  handle.onpointercancel = handle.onlostpointercapture = cancel;
  handle.onkeydown = event => {
    if (event.key === 'Escape') { cancel(); return; }
    const offset = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (offset) { event.preventDefault(); cancel(); move(index + offset); }
  };
  const buttons = !showButtons ? [] : [[-1, '上移', 'config-order-up-icon'], [1, '下移', 'config-order-down-icon']].map(([offset, text, icon]) => {
    const position = index + offset;
    const button = configButton('', () => move(position), 'config-order-move');
    button.dataset.size = 'icon-xs';
    button.title = text;
    button.append($(icon).content.cloneNode(true));
    button.disabled = position < 0 || position >= count;
    button.setAttribute('aria-label', label + text);
    return button;
  });
  return { handle, buttons };
}

function configDispatchOrder(spec, id, onMove) {
  const root = el('div'), owner = configEditor.owner, fleet = spec.key === 'fleetDispatch.priority';
  root.id = id; root.tabIndex = -1;
  root.setAttribute('role', 'group'); root.setAttribute('aria-label', spec.label);
  const editable = () => root.isConnected && owner === current && owner === configEditor.owner && !configEditor.busy && !configEditor.loading;
  const visible = value => !fleet || value !== 'pirateRoutine';
  const order = () => {
    const saved = configGet(spec.key);
    if (fleet && !saved.includes('resField')) return [...saved, 'resField'];
    const missing = spec.appendMissing?.filter(value => !saved.includes(value)) ?? [];
    return missing.length ? [...saved, ...missing] : saved;
  };
  const move = (value, position) => {
    if (!editable()) return;
    const saved = order(), list = saved.filter(visible), from = list.indexOf(value);
    if (from < 0 || position < 0 || position >= list.length || from === position) return;
    list.splice(from, 1); list.splice(position, 0, value);
    let index = 0;
    configSet(spec.key, saved.map(item => visible(item) ? list[index++] : item));
    onMove?.();
    paint(value);
  };
  function paint(focusValue) {
    clear(root);
    const values = order().filter(visible);
    for (const [index, value] of values.entries()) {
      const label = spec.labels?.[value] || (fleet && fleetDispatchLabels[value]) || value;
      const row = el('div', 'config-dispatch-row config-dispatch-sortable');
      const { handle, buttons } = configOrderControls({ list:root, row, label, index, count:values.length,
        read:() => configGet(spec.key), editable, move:position => move(value, position) });
      const actions = el('div', 'config-order-tools');
      actions.append(...buttons);
      row.append(handle, el('span', 'config-order-num', String(index + 1)), el('span', 'config-order-name', label), actions);
      root.append(row);
      if (value === focusValue) handle.focus({ preventScroll: true });
    }
  }
  paint();
  return root;
}

function configPriorityEditor(spec, id) {
  const speedUpKey = 'factory.speedUpSources';
  const root = el('div'), owner = configEditor.owner;
  root.id = id; root.tabIndex = -1; root.setAttribute('role', 'group'); root.setAttribute('aria-label', spec.label);
  const options = configEditor.data.catalog.demandSources ?? [];
  const read = () => configGet(spec.key);
  const editable = () => root.isConnected && owner === current && owner === configEditor.owner && !configEditor.busy && !configEditor.loading;
  const move = (value, position) => {
    if (!editable()) return;
    const order = [...read()], from = order.indexOf(value);
    if (from < 0 || position < 0 || position >= order.length || from === position) return;
    order.splice(from, 1);
    order.splice(position, 0, value);
    configSet(spec.key, order);
    paint(value);
  };
  function paint(focusKey) {
    clear(root); const values = configGet(spec.key); const list = el('ol', 'config-order-list'); let focus;
    values.forEach((value, index) => {
      const label = options.find(item => item.value === value)?.label || value;
      const row = el('li', 'config-dispatch-row config-dispatch-sortable config-factory-order-row');
      const { handle, buttons } = configOrderControls({ list, row, label, index, count:values.length, read, editable,
        move:position => move(value, position) });
      const tools = el('div', 'config-order-tools');
      const speed = el('label', 'config-option'); const check = el('input'); check.type = 'checkbox'; check.checked = configGet(speedUpKey).includes(value); check.setAttribute('aria-label', label + '工厂加速');
      check.onchange = () => { const current = configGet(speedUpKey); configSet(speedUpKey, check.checked ? [...current, value] : current.filter(item => item !== value)); };
      speed.append(check, el('span', '', '加速'));
      const remove = configButton('移除', () => { configSet(spec.key, values.filter(item => item !== value)); configSet(speedUpKey, configGet(speedUpKey).filter(item => item !== value)); paint(); }, 'remove'); remove.setAttribute('aria-label', '移除' + label);
      tools.append(speed, ...buttons, remove);
      row.append(handle, el('span', 'config-order-num', String(index + 1)), el('span', 'config-order-name', label), tools);
      list.append(row);
      if (value === focusKey) focus = handle;
    });
    if (!values.length) list.append(el('li', 'config-empty', '尚未选择需求来源。当前只按备货水位生产。'));
    const add = el('div', 'config-add'); const select = el('select', 'config-select'); select.setAttribute('aria-label', '添加需求来源');
    const available = options.filter(item => !values.includes(item.value));
    const blank = el('option', '', available.length ? '选择要添加的需求来源' : '已添加全部来源'); blank.value = ''; select.append(blank);
    for (const item of available) { const option = el('option', '', item.label); option.value = item.value; select.append(option); }
    const button = configButton('添加', () => { if (select.value) { configSet(spec.key, [...values, select.value]); paint(); } }); button.setAttribute('aria-label', '添加所选需求来源'); button.disabled = true;
    select.disabled = !available.length; select.onchange = () => { button.disabled = !select.value; };
    add.append(select, button); root.append(list, add); focus?.focus({ preventScroll:true });
  }
  paint(); return root;
}

function configShopRules(spec, id) {
  const root=el('div');root.id=id;root.tabIndex=-1;root.setAttribute('role','group');root.setAttribute('aria-label',spec.label);
  const catalog=new Map((configEditor.data.catalog.discountProducts??[]).map(row=>[row.value,row]));
  const name=id=>catalog.get(id)?.label??configEditor.data.catalog.materials?.find(row=>row.value===id)?.label??id;
  function paint(){
    clear(root);
    const rules=configGet(spec.key)??[];
    const list=el('ol','config-order-list');
    for(const [index,rule] of rules.entries()){
      const row=el('li','config-dispatch-row config-discount-rule');
      const tools=el('div','config-order-tools');
      row.append(el('span','config-order-num',String(index+1)),el('span','config-order-name',name(rule.id)),tools);
      for(const [key,label,max] of [['maxPercent','折后 %',100],['maxDiamonds','最高钻石',1000000000]]){
        const group=el('label','config-number'), input=el('input');
        input.type='number';input.min='0';input.max=String(max);input.step='1';input.value=rule[key]??'';
        input.setAttribute('aria-label',name(rule.id)+' · '+label);
        input.oninput=()=>configSet(spec.key,configGet(spec.key).map(row=>row.id===rule.id?{...row,[key]:input.value===''?null:input.valueAsNumber}:row));
        group.append(el('span','dim',label),input);tools.append(group);
      }
      const remove=configButton('移除',()=>{configSet(spec.key,configGet(spec.key).filter(row=>row.id!==rule.id));paint();},'remove');
      remove.setAttribute('aria-label','移除'+name(rule.id));
      tools.append(remove);list.append(row);
    }
    if(rules.length)root.append(list);
    const picker=el('details','config-multi'), summary=el('summary','','选择折扣商品');
    const panel=el('div','config-multi-panel'), search=el('input','config-input'), choices=el('div','config-option-list');
    search.type='search'; search.placeholder='搜索商品'; search.setAttribute('aria-label','搜索折扣商品');
    const pending=new Set(), status=el('p','config-help','可配置 '+catalog.size+' 项（已知商品、已见货架商品与工厂产物），未上架也可预设。');
    const add=configButton('添加商品',()=>{
      if (!pending.size) return;
      const rows=configGet(spec.key);
      configSet(spec.key,[...rows,...[...pending].filter(id=>!rows.some(row=>row.id===id)).map(id=>({id,maxPercent:null,maxDiamonds:0}))]);
      paint();
    });
    function paintOptions() {
      clear(choices);
      const input=search.value.trim().toLocaleLowerCase();
      for(const row of catalog.values()){
        if(rules.some(rule=>rule.id===row.value)||!((row.label+' '+row.value).toLocaleLowerCase().includes(input)))continue;
        const label=el('label','config-option'), box=el('input');box.type='checkbox';box.checked=pending.has(row.value);
        box.onchange=()=>{if(box.checked)pending.add(row.value);else pending.delete(row.value);updateSelection();};
        label.append(box,el('span','',row.label));choices.append(label);
      }
      if(!choices.childElementCount)choices.append(el('div','dim',catalog.size?'没有匹配的未添加商品':'暂无可选折扣商品'));
      updateSelection();
    }
    function updateSelection(){summary.textContent=pending.size?'已选 '+pending.size+' 项':'选择折扣商品';add.disabled=!pending.size;}
    picker.ontoggle=()=>{if(picker.open)paintOptions();};
    search.oninput=paintOptions;
    panel.append(search,choices,status);picker.append(summary,panel);
    updateSelection();
    const line=el('div','config-add');line.append(picker,add);root.append(line);
  }
  paint();return root;
}

function configTimePicker(value, label, onChange) {
  const root = el('div','config-time-picker');
  root.setAttribute('role','group'); root.setAttribute('aria-label',label); root.tabIndex = -1;
  const known = Number.isInteger(value);
  const parts = [['时',24,known ? Math.floor(value/60)%24 : null],['分',60,known ? value%60 : null]];
  const selects = parts.map(([unit,limit,selected]) => {
    const control = el('select','config-select');
    control.setAttribute('aria-label',label+' '+(unit === '时' ? '小时' : '分钟'));
    if (!known) control.add(new Option(unit,''));
    for (let n=0; n<limit; n++) control.add(new Option(String(n).padStart(2,'0'),String(n)));
    control.value = selected === null ? '' : String(selected);
    return control;
  });
  const [hour, minute] = selects;
  const updateTime = () => onChange(hour.value !== '' && minute.value !== '' ? Number(hour.value)*60+Number(minute.value) : null);
  for (const select of selects) select.onchange = updateTime;
  const separator = el('span','',':'); separator.setAttribute('aria-hidden','true');
  root.append(hour,separator,minute);
  return root;
}

function configShopSweep(spec, id) {
  const root = el('div','config-shop-sweep');
  root.id = id; root.tabIndex = -1; root.setAttribute('role','group'); root.setAttribute('aria-label',spec.label);
  const account = configEditor.owner;
  const ownerCurrent = () => root.isConnected && account === current && account === configEditor.owner;
  const editable = () => ownerCurrent() && configVisible() && configEditor.selectedGroups[configEditor.category] === spec.groupId
    && !configEditor.busy && !configEditor.loading;
  const materials = new Map((configEditor.data.catalog.materials ?? []).map(row => [row.value,row.label]));
  const nameOf = id => materials.get(id) ?? (id === 'RUBY' ? '钻石' : id);
  const update = change => configSet(spec.key,{ ...configGet(spec.key), ...change });
  const readRules = () => configGet(spec.key).rules;
  const cached = cachedShopCatalog(spec.shop);
  let shelf = cached?.data, receivedAt = cached?.receivedAt, reading = false, message = '';
  const offers = () => (shelf?.products ?? []).filter(row => row.id > 0 && row.rewardKnown && row.rewards.length === 1);

  async function loadShelf() {
    if (!editable() || reading) return false;
    if (shopShelfCurrent(shelf,receivedAt)) return true;
    reading = true; message = ''; paint();
    try {
      const view = await call('/api/shops/catalog?rules=1&shop='+encodeURIComponent(spec.shop),undefined,{quiet:true});
      if (!ownerCurrent()) return false;
      shelf = view.reason ? null : view;
      receivedAt = Date.now();
      message = view.reason || '';
      return !!shelf;
    } catch (error) {
      if (ownerCurrent()) message = error.message;
      return false;
    } finally {
      reading = false;
      if (ownerCurrent()) paint();
    }
  }

  function chooseQuantity(offer) {
    if (!editable()) return;
    const limit = offer.unlimited ? 10000 : Math.min(10000,Math.max(1,offer.limit ?? 1));
    let quantity = 1;
    const goods = el('p');
    const draw = () => clear(goods).append(shopRewards(offer.rewards,quantity));
    const control = limit > 1 ? shopQuantityPicker(limit,'每日购买份数',next => { quantity = next; draw(); })
      : el('p','dim','每日 1 份');
    draw();
    openConfirm('设置每日购买份数',[goods,control],() => {
      if (!editable() || readRules().some(rule=>rule.id===offer.id) || readRules().length>=100) return;
      update({ rules:[...readRules(),{ id:offer.id,itemId:offer.rewards[0].id,quantity }] });
      paint(offer.id);
    },'加入清单');
  }

  async function pickOffer() {
    if (!await loadShelf() || !editable()) return;
    const available = offers().filter(offer => !readRules().some(rule=>rule.id===offer.id));
    const grid = el('ul','shop-catalog-grid shop-rule-catalog');
    grid.setAttribute('role','list');
    for (const offer of available) grid.append(shopOffer(spec.shop,offer,() => chooseQuantity(offer)));
    openConfirm(shelf.shop.name+'商店商品',[available.length ? grid : el('p','dim','本店暂无可添加的商品')],null);
  }

  function paint(focusId) {
    clear(root);
    const policy = configGet(spec.key);
    const time = el('div','config-row'); time.dataset.kind = 'time';
    const timeControl = el('div','config-control');
    timeControl.append(configTimePicker(policy.times.length ? Math.min(...policy.times) : null,
      '扫货时间', minute => update({ times:minute === null ? [] : [minute] })));
    time.append(el('span','config-label','扫货时间'),timeControl); root.append(time);

    const currencies = new Map(Object.keys(policy.budgets).map(id => [id,nameOf(id)]));
    for (const currency of shelf?.currencies ?? []) currencies.set(currency.id,currency.name);
    for (const [currency,label] of currencies) {
      const cap = el('div','config-number config-shop-budget');
      const caption = el('div','config-label-line');
      const title = el('label','config-label',label+'每日上限');
      const input = el('input','config-input');
      input.type = 'number'; input.min = '0'; input.max = '1000000000'; input.step = '1';
      input.id = id+'-budget-'+encodeURIComponent(currency); title.htmlFor = input.id;
      input.value = Object.hasOwn(policy.budgets,currency) ? String(policy.budgets[currency]) : '0';
      input.placeholder = '0';
      input.oninput = () => {
        const budgets = { ...configGet(spec.key).budgets };
        if (input.value === '') delete budgets[currency];
        else budgets[currency] = input.valueAsNumber;
        update({ budgets });
      };
      input.onblur = () => { if (input.value === '' && !input.validity.badInput) input.value = '0'; };
      caption.append(title,makeHelpTip(title.textContent,'默认 0，表示不设本店每日上限。购买仍受余额、限购和全局钻石额度约束。'));
      cap.append(caption,input); root.append(cap);
    }

    const available = offers();
    const list = el('ol','config-order-list');
    let focusHandle;
    policy.rules.forEach((rule, index) => {
      const offer = available.find(row => row.id === rule.id && row.rewards[0].id === rule.itemId);
      const label = offer?.rewards[0].name ?? nameOf(rule.itemId);
      const row = el('li','config-dispatch-row config-dispatch-sortable');
      const move = position => {
        if (!editable()) return;
        const rules = [...readRules()], from = rules.findIndex(item=>item.id===rule.id);
        if (from < 0 || position < 0 || position >= rules.length || position===from) return;
        rules.splice(position,0,rules.splice(from,1)[0]);
        update({ rules }); paint(rule.id);
      };
      const {handle,buttons} = configOrderControls({ list,row,label,index,count:policy.rules.length,read:readRules,editable,move });
      const name = el('span','config-order-name',label);
      if (offer && offer.rewards[0].count !== 1) name.append(' ×'+fmt(offer.rewards[0].count));
      row.append(handle,el('span','config-order-num',String(index+1)),name);
      if (rule.id === focusId) focusHandle = handle;
      const tools = el('div','config-order-tools');
      const input = el('input','config-input config-shop-count');
      input.type = 'number'; input.min = '0'; input.max = '10000'; input.step = '1'; input.required = true;
      input.title = '0 不设每日份数上限，仍遵守游戏限购';
      input.value = String(rule.quantity); input.setAttribute('aria-label',label+'每日份数');
      input.oninput = () => update({ rules:configGet(spec.key).rules.map(entry => entry.id === rule.id
        ? { ...entry, quantity:input.value === '' ? null : input.valueAsNumber } : entry) });
      tools.append(input,el('span','dim','份'));
      const remove = configButton('移除', () => {
        update({ rules:configGet(spec.key).rules.filter(entry => entry.id !== rule.id) }); paint();
      },'remove');
      remove.setAttribute('aria-label','移除'+label);
      tools.append(...buttons,remove); row.append(tools); list.append(row);
    });
    if (list.childElementCount) root.append(list);
    const add = configButton(reading?'读取中…':'添加商品',pickOffer);
    add.disabled = reading || policy.rules.length >= 100;
    const line = el('div','bar'); line.append(add);
    if (message) {
      const status = el('span','dim',message); status.setAttribute('role','status'); line.append(status);
    }
    root.append(line);
    focusHandle?.focus({preventScroll:true});
  }
  paint(); return root;
}

function configFactoryRefillEditor(spec, id) {
  const root = el('div'); root.id = id;
  const factories = configEditor.data.catalog?.refillFactories ?? [];
  const byId = new Map(factories.map(row => [row.value,row]));
  const list = el('div'), add = el('div','bar config-add');
  const factory = el('select','config-select'), product = el('select','config-select');
  factory.setAttribute('aria-label','补库工厂');
  product.setAttribute('aria-label','补库产物');
  factory.append(new Option('选择工厂',''), ...factories.map(row => new Option(row.label,row.value)));
  const appendRule = configButton('添加规则', () => {
    configSet(spec.key, [...configGet(spec.key), { buildingId:factory.value, productId:product.value, trigger:0, target:null }]);
    paint();
  });
  function choices() {
    const previous = product.value;
    const present = new Set(configGet(spec.key).filter(row => row.buildingId === factory.value).map(row => row.productId));
    const available = (byId.get(factory.value)?.products ?? []).filter(row => !present.has(row.value));
    product.replaceChildren(new Option('选择产物',''), ...available.map(row => new Option(row.label,row.value)));
    product.value = available.some(row => row.value === previous) ? previous : '';
    product.disabled = !available.length;
    appendRule.disabled = !product.value;
  }
  function paint() {
    const rules = configGet(spec.key);
    clear(list);
    for (const buildingId of new Set(rules.map(row => row.buildingId))) {
      const group = el('section','config-refill-group');
      group.append(el('strong','',byId.get(buildingId)?.label ?? buildingId));
      const entries = rules.map((rule, index) => ({rule,index})).filter(row => row.rule.buildingId === buildingId);
      entries.forEach(({rule,index}, position) => {
        const row = el('div','bar config-refill-rule');
        const title = byId.get(buildingId)?.products.find(item => item.value === rule.productId)?.label ?? rule.productId;
        row.append(el('span','config-order-name',title));
        for (const [key,label] of [['trigger','库存 ≤'],['target','补至']]) {
          const box = el('label','config-refill-number'), input = el('input','config-input');
          input.type = 'number'; input.min = '0'; input.max = '100000'; input.step = '1';
          input.value = rule[key] ?? '';
          input.setAttribute('aria-label', title + ' ' + label);
          if (key === 'target') input.placeholder = '仓容';
          input.oninput = () => configSet(spec.key, configGet(spec.key).map((value, i) => i === index
            ? { ...value, [key]:input.value === '' ? null : Number(input.value) } : value));
          box.append(el('span','',label),input);
          row.append(box);
        }
        for (const [direction,label] of [[-1,'上移'],[1,'下移']]) {
          const other = entries[position + direction];
          const button = configButton(label, () => {
            const next = [...configGet(spec.key)];
            [next[index],next[other.index]] = [next[other.index],next[index]];
            configSet(spec.key,next);
            paint();
          });
          button.disabled = !other;
          button.setAttribute('aria-label',label + title);
          row.append(button);
        }
        row.append(configButton('移除', () => {
          configSet(spec.key,configGet(spec.key).filter((_, i) => i !== index));
          paint();
        },'remove'));
        group.append(row);
      });
      list.append(group);
    }
    choices();
  }
  factory.onchange = choices;
  product.onchange = () => { appendRule.disabled = !product.value; };
  add.append(factory,product,appendRule);
  root.append(list,add);
  paint();
  return root;
}

function configCropEditor(spec, id) {
  const root = el('div'); root.id = id; root.tabIndex = -1; root.setAttribute('role', 'group'); root.setAttribute('aria-label', spec.label);
  const options = configEditor.data.catalog[spec.catalog??'crops'] ?? [];
  const subject=spec.subject??'作物',unit=spec.unit??'件';
  const guildTech = spec.catalog === 'guildTechnologies', owner = configEditor.owner;
  let techLevels = new Map(), progressScope, readingProgress = false;
  const sameEditor = () => root.isConnected && owner === current && owner === configEditor.owner;
  const read = () => configGet(spec.key);
  const editable = () => sameEditor() && !configEditor.busy && !configEditor.loading;
  const moveTech = (id, position) => {
    if (!editable()) return;
    const next = [...read()], from = next.findIndex(item => item.id === id);
    if (from < 0 || position < 0 || position >= next.length || position === from) return;
    next.splice(position, 0, next.splice(from, 1)[0]);
    configSet(spec.key, next);
    paint(id);
  };
  const paintProgress = () => {
    for (const badge of root.querySelectorAll('[data-tech-progress]')) {
      const level = techLevels.get(badge.dataset.techProgress);
      badge.textContent = level ? level.level + '/' + (level.maxLevel ?? '?') : '待同步';
    }
  };
  if (guildTech) root.refreshProgress = async () => {
    if (!sameEditor() || readingProgress) return;
    const scope = activityAccountScope();
    if (scope !== progressScope) { techLevels.clear(); paintProgress(); }
    readingProgress = true;
    try {
      const data = await call('/api/guild/tech', undefined, { quiet:true });
      if (!sameEditor() || scope !== activityAccountScope()) return;
      techLevels = new Map(data.rows.map(row => [String(row.id), row]));
      progressScope = scope;
    } catch {
      if (sameEditor()) techLevels.clear();
    } finally {
      readingProgress = false;
      if (sameEditor()) paintProgress();
    }
  };
  function paint(focusId) {
    clear(root); const values = configGet(spec.key); const list = el('ol', 'config-order-list');
    let focusHandle;
    values.forEach((value, index) => {
      const name = options.find(item => item.value === value.id)?.label || value.id;
      const row = el('li', guildTech ? 'config-dispatch-row config-dispatch-sortable config-guild-tech-target'
        : spec.reorder === false ? 'config-order-row config-trial-target-row' : 'config-order-row');
      const title = el('span', 'config-order-name', name);
      if (guildTech) {
        const { handle } = configOrderControls({ list, row, label:name, index, read, editable, showButtons:false,
          move:position => moveTech(value.id, position) });
        row.append(handle);
        if (value.id === focusId) focusHandle = handle;
        const progress = el('span', 'dim config-guild-tech-progress');
        progress.dataset.techProgress = value.id;
        progress.title = '当前等级 / 本阶段上限';
        title.append(progress);
      }
      row.append(el('span', 'config-order-num', String(index + 1)), title);
      const tools = el('div', 'config-order-tools'); const quantity = el('label', 'config-crop-quantity');
      const input = el('input'); input.type = 'number'; input.min = '0'; input.max = '100000'; input.step = '1'; input.required = true; input.value = value.target == null ? '' : String(value.target); input.setAttribute('aria-label', name + (spec.subject?'目标':'备货数量'));
      input.oninput = () => { const next = configGet(spec.key).map(item => ({ ...item })); next[index].target = input.value === '' ? null : Number(input.value); configSet(spec.key, next); };
      quantity.append(input, el('span', 'config-help', unit));
      tools.append(quantity);
      if (!guildTech && spec.reorder !== false) {
        const move = delta => { const next = [...configGet(spec.key)]; [next[index], next[index + delta]] = [next[index + delta], next[index]]; configSet(spec.key, next); paint(); };
        const up = configButton('上移', () => move(-1)); up.disabled = index === 0; up.setAttribute('aria-label', name + '上移');
        const down = configButton('下移', () => move(1)); down.disabled = index === values.length - 1; down.setAttribute('aria-label', name + '下移');
        tools.append(up, down);
      }
      const remove = configButton('移除', () => { configSet(spec.key, configGet(spec.key).filter(item => item.id !== value.id)); paint(); }, 'remove'); remove.setAttribute('aria-label', '移除'+subject + name);
      tools.append(remove); row.append(tools); list.append(row);
    });
    if (!values.length) list.append(el('li', 'config-empty', spec.subject?'添加'+subject+'并设置目标。':'添加作物，设置备货数量，再调整种植顺序。'));
    const add = el('div', 'config-add'); const select = el('select', 'config-select'); select.setAttribute('aria-label', '选择'+subject);
    const available = options.filter(item => !values.some(row => row.id === item.value));
    const blank = el('option', '', available.length ? '选择'+subject : '已添加全部'+subject); blank.value = ''; select.append(blank);
    for (const item of available) { const option = el('option', '', item.label); option.value = item.value; select.append(option); }
    const button = configButton('添加'+subject, () => { if (select.value) { configSet(spec.key, [...configGet(spec.key), { id: select.value, target: 0 }]); paint(); } }); button.disabled = true;
    select.disabled = !available.length; select.onchange = () => { button.disabled = !select.value; };
    add.append(select, button); root.append(list, add);
    if (guildTech) paintProgress();
    focusHandle?.focus({ preventScroll:true });
  }
  paint(); return root;
}

async function openAccountLoginSettings(account) {
  const dialog = $('account-login-settings'), form = $('account-login-settings-form');
  const status = $('account-login-settings-status'), fields = clear($('account-login-settings-fields'));
  const save = $('account-login-settings-save'), close = $('account-login-settings-close');
  const session = dialog.editor = {};
  const active = () => dialog.open && dialog.editor === session;
  const help = $('ui-help-popover'), helpHome = help.parentNode, helpNext = help.nextSibling;
  const route = '/api/settings?account=' + encodeURIComponent(account.id);
  $('account-login-settings-title').textContent = (accountDisplayName(account) || '账号') + ' · 登录设置';
  status.textContent = ''; status.hidden = true; save.disabled = true; close.disabled = false;
  close.onclick = () => dialog.close();
  dialog.oncancel = event => { if (close.disabled) event.preventDefault(); };
  form.onsubmit = event => event.preventDefault();
  closeHelpTip(false);
  dialog.append(help);
  dialog.addEventListener('close', () => {
    closeHelpTip(false);
    helpHome.insertBefore(help, helpNext);
  }, { once:true });
  dialog.showModal(); close.focus();
  showFeedback('account-login-settings', '正在读取登录设置…');
  try {
    const data = await call(route);
    if (!active()) return;
    dismissFeedback('account-login-settings');
    if (data.recovery) { status.textContent = data.recovery.message; status.hidden = false; return; }
    const draft = structuredClone(data.settings);
    const rowVisibility = [];
    const rows = new Map();
    const windowFields = el('div','config-child-fields'); windowFields.id = 'account-login-settings-window-fields';
    let windowOpen = true;
    function paintWindow() {
      const available = draft.reconnect.windowEnabled;
      windowFold.hidden = !available;
      windowFields.hidden = !available || !windowOpen;
      windowFold.textContent = windowFields.hidden ? '展开' : '收起';
      windowFold.setAttribute('aria-expanded', String(!windowFields.hidden));
      windowFold.setAttribute('aria-label', windowFold.textContent + '「指定时段独立等待」参数');
    }
    const windowFold = configButton('收起', () => { closeHelpTip(false); windowOpen = !windowOpen; paintWindow(); }, 'config-fold-button');
    windowFold.setAttribute('aria-controls', windowFields.id);
    const changed = () => {
      for (const [row, spec] of rowVisibility) row.hidden = spec.when ? !spec.when(draft) : false;
      paintWindow();
      save.disabled = JSON.stringify(draft) === JSON.stringify(data.settings);
    };
    for (const spec of configGroups.find(group => group.id === 'reconnect').fields) {
      const [group, name] = spec.key.split('.');
      const id = 'account-login-field-' + spec.key.replaceAll('.', '-');
      const row = el('div', 'config-row'), heading = el('div', 'config-label-line'), title = el('label', 'config-label', spec.label);
      const control = el('div','config-control');
      row.dataset.kind = spec.kind;
      title.htmlFor = id;
      heading.append(title);
      const description=configNumericFieldHelp(spec,data.rules?.numbers?.[spec.key]);
      if (description) heading.append(makeHelpTip(spec.label, description));
      if (spec.key === 'reconnect.windowEnabled') heading.append(windowFold);
      let input;
      const write = value => { draft[group][name] = value; changed(); };
      if (spec.kind === 'switch') {
        input = $('config-switch-template').content.firstElementChild.cloneNode(true);
        configPaintSwitch(input,draft[group][name]);
        input.onclick = () => { write(!draft[group][name]); configPaintSwitch(input,draft[group][name]); };
      } else {
        input = el('input', spec.kind === 'time' ? 'config-input' : '');
        input.type = spec.kind === 'time' ? 'time' : 'number'; input.required = true;
        if (input.type === 'time') {
          const minute = draft[group][name] % 1440;
          input.value = String(Math.floor(minute/60)).padStart(2,'0') + ':' + String(minute%60).padStart(2,'0');
          input.oninput = () => {
            const [hours, minutes] = input.value.split(':').map(Number);
            write(input.value ? hours*60+minutes : null);
          };
        } else {
          const rule = data.rules.numbers[spec.key];
          const legacy = spec.key === 'reconnect.intervalSeconds';
          input.min = String(legacy ? 1 : rule.min); input.max = String(rule.max); input.step = '1';
          input.value = legacy && draft.reconnect.intervalSeconds === 0 ? draft.reconnect.intervalMinutes*60 : draft[group][name];
          input.oninput = () => write(input.value === '' ? null : input.valueAsNumber);
        }
      }
      input.id = id;
      input.setAttribute('aria-label', spec.label);
      if (spec.kind === 'number') {
        const line = el('div','config-number');
        line.append(input);
        if (spec.unit) line.append(el('span','',spec.unit));
        control.append(line);
      } else control.append(input);
      row.append(heading,control); rows.set(spec.key,row); rowVisibility.push([row,spec]);
    }
    for (const [title, keys] of loginSettingsSections) {
      const section = el('section','login-settings-section');
      section.append(el('h3','',title));
      for (const key of keys) {
        if (configFieldChildren['reconnect.windowEnabled'].includes(key)) windowFields.append(rows.get(key));
        else section.append(rows.get(key));
        if (key === 'reconnect.windowEnabled') section.append(windowFields);
      }
      fields.append(section);
    }
    changed();
    form.onsubmit = async event => {
      event.preventDefault();
      if (!active() || save.disabled) return;
      save.disabled = close.disabled = true;
      for (const input of fields.querySelectorAll('input, button')) input.disabled = true;
      try {
        const updated = await call(route, { method:'POST', body:JSON.stringify({ settings:draft, revision:data.revision,
          baseRevision:data.baseRevision, cityWarAssignmentEndTime:data.cityWarAssignment?.endTime ?? null }) });
        if (account.id === current) loopSettingsRevision = updated.revision;
        if (configEditor.owner === account.id && !configIsDirty()) configEditor.owner = null;
        if (active()) {
          dialog.close();
          showFeedback('account-login-settings', '登录设置已保存。', 'success');
        }
      } catch (error) { if (active()) reportError(error); }
      finally {
        if (active()) {
          close.disabled = false;
          for (const input of fields.querySelectorAll('input, button')) input.disabled = false;
          changed();
        }
      }
    };
  } catch (error) { if (active()) { dismissFeedback('account-login-settings'); reportError(error); } }
}

async function configSave(event, scope = null) {
  event?.preventDefault();
  if (!configEditor.draft || configEditor.busy || configEditor.owner !== current) return;
  const activity = activityHubDefinitions.has(scope);
  const activityKeys = activity && activitySettingsMount?.scope === scope ? activitySettingsMount.keys : null;
  if (activity && (!activityKeys || activitySettingsScope() !== scope)) return;
  if (scope && configEditor.data?.recovery) { movedSettingsMessage(scope, configEditor.data.recovery.message, 'error'); return; }
  const conflicts = [...configDraftConflicts.keys()].filter(key => !activityKeys || activityKeys.has(key));
  if (conflicts.length) return reviewConfigDraftConflicts(conflicts);
  if (!configCheckForm(scope, activityKeys)) return;
  const account = current;
  const draft = structuredClone(configEditor.draft);
  const originalDraft = JSON.stringify(draft);
  const submitted = scope ? structuredClone(configEditor.baseline) : draft;
  for (const key of activityKeys ?? []) {
    const [group, field] = key.split('.');
    submitted[group][field] = draft[group][field];
  }
  const text = JSON.stringify(submitted);
  let reloadForConflict = false;
  configBusy(true);
  if (scope) {
    const kind = activity ? $('activity-hub-config-message').dataset.kind : feedbackKind(scope + '-message');
    if (kind !== 'error') movedSettingsMessage(scope, '');
  } else if (feedbackKind('config-message') !== 'error') configMessage('');
  configUpdateState();
  try {
    const data = await call('/api/settings', { method: 'POST', body: JSON.stringify({ settings: submitted, revision: configEditor.data.revision,
      baseRevision: configEditor.data.baseRevision, recoveryId:configEditor.data.recovery?.id,
      cityWarAssignmentEndTime: configEditor.data.cityWarAssignment?.endTime ?? null }) });
    if (account !== current) return;
    const edited = JSON.stringify(configEditor.draft) !== text;
    if (data.settings.activityAutomation.adRewards !== configEditor.baseline.activityAutomation.adRewards ||
      JSON.stringify(data.settings.ads) !== JSON.stringify(configEditor.baseline.ads)) shopCatalogCache.delete('ad');
    configEditor.data = data; configEditor.baseline = structuredClone(data.settings);
    configClearFieldErrors();
    paintCityWarAssignment();
    if (activity) {
      for (const key of activityKeys) {
        const [group, field] = key.split('.');
        if (JSON.stringify(configGet(key)) !== JSON.stringify(submitted[group][field])) continue;
        const value = data.settings[group][field];
        if (JSON.stringify(value) === JSON.stringify(configGet(key))) continue;
        configEditor.draft[group][field] = value;
        const widget = configEditor.widgets.get(key);
        if (widget) widget.row.replaceWith(configRenderField(widget.spec));
      }
    } else if (!edited) {
      const normalized=JSON.stringify(data.settings)!==text;
      configEditor.draft=structuredClone(data.settings);
      if(normalized){
        const sent=JSON.parse(text);
        for(const [key,widget] of configEditor.widgets){
          const old=key.split('.').reduce((v,k)=>v?.[k],sent);
          if(JSON.stringify(old)!==JSON.stringify(configGet(key)))widget.row.replaceWith(configRenderField(widget.spec));
        }
      }
    }
    configUpdateVisibility();
    configRenderUsage();
    if (scope) {
      movedSettingsMessage(scope, '本活动设置已保存。', 'success');
      void refreshLoop();
    } else {
      configMessage('配置已保存。', 'success');
    }
  } catch (error) {
    if (error.code !== 'CONSOLE_VERSION_MISMATCH' && account === current) {
      if (error.fields?.revision && configIsDirty()) {
        parkConfigDraft();
        reloadForConflict = true;
      } else if (!error.fields || error.fields.revision || JSON.stringify(configEditor.draft) === originalDraft) configErrors(error, scope);
    }
  }
  finally {
    if (account === current) {
      configBusy(false); configUpdateState();
      if (reloadForConflict) await configLoad(true);
    }
  }
}

async function openConfigHistory() {
  const owner = current, serial = configEditor.serial;
  if (!owner || configEditor.owner !== owner || !configEditor.draft || configEditor.busy) return;
  const active = () => current === owner && configEditor.owner === owner && configEditor.serial === serial && !configEditor.busy;
  const route = '/api/settings/history?account=' + encodeURIComponent(owner);
  try {
    const { entries } = await call(route);
    if (!active()) return;
    const valueText = (value, field) => {
      if (value == null) return '—';
      if (typeof value === 'boolean') return value ? '开' : '关';
      if (field?.kind === 'choice' || field?.kind === 'radio') {
        const choices = typeof field.options === 'function' ? field.options() : field.options;
        const choice = choices?.find(([key]) => String(key) === String(value));
        if (choice) return choice[1];
      }
      if (field?.kind === 'multi' && Array.isArray(value)) {
        const options = configEditor.data.catalog[field.catalog] ?? [];
        return value.map(key => options.find(option => option.value === key)?.label ?? key).join('、') || '未选择';
      }
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
    };
    const rows = entries.map(entry => {
      const savedAt = when(entry.at), view = smallButton('查看差异');
      view.setAttribute('aria-label', '查看差异 · ' + entry.name + ' · ' + savedAt);
      view.onclick = async () => {
        view.disabled = true;
        try {
          const snapshot = await call(route + '&id=' + encodeURIComponent(entry.id));
          if (!active() || !view.isConnected || !$('modal').open) return;
          const draft = configEditor.draft, original = JSON.stringify(draft), changes = [];
          for (const [group, fields] of Object.entries(snapshot.settings)) for (const [key, value] of Object.entries(fields)) {
            const before = draft[group]?.[key];
            if (JSON.stringify(before) === JSON.stringify(value)) continue;
            const path = group + '.' + key, field = configEditor.fields.get(path);
            changes.push([field?.label || path, el('span','break-all',valueText(before, field)),
              el('span','break-all',valueText(value, field))]);
          }
          openConfirm('配置差异 · ' + snapshot.name, [el('p','dim','载入为草稿，保存后生效。'),
            changes.length ? table(['参数','当前草稿','快照'],changes) : el('p','dim','与当前草稿一致')], () => {
            if (!active() || JSON.stringify(configEditor.draft) !== original) throw Error('当前配置已变化，请重新查看差异');
            configEditor.draft = snapshot.settings;
            configClearFieldErrors();
            configRender();
            configMessage('快照已载入草稿。', 'success');
          }, '载入草稿');
        } catch (error) { if (active()) reportError(error); }
        finally { view.disabled = false; }
      };
      return [entry.name, el('span','dim',savedAt), view];
    });
    const list = rows.length ? table(['名称','保存时间','操作'],rows) : el('p','dim','暂无配置快照');
    if (rows.length) list.classList.add('config-snapshot-table');
    openConfirm('快照', [list], async () => {
      if (!active() || !configCheckForm()) return;
      const title = await accountDialog('保存配置快照', '为当前草稿命名。', '');
      if (title === null || !active()) return;
      await call(route, { method:'POST', body:JSON.stringify({ confirm:true, name:title, settings:configEditor.draft }) });
      if (active()) configMessage('快照已保存。', 'success');
    }, '保存快照');
  } catch (error) { if (active()) reportError(error); }
}

async function configImportFile(event) {
  const file = event.target.files?.[0]; event.target.value = '';
  if (!file || !configEditor.draft || configEditor.busy) return;
  if (file.size > 262144) { configMessage('配置文件不能超过 256 KB。', 'error'); return; }
  const account = current, original = JSON.stringify(configEditor.draft);
  configBusy(true); configUpdateState();
  try {
    let document;
    try { document = JSON.parse(await file.text()); } catch { throw new Error('文件不是有效 JSON，请选择本工具导出的配置文件。'); }
    const data = await call('/api/settings/validate', { method: 'POST', body: JSON.stringify({ document }) });
    if (account !== current) return;
    if (JSON.stringify(configEditor.draft) !== original) { configMessage('导入期间草稿发生了更改，已保留当前草稿。需要替换时请再次导入。'); return; }
    configEditor.draft = data.settings; configEditor.errors = {}; configRender();
    configMessage('配置已导入草稿。请检查各项设置，点击“保存配置”后才会生效。', 'info');
  } catch (error) { if (account === current) configErrors(error); }
  finally { if (account === current) { configBusy(false); configUpdateState(); } }
}

function downloadConfigDraft(settings, filename) {
  const exported = { format:'crazywaterword-automation', version:1, settings };
  const blob = new Blob([JSON.stringify(exported, null, 2)], { type:'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = filename; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function configExport() {
  if (!configEditor.draft || configEditor.busy || !configCheckForm()) return;
  const account = current, draft = structuredClone(configEditor.draft);
  configBusy(true); configUpdateState();
  try {
    const data = await call('/api/settings/validate', { method: 'POST', body: JSON.stringify({ settings: draft, export: true }) });
    if (account !== current) return;
    downloadConfigDraft(data.settings, '疯狂水世界-游戏配置.json');
    configMessage('已导出当前草稿，仅包含游戏配置，不含账号、登录凭据和当日用量。', 'success');
  } catch (error) { if (account === current) configErrors(error); }
  finally { if (account === current) { configBusy(false); configUpdateState(); } }
}

function renderMerchantRewardTiers(root, { profit, tiers, next }) {
  const section = el('section', 'merchant-profit-rewards');
  const header = el('div', 'bar merchant-profit-heading');
  header.append(el('strong', '', '累计利润奖励'));
  section.append(header);
  if (!tiers.length) {
    section.append(el('p', 'dim', '本期奖励档位待同步'));
    root.append(section);
    return;
  }

  const nextTier = tiers.find(row => row.id === next);
  header.append(el('span', 'dim', profit === null ? '当前利润待同步' : '当前 ' + fmt(profit) +
    (nextTier ? ' · 下一档还差 ' + fmt(nextTier.target - profit) : '')));
  const list = el('ol', 'merchant-profit-tiers');
  list.setAttribute('aria-label', '累计利润奖励档位');
  list.tabIndex = 0;
  let nextNode;
  for (const tier of tiers) {
    const item = el('li', 'merchant-profit-tier');
    item.dataset.state = tier.state;
    if (tier.id === next) { item.classList.add('merchant-profit-next'); nextNode = item; }
    item.append(el('strong', '', '第 ' + tier.id + ' 档 · ' + fmt(tier.target)), el('span', 'dim', tier.state));
    for (const reward of tier.rewards) {
      const row = el('div', 'merchant-profit-item');
      if (reward.icon) row.append(iconEl(reward.icon, 18, reward.name, true));
      row.append(el('span', '', reward.name + ' ×' + fmt(reward.num)));
      item.append(row);
    }
    if (!tier.rewards.length) item.append(el('span', 'dim', '奖励内容待同步'));
    list.append(item);
  }
  const controls = el('div', 'bar merchant-profit-navigation');
  const older = smallButton('‹'), newer = smallButton('›');
  older.setAttribute('aria-label', '上一组利润奖励'); newer.setAttribute('aria-label', '下一组利润奖励');
  const update = () => {
    older.disabled = list.scrollLeft <= 1;
    newer.disabled = list.scrollLeft >= list.scrollWidth - list.clientWidth - 1;
  };
  older.onclick = () => { list.scrollBy(-list.clientWidth, 0); update(); };
  newer.onclick = () => { list.scrollBy(list.clientWidth, 0); update(); };
  list.onscroll = update;
  controls.append(older, newer); header.append(controls); section.append(list); root.append(section);
  requestAnimationFrame(() => {
    if (nextNode && list.isConnected) list.scrollLeft = nextNode.offsetLeft - list.firstElementChild.offsetLeft;
    update();
  });
}

function openMerchantTrades() {
  const scope = activityAccountScope(), dialog = $('modal'), viewport = window.visualViewport ?? window;
  const root = el('div','merchant-trade-history'), toolbar = el('div','bar merchant-history-filters');
  const period = el('select','config-select'), side = el('select','config-select');
  period.setAttribute('aria-label','海商王期次');
  side.setAttribute('aria-label','成交类型');
  for (const [value,label] of [['','全部类型'],['buy','买入'],['sell','卖出']]) side.add(new Option(label,value));
  const list = el('div','merchant-history-records'), pagination = el('div','bar merchant-history-pages'), count = el('span','dim');
  const prev = smallButton('上一页'), next = smallButton('下一页');
  pagination.setAttribute('role','group'); pagination.setAttribute('aria-label','成交记录分页');
  count.setAttribute('role','status');
  // 每行最多两行文字，预留标题、筛选、归档说明与底部操作的空间。
  const fitPageSize = () => Math.max(1, Math.min(12, Math.floor(((viewport.height ?? window.innerHeight) * .9 - 190) / 42)));
  let page = 1, pageSize = fitPageSize(), serial = 0;
  const active = () => dialog.open && root.isConnected && activityAccountScope() === scope;
  const money = value => value == null ? '—' : value.toLocaleString('zh-CN');
  const labels = { confirmed:'已确认', unknown:'待确认', rejected:'被拒绝', notSent:'未发送' };
  const line = (text, className = '') => {
    const node = el('span', 'merchant-history-line ' + className, text);
    node.title = text;
    return node;
  };
  async function load() {
    const token = ++serial;
    const show = () => active() && token === serial;
    const params = new URLSearchParams({ view:'trades', page, pageSize, kind:side.value });
    if (period.value) {
      const [start,id] = period.value.split(':'); params.set('period',id); params.set('start',start);
    }
    prev.disabled = next.disabled = true;
    count.textContent = '正在读取…';
    try {
      const data = await call('/api/merchant/history?' + params);
      if (!show()) return;
      clear(period);
      for (const row of data.periods) period.add(new Option('第 ' + row.period + ' 期 · ' + activityDateFormat.format(row.startTime*1000),
        row.startTime + ':' + row.period));
      if (data.selected) period.value = data.selected.startTime + ':' + data.selected.period;
      else period.add(new Option('暂无期次',''));
      page = data.page;
      count.textContent = page + ' / ' + data.pages + ' 页 · ' + data.total + ' 笔';
      prev.disabled = page <= 1; next.disabled = page >= data.pages;
      clear(list);
      if (!data.rows.length) list.append(el('p','config-help','本期暂无匹配的买卖记录'));
      else list.append(table(['时间 / 港口','商品 / 数量','商会币','状态'], data.rows.map(row => {
        const place = el('div');
        place.append(line(activityDateFormat.format(row.time*1000)), line(row.city, 'dim'));
        const item = el('div','merchant-history-product');
        item.append(line((row.kind === 'buy' ? '买 ' : '卖 ') + row.goods));
        if (row.quantity != null) item.append(line('×' + money(row.quantity)));
        const amount = el('div'); amount.append(line(money(row.amount)));
        if (row.profit != null) amount.append(line('利润 ' + money(row.profit), 'dim'));
        const state = line(row.verified ? '已成交' : row.status === 'confirmed' ? '成交待核实' : labels[row.status] ?? '待确认');
        if (row.reason) state.title = row.reason;
        return [place,item,amount,state];
      })));
      if (data.selected?.archived > 0) list.append(el('p','config-help','本期已有 ' + data.selected.archived + ' 条旧操作归入累计统计。'));
    } catch (error) {
      if (show()) { list.textContent = '成交记录读取失败 · ' + error.message; count.textContent = ''; }
    }
  }
  period.onchange = side.onchange = () => { page = 1; void load(); };
  prev.onclick = () => { page--; void load(); };
  next.onclick = () => { page++; void load(); };
  const resizePage = () => {
    const size = fitPageSize();
    if (size === pageSize || !active()) return;
    page = Math.floor((page - 1) * pageSize / size) + 1;
    pageSize = size;
    clear(list);
    void load();
  };
  toolbar.append(period,side); pagination.append(prev,count,next);
  root.append(toolbar,list);
  openConfirm('海商王成交记录',[root],null,undefined,{extraActions:pagination,cancelText:'关闭'});
  viewport.addEventListener('resize', resizePage);
  dialog.addEventListener('close', () => viewport.removeEventListener('resize', resizePage), {once:true});
  void load();
}

function renderMerchantPreview(root, status, { interactive = false, openPacking = false } = {}) {
  const time = value => value ? new Date(value * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '未同步';
  const hour = value => new Date(value * 1000).toLocaleTimeString('zh-CN', { timeZone:'Asia/Shanghai', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
  const number = value => value == null ? '—' : Number(value).toLocaleString('zh-CN');
  const { phase, event, state, shipPort, quote, radar, timing, evaluation, history, firstReport, arrivalReport, comparison } = status;
  const activity = ['活动状态 ' + phase];
  if (event) {
    if (event.period > 0) activity.push('第 ' + event.period + ' 期');
    activity.push(time(event.startTime) + ' 至 ' + time(event.endTime));
  }
  root.append(el('p', 'config-help', activity.join(' · ')));
  if (interactive) {
    const trades = smallButton('成交记录'), links = el('div','bar');
    trades.onclick = openMerchantTrades;
    links.append(trades); root.append(links);
    if (status.active) {
      const ranking = el('details'), result = el('div');
      ranking.append(el('summary','','个人利润榜'),result);
      ranking.ontoggle = () => {
        if (ranking.open) void renderActivityRankReadOnly(result,'merchant');
      };
      root.append(ranking);
    }
  }
  if (status.rewardTiers) renderMerchantRewardTiers(root, status.rewardTiers);
  if (firstReport) root.append(el('p', 'config-help', '首趟自动共享商情 · ' + firstReport));
  if (arrivalReport) root.append(el('p', 'config-help', '到港自动共享商情 · ' + arrivalReport));
  if (state) {
    const portName = shipPort?.name;
    const location = shipPort?.state === 'target'
      ? (portName ? '前往' + portName : '目标城池待同步') + ' · ' +
        (shipPort.arrivalAt ? '预计到港 ' + time(shipPort.arrivalAt) : '等待到港确认')
      : shipPort?.state === 'docked' ? (portName ? '停靠 ' + portName : '停靠城池待同步') : '船况待同步';
    root.append(el('p', 'config-help', location + ' · 商会币 ' + number(state.coins) + ' · 游戏累计利润 ' + number(state.profit)));
    if (status.shipCargo && !interactive) root.append(el('p', 'config-help', '当前船货 · ' + status.shipCargo.current));
    const cargoRows = state.goods.map(g => [g.name + ' · ' + g.pid, number(g.num), number(g.buyPrice)]);
    if (!cargoRows.length) cargoRows.push(['空载','—','—']);
    cargoRows[0].push(state.capacity == null ? '待同步' : number(state.occupied)+' / '+number(state.capacity)+' 格');
    const cargoTable = table(['持货批次','数量','买入单价','船舱'],cargoRows);
    cargoTable.querySelector('tbody tr').lastElementChild.rowSpan = cargoRows.length;
    root.append(cargoTable);
    if (quote.collectedAt) {
      const prices = el('details');
      prices.append(el('summary', '', '本港实价 · ' + time(quote.collectedAt)),
        table(['商品', '单价', '联盟已购'], quote.goods.map(g => [g.name, number(g.price), number(g.stock)])));
      root.append(prices);
    }
    root.append(el('p', 'config-help', '联盟商情 ' + (radar.valid == null ? radar.reason || '未同步' : radar.valid + ' 条') + ' · 下次报价刷新 ' + time(timing.nextRefreshAt)));
    if (status.pointerIntel) {
      const {known,required,reason,releaseAt} = status.pointerIntel;
      root.append(el('p','config-help',reason || '用针情报 · ' + (known ?? '待同步') + '/' + required + ' 港 · ' +
        (status.checkedAt >= releaseAt ? '已到门槛解除时间' : '已满足门槛')));
    }
    if (status.pointerPlan) {
      const {mode,used,limit,freeRemaining,stopped}=status.pointerPlan;
      const summary=stopped?'已达 5,000 万 · 转自然走商'
        : mode==='eventFree' ? '本期免费针可用 '+(freeRemaining==null?'待核对':number(freeRemaining))+' 枚'
          : '本期用针 '+number(used)+(limit==null?'':' / '+number(limit))+' 枚';
      root.append(el('p','config-help',summary));
    }
    if (status.closing) {
      const {arrival,pointers,batches,deadline} = status.closing;
      root.append(el('p','config-help','收盘前加速航次 · ' + hour(deadline) + ' 收盘 · 预计 ' + hour(arrival) +
        ' 到港 · 用针 ' + number(pointers) + ' 枚 · 预计可售 ' + number(batches) + ' 批'));
    }
    if (status.portIntel?.length) {
      const intel=el('details');
      intel.append(el('summary','','港口情报（只读）'),table(['港口','特产','紧缺','共享人'],status.portIntel.map(row=>{
        const portState = row.cityId === shipPort?.cityId ? shipPort.state : null;
        const suffix = portState === 'target' ? '（目标）' : portState === 'docked' ? '（停靠）' : '';
        const port=el('div','',row.name + suffix);
        if(row.previous) port.append(el('p','dim','上次 '+row.previous.specialty+' / '+row.previous.shortage+' · '+time(row.previous.at)));
        return [port,row.specialty,row.shortage,row.reportName || '—'];
      })));
      root.append(intel);
    }
    if (evaluation?.text) root.append(el('p', 'config-help', evaluation.text));
    if (comparison?.length) {
      const trade = el('details','merchant-packing-comparison');
      trade.open = openPacking;
      trade.append(el('summary','','配货策略对照'),el('p','config-help','按当前报价试算。满舱双向要求两港特产互为紧缺，凑满才出发。'));
      if (status.comparisonAdvice) trade.append(el('p','config-help',status.comparisonAdvice));
      trade.append(table(['装法','本程方案','净收益'],comparison.map(row => {
        const plan = el('div','',row.plan);
        if (row.packing) {
          const {space,capacity,batches} = row.packing;
          plan.append(el('div','dim',number(space)+' / '+number(capacity)+' 格 · 可售 '+number(batches)+' 批'));
        }
        if (row.purchases?.length) {
          const items = el('details');
          items.append(el('summary','','采购明细 · '+row.purchases.length+' 种'));
          for (const item of row.purchases) items.append(el('div','',item.name+' ×'+number(item.count)),el('div','dim',
            '每件买 '+number(item.buyPrice)+' · 估卖 '+number(item.sellPrice)+'（'+(item.source || '参考价估算')+'）' +
            ' · 占 '+number(item.space)+' 格 · 预计净利 '+number(item.profit)));
          plan.append(items);
        }
        const profit = row.profit == null ? '—' : (row.estimated ? '预计 ' : '实价 ') + number(row.profit) + (row.approximate?'（近似）':'');
        return [row.name+(row.current?'（当前）':''),plan,profit];
      })));
      root.append(trade);
    }
  }
  if (!history?.summary) return;
  const { summary, recent } = history;
  const details = el('details');
  details.append(el('summary', '', '成交历史 · 第 ' + summary.period + ' 期 · 已确认 ' + summary.confirmedTrades + ' 笔'),
    el('p', 'config-help', '买入 ' + summary.buys + ' 笔 · 卖出 ' + summary.sells + ' 笔 · 回款 ' + number(summary.sellProceeds) +
      ' · 已售净收益 ' + number(summary.realizedProfit) + ' · 待确认 ' + summary.unknownActions + ' 笔'));
  const names = { TradeBuyRequest: '买入', TradeSellRequest: '卖出', TradeMoveRequest: '航行',
    TradeSpeedRequest: '加速', TradeBuySpeedItemRequest: '买指针', TradeCargoUpgradeRequest: '升船' };
  const states = { confirmed: '已确认', unknown: '待确认', rejected: '被拒绝', notSent: '未发送' };
  if (recent.length) details.append(table(['时间', '操作', '商品 / 批次', '状态', '已售净收益'], recent.map(row => [
    time(row.time), names[row.request] ?? row.request, row.goods + (row.pid != null ? ' · ' + row.pid : ''), states[row.status], number(row.net),
  ])));
  if (summary.snapshots > 0) {
    const button = smallButton('回放报价历史');
    const view = el('div');
    button.onclick = async () => {
      button.disabled = true;
      try {
        const data = await call('/api/merchant/history?replay=1' + '&period=' + summary.period + '&start=' + summary.startTime);
        clear(view).append(table(['策略', '匹配成交', '匹配成交净收益', '缺成交证据'], (data.replay?.variants ?? []).map(row => [
          row.name, number(row.verifiedDecisions), number(row.verifiedRealizedProfit), number(row.unverifiedDecisions),
        ])));
      } catch (error) { view.textContent = '历史回放读取失败 · ' + error.message; }
      finally { button.disabled = false; }
    };
    details.append(button, view);
  }
  root.append(details);
}

let latestGuildShipPreviewChange = null;
let guildShipPreviewStreamEpoch = 0;

function invalidateGuildShipPreview(account, reason) {
  const preview = configEditor.previewSummary;
  if (preview?.account !== account || !Number.isSafeInteger(preview.guildShipPreviewRevision)) return;
  configEditor.previewSummary = null;
  const result = $('config-preview-result');
  if (!result.childElementCount || preview.group !== configEditor.selectedGroups[configEditor.category]
      || preview.scope !== $('config-preview-scope').value) return;
  configRenderUsage();
  result.prepend(el('p', 'warn', '已失效 · ' + reason + '，请重新点击「只读预览」。'));
}

function configGuildShipPreviewChanged(account, revision) {
  if (!account || account !== current || !Number.isSafeInteger(revision)) return;
  if (latestGuildShipPreviewChange?.account === account && revision <= latestGuildShipPreviewChange.revision) return;
  latestGuildShipPreviewChange = { account, revision };
  if (revision > configEditor.previewSummary?.guildShipPreviewRevision) invalidateGuildShipPreview(account, '商船状态已变化');
}

function configGuildShipPreviewSyncLost(account) {
  if (!account || account !== current) return;
  latestGuildShipPreviewChange = null;
  guildShipPreviewStreamEpoch++;
  invalidateGuildShipPreview(account, '商船状态同步已中断');
}

async function configPreview(queryApi = call) {
  if (!configEditor.draft || configEditor.busy || !configCheckForm()) return;
  const account = current, original = JSON.stringify(configEditor.draft), category = configEditor.category, group = configEditor.selectedGroups[category], scope = $('config-preview-scope').value;
  const previewStreamEpoch = guildShipPreviewStreamEpoch;
  const contextChanged = () => JSON.stringify(configEditor.draft) !== original || category !== configEditor.category || group !== configEditor.selectedGroups[category] || scope !== $('config-preview-scope').value;
  configBusy(true); configUpdateState(); $('config-preview').textContent = '读取真实状态…';
  try {
    const selected=scope.startsWith('module:')?configEditor.groups.get(scope.slice(7)):null;
    const dedicated={'season-chest':'seasonRewards','guild-ship':'guildShip','guild-mutual':'guildMutual','week-merchant':'weekMerchant','hero-raid-auto':'heroRaidAuto','shop-rewards':'passStage','discount-shop':'discountShop','merchant-week':'merchant',catcher:'catcher','blind-box':'blindBox',ultra:'ultra',snap:'snap','appoint-activity':'appoint',expedition:'expedition','chip-mine':'chipMine','limited-boss':'limitedBoss','hero-extra':'heroExtra','pet-room':'petRoom','trial-auto':'trialAuto','league-battle':'leagueBattle','guild-recruit':'guildRecruit','guild-fort':'guildFort','guild-tech':'guildTech',treasure:'world',radar:'radar','fleet-dispatch':'fleetDispatch','pirate-sweep':'pirateSweep','pirate-hunt':'pirateHunt',worldBoss:'worldBoss',cityWar:'cityWar',forge:'forge',antique:'antique',heroes:'heroes',runtime:'runtime',homeland:'homeland'};
    const runtime=await readLoopStatus(account,queryApi);
    const source=selected?.shop?'shopSweep':selected?.id==='resource-field-upgrade'?'resourceFieldUpgrade':selected?.id==='military-week'?'military':selected?.id==='return-event'?'welfareExtras':selected?dedicated[selected.id]:scope;
    let data;
    if(source){
      data=await queryApi('/api/settings/preview',{method:'POST',body:JSON.stringify({settings:JSON.parse(original),category:source,shop:selected?.shop,welfareScope:selected?.id==='return-event'?'churn':undefined})});
    }else{
      const controls=runtime.controls.filter(c=>selected.controlKeys.includes(c.key));
      data={groupRows:controls,fields:selected.fields,scopeLabel:selected.title,checkedAt:new Date().toISOString(),usage:configEditor.data.usage,viewOnly:true,actions:[],notes:[]};
      if(selected.id==='hero-recruit'||selected.id==='antique-recruit'){
        const category=selected.id==='hero-recruit'?'heroTickets':'antiqueTickets';
        const plan=await queryApi('/api/settings/preview',{method:'POST',body:JSON.stringify({settings:JSON.parse(original),category})});
        data={...data,...plan,moduleActions:plan.actions,moduleNotes:plan.notes,viewOnly:false};
      }
      if (selected.id==='daily-weekly') {
        const plan=await queryApi('/api/settings/preview',{method:'POST',body:JSON.stringify({settings:JSON.parse(original),category:'weekRotation'})});
        const open=plan.weekRotation.filter(row=>row.status==='进行中').length;
        const incomplete=plan.weekRotation.some(row=>row.status==='待同步'||row.status==='未同步'||row.progress==='未同步'&&row.status==='进行中');
        data={...data,...plan,groupRows:[],moduleNotes:plan.notes,
          progress:(open?'进行中 '+open+' 项':incomplete?'周活动日历待同步':'当前没有开放的周轮换活动')+(open&&incomplete?' · 部分进度待同步':'')};
      }
      if(selected.category==='base' && selected.id!=='resources'){
        const plan=await queryApi('/api/settings/preview',{method:'POST',body:JSON.stringify({settings:JSON.parse(original),category:'base'})});
        const bases={building:['build','upgrade','finishUpgrade','speedUpUpgrade','buildSupply','challengeField','giveUpField'],factory:['startProduce','gainFactory','collectProduct','speedUpProduce','nativeProduce'],farm:['farm'],resident:['finishOrder','denyOrder','checkResidentOrders'],cargo:['cargo','cargoLoad','cargoClaim'],gold:['paidGold'],gather:['autoDive','diveEnhance','autoSalvage','salvageEnhance','autoFish','fishEnhance','floaters','antiqueFloaters']};
        data.moduleActions=plan.actions.filter(a=>a.setting?.split('.')[0]===selected.id || bases[selected.id]?.includes(a.kind));
        if (selected.id==='museum') data.museumDrops=plan.museumDrops;
        if (selected.id === 'factory') {
          data.factoryQueue = plan.factoryQueue;
          data.factoryBacklog = plan.factoryBacklog;
          data.factoryShortages = plan.factoryShortages;
          data.notes = [...new Set([...(plan.factoryPetFeedBlockers ?? []), ...(plan.factorySpeedBlockers ?? []), ...data.notes])];
        }
        if (selected.id === 'gather') data.moduleNotes = plan.gatherNotes;
          if (selected.id === 'cargo') data.moduleNotes = data.notes = plan.cargoNotes ?? [];
        if (['building','factory','farm'].includes(selected.id)) {
          if (selected.id === 'farm') data.notes = plan.farmSpeedBlockers ?? [];
          data.moduleNotes = [...data.notes, ...(plan.notes ?? []).filter(note => note.startsWith('已禁止自动领取，产物留在建筑内'))];
        }
        data.usage=plan.usage;
      }
      if(selected.id==='daily-challenges'){
        const plan=await queryApi('/api/settings/preview',{method:'POST',body:JSON.stringify({settings:JSON.parse(original),category:'trialSweeps'})});
        data.trialSweeps=plan.trialSweeps;
        data.progress='今日已确认 '+plan.trialSweeps.paidConfirmed+' 次钻石扫荡 · 已用 '+plan.trialSweeps.diamonds+' 钻';
        data.moduleActions=plan.actions;
        data.usage=plan.usage;
      }
      if(['daily-actions','rewards'].includes(selected.id)){
        const dailyScope=selected.id==='daily-actions'?'arena':'rewards';
        const plan=await queryApi('/api/settings/preview',{method:'POST',body:JSON.stringify({settings:JSON.parse(original),category:'daily',dailyScope})});
        data={...data,...plan,viewOnly:true,moduleActions:plan.actions,moduleNotes:plan.notes};
      }
      const activityNames={'merchant-week':['海商王'],'military-week':['军备竞赛'],'beauty-contest':['海上风采大赛'],'river-series':['走江踏浪','龙王罗盘','酆都法旨','酆都诡事','驱邪除祟']};
      if(activityNames[selected.id]){
        const stats=await queryApi('/api/activity-statistics?refresh=1');
        data.moduleActivities=stats.items.filter(r=>activityNames[selected.id].includes(r.name));
      }

    }
    if (account !== current) return;
    if (contextChanged()) { clear($('config-preview-result')); configMessage('草稿、分组或预览范围已变化，请重新预览。'); return; }
    configEditor.runtime=runtime;configEditor.data.usage=data.usage;if(data.pendingUsage)configEditor.data.pendingUsage=data.pendingUsage;configEditor.previewSummary={...data,account,group,scope};configRenderUsage();
    const root = clear($('config-preview-result'));
    if(data.groupRows){
      root.append(el('h4','',data.scopeLabel+(data.weekRotation?' · 本期活动':' · 草稿与运行状态')));
      if (data.weekRotation) {
        const date = seconds => new Date(seconds * 1000).toLocaleString('zh-CN', {
          timeZone:'Asia/Shanghai', month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false,
        });
        root.append(table(['活动 / 时间','进度与领奖','总开关（草稿）'],data.weekRotation.map(row=>{
          const title=el('div','',row.name);
          title.append(el('div','dim',row.status));
          if(row.startTime>0&&row.endTime>row.startTime)title.append(el('div','dim',date(row.startTime)+' – '+date(row.endTime)));
          const progress=el('div');
          for(const value of new Set([row.progress,row.welfare,row.rewards].filter(value=>value&&value!=='—')))
            progress.append(el('div','',value));
          return [title,progress.childElementCount?progress:'—',row.automation?'开':'关'];
        })));
      }
      if(data.arena){
        const arena=data.arena;
        const bonus=arena.bonus;
        if(bonus)root.append(el('p','dim','冲榜奖励 · '+(bonus.endTime ?
          `${bonus.open?'截止':'已截止'} ${activityDateFormat.format(bonus.endTime*1000)} · 最佳名次 ${bonus.bestRank||'暂无'} · ${bonus.reason||'可领 '+bonus.tiers.length+' 档'}` : bonus.reason)));
        const reward=arena.rewardUsed==null?'未同步':Math.min(arena.rewardUsed, arena.rewardLimit)+'/'+arena.rewardLimit;
        if (arena.dailyLimit !== null) root.append(el('p','config-help','每日自动挑战上限 ' + arena.dailyLimit + ' 次 · 今日已打 ' + (arena.rewardUsed ?? '待同步') + ' 次'));
        root.append(el('h4','','竞技场挑战记录'),el('p','dim','日常任务 '+(arena.progress??'未同步')+' · 今日奖励挑战 '+reward+' · 挑战券 '+(arena.tickets??'未同步')+(arena.condition?' · '+arena.condition:'')));
        root.append(arena.reports?.length?table(['挑战时间','对手','结果'],arena.reports.map(row=>[
          new Date(row.time*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}),row.opponent||'—',row.result,
        ])):el('p','dim',arena.reports?'游戏暂无主动挑战战报':'竞技场战报未同步'));
      }
      if(data.trialSweeps){
        const progressCell=(used,limit,reason,detail,prefix='')=>{
          const count=used==null||limit==null?'次数待同步':used+'/'+limit+' 次';
          const box=el('div','',prefix+count);
          if(detail)box.append(el('div','dim',detail));
          box.append(el('div','dim',reason||'可排'));
          return box;
        };
        const sweeps=table(['副本','首轮免费扫荡','广告扫荡','钻石扫荡'],data.trialSweeps.items.map(row=>[
          row.name,
          progressCell(row.free.used,row.free.limit,row.free.reason),
          progressCell(row.ad.used,row.ad.limit,row.ad.reason),
          progressCell(row.paid.used,row.paid.limit,row.paid.reason,row.paid.normalUsed==null||row.paid.normalLimit==null?'游戏普通次数待同步':'游戏普通 '+row.paid.normalUsed+'/'+row.paid.normalLimit+' 次','本工具已确认 '),
        ]));
        sweeps.classList.add('trial-sweep-preview');
        root.append(sweeps);
      }
      if (data.moduleActions?.length) {
        root.append(table(['拟执行动作', '消耗'], data.moduleActions.map(action => {
          const label = el('div', '', action.label);
          if (action.detail) label.append(el('div', 'dim config-preview-action-detail', action.detail));
          return [label, action.costs.map(cost => cost.name + ' ×' + cost.num).join('、') || '—'];
        })));
      } else if (data.moduleActions) {
        root.append(el('p', 'dim', data.trialSweeps ? '当前无可排扫荡' : '当前无可排动作'));
      }
      if (data.moduleNotes?.length) {
        const notes = el('ul', 'config-preview-list');
        for (const reason of data.moduleNotes) notes.append(el('li', 'dim', reason));
        root.append(notes);
      }
      if (data.museumDrops?.length) {
        const drops = el('details');
        drops.append(el('summary','','文物碎片来源'),table(['碎片','地图','最低星级','探索进度'],data.museumDrops.map(row=>[
          row.name,row.map,row.first+' 星',!row.open ? '地图未同步或未开放' : row.current ? '当前星级可掉落' :
            row.missing !== null ? '距 '+row.next+' 星差 '+fmt(row.missing) : '当前暂无已确认掉落',
        ])));
        root.append(drops);
      }
      if (data.factoryQueue?.length) {
        root.append(table(['工厂', '游戏队列', '拟入队', '游戏自动目标', '入队条件'], data.factoryQueue.map(row => [
          row.name, row.occupied == null || row.capacity == null ? '待同步' : row.occupied + ' / ' + row.capacity,
          String(row.planned), row.nativeTarget || '未启用', row.reason || '—',
        ])));
      }
      renderFactoryBacklog(root, data.factoryBacklog, data.factoryShortages);
      if(data.moduleActivities)root.append(data.moduleActivities.length?table(['活动','状态','进度'],data.moduleActivities.map(r=>[r.name,r.status,r.progress])):el('p','dim','尚无对应活动数据'));
      if(data.fields.length)root.append(table(['参数','草稿值'],data.fields.map(f=>{
        const value=configGet(f.key);
        const allies = configEditor.playerData;
        const fleetOptions = f.kind === 'fleetChoices' && (typeof f.options === 'function' ? f.options() : f.options);
        const text = ['dailies.arenaMode','dailies.arenaTarget'].includes(f.key) ? f.options.find(([id]) => id === value)?.[1]
          : ['cityWar.mode','cityWar.followDefault'].includes(f.key) ? f.options().find(([id]) => id === (f.getChoiceValue?.() ?? value))?.[1]
          : f.key === 'cityWar.followPlayerId' ? (value ? [...(allies?.members ?? []), ...(allies?.selectedLabels ?? [])]
            .find(row => row.id === value)?.name ?? '盟友昵称待同步' : '未选')
          : f.kind === 'cityWarModes' ? configGet('cityWar.fleetIds').map(id => {
            const setting = configCityWarFleetSelection(configEditor.draft.cityWar,id);
            return id + '：' + (setting === 'inherit' ? '沿用全局'
              : configCityWarModes.find(([mode]) => mode === setting)?.[1] ?? '请选择逐队模式');
          }).join('、') || '未选择舰队'
          : f.kind === 'fleetChoices' && f.multiple ? configGet(f.fleets).map(id =>
            id + '：' + configFleetMineText(fleetOptions, value?.[id] ?? 'inherit')).join('、') || '未选择舰队'
          : f.kind === 'fleetChoices' ? Object.entries(value ?? {}).filter(([id]) => configGet(f.fleets).includes(id))
          .map(([id, choice]) => id + '：' + (fleetOptions.find(([option]) => option === choice)?.[1] || choice)).join('、') || '沿用全局' : null;
        return [f.label,text??(typeof value==='boolean'?(value?'开':'关'):Array.isArray(value)?value.map(v=>typeof v==='object'?JSON.stringify(v):String(v)).join('、')||'未选':String(value??'未配置'))];
      })));
      const runtimeRows=data.trialSweeps?data.groupRows.filter(c=>!['schedule.trialSweep','trials.ads','trials.paid'].includes(c.key)):data.groupRows;
      if(runtimeRows.length)root.append(table(['功能','最近进度','执行条件'],runtimeRows.map(c=>[c.label,c.progress,c.condition])));
      if(!data.weekRotation)root.append(el('p','dim','只读 · 运行状态取自已保存配置'));
      return;
    }
    if(data.dispatch){if(data.dispatch.fuel!==undefined)root.append(el('p','config-help','汽油库存 '+(data.dispatch.fuel??'未同步')+' · 待确认占用 '+(data.dispatch.pending??'未同步')));root.append(table(['舰队','状态'],(data.dispatch.fleets??[]).map(f=>[f.name||f.buildingId,f.reason||'当前可用'])));}
    root.append(el('p', 'config-help', (data.scopeLabel || '当前分类') + (data.viewOnly ? ' · 只读' : ' · 可排 '+data.actions.length+' 项') + ' 检查时间：' + new Date(data.checkedAt).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })));
    renderFactoryBacklog(root, data.factoryBacklog, data.factoryShortages);
    if (data.league) {
      const league = data.league, show = value => value == null ? '待同步' : typeof value === 'number' ? fmt(value) : value;
      const order = league.order;
      if (order?.order) {
        root.append(el('p','config-help',(order.aboveCap?'超线争平队序 ':order.fixedOrder?'当前出战队序 ':'推荐队序 ')+order.order.join(' → ')+' · 预计 '+order.wins+'/'+order.order.length+' 路占优'+
          (order.name?' · '+order.name:'')+' · 已比较 '+order.compared+'/'+order.total+' 位对手'),
          table(['对局','我方','对手'], order.order.map((index, slot)=>[
            '第 '+(slot+1)+' 路', '第 '+index+' 队 · '+show(order.own[index-1]), show(order.rival[slot]),
          ])));
      } else if (order?.reason) root.append(el('p','config-help',order.reason));
      root.append(
        el('p','config-help','分组段位 ' + show(league.roomDan) + ' · 预计结算 ' + show(league.predictDan)),
        el('p','config-help','积分 ' + show(league.score) + ' · 排名 ' + show(league.rank) + ' · 挑战券 ' + show(league.tickets)),
        el('p','config-help','累计可收集 ' + show(league.collect) + ' · 战令积分 ' + show(league.passScore) + ' · 可领 ' + show(league.claimableTiers) + (league.claimableTiers == null ? '' : ' 档')),
      );
    }
    if (data.chipMine) {
      const { reason, reward, fightTimes, maxFightTimes, forecast } = data.chipMine;
      if (reason) root.append(el('p', 'config-help', reason));
      else if (reward) {
        const reset = new Date(reward.rewardResetTime * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
        root.append(el('p', 'config-help', '本周期采矿奖励 ' + reward.myRewardTimes + ' / ' + reward.maxRewardTimes + ' · 重置 ' + reset));
        root.append(el('p', 'config-help', maxFightTimes == null ? '服务器共享抢占次数待同步' : '服务器共享抢占 ' + fightTimes + ' / ' + maxFightTimes));
        paintMineForecast(root,forecast);
      }
    }
    if (data.merchant) renderMerchantPreview(root, data.merchant);
    if (data.treasure) {
      const state = data.treasure;
      const names = {ORANGE:'万吨',PURPLE:'中型',BLUE:'小型'};
      const scope = state.shipTypes ? (state.shipTypes.map(type=>names[type]).join('、') || '暂停常规参与')
        : state.onlyTenThousand === false ? '万吨、小型和中型货轮' : '仅万吨货轮';
      root.append(el('p', 'config-help', `类型范围 ${scope} · 范围内 ${data.counts?.treasures ?? 0} 艘 · 舰队 ${data.counts?.fleets ?? 0} 支 · 汽油 ${state.fuel ?? '未确认'} · 每队费用 ${state.fuelPerFleet ?? '未确认'} · 今日领奖 ${state.todayRewardTimes ?? '未确认'} / ${state.rewardLimit ?? '未确认'}`));
      if (state.fallback) root.append(el('p','config-help','中小货轮兜底 · '+(state.fallback.types.map(type=>names[type]).join('、') || '未选船型')+' · '+(state.fallback.open ? '在兜底时段' : '等待兜底时段')));
      const mode = el('p', 'config-help title-with-help', '参与模式：' + (state.participationMode === 'always' ? '每次参与' : '打满就停'));
      mode.append(makeHelpTip('当前参与模式', state.participationMode === 'always' ? '领奖已满仍可参加，其他限制照常生效；不会增加游戏奖励次数。' : '领奖已满后不再派遣或维修。')); root.append(mode);
      if (state.checkWindow?.enabled) {
        const { open, nextAt } = state.checkWindow;
        const time = nextAt == null ? '' : new Date(nextAt * 1000).toLocaleTimeString('zh-CN', { timeZone:'Asia/Shanghai', hour:'2-digit', minute:'2-digit', hour12:false });
        root.append(el('p','config-help',open ? '当前在巨轮参与时段' : '等待巨轮参与时段' + (time ? ' · 下次 ' + time + '（北京时间）' : '')));
      }
      if (state.opponentPreview) {
        const preview = state.opponentPreview;
        root.append(el('h4', '', '对手预览'), el('p', 'config-help', '北京时间 ' + (preview.windows.join('、') || '全天') + (preview.reason ? ' · ' + preview.reason : '')));
        if (preview.matches.length) root.append(table(['对手 / 货轮', '状态', '单队汽油', '条件'], preview.matches.map(row => [
          row.name + (row.label ? ' · #' + row.uid + ' ' + row.label : ''), row.phase ?? '—', row.fuel == null ? '—' : fmt(row.fuel), row.reason,
        ])));
      }
      if (state.marchSpeed) {
        const speed = state.marchSpeed;
        const limits = [speed.targetSeconds == null ? null : '去程保留 ' + speed.targetSeconds + ' 秒',
          speed.returnTargetSeconds == null ? null : '回程保留 ' + speed.returnTargetSeconds + ' 秒',
          '今日巨轮钻石 ' + fmt(speed.used) + '/' + fmt(speed.limit),
          '全局 ' + fmt(speed.globalUsed) + '/' + fmt(speed.globalLimit), speed.allowed ? null : '全局权限关闭'];
        root.append(el('p', 'config-help', limits.filter(Boolean).join(' · ')));
      }
      if (state.targets?.length) root.append(table(['货轮', '本人实际进度 / 上限', '参与条件'], state.targets.map(target => [target.label,
        (target.personalProgress == null ? '未确认' : target.personalProgress + '%') + ' / ' + (target.personalProgressLimit ?? '?') + '%', target.reason || '满足目标条件'])));
      if (state.fleets?.length) root.append(table(['舰队', '实际状态 / 耐久', '游戏自动作战', '舰队条件'], state.fleets.map(fleet => [
        fleet.name, fleet.state + (fleet.durability != null ? ' · ' + fleet.durability + '/' + (fleet.maxDura ?? '?') : ''),
        fleet.autoFight == null ? '未取得' : fleet.autoFight ? '开启' : '关闭', fleet.reason || '满足',
      ])));
    }
    if (data.cityWar) {
      const state = data.cityWar;
      if (state.speedBlockers?.length) {
        const notices = el('div', 'config-message');
        notices.append(...state.speedBlockers.map(({ reason, setting }) => cityWarSpeedNotice(reason, setting)));
        root.append(notices);
      }
      const nativeCount = configGet('cityWar.nativeCount') ?? 0;
      const waitPolicy = nativeCount === -1 ? '每队用满 VIP 委任额度后接续（' + (state.nativeLimit == null ? '额度未同步' : state.nativeLimit + ' 次/队') + '）'
        : nativeCount > 0 ? '每队今日原生委任达到 ' + nativeCount + ' 次后接续' : '满足城战条件即接续（等待 0 次原生委任）';
      root.append(el('p', 'config-help', waitPolicy + ' · 汽油 ' + (state.fuel ?? '未确认') + '。' +
        (state.startTime && state.endTime ? '服务器城战时段：' + new Date(state.startTime * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) + ' 至 ' + new Date(state.endTime * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '尚未取得有效城战时段。')));
      if (state.fleets?.length) root.append(table(['舰队 / 执行方式', '实际状态', '游戏内原生委任', '出战条件'], state.fleets.map(f => {
        const nativeState = f.nativeOn === true ? '已开启' : f.nativeOn === false ? '已关闭' : '开关未同步';
        const count = f.used == null ? '今日次数未同步' : '今日 ' + f.used + (f.limit == null ? '' : '/' + f.limit) + ' 次';
        const policy = f.followFleetId ? '跟随盟友 ' + f.followFleetId.replace(/远征船$/, '') + ' 队'
          : ({ attack: '仅进攻', defence: '仅防守' })[f.role] ?? '沿用全局';
        return [f.name + ' · ' + policy, f.state,
          nativeState + ' · ' + count, f.reason || '满足舰队条件'];
      })));
      if (state.targets?.length) root.append(table(['已宣战目标', '本盟队况', '单队汽油', '目标标记'], state.targets.map(t => [t.name,
        t.alliedCount == null ? (t.countReason || '未确认') : '排队 '+t.queued+' · 交战 '+(t.alliedCount-t.queued)+' · 路途 '+(t.inbound??'未同步'), String(t.petrol), t.assemble ? '联盟集结' : '已宣战'])));
      if (Array.isArray(state.defenceTargets)) {
        root.append(el('h4', '', '防守接续'));
        const reserved = (state.defenceReservedFleetIds ?? []).map(id => '远征舰队 ' + id.replace('远征船', '') + ' 队');
        root.append(el('p', 'config-help', (state.defenceEnabled ? '已开启' : '已关闭') + ' · 防守预留舰队 ' + (reserved.join('、') || '无')));
        if (state.defenceTargets.length) root.append(table(['防守目标', '宣战方', '本盟防守队况', '单队出征汽油'], state.defenceTargets.map(t => [
          t.name, t.attackers.map(id => '联盟 ' + id).join('、'),
          t.alliedCount == null ? (t.countReason || '未确认') : '排队 ' + t.queued + ' · 交战 ' + (t.alliedCount-t.queued) + ' · 路途 ' + (t.inbound ?? '未同步'), String(t.petrol),
        ])));
        else root.append(el('p', 'dim', state.reason ? '防守目标待同步' : '当前没有已确认的防守目标'));
      }
    }
    if (data.onlineReward) {
      const state = data.onlineReward;
      root.append(el('p', 'config-help', '城战在线奖励：已领 ' + (state.claimed ?? '未确认') + ' 档；' + (state.ready ? '第 ' + state.stage + ' 档可领取' : state.reason || '暂无可领取档位')));
    }
    if (data.military?.name) {
      const state = data.military;
      const suffix = state.endTime ? ' · 结算 ' + new Date(state.endTime * 1000).toLocaleTimeString('zh-CN', { timeZone:'Asia/Shanghai', hour12:false }) : '';
      root.append(el('p','config-help','当日主题 ' + state.name + ' · ' + fmt(state.score ?? '待同步') + ' / '
        + fmt(state.target ?? '未设目标') + ' 分' + suffix));
    }
    if (data.forge) {
      const state = data.forge;
      root.append(el('p', 'config-help', '当前赛季 ' + (state.season ?? '未确认') + ' · 锻造等级 ' + (state.forgeLevel ?? '未确认') + ' · 金币 ' + (state.gold ?? '未确认')));
      if (state.factories?.length) {
        const canRecover = state.factories.some(factory => factory.recoveryRecordId);
        const headers = ['工厂', '当前状态', '原生自动锻造', '工具检查'];
        if (canRecover) headers.push('操作');
        root.append(table(headers, state.factories.map(factory => {
          const row = [factory.buildingId, factory.state, factory.nativeAuto ? '开启' : '关闭', factory.reason || '满足'];
          if (!canRecover) return row;
          if (!factory.recoveryRecordId) return [...row, '—'];
          const button = smallButton('确认已处理并解除');
          button.title = '适用于已在游戏内处理上一件装备的情况。';
          button.onclick = () => {
            if (account !== current || contextChanged() || !button.isConnected || configEditor.busy) return;
            openConfirm(factory.buildingId + ' · 解除旧锻造记录', [
              el('p', '', '请确认上一件装备已在游戏内处理。已消耗的材料、金币和次数仍计入用量。若已启用自动锻造，下一轮可能安排新订单。'),
            ], async () => {
              if (account !== current || contextChanged() || !button.isConnected || configEditor.busy) return;
              button.disabled = true;
              try {
                const result = await call('/api/equipment/forge/recover', { method: 'POST', body: JSON.stringify({
                  buildingId: factory.buildingId, recordId: factory.recoveryRecordId, confirm: true,
                }) });
                if (account === current && button.isConnected && !contextChanged()) {
                  await configPreview();
                  if (account === current && !contextChanged()) {
                    configMessage(result.status === 'released' ? '旧锻造记录已解除，已确认用量仍保留。' : '旧记录已处理，已刷新预览。', 'success');
                  }
                }
              } catch (error) {
                button.disabled = false;
                if (account === current && button.isConnected && !contextChanged()) configMessage(error.message, 'error');
              }
            });
          };
          return [...row, button];
        })));
      }
    }
    if (data.antique) {
      const state = data.antique;
      root.append(el('p', 'config-help', '已激活藏品 ' + (state.count ?? '未确认') + ' 件 · 套装 ' + (state.suits ?? '未确认') + ' 套 · 大师等级 ' + (state.masterLv ?? '未确认') + ' · 金币 ' + (state.gold ?? '未确认')));
    }
    if (data.homelandSupply) root.append(renderHomelandSupplyGuidance(data.homelandSupply));
    if (data.heroGrowthLater) root.append(el('h4','',data.actions.length ? '本轮会做' : '本轮没有可执行的养成'));
    const list = el('ol', 'config-preview-list'), more = el('ol', 'config-preview-list');
    more.start = 6;
    for (const [index, action] of data.actions.entries()) {
      const row = el('li', '', action.label);
      if (action.costs.length) row.append(el('span', 'config-preview-cost', '消耗：' + action.costs.map(cost => cost.name + ' ×' + cost.num).join('、')));
      if (action.detail) row.append(el('span','dim',action.detail));
      (index < 5 ? list : more).append(row);
    }
    root.append(list);
    if (data.heroGrowthLater?.length) {
      const detail = el('details','config-preview-more');
      detail.append(el('summary','','后续候选 · ' + data.heroGrowthLater.length + ' 项'),
        table(['养成项目','按本轮计划核对'], data.heroGrowthLater.map(row=>[row.label,row.reason])));
      root.append(detail);
    }
    if (more.childElementCount) {
      const rest = el('details','config-preview-more');
      rest.append(el('summary','','查看其余 ' + more.childElementCount + ' 项'),more);
      root.append(rest);
    }
    if (data.notes.length) { const details = el('details'); details.open = !!data.viewOnly; details.append(el('summary', '', (data.viewOnly ? '状态说明（' : '查看跳过原因与条件（') + data.notes.length + '）')); const notes = el('ul'); for (const text of data.notes) notes.append(el('li', '', text)); details.append(notes); root.append(details); }
    if (Number.isSafeInteger(data.guildShipPreviewRevision)) {
      if (previewStreamEpoch !== guildShipPreviewStreamEpoch) {
        invalidateGuildShipPreview(account, '商船状态同步已中断');
        return;
      }
      if (latestGuildShipPreviewChange?.account === account && latestGuildShipPreviewChange.revision > data.guildShipPreviewRevision) {
        invalidateGuildShipPreview(account, '商船状态已变化');
        return;
      }
    }
    configMessage(data.viewOnly ? '已读取状态说明，没有执行游戏动作。' : '已读取真实状态并计算计划，没有执行游戏动作。', 'success');
  } catch (error) {
    if (account === current) {
      if (contextChanged()) { clear($('config-preview-result')); configMessage('草稿、分组或预览范围已变化，请重新预览。'); }
      else {
        clear($('config-preview-result'));
        if (error.code !== 'CONSOLE_VERSION_MISMATCH') configErrors(error);
      }
    }
  }
  finally { if (account === current) { configBusy(false); configUpdateState(); $('config-preview').textContent = '只读预览'; } }
}

$('config-form').onsubmit = configSave;
$('config-import').onclick = () => { if (!configEditor.busy) $('config-file').click(); };
$('config-file').onchange = configImportFile;
$('config-export').onclick = configExport;
$('config-history').onclick = openConfigHistory;
$('config-preview').onclick = () => configPreview(manualRefreshCall);
$('config-preview-scope').onchange = () => {const value=$('config-preview-scope').value;if(value.startsWith('module:')){const g=configEditor.groups.get(value.slice(7));if(g)configActivate(g.category,false,true,false,g.id);}configEditor.previewSummary=null;clear($('config-preview-result'));configRenderUsage();};
$('config-reload').onclick = () => {
  if (configIsDirty() && !window.confirm('重新载入会丢弃当前未保存的配置草稿，是否继续？')) return;
  parkedConfigDrafts.delete(current);
  void configLoad(true,manualRefreshCall);
};
for (const tab of document.querySelectorAll('[data-config-tab]')) {
  tab.onclick = () => configActivate(tab.dataset.configTab, false, true, true);
  tab.onkeydown = event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const keys = Object.keys(configCategories), at = keys.indexOf(configEditor.category);
    const next = event.key === 'ArrowRight' ? (at + 1) % keys.length : event.key === 'ArrowLeft' ? (at + keys.length - 1) % keys.length : event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 : null;
    if (next != null) { event.preventDefault(); configActivate(keys[next], true, true, true); }
  };
}
$('config-menu-search').oninput = configSearchMenu;
$('activity-hub-refresh').onclick = async () => {
  if (!await syncMenuActivities(true,manualRefreshCall)) return;
  void configLoad();
  refreshSelectedActivity(manualRefreshCall);
};
$('activity-hub-save').onclick = event => {
  const scope = activitySettingsScope();
  if (scope) void configSave(event, scope);
};
window.addEventListener('beforeunload', event => { if (configIsDirty() || parkedConfigDrafts.size) { event.preventDefault(); event.returnValue = ''; } });
