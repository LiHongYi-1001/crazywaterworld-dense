import readline from 'node:readline';
import { createInterface } from 'node:readline/promises';
import { DATA_DIR } from '../src/accounts.mjs';
import { initializeAdmin } from '../src/system-auth-store.mjs';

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
try {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('请在本机交互终端运行；不接受管道或命令行密码');
  const mode = process.argv[2];
  if (!['init', 'reset'].includes(mode) || process.argv.length !== 3) throw Error('用法：node tools/system-admin.mjs init 或 reset');
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const username = await prompt.question(mode === 'init' ? '新管理员用户名：' : '需要恢复的管理员用户名：'); prompt.close();
  const password = await secret('新密码（12 至 128 字符，输入不回显）：');
  const again = await secret('再次输入：');
  if (password !== again) throw Error('两次密码不一致');
  await initializeAdmin(DATA_DIR, username, password, mode === 'reset');
  console.log(mode === 'init' ? '管理员已创建；登录保护仍保持原设置，可在系统管理中开启。' : '管理员已恢复；旧会话失效，登录保护保持原设置。');
} catch (error) { console.error(error.message); process.exitCode = 1; }
