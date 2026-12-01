// 聊天条目的统一结构。
// 聊天记录和系统提示曾经各拼一遍同样的 DOM，改结构时必然漏一处。

import { escapeHtml } from '../core/utils.js';

/**
 * @param {{ displayName: string, isMine?: boolean, isSystem?: boolean, contentHtml: string }} opts
 * @returns {HTMLDivElement}
 */
export function renderChatItem({ displayName, isMine = false, isSystem = false, contentHtml }) {
  const item = document.createElement('div');
  item.className = 'chat-item';
  const label = `${isMine ? '（我）' : ''}${escapeHtml(displayName)} :`;
  item.innerHTML = `
    <div class="chat-item_user ${isSystem ? 'system' : ''}">${label}</div>
    <div class="chat-item_content ${isSystem ? 'system-content' : ''}">${contentHtml}</div>
  `;
  return item;
}

/** 聊天正文：转义 + 只放行 http(s) 链接 */
export function renderChatContent(text) {
  const escaped = escapeHtml(text);
  const linked = escaped.replace(/(https?:\/\/[^\s<>"']+)/g, (url) => {
    // 已转义文本里的 &amp; 要还原成 & 才能被正确打开
    const href = url.replace(/&amp;/g, '&');
    return `<a href="${href}" target="_blank" rel="noopener noreferrer">${url}</a>`;
  });
  return `<pre>${linked}</pre>`;
}
