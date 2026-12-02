import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {guildMutualFixture} from './fixtures/guild-mutual.mjs';
import {serviceGuildMutual,guildHelpMaterialChoice,readGuildMutualPreview,runGuildMutual,guildMutualTotals} from '../src/guild-mutual.mjs';
import {manualGuildAid} from '../src/guild-aid-manual.mjs';
import {defaultSettings,createUsageLedger,importAutomationSettings,exportAutomationSettings,settingsCatalog} from '../src/automation-settings.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-gap-mutual-'));let count=0;
async function test(name,fn){await fn();console.log('通过：'+name);count++;}
function setup(){const f=guildMutualFixture(),s=defaultSettings();s.guildMutual.enabled=true;const file=path.join(dir,Math.random()+'.json'),reopen=()=>createUsageLedger('qa',{file,now:()=>Date.now()+f.client.serverClockOffsetMs}),ledger=reopen(),reports=[];
 return {...f,s,ledger,reports,reopen,preview:()=>readGuildMutualPreview(f.client,f.config,f.player,s,ledger),
   run:(store=ledger)=>serviceGuildMutual({...f,ledger:store,enabled:()=>f.client.connected},{getSettings:()=>s,report:x=>reports.push(x)})};}
function prepareFairGifts(f, requests, {target=0, askLimit=20}={}) {
 const template=f.state.requests[0], owners=new Map(), initialWrites=f.state.writes.length;
 Object.assign(f.s.guildMutual,{giftEnabled:true,target,mode:'selected',memberIds:[...new Set(requests.map(([member])=>member))]});
 f.config.tables.GuildParamCfg.data[0].paramValue=askLimit;
 f.state.requests=requests.flatMap(([memberId,amount,item='橡胶圈'])=>Array.from({length:amount},()=>{
   const index=owners.size, reqId=String(BigInt(template.reqId)+BigInt(index));
   owners.set(reqId,memberId);
   return {...template,reqId,reqItemId:item,askTime:template.askTime+index,asker:{...template.asker,playerId:memberId}};
 }));
 f.state.stock.橡胶圈=owners.size;
 return () => f.state.writes.slice(initialWrites).filter(row=>row.name==='GuildAidHelpRequest').map(row=>owners.get(row.id));
}
await test('旧配置导入不启动常驻，不覆盖现有设置',()=>{const s=defaultSettings();delete s.guildMutual;s.guildShip.minJelly=99;const imported=importAutomationSettings({format:'crazywaterword-automation',version:1,settings:s});assert.equal(imported.guildMutual.enabled,false);assert.equal(imported.guildShip.minJelly,99);assert.equal(exportAutomationSettings(imported).settings.guildMutual.askMode,'season');});
await test('赛季只推荐唯一当前材料，未知/重复不猜，手选保持',()=>{const f=guildMutualFixture();assert.equal(guildHelpMaterialChoice(f.config,f.player).recommended,null);f.config.tables.GuildHelpCfg.data.push({id:'珍珠胸针',season:2});assert.equal(guildHelpMaterialChoice(f.config,f.player).recommended,'珍珠胸针');assert.throws(()=>guildHelpMaterialChoice(f.config,{...f.player,worldId:'0'}));});
await test('混合模式同物品未回赠时等待，领取后按游戏余量补一条',async()=>{
 const f=setup();Object.assign(f.s.guildMutual,{askEnabled:true,claimEnabled:true,askTarget:3,askMode:'manual',askItems:['橡胶圈']});
 assert.equal((await f.preview()).actions[0].kind,'guildAidAsk');assert.equal(f.state.writes.length,0);
 await f.run();assert.equal(f.state.askUsed,1);await f.run();assert.equal(f.state.askUsed,1);
 f.state.own[0].helper={playerId:f.friend,nickname:'盟友'};
 assert.equal((await f.preview()).actions[0].kind,'guildAidClaim');
 await f.run();assert.equal(f.state.askUsed,2);
 assert.deepEqual(f.state.writes.slice(-2).map(row=>row.name),['GotMyGuildAidRequest','GuildAidAskRequest']);
 assert.equal(guildMutualTotals(f.ledger,f.player).received,1);
 assert.equal((await f.preview()).actions.length,0);
 f.state.own[0].helper={playerId:f.friend,nickname:'盟友'};
 await f.run();assert.equal(f.state.askUsed,3);
 assert.equal((await f.preview()).actions.length,0);
});
await test('混合一轮先领取，再用更新库存赠送，最后补发求助',async()=>{
 const f=setup();
 Object.assign(f.s.guildMutual,{giftEnabled:true,claimEnabled:true,askEnabled:true,target:3,askTarget:3,askItems:['橡胶圈']});
 f.state.stock.橡胶圈=0;
 f.state.own.push({reqId:'9007199254799990',reqItemId:'橡胶圈',endTime:Math.floor(Date.now()/1000)+3600,
   helper:{playerId:f.friend,nickname:'盟友'}});
 assert.equal((await f.preview()).actions[0].kind,'guildAidClaim');
 assert.equal(f.state.writes.length,0);
 await f.run();
 assert.deepEqual(f.state.writes.map(row=>row.name),['GotMyGuildAidRequest','GuildAidHelpRequest','GuildAidAskRequest']);
});
await test('旧互助参数为两种模式的初始值，显式关闭自动动作后仍保留单次设定',()=>{
 const s=defaultSettings();delete s.guildMutualOnce;delete s.guildMutual.giftEnabled;delete s.guildMutual.claimEnabled;delete s.guildMutual.mutualMode;
 Object.assign(s.guildMutual,{enabled:true,target:5,mode:'selected',memberIds:['9007199254740995'],askEnabled:true,askTarget:9,askMode:'manual',askItems:['橡胶圈']});
 const legacy=importAutomationSettings({format:'crazywaterword-automation',version:1,settings:s});
 assert.equal(legacy.guildMutual.giftEnabled,true);assert.equal(legacy.guildMutual.claimEnabled,true);
 assert.equal(legacy.guildMutual.mutualMode,'custom');
 assert.equal(legacy.guildMutualOnce.target,5);assert.equal(legacy.guildMutualOnce.askTarget,9);
 assert.equal(legacy.guildMutualOnce.memberId,'9007199254740995');assert.equal(legacy.guildMutualOnce.itemId,'橡胶圈');
 Object.assign(legacy.guildMutual,{giftEnabled:false,claimEnabled:false,target:0,askItems:['木材']});
 const saved=importAutomationSettings(exportAutomationSettings(legacy));
 assert.equal(saved.guildMutual.giftEnabled,false);assert.equal(saved.guildMutual.claimEnabled,false);
 assert.deepEqual(saved.guildMutualOnce.askItems,['橡胶圈']);assert.equal(saved.guildMutualOnce.target,5);
 assert.equal(saved.guildMutualOnce.itemId,'橡胶圈');
});
await test('物品候选按游戏互助表和赛季过滤，区分作物、种子和加工设施',()=>{
 const {config}=guildMutualFixture();
 config.tables.GuildHelpCfg.data.push({id:'小麦',season:1},{id:'小麦种子',season:1},{id:'珍珠胸针',season:3});
 config.tables.FarmlandPlantCfg={data:[{id:'小麦',material:['小麦种子',1]}]};
 config.tables.BuildingProduceCfg={data:[{buildType:'工具房',itemId:'橡胶圈'}]};
 config.tables.ItemCfg={data:[{id:'钻石'}]};
 const options=settingsCatalog(config,{guildAidSeason:2}).guildAidMaterials;
 assert.equal(options.find(row=>row.value==='小麦').group,'农田作物');
 assert.equal(options.find(row=>row.value==='小麦种子').group,'种子');
 assert.equal(options.find(row=>row.value==='橡胶圈').group,'工具房');
 assert(!options.some(row=>['钻石','珍珠胸针'].includes(row.value)));
});
await test('贡献模式赠送和求助均用赛季物品，自定义名单保留',async()=>{
 const f=setup();
 Object.assign(f.s.guildMutual,{mutualMode:'exchange',giftEnabled:true,target:2,allowedItems:['木材'],askEnabled:true,askTarget:1,askItems:['木材']});
 f.state.requests[0].reqItemId='木材';
 assert.match((await f.preview()).actions[0].label,/橡胶圈/);
 await f.run();
 assert.equal(f.state.writes[0].item,'橡胶圈');
 assert.equal(f.state.writes[1].body.reqItemId,'橡胶圈');
 f.s.guildMutual.mutualMode='custom';
 assert.equal((await f.preview()).actions[0].costs[0].id,'木材');
});
await test('未来赛季的选项跳过，贡献物品未开放时不回退旧赛季',async()=>{
 const f=setup();
 f.config.tables.GuildHelpCfg.data.push({id:'灭火器',season:4});
 Object.assign(f.s.guildMutual,{askEnabled:true,askTarget:2,askItems:['灭火器','木材']});
 assert.match((await f.preview()).actions[0].label,/木材/);
 f.player.worldId='3002001';
 f.s.guildMutual.mutualMode='exchange';
 const plan=await f.preview();
 assert.equal(plan.actions.length,0);assert.match(plan.notes.join(' '),/本赛季贡献材料尚未开放/);
 await f.run();assert.equal(f.state.writes.length,0);
});
await test('自定义求助留空只使用已确认的订单缺料',async()=>{
 const f=setup(), request=f.client.request;
 Object.assign(f.s.guildMutual,{askEnabled:true,askTarget:2});
 f.s.factory.demandPriority=['resident'];
 f.client.request=(name,...args)=>{
   if(name==='OnWaterRequest')return Promise.resolve({building:[],workerOrder:[
     {index:0,requirements:[{id:'木材',num:30}]},
   ]});
   if(name==='WeekInfoRequest')return Promise.resolve({activityTime:[]});
   if(name==='CargoShipsRequest')return Promise.resolve({ship:[]});
   return request(name,...args);
 };
 const plan=await f.preview();
 assert.match(plan.actions[0].label,/木材/);assert.equal(f.state.writes.length,0);
 await f.run();assert.equal(f.state.writes[0].body.reqItemId,'木材');
 f.state.stock.木材=30;
 assert.equal((await f.preview()).actions.length,0);
 await f.run();assert.equal(f.state.writes.length,1);
});
await test('常驻赠送独立于求助材料和求助计数，领取开关关闭时有待领也不领取',async()=>{
 const f=setup();
 Object.assign(f.s.guildMutual,{giftEnabled:true,target:1,allowedItems:['木材'],askEnabled:true,askTarget:20,askMode:'manual',askItems:['橡胶圈']});
 f.state.requests[0].reqItemId='木材';
 f.state.own.push({reqId:'9007199254799999',reqItemId:'橡胶圈',endTime:Math.floor(Date.now()/1000)+100,helper:{playerId:f.friend,nickname:'盟友'}});
 f.state.onRead=name=>{if(name==='CounterInfoRequest')throw Error('计数暂不可读');};
 const plan=await f.preview();assert.deepEqual(plan.actions.map(row=>row.kind),['guildAidGift']);assert.equal(plan.actions[0].costs[0].id,'木材');
 assert.equal(f.state.writes.length,0);await f.run();
 assert.deepEqual(f.state.writes.map(row=>row.name),['GuildAidHelpRequest']);
 assert.equal(f.state.writes[0].item,'木材');
});
await test('启用领取即可处理已收到的物资，赠送或求助的旧目标不触发发送',async()=>{
 const f=setup();Object.assign(f.s.guildMutual,{claimEnabled:true,target:20,askTarget:20});
 f.state.own.push({reqId:'9007199254799999',reqItemId:'木材',endTime:Math.floor(Date.now()/1000)+100,helper:{playerId:f.friend,nickname:'盟友'}});
 assert.equal((await f.preview()).actions[0].kind,'guildAidClaim');await f.run();
 assert.deepEqual(f.state.writes.map(row=>row.name),['GotMyGuildAidRequest']);
});
await test('常驻和单次共用赠送日限，预览不占用额度',async()=>{
 const f=setup();Object.assign(f.s.guildMutual,{giftEnabled:true,target:1});
 const run=await runGuildMutual({...f,enabled:()=>true},{target:1},{wait:async()=>{}});
 assert.equal(run.sent,1);
 const writes=f.state.writes.length;assert.equal((await f.preview()).actions.length,0);
 await f.run(f.reopen());assert.equal(f.state.writes.length,writes);
});
await test('捐赠保留、允许名单、禁用名单和日限同时生效',async()=>{const f=setup();Object.assign(f.s.guildMutual,{giftEnabled:true,target:2,keepStock:2,allowedItems:['橡胶圈']});f.state.stock.橡胶圈=3;await f.run();assert.equal(f.state.stock.橡胶圈,2);await f.run();assert.equal(f.state.stock.橡胶圈,2);f.s.guildMutual.keepStock=0;f.s.guildMutual.blockedItems=['橡胶圈'];await f.run();assert.equal(f.state.stock.橡胶圈,2);f.s.guildMutual.blockedItems=[];await f.run();await f.run();assert.equal(f.ledger.snapshot().counters.guildAidGifts,2);assert.equal(f.state.stock.橡胶圈,1);});
await test('指定盟友精确匹配，手动任务运行时自动让位',async()=>{const f=setup();Object.assign(f.s.guildMutual,{giftEnabled:true,target:1,mode:'selected',memberIds:[f.other]});await f.run();assert.equal(f.state.writes.length,0);await serviceGuildMutual({...f,enabled:()=>true},{getSettings:()=>f.s,manualRunning:()=>true});assert.equal(f.state.writes.length,0);});
await test('读完后关闭再开启不复活旧动作',async()=>{const f=setup();Object.assign(f.s.guildMutual,{giftEnabled:true,target:1});f.state.onRead=name=>{if(name==='AllItemRequest')f.s.guildMutual={...f.s.guildMutual};};await f.run();assert.equal(f.state.writes.length,0);});
await test('读取门后撤销不发赠送并释放次数',async()=>{const f=setup();Object.assign(f.s.guildMutual,{giftEnabled:true,target:1});const request=f.client.request;f.client.request=async(name,body,response,timeout,opts)=>{if(name==='GuildAidHelpRequest'){f.s.guildMutual={...f.s.guildMutual,enabled:false};assert.equal(opts.beforeSend(),true);}return request(name,body,response);};await f.run();assert.equal(f.state.writes.length,0);assert.equal(f.ledger.snapshot().counters.guildAidGifts,0);});
await test('赠送无回执时跨账本重建保留次数，即使求助消失也不继续发送',async()=>{
 const f=setup();Object.assign(f.s.guildMutual,{giftEnabled:true,target:2});f.state.failure='giftUnknown';await f.run();
 assert.equal(f.ledger.snapshot().counters.guildAidGifts,1);
 const ledger=f.reopen();f.state.failure='';f.state.stock.橡胶圈=2;
 await f.run(ledger);await f.run(ledger);
 assert.equal(ledger.snapshot().counters.guildAidGifts,1);
 assert.equal(ledger.confirmedCounters().guildAidGifts??0,0);
 assert.equal(f.state.writes.filter(r=>r.name==='GuildAidHelpRequest').length,1);
});
await test('指定两位盟友各赠10次，交替填补份额后不借用，求助仍按游戏日限',async()=>{
 const f=setup(), outside='9007199254740999';
 f.state.members.push({playerId:outside,nickname:'组外盟友'});
 const request=f.state.requests[0];
 request.asker={playerId:outside,nickname:'组外盟友'};
 const manual=await manualGuildAid({...f,enabled:()=>true},'gift',{
   requestId:request.reqId,memberId:outside,itemId:request.reqItemId,
 });
 assert.equal(manual.ok,true);
 const giftedTo=prepareFairGifts(f,[[f.friend,11],[f.other,11]]);
 Object.assign(f.s.guildMutual,{askEnabled:true,askTarget:20,askItems:['橡胶圈']});
 f.state.askUsed=20;
 assert.equal((await f.preview()).actions[0]?.kind,'guildAidGift');
 assert.equal(f.state.writes.length,1);
 for (let i=0;i<20;i++) await f.run();
 assert.deepEqual(giftedTo(),Array.from({length:10},()=>[f.friend,f.other]).flat());
 const complete=await f.preview();
 assert.equal(complete.actions.length,0);
 assert.equal(complete.notes.filter(note=>note.startsWith('已赠 ') && note.endsWith(' 10/10')).length,2);
 await f.run(f.reopen());
 assert.equal(f.state.writes.length,21);
 assert.equal(f.state.requests.length,2);
 assert.equal(f.state.askUsed,20);
});
await test('指定三位盟友的份额合计等于游戏求助上限，余数只分配一次',async()=>{
 const third='9007199254740999';
 for (const [askLimit,expected] of [[20,[6,7,7]],[5,[1,2,2]]]) {
   const f=setup();
   f.state.members.push({playerId:third,nickname:'第三位盟友'});
   const members=[f.friend,f.other,third];
   const giftedTo=prepareFairGifts(f,members.map(id=>[id,8]),{target:1,askLimit});
   for (let i=0;i<=askLimit;i++) await f.run();
   const recipients=giftedTo();
   assert.deepEqual(members.map(id=>recipients.filter(member=>member===id).length).sort((a,b)=>a-b),expected);
   assert.equal((await f.preview()).actions.length,0);
 }
});
await test('今日手动赠送计入盟友份额，跨物品共用，跨日后恢复',async()=>{
 const f=setup();
 const giftedTo=prepareFairGifts(f,[[f.friend,1],[f.friend,1,'木材'],[f.other,1]],{target:1,askLimit:2});
 f.client.serverClockOffsetMs=-86_400_000;
 const manual=f.state.requests[0];
 const result=await manualGuildAid({...f,enabled:()=>true},'gift',{
   requestId:manual.reqId, memberId:f.friend, itemId:manual.reqItemId,
 });
 assert.equal(result.ok,true);
 await f.run();
 await f.run(f.reopen());
 assert.deepEqual(giftedTo(),[f.friend,f.other]);
 assert.equal((await f.preview()).actions.length,0);
 f.client.serverClockOffsetMs=0;
 await f.run(f.reopen());
 assert.deepEqual(giftedTo(),[f.friend,f.other,f.friend]);
 assert.equal(f.state.writes.at(-1).item,'木材');
});
await test('均分赠送待确认时保留原预占，重连后不重复赠送',async()=>{
 const f=setup(), giftedTo=prepareFairGifts(f,[[f.friend,1],[f.other,1]]);
 f.state.failure='giftUnknown';
 await f.run();
 assert.deepEqual(giftedTo(),[f.friend]);
 const reopened=f.reopen();
 f.state.failure='';
 const waiting=await f.preview();
 assert.equal(waiting.actions.length,0);
 assert.ok(waiting.notes.some(note=>note.endsWith(' 0/10 · 待确认 1')));
 await f.run(reopened);
 assert.deepEqual(giftedTo(),[f.friend]);
 assert.equal(guildMutualTotals(reopened,f.player).pending.gifts,1);
 assert.equal(reopened.confirmedCounters().guildAidGifts??0,0);
});
console.log(count+'组常驻互助专项通过');
