// =====================================================
// 支付二维码 · 客户端组件服务端渲染回归 (2026-11-17)
// =====================================================
// 为什么单独测:
//   本机没有 PostgreSQL, 跑不了带库的页面; 而「客户端组件首屏渲染就崩」
//   这类问题(tsc、next build 都查不出来)恰恰是上线后最难排查的那种。
//
//   这次要守的是: **支付页必须真的画出二维码**。
//   之前页面只把 code_url 原文打出来 —— 用户没法扫, 等于收不到钱,
//   而且"看起来有支付入口", 排查起来特别费劲。
//
// 用法: node payment-qr-render.test.cjs <项目根目录> <编译输出目录>
// =====================================================
const path = require('path');
const fs = require('fs');
const Module = require('module');

const ROOT = process.argv[2] || path.resolve(__dirname, '../..');
const OUT = process.argv[3] || path.join(__dirname, 'ui-out');

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request === 'next/link') return path.join(__dirname, 'stub-next-link.cjs');
  if (request === 'next/navigation') return path.join(__dirname, 'stub-next-navigation.cjs');
  if (request === 'next-auth/react') return path.join(__dirname, 'stub-next-auth-react.cjs');
  if (request.startsWith('@/')) {
    return origResolve.call(this, path.join(OUT, request.slice(2)), ...args);
  }
  return origResolve.call(this, request, ...args);
};

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : '')); }
}

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function load(rel) {
  const p = path.join(OUT, rel);
  if (!fs.existsSync(p)) throw new Error('找不到编译产物: ' + p);
  return require(p);
}

console.log('▶ 支付二维码组件');
try {
  const { PaymentQrCode } = load('components/modules/PaymentQrCode.js');

  const codeUrl = 'weixin://wxpay/bizpayurl?pr=abcdefghijklmnopqrstuvwxyz123456';
  const html = renderToStaticMarkup(React.createElement(PaymentQrCode, { text: codeUrl }));

  ok(html.includes('<svg'), '渲染出了 <svg>');
  ok(html.includes('viewBox="0 0 41 41"'), 'viewBox 尺寸正确(33 模块 + 四周 4 模块静区)', html.slice(0, 160));
  ok(html.includes('role="img"'), '有 role="img"(无障碍可读)');
  ok(html.includes('微信支付二维码'), '有中文 aria-label');
  ok(/<path d="M\d+ \d+h1v1h-1z/.test(html), 'path 里是真实的模块方块(不是空 path)');
  const modules = (html.match(/h1v1h-1z/g) || []).length;
  ok(modules > 50, '画出了足够多的模块', '模块数 ' + modules);

  // 静区: 第一个模块不能贴在 (0,0), 必须是 (4,4) 起步
  ok(html.includes('d="M4 4h1v1h-1z'), '四周留了 4 模块静区(很多扫码器没静区识别不了)');

  // 同样的输入 → 同样的输出(确定性)
  const html2 = renderToStaticMarkup(React.createElement(PaymentQrCode, { text: codeUrl }));
  ok(html === html2, '同样输入渲染结果完全一致');

  // 不同输入 → 不同图形
  const html3 = renderToStaticMarkup(
    React.createElement(PaymentQrCode, { text: 'weixin://wxpay/bizpayurl?pr=DIFFERENTPAYLOAD123456' }),
  );
  ok(html3 !== html, '不同支付链接画出的是不同的二维码');

  // 内容过长 → 要给可读提示, 不能白屏
  const longHtml = renderToStaticMarkup(
    React.createElement(PaymentQrCode, { text: 'x'.repeat(400) }),
  );
  ok(longHtml.includes('二维码生成失败'), '内容过长时给出可读提示(而不是崩)', longHtml.slice(0, 120));
  ok(longHtml.includes('zqzxfsbd'), '提示里带客服微信(用户有出路)');
} catch (e) {
  ok(false, '支付二维码组件渲染', e && e.message);
}

console.log('');
console.log('▶ 支付按钮组件(有二维码时要能显示订单信息)');
try {
  const { SubscribeButton } = load('components/modules/SubscribeButton.js');
  const html = renderToStaticMarkup(
    React.createElement(SubscribeButton, { amountCents: 300000, planCode: 'ANNUAL_3000', durationDays: 365 }),
  );
  ok(html.includes('立即支付'), '默认按钮文案在');
  ok(html.includes('¥3,000'), '金额显示正确', html.slice(0, 200));
  ok(!html.includes('<svg'), '还没下单时不画二维码(正常)');
} catch (e) {
  ok(false, '支付按钮组件渲染', e && e.message);
}

console.log('');
console.log('════════════════════════════════');
console.log('  通过 ' + pass + ' / 失败 ' + fail);
if (failures.length) console.log('  失败项: ' + failures.join('; '));
console.log('════════════════════════════════');
process.exit(fail === 0 ? 0 : 1);
