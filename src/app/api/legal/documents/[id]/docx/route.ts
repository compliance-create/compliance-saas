import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';
import { generateDocx } from '@/lib/legal-docx';
import { readStoredFile } from '@/lib/file-storage';

// GET /api/legal/documents/[id]/docx
// 返回 docx 文件 (下载)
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

  let buffer: Buffer;
  if (doc.docxStorageKey) {
    // 从磁盘读取已存的 docx
    try {
      buffer = await readStoredFile(doc.docxStorageKey);
    } catch {
      // 磁盘文件丢了, 重新生成
      if (!doc.generatedText) {
        return NextResponse.json({ error: 'docx_lost' }, { status: 410 });
      }
      buffer = await generateDocx(doc.title, doc.generatedText);
    }
  } else if (doc.generatedText) {
    // 没有 docx 文件, 现场生成
    buffer = await generateDocx(doc.title, doc.generatedText);
  } else {
    return NextResponse.json({ error: 'no_content' }, { status: 404 });
  }

  // 安全的文件名
  const safeName = doc.title.replace(/[^\u4e00-\u9fa5a-zA-Z0-9_\-]/g, '_').slice(0, 80);
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': `attachment; filename="${encodeURIComponent(safeName)}.docx"`,
      'Content-Length': String(buffer.length),
      // ⚠ 2026-11-19: 含个人信息的文件不允许被缓存 / 被嗅探
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
