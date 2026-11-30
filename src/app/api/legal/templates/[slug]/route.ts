import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';

// GET /api/legal/templates/[slug]
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  try {
    await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  // ⚠ 2026-11-19 安全整改(中风险 #9): 数据库异常里带连接串/表名, 详情只进服务端日志
  try {
    const template = await prisma.legalTemplate.findUnique({
      where: { slug },
    });
    if (!template) return NextResponse.json({ error: 'not_found' }, { status: 404 });

    return NextResponse.json({
      template: {
        id: template.id,
        category: template.category,
        subCategory: template.subCategory,
        name: template.name,
        slug: template.slug,
        description: template.description,
        iconName: template.iconName,
        // 前端需要的字段
        formSchema: safeJson(template.formSchema, []),
      },
    });
  } catch (e) {
    console.error('legal template get failed', e);
    return NextResponse.json({ error: '加载模板失败, 请稍后重试' }, { status: 500 });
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
