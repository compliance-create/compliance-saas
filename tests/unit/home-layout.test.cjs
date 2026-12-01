// =====================================================
// 首页排版守卫 · 铺满视口 + 卡片不空旷 (2026-12-01)
// =====================================================
//
// 查什么(每一条都对应一次**用户明确提过**的返工):
//   1. 首页容器 `.container-wide` **不许有宽度上限**
//      → 用户第一次说「左右留白太多」, 我做成了 max-w-[1600px];
//        用户在 2560 宽屏上量出来还是「左右各 470px 空白」, 第二次提。
//      → 首页内容必须真正铺满视口, 只留内边距。
//   2. 首页所有区块都用 container-wide, 不许混用 container-narrow
//      (混用就会出现"有的区块铺满、有的还夹在中间", 用户看到的是"没平铺")。
//   3. 「三件事」里财务模型 / 行业方法论量化两张卡**必须有内容清单**
//      → 用户原话: 「这两张卡片中间空旷了, 需要添加一些内容丰富」。
//      → 光有 description 不算, 必须有 points 清单。
//   4. 能力清单的文案**不许**脱离实现瞎写
//      → 清单里提到的能力(量价拆解 / 合规敞口 / 折现率 9% / 占净利比 …)
//        必须在代码里真的存在, 否则就是虚假宣传。
//
// 为什么要有这个守卫:
//   这已经是**同一个诉求第二次**被打回来了(第一次 max-w-[1600px] 不算数,
//   第二次两张卡太空)。凡是用户亲自指出来过的, 就不能只靠"我下次记得"。
//   而且第 1 条这种**只有量渲染宽度才发现得了**的问题,
//   光看 class 名根本发现不了 —— 守卫也必须去量。
//
// 反证(本文件自带, 3 组):
//   ① 给 .container-wide 加回 max-w-[1600px] → 守卫必须报红
//   ② 把首页某个区块改回 container-narrow → 守卫必须报红
//   ③ 把两张卡的 points 删掉 → 守卫必须报红
//   守卫恒真 = 没有守卫, 所以这三组失败即算本测试失败。
//
// 用法: node tests/unit/home-layout.test.cjs [ROOT]
// =====================================================
const fs = require('fs');
const path = require('path');

const ROOT = process.argv[2] || path.resolve(__dirname, '..', '..');

let PASS = 0;
let FAIL = 0;
const ok = (m) => { PASS++; console.log('  PASS  ' + m); };
const bad = (m, d) => {
  FAIL++;
  console.log('  FAIL  ' + m);
  if (d !== undefined) console.log('        ' + String(d));
};

const read = (rel) => {
  try {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
  } catch {
    return null;
  }
};

const CSS = read('src/app/globals.css') || '';
const RAW_PAGE = read('src/app/page.tsx') || '';

// ⚠ 匹配前必须先剥掉注释。
//   源码里的注释经常**原样提到类名**(例如 "标题用 md:text-lg 而不是直接 text-lg"),
//   不剥注释的话: ① 正向检查可能匹到注释里的字; ② 反证改的是注释里的那一份,
//   代码其实没动 → 反证变成空跑(守卫恒绿 = 没有守卫)。
//   注释里允许写"曾经是 16px"这种历史说明, 所以只能剥注释、不能连注释一起判。
const stripComments = (src) =>
  src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^[ \t]*\/\/.*$/gm, ' ');

const PAGE = stripComments(RAW_PAGE);

// ------------------------------------------------------------
// 1. .container-wide 不得有宽度上限
// ------------------------------------------------------------
// 取 .container-wide 的定义块(从选择器到下一个 '}' 为止),
// 只看定义本身, 不看注释 —— 注释里可以写"曾经是 1600px"这种历史说明。
function containerWideBlock(css) {
  const i = css.indexOf('.container-wide');
  if (i < 0) return null;
  const open = css.indexOf('{', i);
  if (open < 0) return null;
  const close = css.indexOf('}', open);
  if (close < 0) return null;
  return css.slice(open + 1, close);
}

const wideBlock = containerWideBlock(CSS);
if (!wideBlock) {
  bad('globals.css 里找不到 .container-wide 定义');
} else {
  ok('找到 .container-wide 定义');
  const hasMaxW = /max-w-/.test(wideBlock);
  if (!hasMaxW) {
    ok('.container-wide 没有宽度上限(首页内容能铺满视口)');
  } else {
    bad(
      '.container-wide 里又有宽度上限了 —— 首页会重新变成"夹在中间"',
      wideBlock.trim(),
    );
  }
  if (/w-full/.test(wideBlock)) {
    ok('.container-wide 是 w-full(而不是固定宽度)');
  } else {
    bad('.container-wide 缺 w-full', wideBlock.trim());
  }
  if (/px-/.test(wideBlock)) {
    ok('.container-wide 留了内边距(不是贴边)');
  } else {
    bad('.container-wide 没有内边距, 内容会贴到屏幕边', wideBlock.trim());
  }
}

// ------------------------------------------------------------
// 2. 首页所有区块都用 container-wide
// ------------------------------------------------------------
{
  const wideCount = (PAGE.match(/container-wide/g) || []).length;
  const narrowCount = (PAGE.match(/container-narrow/g) || []).length;
  if (wideCount >= 6) {
    ok(`首页用了 container-wide ×${wideCount}`);
  } else {
    bad('首页用 container-wide 的地方太少(应该每个区块都用)', `只找到 ${wideCount} 处`);
  }
  if (narrowCount === 0) {
    ok('首页没有混用 container-narrow');
  } else {
    bad('首页还有 container-narrow —— 会出现"有的铺满有的没铺满"', `${narrowCount} 处`);
  }
}

// ------------------------------------------------------------
// 3. 两张卡必须带 points
// ------------------------------------------------------------
{
  // 抽出每个 <ModuleCard ... /> 块
  // ⚠ **不能**用「到第一个 '/>' 为止」来切块:
  //   icon={<Landmark className="h-6 w-6" />} 里的那个 '/>' 会把块提前截断,
  //   后面的 points={...} 就看不见了 → 守卫误报"没有 points"(假阳性)。
  //   → 按「下一个 <ModuleCard」切块, 再从块里单独抠 points={[...] }。
  const cards = PAGE.split(/<ModuleCard\b/).slice(1);
  const byTitle = {};
  for (const c of cards) {
    const t = c.match(/title="([^"]+)"/);
    if (t) byTitle[t[1]] = c;
  }
  const pointsOf = (block) => {
    if (!block) return null;
    // 源码里是 points={ [ '…', … ] } —— `=` 后面有个 `{`, 别写成 /points=\[/
    const m = block.match(/points=\{\s*\[([\s\S]*?)\]\s*\}/);
    if (!m) return null;
    return (m[1].match(/'[^']+'/g) || []).map((s) => s.replace(/^'|'$/g, ''));
  };
  for (const title of ['财务模型', '行业方法论量化']) {
    const items = pointsOf(byTitle[title]);
    if (!byTitle[title]) {
      bad(`首页找不到「${title}」这张 ModuleCard`);
      continue;
    }
    if (items) {
      if (items.length >= 3) {
        ok(`「${title}」带了 ${items.length} 条能力清单(卡片不再空旷)`);
      } else {
        bad(`「${title}」的清单只有 ${items.length} 条, 太少`);
      }
    } else {
      bad(`「${title}」没有 points —— 卡片下半截会空着(用户已明确要求加内容)`);
    }
  }
  // points 的渲染要真的在卡里(不是只声明了 prop)
  if (/\{points && points\.length > 0 &&/.test(PAGE)) {
    ok('ModuleCard 真的渲染了 points 清单');
  } else {
    bad('ModuleCard 里看不到 points 的渲染逻辑 —— 传了也白传');
  }
}

// ------------------------------------------------------------
// 4. 清单文案不许脱离实现
// ------------------------------------------------------------
{
  const FINANCE_SRC = [
    'src/components/finance/FinanceRevenueLinesPanel.tsx',
    'src/components/finance/FinanceCompliancePanel.tsx',
    'src/components/finance/FinanceImportPanel.tsx',
    'src/components/finance/FinanceDashboard.tsx',
  ].map(read);
  const METHOD_SRC = ['src/components/method/MethodViz.tsx'].map(read);
  const INDUSTRY_SRC = [read('src/lib/industries.ts')];

  const claims = [
    {
      label: '量价拆解(收入驱动线)',
      sources: FINANCE_SRC,
      test: (s) => /量价拆解/.test(s) && /收入驱动线/.test(s),
    },
    {
      label: '合规敞口(不整改 vs 整改后)',
      sources: FINANCE_SRC,
      test: (s) => /敞口/.test(s) && /整改/.test(s),
    },
    {
      label: 'Excel 导入',
      sources: FINANCE_SRC,
      test: (s) => /Excel|excel/.test(s),
    },
    {
      label: '折现率 9%',
      sources: METHOD_SRC,
      test: (s) => /9%|0\.09/.test(s),
    },
    {
      label: '占净利比',
      sources: METHOD_SRC,
      test: (s) => /占净利比|netProfit/.test(s),
    },
    {
      label: '自由现金流 / DCF',
      sources: METHOD_SRC,
      test: (s) => /自由现金流|DCF/i.test(s),
    },
    {
      label: '行业模板(行业适配)',
      sources: [...FINANCE_SRC, ...INDUSTRY_SRC],
      test: (s) => /行业/.test(s),
    },
  ];
  for (const c of claims) {
    const hit = c.sources.some((s) => s && c.test(s));
    if (hit) {
      ok(`能力清单的说法「${c.label}」在代码里有出处`);
    } else {
      bad(`能力清单里的「${c.label}」在代码里找不到出处 —— 别写没实现的东西`);
    }
  }
}

// ------------------------------------------------------------
// 5. 深色板块黑卡片的字号下限(2026-12-01)
// ------------------------------------------------------------
// → 用户反馈: 「这些黑卡片中的字体再大一点, 要不显的太空旷了」。
//   口径 = 用户点名的那批黑卡片:
//     · 实务库 9 张篇卡的标题 / 主题链接 / 「N 个主题」徽章
//     · 左列 4 块统计的数字 / 标签
//   这些字号必须比上一版大, 且不许被"改回去"还全绿。
// ⚠ 这里查的是**源码里的字号类**; 渲染出来的实际像素由 e2e 量
//   (_work/e2e/measure-fonts.js, 8 档视口), 两者分工: 源码守"别退回小字",
//   e2e 守"别把标题挤断行 / 别横向溢出"。
{
  const FONT_PX = {
    xs: 12, sm: 14, base: 16, lg: 18, xl: 20, '2xl': 24, '3xl': 30, '4xl': 36,
  };
  // 取 className 里出现过的最大字号(px); 认得响应式前缀(md:text-lg → 18)
  const maxFontPx = (cls) => {
    if (!cls) return 0;
    let max = 0;
    const re = /\btext-(xs|sm|base|lg|xl|2xl|3xl|4xl)\b/g;
    let m;
    while ((m = re.exec(cls))) max = Math.max(max, FONT_PX[m[1]]);
    return max;
  };
  // 取 padding 像素(p-5 → 20)
  const padPx = (cls) => {
    if (!cls) return 0;
    const m = cls.match(/\bp-(\d+(?:\.\d+)?)\b/);
    return m ? parseFloat(m[1]) * 4 : 0;
  };

  const TARGETS = [
    {
      label: '篇卡标题(第N篇 · 篇名)',
      re: /<h3 className="([^"]*)">\s*第\{part\.partNo\}篇/,
      min: 18,
      kind: 'font',
    },
    {
      label: '篇卡主题链接',
      re: /<Link\s+href=\{`\/labour-guide\/\$\{c\.chapterId\}`\}\s+className="([^"]*)"/,
      min: 16,
      kind: 'font',
    },
    {
      label: '篇卡「N 个主题」徽章',
      re: /<span className="([^"]*)">\s*\{part\.chapters\.length\} 个主题/,
      min: 14,
      kind: 'font',
    },
    {
      label: '统计块数字',
      re: /<div className="([^"]*)">\{s\.value\}<\/div>/,
      min: 24,
      kind: 'font',
    },
    {
      label: '统计块标签',
      re: /<div className="([^"]*)">\{s\.label\}<\/div>/,
      min: 14,
      kind: 'font',
    },
    {
      label: '篇卡内边距',
      re: /className="(rounded-lg border border-paper-200\/15 bg-ink-800\/60 p-[\d.]+)"/,
      min: 20,
      kind: 'pad',
    },
  ];

  // 同一套判定, 供正向检查与反证复用
  const fontIssues = (src) => {
    const issues = [];
    for (const t of TARGETS) {
      const m = src.match(t.re);
      if (!m) {
        issues.push(`${t.label}: 在源码里找不到(模式过期?)`);
        continue;
      }
      const v = t.kind === 'font' ? maxFontPx(m[1]) : padPx(m[1]);
      if (v < t.min) issues.push(`${t.label} = ${v}px < ${t.min}px`);
    }
    return issues;
  };

  const issues = fontIssues(PAGE);
  if (issues.length === 0) {
    ok(`深色板块黑卡片字号达标(${TARGETS.length} 项: 标题18/链接16/徽章14/数字24/标签14/内边距20)`);
  } else {
    bad('深色板块黑卡片字号不达标: ' + issues.join(' | '));
  }

  // 反证: 每一个字号都改回小值, 守卫必须报红; 原样必须放行。
  // ⚠ 反证必须**真的改到代码** —— 模式过期导致的"没改到"会让反证变成空跑,
  //   所以这里显式判重(改不动 = 反证无效 = 失败)。
  const fontProbe = (label, mutated, expectRed, mustChange) => {
    if (mustChange && mutated === PAGE) {
      bad(`反证无效: ${label} —— 没改到代码(模式已过期), 这条反证等于没跑`);
      return;
    }
    const red = fontIssues(mutated).length > 0;
    if (red === expectRed) {
      ok(`反证: ${label} → 守卫${expectRed ? '报红' : '放行'}`);
    } else {
      bad(`反证失败: ${label} → 守卫${red ? '报红' : '放行'}, 与预期不符`);
    }
  };
  fontProbe(
    '篇卡标题退回 16px',
    PAGE.replace('text-paper-50 md:text-lg', 'text-paper-50'),
    true,
    true,
  );
  fontProbe(
    '主题链接退回 14px',
    PAGE.replace('text-base text-paper-200/85', 'text-sm text-paper-200/85'),
    true,
    true,
  );
  fontProbe(
    '徽章退回 12px',
    PAGE.replace(
      'shrink-0 text-sm text-paper-200/60',
      'shrink-0 text-xs text-paper-200/60',
    ),
    true,
    true,
  );
  fontProbe(
    '统计数字退回 20px',
    PAGE.replace(
      'text-2xl font-bold leading-tight text-paper-50',
      'text-xl font-bold leading-tight text-paper-50',
    ),
    true,
    true,
  );
  fontProbe(
    '统计标签退回 12px',
    PAGE.replace('text-sm text-paper-200/70', 'text-xs text-paper-200/70'),
    true,
    true,
  );
  fontProbe(
    '篇卡内边距退回 16px',
    PAGE.replace(
      'className="rounded-lg border border-paper-200/15 bg-ink-800/60 p-5"',
      'className="rounded-lg border border-paper-200/15 bg-ink-800/60 p-4"',
    ),
    true,
    true,
  );
  fontProbe('原样(什么都没改)', PAGE, false, false);
}

// ------------------------------------------------------------
// 6. 反证: 三种"改坏"都必须被上面这些检查抓住
// ------------------------------------------------------------
{
  const probe = (label, mutated, expectRed) => {
    // 用被改坏的文本重跑第 1/2/3 条的判定, 看是否真的会红
    const wide = containerWideBlock(mutated.css);
    const red1 = wide ? /max-w-/.test(wide) : true;
    const red2 = (mutated.page.match(/container-narrow/g) || []).length > 0;
    const cards = mutated.page.split(/<ModuleCard\b/).slice(1);
    const red3 = ['财务模型', '行业方法论量化'].some((title) => {
      for (const c of cards) {
        const t = c.match(/title="([^"]+)"/);
        if (t && t[1] === title && !/points=\{\s*\[/.test(c)) return true;
      }
      return false;
    });
    const red = red1 || red2 || red3;
    if (red === expectRed) {
      ok(`反证: ${label} → 守卫${expectRed ? '报红' : '放行'}`);
    } else {
      bad(`反证失败: ${label} → 守卫${red ? '报红' : '放行'}, 与预期不符`);
    }
  };

  probe(
    '给 .container-wide 加回 max-w-[1600px]',
    {
      css: CSS.replace(/(\.container-wide\s*\{[^}]*)/, '$1 @apply max-w-[1600px];'),
      page: PAGE,
    },
    true,
  );
  probe(
    '把某个区块改回 container-narrow',
    { css: CSS, page: PAGE.replace('container-wide py-16', 'container-narrow py-16') },
    true,
  );
  probe(
    '删掉两张卡的 points',
    {
      css: CSS,
      page: PAGE.replace(/\n\s+points=\{\[[\s\S]*?\]\}/g, ''),
    },
    true,
  );
  probe('原样(什么都没改)', { css: CSS, page: PAGE }, false);
}

console.log('');
console.log(`  通过 ${PASS} / 失败 ${FAIL}`);
process.exit(FAIL === 0 ? 0 : 1);
