function renderHomelandSupplyGuidance(guidance) {
  const node = el('div');
  node.append(el('p','config-help','下一步 · ' + guidance.summary));
  if (guidance.steps?.length) {
    const steps = el('ol','config-preview-list');
    for (const step of guidance.steps) steps.append(el('li','',step.label + ' · 预计剩余 ' + step.freeAfter + ' 格'));
    node.append(steps);
  }
  if (guidance.note) node.append(el('p','config-help',guidance.note));
  return node;
}

const homelandPanel = (() => {
  const status = $('homeland-status'), content = $('homeland-content'), refreshButton = $('homeland-refresh');
  const buyButton = $('homeland-buy-stamina');
  const visible = () => !$('tab-homeland').classList.contains('hidden');
  const quantity = value => Number(value).toLocaleString('zh-CN');
  let scope = null, revision = 0, busy = false, purchase = null;

  function accountChanged() {
    const key = JSON.stringify([current, !!snapshot.connected, !!snapshot.paused]);
    if (scope === key) return;
    scope = key;
    revision++;
    busy = false;
    refreshButton.disabled = false;
    purchase = null;
    buyButton.disabled = true;
    clear(content);
    status.classList.remove('homeland-status-pending');
    status.textContent = !current ? '请先选择账号' : snapshot.paused ? '账号已暂停' : '尚未读取家园';
    if (visible() && current && snapshot.connected && !snapshot.paused) void refresh();
  }

  async function runAction(token) {
    if (busy || !visible()) return;
    const version = ++revision;
    busy = true;
    refreshButton.disabled = buyButton.disabled = true;
    for (const item of content.querySelectorAll('button')) item.disabled = true;
    let feedback;
    try {
      const outcome = await call('/api/homeland/action', { method:'POST', body:JSON.stringify({ confirm:true, token }) });
      feedback = outcome.reason;
    } catch (error) {
      feedback = error.message;
    }
    if (version !== revision) return;
    busy = false;
    refreshButton.disabled = false;
    await refresh(feedback);
  }

  buyButton.onclick = () => {
    if (busy || !visible() || !purchase || $('modal').open) return;
    const quote = purchase, version = revision;
    const body = [];
    if (quote.token) body.push(el('p', '', '消耗 ' + quantity(quote.diamondCost) + ' 钻石，获得 ' + quantity(quote.staminaGain) + ' 工坊体力'));
    if (quote.bought != null && quote.limit != null)
      body.push(el('p', 'dim', '今日已购买 ' + quantity(quote.bought) + ' / ' + quantity(quote.limit) + ' 次'));
    if (quote.balance != null) body.push(el('p', 'dim', '当前钻石余额 ' + quantity(quote.balance)));
    if (quote.reason) body.push(el('p', 'warn', quote.reason));
    openConfirm('购买工坊体力', body, quote.token && !quote.reason ? () => {
      if (version === revision && quote === purchase) return runAction(quote.token);
      showFeedback('homeland-buy-stamina', '家园状态已刷新，请重新查看购买报价。', 'warning');
    } : null, '确认购买');
  };

  function actionNode(action) {
    if (!action) return null;
    if (action.reason) return el('span', 'dim', action.reason);
    const button = $('homeland-action-template').content.firstElementChild.cloneNode(true);
    button.textContent = action.title + (action.cost ? ' · ' + quantity(action.cost) + ' 家园币'
      : action.staminaCost ? ' · ' + quantity(action.staminaCost) + ' 体力' : '');
    button.onclick = () => {
      if (!busy && visible() && window.confirm('确认' + button.textContent + '？')) void runAction(action.token);
    };
    return button;
  }

  function metrics(rows) {
    const list = el('dl', 'homeland-summary');
    for (const [label, value, detail] of rows) {
      const item = el('div');
      const readout = el('dd', '', value);
      if (detail) readout.append(el('small', 'dim', detail));
      item.append(el('dt', '', label), readout);
      list.append(item);
    }
    return list;
  }

  function render(data) {
    clear(content);
    purchase = data.available ? data.staminaPurchase ?? null : null;
    buyButton.disabled = !purchase;
    if (!data.available) {
      status.textContent = data.reason;
      return;
    }
    status.classList.toggle('homeland-status-pending', data.pending.length > 0);
    status.textContent = data.pending.length ? '前次操作待确认 · ' + data.pending.join('、') : '';
    const actions = new Map(data.actions.map(action => [action.token, action]));
    const overview = el('section', 'homeland-overview');
    overview.setAttribute('aria-labelledby', 'homeland-name');
    const identity = el('div', 'homeland-identity');
    const name = el('h3', '', data.name);
    name.id = 'homeland-name';
    identity.append(name, el('span', 'dim', '家园 ' + data.level + ' 级'));
    overview.append(identity, metrics([
      ['家园币余额', quantity(data.coins), '保留家园币 ' + quantity(data.budget.keep)],
      ['累计消费', quantity(data.spent)],
      ['今日家园币预算', quantity(data.budget.used) + ' / ' + quantity(data.budget.limit)],
    ]));
    content.append(overview);

    const workshop = el('section', 'homeland-section homeland-workshop');
    const workshopHeading = el('div', 'homeland-section-heading');
    workshopHeading.append(el('h3', '', '工坊'));
    if (data.orders.length) {
      const ready = data.orders.filter(order => order.status === 'ready' && order.token && !actions.get(order.token)?.reason).length;
      workshopHeading.append(el('span', 'dim', quantity(ready) + ' / ' + quantity(data.orders.length) + ' 单可提交'));
    }
    const workshopLayout = el('div', 'homeland-workshop-layout');
    const workshopState = el('div', 'homeland-workshop-state');
    workshop.append(workshopHeading, workshopLayout);
    workshopLayout.append(workshopState);
    workshopState.append(metrics([
      ['工坊体力', quantity(data.stamina), '保留工坊体力 ' + quantity(data.staminaBudget.keep)],
      ['今日生产体力', quantity(data.staminaBudget.used) + ' / ' + quantity(data.staminaBudget.limit)],
      ['棋盘空位', data.boardFree == null ? '待同步' : quantity(data.boardFree) + ' 格'],
      ['仓库占用', data.warehouse.items === null ? '待同步' : quantity(data.warehouse.used) + ' / ' + (data.warehouse.capacity ?? '待同步')],
      ['工坊奖品', quantity(data.chestCount)],
    ]));
    if (data.unlock) {
      const section = el('div', 'homeland-workshop-row');
      section.append(el('h4', '', '棋盘解锁'));
      const action = actionNode(actions.get(data.unlock.token));
      if (action) section.append(action);
      else if (data.unlock.reason) section.append(el('p', 'dim', data.unlock.reason));
      workshopState.append(section);
    }
    const warehouse = el('div', 'homeland-workshop-row');
    const items = data.warehouse.items;
    warehouse.append(el('h4', '', '仓库棋子'));
    if (items?.length) {
      const pieces = el('ul', 'homeland-warehouse-pieces');
      pieces.setAttribute('role', 'list');
      for (const item of items) pieces.append(el('li', '', item.name + ' ×' + quantity(item.count)));
      warehouse.append(pieces);
    } else warehouse.append(el('span', 'dim', items ? '仓库为空' : '待同步'));
    workshopState.append(warehouse);
    if (data.space) {
      const section = el('div', 'homeland-workshop-row');
      section.append(el('h4', '', '满仓腾位'));
      const action = actionNode(actions.get(data.space.token));
      if (action) section.append(action);
      else if (data.space.reason) section.append(el('p', 'dim', data.space.reason));
      workshopState.append(section);
    }

    const supplies = el('div', 'homeland-workshop-row');
    const freeActions = el('div', 'homeland-inline-actions');
    supplies.append(el('h4', '', '每日免费补给'), freeActions);
    const stamina = data.actions.find(action => action.kind === 'freeStamina');
    const boxes = data.actions.filter(action => action.kind === 'freeBox');
    const availableBoxes = boxes.filter(action => !action.reason).length;
    if (data.freeStamina) freeActions.append(el('span', 'dim', '体力已领'));
    else if (stamina) freeActions.append(actionNode(stamina));
    if (data.freeBox) freeActions.append(el('span', 'dim', '宝箱已领'));
    else if (boxes.length) {
      const boxActions = el('div', 'homeland-inline-actions');
      boxActions.append(actionNode(boxes.find(action => !action.reason) ?? boxes[0]));
      if (availableBoxes > 1) boxActions.append(el('span', 'dim', '宝箱可领 ' + availableBoxes + ' 份'));
      freeActions.append(boxActions);
    } else freeActions.append(el('span', 'dim', '暂无可确认的免费宝箱'));
    workshopState.append(supplies);
    const supplyAction = actionNode(actions.get(data.supply?.token));
    if (supplyAction || data.supply?.reason || data.supply?.guidance) {
      const section = el('section', 'homeland-workshop-row');
      section.append(el('h4', '', '资源补给'));
      if (data.supply.guidance) {
        const next = renderHomelandSupplyGuidance(data.supply.guidance);
        next.classList.add('homeland-supply-guidance');
        section.append(next);
      } else if (!supplyAction) section.append(el('p', 'dim', data.supply.reason));
      if (supplyAction) section.append(supplyAction);
      workshopState.append(section);
    }

    const orders = el('section', 'homeland-orders');
    orders.append(el('h4', '', '工坊订单'));
    if (!data.orders.length) orders.append(el('p', 'dim', '工坊当前没有订单'));
    for (const order of data.orders) {
      const card = el('article', 'homeland-order');
      const heading = el('div', 'homeland-order-heading');
      heading.append(el('h4', '', '订单 ' + (order.slot + 1)));
      if (order.focused) heading.append(el('span', 'dim', '托管备料中'));
      if (order.limited) heading.append(el('span', 'dim', '限时'));
      if (order.expiresAt > data.now) {
        const minutes = Math.ceil((order.expiresAt - data.now) / 60);
        heading.append(el('span', 'dim', '剩余 ' + (minutes >= 60 ? Math.floor(minutes / 60) + ' 小时 ' + minutes % 60 : minutes) + ' 分钟'));
      }
      const materials = el('ul', 'homeland-order-needs');
      materials.setAttribute('role', 'list');
      materials.setAttribute('aria-label', '所需棋子');
      for (const item of order.needs) {
        const line = el('li');
        const missing = Math.max(0, item.count - item.reserved);
        line.append(el('strong', '', item.name + ' ×' + quantity(item.count)),
          el('span', 'dim homeland-need-stock', '棋盘 ' + quantity(item.board) + ' · 仓库 ' + quantity(item.warehouse)),
          el('span', missing ? 'homeland-need-missing' : 'dim', missing ? '还缺 ' + quantity(missing) : '已齐'));
        materials.append(line);
      }
      card.append(heading, materials);
      const information = el('div', 'homeland-order-info');
      const hint = order.status === 'optimal' ? '最少 ' + order.steps + ' 步'
        : order.status === 'feasible' ? '可行方案 · ' + order.steps + ' 步，尚未证明最少'
        : order.status === 'ready' ? '棋子已备齐' : order.reason;
      if (hint) information.append(el('span', 'dim', hint));
      if (order.status === 'production' && order.productionNeeds?.length) {
        const missing = order.productionNeeds.at(-1);
        information.append(el('span','dim','当前需补 ' + missing.name + ' ×' + quantity(missing.count)));
      }
      const action = actionNode(actions.get(order.token));
      if (action) information.append(action);
      if (information.childElementCount) card.append(information);
      orders.append(card);
    }
    workshopLayout.append(orders);
    content.append(workshop);

    const growth = el('section', 'homeland-section');
    const growthHeading = el('div', 'homeland-section-heading');
    growthHeading.append(el('h3', '', '家园成长'), el('span', 'dim',
      '家具摆放 ' + quantity(data.placed) + ' · 入住英雄 ' + (data.residents == null ? '待同步' : quantity(data.residents))));
    growth.append(growthHeading);
    const arrangement = el('div', 'homeland-inline-actions');
    for (const action of data.actions.filter(action => ['settleHeroes','decorate','buyDecorations'].includes(action.kind))) {
      arrangement.append(actionNode(action));
    }
    for (const note of data.arrangementNotes ?? []) arrangement.append(el('span', 'dim', note));
    if (arrangement.childElementCount) growth.append(arrangement);
    const growthSteps = el('div', 'homeland-growth-steps');
    if (data.nextLevel) {
      const upgrade = el('details', 'homeland-growth-step');
      upgrade.append(el('summary', '', '升至 ' + data.nextLevel + ' 级的条件'));
      upgrade.append(table(['条件', '当前 / 需要'], data.conditions.map(item => [
        item.label, (item.have == null ? '待同步' : quantity(item.have)) + ' / ' + quantity(item.need),
      ])));
      const action = actionNode(data.actions.find(item => item.kind === 'upgrade'));
      if (action) upgrade.append(action);
      growthSteps.append(upgrade);
    }
    const technology = el('div', 'homeland-growth-step homeland-technology');
    technology.append(el('h4', '', '家园科技 · ' + data.techLevel + ' 级'));
    if (data.tech) {
      technology.append(el('span', 'dim', '下一项 ' + data.tech.name + ' · ' + quantity(data.tech.cost) + ' 家园币'));
      const action = actionNode(actions.get(data.tech.token));
      if (action) technology.append(action);
    }
    growthSteps.append(technology);
    growth.append(growthSteps);
    content.append(growth);
    const floors = el('section', 'homeland-section');
    floors.append(el('h3', '', '楼层与打扫'));
    for (const floor of data.floors) {
      const section = el('details', 'homeland-floor');
      const toggle = el('summary'), label = el('span', 'homeland-floor-label');
      label.append(el('strong', '', '第 ' + floor.floor + ' 层'), el('span', 'dim',
        floor.unlocked ? '已打扫 ' + floor.tasks.filter(task => task.done).length + ' / ' + floor.tasks.length : '家园 ' + floor.need + ' 级开放'));
      toggle.append(label);
      const tasks = el('div', 'homeland-floor-tasks');
      section.append(toggle, tasks);
      const unlock = actionNode(actions.get(floor.token));
      if (unlock) tasks.append(unlock);
      if (floor.unlocked) for (const task of floor.tasks) {
        const row = el('div', 'homeland-floor-task');
        row.append(el('span', 'dim', '任务 ' + task.id + ' · ' + (task.done ? '已完成' : quantity(task.cost) + ' 家园币')));
        const action = actionNode(actions.get(task.token));
        if (action) row.append(action);
        tasks.append(row);
      }
      floors.append(section);
    }
    content.append(floors);
  }

  async function refresh(feedback = '', queryApi = call) {
    if (!visible() || busy) return;
    if (!current || snapshot.paused || !snapshot.connected) {
      status.textContent = snapshot.paused ? '账号已暂停' : '请连接当前账号后读取家园';
      buyButton.disabled = true;
      return;
    }
    const version = ++revision;
    busy = true;
    refreshButton.disabled = buyButton.disabled = true;
    status.classList.remove('homeland-status-pending');
    status.textContent = '正在读取家园…';
    try {
      const data = await queryApi('/api/homeland', undefined, { quiet:true });
      if (version !== revision) return;
      render(data);
      if (feedback) status.textContent = [status.textContent, feedback].filter(Boolean).join(' · ');
    } catch (error) {
      if (version === revision) {
        purchase = null;
        clear(content);
        status.textContent = error.message;
      }
    } finally {
      if (version === revision) {
        busy = false;
        refreshButton.disabled = false;
      }
    }
  }

  refreshButton.onclick = () => { void refresh('', manualRefreshCall); };
  return { refresh, accountChanged };
})();
