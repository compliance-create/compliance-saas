// POST /api/ai/chat - 自由问答, 自动持久化到数据库
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { chat, LLMUnavailableError } from '@/lib/llm';
import { chatPromptWithRag } from '@/lib/prompts';
import { retrieveRelevantLaws } from '@/lib/legal-corpus';
import { requireUser, checkPaidAccess } from '@/lib/auth-helpers';
import { prisma } from '@/lib/prisma';
import { consumeAiQuota } from '@/lib/ai-quota';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';

const schema = z.object({
  question: z.string().min(1).max(1000),
  conversationId: z.string().optional(), // 续接已有对话
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string(),
      }),
    )
    .max(20)
    .optional(),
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

  // 上下文: 公司信息 + 最近报告
  const [assumption, latestReport] = await Promise.all([
    prisma.industryAssumption.findFirst({ where: { userId: user.id } }),
    prisma.report.findFirst({
      where: { userId: user.id },
      orderBy: { generatedAt: 'desc' },
      include: { module: true },
    }),
  ]);
  const ctx = {
    companyName: user.companyName ?? undefined,
    industryCode: user.industryCode ?? undefined,
    revenueCents: assumption?.revenueCents,
    headcount: assumption?.headcount,
    moduleName: latestReport?.module.name,
  };

  // 1. 找/建 conversation
  let convId = parsed.data.conversationId;
  let conv;
  if (convId) {
    conv = await prisma.aiConversation.findUnique({ where: { id: convId } });
    if (!conv || conv.userId !== user.id) {
      return NextResponse.json({ error: 'conversation_not_found' }, { status: 404 });
    }
  } else {
    // 新对话, title = 首条问题前 30 字
    const title = parsed.data.question.slice(0, 30).replace(/\n/g, ' ');
    conv = await prisma.aiConversation.create({
      data: { userId: user.id, title },
    });
    convId = conv.id;
  }

  // 2. 存 user 消息
  await prisma.aiChatMessage.create({
    data: {
      conversationId: convId,
      role: 'user',
      content: parsed.data.question,
    },
  });

  // 3. 调 LLM (有上下文 + RAG 法条库)
  const relevantLaws = await retrieveRelevantLaws(parsed.data.question, 5);
  const prompt = chatPromptWithRag(
    { question: parsed.data.question, context: ctx },
    relevantLaws,
  );
  try {
    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: prompt.system },
    ];
    if (parsed.data.history) {
      for (const h of parsed.data.history) {
        messages.push({ role: h.role, content: h.content });
      }
    }
    messages.push({ role: 'user', content: prompt.user });
    const text = await chat(messages, {
      temperature: 0.7,
      maxTokens: 800,
      // ⚠ 出站通道: strict —— 问答不需要用户的身份标识, 守卫会先脱敏再发
      channel: 'ai-chat',
    });

    // 4. 存 assistant 消息
    await prisma.aiChatMessage.create({
      data: { conversationId: convId, role: 'assistant', content: text },
    });
    // 5. 更新 conversation.updatedAt
    await prisma.aiConversation.update({
      where: { id: convId },
      data: { updatedAt: new Date() },
    });

    return NextResponse.json({ ok: true, text, conversationId: convId });
  } catch (e) {
    if (e instanceof LLMUnavailableError) {
      // 平台自定义错误: e.message 本身就是可对外的业务文案(见 lib/llm.ts 的约定),
      //   内部细节在 e.serverDetail 里, 只进日志。
      console.error('ai chat llm unavailable', e);
      return NextResponse.json({ error: e.message, code: 'llm_unavailable' }, { status: 503 });
    }
    // ⚠ 2026-11-19 安全整改(中风险 #9): 内部异常信息不外泄, 详情只进服务端日志。
    //   过去这里直接把 e.message 回吐浏览器, 于是 LLM 供应商的原始报错、
    //   数据库连接串、文件路径全都跟着泄给了前端。
    console.error('ai chat error', e);
    return NextResponse.json({ error: 'AI 调用失败, 请稍后重试' }, { status: 500 });
  }
}
