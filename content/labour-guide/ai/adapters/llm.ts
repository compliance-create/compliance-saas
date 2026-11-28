// =====================================================
// LLM 适配层: 把「端口」接到站点的 LLM 客户端
//
// ⚠ 这里只做三件事, 不做第四件:
//   1. buildContext()  —— 装配 prompt(纯函数)
//   2. 调模型         —— 走站点的 src/lib/llm.ts(统一供应商/配额/错误口径)
//   3. validate()     —— 校验输出; **有问题就不采纳**
//
// ⚠ 模型输出**一律当不可信输入**:
//   · JSON 解析失败 -> 抛错, 不"猜"一个结构出来
//   · validate 报红 -> 返回 ok:false + problems, 由调用方决定是否降级
//   · 校验器只**提示**法条问题(advisory), 不自动改写输出
//
// ⚠ chat 函数可注入: 便于测试时用假模型, 也便于将来换供应商时只改一处。
// =====================================================

import { chat as siteChat } from '../../../../src/lib/llm';
import type { ChatMsg } from '../../../../src/lib/llm';

import { parseJsonOutput, type PortDefinition, type PortPromptContext } from '../ports';
import type { SourceRef } from '../schema';

export type ChatFn = (
  messages: ChatMsg[],
  opts?: { model?: string; temperature?: number; maxTokens?: number },
) => Promise<string>;

export type PortRunResult<O> = {
  ok: boolean;
  output?: O;
  /** validate 报出的问题; 空数组 = 通过 */
  problems: string[];
  /** 本次用到的原文依据(供审计/展示引用) */
  sources: SourceRef[];
  /** 原始模型输出(便于排查) */
  raw?: string;
  /** prompt 上下文(便于复现) */
  context?: PortPromptContext;
};

export type RunPortOptions = {
  chat?: ChatFn;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  /** 校验不通过时是否抛错。默认 false —— 由调用方决定降级策略 */
  throwOnInvalid?: boolean;
  /**
   * ⚠⚠ **调模型之前**的守门钩子 (2026-11-28 新增)。
   *
   * 为什么必须有这个钩子:
   *   提示词一旦发出去就**收不回来**。所以"检查提示词合不合格"必须发生在
   *   `chatFn` **之前**, 而不是拿到结果之后再检查。
   *   之前把出口断言写在 `runPort` 返回之后 —— 那时模型已经被调用过了,
   *   断言虽然能抛错, 但**原文已经出境了**, 属于假守门。
   *
   * 语义: 抛错 = **不调模型**, 请求直接失败(路由返回 500)。
   *
   * ⚠ 反证在 content/labour-guide/tools/verify-ai-outbound.mjs:
   *   钩子抛错时假模型必须**一次都没被调用**。
   */
  beforeSend?: (ctx: PortPromptContext) => void | Promise<void>;
};

export async function runPort<I, O>(
  port: PortDefinition<I, O>,
  input: I,
  opts: RunPortOptions = {},
): Promise<PortRunResult<O>> {
  const context = port.buildContext(input);

  // ⚠⚠ 守门钩子必须在 chatFn **之前**跑 —— 提示词发出去就收不回来了。
  //   这里抛错 = 模型一次都不会被调用。
  if (opts.beforeSend) await opts.beforeSend(context);

  const chatFn: ChatFn = opts.chat ?? (siteChat as ChatFn);

  const messages: ChatMsg[] = [
    { role: 'system', content: context.system },
    { role: 'user', content: context.user },
  ];

  const raw = await chatFn(messages, {
    model: opts.model,
    temperature: opts.temperature,
    maxTokens: opts.maxTokens,
  });

  let output: O;
  try {
    output = parseJsonOutput<O>(raw);
  } catch (e) {
    const problems = [`模型输出不是合法 JSON: ${(e as Error).message}`];
    if (opts.throwOnInvalid) throw new Error(problems.join('; '));
    return { ok: false, problems, sources: context.sources, raw, context };
  }

  const problems = port.validate(output, context);
  if (problems.length && opts.throwOnInvalid) {
    throw new Error(`端口 ${port.id} 校验不通过:\n- ${problems.join('\n- ')}`);
  }
  return {
    ok: problems.length === 0,
    output,
    problems,
    sources: context.sources,
    raw,
    context,
  };
}
