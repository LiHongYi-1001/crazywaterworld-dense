function loginRoleTitle(role) {
  const world = role.merged ? role.world + ' → ' + role.currentWorld : role.currentWorld || role.world;
  return [role.nickname, world, role.level == null ? '' : role.level + ' 级',
    role.power == null ? '' : '战力 ' + fmt(role.power), role.account].filter(Boolean).join(' · ');
}

function paintLoginRoles(root, roles, selected, disabled, onChange, title = loginRoleTitle) {
  const available = new Set(roles.map(role => role.id));
  for (const id of selected) if (!available.has(id)) selected.delete(id);
  root.replaceChildren(...roles.map(role => {
    const label = el('label','config-option login-role-option');
    const input = el('input');
    input.type = 'checkbox';
    input.disabled = disabled;
    input.checked = selected.has(role.id);
    input.onchange = () => {
      if (input.checked) selected.add(role.id);
      else selected.delete(role.id);
      onChange();
    };
    label.append(input, el('span','',title(role)));
    return label;
  }));
  onChange();
}

function loginRolePayload(roles) {
  return roles.length === 1 ? { role:roles[0].id } : { roles:roles.map(role => role.id) };
}

function createDouyinVerificationPanel(post, trigger) {
  const dialog = el('dialog','douyin-verification-dialog');
  const heading = el('strong','','抖音安全验证');
  heading.id = 'douyin-inline-verification-title';
  dialog.setAttribute('aria-labelledby',heading.id);
  const close = trigger.cloneNode(false);
  close.removeAttribute('id');
  close.textContent = '返回扫码';
  close.onclick = () => dialog.close();
  const bar = el('div','bar');
  bar.append(heading,close);
  const notice = el('p','dim');
  notice.setAttribute('role','status');
  const image = el('img');
  image.alt = '抖音官方验证页面';
  image.tabIndex = 0;
  image.draggable = false;
  dialog.append(bar,notice,image);
  document.body.append(dialog);
  const allowedKeys = new Set(['Tab','Enter','Backspace','Delete','ArrowLeft','ArrowRight','ArrowUp','ArrowDown']);
  let viewer;

  function enqueue(event) {
    if (!viewer?.key || image.hidden) return;
    if (viewer.input.length >= 72) {
      if (event.type !== 'up' && event.type !== 'release') return;
      viewer.input.length = 0;
    }
    viewer.input.push(event);
  }
  function point(event,type) {
    const bounds = image.getBoundingClientRect();
    if (!bounds.width || !bounds.height || !viewer) return;
    const coordinate = (p,start,length,size) => Math.max(0,Math.min(size-1,Math.floor((p-start)*size/length)));
    enqueue({ type, x:coordinate(event.clientX,bounds.left,bounds.width,viewer.width),
      y:coordinate(event.clientY,bounds.top,bounds.height,viewer.height) });
  }
  image.onpointerdown = event => {
    if (!viewer?.key || viewer.pointer != null || event.button !== 0) return;
    event.preventDefault();
    image.focus();
    image.setPointerCapture(event.pointerId);
    viewer.pointer = event.pointerId;
    point(event,'down');
  };
  image.onpointermove = event => { if (viewer?.pointer === event.pointerId) point(event,'move'); };
  image.onpointerup = event => {
    if (viewer?.pointer !== event.pointerId) return;
    point(event,'up');
    viewer.pointer = null;
  };
  image.onpointercancel = image.onlostpointercapture = event => {
    if (viewer?.pointer !== event.pointerId) return;
    viewer.pointer = null;
    enqueue({ type:'release' });
  };
  image.addEventListener('wheel',event => {
    if (!viewer?.key) return;
    event.preventDefault();
    enqueue({ type:'wheel', amount:Math.max(-512,Math.min(512,Math.round(event.deltaY))) });
  },{ passive:false });
  image.onkeydown = event => {
    if (!viewer?.key || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (allowedKeys.has(event.key)) enqueue({ type:'key', key:event.key });
    else if ([...event.key].length === 1 && !/[\x00-\x1f\x7f]/.test(event.key)) enqueue({ type:'text', text:event.key });
    else return;
    event.preventDefault();
  };

  async function refresh(active) {
    if (viewer !== active || !dialog.open || !dialog.isConnected) return;
    const input = active.input.splice(0,24);
    try {
      const result = await post('verification',{ id:active.id, key:active.key, input },{ quiet:true, signal:active.controller.signal });
      if (viewer !== active || !dialog.open) return;
      if (result.busy) active.input.unshift(...input);
      if (!result.active) {
        active.key = null;
        active.input.length = 0;
        active.pointer = null;
        image.hidden = true;
        image.removeAttribute('src');
        notice.textContent = '正在等待抖音验证页面…';
      } else if (result.frame && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(result.frame)) {
        if (active.key !== result.key) {
          active.input.length = 0;
          active.pointer = null;
        }
        active.key = result.key;
        active.width = result.width;
        active.height = result.height;
        if (image.getAttribute('src') !== result.frame) image.src = result.frame;
        image.hidden = false;
        notice.textContent = '点击或拖动抖音页面完成验证。';
      }
    } catch (error) {
      if (viewer === active && !active.controller.signal.aborted) notice.textContent = error.message;
    }
    if (viewer === active && dialog.open) active.timer = setTimeout(() => refresh(active),active.input.length ? 30 : 220);
  }

  function dispose() {
    const active = viewer;
    viewer = null;
    if (!active) return;
    active.controller.abort();
    clearTimeout(active.timer);
    image.hidden = true;
    image.removeAttribute('src');
    if (active.key) void post('verification',{ id:active.id, key:active.key, input:[{ type:'release' }] },{ quiet:true }).catch(() => {});
  }
  dialog.addEventListener('close',() => { if (!dialog.open) dispose(); });
  return {
    open(id) {
      if (dialog.open) return;
      dispose();
      viewer = { id, key:null, pointer:null, input:[], controller:new AbortController() };
      notice.textContent = '正在加载抖音验证页面…';
      image.hidden = true;
      dialog.showModal();
      void refresh(viewer);
    },
    update(state,busy) {
      if (dialog.open && (busy || state.id !== viewer?.id || state.phase !== 'verifying' || state.qrImage)) dialog.close();
    },
  };
}

function createScanLoginUi(source, label) {
  const root = '/api/accounts/' + source + '-login';
  const retryStatus = source !== 'alipay';
  const node = suffix => $(source + '-' + suffix);
  const messages = {
    idle:source === 'douyin' ? '使用对应的抖音账号扫码，读取角色可能使同账号的游戏客户端下线。' : '扫码后选择要保存的区服角色。',
    starting:'正在生成二维码…',
    waiting:'请用' + label + '扫一扫，并在手机上确认登录。',
    scanned:'已扫码，请在手机上确认登录。',
    verifying:'请按提示完成官方验证。',
    authorizing:'扫码已确认，正在进入游戏…',
    devices:'登录设备数量已达上限，请勾选确认不用的旧设备。',
    'reading-roles':'正在读取区服和角色…',
    captured:'核对区服和角色后保存。',
    expired:'扫码结果已过期，请刷新二维码。',
    cancelled:'已取消扫码。',
    error:'扫码登录失败，请刷新二维码重试。',
  };
  let state = { phase:'idle' }, busy = false, generation = 0, timer, expiryTimer;
  let pollFailures = 0;
  const selectedRoles = new Set();
  const selectedDevices = new Set();
  let roleListKey = '';
  const post = (action, payload = {}, { quiet = false, signal } = {}) => call(root + '/' + action, {
    method:'POST', signal, body:JSON.stringify({ ...payload, confirm:true }),
  },{ quiet });
  const needsBrowserVerification = () => state.phase === 'verifying' && state.needsBrowserVerification === true;
  let inlineTrigger, verificationPanel;
  if (source === 'douyin') {
    const serverTrigger = node('open-verification');
    inlineTrigger = serverTrigger.cloneNode(false);
    inlineTrigger.id = 'douyin-open-inline-verification';
    inlineTrigger.removeAttribute('aria-describedby');
    inlineTrigger.textContent = '在控制台验证';
    serverTrigger.before(inlineTrigger);
    serverTrigger.textContent = '打开服务器验证窗口';
    verificationPanel = createDouyinVerificationPanel(post,inlineTrigger);
    inlineTrigger.onclick = () => {
      if (state.inlineVerification && !busy && state.expiresAt > Date.now()) verificationPanel.open(state.id);
    };
  }

  function paint() {
    const ready = state.phase === 'captured';
    const roles = ready ? state.roles ?? [] : [];
    const key = JSON.stringify([state.id, roles.map(role => role.id)]);
    if (roleListKey !== key && roles.length === 1) selectedRoles.add(roles[0].id);
    roleListKey = key;
    const hint = node('hint');
    hint.textContent = state.error || state.roleError || state.message || state.verification ||
      (ready && !roles.length ? '这个' + label + '账号暂无可保存的游戏角色。' : messages[state.phase]);
    hint.className = state.error || state.roleError ? 'warn' : 'dim';
    const image = node('qr');
    image.hidden = !['waiting','scanned','verifying'].includes(state.phase)
      || !/^data:image\/(?:png|jpeg|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(state.qrImage ?? '');
    if (image.hidden) image.removeAttribute('src');
    else if (image.getAttribute('src') !== state.qrImage) image.src = state.qrImage;
    node('start').textContent = state.id ? '刷新二维码' : '生成二维码';
    node('start').disabled = busy;
    node('cancel').hidden = !state.id;
    node('cancel').disabled = busy;
    node('roles').hidden = !roles.length;
    node('actions').hidden = !ready;
    node('save').hidden = !roles.length;
    node('retry').hidden = !ready || roles.length > 0 && !state.roleError;
    node('retry').disabled = busy || state.expiresAt <= Date.now();
    paintLoginRoles(node('role'), roles, selectedRoles, busy, () => {
      node('save').disabled = !selectedRoles.size || busy || !!state.roleError || state.expiresAt <= Date.now();
    });
    if (source === 'douyin') {
      const inline = state.phase === 'verifying' && state.inlineVerification === true;
      const server = needsBrowserVerification();
      node('browser-verification').hidden = !inline && !server;
      inlineTrigger.hidden = !inline;
      node('open-verification').hidden = !server;
      node('open-verification-help').hidden = !server;
      inlineTrigger.disabled = node('open-verification').disabled = busy || state.expiresAt <= Date.now();
      verificationPanel.update(state,busy);
    }
    if (source === 'alipay') {
      const choosing = state.phase === 'devices';
      const devices = choosing ? state.devices ?? [] : [];
      node('devices').hidden = !choosing;
      paintLoginRoles(node('device-list'), devices, selectedDevices, busy, () => {
        node('remove-devices').disabled = !selectedDevices.size || busy || state.expiresAt <= Date.now();
      }, device => [device.label, device.detail].filter(Boolean).join(' · '));
    }
  }

  function clearSchedule() {
    clearTimeout(timer);
    clearTimeout(expiryTimer);
  }

  function schedule(token) {
    if (token !== generation) return;
    clearSchedule();
    const { id, phase, expiresAt } = state;
    if (!id) return;
    const polling = ['starting','waiting','scanned','verifying','authorizing','reading-roles'].includes(phase);
    if ((phase === 'captured' || phase === 'devices' || retryStatus && polling) && Number.isFinite(expiresAt)) {
      expiryTimer = setTimeout(() => {
        if (token !== generation) return;
        ++generation;
        clearSchedule();
        state = { id, phase:'expired' };
        paint();
      }, Math.max(0, expiresAt - Date.now()));
    }
    if (!polling) return;
    timer = setTimeout(async () => {
      if (token !== generation) return;
      try {
        const result = await call(root + '/status?id=' + encodeURIComponent(id), undefined, { quiet:retryStatus });
        if (token !== generation) return;
        pollFailures = 0;
        state = result;
      } catch (error) {
        if (token !== generation) return;
        if (retryStatus && ++pollFailures < 3) {
          state = { ...state, error:'扫码状态暂时无法读取，正在重试…' };
        } else {
          state = { id, phase:'error', error:retryStatus ? '连续三次读取扫码状态失败，请刷新二维码。' : error.message };
        }
      }
      paint();
      schedule(token);
    }, 1500);
  }

  async function change(work) {
    if (busy) return;
    busy = true;
    const token = ++generation;
    clearSchedule();
    paint();
    try { state = await work(); }
    catch (error) { state = { ...state, error:error.message }; }
    finally {
      busy = false;
      paint();
      schedule(token);
    }
  }

  async function cancelCurrent() {
    if (!state.id || state.phase === 'expired') return;
    try { await post('cancel', { id:state.id }); }
    catch (error) { if (!/不存在|已过期|已失效/.test(error.message)) throw error; }
  }

  async function reset() {
    if (busy) throw Error('登录请求正在处理，请稍候。');
    busy = true;
    const token = ++generation;
    clearSchedule();
    paint();
    try { await cancelCurrent(); state = { phase:'idle' }; }
    finally { busy = false; paint(); schedule(token); }
  }

  function startScan(payload) {
    return change(async () => {
      await cancelCurrent();
      pollFailures = 0;
      state = { phase:'starting' };
      paint();
      return post('start', payload);
    });
  }

  node('start').onclick = () => startScan();
  node('cancel').onclick = () => change(async () => {
    await cancelCurrent();
    return { phase:'cancelled' };
  });
  node('retry').onclick = () => change(() => post('roles', { id:state.id }));
  if (source === 'douyin') {
    node('open-verification').onclick = () => {
      if (!needsBrowserVerification() || state.expiresAt <= Date.now()) return;
      return startScan({ showBrowser:true });
    };
  }
  if (source === 'alipay') {
    node('remove-devices').onclick = () => {
      if (busy || state.phase !== 'devices' || state.expiresAt <= Date.now() || !selectedDevices.size) return;
      const { id } = state;
      const deviceIds = [...selectedDevices];
      return change(async () => {
        try { return await post('devices', { id, deviceIds }); }
        catch (error) {
          let status;
          try { status = await call(root + '/status?id=' + encodeURIComponent(id), undefined, { quiet:true }); }
          catch { return { id, phase:'error', error:'无法确认设备处理结果，请刷新二维码核对。' }; }
          return status.phase === 'devices' ? { ...status, error:error.message } : status;
        }
      });
    };
  }
  node('save').onclick = () => {
    if (busy || state.phase !== 'captured' || state.expiresAt <= Date.now()) return;
    const selectedState = state;
    const roles = selectedState.roles.filter(row => selectedRoles.has(row.id));
    if (!roles.length || !configMayChangeAccount(null)) return;
    const body = roles.map(role => el('p', '', loginRoleTitle(role)));
    if (selectedState.existing) body.push(el('p', 'dim', '更新凭证后可能需要重新连接。'));
    openConfirm('保存所选' + label + '角色', body, () => change(async () => {
      if (state !== selectedState || selectedState.expiresAt <= Date.now()) return { id:selectedState.id, phase:'expired' };
      const previous = current;
      const { account, accounts: saved } = await post('save', { id:selectedState.id, ...loginRolePayload(roles) });
      if (current === previous) {
        if (!account.status?.connected) disconnected.add(account.id);
        current = account.id;
        updateAccountStatus(current, account.status);
        configAccountChanged();
        giftAccountChanged();
        snapAccountChanged();
      }
      const message = saved?.length > 1 ? '已保存 ' + saved.length + ' 个角色。'
        : '已保存 ' + account.title + '。可在顶栏连接。';
      try { await loadAccounts(true); renderAccounts(); }
      catch { return { phase:'saved', message:'角色已保存，刷新页面后可在账号列表查看。' }; }
      return { phase:'saved', message };
    }));
  };
  return { reset, get busy() { return busy; } };
}

const alipayScan = createScanLoginUi('alipay', '支付宝');
const douyinScan = createScanLoginUi('douyin', '抖音');
const wechatScan = createScanLoginUi('wechat', '微信');
