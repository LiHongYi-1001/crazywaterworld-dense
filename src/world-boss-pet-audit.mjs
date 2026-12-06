import { exactAutomationId } from './automation-policy.mjs';
import { sceneVerification } from './scene-verification.mjs';

const kind='worldBossPetRestore', scope='first-pet-room', label='世界Boss海兽养成核验';
const natural=n=>Number.isSafeInteger(n)&&n>=0;
const text=(x,field)=>{if(typeof x!=='string')throw Error(field+'未完整同步');return x;};
const list=(x,field)=>{if(!Array.isArray(x))throw Error(field+'未完整同步');return x;};
const numeric=(x,field)=>{if(!natural(x))throw Error(field+'未完整同步');return x;};
const number=(x,field)=>{if(!Number.isFinite(x))throw Error(field+'未完整同步');return x;};
const compareText=(x,y)=>x<y?-1:x>y?1:0;

function feedProgress(raw) {
  const positions=new Set();
  return list(raw,'投喂进度').flatMap(row=>{
    const heroProf=text(row?.heroProf,'投喂职业');
    return list(row.attrFeed,'投喂明细').map(a=>{
      const attr=numeric(a?.attr,'投喂属性'), key=JSON.stringify([heroProf,attr]);
      if(positions.has(key))throw Error('投喂进度出现重复属性');
      positions.add(key);
      return {heroProf,attr,times:numeric(a.times,'投喂次数'),value:number(a.value,'投喂进度值')};
    });
  }).sort((a,b)=>compareText(a.heroProf,b.heroProf)||a.attr-b.attr);
}

function terms(raw,field) {
  return list(raw,field).map(row=>({
    attr:numeric(row?.attrValue?.attr,field+'属性'),
    value:number(row.attrValue.value,field+'数值'),
    rating:numeric(row.attrValue.rating,field+'评级'),
    heroProf:text(row.heroProf,field+'职业'), heroCamp:text(row.heroCamp,field+'阵营'),
  }));
}

export function captureWorldBossPetProfiles(raw, originalUid, targetUid) {
  const pets=list(raw,'两只海兽的库存');
  return [originalUid,targetUid].map(uid=>{
    const rows=pets.filter(row=>exactAutomationId(row?.uid)===uid);
    if(rows.length!==1)throw Error('无法唯一确认海兽 '+uid+' 的养成快照');
    const p=rows[0], petId=text(p.petId,'海兽品种');
    if(!petId)throw Error('海兽品种未完整同步');
    const scheme=numeric(p.extAttrIdx,'启用洗炼方案');
    // 0 是协议默认值，尚未启用洗炼方案。1、2 分别对应两套保存词条。
    if(scheme>2)throw Error('启用洗炼方案无法识别');
    return {uid,petId,level:numeric(p.level,'海兽等级'),star:numeric(p.star,'海兽星级'),
      grade:numeric(p.grade,'海兽进阶'),feed:feedProgress(p.profFeed),scheme,plan1:terms(p.extAttrs,'方案1词条'),
      plan2:terms(p.extAttrs2,'方案2词条'),pending:terms(p.rerollAttrs,'待选词条')};
  });
}

export function worldBossPetDifferences(before,after) {
  const result=[];
  for(let i=0;i<before.length;i++){
    const a=before[i],b=after[i],role=i===0?'原海兽':'临时海兽';
    const add=(field,oldValue,newValue)=>{
      const old=oldValue??null, now=newValue??null;
      if(JSON.stringify(old)!==JSON.stringify(now))result.push({role,uid:a.uid,field,before:old,after:now});
    };
    for(const [key,name] of [['uid','编号'],['petId','品种'],['level','等级'],['star','星级'],['grade','进阶'],['scheme','启用洗炼方案']])
      add(name,a[key],b[key]);
    const byFeed=rows=>new Map(rows.map(row=>[JSON.stringify([row.heroProf,row.attr]),row]));
    const oldFeed=byFeed(a.feed),newFeed=byFeed(b.feed);
    for(const key of new Set([...oldFeed.keys(),...newFeed.keys()])){
      const old=oldFeed.get(key),now=newFeed.get(key), {heroProf,attr}=old??now;
      add('投喂 '+(heroProf||'通用')+' 属性 '+attr+' 次数',old?.times,now?.times);
      add('投喂 '+(heroProf||'通用')+' 属性 '+attr+' 数值',old?.value,now?.value);
    }
    for(const [key,name,scheme] of [['plan1','方案1',1],['plan2','方案2',2],['pending','待选词条',null]]){
      const title=scheme&&(a.scheme===scheme||b.scheme===scheme)?name+'（生效方案）':name;
      for(let slot=0;slot<Math.max(a[key].length,b[key].length);slot++)
        add(title+' 第 '+(slot+1)+' 条',a[key][slot],b[key][slot]);
    }
  }
  return result;
}

export function worldBossPetAudit(client,origin='挂机',readOnly=false) {
  return sceneVerification(client,kind,scope,origin,{readOnly});
}

export function pendingWorldBossPetAudit(client) {
  return worldBossPetAudit(client,undefined,true)?.pending()?.[0] ?? null;
}

export function prepareWorldBossPetAudit(journal,swap,before) {
  return journal.prepare({request:'ChangeServePetRequest',label,target:swap.buildingId,auditTag:swap.auditTag,
    originalUid:swap.originalUid,targetUid:swap.targetUid,before});
}

export function describeWorldBossPetDifferences(diffs) {
  const value=x=>x===null?'无':typeof x==='object'
    ? ['属性 '+x.attr,'数值 '+x.value,'评级 '+x.rating,x.heroProf,x.heroCamp].filter(Boolean).join('/')
    : String(x);
  return diffs.map(d=>d.role+' '+d.field+' '+value(d.before)+' → '+value(d.after)).join(' · ');
}
