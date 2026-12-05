'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Sparkles, Loader2, Info } from 'lucide-react';
import type { TemplateField } from '@/lib/data/legal-templates';

type Props = {
  templateSlug: string;
  templateName: string;
  formSchema: TemplateField[];
};

/**
 * ⚠ 2026-12-04(第二十七版): 「上传已有诉状」导入的预填数据。
 *   存在 **sessionStorage** 而不是 URL query ——
 *   要素里可能有身份证号、手机号, 放 URL 里会被浏览器历史、Referer、日志一起带走。
 */
const PREFILL_KEY = 'yaosu-import-prefill';

export function YaosuForm({ templateSlug, templateName, formSchema }: Props) {
  const router = useRouter();
  const [formData, setFormData] = useState<Record<string, any>>({});
  const [aiKeys, setAiKeys] = useState<string[]>([]);
  const [imported, setImported] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 导入的预填: 只在 slug 对得上时才用(客户可能改了模板)
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(PREFILL_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        slug?: string;
        formData?: Record<string, string>;
        extractedKeys?: string[];
      };
      if (!parsed || parsed.slug !== templateSlug) return;
      if (parsed.formData && typeof parsed.formData === 'object') {
        setFormData(parsed.formData);
        setAiKeys(Array.isArray(parsed.extractedKeys) ? parsed.extractedKeys : []);
        setImported(true);
      }
      // 用过即清: 避免下次进这个模板页又冒出上一次的旧数据
      sessionStorage.removeItem(PREFILL_KEY);
    } catch {
      /* 预填读不出来就算了, 让客户手工填 */
    }
  }, [templateSlug]);

  // 按 group 分组
  const groups: { name: string; fields: TemplateField[] }[] = [];
  const groupMap: Record<string, number> = {};
  for (const f of formSchema) {
    const g = f.group || '表单信息';
    if (!(g in groupMap)) {
      groupMap[g] = groups.length;
      groups.push({ name: g, fields: [] });
    }
    groups[groupMap[g]].fields.push(f);
  }

  const handleChange = (key: string, value: any) => {
    setFormData((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      // ⚠ 2026-12-05(第二十九版): 走**标准格式出稿**接口 ——
      //   按最高人民法院《要素式诉状》标准范例排版, 产出 Word + PDF。
      //   (旧接口 /api/legal/generate 出的是散文式文书, 版式不是要素式。)
      const res = await fetch('/api/legal/yaosu/standard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateSlug, formData }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || data.error || `HTTP ${res.status}`);
      }

      const data = await res.json();
      // 跳转到我的文书详情页
      router.push(`/dashboard/legal/documents/${data.document.id}`);
    } catch (e: any) {
      setError(e.message || '生成失败');
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {imported && (
        <div className="card border-brand-200 bg-brand-50 p-4 text-sm text-brand-900">
          <div className="flex items-start gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-medium">下面的要素是从你上传的诉状里自动抽取的, 请逐项核对后再生成。</p>
              <p className="mt-1 text-xs">
                标了「AI 抽取」的字段是机器从原文里读出来的, 金额、日期、身份证号这类务必对照原件确认;
                抽取不到的空项需要您自己补。
              </p>
            </div>
          </div>
        </div>
      )}
      {groups.map((group) => (
        <div key={group.name} className="card p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 border-b border-slate-100 pb-2">
            {group.name}
          </h2>
          {group.fields.map((field) => (
            <div key={field.key}>
              {aiKeys.includes(field.key) && (
                <span className="mb-1 inline-flex items-center gap-1 rounded bg-brand-50 px-1.5 py-0.5 text-[11px] text-brand-700">
                  <Sparkles className="h-3 w-3" /> AI 抽取, 请核对
                </span>
              )}
              <Field
                field={field}
                value={formData[field.key] ?? ''}
                onChange={(v) => handleChange(field.key, v)}
              />
            </div>
          ))}
        </div>
      ))}

      {error && (
        <div className="card p-4 bg-red-50 border-red-200 text-sm text-red-800">{error}</div>
      )}

      <div className="card p-4 bg-gradient-to-br from-violet-50 to-fuchsia-50 flex items-center gap-4">
        <Sparkles className="h-5 w-5 text-violet-600" />
        <div className="flex-1 text-sm text-slate-700">
          填写完整后点击「生成要素式诉状」, 系统将按
          <strong>最高人民法院《要素式诉状》标准范例</strong>的版式出稿, 成稿可下载
          <strong>Word</strong> 与 <strong>PDF</strong>。生成过程不调用大模型, 不会改动你填的任何数字。
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="btn-primary"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" /> 生成中...
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" /> 生成要素式诉状
            </>
          )}
        </button>
      </div>
    </form>
  );
}

/**
 * 单个要素字段。
 * ⚠ 2026-12-04: 改为**具名导出** —— 「上传已有诉状」的抽取结果页要复用同一套渲染,
 *   两处各写一份控件就会分叉(改了一处另一处没改)。
 */
export function Field({
  field,
  value,
  onChange,
}: {
  field: TemplateField;
  value: any;
  onChange: (v: any) => void;
}) {
  if (field.type === 'textarea') {
    return (
      <div>
        <label className="block text-sm font-medium text-slate-700 mb-1">
          {field.label} {field.required && <span className="text-red-500">*</span>}
        </label>
        <textarea
          className="input min-h-[80px]"
          placeholder={field.placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required={field.required}
        />
        {field.hint && <p className="mt-1 text-xs text-slate-500">{field.hint}</p>}
      </div>
    );
  }

  if (field.type === 'select' || field.type === 'radio') {
    return (
      <div>
        <label className="block text-sm font-medium text-slate-700 mb-1">
          {field.label} {field.required && <span className="text-red-500">*</span>}
        </label>
        <div className="flex flex-wrap gap-2">
          {(field.options || []).map((opt) => (
            <label
              key={opt.value}
              className={`flex items-center gap-2 px-3 py-1.5 border rounded-md cursor-pointer text-sm ${
                value === opt.value
                  ? 'border-brand-500 bg-brand-50 text-brand-700'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <input
                type="radio"
                className="hidden"
                checked={value === opt.value}
                onChange={() => onChange(opt.value)}
                required={field.required}
              />
              {opt.label}
            </label>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div>
      <label className="block text-sm font-medium text-slate-700 mb-1">
        {field.label} {field.required && <span className="text-red-500">*</span>}
      </label>
      <input
        type={field.type === 'money' || field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
        className="input"
        placeholder={field.placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={field.required}
      />
      {field.hint && <p className="mt-1 text-xs text-slate-500">{field.hint}</p>}
    </div>
  );
}
