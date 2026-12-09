// =====================================================
// Embedding 客户端 (GLM embedding-2)
// =====================================================
// ⚠ 2026-12-09 第三十九版:
//   ① 出站守卫: 这里也是一个**把用户内容发给第三方**的出口, 原来完全没有检查。
//      现在走 strict 通道(脱敏后放行)。
//   ② 超时: 原来没有, 供应商挂住就一直占着连接。
//   ③ 错误口径: 原来把供应商的原始响应体塞进 Error.message ——
//      这个 message 会被上层原样回吐给浏览器(与 llm.ts 当年被修掉的是同一个坑)。
//      现在原始响应体只进服务端日志。
// =====================================================

import { prepareOutbound, type OutboundChannel } from './outbound-pii-guard';

let apiKey = process.env.GLM_API_KEY;
let baseUrl = process.env.GLM_BASE_URL ?? 'https://open.bigmodel.cn/api/paas/v4';
let model = process.env.GLM_EMBEDDING_MODEL ?? 'embedding-2';

const EMBEDDING_TIMEOUT_MS = (() => {
  const v = Number(process.env.LLM_TIMEOUT_MS ?? '');
  return Number.isFinite(v) && v >= 1000 ? v : 60_000;
})();

// 简单内存缓存(按文本 hash)
const cache = new Map<string, number[]>();

function hash(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return String(h);
}

export async function getEmbedding(
  text: string,
  opts: { channel: OutboundChannel } = { channel: 'ai-embeddings' },
): Promise<number[]> {
  const key = hash(text);
  const cached = cache.get(key);
  if (cached) return cached;

  if (!apiKey || apiKey.startsWith('sk-OTU3') === false && apiKey.length < 20) {
    // 安全: 如果 key 看起来不像, 走 mock
    if (!apiKey) {
      throw new Error('GLM_API_KEY 未配置, embedding 不可用');
    }
  }
  // ⚠ 出站守卫: 用户问题先过守卫(脱敏), 再发给第三方
  const prepared = prepareOutbound(opts.channel, [{ role: 'user', content: text }]);
  const url = `${baseUrl}/embeddings`;
  let resp: Response;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model, input: prepared.messages[0].content }),
      signal: AbortSignal.timeout(EMBEDDING_TIMEOUT_MS),
    });
  } catch (e) {
    // ⚠ 原始响应体不进 message(会被上层回吐浏览器), 只进日志
    console.error('[embeddings] 请求失败:', (e as Error)?.name ?? 'Error');
    throw new Error('Embedding 服务暂时不可用');
  }
  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    console.error(`[embeddings] HTTP ${resp.status}:`, detail.slice(0, 300));
    throw new Error('Embedding 服务暂时不可用');
  }
  const data = (await resp.json()) as { data?: Array<{ embedding: number[] }> };
  const emb = data.data?.[0]?.embedding;
  if (!emb) throw new Error('Empty embedding response');
  cache.set(key, emb);
  return emb;
}
