import { limitOrUnlimited } from './configured-limits.mjs';
import {read,table,natural,positive,moduleOpen} from './activity-actions.mjs';
import {exactAutomationId} from './automation-policy.mjs';
import {retainGoldBarrier} from './gold-reservations.mjs';

const badgeWatches=new WeakMap();
export function watchBadgeGrowth(client){let state=badgeWatches.get(client);if(!state){state={revision:0};badgeWatches.set(client,state);client.on?.('message',({name})=>{if(['SCUpdateHero','SCUpdateBadge','SCBadgeDelete'].includes(name))state.revision++;});}return state;}

// 佩戴徽章(Badge)与全局藏品(Antique)分开处理；只使用已有经验，不分解/换装/升星。
export async function readWornBadgePlan(client,config,player,settings,heroes,{bag:knownBag,wallet:knownWallet}={}){
 const p=settings.heroExtra,actions=[],notes=[],quotes=[];
 const heroIds=p.useHeroList?settings.heroes.heroIds:p.heroIds;
 if(!moduleOpen(config,player,'英雄徽章'))return{items:[],actions,notes:['英雄徽章尚未开放']};
 const [all,bag,wallet]=await Promise.all([read(client,'Badges'),knownBag??read(client,'AllItem'),knownWallet??read(client,'AllResource')]);
 if(!Array.isArray(all.badge)||!Array.isArray(bag.items)||!Array.isArray(wallet.list))throw Error('佩戴徽章、经验或金币未完整返回');
 const owners=new Map();for(const hero of heroes)for(const b of hero.badges??[]){const uid=exactAutomationId(b.uid);if(!uid||owners.has(uid))throw Error('佩戴徽章标识无效或归属重复');owners.set(uid,{heroId:hero.heroId,pos:b.pos,badgeId:b.badgeId});}
 const stock=bag.items.filter(i=>i.itemId==='徽章经验');if(stock.some(i=>!natural(i.num)))throw Error('徽章经验未确认');const expStock=stock.reduce((n,i)=>n+i.num,0),gold=wallet.list.find(r=>r.res===3)?.amount;
 if(!natural(expStock)||!natural(gold))throw Error('徽章经验或金币余额无效');
 const seen=new Set(),items=[];for(const badge of all.badge){const uid=exactAutomationId(badge.uid);if(!uid||seen.has(uid))throw Error('徽章仓库编号无效或重复');seen.add(uid);items.push({...badge,uid,owner:owners.get(uid)?.heroId??null,pos:owners.get(uid)?.pos});}
 for(const item of items){
  if(!heroIds.includes(item.owner)||!p.badge||!p.badgeTarget||item.level>=p.badgeTarget)continue;
  const owner=owners.get(item.uid),definition=table(config,'HeroBadgeCfg').find(r=>r.id===item.badgeId),cap=table(config,'HeroBadgeAttrCfg').find(r=>r.id===item.badgeId&&r.star===item.star)?.maxLevel,next=table(config,'HeroBadgeLevelCfg').find(r=>r.level===item.level+1);
  if(!definition||owner.badgeId!==item.badgeId||!positive(item.level)||!natural(item.exp)||!positive(cap)||item.level>=cap||!positive(next?.exp)||!natural(next.goldExpRadio)||item.exp>=next.exp){notes.push(item.owner+' 徽章等级、上限或费用未能完整确认');continue;}
  const exp=next.exp-item.exp,cost=exp*next.goldExpRadio;
  if(!natural(cost)||!positive(exp))throw Error('徽章强化费用超出安全范围');
  const action={kind:'badge',request:'EnhanceBadgeRequest',heroId:item.owner,pos:item.pos,uid:item.uid,badgeId:item.badgeId,before:item.level,target:item.level+1,expItemNum:exp,goldCost:cost,goldBefore:gold,goldAfter:gold-cost,stockAfter:expStock-exp,costs:[{id:'徽章经验',num:exp},...(cost?[{id:'GOLD',num:cost}]:[])],label:item.owner+' 当前佩戴'+definition.name+'强化至 '+(item.level+1)+' 级'};
  const reason=expStock-exp<Math.max(p.keepMaterials,p.keepBadgeExp)||gold-cost<p.keepBadgeGold?'徽章经验或金币不足保留量'
   :cost>0&&(!limitOrUnlimited(p.badgeDailyGoldLimit)||cost>limitOrUnlimited(p.badgeDailyGoldLimit))?'徽章金币日限为0或单次费用超过日限':'';
  quotes.push({...action,reason});
  if(reason)notes.push(item.owner+' '+reason);
  else actions.push(action);
 }
 return{items,expStock,gold,actions,quotes,notes};
}
export function badgeGrowthMatched(action,state){return state?.items.some(b=>b.uid===action.uid&&b.badgeId===action.badgeId&&b.level>=action.target)&&state.expStock<=action.stockAfter&&state.gold<=action.goldAfter;}
// 登录和挂机开始时恢复未决金币屏障，不依赖新开关仍开启。
export function restoreHeroBadgeGoldReservations(player,ledger){
 if(!player||typeof ledger?.keyRecords!=='function')return;const world=exactAutomationId(player.worldId),actor=exactAutomationId(player.playerId);if(!world||!actor)return;const scope='hero-extra:'+world+':'+actor;
 for(const record of Object.values(ledger.keyRecords({unconfirmedOnly:true,details:{scope,'expected.kind':'badge'}}))){const e=record.details?.expected;if(!record.confirmed&&record.details?.scope===scope&&e?.kind==='badge'&&positive(e.goldCost)&&natural(e.goldAfter))retainGoldBarrier(player,e.goldAfter,'EnhanceBadgeRequest');}
}
