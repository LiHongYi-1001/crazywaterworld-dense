let expeditionRequest = null, expeditionSelection = null, expeditionRunning = false;
let expeditionAccess = null;
const expeditionVisible = () => !$('tab-stages').classList.contains('hidden');
let expeditionInView = typeof IntersectionObserver !== 'function';

function setExpeditionAccess(account, requiredLevel) {
  if (expeditionAccess?.account === account && expeditionAccess.requiredLevel === requiredLevel) return;
  expeditionAccess = {account,requiredLevel};
  refreshExpeditionWorkbench();
}

function refreshExpeditionWorkbench(force = false, queryApi = call) {
  const account = current, status = $('expedition-work-status'), root = $('expedition-work-content');
  const refresh = $('expedition-work-refresh');
  if (!expeditionVisible()) return;
  if (root.dataset.owner !== (account || '')) {
    clear(root); root.dataset.owner = account || ''; expeditionRunning = false;
    expeditionRequest = null;
    status.textContent = '尚未读取远征';
  }
  const required = expeditionAccess?.account === account ? expeditionAccess.requiredLevel : null;
  const level = snapshot.roleLevel;
  const connected = !!account && snapshot.connected && !snapshot.paused;
  const known = Number.isSafeInteger(required) && required > 0 && Number.isSafeInteger(level) && level > 0;
  refresh.disabled = !connected || !known || level < required;
  if (refresh.disabled) {
    expeditionRequest = null;
    expeditionRunning = false;
    clear(root);
    status.textContent = !connected ? '连接当前角色后查看远征' : !known ? '等待同步远征开放条件' : '远征 ' + required + ' 级开放 · 当前 ' + level + ' 级';
    return;
  }
  if (expeditionRequest?.account === account || !force && !expeditionInView) return;
  const read = {account};
  expeditionRequest = read;
  if (!root.childElementCount) status.textContent = '正在读取远征…';
  void queryApi('/api/expedition/workbench',undefined,{quiet:true}).then(data => {
    if (expeditionRequest !== read || current !== account || !expeditionVisible()) return;
    if (data.locked) {
      expeditionAccess = {account,requiredLevel:data.requiredLevel};
      expeditionRunning = false;
      clear(root);
      refresh.disabled = true;
      status.textContent = data.reason;
      return;
    }
    expeditionRunning = data.task.running;
    status.textContent = data.task.status || (data.pending ? '前次远征操作待确认' : '远征状态已同步');
    renderExpeditionWorkbench(root, account, data);
  }).catch(error => {
    if (expeditionRequest !== read || current !== account || !expeditionVisible()) return;
    expeditionRunning = false;
    clear(root);
    status.textContent = error.message;
  }).finally(() => { if (expeditionRequest === read) expeditionRequest = null; });
}

function renderExpeditionWorkbench(root, account, data) {
  clear(root);
  const scope = [account,data.world,data.role].join(':');
  const chosen = expeditionSelection?.scope === scope ? expeditionSelection
    : {scope,raidId:data.targetRaid,stage:data.targetStage,presets:[...(data.presetIds ?? [])],buffIds:data.buffOrder.map(Number)};
  expeditionSelection = chosen;
  if (data.active) chosen.raidId = data.raidId;
  const raid = data.raids.find(row=>row.id===data.raidId);
  const summary = el('div','expedition-work-summary');
  summary.append(el('strong','',raid?.name ?? '尚未开启远征'));
  if (raid) summary.append(el('span','dim',`已通过 ${data.passed} / ${data.total} 关`));
  if (data.active) summary.append(el('span','dim','重置 ' + when(data.endTime)));
  if (data.pass) summary.append(el('span','dim','战令 ' + fmt(data.pass.score) + ' 分'));
  root.append(summary);

  const layout = el('div','expedition-work-layout');
  const plan = el('div','expedition-work-section'), progress = el('div','expedition-work-section');
  plan.append(el('h3','','出征配置'));
  progress.append(el('h3','','远征状态'));
  layout.append(plan,progress);
  root.append(layout);
  const busy = data.task.running;
  const locked = busy || data.pending;
  const pick = el('select','config-select'); pick.setAttribute('aria-label','远征副本');
  for (const row of data.raids) {
    const option=el('option','',row.name + (row.available?'':' · 未解锁'));
    option.value=String(row.id); option.disabled=!row.available && row.id!==data.raidId; pick.append(option);
  }
  const stage = el('input','config-input'); stage.type='number'; stage.min='1'; stage.required=true;
  stage.setAttribute('aria-label','目标关数');
  const firstAvailable = data.raids.find(row=>row.available);
  const chooseRaid = () => {
    const raid=data.raids.find(row=>row.id===Number(pick.value));
    chosen.raidId=raid?.id;
    const max=raid?.total??0;
    stage.max=String(max);
    chosen.stage=chosen.stage>0?Math.min(chosen.stage,max):max;
    stage.value=String(chosen.stage);
  };
  pick.value=String(data.raids.some(row=>row.id===chosen.raidId)?chosen.raidId:firstAvailable?.id??'');
  pick.onchange=chooseRaid; stage.oninput=()=>{chosen.stage=Number(stage.value);};
  chooseRaid();
  const raidField=el('label','','副本'), stageField=el('label','','目标关数');
  raidField.append(pick); stageField.append(stage);
  const inputs=el('div','expedition-work-inputs'); inputs.append(raidField,stageField); plan.append(inputs);
  pick.disabled=locked||data.active; stage.disabled=locked;

  for (const [index,label] of ['主力阵容','后备阵容'].entries()) {
    const field=el('label','expedition-work-preset',label), select=el('select','config-select');
    select.setAttribute('aria-label',label);
    const blank=el('option','',index===0?'当前游戏阵容':'未选择'); blank.value=''; select.append(blank);
    for (const row of data.presets) { const option=el('option','',row.name); option.value=row.id; select.append(option); }
    select.value=chosen.presets[index];
    if (select.selectedIndex < 0) select.value='';
    const members=el('div','expedition-work-members');
    const showMembers=()=>{
      clear(members);
      for (const hero of data.presets.find(row=>row.id===select.value)?.members??[]) {
        const item=el('span'); item.append(iconEl(hero.icon,26,hero.name,true),el('small','',hero.name)); members.append(item);
      }
    };
    select.onchange=()=>{chosen.presets[index]=select.value;showMembers();};
    select.disabled=locked;
    field.append(select,members); plan.append(field); showMembers();
  }

  const buffPanel=el('details','expedition-work-detail'); buffPanel.append(el('summary','','增益优先级'));
  const buffPick=el('select','config-select'); buffPick.setAttribute('aria-label','添加增益优先级');
  const buffList=el('ol','expedition-buff-list');
  const paintBuffs=()=>{
    const names=new Map(data.buffs.map(row=>[row.id,row.name]));
    chosen.buffIds=chosen.buffIds.filter(id=>names.has(id));
    clear(buffList);
    for (const [index,id] of chosen.buffIds.entries()) {
      const row=el('li'), up=smallButton('上移'), remove=smallButton('移除');
      up.disabled=locked||index===0; remove.disabled=locked;
      up.setAttribute('aria-label','上移'+names.get(id)); remove.setAttribute('aria-label','移除'+names.get(id));
      up.onclick=()=>{[chosen.buffIds[index-1],chosen.buffIds[index]]=[id,chosen.buffIds[index-1]];paintBuffs();};
      remove.onclick=()=>{chosen.buffIds.splice(index,1);paintBuffs();};
      row.append(el('span','',names.get(id)),up,remove); buffList.append(row);
    }
    clear(buffPick);
    const empty=el('option','','选择优先增益'); empty.value=''; buffPick.append(empty);
    for (const row of data.buffs.filter(row=>!chosen.buffIds.includes(row.id))) {
      const option=el('option','',row.name); option.value=String(row.id); buffPick.append(option);
    }
  };
  buffPick.onchange=()=>{if(buffPick.value){chosen.buffIds.push(Number(buffPick.value));paintBuffs();}};
  buffPick.disabled=locked;
  buffPanel.append(buffList,buffPick); plan.append(buffPanel); paintBuffs();

  const active=()=>account===current&&expeditionVisible();
  const start=(mode,label) => {
    const button=smallButton(label);
    button.disabled=locked;
    button.onclick=()=>{
      if(!active()||(mode==='push'&&!stage.reportValidity()))return;
      const draft={mode,confirm:true,world:data.world,role:data.role,raidId:Number(pick.value),targetStage:Number(stage.value),
        presets:chosen.presets.filter(Boolean),buffIds:[...chosen.buffIds]};
      openConfirm(label,[el('p','',mode==='push'?'按所选副本、阵容和目标继续挑战，战果待确认时会暂停。':'确认对所选远征副本执行此操作？')],async()=>{
        if(!active())return;
        const result=await call('/api/expedition/workbench/start',{method:'POST',body:JSON.stringify(draft)});
        if(active()){expeditionRunning=result.running;refreshExpeditionWorkbench();}
      });
    };
    return button;
  };
  const actions=el('div','bar expedition-work-actions');
  actions.append(start('push',data.active?'继续推关':'开始推关'),start('claim','领取奖励'));
  if(data.raids.find(raid=>raid.id===chosen.raidId)?.cleared&&!data.active)actions.append(start('sweep','扫荡'));
  const stop=smallButton(data.task.stopping?'暂停中…':'暂停手动远征');
  stop.disabled=!busy||data.task.stopping;
  stop.onclick=async()=>{
    if(!active())return;
    try{ await call('/api/expedition/workbench/stop',{method:'POST',body:'{}'}); refreshExpeditionWorkbench(); }
    catch(error){ reportError(error); }
  };
  actions.append(stop);
  plan.append(actions);

  const name=id=>data.buffs.find(row=>row.id===id)?.name??'增益 '+id;
  if(data.choices.length)progress.append(el('p','dim','待选增益 · '+data.choices.map(name).join('、')));
  if(data.activeBuffs.length)progress.append(el('p','dim','已选增益 · '+data.activeBuffs.map(row=>name(row.buffId)+' ×'+row.num).join('、')));
  if(data.lineup.length)progress.append(el('p','dim','当前上阵 · '+data.lineup.map(hero=>hero.name).join('、')));
  if(data.roster.length){
    const health=el('details','expedition-work-detail');health.append(el('summary','','参战英雄生命'));
    health.append(table(['英雄','当前生命'],data.roster.map(hero=>[{cell:hero.icon,text:hero.name},hero.hp??'待同步'])));
    progress.append(health);
  }
  if(data.task.history.length){
    const history=el('div','expedition-work-history');
    for(const item of data.task.history)history.append(el('p',item.ok?'dim':'warn',when(item.at)+' · '+item.label+' · '+(item.reason||item.error||'已确认')));
    progress.append(history);
  }else if(data.notes.length)progress.append(el('p','dim',data.notes.join(' · ')));
}

if (typeof IntersectionObserver === 'function') {
  new IntersectionObserver(([entry])=>{
    expeditionInView = entry.isIntersecting;
    if (expeditionInView) refreshExpeditionWorkbench();
  }).observe($('challenge-expedition'));
}
$('expedition-work-refresh').onclick=()=>refreshExpeditionWorkbench(true,manualRefreshCall);
setInterval(()=>{if(expeditionRunning&&!document.hidden)refreshExpeditionWorkbench();},3000);
