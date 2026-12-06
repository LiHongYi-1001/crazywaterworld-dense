import { AsyncLocalStorage } from 'node:async_hooks';
import { ENTRY_QUERIES } from './game.mjs';

const round = new AsyncLocalStorage();
const fields = new Map([['AllItemRequest', 'items'], ['OnWaterRequest', 'building'], ['AllHeroRequest', 'heroes']]);
const requestsByResponse = new Map([...fields.keys()].map(name => [name.replace(/Request$/, 'Response'), name]));
const maxAgeMs = 2000;
const gameDay = client => Math.floor((Date.now() + (client.serverClockOffsetMs || 0) + 28_800_000) / 86_400_000);
// 只豁免明确的观察请求。未知消息也按可能改变游戏状态处理。
const observationRequests = new Set([
  ...ENTRY_QUERIES.map(({ name }) => name),
  'Ack', 'PingRequest', 'TrialRaidInfoRequest', 'GuildInfoRequest',
  'GuildShipRequest', 'MuseumInfoRequest', 'ClickGoldInfoRequest', 'UniteWorldsPlanRequest',
]);

export async function withRoundSnapshots(client, work) {
  if (!client.on || !client.off || !Number.isSafeInteger(client.connectionEpoch)) return work();
  const state = { client, epoch:client.connectionEpoch, active:true, version:0, values:new Map() };
  const invalidate = () => { state.version++; state.values.clear(); };
  const onFrame = ({ dir, name }) => { if (dir === 'out' && !observationRequests.has(name)) invalidate(); };
  const onMessage = ({ name }) => {
    const request = requestsByResponse.get(name);
    if (request) state.values.delete(request);
    else if (name?.startsWith('SC') || name === 'PromptResponse') invalidate();
  };
  client.on('frame', onFrame);
  client.on('message', onMessage);
  client.on('close', invalidate);
  client.on('drop', invalidate);
  try { return await round.run(state, work); }
  finally {
    state.active = false;
    state.values.clear();
    client.off('frame', onFrame);
    client.off('message', onMessage);
    client.off('close', invalidate);
    client.off('drop', invalidate);
  }
}

// 仅复用规划读。fresh 强制发包，并允许把这份新回执用于下一次规划。
export async function readRoundSnapshot(client, name, timeout, { fresh = false } = {}) {
  const fetch = () => client.request(name, {}, name.replace(/Request$/, 'Response'), timeout);
  const field = fields.get(name), state = round.getStore();
  if (!field || state?.client !== client) return fetch();
  if (fresh) state.values.delete(name);
  const stable = () => state.active && client.connected === true && client.connectionEpoch === state.epoch
    && !client.readGate && !client.gapTimer && !client.watchers?.length
    && !client.pending?.some(entry => entry.name === name || !observationRequests.has(entry.name));
  if (!stable()) {
    state.values.delete(name);
    return fetch();
  }
  const started = performance.now(), day = gameDay(client), cached = state.values.get(name);
  if (cached?.day === day && started - cached.at < maxAgeMs) return cached.reply;
  state.values.delete(name);
  const version = state.version;
  const reply = await fetch();
  if (stable() && version === state.version && day === gameDay(client)
      && performance.now() - started < maxAgeMs && Array.isArray(reply?.[field])) {
    state.values.set(name, { at:started, day, reply });
  }
  return reply;
}
