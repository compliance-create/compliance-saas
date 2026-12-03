// 劳动用工实务库 —— 常用表单 Word 模板下载 (2026-12-03)
//
// 路径 D: 让「常用表单」能**直接下载成 Word 模板**, 但模板**不入库、不进 public/**。
//
// 为什么运行时生成而不是仓库里放 55 个 .docx:
//   ① 展示层(datasets/5-site-safe.json)是脚本生成的, 改了要重跑 ——
//      仓库里放二进制模板必然对不上;
//   ② 交付包体积;
//   ③ 模板字段直接来自展示层的 fields, 运行时生成永远同步。
//   (见 src/lib/labour-guide-forms.ts 的文件头说明。)
//
// ⚠⚠ 版权边界(与页面同一套红线):
//   ① 只读展示层(datasets/5-site-safe.json)。datasets/1..4 与撰写源 data/
//      一个字都不碰 —— 模板里的每一句都是展示层的自有表述。
//   ② 渲染前过 assertPageText 护栏: 不在展示层白名单里的文字 → 抛错 → 500。
//   ③ 法条依据走 sanitiseGuidePayload 的剔除入口 —— 已废止/已被替代的规范
//      不许印进模板(页面是另一个出口, 必须各自剔)。
//
// ⚠ id 白名单: 绝不把用户输入拼进任何路径(这里虽然不落盘, 但 id 会进
//   文件名与查询, 一律按固定形态校验)。
import { NextResponse } from 'next/server';

import { getSiteSafeIndex } from '@/lib/labour-guide-source';
import { sanitiseGuidePayload } from '@/lib/labour-guide-sanitize';
import { assertPageText } from '@/lib/labour-guide';
import { buildGuideFormDocx, guideFormFileName } from '@/lib/labour-guide-forms';

// ⚠ Next.js 15 的 Route Handler 约定: params 是 Promise(await 非 Promise 也成立)
type RouteContext = { params: Promise<{ id: string }> };

const TOOL_ID_RE = /^tool-p\d+c\d+-\d{2}$/;

export async function GET(_req: Request, ctx: RouteContext): Promise<Response> {
  const { id } = await ctx.params;

  // ---------- ① id 白名单 ----------
  if (!TOOL_ID_RE.test(id)) {
    return new Response('bad tool id', { status: 400 });
  }

  // ---------- ② 必须能在展示层查到 ----------
  const idx = getSiteSafeIndex();
  const tool = idx.tools.get(id);
  if (!tool) {
    return new Response('not found', { status: 404 });
  }

  // ---------- ③ 读取边界的剔除入口(法条: 废止/被替代的不许印) ----------
  const safeTool = sanitiseGuidePayload(tool);

  // ---------- ④ 渲染前护栏: 每句都要在展示层白名单里 ----------
  try {
    assertPageText([
      safeTool.name,
      safeTool.purpose,
      safeTool.usage,
      ...safeTool.legalBasis,
      ...safeTool.redFlags,
      ...safeTool.fields.flatMap((f) => [f.label, f.hint]),
    ]);
  } catch (e) {
    console.error('[labour-guide] 表单模板渲染被护栏拦下:', e);
    return new Response('form template blocked by content guard', { status: 500 });
  }

  // ---------- ⑤ 生成 ----------
  const chapter = idx.chapters.get(safeTool.chapterId);
  const buffer = await buildGuideFormDocx({
    tool: safeTool,
    chapterTitle: chapter ? chapter.chapterTitle : safeTool.chapterId,
  });

  const { ascii, encoded } = guideFormFileName(safeTool);
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'content-type':
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`,
      'cache-control': 'public, max-age=3600',
      'x-content-type-options': 'nosniff',
    },
  });
}
