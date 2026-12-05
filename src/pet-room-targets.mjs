import { limitOrUnlimited } from './configured-limits.mjs';
import{rewardData}from './missing-rewards.mjs';
import{read,table,natural,positive,itemBalance,waiting}from './activity-actions.mjs';
import{exactAutomationId}from './automation-policy.mjs';import{createHash}from 'node:crypto';
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
const fed=pet=>(pet.profFeed??[]).reduce((n,p)=>n+(p.attrFeed??[]).reduce((v,a)=>v+a.times,0),0);
export function petRoomNeedsAdvance(building,pets,options,config){
  if(!options?.enabled||!options.advance)return false;
  const target=options.grades.find(r=>r.id===building.buildingId)?.target??0;
  const pet=pets.find(p=>exactAutomationId(p.uid)===exactAutomationId(building.petServe?.petUid));
  const next=table(config,'PetAdvancedCfg').find(r=>r.grade===(pet?.grade??0)+1);
  return !!(pet && target>pet.grade && next && pet.level>=next.level);
}
export function planPetRooms(config,water,pets,player,options,availableExperience=Infinity){
  const actions=[],notes=[];
  const rooms=new Set(table(config,'BuildingUnlockCfg').filter(r=>r.buildingType==='宠物战备室').map(r=>r.buildingId));
  const group = options.level && options.levelMode === 'group';
  const owned = new Map(pets.map(p => [exactAutomationId(p.uid),p]));
  const members = new Set(options.levelUids ?? []);
  const target = group ? [30,65,100].find(level => [...members].some(id => (owned.get(id)?.level ?? 0) < level)) : null;
  if (group) {
    if (!members.size) notes.push('先选择分档升级的海兽');
    else if (!target) notes.push('所选海兽已全部达到 100 级');
    else {
      const stationed = new Set((water.building ?? []).filter(b => rooms.has(b.buildingId) && b.level > 0)
        .map(b => exactAutomationId(b.petServe?.petUid)));
      notes.push('集体升级本档 ' + target + ' 级 · ' + [...members].filter(id => (owned.get(id)?.level ?? 0) >= target).length + '/' + members.size + ' 已达标');
      if ([...members].some(id => (owned.get(id)?.level ?? 0) < target && !stationed.has(id))) notes.push('未达标的海兽仍有未值守或待同步项');
    }
  }
  for(const b of water.building??[]){
    if(!rooms.has(b.buildingId)||!positive(b.level))continue;
    const uid=exactAutomationId(b.petServe?.petUid),pet=uid?pets.find(p=>exactAutomationId(p.uid)===uid):null;
    if(!pet){notes.push(b.buildingId+'：未确认在岗海兽');continue;}
    const level=group ? (members.has(uid) ? target ?? 0 : 0) : options.levels.find(r=>r.id===b.buildingId)?.target??0;
    const grade=options.grades.find(r=>r.id===b.buildingId)?.target??0;
    const common={buildingId:b.buildingId,uid,petId:pet.petId,level:pet.level,grade:pet.grade,fed:fed(pet)};
    if(options.level && level>pet.level){
      const next=table(config,'PetLevelCfg').find(r=>r.level===pet.level+1);
      if(next && player.level>=next.playerLevel && next.cost?.length===2 && next.cost[0]==='宠物经验' && positive(next.cost[1])){
        if(next.cost[1]<=availableExperience){
          actions.push({...common,kind:'level',request:'PetLevelUpRequest',costs:[{id:next.cost[0],num:next.cost[1]}],target:next.level,label:b.buildingId+' 海兽升级至 '+next.level+' 级'});
          continue;
        }
        notes.push(b.buildingId+' 海兽经验不足或需保留，跳过升级');
      }else notes.push(b.buildingId+'：等级条件或升级消耗未满足');
    }
    if(!options.advance||!grade||pet.grade>=grade)continue;
    const next=table(config,'PetAdvancedCfg').find(r=>r.grade===pet.grade+1);
    if(!next||pet.level<next.level){notes.push(b.buildingId+'：进阶需要先提升海兽等级');continue;}
    const needed=table(config,'PetFeedAttrCfg').filter(r=>r.level===pet.grade).reduce((n,r)=>n+(r.attrCounts??[]).reduce((v,x)=>v+x,0),0);
    if(!positive(needed)||!natural(common.fed)){notes.push(b.buildingId+'：进阶投喂进度未确认');continue;}
    if(common.fed>=needed)actions.push({...common,kind:'advance',request:'PetUpgradeRequest',costs:[],target:next.grade,label:b.buildingId+' 海兽进阶至 '+next.grade+' 阶'});
    else{
      const costs=(b.petServe.upgradeRequirements??[]).map(r=>Array.isArray(r)?{id:r[0],num:r[1]}:{id:r.id,num:r.num});
      if(costs.length&&costs.every(c=>typeof c.id==='string'&&positive(c.num)))actions.push({...common,kind:'feed',request:'PetUpgradeFeedRequest',costs,target:needed,label:b.buildingId+' 投喂进阶材料'});
      else notes.push(b.buildingId+'：未确认进阶材料');
    }
  }
  if (group) actions.sort((a,b) => Number(b.kind==='level')-Number(a.kind==='level') || (a.kind==='level' && b.kind==='level' ? a.level-b.level : 0));
  return{actions,notes};
}
export async function readPetRoomTargets(client,config,player,options){
  const raw=await client.request('OnWaterRequest',{},'OnWaterResponse'),water=rewardData(raw),all=await read(client,'AllPet');
  for(const[index,b]of(water.building??[]).entries())if(b.petServe)b.petServe.petUid=exactAutomationId(raw.building[index].petServe?.petUid);
  if(new Set(all.pets?.map(p=>exactAutomationId(p.uid))).size!==all.pets?.length || all.pets?.some(p=>!exactAutomationId(p.uid)))throw new Error('海兽标识无效或重复');
  if(!Array.isArray(water.building)||!Array.isArray(all.pets))throw new Error('战备室或海兽状态未完整返回');
  // read对uid保留Long精度时使用原始读取转换，rewardData的uid始终精确。
  let plan=planPetRooms(config,water,all.pets,player,options);
  const eligible=[];
  if(plan.actions.some(a=>a.costs.length)){const bag=await read(client,'AllItem');if(!Array.isArray(bag.items)||bag.items.some(r=>!natural(r.num)))throw Error('战备室材料库存未同步');const stock=new Map();for(const r of bag.items)stock.set(r.itemId,(stock.get(r.itemId)??0)+r.num);
   if(options.advanceWhenExperienceShort){
    const availableExperience=(stock.get('宠物经验')??0)-options.keepExp;
    plan=planPetRooms(config,water,all.pets,player,options,availableExperience);
   }
   for(const action of plan.actions){if(action.costs.every(c=>(stock.get(c.id)??0)-c.num>=(c.id==='宠物经验'?options.keepExp:options.keepMaterials)))eligible.push(action);else plan.notes.push(action.label+'：材料不足或需保留');}
  }else eligible.push(...plan.actions);
  return{water,pets:all.pets,...plan,actions:eligible};
}
function matches(e,pet){return pet&&(e.kind==='level'?pet.level>=e.target:e.kind==='advance'?pet.grade>=e.target:fed(pet)>e.fed||pet.grade>e.grade);}
export function petRoomScope(player) {
  const actor = [exactAutomationId(player?.playerId), exactAutomationId(player?.worldId)];
  return actor.every(Boolean) ? 'pet-room:' + actor.join(':') : '';
}
export async function servicePetRoomTargets(client,config,{player,getSettings,ledger,enabled,report,beforeAction}){
  const settings=getSettings(),options=settings.petRoom;
  if(!options?.enabled||!settings.loop.world||!ledger)return;
  const scope=petRoomScope(player);if(!scope)return waiting({report,label:'海兽战备室'},'角色身份未确认');
  const allowed=()=>enabled()&&getSettings()===settings&&getSettings().petRoom===options&&options.enabled&&settings.loop.world&&scope===petRoomScope(player);
  const state=await readPetRoomTargets(client,config,player,options);
  for(const[key,record]of Object.entries(ledger.keyRecords({unconfirmedOnly:true,details:{scope}}))){
    if(record.confirmed||record.details?.scope!==scope)continue;
    const e=record.details.expected,pet=state.pets.find(p=>exactAutomationId(p.uid)===e.uid);
    if(matches(e,pet)){ledger.resolveKey(key,true);report({label:'海兽战备室',ok:true,reason:'已核实前次养成进度'});}
    else waiting({report,label:'海兽战备室'},'前次养成结果待核实，不重复投喂或升级');return;
  }
  if(!limitOrUnlimited(options.dailyLimit))return waiting({report,label:'海兽战备室'},'每日养成上限为0，不新增操作');
  for(const action of state.actions){
    let enough=true;for(const cost of action.costs){const keep=cost.id==='宠物经验'?options.keepExp:options.keepMaterials;if(await itemBalance(client,cost.id)-cost.num<keep){enough=false;break;}}
    if(!enough)continue;
    const fresh=await readPetRoomTargets(client,config,player,options);
    if(!allowed())return;
    if(!fresh.actions.some(a=>digest(a)===digest(action)))continue;
    const key=scope+':'+digest(action);if(ledger.hasKey(key))continue;
    if(beforeAction)await beforeAction(action);
    if(!allowed())return;
    let ticket;try{ticket=ledger.reserve({petRoomActions:1},{petRoomActions:limitOrUnlimited(options.dailyLimit)},{},{uniqueKey:key,details:{scope,expected:action}});}catch(error){return waiting({report,label:action.label},error.message);}
    try{
      await client.sendWatch(action.request,{buildingId:action.buildingId},{window:500,beforeSend:()=>{if(!allowed())throw Object.assign(new Error('战备室设置已变化，未发送'),{notSent:true,released:true});return true;}});
      const after=await read(client,'AllPet');if(!matches(action,after.pets?.find(p=>exactAutomationId(p.uid)===action.uid)))throw new Error('海兽养成进度尚未确认');
      ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed'});
    }catch(error){const rejected=error.notSent||(error.prompt&&error.request===action.request);if(rejected)ledger.cancel(ticket);report({label:action.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});}
    return;
  }
  waiting({report,label:'海兽战备室'},state.notes.join('；')||'已达目标或材料需保留');
}
