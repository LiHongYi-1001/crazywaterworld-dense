import { readWeekOrder } from './activities.mjs';
import { displayMaterial } from './config.mjs';
import { normalize } from './worlds.mjs';
import { SPEED_UP_ITEM, SPEED_UP_ITEM_TYPE } from './world.mjs';
import { createActionGuard, pendingBaseMaterialSpends, reconcileTrackedSpends } from './automation-policy.mjs';
import { reconcileBaseMaterialSpends } from './base-material-settlement.mjs';
import { readInventoryReservations, readyStockFirst } from './inventory-reservations.mjs';
import { productionSkipReason } from './production-eligibility.mjs';
import { currentBaseMaterialSpends } from './order-material-check.mjs';
import { shipSnapshot } from './spend-evidence.mjs';

function watchCargoManifest(client, ship) {
  const index=ship.index, expected=shipSnapshot({ship:[ship]},index);
  let changed=!expected;
  const review=data=>{
    const fresh=shipSnapshot(data,index);
    if(!expected||!fresh||fresh.status!==expected.status||fresh.manifest!==expected.manifest||
        fresh.slots.some((slot,i)=>slot.filled!==expected.slots[i].filled))changed=true;
  };
  const observe=({name,body})=>{if(name==='CargoShipsResponse')review(normalize(body));};
  const onSent=({name,body})=>{
    if((name==='FillCargoShipRequest'&&body?.shipIndex===index) || (name==='DrawShipRewardRequest'&&body?.index===index))changed=true;
  };
  client.on?.('message',observe);client.on?.('request-sent',onSent);
  return {current:()=>!changed,review,close(){client.off?.('message',observe);client.off?.('request-sent',onSent);}};
}

export async function serviceCargo(client, config, { enabled, log, testSpeedUp = false, getSettings, ledger, player, beforeAction, afterAction, beforeReward, dryRun = false }) {
  const guard = createActionGuard(client, getSettings, ledger, { enabled, player });
  const prepare = beforeAction ?? guard.before, settle = afterAction ?? guard.after;
  const ships = async () => {
    const data = normalize(await client.request('CargoShipsRequest', {}));
    return (data?.ship ?? []).map(ship => ({ ...ship, index: ship.index ?? 0 }));
  };
  const initial = await ships();
  if (!dryRun) {
    const shipMaterials = new Set(initial.flatMap(row => (row.orderItem ?? []).map(slot => slot.asset?.id)));
    const slotTargets = initial.flatMap(row => (row.orderItem ?? []).map((_, i) => 'cargo:' + row.index + ':' + (i + 1)));
    await reconcileTrackedSpends(client, player, ledger, { enabled, materialIds: shipMaterials, targets: slotTargets, probes: new Set(['CargoShips']) });
  }
  let available;
  let previewHolds;
  let skippedCargo=new Map();
  let speedUsed = false;
  let plannedLoads = 0;
  let remainingShips = initial.slice();
  const loading = ship => (ship.status ?? 0) === 0;
  while (remainingShips.length && enabled()) {
    const pref = getSettings?.();
    const priorityKey=JSON.stringify(pref?.factory?.demandPriority);
    const used = (ledger?.snapshot().counters?.cargoLoads ?? 0) + plannedLoads;
    const limit = pref?.cargo.dailyLoadLimit;
    const limited = limit > 0 && used >= limit;
    if (loading(remainingShips[0]) && !limited) {
      if (pref?.factory?.demandPriority && !dryRun) available = null;
      if (!available) {
        const materialIds = new Set(remainingShips.filter(loading)
          .flatMap(row => (row.orderItem ?? []).filter(slot => !slot.filled).map(slot => slot.asset?.id)));
        if (!dryRun) {
          await reconcileBaseMaterialSpends(client, player, ledger, { enabled, materialIds });
          await reconcileTrackedSpends(client, player, ledger, { enabled, materialIds });
        }
        const allocation=await readInventoryReservations(client,config,pref,player,ledger,'cargo');
        if(allocation) {
          available=new Map([...allocation.survey.stock].map(([id])=>[id,allocation.reservations.available('cargo',id)]));
          skippedCargo=new Map(allocation.reservations.skipped.filter(row=>row.record.source==='cargo').map(row=>[row.record.cargoIndex,row.blockers]));
        } else {
        const [inventory, order] = await Promise.all([
          client.request('AllItemRequest', {}).then(normalize), readWeekOrder(client, undefined, config),
        ]);
        available = new Map((inventory.items ?? []).map(item => [item.itemId, Number(item.num)]));
        if (!order.finished) for (const [id, num] of order.needed) available.set(id, (available.get(id) ?? 0) - num);
        }
      }
    }
    if (dryRun && !previewHolds) previewHolds = await currentBaseMaterialSpends(client, player, ledger, {
      materialIds:new Set(remainingShips.filter(loading).flatMap(ship=> (ship.orderItem??[]).filter(slot=>!slot.filled).map(slot=>slot.asset?.id))),
    });
    const records = previewHolds ?? pendingBaseMaterialSpends(ledger, player);
    const pending = records.map(([, record]) => record.details);
    const heldMaterials = new Set(pending.flatMap(details => details.materials));
    const heldTargets = new Set(pending.flatMap(details => details.targets ?? []));
    if (available && loading(remainingShips[0]) && !limited) {
      const needs = ship => (ship.orderItem ?? []).flatMap((slot, i) => slot.filled ? []
        : [{ ...slot.asset, held:heldTargets.has('cargo:' + ship.index + ':' + (i+1)) || heldMaterials.has(slot.asset?.id) }]);
      remainingShips = readyStockFirst(remainingShips, id => available.get(id) ?? 0, needs, ship =>
        loading(ship) && !skippedCargo.has(ship.index) && needs(ship).every(item => !item.held));
    }
    let state = remainingShips.shift();
    const index = state.index;
    const label = '贸易港 ' + index + ' 号船';
    if (loading(state)) {
      if (limited) {
        log(label + '今日装货已达上限 ' + limit, { skipped:true, reason:'达到每日装货上限' });
        continue;
      }
      if(skippedCargo.has(index)){
        log(label+'暂缓装货',{skipped:true,reason:productionSkipReason(skippedCargo.get(index),id=>displayMaterial(config,id))});
        continue;
      }
      const slots = [], labels = [], heldSlots = new Set(), picked = new Map();
      for (const [i, slot] of (state.orderItem ?? []).entries()) {
        const { id, num } = slot.asset ?? {};
        if (slot.filled || !(num > 0)) continue;
        if (heldMaterials.has(id) || heldTargets.has('cargo:' + index + ':' + (i + 1))) {
          heldSlots.add(displayMaterial(config, id));
          continue;
        }
        if ((available.get(id) ?? 0) - (picked.get(id) ?? 0) < num) continue;
        slots.push(i + 1);
        labels.push(displayMaterial(config, id) + ' ×' + num);
        picked.set(id,(picked.get(id) ?? 0) + num);
      }
      if (heldSlots.size) log(label + '暂缓装货', {
        skipped: true, ...(dryRun ? {} : { status: 'pending' }), reason: '用料待确认：' + [...heldSlots].join('、'),
      });
      const complete = state.orderItem?.length > 0 && slots.length === state.orderItem.filter(slot => !slot.filled).length;
      if (pref?.cargo.lastLoadCompleteOnly && limit > 0 && used === limit - 1 && !complete) {
        log(label + '等齐再装', {skipped:true,reason:'最后一次装货留给齐套船，当前货格尚未齐套'});
        continue;
      }
      if (slots.length && enabled()) {
        if(getSettings && getSettings()!==pref) throw Error('需求优先级或配置已变化，请重新读取贸易港');
        for (const [id,num] of picked) available.set(id,available.get(id) - num);
        const action = { kind: 'cargoLoad', scope: 'base', setting: 'cargo.enabled', request: 'FillCargoShipRequest', body: { shipIndex: index, cargoIndex: slots },
          ...(pref?.cargo.lastLoadCompleteOnly && limit > 0 ? {completeCargoLoad:complete} : {}),
          costs: slots.map(slot => ({ id: state.orderItem[slot - 1].asset.id, num: Number(state.orderItem[slot - 1].asset.num) })), counters: { cargoLoads: 1 }, label: label + '装货' };
        if (dryRun) { plannedLoads++; log(action.label + '：' + labels.join('、'), { planned: true, action: { ...action, label: action.label + '：' + labels.join('、') } }); continue; }
        let ticket, outcome;
        const manifest=action.completeCargoLoad===true ? watchCargoManifest(client,state) : null;
        try {
          ticket = await prepare(action);
          if (manifest && !ticket?.spendKey) manifest.review({ship:await ships()});
          const body = await client.request(action.request, action.body, 'FillCargoShipResponse', 15000,
            { beforeSend: () => (!manifest || manifest.current()) && enabled() && (!getSettings || getSettings()===pref)
              && priorityKey===JSON.stringify(getSettings?.()?.factory?.demandPriority) && (ticket?.beforeSend?.() ?? true) });
          if (!ticket?.spendKey) {
            state = (await ships()).find(s => s.index === index);
            if (pref && (!state || slots.some(slot => !state.orderItem?.[slot - 1]?.filled))) {
              throw Error('服务器尚未确认本批装货，额度暂时保留');
            }
          }
          outcome = { ok: true, body };
          await settle(action, ticket, outcome);
        } catch (error) {
          outcome = { ok: false, skipped: error.code === 'AUTOMATION_SKIP',
            released: !ticket || error.notSent || (error.prompt && error.request === action.request),
            error: error.message, reason: error.message };
          if (ticket?.spendKey) await settle(action, ticket, outcome, error);
          else if (ticket && (error.notSent || (error.prompt && error.request === action.request))) ledger?.cancel(ticket);
          if (client.connected === false) throw error;
        } finally { manifest?.close(); }
        if (outcome.ok) {
          if (ticket?.spendKey && enabled()) state = (await ships()).find(s => s.index === index);
          log(label + (state?.status === 1 ? '已发船：' : '交货：') + labels.join('、'), { status: outcome.status, reason: outcome.reason });
        } else {
          log(label + '装货：' + labels.join('、'), outcome);
          if (outcome.released && outcome.status !== 'unknown') for (const { id, num } of action.costs) {
            available.set(id, (available.get(id) ?? 0) + num);
          }
          continue;
        }
      }
    }
    if (state?.status === 1 && testSpeedUp && !speedUsed && enabled()) {
      const stock = normalize(await client.request('AllItemRequest', {})).items ?? [];
      if (stock.some(item => item.itemId === SPEED_UP_ITEM && item.num > 0) &&
          state.arriveTime > (Date.now() + (client.serverClockOffsetMs || 0)) / 1000 && enabled()) {
        speedUsed = true;
        const action = { kind: 'cargoSpeed', scope: 'base', setting: 'cargo.enabled', request: 'SpeedUpShipRequest',
          body: { index, speedUp: { type: SPEED_UP_ITEM_TYPE, useNum: 1 } },
          costs: [{ id: SPEED_UP_ITEM, num: 1 }], label: label + '加速' };
        if (dryRun) { log(action.label, { planned: true, action }); continue; }
        const ticket = await prepare(action);
        const outcome = { ok: true, sent: true };
        try {
          await client.sendWatch(action.request, action.body, { beforeSend: () => enabled() && (ticket?.beforeSend?.() ?? true) });
        } catch (error) {
          if (!ticket?.spendKey) throw error;
          await settle(action, ticket, Object.assign(outcome, { ok: false, error: error.message }), error);
          if (!outcome.ok) { log(action.label, outcome); continue; }
        }
        if (!outcome.status) await settle(action, ticket, outcome);
        if (!outcome.ok) { log(action.label, outcome); continue; }
        state = (await ships()).find(s => s.index === index);
        log(label + '测试加速 1 次，' + (state?.status === 2 ? '已到港' : '当前仍在运输'));
      }
    }
    if (state?.status === 2 && enabled()) {
      if (dryRun) { log(label + '收货', { planned: true, action: { kind: 'cargoReward', label: label + '领取到港货物', costs: [] } }); continue; }
      if (beforeReward) await beforeReward();
      if (!enabled()) break;
      const result = normalize(await client.request('DrawShipRewardRequest', { index }, undefined, undefined, { beforeSend:enabled }));
      const rewards = (result.reward?.asset ?? []).map(a => displayMaterial(config, a.id) + ' ×' + a.num);
      log(label + '已收货' + (rewards.length ? '：' + rewards.join('、') : ''));
    }
  }
}
