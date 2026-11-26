// 单次互助的账号级历史；保存与恢复均不启动任务。
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { settingsFile } from './automation-settings.mjs';
import { mutualOptions } from './guild-mutual.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { atomicJson, readJson, withFileLock } from './json-store.mjs';

const file = () => path.join(path.dirname(settingsFile()), 'guild-mutual-history.json');
function read() {
  try {
    const data = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (data?.version !== 1 || !data.accounts || Array.isArray(data.accounts) || typeof data.accounts !== 'object') throw Error('格式无效');
    for (const entries of Object.values(data.accounts)) {
      if (!Array.isArray(entries) || entries.some(entry => typeof entry?.id !== 'string' || !Number.isFinite(Date.parse(entry.savedAt)) || !Array.isArray(entry.options?.memberIds))) throw Error('保存记录格式无效');
      for (const entry of entries) mutualOptions(entry.options);
    }
    return data;
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, accounts: {} };
    throw Error('互助设定历史读取失败，请保留文件并检查：' + error.message);
  }
}
export function readGuildMutualHistory(account) {
  const data = read();
  return Object.hasOwn(data.accounts, account) ? data.accounts[account] : [];
}
export function saveGuildMutualHistory(account, input) {
  const options = mutualOptions(input.options), names = {};
  for (const id of options.memberIds) {
    const name = input.memberNames?.[id];
    if (typeof name === 'string' && name.trim() && name.length <= 100) names[id] = name;
  }
  const data = read(), entry = { id: randomUUID(), savedAt: new Date().toISOString(), options, memberNames: names };
  const previous = Object.hasOwn(data.accounts, account) ? data.accounts[account] : [];
  Object.defineProperty(data.accounts, account, { value: [entry, ...previous].slice(0, 20), enumerable: true, configurable: true, writable: true });
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const temporary = file() + '.' + randomUUID() + '.tmp';
  try { fs.writeFileSync(temporary, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 }); fs.renameSync(temporary, file()); }
  finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  return data.accounts[account];
}

const resultFile = () => path.join(path.dirname(settingsFile()), 'guild-mutual-results.json');
function resultKey(account, player) {
  const worldId = exactAutomationId(player?.worldId), playerId = exactAutomationId(player?.playerId);
  return worldId && playerId ? JSON.stringify([account, worldId, playerId]) : null;
}
function readResults(target) {
  const data = readJson(target, {version:1, results:{}});
  if (data?.version !== 1 || !data.results || typeof data.results !== 'object' || Array.isArray(data.results))
    throw Error('单次互助结果文件格式无效');
  return data;
}
export function readGuildMutualResult(account, player) {
  const key = resultKey(account, player);
  if (!key) return null;
  const record = readResults(resultFile()).results[key];
  return record?.running ? {...record, running:false, interrupted:true} : record ?? null;
}
export function saveGuildMutualResult(account, player, result) {
  const key = resultKey(account, player);
  if (!key) return;
  const target = resultFile();
  withFileLock(target, () => {
    const data = readResults(target);
    if (data.results[key]?.startedAt > result.startedAt) return;
    data.results[key] = result;
    atomicJson(target, data);
  });
}
