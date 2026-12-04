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

function createDouyinVerificationPanel(post, trigger, openFrameStream) {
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
  const frameInterval = 150;
  const idleFrameInterval = 850;
  const frameInteractionWindow = 1500;
  const requestSignal = (active, timeout = 6500) => AbortSignal.any([active.controller.signal, AbortSignal.timeout(timeout)]);
  let viewer, qrProgress;

  const isOpen = active => viewer === active && dialog.open && dialog.isConnected;

  function paintNotice(active) {
    const message = active.inputError || active.frameError || (active.key
      ? (active.manualViewKey ? '可在抖音页面继续扫码登录。' : '点击或拖动抖音页面完成验证。')
      : performance.now() - active.waitStartedAt >= 6000
        ? '尚未收到抖音验证画面，正在重试。可返回扫码后重新打开验证。'
        : '正在等待抖音验证页面…');
    const hint = qrProgress ? message + ' ' + qrProgress : message;
    if (notice.textContent !== hint) notice.textContent = hint;
  }

  function releasePointer(active) {
    const pointer = active.pointer;
    active.pointer = null;
    if (pointer != null && image.hasPointerCapture(pointer)) image.releasePointerCapture(pointer);
  }

  function clearImage(active) {
    if (active.frameUrl) URL.revokeObjectURL(active.frameUrl);
    active.frameUrl = null;
    image.hidden = true;
    image.removeAttribute('src');
  }

  function clearTarget(active) {
    active.revision++;
    if (active.key) active.waitStartedAt = performance.now();
    active.key = active.frameId = null;
    active.input.length = 0;
    releasePointer(active);
    clearImage(active);
  }

  function scheduleInput(active, wait) {
    if (!isOpen(active) || !active.key || active.sending || !active.input.length) return;
    if (wait && active.inputTimer != null) return;
    clearTimeout(active.inputTimer);
    active.inputTimer = null;
    if (!wait) void sendInput(active);
    else active.inputTimer = setTimeout(() => {
      active.inputTimer = null;
      void sendInput(active);
    },wait);
  }

  function enqueue(event) {
    const active = viewer;
    if (!active?.key || image.hidden) return false;
    if (event.type === 'move' && active.input.at(-1)?.type === 'move') {
      active.input[active.input.length-1] = event;
    } else {
      // Give a pressed pointer room for its eventual up or release.
      const terminal = event.type === 'up' || event.type === 'release';
      if (active.input.length + active.sending >= (terminal ? 72 : 71)) return false;
      active.input.push(event);
    }
    if (event.type !== 'release') active.lastInputAt = performance.now();
    scheduleInput(active,event.type === 'move' ? 16 : 0);
    return true;
  }

  function point(event,type) {
    const bounds = image.getBoundingClientRect();
    if (!bounds.width || !bounds.height || !viewer) return false;
    const coordinate = (p,start,length,size) => Math.max(0,Math.min(size-1,Math.floor((p-start)*size/length)));
    return enqueue({ type, x:coordinate(event.clientX,bounds.left,bounds.width,viewer.width),
      y:coordinate(event.clientY,bounds.top,bounds.height,viewer.height) });
  }
  image.onpointerdown = event => {
    if (!viewer?.key || viewer.pointer != null || event.button !== 0) return;
    if (!point(event,'down')) return;
    event.preventDefault();
    image.focus({ preventScroll:true });
    image.setPointerCapture(event.pointerId);
    viewer.pointer = event.pointerId;
  };
  image.onpointermove = event => { if (viewer?.pointer === event.pointerId) point(event,'move'); };
  image.onpointerup = event => {
    if (viewer?.pointer !== event.pointerId) return;
    if (!point(event,'up')) enqueue({ type:'release' });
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

  async function sendInput(active) {
    if (!isOpen(active) || !active.key || active.sending || !active.input.length) return;
    const { key,revision } = active;
    const input = active.input.splice(0,24);
    active.sending = input.length;
    let wait = 0;
    try {
      const result = await post('verification',{
        id:active.id,viewerId:active.viewerId,manualViewKey:active.manualViewKey,key,input,frame:false,
      },{ quiet:true, signal:requestSignal(active) });
      if (!isOpen(active) || active.revision !== revision) return;
      if (!result.active) clearTarget(active);
      else if (result.busy) {
        active.input.unshift(...input);
        wait = 45;
      } else if (input.some(event => event.type !== 'release')) {
        active.inputError = '';
        if (active.frameTimer != null && !active.frameFailures)
          scheduleFrame(active,Math.max(0,frameInterval-(performance.now()-active.frameStarted)));
      }
      paintNotice(active);
    } catch (error) {
      if (isOpen(active) && active.revision === revision && !active.controller.signal.aborted) {
        active.inputError = error.name === 'TimeoutError' ? '验证操作响应超时，请等待画面更新后重试。' : error.message;
        const release = active.pointer != null || input.some(event => ['down','move','up'].includes(event.type));
        active.input.length = 0;
        releasePointer(active);
        if (release) active.input.push({ type:'release' });
        paintNotice(active);
      }
    } finally {
      active.sending = 0;
      scheduleInput(active,wait);
    }
  }

  function scheduleFrame(active, wait) {
    clearTimeout(active.frameTimer);
    active.frameTimer = null;
    if (isOpen(active) && !document.hidden && !active.viewerClosed && !active.refreshing && !active.stream)
      active.frameTimer = setTimeout(() => refresh(active),wait);
  }

  async function displayFrame(active, result) {
    if (result.viewerClosed) {
      clearTarget(active);
      active.viewerClosed = true;
      active.inputError = '';
      active.frameError = '当前验证窗口已断开，请返回扫码后重新打开验证。';
      paintNotice(active);
      return;
    }
    if (result.framePending) {
      clearTarget(active);
      active.frameError = '抖音验证画面暂未就绪，正在重试。';
      active.frameFailures++;
      paintNotice(active);
      return;
    }
    if (!result.active) clearTarget(active);
    else if (result.frame) {
      const binary = result.frame instanceof Uint8Array;
      if (typeof result.key !== 'string' || !result.key ||
          !Number.isSafeInteger(result.width) || result.width <= 0 ||
          !Number.isSafeInteger(result.height) || result.height <= 0 ||
          !binary && !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(result.frame))
        throw Error('抖音验证画面格式无效。');
      const changed = active.key !== result.key;
      if (changed) clearTarget(active);
      const revision = active.revision;
      const oldUrl = active.frameUrl;
      active.frameUrl = binary ? URL.createObjectURL(new Blob([result.frame],{type:'image/jpeg'})) : null;
      const src = active.frameUrl ?? result.frame;
      if (image.getAttribute('src') !== src) image.src = src;
      if (oldUrl) URL.revokeObjectURL(oldUrl);
      if (changed && image.decode) await image.decode();
      if (!isOpen(active) || active.revision !== revision) return;
      active.key = result.key;
      active.width = result.width;
      active.height = result.height;
      active.frameId = Number.isSafeInteger(result.frameId) && result.frameId > 0 ? result.frameId : null;
      if (changed) active.inputError = '';
      image.hidden = false;
    }
    active.frameError = '';
    active.frameFailures = 0;
    paintNotice(active);
  }

  async function refresh(active) {
    if (!isOpen(active) || document.hidden || active.viewerClosed || active.refreshing) return;
    active.frameTimer = null;
    active.refreshing = true;
    const revision = active.revision;
    const started = active.frameStarted = performance.now();
    try {
      const result = await post('verification',{
        id:active.id,viewerId:active.viewerId,manualViewKey:active.manualViewKey,key:active.key,input:[],frame:true,frameId:active.frameId,
      },{ quiet:true, signal:requestSignal(active,8500) });
      if (!isOpen(active) || active.revision !== revision) return;
      await displayFrame(active,result);
    } catch (error) {
      if (isOpen(active) && active.revision === revision && !active.controller.signal.aborted) {
        active.frameError = error.name === 'TimeoutError' ? '验证画面加载超时，正在重试。' : error.message;
        active.frameFailures++;
        paintNotice(active);
      }
    } finally {
      active.refreshing = false;
      const interacting = active.pointer != null || active.sending || performance.now()-active.lastInputAt < frameInteractionWindow;
      const interval = interacting ? frameInterval : idleFrameInterval;
      const wait = active.frameFailures ? Math.min(1600,200 * 2 ** Math.min(3,active.frameFailures))
        : Math.max(45,interval-(performance.now()-started));
      scheduleFrame(active,wait);
    }
  }

  async function readFrameStream(active, signal, onPacket) {
    const response = await openFrameStream({id:active.id,viewerId:active.viewerId,manualViewKey:active.manualViewKey},signal);
    if (!response.ok || !response.body || response.headers.get('content-type') !== 'application/vnd.cw.verification-frames')
      throw Error('二进制验证画面暂不可用');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let remainder = new Uint8Array(0);
    try {
      while (isOpen(active) && !signal.aborted && !active.viewerClosed) {
        const { done, value } = await reader.read();
        if (done) return;
        const data = remainder.length ? new Uint8Array(remainder.length + value.length) : value;
        if (remainder.length) {
          data.set(remainder);
          data.set(value,remainder.length);
        }
        const header = new DataView(data.buffer,data.byteOffset,data.byteLength);
        let offset = 0, latest;
        while (data.length - offset >= 8) {
          const metaLength = header.getUint32(offset);
          const frameLength = header.getUint32(offset+4);
          if (!metaLength || metaLength > 4096 || frameLength > 2_000_000) throw Error('验证画面数据格式无效');
          const start = offset + 8 + metaLength, end = start + frameLength;
          if (end > data.length) break;
          const metadata = JSON.parse(decoder.decode(data.subarray(offset+8,start)));
          if (!metadata || typeof metadata.active !== 'boolean') throw Error('验证画面状态无效');
          if (frameLength || !metadata.active || metadata.framePending || metadata.viewerClosed)
            latest = { ...metadata, frame:frameLength ? data.subarray(start,end) : undefined };
          offset = end;
        }
        remainder = data.slice(offset);
        if (offset && isOpen(active) && !signal.aborted) {
          onPacket();
          if (latest) await displayFrame(active,latest);
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }

  function startFrameFeed(active) {
    if (!isOpen(active) || document.hidden || active.viewerClosed || active.stream) return;
    if (!openFrameStream || active.usePolling) { scheduleFrame(active,0); return; }
    const stream = active.stream = new AbortController();
    const signal = AbortSignal.any([stream.signal,active.controller.signal]);
    const onTimeout = () => {
      active.usePolling = true;
      stream.abort();
    };
    let deadline = setTimeout(onTimeout,10000);
    void readFrameStream(active,signal,() => {
      clearTimeout(deadline);
      deadline = setTimeout(onTimeout,15000);
    }).catch(() => {}).finally(() => {
      clearTimeout(deadline);
      active.stream = null;
      if (!signal.aborted) active.usePolling = true;
      stream.abort();
      startFrameFeed(active);
    });
  }

  function dispose(notify = true) {
    const active = viewer;
    viewer = null;
    if (!active) return;
    active.controller.abort();
    clearTimeout(active.frameTimer);
    clearTimeout(active.inputTimer);
    releasePointer(active);
    clearImage(active);
    if (!notify) return;
    void post('verification',{
      id:active.id,viewerId:active.viewerId,manualViewKey:active.manualViewKey,key:active.key ?? undefined,
      input:active.key ? [{ type:'release' }] : [],frame:false,viewClosed:true,
    },{ quiet:true }).catch(() => {});
  }
  dialog.addEventListener('close',() => { if (!dialog.open) dispose(); });
  document.addEventListener('visibilitychange',() => {
    const active = viewer;
    if (!active || !isOpen(active)) return;
    if (document.hidden && active.pointer != null) {
      releasePointer(active);
      enqueue({type:'release'});
    }
    if (document.hidden) active.stream?.abort();
    else startFrameFeed(active);
  });
  return {
    open(id, manualViewKey) {
      if (dialog.open) return;
      dispose();
      const viewerId = Array.from(crypto.getRandomValues(new Uint8Array(8)),n=>n.toString(16).padStart(2,'0')).join('');
      viewer = { id, viewerId, manualViewKey, key:null, frameId:null, pointer:null, input:[], sending:0, revision:0, lastInputAt:-Infinity,
        inputError:'', frameError:'', frameFailures:0, waitStartedAt:performance.now(), controller:new AbortController() };
      notice.textContent = manualViewKey ? '正在加载抖音页面…' : '正在加载抖音验证页面…';
      image.hidden = true;
      dialog.showModal();
      startFrameFeed(viewer);
    },
    update(state,busy) {
      if (dialog.open && (busy || state.id !== viewer?.id || state.phase !== 'verifying' || state.qrImage
        || (state.manualViewKey ?? null) !== viewer?.manualViewKey)) dialog.close();
      qrProgress = state.qrProgress;
      if (dialog.open && viewer) paintNotice(viewer);
    },
    closeOnPageExit() {
      dispose(false);
      if (dialog.open) dialog.close();
    },
  };
}

function createScanLoginUi(source, label) {
  const root = '/api/accounts/' + source + '-login';
  const usesBrowser = source === 'alipay' || source === 'douyin';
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
  let pollFailures = 0, scanRequestId;
  const selectedRoles = new Set();
  const selectedDevices = new Set();
  let roleListKey = '';
  const post = (action, payload = {}, { quiet = false, signal } = {}) => call(root + '/' + action, {
    method:'POST', signal, body:JSON.stringify({ ...payload, confirm:true }),
  },{ quiet });
  const statusUrl = id => root + '/status?id=' + encodeURIComponent(id)
    + (scanRequestId ? '&scanRequestId=' + scanRequestId : '');
  const needsBrowserVerification = () => state.phase === 'verifying' && state.needsBrowserVerification === true;
  let inlineTrigger, verificationPanel, openedVerificationId;
  if (source === 'douyin') {
    const serverTrigger = node('open-verification');
    inlineTrigger = serverTrigger.cloneNode(false);
    inlineTrigger.id = 'douyin-open-inline-verification';
    inlineTrigger.removeAttribute('aria-describedby');
    inlineTrigger.textContent = '在控制台验证';
    serverTrigger.before(inlineTrigger);
    serverTrigger.textContent = '打开服务器验证窗口';
    const openFrameStream = (payload, signal) => {
      const headers = { 'content-type':'application/json' };
      const version = document.querySelector('meta[name="cw-console-version"]')?.content;
      if (version) headers['x-cw-console-version'] = version;
      return fetch(root + '/verification/frames',{method:'POST',headers,signal,body:JSON.stringify({...payload,confirm:true})});
    };
    verificationPanel = createDouyinVerificationPanel(post,inlineTrigger,openFrameStream);
    inlineTrigger.onclick = () => {
      if (state.inlineVerification && !busy && state.expiresAt > Date.now()) {
        openedVerificationId = state.id;
        verificationPanel.open(state.id,state.manualViewKey ?? null);
      }
    };
  }

  function paint() {
    const ready = state.phase === 'captured';
    const roles = ready ? state.roles ?? [] : [];
    const key = JSON.stringify([state.id, roles.map(role => role.id)]);
    if (roleListKey !== key && roles.length === 1) selectedRoles.add(roles[0].id);
    roleListKey = key;
    const hint = node('hint');
    const qrHint = source === 'douyin' ? state.qrProgress : null;
    const waitingForQr = qrHint && ['starting','verifying'].includes(state.phase);
    const phaseHint = state.error || state.roleError || state.message || state.verification ||
      (ready && !roles.length ? '这个' + label + '账号暂无可保存的游戏角色。' : waitingForQr ? null : messages[state.phase]);
    hint.textContent = [phaseHint,qrHint].filter(Boolean).join(' ');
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
      inlineTrigger.textContent = state.manualViewKey ? '打开抖音画面' : '在控制台验证';
      node('open-verification').hidden = !server;
      node('open-verification-help').hidden = !server;
      inlineTrigger.disabled = node('open-verification').disabled = busy || state.expiresAt <= Date.now();
      verificationPanel.update(state,busy);
      if (state.phase !== 'verifying') openedVerificationId = null;
      if (inline && !state.manualViewKey && openedVerificationId !== state.id && !document.hidden && node('start').getClientRects().length)
        inlineTrigger.click();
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
    const polling = ['starting','waiting','scanned','verifying','authorizing','reading-roles'].includes(phase)
      || phase === 'devices' && Boolean(scanRequestId);
    if ((phase === 'captured' || phase === 'devices' || retryStatus && polling) && Number.isFinite(expiresAt)) {
      expiryTimer = setTimeout(() => {
        if (token !== generation) return;
        ++generation;
        clearSchedule();
        state = { id, phase:'expired', qrProgress:state.qrProgress };
        paint();
      }, Math.max(0, expiresAt - Date.now()));
    }
    if (!polling) return;
    timer = setTimeout(async () => {
      if (token !== generation) return;
      try {
        const result = await call(statusUrl(id), undefined, { quiet:retryStatus });
        if (token !== generation) return;
        pollFailures = 0;
        if (phase === 'devices' && result.phase === 'devices') { schedule(token); return; }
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
    try {
      const next = await work(token);
      if (token === generation) state = next;
    } catch (error) {
      if (token === generation) state = { ...state, error:error.message };
    }
    finally {
      if (token === generation) {
        busy = false;
        paint();
        schedule(token);
      }
    }
  }

  async function cancelCurrent() {
    if (!state.id || state.phase === 'expired') return;
    const cancelling = scanRequestId;
    try { await post('cancel', { id:state.id }); }
    catch (error) { if (!/不存在|已过期|已失效/.test(error.message)) throw error; }
    if (scanRequestId === cancelling) scanRequestId = undefined;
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
    return change(async token => {
      await cancelCurrent();
      if (token !== generation) return state;
      pollFailures = 0;
      state = { phase:'starting' };
      paint();
      if (usesBrowser) {
        scanRequestId = Array.from(crypto.getRandomValues(new Uint32Array(4)), word => word.toString(16).padStart(8, '0')).join('');
        payload = { ...payload, scanRequestId };
      }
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
  if (usesBrowser) {
    window.addEventListener('pagehide', () => {
      if (!busy && !scanRequestId) return;
      const ownsBrowser = !['captured','reading-roles','saved','cancelled','expired'].includes(state.phase);
      if (ownsBrowser && scanRequestId) window.systemAuth.postOnPageExit(root + '/cancel', { scanRequestId });
      verificationPanel?.closeOnPageExit();
      scanRequestId = undefined;
      ++generation;
      clearSchedule();
      busy = false;
      if (ownsBrowser) state = { phase:'cancelled' };
    });
    window.addEventListener('pageshow', event => {
      if (!event.persisted) return;
      paint();
      schedule(generation);
    });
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
          try { status = await call(statusUrl(id), undefined, { quiet:true }); }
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
