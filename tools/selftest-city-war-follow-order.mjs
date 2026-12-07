import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { beginCityWarFollowRead, cityWarFollowCurrent, readCityWarFollow, subscribeCityWarFollow } from '../src/city-war-follow.mjs';

const originalNow = Date.now;
const time = 1796205600;
Date.now = () => time * 1000;
try {
  const allyId = '101', fleetId = '1远征船';
  const city = { id:3, guildIdx:8 }, home = { id:1, guildIdx:7 }, other = { id:4, guildIdx:8 };
  const snapshot = {
    worldId:'1000001', playerId:'102', guildId:'7', guildIdx:7, scenarioId:1,
    startTime:time - 60, endTime:time + 60, now:time, inWindow:true,
    targets:[{ id:city.id, owner:8 }, { id:other.id, owner:8 }],
  };
  const outbound = {
    owner:{ playerId:allyId, guildId:snapshot.guildId }, buildingId:fleetId, state:2,
    cityId:home.id, startCityId:home.id, targetCityId:city.id, moveStartTs:time - 30, moveEndTs:time + 20,
  };
  const returned = { ...outbound, cityId:city.id, startCityId:city.id, targetCityId:home.id, moveStartTs:time - 1 };
  const moved = { ...outbound, targetCityId:other.id, moveStartTs:time - 1 };
  function fixture(cities = [home, city, other], state = snapshot) {
    const client = Object.assign(new EventEmitter(), { connected:true, connectionEpoch:1 });
    return {
      begin: () => beginCityWarFollowRead(client, allyId),
      read: (fleet, token) => readCityWarFollow(client, fleet ? [fleet] : [], cities, state, allyId, token),
      push: fleet => client.emit('message', { name:'SCFleet', body:{ fleets:[fleet] } }),
      current: plan => cityWarFollowCurrent(client, plan, plan.trips[0]),
      subscribe: listener => subscribeCityWarFollow(client,listener),
    };
  }

  const afterPush = fixture();
  const initial = afterPush.read(outbound);
  assert(afterPush.current(initial));
  afterPush.push(outbound);
  assert.deepEqual(afterPush.read(returned, afterPush.begin()).trips, []);
  assert(!afterPush.current(initial));

  const inFlight = fixture();
  assert(inFlight.current(inFlight.read(outbound)));
  const started = inFlight.begin();
  inFlight.push(moved);
  assert.deepEqual(inFlight.read(outbound, started).trips, []);
  const confirmedTarget = inFlight.read(moved, inFlight.begin());
  assert.deepEqual(confirmedTarget.trips.map(trip => trip.cityId), [other.id]);
  assert(inFlight.current(confirmedTarget));

  const missing = fixture();
  const remembered = missing.read(outbound);
  const earlier = missing.begin();
  assert.deepEqual(missing.read(null).trips, []);
  assert(!missing.current(remembered));
  assert.deepEqual(missing.read(outbound, earlier).trips, []);
  assert(missing.current(missing.read(outbound)));

  const afterMissingPush = fixture();
  assert(afterMissingPush.current(afterMissingPush.read(outbound)));
  const missingRequest = afterMissingPush.begin();
  afterMissingPush.push(moved);
  const newest = afterMissingPush.read(null, missingRequest);
  assert.deepEqual(newest.trips.map(trip => trip.cityId), [other.id]);
  assert(afterMissingPush.current(newest));

  const firstRead = fixture();
  const firstRequest = firstRead.begin();
  firstRead.push(returned);
  assert.deepEqual(firstRead.read(outbound, firstRequest).trips, []);
  assert(!firstRead.current(firstRead.read(returned, firstRead.begin())));

  for (const owner of [0,8]) {
    const target = {...city,guildIdx:owner};
    const replay = fixture([home,target,other],{...snapshot,targets:[{id:city.id,owner}]});
    const back = {...returned,startCityId:0,moveStartTs:time-22};
    const next = {...outbound,startCityId:0,moveStartTs:time-1};
    assert.deepEqual(replay.read(back).trips,[],'敌方或中立城出发不跟随');
    assert.deepEqual(replay.read(next).trips.map(t=>[t.fromCityId,t.cityId,t.direction]),[[home.id,city.id,'attack']],
      '此前看到返航不能拦掉本盟城出发的新进攻');
    const queued = fixture([home,target,other],{...snapshot,targets:[{id:city.id,owner}]});
    queued.read({...back,moveEndTs:time-5});
    queued.read({...back,state:5,cityId:home.id,targetCityId:0,moveStartTs:0,moveEndTs:0});
    assert.equal(queued.read(next).trips[0]?.direction,'attack','上次在本盟城排队也不能阻止新进攻');
  }
  const neutralFort = fixture([home,{...city,guildIdx:0},other],{...snapshot,targets:[]});
  assert.deepEqual(neutralFort.read(outbound).trips,[],'中立城没有有效宣战时仍不能跟进');
  const friendly = fixture([home,{...city,guildIdx:7},other]);
  assert.equal(friendly.read(outbound).trips[0]?.direction,'defence');
  assert.deepEqual(friendly.read(returned).trips.map(t=>[t.fromCityId,t.cityId,t.direction]),[[city.id,home.id,'defence']],
    '未确认上一趟已经参加战斗时，不因起点终点对调而丢弃盟内调防');

  const coalesced = fixture(), wakes = [];
  const firstPlan = coalesced.read(outbound);
  assert(coalesced.current(firstPlan));
  coalesced.subscribe(({rechecks})=>wakes.push(...rechecks));
  for (let i=0;i<12;i++) coalesced.push(outbound);
  assert.deepEqual(wakes,[],'没有状态变化的同航程推送不唤醒');
  for (let i=1;i<=30;i++) coalesced.push({...outbound,moveEndTs:outbound.moveEndTs+i});
  assert.deepEqual(wakes,[{fleetId,delayMs:1000}],'同航程的密集变化合并一次');
  assert(!coalesced.current(firstPlan),'限流不削弱发送前的版本检查');
  coalesced.push(moved);
  assert.deepEqual(wakes,[{fleetId,delayMs:1000},{fleetId,delayMs:0}],'同舰队的真正新航程不等待旧航程的延时');

  let tick=time*1000;
  Date.now=()=>tick;
  const recovering=fixture(), retries=[], newer={...outbound,moveEndTs:outbound.moveEndTs+12};
  recovering.read(outbound);
  recovering.subscribe(({rechecks})=>retries.push(...rechecks.map(row=>row.delayMs)));
  const conflict=()=>{
    const read=recovering.begin();
    recovering.push(newer);
    assert.deepEqual(recovering.read(outbound,read).trips,[]);
  };
  conflict();
  tick+=1000;conflict();
  tick+=1000;conflict();
  assert.deepEqual(retries,[1000,1000,2000]);
  tick+=2000;
  assert.equal(recovering.read(newer).trips.length,1,'一致回读恢复可跟随状态');
  const laterStale=recovering.begin();
  recovering.push(newer); // 相同且无冲突，只更新观测顺序。
  assert.deepEqual(recovering.read(outbound,laterStale).trips,[]);
  assert.deepEqual(retries,[1000,1000,2000,1000],'一致回读后发生新冲突，无须等下次推送，从基本间隔复核');
  recovering.push(newer);
  assert.equal(retries.length,4,'与已排队的冲突复核合并');

  console.log('通过：城战行程的回读与推送排序、漏报阻断和恢复');
  console.log('通过：按本盟出发地识别进攻与防守，反向行军不直接判成返航');
  console.log('通过：同航程合并复核、新航程先行，发送前版本检查仍有效');
} finally {
  Date.now = originalNow;
}
