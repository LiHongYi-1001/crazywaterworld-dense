import './offline-test-guard.mjs';
import assert from 'node:assert/strict';
import { loadProtocol } from '../src/proto.mjs';
import { automationWireId, exactAutomationId } from '../src/automation-policy.mjs';
import { readWorldBossReportList, readWorldBossReportDetail, worldBossReportRequests } from '../src/world-boss-reports.mjs';

const protocol=loadProtocol(), wire=(type,body)=>protocol[type].decode(protocol[type].encode(body).finish());
const main='9007199254740993', replay='9007199254741001', petUid='9007199254741011';
const player={playerId:'101',worldId:'31'}, now=1796566438;
const table=data=>({data}), config={tables:{
  WorldBossCfg:table([{bossId:4,actName:'鳌蟹实验室'}]),
  PetBreedCfg:table([{petId:'test-shark',spId:2,quality:'ORANGE'},{petId:'test-crab',spId:3,quality:'ORANGE'}]),
  PetSpeciesCfg:table([{spId:2,name:'铁炮鲨鱼'},{spId:3,name:'装甲鳌蟹'}]),
}};
const boss={uid:automationWireId(main),type:5,createTime:now,worldBoss:{bossId:4,damage:13879165}};
const wrongType={uid:77,type:11,createTime:now,worldBoss:{bossId:4,damage:1000}};
const teamPet={uid:automationWireId(petUid),petId:'test-shark',level:1,star:2};
const right={uid:12,petId:'test-crab',level:20,star:1};

function fixture({ mode = '' } = {}) {
  const calls=[];
  let current=true;
  const client={protocol,connectionEpoch:1,request:async(name,body,response)=>{
    assert(worldBossReportRequests.has(name),'只允许战报读取');
    calls.push([name,body]);
    if (name === 'CampaignReportsRequest') {
      const list=body.pageNo===0?[boss,...Array(9).fill(wrongType)]:body.pageNo===3?[{...boss,uid:75}]:Array(10).fill(wrongType);
      return wire(response,{total:31,reports:list});
    }
    if (name === 'CampaignReportDetailRequest') {
      assert.equal(exactAutomationId(body.campaignId),main);
      if (mode==='stale') current=false;
      return wire(response,{battles:[{replayId:mode==='missing'?0:automationWireId(replay)}]});
    }
    assert.equal(name,'BattleReportRequest');
    assert.equal(exactAutomationId(body.reportId),replay);
    const member={heroId:'夹具英雄',level:1,star:0};
    return wire(response,{createTime:now,initialData:{
      battleType:mode==='wrong-replay'?protocol.BattleType.BT_ARENA:protocol.BattleType.BT_WORLD_BOSS,
      leftTeam:{members:[member],...(mode==='no-pet'?{}:{pet:teamPet})},
      rightTeams:[{members:[member],pet:right}],
    }});
  }};
  const active=()=>current;
  return { client,calls,active,
    list:page=>readWorldBossReportList(client,config,player,{page,active}),
    detail:(id=main,battle)=>readWorldBossReportDetail(client,config,player,{id,battle,active}) };
}

{
  const f=fixture(), first=await f.list('0');
  assert.deepEqual(first,{page:0,hasNext:true,reports:[{id:main,time:now,bossId:4,name:'鳌蟹实验室',damage:'13879165'}]});
  assert.deepEqual(f.calls.map(([name,data])=>[name,data.pageNo]),[0,1,2].map(pageNo=>['CampaignReportsRequest',pageNo]));
  const end=await f.list('1');
  assert.equal(end.hasNext,false);assert.deepEqual(end.reports.map(r=>r.id),['75']);
  assert.equal(f.calls.length,4);
}
{
  const f=fixture();await f.list();
  const d=await f.detail();
  assert.equal(d.evidence,'replay');assert.equal(d.pet.uid,petUid);
  assert.equal(d.pet.speciesName,'铁炮鲨鱼');assert.equal(d.pet.star,2);assert.equal(d.pet.level,1);
  assert.deepEqual(f.calls.slice(-2).map(([name])=>name),['CampaignReportDetailRequest','BattleReportRequest']);
}
{
  const f=fixture(), other=fixture();
  await assert.rejects(f.detail(),/列表选择/);
  await f.list();
  await assert.rejects(f.detail('77'),/列表选择/);
  await assert.rejects(other.detail(),/列表选择/);
  await assert.rejects(readWorldBossReportDetail(f.client,config,{...player,playerId:'200'},{id:main,active:f.active}),/列表选择/);
  await f.list();f.client.connectionEpoch++;
  await assert.rejects(f.detail(),/列表选择/);
  assert.equal(f.calls.filter(([name])=>name==='CampaignReportDetailRequest').length,0);
}
for(const [mode,expected] of [['no-pet','none'],['wrong-replay','unknown'],['missing','unknown']]){
  const f=fixture({mode});await f.list();
  const d=await f.detail();
  assert.equal(d.pet,null);
  assert.equal(d.evidence,expected);
  if (mode==='missing') assert(!f.calls.some(([n])=>n==='BattleReportRequest'));
}
{
  const f=fixture({mode:'stale'});await f.list();
  await assert.rejects(f.detail(),/连接已变化/);
  assert(!f.calls.some(([n])=>n==='BattleReportRequest'));
  await assert.rejects(f.list('-1'),/页码无效/);
  await assert.rejects(f.detail('09'),/有效/);
}
console.log('世界 Boss 战报明细专项通过：按需分页、篡改与跨账号拦截、原生回放的精确 UID、未带海兽和回放缺失区分、换连接后中止。');
