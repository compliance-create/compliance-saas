#!/usr/bin/env node
// =====================================================
// 定价口径守卫 (2026-12-01)
// =====================================================
// 守什么:
//   定价页和产品宣传里有三处「对外承诺」与「实际实现」对不上, 而**没有任何守卫**
//   发现过 —— 因为文案和实现在两个地方, 从没被放在一起比过:
//
//   ① AI 配额: 卡片写「全模块无限次审核」, 实际 AI 功能按**账号按日限点**
//      (ai-quota-limits.ts: TRIAL 20 / TRIAL_99 60 / ANNUAL_3000 200 /
//      ANNUAL_5000 500, 合同审阅一次扣 3 点)。「无限次」是虚假承诺。
//   ② 文书起草: 定价表把「要素式诉状 + 文书起草」捆在一起对所有档位打勾, 但
//      要素式诉状**已上线**、文书起草**没上线**(占位页写着「即将上线」;
//      /dashboard/legal 里那张卡片还链向一个不读 preset 参数的死链)。
//   ③ 科目字典条数: 文案写「60 余项」, 实测 58 项。
//
// 怎么守:
//   把「扣配额用的数字」和「印给用户看的数字」放进**同一个事实源**
//   (src/lib/ai-quota-limits.ts), 再把各档位权益清单抽成纯模块
//   (src/lib/pricing-features.ts) —— 守卫就能**编译后真跑**, 直接检查
//   「每个档位实际印出去的那几行字」, 而不是去 grep 源码字符串。
//
// 判定全部写成**纯函数**(数据进、错误列表出), 反证时喂坏数据断言真会报错。
//
// 用法: node tests/unit/pricing-consistency.test.cjs [项目根目录]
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
const WORK = path.join(os.tmpdir(), 'zq-pricing-' + process.pid);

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
// 1. 编译 + 载入真实模块
// ============================================================
console.log('▶ 1 载入: 编译真实的 TS 模块并 require');

const MODULES = [
  'src/lib/plans.ts',
  'src/lib/ai-quota-limits.ts',
  'src/lib/pricing-features.ts',
  'src/lib/finance/accounts.ts',
  'src/lib/finance/industry.ts',
];

/**
 * 编译一组 TS 文件并返回 require 器
 * @param files 相对 rootDir 的文件路径
 * @param rootDir 源码根(真实仓库是 src/, 变异副本是临时目录)
 * @param tag 输出目录名
 */
function compileModules(files, rootDir, tag) {
  const out = path.join(WORK, tag, 'out');
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(
    process.execPath,
    [
      tsc,
      '--outDir', out,
      '--rootDir', rootDir,
      '--module', 'commonjs',
      '--target', 'es2020',
      '--moduleResolution', 'node',
      '--skipLibCheck',
      '--esModuleInterop',
      '--resolveJsonModule',
      ...files.map((f) => path.join(rootDir, f)),
    ],
    { cwd: ROOT, stdio: 'pipe' },
  );
  return (rel) => require(path.join(out, rel));
}

let M = null;
try {
  const req = compileModules(
    MODULES.map((f) => path.relative(path.join(ROOT, 'src'), path.join(ROOT, f))),
    path.join(ROOT, 'src'),
    'out',
  );
  M = {
    limits: req('lib/ai-quota-limits.js'),
    features: req('lib/pricing-features.js'),
    accounts: req('lib/finance/accounts.js'),
    industry: req('lib/finance/industry.js'),
  };
  ok('编译并载入 4 个模块', MODULES.length + ' 个文件');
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

const LIMITS = M.limits.AI_DAILY_QUOTA;
const WEIGHTS = M.limits.AI_QUOTA_WEIGHTS;
const PLAN_CODES = ['TRIAL', 'TRIAL_99', 'ANNUAL_3000', 'ANNUAL_5000'];

// ============================================================
// 2. 判定函数(纯函数: 数据进、错误列表出)
// ============================================================

/**
 * 2.1 事实源本身必须完整: 四档套餐都有配额, 且都是正整数
 */
function checkLimitsTable(limits) {
  const errs = [];
  for (const c of PLAN_CODES) {
    const v = limits && limits[c];
    if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) {
      errs.push(`套餐 ${c} 的日配额不是正整数: ${JSON.stringify(v)}`);
    }
  }
  for (const k of Object.keys(limits || {})) {
    if (!PLAN_CODES.includes(k)) errs.push(`事实源里有多余的套餐键: ${k}`);
  }
  return errs;
}

/**
 * 2.2 权重表必须完整(每种 AI 功能的扣点数)
 */
function checkWeightsTable(weights) {
  const errs = [];
  const need = [
    'chat',
    'interpret',
    'report-summary',
    'labour-guide-answer',
    'legal-generate',
    'contract-review',
    'case-analysis',
  ];
  for (const k of need) {
    const v = weights && weights[k];
    if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) {
      errs.push(`权重 ${k} 不是正整数: ${JSON.stringify(v)}`);
    }
  }
  return errs;
}

/**
 * 2.3 扣配额的实现必须用共享事实源, 且**不得**再留一张自己的表
 *     (留了就会分叉 —— 这正是 2026-12-01 那次的病根)
 */
function checkQuotaImplementation(src) {
  const errs = [];
  if (!/from\s+['"][^'"]*ai-quota-limits['"]/.test(src)) {
    errs.push('ai-quota.ts 没有从 ai-quota-limits 取配额(共享事实源被绕开了)');
  }
  if (!/AI_DAILY_QUOTA/.test(src)) {
    errs.push('ai-quota.ts 全文没有出现 AI_DAILY_QUOTA —— 实现可能已经和事实源脱钩');
  }
  // 本地表长什么样: 任何 `const X: Record<..., number> = {` 的字面量表
  // (类型参数写什么都一样, 以前只认 Record<PlanCode, number> 漏过变异)
  const localTable = /const\s+[A-Za-z_$][\w$]*\s*:\s*Record\s*<[^>]*number\s*>\s*=\s*\{/.test(src);
  if (localTable) {
    errs.push('ai-quota.ts 又出现了一张本地的「套餐→配额」表 —— 与事实源分叉, 拒绝');
  }
  // 套餐档位 + 数字直接写在一起(哪怕换了变量名、换了类型参数)
  // ⚠ 长键必须写在前面: TRIAL_99 里含 TRIAL, 用 (?<![\w]) 防��把 TRIAL_99 误当成 TRIAL
  const inlinePair = /(?<![\w])(?:TRIAL_99|ANNUAL_3000|ANNUAL_5000|TRIAL)\s*:\s*\d+/.test(src);
  if (inlinePair) {
    errs.push('ai-quota.ts 里出现了「套餐: 数字」的写法 —— 配额数字必须只存在于事实源');
  }
  return errs;
}

/**
 * 2.4 每个 API 路由实际扣的点数, 必须等于权重表里的值
 *     (源��检查: 路由要连数据库, 跑不起来; 但「扣多少」是字面量, 足够精确)
 */
const ROUTE_WEIGHTS = [
  { key: 'chat', file: 'src/app/api/ai/chat/route.ts' },
  { key: 'interpret', file: 'src/app/api/ai/interpret/route.ts' },
  { key: 'report-summary', file: 'src/app/api/ai/report-summary/route.ts' },
  { key: 'labour-guide-answer', file: 'src/app/api/labour-guide/answer/route.ts' },
  { key: 'legal-generate', file: 'src/app/api/legal/generate/route.ts' },
  // 2026-12-04(第二十七版): 上传已有诉状 → 抽要素
  { key: 'legal-import', file: 'src/app/api/legal/yaosu/import/route.ts' },
  { key: 'contract-review', file: 'src/app/api/ai/contract-review/route.ts' },
  { key: 'contract-review-file', file: 'src/app/api/ai/contract-review/file/route.ts' },
  { key: 'case-analysis', file: 'src/app/api/legal/case-analysis/route.ts' },
];

function checkRouteWeights(weights, readFile) {
  const errs = [];
  for (const r of ROUTE_WEIGHTS) {
    const src = readFile(r.file);
    if (!src) {
      errs.push(`找不到路由文件 ${r.file}`);
      continue;
    }
    const m = src.match(/consumeAiQuota\(\s*user\.id\s*,\s*(\d+)\s*\)/);
    if (!m) {
      errs.push(`${r.file} 里没有找到 consumeAiQuota(user.id, N) 的字面量权重`);
      continue;
    }
    const actual = Number(m[1]);
    // contract-review-file 与 contract-review 同一个功能键
    const key = r.key === 'contract-review-file' ? 'contract-review' : r.key;
    const expect = weights[key];
    if (actual !== expect) {
      errs.push(
        `${r.file} 实际扣 ${actual} 点, 权重表里 ${key} 是 ${expect} 点 —— 宣传口径会对不上`,
      );
    }
  }
  return errs;
}

/**
 * 2.5 各档位**真正印出去的权益清单**(真跑出来的字符串)
 *     · 必须写明该档位的真实配额
 *     · 不得出现「无限次」这种和实现冲突的说法
 *     · 未上线的功能不得写成权益
 */
function checkFeatures(featuresFn, limits, draftLive) {
  const errs = [];
  for (const code of PLAN_CODES) {
    let list;
    try {
      list = featuresFn(code);
    } catch (e) {
      errs.push(`档位 ${code} 取权益清单时抛错: ${e && e.message}`);
      continue;
    }
    if (!Array.isArray(list) || !list.length) {
      errs.push(`档位 ${code} 的权益清单是空的`);
      continue;
    }
    const want = `AI 每日 ${limits[code]} 点额度`;
    if (!list.includes(want)) {
      errs.push(`档位 ${code} 的权益清单里没有「${want}」(实际: ${JSON.stringify(list)})`);
    }
    if (list.some((s) => /无限次/.test(s))) {
      errs.push(`档位 ${code} 的权益清单里出现「无限次」—— AI 按日限点, 这是虚假承诺`);
    }
    if (!draftLive && list.some((s) => s.includes('文书起草'))) {
      errs.push(`档位 ${code} 承诺了「文书起草」, 但该功能还是占位页(即将上线)`);
    }
  }
  return errs;
}

/**
 * 2.6 定价页源码:
 *     · 必须用共享的 planFeatures (不能自己再抄一份清单)
 *     · 不得出现「无限次」
 *     · 「文书起草」那一行必须标 'soon'(未上线), 不能打勾
 */
function checkPricingPage(src) {
  const errs = [];
  if (!/planFeatures/.test(src)) {
    errs.push('定价页没有用 pricing-features.planFeatures —— 权益清单又变成两份了');
  }
  if (/无限次/.test(src)) {
    errs.push('定价页里出现「无限次」—— AI 按日限点, 不得这么承诺');
  }
  // 配额数字不许写死
  if (/AI 每日\s*\d/.test(src)) {
    errs.push('定价页里写死了配额数字 —— 必须从 AI_DAILY_QUOTA 取');
  }
  // 文书起草那一行
  const i = src.indexOf('label="文书起草');
  if (i < 0) {
    errs.push('定价页里找不到「文书起草」这一行');
  } else {
    const seg = src.slice(i, i + 260);
    if (!/'soon'/.test(seg)) {
      errs.push('定价页的「文书起草」行没有标「即将上线」—— 未上线的功能不许打勾');
    }
  }
  return errs;
}

/**
 * 2.7 科目字典条数: 文案里的数字必须等于字典真实条数(真跑)
 */
function checkAccountCount(industryMod, accountsLen) {
  const errs = [];
  const rows = (industryMod && industryMod.LAYER_REPLACEMENT) || [];
  const row = rows.find((r) => /科目字典/.test(String(r.platform || '')));
  if (!row) {
    errs.push('LAYER_REPLACEMENT 里找不到提到「科目字典」的那一行');
    return errs;
  }
  const m = String(row.platform).match(/科目字典\s*(\d+)\s*项/);
  if (!m) {
    errs.push(`「科目字典」那一行没写条数: ${row.platform}`);
    return errs;
  }
  if (Number(m[1]) !== accountsLen) {
    errs.push(`文案说 ${m[1]} 项, 科目字典实际 ${accountsLen} 项 —— 数字对不上`);
  }
  return errs;
}

/** 2.8 文案里的条数不得写死成手写数字(必须从字典推导) */
function checkIndustrySource(src) {
  const errs = [];
  if (/科目字典\s*\d+\s*项/.test(src)) {
    errs.push('industry.ts 里写死了科目条数 —— 必须用 FINANCE_ACCOUNTS.length 推导');
  }
  if (!/FINANCE_ACCOUNTS\.length/.test(src)) {
    errs.push('industry.ts 没有从科目字典推导条数');
  }
  return errs;
}

// ============================================================
// 3. 跑真实仓库
// ============================================================
console.log('');
console.log('▶ 2 检查真实仓库');

// 3.1 文书起草是否已上线: 以占位页的「即将上线」标记为准
const draftSrc = readSrc('src/app/(dashboard)/dashboard/legal/draft/page.tsx');
const draftLive = !/即将上线/.test(draftSrc);

console.log('▶ 3 检查: 事实源与扣减实现');
{
  const e1 = checkLimitsTable(LIMITS);
  e1.length ? bad('日配额表完整', e1.join('; ')) : ok('日配额表完整', PLAN_CODES.map((c) => `${c}=${LIMITS[c]}`).join(' '));

  const e2 = checkWeightsTable(WEIGHTS);
  e2.length ? bad('权重表完整', e2.join('; ')) : ok('权重表完整', Object.entries(WEIGHTS).map(([k, v]) => `${k}=${v}`).join(' '));

  const e3 = checkQuotaImplementation(readSrc('src/lib/ai-quota.ts'));
  e3.length ? bad('扣配额实现用共享事实源', e3.join('; ')) : ok('扣配额实现用共享事实源');

  const e4 = checkRouteWeights(WEIGHTS, (f) => readSrc(f));
  e4.length ? bad('各 API 实际扣的点数 == 权重表', e4.join('; ')) : ok('各 API 实际扣的点数 == 权重表', ROUTE_WEIGHTS.length + ' 个路由');
}

console.log('▶ 4 检查: 定价页与权益清单');
{
  const e5 = checkFeatures(M.features.planFeatures, LIMITS, draftLive);
  e5.length ? bad('各档位权益清单(真跑)', e5.join('; ')) : ok('各档位权益清单(真跑)', '文书起草已上线=' + draftLive);

  const e6 = checkPricingPage(readSrc('src/app/(marketing)/pricing/page.tsx'));
  e6.length ? bad('定价页源码', e6.join('; ')) : ok('定价页源码');

  const e7 = checkAccountCount(M.industry, M.accounts.FINANCE_ACCOUNTS.length);
  e7.length ? bad('科目字典条数 == 字典实际条数(真跑)', e7.join('; ')) : ok('科目字典条数 == 字典实际条数(真跑)', M.accounts.FINANCE_ACCOUNTS.length + ' 项');

  const e8 = checkIndustrySource(readSrc('src/lib/finance/industry.ts'));
  e8.length ? bad('科目条数从字典推导', e8.join('; ')) : ok('科目条数从字典推导');
}

// ============================================================
// 4. 变异反证: 改坏 → 必须报红
// ============================================================
console.log('');
console.log('▶ 5 变异反证: 改坏必须报红');

/** 把若干源文件复制到临时目录(供变异后编译) */
function stage(tag, rels) {
  const dir = path.join(WORK, tag, 'src');
  fs.mkdirSync(dir, { recursive: true });
  for (const rel of rels) {
    fs.copyFileSync(path.join(ROOT, rel), path.join(dir, path.basename(rel)));
  }
  return dir;
}

// ---- M1: ai-quota.ts 又长出一张本地表 ----
try {
  const src = readSrc('src/lib/ai-quota.ts');
  const broken = src.replace(
    'import { AI_DAILY_QUOTA } from \'./ai-quota-limits\';',
    "import { AI_DAILY_QUOTA } from './ai-quota-limits';\nconst QUOTA_BY_PLAN: Record<string, number> = { TRIAL: 999 };",
  );
  const errs = checkQuotaImplementation(broken);
  errs.length ? ok('M1 反证: ai-quota.ts 长出本地表 → 报红', errs[0]) : bad('M1 反证: 改坏了却没报红');
} catch (e) {
  bad('M1 反证执行失败', e && e.message);
}

// ---- M2: pricing-features.ts 把配额写死成 999 ----
try {
  const dir = stage('m2', ['src/lib/pricing-features.ts', 'src/lib/plans.ts', 'src/lib/ai-quota-limits.ts']);
  const src = fs.readFileSync(path.join(dir, 'pricing-features.ts'), 'utf8');
  const broken = src.replace(
    'const quota = `AI 每日 ${AI_DAILY_QUOTA[code]} 点额度`;',
    "const quota = 'AI 每日 999 点额度';",
  );
  fs.writeFileSync(path.join(dir, 'pricing-features.ts'), broken, 'utf8');
  const req = compileModules(
    ['pricing-features.ts', 'plans.ts', 'ai-quota-limits.ts'],
    dir,
    'm2out',
  );
  const brokenMod = req('pricing-features.js');
  const errs = checkFeatures(brokenMod.planFeatures, LIMITS, draftLive);
  errs.length ? ok('M2 反证: 配额写死成 999 → 报红', errs[0]) : bad('M2 反证: 改坏了却没报红');
} catch (e) {
  bad('M2 反证执行失败', (e && e.message ? e.message : String(e)).slice(0, 300));
}

// ---- M3: 合同审阅路由把权重从 3 改成 1 ----
try {
  const src = readSrc('src/app/api/ai/contract-review/route.ts');
  const broken = src.replace('consumeAiQuota(user.id, 3)', 'consumeAiQuota(user.id, 1)');
  const errs = checkRouteWeights(WEIGHTS, (f) =>
    f === 'src/app/api/ai/contract-review/route.ts' ? broken : readSrc(f),
  );
  errs.length ? ok('M3 反证: 合同审阅权重 3→1 → 报红', errs[0]) : bad('M3 反证: 改坏了却没报红');
} catch (e) {
  bad('M3 反证执行失败', e && e.message);
}

// ---- M4: 权益清单里偷偷加回「无限次」 ----
try {
  const dir = stage('m4', ['src/lib/pricing-features.ts', 'src/lib/plans.ts', 'src/lib/ai-quota-limits.ts']);
  const src = fs.readFileSync(path.join(dir, 'pricing-features.ts'), 'utf8');
  const broken = src.replace(
    "      return [\n        '全模块审核清单',",
    "      return [\n        '全模块无限次审核',\n        '全模块审核清单',",
  );
  fs.writeFileSync(path.join(dir, 'pricing-features.ts'), broken, 'utf8');
  const req = compileModules(
    ['pricing-features.ts', 'plans.ts', 'ai-quota-limits.ts'],
    dir,
    'm4out',
  );
  const brokenMod = req('pricing-features.js');
  const errs = checkFeatures(brokenMod.planFeatures, LIMITS, draftLive);
  errs.length ? ok('M4 反证: 加回「无限次」→ 报红', errs[0]) : bad('M4 反证: 改坏了却没报红');
} catch (e) {
  bad('M4 反证执行失败', (e && e.message ? e.message : String(e)).slice(0, 300));
}

// ---- M5: industry.ts 把条数写死成 60 余项 ----
try {
  const dir = stage('m5', ['src/lib/finance/industry.ts', 'src/lib/finance/accounts.ts']);
  const src = fs.readFileSync(path.join(dir, 'industry.ts'), 'utf8');
  const broken = src.replace(
    'platform: `录入科目(科目字典 ${FINANCE_ACCOUNTS.length} 项, 按五张表分组)`,',
    "platform: '录入科目(科目字典 60 余项, 按五张表分组)',",
  );
  fs.writeFileSync(path.join(dir, 'industry.ts'), broken, 'utf8');
  const req = compileModules(['industry.ts', 'accounts.ts'], dir, 'm5out');
  const brokenMod = req('industry.js');
  const accLen = req('accounts.js').FINANCE_ACCOUNTS.length;
  const errs = checkAccountCount(brokenMod, accLen);
  errs.length ? ok('M5 反证: 条数写死成 60 余项 → 报红', errs[0]) : bad('M5 反证: 改坏了却没报红');
} catch (e) {
  bad('M5 反证执行失败', (e && e.message ? e.message : String(e)).slice(0, 300));
}

rmrf(WORK);

console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
console.log('════════════════════════════════');
process.exit(failed ? 1 : 0);
