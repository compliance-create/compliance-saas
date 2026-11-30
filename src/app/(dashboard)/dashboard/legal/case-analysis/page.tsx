import Link from 'next/link';
import { Lock, Sparkles } from 'lucide-react';
import { requireUser, hasAiCaseAnalysisAccess } from '@/lib/auth-helpers';
import { CaseAnalysisClient } from '@/components/modules/CaseAnalysisClient';

// 服务端权限门: AI 案件分析仅专业年包 (ANNUAL_5000) 可用
// 真正的边界在 /api/legal/case-analysis, 这里只是提前挡住 UI, 避免用户白填一遍表单
export default async function CaseAnalysisPage() {
  const user = await requireUser();
  const allowed = await hasAiCaseAnalysisAccess(user.id);

  if (!allowed) {
    return (
      <div className="p-6 md:p-8">
        <div className="card p-8 max-w-2xl mx-auto text-center">
          <div className="flex items-center justify-center gap-2 text-brand-600">
            <Lock className="h-5 w-5" />
            <span className="text-sm font-medium">专业年包专属功能</span>
          </div>
          <h1 className="mt-4 text-2xl font-semibold">AI 案件分析</h1>
          <p className="mt-2 text-sm text-slate-600">
            输入案情, 自动检索类案 + 匹配法律依据 + 给出诉讼策略与风险提示。
          </p>
          <p className="mt-4 text-sm text-slate-500">
            该功能包含在<strong className="text-slate-700">专业年包（¥5,000/年）</strong>中,
            当前套餐暂未包含。
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <Link href="/dashboard/billing" className="btn-primary inline-flex items-center gap-1">
              <Sparkles className="h-4 w-4" />
              升级专业年包
            </Link>
            <Link href="/pricing" className="btn-secondary">
              查看档位差异
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <CaseAnalysisClient />;
}
