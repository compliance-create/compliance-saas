import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { requireUser, hasModuleAccess } from '@/lib/auth-helpers';
import { notFound, redirect } from 'next/navigation';
import { YaosuForm } from '@/components/legal/YaosuForm';
import { decodeRouteParam } from '@/lib/route-param';
import type { TemplateField } from '@/lib/data/legal-templates';

export default async function YaosuTemplatePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug: rawSlug } = await params;
  // ⚠⚠ 必须解一次: Next 14 交给**页面**的动态段是被 encodeURIComponent 再编码过的
  //   (「civil-0-买卖合同纠纷」会变成「civil-0-%E4%B9%B0…」), 不解就永远查不到模板 → 404。
  //   详见 src/lib/route-param.ts 里的坑说明。
  const slug = decodeRouteParam(rawSlug);
  const user = await requireUser();
  const access = await hasModuleAccess(user.id, 'legal');
  if (!access) redirect('/dashboard/billing');

  const template = await prisma.legalTemplate.findUnique({ where: { slug } });
  if (!template) {
    // ⚠ 留一行日志: 万一以后又 404, 不用再从头查一遍参数到底长什么样
    console.warn(
      `[yaosu] 模板没查到 raw=${JSON.stringify(rawSlug)} decoded=${JSON.stringify(slug)}`,
    );
    notFound();
  }

  const formSchema: TemplateField[] = safeJson(template.formSchema, []);
  if (formSchema.length === 0) {
    return (
      <div className="p-6 md:p-8">
        <div className="card p-6 text-slate-500">该模板配置错误, 请联系管理员</div>
      </div>
    );
  }

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-3xl mx-auto">
      <div>
        <Link
          href={`/dashboard/legal/yaosu?category=${template.category}`}
          className="text-sm text-slate-500 hover:text-slate-700 inline-flex items-center gap-1"
        >
          <ArrowLeft className="h-4 w-4" /> 返回 {template.subCategory} 模板列表
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">{template.name}</h1>
        <p className="mt-1 text-sm text-slate-600">{template.description}</p>
      </div>

      <YaosuForm
        templateSlug={template.slug}
        templateName={template.name}
        formSchema={formSchema}
      />
    </div>
  );
}

function safeJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
