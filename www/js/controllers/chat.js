// 聊天：输入、发送、昵称解析。

import { toast } from '../ui/toast.js';

/**
 * @param {{ chatView: object,
 *           getPeers: () => Array,
 *           getSelfId: () => string|null,
 *           getNickname: () => string }} deps
 */
export function createChatController(deps) {
  function resolveName(uid) {
    if (uid === 'system') return '系统';
    if (uid === deps.getSelfId()) return deps.getNickname() || uid;
    return deps.getPeers().find((p) => p.id === uid)?.nickname || uid;
  }

  function bind() {
    const input = document.getElementById('messageInput');
    input.addEventListener('keydown', (event) => {
      // Enter 发送，Ctrl/Shift+Enter 换行（中文输入法组合中不触发）
      if (event.key === 'Enter' && !event.ctrlKey && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        send();
      }
    });
    document.querySelector('.send-btn')?.addEventListener('click', () => send());
  }

  async function send() {
    const input = document.getElementById('messageInput');
    const text = input.value;
    if (!text.trim()) return;
    input.value = '';
    deps.chatView.addMessage(deps.getSelfId(), text);

    const targets = deps.getPeers().filter((p) => !p.isMe && p.isConnected());
    if (targets.length === 0) {
      toast('当前没有已连接的用户，消息未发出', 'warn');
    }
    await Promise.all(targets.map((peer) => peer.sendMessage(text).catch((err) => {
      toast(`发送给 ${peer.displayName} 失败：${err.message}`, 'error');
    })));
  }

  return { bind, send, resolveName };
}
