function fillChallengeLineups(select) {
  const selected = select.dataset.savedPreference ?? select.value;
  const hasView = typeof lineupOwner !== 'undefined' && lineupOwner === current && typeof lineupView !== 'undefined' && lineupView;
  const presets = hasView ? lineupView.presets ?? [] : [];
  select.replaceChildren(new Option('当前游戏阵容', ''), ...presets.map(preset => new Option(preset.name, preset.id)));
  select.value = presets.some(preset => preset.id === selected) ? selected : '';
  if (hasView) delete select.dataset.savedPreference;
  if (!select.lineupPreview) {
    const view = select.lineupPreview = lineupEditorButton('查看阵容');
    view.onclick = () => {
      const preset = lineupOwner === current && lineupView?.presets.find(row => row.id === select.value);
      if (preset) openSavedLineup(preset, view);
    };
    select.addEventListener('change', () => { view.disabled = !select.value; });
    queueMicrotask(() => {
      const label = select.closest('label');
      (label || select).after(view);
    });
  }
  select.lineupPreview.disabled = !select.value;
}

var lineupView = null, lineupOwner = null, lineupSelection = null, lineupLoad = null, lineupEdit = null, lineupSaving = null;
const lineupDrafts = new Map();
const lineupDraftKey = (account, id) => JSON.stringify([account, id ?? '']);

function renderStageChallengeLineups() {
  const host = $('stage-challenge-lineups');
  if (!host) return;
  const hasView = lineupOwner === current && lineupSelection === consoleAccountSelection.signal && lineupView;
  const presets = hasView ? lineupView.presets ?? [] : [];
  const validIds = new Set(presets.map(p => p.id));
  if (hasView && Array.isArray(host.savedPreferenceIds)) {
    host.selectedIds = host.savedPreferenceIds.filter(id => validIds.has(id));
    delete host.savedPreferenceIds;
  } else if (hasView && Array.isArray(host.selectedIds)) {
    host.selectedIds = host.selectedIds.filter(id => validIds.has(id));
  }
  const selectedIds = Array.isArray(host.selectedIds) ? host.selectedIds : [];
  const disabled = Boolean(host.dataset.disabled === 'true');

  if (!host.dropdown) {
    const dropdown = host.dropdown = el('details', 'config-multi');
    dropdown.style.cssText = 'width:100%;max-width:100%;box-sizing:border-box;';
    const summary = host.summary = el('summary', '', '选择阵容（下拉勾选多个阵容，默认当前游戏阵容）');
    summary.style.cssText = 'max-width:100%;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;';
    const panel = el('div', 'config-multi-panel');
    panel.style.cssText = 'width:100%;max-width:100%;min-width:0;box-sizing:border-box;';
    const list = host.list = el('div', 'config-option-list');
    const hint = el('p', 'config-help', '战败后按勾选顺序换下一套。同一关所有阵容共用连败上限，通关后清零，0 不限。未勾选时使用当前游戏阵容，临时阵容战后恢复。');
    hint.style.cssText = 'white-space:normal;word-break:break-word;';
    panel.append(list, hint);
    dropdown.append(summary, panel);
    host.replaceChildren(dropdown);
  }

  const syncSummary = () => {
    const chosen = (host.selectedIds || []).map(id => presets.find(p => p.id === id)).filter(Boolean);
    host.summary.textContent = chosen.length
      ? '已选 ' + chosen.length + ' 套阵容：' + chosen.map((p, idx) => (idx + 1) + '.' + p.name).join('  ')
      : host.savedPreferenceIds?.length ? '正在核对已保存阵容'
      : presets.length ? '选择阵容（下拉勾选多个阵容，默认当前游戏阵容）' : '当前游戏阵容';
    updateStageCommands();
  };

  host.list.replaceChildren();
  if (!presets.length) {
    host.list.append(el('p', 'dim', hasView ? '暂无已保存预设，可在「我的阵容」新建。' : '预设阵容尚未同步。'));
  } else {
    for (const preset of presets) {
      const row = el('div', 'bar');
      row.style.justifyContent = 'space-between';
      row.style.margin = '4px 0';
      const label = el('label', 'config-option');
      const check = el('input');
      check.type = 'checkbox';
      check.checked = selectedIds.includes(preset.id);
      check.disabled = disabled;
      check.onchange = () => {
        const cur = Array.isArray(host.selectedIds) ? [...host.selectedIds] : [];
        if (check.checked) {
          if (!cur.includes(preset.id)) cur.push(preset.id);
        } else {
          const idx = cur.indexOf(preset.id);
          if (idx !== -1) cur.splice(idx, 1);
        }
        host.selectedIds = cur;
        delete host.savedPreferenceIds;
        syncSummary();
      };
      label.append(check, el('span', '', preset.name));
      const preview = lineupEditorButton('查看');
      preview.onclick = e => {
        e.preventDefault();
        openSavedLineup(preset, preview);
      };
      row.append(label, preview);
      host.list.append(row);
    }
  }
  syncSummary();
}

function lineupAccountChanged() {
  lineupEdit?.remember?.();
  lineupOwner = current;
  lineupSelection = consoleAccountSelection.signal;
  lineupView = lineupLoad = lineupEdit = lineupSaving = null;
  const stageHost = $('stage-challenge-lineups');
  if (stageHost) {
    stageHost.selectedIds = [];
    delete stageHost.savedPreferenceIds;
    if (stageHost.dropdown) stageHost.dropdown.open = false;
  }
  if ($('modal').open && $('m-body').querySelector('.lineup-pet-picker')) closeModal();
  if ($('lineup-dialog').open) $('lineup-dialog').close();
  clear($('lineup-form'));
  clear($('lineup-game-view'));
  $('lineup-game-panel').removeAttribute('aria-busy');
  $('lineup-game-refresh').removeAttribute('aria-disabled');
  $('lineup-game-refresh').disabled = !current;
  $('lineup-game-status').textContent = current ? '' : '请先选择账号';
  lineupGameLoad = null;
  lineupPetCatalog = lineupPetsLoad = null;
  paintLineupPresets();
  if (current && !$('lineup-game-panel').hidden && !$('tab-heroes').classList.contains('hidden')) void refreshGameLineup();
  if (current && (!$('tab-heroes').classList.contains('hidden') || !$('tab-stages').classList.contains('hidden'))) void refreshLineupPresets();
}

let lineupGameLoad = null, lineupPetCatalog = null, lineupPetsLoad = null;

function lineupPetName(petUid, pets) {
  if (petUid === '0') return '未携带海兽';
  return pets?.find(pet => pet.uid === petUid)?.name ?? '海兽资料待同步';
}

function loadLineupPetCatalog(queryApi = call) {
  if (lineupPetCatalog) return Promise.resolve(lineupPetCatalog);
  if (lineupPetsLoad) return lineupPetsLoad;
  const account = current, selection = consoleAccountSelection.signal;
  const load = Promise.resolve().then(() => queryApi('/api/lineup-presets?view=pets', undefined, { quiet:true })).then(data => {
    if (current !== account || selection.aborted || lineupPetsLoad !== load || !Array.isArray(data.pets)) return null;
    lineupPetCatalog = data.pets;
    paintLineupPresets();
    return lineupPetCatalog;
  }).catch(() => null).finally(() => { if (lineupPetsLoad === load) lineupPetsLoad = null; });
  return lineupPetsLoad = load;
}

function preloadLineupPetNames(queryApi = call) {
  if (lineupOwner === current && lineupView?.ready && !snapshot.paused && !$('tab-heroes').classList.contains('hidden') &&
      !$('lineup-preset-panel').hidden && lineupView.presets.some(row=>row.formation.petUid !== '0'))
    void loadLineupPetCatalog(queryApi);
}

function renderGameLineupTeam(team, preview, heroes, active, suppliedActions) {
  const row = el('article', 'game-lineup-team');
  row.dataset.lineupTeam = team.id;
  const name = suppliedActions || team.id === 'shared' ? team.title : team.title.replace(/^远征舰队\s*/, '');
  const heading = el('div', 'game-lineup-summary');
  heading.append(el('h4', 'game-lineup-title', name));
  row.append(heading);
  const actions = el('div', 'game-lineup-actions');
  if (suppliedActions) actions.append(...suppliedActions);
  else if (!team.reason || team.state === 'unassigned') {
    const edit = smallButton('编辑阵容');
    edit.setAttribute('aria-label', '编辑阵容 · ' + team.title);
    edit.onclick = () => { if (active()) void openGameFormationEditor(team, edit); };
    actions.append(edit);
  }
  const { formation } = team;
  if (!formation) {
    row.append(el('p', 'dim game-lineup-empty', team.reason || '尚未编入英雄'));
    if (actions.childElementCount) row.append(actions);
    return row;
  }

  const type = preview.formations.find(item => item.presetId === formation.presetId);
  const pet = formation.petUid === '0' ? lineupPetName('0') : preview.pets?.find(item=>item.uid===formation.petUid)?.name;
  heading.append(el('p', 'dim', [type?.name || '阵型 ' + formation.presetId, pet].filter(Boolean).join(' · ')));
  const members = el('ul', 'game-lineup-members');
  members.setAttribute('role', 'list');
  for (const { heroId } of formation.heroPositions) {
    const hero = heroes.get(heroId) ?? { name:heroId };
    const member = el('li', 'game-lineup-member');
    paintLineupHero(member, hero, false,'',Boolean(suppliedActions));
    members.append(member);
  }

  if (!suppliedActions) {
    const save = smallButton('另存为预设');
    save.setAttribute('aria-label', '另存为预设 · ' + team.title);
    save.onclick = async () => {
      if (!active() || lineupSaving) return;
      const name = await accountDialog('另存游戏阵容','输入预设名称','');
      if (name === null || !active()) return;
      if (!name.trim()) { save.title = '请填写阵容名称'; return; }
      await writeLineup('capture',{name:name.trim(),target:team.id,signature:team.signature},'已保存所选玩法阵容');
    };
    actions.append(save);
  }
  row.append(members, actions);
  return row;
}

async function refreshGameLineup(queryApi = call) {
  const panel = $('lineup-game-panel'), host = $('lineup-game-view'), status = $('lineup-game-status');
  const refresh = $('lineup-game-refresh'), account = current;
  if (panel.hidden || lineupGameLoad?.loading) return;
  clear(host);
  refresh.disabled = !account;
  if (!account) { status.textContent = '请先选择账号'; return; }
  const ticket = { loading:true };
  lineupGameLoad = ticket;
  const active = () => current === account && lineupGameLoad === ticket && !panel.hidden;
  panel.setAttribute('aria-busy', 'true');
  refresh.setAttribute('aria-disabled', 'true');
  status.textContent = '正在读取游戏阵容…';
  try {
    const view = await queryApi('/api/lineup-game?view=overview', undefined, { quiet:true });
    if (!active()) return;
    const { teams, preview } = view;
    if (!Array.isArray(teams) || !Array.isArray(preview?.heroes) || !Array.isArray(preview.formations)) {
      throw Error('游戏阵容未完整同步，请刷新重试');
    }
    if (Array.isArray(preview.pets)) lineupPetCatalog = preview.pets;
    const heroes = new Map(preview.heroes.map(hero=>[hero.heroId,hero]));
    const stages = teams.find(team=>team.id==='shared');
    if (stages) host.append(renderGameLineupTeam(stages, preview, heroes, active));
    const fleets = teams.filter(team=>team.id!=='shared');
    if (fleets.length) {
      const group = el('section', 'game-lineup-fleets');
      group.append(el('h3', '', '远征舰队'));
      for (const team of fleets) group.append(renderGameLineupTeam(team, preview, heroes, active));
      host.append(group);
    }
    status.textContent = teams.length ? '' : '暂无可查看的游戏阵容';
  } catch (error) {
    if (active()) status.textContent = error.message;
  } finally {
    if (active()) {
      ticket.loading = false;
      panel.removeAttribute('aria-busy');
      refresh.removeAttribute('aria-disabled');
    }
  }
}

function selectLineupSource(game) {
  $('lineup-game-tab').setAttribute('aria-pressed',String(game));
  $('lineup-preset-tab').setAttribute('aria-pressed',String(!game));
  $('lineup-game-tab').setAttribute('aria-current',game?'page':'false');
  $('lineup-preset-tab').setAttribute('aria-current',game?'false':'page');
  $('lineup-game-panel').hidden=!game;
  $('lineup-preset-panel').hidden=game;
  $('lineup-preset-actions').hidden=game;
  $('lineup-game-refresh').hidden=!game;
  $('lineup-status').hidden=game;
  if (!game) { lineupGameLoad = null; paintLineupPresets(); preloadLineupPetNames(); }
  if (game) void refreshGameLineup();
}

function lineupMessage(text, error = false) {
  if (error) showFeedback('lineup-list', text, 'error');
  else $('lineup-status').textContent = text;
}

function paintLineupPresets() {
  const list = clear($('lineup-list')), recovery = clear($('lineup-recovery'));
  const view = lineupOwner === current ? lineupView : null;
  const canEdit = view?.ready && !view.busy && !view.recovery.pending && !lineupSaving && !lineupEdit;
  $('lineup-new').disabled = $('lineup-recommend').disabled = !canEdit;
  $('lineup-refresh').disabled = !current || Boolean(lineupLoad || lineupSaving);
  for (const select of document.querySelectorAll('[data-trial-lineup], [data-hero-raid-lineup]')) fillChallengeLineups(select);
  renderStageChallengeLineups();
  if (!view) { if (!lineupLoad) lineupMessage(current ? '尚未读取阵容' : '请先选择账号'); return; }
  if (view.recovery.pending) {
    const record = view.recovery;
    recovery.append(el('p', 'warn', record.reason || '原阵容待恢复'));
    if (view.ready && !view.busy) {
      const actions = el('div', 'bar');
      const options = record.phase === 'conflict' ? [['restore', '恢复原阵容'], ['keep', '保留当前阵容']] : [['auto', '重新核对并恢复']];
      for (const [resolution, title] of options) {
        const button = smallButton(title); button.disabled = Boolean(lineupSaving);
        button.onclick = async () => {
          const account = current;
          if (await accountDialog(title, '将处理当前角色的阵容恢复记录，确认继续？') === null || account !== current) return;
          await writeLineup('recover', { resolution, transactionId: record.transactionId, confirm: true }, '已处理阵容恢复');
        };
        actions.append(button);
      }
      recovery.append(actions);
    }
  }
  if (!view.presets.length) list.append(el('p', 'dim', '尚无保存的阵容'));
  const preview = { ...view.preview, pets:lineupPetCatalog };
  const heroes = new Map((preview.heroes ?? []).map(hero=>[hero.heroId,hero]));
  for (const preset of view.presets) {
    const inspect = smallButton('查看');
    inspect.setAttribute('aria-label', '查看 ' + preset.name);
    inspect.onclick = () => openSavedLineup(preset, inspect);
    const edit = smallButton('编辑'), remove = smallButton('删除', true);
    edit.setAttribute('aria-label', '编辑 ' + preset.name);
    remove.setAttribute('aria-label', '删除 ' + preset.name);
    edit.disabled = !canEdit;
    remove.disabled = Boolean(lineupSaving);
    edit.onclick = () => void openLineupEditor(preset);
    remove.onclick = async () => {
      const account = current;
      if (await accountDialog('删除阵容', '删除「' + preset.name + '」并解除对应的挂机绑定？') === null || current !== account) return;
      await writeLineup('delete', { id: preset.id }, '已删除阵容');
    };
    list.append(renderGameLineupTeam({id:preset.id,title:preset.name,formation:preset.formation},preview,heroes,
      ()=>lineupView===view&&lineupOwner===current,[inspect,edit,remove]));
  }
}

async function refreshLineupPresets(queryApi = call) {
  const selection = consoleAccountSelection.signal;
  if (lineupOwner !== current || lineupSelection !== selection) return lineupAccountChanged();
  if (!current || lineupLoad || lineupSaving) return;
  const account = current, ticket = {};
  lineupLoad = ticket;
  lineupMessage('正在读取阵容…');
  paintLineupPresets();
  try {
    const view = await queryApi('/api/lineup-presets');
    if (selection.aborted || current !== account || lineupLoad !== ticket) return;
    lineupView = view;
    lineupMessage(view.busy ? '正在结算挑战阵容' : !view.ready ? '连接后可编辑阵容' : '');
  } catch (error) {
    if (!selection.aborted && current === account && lineupLoad === ticket) {
      lineupMessage('阵容读取失败');
      lineupMessage(error.message, true);
    }
  } finally {
    if (lineupLoad === ticket) { lineupLoad = null; paintLineupPresets(); preloadLineupPetNames(); }
  }
}

async function writeLineup(action, payload, message) {
  if (!current || !lineupView || lineupSaving) return;
  const account = current, ticket = {};
  lineupSaving = ticket;
  const { revision, baseRevision } = lineupView;
  paintLineupPresets();
  try {
    const view = await call('/api/lineup-presets/' + action, { method: 'POST', body: JSON.stringify({ ...payload, revision, baseRevision }) });
    if (action === 'save' || action === 'delete') lineupDrafts.delete(lineupDraftKey(account, payload.id));
    if (current !== account || lineupSaving !== ticket) return;
    lineupView = view;
    if (action === 'save') {
      lineupSaving = null;
      if (lineupEdit) lineupEdit.remember = null;
      closeLineupEditor();
    }
    showFeedback('lineup-list', message, 'success');
  } catch (error) {
    if (current === account && lineupSaving === ticket) {
      if (action === 'save') lineupEditorMessage(error.message, true);
      else lineupMessage(error.message, true);
    }
  } finally {
    if (lineupSaving === ticket) { lineupSaving = null; paintLineupPresets(); }
  }
}

function closeLineupEditor() {
  lineupEdit?.remember?.();
  const opener = lineupEdit?.opener;
  lineupEdit = null;
  if ($('modal').open && $('m-body').querySelector('.lineup-pet-picker')) closeModal();
  const dialog = $('lineup-dialog');
  if (dialog.open) dialog.close();
  clear($('lineup-form'));
  paintLineupPresets();
  (opener?.isConnected ? opener : $('lineup-new')).focus({ preventScroll: true });
}

async function openSavedLineup(preset, opener) {
  if (!current || lineupOwner !== current || lineupEdit || lineupSaving) return;
  const account = current, ticket = { opener };
  lineupEdit = ticket;
  const shell = lineupEditorShell(preset.name);
  const pet = paintLineupPreview(shell, lineupView.preview, preset.formation);
  $('lineup-dialog').showModal();
  sizeLineupDialog();
  shell.title.focus({ preventScroll: true });
  const { petUid } = preset.formation;
  if (petUid === '0' || lineupPetCatalog?.some(item=>item.uid===petUid) || !snapshot.connected || snapshot.paused) return;
  const pets = await loadLineupPetCatalog();
  if (pets && current === account && lineupEdit === ticket) pet.textContent = lineupPetName(petUid, pets);
}

async function openGameFormationEditor(team, opener, league = null) {
  if (!current || lineupEdit || lineupSaving) return;
  const account = current, ticket = { opener }, fleet = !league && team.id !== 'shared';
  lineupEdit = ticket;
  const title = '编辑阵容 · ' + (league ? '积分赛 ' : '') + team.title;
  const shell = lineupEditorShell(title);
  $('lineup-dialog').showModal();
  sizeLineupDialog();
  shell.title.focus({ preventScroll:true });
  const message = el('p', 'dim lineup-game-editor-message', '正在读取阵容和可用英雄…');
  message.setAttribute('role', 'status');
  shell.body.append(message);
  const reportError = error => {
    message.classList.replace('dim', 'warn');
    message.textContent = error.message;
  };
  try {
    const fleetPath = '/api/fleets/formation-editor', leaguePath = '/api/league/formation';
    const data = await call(league ? leaguePath+'?index='+team.index+'&token='+encodeURIComponent(league.token) :
      fleet ? fleetPath + '?buildingId=' + encodeURIComponent(team.id) : '/api/lineup-editor?target=shared');
    if (current !== account || lineupEdit !== ticket) return;
    message.textContent = '';
    const preset = data.formation.presetId ? { formation:data.formation } : null;
    renderLineupEditor(shell, data, preset, false, null, { title, fleet, saveLabel:league ? '保存积分赛阵容' : undefined, async save(formation) {
      if (current !== account || lineupEdit !== ticket || lineupSaving) return;
      lineupSaving = ticket;
      message.classList.replace('warn', 'dim');
      message.textContent = '正在核对阵容并等待游戏确认…';
      try {
        const payload = { confirm:true, formation, ...(league ? { index:team.index,token:league.token } :
          fleet ? { buildingId:team.id, previewKey:data.previewKey } : { previewKey:data.gamePreviewKey }) };
        const result = await call(league ? leaguePath : fleet ? fleetPath : '/api/lineup-game/save', { method:'POST', body:JSON.stringify(payload) });
        if (current !== account || lineupEdit !== ticket) return;
        lineupSaving = null;
        closeLineupEditor();
        if (league) {
          paintLeagueOrder(result,account);
          showFeedback('league-order-list',result.label,'success');
        } else {
          showFeedback('lineup-list', result.label, 'success');
          await refreshGameLineup();
        }
      } catch (error) {
        if (current === account && lineupEdit === ticket) reportError(error);
      } finally { if (lineupSaving === ticket) lineupSaving = null; }
    } });
  } catch (error) {
    if (current === account && lineupEdit === ticket) reportError(error);
  }
}

function paintLineupPreview(shell, preview, { presetId, heroPositions, petUid }) {
  const formation = preview?.formations?.find(row => row.presetId === presetId);
  const heroes = new Map((preview?.heroes ?? []).map(hero => [hero.heroId, hero]));
  const field = el('div', 'lineup-field'), board = el('div', 'lineup-board');
  field.append(board);
  paintLineupBoard(board, formation?.positions.length ? formation.positions : heroPositions.map(slot => slot.pos), heroPositions, heroes);
  const readouts = el('dl', 'lineup-readouts');
  const type = el('div', 'lineup-readout'), companion = el('div', 'lineup-readout');
  const pet = el('dd', '', lineupPetName(petUid, lineupPetCatalog));
  type.append(el('dt', '', '阵型'), el('dd', '', formation?.name || '阵型 ' + presetId));
  companion.append(el('dt', '', '随队海兽'), pet);
  readouts.append(type, companion);
  if (formation?.effect) type.append(el('dd', 'dim', formation.effect));
  const coordinates = el('details', 'lineup-preview-coordinates');
  coordinates.append(el('summary', '', '坐标明细'), table(['英雄','站位'], heroPositions.map(({heroId,pos})=>[
    heroes.get(heroId)?.name ?? heroId, pos.x + '，' + pos.y,
  ])));
  shell.body.append(field, readouts, coordinates);
  return pet;
}

function sizeLineupDialog() {
  const viewport = window.visualViewport, dialog = $('lineup-dialog');
  if (!viewport || !dialog.open) return;
  dialog.style.setProperty('--lineup-visible-height', Math.round(viewport.height) + 'px');
  dialog.style.setProperty('--lineup-visible-top', Math.round(viewport.offsetTop) + 'px');
}

async function openLineupEditor(preset, recommend = false) {
  if (!current || lineupEdit || lineupSaving) return;
  const account = current, ticket = { opener: document.activeElement };
  const key = lineupDraftKey(account, preset?.id);
  const baseline = JSON.stringify(preset ?? null);
  lineupEdit = ticket;
  const dialog = $('lineup-dialog');
  const shell = lineupEditorShell(recommend ? '推荐阵容' : preset ? '编辑阵容' : '新建阵容');
  dialog.showModal();
  sizeLineupDialog();
  shell.title.focus({ preventScroll: true });
  paintLineupPresets();
  const loadEditor = async (queryApi = call) => {
    clear(shell.body);
    lineupEditorMessage('正在读取英雄、海兽和阵型…');
    try {
      const data = await queryApi('/api/lineup-editor');
      if (current !== account || lineupEdit !== ticket) return;
      lineupEditorMessage('');
      const stored = lineupDrafts.get(key);
      const snapshot = renderLineupEditor(shell, data, preset, recommend, stored?.baseline === baseline ? stored.draft : null);
      ticket.remember = () => {
        const draft = snapshot();
        if (draft) lineupDrafts.set(key, { baseline, draft });
        else lineupDrafts.delete(key);
      };
    } catch (error) {
      if (current !== account || lineupEdit !== ticket) return;
      lineupEditorMessage(error.message, true);
      const retry = lineupEditorButton('重试');
      retry.onclick = () => loadEditor(manualRefreshCall);
      shell.body.append(retry);
    }
  };
  await loadEditor();
}

document.body.append($('lineup-dialog'));
$('lineup-new').onclick = () => void openLineupEditor();
$('lineup-recommend').onclick = () => void openLineupEditor(null, true);
$('lineup-dialog').oncancel = event => {
  event.preventDefault();
  if (!lineupSaving) closeLineupEditor();
};
window.visualViewport?.addEventListener('resize', sizeLineupDialog);
window.visualViewport?.addEventListener('scroll', sizeLineupDialog);
$('lineup-refresh').onclick = () => void refreshLineupPresets(manualRefreshCall);
$('lineup-game-tab').onclick=()=>selectLineupSource(true);
$('lineup-preset-tab').onclick=()=>selectLineupSource(false);
$('lineup-game-refresh').onclick=()=>void refreshGameLineup(manualRefreshCall);
