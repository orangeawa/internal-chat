// 页面入口。所有逻辑在 app.js 的 App 里，这里只负责等 DOM 就绪后启动。

import { App } from './app.js';

function boot() {
  const app = new App();
  // 暴露到 window 方便在控制台排查问题
  window.app = app;
  app.start();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
