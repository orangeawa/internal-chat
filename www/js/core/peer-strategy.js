/**
 * 谁发起连接的约定：id 较小的一方主动 createOffer。
 *
 * 这是「同一局域网里有时发不了」的核心：双方同时收到「新人加入」时，
 * 如果都发 offer，后到的会冲掉先到的连接，表现为一直停在 connecting。
 * 抽成纯函数是为了能脱离浏览器单测。
 */
export function shouldInitiate(selfId, peerId) {
  if (!selfId || !peerId) return false;
  return selfId < peerId;
}
