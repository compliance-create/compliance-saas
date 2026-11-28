'use client';
// =====================================================
// 劳动用工实务库 · 「问一句」组件 (2026-11-28)
//
// =====================================================
// 打到 POST /api/labour-guide/answer —— 回答依据是本站实务库的**展示层**内容,
// 带法条引用, 走登录 + 订阅 + 日配额三道门禁。
//
// ⚠ 为什么这个组件只依赖 react / next/link:
//   - 刻意不 import @/lib/*(不把服务端口径带进客户端包);
//   - 也不 import 埋点组件 —— 营销页的问答先把主链路跑通, 埋点以后再说。
//   - 全程不往 console 里写东西(前端调试噪音 + 可能带用户输入)。
//
// ⚠ 错误分支按 HTTP 状态码分流(401/402/403/400/422/429/5xx),
//   其中 503「内容边界校验未执行」是内部技术细节 —— **不暴露给用户**, 只给通用文案。
// =====================================================
import { useId, useState, type FormEvent } from 'react';
import Link from 'next/link';

type Props = {
  /** 指定章节(可选): 章节页带上本章 id, 回答更聚焦 */
  chapterId?: string;
  /** 组件标题(默认「问一句」) */
  title?: string;
  /** 标题下方的说明文字 */
  hint?: string;
};

/** 接口 200 的响应体 */
type AnswerResult = {
  answer: string;
  sourceIds: string[];
  legalBasis: string[];
  /** 本次依据材料里**没有**对应卡片的法条引用(不阻断, 但要标出来) */
  legalBasisUnverified?: string[];
  chapterIds: string[];
  relatedToolIds: string[];
  relatedChartIds: string[];
  disclaimer: string;
  quota: { remaining: number; limit: number };
};

/** 统一的界面错误 */
type UiError = {
  /** 主提示(面向用户的一句话) */
  message: string;
  /** 补充说明(一般是后端 message) */
  detail?: string;
  /** 校验明细(可展开) */
  problems?: string[];
  /** 引导动作(登录 / 套餐) */
  action?: { href: string; label: string };
};

// ---------- 纯函数: 把后端响应体收敛成各种小工具 ----------

function asString(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === 'string');
}

/** zod 的 flatten() 结构: { formErrors: string[], fieldErrors: { [k]: string[] } } */
function zodDetail(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const err = (body as { error?: unknown }).error;
  if (!err || typeof err !== 'object') return undefined;

  const { formErrors, fieldErrors } = err as {
    formErrors?: unknown;
    fieldErrors?: unknown;
  };

  const msgs: string[] = [];
  if (Array.isArray(formErrors)) msgs.push(...formErrors.map(String));
  if (fieldErrors && typeof fieldErrors === 'object') {
    for (const v of Object.values(fieldErrors as Record<string, unknown>)) {
      if (Array.isArray(v)) msgs.push(...v.map(String));
    }
  }
  return msgs.length > 0 ? msgs.join('；') : undefined;
}

/** 按状态码把错误翻译成界面文案 */
function describeError(status: number, body: unknown, loginHref: string): UiError {
  const b = (body && typeof body === 'object' ? body : {}) as {
    error?: unknown;
    message?: unknown;
    problems?: unknown;
  };
  const code = asString(b.error);
  const message = asString(b.message);

  // ① 未登录
  if (status === 401 || code === 'unauthorized') {
    return {
      message: '登录后即可提问',
      action: { href: loginHref, label: '去登录' },
    };
  }

  // ② 没有有效订阅
  if (status === 402 || status === 403 || code === 'subscription_required') {
    return {
      message: '需要有效订阅才能使用 AI 问答',
      detail: message,
      action: { href: '/pricing', label: '查看套餐' },
    };
  }

  // ③ 限流 / 当日配额用完
  if (status === 429) {
    return {
      message: '请求太频繁，或今日提问次数已用完',
      detail: message,
    };
  }

  // ④ 参数不合法(问题长度等)
  if (status === 400) {
    return {
      message: '问题写得太短或太长（4~500 字）',
      detail: zodDetail(body),
    };
  }

  // ⑤ 输出未通过内容校验
  if (status === 422) {
    return {
      message: message ?? 'AI 回答未通过内容校验，请换个问法再试',
      detail: message,
      problems: asStringArray(b.problems),
    };
  }

  // ⑥ 500 / 503 / 其它 —— 统一通用文案, 不把内部细节抖给用户
  return {
    message: '服务暂时不可用，请稍后再试',
  };
}

// ---------- 组件 ----------

export function AskLabourGuide({ chapterId, title = '问一句', hint }: Props) {
  const rawId = useId();
  const fieldId = `ask-labour-guide-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [error, setError] = useState<UiError | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    const q = question.trim();
    if (q.length < 4) {
      setError({ message: '问题写得太短了，至少 4 个字' });
      return;
    }
    if (q.length > 500) {
      setError({ message: '问题写得太长了，最多 500 字' });
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/labour-guide/answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, chapterId }),
      });

      const data: unknown = await res.json().catch(() => null);

      if (!res.ok) {
        const loginHref = `/login?callbackUrl=${encodeURIComponent(
          typeof window !== 'undefined' ? window.location.pathname : '/labour-guide',
        )}`;
        setError(describeError(res.status, data, loginHref));
        return;
      }

      const r = data as Partial<AnswerResult> | null;
      setResult({
        answer: typeof r?.answer === 'string' ? r.answer : '',
        sourceIds: asStringArray(r?.sourceIds),
        legalBasis: asStringArray(r?.legalBasis),
        legalBasisUnverified: asStringArray(r?.legalBasisUnverified),
        chapterIds: asStringArray(r?.chapterIds),
        relatedToolIds: asStringArray(r?.relatedToolIds),
        relatedChartIds: asStringArray(r?.relatedChartIds),
        disclaimer: typeof r?.disclaimer === 'string' ? r.disclaimer : '',
        quota: {
          remaining:
            typeof r?.quota?.remaining === 'number' ? r.quota.remaining : 0,
          limit: typeof r?.quota?.limit === 'number' ? r.quota.limit : 0,
        },
      });
      // 清空输入, 方便接着问下一个
      setQuestion('');
    } catch {
      setError({ message: '网络异常，请稍后再试' });
    } finally {
      setLoading(false);
    }
  }

  function resetAll() {
    setResult(null);
    setError(null);
    setQuestion('');
  }

  return (
    <div className="card p-6 sm:p-8">
      <div className="flex flex-wrap items-center gap-2">
        <span className="badge-gold">AI 问答</span>
        <h3 className="text-xl font-semibold text-ink-800">{title}</h3>
      </div>
      {hint && <p className="mt-3 text-sm leading-relaxed text-slate-600">{hint}</p>}

      <form onSubmit={onSubmit} className="mt-6" noValidate>
        <label htmlFor={fieldId} className="label">
          你的问题
        </label>
        <textarea
          id={fieldId}
          name="question"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          rows={4}
          maxLength={500}
          disabled={loading}
          placeholder="例如：员工入职时还没办完离职手续，可以直接签劳动合同吗？"
          className="input resize-y"
        />
        <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
          <span>4~500 字</span>
          <span>{question.trim().length}/500</span>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? '思考中…' : '提交问题'}
          </button>
          {(result || error) && !loading && (
            <button type="button" className="btn-secondary" onClick={resetAll}>
              再问一句
            </button>
          )}
        </div>
      </form>

      {/* 错误区 */}
      {error && (
        <div
          role="alert"
          className="mt-6 rounded-md border-l-4 border-risk-high bg-red-50/40 px-4 py-3"
        >
          <p className="text-sm font-medium text-risk-high">{error.message}</p>
          {error.detail && error.detail !== error.message && (
            <p className="mt-1 text-sm leading-relaxed text-ink-700">{error.detail}</p>
          )}
          {error.problems && error.problems.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-xs text-slate-600">查看校验明细</summary>
              <ul className="mt-2 space-y-1 text-xs leading-relaxed text-slate-600">
                {error.problems.map((p, i) => (
                  <li key={i}>· {p}</li>
                ))}
              </ul>
            </details>
          )}
          {error.action && (
            <Link
              href={error.action.href}
              className="mt-3 inline-block text-sm font-medium text-brand-600 hover:text-brand-700"
            >
              {error.action.label} →
            </Link>
          )}
        </div>
      )}

      {/* 结果区 */}
      <div
        aria-live="polite"
        aria-busy={loading}
        className="mt-6"
      >
        {loading && (
          <div className="rounded-md bg-paper-100 px-4 py-3 text-sm text-slate-600">
            正在结合本站实务库整理答案，请稍候…
          </div>
        )}

        {!loading && result && (
          <div className="card border-brand-200 bg-brand-50/30 p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-base font-semibold text-ink-800">回答</h4>
              <span className="badge badge-low">今日剩余 {result.quota.remaining} 次</span>
            </div>

            <div className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-ink-800">
              {result.answer}
            </div>

            {result.legalBasis.length > 0 && (
              <div className="mt-5">
                <p className="text-xs font-medium text-slate-500">法律依据</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {result.legalBasis.map((lb, i) => {
                    // ⚠ 本站依据材料里没有的引用 -> 降级成"无依据"样式, 不冒充可回查的 chip
                    const unverified = (result.legalBasisUnverified || []).includes(lb);
                    return (
                      <span
                        key={`${lb}-${i}`}
                        className={
                          unverified
                            ? 'rounded border border-dashed border-slate-300 px-2 py-0.5 text-xs text-slate-500'
                            : 'badge badge-low'
                        }
                        title={unverified ? '本站暂无该条依据卡片，请自行核对现行有效条文' : undefined}
                      >
                        {lb}
                      </span>
                    );
                  })}
                </div>
                {(result.legalBasisUnverified || []).length > 0 && (
                  <p className="mt-2 text-xs text-slate-500">
                    虚线框的引用本站暂无依据卡片，请自行核对现行有效条文。
                  </p>
                )}
              </div>
            )}

            {result.sourceIds.length > 0 && (
              <div className="mt-5">
                <p className="text-xs font-medium text-slate-500">依据条目</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {result.sourceIds.map((sid) => (
                    <code
                      key={sid}
                      className="rounded bg-slate-50 px-1.5 py-0.5 font-mono text-xs text-ink-700"
                    >
                      {sid}
                    </code>
                  ))}
                </div>
              </div>
            )}

            {result.disclaimer && (
              <p className="mt-5 border-t border-ink-200/60 pt-3 text-xs leading-relaxed text-slate-500">
                {result.disclaimer}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default AskLabourGuide;
