import { limitOrUnlimited } from './configured-limits.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { clock, natural, positive, read } from './activity-actions.mjs';
import { automationWireId, exactAutomationId, resourceReserve } from './automation-policy.mjs';
import { readMergeDispatchPlan } from './world-strategy.mjs';

const fee = 500;
const createRequest = 'MatchMakingCreateTeamRequest';
const createEvidence = '战队与钻石余额回读';
const ended = '本期赛季组队已结束';
const promptMessages = {
  78:'申请人已加入其他战队', 79:'申请已被拒绝', 80:'申请已通过', 81:'战队人数已满',
  82:'你已加入战队', 83:'目标战队已解散', 84:'你尚未加入战队', 85:'没有战队管理权限', 86:ended,
};
const operations = {
  create: ['CreateTeam', '创建战队'], update: ['SetTeam', '修改战队资料'],
  apply: ['Apply', '申请入队'], approve: ['Approve', '批准申请'], reject: ['Approve', '拒绝申请'],
  kick: ['Kick', '移出战队'], promote: ['SetVice', '任命副队长'], demote: ['SetVice', '取消副队长'],
  peak: ['SignUpPeak', '报名巅峰战区'], leavePeak: ['QuitPeak', '取消巅峰报名'],
  dissolve: ['Dissolve', '解散战队'], leave: ['Quit', '退出战队'],
};
const memberActions = new Set(['approve', 'reject', 'kick', 'promote', 'demote']);
const promptCode = error => Number(error?.prompt?.prompt);
const endedPrompt = error => Number(error?.prompt?.prompt ?? /prompt=(\d+)/u.exec(error?.message ?? '')?.[1]) === 86;
const list = (value, label) => {
  if (!Array.isArray(value)) throw Error(label + '未完整同步');
  return value;
};
const id = (value, label) => {
  const key = exactAutomationId(value);
  if (!key) throw Error(label + '未确认');
  return key;
};
const zero = value => value === 0 || value === '0' || value?.low === 0 && value?.high === 0;
const power = value => zero(value) ? '0' : exactAutomationId(value);
const readTeam = (client, name) => client.request('MatchMaking' + name + 'Request', {}, 'MatchMaking' + name + 'Response', 12000);
const ruleNumber = value => natural(value) ? value : null;
const sameDetails = (team, spec) => team?.name === spec.name && team.announcement === spec.announcement
  && team.approvalRequired === spec.approvalRequired;

function person(row) {
  return { id:id(row?.playerId, '战队成员'), name:row.name || '名称待同步', power:power(row.topPower), vice:row.isVice === true };
}

function teamBrief(row) {
  if (!natural(row?.memberCount) || !positive(row?.maxMemberCount) || row.memberCount > row.maxMemberCount)
    throw Error('战队人数未完整同步');
  const spec = row.teamSpec;
  if (!spec || typeof spec.name !== 'string') throw Error('战队资料未完整同步');
  return { id:id(row.teamId, '战队'), name:spec.name, announcement:spec.announcement || '', approvalRequired:spec.approvalRequired === true,
    count:row.memberCount, capacity:row.maxMemberCount, power:power(row.power), leader:row.creator ? person(row.creator) : null,
    peak:row.isPeakSignedUp === true };
}

function createRecords(ledger, worldId, playerId, season) {
  return Object.entries(ledger?.keyRecords({ kinds:['seasonTeamCreate'], details:{worldId,playerId,season}, unconfirmedOnly:true }) ?? {})
    .filter(([, record]) => !record.expired);
}

export async function readSeasonTeam(client, config, player, ledger) {
  const self = { id:id(player?.playerId, '当前角色'), name:player.nickname || '当前角色', power:power(player.power) };
  const worldId = id(player.worldId, '当前区服');
  const cfg = config?.tables?.FreeTeamParamCfg?.data?.[0] ?? {};
  const limits = { create:ruleNumber(cfg.createPower), apply:ruleNumber(cfg.applyPower),
    peakPower:ruleNumber(cfg.topLessPower), peakMembers:ruleNumber(cfg.topLessNum), days:ruleNumber(cfg.time) };
  const [reply, merge, ranking] = await Promise.all([
    readTeam(client, 'Teams').catch(error => { if (endedPrompt(error)) return null; throw error; }),
    readMergeDispatchPlan(client), limits.days ? read(client, 'SeasonRankInfo').catch(() => null) : null,
  ]);
  const now = clock(client), deadline = positive(merge?.executeAt) ? merge.executeAt : null;
  const nextStart = positive(ranking?.endTime) && limits.days ? ranking.endTime + limits.days * 86400 + 330 : null;
  const season = positive(reply?.targetSeason) ? reply.targetSeason : null;
  if (!reply) return { self, worldId, season, now, deadline, nextStart, limits, fee, status:ended, open:false, teams:[], team:null, applicants:[] };
  const ownId = exactAutomationId(reply.myTeamId);
  if (!ownId && reply.myTeamId != null && !zero(reply.myTeamId)) throw Error('我的战队编号未完整同步');
  let team = null;
  let applicants = [], applicantIssue = '';
  if (ownId) {
    const own = await readTeam(client, 'MyTeam').catch(error => {
      if (promptCode(error) === 84) return null;
      throw error;
    });
    if (own) {
      const data = teamBrief(own);
      if (data.id !== ownId) throw Error('战队已变化，请刷新');
      const members = list(own.members, '战队成员').map(person);
      const captain = self.id === data.leader?.id;
      const member = members.find(row => row.id === self.id);
      if (!captain && !member) throw Error('当前角色的队伍关系未同步');
      const manages = captain || member?.vice === true;
      team = { ...data, members, captain, manages };
      if (manages) {
        try { applicants = list((await readTeam(client,'Applicants')).applicants, '入队申请').map(person); }
        catch (error) { applicantIssue = endedPrompt(error) ? ended : '入队申请未同步，请刷新'; }
      }
    }
  }
  const teams = list(reply.teams, '战队列表').map(teamBrief);
  const open = positive(season) && deadline !== null && now < deadline;
  const status = deadline && now >= deadline ? ended : open ? '自由组队期' : '组队截止时间待同步';
  const pending = createRecords(ledger,worldId,self.id,season).length > 0;
  return { self, worldId, season, now, deadline, nextStart, limits, fee, status, open, teams, team, applicants, applicantIssue, pending };
}

export function seasonTeamOperation(payload) {
  const { action } = payload ?? {};
  if (typeof action !== 'string' || !Object.hasOwn(operations, action)) throw Error('请选择赛季组队操作');
  const operation = { action, season:payload.season, role:id(payload.role,'当前角色'), world:id(payload.world,'当前区服') };
  if (!positive(operation.season)) throw Error('请先刷新赛季组队状态');
  if (action !== 'create') operation.teamId = id(payload.teamId,'操作的战队');
  if (memberActions.has(action)) operation.memberId = id(payload.memberId,'操作的玩家');
  if (action === 'create' || action === 'update') {
    const name = typeof payload.name === 'string' ? payload.name.trim() : '';
    const announcement = typeof payload.announcement === 'string' ? payload.announcement.trim() : '';
    if (!name || name.length > 24 || announcement.length > 200 || typeof payload.approvalRequired !== 'boolean')
      throw Error('战队名需为 1 至 24 个字符，公告最多 200 个字符');
    operation.spec = {name, announcement, approvalRequired:payload.approvalRequired};
  }
  if (action === 'create' && payload.confirmedRubyCost !== fee) throw Error('请确认创建战队需要 500 钻石');
  return operation;
}

const qualifies = (actual, min) => actual != null && min != null && BigInt(actual) >= BigInt(min);

function checkOperation(view, op) {
  if (op.season !== view.season || op.role !== view.self.id || op.world !== view.worldId) throw Error('账号或赛季已变化，请刷新');
  if (!view.open) throw Error(view.status);
  const {team, limits} = view;
  if (op.action === 'create') {
    if (team || !qualifies(view.self.power,limits.create)) throw Error('已入队或创建战力条件尚未达到');
    return;
  }
  if (op.action === 'apply') {
    const target = view.teams.find(row => row.id === op.teamId);
    if (team || !target || target.count >= target.capacity || !qualifies(view.self.power,limits.apply))
      throw Error('入队条件已变化，请刷新');
    return;
  }
  if (!team || team.id !== op.teamId) throw Error('当前战队已变化，请刷新');
  const member = team.members.find(row => row.id === op.memberId);
  const applicant = !view.applicantIssue && view.applicants.some(row => row.id === op.memberId);
  const permissions = {
    update:team.captain, approve:team.manages && applicant && team.count < team.capacity, reject:team.manages && applicant,
    kick:team.manages && !!member && member.id !== view.self.id && member.id !== team.leader?.id && (!member.vice || team.captain),
    promote:team.captain && !!member && member.id !== view.self.id && !member.vice,
    demote:team.captain && !!member?.vice,
    peak:team.manages && !team.peak && qualifies(team.power,limits.peakPower) && limits.peakMembers !== null && team.count >= limits.peakMembers,
    leavePeak:team.manages && team.peak, dissolve:team.captain, leave:!team.captain,
  };
  if (!permissions[op.action]) throw Error('权限、战队成员或报名条件已变化，请刷新');
}

async function rubyBalance(client) {
  const wallet = await read(client, 'AllResource');
  const rows = list(wallet.list, '钻石余额').filter(row=>row.res===4);
  if (rows.length !== 1 || !natural(rows[0].amount)) throw Error('钻石余额未完整同步');
  return rows[0].amount;
}

function writeBody(op) {
  switch (op.action) {
  case 'apply': return {teamId:automationWireId(op.teamId)};
  case 'create': case 'update': return {teamSpec:op.spec};
  case 'approve': case 'reject': return {playerId:automationWireId(op.memberId), approve:op.action==='approve'};
  case 'promote': case 'demote': return {playerId:automationWireId(op.memberId), isVice:op.action==='promote'};
  case 'kick': return {playerId:automationWireId(op.memberId)};
  default: return {};
  }
}

function observed(op, view, joined) {
  const {team} = view;
  if (op.action === 'apply') return joined === false || team?.id === op.teamId;
  if (op.action === 'leave') return !team && view.open;
  if (op.action === 'dissolve') return !team && view.open && !view.teams.some(row=>row.id===op.teamId);
  if (op.action === 'create') return team?.captain && sameDetails(team,op.spec);
  if (!team || team.id !== op.teamId) return false;
  const member = team.members.find(row=>row.id===op.memberId);
  switch (op.action) {
  case 'update': return sameDetails(team,op.spec);
  case 'approve': return !!member;
  case 'reject': return team.manages && !view.applicantIssue && !view.applicants.some(row=>row.id===op.memberId);
  case 'kick': return !member;
  case 'promote': case 'demote': return member?.vice === (op.action==='promote');
  case 'peak': case 'leavePeak': return team.peak === (op.action==='peak');
  default: return false;
  }
}

export async function runSeasonTeamOperation(client, config, player, op, {enabled, getSettings, ledger}) {
  const current = () => enabled() && client.connected && exactAutomationId(player.playerId) === op.role
    && exactAutomationId(player.worldId) === op.world;
  const view = await readSeasonTeam(client,config,player,ledger);
  if (!current()) throw Error('账号连接已变化，请重新确认');
  const pending = createRecords(ledger,op.world,op.role,op.season);
  if (pending.length) {
    const [key, record] = pending[0];
    if (view.season !== op.season || !view.team?.captain || !sameDetails(view.team,record.details.spec)
      || await rubyBalance(client) !== record.details.ruby - fee || !current()) throw Error('前次创建战队的结果或钻石待核对');
    const settled = { ...record.details, request:createRequest, origin:'手动',
      diamondBalanceBefore:record.details.ruby, observedDiamondDebit:fee };
    if (!ledger.resolveKey(key,true,settled,{expectedPendingId:record.id,observation:createEvidence}))
      throw Error('前次创建记录已变化，请刷新');
  }
  checkOperation(view,op);
  const [name, label] = operations[op.action], request = 'MatchMaking' + name + 'Request';
  if (!client.protocol?.[request]) throw Error('当前协议不支持此组队操作');
  const resources = getSettings().resources;
  let ticket, rubyBefore;
  if (op.action === 'create') {
    if (!resources.allowDiamonds) throw Error('钻石消耗总开关已关闭');
    rubyBefore = await rubyBalance(client);
    const held = ledger.pendingCounters().diamonds ?? 0;
    if (rubyBefore - fee - held < resourceReserve(getSettings(),'RUBY')) throw Error('钻石不足或低于保留量');
    if (!current() || getSettings().resources !== resources) throw Error('账号或钻石授权已变化，请重新确认');
    ticket = ledger.reserve({ diamonds:fee }, { diamonds:limitOrUnlimited(resources.diamondDailyLimit) }, {},
      { uniqueKey:'season-team-create:' + randomUUID(), details:{kind:'seasonTeamCreate',worldId:op.world,playerId:op.role,
        season:op.season,spec:op.spec,ruby:rubyBefore,diamondBalanceBefore:rubyBefore,request,origin:'手动'} });
  }
  let sent = false, joined, statePrompt;
  const beforeSend = () => {
    if (!current() || clock(client) >= view.deadline || ticket && getSettings().resources !== resources) return false;
    sent = true;
    return true;
  };
  try {
    if (op.action === 'apply') joined = (await client.request(request,writeBody(op),'MatchMakingApplyResponse',12000,{beforeSend})).joined;
    else await client.sendWatch(request,writeBody(op),{window:700,beforeSend});
    await delay(120);
  } catch (error) {
    const rejected = error.prompt && error.request === request;
    const code = rejected ? promptCode(error) : null;
    if (sent && !error.notSent && (code === 82 || code === 84)) {
      if (ticket) ledger.cancel(ticket);
      statePrompt = code;
    } else if (!sent || error.notSent || rejected) {
      if (ticket) ledger.cancel(ticket);
      throw Error(promptMessages[code] ?? (endedPrompt(error) ? ended : error.message));
    }
  }
  try {
    const after = await readSeasonTeam(client,config,player,ledger);
    const sameActor = current() && after.self.id === op.role && after.worldId === op.world && after.season === op.season;
    if (statePrompt) {
      if (!sameActor) return { confirmed:false, stateChanged:true, message:promptMessages[statePrompt] + '，角色或赛期已变化，请重新核对' };
      const confirmed = statePrompt === 82 && op.action === 'apply' && after.team?.id === op.teamId;
      const message = confirmed ? '已回读确认，你已加入目标战队' : promptMessages[statePrompt] + '，已重新读取组队状态';
      return { data:after, confirmed, stateChanged:true, message };
    }
    const confirmed = sameActor && observed(op,after,joined)
      && (!ticket || await rubyBalance(client) === rubyBefore - fee && current());
    if (confirmed && ticket) {
      ledger.confirm(ticket,{diamonds:fee},{observation:createEvidence});
      after.pending = false;
    }
    return { data:after, confirmed:!!confirmed, message:confirmed ? joined===false ? '申请已提交，等待审批' : label + '已回读确认' : label + '结果待确认' };
  } catch {
    if (statePrompt) return { confirmed:false, stateChanged:true, message:promptMessages[statePrompt] + '，当前组队状态待同步' };
    return { confirmed:false, message:label + '结果待确认，请刷新核对' };
  }
}
