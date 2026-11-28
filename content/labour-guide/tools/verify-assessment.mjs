/**
 * 测评题(第六节)题干完整性守卫。
 *
 * ⚠ 这条守卫针对的是一个**真实发生过的抽取 bug**:
 *    题干在 PDF 里会跨行折断, 折断后的第一行往往不以问号/空括号结尾。
 *    旧解析器用"行尾是否以 ? 或 ( ) 结尾"定位题干起点 → 第一行被丢弃,
 *    题干只剩后半句(例: "信息有哪些?" / "期内作出还是在试用期结束后作出?"),
 *    而且**每章只有第 1 题被保留**, 后面所有题连同选项一起丢失。
 *
 * ✅ 反证方法(不靠"看起来对不对", 靠**原文比对**):
 *    用 pdf.js 把该题所在页的真实文字抽出来,
 *    在原文里定位题干, 看它**前一个字符**是什么:
 *      - 前面是句末标点(。!?;:)或行首 -> 题干是完整的 ✓
 *      - 前面是汉字/逗号 -> 题干前面还有被丢掉的内容 ✗ (截断)
 *    另加一条反证: 故意把题干掐掉前半截, 必须被判成 FAIL,
 *    否则说明这条守卫恒绿、在骗自己。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'unpdf/pdfjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PDF = process.argv[2];
const DATA = path.join(ROOT, 'data');

if (!PDF || !fs.existsSync(PDF)) {
  console.error('用法: node verify-assessment.mjs <pdf路径>');
  process.exit(2);
}

const chapters = JSON.parse(fs.readFileSync(path.join(DATA, 'chapters.json'), 'utf8'));

/** pdf.js 取一页的纯文字(去空白), 便于做子串定位 */
const norm = (s) => s.replace(/[\s　]/g, '');
// 题干前一个字符若是"汉字 / 逗号类", 说明前面还有被丢掉的内容 -> 截断。
// (句末标点 。？！ 才是合法边界; 本书正文用**半角逗号**, 所以 "," 也算危险信号)
const isHan = (ch) => !!ch && /[一-鿿]/.test(ch);
const isGlue = (ch) => !!ch && /[,，、;；:：]/.test(ch);
// ⚠ pdf.js 的阅读顺序里, **页脚排在正文前面**(与 pdftotext -raw 相反)。
//    "…实操指南"(页脚) 正好以"南"结尾, 会让题干前面凭空多出一个汉字 -> 假阳性。
//    所以比对前必须先把页眉页脚从 pdf.js 文本里剔掉。
const RE_PDFJS_HEADER = /第[一二三四五六七八九]篇[^0-9]{0,80}第[一二三四五六七八九十]+章[^0-9]{0,80}[0-9]{1,3}/g;
const RE_PDFJS_FOOTER = /企业劳动用工风险管理实操指南/g;

const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(PDF)), useSystemFonts: true }).promise;
const pageCache = new Map();
async function pageText(pageNo) {
  if (pageCache.has(pageNo)) return pageCache.get(pageNo);
  const page = await doc.getPage(pageNo);
  const tc = await page.getTextContent();
  const t = norm(tc.items.map((i) => i.str).join('').replace(RE_PDFJS_HEADER, '').replace(RE_PDFJS_FOOTER, ''));
  pageCache.set(pageNo, t);
  return t;
}

let pass = 0;
const fails = [];
const warns = [];

for (const c of chapters) {
  for (const item of c.assessment || []) {
    const q = norm(item.question);
    if (!q) { fails.push(`${c.id} 题干为空`); continue; }
    // 该题可能跨页: 用本页 + 上一页拼起来找
    const p = item.pdfPage;
    let found = null;
    for (const cand of [p, p - 1]) {
      const t = await pageText(cand);
      const idx = t.indexOf(q);
      if (idx >= 0) { found = { page: cand, idx, prev: idx > 0 ? t[idx - 1] : '' }; break; }
    }
    if (!found) {
      // 跨页题: 前一页末尾 + 本页开头 拼起来再找
      const t = (await pageText(p - 1)) + (await pageText(p));
      const idx = t.indexOf(q);
      if (idx >= 0) found = { page: p, idx, prev: idx > 0 ? t[idx - 1] : '' };
    }
    if (!found) {
      // 跨页/异体字: 二分找出"最长能对上的前缀", 再看断点处的原文, 定位差异
      const t = (await pageText(p - 1)) + (await pageText(p));
      let lo = 1, hi = q.length, best = 0, bestIdx = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const idx = t.indexOf(q.slice(0, mid));
        if (idx >= 0) { best = mid; bestIdx = idx; lo = mid + 1; } else hi = mid - 1;
      }
      if (best > 0 && bestIdx >= 0) {
        const rest = t.slice(bestIdx + best, bestIdx + best + 40);
        warns.push(`${c.id} no=${item.no || '-'} 题干只对上 ${best}/${q.length} 字, 断点原文="…${rest}…"`);
      } else {
        warns.push(`${c.id} no=${item.no || '-'} 题干在原文页(${p})完全找不到: ${item.question.slice(0, 40)}`);
      }
      continue;
    }
    // 核心判据: 题干前一个字符不能是"还能接得上"的汉字/逗号
    if (isHan(found.prev) || isGlue(found.prev)) {
      fails.push(`${c.id} no=${item.no || '-'} 题干疑似被截断(前一个字符="${found.prev}"): ${item.question.slice(0, 40)}`);
      continue;
    }
    if (!item.purpose) fails.push(`${c.id} no=${item.no || '-'} 缺【问题设计目的】`);
    if (!item.analysis) fails.push(`${c.id} no=${item.no || '-'} 缺【法律分析】`);
    if (!item.options || item.options.length < 2) fails.push(`${c.id} no=${item.no || '-'} 选项少于 2 个`);
    pass++;
  }
}

// ---- 反证: 掐掉题干前半截, 这条守卫必须判红 ----
const probe = chapters.find((c) => (c.assessment || []).length);
const probeItem = probe.assessment[0];
const probeText = await pageText(probeItem.pdfPage);
const probeNorm = norm(probeItem.question);
const probeIdx = probeText.indexOf(probeNorm);
let counterOk = false;
if (probeIdx >= 0) {
  const truncated = probeNorm.slice(Math.ceil(probeNorm.length / 2));
  const ti = probeText.indexOf(truncated);
  if (ti >= 0) {
    const prev = ti > 0 ? probeText[ti - 1] : '';
    counterOk = isHan(prev) || isGlue(prev); // 掐断后前一个字符必然是汉字 -> 必须被判红
  }
}
if (!counterOk) {
  fails.push(`❌ 反证失败: 掐掉题干前半截后没有被判红, 说明这条守卫恒绿`);
}

console.log('=== 测评题题干完整性 ===');
console.log(`  ✓ 通过 ${pass} 题`);
if (warns.length) {
  console.log(`  ⚠ 原文未定位 ${warns.length} 题:`);
  for (const w of warns) console.log('    - ' + w);
}
if (fails.length) {
  console.log(`  ✗ 失败 ${fails.length} 项:`);
  for (const f of fails) console.log('    - ' + f);
  process.exit(1);
}
console.log('✅ 全部通过');
