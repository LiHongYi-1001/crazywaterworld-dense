import { clock, dayOf, hasReward, natural, positive, table } from './activity-actions.mjs';
import { activityTaskEnabled } from './activity-automation.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { rewardData } from './missing-rewards.mjs';
import { limitOrUnlimited } from './configured-limits.mjs';

const validPack = pack => positive(pack?.chainId) && positive(pack.finishTime) && natural(pack.gotGiftId);
const samePack = (pack, action) => pack.chainId === action.body.chainId && pack.finishTime === action.event.endTime;

export function rememberGrowthPacks(client, name, body) {
  if (name === 'SCAllActivity') {
    const packs = rewardData(body?.chainPack);
    client.chainPacks = Array.isArray(packs) ? packs.filter(validPack).map(pack=>{
      const earlier = client.chainPacks?.find(row=>row.chainId===pack.chainId && row.finishTime===pack.finishTime);
      if (earlier) pack.gotGiftId = Math.max(pack.gotGiftId,earlier.gotGiftId);
      return pack;
    }) : null;
  } else if (name === 'SCNewChainPack') {
    const pack = rewardData(body?.pack);
    if (!validPack(pack)) return;
    const list = client.chainPacks ??= [];
    const current = list.find(row => row.chainId === pack.chainId && row.finishTime === pack.finishTime);
    if (current) current.gotGiftId = Math.max(current.gotGiftId, pack.gotGiftId);
    else list.push(pack);
  } else if (name === 'SCEWorldOrderDelivery') {
    const delivery = rewardData(body?.chainPack);
    if (!positive(delivery?.chainId) || !natural(delivery.gotGiftId)) return;
    const packs = client.chainPacks?.filter(row => row.chainId === delivery.chainId && row.finishTime > clock(client));
    if (packs?.length === 1) packs[0].gotGiftId = Math.max(packs[0].gotGiftId, delivery.gotGiftId);
  }
}

export function planGrowthFreePacks(client, config, settings) {
  if (!settings?.welfareExtras?.churnFreePacks || !activityTaskEnabled(settings,'welfareChurn')) return { actions:[],notes:[] };
  if (!Array.isArray(client.chainPacks)) return { actions:[],notes:['成长助力礼包尚未同步'] };
  const growth = new Set(table(config,'ChainGiftCfg').filter(row=>row.packName==='成长助力礼包').map(row=>row.chainId));
  const now = clock(client);
  const packs = client.chainPacks.filter(row=>validPack(row)&&row.finishTime>now&&growth.has(row.chainId));
  const actions=[], notes=[];
  for (const pack of packs.slice().sort((a,b)=>a.finishTime-b.finishTime||a.chainId-b.chainId)) {
    if (packs.filter(row=>row.chainId===pack.chainId).length!==1) { notes.push('成长助力礼包期次重复，等待游戏同步');continue; }
    const rows=table(config,'ChainGiftRewardCfg').filter(row=>row.chainId===pack.chainId&&row.rewardId===pack.gotGiftId+1);
    if (rows.length!==1) continue;
    const [next]=rows;
    if (next.price!==0 || next.packId!==0) { notes.push('成长助力礼包下一档需付费，等待游戏进度更新');continue; }
    if (!Array.isArray(next.reward) || !next.reward.length) { notes.push('成长助力礼包下一档奖励待同步');continue; }
    actions.push({ kind:'growthFree',request:'GotChainPackRequest',response:'GotRewardResponse',body:{chainId:pack.chainId},
      before:pack.gotGiftId,target:next.rewardId,event:{endTime:pack.finishTime},label:'成长助力礼包免费第 '+next.rewardId+' 档',costs:[] });
  }
  if (!packs.length) notes.push('当前没有开放的成长助力礼包');
  return { actions, notes:[...new Set(notes)] };
}

function growthFreeClaimed(client, action) {
  const packs=client.chainPacks?.filter(row=>samePack(row,action));
  return packs?.length===1&&packs[0].gotGiftId>=action.target;
}

function markGrowthFreeClaimed(client, action) {
  const packs=client.chainPacks?.filter(row=>samePack(row,action));
  if(packs?.length===1) packs[0].gotGiftId=Math.max(packs[0].gotGiftId,action.target);
}

export function growthFreePreview(client, config, player, settings, ledger) {
  const plan = planGrowthFreePacks(client, config, settings);
  if (!plan.actions.length) return plan;
  const actor = growthActor(player);
  if (!actor.every(Boolean)) return {actions:[],notes:[...plan.notes,'成长助力礼包角色待核对']};
  if (!ledger) return plan;
  const records = growthRecords(ledger,actor);
  const actions = plan.actions.filter(action=>!growthBlocked(client, records, action) && !ledger.hasKey(growthKey(actor,action)));
  return { actions, notes:actions.length === plan.actions.length ? plan.notes : [...plan.notes,'成长助力礼包前次领取结果待确认'] };
}

const growthActor = player => [exactAutomationId(player?.worldId),exactAutomationId(player?.playerId)];
const growthKey = (actor, action) => ['growth-free',...actor,action.body.chainId,action.event.endTime,action.target].join(':');
const growthRecords = (ledger, actor) => Object.entries(ledger.keyRecords({ kinds:['growthFree'],
  details:{worldId:actor[0],playerId:actor[1]}, unconfirmedOnly:true }));
const growthBlocked = (client, records, action) => records.some(([,record]) => {
  const expected = record.details?.expected;
  return expected?.body?.chainId === action.body.chainId && expected.event?.endTime === action.event.endTime
    && !growthFreeClaimed(client,expected);
});

export async function claimGrowthFreePack(client, config, { player, getSettings, ledger, enabled, report }) {
  const settings = getSettings(), pref=settings.welfareExtras;
  if (!pref.enabled || !pref.churnFreePacks || !activityTaskEnabled(settings,'welfareChurn')) return false;
  const actor = growthActor(player);
  if (!actor.every(Boolean)) return false;
  const records = growthRecords(ledger,actor);
  for (const [key, record] of records) {
    const action = record.details?.expected;
    if (!action || !growthFreeClaimed(client,action)) continue;
    ledger.resolveKey(key,true);
    report({label:action.label,ok:true,status:'confirmed',reason:'已回读确认前次领取'});
  }
  const action = planGrowthFreePacks(client, config, settings).actions.find(candidate=>
    !growthBlocked(client,records,candidate) && !ledger.hasKey(growthKey(actor,candidate)));
  const limit = pref.dailyLimit;
  if (!action || (ledger.snapshot().counters.welfareExtraActions??0) >= limitOrUnlimited(limit)) return false;
  const day = dayOf(clock(client));
  const allowed = () => enabled() && client.connected !== false && getSettings() === settings && pref.enabled && pref.dailyLimit === limit && dayOf(clock(client)) === day
    && growthActor(player).join(':') === actor.join(':') && planGrowthFreePacks(client,config,settings).actions.some(candidate=>
      candidate.body.chainId===action.body.chainId && candidate.event.endTime===action.event.endTime && candidate.target===action.target);
  if (!allowed()) return false;
  const key = growthKey(actor,action);
  const ticket = ledger.reserve({welfareExtraActions:1},{welfareExtraActions:limitOrUnlimited(limit)},{},
    {uniqueKey:key,details:{kind:'growthFree',worldId:actor[0],playerId:actor[1],expected:action}});
  try {
    const reply = await client.request(action.request,action.body,action.response,15000,{beforeSend:allowed});
    if (hasReward(reply)) markGrowthFreeClaimed(client,action);
    if (!growthFreeClaimed(client,action)) throw Error('成长助力礼包领取结果待确认');
    ledger.confirm(ticket);
    report({label:action.label,ok:true,status:'confirmed'});
  } catch (error) {
    const rejected = error.prompt && error.request === action.request;
    if (error.notSent || rejected) ledger.cancel(ticket);
    report({label:action.label,ok:false,status:error.notSent?'notSent':rejected?'rejected':'unknown',error:error.message});
  }
  return true;
}
