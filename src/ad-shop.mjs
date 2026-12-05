import { createHash } from 'node:crypto';
import { displayMaterial } from './config.mjs';
import { normalize } from './worlds.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { adRewardsEnabled } from './activity-automation.mjs';

// V74 domestic mini-game builds: use the SDK's app/channel pair as well as the
// live AdvChannelCfg switch. Unknown or overseas packages must not use this path.
const apps = new Map([['1400', '14021170'], ['1422', '14021167']]);
const entitledRecruitApps = new Map([['1711', '14021588'], ['17001784', '14021105']]);
const recruitEntries = new Map([['hero',{id:2,field:'heroRecruitConfirmed'}],['antique',{id:7,field:'antiqueRecruitConfirmed'}]]);
const task = 'adShop';
const title = '广告商店领奖';
const inProgress = new WeakSet();

function versionAtLeast(version, minimum) {
  if (!minimum) return true;
  if (![version, minimum].every(v => typeof v === 'string' && /^\d+(\.\d+)*$/.test(v))) return false;
  const actual = version.split('.').map(Number), required = minimum.split('.').map(Number);
  for (let i = 0; i < Math.max(actual.length, required.length); i++) {
    const diff = (actual[i] ?? 0) - (required[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return true;
}

export function channelUnavailable(tables, player, clientInfo, language, { entitledRecruit = false } = {}) {
  const channel = String(clientInfo?.channelId ?? '');
  const app = apps.get(channel) ?? (entitledRecruit ? entitledRecruitApps.get(channel) : undefined);
  if (!app || String(clientInfo?.appId) !== app || language !== 'zh_CN'
    || (player?.channelId && String(player.channelId) !== channel)
    || (player?.appId && String(player.appId) !== app)) return '暂未确认此客户端支持国内免广告领奖';
  const settings = tables?.AdvChannelCfg?.data?.find(r => String(r.key) === channel);
  if (settings?.isOpen !== true || (entitledRecruit && typeof settings.minAppVersion !== 'string')
    || !versionAtLeast(clientInfo.originVersion, settings.minAppVersion))
    return entitledRecruit ? '当前渠道或客户端版本未开放广告招募' : '当前渠道或客户端版本未开放广告商店';
  const level = tables?.ModuleOpenCfg?.data?.find(r => r.moduleId === '广告')?.playerLevel;
  if (!Number.isSafeInteger(level) || !Number.isSafeInteger(player?.level)) return '未能确认广告商店开放等级';
  if (player.level < level) return '角色达到 ' + level + ' 级开放';
  return null;
}

// 记录用户在对应官方入口完成的确认，只在原角色、渠道、客户端版本和招募类别使用。
// 渠道开放表及每日次数表没有「此入口支持免广告」字段，不能自动当作已确认。
export function adRecruitConfirmation(tables, player, clientInfo, language, recruit) {
  const entry=recruitEntries.get(recruit), channel=String(clientInfo?.channelId??'');
  if(!entry || !entitledRecruitApps.has(channel) || channelUnavailable(tables,player,clientInfo,language,{entitledRecruit:true})) return null;
  const world=exactAutomationId(player?.worldId), role=exactAutomationId(player?.playerId);
  const rules=tables?.AdvEffectCfg?.data;
  const effect=Array.isArray(rules)?rules.filter(row=>row.id===entry.id):[];
  const limit=effect?.[0]?.dailyLimit;
  if(!world || !role || effect?.length!==1 || !Number.isSafeInteger(limit) || limit<1 || limit>10) return null;
  return createHash('sha256').update(JSON.stringify([world,role,channel,String(clientInfo.appId),String(clientInfo.originVersion??''),entry.id])).digest('hex');
}

export async function hasSkipPrivilege(client, tables, player, timeout) {
  const vip = tables?.VipLevelCfg?.data?.find(row => row.level === player?.vip?.vipLevel);
  if (vip?.effects?.some(([name, value]) => name === '免广告' && Number(value) > 0)) return true;
  const state = await client.request('FirstChargeRequest', {}, 'FirstChargeResponse', timeout);
  if (!Array.isArray(state?.firstCharge?.record)) throw Error('免广告权益未确认');
  return state.firstCharge.record.length > 0;
}

// 角色概况只核对权益，不通过广告渠道门，也不尝试领取。
export async function readRoleAdPrivilege(client, tables, player) {
  try {
    if (await hasSkipPrivilege(client,tables,player,5000)) return true;
    const level=player?.vip?.vipLevel, rules=tables?.VipLevelCfg?.data;
    if (!Number.isSafeInteger(level) || level<0 || !Array.isArray(rules) || !rules.length) return null;
    return level===0 || rules.some(row=>row.level===level&&Array.isArray(row.effects)) ? false : null;
  } catch {
    return null;
  }
}

export const AD_MASTER_OFF = '广告奖励总开关已关闭';

export async function readAdMode(client, tables, { player,clientInfo,language,settings,recruit }) {
  if (!adRewardsEnabled(settings)) return { reason:AD_MASTER_OFF };
  const entry=recruitEntries.get(recruit);
  const entitledRecruit=!!entry && entitledRecruitApps.has(String(clientInfo?.channelId??''));
  const reason = channelUnavailable(tables,player,clientInfo,language,{entitledRecruit});
  if (reason) return { reason };
  if (entitledRecruit) {
    const confirmation=adRecruitConfirmation(tables,player,clientInfo,language,recruit);
    if(!confirmation || settings?.ads?.[entry.field]!==confirmation)
      return {reason:'尚未确认该角色在官方客户端同一入口支持免广告招募'};
    if(!await hasSkipPrivilege(client,tables,player))
      return {reason:'当前角色没有已确认的免广告权益，此渠道不启用等待领取'};
    return {waitMs:0,confirmation,confirmationField:entry.field};
  }
  if (await hasSkipPrivilege(client,tables,player)) return { waitMs:0 };
  const { noPrivilege,waitSeconds } = settings?.ads ?? {};
  if (noPrivilege === true && Number.isSafeInteger(waitSeconds) && waitSeconds >= 5 && waitSeconds <= 120)
    return { waitMs:waitSeconds*1000 };
  return { reason:'当前账号没有免广告权益，等待领取未开启' };
}

// 无权益模式必须由账号显式授权，等待不代表播放视频或服务端必然认可。
const adContexts = new WeakMap(), adRounds = new WeakMap(), accountCooling = new Map(), issuedAccess = new WeakSet(), adEpochs = new WeakMap();
function epochState(client) {
  let state = adEpochs.get(client);
  if (!state) {
    state = { epoch:0 }; adEpochs.set(client,state);
    client.on?.('close', () => { state.epoch++; });
    client.on?.('fatal', () => { state.epoch++; });
    client.on?.('state', ({state:next}={}) => { if (next !== 'READY') state.epoch++; });
  }
  return state;
}
// 设置提交/开关变更/暂停的同步写边界调用；只作废旧授权，不删除未知消费记录。
export function cancelAdWaits(client) { if (client) epochState(client).epoch++; }
const adDay = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0) + 28800000) / 86400000);
export async function adAccess(client, tables, { player, clientInfo, language, settings, getSettings, ledger, recruit }) {
  const get = getSettings ?? (typeof settings === 'function' ? settings : () => settings);
  const current = get();
  if (!adRewardsEnabled(current)) return { reason:AD_MASTER_OFF };
  const state = epochState(client), epoch = state.epoch;
  const identity = JSON.stringify([player?.worldId, player?.playerId]);
  const account = player?.playerId != null ? identity : client;
  adContexts.set(client, { account, ledger });
  const mode = await readAdMode(client,tables,{player,clientInfo,language,settings:current,recruit});
  if (mode.reason) return mode;
  if (state.epoch !== epoch) return {reason:'广告授权已变化，本次检查已取消'};
  if (!adRewardsEnabled(get())) return { reason:AD_MASTER_OFF };
  const day = adDay(client);
  let revoked = false;
  const access = { waitMs:mode.waitMs,
    valid: () => {
      if (revoked) return false;
      const latest = get();
      const valid = state.epoch === epoch && client.connected !== false && adDay(client) === day && JSON.stringify([player?.worldId, player?.playerId]) === identity &&
        adRewardsEnabled(latest) && (!mode.confirmation || (latest?.ads?.[mode.confirmationField]===mode.confirmation &&
          adRecruitConfirmation(tables,player,clientInfo,language,recruit)===mode.confirmation)) &&
        (mode.waitMs === 0 || (latest?.ads?.noPrivilege === true && latest.ads.waitSeconds*1000 === mode.waitMs));
      if (!valid) revoked = true;
      return valid;
    } };
  issuedAccess.add(access);
  return access;
}
export function beginAdRound(client) { adRounds.set(client, { used: false }); }
export function endAdRound(client) { adRounds.delete(client); }
export const adAccessValid = access => !!access && !access.reason && issuedAccess.has(access) && access.valid();
export const AD_PACED_REASON = '本轮等待广告已用或广告入口冷却中，稍后复查';
export const AD_NOT_FINISHED_REASON = '服务器未确认广告条件，已跳过并冷却5分钟';
export const AD_PAUSED_REASON = '操作已暂停或目标已变化，未领取';
export const isAdNotFinished = error => !!error?.prompt?.args?.includes?.('adv not finished');
export function coolAd(client, target) {
  const { account = client, ledger } = adContexts.get(client) ?? {};
  if (!accountCooling.has(account)) accountCooling.set(account, new Map());
  const until = Date.now() + 300000;
  accountCooling.get(account).set(target, until);
  if (ledger) {
    const key = 'ad-cooldown:' + target + ':' + until;
    if (!ledger.hasKey(key)) ledger.reserve({}, {}, {}, { uniqueKey:key, details:{kind:'adCooldown',target,until} });
  }
}
export function takeAdSlot(client, access, { target } = {}) {
  if (!adAccessValid(access)) return false;
  const { account = client, ledger } = adContexts.get(client) ?? {};
  if (accountCooling.get(account)?.get(target) > Date.now()) return false;
  for (const record of Object.values(ledger?.keyRecords({ kinds:['adCooldown'] }) ?? {})) {
    if (record.details?.kind !== 'adCooldown') continue;
    if (record.details.until <= Date.now()) ledger.cancel({id:record.id});
    else if (record.details.target === target) return false;
  }
  if (access.waitMs > 0) {
    const round = adRounds.get(client);
    if (round?.used) return false;
    if (round) round.used = true;
  }
  return true;
}
export async function prepareAd(client, access, { type, id }, allowed) {
  const valid = () => adAccessValid(access) && client.connected !== false && allowed();
  if (!valid()) return false;
  try { await client.request('WatchAdvRequest', { type, id }, 'OkResponse', 15000, { beforeSend:valid }); }
  catch (error) { if (error.notSent) return false; throw error; }
  const deadline = Date.now() + access.waitMs;
  while (Date.now() < deadline) {
    if (!valid()) return false;
    await new Promise(resolve => setTimeout(resolve, Math.min(200, deadline - Date.now())));
  }
  return valid();
}

async function readShop(client) {
  const state = normalize(await client.request('AdvShopInfoRequest', {}, 'AdvShopInfoResponse'));
  const products = new Map();
  for (const item of state.product ?? []) {
    if (!Number.isSafeInteger(item.id) || item.id <= 0 || products.has(item.id)
      || ![item.max, item.gotTimes].every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error('广告商店商品或领取次数异常，稍后复查');
    products.set(item.id, item);
  }
  return products;
}

export async function claimAdShop(client, config, { player, clientInfo, language, enabled, schedule, report, getSettings, ledger }) {
  if (!enabled() || !schedule.due(task) || inProgress.has(client)) return;
  inProgress.add(client);
  const todayEnds = schedule.nextDay();
  let access;
  const allowed = () => enabled() && client.connected !== false && schedule.now() < todayEnds && (!access || adAccessValid(access));
  const retryIn = seconds => schedule.defer(task, Math.min(todayEnds, schedule.now() + seconds));
  try {
    access = await adAccess(client, config?.tables, { player, clientInfo, language, getSettings, ledger });
    if (access.reason || (access.waitMs > 0 && !ledger)) {
      report({ label: title, skipped: true, reason: access.reason ?? '缺少广告领取防重记录' });
      retryIn(1800);
      return;
    }
    if (!allowed()) return;
    let shop = await readShop(client);
    const ids = [...shop.keys()];
    let failed = false;
    let received = false;
    for (const id of ids) {
      const initial = shop.get(id);
      if (!initial || initial.gotTimes >= initial.max) continue;
      try {
        for (let count = initial.gotTimes; count < initial.max; count++) {
          if (!allowed()) return;
          const item = shop.get(id);
          if (!item || item.gotTimes >= item.max) break;
          const target = 'shop:' + id, day = adDay(client);
          const role = exactAutomationId(player?.worldId) + ':' + exactAutomationId(player?.playerId);
          if (Object.values(ledger?.keyRecords({ kinds:['shopTrade'], details:{shop:'ad',role,productId:id}, pendingOnly:true }) ?? {}).some(record=>!record.confirmed && !record.expired &&
            record.details?.kind === 'shopTrade' && record.details.shop === 'ad' && record.details.role === role &&
            (record.details.resetAt > 0 ? record.details.resetAt > schedule.now() : record.details.cycle === 'd'+day)
            && record.details.productId === id)) {
            report({label:title,skipped:true,reason:'前次广告商店领取待核对'});
            break;
          }
          const unresolved = Object.entries(ledger?.keyRecords({ kinds:['adShop'],details:{id,day},unconfirmedOnly:true }) ?? {})
            .filter(([,r]) => !r.confirmed && r.details?.kind === 'adShop' && r.details.id === id && r.details.day === day);
          for (const [key,r] of unresolved) if (item.gotTimes > r.details.used) ledger.resolveKey(key,true);
          if (unresolved.some(([key]) => !ledger.keyRecord(key)?.confirmed)) { report({label:title,skipped:true,reason:'前次广告商店领取结果未知，未重复发送'}); break; }
          if (!takeAdSlot(client,access,{target})) { report({label:title,skipped:true,reason:AD_PACED_REASON}); return; }
          try { if (!await prepareAd(client,access,{type:2,id},allowed)) return; }
          catch (error) { coolAd(client,target); throw error; }
          shop = await readShop(client);
          if (!allowed() || shop.get(id)?.gotTimes !== item.gotTimes || shop.get(id)?.max !== item.max) return;
          const ticket = ledger?.reserve({}, {}, {}, {uniqueKey:'ad-shop:'+day+':'+id+':'+item.gotTimes,details:{kind:'adShop',id,day,used:item.gotTimes}});
          if (!allowed()) { if(ticket)ledger.cancel(ticket); return; }
          try {
            await client.sendWatch('GotAdvRewardRequest', { id }, { beforeSend:allowed });
            shop = await readShop(client);
            const after = shop.get(id);
            if (!after || after.gotTimes !== item.gotTimes + 1) throw new Error('服务端未确认领取次数增加');
            if(ticket)ledger.confirm(ticket);
          } catch(error) {
            if(error.notSent){if(ticket)ledger.cancel(ticket);report({label:title,skipped:true,reason:error.message});return;}
            if(error.prompt && error.request==='GotAdvRewardRequest'){if(ticket)ledger.cancel(ticket);coolAd(client,target);}
            throw error;
          }
          const after = shop.get(id);
          received = true;
          const reward = item.asset?.id ? displayMaterial(config, item.asset.id) + ' ×' + item.asset.num : '商品奖励';
          report({ label: title + ' · ' + reward + '（今日已领 ' + after.gotTimes + '/' + after.max + ' 次）', ok: true });
        }
      } catch (error) {
        failed = true;
        report({ label: title + ' · ' + (initial.asset?.id ? displayMaterial(config, initial.asset.id) : '商品'), ok: false, error: error.message });
        if (client.connected === false) break;
      }
    }
    if (!allowed()) return;
    if (failed || [...shop.values()].some(item => item.gotTimes < item.max)) retryIn(300);
    else {
      if (!received) report({ label: title, skipped: true, reason: '今天没有可领取的商品' });
      schedule.defer(task, todayEnds);
    }
  } catch (error) {
    report({ label: title, ok: false, error: error.message });
    retryIn(300);
  } finally {
    inProgress.delete(client);
  }
}

