// 两个真实浏览器页面、隔离目录和回环服务。所有游戏回包均为模拟。
import './offline-test-guard.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {createTestArtifactDirectory} from './test-artifacts.mjs';
import {findLinuxBrowser} from '../src/linux-browser.mjs';

const root=createTestArtifactDirectory('manual-tabs');
process.env.CW_DATA_DIR=root;
const {saveStore}=await import('../src/accounts.mjs');
const {initializeAdmin}=await import('../src/system-auth-store.mjs');
const {createAccountOwnership,GUEST_OWNER}=await import('../src/account-ownership.mjs');
const {createConsole}=await import('../src/server.mjs');
const {MANUAL_REFRESH_HEADER,resourceSource}=await import('../src/account-resource-limits.mjs');
const {GameClient}=await import('../src/client.mjs');
GameClient.prototype.connect=async()=>{throw Error('隔离测试禁止连接游戏');};
const password='Tabs-Local-Only-2026';
await initializeAdmin(root,'fixture-admin',password);
saveStore({version:1,activeId:'a',accounts:['a','b'].map(id=>({id,label:'模拟 '+id,url:'ws://127.0.0.1:1',login:{},automation:{enabled:false}}))});
const ownership=createAccountOwnership(root);
for (const id of ['a','b']) ownership.bindLegacy(id,GUEST_OWNER);
const app=createConsole({host:'127.0.0.1',port:0}), base=await app.listen();
const pending=[], sent=[];
let browser, wakeGift;
const until=async check=>{
  const end=Date.now()+8000;
  while (!await check()) { if (Date.now()>end) assert.fail('等待跨页验收条件超时'); await sleep(15); }
};
try {
  const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify({username:'fixture-admin',password})});
  const auth=await login.json(), headers={origin:base,'content-type':'application/json',cookie:login.headers.get('set-cookie').split(';')[0],'x-system-csrf':auth.csrf};
  const policy=async limit=>{
    const res=await fetch(base+'/api/system/resource-limits',{method:'POST',headers,body:JSON.stringify({automationConcurrency:1,manualConcurrency:limit,accountsPerUser:2})});
    assert.equal(res.status,200); await res.json();
  };
  for (const id of ['a','b']) {
    const res=await fetch(base+'/api/settings?account='+id);assert(res.ok);await res.arrayBuffer();
    const session=app.sessions.get(id);
    session.claiming={then(done){if (resourceSource()==='manual') pending.push({id,done}); else done();}};
    session.overviewRead=Promise.resolve({ok:true});
  }
  app.server.prependListener('request',req=>{
    if (req.headers[MANUAL_REFRESH_HEADER]==='1') sent.push(new URL(req.url,base).pathname);
  });
  const executable=process.argv[2] || (process.platform==='linux' ? findLinuxBrowser() : [
    chromium.executablePath(),
    path.join(process.env.PROGRAMFILES || '', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
  ].find(file=>fs.existsSync(file)));
  browser=await chromium.launch({executablePath:executable,headless:true,args:['--host-resolver-rules=MAP cw-quota.test 127.0.0.1','--no-proxy-server']});
  for(const host of ['127.0.0.1','cw-quota.test']) {
    const context=await browser.newContext(), visibleRequests=[];
    context.on('request',r=>{if (r.headers()[MANUAL_REFRESH_HEADER]==='1') visibleRequests.push(new URL(r.url()).pathname);});
    const pages=await Promise.all([context.newPage(),context.newPage()]);
    const url=base.replace('127.0.0.1',host);
    await Promise.all(pages.map(async page=>{
      await page.goto(url+'/#tab-general',{waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>current==='a'&&accounts.every(a=>a.manualSlotKey));
    }));
    const [one,two]=pages;
    let requestNumber=0;
    const manual=(p,id='a',route='/api/overview')=>{
      const job=p.evaluate(async target=>{
        try { await manualRefreshCall(target); return 'ok'; } catch(e) { return [e.code,e.message,!!e.notSent]; }
      },route+'?account='+id+'&fixtureRequest='+(++requestNumber));
      job.catch(()=>{});
      return job;
    };
    const busy=['ACCOUNT_RESOURCE_BUSY','操作频繁',true];
    const start=pending.length, first=manual(one), second=manual(two);
    try { await until(()=>pending.length===start+2); }
    catch (error) {
      const outcomes=await Promise.all([first,second].map(p=>Promise.race([p,sleep(1,'在途')])));
      throw Error('两个初始只读请求未同时在途：'+JSON.stringify({outcomes,server:sent.slice(-8),browser:visibleRequests.slice(-8),pending:pending.length}),{cause:error});
    }
    const arrived=sent.length, outbound=visibleRequests.length;
    for(const page of pages) assert.deepEqual(await manual(page,'a','/api/settings'),busy);
    assert.deepEqual(await two.evaluate(async()=>[!!(await call('/api/settings')).settings,!!(await call('/api/loop?view=live'))]),[true,true]);
    assert.equal(sent.length,arrived); assert.equal(visibleRequests.length,outbound);
    assert.equal(await manual(two,'b','/api/settings'),'ok');
    await policy(1);
    await until(()=>two.evaluate(owner=>JSON.parse(localStorage.getItem('cw-manual-limit:'+owner))?.limit===1,GUEST_OWNER));
    pending[start].done();await Promise.race([first,second]);
    assert.deepEqual(await manual(one,'a','/api/settings'),busy);
    pending[start+1].done();await Promise.all([first,second]);await sleep(150);
    assert.equal(sent.length,arrived+1);assert.equal(visibleRequests.length,outbound+1);
    assert.equal(await manual(two,'a','/api/settings'),'ok');

    // 截住两个页面已经申请名额、但还没有送到服务器的请求，重现 HTTP 连接等待。
    await policy(2);
    await until(()=>two.evaluate(owner=>JSON.parse(localStorage.getItem('cw-manual-limit:'+owner))?.limit===2,GUEST_OWNER));
    const stalled=[], matcher='**/api/settings?*fixtureRequest=*';
    await context.route(matcher,route=>{stalled.push(route);});
    const beforeStall=sent.length, beforeOutbound=visibleRequests.length;
    const blockedAtNetwork=[manual(one,'a','/api/settings'),manual(two,'a','/api/settings')];
    await until(()=>stalled.length===2);
    assert.deepEqual(await manual(two,'a','/api/usage-ledger'),busy);
    assert.equal(sent.length,beforeStall);
    assert.equal(visibleRequests.length,beforeOutbound+2);
    for (const route of stalled) await route.continue();
    assert.deepEqual(await Promise.all(blockedAtNetwork),['ok','ok']);
    await context.unroute(matcher); await sleep(100);
    assert.equal(sent.length,beforeStall+2);assert.equal(visibleRequests.length,beforeOutbound+2);

    await policy(10);
    await until(()=>one.evaluate(owner=>JSON.parse(localStorage.getItem('cw-manual-limit:'+owner))?.limit===10,GUEST_OWNER));
    const ten=await Promise.all(Array.from({length:10},(_,i)=>pages[i%2].evaluate(async()=>{
      (window.fixtureHolds??=[]).push(await tabSlots.acquire(['ten-slot-test']));
      return true;
    })));
    assert.equal(ten.length,10);
    assert.equal(await one.evaluate(()=>tabSlots.acquire(['ten-slot-test']).then(()=>false,e=>e.notSent)),true);
    await Promise.all(pages.map(p=>p.evaluate(()=>Promise.all(window.fixtureHolds.map(lease=>lease.release())))));
    await policy(1);
    await until(()=>two.evaluate(owner=>JSON.parse(localStorage.getItem('cw-manual-limit:'+owner))?.limit===1,GUEST_OWNER));

    // 同时抢最后一席只能有一笔发到服务端，另一个页面立即拿到本地拒绝。
    const at=pending.length, racing=[manual(one),manual(two)];
    assert.deepEqual(await Promise.race(racing),busy); await until(()=>pending.length===at+1);
    pending[at].done(); assert.equal((await Promise.all(racing)).filter(v=>v==='ok').length,1);

    const giftHolder=manual(one); await until(()=>pending.length===at+2);
    const b=app.sessions.get('b'); b.player={};
    b.client={connected:true,stop(){this.connected=false;},async request(name) {
      assert.equal(name,'GotGiftCodeRequest'); await new Promise(resolve=>{wakeGift=resolve;});
      return {reward:{asset:[{id:'隔离材料',num:1}]}};
    }};
    const mixed=await two.evaluate(async code=>{
      const payload={accounts:['a','b'],codes:code};
      const plan=await call('/api/gift-codes/preview',{method:'POST',body:JSON.stringify(payload)});
      return (await call('/api/gift-codes/redeem',{method:'POST',body:JSON.stringify({...payload,confirm:true,quote:plan.quote})})).results;
    },'模拟'+host);
    assert.deepEqual(mixed.map(r=>[r.id,r.accepted]),[['a',false],['b',true]]);
    await until(()=>wakeGift);
    assert.deepEqual(await manual(one,'b','/api/settings'),busy);
    wakeGift();wakeGift=null;
    await until(async()=>await manual(one,'b','/api/settings')==='ok');
    pending[at+1].done();await giftHolder;
    // 同一个服务进程中移除再登记同一角色后，其他标签页也必须接受新批次的通知。
    app.sessions.delete('b');
    const again=await fetch(base+'/api/settings?account=b');assert(again.ok);await again.arrayBuffer();
    Object.assign(app.sessions.get('b'),{client:b.client,player:b.player});
    const reopened=await two.evaluate(async code=>(await call('/api/gift-codes/redeem',{
      method:'POST',body:JSON.stringify({accounts:['b'],codes:code,confirm:true}),
    })).results[0],'重建'+host);
    assert(reopened.accepted && reopened.manualGift.revision>mixed[1].manualGift.revision);
    await until(()=>wakeGift); assert.deepEqual(await manual(one,'b','/api/settings'),busy);
    wakeGift();wakeGift=null;await until(async()=>await manual(one,'b','/api/settings')==='ok');

    // 生命周期交接只用合成的账号键，不改变真实后端状态。
    await one.evaluate(async()=>{window.testLease=await tabSlots.acquire(['close-test']);});
    await one.close();
    await two.evaluate(async()=>{await tabSlots.recover(['close-test']);const next=await tabSlots.acquire(['close-test']);await next.release();});
    await policy(2);
    await context.close();
    console.log(host+'：跨页满额零业务请求、自动查询、异号隔离、动态降额、同时点击、批量部分执行、后台任务占用及关闭回收通过');
  }
} finally {
  pending.forEach(row=>row.done());wakeGift?.();
  await browser?.close();app.server.closeAllConnections();await app.close();
}
