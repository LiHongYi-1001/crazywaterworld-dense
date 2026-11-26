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
 const cap=limit<0?options.dailyLimit:Math.min(limit,options.dailyLimit),notes=[];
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
 for(const[key,record]of Object.entries(ledger.keyRecords())){if(record.confirmed||record.details?.scope!==scope)continue;if(record.details.day===day&&state.used>=record.details.expectedCount){ledger.resolveKey(key,true);report({label:ctx.label,ok:true,reason:'已核实前次募兵次数'});}else waiting(ctx,'前次募兵结果待核实，不重复交料');return;}
 if(!state.actions.length)return waiting(ctx,state.notes.join('；'));
 const action=state.actions[0],fresh=await readGuildRecruit(client,config,player,options);if(!allowed()||fresh.used!==state.used||!fresh.actions.some(a=>hash(a)===hash(action))||hash(fresh.order)!==hash(state.order))return;
 if(beforeAction)await beforeAction(action);
 if(!allowed())return;
 const key=scope+':'+day+':'+state.used;if(ledger.hasKey(key))return waiting(ctx,'本次募兵计数已有记录');let ticket;
 try{ticket=ledger.reserve({guildRecruitOrders:1},{guildRecruitOrders:state.cap},{guildRecruitOrders:state.used},{uniqueKey:key,details:{scope,day,expectedCount:state.used+1}});}catch(error){return waiting(ctx,error.message);}
 try{const reply=await client.request('FinishGuildOrderRequest',{cityId:action.cityId},'FinishGuildOrderResponse',8000,{beforeSend:()=>{if(!allowed())throw Object.assign(new Error('募兵已取消'),{notSent:true});return true;}});const after=await readGuildRecruit(client,config,player,options);if(!hasReward(reply)||after.used<state.used+1)throw new Error('募兵奖励或实际次数未确认');ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed'});}
 catch(error){const reject=error.notSent||(error.prompt&&error.request==='FinishGuildOrderRequest');if(reject)ledger.cancel(ticket);report({label:action.label,ok:false,status:reject?'rejected':'unknown',error:error.message});}
}
export async function readGuildFort(client,config,player,options){
 const state=await readContributionCities(client,config,player,options.cityRefs),actions=[],notes=[];
 for(const city of state.cities){
  const detail=await read(client,'CityFortInfo',{cityId:city.cityId}),fort=detail.fort,cfg=table(config,'WorldFortCfg').find(r=>r.fortId===fort?.type);
  if(!fort||fort.cityId!==city.cityId||fort.state!==0||!Array.isArray(fort.process)||!cfg?.donateCost?.length||!natural(detail.dailyDonateNum))continue;
  for(const[id,total]of cfg.donateCost){if(!options.materials.includes(id)||!positive(total))continue;const rows=fort.process.filter(r=>r.itemId===id);if(rows.length>1||rows.some(r=>!natural(r.num)))continue;const before=rows[0]?.num??0,stock=await itemBalance(client,id),count=Math.min(total-before,stock-options.keepStock,options.perRoundLimit,options.dailyLimit-detail.dailyDonateNum);
   if(positive(count))actions.push({kind:'guildFort',cityId:city.cityId,type:fort.type,itemId:id,count,before,stock,used:detail.dailyDonateNum,label:'向本盟工事 '+city.cityId+' 捐献 '+id+' ×'+count,costs:[{id,num:count}]});
  }
 }
 if(!actions.length)notes.push('没有白名单内的本盟在建缺料工事，或库存/每日额度不足');return{...state,actions,notes};
}
export async function serviceGuildFort(client,config,{player,getSettings,ledger,enabled,report}){
 const settings=getSettings(),options=settings.guildFort;if(!options?.enabled||!ledger)return;const actor=exactAutomationId(player.guildId),day=dayOf(clock(client));
 const allowed=()=>enabled()&&client.connected&&getSettings()===settings&&getSettings().guildFort===options&&options.enabled&&exactAutomationId(player.guildId)===actor&&dayOf(clock(client))===day;
 const state=await readGuildFort(client,config,player,options),scope='guild-fort:'+state.worldId+':'+exactAutomationId(player.playerId)+':'+actor,ctx={report,label:'联盟工事捐料'};
 for(const[key,record]of Object.entries(ledger.keyRecords())){if(record.confirmed||record.details?.scope!==scope)continue;const e=record.details.expected,detail=await read(client,'CityFortInfo',{cityId:e.cityId}),progress=detail.fort?.process?.find(r=>r.itemId===e.itemId)?.num;
  if(record.details.day===day&&detail.fort?.type===e.type&&detail.dailyDonateNum>=e.used+e.count&&natural(progress)&&progress>=e.before+e.count){ledger.resolveKey(key,true);report({label:ctx.label,ok:true,reason:'已核实前次工事捐献'});}else waiting(ctx,'前次捐料结果待核实，不重复消耗');return;}
 if(!state.actions.length)return waiting(ctx,state.notes.join('；'));const action=state.actions[0];
 const fresh=await readGuildFort(client,config,player,options);if(!allowed()||!fresh.actions.some(a=>hash(a)===hash(action)))return;
 const key=scope+':'+day+':'+hash(action);if(ledger.hasKey(key))return;let ticket;
 try{ticket=ledger.reserve({guildFortMaterials:action.count},{guildFortMaterials:options.dailyLimit},{guildFortMaterials:action.used},{uniqueKey:key,details:{scope,day,expected:action}});}catch(error){return waiting(ctx,error.message);}
 try{const reply=await client.request('DonateFortRequest',{cityId:action.cityId,item:{itemId:action.itemId,num:action.count},selectPackNum:0},'DonateFortResponse',8000,{beforeSend:()=>{if(!allowed())throw Object.assign(new Error('工事捐料已取消'),{notSent:true});return true;}});const detail=await read(client,'CityFortInfo',{cityId:action.cityId}),progress=detail.fort?.process?.find(r=>r.itemId===action.itemId)?.num;
  if(!Array.isArray(reply.process)||detail.fort?.type!==action.type||detail.dailyDonateNum<action.used+action.count||!natural(progress)||progress<action.before+action.count||await itemBalance(client,action.itemId)>action.stock-action.count)throw new Error('工事进度、日捐量或库存扣减未确认');ledger.confirm(ticket);report({label:action.label,ok:true,status:'confirmed'});}
 catch(error){const reject=error.notSent||(error.prompt&&error.request==='DonateFortRequest');if(reject)ledger.cancel(ticket);report({label:action.label,ok:false,status:reject?'rejected':'unknown',error:error.message});}
}
