// =====================================================
// 安全整改单测 (2026-11-19)
// =====================================================
// 覆盖三条高风险 + 中风险 #4 的核心逻辑:
//   1. PII 脱敏: 身份证/手机/住址/统一社会信用代码**不能**进第三方大模型的提示词
//   2. 量化闸门: 没有专业年包权限就拿不到金额(接口层 + 导出层)
//   3. 文件存储: 用户产物落 storage/ 而不是 public/, 目录穿越被拒
//
// 真跑, 不 mock 被测对象。
// 用法: node security-fixes.test.cjs <ROOT>   (编译产物与本文件同目录)
// =====================================================
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = process.argv[2] || process.cwd();

let PASS = 0;
let FAIL = 0;
const ok = (m) => {
  PASS++;
  console.log('  PASS  ' + m);
};
const bad = (m, d) => {
  FAIL++;
  console.log('  FAIL  ' + m);
  if (d !== undefined) console.log('        ' + String(d));
};
function eq(expected, actual, label) {
  if (expected === actual) ok(`${label}  ${JSON.stringify(actual)}`);
  else bad(label, `期望=${JSON.stringify(expected)} 实际=${JSON.stringify(actual)}`);
}
function truthy(v, label) {
  if (v) ok(label);
  else bad(label);
}
function section(t) {
  console.log('\n=== ' + t + ' ===');
}

(async () => {
  // =====================================================
  // 1. PII 脱敏
  // =====================================================
  const {
    buildMaskedPrompt,
    restoreMaskedValues,
    restoreMaskedValuesDeep,
    scrubFreeText,
    containsLikelyPII,
    piiLabelForKey,
  } = require('./pii-mask.js');

  section('PII 字段识别');
  eq('证件号', piiLabelForKey('plaintiff_id'), 'plaintiff_id → 证件号');
  eq('联系电话', piiLabelForKey('plaintiff_phone'), 'plaintiff_phone → 联系电话');
  eq('住所地', piiLabelForKey('defendant_address'), 'defendant_address → 住所地');
  eq('统一社会信用代码', piiLabelForKey('plaintiff_credit_code'), 'credit_code → 统一社会信用代码');
  eq(null, piiLabelForKey('plaintiff_name'), 'plaintiff_name → 不是 PII(姓名是文书必需)');
  eq(null, piiLabelForKey('claim_amount'), 'claim_amount → 不是 PII(金额是文书必需)');

  section('提示词脱敏: 身份标识绝不能出现在发给大模型的文本里');
  const ID_CARD = '110101199003078888';
  const PHONE = '13812345678';
  const ADDRESS = '天津市和平区拉萨道16号';
  const USCC = '91120115MA0U3XY21K';
  const TEMPLATE =
    '原告 {{plaintiff_name}}, 证件号 {{plaintiff_id}}, 联系电话 {{plaintiff_phone}}, 住所地 {{plaintiff_address}}, ' +
    '统一社会信用代码 {{plaintiff_credit_code}}, 诉讼请求 {{claim_summary}}, 金额 {{claim_amount}} 元';

  const { prompt: maskedPrompt, entries: maskEntries } = buildMaskedPrompt(TEMPLATE, {
    plaintiff_name: '张三',
    plaintiff_id: ID_CARD,
    plaintiff_phone: PHONE,
    plaintiff_address: ADDRESS,
    plaintiff_credit_code: USCC,
    claim_summary: '要求被告支付货款',
    claim_amount: '120000',
  });

  truthy(!maskedPrompt.includes(ID_CARD), '身份证号没进提示词');
  truthy(!maskedPrompt.includes(PHONE), '手机号没进提示词');
  truthy(!maskedPrompt.includes(ADDRESS), '住址没进提示词');
  truthy(!maskedPrompt.includes(USCC), '统一社会信用代码没进提示词');
  truthy(!containsLikelyPII(maskedPrompt), '提示词整体扫描: 不含任何可识别的 PII');
  truthy(maskedPrompt.includes('张三'), '姓名保留(文书必需)');
  truthy(maskedPrompt.includes('120000'), '金额保留(文书必需)');
  truthy(maskedPrompt.includes('【原告证件号】'), '身份证被换成可读占位符');
  truthy(maskEntries.length >= 4, `占位符对照表有 ${maskEntries.length} 条`);

  section('占位符还原: 用户拿到的文书必须完整');
  const llmEcho =
    '原告张三, 证件号【原告证件号】, 联系电话【原告联系电话】, 住所地【原告住所地】, ' +
    '统一社会信用代码【原告统一社会信用代码】。诉讼请求: 支付货款 120000 元。';
  const restored = restoreMaskedValues(llmEcho, maskEntries);
  truthy(restored.text.includes(ID_CARD), '还原后有身份证号');
  truthy(restored.text.includes(PHONE), '还原后有手机号');
  truthy(restored.text.includes(ADDRESS), '还原后有住址');
  truthy(restored.text.includes(USCC), '还原后有统一社会信用代码');
  eq(0, restored.unrestored.length, '没有还原失败的占位符');

  section('还原失败要能看见(不能悄悄丢)');
  const missing = restoreMaskedValues('这里没有占位符', maskEntries);
  eq(4, missing.unrestored.length, '4 个占位符未还原被如实报告');
  truthy(missing.unrestored.includes('【原告证件号】'), '未还原清单含身份证占位符');

  section('自由文本脱敏: 案情描述里夹带的号码');
  const free = scrubFreeText(
    `我于2023年3月与对方签订合同, 我的身份证是${ID_CARD}, 对方电话${PHONE}, 邮箱 a.b@example.com, 卡号 6222021234567890123。`,
  );
  truthy(!free.masked.includes(ID_CARD), '自由文本: 身份证号被脱敏');
  truthy(!free.masked.includes(PHONE), '自由文本: 手机号被脱敏');
  truthy(!free.masked.includes('a.b@example.com'), '自由文本: 邮箱被脱敏');
  truthy(!free.masked.includes('6222021234567890123'), '自由文本: 银行卡号被脱敏');
  truthy(free.entries.length >= 4, `自由文本产生 ${free.entries.length} 个占位符`);
  const restoredFree = restoreMaskedValues(free.masked, free.entries);
  truthy(restoredFree.text.includes(ID_CARD), '自由文本还原后身份证号回来了');

  section('递归还原(案件分析结果是嵌套对象)');
  const deep = restoreMaskedValuesDeep(
    {
      overview: '原告身份证号【证件号1】',
      similarCases: [{ summary: '手机【手机号1】' }],
      strategy: { warnings: ['无'] },
    },
    free.entries,
  );
  truthy(deep.overview.includes(ID_CARD), '嵌套对象里的身份证号还原成功');
  truthy(deep.similarCases[0].summary.includes(PHONE), '嵌套数组里的手机号还原成功');

  section('containsLikelyPII 必须稳定(全局正则 lastIndex 会让 .test() 隔次返回 false)');
  const probe = `我的号是${ID_CARD}`;
  eq(true, containsLikelyPII(probe), '第 1 次调用命中');
  eq(true, containsLikelyPII(probe), '第 2 次调用仍然命中(不是隔次 false)');
  eq(true, containsLikelyPII(probe), '第 3 次调用仍然命中');
  eq(false, containsLikelyPII('这是干净的文本'), '干净文本不误报');

  // =====================================================
  // 2. 量化闸门
  // =====================================================
  const {
    redactReportQuantification,
    buildExportTotals,
    buildSummaryBullets,
    redactSummaryJson,
  } = require('./quantification-gate.js');

  section('量化闸门: 没有专业年包权限就拿不到金额');
  const fakeReport = {
    id: 'r1',
    totalImpactCents: 12345678,
    revenueImpactPct: 0.1234,
    profitImpactPct: 0.5678,
    highRiskCount: 3,
    midRiskCount: 8,
    lowRiskCount: 8,
    summaryJson: JSON.stringify({
      summary: {
        totalImpactCents: 12345678,
        revenueImpactPct: 0.1234,
        profitImpactPct: 0.5678,
        highRiskCount: 3,
        breakdown: [
          { impactKey: 'x', riskLevel: 'HIGH', result: { impactCents: 999, narrative: '约 ¥99' } },
        ],
      },
      aiAdvice: '建议立刻整改, 预计损失 ¥123,456.78',
      aiAdviceQuantified: true,
    }),
    run: {
      answers: [
        { id: 'a1', impactCents: 999, impactNarrative: '约 ¥9.99' },
        { id: 'a2', impactCents: null, impactNarrative: null },
      ],
    },
  };

  const redacted = redactReportQuantification(fakeReport, false);
  eq(null, redacted.totalImpactCents, '顶层 totalImpactCents 被清空');
  eq(null, redacted.revenueImpactPct, '顶层 revenueImpactPct 被清空');
  eq(null, redacted.profitImpactPct, '顶层 profitImpactPct 被清空');
  eq(null, redacted.run.answers[0].impactCents, '逐项 impactCents 被清空');
  eq(null, redacted.run.answers[0].impactNarrative, '逐项 impactNarrative(带金额)被清空');
  truthy(!redacted.summaryJson.includes('12345678'), 'summaryJson 里没有金额');
  truthy(!redacted.summaryJson.includes('¥99'), 'summaryJson breakdown 里没有金额');
  // 注意: 不能用 includes('aiAdvice') 判断 —— 键名 aiAdviceQuantified 本身含这串字符
  truthy(!redacted.summaryJson.includes('建议立刻整改'), '带金额的 AI 建议正文被移除');
  truthy(!redacted.summaryJson.includes('¥123,456.78'), 'AI 建议里的金额被移除');
  truthy(redacted.summaryJson.includes('aiAdviceQuantified'), '量化标记保留(便于后续判断是否需要重新生成)');
  truthy(redacted.summaryJson.includes('highRiskCount'), '风险数量仍然保留(合规体检的基本盘)');

  const kept = redactReportQuantification(fakeReport, true);
  eq(12345678, kept.totalImpactCents, '有权限时金额原样返回');
  eq(999, kept.run.answers[0].impactCents, '有权限时逐项金额原样返回');
  truthy(kept.summaryJson.includes('aiAdvice'), '有权限时 AI 建议保留');

  section('导出的 totals / bullets 也不能漏金额');
  const totals = buildExportTotals(fakeReport, false);
  eq(null, totals.totalImpactCents, '导出 totals 金额为 null');
  eq(false, totals.quantified, '导出 totals 标记为未量化');
  eq(3, totals.high, '导出 totals 风险数量保留');

  const bullets = buildSummaryBullets(fakeReport, false);
  truthy(!bullets.join('\n').includes('¥'), '导出 bullets 里没有金额');
  truthy(bullets.join('\n').includes('3 项高风险'), '导出 bullets 保留风险数量');

  const bulletsOk = buildSummaryBullets(fakeReport, true);
  truthy(bulletsOk.join('\n').includes('¥'), '有权限时导出 bullets 带金额');

  section('summaryJson 脱敏');
  const rj = JSON.parse(redactSummaryJson(fakeReport.summaryJson));
  eq(null, rj.summary.totalImpactCents, 'summary.totalImpactCents 被清空');
  eq(null, rj.summary.breakdown[0].result.impactCents, 'breakdown 里的金额被清空');
  eq(3, rj.summary.highRiskCount, 'highRiskCount 保留');

  // =====================================================
  // 3. 文件存储
  // =====================================================
  section('文件存储: 用户产物不落 public/');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zq-store-'));
  const origCwd = process.cwd();
  process.chdir(tmpRoot);
  // 必须在 chdir 之后 require —— STORAGE_ROOT 在模块加载时按 cwd 算
  const store = require('./file-storage.js');
  eq(path.join(tmpRoot, 'storage'), store.STORAGE_ROOT, '存储根目录是 <cwd>/storage(不在 public/ 里)');

  const storageKey = await store.saveStoredFile(
    'reports',
    'user-abc123',
    'labour_summary_r1_1700000000.pdf',
    Buffer.from('PDF-CONTENT'),
  );
  truthy(storageKey.startsWith('reports/user-abc123/'), 'storageKey 形如 kind/userId/file');
  truthy(
    fs.existsSync(
      path.join(tmpRoot, 'storage', 'reports', 'user-abc123', 'labour_summary_r1_1700000000.pdf'),
    ),
    '文件真的写到 storage/reports/<userId>/ 下',
  );
  truthy(!fs.existsSync(path.join(tmpRoot, 'public')), 'public/ 下没有产生任何文件');

  section('目录穿越必须被拒');
  const traversals = [
    '../../etc/passwd',
    'reports/user-abc123/../../../../etc/passwd',
    'reports/../../root/.ssh/id_rsa',
    'reports/user-abc123/..%2f..%2fetc%2fpasswd',
    '/etc/passwd',
    'reports/user-abc123/sub/file.pdf',
  ];
  let blocked = 0;
  for (const t of traversals) {
    try {
      store.resolveStoragePath(t);
    } catch {
      blocked++;
    }
  }
  eq(traversals.length, blocked, `${traversals.length} 个穿越尝试全部被拒绝`);

  section('合法 key 能解析');
  const legal = store.resolveStoragePath('reports/user-abc123/file_1.pdf');
  truthy(
    legal.endsWith(path.join('storage', 'reports', 'user-abc123', 'file_1.pdf')),
    '合法 key 解析到 storage 下',
  );

  section('读回与删除');
  const buf = await store.readStoredFile(storageKey);
  eq('PDF-CONTENT', buf.toString(), '能读回刚才写的文件');
  await store.deleteStoredFile(storageKey);
  truthy(
    !fs.existsSync(
      path.join(tmpRoot, 'storage', 'reports', 'user-abc123', 'labour_summary_r1_1700000000.pdf'),
    ),
    '删除生效',
  );

  section('按用户清理(注销账号用)');
  await store.saveStoredFile('reports', 'user-abc123', 'a.pdf', Buffer.from('x'));
  await store.saveStoredFile('legal', 'user-abc123', 'b.docx', Buffer.from('y'));
  const removedReports = await store.deleteUserStoredFiles('reports', 'user-abc123');
  eq(1, removedReports, '删掉了 1 个报告文件');
  const removedLegal = await store.deleteUserStoredFiles('legal', 'user-abc123');
  eq(1, removedLegal, '删掉了 1 个文书文件');

  section('保留期清理: 过期文件删掉, 未过期保留');
  const old = new Date(Date.now() - 40 * 24 * 3600 * 1000);
  await store.saveStoredFile('reports', 'user-old', 'old.pdf', Buffer.from('old'));
  const p = path.join(tmpRoot, 'storage', 'reports', 'user-old', 'old.pdf');
  fs.utimesSync(p, old, old);
  await store.saveStoredFile('reports', 'user-new', 'new.pdf', Buffer.from('new'));
  const purged = await store.purgeExpiredStoredFiles('reports', 30);
  eq(1, purged, '30 天保留期: 删掉 1 个过期文件');
  truthy(!fs.existsSync(p), '过期文件确实没了');
  truthy(
    fs.existsSync(path.join(tmpRoot, 'storage', 'reports', 'user-new', 'new.pdf')),
    '未过期文件保留',
  );

  process.chdir(origCwd);
  fs.rmSync(tmpRoot, { recursive: true, force: true });

  // =====================================================
  // 4. 打包与部署: 用户数据不能进包
  // =====================================================
  section('交付包规则: 用户数据不进包(打包端与指纹端一致)');
  const MZ = fs.readFileSync(path.join(ROOT, 'scripts', 'make-zip.cjs'), 'utf8');
  const FPC = fs.readFileSync(path.join(ROOT, 'scripts', 'pkg-fingerprint.cjs'), 'utf8');
  truthy(/'storage'/.test(MZ), '打包端排除 storage/');
  truthy(/public\/docs/.test(MZ), '打包端排除 public/docs/');
  truthy(/'storage'/.test(FPC), '指纹端排除 storage/');
  truthy(/public\/docs/.test(FPC), '指纹端排除 public/docs/');

  section('指纹端实测: storage/ 与 public/docs/ 里的文件不参与指纹');
  const { fingerprint } = require(path.join(ROOT, 'scripts', 'pkg-fingerprint.cjs'));
  const fpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zq-fp-'));
  fs.writeFileSync(path.join(fpDir, 'a.txt'), 'A');
  fs.mkdirSync(path.join(fpDir, 'storage', 'reports'), { recursive: true });
  fs.writeFileSync(path.join(fpDir, 'storage', 'reports', 'secret.pdf'), 'SECRET');
  fs.mkdirSync(path.join(fpDir, 'public', 'docs', 'generated'), { recursive: true });
  fs.writeFileSync(path.join(fpDir, 'public', 'docs', 'generated', 'report.pdf'), 'REPORT');
  const fp = fingerprint(fpDir);
  eq(1, fp.files, '指纹只算了 1 个文件(storage 与 public/docs 都被排除)');
  fs.rmSync(fpDir, { recursive: true, force: true });

  section('部署脚本: storage/ 必须跨部署保留, 旧报告目录必须清掉');
  const DEPLOY = fs.readFileSync(path.join(ROOT, 'deploy', 'deploy.sh'), 'utf8');
  truthy(/STORAGE_STASH/.test(DEPLOY), '部署脚本暂存了 storage/');
  truthy(/\$APP_DIR\/storage/.test(DEPLOY), '部署脚本把 storage/ 放回新目录');
  truthy(/public\/docs\/generated/.test(DEPLOY), '部署脚本清理了 public/docs/generated/');

  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${PASS} / 失败 ${FAIL}`);
  console.log('════════════════════════════════');
  process.exit(FAIL === 0 ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
