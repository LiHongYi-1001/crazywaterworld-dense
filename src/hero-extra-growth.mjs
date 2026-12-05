import { limitOrUnlimited } from './configured-limits.mjs';
import {readWornBadgePlan,badgeGrowthMatched,watchBadgeGrowth} from './hero-badge-growth.mjs';
import {reserveGold,reconcileGold,rejectGold,cancelUnsentGold} from './gold-reservations.mjs';
import{read,table,positive,natural,moduleOpen,waiting}from './activity-actions.mjs';
import { exactAutomationId, automationWireId, pendingBaseMaterialSpends, reconcileTrackedSpends } from './automation-policy.mjs';
import{readHeroEquipment,enhanceHeroEquipment}from './hero-equipment.mjs';import{createHash}from 'node:crypto';
import { exclusiveUpgradeFields } from './spend-evidence.mjs';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
const costs=rows=>(rows??[]).map(([id,num])=>({id,num}));
export function exclusiveFragmentReserve(config, settings, hero, quality) {
  const growth = settings.heroes;
  const reserveNext = growth.enabled && growth.star && (!growth.heroIds.length || growth.heroIds.includes(hero.heroId))
    && (!growth.targetStar || hero.star < growth.targetStar);
  const next = reserveNext ? table(config,'HeroStarCfg').find(row => row.star === hero.star + 1) : null;
  return settings.heroExtra.keepFragments + (next?.[quality === 'RED' ? 'consumeRed' : 'consumeOra'] ?? 0);
}

function manualExclusiveHolds(records, action) {
  return records.filter(([, {details}]) => Object.hasOwn(exclusiveUpgradeFields, details.evidence?.request)
    && (details.targets?.includes('hero:'+action.heroId) || action.costs.some(cost => details.materials?.includes(cost.id))));
}

export async function readHeroExtraGrowth(client,config,player,settings,ledger){
 const options=settings.heroExtra,all=await read(client,'AllHero');if(!Array.isArray(all.heroes))throw new Error('英雄列表未完整返回');const actions=[],notes=[],s=Number(BigInt(exactAutomationId(player.worldId)||'0')/1000000n%1000n);
 const heroIds=options.useHeroList?settings.heroes.heroIds:options.heroIds;
 for(const hero of all.heroes.filter(h=>heroIds.includes(h.heroId))){
  const definition=table(config,'HeroCfg').find(r=>r.id===hero.heroId);if(!definition)continue;
  const advance=hero.skillUpgrades?.[0]??0,exLevel=hero.exclusive?.level??0,exStar=hero.exclusive?.star??0,base={heroId:hero.heroId};
  if(options.skillAdvance&&advance<options.skillTarget&&(hero.skillLevels?.[0]??0)>=5){const next=table(config,'HeroSkillAdvanceCfg').find(r=>r.heroId===hero.heroId&&r.skillLv===advance+1),cost=table(config,'HeroSkillAdvanceCostCfg').find(r=>r.level===advance+1)?.advanceCosts?.[0];if(next&&next.season<=s&&cost)actions.push({...base,kind:'skill',target:advance+1,request:'HeroSkillUpgradeRequest',costs:costs([cost]),label:hero.heroId+' 技能进阶至 '+(advance+1)+' 档'});}
  if(moduleOpen(config,player,'英雄专武')&&table(config,'ExclusiveShowCfg').some(r=>r.heroId===hero.heroId)){
   const color=definition.quality==='RED'?1:definition.quality==='ORANGE'?0:null,cap=table(config,'ExclusiveStarCfg').find(r=>r.star===exStar)?.unlockLv;
   if(color===null)continue;
   if(options.exclusiveLevel&&exLevel<options.exclusiveLevelTarget){const next=table(config,'ExclusiveUpgradeCfg').find(r=>r.level===exLevel+1),cost=next?.cost?.[color];if(next&&hero.star>=next.heroStar&&positive(cap)&&exLevel<cap&&cost)actions.push({...base,kind:'level',target:exLevel+1,request:'HeroExclusiveLevelUpRequest',costs:costs([cost]),label:hero.heroId+' 专武升级至 '+(exLevel+1)+' 级'});}
   if(options.exclusiveStar&&hero.exclusive&&exStar<options.exclusiveStarTarget){const next=table(config,'ExclusiveStarCfg').find(r=>r.star===exStar+1);if(next&&hero.star>=next.heroStar&&natural(next.piece)){
    const own=hero.heroId+'碎片',fragmentReserve=exclusiveFragmentReserve(config,settings,hero,definition.quality);
    const extra=next.cost?.[color];actions.push({...base,kind:'star',target:exStar+1,request:'HeroExclusiveStarUpRequest',costs:[...(next.piece?[{id:own,num:next.piece}]:[]),...(extra?costs([extra]):[])],fragmentItem:own,fragmentReserve,label:hero.heroId+' 专武升至 '+(exStar+1)+' 星'});
   }}
  }
 }
 const bag=actions.length || options.equipment || options.badge ? await read(client,'AllItem') : {items:[]};
 if (!Array.isArray(bag.items)) throw Error('专项养成材料未同步');
 const stock = new Map();
 let equipment=null;if(options.equipment){equipment=await readHeroEquipment(client,config,player.level,{roster:all.heroes,bag:bag.items});for(const item of equipment.items)if(heroIds.includes(item.owner)&&item.level<options.equipmentTarget&&natural(item.nextCost))actions.push({heroId:item.owner,uid:item.uid,kind:'equipment',target:item.level+1,request:'EnhanceEquipRequest',before:item.level,costs:[{id:'精铁',num:item.nextCost}],label:item.owner+' 当前穿戴装备强化至 '+(item.level+1)+' 级'});}
 let badges=null;if(options.badge){
   badges=await readWornBadgePlan(client,config,player,settings,all.heroes,{bag});
   for (const {reason,...action} of badges.quotes ?? []) actions.push(action);
   if (natural(badges.gold)) stock.set('GOLD',badges.gold);
   notes.push(...badges.notes);
 }
 const materials = new Set(actions.flatMap(action=>action.costs.map(cost=>cost.id)));
 for (const item of bag.items) {
   if (item.itemId==='GOLD' || !materials.has(item.itemId)) continue;
   const amount = (stock.get(item.itemId) ?? 0) + item.num;
   if (!natural(item.num) || !natural(amount)) throw Error('专项养成材料数量未确认');
   stock.set(item.itemId, amount);
 }
 const scope='hero-extra:'+exactAutomationId(player.worldId)+':'+exactAutomationId(player.playerId);
 const pending=Object.entries(ledger?.keyRecords({details:{scope},unconfirmedOnly:true}) ?? {});
 const manual=pendingBaseMaterialSpends(ledger,player);
 const { counters = {} }=ledger?.snapshot({includeFactoryTasks:false}) ?? {};
 const priority=new Map(heroIds.map((id,index)=>[id,index]));
 actions.sort((a,b)=>priority.get(a.heroId)-priority.get(b.heroId));
 let remaining=limitOrUnlimited(options.dailyLimit)-(counters.heroExtraActions??0);
 let goldLimit=limitOrUnlimited(options.badgeDailyGoldLimit)-(counters.heroBadgeGold??0);
 const stop=!options.enabled?'专项养成未开启':pending.length?'前次养成进度待核实，不重复消耗':'';
 if (stop) notes.push(stop);
 if (remaining<=0) notes.push(limitOrUnlimited(options.dailyLimit)?'今日专项养成次数已用完':'专项养成每日上限为0');
 const next=[], later=[];
 let manualHolds=[];
 for (const action of actions) {
   if (action.costs.some(c=>typeof c.id!=='string'||!positive(c.num))) continue;
   const reasons=[];
   const totals=new Map();
   for (const {id,num} of action.costs) totals.set(id,(totals.get(id)??0)+num);
   for (const [id,num] of totals) {
     let keep=options.keepMaterials;
     if (action.kind==='badge' && id==='GOLD') keep=options.keepBadgeGold;
     else if (action.kind==='badge') keep=Math.max(keep,options.keepBadgeExp);
     else if (id===action.fragmentItem) keep=action.fragmentReserve;
     const shortage=keep+num-(stock.get(id)??0);
     if (shortage>0) reasons.push((id==='GOLD'?'金币':config.materialName?.(id)||id)+'还差 '+shortage);
   }
   if (action.goldCost>0 && action.goldCost>goldLimit) reasons.push('徽章每日金币额度不足');
   if (remaining<=0) reasons.push('今日专项养成额度已用完');
   if (stop) reasons.push(stop);
   if (!reasons.length && !next.length && !manualHolds.length) {
     manualHolds=manualExclusiveHolds(manual,action);
     if (!manualHolds.length) {
       next.push(action);
       remaining--;
       goldLimit-=action.goldCost??0;
       for (const [id,num] of totals) stock.set(id,(stock.get(id)??0)-num);
       continue;
     }
   }
   if (manualHolds.length) reasons.push('专武手动操作待确认');
   later.push({label:action.label,reason:reasons.join(' · ')||'下轮重新核对'});
 }
 if (!next.length && later.length && !notes.includes(later[0].reason)) notes.push(later[0].reason);
 return {heroes:all.heroes,equipment,badges,actions:next,later,pending,manualHolds,notes};
}
function matched(e,state){if(e.kind==='badge')return badgeGrowthMatched(e,state.badges);if(e.kind==='equipment')return state.equipment?.items.some(i=>i.uid===e.uid&&i.level>=e.target);const hero=state.heroes.find(h=>h.heroId===e.heroId);return hero&&(e.kind==='skill'?(hero.skillUpgrades?.[0]??0)>=e.target:e.kind==='level'?(hero.exclusive?.level??0)>=e.target:(hero.exclusive?.star??0)>=e.target);}
export async function serviceHeroExtraGrowth(client,config,{player,getSettings,ledger,enabled,report}){
 const settings=getSettings(),options=settings.heroExtra;if(!options?.enabled||!ledger)return;const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];if(actor.some(v=>!v))return;const scope='hero-extra:'+actor.join(':'),ctx={report,label:'英雄专项养成'};
 const allowed=()=>enabled()&&client.connected&&getSettings()===settings&&getSettings().heroExtra===options&&options.enabled&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':');
 let state=await readHeroExtraGrowth(client,config,player,settings,ledger);
 for(const[key,record] of state.pending){if(matched(record.details.expected,state)){ledger.resolveKey(key,true);report({label:ctx.label,ok:true,reason:'已核实前次专项养成'});}else waiting(ctx,'前次养成进度待核实，不重复消耗');return;}
 if (state.manualHolds.length) {
   for (const [key] of state.manualHolds) await reconcileTrackedSpends(client,player,ledger,{key,enabled:allowed});
   if (!allowed()) return;
   state=await readHeroExtraGrowth(client,config,player,settings,ledger);
 }
 const action=state.actions[0];if(!action)return waiting(ctx,state.notes.join('；')||'指定英雄已达目标或条件未满足');
 const badgeRevision=action.kind==='badge'?watchBadgeGrowth(client).revision:null;
 const fresh=await readHeroExtraGrowth(client,config,player,settings,ledger);if(!allowed()||badgeRevision!==null&&watchBadgeGrowth(client).revision!==badgeRevision||!fresh.actions[0]||hash(fresh.actions[0])!==hash(action))return;
 const key=scope+':'+hash(action);if(ledger.hasKey(key))return waiting(ctx,'本次养成状态已有记录');let ticket,goldTicket;
 try{ticket=ledger.reserve({heroExtraActions:1,...(action.kind==='badge'&&action.goldCost?{heroBadgeGold:action.goldCost}:{})},{heroExtraActions:limitOrUnlimited(options.dailyLimit),...(action.kind==='badge'&&action.goldCost?{heroBadgeGold:limitOrUnlimited(options.badgeDailyGoldLimit)}:{})},{},{uniqueKey:key,details:{scope,expected:action}});}catch(error){return waiting(ctx,error.message);}
 const beforeSend=()=>{if(!allowed()||badgeRevision!==null&&watchBadgeGrowth(client).revision!==badgeRevision ||
   manualExclusiveHolds(pendingBaseMaterialSpends(ledger,player),action).length)throw Object.assign(new Error('专项养成已取消'),{notSent:true});return true;};
 try{
  if(action.kind==='badge'){if(action.goldCost)try{goldTicket=reserveGold(player,action.goldBefore,action.goldCost,action.request);}catch(error){throw Object.assign(error,{notSent:true});}await client.request(action.request,{uid:automationWireId(action.uid),decomposeUid:[],expItemNum:action.expItemNum},'EnhanceBadgeResponse',15000,{beforeSend});}
  else if(action.kind==='equipment')await enhanceHeroEquipment(client,config,player.level,{uid:action.uid,expectedLevel:action.before,expectedOwner:action.heroId,maxCost:action.costs[0].num,enabled:allowed,beforeSend});
  else await client.sendWatch(action.request,{heroId:action.heroId,...(action.kind==='star'?{universal:false}:{})},{window:500,beforeSend});
  const after=await readHeroExtraGrowth(client,config,player,settings);if(action.kind==='badge')reconcileGold(player,after.badges?.gold);if(!matched(action,after))throw new Error('专项养成后目标进度尚未确认');ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed'});
 }catch(error){const reject=error.notSent||(error.prompt&&error.request===action.request);if(reject)ledger.cancel(ticket);if(error.notSent)cancelUnsentGold(goldTicket);else if(reject)rejectGold(goldTicket,error);report({label:action.label,ok:false,status:reject?'rejected':'unknown',error:error.message});}
}
