import { chromium } from 'playwright-core';
import { findLinuxBrowser, launchLinuxBrowser } from '../src/linux-browser.mjs';

let browser;
try {
  if (process.platform !== 'linux') throw Error('请在 Linux 部署机上以控制台运行用户执行自检。');
  const headless = !process.argv.includes('--headed');
  const headlessShell = process.argv.includes('--headless-shell');
  if (headlessShell && !headless) throw Error('请分别运行 Headless Shell 和有界面浏览器自检。');
  const executable = headlessShell ? undefined : findLinuxBrowser();
  browser = await launchLinuxBrowser(chromium, executable, { headless, preferHeadlessShell:headlessShell });
  const context = await browser.newContext({ offline:true, serviceWorkers:'block' });
  const page = await context.newPage();
  await page.goto('about:blank');
  const mode = headlessShell ? 'Chrome Headless Shell' : headless ? '无头浏览器' : '有界面浏览器';
  console.log(`${mode}通过 · ${browser.version()}${executable ? ' · ' + executable : ''}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally { await browser?.close(); }
