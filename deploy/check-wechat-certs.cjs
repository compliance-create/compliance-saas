#!/usr/bin/env node
// =====================================================
// 微信支付证书自检 (2026-11-17)
// =====================================================
// 为什么要有这个:
//   微信支付的三个证书文件**长得几乎一样**, 而且配错了不会立刻报错 ——
//     - apiclient_key.pem  = 商户私钥 (给请求签名用)
//     - apiclient_cert.pem = 商户证书 (序列号就是 WECHAT_PAY_CERT_SERIAL)
//     - platform_cert.pem  = 微信**平台**证书 (回调验签用)
//   常见的两个低级错:
//     1. 序列号抄错/抄成别的 → 下单请求全被微信拒(400, 签名错误)
//     2. 把商户证书当成平台证书放 → 回调验签**永远**过不了
//        → 用户付了钱, 订阅开不了通, 而且日志上看不出原因
//   所以上线前先在这里把它们验一遍, 别等收不到钱才发现。
//
// 用法:
//   node deploy/check-wechat-certs.cjs <certs目录> [商户证书序列号]
// 输出: 一行 JSON
//   { "ok": true,  "merchantSerial": "...", "platformSerial": "...", "checks": [...] }
//   { "ok": false, "error": "原因", "checks": [...] }
// 退出码: 0 = 全部通过, 1 = 有问题
// =====================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const dir = process.argv[2] || './certs';
const expectSerial = (process.argv[3] || '').replace(/:/g, '').toUpperCase();

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok, detail: detail || '' });
  return !!ok;
}

function readPem(name) {
  const p = path.join(dir, name);
  if (!fs.existsSync(p)) return null;
  return fs.readFileSync(p, 'utf8');
}

function certSerial(pem) {
  try {
    return new crypto.X509Certificate(pem).serialNumber.replace(/:/g, '').toUpperCase();
  } catch {
    return null;
  }
}

// ---- 1. 商户私钥 ----
const keyPem = readPem('apiclient_key.pem');
let keyOk = false;
if (!keyPem) {
  check('商户私钥 apiclient_key.pem 存在', false, '文件不存在');
} else if (!keyPem.includes('PRIVATE KEY')) {
  check('商户私钥 apiclient_key.pem 存在', false, '文件里没有 PRIVATE KEY 段, 可能是证书不是私钥');
} else {
  try {
    const key = crypto.createPrivateKey(keyPem);
    check('商户私钥可被解析', true, key.asymmetricKeyType || '');
    keyOk = true;
  } catch (e) {
    check('商户私钥可被解析', false, e.message);
  }
}

// ---- 2. 商户证书 ----
const mchPem = readPem('apiclient_cert.pem');
let mchSerial = null;
if (!mchPem) {
  check('商户证书 apiclient_cert.pem 存在', false, '文件不存在');
} else if (!mchPem.includes('BEGIN CERTIFICATE')) {
  check('商户证书 apiclient_cert.pem 存在', false, '文件里没有 CERTIFICATE 段');
} else {
  mchSerial = certSerial(mchPem);
  check('商户证书可被解析', !!mchSerial, mchSerial || '解析失败');
}

// ---- 3. 序列号对得上吗 ----
if (expectSerial && mchSerial) {
  check(
    '商户证书序列号与配置一致',
    mchSerial === expectSerial,
    mchSerial === expectSerial
      ? `序列号 ${mchSerial} 对得上`
      : `证书里的序列号是 ${mchSerial}, 但配置写的是 ${expectSerial}`,
  );
} else if (expectSerial) {
  check('商户证书序列号与配置一致', false, '拿不到证书序列号, 无法比对');
} else {
  check('商户证书序列号与配置一致', true, '未提供序列号, 跳过比对');
}

// ---- 4. 验签材料: 平台证书 **或** 微信支付公钥 ----
//
// ⚠ 2026-12-12 第四十六版: 微信支付现在有**两种**验签模式, 必须都支持 ——
//   · 平台证书模式: platform_cert.pem (X.509, BEGIN CERTIFICATE)
//   · 公钥模式:     wechatpay_public_key.pem (SPKI 裸公钥, BEGIN PUBLIC KEY)
//     本商户号 1005562681 走的就是公钥模式(商户平台「当前验证模式: 公钥」)。
//   旧代码只认平台证书 → 公钥放上去会被判成「缺验签材料」→ 通道永远开不了。
const platPem = readPem('platform_cert.pem');
const pubPem = readPem('wechatpay_public_key.pem');
let platSerial = null;
let verifyMode = null;
if (platPem) {
  if (!platPem.includes('BEGIN CERTIFICATE')) {
    check('微信平台证书 platform_cert.pem 存在', false, '文件里没有 CERTIFICATE 段');
  } else {
    platSerial = certSerial(platPem);
    check('微信平台证书可被解析', !!platSerial, platSerial || '解析失败');
    verifyMode = 'platform_cert';
  }
} else if (pubPem) {
  // ---- 公钥模式 ----
  try {
    const key = crypto.createPublicKey(pubPem);
    const bits = key.asymmetricKeyDetails ? key.asymmetricKeyDetails.modulusLength : 0;
    check(
      '微信支付公钥可被解析',
      key.asymmetricKeyType === 'rsa',
      `${key.asymmetricKeyType}${bits ? ' ' + bits + ' 位' : ''}`,
    );
    check(
      '微信支付公钥里没有私钥材料',
      !pubPem.includes('PRIVATE KEY'),
      pubPem.includes('PRIVATE KEY')
        ? '文件里含 PRIVATE KEY —— 私钥不该放在这个位置'
        : 'SPKI 裸公钥 ✓',
    );
    verifyMode = 'wechatpay_public_key';
  } catch (e) {
    check('微信支付公钥可被解析', false, e.message);
  }
} else {
  check(
    '验签材料存在(平台证书或微信支付公钥)',
    false,
    'platform_cert.pem 与 wechatpay_public_key.pem 都没有 —— 回调验签过不了',
  );
}

// ---- 5. 平台证书 ≠ 商户证书 (最容易搞混的一处) ----
// ⚠ 公钥模式**不适用**: 裸公钥没有序列号, 也谈不上「是不是同一张证书」。
if (mchSerial && platSerial) {
  check(
    '平台证书与商户证书不是同一张',
    mchSerial !== platSerial,
    mchSerial === platSerial
      ? '两个文件是同一张证书 —— 平台证书放错了, 回调验签会永远失败'
      : '两张不同的证书, 正确',
  );
}

const ok = checks.every((c) => c.ok);
const out = ok
  ? { ok: true, merchantSerial: mchSerial, platformSerial: platSerial, verifyMode, checks }
  : {
      ok: false,
      error: checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join('; '),
      verifyMode,
      checks,
    };
process.stdout.write(JSON.stringify(out) + '\n');
process.exit(ok ? 0 : 1);
