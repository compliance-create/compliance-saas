#!/usr/bin/env node
// =====================================================
// 税务模块依据 + 量化口径守卫 (2026-12-02, 第十九版 · 第 2 步)
// =====================================================
// 守什么:
//   ① **依据规范形式**: 税务清单 20 项的 58 条 legalBasis 原来是**中文条号**
//      (「《增值税法》第二十三条」), 与劳动/合同模块的阿拉伯体例分叉,
//      而且有 12 条**无条号**依据(其中「《印花税法》所附税目税率表」在
//      canonicalizeCitation 归一时会被**整段吃掉** → 变成「《印花税法》」, 依据信息丢失)。
//      本守卫把体例钉死: 规范形式 + 幂等 + 阿拉伯条号 + 不越界 + 无泛指 + 不丢信息。
//   ② **量化口径**: 2026-12-02 实测 —— 税务模块 20 项在规则表里**一条规则都没有**:
//      6 个 impactKey 是**悬空引用**, 另外 14 项没挂 key → 20/20 全走
//      fallbackByRisk 兜底(净利 × 0.5%/0.1%/0.02%), 报告里印的是
//      「按风险等级粗估(未配置具体量化公式)」。也就是说 tax-engine.ts 里那三个
//      真计算器**从来没接进审核报告**。本守卫要求: 每项都挂真实规则、
//      定量规则恰好 1 个承载项、零输入不造金额。
//      (2026-12-03: 该兜底公式已整体删除 —— 找不到规则现在金额恒为 0,
//       文案标记「未挂载量化规则」。)
//   ③ **敞口口径**: 税务算的是「该交的税」—— 合规经营时那笔钱**本来就要交**,
//      是成本不是敞口。所以**只有审核判定为不合规时才计敞口**。
//      漏了这条闸门, 合规客户会被算出「损失」—— 本守卫把它钉死。
//   ④ **不许自造口径**: tax-engine 曾写死一份自制的「限制类行业清单」
//      (金融业/房地产/建筑业/娱乐业) —— 优惠公告**并未列举任何行业**,
//      平台一句话可能让客户多缴税。本守卫要求源码里不得再出现这种清单。
//   ⑤ **报告文案层**(2026-12-02 报告预览探针抓出来的, 结构守卫抓不到):
//      · 法定应纳税额**不得按风险等级折算**(合同/劳动的「敞口×概率」概念不适用于税);
//      · 数据「没填」不得说成「不满足」(否则客户以为自己不符合小微利);
//      · keyPoints 的 `**重点**` 必须真加粗, 不能在答题页原样显示成星号。
//
// 判定全部写成**纯函数**(数据进、错误列表出), 反证时喂坏数据断言真会报错。
//
// 用法: node tests/unit/tax-quant.test.cjs [项目根目录]
// =====================================================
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
const WORK = path.join(os.tmpdir(), 'zq-tax-quant-' + process.pid);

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

// ============================================================
// 1. 编译 + 载入真实模块
// ============================================================
console.log('▶ 1 载入: 编译真实的 TS 模块并 require');
rmrf(WORK);
fs.mkdirSync(WORK, { recursive: true });

const OUT = path.join(WORK, 'out');
const FILES = [
  'src/lib/law-registry.ts',
  'src/lib/data/tax-items.ts',
  'src/lib/tax-engine.ts',
  'src/lib/impact-engine.ts',
];

let M = null;
try {
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(
    process.execPath,
    [
      tsc,
      '--outDir',
      OUT,
      '--rootDir',
      path.join(ROOT, 'src'),
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--moduleResolution',
      'node',
      '--skipLibCheck',
      '--esModuleInterop',
      '--resolveJsonModule',
      ...FILES.map((f) => path.join(ROOT, f)),
    ],
    { cwd: ROOT, stdio: 'pipe' },
  );
  const req = (rel) => require(path.join(OUT, rel));
  M = {
    registry: req('lib/law-registry.js'),
    tax: req('lib/data/tax-items.js'),
    taxEngine: req('lib/tax-engine.js'),
    engine: req('lib/impact-engine.js'),
  };
  ok('编译并载入 4 个模块', FILES.length + ' 个文件');
} catch (e) {
  bad('编译/载入失败', (e && e.message ? e.message : String(e)).slice(0, 400));
}

if (!M) {
  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
  console.log('════════════════════════════════');
  process.exit(1);
}

const REG = M.registry;
const ITEMS = M.tax.taxItems;
const TAX_ENGINE = M.taxEngine;
const ENGINE = M.engine;
const TAX_SRC = fs.readFileSync(path.join(ROOT, 'src/lib/tax-engine.ts'), 'utf8');
const ITEMS_SRC = fs.readFileSync(path.join(ROOT, 'src/lib/data/tax-items.ts'), 'utf8');
const AUDIT_RUNNER_SRC = fs.readFileSync(path.join(ROOT, 'src/components/modules/AuditRunner.tsx'), 'utf8');

const ASSUMPTION = {
  revenueCents: 100000000,
  grossMargin: 0.4,
  headcount: 20,
  avgSalaryCents: 10000000,
  industryCode: 'general',
  estimatedGrossProfitCents: 40000000,
  estimatedNetProfitCents: 16000000,
};

// ============================================================
// 2. 判定函数(全部是纯函数: 数据进、错误列表出)
// ============================================================

/** 一部规范一个数组元素 —— 不得用「;」拼多部规范 */
const MULTI_NORM = /[;；]/;
/** 中文条号(税务模块原来全是这个体例) */
const CN_ARTICLE = /第[一二三四五六七八九十百零〇]+条/;
/** 规范形式: 《规范名》 + 可选「第N条」(阿拉伯) */
const CANON_RE = /^《[^《》]+》(第\d+条)?$/;
/** 泛指依据(不许出现) */
const VAGUE_WORDS = ['相关单行法', '最高法相关规定', '相关规定', '有关法律法规', '相关法律'];

/**
 * 2.1 每条依据都必须是规范形式, 且**归一幂等**
 *
 * ⚠ 幂等 = canonicalizeCitation(b) === b。
 *   归一会吃掉「编辑说明/文号」, 所以「已是规范形式」等价于「归一后不变」。
 */
function checkCanonicalForm(items, reg) {
  const errs = [];
  for (const it of items) {
    for (const b of it.legalBasis || []) {
      const canon = reg.canonicalizeCitation(b);
      if (!canon) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${b}」 —— 认不出规范名, 归一不了`);
        continue;
      }
      if (canon !== b) {
        errs.push(
          `${it.chapter}::${it.orderIndex} 「${b}」 —— 不是规范形式, 归一后是「${canon}」`,
        );
      }
      if (!CANON_RE.test(b)) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${b}」 —— 规范形式必须是「《规范名》第N条」`);
      }
      if (CN_ARTICLE.test(b)) {
        errs.push(
          `${it.chapter}::${it.orderIndex} 「${b}」 —— 条号用中文, 与劳动/合同模块体例分叉, 必须用阿拉伯`,
        );
      }
      if (MULTI_NORM.test(b)) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${b}」 —— 一部规范一个数组元素, 不得用「;」拼多部`);
      }
    }
  }
  return errs;
}

/**
 * 2.2 归一后**不得丢信息**
 *
 * ⚠ 这条是为「《印花税法》所附税目税率表」准备的:
 *   canonicalizeCitation 只认「《》里的规范名」, 尾部的「所附税目税率表」
 *   不是圆括号括注 → 会被**整段丢掉**, 归一后变成「《印花税法》」。
 *   依据少了内容, 等于说「这条的依据是整个印花税法」—— 不精确。
 */
function checkNoLostInfo(items, reg) {
  const errs = [];
  for (const it of items) {
    for (const b of it.legalBasis || []) {
      const canon = reg.canonicalizeCitation(b);
      if (canon && canon.length < b.length) {
        errs.push(
          `${it.chapter}::${it.orderIndex} 「${b}」 —— 归一后变成「${canon}」, 依据信息被吃掉`,
        );
      }
    }
  }
  return errs;
}

/** 2.3 依据引用的规范必须现行有效、已核实, 条号不得越界 */
function checkBasisUsable(items, reg) {
  const errs = [];
  for (const it of items) {
    for (const b of it.legalBasis || []) {
      const parsed = reg.parseCitation(b);
      if (!parsed.ok || !parsed.lawName) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${b}」 —— 解析不了`);
        continue;
      }
      const entry = reg.getLawEntry(parsed.lawName);
      if (!entry) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${b}」 —— 规范不在统一法条表里`);
        continue;
      }
      if (!reg.isLawUsable(parsed.lawName)) {
        errs.push(
          `${it.chapter}::${it.orderIndex} 「${b}」 —— 引用了**不可作依据**的规范(状态 ${entry.status})`,
        );
      }
      if (entry.verified === false) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${b}」 —— 规范状态未核实, 不许当依据`);
      }
      const arts = parsed.articles || [];
      if (entry.articleCount && arts.length) {
        for (const a of arts) {
          if (a > entry.articleCount) {
            errs.push(
              `${it.chapter}::${it.orderIndex} 「${b}」 —— 条号越界: ${reg.lawDisplayName(entry) || parsed.lawName}只有 ${entry.articleCount} 条, 引用了 第${a}条`,
            );
          }
        }
      }
    }
  }
  return errs;
}

/** 2.4 不得有泛指依据 */
function checkNoVagueBasis(items) {
  const errs = [];
  for (const it of items) {
    for (const b of it.legalBasis || []) {
      for (const w of VAGUE_WORDS) {
        if (b.indexOf(w) !== -1) {
          errs.push(`${it.chapter}::${it.orderIndex} 「${b}」 —— 「${w}」不是法律依据`);
        }
      }
    }
  }
  return errs;
}

/**
 * 2.5 **每一项都必须挂真实的规则** —— 税务模块不允许再有项落进兜底
 *
 * ⚠ 旧兜底公式(净利 × 0.5%/0.1%/0.02%)是「按风险等级粗估」,
 *   与税务的法定税率/门槛毫无关系 —— 那是凭空造钱。
 *   (2026-12-03 该兜底已整体删除; 但本守卫仍要求每项都挂真实规则 ——
 *    挂不上的话, 报告里印的是「未挂载量化规则」, 读起来像漏配。)
 */
function checkMounts(items, engine) {
  const errs = [];
  const carriers = new Map();
  for (const it of items) {
    if (!it.impactKey) {
      errs.push(
        `${it.chapter}::${it.orderIndex} 「${it.title}」 —— 没挂 impactKey, 会走兜底公式凭空造金额`,
      );
      continue;
    }
    const rule = engine.getRule(it.impactKey);
    if (!rule) {
      errs.push(
        `${it.chapter}::${it.orderIndex} 「${it.title}」 —— impactKey「${it.impactKey}」在规则表里不存在`,
      );
      continue;
    }
    if (rule.module !== 'tax') {
      errs.push(
        `${it.chapter}::${it.orderIndex} 「${it.title}」 —— 挂的是 ${rule.module} 模块的规则「${it.impactKey}」`,
      );
      continue;
    }
    if (rule.qualitative) continue;
    carriers.set(it.impactKey, (carriers.get(it.impactKey) || 0) + 1);
  }
  for (const [k, n] of carriers) {
    if (n !== 1) {
      errs.push(`规则「${k}」被挂了 ${n} 项 —— 同一笔敞口只能估一次钱, 定量规则必须恰好 1 个承载项`);
    }
  }
  for (const rule of Object.values(engine.impactRegistry)) {
    if (rule.module !== 'tax' || rule.qualitative) continue;
    if (!carriers.has(rule.key)) {
      errs.push(`规则「${rule.key}」没有任何承载项 —— 挂了却不生效`);
    }
  }
  return errs;
}

/**
 * 2.6 承载项的表单字段必须与规则读取的输入**严格对应**
 *
 *   ① 规则读取的每个输入, 表单里都要有(用户得有地方填);
 *   ② 表单里的每个字段(除 compliant/note), 规则都得用得上 ——
 *      **客户填了以为有影响, 实际没影响, 那是骗人**。
 */
const META_FIELDS = new Set(['compliant', 'note']);
function checkCarrierSchema(items, engine) {
  const errs = [];
  for (const it of items) {
    if (!it.impactKey) continue;
    const rule = engine.getRule(it.impactKey);
    if (!rule || rule.module !== 'tax') continue;
    const declared = Object.keys(it.answerSchema || {});
    const used = new Set((rule.inputs || []).map((i) => i.key));
    for (const key of used) {
      if (!declared.includes(key)) {
        errs.push(
          `${it.chapter}::${it.orderIndex} 「${it.title}」 —— 规则「${rule.key}」要读 ${key}, 表单里没有这个输入`,
        );
      }
    }
    for (const key of declared) {
      if (META_FIELDS.has(key)) continue;
      if (!used.has(key)) {
        errs.push(
          `${it.chapter}::${it.orderIndex} 「${it.title}」 —— 表单字段 ${key} 没有任何规则会用它`,
        );
      }
    }
  }
  return errs;
}

/**
 * 2.7 规则元数据自洽
 *   ① compute 真的读了每个 input;
 *   ② formula 逐项提到每个 input 的标签(客户按 formula 复算要对得上);
 *   ③ **基数输入的默认值必须是 0**(基数不填就不该有任何数字);
 *   ④ defaults 里不许有 inputs 之外的键;
 *   ⑤ **税务规则的比率/门槛不允许有默认值** —— 税率与门槛都是法定值,
 *      一旦出现「典型值假设」, 报告里的税额就是编的。
 */
function checkRuleMetadata(rules) {
  const errs = [];
  for (const rule of rules) {
    if (rule.module !== 'tax') continue;
    const inputs = rule.inputs || [];
    const src = String(rule.compute);
    for (const inp of inputs) {
      if (!src.includes('answer.' + inp.key)) {
        errs.push(`规则「${rule.key}」声明了输入 ${inp.key}, 但 compute 里没读它`);
      }
      if (!String(rule.formula || '').includes(inp.label)) {
        errs.push(
          `规则「${rule.key}」的 formula 没提到「${inp.label}」 —— 客户按 formula 复算会对不上`,
        );
      }
      const d = (rule.defaults || {})[inp.key];
      if (inp.base && d !== undefined && d !== 0) {
        errs.push(
          `规则「${rule.key}」的基数输入 ${inp.key} 默认值是 ${d} —— 基数默认值必须为 0, 否则零输入就造金额`,
        );
      }
      if (!inp.base && d !== undefined) {
        errs.push(
          `规则「${rule.key}」的输入 ${inp.key} 声明了默认值 ${d} —— 税务口径的税率与门槛是法定值, 不允许「典型值假设」`,
        );
      }
    }
    for (const key of Object.keys(rule.defaults || {})) {
      if (!inputs.some((i) => i.key === key)) {
        errs.push(`规则「${rule.key}」声明了默认值 ${key}, 但没有对应的输入 —— 声明了没人用的默认值`);
      }
    }
  }
  return errs;
}

/** 2.8 定性规则必须真的恒返回 0 */
function checkQualitativeZero(rules) {
  const errs = [];
  for (const rule of rules) {
    if (rule.module !== 'tax' || !rule.qualitative) continue;
    const r = rule.compute({
      assumption: ASSUMPTION,
      answer: {
        monthly_sales_cents: 100000000,
        annual_taxable_income_cents: 100000000,
        contract_amount_cents: 100000000,
        headcount: 100,
        total_assets_cents: 100000000,
        contract_type: 'property_lease',
        taxpayer_type: 'small_scale',
        compliant: false,
      },
      riskLevel: 'HIGH',
    });
    if (r.impactCents !== 0) {
      errs.push(`规则「${rule.key}」标了定性, 却算出金额 ${r.impactCents}`);
    }
  }
  return errs;
}

/** 2.9 **零输入不造金额** */
function checkZeroInput(items, engine) {
  const errs = [];
  for (const it of items) {
    if (!it.impactKey) continue;
    const r = engine.computeImpact(it.impactKey, it.riskLevel, ASSUMPTION, {});
    if (r.impactCents !== 0) {
      errs.push(
        `${it.chapter}::${it.orderIndex} 「${it.title}」 —— 零输入却算出 ${r.impactCents} 分`,
      );
    }
    // ⚠ 2026-12-03: 兜底公式已删除, 现在找不到规则 → 金额 0,
    //   文案标记是「未挂载量化规则」(定性规则的文案是「未配置量化公式」——
    //   差一个词, 但一个说"漏配了"、一个说"本来就是识别项")。
    //   ⚠ 这个字串必须是**唯一标记**: 换成「未配置量化公式」的话,
    //   所有定性项都会被误判成漏配 → 守卫恒红; 换成别的字串则可能恒绿。
    if (String(r.narrative).indexOf('未挂载量化规则') !== -1) {
      errs.push(
        `${it.chapter}::${it.orderIndex} 「${it.title}」 —— 落进了兜底分支(未挂载量化规则)`,
      );
    }
  }
  return errs;
}

/**
 * 2.10 **敞口闸门: 合规/未判定 → 金额恒为 0**
 *
 * ⚠ 税务算的是「该交的税」—— 合规经营时那笔钱本来就要交, 是成本不是敞口。
 *   只有审核判定为**不合规**时才计敞口; 漏了这条, 合规客户会被算出「损失」。
 */
function checkCompliantGate(items, engine) {
  const errs = [];
  const full = {
    monthly_sales_cents: 20000000,
    annual_taxable_income_cents: 100000000,
    contract_amount_cents: 100000000,
    headcount: 100,
    total_assets_cents: 100000000,
    contract_type: 'property_lease',
    taxpayer_type: 'small_scale',
  };
  for (const it of items) {
    if (!it.impactKey) continue;
    const rule = engine.getRule(it.impactKey);
    if (!rule || rule.module !== 'tax' || rule.qualitative) continue;
    for (const [label, extra] of [
      ['判定为合规', { compliant: true }],
      ['未判定', {}],
    ]) {
      const r = engine.computeImpact(it.impactKey, it.riskLevel, ASSUMPTION, { ...full, ...extra });
      if (r.impactCents !== 0) {
        errs.push(
          `${it.chapter}::${it.orderIndex} 「${it.title}」 —— ${label}却算出 ${r.impactCents} 分(该交的税是成本, 不是敞口)`,
        );
      }
    }
  }
  return errs;
}

/** 2.11 闸门必须有牙齿: 判定为不合规时**要算得出**金额 */
function checkCompliantGateHasTeeth(items, engine) {
  const errs = [];
  const carriers = [
    ['vat_exemption_check', { monthly_sales_cents: 20000000, taxpayer_type: 'small_scale' }],
    ['cit_actual_rate', {
      annual_taxable_income_cents: 100000000,
      headcount: 10,
      total_assets_cents: 100000000,
    }],
    ['stamp_duty_purchase_sale', { contract_amount_cents: 100000000 }],
    ['stamp_duty_loan', { contract_amount_cents: 100000000 }],
    ['stamp_duty_others', { contract_amount_cents: 100000000, contract_type: 'property_lease' }],
  ];
  for (const [key, answer] of carriers) {
    const r = engine.computeImpact(key, 'HIGH', ASSUMPTION, { ...answer, compliant: false });
    if (!(r.impactCents > 0)) {
      errs.push(`规则「${key}」判定为不合规时算出 ${r.impactCents} 分 —— 闸门把金额全吃掉了, 规则等于没生效`);
    }
  }
  return errs;
}

/**
 * 2.12 **不许自造限制类行业清单**
 *
 * ⚠ 优惠公告只写「从事国家非限制和禁止行业」, 没有列举任何具体行业。
 *   平台自己写一份清单(金融业/房地产/建筑业/娱乐业)会让符合条件的企业
 *   被判「不能享受优惠」→ 客户多缴税(真实损失)。
 */
function checkNoFabricatedIndustry(src) {
  const errs = [];
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const hit = code.match(/['"][^'"]*(金融业|房地产业|建筑业|娱乐业)[^'"]*['"]/g);
  if (hit) {
    errs.push(`tax-engine 里出现了自造的限制类行业清单 ${hit.join(',')} —— 优惠公告未列举任何行业`);
  }
  return errs;
}

/**
 * 2.13 表单选项里的税率标签必须与引擎税率一致
 *
 * ⚠ 运输合同 0.05%(万分之五)是**已废止条例**的旧口径, 现行是万分之三。
 *   引擎算对了、标签还写着 0.05% → 用户看到的与算出来的不一样。
 */
function checkRateLabels(items, engine, taxEngine) {
  const errs = [];
  for (const it of items) {
    const schema = it.answerSchema || {};
    for (const [key, def] of Object.entries(schema)) {
      const options = (def && def.options) || [];
      for (const o of options) {
        const m = String(o.label || '').match(/\((\d*\.?\d+)%\)/);
        if (!m) continue;
        const shown = Number(m[1]);
        const meta = taxEngine.STAMP_DUTY_RATES[o.value];
        if (!meta) continue;
        const actual = meta.rate * 100;
        if (Math.abs(shown - actual) > 1e-9) {
          errs.push(
            `${it.chapter}::${it.orderIndex} 表单选项「${o.label}」写 ${shown}%, 引擎实际是 ${actual}%`,
          );
        }
      }
    }
  }
  return errs;
}

/**
 * 2.14 tax-engine 的法律依据串必须用统一条号体例(阿拉伯)
 *
 * ⚠ 这条串是**直接显示给客户**的(TaxCalculator 的「法律依据」行)。
 */
function checkEngineCitationForm(src) {
  const errs = [];
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const hits = code.match(/《[^》]+》第[一二三四五六七八九十百零〇]+条/g);
  if (hits) {
    errs.push(`tax-engine 里出现了中文条号 ${hits.join(',')} —— 与劳动/合同模块体例分叉`);
  }
  return errs;
}

/**
 * 2.15 **法定门槛与税率常量必须等于法定数字**
 *
 * ⚠⚠ 「单位错 10 倍」是本项目反复出的病: 增值税起征点、小微利资产门槛都踩过。
 *   典型形态是**注释与数值对不上** —— 旧代码注释写「300 万 = 30,000,000 分」,
 *   而 300 万元其实是 **300,000,000 分**; 照着注释写值, 门槛就小了 10 倍,
 *   年应税所得 30 万~300 万的企业会被错判成「不符合小微利」。
 *   → 本守卫拿**常数本身**跟法定数字比, 注释一律不作数。
 */
function checkStatutoryConstants(taxEngine) {
  const errs = [];
  const expect = [
    ['VAT_THRESHOLD_MONTHLY_CENTS', taxEngine.VAT_THRESHOLD_MONTHLY_CENTS, 10_000_000, '增值税起征点 按月 10 万元 = 10,000,000 分'],
    ['VAT_THRESHOLD_QUARTERLY_CENTS', taxEngine.VAT_THRESHOLD_QUARTERLY_CENTS, 30_000_000, '增值税起征点 按季 30 万元 = 30,000,000 分'],
    ['VAT_SMALL_SCALE_REDUCED_RATE', taxEngine.VAT_SMALL_SCALE_REDUCED_RATE, 0.01, '3% 征收率减按 1%'],
    ['MICRO_ACTUAL_RATE', taxEngine.MICRO_ACTUAL_RATE, 0.05, '小微利实际税负 5%(25%×20%)'],
    ['CIT_STATUTORY_RATE', taxEngine.CIT_STATUTORY_RATE, 0.25, '企业所得税法定税率 25%'],
    [
      'MICRO_LIMITS.annualTaxableIncomeCents',
      taxEngine.MICRO_LIMITS.annualTaxableIncomeCents,
      300_000_000,
      '小微利 年应纳税所得额 ≤ 300 万元 = 300,000,000 分',
    ],
    ['MICRO_LIMITS.headcount', taxEngine.MICRO_LIMITS.headcount, 300, '小微利 从业人数 ≤ 300 人'],
    [
      'MICRO_LIMITS.totalAssetsCents',
      taxEngine.MICRO_LIMITS.totalAssetsCents,
      5_000_000_000,
      '小微利 资产总额 ≤ 5000 万元 = 5,000,000,000 分',
    ],
  ];
  for (const [name, actual, want, desc] of expect) {
    if (actual !== want) {
      errs.push(`${name} = ${actual}, 应为 ${want} —— ${desc}`);
    }
  }
  const stampExpect = {
    purchase_sale: 0.0003,
    loan: 0.00005,
    property_lease: 0.001,
    property_insurance: 0.001,
    cargo_transport: 0.0003,
  };
  for (const [k, v] of Object.entries(stampExpect)) {
    const got = taxEngine.STAMP_DUTY_RATES[k];
    if (!got) {
      errs.push(`印花税税目 ${k} 不在税率表里`);
      continue;
    }
    if (got.rate !== v) {
      errs.push(`印花税税目 ${k} 税率 = ${got.rate}, 应为 ${v}`);
    }
  }
  return errs;
}

/**
 * 2.16 **注册表的 articleCount 必须等于官方原文的总条数**
 *
 * 2026-12-02 直接抓国家税务总局政策法规库的**全文**逐条核实(不是二手资料):
 *   增值税法 38 条(第三十八条=施行条款, 条号连续无缺号)
 *   增值税法实施条例 54 条(第五十四条=施行条款)
 *   企业所得税法 60 条(第六十条=施行条款) ← 此前**根本没填**, 等于没有越界校验
 *   企业所得税法实施条例 132 条(第一百三十二条=施行条款) ← 此前**误填 91**
 *   印花税法 20 条 / 税收征收管理法 94 条 / 发票管理办法 43 条 / 个人所得税法实施条例 36 条
 *
 * ⚠ articleCount 是「条号不越界」这条检查的**唯一依据** —— 填错等于把
 *   越界检查的口子开大(引用第 120 条也会被放行), 所以它本身必须被钉死。
 */
function checkRegistryArticleCounts(reg) {
  const errs = [];
  const expect = [
    ['增值税法', 38],
    ['增值税法实施条例', 54],
    ['企业所得税法', 60],
    ['企业所得税法实施条例', 132],
    ['印花税法', 20],
    ['税收征收管理法', 94],
    ['发票管理办法', 43],
    ['个人所得税法实施条例', 36],
  ];
  for (const [name, want] of expect) {
    const e = reg.LAW_REGISTRY[name];
    if (!e) {
      errs.push(`注册表里没有《${name}》`);
      continue;
    }
    if (e.articleCount !== want) {
      errs.push(`《${name}》articleCount = ${e.articleCount}, 应为 ${want}(官方原文总条数)`);
    }
  }
  return errs;
}

/**
 * 2.17 **税务金额是「法定应纳税额」, 不得按风险等级折算**
 *
 * ⚠⚠ 这是 2026-12-02 用**报告预览探针**抓出来的(结构守卫抓不到):
 *   computeImpact 默认对非定性规则套「风险等级系数」(HIGH 全额 / MID 半额 / LOW 四分之一)。
 *   那是劳动/合同的「敞口 × 发生概率」折算; 但税务算的是**法定应纳税额** ——
 *   印花税 10 万元 × 0.03% = ¥30, 客户要么贴 ¥30 要么一分不贴,
 *   **不存在「按风险等级打五折」这回事**。
 *   套上系数后: 报告金额印 ¥15, 而**同一行的文案还写着「应贴花 ¥30」** ——
 *   金额与文案自相矛盾, 等于告诉客户「少贴一半也是合规的」。
 * → 税务的定量规则必须标 statutoryAmount; 金额不随风险等级变化; 文案里不得出现「风险等级」。
 */
function checkTaxStatutoryAmount(engine) {
  const errs = [];
  const assumption = { revenueCents: 20_000_000, estimatedNetProfitCents: 3_000_000 };
  const cases = [
    ['stamp_duty_purchase_sale', { compliant: false, contract_amount_cents: 10_000_000 }, 3000],
    ['stamp_duty_loan', { compliant: false, contract_amount_cents: 10_000_000 }, 500],
  ];
  const taxRules = Object.values(engine.impactRegistry).filter((r) => r.module === 'tax');
  for (const r of taxRules) {
    if (r.qualitative) continue;
    if (!r.statutoryAmount) {
      errs.push(`税务规则「${r.key}」没标 statutoryAmount —— 法定应纳税额会被风险等级系数打折`);
    }
  }
  for (const [key, answer, want] of cases) {
    for (const risk of ['HIGH', 'MID', 'LOW']) {
      const out = engine.computeImpact(key, risk, assumption, answer);
      if (out.impactCents !== want) {
        errs.push(
          `规则「${key}」在 ${risk} 下金额 = ${out.impactCents} 分, 应为 ${want} 分(法定应纳税额不按风险等级折算)`,
        );
      }
      if (out.narrative.includes('风险等级')) {
        errs.push(`规则「${key}」的文案里出现「风险等级 … 系数」—— 法定应纳税额没有折算系数这回事`);
      }
    }
  }
  return errs;
}

/**
 * 2.18 **「没填」不等于「不满足」**
 *
 * ⚠ 2026-12-02 报告预览探针抓出来的:
 *   小微利三项条件里有「从业人数 / 资产总额」两栏 —— 客户没填(没碰过 = undefined,
 *   填了又清空 = 0), 原实现 `NaN <= 5000万` 为 false, 于是报告印
 *   「按填报数据**不满足**小型微利企业三项条件」——
 *   客户会以为自己**不符合小微利**(进而多缴税), 实际只是那一栏空着。
 * → 缺数据必须说「无法判定」; 填了且确实超标才说「不满足」。
 */
function checkTaxUnfilledNotUnqualified(engine) {
  const errs = [];
  const assumption = { revenueCents: 20_000_000, estimatedNetProfitCents: 3_000_000 };
  const out = engine.computeImpact(
    'cit_actual_rate',
    'HIGH',
    assumption,
    { compliant: false, annual_taxable_income_cents: 20_000_000, headcount: 5 },
  );
  if (out.narrative.includes('不满足')) {
    errs.push(`资产总额没填时印的是「${out.narrative.slice(0, 36)}…」—— 没填 ≠ 不满足`);
  }
  if (!out.narrative.includes('无法判定')) {
    errs.push('资产总额没填时没有如实说「无法判定」');
  }
  if (out.impactCents !== 0) {
    errs.push(`资产总额没填时却算出了金额 ${out.impactCents} 分 —— 数据不全不该出金额`);
  }
  return errs;
}

/**
 * 2.19 **清单里的 `**重点**` 必须在答题页真的加粗, 不能原样显示成星号**
 *
 * ⚠ 2026-12-02 发现的显示缺陷:
 *   税务清单 99 处、合同清单 104 处 keyPoints 带 `**` 标记(用来强调法定阈值),
 *   而 AuditRunner 原来直接 `{item.keyPoints}` **纯文本**渲染 ——
 *   客户在审核答题页看到的是 `**未达到**` 这种带星号的原文, 不是「未达到」。
 *   → 必须走 renderKeyPoints(按 `**` 切分, 奇数段 <strong>)。
 *
 * ⚠ 这条断言要能区分「真加粗」与「恒绿」:
 *   ① 清单里确实存在带 `**` 的项(证明检查对象存在, 不是空跑);
 *   ② AuditRunner 里不得再出现裸的 `{item.keyPoints}`;
 *   ③ 必须有按 `**` 切分 + <strong> 的渲染逻辑。
 */
function checkKeyPointsBoldRendering(src, items) {
  const errs = [];
  const withMarks = items.filter(
    (i) => typeof i.keyPoints === 'string' && i.keyPoints.includes('**'),
  );
  if (!withMarks.length) {
    errs.push('税务清单里没有一项带 ** 标记 —— 检查对象不存在, 这条断言会变成恒真');
  }
  // ⚠ 只认**渲染位置**的裸渲染(`>{item.keyPoints}`),
  //   不能用 `{item.keyPoints}` 全局找 —— AiExplainButton 的属性
  //   `keyPoints={item.keyPoints}` 是**喂给 AI 的原文**, 本来就该保留 `**` 标记。
  if (/[>]\s*\{item\.keyPoints\}/.test(src)) {
    errs.push('AuditRunner 里 keyPoints 是裸渲染的 —— **重点** 会在答题页原样显示成星号');
  }
  if (!src.includes("split('**')")) {
    errs.push('AuditRunner 里没有按 ** 切分 keyPoints 的逻辑');
  }
  if (!/<strong/.test(src)) {
    errs.push('AuditRunner 里没有把重点渲染成 <strong> 的逻辑');
  }
  return errs;
}

console.log('\n▶ 2 依据规范形式');
{
  const errs = checkCanonicalForm(ITEMS, REG);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('依据不是规范形式', e));
  else ok('每条依据都是规范形式且归一幂等', `${ITEMS.length} 项 / ${ITEMS.reduce((s, i) => s + (i.legalBasis || []).length, 0)} 条`);
}
{
  const errs = checkNoLostInfo(ITEMS, REG);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('归一后丢了依据信息', e));
  else ok('归一不丢依据信息(附件/所附这类写法不许被吃掉)');
}
{
  const errs = checkBasisUsable(ITEMS, REG);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('依据不可用', e));
  else ok('依据引用的规范现行有效、已核实、条号未越界');
}
{
  const errs = checkNoVagueBasis(ITEMS);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('出现泛指依据', e));
  else ok('没有泛指依据(「相关单行法」这类)');
}

console.log('\n▶ 3 量化口径');
{
  const errs = checkMounts(ITEMS, ENGINE);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('挂载有问题', e));
  else ok('每项都挂了真实规则, 每条定量规则恰好 1 个承载项');
}
{
  const errs = checkCarrierSchema(ITEMS, ENGINE);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('表单字段与规则输入不匹配', e));
  else ok('承载项的表单字段与规则输入严格对应');
}
{
  const errs = checkRuleMetadata(ENGINE.taxImpactRules);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('规则元数据不自洽', e));
  else ok('compute/formula/默认值三者自洽, 基数默认值全为 0, 无假设比率');
}
{
  const errs = checkQualitativeZero(ENGINE.taxImpactRules);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('定性规则算出了金额', e));
  else ok('定性规则恒返回 0');
}
{
  const errs = checkZeroInput(ITEMS, ENGINE);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('零输入造出了金额', e));
  else ok('零输入时税务项金额恒为 0, 且不再落进兜底公式');
}
{
  const errs = checkCompliantGate(ITEMS, ENGINE);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('合规也算出敞口', e));
  else ok('判定为合规/未判定时敞口恒为 0(该交的税是成本, 不是敞口)');
}
{
  const errs = checkCompliantGateHasTeeth(ITEMS, ENGINE);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('闸门把金额吃掉了', e));
  else ok('判定为不合规时 5 条定量规则都算得出金额(闸门有牙齿)');
}

console.log('\n▶ 4 文案与口径来源');
{
  const errs = checkStatutoryConstants(TAX_ENGINE);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('法定门槛/税率常量与法定数字对不上', e));
  else ok('法定门槛与税率常量逐个等于法定数字(防单位错 10 倍)');
}
{
  const errs = checkRegistryArticleCounts(REG);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('注册表条数与官方原文对不上', e));
  else ok('注册表条数与官方原文总条数一致(8 部规范)');
}
{
  const errs = checkTaxStatutoryAmount(M.engine);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('法定应纳税额被按风险等级折算了', e));
  else ok('法定应纳税额不按风险等级折算(金额与文案不打架)');
}
{
  const errs = checkTaxUnfilledNotUnqualified(M.engine);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('把「没填」说成了「不满足」', e));
  else ok('数据没填时说「无法判定」, 没说「不满足」');
}
{
  const errs = checkKeyPointsBoldRendering(AUDIT_RUNNER_SRC, ITEMS);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('keyPoints 的 ** 重点会原样显示成星号', e));
  else ok('keyPoints 的 **重点** 在答题页真的加粗(不是原样星号)');
}
{
  const errs = checkNoFabricatedIndustry(TAX_SRC);
  if (errs.length) errs.slice(0, 6).forEach((e) => bad('自造了限制类行业清单', e));
  else ok('tax-engine 没有自造限制类行业清单');
}
{
  const errs = checkRateLabels(ITEMS, ENGINE, TAX_ENGINE);
  if (errs.length) errs.slice(0, 6).forEach((e) => bad('表单税率标签与引擎不一致', e));
  else ok('表单选项的税率标签与引擎税率一致');
}
{
  const errs = checkEngineCitationForm(TAX_SRC);
  if (errs.length) errs.slice(0, 6).forEach((e) => bad('引擎里的条号体例不统一', e));
  else ok('tax-engine 里的法律依据串条号体例统一');
}
{
  // 税率必须来自单一事实源: 表单选项与 STAMP_DUTY_RATES 对得上, 且引擎只有一份
  const dup = (ITEMS_SRC.match(/rate:\s*0\./g) || []).length;
  const errs = dup ? [`tax-items.ts 里又写了一份税率(${dup} 处) —— 税率必须只存在于 tax-engine`] : [];
  if (errs.length) errs.forEach((e) => bad('税率有第二份真相', e));
  else ok('税率只有一份真相(在 tax-engine 的 STAMP_DUTY_RATES)');
}

// ============================================================
// 4. 反证(改坏必须报红 —— 证明守卫不是恒绿)
// ============================================================
console.log('\n▶ 5 反证(改坏必须报红)');

// 反证 1: 依据写成非规范形式
{
  const mutated = ITEMS.map((it, i) =>
    i === 0 ? { ...it, legalBasis: ['增值税法 第二十三条'] } : it,
  );
  const errs = checkCanonicalForm(mutated, REG);
  if (errs.length) ok('反证1 依据写成非规范形式时判定报红', errs[0].slice(0, 70));
  else bad('反证1 依据写成非规范形式时判定报红', '没报错');
}

// 反证 2: 条号改回中文体例
{
  const mutated = ITEMS.map((it, i) =>
    i === 0 ? { ...it, legalBasis: ['《增值税法》第二十三条'] } : it,
  );
  const errs = checkCanonicalForm(mutated, REG);
  if (errs.length) ok('反证2 条号退回中文体例时判定报红', errs[0].slice(0, 70));
  else bad('反证2 条号退回中文体例时判定报红', '没报错');
}

// 反证 3: 塞回会被归一吃掉的附件写法
{
  const mutated = ITEMS.map((it, i) =>
    i === 0 ? { ...it, legalBasis: ['《印花税法》所附税目税率表'] } : it,
  );
  const errs = checkNoLostInfo(mutated, REG);
  if (errs.length) ok('反证3 依据信息被吃掉时判定报红', errs[0].slice(0, 70));
  else bad('反证3 依据信息被吃掉时判定报红', '没报错');
}

// 反证 4: 引用越界条号
{
  const mutated = ITEMS.map((it, i) =>
    i === 0 ? { ...it, legalBasis: ['《增值税法》第9999条'] } : it,
  );
  const errs = checkBasisUsable(mutated, REG);
  if (errs.length) ok('反证4 引用越界条号时判定报红', errs[0].slice(0, 70));
  else bad('反证4 引用越界条号时判定报红', '没报错');
}

// 反证 5: 塞回泛指依据
{
  const mutated = ITEMS.map((it, i) =>
    i === 0 ? { ...it, legalBasis: ['相关单行法'] } : it,
  );
  const errs = checkNoVagueBasis(mutated);
  if (errs.length) ok('反证5 塞回泛指依据时判定报红', errs[0].slice(0, 70));
  else bad('反证5 塞回泛指依据时判定报红', '没报错');
}

// 反证 6: 拆掉一项的 impactKey(会落进兜底)
{
  const mutated = ITEMS.map((it, i) => (i === 0 ? { ...it, impactKey: undefined } : it));
  const errs = checkMounts(mutated, ENGINE);
  if (errs.length) ok('反证6 拆掉 impactKey 时判定报红', errs[0].slice(0, 70));
  else bad('反证6 拆掉 impactKey 时判定报红', '没报错');
}

// 反证 7: impactKey 指向不存在的规则(悬空引用)
{
  const mutated = ITEMS.map((it, i) =>
    i === 0 ? { ...it, impactKey: 'vat_exemption_check_v2' } : it,
  );
  const errs = checkMounts(mutated, ENGINE);
  if (errs.length) ok('反证7 impactKey 悬空时判定报红', errs[0].slice(0, 70));
  else bad('反证7 impactKey 悬空时判定报红', '没报错');
}

// 反证 8: 同一笔敞口挂两项
{
  const carrier = ITEMS.find((it) => it.impactKey === 'stamp_duty_purchase_sale');
  if (!carrier) {
    bad('反证8 定量规则多挂一项时判定报红', '找不到承载项');
  } else {
    const mutated = ITEMS.map((it) =>
      it === carrier ? { ...it, impactKey: 'stamp_duty_loan' } : it,
    );
    const errs = checkMounts(mutated, ENGINE);
    if (errs.length) ok('反证8 定量规则多挂一项时判定报红', errs[0].slice(0, 70));
    else bad('反证8 定量规则多挂一项时判定报红', '没报错');
  }
}

// 反证 9: 承载项少一个输入
{
  const carrier = ITEMS.find((it) => it.impactKey === 'cit_actual_rate');
  if (!carrier) {
    bad('反证9 承载项少一个输入时判定报红', '找不到承载项');
  } else {
    const mutated = ITEMS.map((it) =>
      it === carrier
        ? { ...it, answerSchema: { annual_taxable_income_cents: { type: 'number' } } }
        : it,
    );
    const errs = checkCarrierSchema(mutated, ENGINE);
    if (errs.length) ok('反证9 承载项少一个输入时判定报红', errs[0].slice(0, 70));
    else bad('反证9 承载项少一个输入时判定报红', '没报错');
  }
}

// 反证 10: 表单里多挂一个没人用的字段
{
  const carrier = ITEMS.find((it) => it.impactKey === 'stamp_duty_loan');
  if (!carrier) {
    bad('反证10 表单多挂没人用的字段时判定报红', '找不到承载项');
  } else {
    const mutated = ITEMS.map((it) =>
      it === carrier
        ? { ...it, answerSchema: { ...it.answerSchema, annual_revenue_cents: { type: 'number' } } }
        : it,
    );
    const errs = checkCarrierSchema(mutated, ENGINE);
    if (errs.length) ok('反证10 表单多挂没人用的字段时判定报红', errs[0].slice(0, 70));
    else bad('反证10 表单多挂没人用的字段时判定报红', '没报错');
  }
}

// 反证 11: formula 漏项
{
  const mutated = ENGINE.taxImpactRules.map((r) =>
    r.key === 'cit_actual_rate' ? { ...r, formula: 'impact = 年应纳税所得额 × 20%' } : r,
  );
  const errs = checkRuleMetadata(mutated);
  if (errs.length) ok('反证11 formula 漏项时判定报红', errs[0].slice(0, 70));
  else bad('反证11 formula 漏项时判定报红', '没报错');
}

// 反证 12: 基数默认值改成非 0
{
  const mutated = ENGINE.taxImpactRules.map((r) =>
    r.key === 'vat_exemption_check'
      ? { ...r, defaults: { ...r.defaults, monthly_sales_cents: 10000000 } }
      : r,
  );
  const errs = checkRuleMetadata(mutated);
  if (errs.length) ok('反证12 基数默认值非 0 时判定报红', errs[0].slice(0, 70));
  else bad('反证12 基数默认值非 0 时判定报红', '没报错');
}

// 反证 13: 给税务规则加一个假设比率(典型值)
{
  const mutated = ENGINE.taxImpactRules.map((r) =>
    r.key === 'stamp_duty_loan'
      ? {
          ...r,
          inputs: [...(r.inputs || []), { key: 'assumeRate', label: '假设贴花率' }],
          defaults: { ...(r.defaults || {}), assumeRate: 0.5 },
        }
      : r,
  );
  const errs = checkRuleMetadata(mutated);
  if (errs.length) ok('反证13 税务规则引入假设比率时判定报红', errs[0].slice(0, 70));
  else bad('反证13 税务规则引入假设比率时判定报红', '没报错');
}

// 反证 14: 定性规则算出金额
{
  const mutated = ENGINE.taxImpactRules.map((r) =>
    r.key === 'tax_qualitative'
      ? { ...r, compute: () => ({ impactCents: 12345, narrative: 'x' }) }
      : r,
  );
  const errs = checkQualitativeZero(mutated);
  if (errs.length) ok('反证14 定性规则算出金额时判定报红', errs[0].slice(0, 70));
  else bad('反证14 定性规则算出金额时判定报红', '没报错');
}

// 反证 15: 闸门被拆掉(合规也出金额)
{
  const mutated = ENGINE.taxImpactRules.map((r) =>
    r.key === 'stamp_duty_purchase_sale'
      ? {
          ...r,
          compute: ({ answer }) => {
            const amount = Number(answer.contract_amount_cents || 0);
            return {
              impactCents: Math.round(amount * 0.0003),
              narrative: '无闸门',
            };
          },
        }
      : r,
  );
  // 假引擎: 用变异后的规则表跑 computeImpact
  const fakeEngine = {
    getRule: (k) => mutated.find((r) => r.key === k) || null,
    computeImpact: (key, riskLevel, assumption, answer) => {
      const rule = mutated.find((r) => r.key === key);
      if (!rule) return { impactCents: 0, narrative: '', revenueImpactPct: 0, profitImpactPct: 0 };
      return { impactCents: rule.compute({ assumption, answer, riskLevel }).impactCents, narrative: '', revenueImpactPct: 0, profitImpactPct: 0 };
    },
  };
  const errs = checkCompliantGate(ITEMS, fakeEngine);
  if (errs.length) ok('反证15 闸门被拆掉时判定报红', errs[0].slice(0, 70));
  else bad('反证15 闸门被拆掉时判定报红', '没报错');
}

// 反证 16: 自造限制类行业清单
{
  const mutated = TAX_SRC.replace(
    'const INDUSTRY_CAVEAT =',
    "const RESTRICTED = ['金融业', '房地产业'];\nconst INDUSTRY_CAVEAT =",
  );
  const errs = checkNoFabricatedIndustry(mutated);
  if (errs.length) ok('反证16 自造限制类行业清单时判定报红', errs[0].slice(0, 70));
  else bad('反证16 自造限制类行业清单时判定报红', '没报错');
}

// 反证 17: 表单税率标签与引擎不一致
{
  const mutated = ITEMS.map((it) => ({
    ...it,
    answerSchema: {
      ...it.answerSchema,
      contract_type: {
        type: 'select',
        label: '合同类型',
        options: [{ value: 'cargo_transport', label: '货物运输合同 (0.05%)' }],
      },
    },
  }));
  const errs = checkRateLabels(mutated, ENGINE, TAX_ENGINE);
  if (errs.length) ok('反证17 表单税率标签与引擎不一致时判定报红', errs[0].slice(0, 70));
  else bad('反证17 表单税率标签与引擎不一致时判定报红', '没报错');
}

// 反证 18: 引擎里的条号退回中文体例
{
  const mutated = TAX_SRC.replace(
    'legal_basis:',
    "legal_basis: '《印花税法》第四条及所附《印花税税目税率表》', _unused:",
  );
  const errs = checkEngineCitationForm(mutated);
  if (errs.length) ok('反证18 引擎条号退回中文体例时判定报红', errs[0].slice(0, 70));
  else bad('反证18 引擎条号退回中文体例时判定报红', '没报错');
}

// 反证 19: 法定门槛常量错 10 倍(注释写错 → 值写错)
{
  const mutated = {
    ...TAX_ENGINE,
    MICRO_LIMITS: { ...TAX_ENGINE.MICRO_LIMITS, annualTaxableIncomeCents: 30_000_000 },
  };
  const errs = checkStatutoryConstants(mutated);
  if (errs.length) ok('反证19 法定门槛错 10 倍时判定报红', errs[0].slice(0, 70));
  else bad('反证19 法定门槛错 10 倍时判定报红', '没报错');
}

// 反证 20: 印花税税率被改回旧条例口径
{
  const mutated = {
    ...TAX_ENGINE,
    STAMP_DUTY_RATES: {
      ...TAX_ENGINE.STAMP_DUTY_RATES,
      cargo_transport: { rate: 0.0005, label: '运输合同', rateLabel: '万分之五' },
    },
  };
  const errs = checkStatutoryConstants(mutated);
  if (errs.length) ok('反证20 印花税税率退回旧条例口径时判定报红', errs[0].slice(0, 70));
  else bad('反证20 印花税税率退回旧条例口径时判定报红', '没报错');
}

// 反证 21: 注册表的 articleCount 被改坏(比如把企业所得税法写成 91)时必须报红
{
  const mutated = {
    ...REG,
    LAW_REGISTRY: {
      ...REG.LAW_REGISTRY,
      企业所得税法: { ...REG.LAW_REGISTRY.企业所得税法, articleCount: 91 },
    },
  };
  const errs = checkRegistryArticleCounts(mutated);
  if (errs.length) ok('反证21 注册表条数改坏时判定报红', errs[0].slice(0, 70));
  else bad('反证21 注册表条数改坏时判定报红', '没报错');
}

// ============================================================
// 反证 22 / 23: 改坏 impact-engine.ts → **编译后真跑** → 必须报红
//
// ⚠⚠ 这两条对应的是 2026-12-02 报告预览探针抓出来的两处**语义**缺陷:
//   结构守卫抓不到(金额还是「一个正数」, 依据还是「规范形式」, 只是数与文案打架了)。
//   → 复制源码改坏 → 单独编译 → require → 用**同一套断言**跑一遍, 断言它真的会报错。
//   光做源码级 grep 不算 —— 那种守卫证明不了行为真的变了。
// ============================================================
function mutateImpactEngine(pairs) {
  const outDir = path.join(WORK, 'out-mut-impact-' + Math.random().toString(36).slice(2, 8));
  const srcDir = path.join(outDir, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
  const orig = fs.readFileSync(path.join(ROOT, 'src/lib/impact-engine.ts'), 'utf8');
  let mutated = orig;
  for (const [from, to] of pairs) {
    if (!mutated.includes(from)) {
      return { error: '变异锚点没找到: ' + String(from).slice(0, 60) };
    }
    mutated = mutated.replace(from, to);
  }
  fs.writeFileSync(path.join(srcDir, 'impact-engine.ts'), mutated, 'utf8');
  // impact-engine.ts import './tax-engine' 与 './labour-engine' → 一起复制过去就能单独编译
  fs.copyFileSync(path.join(ROOT, 'src/lib/tax-engine.ts'), path.join(srcDir, 'tax-engine.ts'));
  fs.copyFileSync(path.join(ROOT, 'src/lib/labour-engine.ts'), path.join(srcDir, 'labour-engine.ts'));
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(
    process.execPath,
    [
      tsc,
      '--outDir', path.join(outDir, 'js'),
      '--module', 'commonjs',
      '--target', 'es2020',
      '--moduleResolution', 'node',
      '--skipLibCheck',
      '--esModuleInterop',
      path.join(srcDir, 'impact-engine.ts'),
    ],
    { cwd: outDir, stdio: 'pipe' },
  );
  return { module: require(path.join(outDir, 'js', 'impact-engine.js')) };
}

// 反证 22: 去掉 statutoryAmount → 法定应纳税额被风险等级打折 → 必须报红
{
  const mutated = mutateImpactEngine([
    [
      "    key: 'stamp_duty_purchase_sale',\n    module: 'tax',\n    // 法定应纳税额: 不按风险等级折算(见 ImpactRule.statutoryAmount)\n    statutoryAmount: true,\n",
      "    key: 'stamp_duty_purchase_sale',\n    module: 'tax',\n",
    ],
  ]);
  if (mutated.error) {
    bad('反证22 法定应纳税额被打折时判定报红', mutated.error);
  } else {
    const errs = checkTaxStatutoryAmount(mutated.module);
    if (errs.length) ok('反证22 法定应纳税额被风险等级打折时判定报红', errs[0].slice(0, 72));
    else bad('反证22 法定应纳税额被风险等级打折时判定报红', '没报错');
  }
}

// 反证 23: 把「无法判定」改回「不满足」→ 必须报红
{
  const mutated = mutateImpactEngine([
    [
      '数据, 无法判定是否满足三项条件, 不测算税负差额',
      '数据, 不满足三项条件, 不测算税负差额',
    ],
  ]);
  if (mutated.error) {
    bad('反证23 把「没填」说成「不满足」时判定报红', mutated.error);
  } else {
    const errs = checkTaxUnfilledNotUnqualified(mutated.module);
    if (errs.length) ok('反证23 把「没填」说成「不满足」时判定报红', errs[0].slice(0, 72));
    else bad('反证23 把「没填」说成「不满足」时判定报红', '没报错');
  }
}

// 反证 24: 把按 ** 切分的逻辑拆掉 → 守卫必须报红
{
  const mutatedSrc = AUDIT_RUNNER_SRC.replace("split('**')", "split('§§')");
  if (mutatedSrc === AUDIT_RUNNER_SRC) {
    bad('反证24 keyPoints 加粗渲染被拆掉时判定报红', '变异锚点没找到');
  } else {
    const errs = checkKeyPointsBoldRendering(mutatedSrc, ITEMS);
    if (errs.length) ok('反证24 keyPoints 加粗渲染被拆掉时判定报红', errs[0].slice(0, 72));
    else bad('反证24 keyPoints 加粗渲染被拆掉时判定报红', '没报错');
  }
}

// 反证 25: 改回裸渲染 `{item.keyPoints}` → 守卫必须报红
{
  const mutatedSrc = AUDIT_RUNNER_SRC.replace(
    '{renderKeyPoints(item.keyPoints)}',
    '{item.keyPoints}',
  );
  if (mutatedSrc === AUDIT_RUNNER_SRC) {
    bad('反证25 keyPoints 改回裸渲染时判定报红', '变异锚点没找到');
  } else {
    const errs = checkKeyPointsBoldRendering(mutatedSrc, ITEMS);
    if (errs.length) ok('反证25 keyPoints 改回裸渲染时判定报红', errs[0].slice(0, 72));
    else bad('反证25 keyPoints 改回裸渲染时判定报红', '没报错');
  }
}
// ============================================================
console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
console.log('════════════════════════════════');
rmrf(WORK);
process.exit(failed ? 1 : 0);
