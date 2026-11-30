import type { Metadata, Viewport } from 'next';
import './globals.css';
import { PwaRegister } from '@/components/PwaRegister';
import { SourceCapture } from '@/components/track/SourceCapture';

// SaaS 几乎所有页面都依赖 session/DB, 默认全部按需渲染
// 这样 next build 不会去预渲染拉 DB, 部署到 Vercel 时也省 SSR cookie 处理
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export const metadata: Metadata = {
  title: '众泉咨询法商宝典 - 小微企业劳动合规与合同审核',
  description:
    '基于行业分析方法论的合规风险量化平台: 劳动合规 79 项通用清单 + 54 项行业专属清单 + 合同审核 100+ 项 + 税务 20 项, 折算到营收与利润视角。',
  keywords: ['劳动合规', '合同审核', '税务合规', '小微企业', 'SaaS', '合规量化'],
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: '法商宝典',
  },
  icons: {
    icon: [
      { url: '/logo.svg', type: 'image/svg+xml' },
      { url: '/icon-192.svg', sizes: '192x192', type: 'image/svg+xml' },
      { url: '/icon-512.svg', sizes: '512x512', type: 'image/svg+xml' },
    ],
    apple: '/logo.svg',
  },
};

export const viewport: Viewport = {
  themeColor: '#0c1a30',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        {children}
        <PwaRegister />
        {/* 来源捕获: 任何页面都把 utm 落进 cookie(不发事件, 见组件注释) */}
        <SourceCapture />
      </body>
    </html>
  );
}
