#!/usr/bin/env node
// =====================================================
// 微信支付「公钥模式」守卫 (2026-12-12 · 第四十六版)
// =====================================================
// 为什么要有这个守卫:
//   本商户号 1005562681 走的是**微信支付公钥**验签模式(商户平台「当前验证模式: 公钥」),
//   验签材料是一份 SPKI 裸公钥(`BEGIN PUBLIC KEY`), 不是 X.509 平台证书。
//   而旧代码里筛选验签材料的那一行只认 `BEGIN CERTIFICATE` →
//     公钥放上去被**直接丢掉** → 验签列表为空 → 回调一律 401 →
//     **用户付了钱, 订阅永远不开通**。
//
//   ⚠⚠ 更糟的是: 旧测试**全绿是假象** ——
//     tests/unit/wechat-notify.test.cjs 里那把「模拟平台证书」的密钥, 生成方式就是
//     SPKI 裸公钥, 但它**绕过了**筛选函数, 直接把 PEM 塞进 evaluateNotify。
//     全仓库扫: 筛选那几行**零测试覆盖**。
//     → 所以「测试全绿」根本证明不了「公钥模式能跑」。
//   这个守卫就是为了把那几行**真正接上**, 并且用反证证明它有牙齿。
//
// 守什么:
//   ① 接线守卫: 公钥 PEM 放进 certs/ → 真实的 loadVerifyMaterials() 必须收进来
//      (直接覆盖真实筛选函数, 不再只测下游纯函数)
//   ② 能力判定: 只有公钥时 verifyMaterialPresent() 必须为 true
//      (否则 readPaymentCapability() 永远 not_ready → 通道永远开不了)
//   ③ 回调判定: 公钥模式下签名能验过; 没有材料必须拒; 换一把公钥必须拒
//   ④ 兜底脚本: 对账任务的 channelReady() 在只有公钥时必须为 true
//      (否则通道配好了兜底却一直「安静跳过」→ 回调一丢就永远不开通)
//   ⑤ 序列号提示: 公钥模式下**不许**再报「平台证书可能已轮换」的误导提示
//      (裸公钥没有序列号, 那是公钥模式的正常形态)
//   ⑥ 反证组: 把筛选条件改回只认证书 / 把公钥分支删掉 → 守卫必须报红
//
// 用法: node tests/unit/wechat-public-key-mode.test.cjs [项目根目录]
// =====================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = (() => {
  for (const c of [process.argv[2], path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return c;
  }
  return path.join(__dirname, '..', '..');
})();
// ⚠ 编译产物必须放在**仓库里**(node_modules/.cache/…) —— 系统临时目录没有 node_modules。
const WORK = path.join(ROOT, 'node_modules', '.cache', 'zq-wechat-pubkey-' + process.pid);
// ⚠ 变异副本的**源码**必须放在 node_modules **之外** ——
//   TypeScript 不会给「处在 node_modules 目录下、且是被 import 进来的文件」产出 .js,
//   放进去会导致编译「成功」但产物缺失 → 反证变成假失败。
const STAGE_BASE = path.join(ROOT, '..', '_work', 'zq-wechat-pubkey-stage-' + process.pid);
const TSC = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');

let passed = 0;
let failed = 0;
const failures = [];
function ok(name, extra) {
  passed++;
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
function bad(name, detail) {
  failed++;
  failures.push(name);
  console.log('  ✗ ' + name + (detail ? ' — ' + detail : ''));
}
function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

/**
 * 编译入口文件到 out 目录(**忽略类型错误**, 只关心产物是否完整)
 *
 * ⚠ 根目录(rootDir)必须是**源码根**: 变异副本的根是它的 stage 目录。
 * ⚠ 产物路径落在 <out>/src/... 下, 与仓库布局一致。
 */
function compile(rootDir, tag, entries) {
  const out = path.join(WORK, tag);
  fs.mkdirSync(out, { recursive: true });
  const cfgPath = path.join(WORK, tag + '.tsconfig.json');
  const sl = (p) => p.split(path.sep).join('/');
  fs.writeFileSync(
    cfgPath,
    JSON.stringify(
      {
        compilerOptions: {
          outDir: out,
          rootDir,
          module: 'commonjs',
          target: 'es2022',
          lib: ['dom', 'dom.iterable', 'esnext'],
          moduleResolution: 'node',
          jsx: 'react-jsx',
          skipLibCheck: true,
          esModuleInterop: true,
          allowJs: true,
          resolveJsonModule: true,
          baseUrl: rootDir,
          paths: { '@/*': ['./src/*'] },
          noEmitOnError: false,
        },
        files: entries.map((e) => sl(path.join(rootDir, e))),
        exclude: [],
      },
      null,
      2,
    ),
    'utf8',
  );
  try {
    execFileSync(process.execPath, [TSC, '-p', cfgPath], { cwd: ROOT, stdio: 'pipe' });
  } catch (e) {
    const probe = path.join(out, 'src', 'lib');
    if (!fs.existsSync(probe)) {
      throw new Error(
        '编译没产出任何产物: ' +
          (e && e.stdout ? e.stdout.toString().slice(0, 400) : String(e)),
      );
    }
  }
  return out;
}

// ============================================================
// 测试素材: 真的造一套「微信支付公钥」
// ============================================================
const PUB_KEY_PEM = (() => {
  const { publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return publicKey;
})();
const PUB_KEY_PEM2 = (() => {
  const { publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return publicKey;
})();

/** 造一个「假 certs 目录」, 内容由调用方指定 */
function makeCertsDir(files) {
  const dir = path.join(WORK, 'certs-' + Math.random().toString(36).slice(2, 8));
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content, 'utf8');
  }
  return dir;
}

/**
 * 判据①: 验签材料能不能被**真实的筛选函数**收进来
 *
 * ⚠ 这一条是整个守卫的核心 —— 以前它零覆盖。
 * @param expect 'public_key' | 'cert' —— 期望收进来的材料形态
 */
function checkWiring(mod, certsDir, expect) {
  const want = expect === 'cert' ? 'BEGIN CERTIFICATE' : 'BEGIN PUBLIC KEY';
  const saved = {
    WECHAT_PAY_PUBLIC_KEY_PATH: process.env.WECHAT_PAY_PUBLIC_KEY_PATH,
    WECHAT_PAY_PLATFORM_CERT_PATH: process.env.WECHAT_PAY_PLATFORM_CERT_PATH,
    WECHAT_PAY_PLATFORM_CERT_DIR: process.env.WECHAT_PAY_PLATFORM_CERT_DIR,
  };
  process.env.WECHAT_PAY_PUBLIC_KEY_PATH = path.join(certsDir, 'wechatpay_public_key.pem');
  process.env.WECHAT_PAY_PLATFORM_CERT_PATH = path.join(certsDir, 'platform_cert.pem');
  process.env.WECHAT_PAY_PLATFORM_CERT_DIR = path.join(certsDir, 'platform_cert');
  try {
    const materials = mod.loadVerifyMaterials();
    return {
      ok: materials.length === 1 && materials[0].includes(want),
      detail:
        'materials=' +
        materials.length +
        ' ' +
        (materials[0] || '').slice(0, 30).replace(/\n/g, ' '),
    };
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/** 判据②: 能力判定(通道能不能开)对公钥必须为 true */
function checkCapability(capMod, certsDir) {
  const saved = {
    WECHAT_PAY_PUBLIC_KEY_PATH: process.env.WECHAT_PAY_PUBLIC_KEY_PATH,
    WECHAT_PAY_PLATFORM_CERT_PATH: process.env.WECHAT_PAY_PLATFORM_CERT_PATH,
    WECHAT_PAY_PLATFORM_CERT_DIR: process.env.WECHAT_PAY_PLATFORM_CERT_DIR,
  };
  process.env.WECHAT_PAY_PUBLIC_KEY_PATH = path.join(certsDir, 'wechatpay_public_key.pem');
  process.env.WECHAT_PAY_PLATFORM_CERT_PATH = path.join(certsDir, 'platform_cert.pem');
  process.env.WECHAT_PAY_PLATFORM_CERT_DIR = path.join(certsDir, 'platform_cert');
  try {
    const paths = capMod.resolveCertPaths();
    const present = capMod.verifyMaterialPresent(paths);
    return { ok: present === true, detail: 'verifyMaterialPresent=' + present };
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/** 判据③: 回调判定(公钥模式下验签过 / 没材料拒 / 换公钥拒) */
function checkNotify(notifyMod) {
  const API_V3_KEY = 'abcdefghijklmnopqrstuvwxyz012345';
  const NOW = 1763300000000;
  const NOW_SEC = String(Math.floor(NOW / 1000));
  const NONCE = 'abcdefghijkl';
  const AAD = 'transaction';
  const payload = {
    out_trade_no: 'ANNUAL_3000_abc123_1763300000000_deadbe',
    transaction_id: '4200001234202611141234567890',
    trade_state: 'SUCCESS',
    amount: { total: 300000, payer_total: 300000 },
    attach: 'user_1:sub_2',
  };
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(API_V3_KEY, 'utf8'), NONCE);
  cipher.setAAD(Buffer.from(AAD, 'utf8'));
  const enc = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const body = JSON.stringify({
    id: 'EV-PUBKEY-0001',
    event_type: 'TRANSACTION.SUCCESS',
    resource_type: 'encrypt-resource',
    resource: {
      original_type: 'transaction',
      algorithm: 'AEAD_AES_256_GCM',
      ciphertext: Buffer.concat([enc, cipher.getAuthTag()]).toString('base64'),
      associated_data: AAD,
      nonce: NONCE,
    },
  });
  const sign = (privateKey) => {
    const s = crypto.createSign('RSA-SHA256');
    s.update(`${NOW_SEC}\n${NONCE}\n${body}\n`);
    return s.sign(privateKey, 'base64');
  };
  const keys = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const other = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const call = (opts) =>
    notifyMod.evaluateNotify({
      headers: {
        signature: opts.signature,
        timestamp: NOW_SEC,
        nonce: NONCE,
        serial: opts.serial || '',
      },
      rawBody: body,
      verifyMaterials: opts.verifyMaterials,
      apiV3Key: API_V3_KEY,
      publicKeyId: opts.publicKeyId || null,
      nowMs: NOW,
    });

  const good = call({
    signature: sign(keys.privateKey),
    verifyMaterials: [keys.publicKey],
  });
  const noMaterial = call({
    signature: sign(keys.privateKey),
    verifyMaterials: [],
  });
  const wrongKey = call({
    signature: sign(other.privateKey),
    verifyMaterials: [keys.publicKey],
  });
  const pubIdMismatch = call({
    signature: sign(keys.privateKey),
    verifyMaterials: [keys.publicKey],
    serial: 'PUB_KEY_ID_0111201142722026111700381957003400',
    publicKeyId: 'PUB_KEY_ID_SOMETHING_ELSE',
  });
  const pubIdMatch = call({
    signature: sign(keys.privateKey),
    verifyMaterials: [keys.publicKey],
    serial: 'PUB_KEY_ID_0111201142722026111700381957003400',
    publicKeyId: 'PUB_KEY_ID_0111201142722026111700381957003400',
  });

  const results = {
    goodOk: good.ok === true && good.kind === 'transaction',
    noMaterialRejected: noMaterial.ok === false && noMaterial.reason === 'bad_signature',
    wrongKeyRejected: wrongKey.ok === false && wrongKey.reason === 'bad_signature',
    // ⚠ 公钥 ID 不匹配**只提示不拒**(验签靠签名本身, 不靠 serial 放行)
    pubIdMismatchOk: pubIdMismatch.ok === true,
    pubIdMismatchHint:
      typeof pubIdMismatch.detail === 'string' && pubIdMismatch.detail.includes('公钥 ID'),
    // ⚠ 公钥模式下**不许**报「平台证书可能已轮换」(裸公钥没有序列号, 那是误导)
    noRotationNote:
      !(String(pubIdMismatch.detail || '') + String(pubIdMatch.detail || '')).includes('轮换'),
    pubIdMatchNoHint: !(String(pubIdMatch.detail || '').includes('公钥 ID')),
  };
  return results;
}

/** 判据④: 对账兜底脚本的 channelReady() 在只有公钥时必须为 true */
function checkReconcileReady() {
  const dir = path.join(WORK, 'recon-' + Math.random().toString(36).slice(2, 8));
  fs.mkdirSync(path.join(dir, 'certs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'certs', 'apiclient_key.pem'), 'dummy-key', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'certs', 'wechatpay_public_key.pem'),
    PUB_KEY_PEM,
    'utf8',
  );
  const savedApp = process.env.APP_DIR;
  const savedEnv = {
    WECHAT_PAY_MCH_ID: process.env.WECHAT_PAY_MCH_ID,
    WECHAT_PAY_API_V3_KEY: process.env.WECHAT_PAY_API_V3_KEY,
    WECHAT_PAY_CERT_SERIAL: process.env.WECHAT_PAY_CERT_SERIAL,
    WECHAT_MP_APP_ID: process.env.WECHAT_MP_APP_ID,
  };
  process.env.APP_DIR = dir;
  process.env.WECHAT_PAY_MCH_ID = '1900000109';
  process.env.WECHAT_PAY_API_V3_KEY = 'a'.repeat(32);
  process.env.WECHAT_PAY_CERT_SERIAL = 'A'.repeat(40);
  process.env.WECHAT_MP_APP_ID = 'wx1234567890abcdef';
  try {
    // ⚠ APP_DIR 必须在 require **之前**设好: 模块级常量 CERTS_DIR 是加载时算的
    const recon = require(path.join(ROOT, 'scripts', 'payment-reconcile.cjs'));
    return { ok: recon.channelReady() === true, detail: 'channelReady=' + recon.channelReady() };
  } finally {
    if (savedApp === undefined) delete process.env.APP_DIR;
    else process.env.APP_DIR = savedApp;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

// ============================================================
// 主流程
// ============================================================
console.log('▶ 1 编译: 编译真实的 src/lib/wechat-pay.ts 与相关模块');

const ENTRIES = ['src/lib/wechat-pay.ts', 'src/lib/payment-capability.ts'];
let outDir = null;
let wechatPay = null;
let capMod = null;
let notifyMod = null;
try {
  outDir = compile(ROOT, 'out', ENTRIES);
  wechatPay = require(path.join(outDir, 'src', 'lib', 'wechat-pay.js'));
  capMod = require(path.join(outDir, 'src', 'lib', 'payment-capability.js'));
  notifyMod = require(path.join(outDir, 'src', 'lib', 'wechat-notify.js'));
  ok('编译并载入真实模块');
} catch (e) {
  bad('编译/载入失败', (e && e.message ? e.message : String(e)).slice(0, 500));
}

if (!wechatPay) {
  rmrf(WORK);
  rmrf(STAGE_BASE);
  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${passed} / 失败 ${failed}`);
  console.log('════════════════════════════════');
  process.exit(1);
}

console.log('');
console.log('▶ 2 接线守卫: 公钥 PEM 必须能被真实的筛选函数收进来');

const pubOnlyDir = makeCertsDir({ 'wechatpay_public_key.pem': PUB_KEY_PEM });
{
  const r = checkWiring(wechatPay, pubOnlyDir, 'public_key');
  if (r.ok) ok('只放微信支付公钥 → loadVerifyMaterials() 收到了 1 份', r.detail);
  else bad('公钥没有被收进来(这正是旧代码的毛病: 只认 BEGIN CERTIFICATE)', r.detail);
}

{
  // 反向: 只有平台证书时也要收得到(别把老模式改坏了)
  const certOnlyDir = makeCertsDir({
    'platform_cert.pem': '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n',
  });
  const r = checkWiring(wechatPay, certOnlyDir, 'cert');
  if (r.ok) ok('只放平台证书 → 也能收到(老模式没被改坏)', r.detail);
  else bad('平台证书模式被改坏了', r.detail);
}

{
  // 垃圾文件必须被忽略(不能把任意文件当验签材料)
  const junkDir = makeCertsDir({
    'wechatpay_public_key.pem': '这不是 PEM, 是一段文字\n',
  });
  const r = checkWiring(wechatPay, junkDir, 'public_key');
  if (!r.ok) ok('垃圾文件不会被当成验签材料', r.detail);
  else bad('垃圾文件被当成了验签材料', r.detail);
}

console.log('');
console.log('▶ 3 能力判定: 只有公钥时通道必须能判为就绪');
{
  const r = checkCapability(capMod, pubOnlyDir);
  if (r.ok) ok('只有公钥 → verifyMaterialPresent() = true', r.detail);
  else bad('只有公钥时判成「缺验签材料」→ 通道永远开不了', r.detail);
}

console.log('');
console.log('▶ 4 回调判定: 公钥模式下验签行为');
{
  const r = checkNotify(notifyMod);
  if (r.goodOk) ok('公钥验签: 合法回调通过');
  else bad('公钥验签: 合法回调被拒');
  if (r.noMaterialRejected) ok('没有验签材料 → 拒(失败即拒)');
  else bad('没有验签材料却放行了');
  if (r.wrongKeyRejected) ok('换一把公钥签名 → 拒');
  else bad('换一把公钥的签名竟然通过了');
  if (r.pubIdMismatchOk) ok('公钥 ID 对不上 → 仍然放行(验签靠签名本身)');
  else bad('公钥 ID 对不上就被拒了 —— 那是靠 serial 放行, 方向错了');
  if (r.pubIdMismatchHint) ok('公钥 ID 对不上 → 有明确提示');
  else bad('公钥 ID 对不上没有提示');
  if (r.noRotationNote) ok('公钥模式不报「平台证书可能已轮换」的误导提示');
  else bad('公钥模式还在报「证书轮换」—— 裸公钥没有序列号, 那是误导');
  if (r.pubIdMatchNoHint) ok('公钥 ID 对得上 → 不多嘴提示');
  else bad('公钥 ID 对得上还在提示');
}

console.log('');
console.log('▶ 5 对账兜底: 只有公钥时 channelReady() 必须为 true');
{
  const r = checkReconcileReady();
  if (r.ok) ok('对账脚本认公钥模式', r.detail);
  else bad('对账脚本在公钥模式下会说「通道未就绪, 跳过」→ 兜底静默失效', r.detail);
}

console.log('');
console.log('▶ 6 反证组(改坏 → 必须报红)');

/**
 * 把某个源文件改坏 → 重新编译 → 真跑判据 → 看判据是否报红
 *
 * ⚠ 编译失败**不算**反证成立 —— 那只证明「变异把代码改坏了」。
 * ⚠⚠ tag 必须**每次都不一样**, 而且**必须把 require 缓存清掉**:
 *   之前的坑: 反证名是中文, 被清洗成下划线后**三个反证撞成了同一个 tag**
 *   → 第二个反证 require 到的是第一个反证的**缓存模块**(没变异的那份)
 *   → 判据读到的还是正常代码 → 报「没被抓住」。
 *   这就是「恒绿守卫」的典型来源: 守卫看着在跑, 其实读的是旧模块。
 */
let ceSeq = 0;
async function counterExample(label, relPath, mutate, run) {
  ceSeq += 1;
  const tag = 'ce' + ceSeq;
  const stageDir = path.join(STAGE_BASE, tag + '-' + label.replace(/[^\w-]/g, '_'));
  rmrf(stageDir);
  const stageRoot = stageDir;
  fs.cpSync(path.join(ROOT, 'src'), path.join(stageRoot, 'src'), { recursive: true });

  const target = path.join(stageRoot, relPath);
  const before = fs.readFileSync(target, 'utf8');
  const after = mutate(before);
  if (after === before) {
    bad('反证「' + label + '」: 变异没生效(源码与预期不符, 守卫可能已失效)');
    return;
  }
  fs.writeFileSync(target, after, 'utf8');

  try {
    const ceOut = compile(stageRoot, 'ceout-' + tag, ENTRIES);
    // ⚠ 显式清掉这一批产物的 require 缓存(万一 tag 撞了也不会读到旧的)
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(path.join(ceOut, 'src'))) delete require.cache[key];
    }
    const cePay = require(path.join(ceOut, 'src', 'lib', 'wechat-pay.js'));
    const ceCap = require(path.join(ceOut, 'src', 'lib', 'payment-capability.js'));
    const ceNotify = require(path.join(ceOut, 'src', 'lib', 'wechat-notify.js'));
    const r = run({ wechatPay: cePay, capMod: ceCap, notifyMod: ceNotify });
    if (r.caught) ok('反证「' + label + '」被抓住(判据真的报红)', r.detail);
    else bad('反证「' + label + '」**没被抓住** —— 守卫是恒绿的, 等于没有守卫', r.detail);
  } catch (e) {
    bad(
      '反证「' + label + '」无效: 变异副本编译/运行失败(不是判据报红)',
      (e && e.message ? e.message : String(e)).slice(0, 300),
    );
  }
}

(async () => {
  // 反证 ①: 把筛选条件改回「只认平台证书」→ 公钥必须收不进来 → 守卫报红
  await counterExample(
    '筛选条件改回只认证书',
    'src/lib/wechat-pay.ts',
    (s) => s.replace(/isVerifyMaterialPem\(pem\)/g, "pem.includes('BEGIN CERTIFICATE')"),
    ({ wechatPay: cePay }) => {
      const r = checkWiring(cePay, pubOnlyDir, 'public_key');
      return {
        caught: !r.ok,
        detail: r.ok ? '公钥照样被收进来了(判据失效)' : '公钥被丢掉 → 判据报红',
      };
    },
  );

  // 反证 ②: 把公钥分支从序列号提示里删掉 → 又开始报「证书轮换」→ 守卫报红
  await counterExample(
    '公钥分支被删掉',
    'src/lib/wechat-notify.ts',
    (s) =>
      s.replace(
        /if \(serial\.startsWith\(WECHATPAY_PUBLIC_KEY_ID_PREFIX\)\) \{[\s\S]*?\n    \} else \{/,
        'if (false) {\n      // mutated\n    } else {',
      ),
    ({ notifyMod: ceNotify }) => {
      const r = checkNotify(ceNotify);
      return {
        caught: r.noRotationNote === false || r.pubIdMismatchHint === false,
        detail: '公钥分支没了 → 又报「证书轮换」/ 少了公钥提示',
      };
    },
  );

  // 反证 ③: 能力判定退回只认平台证书 → 通道就绪判据必须报红
  await counterExample(
    '能力判定退回只认证书',
    'src/lib/payment-capability.ts',
    (s) =>
      s.replace(
        /return text\.includes\('BEGIN CERTIFICATE'\) \|\| text\.includes\('BEGIN PUBLIC KEY'\);/,
        "return text.includes('BEGIN CERTIFICATE');",
      ),
    ({ capMod: ceCap }) => {
      const r = checkCapability(ceCap, pubOnlyDir);
      return {
        caught: r.ok === false,
        detail: r.ok ? '公钥仍被判为就绪(判据失效)' : '公钥被判成缺验签材料 → 判据报红',
      };
    },
  );

  // ============================================================
  // 汇总
  // ============================================================
  rmrf(WORK);
  rmrf(STAGE_BASE);
  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
  if (failures.length) {
    console.log('  失败项:');
    failures.forEach((f) => console.log('   - ' + f));
  }
  console.log('════════════════════════════════');
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  rmrf(WORK);
  rmrf(STAGE_BASE);
  bad('守卫自身异常', (e && e.stack ? e.stack : String(e)).slice(0, 800));
  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${passed} / 失败 ${failed}`);
  console.log('════════════════════════════════');
  process.exit(1);
});
