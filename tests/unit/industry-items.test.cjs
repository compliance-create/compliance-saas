#!/usr/bin/env node
// =====================================================
// 行业风险类型化守卫 (2026-11-27)
// =====================================================
// 守什么:
//   2026-11-27 之前, 6 个行业落地页点进「开始劳动用工合规审核」后,
//   审核清单 **79 项完全一样** —— industryCode 只参与算钱, 从不参与清单筛选。
//   改造方案: 通用 79 项一条不删 + 新增 54 项行业专属项(industryScope 区分),
//   审核页/报告页/PDF/DOCX 按「行业专属 + 通用」两段呈现。
//
// 五组检查:
//   1. 载入       —— 编译并载入**真实**的 TS 模块(不是复制文本, 不是打桩)
//   2. 内容守卫   —— 54 条 / 行业归属 / impactKey / 章节不打架 / 计数与文案一致
//   3. 金额守卫   —— 行业项金额**恒为 0**, 且加不加行业项总额一模一样
//   4. 接线守卫   —— 审核页/报告页/导出/表单/落地页真的调用了分区函数
//   5. 行为守卫   —— 分区与排序的纯函数行为(含「不是字符串排序」这类细节)
//
// ⚠⚠⚠ 第 3 组是这个守卫的核心, 也是最容易被写错的地方:
//   ⚠ 复用通用项的 impactKey 不行 —— 同一笔损失会被计两次。
//   ⚠ 曾经还有第二条: impactKey **留空 ≠ 金额为 0** —— computeImpact 找不到规则时会走兜底公式
//     (净利 × 0.5%/0.1%/0.02%), 54 项若各走兜底, 会凭空多出净利 10% 上下。
//     **该兜底公式已于 2026-12-03 整体删除**(找不到规则 → 金额 0 + 文案「未挂载量化规则」),
//     所以「留空」这条路现在**不再**造钱 —— 但行业项仍应显式挂 industry_qualitative:
//       「这项本来就是识别项」与「这项漏配了公式」在报告里是两回事。
//   所以行业项必须挂 industry_qualitative(恒返回 0 的定性规则)。
//   **第 3 组的反证**证明这两条性质都成立 —— 免得这条守卫恒绿:
//     ① 行业项留空 → 金额**不变**(兜底确实没了), 且把兜底改回来时**必须报红**;
//     ② 行业项复用通用定量规则 → 金额**变大**(同一笔损失算两遍)。
//
// ⚠ 第 4 组的意义: 「纯逻辑 ≠ 有人调用」。
//   上一轮踩过的坑就是「函数写得挺好, 但没人调用它」。
//   所以这里逐个文件断言真的调用了, 并且**反证**: 注入坏副本必须被判红。
//
// 用法: node tests/unit/industry-items.test.cjs [项目根目录]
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
const WORK = path.join(os.tmpdir(), 'zq-industry-items-test-' + process.pid);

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

// ------------------------------------------------------------
// 静态检查前必须剥注释 —— 否则注释里提到的函数名会被当成「真的调用了」
// ⚠ 剥块注释的正则不能用在 shell 脚本上(shell 没有块注释, /* 是路径通配符)
//   这里只处理 .ts/.tsx, 安全。
// ------------------------------------------------------------
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

// ============================================================
// 1. 编译 + 载入真实模块
// ============================================================
console.log('▶ 1 载入: 编译真实的 TS 模块并 require');
rmrf(WORK);
fs.mkdirSync(WORK, { recursive: true });

const OUT = path.join(WORK, 'out');
const FILES = [
  'src/lib/industry-codes.ts',
  'src/lib/industry-scope.ts',
  'src/lib/impact-engine.ts',
  'src/lib/industries.ts',
  'src/lib/data/labour-items.ts',
  'src/lib/data/labour-industry-items.ts',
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
      ...FILES.map((f) => path.join(ROOT, f)),
    ],
    { cwd: ROOT, stdio: 'pipe' },
  );
  const req = (rel) => require(path.join(OUT, rel));
  M = {
    codes: req('lib/industry-codes.js'),
    scope: req('lib/industry-scope.js'),
    engine: req('lib/impact-engine.js'),
    industries: req('lib/industries.js'),
    general: req('lib/data/labour-items.js'),
    specific: req('lib/data/labour-industry-items.js'),
  };
  ok('编译并载入 6 个模块', FILES.length + ' 个文件');
} catch (e) {
  bad('编译/载入失败', (e && e.message ? e.message : String(e)).slice(0, 300));
}

// 后面所有组都依赖 M —— 载入失败就没法继续了
if (!M) {
  console.log('');
  console.log('结果: ' + passed + ' 通过, ' + failed + ' 失败');
  rmrf(WORK);
  process.exit(1);
}

const generalItems = M.general.labourItems;
const industryItems = M.specific.labourIndustryItems;
const { INDUSTRY_CODES } = M.codes;
const SCOPE = M.scope;
const ENGINE = M.engine;
const { INDUSTRIES, INDUSTRY_SLUGS, isIndustrySlug } = M.industries;

// ============================================================
// 2. 内容守卫
// ============================================================
console.log('▶ 2 内容守卫: 54 条行业专属项的结构与口径');

// 2.1 总条数
if (industryItems.length === 54) {
  ok('行业专属项 54 条', '实际 ' + industryItems.length);
} else {
  bad('行业专属项条数不对', '期望 54, 实际 ' + industryItems.length);
}

// 2.2 通用项一条不少, 且没被误挂行业归属 / 定性 impactKey
{
  const generalWithScope = generalItems.filter((i) => (i.industryScope ?? '') !== '');
  const generalWithQual = generalItems.filter(
    (i) => i.impactKey === SCOPE.INDUSTRY_QUALITATIVE_IMPACT_KEY,
  );
  if (generalItems.length === 79) {
    ok('通用项 79 条一条没少');
  } else {
    bad('通用项条数不对', '期望 79, 实际 ' + generalItems.length);
  }
  if (generalWithScope.length === 0) {
    ok('通用项没有混进行业归属');
  } else {
    bad('通用项被挂了 industryScope', generalWithScope.length + ' 条');
  }
  if (generalWithQual.length === 0) {
    ok('通用项没有误挂定性 impactKey');
  } else {
    bad('通用项被挂上 industry_qualitative', generalWithQual.length + ' 条');
  }
}

// 2.3 每条行业项: 行业归属合法 + impactKey 必须是定性 key + 章节是纯数字
{
  const badScope = industryItems.filter(
    (i) => !INDUSTRY_CODES.includes(i.industryScope) || i.industryScope === 'general',
  );
  const badImpact = industryItems.filter(
    (i) => i.impactKey !== SCOPE.INDUSTRY_QUALITATIVE_IMPACT_KEY,
  );
  const badChapter = industryItems.filter((i) => !/^\d+$/.test(String(i.chapter)));
  if (badScope.length === 0) {
    ok('每条行业项的行业归属都在白名单里', '共 6 个行业');
  } else {
    bad(
      '行业归属不合法',
      badScope
        .slice(0, 3)
        .map((i) => i.title + ' → ' + i.industryScope)
        .join(' | '),
    );
  }
  if (badImpact.length === 0) {
    ok('每条行业项都挂了定性 impactKey', SCOPE.INDUSTRY_QUALITATIVE_IMPACT_KEY);
  } else {
    bad(
      '行业项的 impactKey 不是定性 key',
      badImpact.length + ' 条 —— 留空会落进兜底公式(净利×0.5%), 复用通用 key 会重复计钱',
    );
  }
  if (badChapter.length === 0) {
    ok('章节号全是纯数字字符串');
  } else {
    bad('章节号不是纯数字', badChapter.map((i) => i.chapter).join(','));
  }
}

// 2.4 行业项的章节不能与通用项打架(否则 seed 的稳定键会串到用户已有作答)
{
  const generalChapters = new Set(generalItems.map((i) => String(i.chapter)));
  const clash = industryItems.filter((i) => generalChapters.has(String(i.chapter)));
  if (clash.length === 0) {
    ok('行业项章节与通用项不冲突', '通用项 ' + [...generalChapters].sort((a, b) => Number(a) - Number(b)).join(',') + ' / 行业项 ' +
      [...new Set(industryItems.map((i) => String(i.chapter)))].sort((a, b) => Number(a) - Number(b)).join(','));
  } else {
    bad('行业项与通用项章节冲突', clash.length + ' 条');
  }
}

// 2.5 稳定键唯一(seed 按 chapter::orderIndex 幂等更新)
{
  const keys = industryItems.map((i) => `${i.chapter}::${i.orderIndex}`);
  const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
  if (dup.length === 0) {
    ok('稳定键 (chapter::orderIndex) 无重复');
  } else {
    bad('稳定键重复', dup.join(','));
  }
}

// 2.6 每个行业的条数与落地页文案里写的数字一致
{
  const counts = {};
  for (const i of industryItems) counts[i.industryScope] = (counts[i.industryScope] || 0) + 1;
  let mismatch = [];
  for (const ind of INDUSTRIES) {
    const declared = ind.labourIndustryItemCount;
    const actual = counts[ind.slug] || 0;
    if (declared === undefined) {
      mismatch.push(ind.slug + ': 没写条数');
    } else if (declared !== actual) {
      mismatch.push(ind.slug + ': 文案写 ' + declared + ', 实际 ' + actual);
    }
  }
  if (mismatch.length === 0) {
    ok('落地页写的条数与实际条数逐个对得上', JSON.stringify(counts));
  } else {
    bad('落地页条数与实际不符', mismatch.join(' | '));
  }
  const empty = Object.keys(counts).filter((k) => counts[k] === 0);
  if (empty.length === 0 && Object.keys(counts).length === 6) {
    ok('6 个行业都各有专属项', '行业差异是真的存在');
  } else {
    bad('行业覆盖不全', JSON.stringify(counts));
  }
}

// 2.7 标题不重复(行业内、跨行业、与通用项之间)
{
  const titles = industryItems.map((i) => i.title);
  const dup = titles.filter((t, i) => titles.indexOf(t) !== i);
  const generalTitles = new Set(generalItems.map((i) => i.title));
  const clash = titles.filter((t) => generalTitles.has(t));
  if (dup.length === 0) {
    ok('行业项标题互不重复');
  } else {
    bad('行业项标题重复', dup.join(','));
  }
  if (clash.length === 0) {
    ok('行业项标题不与通用项撞车');
  } else {
    bad('行业项标题与通用项重复', clash.join(','));
  }
}

// 2.8 行业 slug 白名单与 industry-codes 一致
{
  const notInCodes = INDUSTRIES.filter((i) => !INDUSTRY_SLUGS.includes(i.slug));
  const badSlug = INDUSTRIES.filter((i) => !isIndustrySlug(i.slug));
  if (notInCodes.length === 0 && badSlug.length === 0) {
    ok('落地页 slug 全在行业代码白名单里', INDUSTRY_SLUGS.join(','));
  } else {
    bad('落地页 slug 与行业代码对不上', (notInCodes.length ? notInCodes.map((i) => i.slug) : []).join(','));
  }
  // 白名单要能挡掉拼错的 slug
  if (!isIndustrySlug('food') && !isIndustrySlug('nope') && !isIndustrySlug('')) {
    ok('白名单能挡掉非法 slug', 'food / nope / 空串 都被拒');
  } else {
    bad('白名单没挡住非法 slug', 'isIndustrySlug 对非法值返回了 true');
  }
}

// 2.9 对外文案里的数字必须与代码一致
//   ⚠ 页面写「79 项 + 54 项」, 代码里改了一条 → 文案就过期了。
//   而文案过期正是「不准编造数字」红线最容易被踩的地方(数字本身曾经是真的)。
{
  const counts = {};
  for (const i of industryItems) counts[i.industryScope] = (counts[i.industryScope] || 0) + 1;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const generalCount = generalItems.length;
  // 文案里用的行业简称(与 industries/page.tsx 里的写法一致)
  const SHORT = {
    catering: '餐饮',
    retail: '商贸零售',
    service: '专业服务',
    tech: '科技互联网',
    construction: '建筑劳务',
    manufacturing: '制造加工',
  };
  const expectedBreakdown = INDUSTRY_SLUGS.map((s) => SHORT[s] + ' ' + (counts[s] || 0)).join(' / ');

  const CLAIMS = [
    {
      file: 'src/app/(marketing)/industries/page.tsx',
      tokens: ['6 个行业另有 ' + total + ' 项专属审核项', expectedBreakdown],
      why: '行业总览页',
    },
    {
      file: 'src/app/page.tsx',
      tokens: [generalCount + ' 项通用审核点', total + ' 项专属审核点'],
      why: '首页模块卡片',
    },
    {
      file: 'src/app/(marketing)/pricing/page.tsx',
      tokens: ['劳动' + generalCount + '项通用+' + total + '项行业专属'],
      why: '定价页功能对比',
    },
    {
      file: 'src/app/layout.tsx',
      tokens: [generalCount + ' 项通用清单', total + ' 项行业专属清单'],
      why: '站点 metadata',
    },
  ];

  let missing = [];
  for (const c of CLAIMS) {
    const p = path.join(ROOT, c.file);
    if (!fs.existsSync(p)) {
      missing.push(c.file + ': 文件不存在');
      continue;
    }
    const src = fs.readFileSync(p, 'utf8');
    for (const tok of c.tokens) {
      if (!src.includes(tok)) missing.push(c.file + ': 找不到「' + tok + '」(' + c.why + ')');
    }
  }
  if (missing.length === 0) {
    ok(
      '对外文案的数字与代码一致',
      '通用 ' + generalCount + ' + 行业 ' + total + ' · ' + expectedBreakdown,
    );
  } else {
    bad('对外文案的数字对不上代码', missing.join(' | '));
  }
}

// ============================================================
// 3. 金额守卫 —— 行业项恒为 0, 金额口径与改造前完全一致
// ============================================================
console.log('▶ 3 金额守卫: 行业项不折算金额, 加不加行业项总额一样');

const assumption = ENGINE.deriveAssumptions({
  revenueCents: 50_000_000,
  grossMargin: 0.4,
  headcount: 10,
  avgSalaryCents: 800_000,
  industryCode: 'catering',
});

// 3.1 每条行业项算出来必须是 0
{
  let nonZero = [];
  let withFactor = [];
  for (const it of industryItems) {
    const r = ENGINE.computeImpact(it.impactKey, it.riskLevel, assumption, {
      compliant: false,
      note: '测试',
    });
    if (r.impactCents !== 0) nonZero.push(it.title + '=' + r.impactCents);
    if (String(r.narrative || '').includes('风险系数')) withFactor.push(it.title);
  }
  if (nonZero.length === 0) {
    ok('54 条行业项的金额全是 0');
  } else {
    bad('行业项算出了金额', nonZero.slice(0, 3).join(' | '));
  }
  if (withFactor.length === 0) {
    ok('行业项的说明里没有「风险系数」这种无意义的描述');
  } else {
    bad('定性项还套了风险系数', withFactor.slice(0, 3).join(','));
  }
}

// 3.2 金额口径不变: 通用项的总额 = 通用项 + 行业项的总额
{
  const toSummaryItem = (i) => ({
    impactKey: i.impactKey ?? null,
    riskLevel: i.riskLevel,
    answer: { compliant: false },
  });
  const onlyGeneral = ENGINE.summarizeRun({
    assumption,
    items: generalItems.map(toSummaryItem),
  });
  const withIndustry = ENGINE.summarizeRun({
    assumption,
    items: [...generalItems, ...industryItems].map(toSummaryItem),
  });
  if (onlyGeneral.totalImpactCents === withIndustry.totalImpactCents) {
    ok(
      '加 54 条行业项后金额完全不变',
      '总额 ' + onlyGeneral.totalImpactCents + ' 分 = ' + (onlyGeneral.totalImpactCents / 100) + ' 元',
    );
  } else {
    bad(
      '金额口径被行业项改变了',
      onlyGeneral.totalImpactCents + ' → ' + withIndustry.totalImpactCents + ' 分',
    );
  }
  // 风险**数量**因行业而异 —— 这是应该变的(审核点确实变多了)
  if (withIndustry.highRiskCount > onlyGeneral.highRiskCount) {
    ok(
      '风险项数量按行业增加',
      '高风险 ' + onlyGeneral.highRiskCount + ' → ' + withIndustry.highRiskCount,
    );
  } else {
    bad('风险项数量没有随行业项增加', '审核点变多了, 数量却没变');
  }
}

// 3.3 反证: 两条「错误做法」的性质必须成立 —— 证明 3.1/3.2 不是恒绿
// ⚠ 2026-12-03 改写: 兜底公式(fallbackByRisk)已整体删除, 所以反证①的方向翻转 ——
//   原来验的是「留空会加钱」(证明兜底危险), 现在验的是「留空**不加钱**」(证明兜底确实没了),
//   并且**把兜底改回来时必须报红**(变异反证) —— 不然这条正证也可能恒绿。
{
  const toSummaryItem = (i) => ({
    impactKey: i.impactKey ?? null,
    riskLevel: i.riskLevel,
    answer: { compliant: false },
  });

  /** ① 行业项留空 impactKey → 金额必须**不变**(兜底公式已删除) */
  const nullKeyDelta = (engine) => {
    const base = engine.summarizeRun({
      assumption,
      items: generalItems.map(toSummaryItem),
    });
    const nullKey = engine.summarizeRun({
      assumption,
      items: [...generalItems, ...industryItems].map((i) => ({
        impactKey: i.industryScope ? null : (i.impactKey ?? null),
        riskLevel: i.riskLevel,
        answer: { compliant: false },
      })),
    });
    return nullKey.totalImpactCents - base.totalImpactCents;
  };

  /**
   * ② 行业项复用通用定量 impactKey → 金额必须**变大**(同一笔损失算两遍)
   *
   * ⚠ 必须给足输入: 2026-12-03 起劳动规则的基数/比例默认值一律 0,
   *   只填 `{ compliant: false }` 的话所有定量规则都算不出钱 —— 反证会白做。
   *   这里给足 overtime_underpay 的三个输入, 让它真的算出钱来。
   */
  const reusedKeyDelta = (engine) => {
    const ANSWER = {
      compliant: false,
      monthlyOvertimeHours: 20,
      underpayRatio: 0.5,
      affectedHeadcount: 10,
    };
    const base = engine.summarizeRun({
      assumption,
      items: generalItems.map((i) => ({
        impactKey: i.impactKey ?? null,
        riskLevel: i.riskLevel,
        answer: ANSWER,
      })),
    });
    const reused = engine.summarizeRun({
      assumption,
      items: [...generalItems, ...industryItems].map((i) => ({
        impactKey: i.industryScope ? 'overtime_underpay' : (i.impactKey ?? null),
        riskLevel: i.riskLevel,
        answer: ANSWER,
      })),
    });
    return reused.totalImpactCents - base.totalImpactCents;
  };

  const d1 = nullKeyDelta(ENGINE);
  if (d1 === 0) {
    ok('反证①: 行业项留空 impactKey 不再加钱(兜底公式已删除)', '差额 0 分');
  } else {
    bad('反证①失效', '行业项留空居然多出 ' + d1 + ' 分 → 兜底公式可能被改回来了');
  }

  const d2 = reusedKeyDelta(ENGINE);
  if (d2 > 0) {
    ok('反证②: 复用通用 impactKey 会重复计钱', '+' + d2 + ' 分(同一笔损失算两次)');
  } else {
    bad('反证②失效', '复用通用 impactKey 居然没加钱 → 第 3 组的判定可能已经失效');
  }

  // 反证①的变异版: 把兜底公式改回来 → 判定必须报红(证明它不是恒绿)
  {
    const dir = path.join(WORK, 'mut-engine');
    fs.mkdirSync(dir, { recursive: true });
    let mutated = fs.readFileSync(path.join(ROOT, 'src/lib/impact-engine.ts'), 'utf8');
    const from =
      "      impactCents: 0,\n      narrative: '未挂载量化规则, 不计入金额估算(需专项评估或以实际发生额为准)',";
    const to =
      "      impactCents: Math.round(assumption.estimatedNetProfitCents * 0.005),\n      narrative: '按风险等级粗估(未配置具体量化公式)',";
    if (mutated.indexOf(from) === -1) {
      bad('反证③ 兜底公式被改回来时判定报红', '变异锚点没找到');
    } else {
      mutated = mutated.split(from).join(to);
      fs.writeFileSync(path.join(dir, 'impact-engine.ts'), mutated, 'utf8');
      fs.copyFileSync(path.join(ROOT, 'src/lib/tax-engine.ts'), path.join(dir, 'tax-engine.ts'));
      fs.copyFileSync(path.join(ROOT, 'src/lib/labour-engine.ts'), path.join(dir, 'labour-engine.ts'));
      try {
        const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
        execFileSync(
          process.execPath,
          [
            tsc,
            '--outDir',
            path.join(dir, 'js'),
            '--module',
            'commonjs',
            '--target',
            'es2020',
            '--moduleResolution',
            'node',
            '--skipLibCheck',
            '--esModuleInterop',
            path.join(dir, 'impact-engine.ts'),
          ],
          { cwd: dir, stdio: 'pipe' },
        );
        const mutatedEngine = require(path.join(dir, 'js', 'impact-engine.js'));
        const d = nullKeyDelta(mutatedEngine);
        if (d !== 0) {
          ok('反证③ 兜底公式被改回来时判定报红', '留空后多出 ' + d + ' 分');
        } else {
          bad('反证③ 兜底公式被改回来时判定报红', '没报错');
        }
      } catch (e) {
        bad('反证③ 兜底公式被改回来时判定报红', '变异体编译失败: ' + String(e.message || e).slice(0, 200));
      }
    }
  }
}

// ============================================================
// 4. 接线守卫 —— 纯逻辑 ≠ 有人调用
// ============================================================
console.log('▶ 4 接线守卫: 分区函数真的被调用了');

const WIRING = [
  {
    file: 'src/app/(dashboard)/dashboard/audit/[id]/page.tsx',
    // ⚠ 2026-11-28 第十五版: 必须同时带 industryScope 与 section ——
    //   只带 section 会让侧边栏的行业段退化成「第 13 章」(线上实测过)。
    must: [
      'industryItemWhere(',
      'sortAuditItems(',
      'partitionBySection(',
      'section:',
      'industryScope:',
    ],
    why: '审核页要按行业过滤并分区, 且要把 industryScope 一起带给侧边栏',
  },
  {
    file: 'src/lib/industry-scope.ts',
    must: ['sectionOfItem'],
    why: '分组函数要认显式 section(优先于 industryScope)',
  },
  {
    file: 'src/components/modules/AuditRunner.tsx',
    must: ['groupByChapter(', 'section'],
    why: '侧边栏要按分区分组',
  },
  {
    file: 'src/app/(dashboard)/dashboard/report/[id]/page.tsx',
    must: ['buildReportSections(', 'blockTitle'],
    why: '报告页要分区',
  },
  {
    file: 'src/app/api/reports/[id]/pdf/route.ts',
    must: ['buildReportSections(', 'blockTitle'],
    why: 'PDF 导出要分区',
  },
  {
    file: 'src/app/api/reports/[id]/route.ts',
    must: ['buildReportSections(', 'blockTitle'],
    why: 'DOCX 导出要分区',
  },
  {
    file: 'src/lib/pdf-report.tsx',
    must: ['blockTitle'],
    why: 'PDF 渲染器要认区块标题',
  },
  {
    file: 'src/lib/doc-generator.ts',
    must: ['blockTitle'],
    why: 'DOCX 生成器要认区块标题',
  },
  {
    file: 'src/components/modules/NewAuditForm.tsx',
    // ⚠⚠⚠ 2026-12-07 第三十五版: 行业上下文的解析责任搬了家。
    //   原来表单自己在 useEffect 里读 URL/cookie 预填行业 —— 现在改成
    //   **服务端模块页**统一解析(query → cookie → 资料)后下发, 客户端容器持有 state,
    //   表单是**受控**的。
    //   → 原因: 表单自己解析 = 模块页与表单两个「行业」真相各说各话,
    //     线上「选不同行业、专属审核点数字不变」的故障就是这么来的。
    //   ⚠ 判据跟着搬, 但强度不许降低: 仍要钉住「行业一路传到底 + 提交带行业」。
    must: ['onIndustryChange', 'value={industryCode}', 'industryCode'],
    why: '表单的行业必须受控(由父组件下发), 且提交时要带上行业',
  },
  {
    file: 'src/components/modules/IndustryConsole.tsx',
    must: ['statsForIndustry', 'setIndustryCode(code)', 'writeIndustryCookie'],
    why: '客户端容器要持有行业 state, 换行业时数字要跟着变, 并记住选择',
  },
  {
    file: 'src/app/(dashboard)/dashboard/modules/[slug]/page.tsx',
    must: ['resolveIndustryCode', 'buildIndustryStats', 'initialIndustryCode'],
    why: '模块页要统一解析行业, 一次算好所有行业的统计并下发',
  },
  {
    file: 'src/app/(marketing)/industries/[slug]/page.tsx',
    must: ['moduleHref(', '?industry='],
    why: '落地页要带 ?industry= 进模块页',
  },
  {
    file: 'src/app/api/audit/route.ts',
    must: ['normalizeIndustryCode(parsed.data.industryCode)'],
    why: '建审核时要归一化行业代码',
  },
  {
    file: 'src/app/api/users/me/route.ts',
    must: ['isValidIndustryCodeInput'],
    why: '改资料时要校验行业代码',
  },
  {
    file: 'src/components/modules/SettingsForm.tsx',
    must: ['INDUSTRY_CODES.map(', 'normalizeIndustryCode('],
    why: '资料页下拉要跟行业代码表一致',
  },
  {
    file: 'prisma/seed.ts',
    must: ['labourIndustryItems', 'industryScope'],
    why: 'seed 要写入行业专属项与 industryScope',
  },
];

{
  let missing = [];
  for (const w of WIRING) {
    const p = path.join(ROOT, w.file);
    if (!fs.existsSync(p)) {
      missing.push(w.file + ': 文件不存在');
      continue;
    }
    const code = stripComments(fs.readFileSync(p, 'utf8'));
    for (const tok of w.must) {
      if (!code.includes(tok)) missing.push(w.file + ': 找不到 ' + tok + '(' + w.why + ')');
    }
  }
  if (missing.length === 0) {
    ok(WIRING.length + ' 处接线全部到位');
  } else {
    bad('接线缺失', missing.slice(0, 5).join(' | '));
  }
}

// 4b 反证: 把一处接线改坏, 判定必须报红
{
  const p = path.join(ROOT, 'src/app/(dashboard)/dashboard/audit/[id]/page.tsx');
  const src = fs.readFileSync(p, 'utf8');
  const w = WIRING[0];
  const broken = src.replace('industryItemWhere(', 'notUsedAtAll(');
  const code = stripComments(broken);
  const missed = w.must.filter((tok) => !code.includes(tok));
  if (broken !== src && missed.includes('industryItemWhere(')) {
    ok('反证: 接线被改坏后判定报红', '缺 ' + missed.join(','));
  } else {
    bad('反证失效', '改坏接线后判定仍然通过 → 接线守卫是恒绿的');
  }
}

// 4c 反证: 审核页漏传 industryScope 时判定必须报红
// ⚠⚠⚠ 这正是 2026-11-28 线上真实发生的 bug:
//   接线检查当时只查了 `section`, 于是「只带 section」也能过守卫 →
//   线上侧边栏的行业段退化成「第 13 章」、还不置顶 —— 而守卫全程是绿的。
//   所以这里必须**单独**盯住 industryScope 这根线。
{
  const p = path.join(ROOT, 'src/app/(dashboard)/dashboard/audit/[id]/page.tsx');
  const src = fs.readFileSync(p, 'utf8');
  const w = WIRING[0];
  const broken = src.replace('industryScope:', 'scopeGone:');
  const code = stripComments(broken);
  const missed = w.must.filter((tok) => !code.includes(tok));
  if (broken !== src && missed.includes('industryScope:')) {
    ok('反证: 审核页漏传 industryScope 后判定报红', '缺 ' + missed.join(','));
  } else {
    bad('反证失效', '去掉 industryScope 后判定仍然通过 → 这条接线守卫恒绿');
  }
}

// ============================================================
// 5. 行为守卫 —— 分区与排序的纯函数
// ============================================================
console.log('▶ 5 行为守卫: 分区与排序');

// 5.1 排序: 行业专属在前; 章节号按**数值**排(不是字符串)
{
  const fake = [
    { chapter: '2', chapterTitle: '通用二', orderIndex: 1, industryScope: '' },
    { chapter: '13', chapterTitle: '专属十三', orderIndex: 1, industryScope: 'catering' },
    { chapter: '10', chapterTitle: '通用十', orderIndex: 1, industryScope: '' },
    { chapter: '3', chapterTitle: '通用三', orderIndex: 1, industryScope: '' },
  ];
  const sorted = SCOPE.sortAuditItems(fake);
  const chapters = sorted.map((i) => i.chapter);
  const okOrder =
    chapters[0] === '13' && chapters[1] === '2' && chapters[2] === '3' && chapters[3] === '10';
  if (okOrder) {
    ok('排序: 行业专属在前 + 章节号数值升序', chapters.join(' > '));
  } else {
    bad('排序不对', chapters.join(' > ') + ' (期望 13 > 2 > 3 > 10)');
  }
  // 反证: 字符串排序会把 '10' 排在 '2' 前面 —— 证明这里必须是数值排序
  const strSorted = [...fake].sort((a, b) => String(a.chapter).localeCompare(String(b.chapter)));
  const strChapters = strSorted.map((i) => i.chapter);
  if (strChapters.indexOf('10') < strChapters.indexOf('2')) {
    ok('反证: 字符串排序确实会把 10 排到 2 前面(所以必须用数值)');
  } else {
    bad('反证失效', '字符串排序在这个样本上没暴露问题 → 排序守卫可能失效');
  }
}

// 5.2 分区
{
  const fake = [
    { chapter: '1', chapterTitle: 'a', orderIndex: 1, industryScope: '' },
    { chapter: '13', chapterTitle: 'b', orderIndex: 1, industryScope: 'catering' },
    { chapter: '2', chapterTitle: 'c', orderIndex: 1, industryScope: '' },
    { chapter: '14', chapterTitle: 'd', orderIndex: 1, industryScope: 'catering' },
  ];
  const p = SCOPE.partitionBySection(SCOPE.sortAuditItems(fake));
  if (p.industry.length === 2 && p.general.length === 2) {
    ok('分区: 行业 2 条 / 通用 2 条');
  } else {
    bad('分区不对', 'industry=' + p.industry.length + ' general=' + p.general.length);
  }
}

// 5.2b 显式 section 优先于 industryScope (2026-11-28 第十五版)
// ⚠⚠⚠ 这一条对应的是**线上真实发生过的 bug**, 不是假想:
//   审核页把 DB 行映射成 `{ id, title, section, ... }` 传给侧边栏组件,
//   当时**漏了 industryScope**; 而分组函数读的是 industryScope → undefined
//   → 行业段全被判成 general → 侧边栏标题退化成「第 13 章」、行业段不置顶,
//   侧边栏顺序还与实际答题顺序对不上。
//   守卫原来只查了「有没有 section」→ 这个 bug 全程绿灯。
{
  // 调用方映射后的形态: **只有 section, 没有 industryScope**
  const mapped = [
    { chapter: '1', chapterTitle: '通用一', orderIndex: 1, section: 'general' },
    {
      chapter: '13',
      chapterTitle: '餐饮门店专属 · 用工形态与身份认定',
      orderIndex: 1,
      section: 'industry',
    },
    { chapter: '2', chapterTitle: '通用二', orderIndex: 1, section: 'general' },
  ];

  const groups = SCOPE.groupByChapter(mapped);
  if (groups.length === 3 && groups[0].section === 'industry') {
    ok('显式 section 优先: 行业段置顶', '首组 = ' + groups[0].chapterTitle);
  } else {
    bad(
      '行业段没置顶',
      '首组 section=' + (groups[0] && groups[0].section) + '(线上症状: 侧边栏第 13 章排在最后)',
    );
  }

  const p = SCOPE.partitionBySection(mapped);
  if (p.industry.length === 1 && p.general.length === 2) {
    ok('显式 section 优先: 分区计数正确', 'industry=1 general=2');
  } else {
    bad('分区计数不对', 'industry=' + p.industry.length + ' general=' + p.general.length);
  }

  const s1 = SCOPE.sectionOfItem({ section: 'industry' });
  const s2 = SCOPE.sectionOfItem({ industryScope: 'catering' });
  const s3 = SCOPE.sectionOfItem({});
  if (s1 === 'industry' && s2 === 'industry' && s3 === 'general') {
    ok('sectionOfItem: 显式 section / industryScope / 空 三种情形都对');
  } else {
    bad('sectionOfItem 判定不对', s1 + '/' + s2 + '/' + s3);
  }

  // 反证: 旧实现(只读 industryScope)在这个场景下**必须失败**
  const legacySectionOf = (it) => (it.industryScope ? 'industry' : 'general');
  const legacyGroups = [...mapped].sort((a, b) => {
    const sa = legacySectionOf(a) === 'industry' ? 0 : 1;
    const sb = legacySectionOf(b) === 'industry' ? 0 : 1;
    if (sa !== sb) return sa - sb;
    return Number(a.chapter) - Number(b.chapter);
  });
  if (legacyGroups[0].section !== 'industry') {
    ok('反证: 只读 industryScope 的旧实现在这里确实失败(行业段被排到最后)');
  } else {
    bad('反证失效', '旧实现居然也通过 → 这条行为守卫恒绿');
  }
}

// 5.3 报告分组: 区块标题只在每块的第一节出现
{
  const rows = [
    { chapter: '1', chapterTitle: '通用一', orderIndex: 1, industryScope: '' },
    { chapter: '2', chapterTitle: '通用二', orderIndex: 1, industryScope: '' },
    { chapter: '13', chapterTitle: '专属十三', orderIndex: 1, industryScope: 'catering' },
    { chapter: '14', chapterTitle: '专属十四', orderIndex: 1, industryScope: 'catering' },
  ];
  const groups = SCOPE.buildReportSections(rows, '餐饮门店');
  const blockTitles = groups.map((g) => g.blockTitle).filter(Boolean);
  if (groups.length === 4) {
    ok('报告分成 4 组(2 块 × 2 章)', groups.length + ' 组');
  } else {
    bad('报告分组数不对', groups.length + ' 组');
  }
  if (blockTitles.length === 2) {
    ok('区块标题每块只出现一次', blockTitles.join(' / '));
  } else {
    bad('区块标题出现次数不对', blockTitles.length + ' 次: ' + blockTitles.join(' / '));
  }
  if (groups[0].section === 'industry' && groups[0].chapter === '13') {
    ok('行业专属块排在最前面');
  } else {
    bad('行业专属块没排在最前面', groups[0].section + '/' + groups[0].chapter);
  }
}

// 5.4 过滤条件: general 只查通用项; 未知行业也不能漏成"查全部"
{
  const general = SCOPE.industryItemWhere('general');
  const catering = SCOPE.industryItemWhere('catering');
  const legacyFood = SCOPE.industryItemWhere('food');
  const unknown = SCOPE.industryItemWhere('retailer');
  if (JSON.stringify(general.industryScope.in) === JSON.stringify([''])) {
    ok("general 只查通用项");
  } else {
    bad('general 的过滤条件不对', JSON.stringify(general.industryScope.in));
  }
  if (JSON.stringify(catering.industryScope.in) === JSON.stringify(['', 'catering'])) {
    ok('catering 查通用项 + 本行业专属项');
  } else {
    bad('catering 的过滤条件不对', JSON.stringify(catering.industryScope.in));
  }
  if (JSON.stringify(legacyFood.industryScope.in) === JSON.stringify(['', 'catering'])) {
    ok("存量 'food' 归一化成 catering");
  } else {
    bad("存量 'food' 没归一化", JSON.stringify(legacyFood.industryScope.in));
  }
  if (JSON.stringify(unknown.industryScope.in) === JSON.stringify([''])) {
    ok('未知行业退化成只查通用项(不会漏出别人的专属项)');
  } else {
    bad('未知行业的过滤条件不对', JSON.stringify(unknown.industryScope.in));
  }
}

console.log('');
console.log('结果: ' + passed + ' 通过, ' + failed + ' 失败');
rmrf(WORK);
process.exit(failed === 0 ? 0 : 1);
