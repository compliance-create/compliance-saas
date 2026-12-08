// =====================================================
// 转化漏斗 · 纯函数工具 (2026-11-14)
// =====================================================
// 这个文件**故意不依赖任何东西**(连 prisma 都不依赖):
//   - props 清洗是隐私防线, 必须能单独测
//   - cookie 解析要能单独测
//   - 纯函数放在独立文件里, 编译产物能被单测直接 require
//
// 隐私口径:
//   - 不存 IP
//   - props 里不放 PII(邮箱/公司名/手机号)
//   - 字段长度全部截断, props 序列化后最多 2KB
//
// ⚠ 2026-11-19 低风险 #13 补强:
//   原来的 sanitizeProps 只按「类型 + 长度」清洗, **不看键名** ——
//   埋点调用点只要顺手塞一个 { email: '...' }, PII 就整条进库了,
//   而且从报表里完全看不出来(它就是个普通的 props 字段)。
//   现在补两层拦截: 键名命中 PII 名单 → 整键丢弃; 值本身像 PII → 整键丢弃。
//   宁可少一个统计维度, 也不能把个人信息写进埋点表。
// =====================================================

/** 事件名的最大长度 */
const MAX_EVENT_LEN = 64;
/** 单个 prop 值的最大长度 */
const MAX_PROP_VALUE_LEN = 200;
/** 最多保留多少个 prop */
const MAX_PROPS = 20;
/** props 序列化后的最大字节 */
const MAX_PROPS_BYTES = 2048;
/** path / slug / source 等短字段的最大长度 */
const MAX_SHORT_LEN = 200;
/** referrer 的最大长度(超过就整条丢弃, 不截半截 URL) */
const MAX_REFERRER_LEN = 300;

export {
  MAX_EVENT_LEN,
  MAX_PROP_VALUE_LEN,
  MAX_PROPS,
  MAX_PROPS_BYTES,
  MAX_SHORT_LEN,
  MAX_REFERRER_LEN,
};

// =====================================================
// PII 识别
// =====================================================

/**
 * 把键名规范化成「小写 + 下划线分词」, 让**驼峰**也能被识别。
 *
 * ⚠ 为什么需要这一步:
 *   埋点调用点写的是 `companyName` / `idCard` / `userEmail`,
 *   而正则如果只认 `_` / `-` 分词, `companyName` 就**匹配不上** ——
 *   PII 键名会从指缝里漏过去(实测: 第一版正则就漏了 companyName)。
 *
 * 规则:
 *   companyName → company_Name → company_name
 *   IDCard      → ID_Card      → id_card
 *   userEmail   → user_Email   → user_email
 */
function normalizePropKey(key: string): string {
  return String(key ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();
}

/**
 * 按**键名**判定是不是个人信息(命中即整键丢弃)。
 *
 * 覆盖: 邮箱 / 电话 / 手机 / 证件号 / 银行账号 / 住址 / 姓名 / 公司名 /
 *       联系方式 / 微信与 openid / 口令与令牌。
 *
 * ⚠ 不要把「name」当普通词无条件拦掉 —— 这里的 name 指人名/公司名,
 *   埋点里分析维度用的是 slug / cta / plan / module / amountCents, 都不受影响。
 * ⚠ 判定前会先 normalizePropKey, 所以驼峰写法(companyName)同样拦得住。
 */
const PII_PROP_KEY_RE = new RegExp(
  [
    // 英文键名(按 _ / - 分词, 避免 "telephone" 被 "tel" 之外的词误伤)
    '(?:^|[_\\-])(?:' +
      'name|company|owner' +
      '|email|mail' +
      '|phone|mobile|tel|telephone' +
      '|id_?card|id_?no|id_?number|identity|cert|certificate' +
      // ⚠ 2026-12-08 · 第三十六版: 统一社会信用代码也要拦 ——
      //   键名可能是 unifiedCreditCode / credit_code / creditCode / uscc,
      //   normalizePropKey 会把它们拆成 unified_credit_code / credit_code / credit_code,
      //   所以这里要把 credit 与 uscc 两种写法都写进去。
      '|credit_?code|uscc|unified_?social_?credit' +
      '|bank_?card|bank|account|acct' +
      '|address|addr|domicile|residence' +
      '|contact_?person|contact|legal_?rep' +
      '|open_?id|union_?id' +
      '|token|password|passwd|pwd' +
      '|user_?name|user_?id' +
      ')(?:$|[_\\-])',
    // 中文键名
    '(邮箱|电话|手机|证件|身份证|银行|账号|住址|住所|地址|姓名|名字|公司|企业|联系人|密码|令牌|信用代码|社会信用)',
  ].join('|'),
  'i',
);

/** 按**值**判定像不像个人信息 */
const PII_PROP_VALUE_RES: RegExp[] = [
  /\b[\w.+-]+@[\w-]+\.[\w.-]{2,}\b/, // 邮箱
  /\b1[3-9]\d{9}\b/, // 手机号
  /\b\d{17}[\dXx]\b/, // 身份证 18 位
  // ⚠ 2026-12-08 · 第三十六版: 统一社会信用代码(18 位, 字母数字混合, 含 I/O/S/V/Z 之外的大写字母)
  //   上面那条 18 位数字身份证正则**盖不住**它(字母混在里面) → 补一条独立的形态。
  /\b[0-9A-HJ-NP-RTUW-Y]{2}\d{6}[0-9A-HJ-NP-RTUW-Y]{10}\b/,
];

/** 这个 prop 键是不是 PII 字段 */
export function isPiiPropKey(key: string): boolean {
  return PII_PROP_KEY_RE.test(normalizePropKey(key));
}

/** 这个 prop 值是不是像 PII */
export function looksLikePiiValue(value: string): boolean {
  const s = String(value ?? '');
  if (!s) return false;
  return PII_PROP_VALUE_RES.some((re) => re.test(s));
}

/** YYYY-MM-DD(本地时区) */
export function dayKey(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 截断字符串, 空值返回 null */
export function cut(v: string | null | undefined, max = MAX_SHORT_LEN): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max) : s;
}

/**
 * 清洗 props:
 *   - 最多 20 个键
 *   - 值的字符串截断到 200 字符
 *   - 嵌套对象/数组一律丢掉(容易夹带 PII, 埋点也不需要)
 *   - 序列化后超过 2KB 就丢掉整个 props(而不是截半个 JSON)
 *   - **键名或值命中 PII 的, 整键丢掉**(2026-11-19 补强)
 */
export function sanitizeProps(props: unknown): string {
  if (!props || typeof props !== 'object' || Array.isArray(props)) return '{}';
  const entries = Object.entries(props as Record<string, unknown>).slice(0, MAX_PROPS);
  const clean: Record<string, unknown> = {};
  for (const [k, v] of entries) {
    const key = cut(String(k), 40);
    if (!key) continue;
    // PII 拦截: 键名像个人信息的, 或值本身像个人信息的 → 整键丢弃
    if (isPiiPropKey(key)) continue;
    if (typeof v === 'string' && looksLikePiiValue(v)) continue;
    if (typeof v === 'string') {
      clean[key] = v.length > MAX_PROP_VALUE_LEN ? v.slice(0, MAX_PROP_VALUE_LEN) : v;
    } else if (typeof v === 'number') {
      clean[key] = Number.isFinite(v) ? v : null;
    } else if (typeof v === 'boolean' || v === null) {
      clean[key] = v;
    } else {
      clean[key] = undefined;
    }
  }
  let json = JSON.stringify(clean);
  if (json.length > MAX_PROPS_BYTES) return '{}';
  return json;
}

/**
 * 清洗 referrer (2026-11-19 低风险 #13)
 *
 * 为什么不能原样入库:
 *   document.referrer 是浏览器给的**完整 URL**, 里面常常带 query ——
 *   `?email=zhang%40abc.com&token=xxx`、`?sessionid=...`、`?from=13812345678`。
 *   旧实现只做长度截断, 于是这些 PII 整条进了埋点表的 referrer 列。
 *
 * 处理:
 *   - 只保留 origin + pathname, **query 与 hash 全部丢掉**
 *   - URL 里的 user:pass@ 凭据段被 new URL 自动剥掉(origin 不含凭据)
 *   - 非 http/https 协议( javascript: / data: …)一律丢弃
 *   - 解析失败的脏数据: 含 @ 或长数字串的一律丢弃, 其余按纯文本截断
 */
export function sanitizeReferrer(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  // 过长的整条丢弃 —— 截半截 URL 既没分析价值, 又容易把尾巴里的参数留下
  if (s.length > MAX_REFERRER_LEN) return null;

  let u: URL;
  try {
    u = new URL(s);
  } catch {
    // 不是 URL 的脏数据: 像 PII 的丢弃, 其余当纯文本留
    if (/@|\d{11,}/.test(s)) return null;
    return s.length > MAX_REFERRER_LEN ? s.slice(0, MAX_REFERRER_LEN) : s;
  }

  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  // origin 为 'null' 说明是相对地址或未知协议, 没有分析价值
  if (!u.origin || u.origin === 'null') return null;

  const clean = `${u.origin}${u.pathname}`;
  return clean.length > MAX_REFERRER_LEN ? clean.slice(0, MAX_REFERRER_LEN) : clean;
}

/** 尽力解码: 遇到不合法的百分号序列时不抛异常, 原样返回 */
export function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** 从 Cookie 头里取某个 cookie 的值(解码失败返回 null) */
export function readCookieValue(req: Request | null | undefined, name: string): string | null {
  if (!req) return null;
  try {
    const raw = req.headers.get('cookie');
    if (!raw) return null;
    const match = raw.split(/;\s*/).find((c) => c.startsWith(`${name}=`));
    if (!match) return null;
    const v = decodeURIComponent(match.slice(name.length + 1)).trim();
    return v ? v : null;
  } catch {
    return null;
  }
}

export type SourceInfo = {
  source: string | null;
  medium: string | null;
  campaign: string | null;
};

/**
 * 从请求头里解析来源 cookie (zq_src)。
 * 客户端首次带 utm 参数访问时会把来源写进 cookie, 之后每个请求都带着,
 * 这样服务端生成的事件(注册成功/登录成功)也能归因到原始渠道。
 *
 * ⚠ 容错(2026-11-15 实测踩到): 修 bug 之前客户端把 cookie **多编码了一次**
 *   (serializeSource 编码 + writeCookie 再编码), 于是 cookie 里是 %257B。
 *   老访客浏览器里还留着这种 cookie, 所以这里要多试一次解码 ——
 *   不能让老 cookie 把新逻辑也带崩。
 */
export function parseSourceCookie(req: Request | null | undefined): SourceInfo {
  const empty: SourceInfo = { source: null, medium: null, campaign: null };
  const raw = readCookieValue(req, 'zq_src');
  if (!raw) return empty;
  for (const candidate of [raw, safeDecode(raw)]) {
    try {
      const obj = JSON.parse(candidate);
      if (!obj || typeof obj !== 'object') continue;
      return {
        source: cut(typeof obj.source === 'string' ? obj.source : null, 64),
        medium: cut(typeof obj.medium === 'string' ? obj.medium : null, 64),
        campaign: cut(typeof obj.campaign === 'string' ? obj.campaign : null, 100),
      };
    } catch {
      /* 试下一个候选 */
    }
  }
  return empty;
}

/** 从请求头里取 visitorId cookie */
export function parseVisitorCookie(req: Request | null | undefined): string | null {
  const v = readCookieValue(req, 'zq_vid');
  return v ? cut(v, 64) : null;
}
