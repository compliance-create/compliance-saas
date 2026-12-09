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
//   ④ 参数校验 zod                     -> 400
//   ⑤ 日配额   consumeAiQuota         -> 429(超了**不调模型**)
//   ⑥ 装配 + 出口断言 + 调模型 + 校验输出
//
// ⚠ 配额**在调模型之前**扣: 超配额时直接返回 429, 不浪费 LLM 调用。
//   权重 1(单次问答, 不像合同审阅那样要长文本分析)。
//
// ⚠⚠ 2026-11-28 修正: zod 从"扣配额之后"提到"扣配额之前"(④→⑤)。
//   原来参数不合法的请求也扣配额 —— 那是**白扣**: 一次请求都不会调模型。
//   顺序原则: 先判断这个请求值不值得花配额, 再扣。
//
// ⚠⚠ 出口断言是 **fail closed**: 比不了(内部素材层语料不可用)就**不放行**,
//   直接阻断(503), 模型一次都不会被调用。
//   理由: "查不了就放行" = 看着在守、其实没守 —— 版权口径下最不能接受的失效方式。
//
// 用法: POST { question, chapterId?, topK?, context? }
// =====================================================
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { requireUser, checkPaidAccess } from '@/lib/auth-helpers';
import { consumeAiQuota } from '@/lib/ai-quota';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';
import { trackEvent } from '@/lib/track-server';

import {
  PORT_SITE_ANSWER,
  runPort,
  assertOutboundGate,
  splitLegalBasis,
  buildRepairHint,
} from '@/lib/labour-guide-source';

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

  // ---------- ④ 参数校验(必须在扣配额之前) ----------
  // ⚠⚠ 2026-11-28 修正: 原来 zod 校验排在 consumeAiQuota **之后**,
  //   于是"请求体写错"这种**根本不会调模型**的请求, 也先把用户的日配额扣掉了。
  //   顺序原则: **先判断这个请求值不值得花配额, 再扣**。
  //   (实测踩到: body 为 null 时返回 400, 但配额已经被扣掉一次。)
  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const { question, chapterId, topK, context } = parsed.data;

  // ---------- ⑤ 日配额(必须在调模型之前) ----------
  const quota = await consumeAiQuota(user.id, 1);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: 'quota_exceeded', message: quota.message, limit: quota.limit },
      { status: 429 },
    );
  }

  try {
    // ---------- ⑥ 装配 + 调用 + 校验 ----------
    const result = await runPort(
      PORT_SITE_ANSWER,
      { question, chapterId, topK, context },
      {
        // ⚠ 出站通道 (2026-12-09 第三十九版): strict ——
        //   劳动实务库的输入是「问题 + 企业信息(公司名/员工数/营收区间)」,
        //   企业信息不是个人信息; 用户在问题里写下的身份标识才需要拦。
        //   守卫在站点侧 src/lib/outbound-pii-guard.ts 执行: 命中 → 脱敏后放行。
        channel: 'ai-labour-guide',
        // ⚠⚠ **出口断言必须挂在"调模型之前"**。
        //   提示词一旦发给第三方模型服务商就收不回来了 —— 事后再断言只是亡羊补牢。
        //   这里抛错 = 模型**一次都没被调用**。
        //   ⚠ 两类错误分开归类: 命中书内原文 -> 500(必须显形);
        //     基准语料不可用(fail closed) -> 503(可重试)。
        //   (反证: 钩子抛错时假模型必须一次都没被调用 —— 见 verify-ai-outbound.mjs)
        beforeSend: (ctx) => {
          // ⚠⚠ **fail closed**: 比不了 = 不许发。
          //   assertOutboundGate 在"基准语料不可用"时直接抛错 —— 提示词发不出去,
          //   模型一次都不会被调用, 路由返回 503。
          //   ⚠ 为什么不能像以前那样"告警后放行": 那等于让出口断言在
          //     最需要它的时候静默失效 —— 看着在守, 其实没守。
          assertOutboundGate(ctx);
        },
        // ⚠⚠ **自修复重试**: 校验不通过时, 把问题回喂给模型**重答一次**。
        //   为什么: validate 判红 = 整条回答 422 = 用户什么也拿不到。
        //   实测(2026-11-28): 模型对"试用期最多能约定多久"只答"六个月"(漏掉分档),
        //   档位校验正确地判了红 —— 但与其把**可修复**的输出丢掉, 不如让它重答。
        //   ⚠ 最多重试一次(内部标记, 不会递归失控); 重试**不额外扣配额**(失败是我们的责任);
        //     重试**仍走 beforeSend** —— 出口断言每次都跑, 修复不会绕过守门。
        //
        // ⚠⚠ 2026-11-29: 回调扩成 `(problems, softIssues)` —— 两类问题**分开说**。
        //   · problems = **硬问题**(validate 报的) -> 会导致 422;
        //   · softIssues = **软问题**(措辞类) -> **不会**导致 422, 只是让模型再答一遍更清楚。
        //   ⚠ 提示语由 `buildRepairHint()` 生成(纯函数, 守卫与真模型回归共用同一份):
        //     对软问题说"未通过内容校验"会让模型以为内容错了, 可能反而把正确结论改错。
        repair: (problems, softIssues) => ({
          question,
          chapterId,
          topK,
          context,
          repairHint: buildRepairHint(problems, softIssues),
        }),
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

    // ⚠⚠ **自修复重试的可观测性**(2026-11-30)。
    //   为什么要单独记:
    //     "重试成功"和"根本没重试"在返回值上**长得一模一样** —— 都是 ok=true + 有答案。
    //     于是"软检查在生产上到底触发过没有"只能靠猜。
    //   → 这里同时留三个痕迹: 埋点(进库/后台页) + 服务端日志(PM2) + 响应体字段(给验收脚本)。
    //   ⚠ 埋点失败**绝不能**影响主流程 —— trackEvent 自己吞异常, 这里也不加 try。
    if (result.repaired) {
      const hardCount = result.repaired.problems.length;
      const softCount = result.repaired.softIssues.length;
      console.log(
        `[labour-guide/answer] 触发自修复重试 user=${user.id} 硬问题=${hardCount} 软问题=${softCount}`,
      );
      await trackEvent({
        event: 'labour_guide_answer_repaired',
        props: {
          userId: user.id,
          hardCount,
          softCount,
          // ⚠ 只带第一条原因的前 120 字 —— 完整文本进日志就够了, 不往埋点表塞长文本。
          firstReason: String(result.repaired.softIssues[0] ?? result.repaired.problems[0] ?? '').slice(0, 120),
        },
      });
    }

    // ⚠ 越界的法条引用**不阻断**, 但要显式标出来 —— 前端据此降级展示,
    //   用户能看出"这条法条本站没有依据卡片"。
    const { unverified: legalBasisUnverified } = splitLegalBasis(out.legalBasis, result.context!);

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
      legalBasisUnverified,
      chapterIds: out.chapterIds,
      relatedToolIds: out.relatedToolIds,
      relatedChartIds: out.relatedChartIds,
      disclaimer: out.disclaimer,
      quota: { remaining: quota.remaining, limit: quota.limit },
      // ⚠ 自修复重试痕迹(诊断用): null = 本次没重试。
      //   ⚠ **只给计数, 不给文本** —— 文本进埋点表和日志, 响应体保持轻量。
      //   ⚠ 前端可以忽略这个字段; 它是给验收脚本/排障用的。
      repaired: result.repaired
        ? { hard: result.repaired.problems.length, soft: result.repaired.softIssues.length }
        : null,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // ⚠ 出口断言**没能执行**(基准语料不可用) —— fail closed 触发, 可重试。
    //   注意这个标记**不能**命中下面的 '[labour-guide]' 分支, 所以要先判它。
    if (msg.includes('[labour-guide-unverified]')) {
      console.error('[labour-guide/answer] 出口断言未执行, 已阻断:', msg);
      return NextResponse.json(
        {
          error: 'content_boundary_unverified',
          message: '内容边界校验暂时不可用, 请求已被阻断, 请稍后重试。',
        },
        { status: 503 },
      );
    }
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
