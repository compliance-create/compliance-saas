import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';

// GET /api/legal/documents?docType=yaosu|case_analysis|draft
export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const url = new URL(req.url);
  const docType = url.searchParams.get('docType') || undefined;
  const page = parseInt(url.searchParams.get('page') || '1', 10);
  const pageSize = 20;

  // ⚠ 2026-11-19 安全整改(中风险 #9): 数据库异常里带连接串/表名, 详情只进服务端日志
  try {
    const [docs, total] = await Promise.all([
      prisma.legalDocument.findMany({
        where: { userId: user.id, ...(docType ? { docType } : {}) },
        orderBy: { createdAt: 'desc' },
        take: pageSize,
        skip: (page - 1) * pageSize,
        include: {
          template: { select: { name: true, slug: true, category: true, subCategory: true } },
        },
      }),
      prisma.legalDocument.count({
        where: { userId: user.id, ...(docType ? { docType } : {}) },
      }),
    ]);

    return NextResponse.json({
      documents: docs.map((d) => ({
        id: d.id,
        title: d.title,
        docType: d.docType,
        status: d.status,
        template: d.template,
        hasDocx: !!d.docxStorageKey,
        createdAt: d.createdAt,
      })),
      total,
      page,
      pageSize,
    });
  } catch (e) {
    console.error('legal documents list failed', e);
    return NextResponse.json({ error: '加载文书列表失败, 请稍后重试' }, { status: 500 });
  }
}
