import Link from 'next/link';
import {
  FileSignature,
  Gavel,
  ShieldX,
  AlertTriangle,
  ScrollText,
  FileText,
  ArrowRight,
  Sparkles,
  Anchor,
  Leaf,
  Upload,
} from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { requireUser, hasModuleAccess } from '@/lib/auth-helpers';
import { TrackPageView } from '@/components/track/TrackPageView';

const CATEGORIES = [
  {
    key: 'civil',
    name: '民商事',
    desc: '婚姻/合同/侵权/劳动 等 17 类纠纷',
    icon: ScrollText,
    color: 'from-violet-500 to-fuchsia-500',
  },
  {
    key: 'admin',
    name: '行政诉讼',
    desc: '行政处罚 / 复议 / 房屋征收 等 17 类',
    icon: FileSignature,
    color: 'from-amber-500 to-rose-500',
  },
  {
    key: 'criminal',
    name: '刑事附带民事',
    desc: '刑事案件中提起的民事赔偿',
    icon: AlertTriangle,
    color: 'from-red-500 to-orange-500',
  },
  {
    key: 'ip',
    name: '知识产权',
    desc: '商标 / 专利 / 著作权 / 商业秘密 等 9 类',
    icon: Sparkles,
    color: 'from-yellow-500 to-amber-600',
  },
  {
    key: 'maritime',
    name: '海事纠纷',
    desc: '船舶碰撞 / 海上人身损害 / 货运代理 等 4 类',
    icon: Anchor,
    color: 'from-blue-500 to-cyan-500',
  },
  {
    key: 'environmental',
    name: '环境资源',
    desc: '环境公益 / 生态破坏 / 损害赔偿 等 3 类',
    icon: Leaf,
    color: 'from-emerald-500 to-green-600',
  },
  {
    key: 'execution',
    name: '执行',
    desc: '强制执行 / 异议 / 复议 / 监督 等 9 类',
    icon: Gavel,
    color: 'from-indigo-500 to-purple-500',
  },
  {
    key: 'state-compensation',
    name: '国家赔偿',
    desc: '违法拘留 / 错捕错判 / 刑讯逼供',
    icon: ShieldX,
    color: 'from-rose-500 to-pink-500',
  },
];

export default async function LegalHubPage() {
  const user = await requireUser();
  const access = await hasModuleAccess(user.id, 'legal');

  // 统计各分类模板数
  const counts = await prisma.legalTemplate.groupBy({
    by: ['category'],
    where: { enabled: true },
    _count: true,
  });
  const countMap: Record<string, number> = {};
  counts.forEach((c) => (countMap[c.category] = c._count));

  return (
    <div className="p-6 md:p-8 space-y-6">
      {/* 转化漏斗: 进入法律文书 */}
      <TrackPageView event="module_view" props={{ slug: 'legal' }} />
      <div>
        <h1 className="text-2xl font-semibold">法律文书</h1>
        <p className="mt-1 text-sm text-slate-600">
          要素式填写 → AI 一键生成法律文书 + 案件分析 + 参考案例
        </p>
      </div>

      {!access && (
        <div className="card p-4 bg-amber-50 border-amber-200">
          <p className="text-sm text-amber-800">订阅后即可使用所有法律文书模板 + 案件分析。</p>
        </div>
      )}

      {/* 要素式诉状: 5 大类 */}
      <section>
        <h2 className="text-lg font-semibold text-slate-900 mb-3">要素式诉状</h2>
        <p className="text-sm text-slate-500 mb-4">
          基于中国裁判文书网常见模板, 按要素填空自动生成规范法律文书
        </p>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-5">
          {CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const count = countMap[cat.key] || 0;
            return (
              <Link
                key={cat.key}
                href={`/dashboard/legal/yaosu?category=${cat.key}`}
                className="card p-4 hover:shadow-md transition-shadow group"
              >
                <div
                  className={`inline-flex h-10 w-10 items-center justify-center rounded-md bg-gradient-to-br ${cat.color} text-white mb-3`}
                >
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="font-semibold text-slate-900">{cat.name}</h3>
                <p className="mt-1 text-xs text-slate-500 line-clamp-2">{cat.desc}</p>
                <div className="mt-3 text-xs text-slate-400">{count} 个模板</div>
                <ArrowRight className="h-4 w-4 text-slate-300 group-hover:text-slate-500 mt-2" />
              </Link>
            );
          })}
        </div>
      </section>

      {/* 上传已有诉状 → 自动填写要素 (2026-12-04, 第二十七版) */}
      <section>
        <Link
          href="/dashboard/legal/yaosu/import"
          className="card p-5 hover:shadow-md transition-shadow group flex items-start gap-4 border-brand-200 bg-gradient-to-br from-brand-50 to-white"
        >
          <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-brand-700 text-white">
            <Upload className="h-5 w-5" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-lg font-semibold">已经写好诉状了？上传就能自动填要素</h3>
            <p className="mt-1 text-sm text-slate-600">
              上传你自己的起诉状/答辩状(Word、PDF、图片都行), 系统把它拆成当事人、诉讼请求、
              事实与理由、证据清单等要素, 并推荐最接近的模板; 你核对完一键生成规范的要素式诉状。
              <strong className="text-slate-800">上传的文件不会保存在平台。</strong>
            </p>
          </div>
          <ArrowRight className="h-5 w-5 text-slate-300 group-hover:text-brand-600 shrink-0" />
        </Link>
      </section>

      {/* 案件分析 + 文书起草 + 我的文书 */}
      <section>
        <h2 className="text-lg font-semibold text-slate-900 mb-3">智能工具</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <Link
            href="/dashboard/legal/case-analysis"
            className="card p-5 hover:shadow-md transition-shadow group"
          >
            <div className="flex items-start gap-4">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white">
                <Gavel className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <h3 className="text-lg font-semibold">案件分析</h3>
                <p className="mt-1 text-sm text-slate-600">
                  输入案情, AI 给出参考案例 + 法律依据 + 诉讼策略
                </p>
              </div>
            </div>
          </Link>

          {/* ⚠ 2026-12-01: 原来这张卡片链向 /dashboard/legal/case-analysis?preset=loan,
              文案说「自由描述需求, AI 起草任意类型法律文书」——
              但 case-analysis 页**根本不读 preset 参数**(它只有「AI 案件分析」一个功能),
              点了进去得到的是案件分析, 不是起草。而且起草功能本身还没上线。
              现在指向真正承载该功能的占位页(标注「即将上线」), 兑现文案。 */}
          <Link
            href="/dashboard/legal/draft"
            className="card p-5 hover:shadow-md transition-shadow group"
          >
            <div className="flex items-start gap-4">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-amber-500 to-rose-500 text-white">
                <ScrollText className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <h3 className="text-lg font-semibold">文书起草</h3>
                <p className="mt-1 text-sm text-slate-600">
                  即将上线 · 上线后可自由描述需求, AI 起草任意类型法律文书 (合同 / 函件 / 协议)
                </p>
              </div>
            </div>
          </Link>

          <Link
            href="/dashboard/legal/documents"
            className="card p-5 hover:shadow-md transition-shadow group"
          >
            <div className="flex items-start gap-4">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-indigo-500 text-white">
                <FileText className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <h3 className="text-lg font-semibold">我的文书</h3>
                <p className="mt-1 text-sm text-slate-600">
                  历史生成的诉状 / 案件分析 / 文书, 可重新查看 / 下载
                </p>
              </div>
            </div>
          </Link>
        </div>
      </section>
    </div>
  );
}
