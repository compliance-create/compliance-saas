// POST /api/ai/interpret
// 审核页每条审核点的 "AI 解读" 按钮
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { chat, LLMUnavailableError } from '@/lib/llm';
import { interpretItemPrompt } from '@/lib/prompts';
import { requireUser, checkPaidAccess } from '@/lib/auth-helpers';
import { consumeAiQuota } from '@/lib/ai-quota';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';

const schema = z.object({
  title: z.string(),
  keyPoints: z.string(),
  legalBasis: z.array(z.string()),
  riskLevel: z.string(),
  answer: z.record(z.string(), z.unknown()),
});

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
  const denied = await checkPaidAccess(user.id);
  if (denied) return NextResponse.json(denied.body, { status: denied.status });

  // AI 日配额 (2026-11-08, 问题 #5): 有效订阅账号被脚本化调用同样会烧穿额度,
  // 所以除「有没有订阅」外, 还要按天限制调用次数。
  const quota = await consumeAiQuota(user.id, 1);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: 'quota_exceeded', message: quota.message, limit: quota.limit },
      { status: 429 },
    );
  }
  const body = await req.json();
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'invalid' }, { status: 400 });
  }
  const prompt = interpretItemPrompt({
    title: parsed.data.title,
    keyPoints: parsed.data.keyPoints,
    legalBasis: parsed.data.legalBasis,
    riskLevel: parsed.data.riskLevel,
    userAnswer: parsed.data.answer,
  });
  try {
    const text = await chat(
      [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
      { temperature: 0.5, maxTokens: 600, channel: 'ai-interpret' },
    );
    return NextResponse.json({ ok: true, text, userId: user.id });
  } catch (e) {
    if (e instanceof LLMUnavailableError) {
      // 平台自定义错误: e.message 本身就是可对外的业务文案(见 lib/llm.ts 的约定)
      console.error('ai interpret llm unavailable', e);
      return NextResponse.json({ error: e.message, code: 'llm_unavailable' }, { status: 503 });
    }
    // ⚠ 2026-11-19 安全整改(中风险 #9): 内部异常信息不外泄, 详情只进服务端日志
    console.error('ai interpret error', e);
    return NextResponse.json({ error: 'AI 调用失败, 请稍后重试' }, { status: 500 });
  }
}
