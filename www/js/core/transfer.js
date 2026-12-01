// 文件传输协议层（接收端 + 发送端）。
//
// 数据通道上的一切文本帧都是 JSON 信封：{ v, t, ... }，t 区分控制类型。
// 二进制帧只在 CHUNK 之后紧跟一帧，长度由 CHUNK.size 给出。
// 这样「聊天内容恰好是 JSON」不会再被误判成控制帧。

import { MSG, PROTOCOL_VERSION, FILE_CHUNK_SIZE } from './protocol.js';
import { sleep } from './utils.js';

const MAX_RETRY_ROUNDS = 3;
const TRANSFER_IDLE_TIMEOUT_MS = 30 * 1000;
const START_ACK_TIMEOUT_MS = 5 * 1000;
const FINAL_ACK_TIMEOUT_MS = 30 * 1000;

/** 一个文件接收过程的状态 */
export class FileReceiver {
  /**
   * @param {{ onFile: (file: {url: string, name: string, size: number}) => void,
   *           sendControl: (msg: object) => Promise<void>,
   *           onProgress?: (received: number, total: number) => void,
   *           onError?: (reason: string) => void }} hooks
   */
  constructor(hooks) {
    this.hooks = hooks;
    this.active = false;
    this.fileInfo = null;
    this.expectedSize = 0;
    this.totalChunks = 0;
    this.chunks = null;
    this.receivedSize = 0;
    this.currentChunkInfo = null;
    this.missing = new Set();
    this.retryRound = 0;
    this.idleTimer = null;
  }

  get busy() {
    return this.active;
  }

  /** 处理一条控制帧；返回 true 表示这条帧属于传输协议，已被消费 */
  handleControl(msg) {
    switch (msg.t) {
      case MSG.FILE_START:
        this.#onStart(msg);
        return true;
      case MSG.CHUNK:
        if (!this.active) return true;
        this.currentChunkInfo = { index: msg.index, size: msg.size };
        return true;
      case MSG.FILE_END:
        this.#onEnd();
        return true;
      case MSG.FILE_START_ACK:
      case MSG.FILE_RECEIVED:
      case MSG.RETRY:
      case MSG.FILE_ERROR:
        // 这些是发给发送端的，接收端收到直接忽略
        return true;
      default:
        return false;
    }
  }

  /** 处理一帧二进制数据；返回 true 表示已消费 */
  handleBinary(data) {
    if (!this.active || !this.currentChunkInfo) {
      return false;
    }
    this.#touchTimer();

    const { index, size } = this.currentChunkInfo;
    const buffer = data instanceof ArrayBuffer ? data : data.buffer;
    if (!buffer) {
      return true;
    }
    if (buffer.byteLength !== size || index >= this.totalChunks || this.chunks[index]) {
      // 大小不符或重复块：标记缺失，等 END 时统一补
      this.missing.add(index);
      return true;
    }
    this.chunks[index] = buffer;
    this.receivedSize += buffer.byteLength;
    this.missing.delete(index);
    this.hooks.onProgress?.(this.receivedSize, this.expectedSize);
    return true;
  }

  abort() {
    this.#reset();
  }

  #onStart(msg) {
    if (msg.v !== PROTOCOL_VERSION) {
      // 对端页面版本较旧：明确拒绝，别让发送端等到 5 秒超时后给个含糊的错误
      this.hooks.sendControl({
        v: PROTOCOL_VERSION,
        t: MSG.FILE_ERROR,
        reason: `对方页面版本较旧（v${msg.v}），请双方刷新页面后重试`,
      }).catch(() => {});
      return;
    }
    if (typeof msg.name !== 'string' || !Number.isFinite(msg.size) || msg.size < 0) {
      return;
    }
    Promise.resolve(this.hooks.sendControl({ v: PROTOCOL_VERSION, t: MSG.FILE_START_ACK }))
      .then(() => {
        this.#reset();
        this.active = true;
        this.fileInfo = { name: msg.name, size: msg.size };
        this.expectedSize = msg.size;
        this.totalChunks = Math.ceil(msg.size / FILE_CHUNK_SIZE) || 0;
        this.chunks = new Array(this.totalChunks).fill(null);
        this.receivedSize = 0;
        this.missing.clear();
        this.retryRound = 0;
        this.#touchTimer();
      })
      .catch(() => {});
  }

  async #onEnd() {
    if (!this.active) {
      return;
    }
    const missing = [];
    for (let i = 0; i < this.totalChunks; i++) {
      if (!this.chunks[i]) missing.push(i);
    }

    if (missing.length > 0) {
      if (this.retryRound < MAX_RETRY_ROUNDS) {
        this.retryRound++;
        this.missing = new Set(missing);
        await this.hooks.sendControl({ v: PROTOCOL_VERSION, t: MSG.RETRY, chunks: missing }).catch(() => {});
        this.#touchTimer();
        return;
      }
      this.#fail(`文件传输失败，缺失 ${missing.length} 个分片`);
      return;
    }

    if (this.receivedSize !== this.expectedSize) {
      this.#fail(`文件大小不一致: 期望 ${this.expectedSize}, 实际 ${this.receivedSize}`);
      return;
    }

    const blob = new Blob(this.chunks);
    const url = URL.createObjectURL(blob);
    const file = { url, name: this.fileInfo.name, size: this.receivedSize, mime: blob.type };
    this.#reset();
    this.hooks.onFile(file);
    await this.hooks.sendControl({ v: PROTOCOL_VERSION, t: MSG.FILE_RECEIVED }).catch(() => {});
  }

  /** 收不全时显式失败，别让用户以为卡在 99% */
  #fail(reason) {
    console.warn(`[transfer] ${reason}`);
    this.#reset();
    this.hooks.onError?.(reason);
  }

  #touchTimer() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.active) {
        this.#fail('接收超时，已放弃本次传输');
      }
    }, TRANSFER_IDLE_TIMEOUT_MS);
  }

  #reset() {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.active = false;
    this.chunks = null;
    this.currentChunkInfo = null;
    this.receivedSize = 0;
    this.expectedSize = 0;
    this.totalChunks = 0;
    this.fileInfo = null;
    this.missing.clear();
    this.retryRound = 0;
  }
}

/** 一个文件发送过程 */
export class FileSender {
  /**
   * @param {{ sendControl: (msg: object) => Promise<void>,
   *           sendBinary: (b: ArrayBuffer) => Promise<void>,
   *           waitForControl: (predicate: (msg: object) => boolean, timeoutMs: number, onTimeout: () => void) => Promise<void>,
   *           waitForDrain: () => Promise<void>,
   *           onProgress?: (sent: number, total: number) => void }} hooks
   */
  constructor(hooks) {
    this.hooks = hooks;
    this.cancelled = false;
    this.cancelSignal = null;
    /** 对端请求重传时的处理函数，由 send() 期间挂载 */
    this.retryHandler = null;
  }

  cancel() {
    this.cancelled = true;
    this.cancelSignal?.();
    this.retryHandler = null;
  }

  /**
   * 对端因版本不兼容拒绝时调用，让正在等待 ACK 的 send() 立刻失败。
   * @param {string} reason
   */
  reject(reason) {
    this.retryHandler = null;
    this.cancelSignal?.(reason);
  }

  /**
   * @param {{name: string, size: number}} fileInfo
   * @param {Blob} file
   */
  async send(fileInfo, file) {
    this.cancelled = false;
    const totalChunks = Math.ceil(file.size / FILE_CHUNK_SIZE) || 0;

    const sendChunk = async (index) => {
      if (this.cancelled) throw new Error('cancelled');
      const start = index * FILE_CHUNK_SIZE;
      const end = Math.min(start + FILE_CHUNK_SIZE, file.size);
      const buffer = await file.slice(start, end).arrayBuffer();
      await this.hooks.sendControl({
        v: PROTOCOL_VERSION,
        t: MSG.CHUNK,
        index,
        size: buffer.byteLength,
      });
      await this.hooks.waitForDrain();
      await this.hooks.sendBinary(buffer);
    };

    const resendSafely = async (index) => {
      try {
        await sendChunk(index);
      } catch {
        // 取消或断线时忽略；对端会在下一轮重传请求里再要
      }
    };

    try {
      // 1) 文件头，等对端 ACK
      await this.hooks.sendControl({
        v: PROTOCOL_VERSION,
        t: MSG.FILE_START,
        name: fileInfo.name,
        size: file.size,
      });
      await this.#waitWithCancel((resolve, reject) =>
        this.hooks.waitForControl((m) => m.t === MSG.FILE_START_ACK, START_ACK_TIMEOUT_MS,
          () => reject(new Error('对端没有响应（连接可能已断开）'))).then(resolve, reject));

      // 2) 对端缺块时会主动请求重传
      this.retryHandler = async (chunks) => {
        for (const index of chunks) {
          if (this.cancelled) return;
          await resendSafely(index);
          await sleep(20);
        }
        if (!this.cancelled) {
          await this.hooks.sendControl({ v: PROTOCOL_VERSION, t: MSG.FILE_END }).catch(() => {});
        }
      };

      // 3) 数据块
      let sent = 0;
      for (let index = 0; index < totalChunks; index++) {
        if (this.cancelled) throw new Error('cancelled');
        await sendChunk(index);
        sent += Math.min(FILE_CHUNK_SIZE, file.size - index * FILE_CHUNK_SIZE);
        this.hooks.onProgress?.(sent, file.size);
      }

      // 4) 结束标记，等对端完整性确认
      await this.hooks.sendControl({ v: PROTOCOL_VERSION, t: MSG.FILE_END });
      await this.#waitWithCancel((resolve, reject) =>
        this.hooks.waitForControl((m) => m.t === MSG.FILE_RECEIVED, FINAL_ACK_TIMEOUT_MS,
          () => reject(new Error('接收方确认超时'))).then(resolve, reject));
    } finally {
      this.retryHandler = null;
    }
  }

  /**
   * 包一层取消信号：cancel() / reject() 时让正在等待的传输立刻 reject，
   * 避免「点了取消但界面一直卡在发送中」。
   * @param {(resolve: Function, reject: Function) => Promise<void>} executor 必须返回 Promise
   */
  #waitWithCancel(executor) {
    if (this.cancelled) {
      return Promise.reject(new Error('cancelled'));
    }
    return new Promise((resolve, reject) => {
      this.cancelSignal = (reason) => reject(new Error(reason || 'cancelled'));
      const task = executor(resolve, reject);
      Promise.resolve(task)
        .catch(() => {})
        .then(() => { this.cancelSignal = null; });
    });
  }
}
