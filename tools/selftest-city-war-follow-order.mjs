import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { beginCityWarFollowRead, cityWarFollowCurrent, readCityWarFollow } from '../src/city-war-follow.mjs';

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
  function fixture() {
    const client = Object.assign(new EventEmitter(), { connected:true, connectionEpoch:1 });
    return {
      begin: () => beginCityWarFollowRead(client, allyId),
      read: (fleet, token) => readCityWarFollow(client, fleet ? [fleet] : [], [home, city, other], snapshot, allyId, token),
      push: fleet => client.emit('message', { name:'SCFleet', body:{ fleets:[fleet] } }),
      current: plan => cityWarFollowCurrent(client, plan, plan.trips[0]),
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

  console.log('通过：城战行程的回读与推送排序、漏报阻断和恢复');
} finally {
  Date.now = originalNow;
}
