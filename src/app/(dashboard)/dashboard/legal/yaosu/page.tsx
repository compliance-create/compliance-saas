import Link from 'next/link';
import {
  ArrowRight,
  ArrowLeft,
  Heart,
  CircleDollarSign,
  ShoppingCart,
  Briefcase,
  Car,
  Building,
  FileWarning,
  FileSearch,
  AlertTriangle,
  Lock,
  Gavel,
  ShieldOff,
  ShieldX,
  ScrollText,
  FileSignature,
  FileText,
} from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { requireUser, hasModuleAccess } from '@/lib/auth-helpers';
import { redirect } from 'next/navigation';

const CATEGORY_NAMES: Record<string, string> = {
  civil: '民商事',
  admin: '行政',
  criminal: '刑事',
  execution: '执行',
  'state-compensation': '国家赔偿',
};

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  Heart,
  CircleDollarSign,
  ShoppingCart,
  Briefcase,
  Car,
  Building,
  FileWarning,
  FileSearch,
  AlertTriangle,
  Lock,
  Gavel,
  ShieldOff,
  ShieldX,
  ScrollText,
  FileSignature,
};

export default async function YaosuListPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const { category } = await searchParams;
  if (!category) redirect('/dashboard/legal');

  const user = await requireUser();
  const access = await hasModuleAccess(user.id, 'legal');
  if (!access) redirect('/dashboard/billing');

  const templates = await prisma.legalTemplate.findMany({
    where: { category, enabled: true },
    orderBy: { orderIndex: 'asc' },
  });

  return (
    <div className="p-6 md:p-8 space-y-6">
      <div>
        <Link
          href="/dashboard/legal"
          className="text-sm text-slate-500 hover:text-slate-700 inline-flex items-center gap-1"
        >
          <ArrowLeft className="h-4 w-4" /> 返回文书中心
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">
          {CATEGORY_NAMES[category] || category} · 要素式模板
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          共 {templates.length} 个模板, 点选进入按要素填写
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {templates.map((t) => {
          const Icon = ICONS[t.iconName || ''] || FileText;
          return (
            <Link
              key={t.id}
              href={`/dashboard/legal/yaosu/${t.slug}`}
              className="card p-5 hover:shadow-md transition-shadow group flex items-start gap-4"
            >
              <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-brand-50 text-brand-600">
                <Icon className="h-5 w-5" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="font-semibold text-slate-900">{t.name}</h3>
                <p className="mt-1 text-sm text-slate-500 line-clamp-2">{t.description}</p>
              </div>
              <ArrowRight className="h-5 w-5 text-slate-300 group-hover:text-brand-600 shrink-0" />
            </Link>
          );
        })}
      </div>

      {templates.length === 0 && (
        <div className="card p-8 text-center text-slate-500">该分类下暂无模板</div>
      )}
    </div>
  );
}
