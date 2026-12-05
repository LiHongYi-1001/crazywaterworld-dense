import { createHash, randomUUID } from 'node:crypto';
import { accountId, describeAccount, loginIdentity, loginProfiles, profileWorld, readBackupAccounts } from './accounts.mjs';
import { exactRoleIdentity } from './account-ownership.mjs';
import { exportAutomationSettings, importAutomationSettings, loadAutomationSettings, settingsFile, settingsFromNative } from './automation-settings.mjs';
import { taskSettings } from './automation.mjs';

export const ACCOUNT_BUNDLE_FORMAT = 'crazywaterword-accounts';
const portableFields = ['id', 'label', 'url', 'login', 'loginFrameHex', 'source', 'capturedAt', 'addedAt', 'lastSeen', 'roleId'];

export function exportAccountBundle(accounts, activeId, includeSettings, owner) {
  return {
    format: ACCOUNT_BUNDLE_FORMAT, version: 1, includeSettings, activeId,
    accounts: accounts.map(account => {
      const portable = Object.fromEntries(portableFields.map(field => [field, account[field] ?? null]));
      if (includeSettings) {
        const saved = loadAutomationSettings(account.id, owner === undefined ? undefined : {file:settingsFile(owner)});
        portable.settings = exportAutomationSettings(saved.revision > 0 ? saved.settings
          : settingsFromNative(taskSettings(account.automation?.tasks), account.automation));
      }
      return portable;
    }),
  };
}

export function planAccountImport(store, backup, owner, ownership) {
  const accounts = readBackupAccounts(backup, { allowStoredId: id => ownership.assignedOwnerOf(id) === owner });
  const modern = backup.format === ACCOUNT_BUNDLE_FORMAT;
  if (backup.format != null && !modern || modern && typeof backup.includeSettings !== 'boolean')
    throw new Error('请选择本控制台导出的账号备份');
  const savedAccounts = new Map(store.accounts.map(account => [account.id, account]));
  const unique = new Map();
  for (const [index, account] of accounts.entries()) {
    const worldId = profileWorld(account);
    const already = savedAccounts.get(account.id) ?? (worldId && loginProfiles(store, account).find(row => profileWorld(row) === worldId));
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
  const staged = [], entries = [];
  const drafts = store.pendingImports ?? [];
  const previous = new Map(drafts.filter(row => row.owner === owner).map(row => [row.account.id, row]));
  const newDrafts = ids.filter(id => !previous.has(id) && !savedAccounts.has(id));
  if (newDrafts.length) ownership.assertCapacity(owner, store.accounts, [...previous.keys(), ...newDrafts]);
  for (const [id, { account, index }] of unique) {
    const existing = savedAccounts.get(id);
    const raw = backup.accounts[index];
    const hasSettings = Object.hasOwn(raw, 'settings');
    if (modern && hasSettings !== backup.includeSettings) throw new Error('备份内的账号配置与所选导出类型不符');
    let settings = null, revision = 0;
    if (modern && hasSettings) {
      try { settings = importAutomationSettings(raw.settings); }
      catch { throw new Error('备份中的第 ' + (index + 1) + ' 个账号配置无效'); }
      revision = loadAutomationSettings(id,{file:settingsFile(owner)}).revision;
    }
    const pending = !existing || ownership.isPending(id);
    if (pending) {
      // 待核备份独立于生效档案，不占账号、登录家族或角色归属键。
      const { label, source, roleId } = account;
      const login = { worldId:account.login.worldId, eworldParams:{ openId:account.login.eworldParams.openId } };
      staged.push({ id:previous.get(id)?.id ?? randomUUID(), owner, account:{ id, label, source, roleId, login }, settings, revision });
    }
    entries.push({ id, title: describeAccount(existing ?? account).title, existing: !!existing, pending, settings, revision });
  }
  const baseline = entries.map(({id, existing, revision}) => [id, existing, revision, savedAccounts.get(id)?.automation ?? null, previous.get(id) ?? null]);
  const token = createHash('sha256').update(JSON.stringify([owner, backup, baseline])).digest('hex');
  const replaced = new Set(staged.map(row => row.id));
  if (drafts.filter(row => row.owner === owner && !replaced.has(row.id)).length + staged.length > 100)
    throw Error('待确认角色已达上限，请先完成已有角色登录确认');
  return {
    modern, ids:entries.filter(row => !row.pending).map(row => row.id), entries, token,
    pendingIds:staged.map(row => row.account.id), added:staged.length, skipped:accounts.length - staged.length,
    staged,
    next: { ...store, ...(staged.length ? { pendingImports:[...drafts.filter(row => !replaced.has(row.id)), ...staged] } : {}) },
  };
}

export function confirmPendingImportSettings(plan, restoreIds) {
  const confirmed = new Set(restoreIds);
  const entries = new Map(plan.entries.map(row => [row.id, row]));
  for (const draft of plan.staged) {
    const entry = entries.get(draft.account.id);
    if ((entry.existing || entry.revision > 0) && !confirmed.has(entry.id)) draft.settings = null;
  }
  return plan.next;
}

export function takePendingAccountImport(store, owner, account, proof, { soleRole = false } = {}) {
  if (!exactRoleIdentity(proof) || !store.pendingImports?.length) return null;
  const family = loginIdentity(account);
  if (!family) return null;
  const matched = store.pendingImports.filter(draft => draft.owner === owner && loginIdentity(draft.account) === family
    && (String(profileWorld(draft.account)) === String(proof.bornWorldId)
      || !profileWorld(draft.account) && draft.account.id === account.id
        && (draft.account.roleId === String(proof.roleId) || !draft.account.roleId && soleRole)));
  if (matched.length !== 1) return null;
  store.pendingImports = store.pendingImports.filter(draft => draft !== matched[0]);
  return matched[0];
}
