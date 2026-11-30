// ============================================================
// 图表 Y 轴刻度格式化 · 单测
// ============================================================
// 要解决的老问题 (2026-11-14, 生产目视验收发现):
//   1) 金额图: recharts 把刻度右对齐在轴线上, 文字往左超出 SVG 边界就被
//      `svg { overflow: hidden }` 裁掉。线上实测真实刻度是
//      0 / 8,500,000 / 17,000,000 / 25,500,000 / 34,000,000,
//      页面显示的却是 0 / 8,500,000 / 7,000,000 / 5,500,000 / 0
//      —— "34,000,000" 只剩一个 "0"。
//   2) 利润率图: 引擎给的是**比值**(0.463), Y 轴却直接 toFixed(0)+"%",
//      整条轴的刻度全是 "0%"(实测 0% / 0% / 0% / 0% / 1%)。
//
// 本文件守住两件事:
//   - 格式化结果正确(比值要乘 100)
//   - 格式化结果**足够短**, 短到不会被 SVG 裁掉
//
// 用法: node finance-format.test.cjs <UI 编译输出目录>
// ============================================================
const path = require('path');
const fs = require('fs');
const Module = require('module');

const OUT = process.argv[2] || path.join(__dirname, 'ui-out');
const ROOT = process.argv[3] || path.resolve(__dirname, '../..');
const FMT = path.join(OUT, 'components', 'finance', 'finance-format.js');
if (!fs.existsSync(FMT)) {
  console.error('找不到编译产物: ' + FMT);
  process.exit(1);
}

// 编译产物里保留着 '@/lib/...' 的别名, 这里把它映射回编译输出目录
// (finance-format.ts 现在从 units.ts 取单位口径, 不加这个钩子就 require 不到)
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request.startsWith('@/')) {
    return origResolve.call(this, path.join(OUT, request.slice(2)), ...args);
  }
  return origResolve.call(this, request, ...args);
};

const { formatAxisAmount, formatAxisPercent } = require(FMT);

// ---- 直接从组件源码里抠出每张图的轴宽/左边距 ----
// 不在测试里另抄一份数字: 抄一份就会和代码各说各话, 护栏形同虚设。
const DASH = path.join(ROOT, 'src', 'components', 'finance', 'FinanceDashboard.tsx');
const src = fs.readFileSync(DASH, 'utf8');
const charts = src
  .split('<LineChart')
  .slice(1)
  .map((block) => {
    const w = /<YAxis[\s\S]*?width=\{(\d+)\}/.exec(block);
    const left = /margin=\{\{[^}]*left:\s*(\d+)/.exec(block);
    const fmt = /formatAxis(Amount|Percent)/.exec(block);
    return {
      width: w ? Number(w[1]) : null,
      left: left ? Number(left[1]) : null,
      fmt: fmt ? fmt[1] : null,
    };
  })
  .filter((c) => c.width && c.left && c.fmt);

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : '')); }
}

console.log('▶ 金额刻度: 折算成元后按万/亿缩写');
ok(formatAxisAmount(34000000, '元') === '3,400万', '3400 万', formatAxisAmount(34000000, '元'));
ok(formatAxisAmount(8500000, '元') === '850万', '850 万', formatAxisAmount(8500000, '元'));
ok(formatAxisAmount(17000000, '元') === '1,700万', '1700 万', formatAxisAmount(17000000, '元'));
ok(formatAxisAmount(25500000, '元') === '2,550万', '2550 万', formatAxisAmount(25500000, '元'));
ok(formatAxisAmount(0, '元') === '0', '0 还是 0', formatAxisAmount(0, '元'));
ok(formatAxisAmount(9999, '元') === '9,999', '不到 1 万不缩写', formatAxisAmount(9999, '元'));
ok(formatAxisAmount(12000, '元') === '1.2万', '刚过 1 万就缩写', formatAxisAmount(12000, '元'));
ok(formatAxisAmount(1234567890, '元') === '12.35亿', '过亿用亿', formatAxisAmount(1234567890, '元'));
ok(formatAxisAmount(-34000000, '元') === '-3,400万', '负数保留符号', formatAxisAmount(-34000000, '元'));

console.log('\n▶ 金额刻度: 不管模型单位是什么, 轴上都是万/亿');
ok(formatAxisAmount(3400, '万元') === '3,400万', '3400 万元 → 3,400万', formatAxisAmount(3400, '万元'));
ok(formatAxisAmount(0.34, '亿元') === '3,400万', '0.34 亿元 → 3,400万', formatAxisAmount(0.34, '亿元'));
ok(formatAxisAmount(1.5, '万元') === '1.5万', '1.5 万元 → 1.5万', formatAxisAmount(1.5, '万元'));
ok(formatAxisAmount(0.0015, '亿元') === '15万', '0.0015 亿元 → 15万', formatAxisAmount(0.0015, '亿元'));

console.log('\n▶ 金额刻度: 异常输入');
ok(formatAxisAmount(NaN, '元') === '', 'NaN → 空串');
ok(formatAxisAmount(Infinity, '元') === '', 'Infinity → 空串');
ok(formatAxisAmount(undefined, '元') === '', 'undefined → 空串');

console.log('\n▶ 金额刻度: 量级再大也不能超宽');
ok(formatAxisAmount(1e12, '元') === '1万亿', '1e12 元 → 1万亿', formatAxisAmount(1e12, '元'));
ok(
  formatAxisAmount(9.99e15, '元') === '9,990万亿',
  '9.99e15 元 → 9,990万亿',
  formatAxisAmount(9.99e15, '元'),
);
ok(
  formatAxisAmount(1e16, '元') === '1.00e+16',
  '1e16 元(万亿档装不下) → 科学计数兜底',
  formatAxisAmount(1e16, '元'),
);
ok(
  formatAxisAmount(9.99e19, '元').length <= 10,
  '极端量级也有长度上限',
  formatAxisAmount(9.99e19, '元'),
);

console.log('\n▶ 百分比刻度: 比值必须乘 100');
ok(formatAxisPercent(0.463) === '46%', '0.463 → 46%', formatAxisPercent(0.463));
ok(formatAxisPercent(0.238) === '24%', '0.238 → 24%', formatAxisPercent(0.238));
ok(formatAxisPercent(0) === '0%', '0 → 0%', formatAxisPercent(0));
ok(formatAxisPercent(0.5) === '50%', '0.5 → 50%', formatAxisPercent(0.5));
ok(formatAxisPercent(-0.238) === '-24%', '负的净利率保留符号', formatAxisPercent(-0.238));
ok(formatAxisPercent(NaN) === '', 'NaN → 空串', formatAxisPercent(NaN));
ok(
  formatAxisPercent(0.463) !== '0%',
  '不能再出现整轴都是 0% 的老问题',
  formatAxisPercent(0.463),
);

console.log('\n▶ 回归护栏: 刻度文字不能长到被 SVG 裁掉');
// recharts 几何(线上实测校准): 刻度文字右端 = margin.left + yAxisWidth - 7
//   实测 margin.left=4 / width=56 → 右端 53, 与 DOM 观测到的 right=53 吻合
// 字号 11 下文字宽 ≈ 字符数 × 6.0(实测 10 字符 = 57px, 取 6.0 保守)
const CHAR_PX = 6.0;
ok(charts.length >= 2, `从组件源码里读出 ${charts.length} 张图的轴配置`, JSON.stringify(charts));

const TICKS = [
  0, 1, 999, 9999, 10000, 12345, 99999, 100000, 8500000, 17000000,
  25500000, 34000000, 999999999, 1234567890, 99999999999, -34000000,
  1e12, 9.99e15, 1e16, 9.99e19,
];
const UNITS = ['元', '万元', '亿元'];

// 每张图各自用自己的预算: 金额图看 formatAxisAmount, 利润率图看 formatAxisPercent
for (const c of charts) {
  const budgetPx = c.left + c.width - 7;
  const maxChars = Math.floor(budgetPx / CHAR_PX);
  ok(
    budgetPx > 0,
    `${c.fmt} 图: 刻度右边界 ${budgetPx}px (left=${c.left} + width=${c.width} - 7)`,
    budgetPx,
  );
  let worst = { len: 0, text: '', value: 0, unit: '' };
  if (c.fmt === 'Amount') {
    for (const unit of UNITS) {
      for (const v of TICKS) {
        const t = formatAxisAmount(v, unit);
        if (t.length > worst.len) worst = { len: t.length, text: t, value: v, unit };
        if (t.length > maxChars) {
          ok(false, `${c.fmt} 图刻度太长会被裁: ${unit} ${v} → "${t}" (${t.length} > ${maxChars})`);
        }
      }
    }
  } else {
    for (const v of [0, 0.125, 0.25, 0.375, 0.5, 0.463, -0.238]) {
      const t = formatAxisPercent(v);
      if (t.length > worst.len) worst = { len: t.length, text: t, value: v, unit: '-' };
      if (t.length > maxChars) {
        ok(false, `${c.fmt} 图刻度太长会被裁: ${v} → "${t}" (${t.length} > ${maxChars})`);
      }
    }
  }
  ok(
    worst.len <= maxChars,
    `${c.fmt} 图最长刻度 ${worst.len} 字符, 预算 ${maxChars} 字符 (${worst.unit} ${worst.value} → "${worst.text}")`,
  );
}

console.log('\n════════════════════════════════');
console.log(`  通过 ${pass} / 失败 ${fail}`);
if (fail) { console.log('  失败项:'); failures.forEach((f) => console.log('   - ' + f)); }
console.log('════════════════════════════════');
process.exit(fail ? 1 : 0);
