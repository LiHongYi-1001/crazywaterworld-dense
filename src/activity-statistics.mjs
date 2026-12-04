// 活动统计只读：真实条件、实际进度和领取状态分别展示，不触发领取、购买或战斗。
import {rewardData,weekActivityNames} from './missing-rewards.mjs';
import {openRankWindows} from './activity-rankings.mjs';
import {exactAutomationId,automationWireId} from './automation-policy.mjs';
import {merchantProgress,merchantRewardProgress} from './merchant-activity.mjs';
import {fishView,newbieView} from './collections.mjs';
import {buildActivityDirectory,guildShipDirectory,limitedBossEventName} from './activity-directory.mjs';
import {ACTIVITY_AUTOMATION} from './activity-automation.mjs';
import {readBlindBoxPlan} from './blind-box.mjs';
import {weekChipRound} from './week-chip.mjs';

const rows=(c,n)=>c?.tables?.[n]?.data??[];
const valid=n=>Number.isSafeInteger(n)&&n>=0;
const text=n=>valid(n)?n.toLocaleString('zh-CN'):'未同步';
const weekTables={1:'WeekPassPeriodCfg',2:'WeekChargePeriodCfg',3:'WeekHeroStarPeriodCfg',4:'WeekLotteryPeriodCfg',5:'WeekOrderPeriodCfg',6:'WeekChipPeriodCfg',7:'WeekUniquePeriodCfg'};
const weekRotation=ACTIVITY_AUTOMATION.filter(row=>row.parent==='daily-weekly');
const ranking=n=>valid(n)?n>0?'第 '+n+' 名':'未上榜':'未同步';
const stateAt=(start,end,time)=>valid(start)&&valid(end)&&end>start?time<start?'未开始':time<end?'进行中':'已结束':'未同步';

function rewardSummary(tiers,isEligible,isClaimed){
 if(!tiers.length)return {label:'未同步',ready:0};
 const claimed=tiers.filter(isClaimed).length,ready=tiers.filter(t=>isEligible(t)&&!isClaimed(t)).length;
 if(claimed===tiers.length)return {label:'全部已领（'+claimed+'/'+tiers.length+'）',ready};
 if(ready)return {label:'可领 '+ready+' 档 · 已领 '+claimed+'/'+tiers.length,ready};
 if(tiers.some(isEligible))return {label:'已达成已领 · '+claimed+'/'+tiers.length+' 档',ready};
 return {label:(claimed?'后续未达成':'尚未达成')+' · 已领 '+claimed+'/'+tiers.length+' 档',ready};
}

export function activityRewardState(tiers,isEligible,isClaimed){
 return rewardSummary(tiers,isEligible,isClaimed).label;
}

function recordRewards(row,tiers,isEligible,isClaimed){
 const {label,ready}=rewardSummary(tiers,isEligible,isClaimed);
 row.rewards=label;
 if(ready)row.claimable=true;
}
export function activityPeriodName(config,event){
 const cfg=rows(config,weekTables[event.type]).find(r=>r.periodId===event.period);
 return cfg?.activeName||cfg?.activityName||weekActivityNames[event.type]||'周活动 '+event.type;
}

export async function readActivityStatistics(client,config,player,ledger,{directory=false,settings,catalogOnly=false,reuseCalendar,onCalendar,weekRotationOnly=false}={}){
 const checkedAt=Math.floor((Date.now()+(client.serverClockOffsetMs||0))/1000),items=[],notes=[],cache=new Map();
 const season=Math.floor(Number(exactAutomationId(player.worldId))/1e6)%1000;
 const ask=(name,body={})=>{
  const key=name+JSON.stringify(body);
  if(!cache.has(key))cache.set(key,client.request(name+'Request',body,name+'Response',8000).then(rewardData));
  return cache.get(key);
 };
 const balance=async itemId=>{
  const bag=await ask('AllItem').catch(()=>null);
  if(!Array.isArray(bag?.items))return null;
  const stock=bag.items.filter(item=>item.itemId===itemId);
  if(stock.some(item=>!valid(item.num)))return null;
  const count=stock.reduce((sum,item)=>sum+item.num,0);
  return valid(count)?count:null;
 };
 const add=(id,name,startTime=null,endTime=null)=>{
  const row={id,name,status:startTime===null&&endTime===null?'进行中':stateAt(startTime,endTime,checkedAt),progress:'未同步',startTime,endTime,welfare:'—',rewards:'—',rank:'—',rankKey:null};items.push(row);return row;
 };
 const capture=async(row,work)=>{try{await work();}catch(error){row.error=error.message;if(row.startTime==null&&row.endTime==null)row.status='未同步';row.progress='未同步';row.rewards='未同步';notes.push(row.name+'：'+error.message);}};
 const unlocked=module=>{const level=rows(config,'ModuleOpenCfg').find(r=>r.moduleId===module)?.playerLevel;return valid(level)&&player.level>=level;};
 const availability=module=>{
  const level=rows(config,'ModuleOpenCfg').find(r=>r.moduleId===module)?.playerLevel;
  return valid(level)&&valid(player.level)?player.level>=level:null;
 };
 let calendar=Array.isArray(reuseCalendar)?reuseCalendar:null;
 if(!calendar)try{
  const data=await ask('WeekInfo');if(!Array.isArray(data.activityTime))throw Error('周活动时间未完整返回');
  calendar=data.activityTime;onCalendar?.(calendar);
 }catch(error){notes.push('周活动：'+error.message);}
 if(catalogOnly)return {checkedAt,items,notes,catalogOnly:true,directory:buildActivityDirectory(client,{
  now:checkedAt,calendar,items,merchantUnlocked:availability('海商王'),guildShipUnlocked:availability('联盟商船'),
  beautyUnlocked:availability('海上风采大赛'),bossUnlocked:availability('尾刀BOSS'),rankUnlocked:availability('冲榜活动'),militaryUnlocked:availability('周活动'),
 })};
 for(const event of calendar??[]){
  const id='week:'+event.type;
  if(weekRotationOnly&&!weekRotation.some(row=>row.id===id))continue;
  const row=add(id,activityPeriodName(config,event),event.startTime,event.endTime);
  if(row.status!=='进行中'){row.progress='—';continue;}
  await capture(row,async()=>{
   if(event.type===1){
    const s=await ask('WeekBattlePassInfo'),tiers=rows(config,'WeekBattlePassCfg').filter(t=>t.periodId===event.period);
    if(!valid(s.score)||!Array.isArray(s.got)||!Array.isArray(s.task))throw Error('战令进度或已领记录未完整返回');
    const achieved=tiers.filter(t=>s.score>=t.reqScore);
    row.progress='第 '+Math.max(0,...achieved.map(t=>t.rwdId))+' 档 · 积分 '+text(s.score);
    const tasks=rows(config,'WeekPassTaskCfg');
    const pending=s.task.filter(t=>!t.isGot&&tasks.some(c=>c.taskId===t.taskId&&t.progress>=c.target)).length;
    row.welfare=pending?'任务积分待领 '+pending+' 项':'当前任务积分已领';
    row.claimable=pending>0;
    recordRewards(row,tiers,t=>s.score>=t.reqScore,t=>{const g=s.got.find(g=>g.stage===t.rwdId);return (!t.freeReward?.length||g?.freeGot)&&(!s.activePay||!t.payReward?.length||g?.payGot);});
   }else if(event.type===2){
    const s=await ask('WeekChargeInfo'),tiers=rows(config,'WeekChargeRewardCfg').filter(t=>t.periodId===event.period);
    if(!valid(s.rechargeAmount)||!Array.isArray(s.stage))throw Error('累计充值进度未完整返回');
    row.progress='累计充值 '+text(s.rechargeAmount);
    row.rewards=activityRewardState(tiers,t=>s.rechargeAmount>=t.rechargeAmount,t=>s.stage.includes(t.rwdId));
   }else if(event.type===3){
    const s=await ask('WeekHeroStarInfo'),heroes=(await ask('AllHero')).heroes,period=rows(config,'WeekHeroStarPeriodCfg').find(t=>t.periodId===event.period);
    if(!valid(s.gotStage)||!Array.isArray(heroes)||!period)throw Error('升星活动进度未完整返回');
    const star=id=>{const hero=heroes.find(h=>h.heroId===id);return hero ? hero.star??0 : null;};
    const first=star(period.showHero1),second=star(period.showHero2);
    row.progress=period.showHero1+' '+(first==null?'未拥有':text(first)+'星')+' · '+period.showHero2+' '+(second==null?'未拥有':text(second)+'星');
    recordRewards(row,rows(config,'WeekHeroStarRwdCfg').filter(t=>t.periodId===event.period),t=>valid(first)&&valid(second)&&first>=t.hero1Star&&second>=t.hero2Star,t=>t.rwdId<=s.gotStage);
   }else if(event.type===4){
    const s=await ask('WeekLotteryInfo'),progress=s.gotInfo;
    if(!progress||!valid(progress.times)||!valid(progress.gotStage)||!Array.isArray(s.gift))throw Error('转盘进度未完整返回');
    row.progress='抽取 '+text(progress.times)+' 次';
    const gift=rows(config,'WeekLotteryPackCfg').find(t=>t.price===0&&t.limitedTimes>0);
    const got=gift?(s.gift.find(g=>g.giftId===gift.packId)?.gotTimes??0):null;
    row.claimable=valid(got)&&got<gift.limitedTimes;
    row.welfare=valid(got)?row.claimable?'免费礼包未领':'免费礼包已领':'未同步';
    recordRewards(row,rows(config,'WeekLotteryTimesCfg').filter(t=>t.periodId===event.period),t=>progress.times>=t.reqTimes,t=>t.rwdId<=progress.gotStage);
    if(directory&&rows(config,'WeekLotteryPeriodCfg').some(item=>item.periodId===event.period)){
     const coins=await balance('周转盘币');
     if(coins!==null){row.drawable=coins>0;row.drawInfo='周转盘币 '+text(coins)+' 枚';}
    }
   }else if(event.type===5){
    const s=await ask('WeekOrderInfo'),tiers=rows(config,'WeekOrderRwdCfg').filter(t=>t.periodId===event.period&&t.rwdId>0);
    if(!Array.isArray(s.gotRwdId)||!tiers.length||typeof s.isGotFinal!=='boolean')throw Error('周订单进度未完整返回');
    const count=tiers.filter(t=>s.gotRwdId.includes(t.rwdId)).length;
    row.progress=count+'/'+tiers.length+' 单';
    row.claimable=!s.isGotFinal&&count===tiers.length;
    row.rewards=s.isGotFinal?'全部已领':count===tiers.length?'最终奖励待领':'订单奖励 '+count+'/'+tiers.length+' · 最终未达成';
   }else if(event.type===6){
    const s=await ask('WeekChipInfo');if(!valid(s.score)||!Array.isArray(s.gotTaskId)||!Array.isArray(s.gifts))throw Error('硅晶进度未完整返回');
    const tiers=rows(config,'WeekChipPointsCfg'), progress=weekChipRound(s,tiers);
    row.progress='第 '+text(progress.round)+' 轮 · '+text(progress.score)+' / '+text(progress.target)+' 分';
    const gift=rows(config,'WeekChipPackCfg').find(t=>t.price===0&&t.buyLimit>0);
    const got=gift?(s.gifts.find(g=>g.giftId===gift.packId)?.paidTimes??0):null;
    row.claimable=valid(got)&&got<gift.buyLimit;
    row.welfare=valid(got)?row.claimable?'免费礼包未领':'免费礼包已领':'未同步';
    recordRewards(row,tiers,t=>progress.score>=t.amount,t=>s.gotTaskId.includes(t.rwdId));
   }else if(event.type===7){
    const s=await ask('WeekUniqueLottery');if(!valid(s.floor)||!valid(s.gotFloor)||typeof s.gotFree!=='boolean')throw Error('翻牌进度未完整返回');
    row.progress='第 '+text(s.floor)+' 层';row.welfare=s.gotFree?'免费礼包已领':'免费礼包未领';
    row.claimable=!s.gotFree;
    recordRewards(row,rows(config,'WeekUniqueLotteryLayerCfg').filter(t=>t.periodId===event.period),t=>s.floor>=t.layer,t=>t.rwdId<=s.gotFloor);
   }
  });
 }
 if(weekRotationOnly){
  const current=weekRotation.map(({id,label,key})=>{
   const matches=items.filter(row=>row.id===id);
   const live=matches.find(row=>row.status==='进行中')
     ?? matches.filter(row=>row.status==='未开始').sort((a,b)=>a.startTime-b.startTime)[0];
   const ended=matches.filter(row=>row.status==='已结束').sort((a,b)=>b.endTime-a.endTime)[0];
   const status=calendar?'未开放':'待同步';
   return {...(live??ended??matches[0]??{id,name:label,status}),automation:settings?.activityAutomation?.[key]!==false};
  });
  return {checkedAt,items:current,notes};
 }
 const rankNames={1:['订单冲榜','orders','OpenRankOrderTaskCfg'],2:['闯关冲榜','stages','OpenRankStageTaskCfg'],3:['剿匪冲榜','pirate','OpenRankPirateTaskCfg'],4:['杀敌冲榜','war','OpenRankWarTaskCfg']};
 if(!Array.isArray(client.openRankActivity?.activityTime))notes.push('冲榜活动开放时间尚未同步，未列出未经确认的入口');
 if(unlocked('冲榜活动'))for(const window of openRankWindows(client)){
  const def=rankNames[window.type];if(!def)continue;const [name,key,table]=def,row=add('open:'+window.type,name,window.startTime,window.endTime);row.rankKey=key;
  await capture(row,async()=>{
   const s=await ask('OpenRankInfo',{type:window.type});if(!valid(s.progress)||!Array.isArray(s.gotRewardId))throw Error('冲榜进度未完整返回');
   row.progress=text(s.progress)+(window.type===2?' 关':' 分');row.rank=ranking(s.leaderBoard?.myItem?.rank);
   const all=rows(config,table),chosen=all.some(t=>t.season===season)?season:Math.max(0,...all.map(t=>t.season??0)),tiers=all.filter(t=>t.season==null||t.season===chosen);
   recordRewards(row,tiers,t=>t.score<=s.progress,t=>s.gotRewardId.includes(t.score));
  });
 }
 if(unlocked('周活动')){
  const row=add('cross','军备竞赛');row.rankKey='week-cross';
  await capture(row,async()=>{const s=await ask('CrossRankInfo');
   const endTime=valid(s?.settleTime)&&s.settleTime>0?s.settleTime:null;
   if(s?.grouping===true){row.endTime=endTime>checkedAt?endTime:null;row.status='分组中';row.progress='等待分组';row.rank='未分组';return;}
   if(endTime!==null&&endTime<=checkedAt){row.endTime=endTime;row.status='已结束';row.progress='—';return;}
   if(s?.grouping!==false||!endTime||!valid(s.subjectId)||!s.subjectId||!valid(s.roomLevel)||!s.roomLevel||!Array.isArray(s.rankList))
    throw Error('军备竞赛主题、房间、结算或排名尚未同步');
   row.endTime=endTime;
   const mine=s.rankList?.find(t=>exactAutomationId(t.playerId)===exactAutomationId(player.playerId));row.progress=mine?text(mine.score)+' 分':'未同步';row.rank=mine?ranking(mine.rank):'未返回本人名次';
   const choices=rows(config,'CrossRankDailyRwdCfg').filter(t=>t.subjectId===s.subjectId&&t.level<=s.roomLevel),level=Math.max(0,...choices.map(t=>t.level));
   const tiers=choices.filter(t=>t.level===level).sort((a,b)=>a.needScore-b.needScore).map((t,i)=>({...t,idx:i+1}));
   if(valid(mine?.score)&&valid(s.gotDailyRewardIdx))recordRewards(row,tiers,t=>t.needScore<=mine.score,t=>t.idx<=s.gotDailyRewardIdx);
   else row.rewards='未同步';
   const packs=rows(config,'LimitedPackCfg').filter(t=>t.type==='日礼包'&&t.price===0&&t.weekDay>0&&t.limitedTimes>0);
   const shop=await ask('LimitedShop',{type:1}).catch(error=>{notes.push('军备免费补给：'+error.message);return null;});
   if(!Array.isArray(shop?.shopItem)||!packs.length){row.welfare='免费补给未同步';return;}
   const counts=packs.map(t=>shop.shopItem.find(i=>i.id===t.id)?.gotTimes??0);
   const canClaimFree=counts.some((count,index)=>valid(count)&&count<packs[index].limitedTimes);
   row.welfare=canClaimFree?'免费补给可领':counts.every(valid)?'免费补给已领':'免费补给未同步';
   if(canClaimFree)row.claimable=true;
  });
 }
 if(unlocked('跨服积分赛')){
  const row=add('league','跨服积分赛');row.rankKey='league';
  await capture(row,async()=>{const s=await ask('LeagueInfo'),pass=await ask('LeagueBattlePassInfo');
   row.endTime=s.settleTime||null;row.progress='积分 '+text(s.mine?.score)+' · 战令 '+text(pass.score);row.rank=ranking(s.mine?.rank);
   row.welfare=valid(s.bonusItemNum)?s.bonusItemNum>0?'累计可领 '+text(s.bonusItemNum):'当前累计已收取':'未同步';
   row.rewards=valid(pass.score)&&Array.isArray(pass.got)?activityRewardState(rows(config,'LeaguePassCfg').filter(t=>t.dan===s.roomDan),t=>pass.score>=t.reqScore,t=>{const g=pass.got.find(g=>g.id===t.rwdId);return (!t.freeReward?.length||g?.freeGot)&&(!pass.activePay||!t.payReward?.length||g?.payGot);}):'未同步';});
 }
 if(unlocked('世界')){
  const boss=add('boss','世界Boss');boss.rankKey='world-boss';
  await capture(boss,async()=>{const s=(await ask('WorldBossInfo')).info;if(!s?.bossId){boss.status='未开放';boss.progress='—';return;}boss.progress='最高伤害 '+text(s.bestDamage);
   boss.rewards=valid(s.bestDamage)&&valid(s.gotRewardLevel)?activityRewardState(rows(config,'WorldBossDamageRewardCfg').filter(t=>t.season===season&&t.bossId===s.bossId),t=>s.bestDamage>=t.damage,t=>t.level<=s.gotRewardLevel):'未同步';
   boss.rank=ranking((await ask('WorldBossPlayerRank')).myRank?.rank);});
  const war=add('city-war','联盟城战');
  await capture(war,async()=>{const s=await ask('WarDeclaration'),guild=exactAutomationId(player.guildId);if(!Array.isArray(s.declarations))throw Error('宣战列表未完整返回');war.startTime=s.startTime;war.endTime=s.endTime;war.status=stateAt(s.startTime,s.endTime,checkedAt);war.progress='我盟宣战 '+s.declarations.filter(t=>guild&&t.attackGuildIdx===Number(BigInt(guild)%1000n)).length+' 城';war.rewards='未同步';});
 }
 if(unlocked('世界宝藏')){
  const row=add('treasure','万吨货轮');
  await capture(row,async()=>{const list=await ask('TreasureLootList'),s=await ask('TreasureLootStats'),limit=rows(config,'TreasureLootParamCfg').find(t=>t.paramName==='每日宝藏奖励次数')?.paramValue;
   if(!Array.isArray(list.treasure))throw Error('巨轮列表未完整返回');const targets=list.treasure.filter(t=>t.color===5);row.progress=targets.length?targets.map(t=>'占领 '+text(t.progress)+'%').join('；'):'当前无万吨货轮';
   row.status=targets.length?'进行中':'等待刷新';row.welfare=valid(s.todayRewardTimes)&&valid(limit)?'今日奖励 '+s.todayRewardTimes+'/'+limit+' 次':'未同步';
   row.rewards=valid(s.todayRewardTimes)&&valid(limit)?s.todayRewardTimes>=limit?'今日已领完':'今日仍可获奖':'未同步';
   const ranks=[];for(const target of targets){const rank=await ask('TreasureLootRank',{uid:target.uid});const mine=rank.items?.find(t=>exactAutomationId(t.playerId)===exactAutomationId(player.playerId));ranks.push(mine?ranking(mine.rank):'未参与');}row.rank=ranks.join('；')||'—';});
 }
 for(const event of client.festivals??[]){
  if(event.endTime<=checkedAt)continue;
  const linkage=event.type==='捞尸人联动活动'||event.subActivity?.some(s=>[27,28,29,30].includes(s.subActivityType));
  const row=add('festival:'+exactAutomationId(event.activityId),linkage?'酆都诡事':event.type||'限时活动',event.startTime,event.endTime);
  const daily=event.subActivity?.find(s=>s.subActivityType===11)?.dailyActive;
  if(daily&&linkage){
   const signed=Array.isArray(daily.checkInId)?daily.checkInId:null,signSub=event.subActivity.find(s=>s.subActivityType===11),day=value=>Math.floor((value+28800)/86400);
   const signCfg=rows(config,'LinkageLSRSignCfg').find(t=>t.signDay===day(checkedAt)-day(signSub.openTime||event.startTime)+1);
   row.progress='活跃 '+text(daily.activeScore)+' · 已签到 '+(signed?signed.length:'未同步')+' 天';
   if(valid(daily.activeScore)&&valid(daily.claimedRewardId))recordRewards(row,rows(config,'LinkageLSRActiveRewardCfg'),t=>daily.activeScore>=t.score,t=>t.rewardId<=daily.claimedRewardId);
   else row.rewards='未同步';
   const gifts=event.subActivity?.find(s=>s.subActivityType===6)?.dailyCombGift,all=rows(config,'LinkageLSRDailyDealCfg').filter(t=>t.season>0&&t.season<=season),chosen=Math.max(0,...all.map(t=>t.season)),free=all.filter(t=>t.season===chosen&&t.price===0&&!t.chargeId);
   row.welfare=(signed&&signCfg?signed.includes(signCfg.rewardId)?'今日签到已领':'今日签到未领':'签到状态未同步')+' · '+(Array.isArray(gifts?.boughtGiftId)&&free.length?free.every(t=>gifts.boughtGiftId.includes(t.packId))?'免费礼包已领':'免费礼包未领':'免费礼包未同步');
   if(signed&&signCfg&&!signed.includes(signCfg.rewardId)||Array.isArray(gifts?.boughtGiftId)&&free.some(t=>!gifts.boughtGiftId.includes(t.packId)))row.claimable=true;
  }
  else row.progress='子活动 '+(event.subActivity?.length??0)+' 项';
  if(!linkage||row.status!=='进行中')continue;
  for(const [type,label,info,table,value,claimed,threshold,id]of [[28,'龙王罗盘','CompassWheelInfo','LinkageLSRCompassWheelScoreRewardCfg','score','claimedId','score','id'],[30,'驱邪除祟','EvilExpelInfo','LinkageLSREvilExpelTotalRewardCfg','killTotal','claimed','totalCount','totalCount']]){
   const sub=event.subActivity?.find(s=>s.subActivityType===type);if(!sub)continue;const child=add(row.id+':'+type,label,sub.openTime||event.startTime,sub.closeTime||event.endTime);if(child.status!=='进行中'){child.progress='—';continue;}
   await capture(child,async()=>{const s=await ask(info,{activityId:automationWireId(exactAutomationId(event.activityId))});if(!valid(s[value])||!valid(s[claimed]))throw Error('活动进度未完整返回');child.progress=type===28?text(s[value])+' 分':'场上 '+text(s.alive)+' 只 · 今日击退 '+text(s.todayKill)+' 只 · 累计 '+text(s[value])+' 只';recordRewards(child,rows(config,table),t=>s[value]>=t[threshold],t=>t[id]<=s[claimed]);
    if(type===28){const free=rows(config,'LinkageLSRLimitPackCfg').filter(p=>p.price===0&&!p.chargeId),map=event.subActivity.find(sub=>sub.subActivityType===10)?.dailySelectGift?.boughtTimes;child.welfare=map&&free.length?free.every(p=>(map[p.packId]??0)>=p.limitCount)?'每日礼包已领':'每日礼包可领':'每日礼包未同步';
     if(child.welfare==='每日礼包可领')child.claimable=true;
     if(directory&&s.cost?.id==='活动26捞尸人_抽奖券'&&valid(s.cost.num)&&s.cost.num>0&&valid(s.times)){
      const coins=await balance(s.cost.id);
      if(coins!==null){child.drawable=coins>=s.cost.num;child.drawInfo='龙王罗盘铜钱 '+text(coins)+' 枚 · 每次消耗 '+text(s.cost.num)+' 枚';}
     }
     child.rankKey='activity:'+exactAutomationId(event.activityId)+':7';const rank=await ask('ActivityRank',{activityId:automationWireId(exactAutomationId(event.activityId)),type:7,page:1});child.rank=ranking(rank.myItem?.rank);}});
  }
  for(const [type,label,passType,table]of [[27,'走江踏浪',10,'SnowBallBattlePassCfg'],[29,'酆都法旨',11,'LinkageLSREdictBattlePassCfg']]){
   const sub=event.subActivity?.find(s=>s.subActivityType===type);if(!sub)continue;
   const child=add(row.id+':'+type,label,sub.openTime||event.startTime,sub.closeTime||event.endTime);if(child.status!=='进行中'){child.progress='—';continue;}
   await capture(child,async()=>{const pass=await ask('BattlePass',{type:passType});if(!valid(pass.score)||!Array.isArray(pass.got))throw Error('活动战令进度未完整返回');
    const tiers=rows(config,table);child.progress='战令第 '+Math.max(0,...tiers.filter(t=>pass.score>=t.reqScore).map(t=>t.rwdId))+' 档 · 积分 '+text(pass.score);
    recordRewards(child,tiers,t=>pass.score>=t.reqScore,t=>{const g=pass.got.find(g=>g.id===t.rwdId);return (!t.freeReward?.length||g?.freeGot)&&(!pass.activePay||!t.payReward?.length||g?.payGot);});
    if(type===27){const snow=await ask('SnowballDetail');const counts=Array.isArray(snow.giftBuy)?new Map(snow.giftBuy.map(t=>[t.packId,t.bought])):null;
     const packs=rows(config,'SnowBallGiftCfg').filter(t=>t.price===0||t.price===-1);
     child.welfare=counts?packs.map(t=>(t.price===0?'免费':'广告')+((counts.get(t.packId)??0)>=t.limitCount?'已领':'未领')).join(' · '):'助力状态未同步';
     const scoreRewards=valid(snow.totalScore)&&valid(snow.claimedTier)?rewardSummary(rows(config,'SnowBallScoreRewardCfg'),t=>snow.totalScore>=t.score,t=>snow.claimedTier>=t.id):{label:'未同步',ready:0};
     child.rewards+=' · 积分奖励 '+scoreRewards.label;if(scoreRewards.ready||counts&&packs.some(t=>t.price===0&&(counts.get(t.packId)??0)<t.limitCount))child.claimable=true;
     child.rankKey='activity:'+exactAutomationId(event.activityId)+':6';child.rank=ranking((await ask('ActivityRank',{activityId:automationWireId(exactAutomationId(event.activityId)),type:6,page:1})).myItem?.rank);}
   });
  }
 }
 const trade=client.tradeWindow;
 if(trade?.period&&trade.endTime>checkedAt&&unlocked('海商王')){
  const row=add('merchant','海商王',trade.startTime,trade.endTime);
  if(row.status==='进行中')await capture(row,async()=>{const st=await ask('TradeInfo');if(st.period!==trade.period||!st.player||!st.cargo)throw Error('本期商船数据未同步');
   row.merchantGoal=merchantRewardProgress(config,trade,st,checkedAt);
   const [pointers,journey]=await Promise.all([
    balance('海商王加速').catch(()=>null),merchantProgress(config,trade,st,player,checkedAt,ask,ledger,settings),
   ]);
   let pointerUsage='';
   try{
    const counters=ledger?.todayCounters?.()?.counters;
    if(counters){
     const used=counters.merchantSpeedUsed??0,limit=settings?.merchant?.speedDailyLimit;
     if(valid(used))pointerUsage='（今日占额 '+text(used)+(valid(limit)&&limit>0?'/'+text(limit):'')+' 枚）';
    }
   }catch{ /* 账本读取失败时保留已同步的库存和船况。 */ }
   row.progress=['商会币 '+text(st.player.coins),'累计利润 '+text(st.player.profit),
    '商会指针 '+text(pointers)+(pointers===null?'':' 枚')+pointerUsage,
    st.cargo.cargoLv>0&&valid(st.cargo.cargoLv)?'商船 '+text(st.cargo.cargoLv)+' 级':'商船等级待同步',journey].join(' · ');
   if(valid(st.player.profit)&&valid(st.gotAchieveRwdId))recordRewards(row,rows(config,'TradeAchieveRewardCfg').filter(t=>t.id===st.period),t=>t.target<=st.player.profit,t=>t.rewardId<=st.gotAchieveRwdId);
   else row.rewards='未同步';
   const pass=await ask('BattlePass',{type:3});row.welfare='战令 '+text(pass.score)+' 分';});
 }
 const beauty=client.beautyWindow;
 if(beauty?.period&&Math.max(beauty.showEndTime||0,beauty.endTime||0)>checkedAt&&unlocked('海上风采大赛')){
  const row=add('beauty','海上风采大赛',beauty.startTime,beauty.endTime);
  if(row.status==='进行中')await capture(row,async()=>{const st=await ask('BeautyInfo');
   if(!valid(st.todayVote)||typeof st.gotVote!=='boolean')throw Error('风采大赛投票或奖励状态待同步');
   row.progress='今日已投 '+text(st.todayVote)+'/3 票';row.claimable=!st.gotVote&&st.todayVote>=3;
   row.welfare=st.gotVote?'每日投票礼包已领':row.claimable?'每日投票礼包可领':'每日投票礼包未达成';});
 }
 const fish=add('fish-book','钓鱼图鉴');
 await capture(fish,async()=>{const f=await fishView(client,config);fish.progress=f.names.length+'/'+f.total+' 种';fish.rewards=f.next==null?'全部已领':f.ready?'第 '+f.next+' 档可领取':'已领至第 '+f.claimed+' 档，下一档未达成';});
 const newbie=newbieView(client);if(newbie){const row=add('newbie','新手七日登录',client.newbieActivity.startTime,newbie.end);row.progress=newbie.loginDays+'/7 天';row.claimable=newbie.available.length>0;row.welfare=row.claimable?'可领第 '+newbie.available.join('、')+' 天':newbie.loginDays>=7?'全部已领':'当前已达成已领';}
 if(!directory)return {checkedAt,items,notes};
 const bossUnlocked=availability('尾刀BOSS');
 // 目录复用详情读取，只将能归因到该请求的「活动已结束」作为关闭证据。
 const snowballEnded = await ask('SnowballDetail').then(() => false, error =>
  error?.request === 'SnowballDetailRequest' && client.promptNames?.[error.prompt?.prompt] === 'ACTIVE_END');
 const [ultra,bossOpen]=await Promise.all([
  ask('UltraOpen').catch(()=>null),
  bossUnlocked===true?ask('LimitedBossOpen').catch(()=>null):null,
 ]);
 const inBossWindow=bossOpen&&stateAt(bossOpen.activityStartTs,bossOpen.activityEndTs,checkedAt)==='进行中';
 const scene=bossOpen?.bossInfo;
 const bossInfo=inBossWindow&&(!valid(scene?.todayStartTs)||!valid(scene?.todayEndTs)||scene.todayEndTs<=scene.todayStartTs)
  ? await ask('LimitedBossInfo').catch(()=>null):null;
 const guildShipUnlocked=availability('联盟商船');
 const menu=buildActivityDirectory(client,{now:checkedAt,calendar,items,ultra,bossOpen,bossInfo,bossName:limitedBossEventName(config,bossOpen),merchantUnlocked:availability('海商王'),guildShipUnlocked,beautyUnlocked:availability('海上风采大赛'),bossUnlocked,rankUnlocked:availability('冲榜活动'),militaryUnlocked:availability('周活动'),snowballEnded});
 if(menu['guild-ship'].status==='待同步'){
  const reply=await ask('GuildShip').catch(()=>null);
  menu['guild-ship']=guildShipDirectory(client,checkedAt,guildShipUnlocked,reply);
 }
 const skin=client.skinActivity;
 if(menu['skin-event'].status==='进行中'&&valid(skin?.activeId)&&skin.activeId>0){
  const today=Math.floor((checkedAt+28800)/86400),started=Math.floor((skin.startTime+28800)/86400);
  const skinInfo=menu['skin-event'],day=today-started+1;
  const free=rows(config,'ActivitySkinCfg').find(row=>row.activeId===skin.activeId)?.freeReward?.length;
  const paid=skin.paid===true&&valid(skin.gotDay)&&rows(config,'ActivitySkinDailyCfg').some(row=>row.activeId===skin.activeId&&row.day>skin.gotDay&&row.day<=day);
  skinInfo.progress='活动第 '+day+' 天';
  if(free&&typeof skin.gotFree==='boolean')skinInfo.welfare=skin.gotFree?'免费礼包已领':'免费礼包可领';
  skinInfo.claimable=!!(free&&skin.gotFree===false||paid);
  if(paid)skinInfo.rewards='已购日奖励可领';
 }
 for(const [id,type,table] of [['snap',7,'CardGameBattlePassCfg'],['catcher',9,'NationalDayBattlePassCfg']]){
  const entry=menu[id];if(entry.status!=='进行中')continue;
  const pass=await ask('BattlePass',{type}).catch(()=>null);
  if(!valid(pass?.score)||!Array.isArray(pass.got)||!(pass.endTime>checkedAt))continue;
  entry.progress='战令积分 '+text(pass.score);
  recordRewards(entry,rows(config,table),t=>pass.score>=t.reqScore,t=>{
   const got=pass.got.find(item=>item.id===t.rwdId);
   return (!t.freeReward?.length||got?.freeGot)&&(!pass.activePay||!t.payReward?.length||got?.payGot);
  });
 }
 if(menu['blind-box'].status==='进行中'){
  const plan=await readBlindBoxPlan(client,config,{claimReward:true,autoStart:false}).catch(()=>null);
  if(plan?.state){const entry=menu['blind-box'];entry.progress='已完成 '+text(plan.state.stat.totalRound)+' 轮 · 积分 '+text(plan.state.stat.totalScore);
   entry.claimable=plan.actions.some(action=>action.kind==='claim');if(entry.claimable)entry.rewards='盲盒达标积分奖励可领';}
 }
 if(menu.ultra.status==='进行中'){
  const state=await ask('UltraInfo').catch(()=>null);
  if(Array.isArray(state?.score)&&Array.isArray(state.gotScoreId)&&state.score.every(row=>[0,1,2].includes(row.lv)&&valid(row.score))){
   const labels=['简单','普通','困难'],all=rows(config,'UltraScoreRewardCfg');
   const chosen=Math.max(-1,...all.filter(row=>valid(row.season)&&row.season<=season).map(row=>row.season));
   menu.ultra.progress=state.score.map(row=>labels[row.lv]+' '+text(row.score)+' 分').join(' · ')||'本期暂无计分';
   recordRewards(menu.ultra,all.filter(row=>row.season===chosen),t=>state.score.some(s=>labels[s.lv]===t.lv&&s.score>=t.score),t=>state.gotScoreId.includes(t.id));
  }
 }
 const raids=(client.heroRaids??[]).filter(raid=>valid(raid.raidId)&&raid.raidId>0&&valid(raid.startTime)&&raid.startTime>0&&valid(raid.finishTime)&&raid.startTime<=checkedAt&&checkedAt<raid.finishTime);
 const hero=menu['hero-raid-auto'];
 if(raids.length){
  hero.progress=raids.map(raid=>{
   const name=rows(config,'HeroRaidCfg').find(row=>row.id===raid.raidId)?.name||'英雄活动';
   const stages=rows(config,'HeroRaidStageCfg').filter(row=>row.raidId===raid.raidId);
   const passed=stages.length&&valid(raid.passedStage)?stages.filter(row=>row.stageId<=raid.passedStage).length+'/'+stages.length:'未同步';
   return name+' · 通关 '+passed+' · 交单 '+text(raid.order?.gotOrderId)+' · 抽奖 '+text(raid.drawTimesInfo?.times);
  }).join('；');
  hero.claimable=raids.some(raid=>{
   const draw=raid.drawTimesInfo,order=raid.order;
   return valid(draw?.times)&&valid(draw.gotIndex)&&rows(config,'HeroRaidLotteryTimesCfg').some(t=>t.raidId===raid.raidId&&draw.gotIndex<t.index&&draw.times>=t.reqTimes)
    || valid(order?.gotOrderId)&&valid(order.gotTimes)&&rows(config,'HeroRaidOrderRewardCfg').some(t=>t.raidId===raid.raidId&&order.gotTimes<t.orderCount&&order.gotOrderId>=t.orderCount);
  });
  if(hero.claimable)hero.rewards='有已达标的招募或交单奖励';
  if(raids.some(raid=>valid(raid.drawTimesInfo?.times)&&valid(raid.drawTimesInfo?.gotIndex))){
   const tickets=await balance('英雄副本抽卡券');
   if(tickets!==null){hero.drawable=tickets>0;hero.drawInfo='英雄副本抽卡券 '+text(tickets)+' 张';}
  }
 }
 return {checkedAt,items,notes,directory:menu};
}
