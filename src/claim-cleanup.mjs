import { exactAutomationId, automationWireId } from './automation-policy.mjs';
import { clock, natural, positive, table } from './activity-actions.mjs';
import { gameplayOpenDay, seasonOf, worldOpenDays } from './reward-calendar.mjs';
import { tournamentRunning } from './side-rewards.mjs';
import { readLineupRuntime, withLineupLock } from './lineup-runtime.mjs';
import { worldBossPetSwaps } from './world-boss-fleet-lock.mjs';

const zero = n => n === 0 || n === '0' || (n?.low === 0 && n?.high === 0);
const baseLevel = n => n === 0 || n === 1;
function markUsed(used, uid) {
  if (zero(uid)) return;
  const id = exactAutomationId(uid);
  if (!id) throw Error('占用标识未同步');
  used.add(id);
}
function inventoryMap(rows) {
  if (!Array.isArray(rows)) throw Error('库存未同步');
  const map = new Map();
  for (const row of rows) {
    const id = exactAutomationId(row.uid);
    if (!id || map.has(id)) throw Error('库存标识不完整');
    map.set(id,row);
  }
  return map;
}

// 第二次筛选到发包期间，候选海兽可能升级、离开库存，或被派去值守和随舰出战。
async function watchReleaseCandidates(client, work) {
  const changed = new Set();
  let incomplete = false;
  const invalidate = uid => {
    if (zero(uid)) return;
    const id = exactAutomationId(uid);
    if (id) changed.add(id);
    else incomplete = true;
  };
  const observe = ({name,body}) => {
    if (name === 'SCUpdateWaterBuilding') {
      if (!Array.isArray(body?.building)) { incomplete = true; return; }
      for (const row of body.building) {
        if (row?.petServe) invalidate(row.petServe.petUid);
        if (row?.fleet?.formation) invalidate(row.fleet.formation.petUid);
      }
      return;
    }
    if (name !== 'SCPetsUpdate' && name !== 'SCPetDelete') return;
    const rows = name === 'SCPetsUpdate' ? body?.pets : body?.uids;
    if (!Array.isArray(rows) || !rows.length) { incomplete = true; return; }
    for (const row of rows) {
      const uid = name === 'SCPetsUpdate' ? row?.uid : row;
      if (zero(uid)) incomplete = true;
      else invalidate(uid);
    }
  };
  client.on?.('message',observe);
  try { return await work(id => !incomplete && !changed.has(id)); }
  finally { client.off?.('message',observe); }
}

async function protectActivityPets(read, client, config, player, used) {
  const age = worldOpenDays(player, clock(client));
  const season = seasonOf(player);
  const available = name => {
    const level = table(config, 'ModuleOpenCfg').find(row => row.moduleId === name)?.playerLevel;
    if (positive(level) && positive(player?.level) && player.level < level) return false;
    return !season || age === null || age >= gameplayOpenDay(config, player, name);
  };

  if (available('远征')) {
    const state = await read('ExpeditionInfo');
    if (!natural(state?.raidId) || (state.raidId && !state.formation)) throw Error('远征编队未同步');
    if (state.formation) markUsed(used, state.formation.petUid);
  }
  if (available('极限试炼')) {
    const state = await read('UltraOpen');
    if (!natural(state?.raidId)) throw Error('极限试炼开放状态未同步');
    if (state.raidId) {
      const { forms } = await read('UltraInfo');
      if (!Array.isArray(forms)) throw Error('极限试炼编队未同步');
      for (const formation of forms) markUsed(used, formation.petUid);
    }
  }
  if (tournamentRunning(client.tournament) && client.tournament.qualified) {
    const { team } = await read('TournamentFormation');
    if (!Array.isArray(team)) throw Error('擂台赛编队未同步');
    for (const slot of team) {
      if (slot.formation) markUsed(used, slot.formation.petUid);
    }
  }
}

function equipmentMayBeDecomposed(item, forge) {
  if (item.refineLv !== 0 || !natural(item.star)) return false;
  if (forge.keepMinStar > 0 && item.star >= forge.keepMinStar) return false;
  const attrs = item.attr;
  if (!Array.isArray(attrs) || attrs.some(a => !natural(a?.rating) || a.rating > 4)) return false;
  // 旧配置沿用库存装备的保护规则：带任意评级就保留。明确设定门槛后按 A、S 条数判断。
  if (!forge.keepMinA) return !attrs.some(a => a.rating > 0);
  return attrs.filter(a => a.rating >= 3).length < forge.keepMinA;
}

function recoveryPets(ledger, role, shared) {
  if (!role.worldId || !role.playerId) throw Error('海兽放生前无法核对角色与区服');
  const used = new Set();
  if (shared.pending && shared.role.worldId === role.worldId && shared.role.playerId === role.playerId) {
    markUsed(used, shared.original.petUid);
    markUsed(used, shared.target.petUid);
  }
  for (const {details:{petSwap}} of worldBossPetSwaps(ledger)) {
    markUsed(used,petSwap.originalUid);
    markUsed(used,petSwap.targetUid);
  }
  const actor = role.worldId + ':' + role.playerId;
  const league = ledger.keyRecord('league-order:' + actor);
  if (league && typeof league.details?.restore !== 'boolean') throw Error('积分赛队序恢复状态未确认');
  if (league?.details?.restore) {
    if (!Array.isArray(league.details.signatures) || !Array.isArray(league.details.temporary))
      throw Error('积分赛待恢复队序未完整同步');
    // formationSignature 的第二项是精确的海兽编号。
    for (const signature of [...league.details.signatures, ...league.details.temporary]) markUsed(used, JSON.parse(signature)[1]);
  }
  const ultra = ledger.keyRecords({kinds:['ultraFormation','ultraTactics'], details:{
    scope:['ultra-formation:' + actor,'ultra-tactics:' + actor],
    phase:['prepared','applying','active','manual','restoring'],
  }});
  for (const {details} of Object.values(ultra)) {
    for (const group of [details.before,details.target]) {
      if (!Array.isArray(group)) throw Error('极限试炼待恢复编队未完整同步');
      for (const formation of group) markUsed(used,formation.petUid);
    }
  }
  return used;
}

async function eligibleItems(client,config,equipment,qualities,newIds,player,settings,used) {
  const read = (n,b={}) => client.request(n+'Request',b,n+'Response',8000);
  let all, definitions;
  if (equipment) {
    const heroes = (await read('AllHero')).heroes;
    if (!Array.isArray(heroes)||!heroes.length) throw Error('英雄列表未同步');
    for (const hero of heroes) {
      if (!Array.isArray(hero.equips)) throw Error('装备归属未同步');
      for (const item of hero.equips) markUsed(used,item.uid);
    }
    all=inventoryMap((await read('Equips')).equip);
    definitions=new Map(config.tables.EquipCfg.data.map(row=>[row.id,row.quality]));
  } else {
    for (const id of settings.petRoom?.levelUids ?? []) markUsed(used,id);
    for (const preset of settings.lineups?.presets ?? []) markUsed(used,preset.formation.petUid);
    const buildings=(await read('OnWater')).building;
    if (!Array.isArray(buildings)||!buildings.length) throw Error('海兽值守未同步');
    for (const b of buildings) {
      if (b.petServe) markUsed(used,b.petServe.petUid);
      if (b.fleet?.formation) markUsed(used,b.fleet.formation.petUid);
    }
    const main=(await read('GetFormation',{module:1})).formation;
    if (main) markUsed(used,main.petUid);
    const teams=(await read('LeagueInfo')).ownFormations;
    if (!Array.isArray(teams)) throw Error('积分赛编队未同步');
    for(const team of teams)markUsed(used,team.petUid);
    await protectActivityPets(read, client, config, player, used);
    all=inventoryMap((await read('AllPet')).pets);
    definitions=new Map(config.tables.PetBreedCfg.data.map(row=>[row.petId,row.quality]));
  }
  return [...all].filter(([id,item])=>{
    // 装备星级由锻造随机决定，不代表养成；海兽星级和等级才表示已投入养成。
    if (used.has(id)||!baseLevel(item.level)||(!equipment&&!baseLevel(item.star)&&!newIds.has(id))||item.rerollAttrs?.length) return false;
    const untouched=equipment ? equipmentMayBeDecomposed(item,settings.forge)
      : item.grade===0 && (newIds.has(id)||(!item.extAttrs?.length && !item.extAttrs2?.length)) && !item.profFeed?.some(p=>p.attrFeed?.some(a=>a.times>0));
    return untouched && qualities.includes(definitions.get(equipment?item.equipId:item.petId));
  }).map(([id])=>id);
}

// 定期回读完整库存，结清已经消失的 UID。仍在场的待确认记录继续防重。
export async function reconcileCleanup(client, ledger, kind, enabled) {
  if (!ledger || !enabled() || client.connected === false) return null;
  const equipment = kind === 'forge', prefix = equipment ? 'equip-dispose:' : 'pet-release:';
  const pending = Object.entries(ledger.keyRecords({prefixes:[prefix],unconfirmedOnly:true})).filter(([key, record]) => key.startsWith(prefix) && !record.confirmed);
  if (!pending.length) return null;
  const label = equipment ? '装备自动分解' : '海兽自动放生';
  const epoch = client.connectionEpoch, inventory = equipment ? 'Equips' : 'AllPet';
  try {
    const reply = await client.request(inventory + 'Request', {}, inventory + 'Response', 8000);
    const owned = inventoryMap(equipment ? reply.equip : reply.pets);
    if (!enabled() || client.connected === false || client.connectionEpoch !== epoch) return null;
    const missing = pending.filter(([key]) => !owned.has(key.slice(prefix.length))).map(([key, record]) => ({ key, id: record.id }));
    const count = missing.length ? ledger.reconcileMissingCleanup(missing) : 0;
    return count ? { label, ok: true, status: 'confirmed', note: '完整库存已无原对象，核销 ' + count + ' 条待确认记录' }
      : null;
  } catch (error) {
    return { label, ok: false, status: 'unknown', error: '清理记录待核对：' + error.message };
  }
}

// 实际清理由已确认的领取触发，发送前重新读取占用与库存。
export async function cleanupAfterClaim(client,config,settings,ledger,kind,enabled,newlyClaimed=[],player) {
  const equipment=kind==='forge',prefix=equipment?'equip-dispose:':'pet-release:';
  const group=settings[kind],on=equipment?group.decompose:group.release;
  const qualities=equipment?group.decomposeQualities:group.releaseQualities;
  if (!ledger || !enabled()) return null;
  if (!on || !qualities?.length) return reconcileCleanup(client, ledger, kind, enabled);
  const epoch = client.connectionEpoch;
  const role=equipment ? null : {worldId:exactAutomationId(player?.worldId),playerId:exactAutomationId(player?.playerId??player?.id)};
  const current = () => enabled() && client.connected !== false && client.connectionEpoch === epoch &&
    (!role || role.worldId===exactAutomationId(player?.worldId) && role.playerId===exactAutomationId(player?.playerId??player?.id));
  const newIds=new Set(newlyClaimed.map(exactAutomationId).filter(Boolean));
  const label=equipment?'装备自动分解':'海兽自动放生';
  const counter = equipment ? 'forgeDecomposed' : 'petReleased';
  try {
    const settled = await reconcileCleanup(client, ledger, kind, current);
    if (settled?.ok === false || !current()) return settled;
    const sharedState=()=>equipment ? null : readLineupRuntime(ledger.accountId);
    const eligible=shared=>eligibleItems(client,config,equipment,qualities,newIds,player,settings,
      equipment ? new Set() : recoveryPets(ledger,role,shared));
    const candidates=await eligible(sharedState());
    if(!current())return settled;
    if(!candidates.length)return settled ?? {label,skipped:true,reason:'未发现所选品质的闲置未养成对象'};
    async function confirmEligible(unchanged = () => true) {
      const shared=sharedState();
      const fresh=new Set(await eligible(shared));
      const ids=candidates.filter(id=>fresh.has(id)&&unchanged(id)&&!ledger.hasKey(prefix+id));
      if (!ids.length||!current())return settled;
      const tickets=[];
      try {for(const id of ids)tickets.push(ledger.reserve({[counter]:1},{},{},{uniqueKey:prefix+id}));}
      catch(error){for(const t of tickets)ledger.cancel(t);throw error;}
      if(!current()){for(const t of tickets)ledger.cancel(t);return settled;}
      const name=equipment?'DecomposeEquipRequest':'FreePetRequest';
      try {
        if(equipment)await client.request(name,{uid:ids.map(automationWireId)},'DecomposeEquipResponse',8000,{beforeSend:current});
        else await client.sendWatch(name,{petUid:ids.map(automationWireId)},{window:600,beforeSend:()=>{
          if (!current()) return false;
          const used=recoveryPets(ledger,role,shared);
          return ids.every(id=>unchanged(id)&&!used.has(id));
        }});
        if (!current()) return { label, ok: false, status: 'unknown', error: '连接已变化，保留清理记录' };
        const reply=await client.request(equipment?'EquipsRequest':'AllPetRequest',{},equipment?'EquipsResponse':'AllPetResponse');
        const remaining=inventoryMap(equipment?reply.equip:reply.pets);
        if (!current()) return { label, ok: false, status: 'unknown', error: '连接已变化，保留清理记录' };
        let confirmed=0;
        for(const [i,id] of ids.entries())if(!remaining.has(id)){ledger.confirm(tickets[i]);confirmed++;}
        return {label,ok:confirmed===ids.length,status:confirmed===ids.length?'confirmed':'unknown',
          note:[settled?.note,'库存核对 '+confirmed+'/'+ids.length].filter(Boolean).join('。')};
      }catch(error){
        if(error.notSent||error.prompt&&error.request===name){
          for(const t of tickets)ledger.cancel(t);
          if(error.notSent&&ids.some(id=>!unchanged(id)))return {label,skipped:true,reason:'候选海兽已更新，本批未发送，等待重新筛选'};
          return {label,ok:false,status:'rejected',error:error.message};
        }
        return {label,ok:false,status:'unknown',error:'结果待确认，保留记录'};
      }
    }
    return await (equipment ? confirmEligible() : withLineupLock(ledger.accountId,()=>watchReleaseCandidates(client,confirmEligible)));
  }catch(error){
    if(error.code==='LINEUP_BUSY')return {label,skipped:true,reason:error.message};
    return {label,ok:false,error:error.message};
  }
}
