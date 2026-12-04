'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Upload, Loader2, Sparkles, FileText, AlertTriangle, ArrowRight } from 'lucide-react';
import type { TemplateField } from '@/lib/data/legal-templates';
import { Field } from './YaosuForm';

type TemplateBrief = {
  slug: string;
  name: string;
  category: string;
  subCategory: string;
  description: string;
};

type ExtractResult = {
  ok: boolean;
  fileMeta: { name: string; size: number; kind: string; textLength: number; truncated?: boolean };
  docType: string;
  templateReason: string;
  notes: string;
  confidence: number;
  recommendedTemplate: TemplateBrief | null;
  templates: TemplateBrief[];
  formData: Record<string, string>;
  extractedKeys: string[];
  dropped: { key: string; value: string; reason: string }[];
  missingRequired: string[];
  maskedFieldCount: number;
};

/** 交接给模板页的预填数据(存在 sessionStorage, 不进 URL —— 里面可能有身份证号) */
const PREFILL_KEY = 'yaosu-import-prefill';

export function YaosuImportForm({ formSchema }: { formSchema: TemplateField[] }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExtractResult | null>(null);
  const [templateSlug, setTemplateSlug] = useState('');
  const [formData, setFormData] = useState<Record<string, string>>({});

  const groups = useMemo(() => {
    const out: { name: string; fields: TemplateField[] }[] = [];
    const index = new Map<string, number>();
    for (const f of formSchema) {
      const g = f.group || '表单信息';
      if (!index.has(g)) {
        index.set(g, out.length);
        out.push({ name: g, fields: [] });
      }
      out[index.get(g)!].fields.push(f);
    }
    return out;
  }, [formSchema]);

  const handleFile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResult(null);
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setError('请先选择要导入的诉状文件');
      return;
    }
    setBusy(true);
    setFileName(file.name);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/legal/yaosu/import', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || data.error || `HTTP ${res.status}`);
      }
      setResult(data as ExtractResult);
      setFormData((data as ExtractResult).formData || {});
      setTemplateSlug((data as ExtractResult).recommendedTemplate?.slug || '');
    } catch (err: any) {
      setError(err?.message || '导入失败, 请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  const goFill = () => {
    if (!templateSlug) {
      setError('请先选择要用哪套模板');
      return;
    }
    try {
      sessionStorage.setItem(
        PREFILL_KEY,
        JSON.stringify({
          slug: templateSlug,
          formData,
          extractedKeys: Object.keys(formData),
        }),
      );
    } catch {
      // 隐私模式/存储被禁用: 降级成"不带预填", 客户手工填
      setError('浏览器不允许暂存, 请手动填写要素');
      return;
    }
    router.push(`/dashboard/legal/yaosu/${templateSlug}?import=1`);
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleFile} className="card p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-brand-50 text-brand-600">
            <Upload className="h-5 w-5" />
          </div>
          <div className="text-sm text-slate-600">
            <p className="font-medium text-slate-900">上传你已经写好的诉状</p>
            <p className="mt-1">
              支持 Word(.docx) / PDF / 文本 / 图片(自动 OCR), 单个文件不超过 5MB。
              <br />
              系统会把它拆成要素式诉状的各个要素(当事人、诉讼请求、事实与理由、证据清单…),
              <strong className="text-slate-800">并推荐最接近的模板</strong>;
              之后由你逐项核对, 再生成规范的要素式诉状。
            </p>
            <p className="mt-2 text-xs text-slate-500">
              上传的文件只用于本次解析, <strong>不会保存在平台</strong>;平台只保存你最终生成的那份文书。
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={fileRef}
            type="file"
            accept=".docx,.doc,.pdf,.txt,.md,image/*"
            className="text-sm"
          />
          <button type="submit" disabled={busy} className="btn-primary">
            {busy ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> 正在解析并抽取要素...
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" /> 解析并抽取要素
              </>
            )}
          </button>
          {fileName && <span className="text-xs text-slate-500">已选: {fileName}</span>}
        </div>

        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            {error}
          </div>
        )}
      </form>

      {result && (
        <div className="space-y-6">
          {/* 识别结果 */}
          <div className="card p-6 space-y-3">
            <div className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-brand-600" />
              <h2 className="text-base font-semibold text-slate-900">识别结果</h2>
            </div>
            <div className="grid grid-cols-1 gap-2 text-sm text-slate-600 md:grid-cols-2">
              <div>
                文书类型: <strong className="text-slate-900">{result.docType || '未识别'}</strong>
              </div>
              <div>
                识别置信度: <strong className="text-slate-900">{Math.round((result.confidence ?? 0) * 100)}%</strong>
              </div>
              <div className="md:col-span-2">
                解析文本: {result.fileMeta.textLength} 字
                {result.fileMeta.truncated ? '(过长已截断)' : ''}
                {result.maskedFieldCount > 0
                  ? ` · 已脱敏 ${result.maskedFieldCount} 处身份信息(第三方模型看不到)`
                  : ''}
              </div>
              {result.templateReason && (
                <div className="md:col-span-2">选模板理由: {result.templateReason}</div>
              )}
              {result.notes && (
                <div className="md:col-span-2 rounded-md bg-amber-50 p-3 text-xs text-amber-800">
                  AI 提醒(仅供参考, 不构成法律意见): {result.notes}
                </div>
              )}
            </div>
          </div>

          {/* 模板选择 */}
          <div className="card p-6 space-y-3">
            <h2 className="text-base font-semibold text-slate-900">1 · 选择要素式模板</h2>
            <p className="text-sm text-slate-600">
              系统已按文书类型推荐, 你可以改选。63 套模板的要素字段相同, 差别在文书类型与出稿提示词。
            </p>
            <select
              className="select"
              value={templateSlug}
              onChange={(e) => setTemplateSlug(e.target.value)}
            >
              <option value="">请选择模板</option>
              {result.templates.map((t) => (
                <option key={t.slug} value={t.slug}>
                  {t.name}（{t.subCategory}）
                </option>
              ))}
            </select>
          </div>

          {/* 要素回填 */}
          <div className="card p-6 space-y-4">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900">2 · 核对抽取出的要素</h2>
              <span className="text-xs text-slate-500">
                共抽到 {result.extractedKeys.length} 项
                {result.missingRequired.length > 0
                  ? ` · 必填还缺 ${result.missingRequired.length} 项`
                  : ' · 必填项已齐'}
              </span>
            </div>

            {result.missingRequired.length > 0 && (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                <div className="flex items-center gap-1.5 font-medium">
                  <AlertTriangle className="h-4 w-4" /> 以下必填项没能从原文中识别出来, 需要您自己补:
                </div>
                <div className="mt-1 text-xs">
                  {result.missingRequired
                    .map((k) => formSchema.find((f) => f.key === k)?.label || k)
                    .join('、')}
                </div>
              </div>
            )}

            {result.dropped.length > 0 && (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                有 {result.dropped.length} 项模型给的值我们没敢采用（值不在允许范围或字段不存在）,
                已留空由您填写。
              </div>
            )}

            {groups.map((group) => (
              <div key={group.name} className="space-y-4 border-t border-slate-100 pt-4">
                <h3 className="text-sm font-semibold text-slate-700">{group.name}</h3>
                {group.fields.map((field) => {
                  const filled = Boolean(String(formData[field.key] ?? '').trim());
                  const isAi = filled && result.extractedKeys.includes(field.key);
                  const missing = result.missingRequired.includes(field.key);
                  return (
                    <div key={field.key}>
                      {isAi && (
                        <span className="mb-1 inline-flex items-center gap-1 rounded bg-brand-50 px-1.5 py-0.5 text-[11px] text-brand-700">
                          <Sparkles className="h-3 w-3" /> AI 抽取, 请核对
                        </span>
                      )}
                      {missing && (
                        <span className="mb-1 inline-block rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700">
                          必填, 需您补充
                        </span>
                      )}
                      <Field
                        field={field}
                        value={formData[field.key] ?? ''}
                        onChange={(v) => setFormData((p) => ({ ...p, [field.key]: v }))}
                      />
                    </div>
                  );
                })}
              </div>
            ))}

            <div className="flex justify-end border-t border-slate-100 pt-4">
              <button type="button" onClick={goFill} className="btn-primary">
                去生成要素式诉状 <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
