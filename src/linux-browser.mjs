import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const browserNames = ['chromium', 'chromium-browser', 'google-chrome-stable', 'google-chrome', 'microsoft-edge-stable', 'microsoft-edge'];
let headedBrowserLease;

export class LinuxBrowserError extends Error {}

function executable(file) {
  try {
    if (!path.isAbsolute(file) || !fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch { return false; }
}

export function findLinuxBrowser(env = process.env, playwrightPath = () => require('playwright-core').chromium.executablePath()) {
  const directories = new Set([
    ...(env.PATH ?? '').split(path.delimiter).filter(directory => path.isAbsolute(directory)),
    '/usr/bin', '/usr/local/bin', '/snap/bin',
  ]);
  for (const directory of directories) {
    for (const name of browserNames) {
      const file = path.join(directory, name);
      if (executable(file)) return file;
    }
  }
  try {
    const file = playwrightPath();
    if (executable(file)) return file;
  } catch { /* 本机可能尚未安装 Playwright 浏览器。 */ }
  return null;
}

export function linuxBrowserDisplay(env = process.env) {
  if (env.DISPLAY) return 'x11';
  return env.WAYLAND_DISPLAY && env.XDG_RUNTIME_DIR ? 'wayland' : null;
}

export async function launchLinuxBrowser(chromium, executablePath, { headless = true, env = process.env } = {}) {
  if (!executablePath) throw new LinuxBrowserError('请在部署机安装 Chromium、Chrome 或 Edge，也可按部署指南预装 Playwright Chromium。');
  const display = headless ? null : linuxBrowserDisplay(env);
  if (!headless && !display) throw new LinuxBrowserError('控制台服务尚未接入私有图形会话。请按部署指南接入后重新扫码。');
  if (!headless && headedBrowserLease) throw new LinuxBrowserError('已有网页验证窗口正在使用，请稍后重试。');
  const lease = headless ? null : {};
  if (lease) headedBrowserLease = lease;
  const release = () => { if (headedBrowserLease === lease) headedBrowserLease = undefined; };
  try {
    const browser = await chromium.launch({ executablePath, headless, env, timeout:30_000, chromiumSandbox:true,
      ...(display === 'wayland' ? { args:['--ozone-platform=wayland'] } : {}) });
    if (lease) {
      browser.once('disconnected', release);
      if (!browser.isConnected()) release();
    }
    return browser;
  } catch (error) {
    release();
    const details = String(error?.message ?? '');
    if (/(sandbox|namespace|zygote_host)/i.test(details) && /no usable|root|failed|denied|not permitted/i.test(details))
      throw new LinuxBrowserError('浏览器沙箱启动失败。请用控制台的非 root 运行用户检查 Chromium 沙箱和系统权限。');
    if (/missing.*(?:dependencies|libraries)|error while loading shared libraries/i.test(details))
      throw new LinuxBrowserError('浏览器缺少系统共享库。请核对部署机安装的 Chromium 或 Chrome 依赖。');
    if (!headless) throw new LinuxBrowserError('无法在私有图形会话打开浏览器。请核对运行用户及显示会话的连接权限。');
    throw new LinuxBrowserError('无法启动扫码浏览器。请用控制台的运行用户执行浏览器自检。');
  }
}
