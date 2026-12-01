// =====================================================
// 套餐配置中心 (单点维护, 后端 API + 前端 UI + 权限层共用)
// =====================================================
// 套餐体系 (2026-10-09 定稿):
//   TRIAL        ¥0      3 天   全模块, 无行业方法论量化
//   TRIAL_99     ¥399   30 天   全模块, 无行业方法论量化
//   ANNUAL_3000  ¥3000  365 天  全模块, 无行业方法论量化
//   ANNUAL_5000  ¥5000  365 天  全模块 + 行业方法论量化 + AI 案件分析 + 优先客服
//
// 差异化核心: hasMethodology() 决定能否使用行业方法论量化
//   ¥3000 档 = 审核清单 + 自动底稿 + 高管摘要 + 要素式诉状
//   ¥5000 档 = ¥3000 全部 + 行业方法论量化 (营收/利润折算) + AI 案件分析
// =====================================================

export type PlanCode = 'TRIAL' | 'TRIAL_99' | 'ANNUAL_3000' | 'ANNUAL_5000';

export interface Plan {
  code: PlanCode;
  name: string;            // 显示名 (中文)
  tagline: string;         // 一句话定位 (价格表卡片副标题)
  amountCents: number;     // 价格 (分) — 默认值, env 可覆盖
  durationDays: number;    // 有效期 (天)
  description: string;     // 微信支付商品描述
  modules: string[];       // 包含模块 slug
  methodology: boolean;    // 是否含行业方法论量化服务
  aiCaseAnalysis: boolean; // 是否含 AI 案件分析
  prioritySupport: boolean;// 是否含优先客服
  highlight?: boolean;     // 价格表是否高亮
  enabled: boolean;        // 是否上线销售
}

/**
 * 免费试用天数: 唯一数据源是 env TRIAL_DAYS, 未配置则 3 天
 *
 * ⚠ 2026-11-19 · 报告 #15: 各注册入口(邮箱注册 / 微信小程序登录)的试用天数
 *   一律走 calcExpiresAt('TRIAL') / getPlan('TRIAL') 从这里取,
 *   **不许再写死数字** —— 写死过一次(微信渠道写了 7 天), 对外口径就对不上了。
 *   同理, 试用订阅的模块列表用 getPlan('TRIAL').modules, 不许另抄一份。
 */
function trialDays(): number {
  const v = Number(process.env.TRIAL_DAYS);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 3;
}

const PLAN_CATALOG: Record<PlanCode, Plan> = {
  // 免费试用 (注册时自动创建, 不走微信支付)
  TRIAL: {
    code: 'TRIAL',
    name: '免费试用',
    tagline: '注册即得, 零风险体验',
    amountCents: 0,
    durationDays: trialDays(),
    description: `免费试用 ${trialDays()} 天`,
    modules: ['labour', 'contract', 'tax', 'finance'],
    methodology: false,
    aiCaseAnalysis: false,
    prioritySupport: false,
    enabled: true,
  },

  // 399 元 / 30 天 体验包 (低门槛钩子, 引导升级到年包)
  TRIAL_99: {
    code: 'TRIAL_99',
    name: '399 元体验包',
    tagline: '30 天深度体验, 约 ¥13/天',
    amountCents: 39900,   // 399 元, env PRICE_TRIAL_99_CNY 可覆盖
    durationDays: 30,
    description: '众泉咨询法商宝典 30 天深度体验 (全模块)',
    modules: ['labour', 'contract', 'tax', 'finance'],
    methodology: false,
    aiCaseAnalysis: false,
    prioritySupport: false,
    highlight: true,
    enabled: true,
  },

  // 3000 元/年 标准版 (无行业方法论量化)
  ANNUAL_3000: {
    code: 'ANNUAL_3000',
    name: '标准年包',
    tagline: '合规审核 + 要素式诉状, 全年无忧',
    amountCents: 300000,  // 3000 元, env PRICE_ANNUAL_3000_CNY 可覆盖
    durationDays: 365,
    description: '众泉咨询法商宝典 标准年包 (合规审核 + 要素式诉状)',
    modules: ['labour', 'contract', 'tax', 'finance'],
    methodology: false,      // ← 核心差异: 不含量化
    aiCaseAnalysis: false,
    prioritySupport: false,
    enabled: true,
  },

  // 5000 元/年 专业版 (含行业方法论量化 + AI 案件分析)
  ANNUAL_5000: {
    code: 'ANNUAL_5000',
    name: '专业年包',
    tagline: '风险折算成营收和利润, 决策有据',
    amountCents: 500000,  // 5000 元, env PRICE_ANNUAL_5000_CNY 可覆盖
    durationDays: 365,
    description: '众泉咨询法商宝典 专业年包 (含量化服务 + AI 案件分析)',
    modules: ['labour', 'contract', 'tax', 'finance'],
    methodology: true,       // ← 核心差异: 含量化
    aiCaseAnalysis: true,
    prioritySupport: true,
    enabled: true,
  },
};

/** 从环境变量覆盖默认价格 (允许运营灵活调价, 不需要改代码) */
function loadAmount(code: PlanCode, defaultCents: number): number {
  const envKey: Record<string, string> = {
    TRIAL_99: 'PRICE_TRIAL_99_CNY',
    ANNUAL_3000: 'PRICE_ANNUAL_3000_CNY',
    ANNUAL_5000: 'PRICE_ANNUAL_5000_CNY',
  };
  const key = envKey[code];
  if (!key) return defaultCents;
  const v = Number(process.env[key]);
  return Number.isFinite(v) && v > 0 ? v : defaultCents;
}

/**
 * 历史 planCode 兼容映射
 * 数据库存量订阅可能仍是旧套餐 code, 归一到新体系, 避免 getPlan() 抛错导致页面 500
 */
const LEGACY_PLAN_ALIAS: Record<string, PlanCode> = {
  ANNUAL_PACK: 'ANNUAL_3000',
  LIGHT_INDIVIDUAL: 'ANNUAL_3000',
};

/** 把任意字符串归一成合法 PlanCode; 无法识别返回 null */
export function normalizePlanCode(code: string | null | undefined): PlanCode | null {
  if (!code) return null;
  const c = String(code).trim();
  if (c in PLAN_CATALOG) return c as PlanCode;
  return LEGACY_PLAN_ALIAS[c] ?? null;
}

const _cache = new Map<PlanCode, Plan>();
function materialize(code: PlanCode): Plan {
  const hit = _cache.get(code);
  if (hit) return hit;
  const def = PLAN_CATALOG[code];
  const plan: Plan = { ...def, amountCents: loadAmount(code, def.amountCents) };
  _cache.set(code, plan);
  return plan;
}

/**
 * 取单个套餐 (优先用 env 覆盖)
 * 未知 / 历史 planCode 自动归一; 仍无法识别时安全降级为 fallback (默认 TRIAL 最小权限), 不抛错
 */
export function getPlan(code: PlanCode | string, fallback: PlanCode = 'TRIAL'): Plan {
  const resolved = normalizePlanCode(code) ?? fallback;
  return materialize(resolved);
}

/** 列出所有套餐 (用于 /pricing 页) */
export function listPlans(): Plan[] {
  return (Object.keys(PLAN_CATALOG) as PlanCode[]).map(materialize);
}

/** 列出可销售套餐 (TRIAL 注册自动开通, 不进购买列表) */
export function listSaleablePlans(): Plan[] {
  return listPlans().filter((p) => p.enabled && p.code !== 'TRIAL');
}

/** 计算到期时间 */
export function calcExpiresAt(code: PlanCode, base = new Date()): Date {
  const plan = getPlan(code);
  return new Date(base.getTime() + plan.durationDays * 24 * 3600 * 1000);
}

/** 所有 planCode (zod 校验用) */
export const ALL_PLAN_CODES: PlanCode[] = ['TRIAL', 'TRIAL_99', 'ANNUAL_3000', 'ANNUAL_5000'];

/** 展示顺序 */
export const PLAN_DISPLAY_ORDER: PlanCode[] = ['TRIAL', 'TRIAL_99', 'ANNUAL_3000', 'ANNUAL_5000'];