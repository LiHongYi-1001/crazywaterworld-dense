export const shopCatalog = [
  { id:'discount', name:'折扣' }, { id:'ad', name:'广告' },
  { id:'arena', name:'竞技场', type:1 }, { id:'guild', name:'联盟', type:2 },
  { id:'shuimu', name:'水姆', type:13 }, { id:'league', name:'积分赛', type:4 },
  { id:'vip', name:'VIP', type:3 }, { id:'season', name:'赛季', type:10 },
];

export const scheduledShops = shopCatalog.filter(shop => !['discount','ad'].includes(shop.id));
