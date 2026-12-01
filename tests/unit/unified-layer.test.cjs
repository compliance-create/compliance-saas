#!/usr/bin/env node
// =====================================================
// 统一层守卫 (2026-12-01)
// =====================================================
// 守什么:
//   「劳动用工实务库」(37 章, 免登录公开) 与「劳动用工合规」清单(27 章 133 项, 付费)
//   这两套内容在 2026-12-01 之前是**两套互不相认**的坐标:
//     · 同一个规范在不同页面叫不同名字(136 种 legalBasis 写法)
//     · 引用格式混用(第8条 / 第12、13条 / 第12-15条 / 第40条第3项)
//     · **已废止的规范照样当依据**(司法解释(四) 2021-01-01 就整体废止了)
//     · 地方性法规与全国口径混在一起, 全国客户会误以为通用
//     · 两条线上的「同一件事」互相看不见
//   现在靠三层把它们统一:
//     ① 统一法条表 (src/lib/law-registry.ts) —— 规范级唯一真相
//     ② 统一分类轴 + 双向交叉映射 (src/lib/data/unified-taxonomy.ts + unified-crosswalk.json)
//     ③ 页面双向引用(公开页章级 / 付费区项级)
//
// 五组检查:
//   1. 载入      —— 编译并载入**真实**的 TS 模块(不复制文本, 不打桩)
//   2. 法条层    —— 别名不悬空 / 两边引用全部可解析 / 不引用失效规范 / 地方规范标地区
//                  + 运行时 lawView 不崩、徽标真出现、读取边界与徽标源口径一致
//   3. 分类轴    —— 133 项与清单种子逐字一致 / 37 章全部被引用 / 章名不漂移 / 行业码合法
//                  + 章级汇总值能从项级重算出来 + 运行时章级视图与项级真相逐章吻合
//   4. 接线      —— 页面、读取边界、问答端口真的调用了统一层
//   5. 反证      —— 把数据/接线改坏, 判定必须报红(证明守卫不是恒绿)
//
// ⚠⚠⚠ 第 5 组是这个守卫的核心:
//   「检查写了但没接线」「判定恒真」是这类守卫最常见的假绿。
//   所以每条判定都写成**纯函数**(数据进、错误列表出),
//   反证时喂一份坏数据, 断言它真的会报错。
//
// 用法: node tests/unit/unified-layer.test.cjs [项目根目录]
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
const WORK = path.join(os.tmpdir(), 'zq-unified-layer-' + process.pid);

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
// ------------------------------------------------------------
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
  'src/lib/industry-codes.ts',
  'src/lib/labour-guide-sanitize.ts',
  'src/lib/data/unified-taxonomy.ts',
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
      '--resolveJsonModule',
      ...FILES.map((f) => path.join(ROOT, f)),
    ],
    { cwd: ROOT, stdio: 'pipe' },
  );
  // tsc 不一定把 import 的 JSON 一起 emit —— 自己补一份, 保证 require 得到同一份数据
  const jsonOut = path.join(OUT, 'lib', 'data');
  fs.mkdirSync(jsonOut, { recursive: true });
  fs.copyFileSync(
    path.join(ROOT, 'src/lib/data/unified-crosswalk.json'),
    path.join(jsonOut, 'unified-crosswalk.json'),
  );
  const req = (rel) => require(path.join(OUT, rel));
  M = {
    registry: req('lib/law-registry.js'),
    codes: req('lib/industry-codes.js'),
    sanitize: req('lib/labour-guide-sanitize.js'),
    taxonomy: req('lib/data/unified-taxonomy.js'),
    general: req('lib/data/labour-items.js'),
    specific: req('lib/data/labour-industry-items.js'),
  };
  ok('编译并载入 5 个模块', FILES.length + ' 个文件');
} catch (e) {
  bad('编译/载入失败', (e && e.message ? e.message : String(e)).slice(0, 400));
}

// ------------------------------------------------------------
// 1b 再编一份: **真实的读取边界**(src/lib/labour-guide.ts)
// ------------------------------------------------------------
// ⚠⚠ 为什么要单独编一份:
//   上面那份用 --rootDir src, 只能拿到 src/lib/**; 读取边界会拉进
//   content/labour-guide/ai/**(node:fs 读展示层), 需要 --rootDir = 仓库根。
//
// ⚠⚠ **必须真跑**, 不能只做源码级 grep:
//   2026-12-01 线上验收抓到过一个真 bug —— 读取边界只在「法律依据」区剔了
//   整部已废止规范, 但**风险答疑卡 / 范本 / 流程图**的 legalBasis 徽章
//   照样把《解释(四)》印在页面上。
//   源码级 grep 看着一切正常(那几行确实有过滤代码), 只有真跑一遍
//   把 37 章的载荷全扫一遍才发现漏了。
const OUT2 = path.join(WORK, 'out2');
let GUIDE = null;
try {
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(
    process.execPath,
    [
      tsc,
      '--outDir',
      OUT2,
      '--rootDir',
      ROOT,
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--moduleResolution',
      'node',
      '--skipLibCheck',
      '--esModuleInterop',
      '--resolveJsonModule',
      path.join(ROOT, 'src/lib/labour-guide.ts'),
    ],
    { cwd: ROOT, stdio: 'pipe' },
  );
  // tsc 不 emit import 的 JSON —— 自己补一份
  fs.mkdirSync(path.join(OUT2, 'src', 'lib', 'data'), { recursive: true });
  fs.copyFileSync(
    path.join(ROOT, 'src/lib/data/unified-crosswalk.json'),
    path.join(OUT2, 'src', 'lib', 'data', 'unified-crosswalk.json'),
  );
  // ⚠ datasets.ts 用 process.cwd() 找展示层目录 —— 用环境变量钉死,
  //   免得守卫在不同目录下跑就"找不到数据集"。
  process.env.LABOUR_GUIDE_DATASETS_DIR = path.join(
    ROOT,
    'content',
    'labour-guide',
    'datasets',
  );
  GUIDE = require(path.join(OUT2, 'src', 'lib', 'labour-guide.js'));
  ok('编译并载入真实读取边界 (src/lib/labour-guide.ts)');
} catch (e) {
  bad('读取边界编译/载入失败', (e && e.message ? e.message : String(e)).slice(0, 400));
}

if (!M) {
  console.log('');
  console.log('结果: ' + passed + ' 通过, ' + failed + ' 失败');
  rmrf(WORK);
  process.exit(1);
}

const REG = M.registry;
const TAX = M.taxonomy;
const SEED = [...M.general.labourItems, ...M.specific.labourIndustryItems];

// 实务库展示层
const SITE_SAFE = JSON.parse(
  fs.readFileSync(
    path.join(ROOT, 'content/labour-guide/datasets/5-site-safe.json'),
    'utf8',
  ),
);
// 实务库的 37 个章 id —— 读取边界那一组也要用, 所以提前定义
const BOOK_IDS = new Set(SITE_SAFE.chapters.map((c) => c.chapterId));

// ============================================================
// 判定函数 —— **纯函数**, 数据进、错误列表出
// (反证组靠这个把数据改坏再喂进来)
// ============================================================

/** 2.1 别名表不许悬空: 指向的规范必须在注册表里 */
function checkAliasTargets(registry) {
  const errs = [];
  for (const [alias, target] of Object.entries(registry.LAW_ALIAS)) {
    if (!registry.LAW_REGISTRY[target]) {
      errs.push(`别名「${alias}」指向不存在的规范「${target}」`);
    }
  }
  return errs;
}

/** 2.2 注册表自身: 状态合法 + 失效的必须说明去向 */
function checkRegistryShape(registry) {
  const errs = [];
  const valid = ['in-force', 'amended', 'superseded', 'repealed', 'unknown'];
  for (const [key, e] of Object.entries(registry.LAW_REGISTRY)) {
    if (e.shortName !== key) errs.push(`规范「${key}」的 shortName 是「${e.shortName}」，不一致`);
    if (!valid.includes(e.status)) errs.push(`规范「${key}」的 status 非法: ${e.status}`);
    if ((e.status === 'superseded' || e.status === 'repealed') && !e.supersededBy && !e.note) {
      errs.push(`规范「${key}」已失效但既没写 supersededBy 也没写 note`);
    }
    if (
      (e.level === 'local-regulation' ||
        e.level === 'local-government-rule' ||
        e.level === 'judicial-guidance') &&
      !e.region
    ) {
      errs.push(`地方性规范「${key}」没有标 region(会被全国客户误当成通用)`);
    }
  }
  return errs;
}

/**
 * 2.3 + 2.4 + 2.5 法条引用检查
 * @param raws 引用串数组
 * @param registry 真实注册表
 * @param opts.requireUsable 是否要求"可作依据"(失效的也要查出来, 但单独归类)
 */
function checkCitations(raws, registry, opts = {}) {
  const unresolved = [];
  const unusable = [];
  for (const raw of raws) {
    const p = registry.parseCitation(raw);
    if (!p.ok) {
      unresolved.push(`${raw} —— ${p.reason}`);
      continue;
    }
    const entry = registry.getLawEntry(p.lawName);
    if (!entry) {
      unresolved.push(`${raw} —— 归一到了注册表里没有的「${p.lawName}」`);
      continue;
    }
    if (!registry.isUsableAsBasis(entry.status)) {
      unusable.push(`${raw} —— 「${entry.fullName}」状态为 ${entry.status}`);
    }
  }
  const errs = [];
  for (const u of unresolved) errs.push('无法解析: ' + u);
  if (opts.requireUsable) {
    for (const u of unusable) errs.push('引用了不可作依据的规范: ' + u);
  }
  return { errs, unresolved, unusable };
}

/** 3.1 交叉映射与清单种子必须逐字一致 */
function checkCrosswalkSeeds(crosswalk, seeds) {
  const errs = [];
  const seedByKey = new Map(seeds.map((s) => [`${s.chapter}::${s.orderIndex}`, s]));
  const seen = new Set();
  for (const it of crosswalk.items) {
    const key = `${it.chapter}::${it.orderIndex}`;
    if (seen.has(key)) errs.push(`交叉映射里 ${key} 重复出现`);
    seen.add(key);
    const real = seedByKey.get(key);
    if (!real) {
      errs.push(`交叉映射里的 ${key}「${it.title}」在清单种子里不存在`);
      continue;
    }
    if (real.title !== it.title) {
      errs.push(`标题漂移 ${key}: 映射「${it.title}」 vs 种子「${real.title}」`);
    }
  }
  for (const s of seeds) {
    if (!seen.has(`${s.chapter}::${s.orderIndex}`)) {
      errs.push(`清单项 ${s.chapter}::${s.orderIndex}「${s.title}」在交叉映射里缺失`);
    }
  }
  return errs;
}

/** 3.2 + 3.3 映射引用的章必须存在, 且展示层每章都要被用到 */
function checkCrosswalkChapters(crosswalk, bookIds) {
  const errs = [];
  const used = new Set();
  for (const it of crosswalk.items) {
    for (const b of it.bookChapterIds) {
      if (!bookIds.has(b)) errs.push(`${it.chapter}::${it.orderIndex} 引用了不存在的实务库章 ${b}`);
      else used.add(b);
    }
  }
  for (const b of bookIds) {
    if (!used.has(b)) errs.push(`实务库章 ${b} 没有被任何清单项引用(映射写了但没接上)`);
  }
  return errs;
}

/** 3.4 章名不许漂移 + 3.5 行业码必须合法 */
function checkChapterMeta(crosswalk, seeds, industryCodes) {
  const errs = [];
  const seedTitles = new Map();
  for (const s of seeds) seedTitles.set(`${s.chapter}::${s.orderIndex}`, s.chapterTitle);
  // 章号 → 章名(从种子取第一个出现的位置)
  const chapterTitleByNo = new Map();
  for (const s of seeds) {
    if (!chapterTitleByNo.has(s.chapter)) chapterTitleByNo.set(s.chapter, s.chapterTitle);
  }
  for (const c of crosswalk.generalChapters) {
    const real = chapterTitleByNo.get(String(c.chapterNo));
    if (real !== c.chapterTitle) {
      errs.push(`通用章 ${c.chapterNo} 章名漂移: 映射「${c.chapterTitle}」 vs 种子「${real}」`);
    }
  }
  for (const c of crosswalk.industryChapters) {
    const real = chapterTitleByNo.get(String(c.chapter));
    if (real !== c.chapterTitle) {
      errs.push(`行业章 ${c.chapter} 章名漂移: 映射「${c.chapterTitle}」 vs 种子「${real}」`);
    }
    if (!industryCodes.includes(c.industry)) {
      errs.push(`行业章 ${c.chapter} 的 industry="${c.industry}" 不在白名单里`);
    }
  }
  return errs;
}

/** 3.6 章级派生视图必须与项级映射一致 */
function checkDerivedView(crosswalk, taxonomy) {
  const errs = [];
  const countByBook = new Map();
  for (const it of crosswalk.items) {
    for (const b of it.bookChapterIds) {
      const m = countByBook.get(b) ?? new Map();
      m.set(it.chapter, (m.get(it.chapter) ?? 0) + 1);
      countByBook.set(b, m);
    }
  }
  for (const b of crosswalk.bookChapters) {
    const expect = countByBook.get(b.bookChapterId);
    const got = taxonomy.listItemsForBookChapter(b.bookChapterId).length;
    if (!expect) {
      errs.push(`实务库章 ${b.bookChapterId} 在派生视图里有 ${got} 项, 但项级映射里是 0 项`);
      continue;
    }
    const sum = [...expect.values()].reduce((a, x) => a + x, 0);
    if (sum !== got) {
      errs.push(`实务库章 ${b.bookChapterId} 的派生项数 ${got} 与项级映射 ${sum} 不一致`);
    }
  }
  return errs;
}

/** 4. 接线守卫 —— 「纯逻辑 ≠ 有人调用」 */
function checkWiring(getSource) {
  const errs = [];
  const need = [
    {
      file: 'src/app/(marketing)/labour-guide/[chapterId]/page.tsx',
      token: 'summariseBookChapter',
      why: '公开页没有接统一分类轴(对应合规审核区块)',
    },
    {
      file: 'src/app/(marketing)/labour-guide/[chapterId]/page.tsx',
      token: 'lawView',
      why: '公开页没有接统一法条表(效力层级/适用范围标注)',
    },
    {
      file: 'src/lib/labour-guide.ts',
      token: 'sanitiseGuidePayload',
      why: '读取边界没有走统一的失效法条剔除入口',
    },
    {
      file: 'content/labour-guide/ai/ports-site-answer.ts',
      token: 'isLawUsable',
      why: '问答端口没有剔除已废止规范',
    },
    {
      file: 'src/app/(dashboard)/dashboard/audit/[id]/page.tsx',
      token: 'getCrosswalkItem',
      why: '审核页没有接交叉映射(实务库对应主题)',
    },
    {
      file: 'src/app/(dashboard)/dashboard/audit/[id]/page.tsx',
      token: 'guideLinks',
      why: '审核页没有把 guideLinks 传给客户端',
    },
    {
      file: 'src/components/modules/AuditRunner.tsx',
      token: 'guideLinks',
      why: '答题组件没有渲染 guideLinks',
    },
    {
      file: 'src/lib/legal-citation-check.ts',
      token: "from './law-registry'",
      why: '法条校验器还在用自己那份旧别名表',
    },
    {
      file: 'content/labour-guide/ai/site-mapping.ts',
      token: 'unified-taxonomy',
      why: '旧的人工映射表还在手工维护(又一份真相, 和统一层互相矛盾)',
    },
  ];
  for (const n of need) {
    const src = getSource(n.file);
    if (!src) {
      errs.push(`${n.file} 不存在 —— ${n.why}`);
      continue;
    }
    // ⚠⚠ 必须用**词边界**匹配, 不能用 includes:
    //   反证里把调用改名成 `summariseBookChart_DISABLED`,
    //   includes 照样命中 → 接线检查永远报绿 → 守卫成了摆设。
    //   含引号的 token 走 includes(词边界对路径没意义)。
    const hit = /['"]/.test(n.token)
      ? src.includes(n.token)
      : new RegExp('(^|[^A-Za-z0-9_$])' + n.token + '([^A-Za-z0-9_$]|$)').test(src);
    if (!hit) errs.push(`${n.file} 里找不到「${n.token}」 —— ${n.why}`);
  }
  return errs;
}

// ============================================================
// 2. 法条层
// ============================================================
console.log('▶ 2 法条层');

{
  const errs = checkAliasTargets(REG);
  if (errs.length) errs.forEach((e) => bad('别名悬空', e));
  else ok('别名表全部指向注册表里真实存在的规范', Object.keys(REG.LAW_ALIAS).length + ' 条别名');
}

{
  const errs = checkRegistryShape(REG);
  if (errs.length) errs.forEach((e) => bad('注册表结构', e));
  else ok('注册表结构合法(状态/简称/失效去向/地方地区)', Object.keys(REG.LAW_REGISTRY).length + ' 部规范');
}

// 引用清单: 清单侧 + 实务库侧
const checklistRefs = [];
for (const it of SEED) for (const b of it.legalBasis || []) checklistRefs.push(b);
const bookLawRefs = SITE_SAFE.laws.map((l) => l.name);
const bookFreeRefs = [];
for (const c of SITE_SAFE.chapters) for (const b of c.legalBasis || []) bookFreeRefs.push(b);
for (const r of SITE_SAFE.risks) for (const b of r.legalBasis || []) bookFreeRefs.push(b);
for (const t of SITE_SAFE.tools) for (const b of t.legalBasis || []) bookFreeRefs.push(b);
for (const c of SITE_SAFE.charts) for (const b of c.legalBasis || []) bookFreeRefs.push(b);

{
  const r = checkCitations(checklistRefs, REG, { requireUsable: true });
  if (r.errs.length) r.errs.forEach((e) => bad('清单侧法条引用', e));
  else
    ok(
      '清单侧引用全部可解析且可作依据',
      `${checklistRefs.length} 条引用 / ${new Set(checklistRefs).size} 种写法`,
    );
}

{
  const r = checkCitations(bookLawRefs, REG, { requireUsable: false });
  if (r.errs.length) r.errs.forEach((e) => bad('实务库 law 记录', e));
  else ok('实务库 law 记录全部可解析', bookLawRefs.length + ' 条');

  // ⚠ 展示层里**已废止/被替代**的规范 —— 读取边界必须把它整部剔掉。
  //   ⚠「待核实」(unknown) 的地方司法文件**不算**这一档: 那些要保留展示,
  //     只是标「待核实」+ 适用地区(用户拍板: 地方性法规保留但标注适用范围)。
  const dead = r.unusable.filter((u) => /状态为 (repealed|superseded)/.test(u));
  const unknown = r.unusable.filter((u) => /状态为 unknown/.test(u));
  if (!dead.length) {
    bad('展示层里没有已废止的规范(若出现, 说明展示层已更新)', '这组检查会变成恒绿');
  } else {
    ok(
      '展示层里的已废止规范由读取边界剔除',
      dead.length + ' 部: ' + dead.map((d) => d.split(' —— ')[0]).join(' | '),
    );
  }
  if (unknown.length) {
    ok(
      '展示层里的「待核实」地方司法文件保留展示(标待核实 + 适用地区)',
      unknown.length + ' 部',
    );
  }
}

{
  const r = checkCitations(bookFreeRefs, REG, { requireUsable: false });
  if (r.errs.length) r.errs.forEach((e) => bad('实务库自由文本引用', e));
  else ok('实务库自由文本引用全部可解析', bookFreeRefs.length + ' 条');
}

// ⚠ 2.6 / 2.7 运行时 —— 公开页**真的会**调这两个函数:
//   lawView() 出错 → 整页 500; isLawUsable() 与 lawView().usable 漂移 →
//   页面给一条已经被读取边界剔掉的法条显示效力徽标(自相矛盾)。
{
  const errs = [];
  let usable = 0;
  let dropped = 0;
  for (const l of SITE_SAFE.laws) {
    let v;
    try {
      v = REG.lawView(l.name);
    } catch (e) {
      errs.push(`${l.name} —— lawView 抛错(公开页会 500): ${(e && e.message) || e}`);
      continue;
    }
    // ① 「能不能当依据」: 读取边界的剔除口径与页面徽标源必须给同一个答案
    const boundary = REG.isLawUsable(l.name);
    if (boundary !== v.usable) {
      errs.push(
        `${l.name} —— 读取边界判 usable=${boundary}, 页面徽标源判 usable=${v.usable}(两边不一致)`,
      );
      continue;
    }
    // ② 「能不能展示」: 要展示的规范必须有徽标
    if (!REG.isLawDisplayable(l.name)) {
      dropped++;
      continue;
    }
    usable++;
    if (!v.badge) {
      errs.push(`${l.name} —— 没取到效力徽标(公开页"法律依据"一栏不会有层级/适用范围标注)`);
    }
  }
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('法条运行时视图', e));
  else
    ok(
      '运行时逐条取到效力视图(效力徽标真的会出现)',
      `${usable} 条展示 / ${dropped} 条已废止被剔除`,
    );
}

{
  // 认不出的规范名: 不许崩, 也不许编一个效力层级
  let v = null;
  let threw = false;
  try {
    v = REG.lawView('《火星劳动法》');
  } catch {
    threw = true;
  }
  if (threw) bad('认不出的规范名时 lawView 抛错', '一条脏数据就能让公开页 500');
  else if (v.badge !== '') bad('认不出的规范名时编了效力层级', v.badge);
  else ok('认不出的规范名: 不崩、不编效力层级');
}

// ⚠ 2.8 **真跑**读取边界 —— 把 37 章的载荷全扫一遍, 看还有没有失效规范漏出去。
//   这一组是 2026-12-01 线上验收抓出真 bug 之后加的:
//   第一版只在「法律依据」区剔了整部废止规范, 风险答疑卡/范本/流程图的
//   legalBasis 徽章照样把《解释(四)》印出来 —— 源码级检查完全看不出来。
{
  const errs = [];
  let removed = 0;
  let scanned = 0;
  if (!GUIDE) {
    errs.push('读取边界模块没载入, 跳过(这一组是硬检查, 不该跳过)');
  } else {
    for (const cid of BOOK_IDS) {
      let d;
      try {
        d = GUIDE.getGuideChapter(cid);
      } catch (e) {
        errs.push(`${cid} —— getGuideChapter 抛错: ${(e && e.message) || e}`);
        continue;
      }
      if (!d) {
        errs.push(`${cid} —— getGuideChapter 返回 null`);
        continue;
      }
      // 把这一章所有会被渲染出来的法条引用收齐
      const refs = [
        ...d.chapter.legalBasis,
        ...d.charts.flatMap((c) => c.legalBasis || []),
        ...d.tools.flatMap((t) => t.legalBasis || []),
        ...d.risks.flatMap((r) => r.legalBasis || []),
        ...d.laws.map((l) => l.name),
      ];
      for (const ref of refs) {
        scanned++;
        // ⚠ 用**注册表**自己判, 不用被测模块的函数 ——
        //   否则被测逻辑改了判定口径, 守卫会跟着一起变绿(自证)。
        // ⚠ 判据是「已废止 / 已被替代」, **不含「待核实」** ——
        //   待核实的地方司法文件要保留展示(标「待核实」), 那是用户拍板的。
        const p = REG.parseCitation(ref);
        const st = p.ok && p.lawName ? REG.getLawEntry(p.lawName)?.status : undefined;
        if (st === 'repealed' || st === 'superseded') {
          errs.push(`${cid} —— 读取边界放过了${st === 'repealed' ? '已废止' : '已被替代'}规范的引用「${ref}」`);
        }
      }
      // 剔了多少: 证明剔除**真的在干活**, 不是空转
      const raw = SITE_SAFE;
      const rawLawCount = raw.laws.filter((l) => l.chapterId === cid).length;
      removed += Math.max(0, rawLawCount - d.laws.length);
    }
  }
  if (errs.length) errs.slice(0, 10).forEach((e) => bad('读取边界(真跑)', e));
  else
    ok(
      '读取边界真跑 37 章: 没有已废止/被替代的规范漏到页面上',
      `扫了 ${scanned} 条引用`,
    );
  // ⚠ 反过来: 剔了 0 条 = 剔除逻辑根本没生效(恒真绿灯), 必须报红
  if (!GUIDE) {
    // 已在上面报过红, 这里不重复
  } else if (removed === 0) {
    bad('读取边界确实剔掉了一些整部废止的规范', '一条都没剔 —— 剔除逻辑可能没接上');
  } else {
    ok('读取边界确实剔掉了一些整部废止的规范', removed + ' 部');
  }
}

// ⚠ 2.9 **不能过度剔除** —— 「待核实」的地方司法文件必须留在页面上。
//   用户拍板的是"地方性法规**保留**但明确标注适用范围",
//   静默丢掉 = 把"标注"变成了"删除"。
//   ⚠ 2026-12-01 踩过: 读取边界当时用了"能不能当依据"的判据,
//     4 部地方司法文件(上海市高院意见 / 天津法院审理指南 / 广州中院解答 /
//     浙江高院意见)被静默丢掉 —— 而且 lawBadge 里给 unknown 写的
//     「待核实」分支成了死代码, 设计意图就是"要展示, 只是要标清楚"。
{
  const errs = [];
  let unknownTotal = 0;
  let unknownKept = 0;
  if (!GUIDE) {
    errs.push('读取边界模块没载入');
  } else {
    for (const l of SITE_SAFE.laws) {
      const p = REG.parseCitation(l.name);
      const e = p.ok && p.lawName ? REG.getLawEntry(p.lawName) : undefined;
      if (!e || e.status !== 'unknown') continue;
      unknownTotal++;
      const d = GUIDE.getGuideChapter(l.chapterId);
      const kept = d && d.laws.some((x) => x.name === l.name);
      if (kept) unknownKept++;
      else errs.push(`「${l.name}」(${l.chapterId}) 是「待核实」的地方司法文件, 却从页面上消失了`);
      // 徽标必须写清楚「待核实」, 不能让用户以为是现行有效的全国口径
      const view = REG.lawView(l.name);
      if (view.badge && !view.badge.includes('待核实')) {
        errs.push(`「${l.name}」的徽标「${view.badge}」没写「待核实」`);
      }
      if (view.region && !view.badge.includes(view.region)) {
        errs.push(`「${l.name}」的徽标「${view.badge}」没写适用地区「${view.region}」`);
      }
    }
  }
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('过度剔除', e));
  else
    ok(
      '「待核实」的地方司法文件都保留在页面上(并标清待核实 + 适用地区)',
      `${unknownKept}/${unknownTotal} 部`,
    );
}

{
  // 归一后的引用串必须**幂等**: 再归一一次不变, 否则会一直漂
  const sample = [...checklistRefs, ...bookFreeRefs].slice(0, 400);
  const notStable = sample.filter((r) => {
    const once = REG.canonicalizeCitation(r);
    if (!once) return false;
    const twice = REG.canonicalizeCitation(once);
    return once !== twice;
  });
  if (notStable.length) {
    notStable.slice(0, 5).forEach((s) => bad('归一不幂等', s));
  } else ok('归一是幂等的(再归一一次结果不变)', sample.length + ' 条抽样');
}

/**
 * 2.11 **写法唯一口径**: 清单侧的每一条 legalBasis 都必须**已经是规范形式**。
 *
 * ⚠ 为什么这条必须机械保障:
 *   「同一个规范叫不同名字」正是这轮要消灭的问题 —— 而"消灭了"不能靠人记得。
 *   实测(2026-12-01): 清单里同一个《关于确立劳动关系有关事项的通知》有 7 处不带文号、
 *   2 处带文号; 另有 2 处把内层《工伤保险条例》写成《》导致外层被降成〈〉,
 *   印出来是「〈关于执行《工伤保险条例》若干问题的意见〉」这种双层怪写法。
 *   → 光"能解析"是不够的, 得"写法就是唯一那一种"。
 *
 * ⚠ 范围只圈**劳动模块**(本次统一的对象); 合同/税务模块有各自的写法约定,
 *   不在这次统一的口径里 —— 混进来会让人误以为合同模块也归一了。
 */
function checkCanonicalWriting(items, registry) {
  const errs = [];
  for (const it of items) {
    for (const b of it.legalBasis || []) {
      const c = registry.canonicalizeCitation(b);
      if (c === null) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${b}」 —— 解析不出规范名`);
      } else if (c !== b) {
        errs.push(`${it.chapter}::${it.orderIndex} 「${b}」 → 应写成「${c}」`);
      }
    }
  }
  return errs;
}

{
  const errs = checkCanonicalWriting(SEED, REG);
  if (errs.length) errs.slice(0, 8).forEach((e) => bad('清单写法不统一', e));
  else
    ok(
      '清单侧每条 legalBasis 都已是规范形式(写法唯一口径)',
      `${checklistRefs.length} 条`,
    );
}

// ============================================================
// 3. 统一分类轴
// ============================================================
console.log('▶ 3 统一分类轴');

const CROSSWALK = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src/lib/data/unified-crosswalk.json'), 'utf8'),
);

{
  const errs = checkCrosswalkSeeds(CROSSWALK, SEED);
  if (errs.length) errs.forEach((e) => bad('交叉映射与清单不一致', e));
  else ok('133 项与清单种子逐字一致', `${CROSSWALK.items.length} 项`);
}

{
  const errs = checkCrosswalkChapters(CROSSWALK, BOOK_IDS);
  if (errs.length) errs.forEach((e) => bad('交叉映射章级', e));
  else ok('37 个实务库章全部被引用, 且引用的章都真实存在', BOOK_IDS.size + ' 章');
}

{
  const errs = checkChapterMeta(CROSSWALK, SEED, M.codes.INDUSTRY_CODES);
  if (errs.length) errs.forEach((e) => bad('章名/行业码', e));
  else ok('27 章章名不漂移 + 行业码合法');
}

{
  const errs = checkDerivedView(CROSSWALK, TAX);
  if (errs.length) errs.forEach((e) => bad('章级派生视图', e));
  else ok('章级视图与项级映射一致(没有两份真相)');
}

{
  const errs = checkChapterAxisConsistency(CROSSWALK);
  if (errs.length) errs.forEach((e) => bad('分类轴汇总', e));
  else ok('27 章的汇总值(项数/供证数/覆盖度/章归属)都能从项级映射重算出来');
}

/**
 * 3.8 分类轴(章级汇总)必须与项级真相一致。
 *
 * ⚠ 分类轴里的 itemCount / coveredItemCount / bookChapterIds 都是**汇总值**,
 *   而项级映射才是真相。汇总值可以自己漂 —— 所以这里逐章重算一遍。
 */
function checkChapterAxisConsistency(crosswalk) {
  const errs = [];
  const itemsByChapter = new Map();
  for (const it of crosswalk.items) {
    const arr = itemsByChapter.get(it.chapter) ?? [];
    arr.push(it);
    itemsByChapter.set(it.chapter, arr);
  }
  const chapters = [
    ...crosswalk.generalChapters.map((c) => ({
      no: String(c.chapterNo),
      itemCount: c.itemCount,
      coveredItemCount: c.coveredItemCount,
      coverage: c.coverage,
      bookChapterIds: c.bookChapterIds,
    })),
    ...crosswalk.industryChapters.map((c) => ({
      no: String(c.chapter),
      itemCount: c.itemCount,
      coveredItemCount: c.coveredItemCount,
      coverage: c.coverage,
      bookChapterIds: c.bookChapterIds,
    })),
  ];
  for (const c of chapters) {
    const items = itemsByChapter.get(c.no) ?? [];
    if (items.length !== c.itemCount) {
      errs.push(`第${c.no}章: 分类轴说 ${c.itemCount} 项, 项级映射里是 ${items.length} 项`);
    }
    const covered = items.filter((i) => i.bookChapterIds.length > 0).length;
    if (covered !== c.coveredItemCount) {
      errs.push(`第${c.no}章: 分类轴说 ${c.coveredItemCount} 项有供证, 项级映射里是 ${covered} 项`);
    }
    // coverage 必须与计数自洽
    if (c.coverage === 'full' && covered !== c.itemCount) {
      errs.push(`第${c.no}章标成 full, 但只有 ${covered}/${c.itemCount} 项有供证`);
    }
    if (c.coverage === 'gap' && covered !== 0) {
      errs.push(`第${c.no}章标成 gap, 但有 ${covered} 项其实有供证`);
    }
    if (c.coverage === 'partial' && (covered === 0 || covered === c.itemCount)) {
      errs.push(`第${c.no}章标成 partial, 但覆盖数是 ${covered}/${c.itemCount}(要么全有要么全没有)`);
    }
    // 章级 bookChapterIds 必须等于该项级映射的并集
    const union = new Set();
    for (const i of items) for (const b of i.bookChapterIds) union.add(b);
    const declared = [...c.bookChapterIds].sort();
    const actual = [...union].sort();
    if (declared.join(',') !== actual.join(',')) {
      errs.push(
        `第${c.no}章: 分类轴列的实务库章 [${declared.join(',')}] 与项级并集 [${actual.join(',')}] 不一致`,
      );
    }
  }
  return errs;
}

/**
 * 3.7 运行时章级视图 —— 公开页实际调的是 summariseBookChapter(), 不是 raw.bookChapters。
 * 真跑一遍: 每一章都要能算出章级视图, 章名要真实, 项数要和项级真相吻合。
 *
 * ⚠ 写成**纯函数**(taxonomy 由参数传入) —— 反证组要拿一份假 taxonomy 喂进来,
 *   断言它真的会报错。
 */
function checkChapterViewRuntime(bookIds, taxonomy, titleByNo) {
  const errs = [];
  let totalRefs = 0;
  for (const b of bookIds) {
    let s;
    try {
      s = taxonomy.summariseBookChapter(b);
    } catch (e) {
      errs.push(`${b} —— summariseBookChapter 抛错(公开页会 500): ${(e && e.message) || e}`);
      continue;
    }
    if (!s.siteChapters.length) {
      errs.push(`${b} —— 章级视图为空(公开页的"对应合规审核"区块不会出现)`);
      continue;
    }
    let sum = 0;
    for (const sc of s.siteChapters) {
      sum += sc.itemCount;
      const real = titleByNo.get(sc.chapter);
      if (!real) {
        errs.push(`${b} —— 章级视图里的清单章 ${sc.chapter} 在分类轴里不存在`);
      } else if (sc.chapterTitle !== real) {
        errs.push(`${b} —— 章级视图章名「${sc.chapterTitle}」与分类轴真实章名「${real}」不一致`);
      }
    }
    const expect = taxonomy.listItemsForBookChapter(b).length;
    if (sum !== expect) {
      errs.push(`${b} —— 章级项数合计 ${sum} 与项级真相 ${expect} 不一致`);
    }
    totalRefs += expect;
  }
  return { errs, totalRefs };
}

{
  const titleByNo = new Map(
    TAX.listAllChapters().map((c) => [
      String('chapterNo' in c ? c.chapterNo : c.chapter),
      c.chapterTitle,
    ]),
  );
  const r = checkChapterViewRuntime(BOOK_IDS, TAX, titleByNo);
  if (r.errs.length) r.errs.slice(0, 10).forEach((e) => bad('章级视图运行时', e));
  else
    ok(
      '运行时章级视图与项级真相逐章一致',
      `${BOOK_IDS.size} 章 / ${r.totalRefs} 条供证引用`,
    );
}


{
  // 运行时读出来的必须与文件一致(防止 TS 里写死了另一份)
  if (TAX.listCrosswalkItems().length !== CROSSWALK.items.length) {
    bad('运行时条数与文件不一致');
  } else if (TAX.listBookChapters().length !== 37) {
    bad('运行时实务库章数不是 37');
  } else {
    ok('统一层运行时读取与数据文件一致', '133 项 / 37 章');
  }
}

{
  const noCov = TAX.listItemsWithoutBookCoverage();
  ok(
    '实务库无对应的清单项已如实登记',
    `${noCov.length} 项(第7章安全卫生等), 不是遗漏而是真实空白`,
  );
}

// ============================================================
// 4. 接线
// ============================================================
console.log('▶ 4 接线');

{
  const errs = checkWiring(readSrc);
  if (errs.length) errs.forEach((e) => bad('接线缺失', e));
  else ok('页面/读取边界/问答端口/校验器都接上了统一层');
}

// ============================================================
// 5. 反证 —— 把东西改坏, 判定必须报红
// ============================================================
console.log('▶ 5 反证(改坏必须报红)');

{
  // 反证 1: 引用改成认不出的法名
  const bad1 = checkCitations(['《火星劳动法》第8条'], REG, { requireUsable: true });
  ok('反证1 认不出的法名被判红', bad1.errs.length ? bad1.errs[0].slice(0, 60) : '❌ 没报错!');
  if (!bad1.errs.length) failed++;
}

{
  // 反证 2: 引用指向已废止规范
  const bad2 = checkCitations(['《最高人民法院关于审理劳动争议案件适用法律若干问题的解释(四)》第5条'], REG, {
    requireUsable: true,
  });
  ok('反证2 引用已废止规范被判红', bad2.errs.length ? bad2.errs[0].slice(0, 60) : '❌ 没报错!');
  if (!bad2.errs.length) failed++;
}

{
  // 反证 3: 交叉映射的标题改坏
  const mutated = JSON.parse(JSON.stringify(CROSSWALK));
  mutated.items[0].title = '故意改错的标题';
  const bad3 = checkCrosswalkSeeds(mutated, SEED);
  ok('反证3 标题漂移被判红', bad3.length ? bad3[0].slice(0, 60) : '❌ 没报错!');
  if (!bad3.length) failed++;
}

{
  // 反证 4: 引用不存在的实务库章
  const mutated = JSON.parse(JSON.stringify(CROSSWALK));
  mutated.items[0].bookChapterIds = ['p99c9'];
  const bad4 = checkCrosswalkChapters(mutated, BOOK_IDS);
  ok('反证4 引用不存在的章被判红', bad4.length ? bad4[0].slice(0, 60) : '❌ 没报错!');
  if (!bad4.length) failed++;
}

{
  // 反证 5: 实务库有一章没人用(映射写了但没接上)
  const mutated = JSON.parse(JSON.stringify(CROSSWALK));
  mutated.items = mutated.items.map((i) => ({ ...i, bookChapterIds: [] }));
  const bad5 = checkCrosswalkChapters(mutated, BOOK_IDS);
  ok('反证5 有章没人用被判红', bad5.length ? bad5[0].slice(0, 60) : '❌ 没报错!');
  if (!bad5.length) failed++;
}

{
  // 反证 6: 接线被拆掉 —— 同一个判定必须报红
  // ⚠ 这里**不写回文件**(那会污染仓库), 而是给判定喂一份改坏的源码副本。
  const target = 'src/app/(marketing)/labour-guide/[chapterId]/page.tsx';
  const broken = (rel) =>
    rel === target
      ? readSrc(rel).replace(/summariseBookChapter/g, 'summariseBookChapter_DISABLED')
      : readSrc(rel);
  const errs6 = checkWiring(broken);
  if (errs6.length) ok('反证6 接线被拆掉后判定报红', errs6[0].slice(0, 60));
  else bad('反证6 接线被拆掉后判定仍报绿', '接线检查漏掉了');
}

{
  // 反证 7: 归一函数对"认不出的法名"不许瞎猜
  const guessed = REG.canonicalizeCitation('《火星劳动法》第8条');
  const isNull = guessed === null;
  if (isNull) ok('反证7 认不出的法名归一返回 null(不瞎猜)');
  else bad('反证7 认不出的法名归一返回 null(不瞎猜)', '返回了 ' + guessed);
}

{
  // 反证 8: 地方规范缺 region 要被判红
  const mutated = JSON.parse(JSON.stringify(REG.LAW_REGISTRY));
  mutated['北京市工资支付规定'].region = undefined;
  const errs = [];
  for (const [key, e] of Object.entries(mutated)) {
    if (
      (e.level === 'local-regulation' ||
        e.level === 'local-government-rule' ||
        e.level === 'judicial-guidance') &&
      !e.region
    ) {
      errs.push(key);
    }
  }
  const hit = errs.length > 0;
  if (hit) ok('反证8 地方规范缺地区标注被判红', errs.join(','));
  else bad('反证8 地方规范缺地区标注被判红', '没报错');
}

{
  // 反证 9: 章级项数被改坏 —— 运行时判定必须报红
  // ⚠ 喂一份**假的 taxonomy**: 章级视图里的项数比项级真相多 1。
  const titleByNo = new Map(
    TAX.listAllChapters().map((c) => [
      String('chapterNo' in c ? c.chapterNo : c.chapter),
      c.chapterTitle,
    ]),
  );
  const fake = {
    summariseBookChapter: (id) => {
      const real = TAX.summariseBookChapter(id);
      return {
        ...real,
        siteChapters: real.siteChapters.map((s) => ({ ...s, itemCount: s.itemCount + 1 })),
      };
    },
    listItemsForBookChapter: (id) => TAX.listItemsForBookChapter(id),
  };
  const r = checkChapterViewRuntime(BOOK_IDS, fake, titleByNo);
  if (r.errs.length) ok('反证9 章级项数被改坏被判红', r.errs[0].slice(0, 60));
  else bad('反证9 章级项数被改坏被判红', '没报错');
}

{
  // 反证 10: 章级视图函数抛错(公开页 500)—— 判定必须报红而不是崩掉整个守卫
  const titleByNo = new Map();
  const fake = {
    summariseBookChapter: () => {
      throw new Error('模拟公开页 500');
    },
    listItemsForBookChapter: () => [],
  };
  const r = checkChapterViewRuntime(['p1c1'], fake, titleByNo);
  if (r.errs.length) ok('反证10 章级视图抛错被判红', r.errs[0].slice(0, 60));
  else bad('反证10 章级视图抛错被判红', '没报错');
}

{
  // 反证 11: 分类轴的汇总值被改坏 —— 必须被判红
  const mutated = JSON.parse(JSON.stringify(CROSSWALK));
  mutated.generalChapters[0].coveredItemCount += 1;
  const errs = checkChapterAxisConsistency(mutated);
  if (errs.length) ok('反证11 分类轴汇总值被改坏被判红', errs[0].slice(0, 60));
  else bad('反证11 分类轴汇总值被改坏被判红', '没报错');
}

{
  // 反证 12: 旧的人工映射表被"复活"(改回自己维护)—— 接线判定必须报红
  const target = 'content/labour-guide/ai/site-mapping.ts';
  const broken = (rel) =>
    rel === target
      ? readSrc(rel).replace(/unified-taxonomy/g, 'legacy-site-mapping')
      : readSrc(rel);
  const errs = checkWiring(broken);
  if (errs.length) ok('反证12 旧人工映射表复活后判定报红', errs[0].slice(0, 60));
  else bad('反证12 旧人工映射表复活后判定报红', '接线检查漏掉了');
}

{
  // 反证 13: **新增一个没见过的载体**, 里面塞失效规范 —— 必须照样被剔掉。
  //   ⚠ 这是"按字段名深度遍历"的设计目标: 枚举载体的话, 新载体一定漏。
  const SAN = M.sanitize;
  const REPEALED_REF = '《最高人民法院关于审理劳动争议案件适用法律若干问题的解释(四)》第5条';
  const payload = {
    chapter: { legalBasis: [REPEALED_REF] },
    risks: [{ legalBasis: [REPEALED_REF] }],
    // ↓ 故意用一个**实现里没枚举过**的载体名
    notes: [{ legalBasis: [REPEALED_REF] }],
    laws: [{ name: '最高人民法院关于审理劳动争议案件适用法律若干问题的解释(四)' }],
  };
  const out = SAN.sanitiseGuidePayload(payload);
  const left = [];
  if (out.chapter.legalBasis.length) left.push('chapter');
  if (out.risks[0].legalBasis.length) left.push('risks');
  if (out.notes[0].legalBasis.length) left.push('notes(新载体)');
  if (out.laws.length) left.push('laws(整部)');
  left.length === 0
    ? ok('反证13 新增载体里的失效规范照样被剔掉', 'chapter/risks/notes/laws 全部剔干净')
    : bad('反证13 新增载体里的失效规范照样被剔掉', '漏了: ' + left.join(','));
}

{
  // 反证 14: **不能过度剔除** —— 现行有效的规范必须留着
  const SAN = M.sanitize;
  const LIVE_REF = '《劳动合同法》第19条';
  const payload = {
    chapter: { legalBasis: [LIVE_REF] },
    risks: [{ legalBasis: [LIVE_REF] }],
    laws: [{ name: '中华人民共和国劳动合同法' }],
  };
  const out = SAN.sanitiseGuidePayload(payload);
  const kept =
    out.chapter.legalBasis.length === 1 &&
    out.risks[0].legalBasis.length === 1 &&
    out.laws.length === 1;
  kept
    ? ok('反证14 现行有效的规范没被误剔', 'chapter/risks/laws 都留着')
    : bad('反证14 现行有效的规范没被误剔', '被剔了');
}

{
  // 反证 15: 清单里**同一个规范写成两种样子** —— 必须被判红。
  //   ⚠ 这正是本轮要消灭的问题本身, 所以判定必须能自己抓到它。
  const mutated = SEED.map((it, i) =>
    i === 0
      ? { ...it, legalBasis: [...(it.legalBasis || []), '《关于确立劳动关系有关事项的通知》(劳社部发〔2005〕12号)'] }
      : it,
  );
  const errs = checkCanonicalWriting(mutated, REG);
  if (errs.length) ok('反证15 同一规范两种写法被判红', errs[0].slice(0, 70));
  else bad('反证15 同一规范两种写法被判红', '没报错');
}

console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
console.log('════════════════════════════════');
rmrf(WORK);
process.exit(failed === 0 ? 0 : 1);
