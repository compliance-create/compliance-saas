// =====================================================
// 转化漏斗 · 客户端上报 (2026-11-14)
// =====================================================
// 为什么要有客户端 SDK:
//   - 落地页访客**还没注册**, 没有任何服务端接口会经过, 只能靠浏览器打点
//   - UTM 参数(渠道来源)只在 URL 上, 一旦跳走就没了, 必须落地成 cookie
//
// 归因口径:
//   第一次带 utm_* 的访问 → 把来源写进 cookie (zq_src, 30 天)
//   之后所有事件都带上这份来源 → 注册成功也能归因回原始渠道
//   同一个访客不会因为后续又点了个别的渠道链接而改写来源(首次来源为准),
//   否则归因会被"最后一次点击"污染, 看不出哪个渠道真的带来注册。
//
// 铁律: 埋点永远不抛异常、不阻塞页面。sendBeacon 失败就静默放弃。
// =====================================================

export const VISITOR_COOKIE = 'zq_vid';
export const SOURCE_COOKIE = 'zq_src';
/** 来源 cookie 有效期: 30 天 */
export const SOURCE_MAX_AGE = 30 * 24 * 3600;

export type TrackSource = {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  term: string | null;
  content: string | null;
};

export const EMPTY_SOURCE: TrackSource = {
  source: null,
  medium: null,
  campaign: null,
  term: null,
  content: null,
};

/**
 * 从查询串里解析 utm 参数(纯函数, 可单测)
 * @param search location.search 或 "?utm_source=xx&..."
 */
export function parseSource(search: string): TrackSource {
  const out: TrackSource = { ...EMPTY_SOURCE };
  if (!search) return out;
  let sp: URLSearchParams;
  try {
    sp = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  } catch {
    return out;
  }
  const pick = (key: string): string | null => {
    const v = sp.get(key);
    if (typeof v !== 'string') return null;
    const s = v.trim();
    if (!s) return null;
    return s.length > 200 ? s.slice(0, 200) : s;
  };
  out.source = pick('utm_source');
  out.medium = pick('utm_medium');
  out.campaign = pick('utm_campaign');
  out.term = pick('utm_term');
  out.content = pick('utm_content');
  return out;
}

/** 这份来源有没有内容(全空就没有归因价值) */
export function hasSource(s: TrackSource | null | undefined): boolean {
  if (!s) return false;
  return Boolean(s.source || s.medium || s.campaign || s.term || s.content);
}

/**
 * 首次来源优先: 已有来源不为空时, 不被新来源覆盖。
 * (同一次访问里 utm_* 和 gclid 之类可能同时出现, 取先到的)
 */
export function mergeSource(
  existing: TrackSource | null | undefined,
  incoming: TrackSource,
): TrackSource {
  if (hasSource(existing)) return existing as TrackSource;
  if (!hasSource(incoming)) return { ...EMPTY_SOURCE };
  return { ...incoming };
}

/**
 * 来源 → cookie 值(纯函数)
 *
 * ⚠ 这里**不要**再 encodeURIComponent —— writeCookie() 会编码一次。
 *   2026-11-15 实测踩到: 两处都编码 → cookie 里是 %257B (双重编码),
 *   读回来解一次还是 %7B, JSON.parse 直接失败 → 来源整个丢��,
 *   UTM 归因链路静默失效(事件照发, 但 source 全是 null)。
 */
export function serializeSource(s: TrackSource): string {
  return JSON.stringify({
    source: s.source,
    medium: s.medium,
    campaign: s.campaign,
    term: s.term,
    content: s.content,
  });
}

/** 尽力解码: 正常是原样, 遇到百分号序列才尝试解码 */
function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * cookie 值 → 来源(纯函数)
 *
 * 容错: 同时兼容「原样 JSON」和「被多编码一次的 JSON」——
 * 修 bug 之前的老 cookie 还留在用户浏览器里, 别让它们把新逻辑也带崩。
 */
export function deserializeSource(raw: string | null | undefined): TrackSource {
  if (!raw) return { ...EMPTY_SOURCE };
  for (const candidate of [raw, safeDecode(raw), safeDecode(safeDecode(raw))]) {
    if (!candidate) continue;
    try {
      const obj = JSON.parse(candidate);
      if (!obj || typeof obj !== 'object') continue;
      const pick = (v: unknown): string | null =>
        typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null;
      return {
        source: pick(obj.source),
        medium: pick(obj.medium),
        campaign: pick(obj.campaign),
        term: pick(obj.term),
        content: pick(obj.content),
      };
    } catch {
      /* 试下一个候选 */
    }
  }
  return { ...EMPTY_SOURCE };
}

/** 生成一个随机访客 id(纯函数, 不用 crypto 依赖浏览器全局) */
export function newVisitorId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const time = Date.now().toString(36);
  return `v_${time}_${rand}`;
}

// =====================================================
// 浏览器侧(只在 window 存在时可用)
// =====================================================

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const parts = document.cookie.split(/;\s*/);
    const hit = parts.find((c) => c.startsWith(`${name}=`));
    return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
  } catch {
    return null;
  }
}

/**
 * 当前是不是 https 环境(纯函数, 可单测)
 *
 * ⚠ 浏览器 JS 写不出 httpOnly cookie —— 埋点 cookie 只能靠 Secure + SameSite
 *   兜底, 所以 https 下必须带上 Secure。
 */
export function isSecureContext(): boolean {
  try {
    if (typeof location === 'undefined') return false;
    return location.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * 拼 cookie 属性串(纯函数, 可单测)
 *
 * ⚠ Secure 只在 https 下加:
 *   http 页面带上 Secure 后浏览器会**直接拒收**这个 cookie,
 *   本地开发(http://localhost:3000)会彻底失去来源归因。
 *   所以按协议判断, 不是无脑加。
 */
export function buildCookieString(
  name: string,
  value: string,
  maxAge: number,
  secure: boolean,
): string {
  return (
    `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAge}; SameSite=Lax` +
    (secure ? '; Secure' : '')
  );
}

function writeCookie(name: string, value: string, maxAge: number): void {
  if (typeof document === 'undefined') return;
  try {
    // ⚠ 2026-11-19 低风险 #13: 原来没设 Secure —— 站点一旦被中间人降级到 http,
    //   埋点 cookie(zq_src 渠道来源 + zq_vid 访客 id)会被明文发出去。
    document.cookie = buildCookieString(name, value, maxAge, isSecureContext());
  } catch {
    /* cookie 不可用就算了, 埋点不该因此报错 */
  }
}

/** 取(没有就生成)当前访客 id */
export function getVisitorId(): string {
  const existing = readCookie(VISITOR_COOKIE);
  if (existing) return existing;
  const id = newVisitorId();
  writeCookie(VISITOR_COOKIE, id, SOURCE_MAX_AGE);
  return id;
}

/**
 * 捕获当前这次访问的来源并写进 cookie。
 * 首次访问(cookie 里还没有来源)才写入, 之后不再覆盖。
 */
export function captureSource(search?: string): TrackSource {
  const sp = search ?? (typeof location !== 'undefined' ? location.search : '');
  const incoming = parseSource(sp);
  const existing = deserializeSource(readCookie(SOURCE_COOKIE));
  const merged = mergeSource(existing, incoming);
  if (!hasSource(existing) && hasSource(merged)) {
    writeCookie(SOURCE_COOKIE, serializeSource(merged), SOURCE_MAX_AGE);
  }
  return merged;
}

/** 读当前访客的来源(没有就返回空) */
export function getSource(): TrackSource {
  return deserializeSource(readCookie(SOURCE_COOKIE));
}

export type TrackPayload = {
  event: string;
  path?: string;
  slug?: string;
  visitorId?: string;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  referrer?: string | null;
  props?: Record<string, unknown>;
};

/** 组装上报体(纯函数, 可单测) */
export function buildPayload(
  event: string,
  props?: Record<string, unknown>,
  ctx?: Partial<TrackPayload>,
): TrackPayload {
  const src = getSourceSafe(ctx);
  const payload: TrackPayload = {
    event,
    path: typeof location !== 'undefined' ? location.pathname : ctx?.path,
    visitorId: ctx?.visitorId ?? getVisitorIdSafe(),
    source: src.source,
    medium: src.medium,
    campaign: src.campaign,
  };
  if (ctx?.slug) payload.slug = ctx.slug;
  else if (props && typeof props.slug === 'string' && props.slug.trim()) {
    // ⚠ props 里带 slug 时要**同时**放到顶层 slug 字段。
    //   服务端是从顶层 body.slug 取值写库的(props 只进 propsJson),
    //   所以只写 props 的话, 数据库的 slug 列一直是 NULL ——
    //   报表的「模块入口分布」就全是「(未标 slug)」,
    //   这个分析维度等于废了(2026-11-15 第一次跑服务器报表才发现)。
    payload.slug = props.slug.trim();
  }
  if (typeof document !== 'undefined') {
    payload.referrer = document.referrer || null;
  } else if (ctx?.referrer) {
    payload.referrer = ctx.referrer;
  }
  if (props && Object.keys(props).length) payload.props = props;
  return payload;
}

function getSourceSafe(ctx?: Partial<TrackPayload>): TrackSource {
  if (ctx && (ctx.source || ctx.medium || ctx.campaign)) {
    return {
      source: ctx.source ?? null,
      medium: ctx.medium ?? null,
      campaign: ctx.campaign ?? null,
      term: null,
      content: null,
    };
  }
  try {
    return getSource();
  } catch {
    return { ...EMPTY_SOURCE };
  }
}

function getVisitorIdSafe(): string | undefined {
  try {
    return getVisitorId();
  } catch {
    return undefined;
  }
}

/**
 * 打一个事件。
 * - 用 sendBeacon: 页面跳转时也能发出去, 不阻塞导航
 * - 失败静默
 */
export function track(
  event: string,
  props?: Record<string, unknown>,
  ctx?: Partial<TrackPayload>,
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  try {
    captureSource();
    const payload = buildPayload(event, props, ctx);
    const body = JSON.stringify(payload);
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      if (navigator.sendBeacon('/api/track', blob)) return;
    }
    void fetch('/api/track', {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/json' },
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* 埋点失败不影响页面 */
  }
}
