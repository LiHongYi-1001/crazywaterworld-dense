import path from 'node:path';
import { createHash } from 'node:crypto';
import { privateDataPath, projectDataDirectory } from './data-directory.mjs';
import { writeLedgerJson, readLedgerJson, scopedBusinessFile, withLedgerLock } from './business-ledger-store.mjs';

const windowLimit = 250;
const validWindow = row => Number.isSafeInteger(row?.startTime) && Number.isSafeInteger(row?.endTime) &&
  row.startTime > 0 && row.endTime > row.startTime;

function historyFile(account, world) {
  const scope = createHash('sha256').update(JSON.stringify([account, world])).digest('hex');
  return scopedBusinessFile(privateDataPath(path.join(projectDataDirectory(), 'activity-history', scope + '.json')),{account});
}

export function rememberActivityWindows(account, world, directory) {
  if (!world || !directory) return;
  const entries = Object.entries(directory).flatMap(([id, entry]) => [[id, entry],
    ...(entry.children ?? []).map(child => [child.id, child])]);
  const observed = entries.flatMap(([id, entry]) => (entry.periods ?? []).filter(validWindow)
    .map(({ startTime, endTime, rewardEndTime }) => ({ id, startTime, endTime,
      ...(Number.isSafeInteger(rewardEndTime) && rewardEndTime > endTime ? { rewardEndTime } : {}) })));
  if (!observed.length) return;
  const file = historyFile(account, world);
  withLedgerLock(file, () => {
    const old = readLedgerJson(file, []);
    const rows = new Map(old.map(row => [[row.id, row.startTime].join(':'), row]));
    for (const row of observed) rows.set([row.id, row.startTime].join(':'), row);
    const next = [...rows.values()].sort((a, b) => b.endTime - a.endTime).slice(0, windowLimit);
    if (JSON.stringify(next) !== JSON.stringify(old)) writeLedgerJson(file, next);
  });
}

export function activityHistory(account, world, now, {includeCurrent=false} = {}) {
  if (!world) return [];
  return readLedgerJson(historyFile(account, world), []).filter(row => validWindow(row) && (includeCurrent || row.endTime <= now));
}
