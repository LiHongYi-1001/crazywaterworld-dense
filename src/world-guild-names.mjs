import { exactAutomationId } from './automation-policy.mjs';

export function worldGuildShortIndex(value) {
  const id = exactAutomationId(value);
  const index = id ? Number(BigInt(id) % 1000n) : 0;
  return index ? String(index) : '';
}

export function worldGuildChoices(guilds, ownGuildId, cities) {
  if (!Array.isArray(guilds)) throw Error('联盟目录未完整同步');
  const ownIndex = worldGuildShortIndex(ownGuildId);
  const defaultNameFor = worldGuildNames(cities);
  const rows = new Map(), conflicts = new Set();
  let incomplete = false;
  for (const guild of guilds) {
    const id = exactAutomationId(guild?.id), index = worldGuildShortIndex(id);
    const name = typeof guild?.name === 'string' ? guild.name.trim() : '';
    if (!index) { incomplete = true; continue; }
    if (index === ownIndex) continue;
    const previous = rows.get(index);
    if (previous && (previous.id !== id || (name && previous.name && previous.name !== name))) conflicts.add(index);
    rows.set(index, { id, name:name || previous?.name || '', index });
  }
  const options = [...rows.values()].filter(row => !conflicts.has(row.index)).map(({name,index}) => {
    const fallback = name ? null : defaultNameFor(Number(index)).name;
    return { value:index, label:name ? name+'（编号 '+index+'）'
      : fallback ? fallback+'（编号 '+index+' · 主城默认名）' : '联盟编号 '+index+'（名称待同步）' };
  }).sort((a,b) => a.label.localeCompare(b.label,'zh-CN') || Number(a.value)-Number(b.value));
  return { options, ownIndex, reason:conflicts.size || incomplete
    ? '部分联盟编号无法确认，未列入候选。已保存的设置仍保留。' : '' };
}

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
