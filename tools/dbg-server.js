/* 临时调试：手动起服务并请求 health */
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dbg-srv-'));
const sp = spawn(process.execPath, ['server.js'], {
  cwd: path.join(__dirname, '..'),
  env: Object.assign({}, process.env, { PORT: '3998', DATA_DIR: DATA_DIR, ADMIN_PASSWORD: 'Dbg1234' }),
  stdio: ['ignore', 'pipe', 'pipe']
});
let out = '';
sp.stdout.on('data', d => out += d);
sp.stderr.on('data', d => out += d);
setTimeout(async () => {
  console.log('server output:', out.slice(0, 400));
  try {
    const r = await fetch('http://127.0.0.1:3998/api/health');
    console.log('health:', r.status, await r.text());
  } catch (e) { console.log('fetch err:', e.message); }
  sp.kill();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  process.exit(0);
}, 2500);
