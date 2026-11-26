// Keep test output outside historical planning folders and real account data.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function testArtifactRoot(env = process.env) {
  return env.CW_TEST_ARTIFACT_DIR
    ? path.resolve(env.CW_TEST_ARTIFACT_DIR)
    : os.tmpdir();
}

// Always allocate a unique child: repeated/concurrent runs cannot overwrite
// reports or ledgers from another run, even with a shared artifact root.
export function createTestArtifactDirectory(name) {
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/i.test(name)) {
    throw new TypeError('Test artifact name must contain only letters, digits and hyphens');
  }
  const root = testArtifactRoot();
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, `cw-${name}-`));
}
