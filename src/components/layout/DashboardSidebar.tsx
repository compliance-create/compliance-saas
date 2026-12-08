'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  ShieldCheck,
  Scale,
  FileText,
  Receipt,
  Settings,
  Users,
  FileSignature,
  Landmark,
  Gavel,
  PenTool,
  TrendingUp,
  Wrench,
  ChevronDown,
  Users as AdminIcon,
} from 'lucide-react';
import { SignOutButton } from './SignOutButton';
import { AiChatWidget } from './AiChatWidget';
import { accountDisplayName } from '@/lib/account-identifier';

interface NavChild {
  /**
   * 必填 —— 侧边栏里**不许**出现点了没反应的项。
   * 以前这里是 `href: string | null`, 于是能塞进三个「即将上线」的死链,
   * 渲染出来是三条灰字, 用户点了才发现是死的(2026-11-15 清理)。
   * 现在改成必填: 想加「即将上线」, 类型上就得先把路由建出来。
   */
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  children?: NavChild[];
}

const NAV: NavItem[] = [
  { href: '/dashboard', label: '概览', icon: LayoutDashboard },
  {
    href: '/dashboard/modules',
    label: '合规模块',
    icon: ShieldCheck,
    children: [
      { href: '/dashboard/modules/labour', label: '劳动用工合规', icon: Users },
      { href: '/dashboard/modules/contract', label: '合同合规审核', icon: FileSignature },
      { href: '/dashboard/modules/tax', label: '税务合规', icon: Landmark },
    ],
  },
  // 财务模型是**独立工具**, 不是合规模块之一 —— 一级直达, 不塞进上面的分组。
  // (原来它挂在「工作软件」分组下, 现在独立出来; 该分组只剩候选中的工具)
  { href: '/dashboard/finance', label: '财务模型', icon: TrendingUp },
  {
    href: '/dashboard/legal',
    label: '法律文书',
    icon: Scale,
    children: [
      { href: '/dashboard/legal/yaosu', label: '要素式诉状', icon: FileText },
      { href: '/dashboard/legal/case-analysis', label: '案件分析', icon: Gavel },
      { href: '/dashboard/legal/draft', label: '文书起草', icon: PenTool },
    ],
  },
  // 「工作软件」是候选工具页(/dashboard/tools), 里面列的是**还没做**的工具。
  //
  // ⚠ 2026-11-15 清理: 这里原来挂着 3 个子项(社保公积金计算器 / 工资条批量生成 /
  //   合同条款翻译), 全部 href=null —— 渲染出来是三条点不动的灰字, 标着「即将」。
  //   侧边栏里点不动的项就是噪声: 候选清单在 /dashboard/tools 页面上本来就有一份,
  //   那里还带描述和联系方式, 侧边栏不需要再抄一遍。
  { href: '/dashboard/tools', label: '工作软件', icon: Wrench },
  { href: '/dashboard/documents', label: '我的文档', icon: FileText },
  { href: '/dashboard/billing', label: '订阅与账单', icon: Receipt },
  { href: '/dashboard/settings', label: '设置', icon: Settings },
];

interface UserInfo {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  idCard?: string | null;
  unifiedCreditCode?: string | null;
  companyName?: string | null;
  role: string;
  planLabel?: string;
  daysLeft?: number;
}

export function DashboardSidebar({ user }: { user: UserInfo }) {
  const pathname = usePathname() || '';

  // 默认展开包含当前路由的父菜单
  const initialExpanded = (() => {
    const set: Record<string, boolean> = {};
    NAV.forEach((n) => {
      if (n.children && n.children.some((c) => c.href && pathname.startsWith(c.href))) {
        set[n.href] = true;
      } else if (pathname.startsWith(n.href) && n.href !== '/dashboard') {
        set[n.href] = true;
      }
    });
    return set;
  })();

  const [expanded, setExpanded] = useState<Record<string, boolean>>(initialExpanded);

  const isActive = (href: string | null) => {
    if (!href) return false;
    if (href === '/dashboard') return pathname === href;
    return pathname === href || pathname.startsWith(href + '/');
  };

  const toggle = (key: string) => setExpanded((e) => ({ ...e, [key]: !e[key] }));

  return (
    <aside className="hidden md:flex w-64 flex-col border-r border-slate-200 bg-white">
      <div className="px-5 py-4 border-b border-slate-200">
        <Link href="/" className="flex items-center gap-2">
          <img src="/logo.svg" alt="众泉咨询法商宝典" className="h-7 w-7" />
          <span className="font-semibold text-sm">众泉咨询法商宝典</span>
        </Link>
      </div>
      <nav className="flex-1 overflow-y-auto p-3 space-y-0.5">
        {NAV.map((n) => {
          const active = isActive(n.href);
          const hasChildren = !!n.children?.length;
          const isOpen = expanded[n.href];

          if (!hasChildren) {
            // 简单一级项
            return (
              <Link
                key={n.href}
                href={n.href}
                className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors ${
                  active
                    ? 'bg-brand-50 text-brand-700 font-medium'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <n.icon className="h-4 w-4" />
                {n.label}
              </Link>
            );
          }

          // 带子菜单的一级项
          return (
            <div key={n.href} className="space-y-0.5">
              {/* 父级: 标题可跳总览页 + chevron 切换折叠 */}
              <div
                className={`group flex items-center rounded-md transition-colors ${
                  active
                    ? 'bg-brand-50/60 text-brand-800'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Link
                  href={n.href}
                  className="flex flex-1 items-center gap-3 px-3 py-2 text-sm font-medium"
                >
                  <n.icon className="h-4 w-4" />
                  {n.label}
                </Link>
                <button
                  type="button"
                  onClick={() => toggle(n.href)}
                  className="px-2 py-2 opacity-60 hover:opacity-100 transition-opacity"
                  aria-label={isOpen ? '折叠子菜单' : '展开子菜单'}
                  aria-expanded={isOpen}
                >
                  <ChevronDown
                    className={`h-4 w-4 transition-transform duration-200 ${
                      isOpen ? 'rotate-0' : '-rotate-90'
                    }`}
                  />
                </button>
              </div>

              {/* 子菜单: 用 max-height 过渡 (高度自动展开 + opacity) */}
              <div
                className={`grid transition-all duration-200 ease-out ${
                  isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                }`}
              >
                <div className="overflow-hidden">
                  <div className="ml-3 mt-0.5 space-y-0.5 border-l border-slate-200 pl-3">
                    {n.children!.map((c) => {
                      const cActive = isActive(c.href);
                      const content = (
                        <div className="flex items-center gap-3 rounded-md px-3 py-1.5 text-sm transition-colors">
                          <c.icon className="h-3.5 w-3.5" />
                          <span className="flex-1">{c.label}</span>
                        </div>
                      );
                      return (
                        <Link
                          key={c.label}
                          href={c.href}
                          className={`block transition-colors ${
                            cActive
                              ? 'text-brand-700 font-medium'
                              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                          }`}
                        >
                          {content}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {(user.role === 'ADMIN' || user.role === 'SUPER_ADMIN') && (
          <Link
            href="/admin"
            className="mt-4 flex items-center gap-3 rounded-md px-3 py-2 text-sm text-brand-700 hover:bg-brand-50"
          >
            <AdminIcon className="h-4 w-4" />
            管理后台
          </Link>
        )}
      </nav>

      <div className="p-3 border-t border-slate-200">
        <div className="px-3 py-2 text-xs text-slate-500">
          <div className="font-medium text-slate-700">{accountDisplayName(user)}</div>
          <div className="mt-1">{user.companyName ?? '未设置公司'}</div>
          {user.planLabel && (
            <div className="mt-2 inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-700">
              {user.planLabel} · {user.daysLeft} 天剩余
            </div>
          )}
        </div>
        <SignOutButton />
      </div>
    </aside>
  );
}

// 内容区 wrap, 用 pathname 作 key 触发页面切换动画
export function DashboardContent({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/dashboard';
  return (
    <main key={pathname} className="flex-1 overflow-auto animate-fadeInUp">
      {children}
    </main>
  );
}

// 在 client 中暴露 AI 浮窗 (避免 layout 是 server component 直接 import)
export function DashboardWithAI({ children }: { children: React.ReactNode }) {
  return (
    <>
      <DashboardContent>{children}</DashboardContent>
      <AiChatWidget />
    </>
  );
}