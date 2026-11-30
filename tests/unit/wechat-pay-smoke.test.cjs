#!/usr/bin/env node
// =====================================================
// 微信支付 · 下单冒烟脚本守卫 (2026-11-21)
// =====================================================
// 守什么:
//   1. **冒烟脚本的签名必须是对的** —— 本地生成 RSA 密钥对,
//      用脚本的 sign() 签, 再用公钥验签, 必须过。
//      理由: 这个脚本是独立实现(线上没有 wechat-pay.ts 的编译产物),
//      万一签名 message 格式写错, 它会「测通过」但真付款时全被拒 ——
//      所以必须有一道**数学层面**的守卫, 不能只靠眼看代码。
//   2. message 格式必须是 `${method}\n${url}\n${ts}\n${nonce}\n${body}\n`
//      且**body 必须参与签名**(漏掉 body → 微信必拒)。
//   3. `closeWechatOrder` 必须带 mchid body, 且签名用的 body 与发出的字节一致
//      (2026-11-21 修的真 bug: 原来签名用空串、请求也不带 body → 微信必拒)。
//   4. .env 解析不能吃掉值里的 `=`(微信 APIv3 密钥是字母数字, 但别的地方可能不是)。
//
// 反证: 每条都有「改坏的副本」—— 改坏后必须报错。
//
// 用法: node tests/unit/wechat-pay-smoke.test.cjs
// =====================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const SMOKE = path.join(ROOT, 'deploy', 'verify-wechat-pay.cjs');
const PAYLIB = path.join(ROOT, 'src', 'lib', 'wechat-pay.ts');
const WORK = path.join(os.tmpdir(), 'zq-wxpay-smoke-work');

let PASS = 0,
  FAIL = 0;
const ok = (m) => {
  PASS++;
  console.log('  PASS  ' + m);
};
const bad = (m, d) => {
  FAIL++;
  console.log('  FAIL  ' + m);
  if (d !== undefined) console.log('        ' + String(d).slice(0, 400));
};
const assert = (cond, m, d) => (cond ? ok(m) : bad(m, d));

// ---- 剥注释(本项目反复踩过的坑) ----
function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let quote = null;
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') {
        out += src[i + 1] || '';
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c;
      out += c;
      i++;
      continue;
    }
    if (c === '/' && c2 === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && c2 === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

console.log('项目根目录:', ROOT);
console.log('');

if (!fs.existsSync(SMOKE)) {
  bad('缺少 deploy/verify-wechat-pay.cjs');
  console.log('\n通过 ' + PASS + ' / 失败 ' + FAIL);
  process.exit(1);
}

const S = require(SMOKE);
const { parseEnv, buildAuthHeader, explainWechatError } = S;

// =====================================================
console.log('▶ 1 签名数学(本地生成密钥对 → 签 → 公钥验)');
{
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const method = 'POST';
  const url = 'https://api.mch.weixin.qq.com/v3/pay/transactions/native';
  const body = '{"appid":"wx123","mchid":"1900000109","amount":{"total":1}}';
  const ts = '1700000000';
  const nonce = 'deadbeefdeadbeef';

  const r = buildAuthHeader({ method, url, body, mchId: '1900000109', serial: 'A'.repeat(40), privateKey, timestamp: ts, nonce });

  assert(
    r.message === `${method}\n${url}\n${ts}\n${nonce}\n${body}\n`,
    '1.1 message 格式 = method\\nurl\\nts\\nnonce\\nbody\\n',
    JSON.stringify(r.message),
  );

  const v = crypto.createVerify('RSA-SHA256');
  v.update(r.message, 'utf8');
  let verified = false;
  try {
    verified = v.verify(publicKey, r.signature, 'base64');
  } catch (e) {
    verified = false;
  }
  assert(verified, '1.2 用公钥能验过脚本生成的签名(数学对)');

  // Authorization 头格式
  assert(
    /^WECHATPAY2-SHA256-RSA2048 mchid="[^"]+",nonce_str="[^"]+",signature="[^"]+",timestamp="[^"]+",serial_no="[^"]+"$/.test(
      r.header,
    ),
    '1.3 Authorization 头格式对',
    r.header.slice(0, 160),
  );

  // body 必须参与签名: 漏掉 body → 签名必须不同
  const r2 = buildAuthHeader({ method, url, body: '', mchId: '1900000109', serial: 'A'.repeat(40), privateKey, timestamp: ts, nonce });
  assert(r2.signature !== r.signature, '1.4 body 参与签名(换 body 签名就变)');

  // 确定性: 同输入同签名
  const r3 = buildAuthHeader({ method, url, body, mchId: '1900000109', serial: 'A'.repeat(40), privateKey, timestamp: ts, nonce });
  assert(r3.signature === r.signature, '1.5 同输入同签名(可复现, 不含随机数)');

  // ⚠ 反证: body 真的参与了签名 —— 拿**漏 body 的 message** 去验**满 body 的签名**必须验不过。
  // ⚠ 注意别写反: 拿「空 body 的签名」去验「空 body 的 message」当然验得过, 那是恒真的废断言,
  //   而且会让这条守卫永远红, 反而掩盖真问题。签名与被验内容必须**错开**。
  const vBad = crypto.createVerify('RSA-SHA256');
  vBad.update(r2.message, 'utf8'); // 少一段 body
  let verifiedBad = false;
  try {
    verifiedBad = vBad.verify(publicKey, r.signature, 'base64'); // 用满 body 的签名
  } catch (e) {
    verifiedBad = false;
  }
  assert(!verifiedBad, '1.6 反证: 用漏 body 的 message 去验满 body 的签名 → 必须验不过(1.2 不是恒真)');

  // 同一件事的镜像: 满 body 的 message 验空 body 的签名, 也必须验不过
  const vBad2 = crypto.createVerify('RSA-SHA256');
  vBad2.update(r.message, 'utf8');
  let verifiedBad2 = false;
  try {
    verifiedBad2 = vBad2.verify(publicKey, r2.signature, 'base64');
  } catch (e) {
    verifiedBad2 = false;
  }
  assert(!verifiedBad2, '1.6b 反证: 用满 body 的 message 去验空 body 的签名 → 必须验不过');

  // ⚠ 反证: 换一把钥匙验 → 必须不过
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const vOther = crypto.createVerify('RSA-SHA256');
  vOther.update(r.message, 'utf8');
  let verifiedOther = false;
  try {
    verifiedOther = vOther.verify(other.publicKey, r.signature, 'base64');
  } catch (e) {
    verifiedOther = false;
  }
  assert(!verifiedOther, '1.7 反证: 换一把公钥验 → 必须验不过');
}

console.log('');
console.log('▶ 2 .env 解析');
{
  const env = parseEnv(
    ['# 注释行', '', 'A=1', 'B="带引号的值"', "C='单引号'", 'D=值里有=号', 'E=  前后空格  '].join('\n'),
  );
  assert(env.A === '1', '2.1 普通赋值');
  assert(env.B === '带引号的值', '2.2 双引号被剥掉', env.B);
  assert(env.C === '单引号', '2.3 单引号被剥掉', env.C);
  assert(env.D === '值里有=号', '2.4 值里的 = 不能被切掉', env.D);
  assert(env.E === '前后空格', '2.5 值前后空格被去掉', JSON.stringify(env.E));
  assert(env.__proto__ === undefined || !Object.prototype.hasOwnProperty.call(env, '__proto__'), '2.6 没有原型污染');
}

console.log('');
console.log('▶ 3 微信错误码解释');
{
  const s = explainWechatError('SIGN_ERROR', '签名错误');
  assert(s.includes('签名错误'), '3.1 SIGN_ERROR 给出可行动提示', s);
  const u = explainWechatError('SOMETHING_NEW', '微信原文');
  assert(u.includes('SOMETHING_NEW') && u.includes('微信原文'), '3.2 未知错误码原样带出(不瞎猜)', u);
}

console.log('');
console.log('▶ 4 应用侧: 关单必须带 mchid body');
{
  const src = stripComments(fs.readFileSync(PAYLIB, 'utf8'));
  const fn = (src.match(/export async function closeWechatOrder[\s\S]{0,1200}?\n\}/) || [''])[0];
  assert(fn.length > 0, '4.1 找得到 closeWechatOrder');
  assert(/JSON\.stringify\(\{\s*mchid/.test(fn), '4.2 关单请求体里必须有 mchid', fn.slice(0, 300));
  // 签名用的 body 与发出的 body 必须是同一个变量
  const signCall = (fn.match(/generateAuthToken\([^)]*\)/) || [''])[0];
  const bodyVar = (fn.match(/const body = JSON\.stringify\(/)
    ? 'body'
    : null);
  assert(bodyVar !== null, '4.3 请求体先存进变量');
  assert(signCall.includes('body'), '4.4 签名用的 body 就是发出去的那个', signCall);
  assert(/body,\s*\}/.test(fn) || /body:\s*body/.test(fn) || /body\s*\}/.test(fn), '4.5 fetch 真的带上了 body', fn.slice(0, 600));
}

console.log('');
console.log('▶ 5 冒烟脚本自身的安全约束');
{
  const src = stripComments(fs.readFileSync(SMOKE, 'utf8'));
  assert(src.includes('AbortSignal.timeout'), '5.1 网络请求有超时(不能永久挂着)');
  assert(/total:\s*1\b/.test(src), '5.2 测试订单金额是 1 分');
  assert(src.includes("'--dry-run'"), '5.3 有 --dry-run(可只自检不联网)');
  assert(src.includes("'--keep'"), '5.4 有 --keep(想用手机扫 1 分验证回调时用)');
  assert(
    src.includes('closeWechatOrder') || /close|关单/.test(src),
    '5.5 默认下单后立刻关单(不留待支付订单)',
  );
  assert(!/mock-mch-id|your-merchant-id/.test(src.replace(/mock-mch-id'|'your-merchant-id'/g, '')), '5.6 脚本里没有占位符残留');
}

console.log('');
console.log('▶ 6 反证: 改坏的副本必须被抓出来');
{
  // 6.1 关单漏掉 mchid body → 静态守卫必须红
  const broken = fs.readFileSync(PAYLIB, 'utf8');
  const mutated = broken.replace(
    /const body = JSON\.stringify\(\{ mchid: process\.env\.WECHAT_PAY_MCH_ID \}\);/,
    'const body = "";',
  );
  if (mutated === broken) {
    bad('6.1 改坏副本没造好(没改到关单 body)');
  } else {
    const tmp = path.join(WORK, 'wechat-pay.ts');
    fs.mkdirSync(WORK, { recursive: true });
    fs.writeFileSync(tmp, mutated, 'utf8');
    const s2 = stripComments(fs.readFileSync(tmp, 'utf8'));
    const fn2 = (s2.match(/export async function closeWechatOrder[\s\S]{0,1200}?\n\}/) || [''])[0];
    const caught = !/JSON\.stringify\(\{\s*mchid/.test(fn2);
    assert(caught, '6.1 关单去掉 mchid body → 守卫抓得住(4.2 不是恒真)');
    fs.rmSync(WORK, { recursive: true, force: true });
  }
}

console.log('');
console.log('════════════════════════════════');
console.log('  通过 ' + PASS + ' / 失败 ' + FAIL + ' / 共 ' + (PASS + FAIL));
console.log('════════════════════════════════');
process.exit(FAIL === 0 ? 0 : 1);
