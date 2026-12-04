import { exactAutomationId } from './automation-policy.mjs';
import { displayMaterial } from './config.mjs';
import { normalize } from './worlds.mjs';

export function radarMapKey(event) {
  return event.fixed ? 'radar-fixed-'+event.eventId : 'radar-'+(exactAutomationId(event.uid) ?? event.eventId);
}

function radarEventConfig(config,event) {
  const table = event.fixed ? 'RadarFixedEventCfg' : 'RadarRandEventCfg';
  return config?.tables?.[table]?.data?.find(item=>item.eventId===event.eventId);
}

export function radarEventName(config,event) {
  const row = radarEventConfig(config,event);
  const name = String(row?.eventName || row?.type || '').replace(/\{(\d+)\}/g,
    (_,index)=>row?.eventNameParams?.[index] ?? '').trim();
  return name || (event.eventId ? '情报 '+event.eventId : '联盟情报');
}

export function radarEventDisplay(config,event) {
  const configured = event.fixed && event.reward?.asset == null ? radarEventConfig(config,event)?.reward : null;
  const fromConfig = Array.isArray(configured) && configured.every(Array.isArray);
  const assets = fromConfig ? configured.map(([id,num])=>({id,num})) : event.reward?.asset;
  const rewards = Array.isArray(assets) && assets.every(row=>typeof row?.id==='string')
    ? assets.map(({id,num})=>({id,name:displayMaterial(config,id),count:normalize(num)})) : null;
  return {
    name:radarEventName(config,event),
    status:({1:'待处理',2:'已派遣',3:'处理中',4:'可领奖'})[event.state] ?? '状态未同步',
    rewards:rewards?.every(row=>Number.isSafeInteger(row.count) && row.count>=0) ? rewards : null,
    rewardsFromConfig:fromConfig,
  };
}
