import { createHash } from 'node:crypto';
import { automationWireId, exactAutomationId } from './automation-policy.mjs';
import { rewardData } from './missing-rewards.mjs';
import { formationSignature, getLineupCatalog, normalizeFormation, readGameLineupPetChoices, readLineupAsset, readLineupEditor, validateGameLineupChange } from './saved-lineups.mjs';

const orders = { 2:[[1,2],[2,1]], 3:[[1,2,3],[1,3,2],[2,1,3],[3,2,1],[2,3,1],[3,1,2]] };
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
// 仅保存挂机的续查位置与是否需要补查超线对手，分队战力和胜负结论每次重新读取。
const scanCursors = new WeakMap();
const positive = n => Number.isSafeInteger(n) && n > 0;
const actor = player => [player.worldId, player.playerId].map(exactAutomationId);
const orderKey = player => 'league-order:' + actor(player).join(':');
export async function readLeagueInfo(client) {
  const response = await client.request('LeagueInfoRequest', {}, 'LeagueInfoResponse', 8000);
  return { ...rewardData(response), ownFormations:response?.ownFormations };
}

export function leagueOrderState(config, player, info) {
  const role = actor(player);
  if (!role.every(Boolean) || exactAutomationId(info.mine?.playerId) !== role[1] || !positive(info.settleTime))
    throw Error('积分赛角色或赛期待同步');
  const count = config?.tables?.LeagueDanCfg?.data?.find(row => row.dan === info.roomDan)?.teamCount;
  const teams = [...(info.ownFormations ?? [])].sort((a,b) => a.index-b.index);
  if (!orders[count] || teams.length !== count || teams.some((row,i) => row.index !== i+1 || !row.heroPositions?.length))
    throw Error('请先在游戏中配齐积分赛队伍');
  const signatures = teams.map(formationSignature);
  if (new Set(signatures).size !== count) throw Error('积分赛队伍无法逐队区分');
  const token = createHash('sha256').update(JSON.stringify([role, info.settleTime, signatures])).digest('hex');
  return { role, settle:info.settleTime, teams, signatures, token };
}

function powerOrder(own, rival, keepOrder) {
  let best;
  for (const order of keepOrder ? orders[own.length].slice(0, 1) : orders[own.length]) {
    const wins = order.filter((index, slot) => own[index - 1] > rival[slot]).length;
    const moves = order.filter((index, slot) => index !== slot + 1).length;
    if (!best || wins > best.wins || wins === best.wins && moves < best.moves) best = { order, wins, moves };
  }
  return best;
}

export async function compareLeagueOrders(client, config, player, info, candidates, {
  aboveCap = [], requiredWins = Infinity, allowMoves = true, verifyRefresh = false, preferredId, advanceCursor = false,
} = {}) {
  let lineup;
  try { lineup = leagueOrderState(config,player,info); }
  catch (error) { return { reason:error.message, pending:true }; }
  if (!candidates.length && !aboveCap.length) return { reason:'当前没有符合战力条件的对手', compared:0, total:0 };
  const end = Date.now() + 6000;
  const read = (name, body) => client.request(name+'Request', body, name+'Response',
    Math.max(1, Math.min(2500, end-Date.now()))).then(rewardData);
  let attempts = 0;
  const unique = rows => [...new Map(rows.map(row => [exactAutomationId(row.playerId), row])).entries()].filter(([id]) => id);
  try {
    const roster = (await read('AllHero',{})).heroes;
    const power = new Map((roster ?? []).map(hero => [hero.heroId,hero.power]));
    const own = lineup.teams.map(team => {
      const values = team.heroPositions.map(slot => power.get(slot.heroId));
      return values.every(positive) ? values.reduce((sum, n) => sum+n,0) : null;
    });
    if (!own.every(positive)) return { reason:'本方分队战力待同步', pending:true };
    const cursors = { ...scanCursors.get(client) };
    if (advanceCursor) scanCursors.set(client,cursors);
    const recheckFallback = aboveCap.length > 0 && (cursors.retryFallback ||
      aboveCap.some(row => exactAutomationId(row.playerId) === preferredId));
    delete cursors.retryFallback;
    const scan = async (eligible, group) => {
      const start = Math.max(0,eligible.findIndex(([id]) => id === cursors[group]));
      const ordered = eligible.slice(start).concat(eligible.slice(0,start));
      // 初选可能推进了游标，发包前优先复核原目标。
      const pinned = ordered.findIndex(([id]) => id === preferredId);
      if(pinned > 0)ordered.unshift(...ordered.splice(pinned,1));
      let best = null, compared = 0, attempted = 0;
      for (const [id, row] of ordered) {
        // 换敌或补查超线时，须重新排除当轮全部线内对手；整个检查共用同一读窗。
        const needsAll = (verifyRefresh || recheckFallback) && group === 'inside' && (!best || best.wins < requiredWins);
        const count = recheckFallback && group === 'outside' ? attempted : attempts;
        if ((!needsAll && count >= 5) || Date.now() >= end) break;
        attempts++;
        attempted++;
        const response = await read('LeagueOtherFormation',{ playerId:automationWireId(id) }).catch(()=>null);
        const rival = response?.formation?.map(team => team.power);
        if (rival?.length !== own.length || !rival.every(positive)) continue;
        compared++;
        const proposal = { ...powerOrder(own,rival,!allowMoves), id, name:row.nickname, own, rival, token:lineup.token, signatures:lineup.signatures };
        if (!best || proposal.wins > best.wins || proposal.wins === best.wins && proposal.moves < best.moves) best = proposal;
        if (id === preferredId && proposal.wins >= requiredWins) break;
        if (best.wins === own.length && !best.moves) break;
      }
      if (attempted && attempted < ordered.length && (!best || best.wins < requiredWins))
        cursors[group] = ordered[attempted][0];
      else if (cursors[group] && best?.wins >= requiredWins && attempted < ordered.length)
        cursors[group] = best.id;
      else if (attempted) delete cursors[group];
      return { best, compared, total:eligible.length };
    };
    const result = await scan(unique(candidates),'inside');
    if (aboveCap.length && (!result.best || result.best.wins < requiredWins) && (attempts >= 5 || Date.now() >= end))
      cursors.retryFallback = true;
    if (result.compared < result.total && (!result.best || result.best.wins < requiredWins))
      return { ...result, reason:'总战力筛选线内分队战力尚未全部核对', pending:true };
    if ((verifyRefresh || recheckFallback) && Date.now() > end && result.best?.wins < requiredWins)
      return { ...result, reason:'积分赛名单核对已超出本轮时限', pending:true };
    if (aboveCap.length && (!result.best || result.best.wins < requiredWins)) {
      result.fallback = await scan(unique(aboveCap),'outside');
      if (result.fallback.best?.wins >= requiredWins) delete cursors.retryFallback;
      else if (result.fallback.compared < result.fallback.total) {
        cursors.retryFallback = true;
        return { ...result, reason:'超线候选分队战力尚未全部核对', pending:true };
      }
    }
    if (!result.best && (!result.fallback?.best) && (result.total || result.fallback?.total))
      return { ...result, reason:'对手分队战力待同步', pending:true };
    return result;
  } catch { return { reason:'分队战力读取未完成', pending:true }; }
}

const stillOnSeason = (old, fresh) => same(old.role, fresh.role) && old.settle === fresh.settle;
const permute = (values, order) => order.map(index => values[index-1]);

async function writeOrder(client, config, player, original, order, allowed) {
  const expected = permute(original.signatures, order);
  let failure;
  try {
    await client.request('LeagueFormationSequenceRequest', { index:order }, 'LeagueFormationResponse', 8000,
      { beforeSend: allowed });
  } catch (error) {
    if (error.notSent || error.prompt && error.request === 'LeagueFormationSequenceRequest') throw error;
    failure = error;
  }
  if (!allowed()) throw Error('积分赛连接已变化，队序待核对');
  const after = leagueOrderState(config,player,await readLeagueInfo(client));
  if (!allowed() || !stillOnSeason(original,after) || !same(after.signatures,expected))
    throw failure ?? Error('游戏尚未确认目标队序');
  return after;
}

// 与主阵容的恢复规则一致，只恢复本工具切换过且后来未被改动的完整队序。
export async function recoverLeagueOrder(client, config, player, ledger, allowed = () => client.connected) {
  const key = orderKey(player), record = ledger.keyRecord(key);
  if (!record) return;
  if (!allowed()) throw Error('积分赛队序待恢复');
  const current = leagueOrderState(config,player,await readLeagueInfo(client));
  if (!allowed()) throw Error('积分赛队序待恢复');
  const previous = record.details;
  if (stillOnSeason(previous,current) && same(current.signatures,previous.temporary) && previous.restore) {
    const order = previous.signatures.map(signature => current.signatures.indexOf(signature)+1);
    if (order.some(index => index < 1)) throw Error('无法确认原积分赛队序');
    await writeOrder(client,config,player,current,order,allowed);
  }
  // 赛期变化或完整阵容不再匹配时保留游戏中的新阵容。
  if (ledger.keyRecord(key)?.id === record.id) ledger.cancel({ id:record.id });
}

function reserveOrder(ledger, player, original, order, restore) {
  return ledger.reserve({}, {}, {}, { uniqueKey:orderKey(player),
    details:{ kind:'leagueOrder', role:original.role, settle:original.settle, signatures:original.signatures,
      temporary:permute(original.signatures,order), restore } });
}

export async function withLeagueOrder(client,config,player,ledger,proposal,allowed,canRestore,work) {
  const before = leagueOrderState(config,player,await readLeagueInfo(client));
  if (!allowed() || before.token !== proposal.token) throw Error('积分赛队序已变化，请重新核对');
  if (!proposal.moves) return work(before);
  reserveOrder(ledger,player,before,proposal.order,true);
  try {
    const sorted = await writeOrder(client,config,player,before,proposal.order,allowed);
    if (!allowed()) throw Error('积分赛设置已变化，取消挑战');
    return await work(sorted);
  } finally {
    await recoverLeagueOrder(client,config,player,ledger,canRestore);
  }
}

async function orderView(client, config, state) {
  const names = new Map(config?.tables?.HeroCfg?.data?.map(row => [row.id,row.name]));
  const teamDetails = state.teams.map(team => ({
    id:'league-' + team.index, index:team.index, title:'第 ' + team.index + ' 队', formation:normalizeFormation(team),
  }));
  const used = new Set(teamDetails.flatMap(team=>team.formation.heroPositions.map(slot=>slot.heroId)));
  const roster = await readLineupAsset(client,'heroes',true).catch(()=>[]);
  const catalog = getLineupCatalog(config,roster);
  return { token:state.token, teams:state.teams.map(team => team.heroPositions.map(slot => names.get(slot.heroId) || slot.heroId)),
    teamDetails, preview:{heroes:catalog.heroes.filter(hero=>used.has(hero.heroId)),formations:catalog.formations} };
}

export async function readLeagueTeamOrder(client, config, player, ledger) {
  const level = config?.tables?.ModuleOpenCfg?.data?.find(row => row.moduleId === '跨服积分赛')?.playerLevel;
  if (!positive(level) || !(player.level >= level)) throw Error('跨服积分赛尚未开放');
  return { ...await orderView(client,config,leagueOrderState(config,player,await readLeagueInfo(client))),
    recoveryPending:ledger.hasKey(orderKey(player)) };
}

async function readLeagueEditState(client, config, player, { index, token }, allowed) {
  const level = config?.tables?.ModuleOpenCfg?.data?.find(row => row.moduleId === '跨服积分赛')?.playerLevel;
  if (!positive(level) || !(player.level >= level)) throw Error('跨服积分赛尚未开放');
  if (!allowed()) throw Error('积分赛账号连接已变化');
  const state = leagueOrderState(config,player,await readLeagueInfo(client));
  if (!allowed() || token !== state.token) throw Error('积分赛赛期或队伍已变化，请重新读取');
  const team = state.teams.find(row=>row.index===index);
  if (!team) throw Error('请选择当前积分赛队伍');
  const occupied = new Set(state.teams.filter(row=>row.index!==index).flatMap(row=>row.heroPositions.map(slot=>slot.heroId)));
  return { state, team, occupied };
}

export async function readLeagueTeamEditor(client, config, player, payload, allowed) {
  const { team, occupied } = await readLeagueEditState(client,config,player,payload,allowed);
  const editor = await readLineupEditor(client,config,player,{ initialFormation:team,reuseAssets:true });
  const pets = await readGameLineupPetChoices(client,editor.pets);
  if (!allowed()) throw Error('积分赛账号连接已变化');
  return { ...editor, ...pets, heroes:editor.heroes.filter(hero=>!occupied.has(hero.heroId)) };
}

export async function saveLeagueTeamFormation(client, config, player, ledger, payload, allowed) {
  await recoverLeagueOrder(client,config,player,ledger,allowed);
  const { state, team, occupied } = await readLeagueEditState(client,config,player,payload,allowed);
  const target = normalizeFormation(payload.formation), signature = formationSignature(target);
  if (signature === formationSignature(team)) return { ...await orderView(client,config,state), label:'积分赛队伍与当前阵容一致' };
  if (target.heroPositions.some(slot=>occupied.has(slot.heroId))) throw Error('所选英雄已在其他积分赛队伍上阵，请先在原队伍下阵');
  await validateGameLineupChange(client,config,player,normalizeFormation(team),target);
  // 资料读取期间可能已换队或结算。再核对整组，单次发包，不重写其他队。
  const { state:reviewed } = await readLeagueEditState(client,config,player,payload,allowed);
  const expected = [...reviewed.signatures]; expected[team.index-1] = signature;
  if (!allowed()) throw Error('积分赛账号连接已变化');
  const ticket = ledger.reserve({}, {}, {}, { uniqueKey:orderKey(player),
    details:{kind:'leagueOrder',role:reviewed.role,settle:reviewed.settle,signatures:reviewed.signatures,
      temporary:expected,restore:false,editIndex:team.index} });
  const name = 'LeagueSaveFormationRequest';
  const formation = { ...target,index:team.index,petUid:target.petUid === '0' ? 0 : automationWireId(target.petUid) };
  let failure;
  try {
    await client.request(name,{formation},'LeagueFormationResponse',8000,{beforeSend:allowed});
  } catch (error) {
    if (error.notSent || error.prompt && error.request === name) { ledger.cancel(ticket); throw error; }
    failure = error;
  }
  if (!allowed()) throw Error('积分赛连接已变化，本次阵容待核对');
  const after = leagueOrderState(config,player,await readLeagueInfo(client));
  if (!allowed() || !stillOnSeason(reviewed,after) || !same(after.signatures,expected))
    throw failure ?? Error('游戏尚未确认本次积分赛阵容，请重新读取');
  ledger.cancel(ticket);
  return { ...await orderView(client,config,after), label:'已保存积分赛第 ' + team.index + ' 队' };
}

export async function moveLeagueTeam(client, config, player, ledger, payload, allowed) {
  const level = config?.tables?.ModuleOpenCfg?.data?.find(row => row.moduleId === '跨服积分赛')?.playerLevel;
  if (!positive(level) || !(player.level >= level)) throw Error('跨服积分赛尚未开放');
  await recoverLeagueOrder(client,config,player,ledger,allowed);
  const before = leagueOrderState(config,player,await readLeagueInfo(client));
  if (!allowed() || before.token !== payload.token) throw Error('积分赛队序已变化，请重新读取');
  const { from, to } = payload;
  if (![from,to].every(index => positive(index) && index <= before.teams.length) || Math.abs(from-to) !== 1)
    throw Error('请选择相邻的两支队伍');
  const order = [...orders[before.teams.length][0]];
  [order[from-1],order[to-1]] = [to,from];
  const ticket = reserveOrder(ledger,player,before,order,false);
  try {
    const after = await writeOrder(client,config,player,before,order,allowed);
    ledger.cancel(ticket);
    return orderView(client,config,after);
  } catch (error) {
    if (error.notSent || error.prompt && error.request === 'LeagueFormationSequenceRequest') ledger.cancel(ticket);
    throw error;
  }
}
