import { createHash } from 'node:crypto';
import { automationWireId, exactAutomationId } from './automation-policy.mjs';
import { getLineupPets } from './saved-lineups.mjs';
import { conclusivelyUnsent, sceneVerification } from './scene-verification.mjs';

export const petRoomChangeRequest = 'ChangeServePetRequest';
const roomJournal = (client, readOnly = false) =>
  sceneVerification(client, 'petRoomAssignment', 'rooms', '手动', {readOnly});

function occupant(value) {
  if (value == null || value === 0 || value === '0' || value.low === 0 && value.high === 0) return null;
  const uid = exactAutomationId(value);
  if (!uid) throw Error('战备室海兽编号未完整同步，请刷新后重试');
  return uid;
}

export async function readPetRoomSlots(client, config) {
  const definitions = (config?.tables?.BuildingUnlockCfg?.data ?? [])
    .filter(row => row.buildingType === '宠物战备室')
    .sort((a,b)=>a.buildingId.localeCompare(b.buildingId,'zh-CN',{numeric:true}));
  if (!definitions.length) throw Error('战备室配置未同步');
  const roomIds = new Set(definitions.map(row=>row.buildingId));
  const {building} = await client.request('OnWaterRequest', {}, 'OnWaterResponse', 8000);
  if (!Array.isArray(building)) throw Error('战备室状态未完整同步');
  const byId = new Map(), assigned = new Set();
  for (const row of building) {
    if (!roomIds.has(row?.buildingId)) continue;
    if (byId.has(row.buildingId) || !Number.isSafeInteger(row.level) || row.level < 0)
      throw Error('战备室位置未完整同步，请刷新后重试');
    byId.set(row.buildingId,row);
  }
  return definitions.map(({buildingId,playerLevel},index)=>{
    const row = byId.get(buildingId), level = row?.level ?? 0;
    const uid = level > 0 ? occupant(row.petServe?.petUid) : null;
    if (uid && assigned.has(uid)) throw Error('在岗海兽绑定有冲突，请刷新战备室');
    if (uid) assigned.add(uid);
    const reason = level > 0 ? '' : row?.buildFinishTime > 0 || row?.buildStartTime > 0 ? '建造中'
      : row ? '尚未建造' : Number.isSafeInteger(playerLevel) ? playerLevel + ' 级开放，尚未建造' : '尚未开放或建造';
    return {buildingId,position:index+1,level,uid,reason};
  });
}

export async function pendingPetRoomAssignment(client, rooms, enabled) {
  const pending = roomJournal(client,true)?.pending()[0];
  if (!pending || !enabled()) return pending?.buildingId ?? null;
  const room = rooms.find(row=>row.buildingId===pending.buildingId);
  if (!room?.uid || room.uid!==pending.expectedUid) return pending.buildingId;
  await roomJournal(client)?.transition(pending,'confirmed',{source:'战备室回读',uid:room.uid});
  return null;
}

function roomForChange(rooms, buildingId) {
  const room = rooms.find(row=>row.buildingId===buildingId);
  if (!room) throw Error('请选择有效的海兽战备室位置');
  if (!room.level) throw Error('该位置尚未建成，无法安排海兽上阵');
  return room;
}

function roomKey(player, client, generation, room) {
  const world = exactAutomationId(player?.worldId), role = exactAutomationId(player?.playerId);
  if (!world || !role) throw Error('角色或区服未同步，请重新连接');
  return createHash('sha256').update(JSON.stringify([
    world, role, client.connectionEpoch, generation, room.buildingId, room.level, room.uid,
  ])).digest('hex');
}

async function ownedPets(client) {
  const {pets} = await client.request('AllPetRequest', {}, 'AllPetResponse', 8000);
  if (!Array.isArray(pets)) throw Error('海兽名单未完整同步');
  return pets;
}

export async function readPetRoomChoices(client, config, player, {buildingId,generation,enabled}) {
  const rooms = await readPetRoomSlots(client,config);
  if (!enabled()) throw Error('账号已切换，请刷新战备室');
  const room = roomForChange(rooms,buildingId), pending = await pendingPetRoomAssignment(client,rooms,enabled);
  if (pending) return {room,pending,pets:[]};
  const occupied = new Set(rooms.map(row=>row.uid).filter(Boolean));
  const idle = (await ownedPets(client)).filter(pet=>!occupied.has(exactAutomationId(pet.uid)));
  const pets = getLineupPets(config,idle).map((pet,index)=>{
    const grade = idle[index].grade;
    return {...pet,grade:Number.isSafeInteger(grade) && grade>=0 ? grade : null};
  });
  if (!enabled()) throw Error('账号已切换，请刷新战备室');
  return {room,previewKey:roomKey(player,client,generation,room),pets};
}

export async function changePetRoomOccupant(client, config, player, {buildingId,uid,previewKey,generation,enabled}) {
  if (!/^[a-f0-9]{64}$/.test(previewKey ?? '') || typeof uid !== 'string' || !exactAutomationId(uid))
    throw Error('请重新打开战备室，选择要上阵的海兽');
  if (!client.protocol?.[petRoomChangeRequest]) throw Error('当前游戏协议暂不支持更换战备室海兽');
  const pets = await ownedPets(client);
  if (pets.filter(row=>exactAutomationId(row.uid)===uid).length!==1) throw Error('无法确认所选海兽仍属于当前角色');
  const rooms = await readPetRoomSlots(client,config);
  if (!enabled()) throw Object.assign(Error('角色或战备室状态已变化，未发送操作'),{notSent:true});
  const room = roomForChange(rooms,buildingId);
  const pending = await pendingPetRoomAssignment(client,rooms,enabled);
  if (pending) return {status:'pending',label:'前次战备室操作待确认，请刷新后查看'};
  if (roomKey(player,client,generation,room)!==previewKey) throw Error('该位置状态已变化，请重新打开选择海兽');
  if (rooms.some(row=>row.uid===uid)) throw Error('所选海兽已在战备室上阵，请选择未上阵的海兽');

  let changed = false;
  const onMessage = ({name,body}) => {
    if (name === 'SCPetDelete' && Array.isArray(body?.uids) && body.uids.some(id=>exactAutomationId(id)===uid)) changed = true;
    if (name !== 'SCUpdateWaterBuilding') return;
    const updated = Array.isArray(body?.building) ? body.building : [body?.building];
    if (updated.some(row=>rooms.some(previous=>previous.buildingId===row?.buildingId &&
      (row.level === 0 || Object.hasOwn(row,'petServe') && exactAutomationId(row.petServe?.petUid)!==previous.uid))))
      changed = true;
  };
  client.on?.('message',onMessage);
  try {
    const journal = roomJournal(client), label = room.uid ? '更换海兽' : '海兽上阵';
    const ticket = await journal?.prepare({request:petRoomChangeRequest,label,target:buildingId,
      buildingId,previousUid:room.uid,expectedUid:uid});
    try {
      await client.sendWatch(petRoomChangeRequest,{buildingId,petUid:automationWireId(uid)},
        {beforeSend:()=>!changed && enabled()});
      await journal?.transition(ticket,'sent',{source:'已发送战备室变更'});
    } catch(error) {
      if (conclusivelyUnsent(error,petRoomChangeRequest)) {
        await journal?.transition(ticket,error.notSent?'canceled':'rejected',{source:error.notSent?'发送前状态已变化':'游戏明确拒绝'});
        throw error;
      }
      await journal?.transition(ticket,'unknown',{source:'战备室变更回包未确认'});
    }
    const after = enabled() ? await readPetRoomSlots(client,config).catch(()=>null) : null;
    if (enabled() && after?.some(row=>row.buildingId===buildingId && row.uid===uid)) {
      await journal?.transition(ticket,'confirmed',{source:'战备室回读',uid});
      return {status:'confirmed',label:room.position+' 号位'+(room.uid?'已更换海兽':'已安排海兽上阵')};
    }
    await journal?.transition(ticket,'unknown',{source:'战备室尚未回读到目标海兽'});
    return {status:'pending',label:'战备室操作已提交，结果待确认，请刷新后查看'};
  } finally {
    client.off?.('message',onMessage);
  }
}
