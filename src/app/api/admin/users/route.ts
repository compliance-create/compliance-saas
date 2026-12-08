// GET /api/admin/users
// 后台用户列表
//
// 数据安全(#6): 之前这里是 findMany + include, **返回 User 表的全部标量字段**,
//   其中包括 password(bcrypt 哈希)、phone、wechatOpenid / wechatUnionid / miniOpenid。
//   管理员账号一旦失守或接口被误调用, 这些就直接外泄了(哈希泄漏还能被离线爆破)。
//
// 现在改成 select **显式白名单**: 只给后台用户管理界面真正用到的字段。
//   好处: 以后 User 表再加敏感字段, 也不会自动被带出去(默认不返回, 要返回得手动加白)。
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin } from '@/lib/auth-helpers';

export async function GET() {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const users = await prisma.user.findMany({
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: {
      // 后台「用户管理」列表要用到的字段
      id: true,
      email: true,
      name: true,
      companyName: true,
      role: true,
      // ⚠ 2026-12-08 · 第三十六版: 账号类型(个人/律师/法人) —— 后台要区分,
      //   但**仍然不返回**手机号/身份证号/统一社会信用代码本身(敏感信息)。
      accountType: true,
      createdAt: true,
      updatedAt: true,
      // 订阅数 / 审核次数
      _count: { select: { subscriptions: true, auditRuns: true } },
      // 刻意不返回: password / phone / idCard / unifiedCreditCode /
      //   wechatOpenid / wechatUnionid / miniOpenid
      //   —— 这些与「后台看一眼用户列表」无关, 属于凭据与个人敏感信息
    },
  });
  return NextResponse.json({ users });
}
