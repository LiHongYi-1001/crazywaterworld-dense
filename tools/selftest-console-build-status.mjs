import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { createConsoleBuildStatus } from '../src/console-build-status.mjs';

const requireHere = createRequire(import.meta.url);
const { buildSync } = requireHere('esbuild');
const tailwindManifest = requireHere.resolve('@tailwindcss/cli/package.json');
const tailwind = path.join(path.dirname(tailwindManifest), requireHere(tailwindManifest).bin.tailwindcss);
const tmpBase = fs.realpathSync(os.tmpdir());
const root = fs.mkdtempSync(path.join(tmpBase, 'cw-build-status-'));
const manifest = path.join(root, 'package.json');
const entry = path.join(root, 'src/ui/console.tsx');
const css = path.join(root, 'src/ui/theme.css');
const bundle = path.join(root, 'src/ui/dist/console.mjs');
const stylesheet = path.join(root, 'src/ui/dist/theme.css');
const originalJs = 'export const label = "原界面";\n';
const originalCss = ':root { color: #333; }\n';

try {
  fs.mkdirSync(path.dirname(bundle), { recursive: true });
  fs.writeFileSync(manifest, '{"version":"1.2.3"}');
  fs.symlinkSync(path.resolve(import.meta.dirname, '../node_modules'), path.join(root, 'node_modules'), 'junction');
  fs.writeFileSync(entry, originalJs);
  fs.writeFileSync(css, originalCss);
  const compiled = buildSync({
    absWorkingDir: root, entryPoints: ['src/ui/console.tsx'], bundle: true, platform: 'node',
    format: 'esm', packages: 'external', outfile: 'src/ui/dist/console.mjs', write: false,
  });
  const styleBuild = spawnSync(process.execPath, [tailwind, '-i', 'src/ui/theme.css', '--minify'], {
    cwd: root, encoding: 'utf8', windowsHide: true,
  });
  assert.equal(styleBuild.status, 0, styleBuild.stderr);
  fs.writeFileSync(bundle, compiled.outputFiles[0].text);
  fs.writeFileSync(stylesheet, styleBuild.stdout);

  // Git 检出顺序会改变 mtime。两份产物匹配时无需重建。
  const future = new Date(Date.now() + 60_000);
  fs.utimesSync(entry, future, future);
  fs.utimesSync(css, future, future);
  const check = createConsoleBuildStatus({ root, page: '已加载页面', startedAt: '2026-12-01T00:00:00.000Z' });
  const [current, concurrent] = await Promise.all([check(), check()]);
  assert.deepEqual(concurrent, current);
  assert.equal(current.version, '1.2.3');
  assert.match(current.fingerprint, /^[a-f0-9]{12}$/);
  assert.equal(current.startedAt, '2026-12-01T00:00:00.000Z');
  assert.equal(current.uiState, 'current');
  assert.deepEqual(await check(), current);

  fs.writeFileSync(entry, 'export const label = "更新界面";\n');
  assert.equal((await check()).uiState, 'stale');
  fs.writeFileSync(entry, originalJs);
  fs.writeFileSync(css, ':root { color: white; }\n');
  assert.equal((await check()).uiState, 'stale');
  fs.writeFileSync(css, originalCss);
  assert.equal((await check()).uiState, 'current');
  fs.appendFileSync(bundle, '// 磁盘另一个版本\n');
  assert.equal((await check()).uiState, 'restart');
  assert.equal((await check()).fingerprint, current.fingerprint);
  fs.unlinkSync(stylesheet);
  assert.equal((await check()).uiState, 'missing');

  fs.writeFileSync(stylesheet, styleBuild.stdout);
  fs.unlinkSync(entry);
  fs.unlinkSync(css);
  assert.equal((await createConsoleBuildStatus({ root, page: '发布包页面' })()).uiState, 'unverified');
  console.log('PASS 界面版本检查内容比对、已有进程、旧产物、缺文件及缺源码');
} finally {
  const resolved = fs.realpathSync(root);
  assert.equal(path.dirname(resolved), tmpBase);
  assert(path.basename(resolved).startsWith('cw-build-status-'));
  fs.rmSync(resolved, { recursive: true, force: true });
}
