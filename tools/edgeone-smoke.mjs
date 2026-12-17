/* EdgeOne 云函数本地冒烟测试：在部署前验证生成产物的入口、内联页面、POST body 适配与 KV 接口。 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const OUT = 'D:/stofer/ai-survey-edgeone/cloud-functions';
const src = path.join(OUT, '[[default]].js');
const tmp = path.join(OUT, '__entry_smoke.mjs');
// 环境变量必须在 import 入口前设置：server.js 在模块加载时选择存储与认证模式
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'SmokeAdmin#2026';
fs.copyFileSync(src, tmp);
let mod;
try {
  mod = await import(pathToFileURL(tmp).href + '?t=' + Date.now());
} finally {
  fs.rmSync(tmp, { force: true });
}
const { onRequest } = mod;

const store = new Map();
const kv = {
  async get(k) { return store.has(k) ? store.get(k) : null; },
  async put(k, v) { store.set(k, String(v)); },
  async delete(k) { store.delete(k); }
};
// 若配置了 WorkBuddy Cloud，则按生产路径运行（不注入模拟 KV）；否则用模拟 KV 做纯本地冒烟
const env = process.env.SURVEY_WB_ENDPOINT && process.env.SURVEY_WB_KEY ? {} : { SURVEY_KV: kv };

function req(pathname, opts = {}) {
  return new Request('https://example.com' + pathname, opts);
}
async function call(pathname, opts = {}) {
  const r = await onRequest({ request: req(pathname, opts), env });
  const text = await r.text();
  return { status: r.status, text, headers: r.headers };
}

const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond ? '' : ' -> ' + detail));
}

const health = await call('/api/health');
check('云端函数 health', health.status === 200 && health.text.includes('"ok":true'), health.status + ' ' + health.text.slice(0, 120));

const home = await call('/');
check('内联首页', home.status === 200 && home.text.includes('AI'), home.status + ' ' + home.text.slice(0, 80));

const survey = await call('/survey');
check('内联问卷页', survey.status === 200 && survey.text.includes('survey'), survey.status + ' ' + survey.text.slice(0, 80));

const admin = await call('/manage-9qk4x2m7');
check('独立后台入口（内联）', admin.status === 200 && admin.text.includes('admin'), admin.status + ' ' + admin.text.slice(0, 80));
check('后台响应带 noindex', /noindex/i.test(admin.headers.get('x-robots-tag') || ''), admin.headers.get('x-robots-tag'));

const session = await call('/api/session/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
let sid = null;
try { sid = JSON.parse(session.text).sessionId; } catch (e) { /* ignore */ }
check('服务端会话开始', session.status === 200 && !!sid && /^S/.test(sid), session.status + ' ' + session.text.slice(0, 160));

const login = await call('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }) });
check('POST body 适配', login.status === 200 && login.text.includes('"ok":true'), login.status + ' ' + login.text.slice(0, 160));

const optin = await call('/api/optin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agree: true, contact: 'smoke@example.com' }) });
check('意愿登记接口', optin.status === 201 && optin.text.includes('"ok":true'), optin.status + ' ' + optin.text.slice(0, 160));

const failed = results.filter(r => !r.ok);
console.log('\n云函数冒烟测试：通过 ' + (results.length - failed.length) + ' 项，失败 ' + failed.length + ' 项');
if (failed.length) process.exit(1);
