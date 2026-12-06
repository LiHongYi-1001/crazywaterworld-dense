import { automationTasks } from './automation.mjs';
import { ACTIVITY_AUTOMATION, ACTIVITY_CATEGORIES, activityTaskBlocker } from './activity-automation.mjs';
import { scheduledShops } from './shop-types.mjs';
import { configMenu } from './menu-navigation.mjs';
import { cityWarDirectionEnabled, usesCityWarModes } from './city-war-assignment.mjs';

// 这里只定义界面的唯一入口；保存时仍使用原字段，不迁移或重置既有值。
const controls = [];
const add = (key, label, group, options = {}) => controls.push({ key, label, group, fields: [key], ...options });
const idleGroupByTarget = new Map(Object.values(configMenu).flatMap(({ title,groups,families }) =>
  (groups ?? families.flatMap(family => family.groups)).map(group => [group,title])));
add('loop.world', '基地执行总开关', '总控制');
add('loop.dailies', '日常行动与点金总开关', '总控制', { help: '控制英雄免费/券招募、点金、竞技场、海盗日常和折扣店。免费领奖等独立项目不由本项控制。' });
add('loop.tasks', '主线、支线与成就总开关', '总控制');
add('dailies.enabled', '每日任务与奖励总开关', '总控制', { help: '控制日常行动和每日任务、活跃宝箱、免费赠礼。钻石点金独立受点金和钻石开关限制。' });
add('discountShop.enabled','折扣商店自动购买','商店扫货',{
  fields:['discountShop.enabled','schedule.shop'], gates:['loop.dailies','dailies.enabled'], taskKey:'shop', configTarget:'discount-shop',
});
add('schedule.adShop','广告商店领取资源','商店扫货',{taskKey:'adShop',configTarget:'ad-shop'});
for (const { id,name } of scheduledShops) add('shopSweep.'+id+'.enabled',name+'商店自动扫货','商店扫货');
add('heroes.enabled', '英雄养成总开关', '总控制', { help: '允许按英雄参数执行养成；自动养成还需开启下方“随挂机养成英雄”。' });
add('loop.heroes', '随挂机养成英雄', '总控制', { gates: ['heroes.enabled'] });
add('resources.allowDiamonds', '允许自动消耗钻石', '总控制', { help: '仅授权已开启项目在保存的保留量、次数和预算内消费。不会开启任何其他项目。' });
for (const [key,label] of [
 ['building.enabled','建筑总开关'],['building.collect','收取建筑产出'],['building.build','自动建造'],['building.upgrade','自动升级建筑'],['building.finish','自动完工'],['building.supply','缺料时为建筑备料'],['building.speedUp','建筑自动加速'],
 ['factory.enabled','工厂总开关'],['factory.gain','领取工厂产品'],['factory.produce','工厂自动生产'],['factory.cooperateNative','按需调整原生自动生产'],['factory.speedUp','工厂自动加速'],
 ['farm.enabled','农田总开关'],['resident.enabled','自动交居民订单'],['resident.reroll','刷新不符合条件的订单'],['resident.rewards','领取居民订单进度奖励'],['cargo.enabled','贸易港自动交货与收货'],['events.enabled','处理已支持的随机事件'],
 ['pet.enabled','海兽培育总开关'],['museum.enabled','自动探宝'],['museum.collectRevenue','自动领取展品产物'],['museum.upgrade','升级博物馆技能与展区'],['gold.enabled','每日钻石点金'],['forge.enabled','装备自动锻造'],
]) {
 const base = key.split('.')[0], gates = key === 'gold.enabled' ? ['loop.dailies'] : key === 'forge.enabled' ? [] : ['loop.world'];
 if (['building','factory'].includes(base) && !key.endsWith('.enabled')) gates.push(base+'.enabled');
 add(key,label,'基地',{gates});
}
add('gather.enabled','采集总开关','采集',{gates:['loop.world'],help:'暂停采集、钥匙开箱和工具养成时保留原有细项。'});
for (const [key,label] of [['fishing','自动钓鱼'],['floaters','拾取海面原料漂浮物'],['antiqueFloaters','打捞海面藏品宝箱'],['diving','潜水打捞原料'],['salvage','拾荒船自动拾荒'],['upgradeFishing','钓具强化与升级'],['upgradeDiving','潜水船坞强化与升级'],['upgradeSalvage','拾荒船强化与升级'],['keyOpen','钥匙开箱']]) add('gather.'+key,label,'采集',{gates:['loop.world','gather.enabled']});
for (const [key,label] of [['claimTasks','领取每日任务奖励'],['claimDailyChest','领取每日活跃宝箱'],['claimWeeklyChest','领取每周活跃宝箱'],['claimGift','每日免费赠礼']]) add('dailies.'+key,label,'任务与领奖',{gates:['dailies.enabled']});
add('worldBoss.enabled','世界Boss每日自动连战','世界与挑战',{help:'每天按选定阵容顺序开启一批连战，每套一次。同队返航后再换阵，批次结束或中止须核对恢复后才解除舰队保护。固定时间以北京时间为准。'});
add('resources.autoUpgradeFields','开启资源田更新','世界与挑战',{gates:['loop.world','resources.fieldUpgradeLoop']});
add('resources.fieldUpgradeLoop','资源田更新随挂机','世界与挑战',{gates:['loop.world','resources.autoUpgradeFields']});
add('appoint.enabled','活动委任优先级','英雄');
add('catcher.enabled','海底捞月闯关与扫荡','活动');
add('blindBox.enabled','双节盲盒','活动');
add('ultra.enabled','极限试炼词条挑战','活动');
add('snap.enabled','水世界牌','日常与活动');
add('expedition.enabled','远征常驻与扫荡','世界与挑战');
add('weekMerchant.enabled','不差钱商人自动交单','活动');
add('heroRaidAuto.enabled','超凡英雄自动处理','活动');
add('welfareExtras.enabled','补充福利与领取额度','任务与领奖');
add('welfareExtras.passStage','商城闯关达标奖励','常驻活动',{gates:['welfareExtras.enabled'],help:'按补充福利的每日操作上限领取已达标奖励。'});
add('welfareExtras.skinActivity','领取皮肤活动奖励','限时活动',{gates:['welfareExtras.enabled'],taskKey:'welfareSkin'});
add('welfareExtras.churnTasks','领取回归／成长助力任务奖励','限时活动',{gates:['welfareExtras.enabled'],taskKey:'welfareChurn'});
add('pirateHunt.autoAdvance','海盗首杀随挂机推进','世界与挑战', {
  help: '按已保存的首杀配置自动选目标和舰队。使用本次推进预算，战败或结果未知时停止本项。',
});
add('chipMine.enabled','硅矿采集与指定矿战','世界与挑战');
add('limitedBoss.enabled','远古邪龟入侵派遣','世界与挑战');
add('heroExtra.enabled','英雄专项养成','英雄');
add('guildRecruit.enabled','联盟自助募兵','世界与挑战');
add('guildFort.enabled','联盟工事捐料','世界与挑战');
add('guildTech.enabled','联盟科技自动研究','联盟协作');
add('mainlineAuto.enabled','主线推关','日常行动',{
  help: '每轮挑战当前主线关卡一次。手动推关期间让位。战果未确认时停止本次挂机的主线挑战。',
});
add('trialAuto.enabled','试炼推关','日常行动');
add('leagueBattle.enabled','跨服积分赛自动挑战','世界与挑战');
add('petRoom.enabled','海兽战备室按位养成','基地',{gates:['loop.world']});
add('homeland.enabled','家园','基地',{gates:['loop.world']});
add('guildMutual.enabled','常驻联盟互助','世界与挑战',{help:'按配置运行单一或混合互助，与手动单次共用每日额度和防重记录。'});
add('guildShip.enabled','联盟商船自动坐船','世界与挑战',{help:'按波次自动占舱做船员并备货；坐船模式、奖励与材料筛选见配置 → 活动 → 周期性活动 → 联盟商船。'});
add('snowball.enabled','走江踏浪自动求解','世界与挑战',{help:'读取当前棋局盘面，按移植的求解引擎自动落子与用符；开局、倍率与符咒策略见配置 → 活动 → 限时活动 → 走江踏浪。'});
add('radar.enabled','联盟情报自动处理','世界与挑战',{help:'逐条领取已完成奖励，并用所选空闲舰队处理新情报。不会开启游戏原生月卡自动功能；消耗遵守情报预算。'});
add('treasure.enabled','万吨巨轮自动参与','世界与挑战');
add('treasure.repairSpeedUp','巨轮维修钻石加速','世界与挑战',{gates:['treasure.enabled','resources.allowDiamonds']});
add('treasure.marchSpeedUp','巨轮去程加速','世界与挑战',{gates:['treasure.enabled','resources.allowDiamonds']});
add('treasure.returnSpeedUp','巨轮回程加速','世界与挑战',{gates:['treasure.enabled','resources.allowDiamonds']});
add('cityWar.enabled','城战自动接续','世界与挑战');
add('cityWar.defenceEnabled','城战防守接续','世界与挑战');
add('cityWar.followEnabled','城战跟随','世界与挑战',{taskKey:'城战接续',configTarget:'cityWar'});
add('cityWar.repairSpeedUp','城战维修钻石加速','世界与挑战',{gates:['resources.allowDiamonds']});
add('cityWar.dispatchSpeedUp','城战去程加速','世界与挑战',{gates:['resources.allowDiamonds']});
add('cityWar.returnSpeedUp','城战回程加速','世界与挑战',{gates:['resources.allowDiamonds']});
add('antiqueTickets.enabled','藏品券招募','日常招募',{help:'按配置每轮使用已有藏品券招募一组，遵守保留量和每日上限。'});
add('heroTickets.enabled','英雄券招募','日常招募',{help:'按配置每轮使用已有英雄招募券招募一组，遵守保留量和每日上限。'});
add('antique.enabled','藏品自动养成','英雄',{help:'按游戏配置 → 英雄 → 藏品养成执行激活、升星、大师等级和套装升级；只使用现有资源，不购买或消耗钻石。'});
add('trials.paid','试炼钻石扫荡','日常行动',{configTarget:'daily-challenges'});
add('trials.ads','试炼广告扫荡','日常行动',{configTarget:'daily-challenges',taskKey:'trialAdSweep'});
add('military.enabled','军备竞赛自动计分','常驻活动',{gates:['activityAutomation.military'],configTarget:'military-week'});
for (const activity of ACTIVITY_AUTOMATION) {
 const category = ACTIVITY_CATEGORIES.find(row => row.id === activity.category);
 const configTarget = activity.parent ?? activity.id;
 add('activityAutomation.'+activity.key,activity.label+'总开关',category.title,{
   idleGroup:idleGroupByTarget.get(configTarget),configTarget,activityMaster:true,
 });
}
const nativeKeys = new Set(['trialPaidSweep','trialAdSweep','diveEnhance','autoDive','salvageEnhance','autoSalvage','autoFish','fishEnhance','floaters','antiqueFloaters','cargo','farm','collect','finishUpgrade','build','buildSupply','upgrade','finishOrder','startProduce','speedUp','denyOrder','paidGold','dailyRewards','chests','gift','tasks']);
const recruitTargets = { freeRecruit:'hero-recruit', ticketRecruit:'hero-recruit', heroRecruitRewards:'hero-recruit', heroAdRecruit:'hero-recruit',
  freeAntiqueRecruit:'antique-recruit', antiqueRecruitRewards:'antique-recruit', antiqueAdRecruit:'antique-recruit' };
for (const task of automationTasks) {
 if (nativeKeys.has(task.key) || ['snowballPlay','shop','adShop'].includes(task.key)) continue;
 const configTarget = recruitTargets[task.key] ?? (task.key==='trialSweep' ? 'daily-challenges' : task.key==='arenaTopBonus' ? 'daily-actions' : undefined);
 const group = recruitTargets[task.key] ? '日常招募' : ['周期活动','限时活动'].includes(task.group) ? '活动' : ['联盟','挑战'].includes(task.group) ? '世界与挑战' : task.group === '日常' || task.key==='arenaTopBonus' ? '日常行动' : task.group === '海面' ? '基地' : '任务与领奖';
 const gates = task.key==='adSpeedUpProduce' ? ['loop.world','factory.enabled'] : task.key==='adSpeedUpBuilding' ? ['loop.world','building.enabled'] : task.key==='adSpeedUpMuseum' ? ['loop.world'] : task.group==='日常' ? ['loop.dailies','dailies.enabled'] : task.key==='weekFactory'?['loop.world','building.enabled']:[];
 add('schedule.'+task.key,task.label,task.key==='trialSweep'?'日常行动':group,{gates,taskKey:task.key,...(configTarget?{configTarget}:{}),...(task.key==='pirate'?{help:'在配置 → 日常 → 日常行动 → 海盗扫荡选择种类。只使用每日免费次数，无需派舰队，不消耗汽油；与首杀配置独立。'}:{}),...(task.key==='guildTitleReward'?{help:'默认开启，每天只领取服务器确认可领的职级礼包；结果未知时保留记录，不重复提交。'}:{})});
}
// 挂机页仅展示现有模块入口；其余细项仍使用原字段，在游戏配置编辑。
const idleModules = {
 'discountShop.enabled':['discount-shop','折扣商店'],
 'schedule.adShop':['ad-shop','广告商店'],
 ...Object.fromEntries(scheduledShops.map(({ id,name }) => ['shopSweep.'+id+'.enabled',[id+'-shop',name+'商店']])),
 'loop.world':['building','基地运行'],
 'building.enabled':['building','建筑'], 'factory.enabled':['factory','工厂'],
 'farm.enabled':['farm','农田'], 'resident.enabled':['resident','居民需求'],
 'gather.enabled':['gather','采集'],
 'cargo.enabled':['cargo','贸易港口'], 'events.enabled':['events','随机事件'],
 'pet.enabled':['pet','海兽自动培育'], 'museum.enabled':['museum','博物馆探宝'],
 'forge.enabled':['forge','装备锻造'], 'gold.enabled':['gold','每日付费点金'],
 'worldBoss.enabled':['worldBoss','世界Boss首战'], 'radar.enabled':['radar','联盟情报'],
 'resources.fieldUpgradeLoop':['resource-field-upgrade','资源田更新'],
 'treasure.enabled':['treasure','万吨巨轮'], 'cityWar.enabled':['cityWar','城战接续'],
 'antiqueTickets.enabled':['antique-recruit','藏品券招募'],
 'heroTickets.enabled':['hero-recruit','英雄券招募'],
 'appoint.enabled':['appoint-activity','活动委任'],
 'expedition.enabled':['expedition','远征总开关'],
 'welfareExtras.enabled':['rewards','补充福利总开关'],
 'pirateHunt.autoAdvance':['pirate-hunt','海盗首杀'],
 'chipMine.enabled':['chip-mine','硅矿采集'],
 'heroExtra.enabled':['hero-extra','英雄专项养成'],
 'guildRecruit.enabled':['guild-recruit','联盟自助募兵'],
 'guildFort.enabled':['guild-fort','联盟工事捐料'],
 'guildTech.enabled':['guild-tech','联盟科技'],
 'mainlineAuto.enabled':['mainline-auto','主线推关'],
 'petRoom.enabled':['pet-room','海兽战备室'],
 'homeland.enabled':['homeland','家园'],
 'guildMutual.enabled':['guild-mutual','常驻联盟互助'],
 'guildShip.enabled':['guild-ship','联盟商船'],
 'schedule.pirate':['pirate-sweep','海盗扫荡'],
 'heroes.enabled':['heroes','英雄养成'],
 'antique.enabled':['antique','藏品养成'],
 'dailies.enabled':['rewards','每日任务与奖励总开关'],
 'loop.tasks':['tasks-rewards','任务成就'],
 'loop.dailies':['rewards','日常动作总开关'],
 'schedule.tournamentDailyGift':['tournament','擂台赛礼包总开关'],
 'schedule.seasonChest':['season-chest','赛季奖励总开关'],
 'welfareExtras.passStage':['shop-rewards','商城闯关达标奖励'],
 'schedule.vipDailyGift':['rewards','VIP每日免费礼包'],
 'schedule.limitedFreeGifts':['rewards','商城限购免费礼包'],
 'schedule.afk':['rewards','闯关挂机收益'],
 'schedule.afkUpgrade':['rewards','自动升级挂机等级'],
 'schedule.comicDrama':['rewards','漫剧奖励'],
};
for (const control of controls) {
 const module = idleModules[control.key];
 if (!module) continue;
 const [configTarget,idleLabel] = module;
 Object.assign(control,{ idleGroup:idleGroupByTarget.get(configTarget),configTarget,idleLabel });
}
export const idleAutomationControls=controls.filter(c=>c.idleGroup);
export const idleControlFields=idleAutomationControls.flatMap(c=>c.fields);
export const automationControls = controls;
export const automationControlFields = controls.flatMap(c=>c.fields);
const get = (settings,path) => path.split('.').reduce((obj,key)=>obj?.[key],settings);
const cityWarModes = new Map([['cityWar.enabled','attack'], ['cityWar.defenceEnabled','defence'], ['cityWar.followEnabled','follow']]);
export function automationControlView(settings) {
  const war = settings?.cityWar;
  const modeManaged = usesCityWarModes(war);
  const cityWarActive = (!modeManaged && (war?.enabled || war?.defenceEnabled)) ||
    ['attack','defence','follow'].some(direction => cityWarDirectionEnabled(war, direction));
  return controls.map(c => {
    const blockedBy = (c.gates ?? []).filter(path => get(settings, path) !== true).map(path => controls.find(x => x.key === path)?.label ?? path);
    if (['cityWar.repairSpeedUp','cityWar.dispatchSpeedUp','cityWar.returnSpeedUp'].includes(c.key)
      && !cityWarActive) blockedBy.push('城战派遣模式');
    const activityBlocker = activityTaskBlocker(settings, c.taskKey ?? c.key);
    if (activityBlocker) blockedBy.push(activityBlocker);
    const direction = cityWarModes.get(c.key);
    const enabled = modeManaged && direction ? cityWarDirectionEnabled(war, direction) : c.fields.every(path => get(settings, path) === true);
    return { ...c, enabled, ...(modeManaged && direction && { modeManaged:true }), blockedBy, activityBlocker };
  });
}
export function activityIdleModules(settings) {
  const byTask = new Map(controls.map(control => [control.key, control]));
  const entries = [];
  for (const activity of ACTIVITY_AUTOMATION) {
    const module = activity.tasks.map(task => byTask.get(task)).find(control => control?.key.endsWith('.enabled'));
    if (module) entries.push([activity.key, { label: module.idleLabel ?? module.label, enabled: module.fields.every(path => get(settings, path) === true) }]);
  }
  return Object.fromEntries(entries);
}
export function setAutomationControl(settings,key,enabled) {
 const control=controls.find(c=>c.key===key);
 if(!control || typeof enabled!=='boolean') throw new Error('无效的挂机控制项');
 if(cityWarModes.has(key) && usesCityWarModes(settings.cityWar)) throw new Error('请在联盟城战配置中更改全局或逐队模式');
 const next=structuredClone(settings);
 for(const path of control.fields){
   const parts=path.split('.');
   const field=parts.pop();
   parts.reduce((group,key)=>group[key],next)[field]=enabled;
 }
 return next;
}
