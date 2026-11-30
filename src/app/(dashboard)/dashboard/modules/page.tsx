import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { requireUser, hasModuleAccess } from '@/lib/auth-helpers';
import { ArrowRight, FileSignature, Users, Landmark } from 'lucide-react';

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  Users,
  FileSignature,
  Landmark,
};

// 财务模型是**独立工具**, 不是审核清单形态的合规模块 —— 它在侧边栏是一级入口
// (/dashboard/finance), 取数方式(Excel 导入 / 手动录入)也在那个页面上。
//
// ⚠ 这个页面**只放合规模块**。2026-11-15 用户指出「财务模型仍然在合规模块里」:
//   原来这里既挂了它、又给它标了「独立工具 · 不属于合规模块」的牌子,
//   同一个东西两个入口, 页面自己都自相矛盾。财务模型的区已经整个删掉。
//   护栏: tests/unit/dashboard-ia.test.cjs
const NON_COMPLIANCE_SLUGS = ['finance'];

export default async function ModulesPage() {
  const user = await requireUser();
  const modules = await prisma.module.findMany({
    where: {
      enabled: true,
      slug: { notIn: NON_COMPLIANCE_SLUGS },
    },
    orderBy: { orderIndex: 'asc' },
    include: { _count: { select: { items: true } } },
  });
  const accessMap = await Promise.all(
    modules.map(async (m) => [m.slug, await hasModuleAccess(user.id, m.slug)] as const),
  );
  const access = Object.fromEntries(accessMap);

  return (
    <div className="p-6 md:p-8 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">合规模块</h1>
        <p className="mt-1 text-sm text-slate-600">
          每个模块都提供: 审核清单 · 自动底稿 · 高管摘要 · 量化报告
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {modules.map((m) => {
          const Icon = ICONS[m.iconName ?? 'ShieldCheck'] ?? Users;
          const has = access[m.slug];
          return (
            <div key={m.id} className="card p-6 flex flex-col">
              <div className="flex items-start gap-4">
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-md bg-brand-50 text-brand-600">
                  <Icon className="h-6 w-6" />
                </div>
                <div className="flex-1">
                  <h3 className="text-lg font-semibold">{m.name}</h3>
                  <p className="mt-1 text-sm text-slate-600">{m.description}</p>
                </div>
              </div>
              <div className="mt-4 flex items-center justify-between text-sm">
                <span className="text-slate-500">{m._count.items} 项审核点</span>
                {has ? (
                  <Link href={`/dashboard/modules/${m.slug}`} className="btn-primary">
                    开始审核 <ArrowRight className="h-4 w-4" />
                  </Link>
                ) : (
                  <Link href="/dashboard/billing" className="btn-secondary">
                    升级订阅
                  </Link>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
