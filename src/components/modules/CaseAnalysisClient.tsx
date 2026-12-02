'use client';

import { useState } from 'react';
import { Sparkles, Loader2, BookOpen, Gavel, AlertTriangle, Lightbulb, FileText } from 'lucide-react';
import type { CaseAnalysisResult } from '@/lib/legal-engine';

const CASE_TYPES = [
  '离婚纠纷', '民间借贷', '买卖合同', '劳动争议', '交通事故', '物业服务', '建设工程',
  '金融借款', '房屋买卖', '房屋租赁', '保证合同', '租赁合同', '侵权责任',
  '行政复议', '政府信息公开', '强制执行', '不予执行',
];

export function CaseAnalysisClient() {
  const [caseDescription, setCaseDescription] = useState('');
  const [caseType, setCaseType] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<CaseAnalysisResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResult(null);
    setSubmitting(true);

    try {
      const res = await fetch('/api/legal/case-analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          caseDescription,
          caseType: caseType || undefined,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || data.error || `HTTP ${res.status}`);
      }

      const data = await res.json();
      setResult(data.analysis.result);
    } catch (e: any) {
      setError(e.message || '分析失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-5xl mx-auto">
      <div>
        <h1 className="text-2xl font-semibold">案件分析</h1>
        <p className="mt-1 text-sm text-slate-600">
          输入案情, AI 给出参考案例 + 法律依据 + 诉讼策略
        </p>
      </div>

      <form onSubmit={handleSubmit} className="card p-6 space-y-4">
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">
            案由 (可选)
          </label>
          <select
            className="select"
            value={caseType}
            onChange={(e) => setCaseType(e.target.value)}
          >
            <option value="">自动识别</option>
            {CASE_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">
            案情描述 <span className="text-red-500">*</span>
          </label>
          <textarea
            className="input min-h-[200px]"
            placeholder="详细描述案件情况, 例如: 2024 年 5 月, 我与被告签订《房屋租赁合同》, 租期 1 年, 月租金 5000 元。被告入住后, 自 2024 年 8 月起开始拖欠租金, 经多次催讨, 被告以房屋漏水为由拒不支付。请问: 我能否解除合同? 如何主张违约金?"
            value={caseDescription}
            onChange={(e) => setCaseDescription(e.target.value)}
            required
            minLength={20}
            maxLength={5000}
          />
          <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
            <span>建议 200-1000 字, 包含关键事实 (时间/人物/金额/违约情况)</span>
            <span>{caseDescription.length} / 5000</span>
          </div>
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 rounded-md p-3 text-sm text-red-800">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end">
          <button type="submit" disabled={submitting || caseDescription.length < 20} className="btn-primary">
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> AI 分析中...
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" /> 开始 AI 分析
              </>
            )}
          </button>
        </div>
      </form>

      {result && (
        <div className="space-y-4">
          <ResultOverview result={result} />
          <ResultSimilarCases cases={result.similarCases} />
          <ResultLegalBasis items={result.legalBasis} checks={result.citationChecks} />
          <ResultStrategy strategy={result.strategy} />
          <p className="text-xs text-slate-400 text-center pt-2">
            本分析基于大模型知识生成, 参考案例为 AI 示意案例(非真实判例), 法条引用已对照条文基准表核验。
            结果仅供参考, 重大事项请咨询持证律师。
          </p>
        </div>
      )}
    </div>
  );
}

function ResultOverview({ result }: { result: CaseAnalysisResult }) {
  return (
    <div className="card p-6 bg-gradient-to-br from-violet-50 to-fuchsia-50">
      <div className="flex items-start gap-3">
        <div className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white">
          <FileText className="h-5 w-5" />
        </div>
        <div className="flex-1">
          <div className="text-xs font-medium text-violet-700 tracking-widest">OVERVIEW</div>
          <h2 className="text-lg font-semibold text-slate-900 mt-1">
            案件摘要 · {result.disputeType}
          </h2>
          <p className="mt-3 text-sm text-slate-700 leading-relaxed">{result.overview}</p>
        </div>
      </div>
    </div>
  );
}

function ResultSimilarCases({ cases }: { cases: CaseAnalysisResult['similarCases'] }) {
  if (cases.length === 0) {
    return (
      <div className="card p-6">
        <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
          <BookOpen className="h-5 w-5 text-slate-500" /> 参考案例
        </h3>
        <p className="mt-2 text-sm text-slate-500">暂无参考案例</p>
      </div>
    );
  }
  return (
    <div className="card p-6">
      <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
        <BookOpen className="h-5 w-5 text-blue-500" /> 参考案例 ({cases.length})
      </h3>
      {/* 2026-11-08: 平台没有判例库, 这些案例是 AI 依训练数据生成的**示意案例**,
          不是真实判例。原来标题写「类似判例」容易被当成检索结果, 必须写清楚。 */}
      <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
        <span>
          以下案例由 AI 依据训练数据生成, 属<strong>示意性参考案例, 并非真实判例</strong>,
          案号与法院名称均已脱敏。实际类案请以
          <a
            href="https://wenshu.court.gov.cn"
            target="_blank"
            rel="noreferrer"
            className="underline mx-0.5"
          >
            中国裁判文书网
          </a>
          的检索结果为准。
        </span>
      </div>
      <div className="mt-4 space-y-3">
        {cases.map((c, i) => (
          <div key={i} className="border-l-4 border-blue-200 pl-4 py-2">
            <div className="text-sm font-semibold text-slate-900">
              参考案例 · {c.name}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {c.court} · {c.year} {c.docNumber && `· ${c.docNumber}`}
            </div>
            <p className="mt-2 text-sm text-slate-700">{c.summary}</p>
            <p className="mt-1 text-sm text-slate-600 italic">【裁判要旨】{c.reasoning}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function ResultLegalBasis({
  items,
  checks,
}: {
  items: CaseAnalysisResult['legalBasis'];
  checks?: CaseAnalysisResult['citationChecks'];
}) {
  if (items.length === 0) return null;
  const tagMap = { law: '法律', 'judicial_interpret': '司法解释', regulation: '行政法规', other: '其他' };

  // 条号核验徽标: verified=已核验 / mismatch=条号与内容不符 / in_library=已收录 / unverified=待核对
  const badgeFor = (i: number) => {
    const c = checks?.[i];
    if (!c) return null;
    if (c.status === 'verified') {
      return (
        <span className="text-xs px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 border border-emerald-300">
          条号已核验
        </span>
      );
    }
    if (c.status === 'mismatch') {
      return (
        <span className="text-xs px-1.5 py-0.5 rounded bg-red-100 text-red-700 border border-red-300">
          ⚠ {c.message}
        </span>
      );
    }
    if (c.status === 'in_library') {
      return (
        <span className="text-xs px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
          平台法条库已收录
        </span>
      );
    }
    return (
      <span className="text-xs px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300">
        ⚠ {c.message}
      </span>
    );
  };

  return (
    <div className="card p-6">
      <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
        <Gavel className="h-5 w-5 text-violet-500" /> 法律依据 ({items.length})
      </h3>
      <div className="mt-4 space-y-2">
        {items.map((b, i) => {
          const badge = badgeFor(i);
          return (
            <div key={i} className="rounded-md border border-slate-200 p-3 bg-slate-50">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-semibold text-slate-900">
                  {b.name} {b.article}
                </span>
                <span className="text-xs text-slate-500 px-1.5 py-0.5 bg-slate-200 rounded">
                  {tagMap[b.type] || b.type}
                </span>
                {badge}
              </div>
              <p className="mt-1 text-sm text-slate-700">{b.content}</p>
            </div>
          );
        })}
      </div>
      {checks && checks.some((c) => c.status === 'mismatch' || c.status === 'unverified') && (
        <p className="mt-3 text-xs text-slate-500">
          带 ⚠ 的条号未能自动核验或与内容不一致, 请对照现行法律文本人工确认后再使用。
        </p>
      )}
    </div>
  );
}

function ResultStrategy({ strategy }: { strategy: CaseAnalysisResult['strategy'] }) {
  const chanceColor: Record<string, string> = {
    high: 'bg-emerald-100 text-emerald-700 border-emerald-300',
    medium: 'bg-amber-100 text-amber-700 border-amber-300',
    low: 'bg-red-100 text-red-700 border-red-300',
    uncertain: 'bg-slate-100 text-slate-700 border-slate-300',
  };
  const chanceText: Record<string, string> = {
    high: '胜诉可能性较高',
    medium: '胜诉可能性中等',
    low: '胜诉可能性较低',
    uncertain: '视证据情况',
  };
  return (
    <div className="card p-6">
      <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
        <Lightbulb className="h-5 w-5 text-amber-500" /> 诉讼策略
      </h3>

      <div
        className={`mt-4 inline-block px-3 py-1.5 rounded-md border text-sm font-semibold ${
          chanceColor[strategy.winningChance]
        }`}
      >
        {chanceText[strategy.winningChance]} · {strategy.winningChanceText}
      </div>

      {strategy.keyEvidence.length > 0 && (
        <div className="mt-5">
          <h4 className="text-sm font-semibold text-slate-700 mb-2">关键证据</h4>
          <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700">
            {strategy.keyEvidence.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      {strategy.warnings.length > 0 && (
        <div className="mt-5">
          <h4 className="text-sm font-semibold text-red-700 flex items-center gap-1 mb-2">
            <AlertTriangle className="h-4 w-4" /> 风险提示
          </h4>
          <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700">
            {strategy.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {strategy.suggestions.length > 0 && (
        <div className="mt-5">
          <h4 className="text-sm font-semibold text-emerald-700 mb-2">行动建议</h4>
          <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700">
            {strategy.suggestions.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
