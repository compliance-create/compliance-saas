// =====================================================
// 要素式诉状 · 网页预览的**数据装配**(服务端)
// =====================================================
//
// 这个文件干什么:
//   把「模板 slug + 客户填的 28 要素」重新装配成 `RenderBlock[]`,
//   供文书详情页的预览组件渲染 —— **与 PDF / Word 成稿同源**。
//
// ⚠⚠ **为什么是「重新装配」而不是「入库时存一份预览」**:
//   ① `fillStandardDoc` 是**纯函数、确定性**的 —— 同样的 (slug, formData)
//      一定装配出同样的块, 所以预览和下载件**逐字一致**;
//   ② 不动数据库结构 → 不用跑迁移 → 不碰生产库的表;
//   ③ 改了解析规则(第 32/33 版都在改)之后, 老文书打开时预览也会跟着更新
//      —— 用户看到的永远是**当前**的标准版式。
//
// ⚠ 边界:
//   · 只有**标准格式出稿**(`/api/legal/yaosu/standard`)的文书才有这套预览;
//     老路径(`/api/legal/generate`, AI 散文式)没有 PDF, 详情页继续用纯文本预览。
//   · 模板没有收录标准范例原文时返回 null → 调用方回退到纯文本预览(不许白屏)。
import { getYaosuStandardText } from '@/lib/data/yaosu-standard-texts';
import { parseStandardSkeleton } from '@/lib/yaosu-standard/parse';
import { fillStandardDoc } from '@/lib/yaosu-standard/fill';
import type { RenderBlock } from '@/lib/yaosu-standard/types';

/**
 * 装配一份用于网页预览的渲染块。
 *
 * @param slug     模板 slug(要能在 63 套标准范例里查到)
 * @param formData 客户填的 28 要素(来自 LegalDocument.formData)
 * @returns 渲染块; 这个模板没有标准范例原文 / 装配失败时返回 null
 */
export function buildYaosuPreviewBlocks(
  slug: string,
  formData: Record<string, unknown>,
): RenderBlock[] | null {
  if (!slug) return null;
  const sourceText = getYaosuStandardText(slug);
  if (!sourceText) return null;
  try {
    const skeleton = parseStandardSkeleton(slug, sourceText);
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(formData ?? {})) {
      if (v == null) continue;
      clean[k] = String(v);
    }
    const filled = fillStandardDoc({ skeleton, formData: clean });
    return filled.blocks;
  } catch (e) {
    // ⚠ 预览失败**不许**把整页打挂 —— 详情页还有纯文本预览这条退路。
    console.error('[yaosu/preview] 预览装配失败', e);
    return null;
  }
}
