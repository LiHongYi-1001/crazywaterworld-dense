export const ACTIVITY_CATEGORIES = [
  {id:'daily-actions', title:'日常行动'},
  {id:'activity-limited', title:'限时活动'},
  {id:'activity-periodic', title:'周期性活动'},
  {id:'activity-permanent', title:'常驻活动'},
];

const adTasks = ['adShop','afkAd','heroAdRecruit','antiqueAdRecruit','adSpeedUpProduce','adSpeedUpBuilding',
  'adSpeedUpMuseum','trialAdSweep','compassAdGift'];
export const adRewardsEnabled = settings => settings?.activityAutomation?.adRewards !== false;

// 总开关只控制对应自动任务，细项仍保存在原字段。
export const ACTIVITY_AUTOMATION = [
  {key:'snap',id:'snap',category:'activity-limited',label:'水世界牌',tasks:['snap.enabled','snapPass']},
  {key:'river',id:'snowball',category:'activity-limited',label:'走江踏浪',tasks:['snowball.enabled','snowballPlay','riverScore','riverPass','riverHelp']},
  {key:'ultra',id:'ultra',category:'activity-limited',label:'极限试炼',tasks:['ultra.enabled']},
  {key:'catcher',id:'catcher',category:'activity-limited',label:'海底捞月',tasks:['catcher.enabled','catcherPass']},
  {key:'blindBox',id:'blind-box',category:'activity-limited',label:'双节盲盒',tasks:['blindBox.enabled']},
  {key:'linkage',id:'river-series',category:'activity-limited',label:'酆都法旨与联动活动',tasks:['compassSpin','compassReward','compassDaily','compassAdGift','edict','edictPass','evilExpel','festivalSign','festivalFreeGift','festivalActiveRewards']},
  {key:'beauty',id:'beauty-contest',category:'activity-limited',label:'海上风采大赛',tasks:['beautyVotes','beautyGift']},
  {key:'limitedBoss',id:'limited-boss',category:'activity-limited',label:'远古邪龟入侵',tasks:['limitedBoss.enabled']},
  {key:'pirateRank',id:'open:3',parent:'daily-events',category:'activity-limited',label:'剿匪榜',tasks:['pirateRankRewards']},
  {key:'warRank',id:'open:4',parent:'daily-events',category:'activity-limited',label:'杀敌榜',tasks:['warRankRewards']},
  {key:'newbie',id:'newbie',parent:'daily-events',category:'activity-limited',label:'新手七日登录',tasks:['newbieLogin']},
  {key:'skin',id:'skin-event',category:'activity-limited',label:'皮肤活动',tasks:['welfareSkin']},
  {key:'churn',id:'return-event',category:'activity-limited',label:'回归／成长助力',tasks:['welfareChurn'],directory:false},
  {key:'merchant',id:'merchant-week',category:'activity-periodic',label:'海商王',tasks:['merchantTrade','merchantRewards']},
  {key:'weekMerchant',id:'week-merchant',category:'activity-permanent',label:'不差钱商人',tasks:['weekMerchant.enabled','weekFactory']},
  {key:'heroRaid',id:'hero-raid-auto',category:'activity-periodic',label:'超凡英雄',tasks:['heroRaidAuto.enabled']},
  {key:'military',id:'military-week',category:'activity-permanent',label:'军备竞赛',tasks:['armsRaceRewards','military.enabled']},
  {key:'weekPass',id:'week:1',parent:'daily-weekly',category:'activity-periodic',label:'勇士战令',tasks:['weekPass']},
  {key:'weekHeroStar',id:'week:3',parent:'daily-weekly',category:'activity-periodic',label:'英雄升星',tasks:['weekHeroStar']},
  {key:'weekLottery',id:'week:4',parent:'daily-weekly',category:'activity-periodic',label:'幸运转盘',tasks:['weekGift','weekTimes','welfareWheel']},
  {key:'weekChip',id:'week:6',parent:'daily-weekly',category:'activity-periodic',label:'硅晶补给',tasks:['welfareChip']},
  {key:'weekUnique',id:'week:7',parent:'daily-weekly',category:'activity-periodic',label:'幸运翻翻乐',tasks:[]},
  {key:'league',id:'league-battle',category:'activity-permanent',label:'跨服积分赛',tasks:['leagueBattle.enabled','leagueCollect','leaguePassRewards'],directory:false},
  {key:'trials',id:'trial-auto',category:'daily-actions',label:'试炼',tasks:['trialAuto.enabled','trialSweep','trialPaidSweep','trialAdSweep'],directory:false},
  {key:'adRewards',id:'rewards',category:'daily-actions',label:'广告奖励',tasks:adTasks,directory:false},
];
// 商船在活动目录沿用原先的挂机项，不增加菜单分组或第二个总开关。
export const ACTIVITY_DIRECTORY_CONTROLS = [...ACTIVITY_AUTOMATION,
  {key:'guildShip',id:'guild-ship',category:'activity-periodic',label:'联盟商船',setting:'guildShip.enabled',tasks:['guildShip.enabled']},
];
export const activityAutomationDefaults = Object.fromEntries(ACTIVITY_AUTOMATION.map(row=>[row.key,true]));
const owners = new Map(ACTIVITY_AUTOMATION.filter(row=>row.key!=='adRewards').flatMap(row => row.tasks.map(task => [task, row])));
const masters = new Map(ACTIVITY_AUTOMATION.map(row=>['activityAutomation.'+row.key,row]));
const festivalTypes = new Map([
  [7,["catcher.enabled","catcherPass","activityAutomation.catcher"]],
  [22,["snap.enabled","snapPass","activityAutomation.snap"]],
  [24,["blindBox.enabled","activityAutomation.blindBox"]],
  [27,["snowball.enabled","snowballPlay","riverScore","riverPass","riverHelp","activityAutomation.river"]],
  [28,["compassSpin","compassReward","compassDaily","compassAdGift"]],
  [29,["edict","edictPass"]],
  [30,["evilExpel"]],
].flatMap(([type,tasks])=>tasks.map(task=>[task,type])));
const rewardWindowTasks = new Set(['snapPass','catcherPass','riverScore','riverPass','compassReward','edictPass',
  'activityAutomation.snap','activityAutomation.catcher','activityAutomation.river']);

// 挂机只显示和执行已开放的限时入口。状态未知或仍可补领奖时保留。
export function festivalTaskExpired(client, key, time=Math.floor((Date.now()+(client?.serverClockOffsetMs??0))/1000)) {
  const task=String(key).replace(/^(?:schedule|welfareExtras)\./,'');
  const type=festivalTypes.get(task), festivals=client?.festivals;
  if(!type||!Array.isArray(festivals))return false;
  let found=false;
  for(const event of festivals){
    if(!Array.isArray(event?.subActivity)||event.subActivity.some(sub=>!Number.isSafeInteger(sub?.subActivityType)))return false;
    for(const sub of event.subActivity){
      if(sub.subActivityType!==type)continue;
      if(type===7&&!event.subActivity.some(row=>[22,24].includes(row.subActivityType)))continue;
      found=true;
      const start=sub.openTime||event.startTime, end=sub.closeTime||event.endTime;
      if(!Number.isSafeInteger(start)||start<=0||!Number.isSafeInteger(end)||end<=start)return false;
      const rewardEnd=rewardWindowTasks.has(task)?Math.max(sub.rwdEndTime||0,event.rwdEndTime||0):0;
      if(time>=start&&time<Math.max(end,rewardEnd))return false;
    }
  }
  return found||client.festivalPushDay===Math.floor((time+28800)/86400);
}

function directoryActivityClosed(entry, now) {
  if(!entry||['待同步','未同步'].includes(entry.status)||entry.claimable===true)return false;
  if(entry.periods?.some(({startTime,endTime,rewardEndTime})=>now>=startTime&&now<Math.max(endTime,rewardEndTime??0)))return false;
  if(entry.children?.length)return entry.children.every(child=>directoryActivityClosed(child,now));
  if(entry.periods?.length)return true;
  return ['未开放','已结束','即将开始'].includes(entry.status);
}

export function limitedActivityControlClosed(client, key, now, directory) {
  const task=String(key).replace(/^(?:schedule|welfareExtras)\./,'');
  // 节日分项按自己的子活动和补领窗口判断，不用父活动的状态替代。
  if(festivalTypes.has(task))return festivalTaskExpired(client,task,now);
  const group=owners.get(task)??masters.get(task);
  if(group?.category!=='activity-limited'||group.directory===false)return false;
  const entry=group.parent ? directory[group.parent]?.children?.find(row=>row.id===group.id) : directory[group.id];
  return directoryActivityClosed(entry,now);
}

export function activityTaskEnabled(settings, task) {
  if (adTasks.includes(task) && !adRewardsEnabled(settings)) return false;
  if(task==='weekSupplyFree') return ['weekLottery','weekChip','weekUnique'].some(key=>settings?.activityAutomation?.[key]!==false);
  return settings?.activityAutomation?.[owners.get(task)?.key] !== false;
}
export function activityTaskBlocker(settings, task) {
  if (activityTaskEnabled(settings, task)) return null;
  if (adTasks.includes(task) && !adRewardsEnabled(settings)) return '广告奖励总开关';
  return task === 'weekSupplyFree' ? '周活动补给总开关' : owners.get(task).label + '总开关';
}
export function weeklyActivityEnabled(settings,type) {
  const key={1:'weekPass',3:'weekHeroStar',4:'weekLottery',5:'weekMerchant',6:'weekChip',7:'weekUnique'}[type];
  return settings?.activityAutomation?.[key] !== false;
}
export function activityProductionEnabled(settings, source) {
  if (settings && source === 'petAdvance') return Boolean(settings.loop?.world && settings.petRoom?.enabled && settings.petRoom.advance);
  if (settings && source === 'petFeed') return Boolean(settings.loop?.world && settings.pet?.enabled && settings.pet.feed);
  const key={merchant:'weekMerchant',heroRaid:'heroRaid'}[source];
  return settings?.activityAutomation?.[key] !== false;
}
