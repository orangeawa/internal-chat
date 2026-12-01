// 信令连接（浏览器 <-> 服务端 WebSocket）。
//
// 信令通道断一次（切 WiFi、休眠唤醒、服务端重启、代理超时）页面就再也收不到
// 在线列表，表现为「明明在同一个局域网，对方却看不到我」。所以必须做公共退避重连，
// 重连成功后由上层重建所有 P2P 连接。

import { SIGNAL } from '../core/protocol.js';

const KEEPALIVE_INTERVAL_MS = 10 * 1000;
const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 15 * 1000;

export class SignalingClient {
  /**
   * @param {{ roomId?: string, roomPassword?: string, handlers: object }} options
   */
  constructor(options) {
    this.roomId = options.roomId || '';
    this.roomPassword = options.roomPassword || '';
    this.handlers = options.handlers;

    this.socket = null;
    this.selfId = null;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.keepaliveTimer = null;
    this.closedByUser = false;
  }

  connect() {
    this.closedByUser = false;
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const host = window.location.host;
    const path = [this.roomId, this.roomPassword].filter(Boolean).join('/');
    const url = `${protocol}://${host}/ws${path ? '/' + path : ''}`;

    try {
      this.socket = new WebSocket(url);
    } catch {
      this.#scheduleReconnect();
      return;
    }

    this.socket.onopen = () => {
      this.reconnectAttempts = 0;
      this.handlers.onOpen?.();
      this.#startKeepalive();
    };

    this.socket.onmessage = (event) => this.#onMessage(event.data);

    // onerror 之后必定有 onclose，重连逻辑统一放在 onclose
    this.socket.onerror = () => {};

    this.socket.onclose = () => {
      this.#stopKeepalive();
      this.selfId = null;
      this.handlers.onClose?.();
      if (!this.closedByUser) {
        this.#scheduleReconnect();
      }
    };
  }

  close() {
    this.closedByUser = true;
    clearTimeout(this.reconnectTimer);
    this.#stopKeepalive();
    if (this.socket) {
      try { this.socket.close(); } catch { /* ignore */ }
    }
  }

  send(payload) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.socket.send(JSON.stringify(payload));
    return true;
  }

  /** 给某个对端发信令；未连接时静默忽略（对端掉线本来就不需要信令） */
  signalTo(targetId, type, data) {
    return this.send({ uid: this.selfId, targetId, type, data });
  }

  #onMessage(raw) {
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (!message || !message.type) return;
    const { type, data } = message;

    switch (type) {
      case SIGNAL.REGISTER:
        this.selfId = data.id;
        this.handlers.onRegister?.(data);
        return;
      case SIGNAL.ROOM_INFO:
        this.handlers.onRoomInfo?.(Array.isArray(data) ? data : []);
        return;
      case SIGNAL.JOINED_ROOM:
        this.handlers.onJoinedRoom?.(data);
        return;
      case SIGNAL.CANDIDATE:
        this.handlers.onCandidate?.(data);
        return;
      case SIGNAL.OFFER:
        this.handlers.onOffer?.(data);
        return;
      case SIGNAL.ANSWER:
        this.handlers.onAnswer?.(data);
        return;
      case SIGNAL.NICKNAME_UPDATED:
        this.handlers.onNicknameUpdated?.(data);
        return;
      default:
        return;
    }
  }

  #startKeepalive() {
    this.#stopKeepalive();
    this.keepaliveTimer = setInterval(() => {
      this.send({ type: SIGNAL.KEEPALIVE });
    }, KEEPALIVE_INTERVAL_MS);
  }

  #stopKeepalive() {
    clearInterval(this.keepaliveTimer);
    this.keepaliveTimer = null;
  }

  #scheduleReconnect() {
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** this.reconnectAttempts, RECONNECT_MAX_MS);
    this.reconnectAttempts++;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }
}
