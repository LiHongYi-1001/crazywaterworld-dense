import { guildShipSettlementAt } from './activity-directory.mjs';

// 开放与结束边界只唤醒原账号队列，协议操作仍由挂机主循环执行。
export function watchActivitySchedule(client, { wake = () => {}, now = Date.now, guildShipEnabled = () => true } = {}) {
  let calendar = [], deadline = Infinity, pending = false;
  function refresh() {
    const time = (now() + (client.serverClockOffsetMs || 0)) / 1000, boundaries = [];
    const add = (start, end) => {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) return;
      if (start > time) boundaries.push(start);
      if (end > time) boundaries.push(end);
    };
    for (const event of client.festivals ?? []) {
      add(event.startTime, event.endTime);
      for (const sub of event.subActivity ?? []) add(Math.max(event.startTime, sub.openTime || event.startTime), Math.min(event.endTime, sub.closeTime || event.endTime));
    }
    for (const event of [...calendar, client.tradeWindow, client.beautyWindow, ...(client.heroRaids ?? [])]) {
      if (event) add(event.startTime, event.endTime ?? event.finishTime);
    }
    if (guildShipEnabled() && client.guildShipWindow) {
      add(client.guildShipWindow.startTime, client.guildShipWindow.endTime);
      add(client.guildShipWindow.startTime, guildShipSettlementAt(client.guildShipWindow));
    }
    deadline = boundaries.length ? Math.min(...boundaries) * 1000 - (client.serverClockOffsetMs || 0) : Infinity;
  }
  const message = ({name, body} = {}) => {
    if (name === 'WeekInfoResponse' && Array.isArray(body?.activityTime)) calendar = body.activityTime;
    else if (!(name === 'SCGuildShipActivity' && guildShipEnabled()) && !['SCAllActivity','SCHeroRaidOpen','SCServerTimeChanged'].includes(name)) return;
    refresh();
    if (name !== 'WeekInfoResponse') { pending = true; wake(); }
  };
  client.on?.('message', message);
  const changed=()=>{pending=true;refresh();wake();};
  client.on?.('activitySettingsChanged',changed);
  refresh();
  return {
    nextAt: () => pending ? now() : deadline,
    due: () => pending || deadline <= now(),
    acknowledge() { const changed = pending || deadline <= now(); pending = false; refresh(); return changed; },
    dispose() { client.off?.('message', message); client.off?.('activitySettingsChanged',changed); },
  };
}
