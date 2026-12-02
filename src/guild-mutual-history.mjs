// 单次互助的账号级历史；保存与恢复均不启动任务。
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { dataDirectory } from './automation-settings.mjs';
import { mutualOptions } from './guild-mutual.mjs';
import { exactAutomationId } from './automation-policy.mjs';
import { writeLedgerJson, readLedgerJson, scopedBusinessFile, withLedgerLock } from './business-ledger-store.mjs';

const file = account => scopedBusinessFile(path.join(dataDirectory(), 'guild-mutual-history.json'),{account});
function read(target) {
  try {
    const data = readLedgerJson(target, { version:1, accounts:{} });
    if (data?.version !== 1 || !data.accounts || Array.isArray(data.accounts) || typeof data.accounts !== 'object') throw Error('格式无效');
    for (const entries of Object.values(data.accounts)) {
      if (!Array.isArray(entries) || entries.some(entry => typeof entry?.id !== 'string' || !Number.isFinite(Date.parse(entry.savedAt)) || !Array.isArray(entry.options?.memberIds))) throw Error('保存记录格式无效');
      for (const entry of entries) mutualOptions(entry.options);
    }
    return data;
  } catch (error) {
    throw Error('互助设定历史读取失败，请保留文件并检查：' + error.message);
  }
}
export function readGuildMutualHistory(account) {
  const data = read(file(account));
  return Object.hasOwn(data.accounts, account) ? data.accounts[account] : [];
}
export function saveGuildMutualHistory(account, input) {
  const options = mutualOptions(input.options), names = {};
  for (const id of options.memberIds) {
    const name = input.memberNames?.[id];
    if (typeof name === 'string' && name.trim() && name.length <= 100) names[id] = name;
  }
  const target = file(account);
  return withLedgerLock(target, () => {
    const data = read(target), entry = { id: randomUUID(), savedAt: new Date().toISOString(), options, memberNames: names };
    const previous = Object.hasOwn(data.accounts, account) ? data.accounts[account] : [];
    const entries = [entry, ...previous].slice(0, 20);
    Object.defineProperty(data.accounts, account, { value:entries, enumerable:true, configurable:true, writable:true });
    writeLedgerJson(target, data);
    return entries;
  });
}

const resultFile = account => scopedBusinessFile(path.join(dataDirectory(), 'guild-mutual-results.json'),{account});
function resultKey(account, player) {
  const worldId = exactAutomationId(player?.worldId), playerId = exactAutomationId(player?.playerId);
  return worldId && playerId ? JSON.stringify([account, worldId, playerId]) : null;
}
function readResults(target) {
  const data = readLedgerJson(target, {version:1, results:{}});
  if (data?.version !== 1 || !data.results || typeof data.results !== 'object' || Array.isArray(data.results))
    throw Error('单次互助结果文件格式无效');
  return data;
}
export function readGuildMutualResult(account, player) {
  const key = resultKey(account, player);
  if (!key) return null;
  const record = readResults(resultFile(account)).results[key];
  return record?.running ? {...record, running:false, interrupted:true} : record ?? null;
}
export function saveGuildMutualResult(account, player, result) {
  const key = resultKey(account, player);
  if (!key) return;
  const target = resultFile(account);
  withLedgerLock(target, () => {
    const data = readResults(target);
    if (data.results[key]?.startedAt > result.startedAt) return;
    data.results[key] = result;
    writeLedgerJson(target, data);
  });
}
