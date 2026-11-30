import Link from 'next/link';
import {
  TrendingUp,
  Users,
  MousePointerClick,
  CreditCard,
  AlertTriangle,
  Info,
} from 'lucide-react';
import { getTrackReport, clampDays } from '@/lib/track-report';
import { KNOWN_UTM_SOURCES } from '@/lib/channels';

export const dynamic = 'force-dynamic';

// =====================================================
// 转化漏斗看板 (2026-11-15)
//
// 为什么要有这个页面:
//   报表脚本 scripts/track-report.cjs 要 SSH 上服务器才能跑 ——
//   运营日常要看「哪个渠道带来了注册」根本不方便, 于是做两个同源的东西:
//     · 这个页面(浏览器直接看, 服务端组件, 不需要客户端 JS)
//     · 报表脚本(要导出/存档时用)
//   两边共用 src/lib/track-report-core.js 的同一套算法, 数字永远对得上。
// =====================================================

const RANGES = [
  { days: 7, label: '7 天' },
  { days: 30, label: '30 天' },
  { days: 90, label: '90 天' },
];

const KNOWN = new Set(KNOWN_UTM_SOURCES);

function pct(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return (v * 100).toFixed(1) + '%';
}

export default async function TrackPage({
  searchParams,
}: {
  searchParams?: { days?: string | string[] };
}) {
  const raw = Array.isArray(searchParams?.days) ? searchParams?.days[0] : searchParams?.days;
  const days = clampDays(Number(raw ?? 30));
  const report = await getTrackReport(days);

  const maxFunnel = Math.max(1, ...report.funnel.map((f) => f.visitors));
  const maxDaily = Math.max(1, ...report.daily.map((d) => d.count));

  return (
    <div className="p-6 md:p-8 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">转化漏斗</h1>
          <p className="mt-1 text-sm text-slate-500">
            获客 → 注册 → 激活 → 付费意图 · 最近 {report.period.days} 天 · 口径: 按去重访客算
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-md border border-ink-200 bg-white p-1">
          {RANGES.map((r) => (
            <Link
              key={r.days}
              href={`/admin/track?days=${r.days}`}
              className={
                'rounded px-3 py-1 text-sm transition ' +
                (days === r.days ? 'bg-brand-500 text-white' : 'text-ink-600 hover:bg-paper-100')
              }
            >
              {r.label}
            </Link>
          ))}
        </div>
      </div>

      {report.period.truncated && (
        <div className="card border-amber-300 bg-amber-50 p-4 text-sm text-amber-800">
          <AlertTriangle className="mr-2 inline h-4 w-4" />
          数据量超过单次查询上限(5 万行), 统计结果只覆盖了最早的一部分, 请缩短时间窗口。
        </div>
      )}

      {report.totals.events === 0 ? (
        <div className="card p-8">
          <h2 className="text-lg font-semibold">这段时间还没有任何埋点数据</h2>
          <ul className="mt-3 space-y-1 text-sm text-slate-600">
            <li>· 渠道还没开量, 没人访问 → 正常</li>
            <li>· 部署后要先跑一次 `node scripts/verify-track.cjs` 确认表建好了、事件能落库</li>
            <li>· 带上 utm 的链接访问一次(见 docs/CHANNELS.md), 这里就会出现数据</li>
          </ul>
          <p className="mt-4 flex items-start gap-2 text-xs text-slate-400">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            埋点不存 IP、不存邮箱这类个人信息; 来源靠 utm 参数识别, 口径是「首次来源优先」。
          </p>
        </div>
      ) : (
        <>
          {/* 概览 */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <Stat
              icon={<MousePointerClick className="h-5 w-5 text-brand-500" />}
              label="总事件数"
              value={report.totals.events}
            />
            <Stat
              icon={<Users className="h-5 w-5 text-ink-600" />}
              label="去重访客"
              value={report.totals.visitors}
            />
            <Stat
              icon={<TrendingUp className="h-5 w-5 text-accent-500" />}
              label="注册成功"
              value={report.totals.signups}
            />
            <Stat
              icon={<CreditCard className="h-5 w-5 text-emerald-600" />}
              label="付费意图"
              value={report.totals.paidIntent}
            />
          </div>

          {/* 漏斗 */}
          <div className="card p-6">
            <h2 className="text-lg font-semibold">漏斗各级</h2>
            <p className="mt-1 text-sm text-slate-500">
              每一级的访客 = 本级事件访客 <strong>∩ 上一级访客</strong>（真漏斗，逐级不增，转化率不会超过 100%）；
              转化率 = 本级访客 ÷ 上一级访客
            </p>
            <div className="mt-5 space-y-3">
              {report.funnel.map((stage) => (
                <div key={stage.key}>
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="font-medium text-ink-700">{stage.label}</span>
                    <span className="text-slate-500">
                      {stage.visitors} 访客 · {stage.events} 次事件 · 转化 {pct(stage.rate)}
                      {stage.raw_visitors !== stage.visitors && (
                        <span className="ml-1 text-xs text-slate-400">
                          (未取交集时 {stage.raw_visitors} 人 / {stage.raw_events} 次)
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="mt-1 h-2.5 w-full overflow-hidden rounded bg-paper-100">
                    <div
                      className="h-full rounded bg-brand-500"
                      style={{ width: `${Math.max(1, (stage.visitors / maxFunnel) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 按天趋势 */}
          <div className="card p-6">
            <h2 className="text-lg font-semibold">按天趋势</h2>
            {report.daily.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">暂无数据</p>
            ) : (
              <>
                <div className="mt-4 flex h-32 items-end gap-1">
                  {report.daily.map((d) => (
                    <div
                      key={d.day}
                      className="group relative flex-1"
                      title={`${d.day}: ${d.count} 次事件`}
                    >
                      <div
                        className="rounded-t bg-brand-400 transition-all hover:bg-brand-500"
                        style={{ height: `${Math.max(2, (d.count / maxDaily) * 100)}%` }}
                      />
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex justify-between text-xs text-slate-400">
                  <span>{report.daily[0]?.day}</span>
                  <span>{report.daily[report.daily.length - 1]?.day}</span>
                </div>
              </>
            )}
          </div>

          {/* 来源 */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="card p-6">
              <h2 className="text-lg font-semibold">来源归因（注册成功）</h2>
              <p className="mt-1 text-sm text-slate-500">哪个渠道真的带来了注册</p>
              {report.sources.length === 0 ? (
                <p className="mt-4 text-sm text-slate-500">还没有注册成功事件</p>
              ) : (
                <table className="mt-4 w-full text-sm">
                  <thead>
                    <tr className="border-b border-ink-200 text-left text-xs text-slate-500">
                      <th className="py-2 font-medium">来源</th>
                      <th className="py-2 text-right font-medium">注册</th>
                      <th className="py-2 text-right font-medium">用户</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.sources.map((s) => (
                      <tr key={s.source} className="border-b border-paper-200">
                        <SourceCell source={s.source} />
                        <td className="py-2 text-right">{s.signups}</td>
                        <td className="py-2 text-right">{s.users}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="card p-6">
              <h2 className="text-lg font-semibold">渠道流量（全部事件）</h2>
              <p className="mt-1 text-sm text-slate-500">
                还没注册但已经来了的人 ·「站内跳转」是自己点自己、「直接访问」是直接输网址,
                两者都<b className="font-medium text-ink-600">不算渠道</b>
              </p>
              {report.traffic.length === 0 ? (
                <p className="mt-4 text-sm text-slate-500">暂无数据</p>
              ) : (
                <table className="mt-4 w-full text-sm">
                  <thead>
                    <tr className="border-b border-ink-200 text-left text-xs text-slate-500">
                      <th className="py-2 font-medium">来源</th>
                      <th className="py-2 text-right font-medium">事件</th>
                      <th className="py-2 text-right font-medium">访客</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.traffic.map((s) => (
                      <tr key={s.source} className="border-b border-paper-200">
                        <SourceCell source={s.source} />
                        <td className="py-2 text-right">{s.events}</td>
                        <td className="py-2 text-right">{s.visitors}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* 事件明细 */}
          <div className="card p-6">
            <h2 className="text-lg font-semibold">事件明细</h2>
            <div className="mt-4 grid grid-cols-1 gap-x-8 gap-y-1 sm:grid-cols-2">
              {report.events.map((e) => (
                <div key={e.event} className="flex items-baseline justify-between border-b border-paper-200 py-1.5 text-sm">
                  <span className="text-ink-700">{e.label}</span>
                  <span className="text-slate-500">
                    {e.events} 次 · {e.visitors} 访客
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* 模块分布 */}
          <div className="card p-6">
            <h2 className="text-lg font-semibold">模块入口分布</h2>
            {report.modules.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">还没有进入模块的事件</p>
            ) : (
              <div className="mt-4 space-y-2">
                {report.modules.map((m) => (
                  <div key={m.slug} className="flex items-baseline justify-between text-sm">
                    <span className="font-medium text-ink-700">{m.slug}</span>
                    <span className="text-slate-500">
                      {m.events} 次 · {m.visitors} 访客
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      <p className="text-xs text-slate-400 text-center">
        与服务器上的 `node scripts/track-report.cjs {report.period.days}` 同源同算法 · 数据不含 IP 与个人信息
      </p>
    </div>
  );
}

function Stat({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
}) {
  return (
    <div className="card p-5">
      <div className="flex items-center gap-2 text-sm text-slate-500">
        {icon}
        {label}
      </div>
      <div className="mt-2 text-2xl font-bold">{value.toLocaleString()}</div>
    </div>
  );
}

/**
 * 来源单元格: 把「真渠道」和「不是渠道的东西」分开标
 *
 * 四类:
 *   已知渠道   —— 在 src/lib/channels.ts 的 KNOWN_UTM_SOURCES 里(我们自己发的链接)
 *   外部引荐   —— referrer:<host>, 别人家网站链过来的, 不是我们发的链接
 *   站内跳转   —— 自己点自己, 同站跳转时 document.referrer 就是本站上一页
 *   野来源     —— 不在名单里、也不是外部引荐: 手拼链接、参数拼错、乱写
 *
 * ⚠ 站内跳转必须单独标出来: 2026-11-15 第一次跑服务器报表时,
 *   「渠道流量」里 4 条 referrer 行**全是**自引用, 真实外部渠道 0 条。
 *   不区分的话, 运营会以为"自己导流"也算渠道, 报表就没法判断该投哪个渠道。
 */
function SourceCell({ source }: { source: string }) {
  const known = KNOWN.has(source);
  const isSelf = source === '(站内跳转)';
  const isDirect = source === '(直接访问)';
  const isReferral = source.startsWith('referrer:');
  const label = known ? '已知渠道' : isReferral ? '外部引荐' : isSelf ? '站内' : isDirect ? '直接' : '野来源';
  const cls = known
    ? 'badge badge-gold ml-1 align-middle'
    : isReferral
      ? 'badge ml-1 align-middle bg-blue-50 text-blue-700'
      : 'badge ml-1 align-middle bg-slate-100 text-slate-500';
  return (
    <td className="py-2 pr-2 break-all">
      {source}
      <span className={cls}>{label}</span>
    </td>
  );
}
