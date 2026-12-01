import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';
import { deriveAssumptions } from '@/lib/impact-engine';
import { AuditRunner } from '@/components/modules/AuditRunner';
import { normalizeIndustryCode, getIndustryLabel } from '@/lib/industry-codes';
import {
  industryItemWhere,
  sortAuditItems,
  partitionBySection,
  isIndustryScoped,
} from '@/lib/industry-scope';
import { getCrosswalkItem } from '@/lib/data/unified-taxonomy';
import { listGuideChapters } from '@/lib/labour-guide';

export default async function AuditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const run = await prisma.auditRun.findUnique({
    where: { id },
    include: {
      module: true,
      answers: true,
    },
  });
  if (!run || run.userId !== user.id) notFound();
  if (run.status === 'COMPLETED' && run.answers.length > 0) {
    const report = await prisma.report.findUnique({ where: { runId: run.id } });
    if (report) redirect(`/dashboard/report/${report.id}`);
  }

  // ⚠ 2026-11-27 行业风险类型化: 清单按本次审核的行业加载。
  //   通用项(industryScope='') **一条不删**, 再加上该行业的专属项。
  //   存量 run.industryCode 可能是旧名 'food' → 归一化成 'catering'。
  const industryCode = normalizeIndustryCode(run.industryCode);
  const items = await prisma.checklistItem.findMany({
    where: { moduleId: run.moduleId, ...industryItemWhere(industryCode) },
    orderBy: [{ chapter: 'asc' }, { orderIndex: 'asc' }],
  });
  // 展示顺序: 行业专属在前, 章节号按**数值**升序
  // (字符串排序会得到 '1','10','11','12','2' 这种顺序)
  const ordered = sortAuditItems(items);
  const { industry: industryItems, general: generalItems } = partitionBySection(ordered);

  // 准备初始答案
  const initialAnswers: Record<string, Record<string, unknown>> = {};
  for (const a of run.answers) {
    try {
      initialAnswers[a.itemId] = JSON.parse(a.answerJson);
    } catch {
      // ignore
    }
  }

  // 准备行业假设
  const stored = await prisma.industryAssumption.findFirst({ where: { userId: user.id } });
  const assumption = deriveAssumptions({
    revenueCents: run.revenueCents ?? 0,
    grossMargin: run.grossMargin ?? 0.4,
    headcount: run.headcount ?? 0,
    avgSalaryCents: stored?.avgSalaryCents ?? 800000,
    industryCode: run.industryCode ?? 'general',
  });

  // ⚠ 实务库对应主题(2026-12-01 统一层): 按 (chapter, orderIndex) 从交叉映射里查。
  //   稳定键与 ChecklistItem 的主键口径一致 —— 清单项改了标题/要点位置不变,
  //   所以这个对应关系不会因为改内容而错位。
  const guideTitleById = new Map(listGuideChapters().map((c) => [c.chapterId, c.title]));
  const guideLinksFor = (chapter: string, orderIndex: number) => {
    const cw = getCrosswalkItem(chapter, orderIndex);
    if (!cw || cw.bookChapterIds.length === 0) return undefined;
    const links = cw.bookChapterIds
      .map((id) => {
        const title = guideTitleById.get(id);
        return title ? { chapterId: id, title } : undefined;
      })
      .filter((x): x is { chapterId: string; title: string } => Boolean(x));
    return links.length ? links : undefined;
  };

  return (
    <div className="p-6 md:p-8 space-y-6">
      <div>
        <Link
          href={`/dashboard/modules/${run.module.slug}`}
          className="text-sm text-slate-500 hover:text-slate-700"
        >
          ← 返回模块
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">{run.module.name} · 审核进行中</h1>
        <p className="mt-1 text-sm text-slate-600">
          共 {ordered.length} 项, 已答 {run.answers.length} 项
          {industryItems.length > 0 ? (
            <>
              {' · '}
              <span className="font-medium text-brand-700">
                {getIndustryLabel(industryCode)}专属 {industryItems.length} 项
              </span>
              {' + 通用 '}
              {generalItems.length} 项
            </>
          ) : null}
        </p>
      </div>

      <AuditRunner
        runId={run.id}
        items={ordered.map((it) => ({
          id: it.id,
          chapter: it.chapter,
          chapterTitle: it.chapterTitle,
          orderIndex: it.orderIndex,
          title: it.title,
          keyPoints: it.keyPoints,
          legalBasis: safeArr(it.legalBasis),
          riskLevel: it.riskLevel as 'HIGH' | 'MID' | 'LOW',
          answerSchema: safeObj(it.answerSchema),
          // ⚠ 行业归属: **两个字段都要带**(2026-11-28 第十五版修的线上缺陷)。
          //   section       给客户端直接用(侧边栏分区标题靠它);
          //   industryScope 让 industry-scope.ts 的分组函数即使在没有 section 的场景也能判定分区。
          //   ⚠ 之前只带了 section → 而 groupByChapter 读的是 `industryScope` → undefined
          //     → 行业段被误判成通用段: 侧边栏标题退化成「第 13 章」、行业段不置顶,
          //     侧边栏顺序还与实际答题顺序对不上(2026-11-28 线上实测)。
          industryScope: it.industryScope ?? '',
          // 分区标记: 行业专属项在前, 侧边栏标题用 chapterTitle 而不是「第 X 章」
          section: isIndustryScoped(it) ? ('industry' as const) : ('general' as const),
          // 实务库对应主题(统一交叉映射)
          guideLinks: guideLinksFor(it.chapter, it.orderIndex),
        }))}
        initialAnswers={initialAnswers}
        assumption={{
          revenueCents: assumption.revenueCents,
          grossMargin: assumption.grossMargin,
          headcount: assumption.headcount,
          avgSalaryCents: assumption.avgSalaryCents,
          estimatedGrossProfitCents: assumption.estimatedGrossProfitCents,
          estimatedNetProfitCents: assumption.estimatedNetProfitCents,
        }}
      />
    </div>
  );
}

function safeArr(s: string | null): string[] {
  if (!s) return [];
  try {
    return JSON.parse(s) as string[];
  } catch {
    return [];
  }
}
function safeObj(s: string | null): Record<string, unknown> {
  if (!s) return {};
  try {
    return JSON.parse(s) as Record<string, unknown>;
  } catch {
    return {};
  }
}
