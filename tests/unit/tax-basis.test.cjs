#!/usr/bin/env node
// =====================================================
// 税务模块依据守卫 (2026-12-01)
// =====================================================
// 守什么:
//   「税务合规」清单(5 章 20 项)的 legalBasis 是**手写**的中文串, 从来没进过
//   统一法条表, 也从来没被任何守卫覆盖过。2026-12-01 逐条核实官方来源后,
//   查出四类硬缺陷:
//     ① 《增值税暂行条例》已于 2026-01-01 随《增值税法》施行而废止, 但清单里
//        仍有 5 处把它当现行依据 —— **错引了 11 个月**, 而且直接印在客户的
//        审核答题页上(AuditRunner 把 legalBasis 原样渲染出来)。
//     ② 「财税〔2023〕12 号」这个文号**根本不存在**, 真实是
//        「财政部 税务总局公告2023年第12号」—— 文号张冠李戴。
//     ③ 「天津市社保入税实施方案 2024」**查无此文**, 且"2024 起天津试点"的
//        定性是错的(社保费划转 2019 年全国, 天津 2020-11-21 起已交税务征收)。
//     ④ 小型微利企业优惠税率写成"5%/10% 分段" —— 现行是**统一 5%**
//        (减按25%计算应纳税所得额 × 20% 税率), 没有 10% 那一档。
//
// 另外还守一条**提示词与数据打架**(合同模块):
//   contract-review-legal-basis.ts 要求模型「原样摘录上面依据里的条号」,
//   但第九章第 7 项的 legalBasis 是 `仲裁法 相关司法解释` —— 没有条号。
//   上游没给的条号, 模型只能编, 编出来的会印在客户报告里。
//
// 判定全部写成**纯函数**(数据进、错误列表出), 反证时喂坏数据断言真会报错。
//
// 用法: node tests/unit/tax-basis.test.cjs [项目根目录]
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
const WORK = path.join(os.tmpdir(), 'zq-tax-basis-' + process.pid);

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

/** 静态检查前必须剥注释 —— 否则注释里提到的函数名会被当成「真的调用了」 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}
function readSrc(rel) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return '';
  return stripComments(fs.readFileSync(p, 'utf8'));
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
  'src/lib/data/contract-items.ts',
  'src/lib/contract-review-legal-basis.ts',
  'src/lib/tax-engine.ts',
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
    tax: req('lib/data/tax-items.js'),
    contract: req('lib/data/contract-items.js'),
    prompt: req('lib/contract-review-legal-basis.js'),
    engine: req('lib/tax-engine.js'),
  };
  ok('编译并载入 5 个模块', FILES.length + ' 个文件');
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
const TAX = M.tax.taxItems;
const CONTRACT = M.contract.contractItems;

// ============================================================
// 2. 判定函数(全部是纯函数: 数据进、错误列表出)
// ============================================================

/** 依据串可能是多规范: '民法典 第490 条;相关单行法' */
function splitUnits(raw) {
  return String(raw ?? '')
    .split(/[;；]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 这条依据里有没有可解析的条号 */
function hasArticle(basis) {
  for (const seg of splitUnits(basis)) {
    const m = seg.match(/第[^条]*条/);
    if (!m) continue;
    if (REG.normalizeArticle(m[0]).length) return true;
  }
  return false;
}

/**
 * 2.1 税务模块的每一条依据都必须:
 *   ① 规范能被统一法条表认出
 *   ② 不是已废止 / 已被替代的规范
 *   ③ 不是「待核实」(状态没核实的规范不许当依据)
 *   ④ 没有引用该规范里**已失效的条款**(条款级失效)
 */
function checkTaxBasis(items, registry) {
  const errs = [];
  for (const it of items) {
    for (const raw of it.legalBasis || []) {
      for (const unit of splitUnits(raw)) {
        const p = registry.parseCitation(unit);
        if (!p.ok || !p.lawName) {
          errs.push(`${it.chapter}::${it.orderIndex} 「${unit}」 —— 规范认不出, 不许当依据`);
          continue;
        }
        const e = registry.getLawEntry(p.lawName);
        if (!e) {
          errs.push(`${it.chapter}::${it.orderIndex} 「${unit}」 —— 注册表里没有 ${p.lawName}`);
          continue;
        }
        if (e.status === 'repealed') {
          errs.push(`${it.chapter}::${it.orderIndex} 「${unit}」 —— 引用了**已废止**的${p.lawName}`);
          continue;
        }
        if (e.status === 'superseded') {
          errs.push(`${it.chapter}::${it.orderIndex} 「${unit}」 —— 引用了**已被替代**的${p.lawName}`);
          continue;
        }
        if (!e.verified) {
          errs.push(`${it.chapter}::${it.orderIndex} 「${unit}」 —— ${p.lawName} 状态未核实, 不许当依据`);
        }
        if (Array.isArray(e.invalidArticles) && e.invalidArticles.length) {
          const hit = p.articles.filter((n) => e.invalidArticles.includes(n));
          if (hit.length) {
            errs.push(
              `${it.chapter}::${it.orderIndex} 「${unit}」 —— 引用了${p.lawName}**已失效的条款** 第${hit.join('、')}条`,
            );
          }
        }
      }
    }
  }
  return errs;
}

/**
 * 2.2 地方性依据必须标适用地区
 *
 * 口径(用户定的): 全国通用项为主, 地方项明确标「仅××地区适用」。
 *
 * ⚠⚠ 判据必须是「**条目标题**里出现『仅××适用』」, 不能是"全文含该地区名":
 *   规范名本身就带地名(《北京市劳动合同规定》里就有"北京"),
 *   全文包含检查会**恒真** —— 那样的守卫等于没有守卫(反证6 就是这么抓到的)。
 */
function checkLocalScope(items, registry) {
  const errs = [];
  for (const it of items) {
    for (const raw of it.legalBasis || []) {
      for (const unit of splitUnits(raw)) {
        const p = registry.parseCitation(unit);
        if (!p.ok || !p.lawName) continue;
        const e = registry.getLawEntry(p.lawName);
        if (!e || !e.region) continue;
        const marker = `仅${e.region}适用`;
        if (!String(it.title || '').includes(marker)) {
          errs.push(`${it.chapter}::${it.orderIndex} 「${unit}」 —— 地方性依据, 但条目标题里没标「${marker}」`);
        }
      }
    }
  }
  return errs;
}

/**
 * 2.3 关键内容口径: 小型微利企业优惠税率
 *
 * ⚠ 为什么必须机械保障:
 *   清单原来写「≤100 万部分 5%, 100-300 万部分 10% 综合」——
 *   现行政策(财政部 税务总局公告2023年第12号第三条)是
 *   「减按25%计算应纳税所得额, 按20%的税率缴纳企业所得税」= **统一 5%**,
 *   根本没有 10% 那一档(5%/10% 是 2021-2022 年的旧口径, 早就停了)。
 *   税率算错会直接变成客户的税负测算错误 —— 比引错条号更严重。
 */
function checkMicroTaxRate(items) {
  const errs = [];
  for (const it of items) {
    const blob = [it.title, it.keyPoints, ...(it.legalBasis || [])].join(' ');
    const isMicro = /小微|小型微利/.test(blob);
    if (!isMicro) continue;
    if (!/25\s*%/.test(blob)) {
      errs.push(`${it.chapter}::${it.orderIndex} 「${it.title}」 —— 小微利口径缺少「减按25%计算应纳税所得额」`);
    }
    if (!/20\s*%/.test(blob)) {
      errs.push(`${it.chapter}::${it.orderIndex} 「${it.title}」 —— 小微利口径缺少「按20%的税率缴纳」`);
    }
    if (/10\s*%/.test(blob)) {
      errs.push(
        `${it.chapter}::${it.orderIndex} 「${it.title}」 —— 小微利口径出现 10%(现行是统一 5%, 没有 10% 档)`,
      );
    }
  }
  return errs;
}

/**
 * 2.4 喂给 AI 的依据块: **没有条号的依据必须被显式标注**
 *
 * ⚠ 为什么必须机械保障:
 *   提示词规则要求模型「原样摘录上面依据里的条号」, 但上游有的依据根本没有
 *   条号(第九章第 7 项 `仲裁法 相关司法解释`)。上游没给的条号, 模型只能编 ——
 *   编出来的"法律依据"会直接印在客户的审核报告里。
 *   → 渲染层必须把"这里没有条号"标出来, 并且规则必须禁止补写。
 */
function checkBasisBlockMarking(items, block, marker) {
  const errs = [];
  for (const it of items) {
    for (const raw of it.legalBasis || []) {
      if (hasArticle(raw)) continue;
      if (!block.includes(`${raw} ${marker}`)) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${raw}」 —— 没有条号, 但依据块里没标「未指定条号」`);
      }
    }
  }
  return errs;
}

// ============================================================
// 3. 执行检查
// ============================================================
console.log('\n▶ 2 税务模块依据');
{
  const errs = checkTaxBasis(TAX, REG);
  if (errs.length) errs.slice(0, 10).forEach((e) => bad('税务依据有问题', e));
  else {
    const units = TAX.reduce((n, it) => n + (it.legalBasis || []).length, 0);
    ok('税务模块每条依据都可解析、现行有效、条款未失效', `${units} 条依据`);
  }
}
{
  const errs = checkLocalScope(TAX, REG);
  if (errs.length) errs.slice(0, 6).forEach((e) => bad('地方性依据没标适用范围', e));
  else ok('地方性依据都标了适用地区', '天津');
}
{
  const errs = checkMicroTaxRate(TAX);
  if (errs.length) errs.slice(0, 6).forEach((e) => bad('小微利税率口径错', e));
  else ok('小微利优惠税率口径正确(25% × 20% = 统一 5%)');
}

console.log('\n▶ 3 喂给 AI 的依据块(合同模块)');
let BASIS_BLOCK = '';
{
  const ch9 = CONTRACT.filter((i) => i.chapter === '9');
  BASIS_BLOCK = M.prompt.disputeResolutionBasis();
  const errs = checkBasisBlockMarking(ch9, BASIS_BLOCK, M.prompt.NO_ARTICLE_MARK);
  if (errs.length) errs.slice(0, 6).forEach((e) => bad('依据块缺「未指定条号」标注', e));
  else ok('没有条号的依据都被显式标注', `${ch9.length} 项 / 第九章`);

  // ⚠⚠ 2026-12-01(第十八版): 第九章的依据**已全部归一成规范形式**,
  //   于是上面那条检查在真实数据上**没有对象可查** —— 没东西可标就不报错,
  //   看上去一直绿, 实际已经失去牙齿(恒真的检查等于没有检查)。
  //   → 必须自己造一个「没有条号的依据」渲染一遍, 证明标注机制真的还在。
  const NO_ART_BASIS = '仲裁法 相关司法解释';
  const synthetic = ch9.map((it, i) =>
    i === 0 ? { ...it, legalBasis: [...(it.legalBasis || []), NO_ART_BASIS] } : it,
  );
  const syntheticBlock = M.prompt.renderChapterBasis('9', synthetic);
  const errs2 = checkBasisBlockMarking(synthetic, syntheticBlock, M.prompt.NO_ARTICLE_MARK);
  if (errs2.length) {
    errs2.slice(0, 4).forEach((e) => bad('造出来的「无条号依据」没被标注(检查已失效)', e));
  } else {
    ok('造出来的「无条号依据」确实被显式标注(这条检查还活着)', NO_ART_BASIS);
  }

  // 规则本身必须禁止补写条号
  const rules = M.prompt.DISPUTE_RESOLUTION_RULES || '';
  if (rules.includes('禁止补写') && rules.includes('未指定条号')) {
    ok('提示词规则明确禁止补写条号');
  } else {
    bad('提示词规则没有禁止补写条号', 'DISPUTE_RESOLUTION_RULES 缺少「禁止补写」约束');
  }
}

// ============================================================
// 4. 反证(改坏必须报红 —— 证明守卫不是恒绿)
// ============================================================
console.log('\n▶ 4 反证(改坏必须报红)');

// 反证 1: 把一条已废止的规范塞进税务依据
{
  const dead = Object.keys(REG.LAW_REGISTRY).find((k) => {
    const e = REG.getLawEntry(k);
    return e && e.status === 'repealed';
  });
  if (!dead) {
    bad('反证1 已废止规范被引用时判定报红', '注册表里没有 repealed 条目, 无法构造反证');
  } else {
    const mutated = TAX.map((it, i) =>
      i === 0 ? { ...it, legalBasis: [...(it.legalBasis || []), `《${dead}》`] } : it,
    );
    const errs = checkTaxBasis(mutated, REG);
    if (errs.length) ok('反证1 已废止规范被引用时判定报红', errs[0].slice(0, 72));
    else bad('反证1 已废止规范被引用时判定报红', '没报错');
  }
}

// 反证 2: 引用注册表里标了「条款已失效」的条号
{
  const withInvalid = Object.keys(REG.LAW_REGISTRY).find((k) => {
    const e = REG.getLawEntry(k);
    return e && Array.isArray(e.invalidArticles) && e.invalidArticles.length;
  });
  if (!withInvalid) {
    bad('反证2 引用失效条款时判定报红', '注册表里没有带 invalidArticles 的条目, 无法构造反证');
  } else {
    const e = REG.getLawEntry(withInvalid);
    const art = e.invalidArticles[0];
    const mutated = TAX.map((it, i) =>
      i === 0 ? { ...it, legalBasis: [...(it.legalBasis || []), `《${withInvalid}》第${art}条`] } : it,
    );
    const errs = checkTaxBasis(mutated, REG);
    if (errs.length) ok('反证2 引用失效条款时判定报红', errs[0].slice(0, 72));
    else bad('反证2 引用失效条款时判定报红', '没报错');
  }
}

// 反证 3: 引用「状态未核实」的规范
{
  const unverified = Object.keys(REG.LAW_REGISTRY).find((k) => {
    const e = REG.getLawEntry(k);
    return e && e.verified !== true && e.status !== 'repealed' && e.status !== 'superseded';
  });
  if (!unverified) {
    bad('反证3 引用未核实规范时判定报红', '注册表里没有 verified!=true 的条目, 无法构造反证');
  } else {
    const mutated = TAX.map((it, i) =>
      i === 0 ? { ...it, legalBasis: [...(it.legalBasis || []), `《${unverified}》`] } : it,
    );
    const errs = checkTaxBasis(mutated, REG);
    if (errs.length) ok('反证3 引用未核实规范时判定报红', errs[0].slice(0, 72));
    else bad('反证3 引用未核实规范时判定报红', '没报错');
  }
}

// 反证 4: 依据块里把「未指定条号」的标注去掉
{
  const ch9 = CONTRACT.filter((i) => i.chapter === '9');
  // ⚠ 2026-12-01(第十八版): 第九章的依据已全部归一, 真实数据里**没有**「没有条号的依据」了 ——
  //   所以反证必须自己造一个, 否则「去掉标注」没有任何东西可检 → 恒绿 → 反证失效。
  const NO_ART_BASIS = '仲裁法 相关司法解释';
  const synthetic = ch9.map((it, i) =>
    i === 0 ? { ...it, legalBasis: [...(it.legalBasis || []), NO_ART_BASIS] } : it,
  );
  const syntheticBlock = M.prompt.renderChapterBasis('9', synthetic);
  const stripped = syntheticBlock.replace(/\s*（未指定条号, 不得自行补写条号）/g, '');
  const errs = checkBasisBlockMarking(synthetic, stripped, M.prompt.NO_ARTICLE_MARK);
  if (errs.length) ok('反证4 标注被去掉时判定报红', errs[0].slice(0, 72));
  else bad('反证4 标注被去掉时判定报红', '没报错');
}

// 反证 5: 小微利口径改回 5%/10% 分段
{
  const microIdx = TAX.findIndex((it) =>
    /小微|小型微利/.test([it.title, it.keyPoints, ...(it.legalBasis || [])].join(' ')),
  );
  if (microIdx < 0) {
    bad('反证5 小微利税率口径改坏时判定报红', '税务模块里找不到小微利相关条目, 无法构造反证');
  } else {
    const mutated = TAX.map((it, i) =>
      i === microIdx
        ? { ...it, keyPoints: (it.keyPoints || '') + ' ≤100 万部分 5%, 100-300 万部分 10% 综合' }
        : it,
    );
    const errs = checkMicroTaxRate(mutated);
    if (errs.length) ok('反证5 小微利税率口径改坏时判定报红', errs[0].slice(0, 72));
    else bad('反证5 小微利税率口径改坏时判定报红', '没报错');
  }
}

// 反证 6: 地方性依据去掉地区标注
{
  const local = Object.keys(REG.LAW_REGISTRY).find((k) => {
    const e = REG.getLawEntry(k);
    return e && e.region;
  });
  if (!local) {
    bad('反证6 地方依据去掉地区时判定报红', '注册表里没有带 region 的条目, 无法构造反证');
  } else {
    const e = REG.getLawEntry(local);
    const mutated = [
      {
        chapter: '1',
        chapterTitle: 'x',
        orderIndex: 1,
        title: '测试项',
        keyPoints: 'x',
        legalBasis: [`《${local}》`],
        riskLevel: 'MID',
      },
    ];
    const errs = checkLocalScope(mutated, REG);
    if (errs.length) ok('反证6 地方依据去掉地区时判定报红', errs[0].slice(0, 72));
    else bad('反证6 地方依据去掉地区时判定报红', '没报错(实际地区=' + e.region + ')');
  }
}

// ============================================================
// 5. 税务计算口径 —— 真跑 tax-engine.ts, 用**具体数字**钉住
// ============================================================
//
// ⚠⚠ 为什么这一组比"依据能不能解析"更要命:
//   依据错了, 客户看到的是"引错了一条法";
//   **算错了, 客户看到的是错的税额** —— 那是要真金白银掏的数。
//   2026-12-01 就在 tax-engine.ts 里抓出 5 处计算口径错误:
//     ① 小微利按 5%/10% 分段(旧口径) → 100~300 万那档算高一倍
//     ② 小规模超过起征点按 3% 全额 → 现行减按 1%, 算高 3 倍
//     ③ 起征点判定用 <= → 正好 10 万时少算一次税
//     ④ 印花税运输合同 0.05% → 现行 0.03%, 算高 67%
//     ⑤ 资产总额门槛写成了 5000 万的 10 倍 → 错判小微利资格
//   所以这里把每个算例的**确切数值**钉死, 并配变异反证。
console.log('\n▶ 5 税务计算口径(真跑 tax-engine.ts)');

/** 算例: 每条给一个确切期望值(单位见 name) */
const ENGINE_CASES = [
  {
    name: '小微利 200 万应税所得 → 税额 10 万元(统一 5%, 不是旧口径的 15 万)',
    expect: 10000000,
    run: (e) =>
      e.calcSmallMicroTax({
        annual_taxable_income_cents: 200000000,
        headcount: 50,
        total_assets_cents: 2000000000,
      }).total_tax_cents,
  },
  {
    name: '小微利 50 万应税所得 → 税额 2.5 万元',
    expect: 2500000,
    run: (e) =>
      e.calcSmallMicroTax({
        annual_taxable_income_cents: 50000000,
        headcount: 10,
        total_assets_cents: 1000000000,
      }).total_tax_cents,
  },
  {
    name: '小微利有效税率 = 5.00%',
    expect: 0.05,
    run: (e) =>
      e.calcSmallMicroTax({
        annual_taxable_income_cents: 200000000,
        headcount: 50,
        total_assets_cents: 2000000000,
      }).effective_rate,
  },
  {
    name: '应税所得 500 万(超 300 万) → 按 25% 法定税率',
    expect: 125000000,
    run: (e) =>
      e.calcSmallMicroTax({
        annual_taxable_income_cents: 500000000,
        headcount: 50,
        total_assets_cents: 2000000000,
      }).total_tax_cents,
  },
  {
    name: '资产总额刚好 5000 万 → 仍符合小微利',
    expect: true,
    run: (e) =>
      e.calcSmallMicroTax({
        annual_taxable_income_cents: 200000000,
        headcount: 50,
        total_assets_cents: 5000000000,
      }).eligible,
  },
  {
    name: '资产总额 5000 万 + 1 元 → 不符合(门槛是 5000 万, 不是 5 亿)',
    expect: false,
    run: (e) =>
      e.calcSmallMicroTax({
        annual_taxable_income_cents: 200000000,
        headcount: 50,
        total_assets_cents: 5000000001,
      }).eligible,
  },
  {
    name: '小规模月销 5 万 → 免征(起征点是 10 万 = 10,000,000 分)',
    expect: 0,
    run: (e) =>
      e.calcVatExemption({ monthly_sales_cents: 5000000, taxpayer_type: 'small_scale' })
        .payable_cents,
  },
  {
    name: '小规模月销 2 万 → 免征(旧口径门槛 1 万元会把这里判成要交税)',
    expect: 0,
    run: (e) =>
      e.calcVatExemption({ monthly_sales_cents: 2000000, taxpayer_type: 'small_scale' })
        .payable_cents,
  },
  {
    name: '小规模月销 20 万 → 减按 1% = 2000 元',
    expect: 200000,
    run: (e) =>
      e.calcVatExemption({ monthly_sales_cents: 20000000, taxpayer_type: 'small_scale' })
        .payable_cents,
  },
  {
    name: '小规模月销正好 10 万 → 达到起征点, 按 1% = 1000 元',
    expect: 100000,
    run: (e) =>
      e.calcVatExemption({ monthly_sales_cents: 10000000, taxpayer_type: 'small_scale' })
        .payable_cents,
  },
  {
    name: '小规模季销正好 30 万 → 达到起征点, 按 1% = 3000 元',
    expect: 300000,
    run: (e) =>
      e.calcVatExemption({ quarterly_sales_cents: 30000000, taxpayer_type: 'small_scale' })
        .payable_cents,
  },
  {
    name: '印花税运输合同 100 万 → 0.03% = 300 元',
    expect: 30000,
    run: (e) =>
      e.calcStampDuty({ contract_type: 'cargo_transport', contract_amount_cents: 100000000 })
        .payable_cents,
  },
  {
    name: '印花税购销合同 100 万 → 0.03% = 300 元',
    expect: 30000,
    run: (e) =>
      e.calcStampDuty({ contract_type: 'purchase_sale', contract_amount_cents: 100000000 })
        .payable_cents,
  },
  {
    name: '印花税小额 100 元 → 计算值 0.03 元(3 分), 但 1 元以下缴税凭证为零',
    expect: 3,
    run: (e) =>
      e.calcStampDuty({ contract_type: 'purchase_sale', contract_amount_cents: 10000 }).tax_cents,
  },
  {
    name: '印花税小额 100 元 → 实际应缴 0(1 元以下, 公告2012年第25号)',
    expect: 0,
    run: (e) =>
      e.calcStampDuty({ contract_type: 'purchase_sale', contract_amount_cents: 10000 })
        .payable_cents,
  },
  {
    name: '印花税 5000 元购销 → 计算值 1.5 元(150 分), 超过 1 元要照缴',
    expect: 150,
    run: (e) =>
      e.calcStampDuty({ contract_type: 'purchase_sale', contract_amount_cents: 500000 })
        .payable_cents,
  },
  {
    name: '印花税 2000 元购销 → 计算值 0.6 元(60 分), 1 元以下归零(旧"1 角"口径会要缴 0.6 元)',
    expect: 0,
    run: (e) =>
      e.calcStampDuty({ contract_type: 'purchase_sale', contract_amount_cents: 200000 })
        .payable_cents,
  },
  {
    name: '印花税 2000 元购销 → 计算值 0.6 元(60 分)',
    expect: 60,
    run: (e) =>
      e.calcStampDuty({ contract_type: 'purchase_sale', contract_amount_cents: 200000 }).tax_cents,
  },
];

/** 判定: 纯函数(engine 进、错误列表出) */
function checkTaxEngine(engine, cases) {
  const errs = [];
  for (const c of cases) {
    let got;
    try {
      got = c.run(engine);
    } catch (e) {
      errs.push(`${c.name} —— 调用抛错: ${(e && e.message ? e.message : String(e)).slice(0, 60)}`);
      continue;
    }
    if (got !== c.expect) {
      errs.push(`${c.name} —— 期望 ${c.expect}, 实得 ${got}`);
    }
  }
  return errs;
}

{
  const errs = checkTaxEngine(M.engine, ENGINE_CASES);
  if (errs.length) errs.slice(0, 10).forEach((e) => bad('税务计算口径错', e));
  else ok('税务计算口径全部正确(真跑 tax-engine.ts)', `${ENGINE_CASES.length} 个算例`);
}

// ============================================================
// 6. 计算口径的变异反证 —— 改坏源码 → **编译后真跑** → 必须报红
// ============================================================
//
// ⚠⚠ 这一组是"数值守卫"的核心:
//   数值守卫最常见的假绿是「断言写对了, 但根本没接上引擎」——
//   所以这里把 tax-engine.ts **复制一份改坏**, 单独编译, require 进来,
//   用**同一套算例**跑一遍, 断言它真的会报错。
//   光做源码级 grep 不算 —— 那种守卫证明不了数值真的变了。
console.log('\n▶ 6 计算口径变异反证(复制源码改坏 → 编译 → 真跑)');

/** 把 tax-engine.ts 复制 → 改坏 → 单独编译 → require */
function mutateAndCompile(pairs) {
  const outDir = path.join(WORK, 'out-mut-' + Math.random().toString(36).slice(2, 8));
  const srcDir = path.join(outDir, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
  const orig = fs.readFileSync(path.join(ROOT, 'src/lib/tax-engine.ts'), 'utf8');
  let mutated = orig;
  for (const [from, to] of pairs) {
    if (!mutated.includes(from)) {
      return { error: '变异锚点没找到: ' + String(from).slice(0, 50) };
    }
    mutated = mutated.replace(from, to);
  }
  const mutFile = path.join(srcDir, 'tax-engine.ts');
  fs.writeFileSync(mutFile, mutated, 'utf8');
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
      mutFile,
    ],
    { cwd: ROOT, stdio: 'pipe' },
  );
  return { engine: require(path.join(outDir, 'js', 'tax-engine.js')) };
}

const MUTATIONS = [
  {
    label: '小微利改回 5%/10% 分段',
    pairs: [
      [
        'const taxYuan = incomeYuan * MICRO_ACTUAL_RATE;',
        'const taxYuan = incomeYuan <= 1_000_000 ? incomeYuan * 0.05 : 1_000_000 * 0.05 + (incomeYuan - 1_000_000) * 0.1;',
      ],
    ],
  },
  {
    label: '小规模增值税改回 3% 全额',
    pairs: [['const VAT_SMALL_SCALE_REDUCED_RATE = 0.01;', 'const VAT_SMALL_SCALE_REDUCED_RATE = 0.03;']],
  },
  {
    label: '起征点边界改回 <=',
    pairs: [
      [
        'const exempt = monthly < VAT_THRESHOLD_MONTHLY_CENTS;',
        'const exempt = monthly <= VAT_THRESHOLD_MONTHLY_CENTS;',
      ],
    ],
  },
  {
    label: '印花税运输合同改回 0.05%',
    // ⚠ 2026-12-02: 税率表搬到了导出的 STAMP_DUTY_RATES(单一事实源), 锚点跟着搬。
    pairs: [["cargo_transport: { rate: 0.0003, label: '运输合同', rateLabel: '万分之三' },", "cargo_transport: { rate: 0.0005, label: '运输合同', rateLabel: '万分之五' },"]],
  },
  {
    label: '资产总额门槛改回 5000 万的 10 倍',
    // ⚠ 2026-12-02: 门槛改成取导出的 MICRO_LIMITS(单一事实源), 锚点跟着搬。
    pairs: [['totalAssetsCents: 5_000_000_000,', 'totalAssetsCents: 50_000_000_000,']],
  },
  {
    label: '把印花税"1 元以下归零"改回旧的"不足 1 角免征"',
    pairs: [
      [
        'const payableCents = computedCents < 100 ? 0 : computedCents; // 1 元 = 100 分',
        'const payableCents = computedCents < 10 ? 0 : computedCents;',
      ],
    ],
  },
];

for (const mut of MUTATIONS) {
  let res;
  try {
    res = mutateAndCompile(mut.pairs);
  } catch (e) {
    res = { error: (e && e.message ? e.message : String(e)).slice(0, 120) };
  }
  if (res.error) {
    bad('反证 ' + mut.label + ' 判定报红', res.error);
    continue;
  }
  const errs = checkTaxEngine(res.engine, ENGINE_CASES);
  if (errs.length) ok('反证 ' + mut.label + ' 判定报红', errs[0].slice(0, 72));
  else bad('反证 ' + mut.label + ' 判定报红', '改坏了却没报错 —— 守卫没真接上引擎');
}

console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
console.log('════════════════════════════════');

rmrf(WORK);
process.exit(failed ? 1 : 0);