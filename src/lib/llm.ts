// =====================================================
// LLM 统一客户端(支持多供应商,自动切换)
//
// 当前支持:
// - GLM (智谱):  https://open.bigmodel.cn/api/paas/v4
//   兼容 OpenAI Chat 协议
//   多模态: glm-4v-plus (图像 OCR / 理解)
// - DeepSeek:    https://api.deepseek.com/v1 (标准 OpenAI 协议)
//
// 切换供应商: 改 LLM_PROVIDER 环境变量
// 未来加新供应商: 只需在 PROVIDERS 加一项
// =====================================================

import { prepareOutbound, type OutboundChannel } from './outbound-pii-guard';

export type { OutboundChannel };

// 单模态: 纯文本
export type TextMsg = { role: 'system' | 'user' | 'assistant'; content: string };
// 多模态: content 是数组(text + image_url)
export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
export type MultiMsg = { role: 'system' | 'user' | 'assistant'; content: ContentPart[] | string };
export type ChatMsg = TextMsg | MultiMsg;

/**
 * ⚠ channel 是**必填**的, 不是可选参数。
 *
 *   为什么必填: 出站守卫按通道决定「脱敏放行」还是「原文放行」。
 *   如果它是可选的, 某个新加的调用点忘了传 → 默认值会替它做决定 →
 *   于是「这条链路该不该发原文」变成了一个**没人想过**的默认值。
 *   必填 = 编译器替我们把关: 新增加发送内容的入口时, 必须先想清楚策略,
 *   并在 outbound-pii-guard.ts 的 OUTBOUND_RULES 里登记。
 */
type ChatOpts = {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  /** 出站通道 —— 决定脱敏策略, 必填 */
  channel: OutboundChannel;
};

/**
 * LLM 请求超时(毫秒)。
 *
 * ⚠ 2026-12-09 第三十九版补的: 原来 fetch 既没有 signal 也没有超时,
 *   供应商挂住 = 这条 HTTP 连接一直占着, 而 Next.js 的并发池是有限的 ——
 *   几次慢请求就能把 AI 入口拖垮, 而日志里什么痕迹都没有。
 */
const LLM_TIMEOUT_MS = (() => {
  const v = Number(process.env.LLM_TIMEOUT_MS ?? '');
  return Number.isFinite(v) && v >= 1000 ? v : 60_000;
})();

/** 把调用方给的 signal 与超时 signal 合并(调用方没给就只用超时) */
function withTimeout(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(LLM_TIMEOUT_MS);
  if (!signal) return timeout;
  // ⚠ Node 18+ 才有 AbortSignal.any; 老版本退化成只用超时(宁可超时也不无限等)
  if (typeof (AbortSignal as any).any === 'function') {
    return (AbortSignal as any).any([signal, timeout]);
  }
  return timeout;
}

type Provider = {
  name: string;
  baseUrl: string;
  apiKey: string | undefined;
  defaultModel: string;
  visionModel: string | null;
  // 把统一格式转成 provider 自己的请求体
  buildRequest: (msgs: ChatMsg[], model: string, opts: ChatOpts) => unknown;
  // 从 provider 响应里提取 text
  extractText: (data: any) => string;
};

const PROVIDERS: Record<string, Provider> = {
  glm: {
    name: 'glm',
    baseUrl: process.env.GLM_BASE_URL ?? 'https://open.bigmodel.cn/api/paas/v4',
    apiKey: process.env.GLM_API_KEY,
    defaultModel: process.env.GLM_MODEL ?? 'glm-4-flash',
    visionModel: 'glm-4v-plus',
    buildRequest: (msgs, model, opts) => ({
      model,
      messages: msgs,
      temperature: opts.temperature ?? 0.7,
      max_tokens: opts.maxTokens ?? 1024,
      stream: false,
    }),
    extractText: (data) => data?.choices?.[0]?.message?.content ?? '',
  },
  deepseek: {
    name: 'deepseek',
    baseUrl: process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com/v1',
    apiKey: process.env.DEEPSEEK_API_KEY,
    defaultModel: process.env.DEEPSEEK_MODEL ?? 'deepseek-chat',
    visionModel: null, // DeepSeek 暂不支持图像
    buildRequest: (msgs, model, opts) => ({
      model,
      messages: msgs,
      temperature: opts.temperature ?? 0.7,
      max_tokens: opts.maxTokens ?? 1024,
      stream: false,
    }),
    extractText: (data) => data?.choices?.[0]?.message?.content ?? '',
  },
};

function getProvider(): Provider {
  const name = process.env.LLM_PROVIDER ?? 'glm';
  const p = PROVIDERS[name];
  if (!p) throw new Error(`Unknown LLM provider: ${name}`);
  if (!p.apiKey) {
    throw new Error(
      `${name.toUpperCase()}_API_KEY 未配置。 请在 .env 填入有效 key, 或改 LLM_PROVIDER 切换到已配置的供应商。`,
    );
  }
  return p;
}

// =====================================================
// 对外文案 vs 服务端详情 (2026-11-19 安全整改, 中风险 #9)
//
// 背景: API 层过去把 catch 里的 `e.message` 原样塞进 JSON 回吐浏览器, 于是
//   LLM 供应商的原始报错、prompt 片段、内部配置全都跟着泄出去了。
// 所以这里把「能给用户看的文案」和「只能进日志的细节」彻底分开:
//   - message:       自撰的业务文案, 可安全返回浏览器 (API 层直接用 e.message)
//   - serverDetail:  供应商名 / 账号状态等内部信息, 只进 console.error
//
// 约定: 凡是 new LLMUnavailableError(对外文案, 服务端详情) 的地方,
//   第一个参数里**不许**出现供应商名、key 状态、原始响应体。
// =====================================================
export class LLMUnavailableError extends Error {
  /** 服务端详情: 只进 console.error, 绝不进任何 HTTP 响应体 */
  readonly serverDetail: string;

  constructor(publicMessage: string, serverDetail: string) {
    super(publicMessage);
    this.serverDetail = serverDetail;
  }
}

export async function chat(
  messages: ChatMsg[],
  opts: ChatOpts,
): Promise<string> {
  const p = getProvider();
  const model = opts.model ?? p.defaultModel;
  // ⚠ 出站守卫: **先过守卫, 再构造请求体** ——
  //   提示词一旦发出去就收不回来, 检查必须发生在 fetch 之前。
  const prepared = prepareOutbound(opts.channel, messages);
  const body = p.buildRequest(prepared.messages, model, opts);
  const url = `${p.baseUrl}/chat/completions`;

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${p.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: withTimeout(opts.signal),
    });
  } catch (e) {
    // ⚠ 超时/网络中断: 对外只说「服务暂时不可用」, 内部细节进 serverDetail
    const isTimeout = (e as Error)?.name === 'TimeoutError' || (e as Error)?.name === 'AbortError';
    throw new LLMUnavailableError(
      isTimeout ? 'AI 服务响应超时, 请稍后重试' : 'AI 服务暂时不可用, 请稍后重试',
      `LLM (${p.name}) 请求中断 (${(e as Error)?.name ?? 'Error'}), 超时上限 ${LLM_TIMEOUT_MS}ms`,
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    // ⚠ 2026-11-19 安全整改(中风险 #9): 供应商的原始响应体里可能带 prompt 片段、
    //   账号信息或内部配置, 所以**只进服务端日志**, 绝不进 error.message ——
    //   API 层过去会把 e.message 原样回吐浏览器。
    console.error(`[llm] ${p.name} HTTP ${res.status}:`, errText);
    if (res.status === 401) {
      // 「key 无效/余额不足」描述的是平台自己的 LLM 账号状态, 属于内部运维信息:
      //   对外只说「服务暂时不可用」, 账号层面的细节留在 serverDetail 里进日志。
      throw new LLMUnavailableError(
        'AI 服务暂时不可用, 请稍后重试',
        `LLM (${p.name}) API key 无效或余额不足 (HTTP 401)`,
      );
    }
    if (res.status === 429) {
      throw new LLMUnavailableError(
        'AI 服务繁忙, 请稍后重试',
        `LLM (${p.name}) 触发限流 (HTTP 429)`,
      );
    }
    throw new Error(`LLM (${p.name}) 请求失败 (HTTP ${res.status})`);
  }
  const data = (await res.json()) as any;
  return p.extractText(data);
}

// 图像理解/OCR: 用多模态模型
export async function chatWithImage(
  prompt: string,
  imageBase64: string,
  mimeType: string = 'image/jpeg',
  opts: { temperature?: number; maxTokens?: number; channel: OutboundChannel },
): Promise<string> {
  const p = getProvider();
  if (!p.visionModel) {
    // 对外只说「这个入口不支持图片」, 供应商名留在 serverDetail 里进日志
    throw new LLMUnavailableError(
      '当前暂不支持图片识别, 请上传文字版合同或直接粘贴合同文本',
      `LLM (${p.name}) 不支持图像 (未配置 visionModel)`,
    );
  }
  const dataUrl = `data:${mimeType};base64,${imageBase64}`;
  const messages: ChatMsg[] = [
    {
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: dataUrl } },
      ],
    },
  ];
  // ⚠ 出站守卫: 图片无法脱敏, 所以走图片的通道只能是 documented
  //   (business-required), 守卫只做审计留痕, 不阻断。
  const prepared = prepareOutbound(opts.channel, messages);
  const body = p.buildRequest(prepared.messages, p.visionModel, opts);
  const url = `${p.baseUrl}/chat/completions`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${p.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: withTimeout(),
    });
  } catch (e) {
    const isTimeout = (e as Error)?.name === 'TimeoutError' || (e as Error)?.name === 'AbortError';
    throw new LLMUnavailableError(
      isTimeout ? 'AI 服务响应超时, 请稍后重试' : 'AI 服务暂时不可用, 请稍后重试',
      `Vision LLM (${p.name}) 请求中断 (${(e as Error)?.name ?? 'Error'})`,
    );
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    // ⚠ 2026-11-19 安全整改(中风险 #9): 同上 —— 原始响应体只进日志, 不进 error.message
    console.error(`[llm] vision ${p.name} HTTP ${res.status}:`, errText);
    throw new Error(`Vision LLM 请求失败 (HTTP ${res.status})`);
  }
  const data = (await res.json()) as any;
  return p.extractText(data);
}

export function llmProviderName(): string {
  return process.env.LLM_PROVIDER ?? 'glm';
}
