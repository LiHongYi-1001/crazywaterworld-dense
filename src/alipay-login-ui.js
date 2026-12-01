function loginRoleTitle(role) {
  const world = role.merged ? role.world + ' → ' + role.currentWorld : role.currentWorld || role.world;
  return [role.nickname, world, role.level == null ? '' : role.level + ' 级',
    role.power == null ? '' : '战力 ' + fmt(role.power), role.account].filter(Boolean).join(' · ');
}

function paintLoginRoles(root, roles, selected, disabled, onChange) {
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
    label.append(input, el('span','',loginRoleTitle(role)));
    return label;
  }));
  onChange();
}

function loginRolePayload(roles) {
  return roles.length === 1 ? { role:roles[0].id } : { roles:roles.map(role => role.id) };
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
    'reading-roles':'正在读取区服和角色…',
    captured:'核对区服和角色后保存。',
    expired:'扫码结果已过期，请刷新二维码。',
    cancelled:'已取消扫码。',
    error:'扫码登录失败，请刷新二维码重试。',
  };
  let state = { phase:'idle' }, busy = false, generation = 0, timer, expiryTimer;
  let pollFailures = 0;
  const selectedRoles = new Set();
  let roleListKey = '';
  const post = (action, payload = {}) => call(root + '/' + action, { method:'POST', body:JSON.stringify({ ...payload, confirm:true }) });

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
    if (phase === 'captured' || retryStatus && polling && Number.isFinite(expiresAt)) {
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

  node('start').onclick = () => change(async () => {
    await cancelCurrent();
    pollFailures = 0;
    state = { phase:'starting' };
    paint();
    return post('start');
  });
  node('cancel').onclick = () => change(async () => {
    await cancelCurrent();
    return { phase:'cancelled' };
  });
  node('retry').onclick = () => change(() => post('roles', { id:state.id }));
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
