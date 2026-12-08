import { prisma } from '@/lib/prisma';
import { ACCOUNT_TYPE_LABELS, type AccountType } from '@/lib/account-identifier';

export default async function AdminUsers() {
  // 与 /api/admin/users 同一套白名单: 页面这边也不要把 password / phone / openid 查出来
  // (服务端组件虽然只渲染展示字段, 但没必要把凭据类字段读进内存)
  const users = await prisma.user.findMany({
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: {
      id: true,
      email: true,
      name: true,
      companyName: true,
      role: true,
      accountType: true,
      createdAt: true,
      _count: { select: { subscriptions: true, auditRuns: true } },
    },
  });
  return (
    <div className="p-6 md:p-8 space-y-4">
      <h1 className="text-2xl font-semibold">用户管理</h1>
      <div className="card p-4">
        <table className="w-full text-sm">
          <thead className="text-left text-slate-500">
            <tr className="border-b border-slate-200">
              <th className="py-2">账号</th>
              <th className="py-2">姓名</th>
              <th className="py-2">公司</th>
              <th className="py-2">角色</th>
              <th className="py-2">类型</th>
              <th className="py-2">订阅</th>
              <th className="py-2">审核</th>
              <th className="py-2">注册时间</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-b border-slate-100">
                {/* ⚠ 2026-12-08 · 第三十六版: 新账号**没有邮箱**(登录标识改成
                    手机号/身份证号/统一社会信用代码), email 可空 → 显示"—"。
                    后台不展示完整标识 —— 敏感字段连后台也不该明文铺出来。 */}
                <td className="py-2 font-mono text-xs">{u.email ?? '—'}</td>
                <td className="py-2">{u.name}</td>
                <td className="py-2">{u.companyName ?? '—'}</td>
                <td className="py-2">{u.role}</td>
                <td className="py-2 text-xs">
                  {u.accountType ? ACCOUNT_TYPE_LABELS[u.accountType as AccountType] ?? '—' : '—'}
                </td>
                <td className="py-2">{u._count.subscriptions}</td>
                <td className="py-2">{u._count.auditRuns}</td>
                <td className="py-2 text-xs">
                  {u.createdAt.toISOString().slice(0, 10)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
