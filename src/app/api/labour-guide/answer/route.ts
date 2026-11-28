// =====================================================
// POST /api/labour-guide/answer
// =====================================================
//
// 劳动用工实务库的问答接口 —— **基于展示层**, 带法条引用, 受配额门禁。
//
// ⚠⚠⚠ **版权边界(本接口最重要的一条)**
//   喂给模型的上下文**只来自展示层**(`datasets/5-site-safe.json`),
//   也就是我们自己的表述 —— **绝不把出版物原文发给模型服务商**。
//   为什么: 提示词会原样发到第三方 LLM API, 那等于把受保护作品复制出境。
//   → 用 `PORT_SITE_ANSWER`(展示层端口), **不是** `PORT_QA_ANSWER`(喂内部原文)。
//   装配层还有一道**出口断言**: `assertPromptIsSiteSafe()`,
//   挂在 `runPort` 的 `beforeSend` 钩子上 —— **在调模型之前**跑,
//   命中即阻断, 模型一次都不会被调用。
//
// 门禁顺序(与站点其它 AI 接口一致):
//   ① 鉴权     requireUser            -> 401
//   ② 限流     guardWrite(AI 规则)     -> 429
//   ③ 付费墙   checkPaidAccess        -> 402/403
//   ④ 日配额   consumeAiQuota         -> 429(超了**不调模型**)
//   ⑤ 参数校验 zod
//   ⑥ 装配 + 调模型 + 校验输出
//
// ⚠ 配额**在调模型之前**扣: 超配额时直接返回 429, 不浪费 LLM 调用。
//   权重 1(单次问答, 不像合同审阅那样要长文本分析)。
//
// 用法: POST { question, chapterId?, topK?, context? }
// =====================================================
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { requireUser, checkPaidAccess } from '@/lib/auth-helpers';
import { consumeAiQuota } from '@/lib/ai-quota';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';
import { trackEvent } from '@/lib/track-server';

import { PORT_SITE_ANSWER, runPort, assertPromptIsSiteSafe } from '@/lib/labour-guide-source';

const schema = z.object({
  question: z.string().min(4).max(500),
  /** 指定章(可选): 点了某章的"问这一章"时带上 */
  chapterId: z.string().max(32).optional(),
  /** 取几条依据, 默认 4 */
  topK: z.number().int().min(1).max(8).optional(),
  context: z
    .object({
      companyName: z.string().max(80).optional(),
      industryCode: z.string().max(40).optional(),
      headcount: z.number().int().min(0).max(100000).optional(),
      revenueCents: z.number().int().min(0).max(1e12).optional(),
    })
    .optional(),
});

export async function POST(req: Request) {
  // ---------- ① 鉴权 ----------
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  // ---------- ② 限流(用户 + IP 双口径) ----------
  const limited = await guardWrite(req, 'ai', user.id, API_AI_WRITE_RULE);
  if (limited) return limited;

  // ---------- ③ 付费墙 ----------
  const denied = await checkPaidAccess(user.id, 'labour');
  if (denied) return NextResponse.json(denied.body, { status: denied.status });

  // ---------- ④ 日配额(必须在调模型之前) ----------
  const quota = await consumeAiQuota(user.id, 1);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: 'quota_exceeded', message: quota.message, limit: quota.limit },
      { status: 429 },
    );
  }

  // ---------- ⑤ 参数校验 ----------
  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const { question, chapterId, topK, context } = parsed.data;

  try {
    // ---------- ⑥ 装配 + 调用 + 校验 ----------
    const result = await runPort(
      PORT_SITE_ANSWER,
      { question, chapterId, topK, context },
      {
        // ⚠⚠ **出口断言必须挂在"调模型之前"**。
        //   提示词一旦发给第三方模型服务商就收不回来了 —— 事后再断言只是亡羊补牢。
        //   这里抛错 = 模型**一次都没被调用**, 路由返回 500。
        //   (反证: 钩子抛错时假模型必须一次都没被调用 —— 见 verify-ai-outbound.mjs)
        beforeSend: (ctx) => {
          const r = assertPromptIsSiteSafe(ctx);
          if (!r.checked) {
            // ⚠ 没有基准可比(内部素材层不在本机) —— 如实告警, 不假装通过。
            console.warn(
              '[labour-guide/answer] 出口断言未执行: 书内原文语料不可用, 本次未做相似度检查',
            );
          }
        },
      },
    );

    if (!result.ok) {
      // 校验不通过 —— **不采纳**模型输出, 也不把坏内容返回给用户。
      // 但配额已经扣了(模型确实被调用了), 所以这里不能再调一次模型。
      await trackEvent({
        event: 'labour_guide_answer_invalid',
        props: { userId: user.id, problems: result.problems.length },
      });
      return NextResponse.json(
        {
          error: 'output_invalid',
          message: 'AI 输出未通过内容校验, 请重试或换个问法。',
          problems: result.problems,
        },
        { status: 422 },
      );
    }

    const out = result.output!;

    await trackEvent({
      event: 'labour_guide_answer',
      props: {
        userId: user.id,
        chapterId: chapterId ?? '',
        sourceCount: out.sourceIds.length,
        lawCount: out.legalBasis.length,
      },
    });

    return NextResponse.json({
      answer: out.answer,
      sourceIds: out.sourceIds,
      legalBasis: out.legalBasis,
      chapterIds: out.chapterIds,
      relatedToolIds: out.relatedToolIds,
      relatedChartIds: out.relatedChartIds,
      disclaimer: out.disclaimer,
      quota: { remaining: quota.remaining, limit: quota.limit },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // ⚠ 出口断言失败是**严重问题**(意味着要发出书内原文), 必须让它显形而不是吞掉。
    if (msg.includes('[labour-guide]')) {
      console.error('[labour-guide/answer] 出口断言失败, 已阻断:', msg);
      return NextResponse.json(
        { error: 'content_boundary_violation', message: '内容边界校验失败, 请求已被阻断。' },
        { status: 500 },
      );
    }
    console.error('[labour-guide/answer]', msg);
    return NextResponse.json({ error: 'internal_error' }, { status: 500 });
  }
}
