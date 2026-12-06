import './offline-test-guard.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-lineup-'));
process.env.CW_DATA_DIR = directory;
process.env.CW_CONFIG_PACK = path.join(directory, 'config.json');
const original = { presetId: 1, heroPositions: [{ heroId: '兰博', pos: { x: 4, y: 4 } }], petUid: '0' };
const selected = { presetId: 7, heroPositions: [{ heroId: '蜜雪', pos: { x: 5, y: 1 } }], petUid: '9007199254740993' };
const idlePetUid = '9007199254740994';
const role = { playerId: '9007199254740995', worldId: '31' };
const tables = {
  HeroCfg: [{ id: '兰博', name: '兰博', career: '坦克' }, { id: '蜜雪', name: '蜜雪儿', career: '射手' }, { id: '缺少', name: '未拥有英雄' }],
  BuildingUnlockCfg: [1, 2, 3].map(index=>({ buildingId:index+'远征船', buildingType:'远征船' })),
  FormationHeroNumCfg: [{ mainlineStage: 0, heroNum: 2 }],
  FormationTypePositionCfg: [{ id: 1, index: 1, position: [4, 4] }, { id: 1, index: 2, position: [1, 5] },
    { id: 7, index: 1, position: [5, 1] }, { id: 8, index: 1, position: [2, 2] }],
  FormationTypeUnlockCfg: [{ id: 7, name: '攻速增强' }, { id: 8, name: '锁定阵型' }],
  ModuleOpenCfg: [{ moduleId:'世界',playerLevel:1 }],
  HeroStrategyFormationCfg: [
    { formId: 7, formInfo: 'PVP对战', heros: [['蜜雪']], heroPos: [['主C']], heroStance: [['5,1']], pet: '海兽：声波海豚' },
    { formId: 7, formInfo: '世界BOSS阵容', heros: [['蜜雪']], heroStance: [['5,1']] },
    { formId: 1, formInfo: '通用缺将', heros: [['缺少']], heroStance: [['1,5']] },
    { formId: 8, formInfo: '通用备用', heros: [['兰博']], heroStance: [['2,2']] },
    { formId: 1, formInfo: '两人阵容', heros: [['兰博'], ['蜜雪']], heroStance: [['4,4'], ['1,5']] },
    { formId: 1, formInfo: '错误站位', heros: [['兰博']], heroStance: [['4,']] },
    { formId: 7, formInfo: '无效英雄', heros: [null], heroStance: [['5,1']] },
  ],
  PetBreedCfg: [{ petId: 'p', spId: 1, quality: 'BLUE' }], PetSpeciesCfg: [{ spId: 1, name: '声波海豚' }],
  StageCfg: [{ stage: 1, playerLevel: 1 }], TrialRaidCfg: [{ raidId: 2, title: '强化石副本' }],
  TrialRaidStageCfg: [{ raidId: 2, stageId: 2001, stageLevel: 1, openLevel: 1, power: 100, reward: [], sweepReward: [] }],
  HeroRaidCfg: [{ id: 120, name: '测试限时副本', heroId: '兰博' }],
  HeroRaidStageCfg: [{ raidId: 120, stageId: 1201, level: 1, reward: [] }],
};
fs.writeFileSync(process.env.CW_CONFIG_PACK, JSON.stringify(Object.entries(tables).map(([name, data], index) => [index, name, { data }])));
const { saveStore } = await import('../src/accounts.mjs');
const { defaultSettings, validateSettings } = await import('../src/automation-settings.mjs');
const { createConsole } = await import('../src/server.mjs');
const { loadProtocol } = await import('../src/proto.mjs');
const { lineupRecommendations, normalizeFormation, validateEditorFormation } = await import('../src/saved-lineups.mjs');
const { readLineupRuntime, recoverLineup, withTemporaryLineup } = await import('../src/lineup-runtime.mjs');
const protocol = loadProtocol();

function game(accountId) {
  return Object.assign(new EventEmitter(), {
    connected: true, connectionEpoch: 1, formation: structuredClone(original), saved: [], passedStage: 0,
    beforeBattle: null, beforeFormation: null, lineupReads:[], editorReads:[],
    roomPetUid: {low:1,high:2097152},
    async request(name, body, response, timeout, options) {
      if (!this.connected) throw Error('连接已中断');
      if (['GetFormationRequest','OnWaterRequest','AllHeroRequest'].includes(name)) this.lineupReads.push(name);
      if (['GetFormationRequest','OnWaterRequest','MyFleetsRequest','AllHeroRequest','MyFormationPresetRequest','AllPetRequest','SaveFormationRequest'].includes(name)) this.editorReads.push(name);
      if (name === 'GetFormationRequest') return { formation: structuredClone(this.formation) };
      if (name === 'OnWaterRequest') {
        if (this.failOnWater) throw Error('受控舰队读取失败');
        return this.waterReply ?? { building:[{buildingId:'1远征船',level:1,fleet:{formation:selected}}, {buildingId:'2远征船',level:1},
          {buildingId:'1海兽战备室',level:1,petServe:{petUid:this.roomPetUid}}] };
      }
      if (name === 'AllHeroRequest') return { heroes: [{ heroId: '兰博', level: 210, star: 25 }, { heroId: '蜜雪' }] };
      if (name === 'MyFleetsRequest') return { fleets:this.fleetReply ?? [] };
      if (name === 'MyFormationPresetRequest') return { ids: [7] };
      if (name === 'AllPetRequest') return { pets: [
        { uid: { low: 1, high: 2097152 }, petId: 'p', star: 2, level: 10 },
        { uid: idlePetUid, petId:'p', star:1, level:5 },
      ] };
      if (name === 'SaveFormationRequest') {
        assert.equal(readLineupRuntime(accountId).pending, !this.directGameSave);
        await this.beforeFormation?.(body.formation);
        if (!options.beforeSend()) throw Object.assign(Error('发送前连接已变化'), { notSent: true });
        if (this.rejectPetSave) throw Object.assign(Error('server prompt: pet not fighting'),{prompt:{args:['pet not fighting']},request:name});
        const wire = protocol[name].decode(protocol[name].encode(body).finish());
        this.formation = normalizeFormation(wire.formation, { allowEmpty: true });
        this.saved.push(this.formation);
        if (this.dropDirectAck && this.directGameSave) throw Error('受控保存回执丢失');
        return {};
      }
      if (name === 'TrialRaidInfoRequest') return { raid: { raidId: 2, passedStage: this.passedStage } };
      if (name === 'TrialRaidChallengeRequest' || name === 'ChallengeStageRequest' || name === 'HeroRaidChallengeRequest') {
        assert.deepEqual(this.formation, selected);
        assert.equal(readLineupRuntime(accountId).phase, 'battling');
        assert(options.beforeSend());
        options.onSent?.();
        await this.beforeBattle?.();
        if (name === 'ChallengeStageRequest') return { initialData: { mainlineStage: body.stage }, stats: { isLeftWin: true } };
        if (name === 'HeroRaidChallengeRequest') {
          this.heroRaids[0].passedStage = body.stageId;
          return { ...body, reward: { asset: [] } };
        }
        this.passedStage = body.stageId;
        return { ...body };
      }
      throw Error('离线测试中未预期的请求 ' + name);
    },
    async sendWatch(name, body, options) {
      assert.equal(name,'SaveFormationRequest');
      await this.request(name,body,undefined,undefined,options);
    },
    stop() { this.connected = false; },
  });
}

saveStore({ activeId: 'a', accounts: ['a', 'b'].map(id => ({ id, label: id, url: 'ws://invalid.invalid', login: {}, automation: { enabled: false } })) });
const { createAccountOwnership,GUEST_OWNER }=await import('../src/account-ownership.mjs');
const ownership=createAccountOwnership(directory);
for (const id of ['a','b']) ownership.bindLegacy(id,GUEST_OWNER);
const timingLogs = [];
const app = createConsole({ port: 0, protocol, onLog:entry=> {
  if (entry.message.startsWith('阵容读取耗时')) timingLogs.push(entry);
} });
const root = await app.listen();
async function request(route, body, account = 'a') {
  const res = await fetch(root + '/api/' + route + (route.includes('?') ? '&' : '?') + 'account=' + account, {
    ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, data: await res.json(), timing:res.headers.get('server-timing') };
}
function ok(result) { assert.equal(result.status, 200, JSON.stringify(result.data)); return result.data; }
const waitFor = async condition => {
  const deadline = Date.now() + 12000;
  while (!condition()) { assert(Date.now() < deadline, '等待离线挑战结束超时'); await sleep(10); }
};

try {
  const legacy = defaultSettings(); delete legacy.lineups; delete legacy.treasure.marchSpeedUp;
  assert.equal(validateSettings(legacy).lineups.presets.length, 0);
  assert.equal(validateSettings(legacy).treasure.marchSpeedUp, false);
  const empty = ok(await request('lineup-presets'));
  assert.deepEqual(empty.presets, []);
  assert.equal(app.sessions.get('a').client, null);
  const client = game('a'), session = app.sessions.get('a');
  session.client = client;
  session.player = { ...role, mainlineStage: 1, level: 20 };
  session.loop.tasks.afk = false;

  // 新增的返航等待只允许读取本角色所选舰队，不复读 Boss、基地或库存。
  const returnPath='world-boss?returnOnly=1&'+new URLSearchParams([['fleet','1远征船'],['fleet','2远征船']]);
  client.fleetReply=[{buildingId:'1远征船',state:1,curGridIdx:0},{buildingId:'2远征船',state:2,curGridIdx:10}];
  client.interleaveRead = async (work,{allowedRequests}) => {
    assert.deepEqual([...allowedRequests],['MyFleetsRequest']);
    return work();
  };
  assert.equal(ok(await request(returnPath)).ready,false);
  client.fleetReply[1]={buildingId:'2远征船',state:1,curGridIdx:0};
  const returned=ok(await request(returnPath));
  assert.equal(returned.ready,true);
  assert.equal(returned.playerId,role.playerId);
  client.fleetReply.push(client.fleetReply[1]);
  assert.equal(ok(await request(returnPath)).ready,false);
  assert.equal((await request('world-boss?returnOnly=1')).status,400);
  const quote={worldId:role.worldId,playerId:role.playerId,day:1,bossId:7,grid:1,count:0,cost:300,
    totalCost:300,fleetIds:['1远征船']};
  const rejectedDirect=await request('world-boss/challenge',{confirm:true,quote});
  assert.equal(rejectedDirect.status,400);
  assert.match(rejectedDirect.data.error,/阵容预设/);
  assert.deepEqual(client.editorReads,['MyFleetsRequest','MyFleetsRequest','MyFleetsRequest']);
  assert.equal(client.saved.length,0);
  client.editorReads.length=0;
  delete client.fleetReply;
  delete client.interleaveRead;

  const gameView = ok(await request('lineup-game'));
  assert.deepEqual(gameView.formation,original);
  assert.equal(gameView.targets[0].id,'shared');
  client.lineupReads.length = 0;
  const overviewResponse = await request('lineup-game?view=overview');
  const overview = ok(overviewResponse);
  assert.match(overviewResponse.timing, /queue;dur=\d+, wire;dur=\d+, game;dur=\d+, no-reply;dur=\d+, total;dur=\d+/);
  assert.deepEqual(client.lineupReads,['GetFormationRequest','OnWaterRequest','AllHeroRequest']);
  assert.equal(overview.teams[0].signature,gameView.signature);
  assert.deepEqual(overview.teams[1].formation,selected);
  assert.equal(overview.teams[2].formation,null);
  assert.equal(overview.teams[2].state,'unassigned');
  assert.match(overview.teams[2].reason,/已建.*未编队/);
  assert.equal(overview.teams[3].reason,'舰队尚未建造');
  assert.equal(overview.preview.heroes.find(hero=>hero.heroId==='兰博').level,210);
  assert.equal(overview.preview.heroes.find(hero=>hero.heroId==='兰博').star,25);
  assert.match(overview.preview.pets[0].name,/声波海豚.*2星.*10级/);
  assert.equal(ok(await request('lineup-presets?view=pets')).pets[0].uid,selected.petUid);
  const fleetView = ok(await request('lineup-game?target='+encodeURIComponent('1远征船')));
  assert.equal(overview.teams[1].signature,fleetView.signature);
  const emptyFleet = ok(await request('lineup-game?target='+encodeURIComponent('2远征船')));
  assert.equal(emptyFleet.state,'unassigned');
  assert.equal(emptyFleet.signature,null);
  assert.deepEqual(ok(await request('fleets/current-formation?buildingId='+encodeURIComponent('2远征船'))),
    {formation:null,state:'unassigned',reason:'舰队已建，尚未编队'});
  client.waterReply = {building:[{buildingId:'1远征船',level:1},{buildingId:'1远征船',level:1},
    {buildingId:'2远征船',level:1,fleet:{formation:{presetId:0,heroPositions:[]}}},
    {buildingId:'3远征船',level:1,fleet:{formation:{presetId:0,heroPositions:selected.heroPositions}}}]};
  const invalidFleets = ok(await request('lineup-game?view=overview')).teams.slice(1);
  assert.deepEqual(invalidFleets.map(team=>team.state),['unavailable','unassigned','unavailable']);
  assert.match((await request('lineup-game?target='+encodeURIComponent('1远征船'))).data.error,/无法核对船坞/);
  client.waterReply = null;
  client.failOnWater = true;
  const partialOverview = ok(await request('lineup-game?view=overview'));
  assert.deepEqual(partialOverview.teams[0].formation,original);
  assert.ok(partialOverview.teams.slice(1).every(team=>team.state==='unavailable' && /读取失败/.test(team.reason)));
  client.failOnWater = false;
  let releaseWork;
  session.queueTail = new Promise(resolve => { releaseWork = resolve; });
  let interleaves = 0, beforeLineupRead, delayMs = 1050;
  client.interleaveRead = async (work, options) => {
    interleaves++;
    assert.deepEqual([...options.allowedRequests],['GetFormationRequest','OnWaterRequest','AllHeroRequest','AllPetRequest']);
    await sleep(delayMs);
    beforeLineupRead?.();
    return work();
  };
  try {
    const interleaved = await request('lineup-game?view=overview');
    assert.equal(ok(interleaved).teams[1].signature,fleetView.signature);
    assert.equal(interleaves,1,'托管队列没结束时，查看阵容不等完整一轮');
    assert.ok(Number(/queue;dur=(\d+)/.exec(interleaved.timing)[1]) >= 1000);
    assert.equal(timingLogs.length,1);
    assert.match(timingLogs[0].message,/排队 \d+ ms.*游戏回包 0 ms/);
    delayMs = 0;
    client.lineupReads.length = 0;
    session.lineupJob = Promise.resolve();
    assert.equal((await request('lineup-game?view=overview')).status,400);
    session.lineupJob = null;
    assert.deepEqual(client.lineupReads,[]);
    beforeLineupRead=()=>{ client.connectionEpoch++; };
    assert.equal((await request('lineup-game?view=overview')).status,400);
    assert.deepEqual(client.lineupReads,[]);
  } finally {
    releaseWork();
    session.queueTail = session.lineupJob = null;
    delete client.interleaveRead;
  }
  assert.equal(client.saved.length,0);
  const staleGame = await request('lineup-presets/capture',{name:'过期游戏阵容',target:'shared',signature:'outdated',
    revision:empty.revision,baseRevision:empty.baseRevision});
  assert.equal(staleGame.status,400);
  assert.deepEqual(ok(await request('lineup-presets')).presets,[]);

  const editor = ok(await request('lineup-editor'));
  assert.deepEqual(editor.heroes.map(({ heroId, level, star }) => [heroId, level, star]), [['兰博', 210, 25], ['蜜雪', 0, 0]]);
  assert.deepEqual(editor.pets.map(pet=>pet.uid),[selected.petUid,idlePetUid], '控制台预设保留完整持有海兽列表');
  ok(await request('lineup-game?view=overview'));
  let endRound;
  session.queueTail = new Promise(resolve => { endRound=resolve; });
  client.interleaveRead = async (work,options) => {
    assert(options.allowedRequests.has('MyFormationPresetRequest'));
    assert(options.allowedRequests.has('MyFleetsRequest'));
    return work();
  };
  try {
    client.editorReads.length=0;
    assert.equal(ok(await request('lineup-editor')).gamePreviewKey,editor.gamePreviewKey);
    assert.deepEqual(client.editorReads,['GetFormationRequest'],'暖缓存仅查当前阵容，不等待整轮结束');
    client.editorReads.length=0;
    const gamePets=ok(await request('lineup-editor?target=shared'));
    assert.equal(gamePets.petRoomsKnown,true);
    assert.deepEqual(gamePets.pets.map(pet=>pet.uid),[selected.petUid],'只列可随队的在岗海兽，保留 int64 精度');
    assert.deepEqual(client.editorReads,['GetFormationRequest'],'战备室沿用阵容总览刚读到的状态');
    client.roomPetUid=0;
    client.emit('message',{name:'SCUpdateWaterBuilding'});
    client.editorReads.length=0;
    assert.deepEqual(ok(await request('lineup-editor?target=shared')).pets,[]);
    assert.deepEqual(client.editorReads,['GetFormationRequest','OnWaterRequest'],'建筑推送使在岗名单失效');
    client.roomPetUid={low:1,high:2097152};
    client.emit('request-sent',{name:'ServePetRequest'});
    assert.deepEqual(ok(await request('lineup-editor?target=shared')).pets.map(pet=>pet.uid),[selected.petUid]);
    client.editorReads.length=0;
    assert.equal(ok(await request('fleets/formation-editor?buildingId='+encodeURIComponent('2远征船'))).formation.presetId,0);
    assert.deepEqual(client.editorReads,['OnWaterRequest','MyFleetsRequest'],'舰队编辑复用英雄和已解锁阵型');
    client.emit('message',{name:'SCUpdateHero'});
    client.editorReads.length=0;
    ok(await request('lineup-editor'));
    assert.deepEqual(client.editorReads,['GetFormationRequest','AllHeroRequest'],'收到英雄变更须重新读取英雄');
  } finally {
    endRound();session.queueTail=null;delete client.interleaveRead;
  }
  const entries = editor.recommendations.entries;
  assert.equal(entries.length, 4);
  const ready = entries.find(row => row.labels.includes('PVP对战'));
  assert.deepEqual(ready.categories, ['对战', '世界Boss']);
  assert.equal(ready.members[0].role, '主C');
  assert.deepEqual(ready.petAdvice, ['海兽：声波海豚']);
  assert.deepEqual(ready.draft.heroPositions, selected.heroPositions);
  const missing = entries.find(row => row.labels[0] === '通用缺将');
  assert.deepEqual(missing.missing, ['未拥有英雄']);
  assert.equal(missing.draft, null);
  const fallback = entries.find(row => row.labels[0] === '通用备用');
  assert.match(fallback.fallback, /使用基础阵型/);
  assert.deepEqual(validateEditorFormation(fallback.draft, editor), original);
  const fixtureConfig = { tables: Object.fromEntries(Object.entries(tables).map(([key, data]) => [key, { data }])) };
  const two = lineupRecommendations(fixtureConfig, { ...editor, capacity: 1 }).entries.find(row => row.labels[0] === '两人阵容');
  assert.equal(two.draft, null);
  assert.match(two.reason, /当前上限 1/);
  assert.equal(client.saved.length, 0, '读取推荐不会换阵');
  assert.deepEqual(ok(await request('lineup-presets')).presets, []);
  const beforeSave = ok(await request('lineup-presets'));
  const saved = ok(await request('lineup-presets/save', { name: '推关队', formation: selected,
    revision: beforeSave.revision, baseRevision: beforeSave.baseRevision }));
  const presetId = saved.presets[0].id;
  assert.deepEqual(saved.presets[0].formation, selected);
  assert.equal(client.saved.length, 0);
  assert.deepEqual(ok(await request('lineup-presets', undefined, 'b')).presets, []);
  assert.equal((await request('lineup-presets/save', { name: '旧页面', formation: selected, revision: empty.revision })).status, 400);
  const preferences = ok(await request('settings'));
  preferences.settings.lineups.mainlinePresetId = presetId;
  preferences.settings.lineups.trialPresets = [{ raidId: '2', presetId }];
  ok(await request('settings', { settings: preferences.settings, revision: preferences.revision }));

  // A read slot is available during the trial battle, but module 1 still has the temporary lineup.
  client.interleaveRead = async work => work();
  let releaseBattle;
  client.beforeBattle = () => new Promise(resolve => { releaseBattle = resolve; });
  const trial = request('trials/challenge', { raidId: 2, stageId: 2001, lineupPresetId: presetId });
  const views = [];
  try {
    await waitFor(() => typeof releaseBattle === 'function');
    for (const route of ['stages/formation', 'lineup-editor']) {
      const lastQueued = session.queueTail;
      let settled = false;
      views.push(request(route).finally(() => { settled = true; }));
      await waitFor(() => settled || session.queueTail !== lastQueued);
      assert.equal(settled, false, `${route} 应等待试炼阵容恢复`);
      assert.deepEqual(client.formation, selected);
    }
  } finally {
    client.beforeBattle = null;
    releaseBattle?.();
    await Promise.allSettled([trial, ...views]);
  }
  ok(await trial);
  assert.equal(ok(await views[0]).presetId, original.presetId);
  assert.deepEqual(ok(await views[1]).formation, original);
  assert.deepEqual(client.saved, [selected, original]);
  assert.equal(readLineupRuntime('a').pending, false);
  await request('stages/start', { confirm: true, maxFailures: 1, lineupPresetId: presetId }).then(ok);
  await waitFor(() => !session.stages.view().running);
  assert.equal(session.stages.view().wins, 1);
  assert.deepEqual(client.saved, [selected, original, selected, original]);
  const now = Math.floor(Date.now() / 1000);
  client.heroRaids = [{ raidId: 120, passedStage: 0, startTime: now - 10, finishTime: now + 120 }];
  await request('hero-raid/challenge', { raidId: 120, stageId: 1201, lineupPresetId: presetId }).then(ok);
  assert.deepEqual(client.saved.slice(-2), [selected, original]);
  assert.equal(readLineupRuntime('a').pending, false);
  assert.equal(ok(await request('hero-raid'))[0].passed,1);
  client.heroRaids[0] = { ...client.heroRaids[0], passedStage:0, startTime:now-1 };
  await request('hero-raid/start', { confirm:true, raidId: 120, maxFailures: 1, lineupPresetId: presetId }).then(ok);
  await waitFor(() => !session.heroRaids.get(120)?.view().running);
  assert.equal(session.heroRaids.get(120).view().wins, 1);
  assert.deepEqual(client.saved.slice(-2), [selected, original]);
  const current = ok(await request('lineup-presets'));
  assert.equal(current.mainlinePresetId, presetId);
  const additionalMainlinePresetView = ok(await request('lineup-presets/save', { name:'后备推关队', formation:original,
    revision:current.revision, baseRevision:current.baseRevision }));
  const backupMainlineId = additionalMainlinePresetView.presets.find(row=>row.id!==presetId).id;
  const multiMainlineSettings = ok(await request('settings'));
  multiMainlineSettings.settings.lineups.mainlinePresetIds = [presetId,backupMainlineId];
  const bossPreferences={presetId,fixedTime:true,startMinute:495};
  Object.assign(multiMainlineSettings.settings.worldBoss,bossPreferences);
  ok(await request('settings',{settings:multiMainlineSettings.settings,revision:multiMainlineSettings.revision}));
  const savedBoss=ok(await request('settings')).settings.worldBoss;
  for (const [key,value] of Object.entries(bossPreferences)) {
    assert.equal(savedBoss[key],value);
  }
  const savedMainlineView = ok(await request('lineup-presets'));
  assert.deepEqual(savedMainlineView.mainlinePresetIds,[presetId,backupMainlineId]);
  assert.equal(savedMainlineView.mainlinePresetId,presetId);
  const afterFirstRemoval = ok(await request('lineup-presets/delete',{id:presetId,revision:savedMainlineView.revision}));
  assert.deepEqual(afterFirstRemoval.trialPresets,[]);
  assert.deepEqual(afterFirstRemoval.mainlinePresetIds,[backupMainlineId]);
  assert.equal(afterFirstRemoval.mainlinePresetId,backupMainlineId);
  const bossAfterDelete=ok(await request('settings')).settings.worldBoss;
  assert.equal(bossAfterDelete.presetId,'');
  assert.equal(bossAfterDelete.fixedTime,true);
  assert.equal(bossAfterDelete.startMinute,495);
  const afterFinalRemoval = ok(await request('lineup-presets/delete',{id:backupMainlineId,revision:afterFirstRemoval.revision}));
  assert.deepEqual(afterFinalRemoval.mainlinePresetIds,[]);
  assert.equal(afterFinalRemoval.mainlinePresetId,'');

  await assert.rejects(withTemporaryLineup(client, { accountId: 'a', role, formation: selected, canRestore: () => false }, async () => {}),
    error => error.lineupRestorePending);
  for (const route of ['stages/formation', 'lineup-editor']) {
    const res = await request(route);
    assert.equal(res.status, 400);
    assert.match(res.data.error, /挑战阵容尚待恢复/);
  }
  assert.equal((await request('lineup-game?view=overview')).status,400);
  assert.deepEqual(client.formation, selected);
  await recoverLineup(client, { accountId: 'a', role });
  const recovered = ok(await request('lineup-game')), beforeCapture=ok(await request('lineup-presets'));
  const writes=client.saved.length;
  const captured = ok(await request('lineup-presets/capture',{name:'当前主线阵容',target:'shared',signature:recovered.signature,
    revision:beforeCapture.revision,baseRevision:beforeCapture.baseRevision}));
  assert.deepEqual(captured.presets[0].formation,original);
  assert.equal(client.saved.length,writes,'另存为预设只写控制台设置');

  const gameEditor = ok(await request('lineup-editor?target=shared'));
  const change = { confirm:true, previewKey:gameEditor.gamePreviewKey, formation:selected };
  assert.equal((await request('lineup-game/save',{ ...change,confirm:false })).status,400);
  const idle = await request('lineup-game/save',{ ...change,formation:{ ...selected,petUid:idlePetUid } });
  assert.equal(idle.status,400);
  assert.match(idle.data.error,/海兽未在海兽战备室上阵/);
  assert.equal(client.saved.length,writes,'持有但离岗的海兽不能发送保存包');
  client.formation = selected;
  assert.match((await request('lineup-game/save',change)).data.error,/游戏阵容已变化/);
  assert.equal(client.saved.length,writes);
  client.formation = original;
  client.directGameSave = client.dropDirectAck = true;
  assert.equal(ok(await request('lineup-game/save',change)).label,'已保存游戏阵容');
  assert.deepEqual(client.formation,selected);
  assert.equal(client.saved.length,writes+1);
  assert.equal((await request('lineup-game/save',change)).status,400);
  assert.equal(ok(await request('lineup-presets')).revision,captured.revision);

  client.formation={...original,petUid:selected.petUid};
  const servingEditor=ok(await request('lineup-editor?target=shared'));
  const movedWithPet={...client.formation,heroPositions:[{heroId:'兰博',pos:{x:1,y:5}}]};
  client.roomPetUid=0;
  client.editorReads.length=0;
  const leftRoom=await request('lineup-game/save',{confirm:true,previewKey:servingEditor.gamePreviewKey,formation:movedWithPet});
  assert.equal(leftRoom.status,400);
  assert.match(leftRoom.data.error,/请选择在岗海兽或不携带海兽/);
  assert.deepEqual(client.editorReads,['GetFormationRequest','OnWaterRequest'],'保留原海兽也须重新核对是否仍在岗');
  assert.equal(client.saved.length,writes+1);
  const expiredEditor=ok(await request('lineup-editor?target=shared'));
  assert.equal(expiredEditor.formation.petUid,selected.petUid);
  assert.equal(expiredEditor.petRoomsKnown,true);
  assert.deepEqual(expiredEditor.pets,[],'离岗后不再显示为可选，也不擅自清除原海兽');
  client.editorReads.length=0;
  assert.equal(ok(await request('lineup-game/save',{confirm:true,previewKey:expiredEditor.gamePreviewKey,
    formation:{...movedWithPet,petUid:'0'}})).label,'已保存游戏阵容');
  assert.deepEqual(client.editorReads,['GetFormationRequest','SaveFormationRequest','GetFormationRequest'],'取消携带不依赖战备室');

  client.roomPetUid={low:1,high:2097152};
  client.waterReply={};
  const unknown=await request('lineup-game/save',{confirm:true,
    previewKey:ok(await request('lineup-editor?target=shared')).gamePreviewKey,formation:selected});
  assert.equal(unknown.status,400);
  assert.match(unknown.data.error,/战备室状态未完整同步/);
  assert.equal(client.saved.length,writes+2);
  client.waterReply=null;
  client.rejectPetSave=true;
  const raced=await request('lineup-game/save',{confirm:true,
    previewKey:ok(await request('lineup-editor?target=shared')).gamePreviewKey,formation:selected});
  assert.equal(raced.status,400);
  assert.match(raced.data.error,/海兽未在海兽战备室上阵/);
  assert.match(JSON.stringify(raced.data.log),/server prompt: pet not fighting/);
  assert.equal(client.saved.length,writes+2);
  client.rejectPetSave=false;

  client.formation=structuredClone(original);
  const moveEditor=ok(await request('lineup-editor'));
  client.editorReads.length=0;
  const moved={...original,heroPositions:[{heroId:'兰博',pos:{x:1,y:5}}]};
  const saveMove=request('lineup-game/save',{confirm:true,previewKey:moveEditor.gamePreviewKey,formation:moved});
  assert.equal(ok(await saveMove).label,'已保存游戏阵容');
  assert.deepEqual(client.editorReads,['GetFormationRequest','SaveFormationRequest','GetFormationRequest']);
  assert.deepEqual(client.formation,moved);
  assert(client.connected);

  const isolated = game('runtime');
  const run = work => withTemporaryLineup(isolated, { accountId: 'runtime', role, formation: selected }, work);
  await assert.rejects(run(() => { isolated.connected = false; throw Error('连接中断'); }), error => error.lineupRestorePending);
  const pending = readLineupRuntime('runtime');
  assert.equal(pending.pending, true);
  isolated.connected = true;
  await assert.rejects(recoverLineup(isolated, { accountId: 'runtime', role: { ...role, worldId: '32' } }), /其他角色或区服/);
  isolated.formation = { ...original, heroPositions: [{ heroId: '第三套英雄', pos: { x: 4, y: 4 } }] };
  await assert.rejects(recoverLineup(isolated, { accountId: 'runtime', role }), /其他操作修改/);
  assert.equal(isolated.saved.length, 1);
  await recoverLineup(isolated, { accountId: 'runtime', role, resolution: 'restore', expectedTransactionId: pending.transactionId });
  assert.deepEqual(isolated.formation, original);
  assert.equal(readLineupRuntime('runtime').pending, false);
  let canSend = true;
  isolated.beforeFormation = () => { canSend = false; };
  await assert.rejects(withTemporaryLineup(isolated, { accountId: 'runtime', role, formation: selected, enabled: () => canSend },
    () => assert.fail('授权变化后不得挑战')), /发送前连接已变化/);
  assert.deepEqual(isolated.formation, original);
  assert.equal(readLineupRuntime('runtime').pending, false);
  console.log('阵容专项通过：海兽与英雄资料、游戏编辑保存校验、预设隔离、挑战锁、战后恢复。');
} finally {
  await app.close();
  const resolved = fs.realpathSync(directory);
  if (path.dirname(resolved) === fs.realpathSync(os.tmpdir()) && path.basename(resolved).startsWith('cw-lineup-'))
    fs.rmSync(resolved, { recursive: true, force: true });
}
