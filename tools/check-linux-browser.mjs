import { chromium } from 'playwright-core';
import { findLinuxBrowser, launchLinuxBrowser } from '../src/linux-browser.mjs';

let browser;
try {
  if (process.platform !== 'linux') throw Error('请在 Linux 部署机上以控制台运行用户执行自检。');
  const executable = findLinuxBrowser();
  const headless = !process.argv.includes('--headed');
  browser = await launchLinuxBrowser(chromium, executable, { headless });
  const context = await browser.newContext({ offline:true, serviceWorkers:'block' });
  const page = await context.newPage();
  await page.goto('about:blank');
  console.log(`${headless ? '无头' : '有界面'}浏览器通过 · ${browser.version()} · ${executable}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally { await browser?.close(); }
