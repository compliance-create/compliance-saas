import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';
import { readStoredFile } from '@/lib/file-storage';

// GET /api/legal/documents/[id]/pdf
// 返回标准格式要素式诉状的 PDF (下载)
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const doc = await prisma.legalDocument.findFirst({
    where: { id, userId: user.id },
  });
  if (!doc) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  if (!doc.pdfStorageKey) {
    // ⚠ 老文书(第 28 版之前生成的散文式)没有 PDF —— 如实说没有,
    //   不要偷偷回退成别的内容, 客户会以为那就是他要的成稿。
    return NextResponse.json({ error: 'no_pdf' }, { status: 404 });
  }

  let buffer: Buffer;
  try {
    buffer = await readStoredFile(doc.pdfStorageKey);
  } catch {
    console.error(`[legal/pdf] 文件丢失: ${doc.pdfStorageKey}`);
    return NextResponse.json({ error: 'pdf_lost' }, { status: 410 });
  }

  const safeName = doc.title.replace(/[^\u4e00-\u9fa5a-zA-Z0-9_\-]/g, '_').slice(0, 80);
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${encodeURIComponent(safeName)}.pdf"`,
      'Content-Length': String(buffer.length),
      // ⚠ 含个人信息的文件不允许被缓存 / 被嗅探(与 docx 下载路由一致)
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
