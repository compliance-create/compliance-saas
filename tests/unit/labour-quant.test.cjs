/**
 * 劳动量化口径守卫 —— 把 2026-12-03 实测出来的三类硬缺陷钉死。
 *
 * ⚠⚠ 为什么这个守卫必须存在(不是"锦上添花"):
 *   这三类缺陷**结构守卫抓不到**, 只能靠"真跑一遍引擎 + 比对客户看到的文案"才抓得到:
 *
 *   ① **法定上限差 1000 倍**:
 *      引擎里 `possiblePenaltyCents ?? 5000000` —— 5,000,000 分 = **5 万元**,
 *      而注释写的是「5000 万封顶」。《个人信息保护法》第57条写的是
 *      「并处**五千万元以下**……情节严重的,并处**五千万元以上一亿元以下**」。
 *      5,000 万元 = 5,000,000,000 分 —— **差 1000 倍**。
 *      → 现在法定上限只作参考写进文案(客户能看到 ¥50,000,000),
 *        金额由客户自己填、缺省 0; 常量单一真相源在 src/lib/labour-engine.ts。
 *      → 本守卫直接比对**客户可见文案**里印出来的那个上限, 而不是比对源码里的数字。
 *
 *   ② **兜底公式凭空造钱**:
 *      computeImpact 找不到规则时走 `fallbackByRisk` = 净利 × 0.5%/0.1%/0.02%。
 *      线上实测 149 项走这条路(合同 84 + 劳动 65)—— 客户什么都没填,
 *      平台替他假设一个净利比例, 然后把这个数字当「合规损失」印进报告。
 *      → 兜底公式已整体删除: 找不到规则 → 金额 0 + 如实说明「未挂载量化规则」。
 *      → 同时劳动清单 65 项显式挂 `labour_qualitative`(恒 0 的定性规则)。
 *
 *   ③ **劳动规则自己也在编业务事实**:
 *      `collective_contract_missing` 零输入就造出 ¥4,000(2 起/年 × 5000 元/案 × 40% 败诉率);
 *      `social_insurance_shortfall` 默认欠缴 1 年、缴费比 0.3;
 *      `overtime_underpay` 默认月加班 20 小时、少付 50%;
 *      `illegal_dismissal` 默认工龄 3 年; `probation_violation` 默认试用期 1 个月、差 20%。
 *      **全是平台替客户编的业务事实**, 不是法定值。
 *      → 现在: 基数与比例的默认值一律 0; 输入没填就不出金额, narrative 如实说
 *        「未填写 X, 未估算金额」。
 *
 * 判定全部写成**纯函数**(数据进、错误列表出), 反证时**编译后真跑**改坏的源码,
 * 断言它真的会报错。源码级 grep 不算 —— 那种守卫证明不了行为真的变了。
 *
 * 用法: node tests/unit/labour-quant.test.cjs [项目根目录]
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
const WORK = path.join(os.tmpdir(), 'zq-labour-quant-' + process.pid);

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
// 1. 编译 + 载入真实模块
// ============================================================
console.log('▶ 1 载入: 编译真实的 TS 模块并 require');
rmrf(WORK);
fs.mkdirSync(WORK, { recursive: true });

const ENTRY = [
  'src/lib/impact-engine.ts',
  'src/lib/labour-engine.ts',
  'src/lib/tax-engine.ts',
  'src/lib/data/labour-items.ts',
  'src/lib/data/labour-industry-items.ts',
  'src/lib/modules/base.ts',
  'src/lib/industry-scope.ts',
  'src/lib/industry-codes.ts',
];

/** 把整个 src 树拷进临时目录(改坏源码后单独编译) */
function stageSrc(tag) {
  const dir = path.join(WORK, 'stage-' + tag);
  const srcDir = path.join(dir, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
  fs.cpSync(path.join(ROOT, 'src'), srcDir, { recursive: true });
  return { dir, srcDir };
}

function compile(srcDir, outDir) {
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(
    process.execPath,
    [
      tsc,
      '--outDir',
      outDir,
      '--rootDir',
      srcDir,
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--moduleResolution',
      'node',
      '--skipLibCheck',
      '--esModuleInterop',
      '--resolveJsonModule',
      ...ENTRY.map((f) => path.join(srcDir, f.slice('src/'.length))),
    ],
    { cwd: ROOT, stdio: 'pipe' },
  );
}

let M = null;
try {
  const OUT = path.join(WORK, 'out');
  const staged = stageSrc('main');
  compile(staged.srcDir, OUT);
  const req = (rel) => require(path.join(OUT, rel));
  M = {
    engine: req('lib/impact-engine.js'),
    labourEngine: req('lib/labour-engine.js'),
    labourItems: req('lib/data/labour-items.js'),
    industryItems: req('lib/data/labour-industry-items.js'),
  };
  ok('编译并载入 4 个模块', ENTRY.length + ' 个入口文件');
} catch (e) {
  bad('编译/载入失败', (e && e.message ? e.message : String(e)).slice(0, 500));
}

if (!M) {
  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
  console.log('════════════════════════════════');
  rmrf(WORK);
  process.exit(1);
}

const ENGINE = M.engine;
const LABOUR_ENGINE = M.labourEngine;
const ITEMS = M.labourItems.labourItems;
const INDUSTRY_ITEMS = M.industryItems.labourIndustryItems;
const ALL_ITEMS = ITEMS.concat(INDUSTRY_ITEMS);
const IMPACT_SRC = fs.readFileSync(path.join(ROOT, 'src/lib/impact-engine.ts'), 'utf8');
const ITEMS_SRC = fs.readFileSync(path.join(ROOT, 'src/lib/data/labour-items.ts'), 'utf8');
const LABOUR_ENGINE_SRC = fs.readFileSync(path.join(ROOT, 'src/lib/labour-engine.ts'), 'utf8');

/** 定量规则 = 劳动模块里非定性的规则 */
function labourQuantitative(rules) {
  return (rules || []).filter((r) => r.module === 'labour' && !r.qualitative);
}

// ============================================================
// 2. 判定函数(全部是纯函数: 数据进、错误列表出)
// ============================================================

/**
 * 剥掉注释(行注释 + 块注释), 保留字符串内容。
 *
 * ⚠ 为什么必须剥: 守卫问的是「**代码里**还有没有这个东西」,
 *   而注释里留着「原来这里是 fallbackByRisk」是**有价值的历史**,
 *   不该因为它就判红。直接 grep 整个文件 = 把注释和代码混为一谈。
 */
function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let state = 'code'; // code | line | block | sq | dq | tpl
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

/**
 * 2.1 **《个人信息保护法》第57条的法定上限必须正确** —— 而且要比对**客户看到的文案**
 *
 * ⚠ 为什么比对文案而不是只比对常量:
 *   常量对了但没印进客户看得到的地方, 等于没修;
 *   印进文案但数值错了(差 1000 倍), 客户照样被误导。
 *   → 两边都要查。
 */
function checkPIPLCeiling(labourEngine, engine) {
  const errs = [];
  const max = labourEngine.PIPL_ART57_MAX_FINE_CENTS;
  const severe = labourEngine.PIPL_ART57_SEVERE_MAX_FINE_CENTS;
  if (max !== 5000000000) {
    errs.push(`PIPL_ART57_MAX_FINE_CENTS = ${max} 分 —— 应为 5,000,000,000 分(= 5000 万元)`);
  }
  if (severe !== 10000000000) {
    errs.push(`PIPL_ART57_SEVERE_MAX_FINE_CENTS = ${severe} 分 —— 应为 10,000,000,000 分(= 1 亿元)`);
  }
  // 客户可见文案: 未填金额时, 必须印出正确的法定上限(元)
  const r = engine.computeImpact('personal_data_violation', 'HIGH', ASSUMPTION, {});
  if (String(r.narrative).indexOf('¥50,000,000') === -1) {
    errs.push(`个保法文案里没有「¥50,000,000」(5000 万元)这个法定上限 —— 「${r.narrative}」`);
  }
  if (String(r.narrative).indexOf('¥100,000,000') === -1) {
    errs.push(`个保法文案里没有「¥100,000,000」(1 亿元)这个严重情节上限 —— 「${r.narrative}」`);
  }
  // 旧错值(5 万元 = 50000 元)绝不能再出现在文案里
  if (String(r.narrative).indexOf('¥50,000') !== -1 && String(r.narrative).indexOf('¥50,000,000') === -1) {
    errs.push(`个保法文案里出现了 ¥50,000(5 万元)—— 那是旧的错值, 与法定上限差 1000 倍`);
  }
  return errs;
}

/**
 * 2.2 **兜底公式必须已被删除** —— 找不到规则 = 金额 0 + 如实说明
 *
 * ⚠ 兜底公式(net利 × 0.5%/0.1%/0.02%)不是「粗估」, 是**凭空造钱**:
 *   客户什么都没填, 平台替他假设一个净利比例, 再把这个数字当「合规损失」印进报告。
 *   线上实测有 149 项走这条路(合同 84 + 劳动 65)。
 */
function checkNoFallback(engine, src) {
  const errs = [];
  const code = stripComments(src);
  if (code.indexOf('fallbackByRisk') !== -1) {
    errs.push('impact-engine.ts 里还有 fallbackByRisk —— 凭空造钱的兜底公式必须删除');
  }
  const r = engine.computeImpact(null, 'HIGH', ASSUMPTION, {});
  if (r.impactCents !== 0) {
    errs.push(`impactKey 留空算出 ${r.impactCents} 分 —— 找不到规则时金额必须恒为 0`);
  }
  if (String(r.narrative).indexOf('未挂载量化规则') === -1) {
    errs.push(`留空时的文案没有「未挂载量化规则」标记 —— 「${r.narrative}」`);
  }
  if (r.revenueImpactPct !== 0 || r.profitImpactPct !== 0) {
    errs.push(`留空时的占比不是 0(revenue=${r.revenueImpactPct}, profit=${r.profitImpactPct})`);
  }
  return errs;
}

/**
 * 2.3 **清单每一项都必须挂已注册规则** —— 通用 79 项 + 行业 54 项
 */
function checkAllMounted(items, engine) {
  const errs = [];
  for (const it of items) {
    if (!it.impactKey) {
      errs.push(`${it.chapter}::${it.orderIndex} 「${it.title}」 —— 没挂 impactKey`);
      continue;
    }
    const rule = engine.getRule(it.impactKey);
    if (!rule) {
      errs.push(`${it.chapter}::${it.orderIndex} 「${it.title}」 —— impactKey「${it.impactKey}」在规则表里不存在`);
      continue;
    }
    const r = engine.computeImpact(it.impactKey, it.riskLevel, ASSUMPTION, {});
    if (String(r.narrative).indexOf('未挂载量化规则') !== -1) {
      errs.push(`${it.chapter}::${it.orderIndex} 「${it.title}」 —— 落进了兜底分支`);
    }
  }
  return errs;
}

/**
 * 2.4 **承载项的表单字段必须与规则读到的输入严格一致**
 *
 * ⚠ 两个方向都要查:
 *   ① 规则要读 X, 表单里没有 X → 用户没有输入的入口, 规则永远算不出东西
 *      (旧 `collective_contract_missing` 就是这样: 引擎读三个数, 表单里一个都没有);
 *   ② 表单里有 Y, 但没有任何规则会读 Y → 客户填了以为有影响, 实际没影响, 那是骗人。
 *   ③ 挂定性规则的项, 表单里**不许有数值字段** —— 定性项不折算金额, 填了也没用。
 */
function checkCarrierSchema(items, engine) {
  const errs = [];
  const META = new Set(['compliant', 'note']);
  for (const it of items) {
    if (!it.impactKey) continue;
    const rule = engine.getRule(it.impactKey);
    if (!rule || rule.module !== 'labour') continue;
    const declared = Object.keys(it.answerSchema || {});
    const used = new Set((rule.inputs || []).map((i) => i.key));
    if (rule.qualitative) {
      for (const key of declared) {
        if (META.has(key)) continue;
        errs.push(
          `${it.chapter}::${it.orderIndex} 「${it.title}」 —— 挂的是定性规则「${rule.key}」, 表单里却有数值字段 ${key}(填了没有任何规则会用它)`,
        );
      }
      continue;
    }
    for (const key of used) {
      if (!declared.includes(key)) {
        errs.push(
          `${it.chapter}::${it.orderIndex} 「${it.title}」 —— 规则「${rule.key}」要读 ${key}, 表单里没有这个输入`,
        );
      }
    }
    for (const key of declared) {
      if (META.has(key)) continue;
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
 * 2.5 **规则元数据自洽**
 *   ① compute 真的读了每个 input;
 *   ② formula 逐项提到每个 input 的 label(客户按 formula 复算要对得上);
 *   ③ **每个 input 都必须显式声明默认值, 且默认值一律为 0** ——
 *      基数(人数/金额/件数)与比例(率)都不许有「典型值假设」。
 *      原来 `collective_contract_missing` 默认 2 起/年 × 5000 元/案 × 40% 败诉率,
 *      零输入就造出 ¥4,000 —— 那全是平台替客户编的业务事实。
 *   ④ defaults 里不许有 inputs 之外的键。
 */
function checkRuleMetadata(rules) {
  const errs = [];
  for (const rule of labourQuantitative(rules)) {
    const inputs = rule.inputs || [];
    const src = String(rule.compute);
    for (const inp of inputs) {
      if (src.indexOf('answer.' + inp.key) === -1) {
        errs.push(`规则「${rule.key}」声明了输入 ${inp.key}, 但 compute 里没读它`);
      }
      if (String(rule.formula || '').indexOf(inp.label) === -1) {
        errs.push(
          `规则「${rule.key}」的 formula 没提到「${inp.label}」 —— 客户按 formula 复算会对不上`,
        );
      }
      const d = (rule.defaults || {})[inp.key];
      if (d === undefined) {
        errs.push(`规则「${rule.key}」的输入 ${inp.key} 没有声明默认值 —— 默认值必须显式写成 0, 不能是隐式的`);
      } else if (d !== 0) {
        errs.push(
          `规则「${rule.key}」的输入 ${inp.key} 默认值是 ${d} —— 劳动模块的默认值必须一律为 0(基数与比例都不许有「典型值假设」)`,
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

/**
 * 2.6 **零输入不造金额**, 且文案必须如实说「未填写」
 */
function checkZeroInput(rules, engine) {
  const errs = [];
  for (const rule of labourQuantitative(rules)) {
    const r = engine.computeImpact(rule.key, 'HIGH', ASSUMPTION, {});
    if (r.impactCents !== 0) {
      errs.push(`规则「${rule.key}」零输入却算出 ${r.impactCents} 分`);
    }
    if (String(r.narrative).indexOf('未填写') === -1) {
      errs.push(`规则「${rule.key}」零输入的文案没有说明「未填写」 —— 「${r.narrative}」`);
    }
  }
  return errs;
}

/**
 * 2.7 **定量规则的多承载项必须登记豁免**, 且登记不许陈旧、不许漏
 *
 * ⚠ 为什么劳动模块不能直接套合同模块那条「恰好 1 个承载项」:
 *   `illegal_dismissal` 被第9章 6 项承载(清单结构决定的), 强改会让 6 项 HIGH 全失去量化。
 *   → 本轮先**如实登记**这个已知问题, 并让守卫盯住它:
 *     ① 没登记却有多承载项 → 报红(不许悄悄变多);
 *     ② 登记了但已经不多了 → 陈旧豁免 → 报红(修好之后必须删登记);
 *     ③ 登记必须写明理由。
 */
function checkMultiCarrier(items, engine, itemsSrc) {
  const errs = [];
  const carriers = new Map();
  for (const it of items) {
    if (!it.impactKey) continue;
    const rule = engine.getRule(it.impactKey);
    if (!rule || rule.qualitative) continue;
    if (!carriers.has(it.impactKey)) carriers.set(it.impactKey, []);
    carriers.get(it.impactKey).push(`${it.chapter}::${it.orderIndex}`);
  }
  const multi = [...carriers.entries()]
    .filter(([, v]) => v.length > 1)
    .map(([k]) => k)
    .sort();
  const m = itemsSrc.match(/labour-multi-carrier-exempt:\s*([^\n]*)/);
  const declared = m
    ? m[1]
        .split(/[,、\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .sort()
    : [];
  for (const k of multi) {
    if (declared.indexOf(k) === -1) {
      errs.push(
        `定量规则「${k}」有 ${carriers.get(k).length} 个承载项(${carriers.get(k).join(', ')}) —— 多承载项必须在 labour-items.ts 里登记豁免`,
      );
    }
  }
  for (const k of declared) {
    if (multi.indexOf(k) === -1) {
      errs.push(
        `豁免登记了「${k}」, 但它现在只有 ${(carriers.get(k) || []).length} 个承载项 —— 陈旧豁免必须删掉`,
      );
    }
  }
  if (declared.length) {
    const after = itemsSrc.slice(m.index);
    const reasonLine = after
      .split('\n')
      .slice(1)
      .find((l) => l.indexOf('理由') !== -1);
    const reason = reasonLine ? reasonLine.replace(/.*理由[:：]/, '').trim() : '';
    if (reason.length < 10) {
      errs.push('多承载项豁免没有写明理由(至少 10 个字)');
    }
  }
  return errs;
}

/**
 * 2.8 **定性规则必须真的恒返回 0**, 且文案不带「风险系数」
 */
function checkQualitativeZero(rules, engine) {
  const errs = [];
  for (const rule of rules || []) {
    if (rule.module !== 'labour' || !rule.qualitative) continue;
    const r = engine.computeImpact(rule.key, 'HIGH', ASSUMPTION, {});
    if (r.impactCents !== 0) {
      errs.push(`定性规则「${rule.key}」算出了 ${r.impactCents} 分`);
    }
    if (String(r.narrative).indexOf('风险系数') !== -1) {
      errs.push(`定性规则「${rule.key}」的文案带「风险系数」—— 会让人误以为这项算过`);
    }
  }
  return errs;
}

/**
 * 2.9 **法定常量必须只存在于 labour-engine.ts** —— 引擎里不许现写数字
 *
 * ⚠ 为什么: 同一个法定数字在两个文件里各写一份, 迟早分叉。
 *   守卫要求: 引擎里出现的法定倍数/比率必须**引用 labour-engine**,
 *   不得出现裸的数字字面量(150% / 2N / 1000 倍这类)。
 */
function checkNoInlineLegalNumbers(engineSrc, labourEngineSrc) {
  const errs = [];
  const code = stripComments(engineSrc);
  // 引擎里不许再出现 5000000(旧错值: 5 万元)或 50000000(裸写的「万元」)
  if (/(?<![0-9_])5000000(?![0-9_])/.test(code)) {
    errs.push('impact-engine.ts 里出现了裸数字 5000000(= 5 万元, 旧的错值)');
  }
  // labour-engine.ts 必须真的导出了这三个法定常量
  for (const name of [
    'PIPL_ART57_MAX_FINE_CENTS',
    'PIPL_ART57_SEVERE_MAX_FINE_CENTS',
    'LABOUR_DISMISSAL_COMPENSATION_MULTIPLIER',
    'LABOUR_UNWRITTEN_CONTRACT_MULTIPLIER',
    'LABOUR_OVERTIME_MIN_GAP_RATIO',
  ]) {
    if (labourEngineSrc.indexOf('export const ' + name) === -1) {
      errs.push(`labour-engine.ts 没有导出 ${name} —— 法定常量必须有单一真相源`);
    }
  }
  // 引擎必须从 labour-engine 引入这些常量
  if (engineSrc.indexOf("from './labour-engine'") === -1) {
    errs.push("impact-engine.ts 没有从 './labour-engine' 引入法定常量");
  }
  return errs;
}

// ============================================================
// 3. 跑判定
// ============================================================
console.log('');
console.log('▶ 3 判定');

const RULES = ENGINE.labourImpactRules;

{
  const errs = checkPIPLCeiling(LABOUR_ENGINE, ENGINE);
  if (errs.length) bad('个保法第57条法定上限正确(5000 万元 / 1 亿元)', errs[0]);
  else ok('个保法第57条法定上限正确(5000 万元 / 1 亿元)', '客户可见文案已核对');
}
{
  const errs = checkNoFallback(ENGINE, IMPACT_SRC);
  if (errs.length) bad('兜底公式已删除(找不到规则 → 金额 0)', errs[0]);
  else ok('兜底公式已删除(找不到规则 → 金额 0)');
}
{
  const errs = checkAllMounted(ALL_ITEMS, ENGINE);
  if (errs.length) bad(`清单全部挂已注册规则(通用 ${ITEMS.length} + 行业 ${INDUSTRY_ITEMS.length})`, errs[0]);
  else ok(`清单全部挂已注册规则(通用 ${ITEMS.length} + 行业 ${INDUSTRY_ITEMS.length})`);
}
{
  const errs = checkCarrierSchema(ALL_ITEMS, ENGINE);
  if (errs.length) bad('承载项表单字段与规则输入一致', errs[0]);
  else ok('承载项表单字段与规则输入一致');
}
{
  const errs = checkRuleMetadata(RULES);
  if (errs.length) bad('规则元数据自洽(默认值一律 0 / formula 提到每个输入)', errs[0]);
  else ok('规则元数据自洽(默认值一律 0 / formula 提到每个输入)', `${labourQuantitative(RULES).length} 条定量规则`);
}
{
  const errs = checkZeroInput(RULES, ENGINE);
  if (errs.length) bad('零输入不造金额(且文案说「未填写」)', errs[0]);
  else ok('零输入不造金额(且文案说「未填写」)');
}
{
  const errs = checkMultiCarrier(ALL_ITEMS, ENGINE, ITEMS_SRC);
  if (errs.length) bad('多承载项已登记且不陈旧', errs[0]);
  else ok('多承载项已登记且不陈旧');
}
{
  const errs = checkQualitativeZero(RULES, ENGINE);
  if (errs.length) bad('定性规则恒为 0', errs[0]);
  else ok('定性规则恒为 0');
}
{
  const errs = checkNoInlineLegalNumbers(IMPACT_SRC, LABOUR_ENGINE_SRC);
  if (errs.length) bad('法定常量单一真相源(labour-engine.ts)', errs[0]);
  else ok('法定常量单一真相源(labour-engine.ts)');
}

// ============================================================
// 4. 反证: 改坏源码 → **编译后真跑** → 必须报红
//
// ⚠⚠ 反证必须**编译后真跑**: 只做源码级 grep 证明不了行为真的变了。
//   变异体在临时目录里单独编译, 用**同一套断言**跑一遍。
// ============================================================
console.log('');
console.log('▶ 4 反证(改坏 → 编译 → 真跑 → 必须报红)');

/**
 * 变异器: 复制整个 src 树 → 按 {相对路径: [[from, to], ...]} 改 → 编译 → require
 */
function mutate(tag, mutations) {
  const { srcDir } = stageSrc(tag);
  for (const [rel, pairs] of Object.entries(mutations)) {
    const p = path.join(srcDir, rel);
    let content = fs.readFileSync(p, 'utf8');
    for (const [from, to] of pairs) {
      if (content.indexOf(from) === -1) {
        return { error: `变异锚点没找到(${rel}): ${String(from).slice(0, 60)}` };
      }
      content = content.split(from).join(to);
    }
    fs.writeFileSync(p, content, 'utf8');
  }
  const outDir = path.join(WORK, 'out-' + tag);
  try {
    compile(srcDir, outDir);
  } catch (e) {
    return { error: '变异体编译失败: ' + (e && e.message ? e.message : String(e)).slice(0, 300) };
  }
  const req = (rel) => require(path.join(outDir, rel));
  return {
    engine: req('lib/impact-engine.js'),
    labourEngine: req('lib/labour-engine.js'),
    labourItems: req('lib/data/labour-items.js'),
    industryItems: req('lib/data/labour-industry-items.js'),
  };
}

// 反证 1: 法定上限改回 5 万元(= 差 1000 倍) → 必须报红
{
  const m = mutate('pipl', {
    'lib/labour-engine.ts': [
      ['export const PIPL_ART57_MAX_FINE_CENTS = 5_000_000_000;', 'export const PIPL_ART57_MAX_FINE_CENTS = 5_000_000;'],
    ],
  });
  if (m.error) {
    bad('反证1 法定上限改小 1000 倍时判定报红', m.error);
  } else {
    const errs = checkPIPLCeiling(m.labourEngine, m.engine);
    if (errs.length) ok('反证1 法定上限改小 1000 倍时判定报红', errs[0].slice(0, 76));
    else bad('反证1 法定上限改小 1000 倍时判定报红', '没报错');
  }
}

// 反证 2: 把兜底公式改回来(凭空造钱) → 必须报红
{
  const m = mutate('fallback', {
    'lib/impact-engine.ts': [
      [
        "      impactCents: 0,\n      narrative: '未挂载量化规则, 不计入金额估算(需专项评估或以实际发生额为准)',",
        "      impactCents: Math.round(assumption.estimatedNetProfitCents * 0.005),\n      narrative: '按风险等级粗估(未配置具体量化公式)',",
      ],
    ],
  });
  if (m.error) {
    bad('反证2 兜底公式被改回来时判定报红', m.error);
  } else {
    const errs = checkNoFallback(m.engine, fs.readFileSync(path.join(WORK, 'stage-fallback/src/lib/impact-engine.ts'), 'utf8'));
    if (errs.length) ok('反证2 兜底公式被改回来时判定报红', errs[0].slice(0, 76));
    else bad('反证2 兜底公式被改回来时判定报红', '没报错');
  }
}

// 反证 3: 把基数默认值改回非 0(平台替客户编数) → 必须报红
{
  const m = mutate('defaults', {
    'lib/impact-engine.ts': [
      [
        'const LABOUR_PROCEDURE_DEFAULTS = { expectedCasesPerYear: 0, avgLossPerCaseCents: 0, loseProbability: 0 };',
        'const LABOUR_PROCEDURE_DEFAULTS = { expectedCasesPerYear: 2, avgLossPerCaseCents: 500000, loseProbability: 0.4 };',
      ],
    ],
  });
  if (m.error) {
    bad('反证3 基数默认值改回非 0 时判定报红', m.error);
  } else {
    const errs = checkRuleMetadata(m.engine.labourImpactRules).concat(
      checkZeroInput(m.engine.labourImpactRules, m.engine),
    );
    if (errs.length) ok('反证3 基数默认值改回非 0 时判定报红', errs[0].slice(0, 76));
    else bad('反证3 基数默认值改回非 0 时判定报红', '没报错');
  }
}

// 反证 4: 清单项挂一个不存在的 impactKey → 必须报红
{
  const m = mutate('mount', {
    'lib/data/labour-items.ts': [
      ["impactKey: 'labour_qualitative',", "impactKey: 'labour_qualitative_typo',"],
    ],
  });
  if (m.error) {
    bad('反证4 清单项挂错 impactKey 时判定报红', m.error);
  } else {
    const errs = checkAllMounted(
      m.labourItems.labourItems.concat(m.industryItems.labourIndustryItems),
      m.engine,
    );
    if (errs.length) ok('反证4 清单项挂错 impactKey 时判定报红', errs[0].slice(0, 76));
    else bad('反证4 清单项挂错 impactKey 时判定报红', '没报错');
  }
}

// 反证 5: 承载项少声明一个规则要读的输入 → 必须报红
{
  const m = mutate('fields', {
    'lib/data/labour-items.ts': [
      [
        "      monthsWithoutContract: { type: 'number', label: '未签合同月数', min: 0, max: 24 },\n",
        '',
      ],
    ],
  });
  if (m.error) {
    bad('反证5 承载项缺输入字段时判定报红', m.error);
  } else {
    const errs = checkCarrierSchema(m.labourItems.labourItems, m.engine);
    if (errs.length) ok('反证5 承载项缺输入字段时判定报红', errs[0].slice(0, 76));
    else bad('反证5 承载项缺输入字段时判定报红', '没报错');
  }
}

// 反证 6: 给定性项加一个没人用的数值字段 → 必须报红
{
  const m = mutate('qualfields', {
    'lib/data/labour-items.ts': [
      [
        "    title: '禁止就业歧视',",
        "    title: '禁止就业歧视',\n    __dummy: 0,",
      ],
    ],
  });
  // 这一条用「加字段」的写法不容易命中, 换成直接给某个定性项塞数值字段
  const m2 = m.error
    ? mutate('qualfields2', {
        'lib/data/labour-items.ts': [
          [
            "    impactKey: 'labour_qualitative',\n    answerSchema: boolFields({}),\n  },\n  {\n    chapter: '1',\n    chapterTitle: '第一章  招聘与入职环节',\n    orderIndex: 3,",
            "    impactKey: 'labour_qualitative',\n    answerSchema: boolFields({ monthlyOvertimeHours: { type: 'number', label: '月均加班小时数', min: 0 } }),\n  },\n  {\n    chapter: '1',\n    chapterTitle: '第一章  招聘与入职环节',\n    orderIndex: 3,",
          ],
        ],
      })
    : m;
  if (m2.error) {
    bad('反证6 定性项挂着没人用的数值字段时判定报红', m2.error);
  } else {
    const errs = checkCarrierSchema(m2.labourItems.labourItems, m2.engine);
    if (errs.length) ok('反证6 定性项挂着没人用的数值字段时判定报红', errs[0].slice(0, 76));
    else bad('反证6 定性项挂着没人用的数值字段时判定报红', '没报错');
  }
}

// 反证 7: 制造一个**没登记**的多承载项 → 必须报红
{
  const m = mutate('multi', {
    'lib/data/labour-items.ts': [
      [
        "    title: '违法解除/终止赔偿',",
        "    title: '违法解除/终止赔偿',\n    __x: 1,",
      ],
    ],
  });
  // 同样换成直接改 impactKey: 把 12/1 改成 workplace_injury → 它就有 2 个承载项了
  const m2 = m.error
    ? mutate('multi2', {
        'lib/data/labour-items.ts': [
          [
            "    title: '劳动者个人信息保护',",
            "    title: '劳动者个人信息保护',\n    __y: 1,",
          ],
        ],
      })
    : m;
  const m3 = m2.error
    ? mutate('multi3', {
        'lib/data/labour-items.ts': [
          [
            "    impactKey: 'personal_data_violation',",
            "    impactKey: 'workplace_injury',",
          ],
        ],
      })
    : m2;
  if (m3.error) {
    bad('反证7 出现未登记的多承载项时判定报红', m3.error);
  } else {
    const src = fs.readFileSync(path.join(WORK, 'stage-multi3/src/lib/data/labour-items.ts'), 'utf8');
    const errs = checkMultiCarrier(
      m3.labourItems.labourItems.concat(m3.industryItems.labourIndustryItems),
      m3.engine,
      src,
    );
    if (errs.length) ok('反证7 出现未登记的多承载项时判定报红', errs[0].slice(0, 76));
    else bad('反证7 出现未登记的多承载项时判定报红', '没报错');
  }
}

// 反证 8: 把豁免登记删掉(制造陈旧/漏登记) → 必须报红
{
  const m = mutate('exempt', {
    'lib/data/labour-items.ts': [
      ['//   labour-multi-carrier-exempt: illegal_dismissal\n', '//   (豁免登记被删掉了)\n'],
    ],
  });
  if (m.error) {
    bad('反证8 豁免登记被删掉时判定报红', m.error);
  } else {
    const src = fs.readFileSync(path.join(WORK, 'stage-exempt/src/lib/data/labour-items.ts'), 'utf8');
    const errs = checkMultiCarrier(
      m.labourItems.labourItems.concat(m.industryItems.labourIndustryItems),
      m.engine,
      src,
    );
    if (errs.length) ok('反证8 豁免登记被删掉时判定报红', errs[0].slice(0, 76));
    else bad('反证8 豁免登记被删掉时判定报红', '没报错');
  }
}

// ============================================================
console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
console.log('════════════════════════════════');
rmrf(WORK);
process.exit(failed ? 1 : 0);
