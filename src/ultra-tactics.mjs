import { limitOrUnlimited } from './configured-limits.mjs';
import {readUltraState,ultraFormationSnapshot} from './ultra-formations.mjs';
import {read,table,clock,digest,natural,positive,waiting} from './activity-actions.mjs';import {exactAutomationId,automationWireId} from './automation-policy.mjs';
const clone=v=>JSON.parse(JSON.stringify(v));
export function canonicalUltraForms(forms){const out=ultraFormationSnapshot(forms).map(f=>({...f,presetId:f.presetId??0,heroPositions:(f.heroPositions??[]).sort((a,b)=>a.pos.x-b.pos.x||a.pos.y-b.pos.y||a.heroId.localeCompare(b.heroId))}));while(out.length&&!out.at(-1).heroPositions.length&&!out.at(-1).presetId&&out.at(-1).petUid==='0')out.pop();return out;}
const same=(a,b)=>digest(a)===digest(b),blank=index=>({index,presetId:0,petUid:'0',heroPositions:[]});
function validateForms(forms){const heroes=forms.flatMap(f=>f.heroPositions.map(h=>h.heroId));if(new Set(heroes).size!==heroes.length)throw Error('极限试炼阵容存在重复英雄');for(const f of forms)if(!Number.isSafeInteger(f.index)||f.index<1||f.heroPositions.some(h=>!h.heroId||!Number.isSafeInteger(h.pos.x)||!Number.isSafeInteger(h.pos.y))||new Set(f.heroPositions.map(h=>h.pos.x+','+h.pos.y)).size!==f.heroPositions.length)throw Error('极限试炼英雄位置未完整确认');}
export function nextUltraFormationStep(current,target){
 validateForms(current);validateForms(target);const length=Math.max(current.length,target.length),now=Array.from({length},(_,i)=>current[i]??blank(i+1)),goal=Array.from({length},(_,i)=>target[i]??blank(i+1));
 const owners=new Map(now.flatMap((f,i)=>f.heroPositions.map(h=>[h.heroId,i])));
 for(let i=0;i<length;i++){if(same(now[i],goal[i]))continue;if(goal[i].heroPositions.every(h=>!owners.has(h.heroId)||owners.get(h.heroId)===i)){const after=clone(now);after[i]=clone(goal[i]);return{formation:goal[i],after:canonicalUltraForms(after)};}}
 // 跨队换人先让来源英雄下阵，再存目标队，避免同一英雄同时出现在两队。
 for(let i=0;i<length;i++){const wanted=new Set(goal[i].heroPositions.map(h=>h.heroId)),remove=now[i].heroPositions.find(h=>!wanted.has(h.heroId)&&goal.some((g,j)=>j!==i&&g.heroPositions.some(x=>x.heroId===h.heroId)));if(!remove)continue;const formation={...now[i],heroPositions:now[i].heroPositions.filter(h=>h.heroId!==remove.heroId)},after=clone(now);after[i]=clone(formation);return{formation,after:canonicalUltraForms(after)};}
 return null;
}
export function planUltraTacticTarget(config,current,heroes,{lv,normalSwap,hardBalance,formationOrder},enemyAverage=0){
 validateForms(current);const target=clone(current),byId=new Map(heroes.map(h=>[h.heroId,h]));const power=id=>{const n=byId.get(id)?.power;if(!natural(n))throw Error('极限试炼英雄战力未确认');return n;},sum=f=>f.heroPositions.reduce((n,h)=>n+power(h.heroId),0);
 const notes=[];
 if(lv===1&&normalSwap&&target.length>=2){
  const teams=target.map((f,i)=>({i,power:sum(f)})).filter(v=>target[v.i].heroPositions.length>=2).sort((a,b)=>a.power-b.power||a.i-b.i);
  const weak=teams[0],strong=teams.at(-1);if(weak&&strong&&weak.i!==strong.i&&weak.power<strong.power){const a=target[weak.i],b=target[strong.i],maxX=Math.max(...a.heroPositions.map(h=>h.pos.x)),minX=Math.min(...b.heroPositions.map(h=>h.pos.x));const front=a.heroPositions.filter(h=>h.pos.x===maxX).sort((x,y)=>power(x.heroId)-power(y.heroId))[0],back=b.heroPositions.filter(h=>h.pos.x===minX).sort((x,y)=>power(y.heroId)-power(x.heroId))[0];if(front&&back&&power(back.heroId)>power(front.heroId)){const id=front.heroId;front.heroId=back.heroId;back.heroId=id;notes.push('普通策略：弱队前排与强队后排各换一人，按当前位置列和基础战力选择，不承诺胜率');}}
 }
 if(lv===2&&hardBalance){
  const ids=target.flatMap(f=>f.heroPositions.map(h=>h.heroId)),average=ids.length?ids.reduce((n,id)=>n+power(id),0)/ids.length:0;
  if(positive(enemyAverage)&&average>=enemyAverage){const capacities=target.map(f=>f.heroPositions.length),slots=target.map(f=>table(config,'FormationTypePositionCfg').filter(r=>r.id===f.presetId).sort((a,b)=>b.position[0]-a.position[0]));if(slots.some((rows,i)=>rows.length<capacities[i]))throw Error('困难重配的当前预设位置不完整');
   const teams=target.map(()=>[]),totals=target.map(()=>0);for(const id of [...ids].sort((a,b)=>power(b)-power(a)||a.localeCompare(b))){const index=teams.map((list,i)=>({i,count:list.length,total:totals[i]})).filter(r=>r.count<capacities[r.i]).sort((a,b)=>a.total-b.total||a.i-b.i)[0]?.i;if(index===undefined)throw Error('困难重配人数不一致');teams[index].push(id);totals[index]+=power(id);}
   const careers=['坦克','战士','法师','射手'];for(let i=0;i<target.length;i++){teams[i].sort((a,b)=>careers.indexOf(table(config,'HeroCfg').find(h=>h.id===a)?.career)-careers.indexOf(table(config,'HeroCfg').find(h=>h.id===b)?.career));target[i].heroPositions=teams[i].map((heroId,j)=>({heroId,pos:{x:slots[i][j].position[0],y:slots[i][j].position[1]}}));}notes.push('困难策略：我方平均英雄战力达到敌方平均后，按现有英雄、人数和预设位置平衡队伍；不更换海兽');
  }else notes.push('困难重配条件未满足或敌方平均战力未确认，保留已有英雄');
 }
 if(formationOrder==='strongFirst')target.sort((a,b)=>sum(b)-sum(a)||a.index-b.index);
 target.forEach((f,i)=>f.index=i+1);return{target:canonicalUltraForms(target),notes};
}
const connections=new WeakMap();
export function ultraTacticsJournal(ledger,scope){return Object.entries(ledger.keyRecords({kinds:['ultraTactics'],details:{scope},confirmedOnly:true})).filter(([,r])=>r.confirmed&&r.details?.scope===scope&&r.details.kind==='ultraTactics'&&r.details.phase!=='restored').at(-1);}
export async function serviceUltraTactics(client,config,{player,settings,getSettings,ledger,enabled,report,plan,forceRestore=false}){
 const actor=[exactAutomationId(player.worldId),exactAutomationId(player.playerId)],scope='ultra-tactics:'+actor.join(':'),p=settings.ultra,ctx={report,label:'极限试炼调阵恢复'};let entry=ultraTacticsJournal(ledger,scope),key=entry?.[0],d=entry?.[1].details;
 const feature=p.normalSwap||p.hardBalance||p.initializeEmpty,action=plan?.actions?.find(a=>a.kind==='battle'),lv=action?.lv??plan?.eligibleLvs?.[0];
 if(!d&&(!feature||forceRestore||!p.enabled||!p.challenge||lv===undefined))return{handled:false,done:true};
 const current=canonicalUltraForms((plan?.state??await readUltraState(client)).forms),sameActor=()=>actor.every(Boolean)&&actor.join(':')===[exactAutomationId(player.worldId),exactAutomationId(player.playerId)].join(':'),allowed=()=>enabled()&&client.connected&&getSettings()===settings&&getSettings().ultra===p&&sameActor();
 if(d?.phase==='manual'){waiting(ctx,'当前阵容与工具最后版本不同，保留原快照等待人工处理');return{handled:true,done:true};}
 if(d?.pending){if(same(current,d.pending.after)){if(d.pending.usageKey)ledger.resolveKey(d.pending.usageKey,true);d={...d,last:current,pending:null,steps:d.steps+1};ledger.updateKeyDetails(key,d);}else if(!same(current,d.last)){ledger.updateKeyDetails(key,{...d,phase:'manual'});waiting(ctx,'未知调阵后出现外部版本，停止恢复');return{handled:true,done:true};}else{waiting(ctx,'前次调阵结果未知，不重复发包');return{handled:true,done:true};}}
 if(d&&!same(current,d.last)){ledger.updateKeyDetails(key,{...d,phase:'manual'});waiting(ctx,'检测到人工阵容修改，保留原快照并让位');return{handled:true,done:true};}
 const connection=connections.get(client),sameConnection=!!connection&&connection.key===key&&connection.socket===client.socket;
 const restore=!!d&&(forceRestore||d.phase==='restoring'||!p.enabled||!p.challenge||!feature||!limitOrUnlimited(p.dailyLimit)||(ledger.snapshot().counters.ultraActions??0)>=limitOrUnlimited(p.dailyLimit)||!sameConnection||clock(client)>=d.endTime||plan?.open?.raidId!==d.raidId||plan?.open?.startTime!==d.startTime||lv!==d.lv||d.phase==='active'&&!action);
 if(restore&&!p.restoreFormation){waiting(ctx,'原阵容待恢复，恢复开关未开启');return{handled:true,done:true};}
 if(!d){
  const heroes=(await read(client,'AllHero')).heroes;if(!Array.isArray(heroes))throw Error('极限试炼英雄未完整返回');const heroFingerprint=digest(heroes.map(h=>[h.heroId,h.level,h.star,h.power,h.exclusive,h.skills]));
  if(Object.values(ledger.keyRecords({details:{scope,phase:'restored'},confirmedOnly:true})).some(r=>r.confirmed&&r.details?.scope===scope&&r.details.phase==='restored'&&r.details.completed&&r.details.lv===lv&&r.details.raidId===plan.open.raidId&&r.details.startTime===plan.open.startTime&&r.details.heroFingerprint===heroFingerprint&&same(r.details.before,current))){waiting(ctx,'此阵容本难度调阵挑战已结束并恢复，等待养成变化');return{handled:true,done:true};}
  let baseline=current;
  if(!current.length&&p.initializeEmpty){
   const raw=await client.request('GetFormationRequest',{module:1},'GetFormationResponse'),main=raw.formation;if(!main?.heroPositions?.length)throw Error('空队初始化缺少游戏主线编队');const one=canonicalUltraForms([{...main,index:1,petUid:exactAutomationId(main.petUid)||'0'}])[0],used=new Set(one.heroPositions.map(h=>h.heroId));if([...used].some(id=>!heroes.some(h=>h.heroId===id)))throw Error('主线阵容包含未拥有英雄');const idle=[...heroes].filter(h=>!used.has(h.heroId)&&natural(h.power)).sort((a,b)=>b.power-a.power||a.heroId.localeCompare(b.heroId)),slot=table(config,'FormationTypePositionCfg').filter(r=>r.id===1).sort((a,b)=>b.position[0]-a.position[0])[0];if(!idle.length||!slot)throw Error('空队初始化缺少未占用英雄或默认阵型位置');baseline=[one,{index:2,presetId:1,petUid:'0',heroPositions:[{heroId:idle[0].heroId,pos:{x:slot.position[0],y:slot.position[1]}}]}];
  }
  if(!baseline.length)return{handled:false,done:true};
  let enemyAverage=0;if(lv===2&&p.hardBalance){const waves=table(config,'UltraStageCfg').find(r=>r.id===plan.open.raidId)?.hardStage;if(!waves?.length)throw Error('困难敌方波次配置缺失');let power=0,count=0;for(let wave=1;wave<=waves.length;wave++){const reply=await read(client,'UltraEnemy',{lv:2,wave});if(!natural(reply.form?.power)||!reply.form.hero?.length)throw Error('困难敌方编队战力或人数未确认');power+=reply.form.power;count+=reply.form.hero.length;}enemyAverage=count?power/count:0;}
  const planned=planUltraTacticTarget(config,baseline,heroes,{lv,...p},enemyAverage),target=planned.target;if(same(current,target))return{handled:false,done:true};
  if(!limitOrUnlimited(p.dailyLimit)||(ledger.snapshot().counters.ultraActions??0)>=limitOrUnlimited(p.dailyLimit)){waiting(ctx,'极限试炼操作额度为0或已用完');return{handled:true,done:true};}
  key=scope+':'+digest([plan.open,lv,current,heroFingerprint,ledger.snapshot().day,ledger.snapshot().counters.ultraActions??0]);if(ledger.hasKey(key))return{handled:true,done:true};const t=ledger.reserve({},{},{},{uniqueKey:key,details:{scope,kind:'ultraTactics',phase:'applying',before:current,last:current,target,lv,raidId:plan.open.raidId,startTime:plan.open.startTime,endTime:plan.open.endTime,heroFingerprint,steps:0,pending:null}});ledger.confirm(t);d=ledger.keyRecord(key).details;connections.set(client,{key,socket:client.socket});for(const reason of planned.notes)waiting(ctx,reason);
 }
 const goal=restore?d.before:d.target;
 if(same(current,goal)){ledger.updateKeyDetails(key,{...d,phase:restore?'restored':'active',completed:restore&&(!action||lv!==d.lv),pending:null});return{handled:restore,done:restore};}
 if(!allowed())return{handled:true,done:true};
 const step=nextUltraFormationStep(current,goal);if(!step){ledger.updateKeyDetails(key,{...d,phase:'manual'});waiting(ctx,'无法构造无重复英雄的阵容调整步骤，保留快照');return{handled:true,done:true};}
 if(restore&&d.phase!=='restoring'){d={...d,phase:'restoring'};ledger.updateKeyDetails(key,d);}
 const fresh=canonicalUltraForms((await readUltraState(client)).forms);if(!same(current,fresh)){ledger.updateKeyDetails(key,{...d,phase:'manual'});return{handled:true,done:true};}
 let usageTicket,usageKey;if(!restore){usageKey=key+':step:'+d.steps;try{usageTicket=ledger.reserve({ultraActions:1},{ultraActions:limitOrUnlimited(p.dailyLimit)},{},{uniqueKey:usageKey,details:{kind:'ultraTacticUse',journal:key}});}catch(error){d={...d,phase:'restoring'};ledger.updateKeyDetails(key,d);waiting(ctx,'调阵额度不足，下轮优先恢复原阵容');return{handled:true,done:false,progress:true};}}
 const pending={after:step.after,usageKey,restore};ledger.updateKeyDetails(key,{...d,pending});
 const beforeSend=()=>{if(!allowed()||!restore&&(!p.enabled||!p.challenge||!(p.normalSwap||p.hardBalance||p.initializeEmpty)||clock(client)>=d.endTime))throw Object.assign(Error('极限试炼调阵已撤销'),{notSent:true});return true;};
 try{await client.request('UltraSaveFormationRequest',{formation:{...step.formation,petUid:step.formation.petUid==='0'?0:automationWireId(step.formation.petUid)}},'UltraFormationResponse',15000,{beforeSend});const after=canonicalUltraForms((await readUltraState(client)).forms);if(!same(after,step.after))throw Error('极限试炼阵容变更尚未回读确认');if(usageTicket)ledger.confirm(usageTicket);const done=same(after,goal);ledger.updateKeyDetails(key,{...d,last:after,pending:null,steps:d.steps+1,phase:done?(restore?'restored':'active'):(restore?'restoring':'applying'),completed:restore&&(!action||lv!==d.lv)});connections.set(client,{key,socket:client.socket});report({label:restore?'极限试炼恢复原阵容':'极限试炼逐步调阵',ok:true,status:'confirmed'});return{handled:true,done:restore&&done,progress:true};}
 catch(error){const rejected=error.notSent||error.prompt&&error.request==='UltraSaveFormationRequest';if(rejected&&usageTicket)ledger.cancel(usageTicket);ledger.updateKeyDetails(key,{...d,pending:rejected?null:pending,...(rejected&&!restore?{phase:'restoring'}:{})});report({label:ctx.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});return{handled:true,done:true};}
}
