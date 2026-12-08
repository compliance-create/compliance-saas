import Link from 'next/link';
import { Wrench, ArrowLeft, Clock, FileSpreadsheet, Calculator, Languages } from 'lucide-react';
import { getContactText } from '@/lib/site-config';

// =====================================================
// 「工作软件」候选工具页
// =====================================================
// 2026-11-14: 财务模型从这里独立出去了 —— 它现在是侧边栏的一级入口
// (/dashboard/finance), 不再是「工作软件」分组下的子项。
// 本页保留的是**还没做**的候选工具, 用来收需求反馈。
// =====================================================

const CANDIDATES = [
  {
    icon: Calculator,
    title: '社保公积金计算器',
    desc: '按城市 / 缴费基数 / 平均工资, 自动计算单位 + 个人应缴金额',
  },
  {
    icon: FileSpreadsheet,
    title: '工资条批量生成',
    desc: '上传员工花名册 + 工资数据, 自动生成可发放的工资条 (Excel/PDF)',
  },
  {
    icon: Languages,
    title: '合同条款翻译',
    desc: '中英双语合同条款对照, 律师常用表达模板',
  },
];

export default function ToolsHubPage() {
  return (
    <div className="p-6 md:p-8 space-y-6">
      <div>
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          返回概览
        </Link>
      </div>

      <div>
        <h1 className="text-2xl font-semibold">工作软件</h1>
        <p className="mt-1 text-sm text-slate-600">小微企业日常经营常用工具, 让合规更省事</p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {CANDIDATES.map((c) => (
          <div key={c.title} className="card p-5 opacity-75">
            <div className="flex items-start gap-3">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-slate-100 text-slate-500">
                <c.icon className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <h3 className="font-medium text-slate-700">{c.title}</h3>
                <p className="mt-1 text-xs text-slate-500">{c.desc}</p>
              </div>
            </div>
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] text-amber-700">
              <Clock className="h-3 w-3" />
              候选中
            </div>
          </div>
        ))}
      </div>

      <div className="card p-6 bg-slate-50 border-dashed">
        <div className="flex items-start gap-3">
          <div className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-white border border-slate-200">
            <Wrench className="h-5 w-5 text-slate-400" />
          </div>
          <div className="flex-1">
            <h3 className="font-medium">想要其他工具?</h3>
            <p className="mt-1 text-sm text-slate-500">
              {/* ⚠ 2026-12-08 第三十七版: 联系方式不再写死, 统一走 site-config */}
              告诉我们你最常遇到的工作场景, 我们会优先开发。请联系{getContactText().bothLabel}。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
