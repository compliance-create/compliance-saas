#!/usr/bin/env node
// =====================================================
// 行业统计联动守卫 (2026-12-07 · 第三十五版)
// =====================================================
// 守什么:
//   2026-12-07 线上真实投诉(用户截图): 「在模块页选不同行业时, 顶部统计卡片里的
//   『XX专属』审核点数**没有变化**」—— 选商贸零售仍显示「餐饮门店专属 8」。
//
//   根因**不是**数据没按行业分: 生产库里 6 个行业的专属项数确实不同
//   (餐饮 8 / 商贸零售 9 / 专业服务 8 / 科技 8 / 建筑劳务 10 / 制造加工 11),
//   而是**两个「行业」各说各话**:
//     · 顶部统计卡片在**服务端组件**里, 按 URL query / cookie / 用户资料算;
//     · 页面上的「所属行业」下拉框只是个**客户端 state**, 改它不会让服务端重算。
//   → 于是「用户选 A、页面显示 B」。
//
//   修法(第三十五版): 服务端**一次**把**所有行业**的统计都算好传下去,
//   客户端下拉框切换时**就地**换数字 —— 不刷新页面, 也就没有两个真相。
//
// 六组检查:
//   1. 载入       —— 编译并载入**真实**的 TS 模块与**真实**种子数据
//   2. 口径判据   —— 6 个行业的数字必须与「审核页真正加载的清单」逐项相等
//   3. 渲染判据   —— 真跑 react-dom/server: 换行业 → HTML 数字必须跟着变
//   4. 接线判据   —— 服务端/容器/表单/卡片 四处真的接上了(剥注释后查)
//   5. 组件判据   —— **真跑**真实组件: 模拟选中行业 → 卡片拿到的数字必须变
//   6. 反证组     —— 把 bug 改回去, 判据**必须报红**(否则前面都是恒绿的假守卫)
//
// ⚠⚠⚠ 第 6 组是这个守卫的核心, 也是最容易被写错的地方:
//   一条「纯逻辑写对了」的守卫, 如果**改坏之后照样能过**, 那它就是恒绿的假守卫。
//   所以这里把几种「让数字不变」的坏实现**真的编译出来跑一遍**:
//     ① statsForIndustry 恒返回餐饮 → 换行业时数字不变(这正是线上症状);
//     ② IndustryConsole 不再 setIndustryCode → 选了也不生效;
//     ③ 表单又自己读 cookie → 出现第二个真相;
//     ④ 卡片把专属数写死 → 纯函数判据全绿、页面照样不动。
//   四条都必须让判据报红。
//
// ⚠⚠⚠ 第 3 组也不能只查「函数返回了什么」:
//   判据必须落在**渲染出来的 HTML**上 —— 卡片是纯展示组件,
//   数字写死在组件里的话, 纯函数判据全绿、页面照样不动。
//
// ⚠⚠⚠ 第 5 组是「用户投诉」的直接复现:
//   **真的把真实的 IndustryConsole / NewAuditForm / IndustryStatsCards 跑起来**
//   (只把 react 本身换成可控的替身), 模拟「用户选了商贸零售」,
//   然后看卡片组件收到的数字是不是从 8 变成了 9。
//   → 这条不依赖浏览器, 也不依赖 DOM, 任何环境都能跑。
//
// 用法: node tests/unit/industry-stats.test.cjs [项目根目录]
// =====================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

const ROOT = (() => {
  for (const c of [process.argv[2], path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return path.resolve(c);
  }
  return path.resolve(__dirname, '..', '..');
})();
const WORK = path.join(os.tmpdir(), 'zq-industry-stats-test-' + process.pid);
// ⚠ 编译产物放在仓库 node_modules/.cache 下 —— 裸模块名(react / react/jsx-runtime)
//   才解析得到(系统临时目录里没有 node_modules)。
const CJS_DIR = path.join(ROOT, 'node_modules', '.cache', 'industry-stats-' + process.pid);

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
function section(title) {
  console.log('');
  console.log('▶ ' + title);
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

function readSrc(rel) {
  return stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}

/** 用 tsc 把一批 TS/TSX 编译成 CJS */
function compileTs(files, outDir, extraArgs) {
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(
    process.execPath,
    [
      tsc,
      '--outDir',
      outDir,
      '--rootDir',
      path.join(ROOT, 'src'),
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--jsx',
      'react-jsx',
      '--moduleResolution',
      'node',
      '--skipLibCheck',
      '--esModuleInterop',
      ...(extraArgs || []),
      ...files.map((f) => path.join(ROOT, f)),
    ],
    { cwd: ROOT, stdio: 'pipe' },
  );
}

(async () => {
  // ============================================================
  // 1. 载入: 编译并载入真实模块 + 真实种子数据
  // ============================================================
  section('1 载入: 编译真实的 TS 模块并 require');
  rmrf(WORK);
  fs.mkdirSync(WORK, { recursive: true });

  const OUT = path.join(WORK, 'out');
  let M = null;
  try {
    compileTs(
      [
        'src/lib/industry-codes.ts',
        'src/lib/industry-scope.ts',
        'src/lib/industry-stats.ts',
        'src/lib/data/labour-items.ts',
        'src/lib/data/labour-industry-items.ts',
      ],
      OUT,
    );
    const req = (rel) => require(path.join(OUT, rel));
    M = {
      codes: req('lib/industry-codes.js'),
      scope: req('lib/industry-scope.js'),
      stats: req('lib/industry-stats.js'),
      general: req('lib/data/labour-items.js'),
      specific: req('lib/data/labour-industry-items.js'),
    };
    ok('编译并载入 5 个模块', '5 个文件');
  } catch (e) {
    bad('编译/载入失败', (e && e.message ? e.message : String(e)).slice(0, 300));
  }

  if (!M) {
    console.log('');
    console.log('结果: ' + passed + ' 通过, ' + failed + ' 失败');
    rmrf(WORK);
    process.exit(1);
  }

  const { INDUSTRY_CODES } = M.codes;
  const SCOPE = M.scope;
  const STATS = M.stats;
  const generalItems = M.general.labourItems;
  const industryItems = M.specific.labourIndustryItems;

  // 真实种子数据 → 统计用的最小字段集(只取统计真正需要的两个字段)
  const ALL_ITEMS = [...generalItems, ...industryItems].map((i) => ({
    industryScope: i.industryScope ?? '',
    riskLevel: i.riskLevel ?? '',
  }));

  const REAL_STATS = STATS.buildIndustryStats(ALL_ITEMS);

  // ============================================================
  // 2. 口径判据: 6 个行业的数字
  // ============================================================
  section('2 口径判据: 每个行业的数字与「审核页真正加载的清单」逐项相等');

  /**
   * 按**真实的** industryItemWhere 算出「审核页会加载几条」。
   * ⚠ 这里刻意用 scope 模块自己的函数, 不用统计模块的算法 ——
   *   否则两边用同一套算法, 等式就永远成立(恒绿的假判据)。
   */
  function loadedCount(code, items) {
    const where = SCOPE.industryItemWhere(code);
    const inList = where.industryScope.in;
    return items.filter((it) => inList.includes(it.industryScope ?? '')).length;
  }

  // 2.1 种子数据本身的口径: 通用 79 + 行业专属 54
  if (generalItems.length === 79 && industryItems.length === 54) {
    ok('种子数据: 通用 79 + 行业专属 54', '共 ' + ALL_ITEMS.length + ' 项');
  } else {
    bad('种子数据条数不对', '通用 ' + generalItems.length + ' / 专属 ' + industryItems.length);
  }

  // 2.2 每个行业: 专属数 / 通用数 / 合计 / 高中低, 且**与实际加载数相等**
  {
    const mismatch = [];
    const badRisk = [];
    for (const code of INDUSTRY_CODES) {
      const st = REAL_STATS[code];
      const load = loadedCount(code, ALL_ITEMS);
      if (st.total !== load) {
        mismatch.push(code + ': 统计 ' + st.total + ' ≠ 审核页加载 ' + load);
      }
      if (st.total !== st.general + st.industry) {
        mismatch.push(
          code + ': 合计 ' + st.total + ' ≠ 通用 ' + st.general + ' + 专属 ' + st.industry,
        );
      }
      if (st.high + st.mid + st.low !== st.total) {
        badRisk.push(
          code + ': 高 ' + st.high + ' 中 ' + st.mid + ' 低 ' + st.low + ' ≠ ' + st.total,
        );
      }
    }
    if (mismatch.length === 0) {
      ok('6 个行业的合计与审核页真正加载的条数**逐个相等**', '通用 79 + 各自专属项数');
    } else {
      bad('合计与实际加载数对不上', mismatch.join(' | '));
    }
    if (badRisk.length === 0) {
      ok('每个行业的高+中+低 = 合计');
    } else {
      bad('风险分布对不上', badRisk.join(' | '));
    }
  }

  // 2.3 专属数必须**因行业而异** —— 否则「换行业数字不变」是数据问题不是代码问题
  {
    const perIndustry = INDUSTRY_CODES.filter((c) => c !== 'general').map(
      (c) => REAL_STATS[c].industry,
    );
    const distinct = new Set(perIndustry);
    if (distinct.size >= 3) {
      ok(
        '6 个行业的专属项数确实不同(数字有得变)',
        perIndustry.join(' / ') + ' —— ' + distinct.size + ' 种不同取值',
      );
    } else {
      bad('各行业专属项数几乎一样', perIndustry.join(' / ') + ' —— 换行业本来就不会变数字');
    }
    const counts = {};
    for (const it of industryItems) counts[it.industryScope] = (counts[it.industryScope] || 0) + 1;
    const wrong = [];
    for (const code of Object.keys(counts)) {
      if (REAL_STATS[code].industry !== counts[code]) {
        wrong.push(code + ': 统计 ' + REAL_STATS[code].industry + ' ≠ 种子 ' + counts[code]);
      }
    }
    if (wrong.length === 0) {
      ok('每个行业的专属数与种子数据一致', JSON.stringify(counts));
    } else {
      bad('专属数与种子对不上', wrong.join(' | '));
    }
  }

  // 2.4 认不出的 scope: 两边都不进(不许虚增, 也不许悄悄多算)
  {
    const dirty = [
      { industryScope: '', riskLevel: 'HIGH' },
      { industryScope: 'food', riskLevel: 'HIGH' }, // 历史别名: 审核页**不会**加载它
      { industryScope: 'general', riskLevel: 'HIGH' }, // 未指定行业: 也不是专属项
      { industryScope: 'catering', riskLevel: 'HIGH' },
    ];
    const st = STATS.buildIndustryStats(dirty);
    const problems = [];
    if (st.catering.industry !== 1) problems.push('catering 专属=' + st.catering.industry + '(应为 1)');
    if (st.catering.general !== 1) problems.push('catering 通用=' + st.catering.general + '(应为 1)');
    if (st.catering.total !== 2) problems.push('catering 合计=' + st.catering.total + '(应为 2)');
    if (st.general.industry !== 0) problems.push('general 专属=' + st.general.industry + '(应为 0)');
    // ⚠ 关键: 'food' 若被归一成 catering, 合计会变成 3 —— 那就比审核页多报一项
    if (st.catering.total !== loadedCount('catering', dirty)) {
      problems.push('合计与审核页加载数不等');
    }
    if (problems.length === 0) {
      ok("认不出的 scope('food' / 'general')两边都不进, 合计不虚增");
    } else {
      bad('未知 scope 的处理不对', problems.join(' | '));
    }
  }

  // 2.5 statsForIndustry 的兜底: 认不出 → 通用; 取不到 → 全 0(绝不返回别的行业的数)
  {
    const problems = [];
    const unknown = STATS.statsForIndustry(REAL_STATS, 'not-an-industry');
    if (unknown.general !== REAL_STATS.general.general || unknown.industry !== 0) {
      problems.push('未知行业没有回落到通用: ' + JSON.stringify(unknown));
    }
    // 历史别名 'food' 在**选择侧**要映射到 catering(与 normalizeIndustryCode 一致)
    const legacy = STATS.statsForIndustry(REAL_STATS, 'food');
    if (legacy.industry !== REAL_STATS.catering.industry) {
      problems.push("'food' 没有映射到 catering");
    }
    const missing = STATS.statsForIndustry({}, 'catering');
    if (missing.total !== 0 || missing.industry !== 0 || missing.general !== 0) {
      problems.push('取不到时没有返回全 0: ' + JSON.stringify(missing));
    }
    if (problems.length === 0) {
      ok('statsForIndustry 兜底正确(未知→通用 / 取不到→全 0 / 别名→真行业)');
    } else {
      bad('statsForIndustry 兜底不对', problems.join(' | '));
    }
    if (
      STATS.hasIndustryItems(REAL_STATS.catering) === true &&
      STATS.hasIndustryItems(REAL_STATS.general) === false
    ) {
      ok('hasIndustryItems: 有专属项→5 张卡, 通用→4 张卡');
    } else {
      bad('hasIndustryItems 判断不对');
    }
  }

  // ============================================================
  // 3. 渲染判据: 真跑 react-dom/server, 换行业 → HTML 数字必须跟着变
  // ============================================================
  section('3 渲染判据: 真渲染卡片组件, 换行业后 HTML 数字必须变');

  /**
   * 组件用 `transpileModule` 转译(不做类型检查):
   *   ⚠ tsc 命令行不认 tsconfig 的 paths, 编译 '@/lib/...' 会报 TS2307;
   *     而 transpileModule 只转译不解析路径, 运行时用别名补丁解析 —— 正好。
   *   ⚠ 也不依赖 esbuild(本仓库 node_modules 里 esbuild 的平台二进制缺失)。
   */
  const TS = require(path.join(ROOT, 'node_modules', 'typescript'));
  function transpileFile(rel, outFile) {
    const abs = path.join(ROOT, rel);
    const src = fs.readFileSync(abs, 'utf8');
    const out = TS.transpileModule(src, {
      compilerOptions: {
        module: TS.ModuleKind.CommonJS,
        target: TS.ScriptTarget.ES2020,
        jsx: TS.JsxEmit.ReactJSX,
      },
      fileName: abs,
    }).outputText;
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, out);
    return outFile;
  }

  const COMP_OUT = path.join(CJS_DIR, 'out');
  fs.mkdirSync(CJS_DIR, { recursive: true });
  try {
    transpileFile('src/lib/industry-codes.ts', path.join(COMP_OUT, 'lib/industry-codes.js'));
    transpileFile('src/lib/industry-stats.ts', path.join(COMP_OUT, 'lib/industry-stats.js'));
    transpileFile(
      'src/components/modules/IndustryStatsCards.tsx',
      path.join(COMP_OUT, 'components/modules/IndustryStatsCards.js'),
    );
    ok('转译 IndustryStatsCards 组件');
  } catch (e) {
    bad('转译组件失败', (e && e.message ? e.message : String(e)).slice(0, 300));
  }

  // 别名解析补丁: '@/lib/x' → 编译产物; 'react' / 'react/jsx-runtime' → 真实 react
  const origResolve = Module._resolveFilename;
  let aliasOut = COMP_OUT;
  Module._resolveFilename = function (request, ...args) {
    if (request.startsWith('@/')) {
      const cand = path.join(aliasOut, request.slice(2) + '.js');
      if (fs.existsSync(cand)) return cand;
    }
    return origResolve.call(this, request, ...args);
  };

  let Cards = null;
  try {
    Cards = require(path.join(COMP_OUT, 'components/modules/IndustryStatsCards.js'));
    ok('载入 IndustryStatsCards 组件');
  } catch (e) {
    bad('载入组件失败', (e && e.message ? e.message : String(e)).slice(0, 300));
  }

  const React = require(path.join(ROOT, 'node_modules', 'react'));
  const { renderToStaticMarkup } = require(path.join(ROOT, 'node_modules', 'react-dom', 'server'));

  /** 把渲染出的卡片 HTML 解析成 { 标签: 数字 } */
  function parseCards(html) {
    const out = {};
    const re =
      /<div class="card p-4"><div class="text-xs text-slate-500">([^<]*)<\/div><div class="[^"]*text-2xl font-bold[^"]*">([^<]*)<\/div><\/div>/g;
    let m;
    while ((m = re.exec(html))) out[m[1]] = m[2].trim();
    return out;
  }

  /** 渲染某个行业的卡片 → { 标签: 数字 } */
  function renderCards(comp, code) {
    const stats = STATS.statsForIndustry(REAL_STATS, code);
    const label = M.codes.getIndustryLabel(code);
    const html = renderToStaticMarkup(
      React.createElement(comp.IndustryStatsCards, { stats, industryLabel: label }),
    );
    return { html, cards: parseCards(html), label };
  }

  if (Cards) {
    // 3.1 每个行业的卡片数字必须与统计口径一致
    {
      const problems = [];
      for (const code of INDUSTRY_CODES) {
        const st = REAL_STATS[code];
        const { cards, label } = renderCards(Cards, code);
        if (st.industry > 0) {
          const key = label + '专属';
          if (cards[key] !== String(st.industry)) {
            problems.push(code + ': 卡片「' + key + '」=' + cards[key] + ' ≠ ' + st.industry);
          }
          if (cards['通用审核点'] !== String(st.general)) {
            problems.push(code + ': 卡片「通用审核点」=' + cards['通用审核点'] + ' ≠ ' + st.general);
          }
          if (
            cards['高风险'] !== String(st.high) ||
            cards['中风险'] !== String(st.mid) ||
            cards['低风险'] !== String(st.low)
          ) {
            problems.push(code + ': 风险卡片数字不对 ' + JSON.stringify(cards));
          }
        } else if (cards['总审核点'] !== String(st.total)) {
          problems.push(code + ': 卡片「总审核点」=' + cards['总审核点'] + ' ≠ ' + st.total);
        }
      }
      if (problems.length === 0) {
        ok('6 个行业渲染出的卡片数字与统计口径一致');
      } else {
        bad('渲染出的数字对不上', problems.slice(0, 4).join(' | '));
      }
    }

    // 3.2 ★ 核心: 换行业 → HTML 数字必须跟着变(线上投诉的就是这条)
    {
      const catering = renderCards(Cards, 'catering');
      const retail = renderCards(Cards, 'retail');
      const manufacturing = renderCards(Cards, 'manufacturing');
      const distinctHtml = new Set([catering.html, retail.html, manufacturing.html]).size;
      if (distinctHtml === 3) {
        ok('餐饮 / 商贸零售 / 制造加工 渲染出**三份不同**的 HTML', '换行业 → 卡片真的变了');
      } else {
        bad('换行业后 HTML 没变', '三份 HTML 只有 ' + distinctHtml + ' 种不同');
      }
      if (
        catering.cards['餐饮门店专属'] === '8' &&
        retail.cards['商贸零售专属'] === '9' &&
        manufacturing.cards['制造加工专属'] === '11'
      ) {
        ok('专属数字逐行业不同: 餐饮 8 / 商贸零售 9 / 制造加工 11');
      } else {
        bad(
          '专属数字不对',
          '餐饮=' +
            catering.cards['餐饮门店专属'] +
            ' 商贸零售=' +
            retail.cards['商贸零售专属'] +
            ' 制造加工=' +
            manufacturing.cards['制造加工专属'],
        );
      }
      // ⚠ 通用审核点在各行业之间**必须相同**(通用项一条不少)
      if (
        catering.cards['通用审核点'] === retail.cards['通用审核点'] &&
        retail.cards['通用审核点'] === manufacturing.cards['通用审核点'] &&
        catering.cards['通用审核点'] === '79'
      ) {
        ok('各行业的「通用审核点」都是 79(通用项一条不少)');
      } else {
        bad('通用审核点在不同行业之间不一致');
      }
    }

    // 3.3 说明文字里的行业名必须跟着变(不然用户还是不知道自己看的是哪个行业)
    {
      const note = (code) => {
        const stats = STATS.statsForIndustry(REAL_STATS, code);
        const label = M.codes.getIndustryLabel(code);
        return renderToStaticMarkup(
          React.createElement(Cards.IndustryStatsNote, { stats, industryLabel: label }),
        );
      };
      const c = note('catering');
      const r = note('retail');
      if (c.includes('餐饮门店') && c.includes('8') && !c.includes('商贸零售')) {
        ok('说明文字的行业名与专属数跟着换', '餐饮 8');
      } else {
        bad('说明文字没有跟着行业变', c.slice(0, 160));
      }
      if (r.includes('商贸零售') && r.includes('9')) {
        ok('说明文字在商贸零售下显示 9');
      } else {
        bad('说明文字在商贸零售下不对', r.slice(0, 160));
      }
    }

    // 3.4 通用行业(没选行业)不显示「专属」字样, 只给 4 张卡
    {
      const { cards, html } = renderCards(Cards, 'general');
      if (cards['总审核点'] === '79' && !html.includes('专属')) {
        ok('未指定行业时: 4 张卡(总审核点 79), 不出现「专属」');
      } else {
        bad('未指定行业时的卡片不对', JSON.stringify(cards));
      }
    }
  }

  // ============================================================
  // 4. 接线判据: 服务端 → 容器 → 表单 → 卡片, 四处真的接上了
  // ============================================================
  section('4 接线判据: 统计真的一路传到卡片与表单');

  const SRC = {
    page: 'src/app/(dashboard)/dashboard/modules/[slug]/page.tsx',
    console: 'src/components/modules/IndustryConsole.tsx',
    form: 'src/components/modules/NewAuditForm.tsx',
    cards: 'src/components/modules/IndustryStatsCards.tsx',
    lib: 'src/lib/industry-stats.ts',
  };

  let realSrc = {};
  try {
    for (const [k, rel] of Object.entries(SRC)) realSrc[k] = readSrc(rel);
    ok('读取 5 个接线点源码');
  } catch (e) {
    bad('读取源码失败', (e && e.message ? e.message : String(e)).slice(0, 200));
  }

  /**
   * 接线判据 —— 返回问题清单(空 = 全部接上)。
   * ⚠ 抽成函数: 反证要对「改坏的副本」跑**同一个**判据。
   */
  function wiringProblems(src) {
    const problems = [];
    const need = [
      // 服务端: 查全量清单 + 一次算好所有行业的统计 + 传给容器
      ['page', 'buildIndustryStats', '模块页要用 buildIndustryStats 一次算好所有行业的统计'],
      ['page', 'statsByIndustry', '统计结果要传给客户端容器'],
      ['page', 'IndustryConsole', '模块页要渲染客户端联动容器'],
      ['page', 'initialIndustryCode', '服务端算出的初始行业要传下去'],
      // 容器: 持有行业 state + 换行业时换数字 + 记住选择
      ['console', 'useState', '容器要持有行业 state'],
      ['console', 'statsForIndustry', '容器要按当前行业取统计'],
      ['console', 'setIndustryCode(code)', '换行业必须更新 state(否则数字不变)'],
      ['console', 'writeIndustryCookie', '换行业要记住选择'],
      ['console', 'IndustryStatsCards', '容器要渲染统计卡片'],
      // 表单: 受控 —— 行业只有一份真相
      ['form', 'onIndustryChange', '表单要把行业变更上报父组件'],
      ['form', 'value={industryCode}', '表单的行业必须受控(不能自己另存一份)'],
      ['form', 'industryCode', '提交时要带上行业'],
      // 卡片: 纯展示, 数字全部来自 props
      ['cards', 'stats.industry', '卡片的专属数必须来自 props'],
      ['cards', 'stats.general', '卡片的通用数必须来自 props'],
    ];
    for (const [file, token, why] of need) {
      if (!src[file]) {
        problems.push(file + ' 文件读不到');
        continue;
      }
      if (!src[file].includes(token)) problems.push(file + ' 缺 ' + token + '(' + why + ')');
    }
    // ⚠ 服务端必须查**全量**清单: 一旦又按行业过滤, 其它行业的专属项就没了
    if (src.page && /industryItemWhere/.test(src.page)) {
      problems.push('模块页不得按行业过滤清单(其它行业的专属项会凭空消失)');
    }
    // ⚠ 表单不许自己再读 cookie/URL 决定行业(那会产生第二个真相)
    if (src.form && /(readIndustryCookie|resolveIndustryCode)/.test(src.form)) {
      problems.push('表单不得自己解析行业(必须由父组件下发, 否则又出现两个真相)');
    }
    // ⚠ 卡片不许写死数字
    if (src.cards && /(餐饮门店专属|商贸零售专属)/.test(src.cards)) {
      problems.push('卡片组件不得写死行业名(必须来自 props)');
    }
    return problems;
  }

  if (Object.keys(realSrc).length === 5) {
    const problems = wiringProblems(realSrc);
    if (problems.length === 0) {
      ok('服务端 / 容器 / 表单 / 卡片 四处接线全部到位');
    } else {
      bad('接线有问题', problems.join('; '));
    }
  }

  // ============================================================
  // 5. 组件判据: 真跑真实组件, 模拟「用户选了商贸零售」
  // ============================================================
  section('5 组件判据: 真跑 IndustryConsole, 模拟选中行业 → 卡片数字必须变');

  /**
   * ⚠ 这一组是「用户投诉」的直接复现, 而且**不依赖浏览器**:
   *   · 把真实的 IndustryConsole / NewAuditForm / IndustryStatsCards 编译成 CJS;
   *   · 只把 react 换成可控替身(useState 可观察、jsx 产出可遍历的元素树);
   *   · 真的调用组件函数、真的触发 select 的 onChange、真的重渲染;
   *   · 然后看卡片组件**收到的** stats 是不是变了。
   *
   * 这样既不需要 DOM, 又不需要浏览器, 任何环境都能跑 ——
   * 而判据落在「组件收到的 props」上, 不是落在我们自己的函数上。
   */
  function buildComponentHarness(dir) {
    // react 替身: useState 可观察 + JSX 产出普通对象(可遍历的元素树)
    const mockDir = path.join(dir, 'mock');
    fs.mkdirSync(mockDir, { recursive: true });
    fs.writeFileSync(
      path.join(mockDir, 'react.cjs'),
      [
        'const store = new Map();',
        'let slot = "default";',
        'let hookIndex = 0;',
        'function useState(initial) {',
        '  const key = slot + "#" + (hookIndex++);',
        '  if (!store.has(key)) store.set(key, typeof initial === "function" ? initial() : initial);',
        '  const set = (v) => store.set(key, typeof v === "function" ? v(store.get(key)) : v);',
        '  return [store.get(key), set];',
        '}',
        'function useEffect() {}',
        'module.exports = { useState, useEffect, __setSlot: (s) => { slot = s; hookIndex = 0; }, __reset: () => store.clear() };',
      ].join('\n'),
    );
    fs.writeFileSync(
      path.join(mockDir, 'jsx-runtime.cjs'),
      [
        'function h(type, props, key) {',
        '  const p = Object.assign({}, props);',
        '  if (key !== undefined) p.key = key;',
        '  return { $$type: "element", type, props: p };',
        '}',
        'module.exports = { jsx: h, jsxs: h, Fragment: "Fragment" };',
      ].join('\n'),
    );
    // next/navigation 的替身: 本机没有 Next 运行时
    fs.writeFileSync(
      path.join(mockDir, 'next-navigation.cjs'),
      'module.exports = { useRouter: () => ({ push(){}, replace(){}, refresh(){} }) };\n',
    );
    return mockDir;
  }

  /**
   * 在元素树里按组件类型找元素。
   * ⚠ mock 的 JSX 产出 { type, props }, 所以直接递归 props.children。
   */
  function findElement(node, predicate) {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const child of node) {
        const hit = findElement(child, predicate);
        if (hit) return hit;
      }
      return null;
    }
    if (node.type && predicate(node)) return node;
    if (node.props && node.props.children) {
      return findElement(node.props.children, predicate);
    }
    return null;
  }

  /** 真跑一次「容器渲染 → 用户改下拉框 → 再渲染」 */
  function simulateSwitch(consoleMod, formMod, cardsMod) {
    const ReactMock = require(path.join(mockDir, 'react.cjs'));
    ReactMock.__reset();
    ReactMock.__setSlot('console');
    const props = {
      moduleSlug: 'labour',
      statsByIndustry: REAL_STATS,
      initialIndustryCode: 'catering',
    };
    const tree1 = consoleMod.IndustryConsole(props);
    const cardEl1 = findElement(tree1, (el) => el.type === cardsMod.IndustryStatsCards);
    const formEl1 = findElement(tree1, (el) => el.type === formMod.NewAuditForm);

    // 真的把表单渲染出来, 找到 select 的 onChange
    ReactMock.__setSlot('form');
    const formTree = formMod.NewAuditForm(formEl1.props);
    const selectEl = findElement(formTree, (el) => el.type === 'select');

    // 模拟用户选了「商贸零售」
    if (selectEl && selectEl.props.onChange) {
      selectEl.props.onChange({ target: { value: 'retail' } });
    }

    // 重渲染容器
    ReactMock.__setSlot('console');
    const tree2 = consoleMod.IndustryConsole(props);
    const cardEl2 = findElement(tree2, (el) => el.type === cardsMod.IndustryStatsCards);
    const formEl2 = findElement(tree2, (el) => el.type === formMod.NewAuditForm);

    return {
      selectFound: !!selectEl,
      selectValueBefore: selectEl ? selectEl.props.value : null,
      selectOptions: selectEl && selectEl.props.children ? selectEl.props.children.length : 0,
      cardIndustryBefore: cardEl1 ? cardEl1.props.stats.industry : null,
      cardIndustryAfter: cardEl2 ? cardEl2.props.stats.industry : null,
      cardGeneralAfter: cardEl2 ? cardEl2.props.stats.general : null,
      formIndustryBefore: formEl1 ? formEl1.props.industryCode : null,
      formIndustryAfter: formEl2 ? formEl2.props.industryCode : null,
    };
  }

  let mockDir = null;
  let consoleMod = null;
  let formMod = null;
  let cardsMod = null;
  try {
    mockDir = buildComponentHarness(CJS_DIR);
    const APP_OUT = path.join(CJS_DIR, 'app');
    transpileFile('src/lib/industry-codes.ts', path.join(APP_OUT, 'lib/industry-codes.js'));
    transpileFile('src/lib/industry-stats.ts', path.join(APP_OUT, 'lib/industry-stats.js'));
    transpileFile('src/lib/industry-cookie.ts', path.join(APP_OUT, 'lib/industry-cookie.js'));
    transpileFile(
      'src/components/modules/IndustryStatsCards.tsx',
      path.join(APP_OUT, 'components/modules/IndustryStatsCards.js'),
    );
    transpileFile(
      'src/components/modules/IndustryConsole.tsx',
      path.join(APP_OUT, 'components/modules/IndustryConsole.js'),
    );
    transpileFile(
      'src/components/modules/NewAuditForm.tsx',
      path.join(APP_OUT, 'components/modules/NewAuditForm.js'),
    );
    // 模块解析: react → 替身; next/navigation → 替身; '@/...' → 编译产物
    const prevResolve = Module._resolveFilename;
    Module._resolveFilename = function (request, ...args) {
      if (request === 'react') return path.join(mockDir, 'react.cjs');
      if (request === 'react/jsx-runtime') return path.join(mockDir, 'jsx-runtime.cjs');
      if (request === 'next/navigation') return path.join(mockDir, 'next-navigation.cjs');
      if (request.startsWith('@/')) {
        const cand = path.join(APP_OUT, request.slice(2) + '.js');
        if (fs.existsSync(cand)) return cand;
      }
      return prevResolve.call(this, request, ...args);
    };
    consoleMod = require(path.join(APP_OUT, 'components/modules/IndustryConsole.js'));
    formMod = require(path.join(APP_OUT, 'components/modules/NewAuditForm.js'));
    cardsMod = require(path.join(APP_OUT, 'components/modules/IndustryStatsCards.js'));
    ok('转译并载入真实的 IndustryConsole / NewAuditForm / IndustryStatsCards');
  } catch (e) {
    bad('组件判据: 转译/载入失败', (e && e.message ? e.message : String(e)).slice(0, 300));
  }

  if (consoleMod && formMod && cardsMod) {
    try {
      const r = simulateSwitch(consoleMod, formMod, cardsMod);
      const problems = [];
      if (!r.selectFound) problems.push('没找到 select 元素');
      if (r.selectValueBefore !== 'catering') {
        problems.push('初始下拉框值=' + r.selectValueBefore + '(应为 catering)');
      }
      if (r.cardIndustryBefore !== 8) {
        problems.push('换之前卡片收到的专属数=' + r.cardIndustryBefore + '(应为 8)');
      }
      if (r.cardIndustryAfter !== 9) {
        problems.push('★ 换之后卡片收到的专属数=' + r.cardIndustryAfter + '(应为 9)');
      }
      if (r.cardGeneralAfter !== 79) {
        problems.push('换之后通用数=' + r.cardGeneralAfter + '(应为 79)');
      }
      if (r.formIndustryAfter !== 'retail') {
        problems.push('换之后表单带的行业=' + r.formIndustryAfter + '(应为 retail)');
      }
      if (problems.length === 0) {
        ok(
          '★ 真跑组件: 选中商贸零售 → 卡片专属数 8 → 9, 表单也变成 retail',
          '这正是用户投诉的那条',
        );
      } else {
        bad('组件判据: 数字没有跟着变', problems.join(' | '));
      }
    } catch (e) {
      bad('组件判据执行失败', (e && e.message ? e.message : String(e)).slice(0, 300));
    }
  }

  // ============================================================
  // 6. 反证组: 把 bug 改回去, 判据必须报红
  // ============================================================
  section('6 反证组: 把「数字不变」的 bug 改回去, 判据必须报红');

  /**
   * 反证①: statsForIndustry 恒返回餐饮 → 换行业时数字不变。
   * ⚠ 必须**真的编译出来跑**, 不能只做字符串替换 —— 编译不过的实现说明不了任何事。
   */
  {
    const srcFile = path.join(ROOT, 'src/lib/industry-stats.ts');
    const original = fs.readFileSync(srcFile, 'utf8');
    const anchor = 'return stats[key] ?? { ...EMPTY };';
    if (!original.includes(anchor)) {
      bad('反证① 找不到变异锚点', 'statsForIndustry 的返回语句变了 → 请同步更新反证');
    } else {
      const broken = original.replace(anchor, "return stats['catering'] ?? { ...EMPTY };");
      const mutDir = path.join(WORK, 'mut1');
      fs.mkdirSync(mutDir, { recursive: true });
      fs.writeFileSync(path.join(mutDir, 'industry-stats.ts'), broken);
      fs.copyFileSync(
        path.join(ROOT, 'src/lib/industry-codes.ts'),
        path.join(mutDir, 'industry-codes.ts'),
      );
      let mut = null;
      try {
        const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
        execFileSync(
          process.execPath,
          [
            tsc,
            '--outDir',
            path.join(mutDir, 'out'),
            '--rootDir',
            mutDir,
            '--module',
            'commonjs',
            '--target',
            'es2020',
            '--moduleResolution',
            'node',
            '--skipLibCheck',
            '--esModuleInterop',
            path.join(mutDir, 'industry-stats.ts'),
            path.join(mutDir, 'industry-codes.ts'),
          ],
          { cwd: mutDir, stdio: 'pipe' },
        );
        mut = require(path.join(mutDir, 'out', 'industry-stats.js'));
      } catch (e) {
        bad('反证① 变异体编译失败', (e && e.message ? e.message : String(e)).slice(0, 200));
      }
      if (mut) {
        // 判据: 同一个「换行业 → 数字必须变」的检查, 喂给变异体
        const judge = (statsMod) => {
          const a = statsMod.statsForIndustry(REAL_STATS, 'catering');
          const b = statsMod.statsForIndustry(REAL_STATS, 'retail');
          return { changed: a.industry !== b.industry, a, b };
        };
        const good = judge(STATS);
        const bad1 = judge(mut);
        if (good.changed && !bad1.changed) {
          ok(
            '反证① statsForIndustry 恒返回餐饮 → 「换行业数字必须变」判据报红',
            '变异后 retail 也返回 ' + bad1.b.industry,
          );
        } else {
          bad('反证① 失效', '变异体没有让判据报红 → 这条守卫恒绿');
        }
      }
    }
  }

  /**
   * 反证②: IndustryConsole 不再 setIndustryCode → 选了也不生效。
   * ⚠ 判据锚点必须是 **setIndustryCode(code)** 这一处**调用**,
   *   不能只用 'setIndustryCode' —— 解构处 `const [x, setIndustryCode] = useState()`
   *   里也有这个词, 只查词会漏判(这正是上一版反证②失效的原因)。
   */
  if (Object.keys(realSrc).length === 5) {
    const broken = { ...realSrc };
    broken.console = realSrc.console.replace(/setIndustryCode\(code\)/, 'void code');
    const problems = wiringProblems(broken);
    const caught = problems.some((p) => p.includes('setIndustryCode(code)'));
    if (broken.console !== realSrc.console && caught) {
      ok('反证② 容器不再 setIndustryCode → 接线判据报红', problems[0]);
    } else {
      bad('反证② 失效', '改坏 setIndustryCode 后判据仍然通过 → 接线守卫恒绿');
    }
  }

  /**
   * 反证③: 表单又自己解析行业(readIndustryCookie) → 出现第二个真相。
   */
  if (Object.keys(realSrc).length === 5) {
    const broken = { ...realSrc };
    broken.form = realSrc.form + '\nconst _x = readIndustryCookie();\n';
    const problems = wiringProblems(broken);
    if (problems.some((p) => p.includes('表单不得自己解析行业'))) {
      ok('反证③ 表单自己读 cookie → 接线判据报红');
    } else {
      bad('反证③ 失效', '表单另存一份行业后判据仍然通过');
    }
  }

  /**
   * 反证④: 卡片组件把数字写死 → 渲染判据必须报红(纯函数判据会全绿, 所以这条必须单独测)。
   * ⚠ 判据要落在**渲染产物**上: 写死后渲染「商贸零售」也会显示 8 —— 这才是它坏掉的证据。
   */
  if (Cards) {
    const srcText = fs.readFileSync(
      path.join(ROOT, 'src/components/modules/IndustryStatsCards.tsx'),
      'utf8',
    );
    const anchor = 'value={stats.industry}';
    if (!srcText.includes(anchor)) {
      bad('反证④ 找不到变异锚点', '卡片的专属数不再来自 stats.industry');
    } else {
      const broken = srcText.replace(anchor, 'value={8}');
      const mutDir = path.join(CJS_DIR, 'mut4');
      fs.mkdirSync(mutDir, { recursive: true });
      let brokenCards = null;
      try {
        // ⚠ 变异体的 '@/lib/industry-stats' 要解析到**真实**的那个模块
        const outFile = path.join(mutDir, 'IndustryStatsCards.js');
        const out = TS.transpileModule(broken, {
          compilerOptions: {
            module: TS.ModuleKind.CommonJS,
            target: TS.ScriptTarget.ES2020,
            jsx: TS.JsxEmit.ReactJSX,
          },
          fileName: 'IndustryStatsCards.tsx',
        }).outputText;
        fs.writeFileSync(outFile, out);
        const prev = Module._resolveFilename;
        Module._resolveFilename = function (request, ...args) {
          // ⚠ 反证④ 用**真实** react 渲染(第 5 组的 react 替身是全局补丁, 这里要换回来)
          if (request === 'react') return path.join(ROOT, 'node_modules', 'react', 'index.js');
          if (request === 'react/jsx-runtime') {
            return path.join(ROOT, 'node_modules', 'react', 'jsx-runtime.js');
          }
          if (request.startsWith('@/lib/industry-stats')) {
            return path.join(COMP_OUT, 'lib/industry-stats.js');
          }
          return prev.call(this, request, ...args);
        };
        brokenCards = require(outFile);
      } catch (e) {
        bad('反证④ 变异体转译失败', (e && e.message ? e.message : String(e)).slice(0, 200));
      }
      if (brokenCards) {
        // 同一个渲染判据: 渲染「商贸零售」, 专属数必须等于 9
        const judge = (comp) => renderCards(comp, 'retail').cards['商贸零售专属'];
        const good = judge(Cards);
        const brokenVal = judge(brokenCards);
        if (good === '9' && brokenVal === '8') {
          ok(
            '反证④ 卡片把专属数写死成 8 → 渲染判据报红',
            '商贸零售真实是 9 项, 写死后仍显示 8',
          );
        } else {
          bad(
            '反证④ 失效',
            '写死数字后渲染判据仍然通过 → 渲染守卫恒绿(good=' + good + ' broken=' + brokenVal + ')',
          );
        }
      }
    }
  }

  /**
   * 反证⑤: 组件判据本身能不能抓到「容器不更新 state」这种坏实现?
   * ⚠ 守卫自己也要被反证 —— 否则第 5 组可能恒绿。
   *   这里把 IndustryConsole 的 setIndustryCode 去掉, 重跑**同一个**组件判据,
   *   它必须报「数字没有跟着变」。
   */
  if (consoleMod) {
    const consolePath = path.join(CJS_DIR, 'app/components/modules/IndustryConsole.js');
    const original = fs.readFileSync(consolePath, 'utf8');
    const anchor = 'setIndustryCode(code);';
    if (!original.includes(anchor)) {
      bad('反证⑤ 找不到变异锚点', '编译产物里没有 setIndustryCode(code);');
    } else {
      const broken = original.replace(anchor, 'void code;');
      const mutFile = path.join(CJS_DIR, 'mut5/IndustryConsole.js');
      fs.mkdirSync(path.dirname(mutFile), { recursive: true });
      fs.writeFileSync(mutFile, broken);
      let brokenConsole = null;
      // ⚠⚠ 顺序要紧: 必须**先**把替身 react 装上, 再 require 变异模块 ——
      //   模块在加载时就把 react 绑进闭包了, 之后再换补丁就来不及了
      //   (反证④ 把真实 react 装回来了, 这里必须换回替身)。
      const prev = Module._resolveFilename;
      Module._resolveFilename = function (request, ...args) {
        if (request === 'react') return path.join(mockDir, 'react.cjs');
        if (request === 'react/jsx-runtime') return path.join(mockDir, 'jsx-runtime.cjs');
        if (request === 'next/navigation') return path.join(mockDir, 'next-navigation.cjs');
        if (request === './IndustryStatsCards' || request === './NewAuditForm') {
          return path.join(CJS_DIR, 'app/components/modules', request.slice(2) + '.js');
        }
        if (request.startsWith('@/')) {
          const cand = path.join(CJS_DIR, 'app', request.slice(2) + '.js');
          if (fs.existsSync(cand)) return cand;
        }
        return prev.call(this, request, ...args);
      };
      try {
        brokenConsole = require(mutFile);
      } catch (e) {
        bad('反证⑤ 变异体载入失败', (e && e.message ? e.message : String(e)).slice(0, 200));
      }
      if (brokenConsole) {
        try {
          const r = simulateSwitch(brokenConsole, formMod, cardsMod);
          const caught = r.cardIndustryAfter !== 9;
          if (caught) {
            ok(
              '反证⑤ 容器不再 setIndustryCode → 组件判据报红',
              '卡片专属数停在 ' + r.cardIndustryAfter,
            );
          } else {
            bad('反证⑤ 失效', '组件判据在坏实现上仍然通过 → 第 5 组恒绿');
          }
        } catch (e) {
          bad('反证⑤ 执行失败', (e && e.message ? e.message : String(e)).slice(0, 200));
        }
      }
    }
  }

  // ============================================================
  section('');
  console.log('结果: ' + passed + ' 通过, ' + failed + ' 失败');
  rmrf(WORK);
  rmrf(CJS_DIR);
  if (failed > 0) {
    console.log('❌ 行业统计联动守卫未通过');
    process.exit(1);
  }
  console.log('✅ 行业统计联动守卫全部通过');
  process.exit(0);
})().catch((e) => {
  console.error('守卫执行异常: ' + (e && e.stack ? e.stack : String(e)));
  process.exit(1);
});
