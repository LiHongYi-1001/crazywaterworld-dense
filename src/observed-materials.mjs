// 仅记实际回包中已经确认的商品或材料，不从总物品目录猜测。
const observed = new WeakMap();

export function observeMaterials(client, kind, ids) {
  let entry = observed.get(client);
  if (!entry || entry.epoch !== client.connectionEpoch) {
    entry = { epoch:client.connectionEpoch, lists:new Map() };
    observed.set(client, entry);
  }
  const values = entry.lists.get(kind) ?? new Set();
  for (const id of ids) if (typeof id === 'string' && id && id.length <= 160 && values.size < 1000) values.add(id);
  entry.lists.set(kind, values);
}

export function observedMaterials(client, kind) {
  const entry = client && observed.get(client);
  return entry?.epoch === client?.connectionEpoch ? [...(entry?.lists.get(kind) ?? [])] : [];
}
