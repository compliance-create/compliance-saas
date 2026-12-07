'use client';
// =====================================================
// 模块页顶部的统计卡片(与「所属行业」联动)
// =====================================================
//
// ⚠⚠⚠ **为什么这个组件是客户端组件**(2026-12-07 第三十五版):
//   以前这些卡片在**服务端组件**里渲染, 数字按 URL query / cookie / 用户资料里的
//   行业算 —— 而页面上的「所属行业」下拉框只是个客户端 state, 改它不会让服务端重算。
//   → 线上症状: 「选不同行业时, 专属审核点数字没有变化」(2026-12-07 用户投诉)。
//
//   现在: 服务端**一次**把**所有行业**的统计都算好传下来(见 lib/industry-stats.ts),
//   客户端切换行业时**就地**换数字 —— 不刷新页面, 也不会出现「两个真相」。
//
// ⚠ 组件是**纯展示**: 数字全部来自 props, 自己不查库、不算账。
//   → 守卫可以把它编译成 CJS 用 react-dom/server 渲染成 HTML 做判据。
import type { IndustryStats } from '@/lib/industry-stats';
import { hasIndustryItems } from '@/lib/industry-stats';

export function IndustryStatsCards({
  stats,
  industryLabel,
}: {
  stats: IndustryStats;
  industryLabel: string;
}) {
  // ⚠ 有行业专属项时拆成「通用 + 本行业」两个数字, 别合成一个总数 ——
  //   用户要能一眼看出这个模块给自己多算了什么。
  return hasIndustryItems(stats) ? (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
      <Stat label="通用审核点" value={stats.general} />
      <Stat label={`${industryLabel}专属`} value={stats.industry} tone="accent" />
      <Stat label="高风险" value={stats.high} tone="high" />
      <Stat label="中风险" value={stats.mid} tone="mid" />
      <Stat label="低风险" value={stats.low} tone="low" />
    </div>
  ) : (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
      <Stat label="总审核点" value={stats.total} />
      <Stat label="高风险" value={stats.high} tone="high" />
      <Stat label="中风险" value={stats.mid} tone="mid" />
      <Stat label="低风险" value={stats.low} tone="low" />
    </div>
  );
}

/**
 * 统计口径说明 —— 随所选行业变化。
 * ⚠ 单独抽成组件, 是为了让守卫能断言「说明文字里的行业名 = 当前选中的行业」。
 */
export function IndustryStatsNote({
  stats,
  industryLabel,
}: {
  stats: IndustryStats;
  industryLabel: string;
}) {
  if (!hasIndustryItems(stats)) return null;
  return (
    <p className="-mt-2 text-xs text-slate-500">
      清单已按【{industryLabel}】行业加载: 通用 {stats.general} 项一条不少,
      另加本行业专属 {stats.industry} 项(在审核页与报告里分区呈现)。
    </p>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: 'high' | 'mid' | 'low' | 'accent';
}) {
  const toneClass =
    tone === 'high'
      ? 'text-risk-high'
      : tone === 'mid'
        ? 'text-amber-600'
        : tone === 'low'
          ? 'text-emerald-600'
          : tone === 'accent'
            ? 'text-brand-700'
            : '';
  return (
    <div className="card p-4">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${toneClass}`}>{value}</div>
    </div>
  );
}
