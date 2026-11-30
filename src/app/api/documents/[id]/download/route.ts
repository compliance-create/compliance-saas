// =====================================================
// GET /api/documents/[id]/download
// =====================================================
// ⚠ 2026-11-19 安全整改(高风险 #1):
//   合规报告 PDF/DOCX 原来落在 `public/docs/generated/`, 由 Next.js 作为静态文件
//   **对外服务** —— 任何人拿到 URL 就能匿名下载, 而内容含委托方公司名、
//   逐项审核明细、量化现金流损失金额与 AI 建议。
//
//   现在报告存 `storage/reports/<userId>/`(public/ 之外), 下载一律走这里:
//   先校验会话, 再校验这份 Document 属于当前用户, 拿不到就是 404。
// =====================================================
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';
import { readStoredFile } from '@/lib/file-storage';

const MIME: Record<string, string> = {
  PDF: 'application/pdf',
  DOCX: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  // 归属校验: 只查当前用户的文档
  const doc = await prisma.document.findFirst({
    where: { id, userId: user.id },
  });
  if (!doc) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  let buffer: Buffer;
  try {
    buffer = await readStoredFile(doc.storageKey);
  } catch {
    // 文件已被保留期策略清理, 或磁盘丢失
    return NextResponse.json({ error: 'file_missing' }, { status: 410 });
  }

  const filename = doc.storageKey.split('/').pop() ?? `document.${(doc.format ?? 'PDF').toLowerCase()}`;
  const safeName = filename.replace(/[^\w.\-]/g, '_').slice(0, 120);

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': MIME[doc.format] ?? 'application/octet-stream',
      // RFC 5987 双文件名: 老客户端读 filename, 新客户端读 filename*
      'Content-Disposition': `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Content-Length': String(buffer.length),
      // 含个人信息的文件不允许被缓存 / 被嗅探
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
