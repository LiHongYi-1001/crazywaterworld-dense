const bagDisplayId = '展示补给材料';
const rows = (config, name) => config?.tables?.[name]?.data ?? [];

function rewardCatalog(config) {
  const libraries = new Set(rows(config, 'TreasureLootCfg').flatMap(row => row.rewardLib ?? []));
  const overrides = Object.keys(config?.tables ?? {}).filter(name=>/^\d+_TreasureLootRewardCfg$/.test(name));
  const drops = new Set(['TreasureLootRewardCfg',...overrides].flatMap(name=>rows(config,name))
    .filter(row => libraries.has(row.libId) && Array.isArray(row.reward) && typeof row.reward[0] === 'string' && row.reward[1] > 0)
    .map(row => row.reward[0]));
  const bags = rows(config, 'ItemCfg').filter(row => row.type === '补给材料' && row.id !== bagDisplayId && drops.has(row.id));
  return { drops, bags: new Set(bags.map(row => row.id)) };
}

export function treasureRewardFilter(config, selected = [], mode = 'any', minHits = 2) {
  const exact = new Set(selected);
  if (!exact.size) return () => true;
  const needed = mode === 'all' ? exact.size : mode === 'multiple' ? minHits : 1;
  if (!Number.isSafeInteger(needed) || needed < 1 || needed > exact.size) return () => false;
  const bags = exact.delete(bagDisplayId) ? rewardCatalog(config).bags : null;
  return rewards => {
    const drops = new Set((rewards ?? []).map(asset => asset.id));
    let hits = 0;
    for (const id of exact) if (drops.delete(id)) hits++;
    if (bags && [...drops].some(id => bags.has(id))) hits++;
    return hits >= needed;
  };
}

export function treasureRewardOptions(config, materials) {
  const { drops, bags } = rewardCatalog(config);
  const labels = new Map(materials.map(row=>[row.value,row.label]));
  const choices = [...drops].filter(id=>id!==bagDisplayId).sort((a,b)=>Number(bags.has(b))-Number(bags.has(a)))
    .map(value=>({ value,label:labels.get(value)??value }));
  return [...(bags.size ? [{ value:bagDisplayId,label:'垃圾袋（任意品质）' }] : []), ...choices];
}
