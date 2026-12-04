import { consoleMenu } from './menu-navigation.mjs';
import { shopCatalog } from './shop-types.mjs';

const shopLogCategories = shopCatalog.map(({ id, name }) => ({ id, key:'shop-' + id, label:name + '商店' }));

const categoriesByModule = {
  building: { building:'建筑' },
  factory: { production:'工厂与农田' }, gather: { gather:'采集与打捞' }, forge: { forge:'装备自动锻造' },
  resident: { events:'居民订单、贸易港与随机事件' },
  pet: { seaBeast:'海兽培育与战备室' }, museum: { base:'博物馆与付费点金' },
  homeland: { homeland:'家园' },
  'chip-mine': { mine:'硅矿采集' }, 'resource-field-upgrade': { resourceFields:'资源地' }, treasure: { treasure:'万吨巨轮' },
  radar: { radar:'联盟情报' }, 'pirate-hunt': { pirate:'海盗派遣' },
  cityWar: { alliance:'联盟城战' }, worldBoss: { boss:'世界Boss' }, 'fleet-dispatch': { fleet:'舰队与维修' },
  rewards: { daily:'每日任务与福利', welfare:'补充福利与权益', ads:'广告奖励', comic:'漫剧奖励' },
  'daily-actions': { arena:'竞技场' }, 'hero-recruit': { recruit:'英雄招募' }, 'antique-recruit': { antiqueRecruit:'藏品招募', antiqueTickets:'藏品券招募' }, 'trial-auto': { trials:'试炼推关与扫荡' },
  'mainline-auto': { stages:'主线推关' }, 'pirate-sweep': { pirateSweep:'海盗扫荡' }, 'daily-other': { fishBook:'钓鱼图鉴' },
  'guild-mutual': { guildAid:'常驻联盟互助' }, 'guild-recruit': { guildRecruit:'联盟自助募兵' }, 'guild-fort': { guildFort:'联盟工事捐料' },
  'guild-tech': { guildTech:'联盟科技' },
  ...Object.fromEntries(shopLogCategories.map(({ id, key, label }) => [id + '-shop', { [key]:label }])),
  snap: { snap:'水世界牌' }, snowball: { snowball:'走江踏浪' }, ultra: { ultra:'极限试炼' }, catcher: { catcher:'海底捞月' },
  'blind-box': { blindBox:'双节盲盒' }, 'river-series': { edict:'酆都法旨', fengdu:'酆都诡事与驱邪除祟', compass:'龙王罗盘' },
  'beauty-contest': { beauty:'海上风采大赛' }, 'limited-boss': { invasion:'远古邪龟入侵' },
  'daily-events': { ranking:'冲榜活动', newbie:'新手七日登录' }, 'skin-event': { skin:'皮肤活动' }, 'return-event': { churn:'回归／成长助力' },
  'merchant-week': { merchant:'海商王' }, 'hero-raid-auto': { heroRaid:'超凡英雄' },
  'daily-weekly': { weekly:'周轮换奖励', weekPass:'勇士战令', weekHero:'英雄升星达标', lottery:'幸运转盘与周抽奖', weekChip:'硅晶补给', weekSupply:'周活动补给' },
  'guild-ship': { guildShip:'联盟商船' }, tournament: { tournament:'擂台赛' }, 'season-chest': { seasonChest:'赛季奖励' },
  'week-merchant': { orders:'不差钱商人' }, 'military-week': { military:'军备竞赛' }, 'league-battle': { league:'跨服积分赛' },
  expedition: { expedition:'远征' }, 'tasks-rewards': { taskRewards:'任务成就' }, 'shop-rewards': { shopRewards:'商城奖励' },
};
const logOnlyCategories = { 'activity-limited': { activity:'其他限时活动' } };
const sectionsFor = families => Object.fromEntries(families.map(({ id, title, groups }) =>
  [title, Object.assign({}, ...groups.map(group => categoriesByModule[group]), logOnlyCategories[id])]));

// 配置菜单决定分组和顺序。只在没有对应配置的日志项上补充归属。
export const LOG_MENU = {
  基地: sectionsFor(consoleMenu.base),
  世界: sectionsFor(consoleMenu.world),
  英雄: { 英雄: { appoint:'活动委任', heroSpecial:'英雄专项养成', heroes:'英雄养成', antiques:'藏品养成' } },
  日常与活动: sectionsFor(consoleMenu.daily),
  系统: { 系统: { system:'系统与连接', idle:'挂机', codes:'礼包兑换' } },
};
const sections = Object.assign({}, ...Object.values(LOG_MENU));
export const LOG_CATEGORIES = Object.assign({}, ...Object.values(sections));
export const LOG_SECTIONS = Object.fromEntries(Object.entries(sections).map(([name,categories])=>[name,Object.keys(categories)]));
export const LOG_GROUPS = Object.fromEntries(Object.entries(LOG_MENU).map(([name,families])=>
  [name, Object.keys(families).flatMap(title=>LOG_SECTIONS[title])]));

const tasksByCategory = {
  idle:['loop.world','loop.tasks','loop.dailies','resources.allowDiamonds'], base:['museum','freeGold','paidGold','gold','adSpeedUpMuseum'],
  resourceFields:['resources.autoUpgradeFields','resources.fieldUpgradeLoop'],
  building:['build','finishUpgrade','buildSupply','upgrade','speedUp','building.finish','building.collect','adSpeedUpBuilding'], production:['collect','startProduce','nativeProduce','factory','farm','factory.cooperateNative','adSpeedUpProduce'],
  gather:['autoFish','fishEnhance','autoDive','diveEnhance','autoSalvage','salvageEnhance','floaters','antiqueFloaters','gather.upgradeFishing','gather.keyOpen'],
  orders:['weekMerchant','weekFactory'], events:['finishOrder','denyOrder','orderDaily','cargo','resident','resident.reroll','events'],
  pirate:['pirateRoutine','pirateHunt','pirateHunt.autoAdvance'], pirateSweep:['pirate','pirateSweep'], mine:['chipMine'], invasion:['limitedBoss'], boss:['worldBoss','worldBossRewards'],
  radar:['radar','联盟情报'], treasure:['treasure','万吨巨轮'], alliance:['cityWar','城战接续','guildWelfare','guildTitleReward','worldOnlineRewards'],
  guildAid:['guildMutual'], guildShip:['guildShip'], guildRecruit:['guildRecruit'], guildFort:['guildFort'], guildTech:['guildTech'],
  fleet:['舰队战后维修'], forge:['forge','装备锻造'], heroes:['heroShowRewards'], heroSpecial:['heroExtra'],
  recruit:['freeRecruit','ticketRecruit','heroRecruitRewards','heroAdRecruit','heroTickets'],
  antiqueRecruit:['antiqueAdRecruit','freeAntiqueRecruit','antiqueRecruitRewards'],
  seaBeast:['pet','petRoom'], antiques:['antique'], antiqueTickets:['antiqueTickets'], appoint:['appoint'],
  homeland:['homeland'],
  arena:['arena','arenaTopBonus'], league:['leagueBattle','leagueCollect','leaguePassRewards'], trials:['trialAuto','trialSweep','trialPaidSweep','trialAdSweep'],
  expedition:['expedition'], heroRaid:['heroRaidAuto'], ultra:['ultra'], stages:['mainlineAuto'],
  welfare:['welfareExtras','limitedFreeGifts','vipDailyGift'],
  skin:['welfareSkin','welfareExtras.skinActivity'], churn:['welfareChurn','welfareExtras.churnTasks'], weekChip:['welfareChip'],
  ads:['afkAd'],
  weekPass:['weekPass'],lottery:['weekTimes','weekGift'],weekHero:['weekHeroStar'],weekSupply:['weekSupplyFree'],military:['armsRaceRewards','military.enabled'],
  edict:['edict','edictPass'],fengdu:['evilExpel','festivalSign','festivalFreeGift','festivalActiveRewards'],
  compass:['compassDaily','compassSpin','compassReward','compassAdGift'],beauty:['beautyVotes','beautyGift'],
  newbie:['newbieLogin'],comic:['comicDrama'],tournament:['tournamentDailyGift'],seasonChest:['seasonChest'],fishBook:['fishBook'],
  ranking:['pirateRankRewards','warRankRewards'], snowball:['snowball','snowballPlay','riverScore','riverPass','riverHelp'],
  snap:['snap'],catcher:['catcher'],blindBox:['blindBox'],merchant:['merchant','merchantTrade','merchantRewards'],
  taskRewards:['tasks','main','branch','achievement'], daily:['dailyRewards','chests','gift','mail','afk','afkUpgrade','battleReportRewards'],
  ...Object.fromEntries(shopLogCategories.map(({ id, key }) => [key, ['shopSweep.' + id]])),
};
const taskCategory = new Map(Object.entries(tasksByCategory).flatMap(([category,keys])=>keys.map(key=>[key,category])));
taskCategory.set('shop', 'shop-discount');
taskCategory.set('discountShop', 'shop-discount');
taskCategory.set('adShop', 'shop-ad');
const activityRules = [
  ['edict',/酆都法旨|法旨战令|Edict/],
  ['fengdu',/酆都诡事|驱邪除祟|EvilExpel/],
  ['compass',/龙王罗盘|Compass/], ['beauty',/风采大赛|海上风采|Beauty/],
  ['military',/军备竞赛|ArmsRace/], ['weekPass',/勇士战令|周战令|WeekPass/],
  ['lottery',/幸运转盘|周抽奖|WeekLottery/], ['weekHero',/升星达标/],
  ['weekSupply',/周活动补给/], ['newbie',/新手七日|Newbie/],
  ['weekChip',/硅晶补给|硅晶达标|WeekChip/], ['skin',/皮肤活动|SkinActive/], ['churn',/成长助力|回归(?:活动|礼包)|Churn/],
  ['comic',/漫剧|ComicDrama/], ['tournament',/擂台赛|Tournament/],
  ['seasonChest',/赛季奖励|赛季目标|赛季宝箱|赛季钥匙|赛季兑换|SeasonChest|GotSeasonTask|SeasonFactoryCompose/], ['shopRewards',/闯关达标|通关礼包|PassStage/],
  ['fishBook',/钓鱼图鉴/],
];
const rules = [
  ['homeland',/家园|\b(?:Homeland|DualCombine)\w*|工坊(?:体力|棋盘|棋子|订单|免费宝箱|奖励区)/],
  ['shop-discount',/折扣(?:商店|店)|DiscountShop/i], ['shop-ad',/广告商店|AdShop/i],
  ...shopLogCategories.filter(({ id }) => id !== 'discount' && id !== 'ad')
    .map(({ key, label }) => [key, new RegExp(label, 'i')]),
  ...activityRules,
  ['idle',/^\s*(?:挂机第\s*\d+\s*轮结束|自动挂机(?:开始|结束|中止))/],
  ['codes',/礼包码|礼包兑换|GiftCode|\/api\/gift-codes/],
  ['resourceFields',/资源田|ChallengeResField|GiveUpResField|\/api\/world\/fields\//],
  ['heroRaid',/限时英雄(?:副本|活动)|超凡英雄|HeroRaid|\/api\/hero-raid/],
  ['ultra',/极限试炼|Ultra(?:Open|Info|Fight|Score)/],
  ['arena',/竞技场|Arena(?:Info|Challenge)/],
  ['league',/积分赛|League(?:Info|Battle|Got|Challenge|Collect)/],
  ['snowball',/走江踏浪|走江战令|走江助力|SnowBall|\/api\/snowball/i],
  ['snap',/水世界牌|Snap|\/api\/snap/],
  ['catcher',/海底捞月|捞月|Catcher/],
  ['blindBox',/盲盒|BlindBox/],
  ['welfare',/补充福利|成长助力|回归礼包|通关礼包|赛季卡|月卡|每日VIP|VIP每日|限购免费|赛季宝箱|Churn|PassStage/],
  ['recruit',/英雄(?:免费|免广告|广告|累计|券)?招募|用招募券补足|日常招募/],
  ['antiqueRecruit',/藏品(?:免费|免广告|广告|累计)?招募/],
  ['ads',/无权益广告|广告收益|广告加速|广告礼包|UseAd/],
  ['merchant',/海商王|走商|商会币|商船从港口|Trade(?:Move|Buy|Sell|Info|City)/],
  ['orders',/周订单|不差钱商人|WeekOrder/],
  ['guildAid',/联盟互助|联盟求助|求助物资|单次互助|GuildAid|\/api\/guild\/(?:mutual|aid)/],
  ['guildShip',/联盟商船|自动坐船|占舱|GuildShip|\/api\/guild\/ship/],
  ['guildRecruit',/募兵|GuildRecruit|GuildOrder/],
  ['guildFort',/工事捐料|联盟工事|GuildFort/],
  ['guildTech',/联盟科技|GuildTech|\/api\/guild\/tech/],
  ['appoint',/活动委任|委任预设|恢复委任|AppointmentActivity/],
  ['heroSpecial',/英雄专项养成/], ['antiqueTickets',/藏品券招募|藏品券搜集/],
  ['taskRewards',/任务成就|任务与成就|DrawMainTaskReward|GotBranchTaskReward|GotAchievementReward|(?:^|·\s*)(?:主线|支线|成就)\s+\d+(?=\s|$)/],
  ['radar',/联盟情报|雷达|Radar/], ['ranking',/冲榜|剿匪榜|杀敌榜|OpenRank/],
  ['pirateSweep',/海盗(?:日常|免费)?扫荡|扫荡海盗|PirateSweep/],
  ['pirate',/海盗|挂机首杀|Pirate/], ['mine',/硅矿|矿战|ChipMine/], ['invasion',/机械蛞蝓|远古邪龟|限时入侵首领|活动入侵|LimitedBoss/],
  ['boss',/世界[Bb]oss|WorldBoss/], ['forge',/锻造|MakeEquip/], ['fleet',/战后维修|普通维修|舰队调度|远征舰队编队/],
  ['expedition',/远征(?!舰队)|Expedition/],
  ['gather',/钓鱼|潜水|拾荒|打捞|漂浮物/], ['treasure',/万吨|巨轮|TreasureLoot/],
  ['alliance',/城战|联盟|Guild|WorldOnline|MoveFleetsToCity/], ['trials',/试炼|TrialRaid/],
  ['stages',/主线推关|ChallengeStage|主线.*(?:胜利|战败)/], ['weekly',/勇士战令|军备竞赛|周抽奖|周活动补给|周战令|幸运转盘|硅晶|升星达标|WeekPass|WeekLottery/],
  ['building',/收取建筑产物|CollectBuildingProduct/], ['production',/CollectFactory|GainFactory/],
  ['seaBeast',/海兽|宠物|PetBreed|PetLevel|PetAdvance/], ['antiques',/藏品|Antique/],
  ['heroes',/英雄|Hero|装备穿戴|强化石/], ['base',/博物馆|点金|Museum/],
  ['production',/工厂|排产|播种|农田|采集|收取.*成品|MakeEquip/],
  ['events',/居民|贸易港|随机事件|事件.*选择|Refugee/], ['building',/建筑|建造|竣工|蓝图|升级.*厂/],
  ['activity',/罗盘|海上风采|酆都|驱邪|法旨|新手七日|漫剧|擂台赛|活动|Linkage/],
  ['daily',/领奖|领取|邮件|任务|宝箱|免费|赠礼|Reward/], ['idle',/挂机|自动项目/],
];
export function classifyLog(message, extra = {}) {
  const key = String(extra?.taskKey ?? '').replace(/^schedule\./,'').replace(/\.enabled$/,'');
  const text = [message,extra?.feature,extra?.request,extra?.diagnostic].filter(Boolean).join(' ');
  if (key.startsWith('homeland.') || extra?.module === 'homeland') return 'homeland';
  if (extra?.request === 'CollectBuildingProductRequest' || (key === 'collect' && /收取建筑产物/.test(message))) return 'building';
  const category = taskCategory.get(key);
  if(category && !['activity','weekly','welfare'].includes(category))return category;
  if(category){
    const specific=activityRules.find(([,pattern])=>pattern.test(text));
    return specific?.[0]??category;
  }
  return rules.find(([,pattern])=>pattern.test(text))?.[0] ?? 'system';
}

export function shouldJournalStep(entry) {
  if (entry.warning === true || entry.journal === true) return true;
  if (['pending','unknown','confirmed','sent'].includes(entry.status)) return true;
  if (entry.skipped || ['skipped','waiting','noop'].includes(entry.status)) return false;
  return typeof entry.ok==='boolean' || entry.sent===true || !!entry.error;
}

export function isRoutineJournalRecord(entry) {
  if (entry.level!=='info') return false;
  if (entry.extra?.waitKey) return true;
  // 兼容旧会话回放中的空轮，实际动作和待确认轮不隐藏。
  return /^挂机第\s*\d+\s*轮结束\s*·\s*(?:本轮没有可执行的操作|跳过\s*\d+\s*项)(?:\s*·\s*人口\s*[^·]+)?$/.test(entry.message);
}
