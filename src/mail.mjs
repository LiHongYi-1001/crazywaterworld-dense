import { exactAutomationId } from './automation-policy.mjs';
import { sceneVerification } from './scene-verification.mjs';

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

function confirmMail(targets, mailbox) {
  return targets.filter(target => {
    const row = mailbox.get(target.id);
    return row && (!target.attachment || row.got === true) && (!target.unread || row.status === ES_READ);
  }).length;
}

export async function claimMail(client, { enabled = () => true, timeout = 8000, source = '挂机' } = {}) {
  const allowed = () => client.connected !== false && enabled();
  if (!allowed()) return skip('邮件领取已暂停');
  let state = pendingByClient.get(client);
  if (state?.busy) return skip('邮件领取正在核对');
  if (!state) pendingByClient.set(client, state = {});
  const journal = sceneVerification(client,'mail','mailbox',source);
  state.busy = true;
  try {
    const before = await readMailbox(client, allowed, timeout);
    if (!before || !allowed()) return skip('邮件领取已暂停');
    const saved = journal?.pending()[0], pending = saved?.targets ?? state.pending;
    if (pending) {
      if (confirmMail(pending, before) !== pending.length) return skip('前次邮件领取待回读确认', 'waiting');
      const processed = pending.length;
      await journal?.transition(saved,'confirmed',{source:'邮箱列表回读',result:processed+' 封已处理'});
      state.pending = null;
      return { taskKey: 'mail', label: `已回读确认前次 ${processed} 封邮件`, ok: true, status: 'confirmed', processed };
    }
    const targets = [...before].map(([id, mail]) => ({ id, unread: mail.status === ES_NEW, attachment: !!mail.attachment && mail.got !== true }))
      .filter(row => row.unread || row.attachment);
    if (!targets.length) return { ...skip('当前没有未读邮件或未领附件', 'empty'), scanned: before.size };
    const ticket = await journal?.prepare({ request,label,targets,target:targets.length+' 封邮件' });
    if (!journal) state.pending = targets;
    try {
      await client.sendWatch(request, { all: true }, { window: 400, beforeSend: allowed });
      await journal?.transition(ticket,'sent');
    }
    catch (error) {
      if (error.notSent) {
        await journal?.transition(ticket,'canceled',{source:'发送前取消'});
        state.pending = null; return skip('邮件领取已暂停');
      }
      if (error.prompt && error.request === request) {
        await journal?.transition(ticket,'rejected',{source:'服务器明确拒绝'});
        state.pending = null; throw error;
      }
      await journal?.transition(ticket,'unknown',{source:'邮件领取回包未确认'}).catch(()=>{});
    }
    try {
      const after = await readMailbox(client, () => client.connected !== false, timeout);
      const confirmed = after ? confirmMail(targets, after) : 0;
      if (confirmed !== targets.length) {
        await journal?.transition(ticket,'unknown',{source:'邮箱列表回读',result:`已核对 ${confirmed}/${targets.length} 封`});
        return unknown(`已核对 ${confirmed}/${targets.length} 封，等待下次读取邮箱`);
      }
      await journal?.transition(ticket,'confirmed',{source:'邮箱列表回读',result:targets.length+' 封已处理'});
      state.pending = null;
      const attachments = targets.filter(row => row.attachment).length;
      return { taskKey: 'mail', label: `邮件已确认处理 ${targets.length} 封（附件 ${attachments} 封）`, ok: true, status: 'confirmed', sent: true,
        processed: targets.length, attachments, scanned: before.size };
    } catch (error) {
      await journal?.transition(ticket,'unknown',{source:'邮箱状态未完整返回'}).catch(()=>{});
      return unknown(error.message);
    }
  } finally {
    state.busy = false;
    if (!state.pending) pendingByClient.delete(client);
  }
}
