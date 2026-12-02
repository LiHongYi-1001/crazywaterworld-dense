import { exactAutomationId, automationWireId } from './automation-policy.mjs';
import { boundMailAttachmentsOnly, sceneVerification } from './scene-verification.mjs';

const ES_READ = 1, ES_NEW = 2;
const pendingByClient = new WeakMap();
const request = 'QuickGotReadEmailRequest';
const label = '邮件附件';
const skip = (reason, status = 'waiting') => ({ taskKey: 'mail', label, skipped: true, status, reason });
const unknown = error => ({ taskKey: 'mail', label: '邮件领取结果待确认', ok: false, status: 'unknown', sent: true, error });

export async function readMailbox(client, enabled = () => true, timeout = 8000) {
  const mails = new Map();
  let expected;
  for (let pageNo = 0; pageNo < 100; pageNo++) {
    if (!enabled()) return null;
    const reply = await client.request('EmailBoxRequest', { pageNo }, 'EmailBoxResponse', timeout);
    if (!enabled()) return null;
    if (!Array.isArray(reply?.email)) throw new Error('邮箱列表未完整返回');
    const total = reply.total ?? (reply.email.length ? NaN : 0);
    if (!Number.isSafeInteger(total) || total < 0) throw new Error('邮箱总数未确认');
    expected ??= total;
    if (total !== expected) throw new Error('邮箱总数在分页时变化，等待重新同步');
    for (const mail of reply.email) {
      const id = exactAutomationId(mail?.emailId);
      if (!id || mails.has(id)) throw new Error('邮箱分页存在缺失或重复标识，等待重新同步');
      mails.set(id, mail);
    }
    if (mails.size > expected) throw new Error('邮箱总数与列表不一致，等待重新同步');
    if (mails.size === expected) return mails;
    if (!reply.email.length) throw new Error('邮箱后续页未完整返回');
  }
  throw new Error('邮箱分页超过检查上限');
}

function mailConfirmed(target, mailbox) {
  const row=mailbox.get(target.id);
  return !!row && (!target.attachment || row.got === true) && (!target.unread || row.status === ES_READ);
}

export async function claimMail(client, { enabled = () => true, timeout = 8000, source = '挂机', attachmentsOnly } = {}) {
  if (client.connected === false || !enabled()) return skip('邮件领取已暂停');
  let state = pendingByClient.get(client);
  if (state?.busy) return skip('邮件领取正在核对');
  if (!state) pendingByClient.set(client, state = { pending:new Map() });
  state.busy = true;
  try {
    const journal=sceneVerification(client,'mail',undefined,source), epoch=client.connectionEpoch;
    const sameRole=()=>client.connected!==false && client.connectionEpoch===epoch && (!journal||journal.isCurrent());
    const mailMode=()=>attachmentsOnly??boundMailAttachmentsOnly(client), onlyAttachments=mailMode();
    const allowed=()=>sameRole()&&enabled()&&mailMode()===onlyAttachments;
    const before=await readMailbox(client,allowed,timeout);
    if(!before||!allowed())return skip('邮件领取已暂停');

    // 旧版一条 mailbox 凭据可能包含多封。邮件消失不证明领取成功，但只占用当时那批编号。
    const pending=journal?journal.pending():[...state.pending.values()];
    const held=new Set(), recovered=[];
    let recoveredCount=0;
    for(const record of pending){
      if(!record.targets?.length || record.targets.some(t=>!exactAutomationId(t?.id)))throw Error('旧邮件凭据未包含可核实的邮件编号');
      for(const target of record.targets)held.add(target.id);
      if(record.targets.every(target=>mailConfirmed(target,before))){
        recovered.push(record);
        recoveredCount+=record.targets.length;
      }
    }
    const transition=async(records,status,evidence)=>{
      if(journal)await journal.batch(records.map(r=>({command:'transition',id:r.id,status,evidence})));
      else if(['confirmed','canceled','rejected'].includes(status))for(const r of records)state.pending.delete(r.id);
    };
    if(recovered.length)await transition(recovered,'confirmed',{source:'邮箱列表回读',result:'已核对原邮件'});
    const targets=[...before].map(([id,mail])=>({id,unread:mail.status===ES_NEW,attachment:!!mail.attachment&&mail.got!==true}))
      .filter(t=>!held.has(t.id)&&(t.attachment||!onlyAttachments&&t.unread));
    if(!targets.length){
      if(recoveredCount)return {taskKey:'mail',label:'已回读确认前次 '+recoveredCount+' 封邮件',ok:true,status:'confirmed',processed:recoveredCount};
      if(pending.length)return skip('前次邮件领取待回读确认，暂无其他可领邮件');
      return {...skip(onlyAttachments?'当前没有未领附件':'当前没有未读邮件或未领附件','empty'),scanned:before.size};
    }
    if(!allowed())return skip('邮件领取已暂停');
    const claimed=[],sent=[];
    let rejected=0,lastRejection;
    for(const target of targets){
      if(!allowed())break;
      // 游戏客户端在邮件列表和详情页都使用单个 int64 编号。只有轮到该封才登记发送意图。
      const [ticket]=journal?await journal.batch([{command:'prepare',facts:{
        request,label,targets:[target],target:'邮件 '+target.id
      }}]):[{id:target.id}];
      if(!ticket)continue;
      const record={id:ticket.id,targets:[target]};
      if(!journal)state.pending.set(record.id,record);
      try{
        await client.sendWatch(request,{emailId:[automationWireId(target.id)],all:false},{window:400,beforeSend:allowed});
        claimed.push(record);sent.push(record);
      }catch(error){
        if(error.notSent){
          await transition([record],'canceled',{source:'发送前取消'});
          break;
        }
        if(error.prompt&&error.request===request){
          await transition([record],'rejected',{source:'服务器明确拒绝'});
          rejected++;lastRejection=error.message;continue;
        }
        claimed.push(record); // 已有发送意图；只有本封的回读能确定结果。
      }
    }
    if(!claimed.length){
      if(rejected)return {taskKey:'mail',label,ok:false,status:'rejected',error:lastRejection};
      return skip(allowed()?'本批邮件已有领取记录，等待邮箱更新':'邮件领取已暂停');
    }
    try{
      if(sent.length)await transition(sent,'sent',{source:'按编号领取邮件'});
      const after=await readMailbox(client,sameRole,timeout);
      const confirmed=[],missing=[];
      for(const record of claimed)(after&&sameRole()&&mailConfirmed(record.targets[0],after)?confirmed:missing).push(record);
      if(confirmed.length)await transition(confirmed,'confirmed',{source:'邮箱列表回读',result:'已按编号核对'});
      if(missing.length){
        await transition(missing,'unknown',{source:'邮箱列表回读',result:'原邮件状态尚未确认'});
        return unknown('已核对 '+confirmed.length+'/'+claimed.length+' 封，等待下次读取邮箱');
      }
      const attachments=claimed.filter(r=>r.targets[0].attachment).length;
      if(rejected)return {taskKey:'mail',label,ok:false,status:'rejected',processed:claimed.length,attachments,
        error:'已确认 '+claimed.length+' 封，另有 '+rejected+' 封被拒绝：'+lastRejection};
      return {taskKey:'mail',label:'邮件已确认处理 '+claimed.length+' 封（附件 '+attachments+' 封）',ok:true,status:'confirmed',sent:true,
        processed:claimed.length,attachments,scanned:before.size};
    }catch(error){
      await transition(claimed,'unknown',{source:'邮箱状态未完整返回'}).catch(()=>{});
      return unknown(error.message);
    }
  }finally{
    state.busy=false;
    if(!state.pending.size)pendingByClient.delete(client);
  }
}
