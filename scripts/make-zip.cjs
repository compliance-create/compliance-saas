// scripts/make-zip.cjs
// 用纯 Node 打 zip (避免 PowerShell 编码问题 + 支持排除规则)
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(ROOT, '.zip-stage');
const OUT = 'C:\\Users\\Administrator\\Desktop\\compliance-saas.zip';

// 排除规则
// 注意: .cache 是合同审阅的原始 docx 运行时缓存, 里面是用户上传的合同原件,
//       绝不能进包 (会随部署传到生产, 也可能泄露客户合同)
const EXCLUDE_DIRS = new Set([
  'node_modules', '.next', '.git', 'logs', '.zip-stage', '.cache', '.tcheck', '.tcheck2',
  // 本地开发用的测试素材目录 (test/sample-contract.docx 等), 生产用不到, 也不该带合同样例上去
  'test',
  // 回归测试集: 只在本地跑, 不进生产包
  'tests',
  // 一次性验证脚本目录 (基准抽取 / Excel 端到端核对等), 只在本地跑
  '_work',
  // ⚠ 微信支付证书目录 (2026-11-17):
  //   里面是**商户 API 私钥**(apiclient_key.pem)。
  //   它是服务器上的东西, 由 deploy/set-wechat-pay.sh 从用户单独上传的目录放进去,
  //   **绝不能**跟着交付包走 —— 否则私钥会出现在: 本地桌面上的 zip、
  //   用户的下载目录、任何拿到包的人手里。
  'certs',
  // 误建的一次性空目录 (本地某次命令敲错留下的)
  '-c', '.exe', 'head -c 33',
  // ⚠ storage/ (2026-11-19 安全整改):
  //   里面是**运行时产生的用户数据** ——
  //     storage/reports/<userId>/*  合规报告 PDF/DOCX (含公司名、审核明细、量化金额)
  //     storage/legal/<userId>/*    法律文书 docx (含姓名、身份证号、住址)
  //   它是服务器上的东西, 由应用运行时写入, **绝不能**跟着交付包走 ——
  //   否则本地开发机上生成的一份真实客户报告会随包上传到服务器/落到桌面 zip 里。
  'storage',
]);

// ⚠ 按**相对路径**排除的目录 (2026-11-19 安全整改)
//
//   public/docs  —— 旧实现把合规报告落在 public/docs/generated/, Next.js 会把
//   public/ 当静态目录对外服务, 任何人拿到 URL 就能匿名下载。报告已改存
//   storage/reports/, 这个目录是历史遗留, 里面还躺着已生成的真实报告。
//   它既不该进包, 也不该留在服务器上(部署脚本会清掉它)。
//
//   ⚠ 打包端与指纹端(scripts/pkg-fingerprint.cjs)**必须用同一套规则**,
//     否则「内容指纹一致」会永远误报不匹配。
const EXCLUDE_REL_DIRS = new Set([
  'public/docs',
  // ⚠ content/labour-guide/assets/charts (2026-11-28 版权整改):
  //   里面是**从出版物页面直接渲染出来的扫描图**(33 张 PNG, 约 9.8MB)。
  //   它们是出版物的**原创图示作品**, 本站没有该书的授权, 页面又是公开可见的,
  //   所以既不能对外服务, 也不该跟着交付包上传到生产服务器。
  //   ⚠ 用**相对路径**排除, 不能用裸目录名 assets ——
  //     仓库根的 assets/fonts/ 是自带字体(导出 PDF 的中文全靠它),
  //     按目录名排除会把字体也踢出包, 导出的 PDF 中文全是乱码。
  //     tests/deploy/pkg-guard.test.sh 会因此判红。
  //     (注: 那个守卫是按字面量 grep 本文件的, 所以**注释里也别写带引号的 assets**,
  //      否则它会把注释当成"排除了 assets 目录"而误判。)
  //   ⚠⚠ 打包端与指纹端(scripts/pkg-fingerprint.cjs)**必须用同一套规则**,
  //     否则「内容指纹一致」会永远误报不匹配, 部署在第 4.5 步直接 err 停。
  //   ✅ 自绘版式图 content/labour-guide/assets/charts-redrawn/ **不排除** ——
  //     那是我们自己的作品, 站点要用的就是它。
  'content/labour-guide/assets/charts',
  // ⚠ content/labour-guide/data (2026-11-28 版权整改):
  //   抽取层: 书内章节正文(chapters.json 987KB) + 图像理解中间产物(_extraction/),
  //   合计约 2.5MB 的**出版物原文**。
  //   为什么服务器上不需要它: 只有**构建脚本**读它(build-*.mjs), 构建在本机做;
  //   运行时(ai/datasets.ts)读的是 datasets/1..4, 不碰 data/。
  //   → 排除掉, 包里不留书内章节正文。
  //   ⚠ datasets/1..4 **不排除** —— 那是 AI 端口的检索源, 运行时真的要用。
  //   ⚠⚠ 打包端与指纹端必须同步改, 否则内容指纹永远对不上, 部署第 4.5 步直接 err 停。
  'content/labour-guide/data',
]);
const EXCLUDE_FILES = new Set([
  'build.log', 'compliance-saas.zip', 'package-lock.json.bak', '.git-commit-msg.txt',
  // ⚠ 本地 .env 是 dev 配置(DATABASE_URL=file:./dev2.db / NEXTAUTH_URL=localhost),
  //    绝不能进包: 解压时会覆盖生产 .env(虽然 deploy.sh 紧接着会还原),
  //    但那段时间生产目录里躺着 dev 密钥, 而且 dev 密钥会跟着每个 zip 传到服务器。
  //    注意只排除 .env, .env.example 要保留(部署时用它同步新字段)。
  '.env',
  // ⚠ 一次性明文凭据种子:
  //    wechat-seed.env = 微信支付 APIv3 明文密钥
  //    它**不进包** —— 微信那套凭据由用户自己在服务器上按模板填,
  //    没必要在本地留一份明文。
  'wechat-seed.env',
]);
// ⚠⚠ admin-seed.env **故意不在上面的排除名单里** —— 它**可以**进包!
//   它是「管理员明文密码从本地送到服务器」的**唯一传输通道**
//   (见 AGENTS.md 第 57 条: 密码全程不进对话/不进 shell 历史/不进命令行参数)。
//   注意: `scripts/pkg-fingerprint.cjs` 那边**要排除**它 ——
//   服务器上 set-admin-account.sh 用完会把它删掉, 不排除的话
//   部署末尾的「内容指纹一致」会误报不匹配。
//   两边规则不同是有意的: 打包端负责"送到", 指纹端负责"送达后消失也不影响比对"。
//
// ⚠ 2026-11-18 更新: 管理员账号**已经建好并验证可用**
//   (admin@zqzxfsbd.cn, 密码在服务器 /opt/.compliance-saas.admin-password),
//   所以本地的 deploy/admin-seed.env 已删除 —— **以后的包不再带明文管理员密码**。
//   (服务器上的旧 zip /home/ubuntu/compliance-saas.zip 里还有一份, 下一轮包上传后删掉它。)
//   以后要**重建或重置**管理员账号时:
//     ① 把 admin-seed.env 放回 deploy/ 再打包(它会自动进包, 指纹端照旧排除);
//     ② 或直接用手工模式, 密码不进包也不进 shell 历史:
//        sudo bash /opt/compliance-saas/deploy/set-admin-account.sh '邮箱' '密码'
const EXCLUDE_FILE_PATTERNS = [
  /\.log$/,
  /\.tsbuildinfo$/,
  /\.zip-stage/,
  /^\.tcheck\d*$/,
  /^\.t-.*\.(sh|cjs|js)$/,   // 一次性验证脚本
  /^add-.*\.cjs$/,   // 一次性插桩脚本
  /^fix-.*\.cjs$/,
  /\.db$/,   // prisma/dev.db, dev2.db —— 本地 SQLite 开发库, 生产用 PostgreSQL
  /\.pem$/,  // ⚠ 任何私钥/证书文件都不进包(2026-11-17)
];

function shouldExcludeFile(rel) {
  const base = path.basename(rel);
  if (EXCLUDE_FILES.has(base)) return true;
  for (const re of EXCLUDE_FILE_PATTERNS) if (re.test(base)) return true;
  return false;
}

function shouldExcludeDir(name, relDir) {
  if (EXCLUDE_DIRS.has(name)) return true;
  if (relDir && EXCLUDE_REL_DIRS.has(relDir)) return true;
  return false;
}

// 清空临时目录
if (fs.existsSync(TMP)) {
  execSync(`rm -rf "${TMP}"`, { shell: 'cmd.exe', stdio: 'pipe' });
}
fs.mkdirSync(TMP, { recursive: true });

// 拷贝文件
let count = 0;
function walk(src, dest) {
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const e of entries) {
    if (e.isDirectory()) {
      const srcSub = path.join(src, e.name);
      const relDir = path.relative(ROOT, srcSub).split(path.sep).join('/');
      if (shouldExcludeDir(e.name, relDir)) continue;
      const destSub = path.join(dest, e.name);
      fs.mkdirSync(destSub, { recursive: true });
      walk(srcSub, destSub);
    } else {
      const rel = path.relative(ROOT, path.join(src, e.name));
      if (shouldExcludeFile(rel)) continue;
      fs.copyFileSync(path.join(src, e.name), path.join(dest, e.name));
      count++;
    }
  }
}

walk(ROOT, TMP);

// ============================================================
// 包的身份信息 (2026-11-15 加)
// ============================================================
// 为什么加:
//   2026-11-15 生产上出现过「传了新包, 部署完代码还是旧的」——
//   服务器上 /root/ 留着一个旧包, 部署脚本按 /root > /home/ubuntu 的优先级
//   用了旧的, 而且脚本当时**不打印它选了哪个包**, 事后无从查起。
//   现在包里带一份 BUILD_INFO.txt(什么时候打的、多少文件、多大),
//   部署脚本解包后直接打出来 —— 「线上跑的是哪一版」变成一眼可见。
const fs2 = require('fs');
const { fingerprint } = require('./pkg-fingerprint.cjs');
function walkSize(dir) {
  let bytes = 0;
  let files = 0;
  for (const name of fs2.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs2.statSync(full);
    if (st.isDirectory()) {
      const r = walkSize(full);
      bytes += r.bytes;
      files += r.files;
    } else {
      bytes += st.size;
      files += 1;
    }
  }
  return { bytes, files };
}
const sizeInfo = walkSize(TMP);
// 源码内容指纹: 打包进去的每一个文件的 sha256 汇总。
// 写在 BUILD_INFO.txt 里 → 部署端解压后重算一次, 对不上就说明「跑的不是这个包」。
// 比 zip 的 MD5 可靠: zip 被重新压缩一次 MD5 就变, 指纹不变。
const fp = fingerprint(TMP);
const buildInfo = [
  '构建时间: ' + new Date().toISOString(),
  '文件数: ' + sizeInfo.files,
  '总字节: ' + sizeInfo.bytes,
  '源码指纹: ' + fp.digest,
  '本文件在包根目录, 部署脚本会把它打出来',
  '',
].join('\n');
fs2.writeFileSync(path.join(TMP, 'BUILD_INFO.txt'), buildInfo, 'utf8');
console.log('BUILD_INFO.txt 已写入 (文件数 ' + sizeInfo.files + ', 总字节 ' + sizeInfo.bytes + ')');
console.log('源码指纹: ' + fp.digest + ' (' + fp.files + ' 个文件)');
console.log('Copied files:', count);

// ============================================================
// 用 bsdtar (libarchive) 打 zip — 生成 **正斜杠** 路径
// 背景: PowerShell Compress-Archive / 7z 在 Windows 上会写 backslash 路径,
//       导致 Linux unzip 出 "src\lib\plans.ts" 这种字面文件名, 部署失败
// bsdtar (Windows 10+ 自带, macOS/Linux 自带) 始终用 POSIX 正斜杠
// ============================================================
if (fs.existsSync(OUT)) fs.unlinkSync(OUT);

function tarPack() {
  // ⚠ 2026-11-15 踩到的坑: **PATH 里的 tar 不一定是 bsdtar**。
  //   从 Git Bash 跑这个脚本时, PATH 里排前面的是 Git 自带的 **GNU tar**,
  //   它把 "C:\Users\..." 当成「远程主机名」→ 报 "Cannot connect to C:",
  //   于是脚本静默回退到 Compress-Archive → 产出**反斜杠路径**的 zip
  //   (本地 zipcheck 会发现关键文件全「缺失」, Linux 上解压直接炸)。
  //   所以这里显式用 C:\Windows\System32\tar.exe (bsdtar);
  //   回退改成**硬报错**(Compress-Archive 写反斜杠路径, 宁可当场炸)。
  const BSDTAR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  const tarBin = fs.existsSync(BSDTAR) ? BSDTAR : 'tar';
  execSync(`"${tarBin}" -a -c -f "${OUT}" -C "${TMP}" .`, { stdio: 'pipe' });
}

try {
  tarPack();
} catch (e) {
  console.error('bsdtar 打包失败, 已中止(不回退 Compress-Archive: 它写反斜杠路径):', e.message);
  process.exit(1);
}

// 清理临时目录
if (fs.existsSync(TMP)) {
  execSync(`rm -rf "${TMP}"`, { shell: 'cmd.exe', stdio: 'pipe' });
}

const size = fs.statSync(OUT).size;
console.log('ZIP ready:', OUT);
console.log('Size:', (size / 1024).toFixed(1) + ' KB', '(' + size + ' bytes)');

// =====================================================
// 打完包立刻验: 条目路径必须是正斜杠
// =====================================================
// 不验的话, 坏包会一路传到服务器才炸, 而本地一切看起来完全正常。
(async () => {
  try {
    const JSZip = require('jszip');
    const zip = await JSZip.loadAsync(fs.readFileSync(OUT));
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
    const bad = names.filter((n) => n.includes('\\'));
    if (bad.length) {
      console.error('✗ 打包失败: ' + bad.length + ' 个条目用了反斜杠路径(前端: ' + bad[0] + ')');
      console.error('  Linux 上解压会得到 "src\\lib\\xxx.ts" 这种字面文件名, 部署直接失败。');
      process.exit(1);
    }
    console.log('条目路径校验: ' + names.length + ' 个条目全部是正斜杠 ✓');
    console.log('  样例: ' + names.slice(0, 3).join(' | '));

    // ------------------------------------------------------------
    // 条目名必须全是 ASCII —— 2026-11-17 踩到的一个真坑
    // ------------------------------------------------------------
    // bsdtar 在 Windows 上把**中文文件名按本地代码页(GBK/CP936)**写进 zip,
    // 而且**不设 UTF-8 标志位**(general purpose flag 的 0x800 位)。
    // 于是 Linux 上 unzip 按 UTF-8/CP437 去解释那些字节 → 文件名乱码
    //   → 服务器上算出来的**内容指纹**跟包里的对不上
    //   → 部署在 4.5 步直接 err 停住(而且日志里看不出是名字的问题)。
    // 处置: 仓库里的文件名一律用 ASCII; 打包时发现非 ASCII 就**当场失败**,
    //  绝不让它悄悄进到服务器上。
    const nonAscii = names.filter((n) => /[^\x00-\x7F]/.test(n));
    if (nonAscii.length) {
      console.error('✗ 打包失败: ' + nonAscii.length + ' 个条目名含非 ASCII 字符:');
      for (const n of nonAscii.slice(0, 10)) console.error('    ' + n);
      console.error('  原因: bsdtar 在 Windows 上按 GBK 写文件名且不设 UTF-8 标志位,');
      console.error('  Linux 上 unzip 后会乱码 → 内容指纹对不上 → 部署直接失败。');
      console.error('  处置: 把这些文件改成 ASCII 文件名(内容可以是中文)。');
      process.exit(1);
    }
    console.log('条目名编码校验: 全部 ASCII ✓');
  } catch (e) {
    console.error('条目路径校验没跑起来(打包本身已完成):', e.message);
    process.exit(1);
  }
})();
