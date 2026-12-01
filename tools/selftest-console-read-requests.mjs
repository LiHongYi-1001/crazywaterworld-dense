import assert from 'node:assert/strict';
import { createConsoleReadRequests } from '../src/console-read-requests.mjs';

let time = 0, finish, staleSignal;
const reads = createConsoleReadRequests({ now:() => time, timeoutMs:30000 });
const stale = reads.read(signal => {
  staleSignal = signal;
  return new Promise(resolve => { finish = resolve; });
});
await Promise.resolve();
time = 29000;
let finishFresh;
const fresh = reads.read(() => new Promise(resolve => { finishFresh = resolve; }));
await Promise.resolve();
time += 2000;
reads.abortStale();
await assert.rejects(stale, { name:'TimeoutError' });
assert(staleSignal.aborted);
finish('迟到回包不进入渲染');
finishFresh('新请求正常返回');
assert.equal(await fresh, '新请求正常返回');
reads.abortStale();
console.log('通过：恢复时释放跨后台滞留的读取，保留新请求');

const external = new AbortController();
const pending = reads.read(() => new Promise(() => {}), external.signal);
external.abort();
await assert.rejects(pending, { name:'AbortError' });
console.log('通过：调用方取消可以释放等待');

const short = createConsoleReadRequests({ timeoutMs:25 });
await assert.rejects(short.read(() => new Promise(() => {})), { name:'TimeoutError' });
console.log('通过：可见窗口也有读取期限，等待不依赖传输支持取消');
