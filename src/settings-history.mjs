import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';
import { exportAutomationSettings, importAutomationSettings, validateSettings } from './automation-settings.mjs';

export const settingsHistoryFile = (directory, owner, accountId) => path.join(directory, 'settings-history',
  createHash('sha256').update(JSON.stringify([owner, accountId])).digest('hex') + '.json');
export function createSettingsHistory(directory) {
  const fileFor = (owner, accountId) => settingsHistoryFile(directory,owner,accountId);
  const read = file => {
    const data = readJson(file, { version:1, entries:[] });
    if (data?.version !== 1 || !Array.isArray(data.entries)) throw Error('配置历史无法读取');
    return data;
  };
  return {
    list(owner, accountId) {
      return read(fileFor(owner, accountId)).entries.map(({ id, name, at }) => ({ id, name, at }));
    },
    preview(owner, accountId, id, catalog) {
      const entry = read(fileFor(owner, accountId)).entries.find(row => row.id === id);
      if (!entry) throw Error('该角色没有这条配置记录');
      return { name:entry.name, at:entry.at, settings:importAutomationSettings(entry.document, { catalog }) };
    },
    save(owner, accountId, name, settings, catalog) {
      const title = typeof name === 'string' ? name.trim() : '';
      if (!title || title.length > 80) throw Error('请输入 1 至 80 字的配置名称');
      const document = exportAutomationSettings(validateSettings(settings, { catalog }));
      const file = fileFor(owner, accountId);
      return withFileLock(file, () => {
        const data = read(file), entry = { id:randomUUID(), name:title, at:new Date().toISOString(), document };
        atomicJson(file, { ...data, entries:[entry, ...data.entries].slice(0,50) });
        return { id:entry.id, name:entry.name, at:entry.at };
      });
    },
  };
}
