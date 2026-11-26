let inventoryData = [], inventoryOwner = null, inventoryQuery = null, inventoryCategory = '', inventoryPage = 0;
const inventoryPageSize = 36;
function resetInventory() {
  if (inventoryOwner && inventoryOwner !== current) $('world-stock-panel').open = false;
  inventoryQuery = null; inventoryData = []; inventoryOwner = current; inventoryCategory = ''; inventoryPage = 0;
  $('inventory-query').value = '';
  clear($('world-stock')); clear($('inventory-categories')); clear($('inventory-match-count'));
}
function renderInventory(stock){
 if(inventoryOwner!==current)resetInventory();
 if(JSON.stringify(inventoryData)!==JSON.stringify(stock)||inventoryQuery===null){inventoryData=stock;paintInventory();}
 $('inventory-status').textContent='共 '+stock.length+' 种 · 更新于 '+new Date().toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai'});
}
function paintInventory() {
  const panel = $('world-stock-panel'), root = clear($('world-stock')), tabs = $('inventory-categories');
  const query = $('inventory-query').value.trim().toLocaleLowerCase(), changed = query !== inventoryQuery;
  if (changed) { inventoryCategory = ''; inventoryPage = 0; }
  inventoryQuery = query;
  const found = inventoryData.filter(row => !query || row.name.toLocaleLowerCase().includes(query));
  const groups = new Map();
  for (const row of found) {
    const category = row.category || '其他';
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(row);
  }
  const categories = [...groups.keys()].sort((a,b) => a.localeCompare(b,'zh-CN'));
  if (inventoryCategory && !groups.has(inventoryCategory)) { inventoryCategory = ''; inventoryPage = 0; }
  const scroll = tabs.scrollLeft, focused = document.activeElement?.parentElement === tabs;
  clear(tabs);
  tabs.hidden = !categories.length;
  for (const [index,key] of ['', ...categories].entries()) {
    if (tabs.hidden) break;
    const tab = el('button','',key || '全部');
    tab.type = 'button'; tab.id = 'inventory-tab-'+index; tab.setAttribute('role','tab');
    tab.setAttribute('aria-selected',String(inventoryCategory === key));
    tab.setAttribute('aria-controls','world-stock');
    tab.tabIndex = inventoryCategory === key ? 0 : -1;
    if (inventoryCategory === key) root.setAttribute('aria-labelledby',tab.id);
    tab.onclick = () => { inventoryCategory = key; inventoryPage = 0; paintInventory(); };
    tab.onkeydown = event => {
      const last = tabs.children.length-1;
      const next = event.key === 'ArrowLeft' ? Math.max(0,index-1) : event.key === 'ArrowRight' ? Math.min(last,index+1)
        : event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
      if (next !== null) {
        event.preventDefault();
        const nextTab = tabs.children[next];
        nextTab.focus({ preventScroll:true });
        configRevealTab(nextTab);
        nextTab.click();
      }
    };
    tabs.append(tab);
  }
  tabs.scrollLeft = scroll;
  if (focused) tabs.querySelector('[aria-selected=true]')?.focus({preventScroll:true});
  $('inventory-match-count').textContent = query ? '匹配 '+found.length+' / '+inventoryData.length+' 种' : categories.length+' 类';
  panel.querySelector('summary').textContent = '分类库存 · '+found.length+' 种';
  if (query && changed) panel.open = true;
  if (!panel.open) return;

  const selected = inventoryCategory ? groups.get(inventoryCategory) : categories.flatMap(category => groups.get(category));
  const pageCount = Math.max(1, Math.ceil(selected.length / inventoryPageSize));
  inventoryPage = Math.min(inventoryPage, pageCount - 1);
  const inPage = selected.slice(inventoryPage * inventoryPageSize, (inventoryPage + 1) * inventoryPageSize);
  for (const category of new Set(inPage.map(row => row.category || '其他'))) {
    const entries = inPage.filter(row => (row.category || '其他') === category);
    const group = el('section','inventory-category'), grid = el('div','icons');
    if (!inventoryCategory) group.append(el('strong','',category+' · '+groups.get(category).length+' 种'));
    for (const row of entries) {
      const value = fmt(row.num) + (row.cap ? ' / '+fmt(row.cap) : '');
      const item = cell(row.icon,30,row.name,value);
      if (row.capKind === 'recovery') item.lastChild.append(el('small','dim','自然恢复上限'));
      grid.append(item);
    }
    group.append(grid); root.append(group);
  }
  if (!found.length) {
    root.removeAttribute('aria-labelledby');
    root.append(el('p','dim',query ? '没有匹配的资源名称' : '仓库空'));
  }
  if (pageCount > 1) {
    const pager = el('div','bar');
    const prev = smallButton('上一页'), next = smallButton('下一页');
    prev.disabled = inventoryPage === 0;
    next.disabled = inventoryPage === pageCount - 1;
    prev.onclick = () => { inventoryPage--; paintInventory(); };
    next.onclick = () => { inventoryPage++; paintInventory(); };
    pager.append(prev,el('span','dim',(inventoryPage + 1)+' / '+pageCount+' 页 · '+selected.length+' 种'),next);
    root.append(pager);
  }
}
$('inventory-query').oninput=paintInventory;
$('world-stock-panel').addEventListener('toggle', paintInventory);
