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
import type { OutboundChannel } from '../../../../src/lib/outbound-pii-guard';

import { parseJsonOutput, type PortDefinition, type PortPromptContext } from '../ports';
import type { SourceRef } from '../schema';

export type ChatFn = (
  messages: ChatMsg[],
  opts: { model?: string; temperature?: number; maxTokens?: number; channel: OutboundChannel },
) => Promise<string>;

export type PortRunResult<O> = {
  ok: boolean;
  output?: O;
  /** validate 报出的**硬问题**; 空数组 = 通过。硬问题非空 = ok:false = 422 */
  problems: string[];
  /**
   * softIssues 报出的**软问题**(措辞不到位/答得不全)。
   * ⚠ 软问题**不会**让 ok 变成 false —— 它只用来触发一次自修复重试。
   *   重试后仍有软问题, 答案**照常返回**。
   */
  softIssues?: string[];
  /**
   * ⚠⚠ 本次是否**发生过**自修复重试, 以及**第一次**触发重试的原因(2026-11-30 新增)。
   *
   * ⚠ 为什么必须有它:
   *   「修复成功」和「没修」在**返回值上长得一样** —— 都是 ok=true、都有答案。
   *   于是"软检查到底有没有在生产上触发过"根本看不出来:
   *   重试成功 → 输出好看、配额扣 1; 没触发 → 输出好看、配额也扣 1。
   *   → 没有这个字段, 就只能靠"输出变了"来**猜**重试发生过。
   *
   * ⚠ 记的是**第一次**的原因: 重试本身可能又产生新的问题(那是第二层),
   *   两层混在一起就看不出"当初为什么重试"。
   *
   * ⚠ 这是**只读诊断信息**, 不参与 ok 判定 —— 它出现与否都不影响答案能不能返回。
   */
  repaired?: {
    /** 第一次触发重试时的硬问题(会判红) */
    problems: string[];
    /** 第一次触发重试时的软问题(不判红, 只是让模型重答一遍) */
    softIssues: string[];
  };
  /** 本次用到的原文依据(供审计/展示引用) */
  sources: SourceRef[];
  /** 原始模型输出(便于排查) */
  raw?: string;
  /** prompt 上下文(便于复现) */
  context?: PortPromptContext;
};

export type RunPortOptions<I = unknown> = {
  chat?: ChatFn;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  /**
   * ⚠ 出站通道 (2026-12-09 第三十九版新增, **必填**)。
   *
   *   为什么必填: 站点侧出站守卫(src/lib/outbound-pii-guard.ts)按通道决定
   *   「脱敏后放行」还是「原文放行」。如果这里是可选的, 某个端口忘了传 →
   *   守卫不知道该按什么策略处理 → 要么默认值替人做决定(危险),
   *   要么直接失败(把整个劳动实务库打挂)。
   *   必填 = 编译器把关: 新增端口时必须先想清楚出站策略。
   */
  channel: OutboundChannel;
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
  /**
   * ⚠⚠ **自修复重试**(2026-11-28 三次修正新增)。
   *
   * 为什么需要: `validate` 判红 = 整条回答 422 = **用户什么也拿不到**。
   * 实测(2026-11-28): 模型对"试用期最多能约定多久"只答"六个月"(漏掉分档),
   * 档位校验正确地判了红 —— 但用户看到的是"回答未通过校验", 而不是答案。
   * → 与其把**可修复**的输出直接丢掉, 不如把校验问题**回喂给模型**重答一次。
   *
   * 语义: 返回**新的 input**(通常带上"上一条哪里不合格"的提示)就重试;
   * 返回 null 表示不重试。
   *
   * ⚠ 最多重试 **1 次**(内部用 `_repaired` 标记, 不会递归失控)。
   *   重试会**再调一次模型**, 但**不额外扣用户配额** —— 那次失败是我们的责任。
   * ⚠ 重试**仍然经过 beforeSend**: 出口断言每次都跑, 修复不会绕过守门。
   *
   * ⚠ 2026-11-29: 回调签名扩成 `(problems, softIssues)`。
   *   problems = **硬问题**(validate 报的, 会导致 422);
   *   softIssues = **软问题**(措辞类, 不会导致 422, 只是让模型再答一遍更清楚)。
   */
  repair?: (problems: string[], softIssues: string[]) => I | null;
};

export async function runPort<I, O>(
  port: PortDefinition<I, O>,
  input: I,
  // ⚠ opts 不再有默认值 —— channel 是必填的(见 RunPortOptions.channel 的说明),
  //   传空对象在类型层面就是错的, 不会被「忘了传」悄悄放过。
  opts: RunPortOptions<I>,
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
    // ⚠ 出站通道必须透传 —— 守卫在 siteChat 里执行, 这里不传就等于绕不过守卫
    channel: opts.channel,
  });

  let output: O;
  try {
    output = parseJsonOutput<O>(raw);
  } catch (e) {
    const problems = [`模型输出不是合法 JSON: ${(e as Error).message}`];
    if (opts.throwOnInvalid) throw new Error(problems.join('; '));
    // ⚠ JSON 坏掉也是**可修复**的 —— 同样把问题回喂给模型重答一次。
    const repaired = await tryRepair(port, input, opts, problems, []);
    // ⚠ 记下"为什么重试" —— 否则 JSON 失败重试过的事实在外面完全看不见。
    if (repaired) return { ...repaired, repaired: { problems, softIssues: [] } };
    return { ok: false, problems, sources: context.sources, raw, context };
  }

  const problems = port.validate(output, context);
  // ⚠ 软问题(措辞类) —— **不判红**, 只用来触发一次自修复重试。
  //   重试后仍有软问题, 下面的 ok 仍然是 true(硬问题为空), 答案照常返回。
  const softIssues = port.softIssues ? port.softIssues(output, context) : [];
  if (problems.length && opts.throwOnInvalid) {
    throw new Error(`端口 ${port.id} 校验不通过:\n- ${problems.join('\n- ')}`);
  }
  if (problems.length || softIssues.length) {
    const repaired = await tryRepair(port, input, opts, problems, softIssues);
    // ⚠⚠ 记下**第一次**为什么重试 —— 这是"软检查在生产上到底有没有触发"的唯一证据。
    //   没有它, "重试成功"和"没重试"在返回值上完全一样, 外面根本分不出来。
    if (repaired) return { ...repaired, repaired: { problems, softIssues } };
  }
  return {
    ok: problems.length === 0,
    output,
    problems,
    softIssues,
    sources: context.sources,
    raw,
    context,
  };
}

/**
 * 自修复重试: 把校验问题回喂给模型, **最多重试一次**。
 * ⚠ 重试是一次**新的 runPort 调用** —— 所以 beforeSend 守门钩子会**再跑一遍**,
 *   修复不会绕过出口断言。
 */
async function tryRepair<I, O>(
  port: PortDefinition<I, O>,
  input: I,
  opts: RunPortOptions<I>,
  problems: string[],
  softIssues: string[],
): Promise<PortRunResult<O> | null> {
  if (!opts.repair) return null;
  // ⚠ 只重试一次: 用一个内部标记, 防止 repair 回调本身再触发 repair。
  if ((input as { _repaired?: boolean })._repaired) return null;
  const nextInput = opts.repair(problems, softIssues);
  if (!nextInput) return null;
  const marked = { ...(nextInput as object), _repaired: true } as I;
  return runPort(port, marked, { ...opts, repair: undefined });
}
