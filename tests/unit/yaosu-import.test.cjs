/**
 * 要素式诉状 · 上传导入守卫 —— 2026-12-04(第二十七版)
 *
 * ⚠⚠ 为什么这个功能必须有守卫:
 *   「上传客户自己写的诉状 → AI 抽成要素」这条链路里, 出错的后果**不是显示难看**,
 *   而是**客户的法律文书里写错了身份证号、金额或管辖法院**。
 *   而且这类错**没有任何结构检查能发现**: 字段名(key)是对的、金额是数字、
 *   JSON 也能解析 —— 错的是「这个值是从原文里读出来的, 还是模型编的」。
 *   → 所以必须把三条纪律钉成机械检查:
 *     ① **抽不准的就别填** —— 枚举值非法 / 字段不存在 / 日期金额认不出 → 丢弃并报出来;
 *     ② **原件里的身份信息不许出本机** —— 脱敏必须在调用大模型**之前**, 顺序反了就是泄露;
 *     ③ **必填缺口要显式报出来** —— 不能让客户以为"填完了", 实际少了一堆。
 *
 * 判定全部写成**纯函数**(数据进、错误列表出), 反证时**编译后真跑**改坏的源码。
 *
 * 用法: node tests/unit/yaosu-import.test.cjs [项目根目录]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = (() => {
  for (const c of [process.argv[2], path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return c;
  }
  return path.join(__dirname, '..', '..');
})();
const WORK = path.join(os.tmpdir(), 'zq-yaosu-import-' + process.pid);

let passed = 0;
let failed = 0;
function ok(name, extra) {
  passed++;
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
function bad(name, detail) {
  failed++;
  console.log('  ✗ ' + name + (detail ? ' — ' + detail : ''));
}
function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

const REL = {
  lib: 'src/lib/yaosu-import.ts',
  route: 'src/app/api/legal/yaosu/import/route.ts',
  templates: 'src/lib/data/legal-templates.ts',
  limits: 'src/lib/ai-quota-limits.ts',
  legalPage: 'src/app/(dashboard)/dashboard/legal/page.tsx',
  importPage: 'src/app/(dashboard)/dashboard/legal/yaosu/import/page.tsx',
  form: 'src/components/legal/YaosuForm.tsx',
  importForm: 'src/components/legal/YaosuImportForm.tsx',
};

// ============================================================
// 1. 载入(转译真实的 TS 模块并 require)
// ============================================================
console.log('▶ 1 载入: 转译真实的 TS 模块并 require');
rmrf(WORK);
fs.mkdirSync(WORK, { recursive: true });

const TS = require(path.join(ROOT, 'node_modules', 'typescript'));

function loadTs(root, rel) {
  const abs = path.join(root, rel);
  const src = fs.readFileSync(abs, 'utf8');
  const out = TS.transpileModule(src, {
    compilerOptions: { module: TS.ModuleKind.CommonJS, target: TS.ScriptTarget.ES2020 },
  }).outputText;
  const m = { exports: {} };
  const localRequire = (req) => {
    if (req.startsWith('.')) {
      const base = path.resolve(path.dirname(abs), req);
      for (const c of [base + '.ts', path.join(base, 'index.ts')]) {
        if (fs.existsSync(c)) return loadTs(root, path.relative(root, c).split(path.sep).join('/'));
      }
      return {};
    }
    return require(path.join(ROOT, 'node_modules', req));
  };
  new Function('require', 'exports', 'module', out)(localRequire, m.exports, m);
  return m.exports;
}

let Y = null;
let FIELDS = null;
try {
  Y = loadTs(ROOT, REL.lib);
  FIELDS = loadTs(ROOT, REL.templates).COMMON_FORM_SCHEMA;
  ok('载入真实模块', `要素字段 ${FIELDS.length} 个`);
} catch (e) {
  bad('载入失败', (e && e.message ? e.message : String(e)).slice(0, 300));
}
if (!Y) {
  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
  console.log('════════════════════════════════');
  rmrf(WORK);
  process.exit(1);
}

function readSrc(rel) {
  const p = path.join(ROOT, rel);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
}

// ============================================================
// 2. 判定函数(纯函数)
// ============================================================

/**
 * 2.1 抽取结果的清洗必须守住三条纪律:
 *   ① schema 之外的 key 一律丢弃(模型自造字段不能进表单);
 *   ② radio/select 的值必须在可选值里, 否则丢弃;
 *   ③ 日期/金额要归一成可用的格式, 认不出就丢弃。
 * @returns 错误串数组(空 = 全绿)
 */
function checkSanitize(Y, FIELDS) {
  const errs = [];

  // ① 自造字段
  let r = Y.sanitizeExtractedFormData(
    { court_name: '天津市XX区人民法院', totally_made_up: '编的字段' },
    FIELDS,
  );
  if (r.formData.totally_made_up !== undefined) {
    errs.push('模型自造的字段被放进了表单');
  }
  if (!r.dropped.some((d) => d.key === 'totally_made_up')) {
    errs.push('自造字段被丢弃了, 但没有报出来(客户不知道这一项没填)');
  }
  if (r.formData.court_name !== '天津市XX区人民法院') {
    errs.push('合法字段的值被改动了');
  }

  // ② radio 非法值
  const genderField = FIELDS.find((f) => f.key === 'plaintiff_gender');
  if (!genderField) {
    errs.push('要素字段清单里找不到 plaintiff_gender —— 字段清单变了, 守卫要跟着改');
  } else {
    r = Y.sanitizeExtractedFormData({ plaintiff_gender: '男' }, FIELDS);
    if (r.formData.plaintiff_gender !== '男') errs.push('合法的 radio 值被丢了');
    r = Y.sanitizeExtractedFormData({ plaintiff_gender: '保密' }, FIELDS);
    if (r.formData.plaintiff_gender !== undefined) {
      errs.push('非法的 radio 值(不在可选值里)被放进了表单');
    }
    if (!r.dropped.some((d) => d.key === 'plaintiff_gender')) {
      errs.push('非法 radio 值被丢弃了, 但没有报出来');
    }
  }

  // ③ 日期归一
  r = Y.sanitizeExtractedFormData({ sign_date: '2024年1月5日' }, FIELDS);
  if (r.formData.sign_date !== '2024-01-05') {
    errs.push('日期没有归一成 YYYY-MM-DD: ' + JSON.stringify(r.formData.sign_date));
  }
  r = Y.sanitizeExtractedFormData({ sign_date: '下周一' }, FIELDS);
  if (r.formData.sign_date !== undefined) {
    errs.push('认不出的日期被放进了表单');
  }

  // ③ 金额归一
  r = Y.sanitizeExtractedFormData({ claim_amount: '12,345.60元' }, FIELDS);
  if (r.formData.claim_amount !== '12345.6') {
    errs.push('金额没有归一成纯数字: ' + JSON.stringify(r.formData.claim_amount));
  }
  r = Y.sanitizeExtractedFormData({ claim_amount: '待定' }, FIELDS);
  if (r.formData.claim_amount !== undefined) {
    errs.push('认不出的金额被放进了表单');
  }
  // ⚠⚠ 带「万/亿」单位的金额必须拒绝 —— 字段单位是元, 照抄会差 10000 倍
  r = Y.sanitizeExtractedFormData({ claim_amount: '12.5万元' }, FIELDS);
  if (r.formData.claim_amount !== undefined) {
    errs.push('带「万」单位的金额被照抄进了以元为单位的字段(差 10000 倍)');
  }
  if (!r.dropped.some((d) => d.key === 'claim_amount')) {
    errs.push('带「万」单位的金额被拒了, 但没有报出来');
  }

  // 空值不该写进表单(界面据此提示"没抽到")
  r = Y.sanitizeExtractedFormData({ court_name: '   ' }, FIELDS);
  if (r.formData.court_name !== undefined) {
    errs.push('空值被写进了表单');
  }

  // ⚠⚠ 占位符必须被丢掉 —— 模型常把【证件号1】抄成「证件号1」(丢掉方括号),
  //   还原不上就变成占位符进表单: 客户以为填好了, 诉状里证件号就是「证件号1」。
  //   ⚠ 形态不止一种: 还可能带当事方前缀(「原告证件号1」)、只剩标签(「原告身份证号」)。
  for (const ph of [
    '【证件号1】',
    '证件号1',
    '【手机号1】',
    '手机号1',
    '【原告住址】',
    '原告证件号1',
    '被告证件号1',
    '原告身份证号',
    '被告手机号',
  ]) {
    r = Y.sanitizeExtractedFormData({ plaintiff_id: ph }, FIELDS);
    if (r.formData.plaintiff_id !== undefined) {
      errs.push('占位符「' + ph + '」被放进了表单');
    }
    if (!r.dropped.some((d) => d.key === 'plaintiff_id')) {
      errs.push('占位符「' + ph + '」被丢了, 但没有报出来(客户不知道要自己填)');
    }
  }
  // ⚠⚠ 但**还原成功**的真值不能被误杀 —— 原文里写「手机号13800138000」,
  //   脱敏后是「手机号【手机号1】」, 还原回来就是「手机号13800138000」。
  //   里面的「手机号1」是号码本身, 不是占位符残留 —— 误杀真值比漏一个占位符更糟。
  r = Y.sanitizeExtractedFormData(
    {
      plaintiff_phone: '手机号13800138000',
      facts_reasons: '被告联系电话13800138000, 一直不接电话。',
    },
    FIELDS,
  );
  if (r.formData.plaintiff_phone !== '手机号13800138000') {
    errs.push('还原成功的手机号被误判成占位符丢掉了: ' + JSON.stringify(r.formData.plaintiff_phone));
  }
  if (r.formData.facts_reasons !== '被告联系电话13800138000, 一直不接电话。') {
    errs.push('正文里的联系电话被误判成占位符丢掉了');
  }
  // 但正常的地址/姓名不能被误判成占位符
  r = Y.sanitizeExtractedFormData(
    { plaintiff_address: '天津市南开区长江道 12 号 3 门 501 室', plaintiff_name: '张三' },
    FIELDS,
  );
  if (r.formData.plaintiff_address !== '天津市南开区长江道 12 号 3 门 501 室') {
    errs.push('正常地址被误判成占位符丢掉了');
  }
  if (r.formData.plaintiff_name !== '张三') {
    errs.push('正常姓名被误判成占位符丢掉了');
  }

  // ⚠⚠ 模型有时不抽不到就留空, 而是**交一句填写提示**上来:
  //   受理法院 = 「（此处填写受理法院名称）」/「（受理法院）」——
  //   客户扫一眼看不出问题, 但文书里会写着「受理法院:（此处填写受理法院名称）」, 立案会被退材料。
  for (const ins of ['（此处填写受理法院名称）', '（受理法院）', '（待定）', '未知', '不详']) {
    r = Y.sanitizeExtractedFormData({ court_name: ins }, FIELDS);
    if (r.formData.court_name !== undefined) {
      errs.push('模型给的填写提示「' + ins + '」被放进了表单');
    }
    if (!r.dropped.some((d) => d.key === 'court_name')) {
      errs.push('填写提示「' + ins + '」被丢了, 但没有报出来(客户不知道要自己填)');
    }
  }
  // ⚠ 但**正常表述**不能被误杀: 「被告下落不详」是诉状里的正常说法
  r = Y.sanitizeExtractedFormData({ facts_reasons: '被告下落不详, 至今未支付货款。' }, FIELDS);
  if (r.formData.facts_reasons !== '被告下落不详, 至今未支付货款。') {
    errs.push('正常表述被误判成填写提示丢掉了');
  }
  // 长文本里的「请补充证据」也是原文里的话, 不能整段丢掉
  r = Y.sanitizeExtractedFormData(
    { facts_reasons: '原告已提交合同与送货单, 请补充证据。' },
    FIELDS,
  );
  if (r.formData.facts_reasons !== '原告已提交合同与送货单, 请补充证据。') {
    errs.push('长文本里的正常表述被误判成填写提示丢掉了');
  }

  return errs;
}

/**
 * 2.1c 模型编出来的证件号必须被丢掉
 *   模型看不见真号(已脱敏), 它写出来的 18 位号码**只可能是编的** ——
 *   跟原文对不上就说明是编的, 拿去立案会被退材料。
 */
function checkFabricatedId(Y, FIELDS) {
  const errs = [];
  const sourceText = '原告张三, 身份证号 110101198503121234, 联系电话 13800138000。';

  // 模型编的号: 原文里根本没有
  let r = Y.sanitizeExtractedFormData({ plaintiff_id: '110101199001011234' }, FIELDS, { sourceText });
  if (r.formData.plaintiff_id !== undefined) {
    errs.push('模型编出来的身份证号被放进了表单');
  }
  if (!r.dropped.some((d) => d.key === 'plaintiff_id')) {
    errs.push('编造的身份证号被丢了, 但没有报出来(客户不知道要自己填)');
  }

  // 原文里真有的号: 必须留下
  r = Y.sanitizeExtractedFormData({ plaintiff_id: '110101198503121234' }, FIELDS, { sourceText });
  if (r.formData.plaintiff_id !== '110101198503121234') {
    errs.push('原文里真实存在的身份证号被误删了');
  }

  // 查无实据不能定罪: 没有原文可比对时不要乱杀
  r = Y.sanitizeExtractedFormData({ plaintiff_id: '110101199001011234' }, FIELDS);
  if (r.formData.plaintiff_id !== '110101199001011234') {
    errs.push('没有原文可比对时把身份证号误删了');
  }

  // 直接调判定函数
  if (!Y.looksLikeFabricatedId('110101199001011234', sourceText)) {
    errs.push('looksLikeFabricatedId 没认出编造的号码');
  }
  if (Y.looksLikeFabricatedId('110101198503121234', sourceText)) {
    errs.push('looksLikeFabricatedId 把真实的号码误判成编造');
  }
  return errs;
}

/**
 * 2.1b PII 还原: 模型抄回来的占位符要能还原成真值
 *   (线上实测踩到: 模型把【证件号1】抄成「证件号1」, 精确匹配还原不上)
 */
function checkRestore(Y) {
  const errs = [];
  const entries = [
    { token: '【证件号1】', original: '110101198503121234' },
    { token: '【手机号1】', original: '13800138000' },
  ];

  let out = Y.restoreExtractionValues({ formData: { plaintiff_id: '【证件号1】' } }, entries);
  if (out.formData.plaintiff_id !== '110101198503121234') {
    errs.push('带方括号的占位符没还原: ' + JSON.stringify(out.formData.plaintiff_id));
  }

  out = Y.restoreExtractionValues({ formData: { plaintiff_id: '证件号1' } }, entries);
  if (out.formData.plaintiff_id !== '110101198503121234') {
    errs.push('掉了方括号的占位符没还原: ' + JSON.stringify(out.formData.plaintiff_id));
  }

  out = Y.restoreExtractionValues({ formData: { plaintiff_phone: '手机号1' } }, entries);
  if (out.formData.plaintiff_phone !== '13800138000') {
    errs.push('掉了方括号的手机号占位符没还原: ' + JSON.stringify(out.formData.plaintiff_phone));
  }

  // 没有占位符时不能乱改内容
  out = Y.restoreExtractionValues({ formData: { plaintiff_name: '张三' } }, entries);
  if (out.formData.plaintiff_name !== '张三') {
    errs.push('没有占位符时内容被改动了');
  }
  return errs;
}

/** 2.2 必填缺口必须能报出来 */
function checkMissing(Y, FIELDS) {
  const errs = [];
  const missing = Y.collectMissingRequired({ court_name: '某法院' }, FIELDS);
  if (!missing.includes('plaintiff_name')) {
    errs.push('必填项缺失时没有报出来');
  }
  if (missing.includes('court_name')) {
    errs.push('已填的必填项被算成缺失');
  }
  const none = Y.collectMissingRequired(
    Object.fromEntries(FIELDS.filter((f) => f.required).map((f) => [f.key, 'x'])),
    FIELDS,
  );
  if (none.length !== 0) {
    errs.push('全填了却还报缺失: ' + none.join(','));
  }
  return errs;
}

/** 2.3 模型返回的 JSON 必须能容错解析 */
function checkParse(Y) {
  const errs = [];
  const payload = { docType: '民事起诉状', templateSlug: 'x', formData: { court_name: '某法院' } };
  const raw = JSON.stringify(payload);

  let r = Y.parseExtractionJson(raw);
  if (!r.ok || r.value.docType !== '民事起诉状') errs.push('标准 JSON 解析失败');

  r = Y.parseExtractionJson('```json\n' + raw + '\n```');
  if (!r.ok || r.value.docType !== '民事起诉状') {
    errs.push('带 ```json 围栏的返回解析失败(模型很爱加这个围栏)');
  }

  r = Y.parseExtractionJson('好的, 抽取结果如下:\n' + raw + '\n以上。');
  if (!r.ok || r.value.docType !== '民事起诉状') {
    errs.push('前后带说明文字的返回解析失败');
  }

  r = Y.parseExtractionJson('{"formData": {"court_name": "某法院"');
  if (r.ok) errs.push('不完整的 JSON 被当成合法的收下了');

  r = Y.parseExtractionJson('这里没有 JSON');
  if (r.ok) errs.push('非 JSON 内容被当成了合法结果');

  return errs;
}

/** 2.4 模板 slug 必须真实存在(模型可能编一个) */
function checkTemplate(Y) {
  const errs = [];
  const templates = [
    { slug: 'a', name: '甲', category: 'civil', subCategory: '合同', description: '' },
    { slug: 'b', name: '乙', category: 'civil', subCategory: '劳动', description: '' },
  ];
  if (!Y.resolveTemplate(templates, 'a')) errs.push('真实存在的模板没解析出来');
  if (Y.resolveTemplate(templates, 'made-up-slug') !== null) {
    errs.push('模型编的 slug 被当成了真实模板');
  }
  if (Y.resolveTemplate(templates, undefined) !== null) errs.push('空 slug 没有返回 null');
  return errs;
}

/** 2.5 文本归一: 页码要去掉, 超长要截断并标记 */
function checkNormalize(Y) {
  const errs = [];
  const text = '民事起诉状\n原告: 张三\n\n- 1 -\n\n诉讼请求: 还钱\n\n第 2 页 共 3 页\n\n事实与理由: 被告欠款';
  const r = Y.normalizeDocText(text);
  if (r.text.includes('- 1 -')) errs.push('页码行没去掉');
  if (r.text.includes('第 2 页')) errs.push('「第 N 页」没去掉');
  if (!r.text.includes('诉讼请求')) errs.push('正文被误删');
  const long = Y.normalizeDocText('诉'.repeat(Y.MAX_DOC_CHARS + 500));
  if (!long.truncated) errs.push('超长文本没标记为已截断');
  if (long.text.length > Y.MAX_DOC_CHARS + 100) errs.push('超长文本没被截断');
  return errs;
}

/** 2.6 接线: 路由必须把该做的门都做了 */
function checkRouteWiring(readFile) {
  const errs = [];
  const src = readFile(REL.route);
  if (!src) return ['找不到路由文件 ' + REL.route];
  const need = [
    ['requireUser', 'requireUser()'],
    ['checkPaidAccess', 'checkPaidAccess('],
    ['guardWrite', 'guardWrite('],
    ['consumeAiQuota', 'consumeAiQuota('],
    ['extractText', 'extractText('],
    ['scrubFreeText', 'scrubFreeText('],
    ['chat', 'await chat('],
    ['sanitizeExtractedFormData', 'sanitizeExtractedFormData('],
    ['collectMissingRequired', 'collectMissingRequired('],
    ['resolveTemplate', 'resolveTemplate('],
  ];
  for (const [label, needle] of need) {
    if (!src.includes(needle)) errs.push(`路由里缺少 ${label}(${needle})`);
  }
  // 配额必须是 2 点, 且与权重表一致
  if (!/consumeAiQuota\(\s*user\.id\s*,\s*2\s*\)/.test(src)) {
    errs.push('路由扣的不是 2 点(与权重表对不上)');
  }
  // ⚠⚠ 顺序: 脱敏必须在调模型**之前** —— 顺序反了就是把身份证号发给第三方模型
  const scrubAt = src.indexOf('scrubFreeText(');
  const chatAt = src.indexOf('await chat(');
  if (scrubAt < 0 || chatAt < 0) {
    errs.push('路由里找不到 scrubFreeText / await chat 调用');
  } else if (scrubAt > chatAt) {
    errs.push('⚠⚠ 脱敏在调模型之后 —— 原始身份证号会发给第三方模型');
  }
  // 原件不许落盘
  if (/saveStoredFile|writeFileSync|saveSourceDocx/.test(src)) {
    errs.push('路由里出现了落盘调用 —— 用户拍板「上传原件不保存」');
  }
  // ⚠ 清洗必须拿到**脱敏前的原文**, 才查得出「模型编的证件号」
  if (!/sanitizeExtractedFormData\([\s\S]*?sourceText\s*:\s*rawText/.test(src)) {
    errs.push('清洗时没有把原文(sourceText)传进去 —— 模型编造的证件号查不出来');
  }
  return errs;
}

/** 2.7 接线: 配额权重表 / 界面入口 / 预填不走 URL */
function checkWiring(readFile) {
  const errs = [];

  const limits = readFile(REL.limits);
  if (!limits) {
    errs.push('找不到 ' + REL.limits);
  } else if (!/'legal-import'\s*:\s*2/.test(limits)) {
    errs.push('权重表里没有 legal-import: 2(与路由实际扣的点数必须一致)');
  }

  const legalPage = readFile(REL.legalPage);
  if (!legalPage || !legalPage.includes('/dashboard/legal/yaosu/import')) {
    errs.push('法律文书中心没有「上传已有诉状」的入口');
  }
  const importPage = readFile(REL.importPage);
  if (!importPage || !importPage.includes('YaosuImportForm')) {
    errs.push('导入页没有渲染上传组件');
  }
  const importForm = readFile(REL.importForm);
  if (!importForm) {
    errs.push('找不到 ' + REL.importForm);
  } else {
    if (!importForm.includes('/api/legal/yaosu/import')) {
      errs.push('上传组件没有调导入接口');
    }
    // ⚠ 预填数据里可能有身份证号 → 不许进 URL
    if (/router\.push\([^)]*\?[^)]*formData/i.test(importForm)) {
      errs.push('预填数据被拼进了 URL —— 要素里可能有身份证号, 会进浏览器历史/Referer');
    }
    if (!/sessionStorage/.test(importForm)) {
      errs.push('预填数据没有走 sessionStorage');
    }
  }
  const form = readFile(REL.form);
  if (!form || !form.includes('sessionStorage')) {
    errs.push('模板页表单没有读取 sessionStorage 预填');
  }
  return errs;
}

/** 2.8 界面必须提示客户「这是 AI 抽的, 请核对」 */
function checkUiWording(readFile) {
  const errs = [];
  for (const rel of [REL.form, REL.importForm]) {
    const src = readFile(rel);
    if (!src) {
      errs.push('找不到 ' + rel);
      continue;
    }
    if (!src.includes('核对')) {
      errs.push(rel + ' 没有「请核对」的提示 —— 客户会以为机器抽的就一定对');
    }
  }
  return errs;
}

// ============================================================
// 3. 执行检查
// ============================================================
console.log('');
console.log('▶ 2 检查项');

const groups = [
  ['抽取结果清洗(自造字段/非法枚举/日期金额/占位符)', () => checkSanitize(Y, FIELDS)],
  ['模型编造的证件号必须丢弃', () => checkFabricatedId(Y, FIELDS)],
  ['PII 还原(掉方括号也要还原)', () => checkRestore(Y)],
  ['必填缺口识别', () => checkMissing(Y, FIELDS)],
  ['模型 JSON 容错解析', () => checkParse(Y)],
  ['模板 slug 必须真实', () => checkTemplate(Y)],
  ['上传文本归一(页码/超长)', () => checkNormalize(Y)],
  ['路由接线(门禁/脱敏顺序/不落盘)', () => checkRouteWiring(readSrc)],
  ['配额权重/入口/预填不走 URL', () => checkWiring(readSrc)],
  ['界面必须提示核对', () => checkUiWording(readSrc)],
];

for (const [label, fn] of groups) {
  let errs = [];
  try {
    errs = fn();
  } catch (e) {
    errs = ['检查执行异常: ' + String((e && e.message ? e.message : e)).slice(0, 200)];
  }
  if (errs.length === 0) ok(label);
  else for (const e of errs.slice(0, 6)) bad(label, e);
}

// ============================================================
// 4. 反证: 改坏的副本必须被抓出来
// ============================================================
console.log('');
console.log('▶ 3 反证: 改坏的副本必须被抓出来');

/** 把整个 src 树拷进临时目录 */
function stageSrc(tag) {
  const dir = path.join(WORK, 'stage-' + tag);
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.join(ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
  return dir;
}

function mutateIn(root, rel, find, replace) {
  const p = path.join(root, rel);
  const src = fs.readFileSync(p, 'utf8');
  const hits = src.split(find).length - 1;
  if (hits !== 1) {
    throw new Error(`变异锚点在 ${rel} 里命中 ${hits} 次(应为 1 次): ${find.slice(0, 60)}`);
  }
  fs.writeFileSync(p, src.split(find).join(replace), 'utf8');
}

function readIn(root, rel) {
  const p = path.join(root, rel);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
}

function expectCaught(label, rel, find, replace, run) {
  let root;
  try {
    root = stageSrc('m-' + label.replace(/\W+/g, ''));
    mutateIn(root, rel, find, replace);
  } catch (e) {
    bad(label, '改坏副本失败: ' + (e && e.message ? e.message : String(e)));
    return;
  }
  const errs = run(root);
  errs.length
    ? ok(label, errs[0].slice(0, 110))
    : bad(label, '检查没有报错: ' + JSON.stringify(errs.slice(0, 3)));
}

// 反证1: 清洗层放开"radio 非法值" → 行为检查必须报红
expectCaught(
  '反证1 清洗层放过非法枚举值时报红',
  REL.lib,
  `      if (!allowed.includes(value)) {
        dropped.push({
          key,
          value,
          reason: \`不在可选值里(允许: \${allowed.join(' / ') || '无'})\`,
        });
        continue;
      }`,
  `      if (false) {
        continue;
      }`,
  (root) => {
    const mod = loadTs(root, REL.lib);
    const fields = loadTs(root, REL.templates).COMMON_FORM_SCHEMA;
    return checkSanitize(mod, fields);
  },
);

// 反证2: 清洗层不再丢弃自造字段 → 必须报红
expectCaught(
  '反证2 清洗层放过模型自造字段时报红',
  REL.lib,
  `    if (!field) {
      dropped.push({ key, value: stringify(rawValue), reason: '不在要素字段清单里(模型自造字段)' });
      continue;
    }`,
  `    if (!field) {
      formData[key] = stringify(rawValue);
      continue;
    }`,
  (root) => {
    const mod = loadTs(root, REL.lib);
    const fields = loadTs(root, REL.templates).COMMON_FORM_SCHEMA;
    return checkSanitize(mod, fields);
  },
);

// 反证3: 脱敏挪到调模型之后 → 顺序检查必须报红
expectCaught(
  '反证3 脱敏挪到调模型之后时报红',
  REL.route,
  '  const { masked, entries } = scrubFreeText(docText);\n  const { system, user: promptUser } = buildExtractionPrompt(masked, COMMON_FORM_SCHEMA, templates);',
  '  const { system, user: promptUser } = buildExtractionPrompt(docText, COMMON_FORM_SCHEMA, templates);',
  (root) => checkRouteWiring((rel) => readIn(root, rel)),
);

// 反证4: 配额权重改成 1 → 权重检查必须报红
expectCaught(
  '反证4 配额权重改成 1 时报红',
  REL.limits,
  "'legal-import': 2",
  "'legal-import': 1",
  (root) => checkWiring((rel) => readIn(root, rel)),
);

// 反证5: 路由里开始落盘(违反「上传原件不保存」)→ 必须报红
expectCaught(
  '反证5 路由开始落盘上传原件时报红',
  REL.route,
  "  const buffer = Buffer.from(await file.arrayBuffer());",
  "  const buffer = Buffer.from(await file.arrayBuffer());\n  await saveStoredFile('legal', user.id, 'upload-' + Date.now(), buffer);",
  (root) => checkRouteWiring((rel) => readIn(root, rel)),
);

// 反证6: 预填数据拼进 URL → 必须报红
expectCaught(
  '反证6 预填数据拼进 URL 时报红',
  REL.importForm,
  '    router.push(`/dashboard/legal/yaosu/${templateSlug}?import=1`);',
  '    router.push(`/dashboard/legal/yaosu/${templateSlug}?formData=${encodeURIComponent(JSON.stringify(formData))}`);',
  (root) => checkWiring((rel) => readIn(root, rel)),
);

// 反证7: 占位符检测被关掉 → 清洗检查必须报红
expectCaught(
  '反证7 占位符检测被关掉时报红',
  REL.lib,
  `export function looksLikePlaceholder(value: unknown): boolean {
  const s = String(value ?? '').trim();
  if (!s) return false;`,
  `export function looksLikePlaceholder(value: unknown): boolean {
  const s = String(value ?? '').trim();
  if (s) return false;`,
  (root) => {
    const mod = loadTs(root, REL.lib);
    const fields = loadTs(root, REL.templates).COMMON_FORM_SCHEMA;
    return checkSanitize(mod, fields);
  },
);

// 反证8: 还原的"掉方括号"兜底被删掉 → 还原检查必须报红
expectCaught(
  '反证8 还原的「掉方括号」兜底被删掉时报红',
  REL.lib,
  "      const bare = e.token.replace(/^【/, '').replace(/】$/, '');",
  "      const bare = '';",
  (root) => {
    const mod = loadTs(root, REL.lib);
    return checkRestore(mod);
  },
);

// 反证9: 「模型编造的证件号」检测被关掉 → 必须报红
expectCaught(
  '反证9 编造证件号的检测被关掉时报红',
  REL.lib,
  '    if (srcDigits && isFabricatedId(value, srcDigits)) {',
  '    if (false) {',
  (root) => {
    const mod = loadTs(root, REL.lib);
    const fields = loadTs(root, REL.templates).COMMON_FORM_SCHEMA;
    return checkFabricatedId(mod, fields);
  },
);

// 反证10: 「带当事方前缀的标签」规则被删掉 → 必须报红
expectCaught(
  '反证10 带当事方前缀的占位符识别被删掉时报红',
  REL.lib,
  "const PARTY_PREFIX = '(?:原告|被告|第三人|申请人|被申请人|上诉人|被上诉人|当事人|甲方|乙方)';",
  "const PARTY_PREFIX = '(?:)';",
  (root) => {
    const mod = loadTs(root, REL.lib);
    const fields = loadTs(root, REL.templates).COMMON_FORM_SCHEMA;
    return checkSanitize(mod, fields);
  },
);

// 反证11: 路由清洗时不再传原文 → 编造证件号就查不出来 → 必须报红
expectCaught(
  '反证11 路由清洗时不传原文时报红',
  REL.route,
  '    { sourceText: rawText },',
  '    {},',
  (root) => checkRouteWiring((rel) => readIn(root, rel)),
);

// 反证12: 「填写提示」检测被关掉 → 必须报红
expectCaught(
  '反证12 填写提示的检测被关掉时报红',
  REL.lib,
  "    if (looksLikeInstruction(value, labelAlts, field.type === 'textarea')) {",
  '    if (false) {',
  (root) => {
    const mod = loadTs(root, REL.lib);
    const fields = loadTs(root, REL.templates).COMMON_FORM_SCHEMA;
    return checkSanitize(mod, fields);
  },
);

// 反证13: 「括号里就是字段名」的判据被删掉 → 「（受理法院）」会漏 → 必须报红
expectCaught(
  '反证13 括号里字段名的判据被删掉时报红',
  REL.lib,
  '    if (alts.some((a) => inner === a || inner.includes(a) || a.includes(inner))) return true;',
  '    // 判据被删掉了',
  (root) => {
    const mod = loadTs(root, REL.lib);
    const fields = loadTs(root, REL.templates).COMMON_FORM_SCHEMA;
    return checkSanitize(mod, fields);
  },
);

console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
console.log('════════════════════════════════');
rmrf(WORK);
process.exit(failed === 0 ? 0 : 1);
