// 对应游戏 RecruitWay 的单抽、十连和五十连。
export const ticketRecruitWays = Object.freeze({ 1:2, 10:3, 50:4 });
export const ticketRecruitSizes = Object.keys(ticketRecruitWays).map(Number);

export function recruitRewardTiers(config, kind, season) {
  const name = kind === 'hero' ? 'HeroRecruitTaskCfg' : 'AntiqueRecruitTaskCfg';
  const rows = (config?.tables?.[name]?.data ?? []).filter(row => row.season > 0 && row.season <= season);
  const applicable = Math.max(0, ...rows.map(row => row.season));
  return rows.filter(row => row.season === applicable).sort((a,b) => a.id-b.id);
}

// 只读取游戏累计奖励进度；招募总次数用于核对扣券，两者的口径不同。
export function planTicketBatch(pref, task, tiers, remaining, tickets) {
  const {batchSize=1, targetTimes=0, keepTickets, allowSingleTail=false} = pref;
  if (!ticketRecruitWays[batchSize]) return {quantity:0, reason:'招募批量设置无效'};
  let progress = '', gap = Infinity;
  if (targetTimes > 0) {
    const target = tiers.find(row => row.times === targetTimes);
    if (!target || tiers.filter(row => row.times===targetTimes).length !== 1 || !Number.isSafeInteger(target.id) || target.id<1)
      return {quantity:0, reason:'所选奖励档不在已确认的本赛季配置中，请核对目标'};
    if (!Number.isSafeInteger(task?.times) || task.times<0 || !Number.isSafeInteger(task?.gotId) || task.gotId<0 ||
        (task.gotId>0 && !tiers.some(row=>row.id===task.gotId)))
      return {quantity:0, reason:'本赛季累计招募进度或已领档位待确认'};
    progress='累计招募 '+task.times+'/'+targetTimes+' 次 · 目标第 '+target.id+' 档';
    gap=targetTimes-task.times;
    if (gap<=0 || task.gotId>=target.id) return {quantity:0, progress, reason:'目标奖励档已达成，停止常规耗券'};
  }
  const available = Math.max(0,tickets-keepTickets);
  const sizes = targetTimes>0 ? ticketRecruitSizes.filter(size=>size<=batchSize && (size!==1 || batchSize===1 || allowSingleTail)) : [batchSize];
  const quantity = Math.max(0,...sizes.filter(size=>size<=Math.min(remaining,available,gap)));
  if (quantity) return {quantity,progress};
  const minimum=sizes[0];
  const reason=remaining<=0?'今日耗券额度已用完':remaining<minimum?'今日剩余额度不足 '+minimum+' 张'
    :gap<minimum?'距目标还差 '+gap+' 次，未允许单抽补尾':'预留后不足 '+minimum+' 张招募券';
  return {quantity:0,progress,reason};
}

function sameRecruitSnapshot(a,b) {
  return a.times===b.times && a.tickets===b.tickets && a.task?.times===b.task?.times && a.task?.gotId===b.task?.gotId;
}

// 目标批次在真实发送前重读。排队期间收到相关推送或不同的完整快照时，撤销这笔未发送的预占。
export async function sendTargetBatch(client, kind, before, inspect, send) {
  const hero=kind==='hero', request=hero?'RecruitStartRequest':'AntiqueRecruitRequest', item=hero?'抽卡券':'藏品券';
  let changed=false;
  const onSent=({name})=>{if(name===request)changed=true;};
  const onMessage=({name,body})=>{
    if(name===(hero?'RecruitStartResponse':'AntiqueRecruitResponse'))changed=true;
    if(name==='SCUpdateItem'&&(!Array.isArray(body?.items)||body.items.some(row=>!row?.itemId||row.itemId===item)))changed=true;
    if(name==='RecruitInfoResponse'){
      const state=body?.[kind];
      if(state?.recruitTimes!==before.times||state?.task?.times!==before.task.times||state?.task?.gotId!==before.task.gotId)changed=true;
    }
    if(name==='AllItemResponse'){
      const stock=body?.items;
      if(!Array.isArray(stock))changed=true;
      else if(stock.filter(row=>row?.itemId===item).reduce((sum,row)=>sum+Number(row.num),0)!==before.tickets)changed=true;
    }
  };
  client.on?.('message',onMessage);client.on?.('request-sent',onSent);
  try{
    try{
      if(!sameRecruitSnapshot(before,await inspect())||changed)throw Error('招募进度或券余额已变化，等待重新核对');
    }catch(error){throw Object.assign(error,{notSent:true});}
    return await send(()=>!changed);
  }finally{client.off?.('message',onMessage);client.off?.('request-sent',onSent);}
}
