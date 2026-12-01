'use strict';

/**
 * 前端构建：把 www/js 下的 ESM 模块打成单个带内容哈希的文件，
 * 并把 www/index.template.html 渲染成 www/index.html。
 *
 * 产物（www/dist/）和 www/index.html 都不入库，由本脚本生成。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const esbuild = require('esbuild');

const ROOT = __dirname;
const WWW = path.join(ROOT, 'www');
const JS_DIR = path.join(WWW, 'js');
const DIST = path.join(WWW, 'dist');
const TEMPLATE = path.join(WWW, 'index.template.html');
const STYLE = path.join(WWW, 'style.css');

const hashOf = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
const gzSize = (buf) => zlib.gzipSync(buf, { level: 9 }).length;

async function build() {
  if (!fs.existsSync(TEMPLATE)) {
    throw new Error(`缺少模板文件: ${TEMPLATE}`);
  }

  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });

  // 1) JS：单文件打包 + 压缩 + sourcemap。
  //    esbuild 必须在有 outfile 时才能生成外部 sourcemap，所以先落到固定名，
  //    算出内容哈希后再改名，并同步改写 sourceMappingURL。
  const rawOut = path.join(DIST, '__app.js');
  await esbuild.build({
    entryPoints: [path.join(JS_DIR, 'main.js')],
    outfile: rawOut,
    bundle: true,
    format: 'iife',
    minify: true,
    sourcemap: 'external',
    // 源码本来就在用 class 私有字段，浏览器基线没有因此抬高
    target: ['es2022'],
    legalComments: 'none',
    logLevel: 'warning',
  });

  const jsCode = fs.readFileSync(rawOut);
  const jsMap = fs.readFileSync(`${rawOut}.map`);
  const jsName = `app.${hashOf(jsCode)}.js`;
  const mapName = `${jsName}.map`;
  const patched = Buffer.from(
    jsCode.toString().replace(/\/\/# sourceMappingURL=.*$/, `//# sourceMappingURL=${mapName}`),
  );
  fs.writeFileSync(path.join(DIST, jsName), patched);
  fs.writeFileSync(path.join(DIST, mapName), jsMap);
  fs.rmSync(rawOut);
  fs.rmSync(`${rawOut}.map`);

  // 2) CSS：内容哈希文件名
  const cssCode = fs.readFileSync(STYLE);
  const cssName = `style.${hashOf(cssCode)}.css`;
  fs.writeFileSync(path.join(DIST, cssName), cssCode);

  // 3) HTML：替换占位符
  const html = fs.readFileSync(TEMPLATE, 'utf8')
    .replace('<!--APP_CSS-->', `<link rel="stylesheet" href="./dist/${cssName}">`)
    .replace('<!--APP_JS-->', `<script src="./dist/${jsName}"></script>`);
  fs.writeFileSync(path.join(WWW, 'index.html'), html);

  // 4) 体积（gzip 才是实际传输量）
  const rows = [
    ['js', jsCode.length, gzSize(jsCode)],
    ['css', cssCode.length, gzSize(cssCode)],
    ['html', Buffer.byteLength(html), gzSize(Buffer.from(html))],
  ];
  for (const [name, raw, gz] of rows) {
    console.log(`  ${name.padEnd(4)} ${(raw / 1024).toFixed(1).padStart(7)} KB  →  ${(gz / 1024).toFixed(1).padStart(6)} KB gzip`);
  }
  console.log(`  ${jsName}  ${cssName}`);
}

build().catch((err) => {
  console.error('[build] 失败:', err.message);
  process.exit(1);
});
