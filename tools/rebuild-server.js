/* server.js 重建脚本：以 v1.1 部署版为基础，重放 v1.2 全部增量（会话计时/质量/意愿登记/人工标记） */
const fs = require('fs');
const BASE = 'D:/stofer/ai-survey-app/server.js';   // v1.1 完整版（前后台分离 + v1.1 计时基线）
let s = fs.readFileSync(BASE, 'utf8');
function rep(a, b, n) { if (!s.includes(a)) throw new Error('NF ' + n + ': ' + a.slice(0, 70)); s = s.replace(a, b); }

// ===== v1.2 增量 1：require QUALITY =====
rep("const TIMING = require('./lib/timing.js');",
    "const TIMING = require('./lib/timing.js');\nconst QUALITY = require('./lib/quality.js');", 'req-quality');

// ===== v1.2 增量 2：store let + setStore =====
rep(`const USE_PG = !!(process.env.SURVEY_PG_URL && process.env.SURVEY_PG_KEY);
const store = USE_PG
  ? new PgStore(process.env.SURVEY_PG_URL, process.env.SURVEY_PG_KEY, DATA_DIR)
  : new Store(DATA_DIR);`,
`const USE_PG = !!(process.env.SURVEY_PG_URL && process.env.SURVEY_PG_KEY);
let store = USE_PG
  ? new PgStore(process.env.SURVEY_PG_URL, process.env.SURVEY_PG_KEY, DATA_DIR)
  : new Store(DATA_DIR);
// v1.2：EdgeOne Makers KV 存储（云函数入口通过 setStore 注入）
function setStore(s) { store = s; }`, 'store-let');

// ===== v1.2 增量 3：计时配置存取泛化（KV/PG 共用 store.getSetting） =====
rep(`function loadTimingConfigRaw() {
  if (USE_PG) return store.getSetting('timingConfig').catch(() => null);
  try { return Promise.resolve(JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'timing.json'), 'utf8'))); }
  catch (e) { return Promise.resolve(null); }
}
async function saveTimingConfigRaw(cfg) {
  if (USE_PG) await store.setSetting('timingConfig', cfg);`,
`function loadTimingConfigRaw() {
  // KV / PG 模式均通过 store 的通用设置接口存取；本地文件模式存 DATA_DIR/timing.json
  if (USE_PG || typeof store.getSetting === 'function') return store.getSetting('timingConfig').catch(() => null);
  try { return Promise.resolve(JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'timing.json'), 'utf8'))); }
  catch (e) { return Promise.resolve(null); }
}
async function saveTimingConfigRaw(cfg) {
  if (USE_PG || typeof store.setSetting === 'function') await store.setSetting('timingConfig', cfg);`, 'timing-cfg');

// ===== v1.2 增量 4：handleSubmit 会话 + 质量字段 =====
rep(`  const timingCfg = await getTimingConfig();
  const timing = TIMING.buildRecordFields(body, result.cleaned, now.getTime(), timingCfg);`,
`  const timingCfg = await getTimingConfig();
  // v1.2：优先使用服务端会话的开始时间（前端提交 sessionId）
  let session = null;
  if (typeof body.sessionId === 'string' && /^S[A-Za-z0-9]{6,40}$/.test(body.sessionId)) {
    try { session = await store.getSession(body.sessionId); } catch (e) { session = null; }
  }
  const timing = TIMING.buildRecordFields(body, result.cleaned, now.getTime(), timingCfg, session);
  const quality = QUALITY.analyze(result.cleaned);`, 'submit-session');
rep(`    timeQualityNote: timing.timeQualityNote,
    timingRaw: timing.timingRaw
  };`,
`    timeQualityNote: timing.timeQualityNote,
    timingRaw: timing.timingRaw,
    // v1.2 内容质量（辅助判断，只标记不处罚）
    answeredCount: quality.answeredCount,
    applicableCount: quality.applicableCount,
    completeness: quality.completeness,
    qualityFlag: quality.flag,
    qualitySignals: quality.contradictions.concat(quality.mechanical)
  };`, 'record-quality');

// ===== v1.2 增量 5：flag 接口 action 版 + optins 管理路由 =====
rep(`    if (p === '/api/admin/responses/flag' && method === 'POST') {
      const body = await readJson(req, 4096);
      if (typeof body.id !== 'string' || !body.id.trim()) return sendJson(res, 400, { ok: false, error: '请提供答卷编号' });
      if (typeof body.test !== 'boolean') return sendJson(res, 400, { ok: false, error: 'test 必须为布尔值' });
      let note;
      if (Object.prototype.hasOwnProperty.call(body, 'note')) {
        if (typeof body.note !== 'string') return sendJson(res, 400, { ok: false, error: '备注必须为文本' });
        note = body.note.trim().slice(0, 200);
      }
      const rec = await store.setTest(body.id.trim(), body.test, note);
      if (!rec) return sendJson(res, 404, { ok: false, error: '答卷不存在' });
      return sendJson(res, 200, { ok: true, record: rec });
    }`,
`    if (p === '/api/admin/responses/flag' && method === 'POST') {
      const body = await readJson(req, 4096);
      if (typeof body.id !== 'string' || !body.id.trim()) return sendJson(res, 400, { ok: false, error: '请提供答卷编号' });
      // v1.2：action = test | formal | review | formalFromReview | invalid | restore；兼容旧参数 test:true/false
      const ACTION_LABELS = { test: '标记为测试数据', formal: '恢复为正式数据', review: '标记为待复核', formalFromReview: '恢复为正常', invalid: '标记为无效数据', restore: '恢复为有效数据' };
      let action = typeof body.action === 'string' ? body.action : (body.test === true ? 'test' : body.test === false ? 'formal' : null);
      if (!action || !ACTION_LABELS[action]) return sendJson(res, 400, { ok: false, error: 'action 必须为 test/formal/review/formalFromReview/invalid/restore' });
      let note;
      if (Object.prototype.hasOwnProperty.call(body, 'note')) {
        if (typeof body.note !== 'string') return sendJson(res, 400, { ok: false, error: '备注必须为文本' });
        note = body.note.trim().slice(0, 200);
      }
      const rec = await store.setMark(body.id.trim(), action, note);
      if (!rec) return sendJson(res, 404, { ok: false, error: '答卷不存在' });
      return sendJson(res, 200, { ok: true, record: rec, message: ACTION_LABELS[action] + '完成' });
    }

    // v1.2：后续参与意愿登记（独立存储，不与答卷关联；仅管理员可查看/删除）
    if (p === '/api/admin/optins' && method === 'GET') {
      if (!requireAdmin(req, res)) return;
      const list = await store.listOptins(200);
      return sendJson(res, 200, { ok: true, total: list.length, records: list });
    }
    if (p === '/api/admin/optins' && method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const body = await readJson(req, 4096);
      if (typeof body.id !== 'string' || !body.id.trim()) return sendJson(res, 400, { ok: false, error: '请提供登记编号' });
      const removed = await store.deleteOptin(body.id.trim());
      return sendJson(res, 200, { ok: true, removed });
    }`, 'flag-actions');

// ===== v1.2 增量 6：recompute 增加内容质量 =====
rep(`      for (const rec of store.all()) {
        const ev = TIMING.evaluate(rec.timingRaw || {}, rec.answers, Date.parse(rec.submittedAt) || Date.now(), cfg);
        const same = rec.timeQualityFlag === ev.flag && rec.timeQualityNote === ev.note &&
          rec.elapsedSeconds === ev.elapsedSeconds && rec.activeSeconds === ev.activeSeconds;
        if (same) continue;
        await store.setTiming(rec.id, ev);
        changed++;
      }`,
`      const nowMs = Date.now();
      for (const rec of store.all()) {
        const sid = rec.timingRaw && rec.timingRaw.serverSessionId;
        let session = null;
        if (sid) { try { session = await store.getSession(sid); } catch (e) { session = null; } }
        const ev = TIMING.evaluate(rec.timingRaw || {}, rec.answers, Date.parse(rec.submittedAt) || nowMs, cfg, session);
        const q = QUALITY.analyze(rec.answers);
        const same = rec.timeQualityFlag === ev.flag && rec.timeQualityNote === ev.note &&
          rec.elapsedSeconds === ev.elapsedSeconds && rec.activeSeconds === ev.activeSeconds &&
          rec.qualityFlag === q.flag && rec.answeredCount === q.answeredCount &&
          rec.applicableCount === q.applicableCount && rec.completeness === q.completeness;
        if (same) continue;
        await store.setTiming(rec.id, Object.assign({}, ev, {
          answeredCount: q.answeredCount, applicableCount: q.applicableCount,
          completeness: q.completeness, qualityFlag: q.flag,
          qualitySignals: q.contradictions.concat(q.mechanical)
        }));
        changed++;
      }`, 'recompute-quality');

// ===== v1.2 增量 7：/api/schema clientTiming + session/start + optin =====
rep(`  if (p === '/api/schema' && method === 'GET') {
    return sendJson(res, 200, { ok: true, schema: SCHEMA }, { 'Cache-Control': 'public, max-age=300' });
  }`,
`  if (p === '/api/schema' && method === 'GET') {
    const cfg = await getTimingConfig();
    return sendJson(res, 200, {
      ok: true,
      schema: SCHEMA,
      clientTiming: { idleSeconds: cfg.idleSeconds, enabled: cfg.enabled }
    }, { 'Cache-Control': 'no-cache' });
  }

  // v1.2：开始填写会话（开始时间由服务端生成并保存；前端携带会话 ID 提交）
  if (p === '/api/session/start' && method === 'POST') {
    if (!limiter.hit('start:' + ip, 60, 60 * 1000)) {
      return sendJson(res, 429, { ok: false, error: '请求过于频繁，请稍后再试' });
    }
    const cfg = await getTimingConfig();
    const sid = 'S' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    const session = await store.putSession(sid, { startedAt: new Date().toISOString(), ip: ip, version: SCHEMA.version });
    return sendJson(res, 200, { ok: true, sessionId: sid, startedAt: session.startedAt, clientTiming: { idleSeconds: cfg.idleSeconds, enabled: cfg.enabled } });
  }

  // v1.2：后续参与意愿登记（独立存储，不与答卷关联）
  if (p === '/api/optin' && method === 'POST') {
    if (!limiter.hit('optin:' + ip, 10, 60 * 1000)) {
      return sendJson(res, 429, { ok: false, error: '提交过于频繁，请稍后再试' });
    }
    const body = await readJson(req, 4096);
    if (!body || body.agree !== true) return sendJson(res, 400, { ok: false, error: '请先勾选同意用途说明' });
    const contact = typeof body.contact === 'string' ? body.contact.replace(/[\\u0000-\\u0008\\u000B-\\u001F\\u007F]/g, ' ').replace(/\\s+/g, ' ').trim() : '';
    if (!contact || contact.length > 120) return sendJson(res, 400, { ok: false, error: '联系方式需为 1—120 个字符' });
    const rec = await store.appendOptin({
      id: 'O' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      contact: contact.slice(0, 120),
      agreedAt: new Date().toISOString(),
      retentionUntil: new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString()
    });
    return sendJson(res, 201, { ok: true, id: rec.id, message: '已登记，感谢你的参与意愿。可随时在隐私页了解删除方式。' });
  }`, 'schema-session-optin');

// ===== v1.2 增量 8：handleRequest 提取 + exports =====
rep(`const server = http.createServer(async (req, res) => {
  securityHeaders(res);
  let url;
  try { url = new URL(req.url, 'http://localhost'); }
  catch (e) { res.writeHead(400); return res.end('Bad Request'); }

  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else if (req.method === 'GET' || req.method === 'HEAD') {
      let pn = url.pathname;
      if (pn.length > 1) pn = pn.replace(/\\/+$/, '');
      if (pn === ADMIN_PATH) serveAdminPage(req, res, '');
      else if (pn.startsWith(ADMIN_PATH + '/')) serveAdminPage(req, res, pn.slice(ADMIN_PATH.length));
      else serveStatic(req, res, url);
    } else {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
    }
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error('[server] 未处理错误:', e);
    if (!res.headersSent) sendJson(res, status, { ok: false, error: e.status ? e.message : '服务器内部错误，请稍后重试' });
    else { try { res.end(); } catch (_) { /* ignore */ } }
  }
});`,
`/** 请求处理核心（http.createServer 与 EdgeOne 云函数入口共用同一逻辑路径） */
async function handleRequest(req, res) {
  securityHeaders(res);
  let url;
  try { url = new URL(req.url, 'http://localhost'); }
  catch (e) { res.writeHead(400); return res.end('Bad Request'); }

  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else if (req.method === 'GET' || req.method === 'HEAD') {
      let pn = url.pathname;
      if (pn.length > 1) pn = pn.replace(/\\/+$/, '');
      if (pn === ADMIN_PATH) serveAdminPage(req, res, '');
      else if (pn.startsWith(ADMIN_PATH + '/')) serveAdminPage(req, res, pn.slice(ADMIN_PATH.length));
      else serveStatic(req, res, url);
    } else {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
    }
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error('[server] 未处理错误:', e);
    if (!res.headersSent) sendJson(res, status, { ok: false, error: e.status ? e.message : '服务器内部错误，请稍后重试' });
    else { try { res.end(); } catch (_) { /* ignore */ } }
  }
}

const server = http.createServer(async (req, res) => {
  await handleRequest(req, res);
});`, 'handle-extract');
rep('module.exports = { server, store };',
    'module.exports = { server, store, handleRequest, setStore, SCHEMA, TIMING, QUALITY, auth };', 'exports');

fs.writeFileSync('D:/stofer/workbuddy/ai-survey/server.js', s);
console.log('server.js rebuilt:', s.length, 'bytes');
