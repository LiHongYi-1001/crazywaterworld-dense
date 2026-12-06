import { createHash } from 'node:crypto';
import { toNumber } from './client.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { formationSignature, normalizeFormation, readLineupEditor, validateEditorFormation } from './saved-lineups.mjs';
import { fleetAtHome } from './fleet-settlement.mjs';
import { conclusivelyUnsent,sceneVerification } from './scene-verification.mjs';

const fleetType = '远征船';
const defaultPreset = 1;
const careers = ['坦克', '战士', '法师', '射手'];
const busy = new WeakSet();
const rows = (config, table) => config?.tables?.[table]?.data ?? [];
const isFleetId = id => typeof id === 'string' && /^[1-9]\d*远征船$/.test(id);
const emptyFormation = { presetId: 0, heroPositions: [] };
const fleetOnly = formation => ({ presetId: formation.presetId, heroPositions: formation.heroPositions });
const readDockFormation = dock => normalizeFormation({ ...(dock.fleet?.formation ?? emptyFormation), petUid: '0' }, { allowEmpty:true });

async function checkPendingFormation(journal,current,required=true) {
  const saved = journal?.pending()[0];
  if (!saved) return false;
  if (!current || formationSignature(current)!==saved.expected) {
    if (required) throw Error('前次舰队编队结果待确认，未重复保存');
    return false;
  }
  await journal.transition(saved,'confirmed',{source:'舰船编队回读'});
  return true;
}

async function writeFleetFormation(client,journal,buildingId,target,beforeSend) {
  const request = 'FleetSaveFormationRequest';
  const ticket = await journal?.prepare({request,label:'保存舰队编队',target:buildingId,
    buildingId,expected: formationSignature(target)});
  let sendError;
  try {
    await client.sendWatch(request,{buildingId,formation:fleetOnly(target)},{beforeSend});
    await journal?.transition(ticket,'sent');
  } catch(error) {
    sendError = error;
    if (conclusivelyUnsent(error,request)) {
      await journal?.transition(ticket,error.notSent?'canceled':'rejected',{source:error.notSent?'发送前取消':'服务器明确拒绝'});
      return { sendError };
    }
    await journal?.transition(ticket,'unknown',{source:'舰船编队回包未确认'});
  }
  return { ticket,sendError };
}

function fleetEditReason(dock, fleet, blocked) {
  const buildingId = dock.buildingId;
  if (dock.buildStartTime || dock.buildFinishTime) return '舰队建筑正在施工';
  if (fleet ? !fleetAtHome(fleet) || fleet.autoFight?.isOn
    : dock.fleet?.formation?.heroPositions?.length) return '舰队尚未确认空闲返航';
  return blocked?.(buildingId) ?? '';
}

function formationMatches(formation, heroes) {
  if (formation?.presetId !== defaultPreset || formation.heroPositions?.length !== heroes.length) return false;
  return heroes.every(hero => formation.heroPositions.some(p =>
    p.heroId === hero.heroId && p.pos?.x === hero.x && p.pos?.y === hero.y));
}

export async function readFleetFormations(client, config, player, { blocked } = {}) {
  const requiredLevel = rows(config, 'ModuleOpenCfg').find(r => r.moduleId === '世界')?.playerLevel;
  if (!Number.isSafeInteger(requiredLevel) || requiredLevel < 1) throw new Error('缺少世界开放等级配置');
  const locked = !Number.isSafeInteger(player?.level) || player.level < requiredLevel;
  const view = { locked, requiredLevel, docks: [] };
  if (locked) return view;
  const buildings = (await client.request('OnWaterRequest', {}, 'OnWaterResponse')).building;
  if (!Array.isArray(buildings)) throw new Error('无法确认已建成的远征舰队');
  const docks = buildings.filter(b => b.level > 0 && b.buildingId?.endsWith(fleetType))
    .sort((a, b) => a.buildingId.localeCompare(b.buildingId, 'zh-CN', { numeric: true }));
  if (!docks.length) return view;
  const fleets = (await client.request('MyFleetsRequest', {}, 'MyFleetsResponse')).fleets;
  const roster = (await client.request('AllHeroRequest', {}, 'AllHeroResponse')).heroes;
  if (!Array.isArray(fleets) || !Array.isArray(roster)) throw new Error('无法确认世界舰队或可用英雄');
  const occupied = new Set(docks.flatMap(dock => (dock.fleet?.formation?.heroPositions ?? []).map(p => p.heroId)));
  const configHeroes = new Map(rows(config, 'HeroCfg').map(h => [h.id, h]));
  const names = new Map(roster.map(h => [h.heroId, h.showName || configHeroes.get(h.heroId)?.name || h.heroId]));
  const slots = rows(config, 'FormationTypePositionCfg').filter(r => r.id === defaultPreset)
    .sort((a, b) => b.position[0] - a.position[0]);
  const capacity = rows(config, 'FormationHeroNumCfg').reduce((max, row) =>
    player.mainlineStage > row.mainlineStage ? Math.max(max, row.heroNum) : max, 0);
  if (!slots.length || slots.some(r => !Array.isArray(r.position) || r.position.length !== 2 || !r.position.every(Number.isSafeInteger))
    || new Set(slots.map(r => r.position.join(','))).size !== slots.length) throw new Error('缺少默认舰队阵型配置');
  const heroes = roster.filter(h => !occupied.has(h.heroId) && configHeroes.has(h.heroId))
    .sort((a, b) => toNumber(b.power ?? 0) - toNumber(a.power ?? 0) || a.heroId.localeCompare(b.heroId))
    .slice(0, Math.min(capacity, slots.length))
    .sort((a, b) => careers.indexOf(configHeroes.get(a.heroId).career) - careers.indexOf(configHeroes.get(b.heroId).career))
    .map((h, i) => ({ heroId: h.heroId, name: names.get(h.heroId), x: slots[i].position[0], y: slots[i].position[1] }));
  for (const b of docks) {
    const journal = sceneVerification(client,'fleetFormation',b.buildingId,'手动');
    if (journal?.pending().length) await checkPendingFormation(journal,readDockFormation(b),false);
    const fleet = fleets.find(f => f.buildingId === b.buildingId);
    const formation = b.fleet?.formation;
    const saved = (formation?.heroPositions?.length ?? 0) > 0;
    const existing = (formation?.heroPositions ?? []).map(p => ({ heroId: p.heroId, name: names.get(p.heroId) ?? p.heroId, x: p.pos?.x, y: p.pos?.y }));
    const reason = saved ? '已有编队' : formation && (formation.presetId !== defaultPreset || toNumber(formation.petUid ?? 0) !== 0) ? '已有自定义阵型或海兽'
      : fleet && (fleet.state !== 1 || fleet.autoFight?.isOn || fleet.treasureLootUid || fleet.chipWar?.rewardTs) ? '舰队正在执行其他任务'
      : !capacity ? '尚未解锁编队位置' : !heroes.length ? '没有可编入的闲置英雄' : '';
    const number = b.buildingId.match(/^(\d+)/)?.[1];
    const name = number ? '远征舰队 ' + number + ' 队' : '远征舰队';
    const previewKey = reason ? null : createHash('sha256').update(JSON.stringify([b.buildingId, defaultPreset, heroes.map(h => [h.heroId,h.x,h.y])])).digest('hex');
    const editReason = fleetEditReason(b, fleet, blocked);
    view.docks.push({ buildingId: b.buildingId, name, reason, previewKey, heroes: saved ? existing : reason ? [] : heroes, saved, visible: Boolean(fleet), editReason });
  }
  return view;
}

async function fleetEditorSnapshot(client, config, player, buildingId, blocked) {
  if (!isFleetId(buildingId)) throw new Error('舰队编号无效');
  const requiredLevel = rows(config, 'ModuleOpenCfg').find(row => row.moduleId === '世界')?.playerLevel;
  if (!Number.isSafeInteger(requiredLevel) || requiredLevel < 1) throw new Error('缺少世界开放等级配置');
  if (!Number.isSafeInteger(player?.level) || player.level < requiredLevel) throw new Error('世界舰队尚未解锁');
  const { building } = await client.request('OnWaterRequest', {}, 'OnWaterResponse');
  const { fleets } = await client.request('MyFleetsRequest', {}, 'MyFleetsResponse');
  if (!Array.isArray(building) || !Array.isArray(fleets)) throw new Error('舰队状态未同步');
  const docks = building.filter(row => isFleetId(row.buildingId) && row.level > 0);
  const dock = docks.find(row => row.buildingId === buildingId);
  if (!dock || new Set(docks.map(row => row.buildingId)).size !== docks.length
    || new Set(fleets.map(row => row.buildingId)).size !== fleets.length) throw new Error('无法确认当前舰队');
  const reason = fleetEditReason(dock, fleets.find(row => row.buildingId === buildingId), blocked);
  if (reason) throw new Error(reason);
  const occupied = new Map();
  for (const row of docks) if (row !== dock) for (const slot of readDockFormation(row).heroPositions) {
    if (!occupied.has(slot.heroId)) occupied.set(slot.heroId, []);
    occupied.get(slot.heroId).push(row.buildingId);
  }
  return { formation: readDockFormation(dock), occupied };
}

function fleetEditKey(client, player, buildingId, current, generation) {
  const playerId = exactAutomationId(player?.playerId ?? player?.id), worldId = exactAutomationId(player?.worldId);
  if (!playerId || !worldId) throw new Error('未确认舰队所属角色和区服');
  return createHash('sha256').update(JSON.stringify([buildingId, playerId, worldId, generation, client.connectionEpoch, formationSignature(current)])).digest('hex');
}

export async function readFleetFormationEditor(client, config, player, { buildingId, generation, blocked, enabled = () => true, reuseAssets = false }) {
  const snapshot = await fleetEditorSnapshot(client, config, player, buildingId, blocked);
  const editor = await readLineupEditor(client, config, player, { fleetFormation:snapshot.formation, reuseAssets });
  if (!enabled()) throw new Error('账号或连接已变化，请重新打开舰队编排');
  return { ...editor, heroes:editor.heroes.map(hero => snapshot.occupied.has(hero.heroId)
    ? { ...hero, occupiedFleets:snapshot.occupied.get(hero.heroId) } : hero),
    previewKey:fleetEditKey(client, player, buildingId, snapshot.formation, generation) };
}

export async function saveFleetFormation(client, config, player, { buildingId, previewKey, formation, generation, blocked, enabled = () => true }) {
  if (busy.has(client)) throw new Error('另一支舰队正在编队，请稍后刷新');
  busy.add(client);
  try {
    if (typeof previewKey !== 'string' || !/^[a-f0-9]{64}$/.test(previewKey)) throw new Error('请重新打开舰队编排');
    const candidate = normalizeFormation({ ...formation, petUid:'0' });
    const editor = await readFleetFormationEditor(client, config, player, { buildingId, generation, blocked, enabled });
    const fresh = await fleetEditorSnapshot(client, config, player, buildingId, blocked);
    const journal = sceneVerification(client,'fleetFormation',buildingId,'手动');
    if (await checkPendingFormation(journal,fresh.formation)) return {label:'已核对前次舰队编队'};
    if (previewKey !== fleetEditKey(client, player, buildingId, fresh.formation, generation)) throw new Error('游戏舰队阵容已变化，请刷新后重新编辑');
    if (candidate.heroPositions.some(slot => fresh.occupied.has(slot.heroId))) throw new Error('所选英雄已被其他舰队使用，请重新编辑');
    const target = validateEditorFormation(candidate, editor);
    const beforeSend = () => enabled() && !blocked?.(buildingId);
    if (!beforeSend()) throw new Error('账号或舰队状态已变化，未保存');
    if (formationSignature(fresh.formation) === formationSignature(target)) return { label:'舰队编队与当前阵容一致' };
    const {ticket,sendError} = await writeFleetFormation(client,journal,buildingId,target,beforeSend);
    const { building } = await client.request('OnWaterRequest', {}, 'OnWaterResponse');
    const docks = Array.isArray(building) ? building.filter(row => row.buildingId === buildingId && row.level > 0) : [];
    if (!enabled() || docks.length !== 1 || formationSignature(readDockFormation(docks[0])) !== formationSignature(target)) {
      throw sendError ?? new Error('服务端未确认这次编队，请刷新后查看');
    }
    await journal?.transition(ticket,'confirmed',{source:'舰船编队回读'});
    return { label:'已保存舰队编队' };
  } finally { busy.delete(client); }
}

export async function initializeFleetFormation(client, config, player, { buildingId, previewKey, blocked, enabled = () => true }) {
  if (busy.has(client)) throw new Error('另一支舰队正在编队，请稍后刷新');
  busy.add(client);
  try {
    const journal = sceneVerification(client,'fleetFormation',buildingId,'手动');
    if (journal?.pending().length) {
      const { building } = await client.request('OnWaterRequest',{},'OnWaterResponse');
      const current = building?.find(b=>b.buildingId===buildingId);
      if (enabled() && await checkPendingFormation(journal,current && readDockFormation(current)))
        return { label:'已核对前次舰队编队',visible:null };
    }
    const { docks } = await readFleetFormations(client, config, player, { blocked });
    const dock = docks.find(d => d.buildingId === buildingId);
    if (!dock || dock.reason || dock.editReason) throw new Error(dock?.reason || dock?.editReason || '远征舰队尚未解锁或建成');
    if (!previewKey || previewKey !== dock.previewKey) throw new Error('可用英雄或阵型已变化，请刷新后重新选择');
    if (!enabled()) throw new Error('账号已暂停或连接已更换');
    const heroPositions = dock.heroes.map(({ heroId, x, y }) => ({ heroId, pos: { x, y } }));
    const target = normalizeFormation({presetId:defaultPreset,heroPositions,petUid:'0'});
    const {ticket,sendError} = await writeFleetFormation(client,journal,buildingId,target,()=>enabled() && !blocked?.(buildingId));
    if (sendError && !ticket) throw sendError;
    const after = (await client.request('OnWaterRequest', {}, 'OnWaterResponse')).building?.find(b => b.buildingId === buildingId);
    if (!formationMatches(after?.fleet?.formation, dock.heroes)) throw new Error('服务端未确认这次首次编队，请刷新后查看');
    await journal?.transition(ticket,'confirmed',{source:'舰船编队回读'});
    const saved = dock.name + '已编入' + dock.heroes.map(h => h.name).join('、');
    try {
      const fleets = (await client.request('MyFleetsRequest', {}, 'MyFleetsResponse')).fleets;
      if (!Array.isArray(fleets)) throw new Error('未收到世界舰队列表');
      const visible = fleets.some(f => f.buildingId === buildingId);
      return { heroes: dock.heroes, visible, label: saved + (visible ? '，已出现在世界舰队列表' : '，尚未出现在世界舰队列表') };
    } catch {
      return { heroes: dock.heroes, visible: null, label: saved + '，暂未能核对世界舰队列表' };
    }
  } finally {
    busy.delete(client);
  }
}
