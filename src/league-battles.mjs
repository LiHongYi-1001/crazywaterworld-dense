import{read,table,clock,dayOf,natural,positive,moduleOpen,waiting}from './activity-actions.mjs';import{exactAutomationId,automationWireId}from './automation-policy.mjs';
import { claimableLeaguePassTiers } from './missing-rewards.mjs';
import { compareLeagueOrders, readLeagueInfo, recoverLeagueOrder, withLeagueOrder } from './league-order.mjs';
const hours=time=>{const sec=(time+28800)%86400;return sec>=21600&&sec<86370;};
const fightDate = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const fightResult = win => win === 1 ? '获胜' : '未获胜';
const reportIds = records => Array.isArray(records)
  ? [...new Set(records.map(row => exactAutomationId(row?.reportId)).filter(Boolean))] : [];
const validWin = reply => Object.hasOwn(reply, 'win') && natural(reply.win) && reply.win <= 2;
const leagueScope = (player, settle) => {
  const world = exactAutomationId(player?.worldId), id = exactAutomationId(player?.playerId);
  return world && id ? 'league:' + world + ':' + id + ':' + (settle ?? '') : null;
};

function opponentSnapshot(name, world, power) {
  const worldId = exactAutomationId(world), powerId = exactAutomationId(power);
  return typeof name === 'string' && name.trim() && worldId && powerId ? { name, worldId, power: powerId } : null;
}

async function matchLeagueReport(client, reports, usedIds, entry) {
  const { details, recordedAt, settle } = entry;
  if (!positive(recordedAt)) return { reason: '账本缺少原挑战时间' };
  const from = Math.floor(recordedAt / 1000);
  const receipt = Array.isArray(details.receiptIds) && details.receiptIds.length;
  // 旧账本记的是发出前的预留时间。只核对当时的短时间窗口。
  const near = reports.filter(row => row?.isAttack === true && positive(row.fightTime)
    && row.fightTime >= from && (receipt || row.fightTime <= from + 30) && row.fightTime < settle);
  if (!near.length) return { reason: '游戏返回的战报里没有该时段的主动挑战' };
  let candidates = near.map(row => ({ row, ids: reportIds(row.records) }))
    .filter(({ row, ids }) => validWin(row) && ids.length && ids.every(id => !usedIds.has(id)));
  if (!candidates.length) return { reason: '该时段战报缺少可核对的编号或胜负，或已用于结算其他挑战' };

  if (receipt) {
    candidates = candidates.filter(({ row, ids }) => row.win === details.receiptWin
      && details.receiptIds.every(id => ids.includes(id)));
  } else {
    const target = exactAutomationId(details.target);
    if (!target) return { reason: '账本缺少原对手编号' };
    let opponent = opponentSnapshot(details.opponent?.name, details.opponent?.worldId, details.opponent?.power);
    if (!opponent) {
      // 历史列表没有对手编号。旧记录按保存的编号读取对手资料，再与战报快照交叉核对。
      try {
        const profile = await client.request('OtherPlayerInfoRequest', { playerId: automationWireId(target) }, 'OtherPlayerInfoResponse', 8000);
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
  return { evidence: { battleAt: row.fightTime, win: row.win, settledReportIds: ids } };
}

export async function readPendingLeagueFights(client, player, ledger) {
  const prefix = leagueScope(player);
  if (!prefix) return [];
  const records = ledger.keyRecords(), entries = [];
  for (const [key, record] of Object.entries(records)) {
    const details = record.details;
    if (record.confirmed || details?.kind !== 'fight' || typeof details.scope !== 'string' || !details.scope.startsWith(prefix)) continue;
    const settle = Number(details.scope.slice(prefix.length));
    if (!positive(settle) || !key.startsWith(details.scope + ':fight:')) continue;
    entries.push({ key, id: record.id, details, settle, recordedAt: ledger.reservationTime(key) });
  }
  if (!entries.length) return [];

  let reports, failure;
  try {
    const reply = await client.request('LeagueReportListRequest', {}, 'LeagueReportListResponse', 8000);
    if (Array.isArray(reply?.reports)) reports = reply.reports;
    else failure = '游戏返回的战报列表不完整';
  } catch { failure = '读取游戏战报失败，等待下次核对'; }
  const usedIds = new Set(Object.values(records).filter(record => record.confirmed)
    .flatMap(record => record.details?.settledReportIds ?? record.details?.receiptIds ?? []));
  const results = [];
  for (const entry of entries) {
    const match = failure ? { reason: failure } : await matchLeagueReport(client, reports, usedIds, entry);
    results.push({ ...entry, ...match });
  }
  const claims = new Map();
  for (const entry of results) for (const id of entry.evidence?.settledReportIds ?? []) claims.set(id, (claims.get(id) ?? 0) + 1);
  return results.map(entry => {
    const duplicate = entry.evidence?.settledReportIds.some(id => claims.get(id) > 1);
    const evidence = duplicate ? undefined : entry.evidence;
    const reason = duplicate ? '同一战报对应多笔待核实挑战' : entry.reason;
    const at = positive(entry.recordedAt) ? fightDate.format(entry.recordedAt) + ' 的挑战' : '前次挑战';
    const historical = !!exactAutomationId(entry.details.target) && positive(entry.recordedAt) && dayOf(entry.recordedAt / 1000) < dayOf(clock(client))
      && Number(entry.key.split(':').at(-2)) === dayOf(entry.recordedAt / 1000);
    const text = evidence ? at + ' · 战报已核实，' + fightResult(evidence.win)
      : at + (historical ? '历史结果待核实 · ' : '待核实 · ') + reason;
    return { ...entry, evidence, historical, text };
  });
}

export function pendingLeagueRefresh(player, state, ledger, now) {
  if (!state.info) return null;
  const scope = leagueScope(player, state.info.settleTime);
  for (const [key, record] of Object.entries(ledger.keyRecords())) {
    if (record.confirmed || record.details?.kind !== 'refresh' || record.details.scope !== scope) continue;
    const at = ledger.reservationTime(key);
    return {
      key,
      verified: positive(at) && dayOf(Math.floor(at / 1000)) === dayOf(now)
        && natural(record.details.before) && state.rivals.refreshTimes > record.details.before,
    };
  }
  return null;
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

export async function readLeagueBattles(client,config,player,options,excludedTargets=[],{preview=false,omitRivals=false}={}){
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
  if(!positive(info.settleTime)||info.settleTime<=clock(client)||!positive(info.mine?.power)||!owned||!positive(teams)||!Array.isArray(info.ownFormations)||info.ownFormations.length<teams||!Array.isArray(rivals?.rivals)||!natural(rivals.refreshTimes)||!natural(points))return{...view,actions:[],notes:['积分赛编队、挑战券、结算时间或对手数据未确认']};
  const candidates=rivals.rivals.filter(r=>exactAutomationId(r.playerId)&&exactAutomationId(r.playerId)!==mine&&!excludedTargets.includes(exactAutomationId(r.playerId))&&positive(r.power)&&natural(r.score)&&info.mine.power*100>=r.power*options.minPowerPercent).sort((a,b)=>b.score-a.score||a.power-b.power);
  const notes=[];if(points<1+options.keepPoints)notes.push('挑战券不足或达到保留线');if(!candidates.length)notes.push('没有满足战力比例且无历史待核实记录的对手');
  if(excludedTargets.length)notes.push('旧日挑战保留待核实，本期避开其对手；今日新挑战按原日限检查');
  const order = (preview || options.autoOrder) && points >= 1 + options.keepPoints
    ? await compareLeagueOrders(client,config,player,info,candidates) : null;
  if (preview && order) {
    const { best, reason, compared, total } = order;
    view.overview.order = best ? { name:best.name, order:best.order, own:best.own, rival:best.rival,
      wins:best.wins, compared, total } : { reason };
  }
  const proposal = options.autoOrder ? order?.best : null;
  const chosen = options.autoOrder ? proposal && proposal.wins >= Math.ceil(teams/2)
    && candidates.find(row => exactAutomationId(row.playerId) === proposal.id) : candidates[0];
  if (options.autoOrder && order && !chosen) notes.push(order.reason || '当前对手暂无预计能争胜或争平的队序');
  const actions=chosen&&points>=1+options.keepPoints?[{kind:'leagueFight',playerId:exactAutomationId(chosen.playerId),worldId:exactAutomationId(chosen.worldId),name:chosen.nickname,power:chosen.power,score:chosen.score,label:'积分赛挑战 '+chosen.nickname,costs:[{id:'LEAGUE_POINT',num:1}]}]:[];
  return{info,rivals,points,actions,notes,proposal,orderPending:!!(options.autoOrder&&order?.pending),...view};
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
    if (!enabled() || !client.connected || getSettings() !== initial || !options.enabled) return;
    const current = ledger.keyRecords();
    let handled = false;
    for (const entry of pendingFights) {
      if (current[entry.key]?.id !== entry.id || current[entry.key].confirmed) continue;
      if (entry.evidence) {
        ledger.resolveKey(entry.key, true, { ...entry.details, ...entry.evidence });
        report({ label: ctx.label, ok: true, status: 'confirmed', reason: entry.text + '，已结算原记录' });
        handled = true;
      } else if (!entry.historical && entry.settle > clock(client)) {
        report({ label: ctx.label, skipped: true, status: 'pending', reason: entry.text + '，暂停今日新增挑战和刷新' });
        handled = true;
      }
    }
    if (handled) return;
  }
  const excludedTargets=pendingFights.filter(entry=>!entry.evidence&&entry.historical&&entry.settle>clock(client)).map(entry=>entry.details.target);
  const state=await readLeagueBattles(client,config,player,options,excludedTargets);
  if(!state.info)return waiting(ctx,state.notes.join('；'));
  const scope=leagueScope(player,state.info.settleTime);
  if (!scope) return waiting(ctx,'积分赛区服或角色身份未确认');
  const refresh = pendingLeagueRefresh(player,state,ledger,clock(client));
  if (refresh) {
    if (refresh.verified && allowed()) {
      ledger.resolveKey(refresh.key,true);
      report({label:ctx.label,ok:true,reason:'已核实前次免费刷新'});
    } else report({label:ctx.label,skipped:true,status:'pending',reason:'前次免费刷新待核实，缺少同日刷新次数增加的证据，暂停新增挑战和刷新'});
    return;
  }
  const action=state.actions[0];
  if(!action){
    if(state.orderPending||!options.dailyLimit||(ledger.snapshot().counters.leagueFights??0)>=options.dailyLimit||!options.freeRefresh||!options.refreshDailyLimit||!natural(state.rivals?.refreshTimes)||state.rivals.refreshTimes>1||state.points<1+options.keepPoints)return waiting(ctx,state.notes.join('；')||'等待对手刷新，不使用付费刷新');
    const fresh=await read(client,'LeagueRefreshRival',{isRefresh:false});if(!allowed()||fresh.refreshTimes!==state.rivals.refreshTimes)return;
    const key=scope+':refresh:'+dayOf(clock(client))+':'+fresh.refreshTimes;if(ledger.hasKey(key))return waiting(ctx,'此免费刷新已有记录，等待核实');let ticket;
    try{ticket=ledger.reserve({leagueFreeRefresh:1},{leagueFreeRefresh:options.refreshDailyLimit},{},{uniqueKey:key,details:{scope,kind:'refresh',before:fresh.refreshTimes}});}catch(error){return waiting(ctx,error.message);}
    try{const reply=await client.request('LeagueRefreshRivalRequest',{isRefresh:true},'LeagueRefreshRivalResponse',8000,{beforeSend:()=>{if(!allowed())throw Object.assign(new Error('积分赛刷新已取消'),{notSent:true});return true;}});if(!Array.isArray(reply.rivals)||reply.refreshTimes<=fresh.refreshTimes)throw new Error('刷新次数未确认');ledger.confirm(ticket);report({label:ctx.label,ok:true,reason:'已使用服务器确认的免费刷新'});}
    catch(error){const reject=error.notSent||(error.prompt&&error.request==='LeagueRefreshRivalRequest');if(reject)ledger.cancel(ticket);report({label:ctx.label,ok:false,status:reject?'rejected':'unknown',error:error.message});}return;
  }
  if(!options.dailyLimit)return waiting(ctx,'积分赛每日挑战上限为0');
  const fresh=await readLeagueBattles(client,config,player,options,excludedTargets);
  if(!allowed()||fresh.info?.settleTime!==state.info.settleTime||!fresh.actions.some(r=>r.playerId===action.playerId&&r.power===action.power&&r.score===action.score))return waiting(ctx,'对手、编队或活动状态已变化');
  const fight = async pointsBefore => {
  if (!allowed()) return waiting(ctx,'积分赛挑战条件已变化');
  const count=ledger.snapshot().counters.leagueFights??0,key=scope+':fight:'+dayOf(clock(client))+':'+count;
  if(ledger.hasKey(key))return waiting(ctx,'此挑战已有记录');let ticket;
  const target = fresh.actions.find(row => row.playerId === action.playerId);
  const details = {scope,kind:'fight',target:action.playerId,points:pointsBefore,
    opponent:opponentSnapshot(target.name,target.worldId,target.power)};
  try{ticket=ledger.reserve({leagueFights:1},{leagueFights:options.dailyLimit},{},{uniqueKey:key,details});}catch(error){return waiting(ctx,error.message);}
  try{
    const reply=await client.request('LeagueFightRequest',{playerId:automationWireId(action.playerId)},'LeagueFightResponse',15000,{beforeSend:()=>{if(!allowed())throw Object.assign(new Error('积分赛挑战已取消'),{notSent:true});return true;}});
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
    const current = await readLeagueBattles(client,config,player,{...options,autoOrder:false},excludedTargets);
    const rival = current.rivals?.rivals?.find(row => exactAutomationId(row.playerId) === action.playerId
      && row.power === action.power && row.score === action.score);
    if (!allowed() || current.info?.settleTime !== fresh.info.settleTime || !rival || current.points < 1 + options.keepPoints)
      return waiting(ctx,'换位后对手、挑战券或赛期已变化');
    const { best } = await compareLeagueOrders(client,config,player,current.info,[rival]);
    if (!best || best.moves || best.wins !== proposal.wins || best.rival.some((power,i) => power !== proposal.rival[i])
      || best.own.some((power,i) => power !== proposal.own[proposal.order[i]-1])) return waiting(ctx,'换位后分队战力已变化');
    return fight(current.points);
  });
}
