/* 临时调试：node:http 验证服务响应 */
const http = require('http');
process.env.PORT = '3997';
process.env.DATA_DIR = 'D:/stofer/workbuddy/ai-survey/data-dbg2';
process.env.ADMIN_PASSWORD = 'Dbg1234';
const m = require('../server.js');
setTimeout(() => {
  http.get('http://127.0.0.1:3997/api/health', r => {
    let b = '';
    r.on('data', d => b += d);
    r.on('end', () => { console.log('HTTP', r.statusCode, b.slice(0, 120)); process.exit(0); });
  }).on('error', e => { console.log('HTTP ERR:', e.message); process.exit(1); });
}, 1000);
