import {normalize} from './worlds.mjs';
import {exactAutomationId} from './automation-policy.mjs';

const rows=(config,name)=>config?.tables?.[name]?.data??[];
const valid=n=>Number.isSafeInteger(n)&&n>=0;
const active=new WeakSet();
const identity=player=>[exactAutomationId(player?.playerId),exactAutomationId(player?.guildId),exactAutomationId(player?.worldId)].join(':');

function effectText(config,cfg,level){
 const sign=cfg.effectId?.startsWith('减少')?'-':'+';
 if(cfg.type==='世界'||cfg.type.startsWith('职级')&&cfg.groupId!==3){
  const value=level>0?cfg.effectInit+cfg.effectGrowth*(level-1):0;
  const percent=['提高攻城移速','减少耐久修复消耗','减少耐久修复时间','建造速度','生产速度提高'].includes(cfg.effectId);
  return cfg.effectDesc+' '+sign+(percent?Number((value*100).toFixed(2))+'%':value);
 }
 return (cfg.attrs??[]).map(([id,base],index)=>{const attr=rows(config,'AdditionAttrOverviewCfg').find(r=>r.id===id),growth=cfg.attrsGrowth?.[index];
  const value=level>0?base+(growth?.[0]===id?growth[1]:0)*(level-1):0;
  return (attr?.name||id)+' '+sign+(attr?.type==='百分比'?Number((value*100).toFixed(2))+'%':value);
 }).join('、')||'效果未配置';
}

export function guildTechView(config,{season,stage,tech,items}){
 if(!valid(season)||season<1||!valid(stage)||!Array.isArray(tech)||!Array.isArray(items))throw Error('科技等级、阶段或库存未同步，请刷新重试');
 if(tech.some(t=>!valid(t.techId)||t.techId<1||!valid(t.level))||new Set(tech.map(t=>t.techId)).size!==tech.length)throw Error('科技等级数据不完整，请刷新重试');
 const definitions=rows(config,'GuildTechCfg').filter(r=>r.season===season),levels=new Map(tech.map(t=>[t.techId,t.level]));
 if(!definitions.length)throw Error('当前赛季科技配置未找到');
 const balances=['公会科技点','联盟职级科技点'].map(id=>{const matches=items.filter(r=>r.itemId===id);return{id,name:id==='公会科技点'?'科技点':'职级科技点',value:matches.every(r=>valid(r.num))?matches.reduce((n,r)=>n+r.num,0):null};});
 const result=definitions.map(cfg=>{
  const level=levels.get(cfg.techId)??0,unlocks=rows(config,'TechUnlockCfg').filter(r=>r.techId===cfg.techId).sort((a,b)=>a.openStage-b.openStage);
  const current=stage===0?unlocks.at(-1):[...unlocks].reverse().find(r=>r.openStage<=stage)||unlocks[0];
  const itemId=cfg.type.startsWith('职级')?'联盟职级科技点':'公会科技点',balance=balances.find(r=>r.id===itemId);
  const cost=cfg.techPointCost+cfg.techPointCostGrowth*level,maxLevel=current?.maxLevel??null,totalMax=unlocks.at(-1)?.maxLevel??null;
  let reason='';
  if(!current||!valid(maxLevel)||!valid(cost)||cost<=0)reason='升级配置未确认';
  else if(level>=totalMax)reason='已满级';
  else if(level>=maxLevel)reason='等待下一赛季阶段';
  else if(stage!==0&&stage<current.openStage)reason='赛季阶段尚未开放';
  else if(current.preTech>0&&(levels.get(current.preTech)??0)<current.preTechLevel)reason='需'+(definitions.find(r=>r.techId===current.preTech)?.name||'前置科技')+' '+current.preTechLevel+'级';
  else if(balance.value===null)reason='科技点未同步';
  else if(balance.value<cost)reason=balance.name+'不足';
  return{id:cfg.techId,name:cfg.name,type:cfg.type,group:cfg.group,level,maxLevel,totalMax,effect:effectText(config,cfg,level),nextEffect:level<totalMax?effectText(config,cfg,level+1):null,cost,itemId,itemName:balance.name,reason,canUpgrade:!reason};
 });
 return{season,stage,balances,rows:result,learned:result.filter(r=>r.level>0).length,total:result.length,totalLevels:result.reduce((sum,r)=>sum+r.level,0)};
}

const confirmationMs = 180000;
const at = ledger => ledger?.reservationNow?.() ?? Date.now();
const techKind = 'manualGuildTech'; // 保持旧版手动凭据和新自动研究共用同一防重键。
async function techRequest(client, name, body={}, guards) {
 let timer;
 try {
  return await Promise.race([client.request(name+'Request',body,name+'Response',8000,guards),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('联盟科技回执超时，请稍后核对')),8000);})]);
 } finally {clearTimeout(timer);}
}
function debitEvidence(details, balance) {
 return valid(details.balanceBefore) && valid(balance) && details.balanceBefore - balance === details.cost
   ? {...details, observedDebit:details.cost} : details;
}

function applyTechReservations(view, who, ledger, reconcile) {
 const held = new Map(), blocked = new Map(), settling = new Set();
 const records = ledger?.keyRecords({kinds:[techKind], details:{identity:who}}) ?? {};
 for (const [key, record] of Object.entries(records)) {
  const d = record.details, row = view.rows.find(r => r.id === d.techId);
  if (row && row.level > d.beforeLevel) {
   if (reconcile) {
    if (record.confirmed) ledger.releaseCompletedKey(key,{expectedRecordId:record.id});
    else ledger.resolveKey(key,true,debitEvidence(d,view.balances.find(b=>b.id===d.itemId)?.value),
      {expectedRecordId:record.id,releaseCompleted:true,observation:'guild-tech-level'});
   }
   continue;
  }
  const deadline = d.confirmBy ?? (ledger.reservationTime?.(key) ?? 0) + confirmationMs;
  const expired = record.expired || at(ledger) >= deadline;
  if (reconcile && expired && !record.expired && !record.confirmed)
   ledger.resolveKey(key,false,{...d,timedOutAt:at(ledger)},{expectedPendingId:record.id});
  const item = d.itemId ?? row?.itemId;
  held.set(item,(held.get(item) ?? 0) + (valid(d.cost) ? d.cost : Infinity));
  blocked.set(d.techId,record.confirmed ? '升级已确认，等待等级同步'
   : expired ? '升级核对超时，保留该级记录与科技点预占' : '本项升级结果待确认');
  if (!record.confirmed && !expired) settling.add(item);
 }
 for (const b of view.balances) b.held = held.get(b.id) ?? 0;
 for (const row of view.rows) {
  const balance = view.balances.find(b => b.id === row.itemId);
  row.available = valid(balance.value) && valid(balance.held) ? Math.max(0,balance.value - balance.held) : null;
  row.reason = blocked.get(row.id) || row.reason || (settling.has(row.itemId) ? '同种科技点的前次升级待核对'
    : row.available == null || row.available < row.cost ? '扣除待确认预占后科技点不足' : '');
  row.canUpgrade = !row.reason;
 }
 view.pending = blocked.size > 0;
}

export async function readGuildTech(client,config,player,{ledger,reconcile=true}={}){
 const who=identity(player),guildId=exactAutomationId(player?.guildId),worldId=exactAutomationId(player?.worldId);
 const epoch=client.connectionEpoch;
 if(!guildId||BigInt(guildId)%1000n===0n)return{state:'notJoined',reason:'当前未加入联盟',rows:[]};
 if(!worldId||!exactAutomationId(player?.playerId))throw Error('角色或赛季身份未同步');
 const guild=await techRequest(client,'GuildInfo');
 if(exactAutomationId(guild.guild?.guildId)!==guildId)throw Error('联盟身份已变化，请刷新重试');
 const tech=await techRequest(client,'GuildTechInfo');
 const stage=await techRequest(client,'SeasonTaskStage');
 const bag=await techRequest(client,'AllItem');
 if(identity(player)!==who||client.connectionEpoch!==epoch)throw Error('账号或联盟已变化，请重新读取科技');
 const view=guildTechView(config,{season:Number(BigInt(worldId)/1000000n%1000n),stage:stage.stage,tech:tech.tech,items:normalize(bag).items});
 applyTechReservations(view,who,ledger,reconcile);
 return{state:'member',identity:who,...view};
}

export function planGuildTech(view, policy) {
 const skip = reason => ({actions:[],notes:[reason]});
 if (!policy?.enabled) return skip('联盟科技自动研究已关闭');
 if (view.state !== 'member') return skip(view.reason ?? '联盟科技未同步');
 if (!policy.targets.length) return skip('请添加研究目标和优先级');
 const notes = [];
 for (const {id,target} of policy.targets) {
  const row = view.rows.find(r => String(r.id) === id);
  if (!row) {notes.push('科技 '+id+' 不在当前赛季');continue;}
  if (row.level >= target) continue;
  const keep = row.itemId === '联盟职级科技点' ? policy.keepTitlePoints : policy.keepPoints;
  const reason = row.reason || (row.available - row.cost < keep ? '升级后会低于保留量 '+keep : '');
  if (reason) {notes.push(row.name+' · '+reason);continue;}
  return {actions:[{kind:'guildTech',techId:row.id,expectedLevel:row.level,maxCost:row.cost,
   label:row.name+' 升至 '+(row.level+1)+' 级',detail:'目标 '+target+' 级',costs:[{id:row.itemId,num:row.cost}]}],notes};
 }
 return {actions:[],notes:notes.length ? notes : ['已达所选科技目标等级']};
}

export async function serviceGuildTech(client,config,{player,getSettings,ledger,enabled,report}) {
 const settings=getSettings(),policy=settings?.guildTech;
 if (!policy?.enabled || !ledger || !enabled()) return;
 if (!policy.targets.length) return report({label:'联盟科技',skipped:true,reason:'请添加研究目标和优先级'});
 const allowed=()=>enabled() && getSettings()===settings && policy.enabled;
 const view=await readGuildTech(client,config,player,{ledger});
 if (!allowed()) return;
 const plan=planGuildTech(view,policy),step=plan.actions[0];
 if (!step) return report({label:'联盟科技',skipped:true,reason:plan.notes.join('；')});
 const result=await upgradeGuildTech(client,config,player,{...step,ledger,enabled:allowed,policy,expectedIdentity:view.identity});
 report({label:result.label,ok:true,status:'confirmed',note:result.note});
}

export async function upgradeGuildTech(client,config,player,{techId,expectedLevel,maxCost,enabled=()=>true,ledger,policy,expectedIdentity,onConfirmed}={}){
 if(!valid(techId)||techId<1||!valid(expectedLevel)||!valid(maxCost)||maxCost<1)throw Error('升级参数无效，请刷新科技列表');
 if(!ledger)throw Error('升级记录不可用，未执行');
 if(!enabled()||active.has(client))throw Error('账号已暂停或科技升级正在进行');
 active.add(client);
 try{
  const who=identity(player),epoch=client.connectionEpoch;
  if (expectedIdentity && expectedIdentity !== who) throw Error('联盟身份已变化，请刷新');
  const view=await readGuildTech(client,config,player,{ledger}),row=view.rows.find(r=>r.id===techId);
  if(!row||view.state!=='member')throw Error(view.reason||'当前赛季没有该科技');
  if(row.level!==expectedLevel)throw Error('科技等级已变化，请刷新后再升级');
  if(!row.canUpgrade)throw Error(row.reason);
  if(row.cost>maxCost)throw Error('升级费用已变化，请刷新后确认');
  if(policy && planGuildTech(view,policy).actions[0]?.techId !== techId) throw Error('研究顺序、目标或可用科技点已变化');
  const current=()=>enabled()&&identity(player)===who&&client.connectionEpoch===epoch&&client.connected!==false;
  if(!current())throw Error('账号状态已变化，未执行升级');
  const key='manual-tech:'+who+':'+techId+':'+expectedLevel;
  const details={kind:techKind,identity:who,worldId:exactAutomationId(player.worldId),playerId:exactAutomationId(player.playerId),
   origin:policy?'挂机':'手动',techId,techName:row.name,beforeLevel:expectedLevel,cost:row.cost,itemId:row.itemId,
   balanceBefore:view.balances.find(b=>b.id===row.itemId).value,confirmBy:at(ledger)+confirmationMs};
  const counter=row.itemId==='联盟职级科技点'?'guildTechTitlePoints':'guildTechPoints';
  const ticket=ledger.reserve({[counter]:row.cost},{},{},{uniqueKey:key,details});
  const sendBy=Date.now()+8000;
  let finished=false;
  try{
   const reply=await techRequest(client,'UpgradeGuildTech',{techId},{beforeSend:()=>!finished&&Date.now()<sendBy&&current()
     && (!policy || planGuildTech(view,policy).actions[0]?.techId===techId)});
   if(identity(player)!==who||client.connectionEpoch!==epoch||reply.tech?.techId!==techId||reply.tech?.level!==expectedLevel+1)
    throw Error('升级结果待确认，请稍后刷新，暂不重复提交');
   const result={ok:true,status:'confirmed',label:row.name+'已升至'+reply.tech.level+'级',level:reply.tech.level,cost:row.cost,itemName:row.itemName};
   onConfirmed?.({...result,actualCost:null,note:'等级已确认，正在核对实扣'});
   let settled=details;
   try {
    const after=normalize(await techRequest(client,'AllItem'));
    if(identity(player)===who&&client.connectionEpoch===epoch&&Array.isArray(after?.items)) {
     const balances=after.items.filter(r=>r.itemId===row.itemId);
     if (balances.every(r=>valid(r.num))) settled=debitEvidence(details,balances.reduce((n,r)=>n+r.num,0));
    }
   } catch { /* 升级回执仍然有效，余额未核实时流水只保留报价。 */ }
   ledger.resolveKey(key,true,settled,{expectedRecordId:ticket.id,observation:'guild-tech-receipt'});
   const actualCost=settled.observedDebit ?? null;
   const note=actualCost===null ? '报价 '+row.cost+' '+row.itemName+' · 实扣未核实' : '实扣 '+actualCost+' '+row.itemName;
   return{...result,actualCost,note};
  }catch(error){if(error.notSent||error.prompt&&error.request==='UpgradeGuildTechRequest')ledger.cancel(ticket);throw error;}
  finally{finished=true;}
 }finally{active.delete(client);}
}
