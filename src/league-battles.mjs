import { limitOrUnlimited } from './configured-limits.mjs';
import{read,table,clock,dayOf,natural,positive,moduleOpen,waiting,digest}from './activity-actions.mjs';import{exactAutomationId,automationWireId}from './automation-policy.mjs';
import { claimableLeaguePassTiers, rewardData } from './missing-rewards.mjs';
import { compareLeagueOrders, readLeagueInfo, recoverLeagueOrder, withLeagueOrder } from './league-order.mjs';
import { leagueFightLimitText, leagueFightVerificationMs } from './automation-settings.mjs';
const hours=time=>{const sec=(time+28800)%86400;return sec>=21600&&sec<86370;};
const fightDate = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const fightResult = win => win === 1 ? '获胜' : '未获胜';
const reportIds = records => Array.isArray(records)
  ? [...new Set(records.map(row => exactAutomationId(row?.reportId)).filter(Boolean))] : [];
const validWin = reply => reply != null && Object.hasOwn(reply, 'win') && natural(reply.win) && reply.win <= 2;
const scoreFields = ['score', 'finalScore', 'rvScore', 'rvFinalScore'];
const leagueScope = (player, settle) => {
  const world = exactAutomationId(player?.worldId), id = exactAutomationId(player?.playerId);
  return world && id ? 'league:' + world + ':' + id + ':' + (settle ?? '') : null;
};
const leagueNow = client => Date.now() + (client.serverClockOffsetMs || 0);

async function requestLeagueVerification(client, deadline, name, body = {}) {
  const remaining = deadline - leagueNow(client);
  if (remaining <= 0) throw Error('积分赛挑战核实超时');
  return client.request(name + 'Request', body, name + 'Response', Math.min(8000, remaining), {
    beforeSend:() => leagueNow(client) < deadline,
  });
}

function opponentSnapshot(name, world, power) {
  const worldId = exactAutomationId(world), powerId = exactAutomationId(power);
  return typeof name === 'string' && name.trim() && worldId && powerId ? { name, worldId, power: powerId } : null;
}

function leagueReportFingerprint(row) {
  const opponent = opponentSnapshot(row.rvName, row.rvWorldId, row.rvPower);
  if (!opponent || !scoreFields.every(field => Object.hasOwn(row, field) && natural(row[field]))) return null;
  return digest([row.fightTime, opponent, ...scoreFields.map(field => row[field]), row.win]);
}

function leagueReportKeys(details) {
  const ids = details.settledReportIds ?? details.receiptIds ?? [];
  return details.settledReportFingerprint ? [...ids, 'report:' + details.settledReportFingerprint] : ids;
}

async function matchLeagueReport(client, reports, {settled, usedReports, readPoints}, entry) {
  const { details, recordedAt, settle, verifyUntil } = entry;
  const from = Math.floor(recordedAt / 1000);
  const receipt = Array.isArray(details.receiptIds) && details.receiptIds.length;
  // 旧账本记的是发出前的预留时间。只核对当时的短时间窗口。
  const near = reports.filter(row => row?.isAttack === true && positive(row.fightTime)
    && row.fightTime >= from && (receipt || row.fightTime <= from + 30) && row.fightTime < settle);
  if (!near.length) return { reason: '游戏返回的战报里没有该时段的主动挑战' };
  let candidates = near.map(row => ({ row, ids: reportIds(row.records) }));
  const savedOpponent = opponentSnapshot(details.opponent?.name, details.opponent?.worldId, details.opponent?.power);

  if (receipt) {
    candidates = candidates.filter(({ ids }) => details.receiptIds.every(id => ids.includes(id)));
  } else {
    const target = exactAutomationId(details.target);
    if (!target) return { reason: '账本缺少原对手编号' };
    let opponent = savedOpponent;
    if (!opponent) {
      // 历史列表没有对手编号。旧记录按保存的编号读取对手资料，再与战报快照交叉核对。
      try {
        const profile = await requestLeagueVerification(client, verifyUntil, 'OtherPlayerInfo', { playerId: automationWireId(target) });
        opponent = opponentSnapshot(profile?.nickname, profile?.worldId, profile?.power);
      } catch { return { reason: '旧记录缺少对手快照，按原编号读取对手资料失败' }; }
      if (!opponent) return { reason: '旧记录缺少对手快照，游戏返回的对手姓名、区服或战力不完整' };
    }
    candidates = candidates.filter(({ row }) => row.rvName === opponent.name
      && exactAutomationId(row.rvWorldId) === opponent.worldId && exactAutomationId(row.rvPower) === opponent.power);
  }
  if (candidates.length !== 1) return { reason: candidates.length
    ? '该时段有多份匹配战报，无法唯一确认'
    : '该时段的战报与原对手资料或回包编号不匹配' };
  const { row, ids } = candidates[0];
  if (!validWin(row)) return { reason: '原对手战报缺少可核对的胜负' };
  if (receipt && row.win !== details.receiptWin) return { reason: '游戏战报与原回包的胜负不一致' };
  const fingerprint = leagueReportFingerprint(row);
  const evidence = { battleAt: row.fightTime, win: row.win, settledReportIds: ids,
    ...(fingerprint && { settledReportFingerprint:fingerprint }) };
  if (leagueReportKeys(evidence).some(key => usedReports.has(key))) return { reason: '匹配战报已用于结算其他挑战' };
  if (ids.length) return { evidence };

  // 部分战报没有分队回放编号。只用原对手快照、完整积分明细和当日券差额共同核对。
  const now = clock(client), day = dayOf(now);
  if (!fingerprint || !savedOpponent || !positive(details.points) || settle <= now || dayOf(from) !== day || dayOf(row.fightTime) !== day
    || Number(entry.key.split(':').at(-2)) !== day) return { reason: '战报未返回回放编号，缺少同日补核所需的积分或原请求资料' };
  const mayBeSettled = settled.some(({ details:previous, day:previousDay }) => previous.scope === details.scope
    && (!natural(previousDay) || previousDay === day)
    && (previous.target === details.target || (previous.opponent?.name === savedOpponent.name
      && previous.opponent?.worldId === savedOpponent.worldId && previous.opponent?.power === savedOpponent.power))
    && (!positive(previous.battleAt) || previous.battleAt === row.fightTime));
  if (mayBeSettled) return { reason: '无回放编号的战报无法与同对手的已结算记录区分' };
  const points = await readPoints(verifyUntil);
  const checkedAt = clock(client);
  if (checkedAt >= settle || dayOf(checkedAt) !== day || points !== details.points - 1)
    return { reason: '战报未返回回放编号，未核对到同日挑战券恰好扣减 1 张' };
  return { evidence:{ ...evidence, ticketsAfter:points } };
}

export async function readPendingLeagueFights(client, player, ledger) {
  const prefix = leagueScope(player);
  if (!prefix) return [];
  const records = ledger.keyRecords({ kinds:['fight'] }), entries = [];
  const startedAt = leagueNow(client);
  for (const [key, record] of Object.entries(records)) {
    const details = record.details;
    if (record.confirmed || details?.kind !== 'fight' || typeof details.scope !== 'string' || !details.scope.startsWith(prefix)) continue;
    const settle = Number(details.scope.slice(prefix.length));
    if (!positive(settle) || !key.startsWith(details.scope + ':fight:')) continue;
    const archived = record.expired === true;
    if (archived && settle * 1000 <= startedAt) continue;
    const recordedAt = archived ? details.recordedAt : ledger.reservationTime(key);
    const verifyUntil = positive(recordedAt) ? recordedAt + leagueFightVerificationMs : null;
    entries.push({ key, id: record.id, details, settle, recordedAt, verifyUntil, archived });
  }
  if (!entries.length) return [];

  let reports, failure;
  const activeDeadlines = entries.filter(entry => !entry.archived && entry.verifyUntil > startedAt).map(entry => entry.verifyUntil);
  if (activeDeadlines.length) {
    try {
      const reply = await requestLeagueVerification(client, Math.min(...activeDeadlines), 'LeagueReportList');
      if (Array.isArray(reply?.reports)) reports = reply.reports;
      else failure = '游戏返回的战报列表不完整';
    } catch { failure = '读取游戏战报失败，等待下次核对'; }
  }
  const settled = Object.entries(records).filter(([,record]) => record.confirmed && record.details?.kind === 'fight'
    && typeof record.details.scope === 'string' && record.details.scope.startsWith(prefix))
    .map(([key,record]) => ({ details:record.details, day:Number(key.split(':').at(-2)) }));
  const usedReports = new Set(settled.flatMap(record => leagueReportKeys(record.details)));
  let points;
  const readPoints = deadline => points ??= requestLeagueVerification(client, deadline, 'AllResource')
    .then(resources => rewardData(resources)?.list?.find(row => row.res === 6)?.amount).catch(() => null);
  const results = [];
  for (const entry of entries) {
    const match = entry.archived || !(entry.verifyUntil > leagueNow(client))
      ? { reason:entry.details.verificationFailure }
      : !reports ? { reason:failure } : await matchLeagueReport(client, reports, {settled, usedReports, readPoints}, entry);
    results.push({ ...entry, ...match });
  }
  const claims = new Map();
  const claimedKeys = entry => entry.evidence ? leagueReportKeys(entry.evidence) : [];
  for (const entry of results) for (const id of claimedKeys(entry)) claims.set(id, (claims.get(id) ?? 0) + 1);
  const now = leagueNow(client);
  return results.map(entry => {
    const duplicate = claimedKeys(entry).some(id => claims.get(id) > 1);
    const evidence = duplicate ? undefined : entry.evidence;
    const reason = duplicate ? '同一战报对应多笔待核实挑战' : entry.reason;
    const at = positive(entry.recordedAt) ? fightDate.format(entry.recordedAt) + ' 的挑战' : '前次挑战';
    const historical = !!exactAutomationId(entry.details.target) && positive(entry.recordedAt) && dayOf(entry.recordedAt / 1000) < dayOf(now / 1000)
      && Number(entry.key.split(':').at(-2)) === dayOf(entry.recordedAt / 1000);
    const verificationExpired = entry.archived || !(entry.verifyUntil > now);
    const currentPeriod = entry.settle * 1000 > now;
    const blocksNewActions = !evidence && !historical && !verificationExpired && currentPeriod;
    const excludeOpponent = !evidence && !blocksNewActions && currentPeriod;
    const text = evidence ? at + ' · 战报已核实，' + fightResult(evidence.win)
      : verificationExpired ? at + ' · ' + (entry.verifyUntil ? '核实超时' : '账本缺少原挑战时间') + '，结果未知'
      : at + (historical ? '历史结果待核实' : '待核实') + '（截至 ' + fightDate.format(entry.verifyUntil) + '） · ' + reason;
    return { ...entry, evidence, reason, historical, verificationExpired, blocksNewActions, excludeOpponent, text };
  });
}

export function pendingLeagueRefresh(player, {info,rivals}, ledger, now) {
  if (!ledger || !info) return null;
  const scope = leagueScope(player, info.settleTime);
  const day = dayOf(now), prefix = scope + ':refresh:' + day + ':';
  // 刷新计数按游戏日重置。昨天的未决仍留在其原日期键，今天的计数不能作它的回执。
  const records = ledger.keyRecords({prefixes:[prefix],details:{scope,kind:'refresh'},unconfirmedOnly:true});
  const [entry] = Object.entries(records);
  if (!entry) return null;
  const [key, record] = entry, before = record.details.before;
  return { key, id:record.id, day, verified:natural(before) && key === prefix + before && rivals?.refreshTimes > before };
}

async function leagueOverview(client, config, info, points, owned) {
  const dan = id => table(config, 'LeagueDanCfg').find(row => row.dan === id)?.name ?? null;
  const amount = value => natural(value) ? value : null;
  const summary = {
    roomDan: dan(info.roomDan), predictDan: owned ? dan(info.predictDan) : null,
    rank: owned && positive(info.mine.rank) ? info.mine.rank : null,
    score: owned ? amount(info.mine.score) : null,
    tickets: amount(points), collect: owned ? amount(info.bonusItemNum) : null, passScore: null, claimableTiers: null,
  };
  if (owned && positive(info.settleTime) && Array.isArray(config?.tables?.LeaguePassCfg?.data)) {
    try {
      const pass = await read(client, 'LeagueBattlePassInfo');
      summary.passScore = amount(pass?.score);
      summary.claimableTiers = claimableLeaguePassTiers(config, info, pass).length;
    } catch { /* 战令单独待读，其他状态仍可展示。 */ }
  }
  return summary;
}

function freeRefreshState(options, rivals, player, info, ledger, now) {
  const scope = leagueScope(player, info.settleTime);
  const key = scope + ':refresh:' + dayOf(now) + ':' + rivals.refreshTimes;
  if (ledger?.hasKey(key)) return { pending:true, note:'已有本档免费刷新记录，等待名单更新' };
  if (!options.freeRefresh || !positive(limitOrUnlimited(options.refreshDailyLimit))) return { note:'未授权免费刷新' };
  if (rivals.refreshTimes > 1) return { note:'服务器免费刷新已用完' };
  const used = ledger?.snapshot().counters.leagueFreeRefresh ?? 0;
  if (used >= limitOrUnlimited(options.refreshDailyLimit)) return { note:'今日免费刷新额度已用完（' + used + '/' + options.refreshDailyLimit + '）' };
  return { available:true, key, note:'可先使用已有授权的免费刷新' };
}

export async function readLeagueBattles(client,config,player,options,excludedTargets=[],{preview=false,omitRivals=false,ledger,preferredId}={}){
  if(!moduleOpen(config,player,'跨服积分赛'))return{actions:[],notes:['跨服积分赛等级条件未满足']};
  const open=hours(clock(client)), openNote='等待积分赛开放时段 06:00–23:59:30';
  if(!open&&!preview)return{actions:[],notes:[openNote]};
  const info=await readLeagueInfo(client);
  let rivals;
  if(open&&!omitRivals){
    try{rivals=await read(client,'LeagueRefreshRival',{isRefresh:false});}
    catch(error){if(!preview)throw error;}
  }
  const resources=await read(client,'AllResource');
  const points=resources.list?.find(r=>r.res===6)?.amount,mine=exactAutomationId(player.playerId),teams=table(config,'LeagueDanCfg').find(r=>r.dan===info.roomDan)?.teamCount;
  const owned=mine&&exactAutomationId(info.mine?.playerId)===mine;
  const view=preview?{overview:await leagueOverview(client,config,info,points,owned)}:{};
  if(!open||omitRivals)return{...view,actions:[],notes:open?[]:[openNote]};
  const now = clock(client);
  if(!positive(info.settleTime)||info.settleTime<=now||!positive(info.mine?.power)||!owned||!positive(teams)||!positive(options.minPowerPercent)||!Array.isArray(info.ownFormations)||info.ownFormations.length<teams||!Array.isArray(rivals?.rivals)||!natural(rivals.refreshTimes)||!natural(points))return{...view,actions:[],notes:['积分赛编队、挑战券、结算时间或对手数据未确认']};
  const pendingRefresh = pendingLeagueRefresh(player,{info,rivals},ledger,now);
  if (pendingRefresh) {
    const reason=pendingRefresh.verified?'前次免费刷新已回读确认，等待挂机结算':'今日免费换敌待核实，缺少同日刷新次数增加的证据';
    return {...view,info,rivals,points,pendingRefresh,actions:[],notes:[reason]};
  }
  let unknownRival=false;
  const eligible = rivals.rivals.filter(row => {
    const id = exactAutomationId(row?.playerId);
    if(id===mine||excludedTargets.includes(id))return false;
    if(id&&positive(row.power)&&natural(row.score))return true;
    unknownRival=true;
    return false;
  }).sort((a,b)=>b.score-a.score||a.power-b.power);
  const candidates = [], aboveCap = [];
  for (const row of eligible) {
    const withinCap = BigInt(info.mine.power) * 100n >= BigInt(row.power) * BigInt(options.minPowerPercent);
    (withinCap ? candidates : aboveCap).push(row);
  }
  const ticketsReady = points >= 1 + options.keepPoints;
  const refresh = freeRefreshState(options,rivals,player,info,ledger,now);
  const fallbackAllowed = options.allowAboveCapTie === true && !unknownRival && !refresh.available && !refresh.pending
    && (options.autoOrder || !candidates.length);
  const fallback = fallbackAllowed ? aboveCap.filter(row => exactAutomationId(row.worldId)) : [];
  const requiredWins = Math.ceil(teams / 2);
  const notes = [];
  if (!ticketsReady) notes.push('挑战券不足或达到保留线');
  notes.push('总战力筛选线内 ' + candidates.length + '/' + eligible.length + ' 人');
  if(excludedTargets.length)notes.push('本期避开结果未确认的原对手，其余挑战仍按今日额度检查');
  // 关闭换位时按当前队序出战积分最高的线内对手，只预测该对局。
  const compareCandidates = options.autoOrder ? candidates : candidates.slice(0,1);
  const order = ticketsReady && (preview || options.autoOrder || fallback.length)
    ? await compareLeagueOrders(client,config,player,info,compareCandidates,{aboveCap:fallback,requiredWins,
      allowMoves:options.autoOrder === true,verifyRefresh:options.autoOrder && refresh.available,preferredId,advanceCursor:!preview && !preferredId}) : null;
  const inCap = options.autoOrder ? order?.best?.wins >= requiredWins
    && candidates.find(row => exactAutomationId(row.playerId) === order.best.id) : candidates[0];
  const beyond = !inCap && order?.fallback?.best?.wins >= requiredWins
    && fallback.find(row => exactAutomationId(row.playerId) === order.fallback.best.id);
  const chosen = inCap || beyond;
  const proposal = beyond ? order.fallback.best : inCap && options.autoOrder ? order.best : null;
  const orderPending = unknownRival || !!((options.autoOrder || fallback.length) && order?.pending);
  if(unknownRival)notes.push('有对手资料尚未完整返回');
  if (order?.compared !== undefined && order.total) notes.push('筛选线内分队战力已核对 ' + order.compared + '/' + order.total + ' 人');
  if (order?.fallback) notes.push('超线候选分队战力已核对 ' + order.fallback.compared + '/' + order.fallback.total + ' 人');
  if (beyond) notes.push('超出总战力筛选线，预计 ' + proposal.wins + '/' + teams + ' 路战力占优');
  if (!chosen && ticketsReady) {
    if (order?.reason) notes.push(order.reason);
    else if (!candidates.length && !fallback.length) notes.push('没有符合当前规则的对手');
    else notes.push('当前已核对的对手暂无可争胜或争平的队序');
    notes.push(refresh.available && orderPending ? '等待分队战力核对，暂缓免费刷新' : refresh.note);
    if (!refresh.available || orderPending) notes.push('保留挑战券');
  }
  if (preview && order) {
    const comparison = beyond ? order.fallback : order;
    const { best, compared, total } = comparison;
    if (chosen && best?.id === exactAutomationId(chosen.playerId)) view.overview.order = { name:best.name,
      order:best.order, own:best.own, rival:best.rival, wins:best.wins, compared, total,
      fixedOrder:!options.autoOrder, ...(beyond && {aboveCap:true}) };
    else if(order.reason)view.overview.order={reason:order.reason};
  }
  const actions=chosen&&ticketsReady?[{kind:'leagueFight',playerId:exactAutomationId(chosen.playerId),worldId:exactAutomationId(chosen.worldId),name:chosen.nickname,power:chosen.power,score:chosen.score,aboveCap:!!beyond,label:(beyond?'积分赛超线争平 ':'积分赛挑战 ')+chosen.nickname,costs:[{id:'LEAGUE_POINT',num:1}]}]:[];
  if (!actions.length && ticketsReady && refresh.available && !orderPending) {
    actions.push({kind:'leagueFreeRefresh',label:'免费换敌 1 次 · 消耗挑战券 0 张，换敌后再选择对手',costs:[]});
  }
  return{info,rivals,points,actions,notes,proposal,refresh,orderPending,...view};
}
export async function serviceLeagueBattles(client,config,{player,getSettings,ledger,enabled,report}){
  const initial=getSettings(),options=initial.leagueBattle;if(!options?.enabled||!ledger)return;
  const epoch=client.connectionEpoch, role=exactAutomationId(player.playerId), world=exactAutomationId(player.worldId);
  const canRestore=()=>client.connected&&client.connectionEpoch===epoch&&exactAutomationId(player.playerId)===role&&exactAutomationId(player.worldId)===world;
  const settingsStamp=JSON.stringify(options);
  const allowed=()=>enabled()&&canRestore()&&getSettings()===initial&&getSettings().leagueBattle===options
    &&JSON.stringify(options)===settingsStamp&&options.enabled&&hours(clock(client));
  const ctx={report,label:'跨服积分赛'};
  if (!enabled() || !client.connected) return;
  await recoverLeagueOrder(client,config,player,ledger,canRestore);
  const pendingFights = await readPendingLeagueFights(client, player, ledger);
  if (pendingFights.length) {
    if (!enabled() || !canRestore() || getSettings() !== initial || !options.enabled) return;
    const current = ledger.keyRecords({ kinds:['fight'], unconfirmedOnly:true });
    let handled = false;
    for (const entry of pendingFights) {
      if (current[entry.key]?.id !== entry.id || current[entry.key].confirmed) continue;
      if (entry.evidence) {
        if (ledger.resolveKey(entry.key, true, { ...entry.details, ...entry.evidence }, {expectedPendingId:entry.id}))
          report({ label: ctx.label, ok: true, status: 'confirmed', reason: entry.text + '，已结算原记录' });
        handled = true;
      } else if (entry.verificationExpired && !entry.archived && positive(entry.recordedAt)) {
        if (ledger.archiveLeagueFight(entry.key, entry.id, entry.reason ?? '已到核实截止时间'))
          report({ label:ctx.label, skipped:true, status:'unknown', reason:entry.text + '，保留原挑战次数和防重记录' });
      } else if (entry.blocksNewActions) {
        report({ label: ctx.label, skipped: true, status: 'pending', reason: entry.text + '，暂停今日新增挑战和刷新' });
        handled = true;
      }
    }
    if (handled) return;
  }
  const excludedTargets = pendingFights.filter(entry => entry.excludeOpponent).map(entry => entry.details.target);
  const state=await readLeagueBattles(client,config,player,options,excludedTargets,{ledger});
  if(!state.info)return waiting(ctx,state.notes.join('；'));
  const scope=leagueScope(player,state.info.settleTime);
  if (!scope) return waiting(ctx,'积分赛区服或角色身份未确认');
  const refresh = state.pendingRefresh;
  if (refresh) {
    if (refresh.verified && allowed() && refresh.day===dayOf(clock(client))) {
      if(ledger.resolveKey(refresh.key,true,undefined,{expectedRecordId:refresh.id}))
        report({label:ctx.label,ok:true,reason:'已核实前次免费刷新'});
    } else report({label:ctx.label,skipped:true,status:'pending',reason:state.notes.join('；')});
    return;
  }
  const used = ledger.snapshot().counters.leagueFights ?? 0;
  if (!limitOrUnlimited(options.dailyLimit) || used >= limitOrUnlimited(options.dailyLimit)) return waiting(ctx,leagueFightLimitText(used,options.dailyLimit));
  const action=state.actions[0];
  if(!action)return waiting(ctx,state.notes.join('；')||'等待对手刷新，保留挑战券');
  const fresh=await readLeagueBattles(client,config,player,options,excludedTargets,{ledger,preferredId:action.playerId});
  if(!allowed()||fresh.info?.settleTime!==state.info.settleTime)return waiting(ctx,'对手、编队或活动状态已变化');
  if(action.kind==='leagueFreeRefresh'){
    if(fresh.actions[0]?.kind!=='leagueFreeRefresh')return waiting(ctx,'最新名单或挑战条件已变化，保留免费换敌次数。'+fresh.notes.join('；'));
    const before=fresh.rivals.refreshTimes, day=dayOf(clock(client)), key=scope+':refresh:'+day+':'+before;
    if(key!==state.refresh.key||key!==fresh.refresh.key||ledger.hasKey(key))return waiting(ctx,'此免费刷新上限或记录已变化，等待核实');
    let ticket;
    try {
      ticket=ledger.reserve({leagueFreeRefresh:1},{leagueFreeRefresh:limitOrUnlimited(options.refreshDailyLimit)},{},
        {uniqueKey:key,details:{scope,kind:'refresh',before}});
    } catch(error) { return waiting(ctx,error.message); }
    const beforeSend=()=>{
      const now=clock(client);
      if(!allowed()||now>=state.info.settleTime||day!==dayOf(now))
        throw Object.assign(new Error('积分赛刷新已取消'),{notSent:true});
      return true;
    };
    try {
      const reply=await client.request('LeagueRefreshRivalRequest',{isRefresh:true},'LeagueRefreshRivalResponse',8000,{beforeSend});
      if(day!==dayOf(clock(client))||!Array.isArray(reply.rivals)||!natural(reply.refreshTimes)||reply.refreshTimes<=before)
        throw new Error('刷新次数未确认');
      ledger.confirm(ticket);
      report({label:ctx.label,ok:true,reason:'已使用服务器确认的免费刷新'});
    } catch(error) {
      const reject=error.notSent||(error.prompt&&error.request==='LeagueRefreshRivalRequest');
      if(reject)ledger.cancel(ticket);
      report({label:ctx.label,ok:false,status:reject?'rejected':'unknown',error:error.message});
    }
    return;
  }
  const target = fresh.actions.find(row=>row.playerId===action.playerId&&row.worldId===action.worldId
    &&row.power===action.power&&row.score===action.score&&row.aboveCap===action.aboveCap);
  if(!target)return waiting(ctx,'对手、编队或活动状态已变化');
  const fight = async pointsBefore => {
  if (!allowed() || fresh.info.settleTime <= clock(client)) return waiting(ctx,'积分赛挑战条件已变化');
  const count=ledger.snapshot().counters.leagueFights??0,key=scope+':fight:'+dayOf(clock(client))+':'+count;
  if(ledger.hasKey(key))return waiting(ctx,'此挑战已有记录');let ticket;
  const details = {scope,kind:'fight',target:action.playerId,points:pointsBefore,
    opponent:opponentSnapshot(target.name,target.worldId,target.power),...(target.aboveCap&&{aboveCap:true})};
  try{ticket=ledger.reserve({leagueFights:1},{leagueFights:limitOrUnlimited(options.dailyLimit)},{},{uniqueKey:key,details});}catch(error){return waiting(ctx,error.message);}
  try{
    const reply=await client.request('LeagueFightRequest',{playerId:automationWireId(action.playerId)},'LeagueFightResponse',15000,{beforeSend:()=>{if(!allowed()||fresh.info.settleTime<=clock(client))throw Object.assign(new Error('积分赛挑战已取消'),{notSent:true});return true;}});
    const battleConfirmed=exactAutomationId(reply?.lPlayer?.playerId)===exactAutomationId(player.playerId)
      && exactAutomationId(reply?.rPlayer?.playerId)===action.playerId && validWin(reply) && Array.isArray(reply.records);
    if (battleConfirmed) {
      const ids = reportIds(reply.records);
      if (ids.length) ledger.updateKeyDetails(key,{...details,receiptIds:ids,receiptWin:reply.win});
    }
    const resources=await read(client,'AllResource'),points=resources.list?.find(r=>r.res===6)?.amount;
    if(!battleConfirmed||!natural(points)||points>pointsBefore-1)throw new Error('积分赛战斗身份、结果或挑战券扣减未确认');
    ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed',reason:reply.win===1?'本次获胜':'本次挑战已确认，未获胜'});
  }catch(error){const reject=error.notSent||(error.prompt&&error.request==='LeagueFightRequest');if(reject)ledger.cancel(ticket);report({label:action.label,ok:false,status:reject?'rejected':'unknown',error:error.message});}
  };
  const proposal = fresh.proposal;
  if (!proposal?.moves) return fight(fresh.points);
  return withLeagueOrder(client,config,player,ledger,proposal,allowed,canRestore,async () => {
    const current = await readLeagueBattles(client,config,player,{...options,autoOrder:false,allowAboveCapTie:false},excludedTargets,{ledger});
    const rival = current.rivals?.rivals?.find(row => exactAutomationId(row.playerId) === action.playerId
      && exactAutomationId(row.worldId) === action.worldId && row.power === action.power && row.score === action.score);
    if (!allowed() || current.info?.settleTime !== fresh.info.settleTime || !rival || current.points < 1 + options.keepPoints)
      return waiting(ctx,'换位后对手、挑战券或赛期已变化');
    const { best } = await compareLeagueOrders(client,config,player,current.info,[rival]);
    if (!best || best.moves || best.wins !== proposal.wins || best.rival.some((power,i) => power !== proposal.rival[i])
      || best.own.some((power,i) => power !== proposal.own[proposal.order[i]-1])) return waiting(ctx,'换位后分队战力已变化');
    return fight(current.points);
  });
}
