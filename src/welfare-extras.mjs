import { limitOrUnlimited } from './configured-limits.mjs';
import {catcherWindow} from './catcher-auto.mjs';
import {activityTaskEnabled,festivalTaskExpired} from './activity-automation.mjs';
import {readWelfareProgression,welfareProgressionMatched} from './welfare-progression.mjs';
import {claimGrowthFreePack,growthFreePreview} from './growth-free-packs.mjs';
import {weekChipTierKey} from './week-chip.mjs';
import {read,table,clock,dayOf,natural,positive,digest,waiting,itemBalance,hasReward,moduleOpen} from './activity-actions.mjs';
import {exactAutomationId} from './automation-policy.mjs';
import {snapWindow} from './snap-auto.mjs';
export function seasonCardSelection(config,player,state){
 if(!state?.isPaid)return{ready:false,reason:'尚未购买赛季卡'};if(state.gotDaily)return{ready:false,reason:'今日赛季卡已领取'};
 const groups=table(config,'SeasonCardCfg')[0]?.choiceLibs,chosen=state.customId,season=Math.floor(Number(exactAutomationId(player.worldId))/1e6)%1000;
 if(!Array.isArray(groups)||!groups.length||!Array.isArray(chosen)||chosen.length!==groups.length||new Set(chosen).size!==chosen.length)return{ready:false,reason:'赛季卡自选奖励未选满或重复，请在游戏内选择；不会代选'};
 const all=table(config,'SeasonCardChoiceCfg'),available=all.filter(r=>r.season<=season),rows=available.filter(r=>r.season===Math.max(0,...available.filter(v=>v.libId===r.libId).map(v=>v.season))),libs=chosen.map(id=>rows.find(r=>r.rwdId===id)?.libId),used=new Set();
 for(const group of groups){const index=libs.findIndex((lib,i)=>!used.has(i)&&group.includes(lib));if(index<0)return{ready:false,reason:'赛季卡选择未覆盖当前赛季的每个奖励组，请在游戏内核对'};used.add(index);}
 return{ready:true};
}
async function snapPass(client,config){
 const event=snapWindow(client);if(!event)return{notes:['水世界牌战令活动未开放']};
 const state=await read(client,'BattlePass',{type:7});if(!positive(state.endTime)||state.endTime<=clock(client)||!natural(state.score)||!Array.isArray(state.got))return{notes:['水世界牌战令进度未确认']};
 const tiers=table(config,'CardGameBattlePassCfg');if(!tiers.length)return{notes:['水世界牌战令配置缺失']};
 const eligible=tiers.filter(t=>t.reqScore<=state.score).map(t=>{const got=state.got.find(r=>r.id===t.rwdId);return{id:t.rwdId,free:!!t.freeReward?.length&&!got?.freeGot,paid:state.activePay===true&&!!t.payReward?.length&&!got?.payGot};}).filter(t=>t.free||t.paid);
 return{event,state,eligible,notes:eligible.length?[]:['水世界牌战令暂无已达标未领档位']};
}
async function catcherPass(client,config){
 const event=catcherWindow(client);if(!event)return{notes:['双节捞月战令当前未开放']};const state=await read(client,'BattlePass',{type:9}),tiers=table(config,'NationalDayBattlePassCfg');if(!positive(state.endTime)||state.endTime<=clock(client)||!natural(state.score)||!Array.isArray(state.got)||!tiers.length)return{notes:['捞月战令配置或进度未确认']};
 const eligible=tiers.filter(t=>t.reqScore<=state.score).map(t=>{const got=state.got.find(r=>r.id===t.rwdId);return{id:t.rwdId,free:!!t.freeReward?.length&&!got?.freeGot,paid:state.activePay===true&&!!t.payReward?.length&&!got?.payGot};}).filter(t=>t.free||t.paid);return{event,state,eligible,notes:eligible.length?[]:['捞月战令暂无已达标未领档位']};
}
// 批量领奖请求只能整组防重，单个任务、礼包或按日发放的权益可以分别核对。
function welfareSlot(action, day) {
 const {kind, body, event} = action;
 switch (kind) {
  case 'month': return [kind, day, action.cardType];
  case 'season': return [kind, day];
  case 'skinFree': case 'skinDaily': return [kind, body.activeId, event.startTime];
  case 'churnTask': return [kind, event.startTime, action.season, body.taskId];
  case 'churnPack': return [kind, event.startTime, action.season, body.id];
  case 'chipMilestone': return [kind, event.startTime, body.round, body.taskId];
  case 'passStage': return [kind, body.stage];
  case 'snapPass': case 'catcherPass': return [kind, action.endTime];
  case 'wheel': return [kind, event.startTime, event.period];
  default: return [kind];
 }
}
function welfarePending(ledger, player) {
 const actor=exactAutomationId(player.worldId)+':'+exactAutomationId(player.playerId),scope='welfare-extra:'+actor;
 return Object.entries(ledger.keyRecords({prefixes:[scope+':','welfare-slot:'+actor+':','week-chip-tier:'+actor+':'],details:{scope},unconfirmedOnly:true}));
}
function welfareClaim(actor, action, day) {
 if(action.kind==='chipMilestone') return {key:weekChipTierKey(actor,action.event,action.body.round,action.body.taskId)};
 const slotKey='welfare-slot:'+actor.join(':')+':'+digest(welfareSlot(action,day))+':';
 const tiers=action.eligible?.map(t=>[t.id,t.free,t.paid]).sort((a,b)=>a[0]-b[0]);
 return {slotKey,key:slotKey+digest(tiers??action.target??0)};
}
function overlapsReward(action, expected) {
 if(!action.eligible)return !action.target||action.target<=expected.target;
 return expected.eligible?.some(t=>action.eligible.some(a=>a.id===t.id&&(a.free&&t.free||a.paid&&t.paid)));
}
// 旧键哈希含当日操作序号。按日期、活动期或关卡组读取相关旧记录，沿用其确认结果。
function legacyWelfareClaims(ledger, actor, actions, day) {
 const kinds=new Map();
 for(const a of actions){
  if(['growthFree','chipMilestone'].includes(a.kind))continue;
  const fields=a.kind==='month'||a.kind==='season'?{day}:a.kind==='passStage'?{'expected.body.stage':a.body.stage}
   :a.endTime?{'expected.endTime':a.endTime}:{'expected.event.startTime':a.event.startTime};
  const group=JSON.stringify(fields);
  if(!kinds.has(group))kinds.set(group,{fields,kinds:new Set()});
  kinds.get(group).kinds.add(a.kind);
 }
 const scope='welfare-extra:'+actor.join(':'),bySlot=new Map();
 for(const group of kinds.values()){
  const rows=ledger.keyRecords({prefixes:[scope+':'],details:{...group.fields,'expected.kind':[...group.kinds]}});
  for(const r of Object.values(rows)){
   if(!r.confirmed)continue;
   const slot=digest(welfareSlot(r.details.expected,r.details.day));
   if(!bySlot.has(slot))bySlot.set(slot,[]);
   bySlot.get(slot).push(r.details.expected);
  }
 }
 return bySlot;
}
function welfarePlan(actions, notes, ledger, player, day, pref) {
 const used=ledger?.snapshot({includeFactoryTasks:false}).counters??{};
 const remaining=Math.max(0,limitOrUnlimited(pref.dailyLimit)-(used.welfareExtraActions??0));
 if(!pref.enabled||!remaining){
  notes.push(!pref.enabled?'补充福利总开关未开启':!limitOrUnlimited(pref.dailyLimit)?'补充福利每日操作上限为0':'补充福利今日额度已用完');
  return {actions:[],notes};
 }
 if (!ledger) return {actions:actions.slice(0,remaining),notes};
 const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];
 const blocked=new Set();
 for (const [,r] of welfarePending(ledger,player)) {
  const {expected,day:recordDay}=r.details;
  blocked.add(digest(welfareSlot(expected,recordDay)));
  const prefix=recordDay!==day&&['month','season'].includes(expected.kind)?'往日':'';
  notes.push(prefix+(expected.label||'福利')+'待核实，仅限制对应奖励');
 }
 const claims=new Map(actions.filter(a=>a.kind!=='growthFree').map(a=>[a,welfareClaim(actor,a,day)]));
 const legacy=legacyWelfareClaims(ledger,actor,actions,day);
 const stored=claims.size?ledger.keyRecords({names:[...claims.values()].map(c=>c.key),
  prefixes:[...claims].filter(([a])=>a.eligible).map(([,c])=>c.slotKey)}):{};
 const available=actions.filter(action=>{
  if(action.kind==='growthFree')return true; // 已由成长助力按期次、档位核验。
  const slot=digest(welfareSlot(action,day));
  if(blocked.has(slot))return false;
  if(action.kind==='wheel'&&(used.welfareWheelCoins??0)>=limitOrUnlimited(pref.wheelDailyCoins)){notes.push('今日周转盘耗币上限已用完');return false;}
  const {key,slotKey}=claims.get(action);
  if(stored[key]||legacy.get(slot)?.some(expected=>overlapsReward(action,expected))){
   notes.push(action.label+'已记账，等待领取状态更新');return false;
  }
  if(action.eligible){
   // 整组领取不能只发送新增档位：若服务器回读仍含任何已领的免费/付费档，先等同步。
   if(Object.entries(stored).some(([k,r])=>k.startsWith(slotKey)&&overlapsReward(action,r.details.expected))){
    notes.push(action.label+'包含已记账档位，等待领取状态更新');return false;
   }
  }
  return true;
 });
 return {actions:available.slice(0,remaining),notes};
}
export async function readWelfareExtras(client,config,player,settings,{ledger,churnOnly=false,includeGrowth=true}={}){
 const p=settings.welfareExtras,actions=[],notes=[];
 const inspect=async(label,readState)=>{try{await readState();}catch(error){notes.push(label+'状态读取失败 · '+error.message);}};
 if(includeGrowth){const chain=growthFreePreview(client,config,player,settings,ledger);actions.push(...chain.actions);notes.push(...chain.notes);}
 if(churnOnly){
  try{
   const churn=await readWelfareProgression(client,config,player,{...settings,welfareExtras:{churnTasks:p.churnTasks,churnFreePacks:p.churnFreePacks}});
   actions.push(...churn.actions);notes.push(...churn.notes);
  }catch(error){notes.push('回归活动状态读取失败 · '+error.message);}
  return welfarePlan(actions,notes,ledger,player,dayOf(clock(client)),p);
 }
 if(p.monthCard)await inspect('月卡',async()=>{const state=await read(client,'MonthCard');if(!Array.isArray(state.cardItem)||state.cardItem.some(c=>![1,2].includes(c.type)||!natural(c.endTime)||typeof c.gotDailyReward!=='boolean'))throw Error('月卡每日领取状态未完整返回');for(const card of state.cardItem)if(card.endTime>clock(client)&&!card.gotDailyReward)actions.push({kind:'month',request:'MonthCardDailyRewardRequest',body:{type:card.type},cardType:card.type,endTime:card.endTime,label:'领取'+(card.type===1?'普通':'高级')+'月卡每日奖励',costs:[]});if(!actions.length)notes.push('当前月卡未生效或今日已领取');});
 if(p.skinActivity&&activityTaskEnabled(settings,'welfareSkin')){const state=client.skinActivity;if(!state||!positive(state.activeId)||!positive(state.startTime)||!positive(state.endTime)||clock(client)<state.startTime||clock(client)>=state.endTime)notes.push('皮肤活动本次连接尚未同步有效窗口');else{const cfg=table(config,'ActivitySkinCfg').find(r=>r.activeId===state.activeId),event={startTime:state.startTime,endTime:state.endTime};if(cfg&&typeof state.gotFree==='boolean'&&!state.gotFree&&cfg.freeReward?.length)actions.push({kind:'skinFree',request:'SkinActiveGotFreeRequest',response:'GotRewardResponse',body:{activeId:state.activeId},event,label:'皮肤活动免费礼包',costs:[]});if(p.skinPaidDaily&&state.paid&&natural(state.gotDay)){const day=dayOf(clock(client))-dayOf(state.startTime)+1,tiers=table(config,'ActivitySkinDailyCfg').filter(r=>r.activeId===state.activeId&&r.day>state.gotDay&&r.day<=day);if(tiers.length)actions.push({kind:'skinDaily',request:'SkinActiveGotDailyRequest',response:'SkinActiveGotDailyResponse',body:{activeId:state.activeId},target:Math.min(...tiers.map(r=>r.day)),event,label:'领取已购买皮肤活动的已开放日奖励',costs:[]});}}}

 if(p.seasonCard)await inspect('赛季卡',async()=>{const state=await read(client,'SeasonCard'),selection=seasonCardSelection(config,player,state);if(selection.ready)actions.push({kind:'season',request:'SeasonCardGotDailyRequest',body:{},before:digest(state),label:'领取已选满奖励的赛季卡每日礼包',costs:[]});else notes.push(selection.reason);});
 if(p.snapPass&&activityTaskEnabled(settings,'snapPass')&&!festivalTaskExpired(client,'snapPass'))await inspect('水世界牌战令',async()=>{const pass=await snapPass(client,config);notes.push(...pass.notes);if(pass.eligible?.length)actions.push({kind:'snapPass',request:'BattlePassGotRewardRequest',body:{type:7},response:'BattlePassGotRewardResponse',event:pass.event,endTime:pass.state.endTime,eligible:pass.eligible,label:'领取水世界牌已达标战令奖励',costs:[]});});
 if(p.catcherPass&&activityTaskEnabled(settings,'catcherPass')&&!festivalTaskExpired(client,'catcherPass'))await inspect('双节捞月战令',async()=>{const pass=await catcherPass(client,config);notes.push(...pass.notes);if(pass.eligible?.length)actions.push({kind:'catcherPass',request:'BattlePassGotRewardRequest',body:{type:9},response:'BattlePassGotRewardResponse',event:pass.event,endTime:pass.state.endTime,eligible:pass.eligible,label:'领取双节捞月已达标战令奖励',costs:[]});});
 for(const [label,flags] of [['回归活动',['churnTasks','churnFreePacks']],['闯关达标',['passStage']],['硅晶达标',['chipMilestones']]]){
  if(flags.some(key=>p[key]))await inspect(label,async()=>{
   const welfareExtras=Object.fromEntries(flags.map(key=>[key,p[key]]));
   const more=await readWelfareProgression(client,config,player,{...settings,welfareExtras});
   actions.push(...more.actions);notes.push(...more.notes);
  });
 }
 if(p.wheel&&activityTaskEnabled(settings,'welfareWheel'))await inspect('幸运转盘',async()=>{
  if(!moduleOpen(config,player,'周活动'))notes.push('幸运转盘尚未达到开放等级');
  else{const calendar=await read(client,'WeekInfo'),events=calendar.activityTime?.filter(e=>e.type===4&&e.startTime<=clock(client)&&clock(client)<e.endTime);if(events?.length!==1)notes.push('幸运转盘本期活动未唯一确认');else{
   const event=events[0],state=await read(client,'WeekLotteryInfo');if(!natural(state.gotInfo?.times)||!natural(state.gotInfo?.gotStage)||!table(config,'WeekLotteryPeriodCfg').some(r=>r.periodId===event.period))throw Error('幸运转盘期数或次数未确认');
   const coins=await itemBalance(client,'周转盘币');if(coins-1<p.wheelKeep)notes.push('周转盘币不足或已达保留量');else if(!limitOrUnlimited(p.wheelDailyCoins))notes.push('每日周转盘耗币上限为0');else actions.push({kind:'wheel',request:'WeekLotteryPrizeRequest',response:'WeekLotteryPrizeResponse',body:{times:1},event,before:state.gotInfo.times,target:state.gotInfo.times+1,stockAfter:coins-1,label:'幸运转盘消耗1枚已有周转盘币',costs:[{id:'周转盘币',num:1}]});
  }}
 });
 return welfarePlan(actions,notes,ledger,player,dayOf(clock(client)),p);
}
async function matched(client,config,e){
 if(['churnTask','churnPack','passStage','chipMilestone'].includes(e.kind))return welfareProgressionMatched(client,e);
 if(e.kind==='month'){const state=await read(client,'MonthCard');return state.cardItem?.some(c=>c.type===e.cardType&&c.endTime===e.endTime&&c.gotDailyReward===true)===true;}
 if(e.kind==='skinFree'||e.kind==='skinDaily'){const s=client.skinActivity;return s?.activeId===e.body.activeId&&s.startTime===e.event.startTime&&(e.kind==='skinFree'?s.gotFree===true:s.gotDay>=e.target);}
 if(e.kind==='season')return(await read(client,'SeasonCard')).gotDaily===true;
 if(e.kind==='wheel'){const calendar=await read(client,'WeekInfo');if(!calendar.activityTime?.some(r=>r.type===4&&r.period===e.event.period&&r.startTime===e.event.startTime))return false;const state=await read(client,'WeekLotteryInfo');return state.gotInfo?.times>=e.target&&await itemBalance(client,'周转盘币')<=e.stockAfter;}
 const state=await read(client,'BattlePass',{type:e.kind==='catcherPass'?9:7});return state.endTime===e.endTime&&e.eligible.every(t=>{const r=state.got?.find(r=>r.id===t.id);return r&&(!t.free||r.freeGot)&&(!t.paid||r.payGot);});
}
export async function serviceWelfareExtras(client,config,{player,getSettings,ledger,enabled,report}){
 const settings=getSettings(),p=settings.welfareExtras;if(!p?.enabled||!ledger||!enabled())return;const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)];if(actor.some(v=>!v))return;const base='welfare-extra:'+actor.join(':'),ctx={report,label:'补充福利'},day=dayOf(clock(client));
 if(await claimGrowthFreePack(client,config,{player,getSettings,ledger,enabled,report}))return;
 for(const [key,r] of welfarePending(ledger,player)){
  const expected=r.details.expected;
  if(['season','month'].includes(expected.kind)&&r.details.day!==day)continue;
  try {
   if(await matched(client,config,expected)&&dayOf(clock(client))===day){
    if(ledger.resolveKey(key,true,undefined,{expectedRecordId:r.id}))return waiting(ctx,'已核实前次福利领取或耗币进度');
   }
  } catch(error) { waiting(ctx,expected.label+'前次结果暂无法核对：'+error.message); }
 }
 const plan=await readWelfareExtras(client,config,player,settings,{ledger,includeGrowth:false}),action=plan.actions[0];if(!action)return waiting(ctx,plan.notes.join('；')||'当前无已确认可领福利');
 const allowed=()=>enabled()&&client.connected&&getSettings()===settings&&getSettings().welfareExtras===p&&p.enabled&&dayOf(clock(client))===day&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':')&&(!action.event||clock(client)<action.event.endTime||clock(client)<action.event.end)&&(!action.endTime||clock(client)<action.endTime)&&(action.kind!=='snapPass'||digest(snapWindow(client))===digest(action.event))&&(action.kind!=='catcherPass'||digest(catcherWindow(client))===digest(action.event))&&(!['skinFree','skinDaily'].includes(action.kind)||client.skinActivity?.activeId===action.body.activeId&&client.skinActivity.startTime===action.event.startTime);
 const fresh=await readWelfareExtras(client,config,player,settings,{ledger,includeGrowth:false});if(!allowed()||!fresh.actions.length||digest(fresh.actions[0])!==digest(action))return waiting(ctx,'福利资格、活动或库存已变化');
 const {key,slotKey}=welfareClaim(actor,action,day);let ticket;
 try{ticket=ledger.reserve({welfareExtraActions:1,...(action.kind==='wheel'?{welfareWheelCoins:1}:{})},{welfareExtraActions:limitOrUnlimited(p.dailyLimit),...(action.kind==='wheel'?{welfareWheelCoins:limitOrUnlimited(p.wheelDailyCoins)}:{})},{},{uniqueKey:key,details:{scope:base,day,expected:action,...(slotKey?{welfareSlot:slotKey}:{})}});}catch(error){return waiting(ctx,error.message);}
 const beforeSend=()=>{if(!allowed())throw Object.assign(Error('福利设置或活动窗口已变化'),{notSent:true});return true;};
 try{
  let reply;if(['season','month'].includes(action.kind))await client.sendWatch(action.request,action.body,{window:600,beforeSend});else reply=await client.request(action.request,action.body,action.response,15000,{beforeSend});
  if(['skinFree','skinDaily'].includes(action.kind)){const receipt=hasReward(reply)||reply.reward?.assetPackage?.asset?.some(r=>Number(r.num)>0)||['heroes','equips','antiques','badge'].some(k=>reply.reward?.[k]?.length);if(!receipt)throw Error('皮肤奖励回执未确认');if(!allowed())throw Error('皮肤活动周期已变化');if(action.kind==='skinFree')client.skinActivity.gotFree=true;else{if(!natural(reply.gotDay)||reply.gotDay<action.target)throw Error('皮肤日奖励进度未确认');client.skinActivity.gotDay=Math.max(client.skinActivity.gotDay,reply.gotDay);}}
  if(action.kind==='wheel'&&(!reply.gotInfo||reply.gotInfo.times<action.target)||!['season','month','skinFree','skinDaily'].includes(action.kind)&&!hasReward(reply)&&!reply.heroIds?.length||!await matched(client,config,action))throw Error('福利回执、领取状态或实际耗币尚未确认');
  if(['month','season'].includes(action.kind)&&dayOf(clock(client))!==day)throw Error('已跨日，前一日的领取结果待核实');
  ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed'});
 }catch(error){const rejected=error.notSent||error.prompt&&error.request===action.request;if(rejected)ledger.cancel(ticket);report({label:action.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});}
}
