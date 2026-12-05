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
  texts: 'src/lib/data/yaosu-standard-texts.ts',
  sources: 'scripts/yaosu-sources.json',
  gen: 'scripts/gen-yaosu-standard-texts.cjs',
  route: 'src/app/api/legal/yaosu/standard/route.ts',
  pdfRoute: 'src/app/api/legal/documents/[id]/pdf/route.ts',
  form: 'src/components/legal/YaosuForm.tsx',
  docPage: 'src/app/(dashboard)/dashboard/legal/documents/[id]/page.tsx',
  schema: 'prisma/schema.prisma',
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
