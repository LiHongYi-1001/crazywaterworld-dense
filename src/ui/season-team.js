function renderSeasonTeam(view, root, currentView, refresh) {
  const canAct = view.open && !view.pending;
  const count = value => value == null ? '待同步' : seasonNumberText(value);
  const above = (value, minimum) => value != null && minimum != null && BigInt(value) >= BigInt(minimum);
  const request = async (action, payload) => {
    if (!currentView()) return;
    const controls = [...root.querySelectorAll('button:not([disabled])')];
    controls.forEach(button => { button.disabled = true; });
    try {
      const result = await call('/api/season/team/action', {method:'POST',body:JSON.stringify({
        confirm:true, action, teamId:view.team?.id, season:view.season, world:view.worldId, role:view.self.id, ...payload,
      })});
      if (!currentView()) return;
      showFeedback('season-team',result.message,result.confirmed?'success':'warning');
      if (result.stateChanged && result.data) renderSeasonTeam(result.data,clear(root),currentView,refresh);
      else refresh();
    } finally {
      controls.forEach(button => { button.disabled = false; });
    }
  };
  const actionButton = (label, action, message, payload) => {
    const button = smallButton(label);
    button.onclick = () => openConfirm(label, [el('p','',message)], () => request(action,payload));
    return button;
  };
  const editButton = (team = null) => {
    const label = team ? '编辑资料' : '创建战队';
    const button = smallButton(label);
    button.onclick = () => {
      const form = el('div','season-team-editor');
      const name = el('input'); name.maxLength = 24; name.required = true; name.value = team?.name ?? '';
      name.setAttribute('aria-label','战队名');
      const announcement = el('textarea'); announcement.maxLength = 200; announcement.value = team?.announcement ?? '';
      announcement.setAttribute('aria-label','战队公告');
      const approval = el('input'); approval.type = 'checkbox'; approval.checked = team?.approvalRequired ?? true;
      const nameLabel = el('label','', '战队名'), announcementLabel = el('label','', '战队公告');
      nameLabel.append(name); announcementLabel.append(announcement);
      const gate = el('label','bar'); gate.append(approval,'入队需要审批');
      form.append(nameLabel,announcementLabel,gate);
      if (!team) form.append(el('p','dim','创建费用 ' + count(view.fee) + ' 钻石，受钻石总权限和每日预算约束。'));
      openConfirm(label,[form],() => request(team?'update':'create',{
        name:name.value, announcement:announcement.value, approvalRequired:approval.checked,
        ...(!team && {confirmedRubyCost:view.fee}),
      }),team?'保存资料':'确认创建');
      const validate = () => { $('m-ok').disabled = !name.value.trim(); };
      name.oninput = validate;
      validate();
      name.focus();
    };
    return button;
  };

  const meta = el('div','season-team-meta');
  meta.append(el('strong','',view.season ? '目标赛季 S' + view.season : '赛季组队'));
  if (view.deadline) {
    const minutes = Math.ceil((view.deadline - view.now) / 60);
    const remaining = minutes > 0 ? ' · 剩余约 ' + (minutes>=60 ? Math.floor(minutes/60) + ' 小时 ' : '') + minutes%60 + ' 分' : '';
    meta.append(el('span','dim','自由组队截止 ' + when(view.deadline) + remaining));
  }
  if (view.nextStart) meta.append(el('span','dim','预计进入新赛季 ' + when(view.nextStart)));
  const detail = el('div','season-team-layout');
  const own = el('section','season-team-section');
  const teams = el('section','season-team-section');
  own.append(el('h3','','我的战队'));
  teams.append(el('h3','','战队列表'));
  detail.append(own,teams);
  root.append(meta,detail);

  const { team, self, limits } = view;
  if (view.pending) own.append(el('p','warn','前次创建战队的结果或钻石待核对'));
  if (team) {
    own.append(el('strong','season-team-name',team.name),
      el('p','dim',`${team.count} / ${team.capacity} 人 · 总战力 ${count(team.power)} · ${team.peak?'已报名巅峰':'未报名巅峰'}`));
    if (team.announcement) own.append(el('p','season-team-announcement',team.announcement));
    if (canAct) {
      const actions = el('div','bar');
      if (team.captain) actions.append(editButton(team),actionButton('解散战队','dissolve','解散「' + team.name + '」后，所有成员需要重新组队。'));
      else actions.append(actionButton('退出战队','leave','退出「' + team.name + '」？'));
      if (team.manages && team.peak) actions.append(actionButton('取消巅峰报名','leavePeak','取消本战队的巅峰战区报名？'));
      else if (team.manages && above(team.power,limits.peakPower) && limits.peakMembers !== null && team.count >= limits.peakMembers)
        actions.append(actionButton('报名巅峰战区','peak','确认用当前战队报名巅峰战区？'));
      own.append(actions);
    }
    const members = el('details','season-team-list');
    members.append(el('summary','','战队成员 · ' + team.members.length + ' 人'));
    members.append(table(['成员','战力','操作'],team.members.map(member => {
      const actions = el('div','season-team-buttons');
      const captain = member.id === team.leader?.id;
      if (canAct && member.id !== self.id && !captain) {
        if (team.captain) actions.append(actionButton(member.vice?'取消副队长':'任命副队长',member.vice?'demote':'promote','确认修改「' + member.name + '」的队内权限？',{memberId:member.id}));
        if (team.manages && (!member.vice || team.captain)) actions.append(actionButton('移出','kick','确认移出「' + member.name + '」？',{memberId:member.id}));
      }
      return [member.name + (captain?' · 队长':member.vice?' · 副队长':''),count(member.power),actions.childElementCount?actions:'—'];
    })));
    own.append(members);
    if (team.manages) {
      const applicants = el('details','season-team-list');
      applicants.append(el('summary','','入队申请 · ' + view.applicants.length + ' 条'));
      if (view.applicantIssue || !view.applicants.length) applicants.append(el('p','dim',view.applicantIssue || '暂无入队申请'));
      else applicants.append(table(['申请人','战力','操作'],view.applicants.map(member => {
        const actions=el('div','season-team-buttons');
        if (canAct && team.count < team.capacity) actions.append(actionButton('批准','approve','确认批准「' + member.name + '」入队？',{memberId:member.id}));
        if (canAct) actions.append(actionButton('拒绝','reject','确认拒绝「' + member.name + '」的申请？',{memberId:member.id}));
        return [member.name,count(member.power),actions.childElementCount?actions:'—'];
      })));
      own.append(applicants);
    }
  } else {
    own.append(el('p','dim','尚未加入战队'));
    if (canAct && above(self.power,limits.create)) own.append(editButton());
    else if (canAct) own.append(el('p','dim','创建战力要求 ' + count(limits.create)));
  }

  if (!view.teams.length) { teams.append(el('p','dim','暂无可查看的战队')); return; }
  const search = el('input'); search.type = 'search'; search.placeholder = '搜索战队或队长';
  search.setAttribute('aria-label','搜索战队或队长');
  const results = el('div','season-team-results');
  const rows = view.teams.map(row => {
    const name = el('div');
    name.append(el('strong','',row.name),el('small','dim',row.leader?.name ?? '队长待同步'));
    const reason = team ? '已入队' : row.count >= row.capacity ? '已满员' : !above(self.power,limits.apply) ? '战力未达标' : '';
    const apply = canAct && !reason ? actionButton(row.approvalRequired?'申请':'加入','apply','确认向「' + row.name + '」发起入队请求？',{teamId:row.id}) : reason || '—';
    return {search:[row.name,row.leader?.name,row.id].filter(Boolean).join(' ').toLowerCase(),cells:[name,`${row.count}/${row.capacity}`,count(row.power),apply]};
  });
  search.oninput = () => {
    const visible = rows.filter(row=>row.search.includes(search.value.trim().toLowerCase()));
    clear(results).append(visible.length ? table(['战队','人数','总战力','操作'],visible.map(row=>row.cells)) : el('p','dim','暂无符合搜索条件的战队'));
  };
  teams.append(search,results);
  search.oninput();
}
