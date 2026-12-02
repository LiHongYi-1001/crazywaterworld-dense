// Merge performance contract. Temporary data/art only; no real account, game socket or remote HTTP.
import assert from 'node:assert/strict';
import { bindConsoleFixtureGuests } from './fixtures/console-guests.mjs';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';
import { mock } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import zlib from 'node:zlib';
import vm from 'node:vm';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-merge-performance-'));
process.env.CW_DATA_DIR=path.join(dir,'data');
process.env.CW_CONFIG_PACK=path.join(dir,'config.json');
fs.mkdirSync(process.env.CW_DATA_DIR,{recursive:true});
fs.writeFileSync(process.env.CW_CONFIG_PACK,'[]');
const realFetch=globalThis.fetch;
const blockedRemote=[];
globalThis.fetch=(input,options)=>{
  const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'){
    blockedRemote.push(url.origin);
    return Promise.reject(Error('离线测试禁止外部网络'));
  }
  return realFetch(input,options);
};
const {GameClient}=await import('../src/client.mjs');
const originalConnect=GameClient.prototype.connect;
GameClient.prototype.connect=async()=>{throw Error('离线测试禁止游戏登录');};
const {saveStore}=await import('../src/accounts.mjs');
const {createConsole,findAppBrowser}=await import('../src/server.mjs');
const {PAGE}=await import('../src/page.mjs');
let count=0;
const test=async(name,fn)=>{await fn();count++;console.log('通过：'+name);};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};};

// Production art source is copied unchanged except the config import URL into a temporary
// fixture tree, so the production fixed ART_DIR never points at real game artwork/cache.
const artSrc=path.join(dir,'src');fs.mkdirSync(artSrc,{recursive:true});
const configURL=new URL('../src/config.mjs',import.meta.url).href;
const artText=fs.readFileSync(new URL('../src/art.mjs',import.meta.url),'utf8');
assert(artText.includes("'./config.mjs'"));
fs.writeFileSync(path.join(artSrc,'art.mjs'),artText.replace("'./config.mjs'",JSON.stringify(configURL)));
fs.copyFileSync(new URL('../src/art-thumbs.mjs',import.meta.url),path.join(artSrc,'art-thumbs.mjs'));
const {ART_DIR,atlasFile,iconEntry,resetCache}=await import(pathToFileURL(path.join(artSrc,'art.mjs')).href);
const {decodePng,encodePng,cropIcon,shrink,iconThumb}=await import(pathToFileURL(path.join(artSrc,'art-thumbs.mjs')).href);
const rgba=(width,height,paint)=>{
  const pixels=Buffer.alloc(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)paint(x,y).forEach((v,i)=>{pixels[(y*width+x)*4+i]=v;});
  return{width,height,pixels};
};

saveStore({version:1,activeId:'a',accounts:[{id:'a',label:'离线性能测试',url:'ws://127.0.0.1:1',login:{}}]});
await bindConsoleFixtureGuests();
const app=createConsole({port:0});
let round=null;
try{
  await app.listen();
  const base='http://127.0.0.1:'+app.server.address().port;
  const raw=(route,headers={})=>new Promise((resolve,reject)=>{
    const req=http.get(base+route,{headers},res=>{
      const chunks=[];res.on('data',chunk=>chunks.push(chunk));
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
    });req.setTimeout(3000,()=>req.destroy(Error('本地HTTP测试超时')));req.on('error',reject);
  });
  const get=route=>fetch(base+route,{signal:AbortSignal.timeout(3000)});
  await test('首页gzip与禁止页面缓存、禁用gzip与普通响应',async()=>{
    const zipped=await raw('/',{'accept-encoding':'gzip'});
    assert.equal(zipped.status,200);assert.equal(zipped.headers['content-encoding'],'gzip');
    assert.equal(zipped.headers['cache-control'],'no-store');assert.equal(zipped.headers.vary,'Accept-Encoding');
    const html=zlib.gunzipSync(zipped.body).toString();
    const marker=html.match(/\n<meta name="cw-console-version" content="[0-9a-f-]{36}">/g);
    assert.equal(marker?.length,1);
    assert.equal(html.replace(marker[0],''),PAGE);
    assert(zipped.body.length<Buffer.byteLength(PAGE)/2);
    const again=await raw('/',{'if-none-match':'"old-page"'});
    assert.equal(again.status,200);assert.equal(again.body.toString(),html);
    for(const encoding of ['', 'gzip;q=0', '*;q=1, gzip;q=0', 'gzip;q=0, br']){
      const plain=await raw('/',{'accept-encoding':encoding});
      assert.equal(plain.headers['content-encoding'],undefined,encoding);assert.equal(plain.body.toString(),html);
    }
    const wildcard=await raw('/',{'accept-encoding':'br, *;q=0.5'});
    assert.equal(wildcard.headers['content-encoding'],'gzip');
  });
  await test('大JSON压缩，小JSON及gzip;q=0不压缩',async()=>{
    const large=await raw('/api/settings?account=a',{'accept-encoding':'gzip'});
    assert.equal(large.status,200);assert.equal(large.headers['content-encoding'],'gzip');
    assert(JSON.parse(zlib.gunzipSync(large.body)).settings);
    const denied=await raw('/api/settings?account=a',{'accept-encoding':'gzip;q=0'});
    assert.equal(denied.headers['content-encoding'],undefined);assert(JSON.parse(denied.body).settings);
    const small=await raw('/api/stages?account=a',{'accept-encoding':'gzip'});
    assert.equal(small.headers['content-encoding'],undefined);assert(JSON.parse(small.body));
  });

  // Plain fake client records readJob scheduling, not GameClient's protocol gate internals.
  // Real pending/FIFO/timeout/Prompt isolation is covered separately by client tests.
  const calls=[];
  const client=Object.assign(new EventEmitter(),{
    connected:true,serverClockOffsetMs:0,freeRecruitTimes:{hero:0,antique:0},
    snapshot(){return{state:'READY'};},stop(){this.connected=false;},
    async request(name){
      calls.push(name);
      const replies={AllItemRequest:{items:[]},AllHeroRequest:{heroes:[]},AllResourceRequest:{list:[]},
        WorldInfoRequest:{cities:[],fleets:[]},MyFleetsRequest:{fleets:[]},MyResFieldsRequest:{fields:[]},
        WarDeclarationRequest:{declarations:[]},AllGuildAbstractionRequest:{guilds:[]},OnWaterRequest:{buildings:[]}};
      return replies[name]??{};
    },
  });
  const session=app.sessions.get('a');Object.assign(session,{client,player:{nickname:'离线测试',level:1,playerId:1,worldId:1000001,scenarioId:1}});
  let interleaved=0;
  client.interleaveRead=async work=>{interleaved++;return work();};
  await test('/api/loop不等待长账号队列或招募时间读取',async()=>{
    round=deferred();session.queueTail=round.promise;
    const response=await get('/api/loop?account=a');assert.equal(response.status,200);
    assert(Array.isArray((await response.json()).controls));
    assert.equal(interleaved,0,'已有招募时间时不额外读取');
    const waiting=deferred(),entered=deferred();
    client.freeRecruitTimes=null;
    client.interleaveRead=work=>{interleaved++;entered.resolve();return waiting.promise.then(work);};
    const quick=await get('/api/loop?account=a');assert.equal(quick.status,200);await quick.text();
    await entered.promise;assert(!calls.includes('RecruitInfoRequest'),'读时隙尚未放行时HTTP仍应返回');
    waiting.resolve();await sleep(20);
    assert(calls.includes('RecruitInfoRequest'));client.freeRecruitTimes={hero:0,antique:0};
  });
  await test('map/overview读取走读门而不等整轮，写操作仍排队',async()=>{
    for(const route of ['/api/world/overview?account=a','/api/overview?account=a']){
      const entered=deferred(),allowed=deferred();let readCalls=0;
      client.interleaveRead=work=>{readCalls++;entered.resolve();return allowed.promise.then(work);};
      const before=calls.length;
      const request=get(route);
      await Promise.race([entered.promise,sleep(2000).then(()=>{throw Error('未进入只读门 '+route);})]);
      assert.equal(readCalls,1);assert.equal(calls.length,before,'获准前不能开始协议读取');
      allowed.resolve();
      const response=await request;const body=await response.json();
      assert.equal(response.status,200,route+' '+JSON.stringify(body));assert(calls.length>before);
    }
    let finished=false;
    const write=fetch(base+'/api/guild/welfare?account=a',{method:'POST',body:JSON.stringify({confirm:true}),signal:AbortSignal.timeout(4000)})
      .then(async r=>{await r.text();finished=true;});
    await sleep(80);assert.equal(finished,false,'写操作不能绕过账号队列');
    round.resolve();round=null;await write;
    session.queueTail=null;
  });
  await test('队列空闲时读取仍走普通队列；过期读门拒绝旧账号',async()=>{
    let entered=0;client.interleaveRead=async work=>{entered++;return work();};
    const idle=await get('/api/overview?account=a');assert.equal(idle.status,200);await idle.text();
    assert.equal(entered,0);
    round=deferred();session.queueTail=round.promise;
    const reached=deferred(),allowed=deferred();
    client.interleaveRead=work=>{reached.resolve();return allowed.promise.then(work);};
    const before=calls.length,stale=get('/api/world/overview?account=a');
    await reached.promise;session.generation++;allowed.resolve();
    const result=await stale;assert(result.status>=400);assert.match((await result.json()).error,/账号连接已变化/);
    assert.equal(calls.length,before,'generation变化后不发读取');
    round.resolve();round=null;session.queueTail=null;
  });
  await test('地图接口合并同账号重复刷新，主动刷新仍读取当前游戏状态',async()=>{
    const route='/api/world/overview?account=a',request=client.request;
    client.request=async(name,...args)=>{
      if(name==='MyResFieldsRequest'){calls.push(name);return {info:{fields:[]}};}
      return request.call(client,name,...args);
    };
    const before=calls.length,counts=()=>['WorldInfoRequest','AllGuildAbstractionRequest'].map(name=>calls.slice(before).filter(row=>row===name).length);
    try{
      const response=await get(route);assert.equal(response.status,200);const first=await response.json();
      assert.equal(first.layers.cities,'已同步');assert.equal(first.notes.length,1);
      const second=await get(route);assert.equal(second.status,200);assert.deepEqual(await second.json(),first);
      assert.deepEqual(counts(),[1,1]);
      const refreshed=await get(route+'&refresh=1');assert.equal(refreshed.status,200);await refreshed.text();
      assert.deepEqual(counts(),[2,2]);
    }finally{client.request=request;}
  });

  await test('挂机中活动请求共用安全读取，目录和进度保留各自响应',async()=>{
    round=deferred();session.queueTail=round.promise;
    const request=client.request;
    let calendars=0, readJobs=0, entered, allowed;
    client.interleaveRead=async work=>{readJobs++;return work();};
    client.request=async (name,...args)=>{
      if(name!=='WeekInfoRequest')return request.call(client,name,...args);
      calendars++;entered.resolve();await allowed.promise;
      return {activityTime:[]};
    };
    const fetchView=async route=>{
      const response=await get(route),view=await response.json();
      assert.equal(response.status,200,view.error);return view;
    };
    try {
      for (const [route,verify] of [
        ['/api/activities?account=a',view=>assert(Array.isArray(view.activities))],
        ['/api/activity-statistics?account=a&directory=1&catalog=1&refresh=1',view=>assert(view.catalogOnly&&view.directory)],
        ['/api/activity-statistics?account=a&directory=1&refresh=1',view=>assert(!view.catalogOnly&&view.directory)],
      ]) {
        const previous=calendars, gates=readJobs;
        entered=deferred();allowed=deferred();
        const first=fetchView(route);
        await Promise.race([entered.promise,first.then(()=>{throw Error('活动查询未如期读取周历');})]);
        const received=new Promise(resolve=>app.server.once('request',req=>req.once('end',resolve)));
        const second=fetchView(route);
        await received;allowed.resolve();
        const [a,b]=await Promise.all([first,second]);
        verify(a);assert.deepEqual(a,b);
        assert.equal(calendars,previous+1);assert.equal(readJobs,gates+1);
        verify(await fetchView(route));
        assert.equal(calendars,previous+2,'并发请求结算后，下次刷新应重新读取');
      }
    } finally {
      allowed?.resolve();client.request=request;
      round.resolve();round=null;session.queueTail=null;
    }
  });

  await test('活动目录换角色后丢弃旧回包，离线读取无需发起登录',async()=>{
    const request=client.request, previous=session.activityCalendar;
    const entered=deferred(), allowed=deferred(), player=session.player;
    client.request=async(name,...args)=>{
      if(name!=='WeekInfoRequest')return request.call(client,name,...args);
      entered.resolve();await allowed.promise;return {activityTime:[]};
    };
    const route='/api/activity-statistics?account=a&directory=1&catalog=1&refresh=1';
    try {
      const result=get(route);
      await Promise.race([entered.promise,result.then(()=>{throw Error('活动目录未读取周历');})]);
      session.player={...player,playerId:2};allowed.resolve();
      const response=await result;
      assert(response.status>=400);assert.match((await response.json()).error,/账号连接已变化/);
      assert.equal(session.activityCalendar,previous);
      client.connected=false;
      const offline=await get(route);
      assert(offline.status>=400);assert.match((await offline.json()).error,/请连接当前账号/);
    } finally {
      allowed.resolve();session.player=player;client.connected=true;client.request=request;
    }
  });

  await test('PNG往返、旋转裁切及透明缩小',()=>{
    const image=rgba(17,9,(x,y)=>[x*13%256,y*29%256,(x+y)*7%256,x%2?255:128]);
    const decoded=decodePng(encodePng(image));assert.equal(decoded.width,17);assert.equal(decoded.height,9);assert(decoded.pixels.equals(image.pixels));
    assert.throws(()=>decodePng(Buffer.from('not a png')),/不是 PNG/);
    const atlas=rgba(8,8,(x,y)=>[x,y,0,255]);
    assert.deepEqual([...cropIcon(atlas,{x:1,y:2,w:3,h:2,rotated:false}).pixels.subarray(0,4)],[1,2,0,255]);
    const turned=cropIcon(atlas,{x:1,y:2,w:2,h:3,rotated:true});
    assert.deepEqual([...turned.pixels.subarray(0,4)],[3,2,0,255]);
    assert.deepEqual([...turned.pixels.subarray(20,24)],[1,3,0,255]);
    const small=shrink(rgba(4,4,x=>x<2?[200,100,50,255]:[0,0,0,0]),1);
    assert.deepEqual([...small.pixels],[200,100,50,128]);
    assert.throws(()=>cropIcon(atlas,{x:0,y:0,w:0,h:1}),/尺寸/);
  });
  await test('解码图集空闲后释放，磁盘缩略图继续命中且不延长解码缓存',async()=>{
    const bundle=path.join(ART_DIR,'idle');fs.mkdirSync(bundle,{recursive:true});
    const file=path.join(bundle,'atlas.png'),names=['idleFirst','idleSecond','idleThird'];
    const icons=Object.fromEntries(names.map(name=>[name,{bundle:'idle',page:'atlas.png',x:0,y:0,w:2,h:2,rotated:false}]));
    fs.writeFileSync(path.join(ART_DIR,'index.json'),JSON.stringify({icons,pages:[]}));resetCache();
    fs.writeFileSync(file,encodePng(rgba(2,2,()=>[200,10,20,255])));
    const readFile=fs.readFileSync;let atlasReads=0;
    const spy=mock.method(fs,'readFileSync',(name,...args)=>{if(name===file)atlasReads++;return readFile(name,...args);});
    mock.timers.enable({apis:['setTimeout']});
    try{
      const first=await iconThumb(names[0]);assert.equal(atlasReads,1);
      mock.timers.tick(59_000);
      assert((await iconThumb(names[1])).equals(first));assert.equal(atlasReads,1);
      mock.timers.tick(59_000);
      assert((await iconThumb(names[0])).equals(first));assert.equal(atlasReads,1);
      mock.timers.tick(1_001);
      assert((await iconThumb(names[1])).equals(first));assert.equal(atlasReads,1);
      assert((await iconThumb(names[2])).equals(first));assert.equal(atlasReads,2);
      mock.timers.tick(60_000);
      assert.equal(fs.readdirSync(path.join(ART_DIR,'.thumbs')).length,3);
    }finally{mock.timers.reset();spy.mock.restore();}
  });
  await test('同位置图集内容变化使解码/缩略图磁盘缓存失效',async()=>{
    const bundle=path.join(ART_DIR,'fixture');fs.mkdirSync(bundle,{recursive:true});
    const file=path.join(bundle,'atlas.png'),cacheDir=path.join(ART_DIR,'.thumbs');
    const existing=fs.existsSync(cacheDir)?fs.readdirSync(cacheDir).length:0;
    const index={icons:{fixture:{bundle:'fixture',page:'atlas.png',x:0,y:0,w:2,h:2,rotated:false}},pages:[]};
    fs.writeFileSync(path.join(ART_DIR,'index.json'),JSON.stringify(index));resetCache();
    fs.writeFileSync(file,encodePng(rgba(2,2,()=>[200,10,20,255])));
    const first=await iconThumb('fixture'),same=await iconThumb('fixture');assert(first.equals(same));
    assert.equal(iconEntry('fixture').thumb,'/api/art/icon/fixture');
    const changedAt=new Date(Date.now()+5000);
    fs.writeFileSync(file,encodePng(rgba(2,2,()=>[10,20,200,255])));fs.utimesSync(file,changedAt,changedAt);
    const second=await iconThumb('fixture');assert(!first.equals(second),'同位置新图不能返回旧缩略图');
    assert.deepEqual([...decodePng(second).pixels.subarray(0,4)],[10,20,200,255]);
    assert.equal(fs.readdirSync(cacheDir).length,existing+2);
  });
  await test('图标名称/图集路径白名单阻止原型或目录穿越',async()=>{
    for(const name of ['不存在','__proto__','constructor','../../data/accounts'])assert.equal(await iconThumb(name),null,name);
    for(const [bundle,file]of [['..','atlas.png'],['fixture','../atlas.png'],['fixture','C:\\secret.png'],['fixture','x.txt'],['fixture','missing.png']])assert.equal(atlasFile(bundle,file),null);
    const response=await raw('/api/art/icon/__proto__');assert.equal(response.status,404);
  });
  await test('按实际安装路径发现浏览器，不凭命令名宣称可用',()=>{
    const root=path.join(dir,'Program Files');assert.equal(findAppBrowser({ProgramFiles:root},'win32'),null);assert.equal(findAppBrowser({},'win32'),null);
    const chrome=path.join(root,'Google','Chrome','Application','chrome.exe');fs.mkdirSync(path.dirname(chrome),{recursive:true});fs.writeFileSync(chrome,'');
    assert.equal(findAppBrowser({ProgramFiles:root},'win32'),chrome);
    const edge=path.join(root,'Microsoft','Edge','Application','msedge.exe');fs.mkdirSync(path.dirname(edge),{recursive:true});fs.writeFileSync(edge,'');
    assert.equal(findAppBrowser({ProgramFiles:root},'win32'),edge);
  });
  await test('合并后的原页面脚本可解析，不强制引入主题/导航改版',()=>{
    for(const script of PAGE.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g))new vm.Script(script[1]);
    assert(PAGE.includes('id="resident-orders-refresh"'),'保留日常居民订单');
    assert(PAGE.includes('id="gift-account-list"'),'包含新增礼包账号选择');
  });
}finally{
  round?.resolve();await app.close();
  GameClient.prototype.connect=originalConnect;globalThis.fetch=realFetch;
  // This exact mkdtemp path belongs to this test; never touch actual work/data/art.
  assert(dir.startsWith(path.join(os.tmpdir(),'cw-merge-performance-')));
  fs.rmSync(dir,{recursive:true,force:true});
}
console.log('合并性能专项 '+count+'/'+count+' 通过；所有游戏连接被禁用，外部fetch已拦截 '+blockedRemote.length+' 次。');
