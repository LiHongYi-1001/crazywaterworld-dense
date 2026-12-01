import fs from 'node:fs';
import path from 'node:path';

export const RESOURCE_DIRECTORY = path.resolve(import.meta.dirname, '../work/cdn/resources');
export const RESOURCE_APP_VERSION = '1.15.1';
export const resourceToken = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
export const resourceAppVersion = value => typeof value === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(value);
export const resourceRelease = (version, appVersion) => resourceAppVersion(appVersion)
  && typeof version === 'string' && /^\d{1,6}(\.\d{1,6}){3}$/.test(version) && version.startsWith(appVersion + '.');
export const resourceScenarios = ids => Array.isArray(ids) && ids.length > 0 && ids.length <= 16
  && new Set(ids).size === ids.length && ids.every(id => Number.isSafeInteger(id) && id >= 1 && id <= 2147483647);

export function activeResources(root = RESOURCE_DIRECTORY) {
  const pointer = path.join(root, 'active.json');
  if (!fs.existsSync(pointer)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(pointer, 'utf8'));
    if (!/^[a-f0-9]{16}-[a-f0-9-]{36}$/.test(data?.generation) || !resourceScenarios(data.scenarios)
      || !resourceRelease(data.version, data.appVersion) || !resourceToken(data.configVersion)
      || !resourceToken(data.mapVersion) || typeof data.activatedAt !== 'string'
      || !Number.isFinite(Date.parse(data.activatedAt))) return null;
    const directory = path.join(root, data.generation);
    const configFile = path.join(directory, 'config.json');
    const mapFiles = Object.fromEntries(data.scenarios.map(id => [id, path.join(directory, 'world_map' + id + '.json')]));
    if (![configFile, ...Object.values(mapFiles)].every(file => fs.statSync(file).isFile())) return null;
    return Object.freeze({ ...data, scenarios: Object.freeze(data.scenarios), directory, configFile,
      mapFiles: Object.freeze(mapFiles) });
  } catch {
    return null;
  }
}
