import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUsageLedger } from '../src/usage-ledger.mjs';
import { activateUsageLedgerSQLite, prepareUsageLedgerSQLite } from '../src/usage-ledger-migration.mjs';
import { closeSQLiteUsageStorage, connectUsageSQLite, sqliteLedgerPath, usagePlanningKeyIndexesReady,
  usageScopeKeyIndexReady } from '../src/usage-ledger-sqlite.mjs';
import { registerSQLiteWriter, writeSQLite } from '../src/sqlite-writers.mjs';
import { fleetRecordReason, readFleetPlanRecords } from '../src/fleet-availability.mjs';
import { ultraTacticsJournal } from '../src/ultra-tactics.mjs';
import { ultraFormationJournal } from '../src/ultra-formations.mjs';

const now=()=>Date.parse('2026-12-06T12:00:00+08:00');
const world='700001', pendingScope='military-hero-recruit:'+world+':91', tacticsScope='ultra-tactics:'+world+':91';
const formationScope='ultra-formation:'+world+':91', batchKey='world-boss:'+world+':fixture';
const homePrefix='homeland:'+world+':91:', returnKey='chip-mine-return:legacy', request='GetFixtureRewardRequest';
const pruning={prefix:homePrefix,orderIds:['live-order'],spaceStamp:'board-a',rewardStamp:'reward-b'};
let serial=0;
const record=(details,flags={})=>({id:'fixture-'+(++serial),details,...flags});
const keys={
  // 键名不一定携带新前缀。有效 pending 仍按原来的记录顺序选第一笔。
  'legacy-z-first':record({scope:pendingScope}),
  'legacy-a-second':record({scope:pendingScope},{confirmed:false}),
  'legacy-expired':record({scope:pendingScope},{expired:true}),
  'legacy-confirmed':record({scope:pendingScope},{confirmed:true}),
  'unrelated':record({scope:'other'},{confirmed:false}),
  'worldOnline:1:2:3:1':record({stage:1},{expired:true}),
  'worldOnline:1:2:3:2':record({stage:2},{confirmed:true}),
  'worldOnline:1:2:4:1':record({stage:1}),
  'guild-title:legacy':record({day:1}),
  'guild-title:string':record({guildId:'131',day:2}),
  'guild-title:number':record({guildId:131,day:3}),
  'guild-ship:legacy-board':record({shipId:'99',scope:'board:11'},{expired:true}),
  'tactic-z':record({kind:'ultraTactics',scope:tacticsScope,phase:'prepared'},{confirmed:true}),
  'tactic-pending':record({kind:'ultraTactics',scope:tacticsScope,phase:'prepared'}),
  'tactic-a':record({kind:'ultraTactics',scope:tacticsScope,phase:'saved'},{confirmed:true}),
  'other-scope-tactic':record({kind:'ultraTactics',scope:formationScope,phase:'saved'},{confirmed:true}),
  'tactic-old-no-kind':record({scope:tacticsScope,phase:'restored',completed:true},{confirmed:true}),
  'formation-z':record({kind:'ultraFormation',scope:formationScope,phase:'saved'},{confirmed:true}),
  'formation-a':record({kind:'ultraFormation',scope:formationScope,phase:'restored'},{confirmed:true}),
  ['cityWar:'+world+':1']:record({},{confirmed:true}),
  ['treasure:'+world+':99:2']:record({}),
  'unclassified-fleet-pending':record({buildingId:'3远征船'}),
  'legacy-field-occupying':record({kind:'resourceFieldUpgrade',fleetId:'4远征船',phase:'occupying'},{expired:true}),
  ['chip-mine:'+world+':fixture']:record({kind:'chipMine',buildingId:'5远征船',active:true},{confirmed:true}),
  ['cityWar:999999:5']:record({},{confirmed:true}),
  [batchKey]:record({kind:'worldBossBatch',buildingIds:['1远征船','2远征船']}),
  'league-collect:old-name':record({}, {expired:true}),
  'legacy-reward-request':record({request}),
  'league-collect:completed':record({request}, {confirmed:true}),
  'legacy-return-replacement':record({returnKey}),
  'pending-actor-legacy':record({worldId:world,playerId:'91'}),
  'actor-other-type':record({worldId:Number(world),playerId:'91'}),
  'actor-confirmed':record({worldId:world,playerId:'91'}, {confirmed:1}),
  'fixture-exact-key':record({}, {expired:true}),
  'legacy-activity-scope':record({scope:pendingScope+':first'}),
  'scope-must-end-here':record({scope:pendingScope+'0:first'}),
  [homePrefix+'z-board']:record({expected:{spaceRecovery:{after:'board-a'}}}, {confirmed:true}),
  [homePrefix+'y-order-legacy']:record({expected:{order:'live-order',retained:[]}}, {confirmed:true}),
  [homePrefix+'x-expired']:record({expected:{order:'live-order',retained:[],spaceRecovery:{after:'board-a'}}}, {expired:true}),
  [homePrefix+'w-unconfirmed']:record({expected:{spaceRecovery:{unchanged:'read-me'},order:'live-order',retained:[]}}),
  [homePrefix+'v-old-board']:record({expected:{spaceRecovery:{after:'board-old'}}}, {confirmed:true}),
  [homePrefix+'u-old-order']:record({expected:{order:'old-order',retained:[]}}, {confirmed:true}),
  [homePrefix+'b-reward']:record({expected:{rewardSpace:{after:'reward-b'}}}, {confirmed:true}),
  [homePrefix+'a-order-closed']:record({expected:{order:'live-order',kind:'submitOrders'}}, {confirmed:true}),
  ['homeland:'+world+':92:other']:record({expected:{spaceRecovery:{after:'board-a'}}}, {confirmed:true}),
};
const entries=Object.entries(keys);
const state={version:1,accounts:{fixture:{day:'2026-12-06',counters:{},confirmed:{},pending:{},keys}}};
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'cw-usage-scoped-'));
const jsonFile=path.join(folder,'legacy.json');
fs.writeFileSync(jsonFile,JSON.stringify(state));
const legacy=createUsageLedger('fixture',{file:jsonFile,now});
const ordered=(ledger,selection,filter)=>assert.deepEqual(Object.entries(ledger.keyRecords(selection)),entries.filter(filter));

function compare(ledger) {
  ordered(ledger,{details:{scope:pendingScope},pendingOnly:true},
    ([,r])=>!r.confirmed&&!r.expired&&r.details.scope===pendingScope);
  ordered(ledger,{prefixes:['worldOnline:1:2:3:'],unconfirmedOnly:true},
    ([k,r])=>k.startsWith('worldOnline:1:2:3:')&&!r.confirmed);
  ordered(ledger,{prefixes:['guild-title:'],unconfirmedOnly:true,details:{guildId:'131'}},
    ([k,r])=>k.startsWith('guild-title:')&&!r.confirmed&&r.details.guildId==='131');
  ordered(ledger,{prefixes:['guild-ship:'],unconfirmedOnly:true},([k,r])=>k.startsWith('guild-ship:')&&!r.confirmed);
  ordered(ledger,{details:{scope:tacticsScope,phase:'restored'},confirmedOnly:true},
    ([,r])=>r.confirmed&&r.details.scope===tacticsScope&&r.details.phase==='restored');
  ordered(ledger,{scopePrefix:pendingScope+':',unconfirmedOnly:true},
    ([,r])=>!r.confirmed&&r.details.scope?.startsWith(pendingScope+':'));
  ordered(ledger,{scopes:[pendingScope,tacticsScope],names:['fixture-exact-key']},
    ([k,r])=>[pendingScope,tacticsScope].includes(r.details.scope)||k==='fixture-exact-key');
  ordered(ledger,{prefixes:['league-collect:'],requests:[request],unconfirmedOnly:true},
    ([k,r])=>!r.confirmed&&(k.startsWith('league-collect:')||r.details.request===request));
  ordered(ledger,{details:{request},unconfirmedOnly:true},([,r])=>!r.confirmed&&r.details.request===request);
  ordered(ledger,{details:{worldId:world,playerId:'91'},unconfirmedOnly:true},
    ([,r])=>!r.confirmed&&r.details.worldId===world&&r.details.playerId==='91');
  ordered(ledger,{details:{returnKey}},([,r])=>r.details.returnKey===returnKey);
  const continuationNames = selection => Object.keys(ledger.keyRecords({homelandContinuation:selection}));
  assert.deepEqual(continuationNames(pruning),['z-board','y-order-legacy','w-unconfirmed','b-reward','a-order-closed'].map(k=>homePrefix+k));
  assert.deepEqual(continuationNames({...pruning,orderIds:[],rewardStamp:undefined}),
    ['z-board','w-unconfirmed'].map(k=>homePrefix+k));
  ledger.withReadView(view=>{
    assert(view.hasKey('fixture-exact-key'),'防重精确查命中归档键');
    assert(!view.hasKey('anything-other'));
    assert.deepEqual(view.pendingCounters(),{});
  });
  assert.equal(ultraTacticsJournal(ledger,tacticsScope)[0],'tactic-a');
  assert.equal(ultraFormationJournal(ledger,formationScope)[0],'formation-z');
  const fleets=['1远征船','2远征船','3远征船','4远征船','5远征船'];
  const scoped=readFleetPlanRecords(ledger,world,fleets,{names:[batchKey]});
  assert.deepEqual(scoped[batchKey],keys[batchKey]);
  for(const id of fleets)for(const ignoreConfirmedMining of [false,true]) {
    assert.equal(fleetRecordReason(scoped,id,world,{ignoreConfirmedMining}),
      fleetRecordReason(keys,id,world,{ignoreConfirmedMining}),id);
  }
}
compare(legacy);
for(const journalMode of ['delete','wal']){
  const file=path.join(folder,journalMode+'.json'), dbFile=sqliteLedgerPath(file);
  fs.writeFileSync(file,JSON.stringify(state));
  prepareUsageLedgerSQLite(file,{journalMode});
  activateUsageLedgerSQLite(file);
  const writable=connectUsageSQLite(dbFile);
  try {
    assert(usageScopeKeyIndexReady(writable),'新库直接有 scope 索引');
    assert(usagePlanningKeyIndexesReady(writable),'新库直接有规划索引');
    writable.exec('DROP INDEX ledger_key_account_scope');
    writable.exec(['ledger_key_unconfirmed_name','ledger_key_unconfirmed_request','ledger_key_unconfirmed_actor',
      'ledger_key_return_link','ledger_key_homeland_order','ledger_key_homeland_space','ledger_key_homeland_reward']
      .map(name=>'DROP INDEX '+name).join(';'));
  } finally { writable.close(); }
  const reader=connectUsageSQLite(dbFile,{readOnly:true});
  const ledger=createUsageLedger('fixture',{file,now});
  try {
    compare(ledger);
    assert.equal(usageScopeKeyIndexReady(reader),false,'旧库只读时不迁移');
    assert.equal(usagePlanningKeyIndexesReady(reader),false,'旧库无规划索引也能按原规则读取');
    const release=registerSQLiteWriter(dbFile,'usage');
    try { await writeSQLite(dbFile,'usage-scope-index'); }
    finally { await release(); }
    assert(usageScopeKeyIndexReady(reader));
    assert(usagePlanningKeyIndexesReady(reader));
    assert.equal(reader.prepare('PRAGMA journal_mode').get().journal_mode,journalMode);
    const plan=reader.prepare("EXPLAIN QUERY PLAN SELECT name,payload FROM ledger_key WHERE account=? AND json_extract(payload, '$.details.scope') IN (?) ORDER BY rowid")
      .all('fixture',pendingScope);
    assert(plan.some(row=>row.detail.includes('ledger_key_account_scope')));
    compare(ledger);
  } finally {
    reader.close();
    closeSQLiteUsageStorage(file);
  }
}
console.log('账本定向读取通过：旧 JSON、无索引旧 SQLite、DELETE/WAL 单写补索引、家园续接、原顺序、防重和舰队兼容');
