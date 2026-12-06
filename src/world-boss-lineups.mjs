import { randomUUID } from 'node:crypto';
import { exactAutomationId } from './automation-policy.mjs';
import { dispatchReservationReason, fleetRecordReason, readFleetPlanRecords } from './fleet-availability.mjs';
import { normalizeFormation, formationSignature, readLineupEditor, validateEditorFormation } from './saved-lineups.mjs';
import { ownWorldBossFleetLock } from './world-boss-fleet-lock.mjs';
import { applyWorldBossPetSwap, planWorldBossPetSwap, restoreWorldBossPetSwap } from './world-boss-pets.mjs';

const busy = new WeakSet();
const prefix = 'world-boss-lineup:';
const clone = value => structuredClone(value);
const isFleetId = value => typeof value === 'string' && /^[1-9]\d*远征船$/.test(value);
const zero = value => value == null || value === 0 || value === '0' || value.low === 0 && value.high === 0;
const home = fleet => fleet?.state === 1 && fleet.curGridIdx === 0 && zero(fleet.treasureLootUid)
  && !fleet.chipWar?.rewardTs && !fleet.autoFight?.isOn;

function roleOf(player) {
  const playerId = exactAutomationId(player?.playerId ?? player?.id), worldId = exactAutomationId(player?.worldId);
  if (!playerId || !worldId) throw new Error('无法确认世界Boss阵容所属角色与区服');
  return { playerId, worldId };
}

// The native fleet editor writes heroes and formation, not the room occupant.
function fleetFormation(value, allowEmpty = false) {
  const normalized = normalizeFormation({ ...value, petUid: '0' }, { allowEmpty });
  return { presetId: normalized.presetId, heroPositions: normalized.heroPositions };
}

const signature = value => formationSignature({ ...value, petUid: '0' });
const journalKey = (role, buildingId) => prefix + role.worldId + ':' + role.playerId + ':' + buildingId.replace('远征船', '');
const sameRole = (left, right) => left?.playerId === right.playerId && left?.worldId === right.worldId;
const active = (client, enabled) => client.connected !== false && enabled();

function emit(report, entry) {
  try { Promise.resolve(report({ label: '世界Boss临时阵容', ...entry })).catch(() => {}); }
  catch { /* A log observer cannot interrupt restoration. */ }
}

function journalEntries(ledger) {
  return Object.entries(ledger.keyRecords({ kinds:['worldBossLineup'], prefixes:[prefix] }));
}

function validateJournal(key, record) {
  const details = record.details;
  if (details?.kind !== 'worldBossLineup' || !isFleetId(details.buildingId)
    || !['prepared', 'dispatched'].includes(details.phase)) throw new Error('世界Boss阵容恢复记录损坏');
  const role = roleOf(details.role);
  if (key !== journalKey(role, details.buildingId)) throw new Error('世界Boss阵容恢复记录身份不一致');
  if (details.transferId != null && (typeof details.transferId !== 'string' || !details.transferId))
    throw new Error('舰队换位恢复记录无效');
  return { ...details, role, original: fleetFormation(details.original, true), target: fleetFormation(details.target, !!details.support),
    ...(details.released && {released:fleetFormation(details.released,true)}),
    ...(details.restoring && {restoring:fleetFormation(details.restoring,true)}) };
}

async function snapshot(client) {
  const water = await client.request('OnWaterRequest', {}, 'OnWaterResponse');
  const own = await client.request('MyFleetsRequest', {}, 'MyFleetsResponse');
  if (!Array.isArray(water?.building) || !Array.isArray(own?.fleets)) throw new Error('舰队阵容或返航状态未同步');
  const docks = water.building.filter(row => isFleetId(row.buildingId) && row.level > 0);
  if (new Set(docks.map(row => row.buildingId)).size !== docks.length
    || new Set(own.fleets.map(row => row.buildingId)).size !== own.fleets.length) throw new Error('舰队状态重复，未换阵');
  return { docks, fleets: own.fleets };
}

function dockFor(state, buildingId) {
  const dock = state.docks.find(row => row.buildingId === buildingId);
  if (!dock) throw new Error(buildingId + '尚未建成或阵容未同步');
  return dock;
}

function assertHeroesFree(formation, buildingId, docks) {
  const wanted = new Set(formation.heroPositions.map(row => row.heroId));
  for (const dock of docks) {
    if (dock.buildingId === buildingId) continue;
    const occupied = dock.fleet?.formation?.heroPositions ?? [];
    if (!Array.isArray(occupied)) throw new Error(dock.buildingId + '的英雄占用未同步');
    const conflict = occupied.find(row => wanted.has(row.heroId));
    if (conflict) throw new Error(conflict.heroId + '已编入' + dock.buildingId + '，不能同时编入' + buildingId);
  }
}

function currentRecord(ledger, key, expected) {
  const current = ledger.keyRecord(key);
  if (!current || current.id !== expected.id) throw new Error('世界Boss阵容恢复记录已变化');
  return current;
}

function changeLineupPet(client, ledger, key, record, details, allowed, action, report) {
  if (!details.petSwap) return;
  if (details.buildingId !== '1远征船' || details.support) throw Error('世界Boss海兽恢复记录对应舰队不正确');
  return ownWorldBossFleetLock(client,record.id,()=>action(client,details.petSwap,{
    report,origin:details.petSwap.origin??'手动',
    check:()=>allowed() && ledger.keyRecord(key)?.id===record.id,
    persist:petSwap=>{
      const journal=currentRecord(ledger,key,record);
      ledger.updateKeyDetails(key,{...journal.details,petSwap});
      details.petSwap=petSwap;
    },
  }));
}

async function saveAndConfirm(client, buildingId, formation, enabled) {
  let error;
  try { await client.sendWatch('FleetSaveFormationRequest', { buildingId, formation: clone(formation) }, { beforeSend:enabled }); }
  catch (failure) { error = failure; }
  // A lost response can follow a successful write. Always read before deciding.
  const water = await client.request('OnWaterRequest', {}, 'OnWaterResponse');
  const matches = water?.building?.filter(row => row.buildingId === buildingId);
  if (matches?.length !== 1 || signature(fleetFormation(matches[0].fleet?.formation, true)) !== signature(formation)) {
    throw error ?? new Error('服务端尚未确认' + buildingId + '的阵容');
  }
}

function borrowedChanges(state, entries, assigned, editor, assertAvailable) {
  const docks = new Map(state.docks.map(dock => [dock.buildingId,dock]));
  const byFleet = new Map(entries.map(entry => [entry.buildingId,entry]));
  const vacancies = [];
  const owners = new Map();
  for (const dock of state.docks) for (const slot of dock.fleet?.formation?.heroPositions ?? []) {
    if (owners.has(slot.heroId)) throw Error('舰队快照中英雄重复，暂不换阵');
    owners.set(slot.heroId,dock.buildingId);
  }
  const borrowed = [...assigned].filter(([hero,id]) => owners.has(hero) && owners.get(hero) !== id);
  if (!borrowed.length) return entries;

  for (const [hero, receiver] of borrowed) {
    const lender = owners.get(hero);
    assertAvailable(lender);
    if (byFleet.has(lender)) continue;
    const original = fleetFormation(docks.get(lender).fleet?.formation,true);
    const target = { ...original, heroPositions:original.heroPositions.filter(slot =>
      !assigned.has(slot.heroId) || assigned.get(slot.heroId) === lender) };
    const change = { ...entries[0], buildingId:lender, original, target, support:true, presetId:undefined };
    byFleet.set(lender,change);
    for (const slot of original.heroPositions.filter(item=>!target.heroPositions.includes(item))) {
      vacancies.push({ change, pos:slot.pos, receiver:assigned.get(slot.heroId) });
    }
  }
  const used = new Set([...byFleet.values()].flatMap(row=>row.target.heroPositions.map(slot=>slot.heroId)));
  for (const [heroId,homeId] of owners) if (!byFleet.has(homeId)) used.add(heroId);
  const roster = new Map(editor.heroes.map(hero=>[hero.heroId,hero]));
  const strength = hero => roster.get(hero)?.power ?? 0;
  const rank = (a,b) => strength(b)-strength(a) || a.localeCompare(b);
  const fill = (place, id) => {
    if (!id) return;
    place.change.target.heroPositions.push({heroId:id,pos:place.pos});
    used.add(id);
    place.filled = true;
  };
  // 先完成双方都能直接交换的站位，再动用剩余名单。
  for (const place of vacancies) {
    const candidates = byFleet.get(place.receiver).original.heroPositions.map(slot=>slot.heroId)
      .filter(id=>roster.has(id)&&!used.has(id)).sort(rank);
    fill(place,candidates[0]);
  }
  const bench = [...roster.keys()].filter(id=>!used.has(id)).sort(rank);
  for (const place of vacancies) if (!place.filled) fill(place,bench.shift());

  const transferId = randomUUID();
  const finalOwners = new Map([...byFleet.values()].flatMap(row => row.target.heroPositions.map(slot=>[slot.heroId,row.buildingId])));
  return [...byFleet.values()].map(change=>({ ...change, transferId,
    released:withoutBorrowed(change.original,change.buildingId,finalOwners) }));
}

function withoutBorrowed(formation, id, owners) {
  return { ...formation, heroPositions:formation.heroPositions.filter(slot=>!owners.has(slot.heroId)||owners.get(slot.heroId)===id) };
}

async function transferGroup(client, ledger, group, active, restoring) {
  const targets = new Map(group.map(row=>[row.details.buildingId,restoring ? row.details.original : row.details.target]));
  const owners = new Map();
  for (const [id,formation] of targets) for (const slot of formation.heroPositions) {
    if (owners.has(slot.heroId)) throw Error('换位目标存在重复英雄，暂不保存阵容');
    owners.set(slot.heroId,id);
  }
  const check = () => {
    if (!active()) throw Error('账号或连接已变化，阵容等待恢复');
    for (const row of group) currentRecord(ledger,row.key,row.record);
    return true;
  };
  async function readGroup() {
    check();
    const state = await snapshot(client);
    check();
    const forms = new Map();
    for (const {details} of group) {
      const id = details.buildingId;
      if (!home(state.fleets.find(row=>row.buildingId===id))) throw Error(id + '尚未空闲返航，阵容等待恢复');
      const observed = fleetFormation(dockFor(state,id).fleet?.formation,true);
      if (![details.original,details.target,details.released,details.restoring].filter(Boolean)
        .some(known=>signature(known)===signature(observed))) throw Error(id + '的阵容已由其他操作修改，未覆盖');
      forms.set(id,observed);
    }
    return {state,forms};
  }
  for (const release of [true,false]) {
    const known = (await readGroup()).forms;
    for (const {key,details} of group) {
      const id = details.buildingId, seen = known.get(id);
      const desired = release ? withoutBorrowed(seen,id,owners) : targets.get(id);
      if (signature(seen) === signature(desired)) continue;
      const {state,forms} = await readGroup();
      if (signature(forms.get(id)) !== signature(seen)) throw Error(id+'阵容在换位中发生变化，等待重新核对');
      assertHeroesFree(desired,id,state.docks);
      if (restoring && release) {
        details.restoring = desired;
        ledger.updateKeyDetails(key,{...details});
      }
      await saveAndConfirm(client,id,desired,check);
    }
  }
  const final = (await readGroup()).forms;
  if ([...targets].some(([id,formation])=>signature(final.get(id))!==signature(formation)))
    throw Error('多舰队阵容回读未一致，等待恢复');
}

async function recover(client, player, ledger, { enabled, report, onlyKeys }) {
  const all = journalEntries(ledger);
  const ids = new Set(all.filter(([key])=>onlyKeys?.has(key)).map(([,r])=>r.details?.transferId).filter(Boolean));
  const entries = all.filter(([key,r]) => !onlyKeys || onlyKeys.has(key) || ids.has(r.details?.transferId));
  const result = { restored: [], pending: [] };
  if (!entries.length) return result;
  const role = roleOf(player);
  const handled = new Set();
  for (const [key, record] of entries) {
    const transferId = record.details?.transferId;
    if (transferId) {
      if (handled.has(transferId)) continue;
      handled.add(transferId);
      const rows = entries.filter(([,item])=>item.details?.transferId===transferId);
      try {
        const epoch = client.connectionEpoch;
        const group = rows.map(([key,record])=>({key,record,details:validateJournal(key,record)}));
        const allowed = () => active(client,enabled) && client.connectionEpoch===epoch && sameRole(roleOf(player),role);
        for (const {details} of group) {
          if (!sameRole(details.role,role)) throw Error('待恢复舰队阵容属于其他角色或区服');
          if (details.phase !== 'dispatched') continue;
          const dispatch = ledger.keyRecord(details.dispatchKey);
          if (dispatch?.details?.kind !== 'worldBoss' || dispatch.details.buildingId !== details.buildingId
            || dispatch.details.active !== false) throw Error('世界Boss派遣尚未确认结束，返航后归还借用英雄');
        }
        for (const {key,record,details} of group) if (details.petSwap) {
          if (!home((await snapshot(client)).fleets.find(row=>row.buildingId===details.buildingId)))
            throw Error('舰队 1 尚未返航，暂不恢复海兽');
          await changeLineupPet(client,ledger,key,record,details,allowed,restoreWorldBossPetSwap,report);
        }
        await transferGroup(client,ledger,group,allowed,true);
        for (const {key,record,details} of group) {
          currentRecord(ledger,key,record);
          if (!record.confirmed) ledger.resolveKey(key,true);
          ledger.releaseCompletedKey(key);
          result.restored.push(key);
          emit(report,{ok:true,buildingId:details.buildingId,reason:details.buildingId+'已恢复出战前阵容'});
        }
      } catch (error) {
        for (const [key,item] of rows) {
          result.pending.push(key);
          const current = ledger.keyRecord(key);
          if (current?.id !== item.id || current.details?.reason === error.message) continue;
          ledger.updateKeyDetails(key,{...current.details,reason:error.message});
          emit(report,{skipped:true,status:'pending',buildingId:item.details?.buildingId,reason:error.message});
        }
      }
      continue;
    }
    let details;
    try {
      details = validateJournal(key, record);
      if (!sameRole(details.role, role)) throw new Error('待恢复舰队阵容属于其他角色或区服');
      if (!active(client, enabled)) throw new Error('连接或账号已停止，原阵容等待下次连接恢复');
      if (details.phase === 'dispatched') {
        const dispatch = ledger.keyRecord(details.dispatchKey);
        if (!dispatch || dispatch.details?.kind !== 'worldBoss' || dispatch.details.buildingId !== details.buildingId
          || dispatch.details.active !== false) throw new Error('世界Boss派遣尚未确认结束，返航后恢复阵容');
      }
      const epoch = client.connectionEpoch;
      const state = await snapshot(client);
      if (!home(state.fleets.find(row => row.buildingId === details.buildingId))) throw new Error('舰队尚未空闲返航，暂不恢复阵容');
      if (details.petSwap) await changeLineupPet(client,ledger,key,record,details,
        ()=>active(client,enabled)&&client.connectionEpoch===epoch&&sameRole(roleOf(player),role),restoreWorldBossPetSwap,report);
      const current = fleetFormation(dockFor(state, details.buildingId).fleet?.formation, true);
      const currentSignature = signature(current);
      if (currentSignature !== signature(details.original)) {
        if (currentSignature !== signature(details.target)) {
          currentRecord(ledger, key, record);
          if (!active(client, enabled) || !sameRole(roleOf(player), role)) throw new Error('核对后账号状态已变化');
          if (!record.confirmed) ledger.resolveKey(key, true);
          ledger.releaseCompletedKey(key);
          emit(report, { skipped:true, buildingId:details.buildingId, reason:details.buildingId + '已由其他操作修改，已接受当前阵容' });
          continue;
        }
        assertHeroesFree(details.original, details.buildingId, state.docks);
        currentRecord(ledger, key, record);
        if (!active(client, enabled) || !sameRole(roleOf(player), role)) throw new Error('恢复前账号状态已变化');
        await saveAndConfirm(client, details.buildingId, details.original, () => active(client, enabled) && sameRole(roleOf(player), role));
      }
      const journal = currentRecord(ledger, key, record);
      if (!active(client, enabled) || !sameRole(roleOf(player), role)) {
        throw new Error('核对后账号状态已变化，原阵容恢复记录已保留');
      }
      // A crash between reserve() and confirm() leaves a valid no-cost snapshot.
      // Re-confirm only after observing/restoring the exact original formation.
      if (!journal.confirmed) ledger.resolveKey(key, true);
      ledger.releaseCompletedKey(key);
      result.restored.push(key);
      emit(report, { ok: true, buildingId: details.buildingId, reason: details.buildingId + '已恢复出战前阵容' });
    } catch (error) {
      result.pending.push(key);
      const current = ledger.keyRecord(key), unchanged = current?.details?.reason === error.message;
      if (current?.id === record.id && details && !unchanged) ledger.updateKeyDetails(key, { ...current.details, reason: error.message });
      if (!unchanged) emit(report, { skipped: true, status: 'pending', buildingId: details?.buildingId, reason: error.message });
    }
  }
  return result;
}

export async function recoverWorldBossLineups(client, player, ledger, { enabled = () => true, report = () => {} } = {}) {
  if (busy.has(client)) throw new Error('世界Boss舰队阵容正在核对');
  busy.add(client);
  try { return await recover(client, player, ledger, { enabled, report }); }
  finally { busy.delete(client); }
}

export async function prepareWorldBossLineups(client, config, player, {
  settings, ledger, fleetIds, bindings = [], enabled = () => true, report = () => {}, origin = '手动',
}) {
  if (busy.has(client)) throw new Error('世界Boss舰队阵容正在核对');
  busy.add(client);
  const keys = [];
  try {
    if (!Array.isArray(fleetIds) || fleetIds.some(id => !isFleetId(id)) || new Set(fleetIds).size !== fleetIds.length) {
      throw new Error('世界Boss出战舰队选择无效');
    }
    const selected = bindings.filter(binding => fleetIds.includes(binding.buildingId));
    if (!selected.length) return keys;
    if (new Set(selected.map(binding => binding.buildingId)).size !== selected.length) throw new Error('舰队阵容配置重复');
    const role = roleOf(player);
    if (!active(client, enabled)) throw new Error('账号状态已变化，未切换舰队阵容');
    for (const [, record] of journalEntries(ledger)) {
      if (fleetIds.includes(record.details?.buildingId)) throw new Error('出战舰队的上次阵容尚待恢复');
    }
    const editor = await readLineupEditor(client, config, player);
    const state = await snapshot(client), assigned = new Map();
    // Validate the entire group before persisting or writing any formation.
    const proposed = selected.map(binding => {
      const preset = settings.lineups?.presets?.find(row => row.id === binding.presetId);
      if (!preset) throw new Error(binding.buildingId + '选择的阵容已删除');
      const target = fleetFormation(validateEditorFormation({ ...preset.formation, petUid: '0' }, editor));
      if (!home(state.fleets.find(row => row.buildingId === binding.buildingId))) throw new Error(binding.buildingId + '不是空闲返航状态');
      for (const { heroId } of target.heroPositions) {
        if (assigned.has(heroId)) throw new Error(heroId + '不能同时编入两支出战舰队');
        assigned.set(heroId, binding.buildingId);
      }
      const saved = dockFor(state, binding.buildingId).fleet?.formation;
      if (!saved || !Number.isSafeInteger(saved.presetId) || saved.presetId < 1) {
        throw new Error(binding.buildingId + '的原阵容未同步，暂不切换');
      }
      const original = fleetFormation(saved, true);
      return { kind: 'worldBossLineup', role, buildingId: binding.buildingId, original, target,
        phase: 'prepared', active: true, startedAt: Date.now(), presetId: preset.id, reason: '' };
    });
    const records = readFleetPlanRecords(ledger,role.worldId,state.fleets.map(f=>f.buildingId));
    const possible = borrowedChanges(state,proposed,assigned,editor,id=>{
      if (!home(state.fleets.find(row=>row.buildingId===id))) throw Error(id+'有在途任务，不能借用英雄');
      const reason = fleetRecordReason(records,id,role.worldId) || dispatchReservationReason(client,settings,'worldBoss',id);
      if (reason) throw Error(id+' · '+reason);
      if (!dockFor(state,id).fleet?.formation?.presetId) throw Error(id+'原阵容尚未同步');
    });
    const epoch = client.connectionEpoch;
    const allowed = () => active(client,enabled) && client.connectionEpoch===epoch && sameRole(roleOf(player),role);
    const first = possible.find(change=>change.buildingId==='1远征船' && !change.support);
    if (first) {
      const preset = settings.lineups.presets.find(row=>row.id===first.presetId);
      const petSwap = await planWorldBossPetSwap(client,first.buildingId,preset?.formation?.petUid,editor.pets,allowed,report);
      if (petSwap) first.petSwap={...petSwap,origin};
    }
    const changes = possible.filter(change=>change.petSwap || signature(change.original)!==signature(change.target));
    if (!active(client, enabled) || !sameRole(roleOf(player), role)) throw new Error('换阵前账号状态已变化');
    for (const details of changes) {
      const key = journalKey(role, details.buildingId);
      const ticket = ledger.reserve({}, {}, {}, { uniqueKey: key, details });
      keys.push(key);
      ledger.confirm(ticket);
    }
    if (changes[0]?.transferId) {
      const group = changes.map((details,i)=>({details,key:keys[i],record:ledger.keyRecord(keys[i])}));
      await transferGroup(client,ledger,group,allowed,false);
    } else for (const details of changes) {
      const fresh = await snapshot(client);
      if (!home(fresh.fleets.find(row => row.buildingId === details.buildingId))) throw new Error('换阵前舰队已离港');
      const current = fleetFormation(dockFor(fresh, details.buildingId).fleet?.formation, true);
      if (signature(current) !== signature(details.original)) throw new Error('换阵前游戏阵容已变化，未覆盖');
      assertHeroesFree(details.target, details.buildingId, fresh.docks);
      if (!allowed()) throw new Error('换阵前账号状态已变化');
      if (signature(current)!==signature(details.target)) await saveAndConfirm(client, details.buildingId, details.target, allowed);
    }
    if (first?.petSwap) {
      const key = journalKey(role,first.buildingId);
      await changeLineupPet(client,ledger,key,ledger.keyRecord(key),first,allowed,applyWorldBossPetSwap);
    }
    return keys;
  } catch (error) {
    if (keys.length) {
      const recovery = await recover(client, player, ledger, { enabled, report, onlyKeys: new Set(keys) });
      if (recovery.pending.length) error.worldBossLineupPending = recovery.pending;
    }
    throw error;
  } finally { busy.delete(client); }
}

// Call before sending the dispatch request. The journal must already describe
// an in-flight operation if the process dies after the server accepts it.
export function markWorldBossLineupsDispatched(ledger, keys, dispatchKeys) {
  if (!keys.length) return;
  const records = ledger.keyRecords({ names:[...keys, ...Object.values(dispatchKeys)] });
  const updates = keys.flatMap(key => {
    const record = records[key];
    if (!record) throw new Error('世界Boss阵容恢复记录已不存在');
    const details = validateJournal(key, record), dispatchKey = dispatchKeys[details.buildingId];
    if (details.support && details.transferId && !dispatchKey) return [];
    const dispatch = records[dispatchKey];
    if (!dispatchKey?.startsWith('world-boss:' + details.role.worldId + ':')
      || dispatch?.details?.kind !== 'worldBoss' || dispatch.details.buildingId !== details.buildingId) {
      throw new Error('世界Boss派遣记录与待恢复舰队不一致');
    }
    return [[key, { ...details, phase: 'dispatched', dispatchKey, reason: '' }]];
  });
  for (const [key, details] of updates) ledger.updateKeyDetails(key, details);
}

// Only for a definitely unsent or explicitly rejected dispatch, never timeout.
export function markWorldBossLineupsCancelled(ledger, keys) {
  if (!keys.length) return;
  const records = ledger.keyRecords({ names:keys });
  for (const key of keys) {
    const record = records[key];
    if (!record) continue;
    const details = validateJournal(key, record);
    delete details.dispatchKey;
    ledger.updateKeyDetails(key, { ...details, phase: 'prepared', reason: '' });
  }
}
