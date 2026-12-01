'use strict';

/**
 * 前端协议常量必须和服务端保持一致。
 * 前端现在直接从 src/protocol.js 引入，这个测试防止有人改回手抄一份、或改动时漏掉一边。
 */

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');

const server = require('../src/protocol.js');
const FRONT_PROTOCOL = pathToFileURL(
  path.join(__dirname, '..', 'www', 'js', 'core', 'protocol.js'),
).href;

test('前端的 SIGNAL 表与服务端完全一致', async () => {
  const front = await import(FRONT_PROTOCOL);
  assert.deepStrictEqual(front.SIGNAL, { ...server.TO_CLIENT, ...server.FROM_CLIENT });
});

test('信令类型码没有重复值', () => {
  const types = Object.values(server.TO_CLIENT).concat(Object.values(server.FROM_CLIENT));
  assert.strictEqual(new Set(types).size, types.length, '存在重复的信令类型码');
});

test('MSG 常量没有重复值', async () => {
  const front = await import(FRONT_PROTOCOL);
  const types = Object.values(front.MSG);
  assert.strictEqual(new Set(types).size, types.length, '存在重复的数据通道帧类型');
});
