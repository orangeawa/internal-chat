'use strict';

/**
 * 文件传输协议回归测试。
 *
 * 用一对内存双工模拟 DataChannel，直接驱动 FileSender / FileReceiver，
 * 不需要浏览器：core/transfer.js 只用 Blob / URL / ArrayBuffer。
 */

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');

const CORE = pathToFileURL(path.join(__dirname, '..', 'www', 'js', 'core')).href;

let MSG;
let FILE_CHUNK_SIZE;
let FileSender;
let FileReceiver;

test.before(async () => {
  ({ MSG, FILE_CHUNK_SIZE } = await import(`${CORE}/protocol.js`));
  ({ FileSender, FileReceiver } = await import(`${CORE}/transfer.js`));
});

const flush = () => new Promise((r) => setTimeout(r, 0));

/**
 * 一对互相连通的端点。
 * @param {{ dropFirstSend?: Set<number> }} [options] 首次发送时丢弃的分片下标
 */
function makePair(options = {}) {
  const dropFirstSend = options.dropFirstSend || new Set();
  const dropped = new Set();

  const endpoint = () => ({
    controlWaiters: [],
    pending: [],
    lastChunkIndex: -1,
    onControl: () => {},
    onBinary: () => {},
  });

  const a = endpoint();
  const b = endpoint();

  const resolveWaiters = (self, msg) => {
    for (let i = 0; i < self.controlWaiters.length; i++) {
      const w = self.controlWaiters[i];
      if (w.predicate(msg)) {
        clearTimeout(w.timer);
        self.controlWaiters.splice(i, 1);
        w.resolve();
        return true;
      }
    }
    // 没人等：先存着，等 waitForControl 注册时再匹配（ACK 可能先于等待者到达）
    self.pending.push(msg);
    return false;
  };

  const makeHooks = (self, other) => ({
    sendControl: async (msg) => {
      await Promise.resolve();
      other.onControl({ ...msg });
    },
    sendBinary: async (buffer) => {
      await Promise.resolve();
      if (!dropped.has(other.lastChunkIndex) && other.pendingDrop) {
        dropped.add(other.lastChunkIndex);
        other.pendingDrop = false;
        return; // 模拟通道丢帧
      }
      other.onBinary(buffer);
    },
    waitForControl: (predicate, timeoutMs) => new Promise((resolve, reject) => {
      const hit = self.pending.findIndex(predicate);
      if (hit !== -1) {
        self.pending.splice(hit, 1);
        resolve();
        return;
      }
      const waiter = { predicate, resolve };
      waiter.timer = setTimeout(() => reject(new Error(`等待控制帧超时 (${timeoutMs}ms)`)), timeoutMs);
      self.controlWaiters.push(waiter);
    }),
    waitForDrain: async () => {},
  });

  const received = [];
  let errorReason = null;

  const receiver = new FileReceiver({
    onFile: (file) => received.push(file),
    onError: (reason) => { errorReason = reason; },
    sendControl: makeHooks(b, a).sendControl,
  });
  const sender = new FileSender(makeHooks(a, b));

  a.onControl = (msg) => {
    resolveWaiters(a, msg);
    if (msg.t === MSG.RETRY) {
      sender.retryHandler?.(msg.chunks);
    } else if (msg.t === MSG.FILE_ERROR) {
      sender.reject(msg.reason);
    }
  };

  b.onControl = (msg) => {
    resolveWaiters(b, msg);
    if (msg.t === MSG.CHUNK) {
      b.lastChunkIndex = msg.index;
      b.pendingDrop = dropFirstSend.has(msg.index);
    }
    receiver.handleControl(msg);
  };
  b.onBinary = (buf) => receiver.handleBinary(buf);

  return {
    sender,
    receiver,
    received,
    get errorReason() { return errorReason; },
  };
}

test('正常分片能完整重组', async () => {
  const pair = makePair();
  const size = FILE_CHUNK_SIZE * 3 + 17;
  const payload = new Uint8Array(size).map((_, i) => i % 251);

  await pair.sender.send({ name: 'a.bin', size }, new Blob([payload]));

  assert.strictEqual(pair.received.length, 1);
  assert.strictEqual(pair.received[0].name, 'a.bin');
  assert.strictEqual(pair.received[0].size, size);

  const res = await fetch(pair.received[0].url);
  const got = new Uint8Array(await res.arrayBuffer());
  assert.strictEqual(got.length, size);
  for (let i = 0; i < size; i++) {
    if (got[i] !== payload[i]) assert.fail(`第 ${i} 字节不一致`);
  }
});

test('首次丢失的分片会在重传轮里补齐', async () => {
  const pair = makePair({ dropFirstSend: new Set([1]) });
  const size = FILE_CHUNK_SIZE * 3;
  const payload = new Uint8Array(size).fill(9);

  await pair.sender.send({ name: 'b.bin', size }, new Blob([payload]));

  assert.strictEqual(pair.errorReason, null, '不应报错');
  assert.strictEqual(pair.received.length, 1, '应完成接收');
  assert.strictEqual(pair.received[0].size, size);
});

test('重传耗尽仍然缺块时显式失败，而不是永远挂着', async () => {
  const errors = [];
  const receiver = new FileReceiver({
    onFile: () => {},
    onError: (reason) => errors.push(reason),
    sendControl: async () => {},
  });
  // 声明一个分片的文件，但一个数据块也不喂；END 会触发重传请求，
  // 三轮之后仍未齐 => 显式失败
  receiver.handleControl({ v: 2, t: MSG.FILE_START, name: 'c.bin', size: FILE_CHUNK_SIZE });
  await flush();
  for (let round = 0; round <= 3; round++) {
    receiver.handleControl({ v: 2, t: MSG.FILE_END });
    await flush();
  }

  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /缺失/);
});

test('旧版本对端（v=1）发来文件头时回 file-error', async () => {
  const written = [];
  const receiver = new FileReceiver({
    onFile: () => {},
    sendControl: async (msg) => { written.push(msg); },
  });

  receiver.handleControl({ v: 1, t: MSG.FILE_START, name: 'x', size: 10 });
  await flush();

  assert.strictEqual(written.length, 1);
  assert.strictEqual(written[0].t, MSG.FILE_ERROR);
  assert.match(written[0].reason, /版本较旧/);
});

test('恰好是 JSON 的聊天文本不会被当成控制帧吞掉', async () => {
  const receiver = new FileReceiver({ onFile: () => {}, sendControl: async () => {} });
  const consumed = receiver.handleControl({ v: 2, t: MSG.CHAT, body: '{"hello":1}' });
  assert.strictEqual(consumed, false, 'chat 不是接收端的控制帧');
});
