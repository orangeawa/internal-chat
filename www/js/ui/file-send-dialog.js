// 文件发送对话框：选择接收者、显示进度、取消。

import { escapeHtml, formatSpeed } from '../core/utils.js';
import * as modal from './modal.js';
import { toast } from './toast.js';

const MODAL_ID = 'userSelectModal';

/**
 * @param {{getPeers: () => Array, selfId: () => string,
 *          chat: { addFile: (uid: string, file: object) => void },
 *          onSend: (peers: Array, file: File, onProgress: (i: number, sent: number, total: number) => void) => Promise<Array>,
 *          onCancel: () => void}} deps
 */
export function createFileSendDialog(deps) {
  const modalEl = document.getElementById(MODAL_ID);
  const listEl = document.getElementById('userSelectList');
  const progressEl = modalEl.querySelector('.progress-container');
  const progressBar = modalEl.querySelector('.progress-bar-inner');
  const progressText = modalEl.querySelector('.progress-text');
  const cancelBtn = document.getElementById('fileSendCancelBtn');
  const sendBtn = document.getElementById('fileSendConfirmBtn');

  let pendingFile = null;
  let sending = false;
  let startedAt = Date.now();

  /** 进度条/文字/按钮的显隐集中在这里，避免两处互相覆盖 */
  function setMode(isSending) {
    listEl.style.display = isSending ? 'none' : 'block';
    progressEl.style.display = isSending ? 'block' : 'none';
    sendBtn.style.display = isSending ? 'none' : 'inline-block';
    sendBtn.disabled = false;
    sendBtn.textContent = '发送';
    cancelBtn.textContent = isSending ? '取消传输' : '取消';
    if (!isSending) {
      progressBar.style.width = '0%';
      progressText.textContent = '正在发送...';
    }
  }

  function renderUserList() {
    listEl.innerHTML = '';
    const peers = deps.getPeers().filter((p) => !p.isMe);
    if (peers.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'user-select-empty';
      empty.textContent = '当前没有其他在线用户';
      listEl.appendChild(empty);
      return;
    }
    for (const peer of peers) {
      const item = document.createElement('div');
      item.className = 'user-select-item';
      item.innerHTML = `
        <label>
          <input type="checkbox" value="${escapeHtml(peer.id)}" checked>
          <span>${escapeHtml(peer.displayName)}</span>
          <em class="peer-hint ${peer.isConnected() ? 'ok' : 'warn'}">${peer.isConnected() ? '已连接' : '未连接'}</em>
        </label>
      `;
      item.addEventListener('click', (e) => {
        const checkbox = item.querySelector('input[type="checkbox"]');
        if (e.target === checkbox) return;
        checkbox.checked = !checkbox.checked;
        e.preventDefault();
      });
      listEl.appendChild(item);
    }
  }

  function open(file) {
    pendingFile = file;
    startedAt = Date.now();
    renderUserList();
    setMode(false);
    modal.show(MODAL_ID);
  }

  function close() {
    if (sending) return; // 传输中不允许直接关闭，必须点取消
    pendingFile = null;
    modal.hide(MODAL_ID);
  }

  async function confirm() {
    if (!pendingFile || sending) return;
    const selectedIds = Array.from(listEl.querySelectorAll('input[type="checkbox"]:checked'))
      .map((cb) => cb.value);
    const peers = deps.getPeers().filter((p) => selectedIds.includes(p.id));
    if (peers.length === 0) {
      toast('请至少选择一个接收者', 'warn');
      return;
    }

    const file = pendingFile;
    sending = true;
    setMode(true);

    try {
      const results = await deps.onSend(peers, file, (index, sent, total) => {
        const perTarget = total > 0 ? (sent / total) * 100 : 0;
        const overall = ((index + perTarget / 100) / peers.length) * 100;
        progressBar.style.width = `${overall.toFixed(1)}%`;
        const speed = formatSpeed(sent / Math.max((Date.now() - startedAt) / 1000, 0.001));
        progressText.textContent =
          peers.length === 1
            ? `正在发送给 ${peers[0].displayName}... ${speed}`
            : `正在发送给 ${peers[index].displayName}... (${index + 1}/${peers.length}) ${speed}`;
      });
      const ok = results.filter((r) => r.ok);
      const failed = results.filter((r) => !r.ok);
      for (const r of ok) {
        deps.chat.addFile(deps.selfId(), {
          name: file.name,
          size: file.size,
          url: URL.createObjectURL(file),
        });
      }
      if (failed.length > 0) {
        const names = failed.map((r) => `${r.peer.displayName}（${r.error}）`).join('、');
        toast(`发送失败：${names}`, 'error', 6000);
      }
      if (ok.length > 0 && failed.length === 0) {
        toast(`已发送给 ${ok.map((r) => r.peer.displayName).join('、')}`, 'ok');
      }
    } catch (err) {
      toast(`发送失败：${err.message}`, 'error', 6000);
    } finally {
      sending = false;
      pendingFile = null;
      startedAt = Date.now();
      modal.hide(MODAL_ID);
      setMode(false);
    }
  }

  function cancel() {
    if (sending) {
      deps.onCancel();
      progressText.textContent = '正在取消...';
      return;
    }
    close();
  }

  sendBtn.addEventListener('click', confirm);
  cancelBtn.addEventListener('click', cancel);

  return { open, close };
}
