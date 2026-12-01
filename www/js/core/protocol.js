// 前端协议常量。
//
// 信令类型码直接从服务端 src/protocol.js 引入，由打包器保证两边永远一致，
// 不再需要人肉同步一份副本。

import { TO_CLIENT, FROM_CLIENT } from '../../../src/protocol.js';

/** 信令类型码：服务端 -> 客户端 / 客户端 -> 服务端 合并成一张表 */
export const SIGNAL = { ...TO_CLIENT, ...FROM_CLIENT };

/**
 * P2P 数据通道的文本帧格式版本。
 * 版本不一致时文件传输会显式失败并提示双方刷新，见 peer.js 的 file-error 分支。
 */
export const PROTOCOL_VERSION = 2;

/** P2P 数据通道上的控制帧类型（所有文本帧都是 JSON，t 字段区分） */
export const MSG = {
  CHAT: 'chat',
  FILE_START: 'file-start',
  FILE_START_ACK: 'file-start-ack',
  CHUNK: 'chunk',
  FILE_END: 'file-end',
  FILE_RECEIVED: 'file-received',
  RETRY: 'retry',
  FILE_ERROR: 'file-error',
};

export const CONNECTION_STATES = {
  DISCONNECTED: 'disconnected',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  FAILED: 'failed',
  CLOSED: 'closed',
};

/** 文件传输分片大小。8KB 在弱网下更稳，太大容易在数据通道上抖动 */
export const FILE_CHUNK_SIZE = 8 * 1024;
