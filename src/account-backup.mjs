import { createHash } from 'node:crypto';
import { accountId, describeAccount, loginProfiles, profileWorld, readBackupAccounts } from './accounts.mjs';
import { exportAutomationSettings, importAutomationSettings, loadAutomationSettings, settingsFromNative } from './automation-settings.mjs';
import { taskSettings } from './automation.mjs';

export const ACCOUNT_BUNDLE_FORMAT = 'crazywaterword-accounts';
const portableFields = ['id', 'label', 'url', 'login', 'loginFrameHex', 'source', 'capturedAt', 'addedAt', 'lastSeen', 'roleId'];

export function exportAccountBundle(accounts, activeId, includeSettings) {
  return {
    format: ACCOUNT_BUNDLE_FORMAT, version: 1, includeSettings, activeId,
    accounts: accounts.map(account => {
      const portable = Object.fromEntries(portableFields.map(field => [field, account[field] ?? null]));
      if (includeSettings) {
        const saved = loadAutomationSettings(account.id);
        portable.settings = exportAutomationSettings(saved.revision > 0 ? saved.settings
          : settingsFromNative(taskSettings(account.automation?.tasks), account.automation));
      }
      return portable;
    }),
  };
}

export function planAccountImport(store, backup, owner, ownership) {
  const accounts = readBackupAccounts(backup);
  const modern = backup.format === ACCOUNT_BUNDLE_FORMAT;
  if (backup.format != null && !modern || modern && typeof backup.includeSettings !== 'boolean')
    throw new Error('请选择本控制台导出的账号备份');
  const savedAccounts = new Map(store.accounts.map(account => [account.id, account]));
  const unique = new Map();
  for (const [index, account] of accounts.entries()) {
    const worldId = profileWorld(account);
    const already = worldId && loginProfiles(store, account).find(row => profileWorld(row) === worldId);
    if (already) account.id = already.id;
    if (unique.has(account.id)) {
      if (modern) throw new Error('备份中包含重复账号，请重新导出');
      continue;
    }
    unique.set(account.id, { account, index });
  }
  const ids = [...unique.keys()];
  const familyIds = [...unique.values()].flatMap(({account}) =>
    [accountId(account), ...loginProfiles(store, account).map(row => row.id)]);
  ownership.assertClaim([...new Set([...ids, ...familyIds])], owner, store.accounts);
  const added = [], entries = [];
  for (const [id, { account, index }] of unique) {
    const existing = savedAccounts.get(id);
    const raw = backup.accounts[index];
    const hasSettings = Object.hasOwn(raw, 'settings');
    if (modern && hasSettings !== backup.includeSettings) throw new Error('备份内的账号配置与所选导出类型不符');
    let settings = null, revision = 0;
    if (modern && hasSettings) {
      try { settings = importAutomationSettings(raw.settings); }
      catch { throw new Error('备份中的第 ' + (index + 1) + ' 个账号配置无效'); }
      revision = loadAutomationSettings(id).revision;
    }
    if (!existing) added.push(account);
    entries.push({ id, title: describeAccount(existing ?? account).title, existing: !!existing, settings, revision });
  }
  const baseline = entries.map(({id, existing, revision}) => [id, existing, revision, savedAccounts.get(id)?.automation ?? null]);
  const token = createHash('sha256').update(JSON.stringify([owner, backup, baseline])).digest('hex');
  return {
    modern, ids, entries, token, added: added.length, skipped: accounts.length - added.length,
    next: { ...store, accounts: [...store.accounts, ...added],
      activeId: store.activeId ?? added.find(account => account.id === backup.activeId)?.id ?? added[0]?.id ?? null },
  };
}
