import './offline-test-guard.mjs';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cw-season-expedition-'));
process.env.CW_DATA_DIR=directory;
process.env.CW_CONFIG_PACK=path.join(directory,'config.json');
const roster=Array.from({length:10},(_,index)=>'英雄'+(index+1));
const rows={
  FreeTeamParamCfg:[{createPower:20,applyPower:3,topLessPower:1000,topLessNum:40,time:4}],
  ModuleOpenCfg:[{moduleId:'远征',playerLevel:30}],
  HeroCfg:roster.map(hero=>({id:hero,name:hero,qualityIndex:3})),
  ExpeditionRaidCfg:[1,2,3].map(tier=>({raidId:tier*1000+1,dungeonName:'验证远征{0}',dungeonParam:String(tier),unlockLv:1,heroCount:10,oraRequir:[1,1]})),
  ExpeditionStageCfg:[1,2,3].flatMap(tier=>[1,2,3].map(index=>({raidId:tier*1000+1,stageId:tier*100+index}))),
  ExpeditionBuffsCfg:[{buffId:2001,buffName:'英雄生命',maxLayer:5},{buffId:2002,buffName:'英雄攻击',maxLayer:5}],
  ExpeditionBattlePassCfg:[{rwdId:1,reqScore:1,freeReward:[['金币',5]],payReward:[]}],
};
fs.writeFileSync(process.env.CW_CONFIG_PACK,JSON.stringify(Object.entries(rows).map(([name,data],index)=>[index,name,{data}])));
const {saveStore}=await import('../src/accounts.mjs');
const {createAccountOwnership,GUEST_OWNER}=await import('../src/account-ownership.mjs');
const {defaultSettings,saveAutomationSettings,createUsageLedger,beijingDay}=await import('../src/automation-settings.mjs');
const {prepareUsageLedgerSQLite,activateUsageLedgerSQLite}=await import('../src/usage-ledger-migration.mjs');
const {automationWireId}=await import('../src/automation-policy.mjs');
const {loadProtocol}=await import('../src/proto.mjs');
const {createConsole}=await import('../src/server.mjs');
const protocol=loadProtocol(), account='season-expedition-fixture', world='2002001001', role='9007199254740993';
const other='9007199254740997', otherTeam='9007199254741003', newTeam='9007199254741011';
const now=Math.floor(Date.now()/1000), endTime=now+7200;
const serving=process.argv.includes('--serve');
const seat=(start)=>({presetId:1,petUid:'0',heroPositions:roster.slice(start,start+5).map((heroId,index)=>({heroId,pos:{x:index,y:1}}))});
const main=seat(0), backup=seat(5);
const settings=defaultSettings();
Object.assign(settings.resources,{allowDiamonds:true,diamondDailyLimit:1000});
settings.lineups.presets=[{id:'main-team',name:'离线主力',formation:main},{id:'backup-team',name:'离线后备',formation:backup}];
if(serving)Object.assign(settings.expedition,{enabled:true,sweep:true,heroIds:[...roster]});
saveStore({activeId:account,accounts:[{id:account,label:'组队和远征离线夹具',url:'ws://127.0.0.1:1',login:{},automation:{enabled:false,paused:false}}]});
createAccountOwnership(directory).bindLegacy(account,GUEST_OWNER);
saveAutomationSettings(account,settings,{revision:0});

let previousAsk;
if (!serving) {
  const previous=Date.now()-86400000, day=beijingDay(previous), key='guildAidAsk:'+world+':'+role+':'+day+':0';
  const ledger=createUsageLedger(account,{now:()=>previous});
  const ticket=ledger.reserve({guildAidAsks:1},{},{},{uniqueKey:key,details:{kind:'guildAidAsk',worldId:world,playerId:role,day}});
  previousAsk={key,id:ticket.id};
  const file=path.join(directory,'automation-usage.json');
  prepareUsageLedgerSQLite(file);
  activateUsageLedgerSQLite(file);
}

const member=(playerId,name)=>({playerId:automationWireId(playerId),name,topPower:300,isVice:false});
const externalTeam={teamId:automationWireId(otherTeam),teamSpec:{name:'海风战队',announcement:'欢迎',approvalRequired:true},
  memberCount:1,maxMemberCount:50,power:1000,creator:member(other,'队长'),members:[member(other,'队长')]};
const state={ruby:1500,team:null,ended:false,season:10,teamPrompt:null,stage:0,buffs:[],choices:[2001,2002],formation:main,expeditionReads:0,
  raidId:1001,expeditionEndTime:endTime,passedRaid:[],
  health:roster.map(heroId=>({heroId,hp:1000})),writes:[]};
if(serving)Object.assign(state,{raidId:0,expeditionEndTime:0,passedRaid:[2001,1001],choices:[]});
let readGate;
const client=Object.assign(new EventEmitter(),{protocol,connected:true,connectionEpoch:1,serverClockOffsetMs:0,
  stop(){this.connected=false;},snapshot(){return {state:'READY'};},
  async request(name,body,reply,timeout,{beforeSend}={}){
    if(beforeSend)assert.equal(beforeSend(),true);
    switch(name){
    case 'MatchMakingTeamsRequest':
      if(state.ended)throw Object.assign(Error('server prompt: prompt=86'),{prompt:{prompt:86}});
      return {myTeamId:state.team?.teamId??0,targetSeason:state.season,teams:[externalTeam,...(state.team?[state.team]:[])]};
    case 'MatchMakingMyTeamRequest':return state.team;
    case 'MatchMakingApplicantsRequest':return {applicants:[member(other,'试航者')]};
    case 'MatchMakingApplyRequest':
      state.writes.push(name);
      if (state.teamPrompt) {
        const {code,team,season} = state.teamPrompt;
        state.team=team;
        state.season=season??10;
        throw Object.assign(Error('server prompt: prompt='+code),{prompt:{prompt:code},request:name});
      }
      return {joined:false};
    case 'SeasonRankInfoRequest':return {endTime};
    case 'UniteWorldsPlanRequest':return {executeTs:endTime,worldIds:[world]};
    case 'AllResourceRequest':return {list:[{res:4,amount:state.ruby}]};
    case 'ExpeditionInfoRequest':
      state.expeditionReads++;
      await readGate?.();
      return {raidId:state.raidId,endTime:state.expeditionEndTime,passedStage:state.stage,passedRaid:state.passedRaid,
        formation:state.formation,hero:state.health,buff:state.buffs,stageBuff:state.choices};
    case 'AllHeroRequest':return {heroes:roster.map(heroId=>({heroId,level:30,star:5,power:1000,
      attributes:[{attr:protocol.BattleAttr.attri_healthPoint,value:1000}]}))};
    case 'OnWaterRequest':
      if(!state.expeditionDocks)throw Error('隔离夹具尚未同步远征舰队');
      return {building:state.expeditionDocks};
    case 'BattlePassRequest':return {endTime,score:0,got:[],activePay:false};
    case 'ExpeditionChallengeRequest':
      state.writes.push(name);
      assert.equal(body.stageId,state.stage?state.stage+1:101);
      state.stage=body.stageId;
      if (state.stage===101)state.health[0].hp=0;
      return {raidId:1001,stageId:state.stage};
    default:throw Error('夹具未声明读取 '+name);
    }
  },
  async sendWatch(name,body,{beforeSend}){
    assert.equal(beforeSend(),true);state.writes.push(name);
    if(name==='MatchMakingCreateTeamRequest'){
      state.ruby-=500;
      state.team={...externalTeam,teamId:automationWireId(newTeam),teamSpec:body.teamSpec,
        creator:member(role,'验收角色'),members:[member(role,'验收角色')],count:1};
    } else if(name==='MatchMakingQuitRequest'&&state.teamPrompt?.code===84){
      state.team=null;
      throw Object.assign(Error('server prompt: prompt=84'),{prompt:{prompt:84},request:name});
    } else if(name==='ExpeditionChooseBuffRequest'){
      state.buffs=[{buffId:body.buffId,num:1}];state.choices=[];
    } else if(name==='ExpeditionSaveFormationRequest'){
      assert.deepEqual(body.formation.heroPositions,backup.heroPositions);
      state.formation=body.formation;
    } else throw Error('夹具未声明写入 '+name);
  },
});
const app=createConsole({port:0,resourceSync:async()=>null,giftCodeFetch:async()=>{throw Error('离线');},captureRecovery:{inspect:()=>({pending:false})}});
const root=await app.listen();
const api=async (route,body)=>{
  const response=await fetch(root+route,{...(body&&{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});
  return {status:response.status,data:await response.json()};
};
await api('/api/settings');
const session=app.sessions.get(account);
Object.assign(session,{client,player:{worldId:world,playerId:role,level:50,nickname:'验收角色',power:300},paused:false});

if(serving) {
  state.team={...externalTeam,teamId:automationWireId(newTeam),teamSpec:{name:'离线联合战队',announcement:'本周协作',approvalRequired:true},
    creator:member(role,'验收角色'),members:[member(role,'验收角色')]};
  console.log(JSON.stringify({url:root,pid:process.pid}));
} else try {
  const workbenchUi=fs.readFileSync(new URL('../src/ui/expedition-workbench.js',import.meta.url),'utf8');
  const nodes={'tab-stages':{classList:{contains:()=>false}},'expedition-work-status':{},
    'expedition-work-content':{dataset:{},childElementCount:0},'expedition-work-refresh':{}};
  const requested=[];
  const ui=vm.createContext({current:'low',snapshot:{connected:true,roleLevel:29},
    $:id=>nodes[id],clear:()=>{},call:route=>{requested.push(route);return new Promise(()=>{});}});
  vm.runInContext(workbenchUi.slice(0,workbenchUi.indexOf('function renderExpeditionWorkbench')),ui);
  vm.runInContext("setExpeditionAccess('low',30);refreshExpeditionWorkbench(true);",ui);
  assert.equal(nodes['expedition-work-refresh'].disabled,true);
  assert.equal(nodes['expedition-work-status'].textContent,'远征 30 级开放 · 当前 29 级');
  assert.deepEqual(requested,[]);
  vm.runInContext("snapshot.roleLevel=30;refreshExpeditionWorkbench(true);refreshExpeditionWorkbench(true);",ui);
  assert.deepEqual(requested,['/api/expedition/workbench']);
  session.player.level=29;
  assert.equal((await api('/api/accounts?view=status')).data.accounts[0].status.roleLevel,29);
  assert.equal((await api('/api/stages')).data.expeditionRequiredLevel,30);
  assert.deepEqual(await api('/api/expedition/workbench'),{status:200,data:{
    locked:true,requiredLevel:30,playerLevel:29,reason:'远征 30 级开放 · 当前 29 级',
  }});
  assert.equal(state.expeditionReads,0);
  assert.deepEqual(state.writes,[]);
  session.player.level=30;
  const opened=await api('/api/expedition/workbench');
  assert.equal(opened.status,200,opened.data.error);
  assert.equal(opened.data.task.running,false);
  assert.equal(state.expeditionReads,1);
  assert.deepEqual(state.writes,[]);
  session.player.level=50;
  console.log('通过：29 级工作台正常显示未开放且无游戏请求，30 级只读加载');
  const ledger=createUsageLedger(account);
  assert.equal(ledger.archiveGuildAidAsk(previousAsk.key,previousAsk.id,beijingDay(Date.now())),true);
  assert.equal(ledger.keyRecord(previousAsk.key).details.outcome,'unknown');
  assert.equal(ledger.pendingCounters().guildAidAsks??0,0);
  console.log('通过：SQLite 写线程归档昨日未知求助，原纪录继续防重');
  const team=await api('/api/season/view?view=team');
  assert.equal(team.status,200,team.data.error);
  assert.equal(team.data.teams[0].id,otherTeam);
  assert.equal(team.data.deadline,endTime);
  assert.deepEqual(state.writes,[]);
  const control={world,role,season:10};
  const apply={...control,action:'apply',teamId:otherTeam};
  const teamRoute='/api/season/team/action';
  assert.equal((await api(teamRoute,apply)).status,400);
  assert.equal((await api(teamRoute,{confirm:true,...apply})).data.confirmed,true);
  const create={...control,confirm:true,action:'create',name:'验证战队',announcement:'',approvalRequired:true};
  assert.equal((await api(teamRoute,{...create,confirmedRubyCost:499})).status,400);
  const result=await api(teamRoute,{...create,confirmedRubyCost:500});
  assert.equal(result.data.confirmed,true,result.data.error||result.data.message);
  assert.equal(result.data.data.team.id,newTeam);
  assert.equal(state.ruby,1000);
  assert.equal(createUsageLedger(account).confirmedCounters().diamonds,500);
  const debits=(await api('/api/usage-ledger?scope=diamond')).data.events.filter(row=>row.phase==='confirmed');
  assert.equal(debits.length,1);
  assert.equal(debits[0].business.action,'赛季 · 创建战队');
  assert.equal(debits[0].playerId,role);
  assert.deepEqual(debits[0].business.actualCost,{id:'RUBY',count:500});
  assert.equal(debits[0].business.balanceAfter,1000);
  assert.equal((await api(teamRoute,{...create,confirmedRubyCost:500})).status,400);
  assert.match((await api(teamRoute,{...control,confirm:true,action:'approve',teamId:otherTeam,memberId:other})).data.error,/战队已变化/);
  const initialWrites = state.writes.slice();
  const joined = {...externalTeam,memberCount:2,members:[member(other,'队长'),member(role,'验收角色')]};
  for (const fallback of [
    {team:joined,confirmed:true,readTeam:true},
    {team:{...joined,teamId:automationWireId(newTeam)},confirmed:false,readTeam:true},
    {team:joined,season:11,confirmed:false,readTeam:false},
  ]) {
    state.team=null;
    state.season=10;
    state.teamPrompt={...fallback,code:82};
    const result=await api(teamRoute,{confirm:true,...apply});
    assert.equal(result.status,200,result.data.error);
    assert.equal(result.data.confirmed,fallback.confirmed);
    assert.equal(result.data.stateChanged,true);
    assert.equal(!!result.data.data,fallback.readTeam);
    assert.match(result.data.message,/已(回读确认|加入战队)/);
  }
  state.team=null;
  state.season=10;
  state.teamPrompt={code:81,team:null};
  const full=await api(teamRoute,{confirm:true,...apply});
  assert.equal(full.status,400);
  assert.equal(full.data.error,'战队人数已满');
  state.team=joined;
  state.teamPrompt={code:84};
  const leave=await api(teamRoute,{...control,confirm:true,action:'leave',teamId:otherTeam});
  assert.equal(leave.status,200,leave.data.error);
  assert.equal(leave.data.confirmed,false);
  assert.equal(leave.data.stateChanged,true);
  assert.equal(leave.data.data.team,null);
  assert.match(leave.data.message,/尚未加入战队.*重新读取/);
  assert.deepEqual(state.writes.slice(initialWrites.length),[
    'MatchMakingApplyRequest','MatchMakingApplyRequest','MatchMakingApplyRequest','MatchMakingApplyRequest','MatchMakingQuitRequest',
  ]);
  assert.equal(state.ruby,1000);
  state.teamPrompt=null;
  state.ended=true;
  assert.equal((await api('/api/season/view?view=team')).data.status,'本期赛季组队已结束');
  console.log('通过：组队精确 ID、截止、创队扣费回读与 81/82/84 提示及状态冲突复核');

  const view=await api('/api/expedition/workbench');
  assert.equal(view.status,200,view.data.error);
  assert.equal(view.data.presets.length,2);
  const beforeExpedition = state.writes.length;
  assert.deepEqual(initialWrites,['MatchMakingApplyRequest','MatchMakingCreateTeamRequest']);
  const push={world,role,confirm:true,mode:'push',raidId:1001,targetStage:2,presets:['main-team','backup-team'],buffIds:[2002]};
  assert.equal((await api('/api/expedition/workbench/start',push)).data.running,true);
  await session.expeditionWork.job;
  assert.equal(state.stage,102,session.expeditionWork.status);
  assert.deepEqual(state.buffs,[{buffId:2002,num:1}]);
  assert.deepEqual(state.writes.slice(beforeExpedition),['ExpeditionChooseBuffRequest','ExpeditionChallengeRequest','ExpeditionSaveFormationRequest','ExpeditionChallengeRequest']);
  let entered, release;
  const held=new Promise(resolve=>{release=resolve;});
  const enteredRead=new Promise(resolve=>{entered=resolve;});
  readGate=()=>{entered();return held;};
  try {
    assert.equal((await api('/api/expedition/workbench/start',{...push,targetStage:3})).data.running,true);
    await enteredRead;
    const stopped=await api('/api/expedition/workbench/stop',{});
    assert.equal(stopped.data.stopping,true);
  } finally { release(); }
  await session.expeditionWork.job;
  assert.equal(state.writes.length,beforeExpedition+4);
  assert.equal(session.expeditionWork.status,'已暂停手动远征');
  console.log('通过：远征只读工作台、按优先级选增益、阵亡后回读换队、达标停止和手动暂停');

  state.stage=0;state.formation=main;state.choices=[];
  for(const row of state.health)row.hp=700;
  const protectionSettings=structuredClone(settings);
  Object.assign(protectionSettings.expedition,{enabled:true,autoStart:true,targetStage:1,minTeamHpPercent:80,stopOnHeroDeath:true});
  const preview=()=>api('/api/settings/preview',{category:'expedition',settings:protectionSettings});
  const protectedPlan=await preview();
  assert.equal(protectedPlan.status,200,protectedPlan.data.error);
  assert.deepEqual(protectedPlan.data.actions,[]);
  assert.match(protectedPlan.data.blockers?.[0],/70%.*80%/);
  protectionSettings.expedition.minTeamHpPercent=70;
  assert.deepEqual((await preview()).data.actions.map(row=>row.kind),['battle']);
  assert.equal(state.writes.length,beforeExpedition+4);
  const saved=await api('/api/settings');
  saveAutomationSettings(account,protectionSettings,{revision:saved.data.revision});
  await api('/api/settings');
  assert.equal((await api('/api/expedition/workbench/start',{...push,targetStage:3})).data.running,true);
  await session.expeditionWork.job;
  assert.equal(session.expeditionWork.history.length,1);
  assert.match(session.expeditionWork.status,/上阵英雄阵亡（英雄1）/);
  assert.deepEqual(state.writes.slice(beforeExpedition+4),['ExpeditionChallengeRequest']);
  const scope='expedition:'+world+':'+role;
  assert.deepEqual(Object.values(createUsageLedger(account).keyRecords({details:{scope,expeditionDeathStop:1}}))
    .map(row=>[row.confirmed,row.details.heroDeaths]),[[true,['英雄1']]]);
  state.health[0].hp=700;state.formation=backup;
  const blocked=await preview();
  assert.deepEqual(blocked.data.actions,[]);
  assert.match(blocked.data.blockers?.[0],/上阵英雄阵亡/);
  assert.match((await api('/api/expedition/workbench')).data.notes.join(''),/本期远征/);
  console.log('通过：挂机忽略旧目标但保留血线保护，SQLite 保留本期阵亡，工作台不换队继续打');

  Object.assign(state,{raidId:0,expeditionEndTime:0,stage:0,passedRaid:[2001,1001]});
  Object.assign(protectionSettings.expedition,{autoStart:false,sweep:true,heroIds:[...roster]});
  assert.deepEqual((await preview()).data.actions.map(row=>[row.kind,row.label]),[['sweep','扫荡验证远征2']]);
  protectionSettings.expedition.autoStart=true;
  assert.deepEqual((await preview()).data.actions.map(row=>[row.kind,row.label]),[['start','挑战验证远征3 · 开局']]);
  protectionSettings.expedition.heroIds=[];
  const noRoster=(await preview()).data;
  assert.deepEqual(noRoster.actions,[]);
  assert.match(noRoster.notes.join(''),/游戏推荐英雄待同步/);
  state.expeditionDocks=[1,2].map(i=>({buildingId:i+'远征船',level:1,
    fleet:{formation:{presetId:1,petUid:0,heroPositions:roster.slice((i-1)*5,i*5)
      .map((heroId,x)=>({heroId,pos:{x,y:0}}))}}}));
  assert.deepEqual((await preview()).data.actions.map(row=>[row.kind,row.label]),
    [['start','挑战验证远征3 · 开局（游戏推荐英雄）']]);
  assert.equal(state.writes.length,beforeExpedition+5);
  console.log('通过：预览选最高已通关扫荡或下一档挑战，推荐未同步不扫荡，双队十人同步后只读列出开局');
} finally { await app.close(); }
