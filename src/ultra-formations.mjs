import { limitOrUnlimited } from './configured-limits.mjs';
import {clock,digest,read,waiting} from './activity-actions.mjs';
import {rewardData} from './missing-rewards.mjs';
import {exactAutomationId} from './automation-policy.mjs';

export async function readUltraState(client){
 const raw=await client.request('UltraInfoRequest',{},'UltraInfoResponse'),state=rewardData(raw);
 state.forms=(raw.forms??[]).map(f=>({...rewardData(f),petUid:exactAutomationId(f.petUid)||'0'}));
 return state;
}
export function ultraFormationSnapshot(forms){
 if(!Array.isArray(forms))throw Error('极限试炼阵容未同步');
 return forms.map((f,i)=>({index:i+1,presetId:f.presetId,petUid:exactAutomationId(f.petUid)||'0',heroPositions:f.heroPositions?.map(h=>({heroId:h.heroId,pos:{x:h.pos?.x,y:h.pos?.y}}))}));
}
const same=(a,b)=>digest(a)===digest(b),content=f=>digest({...f,index:0});
const activeConnections=new WeakMap();
export function ultraFormationJournal(ledger,scope){return Object.entries(ledger.keyRecords({kinds:['ultraFormation'],details:{scope},confirmedOnly:true})).filter(([,r])=>r.confirmed&&r.details?.scope===scope&&r.details.kind==='ultraFormation'&&r.details.phase!=='restored').at(-1);}
// 只调整已有队伍的出战次序；恢复前比对完整英雄、位置、预设及海兽编号。
export async function serviceUltraFormation(client,{player,settings,getSettings,ledger,enabled,report,plan,forceRestore=false}){
 const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)],scope='ultra-formation:'+actor.join(':'),options=settings.ultra,ctx={report,label:'极限试炼阵容恢复'};
 let entry=ultraFormationJournal(ledger,scope),key=entry?.[0],d=entry?.[1].details;
 if(!d&&(forceRestore||!options.enabled||options.formationOrder==='keep'||!options.challenge||plan?.actions[0]?.kind!=='battle'))return{handled:false,done:true};
 const state=plan?.state??await readUltraState(client),current=ultraFormationSnapshot(state.forms);
 const allowed=()=>client.connected&&enabled()&&settings===getSettings()&&getSettings().ultra===options&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':');
 if(d?.phase==='manual'){waiting(ctx,'极限试炼阵容与保存版本有人工差异，保留原快照并让位');return{handled:true,done:true};}
 if(d?.pending){
  if(same(current,d.pending.after)){if(!d.pending.restore)ledger.resolveKey(key+':apply',true);d={...d,last:current,phase:d.pending.restore?'restored':'active',completed:d.pending.completed??false,pending:null};ledger.updateKeyDetails(key,d);if(d.phase==='restored'){report({label:ctx.label,ok:true,reason:'已回读确认原出战顺序恢复'});return{handled:true,done:true};}}
  else if(!same(current,d.last)){ledger.updateKeyDetails(key,{...d,phase:'manual'});waiting(ctx,'阵容发生外部变化，停止自动恢复');return{handled:true,done:true};}
  else {waiting(ctx,'前次队伍排序结果待核实，不重复发送');return{handled:true,done:true};}
 }
 if(d&&!same(current,d.last)){ledger.updateKeyDetails(key,{...d,phase:'manual'});waiting(ctx,'当前阵容与本工具最后版本不同，保留快照不覆盖');return{handled:true,done:true};}
 const action=plan?.actions.find(a=>a.kind==='battle');
 const active=activeConnections.get(client),sameConnection=!!active&&active.key===key&&active.socket===client.socket;
 const restore=!!d&&(forceRestore||d.phase==='active'&&!sameConnection||!options.enabled||!options.challenge||options.formationOrder==='keep'||!action||action.lv!==d.lv||plan.open?.raidId!==d.raidId||plan.open?.startTime!==d.startTime||clock(client)>=d.endTime);
 const completed=restore&&options.enabled&&options.challenge&&!forceRestore&&(!action||action.lv!==d.lv);
 if(restore&&!options.restoreFormation){waiting(ctx,'原极限试炼出战顺序待恢复，恢复开关未开启');return{handled:true,done:true};}
 let target,order;
 if(restore){
  const remaining=[...current];order=d.before.map(old=>{const i=remaining.findIndex(f=>f&&content(f)===content(old));if(i<0)throw Error('原队伍已变更，无法仅靠排序恢复');remaining[i]=null;return i+1;});target=d.before;
 }else if(d){
  if(d.phase==='active')return{handled:false,done:true};
  target=d.target;order=target.map(old=>{const i=current.findIndex(f=>content(f)===content(old));if(i<0)throw Error('目标队伍已变更，停止排序');return i+1;});
 }
 else{
  const heroes=await read(client,'AllHero');if(!Array.isArray(heroes.heroes))throw Error('极限试炼队伍战力未同步');
  const heroFingerprint=digest(heroes.heroes.map(h=>[h.heroId,h.power,h.level,h.star,h.exclusive,h.skillLevels,h.skillUpgrades]).sort((a,b)=>a[0].localeCompare(b[0])));
  if(Object.values(ledger.keyRecords({details:{scope,phase:'restored'},confirmedOnly:true})).some(r=>r.confirmed&&r.details?.scope===scope&&r.details.phase==='restored'&&r.details.completed&&r.details.raidId===plan.open.raidId&&r.details.startTime===plan.open.startTime&&r.details.lv===action.lv&&r.details.heroFingerprint===heroFingerprint&&same(r.details.before,current))){waiting(ctx,'本阵容的排序挑战已结束并恢复，等待实际阵容或养成变化');return{handled:true,done:true};}
  const power=f=>f.heroPositions.reduce((n,h)=>{const hero=heroes.heroes.find(v=>v.heroId===h.heroId);if(!Number.isSafeInteger(hero?.power)||hero.power<0)throw Error('参战英雄战力未确认');return n+hero.power;},0);
  order=current.map((f,i)=>({index:i+1,power:power(f)})).sort((a,b)=>b.power-a.power||a.index-b.index).map(r=>r.index);
  target=order.map((index,i)=>({...current[index-1],index:i+1}));if(same(current,target))return{handled:false,done:true};
  if(!limitOrUnlimited(options.dailyLimit)||(ledger.snapshot().counters.ultraActions??0)>=limitOrUnlimited(options.dailyLimit)){waiting(ctx,'极限试炼今日操作上限为0或已用完');return{handled:true,done:true};}
  key=scope+':'+digest([plan.open,action.lv,current,ledger.snapshot().day,ledger.snapshot().counters.ultraActions??0]);
  if(ledger.hasKey(key)){waiting(ctx,'本次队伍排序已处理，等待下一轮状态');return{handled:true,done:true};}
  const ticket=ledger.reserve({},{},{},{uniqueKey:key,details:{scope,kind:'ultraFormation',phase:'prepared',before:current,last:current,target,heroFingerprint,lv:action.lv,raidId:plan.open.raidId,startTime:plan.open.startTime,endTime:plan.open.endTime,pending:null}});ledger.confirm(ticket);d=ledger.keyRecord(key).details;
 }
 if(restore&&same(current,target)){ledger.updateKeyDetails(key,{...d,last:current,pending:null,phase:'restored',completed});return{handled:true,done:true};}
 if(!allowed())return{handled:true,done:true};
 const fresh=ultraFormationSnapshot((await readUltraState(client)).forms);if(!same(fresh,current)){ledger.updateKeyDetails(key,{...d,phase:'manual'});waiting(ctx,'发出排序前阵容已变化，自动化让位');return{handled:true,done:true};}
 let usageTicket;if(!restore)try{usageTicket=ledger.reserve({ultraActions:1},{ultraActions:limitOrUnlimited(options.dailyLimit)},{},{uniqueKey:key+':apply',details:{kind:'ultraFormationUse',journal:key}});}catch(error){waiting(ctx,error.message);return{handled:true,done:true};}
 const pending={after:target,restore,completed};ledger.updateKeyDetails(key,{...d,pending});
 const beforeSend=()=>allowed()&&(restore||options.enabled&&options.challenge&&clock(client)<d.endTime);
 try{
  await client.request('UltraFormationSequenceRequest',{index:order},'UltraFormationResponse',10000,{beforeSend});
  const after=ultraFormationSnapshot((await readUltraState(client)).forms);if(!same(after,target))throw Error('极限试炼出战顺序尚未回读确认');
  if(usageTicket)ledger.confirm(usageTicket);ledger.updateKeyDetails(key,{...d,last:after,pending:null,phase:restore?'restored':'active',completed});if(!restore)activeConnections.set(client,{key,socket:client.socket});report({label:restore?'极限试炼阵容恢复':'极限试炼队伍排序',ok:true,reason:restore?'已恢复原出战顺序':'已按队伍总战力从高到低排序'});return{handled:true,done:restore,progress:true};
 }catch(error){const rejected=error.notSent||error.prompt&&error.request==='UltraFormationSequenceRequest';if(rejected&&usageTicket)ledger.cancel(usageTicket);ledger.updateKeyDetails(key,{...d,pending:rejected?null:pending});report({label:ctx.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});return{handled:true,done:true};}
}
