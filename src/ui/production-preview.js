let productionPreviewRun = null;
let productionPreviewData = null;
let productionPreviewTab = 'day';
const productionPreviewPainted = new Set();
let productionDayData = null, productionDayFactory = '';
const productionBatchEnds = new Map();

function productionMaterialTree(material, recipes, path = new Set()) {
  const title = material.name + ' ×' + fmt(material.quantity);
  const recipe = recipes.get(material.itemId);
  if (!recipe || path.has(material.itemId)) return el('span', '', title);
  const detail = el('details', 'production-material-tree');
  detail.append(el('summary', '', title));
  detail.ontoggle = () => {
    if (!detail.open || detail.children.length > 1) return;
    const children = el('ul'), next = new Set([...path, material.itemId]);
    for (const input of recipe.ingredients) {
      const row = el('li');
      row.append(productionMaterialTree({ ...input, quantity:input.quantity * material.quantity }, recipes, next));
      children.append(row);
    }
    detail.append(children);
  };
  return detail;
}

function paintProductionBatch(node) {
  const planned = productionBatchEnds.get(node.dataset.factoryBatch) ?? 0;
  const queued = Number(node.dataset.currentBatch) || 0;
  const time = Math.max(planned, queued);
  node.textContent = '整批预计完成 ' + (time > 0 ? productionSnapshotClock.format(time * 1000) +
    (planned >= queued ? ' · 本次排产' : ' · 当前队列') : '待核对');
}

function resetProductionPreview() {
  productionPreviewRun = null;
  productionPreviewData = null;
  productionPreviewPainted.clear();
  productionBatchEnds.clear();
  $('production-preview').open = false;
  $('production-preview-run').disabled = !current;
  $('production-preview-state').textContent = '';
  clear($('production-preview-result'));
  productionDayData = null;
  productionDayFactory = '';
  $('production-day-picker').disabled = true;
  $('production-day-summary').textContent = '';
  clear($('production-day-picker'));
  clear($('production-day-result'));
  selectProductionPreviewTab('day');
}

const productionSnapshotClock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function paintProductionDayFactory() {
  const root = clear($('production-day-result')), picker = $('production-day-picker');
  const factory = productionDayData?.factories.find(row => row.id === picker.value);
  if (!factory) { $('production-day-summary').textContent = ''; return; }
  productionDayFactory = factory.id;
  const time = value => value == null ? '待核对' : productionSnapshotClock.format(value * 1000);
  const labels = { running:'在产',queued:'已排',planned:'预计',restock:'补库存',idle:'预计空闲',pending:'待入队' };
  const batches = factory.rows.filter(row => row.id).slice(0,3);
  $('production-day-summary').textContent = [factory.name,...batches.map(row => row.name + ' ×' + fmt(row.count))].join(' · ');
  const target = { buildingId:factory.id,manualBatch:factory.hasBatch };
  if (factory.queueKnown) {
    const actions = el('div','bar');
    actions.append(manualFactoryButton(target,factory.name + ' · 队尾排产',null,'队尾排产'));
    root.append(actions);
  }
  if (factory.note) root.append(el('p','dim production-preview-note',factory.note));
  if (!factory.rows.length) return;
  root.append(table(['状态','产物','时段'],factory.rows.map(row => {
    const product = el('div','bar');
    if (row.icon) product.append(iconEl(row.icon,14,row.name,true));
    product.append(el('span','',row.name ? row.name + ' ×' + fmt(row.count) : '—'));
    if (row.canInsert && Number.isSafeInteger(row.gameIndex))
      product.append(manualFactoryButton(target,'在' + row.name + '之前插单',row.gameIndex));
    const duration = el('div','production-day-time',row.status === 'running' ? '至 ' + time(row.to) :
      row.from == null || row.to == null ? '待核对' : time(row.from) + ' 至 ' + time(row.to));
    return [labels[row.status] + (row.lane > 0 ? ' · ' + (row.lane + 1) + '号位' : ''),product,duration];
  })));
}

function renderProductionDay(data) {
  productionDayData = data ?? null;
  const picker = clear($('production-day-picker'));
  const factories = data?.factories ?? [];
  for (const factory of factories) picker.add(new Option(factory.name,factory.id));
  picker.value = factories.some(row => row.id === productionDayFactory) ? productionDayFactory : factories[0]?.id ?? '';
  picker.disabled = !factories.length;
  paintProductionDayFactory();
  if (!factories.length) $('production-day-result').append(el('p','dim','暂无可查看的工厂'));
}

function renderProductionBonusAudit(audit) {
  const percent = value => value == null ? '—' : Number((100 * value).toFixed(3)) + '%';
  const seconds = value => value == null ? '—' : fmt(value) + ' 秒';
  const detail = el('details');
  detail.append(el('summary','','生产加成核对'));
  detail.append(el('p','dim','服务器汇总提速 ' + percent(audit.speed) + ' · 固定减时 ' + seconds(audit.reduction)));
  detail.append(table(['全局来源','提速','减时'], [...audit.sources.map(row => [row.name, percent(row.speed), seconds(row.reduction)]),
    ['待核对差值', percent(audit.residualSpeed), seconds(audit.residualReduction)]]));
  if (audit.suits.length) detail.append(table(['藏品套装','等级','提速','减时'],
    audit.suits.map(row=>[row.name,String(row.level),percent(row.speed),seconds(row.reduction)])));
  if (audit.factories.length) detail.append(table(['工厂','英雄技能','专属皮肤'], audit.factories.map(row=>[
    row.buildingId, row.skill ? row.skill.level == null ? '技能待读回'
      : row.skill.heroId + ' · 技能 ' + row.skill.slot + ' · ' + row.skill.level + '级 · ' + percent(row.skill.rate) : '—',
    row.skins.map(skin=>skin.name+' '+percent(skin.rate)).join('、') || '—',
  ])));
  if (audit.missing.length) detail.append(el('p','dim','待读回 ' + audit.missing.join('、')));
  return detail;
}

function renderProductionBatchEnds(data) {
  productionBatchEnds.clear();
  if (data.canShowTiming) for (const job of data.timeline ?? []) {
    const buildingId = job.machineId.replace(/:\d+$/, '');
    const end = data.snapshotTime + job.end;
    if (Number.isFinite(end) && end > (productionBatchEnds.get(buildingId) ?? 0)) productionBatchEnds.set(buildingId, end);
  }
  for (const node of $('world-factories').querySelectorAll('[data-factory-batch]')) paintProductionBatch(node);
}

function renderProductionPreview(data) {
  const result = clear($('production-preview-result'));
  const clock = offset => productionSnapshotClock.format((data.snapshotTime + offset) * 1000);
  const items = rows => rows.map(row => row.name + ' ×' + fmt(row.quantity)).join('、');
  const blockText = row => row.kind === 'gathering' ? row.name + '待采集 ' + fmt(row.missingQuantity) + ' 件'
    : [row.name, row.reason, row.missingQuantity ? '缺 ' + fmt(row.missingQuantity) : ''].filter(Boolean).join(' · ');
  const planBlocks = (data.blockedOrders ?? []).filter(row => !row.orderId);
  const recipes = new Map((data.materialRecipes ?? []).map(row => [row.itemId,row]));
  if (data.factoryPlan) renderFactoryProduction(result,data.factoryPlan);
  if (data.queueDeferrals?.length) {
    result.append(table(['工厂', '产物', '队列调整'], data.queueDeferrals.map(row => [row.buildingId, row.name, row.reason])));
  }
  if (data.bonusAudit) result.append(renderProductionBonusAudit(data.bonusAudit));
  if (data.unavailable) result.append(el('p', 'dim', data.unavailable));
  if (['optimal', 'best-known'].includes(data.status)) {
    result.append(el('p', 'dim', data.status === 'optimal' && data.canShowTiming ? '按当前时长和库存约束，方案已证明最优' :
      data.status === 'best-known' ? '搜索预算已用完，展示已找到的可行方案' : '已找到排程，时长待核对'));
  }
  if (data.priorityBounds?.length && data.orders.length) {
    const bound = time => time == null || !data.canShowTiming ? '—' : clock(time);
    const detail = el('details');
    detail.append(el('summary', '', '需求优先级与工期'));
    detail.append(el('p', 'dim production-preview-note', '后续优先级的工期以更高优先级先齐套为前提。'));
    detail.append(table(['优先级', '瓶颈需求', '最早理论时间', '方案齐套'], data.priorityBounds.map(tier => {
      const orders = data.orders.filter(order => order.priority === tier.priority);
      const delayed = orders.filter(order => tier.upperBound == null
        ? order.completedAt == null && order.shortage.length > 0
        : order.completedAt > 0 && order.completedAt === tier.upperBound);
      const names = [...new Set(delayed.map(order => order.label || order.source))];
      const earliest = data.canShowTiming && tier.lowerBound === 0 ? '快照时刻' : bound(tier.lowerBound);
      const completion = tier.upperBound === 0 && orders.length
        ? (orders.some(order => order.shortage.length) ? '待领取' : '库存齐套')
        : bound(tier.upperBound);
      return [String(tier.priority + 1), names.join('、') || '—', earliest, completion];
    })));
    result.append(detail);
  }
  if (planBlocks.length) result.append(el('p','dim production-preview-note','整份计划 · ' + [...new Set(planBlocks.map(blockText))].join('；')));
  const demandRows = data.orders.map(order => {
    const blocks = order.blocks ?? [];
    const shortage = order.shortage.filter(row => !blocks.some(block => block.itemId === row.itemId && block.missingQuantity === row.quantity));
    const notes = [items(shortage), ...new Set(blocks.map(blockText)),
      order.opens === false ? '齐料后仍需等待人口或开工额度' : order.opens ? '预计齐料可开工' : ''];
    const waiting = blocks.length && blocks.every(block => block.kind === 'gathering');
    const completion = order.completedAt === 0 ? (order.shortage.length ? '待领取' : '库存齐套')
      : order.completedAt == null ? waiting ? '待采集' : blocks.some(block => !block.incomplete) ? '当前无法齐套' : '暂无排程'
        : !data.canShowTiming ? '加成待核对' : clock(order.completedAt);
    return { priority:order.priority, cells:[order.label || order.source, notes.filter(Boolean).join(' · ') || '—', completion] };
  });
  for (const item of data.skipped ?? []) {
    demandRows.push({ priority: item.priority ?? Infinity, cells: [item.label || '需求', item.reason, '—'] });
  }
  if (data.stockRefill) {
    demandRows.push({ priority: data.stockRefill.priority,
      cells: ['工厂补料', '每种目标 ' + fmt(data.stockRefill.target) + ' 件', data.stockRefill.count ? '预计 ' + fmt(data.stockRefill.count) + ' 批' : '暂无可排批次'] });
  }
  if (demandRows.length) {
    demandRows.sort((a, b) => a.priority - b.priority);
    result.append(table(['需求', '缺口与限制', '预计齐套'], demandRows.map(row => row.cells)));
  }
  const reasons = new Set((data.reasons ?? []).filter(reason => !(data.blockedOrders ?? []).some(block => block.reason === reason)));
  if (data.orders.some(row => row.completedAt > 0) && !data.canShowTiming) reasons.add('当前加成或队列计时未读齐，已隐藏受影响的时间。');
  for (const reason of reasons) result.append(el('p', 'dim production-preview-note', reason));
  if (!data.timeline.length) return;
  const detail = el('details');
  detail.append(el('summary', '', '生产批次 · ' + data.timeline.length + ' 批'));
  const timingLabels = { observed: '同厂实测', 'effects-estimate': '按加成估算', 'config-estimate': '加成待核对' };
  detail.append(table(['生产位', '产物 / 材料', '预计时段'], data.timeline.map(job => {
    const content = el('div');
    if (recipes.has(job.itemId)) content.append(productionMaterialTree(job, recipes));
    else {
      content.append(el('strong', '', job.name + ' ×' + job.quantity));
      if (job.inputs.length) content.append(el('div', 'dim', items(job.inputs)));
    }
    const time = el('div', 'dim', timingLabels[job.timingSource] || '时间待核对');
    if (data.canShowTiming) time.prepend(el('div', '', clock(job.start) + ' → ' + clock(job.end)));
    return [job.machineId.replace(/:0$/, '').replace(/:(\d+)$/, (_, lane) => ' · ' + (Number(lane) + 1) + '号位'), content, time];
  })));
  if (data.canShowTiming && data.timeline.some(job => job.timingSource === 'effects-estimate')) {
    detail.append(el('p', 'dim production-preview-note', '按全局、工厂技能和皮肤提速折算后扣固定减时，估算向上取整秒。'));
  }
  result.append(detail);
}

function paintProductionPreviewTab() {
  if (!productionPreviewData || productionPreviewPainted.has(productionPreviewTab)) return;
  if (productionPreviewTab === 'day') renderProductionDay(productionPreviewData.factoryDay);
  else renderProductionPreview(productionPreviewData);
  productionPreviewPainted.add(productionPreviewTab);
}

function selectProductionPreviewTab(view) {
  productionPreviewTab = view;
  for (const id of ['day','joint']) {
    const active = id === view, tab = $('production-tab-' + id);
    tab.setAttribute('aria-selected',String(active));
    tab.tabIndex = active ? 0 : -1;
    $('production-panel-' + id).hidden = !active;
  }
  $('production-day-summary').hidden = !productionPreviewData || view !== 'day';
  if (!productionPreviewRun) paintProductionPreviewTab();
}

async function refreshProductionPreview(reuse = false, queryApi = call) {
  if (!current || snapshot.paused || disconnected.has(current) || $('tab-manual').classList.contains('hidden') || productionPreviewRun) return;
  const account = current, ticket = {}, cached = productionPreviewData;
  productionPreviewRun = ticket;
  $('production-preview-run').disabled = true;
  $('production-preview-state').textContent = '正在读取库存与队列…';
  showFeedback('production-preview', '正在同步库存和队列…');
  try {
    const since = reuse ? cached?.snapshotRevision : null;
    const reply = await queryApi('/api/world/production-plan'+(since?'?since='+encodeURIComponent(since):''));
    if (current === account && productionPreviewRun === ticket) {
      const data = reply.unchanged && reply.snapshotRevision === since ? cached : reply;
      productionPreviewData = data;
      if (data !== cached) productionPreviewPainted.clear();
      renderProductionBatchEnds(data);
      const time = data.snapshotTime ?? data.factoryDay?.start;
      $('production-preview-state').textContent = time ? '快照 ' + productionSnapshotClock.format(time * 1000) : '';
      $('production-day-summary').hidden = productionPreviewTab !== 'day';
      paintProductionPreviewTab();
      showFeedback('production-preview', '排产预览已更新', 'success');
    }
  } catch (error) {
    if (current === account && productionPreviewRun === ticket) {
      productionPreviewData = null;
      productionDayData = null;
      productionPreviewPainted.clear();
      showFeedback('production-preview', error.message, 'error');
      clear($('production-preview-result'));
      clear($('production-day-picker')).disabled = true;
      clear($('production-day-result'));
      $('production-day-summary').hidden = true;
      $('production-preview-state').textContent = error.message;
      productionBatchEnds.clear();
      for (const node of $('world-factories').querySelectorAll('[data-factory-batch]')) paintProductionBatch(node);
    }
  } finally {
    if (productionPreviewRun === ticket) {
      productionPreviewRun = null;
      $('production-preview-run').disabled = false;
    }
  }
}
$('production-preview-run').onclick = () => refreshProductionPreview(false, manualRefreshCall);
$('production-day-picker').onchange = paintProductionDayFactory;
const productionPreviewDetails = $('production-preview');
productionPreviewDetails.ontoggle = () => { if (productionPreviewDetails.open) void refreshProductionPreview(true); };
for (const view of ['day','joint']) {
  const tab = $('production-tab-' + view);
  tab.onclick = () => selectProductionPreviewTab(view);
  tab.onkeydown = event => {
    const next = { ArrowLeft:view === 'day' ? 'joint' : 'day', ArrowRight:view === 'day' ? 'joint' : 'day', Home:'day', End:'joint' }[event.key];
    if (!next) return;
    event.preventDefault();
    selectProductionPreviewTab(next);
    $('production-tab-' + next).focus({preventScroll:true});
  };
}
