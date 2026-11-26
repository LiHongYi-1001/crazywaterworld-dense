// 独立浏览器验收实例：临时用户、随机回环端口、无游戏账号；不操作现有服务。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { initializeAdmin } from '../src/system-auth-store.mjs';
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-auth-preview-'));
process.env.CW_DATA_DIR = directory;
const password = 'Preview-' + randomBytes(9).toString('hex');
if (!process.argv.includes('--empty')) await initializeAdmin(directory, 'preview-admin', password);
const { createConsole } = await import('../src/server.mjs');
const app = createConsole({ host: '127.0.0.1', port: 0 });
const url = await app.listen();
if (process.argv.includes('--paged-users')) {
  const login = await fetch(url + '/api/auth/login', { method: 'POST', headers: { origin: url, 'content-type': 'application/json' }, body: JSON.stringify({ username: 'preview-admin', password }) });
  const session = await login.json();
  if (!login.ok) throw Error('测试管理员登录失败');
  for (let index = 1; index <= 12; index++) {
    const response = await fetch(url + '/api/system/users', { method: 'POST', headers: { origin: url, cookie: login.headers.get('set-cookie').split(';')[0], 'x-system-csrf': session.csrf, 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'demo-' + String(index).padStart(2,'0'), displayName: '测试用户' + index, role: 'member', password }) });
    if (!response.ok) throw Error('分页测试用户创建失败'); await response.arrayBuffer();
  }
  if (process.argv.includes('--owned-games')) {
    const { GameClient, DEFAULT_GATEWAY } = await import('../src/client.mjs');
    GameClient.prototype.connect = async () => { throw Error('隔离预览不连接游戏'); };
    const make = (id,label) => ({ id,label,url:DEFAULT_GATEWAY,login:{eworldParams:{openId:id,token:'test-token',sign:'test-sign',timestamp:1794640000}} });
    const add = async (accounts, cookie, csrf) => {
      const headers={origin:url,'content-type':'application/json'};if(cookie)headers.cookie=cookie;if(csrf)headers['x-system-csrf']=csrf;
      const r=await fetch(url+'/api/accounts/import',{method:'POST',headers,body:JSON.stringify({confirm:true,backup:{version:1,accounts}})});
      if(!r.ok)throw Error('隔离账号准备失败');await r.arrayBuffer();
    };
    await add([make('admin-game-1','管理员游戏一'),make('admin-game-2','管理员游戏二')],login.headers.get('set-cookie').split(';')[0],session.csrf);
    const signed=await fetch(url+'/api/auth/login',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({username:'demo-01',password})});
    const member=await signed.json();if(!signed.ok)throw Error('测试普通用户登录失败');
    await add([make('member-game-1','普通用户游戏一')],signed.headers.get('set-cookie').split(';')[0],member.csrf);
    await add([make('guest-game-1','独立访客游戏一')]);
  }
}
console.log(JSON.stringify({ url, browserUrl: url.replace('127.0.0.1','localhost'), username: 'preview-admin', password, directory, pid: process.pid }));
let closing = false;
async function close() {
  if (closing) return; closing = true; clearTimeout(timeout);
  app.server.closeAllConnections(); await app.close();
  const target = fs.realpathSync(directory), parent = fs.realpathSync(os.tmpdir());
  if (path.dirname(target) !== parent || !path.basename(target).startsWith('cw-auth-preview-')) throw Error('临时目录边界错误');
  fs.rmSync(target, { recursive: true, force: true }); process.exit(0);
}
const timeout = setTimeout(close, 30 * 60 * 1000);
process.on('SIGINT', close); process.on('SIGTERM', close);
process.stdin.resume(); process.stdin.on('data', chunk => { if (chunk.toString().trim() === 'stop') void close(); });
