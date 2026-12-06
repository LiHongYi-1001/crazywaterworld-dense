import { AsyncLocalStorage } from 'node:async_hooks';
import { exactAutomationId } from './automation-policy.mjs';

// 每份账号账本只有一笔进行中的 Boss 批次。锁不靠浏览器、内存预约或当天日期存续。
export const worldBossAutoBatchKey = 'world-boss-auto-active';
const ledgers = new WeakMap(), permitted = new AsyncLocalStorage();
const fleetWrites = new Set([
  'FleetSaveFormationRequest','ChallengeWorldBossRequest','ChallengePirateRequest','ChallengeResFieldRequest',
  'MoveFleetsToCityRequest','RadarSendFleetsRequest','TreasureLootSendFleetsRequest','TreasureLootDefenceRequest',
  'ChipMineSendFleetRequest','LimitedBossSendFleetsRequest','SetFleetAutoFightRequest',
]);
const batchWrites = new Set(['FleetSaveFormationRequest','ChallengeWorldBossRequest']);

export const readWorldBossAutoBatch = ledger => ledger?.keyRecord?.(worldBossAutoBatchKey);
export function worldBossPetSwaps(ledger) {
  const manual = ledger?.keyRecords?.({kinds:['worldBossLineup'],prefixes:['world-boss-lineup:']}) ?? {};
  return [readWorldBossAutoBatch(ledger), ...Object.values(manual)].filter(record=>record?.details?.petSwap);
}
export function bindWorldBossFleetLock(client, ledger) {
  if (client && ledger?.keyRecord) ledgers.set(client, ledger);
}

export async function ownWorldBossFleetLock(client, id, work) {
  const grant={client,id,active:true};
  try { return await permitted.run(grant,work); }
  finally { grant.active=false; }
}

export function worldBossFleetLockReason(client, request, body) {
  if (request==='ChangeServePetRequest' || request==='FreePetRequest') {
    const permit = permitted.getStore(), swapping = request==='ChangeServePetRequest';
    const ids = (swapping ? [body?.petUid] : Array.isArray(body?.petUid) ? body.petUid : [body?.petUid]).map(exactAutomationId);
    for (const record of worldBossPetSwaps(ledgers.get(client))) {
      const swap = record.details.petSwap, sameRoom = body?.buildingId===swap.buildingId;
      const protectedPet = ids.includes(swap.originalUid) || ids.includes(swap.targetUid);
      if (!protectedPet && !(swapping && sameRoom)) continue;
      if (swapping && sameRoom && protectedPet && permit?.active && permit.client===client && permit.id===record.id) continue;
      return '世界Boss临时海兽尚待恢复，不能改动相关战备室或放生海兽';
    }
    return '';
  }
  if (request && !fleetWrites.has(request)) return '';
  const record = readWorldBossAutoBatch(ledgers.get(client));
  if (!record) return '';
  const permit = permitted.getStore();
  if (permit?.active && permit.client === client && permit.id === record.id && (!request || batchWrites.has(request))) return '';
  return '世界Boss连战或待恢复占用全部舰队，暂不可派遣或换阵';
}

export function assertWorldBossFleetWrite(client, request, body) {
  let reason;
  try { reason=worldBossFleetLockReason(client,request,body); }
  catch { reason='世界Boss舰队保护状态无法读取，未发送舰队操作'; }
  if (reason) throw Object.assign(Error(reason),{code:'WORLD_BOSS_FLEET_LOCKED',request,notSent:true,released:true});
}
