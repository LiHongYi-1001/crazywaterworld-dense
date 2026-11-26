// 临时界面验收：仅设置接口使用真实控制台实现，游戏接口只回放脱敏快照。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cw-controls-preview-'));
process.env.CW_DATA_DIR=directory;
const {saveStore,loadStore}=await import('../src/accounts.mjs');
const {createConsole}=await import('../src/server.mjs');
const {buildActivityDirectory}=await import('../src/activity-directory.mjs');
const {loadProtocol}=await import('../src/proto.mjs');
const {rewardData}=await import('../src/missing-rewards.mjs');
const {getConfig,displayMaterial}=await import('../src/config.mjs');
const {surveyProductionEligibility,productionSkipReason}=await import('../src/production-eligibility.mjs');
saveStore({version:1,activeId:'preview-a',accounts:['preview-a','preview-b'].map((id,i)=>({id,label:i?'隔离账号乙':'演示角色快照（隔离验收）',url:'ws://127.0.0.1:1',login:{},automation:{enabled:false}}))});
let world={serverNow:Date.now()/1000,farms:[],buildings:[],factories:[],orders:[],stock:[],resFields:{},plan:[],notes:[]},statistics={items:[],directory:{}},capturedAt=Date.now();
let verification=null,probeLabel='';
const app=createConsole({port:0}),handler=app.server.listeners('request')[0];
app.server.removeAllListeners('request');
app.server.on('request',async(req,res)=>{
  const url=new URL(req.url,'http://localhost'),route=url.pathname;
  const json=(value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
  if(route==='/__fixture'&&req.method==='POST'){
    let text='';for await(const chunk of req)text+=chunk;
    const data=JSON.parse(text);world={...world,...data.world};statistics=data.statistics??statistics;capturedAt=Date.now();
    if(data.feasibilityProbe){
      const config=getConfig(),recipes=config.tables.BuildingProduceCfg.data,crops=config.tables.FarmlandPlantCfg.data;
      const ids=[...new Set([...recipes.map(r=>r.itemId),...crops.map(r=>r.id)])];
      const itemId=name=>{const matches=ids.filter(id=>displayMaterial(config,id)===name);if(matches.length!==1)throw Error('回放产物名称无法唯一映射：'+name);return matches[0];};
      const stock=new Map(world.stock.map(row=>[row.id,row.num]));
      const buildings=world.buildings.map(b=>({...b,product:[]}));
      for(const factory of world.factories){
        const index=buildings.findIndex(b=>b.buildingId===factory.buildingId);
        const building={...buildings[index],buildingId:factory.buildingId,type:factory.type,level:factory.level,factory:{
          factoryQ:factory.detail.queue.map(row=>({productId:itemId(row.name),finishTime:row.endAt??0})),
          finishedProducts:factory.detail.products.filter(row=>row.ready>0).map(row=>({id:itemId(row.name),num:row.ready})),
        }};
        if(index<0)buildings.push(building);else buildings[index]=building;
      }
      for(const farm of world.farms){const b=buildings.find(row=>row.buildingId===farm.plot);if(b&&farm.crop)b.farm={productId:itemId(farm.crop),ripeTime:farm.ripeAt};}
      const survey={buildings,stock,have:id=>stock.get(id)??0,stockKnown:true,productionInputsKnown:true};
      const check=surveyProductionEligibility(survey,config,data.settings);
      verification={source:'真实账号只读库存与工厂快照，未执行交单',factories:world.factories.length,stockItems:stock.size,
        orders:world.orders.map(order=>({index:order.index,blockers:check(order.requirements)}))};
      const probeConfig={...config,tables:{...config.tables,BuildingProduceCfg:{data:[...recipes,{itemId:'测试锁定产物',buildType:'测试未建工厂',unlockLevel:1,costItem:[]}]}}};
      const requirements=[{id:'面包',name:'面包',num:1},{id:'测试锁定产物',name:'测试锁定产物',num:1}];
      const blockers=surveyProductionEligibility(survey,probeConfig,data.settings)(requirements);
      const decision={status:'productionSkipped',reason:productionSkipReason(blockers)};
      world.orders.push({index:1001,workerName:'受限整单（模拟验证）',orderKey:null,requirements,rewardExp:100,decision,manualDecision:decision,manualRefresh:{allowed:false}});
      probeLabel='库存快照与边界验证（隔离）';
    }
    if(data.emptyActivityProbe){
      const protocol=loadProtocol(),body=protocol.SCAllActivity.decode(protocol.SCAllActivity.encode({newbieActivity:{},beauty:{}}).finish());
      const now=Math.floor(Date.now()/1000),day=Math.floor((now+28800)/86400);
      const generated=buildActivityDirectory({newbieActivity:rewardData(body.newbieActivity),newbiePushDay:day,
        beautyWindow:rewardData(body.beauty),seriesSnapshotDay:day},{now,calendar:[],beautyUnlocked:true});
      statistics.directory['beauty-contest']=generated['beauty-contest'];
      const old=statistics.directory['daily-events'];
      if(old){old.children=old.children.map(row=>row.id==='newbie'?generated['daily-events'].children.find(child=>child.id==='newbie'):row);
        old.status=['进行中','即将开始','待同步','未开放'].find(status=>old.children.some(row=>row.status===status));}
    }
    json({ok:true,verification});return;
  }
  if(route==='/__finish'){json({ok:true});setTimeout(close,50);return;}
  if(req.method==='POST'&&!['/api/activity-automation','/api/appointments/settings','/api/accounts/active'].includes(route)){json({error:'隔离验收禁止游戏操作'},403);return;}
  if(route==='/api/accounts'){
    const store=loadStore();json({activeId:store.activeId,accounts:store.accounts.map(row=>({id:row.id,title:probeLabel||row.label,active:row.id===store.activeId,status:{connected:true,paused:false}}))});return;
  }
  if(route==='/api/events'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': isolated preview\n\n');return;}
  if(route==='/api/overview'){json({status:{connected:true,paused:false},player:{nickname:'隔离快照',level:42},heroes:{list:[]}});return;}
  if(route==='/api/world'){json({...world,serverNow:world.serverNow+(Date.now()-capturedAt)/1000});return;}
  if(route==='/api/activity-statistics'){json(statistics);return;}
  if(route==='/api/hero-raid'){json([]);return;}
  handler(req,res);
});
const origin=await app.listen();console.log(JSON.stringify({origin,directory}));
let closing=false;
async function close(){
  if(closing)return;closing=true;clearTimeout(timer);app.server.closeAllConnections();await app.close();
  const target=fs.realpathSync(directory),root=fs.realpathSync(os.tmpdir());
  if(path.dirname(target)!==root||!path.basename(target).startsWith('cw-controls-preview-'))throw Error('测试目录边界不匹配');
  fs.rmSync(target,{recursive:true,force:true});
}
const timer=setTimeout(close,30*60*1000);process.on('SIGINT',close);process.on('SIGTERM',close);
