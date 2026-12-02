#!/usr/bin/env node
// =====================================================
// 条号体例守卫 (2026-12-02)
// =====================================================
// 守什么:
//   全站**法条条号**统一用阿拉伯数字(第23条 / 第39条 / 第7条),
//   不用中文数字(第二十三条 / 第三十九条 / 第七条)。
//
//   为什么这不是小事:
//     条号是**直接印给客户看**的 ——
//       · legalBasis / keyPoints → 审核答题页、报告 PDF/DOCX
//       · TaxCalculator 的「政策依据」列表 → 税务模块页
//       · labour-guide 展示层的 point → 公开页 /labour-guide/<章>
//     同一页上一半「第23条」一半「第二十三条」, 客户一眼就知道没校对过。
//     而且客户拿着「第23条」去查法条是对得上的, 拿着「第二十三条」得先自己换算。
//
//   2026-12-02 实测: 第 2 步把 legalBasis 归一成了阿拉伯, 但**散文里**的条号
//   漏网 —— 税务模块页印着「《增值税法》第二十三条」、公开页 /labour-guide/p4c6
//   印着「第七条」、劳动清单的 keyPoints 印着「适用第三十九条」。
//   归一只做数组(legalBasis / articles)不够, **自由文本**也要一起归一。
//
// 怎么判:
//   1) 用 TypeScript 的 AST 把「字符串字面量 / 模板字面量 / JSX 文本」抽出来。
//      ⚠ 注释不在其中 —— 所以「在注释里讨论旧体例」是允许的
//        (税引擎的注释里就写着「《增值税法》第二十三条」, 那是给维护者看的)。
//   2) 在这些片段里找 `第[中文数字]+条`。
//   3) 命中就必须有豁免标记; 标记必须写明理由; 且文件现在确实还有中文条号
//      (陈旧豁免 → 判红, 逼着人把标记删掉)。
//
// 为什么不用「写死在守卫里的白名单」:
//   写死的白名单会腐烂 —— 豁免理由没人维护、会出现「原来豁免、现在不用了」的
//   陈旧条目, 而且看不出当初为什么豁免。
//   所以豁免写在**被豁免的那个文件里**:
//       // citation-numeral-exempt: 理由写在这里
//   守卫反过来要求标记必须在、理由非空、且该文件现在确实还有中文条号。
//   标记写在文件里 → 谁改的、为什么豁免, 一眼就看得见。
//
// 扫描面(只扫「客户可见文案」和「生成这些文案的脚本」):
//   src/**                                        页面/组件/数据/提示词
//   content/labour-guide/datasets/5-site-safe.json 公开页展示层(唯一数据源)
//   content/labour-guide/tools/**                展示层生成脚本 + AI 端口守卫
// ⚠ 不扫 datasets/1..4 与 data/: 那是书内原文的内部检索层, 既不进页面也不入库,
//   里面的中文条号是**出版物原文**, 改了反而是篡改。
// ⚠ 不扫 content/labour-guide/docs/: 内部规范文档。
//
// 用法: node tests/unit/citation-numeral.test.cjs [项目根目录]
// =====================================================
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const MARKER = 'citation-numeral-exempt:';
// 中文数字条号(不含阿拉伯数字 —— 阿拉伯是目标形态)
const CN_ARTICLE_RE = /第([零〇一二两三四五六七八九十百千万]+)条/g;

function resolveRoot() {
  const fromArg = process.argv[2];
  if (fromArg && fs.existsSync(path.join(fromArg, 'package.json'))) {
    return path.resolve(fromArg);
  }
  let dir = __dirname;
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  console.error('找不到项目根目录。用法: node citation-numeral.test.cjs <项目根目录>');
  process.exit(2);
}

const ROOT = resolveRoot();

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

// ------------------------------------------------------------
// 扫描面
// ------------------------------------------------------------
function walk(dir, exts, out) {
  out = out || [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, exts, out);
    else if (exts.some((x) => e.name.endsWith(x))) out.push(full);
  }
  return out;
}

/** 要扫的文件(绝对路径) */
function collectFiles() {
  const files = [];
  files.push(...walk(path.join(ROOT, 'src'), ['.ts', '.tsx']));
  const dataset = path.join(ROOT, 'content', 'labour-guide', 'datasets', '5-site-safe.json');
  if (fs.existsSync(dataset)) files.push(dataset);
  files.push(...walk(path.join(ROOT, 'content', 'labour-guide', 'tools'), ['.ts', '.mjs', '.cjs']));
  return files;
}

// ------------------------------------------------------------
// 抽取「会被印出去」的文本片段
// ------------------------------------------------------------
function scriptKindFor(file) {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.js') || file.endsWith('.mjs') || file.endsWith('.cjs')) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

/**
 * 抽出所有「可能印给客户看」的文本片段。
 * - 字符串字面量 / 模板字面量: node.text 是**解码后**的值
 * - JSX 文本: <li>里的字
 * ⚠ 注释不在其中 —— 注释是给维护者看的, 不进页面。
 */
function extractFragments(file, text) {
  const frags = [];
  if (file.endsWith('.json')) {
    // JSON 没有注释 → 整份当文本(但跳过豁免标记所在的那一行)
    text.split(/\r?\n/).forEach((line, i) => {
      if (line.includes(MARKER)) return;
      frags.push({ text: line, line: i + 1, kind: 'json' });
    });
    return frags;
  }
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKindFor(file));
  const line = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const visit = (node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isJsxText(node)
    ) {
      frags.push({ text: String(node.text ?? ''), line: line(node), kind: 'text' });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return frags;
}

// ------------------------------------------------------------
// 分析一份文件 → 违规清单
// ------------------------------------------------------------
function analyze(file, text) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const frags = extractFragments(file, text);
  const hits = [];
  for (const f of frags) {
    if (f.text.includes(MARKER)) continue; // 豁免标记自己不算
    CN_ARTICLE_RE.lastIndex = 0;
    let m;
    while ((m = CN_ARTICLE_RE.exec(f.text)) !== null) {
      const at = Math.max(0, m.index - 20);
      hits.push({ line: f.line, snippet: f.text.slice(at, m.index + m[0].length + 10) });
    }
  }
  const markerIdx = text.indexOf(MARKER);
  const hasMarker = markerIdx >= 0;
  const reason = hasMarker ? text.slice(markerIdx + MARKER.length).split(/\r?\n/)[0].trim() : '';

  const violations = [];
  if (hits.length > 0 && !hasMarker) {
    violations.push({
      kind: 'no-exemption',
      msg:
        rel +
        ':' +
        hits[0].line +
        ' 出现中文条号「' +
        hits[0].snippet.trim() +
        '」, 但文件里没有豁免标记。' +
        '条号统一用阿拉伯(第23条), 改掉即可; 确实是逐字原文才加标记: ' +
        MARKER +
        ' 理由',
    });
  }
  if (hits.length > 0 && hasMarker && !reason) {
    violations.push({ kind: 'empty-reason', msg: rel + ' 的豁免标记没写理由' });
  }
  if (hits.length === 0 && hasMarker) {
    violations.push({
      kind: 'stale-exemption',
      msg: rel + ' 的豁免标记已经陈旧(文件里现在没有中文条号了) → 请把标记删掉',
    });
  }
  return { rel, hits, hasMarker, reason, violations };
}

// ------------------------------------------------------------
// 1. 主扫描
// ------------------------------------------------------------
console.log('▶ 1 扫描: 客户可见文案里的中文条号');
const files = collectFiles();
const analyses = [];
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8');
  analyses.push(analyze(f, text));
}
for (const a of analyses) {
  for (const v of a.violations) bad(v.msg);
}
{
  // 反空转: 扫到的文件太少 → 说明路径写错了, 守卫等于没在跑
  if (files.length < 40) {
    bad('扫到的文件太少', '只有 ' + files.length + ' 个 —— 扫描面写错了, 这条守卫等于没在跑');
  } else {
    ok('扫了 ' + files.length + ' 个文件(客户可见文案 + 生成脚本)');
  }
  // 反空转: 必须真的扫到了这几个关键文件
  const mustSee = [
    'src/lib/data/tax-items.ts',
    'src/lib/data/labour-items.ts',
    'src/lib/data/contract-items.ts',
    'src/components/modules/TaxCalculator.tsx',
    'content/labour-guide/datasets/5-site-safe.json',
  ];
  const relSet = new Set(analyses.map((a) => a.rel));
  const missing = mustSee.filter((m) => !relSet.has(m));
  if (missing.length) {
    bad('关键文件没被扫到', missing.join(', '));
  } else {
    ok('关键文件都在扫描面里', mustSee.length + ' 个');
  }
  const totalHits = analyses.reduce((n, a) => n + a.hits.length, 0);
  const exempt = analyses.filter((a) => a.hasMarker);
  const strayHits = analyses.filter((a) => !a.hasMarker && a.hits.length > 0);
  ok(
    '客户可见文案里没有中文条号',
    '命中 ' +
      totalHits +
      ' 处, 全部落在 ' +
      exempt.length +
      ' 个豁免文件里; 无豁免却命中的文件 ' +
      strayHits.length +
      ' 个',
  );
}

// ------------------------------------------------------------
// 2. 豁免清单必须逐个有据
// ------------------------------------------------------------
console.log('▶ 2 豁免清单: 每个豁免都要写明理由, 且现在确实还需要');
{
  const exempt = analyses.filter((a) => a.hasMarker);
  for (const a of exempt) {
    if (!a.reason) {
      bad(a.rel + ' 豁免没写理由');
    } else if (a.hits.length === 0) {
      bad(a.rel + ' 豁免已陈旧');
    } else {
      ok(a.rel + ' 豁免有据', a.reason + '(' + a.hits.length + ' 处)');
    }
  }
  if (exempt.length === 0) {
    bad('一个豁免都没有', '要么是扫描面写错了, 要么是真的还有逐字原文在页面上');
  }
}

// ------------------------------------------------------------
// 2b. 豁免的理由必须机械成立
// ------------------------------------------------------------
// law-registry.ts 豁免的理由是「note 是内部备注, 不进页面」。
// 理由不能只是一句话 —— 必须能证明: 页面拿不到 note。
console.log('▶ 2b 豁免理由的机械证据: note 确实不进页面');
{
  const regFile = path.join(ROOT, 'src', 'lib', 'law-registry.ts');
  const regText = fs.readFileSync(regFile, 'utf8');

  // (a) 页面用的视图类型 LawView 里不能有 note 字段
  const viewRe = /export\s+type\s+LawView\s*=\s*\{([\s\S]*?)\n\};/;
  const view = viewRe.exec(regText);
  if (!view) {
    bad('找不到 LawView 类型', 'law-registry.ts 的结构变了 → 「note 不进页面」这个豁免理由需要重新核对');
  } else if (/^\s*note\s*\??\s*:/m.test(view[1])) {
    bad('LawView 里出现了 note 字段', '页面视图开始带 note 了 → note 不再是内部备注, 豁免失效');
  } else {
    ok('LawView 里没有 note 字段', '页面视图拿不到内部备注');
  }

  // (b) 原始注册表不能被页面直接引用(否则 note 还是能被印出去)
  const importers = [];
  for (const f of walk(path.join(ROOT, 'src'), ['.ts', '.tsx'])) {
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    if (rel === 'src/lib/law-registry.ts') continue;
    const t = fs.readFileSync(f, 'utf8');
    if (/LAW_REGISTRY/.test(t)) importers.push(rel);
  }
  const allowed = importers.filter((r) => r === 'src/lib/legal-citation-check.ts');
  const illegal = importers.filter((r) => !allowed.includes(r));
  if (illegal.length) {
    bad('有文件直接引用了原始注册表', illegal.join(', ') + ' → 那些文件能拿到 note, 豁免理由不成立');
  } else {
    ok('原始注册表只被校验器引用', '页面侧拿不到 note');
  }
}

// ------------------------------------------------------------
// 3. 反证: 证明这条守卫不是恒绿的
// ------------------------------------------------------------
console.log('▶ 3 反证: 改坏必须报红');

// 3a. 在一个**没有豁免标记**的文件里注入中文条号 → 必须报红
{
  const target = path.join(ROOT, 'src', 'lib', 'data', 'tax-items.ts');
  const text = fs.readFileSync(target, 'utf8');
  const base = analyze(target, text);
  if (base.hits.length > 0 || base.hasMarker) {
    bad('反证前提不成立', 'tax-items.ts 本身已经有中文条号或豁免标记, 换别的文件做反证');
  } else {
    const broken = 'const __citationProbe = "《劳动合同法》第三十九条";\n' + text;
    const res = analyze(target, broken);
    const red = res.violations.some((v) => v.kind === 'no-exemption');
    if (!red) {
      bad('注入中文条号后守卫没报红', '这条守卫可能已经恒绿(证明不了它在看)');
    } else {
      ok('注入中文条号 → 守卫报红', res.violations[0].msg.slice(0, 110));
    }
  }
}

// 3b. 抽掉一个已豁免文件的标记 → 必须报红
{
  const exempt = analyses.find((a) => a.hasMarker && a.hits.length > 0);
  if (!exempt) {
    bad('找不到可用的豁免文件', '反证做不了');
  } else {
    const file = path.join(ROOT, ...exempt.rel.split('/'));
    const text = fs.readFileSync(file, 'utf8');
    const broken = text
      .split(/\r?\n/)
      .filter((l) => !l.includes(MARKER))
      .join('\n');
    const res = analyze(file, broken);
    const red = res.violations.some((v) => v.kind === 'no-exemption');
    if (!red) {
      bad('抽掉豁免标记后守卫没报红', '豁免机制可能形同虚设');
    } else {
      ok('抽掉豁免标记 → 守卫报红', exempt.rel);
    }
  }
}

// 3c. 把豁免理由清空 → 必须报红
{
  const exempt = analyses.find((a) => a.hasMarker && a.hits.length > 0 && a.reason);
  if (!exempt) {
    bad('找不到有理由的豁免文件', '反证做不了');
  } else {
    const file = path.join(ROOT, ...exempt.rel.split('/'));
    const text = fs.readFileSync(file, 'utf8');
    // 把标记那一行的**整行内容**换成光秃秃的 MARKER → 理由变空
    const markerRe = new RegExp(MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^\\r\\n]*');
    const broken = text.replace(markerRe, MARKER);
    const res = analyze(file, broken);
    const red = res.violations.some((v) => v.kind === 'empty-reason');
    if (!red) {
      bad('理由清空后守卫没报红', '豁免机制可能允许「无理由豁免」');
    } else {
      ok('豁免理由清空 → 守卫报红', exempt.rel);
    }
  }
}

// 3d. 陈旧豁免(给一个本来干净的文件加标记) → 必须报红
{
  const clean = analyses.find((a) => !a.hasMarker && a.hits.length === 0);
  if (!clean) {
    bad('找不到干净文件做反证', '反证做不了');
  } else {
    const file = path.join(ROOT, ...clean.rel.split('/'));
    const text = fs.readFileSync(file, 'utf8');
    const broken = '// ' + MARKER + ' 假理由\n' + text;
    const res = analyze(file, broken);
    const red = res.violations.some((v) => v.kind === 'stale-exemption');
    if (!red) {
      bad('陈旧豁免没报红', '豁免机制可能允许无限制挂标记');
    } else {
      ok('陈旧豁免 → 守卫报红', clean.rel);
    }
  }
}

// 3e. 抽取器必须真的抽得到东西(不是所有片段都被抽空了)
{
  const withText = analyses.filter((a) => a.hits.length > 0);
  if (withText.length < 3) {
    bad('能抽到中文条号的文件太少', '只有 ' + withText.length + ' 个 —— 抽取器可能没在跑');
  } else {
    ok('抽取器确实抽到了东西', withText.length + ' 个文件里有中文条号(都在豁免名单里)');
  }
}

console.log('');
console.log('结果: ' + passed + ' 通过, ' + failed + ' 失败');
process.exit(failed === 0 ? 0 : 1);
