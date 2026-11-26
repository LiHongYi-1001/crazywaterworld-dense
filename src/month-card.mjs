import { normalize } from './worlds.mjs';

export async function readMonthCards(client, protocol) {
  const types = protocol.MonthCardType;
  const definitions = [['普通月卡', types?.MONTH_CARD_NORMAL], ['高级月卡', types?.MONTH_CARD_SENIOR]];
  if (!protocol.MonthCardRequest || !protocol.MonthCardResponse ||
      definitions.some(([, type]) => !Number.isSafeInteger(type))) return null;
  const reply = normalize(await client.request('MonthCardRequest', {}, 'MonthCardResponse', 8000).catch(() => null));
  if (!Array.isArray(reply?.cardItem)) return null;
  const now = Math.floor((Date.now() + (client.serverClockOffsetMs || 0)) / 1000);
  const cards = [];
  for (const [name, type] of definitions) {
    const matches = reply.cardItem.filter(card => card?.type === type);
    if (matches.some(card => !Number.isSafeInteger(card.endTime) || card.endTime < -1)) return null;
    const endTime = matches.some(card => card.endTime === -1) ? -1 : Math.max(0, ...matches.map(card => card.endTime));
    const state = endTime === -1 || endTime > now ? 'active' : endTime > 0 ? 'expired' : 'inactive';
    cards.push({ name, state, endTime: endTime || null });
  }
  return cards;
}

export function monthCardEffect(cards, config, effect) {
  const rows = config?.tables?.MonthCardCfg?.data;
  if (!cards || !rows?.length) return null;
  const eligible = rows.filter(row => row.effectList?.some(([name, value]) => name === effect && value > 0));
  return eligible.some(row => cards.some(card => card.name === row.id && card.state === 'active'));
}
