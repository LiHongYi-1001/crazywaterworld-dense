import {ACTIVITY_DIRECTORY_CONTROLS, ACTIVITY_CATEGORIES} from './activity-automation.mjs';
import {shopCatalog} from './shop-types.mjs';

const extraGroups = {
  'activity-periodic': ['tournament', 'season-chest'],
  'activity-permanent': ['expedition', 'tasks-rewards', 'shop-rewards'],
};
const activityLinks = {
  snap: ['#tab-snap', '查看盘面'],
  snowball: ['#tab-snowball', '查看盘面'],
  ultra: ['#config-group-ultra', '配置极限试炼'],
  'hero-raid-auto': ['#hero-raid-view', '前往副本'],
  'week-merchant': ['#activities-order', '打开周订单'],
};

// 菜单只引用配置分组与手动页面。
export const consoleMenu = {
  base: [
    { id: 'construction', title: '建设', groups: ['building'] },
    { id: 'production', title: '生产', groups: ['factory', 'farm', 'gather', 'forge', 'pet'] },
    { id: 'events', title: '事件', groups: ['resident', 'cargo', 'events'] },
    { id: 'foundation', title: '基础', groups: ['pet-room', 'museum', 'resources', 'gold'] },
    { id: 'homeland', title: '家园', groups: ['homeland'] },
  ],
  daily: [
    { id: 'daily-actions', title: '日常行动', groups: ['rewards', 'daily-actions', 'trial-auto', 'mainline-auto', 'daily-challenges', 'pirate-sweep', 'daily-other'] },
    { id: 'daily-recruit', title: '日常招募', groups: ['hero-recruit', 'antique-recruit'] },
    { id: 'guild', title: '联盟协作', groups: ['guild-mutual', 'guild-recruit', 'guild-fort','guild-tech'] },
    { id: 'shop-sweep', title: '商店扫货', groups: shopCatalog.map(shop => shop.id+'-shop'), showSubtabs:true },
    ...ACTIVITY_CATEGORIES.filter(category => category.id !== 'daily-actions').map(category => ({
      ...category,
      groups: [
        ...new Set(ACTIVITY_DIRECTORY_CONTROLS.filter(row => row.category === category.id).map(row => row.parent ?? row.id)),
        ...(extraGroups[category.id] ?? []),
      ],
    })),
  ],
  world: [
    { id: 'resource-dispatch', title: '资源派遣', groups: ['chip-mine', 'resource-field-upgrade', 'treasure'] },
    { id: 'task-dispatch', title: '任务派遣', groups: ['radar', 'pirate-hunt'] },
    { id: 'activity-dispatch', title: '活动派遣', groups: ['cityWar', 'worldBoss'] },
    { id: 'fleet-dispatch', title: '舰队调度', groups: ['fleet-dispatch'] },
  ],
  activityNames: {
    'merchant-week': ['海商王'], snap: ['水世界牌'], ultra: ['极限试炼'], catcher: ['海底捞月', '捞月'],
    'blind-box': ['双节盲盒', '盲盒'],
    'week-merchant': ['不差钱商人', '周订单'], 'river-series': ['酆都法旨', '酆都诡事', '龙王罗盘'],
    snowball: ['走江踏浪'], 'military-week': ['军备竞赛'], 'beauty-contest': ['海上风采大赛'],
    'limited-boss': ['远古邪龟入侵'],
  },
  activityLinks,
  manual: {
    homeland: ['resources', 'homeland', 'homeland-title', '手动家园'],
    'pet-room': ['resources', 'manual', 'tab-manual', '基地一览'],
    'resource-field-upgrade': ['resources', 'manual', 'resource-field-upgrade-refresh', '资源田方案'],
    'guild-mutual': ['resources', 'guild', 'guild-aid-view', '联盟求助'],
    'guild-ship': ['resources', 'guild', 'guild-ship-view', '联盟商船'],
    'guild-recruit': ['resources', 'guild', 'guild-cooperation-links', '联盟页面'],
    'guild-fort': ['resources', 'guild', 'guild-cooperation-links', '联盟页面'],
    'guild-tech': ['resources', 'guild', 'guild-tech-view', '联盟科技'],
    'mainline-auto': ['resources', 'stages', 'manual-mainline', '手动推关'],
    'pirate-hunt': ['resources', 'stages', 'manual-pirate-hunt', '海盗首杀'],
    'daily-actions': ['resources', 'dailies', 'dailies-plan', '每日任务'],
    'trial-auto': ['resources', 'stages', 'trial-view', '手动试炼'],
    'daily-challenges': ['resources', 'stages', 'trial-view', '手动扫荡'],
    'hero-raid-auto': ['resources', 'stages', 'hero-raid-view', '限时英雄副本'],
    'week-merchant': ['resources', 'dailies', 'activities-order', '周订单'],
    snap: ['resources', 'snap', 'snap-board', '水世界牌盘面'],
    snowball: ['resources', 'snowball', 'snowball-view', '走江踏浪盘面'],
    'hero-extra': ['resources', 'heroes', 'equipment-view', '英雄与装备'],
    'appoint-activity': ['resources', 'heroes', 'appoint-run', '英雄任命'],
  },
  aliases: {
    homeland: '工坊 合成 家园币 免费体力 订单 科技 打扫',
    'mainline-auto': '闯关 主线 自动推关 主线随挂机挑战',
    'trial-auto': '试炼常驻推关', 'daily-challenges': '挑战与扫荡',
    'resource-field-upgrade': '资源田更新',
    'guild-mutual': '当季材料 常驻互助 单次互赠 联盟求助', 'week-merchant': '周订单 自动交单',
    'river-series': '酆都法旨 酆都诡事 驱邪除祟 龙王罗盘 贡品 联动', 'catcher': '捞月 物理闯关 三星扫荡',
    'hero-raid-auto': '限时英雄活动 超凡英雄', 'daily-weekly': '勇士战令 英雄升星 幸运转盘 硅晶补给 幸运翻翻乐',
    'daily-events': '剿匪榜 杀敌榜 新手七日登录', 'return-event': '回归活动 成长助力',
    'limited-boss': '远古邪龟 尾刀首领 机械蛞蝓',
    'chip-mine': '空矿 矿战 抢占 追踪', 'hero-extra': '徽章 专武 装备 技能',
    'pirate-hunt': '海盗首杀',
    'pirate-sweep': '海盗日常扫荡 免费扫荡',
    'rewards': '补充福利与领取额度 月卡 赛季卡 广告奖励',
    'hero-recruit': '英雄招募券 单抽 十连 五十连 招募卡',
    'antique-recruit': '藏品券搜集 单抽 十连 五十连 消耗已有藏品券',
    'discount-shop': '折扣商店购买规则 折扣店',
    'shop-rewards': '商城 闯关达标 通关礼包',
  },
  diamondGroups: ['snap', 'merchant-week', 'limited-boss', 'daily-challenges', 'gold', 'forge', 'cityWar', 'treasure'],
  adGroups: ['building', 'factory', 'museum', 'daily-challenges', 'river-series', 'snowball', 'military-week', 'beauty-contest'],
};

const activityFamilies = new Set(ACTIVITY_CATEGORIES.filter(category => category.id !== 'daily-actions').map(category => category.id));
export const configMenu = {
  base: { title:'基地', families:consoleMenu.base },
  world: { title:'世界', families:consoleMenu.world },
  heroes: { title:'英雄', groups:['appoint-activity','hero-extra','heroes','antique'] },
  daily: { title:'日常', families:consoleMenu.daily.filter(family => !activityFamilies.has(family.id)) },
  activity: { title:'活动', families:consoleMenu.daily.filter(family => activityFamilies.has(family.id)) },
};
