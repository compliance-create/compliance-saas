// =====================================================
// POST /api/users/me/delete
// =====================================================
// ⚠ 2026-11-19 安全整改(高风险 #3):
//   隐私政策与服务条款都承诺「可随时注销账号 / 30 天内完成数据清除」,
//   此前**没有任何注销路径**。这里是删除权的落地。
//
// 删除范围(一次账号注销 = 一次完整的数据清除):
//   数据库(Prisma 级联 + 显式处理):
//     · AuditRun / AuditAnswer / Report / Document / IndustryAssumption
//     · Subscription / AiConversation / AiChatMessage
//     · ContractReview / LegalDocument / CaseAnalysis
//     · FinanceModel / FinanceModelRun / AiUsageDaily
//     · Account / Session / VerificationToken(按邮箱)
//     · TrackEvent: userId 置空 + visitorId 置空(匿名化保留漏斗计数, 不留身份)
//   文件系统:
//     · storage/reports/<userId>/*  (合规报告 PDF/DOCX)
//     · storage/legal/<userId>/*    (法律文书 docx)
//
// 管理员账号(SUPER_ADMIN)不在这里自助删除:
//   CmsRevision.authorId 是级联删除, 删管理员会连带删掉后台 CMS 的修订历史。
//   管理员账号由 DBA 在服务器上按流程处理, 这里明确拒绝而不是留个坑。
// =====================================================
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';
import { signOut } from '@/lib/auth';
import { deleteUserStoredFiles } from '@/lib/file-storage';
import { guardWrite } from '@/lib/api-guard';
import { accountConfirmSuffix } from '@/lib/account-identifier';

const deleteSchema = z.object({
  /**
   * 必须回填账号标识的**末 4 位**以确认注销。
   *
   * ⚠ 2026-12-08 · 第三十六版: 原来是「回填邮箱」。
   *   但 email 现在**可空** —— 新账号根本没有邮箱, 老写法会把
   *   `user.email.toLowerCase()` 变成 null 上调用(运行时直接崩),
   *   而且语义也错了: 账号的登录标识已经是手机号/身份证号/统一社会信用代码。
   *   末 4 位足够防手滑, 又不必把完整身份证号摆到页面上。
   */
  confirmCode: z.string().trim().min(1),
});

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(req, 'user', user.id);
  if (limited) return limited;
  if (user.role === 'SUPER_ADMIN') {
    return NextResponse.json(
      {
        error: 'admin_account_manual',
        message: '超级管理员账号不支持自助注销, 请联系平台运维按流程处理(避免连带删除后台内容修订历史)。',
      },
      { status: 403 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }
  const parsed = deleteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'confirm_required', message: '请先回填账号标识末 4 位以确认注销。' },
      { status: 400 },
    );
  }
  // ⚠ 确认码由服务端现算(不入库、不下发原文标识)
  const expected = accountConfirmSuffix(user);
  if (!expected) {
    return NextResponse.json(
      { error: 'confirm_unavailable', message: '该账号没有可用的标识, 无法确认注销, 请联系客服处理。' },
      { status: 400 },
    );
  }
  if (parsed.data.confirmCode.toUpperCase() !== expected) {
    return NextResponse.json(
      { error: 'confirm_mismatch', message: '与账号标识末 4 位不一致, 未执行注销。' },
      { status: 400 },
    );
  }

  const uid = user.id;
  // ⚠ email 现在可空 —— VerificationToken 的 identifier 是邮箱,
  //   没有邮箱的账号没有对应的验证码记录, 不能拿 null 去查。
  const email = user.email;

  // 1. 先删数据库(级联覆盖大部分表)
  //    TrackEvent 的 userId 是 SetNull, 先显式匿名化, 保留漏斗计数但不留身份
  await prisma.trackEvent.updateMany({
    where: { userId: uid },
    data: { userId: null, visitorId: null },
  });
  if (email) {
    await prisma.verificationToken.deleteMany({ where: { identifier: email } });
  }
  await prisma.user.delete({ where: { id: uid } });

  // 2. 再删文件(失败不阻塞注销结论, 残留文件会被保留期清理任务收走)
  let removedFiles = 0;
  try {
    removedFiles += await deleteUserStoredFiles('reports', uid);
    removedFiles += await deleteUserStoredFiles('legal', uid);
  } catch (e) {
    console.error('[users/me/delete] 删除用户文件失败(账号已注销):', e);
  }

  // 3. 清掉会话 cookie
  try {
    await signOut({ redirect: false });
  } catch (e) {
    console.error('[users/me/delete] signOut 失败(账号已注销):', e);
  }

  return NextResponse.json({
    ok: true,
    message: '账号已注销, 相关数据已删除。',
    removedFiles,
    note: '依据《个人信息保护法》与平台隐私政策, 本次注销涉及的账号数据已即时删除; 依法应当留存或已去标识化的统计记录除外。',
  });
}
