import assert from 'node:assert/strict';
import { claimAdShop, readAdMode, readRoleAdPrivilege, adAccess, adAccessValid, prepareAd, AD_MASTER_OFF } from '../src/ad-shop.mjs';
import { activityTaskEnabled, activityTaskBlocker } from '../src/activity-automation.mjs';

const NOW = 100, TOMORROW = 10000;
function fixture({ vip = 3, firstCharge = false, max = [2, 1] } = {}) {
  const calls = [], log = [], products = max.map((limit, i) => ({
    id: i + 1, max: limit, gotTimes: 0, asset: { id: '木材', num: 5 },
  }));
  const config = { materialName: id => id, tables: {
    VipLevelCfg: { data: [{ level: 3, effects: [['免广告', 1]] }] },
    AdvChannelCfg: { data: [{ key: '1400', isOpen: true, minAppVersion: '' }, { key: '1422', isOpen: true, minAppVersion: '' }] },
    ModuleOpenCfg: { data: [{ moduleId: '广告', playerLevel: 9 }] },
  } };
  const client = {
    async request(name, body, response) {
      calls.push([name, body, response]);
      if (name === 'FirstChargeRequest') return { firstCharge: { record: firstCharge ? [{ chargedId: '首充' }] : [] } };
      if (name === 'AdvShopInfoRequest') return { product: structuredClone(products) };
      assert.equal(name, 'WatchAdvRequest');
      assert.equal(response, 'OkResponse');
      assert.equal(body.type, 2);
      return {};
    },
    async sendWatch(name, { id }) {
      calls.push([name, { id }]);
      assert.equal(name, 'GotAdvRewardRequest');
      products.find(product => product.id === id).gotTimes++;
    },
  };
  let now = NOW, until = 0, enabled = true;
  const options = {
    clientInfo: { channelId: '1400', appId: '14021170', originVersion: '' }, language: 'zh_CN',
    player: { level: 10, vip: { vipLevel: vip } }, enabled: () => enabled, report: e => log.push(e),
    schedule: {
      due: key => { assert.equal(key, 'adShop'); return now >= until; },
      now: () => now, nextDay: () => TOMORROW, defer: (key, time) => { assert.equal(key, 'adShop'); until = time; },
    },
  };
  return { client, config, options, log, calls, products, until: () => until, stop() { enabled = false; }, nextDay() { now = TOMORROW; },
    run: () => claimAdShop(client, config, options),
  };
}

const names = f => f.calls.map(call => call[0]);
for (const via of ['VIP', '首充']) {
  const f = fixture({ vip: via === 'VIP' ? 3 : 0, firstCharge: via === '首充' });
  if (via === '首充') f.options.clientInfo = { channelId: '1422', appId: '14021167', originVersion: '' };
  await Promise.all([f.run(), f.run()]);
  assert.deepEqual(f.products.map(p => p.gotTimes), [2, 1]);
  assert.equal(f.log.filter(row => row.ok).length, 3);
  assert.equal(names(f).includes('FirstChargeRequest'), via === '首充');
  assert.deepEqual(names(f).filter(name => ['WatchAdvRequest', 'GotAdvRewardRequest'].includes(name)),
    Array.from({ length: 3 }, () => ['WatchAdvRequest', 'GotAdvRewardRequest']).flat());
  assert.equal(f.until(), TOMORROW);
  const total = f.calls.length;
  await f.run();
  assert.equal(f.calls.length, total);
}
{
  const f = fixture({ vip: 2 });
  await f.run();
  assert.deepEqual(names(f), ['FirstChargeRequest']);
  assert.match(f.log[0].reason, /没有免广告权益/);
  assert(f.until() > NOW);
}
for (const change of [
  f => { f.options.player.level = 8; },
  f => { f.options.language = 'en'; },
  f => { f.options.clientInfo.channelId = 'unknown'; },
  f => { f.options.clientInfo.appId = 'other'; },
  f => { f.options.player.channelId = '1422'; },
  f => { f.config.tables.AdvChannelCfg.data[0].isOpen = false; },
  f => { f.config.tables.AdvChannelCfg.data[0].minAppVersion = '1.2.0'; },
  f => { f.config.tables.AdvChannelCfg.data[0].minAppVersion = '1.2.0'; f.options.clientInfo.originVersion = '1.1.99'; },
]) {
  const f = fixture();
  change(f);
  await f.run();
  assert.equal(f.calls.length, 0);
  assert.equal(f.log[0].skipped, true);
}
{
  const f = fixture();
  f.stop();
  await f.run();
  assert.equal(f.calls.length, 0);
}
{
  const f = fixture({ max: [1] });
  f.config.tables.AdvChannelCfg.data[0].minAppVersion = '1.2';
  f.options.clientInfo.originVersion = '1.10';
  f.products[0].gotTimes = 1;
  await f.run();
  assert.deepEqual(names(f), ['AdvShopInfoRequest']);
  assert.equal(f.until(), TOMORROW);
}
{
  const f = fixture({ firstCharge: false, vip: 1 });
  f.products[0].reward = true;
  await f.run();
  assert.deepEqual(names(f), ['FirstChargeRequest'], '商品奖励标记不能当作免广告权益');
}
{
  const f = fixture({ max: [4, 1] });
  const grant = f.client.sendWatch;
  f.client.sendWatch = async (name, body) => { if (body.id === 1) return; await grant(name, body); };
  await f.run();
  assert.deepEqual(f.products.map(p => p.gotTimes), [0, 1], '单个商品未确认时不重发，继续其他商品');
  assert.equal(f.calls.filter(([n, b]) => n === 'WatchAdvRequest' && b.id === 1).length, 1);
  assert.equal(f.log[0].ok, false);
  assert(f.until() > NOW && f.until() < TOMORROW);
}
for (const interrupt of ['取消', '跨日', '服务端拒绝']) {
  const f = fixture({ max: [1] });
  const request = f.client.request;
  f.client.request = async (...args) => {
    const response = await request(...args);
    if (args[0] === 'WatchAdvRequest') {
      if (interrupt === '取消') f.stop();
      if (interrupt === '跨日') f.nextDay();
      if (interrupt === '服务端拒绝') throw Error('server prompt: feature locked');
    }
    return response;
  };
  await f.run();
  assert(!names(f).includes('GotAdvRewardRequest'));
}
{
  const f=fixture(), settings={activityAutomation:{adRewards:false},ads:{noPrivilege:true,waitSeconds:15}};
  const access=()=>adAccess(f.client,f.config.tables,{...f.options,getSettings:()=>settings});
  for(const task of ['adShop','afkAd','heroAdRecruit','antiqueAdRecruit','adSpeedUpProduce','adSpeedUpBuilding',
    'adSpeedUpMuseum','trialAdSweep','compassAdGift']){
    assert.equal(activityTaskEnabled(settings,task),false);
    assert.equal(activityTaskBlocker(settings,task),'广告奖励总开关');
  }
  assert.equal(activityTaskEnabled(settings,'riverHelp'),true);
  assert.equal(activityTaskEnabled(settings,'trialPaidSweep'),true);
  assert.equal((await access()).reason,AD_MASTER_OFF);
  assert.deepEqual(f.calls,[]);
  settings.activityAutomation.adRewards=true;
  const grant=await access();
  assert.equal(grant.waitMs,0);
  settings.activityAutomation.adRewards=false;
  assert.equal(adAccessValid(grant),false);
  assert.equal(await prepareAd(f.client,grant,{type:2,id:1},()=>true),false);
  assert.deepEqual(f.calls,[]);

  const g=fixture({vip:0});
  settings.activityAutomation.adRewards=true;
  const mode=()=>readAdMode(g.client,g.config.tables,{...g.options,settings});
  assert.equal((await mode()).waitMs,15000);
  settings.ads.noPrivilege=false;
  assert.match((await mode()).reason,/等待领取未开启/);
}
{
  const settings = {activityAutomation:{adRewards:true},ads:{noPrivilege:true,waitSeconds:15}};
  for (const [label,channelId,appId,allowed] of [
    ['微信','1400','14021170',true], ['抖音','1422','14021167',true],
    ['支付宝','1711','14021588',false], ['APP','17001784','14021105',false],
  ]) for (const firstCharge of [false,true]) {
    const f = fixture({vip:0,firstCharge});
    const tables=f.config.tables;
    if(!allowed)tables.AdvChannelCfg.data.push({key:channelId,isOpen:true,minAppVersion:''});
    const mode=await readAdMode(f.client,tables,{...f.options,clientInfo:{channelId,appId,originVersion:'1.15.3'},settings});
    if(allowed){
      assert.equal(mode.waitMs,firstCharge?0:15000,label);
      assert.deepEqual(names(f),['FirstChargeRequest'],label);
    }else{
      assert.match(mode.reason,/暂未确认此客户端/,label);
      assert.deepEqual(names(f),[],label);
    }
    assert.equal(await readRoleAdPrivilege(f.client,tables,f.options.player),firstCharge,label);
    assert(names(f).every(name=>name==='FirstChargeRequest'));
  }
  const vip=fixture(), none=fixture({vip:0});
  assert.equal(await readRoleAdPrivilege(vip.client,vip.config.tables,vip.options.player),true);
  assert.deepEqual(names(vip),[],'已确认 VIP 权益不额外读取首充');
  assert.equal(await readRoleAdPrivilege(none.client,none.config.tables,{level:50}),null);
  none.client.request=async()=>{throw Error('模拟无回包')};
  assert.equal(await readRoleAdPrivilege(none.client,none.config.tables,none.options.player),null);
  console.log('通过：四渠道有无权益分别核对，角色权益不受渠道门限制，未知不会写成无权益');
}
console.log('广告专项通过（统一总控、权益与等待模式、发前撤销、次数确认）');
