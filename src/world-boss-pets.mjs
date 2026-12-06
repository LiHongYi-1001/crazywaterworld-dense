import { randomUUID } from 'node:crypto';
import { automationWireId, exactAutomationId } from './automation-policy.mjs';
import { pendingPetRoomAssignment, petRoomChangeRequest } from './pet-room-assignment.mjs';
import { conclusivelyUnsent } from './scene-verification.mjs';
import { captureWorldBossPetProfiles, describeWorldBossPetDifferences, pendingWorldBossPetAudit,
  prepareWorldBossPetAudit, worldBossPetAudit, worldBossPetDifferences } from './world-boss-pet-audit.mjs';

const firstRoom = '1宠物战备室', roomId = /^([1-9]\d*)宠物战备室$/;
const phases = new Set(['prepared', 'applying', 'applied', 'restoring', 'room-restored']);
const auditLabel = '世界Boss海兽养成核验';

function occupant(row) {
  const raw = row?.petServe?.petUid;
  if (raw == null || raw === 0 || raw === '0' || raw.low === 0 && raw.high === 0) return null;
  const uid = exactAutomationId(raw);
  if (!uid) throw Error('世界Boss战备室海兽编号未确认');
  return uid;
}

async function snapshot(client) {
  const { building } = await client.request('OnWaterRequest', {}, 'OnWaterResponse', 8000);
  return readRooms(building);
}

function readRooms(building) {
  if (!Array.isArray(building)) throw Error('世界Boss战备室状态未完整返回');
  const rooms = [], ids = new Set(), pets = new Set();
  for (const row of building) {
    const match = roomId.exec(row?.buildingId ?? '');
    if (!match) continue;
    if (ids.has(row.buildingId) || !Number.isSafeInteger(row.level) || row.level < 0)
      throw Error('世界Boss战备室位置未确认');
    const uid = occupant(row);
    if (uid && (!row.level || pets.has(uid))) throw Error('世界Boss战备室绑定有冲突');
    ids.add(row.buildingId);
    if (uid) pets.add(uid);
    rooms.push({ buildingId:row.buildingId, position:Number(match[1]), level:row.level, uid });
  }
  return rooms;
}

export async function planWorldBossPetSwap(client, fleet, selected, pets, check, report) {
  const wanted = exactAutomationId(selected);
  if (fleet !== '1远征船' || !wanted) return null;
  const skip = reason => { report({ label:'世界Boss随队海兽', skipped:true, reason }); return null; };
  let rooms;
  try { rooms = await snapshot(client); }
  catch (error) { return skip(error.message + '，保留原海兽'); }
  if (!check()) throw Error('账号或挑战状态已变化，未更换海兽');
  const first = rooms.find(room=>room.buildingId===firstRoom), assigned = rooms.find(room=>room.uid===wanted);
  if (assigned && assigned.buildingId!==firstRoom) return skip('预设海兽在 ' + assigned.position + ' 号位，不调动');
  if (first?.uid===wanted) return null;
  if (!first?.level || !first.uid) return skip('1 号位没有可确认恢复的原海兽，保留当前状态');
  if (!client.protocol?.[petRoomChangeRequest]) return skip('当前协议不支持战备室更换，保留原海兽');
  const previous = pendingWorldBossPetAudit(client);
  if (previous && !await recheckCultivation(client,previous,rooms,check,report))
    return skip('上次世界Boss海兽养成尚待核验，保留原海兽');
  if (await pendingPetRoomAssignment(client,rooms,check)) return skip('上次战备室更换尚待确认，保留原海兽');
  if (pets == null) pets=(await client.request('AllPetRequest',{},'AllPetResponse',8000).catch(()=>null))?.pets;
  const owned = new Set(Array.isArray(pets) ? pets.map(pet=>exactAutomationId(pet.uid)) : []);
  if (!owned.has(wanted) || !owned.has(first.uid)) return skip('预设海兽或原海兽不在当前库存，保留原海兽');
  if (!check()) throw Error('账号或挑战状态已变化，未更换海兽');
  return { buildingId:firstRoom, originalUid:first.uid, targetUid:wanted, phase:'prepared', auditTag:randomUUID() };
}

function validate(swap) {
  if (swap?.buildingId!==firstRoom || !phases.has(swap.phase) ||
      typeof swap.originalUid!=='string' || !exactAutomationId(swap.originalUid) ||
      typeof swap.targetUid!=='string' || !exactAutomationId(swap.targetUid) || swap.originalUid===swap.targetUid)
    throw Error('世界Boss海兽恢复记录无法核对，未更换');
}

export function worldBossPetSwapMatches(building, swap) {
  validate(swap);
  return swap.phase==='applied' && readRooms(building).find(room=>room.buildingId===firstRoom)?.uid===swap.targetUid;
}

async function write(client, swap, from, to, phase, rollbackPhase, nextPhase, { check, persist, origin }) {
  let changed = false;
  let audit, ticket;
  const related = raw=>[from,to].includes(exactAutomationId(raw));
  const onMessage = ({ name, body }) => {
    if (name === 'SCPetDelete' && Array.isArray(body?.uids) && body.uids.some(related)) changed = true;
    if (name === 'SCPetsUpdate' && Array.isArray(body?.pets) && body.pets.some(row=>related(row?.uid))) changed = true;
    if (name !== 'SCUpdateWaterBuilding') return;
    const rows = Array.isArray(body?.building) ? body.building : [body?.building];
    if (rows.some(row=>roomId.test(row?.buildingId ?? '') && (row.buildingId===firstRoom || exactAutomationId(row.petServe?.petUid)===to)))
      changed = true;
  };
  client.on?.('message',onMessage);
  try {
    if (!check() || !client.protocol?.[petRoomChangeRequest]) throw Error('当前连接无法安全更换世界Boss海兽');
    const { pets } = await client.request('AllPetRequest', {}, 'AllPetResponse', 8000);
    if (!Array.isArray(pets) || [from,to].some(uid=>pets.filter(p=>exactAutomationId(p.uid)===uid).length!==1))
      throw Error('无法确认临时海兽和原海兽仍属于当前角色');
    const before = await snapshot(client);
    if (changed || !check() || before.find(room=>room.buildingId===firstRoom)?.uid!==from || before.some(room=>room.uid===to))
      throw Error('战备室已变化，未覆盖海兽');
    if (phase==='applying') {
      const profiles = captureWorldBossPetProfiles(pets,swap.originalUid,swap.targetUid);
      audit = worldBossPetAudit(client,origin);
      if (!audit) throw Error('SQLite 养成核验账本未就绪，未临时更换海兽');
      // 快照提交 SQLite 后再打开可能发包的阶段，两个持久化关口在游戏操作之前。
      ticket = await prepareWorldBossPetAudit(audit,swap,profiles);
      if (changed || !check()) {
        await audit.transition(ticket,'canceled',{source:'快照提交后状态已变化，未发送换位'});
        throw Error('养成快照后海兽或连接已变化，未更换海兽');
      }
      swap = { ...swap,auditId:ticket.id };
    }
    persist({ ...swap, phase });
    try {
      await client.sendWatch(petRoomChangeRequest,{ buildingId:firstRoom, petUid:automationWireId(to) },
        { beforeSend:()=>check()&&!changed });
    } catch (error) {
      if (conclusivelyUnsent(error,petRoomChangeRequest)) {
        persist({ ...swap, phase:rollbackPhase });
        if (audit) await audit.transition(ticket,error.notSent?'canceled':'rejected',
          {source:error.notSent?'未发送临时换位':'游戏明确拒绝临时换位'});
        throw error;
      }
    }
    if (audit) await audit.transition(ticket,'sent',{source:'临时换位已提交，等原岗位换回后核对两只海兽'});
    if (!check()) throw Error('连接已变化，战备室海兽等待回读');
    const after = await snapshot(client);
    if (!check() || after.find(room=>room.buildingId===firstRoom)?.uid!==to)
      throw Error('世界Boss海兽换位尚未回读确认，不重复发送');
    const next = { ...swap,phase:nextPhase };
    persist(next);
    return {swap:next,rooms:after};
  } finally { client.off?.('message',onMessage); }
}

export async function applyWorldBossPetSwap(client, swap, options) {
  validate(swap);
  if (swap.phase!=='prepared') throw Error('上次世界Boss海兽更换尚待确认');
  await write(client,swap,swap.originalUid,swap.targetUid,'applying','prepared','applied',options);
}

async function cancelUnsentAudit(client,swap,origin) {
  if (!swap.auditTag) return;
  const record = pendingWorldBossPetAudit(client);
  if (record?.auditTag!==swap.auditTag) return;
  if (record.status!=='prepared') throw Error('换位提交状态未确认，不能撤销养成核验');
  const audit = worldBossPetAudit(client,origin);
  await audit.transition(record,'canceled',{source:'恢复记录仍在发送前阶段，未发生临时换位'});
}

async function cultivationReadback(client,record,rooms) {
  let after=null, differences=[], reason='';
  try {
    const {pets}=await client.request('AllPetRequest',{},'AllPetResponse',8000);
    after=captureWorldBossPetProfiles(pets,record.originalUid,record.targetUid);
    if (!record.before) reason='旧版换位没有留下两只海兽的养成基线';
    else if (!Array.isArray(record.before) || record.before.length!==2 ||
       record.before[0]?.uid!==record.originalUid || record.before[1]?.uid!==record.targetUid)
      reason='SQLite 换位前的两只海兽快照不完整';
    else differences=worldBossPetDifferences(record.before,after);
    const targetRoom=rooms.find(row=>row.uid===record.targetUid);
    if (targetRoom) differences.push({role:'临时海兽',uid:record.targetUid,field:'岗位',before:'闲置',after:targetRoom.buildingId});
  } catch (error) {
    reason='两只海兽的养成回读不完整 · '+error.message;
  }
  const verified=!reason&&!differences.length;
  const fields=describeWorldBossPetDifferences(differences);
  const result=verified?'两只海兽的等级、星级、进阶、投喂与洗炼字段均与换位前一致'
    : '岗位已恢复，养成仍待核验'+[reason,fields].filter(Boolean).map(x=>' · '+x).join('');
  return {verified,after,differences,result};
}

async function recheckCultivation(client,record,rooms,check,report) {
  // 仅再次考虑临时换位时重读，不在每轮巡检中加载海兽。仍有差异则保留首次差异及基线。
  if (record.status!=='unknown' || !record.before || !check() ||
      rooms.find(room=>room.buildingId===firstRoom)?.uid!==record.originalUid) return false;
  const readback=await cultivationReadback(client,record,rooms);
  if (!readback.verified || !check()) return false;
  const audit=worldBossPetAudit(client,record.source);
  const saved=await audit?.transition(record,'confirmed',{source:'下次换位前再次只读核验',
    result:readback.result,after:readback.after,differences:[]});
  if (saved?.status!=='confirmed' || !check()) return false;
  report({label:auditLabel,ok:true,status:'confirmed',reason:'待核验记录已通过再次回读 · '+readback.result});
  return true;
}

async function verifyCultivation(client,swap,rooms,{check,persist,origin,report=()=>{}}) {
  const audit = worldBossPetAudit(client,origin);
  if (!audit || !check()) throw Error('岗位已恢复，SQLite 养成核验仍待续接');
  const legacy = swap.legacyAudit || !swap.auditTag;
  if (legacy && !swap.auditTag) {
    swap = { ...swap,legacyAudit:true,auditTag:randomUUID() };
    persist(swap);
  }
  let record = swap.auditId ? audit.find(swap.auditId) : audit.pending().find(r=>r.auditTag===swap.auditTag);
  if (!record && legacy) {
    const ticket = await prepareWorldBossPetAudit(audit,swap,null);
    record = audit.find(ticket.id);
  }
  if (!record || record.auditTag!==swap.auditTag || record.originalUid!==swap.originalUid || record.targetUid!==swap.targetUid)
    throw Error('岗位已恢复，未能确认对应的 SQLite 换位快照');
  if (!swap.auditId) {
    swap = { ...swap,auditId:record.id };
    persist(swap);
  }
  if (record.status==='confirmed' || record.status==='unknown') {
    // 已经记账后才重启的情况，不重复发包或覆盖先前差异。
    persist(null);
    return record.status==='confirmed';
  }
  if (!['prepared','sent'].includes(record.status)) throw Error('岗位已恢复，养成核验记录状态不一致');

  const {verified,after,differences,result}=await cultivationReadback(client,record,rooms);
  if (!check()) throw Error('岗位已恢复，连接变化后继续核验养成');
  const saved=await audit.transition(record,verified?'confirmed':'unknown',{source:'换回后回读两只海兽',result,after,differences});
  if (saved?.status!==(verified?'confirmed':'unknown')) throw Error('养成核验结果尚未写入，保留恢复记录');
  if (!check()) throw Error('养成核验已写入，连接恢复后释放岗位恢复记录');
  persist(null);
  // 此时岗位已经恢复。差异只保留在独立核验记录中，不再锁定所有舰队。
  report({label:auditLabel,ok:verified,status:verified?'confirmed':'pending',reason:result});
  return verified;
}

// Call only after the dispatch is known unsent or the same fleet returns.
export async function restoreWorldBossPetSwap(client, swap, options) {
  validate(swap);
  if (!options.check()) throw Error('账号或连接已变化，保留原海兽恢复记录');
  if (swap.phase==='prepared') {
    await cancelUnsentAudit(client,swap,options.origin);
    options.persist(null);
    return true;
  }
  const rooms = await snapshot(client);
  if (!options.check()) throw Error('连接已变化，保留海兽恢复记录');
  const seen = rooms.find(room=>room.buildingId===firstRoom)?.uid;
  if (seen===swap.originalUid && swap.phase!=='applying') {
    const restored={ ...swap,phase:'room-restored' };
    if (swap.phase!=='room-restored') options.persist(restored);
    return verifyCultivation(client,restored,rooms,options);
  }
  if (seen!==swap.targetUid) throw Error(seen===swap.originalUid
    ? '上次世界Boss海兽换位结果未明确，保留恢复记录' : '1 号位已由其他操作改变，未覆盖海兽');
  if (swap.phase==='restoring' || swap.phase==='room-restored') throw Error('原海兽恢复状态需要核对，不重复发送');
  const restored=await write(client,swap,swap.targetUid,swap.originalUid,'restoring','applied','room-restored',options);
  return verifyCultivation(client,restored.swap,restored.rooms,options);
}
