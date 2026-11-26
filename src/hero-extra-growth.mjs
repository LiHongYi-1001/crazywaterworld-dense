import {readWornBadgePlan,badgeGrowthMatched,watchBadgeGrowth} from './hero-badge-growth.mjs';
import {reserveGold,reconcileGold,rejectGold,cancelUnsentGold} from './gold-reservations.mjs';
import{read,table,positive,natural,moduleOpen,itemBalance,waiting}from './activity-actions.mjs';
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

export async function readHeroExtraGrowth(client,config,player,settings){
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
 let equipment=null;if(options.equipment){equipment=await readHeroEquipment(client,config,player.level);for(const item of equipment.items)if(heroIds.includes(item.owner)&&item.level<options.equipmentTarget&&natural(item.nextCost))actions.push({heroId:item.owner,uid:item.uid,kind:'equipment',target:item.level+1,request:'EnhanceEquipRequest',before:item.level,costs:[{id:'精铁',num:item.nextCost}],label:item.owner+' 当前穿戴装备强化至 '+(item.level+1)+' 级'});}
 let badges=null;if(options.badge){badges=await readWornBadgePlan(client,config,player,settings,all.heroes);actions.push(...badges.actions);notes.push(...badges.notes);}
 const eligible=[];for(const action of actions){if(action.costs.some(c=>typeof c.id!=='string'||!positive(c.num)))continue;let enough=true;for(const c of action.kind==='badge'?[]:action.costs){const keep=c.id===action.fragmentItem?action.fragmentReserve:options.keepMaterials;if(await itemBalance(client,c.id)-c.num<keep){enough=false;break;}}if(enough)eligible.push(action);else notes.push(action.label+'：资源不足或需保留');}
 return{heroes:all.heroes,equipment,badges,actions:eligible,notes};
}
function matched(e,state){if(e.kind==='badge')return badgeGrowthMatched(e,state.badges);if(e.kind==='equipment')return state.equipment?.items.some(i=>i.uid===e.uid&&i.level>=e.target);const hero=state.heroes.find(h=>h.heroId===e.heroId);return hero&&(e.kind==='skill'?(hero.skillUpgrades?.[0]??0)>=e.target:e.kind==='level'?(hero.exclusive?.level??0)>=e.target:(hero.exclusive?.star??0)>=e.target);}
export async function serviceHeroExtraGrowth(client,config,{player,getSettings,ledger,enabled,report}){
 const settings=getSettings(),options=settings.heroExtra;if(!options?.enabled||!ledger)return;const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];if(actor.some(v=>!v))return;const scope='hero-extra:'+actor.join(':'),ctx={report,label:'英雄专项养成'};
 const allowed=()=>enabled()&&client.connected&&getSettings()===settings&&getSettings().heroExtra===options&&options.enabled&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':');
 const state=await readHeroExtraGrowth(client,config,player,settings);
 for(const[key,record]of Object.entries(ledger.keyRecords())){if(record.confirmed||record.details?.scope!==scope)continue;if(matched(record.details.expected,state)){ledger.resolveKey(key,true);report({label:ctx.label,ok:true,reason:'已核实前次专项养成'});}else waiting(ctx,'前次养成进度待核实，不重复消耗');return;}
 if(!options.dailyLimit)return waiting(ctx,'专项养成每日上限为0');const action=state.actions[0];if(!action)return waiting(ctx,state.notes.join('；')||'指定英雄已达目标或条件未满足');
 const pendingManual = () => pendingBaseMaterialSpends(ledger,player).filter(([, {details}]) =>
   Object.hasOwn(exclusiveUpgradeFields, details.evidence?.request) && (details.targets?.includes('hero:'+action.heroId)
     || action.costs.some(cost => details.materials?.includes(cost.id))));
 for (const [key] of pendingManual()) {
   await reconcileTrackedSpends(client,player,ledger,{ key, enabled:allowed });
 }
 if (pendingManual().length) return waiting(ctx,'专武手动操作待确认，暂缓相关养成');
 const badgeRevision=action.kind==='badge'?watchBadgeGrowth(client).revision:null;
 const fresh=await readHeroExtraGrowth(client,config,player,settings);if(!allowed()||badgeRevision!==null&&watchBadgeGrowth(client).revision!==badgeRevision||!fresh.actions.some(a=>hash(a)===hash(action)))return;
 const key=scope+':'+hash(action);if(ledger.hasKey(key))return waiting(ctx,'本次养成状态已有记录');let ticket,goldTicket;
 try{ticket=ledger.reserve({heroExtraActions:1,...(action.kind==='badge'&&action.goldCost?{heroBadgeGold:action.goldCost}:{})},{heroExtraActions:options.dailyLimit,...(action.kind==='badge'&&action.goldCost?{heroBadgeGold:options.badgeDailyGoldLimit}:{})},{},{uniqueKey:key,details:{scope,expected:action}});}catch(error){return waiting(ctx,error.message);}
 const beforeSend=()=>{if(!allowed()||badgeRevision!==null&&watchBadgeGrowth(client).revision!==badgeRevision)throw Object.assign(new Error('专项养成已取消'),{notSent:true});return true;};
 try{
  if(action.kind==='badge'){if(action.goldCost)try{goldTicket=reserveGold(player,action.goldBefore,action.goldCost,action.request);}catch(error){throw Object.assign(error,{notSent:true});}await client.request(action.request,{uid:automationWireId(action.uid),decomposeUid:[],expItemNum:action.expItemNum},'EnhanceBadgeResponse',15000,{beforeSend});}
  else if(action.kind==='equipment')await enhanceHeroEquipment(client,config,player.level,{uid:action.uid,expectedLevel:action.before,expectedOwner:action.heroId,maxCost:action.costs[0].num,enabled:allowed,beforeSend});
  else await client.sendWatch(action.request,{heroId:action.heroId,...(action.kind==='star'?{universal:false}:{})},{window:500,beforeSend});
  const after=await readHeroExtraGrowth(client,config,player,settings);if(action.kind==='badge')reconcileGold(player,after.badges?.gold);if(!matched(action,after))throw new Error('专项养成后目标进度尚未确认');ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed'});
 }catch(error){const reject=error.notSent||(error.prompt&&error.request===action.request);if(reject)ledger.cancel(ticket);if(error.notSent)cancelUnsentGold(goldTicket);else if(reject)rejectGold(goldTicket,error);report({label:action.label,ok:false,status:reject?'rejected':'unknown',error:error.message});}
}
