// =====================================================
// GET /api/users/me/export
// =====================================================
// ⚠ 2026-11-19 安全整改(高风险 #3):
//   隐私政策承诺「在『个人中心 - 数据导出』可下载您的全部数据(JSON 格式)」,
//   此前**没有任何实现**。这里是查阅权的落地: 把该账号在平台里的全部数据
//   一次性导出成 JSON 文件。
//
// 口径:
//   · 导出**不含**密码哈希与任何会话/第三方令牌 —— 那是凭据, 不是个人数据,
//     放进一个会被下载、转发、存网盘的 JSON 里是反效果;
//   · 导出文件走 Content-Disposition attachment, 不进浏览器缓存, 不被嗅探。
// =====================================================
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const uid = user.id;

  const [
    assumptions,
    subscriptions,
    auditRuns,
    reports,
    documents,
    aiConversations,
    contractReviews,
    legalDocuments,
    caseAnalyses,
    financeModels,
    aiUsageDaily,
    trackEvents,
  ] = await Promise.all([
    prisma.industryAssumption.findMany({ where: { userId: uid } }),
    prisma.subscription.findMany({ where: { userId: uid } }),
    prisma.auditRun.findMany({
      where: { userId: uid },
      include: { answers: true },
    }),
    prisma.report.findMany({
      where: { userId: uid },
      include: { run: { include: { answers: { include: { item: true } } } } },
    }),
    prisma.document.findMany({ where: { userId: uid } }),
    prisma.aiConversation.findMany({
      where: { userId: uid },
      include: { messages: true },
    }),
    prisma.contractReview.findMany({ where: { userId: uid } }),
    prisma.legalDocument.findMany({ where: { userId: uid } }),
    prisma.caseAnalysis.findMany({ where: { userId: uid } }),
    prisma.financeModel.findMany({
      where: { userId: uid },
      include: { runs: true },
    }),
    prisma.aiUsageDaily.findMany({ where: { userId: uid } }),
    prisma.trackEvent.findMany({
      where: { userId: uid },
      orderBy: { createdAt: 'asc' },
    }),
  ]);

  const payload = {
    exportedAt: new Date().toISOString(),
    formatVersion: 1,
    note: '本文件包含你在众泉咨询法商宝典平台上的全部个人数据。依据《个人信息保护法》你可以随时下载留存或要求删除。',
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      // ⚠ 2026-12-08 · 第三十六版: 新增的登录标识字段也要导出 ——
      //   《个人信息保护法》的查阅权是"平台保存的与你有关的**全部**个人数据",
      //   少导一项就是漏, 用户拿不到就等于平台没给。
      idCard: user.idCard,
      unifiedCreditCode: user.unifiedCreditCode,
      accountType: user.accountType,
      companyName: user.companyName,
      industryCode: user.industryCode,
      role: user.role,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    },
    assumptions,
    subscriptions,
    auditRuns,
    reports,
    documents,
    aiConversations,
    contractReviews,
    legalDocuments,
    caseAnalyses,
    financeModels,
    aiUsageDaily,
    trackEvents,
  };

  const body = JSON.stringify(payload, null, 2);
  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `zqzxfsbd-my-data-${stamp}.json`;

  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(Buffer.byteLength(body)),
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
