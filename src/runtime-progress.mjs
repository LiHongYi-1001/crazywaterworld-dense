import { merchantAvailabilityNote } from './activity-directory.mjs';

const adRecruitIds = { 'schedule.heroAdRecruit': 2, 'schedule.antiqueAdRecruit': 7 };
const nonNegative = value => Number.isSafeInteger(value) && value >= 0;
const merchantDate = new Intl.DateTimeFormat('zh-CN', {
 timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const merchantTime = new Intl.DateTimeFormat('zh-CN', {
 timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function adRecruitCounts(adv, config) {
 const limits = config?.tables?.AdvEffectCfg?.data ?? [];
 return Object.fromEntries(Object.entries(adRecruitIds).map(([key, id]) => {
  const entries = adv?.filter(entry => entry.id === id);
  const used = entries?.length === 1 ? entries[0].gotTimes : null;
  const limit = limits.find(row => row.id === id)?.dailyLimit;
  return [key, nonNegative(used) && Number.isSafeInteger(limit) && limit > 0 ? { used, limit } : null];
 }));
}

export function merchantOverview(window, trade, observation, now, showShip) {
 const { status, event } = window;
 if (status !== '进行中' || !event?.period) {
  return { active: false, observation: { text: merchantAvailabilityNote(status, event, now), state: 'waiting', checkedAt: null } };
 }
 const progress = '第 ' + event.period + ' 期 · ' + merchantDate.format(event.endTime * 1000) + ' 结束';
 if (observation?.checkedAt && observation.checkedAt < event.startTime) observation = null;
 if (showShip && !['error', 'pending'].includes(observation?.state)) {
  const confirmed = trade?.period === event.period && trade.startTime === event.startTime && trade.checkedAt >= event.startTime;
  if (confirmed && trade.arrival > now) {
   const text = '航行中，预计 ' + merchantTime.format(trade.arrival * 1000) + ' 到港';
   observation = { text, state: 'waiting', checkedAt: trade.checkedAt };
  } else if (confirmed && trade.arrival > 0 && (!observation || observation.text?.startsWith('航行中'))) {
   observation = { text: '预计到港时间已到，等待确认船况', state: 'waiting', checkedAt: trade.checkedAt };
  } else if (observation?.text?.startsWith('航行中')) {
   observation = { text: '等待确认本期船况', state: 'waiting', checkedAt: confirmed ? trade.checkedAt : null };
  }
 }
 return { active: true, observation, progress };
}

// 只读展示层：进度使用已观测计数，条件保留真实阻断原因，不从开关推断已完成。
export function runtimeProgress(control,observation,usage={counters:{}},{running=false,connected=false,treasureReward='今日奖励未同步',freeTimes,adRecruit,now=Date.now()}={}){
 const text=observation?.text||'',state=observation?.state,counters=usage.counters??{};
 const mapping={
  'chipMine.enabled':['chipMineDispatches','本工具今日采矿及矿战派遣','次'],
  'limitedBoss.enabled':['limitedBossDispatches','本工具今日入侵首领派遣及预部署','次'],
  'weekMerchant.enabled':['weekMerchantOrders','本工具今日商人交单','单'],
  'heroRaidAuto.enabled':['heroRaidActions','本工具今日限时英雄活动','步'],
  'welfareExtras.enabled':['welfareExtraActions','本工具今日补充福利','步'],
  'snap.enabled':['snapActions','本工具今日水世界牌','步'],
  'ultra.enabled':['ultraActions','本工具今日极限试炼及调阵','步'],
  'blindBox.enabled':['blindBoxActions','本工具今日盲盒','步'],
  'catcher.enabled':['catcherHooks','本工具今日捞月耗钩','枚'],
  'expedition.enabled':['expeditionActions','本工具今日远征','步'],
  'appoint.enabled':['appointSwitches','本工具今日委任预设切换','次'],
  'heroExtra.enabled':['heroExtraActions','本工具今日专项养成','次'],
  'trialAuto.enabled':['trialAutoChallenges','本工具今日试炼推关','次'],
  'leagueBattle.enabled':['leagueFights','本工具今日积分赛挑战','次'],
  'petRoom.enabled':['petRoomActions','本工具今日战备室养成','次'],
  'guildRecruit.enabled':['guildRecruitOrders','本工具今日联盟募兵','单'],
  'guildFort.enabled':['guildFortMaterials','本工具今日工事捐料','件'],
  'guildMutual.enabled':['guildAidGifts','今日赠送已占额度','次'],
  'antiqueTickets.enabled':['antiqueTickets','本工具今日藏品耗券','张'],
  'heroTickets.enabled':['heroTickets','本工具今日英雄招募耗券','张'],
  'schedule.pirate':['pirateSweeps','本工具今日免费扫荡','次'],
  'cityWar.enabled':['cityWarDispatches','本工具今日出征','次'],
  'cityWar.defenceEnabled':['cityWarDispatches','攻守共用今日出征','次'],
  'cityWar.repairSpeedUp':['cityWarRepairSpeedUps','本工具今日维修加速','次'],
  'cityWar.dispatchSpeedUp':['cityWarDispatchSpeedUps','本工具今日往返加速','次'],
  'cityWar.returnSpeedUp':['cityWarDispatchSpeedUps','本工具今日往返加速','次'],
  'treasure.repairSpeedUp':['treasureRepairSpeedUps','本工具今日维修加速','次'],
  'treasure.marchSpeedUp':['treasureDispatchSpeedUps','本工具今日往返加速','次'],
  'treasure.returnSpeedUp':['treasureDispatchSpeedUps','本工具今日往返加速','次'],
  'forge.enabled':['forgeStarts','本工具今日锻造','单'],
  'resident.enabled':['residentOrders','本工具今日交单','单'],
  'cargo.enabled':['cargoLoads','本工具今日装货','次'],
  'worldBoss.enabled':['worldBossPetrol','本工具今日首战用油',''],
  'trials.paid':['trialDiamonds','本工具今日扫荡用钻',''],
 };
 const count=mapping[control.key];
 let progress=count&&Number.isSafeInteger(counters[count[0]])?count[1]+' '+counters[count[0]]+count[2]:'—';
 let condition=text||'尚未同步当前条件';
 if(control.key!=='treasure.enabled'&&/^(控制项|分组控制)/.test(text))return {progress:'—',condition:control.enabled?'范围已开启':'范围已关闭'};
 // 只拆显式的分隔句，避免把条件数字当作完成量。
 const match=text.match(/^(.+?(?:\d+\/\d+|已领至第\s*\d+\s*档|已领取\s*\d+|累计[^，；]*\d+|当前进度\s*\d+)[^，；]*)(?:[，；]\s*(.+))?$/);
 if(control.key==='treasure.enabled'){
  progress='本工具今日出征 '+(counters.treasureDispatches??0)+'次 · '+treasureReward;
 }else if(match){progress=match[1];condition=match[2]||'—';}
 else if(/^(今日.*礼包|当前免费礼包|本期.*免费礼包).*已领取$/.test(text)){progress=text;condition='—';}
 else if(state==='ok'){if(!count)progress=text||'已确认执行成功';condition='—';}
 if(state==='error'||state==='pending')condition=text||'等待确认';
 if(Object.hasOwn(adRecruitIds,control.key)){
  const counts=adRecruit?.[control.key];
  progress=counts?'今日 '+counts.used+'/'+counts.limit+' 次':'今日次数待同步';
  if(counts&&counts.used>=counts.limit&&!['error','pending'].includes(state))condition='今日次数已用完';
 }
 if(control.blockedBy?.length)condition='受总控限制：'+control.blockedBy.join('、')+(condition==='—'?'':'；'+condition);
 else if(!control.enabled)condition='已关闭'+(condition==='—'?'':'；'+condition);
 else if(!connected)condition='账号未连接'+(condition==='—'?'':'；'+condition);
 else if(!running&&condition==='—')condition='挂机未运行';
 const type={'schedule.freeRecruit':'hero','schedule.freeAntiqueRecruit':'antique'}[control.key];
 if(type&&connected){
  const ts=freeTimes?.[type];
  if(Number.isSafeInteger(ts)&&ts>=0){
   const day=ms=>new Date(ms+28800000).toISOString().slice(0,10);
   const time=new Date(ts*1000).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
   const date=day(ts*1000);
   const prefix=date===day(now)?'':date===day(now+86400000)?'明日 ':date.slice(5)+' ';
   progress=ts*1000<=now?'冷却已到':'下次 '+prefix+time;
   if(condition.startsWith('下次免费招募'))condition='—';
  }
 }
 return {progress,condition};
}
