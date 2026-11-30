import { requireUser } from '@/lib/auth-helpers';
import { prisma } from '@/lib/prisma';
import { toRecord } from '@/lib/finance/store';
import { FinanceWorkbench, type FinanceTab } from '@/components/finance/FinanceWorkbench';
import type {
  ComplianceSource,
  FinanceModelSummary,
} from '@/components/finance/finance-types';
import { TrackPageView } from '@/components/track/TrackPageView';

// =====================================================
// 财务模型 · 页面(服务端壳)
// =====================================================
// 这里只做三件事:
//   1. 取用户(requireUser)
//   2. 取这个人的模型清单(只传 id / 名称 / 单位 / 年份 / 更新时间)
//   3. 把精简清单交给客户端工作台
//
// ⚠ 刻意**不在服务端跑引擎**: 引擎是纯函数, 客户端拿到模型后调
//   POST /api/finance/models/:id/run 即可, 少一次服务端往返, 也免得
//   服务端渲染时把整份三表结果塞进 HTML。
//
// ⚠ 财务模型是**独立模块**, 不属于「合规模块」:
//   侧边栏里是一级入口, 合规模块页只展示 labour/contract/tax 三个审核模块。
//   本页自己说明了两种取数方式(Excel 导入 / 手动录入数字),
//   也可以用 ?mode=import / ?mode=entry 直接落到对应工作区。
//   (2026-11-15: 合规模块页里那份重复的财务模型入口已删掉, 那边不再带 ?mode 参数。)
// =====================================================
export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string }>;
}) {
  const user = await requireUser();
  const { mode } = await searchParams;

  const [rows, reports] = await Promise.all([
    prisma.financeModel.findMany({
      where: { userId: user.id },
      orderBy: { updatedAt: 'desc' },
    }),
    // 已完成的审核报告 —— 报告里的「年化影响(分)」可以一键带进财务模型
    prisma.report.findMany({
      where: { userId: user.id },
      orderBy: { generatedAt: 'desc' },
      take: 20,
      include: { module: true },
    }),
  ]);

  const models: FinanceModelSummary[] = rows.map((r) => {
    // 复用存取层的清洗逻辑(年份排序、值去空), 与 API 返回保持一致
    const rec = toRecord(r);
    return {
      id: rec.id,
      name: rec.name,
      unit: rec.unit,
      years: rec.years,
      updatedAt: rec.updatedAt,
    };
  });

  // 合规敞口来源: 只留有量化金额的报告(年化为 0 的带进来没意义)
  const complianceSources: ComplianceSource[] = reports
    .filter((r) => r.totalImpactCents > 0)
    .map((r) => ({
      id: r.id,
      label: `${r.module.name} · ${r.generatedAt.toISOString().slice(0, 10)}`,
      totalImpactCents: r.totalImpactCents,
      rating: r.rating,
      generatedAt: r.generatedAt.toISOString(),
    }));

  // 只认这两个值, 其它一律按默认(手动录入)走
  const initialTab: FinanceTab | undefined =
    mode === 'import' ? 'import' : mode === 'entry' ? 'entry' : undefined;

  return (
    <div className="p-6 md:p-8">
      {/* 转化漏斗: 进入财务模型(独立工具, 也是一种"模块入口") */}
      <TrackPageView event="module_view" props={{ slug: 'finance' }} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-[260px] flex-1">
          <h1 className="font-serif text-2xl font-semibold text-ink-700">
            财务模型
          </h1>
          <p className="mt-1 text-sm leading-relaxed text-slate-600">
            两种取数方式, 同一套算法:
            <strong className="font-medium text-ink-700">Excel 导入</strong>
            (上传现成报表自动认科目) 或
            <strong className="font-medium text-ink-700">手动录入数字</strong>
            (按五张表逐项填), 自动算出经营状况: 收入利润、现金、资产负债与周转效率。
          </p>
        </div>

        {/* 客户端工作台: 头部右侧是「新建模型」按钮,
            下面接左侧模型清单 + 右侧「Excel 导入 / 手动录入数字 / 经营看板」三段工作区 */}
        <FinanceWorkbench
          initialModels={models}
          initialTab={initialTab}
          complianceSources={complianceSources}
        />
      </div>
    </div>
  );
}
