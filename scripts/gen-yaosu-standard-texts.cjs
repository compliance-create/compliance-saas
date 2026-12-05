// scripts/gen-yaosu-standard-texts.cjs
// =====================================================
// 从 scripts/yaosu-sources.json 生成 src/lib/data/yaosu-standard-texts.ts
// =====================================================
//
// 为什么要有这个文件(2026-12-05, 第二十九版):
//   要素式诉状「按最高法标准范例版式出稿」需要**完整**的标准范例原文 ——
//   包括诉讼请求表的第 1~10 项、事实与理由的分类专属栏目(买卖合同 25 项)、
//   约定管辖和诉前保全、调解意愿、具状人落款。
//
//   ⚠ 而 src/lib/data/legal-templates.ts 里的 promptTemplate **只嵌了前 4000 字**
//     (见 scripts/gen-templates-from-sources.cjs 的 substring(0, 4000)),
//     后半截正好是上面那些栏目 —— 也就是说范例的尾巴在 promptTemplate 里是缺的。
//     → 所以必须另存一份**完整**原文。
//
// 为什么是「生成」而不是手写:
//   唯一事实源是 scripts/yaosu-sources.json(从 63 个官方 docx 提取的原始文本)。
//   手抄一份必然漂移 → 守卫 tests/unit/yaosu-standard.test.cjs 会重新生成一遍
//   再逐字节比对, 对不上就报红。
//
// 用法: node scripts/gen-yaosu-standard-texts.cjs
// =====================================================

const fs = require('fs');
const path = require('path');

const SOURCES = path.join(__dirname, 'yaosu-sources.json');
const OUT = path.join(__dirname, '..', 'src', 'lib', 'data', 'yaosu-standard-texts.ts');

if (!fs.existsSync(SOURCES)) {
  console.error('NOT FOUND:', SOURCES, '— 先跑 extract-yaosu-sources.cjs');
  process.exit(1);
}

const sources = JSON.parse(fs.readFileSync(SOURCES, 'utf8'));
console.log('源数据:', sources.length, '个模板');

const header = `// =====================================================
// 要素式诉状 · 最高法标准范例全文(63 套)
// =====================================================
//
// ⚠ 本文件是**自动生成**的, 请勿手改 —— 改源数据 + 重跑 scripts/gen-yaosu-standard-texts.cjs。
//   守卫 tests/unit/yaosu-standard.test.cjs 会重新生成一遍再逐字节比对, 对不上就报红。
//
// 数据来源: scripts/yaosu-sources.json(从 63 个官方 docx 提取的原始文本)。
//
// ⚠⚠ 为什么需要单独一份完整原文(2026-12-05):
//   src/lib/data/legal-templates.ts 里每套模板的 promptTemplate **只嵌了前 4000 字**
//   —— 而后半截正好是「诉讼请求和依据」的分项表、「事实与理由」的分类专属栏目、
//   「约定管辖和诉前保全」、「对纠纷解决方式的意愿」、具状人落款。
//   「按最高法标准范例版式出稿」必须用**完整**原文, 否则这些栏目一个都出不来。
//
//   ⚠ 本文件只被**服务端**代码 import(出稿路由 / 生成器 / 守卫)。
//     客户端组件不许 import 它 —— 200KB 全文进浏览器包会拖垮首屏。
//
// citation-numeral-exempt: 本文件是最高人民法院《要素式诉状》标准范例的**逐字原文** ——
//   原文引用法条时本身就是中文数字(如「反垄断法第十七条」), 逐字引用不能改,
//   改成阿拉伯数字就是篡改官方范例。条号体例守卫只管**我们自己写的文案**。
// =====================================================

/** slug → 完整标准范例原文(含空行, 与官方 docx 提取结果逐字一致) */
export const YAOSU_STANDARD_TEXTS: Record<string, string> = {
`;

const body = sources
  .map((t) => `  ${JSON.stringify(t.slug)}: ${JSON.stringify(t.sourceText)},`)
  .join('\n');

const footer = `
};

/** 全部标准范例的 slug 列表(顺序与 yaosu-sources.json 一致) */
export const YAOSU_STANDARD_SLUGS: string[] = Object.keys(YAOSU_STANDARD_TEXTS);

/** 取某个模板的完整标准范例原文; 找不到返回空串(不抛) */
export function getYaosuStandardText(slug: string): string {
  return YAOSU_STANDARD_TEXTS[slug] ?? '';
}
`;

const full = header + body + footer;
fs.writeFileSync(OUT, full, 'utf8');
console.log('生成完成:', OUT);
console.log('文件大小:', (fs.statSync(OUT).size / 1024).toFixed(1), 'KB');
