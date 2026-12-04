import {alliedCityMarches} from './city-war.mjs';
import {recordsInWorld} from './fleet-settlement.mjs';
import {mapDimensions,mapPosition,mapRegions} from './world-map-geometry.mjs';
import { loadMapAsset } from './world.mjs';
import { normalize } from './worlds.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { fleetRecordReason, dispatchReservationReason, fleetDispatchView, readFleetOccupancyRecords } from './fleet-availability.mjs';
import { worldGuildNames } from './world-guild-names.mjs';
import { clock, dayOf } from './activity-actions.mjs';
import { mineOpeningReason } from './world-extras.mjs';
import { radarEventDisplay, radarMapKey } from './radar-display.mjs';

const mapBases = new WeakMap();
function overviewMapBase(map, config, worldId, scenario, cityCfg) {
 const empty = { dimensions:{width:1,height:1},regions:[],fields:[] };
 if (!map) return empty;
 let cache = mapBases.get(map);
 if (!cache || cache.config !== config) { cache = { config,worlds:new Map() }; mapBases.set(map,cache); }
 const key = worldId + ':' + scenario;
 if (cache.worlds.has(key)) return cache.worlds.get(key);
 const cityNames = new Map(cityCfg.map(row=>[row.id,row.name]));
 const products = new Map((config.tables[scenario+'_ResFieldTypeCfg']?.data??[]).map(row=>[row.type,row.product?.[0]]));
 const fields = [];
 for (let grid=0;grid<map.width*map.height;grid++) {
  const field = map.fieldAt(grid);
  if (!field) continue;
  const item = products.get(field.resType), name = item ? (item==='公会科技点'?'科技点':item)+'资源田' : '资源田';
  fields.push({ point:{layer:'fields',key:'field-'+grid,name,grid,...mapPosition(map,grid)},
   city:cityNames.get(field.cityId)||'所在城 '+field.cityId });
 }
 const base = { dimensions:mapDimensions(map),regions:mapRegions(map),fields };
 cache.worlds.set(key,base);
 if (cache.worlds.size > 16) cache.worlds.delete(cache.worlds.keys().next().value);
 return base;
}

const displayReads = new WeakMap();
const DISPLAY_REUSE_MS = 2000;
const GUILD_NAMES_REUSE_MS = 60000;

export function invalidateWorldOverviewDisplay(session) {
 const cache = displayReads.get(session);
 if (!cache) return;
 clearTimeout(cache.expiry);
 cache.expiry = null;
 cache.view = null;
}

export async function readWorldOverviewDisplay(session,config,settings,ledger,{
 force=false,current=()=>true,run=task=>task(),settingsRevision=settings,pirateSpent=0,mapLoader=loadMapAsset,
}={}) {
 const {client,player,generation}=session,epoch=client?.connectionEpoch;
 const roleKey=()=>[exactAutomationId(player?.worldId),exactAutomationId(player?.playerId),
  exactAutomationId(player?.guildId),player?.scenarioId||1].join(':');
 const identity=roleKey(),knownRole=!!(exactAutomationId(player?.worldId)&&exactAutomationId(player?.playerId));
 const assertCurrent=()=>{
  if(!client?.connected||!player||session.client!==client||session.player!==player||session.paused||session.disconnecting||
    session.generation!==generation||client.connectionEpoch!==epoch||roleKey()!==identity||!current())
   throw Error('账号已切换，请刷新世界概览');
 };
 assertCurrent();
 let cache=displayReads.get(session);
 if(!cache||cache.client.deref()!==client||cache.player.deref()!==player||cache.generation!==generation||cache.epoch!==epoch||
   cache.identity!==identity||cache.config?.deref()!==(config??undefined)) {
  invalidateWorldOverviewDisplay(session);
  cache={client:new WeakRef(client),player:new WeakRef(player),config:config?new WeakRef(config):null,generation,epoch,identity};
  displayReads.set(session,cache);
 }
 const day=dayOf(clock(client)),existing=cache.view;
 if(existing&&existing.settingsRevision===settingsRevision&&existing.pirateSpent===pirateSpent&&existing.day===day&&
    (!force||existing.force)&&(existing.pending||(knownRole&&!force&&performance.now()<existing.until))) {
  const data=await existing.result;
  assertCurrent();
  return data;
 }

 invalidateWorldOverviewDisplay(session);
 const view={force,settingsRevision,pirateSpent,day,pending:true};
 cache.view=view;
 let freshGuilds;
 const guildList=async read=>{
  const saved=cache.guilds;
  if(knownRole&&!force&&saved&&performance.now()<saved.until) return saved.data;
  const data=await read();
  freshGuilds=Array.isArray(data?.guilds)?data.guilds.map(row=>({id:exactAutomationId(row?.id),name:row?.name})):null;
  return data;
 };
 view.result=Promise.resolve().then(()=>run(async()=>{
  assertCurrent();
  const data=await readOverview(client,config,player,settings,ledger,{mapLoader,pirateSpent,guildList});
  assertCurrent();
  if(knownRole&&cache.view===view&&freshGuilds!==undefined)
   cache.guilds=freshGuilds?{data:{guilds:freshGuilds},until:performance.now()+GUILD_NAMES_REUSE_MS}:null;
  // 每个结果都有一条固定说明，额外的同步失败提示不进入短时间复用。
  if(knownRole&&cache.view===view&&data.notes.length===1&&dayOf(data.checkedAt)===day) {
   view.until=performance.now()+DISPLAY_REUSE_MS;
   cache.expiry=setTimeout(()=>{cache.view=null;cache.expiry=null;},DISPLAY_REUSE_MS);
   cache.expiry.unref();
  }
  return data;
 })).finally(()=>{
  view.pending=false;
  if(cache.view===view&&!view.until)cache.view=null;
 });
 const data=await view.result;
 assertCurrent();
 return data;
}

// 操作前核对仍直接从服务器读取各项状态。
export function readWorldOverview(client,config,player,settings,ledger,options) {
 return readOverview(client,config,player,settings,ledger,options);
}

async function readOverview(client,config,player,settings,ledger,{mapLoader=loadMapAsset,pirateSpent=0,guildList:readGuildList=read=>read()}={}) {
 const scenario=player.scenarioId||1,notes=[],layers={};
 const mineReason=mineOpeningReason(config,player,clock(client));
 const get=async(name,body={})=>{try{return await client.request(name,body,name.replace(/Request$/,'Response'),8000);}catch{notes.push(({WorldInfoRequest:'城池',MyFleetsRequest:'舰队',AllItemRequest:'资源库存',MyResFieldsRequest:'本人资源田',TreasureLootListRequest:'巨轮',AllPirateRequest:'海盗',RadarInfoRequest:'情报',WorldBossInfoRequest:'世界Boss',AllGuildAbstractionRequest:'联盟名称',WarDeclarationRequest:'城战宣战',ChipMineListRequest:'硅矿列表'})[name]+'未同步');return null;}};
 const [map,world,own,bag,fields,treasure,pirates,radar,boss,guildList,war,mineList]=await Promise.all([
  mapLoader(scenario,config?.resources).catch(()=>null),get('WorldInfoRequest',{screenCenter:{x:0,y:0}}),get('MyFleetsRequest'),get('AllItemRequest'),get('MyResFieldsRequest'),get('TreasureLootListRequest'),get('AllPirateRequest'),get('RadarInfoRequest'),get('WorldBossInfoRequest'),readGuildList(()=>get('AllGuildAbstractionRequest')),get('WarDeclarationRequest'),mineReason?null:get('ChipMineListRequest')]);
 const now=clock(client),points=[],routes=[];
 const pos=grid=>mapPosition(map,grid);
 const add=(layer,key,name,grid,detail,extra={})=>{const at=pos(grid);if(at && (['cities','fields'].includes(layer)||grid>0))points.push({layer,key,name,grid,...at,detail,...extra});};

 const cityCfg=config.tables[scenario+'_CityCfg']?.data??[],worldId=exactAutomationId(player.worldId);
 const base=overviewMapBase(map,config,worldId,scenario,cityCfg);
 const cityNameAt=(id,grid,fallback='位置未同步')=>cityCfg.find(c=>c.id===(id||map?.cityAt?.(grid)))?.name||fallback;
 const treasureName=t=>config.tables.TreasureLootCfg?.data?.find(c=>c.quality===({3:'BLUE',4:'PURPLE',5:'ORANGE'})[t.color])?.name||'货轮';
 const rewardName=id=>({GOLD:'金币',RUBY:'钻石'}[id]||config.materialName?.(id)||id);
 const makeMotion=raw=>{
  if(raw.state!==2||!(raw.startGridIdx>0)||!(raw.targetGridIdx>0))return null;
  const start=pos(raw.startGridIdx),end=pos(raw.targetGridIdx);if(!start||!end||!Number.isSafeInteger(raw.moveStartTs)||!Number.isSafeInteger(raw.moveEndTs)||raw.moveEndTs<=raw.moveStartTs)return null;
  const ship=(treasure?.treasure??[]).find(t=>String(t.uid)===String(raw.treasureLootUid)||!raw.targetCityId&&t.gridIdx===raw.targetGridIdx);
  const from=cityNameAt(raw.startCityId||raw.cityId,raw.startGridIdx,'出发地未同步'),to=raw.targetCityId?cityNameAt(raw.targetCityId,raw.targetGridIdx):ship?treasureName(ship):cityNameAt(0,raw.targetGridIdx,'目标海域');
  return {start,end,startAt:raw.moveStartTs,endAt:raw.moveEndTs,from,to};
 };
 layers.cities=map&&Array.isArray(world?.cities)?'已同步':'未同步';
 layers.regions=map?.cityAt?(Array.isArray(world?.cities)?'已同步':'边界已读取，归属未同步'):'未同步';
 const ownGuildId=exactAutomationId(player.guildId),ownGuildIdx=ownGuildId?Number(BigInt(ownGuildId)%1000n):null;
 const resolveGuildName=worldGuildNames(cityCfg,guildList?.guilds);
 const ownerIds=[...new Set((world?.cities??[]).map(c=>c.guildIdx).filter(id=>Number.isSafeInteger(id)&&id>0))].sort((a,b)=>a-b);
 const palette=['#d5bf53','#bb806b','#a18bbb','#779fc0','#c18fab','#91a86f'];
 const owners=ownerIds.map((id,i)=>{
  const {name,defaultName}=resolveGuildName(id);
  return {id,name:(name||'阵营 '+id)+(id===ownGuildIdx?'（我盟）':''),defaultName,color:id===ownGuildIdx?'#69b3a5':palette[i%palette.length]};
 });
 const ownerColor=id=>owners.find(o=>o.id===id)?.color??(id===0?'#c4d7df':'#e1e7e8');
 const guildName=id=>id===0?'未占领':resolveGuildName(id).name||'阵营 '+id;
 const quantity=value=>Number.isSafeInteger(value)&&value>=0?String(value):'未同步';
 const declarations=war?.declarations??[],warOpen=war&&war.startTime<=now&&now<war.endTime;
 const marchFleets=Array.isArray(world?.fleets)?world.fleets:[];
 const alliedMarches=alliedCityMarches(client,exactAutomationId(player.playerId),exactAutomationId(player.guildId),world?.fleets,own?.fleets,now);
 const cityWars=[];
 const regions=base.regions.map(r=>{const city=world?.cities?.find(c=>c.id===r.cityId),owner=Number.isSafeInteger(city?.guildIdx)?city.guildIdx:null;return{...r,owner,color:ownerColor(owner)};});
 for(const city of world?.cities??[]){
  const cfg=cityCfg.find(c=>c.id===city.id),declared=declarations.filter(d=>d.cityId===city.id),fights=(city.battlePoints??[]).filter(b=>b.leftFighter&&b.rightFighter),inbound=marchFleets.filter(f=>f.state===2&&f.targetCityId===city.id&&!f.treasureLootUid);
  const queue='进攻队列 '+quantity(city.attackFleetNum)+'（优先 '+quantity(city.priorityAtkFleetNum)+'） · 防守队列 '+quantity(city.defenceFleetNum)+'（优先 '+quantity(city.priorityDefFleetNum)+'）';
  const warDetail=declared.length?'宣战：'+declared.map(d=>guildName(d.attackGuildIdx)+' → '+guildName(d.defenceGuildIdx)).join('；')+' · '+(warOpen?'城战时段':'非城战时段')+' · '+queue+' · 交战点 '+fights.length+' · 已同步行军 '+(Array.isArray(world?.fleets)?inbound.length:'未同步')+' 队':'';
  const declarationNames=declared.map(d=>({attack:guildName(d.attackGuildIdx),defence:guildName(d.defenceGuildIdx)}));
  const status=fights.length?'交战中':declared.length?(warOpen?'已宣战':'已宣战 · 非城战时段'):warOpen?'当前无宣战':'非城战时段';
  const alliedRoad=alliedMarches?(alliedMarches.get(city.id)||0):null;
  const cityInfo={alliedRoad,name:cfg?.name||'城池 '+city.id,owner:guildName(city.guildIdx),status,declared:declarationNames,assemble:war?.assembleCityId===city.id,attack:city.attackFleetNum,priorityAttack:city.priorityAtkFleetNum,defence:city.defenceFleetNum,priorityDefence:city.priorityDefFleetNum,
   fighters:fights.map(b=>({index:b.index,attack:b.leftFighter.name||(b.leftFighter.isNpc?'守卫':'未同步'),defence:b.rightFighter.name||(b.rightFighter.isNpc?'守卫':'未同步')}))};
  const point={cityId:city.id,cityType:cfg?.type??1,capital:cfg?.guildIndex>0,owner:city.guildIdx,color:ownerColor(city.guildIdx),declared:declared.length>0,fighting:fights.length>0,warDetail,cityInfo,assemble:cityInfo.assemble,warRole:declared.some(d=>d.attackGuildIdx===ownGuildIdx)?'attack':declared.some(d=>d.defenceGuildIdx===ownGuildIdx)?'defence':'other'};
  add('cities','city-'+city.id,cfg?.name||'城池 '+city.id,map?.cityInfo?.[city.id]?.gridIdx,'所属：'+guildName(city.guildIdx)+' · '+(warDetail||queue),point);
  if(declared.length||fights.length)cityWars.push({alliedRoad,cityId:city.id,name:cfg?.name||'城池 '+city.id,declared:declared.map(d=>({attack:guildName(d.attackGuildIdx),defence:guildName(d.defenceGuildIdx)})),attack:city.attackFleetNum,priorityAttack:city.priorityAtkFleetNum,defence:city.defenceFleetNum,priorityDefence:city.priorityDefFleetNum,battles:fights.length,inbound:Array.isArray(world?.fleets)?inbound.length:null,status:fights.length?'交战中':warOpen?'已宣战':'已宣战 · 非城战时段'});
 }
 layers.cityWar=Array.isArray(war?.declarations)&&Array.isArray(world?.cities)?'已同步':'未同步';

 const owned=fields?.info?.fields;
 layers.fields=map?'位置已读取；'+(Array.isArray(owned)?'仅本人占田归属已同步':'归属未同步'):'未同步';
 if(!Array.isArray(owned))notes.push('本人资源田归属未同步');
 const ownedFields=new Set(Array.isArray(owned)?owned.map(row=>row.gridIdx):[]);
 for(const {point,city} of base.fields)points.push({...point,detail:(ownedFields.has(point.grid)?'本人已占领':'归属未同步')+' · '+city});
 const mines=Array.isArray(mineList?.chipMines)?mineList.chipMines:null;
 const mineNames=new Map((config.tables.ChipMineCfg?.data??[]).map(row=>[row.qualityIndex,row.name]));
 const mineGrids=new Map();
 for (const mine of mines??[]) {
  const grid=mine?.gridId;
  mineGrids.set(grid,(mineGrids.get(grid)??0)+1);
 }
 const beforeMines=points.length;
 for (const mine of mines??[]) {
  const grid=mine?.gridId,name=mineNames.get(mine?.color);
  if (mineGrids.get(grid)!==1 || grid<=0 || !pos(grid) || typeof name!=='string' || !name.trim()) continue;
  const personal=mine.color===3,capacity=mine.positionNum,used=mine.occupiedNum;
  const knownCount=!personal&&Number.isSafeInteger(capacity)&&capacity>0&&capacity<=100&&Object.hasOwn(mine,'occupiedNum')
    &&Number.isSafeInteger(used)&&used>=0&&used<=capacity;
  const detail=['矿区 '+grid,personal?'个人矿位':'公共矿位',knownCount?'空位 '+(capacity-used)+'/'+capacity:''].filter(Boolean).join(' · ');
  add('chipMine','chip-mine-'+grid,name,grid,detail);
 }
 layers.chipMine=mineReason||(!mines||!map?'未同步':points.length-beforeMines===mines.length?'已同步':'部分硅矿点位未同步');
 const ownFleets=own?.fleets??[];
 const records=recordsInWorld(readFleetOccupancyRecords(ledger,worldId,ownFleets.map(f=>f.buildingId)),worldId),guild=exactAutomationId(player.guildId);
 const dispatch=fleetDispatchView(client,settings,ledger,ownFleets,worldId,records);
 const home=cityCfg.find(c=>guild&&c.guildIndex===Number(BigInt(guild)%1000n));
 const fleets=(own?.fleets??[]).map(raw=>{
  const f=normalize({...raw,state:raw.state,durability:raw.durability,maxDura:raw.maxDura,curGridIdx:raw.curGridIdx,cityId:raw.cityId,startGridIdx:raw.startGridIdx,targetGridIdx:raw.targetGridIdx,moveStartTs:raw.moveStartTs,moveEndTs:raw.moveEndTs,startCityId:raw.startCityId,targetCityId:raw.targetCityId});
  const idle = f.curGridIdx > 0 ? '驻守在外' : f.treasureLootUid ? '货轮任务中' : f.chipWar?.rewardTs ? '硅矿任务中' : '主城空闲';
  const state = ({1:idle,2:'行军',3:'战斗',4:'维修',5:'排队'})[f.state] || '未同步';
  const reason=fleetRecordReason(records,f.buildingId);
  const reservation=dispatchReservationReason(client,settings,'overview',f.buildingId);
  const dispatchNote = state === '主城空闲' ? reason || reservation : '';
  const grid=f.state===2?f.startGridIdx:f.curGridIdx>0?f.curGridIdx:map?.cityInfo?.[f.cityId||home?.id]?.gridIdx;
  const name='远征舰队 '+f.buildingId.replace('远征船','')+' 队';
  const assignment=dispatch.find(d=>d.buildingId===f.buildingId);
  const detail=state+' · 耐久 '+(f.durability??'未同步')+'/'+(f.maxDura??'未同步')+(f.state===2?' · 预计到达 '+(Number.isSafeInteger(f.moveEndTs)&&f.moveEndTs>0?new Date(f.moveEndTs*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'未同步'):'')+' · '+(reason||reservation||(f.state===1&&!f.curGridIdx&&!f.treasureLootUid&&!f.chipWar?.rewardTs&&f.durability>0?'可接任务，派遣前另核对编队与阈值':'暂不能接新任务'));
  const taskDetail=' · 当前目标格 '+(f.state===2?f.targetGridIdx:f.curGridIdx||'主城')+' · 允许任务顺序 '+(assignment?.intents.map(i=>i.label).join(' → ')||'无');
  const motion=makeMotion(f);
  add('fleets','fleet-'+f.buildingId,name,grid,detail+taskDetail,{motion});
  const start=pos(f.startGridIdx),end=pos(f.targetGridIdx);
  if(f.state===2&&f.startGridIdx>0&&f.targetGridIdx>0&&start&&end)routes.push({start,end,name,key:'fleet-'+f.buildingId,color:'#2866cc'});
  const stateDeadline = f.state === 2 ? f.moveEndTs : f.state === 4 ? f.repairing?.endTs : null;
  const stateEndAt = Number.isSafeInteger(stateDeadline) && stateDeadline > 0 ? stateDeadline : null;
  return {id:f.buildingId,name,state,dispatchNote,stateEndAt,detail:detail+taskDetail,grid,durability:f.durability,maxDura:f.maxDura,arriveAt:f.state===2?f.moveEndTs:null,journey:motion,task:'未同步',target:'未同步'};
 });
 layers.fleets=Array.isArray(own?.fleets)?'已同步':'未同步';
 layers.treasure=Array.isArray(treasure?.treasure)?'已同步':'未同步';
 const treasures=[];
 for(const t of treasure?.treasure??[]){
  const inbound=marchFleets.filter(f=>f.state===2&&(String(f.treasureLootUid)===String(t.uid)||f.targetGridIdx===t.gridIdx)),fighters=[t.battlePoint?.leftFighter,t.battlePoint?.rightFighter].filter(Boolean);
  const name=treasureName(t),detail='占领进度 '+quantity(t.progress)+'% · 所属 '+guildName(t.ownerGuildIdx)+' · 守军 '+quantity(t.ownerFleetNum)+' 队 · 已同步出发 '+(Array.isArray(world?.fleets)?inbound.length:'未同步')+' 队'+(fighters.length?' · 交战 '+fighters.map(f=>f.name||'未知玩家').join(' / '):'')+' · 奖励 '+(t.reward?.asset??[]).map(r=>rewardName(r.id)+' ×'+r.num).join('、');
  add('treasure','treasure-'+String(t.uid),name,t.gridIdx,detail,{size:({3:1,4:2,5:3})[t.color]??1,inbound:Array.isArray(world?.fleets)?inbound.length:null,fighting:fighters.length>0});
  treasures.push({uid:String(t.uid),name,progress:t.progress,owner:guildName(t.ownerGuildIdx),defenders:t.ownerFleetNum,inbound:Array.isArray(world?.fleets)?inbound.length:null,fighters:fighters.map(f=>f.name||'未知玩家')});
 }
 layers.pirates=Array.isArray(pirates?.pirates)?'已同步':'未同步';
 for(const p of pirates?.pirates??[])add('pirates','pirate-'+String(p.uid),'海盗 '+p.level+'级',p.gridIdx,'类型 '+p.type+' · 所在城 '+p.cityId+' · 首杀资格请到独立预览核对');
 layers.radar=Array.isArray(radar?.radarInfo?.events)?'已同步':'未同步';
 for(const event of [...(radar?.radarInfo?.events??[]),
   ...(radar?.radarInfo?.fixedEvent?.eventId?[{...radar.radarInfo.fixedEvent,fixed:true}]:[])]){
  const radarInfo=radarEventDisplay(config,event);
  add('radar',radarMapKey(event),radarInfo.name,event.gridIdx,radarInfo.status,{radarInfo});
 }
 layers.boss=boss?.info?'已同步':'未同步';if(boss?.info?.bossId>0)add('boss','boss-'+boss.info.bossId,'世界Boss '+boss.info.bossId,boss.info.gridIdx,'伤害达标奖励与每日首战独立检查');
 const inventory=bag?normalize(bag).items:null;
 const resources=['汽油','种子','公会科技点'].map(id=>({id,name:id==='公会科技点'?'科技点':id,value:Array.isArray(inventory)&&inventory.filter(i=>i.itemId===id).every(i=>Number.isSafeInteger(i.num)&&i.num>=0)?inventory.filter(i=>i.itemId===id).reduce((n,i)=>n+i.num,0):null}));
 const usage=ledger.snapshot(),counters=usage.counters,pending=ledger.pendingCounters(),confirmed=ledger.confirmedCounters?.();
 const fuelActivities=[['万吨（含维修）','treasurePetrol'],['城战（含维修）','cityWarPetrol'],['联盟情报','radarPetrol'],['海盗首杀及重复挑战','piratePetrol'],['世界Boss','worldBossPetrol'],['硅矿采集','chipMinePetrol'],['限时入侵首领及预部署','limitedBossPetrol'],['资源地占领','resourceFieldPetrol']].map(([name,key])=>({name,confirmed:confirmed&&Number.isSafeInteger(confirmed[key]??0)?confirmed[key]??0:null,pending:Number.isSafeInteger(pending[key]??0)?pending[key]??0:null}));
 const sum=key=>fuelActivities.every(r=>r[key]!==null)?fuelActivities.reduce((n,r)=>n+r[key],0):null;
 const fuelUsage={day:usage.day,stock:resources.find(r=>r.id==='汽油')?.value??null,confirmed:sum('confirmed'),pending:sum('pending'),activities:fuelActivities};
 const budgets=[['情报','radarPetrol',settings.radar.dailyPetrolLimit],['城战','cityWarPetrol',settings.cityWar.dailyPetrolLimit],['巨轮维修','treasureRepairPetrol',settings.treasure.dailyRepairPetrolLimit]].map(([name,key,limit])=>({name,limit,used:counters[key]??0,pending:pending[key]??0,remaining:limit?Math.max(0,limit-(counters[key]??0)):null}));
 const firstLimit=settings.pirateHunt.fuelBudget;
 budgets.push({name:'首杀本次',limit:firstLimit,used:pirateSpent,pending:pending.piratePetrol??0,remaining:firstLimit?Math.max(0,firstLimit-pirateSpent):null});
 budgets.push({name:'Boss首战今日',limit:0,used:counters.worldBossPetrol??0,pending:pending.worldBossPetrol??0,remaining:null});
 const targetPoint=(grid,uid,preferred)=>{
  if(uid){const ship=points.find(p=>p.layer==='treasure'&&p.key==='treasure-'+String(uid));if(ship)return ship;}
  for(const layer of [preferred,'boss','radar','treasure','pirates','cities','chipMine','fields'].filter(Boolean)){const point=points.find(p=>p.layer===layer&&p.grid===grid);if(point)return point;}
  return null;
 };
 for(const f of fleets){const raw=own?.fleets.find(r=>r.buildingId===f.id),grid=raw?.state===2?raw.targetGridIdx:raw?.curGridIdx;
  const held=Object.entries(records).find(([key,r])=>r.details?.buildingId===f.id && fleetRecordReason({[key]:r},f.id));
  const kind=held?.[1].details.kind;
  const homeIdle = f.state === '主城空闲';
  const waitingLabel=({'radarSend':'情报占用待核对','pirateFirst':'首杀战果待确认','worldBoss':'首战占用待核对','cityDispatch':'城战占用待核对','citySlot':'城战占用待核对','cityRepair':'维修待核对','treasureRepair':'维修待核对','treasureDispatch':'货轮派遣待核对','resourceFieldDispatch':'占田结果待核对'})[kind];
  const heldTask=({'radarSend':'情报','pirateFirst':'海盗首杀','worldBoss':'世界Boss'})[kind];
  if(homeIdle && waitingLabel)f.dispatchNote=waitingLabel;
  const preferred=({'radarSend':'radar','pirateFirst':'pirates','worldBoss':'boss'})[held?.[1].details.kind];
  const target=grid>0?targetPoint(grid,raw?.treasureLootUid,preferred):null;
  const ship=(treasure?.treasure??[]).find(t=>String(t.uid)===String(raw?.treasureLootUid));
  const city=cityCfg.find(c=>c.id===(raw?.state===2?raw.targetCityId:raw?.cityId));
  const targetCity=raw?.state===2?raw.targetCityId:raw?.cityId;
  const mining = raw?.chipWar?.rewardTs > 0;
  // 城战排队/战斗回包可只给cityId而省略格子；行军阶段仍核对实际目标格。
  const cityWar=!homeIdle&&!heldTask&&!mining&&!raw?.treasureLootUid&&(kind==='cityDispatch'||(targetCity>0&&declarations.some(d=>d.cityId===targetCity)&&([3,5].includes(raw?.state)||raw?.state===2&&grid===map?.cityInfo?.[targetCity]?.gridIdx)));
  if (!homeIdle && [1,3,5].includes(raw?.state)) {
   const hasGrid = Number.isSafeInteger(grid) && grid > 0;
   const atCity = city && (!hasGrid || map?.cityInfo?.[city.id]?.gridIdx === grid) ? city.name : null;
   const mineName = hasGrid && mineGrids.get(grid) === 1 ? mineNames.get(mines.find(m => m.gridId === grid).color) : null;
   if (raw.treasureLootUid > 0) f.location = ship ? treasureName(ship) : '货轮位置待同步';
   else if (mining) f.location = mineName || (hasGrid ? '硅矿 · 格子 ' + grid : '硅矿位置待同步');
   else if (atCity) f.location = atCity;
   else if (hasGrid) {
    const places = new Set(points.filter(p => p.grid === grid && !['fleets','traffic','fields'].includes(p.layer)).map(p => p.name));
    if (mineName) places.add(mineName);
    f.location = places.size === 1 ? [...places][0] : '格子 ' + grid;
   } else f.location = '位置待同步';
  }
  f.task=homeIdle?'空闲':raw?.state===4?'维修':raw?.treasureLootUid?'万吨/货轮':heldTask|| (cityWar?'城战':({'radar':'情报','pirates':'海盗目标','boss':'世界Boss'})[target?.layer]||(raw?.chipWar?.rewardTs?'芯片争夺':raw?.state===1?'驻守':raw?.state===2&&raw?.targetCityId>0?'城市行军':'未同步'));
  f.target=homeIdle?'—':f.location||(ship?treasureName(ship):target?.name||city?.name||(grid>0?'目标格 '+grid:'未同步'));
  if(cityWar)f.state='城战 · '+f.state;
  if(f.location||target)f.detail+=' · 目标 '+(f.location||target.name);
  const point=points.find(p=>p.key==='fleet-'+f.id);if(point){point.detail+=' · 当前任务 '+f.task+' · 当前目标 '+f.target;point.fleetInfo={state:f.state,dispatchNote:f.dispatchNote,durability:f.durability,maxDura:f.maxDura,task:f.task,journey:f.journey};}
 }
 const seen=new Set((own?.fleets??[]).map(f=>exactAutomationId(f.owner?.playerId||player.playerId)+':'+f.buildingId));
 for(const raw of marchFleets){
  const owner=exactAutomationId(raw.owner?.playerId),key=owner+':'+raw.buildingId;if(!owner||seen.has(key)||raw.state!==2)continue;seen.add(key);
  const start=pos(raw.startGridIdx),end=pos(raw.targetGridIdx);if(!start||!end||!(raw.startGridIdx>0)||!(raw.targetGridIdx>0))continue;
  const target=targetPoint(raw.targetGridIdx,raw.treasureLootUid),city=cityCfg.find(c=>c.id===raw.targetCityId);
  if(!raw.treasureLootUid&&target?.layer!=='treasure'&&!(raw.targetGridIdx===map?.cityInfo?.[raw.targetCityId]?.gridIdx&&declarations.some(d=>d.cityId===raw.targetCityId)))continue;
  const name=(raw.owner.nickname||'已同步玩家')+' · 舰队'+raw.buildingId.replace('远征船',''),targetName=target?.name||city?.name||'目标格 '+raw.targetGridIdx;
  const detail='行军至 '+targetName+' · 耐久 '+quantity(raw.durability)+'/'+quantity(raw.maxDura)+' · 预计到达 '+(raw.moveEndTs>0?new Date(raw.moveEndTs*1000).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai'}):'未同步');
  const motion=makeMotion(raw),ownerGuild=exactAutomationId(raw.owner.guildId),color=ownerColor(ownerGuild?Number(BigInt(ownerGuild)%1000n):null);
  add('traffic','traffic-'+key,name,raw.startGridIdx,detail,{motion,routeColor:color});routes.push({start,end,name,layer:'traffic',target:targetName,key:'traffic-'+key,color});
 }
 layers.traffic=Array.isArray(world?.fleets)?'仅显示服务器已同步的城战/货轮行军':'未同步';
 return {checkedAt:now,scenario,worldId,...base.dimensions,regions,owners,home:points.find(p=>p.layer==='fleets')??points.find(p=>p.layer==='cities'&&p.owner===ownGuildIdx),points,routes,fleets,cityWars,treasures,war:{startTime:war?.startTime??null,endTime:war?.endTime??null,inWindow:!!warOpen},layers,resources,budgets,fuelUsage,notes:[...notes,...(!map?['场景位置未读取，地图暂不可用']:[]),'行军位置按已同步起终点和时间推算，以最新同步状态为准。空联盟名称按游戏规则显示主城默认名；未同步的行军不作推测。']};
}
