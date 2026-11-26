// 测试进程只允许回环网络，防止假客户端漏桩时连接真实账号网关。
import net from 'node:net';
const local = host => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(String(host ?? 'localhost').toLowerCase());
function checkUrl(input) {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (!local(url.hostname)) throw Error('离线测试禁止外部网络：' + url.hostname);
}
const fetch = globalThis.fetch;
if (fetch) globalThis.fetch = (input, init) => { checkUrl(input); return fetch(input, init); };
const WebSocket = globalThis.WebSocket;
if (WebSocket) globalThis.WebSocket = class OfflineWebSocket extends WebSocket {
  constructor(url, protocols) { checkUrl(url); super(url, protocols); }
};
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = first && typeof first === 'object' ? first.host : typeof args[1] === 'string' ? args[1] : 'localhost';
  if (!local(host)) throw Error('离线测试禁止外部TCP连接：' + host);
  if (first && typeof first === 'object' && first.path) throw Error('离线测试禁止命名管道连接');
  return connect.apply(this, args);
};
