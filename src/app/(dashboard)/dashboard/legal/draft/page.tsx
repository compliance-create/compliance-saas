import Link from 'next/link';
import { PenTool, ArrowLeft, Clock } from 'lucide-react';

export default function LegalDraftPage() {
  return (
    <div className="p-6 md:p-8 space-y-6">
      <div>
        <Link
          href="/dashboard/legal"
          className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          返回法律文书
        </Link>
      </div>

      <div className="card p-8 text-center">
        <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-500">
          <PenTool className="h-7 w-7" />
        </div>
        <h1 className="mt-4 text-xl font-semibold">文书起草</h1>
        <p className="mt-2 text-sm text-slate-500 max-w-md mx-auto">
          基于要素式诉状引擎, 用户填写要素 → AI 自动生成各类法律文书初稿 (起诉状 / 答辩状 / 上诉状 / 申请书 / 合同等)
        </p>
        <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs text-amber-700">
          <Clock className="h-3 w-3" />
          即将上线
        </div>
      </div>
    </div>
  );
}