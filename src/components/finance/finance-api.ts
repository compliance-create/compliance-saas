// =====================================================
// 财务模型 · 前端 API 封装 (2026-11-14)
// =====================================================
// 所有 /api/finance/* 的请求都走这里, 统一处理三种情况:
//   1. 正常返回 → 解析成 JSON
//   2. 403 subscription_required → 订阅门禁(要引导去 /dashboard/billing 升级)
//   3. 其它错误 → 把后端的 message 转成可读中文
// =====================================================

export class ApiFailure extends Error {
  readonly status: number;
  readonly code: string;
  /** true = 需要引导升级订阅(后端门禁拦截) */
  readonly needsUpgrade: boolean;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiFailure';
    this.status = status;
    this.code = code;
    this.needsUpgrade = status === 403 && code === 'subscription_required';
  }
}

/**
 * 发一个 JSON 请求并返回解析后的 body。
 * 失败时抛 ApiFailure, 由调用方决定怎么提示。
 */
export async function apiRequest<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiFailure(0, 'network_error', '网络连接失败, 请检查网络后重试');
  }

  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  if (!res.ok) {
    const rec =
      body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const code = typeof rec.error === 'string' ? rec.error : 'request_failed';
    const message =
      typeof rec.message === 'string' && rec.message
        ? rec.message
        : `请求失败(${res.status})`;
    throw new ApiFailure(res.status, code, message);
  }

  return (body ?? {}) as T;
}

/** 统一的错误信息提取 */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiFailure) return e.message;
  if (e instanceof Error) return e.message;
  return '操作失败, 请稍后重试';
}
