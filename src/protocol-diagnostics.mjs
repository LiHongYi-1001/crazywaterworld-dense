import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicJson } from './json-store.mjs';
import { privateDataPath } from './data-directory.mjs';
import { redactLog } from './trace-log.mjs';

const MAX_ERRORS = 100;
const errorFilename = /^decode-\d{4}-[0-9TZ-]+-[0-9a-f-]{36}\.json$/;

export function saveProtocolDiagnostic(directory, { phase, error, header, frameBytes, sendSeqNo, recvSeqNo, pending, watchers }, context) {
  const savedAt = new Date().toISOString();
  const name = `decode-${savedAt.replace(/[:.]/g, '-')}-${randomUUID()}.json`;
  const file = privateDataPath(path.join(directory, name));
  // 显式列出诊断字段，避免将收到的原始报文或凭据写入快照。
  atomicJson(file, redactLog({ savedAt, phase, error, header, frameBytes, sendSeqNo, recvSeqNo, pending, watchers,
    protocol: context.protocol, runtimeStartedAt: context.runtimeStartedAt, recentFrames: context.recentFrames }));
  try {
    const files = fs.readdirSync(directory, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name !== name && errorFilename.test(entry.name))
      .map(entry => entry.name).sort();
    for (const stale of files.slice(0, Math.max(0, files.length + 1 - MAX_ERRORS))) fs.unlinkSync(path.join(directory, stale));
  } catch { /* 轮转失败时保留刚写入的诊断。 */ }
  return name;
}
