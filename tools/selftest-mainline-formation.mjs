import assert from 'node:assert/strict';
import { loadProtocol } from '../src/proto.mjs';
import { readMainlineFormation, switchMainlineFormation } from '../src/mainline-formation.mjs';
import { uidText } from '../src/hero-equipment.mjs';

const protocol = loadProtocol();
const table = data => ({ data });
const slots = (id, positions) => positions.map((position, i) => ({ id, index: i + 1, position }));
const config = { tables: {
  FormationTypeUnlockCfg: table([
    { id: 2, name: '护甲增强' }, { id: 3, name: '抗性增强', unlockCost: ['阵型3图纸', 1] }, { id: 4, name: '暴击增强' },
  ]),
  FormationTypePositionCfg: table([
    ...slots(1, [[4, 4], [1, 3]]), ...slots(2, [[4, 0], [2, 6], [5, 1]]), ...slots(3, [[2, 2], [1, 1]]),
  ]),
  HeroCfg: table([{ id: '兰博', name: '兰博' }, { id: '蜜雪', name: '蜜雪儿' }]),
} };
const pet = { high: 2097152, low: 111, unsigned: false };

function fixture() {
  const state = { formation: { presetId: 2, petUid: pet,
    heroPositions: [{ heroId: '蜜雪', pos: { x: 5, y: 1 } }, { heroId: '兰博', pos: { x: 4, y: 0 } }] },
    unlocked: [2, 4], writes: [], enabled: true, failRead: false, failHeroRead: false, save: 'ok' };
  const client = { async request(name, body, response, timeout, options) {
    if (name === 'GetFormationRequest') {
      assert.deepEqual(body, { module: 1 });
      return { formation: structuredClone(state.formation) };
    }
    if (name === 'MyFormationPresetRequest') {
      if (state.failRead) throw Error('解锁状态不可用');
      return { ids: [...state.unlocked] };
    }
    if (name === 'AllHeroRequest') {
      assert.equal(response, 'AllHeroResponse');
      if (state.failHeroRead) throw Error('英雄属性不可用');
      return { heroes: [{ heroId: '蜜雪', level: 210, star: 0 }, { heroId: '兰博', level: 205, star: 25 }] };
    }
    assert.equal(name, 'SaveFormationRequest');
    assert.equal(response, 'SaveFormationResponse');
    assert.equal(options.beforeSend(), true);
    const encoded = protocol[name].decode(protocol[name].encode(body).finish());
    assert.equal(encoded.module, 1);
    assert.equal(uidText(encoded.formation.petUid), uidText(pet));
    state.writes.push(encoded.formation);
    if (state.save !== 'unconfirmed') state.formation = structuredClone(encoded.formation);
    if (state.save === 'timeout') throw Error('回执超时');
    return { formation: encoded.formation };
  } };
  const read = () => readMainlineFormation(client, config);
  const apply = (presetId, previewKey) => switchMainlineFormation(client, config, { presetId, previewKey, enabled: () => state.enabled });
  return { state, read, apply };
}

{
  const { read, state, apply } = fixture();
  const view = await read();
  assert.equal(view.presetName, '护甲增强');
  assert.deepEqual(view.heroes.map(h => h.name), ['兰博', '蜜雪儿']);
  assert.deepEqual(view.heroes.map(h => [h.level, h.star]), [[205, 25], [210, 0]]);
  assert.deepEqual(view.options.filter(o => o.unlocked).map(o => o.id), [1, 2, 4]);
  assert.deepEqual(view.options.find(o => o.id === 3).unlockCost, { name: '阵型3图纸', count: 1 });
  await assert.rejects(apply(3, view.previewKey), /已解锁/);
  await assert.rejects(apply(4, view.previewKey), /站位不足/);
  assert.equal(state.writes.length, 0);
  const next = await apply(1, view.previewKey);
  assert.equal(next.presetName, '基础阵型');
  assert.deepEqual(next.heroes.map(h => [h.level, h.star]), [[205, 25], [210, 0]]);
  assert.deepEqual(state.formation.heroPositions.map(({ heroId, pos }) => [heroId, pos.x, pos.y]),
    [['兰博', 4, 4], ['蜜雪', 1, 3]]);
  await assert.rejects(apply(1, view.previewKey), /已变化/);
  assert.equal(state.writes.length, 1);
}

{
  const { read, state, apply } = fixture();
  const view = await read();
  state.unlocked.push(3);
  await assert.rejects(apply(1, view.previewKey), /已变化/);
  state.enabled = false;
  await assert.rejects(apply(1, (await read()).previewKey), /状态已变化/);
  assert.equal(state.writes.length, 0);
  state.failRead = true;
  const incomplete = await read();
  assert.equal(incomplete.catalogReady, false);
  assert.equal(incomplete.heroes.length, 2);
  state.failHeroRead = true;
  assert.deepEqual((await read()).heroes.map(h => [h.level, h.star]), [[null, null], [null, null]]);
}

for (const mode of ['timeout', 'unconfirmed']) {
  const { read, state, apply } = fixture();
  state.save = mode;
  const view = await read();
  if (mode === 'timeout') assert.equal((await apply(1, view.previewKey)).presetId, 1);
  else await assert.rejects(apply(1, view.previewKey), /结果待确认/);
  assert.equal(state.writes.length, 1);
}

console.log('主线阵型专项通过：当前阵容、解锁名单、锁定校验、站位切换、64 位海兽保留、回读确认及重复提交防护。');
