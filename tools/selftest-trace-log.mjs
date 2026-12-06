import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createTraceLog, formatTraceMessage, redactLog, redactText } from '../src/trace-log.mjs';
import { saveProtocolDiagnostic } from '../src/protocol-diagnostics.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-trace-log-'));
const scanInfo = { anonymousCode:'fixture-secret', cloud_code:'fixture-secret', hostSessionId:'fixture-secret', qrImage:'data:image/png;base64,c2VjcmV0', state:'verifying' };
assert.deepEqual(redactLog(scanInfo), { anonymousCode:'[已脱敏]', cloud_code:'[已脱敏]', hostSessionId:'[已脱敏]', qrImage:'[已脱敏]', state:'verifying' });
assert.equal(redactText('qr_image=data:image/png;base64,c2VjcmV0 anonymous_code=fixture-secret'), 'qr_image=[已脱敏] anonymous_code=[已脱敏]');
assert.equal(redactText('模拟英雄 远征舰队 https撤回'), '模拟英雄 远征舰队 https撤回');
assert.equal(redactText('BEARER\u00a0fixture-secret'), 'BEARER\u00a0[已脱敏]');
assert.equal(redactText('Authorization: Bearer fixture-secret'), 'Authorization: [已脱敏] [已脱敏]');
assert.equal(redactText('wss://fixture-user:fixture-secret@example.invalid'), 'wss://[已脱敏]@example.invalid');
const file = path.join(dir, 'protocol.log');
const log = createTraceLog(file, { maxBytes: 1024 });
log.write('a'.repeat(700) + '\n');
log.write('b'.repeat(700) + '\n');
log.write('c'.repeat(700) + '\n');
await log.close();
const files = [file, file + '.1'];
assert.deepEqual(log.files, files);
for (const target of files) {
  const stat = fs.statSync(target);
  assert(stat.size > 0 && stat.size <= 1024, target + ' must stay within the size limit');
}
assert.equal(fs.readFileSync(file, 'utf8'), 'c'.repeat(700) + '\n');
assert.equal(fs.readFileSync(file + '.1', 'utf8'), 'b'.repeat(700) + '\n');

const oversized = path.join(dir, 'oversized.log');
fs.writeFileSync(oversized, 'o'.repeat(4096));
const trimmed = createTraceLog(oversized, { maxBytes: 1024 });
trimmed.write('z\n');
await trimmed.close();
assert(fs.statSync(oversized).size <= 1024);
assert.equal(fs.statSync(oversized).size, 2);

const empty = createTraceLog(path.join(dir, 'empty.log'), { maxBytes: 1024 });
assert.equal(fs.existsSync(path.join(dir, 'empty.log')), false, 'lazy: no file before the first write');
await empty.close();

const resume = path.join(dir, 'resume.log');
fs.writeFileSync(resume, '较旧\n');
fs.writeFileSync(resume + '.1', '较新\n');
fs.utimesSync(resume, 1, 1);
fs.utimesSync(resume + '.1', 2, 2);
const restarted = createTraceLog(resume, { maxBytes: 1024 });
restarted.write('续写\n');
await sleep(350);
assert.equal(fs.readFileSync(resume, 'utf8'), '较旧\n');
assert.equal(fs.readFileSync(resume + '.1', 'utf8'), '较新\n续写\n');
restarted.write('汉字'.repeat(700) + '\n');
await restarted.close();
const capped = fs.readFileSync(restarted.current, 'utf8');
assert(Buffer.byteLength(capped) <= 1024);
assert.match(capped, /\[日志过长，已截断\]\n$/);
assert(!capped.includes('\ufffd'));

const batchedPath = path.join(dir, 'batched.log');
const batched = createTraceLog(batchedPath);
const messages = Array.from({length:2299}, (_,index) => `${index} 协议消息 ${'x'.repeat(208)}\n`);
const rawWrite = fs.writeSync;
let batchWrites = 0;
try {
  fs.writeSync = (...args) => { batchWrites++; return rawWrite(...args); };
  for (const line of messages) batched.write(line);
  await batched.close();
} finally { fs.writeSync = rawWrite; }
assert.equal(fs.readFileSync(batchedPath, 'utf8'), messages.join(''));
assert(batchWrites < 20, '同一批短消息只应进行少量写入');

const retryPath = path.join(dir, 'retry.log');
const retry = createTraceLog(retryPath);
retry.write('首条\n');
let partiallyWritten = false;
try {
  fs.writeSync = (descriptor, buffer, offset, length) => {
    if (partiallyWritten) throw Error('模拟短写后的临时故障');
    partiallyWritten = true;
    return rawWrite(descriptor, buffer, offset, Math.min(length,2));
  };
  assert.equal(retry.flush(), false);
} finally { fs.writeSync = rawWrite; }
retry.write('下一条\n');
await retry.close();
assert.equal(fs.readFileSync(retryPath, 'utf8'), '首条\n下一条\n');
console.log(`短日志写入合并通过 ${messages.length} 条，实际写入 ${batchWrites} 次`);

const payload = { fleets: [{ message: '模拟舰队'.repeat(160) }], auth_token: 'sensitive-value',
  note: '{"password":"private-value"}', receiptId: 9007199254740995n };
const detail = formatTraceMessage('MyFleetsResponse', payload);
assert(detail.length > 400);
assert.equal(JSON.parse(detail).receiptId, '9007199254740995');
assert.equal(JSON.parse(detail).fleets[0].message, payload.fleets[0].message);
assert(!detail.includes('sensitive-value') && !detail.includes('private-value'));
assert.match(formatTraceMessage('LoginResponse', payload), /登录正文已省略/);
for (const name of ['ChatRecordResponse', 'SCChatReceive', 'SCBatchChatReceive', 'OtherPlayerInfoResponse',
  'PrivateChatListResponse', 'PrivateChatRecordResponse', 'SCPrivateChatMessage', 'SendChatRequest', 'PrivateChatSendRequest']) {
  assert.equal(formatTraceMessage(name, { text: '模拟聊天内容', nickname: '模拟资料' }), '[聊天或玩家资料正文已省略]');
}
assert.match(formatTraceMessage('OtherResponse', payload), /正文已截断/);
assert.deepEqual(JSON.parse(formatTraceMessage('OtherResponse', { amount:2, active:false, auth_token:'fixture-secret' })),
  { amount:2, active:false, auth_token:'[已脱敏]' });
const longInventory = Array.from({length:1500},(_,i)=>({itemId:'测试库存'+i,num:1}));
Object.defineProperty(longInventory, 1200, {get() { throw Error('短日志不应读取列表尾部'); }});
const shortInventory = formatTraceMessage('AllItemResponse',{items:longInventory});
assert.match(shortInventory,/测试库存0/);
assert.match(shortInventory,/\[正文已截断\]$/);
assert(shortInventory.length<=408);
assert(!formatTraceMessage('OtherResponse', {note:'password='+'fixture-secret'.repeat(200)}).includes('fixture-secret'));

process.env.CW_DATA_DIR = dir;
const diagnosticDir = path.join(dir, 'protocol-errors');
const diagnostic = { phase: 'message', error: 'Unknown message type: FarmHarvestResponse, token=private-value',
  header: { name: 'FarmHarvestResponse', seq: 40 }, frameBytes: 26, sendSeqNo: 14, recvSeqNo: 39,
  pending: [{ name: 'FarmHarvestRequest', responseName: 'FarmHarvestResponse' }], watchers: [], frameHex: 'ignored-frame' };
const context = { protocol: { type: '项目协议包', typeCount: 300 }, runtimeStartedAt: new Date().toISOString(), recentFrames: [] };
let latest;
for (let index = 0; index < 101; index++) latest = saveProtocolDiagnostic(diagnosticDir, diagnostic, context);
assert.equal(fs.readdirSync(diagnosticDir).length, 100);
const stored = fs.readFileSync(path.join(diagnosticDir, latest), 'utf8');
assert.equal(JSON.parse(stored).header.name, 'FarmHarvestResponse');
assert(!stored.includes('private-value') && !stored.includes('ignored-frame') && !stored.includes('frameHex'));
console.log('协议日志专项通过：轮转、脱敏、字节上限及解码诊断元数据');
