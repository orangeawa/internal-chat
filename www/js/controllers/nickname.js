// 昵称：设置弹窗 + 广播给房间里的其他人。

import { SIGNAL } from '../core/protocol.js';
import { readNicknameCookie, writeNicknameCookie } from '../core/utils.js';
import * as modal from '../ui/modal.js';

const MODAL_ID = 'nicknameModal';

/**
 * @param {{ signal: (payload: object) => boolean,
 *           getSelfId: () => string|null,
 *           onChanged: (nickname: string) => void }} deps
 */
export function createNicknameController(deps) {
  let current = readNicknameCookie();

  function broadcast(nickname) {
    const selfId = deps.getSelfId();
    if (!selfId) return;
    deps.signal({
      uid: selfId,
      targetId: selfId,
      type: SIGNAL.SEND_NICKNAME,
      data: { nickname },
    });
  }

  function open() {
    const input = document.getElementById('nicknameInput');
    input.value = current;
    modal.show(MODAL_ID);
    setTimeout(() => input.focus(), 0);
  }

  function save() {
    const input = document.getElementById('nicknameInput');
    const nickname = input.value.trim().slice(0, 10);
    if (nickname) {
      current = nickname;
      writeNicknameCookie(nickname);
      deps.onChanged(nickname);
      broadcast(nickname);
    }
    modal.hide(MODAL_ID);
  }

  /** 打开页面时把已保存的昵称推给房间里的人 */
  function announce() {
    if (current) broadcast(current);
  }

  function bind() {
    document.querySelector('.nickname-btn')?.addEventListener('click', open);
    document.getElementById('nicknameInput')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        save();
      }
    });
    document.getElementById('saveNicknameBtn')?.addEventListener('click', save);
    document.getElementById('cancelNicknameBtn')?.addEventListener('click', () => modal.hide(MODAL_ID));
  }

  return {
    bind,
    save,
    announce,
    get current() { return current; },
  };
}
