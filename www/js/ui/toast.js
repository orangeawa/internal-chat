// 轻提示 toast。

function container() {
  let el = document.getElementById('toastContainer');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toastContainer';
    el.className = 'toast-container';
    document.body.appendChild(el);
  }
  return el;
}

/**
 * @param {string} message
 * @param {'info'|'ok'|'warn'|'error'} [type]
 * @param {number} [duration]
 */
export function toast(message, type = 'info', duration = 3000) {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  container().appendChild(el);
  setTimeout(() => el.classList.add('toast-out'), Math.max(duration - 300, 0));
  setTimeout(() => el.remove(), duration);
}
