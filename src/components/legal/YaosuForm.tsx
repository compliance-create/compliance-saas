'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Sparkles, Loader2 } from 'lucide-react';
import type { TemplateField } from '@/lib/data/legal-templates';

type Props = {
  templateSlug: string;
  templateName: string;
  formSchema: TemplateField[];
};

export function YaosuForm({ templateSlug, templateName, formSchema }: Props) {
  const router = useRouter();
  const [formData, setFormData] = useState<Record<string, any>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      const res = await fetch('/api/legal/generate', {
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
      {groups.map((group) => (
        <div key={group.name} className="card p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 border-b border-slate-100 pb-2">
            {group.name}
          </h2>
          {group.fields.map((field) => (
            <Field
              key={field.key}
              field={field}
              value={formData[field.key] ?? ''}
              onChange={(v) => handleChange(field.key, v)}
            />
          ))}
        </div>
      ))}

      {error && (
        <div className="card p-4 bg-red-50 border-red-200 text-sm text-red-800">{error}</div>
      )}

      <div className="card p-4 bg-gradient-to-br from-violet-50 to-fuchsia-50 flex items-center gap-4">
        <Sparkles className="h-5 w-5 text-violet-600" />
        <div className="flex-1 text-sm text-slate-700">
          填写完整后点击"AI 生成法律文书", 系统将自动生成 <strong>{templateName}</strong>, 预计 30-60 秒。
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
              <Sparkles className="h-4 w-4" /> AI 生成法律文书
            </>
          )}
        </button>
      </div>
    </form>
  );
}

function Field({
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
