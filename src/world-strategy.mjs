import { toNumber } from './client.mjs';

// 战力比较只用于已核实具有同类战力的单队目标；百分比0保留旧行为。
export function powerRatioAllows(own,target,percent=0){
 if(percent===0)return true;
 return Number.isSafeInteger(percent)&&percent>0&&Number.isSafeInteger(own)&&own>0&&Number.isSafeInteger(target)&&target>0&&own/target>=percent/100;
}
export function worldTimeWindow(time,options){
 const day=Math.floor((time+28800)/86400),minute=Math.floor(((time+28800)%86400)/60);
 if(!options?.windowEnabled)return{open:true,day};
 const start=options.startMinute,end=options.endMinute;
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>1439||end<0||end>1440)return{open:false,day};
 if(start===end)return{open:true,day};
 if(start<end)return{open:minute>=start&&minute<end,day};
 return{open:minute>=start||minute<end,day:minute<end?day-1:day};
}

export async function readMergeDispatchPlan(client) {
  try {
    const plan = await client.request('UniteWorldsPlanRequest', {}, 'UniteWorldsPlanResponse', 5000);
    if (!Array.isArray(plan?.worldIds)) return null;
    return { executeAt:toNumber(plan.executeTs ?? 0), matching:plan.matchMaking === true };
  } catch {
    return null;
  }
}

export function mergeDispatchReason(plan, now) {
  if (!plan) return '合服状态未同步，暂停派遣';
  const { executeAt, matching } = plan;
  const day = seconds => Math.floor((seconds + 28800) / 86400);
  const paused = Number.isSafeInteger(executeAt) && executeAt > 0
    ? now >= executeAt - 3600 && day(now) <= day(executeAt)
    : matching;
  return paused ? '合服匹配或执行期间暂停派遣' : '';
}
