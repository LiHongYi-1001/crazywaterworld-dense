export function makeCollectionRule(config, blockedTypes) {
  if (!blockedTypes?.length) return () => true;
  const blocked = new Set(blockedTypes);
  const tables = config?.tables;
  const plots = new Map((tables?.BuildingUnlockCfg?.data ?? []).map(row => [row.buildingId, row.buildingType]));
  const types = [...new Set((tables?.BuildingCfg?.data ?? []).map(row => row.buildingType).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  return ({ buildingId, type }) => !blocked.has(plots.get(buildingId) || type
    || types.find(value => buildingId?.endsWith(value)) || buildingId?.replace(/^\d+/, ''));
}
