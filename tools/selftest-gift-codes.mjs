import assert from 'node:assert/strict';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import vm from 'node:vm';
process.env.CW_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'cw-gift-codes-'));
const {startGiftCodes,startGiftCodeBatch,giftCodeStatus,giftCodeSummary,giftCodeCandidates,previewGiftCodeBatch,GIFT_LIMIT_WAIT_MS}=await import('../src/gift-codes.mjs');
const {giftCodeCatalog}=await import('../src/gift-code-catalog.mjs');
const {loadProtocol}=await import('../src/proto.mjs');
const p=loadProtocol(), sent=[];
const client={promptNames:p.Prompt,async request(name,body,response){
  assert.equal(name,'GotGiftCodeRequest');assert.equal(response,'GotRewardResponse');
  const {giftCode}=p[name].decode(p[name].encode(body).finish());sent.push(giftCode);
  if(giftCode==='无效')throw Object.assign(Error(),{request:name,prompt:{prompt:p.Prompt.GIFT_CODE_INVALID}});
  if(giftCode==='限频')throw Object.assign(Error(),{request:name,prompt:{prompt:p.Prompt.GIFT_CODE_TOO_MANY_REQUESTS}});
  if(giftCode==='超时')throw Error('timeout');
  return p[response].decode(p[response].encode({reward:{asset:[{id:'RUBY',num:10}]}}).finish());
}};
const send=fn=>fn(client);
const first=startGiftCodes('a','成功，成功\n无效 超时 停止',send);assert.throws(()=>startGiftCodes('a','其他',send),/正在兑换/);
await first.done;
assert.deepEqual(giftCodeStatus('a').rows.map(r=>r.status),['success','rejected','unknown','skipped']);
assert.deepEqual(sent,['成功','无效','超时']);assert.match(giftCodeStatus('a').rows[0].detail,/10/);
await startGiftCodes('a','成功 超时 限频 后续',send).done;
assert.deepEqual(sent,['成功','无效','超时','限频']);assert.equal(giftCodeStatus('b').rows.length,0);
const file=path.join(process.env.CW_DATA_DIR,'gift-codes-a.json');
const rows=JSON.parse(fs.readFileSync(file));rows.push({code:'中断',status:'sending'},{code:'未发送',status:'queued'});fs.writeFileSync(file,JSON.stringify(rows));
assert.deepEqual(giftCodeStatus('a').rows.slice(-2).map(r=>r.status),['unknown','skipped']);
assert.throws(()=>startGiftCodes('b',' ',send));

const catalogDay = Date.parse('2026-11-13T22:00:00+08:00');
const catalog = giftCodeCandidates([], catalogDay);
assert.equal(catalog.updatedAt.slice(0,10), '2026-09-23');
assert.equal(catalog.candidates.length, 106);
assert.equal(new Set(catalog.candidates.map(row => row.code)).size, 106);
const dated = catalog.candidates.find(row => row.expiresAt);
assert(dated && dated.collectedAt);
assert(giftCodeCandidates([],Date.parse(dated.expiresAt+'T23:59:59+08:00')).candidates.some(r=>r.code===dated.code));
assert(!giftCodeCandidates([],Date.parse(dated.expiresAt+'T23:59:59+08:00')+1000).candidates.some(r=>r.code===dated.code));
const knownExpired = giftCodeCatalog.rows.find(row=>row[2]&&row[2]<'2026-11-13')[0];
assert(!catalog.candidates.some(row => row.code === knownExpired));

const { createGiftCodeLibrary,parseXiaomiGiftCodes } = await import('../src/gift-code-library.mjs');
function xiaomiPage(lines, additional = []) {
  const post = { viewpointId:'official-1',userInfo:{uuid:1672495402},createTime:Date.parse('2026-11-18T08:00:00+08:00'),
    mixedContent:{horizontal:lines.map(content=>({verticalInRow:[{contentType:1,content}]}))} };
  const state={gameId:62416703,game:{official:{viewpoints:{infos:[post]}}},communityGroup:[post,...additional]};
  return '<script>window.__INITIAL_STATE__='+JSON.stringify(state)+';</script>';
}
const sourceArticle = xiaomiPage(['礼包码：测试公共码（有效期至2026/12/1）']);
const sampleXiaomi = xiaomiPage(['3K7G8C※有效期至2026/11/30点击头像-礼包码-输入兑换','无关公告编号', '礼包码：','社区中文码'],
  [{viewpointId:'reader',userInfo:{userId:777},createTime:Date.now(),content:'礼包码：玩家广告'}]);
assert.deepEqual(parseXiaomiGiftCodes(sampleXiaomi).rows, [['3K7G8C','2026-11-18','2026-11-30'],['社区中文码','2026-11-18',null]]);
assert.throws(()=>parseXiaomiGiftCodes(sampleXiaomi.replace('62416703','123')), /游戏或公告/);
assert.throws(()=>parseXiaomiGiftCodes(xiaomiPage(['公告正文'])), /未找到/);
assert.throws(()=>parseXiaomiGiftCodes('<html>读取失败</html>'), /小米社区/);
const wikiCodes = [
  {code:'测试Wiki码',status:'valid',expires_at:'2026-11-19T08:01:00'},
  {code:'测试公共码',status:'valid'},
  {code:'等待复核码',status:'pending_review'},
  {code:'未来生效码',status:'valid',starts_at:'2026-11-19T08:05:00+08:00'},
];
let libraryTime = Date.parse('2026-11-19T07:59:55+08:00'), nextSync, syncCount = 0, sourceAvailable = true, wikiAvailable = true;
const library = createGiftCodeLibrary({
  now:() => libraryTime,
  setTimer:(run, delay) => { nextSync = { run, delay }; return nextSync; },
  clearTimer:() => { nextSync = null; },
  fetcher:async url => {
    syncCount++;
    if (url.includes('game-wiki.cn')) return wikiAvailable ? Response.json({codes:wikiCodes}) : new Response('', {status:503});
    return sourceAvailable ? new Response(sourceArticle) : new Response('', {status:503});
  },
});
assert.equal(library.addManual('用户甲','手动A，手动B\n手动A'),2);
assert.equal(library.addManual('用户甲','手动A'),0);
const manualRow = library.view('用户甲').rows.find(([code])=>code==='手动B');
assert.equal(manualRow[3],true);
assert.equal(manualRow[4],new Date(libraryTime).toISOString());
assert(!library.view('用户乙').rows.some(([code])=>code==='手动B'));
libraryTime += 5000;
library.start();
assert.equal(nextSync.delay,0);
nextSync.run();
await library.refresh({ daily:true });
assert.equal(syncCount,2);
assert.equal(nextSync.delay,3600_000);
const hasCode = code => library.view('用户乙').rows.some(([value])=>value===code);
const original = library.view('用户乙');
assert.equal(original.rows.filter(([code])=>code==='测试公共码').length,1);
assert(hasCode('测试Wiki码'));
assert(!hasCode('等待复核码') && !hasCode('未来生效码'));
await library.refresh({ daily:true });
assert.equal(syncCount,2);
wikiAvailable = false;
libraryTime += 1000;
await library.refresh();
const partial = library.view('用户乙');
assert.equal(partial.sources[1].lastSuccessAt, original.sources[1].lastSuccessAt);
assert(partial.sources[1].lastError);
assert.notEqual(partial.sources[0].lastSuccessAt, original.sources[0].lastSuccessAt);
assert.equal(partial.rows.find(([code])=>code==='测试Wiki码')[4],original.sources[1].lastSuccessAt);
assert.equal(partial.rows.find(([code])=>code==='测试公共码')[4],partial.sources[0].lastSuccessAt);
assert(hasCode('测试Wiki码'));
sourceAvailable = false;
await assert.rejects(library.refresh(),/来源暂时不可用/);
assert(hasCode('测试公共码') && hasCode('测试Wiki码'));
assert(library.view('用户甲').lastError);
libraryTime = Date.parse('2026-11-19T08:02:00+08:00');
assert(!hasCode('测试Wiki码'), '已缓存的 Wiki 码也应遵守具体到期时刻');
await library.close();

{
  const directory = path.join(process.env.CW_DATA_DIR,'library-upgrade');
  fs.mkdirSync(directory);
  const file = path.join(directory,'gift-code-library.json');
  const legacyAt = '2026-11-18T00:00:00.000Z';
  const legacy = {rows:[['历史游侠码','2026-11-18',null]], lastSyncedAt:legacyAt,
    wiki:{rows:[{code:'历史Wiki码',startsAt:null,expiresAt:null}],updatedAt:legacyAt,lastSyncedAt:legacyAt}};
  fs.writeFileSync(file,JSON.stringify(legacy));
  let time = Date.parse('2026-11-19T08:00:00+08:00'), article = ['新同步码'], wiki = ['新同步码'];
  let articleOnline=true,wikiOnline=true,failedReads=0;
  const make=() => createGiftCodeLibrary({
    directory, now:()=>time, fetcher:async url=>{
      if (url.includes('game-wiki.cn')) {
        if (!wikiOnline) { failedReads++; return new Response('',{status:503}); }
        return Response.json({codes:wiki.map(code=>({code,status:'valid'}))});
      }
      if (!articleOnline) { failedReads++; return new Response('',{status:503}); }
      return new Response(xiaomiPage(article.map(code=>'礼包码：'+code)));
    },
  });
  const current=make(), read=()=>current.view('用户甲',{includeHistory:true});
  const row=(data,code)=>data.historyRows.find(item=>item.code===code);
  const available=(data,code)=>giftCodeCandidates([],time,data).candidates.some(item=>item.code===code);
  const before=read();
  assert.equal(before.newCount,0);
  assert.deepEqual(before.syncHistory,[]);
  assert.equal(row(before,'历史游侠码').firstSeenAt,null);
  assert.equal(row(before,'历史Wiki码').firstSeenAt,null);
  assert.equal(before.sources[0].name,'小米游戏中心');
  assert.equal(before.sources[0].lastSuccessAt,null,'旧来源时间不能算作小米公告已同步');
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),legacy,'读取旧文件不写迁移数据');

  assert.deepEqual(await Promise.all([current.refresh({daily:true}),current.refresh()]),[1,1],'两源同码只计一个新增，并发请求共用结果');
  const first = read(), firstStamp = new Date(time).toISOString();
  assert.equal(first.newCount,1);
  assert.deepEqual(first.syncHistory,[{
    at:firstStamp,daily:true,addedCodes:['新同步码'],archivedCodes:['历史Wiki码'],failedSources:[],
  }]);
  assert.equal(first.historyRows[0].code,'新同步码');
  assert.equal(row(first,'新同步码').firstSeenAt,firstStamp);
  assert.equal(row(first,'历史游侠码').syncedAt,legacyAt);
  assert.equal(row(first,'历史Wiki码').state,'历史');
  assert(available(first,'历史游侠码')&&!available(first,'历史Wiki码'),'替换渠道时保留最后一次成功的旧源快照');
  assert(available(first,'新同步码'));

  time+=60000;
  assert.equal(await current.refresh(),0,'相同内容复刷无新增');
  const second=read();
  assert.equal(second.newCount,1,'当日反复刷新后仍可以找到今日新码');
  assert.equal(row(second,'新同步码').firstSeenAt,firstStamp);
  assert.equal(row(second,'新同步码').syncedAt,firstStamp,'未变化的礼包码保留原同步时间');
  assert.equal(second.lastSyncedAt,new Date(time).toISOString());
  assert.deepEqual(second.syncHistory[0],{at:second.lastSyncedAt,daily:false,addedCodes:[],archivedCodes:[],failedSources:[]});
  assert.deepEqual(second.syncHistory[1],first.syncHistory[0]);

  // 下次同步遇到某渠道失败，已保存记录仍可读，另一渠道新增可计数。
  time=Date.parse('2026-11-20T08:00:00+08:00');
  wikiOnline=false;
  article=['次日码','历史游侠码'];
  assert.equal(await current.refresh({daily:true}),1);
  const third=read();
  assert.equal(third.newCount,1);
  assert.equal(third.historyRows[0].code,'次日码');
  assert.equal(row(third,'新同步码').firstSeenAt,firstStamp);
  assert.equal(row(third,'历史游侠码').isNew,false,'旧码复现沿用历史记录');
  assert(available(third,'历史游侠码'));
  assert.equal(failedReads,1);
  assert.match(third.lastError,/Wiki/);
  assert.equal(third.syncHistory[0].daily,true);
  assert.deepEqual(third.syncHistory[0].addedCodes,['次日码']);
  assert.deepEqual(third.syncHistory[0].archivedCodes,[],'单渠道失败保留该渠道旧快照');
  assert.deepEqual(third.syncHistory[0].failedSources,['疯狂水世界 Wiki']);
  assert.equal(row(third,'历史游侠码').syncedAt,legacyAt);

  // 另一来源后续也移除该码时，历史仍保有入库和最后同步；候选视图只用当前来源。
  time+=60000;
  wikiOnline=true;
  wiki=['次日码'];
  assert.equal(await current.refresh(),0);
  const restarted=make().view('用户甲',{includeHistory:true});
  assert.equal(row(restarted,'新同步码').state,'历史');
  assert.equal(row(restarted,'新同步码').firstSeenAt,firstStamp);
  assert.equal(row(restarted,'新同步码').isNew,false);
  assert(!available(restarted,'新同步码'));
  assert(!make().view('用户甲').historyRows,'候选和自动兑换入口保持当前视图');
  assert.equal(restarted.historyRows.filter(item=>item.code==='次日码').length,1);
  assert.equal(restarted.syncHistory.length,4);
  assert.deepEqual(restarted.syncHistory[0].archivedCodes,['新同步码']);
  assert.deepEqual(restarted.syncHistory.at(-1),first.syncHistory[0]);

  time+=60000;
  article=['历史游侠码','次日码（有效期至2026/12/1）'];
  assert.equal(await current.refresh(),0,'有效期变化不计为新码');
  const changed=read();
  assert.equal(row(changed,'次日码').expiresAt,'2026-12-01');
  assert.equal(row(changed,'次日码').syncedAt,changed.lastSyncedAt);
  assert.equal(row(changed,'次日码').firstSeenAt,row(third,'次日码').firstSeenAt);
  assert.equal(row(changed,'历史游侠码').syncedAt,legacyAt);

  article=['历史游侠码'];wiki=[];time+=60000;
  assert.equal(await current.refresh(),0);
  assert(available(read(),'次日码'),'公告滚出首页后，仍在有效期内的发行方礼包继续可用');

  time+=60000;
  articleOnline=wikiOnline=false;
  await assert.rejects(current.refresh(),/来源暂时不可用/);
  const failed=read();
  assert.deepEqual(failed.historyRows,changed.historyRows);
  assert.deepEqual(failed.syncHistory[0].failedSources,['小米游戏中心','疯狂水世界 Wiki']);
  assert.deepEqual(failed.syncHistory[0].addedCodes,[]);
  assert.deepEqual(failed.syncHistory[0].archivedCodes,[]);
  await current.close();
  console.log('通过：同步保留历史，重复刷新保留原时间，旧码复现与有效期调整不算新增，重启可追溯批次');
}

{
  const account='gift-plan-test', partner='gift-plan-partner', file=path.join(process.env.CW_DATA_DIR,'gift-codes-'+account+'.json');
  const at=new Date(Date.now()-GIFT_LIMIT_WAIT_MS-2000).toISOString();
  const original=[
    {batch:'old',code:'试过上限',status:'rejected',detail:'已达到兑换上限',at},
    {batch:'old',code:'历史已兑',status:'success',detail:'金币',at},
    {batch:'old',code:'结果待确认',status:'unknown',detail:'超时',at},
    {batch:'old',code:'服务器已过期',status:'rejected',detail:'礼包码已过期',at},
  ];
  fs.writeFileSync(file,JSON.stringify(original));
  const codes='试过上限 历史已兑 结果待确认 服务器已过期 新码';
  const plan=previewGiftCodeBatch([{id:account},{id:partner}],codes);
  assert.equal(plan.ready,6);
  assert.equal(plan.skipped,4);
  assert.deepEqual(plan.items[0].ready,[partner],'同一码仍可给另一角色兑换');
  assert(plan.items[0].skipped[0].retryable);
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).length,original.length,'预览不写记录');
  const catalog={rows:codes.split(' ').map(code=>[code])};
  assert.equal(giftCodeCandidates([account],Date.now(),catalog).candidates.length,1);
  assert.equal(giftCodeCandidates([account,partner],Date.now(),catalog).candidates.length,5);

  const sentBefore=sent.length;
  const [result]=startGiftCodeBatch([{id:account,dispatch:send}],codes);
  assert.equal(result.planned,1);assert.equal(result.skipped,4);
  await result.done;
  assert.deepEqual(sent.slice(sentBefore),['新码']);
  const after=giftCodeStatus(account).rows;
  assert.equal(after.length,original.length+1,'重复过滤只进汇总');
  const unsubscribed=startGiftCodes(account,'试过上限 历史已兑',send);
  assert.equal(unsubscribed.planned,0);assert.equal(unsubscribed.skipped,2);
  await unsubscribed.done;
  assert.deepEqual(giftCodeStatus(account).rows,after,'空清单不生成批次');

  const retry=['试过上限','历史已兑','结果待确认','服务器已过期'];
  const retryPlan=previewGiftCodeBatch([{id:account}],retry.join(' '),{retryCodes:retry});
  assert.equal(retryPlan.ready,1,'显式重试只解开可重试拒绝');
  await startGiftCodes(account,retry.join(' '),send,undefined,{retryCodes:retry}).done;
  assert.deepEqual(sent.slice(sentBefore),['新码','试过上限']);
  assert.throws(()=>previewGiftCodeBatch([{id:account}],'新码',{retryCodes:['未入清单']}),/须在本轮/);

  const limited='gift-plan-rate',limitedAt=Date.now();
  fs.writeFileSync(path.join(process.env.CW_DATA_DIR,'gift-codes-'+limited+'.json'),
    JSON.stringify([{code:'触发限频',status:'rejected',detail:'请求过于频繁',at:new Date(limitedAt).toISOString()}]));
  assert.equal(previewGiftCodeBatch([{id:limited}],'触发限频 其他码',{now:limitedAt,retryCodes:['触发限频']}).ready,0);
  assert.equal(previewGiftCodeBatch([{id:limited}],'触发限频 其他码',{now:limitedAt+GIFT_LIMIT_WAIT_MS}).ready,2);
  console.log('通过：按角色过滤旧记录、限制与冷却、只读预览及无新任务时不写入');
}

const wait=ms=>new Promise(r=>setTimeout(r,ms));
const statuses=id=>giftCodeStatus(id).rows.map(r=>r.status);
const log=[];let inFlight=0;
function fakeClient(id,outcomes={}){
  return {id,sent:[],connected:true,promptNames:p.Prompt,stop(){this.connected=false;},async request(name,body,response){
    assert.equal(name,'GotGiftCodeRequest');assert.equal(response,'GotRewardResponse');
    const {giftCode}=p[name].decode(p[name].encode(body).finish());
    this.sent.push(giftCode);log.push({id,code:giftCode,at:Date.now()});
    assert.equal(++inFlight,1,'不同账号的兑换请求不能同时在途');
    await wait(5);await this.onSend?.();inFlight--;
    if(outcomes[giftCode]==='limit')throw Object.assign(Error(),{request:name,prompt:{prompt:p.Prompt.GIFT_CODE_TOO_MANY_REQUESTS}});
    if(outcomes[giftCode]==='timeout')throw Error('timeout');
    return p[response].decode(p[response].encode({reward:{asset:[{id:'RUBY',num:1}]}}).finish());
  }};
}
const target=(client,extra={})=>({id:client.id,dispatch:fn=>fn(client,()=>true),...extra});

const { createGiftCodeAutomation } = await import('../src/gift-code-automation.mjs');
const autoClient = fakeClient('automatic-fixture');
const autoFile = path.join(process.env.CW_DATA_DIR, 'gift-codes-automatic-fixture.json');
fs.writeFileSync(autoFile, JSON.stringify([{ code:'结果未明', status:'unknown' },{ code:'已领礼包', status:'success' }]));
let online = false, clock = Date.now();
const automatic = createGiftCodeAutomation({ now:() => clock,
  library:{ view(owner) {
    assert.equal(owner,'owner-a');
    return { rows:[['结果未明'], ['已领礼包'], ['已过期码', null, '2000-01-01'], ['自动甲'], ['自动乙']] };
  } },
  targets:() => [target(autoClient, { owner:'owner-a', ready:() => online })],
});
assert.equal(automatic.enabled('owner-a',autoClient.id), false);
automatic.setEnabled('owner-b',autoClient.id,true);
online = true;
await automatic.check();
assert.deepEqual(autoClient.sent,[],'其他系统用户的自动开关不生效');
automatic.setEnabled('owner-a',autoClient.id,true);
online = false;
await automatic.check();
assert.deepEqual(autoClient.sent,[],'断线时不进入兑换队列');
online = true;
autoClient.onSend = () => automatic.setEnabled('owner-a',autoClient.id,false);
await automatic.check();
assert.deepEqual(autoClient.sent,['自动甲'],'关闭后停止余码，已领取、已过期和待确认的码不发送');
assert.deepEqual(statuses(autoClient.id),['success','skipped','unknown','success']);
clock += 300_001;
autoClient.onSend = null;
automatic.setEnabled('owner-a',autoClient.id,true);
await automatic.check();
assert.deepEqual(autoClient.sent,['自动甲','自动乙'],'重新开启只检查未发的码');
await automatic.close();

{
  const directory = path.join(process.env.CW_DATA_DIR, 'hourly-gift-library');
  const owner = 'hourly-owner', newCode = '整点同步新码';
  const notifications = [];
  let time = Date.parse('2026-11-24T23:55:00+08:00'), next, published = [], fetches = 0;
  const makeLibrary = () => createGiftCodeLibrary({
    directory, now:() => time,
    setTimer:(run, delay) => (next = { run, delay }), clearTimer:() => { next = null; },
    onSync:() => notifications.push(hourlyLibrary.view(owner,{includeHistory:true}).syncHistory[0]),
    fetcher:async url => {
      fetches++;
      return url.includes('game-wiki.cn') ? Response.json({ codes:published }) : new Response(sourceArticle);
    },
  });
  let hourlyLibrary = makeLibrary();
  async function runScheduledSync() {
    time += next.delay;
    next.run();
    return hourlyLibrary.refresh({ daily:true });
  }
  hourlyLibrary.start();
  assert.equal(next.delay,0);
  await runScheduledSync();
  assert.equal(next.delay,300_000,'启动补查后仍在下一个北京时间整点同步');
  assert.equal(fetches,2);
  assert.equal(notifications[0]?.at,new Date(time).toISOString(),'启动补查在结果落盘后通知');
  await hourlyLibrary.close();
  hourlyLibrary = makeLibrary();
  hourlyLibrary.start();
  assert.equal(await runScheduledSync(),0);
  assert.equal(fetches,2,'同一小时重启不重复同步渠道');
  assert.equal(notifications.length,1,'本时段跳过时不重复通知');

  const on = fakeClient('hourly-on'), off = fakeClient('hourly-off');
  const known = hourlyLibrary.view(owner).rows.map(([code])=>({ code, status:'success' }));
  for (const account of [on,off])
    fs.writeFileSync(path.join(process.env.CW_DATA_DIR, 'gift-codes-'+account.id+'.json'),JSON.stringify(known));
  const redemption = createGiftCodeAutomation({ directory, now:() => time, library:hourlyLibrary,
    targets:() => [on,off].map(account=>target(account,{ owner, ready:() => true })),
  });
  redemption.setEnabled(owner,on.id,true);
  await redemption.check();
  assert.deepEqual(on.sent,[],'源端尚未发布时不安排兑换');
  published = [{ code:newCode, status:'valid' }];
  assert.equal(await runScheduledSync(),1);
  assert.equal(next.delay,3600_000);
  assert.deepEqual(hourlyLibrary.view(owner,{includeHistory:true}).syncHistory[0].addedCodes,[newCode]);
  assert.deepEqual(notifications.at(-1)?.addedCodes,[newCode]);
  await redemption.check();
  assert.deepEqual(on.sent,[newCode]);
  assert.deepEqual(off.sent,[]);
  assert.deepEqual(giftCodeStatus(on.id).rows.slice(0,1).map(({code,status})=>[code,status]),[[newCode,'success']]);

  assert.equal(await runScheduledSync(),0);
  assert.deepEqual(notifications.at(-1)?.addedCodes,[],'无新增也通知，页面可显示最新同步时间');
  await redemption.check();
  assert.deepEqual(on.sent,[newCode],'下一整点同步同码不重发');
  assert.deepEqual(off.sent,[]);
  await redemption.close();
  await hourlyLibrary.close();
  console.log('通过：整点同步、同小时重启去重、新码自动兑换与回执、关闭账号跳过、下个整点不重兑');
}

const ok=fakeClient('m-ok'),broken=fakeClient('m-broken'),slow=fakeClient('m-unknown',{二:'timeout'}),last=fakeClient('m-last');
log.length=0;
const independent=startGiftCodeBatch([
  target(ok),
  target(broken,{dispatch(){throw Error('登录失败');}}),
  target(slow),
  {id:'m-paused',blocked:'账号已暂停托管'},
  target(last),
],'一 二 三');
assert.deepEqual(independent.map(r=>r.accepted),[true,true,true,false,true]);
assert.equal(independent[3].error,'账号已暂停托管');
await Promise.all(independent.filter(r=>r.accepted).map(r=>r.done));
assert.deepEqual(statuses('m-ok'),['success','success','success']);
assert.deepEqual(statuses('m-broken'),['skipped','skipped','skipped'],'一个账号连不上只影响它自己');
assert.deepEqual(statuses('m-unknown'),['success','unknown','skipped'],'结果未知只停该账号余码');
assert.deepEqual(statuses('m-last'),['success','success','success']);
assert.deepEqual(statuses('m-paused'),[],'被拦下的账号不留记录');
assert.match(giftCodeStatus('m-broken').rows[0].detail,/登录失败/,'记录里能看到失败原因');
assert.deepEqual(broken.sent,[]);assert.deepEqual(slow.sent,['一','二']);
const gaps=log.slice(1).map((row,i)=>row.at-log[i].at);
assert(gaps.every(gap=>gap>=650),'跨账号发送也要保持间隔：'+gaps);

assert.deepEqual(giftCodeSummary('m-unknown'),{running:false,total:3,counts:{success:1,unknown:1,skipped:1}});
await startGiftCodeBatch([target(ok)],'四').at(0).done;
assert.deepEqual(giftCodeSummary('m-ok'),{running:false,total:1,counts:{success:1}},'汇总只算最新一批');
assert.deepEqual(giftCodeSummary('m-empty'),{running:false,total:0,counts:{}});

const limited=fakeClient('l-first',{甲:'limit'}),after=fakeClient('l-after'),nextUp=fakeClient('l-next');
const limitRun=startGiftCodeBatch([target(limited),target(after),target(nextUp)],'甲 乙');
await Promise.all(limitRun.map(r=>r.done));
assert.deepEqual(limited.sent,['甲']);assert.deepEqual(after.sent,[]);assert.deepEqual(nextUp.sent,[]);
assert.deepEqual(statuses('l-first'),['rejected','skipped']);
assert.deepEqual(statuses('l-after'),['skipped','skipped']);
assert.match(giftCodeStatus('l-after').rows[0].detail,/限频/);
await startGiftCodeBatch([target(after)],'甲 乙').at(0).done;
assert.deepEqual(after.sent,['甲','乙'],'限频未发送的码之后可以重新提交');
const unaffected=fakeClient('l-later');
await startGiftCodeBatch([target(unaffected)],'甲').at(0).done;
assert.deepEqual(unaffected.sent,['甲'],'限频状态只作用于当批');

let open=true;const holder=fakeClient('e-holder'),closing=fakeClient('e-closing');
const closingRun=startGiftCodeBatch([target(holder),target(closing,{dispatch:fn=>fn(closing,()=>open)})],'丙');
open=false;
await Promise.all(closingRun.map(r=>r.done));
assert.deepEqual(closing.sent,[],'排队等发送期间账号失效，不能再发');
assert.deepEqual(statuses('e-closing'),['skipped']);

const busy=fakeClient('r-busy'),free=fakeClient('r-free');
let release;const busyJob=startGiftCodes('r-busy','丁',fn=>new Promise(r=>{release=r;}).then(()=>fn(busy)));
const overlap=startGiftCodeBatch([target(busy),target(free)],'戊');
assert.equal(overlap[0].accepted,false);assert.match(overlap[0].error,/正在兑换/);assert.equal(overlap[1].accepted,true);
await overlap[1].done;release();await busyJob.done;assert.deepEqual(busy.sent,['丁']);
assert.throws(()=>startGiftCodeBatch([target(fakeClient('v-empty'))],'  '),/每批/);
assert(!fs.existsSync(path.join(process.env.CW_DATA_DIR,'gift-codes-v-empty.json')),'输入无效时任何账号都不开始');

const accountRow=(id,extra={})=>({id,label:'账号'+id,url:'ws://127.0.0.1:1',login:{},...extra});
fs.writeFileSync(path.join(process.env.CW_DATA_DIR,'accounts.json'),JSON.stringify({version:1,activeId:'h1',accounts:[
  accountRow('h1',{source:'alipay',lastSeen:{nickname:'礼包测试角色',worldId:4001000708}}),
  accountRow('h2',{automation:{paused:true,enabled:false}}),
  accountRow('h3',{source:'alipay',label:null,lastSeen:{nickname:'无备注测试角色',worldId:4001000708}}),
  accountRow('h4'),accountRow('h5'),accountRow('h6'),
]}));
// Fail offline if any test path attempts login; never open a game WebSocket.
const {GameClient}=await import('../src/client.mjs');
const originalConnect=GameClient.prototype.connect;
GameClient.prototype.connect=async function(){throw Error('离线模拟登录失败');};
const {createConsole}=await import('../src/server.mjs');
const {PAGE}=await import('../src/page.mjs');
await bindConsoleFixtureGuests();
const app=createConsole({port:0,giftCodeTimers:{now:()=>Date.parse('2026-11-19T07:00:00+08:00')},
  giftCodeFetch:async()=>new Response(sourceArticle)});await app.listen();
try {
  const root='http://127.0.0.1:'+app.server.address().port;
  const post=(route,body,headers={})=>fetch(root+route,{method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json',...headers}});
  const list=async()=>(await (await fetch(root+'/api/gift-codes/accounts')).json()).accounts;
  const settled=async ids=>{for(let i=0;i<200;i++){const rows=await list();if(rows.filter(a=>ids.includes(a.id)).every(a=>!a.running))return rows;await wait(50);}throw Error('批次未结束');};
  const before=await list();
  assert.deepEqual(before.map(a=>[a.id,a.paused,a.connected,a.total]),[['h1',false,false,0],['h2',true,false,0],['h3',false,false,0],['h4',false,false,0],['h5',false,false,0],['h6',false,false,0]]);
  assert.equal(before[0].title,'账号h1');
  assert.equal(before[2].title,'无备注测试角色');
  assert(before.every(row=>row.automatic===false));
  assert.equal((await post('/api/gift-codes/automatic?account=h1',{confirm:true,enabled:true})).status,200);
  assert.equal((await list()).find(row=>row.id==='h1').automatic,true);
  assert.equal((await post('/api/gift-codes/automatic?account=h1',{confirm:true,enabled:false})).status,200);

  const [doneCode, usedCode, unknownCode, sentCode, oldCode, batchUsed, retryCode] = catalog.candidates.map(row=>row.code);
  const h1File=path.join(process.env.CW_DATA_DIR,'gift-codes-h1.json');
  const h3File=path.join(process.env.CW_DATA_DIR,'gift-codes-h3.json');
  fs.writeFileSync(h1File,JSON.stringify([
    {code:doneCode,status:'success'},{code:usedCode,status:'used'},{code:oldCode,status:'rejected',detail:'礼包码已过期'},
    {code:batchUsed,status:'rejected',detail:'已领取同批次礼包'},{code:retryCode,status:'skipped'},
  ]));
  fs.writeFileSync(h3File,JSON.stringify([{code:unknownCode,status:'unknown'},{code:sentCode,status:'sending'}]));
  const h1Before=fs.readFileSync(h1File),h3Before=fs.readFileSync(h3File);
  const candidates=async query=>{
    const response=await fetch(root+'/api/gift-codes/candidates?'+query);
    assert.equal(response.status,200);return response.json();
  };
  const one=await candidates('selected=h1');
  const many=await candidates('selected=h1&selected=h3&selected=h1');
  const codes = result => new Set(result.candidates.map(row=>row.code));
  for (const code of [doneCode,usedCode,oldCode,batchUsed]) assert.equal(codes(one).has(code),false);
  for (const code of [unknownCode,sentCode]) {
    assert.equal(codes(one).has(code),true);
    assert.equal(codes(many).has(code),true,'至少有一个账号还能尝试时保留候选码');
  }
  for (const code of [doneCode,usedCode,oldCode,batchUsed]) assert.equal(codes(many).has(code),true);
  assert.equal(codes(many).has(retryCode),true);
  assert.equal(many.updatedAt,library.view('用户甲').updatedAt);
  assert.equal(many.source,library.view('用户甲').source);
  assert((await fetch(root+'/api/gift-codes/candidates?selected=nobody')).status>=400);
  assert.deepEqual(fs.readFileSync(h1File),h1Before);
  assert.deepEqual(fs.readFileSync(h3File),h3Before);
  fs.writeFileSync(h3File,JSON.stringify([{code:doneCode,status:'success'}]));
  assert(!codes(await candidates('selected=h1&selected=h3')).has(doneCode),'所有选中账号都兑过才隐藏');
  const add = await post('/api/gift-codes/library/manual',{confirm:true,codes:'接口测试手动码\n接口测试手动码'});
  assert.equal(add.status,200);
  assert.equal((await add.json()).added,1);
  assert(codes(await candidates('selected=h1')).has('接口测试手动码'));
  assert(codes(await candidates('selected=h3')).has('接口测试手动码'));
  const refreshed = await post('/api/gift-codes/library/refresh',{confirm:true});
  assert.equal(refreshed.status,200);
  assert((await refreshed.json()).rows.some(([code])=>code==='测试公共码'));
  assert.equal(app.sessions.get('h1')?.client ?? null,null);
  assert.equal(app.sessions.get('h3')?.client ?? null,null);
  fs.unlinkSync(h1File);
  fs.unlinkSync(h3File);

  const c1=fakeClient('h1');
  Object.assign(app.sessions.get('h1'),{client:c1,player:{}});
  assert.equal((await post('/api/gift-codes/redeem',{confirm:true,codes:'甲',accounts:['h1']},{origin:'http://evil.example'})).status>=400,true);
  assert.equal((await post('/api/gift-codes/redeem',{codes:'甲',accounts:['h1']})).status>=400,true,'缺少确认不发送');
  assert.equal((await post('/api/gift-codes/redeem',{confirm:true,codes:'甲',accounts:[]})).status>=400,true);
  assert.equal((await post('/api/gift-codes/redeem',{confirm:true,codes:' ',accounts:['h1']})).status>=400,true);
  const allBlocked=await post('/api/gift-codes/redeem',{confirm:true,codes:'甲',accounts:['h2','nobody']});
  assert.equal(allBlocked.status>=400,true);
  assert.equal(allBlocked.status,403);
  assert.match((await allBlocked.json()).error,/批量操作包含不属于当前用户的游戏账号/);
  assert.deepEqual(c1.sent,[]);

  const mixed=await post('/api/gift-codes/redeem',{confirm:true,codes:'甲 乙',accounts:['h1','h2','h1','h3']});
  assert.equal(mixed.status,200);
  const reply=await mixed.json();
  assert.equal(reply.accepted,2,'重复勾选按一个账号计');
  assert.deepEqual(reply.results.map(r=>[r.id,r.accepted]),[['h1',true],['h2',false],['h3',true]]);
  assert(reply.results.every(r=>!('done' in r)&&!('session' in r)&&!('dispatch' in r)),'内部对象不进响应');
  assert.equal(app.sessions.get('h2').client,null,'已暂停账号不登录');
  await settled(['h1','h3']);
  assert.deepEqual(c1.sent,['甲','乙']);
  assert.deepEqual(statuses('h1'),['success','success']);
  assert.deepEqual(statuses('h3'),['skipped','skipped'],'登录失败的账号只记未发送');
  assert.deepEqual(statuses('h2'),[]);
  const done=await list();
  assert.deepEqual(done.find(a=>a.id==='h1').counts,{success:2});
  assert.equal(done.find(a=>a.id==='h1').connected,true);
  const records=await (await fetch(root+'/api/gift-codes?account=h1')).json();
  assert.deepEqual(records.rows.map(r=>r.code),['甲','乙']);

  const legacy=await post('/api/gift-codes/redeem?account=h1',{confirm:true,codes:'旧版单账号'});
  assert.equal(legacy.status,200,'旧单账号请求不传accounts仍可兑换');
  assert.equal((await legacy.json()).accepted,true,'保留旧API accepted布尔响应');
  await settled(['h1']);
  assert.deepEqual(c1.sent,['甲','乙','旧版单账号']);
  const selectedLegacy=await post('/api/gift-codes/redeem?account=h2',{confirm:true,codes:'暂停旧版'});
  assert.equal(selectedLegacy.status>=400,true,'旧API继续遵守账号暂停保护');
  const activeLegacy=await post('/api/gift-codes/redeem',{confirm:true,codes:'当前账号旧版'});
  assert.equal(activeLegacy.status,200,'无account参数时保持当前账号语义');
  await settled(['h1']);
  assert.deepEqual(c1.sent,['甲','乙','旧版单账号','当前账号旧版']);

  for(const [id,leave] of [
    ['h4',()=>post('/api/accounts/remove',{confirm:true,id:'h4'})],
    ['h5',()=>post('/api/accounts/pause?account=h5',{paused:true})],
  ]){
    const client=fakeClient(id),session=app.sessions.get(id);
    Object.assign(session,{client,player:{}});
    let open;session.queueTail=new Promise(r=>{open=r;});
    assert.equal((await post('/api/gift-codes/redeem',{confirm:true,codes:'丙',accounts:[id]})).status,200);
    assert.equal((await leave()).status,200);
    open();
    for(let i=0;i<100&&giftCodeStatus(id).running;i++)await wait(20);
    assert.deepEqual(client.sent,[],id+' 排队期间被删除或暂停后不能发送');
    assert.deepEqual(statuses(id),['skipped']);
    assert(session.client===client||session.client===null,id+' 不能被重新登录');
  }
  assert.equal(app.sessions.has('h4'),false);

  const resumed=fakeClient('h6'),resumedSession=app.sessions.get('h6');
  GameClient.prototype.connect=async function(){
    Object.defineProperty(this,'connected',{get:()=>!this.stopping});
    this.send=()=>{};
    this.request=async name=>({OnWaterRequest:{building:[]},AllItemRequest:{items:[]}})[name]??{};
    return {playerInfo:{worldId:1,playerId:6}};
  };
  let resumeRequest;
  resumed.onSend=async()=>{
    assert.equal((await post('/api/accounts/pause?account=h6',{paused:true})).status,200);
    resumeRequest=post('/api/accounts/pause?account=h6',{paused:false});
  };
  Object.assign(resumedSession,{client:resumed,player:{}});
  assert.equal((await post('/api/gift-codes/redeem',{confirm:true,codes:'丁 戊',accounts:['h6']})).status,200);
  await settled(['h6']);
  assert.equal((await resumeRequest).status,200);
  assert.deepEqual(resumed.sent,['丁'],'中途暂停再恢复后不继续发送余码');
  assert.deepEqual(statuses('h6'),['success','skipped']);
  assert.ok(resumedSession.client?.connected && resumedSession.client!==resumed,'显式恢复托管后使用新的连接');

  for(const script of PAGE.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g))new vm.Script(script[1]);
  for(const id of ['gift-account-list','gift-select-all','gift-select-none','gift-selected-count','gift-record-account','gift-code-start'])assert.equal((PAGE.match(new RegExp('id="'+id+'"','g'))??[]).length,1,id);
} finally { await app.close(); GameClient.prototype.connect=originalConnect; }
console.log('礼包码测试通过：真实协议编解码、逐码核验、去重、限频、超时、重启、账号隔离、多账号批量、发送前复查。');
