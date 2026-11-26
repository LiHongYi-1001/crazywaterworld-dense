import { exactAutomationId } from './automation-policy.mjs';

export function worldGuildNames(cities, guilds) {
  const defaults = new Map(), names = new Map(), conflicts = new Set();
  for (const city of cities ?? []) {
    const name = typeof city?.name === 'string' ? city.name.trim() : '';
    if (Number.isSafeInteger(city?.guildIndex) && city.guildIndex > 0 && name) defaults.set(city.guildIndex, name);
  }
  for (const guild of Array.isArray(guilds) ? guilds : []) {
    const id = exactAutomationId(guild?.id), name = typeof guild?.name === 'string' ? guild.name.trim() : '';
    if (!id || !name) continue;
    const index = Number(BigInt(id) % 1000n), previous = names.get(index);
    if (!index) continue;
    if (previous && (previous.id !== id || previous.name !== name)) conflicts.add(index);
    names.set(index, { id, name });
  }
  return index => {
    const custom = conflicts.has(index) ? null : names.get(index)?.name;
    const fallback = defaults.get(index);
    return { name: custom || fallback || null, defaultName: !custom && !!fallback };
  };
}
