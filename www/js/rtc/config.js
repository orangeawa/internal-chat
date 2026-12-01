// WebRTC 的 ICE 配置。房间配置里的 TURN 会在注册成功后追加进来。

const iceServers = [
  // 公共 STUN：用于拿到公网映射地址
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:74.125.250.129:19302'] },
];

/** 已加入的 TURN 地址集合，避免重连时把同一份配置重复 push 进去 */
const seenTurnUrls = new Set(iceServers.map((s) => JSON.stringify(s)));

export const rtcConfiguration = {
  iceServers,
  iceTransportPolicy: 'all',
  // 候选池预热：首次建连更快，代价是页面打开时多收集几条候选
  iceCandidatePoolSize: 2,
};

/** @param {Array<{urls: string|string[]}>} turns */
export function addTurnServers(turns) {
  if (!Array.isArray(turns)) return;
  for (const turn of turns) {
    if (!turn || !turn.urls) continue;
    const key = JSON.stringify(turn);
    if (seenTurnUrls.has(key)) continue;
    seenTurnUrls.add(key);
    iceServers.push(turn);
  }
}
