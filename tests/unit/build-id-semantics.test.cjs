// =====================================================
// 部署判据守卫 · BUILD_ID 的语义 (2026-11-30)
// =====================================================
//
// 查什么:
//   1. 本项目**没有**在 next.config.mjs 里配 generateBuildId
//      → Next 14 默认用 nanoid() **随机**生成 buildId
//      (node_modules/next/dist/build/generate-build-id.js)
//      → 「BUILD_ID 变了」**证明不了**部署的是新代码, 「BUILD_ID 没变」也**说明不了**代码没变。
//   2. deploy.sh 里 BUILD_ID 只允许当「build 有没有成功」的**存在性检查**与**打印**,
//      不许被拿来做「变了/没变 → 成不成功」的判据。
//   3. 真正能当内容判据的是**内容指纹**:
//      解压后重算 scripts/pkg-fingerprint.cjs, 跟包里的 BUILD_INFO.txt 对比。
//      这个检查必须真的在部署流程里被调用(不然第 1、2 条的结论就没有替代品)。
//   4. 文档里不许再出现「buildId 由代码内容决定」这种断言
//      (带更正标记的句子不算 —— 更正本身要留在文档里)。
//
// 为什么要有这个守卫:
//   2026-11-15 的复盘把「旧代码重建会得到同一个 BUILD_ID」当成事实写进了
//   AGENTS.md 第 37 条和 docs/STATUS-2026-11-14.md, 流传了很久。
//   2026-11-30 实测打脸: 只改了 tests/ 与文档、**src/ 零改动**的一次部署,
//   buildId 照样从 C5LaYjDfpvAE9GwPpShX5 变成 oYWPho5HvsLwy2U0GpeNh。
//   → 前提错了, 判据链就错了。前提必须钉住, 不能靠"大家都这么说"。
//
// 反证(本文件自带):
//   ① 给 next.config.mjs 加 generateBuildId → 守卫必须报红(语义变了, 要同步文档)
//   ② 给 deploy.sh 加一行"拿 BUILD_ID 跟上次比" → 守卫必须报红
//   ③ 给某份文档加一句断言"buildId 由代码内容决定" → 守卫必须报红
//   守卫恒真 = 没有守卫, 所以这三条失败即算本测试失败。
//
// 用法: node tests/unit/build-id-semantics.test.cjs [ROOT]
// =====================================================
const fs = require('fs');
const os = require('os');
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

// ------------------------------------------------------------
// shell 注释剥离: 行内 '#' 只有在「行首或前面是空白」且不在引号里时才是注释。
//   (直接按 '#' 截断会把字符串里的 '#' 也吃掉 —— 那是另一种假阳性)
//   用它是因为 deploy.sh 里那几句解释 BUILD_ID 的注释里就写着
//   「BUILD_ID 没变」—— 不剥注释就会把注释当成用法, 守卫就成了假阳性机器。
// ------------------------------------------------------------
function stripShellComments(text) {
  return text.split(/\r?\n/).map((line) => {
    let out = '';
    let quote = null;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quote) {
        out += ch;
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === "'" || ch === '"') { quote = ch; out += ch; continue; }
      if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) break;
      out += ch;
    }
    return out;
  }).join('\n');
}

// ------------------------------------------------------------
// 检查 1: next.config.mjs 不能配 generateBuildId
// ------------------------------------------------------------
function checkConfig(configText) {
  const problems = [];
  if (/generateBuildId/.test(configText)) {
    problems.push(
      'next.config.mjs 里出现了 generateBuildId —— buildId 的语义变了(不再是随机), ' +
      'AGENTS.md 第 37 条与 STATUS 文档里的说明必须同步改, 这个守卫也要重新评估。'
    );
  }
  return problems;
}

// ------------------------------------------------------------
// 检查 2: deploy.sh 里 BUILD_ID 只允许三种用法
// ------------------------------------------------------------
const BUILD_ID_ALLOWED = [
  // ① 存在性检查: build 成功没成功
  /^\s*if \[ ! -f "\$APP_DIR\/\.next\/BUILD_ID" \]; then\s*$/,
  // ② 报错文案
  /^\s*err ".*BUILD_ID/,
  // ③ 打印
  /^\s*log ".*BUILD_ID/,
];

function checkDeploy(deployText) {
  const problems = [];
  const code = stripShellComments(deployText);
  code.split(/\r?\n/).forEach((line, i) => {
    if (!line.includes('BUILD_ID')) return;
    if (BUILD_ID_ALLOWED.some((re) => re.test(line))) return;
    problems.push(
      `deploy.sh 第 ${i + 1} 行把 BUILD_ID 用在了别的地方: ${line.trim()}\n` +
      '        → BUILD_ID 是每次构建随机生成的, 不能拿它做「变了/没变 → 成不成功」的判据。'
    );
  });
  // 内容指纹判据必须真的被调用(否则就没有替代 BUILD_ID 的东西了)
  if (!/pkg-fingerprint\.cjs/.test(code)) {
    problems.push('deploy.sh 里找不到 pkg-fingerprint.cjs —— 内容指纹判据没接上。');
  }
  if (!/BUILD_INFO\.txt/.test(code)) {
    problems.push('deploy.sh 里找不到 BUILD_INFO.txt —— 没有跟包里的指纹做比对。');
  }
  if (!/"\$ACTUAL_FP" = "\$EXPECT_FP"/.test(code)) {
    problems.push('deploy.sh 里没看到实际指纹与期望指纹的比对 —— 内容指纹检查形同虚设。');
  }
  return problems;
}

// ------------------------------------------------------------
// 检查 3: 文档里不许再断言「buildId 由代码内容决定」
// ------------------------------------------------------------
const FALSE_CLAIM = /buildId[^\n]{0,40}由\s*\*{0,2}代码内容/;
const CORRECTION_MARKERS = ['不是', '错的', '更正', '已更正', '⚠', '打脸', '随机'];

function checkDocs(docs) {
  const problems = [];
  for (const { name, text } of docs) {
    text.split(/\r?\n/).forEach((line, i) => {
      if (!FALSE_CLAIM.test(line)) return;
      if (CORRECTION_MARKERS.some((m) => line.includes(m))) return; // 更正句本身不算
      problems.push(
        `${name}:${i + 1} 还在断言「buildId 由代码内容决定」: ${line.trim()}\n` +
        '        → Next 默认随机生成 buildId, 这句是错的(更正句要留着, 但不能留成断言)。'
      );
    });
  }
  return problems;
}

// ------------------------------------------------------------
// 主检查: 跑真实仓库
// ------------------------------------------------------------
console.log('▶ buildId 语义: next.config.mjs 没配 generateBuildId(= 每次构建随机)');
const configText = fs.readFileSync(path.join(ROOT, 'next.config.mjs'), 'utf8');
const configProblems = checkConfig(configText);
if (configProblems.length === 0) {
  ok('next.config.mjs 没有 generateBuildId —— buildId 是随机的, 不能当部署判据');
} else {
  configProblems.forEach((p) => bad('buildId 语义前提被改了', p));
}

console.log('');
console.log('▶ deploy.sh 里 BUILD_ID 只当存在性检查与打印');
const deployText = fs.readFileSync(path.join(ROOT, 'deploy', 'deploy.sh'), 'utf8');
const deployProblems = checkDeploy(deployText);
if (deployProblems.length === 0) {
  ok('deploy.sh 没有拿 BUILD_ID 做成败判据');
  ok('deploy.sh 真的调用了内容指纹并与 BUILD_INFO.txt 比对');
} else {
  deployProblems.forEach((p) => bad('deploy.sh 的 BUILD_ID 用法有问题', p));
}

console.log('');
console.log('▶ 文档里没有把「buildId 由代码内容决定」当事实写');
const docFiles = [];
const docsDir = path.join(ROOT, 'docs');
if (fs.existsSync(docsDir)) {
  for (const f of fs.readdirSync(docsDir)) {
    if (!f.endsWith('.md')) continue;
    docFiles.push({ name: 'docs/' + f, text: fs.readFileSync(path.join(docsDir, f), 'utf8') });
  }
}
const agentsPath = path.join(ROOT, 'AGENTS.md');
if (fs.existsSync(agentsPath)) {
  docFiles.push({ name: 'AGENTS.md', text: fs.readFileSync(agentsPath, 'utf8') });
}
const docProblems = checkDocs(docFiles);
if (docProblems.length === 0) {
  ok(`${docFiles.length} 份文档里没有过时的「buildId 由代码内容决定」断言`);
} else {
  docProblems.forEach((p) => bad('文档里还有过时的 buildId 断言', p));
}

// ------------------------------------------------------------
// 反证: 把前提改坏, 守卫必须报红
// ------------------------------------------------------------
console.log('');
console.log('▶ 反证: 守卫必须能抓住前提被改坏(恒绿的守卫等于没有守卫)');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'buildid-'));
try {
  fs.mkdirSync(path.join(tmpRoot, 'deploy'), { recursive: true });
  fs.mkdirSync(path.join(tmpRoot, 'docs'), { recursive: true });

  // 反证 ①: 配了 generateBuildId
  fs.writeFileSync(
    path.join(tmpRoot, 'next.config.mjs'),
    configText + '\nexport default { generateBuildId: async () => "fixed-id" };\n'
  );
  const p1 = checkConfig(fs.readFileSync(path.join(tmpRoot, 'next.config.mjs'), 'utf8'));
  if (p1.length > 0) ok('反证①: 配了 generateBuildId → 报红');
  else bad('反证①: 配了 generateBuildId → 守卫没反应(恒绿)');

  // 反证 ②: deploy.sh 拿 BUILD_ID 跟上次比
  const badDeploy = deployText.replace(
    /^(log "build 完成 \(BUILD_ID: \$\(cat \$APP_DIR\/\.next\/BUILD_ID\)\)")$/m,
    '$1\nOLD_BID=$(cat /opt/old/.next/BUILD_ID 2>/dev/null || true)\n[ "$OLD_BID" != "$NEW_BID" ] && log "BUILD_ID 变了"'
  );
  fs.writeFileSync(path.join(tmpRoot, 'deploy', 'deploy.sh'), badDeploy);
  const p2 = checkDeploy(fs.readFileSync(path.join(tmpRoot, 'deploy', 'deploy.sh'), 'utf8'));
  if (p2.length > 0) ok('反证②: 拿 BUILD_ID 跟上次比 → 报红');
  else bad('反证②: 拿 BUILD_ID 跟上次比 → 守卫没反应(恒绿)');

  // 反证 ③: 文档里再写一遍那个错误断言
  fs.writeFileSync(
    path.join(tmpRoot, 'docs', 'fake.md'),
    'Next 的 buildId 由代码内容决定, 旧代码重建会得到同一个 id。\n'
  );
  const p3 = checkDocs([{ name: 'docs/fake.md', text: fs.readFileSync(path.join(tmpRoot, 'docs', 'fake.md'), 'utf8') }]);
  if (p3.length > 0) ok('反证③: 文档里再写那个错误断言 → 报红');
  else bad('反证③: 文档里再写那个错误断言 → 守卫没反应(恒绿)');

  // 反证 ④: 更正句**不该**被误报
  fs.writeFileSync(
    path.join(tmpRoot, 'docs', 'fixed.md'),
    '> 更正: Next 的 buildId **不是**由代码内容决定的, 它是每次构建随机生成的。\n'
  );
  const p4 = checkDocs([{ name: 'docs/fixed.md', text: fs.readFileSync(path.join(tmpRoot, 'docs', 'fixed.md'), 'utf8') }]);
  if (p4.length === 0) ok('反证④: 更正句不被误报(守卫不是噪音源)');
  else bad('反证④: 更正句被误报了', p4[0]);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

console.log('');
console.log('════════════════════════════════');
console.log(`  通过 ${PASS} / 失败 ${FAIL}`);
console.log('════════════════════════════════');
process.exit(FAIL === 0 ? 0 : 1);
