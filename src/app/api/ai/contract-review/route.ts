// POST /api/ai/contract-review
// 合同 AI 审阅: 用户粘贴合同文本, LLM 抽取结构化风险 + 给出建议
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { chat, LLMUnavailableError } from '@/lib/llm';
import { contractReviewPrompt } from '@/lib/contract-review-prompt';
import { checkInputAgainstContract } from '@/lib/contract-review-input';
import { requireUser, checkPaidAccess } from '@/lib/auth-helpers';
import { consumeAiQuota } from '@/lib/ai-quota';
import { trackEvent } from '@/lib/track-server';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';

const schema = z.object({
  contractName: z.string().max(200).optional(),
  counterparty: z.string().max(200).optional(),
  amountCents: z.number().int().nonnegative().optional(),
  contractText: z.string().min(50).max(20000),
});

type ReviewJson = {
  summary: {
    counterpartyType: string;
    contractType: string;
    keyTerms: string;
    overallRating: 'RED' | 'YELLOW' | 'GREEN';
    /** 从合同原文摘录的双方名称 */
    partiesInContract?: string | null;
    /** 从合同原文摘录的金额表述 */
    amountInContract?: string | null;
    /** 用户填写值与合同原文的差异 */
    inputMismatch?: string | null;
  };
  risks: Array<{
    category: string;
    title: string;
    severity: 'HIGH' | 'MID' | 'LOW';
    /** MODIFY | ADD | DELETE —— 缺省时由 classifyAction 推断 */
    action?: 'MODIFY' | 'ADD' | 'DELETE';
    description: string;
    /** 合同原文逐字摘录; 新增条款填 '[新增]' */
    originalText?: string;
    /** 改后条款全文; 删除时为空 */
    revisedText?: string;
    suggestion: string;
    legalBasis?: string;
  }>;
  missedClauses: string[];
  bottomLine: string;
};

function safeParseReviewJson(raw: string): ReviewJson | null {
  // 尝试直接 parse
  try {
    return JSON.parse(raw) as ReviewJson;
  } catch {
    // 尝试从 markdown 代码块里提取
    const m = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    if (m) {
      try {
        return JSON.parse(m[1]) as ReviewJson;
      } catch {
        // ignore
      }
    }
    // 尝试找第一个 { 到最后一个 }
    const first = raw.indexOf('{');
    const last = raw.lastIndexOf('}');
    if (first >= 0 && last > first) {
      try {
        return JSON.parse(raw.slice(first, last + 1)) as ReviewJson;
      } catch {
        // ignore
      }
    }
    return null;
  }
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(req, 'ai', user.id, API_AI_WRITE_RULE);
  if (limited) return limited;
  // 权限门 (2026-11-08): 本接口会消耗 LLM 额度, 必须有有效订阅。
  // 缺这道校验时, 任何注册过的账号(含订阅早已过期的)都能无限白烧额度。
  const denied = await checkPaidAccess(user.id, 'contract');
  if (denied) return NextResponse.json(denied.body, { status: denied.status });

  // AI 日配额 (2026-11-08, 问题 #5): 有效订阅账号被脚本化调用同样会烧穿额度,
  // 所以除「有没有订阅」外, 还要按天限制调用次数。
  const quota = await consumeAiQuota(user.id, 3);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: 'quota_exceeded', message: quota.message, limit: quota.limit },
      { status: 429 },
    );
  }
  const body = await req.json();
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const prompt = contractReviewPrompt(parsed.data);
  try {
    const raw = await chat(
      [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
      { temperature: 0.4, maxTokens: 2500, channel: 'ai-contract-review' },
    );
    const review = safeParseReviewJson(raw);
    if (!review) {
      // ⚠ 2026-11-19 安全整改(中风险 #9): LLM 的原始输出里可能带着合同原文片段,
      //   只进服务端日志, 不再随响应体回吐浏览器。
      console.error(`[contract-review] AI 输出无法解析为 JSON (原始输出 ${raw.length} 字):`, raw);
      return NextResponse.json(
        { error: 'AI 输出无法解析, 请稍后重试' },
        { status: 502 },
      );
    }
    // 用 impact-engine 估算量化影响(粗略)
    const riskWeights = { HIGH: 1, MID: 0.5, LOW: 0.25 };
    const baseAmount = parsed.data.amountCents ?? 1000000; // 默认 1 万
    const estimatedImpactCents = review.risks.reduce((sum, r) => {
      const w = riskWeights[r.severity] ?? 0.1;
      return sum + Math.round(baseAmount * 0.05 * w);
    }, 0);
    // 转化漏斗: AI 合同审阅跑完了
    await trackEvent({
      event: 'contract_reviewed',
      userId: user.id,
      slug: 'contract',
      props: { risks: review.risks.length },
    });
    return NextResponse.json({
      ok: true,
      review,
      estimatedImpactCents,
      // 用户填写值 vs 合同原文 的硬校验(不依赖 AI)
      inputCheck: checkInputAgainstContract(
        parsed.data.contractText,
        parsed.data.counterparty,
        parsed.data.amountCents,
      ),
    });
  } catch (e) {
    if (e instanceof LLMUnavailableError) {
      // 平台自定义错误: e.message 本身就是可对外的业务文案(见 lib/llm.ts 的约定)
      console.error('ai contract-review llm unavailable', e);
      return NextResponse.json({ error: e.message, code: 'llm_unavailable' }, { status: 503 });
    }
    // ⚠ 2026-11-19 安全整改(中风险 #9): 内部异常信息不外泄, 详情只进服务端日志
    console.error('ai contract-review error', e);
    return NextResponse.json({ error: 'AI 审阅失败, 请稍后重试' }, { status: 500 });
  }
}
