function lineupEditorMessage(message, error = false) {
  showFeedback('lineup-editor', message, error ? 'error' : 'info');
}

function lineupEditorButton(label) {
  const button = smallButton(label);
  button.type = 'button';
  return button;
}

function lineupEditorShell(label) {
  const form = clear($('lineup-form'));
  form.onsubmit = null;
  const header = el('header', 'lineup-editor-header');
  const title = el('h3', '', label); title.id = 'lineup-editor-title'; title.tabIndex = -1;
  const actions = el('div', 'lineup-header-actions');
  const close = lineupEditorButton('关闭'); close.onclick = closeLineupEditor;
  actions.append(close); header.append(title, actions);
  const body = el('div', 'lineup-editor-body');
  const footer = el('div', 'lineup-editor-footer'); footer.hidden = true;
  form.append(header, body, footer);
  return { form, title, actions, close, body, footer };
}

function lineupEditorField(label, control) {
  const field = el('label', 'lineup-editor-field');
  field.append(el('span', '', label), control);
  return field;
}

function lineupPortrait(hero, size) {
  const portrait = el('span', 'lineup-portrait');
  portrait.dataset.quality = hero.quality ?? '';
  portrait.setAttribute('aria-hidden', 'true');
  portrait.append(iconEl(hero.icon, size, hero.name));
  const image = portrait.querySelector('img');
  if (image) image.draggable = false;
  return portrait;
}

function paintLineupHero(card, hero, deployed, occupied = '', hideUnknownStats = false) {
  const stats = Number.isSafeInteger(hero.level) && Number.isSafeInteger(hero.star)
    ? hero.level + '级·' + hero.star + '星' : hideUnknownStats ? '' : '等级星级待同步';
  const portrait = lineupPortrait(hero, 32);
  if (deployed) {
    card.classList.add('is-deployed');
    portrait.append(el('span', 'lineup-hero-deployed', '上阵'));
  } else if (occupied) portrait.append(el('span','lineup-hero-deployed is-occupied',occupied));
  const description = [stats,deployed ? '已上阵' : occupied ? '已在' + occupied + '上阵' : ''].filter(Boolean).join('，');
  if (description) card.setAttribute('aria-description',description);
  const name = el('span', 'lineup-hero-name', hero.name);
  name.title = hero.name;
  card.append(portrait, name);
  if (stats) card.append(el('small','dim',stats));
  return portrait;
}

const worldBossPetHelp = '世界 Boss 由舰队 1 出战时，可使用 1 号位或未上阵海兽，返航后恢复。已在 2、3 号位的海兽不会调动。';

function openLineupPetPicker(pets, selected, opener, choose, servingOnly) {
  const picker = el('div','hero-gear-picker pet-room-picker lineup-pet-picker');
  const select = uid => {
    closeModal();
    if (!$('lineup-dialog').open || !opener.isConnected) return;
    choose(uid);
    opener.focus({preventScroll:true});
  };
  const none = el('button','lineup-pet-card','不携带海兽'); none.type = 'button';
  none.setAttribute('aria-pressed', String(selected === '0'));
  none.onclick = () => select('0');
  picker.append(none);
  for (const pet of pets) {
    const card = el('button','lineup-pet-card'); card.type = 'button';
    card.dataset.pet = pet.uid;
    const position = pet.roomPosition ? pet.roomPosition + '号位' : pet.serving ? '上阵' : '';
    const picture = lineupPortrait(pet,34);
    if (position) picture.append(el('span','lineup-hero-deployed lineup-pet-seat',position));
    const title = pet.speciesName || pet.name;
    const detail = [pet.qualityName || pet.quality, pet.star + '星', pet.level + '级'].filter(Boolean).join(' · ');
    card.setAttribute('aria-label', [title,detail,position].filter(Boolean).join('，'));
    card.setAttribute('aria-pressed', String(selected === pet.uid));
    card.title = [title,detail,position].filter(Boolean).join(' · ');
    const info = el('span','lineup-pet-card-info');
    info.append(el('strong','',title),el('small','dim',detail));
    card.append(picture,info); card.onclick = () => select(pet.uid);
    picker.append(card);
  }
  const note = servingOnly ? '游戏阵容只能携带战备室上阵的海兽，也可选择不携带。' : worldBossPetHelp;
  openConfirm('选择随队海兽',[el('p','dim',note),picker],null,undefined,{cancelText:'关闭'});
}

const lineupPositionKey = ({ x, y }) => `${x},${y}`;

function paintLineupBoard(board, positions, heroPositions, heroes, createSlot) {
  const focused = board.contains(document.activeElement) ? document.activeElement.dataset.position : null;
  clear(board);
  const minX = Math.min(0, ...positions.map(p => p.x - 1)), maxX = Math.max(6, ...positions.map(p => p.x + 1));
  const minY = Math.min(0, ...positions.map(p => p.y)), maxY = Math.max(6, ...positions.map(p => p.y));
  for (const [index, position] of positions.entries()) {
    const key = lineupPositionKey(position);
    const placement = heroPositions.find(item => lineupPositionKey(item.pos) === key);
    const hero = placement && (heroes.get(placement.heroId) ?? { name: placement.heroId });
    const slot = createSlot ? createSlot(position, placement) : el('div');
    slot.classList.add('lineup-slot');
    slot.dataset.position = key;
    slot.style.left = ((position.x - minX) / (maxX - minX) * 100) + '%';
    slot.style.top = (10 + (maxY - position.y) / (maxY - minY) * 80) + '%';
    const label = '阵位 ' + (index + 1) + ' · ' + (hero?.name ?? '空位');
    if (createSlot) slot.setAttribute('aria-label', label);
    slot.title = label;
    if (hero) slot.append(lineupPortrait(hero, createSlot ? 32 : 38), el('span', 'lineup-slot-name', hero.name));
    else slot.append(el('span', 'lineup-slot-empty', '空位'));
    board.append(slot);
    if (key === focused) slot.focus({ preventScroll: true });
  }
}

function lineupGuidePanel(data, applyGuide) {
  const panel = el('section', 'lineup-guides');
  const { entries = [], reason } = data.recommendations ?? {};
  if (!entries.length) {
    panel.append(el('p', 'dim', reason || '游戏内攻略阵容尚未同步'));
    return panel;
  }
  const filterControl = component('ui-select');
  const filter = filterControl.querySelector('select');
  filter.add(new Option('全部', ''));
  for (const category of new Set(entries.flatMap(entry => entry.categories))) filter.add(new Option(category, category));
  const tools = el('div', 'lineup-guide-tools');
  const search = el('input', 'config-input');
  search.type = 'search';
  search.placeholder = '搜索搭配、英雄或阵型';
  search.setAttribute('aria-label', search.placeholder);
  tools.append(lineupEditorField('攻略用途', filterControl), search);
  const list = el('div', 'lineup-guide-list');
  panel.append(tools, list);
  let limit = 6;

  function paint() {
    clear(list);
    const query = search.value.trim().toLocaleLowerCase();
    const matches = entries.filter(entry => (!filter.value || entry.categories.includes(filter.value)) &&
      (!query || [...entry.labels, entry.formationName, ...entry.members.map(hero => hero.name)]
        .some(name => name?.toLocaleLowerCase().includes(query))));
    if (!matches.length) list.append(el('p', 'dim', '没有符合条件的阵容'));
    for (const entry of matches.slice(0, limit)) {
      const row = el('article', 'lineup-guide');
      const head = el('div', 'lineup-guide-head');
      const label = el('div'); label.append(el('strong', '', entry.labels[0]), el('span', 'dim', ' · ' + entry.formationName));
      head.append(label);
      if (entry.draft) {
        const fill = lineupEditorButton('填入草稿');
        fill.onclick = () => applyGuide(entry);
        head.append(fill);
      }
      const heroes = el('ul', 'lineup-guide-heroes');
      for (const hero of entry.members) {
        const member = el('li');
        member.append(lineupPortrait(hero, 30), el('span', 'lineup-guide-hero-name', hero.name));
        const details = [hero.role, hero.owned ? '' : '未拥有'].filter(Boolean).join(' · ');
        if (details) member.append(el('small', 'dim', details));
        heroes.append(member);
      }
      row.append(head, heroes);
      const condition = [entry.missing.length ? '缺 ' + entry.missing.join('、') : '', entry.reason,
        entry.draft ? entry.fallback : ''].filter(Boolean).join(' · ');
      if (condition) row.append(el('p', 'dim lineup-guide-condition', condition));
      const detail = el('details', 'lineup-guide-detail');
      detail.append(el('summary', '', entry.petAdvice.length ? '站位与海兽建议' : '查看站位'));
      detail.ontoggle = () => {
        if (!detail.open || detail.children.length > 1) return;
        const formation = data.formations.find(item => item.presetId === entry.preview.presetId);
        const board = el('div', 'lineup-board lineup-board-preview');
        paintLineupBoard(board, formation?.positions ?? [], entry.preview.heroPositions, new Map(entry.members.map(hero => [hero.heroId, hero])));
        detail.append(board);
        for (const tip of entry.petAdvice) detail.append(el('p', 'dim', tip));
      };
      row.append(detail); list.append(row);
    }
    if (matches.length > limit) {
      const more = lineupEditorButton('显示更多阵容');
      more.onclick = () => { limit += 6; paint(); };
      list.append(more);
    }
  }
  filter.onchange = search.oninput = () => { limit = 6; paint(); };
  paint();
  return panel;
}

function renderLineupEditor(shell, data, preset, startInGuides, stored, gameEditor) {
  const fleetEditor = gameEditor?.fleet;
  const editorTitle = gameEditor?.title ?? (preset ? '编辑阵容' : '新建阵容');
  const heroes = new Map(data.heroes.map(hero => [hero.heroId, hero]));
  const power = hero => Number.isFinite(hero.power) ? hero.power : -1;
  const rosterHeroes = [...data.heroes].sort((left,right)=>power(right)-power(left));
  const occupiedBy = hero => (hero?.occupiedFleets ?? []).map(id=>'队' + id.replace(/远征船$/,'')).join('·');
  const formations = new Map(data.formations.map(formation => [formation.presetId, formation]));
  const initial = data.formations.find(formation => formation.unlocked);
  const active = formations.get(data.formation.presetId);
  const initialFormation = preset?.formation ?? {
    presetId: active?.unlocked ? active.presetId : initial?.presetId, petUid: '0', heroPositions: [],
  };
  const draft = structuredClone(stored?.formation ?? initialFormation);
  let selectedHero = null, selectedPosition = null, inGuides = false;
  let editorScroll = stored?.scrollTop ?? 0;
  const editor = el('section', 'lineup-editor');
  const workspace = el('div', 'lineup-workspace');
  const field = el('section', 'lineup-field');
  const boardHeader = el('div', 'lineup-board-heading'), count = el('span');
  boardHeader.append(el('strong', '', '上阵站位'), count);
  const board = el('div', 'lineup-board');
  const selection = el('div', 'lineup-selection');
  const hint = el('span'); hint.setAttribute('aria-live', 'polite');
  const remove = lineupEditorButton('下阵'); remove.hidden = true;
  selection.append(hint, remove); field.append(boardHeader, board, selection);
  const options = el('div', 'lineup-editor-options');
  if (fleetEditor) options.classList.add('lineup-editor-options-fleet');
  const formationControl = component('ui-select');
  const formation = formationControl.querySelector('select');
  formation.setAttribute('aria-label', '阵型');
  for (const item of data.formations) {
    const option = new Option(item.name + (item.unlocked ? '' : '（未解锁）'), String(item.presetId));
    option.disabled = !item.unlocked;
    formation.add(option);
  }
  if (!formations.has(draft.presetId) && draft.presetId) {
    const unavailable = new Option('原阵型未同步', String(draft.presetId)); unavailable.disabled = true;
    formation.add(unavailable);
  }
  formation.value = String(draft.presetId ?? '');
  const effect = el('p', 'dim lineup-formation-effect');
  const pet = lineupEditorButton('');
  pet.classList.add('lineup-pet-select');
  pet.setAttribute('aria-label', '随队海兽');
  pet.setAttribute('aria-haspopup','dialog');
  const chosenPet = () => data.pets.find(item => item.uid === draft.petUid);
  pet.onclick = () => openLineupPetPicker(data.pets,draft.petUid,pet,uid=>{
    draft.petUid=uid;
    syncSave();
  },Boolean(gameEditor));
  const petNote = el('p', 'dim lineup-pet-note');
  petNote.id = 'lineup-pet-note'; petNote.hidden = true;
  options.append(formationControl, effect);
  if (!fleetEditor) {
    options.append(pet);
    pet.setAttribute('aria-describedby', petNote.id);
    options.append(petNote);
  }
  workspace.append(field, options);

  const rosterSection = el('section', 'lineup-roster-section');
  const rosterTools = el('div', 'lineup-roster-tools');
  const search = el('input'); search.type = 'search'; search.placeholder = '搜索英雄'; search.setAttribute('aria-label', '搜索英雄');
  const careerControl = component('ui-select');
  const career = careerControl.querySelector('select'); career.setAttribute('aria-label', '英雄职业'); career.add(new Option('全部职业', ''));
  for (const role of new Set(data.heroes.map(hero => hero.career).filter(Boolean))) career.add(new Option(role, role));
  rosterTools.append(el('h4', '', '已拥有英雄'), search, careerControl);
  const roster = el('div', 'lineup-roster');
  rosterSection.append(rosterTools, roster); editor.append(workspace, rosterSection);
  const name = el('input'); name.required = true; name.maxLength = 60; name.value = stored?.name ?? preset?.name ?? '';
  const save = component('ui-primary-button'); save.type = 'submit'; save.textContent = gameEditor?.saveLabel ?? (gameEditor ? '保存游戏阵容' : '保存阵容'); save.classList.add('lineup-save');
  const cancel = lineupEditorButton('取消'); cancel.onclick = closeLineupEditor;
  const footerActions = el('div', 'lineup-footer-actions'); footerActions.append(save, cancel);
  if (gameEditor) shell.footer.classList.add('lineup-fleet-footer');
  else shell.footer.append(lineupEditorField('阵容名称', name));
  shell.footer.append(footerActions);
  const modeButton = lineupEditorButton('推荐阵容');
  if (!gameEditor) shell.actions.prepend(modeButton);

  function showGuides(open) {
    if (open && !inGuides) editorScroll = roster.scrollTop;
    inGuides = open;
    shell.title.textContent = open ? '推荐阵容' : editorTitle;
    modeButton.textContent = open ? '返回编辑' : '推荐阵容';
    editor.hidden = open;
    guides.hidden = !open;
    shell.footer.hidden = open;
    lineupEditorMessage('');
    if (open) shell.body.scrollTop = 0;
    else roster.scrollTop = editorScroll;
    shell.title.focus({ preventScroll: true });
  }

  const guides = gameEditor ? null : lineupGuidePanel(data, entry => {
    draft.presetId = entry.draft.presetId;
    draft.heroPositions = structuredClone(entry.draft.heroPositions);
    formation.value = String(draft.presetId);
    if (!name.value.trim()) name.value = entry.labels[0].slice(0, 60);
    selectedHero = selectedPosition = null;
    showGuides(false); paint();
    lineupEditorMessage('已填入' + (entry.fallback ? '基础阵型草稿' : '草稿'));
  });
  modeButton.onclick = () => showGuides(!inGuides);

  function placeHero(heroId, position) {
    if (!heroes.has(heroId)) return;
    if (occupiedBy(heroes.get(heroId))) {
      lineupEditorMessage('该英雄已在其他舰队上阵，请先从原舰队下阵',true);
      return;
    }
    const from = draft.heroPositions.find(slot => slot.heroId === heroId);
    const to = draft.heroPositions.find(slot => lineupPositionKey(slot.pos) === lineupPositionKey(position));
    if (!from && !to && draft.heroPositions.length >= data.capacity) {
      lineupEditorMessage('已达到上阵上限，点占用的阵位可替换', true);
      return;
    }
    draft.heroPositions = draft.heroPositions.filter(slot => slot !== from && slot !== to);
    draft.heroPositions.push({ heroId, pos: position });
    if (from && to && from !== to) draft.heroPositions.push({ heroId: to.heroId, pos: from.pos });
    selectedHero = selectedPosition = null;
    lineupEditorMessage(''); paint();
  }

  function draggable(button, heroId, handle) {
    button.classList.add('lineup-draggable');
    let drag = null, dropSlot = null, moved = false;
    const cancel = () => {
      if (dropSlot) delete dropSlot.dataset.lineupDrop;
      drag = dropSlot = null;
    };
    const slotAtPointer = event => {
      const slot = document.elementFromPoint(event.clientX, event.clientY)?.closest('.lineup-slot');
      return board.contains(slot) ? slot : null;
    };
    button.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0) return;
      moved = false;
      if (event.pointerType !== 'mouse' && handle && !handle.contains(event.target)) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
      button.setPointerCapture(event.pointerId);
    };
    button.onpointermove = event => {
      if (drag?.id !== event.pointerId) return;
      if (!moved && Math.hypot(drag.x - event.clientX, drag.y - event.clientY) < 6) return;
      moved = true;
      if (dropSlot) delete dropSlot.dataset.lineupDrop;
      dropSlot = slotAtPointer(event);
      if (dropSlot) dropSlot.dataset.lineupDrop = 'true';
    };
    button.onpointerup = event => {
      if (drag?.id !== event.pointerId) return;
      const slot = moved ? slotAtPointer(event) : null;
      cancel();
      if (slot) {
        const [x, y] = slot.dataset.position.split(',').map(Number);
        placeHero(heroId, { x, y });
      }
    };
    button.onlostpointercapture = button.onpointercancel = cancel;
    button.addEventListener('click', event => {
      if (moved && event.detail) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, { capture: true });
  }

  function paintRoster() {
    const focused = roster.contains(document.activeElement) ? document.activeElement.dataset.hero : null;
    const scrollTop = roster.scrollTop;
    clear(roster);
    const query = search.value.trim().toLocaleLowerCase();
    const used = new Set(draft.heroPositions.map(slot => slot.heroId));
    for (const hero of rosterHeroes) {
      if (!hero.name.toLocaleLowerCase().includes(query) || (career.value && career.value !== hero.career)) continue;
      const card = el('button', 'lineup-hero'); card.type = 'button'; card.dataset.hero = hero.heroId;
      card.setAttribute('aria-pressed', String(selectedHero === hero.heroId));
      card.setAttribute('aria-label', '选择英雄 ' + hero.name);
      const occupied = occupiedBy(hero);
      const portrait = paintLineupHero(card, hero, used.has(hero.heroId),occupied);
      if (occupied) {
        card.disabled = true;
        card.classList.add('is-occupied');
        card.title = '已在' + occupied + '上阵';
      } else {
        draggable(card, hero.heroId, portrait);
        card.onclick = () => {
          if (selectedPosition) return placeHero(hero.heroId, selectedPosition);
          selectedHero = selectedHero === hero.heroId ? null : hero.heroId;
          paint();
        };
      }
      roster.append(card);
      if (focused === hero.heroId) card.focus({ preventScroll: true });
    }
    if (!roster.childElementCount) roster.append(el('p', 'dim lineup-roster-empty', '没有符合条件的英雄'));
    roster.scrollTop = scrollTop;
  }

  function syncSave() {
    const item = chosenPet();
    const unavailable = !fleetEditor && draft.petUid !== '0' && !item;
    save.disabled = !formations.get(draft.presetId)?.unlocked || !draft.heroPositions.length || unavailable;
    if (fleetEditor) return;
    pet.textContent = item?.name ?? (unavailable ? '原海兽当前不可选' : '不携带海兽');
    if (item?.roomPosition) pet.textContent += ' · ' + item.roomPosition + '号位';
    pet.title = pet.textContent;
    petNote.textContent = data.petRoomsKnown === false ? '战备室状态未同步。' + (gameEditor ? '可选择不携带海兽。' : '')
      : unavailable ? (gameEditor ? '请选择在岗海兽或不携带海兽。' : '请重新选择随队海兽。')
      : gameEditor && !data.pets.length ? '战备室暂无在岗海兽。' : '';
    petNote.hidden = !petNote.textContent;
  }

  function paint() {
    const definition = formations.get(draft.presetId);
    const positions = definition?.positions ?? draft.heroPositions.map(slot => slot.pos);
    paintLineupBoard(board, positions, draft.heroPositions, heroes, (position, placement) => {
      const slot = el('button'); slot.type = 'button';
      const targeted = selectedPosition && lineupPositionKey(selectedPosition) === lineupPositionKey(position);
      slot.setAttribute('aria-pressed', String(Boolean(targeted || (placement && selectedHero === placement.heroId))));
      slot.onclick = () => {
        if (selectedHero && selectedHero !== placement?.heroId) return placeHero(selectedHero, position);
        selectedHero = placement && selectedHero !== placement.heroId ? placement.heroId : null;
        selectedPosition = !placement && !targeted ? position : null;
        paint();
      };
      if (placement && heroes.has(placement.heroId)) draggable(slot, placement.heroId);
      return slot;
    });
    count.textContent = draft.heroPositions.length + '/' + data.capacity;
    effect.textContent = !definition?.unlocked ? '请选择已解锁的阵型' : definition.effect ?? '';
    effect.hidden = !effect.textContent;
    hint.textContent = selectedHero ? '已选 ' + (heroes.get(selectedHero)?.name ?? selectedHero) + '，点阵位放置'
      : selectedPosition ? '已选空位，点英雄上阵' : '点选英雄和阵位';
    remove.hidden = !draft.heroPositions.some(slot => slot.heroId === selectedHero);
    syncSave();
    paintRoster();
  }

  formation.onchange = () => {
    const next = formations.get(Number(formation.value));
    if (!next?.unlocked) return;
    if (next.positions.length < draft.heroPositions.length) {
      formation.value = String(draft.presetId);
      lineupEditorMessage('该阵型站位不足，请先下阵部分英雄', true);
      return;
    }
    const positions = [...next.positions].sort((left, right) => right.x - left.x);
    draft.presetId = next.presetId;
    draft.heroPositions = draft.heroPositions.map((slot, index) => ({ heroId: slot.heroId, pos: positions[index] }));
    selectedHero = selectedPosition = null;
    lineupEditorMessage(''); paint();
  };
  remove.onclick = () => {
    draft.heroPositions = draft.heroPositions.filter(slot => slot.heroId !== selectedHero);
    selectedHero = null;
    lineupEditorMessage(''); paint();
  };
  search.oninput = career.onchange = () => { roster.scrollTop = 0; paintRoster(); };
  search.onkeydown = event => { if (event.key === 'Enter') event.preventDefault(); };
  shell.form.onsubmit = async event => {
    event.preventDefault();
    if (inGuides || lineupSaving || save.disabled) return;
    if (!gameEditor && !name.value.trim()) { lineupEditorMessage('请填写阵容名称', true); name.focus(); return; }
    save.disabled = cancel.disabled = shell.close.disabled = modeButton.disabled = name.disabled = true;
    shell.body.inert = true;
    lineupEditorMessage(gameEditor ? '正在保存游戏阵容…' : '正在保存阵容…');
    if (gameEditor) await gameEditor.save({ ...draft, petUid:fleetEditor ? '0' : draft.petUid });
    else await writeLineup('save', { id: preset?.id, name: name.value.trim(),
      formation: { ...draft } }, '已保存阵容');
    cancel.disabled = shell.close.disabled = modeButton.disabled = name.disabled = false;
    shell.body.inert = false;
    paint();
  };
  shell.body.append(editor);
  if (guides) {
    shell.body.append(guides);
    showGuides(startInGuides);
  } else {
    shell.footer.hidden = false;
    shell.title.focus({ preventScroll: true });
  }
  paint();
  if (!inGuides) roster.scrollTop = editorScroll;
  if (stored && !startInGuides) lineupEditorMessage('已恢复未保存草稿');
  return () => {
    const formation = { ...draft };
    if (name.value === (preset?.name ?? '') && JSON.stringify(formation) === JSON.stringify(initialFormation)) return null;
    return { name: name.value, formation, scrollTop: inGuides ? editorScroll : roster.scrollTop };
  };
}
