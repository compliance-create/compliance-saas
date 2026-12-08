import { ReactNode } from 'react';
import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { requireUser, getActiveSubscription } from '@/lib/auth-helpers';
import { prisma } from '@/lib/prisma';
import { DashboardSidebar, DashboardContent } from '@/components/layout/DashboardSidebar';
import { SignOutButton } from '@/components/layout/SignOutButton';
import { PLAN_DISPLAY_NAMES } from '@/components/layout/plan-names';

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const sub = await getActiveSubscription(user.id);
  const daysLeft = sub ? Math.max(0, Math.ceil((sub.expiresAt.getTime() - Date.now()) / 86400000)) : 0;

  return (
    <div className="min-h-screen flex bg-slate-50">
      <DashboardSidebar
        user={{
          name: user.name,
          email: user.email,
          phone: user.phone,
          idCard: user.idCard,
          unifiedCreditCode: user.unifiedCreditCode,
          companyName: user.companyName,
          role: user.role,
          planLabel: sub ? PLAN_DISPLAY_NAMES[sub.planCode] ?? sub.planCode : undefined,
          daysLeft: sub ? daysLeft : undefined,
        }}
      />

      <div className="flex-1 flex flex-col">
        {/* 移动端顶栏 */}
        <header className="md:hidden border-b border-slate-200 bg-white px-4 py-3 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-brand-600" />
            <span className="font-semibold">众泉咨询法商宝典</span>
          </Link>
          <SignOutButton />
        </header>

        <DashboardContent>{children}</DashboardContent>
      </div>
    </div>
  );
}