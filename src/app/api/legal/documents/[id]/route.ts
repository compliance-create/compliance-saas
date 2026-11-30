import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';

// GET /api/legal/documents/[id]
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  // ⚠ 2026-11-19 安全整改(中风险 #9): 数据库异常里带连接串/表名, 详情只进服务端日志
  try {
    const doc = await prisma.legalDocument.findFirst({
      where: { id, userId: user.id },
      include: {
        template: { select: { name: true, slug: true, category: true, subCategory: true, formSchema: true } },
      },
    });
    if (!doc) return NextResponse.json({ error: 'not_found' }, { status: 404 });

    // 解析关联的 caseAnalysis (如有)
    let analysis = null;
    if (doc.docType === 'case_analysis') {
      analysis = await prisma.caseAnalysis.findFirst({
        where: { documentId: doc.id },
      });
    }

    return NextResponse.json({
      document: {
        id: doc.id,
        title: doc.title,
        docType: doc.docType,
        status: doc.status,
        formData: safeJson(doc.formData, {}),
        generatedText: doc.generatedText,
        docxStorageKey: doc.docxStorageKey,
        template: doc.template,
        analysis: analysis
          ? {
              id: analysis.id,
              caseDescription: analysis.caseDescription,
              caseType: analysis.caseType,
              result: safeJson(analysis.resultJson, null),
              realDatabase: analysis.realDatabase,
              createdAt: analysis.createdAt,
            }
          : null,
        createdAt: doc.createdAt,
      },
    });
  } catch (e) {
    console.error('legal document get failed', e);
    return NextResponse.json({ error: '加载文书失败, 请稍后重试' }, { status: 500 });
  }
}

function safeJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
