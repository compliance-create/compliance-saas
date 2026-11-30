// POST /api/ai/contract-review/export
// 输入: { version, contractName, contractText, review, sourceDocxId? }
// 版本: revised (审核批注版 docx) | clean | report | excel (审核报告 xlsx)
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser, checkPaidAccess } from '@/lib/auth-helpers';
import {
  generateCleanContractDocx,
  generateContractReviewReportDocx,
  generateReviewReportXlsx,
  normalizeRisks,
  REVIEWER,
} from '@/lib/contract-export';
import { injectIntoOriginalDocx } from '@/lib/contract-export/docx-inject';
import { loadSourceDocx } from '@/lib/contract-source-cache';
import { trackEvent } from '@/lib/track-server';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';

const riskSchema = z.object({
  category: z.string().default(''),
  title: z.string().default(''),
  severity: z.enum(['HIGH', 'MID', 'LOW']).default('MID'),
  description: z.string().default(''),
  originalText: z.string().default(''),
  revisedText: z.string().default(''),
  suggestion: z.string().default(''),
  legalBasis: z.string().default(''),
});

const schema = z.object({
  version: z.enum(['revised', 'clean', 'report', 'excel']),
  contractName: z.string().max(200).default('未命名合同'),
  contractText: z.string().min(50).max(50000),
  /** 原始 docx 缓存 id(文件上传审阅时返回); 有则基于原件注入修订, 保留排版 */
  sourceDocxId: z.string().nullish(),
  review: z.object({
    summary: z
      .object({ overallRating: z.enum(['RED', 'YELLOW', 'GREEN']).default('YELLOW') })
      .passthrough(),
    risks: z.array(riskSchema).default([]),
    bottomLine: z.string().default('请咨询专业律师'),
  }),
});

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(req, 'ai', user.id, API_AI_WRITE_RULE);
  if (limited) return limited;
  // 权限门 (2026-11-08): 本接口会消耗 LLM 额度, 必须有有效订阅。
  // 缺这道校验时, 任何注册过的账号(含订阅早已过期的)都能无限白烧额度。
  const denied = await checkPaidAccess(user.id, 'contract');
  if (denied) return NextResponse.json(denied.body, { status: denied.status });

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const { version, contractName, contractText, sourceDocxId, review } = parsed.data;
  const now = new Date();

  // 归一化风险项并推断审核动作 (修改 / 新增 / 删除)
  const risks = normalizeRisks(review.risks, contractText);

  let buf: Buffer;
  let filename: string;
  const safeName = contractName.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
  const common = {
    contractName,
    contractText,
    reviewDate: now,
    reviewer: user.email ?? 'AI',
    risks,
    bottomLine: review.bottomLine,
    overallRating: review.summary.overallRating,
  };

  try {
    if (version === 'revised') {
      // 审核批注版: 原合同文字一个字都不改, 只在对应条款上挂批注
      const original = sourceDocxId ? await loadSourceDocx(sourceDocxId) : null;
      if (original) {
        const r = await injectIntoOriginalDocx(original, risks, {
          author: REVIEWER,
          date: now,
        });
        buf = r.buffer;
        if (r.missed.length) {
          console.warn(`[contract-export] ${r.missed.length} 条风险未能在原文中定位, 已挂到文末:`, r.missed);
        }
      } else {
        // 兜底: 粘贴文本 / pdf / 缓存过期时没有原始 docx,
        // 先用合同原文生成一份干净 docx, 再把批注注入进去 ——
        // 这样两条路径的产物语义完全一致(都是「原文保留 + 右侧批注」),
        // 不会出现只有粘贴文本时才会把合同改得面目全非的情况。
        const clean = await generateCleanContractDocx(common);
        const r = await injectIntoOriginalDocx(clean, risks, {
          author: REVIEWER,
          date: now,
        });
        buf = r.buffer;
        if (r.missed.length) {
          console.warn(`[contract-export] ${r.missed.length} 条风险未能在原文中定位, 已挂到文末:`, r.missed);
        }
      }
      filename = `${safeName}_审核批注版_${dateStr}.docx`;
    } else if (version === 'clean') {
      buf = await generateCleanContractDocx(common);
      filename = `${safeName}_清洁版_${dateStr}.docx`;
    } else if (version === 'excel') {
      buf = await generateReviewReportXlsx(common);
      filename = `${safeName}_审核报告_${dateStr}.xlsx`;
    } else {
      buf = await generateContractReviewReportDocx(common);
      filename = `${safeName}_审核报告_${dateStr}.docx`;
    }
  } catch (e) {
    // ⚠ 2026-11-19 安全整改(中风险 #9): 内部异常信息不外泄, 详情只进服务端日志。
    //   docx/xlsx 生成失败时 e.message 里常带绝对路径与库内部报错, 不给前端。
    console.error('contract-export error', e);
    return NextResponse.json({ error: '导出失败, 请稍后重试' }, { status: 500 });
  }

  const encoded = encodeURIComponent(filename);
  const isExcel = version === 'excel';

  // 转化漏斗: 导出了文件(交付物被带走了 —— 比"点了按钮"更硬的信号)
  await trackEvent({
    event: 'export_clicked',
    userId: user.id,
    slug: 'contract',
    props: { version, format: isExcel ? 'xlsx' : 'docx' },
  });

  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': isExcel
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': `attachment; filename="${encoded}"; filename*=UTF-8''${encoded}`,
      'Content-Length': String(buf.length),
      'Cache-Control': 'no-store',
    },
  });
}
