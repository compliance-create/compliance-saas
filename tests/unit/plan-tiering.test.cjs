#!/usr/bin/env node
// =====================================================
// 付费模块分档守卫 (2026-12-09 · 第三十八版)
// =====================================================
// 守什么:
//   第三十八版把「按档位开放模块」从**文档里的一句话**变成了代码里的一张表
//   (src/lib/plans.ts 的 Plan.access + planAllowsAccess)。
//   但规则写在代码里还不够 —— 第 37 版之前就出过同样的事:
//   hasModuleAccess() 里 `moduleSlug` 从头到尾没用过, 有订阅就 return true,
//   于是「按档位开放」**根本不存在**, 改 plans.ts 完全不起作用, 也没有任何守卫发现。
//
//   所以这个守卫守的是「**对外印出来的** vs **实际判定的**」:
//     ① 档位矩阵 == 用户拍板表 (spec lock): 价格 / 周期 / 开放范围 / 三个差异开关
//     ② 定价页**真渲染**出来的对照表: 每一格的对勾/横杠 == planAllowsAccess 真跑结果
//     ③ 定价页卡片上的权益清单 ⊆ 该档 access (越权承诺 = 报红)
//     ④ 付费门归位: 不传 slug 的只能是三条通用 AI 路由; 要素式诉状三条必须传 'legal'
//     ⑤ 部署口径 (.env.example / lighthouse.sh / VERCEL_DEPLOY.md) 与 plans.ts 同价
//
//   判据全部落在**真实产物**上:
//     · ②③ 落在 react-dom/server 真渲染出来的 HTML 上(不是 grep 源码字符串)
//     · ①③ 落在编译后真跑的 getPlan / planFeatures 上
//     · ④⑤ 落在真实源文件上(门禁是源码级的接线事实)
//
// ⚠ 反证纪律:
//   · 每一条判据都配一条「改坏 → 必须报红」的反证
//   · 反证必须**编译后真跑**: 编译失败**不算**反证成立(那只证明变异把代码改坏了)
//   · 变异必须**真的生效**(改前改后字符串相同 → 直接判反证无效)
//   · 恒绿的守卫等于没有守卫; 恒红的判据等于没有判据
//
// 用法: node tests/unit/plan-tiering.test.cjs [项目根目录]
// =====================================================
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

const ROOT = (() => {
  for (const c of [process.argv[2], path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return path.resolve(c);
  }
  return path.resolve(__dirname, '..', '..');
})();
// ⚠ 编译产物必须放在**仓库里**(node_modules/.cache/…), 不能放系统临时目录 ——
//   临时目录没有 node_modules, require('react') / require('zod') 直接 MODULE_NOT_FOUND。
const WORK = path.join(ROOT, 'node_modules', '.cache', 'zq-plan-tiering-' + process.pid);

let passed = 0;
let failed = 0;
const failures = [];
function ok(name, extra) {
  passed++;
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
function bad(name, detail) {
  failed++;
  failures.push(name);
  console.log('  ✗ ' + name + (detail ? ' — ' + detail : ''));
}
function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

/** 静态检查前必须剥注释 —— 否则注释里提到的词会被当成「页面上真印着」 */
function stripComments(src) {
  return String(src ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}
function readSrc(rel, base) {
  const p = path.join(base || ROOT, rel);
  if (!fs.existsSync(p)) return '';
  return stripComments(fs.readFileSync(p, 'utf8'));
}

// ============================================================
// 0. 口径常量(拍板表 —— 单一事实源在本文件, 不在业务代码里)
// ============================================================
const PLAN_CODES = ['TRIAL', 'TRIAL_99', 'ANNUAL_3000', 'ANNUAL_5000'];
const ACCESS_SLUGS = ['labour', 'contract', 'tax', 'finance', 'legal'];
const FLAG_FEATURES = ['methodology', 'aiCaseAnalysis', 'prioritySupport'];
const REQUIRED_FEATURES = ACCESS_SLUGS.concat(FLAG_FEATURES);

/**
 * 2026-12-09 用户拍板的档位表。
 *
 * ⚠ 这份表是**判据**, 不是业务代码的复制品 —— 业务代码改了但没改这里,
 *   守卫会报红(这正是它该干的事: 提醒「对外口径变了, 守卫口径要不要跟着改」)。
 */
const SPEC = {
  TRIAL: {
    amountCents: 0,
    durationDays: 7,
    access: ['labour'],
    methodology: false,
    aiCaseAnalysis: false,
    prioritySupport: false,
  },
  TRIAL_99: {
    amountCents: 39900,
    durationDays: 30,
    access: ['labour', 'contract', 'tax'],
    methodology: false,
    aiCaseAnalysis: false,
    prioritySupport: false,
  },
  ANNUAL_3000: {
    amountCents: 298000,
    durationDays: 365,
    access: ['labour', 'contract', 'tax', 'finance', 'legal'],
    methodology: false,
    aiCaseAnalysis: false,
    prioritySupport: false,
  },
  ANNUAL_5000: {
    amountCents: 498000,
    durationDays: 365,
    access: ['labour', 'contract', 'tax', 'finance', 'legal'],
    methodology: true,
    aiCaseAnalysis: true,
    prioritySupport: true,
  },
};

/**
 * 权益文案 → 该文案隐含的能力要求(判据侧的知识, 不放在业务代码里)
 *
 * ⚠ 为什么要单独列: 权益清单(pricing-features.ts)是**手写的文案**,
 *   而 access 是**代码判定的权限**。两者分居两处, 从没被放在一起比过 ——
 *   第 37 版之前 TRIAL 档的卡片上就印着「要素式诉状」, 而试用用户根本打不开。
 *   这里把「文案里出现了什么词 → 就等于承诺了什么能力」写死, 守卫拿它去比对。
 */
const CLAIM_RULES = [
  { re: /劳动/, requires: ['labour'] },
  { re: /合同/, requires: ['contract'] },
  { re: /税务/, requires: ['tax'] },
  { re: /财务模型/, requires: ['finance'] },
  { re: /要素式诉状/, requires: ['legal'] },
  { re: /全模块/, requires: ['labour', 'contract', 'tax', 'finance'] },
  { re: /行业方法论量化/, flag: 'methodology' },
  { re: /AI 案件分析/, flag: 'aiCaseAnalysis' },
  { re: /优先客服/, flag: 'prioritySupport' },
];

/** 不传 slug 的付费门只能是这三条通用 AI 路由(白名单登记制) */
const EXPECTED_NO_SLUG = [
  'src/app/api/ai/chat/route.ts',
  'src/app/api/ai/interpret/route.ts',
  'src/app/api/ai/report-summary/route.ts',
];
/** 要素式诉状三条路由必须传 'legal' */
const LEGAL_ROUTES = [
  'src/app/api/legal/generate/route.ts',
  'src/app/api/legal/yaosu/standard/route.ts',
  'src/app/api/legal/yaosu/import/route.ts',
];

// ============================================================
// 1. 环境口径: 判据要看**代码默认值**, 不能被本机 env 带偏
// ============================================================
// ⚠ 必须**先清掉**再 require/调用: getPlan() 会在第一次调用时读 env 覆盖价格,
//   本机 .env 里若留着 TRIAL_DAYS=3, 判据 1 会误报。
const ENV_KEYS = [
  'TRIAL_DAYS',
  'PRICE_TRIAL_99_CNY',
  'PRICE_ANNUAL_3000_CNY',
  'PRICE_ANNUAL_5000_CNY',
];
const SAVED_ENV = {};
for (const k of ENV_KEYS) {
  SAVED_ENV[k] = process.env[k];
  delete process.env[k];
}
function restoreEnv() {
  for (const k of ENV_KEYS) {
    if (SAVED_ENV[k] === undefined) delete process.env[k];
    else process.env[k] = SAVED_ENV[k];
  }
}

// ============================================================
// 2. 编译工具
// ============================================================
console.log('▶ 1 编译: 编译真实的 TS/TSX 以便真跑');

const TSC = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');

/**
 * 编译整个 src 到 out 目录(**忽略类型错误**, 只关心产物是否完整)
 *
 * ⚠ 用**临时 tsconfig 文件**, 不能用命令行传 --paths ——
 *   tsc 报 TS6064: Option 'paths' can only be specified in 'tsconfig.json' file。
 * ⚠ rootDir 必须是**仓库根**: src 里有些文件 import ../../content/...,
 *   rootDir=src 时 tsc 报 TS6059「not under rootDir」。
 * ⚠ 忽略类型错误是因为整个 src 一起编译时有些文件依赖 .next/types 的全局类型;
 *   但**编译没产出任何东西**仍然要当失败。
 */
function compileIgnoreTypeErrors(rootDir, tag) {
  const out = path.join(WORK, tag);
  fs.mkdirSync(out, { recursive: true });
  const cfgPath = path.join(WORK, tag + '.tsconfig.json');
  const sl = (p) => p.split(path.sep).join('/');
  const srcDir = sl(path.join(rootDir, 'src'));
  fs.writeFileSync(
    cfgPath,
    JSON.stringify(
      {
        compilerOptions: {
          outDir: out,
          rootDir,
          module: 'commonjs',
          target: 'es2022',
          lib: ['dom', 'dom.iterable', 'esnext'],
          moduleResolution: 'node',
          jsx: 'react-jsx',
          skipLibCheck: true,
          esModuleInterop: true,
          allowJs: true,
          resolveJsonModule: true,
          baseUrl: rootDir,
          paths: { '@/*': ['./src/*'] },
          noEmitOnError: false,
        },
        include: [srcDir + '/**/*.ts', srcDir + '/**/*.tsx'],
        exclude: [],
      },
      null,
      2,
    ),
    'utf8',
  );
  try {
    execFileSync(process.execPath, [TSC, '-p', cfgPath], { cwd: ROOT, stdio: 'pipe' });
  } catch (e) {
    const outLib = path.join(out, 'src', 'lib');
    if (!fs.existsSync(outLib)) {
      throw new Error(
        '编译没产出任何产物: ' +
          (e && e.stdout ? e.stdout.toString().slice(0, 300) : String(e)),
      );
    }
  }
  return out;
}

/**
 * 把 @/ 与 next/* 映射到编译产物的 require 器
 *
 * ⚠⚠ 必须**从原始 resolver 重建**, 不能在已打补丁的版本上再叠一层 ——
 *   否则第二次调用时 '@/lib/plans' 会被先前的补丁解析到**主编译产物**
 *   (而不是变异副本) → 反证读到没变异的模块, 判据当然报不了红。
 */
const ORIG_RESOLVE = Module._resolveFilename;
function makeRequire(outDir) {
  const stub = (name) => path.join(__dirname, name);
  Module._resolveFilename = function (request, ...args) {
    if (request === 'next/link') return stub('stub-next-link.cjs');
    if (request === 'next/navigation') return stub('stub-next-navigation.cjs');
    if (request === 'next-auth/react') return stub('stub-next-auth-react.cjs');
    if (request.startsWith('@/')) {
      return ORIG_RESOLVE.call(this, path.join(outDir, 'src', request.slice(2)), ...args);
    }
    return ORIG_RESOLVE.call(this, request, ...args);
  };
  return (rel) => require(path.join(outDir, 'src', rel));
}

// ============================================================
// 3. 载入真实模块
// ============================================================
console.log('▶ 2 载入: 编译并 require 真实模块');

let PLANS = null;
let FEATURES = null;
let PricingPage = null;
let mainOut = null;
try {
  mainOut = compileIgnoreTypeErrors(ROOT, 'out');
  const req = makeRequire(mainOut);
  PLANS = req('lib/plans.js');
  FEATURES = req('lib/pricing-features.js');
  PricingPage = req('app/(marketing)/pricing/page.js').default;
  ok('编译并载入整个 src');
} catch (e) {
  bad('编译/载入失败', (e && e.message ? e.message : String(e)).slice(0, 500));
}

if (!PLANS) {
  restoreEnv();
  rmrf(WORK);
  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${passed} / 失败 ${failed}`);
  console.log('════════════════════════════════');
  process.exit(1);
}

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

// ============================================================
// 4. 判定函数(纯函数: 数据进、错误列表出)
// ============================================================

/**
 * 判据 1: 档位矩阵 == 拍板表
 */
function judgeSpec(plans) {
  const errs = [];
  for (const code of PLAN_CODES) {
    const p = plans.getPlan(code);
    const s = SPEC[code];
    if (p.amountCents !== s.amountCents) {
      errs.push(`${code} 价格 ${p.amountCents} 分 ≠ 拍板值 ${s.amountCents} 分`);
    }
    if (p.durationDays !== s.durationDays) {
      errs.push(`${code} 周期 ${p.durationDays} 天 ≠ 拍板值 ${s.durationDays} 天`);
    }
    if (JSON.stringify(p.access) !== JSON.stringify(s.access)) {
      errs.push(`${code} 开放范围 ${JSON.stringify(p.access)} ≠ 拍板值 ${JSON.stringify(s.access)}`);
    }
    for (const f of FLAG_FEATURES) {
      if (!!p[f] !== !!s[f]) errs.push(`${code} 的 ${f} = ${p[f]}, 拍板值是 ${s[f]}`);
    }
  }
  // 档位数量: 多一档少一档都要报(静默加档 = 静默加价)
  const all = plans.listPlans().map((p) => p.code);
  if (all.length !== PLAN_CODES.length) {
    errs.push(`档位数量是 ${all.length}(${all.join(',')}), 拍板是 ${PLAN_CODES.length} 档`);
  }
  for (const code of all) {
    if (!SPEC[code]) errs.push(`出现了拍板表里没有的档位 ${code}`);
  }
  // 纯函数自洽: planAllowsAccess 必须与 access 清单一致, 且对未知 slug 返回 false
  for (const code of PLAN_CODES) {
    const p = plans.getPlan(code);
    for (const slug of ACCESS_SLUGS) {
      const viaFn = plans.planAllowsAccess(p, slug);
      const viaList = p.access.includes(slug);
      if (viaFn !== viaList) {
        errs.push(`planAllowsAccess(${code}, ${slug}) 与 access 清单不一致`);
      }
    }
    if (plans.planAllowsAccess(p, 'not-a-real-slug') !== false) {
      errs.push('planAllowsAccess 对未知 slug 没有返回 false');
    }
  }
  return errs;
}

/** 从渲染产物里解析出对照表的每一行 */
function extractRows(html) {
  const rows = [];
  const re = /<tr\b([^>]*)>([\s\S]*?)<\/tr>/g;
  let m;
  while ((m = re.exec(html))) {
    rows.push({ openAttrs: attrsOf(m[1]), body: m[2] });
  }
  return rows;
}
function extractCells(bodyHtml) {
  const cells = [];
  const re = /<td\b([^>]*)>/g;
  let m;
  while ((m = re.exec(bodyHtml))) {
    cells.push({ attrs: attrsOf(m[1]) });
  }
  return cells;
}
function attrsOf(attrText) {
  const attrs = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(attrText))) attrs[m[1]] = m[2];
  return attrs;
}

/** 某一格「应该」是什么状态 */
function expectedState(plans, planCode, feature) {
  const p = plans.getPlan(planCode);
  if (ACCESS_SLUGS.includes(feature)) {
    return plans.planAllowsAccess(p, feature) ? 'on' : 'off';
  }
  if (FLAG_FEATURES.includes(feature)) return p[feature] ? 'on' : 'off';
  return null;
}

/**
 * 判据 2: 定价页**真渲染**出来的对照表 == 实际权限
 *
 * ⚠ 判据落在渲染产物(HTML)上, 不是源码字符串 ——
 *   页面写 `test={() => true}` 与写 `test={bySlug('tax')}`, 只有渲染出来才分得清。
 */
function judgeRenderedTable(plans, html) {
  const errs = [];
  const rows = extractRows(html).filter((r) => r.openAttrs['data-feature']);
  if (!rows.length) {
    errs.push('定价页渲染产物里找不到任何带 data-feature 的对照行');
    return errs;
  }
  const seenFeatures = new Set();
  for (const row of rows) {
    const feature = row.openAttrs['data-feature'];
    seenFeatures.add(feature);
    if (expectedState(plans, 'TRIAL', feature) === null) {
      errs.push(`对照行出现了未知的 data-feature=${feature}`);
      continue;
    }
    const cells = extractCells(row.body).filter((c) => c.attrs['data-plan']);
    const planCodesInRow = cells.map((c) => c.attrs['data-plan']);
    for (const code of PLAN_CODES) {
      if (!planCodesInRow.includes(code)) {
        errs.push(`对照行 ${feature} 少了 ${code} 这一列`);
      }
    }
    for (const cell of cells) {
      const planCode = cell.attrs['data-plan'];
      const state = cell.attrs['data-state'];
      if (!state) {
        errs.push(`对照行 ${feature} 的 ${planCode} 格没有 data-state`);
        continue;
      }
      const expect = expectedState(plans, planCode, feature);
      if (expect === null) {
        errs.push(`未知的对照行 ${feature}`);
        continue;
      }
      if (state !== expect) {
        errs.push(
          `档位 ${planCode} 的「${feature}」页面上印的是 ${state}, 实际权限是 ${expect}`,
        );
      }
    }
  }
  // 必须覆盖全部能力行 —— 删掉一行不等于「没问题」, 等于把判据变空
  for (const f of REQUIRED_FEATURES) {
    if (!seenFeatures.has(f)) errs.push(`定价页对照表少了「${f}」这一行`);
  }
  return errs;
}

/**
 * 判据 3: 权益清单 ⊆ 该档 access
 *
 * ⚠ 两层: ① 手写文案里承诺的能力不许超出 access; ② 页面上确实印着这些文案。
 */
function judgeFeatureClaims(plans, featuresFn, html) {
  const errs = [];
  for (const code of PLAN_CODES) {
    const list = featuresFn(code);
    if (!Array.isArray(list) || !list.length) {
      errs.push(`档位 ${code} 的权益清单是空的`);
      continue;
    }
    const plan = plans.getPlan(code);
    for (const s of list) {
      for (const rule of CLAIM_RULES) {
        if (!rule.re.test(s)) continue;
        if (rule.requires) {
          for (const slug of rule.requires) {
            if (!plans.planAllowsAccess(plan, slug)) {
              errs.push(`档位 ${code} 的权益清单写了「${s}」, 但该档并不开放 ${slug}`);
            }
          }
        } else if (rule.flag) {
          if (!plan[rule.flag]) {
            errs.push(`档位 ${code} 的权益清单写了「${s}」, 但该档的 ${rule.flag} 是关的`);
          }
        }
      }
      // 页面上必须真的印着这行(否则清单和页面又分叉了)
      if (html && !html.includes(s)) {
        errs.push(`档位 ${code} 的权益「${s}」在定价页渲染产物里找不到`);
      }
    }
  }
  return errs;
}

/**
 * 判据 4: 付费门归位(白名单登记制)
 *
 * ⚠ 为什么要白名单: checkPaidAccess(user.id) 不传 slug 时 = 「有订阅即可」,
 *   对**通用** AI 能力(问答/解读/摘要)是对的, 但对模块型功能就是漏网。
 *   不传 slug 的地方必须**逐个登记**, 多一个少一个都要报红。
 */
function judgeGateWhitelist(root) {
  const errs = [];
  const apiDir = path.join(root, 'src', 'app', 'api');
  const files = [];
  (function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === 'route.ts') files.push(p);
    }
  })(apiDir);

  const noSlug = [];
  const withSlug = new Map();
  for (const abs of files) {
    const rel = path.relative(root, abs).split(path.sep).join('/');
    const src = readSrc(rel, root);
    const re = /checkPaidAccess\(\s*user\.id\s*([^)]*)\)/g;
    let m;
    while ((m = re.exec(src))) {
      const rest = m[1].trim();
      if (rest.startsWith(',')) {
        const sm = /['"]([A-Za-z_]+)['"]/.exec(rest);
        if (!sm) {
          errs.push(`${rel} 的 checkPaidAccess 传了非字面量参数: ${rest}`);
          continue;
        }
        const slug = sm[1];
        if (!ACCESS_SLUGS.includes(slug)) {
          errs.push(`${rel} 传的 slug "${slug}" 不在 access 清单里(合法值: ${ACCESS_SLUGS.join('/')})`);
        }
        withSlug.set(rel, slug);
      } else {
        noSlug.push(rel);
      }
    }
  }
  // 不传 slug 的必须**恰好**是这三条
  for (const f of EXPECTED_NO_SLUG) {
    if (!noSlug.includes(f)) errs.push(`${f} 应该不传 slug(通用 AI 能力), 但它现在传了或不走付费门`);
  }
  for (const f of noSlug) {
    if (!EXPECTED_NO_SLUG.includes(f)) {
      errs.push(`${f} 没有传 slug —— 模块型功能必须按档位判定(白名单里没有它)`);
    }
  }
  // 要素式诉状三条必须传 'legal'
  for (const f of LEGAL_ROUTES) {
    if (!withSlug.has(f)) {
      errs.push(`${f} 没有按档位判定(必须传 'legal')`);
    } else if (withSlug.get(f) !== 'legal') {
      errs.push(`${f} 传的是 '${withSlug.get(f)}', 应该是 'legal'`);
    }
  }
  return errs;
}

/**
 * 判据 5: 部署口径与 plans.ts 同价
 *
 * ⚠ .env.example / lighthouse.sh / VERCEL_DEPLOY.md 三处都写着价格,
 *   改价漏一处 = 部署到别的机器上是另一个价。
 */
function judgeDeployPrices(plans, root) {
  const errs = [];
  const want = {
    TRIAL_DAYS: String(plans.getPlan('TRIAL').durationDays),
    PRICE_TRIAL_99_CNY: String(plans.getPlan('TRIAL_99').amountCents),
    PRICE_ANNUAL_3000_CNY: String(plans.getPlan('ANNUAL_3000').amountCents),
    PRICE_ANNUAL_5000_CNY: String(plans.getPlan('ANNUAL_5000').amountCents),
  };
  const KV_FILES = ['.env.example', 'deploy/lighthouse.sh'];
  for (const f of KV_FILES) {
    const src = readSrc(f, root);
    if (!src) {
      errs.push(`找不到 ${f}`);
      continue;
    }
    for (const [key, val] of Object.entries(want)) {
      const m = new RegExp('^\\s*' + key + '\\s*=\\s*(\\S+)\\s*$', 'm').exec(src);
      if (!m) errs.push(`${f} 里没有 ${key}`);
      else if (m[1] !== val) errs.push(`${f} 的 ${key} = ${m[1]}, 应为 ${val}`);
    }
  }
  // VERCEL_DEPLOY.md 是表格形式
  const md = readSrc('docs/VERCEL_DEPLOY.md', root);
  if (!md) {
    errs.push('找不到 docs/VERCEL_DEPLOY.md');
  } else {
    for (const [key, val] of Object.entries(want)) {
      const re = new RegExp('`?' + key + '`?\\s*\\|\\s*`?([0-9]+)`?');
      const m = re.exec(md);
      if (!m) errs.push(`docs/VERCEL_DEPLOY.md 里没有 ${key}`);
      else if (m[1] !== val) errs.push(`docs/VERCEL_DEPLOY.md 的 ${key} = ${m[1]}, 应为 ${val}`);
    }
  }
  return errs;
}

// ============================================================
// 5. 跑真实仓库
// ============================================================
console.log('');
console.log('▶ 3 判据 1: 档位矩阵 == 拍板表(真跑 plans.ts)');
{
  const errs = judgeSpec(PLANS);
  errs.length ? bad('档位矩阵', errs.join('; ')) : ok('档位矩阵', '4 档的价格/周期/开放范围/差异开关都对');
}

console.log('');
console.log('▶ 4 判据 2/3: 定价页渲染产物(真跑定价页, 对着 HTML 判)');
const PRICING_HTML = renderToStaticMarkup(PricingPage({}));
{
  const e2 = judgeRenderedTable(PLANS, PRICING_HTML);
  e2.length ? bad('对照表勾叉 == 实际权限(渲染产物)', e2.join('; ')) : ok('对照表勾叉 == 实际权限(渲染产物)');

  const e3 = judgeFeatureClaims(PLANS, FEATURES.planFeatures, PRICING_HTML);
  e3.length ? bad('权益清单 ⊆ 该档 access', e3.join('; ')) : ok('权益清单 ⊆ 该档 access');
}

console.log('');
console.log('▶ 5 判据 4: 付费门归位(白名单登记制)');
{
  const e4 = judgeGateWhitelist(ROOT);
  e4.length ? bad('付费门归位', e4.join('; ')) : ok('付费门归位', `不传 slug 的恰好是 ${EXPECTED_NO_SLUG.length} 条通用 AI 路由`);
}

console.log('');
console.log('▶ 6 判据 5: 部署口径与 plans.ts 同价');
{
  const e5 = judgeDeployPrices(PLANS, ROOT);
  e5.length ? bad('部署口径', e5.join('; ')) : ok('部署口径', '三处部署文档与 plans.ts 同价');
}

// ============================================================
// 6. 反证组 —— 每一类问题都必须「改坏就报红」
// ============================================================
console.log('');
console.log('▶ 7 反证组(改坏 → 必须报红)');

/**
 * 把某个源文件改坏, 重新编译, 重新判定
 *
 * ⚠ 必须**重新编译并真跑** —— 只改文件再静态看是不算数的。
 * ⚠ 编译失败**不算**反证成立(那只证明「变异把代码改坏了」)。
 * ⚠ 每次反证用**不同的 tag** —— require 有模块缓存, 同名会拿到旧的, 反证变假全绿。
 */
function counterExample(label, relPath, mutate, runJudge, opts) {
  const options = opts || {};
  const stageDir = path.join(WORK, 'ce-' + label.replace(/[^\w-]/g, '_'));
  rmrf(stageDir);
  const stageRoot = stageDir;
  const stageSrc = path.join(stageRoot, 'src');
  fs.cpSync(path.join(ROOT, 'src'), stageSrc, { recursive: true });
  const CONTENT = path.join(ROOT, 'content');
  if (fs.existsSync(CONTENT)) {
    fs.cpSync(CONTENT, path.join(stageRoot, 'content'), { recursive: true });
  }
  // 需要在仓库根改的文件(比如 .env.example)
  if (options.rootFiles) {
    for (const rf of options.rootFiles) {
      fs.mkdirSync(path.dirname(path.join(stageRoot, rf)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, rf), path.join(stageRoot, rf));
    }
  }

  const target = path.join(stageRoot, relPath);
  const before = fs.readFileSync(target, 'utf8');
  const after = mutate(before);
  if (after === before) {
    bad('反证「' + label + '」无效: 变异没生效(源码与预期不符, 守卫可能已失效)');
    return;
  }
  fs.writeFileSync(target, after, 'utf8');

  let compileFailed = false;
  let detail = '';
  let caught = false;
  try {
    const ceOut = compileIgnoreTypeErrors(stageRoot, 'ceout-' + label.replace(/[^\w-]/g, '_'));
    const ceReq = makeRequire(ceOut);
    const cePlans = ceReq('lib/plans.js');
    const ceFeatures = ceReq('lib/pricing-features.js');
    const cePricing = ceReq('app/(marketing)/pricing/page.js').default;
    const ceHtml = renderToStaticMarkup(cePricing({}));
    const errs = runJudge({ plans: cePlans, features: ceFeatures, html: ceHtml, root: stageRoot });
    caught = errs.length > 0;
    detail = errs[0] || '';
  } catch (e) {
    compileFailed = true;
    detail = '编译/运行失败: ' + (e && e.message ? e.message : String(e)).slice(0, 300);
  }
  if (compileFailed) {
    bad('反证「' + label + '」无效: 变异副本编译失败(不是判据报红)', detail);
    return;
  }
  if (caught) ok('反证「' + label + '」被抓住(判据真的报红)', detail);
  else bad('反证「' + label + '」**没被抓住** —— 守卫是恒绿的, 等于没有守卫', detail);
}

// ---- M1: 改坏某档的开放范围 → 判据 1 必须红 ----
counterExample(
  'TRIAL_99 偷开 finance',
  'src/lib/plans.ts',
  (s) =>
    s.replace(
      "    access: ['labour', 'contract', 'tax'],",
      "    access: ['labour', 'contract', 'tax', 'finance'],",
    ),
  ({ plans }) => judgeSpec(plans),
);

// ---- M2: 定价页某一行写死恒真 → 判据 2 必须红 ----
counterExample(
  '定价页税务行写死打勾',
  'src/app/(marketing)/pricing/page.tsx',
  (s) => s.replace("                  test={bySlug('tax')}", '                  test={() => true}'),
  ({ plans, html }) => judgeRenderedTable(plans, html),
);

// ---- M3: 给试用档的权益清单加上「要素式诉状」→ 判据 3 必须红 ----
counterExample(
  '试用档权益清单越权',
  'src/lib/pricing-features.ts',
  (s) =>
    s.replace(
      "    case 'TRIAL':\n      return [\n        '劳动用工合规审核清单',",
      "    case 'TRIAL':\n      return [\n        '要素式诉状',\n        '劳动用工合规审核清单',",
    ),
  ({ plans, features, html }) => judgeFeatureClaims(plans, features.planFeatures, html),
);

// ---- M4: 要素式诉状路由去掉 slug → 判据 4 必须红 ----
counterExample(
  'legal 路由去掉 slug',
  'src/app/api/legal/generate/route.ts',
  (s) => s.replace("checkPaidAccess(user.id, 'legal')", 'checkPaidAccess(user.id)'),
  ({ root }) => judgeGateWhitelist(root),
);

// ---- M5: 部署文档价格与代码对不上 → 判据 5 必须红 ----
counterExample(
  '部署文档价格漂移',
  '.env.example',
  (s) => s.replace('PRICE_ANNUAL_3000_CNY=298000', 'PRICE_ANNUAL_3000_CNY=300000'),
  ({ plans, root }) => judgeDeployPrices(plans, root),
  { rootFiles: ['.env.example', 'deploy/lighthouse.sh', 'docs/VERCEL_DEPLOY.md'] },
);

// ============================================================
// 7. 汇总
// ============================================================
restoreEnv();
rmrf(WORK);
console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
if (failures.length) {
  console.log('  失败项:');
  failures.forEach((f) => console.log('   - ' + f));
}
console.log('════════════════════════════════');
process.exit(failed === 0 ? 0 : 1);
