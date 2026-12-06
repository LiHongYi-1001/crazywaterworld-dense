import { limitOrUnlimited } from './configured-limits.mjs';
import{read,table,natural,positive,clock,dayOf,moduleOpen,itemBalance,hasReward,waiting}from './activity-actions.mjs';import{exactAutomationId}from './automation-policy.mjs';import{createHash}from 'node:crypto';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
const season=player=>{const id=exactAutomationId(player.worldId);return id?Number(BigInt(id)/1000000n%1000n):0;};
export function guildRecruitLimit(config, player) {
 const all = table(config, 'GuildOrderNumCfg');
 if (!Array.isArray(all) || !all.length || all.some(row => !positive(row?.season))) return null;
 const current = season(player);
 const applicable = all.reduce((best, row) => row.season <= current ? Math.max(best, row.season) : best, 0);
 const tiers = all.filter(row => row.season === applicable);
 if (tiers.some(row => !positive(row.playerLevel) || !Number.isSafeInteger(row.maxNum) || row.maxNum < -1)
   || new Set(tiers.map(row => row.playerLevel)).size !== tiers.length) return null;
 return tiers.sort((a, b) => b.playerLevel - a.playerLevel).find(row => row.playerLevel <= player.level)?.maxNum ?? null;
}
export async function readContributionCities(client,config,player,cityRefs,{recruit=false}={}){
 const guildId=exactAutomationId(player.guildId),worldId=exactAutomationId(player.worldId),scenario=player.scenarioId||1;
 if(!guildId||!worldId||!moduleOpen(config,player,'联盟'))throw new Error('联盟身份或开放条件未确认');
 const guild=await client.request('GuildInfoRequest',{},'GuildInfoResponse'),cities=await read(client,'GuildCityInfo'),world=await read(client,'WorldInfo',{screenCenter:{x:0,y:0}});
 if(exactAutomationId(guild.guild?.guildId)!==guildId||!Array.isArray(cities.cities)||!Array.isArray(world.cities))throw new Error('本盟城市数据未完整返回');
 const index=Number(BigInt(guildId)%1000n),selected=new Set(cityRefs.filter(ref=>Number(ref.split(':')[0])===scenario).map(ref=>Number(ref.split(':')[1])));
 const owned = cities.cities.filter(c => positive(c?.cityId) && world.cities.some(w => w.id === c.cityId && w.guildIdx === index));
 if (!recruit) return {guildId, worldId, cities:owned.filter(city => selected.has(city.cityId))};
 if (new Set(owned.map(city => city.cityId)).size !== owned.length) throw Error('本盟城市列表含重复城市，等待同步');
 if (!cityRefs.length) return {guildId, worldId, cities:owned.filter(city => city.recommended === true).slice(0, 3)};
 const byId = new Map(owned.map(city => [city.cityId, city]));
 return {guildId, worldId, cities:[...selected].map(id => byId.get(id)).filter(Boolean)};
}

function selectRecruitCity(cities, mode, completed) {
 if (!cities.length) return null;
 if (mode !== 'lowest' || cities.length === 1) return cities[completed % cities.length];
 if (!cities.every(city => natural(city.defenceNum))) return null;
 return cities.reduce((lowest, city) => city.defenceNum < lowest.defenceNum ? city : lowest);
}

export async function readGuildRecruit(client,config,player,options){
 const limit=guildRecruitLimit(config,player);
 if(limit===null)throw new Error('联盟募兵次数配置缺失或异常');
 const cities=await readContributionCities(client,config,player,options.cityRefs,{recruit:true}),order=(await read(client,'GuildOrder')).order,counter=await read(client,'CounterInfo');
 const counts=counter.counters?.filter(r=>r.type==='DAILY_FINISH_GUILD_ORDER');
 if(!Array.isArray(counts)||counts.length>1)throw new Error('募兵每日次数未确认');
 const used=counts.length?counts[0].num:0;
 if(!natural(used)||!Array.isArray(order?.requirements)||!order.requirements.length||!positive(order.nextRefreshTime))throw new Error('募兵订单或次数未确认');
 const costs=order.requirements.map(r=>({id:r.id,num:r.num}));if(costs.some(r=>typeof r.id!=='string'||!positive(r.num)))throw new Error('募兵材料清单无效');
 const cap=limit<0?limitOrUnlimited(options.dailyLimit):Math.min(limit,limitOrUnlimited(options.dailyLimit)),notes=[];
 const city = selectRecruitCity(cities.cities, options.selectionMode, used);
 if (used >= cap) notes.push('今日募兵已达到设置或游戏上限');
 if (!cities.cities.length) notes.push(options.cityRefs.length ? '所选城市不属于当前联盟或场景' : '游戏暂无可用的本盟推荐城市');
 else if (!city) notes.push('候选城市的驻军数未完整返回');
 if (costs.some(c => options.blockedMaterials.includes(c.id))) notes.push('订单含禁止消耗材料');
 let enough=true;for(const c of costs)if(await itemBalance(client,c.id)-c.num<options.keepStock)enough=false;if(!enough)notes.push('募兵材料不足或达到保留线');
 const actions=notes.length?[]:[{kind:'guildRecruit',cityId:city.cityId,costs,label:'向本盟城市 '+city.cityId+' 提交募兵订单'}];return{...cities,order,used,cap,costs,actions,notes};
}
export async function serviceGuildRecruit(client,config,{player,getSettings,ledger,enabled,report,beforeAction}){
 const settings=getSettings(),options=settings.guildRecruit;if(!options?.enabled||!ledger)return;const actor=exactAutomationId(player.guildId),day=dayOf(clock(client));
 const allowed=()=>enabled()&&client.connected&&getSettings()===settings&&getSettings().guildRecruit===options&&options.enabled&&exactAutomationId(player.guildId)===actor&&dayOf(clock(client))===day;
 const state=await readGuildRecruit(client,config,player,options),scope='guild-recruit:'+state.worldId+':'+exactAutomationId(player.playerId)+':'+actor,ctx={report,label:'联盟自助募兵'};
 for(const[key,record]of Object.entries(ledger.keyRecords({details:{scope},unconfirmedOnly:true}))){if(record.confirmed||record.details?.scope!==scope)continue;if(record.details.day===day&&state.used>=record.details.expectedCount){ledger.resolveKey(key,true);report({label:ctx.label,ok:true,reason:'已核实前次募兵次数'});}else waiting(ctx,'前次募兵结果待核实，不重复交料');return;}
 if(!state.actions.length)return waiting(ctx,state.notes.join('；'));
 const action=state.actions[0],fresh=await readGuildRecruit(client,config,player,options);if(!allowed()||fresh.used!==state.used||!fresh.actions.some(a=>hash(a)===hash(action))||hash(fresh.order)!==hash(state.order))return;
 if(beforeAction)await beforeAction(action);
 if(!allowed())return;
 const key=scope+':'+day+':'+state.used;if(ledger.hasKey(key))return waiting(ctx,'本次募兵计数已有记录');let ticket;
 try{ticket=ledger.reserve({guildRecruitOrders:1},{guildRecruitOrders:state.cap},{guildRecruitOrders:state.used},{uniqueKey:key,details:{scope,day,expectedCount:state.used+1}});}catch(error){return waiting(ctx,error.message);}
 try{const reply=await client.request('FinishGuildOrderRequest',{cityId:action.cityId},'FinishGuildOrderResponse',8000,{beforeSend:()=>{if(!allowed())throw Object.assign(new Error('募兵已取消'),{notSent:true});return true;}});const after=await readGuildRecruit(client,config,player,options);if(!hasReward(reply)||after.used<state.used+1)throw new Error('募兵奖励或实际次数未确认');ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed'});}
 catch(error){const reject=error.notSent||(error.prompt&&error.request==='FinishGuildOrderRequest');if(reject)ledger.cancel(ticket);report({label:action.label,ok:false,status:reject?'rejected':'unknown',error:error.message});}
}
function fortRequirements(fort, config) {
 const costs=table(config,'WorldFortCfg').find(row=>row.fortId===fort.type)?.donateCost;
 if(!Array.isArray(costs)||!costs.length||!Array.isArray(fort.process))return null;
 const progress=new Map(),ids=new Set(),missing=[];
 for(const row of fort.process){
  if(!row?.itemId||!natural(row.num)||progress.has(row.itemId))return null;
  progress.set(row.itemId,row.num);
 }
 for(const cost of costs){
  if(!Array.isArray(cost))return null;
  const [id,total]=cost;
  if(!id||!positive(total)||ids.has(id))return null;
  ids.add(id);
  const before=progress.get(id)??0;
  if(before<total)missing.push({id,before,num:total-before});
 }
 return missing;
}

export async function readGuildFort(client,config,player,options,{ledger,remaining=limitOrUnlimited(options.perRoundLimit)}={}){
 const day=dayOf(clock(client)),state=await readContributionCities(client,config,player,options.cityRefs);
 const scope='guild-fort:'+state.worldId+':'+exactAutomationId(player.playerId)+':'+state.guildId;
 const pending=ledger?Object.entries(ledger.keyRecords({prefixes:[scope+':'],details:{scope},unconfirmedOnly:true})):[];
 const actions=[],notes=[],view={...state,scope,pending,actions,notes};
 if(!options.enabled){notes.push('联盟工事捐料未开启');return view;}
 if(pending.length){notes.push('前次捐料结果待核实，不重复消耗');return view;}
 if(!limitOrUnlimited(options.dailyLimit)){notes.push('工事每日捐料上限为0');return view;}
 if(new Set(state.cities.map(c=>c.cityId)).size!==state.cities.length)throw Error('本盟工事城市列表重复，等待同步');

 const forts=[],allowedItems=new Set(options.materials);
 let used=ledger?.snapshot({includeFactoryTasks:false}).counters.guildFortMaterials??0;
 for(const city of state.cities){
  const detail=await read(client,'CityFortInfo',{cityId:city.cityId}),fort=detail.fort;
  if(!natural(detail.dailyDonateNum))throw Error('今日工事捐料数量未同步');
  used=Math.max(used,detail.dailyDonateNum);
  if(!fort||fort.cityId!==city.cityId||fort.state!==0)continue;
  const need=fortRequirements(fort,config);
  if(need?.some(row=>allowedItems.has(row.id)))forts.push({cityId:city.cityId,type:fort.type,used:detail.dailyDonateNum,need,total:need.reduce((sum,row)=>sum+row.num,0)});
 }
 let budget=Math.min(remaining,limitOrUnlimited(options.perRoundLimit),limitOrUnlimited(options.dailyLimit)-used);
 if(!positive(budget)){notes.push('今日工事捐料额度已用完（'+used+'/'+options.dailyLimit+'）');return view;}
 if(!forts.length){notes.push('没有允许城市和材料范围内的在建缺料工事');return view;}

 view.materialsNeeded=new Set(forts.flatMap(fort=>fort.need.filter(row=>allowedItems.has(row.id)).map(row=>row.id)));
 const {items}=await read(client,'AllItem'),stock=new Map();
 if(!Array.isArray(items))throw Error('工事捐料库存未同步');
 for(const item of items){
  if(!allowedItems.has(item?.itemId))continue;
  const count=(stock.get(item.itemId)??0)+item.num;
  if(!natural(item.num)||!natural(count))throw Error('工事捐料库存未完整同步');
  stock.set(item.itemId,count);
 }
 if(day!==dayOf(clock(client)))throw Error('工事捐料核对期间已跨日');
 const available=id=>(stock.get(id)??0)-options.keepStock;
 while(forts.length&&budget>0){
  let index=0;
  if(options.preferCompletable){
   let least=Infinity;
   for(const [i,fort] of forts.entries()){
    if(fort.total<least&&fort.total<=budget&&fort.need.every(r=>allowedItems.has(r.id)&&available(r.id)>=r.num)){
     least=fort.total;index=i;
    }
   }
  }
  const [fort]=forts.splice(index,1);
  for(const {id,num,before} of fort.need){
   if(!allowedItems.has(id))continue;
   const count=Math.min(num,available(id),budget);
   if(!positive(count))continue;
   actions.push({kind:'guildFort',cityId:fort.cityId,type:fort.type,itemId:id,count,before,stock:stock.get(id),used:fort.used,
    label:'向本盟工事 '+fort.cityId+' 捐献 '+id+' ×'+count,costs:[{id,num:count}]});
   stock.set(id,stock.get(id)-count);budget-=count;
   if(!budget)break;
  }
 }
 if(!actions.length)notes.push('工事所需材料库存不足或已达到保留量');
 return view;
}

export async function serviceGuildFort(client,config,{player,getSettings,ledger,enabled,report}){
 const settings=getSettings(),options=settings.guildFort;
 if(!options?.enabled||!ledger||!enabled())return;
 const guildId=exactAutomationId(player.guildId),playerId=exactAutomationId(player.playerId),worldId=exactAutomationId(player.worldId);
 if(!guildId||!playerId||!worldId)return;
 const epoch=client.connectionEpoch,day=dayOf(clock(client)),ctx={report,label:'联盟工事捐料'};
 const allowed=()=>enabled()&&client.connected&&client.connectionEpoch===epoch&&getSettings()===settings&&settings.guildFort===options&&options.enabled
   &&exactAutomationId(player.guildId)===guildId&&exactAutomationId(player.worldId)===worldId&&exactAutomationId(player.playerId)===playerId&&dayOf(clock(client))===day;
 const state=await readGuildFort(client,config,player,options,{ledger});
 if(!allowed())return;
 if(state.pending.length){
  const [key,record]=state.pending[0],e=record.details.expected,detail=await read(client,'CityFortInfo',{cityId:e.cityId});
  const progress=detail.fort?.process?.find(row=>row.itemId===e.itemId)?.num;
  if(!allowed())return;
  if(record.details.day===day&&detail.fort?.cityId===e.cityId&&detail.fort.type===e.type&&detail.dailyDonateNum>=e.used+e.count
    &&natural(progress)&&progress>=e.before+e.count&&await itemBalance(client,e.itemId)<=e.stock-e.count&&allowed()){
   if(ledger.resolveKey(key,true,undefined,{expectedRecordId:record.id}))report({label:ctx.label,ok:true,reason:'已核实前次工事捐献'});
  }else waiting(ctx,'前次捐料结果待核实，不重复消耗');
  return;
 }
 if(!state.actions.length)return waiting(ctx,state.notes.join('；'));
 const selectedCities=new Set(options.cityRefs.filter(ref=>Number(ref.split(':')[0])===(player.scenarioId||1)).map(ref=>Number(ref.split(':')[1])));
 const ownedCities=new Set(state.cities.map(city=>city.cityId)),guildIndex=Number(BigInt(guildId)%1000n);
 const relevantCity=id=>!positive(id)||selectedCities.has(id);
 let remaining=limitOrUnlimited(options.perRoundLimit);
 for(const expected of state.actions){
  let changed=false;
  const onMessage=({name,body})=>{
   if(name==='SCUpdateItem'&&(!Array.isArray(body?.items)||body.items.some(row=>!row?.itemId||state.materialsNeeded.has(row.itemId))))changed=true;
   if(name==='SCity'&&(!Array.isArray(body?.cities)||body.cities.some(city=>!positive(city?.id)||
      selectedCities.has(city.id)&&(!natural(city.guildIdx)||(city.guildIdx===guildIndex)!==ownedCities.has(city.id)))))changed=true;
   if((name==='SCFortProcess'||name==='SCFortRemoved')&&relevantCity(body?.cityId))changed=true;
   if(name==='SCBuildFort'&&relevantCity(body?.fort?.cityId))changed=true;
   if(name==='SCFortBuilding'&&(!Array.isArray(body?.buildings)||body.buildings.some(row=>relevantCity(row?.cityId))))changed=true;
   if((name==='SCGuildChanged'&&exactAutomationId(body?.guildId)!==guildId)||name==='SCJoinGuild'||name==='SCLeaveGuild')changed=true;
  };
  client.on?.('message',onMessage);
  try{
   const fresh=await readGuildFort(client,config,player,options,{ledger,remaining}),action=fresh.actions[0];
   if(!allowed()||changed||!action||action.cityId!==expected.cityId||action.type!==expected.type||action.itemId!==expected.itemId||action.count!==expected.count)
    return waiting(ctx,'工事、捐料顺序或可用材料已变化，等待重新计算');
   const key=state.scope+':'+day+':'+hash(action);if(ledger.hasKey(key))return waiting(ctx,'本次捐料已有记录，等待工事进度更新');
   let ticket;
   try{ticket=ledger.reserve({guildFortMaterials:action.count},{guildFortMaterials:limitOrUnlimited(options.dailyLimit)},{guildFortMaterials:action.used},
    {uniqueKey:key,details:{scope:state.scope,day,expected:action}});}
   catch(error){return waiting(ctx,error.message);}
   try{
    const reply=await client.request('DonateFortRequest',{cityId:action.cityId,item:{itemId:action.itemId,num:action.count},selectPackNum:0},'DonateFortResponse',8000,{
     beforeSend:()=>{if(!allowed()||changed)throw Object.assign(Error('工事库存、归属或额度已变化，未发送捐料'),{notSent:true});return true;}
    });
    const detail=await read(client,'CityFortInfo',{cityId:action.cityId}),progress=detail.fort?.process?.find(row=>row.itemId===action.itemId)?.num;
    if(!allowed()||!Array.isArray(reply.process)||detail.fort?.cityId!==action.cityId||detail.fort.type!==action.type||detail.dailyDonateNum<action.used+action.count
      ||!natural(progress)||progress<action.before+action.count||await itemBalance(client,action.itemId)>action.stock-action.count)throw Error('工事进度、日捐量或库存扣减未确认');
    if(!allowed())throw Error('角色或设置变化，保留捐料记录待核实');
    ledger.confirm(ticket);remaining-=action.count;report({label:action.label,ok:true,status:'confirmed'});
   }catch(error){
    const rejected=error.notSent||(error.prompt&&error.request==='DonateFortRequest');
    if(rejected)ledger.cancel(ticket);
    report({label:action.label,ok:false,status:rejected?'rejected':'unknown',error:error.message});return;
   }
  }finally{client.off?.('message',onMessage);}
 }
}
