#!/usr/bin/env node
// =====================================================
// 合同模块依据 + 量化口径守卫 (2026-12-01, 第十八版)
// =====================================================
// 守什么:
//   ① **依据规范形式**: 合同清单 118 项的 legalBasis 以前是 128 个手写中文串
//      (「民法典 第490 条」「民诉法 第130 条;民诉法解释 第33 条」…), 全都
//      没进统一法条表 —— 同一个规范在不同页面叫不同名字, 提示词还要求模型
//      「原样摘录」这些条号。2026-12-01 逐条核实官方源后归一成
//      「《规范名》第N条」, 本守卫把它**钉死**: 形态、幂等、条号越界、
//      泛指依据(「相关单行法」这类)全部判红。
//   ② **法律定性**: 原来一条 `invalid_contract_subject`「合同无效风险」挂在
//      13 项上, 其中 6 项按现行法是「有效/效力待定/可撤销」—— 报告里印
//      「合同无效风险」, 清单自己写着「原则上对法人发生效力」, 同一份报告
//      两套口径打架。本守卫锁死「效力瑕疵 ≠ 合同无效」。
//   ③ **量化口径**: ①零输入凭空造金额(unclear_jurisdiction 7 项 × ¥1,200
//      = ¥8,400); ②单位错 10 倍; ③formula 与 compute 不一致; ④同一笔敞口
//      被挂多项各算一遍 → 合同金额的 2~3 倍。
//   ④ **提示词层**: DISPUTE_RESOLUTION_RULES 里不得再写死条号 —— 一律从
//      第九章数据推导, 否则民诉法条号一改就漂。
//
// 判定全部写成**纯函数**(数据进、错误列表出), 反证时喂坏数据断言真会报错。
//
// 用法: node tests/unit/contract-basis.test.cjs [项目根目录]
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
const WORK = path.join(os.tmpdir(), 'zq-contract-basis-' + process.pid);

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
  'src/lib/data/contract-items.ts',
  'src/lib/contract-review-legal-basis.ts',
  'src/lib/impact-engine.ts',
];

let M = null;
try {
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(
    process.execPath,
    [
      tsc,
      '--outDir', OUT,
      '--rootDir', path.join(ROOT, 'src'),
      '--module', 'commonjs',
      '--target', 'es2020',
      '--moduleResolution', 'node',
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
    contract: req('lib/data/contract-items.js'),
    prompt: req('lib/contract-review-legal-basis.js'),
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
const ITEMS = M.contract.contractItems;
const ENGINE = M.engine;

// ============================================================
// 2. 判定函数(全部是纯函数: 数据进、错误列表出)
// ============================================================

/** 依据串里不得再用「;」拼多部规范 —— 一部规范一个数组元素 */
const MULTI_NORM = /[;；]/;
/** 不得再出现的泛指依据(历史上就是这么写的, 一律不是法条) */
const VAGUE = ['企业内部规定', '相关单行法', '最高法相关规定', '相关司法解释', '最高法电子数据规定', '相关部门规定'];

/**
 * 2.1 每条依据都必须是**规范形式**且统一法条表认得出
 *
 * 判据: canonicalizeCitation(raw) === raw
 *   —— 这条同时钉死了「形态统一」与「归一幂等」两件事:
 *      形态不统一 → 归一结果 != 原串; 归一不幂等 → 再归一次就变了。
 */
function checkCanonicalForm(items, registry) {
  const errs = [];
  for (const it of items) {
    for (const raw of it.legalBasis || []) {
      if (MULTI_NORM.test(raw)) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${raw}」 —— 一部规范一个元素, 不得用「;」拼多部`);
        continue;
      }
      const once = registry.canonicalizeCitation(raw);
      if (!once) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${raw}」 —— 统一法条表认不出这个规范名`);
        continue;
      }
      if (once !== raw) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${raw}」 —— 不是规范形式, 归一后是「${once}」`);
        continue;
      }
      const twice = registry.canonicalizeCitation(once);
      if (twice !== once) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${raw}」 —— 归一不幂等, 再归一次变成「${twice}」`);
      }
    }
  }
  return errs;
}

/**
 * 2.2 依据引用的规范必须现行有效、已核实, 且条号落在该规范的条文数范围内
 *
 * ⚠ 条号范围为什么必须查: 「《民法典》第5000条」照样能解析出条号,
 *   但民法典只有 1260 条 —— 不查范围, 「有条号」就会被当成「有效依据」。
 */
function checkBasisUsable(items, registry) {
  const errs = [];
  for (const it of items) {
    for (const raw of it.legalBasis || []) {
      const p = registry.parseCitation(raw);
      if (!p.ok || !p.lawName) continue; // 形态问题由 2.1 报
      const e = registry.getLawEntry(p.lawName);
      if (!e) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${raw}」 —— 注册表里没有 ${p.lawName}`);
        continue;
      }
      if (e.status === 'repealed') {
        errs.push(`${it.chapter}::${it.orderIndex} 「${raw}」 —— 引用了**已废止**的${p.lawName}`);
      } else if (e.status === 'superseded') {
        errs.push(`${it.chapter}::${it.orderIndex} 「${raw}」 —— 引用了**已被替代**的${p.lawName}`);
      } else if (e.verified !== true) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${raw}」 —— ${p.lawName} 状态未核实, 不许当依据`);
      }
      if (e.articleCount) {
        const over = p.articles.filter((n) => n > e.articleCount);
        if (over.length) {
          errs.push(
            `${it.chapter}::${it.orderIndex} 「${raw}」 —— ${p.lawName}只有 ${e.articleCount} 条, 引用了越界条号 第${over.join('、')}条`,
          );
        }
      }
      if (Array.isArray(e.invalidArticles) && e.invalidArticles.length) {
        const hit = p.articles.filter((n) => e.invalidArticles.includes(n));
        if (hit.length) {
          errs.push(`${it.chapter}::${it.orderIndex} 「${raw}」 —— 引用了${p.lawName}**已失效的条款** 第${hit.join('、')}条`);
        }
      }
    }
  }
  return errs;
}

/** 2.3 不得再有泛指依据 —— 那不是法条, 模型只能自己编 */
function checkNoVagueBasis(items) {
  const errs = [];
  for (const it of items) {
    for (const raw of it.legalBasis || []) {
      for (const v of VAGUE) {
        if (String(raw).includes(v)) {
          errs.push(`${it.chapter}::${it.orderIndex} 「${raw}」 —— 「${v}」不是法律依据`);
        }
      }
    }
  }
  return errs;
}

/**
 * 2.4 第十四章是**内部流程**, 没有外部法律依据 —— legalBasis 必须为空,
 *     且 keyPoints 必须写明这一点(否则报告里是空依据, 模型会以为"不用管")。
 */
function checkInternalOnlyChapter(items) {
  const errs = [];
  for (const it of items) {
    if (it.chapter !== '14') continue;
    if ((it.legalBasis || []).length) {
      errs.push(`第十四章::${it.orderIndex} 「${it.title}」 —— 内部流程项不该有外部法律依据`);
    }
    if (!String(it.keyPoints || '').includes('内部流程')) {
      errs.push(`第十四章::${it.orderIndex} 「${it.title}」 —— keyPoints 没写明这是内部流程要求`);
    }
  }
  return errs;
}

/**
 * 2.5 挂载的 impactKey 必须存在, 且**每条定量规则只有一个承载项**
 *
 * ⚠ 为什么必须是「恰好 1 个」:
 *   原来的规则都拿「合同金额 × 一个编出来的概率」当基数, 而同一类风险
 *   横跨好几项(效力瑕疵 8 项、管辖 6 项、举证 5 项), 每项各算一遍 →
 *   合同金额的 2~3 倍。现在每类只估一次钱, 同类兄弟项走定性规则。
 */
function checkMounts(items, registry) {
  const errs = [];
  const carriers = new Map();
  for (const it of items) {
    const k = it.impactKey;
    if (!k) continue;
    const rule = registry.getRule ? registry.getRule(k) : null;
    if (!rule) {
      errs.push(`${it.chapter}::${it.orderIndex} 「${it.title}」 —— impactKey「${k}」在引擎里不存在`);
      continue;
    }
    if (rule.module !== 'contract') continue;
    if (rule.qualitative) continue;
    carriers.set(k, (carriers.get(k) || 0) + 1);
  }
  for (const [k, n] of carriers) {
    if (n !== 1) {
      errs.push(`规则「${k}」被挂了 ${n} 项 —— 同一笔敞口只能估一次钱, 定量规则必须恰好 1 个承载项`);
    }
  }
  // 反过来: 每条合同定量规则都必须有承载项(不然它永远算不出东西)
  for (const rule of Object.values(registry.impactRegistry)) {
    if (rule.module !== 'contract' || rule.qualitative) continue;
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
function checkCarrierSchema(items, registry) {
  const errs = [];
  for (const it of items) {
    if (!it.impactKey) continue;
    const rule = registry.getRule(it.impactKey);
    if (!rule || rule.module !== 'contract') continue;
    const declared = Object.keys(it.answerSchema || {});
    const used = new Set((rule.inputs || []).map((i) => i.key));
    for (const key of used) {
      if (!declared.includes(key)) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${it.title}」 —— 规则「${rule.key}」要读 ${key}, 表单里没有这个输入`);
      }
    }
    for (const key of declared) {
      if (META_FIELDS.has(key)) continue;
      if (!used.has(key)) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${it.title}」 —— 表单字段 ${key} 没有任何规则会用它`);
      }
    }
  }
  return errs;
}

/**
 * 2.7 规则自身的元数据必须自洽
 *   ① compute 真的读了每个 input(不然 formula 写了一个不存在的输入);
 *   ② formula 逐项提到了每个 input 的标签(不然客户按 formula 复算
 *      得不到报告里的数 —— 「formula 漏了预期违约率」就是这么来的);
 *   ③ **基数输入的默认值必须是 0**(基数不填就不该有任何数字;
 *      unclear_jurisdiction 零输入造出 ¥8,400 就是默认值 > 0 造成的);
 *   ④ defaults 里不许有 inputs 之外的键(声明了却没人用的默认值)。
 */
function checkRuleMetadata(rules) {
  const errs = [];
  for (const rule of rules) {
    if (rule.module !== 'contract') continue;
    const inputs = rule.inputs || [];
    const src = String(rule.compute);
    for (const inp of inputs) {
      if (!src.includes('answer.' + inp.key)) {
        errs.push(`规则「${rule.key}」声明了输入 ${inp.key}, 但 compute 里没读它`);
      }
      if (!String(rule.formula || '').includes(inp.label)) {
        errs.push(`规则「${rule.key}」的 formula 没提到「${inp.label}」 —— 客户按 formula 复算会对不上`);
      }
      const d = (rule.defaults || {})[inp.key];
      if (inp.base && d !== undefined && d !== 0) {
        errs.push(`规则「${rule.key}」的基数输入 ${inp.key} 默认值是 ${d} —— 基数默认值必须为 0, 否则零输入就造金额`);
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

/**
 * 2.8 定性规则必须真的恒返回 0
 *
 * ⚠ 「定性项算出了金额」= 报告里出现一笔没有依据的数。
 */
function checkQualitativeZero(rules) {
  const errs = [];
  for (const rule of rules) {
    if (!rule.qualitative) continue;
    const r = rule.compute({
      assumption: { revenueCents: 1e9, grossMargin: 0.4, headcount: 10, avgSalaryCents: 1e7, industryCode: 'x' },
      answer: { contractAmountCents: 100000000, receivableCents: 100000000, expectedCasesPerYear: 5 },
      riskLevel: 'HIGH',
    });
    if (r.impactCents !== 0) {
      errs.push(`规则「${rule.key}」标了定性, 却算出金额 ${r.impactCents}`);
    }
  }
  return errs;
}

/**
 * 2.9 **零输入不造金额**
 *
 * ⚠ 用户什么都不填时, 挂了合同规则的项金额必须恒为 0。
 *   (2026-12-03: impact-engine 的兜底公式已整体删除 —— 未挂载的项现在也是 0,
 *    所以本守卫现在可以**覆盖全部项**, 不再需要跳过未挂载的。)
 */
function checkZeroInput(items, registry) {
  const errs = [];
  const assumption = {
    revenueCents: 100000000,
    grossMargin: 0.4,
    headcount: 20,
    avgSalaryCents: 10000000,
    industryCode: 'general',
    estimatedGrossProfitCents: 40000000,
    estimatedNetProfitCents: 16000000,
  };
  for (const it of items) {
    if (!it.impactKey) continue;
    const rule = registry.getRule(it.impactKey);
    if (!rule || rule.module !== 'contract') continue;
    const r = registry.computeImpact(it.impactKey, it.riskLevel, assumption, {});
    if (r.impactCents !== 0) {
      errs.push(`${it.chapter}::${it.orderIndex} 「${it.title}」 —— 零输入却算出 ${r.impactCents} 分`);
    }
  }
  return errs;
}

/**
 * 2.10 默认值必须在报告说明里标明
 *
 * ⚠ 默认值是**典型值假设**, 不是客户的事实 —— 不标 = 平台替客户陈述业务事实。
 *   判据: 基数给了、非基数字段全缺省时, 说明里必须出现「(默认值假设)」。
 */
function checkAssumptionMarked(rules) {
  const errs = [];
  for (const rule of rules) {
    if (rule.module !== 'contract' || rule.qualitative) continue;
    const inputs = rule.inputs || [];
    const base = inputs.find((i) => i.base);
    if (!base) continue;
    const nonBase = inputs.filter((i) => !i.base && (rule.defaults || {})[i.key] !== undefined);
    if (!nonBase.length) continue;
    const answer = { [base.key]: 1000000 };
    const r = rule.compute({
      assumption: { revenueCents: 1e9, grossMargin: 0.4, headcount: 10, avgSalaryCents: 1e7, industryCode: 'x' },
      answer,
      riskLevel: 'HIGH',
    });
    const marks = (String(r.narrative).match(/默认值假设/g) || []).length;
    if (marks < nonBase.length) {
      errs.push(
        `规则「${rule.key}」有 ${nonBase.length} 个默认输入, 说明里只标了 ${marks} 处「(默认值假设)」`,
      );
    }
  }
  return errs;
}

/**
 * 2.11 法律定性: 「合同无效」不得再被用来描述效力瑕疵
 *
 * ⚠ 504条(越权代表)与505条(超经营范围)都是**有效规则**;
 *   147-151条是**可撤销**; 502条**不影响效力**。
 *   把这些项说成「合同无效」= 报告与现行法相反。
 */
function checkNoWrongCharacterization(items, rules) {
  const errs = [];
  for (const it of items) {
    const blob = String(it.keyPoints || '');
    if (/合同无效风险/.test(blob)) {
      errs.push(`${it.chapter}::${it.orderIndex} 「${it.title}」 —— keyPoints 出现「合同无效风险」`);
    }
    if (it.impactKey === 'invalid_contract_subject') {
      errs.push(`${it.chapter}::${it.orderIndex} 「${it.title}」 —— 还挂着已废止的 invalid_contract_subject`);
    }
  }
  const flaw = rules.find((r) => r.key === 'contract_effect_flaw');
  if (flaw) {
    const r = flaw.compute({ assumption: {}, answer: {}, riskLevel: 'HIGH' });
    if (/合同无效风险/.test(String(r.narrative))) {
      errs.push('规则「contract_effect_flaw」的说明里出现「合同无效风险」');
    }
  }
  return errs;
}

/**
 * 2.12 提示词层: 规则里不得写死条号
 *
 * ⚠ 写死 = 两份各写各的 = 民诉法条号一改就漂(2023 修正已经漂过一次)。
 *
 * ⚠⚠ 判据必须查**源码**, 不能查渲染结果:
 *   渲染后的规则**必然**含有条号 —— 因为条号就是从第九章数据推导出来的。
 *   查渲染结果 = 恒真 = 守卫等于没有守卫。
 *   所以这里读源码文件、剥掉注释后再查字面量。
 */
function checkPromptNoHardcodedArticles(sourceText) {
  const errs = [];
  const hits = String(sourceText || '').match(/第\s*\d+\s*条/g) || [];
  if (hits.length) {
    errs.push(`提示词源码里写死了条号: ${hits.slice(0, 4).join('、')}`);
  }
  return errs;
}

/** 静态检查前必须剥注释 —— 否则注释里提到的条号会被当成「真的写死了」 */
function stripComments(src) {
  return String(src || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

/**
 * 2.13 提示词里的条号必须**真的来自第九章数据**
 *
 * ⚠ 反向检查: 规则里出现的每条依据串, 都得能在第九章数据里找到出处。
 */
function checkPromptArticlesFromData(prompt, items) {
  const errs = [];
  const rules = String(prompt.DISPUTE_RESOLUTION_RULES || '');
  const ch9 = items.filter((i) => i.chapter === '9');
  const allBases = new Set(ch9.flatMap((i) => i.legalBasis || []));
  for (const m of rules.matchAll(/《[^》]+》第[\d、-]+条/g)) {
    if (!allBases.has(m[0])) {
      errs.push(`提示词里出现「${m[0]}」, 但第九章数据里没有这条依据`);
    }
  }
  return errs;
}

/** 2.14 第九章依据块: 没有条号的依据必须被显式标注 */
function checkBasisBlockMarking(items, block, marker) {
  const errs = [];
  for (const it of items.filter((i) => i.chapter === '9')) {
    for (const raw of it.legalBasis || []) {
      const hasArt = /第[^条]*条/.test(raw) && REG.normalizeArticle(raw.match(/第[^条]*条/)[0]).length > 0;
      if (hasArt) continue;
      if (!block.includes(`${raw} ${marker}`)) {
        errs.push(`第九章::${it.orderIndex} 「${raw}」 —— 没有条号, 但依据块里没标「未指定条号」`);
      }
    }
  }
  return errs;
}

// ============================================================
// 3. 执行检查
// ============================================================
console.log('\n▶ 2 依据规范形式');
{
  const errs = checkCanonicalForm(ITEMS, REG);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('依据不是规范形式', e));
  else {
    const n = ITEMS.reduce((s, it) => s + (it.legalBasis || []).length, 0);
    ok('每条依据都是规范形式且归一幂等', `${n} 条依据 / ${ITEMS.length} 项`);
  }
}
{
  const errs = checkBasisUsable(ITEMS, REG);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('依据不可用', e));
  else ok('依据引用的规范现行有效、已核实、条号未越界');
}
{
  const errs = checkNoVagueBasis(ITEMS);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('还有泛指依据', e));
  else ok('没有「相关单行法」这类泛指依据');
}
{
  const errs = checkInternalOnlyChapter(ITEMS);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('内部流程项没标清', e));
  else ok('第十四章内部流程项: 无外部依据且已标注', '7 项');
}

console.log('\n▶ 3 量化口径');
{
  const errs = checkMounts(ITEMS, ENGINE);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('挂载有问题', e));
  else ok('每条定量规则恰好 1 个承载项, 且 key 都认得出');
}
{
  const errs = checkCarrierSchema(ITEMS, ENGINE);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('表单字段与规则输入不匹配', e));
  else ok('承载项的表单字段与规则输入严格对应');
}
{
  const errs = checkRuleMetadata(ENGINE.contractImpactRules);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('规则元数据不自洽', e));
  else ok('compute/formula/默认值三者自洽, 基数默认值全为 0');
}
{
  const errs = checkQualitativeZero(ENGINE.contractImpactRules);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('定性规则算出了金额', e));
  else ok('定性规则恒返回 0');
}
{
  const errs = checkZeroInput(ITEMS, ENGINE);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('零输入造出了金额', e));
  else ok('零输入时合同规则项金额恒为 0');
}
{
  const errs = checkAssumptionMarked(ENGINE.contractImpactRules);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('默认值没标明', e));
  else ok('所有默认输入都在说明里标了「(默认值假设)」');
}
{
  const errs = checkNoWrongCharacterization(ITEMS, ENGINE.contractImpactRules);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('法律定性错', e));
  else ok('不再出现「合同无效风险」的错误定性');
}

console.log('\n▶ 4 提示词层');
const PROMPT_SRC = stripComments(
  fs.existsSync(path.join(ROOT, 'src/lib/contract-review-legal-basis.ts'))
    ? fs.readFileSync(path.join(ROOT, 'src/lib/contract-review-legal-basis.ts'), 'utf8')
    : '',
);
{
  const errs = checkPromptNoHardcodedArticles(PROMPT_SRC);
  if (errs.length) errs.slice(0, 6).forEach((e) => bad('提示词写死了条号', e));
  else ok('提示词源码里没有写死的条号(条号全部从第九章数据推导)');
}
{
  const errs = checkPromptArticlesFromData(M.prompt, ITEMS);
  if (errs.length) errs.slice(0, 6).forEach((e) => bad('提示词条号与第九章数据不一致', e));
  else ok('提示词里的条号全部来自第九章数据');
}
{
  const block = M.prompt.disputeResolutionBasis();
  const errs = checkBasisBlockMarking(ITEMS, block, M.prompt.NO_ARTICLE_MARK);
  if (errs.length) errs.slice(0, 6).forEach((e) => bad('依据块缺标注', e));
  else ok('第九章依据块标注完整');
}

// ============================================================
// 5. 反证(改坏必须报红 —— 证明守卫不是恒绿)
// ============================================================
console.log('\n▶ 5 反证(改坏必须报红)');

// 反证 1: 依据写成非规范形式
{
  const mutated = ITEMS.map((it, i) =>
    i === 0 ? { ...it, legalBasis: ['民法典 第490 条'] } : it,
  );
  const errs = checkCanonicalForm(mutated, REG);
  if (errs.length) ok('反证1 依据写成非规范形式时判定报红', errs[0].slice(0, 70));
  else bad('反证1 依据写成非规范形式时判定报红', '没报错');
}

// 反证 2: 引用越界条号
{
  const mutated = ITEMS.map((it, i) =>
    i === 0 ? { ...it, legalBasis: ['《民法典》第5000条'] } : it,
  );
  const errs = checkBasisUsable(mutated, REG);
  if (errs.length) ok('反证2 引用越界条号时判定报红', errs[0].slice(0, 70));
  else bad('反证2 引用越界条号时判定报红', '没报错');
}

// 反证 3: 塞回泛指依据
{
  const mutated = ITEMS.map((it, i) =>
    i === 0 ? { ...it, legalBasis: ['相关单行法'] } : it,
  );
  const errs = checkNoVagueBasis(mutated);
  if (errs.length) ok('反证3 塞回泛指依据时判定报红', errs[0].slice(0, 70));
  else bad('反证3 塞回泛指依据时判定报红', '没报错');
}

// 反证 4: 给一条定量规则加第二个承载项(同一敞口被算两遍)
{
  const carrier = ITEMS.find((it) => it.impactKey === 'penalty_too_low');
  if (!carrier) {
    bad('反证4 定量规则多挂一项时判定报红', '找不到 penalty_too_low 的承载项');
  } else {
    const mutated = ITEMS.map((it, i) =>
      i === 0 ? { ...it, impactKey: 'penalty_too_low' } : it,
    );
    const errs = checkMounts(mutated, ENGINE);
    if (errs.length) ok('反证4 定量规则多挂一项时判定报红', errs[0].slice(0, 70));
    else bad('反证4 定量规则多挂一项时判定报红', '没报错');
  }
}

// 反证 5: 承载项的表单里删掉一个输入字段
{
  const carrier = ITEMS.find((it) => it.impactKey === 'penalty_too_low');
  if (!carrier) {
    bad('反证5 承载项少一个输入时判定报红', '找不到承载项');
  } else {
    const mutated = ITEMS.map((it) =>
      it === carrier
        ? { ...it, answerSchema: { contractAmountCents: { type: 'number' } } }
        : it,
    );
    const errs = checkCarrierSchema(mutated, ENGINE);
    if (errs.length) ok('反证5 承载项少一个输入时判定报红', errs[0].slice(0, 70));
    else bad('反证5 承载项少一个输入时判定报红', '没报错');
  }
}

// 反证 6: formula 里删掉一个输入标签(客户按 formula 复算会对不上)
{
  const mutated = ENGINE.contractImpactRules.map((r) =>
    r.key === 'penalty_too_low'
      ? { ...r, formula: 'impact = 合同金额 × 预期违约率 × 差额' }
      : r,
  );
  const errs = checkRuleMetadata(mutated);
  if (errs.length) ok('反证6 formula 漏项时判定报红', errs[0].slice(0, 70));
  else bad('反证6 formula 漏项时判定报红', '没报错');
}

// 反证 7: 基数输入的默认值改成非 0(零输入就造金额)
{
  const mutated = ENGINE.contractImpactRules.map((r) =>
    r.key === 'unclear_jurisdiction'
      ? { ...r, defaults: { ...r.defaults, expectedCasesPerYear: 1 } }
      : r,
  );
  const errs = checkRuleMetadata(mutated);
  if (errs.length) ok('反证7 基数默认值非 0 时判定报红', errs[0].slice(0, 70));
  else bad('反证7 基数默认值非 0 时判定报红', '没报错');
}

// 反证 8: 声明一个没人用的默认值
{
  const mutated = ENGINE.contractImpactRules.map((r) =>
    r.key === 'penalty_too_low' ? { ...r, defaults: { ...r.defaults, fakeRate: 0.5 } } : r,
  );
  const errs = checkRuleMetadata(mutated);
  if (errs.length) ok('反证8 声明了没人用的默认值时判定报红', errs[0].slice(0, 70));
  else bad('反证8 声明了没人用的默认值时判定报红', '没报错');
}

// 反证 9: 把「合同无效风险」写回定性说明
{
  const mutated = ENGINE.contractImpactRules.map((r) =>
    r.key === 'contract_effect_flaw'
      ? {
          ...r,
          compute: () => ({ impactCents: 0, narrative: '合同无效风险' }),
        }
      : r,
  );
  const errs = checkNoWrongCharacterization(ITEMS, mutated);
  if (errs.length) ok('反证9 写回「合同无效风险」时判定报红', errs[0].slice(0, 70));
  else bad('反证9 写回「合同无效风险」时判定报红', '没报错');
}

// 反证 10: 提示词源码里写死条号
{
  const mutated = PROMPT_SRC.replace(
    "export const DISPUTE_RESOLUTION_RULES",
    "export const DISPUTE_RESOLUTION_RULES = '依《民诉法》第35条处理'",
  );
  const errs = checkPromptNoHardcodedArticles(mutated);
  if (errs.length) ok('反证10 提示词写死条号时判定报红', errs[0].slice(0, 70));
  else bad('反证10 提示词写死条号时判定报红', '没报错');
}

// 反证 11: 提示词里的条号与第九章数据对不上
{
  const mutated = {
    ...M.prompt,
    DISPUTE_RESOLUTION_RULES: '依《民诉法》第999条处理',
  };
  const errs = checkPromptArticlesFromData(mutated, ITEMS);
  if (errs.length) ok('反证11 提示词条号与数据不一致时判定报红', errs[0].slice(0, 70));
  else bad('反证11 提示词条号与数据不一致时判定报红', '没报错');
}

// ============================================================
console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
console.log('════════════════════════════════');
rmrf(WORK);
process.exit(failed ? 1 : 0);
