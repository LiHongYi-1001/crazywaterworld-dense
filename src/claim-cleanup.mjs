import { exactAutomationId, automationWireId } from './automation-policy.mjs';
import { clock, natural, positive, table } from './activity-actions.mjs';
import { gameplayOpenDay, seasonOf, worldOpenDays } from './reward-calendar.mjs';
import { tournamentRunning } from './side-rewards.mjs';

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

async function eligibleItems(client,config,equipment,qualities,newIds,player,protectedPets=[]) {
  const read = (n,b={}) => client.request(n+'Request',b,n+'Response',8000);
  const used = new Set();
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
    for (const id of protectedPets) markUsed(used,id);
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
    const untouched=equipment ? item.refineLv===0 && (newIds.has(id)||!(item.attr??[]).some(a=>a.rating>0))
      : item.grade===0 && (newIds.has(id)||(!item.extAttrs?.length && !item.extAttrs2?.length)) && !item.profFeed?.some(p=>p.attrFeed?.some(a=>a.times>0));
    return untouched && qualities.includes(definitions.get(equipment?item.equipId:item.petId));
  }).map(([id])=>id);
}

// 定期回读完整库存，结清已经消失的 UID。仍在场的待确认记录继续防重。
export async function reconcileCleanup(client, ledger, kind, enabled) {
  if (!ledger || !enabled() || client.connected === false) return null;
  const equipment = kind === 'forge', prefix = equipment ? 'equip-dispose:' : 'pet-release:';
  const pending = Object.entries(ledger.keyRecords()).filter(([key, record]) => key.startsWith(prefix) && !record.confirmed);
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

// 实际清理仍由已确认的领取触发，筛选规则和新领取对象的处理沿用原逻辑。
export async function cleanupAfterClaim(client,config,settings,ledger,kind,enabled,newlyClaimed=[],player) {
  const equipment=kind==='forge',prefix=equipment?'equip-dispose:':'pet-release:';
  const group=settings[kind],on=equipment?group.decompose:group.release;
  const qualities=equipment?group.decomposeQualities:group.releaseQualities;
  if (!ledger || !enabled()) return null;
  if (!on || !qualities?.length) return reconcileCleanup(client, ledger, kind, enabled);
  const epoch = client.connectionEpoch;
  const current = () => enabled() && client.connected !== false && client.connectionEpoch === epoch;
  const newIds=new Set(newlyClaimed.map(exactAutomationId).filter(Boolean));
  const label=equipment?'装备自动分解':'海兽自动放生';
  const counter = equipment ? 'forgeDecomposed' : 'petReleased';
  try {
    const settled = await reconcileCleanup(client, ledger, kind, current);
    if (settled?.ok === false || !current()) return settled;
    const protectedPets=settings.petRoom?.levelUids;
    const candidates=await eligibleItems(client,config,equipment,qualities,newIds,player,protectedPets);
    if(!current())return settled;
    if(!candidates.length)return settled ?? {label,skipped:true,reason:'未发现所选品质的闲置未养成对象'};
    const fresh=new Set(await eligibleItems(client,config,equipment,qualities,newIds,player,protectedPets));
    const ids=candidates.filter(id=>fresh.has(id)&&!ledger.hasKey(prefix+id));
    if (!ids.length||!current())return settled;
    const tickets=[];
    try {for(const id of ids)tickets.push(ledger.reserve({[counter]:1},{},{},{uniqueKey:prefix+id}));}
    catch(error){for(const t of tickets)ledger.cancel(t);throw error;}
    if(!current()){for(const t of tickets)ledger.cancel(t);return settled;}
    const name=equipment?'DecomposeEquipRequest':'FreePetRequest';
    try {
      if(equipment)await client.request(name,{uid:ids.map(automationWireId)},'DecomposeEquipResponse',8000,{beforeSend:current});
      else await client.sendWatch(name,{petUid:ids.map(automationWireId)},{window:600,beforeSend:current});
      if (!current()) return { label, ok: false, status: 'unknown', error: '连接已变化，保留清理记录' };
      const reply=await client.request(equipment?'EquipsRequest':'AllPetRequest',{},equipment?'EquipsResponse':'AllPetResponse');
      const remaining=inventoryMap(equipment?reply.equip:reply.pets);
      if (!current()) return { label, ok: false, status: 'unknown', error: '连接已变化，保留清理记录' };
      let confirmed=0;
      for(const [i,id] of ids.entries())if(!remaining.has(id)){ledger.confirm(tickets[i]);confirmed++;}
      return {label,ok:confirmed===ids.length,status:confirmed===ids.length?'confirmed':'unknown',
        note:[settled?.note,'库存核对 '+confirmed+'/'+ids.length].filter(Boolean).join('。')};
    }catch(error){
      if(error.notSent||error.prompt&&error.request===name){for(const t of tickets)ledger.cancel(t);return {label,ok:false,status:'rejected',error:error.message};}
      return {label,ok:false,status:'unknown',error:'结果待确认，保留记录'};
    }
  }catch(error){return {label,ok:false,error:error.message};}
}
