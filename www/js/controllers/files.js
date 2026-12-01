// 文件发送编排：挑接收者、逐个发送、汇总结果。

import { toast } from '../ui/toast.js';

/**
 * @param {{ getPeers: () => Array,
 *           chatView: object,
 *           fileDialog: { open: (file: File) => void } }} deps
 */
export function createFileController(deps) {
  async function promptSendFile(file) {
    const others = deps.getPeers().filter((p) => !p.isMe);
    if (others.length === 0) {
      toast('当前没有其他在线用户', 'warn');
      return;
    }
    const connected = others.filter((p) => p.isConnected());
    if (connected.length === 0) {
      toast('还没有用户建立连接，请稍候或检查网络', 'warn', 5000);
      return;
    }
    if (connected.length === 1) {
      await sendFileTo(connected, file, () => {});
      return;
    }
    deps.fileDialog.open(file);
  }

  /**
   * 逐个发送：某个目标失败不影响后面的人（旧实现 break 会让后面的人一个字节都收不到）。
   * @returns {Promise<Array<{peer: object, ok: boolean, error?: string}>>}
   */
  async function sendFileTo(peers, file, onProgress) {
    const results = [];
    const fileInfo = { name: file.name, size: file.size };
    for (let i = 0; i < peers.length; i++) {
      const peer = peers[i];
      try {
        await peer.sendFile(fileInfo, file, (sent, total) => onProgress(i, sent, total));
        results.push({ peer, ok: true });
      } catch (err) {
        results.push({ peer, ok: false, error: explainSendError(err) });
        if (err.message === 'cancelled') {
          for (let j = i + 1; j < peers.length; j++) {
            results.push({ peer: peers[j], ok: false, error: '已取消' });
          }
          break;
        }
      }
    }
    return results;
  }

  function explainSendError(err) {
    if (err.message === 'cancelled') return '已取消';
    if (/连接尚未建立|not open|Connection not open/i.test(err.message)) {
      return '未建立 P2P 连接';
    }
    // 其余（含对端拒绝的版本不兼容原因）原样透出
    return err.message;
  }

  function cancelAll() {
    for (const peer of deps.getPeers()) {
      peer.cancelTransfer();
    }
  }

  return { promptSendFile, sendFileTo, cancelAll };
}
