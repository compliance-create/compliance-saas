// =====================================================
// 造「条目名带 ./ 前缀」的 zip 夹具 (2026-11-15)
// =====================================================
// 为什么需要:
//   bsdtar 打出来的 zip, 条目名带 './' 前缀(./deploy/deploy.sh)。
//   而 unzip 的**模式匹配是逐字的** —— 模式 'deploy/deploy.sh' 匹配不上,
//   会报 "caution: filename not matched" 然后**静默退回旧脚本**
//   (stderr 被 2>/dev/null 吞掉, 外面什么异常都看不见)。
//   这就是「配了却没生效」的温床。
//
// 这个夹具专门用来**实跑**验证 deploy.sh 的自举提取逻辑。
//
// 用法: node tests/deploy/make-fixture-zip.cjs <输出zip> [dot|plain|none]
//   dot   → 条目名带 './' 前缀(复现 bsdtar 的真实产物)
//   plain → 条目名不带前缀(复现别的打包工具的产物)
//   none  → **包里没有 deploy.sh**(反证用: 自举必须如实报失败, 不能恒真)
// =====================================================
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

const out = process.argv[2];
const style = process.argv[3] || 'dot';

if (!out) {
  console.error('用法: node make-fixture-zip.cjs <输出zip> [dot|plain|none]');
  process.exit(2);
}

const prefix = style === 'plain' ? '' : './';

const z = new JSZip();
if (style !== 'none') {
  z.file(prefix + 'deploy/deploy.sh', '#!/bin/bash\necho FIXTURE_DEPLOY_SH\n');
}
z.file(prefix + 'package.json', '{"name":"fixture"}\n');

z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  .then((buf) => {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, buf);
    console.log('夹具已生成: ' + out + ' (style=' + style + ')');
  })
  .catch((e) => {
    console.error('生成夹具失败: ' + e.message);
    process.exit(1);
  });
