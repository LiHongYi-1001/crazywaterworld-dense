let seasonSection = 'overview', seasonRequest = null;
const seasonTabs = [...document.querySelectorAll('[data-season-view]')];
const seasonNumberText = amount => amount == null ? '—' : BigInt(amount).toLocaleString('zh-CN');
const seasonRankingText = row => row?.status || (row ? '第 ' + row.rank + ' 名 · ' + seasonNumberText(row.score) : '未上榜');

function refreshSeasonView(queryApi = call) {
  const account = current, view = seasonSection, status = $('season-status'), result = $('season-result');
  const active = () => account === current && view === seasonSection && !$('tab-season').classList.contains('hidden');
  if (!active()) return;
  clear(result);
  status.className = 'dim';
  if (!account || !snapshot.connected || snapshot.paused) {
    seasonRequest = null;
    status.textContent = '连接当前角色后可查看赛季';
    return;
  }
  const request = { account, view };
  seasonRequest = request;
  status.textContent = '正在读取…';
  const params = new URLSearchParams({ account, view });
  void queryApi('/api/season/view?' + params, undefined, { quiet:true }).then(data => {
    if (!active() || seasonRequest !== request) return;
    if (view === 'team') {
      status.textContent = data.status;
      renderSeasonTeam(data,result,() => active() && seasonRequest === request,refreshSeasonView);
      return;
    }
    status.textContent = data.season ? '第 ' + data.season + ' 赛季' : '赛季编号待同步';
    if (view === 'overview') {
      result.append(table(['项目','当前'], [
        ['个人功勋',seasonRankingText(data.merit)], ['个人科技',seasonRankingText(data.tech)],
        ['所在联盟',seasonRankingText(data.guild)], ['中期结算',when(data.midEndTime) || '待同步'],
        ['赛季结算',when(data.endTime) || '待同步'],
      ]));
    } else if (view === 'mail') {
      result.append(el('p','','未领取功勋 ' + seasonNumberText(data.pending)));
      result.append(data.sources.length
        ? table(['来源','收到时间','功勋'], data.sources.map(row => [row.label, when(row.time) || '—', seasonNumberText(row.amount)]))
        : el('p','dim','暂无未领功勋'));
    } else {
      result.append(el('p','dim','本人 · ' + seasonRankingText(data.mine)));
      result.append(data.rows.length
        ? table(['名次','玩家',view === 'merit' ? '功勋' : '科技点'], data.rows.map(row => [row.rank,row.name,seasonNumberText(row.score)]))
        : el('p','dim','当前暂无榜单记录'));
    }
  }).catch(error => {
    if (active() && seasonRequest === request) {
      status.className = 'warn';
      status.textContent = error.message;
    }
  });
}

function selectSeasonView(button) {
  seasonSection = button.dataset.seasonView;
  for (const tab of seasonTabs) {
    tab.setAttribute('aria-selected', String(tab === button));
    tab.tabIndex = tab === button ? 0 : -1;
  }
  $('season-result').setAttribute('aria-labelledby', button.id);
  refreshSeasonView();
}
for (const [index,button] of seasonTabs.entries()) {
  button.onclick = () => selectSeasonView(button);
  button.onkeydown = event => {
    const next = { ArrowLeft:index - 1, ArrowRight:index + 1, Home:0, End:seasonTabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const tab = seasonTabs[(next + seasonTabs.length) % seasonTabs.length];
    tab.focus({ preventScroll:true });
    selectSeasonView(tab);
  };
}
$('season-refresh').onclick = () => refreshSeasonView(manualRefreshCall);
