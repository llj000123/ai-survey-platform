/* 答卷作答质量信号分析（只读）：node tools/analyze-response-quality.js <记录JSON文件>
 * 记录文件格式：{ target: {data}, all: [{id, data}] }（可用后台备份 JSON 直接转换） */
const fs = require('fs');
const path = require('path');
const SCHEMA = require(path.join(__dirname, '..', 'lib', 'schema.js'));
const LOGIC = require(path.join(__dirname, '..', 'lib', 'logic.js'));
const recFile = process.argv[2];
if (!recFile) { console.error('用法: node tools/analyze-response-quality.js <记录JSON文件>'); process.exit(1); }
const { target, all } = JSON.parse(fs.readFileSync(recFile, 'utf8'));
const d = target.data;
const a = d.answers;

function q(qid) { return SCHEMA.questions.find(x => x.id === qid); }
function label(qid, k) { const qq = q(qid); const o = qq && qq.options.find(x => x.k === k); return o ? o.k + '.' + o.t : String(k); }
function show(qid) {
  const v = a[qid];
  if (v === undefined) return '(未答)';
  const qq = q(qid);
  if (qq.type === 'matrix') return Object.keys(v).map(r => r + '=' + v[r]).join(',');
  return v.map(k => label(qid, k)).join('；');
}

console.log('===== R20261215-G5G5M 作答明细 =====');
console.log('提交时间:', d.submittedAt, '（北京时间 ' + d.date + ' ' + d.timeCN + '）');
console.log('问卷版本:', d.version, '| 有效:', d.valid, '| 测试标记:', d.test, '| 未成年人:', d.minor);
console.log('适用题数:', SCHEMA.questions.filter(x => LOGIC.isApplicable(x.id, a)).length, '| 不适用:', d.notApplicable.join(','));
console.log('');
SCHEMA.questions.forEach(x => { if (LOGIC.isApplicable(x.id, a) || a[x.id] !== undefined) console.log('  ' + String(x.no).padStart(2) + '. [' + x.id + '] ' + show(x.id)); });

console.log('\n===== 质量信号检查 =====');
const signals = [];
let hit = 0, miss = 0, total = 0;
// 1) 直线作答（单选题全选同一选项键）
const singles = SCHEMA.questions.filter(x => x.type === 'single' && LOGIC.isApplicable(x.id, a) && a[x.id]);
const keyCount = {};
singles.forEach(x => { const k = a[x.id][0]; keyCount[k] = (keyCount[k] || 0) + 1; });
const straightKey = Object.keys(keyCount).find(k => keyCount[k] / singles.length >= 0.8);
console.log('单选题选项键分布:', JSON.stringify(keyCount), '→ 直线作答(≥80%同一键):', straightKey ? '是(' + straightKey + ')' : '否');
if (straightKey) { signals.push('单选题约 ' + Math.round(keyCount[straightKey] / singles.length * 100) + '% 都选「' + straightKey + '」选项（直线作答）'); hit++; } else miss++; total++;

// 2) 全选第一项？
const firstAll = singles.every(x => { const ks = x.options.map(o => o.k); return a[x.id][0] === ks[0]; });
console.log('全部单选都选第一项:', firstAll);

// 3) 逻辑矛盾：认知 vs 使用
const q5 = a.q5 && a.q5[0], q7 = a.q7 || [], q8 = a.q8 && a.q8[0];
console.log('\n第5题(AI认知):', q5, label('q5', q5), '| 第7题(使用过):', q7.map(k => label('q7', k)).join('、'));
if (q7.includes('L')) {
  console.log('  ⚠ 声称从未使用，但第8题答了:', label('q8', q8));
  signals.push('从未使用AI却回答了使用频率题'); hit++;
} else if (['A', 'B'].includes(q5) && q7.includes('M')) { signals.push('非常了解AI却不确定自己用过什么工具'); hit++; } else miss++; total++;

// 4) 付费 vs 支出
const q14 = a.q14 || [], q15 = a.q15 && a.q15[0];
const paid = q14.some(k => ['B', 'C', 'D', 'E', 'F', 'H'].includes(k));
const never = q14.includes('A');
console.log('\n第14题(付费):', q14.map(k => label('q14', k)).join('、'), '| 第15题(月支出):', label('q15', q15));
if (paid && q15 === 'A') { console.log('  ⚠ 有付费行为但月支出为 0 元'); signals.push('第14题选了付费方式、第15题月支出却是0元（矛盾）'); hit++; }
else if (never && q15 !== 'A' && q15 !== 'H') { console.log('  ⚠ 从未付费但月支出不为 0'); signals.push('从未付费却填报了月支出'); hit++; }
else { console.log('  逻辑一致'); miss++; } total++;

// 5) 真实消费 vs 价格接受
const q27 = a.q27 && a.q27[0], q28 = a.q28 && a.q28[0];
console.log('\n第27题(过去一年花费):', label('q27', q27), '| 第28题(可接受价格):', label('q28', q28));
if (q27 === 'A' && ['E', 'F', 'G', 'H'].includes(q28)) { console.log('  ⚠ 从没花过钱却愿接受高额价格'); signals.push('过去一年没花过钱却接受较高价格（可作参考信号）'); hit++; } else { console.log('  无明显矛盾'); miss++; } total++;

// 6) 年龄 vs 身份一致性
const q1 = a.q1 && a.q1[0], q2v = a.q2 && a.q2[0];
console.log('\n第1题(年龄):', label('q1', q1), '| 第2题(身份):', label('q2', q2v));
const ageIdx = ['A','B','C','D','E','F','G','H'].indexOf(q1);
const identityAge = { A: 13, B: 14, C: 19, D: 19, E: 24, F: 38, G: 52, H: 65 }[q2v];
if (identityAge) {
  const lo = [12, 13, 16, 18, 23, 31, 46, 60][ageIdx], hi = [12, 15, 17, 22, 30, 45, 59, 99][ageIdx];
  const ok = identityAge >= lo && identityAge <= hi;
  console.log('  身份典型年龄约', identityAge, '岁，年龄范围', lo + '-' + hi, '→', ok ? '一致' : '⚠ 不一致');
  if (!ok) { signals.push('年龄范围与身份不匹配（年龄 ' + label('q1', q1) + '，身份 ' + label('q2', q2v) + '）'); hit++; } else miss++;
} else miss++;
total++;

// 7) 分支题作答是否与身份匹配
const br = LOGIC.branchQuestion(a);
console.log('\n身份对应分支题:', br || '(无)', '| 实际作答:', ['q20','q21','q22','q23','q24'].filter(x => a[x] !== undefined).join(',') || '(无)');

// 8) 多选题选择数量分布（乱选常见特征：全部顶格选3个）
const multis = SCHEMA.questions.filter(x => (x.type === 'multi') && LOGIC.isApplicable(x.id, a) && a[x.id]);
const counts = multis.map(x => a[x.id].length);
console.log('多选题选择数量分布:', JSON.stringify(counts));

// 9) 与其他答卷的雷同度（选项序列完全一致的答卷）
const sig = x => SCHEMA.questions.map(qq => JSON.stringify(x.answers[qq.id] || null)).join('|');
const tSig = sig(d);
const twins = all.filter(x => x.id !== d.id && sig(x.data) === tSig);
console.log('与其他答卷逐题完全雷同:', twins.length ? twins.map(x => x.id).join(',') : '无');

console.log('\n===== 汇总 =====');
console.log('检出可疑信号', hit, '项 / 检查', total, '项：');
signals.forEach((s, i) => console.log('  ' + (i + 1) + '. ' + s));
console.log('\n计时说明：该答卷提交于 22:50 部署计时功能之前，系统未记录开始时间/时长/活跃度，无法用时长判断（不伪造数据）。');
