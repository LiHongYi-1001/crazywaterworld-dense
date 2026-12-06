// Loaded into the console page alongside its shared account, table and log helpers.
const progressionViews = [
  { id:'guild-tech',tab:'guild',path:'/api/guild/tech',render:renderGuildTech },
  { id:'guild-ship',tab:'guild',hub:'guild-ship',path:'/api/guild/ship',render:renderGuildShip },
  { id:'snowball',tab:'snowball',path:'/api/snowball',render:renderSnowball },
  { id: 'trial', tab: 'stages', path: '/api/trials', render: renderTrialProgress },
  { id: 'world-boss', tab: 'stages', path: '/api/world-boss', render: renderWorldBossChallenge },
  { id: 'hero-raid', tab: 'stages', hub:'hero-raid-auto', path: '/api/hero-raid', render: renderHeroRaidProgress },
  { id: 'equipment', tab: 'heroes', path: '/api/hero-details', render: renderEquipment },
  { id: 'guild', tab: 'guild', path: '/api/guild?section=aid', render: renderGuild },
];
const pendingProgression = new Set();
const trialFailureOptions = new Map();
const viewVersions = new Map();
let trialTaskVersion = 0;
function progressionHost(view) {
  return (view.hub && activityHubContent(view.hub)) ||
    (!$('tab-'+view.tab).classList.contains('hidden') ? $(view.id+'-view') : null);
}
async function refreshProgression(only, { strict = false, interactive = false, queryApi = call } = {}) {
  const account=current;
  const views=progressionViews.filter(view=>!only || only===view.id);
  await Promise.all(views.map(async view=>{
    const box=progressionHost(view);
    if (!box) return;
    const version=(viewVersions.get(view.id)||0)+1;
    viewVersions.set(view.id,version);
    const valid=()=>version===viewVersions.get(view.id)&&account===current&&progressionHost(view)===box;
    const same=box.dataset.owner===account;
    if(!same||!account||snapshot.paused||disconnected.has(account)){
      clear(box);delete box.progressSnapshot;
      if(view.id==='guild'){
        clear($('guild-aid-view'));
        clear($('guild-welfare-action')).hidden=true;
      }
    }
    box.dataset.owner=account||'';
    if(!account||snapshot.paused||disconnected.has(account)){
      box.textContent=!account?'请先选择账号':snapshot.paused?'账号已暂停':'请先连接账号';return;
    }
    if(view.id==='guild'&&!$('guild-aid-view').childNodes.length)
      $('guild-aid-view').append(el('p','dim','正在读取成员求助…'));
    if(!box.childNodes.length)box.textContent='正在读取…';
    box.setAttribute('aria-busy','true');
    try {
      const data=await queryApi(view.id==='snowball' && interactive ? view.path+'?plan=1' : view.path);
      if(!valid())return;
      const signature=JSON.stringify(data);
      const readError=view.id==='guild'&&(data.aidError||data.myAidError);
      if(box.progressSnapshot===signature){
        if(view.id==='guild'&&data.state==='member') void $('guild-aid-view').guildAidPanel?.refreshPersonal();
        if(strict&&readError)throw Error('求助清单读取未完成：'+readError);
        return;
      }
      const keep=(view.id==='trial'||view.id==='hero-raid')&&[...box.children].some(item=>(item.trialControls||item.heroRaidControls)?.account===account);
      if(keep)view.render(box,data,account);
      else{
        const next=el('div');view.render(next,data,account,box === $('activity-hub-data'));
        if(view.id==='guild-tech'&&same){
          const oldGroups=[...box.querySelectorAll('.guild-tech-table')],newGroups=[...next.querySelectorAll('.guild-tech-table')];
          if(oldGroups.length&&oldGroups.length===newGroups.length&&oldGroups.every((g,i)=>g.dataset.techType===newGroups[i].dataset.techType)){
            for(const [i,group] of newGroups.entries()){
              const oldBody=oldGroups[i].querySelector('tbody'),rows=[...group.querySelectorAll('tbody tr')];
              rows.forEach((r,j)=>{const old=oldBody.rows[j];if(!old)oldBody.append(r);else if(old.outerHTML!==r.outerHTML||old.dataset.techState!==r.dataset.techState){const focused=old.contains(document.activeElement);old.replaceWith(r);if(focused)r.querySelector('button:enabled')?.focus({preventScroll:true});}});
              while(oldBody.rows.length>rows.length)oldBody.deleteRow(-1);
            }
            [...next.querySelectorAll(':scope > p')].forEach((p,i)=>{box.children[i].textContent=p.textContent;});
            box.progressSnapshot=signature;return;
          }
        }
        const focused=box.contains(document.activeElement)?document.activeElement.getAttribute('aria-label'):null;
        box.replaceChildren(...next.childNodes);
        if(focused)[...box.querySelectorAll('[aria-label]')].find(e=>e.getAttribute('aria-label')===focused)?.focus({preventScroll:true});
      }
      box.progressSnapshot=signature;
      if(strict&&readError)throw Error('求助清单读取未完成：'+readError);
    }catch(error){
      if(valid()){
        reportError(error,undefined,{notify:interactive});
        if(!box.progressSnapshot){
          box.textContent='读取失败，详情见运行日志';
          if(view.id==='guild')$('guild-aid-view').textContent=box.textContent;
        }
      }
      if(strict)throw error;
    }
    finally{if(valid())box.removeAttribute('aria-busy');}
  }));
}
async function refreshGuildShipView(interactive=false,queryApi=call){
  await refreshProgression('guild-ship',{interactive,queryApi});
  const mark=$('guild-ship-updated');
  if(mark)mark.textContent='已刷新 '+new Date().toLocaleTimeString('zh-CN',{hour12:false});
}
async function refreshSnowballView(queryApi=call){
  await refreshProgression('snowball',{interactive:true,queryApi});
  const mark=$('snowball-updated');
  if(mark)mark.textContent='已刷新 '+new Date().toLocaleTimeString('zh-CN',{hour12:false});
}
for(const id of ['trial','hero-raid','world-boss','guild','guild-tech'])$(id+'-refresh').onclick=()=>refreshProgression(id,{interactive:true,queryApi:manualRefreshCall});
$('world-boss-reports-open')?.addEventListener('click',openWorldBossReports);
$('guild-ship-refresh').onclick=()=>refreshGuildShipView(true,manualRefreshCall);
setInterval(()=>{if(!document.hidden&&(!$('tab-guild').classList.contains('hidden') || activityHubContent('guild-ship')))refreshGuildShipView();},60000);
$('snowball-refresh').onclick=()=>refreshSnowballView(manualRefreshCall);
async function snowballAction(path, payload, button, confirmText){
  if(current==null||snapshot.paused||disconnected.has(current))return;
  const account=current;
  const body=el('div');body.append(el('p','',confirmText));
  openConfirm('走江踏浪',[body],async()=>{
    if(current!==account||snapshot.paused||disconnected.has(account))throw Error('账号状态已变化，请刷新后再试');
    button.disabled=true;
    const mark=(kind,text)=>snowballLastStatuses.set(account,{kind,text,at:new Date().toLocaleTimeString('zh-CN',{hour12:false})});
    let result=null;
    try{result=await call(path,{method:'POST',body:JSON.stringify({...payload,confirm:true})});}
    catch(error){mark('ok','操作未完成：'+error.message);if(current===account)reportError(error);}
    finally{
      if(result){
        if(result.failed===true)mark('failed',result.label||'本局失败');
        else if(path.endsWith('/solve')){const reason=result.reason||result.error||'';mark(/失败/.test(reason)?'failed':(/结束/.test(reason)?'ended':'ok'),reason);}
        else if(result.ended)mark('ended',result.scoreGain?('+'+result.scoreGain+' 分'):'');
        else mark('ok',(result.label||'已执行')+(result.scoreGain?'（+'+result.scoreGain+' 分）':''));
      }
      button.disabled=false;
      if(current===account)await refreshSnowballView();
    }
  });
}
$('snowball-start').onclick=event=>snowballAction('/api/snowball/start',{multiplier:Number($('snowball-multiplier').value)||1},event.currentTarget,'将按倍率开新局并消耗打雪仗体力，确认继续？');
$('snowball-step').onclick=event=>snowballAction('/api/snowball/step',{},event.currentTarget,'将按求解建议执行一步，确认继续？');
$('snowball-solve').onclick=event=>snowballAction('/api/snowball/solve',{},event.currentTarget,'将自动求解当前棋局直到体力不足或棋局结束，确认继续？');
$('snowball-claim').onclick=event=>snowballAction('/api/snowball/claim',{},event.currentTarget,'将领取已达成的积分档奖励，确认继续？');

function progressionAction(label, path, payload, account, reason, extraPayload, iconTemplate) {
  const key = JSON.stringify([account, path, payload]);
  const button = iconTemplate ? component(iconTemplate) : smallButton(label);
  const setLabel = text => {
    if (iconTemplate) { button.setAttribute('aria-label', text); button.title = text; }
    else button.textContent = text;
  };
  setLabel(pendingProgression.has(key) ? '执行中…' : label);
  button.disabled = Boolean(reason) || pendingProgression.has(key);
  if (reason) button.title = reason;
  button.onclick = async () => {
    if (current !== account || snapshot.paused || disconnected.has(account) || button.disabled || pendingProgression.has(key)) return;
    pendingProgression.add(key);
    button.disabled = true;
    setLabel('执行中…');
    const techUpgrade=path==='/api/guild/tech/upgrade';
    let confirmedLevel = false;
    try {
      const result = await call(path, { method: 'POST', body: JSON.stringify({ ...payload, ...extraPayload?.(), confirm: true }) });
      if (techUpgrade && result.ok && result.level === payload.expectedLevel + 1 && account === current) {
        confirmedLevel = paintGuildTechReceipt(account,payload.techId,result.level);
      }
    } catch (error) { if (account === current) reportError(error); }
    finally {
      pendingProgression.delete(key);
      if (account === current) {
        const view=techUpgrade?'guild-tech':path.includes('/guild/')?'guild':path.includes('/equipment/')?'equipment':path.includes('/hero-raid/')?'hero-raid':'trial';
        if (path === '/api/guild/aid/claim') {
          button.textContent = '正在刷新领取状态…';
          delete $('guild-view').progressSnapshot;
        } else if (!techUpgrade) {
          button.disabled = Boolean(reason);
          setLabel(label);
        }
        await refreshProgression(view);
        if (techUpgrade && !confirmedLevel) { button.disabled=Boolean(reason); setLabel(label); }
      }
    }
  };
  return button;
}

function choice(bar, title, options) {
  const label = el('label', 'challenge-lineup-choice', title);
  const select = el('select');
  select.setAttribute('aria-label', title);
  for (const item of options) {
    const option = new Option(item.text, item.value);
    option.disabled = Boolean(item.disabled);
    select.add(option);
  }
  const first = options.find(item => !item.disabled);
  if (first) select.value = first.value;
  else select.disabled = true;
  label.appendChild(select);
  bar.appendChild(label);
  return select;
}

function renderTrialProgress(box, rows, account) {
  for (const row of rows) {
    const previous=[...box.children].find(item=>item.trialControls?.account===account&&item.trialControls.row.raidId===row.raidId);
    const item=previous||el('div','progression-row');
    const body = el('div');
    const heading=el('div','title-with-help');heading.append(el('strong','',row.name));
    const help=['次数指同一关连续失败多少次后停止自动挑战。','首轮免费、钻石和免广告扫荡分别计数。',row.sweepRewards?'扫荡掉落：'+row.sweepRewards:'',row.next?.rewards?'下一关奖励：'+row.next.rewards:''].filter(Boolean).join('\n');
    heading.append(makeHelpTip(row.name,help));body.append(heading);
    if (row.sweeps) {
      const state = row.sweeps, sweep = el('div','trial-sweep-row'), actions = el('div','trial-sweep-actions');
      const remaining = value => value == null ? '未同步' : value + '次';
      sweep.append(el('p','dim trial-counts','剩余 免费'+remaining(row.freeLeft)+' · 钻石'+remaining(state.normalLeft)+' · 免广告'+remaining(state.adLeft)), actions);
      for (const mode of ['paid','ad']) {
        const option = state[mode];
        const label = mode === 'paid' ? '钻石扫荡' + (option.cost > 0 ? ' · '+option.cost+'钻' : '') : '免广告扫荡';
        const shortLabel = mode === 'ad' ? '免广告' : option.cost > 0 ? option.cost + '钻扫荡' : label;
        const reason = row.task?.running ? '该副本正在连续推关，请先停止' : option.allowed ? '' : option.reason;
        const action = progressionAction(shortLabel, '/api/trials/sweep', { raidId:row.raidId,mode,
          expected:{passedStage:state.passedStage,buyUsed:state.buyUsed,adUsed:state.adUsed,cost:option.cost,day:state.day} }, account, reason);
        action.setAttribute('aria-label', label);
        actions.append(action);
        if(reason)heading.querySelector('[data-help-text]').dataset.helpText+='\n'+label+'限制：'+reason;
      }
      body.appendChild(sweep);
    }
    if (row.next) body.appendChild(el('p','dim trial-next','下一关 '+row.next.level+' · 参考战力 '+fmt(row.next.power)));
    if (row.reason) body.appendChild(el('p', 'dim', row.failed ? '进度读取失败，详情见运行日志' : row.reason));
    const lineup = previous?.trialControls.lineup ?? el('select');
    if (!previous) {
      lineup.dataset.trialLineup = String(row.raidId);
      lineup.setAttribute('aria-label', row.name + '挑战阵容');
      fillChallengeLineups(lineup);
    }
    const manual=el('span','trial-single-action');
    if (row.next && !row.reason) manual.appendChild(progressionAction('挑战一次', '/api/trials/challenge',
      { raidId: row.raidId, stageId: row.next.id }, account, row.task?.running ? '正在连续推关' : '',
      () => ({ lineupPresetId: lineup.value })));
    if(manual.firstElementChild)manual.firstElementChild.setAttribute('aria-label',row.name+'挑战一次');
    if(previous){
      const controls=previous.trialControls;
      controls.details.replaceWith(body);controls.details=body;
      heading.append(controls.status);
      controls.manual.replaceWith(manual);controls.manual=manual;controls.row=row;
      paintTrialTask(controls,row.task??{});continue;
    }
    const content=el('div');content.append(body);
    const bar = el('div', 'bar trial-run-controls');
    const label = el('label', '', '次数');
    const input = el('input', 'config-input'); input.type = 'number'; input.min = '0'; input.step = '1'; input.value = trialFailureOptions.get(account + ':' + row.raidId) ?? '3';
    input.setAttribute('aria-label', row.name + '连续失败次数'); input.oninput = () => trialFailureOptions.set(account + ':' + row.raidId, input.value); label.append(input);
    const start = smallButton('自动挑战'), stop = smallButton('停止自动'), status = el('span', 'dim trial-task-status heading-status');
    status.setAttribute('role','status');heading.append(status);
    start.setAttribute('aria-label', row.name+'自动挑战');stop.setAttribute('aria-label',row.name+'停止自动');
    start.disabled = !!row.reason || !row.next || row.task?.running; stop.disabled = !row.task?.running;
    input.disabled = !!row.task?.running;
    const command=async(run)=>{
      const controls=item.trialControls;
      if(current!==account||snapshot.paused||disconnected.has(account)||controls.pending)return;
      if(run&&(!input.reportValidity()||!Number.isSafeInteger(Number(input.value))||Number(input.value)<1))return;
      const wasRunning=!!controls.row.task?.running;let refreshProgress=false;
      ++trialTaskVersion;controls.pending=true;paintTrialTask(controls,controls.row.task??{});
      try{
        const state=await call('/api/trials/'+(run?'start':'stop'),{method:'POST',body:JSON.stringify({confirm:true,raidId:row.raidId,...(run?{maxFailures:Number(input.value),lineupPresetId:lineup.value}:{})})});
        if(account===current&&item.isConnected){refreshProgress=wasRunning&&!state.running;controls.row.task=state;paintTrialTask(controls,state);}
      }catch(error){if(account===current)reportError(error);}
      finally{controls.pending=false;if(account===current&&item.isConnected){paintTrialTask(controls,controls.row.task??{});await refreshTrialTasks();if(refreshProgress&&account===current)await refreshProgression('trial');}}
    };
    start.onclick=()=>command(true);stop.onclick=()=>command(false);
    status.dataset.trialTask = row.raidId;
    const lineupLabel = el('label', 'challenge-lineup-choice', '挑战阵容'); lineupLabel.append(lineup);
    const lineupRow = el('div', 'bar challenge-lineup-row'); lineupRow.append(lineupLabel);
    item.trialControls = { start, stop, input, row, account, status, details:body, manual, lineup, pending:false };
    bar.append(label,start,manual,stop);content.append(lineupRow,bar);item.append(content);
    paintTrialTask(item.trialControls,row.task??{});box.appendChild(item);
  }
  for(const item of [...box.children])if(item.trialControls&&!rows.some(row=>row.raidId===item.trialControls.row.raidId))item.remove();
}

function compactChallengeStatus(state, { runningLabel = '挑战中', showStage = false, pending = false } = {}) {
  if (pending) return '提交中';
  if (state.automaticBusy) return '挂机结算中';
  if (state.stopping) return '停止中 · 等待战报与阵容复核';
  const reason = state.reason || '';
  const wins = state.wins > 0 ? '过' + state.wins + '关' : '';
  const limit = !state.running && /^第\s*(\d+)\s*关连续(?:失败|战败)\s*(\d+)\s*次，已停止$/.exec(reason);
  if (limit) return [limit[1] + '关连败' + limit[2] + '次', '已停止', wins].filter(Boolean).join(' · ');
  const routine = !reason || /^(?:尚未开启|正在准备|挑战中|第\s*\d+\s*关(?:胜利|战败|已通关|未通关))$/.test(reason);
  const phase = state.running ? (reason === '正在准备' ? '准备中' : runningLabel)
    : (reason === '已手动停止' || routine && state.stage ? '已停止' : routine ? '未开启' : reason);
  const stage = showStage && state.stage && (routine || !reason.includes('第 ' + state.stage + ' 关')) ? state.stage + '关' : '';
  const failures = state.failures > 0 ? '连败' + state.failures + '次' : '';
  return [phase, stage, wins, failures, state.running && !routine ? reason : ''].filter(Boolean).join(' · ');
}

function paintTrialTask(controls,state){
  for(const button of [...controls.details.querySelectorAll('button:not([data-help-text])'),...controls.manual.querySelectorAll('button')]){button.trialRestDisabled??=button.disabled;button.disabled=button.trialRestDisabled||controls.pending||!!state.running;}
  controls.start.disabled=controls.pending||!!state.running||!controls.row.next||!!controls.row.reason||controls.row.open===false;
  controls.stop.disabled=controls.pending||!state.running||!!state.stopping;
  controls.input.disabled=controls.pending||!!state.running;
  if (controls.lineup) controls.lineup.disabled=controls.pending||!!state.running;
  if(state.running&&Number.isSafeInteger(state.maxFailures))controls.input.value=String(state.maxFailures);
  const text = compactChallengeStatus(state, { pending:controls.pending });
  if (controls.status.textContent !== text) controls.status.textContent = text;
}

async function refreshTrialTasks() {
  if (document.hidden||!current||snapshot.paused||disconnected.has(current)||$('tab-stages').classList.contains('hidden')) return;
  const account = current,version=++trialTaskVersion;
  try {
    const tasks = await call('/api/trials/tasks'); if (account !== current||version!==trialTaskVersion) return;
    let finished = false;
    for (const status of document.querySelectorAll('[data-trial-task]')) {
      const state = tasks[status.dataset.trialTask]; if (!state) continue;
      const controls = status.closest('.progression-row').trialControls;
      if (!controls || controls.account !== account||controls.pending) continue;
      if (controls.row.task?.running && !state.running) finished = true;
      controls.row.task = state;
      paintTrialTask(controls,state);
    }
    if (finished) await refreshProgression('trial');
  } catch { /* 请求错误由统一日志展示，保留现有状态。 */ }
}
setInterval(refreshTrialTasks, 3000);

const worldBossManual = new Map();
const worldBossBatchScope = ['worldId','playerId','day','bossId','grid','cost'];

function checkWorldBossBatchAccount(batch) {
  if (batch.selection.aborted || batch.account !== current || snapshot.paused || disconnected.has(batch.account))
    throw Error('账号已切换、暂停或断开，已停止剩余挑战');
}

async function waitWorldBossBatchReturn(batch, accountQuery) {
  const query = new URLSearchParams(accountQuery);
  query.set('returnOnly', '1');
  for (const id of batch.fleetIds) query.append('fleet', id);
  const deadline = performance.now() + 90000;
  const timeout = AbortSignal.timeout(90000);
  const signal = AbortSignal.any([batch.selection, timeout]);
  const check = () => {
    checkWorldBossBatchAccount(batch);
    if (timeout.aborted || performance.now() >= deadline)
      throw Error('90 秒内原舰队未全部返航并通过核验，已停止剩余挑战');
  };
  for (;;) {
    check();
    await new Promise(resolve => setTimeout(resolve, Math.min(2500, deadline - performance.now())));
    check();
    try {
      const status = await call('/api/world-boss?' + query, {signal}, {quiet:true});
      check();
      if (status.reason) throw Error(status.reason);
      if (['worldId','playerId','day'].some(key => status[key] !== batch.quote[key]))
        throw Error('角色、区服或挑战日期已变化，请重新确认');
      if (!status.ready) continue;
      const next = await call('/api/world-boss?' + accountQuery, {signal}, {quiet:true});
      check();
      return next;
    } catch (error) {
      check();
      if (['ACCOUNT_RESOURCE_BUSY','READ_ACQUIRE_TIMEOUT'].includes(error.code)) continue;
      throw error;
    }
  }
}

function worldBossRoundQuote(batch, view, previousCount, lineup) {
  const next = view.quote;
  if (!next) throw Error(view.reason || '世界 Boss 状态已变化，请重新确认');
  if (worldBossBatchScope.some(key => next[key] !== batch.quote[key]))
    throw Error('角色、Boss、挑战日期或单次汽油已变化，请重新确认');
  if (view.presetRevision !== batch.presetRevision ||
    batch.lineups.some(preset => !view.lineups?.some(row => row.id === preset.id)))
    throw Error('出战阵容已变化，请重新确认');
  if (!Number.isSafeInteger(next.count) || (previousCount == null ? next.count !== batch.quote.count : next.count <= previousCount))
    throw Error('挑战计数未确认，已停止剩余挑战');
  if (!batch.fleetIds.every(id => view.fleets?.some(fleet => fleet.id === id && !fleet.reason)))
    throw Error('原舰队暂不可出战，已停止剩余挑战');
  if (!Number.isSafeInteger(view.availableFuel) || view.availableFuel < batch.roundCost)
    throw Error('可用汽油不足，已停止剩余挑战');
  return { ...batch.quote, count:next.count, fleetIds:batch.fleetIds, totalCost:batch.roundCost,
    presetRevision:batch.presetRevision, lineups:[{buildingId:batch.fleetIds[0],presetId:lineup.id}] };
}

async function runWorldBossBatch(batch, view, onResult) {
  if (batch.fleetIds.length!==1 || !batch.lineups.length) throw Error('请先选择出战阵容预设');
  const accountQuery = 'account=' + encodeURIComponent(batch.account);
  let previousCount = null;
  for (let round = 0; round < batch.times; round++) {
    const lineup = batch.lineups[round % batch.lineups.length];
    const quote = worldBossRoundQuote(batch, view, previousCount, lineup);
    checkWorldBossBatchAccount(batch);
    const result = await call('/api/world-boss/challenge?' + accountQuery, { method:'POST', body:JSON.stringify({confirm:true,quote}) });
    onResult(round + 1, lineup, result);
    if (result.status !== 'confirmed') return false;
    previousCount = quote.count;
    if (round + 1 < batch.times) view = await waitWorldBossBatchReturn(batch, accountQuery);
  }
  return true;
}

function openWorldBossReports() {
  const owner = current, selection = consoleAccountSelection.signal;
  if (!owner || snapshot.paused || disconnected.has(owner)) {
    showFeedback('world-boss-reports','请连接当前账号后读取战报','info');
    return;
  }
  const panel = el('div','world-boss-report-panel');
  const active = () => !selection.aborted && owner === current && $('modal').open && panel.isConnected;
  const time = seconds => new Date(seconds * 1000).toLocaleString('zh-CN',
    {timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const damage = row => /^\d+$/.test(row.damage ?? '') ? BigInt(row.damage).toLocaleString('zh-CN') : '未记录';
  const button = (label,action) => {const b=smallButton(label);b.onclick=action;return b;};
  let view = null, sequence = 0;

  async function fetchReport(path, message, render, retry, back) {
    const ticket = ++sequence, progress = el('p','dim',message);
    progress.setAttribute('role','status');
    clear(panel).append(progress);
    try {
      const data = await manualRefreshCall(path,{signal:selection},{quiet:true});
      if (active() && ticket === sequence) render(data);
    } catch(error) {
      if (!active() || ticket !== sequence) return;
      const actions = el('div','bar');
      if (back) actions.append(button('返回列表',back));
      actions.append(button('重试',retry));
      clear(panel).append(el('p','warn',error.message),actions);
    }
  }

  function loadPage(page) {
    return fetchReport('/api/world-boss/reports?page='+page,'正在读取世界 Boss 战报…',paintList,()=>loadPage(page),view?()=>paintList(view):null);
  }

  function paintList(data) {
    view = data;
    clear(panel).append(el('p','dim','点开战报查看当时的己方参战海兽。'));
    for (const row of data.reports) {
      const line = el('div','world-boss-report-row'), summary=el('div');
      summary.append(el('strong','',row.name),el('p','dim',time(row.time)+' · 伤害 '+damage(row)));
      const detail = button('明细',()=>loadDetail(row,0));
      detail.setAttribute('aria-label','查看 '+time(row.time)+' '+row.name+' 战报明细');
      line.append(summary,detail);
      panel.append(line);
    }
    if (!data.reports.length) panel.append(el('p','dim',data.hasNext?'这页没有世界 Boss 战报，可继续下一页。':'没有找到更多世界 Boss 战报。'));
    const nav=el('div','bar'),prev=button('上一页',()=>loadPage(data.page-1)),next=button('下一页',()=>loadPage(data.page+1));
    prev.disabled=data.page===0;next.disabled=!data.hasNext;
    nav.append(prev,el('span','dim','第 '+(data.page+1)+' 页'),next);
    panel.append(nav);
  }

  function loadDetail(row, battle) {
    return fetchReport('/api/world-boss/report-detail?id='+encodeURIComponent(row.id)+'&battle='+battle,
      '正在读取本场战斗回放…',paintDetail,()=>loadDetail(row,battle),()=>paintList(view));
  }

  function paintDetail(data) {
    const {report:row,pet,evidence,battle,battleCount}=data;
    clear(panel).append(el('strong','',row.name),el('p','dim',time(row.time)+' · 伤害 '+damage(row)));
    const whom=el('div','world-boss-report-pet');
    whom.append(el('strong','','己方参战海兽'));
    if (evidence==='replay' && pet) {
      whom.append(el('p','',pet.name),el('p','dim','海兽编号 '+pet.uid+' · 来自本场战斗回放'));
    } else whom.append(el('p','dim',evidence==='none'?'本场回放的己方队伍未携带海兽。':data.reason || '回放未提供足够信息，无法确认。'));
    panel.append(whom);
    const actions=el('div','bar');
    actions.append(button('返回列表',()=>paintList(view)));
    if (battleCount>1) {
      const prev=button('上一段',()=>loadDetail(row,battle-1)),next=button('下一段',()=>loadDetail(row,battle+1));
      prev.disabled=battle===0;next.disabled=battle+1>=battleCount;
      actions.append(prev,el('span','dim',(battle+1)+' / '+battleCount+' 段'),next);
    }
    panel.append(actions);
  }
  openConfirm('世界 Boss 战报明细',[panel],null,undefined,{cancelText:'关闭'});
  void loadPage(0);
}

function renderWorldBossChallenge(box, data, account) {
  let draft = worldBossManual.get(account);
  if (!draft) {
    draft = { lineupIds:[], times:1, busy:false, message:'', failed:false };
    worldBossManual.set(account, draft);
  }
  const name = data.name || ('世界 Boss ' + data.bossId);
  if (data.batch?.locked) box.append(el('p','dim','自动连战 · 已完成 '+data.batch.completed+'/'+data.batch.total+' 场 · 全队派遣与换阵保护中'));
  const live = [data.bossId ? name : '', data.count == null ? '' : '今日已挑战 ' + data.count + ' 次',
    data.fuel == null ? '' : '汽油库存 ' + fmt(data.fuel),
    data.cost == null ? '' : '单次汽油 ' + fmt(data.cost)];
  const fleets = (data.fleets || []).filter(fleet => typeof fleet.id === 'string' && fleet.id);
  const presets = (data.lineups || []).filter(item => item && typeof item.id === 'string' && item.id);
  const title = id => id.replace(/^(\d+)远征船$/, '舰队 $1');
  if (fleets.length || presets.length || data.bossId) {
    const fleetId = (fleets.find(fleet=>fleet.id==='1远征船'&&!fleet.reason) ?? fleets.find(fleet=>!fleet.reason))?.id;
    draft.lineupIds = draft.lineupIds.filter(id => presets.some(p => p.id === id));
    const info = el('p','dim');
    info.setAttribute('aria-label','世界 Boss 挑战摘要');
    box.append(info);

    const bar = el('div', 'bar');
    const timesLabel = el('label', 'bar');
    const timesInput = el('input', 'config-input');
    timesInput.type = 'number';
    timesInput.min = '1';
    timesInput.max = '50';
    timesInput.step = '1';
    timesInput.value = String(draft.times);
    timesInput.style.width = '64px';
    timesInput.setAttribute('aria-label', '世界Boss挑战次数');
    timesLabel.append(el('span', '', '次数'), timesInput);
    const challenge = component('ui-primary-button');
    challenge.type = 'button';
    challenge.textContent = '发起挑战';

    const lineupPicker = el('fieldset', 'world-boss-fleet-picker');
    const dropdown = el('details', 'config-multi');
    const summary = el('summary', '', '选择阵容预设');
    const panel = el('div', 'config-multi-panel');
    const list = el('div', 'config-option-list');
    for (const preset of presets) {
      const row = el('label', 'config-option'), check = el('input');
      check.type = 'checkbox';
      check.checked = draft.lineupIds.includes(preset.id);
      check.onchange = () => {
        if (check.checked) {
          if (!draft.lineupIds.includes(preset.id)) draft.lineupIds.push(preset.id);
        } else draft.lineupIds = draft.lineupIds.filter(id => id !== preset.id);
        update();
      };
      row.append(check, el('span', '', preset.name));
      list.append(row);
    }
    panel.append(list, el('p', 'config-help', '同一支舰队返航并恢复后，按勾选顺序换预设。90 秒内未返航就停止，不换舰队。舰队 1 可临时使用 1 号位或未上阵海兽，2、3 号位不会调动。'));
    dropdown.append(summary, panel);
    lineupPicker.append(dropdown);
    if (presets.length) box.append(lineupPicker);
    else box.append(el('p','dim','请先在「我的阵容」保存出战预设。'));

    const selectedLineups = () => draft.lineupIds.map(id=>presets.find(p=>p.id===id)).filter(Boolean);
    const getTimes = () => Math.max(1, Math.min(50, Math.floor(Number(timesInput.value) || 1)));
    function update() {
      lineupPicker.disabled = timesInput.disabled = draft.busy;
      const lineups = selectedLineups(), times = draft.times = getTimes();
      const total = times * data.quote?.cost;
      const enough = Number.isSafeInteger(total) && Number.isSafeInteger(data.availableFuel) && data.availableFuel >= total;
      summary.textContent = lineups.length ? lineups.map(p=>p.name).join('、') : '选择阵容预设';
      info.textContent = [...live, lineups.length ? '已选 ' + lineups.length + ' 套阵容' : '未选阵容',
        fleetId ? '预计' + title(fleetId) : '暂无空闲舰队', '本批 ' + times + ' 次',
        Number.isSafeInteger(total) ? '总汽油 ' + fmt(total) : '',
        data.quote && !enough ? '可用汽油不足' : ''].filter(Boolean).join(' · ');
      challenge.disabled = !data.quote || !fleetId || !lineups.length || !enough || draft.busy;
    }
    timesInput.oninput = update;
    timesInput.onchange = () => { timesInput.value = String(getTimes()); update(); };
    update();

    const selection = consoleAccountSelection.signal;
    challenge.onclick = () => {
      if (selection.aborted || account !== current || snapshot.paused || disconnected.has(account) || challenge.disabled || draft.busy) return;
      const fleetIds = [fleetId], lineups = selectedLineups(), times = getTimes();
      const roundCost = data.quote.cost, totalCost = times * roundCost;
      const batch = {account, selection, fleetIds, lineups, times, roundCost, quote:{...data.quote}, presetRevision:data.presetRevision};
      const description = [
        el('p', '', name + ' · ' + times + ' 次 · 总汽油 ' + fmt(totalCost)),
        el('p', '', fleetIds.map(title).join('、')),
      ];
      description.push(el('p','', '轮换顺序：' + lineups.map(p=>p.name).join('、')));
      openConfirm('发起世界 Boss 挑战', description, async () => {
        if (draft.busy) return;
        draft.busy = true;
        update();
        const logs = [];
        try {
          draft.failed = !await runWorldBossBatch(batch, data, (round, preset, result) => {
            logs.push('第 ' + round + ' 次' + (preset ? '（' + preset.name + '）' : '') + '：' + (result.message || result.status));
          });
        } catch (error) {
          logs.push(error.message);
          draft.failed = true;
        } finally {
          draft.message = logs.join('；');
          draft.busy = false;
          update();
          if (!selection.aborted && account === current) {
            delete $('world-boss-view').progressSnapshot;
            await refreshProgression('world-boss');
          }
        }
      });
    };
    bar.append(timesLabel, challenge);
    box.append(bar);
  }
  if (data.reason) box.append(el('p', 'dim', data.reason));
  if (draft.message) box.append(el('p', draft.failed ? 'warn' : 'dim', draft.message));
}

const heroRaidFailureOptions = new Map();
let heroRaidTaskVersion = 0;
function renderHeroRaidProgress(box, rows, account) {
  const real = rows.filter(row => row.raidId != null);
  if (!real.length) { const tip = el('p','dim',rows[0]?.reason ?? '当前没有开放中的限时英雄副本'); tip.dataset.heroRaidPlaceholder=''; box.replaceChildren(tip); return; }
  for (const row of real) {
    const previous=[...box.children].find(item=>item.heroRaidControls?.account===account&&item.heroRaidControls.row.raidId===row.raidId);
    const item=previous||el('div','progression-row');
    const body = el('div');
    const heading=el('div','title-with-help');heading.append(el('strong','',row.name));
    const end=row.finishAt?new Date(row.finishAt*1000).toLocaleString():'';
    const help=['进度根据活动推送和本期已确认的战果更新。','次数指同一关连续失败多少次后停止自动挑战；每关间隔5秒。',row.next?.rewards?'下一关奖励：'+row.next.rewards:'',end?'活动于'+end+'结束':''].filter(Boolean).join('\n');
    heading.append(makeHelpTip(row.name,help));body.append(heading);
    const progress = row.passed == null ? '进度待同步' : '进度：第 '+row.passed+' / '+row.total+' 关';
    body.appendChild(el('p','dim trial-counts',progress+(row.open?'':' · '+row.reason)));
    if (row.next&&row.open) body.appendChild(el('p','dim trial-next','下一关 第'+row.next.index+'关 · 敌方等级 '+row.next.level));
    else if (row.reason&&row.open) body.appendChild(el('p','dim',row.reason));
    const lineup = previous?.heroRaidControls.lineup ?? el('select');
    if (!previous) {
      lineup.dataset.heroRaidLineup = String(row.raidId);
      lineup.setAttribute('aria-label', row.name + '挑战阵容');
      fillChallengeLineups(lineup);
    }
    const manual=el('span','trial-single-action');
    const blocked=!!row.reason||!row.open||!row.next;
    if (row.next && row.open && !row.reason) manual.appendChild(progressionAction('挑战一次','/api/hero-raid/challenge',
      {raidId:row.raidId,stageId:row.next.id},account,row.task?.running?'正在自动推进':'', () => ({lineupPresetId:lineup.value})));
    if(manual.firstElementChild)manual.firstElementChild.setAttribute('aria-label',row.name+'挑战一次');
    if(previous){
      const controls=previous.heroRaidControls;
      controls.details.replaceWith(body);controls.details=body;
      heading.append(controls.status);
      controls.manual.replaceWith(manual);controls.manual=manual;controls.row=row;
      paintTrialTask(controls,row.task??{});continue;
    }
    const content=el('div');content.append(body);
    const bar = el('div', 'bar trial-run-controls');
    const label = el('label', '', '次数');
    const input = el('input', 'config-input'); input.type = 'number'; input.min = '0'; input.step = '1'; input.value = heroRaidFailureOptions.get(account + ':' + row.raidId) ?? '3';
    input.setAttribute('aria-label', row.name + '连续失败次数'); input.oninput = () => heroRaidFailureOptions.set(account + ':' + row.raidId, input.value); label.append(input);
    const start = smallButton('自动挑战'), stop = smallButton('停止自动'), status = el('span', 'dim trial-task-status heading-status');
    status.setAttribute('role','status');heading.append(status);
    start.setAttribute('aria-label',row.name+'自动挑战');stop.setAttribute('aria-label',row.name+'停止自动');
    start.disabled = blocked || row.task?.running; stop.disabled = !row.task?.running;
    input.disabled = !!row.task?.running;
    const command=async(run)=>{
      const controls=item.heroRaidControls;
      if(current!==account||snapshot.paused||disconnected.has(account)||controls.pending)return;
      if(run&&(!input.reportValidity()||!Number.isSafeInteger(Number(input.value))||Number(input.value)<1))return;
      const wasRunning=!!controls.row.task?.running;let refreshProgress=false;
      ++heroRaidTaskVersion;controls.pending=true;paintTrialTask(controls,controls.row.task??{});
      try{
        const state=await call('/api/hero-raid/'+(run?'start':'stop'),{method:'POST',body:JSON.stringify({confirm:true,raidId:row.raidId,...(run?{maxFailures:Number(input.value),lineupPresetId:lineup.value}:{})})});
        if(account===current&&item.isConnected){refreshProgress=wasRunning&&!state.running;controls.row.task=state;paintTrialTask(controls,state);}
      }catch(error){if(account===current)reportError(error);}
      finally{controls.pending=false;if(account===current&&item.isConnected){paintTrialTask(controls,controls.row.task??{});await refreshHeroRaidTasks();if(refreshProgress&&account===current)await refreshProgression('hero-raid');}}
    };
    start.onclick=()=>command(true);stop.onclick=()=>command(false);
    status.dataset.heroRaidTask = row.raidId;
    const lineupLabel = el('label', 'challenge-lineup-choice', '挑战阵容'); lineupLabel.append(lineup);
    const lineupRow = el('div', 'bar challenge-lineup-row'); lineupRow.append(lineupLabel);
    item.heroRaidControls = { start, stop, input, row, account,status,details:body,manual,lineup,pending:false };
    bar.append(label,start,manual,stop);content.append(lineupRow,bar);item.append(content);
    paintTrialTask(item.heroRaidControls,row.task??{});box.appendChild(item);
  }
  for(const item of [...box.children]){
    if(item.dataset?.heroRaidPlaceholder!==undefined){item.remove();continue;}
    if(item.heroRaidControls&&!real.some(row=>row.raidId===item.heroRaidControls.row.raidId))item.remove();
  }
}

async function refreshHeroRaidTasks() {
  const box = activityHubContent('hero-raid-auto') ?? (!$('tab-stages').classList.contains('hidden') ? $('hero-raid-view') : null);
  if (document.hidden||!current||snapshot.paused||disconnected.has(current)||!box) return;
  const account = current,version=++heroRaidTaskVersion;
  try {
    const tasks = await call('/api/hero-raid/tasks'); if (account !== current||version!==heroRaidTaskVersion) return;
    let dirtyProgress = false;
    for (const status of box.querySelectorAll('[data-hero-raid-task]')) {
      const state = tasks[status.dataset.heroRaidTask]; if (!state) continue;
      const row = status.closest('.progression-row'); const controls = row?.heroRaidControls;
      if (!controls || controls.account !== account||controls.pending) continue;
      if (controls.row.task?.running && !state.running || (controls.row.task?.wins ?? 0) !== state.wins) dirtyProgress = true;
      controls.row.task = state;
      paintTrialTask(controls,state);
    }
    if (dirtyProgress) await refreshProgression('hero-raid');
  } catch { /* 请求错误由统一日志展示，保留现有状态。 */ }
}
setInterval(refreshHeroRaidTasks, 3000);

const equipmentHeroSelection = new Map();
const heroDetailTabSelection = new Map();
const heroDetailAmount = value => value == null ? '待同步' : fmt(value);

function heroGearPicker(choices, select) {
  const picker = el('fieldset', 'hero-gear-picker');
  picker.setAttribute('aria-label', '选择更换物品');
  const heading = el('div', 'hero-gear-choice-row hero-gear-choice-head');
  heading.setAttribute('aria-hidden', 'true');
  heading.append(...['物品', '品级', '星级', '词条 / 评级'].map(label => el('span', '', label)));
  picker.append(heading);
  for (const choice of choices) {
    const { item, level, owner } = choice;
    const card = el('label', 'hero-gear-choice-row hero-gear-choice-card');
    const radio = el('input'); radio.type = 'radio'; radio.name = 'hero-gear-choice';
    radio.onchange = () => { if (radio.checked) select(choice); };
    const description = el('span', 'hero-gear-choice-name');
    description.append(el('strong', '', item.name), el('small', 'dim', level + ' · ' + owner));
    const identity = el('span', 'hero-gear-choice-item'), picture = gearPicture(item, 24);
    picture.setAttribute('aria-hidden', 'true');
    identity.append(picture, description);
    const attributes = el('span', 'hero-gear-choice-affixes');
    for (const attr of item.affixes ?? []) {
      const line = el('span', 'hero-gear-choice-affix');
      line.append(el('span', '', attr.name), el('span', '', attr.text + (attr.grade ? ' ' + attr.grade : '')));
      attributes.append(line);
    }
    if (!attributes.childElementCount) attributes.append(el('span', 'dim', '—'));
    card.append(radio, identity, el('span', '', gearQualityName(item) || '—'),
      el('span', '', item.star == null ? '—' : fmt(item.star) + ' 星'), attributes);
    picker.append(card);
  }
  return picker;
}

function heroDetailAction(account, label, { path, payload, title, description, costs = [], reason = '', choices }) {
  const key = JSON.stringify([account, path, payload]);
  const button = smallButton(pendingProgression.has(key) ? '执行中…' : label);
  const missing = costs.find(cost => cost.available == null || cost.available < cost.num);
  const blocked = reason || (missing && (missing.available == null ? missing.name + '库存待同步' : missing.name + '不足'));
  button.disabled = Boolean(blocked) || pendingProgression.has(key);
  button.setAttribute('aria-label', title);
  if (blocked) {
    button.title = blocked;
    button.setAttribute('aria-description', blocked);
  }
  const available = () => current === account && !snapshot.paused && !disconnected.has(account) && !pendingProgression.has(key);
  button.onclick = () => {
    if (!available() || button.disabled || $('modal').open) return;
    const content = [el('p', '', description || title)];
    if (costs.length) content.push(table(['材料', '本次需要', '当前持有'], costs.map(cost => [cost.name, fmt(cost.num), heroDetailAmount(cost.available)])));
    let choice;
    if (choices) content.push(heroGearPicker(choices, selected => {
      choice = selected;
      $('m-ok').disabled = false;
    }));
    openConfirm(title, content, async () => {
      if (!available()) throw Error('账号状态已变化，请重新打开英雄详细');
      if (choices && !choice) return;
      pendingProgression.add(key);
      button.disabled = true;
      button.textContent = '执行中…';
      let pending = false;
      try {
        const result = await call(path, { method: 'POST', body: JSON.stringify({ ...payload, ...choice?.payload, confirm: true }) });
        pending = result.operation?.status === 'pending';
        if (account === current && !result.operation) {
          const message = result?.label || result?.lines?.join('；');
          if (message) showFeedback('hero-details', message, result.status === 'unknown' || result.ok === false ? 'warning' : 'success');
        }
      } catch (error) { if (account === current) reportError(error); }
      finally {
        pendingProgression.delete(key);
        if (account === current) {
          button.disabled = Boolean(blocked);
          button.textContent = label;
          if (!pending) await refreshProgression('equipment');
        }
      }
    });
    if (choices) $('m-ok').disabled = true;
  };
  return button;
}

function heroDetailCost(costs, progress = false) {
  if (!costs?.length) return '—';
  const values = el('span', 'hero-detail-cost');
  for (const cost of costs) {
    const text = progress ? (cost.available == null ? '—' : fmt(cost.available)) + '/' + fmt(cost.num)
      : cost.name + ' ×' + fmt(cost.num);
    const line = el('span', '', text);
    if (cost.available != null && cost.available < cost.num) line.classList.add('hero-cost-short');
    line.title = cost.name + ' · 持有 ' + heroDetailAmount(cost.available) + ' · 需 ' + fmt(cost.num);
    values.append(line);
  }
  return values;
}

function renderEquipment(box, data, account) {
  const heroes = data.heroes ?? [], items = data.items ?? [];
  const heroNames = new Map(heroes.map(hero => [hero.heroId, hero.name]));
  const remembered = equipmentHeroSelection.get(account);
  let selected = remembered === '' || heroNames.has(remembered) ? remembered : (heroes[0]?.heroId ?? '');
  const groups = [['level', '等级'], ['skills', '技能'], ['gear', '装备'], ['badges', '徽章'], ['exclusive', '专武']];
  let activeTab = heroDetailTabSelection.get(account) ?? 'level';
  const resources = el('dl', 'hero-detail-resources');
  resources.setAttribute('aria-label', '英雄养成材料');
  const tabs = el('div', 'config-subtabs segmented-tabs hero-detail-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', '英雄详细分类');
  const panel = el('section', 'hero-detail-section');
  panel.id = 'hero-detail-panel';
  const picker = el('details', 'config-multi equipment-hero-picker');
  const summary = el('summary');
  const equipmentLevel = item => item?.level == null ? '—' : fmt(item.level) + ' 级';
  const gearStone = data.iron ?? data.steel;
  const gearMaterial = data.ironName || '装备强化石';
  const stock = new Map((data.resources ?? []).map(row => [row.id, row]));

  function drawResources(hero) {
    clear(resources);
    const summary = new Map();
    const include = (id, quote) => {
      if (!id || summary.has(id)) return;
      const row = stock.get(id) ?? (quote && { name:quote.name, num:quote.available });
      if (row) summary.set(id, row);
    };
    const includeCosts = costs => costs?.forEach(cost => include(cost.id, cost));
    const includeActions = (...kinds) => {
      for (const action of hero?.actions ?? []) if (kinds.includes(action.kind)) includeCosts(action.costs);
    };
    switch (hero ? activeTab : 'gear') {
      case 'level':
        include('英雄经验');
        includeActions('level', 'star');
        break;
      case 'skills':
        includeActions('skill');
        for (const skill of hero.skills ?? []) {
          for (const tier of skill.nextTiers ?? []) includeCosts(tier.costs);
        }
        for (const tier of hero.skillAdvance?.nextTiers ?? []) includeCosts(tier.costs);
        includeCosts(hero.awakening?.materials);
        break;
      case 'gear':
        include('精铁', { name:gearMaterial, available:gearStone });
        break;
      case 'badges':
        include('徽章经验');
        include('GOLD');
        includeActions('badge');
        break;
      case 'exclusive':
        includeCosts(hero.exclusiveWeapon?.levelQuote?.costs);
        includeCosts(hero.exclusiveWeapon?.starQuote?.costs);
        break;
    }
    for (const resource of summary.values()) {
      const item = el('div');
      item.append(el('dt', 'dim', resource.name), el('dd', '', heroDetailAmount(resource.num)));
      resources.append(item);
    }
    resources.hidden = !summary.size;
  }

  function detailTable(headers, rows, className = '') {
    const result = table(headers, rows);
    if (className) result.classList.add(className);
    panel.append(result);
  }

  function upgradeButton(hero, action, label, {
    title = action.label.startsWith(hero.name) ? action.label : hero.name + ' · ' + action.label,
    description = action.description,
  } = {}) {
    return heroDetailAction(account, label || action.label, {
      path: '/api/hero-details/upgrade', payload: { heroId: hero.heroId, key: action.key }, title,
      description, costs: action.costs, reason: action.reason,
    });
  }

  function equipmentCost(item) {
    return item?.nextCost == null ? [] : [{ name: gearMaterial, num: item.nextCost, available: gearStone }];
  }

  function heroGearLabel(item) {
    if (!item) return '空槽';
    const label = el('div','gear-item-label hero-gear-item');
    label.append(gearPicture(item, 25), el('span','',item.name));
    return label;
  }

  function equipmentUpgrade(item, costs) {
    if (item?.nextCost == null) return null;
    return heroDetailAction(account, '强化', {
      path: '/api/equipment/enhance',
      payload: { uid: item.uid, expectedLevel: item.level, maxCost: item.nextCost, expectedOwner: item.owner ?? null },
      title: '强化 ' + item.name, description: item.name + ' · ' + item.level + ' → ' + (item.level + 1) + ' 级',
      costs,
    });
  }

  function replacement(hero, kind, slot, currentItem, candidates, reason = '') {
    const name = kind === 'badge' ? '徽章' : '装备';
    const slotName = kind === 'badge' ? slot + ' 号位' : slot;
    const label = currentItem ? '更换' : '穿戴';
    const choices = candidates.slice().sort((a, b) => Number(!!a.owner) - Number(!!b.owner)
      || (b.qualityIndex ?? 0) - (a.qualityIndex ?? 0) || (b.star ?? 0) - (a.star ?? 0) || (b.level ?? 0) - (a.level ?? 0))
      .map(item => ({
        item, level: equipmentLevel(item),
        owner: item.owner ? (heroNames.get(item.owner) || '其他英雄') + '佩戴' : '闲置',
        payload: { uid: item.uid, owner: item.owner ?? null, ownerSlot: item.pos ?? null },
      }));
    return heroDetailAction(account, label, {
      path: '/api/hero-details/gear', payload: { kind, heroId: hero.heroId, slot, previousUid: currentItem?.uid ?? null },
      title: label + name + ' · ' + slotName,
      description: hero.name + ' · ' + slotName + (currentItem ? ' · 当前' + currentItem.name : ''),
      reason: reason || (!choices.length ? '暂无可穿戴的同类' + name : ''),
      choices,
    });
  }

  function itemActions(...actions) {
    const group = el('div', 'hero-detail-actions');
    group.append(...actions.filter(Boolean));
    return group.childNodes.length ? group : '—';
  }

  function equipmentReroll(item, hero) {
    if (!hero.slotsKnown || !item?.uid || ![4, 5].includes(item.qualityIndex)) return null;
    const button = smallButton('洗炼');
    button.setAttribute('aria-label', '洗炼' + hero.name + '穿戴的' + item.name);
    button.setAttribute('aria-haspopup', 'dialog');
    button.onclick = () => {
      if (account === current) openGearDetail({ uid:item.uid, kind:'equipment', name:item.name }, 'heroes');
    };
    return button;
  }

  function renderGear(hero) {
    if (data.equipmentReason || data.locked) {
      panel.append(el('p', 'dim', data.equipmentReason || '角色 ' + data.requiredLevel + ' 级开放'));
      return;
    }
    if (!hero) {
      if (!items.length) { panel.append(el('p', 'dim', '装备仓库为空')); return; }
      detailTable(['装备', '穿戴者', '等级', '消耗', '操作'], items.map(item => {
        const costs = equipmentCost(item);
        return [heroGearLabel(item), item.owner ? heroNames.get(item.owner) || '已穿戴' : '闲置',
          equipmentLevel(item), heroDetailCost(costs), equipmentUpgrade(item, costs) ?? '—'];
      }), 'hero-gear-inventory-table');
      return;
    }
    const slots = hero.slots ?? [];
    if (!slots.length) { panel.append(el('p', 'dim', '装备未同步')); return; }
    const suggested = slots.filter(slot => slot.suggested);
    if (suggested.length) panel.append(heroDetailAction(account, '补齐空槽', {
      path: '/api/equipment/wear', payload: { heroId: hero.heroId }, title: '为' + hero.name + '补齐空槽',
      description: '按最新装备库存补齐空槽。当前可用：' + suggested.map(slot => slot.type + ' · ' + slot.suggested.name).join('、'),
    }));
    detailTable(['部位', '装备', '等级', '消耗', '操作'], slots.map(slot => {
      const costs = equipmentCost(slot.item);
      const candidates = items.filter(item => item.type === slot.type && item.owner !== hero.heroId && (slot.item || !item.owner));
      const change = replacement(hero, 'equipment', slot.type, slot.item, candidates, hero.slotsKnown ? '' : '装备槽位未同步');
      const changeActions = el('div', 'hero-gear-change-actions');
      changeActions.append(...[change, equipmentReroll(slot.item, hero)].filter(Boolean));
      return [slot.type, heroGearLabel(slot.item), equipmentLevel(slot.item), heroDetailCost(costs),
        itemActions(equipmentUpgrade(slot.item, costs), changeActions)];
    }), 'hero-gear-table');
  }

  function renderLevel(hero, actions) {
    const levelAction = actions.find(item => item.kind === 'level');
    const starAction = actions.find(item => item.kind === 'star');
    detailTable(['项目', '当前', '消耗', '操作'], [
      ['等级', hero.level == null ? '待同步' : fmt(hero.level) + (hero.levelCap > 0 ? ' / ' + fmt(hero.levelCap) : '') + ' 级',
        heroDetailCost(levelAction?.costs), levelAction ? upgradeButton(hero, levelAction, '升一级') : '—'],
      ['星级', hero.star == null ? '待同步' : fmt(hero.star) + ' 星',
        heroDetailCost(starAction?.costs, true), starAction ? upgradeButton(hero, starAction, '升一星') : '—'],
    ], 'hero-level-table');
  }

  function renderSkills(hero, actions) {
    if (hero.skills?.length) detailTable(['技能', '等级', '消耗', '操作'], hero.skills.map(skill => {
      const action = actions.find(item => item.kind === 'skill' && item.target === skill.slot);
      const level = skill.level == null ? '待同步' : fmt(skill.level) + (skill.maxLevel > 0 ? ' / ' + fmt(skill.maxLevel) : '') + ' 级';
      return [skill.name, level, heroDetailCost(action?.costs), action ? upgradeButton(hero, action, '升级') : skill.reason || '—'];
    }), 'hero-skill-table');
    else panel.append(el('p', 'dim', hero.skillReason || '技能待同步'));
    if (hero.awakening?.description) {
      const effect = el('details', 'hero-skill-tiers');
      effect.append(el('summary', '', '觉醒效果'), el('p', 'hero-awakening-description', hero.awakening.description));
      panel.append(effect);
    }
    const advance = hero.skillAdvance;
    if (advance) {
      const label = advance.level == null ? '进度待同步' : fmt(advance.level) + (advance.maxLevel > 0 ? ' / ' + fmt(advance.maxLevel) : '') + ' 级';
      panel.append(el('h4', 'hero-skill-advance-heading', '主技能进阶'), el('p', 'dim', [label, advance.reason].filter(Boolean).join(' · ')));
      if (advance.nextTiers?.length) {
        const tiers = el('details', 'hero-skill-tiers');
        tiers.append(el('summary', '', '各级材料 · ' + advance.nextTiers.length + ' 级'), table(['目标等级', '赛季要求', '单级材料'],
          advance.nextTiers.map(tier => [fmt(tier.level) + ' 级', tier.requiredSeason > 0 ? '第 ' + fmt(tier.requiredSeason) + ' 赛季' : '—',
            (tier.costs ?? []).map(cost => cost.name + ' ×' + fmt(cost.num)).join(' · ') || '—'])));
        panel.append(tiers);
      }
    }
  }

  function renderBadges(hero, actions) {
    if (data.badgeReason) { panel.append(el('p', 'dim', data.badgeReason)); return; }
    const slots = hero.badgeSlots ?? [];
    if (!slots.length) {
      panel.append(el('p', 'dim', '徽章槽位未同步'));
      if (!(hero.badges ?? []).length) return;
    }
    const rows = slots.length ? slots : hero.badges.map(item => ({ pos: item.pos, item, locked: false }));
    detailTable(['槽位', '徽章', '等级', '消耗', '操作'], rows.map(({ pos, item, locked, requiredLevel }) => {
      const name = item ? item.name + (item.star != null ? ' · ' + fmt(item.star) + ' 星' : '') : '空槽';
      const slot = pos == null ? '待同步' : fmt(pos) + ' 号位';
      const action = actions.find(row => row.kind === 'badge' && row.target === item?.uid);
      const upgrade = action ? upgradeButton(hero, action, '强化', {
        title: '强化 ' + hero.name + ' · ' + slot,
        description: name + ' · ' + fmt(item.level) + ' → ' + fmt(action.nextLevel) + ' 级',
      }) : null;
      if (locked) return [slot, '需 ' + fmt(requiredLevel) + ' 级', '—', '—', '—'];
      const candidates = (data.badgeInventory ?? []).filter(row => row.career === hero.career && row.owner !== hero.heroId && (item || !row.owner));
      const change = slots.length ? replacement(hero, 'badge', pos, item, candidates) : null;
      return [slot, heroGearLabel(item), equipmentLevel(item), heroDetailCost(action?.costs), itemActions(upgrade, change)];
    }), 'hero-badge-table');
  }

  function renderExclusiveWeapon(hero, actions) {
    const weapon = hero.exclusiveWeapon;
    if (!weapon) { panel.append(el('p', 'dim', '该英雄暂无专武')); return; }
    const formatTrack = (value, maximum, unit) => value == null ? '待同步' :
      fmt(value) + (maximum == null ? '' : ' / ' + fmt(maximum)) + ' ' + unit;
    const levelAction = actions.find(action => action.kind === 'exclusiveLevel');
    const starAction = actions.find(action => action.kind === 'exclusiveStar');
    const weaponAction = (action, label, value, unit, fallback) => {
      if (!action) return fallback;
      const before = label === '激活' ? '未激活' : fmt(value) + ' ' + unit;
      const description = weapon.name + ' · ' + before + ' → ' + fmt(action.nextLevel) + ' ' + unit;
      return itemActions(upgradeButton(hero, action, label, { description }), action.reason ? el('span', 'dim', action.reason) : null);
    };
    const levelFallback = weapon.levelCap != null && weapon.level >= weapon.levelCap ? '已达最高等级' : '等级费用待同步';
    const starFallback = weapon.starCap != null && weapon.star >= weapon.starCap ? '已满星' : '升星费用待同步';
    const title = el('div', 'bar hero-exclusive-heading');
    title.append(el('strong', '', weapon.name));
    if (weapon.level === 0) title.append(el('span', 'dim', '未激活'));
    panel.append(title);
    detailTable(['项目', '当前', '下一档消耗', '操作'], [
      ['等级', formatTrack(weapon.level, weapon.levelCap, '级'), heroDetailCost(weapon.levelQuote?.costs),
        weaponAction(levelAction, weapon.level === 0 ? '激活' : '升一级', weapon.level, '级', levelFallback)],
      ['星级', formatTrack(weapon.star, weapon.starCap, '星'), heroDetailCost(weapon.starQuote?.costs),
        weaponAction(starAction, '升一星', weapon.star, '星', starFallback)],
    ], 'hero-exclusive-level-table');
    if (!weapon.skills.length) { panel.append(el('p', 'dim', '专武技能待同步')); return; }
    panel.append(el('h4', 'hero-skill-advance-heading', '专武技能'));
    detailTable(['技能', '等级', '下一档', '效果数值'], weapon.skills.map(skill => {
      const level = skill.level == null ? '待同步' : skill.level === 0 ? '未解锁'
        : fmt(skill.level) + (skill.maxLevel ? '/' + fmt(skill.maxLevel) : '');
      const next = skill.nextAt == null ? '—' : fmt(skill.nextAt) + ' 级' + (skill.level === 0 ? '解锁' : '');
      return [skill.name, level, next, skill.effectSummary || '—'];
    }), 'hero-exclusive-skill-table');
  }

  const buttons = groups.map(([key, label], index) => {
    const button = el('button', '', label);
    button.type = 'button';
    button.id = 'hero-detail-tab-' + key;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', panel.id);
    button.onclick = () => {
      activeTab = key;
      heroDetailTabSelection.set(account, key);
      draw();
    };
    button.onkeydown = event => {
      const next = { ArrowLeft: (index + groups.length - 1) % groups.length, ArrowRight: (index + 1) % groups.length,
        Home: 0, End: groups.length - 1 }[event.key];
      if (next == null) return;
      event.preventDefault();
      buttons[next].click();
      buttons[next].focus({ preventScroll:true });
      configRevealTab(buttons[next]);
    };
    return button;
  });
  tabs.append(...buttons);

  function draw() {
    const hero = heroes.find(row => row.heroId === selected);
    summary.textContent = hero?.name ?? '全部装备';
    summary.setAttribute('aria-label', '选择英雄 · ' + summary.textContent);
    drawResources(hero);
    tabs.hidden = !hero;
    clear(panel);
    if (!hero) {
      panel.removeAttribute('role');
      panel.removeAttribute('aria-labelledby');
      renderGear();
      return;
    }
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', 'hero-detail-tab-' + activeTab);
    panel.tabIndex = 0;
    for (const [index, button] of buttons.entries()) {
      const selected = groups[index][0] === activeTab;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
    const actions = hero.actions ?? [];
    switch (activeTab) {
      case 'level': renderLevel(hero, actions); break;
      case 'skills': renderSkills(hero, actions); break;
      case 'gear': renderGear(hero); break;
      case 'badges': renderBadges(hero, actions); break;
      case 'exclusive': renderExclusiveWeapon(hero, actions); break;
    }
  }

  if (heroes.length) {
    const panel = el('div', 'config-multi-panel');
    const search = el('input', 'config-input');
    search.type = 'search';
    search.placeholder = '搜索英雄';
    search.setAttribute('aria-label', '搜索英雄');
    const list = el('div', 'config-option-list');
    const options = [{ heroId: '', name: '全部装备' }, ...heroes].map(hero => {
      const button = el('button', 'config-option', hero.name);
      button.type = 'button';
      button.onclick = () => {
        selected = hero.heroId;
        equipmentHeroSelection.set(account, selected);
        draw();
        picker.open = false;
        summary.focus();
      };
      return { heroId: hero.heroId, button, searchable: (hero.name + ' ' + hero.heroId).toLocaleLowerCase() };
    });
    const empty = el('p', 'dim', '没有匹配的英雄');
    list.append(...options.map(option => option.button), empty);
    search.oninput = () => {
      const query = search.value.trim().toLocaleLowerCase();
      for (const option of options) {
        option.button.hidden = !!option.heroId && !option.searchable.includes(query);
        option.button.setAttribute('aria-pressed', String(selected === option.heroId));
      }
      empty.hidden = options.some(option => option.heroId && !option.button.hidden);
    };
    picker.ontoggle = () => {
      if (picker.open) { search.value = ''; search.oninput(); }
    };
    picker.onkeydown = event => {
      if (event.key !== 'Escape' || !picker.open) return;
      event.preventDefault();
      picker.open = false;
      summary.focus();
    };
    panel.append(search, list);
    picker.append(summary, panel);
    const field = el('div', 'equipment-hero-field');
    field.append(el('span', 'dim', '选择英雄'), picker);
    box.append(field);
  }
  draw();
  box.append(resources, tabs, panel);
}

const guildSelections = new Map(),guildPages=new Map(),guildAidFilters=new Map();
const mutualWidgets = new Map();
let mutualPoll = null;
function renderGuildMutual(box, state = {}, account, guild) {
  const root = el('section', 'guild-mutual-panel');
  root.setAttribute('aria-label', '单次联盟互助');
  const heading = el('div', 'title-with-help');
  const helpText = '求助次数来自游戏。领取按整批到账的物资份数累计，旧批次按已确认的求助编号统计。两种模式共用额度及防重记录。';
  const help = makeHelpTip('单次联盟互助', helpText);
  heading.append(el('h4', '', '单次联盟互助'), help);
  const status = el('div'), stats = el('dl', 'guild-mutual-stats'), notice = el('p', 'dim');
  status.setAttribute('role', 'status');
  const today = el('dd'), result = el('dd'), pending = el('dd');
  const resultLabel = el('dt', '', '本次结果');
  stats.append(el('dt', '', '今日累计'), today, resultLabel, result, el('dt', '', '待确认'), pending);
  status.append(stats, notice);
  const start = smallButton('开启互助'), stop = smallButton('停止互助'), refresh = smallButton('刷新求助');
  const cancelAll = smallButton('撤销全部');
  stop.setAttribute('aria-label', '停止本次联盟互助');
  const actions = el('div', 'bar guild-mutual-actions');
  actions.append(start, stop, refresh, cancelAll, menuAction('互助配置', '#config-group-guild-mutual'));
  root.append(heading, actions, status);
  box.append(root);

  let currentState = state, currentGuild = guild, loading = false, manualBusy = false;
  const cancellable = () => (currentGuild?.myRequests ?? []).filter(row => row.id && row.status === '等待援助');
  const visible = () => account === current && root.isConnected;
  const write = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  const resultCount = (used, goal, unit) => (used ?? 0) + (goal == null ? '' : '/' + goal) + ' ' + unit;
  function paint(data, guildView = currentGuild) {
    const running = Boolean(data.running || data.automatic?.running);
    const changed = running !== Boolean(currentState.running || currentState.automatic?.running);
    currentState = data;
    currentGuild = guildView;
    const configured = data.configured;
    const active = data.running && data.options;
    const settings = active || configured;
    const members = settings?.memberCount ?? settings?.memberIds?.length ?? 0;
    const askMaterial = settings?.askMaterial || (settings?.askItemId === configured?.askItemId ? configured?.askMaterial : settings?.askItemId);
    const targets = settings?.giftCount == null
      ? ['今日赠送目标 ' + settings?.target + ' 次', settings?.askEnabled ? '求助 ' + askMaterial + ' · 目标 ' + settings.askTarget + ' 次' : '发起求助已关']
      : [askMaterial, '本次赠送 ' + settings.giftCount + ' 件', '本次领取 ' + settings.claimCount + ' 件'];
    const description = settings && !settings.reason
      ? [active ? '本次设定' : '已保存的单次参数', settings.mode === 'selected' ? '指定盟友 ' + members + ' 位' : '本盟成员',
        ...targets].filter(Boolean).join(' · ')
      : '';
    help.dataset.helpText = description ? helpText + '\n' + description : helpText;

    const ready = Boolean(configured && !configured.reason && !snapshot.paused && !disconnected.has(account));
    start.disabled = loading || manualBusy || running || !ready;
    stop.disabled = !running || Boolean(data.stopping) || manualBusy;
    refresh.disabled = loading || manualBusy;
    const daily = data.daily ?? {};
    const gameCount = daily.askUsed == null || daily.askLimit == null ? '游戏求助待同步' : '游戏求助 ' + daily.askUsed + '/' + daily.askLimit + ' 次';
    write(today, '赠送 ' + (daily.gifted ?? 0) + ' 次 · ' + gameCount + ' · 已确认领取 ' + (daily.received ?? 0) + ' 份');
    today.title = daily.askReason ?? '';

    const stored = data.lastResult ?? (data.startedAt ? data : null);
    const automatic = data.automatic;
    const sameRun = automatic?.runKey && automatic.runKey === stored?.runKey;
    const last = automatic && (sameRun || Date.parse(automatic.startedAt) > (Date.parse(stored?.startedAt) || 0)) ? automatic : stored;
    const run = data.running ? data : automatic?.running ? automatic : last;
    const source = run?.trigger === 'active' ? '定时主动' : run?.trigger === 'passive' || run?.source === 'passive' ? '被动互助' : '';
    const phase = running ? data.stopping ? '停止中' : '运行中'
      : run?.timedOut ? '已超时' : run?.interrupted ? '已中断' : run?.failed ? '失败'
      : run?.stopped || run?.status === 'stopped' ? '已停止' : '已结束';
    write(resultLabel, running || !last ? '本次结果' : '上次结果');
    write(result, run ? [source, phase, !running && run.day ? run.day : '',
      '赠送 ' + resultCount(run.sent, run.options?.giftCount ?? run.giftCount, '件'),
      '发起求助 ' + (run.published ?? 0) + ' 次',
      '已确认领取 ' + resultCount(run.received, run.options?.claimCount ?? run.claimCount, '件')].filter(Boolean).join(' · ') : '尚未运行');
    const unknown = data.pendingOperations ?? {};
    const cannotCancel = running ? '请先停止本次互助' : unknown.asks || unknown.claims ? '有求助或领取结果待确认'
      : currentGuild?.myAidLoading ? '正在读取我的求助' : currentGuild?.myAidError ? '请先刷新我的求助'
      : !cancellable().length ? '当前没有等待援助的求助' : '';
    cancelAll.disabled = loading || manualBusy || snapshot.paused || disconnected.has(account) || Boolean(cannotCancel);
    cancelAll.title = cannotCancel;
    const waiting = [unknown.gifts ? '赠送 ' + unknown.gifts + ' 次' : '', unknown.asks ? '求助 ' + unknown.asks + ' 次' : '',
      unknown.claims ? '领取 ' + unknown.claims + ' 份' : ''].filter(Boolean);
    write(pending, waiting.join(' · ') || '无');

    const reason = (run?.reason ?? '').replace(/^今日求助额度已用完，本次还有 (\d+) 件未领取$/, '今日求助额度已用完，本次领取目标还有 $1 份缺少确认记录');
    const routine = /^(正在开启$|正在核对盟友、求助和库存$|已手动停止$|已发起|已赠给|已领取|已达到今日赠送目标|本次发起\/领取检查完成)/.test(reason);
    const detail = data.resultError || (!running && configured?.reason) ||
      (run?.interrupted ? '上次互助在控制台退出时中断，以上为退出前已保存的结果。' : run?.pending || run?.failed || !routine ? reason : '');
    notice.hidden = !detail;
    write(notice, detail);
    return changed;
  }
  refresh.onclick = async () => {
    loading = true; paint(currentState);
    try {
      await refreshProgression('guild', {strict:true,queryApi:manualRefreshCall});
    } catch (error) {
      if (visible()) showFeedback('guild-mutual', error.message, 'error');
    } finally {
      loading = false;
      if (visible()) {
        paint(currentState);
        void refreshGuildMutualState({force:true}).catch(error=>{
          if (visible()) showFeedback('guild-mutual','今日求助计数读取失败：'+error.message,'error');
        });
      }
    }
  };
  start.onclick = async () => {
    if (!visible() || start.disabled) return;
    const previous = currentState;
    manualBusy = true;
    paint({...currentState, running:true, options:null, sent:0, received:0, published:0, reason:'正在开启'});
    try {
      const task = await call('/api/guild/mutual/start', {method:'POST', body:JSON.stringify({confirm:true, useSavedSettings:true})});
      if (visible()) paint({...currentState, ...task});
    } catch (error) {
      if (visible()) {
        paint(previous);
        showFeedback('guild-mutual', error.message, 'error');
      }
    } finally {
      manualBusy = false;
      if (visible()) { paint(currentState); await refreshGuildMutualState(); }
    }
  };
  stop.onclick = async () => {
    if (!visible() || stop.disabled) return;
    stop.disabled = true;
    try { await call('/api/guild/mutual/stop', {method:'POST', body:JSON.stringify({confirm:true})}); }
    catch (error) { if (visible()) showFeedback('guild-mutual', error.message, 'error'); }
    finally { if (visible()) await refreshGuildMutualState(); }
  };
  cancelAll.onclick = () => {
    if (!visible() || cancelAll.disabled) return;
    const requestIds = cancellable().map(row => row.id);
    openConfirm('撤销全部求助', [el('p','',`撤销当前 ${requestIds.length} 条等待援助的个人求助？`),
      el('p','dim','已获助的物资保留领取，今日求助次数以游戏记录为准。')], async () => {
      if (!visible() || cancelAll.disabled) return;
      manualBusy = true; paint(currentState);
      try {
        const result = await call('/api/guild/aid/cancel-all', {method:'POST', body:JSON.stringify({confirm:true,requestIds})});
        if (visible()) showFeedback('guild-mutual', result.label, result.ok ? 'success' : 'error');
      } catch (error) { if (visible()) showFeedback('guild-mutual', error.message, 'error'); }
      finally {
        if (visible()) await refreshProgression('guild');
        manualBusy = false;
        if (visible()) paint(currentState);
      }
    }, '确认撤销');
  };
  mutualWidgets.set(account, {root, paint, updateGuild:guildView=>paint(currentState,guildView),
    running:()=>Boolean(currentState.running || currentState.automatic?.running)});
  paint(state);
  void refreshGuildMutualState();
}

async function refreshGuildMutualState({force = false} = {}) {
  if (!current || document.hidden || $('tab-guild').classList.contains('hidden')) return;
  const account = current, widget = mutualWidgets.get(account);
  if (!widget?.root.isConnected || (!force && mutualPoll?.account === account)) return;
  const poll = mutualPoll = {account};
  try {
    const state = await call('/api/guild/mutual?counter=' + (force ? 'refresh' : '1'), {}, {quiet:!force});
    if (mutualPoll !== poll || current !== account || !widget.root.isConnected) return;
    if (widget.paint(state)) await refreshProgression('guild');
  } catch (error) {
    if (force) throw error;
  } finally {
    if (mutualPoll === poll) mutualPoll = null;
  }
}
setInterval(refreshGuildMutualState, 3000);
function guildAidAllyFilter(ally, onSelect, readRoster, visible) {
  const picker = el('details', 'config-multi'), summary = el('summary');
  const panel = el('div', 'config-multi-panel'), search = el('input', 'config-input'), list = el('div', 'config-option-list');
  const status = el('p', 'dim'); status.setAttribute('role', 'status'); status.hidden = true;
  const refresh = smallButton('更新盟友名单');
  search.type = 'search'; search.placeholder = '搜索盟友昵称'; search.setAttribute('aria-label', '搜索盟友昵称');
  let options = [{text:'全部盟友'}], reading = false;
  const paintSummary = () => {
    summary.textContent = '筛选盟友 · ' + (options.find(row => row.member?.id === ally?.id)?.text ?? ally?.name ?? '全部盟友');
  };
  const paintList = () => {
    clear(list);
    const query = search.value.trim().toLocaleLowerCase();
    const matches = options.filter(row => !row.member || [row.member.name, ...(row.member.aliases ?? [])].some(name => name.toLocaleLowerCase().includes(query)));
    for (const {member, text} of matches) {
      const option = el('label', 'config-option'), radio = el('input');
      radio.type = 'radio'; radio.name = 'guild-aid-member-filter'; radio.checked = member?.id === ally?.id;
      radio.onclick = () => {
        if (ally?.id !== member?.id) { ally = member; onSelect(member); }
        paintSummary(); picker.open = false; summary.focus();
      };
      option.append(radio, el('span', '', text)); list.append(option);
    }
    if (matches.length === 1 && query) list.append(el('p', 'config-help', '没有匹配的盟友'));
  };
  search.oninput = paintList;
  async function load(force = false, queryApi = call) {
    if (reading || !visible()) return;
    reading = true; refresh.disabled = true; status.hidden = false;
    status.textContent = options.length > 1 ? '更新中，可继续筛选' : '正在读取盟友名单…';
    try {
      const roster = await readRoster(force, queryApi);
      if (!visible()) return;
      if (!roster) throw Error('联盟已变化，请刷新求助');
      status.textContent = guildRosterSyncText(roster);
      if (roster.state !== 'member') return;
      const { members } = roster;
      const allies = [...members].sort((a,b) => {
        const left = configPlayerPower(a.power) ?? -1n, right = configPlayerPower(b.power) ?? -1n;
        return left === right ? a.name.localeCompare(b.name,'zh-CN') : left > right ? -1 : 1;
      });
      const optionCounts = new Map();
      options = [{text:'全部盟友'}, ...allies.map(member => {
        const label = member.name + ' · ' + configPlayerPowerLabel(member.power);
        const count = (optionCounts.get(label) ?? 0) + 1;
        optionCounts.set(label, count);
        return {member, text:label + (count > 1 ? ' · 第 ' + count + ' 位' : '')};
      })];
      if (ally && !members.some(member=>member.id === ally.id)) { ally = undefined; onSelect(undefined); }
      status.hidden = !status.textContent;
      paintSummary(); if (picker.open) paintList();
    } catch (error) {
      if (visible()) status.textContent = (options.length > 1 ? '更新失败，沿用上次名单 · ' : '盟友名单读取失败 · ') + error.message;
    } finally { reading = false; refresh.disabled = false; }
  }
  refresh.onclick = () => void load(true, manualRefreshCall);
  picker.ontoggle = () => {
    if (!picker.open || !visible()) return;
    search.value = ''; paintList(); focusConfigSearch(search);
    void load();
  };
  picker.onkeydown = event => {
    if (event.key === 'Escape') { picker.open = false; summary.focus(); event.stopPropagation(); }
  };
  panel.append(search, status, list, refresh); picker.append(summary, panel); paintSummary(); return picker;
}
function renderGuild(box, data, account) {
  const welfareAction = clear($('guild-welfare-action'));
  welfareAction.hidden = data.state !== 'member' || !(data.welfareCount > 0);
  if (data.state !== 'member') { box.textContent = data.reason; $('guild-aid-view').textContent=data.reason;return; }
  if (!welfareAction.hidden) welfareAction.append(progressionAction('领取联盟福利礼包', '/api/guild/welfare', {}, account));
  const summary = el('div', 'guild-summary');
  const heading = el('strong');
  const paintOnline = count => {
    const online = count == null ? '在线待同步' : '在线 ' + fmt(count) + ' 人';
    heading.textContent = data.name + ' · ' + fmt(data.level) + ' 级 · ' + fmt(data.memberCount) + ' 人 · ' + online;
  };
  summary.append(heading,
    el('span', 'dim', data.welfareCount == null ? '福利领取记录待确认' : '待领福利礼包 ' + data.welfareCount + ' 份'));
  box.append(summary);
  const aid = $('guild-aid-view');
  let view = aid.guildAidPanel;
  if (!view?.root.isConnected || view.account !== account || view.guildId !== data.id) {
    clear(aid);
    renderGuildMutual(aid,data.mutualAid,account,data);
    view = aid.guildAidPanel = createGuildAidPanel(aid,data,account);
  }
  view.update(data,paintOnline);
}

function createGuildAidPanel(box, data, account) {
  const tabs = el('div', 'log-filter guild-tabs'), panel = el('div');
  tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', '联盟求助');
  panel.id = 'guild-aid-panel'; panel.setAttribute('role', 'tabpanel');
  const guildId = data.id, filterKey = JSON.stringify([account,guildId]), memberPage = account + ':0';
  const widget = mutualWidgets.get(account);
  const visible = () => current === account && tabs.isConnected && !snapshot.paused && !disconnected.has(account) &&
    !$('tab-guild').classList.contains('hidden');
  const read = (section, force = false, queryApi = call) => queryApi('/api/guild?section=' + section + '&guild=' + encodeURIComponent(guildId) +
    (force ? '&refresh=1' : ''), {}, {quiet:true});
  let ally = guildAidFilters.get(filterKey);
  let selected = guildSelections.get(account) || 0;
  let onlineCount = null, paintOnline;
  let personal = { myRequests:[], myAidCount:null }, personalLoading = false, personalQueued = false;
  const filterBar = el('div','bar'), rows = el('div');
  const picker = guildAidAllyFilter(ally, member => {
    ally = member;
    if (ally) guildAidFilters.set(filterKey, ally);
    else guildAidFilters.delete(filterKey);
    guildPages.delete(memberPage);
    if (!selected) draw(0);
  }, async (force, queryApi) => {
    const roster = await read('roster', force, queryApi);
    if (!visible() || roster.guildId !== guildId) return null;
    onlineCount = roster.onlineCount; paintOnline(onlineCount);
    return roster;
  }, visible);
  filterBar.append(picker);
  panel.append(filterBar,rows);
  const buttons = [];
  const draw = next => {
    selected = next;
    guildSelections.set(account, selected);
    buttons.forEach((button, index) => {
      button.setAttribute('aria-selected', String(index === selected)); button.tabIndex = index === selected ? 0 : -1;
    });
    panel.setAttribute('aria-labelledby', buttons[selected].id);
    filterBar.hidden = Boolean(selected);
    if (selected) picker.open = false;
    clear(rows);
    const mutualBusy = widget.running();
    const entries = selected ? personal.myRequests : (data.requests ?? []).filter(row=>!ally || row.memberId===ally.id);
    const key=account+':'+selected;
    const pages=Math.max(1,Math.ceil(entries.length/10));
    const page=Math.min(guildPages.get(key)||1,pages);guildPages.set(key,page);
    const pageRows=entries.slice((page-1)*10,page*10);
    function pager(){
      if(pages===1)return;
      const bar=el('div','bar'),prev=smallButton('上一页'),next=smallButton('下一页');
      prev.disabled=page<=1;next.disabled=page>=pages;
      prev.onclick=()=>{guildPages.set(key,page-1);draw(selected)};
      next.onclick=()=>{guildPages.set(key,page+1);draw(selected)};
      bar.append(prev,el('span','dim',page+' / '+pages+' 页 · '+entries.length+' 条'),next);rows.append(bar);
    }
    if (!selected) {
      if (data.aidError) rows.appendChild(el('p','bad','成员求助读取失败：'+data.aidError+'；请刷新重试'));
      if (entries.length) rows.appendChild(table(['求助成员', '所需材料', '需要数量', '操作'], pageRows.map(r => [r.requester, r.material, fmt(r.quantity), progressionAction('赠送', '/api/guild/aid/gift', {requestId:r.id,memberId:r.memberId,itemId:r.itemId}, account,
        mutualBusy?'请先停止本次互助':!r.id||!r.memberId||data.requests.filter(row=>row.id===r.id).length!==1?'求助标识未确认，请刷新':'')])));
      else if (!data.aidError) rows.appendChild(el('p','dim',ally ? '该盟友暂无求助' : '目前没有成员求助'));
      pager();return;
    }
    if (personalLoading) rows.appendChild(el('p','dim','正在读取我的求助…'));
    if (personal.myAidError && !personalLoading) { rows.appendChild(el('p', 'bad', '我的求助读取失败：' + personal.myAidError)); return; }
    if (personal.myAidPending) rows.appendChild(el('p', 'dim', '上次领取结果待确认，请稍后刷新'));
    if (personal.myAidCount > 0) rows.appendChild(progressionAction('领取待领物资（' + personal.myAidCount + '）', '/api/guild/aid/claim', {}, account,
      personalLoading ? '正在读取我的求助' : mutualBusy ? '请先停止本次互助' : personal.myAidPending ? '上次领取结果仍待确认' : ''));
    if (entries.length) rows.appendChild(table(['所需材料', '数量', '状态', '协助者'], pageRows.map(r => [r.material, fmt(r.quantity), r.status, r.helper || '—'])));
    else if (personalLoading) return;
    else rows.appendChild(el('p', 'dim', '目前没有自己的求助记录'));
    pager();
  };
  ['成员求助', '我的求助'].forEach((label, index) => {
    const button = smallButton(label); button.id = 'guild-aid-tab-' + index;
    button.setAttribute('role', 'tab'); button.setAttribute('aria-controls', panel.id);
    button.onclick = () => draw(index);
    button.onkeydown = event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index;
      draw(next); buttons[next].focus({ preventScroll:true });
    };
    buttons.push(button); tabs.appendChild(button);
  });
  function updatePersonal() {
    const count = personal.myAidCount;
    buttons[1].querySelector('.guild-tab-count')?.remove();
    if (count == null || count > 0) {
      const badge = el('span','guild-tab-count',count == null ? '待确认' : String(count));
      badge.setAttribute('aria-label',count == null ? '待领数量未知' : count + ' 份待领取');
      buttons[1].append(badge);
    }
    widget.updateGuild({...personal,myAidLoading:personalLoading});
    if (selected) draw(1);
  }
  async function refreshPersonal() {
    if (!visible()) return;
    if (personalLoading) { personalQueued = true; return; }
    personalLoading = true;
    updatePersonal();
    try {
      do {
        personalQueued = false;
        try {
          const next = await read('personal');
          if (!visible() || next.guildId !== guildId) return;
          personal = next;
        } catch (error) { personal = {myRequests:[],myAidCount:null,myAidError:error.message}; }
      } while (personalQueued && visible());
    } finally {
      personalLoading = false;
      if (visible()) updatePersonal();
    }
  }
  box.append(tabs,panel);
  return { root:tabs, account, guildId, refreshPersonal, update(next, drawOnline) {
    data = next;
    paintOnline = drawOnline; paintOnline(onlineCount);
    draw(selected);
    void refreshPersonal();
  } };
}

const guildTechSelections = new Map();
function paintGuildTechReceipt(account, techId, level) {
  const box = $('guild-tech-view');
  if (account !== current || box.dataset.owner !== account) return false;
  const row = [...box.querySelectorAll('tr[data-tech-state]')].find(node => JSON.parse(node.dataset.techState).id === techId);
  if (!row) return false;
  const old = JSON.parse(row.dataset.techState);
  if (old.level >= level) return true;
  viewVersions.set('guild-tech',(viewVersions.get('guild-tech') ?? 0)+1);
  delete box.progressSnapshot;
  row.dataset.techState = JSON.stringify({...old,level});
  row.cells[1].textContent = level+'/'+(old.maxLevel ?? '?');
  row.cells[2].textContent = '刷新费用中';
  const button = row.querySelector('button');
  if (button) { button.disabled = true; button.textContent = '已升级'; }
  return true;
}
function renderGuildTech(box,data,account){
 if(data.state!=='member'){box.textContent=data.reason||'科技信息未同步';return;}
 box.append(el('p','',data.balances.map(b=>b.name+' '+(b.value==null?'未同步':fmt(b.value))+(b.held?'（预占 '+(Number.isFinite(b.held)?fmt(b.held):'未同步')+'）':'')).join(' · ')),el('p','dim','已研究 '+data.learned+'/'+data.total+' 项 · 累计 '+data.totalLevels+' 级 · '+(data.stage?'赛季阶段 '+data.stage:'赛季阶段已全部开放')));
 const groups=[...new Set(data.rows.map(r=>r.type))];
 if(!groups.length)return;
 const tabs=el('div','config-subtabs segmented-tabs'),buttons=[],panels=[];
 tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','联盟科技分类');
 let drag;
 tabs.onpointerdown=event=>{
  if(event.pointerType!=='mouse'||event.button!==0||tabs.scrollWidth<=tabs.clientWidth)return;
  drag={id:event.pointerId,x:event.clientX,left:tabs.scrollLeft,moved:false};
 };
 tabs.onpointermove=event=>{
  if(event.pointerId!==drag?.id||!(event.buttons&1))return;
  const offset=drag.x-event.clientX;
  if(!drag.moved){
   if(Math.abs(offset)<6)return;
   tabs.setPointerCapture(drag.id);
   drag.moved=true;
  }
  tabs.scrollLeft=drag.left+offset;
 };
 tabs.onpointerup=tabs.onpointercancel=tabs.onlostpointercapture=event=>{
  if(event.pointerId===drag?.id)drag=null;
 };
 box.append(tabs);
 const select=index=>{
  guildTechSelections.set(account,groups[index]);
  buttons.forEach((button,i)=>{
   const selected=i===index;
   button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;
   panels[i].hidden=!selected;
  });
 };
 for(const [index,type] of groups.entries()){
 const label=type+'科技',tab=el('button','',label),wrap=el('div','guild-tech-table');
 tab.type='button';tab.id='guild-tech-tab-'+index;tab.setAttribute('role','tab');tab.setAttribute('aria-label',label);
 wrap.id='guild-tech-panel-'+index;wrap.dataset.techType=type;wrap.setAttribute('role','tabpanel');wrap.setAttribute('aria-labelledby',tab.id);wrap.tabIndex=0;
 tab.setAttribute('aria-controls',wrap.id);
 tab.onclick=()=>select(index);
 tab.onkeydown=event=>{
  const next=event.key==='ArrowRight'?(index+1)%groups.length:event.key==='ArrowLeft'?(index+groups.length-1)%groups.length:event.key==='Home'?0:event.key==='End'?groups.length-1:null;
  if(next===null)return;
  event.preventDefault();buttons[next].click();buttons[next].focus({preventScroll:true});
  configRevealTab(buttons[next]);
 };
 const rows=data.rows.filter(row=>row.type===type);
 wrap.append(table(['科技 / 效果','等级','升级费用','操作'],rows.map(row=>{
  const name=el('div','',row.name);name.append(el('span','dim',row.effect));
  const action=el('div');
  const button=progressionAction('升级','/api/guild/tech/upgrade',{
    techId:row.id, expectedLevel:row.level, maxCost:row.cost,
  },account,row.canUpgrade?'':row.reason||'当前不可升级');
  button.setAttribute('aria-label','升级'+row.name);
  action.append(button);if(row.reason)action.append(el('span','dim',row.reason));return[name,row.level+'/'+(row.maxLevel??'?'),row.level>=row.totalMax?'—':fmt(row.cost)+' '+row.itemName,action];
 })));
 [...wrap.querySelectorAll('tbody tr')].forEach((r,i)=>{r.dataset.techState=JSON.stringify(rows[i]);});
 buttons.push(tab);panels.push(wrap);tabs.append(tab);box.append(wrap);
 }
 const previous=groups.indexOf(guildTechSelections.get(account));
 select(previous>=0?previous:Math.max(0,groups.indexOf('世界')));
}

const guildShipExpanded = new Set();
const snowballLastStatuses=new Map();
function renderSnowball(box,data,account){
 const snowballLastStatus=snowballLastStatuses.get(account);
 if(!data||typeof data!=='object'){box.textContent='盘面读取失败';return;}
 const d=data.detail??{};
 box.append(el('p','', '总分 '+fmt(d.totalScore??0)+' · 今日 '+fmt(d.todayScore??0)+' · 最佳 '+fmt(d.bestScore??0)
  +' · 已领档位 '+(d.claimedTier??0)+(d.multiplier?' · 当前倍率 '+d.multiplier:'')));
 const used=id=>Number((data.itemUse??[]).find(row=>row.itemId===id)?.usedCount)||0;
 const bagIce=data.bagIce??0,bagFire=data.bagFire??0;
 const iceLeft=Math.max(0,5-used('打雪仗冰冻符')),fireLeft=Math.max(0,5-used('打雪仗火焰符'));
 // 右列资源信息：体力/回合/本局/符咒，放在预备队上面。
 const stats=el('div','snow-stats');
 const pill=(cls,label,value,title)=>{const p=el('span','pill '+cls);if(title)p.title=title;p.append(el('b','',label),el('span','',String(value)));stats.append(p);};
 pill('pill-stamina','体力',data.stamina,'打雪仗体力：每步消耗 1，开局按倍率消耗');
 if(data.hasSession){
  pill('pill-round','回合',data.round??0);
  pill('pill-round','本局',fmt(data.score??0)+' 分');
  pill('pill-ice','❄ 冰冻符','局内 '+iceLeft+'/5 · 背包 '+bagIce,'每局上限 5 张、每回合最多 1 张，还需背包有存货；可用数取两者较小；跳过敌方推进');
  pill('pill-fire','🔥 火焰符','局内 '+fireLeft+'/5 · 背包 '+bagFire,'每局上限 5 张，还需背包有存货；可用数取两者较小；清指定列全部怪物');
  if(data.frozen)pill('pill-frozen','冰冻生效中','本回合敌人不推进');
 }
 // 浅色分区棋盘：敌区 / 伙伴区 / 预备队各自独立卡片，空格淡"+"占位，血量条随比例。
 const cols=()=>{const row=el('div','snow-cols');for(let c=0;c<5;c++)row.append(el('span','','第'+(c+1)+'列'));return row;};
 const zone1=el('div','snow-zone');
 const t1=el('div','snow-zone-title');t1.append(el('span','','敌区'),el('small','','自上而下推进，最下一行没清掉即失败'));
 zone1.append(t1,cols());
 const enemy=new Map((data.cells??[]).map(c=>[c.row*5+c.col,c]));
 const field=el('div','snow-grid');field.style.gridTemplateColumns='repeat(5,50px)';
 for(let r=0;r<6;r++)for(let c=0;c<5;c++){
  const cell=enemy.get(r*5+c),d=el('div');
  if(cell){
   d.classList.add('filled');
   const hp=Number(cell.hp)||0,maxHp=Math.max(1,Number(cell.maxHp)||1);
   if(cell.name==='小怪'||cell.name==='大怪'){
    d.classList.add(cell.name==='大怪'?'snow-cell-g':'snow-cell-m');
    d.style.setProperty('--hp',Math.max(.15,Math.min(1,hp/maxHp)));
    d.append(el('span','num',String(hp)),el('span','tag',cell.name));
    const bar=el('div','snow-hpbar'),fill=el('i');fill.style.width=Math.round(Math.max(0,Math.min(1,hp/maxHp))*100)+'%';bar.append(fill);d.append(bar);
   }else{
    d.classList.add('snow-cell-b');
    d.append(el('span','num',cell.name.includes('女')?'女卡':'男卡'),el('span','tag',cell.name));
   }
  }
  field.append(d);
 }
 zone1.append(field);
 const zone2=el('div','snow-zone');
 const t2=el('div','snow-zone-title');t2.append(el('span','','伙伴区'),el('small','','李追远连射打各列最前，秦璃整列伤害'));
 zone2.append(t2,cols());
 const units=new Array(10).fill(null);
 for(const p of data.partners??[])units[Number(p.index)]=p;
 const board=el('div','snow-grid');board.style.gridTemplateColumns='repeat(5,50px)';
 for(let r=0;r<2;r++)for(let c=0;c<5;c++){
  const p=units[r*5+c],d=el('div');
  if(p){
   d.classList.add('filled',p.name==='女伙伴'?'snow-cell-p':'snow-cell-l');
   d.append(el('span','num',String(p.power||p.level)),el('span','tag',p.name==='女伙伴'?'秦璃':'李追远'));
  }
  board.append(d);
 }
 zone2.append(board);
 const zone3=el('div','snow-zone');
 const t3=el('div','snow-zone-title');t3.append(el('span','','预备队'),el('small','','击杀敌人掉落的伙伴卡，上场同名同级可合并'));
 zone3.append(t3);
 const rest=el('div','snow-grid snow-rest');
 for(let i=0;i<3;i++){
  const card0=(data.rest??[])[i],d=el('div');
  if(card0){
   d.classList.add('filled',card0.name==='女伙伴'?'snow-cell-p':'snow-cell-l');
   d.append(el('span','num',String(card0.power||card0.level)),el('span','tag',(card0.name==='女伙伴'?'秦璃':'李追远')+'卡'));
  }
  rest.append(d);
 }
 // 布局：左列 = 敌区 + 伙伴区；右列 = 资源信息 + 预备队 + 状态。
 const layout=el('div','snow-layout'),left=el('div','snow-left'),side=el('div','snow-side');
 left.append(zone1,zone2);
 side.append(el('p','side-title','资源'),stats);
 side.append(zone3);
 const rest2=(data.rest??[]).map(card0=>(card0.name==='女伙伴'?'秦璃':'李追远')+(card0.power||'?')).join('、');
 if(rest2)side.append(el('p','dim','预备队：'+rest2));
 side.append(el('p','side-title','状态'));
 if(data.hasSession && data.recommendation)side.append(el('p','snow-note','下一步建议 · '+data.recommendation));
 if(!data.hasSession){
  if(snowballLastStatus?.kind==='failed')side.append(el('div','snow-alert','⚠ 本局失败（怪物突破）'+(snowballLastStatus.at?' · '+snowballLastStatus.at:'')));
  else side.append(el('div','snow-note','当前没有进行中的棋局；点「开新局」消耗体力开局。'));
 }else if(snowballLastStatus?.kind==='failed')side.append(el('div','snow-alert','⚠ 本局失败（怪物突破）'+(snowballLastStatus.at?' · '+snowballLastStatus.at:'')));
 else if(snowballLastStatus?.kind==='ended')side.append(el('div','snow-note good','棋局已结束'+(snowballLastStatus.text?'：'+snowballLastStatus.text:'')));
 else if(snowballLastStatus)side.append(el('div','snow-note',(snowballLastStatus.text||'已执行')+(snowballLastStatus.at?' · '+snowballLastStatus.at:'')));
 else side.append(el('div','snow-note','自动求解会在这里报告结果；怪物突破时红色提醒。'));
 side.append(el('div','snow-note','提示：最下一行有怪必须当回合清掉，否则本局失败；符咒可用数 = 局内剩余与背包存货取小。'));
 layout.append(left,side);box.append(layout);
}
function renderGuildShip(box,data,account,inActivity=false){
 if(!Array.isArray(data.ships)||!data.ships.length){
  if(data.activityStatus==='暂无期次')box.textContent='暂无期次';
  else box.textContent=data.boardBlocked||(data.activityStatus==='待同步'&&data.period===0
   ?'联盟商船活动期次待同步':'当前波次没有商船，整点前后刷新查看。');
  return;
 }
 if(data.boardBlocked)box.append(el('p','dim',data.boardBlocked));
 const mineAboard=data.ships.some(s=>s.mine);
 // 达到个人同时乘坐上限才禁用上船按钮；航行中的船不影响上下一班。
 const aboardBlocking=data.boarded!=null&&data.boarded>=data.boardLimit;
 const waveText=data.nextWave?' · 下波 '+new Date(data.nextWave.at*1000).toLocaleTimeString('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit'}):'';
 const rowId=ship=> (inActivity?'activity-':'')+'guild-ship-row-'+ship.shipId;
 const boardText=data.boarded!=null?' · 上船：'+data.boarded+'/'+data.boardLimit:'';
 box.append(el('p','', '第 '+(data.period||'?')+' 波 · '+data.ships.length+' 艘'+(mineAboard?' · 已乘坐':'')+waveText+boardText),el('p','dim','点击行尾箭头展开舱位与上船操作；上船进度为本人同时乘坐船数/上限；倒计时为备货截止，开船时间见航行中船只。'));
 const bag=data.bag||{};
 const main=table(['船型','状态','船长','奖励','倒计时',''],data.ships.map(ship=>[
  ship.name+(ship.mine?'（我）':''),
  ship.state,
  ship.leader||'—',
  ship.reward.slice(0,4).map(a=>a.id+'×'+a.num).join('、')+(ship.reward.length>4?'…':'')||'—',
  ship.state==='航行中'?new Date(ship.sailAt*1000).toLocaleTimeString('zh-CN',{hour12:false}):ship.prepareLeft>0?Math.ceil(ship.prepareLeft/60)+' 分':'—',
  (()=>{const toggle=smallButton(guildShipExpanded.has(ship.shipId)?'▾':'▸');toggle.setAttribute('aria-label',(guildShipExpanded.has(ship.shipId)?'收起':'展开')+ship.name+'舱位');toggle.onclick=()=>{guildShipExpanded.has(ship.shipId)?guildShipExpanded.delete(ship.shipId):guildShipExpanded.add(ship.shipId);const row=document.getElementById(rowId(ship));if(row){row.hidden=!guildShipExpanded.has(ship.shipId);toggle.textContent=guildShipExpanded.has(ship.shipId)?'▾':'▸';toggle.setAttribute('aria-label',(guildShipExpanded.has(ship.shipId)?'收起':'展开')+ship.name+'舱位');}};return toggle;})()
 ]));
 // 展开行紧贴各自船只行的下方：按主表行序逐艘插入，而不是统一追加到表尾。
 const shipRows=[...main.querySelectorAll('tbody tr')];
 for(const [index,ship] of data.ships.entries()){
  const row=document.createElement('tr');row.id=rowId(ship);row.hidden=!guildShipExpanded.has(ship.shipId);
  const cell=row.insertCell();cell.colSpan=6;
  if(!ship.cabins.length&&!ship.free.length)cell.textContent='该船舱位订单未开放。';
  else{
   const cabinRows=[...ship.cabins.map(c=>({crewId:c.crewId,who:c.player,mine:c.mine,order:c.order,free:false})),...ship.free.map(c=>({crewId:c.crewId,who:'',mine:false,order:c.order,free:true,replenishment:c.replenishment}))]
    .sort((a,b)=>a.crewId-b.crewId).map(c=>{
     let orderText;
     if(!c.order.length)orderText='订单未开放';
     else orderText=c.order.map(item=>{const have=bag[item.id]??0;return item.id+'×'+item.num+(have<item.num?'（缺'+(item.num-have)+'）':'');}).join('、');
     const who=c.mine?'我'+(c.who?'·'+c.who:''):c.who||'空舱';
     let action='';
     if(c.free&&ship.boardable&&!ship.mine){
      const board=smallButton('上船');board.setAttribute('aria-label',ship.name+c.crewId+'号舱上船');
      if(aboardBlocking){board.disabled=true;board.title='已达同时乘坐上限 '+data.boarded+'/'+data.boardLimit+'，等本船开走后再上';}
      board.onclick=()=>{
       if(current!==account||snapshot.paused||disconnected.has(account)||board.disabled)return;
       const body=el('div');body.append(el('p','',ship.name+' '+c.crewId+' 号舱（'+ship.state+'）'));
       const lack=c.order.filter(item=>(bag[item.id]??0)<item.num);
       body.append(el('p','',c.order.length?'需备货：'+c.order.map(item=>item.id+'×'+item.num).join('、'):'该舱订单未开放'));
       if(lack.length)body.append(el('p','bad','背包不足：'+lack.map(item=>item.id+'（缺'+(item.num-(bag[item.id]??0))+'）').join('、')));
       body.append(el('p','dim','占舱后无法退舱，货物从背包消耗；确认后上船。'));
       openConfirm('上船占舱',[body],async()=>{
        if(current!==account||snapshot.paused||disconnected.has(account))throw Error('账号状态已变化，请刷新后再试');
        board.disabled=true;
        try{await call('/api/guild/ship/board',{method:'POST',body:JSON.stringify({confirm:true,shipId:ship.shipId,crewId:c.crewId})});}
        finally{if(current===account)await refreshProgression('guild-ship');}
       });
      };
      action=board;
     }
     const order = el('div','',orderText);
     if (c.replenishment) order.append(el('div','dim',c.replenishment.diamonds === null
       ? '部分材料无补购参考价' : '补购参考 '+fmt(c.replenishment.diamonds)+' 钻'));
     return [c.crewId+' 号舱',who,order,action];
    });
   cell.append(table(['舱位','占舱人','订单 / 库存','操作'],cabinRows));
  }
  shipRows[index].after(row);
 }
 box.append(main);
}
