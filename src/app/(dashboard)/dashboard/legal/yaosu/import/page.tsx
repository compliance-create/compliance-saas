import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { redirect } from 'next/navigation';
import { requireUser, hasModuleAccess } from '@/lib/auth-helpers';
import { COMMON_FORM_SCHEMA } from '@/lib/data/legal-templates';
import { YaosuImportForm } from '@/components/legal/YaosuImportForm';

// ⚠ 2026-12-04(第二十七版): 「上传已有诉状 → 自动填写要素」
//   页面只做三件事: 鉴权、渲染上传组件、给一句免责提示。
//   ⚠ COMMON_FORM_SCHEMA 从服务端传给客户端组件 ——
//     legal-templates.ts 里还有 63 套模板的 promptTemplate(很大),
//     在客户端组件里 import 整个模块会把那些提示词全打进浏览器包。
export default async function YaosuImportPage() {
  const user = await requireUser();
  const access = await hasModuleAccess(user.id, 'legal');
  if (!access) redirect('/dashboard/billing');

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-3xl mx-auto">
      <div>
        <Link
          href="/dashboard/legal"
          className="text-sm text-slate-500 hover:text-slate-700 inline-flex items-center gap-1"
        >
          <ArrowLeft className="h-4 w-4" /> 返回文书中心
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">上传已有诉状 · 自动填写要素</h1>
        <p className="mt-1 text-sm text-slate-600">
          把你已经写好的起诉状/答辩状交给我们, 自动拆成要素式模板的各个要素, 核对后即可生成规范文书。
        </p>
      </div>

      <YaosuImportForm formSchema={COMMON_FORM_SCHEMA} />

      <p className="text-xs text-slate-400">
        提示: 自动抽取只做「把你原文里的信息搬到表单上」, 不会替你增加任何事实或法律主张。
        诉讼请求的金额、管辖法院、身份证号等关键要素, 请务必对照原件核对后再生成。
      </p>
    </div>
  );
}
