// 模态框开关。

export function show(id) {
  const el = document.getElementById(id);
  if (el) el.style.display = 'block';
}

export function hide(id) {
  const el = document.getElementById(id);
  if (el) el.style.display = 'none';
}
