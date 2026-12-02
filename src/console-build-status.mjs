import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const bundleFile = 'src/ui/dist/console.mjs';
const stylesFile = 'src/ui/dist/theme.css';
const uiEntry = 'src/ui/console.tsx';
const stylesEntry = 'src/ui/theme.css';
const fingerprint = value => createHash('sha256').update(value).digest('hex');
const normalize = text => text.replace(/\r\n/g, '\n').trimEnd();
const runLocal = promisify(execFile);

function fileStamp(file) {
  try {
    const info = fs.statSync(file);
    if (info.isFile()) return [info.size, info.mtimeMs, info.ctimeMs].join(':');
  } catch { /* 文件可能尚未生成。 */ }
  return null;
}

function sourceFiles(root) {
  try {
    return fs.readdirSync(path.join(root, 'src/ui'), { withFileTypes: true })
      .filter(entry => entry.isFile() && /\.(?:tsx?|css)$/.test(entry.name))
      .map(entry => 'src/ui/' + entry.name).sort();
  } catch { return []; }
}

async function compareBundle(root, localRequire, text) {
  try {
    const { build } = localRequire('esbuild');
    const result = await build({
      absWorkingDir: root, entryPoints: [uiEntry], bundle: true, platform: 'node',
      format: 'esm', packages: 'external', outfile: bundleFile, write: false,
      metafile: true, logLevel: 'silent',
    });
    return { inputs: Object.keys(result.metafile.inputs), matches: normalize(result.outputFiles[0].text) === normalize(text) };
  } catch { return { inputs: [] }; } // 源码或本机构建依赖可能未随发布包提供。
}

async function compareStyles(root, localRequire, text) {
  try {
    const manifest = localRequire.resolve('@tailwindcss/cli/package.json');
    const executable = path.resolve(path.dirname(manifest), JSON.parse(fs.readFileSync(manifest, 'utf8')).bin.tailwindcss);
    const { stdout } = await runLocal(process.execPath, [executable, '-i', stylesEntry, '--minify'], {
      cwd: root, encoding: 'utf8', timeout: 3000, maxBuffer: 4 * 1024 * 1024, windowsHide: true,
    });
    return normalize(stdout) === normalize(text);
  } catch { /* 发布包可以只提供构建好的样式。 */ }
}

export function createConsoleBuildStatus({ page, startedAt, root = path.resolve(import.meta.dirname, '..') }) {
  root = path.resolve(root);
  const manifest = path.join(root, 'package.json');
  let version = null;
  try { version = JSON.parse(fs.readFileSync(manifest, 'utf8')).version ?? null; }
  catch { /* 仍可展示当前运行页面的指纹。 */ }
  const runtime = { version, fingerprint: fingerprint(page).slice(0, 12), startedAt };
  const localRequire = createRequire(manifest);
  const artifacts = [bundleFile, stylesFile].map(file => path.join(root, file));
  const loaded = artifacts.map(file => {
    try { return fingerprint(fs.readFileSync(file)); }
    catch { return null; }
  });
  let inputs = [];
  let lastKey, lastStatus, pending;
  const status = (uiState, uiDetail) => ({ ...runtime, uiState, uiDetail });
  const keyOf = outputStamps => JSON.stringify([
    outputStamps, ...[...new Set(['package.json', 'package-lock.json',
      'node_modules/esbuild/package.json', 'node_modules/@tailwindcss/cli/package.json',
      ...sourceFiles(root), ...inputs])]
      .map(file => [file, fileStamp(path.resolve(root, file))]),
  ]);

  return async function check() {
    const outputStamps = artifacts.map(fileStamp);
    if (outputStamps.some(stamp => stamp === null))
      return status('missing', '磁盘上的界面脚本或样式缺失，请运行 npm run build:ui。');
    const key = keyOf(outputStamps);
    if (key === lastKey) return lastStatus;
    if (pending) {
      if (pending.key === key) return pending.promise;
      await pending.promise;
      return check();
    }
    let texts;
    try { texts = artifacts.map(file => fs.readFileSync(file, 'utf8')); }
    catch { return status('missing', '磁盘上的界面产物暂不可读，请检查文件后刷新版本状态。'); }
    if (texts.some((text, index) => fingerprint(text) !== loaded[index])) {
      lastStatus = status('restart', '磁盘界面产物已变动，重启控制台后会加载新的产物。');
      lastKey = key;
      return lastStatus;
    }
    const promise = Promise.all([
      compareBundle(root, localRequire, texts[0]),
      compareStyles(root, localRequire, texts[1]),
    ]).then(([bundle, stylesMatch]) => {
      if (key !== keyOf(artifacts.map(fileStamp)))
        return status('unverified', '检查期间源码或界面产物已变化，请刷新版本状态。');
      if (bundle.inputs.length) inputs = bundle.inputs;
      lastStatus = bundle.matches === false || stylesMatch === false
        ? status('stale', '界面产物和当前源码构建结果有差异，请运行 npm run build:ui 后重启控制台。')
        : bundle.matches && stylesMatch
          ? status('current', '界面脚本和样式与当前源码构建结果一致。')
          : status('unverified', '已读取磁盘界面产物，暂无法核对完整源码构建结果。');
      lastKey = keyOf(outputStamps);
      return lastStatus;
    }).finally(() => { pending = null; });
    pending = { key, promise };
    return promise;
  };
}
