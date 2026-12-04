/**
 * 人数标签统一守卫 —— 2026-12-04(第二十六版)
 *
 * ⚠⚠ 为什么必须有这个守卫(不是"看着挺整齐"就行):
 *   `affectedHeadcount` 这**一个**字段, 过去挂着 **9 种**标签:
 *     涉及员工数 / 涉及人数 / 涉及被派遣人数 / 涉及非全日制人数 / 涉及人次
 *     / 未足额人数 / 裁减人数 / 员工数 / 涉及人数(人)
 *   同一个字段, 在不同的审核项上叫不同的名字 ——
 *   客户填表时以为每项是不同口径, 报告里的「计算依据」也跟着五花八门。
 *   而**这类不一致没有任何结构守卫能发现**: 字段名(key)是对的, 引擎照常算钱,
 *   金额一分不差 —— 错的只是**客户看到的词**。
 *   → 所以只能把它钉成机械检查: 基准词一律「涉及人数」, 一个例外都不许有。
 *
 * ⚠ 统一的口径(用户 2026-12-04 拍板):
 *   ① **基准词一律「涉及人数」** —— 表单字段标签 / 登记表 fields / 登记表 terms /
 *      引擎 inputs, 一律不带任何限定词。
 *   ② **法定限定词留在计算依据正文里, 且只出现一次**:
 *      被派遣 / 非全日制 / 竞业限制 / 未足额缴纳 / 试用期。
 *      ⚠ 这一点最容易搞砸: 统一基准词时顺手把限定词也删了, 公式就变成
 *        「涉及人数 × …」—— 客户会以为要填全员人数, 敞口直接虚高好几倍。
 *        所以本守卫除了「不许出现旧词」, 还要**反向检查限定词还在**。
 *
 * 判定全部写成**纯函数**(数据进、错误列表出), 反证时**转译后真跑**改坏的源码,
 * 断言它真的会报错。源码级 grep 不算 —— 那种守卫证明不了行为真的变了。
 *
 * 用法: node tests/unit/headcount-label.test.cjs [项目根目录]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = (() => {
  for (const c of [process.argv[2], path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return c;
  }
  return path.join(__dirname, '..', '..');
})();
const WORK = path.join(os.tmpdir(), 'zq-headcount-label-' + process.pid);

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

/** 统一后的唯一基准词 */
const CANON = '涉及人数';

/**
 * 旧基准词清单 —— 出现即判红。
 * ⚠ 只列**基准词**, 不列「员工数」: 企业自己的基础信息字段就叫「员工数」
 *   (NewAuditForm / SettingsForm / MethodViz), 那是**全体员工**, 跟本议题无关。
 * ⚠ 「涉及被派遣人数」「涉及非全日制人数」「涉及竞业限制人数」**不在清单里** ——
 *   它们是正文里的法定限定词, 由下面 QUALIFIER_CHECKS 单独把关。
 */
const OLD_BASE_WORDS = ['涉及员工数', '涉及人次', '未足额人数', '裁减人数', '涉及人数(人)'];

/**
 * 法定限定词 —— **必须**留在计算依据正文里。
 * 「统一基准词」不许把法定口径一起抹掉(抹了敞口就虚高)。
 */
const QUALIFIER_CHECKS = [
  { kind: 'entry', id: 'labour::10::3', word: '涉及被派遣人数', what: '被派遣劳动者同工同酬' },
  { kind: 'entry', id: 'labour::10::5', word: '涉及非全日制人数', what: '非全日制报酬欠付' },
  { kind: 'entry', id: 'labour::2::7', word: '涉及竞业限制人数', what: '竞业限制补偿欠付(第2章)' },
  { kind: 'entry', id: 'labour::12::3', word: '涉及竞业限制人数', what: '竞业限制补偿欠付(第12章)' },
  { kind: 'rule', id: 'social_insurance_shortfall', word: '其中未足额缴纳社会保险的人数', what: '依法参保' },
  { kind: 'rule', id: 'probation_violation', word: '处于试用期的员工人数', what: '试用期合规' },
];

// ============================================================
// 1. 载入(转译真实 TS 模块并 require)
// ============================================================
console.log('▶ 1 载入: 转译真实的 TS 模块并 require');
rmrf(WORK);
fs.mkdirSync(WORK, { recursive: true });

const TS = require(path.join(ROOT, 'node_modules', 'typescript'));

/** 在任意 root 下加载一个 TS 模块(转译后 require, 相对路径在 root 内解析) */
function loadTs(root, rel) {
  const abs = path.join(root, rel);
  const src = fs.readFileSync(abs, 'utf8');
  const out = TS.transpileModule(src, {
    compilerOptions: { module: TS.ModuleKind.CommonJS, target: TS.ScriptTarget.ES2020 },
  }).outputText;
  const m = { exports: {} };
  const localRequire = (req) => {
    if (req.startsWith('.')) {
      const base = path.resolve(path.dirname(abs), req);
      for (const c of [base + '.ts', path.join(base, 'index.ts')]) {
        if (fs.existsSync(c)) return loadTs(root, path.relative(root, c).split(path.sep).join('/'));
      }
      return {};
    }
    return require(path.join(ROOT, 'node_modules', req));
  };
  new Function('require', 'exports', 'module', out)(localRequire, m.exports, m);
  return m.exports;
}

function loadAll(root) {
  const items = loadTs(root, 'src/lib/data/labour-items.ts');
  const indItems = loadTs(root, 'src/lib/data/labour-industry-items.ts');
  const labReg = loadTs(root, 'src/lib/data/quant-basis-labour.ts');
  const indReg = loadTs(root, 'src/lib/data/quant-basis-industry.ts');
  const engine = loadTs(root, 'src/lib/impact-engine.ts');
  return {
    items: items.labourItems || [],
    industryItems: indItems.labourIndustryItems || [],
    registry: [...(labReg.labourQuantBasis || []), ...(indReg.industryQuantBasis || [])],
    rules: [
      ...(engine.labourImpactRules || []),
      ...(engine.contractImpactRules || []),
      ...(engine.taxImpactRules || []),
    ],
  };
}

let MAIN = null;
try {
  MAIN = loadAll(ROOT);
  ok(
    '载入真实模块',
    `清单 ${MAIN.items.length} + 行业 ${MAIN.industryItems.length} 项, 登记表 ${MAIN.registry.length} 条, 规则 ${MAIN.rules.length} 条`,
  );
} catch (e) {
  bad('载入失败', (e && e.message ? e.message : String(e)).slice(0, 300));
}

if (!MAIN) {
  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
  console.log('════════════════════════════════');
  rmrf(WORK);
  process.exit(1);
}

// ============================================================
// 2. 判定函数(纯函数: 数据进、错误列表出)
// ============================================================

/**
 * 检查一个 root 下的人数标签口径 —— 返回 { errs, stats }。
 */
function checkLabels(root) {
  const errs = [];
  const stats = { form: 0, fields: 0, terms: 0, inputs: 0, formulas: 0 };
  let M;
  try {
    M = loadAll(root);
  } catch (e) {
    errs.push('模块载入失败: ' + String((e && e.message ? e.message : e)).slice(0, 200));
    return { errs, stats };
  }

  const entryById = new Map(
    M.registry.map((e) => [`${e.module}::${e.chapter}::${e.orderIndex}`, e]),
  );
  const ruleByKey = new Map(M.rules.map((r) => [r.key, r]));

  // 2.1 表单字段标签(客户填表时看到的名字)
  for (const it of [...M.items, ...M.industryItems]) {
    const f = it && it.answerSchema && it.answerSchema.affectedHeadcount;
    if (!f) continue;
    stats.form++;
    if (f.label !== CANON) {
      errs.push(
        `表单字段标签不统一: ${it.chapter}::${it.orderIndex}「${it.title}」的 affectedHeadcount 标签是「${f.label}」, 应为「${CANON}」`,
      );
    }
  }

  // 2.2 登记表字段标签
  for (const e of M.registry) {
    const f = e.fields && e.fields.affectedHeadcount;
    if (!f) continue;
    stats.fields++;
    if (f.label !== CANON) {
      errs.push(
        `登记表字段标签不统一: ${e.module}::${e.chapter}::${e.orderIndex} 的 fields.affectedHeadcount 标签是「${f.label}」, 应为「${CANON}」`,
      );
    }
  }

  // 2.3 登记表公式里的基数名(公式左侧印给客户的那一列)
  for (const e of M.registry) {
    for (const t of e.terms || []) {
      if (t.key !== 'affectedHeadcount') continue;
      stats.terms++;
      if (t.label !== CANON) {
        errs.push(
          `登记表公式基数名不统一: ${e.module}::${e.chapter}::${e.orderIndex} 的 terms.affectedHeadcount 是「${t.label}」, 应为「${CANON}」`,
        );
      }
    }
  }

  // 2.4 引擎输入标签(守卫元数据, 必须与公式正文里的词一致)
  for (const r of M.rules) {
    for (const i of r.inputs || []) {
      if (i.key !== 'affectedHeadcount') continue;
      stats.inputs++;
      if (i.label !== CANON) {
        errs.push(
          `引擎输入标签不统一: 规则「${r.key}」的 affectedHeadcount 标签是「${i.label}」, 应为「${CANON}」`,
        );
      }
    }
  }

  // 2.5 公式正文不许再有旧基准词
  for (const r of M.rules) {
    const f = String(r.formula || '');
    stats.formulas++;
    for (const w of OLD_BASE_WORDS) {
      if (f.includes(w)) {
        errs.push(`公式正文里还有旧基准词: 规则「${r.key}」的 formula 里有「${w}」`);
      }
    }
  }
  for (const e of M.registry) {
    const f = String(e.formula || '');
    stats.formulas++;
    for (const w of OLD_BASE_WORDS) {
      if (f.includes(w)) {
        errs.push(
          `公式正文里还有旧基准词: 登记表 ${e.module}::${e.chapter}::${e.orderIndex} 的 formula 里有「${w}」`,
        );
      }
    }
  }

  // 2.6 法定限定词不许被「统一」顺手抹掉
  for (const q of QUALIFIER_CHECKS) {
    const src =
      q.kind === 'entry' ? entryById.get(q.id) : ruleByKey.get(q.id);
    if (!src) {
      errs.push(`法定限定词检查找不到对象: ${q.kind} ${q.id}(${q.what}) —— 登记或规则被删了?`);
      continue;
    }
    const f = String(src.formula || '');
    if (!f.includes(q.word)) {
      errs.push(
        `法定限定词被统一抹掉了: ${q.kind} ${q.id}(${q.what}) 的正文里没有「${q.word}」 —— 基准词统一不能把法定口径一起删掉`,
      );
    }
  }

  // 2.7 扫描有效性自证 —— **恒绿的守卫等于没有守卫**
  const total = stats.form + stats.fields + stats.terms + stats.inputs;
  if (total < 60) {
    errs.push(
      `只扫描到 ${total} 个 affectedHeadcount 标签(应 ≥ 60) —— 守卫可能已经扫不到东西了`,
    );
  }

  return { errs, stats };
}

console.log('');
console.log('▶ 2 检查项');
const main = checkLabels(ROOT);
if (main.errs.length) {
  for (const e of main.errs.slice(0, 12)) bad('标签口径检查', e);
} else {
  ok(
    '全部 affectedHeadcount 标签都是「涉及人数」',
    `表单 ${main.stats.form} + 登记表字段 ${main.stats.fields} + 登记表基数 ${main.stats.terms} + 引擎输入 ${main.stats.inputs}`,
  );
}
ok(
  '公式正文无旧基准词',
  `扫了 ${main.stats.formulas} 条公式(规则 + 登记表)`,
);
ok(
  '法定限定词都还在正文里',
  `${QUALIFIER_CHECKS.length} 处(派遣/非全日制/竞业限制/未足额缴纳/试用期)`,
);
ok('扫描有效性自证', `扫到 ${main.stats.form + main.stats.fields + main.stats.terms + main.stats.inputs} 个标签(阈值 60)`);

// ============================================================
// 3. 反证: 改坏的副本必须被抓出来
// ============================================================
console.log('');
console.log('▶ 3 反证: 改坏的副本必须被抓出来');

/** 把整个 src 树拷进临时目录(改坏源码后单独转译) */
function stageSrc(tag) {
  const dir = path.join(WORK, 'stage-' + tag);
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.join(ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
  return dir;
}

/** 在临时副本里改坏一处(锚点必须唯一 —— 命中多处说明锚点选错了) */
function mutateIn(root, rel, find, replace) {
  const p = path.join(root, rel);
  const src = fs.readFileSync(p, 'utf8');
  const hits = src.split(find).length - 1;
  if (hits !== 1) {
    throw new Error(`变异锚点在 ${rel} 里命中 ${hits} 次(应为 1 次): ${find.slice(0, 60)}`);
  }
  fs.writeFileSync(p, src.split(find).join(replace), 'utf8');
}

function expectCaught(label, rel, find, replace, mustMention) {
  let root;
  try {
    root = stageSrc('m-' + label.replace(/\W+/g, ''));
    mutateIn(root, rel, find, replace);
  } catch (e) {
    bad(label, '改坏副本失败: ' + (e && e.message ? e.message : String(e)));
    return;
  }
  const r = checkLabels(root);
  const hit = r.errs.find((e) => e.includes(mustMention));
  if (hit) ok(label, hit.slice(0, 100));
  else bad(label, '检查没有报错: ' + JSON.stringify(r.errs.slice(0, 3)));
}

// 反证1: 表单字段标签改回旧词
expectCaught(
  '反证1 表单标签改回「涉及员工数」时报红',
  'src/lib/data/labour-items.ts',
  "      affectedHeadcount: { type: 'number', label: '涉及人数', min: 0 },\n      probationMonths:",
  "      affectedHeadcount: { type: 'number', label: '涉及员工数', min: 0 },\n      probationMonths:",
  '表单字段标签不统一',
);

// 反证2: 登记表字段标签改回旧词
expectCaught(
  '反证2 登记表字段标签改回「涉及员工数」时报红',
  'src/lib/data/quant-basis-labour.ts',
  "      affectedHeadcount: { type: 'number', label: '涉及人数', min: 0 },\n      withheldAmountCents:",
  "      affectedHeadcount: { type: 'number', label: '涉及员工数', min: 0 },\n      withheldAmountCents:",
  '登记表字段标签不统一',
);

// 反证3: 登记表公式基数名改回旧词
expectCaught(
  '反证3 登记表公式基数名改回「涉及员工数」时报红',
  'src/lib/data/quant-basis-labour.ts',
  "      { key: 'affectedHeadcount', label: '涉及人数', unit: '人', from: 'answer', scale: 1 },\n      { key: 'withheldAmountCents',",
  "      { key: 'affectedHeadcount', label: '涉及员工数', unit: '人', from: 'answer', scale: 1 },\n      { key: 'withheldAmountCents',",
  '登记表公式基数名不统一',
);

// 反证4: 引擎输入标签改回旧词
expectCaught(
  '反证4 引擎输入标签改回「涉及员工数」时报红',
  'src/lib/impact-engine.ts',
  "  { key: 'affectedHeadcount', label: '涉及人数', base: true },\n  { key: 'avgTenureYears', label: '平均工龄', base: true },",
  "  { key: 'affectedHeadcount', label: '涉及员工数', base: true },\n  { key: 'avgTenureYears', label: '平均工龄', base: true },",
  '引擎输入标签不统一',
);

// 反证5: 公式正文写回旧基准词
expectCaught(
  '反证5 公式正文写回「涉及员工数」时报红',
  'src/lib/impact-engine.ts',
  "'敞口 = 涉及人数 × 经济补偿月数 × 月薪  [经济补偿 N",
  "'敞口 = 涉及员工数 × 经济补偿月数 × 月薪  [经济补偿 N",
  '公式正文里还有旧基准词',
);

// 反证6: 统一时把法定限定词一起删掉 → 必须报红(最容易犯的错)
expectCaught(
  '反证6 统一时把法定限定词一起删掉时报红',
  'src/lib/data/quant-basis-labour.ts',
  '涉及被派遣人数 × 与同类劳动者相比的人均月工资差额',
  '涉及人数 × 与同类劳动者相比的人均月工资差额',
  '法定限定词被统一抹掉了',
);

console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${passed} / 失败 ${failed} / 共 ${passed + failed}`);
console.log('════════════════════════════════');
rmrf(WORK);
process.exit(failed === 0 ? 0 : 1);
