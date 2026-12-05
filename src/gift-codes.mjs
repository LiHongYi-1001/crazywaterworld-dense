import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATA_DIR } from './accounts.mjs';
import { hasReward } from './activity-actions.mjs';
import { rewardData } from './missing-rewards.mjs';
import { beijingDay } from './automation-settings.mjs';
import { giftCodeCatalog } from './gift-code-catalog.mjs';
import { readLedgerJson, scopedBusinessFile, writeLedgerJson } from './business-ledger-store.mjs';

const messages = {
  GIFT_CODE_EXPIRED:'礼包码已过期', GIFT_CODE_INVALID:'礼包码无效',
  GIFT_CODE_USED:'该账号已兑换', GIFT_CODE_BATCH_USED:'已领取同批次礼包',
  GIFT_CODE_USED_BY_OTHER:'已由其他账号兑换', GIFT_CODE_EXPIRED_OR_NOT_YET:'不在兑换有效期',
  GIFT_CODE_EXCEED_LIMIT:'已达到兑换上限', GIFT_CODE_TOO_MANY_REQUESTS:'请求过于频繁'
};
const SEND_GAP_MS = 700;
const active = new Map();
export const GIFT_LIMIT_WAIT_MS = 300_000;
const rateLimit = messages.GIFT_CODE_TOO_MANY_REQUESTS;
const finalRejections = new Set([
  messages.GIFT_CODE_EXPIRED, messages.GIFT_CODE_BATCH_USED, messages.GIFT_CODE_USED_BY_OTHER,
]);
// 限频范围未知，所以发送跨账号串行并保持间隔；账号各自排队，某账号忙时不会挡住其他账号。
let sendTail = Promise.resolve();
function throughSendGate(work) {
  const run = sendTail.then(work);
  sendTail = run.catch(()=>{}).then(()=>sleep(SEND_GAP_MS));
  return run;
}
export function parseCodes(input) {
  if(typeof input!=='string'||input.length>12000)throw Error('请输入不超过100个礼包码');
  const codes=[...new Set(input.trim().split(/[\s,，;；]+/u).filter(Boolean))];
  if(!codes.length||codes.length>100||codes.some(c=>c.length>128))throw Error('每批1至100个不同的礼包码，每个最多128个字符');
  return codes;
}
const fileFor = id => scopedBusinessFile(path.join(DATA_DIR, 'gift-codes-' + encodeURIComponent(id) + '.json'),{account:id});
function store(id, rows) {
  writeLedgerJson(fileFor(id), rows);
}
function read(id) {
  const rows = readLedgerJson(fileFor(id), []);
  if(!Array.isArray(rows))throw Error('兑换记录格式异常');
  // 服务被中断时，已落盘的发送意图不能被当成未兑换再发一次。
  for(const r of rows) {
    if(r.status==='sending') Object.assign(r,{status:'unknown',detail:'连接中断，未取得奖励确认'});
    if(r.status==='queued') Object.assign(r,{status:'skipped',detail:'服务已停止，尚未发送'});
  }
  return rows;
}
export const pendingGiftCodeJob = id => active.get(id)?.done;
export function giftCodeStatus(id) {
  const job=active.get(id);
  return {running:!!job, rows:job?.rows??read(id)};
}
export function giftCodeSummary(id) {
  const {running,rows}=giftCodeStatus(id);
  const latest=rows.filter(r=>r.batch&&r.batch===rows[0].batch);
  const counts={};
  for(const r of latest)counts[r.status]=(counts[r.status]??0)+1;
  return {running,total:latest.length,counts};
}
function codeRestrictions(rows, now) {
  const completed = new Set(), pending = new Map(), rejected = new Map();
  let limitedAt = -Infinity;
  for (const row of rows) {
    if (row.status === 'success' || row.status === 'used' || (row.status === 'skipped' && row.detail === '已有兑换记录，未重发')) completed.add(row.code);
    if (row.status === 'unknown' || (row.status === 'skipped' && row.detail === '上次结果待确认，未重发')) pending.set(row.code, '上次结果待确认');
    if (['sending','queued'].includes(row.status) && !pending.has(row.code)) pending.set(row.code, '正在处理');
    if (row.status !== 'rejected') continue;
    const reason = Object.hasOwn(messages, row.reasonCode) ? messages[row.reasonCode] : row.detail || '上一批被服务器拒绝';
    if (reason === rateLimit) {
      const at = Date.parse(row.at);
      if (Number.isFinite(at)) limitedAt = Math.max(limitedAt, at);
    } else if (!rejected.has(row.code)) {
      rejected.set(row.code, reason);
    }
  }
  return (code, retry = false) => {
    if (completed.has(code)) return { reason:'已兑换' };
    if (pending.has(code)) return { reason:pending.get(code) };
    if (now - limitedAt < GIFT_LIMIT_WAIT_MS) return { reason:'请求过于频繁，等待冷却' };
    const reason = rejected.get(code);
    if (!reason) return null;
    if (finalRejections.has(reason)) return { reason };
    return retry ? null : { reason, retryable:true };
  };
}

function validatedRetryCodes(input, codes) {
  if (!Array.isArray(input) || input.length > codes.length || input.some(code => !codes.includes(code)))
    throw Error('重试码须在本轮的礼包码中');
  return new Set(input);
}

export function previewGiftCodeBatch(targets, input, { retryCodes = [], now = Date.now() } = {}) {
  const codes = parseCodes(input), retry = validatedRetryCodes(retryCodes, codes);
  const items = codes.map(code => ({ code, ready:[], skipped:[] }));
  let ready = 0;
  for (const {id, blocked} of targets) {
    const status = blocked ? null : giftCodeStatus(id);
    const restriction = status && codeRestrictions(status.rows, now);
    for (const item of items) {
      const denied = blocked ? {reason:blocked} : status.running ? {reason:'账号已有一批正在兑换'}
        : restriction(item.code, retry.has(item.code));
      if (denied) item.skipped.push({ id, ...denied });
      else { item.ready.push(id); ready++; }
    }
  }
  return { items, ready, skipped:codes.length * targets.length - ready };
}

export function giftCodeCandidates(accountIds, now = Date.now(), catalog = giftCodeCatalog) {
  const blocked = accountIds.map(id => {
    const {running,rows} = giftCodeStatus(id);
    return running ? () => true : codeRestrictions(rows, now);
  });
  const { source, updatedAt, rows } = catalog;
  const seen = new Set(), today = beijingDay(now);
  const candidates = [];
  for (const [code, collectedAt, expiresAt] of rows) {
    if (seen.has(code) || (blocked.length && blocked.every(restriction => restriction(code))) || (expiresAt && expiresAt < today)) continue;
    seen.add(code);
    candidates.push({ code, collectedAt, expiresAt: expiresAt ?? null });
  }
  return { source, updatedAt, candidates };
}
export function startGiftCodes(id,input,dispatch,shared={stop:''},{
  shouldContinue = () => true, retryCodes = [], now = Date.now(),
} = {}) {
  if(active.has(id))throw Error('该账号已有一批正在兑换');
  const codes=parseCodes(input), retry=validatedRetryCodes(retryCodes, codes);
  const history=read(id), restrict=codeRestrictions(history, now);
  const eligible=codes.filter(code=>!restrict(code, retry.has(code)));
  const skipped=codes.length-eligible.length;
  if (!eligible.length) return { rows:history, planned:0, skipped, done:Promise.resolve() };

  const batch=randomUUID(), time=new Date().toISOString();
  const rows=eligible.map(code=>({batch, code, at:time, status:'queued', detail:'等待兑换'}));
  const job={rows:[...rows,...history], planned:rows.length, skipped};
  store(id,job.rows);
  active.set(id,job);
  async function run(){
    let stop='';
    for(const r of rows){
      if(r.status!=='queued')continue;
      stop||=shared.stop || (!shouldContinue() ? '自动兑换已暂停，尚未发送' : '');
      if(stop){Object.assign(r,{status:'skipped',detail:stop});continue;}
      try {
        await dispatch((client,enabled)=>throughSendGate(async()=>{
          const allowed = () => shouldContinue() && enabled?.() !== false;
          stop||=shared.stop || (!shouldContinue() ? '自动兑换已暂停，尚未发送' : '');
          if(stop){Object.assign(r,{status:'skipped',detail:stop});return;}
          if(enabled?.()===false)throw Error('账号连接已变化');
          Object.assign(r,{at:new Date().toISOString(),status:'sending',detail:'等待服务器回包'});
          store(id,job.rows);
          try {
            const reply=rewardData(await client.request('GotGiftCodeRequest',{giftCode:r.code},'GotRewardResponse',8000,{
              beforeSend: () => {
                if (!allowed()) throw Object.assign(new Error('兑换条件已变化，尚未发送'), { notSent:true });
                return true;
              },
            }));
            if(!hasReward(reply))throw Error('未取得可核对的奖励明细');
            const rewards=(reply.reward?.asset??[]).map(a=>a.id+' ×'+a.num);
            for(const [k,label] of Object.entries({hero:'英雄',antique:'藏品',equipIds:'装备',badge:'徽章',tickets:'券',supply:'补给'})){
              if(reply[k]?.length)rewards.push(label+' ×'+reply[k].length);
            }
            Object.assign(r,{status:'success',detail:rewards.join('、')});
          }catch(error){
            const name=client.promptNames?.[error.prompt?.prompt];
            if (error.notSent) {
              Object.assign(r, { status:'skipped', detail:'兑换条件已变化，尚未发送' });
              stop = r.detail;
            } else if(error.prompt && error.request==='GotGiftCodeRequest'){
              Object.assign(r,{status:name==='GIFT_CODE_USED'?'used':'rejected',reasonCode:name,detail:messages[name]||('服务器拒绝，提示码 '+error.prompt.prompt)});
              if(name==='GIFT_CODE_TOO_MANY_REQUESTS'){stop='服务器限频，尚未发送';shared.stop='同批其他账号触发服务器限频，尚未发送';}
            }else{
              Object.assign(r,{status:'unknown',detail:'未取得可核对的奖励回包，请核对游戏内记录'});stop='前一码结果待确认，尚未发送';
            }
          }
        }));
      }catch(error){
        if(r.status==='queued')Object.assign(r,{status:'skipped',detail:'账号连接不可用（'+error.message+'），尚未发送'});
        stop='批次中断，尚未发送';
      }
      store(id,job.rows);
    }
    store(id,job.rows);
  }
  job.done=run().finally(()=>active.delete(id));
  return job;
}
// 账号连接失败或结果未知只停该账号；限频才让同批尚未发送的账号一起停手。
export function startGiftCodeBatch(targets,input,{ retryCodes = [], now = Date.now(), enterAccount } = {}) {
  validatedRetryCodes(retryCodes, parseCodes(input));
  const shared={stop:''};
  return targets.map(({id,dispatch,blocked})=>{
    let release;
    try {
      if(blocked)throw Error(blocked);
      release = enterAccount?.(id);
      const job=startGiftCodes(id,input,dispatch,shared,{retryCodes,now});
      const done = release ? job.done.finally(release) : job.done;
      return {id,accepted:job.planned>0,planned:job.planned,skipped:job.skipped,done};
    } catch(error) {
      release?.();
      return {id,accepted:false,error:error.message,...(error.code && {code:error.code})};
    }
  });
}
