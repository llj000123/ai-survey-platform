/* 生成 EdgeOne Makers 部署目录（只改输出目录，绝不回写源码） */
'use strict';
const fs = require('fs');
const path = require('path');

const SRC = 'D:/stofer/workbuddy/ai-survey';
const OUT = 'D:/stofer/ai-survey-edgeone';

function replaceOnce(text, needle, replacement, label) {
  if (!text.includes(needle)) throw new Error('构建替换失败，未找到锚点：' + label);
  return text.replace(needle, replacement);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT + '/cloud-functions/_app', { recursive: true });
fs.mkdirSync(OUT + '/public-site', { recursive: true });

// 1) 静态站点：公开四页 + 静态资源；后台不在 public 目录
['index.html', 'survey.html', 'done.html', 'privacy.html', 'qr.png'].forEach(f => {
  fs.copyFileSync(path.join(SRC, 'public', f), path.join(OUT, 'public-site', f));
});
['css', 'js', 'vendor'].forEach(d => {
  fs.cpSync(path.join(SRC, 'public', d), path.join(OUT, 'public-site', d), { recursive: true });
});
// 前端页面还会加载题库与问卷逻辑（本地由 server.js 映射到 lib/，EdgeOne 静态站需要真实文件）
fs.copyFileSync(path.join(SRC, 'lib', 'schema.js'), path.join(OUT, 'public-site', 'js', 'schema.js'));
fs.copyFileSync(path.join(SRC, 'lib', 'logic.js'), path.join(OUT, 'public-site', 'js', 'logic.js'));

// 2) 云函数入口与依赖模块
fs.copyFileSync(path.join(SRC, 'functions', '[[default]].js'), path.join(OUT, 'cloud-functions', '[[default]].js'));
[
  'store.js', 'store-kv.js', 'store-pg.js', 'store-workbuddy.js', 'auth.js', 'schema.js', 'logic.js', 'timing.js',
  'quality.js', 'format.js', 'stats.js', 'exporters.js', 'admin-path.js'
].forEach(f => fs.copyFileSync(path.join(SRC, 'lib', f), path.join(OUT, 'cloud-functions', '_app', f)));
fs.copyFileSync(path.join(SRC, 'server.js'), path.join(OUT, 'cloud-functions', '_app', 'server.js'));
fs.copyFileSync(path.join(SRC, 'package.json'), path.join(OUT, 'cloud-functions', '_app', 'package.json'));
// WorkBuddy Cloud SDK（纯 CJS/ESM 双入口，无自身依赖）随函数打包，避免云端 npm install。
// EdgeOne 上传/构建会排除 node_modules，所以放到 vendor 目录并用相对路径引用。
fs.cpSync(
  path.join(SRC, 'node_modules', '@tencent-ai', 'workbuddy-cloud-sdk', 'lib'),
  path.join(OUT, 'cloud-functions', '_app', 'vendor', 'workbuddy-cloud-sdk'),
  { recursive: true }
);

// 3) 页面 HTML 内联：云函数实例内不假设存在静态根目录；后台仍只走独立入口
function inlineHtml(file, varName) {
  const html = fs.readFileSync(path.join(SRC, file), 'utf8');
  return 'export const ' + varName + ' = ' + JSON.stringify(html) + ';\n';
}
let pagesJs = '';
pagesJs += inlineHtml('public/index.html', 'INDEX_HTML');
pagesJs += inlineHtml('public/survey.html', 'SURVEY_HTML');
pagesJs += inlineHtml('public/done.html', 'DONE_HTML');
pagesJs += inlineHtml('public/privacy.html', 'PRIVACY_HTML');
['admin.html', 'viz.html', 'export.html'].forEach(f => {
  pagesJs += inlineHtml('admin/' + f, 'ADMIN_' + f.replace('.html', '').toUpperCase() + '_HTML');
});
fs.writeFileSync(path.join(OUT, 'cloud-functions', '_app', 'pages.mjs'), pagesJs);

// 4) 云函数入口：全部改为静态 ESM import / 字面量动态 import，确保平台构建器能打包 server.js
let entryPath = path.join(OUT, 'cloud-functions', '[[default]].js');
let entry = fs.readFileSync(entryPath, 'utf8');
entry = replaceOnce(entry, "'use strict';", `'use strict';
/* EdgeOne 构建注入：页面内联 + ESM 入口；server.js 用字面量动态 import 载入，便于构建器打包 */
import { EventEmitter } from 'node:events';
import * as os from 'node:os';
import * as path from 'node:path';
import { INDEX_HTML, SURVEY_HTML, DONE_HTML, PRIVACY_HTML, ADMIN_ADMIN_HTML, ADMIN_VIZ_HTML, ADMIN_EXPORT_HTML } from './_app/pages.mjs';
process.env.DATA_DIR = process.env.DATA_DIR || path.join(os.tmpdir(), 'ai-survey-edgeone-data');
process.env.EDGEONE_INLINE = '1';
globalThis.__SURVEY_INLINE_PAGES = {
  INDEX_HTML, SURVEY_HTML, DONE_HTML, PRIVACY_HTML,
  ADMIN_ADMIN_HTML, ADMIN_VIZ_HTML, ADMIN_EXPORT_HTML
};`, 'entry-inline-import');
entry = replaceOnce(entry, "const { EventEmitter } = require('events');", '', 'entry-events-remove');
entry = replaceOnce(entry, "serverModule = require('../server.js');", "serverModule = (await import('./_app/server.js')).default;", 'entry-server-import');
entry = replaceOnce(entry, "const { KvStore } = require('../lib/store-kv.js');", "const { KvStore } = await import('./_app/store-kv.js');", 'entry-kv-import');
entry = replaceOnce(entry,
  `    const os = require('os');
    kvStore = new KvStore(binding, require('os').tmpdir ? require('path').join(os.tmpdir(), 'ai-survey-kv') : '/tmp/ai-survey-kv');`,
  "    kvStore = new KvStore(binding, path.join(os.tmpdir(), 'ai-survey-kv'));",
  'entry-tmpdir');
fs.writeFileSync(entryPath, entry);

// 5) 仅修改输出目录中的 server.js：内联页面 + 管理页映射
let serverPath = path.join(OUT, 'cloud-functions', '_app', 'server.js');
let server = fs.readFileSync(serverPath, 'utf8');
// _app 目录下 lib 与 server.js 同级，修正 CommonJS 相对路径
server = server.replace(/require\('\.\/lib\/([^']+)'\)/g, "require('./$1')");
server = replaceOnce(server,
  'const USE_PG = !USE_WB && !!(process.env.SURVEY_PG_URL && process.env.SURVEY_PG_KEY);',
  `const USE_PG = !USE_WB && !!(process.env.SURVEY_PG_URL && process.env.SURVEY_PG_KEY);
// EdgeOne 云函数：页面由入口注入的内联字符串表提供（本地运行不受影响）
const EDGEONE_INLINE = process.env.EDGEONE_INLINE === '1' ? (globalThis.__SURVEY_INLINE_PAGES || null) : null;`,
  'server-inline-flag');
server = replaceOnce(server,
  "const ADMIN_PAGES = { '': 'admin.html', '/viz': 'viz.html', '/export': 'export.html' };",
  `const ADMIN_PAGES = { '': 'admin.html', '/viz': 'viz.html', '/export': 'export.html' };
// EdgeOne 内联模式的管理页映射
const ADMIN_INLINE_PAGES = { '': 'ADMIN_ADMIN_HTML', '/viz': 'ADMIN_VIZ_HTML', '/export': 'ADMIN_EXPORT_HTML' };`,
  'server-admin-map');
server = replaceOnce(server,
  `function serveAdminPage(req, res, sub) {
  const name = ADMIN_PAGES[sub];`,
  `function serveAdminPage(req, res, sub) {
  if (EDGEONE_INLINE) {
    const name = ADMIN_INLINE_PAGES[sub];
    if (!name) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('页面不存在'); }
    const html = String(EDGEONE_INLINE[name] || '').split('__ADMIN_BASE__').join(ADMIN_PATH);
    const buf = Buffer.from(html, 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex, nofollow' });
    if (req.method === 'HEAD') return res.end();
    return res.end(buf);
  }
  const name = ADMIN_PAGES[sub];`,
  'server-admin-inline');
// 云函数内不能启动 HTTP server；入口会自行初始化 store/auth
const listenBlock = `(async () => {
  try {
    if (typeof store.init === 'function') await store.init();
    await auth.init();
  } catch (e) {
    console.error('[ai-survey] 数据存储初始化失败:', e.message);
    process.exit(1);
  }
  server.listen(PORT, '0.0.0.0', () => {
    console.log(\`[ai-survey] 服务已启动: http://localhost:\${PORT}  存储: \${USE_WB ? 'WorkBuddy Cloud' : USE_PG ? 'CloudBase PostgreSQL' : '本地文件'}  已加载答卷: \${store.all().length}\`);
  });
})();`;
if (!server.includes(listenBlock)) throw new Error('构建替换失败，未找到锚点：server-listen-block');
server = server.replace(listenBlock, '// EdgeOne 云函数模式：由入口负责初始化，不启动本地 HTTP server');
server = replaceOnce(server,
  `    } else if (req.method === 'GET' || req.method === 'HEAD') {
      let pn = url.pathname;
      if (pn.length > 1) pn = pn.replace(/\\/+$/, '');
      if (pn === ADMIN_PATH) serveAdminPage(req, res, '');
      else if (pn.startsWith(ADMIN_PATH + '/')) serveAdminPage(req, res, pn.slice(ADMIN_PATH.length));
      else serveStatic(req, res, url);
    } else {`,
  `    } else if (req.method === 'GET' || req.method === 'HEAD') {
      let pn = url.pathname;
      if (pn.length > 1) pn = pn.replace(/\\/+$/, '');
      if (pn === ADMIN_PATH) return serveAdminPage(req, res, '');
      if (pn.startsWith(ADMIN_PATH + '/')) return serveAdminPage(req, res, pn.slice(ADMIN_PATH.length));
      if (EDGEONE_INLINE) {
        const map = { '/': 'INDEX_HTML', '/survey': 'SURVEY_HTML', '/done': 'DONE_HTML', '/privacy': 'PRIVACY_HTML' };
        if (map[pn]) {
          const html = String(EDGEONE_INLINE[map[pn]] || '');
          const buf = Buffer.from(html, 'utf8');
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-cache' });
          if (req.method === 'HEAD') return res.end();
          return res.end(buf);
        }
      }
      return serveStatic(req, res, url);
    } else {`,
  'server-get-inline');
fs.writeFileSync(serverPath, server);

// 5.5) 输出目录中的 WorkBuddy Cloud 存储改用随函数打包的本地 SDK，避免云端解析 node_modules
const storeWbPath = path.join(OUT, 'cloud-functions', '_app', 'store-workbuddy.js');
let storeWb = fs.readFileSync(storeWbPath, 'utf8');
storeWb = replaceOnce(
  storeWb,
  "require('@tencent-ai/workbuddy-cloud-sdk')",
  "require('./vendor/workbuddy-cloud-sdk/index.cjs')",
  'store-wb-sdk'
);
fs.writeFileSync(storeWbPath, storeWb);

// 6) EdgeOne 项目配置
fs.writeFileSync(path.join(OUT, 'edgeone.json'), JSON.stringify({
  outputDirectory: './public-site',
  cloudFunctions: { includeFiles: [], maxDuration: 60 }
}, null, 2));

console.log('EdgeOne 部署目录已生成:', OUT);
console.log('静态文件:', fs.readdirSync(OUT + '/public-site').join(', '));
console.log('云函数:', fs.readdirSync(OUT + '/cloud-functions').join(', '), '| _app:', fs.readdirSync(OUT + '/cloud-functions/_app').length, 'files');
