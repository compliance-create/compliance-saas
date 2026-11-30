// =====================================================
// GET /api/finance/models/[id]/export   导出财务模型 Excel
// =====================================================
// 导出的是**引擎算完的结果**, 直接可以交付给客户:
//   经营看板 / 利润表 / 资产负债表 / 现金流量表 / 经营指标 /
//   预测假设 / 风险诊断 / 录入数据 —— 共 8 张工作表。
//
// 三件事必须对齐, 否则导出的文件就是废的:
//   1. 归属校验: 只能导自己的模型(getOwnedModel 带 userId)
//   2. 订阅门禁: 与其它财务接口一致(checkPaidAccess)
//   3. 口径与屏幕一致: 用**最后一次计算的结果**, 不现场重算
//      (客户在页面上看到什么, 文件里就是什么)
//
// ⚠ 导出用 lastRun 的 result, 不用现场 compute ——
//   现场算会用「库里最新保存的数据」, 而客户看到的可能是几分钟前的结果,
//   两边对不上, 客户就不会信这份文件了。
//   一次都没算过的模型(lastRun 为空)才现场算一次, 否则导出来是个空表。
// =====================================================
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { checkPaidAccess, requireUser } from '@/lib/auth-helpers';
import { compute, getOwnedModel } from '@/lib/finance/store';
import { buildFinanceExportBuffer, exportFileName } from '@/lib/finance/export';
import type { FinanceResult } from '@/lib/finance/engine';
import { trackEvent } from '@/lib/track-server';

export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

export async function GET(_req: Request, { params }: Ctx) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const denied = await checkPaidAccess(user.id, 'finance');
  if (denied) return NextResponse.json(denied.body, { status: denied.status });

  const model = await getOwnedModel(user.id, params.id);
  if (!model) {
    return NextResponse.json({ error: 'not_found', message: '模型不存在' }, { status: 404 });
  }

  // ---- 取最后一次计算的结果 ----
  let result: FinanceResult | null = null;
  try {
    const lastRun = await prisma.financeModelRun.findFirst({
      where: { modelId: model.id },
      orderBy: { createdAt: 'desc' },
    });
    if (lastRun?.resultJson) {
      const parsed = JSON.parse(lastRun.resultJson) as FinanceResult;
      if (parsed && Array.isArray(parsed.rows)) result = parsed;
    }
  } catch {
    // 结果读不出来就退到现场算, 别让导出整个挂掉
    result = null;
  }

  // 一次都没算过 → 现场算一次(导个空表给客户没意义)
  if (!result) {
    result = compute(model.values, model.assumptions);
  }

  let buf: Buffer;
  try {
    buf = await buildFinanceExportBuffer({
      model: {
        name: model.name,
        unit: model.unit,
        years: model.years,
        values: model.values,
        assumptions: model.assumptions,
      },
      result,
    });
  } catch (e) {
    console.error('[finance-export] 生成失败:', e);
    return NextResponse.json(
      { error: 'export_failed', message: '导出失败, 请稍后重试' },
      { status: 500 },
    );
  }

  // 转化漏斗: 客户真的把交付文件带走了 —— 比「点了按钮」更硬的信号
  await trackEvent({
    event: 'export_clicked',
    userId: user.id,
    slug: 'finance',
    props: { format: 'xlsx', mode: result.mode, rows: result.rows?.length ?? 0 },
  });

  const filename = exportFileName(model.name);
  // ASCII 兜底名 + RFC 5987 的 UTF-8 名(中文文件名在旧浏览器上会乱码)
  const ascii = filename.replace(/[^\x20-\x7E]/g, '_');
  const encoded = encodeURIComponent(filename);

  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`,
      'Content-Length': String(buf.length),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
