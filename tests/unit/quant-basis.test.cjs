#!/usr/bin/env node
/**
 * 逐项「计算依据（量化公式）」· 守卫 (2026-12-03, 第二十四版)
 * =====================================================
 * 守什么:
 *
 *   ① **每一项都有具体公式** —— 报告里不能再出现「未配置量化公式」。
 *      覆盖度必须是 100%: 劳动 120 项(通用 66 + 行业 54) / 合同 104 项 / 税务 14 项,
 *      一项不漏、一项不多(登记了但清单里没有 = 幽灵公式)。
 *   ② **公式本身合格** —— 逐条机械校验:
 *      · 法定系数类/自报敞口类: 有 {基数} 占位、有「×」、有该项法条**原文**;
 *        识别类: 以「不折算金额」开头、有「实际发生额」、有该项法条**原文**;
 *      · 占位符集合 == terms 的 key 集合(一一对应);
 *      · 每个基数都**有输入口**(在 answerSchema 里, 或在登记表声明的 fields 里);
 *      · expr 只允许 tN、数字与加减乘除括号(不含除法), 且 tN 不越界;
 *        识别类的 expr 必须是 null;
 *      · 同一 exposureKey 恰好一个 carrier(同一笔敞口只计一次)。
 *   ③ **引擎行为**(真跑编译后的代码, 不是看源码猜):
 *      · 缺基数 → 金额 0 且公式里写「未填」(绝不用默认值顶替);
 *      · 判定合规 → 不产生敞口;
 *      · 无量化权限 → 只给公式结构, **不含任何数值**;
 *      · expr 求值器拒绝非法输入(不 eval)。
 *   ④ **接线**: 报告页「计算依据」栏 / docx / pdf / 审核写入 / seed 合并基数输入。
 *   ⑤ **客户可见文案**里不许再出现「未配置量化公式」。
 *
 * 反证: 每条检查都有对应的「改坏的副本」—— 改坏后必须报错。
 * 恒真的检查等于没有检查。
 *
 * 用法: node tests/unit/quant-basis.test.cjs [项目根目录]
 * =====================================================
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = (() => {
  for (const c of [process.argv[2], path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return c;
  }
  return path.join(__dirname, '..', '..');
})();
const WORK = path.join(os.tmpdir(), 'zq-quant-basis-' + process.pid);

let PASS = 0;
let FAIL = 0;
function ok(m, extra) {
  PASS++;
  console.log('  ✓ ' + m + (extra ? ' — ' + extra : ''));
}
function bad(m, detail) {
  FAIL++;
  console.log('  ✗ ' + m + (detail ? ' — ' + detail : ''));
}
function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

/** 剥掉注释(保留字符串内容) —— 本仓库反复踩过的坑: 注释里出现关键词不算 */
function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let state = 'code';
  while (i < n) {
    const c = src[i];
    const c2 = src.slice(i, i + 2);
    if (state === 'code') {
      if (c2 === '//') {
        state = 'line';
        i += 2;
        continue;
      }
      if (c2 === '/*') {
        state = 'block';
        i += 2;
        continue;
      }
      if (c === "'") state = 'sq';
      else if (c === '"') state = 'dq';
      else if (c === '`') state = 'tpl';
      out += c;
      i++;
      continue;
    }
    if (state === 'line') {
      if (c === '\n') {
        state = 'code';
        out += c;
      }
      i++;
      continue;
    }
    if (state === 'block') {
      if (c2 === '*/') {
        state = 'code';
        i += 2;
      } else {
        if (c === '\n') out += c;
        i++;
      }
      continue;
    }
    if (c === '\\') {
      out += src.slice(i, i + 2);
      i += 2;
      continue;
    }
    if ((state === 'sq' && c === "'") || (state === 'dq' && c === '"') || (state === 'tpl' && c === '`')) {
      state = 'code';
    }
    out += c;
    i++;
  }
  return out;
}

function readCode(root, rel) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) return null;
  return stripComments(fs.readFileSync(p, 'utf8'));
}

function makeRoot(files) {
  rmrf(WORK);
  for (const rel of files) {
    const src = path.join(ROOT, rel);
    const dest = path.join(WORK, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  return WORK;
}

function mutate(root, rel, fn) {
  const p = path.join(root, rel);
  const before = fs.readFileSync(p, 'utf8');
  const after = fn(before);
  if (after === before) throw new Error('改坏副本没有生效: ' + rel);
  fs.writeFileSync(p, after);
}

function replaceAll(str, from, to) {
  return str.split(from).join(to);
}

const REL = {
  types: 'src/lib/quant-basis-types.ts',
  engine: 'src/lib/quant-basis.ts',
  report: 'src/lib/quant-basis-report.ts',
  impact: 'src/lib/impact-engine.ts',
  regLabour: 'src/lib/data/quant-basis-labour.ts',
  regContract: 'src/lib/data/quant-basis-contract.ts',
  regTax: 'src/lib/data/quant-basis-tax.ts',
  regIndustry: 'src/lib/data/quant-basis-industry.ts',
  itemsLabour: 'src/lib/data/labour-items.ts',
  itemsIndustry: 'src/lib/data/labour-industry-items.ts',
  itemsContract: 'src/lib/data/contract-items.ts',
  itemsTax: 'src/lib/data/tax-items.ts',
  page: 'src/app/(dashboard)/dashboard/report/[id]/page.tsx',
  docx: 'src/lib/doc-generator.ts',
  pdf: 'src/lib/pdf-report.tsx',
  audit: 'src/app/api/audit/[id]/route.ts',
  seed: 'prisma/seed.ts',
  runner: 'src/components/modules/AuditRunner.tsx',
  impact: 'src/lib/impact-engine.ts',
  // ⚠ 逐项旧口径说明的判定在这个模块里(第二十五版)——
  //   解析层 import 它, 所以反证副本也得带上, 否则 require 不到会抛异常。
  estimateBasis: 'src/lib/report-estimate-basis.ts',
};

const ALL_FILES = Object.values(REL);

/** 禁用词: 出现在客户可见的公式/说明里 = 守卫判红 */
const FORBIDDEN = ['未配置量化公式', '未挂载量化规则', '按风险等级粗估'];

// ============================================================
// 1. 载入(真跑编译后的实现)
// ============================================================

console.log('项目根目录:', ROOT);
rmrf(WORK);
fs.mkdirSync(WORK, { recursive: true });

const TS = require(path.join(ROOT, 'node_modules', 'typescript'));

/** 在任意 root 下加载一个 TS 模块(转译后 require, 相对路径在 root 内解析) */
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

let ENGINE = null;
let REPORT = null;
let ITEMS = null;

console.log('');
console.log('▶ 1 载入: 编译并跑真实实现');
{
  // ① 类型检查(编译产物能出来 = 类型没问题)
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  try {
    execFileSync(
      process.execPath,
      [
        tsc,
        '--outDir', WORK,
        '--module', 'commonjs',
        '--target', 'es2020',
        '--moduleResolution', 'node',
        '--skipLibCheck',
        '--esModuleInterop',
        path.join(ROOT, REL.engine),
        path.join(ROOT, REL.report),
      ],
      { cwd: ROOT, stdio: 'pipe' },
    );
    ok('1.1 引擎与解析层编译通过');
  } catch (e) {
    const out = e && e.stdout ? e.stdout.toString() : '';
    bad('1.1 引擎与解析层编译通过', (out || (e && e.message) || '').slice(0, 400));
  }

  try {
    ENGINE = loadTs(ROOT, REL.engine);
    REPORT = loadTs(ROOT, REL.report);
    ITEMS = {
      labour: loadTs(ROOT, REL.itemsLabour).labourItems,
      industry: loadTs(ROOT, REL.itemsIndustry).labourIndustryItems,
      contract: loadTs(ROOT, REL.itemsContract).contractItems,
      tax: loadTs(ROOT, REL.itemsTax).taxItems,
    };
    ok('1.2 引擎/解析层/清单载入成功');
  } catch (e) {
    bad('1.2 引擎/解析层/清单载入成功', e && e.message ? e.message.slice(0, 300) : String(e));
  }
}

/** 某模块的「定性项」 —— 只有定性项需要登记公式(定量项用 ImpactRule.formula) */
function qualitativeItems(moduleSlug) {
  const list =
    moduleSlug === 'labour'
      ? [...(ITEMS ? ITEMS.labour : []), ...(ITEMS ? ITEMS.industry : [])]
      : moduleSlug === 'contract'
        ? ITEMS
          ? ITEMS.contract
          : []
        : ITEMS
          ? ITEMS.tax
          : [];
  return list.filter((i) => !i.impactKey || /qualitative$/.test(i.impactKey));
}

// ============================================================
// 2. 登记表质量(逐条机械校验)
// ============================================================

/**
 * 校验一个 root 下的登记表 —— 返回错误串数组(空 = 全绿)。
 * @param {string} root
 * @param {boolean} verbose 打印逐项结果
 */
function checkRegistry(root) {
  const errs = [];
  const add = (m) => errs.push(m);

  let registry = null;
  let items = null;
  try {
    registry = loadTs(root, REL.engine);
    items = {
      labour: loadTs(root, REL.itemsLabour).labourItems,
      industry: loadTs(root, REL.itemsIndustry).labourIndustryItems,
      contract: loadTs(root, REL.itemsContract).contractItems,
      tax: loadTs(root, REL.itemsTax).taxItems,
    };
  } catch (e) {
    add('登记表载入失败: ' + (e && e.message ? e.message.slice(0, 160) : String(e)));
    return errs;
  }

  const entries = registry.QUANT_BASIS_ALL || [];
  const ASSUMPTION_WHITELIST = ['headcount', 'avgSalaryCents'];
  const KINDS = ['statutory', 'self-reported', 'recognition'];

  // 2.1 覆盖度: 每个定性项都要有登记; 每条登记都要对得上清单项
  const qualAll = [
    ...qualitativeItemsFrom(items, 'labour'),
    ...qualitativeItemsFrom(items, 'contract'),
    ...qualitativeItemsFrom(items, 'tax'),
  ];
  const qualKeys = new Set(qualAll.map((i) => `${i.module}::${i.chapter}::${i.orderIndex}`));
  const entryKeys = new Set(entries.map((e) => `${e.module}::${e.chapter}::${e.orderIndex}`));
  for (const k of qualKeys) {
    if (!entryKeys.has(k)) add(`定性项没有登记计算依据: ${k}`);
  }
  for (const k of entryKeys) {
    if (!qualKeys.has(k)) add(`登记表里有清单中不存在的项(幽灵公式): ${k}`);
  }
  // 登记项的模块必须与它登记的那一项所在模块一致
  const itemIndex = buildItemIndex(items);
  for (const e of entries) {
    const k = `${e.module}::${e.chapter}::${e.orderIndex}`;
    const it = itemIndex.get(k);
    if (!it) continue;
    const realModule = it.__module;
    if (realModule !== e.module) add(`登记项模块不对: ${k} 登记为 ${e.module}, 实际在 ${realModule}`);
  }

  // 2.2 逐条校验
  const carrierCount = new Map();
  for (const e of entries) {
    const k = `${e.module}::${e.chapter}::${e.orderIndex}`;
    const it = itemIndex.get(k);
    const where = it ? it.title : '(清单中不存在)';

    if (!KINDS.includes(e.kind)) add(`${k} kind 非法: ${e.kind}`);
    if (typeof e.formula !== 'string' || !e.formula.trim()) {
      add(`${k} 公式为空`);
      continue;
    }

    // 法条必须是该项清单自己的法条(不许新增、不许改写)
    const ownBasis = it ? it.legalBasis || [] : [];
    if (ownBasis.length > 0) {
      if (!e.legalBasis || !e.legalBasis.length) add(`${k} 没写依据法条`);
      for (const lb of e.legalBasis || []) {
        if (!ownBasis.includes(lb)) add(`${k} 依据法条不在该项自身法条里: ${lb}`);
      }
      // 公式里必须出现至少一条法条原文
      if (!(e.legalBasis || []).some((lb) => e.formula.includes(lb))) {
        add(`${k} 公式里没有出现该项法条原文`);
      }
    } else {
      // ⚠ 清单本身就没有法条(如合同第 14 章「合同审核流转」是**企业内部流程要求**,
      //   不是法律义务)。这时**不许自己补法条**, 但公式必须把这件事讲清楚 ——
      //   客户看到「依《XX法》第N条」才知道那是外部法律依据。
      if (e.legalBasis && e.legalBasis.length) add(`${k} 清单本身没有法条, 不许自己加`);
      if (!e.formula.includes('清单依据为空')) add(`${k} 清单无依据时, 公式必须写明「清单依据为空」`);
    }

    // 占位符 ↔ terms 一一对应
    const placeholders = [...e.formula.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]);
    const termKeys = (e.terms || []).map((t) => t.key);
    const phSet = new Set(placeholders);
    const tkSet = new Set(termKeys);
    for (const p of phSet) if (!tkSet.has(p)) add(`${k} 公式占位符 {${p}} 没有对应的 term`);
    for (const t of tkSet) if (!phSet.has(t)) add(`${k} term ${t} 没有在公式里出现`);

    // 每个基数都要有输入口
    const schemaKeys = it ? Object.keys(it.answerSchema || {}) : [];
    const fieldKeys = Object.keys(e.fields || {});
    for (const t of e.terms || []) {
      if (t.from === 'assumption') {
        if (!ASSUMPTION_WHITELIST.includes(t.key)) add(`${k} assumption 基数不在白名单: ${t.key}`);
      } else if (t.from === 'answer') {
        if (!schemaKeys.includes(t.key) && !fieldKeys.includes(t.key)) {
          add(`${k} 基数 ${t.key} 没有输入口(既不在 answerSchema, 也没在 fields 里声明)`);
        }
      } else {
        add(`${k} term ${t.key} 的 from 非法: ${t.from}`);
      }
      if (!t.label) add(`${k} term ${t.key} 没有 label`);
    }

    // expr
    if (e.kind === 'recognition') {
      if (e.expr !== null && e.expr !== undefined) add(`${k} 识别类的 expr 必须是 null`);
    } else {
      if (typeof e.expr !== 'string' || !e.expr.trim()) {
        add(`${k} 金额类的 expr 为空`);
      } else {
        // ⚠ 字符集必须与引擎的词法分析器**完全一致**:
        //   不含 '/' (引擎不支持除法)、含 '.' (小数字面量, 如滞纳金万分之五)。
        if (!/^[0-9t+\-*.()\s]+$/.test(e.expr)) add(`${k} expr 里有非法字符: ${e.expr}`);
        for (const m of e.expr.matchAll(/t(\d+)/g)) {
          const idx = Number(m[1]);
          if (idx >= (e.terms || []).length) add(`${k} expr 引用了越界的 t${idx}`);
        }
        if (!/[*]/.test(e.expr) && !/[+]/.test(e.expr)) add(`${k} expr 没有任何运算`);
      }
      // 金额类公式必须有占位与「×」
      if (!/[×*]/.test(e.formula)) add(`${k} 金额类公式里没有乘号`);
    }

    // 识别类公式必须写清「不折算金额 + 实际发生额」
    if (e.kind === 'recognition') {
      if (!e.formula.startsWith('不折算金额')) add(`${k} 识别类公式必须以「不折算金额」开头`);
      if (!e.formula.includes('实际发生额')) add(`${k} 识别类公式必须写明「实际发生额」`);
    }

    // 禁用词
    for (const w of FORBIDDEN) {
      if (e.formula.includes(w)) add(`${k} 公式里出现禁用词「${w}」`);
      if (e.note && e.note.includes(w)) add(`${k} note 里出现禁用词「${w}」`);
    }

    // carrier 计数
    if (!e.exposureKey) add(`${k} 没有 exposureKey`);
    else if (e.carrier) carrierCount.set(e.exposureKey, (carrierCount.get(e.exposureKey) || 0) + 1);
  }

  // 2.3 每个 exposureKey 恰好一个 carrier
  for (const [exposure, n] of carrierCount) {
    if (n !== 1) add(`敞口类别 ${exposure} 的承载项不是 1 个(是 ${n} 个) —— 同一笔敞口会被重复计入`);
  }

  return errs;
}

function qualitativeItemsFrom(items, moduleSlug) {
  const list =
    moduleSlug === 'labour'
      ? [...items.labour, ...items.industry]
      : moduleSlug === 'contract'
        ? items.contract
        : items.tax;
  return list
    .filter((i) => !i.impactKey || /qualitative$/.test(i.impactKey))
    .map((i) => ({
      module: moduleSlug,
      chapter: i.chapter,
      orderIndex: i.orderIndex,
      title: i.title,
    }));
}

function buildItemIndex(items) {
  const idx = new Map();
  const push = (list, moduleSlug) => {
    for (const i of list) {
      idx.set(`${moduleSlug}::${i.chapter}::${i.orderIndex}`, { ...i, __module: moduleSlug });
    }
  };
  push(items.labour, 'labour');
  push(items.industry, 'labour');
  push(items.contract, 'contract');
  push(items.tax, 'tax');
  return idx;
}

/**
 * 行为层的逐项检查(可对任意 root 跑) —— 返回错误串数组。
 * ⚠ 核心: **每一项**(定性项 + 定量项)都必须有「计算依据: 」,
 *   且公式文本里不许漏出 markdown 星号(报告单元格不解析 markdown, `**` 会原样印给客户)。
 */
function checkBehavior(root) {
  const errs = [];
  let report2 = null;
  let engine2 = null;
  let items2 = null;
  try {
    report2 = loadTs(root, REL.report);
    engine2 = loadTs(root, REL.engine);
    items2 = {
      labour: loadTs(root, REL.itemsLabour).labourItems,
      industry: loadTs(root, REL.itemsIndustry).labourIndustryItems,
      contract: loadTs(root, REL.itemsContract).contractItems,
      tax: loadTs(root, REL.itemsTax).taxItems,
    };
  } catch (e) {
    errs.push('载入失败: ' + (e && e.message ? e.message.slice(0, 160) : String(e)));
    return errs;
  }
  const all = [
    ...items2.labour.map((it) => ['labour', it]),
    ...items2.industry.map((it) => ['labour', it]),
    ...items2.contract.map((it) => ['contract', it]),
    ...items2.tax.map((it) => ['tax', it]),
  ];
  let noPrefix = 0;
  let withStar = 0;
  let empty = 0;
  let dupLabel = 0;
  const registry = engine2.QUANT_BASIS_ALL || [];
  for (const e of registry) {
    // 模板版(公式结构)不许出现「标签 标签」这种重复
    const tpl = engine2.renderQuantFormulaTemplate(e);
    for (const t of e.terms || []) {
      if (tpl.includes(`${t.label} ${t.label}`)) {
        dupLabel++;
        break;
      }
    }
  }
  for (const [module, it] of all) {
    let r;
    try {
      r = report2.resolveItemQuantBasis({
        module,
        chapter: it.chapter,
        orderIndex: it.orderIndex,
        impactKey: it.impactKey,
        answer: { compliant: false },
        assumption: { headcount: 5, avgSalaryCents: 500000 },
        quantified: true,
      });
    } catch (e) {
      errs.push(`${module}::${it.chapter}::${it.orderIndex} 解析抛异常: ${e && e.message}`);
      continue;
    }
    if (!r.basisText || !r.basisText.trim()) empty++;
    else if (!r.basisText.startsWith('计算依据: ')) noPrefix++;
    if (String(r.basisText).includes('**')) withStar++;
  }
  if (empty) errs.push(`有 ${empty} 项解析不出计算依据`);
  if (noPrefix) errs.push(`有 ${noPrefix} 项的计算依据没有「计算依据: 」前缀(定量项与定性项读法必须一致)`);
  if (withStar) errs.push(`有 ${withStar} 项的计算依据里漏出了 markdown 星号 **`);
  if (dupLabel) errs.push(`有 ${dupLabel} 项的公式结构版里基数名称重复了(「标签 标签」)`);

  // ⚠⚠ 2026-12-04(第二十五版) 存量旧口径的**逐项**说明。
  //   修复前劳动第9章 6 项一律按 2N 算, 存量文案带着那个标记;
  //   现在「计算依据」栏印的是现行口径(N / 2N 分开), 两列会自相矛盾 ——
  //   → 认出旧口径就必须在这一项后面挂一句说明(**不改数**)。
  {
    const OLD_TERM = '违法解除 1 人 × 平均工龄 1 年 × 2N 赔偿; 风险系数 1 (HIGH)';
    const base = {
      module: 'labour',
      chapter: '9',
      orderIndex: 2,
      impactKey: 'economic_compensation',
      answer: { compliant: false, affectedHeadcount: 1, avgTenureYears: 1 },
      assumption: { headcount: 5, avgSalaryCents: 500000 },
      quantified: true,
    };
    const withLegacy = report2.resolveItemQuantBasis({ ...base, recordedNarrative: OLD_TERM });
    if (!String(withLegacy.basisText).includes('修复前口径')) {
      errs.push('第9章存量旧口径的项没有挂「修复前口径」说明(旧金额配新公式, 两列自相矛盾)');
    }
    const fresh = report2.resolveItemQuantBasis({ ...base });
    if (String(fresh.basisText).includes('修复前口径')) {
      errs.push('没有存量旧口径的项却挂了旧口径说明');
    }
    // 付费墙: 无量化权限时不许出现这条说明(它会暴露「这一项有金额」)
    const noQuant = report2.resolveItemQuantBasis({ ...base, recordedNarrative: OLD_TERM, quantified: false });
    if (String(noQuant.basisText).includes('修复前口径')) {
      errs.push('无量化权限时仍印出旧口径说明');
    }
  }
  return errs;
}

console.log('');
console.log('▶ 2 登记表质量(逐条)');
{
  const errs = checkRegistry(ROOT);
  if (errs.length === 0) {
    ok('2.1 登记表全部合格(覆盖度 / 格式 / 占位符 / 输入口 / expr / carrier / 禁用词)');
  } else {
    bad('2.1 登记表全部合格', `${errs.length} 处问题, 首条: ${errs[0]}`);
    for (const e of errs.slice(0, 25)) console.log('      · ' + e);
  }
}

// ============================================================
// 3. 引擎行为(真跑)
// ============================================================

console.log('');
console.log('▶ 3 引擎行为(真跑)');
if (ENGINE && REPORT) {
  const { evalQuantExpr, evaluateQuantBasis, buildQuantBasisText, getQuantBasis } = ENGINE;
  const entries = ENGINE.QUANT_BASIS_ALL || [];

  // 3.1 expr 求值器
  {
    const v = evalQuantExpr('t0*t1*2', [3, 100]);
    v === 600 ? ok('3.1 expr 正常求值', 't0*t1*2 = 600') : bad('3.1 expr 正常求值', String(v));
  }
  {
    const v = evalQuantExpr('t0*(t1+1)', [2, 3]);
    v === 8 ? ok('3.2 expr 支持括号与加法') : bad('3.2 expr 支持括号与加法', String(v));
  }
  {
    const v = evalQuantExpr('t9*2', [1]);
    v === null ? ok('3.3 expr 拒绝越界下标 t9') : bad('3.3 expr 拒绝越界下标 t9', String(v));
  }
  {
    const v = evalQuantExpr('process.exit(1)', [1]);
    v === null ? ok('3.4 expr 拒绝非白名单字符(不 eval)') : bad('3.4 expr 拒绝非白名单字符(不 eval)', String(v));
  }
  {
    const v = evalQuantExpr('1/0', [1]);
    v === null ? ok('3.5 expr 拒绝除法(未开放的口子就不开)') : bad('3.5 expr 拒绝除法', String(v));
  }
  {
    // ⚠ 小数字面量: 系数常是小数(如滞纳金日万分之五 0.0005)。
    //   只认整数的话整条式子作废, 金额静默变 0 —— 客户复算对不上。
    const v = evalQuantExpr('t0*0.0005', [100000]);
    v === 50 ? ok('3.5b expr 支持小数字面量', '100000*0.0005 = 50') : bad('3.5b expr 支持小数字面量', String(v));
  }
  {
    const v = evalQuantExpr('t0*1.5', [100]);
    v === 150 ? ok('3.5c expr 支持法定小数系数(150%)') : bad('3.5c expr 支持法定小数系数', String(v));
  }

  // 3.6 缺基数 → 金额 0, 公式里写「未填」
  {
    const entry =
      entries.find((e) => e.kind !== 'recognition' && e.terms.length > 0 && e.carrier) || null;
    if (!entry) {
      bad('3.6 缺基数时不出金额', '登记表里没有可测的金额类条目');
    } else {
      const ev = evaluateQuantBasis(entry, { compliant: false }, { headcount: 0, avgSalaryCents: 0 });
      const noNumbers = ev.amountCents === 0 && ev.substituted.includes('未填');
      noNumbers
        ? ok('3.6 缺基数时金额为 0 且公式里写「未填」')
        : bad('3.6 缺基数时金额为 0 且公式里写「未填」', JSON.stringify(ev).slice(0, 200));
    }
  }

  // 3.7 判定合规 → 不产生敞口
  {
    const entry =
      entries.find((e) => e.kind !== 'recification' && e.kind !== 'recognition' && e.terms.length > 0) ||
      null;
    if (!entry) {
      bad('3.7 判定合规时不产生敞口', '登记表里没有可测的金额类条目');
    } else {
      const assumption = { headcount: 10, avgSalaryCents: 800000 };
      const answer = { compliant: true };
      for (const t of entry.terms) {
        if (t.from === 'answer') answer[t.key] = t.unit === '元' ? 1000000 : 3;
      }
      const ev = evaluateQuantBasis(entry, answer, assumption);
      const resolved = REPORT.resolveItemQuantBasis({
        module: entry.module,
        chapter: entry.chapter,
        orderIndex: entry.orderIndex,
        impactKey: null,
        answer,
        assumption,
        quantified: true,
      });
      ev.amountCents > 0 && resolved.amountCents === 0
        ? ok('3.7 判定合规时该项不产生敞口(引擎算出值, 汇总时归零)')
        : bad(
            '3.7 判定合规时该项不产生敞口',
            `engine=${ev.amountCents} resolved=${resolved.amountCents}`,
          );
    }
  }

  // 3.8 无量化权限 → 只给结构, 不含数值
  {
    const entry =
      entries.find((e) => e.kind !== 'recognition' && e.terms.length > 0) || entries[0];
    const assumption = { headcount: 10, avgSalaryCents: 800000 };
    const answer = { compliant: false };
    for (const t of entry.terms) {
      if (t.from === 'answer') answer[t.key] = t.unit === '元' ? 1000000 : 3;
    }
    const text = buildQuantBasisText(entry, answer, assumption, { quantified: false });
    const leak = /[¥￥]\s?\d|\d{4,}/.test(text);
    !leak
      ? ok('3.8 无量化权限时只给公式结构', text.slice(0, 50))
      : bad('3.8 无量化权限时只给公式结构', '泄漏了数值: ' + text.slice(0, 120));
  }

  // 3.9 有量化权限 → 公式里出现代入值
  {
    const entry =
      entries.find((e) => e.kind !== 'recognition' && e.terms.length > 0) || entries[0];
    const assumption = { headcount: 10, avgSalaryCents: 800000 };
    const answer = { compliant: false };
    for (const t of entry.terms) {
      if (t.from === 'answer') answer[t.key] = t.unit === '元' ? 1000000 : 3;
    }
    const text = buildQuantBasisText(entry, answer, assumption, { quantified: true });
    text.includes('计算依据')
      ? ok('3.9 有量化权限时公式带代入值')
      : bad('3.9 有量化权限时公式带代入值', text.slice(0, 120));
  }

  // 3.10 每一项都能解析出「计算依据」文本(不抛异常、不为空)
  {
    let empty = 0;
    for (const e of entries) {
      const r = REPORT.resolveItemQuantBasis({
        module: e.module,
        chapter: e.chapter,
        orderIndex: e.orderIndex,
        impactKey: null,
        answer: { compliant: false },
        assumption: { headcount: 5, avgSalaryCents: 500000 },
        quantified: true,
      });
      if (!r.basisText || !r.basisText.trim()) empty++;
    }
    empty === 0
      ? ok('3.10 全部登记项都能解析出非空的计算依据', `${entries.length} 条`)
      : bad('3.10 全部登记项都能解析出非空的计算依据', `${empty} 条为空`);
  }

  // 3.11 存量报告: 公式算得出金额、但没进过总额 → 必须讲清楚, 不能让客户以为报告算错了
  {
    const entry =
      entries.find((e) => e.kind !== 'recognition' && e.terms.length > 0 && e.carrier) || null;
    if (!entry) {
      bad('3.11 存量报告的金额口径提示', '登记表里没有可测的金额类条目');
    } else {
      const assumption = { headcount: 10, avgSalaryCents: 800000 };
      const answer = { compliant: false };
      for (const t of entry.terms) {
        if (t.from === 'answer') answer[t.key] = t.unit === '元' ? 1000000 : 3;
      }
      const recorded = REPORT.resolveItemQuantBasis({
        module: entry.module,
        chapter: entry.chapter,
        orderIndex: entry.orderIndex,
        impactKey: null,
        answer,
        assumption,
        quantified: true,
        recordedCents: 0,
      });
      recorded.basisText.includes('未计入')
        ? ok('3.11 存量报告写清「未计入总额」')
        : bad('3.11 存量报告写清「未计入总额」', recorded.basisText.slice(0, 160));
    }
  }

  // 3.12 每一项(定性 + 定量)都要有「计算依据: 」，且不漏出 markdown 星号
  {
    const errs = checkBehavior(ROOT);
    errs.length === 0
      ? ok('3.12 每一项都有「计算依据: 」且无 markdown 星号')
      : bad('3.12 每一项都有「计算依据: 」且无 markdown 星号', errs.slice(0, 3).join(' | '));
  }

  // 3.13 登记项算出的敞口必须并进报告总额(否则「这一项 ¥X」与「合计 ¥Y」对不上)
  {
    const eng = loadTs(ROOT, REL.impact);
    const assumption = {
      revenueCents: 100000000,
      grossMargin: 0.4,
      headcount: 10,
      avgSalaryCents: 800000,
      industryCode: 'general',
      estimatedGrossProfitCents: 40000000,
      estimatedNetProfitCents: 16000000,
    };
    const withQuant = eng.summarizeRun({
      assumption,
      items: [
        {
          impactKey: 'labour_qualitative',
          riskLevel: 'HIGH',
          answer: { compliant: false },
          quantAmountCents: 12345,
          quantNarrative: '本项敞口按「计算依据」栏登记的量化公式计算',
        },
      ],
    });
    const without = eng.summarizeRun({
      assumption,
      items: [{ impactKey: 'labour_qualitative', riskLevel: 'HIGH', answer: { compliant: false } }],
    });
    withQuant.totalImpactCents === 12345 && without.totalImpactCents === 0
      ? ok('3.13 登记项的敞口并进了报告总额', '并入后 12345 / 不并入 0')
      : bad(
          '3.13 登记项的敞口并进了报告总额',
          `并入后=${withQuant.totalImpactCents} 不并入=${without.totalImpactCents}`,
        );
    // 付费墙: 金额必须落在 result.impactCents / result.narrative 里(脱敏只清这两个)
    const bd = withQuant.breakdown[0];
    bd && bd.result && bd.result.impactCents === 12345 && String(bd.result.narrative).includes('计算依据')
      ? ok('3.13b breakdown 里金额与口径都在受脱敏保护的位置')
      : bad('3.13b breakdown 里金额/口径不在受脱敏保护的位置', JSON.stringify(bd && bd.result));
  }
} else {
  bad('3 引擎行为(真跑)', '引擎没载入成功');
}

// ============================================================
// 4. 接线
// ============================================================

console.log('');
console.log('▶ 4 接线');

function expectCode(rel, mustHave, label) {
  const code = readCode(ROOT, rel);
  if (code === null) return bad(label, '文件不存在: ' + rel);
  const missing = mustHave.filter((s) => !code.includes(s));
  missing.length === 0
    ? ok(label)
    : bad(label, '缺: ' + missing.join(' | ').slice(0, 160));
}

expectCode(
  REL.page,
  ['计算依据', 'resolveItemQuantBasis', 'quantBasisByAnswerId'],
  '4.1 报告页有「计算依据」栏并接引擎',
);
// ⚠ 导出层只写 `it.quantBasis` —— 「计算依据: 」前缀由 quantBasis **自带**
//   (定性与定量统一在解析层加), 导出层再加一遍就会印成「计算依据: 计算依据: …」。
//   文本层里真的印没印, 由站外验收(渲染 DOCX 后逐条核对)把关。
expectCode(REL.docx, ['quantBasis'], '4.2 docx 导出印计算依据');
expectCode(REL.pdf, ['quantBasis'], '4.3 PDF 导出印计算依据');
expectCode(
  REL.audit,
  ['resolveItemQuantBasis', 'quantAmountCents'],
  '4.4 审核写入按登记公式算敞口',
);
expectCode(
  REL.seed,
  ['getQuantBasisFields', 'renderQuantFormulaTemplate', 'onlyWhenNonCompliant'],
  '4.5 seed 合并基数输入并写公式',
);
expectCode(
  REL.runner,
  ['onlyWhenNonCompliant'],
  '4.6 审核表单只在「不合规」时展开基数字段',
);
expectCode(
  REL.report,
  ['resolveItemQuantBasis', 'getQuantBasis'],
  '4.7 解析层按项取登记公式',
);

// ⚠ quantBasis **自带**「计算依据: 」前缀 —— 导出层不许再加一遍
//   (否则会印成「计算依据: 计算依据: …」, 站外验收抓过一次)。
for (const [rel, label] of [
  [REL.docx, '4.8 docx 不重复加「计算依据: 」前缀'],
  [REL.pdf, '4.9 PDF 不重复加「计算依据: 」前缀'],
]) {
  const code = readCode(ROOT, rel);
  if (code === null) {
    bad(label, '文件不存在: ' + rel);
    continue;
  }
  const dup = /计算依据:\s*\$\{\s*it\.quantBasis\s*\}/.test(code);
  dup ? bad(label, '导出层又加了一遍前缀') : ok(label);
}

// ============================================================
// 5. 客户可见文案: 不许再出现「未配置量化公式」
// ============================================================

console.log('');
console.log('▶ 5 客户可见文案');
{
  // 例外: 存量旧口径的识别标记(只在 report-estimate-basis.ts 与本守卫里)
  const ALLOW = ['src/lib/report-estimate-basis.ts', 'tests/unit/quant-basis.test.cjs'];
  const offenders = [];
  const scanDirs = ['src', 'prisma'];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(ts|tsx|js|jsx)$/.test(name)) continue;
      const rel = full.split(path.sep).join('/');
      if (ALLOW.includes(rel)) continue;
      const code = stripComments(fs.readFileSync(full, 'utf8'));
      if (code.includes('未配置量化公式')) offenders.push(rel);
    }
  };
  for (const d of scanDirs) {
    const p = path.join(ROOT, d);
    if (fs.existsSync(p)) walk(p);
  }
  offenders.length === 0
    ? ok('5.1 源码里已无「未配置量化公式」', '注释里的历史说明已剥除后不计入')
    : bad('5.1 源码里已无「未配置量化公式」', offenders.join(', '));
}

// ============================================================
// 6. 反证: 改坏的副本必须被抓出来
// ============================================================

console.log('');
console.log('▶ 6 反证: 改坏的副本必须被抓出来');

function expectCaught(label, rel, fn, mustMention) {
  const root = makeRoot(ALL_FILES);
  try {
    mutate(root, rel, fn);
  } catch (e) {
    bad(label, '改坏副本失败: ' + e.message);
    return;
  }
  const errs = checkRegistry(root);
  const hit = errs.some((e) => e.includes(mustMention));
  hit
    ? ok(label, errs.find((e) => e.includes(mustMention)).slice(0, 90))
    : bad(label, '检查没有报错: ' + JSON.stringify(errs.slice(0, 3)));
}

// 反证1: 把某条公式清空 → 必须报红
expectCaught(
  '反证1 公式清空后报红',
  REL.regLabour,
  (s) => {
    const m = s.match(/formula:\s*'([^']*)'/);
    if (!m) throw new Error('没找到 formula 锚点');
    return replaceAll(s, m[0], "formula: ''");
  },
  '公式为空',
);

// 反证2: 删掉一条登记 → 覆盖度报红
expectCaught(
  '反证2 删掉一条登记后报红',
  REL.regTax,
  (s) => {
    const start = s.indexOf("  {\n    module: 'tax',");
    if (start < 0) throw new Error('没找到条目起点');
    const end = s.indexOf('\n  },\n', start);
    if (end < 0) throw new Error('没找到条目终点');
    return s.slice(0, start) + s.slice(end + '\n  },\n'.length);
  },
  '没有登记计算依据',
);

// 反证3: expr 引用越界下标 → 必须报红
expectCaught(
  '反证3 expr 越界后报红',
  REL.regContract,
  (s) => {
    const m = s.match(/expr:\s*'([^']*t\d+[^']*)'/);
    if (!m) throw new Error('没找到带 tN 的 expr');
    return replaceAll(s, m[0], "expr: 't99*2'");
  },
  'expr',
);

// 反证4: 同一敞口出现两个 carrier → 必须报红
expectCaught(
  '反证4 同一敞口两个承载项后报红',
  REL.regIndustry,
  (s) => {
    const m = s.match(/exposureKey:\s*'([^']*)',\s*\n(\s*)carrier:\s*false,/);
    if (!m) throw new Error('没找到 carrier: false 的锚点');
    return replaceAll(s, m[0], m[0].replace('carrier: false', 'carrier: true'));
  },
  '承载项',
);

// 反证5: 识别类给了 expr → 必须报红
expectCaught(
  '反证5 识别类给了 expr 后报红',
  REL.regLabour,
  (s) => {
    const m = s.match(/expr:\s*null,/);
    if (!m) throw new Error('没找到 expr: null 的锚点');
    return replaceAll(s, m[0], "expr: 't0*1',");
  },
  'expr 必须是 null',
);

// 反证6: 公式里塞进禁用词 → 必须报红
expectCaught(
  '反证6 公式里塞禁用词后报红',
  REL.regContract,
  (s) => {
    const m = s.match(/formula:\s*'([^']*)'/);
    if (!m) throw new Error('没找到 formula 锚点');
    return replaceAll(s, m[0], "formula: '" + m[1] + " 未配置量化公式'");
  },
  '禁用词',
);

// 反证7: 公式里去掉法条原文 → 必须报红
expectCaught(
  '反证7 公式里去掉法条原文后报红',
  REL.regTax,
  (s) => {
    const m = s.match(/legalBasis:\s*\[([^\]]*)\]/);
    if (!m) throw new Error('没找到 legalBasis 锚点');
    const law = /'([^']*)'/.exec(m[1]);
    if (!law) throw new Error('legalBasis 里没有法条');
    return replaceAll(s, law[1], '《测试法》第1条');
  },
  '法条',
);

// 反证8: 基数没有输入口 → 必须报红
expectCaught(
  '反证8 基数来源写错后报红',
  REL.regIndustry,
  (s) => {
    const m = s.match(/from: 'answer'/);
    if (!m) throw new Error('没找到 term 的 from 锚点');
    return replaceAll(s, m[0], "from: 'nowhere'");
  },
  'from 非法',
);

// 反证9: 公式里去掉占位符 → 必须报红(占位符 ↔ terms 必须一一对应)
expectCaught(
  '反证9 公式去掉占位符后报红',
  REL.regLabour,
  (s) => {
    const m = s.match(/\{([A-Za-z0-9_]+)\}/);
    if (!m) throw new Error('没找到占位符锚点');
    return replaceAll(s, m[0], '基数');
  },
  '没有在公式里出现',
);

/** 行为层的反证: 改坏后 checkBehavior 必须报错 */
function expectBehaviorCaught(label, rel, fn, mustMention) {
  const root = makeRoot(ALL_FILES);
  try {
    mutate(root, rel, fn);
  } catch (e) {
    bad(label, '改坏副本失败: ' + e.message);
    return;
  }
  const errs = checkBehavior(root);
  const hit = errs.some((e) => e.includes(mustMention));
  hit
    ? ok(label, errs.find((e) => e.includes(mustMention)).slice(0, 90))
    : bad(label, '检查没有报错: ' + JSON.stringify(errs.slice(0, 3)));
}

// 反证10: 去掉公式里的 markdown 星号剥离 → 必须报红(报告会原样印出 **)
expectBehaviorCaught(
  '反证10 不剥 markdown 星号后报红',
  REL.engine,
  (s) => {
    const m = s.match(/\.replace\(\/\\\*\\\*\/g, ''\)/);
    if (!m) throw new Error('没找到剥离 ** 的锚点');
    return replaceAll(s, m[0], ".replace(/__nothing__/g, '')");
  },
  'markdown 星号',
);

// 反证11: 定量项少写「计算依据: 」前缀 → 必须报红(定性/定量读法必须一致)
expectBehaviorCaught(
  '反证11 定量项丢掉前缀后报红',
  REL.report,
  (s) => {
    const m = s.match(/`计算依据: \$\{normalizeFormulaForDisplay\(raw\)\}`/);
    if (!m) throw new Error('没找到前缀锚点');
    return replaceAll(s, m[0], '`${normalizeFormulaForDisplay(raw)}`');
  },
  '前缀',
);

// 反证12: 导出层又加一遍前缀 → 必须报红(「计算依据: 计算依据: …」)
{
  const root = makeRoot(ALL_FILES);
  try {
    mutate(root, REL.docx, (s) => {
      const m = s.match(/text: it\.quantBasis,/);
      if (!m) throw new Error('没找到 docx 渲染锚点');
      return replaceAll(s, m[0], 'text: `计算依据: ${it.quantBasis}`,');
    });
  } catch (e) {
    bad('反证12 导出层重复加前缀后报红', '改坏副本失败: ' + e.message);
  }
  if (fs.existsSync(path.join(root, REL.docx))) {
    const code = readCode(root, REL.docx) || '';
    const dup = /计算依据:\s*\$\{\s*it\.quantBasis\s*\}/.test(code);
    dup
      ? ok('反证12 导出层重复加前缀后报红', 'docx 又加了一遍前缀')
      : bad('反证12 导出层重复加前缀后报红', '检查没有报错');
  }
}

// 反证13: 逐项的旧口径说明被删掉 → 必须报红(旧金额配新公式, 两列自相矛盾)
expectBehaviorCaught(
  '反证13 逐项旧口径说明被删掉后报红',
  REL.report,
  (s) => {
    const m = s.match(/本项金额按修复前口径计算/);
    if (!m) throw new Error('没找到逐项旧口径说明锚点');
    return replaceAll(s, m[0], '本项金额按旧口径算');
  },
  '修复前口径',
);

rmrf(WORK);

// ============================================================
// 收尾
// ============================================================

console.log('');
console.log('─'.repeat(60));
console.log(`通过 ${PASS} / 失败 ${FAIL}`);
process.exit(FAIL === 0 ? 0 : 1);
