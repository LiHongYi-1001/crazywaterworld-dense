import { createHash } from 'node:crypto';
import { createActionGuard, exactAutomationId, pendingBaseMaterialSpends, reconcileTrackedSpends, resourceReserve } from './automation-policy.mjs';
import { baseDemands, surveyBaseAutomation } from './base-automation.mjs';
import { displayMaterial } from './config.mjs';
import { recoverFactoryProduction } from './factory-recovery.mjs';
import { createInventoryReservations } from './inventory-reservations.mjs';
import { readStableProductionSnapshot } from './production-snapshot.mjs';
import { factoryProductionSnapshot, readSpendState, usesNativeProduction } from './spend-evidence.mjs';
import { factoryRecipeAvailability, planWorld, runWorld, surveyWorld } from './world.mjs';
import { planManualProductionSupply } from './manual-production-supply.mjs';
import { normalize } from './worlds.mjs';

const request = 'StartFactoryProduceRequest';
const integer = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const snapshotChanged = new Set(['SCUpdateItem', 'SCUpdateWaterBuilding', 'SCWorkerOrder', 'SCGuildOrder',
  'SCAllActivity', 'SCVipUpdate', 'SCPlayerLevelGrade', 'SCRadarEventState', 'SCRadarUpdate', 'SCJoinGuild', 'SCLeaveGuild', 'SCGuildChanged']);

function affectsManualProduction({ name, body } = {}, stock) {
  if (!snapshotChanged.has(name) && !/^SC(?:HeroRaid|GuildShip)/.test(name ?? '')) return false;
  if (name !== 'SCUpdateItem' || !stock) return true;
  // 推送的数量已包含在库存回包里时，无需重新读取整份订单和工厂快照。
  const items = normalize(body)?.items;
  return !Array.isArray(items) || items.some(item => {
    const id = item?.itemId ?? item?.id;
    return typeof id !== 'string' || !id || !integer(item?.num) || (stock.get(id) ?? 0) !== item.num;
  });
}

function recipeCosts(recipe) {
  if (!Array.isArray(recipe.costItem)) return null;
  const costs = new Map();
  for (const pair of recipe.costItem) {
    const [id, num] = Array.isArray(pair) ? pair : [];
    const total = (costs.get(id) ?? 0) + num;
    if (typeof id !== 'string' || !id || !integer(num) || !integer(total)) return null;
    if (total) costs.set(id, total);
  }
  return [...costs].map(([id, num]) => ({ id, num }));
}

export async function readManualFactoryProducts(client, protocol, config, player, settings, ledger, buildingId, enabled,
  { batch = false, beforeIndex = null, supplyPreview = batch, productionTiming = false } = {}) {
  if (!protocol?.[request]) throw Error('当前游戏协议缺少手动排产请求');
  const active = () => { if (!enabled()) throw Error('账号或配置已变化，请重新查看工厂'); };
  const { survey, demand } = await readStableProductionSnapshot(client, active, async () => {
    const survey = await surveyWorld(client, protocol, { config, player, ...(productionTiming?{view:'production'}:{ordersOnly:true}), includeCargo:true });
    const demand = await surveyBaseAutomation(client, protocol, config, player, settings, survey, { ledger });
    return { survey, demand };
  }, undefined, (message, snapshot) => affectsManualProduction(message, snapshot.survey.stockKnown ? snapshot.survey.stock : null));
  const water = { building:survey.buildings, autoProduceEndTime:survey.autoProduceEndTime, autoProduceForever:survey.autoProduceForever };
  const snapshot = factoryProductionSnapshot(water, buildingId);
  if (!snapshot) throw Error('工厂未建成或队列未完整同步');
  const { building, queue } = snapshot;
  if (!integer(survey.factorySlots, 1) || (!batch && queue.length >= survey.factorySlots)) throw Error('制造位已满或容量未同步');
  const nativeTarget = usesNativeProduction(client, water, building) ? building.factory.autoProductId : null;
  const cut = beforeIndex == null ? queue.length : queue.findIndex(row => row.idx === beforeIndex);
  if (beforeIndex != null && (!protocol.CancelFactoryProduceRequest || nativeTarget || building.buildStartTime || building.buildFinishTime ||
      cut <= 0 || queue.slice(cut).some(row => row.finishTime)))
    throw Error('可插入位置已变化，或原生自动生产正在接管队列');

  const incoming = new Map();
  let queuesKnown = true;
  for (const factory of survey.factories.filter(row => row.level > 0)) {
    const observed = factoryProductionSnapshot(water, factory.buildingId);
    if (!observed) { queuesKnown = false; break; }
    for (const [id, count] of observed.totals) incoming.set(id, (incoming.get(id) ?? 0) + count);
  }
  const held = demand.demandKnown ? createInventoryReservations(survey, settings, {
    config, usage:ledger.snapshot(), extraDemand:baseDemands(demand, config, settings),
  })?.held : null;
  const stateKey = JSON.stringify([building.level, survey.factorySlots, nativeTarget, queue, [...snapshot.totals]]);
  const definitions = (config?.tables?.BuildingProduceCfg?.data ?? []).filter(recipe => recipe.buildType === building.type);
  const products = [];
  for (const recipe of definitions) {
    if (typeof recipe.itemId !== 'string' || !recipe.itemId || definitions.filter(row => row.itemId === recipe.itemId).length !== 1 ||
        !integer(recipe.unlockLevel) || recipe.unlockLevel > building.level) continue;
    const costs = recipeCosts(recipe);
    const window = factoryRecipeAvailability(recipe, survey.festivals, survey.serverNow);
    if (!costs || !window.allowed) continue;
    const inputs = costs.map(({ id, num }) => ({
      id, name:displayMaterial(config, id), num, held:held?.get(id) ?? 0,
      stock:survey.stockKnown ? survey.have(id) : null,
      available:survey.stockKnown ? Math.max(0, survey.have(id) - resourceReserve(settings, id) - (held?.get(id) ?? 0)) : null,
    }));
    const total = survey.have(recipe.itemId) + (incoming.get(recipe.itemId) ?? 0);
    let reason = '';
    if (recipe.itemId === nativeTarget) reason = '游戏自动生产正在补这个产物';
    else if (survey.orderCheckError || !survey.productionInputsKnown || !held) reason = survey.orderCheckError || '库存或订单预留未完整同步';
    else if (!queuesKnown || !integer(total) || !integer(survey.stockCap, 1)) reason = '在产、待领或库存上限未同步';
    else if (!batch && total >= survey.stockCap) reason = '库存、在产和待领已达上限';
    else if (inputs.some(item => item.available < item.num)) reason = '扣除订单预留后原料不足';
    const immediate = reason ? 0 : Math.min(survey.stockCap,...inputs.map(item => Math.floor(item.available / item.num)));
    let max=immediate,supplies=null;
    if(supplyPreview&&(!reason||reason==='扣除订单预留后原料不足')&&immediate<survey.stockCap){
      let low=immediate,high=survey.stockCap;
      while(low<high){
        const quantity=Math.ceil((low+high)/2);
        const plan=planManualProductionSupply(config,settings,survey,held,recipe,quantity);
        if(plan){low=quantity;supplies=plan;}
        else high=quantity-1;
      }
      max=low;
      if(max>immediate&&supplies)reason='';
    }
    products.push({ id:recipe.itemId, name:displayMaterial(config, recipe.itemId), seconds:recipe.produceTime, inputs, reason, recipe,
      owned:survey.stockKnown ? survey.have(recipe.itemId) : null, stockCap:integer(survey.stockCap, 1) ? survey.stockCap : null,
      max, immediate, supplies, full:total >= survey.stockCap });
  }
  return { buildingId, capacity:survey.factorySlots, stateKey, water, stock:survey.stockKnown ? survey.stock : null, products,
    survey,held,demand,queue,remove:queue.slice(cut).reverse() };
}

export async function startManualFactoryProduct(client, protocol, config, player, settings, ledger, quote, productId, enabled, onDispatch, factoryBatchId) {
  const shown = quote.products.find(product => product.id === productId && !product.reason);
  if (!shown) throw Error('请选择预览中可排产的产物');
  const current = () => enabled() && client.connected !== false;
  let fresh = quote;
  if (!onDispatch) {
    await recoverFactoryProduction(client, player, ledger, { enabled:current, buildingId:quote.buildingId });
    fresh = await readManualFactoryProducts(client, protocol, config, player, settings, ledger, quote.buildingId, current);
  }
  const product = fresh.products.find(row => row.id === productId);
  if (!product || fresh.stateKey !== quote.stateKey ||
      JSON.stringify(recipeCosts(product.recipe)) !== JSON.stringify(recipeCosts(shown.recipe)))
    throw Error('工厂队列或配方已变化，请重新选择产物');
  if (product.reason) throw Error(product.reason);
  if (product.full || fresh.queue.length >= fresh.capacity) throw Error('成品仓容或制造位已满，等空位后重试');

  const step = { kind:'manualFactoryStart', request, body:{ buildingId:quote.buildingId, productId },
    verify:{ capacity:fresh.capacity }, costs:recipeCosts(product.recipe), keepSpendRecord:!!onDispatch, factoryBatchId };
  const guard = createActionGuard(client, () => settings, ledger, { player, enabled:current });
  let changed = false;
  const onMessage = message => {
    if (affectsManualProduction(message, fresh.stock)) changed = true;
  };
  client.on?.('message', onMessage);
  try {
    const ticket = await guard.before(step, { waterSnapshot:fresh.water });
    if (!ticket?.spendKey) {
      await guard.cancel(step, ticket);
      throw Error('未能记录本次用料，请重新读取');
    }
    const beforeSend = () => current() && !changed && ticket.beforeSend() &&
      factoryRecipeAvailability(product.recipe, client.festivals, Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000)).allowed;
    try { if (onDispatch) onDispatch(ticket.spendKey); }
    catch (error) { await guard.cancel(step,ticket); throw error; }
    let error;
    try { await client.sendWatch(request, step.body, { window:600, beforeSend }); }
    catch (cause) { error = cause; }
    const result = await guard.after(step, ticket, { ok:false,status:'unknown' }, error);
    if (error?.notSent || (error?.prompt && error.request === request)) throw error;
    return { ...result, label:quote.buildingId + ' · ' + (result.ok ? '已确认生产 ' + product.name + ' ×1' : '排产结果待核对') };
  } finally {
    client.off?.('message', onMessage);
  }
}

const cancelRequest = 'CancelFactoryProduceRequest';
const roleOf = player => ({ worldId:exactAutomationId(player?.worldId), playerId:exactAutomationId(player?.playerId) });
const queueKey = (actor, buildingId) => 'factory-insertion:' + actor.worldId + ':' + actor.playerId + ':' +
  createHash('sha256').update(buildingId).digest('hex').slice(0,24);
const sameQueue = (left,right) => JSON.stringify(left) === JSON.stringify(right);
const nowOf = client => (Date.now() + (client.serverClockOffsetMs || 0)) / 1000;

export async function saveManualFactoryBatch(client, protocol, config, player, settings, ledger, quote, id, quantity, active) {
  const actor = roleOf(player);
  if (!actor.worldId || !actor.playerId || !active()) throw Error('角色或排产预览已变化');
  const key = queueKey(actor,quote.buildingId);
  if (ledger.hasKey(key)) throw Error('该工厂仍有手动待排项目，请先核对队列');
  const prepared = await readManualFactoryProducts(client,protocol,config,player,settings,ledger,quote.buildingId,active,
    { batch:true,beforeIndex:quote.beforeIndex });
  const product = prepared.products.find(row => row.id === id);
  if (!active() || prepared.stateKey !== quote.stateKey) throw Error('工厂队列已变化，请重新打开排产');
  const shown = quote.products.find(row => row.id === id);
  if (!product || !shown || product.reason || !integer(quantity,1) || quantity > Math.min(product.max,shown.max) ||
      JSON.stringify(recipeCosts(shown.recipe)) !== JSON.stringify(recipeCosts(product.recipe)))
    throw Error(product?.reason || '产物、原料或可排次数已变化，请重新核对');
  const supply=quantity>product.immediate;
  const supplyPlan=supply?planManualProductionSupply(config,settings,prepared.survey,prepared.held,product.recipe,quantity):null;
  if(supply&&!supplyPlan)throw Error('上游材料或设施已变化，请重新核对');
  const details = { kind:'manualFactoryBatch', ...actor, buildingId:quote.buildingId, productId:id,supply,supplyPlan,
    remaining:quantity, restore:[], remove:prepared.remove, expected:prepared.queue, note:'', anchorPending:prepared.remove.length > 0 };
  if (details.remove.length && !(details.expected[0]?.finishTime > nowOf(client) + 1)) throw Error('首件快完成，请待游戏更新队列后再插单');
  const ticket = ledger.reserve({}, {}, {}, { uniqueKey:key,details });
  ledger.confirm(ticket);
  return key;
}

export async function serviceManualFactoryBatches(client, protocol, config, player, getSettings, ledger, { enabled, only, report = () => {} } = {}) {
  const actor = roleOf(player), epoch = client.connectionEpoch;
  const current = () => enabled() && client.connected !== false && client.connectionEpoch === epoch &&
    actor.worldId && actor.playerId && actor.worldId === exactAutomationId(player.worldId) && actor.playerId === exactAutomationId(player.playerId);
  if (!current() || !ledger || !protocol?.StartFactoryProduceRequest) return;
  const queueRecords = Object.entries(ledger.keyRecords(only ? {names:[only]} : {kinds:['manualFactoryBatch']})).filter(([key, row]) => (!only || key === only) &&
    row.details?.kind === 'manualFactoryBatch' && row.details.worldId === actor.worldId && row.details.playerId === actor.playerId);
  for (const [key, record] of queueRecords) {
    if (!current()) return;
    if (!record.confirmed && !ledger.resolveKey(key,true,undefined,{ expectedPendingId:record.id })) continue;
    let job = record.details;
    const save = next => {
      ledger.updateKeyDetails(key,next);
      job = next;
    };
    const note = (reason, warning = false) => {
      if (job.note === reason) return;
      save({ ...job,note:reason });
      report({ label:job.buildingId + ' · ' + reason, ok:false, skipped:true, warning });
    };
    const finish = (id, restoring, spendKey) => {
      save({ ...job,flight:null,note:'',anchorPending:false,remaining:job.remaining-Number(!restoring),
        restore:restoring ? job.restore.slice(1) : job.restore });
      ledger.releaseCompletedKey(spendKey);
      report({ label:job.buildingId + ' · ' + (restoring ? '补回原队列 ' : '已确认手动排产 ') + displayMaterial(config,id) + ' ×1',ok:true });
    };
    const abortRewrite = reason => {
      save({ ...job,remaining:0,remove:[],flight:null,anchorPending:false });
      note(reason + (job.restore.length ? '，将按原顺序补回已撤下的任务' : ''),true);
    };
    for (let attempt=0; attempt<6 && current(); attempt++) {
      if (!job.remaining && !job.remove.length && !job.restore.length && !job.flight) { ledger.releaseCompletedKey(key); break; }
      if (job.flight?.kind === 'add') {
        const { id, restoring, spendKey } = job.flight;
        await reconcileTrackedSpends(client,player,ledger,{ key:spendKey,enabled:current });
        if (ledger.keyRecord(spendKey)?.confirmed) { finish(id,restoring,spendKey); continue; }
        note(Date.now() - job.flight.at >= 120000 ? '入队结果超时待核对，暂停本厂手动队列' : '等待游戏确认入队',true);
        break;
      }
      if(job.flight?.kind==='supply'){
        const {spendKey}=job.flight;
        await reconcileTrackedSpends(client,player,ledger,{key:spendKey,enabled:current});
        if(!ledger.keyRecord(spendKey)?.confirmed){note('上游入队结果待核对',true);break;}
        save({...job,flight:null});
        ledger.releaseCompletedKey(spendKey);
        continue;
      }
      if(job.supply&&job.remaining&&!job.flight){
        const settings=getSettings(),active=()=>current()&&getSettings()===settings;
        let fresh;
        try{fresh=await readManualFactoryProducts(client,protocol,config,player,settings,ledger,job.buildingId,active,
          {batch:true,supplyPreview:false,productionTiming:true});}
        catch(error){note(error.message,true);break;}
        const product=fresh.products.find(row=>row.id===job.productId);
        if(product?.reason==='扣除订单预留后原料不足'){
          const plan=planManualProductionSupply(config,settings,fresh.survey,fresh.held,product.recipe,job.remaining);
          if(!plan){note('上游材料、库存或设施状态已变化',true);break;}
          if(JSON.stringify(plan)!==JSON.stringify(job.supplyPlan))save({...job,supplyPlan:plan});
          const usage=ledger.snapshot();
          const priority=planWorld(fresh.survey,{config,settings,usage:{...usage,factoryBatches:[]},
            extraDemand:baseDemands(fresh.demand,config,settings),factoryDemandKnown:fresh.demand.demandKnown,
            enabled:kind=>kind==='startProduce'}).actions.filter(row=>row.fastStock);
          let sent=false;
          for(const item of plan){
            if(!active())return;
            if(item.crop){
              const crop=(config.tables?.FarmlandPlantCfg?.data??[]).find(row=>row.id===item.id);
              const plot=fresh.survey.buildings.find(row=>row.type==='农田'&&row.level>0&&!row.buildStartTime&&!row.buildFinishTime&&!row.farm?.productId);
              const [id,num]=crop?.material??[];
              if(!plot||!integer(num,1)||fresh.survey.have(id)-resourceReserve(settings,id)-(fresh.held.get(id)??0)<num)continue;
              const step={kind:'farm',request:'FarmPlantRequest',response:'OkResponse',body:{args:[{buildingId:plot.buildingId,productId:item.id}]},
                costs:[{id,num}],label:'手动排产补料 · 农田播种 '+displayMaterial(config,item.id)};
              await runWorld(client,protocol,{actions:[step]},{allowMutate:true,player,config,settings,getSettings,
                materialLedger:ledger,materialEnabled:active,onStep:report,enabled:active});
              sent=true;break;
            }
            if(priority.some(row=>row.body.buildingId===item.location&&row.body.productId!==item.id))continue;
            let quote;
            try{quote=await readManualFactoryProducts(client,protocol,config,player,settings,ledger,item.location,active,{batch:true,supplyPreview:false});}
            catch{continue;}
            if(quote.queue.length>=quote.capacity||!quote.products.some(row=>row.id===item.id&&!row.reason&&!row.full))continue;
            let spendKey;
            try{
              const result=await startManualFactoryProduct(client,protocol,config,player,settings,ledger,quote,item.id,active,key=>{
                spendKey=key;save({...job,flight:{kind:'supply',id:item.id,spendKey:key}});
              });
              if(result.ok){save({...job,flight:null});ledger.releaseCompletedKey(spendKey);report({...result,label:'手动排产补料 · '+result.label});}
              else note('上游入队结果待核对',true);
            }catch(error){
              if(error.notSent||error.prompt&&error.request===request)save({...job,flight:null});
              note(error.message,true);
            }
            sent=true;break;
          }
          if(!sent)note('等待上游补料、空位或秒级生产完成');
          break;
        }
      }
      let water, live;
      if (job.remove.length || job.flight?.kind === 'remove') {
        try { water = await readSpendState(client,'OnWater'); }
        catch (error) { note('工厂队列复查失败 · ' + error.message,true); break; }
        if (!current()) return;
        live = factoryProductionSnapshot(water,job.buildingId);
        if (!live || live.building.buildStartTime || live.building.buildFinishTime) { note('等待工厂状态同步'); break; }
      }
      if (job.flight?.kind === 'remove') {
        const { target, count, at } = job.flight;
        const remaining = job.expected.filter(row => row.idx !== target.idx);
        const signature = queue => queue.map(row => [row.productId,row.finishTime]);
        if (sameQueue(signature(live.queue),signature(remaining)) && (live.totals.get(target.productId) ?? 0) === count - 1) {
          // 服务端可以重新编号。只按已确认的相对顺序继续撤下同一批待生产任务。
          const remainingToRemove = job.remove.length - 1;
          const remove = remainingToRemove ? live.queue.slice(-remainingToRemove).reverse() : [];
          save({ ...job, expected:live.queue,remove,
            restore:[target.productId,...job.restore],flight:null,note:'' });
          continue;
        }
        note(Date.now() - at >= 120000 ? '退队结果超时待核对，暂停本厂手动队列' : '等待游戏确认退队',true);
        break;
      }
      if (job.remove.length) {
        const target = job.remove[0];
        const last = live.queue.at(-1);
        if (!protocol.CancelFactoryProduceRequest || usesNativeProduction(client,water,live.building) ||
            !sameQueue(live.queue,job.expected) || last?.idx !== target.idx || last.finishTime ||
            !(live.queue[0]?.finishTime > nowOf(client) + 1)) { abortRewrite('已停止插单，游戏队列已变化'); continue; }
        if (pendingBaseMaterialSpends(ledger,player).some(([,row]) => row.details.evidence?.body?.buildingId === job.buildingId)) {
          note('等待本厂上次操作确认',true); break;
        }
        let changed = false;
        const observe = ({name, body} = {}) => {
          if (name === 'SCUpdateWaterBuilding' && body?.building?.some(row => row.buildingId === job.buildingId)) changed = true;
        };
        client.on?.('message',observe);
        try {
          save({ ...job,flight:{ kind:'remove',target,count:live.totals.get(target.productId),at:Date.now() } });
          await client.sendWatch(cancelRequest,{ buildingId:job.buildingId,index:target.idx },{ window:600,
            beforeSend:() => !!(current() && !changed && live.queue[0].finishTime > nowOf(client) + 1) });
        } catch (error) {
          if (!error.notSent && !(error.prompt && error.request === cancelRequest)) { note('退队结果待核对',true); break; }
          abortRewrite('插单退队未完成 · ' + error.message);
        } finally { client.off?.('message',observe); }
        continue;
      }
      const settings = getSettings();
      if (!settings) break;
      const active = () => current() && getSettings() === settings;
      let prepared;
      try { prepared = await readManualFactoryProducts(client,protocol,config,player,settings,ledger,job.buildingId,active,{batch:true,supplyPreview:false}); }
      catch (error) { note(error.message,true); break; }
      if (!active()) return;
      if (job.anchorPending && !sameQueue(prepared.queue,job.expected)) { abortRewrite('已停止插单，队列位置已变化'); continue; }
      if (prepared.queue.length >= prepared.capacity) { note('制造位已满，等空位后继续'); break; }
      const planned = prepared.products.find(row => row.id === job.productId);
      const restoring = !job.remaining || (planned?.full && job.restore.length > 0);
      const id = restoring ? job.restore[0] : job.productId;
      const product = prepared.products.find(row => row.id === id);
      if (!product || product.reason || product.full) { note(product?.reason || (product?.full ? product.name + '已满仓，腾仓后继续' : '产物配方待核对')); break; }
      let spendKey;
      try {
        const result = await startManualFactoryProduct(client,protocol,config,player,settings,ledger,prepared,id,active,spend => {
          save({ ...job,flight:{ kind:'add',id,restoring,spendKey:spend,at:Date.now() } });
          spendKey = spend;
        }, record.id);
        if (!result.ok) { note('等待游戏确认入队',true); break; }
        finish(id,restoring,spendKey);
      } catch (error) {
        if (error.notSent || (error.prompt && error.request === request)) save({ ...job,flight:null });
        note(error.message,true);
        break;
      }
    }
    if (!job.remaining && !job.remove.length && !job.restore.length && !job.flight && ledger.hasKey(key)) ledger.releaseCompletedKey(key);
  }
}
