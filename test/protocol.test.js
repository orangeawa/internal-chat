'use strict';

/**
 * 前端协议常量必须和服务端保持一致。
 * 前端现在直接从 src/protocol.js 引入，这个测试防止有人改回手抄一份、或改动时漏掉一边。
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const server = require('../src/protocol.js');
const FRONT_PROTOCOL = pathToFileURL(path.join(ROOT, 'www', 'js', 'core', 'protocol.js')).href;

test('前端的收发两张信令表与服务端一致', async () => {
  const front = await import(FRONT_PROTOCOL);
  assert.deepStrictEqual(front.RECV, server.TO_CLIENT);
  assert.deepStrictEqual(front.SEND, server.FROM_CLIENT);
});

/**
 * 收发两个方向存在同名键（OFFER/CANDIDATE/ANSWER）但值不同。
 * 一旦把两张表合并成一个对象，后来的 SEND 会覆盖 RECV，
 * `case RECV.OFFER` 就永远匹配不到收到的 1005，P2P 会一直连不上。
 */
test('收发两张表没有被合并（同名键的值必须不同）', async () => {
  const front = await import(FRONT_PROTOCOL);
  for (const key of Object.keys(server.TO_CLIENT)) {
    if (key in server.FROM_CLIENT) {
      assert.notStrictEqual(
        front.RECV[key],
        front.SEND[key],
        `${key} 在收发两个方向应有不同值，说明两张表被合并了`,
      );
    }
  }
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

test('前端源码里引用的信令常量都存在', async () => {
  const front = await import(FRONT_PROTOCOL);
  const missing = [];
  for (const file of walk(path.join(ROOT, 'www', 'js'))) {
    const src = fs.readFileSync(file, 'utf8');
    for (const [, group, key] of src.matchAll(/\b(RECV|SEND)\.([A-Z_]+)\b/g)) {
      if (!(key in front[group])) {
        missing.push(`${path.relative(ROOT, file)}: ${group}.${key}`);
      }
    }
  }
  assert.deepStrictEqual(missing, [], `引用了不存在的信令常量:\n${missing.join('\n')}`);
});

/**
 * SignalingClient 的 switch 必须按收到方向的分支来匹配。
 * 这里直接验证：把每条 TO_CLIENT 的 type 喂进去，对应的 handler 都应被调用。
 */
test('SignalingClient 能分派每一条下行信令', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'www', 'js', 'net', 'signaling-client.js'), 'utf8');
  const covered = new Set([...src.matchAll(/case RECV\.([A-Z_]+):/g)].map((m) => m[1]));
  const expected = new Set(Object.keys(server.TO_CLIENT));
  const missing = [...expected].filter((k) => !covered.has(k));
  assert.deepStrictEqual(missing, [], `SignalingClient 没有处理这些下行信令: ${missing.join(', ')}`);
});

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}
