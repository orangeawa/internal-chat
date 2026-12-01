// 一个对端（peer）的 WebRTC 连接封装。
//
// 只关心：建连、收发文本、收发文件、状态变化。
// 信令怎么发由外部注入，本文件不直接碰 WebSocket。
//
// 数据通道上所有文本帧都是 JSON 信封 { v, t, ... }：
//   - 聊天消息是 { v, t: 'chat', body }
//   - 文件控制帧是各种 t，二进制块紧跟 CHUNK 之后
// 早期版本靠 data.startsWith('{') 猜测类型，会把恰好是 JSON 的聊天消息吞掉。

import {
  MSG, PROTOCOL_VERSION, CONNECTION_STATES, FILE_CHUNK_SIZE,
} from '../core/protocol.js';
import { FileReceiver, FileSender } from '../core/transfer.js';
import { rtcConfiguration } from './config.js';

const MAX_BUFFERED = 64 * 1024;
const BUFFERED_LOW = 16 * 1024;

const DATACHANNEL_OPTIONS = {
  ordered: true,
  maxRetransmits: 10,
  bufferedAmountLowThreshold: BUFFERED_LOW,
};

export class Peer {
  constructor(id, options = {}) {
    this.id = id;
    this.nickname = null;
    this.isMe = false;

    this.rtcConn = null;
    this.chatChannel = null;
    this.remoteSdp = null;
    this.connectionState = CONNECTION_STATES.DISCONNECTED;
    this.pendingCandidates = [];
    this.closed = false;

    this.onicecandidate = options.onicecandidate || (() => {});
    this.onmessage = options.onmessage || (() => {});
    this.onFile = options.onFile || (() => {});
    this.onConnectionStateChange = options.onConnectionStateChange || (() => {});
    this.onFileProgress = options.onFileProgress || (() => {});
    this.onFileError = options.onFileError || (() => {});

    // 控制帧等待者：文件传输的 ACK 需要「等到某条特定的控制帧」
    this._controlWaiters = [];

    this.receiver = new FileReceiver({
      onFile: (file) => this.onFile(file),
      onProgress: (received, total) => this.onFileProgress(received, total),
      onError: (reason) => this.onFileError?.(reason),
      sendControl: (msg) => this.sendControl(msg),
    });
    this.sender = new FileSender({
      sendControl: (msg) => this.sendControl(msg),
      sendBinary: (buffer) => this.#sendBinary(buffer),
      waitForControl: (predicate, timeoutMs, onTimeout) =>
        this.#waitForControl(predicate, timeoutMs, onTimeout),
      waitForDrain: () => this.#waitForDrain(),
      onProgress: (sent, total) => this.onFileProgress(sent, total),
    });
  }

  get displayName() {
    return this.nickname || this.id;
  }

  isConnected() {
    return this.getConnectionState() === CONNECTION_STATES.CONNECTED;
  }

  // ---------- 建连 ----------

  /** 主动方：创建 offer */
  async createOffer() {
    this.#createPeerConnection();
    this.chatChannel = this.rtcConn.createDataChannel('chat', DATACHANNEL_OPTIONS);
    this.#bindDataChannel();
    const offer = await this.rtcConn.createOffer();
    await this.rtcConn.setLocalDescription(offer);
    return this.rtcConn.localDescription;
  }

  /** 被动方：收到 offer 后生成 answer */
  async acceptOffer(offerSdp) {
    if (this.rtcConn) {
      this.close();
    }
    this.#createPeerConnection();
    this.rtcConn.ondatachannel = (event) => {
      if (event.channel) {
        this.chatChannel = event.channel;
        this.#bindDataChannel();
      }
    };
    this.remoteSdp = new RTCSessionDescription({ type: 'offer', sdp: offerSdp });
    await this.rtcConn.setRemoteDescription(this.remoteSdp);
    this.#flushPendingCandidates();
    const answer = await this.rtcConn.createAnswer();
    await this.rtcConn.setLocalDescription(answer);
    return this.rtcConn.localDescription;
  }

  /** 主动方：收到 answer */
  async acceptAnswer(answerSdp) {
    if (!this.rtcConn) return false;
    if (this.rtcConn.signalingState !== 'have-local-offer') return false;
    this.remoteSdp = new RTCSessionDescription({ type: 'answer', sdp: answerSdp });
    await this.rtcConn.setRemoteDescription(this.remoteSdp);
    this.#flushPendingCandidates();
    return true;
  }

  /**
   * 收到 ICE candidate。
   *
   * candidate 可能比 offer/answer 先到：candidate 和 SDP 是两条独立信令，
   * 不保证顺序。此时 addIceCandidate 会抛 InvalidStateError，丢多了就 ICE 失败，
   * 表现为「在线列表能看到对方，但一直连不上」。所以先暂存，等 remoteDescription 就绪再补。
   */
  async addIceCandidate(candidate) {
    if (!candidate) return;
    if (!this.rtcConn || !this.rtcConn.remoteDescription) {
      this.pendingCandidates.push(candidate);
      return;
    }
    const applying = this._applyingCandidates || Promise.resolve();
    this._applyingCandidates = applying.then(async () => {
      try {
        await this.rtcConn.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.warn(`[peer ${this.id}] 添加 ICE candidate 失败: ${err.message}`);
      }
    });
  }

  #flushPendingCandidates() {
    const pending = this.pendingCandidates.splice(0);
    for (const candidate of pending) {
      this.addIceCandidate(candidate);
    }
  }

  #createPeerConnection() {
    if (this.rtcConn) {
      this.close();
    }
    this.closed = false;
    this.rtcConn = new RTCPeerConnection(rtcConfiguration);

    this.rtcConn.onicecandidate = (event) => {
      if (event.candidate) {
        this.onicecandidate(event.candidate);
      }
    };

    this.rtcConn.onconnectionstatechange = () => this.#emitState();

    // Firefox 兼容：ICE 状态变化也要反映到 UI
    this.rtcConn.oniceconnectionstatechange = () => {
      const state = this.getConnectionState();
      if (state !== this.connectionState) {
        this.connectionState = state;
        this.onConnectionStateChange(state);
      }
    };

    this.rtcConn.onicecandidateerror = (event) => {
      // STUN/TURN 不可达时这里会频繁触发，只在 debug 级别记录
      console.debug(`[peer ${this.id}] ICE candidate error: ${event.errorCode} ${event.errorText}`);
    };
  }

  #emitState() {
    this.connectionState = this.getConnectionState();
    this.onConnectionStateChange(this.connectionState);
  }

  getConnectionState() {
    if (!this.rtcConn || this.closed) {
      return CONNECTION_STATES.DISCONNECTED;
    }
    if (this.rtcConn.connectionState) {
      return this.rtcConn.connectionState;
    }
    const ice = this.rtcConn.iceConnectionState;
    if (ice === 'connected' || ice === 'completed') {
      return this.rtcConn.signalingState === 'stable'
        ? CONNECTION_STATES.CONNECTED
        : CONNECTION_STATES.CONNECTING;
    }
    return ice || CONNECTION_STATES.DISCONNECTED;
  }

  close() {
    this.closed = true;
    this.receiver.abort();
    this.sender.cancel();
    this._controlWaiters.splice(0).forEach((w) => w.cancel());
    this.pendingCandidates.length = 0;
    if (this.rtcConn) {
      this.rtcConn.onconnectionstatechange = null;
      this.rtcConn.oniceconnectionstatechange = null;
      this.rtcConn.onicecandidate = null;
      try { this.rtcConn.close(); } catch { /* ignore */ }
    }
    this.rtcConn = null;
    this.chatChannel = null;
    this.connectionState = CONNECTION_STATES.CLOSED;
    this.onConnectionStateChange(this.connectionState);
  }

  // ---------- 数据通道 ----------

  #bindDataChannel() {
    const channel = this.chatChannel;
    channel.binaryType = 'arraybuffer';
    channel.onmessage = (event) => this.#onChannelMessage(event.data);
    channel.onopen = () => this.#emitState();
    channel.onclose = () => {
      this.connectionState = CONNECTION_STATES.DISCONNECTED;
      this.onConnectionStateChange(this.connectionState);
    };
  }

  #onChannelMessage(data) {
    if (typeof data !== 'string') {
      this.receiver.handleBinary(data);
      return;
    }

    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      // 不是 JSON：旧版本客户端的裸文本聊天，原样当聊天显示
      this.onmessage(data);
      return;
    }

    if (this.#resolveControlWaiter(msg)) return;

    switch (msg.t) {
      case MSG.CHAT:
        this.onmessage(typeof msg.body === 'string' ? msg.body : String(msg.body ?? ''));
        return;
      case MSG.FILE_START:
      case MSG.CHUNK:
      case MSG.FILE_END:
        this.receiver.handleControl(msg);
        return;
      case MSG.RETRY:
        // 重传请求：转给正在发送的那次传输
        Promise.resolve(this.sender.retryHandler?.(Array.isArray(msg.chunks) ? msg.chunks : []))
          .catch(() => {});
        return;
      case MSG.FILE_ERROR:
        // 对端拒绝接收（常见于版本不兼容）：让发送端立刻失败并带上原因
        this.sender.reject(msg.reason || '对端拒绝接收');
        return;
      default:
        // 未知控制帧（对端版本更新）：忽略，不影响聊天
        return;
    }
  }

  /** 发送一条控制帧 */
  async sendControl(msg) {
    if (!this.chatChannel || this.chatChannel.readyState !== 'open') {
      throw new Error(`与 ${this.displayName} 的连接尚未建立`);
    }
    await this.chatChannel.send(JSON.stringify({ v: PROTOCOL_VERSION, ...msg }));
  }

  async #sendBinary(buffer) {
    await this.chatChannel.send(buffer);
  }

  /** 发送聊天消息：连不上时抛错让 UI 提示，而不是静默丢消息 */
  async sendMessage(text) {
    await this.sendControl({ t: MSG.CHAT, body: text });
  }

  /**
   * @param {{name: string, size: number}} fileInfo
   * @param {Blob} file
   * @param {(sent: number, total: number) => void} [onProgress]
   */
  async sendFile(fileInfo, file, onProgress) {
    const previous = this.onFileProgress;
    if (onProgress) {
      this.onFileProgress = (sent, total) => onProgress(sent, total);
    }
    try {
      await this.sender.send({ name: fileInfo.name, size: file.size }, file);
    } finally {
      this.onFileProgress = previous;
    }
  }

  cancelTransfer() {
    this.sender.cancel();
  }

  /** 等缓冲区消化到阈值以下，避免 bufferedAmount 无界增长把内存打爆 */
  #waitForDrain() {
    const channel = this.chatChannel;
    if (!channel) return Promise.reject(new Error('连接已关闭'));
    if (channel.bufferedAmount <= MAX_BUFFERED) return Promise.resolve();
    return new Promise((resolve) => {
      const onLow = () => {
        channel.removeEventListener('bufferedamountlow', onLow);
        resolve();
      };
      channel.addEventListener('bufferedamountlow', onLow);
    });
  }

  #waitForControl(predicate, timeoutMs, onTimeout) {
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.#removeWaiter(waiter);
          onTimeout?.();
        }, timeoutMs),
        cancel: () => {
          clearTimeout(waiter.timer);
          reject(new Error('连接已关闭'));
        },
      };
      this._controlWaiters.push(waiter);
    });
  }

  #resolveControlWaiter(msg) {
    for (let i = 0; i < this._controlWaiters.length; i++) {
      const waiter = this._controlWaiters[i];
      if (waiter.predicate(msg)) {
        clearTimeout(waiter.timer);
        this._controlWaiters.splice(i, 1);
        waiter.resolve();
        return true;
      }
    }
    return false;
  }

  #removeWaiter(waiter) {
    const index = this._controlWaiters.indexOf(waiter);
    if (index !== -1) this._controlWaiters.splice(index, 1);
  }
}
