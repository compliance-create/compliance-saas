import Link from 'next/link';
import { ArrowLeft, FileText, Gavel, Download } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';

const DOC_TYPE_LABELS: Record<string, string> = {
  yaosu: '要素式',
  draft: '文书起草',
  case_analysis: '案件分析',
};

const DOC_TYPE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  yaosu: FileText,
  draft: FileText,
  case_analysis: Gavel,
};

const CATEGORY_LABELS: Record<string, string> = {
  civil: '民商事',
  admin: '行政',
  criminal: '刑事',
  execution: '执行',
  'state-compensation': '国家赔偿',
};

export default async function LegalDocumentsPage() {
  const user = await requireUser();
  const documents = await prisma.legalDocument.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: {
      template: { select: { name: true, category: true, subCategory: true } },
    },
  });

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-4xl mx-auto">
      <div>
        <Link
          href="/dashboard/legal"
          className="text-sm text-slate-500 hover:text-slate-700 inline-flex items-center gap-1"
        >
          <ArrowLeft className="h-4 w-4" /> 返回文书中心
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">我的文书</h1>
        <p className="mt-1 text-sm text-slate-600">
          历史生成的诉状 / 案件分析 / 文书, 共 {documents.length} 条
        </p>
      </div>

      <div className="card divide-y divide-slate-100">
        {documents.length === 0 ? (
          <div className="p-12 text-center text-slate-500">
            暂无文书,{' '}
            <Link href="/dashboard/legal" className="text-brand-600 hover:underline">
              去生成
            </Link>
          </div>
        ) : (
          documents.map((d) => {
            const Icon = DOC_TYPE_ICONS[d.docType] || FileText;
            return (
              <Link
                key={d.id}
                href={`/dashboard/legal/documents/${d.id}`}
                className="flex items-center gap-4 p-4 hover:bg-slate-50 transition-colors"
              >
                <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-brand-50 text-brand-600">
                  <Icon className="h-5 w-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-slate-900 truncate">{d.title}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                    <span className="px-1.5 py-0.5 bg-slate-100 rounded">
                      {DOC_TYPE_LABELS[d.docType] || d.docType}
                    </span>
                    {d.template && (
                      <>
                        <span>·</span>
                        <span>
                          {CATEGORY_LABELS[d.template.category] || d.template.category}
                          {d.template.subCategory && ` / ${d.template.subCategory}`}
                        </span>
                      </>
                    )}
                    <span>·</span>
                    <span>{d.createdAt.toLocaleString('zh-CN')}</span>
                  </div>
                </div>
                <span className="text-xs text-slate-400">查看 →</span>
              </Link>
            );
          })
        )}
      </div>
    </div>
  );
}
