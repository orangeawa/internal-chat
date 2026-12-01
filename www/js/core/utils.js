// 前端共享工具函数。

/** YYYY-MM-DD HH:mm:ss.SSS */
export function timestamp(date = new Date()) {
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.` +
    `${pad(date.getMilliseconds(), 3)}`
  );
}

export function formatSpeed(bytesPerSecond) {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return '0 KB/s';
  }
  if (bytesPerSecond > 1024 * 1024) {
    return `${(bytesPerSecond / (1024 * 1024)).toFixed(2)} MB/s`;
  }
  return `${(bytesPerSecond / 1024).toFixed(2)} KB/s`;
}

export function formatSize(bytes) {
  if (bytes > 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes > 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 读取 cookie 中的昵称（未解码） */
export function readNicknameCookie() {
  const match = document.cookie.match(/nickname=([^;]+)/);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return '';
  }
}

export function writeNicknameCookie(nickname) {
  document.cookie = `nickname=${encodeURIComponent(nickname)}; path=/; max-age=31536000`;
}

// 房间密码缓存按房间号分开存，避免把 A 房间的密码用到 B 房间。
// 缓存的是 md5 摘要而不是明文——服务端本来也只校验摘要，
// 这样即使 localStorage 泄露也拿不到原文。

export function readSavedPasswordHash(roomId) {
  if (!roomId) return '';
  try {
    return localStorage.getItem(`fgdx_room_pwd:${roomId}`) || '';
  } catch {
    return '';
  }
}

export function savePasswordHash(roomId, hash) {
  if (!roomId || !hash) return;
  try {
    localStorage.setItem(`fgdx_room_pwd:${roomId}`, hash);
  } catch {
    // 隐私模式 / 存储被禁用时忽略
  }
}

export function clearSavedPasswordHash(roomId) {
  if (!roomId) return;
  try {
    localStorage.removeItem(`fgdx_room_pwd:${roomId}`);
  } catch {
    // ignore
  }
}

/** 页面所在房间号：/roomId/... */
export function roomIdFromPath() {
  return (window.location.pathname.split('/')[1] || '').trim();
}

export function isMobile() {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}
