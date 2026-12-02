import readline from 'node:readline';
import { createInterface } from 'node:readline/promises';
import { DATA_DIR } from '../src/accounts.mjs';
import { ADMIN_SETUP_MINUTES, adminAccessOrigin, initializeAdmin, issueAdminSetupCode, usernameOf } from '../src/system-auth-store.mjs';

const usage = `管理员工具（Windows PowerShell / Linux Shell）
  node tools/system-admin.mjs init [用户名] [访问地址]  创建首位管理员
  node tools/system-admin.mjs reset [用户名]            重置已有管理员密码
  node tools/system-admin.mjs setup-code <访问地址>     生成网页首次设置码`;

async function secret(label) {
  process.stdout.write(label);
  readline.emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true); process.stdin.resume();
  return new Promise((resolve, reject) => {
    let value = '';
    const done = error => { process.stdin.off('keypress', keypress); process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write('\n'); error ? reject(error) : resolve(value); };
    const keypress = (text, key) => {
      if (key?.ctrl && key.name === 'c') return done(Error('已取消'));
      if (key?.name === 'return' || key?.name === 'enter') return done();
      if (key?.name === 'backspace') value = [...value].slice(0, -1).join('');
      else if (text && !key?.ctrl && !key?.meta && !/[\x00-\x1f\x7f]/.test(text)) value += text;
    };
    process.stdin.on('keypress', keypress);
  });
}
async function main([mode, ...args]) {
  if (mode === '--help' || mode === '-h') { console.log(usage); return; }
  const argCounts = { init: [0, 1, 2], reset: [0, 1], 'setup-code': [1] };
  if (!Object.hasOwn(argCounts, mode) || !argCounts[mode].includes(args.length)) throw Error(usage);
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('请使用部署机的交互终端或 SSH 会话。密码通过隐藏输入填写。');
  if (mode === 'setup-code') {
    const { code, origin } = issueAdminSetupCode(DATA_DIR, args[0]);
    console.log(`访问地址 ${origin}\n一次性设置码 ${code}\n${ADMIN_SETUP_MINUTES} 分钟内有效。重新生成会使旧码失效。`);
    return;
  }
  const publicOrigin = args.length === 2 ? adminAccessOrigin(args[1]) : undefined;
  let username = args[0];
  if (username === undefined) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try { username = await prompt.question(mode === 'init' ? '新管理员用户名：' : '需要恢复的管理员用户名：'); }
    finally { prompt.close(); }
  }
  username = usernameOf(username);
  const password = await secret('新密码（12 至 128 字符，输入不回显）：');
  const again = await secret('再次输入：');
  if (password !== again) throw Error('两次密码不一致');
  await initializeAdmin(DATA_DIR, username, password, mode === 'reset', { publicOrigin });
  console.log(mode === 'init' ? '管理员已创建；登录保护仍保持原设置，可在系统管理中开启。' : '管理员已恢复；旧会话失效，登录保护保持原设置。');
}

try {
  await main(process.argv.slice(2));
} catch (error) { console.error(error.message); process.exitCode = 1; }
