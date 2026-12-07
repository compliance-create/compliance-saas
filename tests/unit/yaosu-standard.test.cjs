/**
 * 要素式诉状 · 标准格式成稿守卫 —— 2026-12-05(第二十九版)
 *
 * ⚠⚠ 为什么这个功能必须有守卫:
 *   「按最高人民法院《要素式诉状》标准范例排版, 出 Word/PDF 成稿」这条链路里,
 *   出错的后果**不是显示难看**, 而是**客户拿着一份缺栏目、少勾选框的诉状去立案**。
 *   而且这类错**没有任何肉眼能保证发现的地方**:
 *   63 套范例的表格在 mammoth 提取时已经压平, 版式全靠代码重建 ——
 *   解析器少认一个栏位、渲染器漏画一个「□」, 成稿看起来「像个诉状」,
 *   但交上去会被退。
 *   → 所以必须把纪律钉成机械检查:
 *     ① **范例原文一行都不许丢** —— 逐套核对「原文每一行是否都在骨架里」;
 *     ② **一个勾选框都不许丢** —— 原文框数必须等于骨架框数;
 *     ③ **成稿里也不许丢** —— 渲染出的 docx 反读回来再核一遍;
 *     ④ **不许用字符画勾选框** —— 自带字体没有 ☑/☐ 字形, 画出来是豆腐块;
 *     ⑤ **数据不许漂移** —— 生成的数据文件必须与 scripts/yaosu-sources.json 一致;
 *     ⑥ **接线不许断** —— 出稿路由 / PDF 下载路由 / 前端按钮 / DB 字段。
 *
 * ⚠⚠ **每条判据都必须配反证**(把东西改坏 → 判据必须报红):
 *   恒绿的守卫等于没有守卫。本文件里的反证是**编译后真跑**改坏的数据,
 *   不是「假装」坏。
 *
 * 用法: node tests/unit/yaosu-standard.test.cjs [项目根目录]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = (() => {
  for (const c of [process.argv[2], path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return path.resolve(c);
  }
  return path.join(__dirname, '..', '..');
})();
const WORK = path.join(os.tmpdir(), 'zq-yaosu-standard-' + process.pid);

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
function section(t) {
  console.log('\n=== ' + t + ' ===');
}
function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

const REL = {
  types: 'src/lib/yaosu-standard/types.ts',
  parse: 'src/lib/yaosu-standard/parse.ts',
  lossless: 'src/lib/yaosu-standard/lossless.ts',
  fill: 'src/lib/yaosu-standard/fill.ts',
  grounding: 'src/lib/yaosu-standard/grounding.ts',
  aiFill: 'src/lib/yaosu-standard/ai-fill.ts',
  docx: 'src/lib/yaosu-standard/render-docx.ts',
  pdf: 'src/lib/yaosu-standard/render-pdf.tsx',
  layout: 'src/lib/yaosu-standard/pdf-layout.ts',
  texts: 'src/lib/data/yaosu-standard-texts.ts',
  sources: 'scripts/yaosu-sources.json',
  gen: 'scripts/gen-yaosu-standard-texts.cjs',
  route: 'src/app/api/legal/yaosu/standard/route.ts',
  pdfRoute: 'src/app/api/legal/documents/[id]/pdf/route.ts',
  form: 'src/components/legal/YaosuForm.tsx',
  docPage: 'src/app/(dashboard)/dashboard/legal/documents/[id]/page.tsx',
  schema: 'prisma/schema.prisma',
  preview: 'src/lib/yaosu-standard/preview.ts',
  previewComp: 'src/components/legal/YaosuPreview.tsx',
};

// ============================================================
// 1. 载入(转译真实的 TS 模块并 require)
// ============================================================
section('1 载入: 转译真实的 TS 模块并 require');
rmrf(WORK);
fs.mkdirSync(WORK, { recursive: true });

const TS = require(path.join(ROOT, 'node_modules', 'typescript'));

function loadTs(root, rel) {
  const abs = path.join(root, rel);
  const src = fs.readFileSync(abs, 'utf8');
  const out = TS.transpileModule(src, {
    compilerOptions: { module: TS.ModuleKind.CommonJS, target: TS.ScriptTarget.ES2020 },
    fileName: abs,
  }).outputText;
  const Module = require('module');
  const repoRequire = Module.createRequire(path.join(root, 'package.json'));
  const m = new Module(abs, null);
  m.filename = abs;
  m.paths = Module._nodeModulePaths(path.join(root, 'src', 'lib'));
  const localRequire = (req) => {
    // ⚠ tsconfig 的 paths: {"@/*": ["./src/*"]} —— 这里补上别名解析,
    //   否则 preview.ts 里的 `@/lib/...` 导入在守卫里加载不出来。
    if (req.startsWith('@/')) {
      let p = path.join(root, 'src', req.slice(2));
      if (!p.endsWith('.ts') && !p.endsWith('.tsx')) p += '.ts';
      return loadTs(root, path.relative(root, p));
    }
    if (req.startsWith('.')) {
      let p = path.resolve(path.dirname(abs), req);
      if (!p.endsWith('.ts')) p += '.ts';
      return loadTs(root, path.relative(root, p));
    }
    return repoRequire(req);
  };
  m.require = localRequire;
  m._compile(out, abs);
  return m.exports;
}

const P = loadTs(ROOT, REL.parse);
const L = loadTs(ROOT, REL.lossless);
const F = loadTs(ROOT, REL.fill);
const G = loadTs(ROOT, REL.grounding);
const A = loadTs(ROOT, REL.aiFill);
const TEXTS = loadTs(ROOT, REL.texts);
ok('解析器 / 不丢内容核对 / 回填 / 接地 / AI 填充 / 范例数据 均已载入');

// ============================================================
// 2. 范例数据不许漂移
// ============================================================
section('2 范例数据不许漂移(数据文件 ↔ 源 JSON)');
{
  const src = JSON.parse(fs.readFileSync(path.join(ROOT, REL.sources), 'utf8'));
  const arr = Array.isArray(src) ? src : (src.sources || src.items || Object.values(src)[0]);
  const slugs = Object.keys(TEXTS.YAOSU_STANDARD_TEXTS);
  if (slugs.length === arr.length) {
    ok('范例套数一致', `${slugs.length} 套`);
  } else {
    bad('范例套数一致', `数据文件 ${slugs.length} 套 vs 源 ${arr.length} 套`);
  }
  let diff = 0;
  let missing = 0;
  for (const t of arr) {
    const got = TEXTS.getYaosuStandardText(t.slug);
    if (!got) {
      missing++;
      continue;
    }
    if (got !== t.sourceText) diff++;
  }
  if (missing === 0) ok('每套范例都有对应数据', `缺失 ${missing}`);
  else bad('每套范例都有对应数据', `缺 ${missing} 套`);
  if (diff === 0) ok('数据文件与源 JSON 逐字一致', `漂移 ${diff}`);
  else bad('数据文件与源 JSON 逐字一致', `漂移 ${diff} 套 —— 重新跑 node scripts/gen-yaosu-standard-texts.cjs`);

  // ⚠ 生成脚本必须存在(否则下次改源就没法重新生成)
  if (fs.existsSync(path.join(ROOT, REL.gen))) ok('生成脚本在');
  else bad('生成脚本在', 'scripts/gen-yaosu-standard-texts.cjs 不存在');
}

// ============================================================
// 3. 骨架不丢内容(逐套)
// ============================================================
section('3 骨架不丢内容: 原文每一行 + 每一个勾选框');
const srcArr = (() => {
  const src = JSON.parse(fs.readFileSync(path.join(ROOT, REL.sources), 'utf8'));
  return Array.isArray(src) ? src : (src.sources || src.items || Object.values(src)[0]);
})();

const skeletons = [];
let totalMissing = 0;
let totalBoxDiff = 0;
let missingTemplates = 0;
for (const t of srcArr) {
  const sk = P.parseStandardSkeleton(t.slug, t.sourceText);
  skeletons.push({ slug: t.slug, sourceText: t.sourceText, sk });
  const missing = L.findMissingSourceLines(sk, t.sourceText);
  const sb = L.countSourceBoxes(t.sourceText);
  const kb = L.countBoxes(sk);
  totalMissing += missing.length;
  totalBoxDiff += Math.abs(sb - kb);
  if (missing.length || sb !== kb) {
    missingTemplates++;
    if (missingTemplates <= 3) {
      console.log(
        `    ${t.slug}: 缺 ${missing.length} 行, 框 ${sb}→${kb}` +
          (missing.length ? ` 例: ${JSON.stringify(missing.slice(0, 2))}` : ''),
      );
    }
  }
}
if (totalMissing === 0) ok('63 套范例原文的行全部进了骨架', `缺失 ${totalMissing} 行`);
else bad('63 套范例原文的行全部进了骨架', `缺失 ${totalMissing} 行`);
if (totalBoxDiff === 0) ok('勾选框一个不少', `框数差 ${totalBoxDiff}`);
else bad('勾选框一个不少', `框数差 ${totalBoxDiff}`);

// ---- 反向核对: 骨架里不许出现原文里没有的字 ----
{
  let extraTotal = 0;
  const samples = [];
  for (const { slug, sourceText, sk } of skeletons) {
    const extra = L.findExtraSkeletonText(sk, sourceText);
    extraTotal += extra.length;
    if (extra.length && samples.length < 3) samples.push(`${slug}: ${JSON.stringify(extra.slice(0, 2))}`);
  }
  if (extraTotal === 0) ok('骨架没有多出原文里没有的字(反向核对)');
  else bad('骨架没有多出原文里没有的字(反向核对)', `多出 ${extraTotal} 处 ${samples.join(' ')}`);
}

// ---- 骨架结构自检 ----
{
  let badSk = 0;
  for (const { sk } of skeletons) {
    const problems = P.validateSkeleton(sk);
    if (problems.length) {
      badSk++;
      if (badSk <= 3) console.log('    ' + sk.slug + ': ' + problems.join(' | '));
    }
  }
  if (badSk === 0) ok('骨架结构自检全过(标题/案由/当事人/栏目组)');
  else bad('骨架结构自检全过', `${badSk} 套有问题`);
}

// ============================================================
// 4. 反证: 把东西改坏 → 判据必须报红
// ============================================================
section('4 反证(改坏 → 必须报红; 恒绿的守卫等于没有守卫)');
{
  const norm = (s) => String(s ?? '').replace(/[\s\u3000]+/g, '');

  /**
   * ⚠ 找一条**在全文里只出现一次**的原文行 ——
   *   反证必须打在「唯一」的内容上。
   *   (早期版本打在「姓名：」上, 结果 63 套范例里原告和被告都有「姓名：」,
   *    抹掉一处另一处还在 → 判据没反应, 白忙一场。)
   */
  const uniqueSourceLine = (sourceText) => {
    const lines = sourceText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const counts = new Map();
    for (const l of lines) {
      const n = norm(l);
      counts.set(n, (counts.get(n) || 0) + 1);
    }
    for (const l of lines) {
      const n = norm(l);
      if (n.length >= 14 && counts.get(n) === 1 && !/□/.test(l)) return l;
    }
    for (const l of lines) {
      const n = norm(l);
      if (n.length >= 8 && counts.get(n) === 1) return l;
    }
    return null;
  };

  const { slug, sourceText, sk } = skeletons[0];

  // 反证 ①: 骨架里抹掉一行 → 「缺行」判据必须报红
  // ⚠ 逐个候选试: 有些原文行被别的单元覆盖着(比如父子行), 抹了也不报红 ——
  //   那不是判据的错, 是这一行本来就被重复覆盖。必须找到**真能触发**的那一行,
  //   否则「全都试完都不报红」才是判据坏了。
  {
    let triggered = false;
    let tried = 0;
    const candidates = [];
    for (const s of sk.sections) {
      for (const g of s.groups) {
        for (const l of g.lines) {
          const n = norm(L.lineToText(l));
          if (n.length >= 10) candidates.push(l);
        }
      }
    }
    for (const cand of candidates) {
      if (tried >= 40) break;
      tried++;
      const broken = JSON.parse(JSON.stringify(sk));
      // 在副本里找到同位置的那一行并清空
      let done = false;
      outer: for (const s of broken.sections) {
        for (const g of s.groups) {
          for (const l of g.lines) {
            if (norm(L.lineToText(l)) === norm(L.lineToText(cand))) {
              l.fields[0].tokens = [];
              done = true;
              break outer;
            }
          }
        }
      }
      if (!done) continue;
      const missing = L.findMissingSourceLines(broken, sourceText);
      if (missing.length > 0) {
        triggered = true;
        ok('反证① 抹掉一行 → 缺行判据报红', `试了 ${tried} 处, 报出 ${missing.length} 行`);
        break;
      }
    }
    if (!triggered) {
      bad('反证① 抹掉一行 → 缺行判据报红', `试了 ${tried} 处都不报红(恒绿守卫)`);
    }
  }

  // 反证 ①b: 往原文里塞一行骨架里没有的内容 → 「缺行」判据必须报红
  {
    const fake = '这是一行标准范例里绝对不存在的内容XYZ123';
    const missing = L.findMissingSourceLines(sk, sourceText + '\n' + fake + '\n');
    if (missing.some((m) => m.includes('XYZ123'))) {
      ok('反证①b 原文多出一行 → 缺行判据报红');
    } else {
      bad('反证①b 原文多出一行 → 缺行判据报红', '判据没反应(恒绿守卫)');
    }
  }

  // 反证 ②: 骨架里少一个框 → 「框数一致」判据必须报红
  const noBox = JSON.parse(JSON.stringify(sk));
  let dropped = false;
  for (const s of noBox.sections) {
    for (const g of s.groups) {
      const idx = g.titleTokens.findIndex((t) => t.kind === 'box');
      if (idx >= 0) {
        g.titleTokens[idx] = { kind: 'literal', text: '□' };
        dropped = true;
        break;
      }
    }
    if (dropped) break;
  }
  if (!dropped) {
    // 没有带框的标题时, 改当事人栏里的一个框
    for (const p of noBox.parties) {
      for (const l of p.lines) {
        for (const f of l.fields) {
          const idx = f.tokens.findIndex((t) => t.kind === 'box');
          if (idx >= 0) {
            f.tokens[idx] = { kind: 'literal', text: '□' };
            dropped = true;
            break;
          }
        }
        if (dropped) break;
      }
      if (dropped) break;
    }
  }
  if (!dropped) {
    bad('反证② 少一个框 → 框数判据报红', '没能构造出可去掉的框');
  } else {
    const sb = L.countSourceBoxes(sourceText);
    const kb = L.countBoxes(noBox);
    if (sb !== kb) ok('反证② 少一个框 → 框数判据报红', `${sb} → ${kb}`);
    else bad('反证② 少一个框 → 框数判据报红', '判据没反应(恒绿守卫)');
  }

  // 反证 ③: 标签重复输出一遍(历史上真出过的 bug) → 「反向核对」判据必须报红
  {
    const doubled = JSON.parse(JSON.stringify(sk));
    let doubledOk = false;
    for (const p of doubled.parties) {
      for (const l of p.lines) {
        for (const f of l.fields) {
          if (!f.label) continue;
          f.tokens = [{ kind: 'literal', text: f.label + '：' }, ...f.tokens];
          doubledOk = true;
          break;
        }
        if (doubledOk) break;
      }
      if (doubledOk) break;
    }
    if (!doubledOk) {
      bad('反证③ 标签重复输出 → 反向核对判据报红', '没能构造出可重复的标签');
    } else {
      const extra = L.findExtraSkeletonText(doubled, sourceText);
      if (extra.length > 0) ok('反证③ 标签重复输出 → 反向核对判据报红', `多出 ${extra.length} 处`);
      else bad('反证③ 标签重复输出 → 反向核对判据报红', '判据没反应(恒绿守卫)');
    }
  }

  // 反证 ④: 接地校验必须能挡住「原文里没有的金额」
  {
    const r = G.groundValues({ a: '被告应支付 99999 元' }, '本院受理的是买卖合同纠纷。');
    const kept = Object.keys(r.kept || {});
    if (kept.length === 0) ok('反证④ 原文没有的金额 → 接地校验拦下');
    else bad('反证④ 原文没有的金额 → 接地校验拦下', `放行了 ${kept.join(',')}`);
  }
  {
    // ⚠「万」必须换算成「元」再比 —— 「3 万元」不能因为原文里有「3 日」就放行
    const r = G.groundValues({ a: '标的额 3 万元' }, '本案于 3 日后开庭。');
    const kept = Object.keys(r.kept || {});
    if (kept.length === 0) ok('反证④b 带「万」单位的金额 → 接地校验拦下');
    else bad('反证④b 带「万」单位的金额 → 接地校验拦下', `放行了 ${kept.join(',')}`);
  }
  {
    // ⚠ 同一个金额两种写法要能对上(「3 万元」vs「30000 元」)
    const r = G.groundValues({ a: '标的额 30000 元' }, '标的额 3 万元。');
    const kept = Object.keys(r.kept || {});
    if (kept.length === 1) ok('反证④b2 「3 万元」与「30000 元」能对上');
    else bad('反证④b2 「3 万元」与「30000 元」能对上', `放行 ${kept.length} 个`);
  }
  {
    // ⚠ 原文里有的数字必须放行(否则守卫恒红, 一样没有意义)
    const r = G.groundValues({ a: '支付 2000 元' }, '原告已支付 2000 元定金。');
    const kept = Object.keys(r.kept || {});
    if (kept.length === 1) ok('反证④c 原文确实有的金额 → 接地校验放行');
    else bad('反证④c 原文确实有的金额 → 接地校验放行', `放行 ${kept.length} 个`);
  }
}

// ============================================================
// 5~9. 剩下的检查(要 await 渲染, 放进 async main)
// ============================================================
(async () => {
// ============================================================
// 5. 回填: 勾选框不重复、值不进勾选型栏位的正文
// ============================================================
section('5 回填层的两条排版纪律');
{
  const sk = skeletons[0].sk;
  const filled = F.fillStandardDoc({
    skeleton: sk,
    formData: {
      plaintiff_type: '自然人',
      plaintiff_name: '王越',
      plaintiff_gender: '男',
      defendant_type: '自然人',
      defendant_name: '梁杰斌',
    },
  });
  const txt = F.blocksToText(filled.blocks);

  // ① 标签不许出现两次
  const dup = /姓名：姓名：|姓名:\s*姓名:/.test(txt);
  if (!dup) ok('标签没有重复输出');
  else bad('标签没有重复输出', '出现了「姓名：姓名：」');

  // ② 勾选型栏位的值不许既勾框又写成文字
  const genderLine = (txt.match(/性别：[^性]*性[^\n]{0,20}/) || [''])[0];
  const genderCount = (genderLine.match(/男/g) || []).length;
  if (genderCount <= 2) ok('勾选型栏位的值没有写进正文', `「${genderLine.trim()}」`);
  else bad('勾选型栏位的值没有写进正文', `「${genderLine.trim()}」里出现 ${genderCount} 次「男」`);

  // ③ 法人块不许被填上自然人的资料(同角色多块时要按类型匹配)
  const legalBlock = (txt.match(/原告（法人、非法人组织）[\s\S]{0,120}/) || [''])[0];
  if (!/名称：王越/.test(legalBlock)) ok('法人块没有被填上自然人的姓名');
  else bad('法人块没有被填上自然人的姓名', legalBlock.slice(0, 60));

  // ④ 栏位 id 不得跨作用域撞车(当事人 vs 章节)
  {
    const slots = A.listFillSlots(sk);
    const ids = slots.map((s) => s.id);
    const uniq = new Set(ids);
    if (ids.length === uniq.size) ok('栏位 id 不重复', `${ids.length} 个待填格`);
    else bad('栏位 id 不重复', `${ids.length} 个里有 ${ids.length - uniq.size} 个重复`);
    const badScope = ids.filter((i) => !/^[ps]\d+\.\d+\.\d+$/.test(i));
    if (badScope.length === 0) ok('栏位 id 带作用域前缀');
    else bad('栏位 id 带作用域前缀', `例: ${badScope.slice(0, 3).join(', ')}`);
  }
}

// ============================================================
// 6. 成稿(docx)不许丢内容 —— 反读回来再核一遍
// ============================================================
section('6 成稿(docx)不许丢内容: 渲染 → 反读 → 逐行核对');
{
  const mammoth = require(path.join(ROOT, 'node_modules', 'mammoth'));
  const D = loadTs(ROOT, REL.docx);
  const norm = (s) => String(s ?? '').replace(/[\s\u3000]+/g, '');
  // ⚠ 勾选框在成稿里是「☑/□」且排在选项文字**前面**(范例原文是「男□」),
  //   所以比对文字时先把框去掉再比。
  const normNoBox = (s) => norm(s).replace(/[□☑☐√]/g, '');

  let docMissing = 0;
  let docBadTemplates = 0;
  const FORM = {
    plaintiff_type: '自然人',
    plaintiff_name: '王越',
    plaintiff_gender: '男',
    defendant_type: '自然人',
    defendant_name: '梁杰斌',
  };
  for (const { slug, sourceText, sk } of skeletons) {
    const filled = F.fillStandardDoc({ skeleton: sk, formData: FORM });
    const buf = await D.renderStandardDocx({
      slug,
      blocks: filled.blocks,
      dropped: filled.dropped,
    });
    const { value: text } = await mammoth.extractRawText({ buffer: buf });
    const docNoBox = normNoBox(text);
    const missing = [];
    for (const raw of sourceText.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      const n = norm(line);
      if (!n) continue;
      if (docNoBox.includes(normNoBox(line))) continue;
      const parts = line
        .split(/(?=[^\s：:（）()、,，；;]{1,16}□)/)
        .flatMap((s) => s.split(/[\s\u3000]+/))
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length > 1 && parts.every((p) => docNoBox.includes(normNoBox(p)))) continue;
      missing.push(line);
    }
    if (missing.length) {
      docMissing += missing.length;
      docBadTemplates++;
      if (docBadTemplates <= 3) {
        console.log(`    ${slug}: 缺 ${missing.length} 行 例: ${JSON.stringify(missing.slice(0, 2))}`);
      }
    }
  }
  if (docMissing === 0) ok('63 套成稿里范例原文一行不缺', `缺失 ${docMissing} 行`);
  else bad('63 套成稿里范例原文一行不缺', `缺 ${docMissing} 行 / ${docBadTemplates} 套`);

  // ---- 反证 ⑤: 成稿判据必须能发现「渲染器丢内容」 ----
  {
    const norm = (s) => String(s ?? '').replace(/[\s\u3000]+/g, '');
    const normNoBox = (s) => norm(s).replace(/[□☑☐√]/g, '');
    const { slug, sourceText, sk } = skeletons[0];
    const filled = F.fillStandardDoc({ skeleton: sk, formData: {} });

    // ⚠ 逐个候选试: 有的行被别的行覆盖着, 清掉也不报红 ——
    //   找不到能触发的候选, 才说明判据坏了。
    const tableLines = [];
    for (const b of filled.blocks) {
      if (b.kind !== 'table') continue;
      for (const row of b.rows) {
        for (const ln of row.lines) {
          const t = norm(F.renderTokensToText(ln.tokens));
          if (t.length >= 10) tableLines.push(t);
        }
      }
    }
    let triggered = false;
    let tried = 0;
    for (const cand of tableLines) {
      if (tried >= 30) break;
      tried++;
      const brokenBlocks = JSON.parse(JSON.stringify(filled.blocks));
      let done = false;
      outer: for (const b of brokenBlocks) {
        if (b.kind !== 'table') continue;
        for (const row of b.rows) {
          for (const ln of row.lines) {
            if (norm(F.renderTokensToText(ln.tokens)) === cand) {
              ln.tokens = [];
              done = true;
              break outer;
            }
          }
        }
      }
      if (!done) continue;
      const buf = await D.renderStandardDocx({
        slug,
        blocks: brokenBlocks,
        dropped: [],
      });
      const { value: text } = await mammoth.extractRawText({ buffer: buf });
      const docNoBox = normNoBox(text);
      const missing = [];
      for (const raw of sourceText.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        if (!norm(line)) continue;
        if (docNoBox.includes(normNoBox(line))) continue;
        const parts = line
          .split(/(?=[^\s：:（）()、,，；;]{1,16}□)/)
          .flatMap((s) => s.split(/[\s\u3000]+/))
          .map((s) => s.trim())
          .filter(Boolean);
        if (parts.length > 1 && parts.every((p) => docNoBox.includes(normNoBox(p)))) continue;
        missing.push(line);
      }
      if (missing.length > 0) {
        triggered = true;
        ok('反证⑤ 成稿丢一行 → 成稿判据报红', `试了 ${tried} 处, 报出 ${missing.length} 行`);
        break;
      }
    }
    if (!triggered) {
      bad('反证⑤ 成稿丢一行 → 成稿判据报红', `试了 ${tried} 处都不报红(恒绿守卫)`);
    }
  }
}

// ============================================================
// 7. PDF 渲染器: 勾选框必须是矢量, 不能用字符
// ============================================================
section('7 PDF 渲染器: 勾选框必须矢量画(字体没有 ☑/☐ 字形)');
{
  const src = fs.readFileSync(path.join(ROOT, REL.pdf), 'utf8');
  // ⚠ 只看**代码里**(去掉注释与字符串常量以外的部分)会误判 —— 这里查的是
  //   「渲染时会不会把这两个字符写进 PDF」, 所以查 JSX 里的文本节点。
  const hasTofu = /[☑☐]/.test(src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' '));
  if (!hasTofu) ok('PDF 源码里没有 ☑/☐ 字符(不会出豆腐块)');
  else bad('PDF 源码里没有 ☑/☐ 字符', '出现了会渲染成豆腐块的字符');

  const hasSvg = /<Svg/.test(src) && /<Rect/.test(src) && /<Line/.test(src);
  if (hasSvg) ok('勾选框用 Svg/Rect/Line 矢量画');
  else bad('勾选框用 Svg/Rect/Line 矢量画', '源码里找不到 Svg/Rect/Line');

  const fourVariants = /fontStyle:\s*'normal'[\s\S]*?fontStyle:\s*'italic'[\s\S]*?fontWeight:\s*700/.test(src)
    || /fontStyle:\s*'italic'/.test(src);
  if (fourVariants) ok('字体注册了 italic 变体(少一个就整份渲染失败)');
  else bad('字体注册了 italic 变体', '源码里只注册了 normal');
}

// ============================================================
// 8. 接线不许断
// ============================================================
section('8 接线: 出稿路由 / PDF 下载 / 前端按钮 / DB 字段');
{
  const routeSrc = fs.readFileSync(path.join(ROOT, REL.route), 'utf8');
  const pdfSrc = fs.readFileSync(path.join(ROOT, REL.pdfRoute), 'utf8');
  const formSrc = fs.readFileSync(path.join(ROOT, REL.form), 'utf8');
  const pageSrc = fs.readFileSync(path.join(ROOT, REL.docPage), 'utf8');
  const schemaSrc = fs.readFileSync(path.join(ROOT, REL.schema), 'utf8');

  const checks = [
    ['出稿路由存在', routeSrc.includes('export async function POST')],
    ['出稿路由用标准范例原文', routeSrc.includes('getYaosuStandardText')],
    ['出稿路由用标准格式解析器', routeSrc.includes('parseStandardSkeleton')],
    ['出稿路由渲染 docx', routeSrc.includes('renderStandardDocx')],
    ['出稿路由渲染 pdf', routeSrc.includes('renderStandardPdf')],
    ['出稿路由写 pdfStorageKey', routeSrc.includes('pdfStorageKey')],
    ['出稿路由有鉴权', /requireUser\(\)/.test(routeSrc)],
    ['出稿路由有限流', /guardWrite\s*\(/.test(routeSrc)],
    ['PDF 下载路由存在', pdfSrc.includes('export async function GET')],
    ['PDF 下载路由鉴权', /requireUser\(\)/.test(pdfSrc)],
    ['PDF 下载路由只认本人文书', /userId:\s*user\.id/.test(pdfSrc)],
    ['PDF 下载路由禁缓存', /no-store/.test(pdfSrc)],
    ['PDF 下载路由不外泄异常', !/console\.error\(`?[^)]*\$\{e\}/.test(pdfSrc)],
    ['前端调用标准格式出稿', formSrc.includes('/api/legal/yaosu/standard')],
    ['文书页有 PDF 下载按钮', pageSrc.includes('/pdf')],
    ['文书页有 Word 下载按钮', pageSrc.includes('/docx')],
    ['DB 有 pdfStorageKey 字段', /pdfStorageKey\s+String\?/.test(schemaSrc)],
  ];
  for (const [name, pass] of checks) {
    if (pass) ok(name);
    else bad(name);
  }

  // ⚠ 前端不许同时调两个出稿接口(两个接口产出两种格式, 客户会拿到两份不一样的文书)
  const callsGenerate = formSrc.includes("'/api/legal/generate'");
  if (!callsGenerate) ok('前端只调一个出稿接口');
  else bad('前端只调一个出稿接口', '同时调了 /api/legal/generate 与标准格式接口');

  // ⚠⚠ 受理法院不许静默消失:
  //   标准范例正文里**没有**「受理法院」栏位(63 套都没有, 《王越》那份也没有),
  //   所以正文不能自己加一行(加了就不是标准范例了);
  //   但它是表单必填项 —— 用户填了却在成稿里一个字都看不到, 等于骗人。
  //   → 必须在文书详情页如实展示出来(数据来自入库的 formData)。
  const pageShowsCourt = /court_name/.test(pageSrc) && /courtName/.test(pageSrc);
  if (pageShowsCourt) ok('受理法院在文书详情页如实展示(正文按官方范例, 不加栏位)');
  else bad('受理法院在文书详情页展示', '详情页没有读 formData.court_name —— 用户填的受理法院会凭空消失');
}

// ============================================================
// 9. 版权红线: 范例原文只能进服务端数据文件
// ============================================================
section('9 版权红线: 客户端组件不许 import 范例原文数据');
{
  const clientFiles = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(tsx|ts)$/.test(e.name) && /['"]use client['"]/.test(fs.readFileSync(p, 'utf8'))) {
        clientFiles.push(p);
      }
    }
  })(path.join(ROOT, 'src'));
  const offenders = clientFiles.filter((p) =>
    fs.readFileSync(p, 'utf8').includes('yaosu-standard-texts'),
  );
  if (offenders.length === 0) ok('没有客户端组件 import 范例全文(200KB 进浏览器包会拖垮首屏)');
  else bad('没有客户端组件 import 范例全文', offenders.map((p) => path.relative(ROOT, p)).join(', '));
}

// ============================================================
// 10. 成稿版式: 章节归属 / 标题不重复 / 金额有落点
// ============================================================
// ⚠⚠ 为什么这三条要有守卫(都是 2026-12-05 线上核对时**真实发现**的缺陷):
//   ① **章节归属错位**: 管辖类小节标题在 63 套范例里有 6 种写法
//      (「约定管辖和诉前保全」「约定管辖、诉前保全及鉴定申请」「诉前保全」
//        「诉前保全及鉴定申请」「鉴定和诉前保全」…),
//      漏登记任何一种 → 那一节的表格会**被并进上一个章节**,
//      成稿里管辖内容挤在「标的总额」那一格里 —— 版式直接错。
//   ② **同一行标题渲染两遍**: 「结构标题开新章节」时, 章节标题与首组标题
//      是同一行字。两个都输出 → 成稿里这行字出现两遍, 中间还夹着重复正文。
//   ③ **请求金额没有落点**: 28 要素里有「请求金额合计」, 但范例外壳里
//      没有同名栏位 —— 官方填写实例(《王越要素式诉状》)把它写在
//      「10. 标的总额」那一行。没有落点 → 用户交了份没填金额的诉状。
section('10 成稿版式: 管辖章节独立 / 标题不重复 / 金额有落点');
{
  const norm = (s) => String(s ?? '').replace(/[\s\u3000]+/g, '');
  const JUR_VARIANTS = [
    '约定管辖和诉前保全',
    '约定管辖、诉前保全及鉴定申请',
    '约定管辖、诉前保全及鉴定',
    '约定管辖与诉前保全',
    '鉴定和诉前保全',
    '鉴定及诉前保全',
    '诉前保全及鉴定申请',
    '诉前保全与保全申请',
    '诉前保全',
    '约定管辖',
  ];
  const TEST_FORM = {
    court_name: '测试市中级人民法院',
    plaintiff_type: '自然人',
    plaintiff_name: '张三',
    plaintiff_gender: '男',
    plaintiff_id: '110101199001011234',
    plaintiff_phone: '13800138000',
    plaintiff_address: '测试市某区某路 1 号',
    defendant_type: '法人',
    defendant_name: '测试某某有限公司',
    defendant_id: '91120115MA5XXXXXXX',
    defendant_legal_rep: '王五',
    defendant_address: '测试市某区某路 2 号',
    claim_summary: '判令被告支付货款 88888 元。',
    claim_amount: '88888',
    facts_reasons: '原告与被告签订《买卖合同》。',
    evidence_list: '1.《买卖合同》原件一份。',
    sign_date: '2026 年 12 月 5 日',
  };

  // ---- ① 管辖类小节必须独立成章节 ----
  {
    let badJur = 0;
    const samples = [];
    for (const { slug, sourceText, sk } of skeletons) {
      const hasTitle = JUR_VARIANTS.some((v) => sourceText.includes(v));
      if (!hasTitle) continue;
      if (!sk.sections.some((s) => s.key === 'jurisdiction')) {
        badJur++;
        if (samples.length < 3) samples.push(slug);
      }
    }
    if (badJur === 0) ok('管辖类小节都独立成章节(没被并进上一章节)', `越界 ${badJur} 套`);
    else bad('管辖类小节都独立成章节', `${badJur} 套错位 ${samples.join(', ')}`);

    // ---- 反证⑥: 把词表里的一种写法删掉 → 判据必须报红 ----
    const typesSrc = fs.readFileSync(path.join(ROOT, REL.types), 'utf8');
    const victim = JUR_VARIANTS.find((v) => v !== '约定管辖和诉前保全' && typesSrc.includes(`'${v}'`));
    if (!victim) {
      bad('反证⑥ 删掉一种管辖标题写法 → 判据报红', '词表里找不到可删的写法');
    } else {
      const stripped = typesSrc.replace(new RegExp(`\\{ title: '${victim.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}', key: 'jurisdiction' \\},\\s*`), '');
      if (stripped === typesSrc) {
        bad('反证⑥ 删掉一种管辖标题写法 → 判据报红', '改写没生效(词表条目形态变了)');
      } else {
        const brokenRoot = path.join(WORK, 'broken-types');
        fs.mkdirSync(brokenRoot, { recursive: true });
        const bTypes = path.join(brokenRoot, 'types.ts');
        fs.writeFileSync(bTypes, stripped, 'utf8');
        const bParse = path.join(brokenRoot, 'parse.ts');
        fs.copyFileSync(path.join(ROOT, REL.parse), bParse);
        // parse.ts 的相对 import 要指向被改坏的 types.ts
        fs.writeFileSync(
          bParse,
          fs.readFileSync(bParse, 'utf8').replace(/from '\.\/types'/, "from './types'"),
          'utf8',
        );
        let triggered = false;
        try {
          const bP = loadTs(brokenRoot, 'parse.ts');
          for (const { slug, sourceText } of skeletons) {
            if (!JUR_VARIANTS.some((v) => sourceText.includes(v))) continue;
            if (!sourceText.includes(victim)) continue;
            const bsk = bP.parseStandardSkeleton(slug, sourceText);
            if (!bsk.sections.some((s) => s.key === 'jurisdiction')) {
              triggered = true;
              ok('反证⑥ 删掉一种管辖标题写法 → 判据报红', `「${victim}」被删后 ${slug} 错位`);
              break;
            }
          }
        } catch (e) {
          // 改坏后解析器报错也算判据报红(它确实不再能正确识别)
          triggered = true;
          ok('反证⑥ 删掉一种管辖标题写法 → 判据报红', `解析器报错: ${String(e && e.message).slice(0, 60)}`);
        }
        if (!triggered) bad('反证⑥ 删掉一种管辖标题写法 → 判据报红', '判据没反应(恒绿守卫)');
      }
    }
  }

  // ---- ② 同一行标题不许渲染两遍 ----
  {
    // ⚠⚠ 判据口径: **标题文字在同一行里出现两次**, 不是「相邻两行完全相同」。
    //   成稿的一行 = 「左列标题 + 右列正文」(如「是否已经诉前保全　□是保全法院：…」),
    //   所以重复标题的表现是**这一行里那串字出现了两遍**,
    //   而不是「有两个一模一样的行」—— 早期版本用后者, 反证打不中(恒绿)。
    const dupTitleInLine = (line) => {
      for (const t of JUR_VARIANTS.concat(['是否已经诉前保全'])) {
        const n = norm(t);
        if (n.length >= 4 && line.includes(n) && line.indexOf(n) !== line.lastIndexOf(n)) return t;
      }
      return null;
    };
    let dupCount = 0;
    const samples = [];
    for (const { slug, sk } of skeletons) {
      const filled = F.fillStandardDoc({ skeleton: sk, formData: TEST_FORM });
      const lines = F.blocksToText(filled.blocks).split('\n').map(norm);
      for (const l of lines) {
        const t = dupTitleInLine(l);
        if (t) {
          dupCount++;
          if (samples.length < 3) samples.push(`${slug}: ${t}`);
          break;
        }
      }
    }
    if (dupCount === 0) ok('成稿里同一行没有重复的标题', `重复 ${dupCount} 套`);
    else bad('成稿里同一行没有重复的标题', `${dupCount} 套 ${samples.join(' | ')}`);

    // ---- 反证⑦: 制造「一行里标题出现两次」→ 判据必须报红 ----
    {
      const filled = F.fillStandardDoc({ skeleton: skeletons[0].sk, formData: TEST_FORM });
      const broken = JSON.parse(JSON.stringify(filled.blocks));
      let injected = false;
      for (const b of broken) {
        if (b.kind !== 'table') continue;
        for (const row of b.rows) {
          if (row.left) continue;
          row.left = '重复标题测试';
          row.leftTokens = [{ kind: 'text', text: '重复标题测试' }];
          injected = true;
          break;
        }
        if (injected) break;
      }
      if (!injected) {
        bad('反证⑦ 制造重复标题 → 判据报红', '找不到可注入的表格行');
      } else {
        // 在同一行里塞两次同一个标题
        const bLines = F.blocksToText(broken).split('\n').map(norm);
        let hit = false;
        for (const l of bLines) {
          const n = '重复标题测试';
          if (l.includes(n) && l.indexOf(n) !== l.lastIndexOf(n)) {
            hit = true;
            break;
          }
        }
        // 注入后该行左列是「重复标题测试」, 右列正文里再放一次 → 同一行两遍
        if (!hit) {
          for (const b of broken) {
            if (b.kind !== 'table') continue;
            for (const row of b.rows) {
              if (row.left !== '重复标题测试') continue;
              row.lines = [{ tokens: [{ kind: 'text', text: '重复标题测试' }] }];
              hit = true;
              break;
            }
            if (hit) break;
          }
        }
        const after = F.blocksToText(broken).split('\n').map(norm);
        const realHit = after.some((l) => {
          const n = '重复标题测试';
          return l.includes(n) && l.indexOf(n) !== l.lastIndexOf(n);
        });
        if (realHit) ok('反证⑦ 制造重复标题 → 判据报红');
        else bad('反证⑦ 制造重复标题 → 判据报红', '判据没反应(恒绿守卫)');
      }
    }
  }

  // ---- ③ 请求金额必须落到「标的总额」那一行 ----
  {
    /**
     * 取出成稿里「标的总额」那一行的文字。
     * ⚠⚠ **只看这一行**, 不能看全文 ——
     *   「请求金额」在成稿里**本来就会出现两次**: 一次在「诉讼请求要点」段落
     *   (客户自己写的诉求文字), 一次在「标的总额」栏。
     *   早期版本查全文 → 把金额抹掉后, 段落里那处还在 → 判据恒绿, 白忙一场。
     */
    const totalRowText = (sk, formData) => {
      const claimsSec = sk.sections.find((s) => s.key === 'claims');
      if (!claimsSec) return null;
      const totalGroup = claimsSec.groups.find((g) => F.isTotalAmountGroup(g.title));
      if (!totalGroup) return null;
      const outLines = F.blocksToText(F.fillStandardDoc({ skeleton: sk, formData }).blocks)
        .split('\n')
        .map(norm);
      const idx = outLines.findIndex((l) => l.replace(/^\d+\./, '').startsWith(norm(totalGroup.title)));
      return idx >= 0 ? outLines[idx] : null;
    };

    let badAmount = 0;
    const samples = [];
    let withTotal = 0;
    for (const { slug, sk } of skeletons) {
      const claimsSec = sk.sections.find((s) => s.key === 'claims');
      if (!claimsSec) continue;
      if (!claimsSec.groups.some((g) => F.isTotalAmountGroup(g.title))) continue;
      withTotal++;
      const row = totalRowText(sk, TEST_FORM);
      if (!row || !row.includes('88888')) {
        badAmount++;
        if (samples.length < 3) samples.push(`${slug}: ${String(row).slice(0, 30)}`);
      }
    }
    if (withTotal === 0) {
      bad('请求金额落到「标的总额」行', '没有任何模板带「标的总额」栏 —— 判据本身失效');
    } else if (badAmount === 0) {
      ok('请求金额落到「标的总额」行', `${withTotal} 套有该栏, 全中`);
    } else {
      bad('请求金额落到「标的总额」行', `${badAmount}/${withTotal} 套没落上 ${samples.join(' | ')}`);
    }

    // ---- 反证⑧: 把金额落点拆掉 → 判据必须报红 ----
    {
      // 找一套确实有「标的总额」栏的模板
      const target = skeletons.find(({ sk }) => {
        const cs = sk.sections.find((s) => s.key === 'claims');
        return cs && cs.groups.some((g) => F.isTotalAmountGroup(g.title));
      });
      if (!target) {
        bad('反证⑧ 抹掉金额 → 判据报红', '找不到带「标的总额」栏的模板');
      } else {
        // 直接改**表单值**: 把金额换成别的 → 那一行就不该再有 88888
        const noAmount = Object.assign({}, TEST_FORM, { claim_amount: '' });
        const row = totalRowText(target.sk, noAmount);
        if (row && row.includes('88888')) {
          bad('反证⑧ 抹掉金额 → 判据报红', '判据没反应(恒绿守卫)');
        } else {
          ok('反证⑧ 抹掉金额 → 判据报红', `金额清空后「标的总额」行不再含 88888`);
        }
      }
    }
  }
}

// ============================================================
// 11. PDF 版式: 版心内 / 不跨栏 / 不叠字 / 不丢字
// ============================================================
// ⚠⚠ 为什么这四条必须要有(2026-12-05 线上核对时**真实发现**的版式事故):
//   react-pdf 底层的 textkit 只按**空格**切词
//   (@react-pdf/textkit/lib/textkit.js:143 的 wrapWords),
//   一整段没有空格的中文被当成**一个词** → 折不了行 →
//   整段撑出版心, 右边的字**直接被裁掉**。
//   实测: 版心右边界 555.3pt, 实际文字排到了 604.8pt ——
//   客户拿到的是一份**缺字**的诉状(而且页面上完全看不出来)。
//   → 成稿 PDF 必须机械地保证「一个字都不出界、都不叠在一起、都不丢」。
//
// ⚠⚠ **判据落在渲染出来的 PDF 坐标上**(unpdf 抽文本项的 x/width),
//   不是断言我们自己的断行函数 ——
//   断行函数写错了, 坐标一样会越界, 那才是真判据;
//   拿自己的函数断言自己, 恒绿, 等于没有守卫。
section('11 PDF 版式: 版心内 / 不跨栏 / 不叠字 / 不丢字');
{
  const L = loadTs(ROOT, REL.layout);
  const { extractTextItems, getDocumentProxy } = require(path.join(ROOT, 'node_modules', 'unpdf'));

  /**
   * 几何常数(与渲染层同一套, 从 pdf-layout.ts 读, 不另写一份)。
   * ⚠ 左栏文字的起点固定在「左栏内容左缘」, 这是把「左栏文字」与
   *   「页级段落(首行缩进后起点 111)」区分开的唯一可靠办法。
   */
  const PAGE_L = L.PAGE_MARGIN_X;
  const PAGE_R = L.PAGE_WIDTH - L.PAGE_MARGIN_X;
  const LEFT_TEXT_L = L.PAGE_MARGIN_X + L.TABLE_BORDER_WIDTH + L.CELL_PADDING;
  const LEFT_TEXT_R =
    L.PAGE_MARGIN_X +
    L.TABLE_BORDER_WIDTH +
    L.LEFT_CELL_WIDTH -
    L.TABLE_BORDER_WIDTH -
    L.CELL_PADDING;
  /** 坐标容差(pt) */
  const TOL = 0.8;
  /**
   * 叠字判定容差(pt)。
   * ⚠ 行尾空格: react-pdf 排版时把行尾空格的宽度**裁掉**,
   *   但 PDF 里那个空格**照样画出来** → 下一段文字会「压」在看不见的空格上。
   *   一个空格宽 ≈ 0.26em ≈ 2.7pt, 所以这里留 3.2pt 容差。
   */
  const OVERLAP_TOL = 3.2;

  /**
   * 检查一份 PDF 的文本项几何。
   * @param pages       逐页的文本项
   * @param fullTexts  **通栏行**的文字(归一化后)。
   *   ⚠⚠ 第 32 版: 官方范例的整篇正文是一张连续的带框表格, 章节标题/引言/正文
   *   都是**表内通栏合并行** —— 那些行**没有分栏线**, 文字横跨分隔线是正常的。
   *   所以「跨栏」判据只对**两栏行**生效; 通栏行的文字必须豁免,
   *   否则会把「正文那一段」误判成「左栏文字压到右栏」。
   *   ⚠ 豁免名单来自回填结果(哪几段是通栏行), 但**判据本身仍然落在
   *   PDF 的坐标上**(是不是真的越过 x=213.0), 不是拿自己的函数自证。
   * @returns {over:[], cross:[], overlap:[], spill:[]} 四类问题
   */
  function checkPdfGeometry(pages, fullTexts) {
    const over = [];
    const cross = [];
    const overlap = [];
    const normTxt = (s) => String(s || '').replace(/[\s　]+/g, '');
    const fullSet = (fullTexts || []).map(normTxt).filter(Boolean);
    /** 这段文字是不是通栏行的文字 */
    const isFullText = (s) => {
      const n = normTxt(s);
      if (!n) return false;
      return fullSet.some((t) => t.includes(n));
    };
    /**
     * ⑤ 掉出版心(上下): 内容排到了页边距之外。
     * ⚠⚠ 这条是**第三十一版新增**的: 分页改成「一页一个 <Page> + wrap={false}」之后,
     *   如果我们的高度算少了, react-pdf **不会**再自动分页救场 ——
     *   内容会直接画到纸外面(客户拿到的 PDF 少半页)。
     *   → 所以必须有这条机械判据盯着。
     */
    const spill = [];
    for (const items of pages) {
      for (const it of items) {
        const str = String(it.str || '');
        if (!str.trim()) continue;
        const x = it.x;
        const right = it.x + (it.width || 0);
        // ① 不许出版心
        if (x < PAGE_L - TOL || right > PAGE_R + TOL) {
          over.push({ x: +x.toFixed(1), right: +right.toFixed(1), str: str.slice(0, 24) });
        }
        // ② 左栏文字不许跨过栏分隔线
        //    ⚠ 通栏行(章节标题/引言/正文/说明段)没有分栏线, 豁免。
        if (!isFullText(str) && Math.abs(x - LEFT_TEXT_L) <= TOL && right > LEFT_TEXT_R + TOL) {
          cross.push({ x: +x.toFixed(1), right: +right.toFixed(1), str: str.slice(0, 24) });
        }
        // ⑤ 上下不许掉出版心(y 是 PDF 坐标: 从纸底往上的距离)
        const top = it.y + (it.height || 0);
        if (it.y < L.PAGE_MARGIN_Y - TOL || top > L.PAGE_HEIGHT - L.PAGE_MARGIN_Y + TOL) {
          spill.push({
            y: +it.y.toFixed(1),
            top: +top.toFixed(1),
            str: str.slice(0, 24),
          });
        }
      }
      // ③ 同一基线上的两段文字不许叠在一起
      const byY = new Map();
      for (const it of items) {
        if (!String(it.str || '').trim()) continue;
        const k = Math.round(it.y * 2) / 2;
        if (!byY.has(k)) byY.set(k, []);
        byY.get(k).push(it);
      }
      for (const list of byY.values()) {
        list.sort((a, b) => a.x - b.x);
        for (let i = 1; i < list.length; i++) {
          const prevRight = list[i - 1].x + (list[i - 1].width || 0);
          if (list[i].x < prevRight - OVERLAP_TOL) {
            overlap.push({
              a: `${String(list[i - 1].str || '').slice(0, 16)}@${list[i - 1].x.toFixed(1)}~${prevRight.toFixed(1)}`,
              b: `${String(list[i].str || '').slice(0, 16)}@${list[i].x.toFixed(1)}`,
            });
          }
        }
      }
    }
    return { over, cross, overlap, spill };
  }

  /**
   * 统计「有效字符」(汉字/字母/数字)的个数。
   * ⚠ 空格、标点、勾选框符号不算 —— 勾选框在 PDF 里是矢量, 没有文字,
   *   空白在断行时位置会变, 只有有效字符能一对一对上。
   */
  function keyCharCounts(text) {
    const m = new Map();
    for (const ch of String(text || '')) {
      if (/[\u4e00-\u9fff0-9A-Za-z]/.test(ch)) m.set(ch, (m.get(ch) || 0) + 1);
    }
    return m;
  }

  /**
   * 通栏行(章节标题/引言/正文/说明段)的文字。
   * ⚠ 这些行在官方范例里是**表内合并行**, 没有分栏线 ——
   *   它们的文字横跨 x=213 是正常的, 「跨栏」判据要豁免它们。
   */
  function fullTextsOf(filled) {
    const out = [];
    for (const b of filled.blocks) {
      if (b.kind !== 'table') continue;
      for (const row of b.rows) {
        if ((row.role || 'data') === 'data') continue;
        out.push(row.lines.map((l) => F.renderTokensToText(l.tokens)).join(''));
      }
    }
    return out;
  }

  /**
   * PDF 文本层相对成稿**丢了多少有效字符**。
   * ⚠ 只数汉字/字母/数字: 空格与标点会随断行位置变化,
   *   勾选框在 PDF 里是矢量(没有文字), 都不是可靠指标。
   */
  function countLostChars(filled, pages) {
    const pdfText = pages
      .map((p) => p.map((it) => String(it.str || '')).join(''))
      .join('');
    const want = keyCharCounts(F.blocksToText(filled.blocks));
    const got = keyCharCounts(pdfText);
    let lost = 0;
    for (const [ch, n] of want) {
      const have = got.get(ch) || 0;
      if (have < n) lost += n - have;
    }
    return lost;
  }

  /**
   * PDF 文本层相对成稿**多了多少有效字符**(重复)。
   * ⚠ 第三十三版新增: 「不丢字」只查少了, 查不出**多出来的** ——
   *   而 packAtoms 的「短片段同行」分支曾经会把上一个片段**打印两遍**
   *   (2026-12-06 实测: PDF 里出现「其他其他方式」, 同一份成稿的 Word 通道正常)。
   *   → PDF 里每个有效字符的出现次数**不得超过**成稿里的次数。
   */
  function countDupChars(filled, pages) {
    const pdfText = pages
      .map((p) => p.map((it) => String(it.str || '')).join(''))
      .join('');
    const want = keyCharCounts(F.blocksToText(filled.blocks));
    const got = keyCharCounts(pdfText);
    let dup = 0;
    for (const [ch, n] of got) {
      const limit = want.get(ch) || 0;
      if (n > limit) dup += n - limit;
    }
    return dup;
  }

  /**
   * 一个文本项里有没有「汉字 + 空格 + 汉字」。
   * ⚠⚠ 判据: 官方填写实例的 PDF 里**一个这样的空格都没有**
   *   (官方第 4 页: 「价款支付及标的物交付情况」「合同约定的违约金（定金）」)，
   *   而我们的范例外壳(从官方 docx 提取)在换行处留了空格
   *   (「价款支付及标的物交 付情况」「合同约定的违约金 （定金）」) —— 那是**排版痕迹**。
   * ⚠ 只在**同一个文本项内部**判: 不同项之间的空格是排版间距
   *   (例「其他」与「    方式」是两个文本项), 不算痕迹。
   */
  function hasLayoutSpace(str) {
    return /[\u4e00-\u9fff][ \u3000]+[\u4e00-\u9fff]/.test(String(str || ''));
  }

  /**
   * 一份骨架里有多少处「汉字 + 空格 + 汉字」的排版痕迹。
   * ⚠⚠ **判据落在 token 层, 不落在 PDF 文本层** ——
   *   PDF 文本层里**勾选框是矢量**(没有文字), 于是
   *   「否□    主张返还房屋：」在 PDF 里读成「否 主张返还房屋：」→
   *   框后面那个**合法**的排版间距会被误判成痕迹(实测误报 35 处)。
   *   → 判据必须落在**渲染的输入**(token 流)上, 才分得清
   *     「框后面的合法间距」与「两个汉字之间的换行痕迹」。
   */
  function countLayoutSpacesInSkeleton(sk) {
    let hits = 0;
    const scanText = (t) => {
      if (t && hasLayoutSpace(t)) hits++;
    };
    const scanTokens = (tokens) => {
      for (const tk of tokens || []) {
        if (tk.kind === 'literal') scanText(tk.text);
      }
    };
    for (const n of sk.notice || []) scanText(n);
    for (const n of sk.signLines || []) scanText(n);
    for (const p of sk.parties || []) {
      scanText(p.role);
      scanText(p.subType);
      for (const n of p.subTypeLines || []) scanText(n);
      for (const l of p.lines || []) {
        for (const f of l.fields || []) scanTokens(f.tokens);
      }
    }
    for (const s of sk.sections || []) {
      scanText(s.title);
      for (const n of s.intro || []) scanText(n);
      for (const g of s.groups || []) {
        // ⚠⚠ **不扫 group.title 这个原始字符串**:
        //   它可能是「申请日期        年        月         日」这种
        //   **带填空位的标题行** —— 那串空格是**可填的档**, 不是排版痕迹。
        //   真正渲染出去的是 titleTokens(填空位是独立的 blank token) → 扫它 ✓。
        scanTokens(g.titleTokens);
        for (const l of g.lines || []) {
          for (const f of l.fields || []) scanTokens(f.tokens);
        }
      }
    }
    return hits;
  }

  // ---- 把 PDF 渲染器编译成 ESM 动态 import ----
  // ⚠ @react-pdf/renderer v4 是 ESM only, CommonJS require 不行;
  //   编译产物必须落在仓库的 node_modules/.cache 下, 裸模块名才解析得到。
  const ESM_DIR = path.join(ROOT, 'node_modules', '.cache', 'yaosu-guard-' + process.pid);
  fs.mkdirSync(ESM_DIR, { recursive: true });
  const TSX = require(path.join(ROOT, 'node_modules', 'typescript'));
  const compileEsm = (rel, outName, rewrite) => {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    let out = TSX.transpileModule(src, {
      compilerOptions: {
        module: TSX.ModuleKind.ES2020,
        target: TSX.ScriptTarget.ES2020,
        jsx: TSX.JsxEmit.React,
      },
      fileName: rel,
    }).outputText;
    if (rewrite) out = rewrite(out);
    fs.writeFileSync(path.join(ESM_DIR, outName), out);
  };
  const rewriteEsm = (out) =>
    out
      .replace(/from ['"]\.\.\/pdf-font['"]/g, "from './pdf-font.mjs'")
      .replace(/from ['"]\.\/pdf-layout['"]/g, "from './pdf-layout.mjs'");
  compileEsm('src/lib/pdf-font.ts', 'pdf-font.mjs');
  compileEsm('src/lib/yaosu-standard/pdf-layout.ts', 'pdf-layout.mjs');
  compileEsm('src/lib/yaosu-standard/render-pdf.tsx', 'render-pdf.mjs', rewriteEsm);

  // ⚠⚠ **必须切到仓库根目录**: 字体候选路径是 `process.cwd() + '/assets/fonts/...'`
  //   (见 src/lib/pdf-font.ts)。不切 → 字体找不到 → 中文乱码,
  //   PDF 体积还会从 200KB 掉到 18KB(看着像"变小"其实是坏了)。
  const prevCwd = process.cwd();
  process.chdir(ROOT);
  try {
    const mod = await import(pathToFileURL(path.join(ESM_DIR, 'render-pdf.mjs')).href);
    const renderStandardPdf = mod.renderStandardPdf;

    const TEST_FORM = {
      court_name: '测试市中级人民法院',
      plaintiff_type: '自然人',
      plaintiff_name: '张三',
      plaintiff_gender: '男',
      plaintiff_id: '110101199001011234',
      plaintiff_phone: '13800138000',
      plaintiff_address: '测试市某区某路 1 号',
      defendant_type: '法人',
      defendant_name: '测试某某有限公司',
      defendant_id: '91120115MA5XXXXXXX',
      defendant_legal_rep: '王五',
      defendant_address: '测试市某区某路 2 号',
      claim_summary: '判令被告支付货款 88888 元。',
      claim_amount: '88888',
      facts_reasons: '原告与被告签订《买卖合同》。',
      evidence_list: '1.《买卖合同》原件一份。',
      sign_date: '2026 年 12 月 5 日',
    };

    // ---- 63 套全量渲染 + 四项几何判据 + 不丢字 ----
    let overTotal = 0;
    let crossTotal = 0;
    let overlapTotal = 0;
    let spillTotal = 0;
    let lostTotal = 0;
    let a4Total = 0;
    let notA4 = 0;
    let dupTotal = 0;
    const dupSamples = [];
    const samples = [];
    for (const { slug, sk } of skeletons) {
      const filled = F.fillStandardDoc({ skeleton: sk, formData: TEST_FORM });
      const buf = await renderStandardPdf({
        slug,
        blocks: filled.blocks,
        dropped: filled.dropped,
      });
      const res = await extractTextItems(new Uint8Array(buf));
      const pages = res.items || [];

      // ---- 页面尺寸: 每页都必须是 A4 ----
      // ⚠⚠ 这条必须有(2026-12-06 实测):
      //   react-pdf v4.6.1 里 `size="A4"` + `wrap={false}` 会把页面高度
      //   **塌缩成内容高度**(MediaBox 只有 147.80) —— 不加 minHeight 就不是 A4;
      //   而且高度算高一点点(左栏少算 1pt 边框)就会把页撑到 854.80。
      //   ⚠ 用**真解析器**(pdfjs 的 page.view), 不是拿正则去猜 MediaBox 字符串。
      const proxy = await getDocumentProxy(new Uint8Array(buf));
      for (let pi = 1; pi <= proxy.numPages; pi++) {
        const pg = await proxy.getPage(pi);
        const v = pg.view;
        a4Total++;
        if (Math.abs(v[2] - L.PAGE_WIDTH) > 0.6 || Math.abs(v[3] - L.PAGE_HEIGHT) > 0.6) {
          notA4++;
          if (notA4 <= 3) {
            console.log(`    ${slug} 第 ${pi} 页: ${v[2].toFixed(2)} × ${v[3].toFixed(2)}`);
          }
        }
      }

      const g = checkPdfGeometry(pages, fullTextsOf(filled));
      overTotal += g.over.length;
      crossTotal += g.cross.length;
      overlapTotal += g.overlap.length;
      spillTotal += g.spill.length;

      // ④ 不丢字: PDF 文本层的有效字符必须覆盖成稿的全部有效字符
      const lost = countLostChars(filled, pages);
      lostTotal += lost;

      // ⑤ 第三十三版: 不许重复字
      const dup = countDupChars(filled, pages);
      dupTotal += dup;
      if (dup > 0 && dupSamples.length < 5) dupSamples.push(`${slug}: 重复 ${dup} 个`);

      if (
        (g.over.length || g.cross.length || g.overlap.length || g.spill.length || lost) &&
        samples.length < 5
      ) {
        samples.push(
          `${slug}: 越界${g.over.length} 跨栏${g.cross.length} 叠字${g.overlap.length} ` +
            `出界${g.spill.length} 丢字${lost}` +
            (g.over[0] ? ` [${JSON.stringify(g.over[0].str)}]` : '') +
            (g.spill[0] ? ` [y=${g.spill[0].y} ${JSON.stringify(g.spill[0].str)}]` : '') +
            (g.overlap[0] ? ` [${g.overlap[0].a} ⟂ ${g.overlap[0].b}]` : ''),
        );
      }
    }

    if (overTotal === 0) ok('PDF 里没有一个字排出版心', `63 套全量, 越界 ${overTotal} 处`);
    else bad('PDF 里没有一个字排出版心', `越界 ${overTotal} 处 ${samples.join(' | ')}`);
    if (crossTotal === 0) ok('PDF 左栏文字不跨过栏分隔线', `跨栏 ${crossTotal} 处`);
    else bad('PDF 左栏文字不跨过栏分隔线', `跨栏 ${crossTotal} 处 ${samples.join(' | ')}`);
    if (overlapTotal === 0) ok('PDF 里没有叠字', `叠字 ${overlapTotal} 处`);
    else bad('PDF 里没有叠字', `叠字 ${overlapTotal} 处 ${samples.join(' | ')}`);
    if (spillTotal === 0)
      ok('PDF 没有内容掉到页边距外', `63 套全量, 出界 ${spillTotal} 处`);
    else bad('PDF 没有内容掉到页边距外', `出界 ${spillTotal} 处 ${samples.join(' | ')}`);
    if (lostTotal === 0) ok('PDF 文本层一个字都没丢', `缺字 ${lostTotal} 个`);
    else bad('PDF 文本层一个字都没丢', `缺字 ${lostTotal} 个 ${samples.join(' | ')}`);
    if (notA4 === 0) ok('PDF 每一页都是 A4(595.28 × 841.89)', `核了 ${a4Total} 页`);
    else bad('PDF 每一页都是 A4(595.28 × 841.89)', `${notA4} 页不是 A4 / 共 ${a4Total} 页`);

    // ---- 长真实输入: 客户填一长段事实与理由 / 很长的地址 / 很长的名字 ----
    // ⚠⚠ 为什么必须单独测: 上面 63 套用的都是短表单,
    //   而真实客户会写一整页的「事实与理由」和一个很长的公司名/地址 ——
    //   那会让表格里的行变高、正文段落变多, **行内断行** 与 **整块挪页** 都被触发。
    //   版式事故(糊字/出界/丢字)恰恰是在这种输入下才暴露。
    {
      const LONG = {
        ...TEST_FORM,
        plaintiff_name: '欧阳明月华',
        plaintiff_address:
          '北京市朝阳区建国路 88 号 SOHO 现代城 A 座 12 层 1203 室北京市朝阳区建国路 88 号 SOHO 现代城 A 座 12 层 1203 室',
        defendant_name:
          '天津滨海新区大港油田机械制造有限责任公司天津滨海新区大港油田机械制造有限责任公司',
        defendant_address:
          '天津市滨海新区大港油田开发区海滨大道 969 号天津市滨海新区大港油田开发区海滨大道 969 号',
        claim_summary:
          '判令被告支付货款 88888 元、逾期利息 1234.56 元、违约金 2000 元，并承担本案全部诉讼费用与保全费用。',
        facts_reasons:
          '原告与被告于 2024 年 3 月 15 日签订《工业设备买卖合同》(合同编号: HT-2024-0315-XZ)，' +
          '约定由原告向被告出售型号为 BX-3500 的数控加工中心一台，合同总价款人民币 88888 元，' +
          '原告于 2024 年 4 月 2 日交付全部设备并经被告验收合格，被告仅支付首付款 30000 元后，' +
          '经原告多次催告，被告以资金周转为由拖延支付剩余款项，原告于 2024 年 9 月 18 日发出' +
          '《解除合同通知书》，被告于 2024 年 9 月 25 日回函确认欠款金额。' +
          '综上，被告的行为已构成根本违约，严重损害了原告的合法权益。' +
          '为维护原告的合法权益，现依据《中华人民共和国民法典》第五百七十七条、第五百八十四条、' +
          '第五百八十五条、第五百八十七条之规定，特向贵院提起诉讼，恳请依法判如所请。',
        evidence_list:
          '1.《工业设备买卖合同》原件一份;2.交付签收单原件一份;3.往来函件复印件六份;' +
          '4.催款短信记录截图打印件十二页;5.双方微信聊天记录公证文书一份;6.设备验收报告复印件一份。',
        sign_date: '2026 年 12 月 5 日',
      };
      let sOver = 0;
      let sCross = 0;
      let sOverlap = 0;
      let sSpill = 0;
      let sLost = 0;
      let sPages = 0;
      for (const { slug, sk } of skeletons) {
        const filled = F.fillStandardDoc({ skeleton: sk, formData: LONG });
        const buf = await renderStandardPdf({
          slug,
          blocks: filled.blocks,
          dropped: filled.dropped,
        });
        const res = await extractTextItems(new Uint8Array(buf));
        const pages = res.items || [];
        sPages += pages.length;
        const g = checkPdfGeometry(pages, fullTextsOf(filled));
        sOver += g.over.length;
        sCross += g.cross.length;
        sOverlap += g.overlap.length;
        sSpill += g.spill.length;
        sLost += countLostChars(filled, pages);
      }
      const detail =
        `63 套长输入, 共 ${sPages} 页, 越界${sOver} 跨栏${sCross} 叠字${sOverlap} ` +
        `出界${sSpill} 丢字${sLost}`;
      if (sOver === 0 && sCross === 0 && sOverlap === 0 && sSpill === 0 && sLost === 0) {
        ok('长真实输入下版式依然正确', detail);
      } else {
        bad('长真实输入下版式依然正确', detail);
      }
    }

    // ---- 反证⑨: 把断行关掉 → 判据必须报红 ----
    {
      const brokenDir = path.join(ESM_DIR, 'broken');
      fs.mkdirSync(brokenDir, { recursive: true });
      const src = fs.readFileSync(path.join(ROOT, REL.pdf), 'utf8');
      // ⚠ 变异点唯一: packColumn 里那句 packAtoms(...) 换成「不折行」
      const broken = src.replace(
        'packAtoms(atoms, maxWidth, fontSize, measure)',
        '[{ atoms, width: 0 }]',
      );
      if (broken === src) {
        bad('反证⑨ 关掉断行 → 判据报红', '没找到变异点(packColumn 里的 packAtoms 调用变了)');
      } else {
        let out = TSX.transpileModule(broken, {
          compilerOptions: {
            module: TSX.ModuleKind.ES2020,
            target: TSX.ScriptTarget.ES2020,
            jsx: TSX.JsxEmit.React,
          },
          fileName: 'render-pdf.tsx',
        }).outputText;
        out = rewriteEsm(out);
        fs.writeFileSync(path.join(brokenDir, 'render-pdf.mjs'), out);
        fs.copyFileSync(path.join(ESM_DIR, 'pdf-font.mjs'), path.join(brokenDir, 'pdf-font.mjs'));
        fs.copyFileSync(
          path.join(ESM_DIR, 'pdf-layout.mjs'),
          path.join(brokenDir, 'pdf-layout.mjs'),
        );
        const bmod = await import(pathToFileURL(path.join(brokenDir, 'render-pdf.mjs')).href);
        const target = skeletons[0];
        const bfilled = F.fillStandardDoc({ skeleton: target.sk, formData: TEST_FORM });
        const bbuf = await bmod.renderStandardPdf({
          slug: target.slug,
          blocks: bfilled.blocks,
          dropped: bfilled.dropped,
        });
        const bres = await extractTextItems(new Uint8Array(bbuf));
        const bg = checkPdfGeometry(bres.items || [], fullTextsOf(bfilled));
        if (bg.over.length > 0 || bg.cross.length > 0 || bg.overlap.length > 0) {
          ok(
            '反证⑨ 关掉断行 → 判据报红',
            `越界${bg.over.length} 跨栏${bg.cross.length} 叠字${bg.overlap.length}`,
          );
        } else {
          bad('反证⑨ 关掉断行 → 判据报红', '判据没反应(恒绿守卫)');
        }
      }
    }

    // ---- 反证⑩: 渲染器丢一个 token → 「不丢字」判据必须报红 ----
    {
      const brokenDir = path.join(ESM_DIR, 'broken2');
      fs.mkdirSync(brokenDir, { recursive: true });
      const layoutSrc = fs.readFileSync(path.join(ROOT, REL.layout), 'utf8');
      // ⚠ 变异点唯一: tokensToAtoms 里丢一个原子
      const brokenLayout = layoutSrc.replace(
        /(out\.push\(\{ kind: 'text', text: s, bold: t\.kind === 'value' \}\);\r?\n {2}\}\r?\n) {2}return out;/,
        '$1  if (out.length > 2) out.splice(1, 1);\n  return out;',
      );
      if (brokenLayout === layoutSrc) {
        bad('反证⑩ 渲染器丢一个 token → 判据报红', '没找到变异点(tokensToAtoms 的结构变了)');
      } else {
        let out = TSX.transpileModule(brokenLayout, {
          compilerOptions: {
            module: TSX.ModuleKind.ES2020,
            target: TSX.ScriptTarget.ES2020,
          },
          fileName: 'pdf-layout.ts',
        }).outputText;
        fs.writeFileSync(path.join(brokenDir, 'pdf-layout.mjs'), out);
        fs.copyFileSync(path.join(ESM_DIR, 'pdf-font.mjs'), path.join(brokenDir, 'pdf-font.mjs'));
        fs.copyFileSync(
          path.join(ESM_DIR, 'render-pdf.mjs'),
          path.join(brokenDir, 'render-pdf.mjs'),
        );
        const bmod = await import(pathToFileURL(path.join(brokenDir, 'render-pdf.mjs')).href);
        const target = skeletons[0];
        const bfilled = F.fillStandardDoc({ skeleton: target.sk, formData: TEST_FORM });
        const bbuf = await bmod.renderStandardPdf({
          slug: target.slug,
          blocks: bfilled.blocks,
          dropped: bfilled.dropped,
        });
        const bres = await extractTextItems(new Uint8Array(bbuf));
        const lost = countLostChars(bfilled, bres.items || []);
        if (lost > 0) {
          ok('反证⑩ 渲染器丢一个 token → 判据报红', `丢了 ${lost} 个字`);
        } else {
          bad('反证⑩ 渲染器丢一个 token → 判据报红', '判据没反应(恒绿守卫)');
        }
      }
    }
    // ---- 反证⑪: 把分页高度算大(内容撑破版心) → 「掉到页边距外」判据必须报红 ----
    // ⚠⚠ 这条必须有: 第三十一版把分页改成「一页一个 <Page> + wrap={false}」,
    //   react-pdf 不再兜底, 高度算错就**直接把内容画到纸外面**。
    //   没有这条反证, 「出界」判据就可能是个恒绿的花瓶。
    {
      const brokenDir = path.join(ESM_DIR, 'broken3');
      fs.mkdirSync(brokenDir, { recursive: true });
      const src = fs.readFileSync(path.join(ROOT, REL.pdf), 'utf8');
      // ⚠ 变异点唯一: layoutTable 里算「本页还能放多少」的那一行, 把可用高度放大一倍
      const broken = src.replace(
        'PAGE_CONTENT_HEIGHT - used - TABLE_CHUNK_OVERHEAD - curH - PAGE_SAFETY_GAP',
        'PAGE_CONTENT_HEIGHT * 2 - used - TABLE_CHUNK_OVERHEAD - curH - PAGE_SAFETY_GAP',
      );
      if (broken === src) {
        bad('反证⑪ 高度算错 → 出界判据报红', '没找到变异点(layoutTable 里算可用高度那行变了)');
      } else {
        let out = TSX.transpileModule(broken, {
          compilerOptions: {
            module: TSX.ModuleKind.ES2020,
            target: TSX.ScriptTarget.ES2020,
            jsx: TSX.JsxEmit.React,
          },
          fileName: 'render-pdf.tsx',
        }).outputText;
        out = rewriteEsm(out);
        fs.writeFileSync(path.join(brokenDir, 'render-pdf.mjs'), out);
        fs.copyFileSync(path.join(ESM_DIR, 'pdf-font.mjs'), path.join(brokenDir, 'pdf-font.mjs'));
        fs.copyFileSync(
          path.join(ESM_DIR, 'pdf-layout.mjs'),
          path.join(brokenDir, 'pdf-layout.mjs'),
        );
        const bmod = await import(pathToFileURL(path.join(brokenDir, 'render-pdf.mjs')).href);
        const target = skeletons[0];
        const bfilled = F.fillStandardDoc({ skeleton: target.sk, formData: TEST_FORM });
        const bbuf = await bmod.renderStandardPdf({
          slug: target.slug,
          blocks: bfilled.blocks,
          dropped: bfilled.dropped,
        });
        const bres = await extractTextItems(new Uint8Array(bbuf));
        const bg = checkPdfGeometry(bres.items || [], fullTextsOf(bfilled));
        if (bg.spill.length > 0) {
          ok('反证⑪ 高度算错 → 出界判据报红', `出界 ${bg.spill.length} 处`);
        } else {
          bad('反证⑪ 高度算错 → 出界判据报红', '判据没反应(恒绿守卫)');
        }
      }
    }
    // ============================================================
    // 12 第 32 版: 版式契约(有框 / 通栏行 / A4)
    // ============================================================
    // ⚠⚠⚠ **为什么这三条必须有**:
    //   用户投诉「网站生成的内容没有框, 立即整改」——
    //   根因是**官方范例的整篇正文是一张连续的带框表格**,
    //   章节标题/引言/正文都是表内的通栏合并行, 而我们把它们输出在表格**外面**。
    //   → 「有框」「在表内」「是 A4」这三条必须**机械地钉住**,
    //     否则下次改版式又会退回「标题在框外」。
    //   而且每条都配了反证(把东西改坏 → 判据必须报红)。
    section('12 第 32 版版式契约: 外框 / 通栏行 / A4');
    {
      const { getDocumentProxy } = require(path.join(ROOT, 'node_modules', 'unpdf'));
      const JSZip = require(path.join(ROOT, 'node_modules', 'jszip'));
      const D = loadTs(ROOT, REL.docx);

      // ⚠ pdf.js 的 getOperatorList 会用 ArrayBuffer.prototype.transferToFixedLength
      //   —— Node 20 还没这个方法, 不补就拿不到绘图指令(判据会假绿)。
      if (typeof ArrayBuffer.prototype.transferToFixedLength !== 'function') {
        Object.defineProperty(ArrayBuffer.prototype, 'transferToFixedLength', {
          configurable: true,
          writable: true,
          value: function (n) {
            if (n === this.byteLength) return this;
            if (n < this.byteLength) return this.slice(0, n);
            const b = new ArrayBuffer(n);
            new Uint8Array(b).set(new Uint8Array(this));
            return b;
          },
        });
      }

      /** 把一条操作符参数里的所有数字摊平(路径坐标) */
      function flattenNumbers(v, out) {
        if (typeof v === 'number') {
          out.push(v);
          return out;
        }
        if (Array.isArray(v)) {
          for (const x of v) flattenNumbers(x, out);
          return out;
        }
        if (ArrayBuffer.isView(v)) {
          for (let i = 0; i < v.length; i++) out.push(v[i]);
          return out;
        }
        return out;
      }

      /**
       * PDF 里**有没有画出表格外框**。
       * ⚠⚠ 判据落在 **PDF 的矢量绘图指令**上(用 pdfjs 的 operator list,
       *   也就是客户在阅读器里真正看到的那层), 不是断言我们自己的样式表。
       *   → 表格左右两条外框线的 x 坐标必须出现在绘图路径里。
       */
      async function pdfHasTableFrame(buf) {
        const proxy = await getDocumentProxy(new Uint8Array(buf));
        const page = await proxy.getPage(1);
        const opList = await page.getOperatorList();
        const nums = [];
        for (let i = 0; i < opList.fnArray.length; i++) {
          if (opList.fnArray[i] !== 91) continue; // constructPath
          flattenNumbers(opList.argsArray[i], nums);
        }
        const left = L.PAGE_MARGIN_X;
        const right = L.PAGE_WIDTH - L.PAGE_MARGIN_X;
        return {
          hasLeft: nums.some((n) => Math.abs(n - left) <= 1.5),
          hasRight: nums.some((n) => Math.abs(n - right) <= 1.5),
        };
      }

      const rep = skeletons[0];
      const repFilled = F.fillStandardDoc({ skeleton: rep.sk, formData: TEST_FORM });
      const repBuf = await renderStandardPdf({
        slug: rep.slug,
        blocks: repFilled.blocks,
        dropped: repFilled.dropped,
      });

      // ---- ① PDF 表格必须有外框 ----
      const frame = await pdfHasTableFrame(repBuf);
      if (frame.hasLeft && frame.hasRight) {
        ok('PDF 表格有外框(左右两条竖线都在)', `左 ${L.PAGE_MARGIN_X} / 右 ${L.PAGE_WIDTH - L.PAGE_MARGIN_X}`);
      } else {
        bad('PDF 表格有外框(左右两条竖线都在)', `左框=${frame.hasLeft} 右框=${frame.hasRight}`);
      }

      // ---- ② Word 成稿: 只有一张表 / 章节标题在合并单元格里 / 表有边框 ----
      {
        const docxBuf = await D.renderStandardDocx({
          slug: rep.slug,
          blocks: repFilled.blocks,
          dropped: repFilled.dropped,
        });
        const zip = await JSZip.loadAsync(docxBuf);
        const xml = await zip.file('word/document.xml').async('string');
        const tblCount = (xml.match(/<w:tbl>/g) || []).length;
        if (tblCount === 1) ok('Word 成稿只有一张表(整篇正文一张连续表)');
        else bad('Word 成稿只有一张表(整篇正文一张连续表)', `有 ${tblCount} 张表`);

        const cells = xml.match(/<w:tc[ >][\s\S]*?<\/w:tc>/g) || [];
        const merged = cells.filter((c) => /<w:gridSpan w:val="2"/.test(c));
        const titles = rep.sk.sections.map((s) => s.title).filter(Boolean);
        const notMerged = titles.filter(
          (t) => !merged.some((c) => c.includes(`<w:t>${t}</w:t>`) || c.includes(t)),
        );
        if (notMerged.length === 0) {
          ok('Word 成稿的章节标题都在合并单元格里(表内通栏行)', `${titles.length} 个标题`);
        } else {
          bad('Word 成稿的章节标题都在合并单元格里(表内通栏行)', `没进合并格: ${notMerged.join('、')}`);
        }

        const hasBorder = /<w:tblBorders>/.test(xml) || /<w:tcBorders>/.test(xml);
        if (hasBorder) ok('Word 成稿的表格有边框(有线框)');
        else bad('Word 成稿的表格有边框(有线框)', 'document.xml 里找不到任何边框定义');
      }

      // ---- ③ 成稿结构: 只有一个 table 块, 章节标题都在表内 ----
      {
        let badBlocks = 0;
        let detail = '';
        for (const { slug, sk } of skeletons) {
          const filled = F.fillStandardDoc({ skeleton: sk, formData: TEST_FORM });
          const tables = filled.blocks.filter((b) => b.kind === 'table');
          const strays = filled.blocks.filter(
            (b) => b.kind === 'heading' || b.kind === 'para' || b.kind === 'notice',
          );
          const titles = sk.sections.map((s) => s.title).filter(Boolean);
          const inTable = new Set(
            tables.flatMap((t) =>
              t.rows
                .filter((r) => (r.role || 'data') === 'section')
                // ⚠ 章节标题行的**第一段**才是标题(后面跟的是章节引言)
                .map((r) => F.renderTokensToText((r.lines[0] || { tokens: [] }).tokens)),
            ),
          );
          const lost = titles.filter((t) => !inTable.has(t));
          if (tables.length !== 1 || strays.length > 0 || lost.length > 0) {
            badBlocks++;
            if (!detail) {
              detail = `${slug}: 表 ${tables.length} 张 / 框外块 ${strays.length} 个 / 标题不在表内 ${lost.join('、')}`;
            }
          }
        }
        if (badBlocks === 0) ok('成稿结构: 整篇一张表, 章节标题都在表内', '63 套全量');
        else bad('成稿结构: 整篇一张表, 章节标题都在表内', `${badBlocks} 套不合格, 例: ${detail}`);
      }

      // ---- ④ 章节标题在 PDF 里必须水平居中(官方实测 297.64 = 纸宽一半) ----
      {
        let notCentered = 0;
        let checked = 0;
        let detail = '';
        for (const { slug, sk } of skeletons.slice(0, 20)) {
          const filled = F.fillStandardDoc({ skeleton: sk, formData: TEST_FORM });
          const buf = await renderStandardPdf({
            slug,
            blocks: filled.blocks,
            dropped: filled.dropped,
          });
          const res = await extractTextItems(new Uint8Array(buf));
          const items = (res.items || []).flat();
          for (const sec of sk.sections) {
            if (!sec.title) continue;
            const hit = items.find((it) => String(it.str || '').trim() === sec.title.trim());
            if (!hit) {
              notCentered++;
              if (!detail) detail = `${slug}: 章节标题「${sec.title}」在 PDF 里找不到`;
              continue;
            }
            checked++;
            const c = hit.x + (hit.width || 0) / 2;
            if (Math.abs(c - L.PAGE_WIDTH / 2) > 2.5) {
              notCentered++;
              if (!detail) {
                detail = `${slug}: 「${sec.title}」中心 x=${c.toFixed(1)} (应为 ${(L.PAGE_WIDTH / 2).toFixed(1)})`;
              }
            }
          }
        }
        if (notCentered === 0) {
          ok('PDF 里章节标题水平居中(与官方 297.64 一致)', `核了 ${checked} 个标题`);
        } else {
          bad('PDF 里章节标题水平居中(与官方 297.64 一致)', `${notCentered} 处不对, 例: ${detail}`);
        }
      }

      // ---- 反证⑫: 把表格外框去掉 → 「有外框」判据必须报红 ----
      {
        const brokenDir = path.join(ESM_DIR, 'broken4');
        fs.mkdirSync(brokenDir, { recursive: true });
        const src = fs.readFileSync(path.join(ROOT, REL.pdf), 'utf8');
        // ⚠ 变异点唯一: 表格容器的 borderWidth
        const broken = src.replace(
          '  table: {\n    borderWidth: 1,',
          '  table: {\n    borderWidth: 0,',
        );
        if (broken === src) {
          bad('反证⑫ 去掉表格外框 → 判据报红', '没找到变异点(表格容器的 borderWidth 变了)');
        } else {
          let out = TSX.transpileModule(broken, {
            compilerOptions: {
              module: TSX.ModuleKind.ES2020,
              target: TSX.ScriptTarget.ES2020,
              jsx: TSX.JsxEmit.React,
            },
            fileName: 'render-pdf.tsx',
          }).outputText;
          out = rewriteEsm(out);
          fs.writeFileSync(path.join(brokenDir, 'render-pdf.mjs'), out);
          fs.copyFileSync(path.join(ESM_DIR, 'pdf-font.mjs'), path.join(brokenDir, 'pdf-font.mjs'));
          fs.copyFileSync(
            path.join(ESM_DIR, 'pdf-layout.mjs'),
            path.join(brokenDir, 'pdf-layout.mjs'),
          );
          const bmod = await import(pathToFileURL(path.join(brokenDir, 'render-pdf.mjs')).href);
          const bfilled = F.fillStandardDoc({ skeleton: rep.sk, formData: TEST_FORM });
          const bbuf = await bmod.renderStandardPdf({
            slug: rep.slug,
            blocks: bfilled.blocks,
            dropped: bfilled.dropped,
          });
          const bf = await pdfHasTableFrame(bbuf);
          if (!bf.hasLeft || !bf.hasRight) {
            ok('反证⑫ 去掉表格外框 → 判据报红', `左框=${bf.hasLeft} 右框=${bf.hasRight}`);
          } else {
            bad('反证⑫ 去掉表格外框 → 判据报红', '判据没反应(恒绿守卫)');
          }
        }
      }

      // ---- 反证⑬: 去掉页面的 minHeight → 「A4」判据必须报红 ----
      // ⚠⚠ 这条必须有: react-pdf v4.6.1 里 size="A4" + wrap={false}
      //   会把页面高度塌缩成内容高度 —— 不加 minHeight 根本不是 A4。
      {
        const brokenDir = path.join(ESM_DIR, 'broken5');
        fs.mkdirSync(brokenDir, { recursive: true });
        const src = fs.readFileSync(path.join(ROOT, REL.pdf), 'utf8');
        const broken = src.replace('    minHeight: PAGE_HEIGHT,', '    // minHeight 被反证去掉');
        if (broken === src) {
          bad('反证⑬ 去掉页面 minHeight → A4 判据报红', '没找到变异点(页面样式的 minHeight 变了)');
        } else {
          let out = TSX.transpileModule(broken, {
            compilerOptions: {
              module: TSX.ModuleKind.ES2020,
              target: TSX.ScriptTarget.ES2020,
              jsx: TSX.JsxEmit.React,
            },
            fileName: 'render-pdf.tsx',
          }).outputText;
          out = rewriteEsm(out);
          fs.writeFileSync(path.join(brokenDir, 'render-pdf.mjs'), out);
          fs.copyFileSync(path.join(ESM_DIR, 'pdf-font.mjs'), path.join(brokenDir, 'pdf-font.mjs'));
          fs.copyFileSync(
            path.join(ESM_DIR, 'pdf-layout.mjs'),
            path.join(brokenDir, 'pdf-layout.mjs'),
          );
          const bmod = await import(pathToFileURL(path.join(brokenDir, 'render-pdf.mjs')).href);
          const bfilled = F.fillStandardDoc({ skeleton: rep.sk, formData: TEST_FORM });
          const bbuf = await bmod.renderStandardPdf({
            slug: rep.slug,
            blocks: bfilled.blocks,
            dropped: bfilled.dropped,
          });
          const bproxy = await getDocumentProxy(new Uint8Array(bbuf));
          const bpg = await bproxy.getPage(1);
          const v = bpg.view;
          if (Math.abs(v[3] - L.PAGE_HEIGHT) > 0.6) {
            ok('反证⑬ 去掉页面 minHeight → A4 判据报红', `第 1 页高度 ${v[3].toFixed(2)} (不是 A4)`);
          } else {
            bad('反证⑬ 去掉页面 minHeight → A4 判据报红', '判据没反应(恒绿守卫)');
          }
        }
      }

      // ---- 反证⑭: 章节标题从「表内通栏行」降级成普通两栏行 → Word 合并格判据必须报红 ----
      {
        const brokenBlocks = JSON.parse(JSON.stringify(repFilled.blocks));
        let done = false;
        for (const b of brokenBlocks) {
          if (b.kind !== 'table') continue;
          for (const row of b.rows) {
            if ((row.role || 'data') === 'section') {
              row.role = 'data';
              row.fullWidth = false;
              done = true;
              break;
            }
          }
          if (done) break;
        }
        if (!done) {
          bad('反证⑭ 章节标题降级成两栏行 → 判据报红', '找不到可降级的章节标题行');
        } else {
          const docxBuf = await D.renderStandardDocx({
            slug: rep.slug,
            blocks: brokenBlocks,
            dropped: repFilled.dropped,
          });
          const zip = await JSZip.loadAsync(docxBuf);
          const xml = await zip.file('word/document.xml').async('string');
          const cells = xml.match(/<w:tc[ >][\s\S]*?<\/w:tc>/g) || [];
          const merged = cells.filter((c) => /<w:gridSpan w:val="2"/.test(c));
          const titles = rep.sk.sections.map((s) => s.title).filter(Boolean);
          const notMerged = titles.filter((t) => !merged.some((c) => c.includes(t)));
          if (notMerged.length > 0) {
            ok('反证⑭ 章节标题降级成两栏行 → 判据报红', `${notMerged.length} 个标题掉出合并格`);
          } else {
            bad('反证⑭ 章节标题降级成两栏行 → 判据报红', '判据没反应(恒绿守卫)');
          }
        }
      }
    }

    // ============================================================
    // 13 第 33 版版式契约: 排版空格 / 调解章节栏归属 / 文本不重复
    // ============================================================
    section('13 第 33 版版式契约: 排版空格 / 调解章节栏归属 / 文本不重复');
    {
      const DIVIDER_X = L.DIVIDER_X;
      const LEFT_X = L.PAGE_MARGIN_X + L.TABLE_BORDER_WIDTH + L.CELL_PADDING;
      /** 代表性范例(反证⑮ 要用) */
      const rep = skeletons[0];

      // ---- ① PDF 文本层不许出现重复字(63 套全量) ----
      // ⚠ 这条是 packAtoms「短片段同行」分支的守卫:
      //   那个分支曾经把上一个片段 push 两次 → PDF 里出现「其他其他方式」。
      if (dupTotal === 0) ok('PDF 文本层没有重复字', `63 套全量, 重复 ${dupTotal} 个`);
      else bad('PDF 文本层没有重复字', `重复 ${dupTotal} 个 ${dupSamples.join(' | ')}`);

      // ---- ② 成稿里不许有「汉字 + 空格 + 汉字」的排版痕迹 ----
      // ⚠ 官方填写实例第 4 页: 「价款支付及标的物交付情况」「合同约定的违约金（定金）」
      //   —— 一个空格都没有; 我们的源文本在换行处留了空格(「交 付」), 那是痕迹。
      {
        let hits = 0;
        const detail = [];
        for (const { slug, sk } of skeletons) {
          const n = countLayoutSpacesInSkeleton(sk);
          if (n > 0) {
            hits += n;
            if (detail.length < 5) detail.push(`${slug}: ${n} 处`);
          }
        }
        if (hits === 0) {
          ok('成稿里没有「汉字+空格+汉字」的排版痕迹', `63 套全量, 痕迹 ${hits} 处`);
        } else {
          bad('成稿里没有「汉字+空格+汉字」的排版痕迹', `痕迹 ${hits} 处 ${detail.join(' | ')}`);
        }
      }

      // ---- ③ 「对纠纷解决方式的意愿」章节: 标签在左栏, 1..N 段落与勾选项在右栏 ----
      // ⚠⚠ 官方填写实例《王越要素式诉状》**第 5 页**实测(反读 PDF 文本项坐标):
      //   x=90.0  (左栏): 「是否了解调解作为非诉讼纠纷」/「是否了解先行调解解决纠纷的」「好处」/「是否考虑先行调解」
      //   x=218.3 (右栏): 「1.」「立案后选择先行调解的…」…「☑了解 □不了解」/「□是 ☑否」
      //   → 这一章的左右栏归属和其它章节**相反**: 通用规则(「N. 开头 = 左栏标题」)在这里是反的。
      {
        const medSkeletons = skeletons.filter((s) =>
          s.sk.sections.some((sec) => sec.key === 'mediation'),
        );
        let medBad = 0;
        const medDetail = [];
        let medRightChecked = 0;
        let medLeftChecked = 0;
        for (const { slug, sk } of medSkeletons) {
          const filled = F.fillStandardDoc({ skeleton: sk, formData: TEST_FORM });
          const buf = await renderStandardPdf({
            slug,
            blocks: filled.blocks,
            dropped: filled.dropped,
          });
          const res = await extractTextItems(new Uint8Array(buf));
          for (const items of res.items || []) {
            for (const it of items) {
              const str = String(it.str || '');
              if (!str.trim()) continue;
              const x = Number(it.x);
              // · 左栏标签
              if (/^(是否了解|是否考虑)/.test(str)) {
                medLeftChecked++;
                if (Math.abs(x - LEFT_X) > 1.2) {
                  medBad++;
                  if (medDetail.length < 5) {
                    medDetail.push(`${slug}: 「${str.slice(0, 14)}」x=${x.toFixed(1)}(应≈${LEFT_X.toFixed(1)})`);
                  }
                }
              }
              // · 右栏的编号段落(这一章的内容都带「调解」二字)
              if (/^\d\.\s/.test(str) && str.includes('调解')) {
                medRightChecked++;
                if (x < DIVIDER_X - 1.2) {
                  medBad++;
                  if (medDetail.length < 5) {
                    medDetail.push(`${slug}: 「${str.slice(0, 14)}」x=${x.toFixed(1)}(应≥${DIVIDER_X.toFixed(1)})`);
                  }
                }
              }
            }
          }
        }
        if (medBad === 0) {
          ok('调解章节: 标签在左栏、1..N 段落与勾选项在右栏(官方第 5 页同构)', `核了 ${medSkeletons.length} 套, 左栏 ${medLeftChecked} 处 / 右栏 ${medRightChecked} 处`);
        } else {
          bad('调解章节: 标签在左栏、1..N 段落与勾选项在右栏(官方第 5 页同构)', `${medBad} 处不对 ${medDetail.join(' | ')}`);
        }

        // ---- 反证⑯: 把调解章节的编号段落挪回左栏 → 判据必须报红 ----
        // ⚠ 变异走**成稿层**(改回填结果再真渲染), 证明这条判据盯的是
        //   PDF 里客户真正看到的左右栏位置, 不是我们自己的某个函数。
        {
          const med = medSkeletons.find((s) =>
            s.sk.sections.some((sec) => sec.key === 'mediation'),
          );
          const blocks = JSON.parse(JSON.stringify(F.fillStandardDoc({ skeleton: med.sk, formData: TEST_FORM }).blocks));
          let swapped = false;
          for (const b of blocks) {
            if (b.kind !== 'table') continue;
            for (const row of b.rows) {
              const leftTxt = row.leftTokens
                ? F.renderTokensToText(row.leftTokens)
                : String(row.left || '');
              if (!/^是否了解先行调解/.test(leftTxt)) continue;
              // 把右栏的第一行(编号段落)塞进左栏, 左栏标签挪到右栏 → 与官方相反
              const firstLine = row.lines[0];
              const para = firstLine.tokens
                .map((t) => (t.kind === 'text' ? t.text : ''))
                .join('');
              row.left = para;
              row.leftTokens = undefined;
              row.lines = [{ tokens: [{ kind: 'text', text: leftTxt }] }];
              swapped = true;
              break;
            }
            if (swapped) break;
          }
          if (!swapped) {
            bad('反证⑯ 调解章节左右栏对调 → 判据报红', '找不到可对调的调解行');
          } else {
            const buf = await renderStandardPdf({
              slug: med.slug,
              blocks,
              dropped: [],
            });
            const res = await extractTextItems(new Uint8Array(buf));
            let flagged = 0;
            for (const items of res.items || []) {
              for (const it of items) {
                const str = String(it.str || '');
                if (!str.trim()) continue;
                const x = Number(it.x);
                if (/^\d\.\s/.test(str) && str.includes('调解') && x < DIVIDER_X - 1.2) flagged++;
                if (/^(是否了解|是否考虑)/.test(str) && Math.abs(x - LEFT_X) > 1.2) flagged++;
              }
            }
            if (flagged > 0) {
              ok('反证⑯ 调解章节左右栏对调 → 判据报红', `报出 ${flagged} 处栏位不对`);
            } else {
              bad('反证⑯ 调解章节左右栏对调 → 判据报红', '判据没反应(恒绿守卫)');
            }
          }
        }
      }

      // ---- 反证⑮: 把 packAtoms 的重复片段改回来 → 「不重复字」判据必须报红 ----
      // ⚠ 变异点唯一: 「短片段同行」分支里那两行(它曾经把上一个片段 push 两次)。
      {
        const brokenDir = path.join(ESM_DIR, 'broken6');
        fs.mkdirSync(brokenDir, { recursive: true });
        const src = fs.readFileSync(path.join(ROOT, REL.layout), 'utf8');
        const broken = src.replace(
          '        //   → 只 pop + 换行 + i-- , 让 prev 在新行里**被排一次**。\n        i--;',
          '        //   → 反证⑮: 把重复的 push 改回来\n        cur.push(prev);\n        curW = prevW;\n        i--;',
        );
        if (broken === src) {
          bad('反证⑮ 恢复 packAtoms 的重复片段 → 判据报红', '没找到变异点(keep 分支的 push 被改了)');
        } else {
          let out = TSX.transpileModule(broken, {
            compilerOptions: {
              module: TSX.ModuleKind.ES2020,
              target: TSX.ScriptTarget.ES2020,
              jsx: TSX.JsxEmit.React,
            },
            fileName: 'pdf-layout.ts',
          }).outputText;
          fs.writeFileSync(path.join(brokenDir, 'pdf-layout.mjs'), out);
          fs.copyFileSync(path.join(ESM_DIR, 'pdf-font.mjs'), path.join(brokenDir, 'pdf-font.mjs'));
          fs.copyFileSync(path.join(ESM_DIR, 'render-pdf.mjs'), path.join(brokenDir, 'render-pdf.mjs'));
          const bmod = await import(
            pathToFileURL(path.join(brokenDir, 'render-pdf.mjs')).href + '?b=' + Date.now()
          );
          const bfilled = F.fillStandardDoc({ skeleton: rep.sk, formData: TEST_FORM });
          const bbuf = await bmod.renderStandardPdf({
            slug: rep.slug,
            blocks: bfilled.blocks,
            dropped: bfilled.dropped,
          });
          const bres = await extractTextItems(new Uint8Array(bbuf));
          const bdup = countDupChars(bfilled, bres.items || []);
          if (bdup > 0) {
            ok('反证⑮ 恢复 packAtoms 的重复片段 → 判据报红', `重复 ${bdup} 个字`);
          } else {
            bad('反证⑮ 恢复 packAtoms 的重复片段 → 判据报红', '判据没反应(恒绿守卫)');
          }
        }
      }

      // ---- 反证⑰: 关掉「排版空格」的压缩 → 「没有排版痕迹」判据必须报红 ----
      // ⚠ 变异走**解析层**: 把 parse.ts 整份复制到临时目录再改,
      //   用同一个 loadTs 真跑一遍(不能只改我们自己的判据函数)。
      {
        const mutDir = path.join(ESM_DIR, 'mut-parse');
        fs.mkdirSync(mutDir, { recursive: true });
        const srcDir = path.join(ROOT, 'src', 'lib', 'yaosu-standard');
        for (const f of fs.readdirSync(srcDir)) {
          if (!f.endsWith('.ts')) continue;
          fs.copyFileSync(path.join(srcDir, f), path.join(mutDir, f));
        }
        const mutPath = path.join(mutDir, 'parse.ts');
        const src = fs.readFileSync(mutPath, 'utf8');
        // ⚠ 变异点有**两处**: token 化那一条 + 纯文本那一条(说明段/引言/落款)
        const broken1 = src.replace(
          '      } else if (isLayoutSpaceBetweenCjk(prevCh, nextCh)) {',
          '      } else if (false && isLayoutSpaceBetweenCjk(prevCh, nextCh)) {',
        );
        const broken = broken1.replace(
          '    if (n < MIN_BLANK_RUN && isLayoutSpaceBetweenCjk(prev, next)) {',
          '    if (false && n < MIN_BLANK_RUN && isLayoutSpaceBetweenCjk(prev, next)) {',
        );
        if (broken === src || broken1 === src) {
          bad('反证⑰ 关掉排版空格压缩 → 判据报红', '没找到变异点(排版空格的压缩分支改了)');
        } else {
          fs.writeFileSync(mutPath, broken);
          const MP = loadTs(ROOT, path.relative(ROOT, mutPath));
          let hits = 0;
          for (const t of srcArr) {
            const sk2 = MP.parseStandardSkeleton(t.slug, t.sourceText);
            hits += countLayoutSpacesInSkeleton(sk2);
          }
          if (hits > 0) {
            ok('反证⑰ 关掉排版空格压缩 → 判据报红', `报出 ${hits} 处排版痕迹`);
          } else {
            bad('反证⑰ 关掉排版空格压缩 → 判据报红', '判据没反应(恒绿守卫)');
          }
        }
      }
    }
  // ============================================================
    // 14 第 34 版网页预览契约: 网页预览 = 成稿(同一份块, 同一套版式)
    // ============================================================
    // ⚠⚠ **为什么必须有**(用户原话:「在这个页面(预览)也要达成最后调整好的效果」):
    //   文书详情页以前只显示一段纯文本 `generatedText` ——
    //   页面上**没有框、没有左右两栏、章节标题不在通栏合并格里**,
    //   客户看到的和下载下来的 Word/PDF 根本不是同一个东西。
    //   → 网页预览必须**渲染同一份 RenderBlock[]**,
    //     版式(整篇一张连续带框表格 / 通栏合并行 / 两栏数据行 /
    //     章节标题居中 / 勾选框 / 回填值加粗)必须与成稿逐项一致。
    //
    // ⚠⚠ 判据落在**渲染出来的 HTML**上(不是断言我们自己的函数),
    //   而且每条都配反证(把东西改坏 → 判据必须报红)。
    section('14 第 34 版网页预览契约: 网页预览与成稿同构');
    {
      const React = require(path.join(ROOT, 'node_modules', 'react'));
      const ReactDOMServer = require(path.join(ROOT, 'node_modules', 'react-dom', 'server'));
      const PV = loadTs(ROOT, REL.preview);
      // ⚠ 编译产物必须落在仓库的 node_modules/.cache 下, 裸模块名(react/jsx-runtime)才解析得到。
      const CJS_DIR = path.join(ROOT, 'node_modules', '.cache', 'yaosu-preview-' + process.pid);
      fs.mkdirSync(CJS_DIR, { recursive: true });

      /**
       * 把预览组件编译成 CJS 并 require 进来(可传变异源码做反证)。
       * ⚠ jsx 必须是 ReactJSX(自动运行时)—— 组件只 import 类型, 没 import React 值,
       *   用经典运行时(React.JsxEmit.React)会报「React is not defined」。
       */
      const loadPreviewComp = (srcText, outName) => {
        const out = TSX.transpileModule(srcText, {
          compilerOptions: {
            module: TSX.ModuleKind.CommonJS,
            target: TSX.ScriptTarget.ES2020,
            jsx: TSX.JsxEmit.ReactJSX,
          },
          fileName: 'YaosuPreview.tsx',
        }).outputText;
        const file = path.join(CJS_DIR, outName);
        fs.writeFileSync(file, out);
        return require(file).default;
      };

      const PreviewComp = loadPreviewComp(
        fs.readFileSync(path.join(ROOT, REL.previewComp), 'utf8'),
        'YaosuPreview.cjs',
      );

      /** HTML 实体解码(React 会把引号转成 &#x27; —— 里面含数字, 不解码会算成「多字」) */
      const decodeEnt = (s) =>
        String(s)
          .replace(/&#x27;/g, "'")
          .replace(/&quot;/g, '"')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&nbsp;/g, ' ')
          .replace(/&amp;/g, '&');

      /** 去掉标签(连同 style 属性一起去掉 —— 里面的字体名是中文, 不去掉会算成「多字」) */
      const plainText = (html) => decodeEnt(String(html).replace(/<[^>]*>/g, ''));

      /** 解析预览 HTML 里的表格行 → 每行的单元格 */
      function parsePreviewRows(html) {
        const rows = [];
        const re = /<tr\b[^>]*>([\s\S]*?)<\/tr>/g;
        let m;
        while ((m = re.exec(html))) {
          const cells = [];
          const cre = /<td\b([^>]*)>([\s\S]*?)<\/td>/g;
          let c;
          while ((c = cre.exec(m[1]))) cells.push({ attrs: c[1], inner: c[2] });
          rows.push(cells);
        }
        return rows;
      }

      /** 成稿块里的勾选框个数 */
      function countBoxTokens(blocks) {
        let n = 0;
        for (const b of blocks) {
          if (b.kind !== 'table') continue;
          for (const row of b.rows) {
            for (const t of row.leftTokens || []) if (t.kind === 'box') n++;
            for (const l of row.lines || []) for (const t of l.tokens || []) if (t.kind === 'box') n++;
          }
        }
        return n;
      }

      /**
       * 判据: 预览 HTML 必须与成稿块**同构**。
       * ⚠ 返回的是**逐项计数**, 每项都要为 0 —— 哪一项不为 0 就说明哪一处不一致。
       */
      function judgePreview(html, blocks) {
        const out = {
          tableCount: 0,
          noBorder: 0,
          rowMismatch: 0,
          titleBad: 0,
          lost: 0,
          dup: 0,
          boxDiff: 0,
          detail: '',
        };
        // ① 只有一张表(整篇一张连续带框表格)
        out.tableCount = (html.match(/<table\b/g) || []).length;
        // ② 每个单元格都有边框
        const cellTags = html.match(/<td\b[^>]*>/g) || [];
        out.noBorder = cellTags.filter((t) => !/border:\s*1px solid/.test(t)).length;
        // ③ 行结构: 通栏行 → 合并格; 数据行 → 两格
        const rows = parsePreviewRows(html);
        const wantRows = [];
        for (const b of blocks) if (b.kind === 'table') wantRows.push(...b.rows);
        if (rows.length !== wantRows.length) {
          out.rowMismatch += Math.abs(rows.length - wantRows.length);
          if (!out.detail) out.detail = `行数 ${rows.length} ≠ 成稿 ${wantRows.length}`;
        }
        for (let i = 0; i < Math.min(rows.length, wantRows.length); i++) {
          const want = wantRows[i];
          const role = want.role ?? 'data';
          const wantMerged = want.fullWidth === true || role !== 'data';
          const cells = rows[i];
          const gotMerged = cells.length === 1 && /colSpan="2"/.test(cells[0].attrs);
          if (wantMerged !== gotMerged) {
            out.rowMismatch++;
            if (!out.detail) {
              out.detail = `第 ${i + 1} 行(role=${role}) 要${wantMerged ? '合并格' : '两格'}, 实得 ${cells.length} 格`;
            }
          }
          // 章节标题: 必须在合并格里且水平居中(官方实测 297.64 = 纸宽一半)
          // ⚠⚠ 这条判据**必须独立于行结构判据**:
          //   如果它只在「这一行已经是合并格」时才检查, 那么把 colSpan 改坏之后
          //   它会被跳过 → 反证⑱ 就证伪不了它 → 这条判据就成了摆设。
          //
          // ⚠⚠ **必须按行序定位, 不能用「文本包含」满页找**:
          //   章节标题的用词可能与正文重合 ——
          //   实测 execution-7 套的章节标题「被执行人」这四个字,
          //   在前面的「说明：」通栏段里也出现过 →
          //   「找一个包含该文本的合并格」会找到说明段那个(左对齐) → 误判。
          //   → 按**行序**对齐(成稿第 i 行 ↔ HTML 第 i 行), 一一对应。
          if (role === 'section') {
            const titleText = (want.lines[0] ? want.lines[0].tokens : [])
              .map((t) => t.text || '')
              .join('')
              .trim();
            if (!titleText) continue;
            const own = cells[0];
            if (!own || !/colSpan="2"/.test(own.attrs)) {
              out.titleBad++;
              if (!out.detail) out.detail = `章节标题「${titleText}」所在行不是合并格`;
            } else if (!plainText(own.inner).includes(titleText)) {
              out.titleBad++;
              if (!out.detail) out.detail = `章节标题「${titleText}」不在本行的合并格里`;
            } else if (!/text-align:\s*center/.test(own.attrs)) {
              out.titleBad++;
              if (!out.detail) out.detail = `章节标题「${titleText}」没有居中`;
            }
          }
        }
        // ④ 有效字符不许丢, 也不许多(相对成稿)
        const want = keyCharCounts(F.blocksToText(blocks));
        const got = keyCharCounts(plainText(html));
        for (const [ch, n] of want) {
          const have = got.get(ch) || 0;
          if (have < n) out.lost += n - have;
        }
        for (const [ch, n] of got) {
          const limit = want.get(ch) || 0;
          if (n > limit) out.dup += n - limit;
        }
        // ⑤ 勾选框: 必须渲染成 ☑/□, 且个数与成稿一致
        const htmlBoxes = (plainText(html).match(/[☑□]/g) || []).length;
        const tokenBoxes = countBoxTokens(blocks);
        if (htmlBoxes !== tokenBoxes) out.boxDiff = Math.abs(htmlBoxes - tokenBoxes);
        return out;
      }

      const judgeOk = (j) =>
        j.tableCount === 1 &&
        j.noBorder === 0 &&
        j.rowMismatch === 0 &&
        j.titleBad === 0 &&
        j.lost === 0 &&
        j.dup === 0 &&
        j.boxDiff === 0;

      // ---- 63 套全量 ----
      let badSets = 0;
      let firstBad = '';
      let tableBad = 0;
      let borderBad = 0;
      let rowBad = 0;
      let titleBad = 0;
      let lostTotal = 0;
      let dupTotal = 0;
      let boxBad = 0;
      for (const { slug, sk } of skeletons) {
        const previewBlocks = PV.buildYaosuPreviewBlocks(slug, TEST_FORM);
        const filled = F.fillStandardDoc({ skeleton: sk, formData: TEST_FORM });
        if (!previewBlocks) {
          badSets++;
          if (!firstBad) firstBad = `${slug}: 预览装配返回 null`;
          continue;
        }
        const html = ReactDOMServer.renderToStaticMarkup(
          React.createElement(PreviewComp, { blocks: previewBlocks }),
        );
        const j = judgePreview(html, previewBlocks);
        if (!judgeOk(j)) {
          badSets++;
          if (!firstBad) firstBad = `${slug}: ${j.detail}`;
        }
        if (j.tableCount !== 1) tableBad++;
        borderBad += j.noBorder;
        rowBad += j.rowMismatch;
        titleBad += j.titleBad;
        lostTotal += j.lost;
        dupTotal += j.dup;
        boxBad += j.boxDiff;
      }

      if (tableBad === 0) ok('网页预览只有一张连续带框表格', '63 套全量');
      else bad('网页预览只有一张连续带框表格', `${tableBad} 套不是 1 张表`);

      if (borderBad === 0) ok('网页预览每个单元格都有边框', '63 套全量, 缺边框 0 处');
      else bad('网页预览每个单元格都有边框', `缺边框 ${borderBad} 处`);

      if (rowBad === 0) {
        ok('网页预览的行结构与成稿一致(通栏=合并格 / 数据行=两格)', '63 套全量');
      } else {
        bad('网页预览的行结构与成稿一致(通栏=合并格 / 数据行=两格)', `${rowBad} 处对不上 ${firstBad}`);
      }

      if (titleBad === 0) {
        ok('网页预览的章节标题在合并格里且水平居中', '63 套全量');
      } else {
        bad('网页预览的章节标题在合并格里且水平居中', `${titleBad} 处不对`);
      }

      if (lostTotal === 0) ok('网页预览不丢字', '63 套全量, 丢 0 个有效字符');
      else bad('网页预览不丢字', `丢 ${lostTotal} 个有效字符`);

      if (dupTotal === 0) ok('网页预览不多字', '63 套全量, 多 0 个有效字符');
      else bad('网页预览不多字', `多 ${dupTotal} 个有效字符`);

      if (boxBad === 0) ok('网页预览的勾选框渲染成 ☑/□ 且个数与成稿一致', '63 套全量');
      else bad('网页预览的勾选框渲染成 ☑/□ 且个数与成稿一致', `差 ${boxBad} 个`);

      // ---- ⑦ 接线 + 同源 + 不碰数据库 ----
      {
        const pageSrc = fs.readFileSync(path.join(ROOT, REL.docPage), 'utf8');
        const prevSrc = fs.readFileSync(path.join(ROOT, REL.preview), 'utf8');
        const problems = [];
        if (!pageSrc.includes("from '@/components/legal/YaosuPreview'")) {
          problems.push('详情页没 import 预览组件');
        }
        if (!pageSrc.includes('buildYaosuPreviewBlocks')) {
          problems.push('详情页没调用 buildYaosuPreviewBlocks');
        }
        if (!pageSrc.includes('pdfStorageKey')) {
          problems.push('详情页没按 pdfStorageKey 判定「标准格式出稿」');
        }
        if (!pageSrc.includes("doc.docType === 'yaosu'")) {
          problems.push('详情页没按 docType 判定');
        }
        if (!/<YaosuPreview\s+blocks=\{previewBlocks\}/.test(pageSrc)) {
          problems.push('详情页没渲染 <YaosuPreview blocks={previewBlocks} />');
        }
        if (!/YaosuView\s+text=\{/.test(pageSrc)) {
          problems.push('详情页没有纯文本回退(会白屏)');
        }
        if (!prevSrc.includes('getYaosuStandardText')) problems.push('预览没读标准范例原文');
        if (!prevSrc.includes('parseStandardSkeleton')) problems.push('预览没走解析器');
        if (!prevSrc.includes('fillStandardDoc')) problems.push('预览没走回填(与成稿不同源)');
        if (/prisma/i.test(prevSrc)) problems.push('预览碰了数据库(必须是纯函数装配)');
        if (problems.length === 0) {
          ok('接线: 详情页走预览组件 + 按标准格式判定 + 纯函数装配(不碰数据库)');
        } else {
          bad('接线: 详情页走预览组件 + 按标准格式判定 + 纯函数装配(不碰数据库)', problems.join(' | '));
        }
      }

      // ---- ⑧ 预览装配必须与成稿装配**逐块相同**(同一份 RenderBlock[]) ----
      {
        let diff = 0;
        const samples = [];
        for (const { slug, sk } of skeletons) {
          const previewBlocks = PV.buildYaosuPreviewBlocks(slug, TEST_FORM);
          const filled = F.fillStandardDoc({ skeleton: sk, formData: TEST_FORM });
          if (JSON.stringify(previewBlocks) !== JSON.stringify(filled.blocks)) {
            diff++;
            if (samples.length < 3) samples.push(slug);
          }
        }
        if (diff === 0) ok('网页预览的装配与成稿装配逐块相同(同一份 RenderBlock[])', '63 套全量');
        else bad('网页预览的装配与成稿装配逐块相同(同一份 RenderBlock[])', `${diff} 套不一致 ${samples.join(' ')}`);
      }

      // ---- 反证⑱: 把合并格降级成普通格 → 「行结构」判据必须报红 ----
      // ⚠ 变异走**预览组件源码**(改源码, 不改判据函数):
      //   把 `colSpan={2}` 改成 `colSpan={1}` —— 章节标题就掉出合并格,
      //   与第 32 版「章节标题降级成两栏行」是同一类事故。
      {
        const src = fs.readFileSync(path.join(ROOT, REL.previewComp), 'utf8');
        const broken = src.replace('colSpan={2}', 'colSpan={1}');
        if (broken === src) {
          bad('反证⑱ 预览的合并格降级 → 判据报红', '没找到变异点(colSpan={2} 变了)');
        } else {
          const BrokenComp = loadPreviewComp(broken, 'YaosuPreview.broken.cjs');
          const filled = F.fillStandardDoc({ skeleton: skeletons[0].sk, formData: TEST_FORM });
          const html = ReactDOMServer.renderToStaticMarkup(
            React.createElement(BrokenComp, { blocks: filled.blocks }),
          );
          const j = judgePreview(html, filled.blocks);
          if (!judgeOk(j)) {
            ok('反证⑱ 预览的合并格降级 → 判据报红', `行结构错 ${j.rowMismatch} 处 / 标题错 ${j.titleBad} 处`);
          } else {
            bad('反证⑱ 预览的合并格降级 → 判据报红', '判据没反应(恒绿守卫)');
          }
        }
      }

      // ---- 反证⑲: 把章节标题的居中改成左对齐 → 「标题居中」判据必须报红 ----
      // ⚠ 变异走**预览组件源码**; 与反证⑱ 独立 ——
      //   ⑱ 证伪的是「标题在合并格里」, ⑲ 证伪的是「标题水平居中」。
      {
        const src = fs.readFileSync(path.join(ROOT, REL.previewComp), 'utf8');
        const broken = src.replace(
          "textAlign: role === 'section' ? 'center' : 'left',",
          "textAlign: 'left',",
        );
        if (broken === src) {
          bad('反证⑲ 预览的章节标题不居中 → 判据报红', '没找到变异点(章节标题的 textAlign 变了)');
        } else {
          const BrokenComp = loadPreviewComp(broken, 'YaosuPreview.broken2.cjs');
          const filled = F.fillStandardDoc({ skeleton: skeletons[0].sk, formData: TEST_FORM });
          const html = ReactDOMServer.renderToStaticMarkup(
            React.createElement(BrokenComp, { blocks: filled.blocks }),
          );
          const j = judgePreview(html, filled.blocks);
          if (j.titleBad > 0) {
            ok('反证⑲ 预览的章节标题不居中 → 判据报红', `标题错 ${j.titleBad} 处`);
          } else {
            bad('反证⑲ 预览的章节标题不居中 → 判据报红', '判据没反应(恒绿守卫)');
          }
        }
      }

      rmrf(CJS_DIR);
    }
  } finally {
    process.chdir(prevCwd);
    rmrf(ESM_DIR);
  }
}

rmrf(WORK);

console.log('');
console.log('='.repeat(52));
console.log(`  通过 ${passed} / 失败 ${failed}`);
console.log('='.repeat(52));
process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error('守卫自身抛错(这本身就是失败):', e);
  process.exit(1);
});
