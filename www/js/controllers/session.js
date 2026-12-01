// 一条信令连接的生命周期。
//
// 换房间、密码错误、手动清除缓存都会创建新连接并丢弃旧的。旧连接的
// onclose / onmessage 是异步派发的，那时它已经不是当前连接了 —— 所以
// 「这条事件是不是还属于我」的判断集中放在这里（disposed），
// 上层回调不必各自写一遍 this.signaling === client。

import { SignalingClient } from '../net/signaling-client.js';

export class RoomSession {
  /**
   * @param {{ roomId: string, roomPassword: string,
   *           handlers: Record<string, (payload: any) => void> }} options
   */
  constructor({ roomId, roomPassword, handlers }) {
    this.roomId = roomId;
    this.roomPassword = roomPassword;
    this.handlers = handlers;
    this.disposed = false;
    this.everConnected = false;
    this.client = null;
  }

  get selfId() {
    return this.client?.selfId ?? null;
  }

  connect() {
    const client = new SignalingClient({
      roomId: this.roomId,
      roomPassword: this.roomPassword,
      handlers: {
        onOpen: () => {
          if (this.everConnected) {
            this.handlers.reconnected?.();
          }
          this.everConnected = true;
          this.#emit('open');
        },
        onClose: () => this.#emit('close'),
        onRegister: (data) => this.#emit('register', data),
        onRoomInfo: (list) => this.#emit('roomInfo', list),
        onJoinedRoom: (data) => this.#emit('joined', data),
        onCandidate: (data) => this.#emit('candidate', data),
        onOffer: (data) => this.#emit('offer', data),
        onAnswer: (data) => this.#emit('answer', data),
        onNicknameUpdated: (data) => this.#emit('nicknameUpdated', data),
      },
    });
    this.client = client;
    client.connect();
  }

  /** 丢弃这条连接；之后它再派发任何事件都会被忽略 */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const client = this.client;
    this.client = null;
    client?.close();
  }

  signalTo(targetId, type, data) {
    return this.client ? this.client.signalTo(targetId, type, data) : false;
  }

  send(payload) {
    return this.client ? this.client.send(payload) : false;
  }

  #emit(type, payload) {
    if (this.disposed) return;
    this.handlers[type]?.(payload);
  }
}
