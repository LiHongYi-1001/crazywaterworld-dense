import { automationWireId, exactAutomationId } from './automation-policy.mjs';
import { defaultSettings } from './automation-settings.mjs';
import { checkedAction, clock, hasReward, natural, positive, read, table, waiting } from './activity-actions.mjs';
import { displayMaterial } from './config.mjs';
import { gameplayOpenDay, seasonOf, worldOpenDays } from './reward-calendar.mjs';
import { openSeasonChests, seasonChestAccess, seasonChestInventory } from './side-rewards.mjs';

const gears = '赛季工厂_齿轮';
const COMPOSE_BATCH_LIMIT = 100;
const soapOptions = [
  {field:'composeEquipment',itemId:'红装备洗炼石',material:'装备洗炼石'},
  {field:'composePet',itemId:'红宠物洗炼石',material:'宠物洗炼石'},
];
const balance = (stock,id) => stock.get(id) ?? 0;
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const notSent = message => Object.assign(Error(message),{notSent:true});
const labelOf = (config,id) => {
  const name = displayMaterial(config,id);
  return name && name !== '未知材料' ? name : id;
};

function identity(player) {
  const world = exactAutomationId(player?.worldId), actor = exactAutomationId(player?.playerId);
  if (!world || !actor || !positive(seasonOf(player))) throw Error('当前区服、角色或赛季待同步');
  return {world,actor,season:seasonOf(player),guild:exactAutomationId(player.guildId)};
}

const scopeOf = ({world,actor,guild},kind) => ['season-rewards',kind,world,actor,...(kind==='keys'?[guild]:[])].join(':');
const pendingIn = (ledger,scope) => Object.entries(ledger?.keyRecords({details:{scope},unconfirmedOnly:true}) ?? {});
const joined = guild => guild && BigInt(guild)%1000n !== 0n;

function indexed(rows, field, valid) {
  if (!Array.isArray(rows)) throw Error('赛季记录未完整同步');
  const entries = new Map();
  for (const row of rows) {
    if (!row || !positive(row[field]) || entries.has(row[field]) || !valid(row)) throw Error('赛季记录缺失、重复或无效');
    entries.set(row[field],row);
  }
  return entries;
}

function claimedGoals(rows) {
  return [...indexed(rows,'stage',row=>['gotTeam','gotPerson'].every(key=>row[key] == null || typeof row[key] === 'boolean'))]
    .flatMap(([stage,row]) => ['gotTeam','gotPerson'].filter(key=>row[key] === true).map(key=>stage+':'+key));
}

async function readGoals(client,config,player,season) {
  const scenario = player.scenarioId || 1;
  const definitions = table(config,`${scenario}_SeasonTaskCfg`).filter(row=>row.season===season);
  const selected = definitions.length || scenario !== 1 ? definitions : table(config,'SeasonTaskCfg').filter(row=>row.season===season);
  if (!selected.length) throw Error('当前赛季和地图缺少目标配置');
  const value = await read(client,'SeasonTask');
  const stage = value?.stage ?? 0;
  if (!natural(stage)) throw Error('赛季目标阶段待同步');
  const progress = indexed(value.task,'stage',row=>natural(row.teamProgress ?? 0) && natural(row.personProgress ?? 0));
  const got = claimedGoals(value.got), claims = [];
  for (const row of selected) {
    const task = progress.get(row.stage);
    if (!task || row.stage > stage) continue;
    for (const [flag,field,target] of [['gotTeam','teamProgress','teamTarget'],['gotPerson','personProgress','personTarget']]) {
      const id = row.stage+':'+flag;
      if (positive(row[target]) && task[field] >= row[target] && !got.includes(id)) claims.push(id);
    }
  }
  return {stage,got,claims:[...new Set(claims)].sort()};
}

const goalProof = (expected,after) => expected?.request === 'GotSeasonTaskRequest' &&
  Array.isArray(expected.claims) && expected.claims.some(id=>after.got.includes(id));

async function readKeyState(client,config,actor) {
  const ids = [...new Set(table(config,'SeasonChestKeyLibCfg').map(row=>row.key).filter(id=>typeof id==='string' && id))].sort();
  if (!ids.length) throw Error('钥匙种类待同步');
  const [board,bag,info] = await Promise.all([
    client.request('SeasonChestListRequest',{},'SeasonChestListResponse',8000),
    read(client,'AllItem'),read(client,'SeasonChestInfo').catch(()=>null),
  ]);
  if (!Array.isArray(board?.chests)) throw Error('联盟钥匙挂单未完整同步');
  const offers = new Map();
  for (const entry of board.chests) {
    const id = exactAutomationId(entry?.askPid);
    if (!id || offers.has(id) || !ids.includes(entry.askItemId) || !ids.includes(entry.exItemId) ||
        entry.askItemId === entry.exItemId || (entry.exNick != null && typeof entry.exNick !== 'string'))
      throw Error('联盟钥匙挂单存在缺失或冲突');
    offers.set(id,{id,want:entry.askItemId,give:entry.exItemId,matched:Boolean(entry.exNick)});
  }
  const flow = info?.flow;
  const cost = positive(flow?.stage) && Array.isArray(flow.costItemId) && flow.costItemId.length===3 &&
    flow.costItemId.every(id=>ids.includes(id)) ? [...flow.costItemId].sort() : null;
  return {ids,offers,mine:offers.get(actor),stock:seasonChestInventory(bag),stage:flow?.stage,cost};
}

function keyPlan(state,policy) {
  const {ids,mine,offers,stock,cost,stage} = state;
  const make = (request,want,give,ally) => ({request,want,give,ally,stage,cost,
    wantedBefore:balance(stock,want),givenBefore:balance(stock,give),
  });
  if (mine?.matched) return {action:make('SeasonChestGotExchangeRequest',mine.want,mine.give),note:''};
  if (!cost) return {note:'本箱所需钥匙待同步'};
  const need = id => cost.filter(key=>key===id).length;
  const missing = ids.filter(id=>balance(stock,id)<need(id)).sort((a,b)=>(need(b)-balance(stock,b))-(need(a)-balance(stock,a)));
  const shortages = missing.map(id=>({id,num:need(id)-balance(stock,id)}));
  if (!missing.length) return {note:'本箱钥匙已齐',shortages};
  if (mine) return {note:'本人的钥匙挂单正在等盟友响应',shortages};
  const spare = id => balance(stock,id)-Math.max(policy.keepKeys,need(id));
  const ally = [...offers.values()].find(offer=>!offer.matched && missing.includes(offer.give) && spare(offer.want)>0);
  if (ally) return {action:make('SeasonChestExchangeRequest',ally.give,ally.want,ally.id),shortages};
  const give = ids.filter(id=>spare(id)>0).sort((a,b)=>spare(b)-spare(a))[0];
  return give ? {action:make('SeasonChestAskRequest',missing[0],give),shortages}
    : {note:'留足本箱钥匙及保留量后，没有可换出的钥匙',shortages};
}

function keyProof(expected,after) {
  const {request,want,give,ally,wantedBefore,givenBefore} = expected ?? {};
  if (!after.ids.includes(want) || !after.ids.includes(give) || want===give || !natural(wantedBefore) || !natural(givenBefore)) return false;
  const match = after.mine?.want === want && after.mine?.give === give;
  if (request === 'SeasonChestAskRequest') return match;
  if (balance(after.stock,want) !== wantedBefore+1) return false;
  if (request === 'SeasonChestGotExchangeRequest') return !after.mine;
  const row = after.offers.get(ally);
  return request === 'SeasonChestExchangeRequest' && balance(after.stock,give) === givenBefore-1 && (!row || row.matched);
}

function keyLabel(config,action) {
  const name = labelOf(config,action.want), cost = labelOf(config,action.give);
  if (action.request === 'SeasonChestGotExchangeRequest') return '赛季钥匙 · 领取 '+name;
  const title = action.request === 'SeasonChestAskRequest' ? '发起交换' : '与盟友交换';
  return '赛季钥匙 · '+title+' · 换出 '+cost+' · 换入 '+name;
}

function composeRecipes(config,player,season,now,policy) {
  const required = gameplayOpenDay(config,player,'赛季工厂'), opened = worldOpenDays(player,now);
  if (!positive(required) || opened == null || opened < required) return [];
  return soapOptions.filter(row=>policy[row.field]).map(option=>{
    const rows = table(config,'SeasonFactoryCfg').filter(row=>row.itemId===option.itemId && row.season<=season)
      .sort((a,b)=>b.season-a.season);
    const row = rows[0];
    if (!row || rows[1]?.season===row.season || row.cost?.[0]!==gears || row.material?.[0]!==option.material ||
        !positive(row.cost[1]) || !positive(row.material[1])) throw Error(labelOf(config,option.itemId)+'兑换配方待确认');
    return {itemId:row.itemId,material:option.material,gearCost:row.cost[1],materialCost:row.material[1]};
  });
}

const composeLimit = (recipe,stock,gearBudget) => Math.min(COMPOSE_BATCH_LIMIT,Math.floor(gearBudget/recipe.gearCost),
  Math.floor(balance(stock,recipe.material)/recipe.materialCost));

function composePlan(recipes,stock,keep) {
  let left = Math.max(0,balance(stock,gears)-keep);
  const eligible = recipes.filter(recipe=>composeLimit(recipe,stock,left)>0);
  const plans = eligible.map((recipe,index)=>{
    const num = composeLimit(recipe,stock,Math.floor(left/(eligible.length-index)));
    left -= num*recipe.gearCost;
    return {recipe,num};
  });
  for (const plan of plans) {
    const extra = Math.min(COMPOSE_BATCH_LIMIT-plan.num,
      Math.floor(balance(stock,plan.recipe.material)/plan.recipe.materialCost)-plan.num,Math.floor(left/plan.recipe.gearCost));
    plan.num += extra;
    left -= extra*plan.recipe.gearCost;
  }
  return plans.filter(plan=>plan.num>0);
}

function composeAction(recipe,num,stock) {
  return {request:'SeasonFactoryComposeRequest',...recipe,num,gearBefore:balance(stock,gears),
    materialBefore:balance(stock,recipe.material),itemBefore:balance(stock,recipe.itemId)};
}

function composeProof(action,stock) {
  return action?.request === 'SeasonFactoryComposeRequest' &&
    balance(stock,gears) === action.gearBefore-action.num*action.gearCost &&
    balance(stock,action.material) === action.materialBefore-action.num*action.materialCost &&
    balance(stock,action.itemId) === action.itemBefore+action.num;
}

const composeLabel = (config,action) => '赛季兑换 · '+labelOf(config,action.itemId)+' ×'+action.num;
const readInventory = async client => seasonChestInventory(await read(client,'AllItem'));

function reconcile(ctx,scope,after,proof,label,allowed) {
  const rows = pendingIn(ctx.ledger,scope);
  for (const [key,record] of rows) {
    if (!allowed() || !proof(record.details?.expected,after) || !ctx.ledger.resolveKey(key,true,undefined,{expectedPendingId:record.id})) {
      waiting(ctx,'前次'+label+'结果待确认');
      return 'pending';
    }
    ctx.report({label:'已回读确认前次'+label,ok:true,status:'confirmed'});
  }
  return rows.length ? 'confirmed' : null;
}

async function execute(client,ctx,{scope,expected,label,requestBody,allowed,inspect,unchanged,proof,response}) {
  let result;
  await checkedAction({...ctx,report:entry=>{result=entry;ctx.report(entry);}}, {
    scope,before:expected,expected,label,allowed,
    async send() {
      const fresh = await inspect();
      if (!allowed() || !unchanged(fresh)) throw notSent('发送前赛季状态、挂单或库存已变化');
      const beforeSend = () => ctx.enabled() && allowed();
      return response ? client.request(expected.request,requestBody,response,8000,{beforeSend}) :
        client.sendWatch(expected.request,requestBody,{window:600,beforeSend});
    },
    inspect, matches:(action,after)=>allowed() && proof(action,after), accept:response ? hasReward : ()=>true,
  });
  return result?.status === 'confirmed';
}

export async function runSeasonRewards(client,config,ctx) {
  if (!ctx.enabled() || !ctx.ledger) return;
  const role = identity(ctx.player), epoch = client.connectionEpoch;
  const fallback = ctx.getSettings?.()?.seasonRewards ?? defaultSettings().seasonRewards;
  const currentPolicy = () => ctx.getSettings?.()?.seasonRewards ?? fallback;
  const policy = {...currentPolicy()}, signature = JSON.stringify(policy);
  const current = () => ctx.enabled() && client.connected !== false && client.connectionEpoch===epoch &&
    exactAutomationId(ctx.player.worldId)===role.world && exactAutomationId(ctx.player.playerId)===role.actor &&
    JSON.stringify(currentPolicy()) === signature;
  const chestAllowed = () => current() && seasonChestAccess(config,ctx.player,clock(client)).season===role.season;
  const keyAllowed = () => chestAllowed() && role.guild===exactAutomationId(ctx.player.guildId) && joined(role.guild);
  const attempt = async (label,fn) => {
    if (!current()) return;
    try { return await fn(); }
    catch (error) { if (current()) waiting(ctx,label+' · '+error.message); }
  };

  const goalsScope = scopeOf(role,'goals');
  if (policy.claimGoals || pendingIn(ctx.ledger,goalsScope).length) await attempt('赛季目标',async()=>{
    const inspect = () => readGoals(client,config,ctx.player,role.season), state = await inspect();
    if (reconcile(ctx,goalsScope,state,goalProof,'赛季目标领取',current) || !policy.claimGoals || !state.claims.length) return;
    const expected = {request:'GotSeasonTaskRequest',claims:state.claims};
    await execute(client,ctx,{scope:goalsScope,expected,requestBody:{},
      label:'赛季目标 · 领取已达标的 '+state.claims.length+' 项奖励',allowed:current,inspect,
      unchanged:fresh=>same(fresh.claims,expected.claims),proof:goalProof,response:'GotSeasonTaskResponse',
    });
  });

  const keysScope = scopeOf(role,'keys');
  const chestPending = pendingIn(ctx.ledger,'season-chest:'+role.season).length>0;
  let mayOpen = pendingIn(ctx.ledger,keysScope).length === 0;
  if (keyAllowed() && !chestPending && (policy.exchangeKeys || !mayOpen)) await attempt('赛季钥匙',async()=>{
    const inspect = () => readKeyState(client,config,role.actor), state = await inspect();
    const settled = reconcile(ctx,keysScope,state,keyProof,'钥匙交换',keyAllowed);
    if (settled) { mayOpen = settled === 'confirmed'; return; }
    if (!policy.exchangeKeys) return;
    const {action} = keyPlan(state,policy);
    if (!action) return;
    const requestBody = action.request === 'SeasonChestAskRequest' ? {askItemId:action.want,exItemId:action.give}
      : action.request === 'SeasonChestExchangeRequest' ? {askPid:automationWireId(action.ally)} : {};
    mayOpen = await execute(client,ctx,{scope:keysScope,expected:action,requestBody,label:keyLabel(config,action),allowed:keyAllowed,
      inspect,unchanged:fresh=>same(keyPlan(fresh,policy).action,action),proof:keyProof,
    });
  });
  if (mayOpen && (policy.openChests || chestPending)) await attempt('赛季宝箱',()=>openSeasonChests(client,config,{
    ...ctx,scheduler:undefined,enabled:current,reconcileOnly:chestPending,
  }));

  const factoryScope = scopeOf(role,'factory');
  if (policy.composeEquipment || policy.composePet || pendingIn(ctx.ledger,factoryScope).length) await attempt('赛季兑换',async()=>{
    const recipes = composeRecipes(config,ctx.player,role.season,clock(client),policy);
    const inspect = () => readInventory(client);
    let stock = await inspect();
    if (reconcile(ctx,factoryScope,stock,composeProof,'赛季兑换',current) || !recipes.length) return;
    const allowed = () => current() && composeRecipes(config,ctx.player,role.season,clock(client),policy).length===recipes.length;
    for (const {recipe,num} of composePlan(recipes,stock,policy.keepGears)) {
      const amount = Math.min(num,composeLimit(recipe,stock,Math.max(0,balance(stock,gears)-policy.keepGears)));
      if (!positive(amount) || !allowed()) break;
      const action = composeAction(recipe,amount,stock);
      if (!await execute(client,ctx,{scope:factoryScope,expected:action,requestBody:{itemId:recipe.itemId,num:amount},
        label:composeLabel(config,action),allowed,inspect,unchanged:fresh=>same(composeAction(recipe,amount,fresh),action),proof:composeProof,
      })) break;
      stock = await inspect();
    }
  });
  if (current()) ctx.scheduler?.defer(ctx.key,clock(client)+60);
}

export async function planSeasonRewards(client,config,player,settings,ledger) {
  const actions = [], notes = [];
  if (!settings.schedule.seasonChest) return {actions,notes:['赛季奖励总开关已关闭']};
  const policy = settings.seasonRewards, role = identity(player), now = clock(client);
  const capture = async (kind,label,fn) => {
    if (pendingIn(ledger,scopeOf(role,kind)).length) { notes.push('前次'+label+'结果待确认'); return; }
    try { await fn(); } catch (error) { notes.push(label+' · '+error.message); }
  };
  if (policy.claimGoals) await capture('goals','赛季目标',async()=>{
    const {claims} = await readGoals(client,config,player,role.season);
    if (claims.length) actions.push({kind:'goals',label:'领取已达标的 '+claims.length+' 项赛季目标奖励'});
    else notes.push('暂无可领取的赛季目标奖励');
  });
  if (policy.openChests || policy.exchangeKeys) await capture('keys','钥匙交换',async()=>{
    const access = seasonChestAccess(config,player,now);
    if (access.reason) { notes.push(access.reason); return; }
    if (pendingIn(ledger,'season-chest:'+role.season).length) { notes.push('前次开箱结果待确认'); return; }
    const canTrade = policy.exchangeKeys && joined(role.guild);
    const state = canTrade ? await readKeyState(client,config,role.actor) : {
      stock:await readInventory(client),cost:(await read(client,'SeasonChestInfo')).flow?.costItemId,
    };
    const plan = canTrade ? keyPlan(state,policy) : {};
    if (plan.action) actions.push({kind:'key',label:keyLabel(config,plan.action),
      costs:plan.action.request==='SeasonChestGotExchangeRequest' ? [] : [{id:plan.action.give,num:1}],
    });
    if (plan.shortages?.length) notes.push('本箱缺 '+plan.shortages.map(row=>labelOf(config,row.id)+' ×'+row.num).join('、'));
    if (plan.note && plan.note !== '本箱钥匙已齐') notes.push(plan.note);
    if (policy.exchangeKeys && !canTrade) notes.push('加入联盟后可交换赛季钥匙');
    if (!policy.openChests || plan.action?.request === 'SeasonChestGotExchangeRequest') return;
    const ids = new Set(table(config,'SeasonChestKeyLibCfg').map(row=>row.key));
    if (!Array.isArray(state.cost) || state.cost.length!==3 || state.cost.some(id=>!ids.has(id))) { notes.push('本箱所需钥匙待同步'); return; }
    const costs = [...new Set(state.cost)].map(id=>({id,num:state.cost.filter(key=>key===id).length}));
    const missing = costs.filter(row=>balance(state.stock,row.id)<row.num);
    if (!missing.length) actions.push({kind:'chest',label:'开启当前赛季宝箱',costs});
    else if (!canTrade) notes.push('本箱缺 '+missing.map(row=>labelOf(config,row.id)+' ×'+(row.num-balance(state.stock,row.id))).join('、'));
  });
  if (policy.composeEquipment || policy.composePet) await capture('factory','赛季兑换',async()=>{
    const recipes = composeRecipes(config,player,role.season,now,policy);
    if (!recipes.length) { notes.push('赛季兑换未开放'); return; }
    const stock = await readInventory(client);
    for (const {recipe,num} of composePlan(recipes,stock,policy.keepGears)) actions.push({kind:'compose',
      label:composeLabel(config,{...recipe,num}),costs:[{id:gears,num:num*recipe.gearCost},{id:recipe.material,num:num*recipe.materialCost}],
    });
    notes.push('精密齿轮 '+balance(stock,gears)+' 个 · 保留 '+policy.keepGears+' 个');
  });
  return {actions,notes};
}
