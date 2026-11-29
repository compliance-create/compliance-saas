import Link from 'next/link';

/**
 * 全站统一 Footer
 *
 * 数据来源: src/lib/site-config.ts (集中管理备案号、客服微信、域名)
 * 用法:   import { SiteFooter } from '@/components/layout/SiteFooter'
 *         <SiteFooter />
 */

import { getBeian, getGongan, getWechat, getPhone, getIcpLink } from '@/lib/site-config';

export function SiteFooter() {
  const beian = getBeian();
  const gongan = getGongan();
  const wechat = getWechat();
  const phone = getPhone();
  const icpLink = getIcpLink();
  const gongAnLink = gongan ? `https://beian.mps.gov.cn/${gongan}` : '#';

  return (
    <footer className="border-t border-ink-200/60 bg-white py-8 text-center text-xs text-ink-500">
      <div className="container mx-auto px-4 space-y-2">
        {/* 站内导航(内链: 让行业页/案例页能被搜索引擎和用户都找到) */}
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          <Link href="/industries" className="hover:text-brand-600 transition">
            行业方案
          </Link>
          <Link href="/cases" className="hover:text-brand-600 transition">
            典型场景
          </Link>
          <Link href="/partner-check" className="hover:text-brand-600 transition">
            对方核查
          </Link>
          <Link href="/pricing" className="hover:text-brand-600 transition">
            套餐
          </Link>
          <Link href="/method" className="hover:text-brand-600 transition">
            方法论
          </Link>
        </div>

        {/* 备案号 (工信部强制) */}
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          {beian ? (
            <a
              href={icpLink}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-brand-600 transition"
            >
              {beian}
            </a>
          ) : (
            <span className="text-ink-400">[ 备案号申请中 ]</span>
          )}

          {gongan && (
            <>
              <span className="text-ink-300">|</span>
              <a
                href={gongAnLink}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-brand-600 transition"
              >
                {gongan}
              </a>
            </>
          )}
        </div>

        {/* 客服微信 / 联系电话 */}
        {(wechat || phone) && (
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-ink-400">
            {wechat && (
              <span>
                客服微信: <span className="font-medium text-ink-600">{wechat}</span>
              </span>
            )}
            {wechat && phone && <span className="text-ink-300">|</span>}
            {phone && (
              <a
                href={`tel:${phone}`}
                className="hover:text-brand-600 transition"
              >
                联系电话: <span className="font-medium text-ink-600">{phone}</span>
              </a>
            )}
          </div>
        )}

        {/* 版权 */}
        <div className="text-ink-400">
          © {new Date().getFullYear()} 众泉咨询法商宝典 · 众泉咨询服务（天津）有限公司
        </div>
      </div>
    </footer>
  );
}