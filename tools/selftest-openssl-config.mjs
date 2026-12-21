// Reproduce Windows installations where OPENSSL_CONF points to a missing file.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-openssl-config-'));
const priorDataDir = process.env.CW_DATA_DIR;
const priorOpenSslConf = process.env.OPENSSL_CONF;
const priorInclude = process.env.OPENSSL_CONF_INCLUDE;
process.env.CW_DATA_DIR = path.join(directory, 'data');
process.env.OPENSSL_CONF = path.join(directory, 'missing', 'openssl.cnf');
delete process.env.OPENSSL_CONF_INCLUDE;

try {
  const moduleUrl = pathToFileURL(path.resolve(import.meta.dirname, './mitm-ca.mjs'));
  moduleUrl.searchParams.set('fixture', String(Date.now()));
  const { initCa, prepareLeaf, CA_CRT, CA_DIR } = await import(moduleUrl.href);
  const recoveryUrl = pathToFileURL(path.resolve(import.meta.dirname, '../src/capture-recovery.mjs'));
  recoveryUrl.searchParams.set('fixture', String(Date.now()));
  const { newCaptureMaterialCandidates, captureCreatedMaterials, removeCaptureMaterials } = await import(recoveryUrl.href);
  const candidates = newCaptureMaterialCandidates({ CA_DIR }, 'capture-fixture.example');
  assert.equal(initCa().created, true);
  assert(fs.existsSync(CA_CRT));
  assert.doesNotThrow(() => prepareLeaf('capture-fixture.example'));
  const created = captureCreatedMaterials({ CA_DIR }, candidates);
  assert(created.some(file => file.name === 'capture-openssl.cnf'), 'capture recovery owns the generated OpenSSL config');
  assert.equal(removeCaptureMaterials({ CA_DIR }, created), created.length);
  assert(!fs.existsSync(path.join(CA_DIR, 'capture-openssl.cnf')), 'capture cleanup removes its generated OpenSSL config');
  console.log('selftest-openssl-config ok: ignored a missing global OPENSSL_CONF');
} finally {
  if (priorDataDir === undefined) delete process.env.CW_DATA_DIR;
  else process.env.CW_DATA_DIR = priorDataDir;
  if (priorOpenSslConf === undefined) delete process.env.OPENSSL_CONF;
  else process.env.OPENSSL_CONF = priorOpenSslConf;
  if (priorInclude === undefined) delete process.env.OPENSSL_CONF_INCLUDE;
  else process.env.OPENSSL_CONF_INCLUDE = priorInclude;
  fs.rmSync(directory, { recursive: true, force: true });
}
