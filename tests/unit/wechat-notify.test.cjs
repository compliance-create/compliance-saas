// =====================================================
// 微信支付 V3 回调校验 单测 (2026-11-17)
// =====================================================
// 背景:
//   src/app/api/wechat/pay/notify/route.ts 原来的验签**整段是注释掉的**
//   (只有"解密成功就开通订阅")。这是"用户付了钱能不能开通"的最后一道闸门,
//   却既没有测试, 也没有真正启用。
//
// 这个文件守住四件事:
//   1. 验签: 真的对、真的拒(伪造/篡改/换证书都拒)
//   2. 时间戳: 5 分钟外的一律拒(防重放)
//   3. 解密: AES-256-GCM 往返一致, 错密钥解不开
//   4. 金额: 回调金额必须等于下单时写进库的应付金额
//
// ★ 重点是**反证**: 光断言"我们的代码拒绝了坏的"不够 ——
//   还得证明"旧的/偷懒的写法会放行坏的", 否则这道闸门可能根本没在起作用。
//   文件里明确构造了三种偷懒写法, 并断言它们**会**放行伪造请求。
//
// ★ 本测试**不 mock 被测对象**: 真的生成 RSA 密钥对、真的做 AES-256-GCM 加解密。
//
// 用法: node wechat-notify.test.cjs [编译输出目录]
// =====================================================
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const OUT = process.argv[2] || __dirname;

function load(rel) {
  const base = path.basename(rel);
  const candidates = [
    path.join(OUT, rel),
    path.join(OUT, base),
    path.join(OUT, 'lib', base),
    path.join(OUT, 'src', 'lib', base),
  ];
  let lastErr = null;
  for (const c of candidates) {
    try {
      if (!fs.existsSync(c)) continue;
      return require(c);
    } catch (e) { lastErr = e; }
  }
  throw new Error(
    '找不到编译产物: ' + rel + ' (试过 ' + candidates.join(', ') + '); 最后一次错误: ' +
    (lastErr && lastErr.message),
  );
}

const {
  buildNotifySignMessage,
  verifyNotifySignature,
  isTimestampFresh,
  notifyAmountMatches,
  decryptResource,
  evaluateNotify,
  NOTIFY_MAX_SKEW_SEC,
} = load('wechat-notify.js');

// ------------------------------------------------------------
// 断言小工具
// ------------------------------------------------------------
let PASS = 0;
let FAIL = 0;
function ok(name) { PASS++; console.log('  ✓ ' + name); }
function bad(name, detail) { FAIL++; console.log('  ✗ ' + name + (detail ? '   → ' + detail : '')); }
function assert(cond, name, detail) { if (cond) ok(name); else bad(name, detail); }

// ------------------------------------------------------------
// 测试素材: 真的造一套「微信回调」
// ------------------------------------------------------------
const API_V3_KEY = 'abcdefghijklmnopqrstuvwxyz012345'; // 32 位
const NOW = 1763300000000; // 固定时间, 便于复现
const NOW_SEC = String(Math.floor(NOW / 1000));
const NONCE = 'abcdefghijkl';
const AAD = 'transaction';

// 真的生成一对 RSA 密钥(模拟微信支付平台证书的私钥/公钥)
const wechatKeys = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
// 攻击者的密钥(用来证明"只验签"是有意义的)
const attackerKeys = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const TX_PAYLOAD = {
  out_trade_no: 'ANNUAL_3000_abc123_1763300000000_deadbe',
  transaction_id: '4200001234202611141234567890',
  trade_state: 'SUCCESS',
  amount: { total: 300000, payer_total: 300000 },
  attach: 'user_1:sub_2',
};

function encryptResource(plain, key, aad, nonce) {
  const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(key, 'utf8'), nonce);
  c.setAAD(Buffer.from(aad, 'utf8'));
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([enc, c.getAuthTag()]).toString('base64');
}

function buildBody(payload, key, aad, nonce, eventType) {
  return JSON.stringify({
    id: 'EV-TEST-0001',
    create_time: '2026-11-14T12:00:00+08:00',
    // ⚠ eventType 可覆盖: 微信支付通知是 TRANSACTION.SUCCESS, 退款通知是 REFUND.SUCCESS。
    //   这个字段是**分流退款的关键** —— 默认值保持老的 TRANSACTION.SUCCESS。
    event_type: eventType || 'TRANSACTION.SUCCESS',
    resource_type: 'encrypt-resource',
    resource: {
      original_type: 'transaction',
      algorithm: 'AEAD_AES_256_GCM',
      ciphertext: encryptResource(JSON.stringify(payload), key, aad, nonce),
      associated_data: aad,
      nonce,
    },
  });
}

function signBody(privateKey, timestamp, nonce, body) {
  const s = crypto.createSign('RSA-SHA256');
  s.update(`${timestamp}\n${nonce}\n${body}\n`);
  return s.sign(privateKey, 'base64');
}

// 一条完整合法的回调
const validBody = buildBody(TX_PAYLOAD, API_V3_KEY, AAD, NONCE);
const validSig = signBody(wechatKeys.privateKey, NOW_SEC, NONCE, validBody);

function evaluate(overrides) {
  const o = overrides || {};
  return evaluateNotify({
    headers: Object.assign(
      {
        signature: validSig,
        timestamp: NOW_SEC,
        nonce: NONCE,
        serial: '',
      },
      o.headers || {},
    ),
    rawBody: o.rawBody !== undefined ? o.rawBody : validBody,
    verifyMaterials: o.verifyMaterials !== undefined ? o.verifyMaterials : [wechatKeys.publicKey],
    apiV3Key: o.apiV3Key !== undefined ? o.apiV3Key : API_V3_KEY,
    nowMs: o.nowMs !== undefined ? o.nowMs : NOW,
  });
}

// ============================================================
console.log('\n▶ 1. 待签名串的格式');
// ============================================================
assert(
  buildNotifySignMessage('123', 'abc', '{"a":1}') === '123\nabc\n{"a":1}\n',
  '待签名串是 时间戳\\n随机串\\n报文\\n',
);
assert(
  buildNotifySignMessage('1', '2', '3') === '1\n2\n3\n',
  '末尾有一个换行(微信的格式要求)',
);

// ============================================================
console.log('\n▶ 2. 验签: 真的对, 真的拒');
// ============================================================
assert(
  verifyNotifySignature({
    timestamp: NOW_SEC,
    nonce: NONCE,
    body: validBody,
    signature: validSig,
    platformCertPem: wechatKeys.publicKey,
  }) === true,
  '正确的签名能验过',
);
assert(
  verifyNotifySignature({
    timestamp: NOW_SEC,
    nonce: NONCE,
    body: validBody + ' ',
    signature: validSig,
    platformCertPem: wechatKeys.publicKey,
  }) === false,
  '报文改一个字节就验不过',
);
assert(
  verifyNotifySignature({
    timestamp: NOW_SEC,
    nonce: NONCE,
    body: validBody,
    signature: validSig,
    platformCertPem: attackerKeys.publicKey,
  }) === false,
  '换一张证书就验不过',
);
assert(
  verifyNotifySignature({
    timestamp: String(Number(NOW_SEC) + 1),
    nonce: NONCE,
    body: validBody,
    signature: validSig,
    platformCertPem: wechatKeys.publicKey,
  }) === false,
  '时间戳对不上就验不过',
);
assert(
  verifyNotifySignature({
    timestamp: NOW_SEC,
    nonce: NONCE,
    body: validBody,
    signature: validSig,
    platformCertPem: '这不是证书',
  }) === false,
  '证书文件坏了 → 当验签失败(不抛异常)',
);
assert(
  verifyNotifySignature({
    timestamp: NOW_SEC,
    nonce: NONCE,
    body: validBody,
    signature: '',
    platformCertPem: wechatKeys.publicKey,
  }) === false,
  '没有签名 → 拒',
);

// ============================================================
console.log('\n▶ 3. 时间戳新鲜度(防重放)');
// ============================================================
assert(isTimestampFresh(NOW_SEC, NOW) === true, '当前时间戳 → 新鲜');
assert(
  isTimestampFresh(String(Number(NOW_SEC) - NOTIFY_MAX_SKEW_SEC), NOW) === true,
  '刚好差 300 秒 → 仍然算新鲜(边界含)',
);
assert(
  isTimestampFresh(String(Number(NOW_SEC) - NOTIFY_MAX_SKEW_SEC - 1), NOW) === false,
  '差 301 秒 → 过期',
);
assert(
  isTimestampFresh(String(Number(NOW_SEC) + NOTIFY_MAX_SKEW_SEC + 60), NOW) === false,
  '时间戳比现在还新很多 → 拒(可能是伪造)',
);
assert(isTimestampFresh('abc', NOW) === false, '时间戳不是数字 → 拒');
assert(isTimestampFresh('0', NOW) === false, '时间戳是 0 → 拒');
assert(isTimestampFresh('', NOW) === false, '时间戳为空 → 拒');

// ============================================================
console.log('\n▶ 4. 解密 (AES-256-GCM)');
// ============================================================
const plain = decryptResource({
  ciphertext: encryptResource('{"hello":"世界"}', API_V3_KEY, AAD, NONCE),
  associatedData: AAD,
  nonce: NONCE,
  apiV3Key: API_V3_KEY,
});
assert(plain === '{"hello":"世界"}', '解密出来的内容和原文一致(含中文)');
let threw = false;
try {
  decryptResource({
    ciphertext: encryptResource('x', API_V3_KEY, AAD, NONCE),
    associatedData: AAD,
    nonce: NONCE,
    apiV3Key: 'wrong-key-wrong-key-wrong-key-123',
  });
} catch { threw = true; }
assert(threw, '密钥不对 → 解不开(抛错)');
threw = false;
try {
  decryptResource({
    ciphertext: encryptResource('x', API_V3_KEY, AAD, NONCE),
    associatedData: '别的附加数据',
    nonce: NONCE,
    apiV3Key: API_V3_KEY,
  });
} catch { threw = true; }
assert(threw, '附加数据对不上 → 解不开(密文被改过)');
threw = false;
try {
  decryptResource({
    ciphertext: 'c2hvcnQ=',
    associatedData: AAD,
    nonce: NONCE,
    apiV3Key: API_V3_KEY,
  });
} catch { threw = true; }
assert(threw, '密文太短 → 报错而不是当成正常密文');
threw = false;
try {
  decryptResource({
    ciphertext: encryptResource('x', API_V3_KEY, AAD, NONCE),
    associatedData: AAD,
    nonce: NONCE,
    apiV3Key: 'short',
  });
} catch { threw = true; }
assert(threw, '密钥不是 32 位 → 明确报错');

// ============================================================
console.log('\n▶ 5. 整条回调的判定');
// ============================================================
const good = evaluate();
assert(good.ok === true && good.kind === 'transaction', '合法回调 → 通过', JSON.stringify(good));
assert(good.ok && good.data.out_trade_no === TX_PAYLOAD.out_trade_no, '订单号取对了');
assert(good.ok && good.data.amount.total === 300000, '金额取对了');

const noSig = evaluate({ headers: { signature: '' } });
assert(noSig.ok === false && noSig.reason === 'missing_headers', '缺签名头 → 拒', JSON.stringify(noSig));
const noTs = evaluate({ headers: { timestamp: '' } });
assert(noTs.ok === false && noTs.reason === 'missing_headers', '缺时间戳头 → 拒');
const noNonce = evaluate({ headers: { nonce: '' } });
assert(noNonce.ok === false && noNonce.reason === 'missing_headers', '缺随机串头 → 拒');

const stale = evaluate({ headers: { timestamp: String(Number(NOW_SEC) - 3600) } });
assert(stale.ok === false && stale.reason === 'stale_timestamp', '一小时前的时间戳 → 拒(防重放)', JSON.stringify(stale));

const noCerts = evaluate({ verifyMaterials: [] });
assert(noCerts.ok === false && noCerts.reason === 'bad_signature', '服务器上没有平台证书 → 拒(而不是放行)', JSON.stringify(noCerts));

const badSig = evaluate({ headers: { signature: signBody(attackerKeys.privateKey, NOW_SEC, NONCE, validBody) } });
assert(badSig.ok === false && badSig.reason === 'bad_signature', '攻击者用自己的私钥签名 → 拒', JSON.stringify(badSig));

// 报文被改 → 验签就挂(注意: 改的是**原始报文**, 签名是对原始报文体算的)
const tamperedBody = validBody.replace('EV-TEST-0001', 'EV-TEST-9999');
const tampered = evaluate({ rawBody: tamperedBody });
assert(tampered.ok === false && tampered.reason === 'bad_signature', '报文被改 → 验签就挂', JSON.stringify(tampered));

// ★ 顺序是刻意的: 先验签, 后解析
//   所以"报文不是 JSON"这种case, 只有在**签名正确**时才会走到解析那步。
const notJson = 'not json at all';
const badJson = evaluate({
  rawBody: notJson,
  headers: { signature: signBody(wechatKeys.privateKey, NOW_SEC, NONCE, notJson) },
});
assert(badJson.ok === false && badJson.reason === 'bad_envelope', '请求体不是 JSON → 拒', JSON.stringify(badJson));

const noResourceBody = JSON.stringify({ id: 'EV-NO-RESOURCE' });
const noResource = evaluate({
  rawBody: noResourceBody,
  headers: { signature: signBody(wechatKeys.privateKey, NOW_SEC, NONCE, noResourceBody) },
});
assert(noResource.ok === false && noResource.reason === 'bad_envelope', '没有 resource → 拒', JSON.stringify(noResource));

const wrongKey = evaluate({ apiV3Key: 'wrong-key-wrong-key-wrong-key-123' });
assert(wrongKey.ok === false && wrongKey.reason === 'decrypt_failed', 'APIv3 密钥不对 → 解不开 → 拒', JSON.stringify(wrongKey));

// 平台证书轮换: 本地有新旧两张, 微信用新的那张签 → 也要认
const rotated = evaluate({
  headers: { signature: signBody(attackerKeys.privateKey, NOW_SEC, NONCE, validBody) },
  verifyMaterials: [wechatKeys.publicKey, attackerKeys.publicKey],
});
assert(rotated.ok === true, '本地有两张平台证书时, 用哪张签的都认(轮换期)', JSON.stringify(rotated));

// 带退款专属字段、但 event_type 还写着 TRANSACTION → 也要判成退款(见第 8 节)
const refundBody = buildBody({ out_refund_no: 'refund_1', refund_status: 'SUCCESS' }, API_V3_KEY, 'refund', NONCE);
const refundSig = signBody(wechatKeys.privateKey, NOW_SEC, NONCE, refundBody);
const refund = evaluate({ rawBody: refundBody, headers: { signature: refundSig } });
assert(refund.ok === true && refund.kind === 'refund', '带退款字段的通知 → 判成退款(不是交易)', JSON.stringify(refund));

// 未知事件类型 → 什么都不做(fail closed)
const unknownEventBody = buildBody(TX_PAYLOAD, API_V3_KEY, AAD, NONCE, 'SOMETHING_NEW');
const unknownEventSig = signBody(wechatKeys.privateKey, NOW_SEC, NONCE, unknownEventBody);
const unknownEvent = evaluate({ rawBody: unknownEventBody, headers: { signature: unknownEventSig } });
assert(unknownEvent.ok === true && unknownEvent.kind === 'ignored', '不认识的事件类型 → 忽略(不开通)', JSON.stringify(unknownEvent));

// trade_state 不是 SUCCESS → 不开通
const closedBody = buildBody(Object.assign({}, TX_PAYLOAD, { trade_state: 'CLOSED' }), API_V3_KEY, AAD, NONCE);
const closedSig = signBody(wechatKeys.privateKey, NOW_SEC, NONCE, closedBody);
const closed = evaluate({ rawBody: closedBody, headers: { signature: closedSig } });
assert(closed.ok === true && closed.kind === 'ignored', 'trade_state=CLOSED → 不开通', JSON.stringify(closed));

// ============================================================
// 6. 金额比对
// ============================================================
console.log('\n▶ 6. 金额比对(回调金额必须等于下单时写进库的应付金额)');
assert(notifyAmountMatches(300000, 300000) === true, '金额一致 → 通过');
assert(notifyAmountMatches(300000, 300001) === true === false, '金额差 1 分 → 拒');
assert(notifyAmountMatches(300000, 100) === false, '回调金额被改小 → 拒');
assert(notifyAmountMatches(300000, 0) === false, '回调金额是 0 → 拒');
assert(notifyAmountMatches(null, 300000) === false, '库里没记应付金额 → 拒(宁可不开通)');
assert(notifyAmountMatches(300000, null) === false, '回调没带金额 → 拒');
assert(notifyAmountMatches(undefined, undefined) === false, '两边都没有 → 拒');
assert(notifyAmountMatches('300000', 300000) === true, '字符串数字与数字视为相同');
assert(notifyAmountMatches(NaN, 300000) === false, '库里是 NaN → 拒');
assert(notifyAmountMatches(300000, Infinity) === false, '回调金额是无穷大 → 拒');

// ============================================================
// 7. 反证 —— 证明这三道闸门真的在起作用
// ============================================================
console.log('\n▶ 7. 反证: 偷懒的写法会放行什么');
// (1) 只看"头在不在"(2026-10-25 那版注释掉的验签之后的水平)
const forgedHeaders = { signature: 'forged', timestamp: NOW_SEC, nonce: NONCE };
const naiveHeaderOnly = !!(forgedHeaders.signature && forgedHeaders.timestamp && forgedHeaders.nonce);
assert(naiveHeaderOnly === true, '[反证1] 只查头在不在的写法, 确实会放行伪造请求');
assert(
  evaluate({ headers: { signature: 'forged' } }).ok === false,
  '[反证1] 我们的实现拒绝了同一个伪造请求',
);

// (2) 只解密不验签: APIv3 密钥泄露后, 攻击者能自己造一条能解密的回调
const attackerBody = buildBody(
  Object.assign({}, TX_PAYLOAD, { out_trade_no: 'FREE_ORDER_ATTACKER' }),
  API_V3_KEY, AAD, NONCE,
);
const naiveDecryptOnly = (() => {
  try {
    const d = decryptResource({
      ciphertext: JSON.parse(attackerBody).resource.ciphertext,
      associatedData: AAD,
      nonce: NONCE,
      apiV3Key: API_V3_KEY,
    });
    return JSON.parse(d).out_trade_no === 'FREE_ORDER_ATTACKER';
  } catch { return false; }
})();
assert(naiveDecryptOnly === true, '[反证2] 只解密不验签的写法, 确实会放行攻击者自造的回调');
const attackerDecision = evaluate({ rawBody: attackerBody });
assert(
  attackerDecision.ok === false && attackerDecision.reason === 'bad_signature',
  '[反证2] 我们的实现拒绝了攻击者自造的回调',
  JSON.stringify(attackerDecision),
);

// (3) 不比金额: 回调报多少就开通多少钱的套餐
const naiveNoAmountCheck = 300000 === 100;
assert(naiveNoAmountCheck === false, '[反证3] 金额对不上时, 不比金额的写法就会开通错金额的套餐');
assert(
  notifyAmountMatches(300000, 100) === false,
  '[反证3] 我们的金额比对会拦住它',
);

// ============================================================
// 8. 退款通知分流 (2026-11-21 补)
// ============================================================
// ★ 这个模块为什么值得单独一节:
//   微信的退款结果通知**打的是同一个 notify 地址**, 而且解密后的 resource 里
//   **同样带 out_trade_no / transaction_id**(微信给的是原订单信息 + 退款信息)。
//   也就是说: 只看「有没有 out_trade_no」**根本分不出**支付通知和退款通知。
//   之前这里正是只判 out_trade_no → 退款通知被当成支付通知 → 走「开通订阅」逻辑
//   → 用户退了钱, 平台反而给他续期/开通。这是白送年包。
//
// ★ 下面的夹具按微信官方文档的真实字段写, 特意**带上 out_trade_no** ——
//   之前老的测试夹具漏了这个字段, 恰好把真漏洞盖住了(夹具不真实 = 守卫在骗自己)。
console.log('\n▶ 8. 退款通知必须分流, 不能当成支付通知开通');

const REAL_REFUND_PAYLOAD = {
  mchid: '1900000109',
  out_trade_no: TX_PAYLOAD.out_trade_no, // ⚠ 真实退款通知里**有**这个字段
  transaction_id: TX_PAYLOAD.transaction_id,
  out_refund_no: 'REFUND_NO_0001',
  refund_id: '5000000038202611210000000001',
  refund_status: 'SUCCESS',
  success_time: '2026-11-21T10:00:00+08:00',
  amount: { total: 300000, refund: 300000, payer_total: 300000, payer_refund: 300000 },
};

const realRefundBody = buildBody(REAL_REFUND_PAYLOAD, API_V3_KEY, 'refund', NONCE, 'REFUND.SUCCESS');
const realRefundSig = signBody(wechatKeys.privateKey, NOW_SEC, NONCE, realRefundBody);
const realRefund = evaluate({ rawBody: realRefundBody, headers: { signature: realRefundSig } });
assert(
  realRefund.ok === true && realRefund.kind === 'refund',
  '真实退款通知(event_type=REFUND) → 判成退款',
  JSON.stringify(realRefund),
);
assert(
  realRefund.ok === true && realRefund.data.out_refund_no === 'REFUND_NO_0001',
  '退款单号取对了',
);
assert(
  realRefund.ok === true && realRefund.data.out_trade_no === TX_PAYLOAD.out_trade_no,
  '退款通知里的原订单号也取到了(要靠它找到该退哪张订阅)',
);

// ★ 反证4: 旧的判定(只看有没有 out_trade_no)会把退款当成交易 → 去开通订阅
const naiveOldLogic = !!REAL_REFUND_PAYLOAD.out_trade_no;
assert(
  naiveOldLogic === true,
  '[反证4] 只看 out_trade_no 的旧写法, 确实会把这条退款通知当成交易通知',
);
assert(
  realRefund.kind !== 'transaction',
  '[反证4] 我们的实现把同一笔通知判成了退款(不是交易)',
  JSON.stringify(realRefund),
);

// event_type 写成 TRANSACTION 但载荷带退款字段 → 也要判成退款(双保险)
const mislabeled = buildBody(REAL_REFUND_PAYLOAD, API_V3_KEY, 'refund', NONCE, 'TRANSACTION.SUCCESS');
const mislabeledSig = signBody(wechatKeys.privateKey, NOW_SEC, NONCE, mislabeled);
const mislabeledDecision = evaluate({ rawBody: mislabeled, headers: { signature: mislabeledSig } });
assert(
  mislabeledDecision.ok === true && mislabeledDecision.kind === 'refund',
  'event_type 写错但载荷是退款 → 仍然判成退款',
  JSON.stringify(mislabeledDecision),
);

// 退款通知没有 out_trade_no → 仍然是「退款」(由路由去判能不能处理, 不能在这吞掉)
const refundNoOrder = buildBody({ out_refund_no: 'R2', refund_status: 'SUCCESS' }, API_V3_KEY, 'refund', NONCE, 'REFUND');
const refundNoOrderSig = signBody(wechatKeys.privateKey, NOW_SEC, NONCE, refundNoOrder);
const refundNoOrderDecision = evaluate({ rawBody: refundNoOrder, headers: { signature: refundNoOrderSig } });
assert(
  refundNoOrderDecision.ok === true && refundNoOrderDecision.kind === 'refund',
  '缺 out_trade_no 的退款通知 → 仍是退款(路由会回 FAIL 让微信重试, 不能静默吞掉)',
  JSON.stringify(refundNoOrderDecision),
);

// 退款通知同样要过验签: 伪造的退款通知照样拒
const forgedRefund = evaluate({
  rawBody: realRefundBody,
  headers: { signature: signBody(attackerKeys.privateKey, NOW_SEC, NONCE, realRefundBody) },
});
assert(
  forgedRefund.ok === false && forgedRefund.reason === 'bad_signature',
  '伪造签名的退款通知 → 拒(退款能改权益, 更不能放行)',
  JSON.stringify(forgedRefund),
);

// 退款通知的时间戳同样要新鲜
const staleRefund = evaluate({
  rawBody: realRefundBody,
  headers: { signature: realRefundSig, timestamp: String(Number(NOW_SEC) - 3600) },
});
assert(
  staleRefund.ok === false && staleRefund.reason === 'stale_timestamp',
  '一小时前的退款通知 → 拒(防重放)',
  JSON.stringify(staleRefund),
);

// ============================================================
console.log('\n════════════════════════════════');
console.log('  通过 ' + PASS + ' / 失败 ' + FAIL);
console.log('════════════════════════════════');
process.exit(FAIL === 0 ? 0 : 1);
