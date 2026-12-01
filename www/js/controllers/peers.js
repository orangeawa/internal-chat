// peer 集合：在线列表、建连策略、offer/answer/candidate 路由。
//
// 建连策略（「同一局域网有时发不了」的核心）：
//  id 较小的一方主动 createOffer，另一方等 offer。这样两人同时刷新、
//  同时收到「新人加入」时也不会互相发 offer 打架。详见 core/peer-strategy.js。

import { Peer } from '../rtc/peer.js';
import { SIGNAL } from '../core/protocol.js';
import { shouldInitiate } from '../core/peer-strategy.js';

/**
 * @param {{ signalTo: (id: string, type: string, data: object) => void,
 *           getSelfId: () => string|null,
 *           chat: object,
 *           ui: { render: () => void },
 *           onFileReceived?: (peer: Peer, file: object) => void,
 *           onReceiveComplete?: (peer: Peer) => void,
 *           onFileError?: (peer: Peer, reason: string) => void }} deps
 */
export function createPeerManager(deps) {
  /** @type {Map<string, Peer>} */
  const peers = new Map();
  /** 已经收到 offer、正在生成 answer 的对端，避免重复发起 */
  const pendingOfferTargets = new Set();
  let selfPeer = null;

  function getPeers() {
    return [...peers.values()];
  }

  function ensureSelfPeer() {
    const selfId = deps.getSelfId();
    if (!selfId) return;
    if (!selfPeer) {
      selfPeer = new Peer(selfId, {});
      selfPeer.isMe = true;
      peers.set(selfId, selfPeer);
    }
    selfPeer.id = selfId;
  }

  function createPeer(id, nickname) {
    const peer = new Peer(id, {
      nickname,
      onicecandidate: (candidate) => deps.signalTo(id, SIGNAL.SEND_CANDIDATE, { candidate }),
      onmessage: (text) => deps.chat.addMessage(id, text),
      onFile: (file) => {
        deps.chat.addFile(id, file);
        deps.onFileReceived?.(peer, file);
      },
      onFileError: (reason) => deps.onFileError?.(peer, reason),
      onFileProgress: (received, total) => {
        // 只关心接收侧完成；发送侧进度由 sendFile 临时覆盖，不走这里
        if (total > 0 && received === total) {
          deps.onReceiveComplete?.(peer);
        }
      },
      onConnectionStateChange: (state) => {
        deps.ui.render();
        if (state === 'failed' && shouldInitiate(deps.getSelfId(), id)) {
          // 主动方重试一次，被动方等待对方重新发起
          initiateConnection(peer, { force: true });
        }
      },
    });
    peer.nickname = nickname || peer.nickname;
    return peer;
  }

  function onRoomInfo(list) {
    const selfId = deps.getSelfId();
    const seen = new Set();
    for (const info of list) {
      if (!info || info.id === selfId) continue;
      seen.add(info.id);
      const existing = peers.get(info.id);
      if (existing) {
        if (info.nickname) existing.nickname = info.nickname;
      } else {
        peers.set(info.id, createPeer(info.id, info.nickname));
      }
    }
    // 列表里消失的人：断开并移除
    for (const [id, peer] of [...peers]) {
      if (id === selfId) continue;
      if (!seen.has(id)) {
        peer.close();
        peers.delete(id);
      }
    }
    ensureSelfPeer();
    deps.ui.render();
    connectMissingPeers();
  }

  function onCandidate(data) {
    peers.get(data.targetId)?.addIceCandidate(data.candidate);
  }

  function onOffer(data) {
    let peer = peers.get(data.targetId);
    if (!peer) {
      peer = createPeer(data.targetId, null);
      peers.set(data.targetId, peer);
    }
    pendingOfferTargets.add(data.targetId);
    peer.acceptOffer(data.offer?.sdp ?? data.offer)
      .then(() => {
        deps.signalTo(peer.id, SIGNAL.SEND_ANSWER, { targetAddr: peer.rtcConn.localDescription });
      })
      .catch((err) => {
        console.warn(`[peers] 处理 offer 失败 (${peer.id}): ${err.message}`);
      })
      .finally(() => {
        pendingOfferTargets.delete(data.targetId);
        deps.ui.render();
      });
  }

  function onAnswer(data) {
    const peer = peers.get(data.targetId);
    if (!peer) return;
    peer.acceptAnswer(data.answer?.sdp ?? data.answer)
      .catch((err) => console.warn(`[peers] 处理 answer 失败 (${peer.id}): ${err.message}`));
  }

  function onNicknameUpdated(data) {
    const peer = peers.get(data.id);
    if (peer) {
      peer.nickname = data.nickname;
      deps.ui.render();
    }
  }

  function connectMissingPeers() {
    if (!deps.getSelfId()) return;
    for (const peer of peers.values()) {
      if (peer.isMe) continue;
      if (peer.rtcConn) continue;
      if (pendingOfferTargets.has(peer.id)) continue;
      if (shouldInitiate(deps.getSelfId(), peer.id)) {
        initiateConnection(peer);
      }
    }
  }

  async function initiateConnection(peer, { force = false } = {}) {
    if (peer.rtcConn && !force) return;
    try {
      const offer = await peer.createOffer();
      deps.signalTo(peer.id, SIGNAL.SEND_OFFER, { targetAddr: offer });
      deps.ui.render();
    } catch (err) {
      console.warn(`[peers] 建立连接失败 (${peer.id}): ${err.message}`);
    }
  }

  function setNickname(nickname) {
    ensureSelfPeer();
    if (selfPeer) selfPeer.nickname = nickname;
  }

  function dropAll() {
    for (const [id, peer] of peers) {
      if (peer.isMe) continue;
      peer.close();
      peers.delete(id);
    }
    pendingOfferTargets.clear();
    deps.ui.render();
  }

  function find(id) {
    return peers.get(id);
  }

  return {
    getPeers,
    find,
    ensureSelfPeer,
    onRoomInfo,
    onCandidate,
    onOffer,
    onAnswer,
    onNicknameUpdated,
    connectMissingPeers,
    setNickname,
    dropAll,
  };
}
