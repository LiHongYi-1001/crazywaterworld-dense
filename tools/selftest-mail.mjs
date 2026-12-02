import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-mail-'));
process.env.CW_DATA_DIR = directory;
const { loadProtocol } = await import('../src/proto.mjs');
const { claimMail, readMailbox } = await import('../src/mail.mjs');
const { claimRewards } = await import('../src/claim-rewards.mjs');
const { runAction } = await import('../src/actions.mjs');
const protocol = loadProtocol();
const wire = (name, value) => protocol[name].decode(protocol[name].encode(value).finish());
const letter = (index, pending = false) => ({ emailId: (9007199254740993n + BigInt(index)).toString(), status: pending ? 2 : 1, got: !pending, attachment: {} });
function fixture(mails = [letter(0, true)]) {
  const f = { mails, reads: [], writes: [], sentIds:[], update: true, afterRead: null, afterWrite: null };
  f.client = {
    async request(name, body, response) {
      assert.equal(name, 'EmailBoxRequest'); assert.equal(response, 'EmailBoxResponse');
      f.reads.push(body.pageNo);
      const result = wire(response, { total: f.mails.length, email: f.mails.slice(body.pageNo * 10, (body.pageNo + 1) * 10) });
      f.afterRead?.(body.pageNo); return result;
    },
    async sendWatch(name, body, options) {
      assert.equal(name, 'QuickGotReadEmailRequest');
      const message=wire(name,body);assert.equal(message.all,false);
      const ids=message.emailId.map(id=>id.toString());assert.equal(ids.length,1);
      f.beforeSend?.();
      if (!options.beforeSend()) throw Object.assign(Error('未发送'), { notSent: true });
      f.writes.push(name);
      f.ids=ids;f.sentIds.push(...ids);
      f.onSend?.(ids[0]);
      if (f.update) for (const mail of f.mails) if(ids.includes(mail.emailId)) { mail.got = true; mail.status = 1; }
      f.afterWrite?.();
    },
  };
  return f;
}
let passed = 0;
const check = async (name, run) => { await run(); console.log('通过：' + name); passed++; };
try {
  await check('后页附件按精确编号领取，回读全部分页确认', async () => {
    const f = fixture(Array.from({ length: 21 }, (_, i) => letter(i, i === 20)));
    const result = await claimMail(f.client);
    assert.equal(result.ok, true); assert.equal(result.attachments, 1); assert.equal(result.scanned, 21);
    assert.deepEqual(f.reads, [0, 1, 2, 0, 1, 2]); assert.equal(f.writes.length, 1);
  });
  await check('大整数邮件标识无精度丢失', async () => {
    const f = fixture([letter(0), letter(1, true)]);
    const box = await readMailbox(f.client);
    assert.deepEqual([...box.keys()], ['9007199254740993', '9007199254740994']);
  });
  await check('空邮箱和已读无附件邮件不发送写请求', async () => {
    for (const mails of [[], [{ emailId: '1', status: 1, got: false }]]) {
      const f = fixture(mails); assert.equal((await claimMail(f.client)).status, 'empty'); assert.equal(f.writes.length, 0);
    }
  });
  await check('未读无附件邮件按游戏规则标为已读', async () => {
    const f = fixture([{ emailId: '1', status: 2, got: false }]);
    const result = await claimMail(f.client); assert.equal(result.processed, 1); assert.equal(result.attachments, 0); assert.equal(result.ok, true);
  });
  await check('仅领附件通过挂机/手动共同入口保留纯通知未读',async()=>{
    for(const source of ['挂机','手动']){
      const f=fixture([{emailId:'101',status:2,got:false},letter(2,true)]);
      const settings={dailies:{mailAttachmentsOnly:true}};
      const results=await claimRewards(f.client,protocol,null,undefined,k=>k==='mail',undefined,undefined,undefined,{settings,source});
      assert.equal(results[0].processed,1);assert.deepEqual(f.ids,[letter(2).emailId]);assert.equal(f.mails[0].status,2);
      assert.equal((await claimMail(f.client,{attachmentsOnly:true})).status,'empty');
    }
  });
  await check('一批中可确认的按封结案，旧邮件消失不阻新邮件',async()=>{
    const f=fixture([letter(1,true),letter(2,true)]);
    f.update=false;f.afterWrite=()=>Object.assign(f.mails[1],{status:1,got:true});
    assert.match((await claimMail(f.client)).error,/已核对 1\/2/);
    f.mails=[letter(2),letter(3,true)];f.update=true;f.afterWrite=null;
    assert.equal((await claimMail(f.client)).status,'confirmed');assert.deepEqual(f.ids,[letter(3).emailId]);
    f.mails=[letter(1,true),letter(3)];assert.equal((await claimMail(f.client)).status,'waiting');assert.deepEqual(f.sentIds,[1,2,3].map(i=>letter(i).emailId));
  });
  await check('单封拒绝或无回执时仍按编号处理之后两封，旧未知不重复发送',async()=>{
    for(const refused of [true,false]){
      const f=fixture([letter(5,true),letter(6,true),letter(7,true)]);
      f.onSend=id=>{if(id===letter(5).emailId)throw Object.assign(Error('模拟单封异常'),refused?{prompt:{prompt:1},request:'QuickGotReadEmailRequest'}:{});};
      const first=await claimMail(f.client);assert.equal(first.status,refused?'rejected':'unknown');
      assert.deepEqual(f.sentIds,[5,6,7].map(i=>letter(i).emailId));assert(f.mails[1].got&&f.mails[2].got);
      f.onSend=null;await claimMail(f.client);assert.equal(f.writes.length,refused?4:3);
    }
  });
  await check('请求未改变邮箱时不误报成功或立即重发', async () => {
    const f = fixture(); f.update = false;
    const result = await claimMail(f.client); assert.equal(result.ok, false); assert.equal(result.status, 'unknown'); assert.equal(f.writes.length, 1);
    assert.match((await claimMail(f.client)).reason, /待回读确认/);
    assert.equal(f.writes.length, 1);
    Object.assign(f.mails[0], { status: 1, got: true });
    assert.equal((await claimMail(f.client)).status, 'confirmed');
    assert.equal(f.writes.length, 1);
  });
  await check('发送结果不明后可由完整邮箱状态确认', async () => {
    const f = fixture(); f.afterWrite = () => { throw Error('模拟发送超时'); };
    assert.equal((await claimMail(f.client)).status, 'confirmed'); assert.equal(f.writes.length, 1);
  });
  await check('回读失败不会误报成功', async () => {
    const f = fixture(); const read = f.client.request;
    f.client.request = (...args) => { if (f.writes.length) throw Error('模拟回读失败'); return read(...args); };
    assert.equal((await claimMail(f.client)).status, 'unknown'); assert.equal(f.writes.length, 1);
  });
  await check('分页重复或中途缺页时不根据半份邮箱写入', async () => {
    for (const duplicate of [true, false]) {
      const f = fixture(Array.from({ length: 11 }, (_, i) => letter(i, true)));
      f.client.request = async (_name, body) => wire('EmailBoxResponse', { total: 11, email: body.pageNo === 0 || duplicate ? f.mails.slice(0, 10) : [] });
      await assert.rejects(claimMail(f.client), /重复|完整/); assert.equal(f.writes.length, 0);
    }
  });
  await check('缺少标识或总数时不写入', async () => {
    for (const reply of [{ email: [{ status: 2 }], total: 1 }, { email: [{ emailId: '1', status: 2 }] }]) {
      const f = fixture(); f.client.request = async () => reply;
      await assert.rejects(claimMail(f.client), /标识|总数/); assert.equal(f.writes.length, 0);
    }
  });
  await check('分页期间关闭立即停止，已发送后仍只读核对', async () => {
    let enabled = true; const f = fixture(Array.from({ length: 11 }, (_, i) => letter(i, true)));
    f.afterRead = () => { enabled = false; };
    assert.equal((await claimMail(f.client, { enabled: () => enabled })).skipped, true); assert.equal(f.writes.length, 0); assert.deepEqual(f.reads, [0]);
    enabled = true; const sent = fixture(); sent.afterWrite = () => { enabled = false; };
    assert.equal((await claimMail(sent.client, { enabled: () => enabled })).status, 'confirmed'); assert.equal(sent.writes.length, 1);
  });
  await check('读取门后发送前撤销时释放本次待确认记录', async () => {
    let enabled = true;
    const f = fixture();
    f.beforeSend = () => { enabled = false; };
    assert.equal((await claimMail(f.client, { enabled: () => enabled })).skipped, true);
    assert.equal(f.writes.length, 0);
    f.beforeSend = null;
    enabled = true;
    assert.equal((await claimMail(f.client, { enabled: () => enabled })).status, 'confirmed');
    assert.equal(f.writes.length, 1);
  });
  await check('CLI动作与一键领取共用分页确认，不能绕过授权', async () => {
    const f = fixture(); await assert.rejects(runAction(f.client, protocol, 'emailQuickGet'), /changes account/); assert.equal(f.reads.length, 0);
    const result = await runAction(f.client, protocol, 'emailQuickGet', {}, { allowMutate: true });
    assert.equal(result.body.status, 'confirmed'); assert.equal(f.writes.length, 1);
    const unknown = fixture(); unknown.update = false;
    await assert.rejects(runAction(unknown.client, protocol, 'emailQuickGet', {}, { allowMutate: true }), /等待下次读取邮箱/);
  });
  await check('挂机报告保留未确认状态且不妨碍其他模块', async () => {
    const f = fixture(); f.update = false;
    const results = await claimRewards(f.client, protocol, null, undefined, key => key === 'mail');
    assert.equal(results[0].taskKey, 'mail'); assert.equal(results[0].status, 'unknown'); assert.equal(results[0].ok, false);
  });
  await check('SQLite 重开后新旧疑单均只拦原编号，同一新邮件并行只发一次',async()=>{
    const {startSceneLedgers,bindSceneVerification,sceneVerification}=await import('../src/scene-verification.mjs');
    const role={worldId:'23',playerId:'98765'},account='qa-mail';
    let scene=startSceneLedgers(directory);
    const bind=f=>bindSceneVerification(f.client,{account,player:()=>role,ledgers:scene});
    try{
      const f=fixture([letter(10,true),letter(11,true),letter(12,true)]);bind(f);
      const oldTarget={id:letter(10).emailId,unread:true,attachment:true};
      const legacy=sceneVerification(f.client,'mail','mailbox');
      const old=await legacy.prepare({request:'QuickGotReadEmailRequest',label:'邮件附件',targets:[oldTarget],target:'旧批次'});
      await legacy.transition(old,'unknown');
      f.update=false;f.afterWrite=()=>Object.assign(f.mails[2],{got:true,status:1});
      assert.equal((await claimMail(f.client)).status,'unknown');assert.deepEqual(f.sentIds,[letter(11).emailId,letter(12).emailId]);
      assert.equal(sceneVerification(f.client,'mail',undefined).pending().length,2);
      await scene.close();scene=startSceneLedgers(directory);
      const shared=[letter(11,true),letter(12,true),letter(13,true)],a=fixture(shared),b=fixture(shared);
      bind(a);bind(b);
      await Promise.all([claimMail(a.client),claimMail(b.client)]);
      assert.equal(a.writes.length+b.writes.length,1);
      assert.deepEqual(a.ids??b.ids,[letter(13).emailId],'已经确认、仍待确认、旧批次记录都不会重发');
      const pending=sceneVerification(a.client,'mail',undefined).pending();
      assert.deepEqual(pending.map(r=>r.scope).sort(),['mail:'+letter(11).emailId,'mailbox'].sort());
      assert(pending.every(r=>r.status==='unknown'));
      a.mails=[letter(10),letter(11),letter(13)];await claimMail(a.client);
      assert.equal(sceneVerification(a.client,'mail',undefined).pending().length,0);
    }finally{await scene.close();}
  });
  await check('独立 CLI 入口遵守已选角色邮件策略，并与控制台共享邮件分库',async()=>{
    const {bindCliMail}=await import('../src/scene-verification.mjs');
    const {loadAutomationSettings,saveAutomationSettings,defaultSettings}=await import('../src/automation-settings.mjs');
    const id='mail-cli',role={worldId:'23',playerId:'3123'};
    const pref=defaultSettings();pref.dailies.mailAttachmentsOnly=true;saveAutomationSettings(id,pref,{revision:0});
    const f=fixture([{emailId:'29',status:2},letter(28,true)]);f.update=false;
    const bind=client=>bindCliMail(client,{directory,account:id,player:()=>role,mailAttachmentsOnly:()=>loadAutomationSettings(id).settings.dailies.mailAttachmentsOnly});
    let close=bind(f.client);
    try{await assert.rejects(runAction(f.client,protocol,'emailQuickGet',{},{allowMutate:true}),/等待下次/);assert.deepEqual(f.sentIds,[letter(28).emailId]);}
    finally{await close();}
    const g=fixture([...f.mails,letter(30,true)]);close=bind(g.client);
    try{await runAction(g.client,protocol,'emailQuickGet',{},{allowMutate:true});assert.deepEqual(g.sentIds,[letter(30).emailId]);assert.equal(g.mails[0].status,2);}
    finally{await close();}
  });
  console.log(`邮件专项 ${passed}/${passed} 通过`);
} finally { fs.rmSync(directory, { recursive: true, force: true }); }
