import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

function runNpm(root, args, quiet = false) {
  const windows = process.platform === 'win32';
  const options = { cwd:root, stdio:quiet ? 'ignore' : 'inherit' };
  const run = windows ? spawnSync('cmd.exe', ['/d', '/c', 'npm', ...args], options) : spawnSync('npm', args, options);
  return !run.error && run.status === 0;
}

export function prepareConsole({ root = path.resolve(import.meta.dirname, '..'), nodeVersion = process.versions.node, npm = runNpm } = {}) {
  const [major, minor] = nodeVersion.split('.').map(Number);
  if (!(major > 20 || major === 20 && minor >= 11)) throw Error('启动需要 Node.js 20.11 或更高版本');

  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const installed = names => names.every(name => fs.existsSync(path.join(root, 'node_modules', name, 'package.json')));
  const runtime = Object.keys(pkg.dependencies ?? {});
  const build = Object.keys(pkg.devDependencies ?? {});
  const uiReady = () => ['console.mjs', 'theme.css'].every(file => fs.existsSync(path.join(root, 'src/ui/dist', file)));
  if (installed(runtime) && uiReady()) return;

  if (!npm(root, ['--version'], true)) throw Error('首次启动需要 npm，请安装带 npm 的 Node.js 后重试');
  if (!installed([...runtime, ...build])) {
    console.log('正在安装控制台依赖…');
    if (!npm(root, ['install', '--include=dev', '--no-save', '--no-audit', '--no-fund']) || !installed([...runtime, ...build]))
      throw Error('依赖安装失败，请检查上方信息后重试');
  }
  console.log('正在构建控制台界面…');
  if (!npm(root, ['run', 'build:ui']) || !uiReady()) throw Error('界面构建失败，请检查上方信息后重试');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { prepareConsole(); }
  catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
