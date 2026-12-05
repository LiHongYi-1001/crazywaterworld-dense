import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { projectDataDirectory } from '../../src/data-directory.mjs';

// Fixtures must select an isolated store before loading the account module.
export async function bindConsoleFixtureGuests() {
  assert(process.env.CW_DATA_DIR, '测试必须显式设置数据目录');
  const fixture = fs.realpathSync(process.env.CW_DATA_DIR);
  const formal = projectDataDirectory({});
  const relative = path.relative(fs.existsSync(formal) ? fs.realpathSync(formal) : formal, fixture);
  assert(relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative), '测试数据目录不能位于正式数据目录');
  const { DATA_DIR, loadStore } = await import('../../src/accounts.mjs');
  assert.equal(fs.realpathSync(DATA_DIR), fixture, '账号模块必须在测试设置数据目录后加载');
  const store = loadStore();
  assert(store.accounts.length > 0, '请先保存离线角色');
  const { openAuthStore } = await import('../../src/system-auth-store.mjs');
  const auth = openAuthStore(fixture), limits = auth.resourceLimits();
  if (store.accounts.length > limits.accountsPerUser)
    auth.update(data => { data.resourceLimits = {...limits, accountsPerUser:store.accounts.length}; });
  const { createAccountOwnership, GUEST_OWNER } = await import('../../src/account-ownership.mjs');
  const ownership = createAccountOwnership(fixture);
  for (const account of store.accounts) ownership.bindLegacy(account.id, GUEST_OWNER);
  if (store.activeId) ownership.select(store.activeId, GUEST_OWNER);
}
