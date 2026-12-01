'use client';
// =====================================================
// 首页「三件事」模块轮播 (2026-12-01)
// =====================================================
// 做什么:
//   把「法律合规 / 财务模型 / 行业方法论量化」三个模块做成**横向滚动展示屏**,
//   一屏一张, 滚到哪张就能点哪张 → 直接进入使用。
//
// 为什么这么排(用户要求 2026-12-01):
//   原来三个模块是「左 2 列 + 右 1 列」的静态网格 —— 三个模块的内容被压在一屏里,
//   每个模块只剩一小块, 入口不明显; 现在改成整屏卡片, 每个模块有自己的标题、
//   说明和「进入使用」按钮, 滚过去就能点。
//
// ⚠ 三个必须守住的点:
//   1. **不能有嵌套 <a>**: 法律合规那张卡里还有两个子入口(劳动用工合规 / 合同合规审核),
//      如果整张卡再套一层链接就是非法 HTML, 而且点击行为互相打架。
//      → 用「铺满整卡的锚点 + 内容 pointer-events-none」的做法:
//        点卡片任何位置都进模块; 子入口自己 z-index 更高, 点它进子模块。
//   2. **横向滚动条必须留着**: 隐藏滚动条的话, 用户根本不知道右边还有两张卡。
//      → 保留系统滚动条(细样式), 另外加左右箭头 + 指示点, 三重提示。
//   3. **纯 CSS 滚动吸附 + 一点点 JS**: 吸附(snap)交给 CSS, 指示点高亮与箭头
//      交给 JS。JS 只做"滚到第几张"和"现在在第几张", 不碰业务逻辑。
// =====================================================
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';

export type CarouselSlide = {
  id: string;
  /** 小标签(板块属性), 显示在标题上方 */
  eyebrow?: string;
  title: string;
  icon: React.ReactNode;
  /** 点击卡面进入的地址 */
  href: string;
  /** 按钮上的动作词 */
  cta: string;
  desc: React.ReactNode;
  /** 子入口(可点的小卡)—— 压在主锚点之上, 不会被"整卡可点"抢走点击 */
  extra?: React.ReactNode;
};

export default function ModuleCarousel({ slides }: { slides: CarouselSlide[] }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);

  // 当前在第几张: 取"中心离视口中心最近"的那张
  const syncActive = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const kids = Array.from(track.children) as HTMLElement[];
    const center = track.scrollLeft + track.clientWidth / 2;
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    kids.forEach((k, i) => {
      const d = Math.abs(k.offsetLeft + k.clientWidth / 2 - center);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    setActive(best);
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    track.addEventListener('scroll', syncActive, { passive: true });
    window.addEventListener('resize', syncActive);
    syncActive();
    return () => {
      track.removeEventListener('scroll', syncActive);
      window.removeEventListener('resize', syncActive);
    };
  }, [syncActive]);

  const goTo = (i: number) => {
    const track = trackRef.current;
    if (!track) return;
    const idx = Math.max(0, Math.min(slides.length - 1, i));
    const kid = track.children[idx] as HTMLElement | undefined;
    if (!kid) return;
    track.scrollTo({
      left: kid.offsetLeft - (track.clientWidth - kid.clientWidth) / 2,
      behavior: 'smooth',
    });
  };

  return (
    <div className="mt-10">
      {/* 轨道: 横向滚动 + 吸附。滚动条保留(细), 作为"右边还有"的提示。 */}
      <div
        ref={trackRef}
        role="region"
        aria-label="三个模块, 可横向滚动"
        tabIndex={0}
        className="flex snap-x snap-mandatory gap-5 overflow-x-auto scroll-smooth pb-4 pr-1 [scrollbar-width:thin] [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-ink-200"
      >
        {slides.map((s) => (
          <div key={s.id} className="w-[88%] shrink-0 snap-center sm:w-[66%] lg:w-[46%]">
            <div className="card group relative flex h-full flex-col p-6 transition-all hover:-translate-y-0.5 hover:shadow-lg focus-within:ring-2 focus-within:ring-brand-300">
              {/* 整卡可点: 锚点铺满卡片; 正文 pointer-events-none → 点击直接落到锚点上 */}
              <Link href={s.href} className="absolute inset-0 z-10 rounded-lg">
                <span className="sr-only">进入{s.title}</span>
              </Link>

              {/* 主体: 图标 + 标题 + 说明。flex-1 → 下面所有内容都贴到卡片底部 */}
              <div className="pointer-events-none relative z-0 flex flex-1 flex-col">
                <div className="flex items-start gap-4">
                  <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-ink-700 to-ink-900 text-white shadow-sm">
                    {s.icon}
                  </span>
                  <div className="flex-1">
                    {s.eyebrow && (
                      <div className="text-xs font-medium tracking-wide text-accent-700">{s.eyebrow}</div>
                    )}
                    <h3 className="mt-0.5 text-xl font-semibold text-ink-700 transition-colors group-hover:text-brand-600">
                      {s.title}
                    </h3>
                  </div>
                </div>

                <p className="mt-4 text-sm leading-relaxed text-ink-600">{s.desc}</p>
              </div>

              {/* 子入口压在主锚点之上 —— 点它进子模块, 点卡片其它地方进模块 */}
              {s.extra && (
                <div className="relative z-20 mt-4 border-t border-ink-200/60 pt-4">{s.extra}</div>
              )}

              {/* CTA 固定在卡片底部: 三张卡的按钮对齐成一条线(不跟着内容长短飘)。
                  整卡已经可点, 这里就不再套一层链接(避免同一个地址出现两个可聚焦链接)。 */}
              <div className="pointer-events-none relative z-0 mt-4 pt-3">
                <span className="inline-flex items-center gap-1 text-sm font-medium text-brand-600">
                  {s.cta} <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* 指示点 + 左右箭头 —— 桌面端的第二重提示 */}
      <div className="mt-1 flex items-center justify-between">
        <div className="flex items-center gap-2">
          {slides.map((s, i) => (
            <button
              key={s.id}
              type="button"
              onClick={() => goTo(i)}
              aria-label={`跳到${s.title}`}
              aria-current={i === active}
              className={`h-2 rounded-full transition-all ${
                i === active ? 'w-7 bg-brand-500' : 'w-2 bg-ink-200 hover:bg-ink-300'
              }`}
            />
          ))}
          <span className="ml-2 text-xs text-ink-500">横向滚动查看另外两个模块</span>
        </div>

        <div className="hidden items-center gap-2 sm:flex">
          <button
            type="button"
            onClick={() => goTo(active - 1)}
            disabled={active === 0}
            aria-label="上一个模块"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-ink-200/60 text-ink-600 transition-colors hover:border-brand-300 hover:text-brand-600 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => goTo(active + 1)}
            disabled={active === slides.length - 1}
            aria-label="下一个模块"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-ink-200/60 text-ink-600 transition-colors hover:border-brand-300 hover:text-brand-600 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
