// =====================================================
// 交付包 · 源码内容指纹 (2026-11-15)
// =====================================================
// 为什么需要它:
//   zip 的 **MD5 是「传输完整性」**, 不是「内容身份」——
//   只要文件被重新压缩一次(服务器上的归一化、面板上传、scp 传参) MD5 就变,
//   于是「跟本地对不上」这件事会**反复出现**, 让人怀疑包没传对,
//   其实代码可能完全没问题。
//
//   指纹是「**内容身份****: 对打包进去的每一个文件算 sha256,
//   按路径排序后拼成一个串再算 sha256。
//   重新压缩不动内容 → 指纹不变; 内容改了一个字节 → 指纹必变。
//
// 关键: **打包端和部署端必须用同一个实现**, 否则没有可比性。
//   所以这个文件两边都用:
//     打包: node scripts/pkg-fingerprint.cjs <目录>
//     部署: node scripts/pkg-fingerprint.cjs <目录>  (deploy.sh 里调用)
//
// 排除规则(两边一致, 且**必须排除会被部署过程改写的文件**):
//   目录: node_modules / .next / logs / .cache / .zip-stage / .git
//   文件: .env(部署时还原生产密钥) / BUILD_INFO.txt(它自己装着指纹)
//         / ecosystem.config.js(部署时生成) / *.zip / *.tsbuildinfo / *.db / *.log
//
// 用法: node scripts/pkg-fingerprint.cjs <目录>
// 输出: sha256:<hex>
//
// ⚠ 目录名里带空格/中文都没关系(整个用参数传), 输出纯 ASCII。
// =====================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SKIP_DIRS = new Set([
  'node_modules', '.next', 'logs', '.cache', '.zip-stage', '.git',
  '.tcheck', '.tcheck2', 'coverage',
  // ⚠ 微信支付证书目录 (2026-11-17):
  //   里面是**商户 API 私钥** + 微信平台证书, 绝不能进交付包。
  //   但服务器上的 APP_DIR 里**一定会有**它(支付通道要靠它验签/签名),
  //   所以两边必须一致地排除 —— 否则服务器上的指纹会把 certs/ 算进去,
  //   而本地包里没有 → 「内容指纹一致」永远误报不匹配。
  'certs',
  // ⚠ storage/ (2026-11-19 安全整改):
  //   运行时用户数据(合规报告 PDF/DOCX、法律文书 docx), 本地包里没有,
  //   服务器上一定有 → 两边必须一致地排除。
  'storage',
]);

// ⚠ 按相对路径排除的目录 (2026-11-19 安全整改)
//   public/docs —— 旧实现把报告落在 public/docs/generated/, 已被 public/ 静态服务
//   匿名下载。报告已改存 storage/reports/, 这个目录是历史遗留。
//   ⚠ 必须与 scripts/make-zip.cjs 的 EXCLUDE_REL_DIRS 完全一致。
//
// ⚠ content/labour-guide/assets/charts (2026-11-28 版权整改):
//   出版物页面直接渲染出来的扫描图(33 张 PNG, 约 9.8MB) —— 出版物的原创图示作品,
//   本站无授权 → 不进交付包、不上生产服务器。
//   ⚠ 用相对路径而非裸目录名 assets —— 根 assets/fonts/ 是自带字体, 必须进包。
//     (注: tests/deploy/pkg-guard.test.sh 按字面量 grep 本文件,
//      注释里别写带引号的 assets, 否则会被误判成"排除了 assets 目录"。)
//   ⚠ 必须与 scripts/make-zip.cjs 的 EXCLUDE_REL_DIRS 完全一致,
//     否则「内容指纹一致」永远误报不匹配, 部署在第 4.5 步直接 err 停。
const SKIP_REL_DIRS = new Set([
  'public/docs',
  'content/labour-guide/assets/charts',
  // ⚠ content/labour-guide/data (2026-11-28 版权整改):
  //   抽取层, 含书内章节正文 —— 只有构建脚本读, 服务器运行时用不到, 不进交付包。
  //   ⚠ 必须与 scripts/make-zip.cjs 的 EXCLUDE_REL_DIRS 完全一致,
  //     否则「内容指纹一致」永远误报不匹配, 部署在第 4.5 步直接 err 停。
  'content/labour-guide/data',
]);

const SKIP_FILES = new Set([
  '.env', 'BUILD_INFO.txt', 'ecosystem.config.js', 'compliance-saas.zip',
  'package-lock.json.bak', 'build.log', '.git-commit-msg.txt',
  // ⚠ 一次性管理员种子文件 (2026-11-16):
  //   里面是明文的 SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD, 只用来把管理员账号
  //   一次性传到服务器(部署后由 deploy/set-admin-account.sh 用掉并删掉)。
  //   必须排除, 否则: 包里有它 → 指纹把它算进去; 服务器上删掉它 → 指纹变了 →
  //   部署末尾的「内容指纹一致」会误报不匹配, 而且以后每次比对都对不上。
  'admin-seed.env',
  // ⚠ 一次性微信支付种子文件 (2026-11-17): 同理, 明文 APIv3 密钥, 用完即删
  'wechat-seed.env',
]);

const SKIP_FILE_PATTERNS = [
  /\.tsbuildinfo$/,
  /\.zip$/,
  /\.db$/,
  /\.log$/,
  /^\.env\..*\.local$/,
  // ⚠ 私钥/证书文件: 任何 *.pem 都不进指纹(同上, 服务器上有、本地包里没有)
  /\.pem$/,
];

/** 递归收集相对路径(正斜杠, 字典序) */
function collect(dir, prefix, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const rel = prefix ? prefix + '/' + e.name : e.name;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      if (SKIP_REL_DIRS.has(rel)) continue;
      collect(full, rel, out);
    } else if (e.isFile()) {
      if (SKIP_FILES.has(e.name)) continue;
      let skip = false;
      for (const re of SKIP_FILE_PATTERNS) {
        if (re.test(e.name)) { skip = true; break; }
      }
      if (skip) continue;
      out.push({ rel, full });
    }
    // 符号链接: 跳过(内容不保证一致)
  }
  return out;
}

/** 目录 → 指纹 */
function fingerprint(dir) {
  const files = collect(dir, '', []);
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const h = crypto.createHash('sha256');
  for (const f of files) {
    const fh = crypto.createHash('sha256');
    fh.update(fs.readFileSync(f.full));
    h.update(f.rel + '\n' + fh.digest('hex') + '\n');
  }
  return { digest: 'sha256:' + h.digest('hex'), files: files.length };
}

if (require.main === module) {
  const dir = process.argv[2];
  if (!dir || !fs.existsSync(dir)) {
    console.error('用法: node scripts/pkg-fingerprint.cjs <目录>');
    process.exit(2);
  }
  const r = fingerprint(dir);
  console.log(r.digest);
  // 文件数打到 stderr, 方便人工核对(不污染 stdout 的指纹输出)
  process.stderr.write('文件数: ' + r.files + '\n');
}

module.exports = { fingerprint };
