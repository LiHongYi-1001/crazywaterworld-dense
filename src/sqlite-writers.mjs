import { MessageChannel, Worker, receiveMessageOnPort } from 'node:worker_threads';
import path from 'node:path';
import { claimDatabaseWriter } from './sqlite-writer-owner.mjs';

const registered = new Map();
const keyOf = file => {
  const target = path.resolve(file);
  return process.platform === 'win32' ? target.toLowerCase() : target;
};
const timeout = 5000;

export function sqliteWriterRegistered(file) { return registered.has(keyOf(file)); }

function writerError(error) {
  return Object.assign(Error(error?.message || 'SQLite 写线程失去响应，需按原操作核对'), {
    code:error?.code ?? 'LEDGER_WRITER_UNCERTAIN',...(error?.notSent ? {notSent:true} : {}),
  });
}

function start(entry) {
  if (entry.worker) return entry.worker;
  if (entry.closing) throw Error('SQLite 写线程正在关闭');
  const { kind, ownership } = entry;
  const worker = new Worker(new URL('./sqlite-writer-thread.mjs', import.meta.url), {
    workerData:{ file:ownership.file, token:ownership.token, kind },
    execArgv:process.execArgv.filter(arg => !arg.startsWith('--input-type')),
  });
  entry.worker = worker;
  worker.on('message', message => {
    const call = entry.calls.get(message.id);
    if (!call) return;
    entry.calls.delete(message.id);
    clearTimeout(call.timer);
    if (message.error) call.reject(writerError(message.error));
    else call.resolve(message.result);
  });
  worker.on('error', error => { entry.error = error; });
  worker.on('exit', () => {
    if (entry.worker === worker) entry.worker = null;
    for (const [id, call] of entry.calls) {
      clearTimeout(call.timer);
      entry.calls.delete(id);
      call.reject(writerError(entry.error));
    }
    entry.error = null;
  });
  worker.unref();
  return worker;
}

export function registerSQLiteWriter(file, kind) {
  const key = keyOf(file);
  let entry = registered.get(key);
  if (!entry) {
    entry = { ownership:claimDatabaseWriter(file), kind, readers:0, calls:new Map(), serial:0 };
    registered.set(key, entry);
  } else if (entry.closing || entry.kind !== kind) throw Error('SQLite 写入路由冲突');
  entry.readers++;
  let released = false;
  return async () => {
    if (released) return;
    released = true;
    if (--entry.readers > 0) return;
    entry.closing = true;
    try {
      const worker = entry.worker;
      if (worker) {
        // Close is queued behind accepted work. The ownership flag is only
        // released after the native connection and its thread have stopped.
        const exited = new Promise(resolve => worker.once('exit', resolve));
        const timer = setTimeout(() => { void worker.terminate(); }, timeout);
        try {
          worker.postMessage({ command:'close' });
          await exited;
        } finally { clearTimeout(timer); }
      }
    } finally {
      entry.ownership.release();
      registered.delete(key);
    }
  };
}

export function writeSQLite(file, command, args) {
  const entry = registered.get(keyOf(file));
  if (!entry) return Promise.reject(Error('SQLite 写线程尚未登记'));
  return new Promise((resolve, reject) => {
    if (entry.closing) throw Error('SQLite 写线程正在关闭');
    const worker = start(entry), id = ++entry.serial;
    const timer = setTimeout(() => {
      entry.calls.delete(id);
      reject(writerError());
    }, timeout);
    entry.calls.set(id, { timer, resolve, reject });
    try { worker.postMessage({ id, command, args }); }
    catch (error) {
      clearTimeout(timer);
      entry.calls.delete(id);
      reject(error);
    }
  });
}

// Existing synchronous ledger callers retain their commit-before-send
// contract. New verification and history paths use the asynchronous bridge.
export function writeSQLiteSync(file, command, args) {
  const entry = registered.get(keyOf(file));
  if (!entry || entry.closing) throw Error('SQLite 写线程尚未就绪');
  const worker = start(entry);
  const wake = new Int32Array(new SharedArrayBuffer(4));
  const { port1, port2 } = new MessageChannel();
  try {
    worker.postMessage({ command, args, reply:port2, wake }, [port2]);
    if (Atomics.wait(wake, 0, 0, timeout) === 'timed-out') throw writerError();
    const response = receiveMessageOnPort(port1)?.message;
    if (!response || response.error) throw writerError(response?.error);
    return response.result;
  } finally { port1.close(); }
}
