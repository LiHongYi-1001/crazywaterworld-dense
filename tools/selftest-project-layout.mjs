// Read-only layout regression: no servers, registry access, certificate/key reads,
// account reads or artifact writes. --require-local-state checks metadata only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CA_DIR, CA_CRT, CA_KEY } from './mitm-ca.mjs';
import { privateDataPath, projectDataDirectory } from '../src/data-directory.mjs';
import { createTestArtifactDirectory, testArtifactRoot } from './test-artifacts.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const atRoot = (...parts) => path.resolve(root, ...parts);
const source = file => fs.readFileSync(atRoot(file), 'utf8');
const data = projectDataDirectory();
assert.equal(CA_DIR, path.join(data, 'certificates'));
assert.equal(CA_CRT, path.join(data, 'certificates', 'ca.crt'));
assert.equal(CA_KEY, path.join(data, 'certificates', 'ca.key'));
assert.equal(privateDataPath(path.join(data, 'credentials.json')), path.join(data, 'credentials.json'));
assert.throws(() => privateDataPath(atRoot('credentials.json')), /须保存在数据目录内/);

// Importing this module only declares helpers; never call backup/set/restore.
// Check both branches independently of the caller's real recovery-file override.
const savedBackup = process.env.CW_PROXY_BACKUP;
try {
  delete process.env.CW_PROXY_BACKUP;
  const defaults = await import('./proxy-settings.mjs?layout-default');
  assert.equal(defaults.BACKUP, path.join(data, 'certificates', 'proxy-backup.json'));
  const override = path.join(os.tmpdir(), 'cw-layout-proxy-backup-fixture.json');
  process.env.CW_PROXY_BACKUP = override;
  const configured = await import('./proxy-settings.mjs?layout-override');
  assert.equal(configured.BACKUP, override);
  assert.throws(() => configured.backup({}), /须保存在数据目录内/);
} finally {
  if (savedBackup === undefined) delete process.env.CW_PROXY_BACKUP;
  else process.env.CW_PROXY_BACKUP = savedBackup;
}

assert.equal(testArtifactRoot({}), os.tmpdir());
assert.equal(testArtifactRoot({ CW_DATA_DIR: atRoot('data') }), os.tmpdir(), 'real account storage is not a test artifact root');
const artifactOverride = path.join(os.tmpdir(), 'cw-layout-artifacts');
assert.equal(testArtifactRoot({ CW_TEST_ARTIFACT_DIR: artifactOverride }), path.resolve(artifactOverride));
assert.equal(testArtifactRoot({ CW_TEST_ARTIFACT_DIR: '' }), os.tmpdir());
for (const invalid of ['', '../escape', 'a/b', 'a\\b', 'C:escape', null]) {
  // Validation precedes mkdir/mkdtemp, so these checks do not create directories.
  assert.throws(() => createTestArtifactDirectory(invalid), TypeError);
}

const migratedTests = [
  'console-comments', 'guild-mutual', 'nine-comments', 'optimization',
  'pet-queue', 'remediation', 'settings', 'target-limits',
  'treasure-cycle', 'treasure-loot', 'trial-modes', 'war-forge',
];
for (const name of migratedTests) {
  const text = source(`tools/selftest-${name}.mjs`);
  assert.match(text, /import\s*\{\s*createTestArtifactDirectory\s*\}\s*from\s*['"]\.\/test-artifacts\.mjs['"]/, name);
  assert.match(text, /createTestArtifactDirectory\(['"][a-z0-9-]+['"]\)/i, name);
  assert(!text.includes('.planning'), `${name}: test output must not depend on historical planning folders`);
}
// Bounded source scan: tools/*.mjs only, never recurse into state or dependencies.
for (const entry of fs.readdirSync(atRoot('tools'), { withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith('.mjs') || entry.name === 'selftest-project-layout.mjs') continue;
  assert(!/\.\.[\\/]\.\.[\\/](?:certificates|\.planning)/.test(source(`tools/${entry.name}`)), `${entry.name}: obsolete parent-directory layout`);
}
assert.match(source('tools/selftest-mitm.mjs'), /fs\.readFileSync\(CA_CRT\)/);
assert.match(source('tools/selftest-raw-capture.mjs'), /const testTools = path\.join\(tempDir, ['"]tools['"]\)/);

// The internal src -> data/work relationship stays unchanged when moved together.
for (const [file, relative] of [
  ['src/data-directory.mjs', '../data'],
  ['src/automation-settings.mjs', '../data'],
  ['src/protocol-source.mjs', '../work/extracted/_src_chunks_/src/chunks/game.js'],
  ['src/config.mjs', '../work/cdn/config_cn_pack.json'],
  ['src/art.mjs', '../work/cdn/art'],
  ['src/world.mjs', '../work/cdn'],
]) {
  const text = source(file);
  assert(text.includes(`'${relative}'`) || text.includes(`"${relative}"`), `${file}: expected internal state/cache path`);
}

if (process.argv.includes('--require-local-state')) {
  // This opt-in is for the existing local installation, not a clean source clone.
  // Inspect names/types only; do not open CA material, recovery backup or accounts.
  for (const file of [
    'data/certificates/ca.crt', 'data/certificates/ca.key', 'data/certificates/leaf.key',
    'data/certificates/proxy-backup.json', 'data/accounts.json',
    'data/automation-settings.json', 'data/automation-usage.json',
    'work/cdn/config_cn_pack.json', 'work/cdn/world_map.world_map1.json',
  ]) {
    assert(fs.existsSync(atRoot(file)), `missing migrated local state: ${file}`);
    assert(fs.statSync(atRoot(file)).isFile(), `expected a file: ${file}`);
  }
  assert(fs.statSync(atRoot('work/cdn/art')).isDirectory(), 'missing migrated art directory');
  assert(!fs.existsSync(atRoot('repo/src/app.mjs')), 'old nested executable tree still exists');
}
console.log('project layout selftest ok: root-local CA/recovery paths, isolated test artifacts, no historical planning dependency' + (process.argv.includes('--require-local-state') ? '; local state metadata present' : ''));
