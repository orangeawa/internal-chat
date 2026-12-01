// 房间密码：输入弹窗 + 本浏览器缓存。
//
// 缓存按房间号分开存，并且只存 md5 摘要 —— 服务端本来也只校验摘要。

import { md5 } from '../core/md5.js';
import {
  readSavedPasswordHash, savePasswordHash, clearSavedPasswordHash,
} from '../core/utils.js';
import * as modal from '../ui/modal.js';
import { toast } from '../ui/toast.js';

const MODAL_ID = 'passwordModal';

/**
 * @param {{ roomId: string,
 *           onEnter: (passwordHash: string) => void,
 *           onLeaveRoom: () => void }} deps
 */
export function createPasswordGate(deps) {
  let currentHash = '';
  /** 本次实际提交过的密码摘要，用来判断失败时要不要清掉本浏览器缓存的密码 */
  let lastSubmittedHash = '';

  function updateForgetButton() {
    const btn = document.querySelector('.forget-password-btn');
    if (!btn) return;
    const saved = !!deps.roomId && !!readSavedPasswordHash(deps.roomId);
    btn.style.display = saved ? '' : 'none';
  }

  function show() {
    document.querySelector('.left').style.display = 'none';
    document.querySelector('.right').style.display = 'none';
    modal.show(MODAL_ID);
    const input = document.getElementById('roomPasswordInput');
    input.value = '';
    input.onkeydown = (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submit();
      }
    };
    if (!/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
      setTimeout(() => input.focus(), 0);
    }
  }

  function submit() {
    const input = document.getElementById('roomPasswordInput');
    const raw = input.value.trim();
    if (!raw) {
      toast('请输入密码', 'warn');
      return;
    }
    currentHash = md5(raw);
    lastSubmittedHash = currentHash;
    const remember = document.getElementById('rememberPasswordCheckbox')?.checked !== false;
    if (remember) {
      savePasswordHash(deps.roomId, currentHash);
    } else {
      clearSavedPasswordHash(deps.roomId);
    }
    updateForgetButton();
    modal.hide(MODAL_ID);
    document.querySelector('.left').style.display = 'flex';
    document.querySelector('.right').style.display = 'block';
    deps.onEnter(currentHash);
  }

  /** 服务端说密码不对：清掉缓存，重新要输入，避免悄悄掉进公共频道 */
  function reject() {
    currentHash = '';
    if (lastSubmittedHash && readSavedPasswordHash(deps.roomId) === lastSubmittedHash) {
      clearSavedPasswordHash(deps.roomId);
    }
    updateForgetButton();
    deps.onLeaveRoom();
    toast('房间密码错误，请重新输入', 'error', 4000);
    show();
  }

  /** 用户主动清除本浏览器保存的密码 */
  function forget() {
    if (!deps.roomId) return;
    clearSavedPasswordHash(deps.roomId);
    currentHash = '';
    lastSubmittedHash = '';
    updateForgetButton();
    deps.onLeaveRoom();
    show();
    toast('已清除本浏览器保存的房间密码', 'ok');
  }

  /** 启动时：有缓存就直接用，否则弹框 */
  function boot() {
    const saved = deps.roomId ? readSavedPasswordHash(deps.roomId) : '';
    if (!deps.roomId) {
      deps.onEnter('');
      return;
    }
    updateForgetButton();
    if (saved) {
      currentHash = saved;
      lastSubmittedHash = saved;
      deps.onEnter(saved);
    } else {
      show();
    }
  }

  function bind() {
    document.getElementById('submitPasswordBtn')?.addEventListener('click', () => submit());
    document.querySelector('.forget-password-btn')?.addEventListener('click', () => forget());
  }

  return { boot, bind, submit, reject, forget, updateForgetButton };
}
