let pendingConsoleSearchSetting = null;

function scrollConsoleSearchTarget(node) {
  if (!node?.getClientRects().length) return;
  const header = document.querySelector('body > header')?.getBoundingClientRect().height ?? 0;
  window.scrollTo({ top: node.getBoundingClientRect().top + window.scrollY - header - 8 });
}

function scrollConsoleSearchSetting(groupId) {
  const hit = pendingConsoleSearchSetting;
  if (!hit || hit.groupId !== groupId) return;
  pendingConsoleSearchSetting = null;
  requestAnimationFrame(() => {
    if (hit.account !== current || configEditor.selectedGroups[hit.category] !== groupId || !configVisible()) return;
    const group = $('config-group-'+groupId);
    const field = hit.field && $('config-field-'+hit.field.replaceAll('.','-'));
    const fold = field?.closest('.config-chip-mine-fold');
    if (fold) configSetChipMineFold(fold,true);
    const widget = hit.field && configEditor.widgets?.get(hit.field);
    if (widget?.spec?.foldControl && !widget.row.hidden) {
      configFoldedFields.delete(hit.field);
      configPaintFolds();
    }
    scrollConsoleSearchTarget(field?.getClientRects().length ? field : group);
  });
}

function consoleSearchEntries() {
  const entries = [];
  const aliases = { overview:'地图 世界概览', idle:'自动化 托管', settings:'参数 游戏配置',
    resources:'手动操作', account:'登录 添加账号', general:'系统 设置', giftcodes:'兑换 兑换码', inventory:'库存 物资',
    chat:'世界消息 系统公告 联盟聊天 玩家资料' };
  for (const button of document.querySelectorAll('#tabs [data-tab]')) {
    const id = button.dataset.tab;
    entries.push({ title:button.textContent.trim(), path:'页面', keywords:aliases[id], destination:[id, '', null] });
  }
  for (const button of document.querySelectorAll('#resource-tabs [data-resource-tab]:not([hidden])')) {
    const id = button.dataset.resourceTab;
    entries.push({ title:button.textContent.trim(), path:'手动', keywords:aliases[id], destination:['resources', id, null] });
  }
  for (const [key, destination] of Object.entries(consoleMenu.manual)) {
    entries.push({ title:destination[3], path:'手动', keywords:consoleMenu.aliases[key], destination });
  }
  for (const group of configGroups) {
    const panel = configNavigationCategory(group.category, group.id);
    const category = configCategories[panel];
    if (!category) continue;
    const family = configFamilies(panel, [group])[0];
    const path = ['配置',category,family?.title].filter(Boolean).join(' › ');
    const keywords = [consoleMenu.aliases[group.id], family?.title].filter(Boolean).join(' ');
    entries.push({ title:group.title, path, keywords, group });
    for (const field of group.fields) if (typeof field.label === 'string') {
      entries.push({ title:field.label, path:path+' › '+group.title, keywords, group, field:field.key });
    }
  }
  return entries;
}

function jumpFromConsoleSearch(entry) {
  $('console-search').close();
  if (entry.group) {
    const category = configNavigationCategory(entry.group.category, entry.group.id);
    pendingConsoleSearchSetting = { account:current, groupId:entry.group.id, category, field:entry.field };
    openMenuConfig('#config-group-'+entry.group.id);
    return;
  }
  pendingConsoleSearchSetting = null;
  const [tab, resource, target] = entry.destination;
  openMenuDestination([tab, resource, null]);
  if (target) requestAnimationFrame(() => scrollConsoleSearchTarget($(target)));
}

function paintConsoleSearch() {
  const root = clear($('console-search-results')), query = $('console-search-query').value.trim().toLocaleLowerCase();
  if (!query) return;
  const tokens = query.split(/\s+/u);
  const matches = consoleSearchEntries().filter(entry => {
    const text = [entry.title,entry.path,entry.keywords].join(' ').toLocaleLowerCase();
    return tokens.every(token=>text.includes(token));
  });
  matches.sort((a,b)=>Number(b.title.toLocaleLowerCase().startsWith(query))-Number(a.title.toLocaleLowerCase().startsWith(query)));
  const seen = new Set();
  for (const entry of matches) {
    const key = JSON.stringify([entry.path,entry.title,entry.group?.id,entry.field]);
    if (seen.has(key)) continue;
    seen.add(key);
    const button = smallButton('');
    button.type = 'button'; button.classList.add('console-search-result');
    button.append(el('strong','',entry.title),el('span','dim',entry.path));
    button.onclick = () => jumpFromConsoleSearch(entry);
    root.append(button);
    if (root.childElementCount >= 25) break;
  }
  if (!root.childElementCount) root.append(el('p','dim','没有找到功能或配置项'));
}

function openConsoleSearch() {
  if (document.querySelector('dialog[open]')) return;
  const query = $('console-search-query');
  query.value = '';
  paintConsoleSearch();
  $('console-search').showModal();
  query.focus();
}

$('console-search-open').onclick = openConsoleSearch;
$('console-search-close').onclick = () => $('console-search').close();
$('console-search-query').oninput = paintConsoleSearch;
$('console-search').onkeydown = event => {
  if (!['ArrowDown','ArrowUp','Enter'].includes(event.key)) return;
  const buttons = [...$('console-search-results').querySelectorAll('button')];
  if (!buttons.length || event.key === 'Enter' && event.target !== $('console-search-query')) return;
  event.preventDefault();
  if (event.key === 'Enter') return buttons[0].click();
  const at = buttons.indexOf(event.target);
  if (event.key === 'ArrowUp' && at <= 0) $('console-search-query').focus();
  else buttons[Math.min(at + (event.key === 'ArrowDown' ? 1 : -1),buttons.length-1)]?.focus();
};
document.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'k' || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  openConsoleSearch();
});
