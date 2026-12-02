import { MessageChannel, Worker, receiveMessageOnPort } from 'node:worker_threads';
import path from 'node:path';
import { claimDatabaseWriter } from './sqlite-writer-owner.mjs';

const registered = new Map();
const keyOf = file => {
  const target = path.resolve(file);
  return process.platform === 'win32' ? target.toLowerCase() : target;
};
const timeout = 5000;
// 避免按一分钟运行的托管任务在相邻两轮之间反复启动写线程。
const idleTime = 90_000;

export function sqliteWriterRegistered(file) { return registered.has(keyOf(file)); }

function writerError(error) {
  return Object.assign(Error(error?.message || 'SQLite 写线程失去响应，需按原操作核对'), {
    code:error?.code ?? 'LEDGER_WRITER_UNCERTAIN',...(error?.notSent ? {notSent:true} : {}),
  });
}

function acknowledgeClose(wake) {
  Atomics.store(wake,0,1);
  Atomics.notify(wake,0);
}

function closeWorker(entry, writer) {
  if (writer.closeWake) return;
  clearTimeout(writer.idleTimer);
  writer.closeWake = new Int32Array(new SharedArrayBuffer(4));
  entry.retiring.add(writer);
  entry.active = null;
  // The next worker may queue commands while this one finishes closing. It
  // waits on this signal before it can open a connection for the same file.
  try { writer.worker.postMessage({ command:'close',wake:writer.closeWake }); }
  catch { void writer.worker.terminate(); }
}

function scheduleIdle(entry, writer) {
  clearTimeout(writer.idleTimer);
  if (entry.closing || entry.active !== writer || writer.calls.size) return;
  writer.idleTimer = setTimeout(() => {
    for (const wake of writer.timedOutWrites) {
      if (Atomics.load(wake,0) !== 0) writer.timedOutWrites.delete(wake);
    }
    if (writer.timedOutWrites.size) scheduleIdle(entry,writer);
    else closeWorker(entry,writer);
  }, idleTime);
  writer.idleTimer.unref();
}

function start(entry) {
  if (entry.closing) throw Error('SQLite 写线程正在关闭');
  if (entry.active) {
    clearTimeout(entry.active.idleTimer);
    return entry.active;
  }
  const { kind, ownership } = entry;
  const previousCloses = [...entry.retiring].map(writer => writer.closeWake);
  const worker = new Worker(new URL('./sqlite-writer-thread.mjs', import.meta.url), {
    workerData:{ file:ownership.file, token:ownership.token, kind, previousCloses },
    execArgv:process.execArgv.filter(arg => !arg.startsWith('--input-type')),
  });
  const writer = { worker,calls:new Map(),timedOutWrites:new Set() };
  entry.active = writer;
  writer.exited = new Promise(resolve => worker.once('exit', resolve));
  worker.on('message', message => {
    const call = writer.calls.get(message.id);
    if (!call) return;
    writer.calls.delete(message.id);
    clearTimeout(call.timer);
    if (message.error) call.reject(writerError(message.error));
    else call.resolve(message.result);
    scheduleIdle(entry,writer);
  });
  worker.on('error', error => { writer.error = error; });
  worker.on('exit', () => {
    clearTimeout(writer.idleTimer);
    if (entry.active === writer) entry.active = null;
    entry.retiring.delete(writer);
    if (writer.closeWake) acknowledgeClose(writer.closeWake);
    for (const call of writer.calls.values()) {
      clearTimeout(call.timer);
      call.reject(writerError(writer.error));
    }
    writer.calls.clear();
    writer.timedOutWrites.clear();
  });
  worker.unref();
  return writer;
}

async function awaitExit(writer) {
  const timer = setTimeout(() => { void writer.worker.terminate(); }, timeout);
  try { await writer.exited; }
  finally { clearTimeout(timer); }
}

export function registerSQLiteWriter(file, kind) {
  const key = keyOf(file);
  let entry = registered.get(key);
  if (!entry) {
    entry = { ownership:claimDatabaseWriter(file), kind, readers:0, retiring:new Set(), serial:0 };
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
      // Close is queued behind accepted work. Release the ownership flag
      // after every generation has stopped, including idle retirements.
      if (entry.active) closeWorker(entry,entry.active);
      await Promise.all([...entry.retiring].map(awaitExit));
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
    const writer = start(entry), id = ++entry.serial;
    // Even after the caller times out, count this as accepted work until
    // the worker replies or exits. The SQLite commit may still complete.
    const timer = setTimeout(() => reject(writerError()), timeout);
    writer.calls.set(id, { timer, resolve, reject });
    try { writer.worker.postMessage({ id, command, args }); }
    catch (error) {
      clearTimeout(timer);
      writer.calls.delete(id);
      reject(error);
      scheduleIdle(entry,writer);
    }
  });
}

// Existing synchronous ledger callers retain their commit-before-send
// contract. New verification and history paths use the asynchronous bridge.
export function writeSQLiteSync(file, command, args) {
  const entry = registered.get(keyOf(file));
  if (!entry || entry.closing) throw Error('SQLite 写线程尚未就绪');
  const writer = start(entry);
  const wake = new Int32Array(new SharedArrayBuffer(4));
  const { port1, port2 } = new MessageChannel();
  try {
    writer.worker.postMessage({ command, args, reply:port2, wake }, [port2]);
    if (Atomics.wait(wake, 0, 0, timeout) === 'timed-out') {
      writer.timedOutWrites.add(wake);
      throw writerError();
    }
    const response = receiveMessageOnPort(port1)?.message;
    if (!response || response.error) throw writerError(response?.error);
    return response.result;
  } finally {
    port1.close();
    scheduleIdle(entry,writer);
  }
}
