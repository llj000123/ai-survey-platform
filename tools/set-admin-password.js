#!/usr/bin/env node
/*
 * 设置管理员密码（写入 data/admin.json，scrypt 哈希存储）
 * 用法：node tools/set-admin-password.js <新密码> [--data-dir=目录]
 * 密码至少 8 位。若部署时设置了 ADMIN_PASSWORD 环境变量，环境变量优先。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const args = process.argv.slice(2);
let password = '';
let dataDir = path.join(__dirname, '..', 'data');
for (const a of args) {
  if (a.startsWith('--data-dir=')) dataDir = path.resolve(a.slice('--data-dir='.length));
  else if (!password) password = a;
}
if (!password || password.length < 8) {
  console.error('用法：node tools/set-admin-password.js <新密码，至少8位> [--data-dir=目录]');
  process.exit(1);
}
fs.mkdirSync(dataDir, { recursive: true });
const salt = crypto.randomBytes(16).toString('hex');
const hash = crypto.scryptSync(password, salt, 32).toString('hex');
fs.writeFileSync(path.join(dataDir, 'admin.json'), JSON.stringify({
  algo: 'scrypt', salt, hash, updatedAt: new Date().toISOString()
}, null, 1), { encoding: 'utf8', mode: 0o600 });
try { fs.unlinkSync(path.join(dataDir, 'INITIAL_ADMIN_PASSWORD.txt')); } catch (e) { /* ignore */ }
console.log('管理员密码已更新（数据目录：' + dataDir + '）');
