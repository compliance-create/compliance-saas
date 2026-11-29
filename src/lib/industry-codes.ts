// =====================================================
// 行业代码单一数据源 (2026-11-27)
// =====================================================
// 为什么单独一个文件:
//   ⚠ 之前行业有**两套**而且互相对不上 ——
//     落地页 src/lib/industries.ts  : catering / retail / service / tech / construction / manufacturing
//     审核表单 NewAuditForm.tsx +
//     用户资料 api/users/me/route.ts : general / manufacturing / construction / tech / food
//   → `food` ≠ `catering`(同一个行业两个名字);
//     `retail`、`service` 两个行业在审核表单里**根本选不到**。
//   现在只有这一份定义: 落地页 / 审核表单 / 用户资料 / 审核项筛选 全部引用它。
//
// ⚠ 历史值兼容: 数据库里存量的 industryCode='food'
//   (User.industryCode / AuditRun.industryCode / IndustryAssumption.industryCode)
//   读取时映射为 'catering', **不刷库** —— 避免又一次数据迁移风险。
//
// ⚠ 为什么「通用」也算一个 code:
//   用户可能确实不知道自己是哪个行业(或者做的是通用型企业业务),
//   这时应该能正常审核 —— 只看通用项, 不硬塞一个行业进去。
// =====================================================

/** 全部行业代码 —— 白名单, 别处不要再各写一份 */
export const INDUSTRY_CODES = [
  'general',
  'catering',
  'retail',
  'service',
  'tech',
  'construction',
  'manufacturing',
] as const;

export type IndustryCode = (typeof INDUSTRY_CODES)[number];

/** 中文名 —— 下拉框、页面标题、报告抬头统一用它 */
export const INDUSTRY_LABELS: Record<IndustryCode, string> = {
  general: '通用（未指定行业）',
  catering: '餐饮门店',
  retail: '商贸零售',
  service: '专业服务',
  tech: '科技互联网',
  construction: '建筑劳务',
  manufacturing: '制造加工',
};

/**
 * 历史值 / 别名 → 现值
 *
 * ⚠ 为什么需要: 用户资料里可能还存着 'food'。
 *   直接读会认成未知行业 → 通用项, 与用户预期不符。
 */
const LEGACY_ALIASES: Record<string, IndustryCode> = {
  food: 'catering',
  professional: 'service',
};

export function isIndustryCode(v: string): v is IndustryCode {
  return (INDUSTRY_CODES as readonly string[]).includes(v);
}

/**
 * 这个输入**能不能接受**(给 zod 的 refine 用)
 *
 * ⚠ 与 normalizeIndustryCode 的区别:
 *   normalize → 「不管你给什么，我都给你一个能用的值」(认不出来的回落到 general)
 *   这个     → 「你给的是不是合法行业」(给非法值要报错, 而不是悄悄改成 general)
 *
 *   存量数据里有 'food' → 用 normalize 转成 'catering',
 *   但**不能**因为 normalize 会兜底, 就让任意乱写的东西都变成 general 存进去。
 */
export function isValidIndustryCodeInput(v: string): boolean {
  const key = String(v).trim().toLowerCase();
  if (!key) return false;
  return isIndustryCode(key) || Object.prototype.hasOwnProperty.call(LEGACY_ALIASES, key);
}

/**
 * 把任意来源的行业代码归一化
 * @param raw 数据库里的旧值、表单传来的值、URL 参数...
 * @returns 一定是合法 code; 认不出来的一律回落到 'general'(而不是抛错)
 */
export function normalizeIndustryCode(raw: string | null | undefined): IndustryCode {
  if (!raw) return 'general';
  const key = String(raw).trim().toLowerCase();
  if (!key) return 'general';
  if (isIndustryCode(key)) return key;
  return LEGACY_ALIASES[key] ?? 'general';
}

/** 取行业中文名(认不出来的一律给「通用」) */
export function getIndustryLabel(code: string | null | undefined): string {
  return INDUSTRY_LABELS[normalizeIndustryCode(code)];
}

/** 「通用」是不是真通用 —— 用于判断该不该套行业专属项 */
export function isGeneralIndustry(code: string | null | undefined): boolean {
  return normalizeIndustryCode(code) === 'general';
}

/**
 * 行业上下文的**回落顺序** —— 唯一一处口径, 三处共用(模块页统计 / 表单预填 / 守卫)
 *
 * ⚠⚠⚠ 为什么要单独抽出来: 2026-11-27 线上真实故障就是这个顺序的问题。
 *   `?industry=` 是**最明确**的意图(用户刚从某个行业落地页点过来) → 排第一;
 *   cookie 是**最近一次看过的行业**(跨登录跳转不丢) → 排第二;
 *   用户资料里的行业是**兜底**(用户自己注册时选的) → 排第三。
 *
 * ⚠ 为什么「general」不参与竞争:
 *   'general' 的语义是「**未指定行业**」, 不是「用户明确选择了通用」。
 *   所以只要三处里有任意一处给出了**具体行业**, 就用那个具体行业;
 *   三处都没有(或全是非法值)才回落到 general。
 *
 * ⚠ 为什么不做成「第一个非空值」的朴素写法:
 *   朴素写法会让**非法值**(比如手改 URL 传 `?industry=abc`)把 cookie/资料里的
 *   正确行业顶掉 —— 用户明明在看餐饮, 结果因为 URL 里一个乱码值退回通用清单。
 *   这里先用 normalizeIndustryCode 把非法值归一到 general, 再决定要不要继续往后找。
 *
 * @param query  URL 上的 ?industry= (可能为空 / 非法)
 * @param cookie 最近一次看过的行业(cookie zq_industry)
 * @param profile 用户资料里的行业(user.industryCode)
 */
export function resolveIndustryCode(input: {
  query?: string | null;
  cookie?: string | null;
  profile?: string | null;
}): IndustryCode {
  const candidates = [input.query, input.cookie, input.profile];
  for (const raw of candidates) {
    const code = normalizeIndustryCode(raw);
    if (code !== 'general') return code;
  }
  return 'general';
}
