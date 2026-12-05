// 活动排行榜只读查询；请求白名单不包含领奖、挑战或购买。
import {rewardData} from './missing-rewards.mjs';
import {exactAutomationId,automationWireId} from './automation-policy.mjs';
import { militaryScoreTiers } from './seasonal-activities.mjs';
import { merchantActivityWindow } from './activity-directory.mjs';
const now=client=>Math.floor((Date.now()+(client.serverClockOffsetMs||0))/1000);
export function openRankWindows(client){
 const windows=client.openRankActivity?.activityTime;
 return Array.isArray(windows)?windows.filter(row=>Number.isSafeInteger(row.type)&&row.startTime<=now(client)&&now(client)<row.endTime):[];
}
const definitions=[
 {key:'pirate',label:'剿匪榜',module:'冲榜活动',kind:'open',type:3,scoreLabel:'积分'},
 {key:'war',label:'杀敌榜',module:'冲榜活动',kind:'open',type:4,scoreLabel:'积分'},
 {key:'orders',label:'订单榜',module:'冲榜活动',kind:'open',type:1,scoreLabel:'积分'},
 {key:'stages',label:'闯关榜',module:'冲榜活动',kind:'open',type:2,scoreLabel:'关卡'},
 {key:'week-cross',label:'军备竞赛',module:'周活动',kind:'cross',scoreLabel:'积分'},
 {key:'world-boss',label:'世界Boss个人榜',module:'世界',kind:'boss',scoreLabel:'伤害'},
 {key:'league',label:'积分赛',module:'跨服积分赛',kind:'league',scoreLabel:'积分'},
 {key:'merchant',label:'海商王个人利润榜',module:'海商王',kind:'merchant',scoreLabel:'累计利润'},
];
export function activityRankCatalog(client,config,player){
 const unlocked=module=>{const level=config?.tables?.ModuleOpenCfg?.data?.find(r=>r.moduleId===module)?.playerLevel;return Number.isSafeInteger(level)&&player?.level>=level;};
 const active=new Set(openRankWindows(client).map(row=>row.type));
 const merchant=merchantActivityWindow(client,now(client),unlocked('海商王'));
 const result=definitions.filter(d=>unlocked(d.module)&&(d.kind!=='open'||active.has(d.type)) &&
  (d.kind!=='merchant'||merchant.status==='进行中'&&merchant.event?.period)).map(d=>({...d}));
 for(const event of client.festivals??[]){
  const id=exactAutomationId(event.activityId);if(!id||!(event.startTime<=now(client)&&now(client)<event.endTime))continue;
  for(const [subType,type,label]of [[27,6,'走江踏浪榜'],[28,7,'龙王罗盘榜']]){
   const sub=event.subActivity?.find(s=>s.subActivityType===subType);if(!sub||(sub.openTime&&now(client)<sub.openTime)||(sub.closeTime&&now(client)>=sub.closeTime))continue;
   result.push({key:'activity:'+id+':'+type,label:(event.type?event.type.replace(/活动$/,'')+' · ':'')+label,kind:'festival',activityId:id,type,scoreLabel:'积分'});
  }
 }
 return result;
}
export async function readActivityRanking(client,config,player,key,page=1,{timeout,beforeSend}={}){
 if(!Number.isSafeInteger(page)||page<1||page>200)throw Error('排行榜页码无效');
 const tab=activityRankCatalog(client,config,player).find(t=>t.key===key);if(!tab)throw Error('该排行榜当前未开放或暂不支持');
 const request = (name, body = {}) => client.request(name+'Request', body, name+'Response', timeout, { beforeSend });
 const ask = (name, body) => request(name, body).then(rewardData);
 const output={key,label:tab.label,scoreLabel:tab.scoreLabel,page,totalPages:1,rows:[],mine:null,reason:'',checkedAt:now(client)};
 let list,mine,scoreKey;
 if(tab.kind==='open'){
  // 当前客户端只显示Info返回的首屏。真实服务器未响应独立分页请求，不提供不可用的翻页。
  if(page!==1)throw Error('冲榜暂只支持首屏及本人名次');
  const state=await ask('OpenRankInfo',{type:tab.type});
  if(!Number.isSafeInteger(state.endTime)||state.endTime<=now(client))return {...output,reason:'当前冲榜活动未开放或已结束'};
  const board=state.leaderBoard;
  if(!board)throw Error('服务器未返回排行榜');list=board.item;mine=board.myItem;scoreKey='value';output.endTime=state.endTime;
  if(board.totalPage>1)output.reason='仅展示当前返回的前 '+(board.item?.length??0)+' 名及本人名次；后续分页暂不可用。';
 }else if(tab.kind==='merchant'){
  if(page!==1)throw Error('海商王个人利润榜暂只支持首屏及本人名次');
  const {event}=merchantActivityWindow(client,now(client),true), epoch=client.connectionEpoch;
  const state=await ask('TradeRank',{page:1});
  const current=merchantActivityWindow(client,now(client),true);
  if(client.connectionEpoch!==epoch||current.status!=='进行中'||event.period!==current.event?.period||event.startTime!==current.event?.startTime)
   throw Error('海商王期次或连接已变化，请刷新后重试');
  list=state.item;mine=state.myItem;scoreKey='score';
  output.checkedAt=now(client);
  if(state.totalPage>1)output.reason='仅展示榜单首屏及本人名次';
 }else if(tab.kind==='boss'){
  const info=(await ask('WorldBossInfo')).info;if(!info?.bossId)return {...output,reason:'当前没有开放的世界Boss'};
  if(page!==1)throw Error('世界Boss榜单没有分页');
  const state=await ask('WorldBossPlayerRank');list=state.rankList;mine=state.myRank;scoreKey='damage';
 }else if(tab.kind==='league'){
  const state=await ask('LeagueRank',{page});list=state.items;scoreKey='score';output.totalPages=Math.max(1,state.maxPage||1);
 }else if(tab.kind==='cross'){
  if(page!==1)throw Error('军备竞赛榜单没有分页');
  const raw=await request('CrossRankInfo');
  const positiveValue=value=>Number.isSafeInteger(value)&&value>0?value:null;
  const subjectId=positiveValue(raw?.subjectId),roomLevel=positiveValue(raw?.roomLevel),endTime=positiveValue(raw?.settleTime);
  const subjectName=config?.tables?.CrossRankSubjectCfg?.data?.find(row=>row.subjectId===subjectId)?.name;
  Object.assign(output,{subjectId,subjectName:subjectName||null,roomLevel,endTime,checkedAt:now(client)});
  if(raw?.grouping===true)return {...output,status:'grouping',reason:'军备竞赛正在分组，榜单尚未就绪'};
  if(endTime!==null&&endTime<=output.checkedAt)return {...output,status:'settled',reason:'本场军备竞赛已结算，等待下一场榜单'};
  if(raw?.grouping!==false||!subjectId||!roomLevel||!endTime||!Array.isArray(raw.rankList))return {...output,status:'unavailable',reason:'军备竞赛状态尚未完整返回'};
  const own=exactAutomationId(player.playerId);
  output.status='active';
  output.rows=raw.rankList.map(item=>{
   const playerId=exactAutomationId(item.playerId),value=item.score;
   const exact=exactAutomationId(value);
   const score=exact ? Number.isSafeInteger(Number(exact)) ? Number(exact) : exact
    : value===0||value==='0'||value?.low===0&&value.high===0 ? 0 : null;
   return {rank:positiveValue(item.rank),name:item.nickname||'未返回名称',playerId,score,power:null,own:!!own&&playerId===own};
  }).sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity));
  const ownRows=output.rows.filter(row=>row.own);
  output.mine=ownRows.length===1?ownRows[0]:null;
  const currentScore = output.mine?.score == null ? null : BigInt(output.mine.score);
  output.goals = militaryScoreTiers(config, subjectId, roomLevel).map(({ needScore }, index) => ({
    tier: index + 1, score: needScore, met: currentScore === null ? null : currentScore >= BigInt(needScore),
  }));
  if(!output.rows.length)output.reason='当前榜单暂无玩家记录';
  else if(ownRows.length>1)output.reason='服务器返回多条本人记录，暂不能确认名次和积分';
  return output;
 }else{
  const state=await ask('ActivityRank',{activityId:automationWireId(tab.activityId),type:tab.type,page});list=state.item;mine=state.myItem;scoreKey='score';output.totalPages=Math.max(1,state.totalPage||1);
 }
 if(!Array.isArray(list))throw Error('排行榜列表未完整返回');
 const own=exactAutomationId(player.playerId),row=item=>({rank:Number.isSafeInteger(item.rank)?item.rank:null,name:item.nickname||'未返回名称',playerId:exactAutomationId(item.playerId),score:Number.isSafeInteger(item[scoreKey])?item[scoreKey]:null,power:Number.isSafeInteger(item.power)?item.power:null,own:!!own&&exactAutomationId(item.playerId)===own});
 output.rows=list.filter(Boolean).map(row);
 if(tab.kind==='merchant'){
  output.rows.sort((a,b)=>(a.rank>0?a.rank:Infinity)-(b.rank>0?b.rank:Infinity));
  const ownRows=output.rows.filter(r=>r.own), returnedMine=mine&&row(mine);
  output.mine=returnedMine?.own?returnedMine:ownRows.length===1?ownRows[0]:null;
 }else output.mine=mine?row(mine):output.rows.find(r=>r.own)??null;
 if(!output.rows.length)output.reason='当前榜单暂无玩家记录';
 return output;
}
