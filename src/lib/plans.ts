// =====================================================
// 套餐配置中心 (单点维护, 后端 API + 前端 UI + 权限层共用)
// =====================================================
// 套餐体系 (2026-12-09 · 第三十八版 · 分档重设计):
//
//   档位          价格    周期    开放范围                              AI 配额
//   TRIAL        ¥0      7 天   labour                               20 点/天
//   TRIAL_99     ¥399    30 天  labour + contract + tax              60 点/天
//   ANNUAL_3000  ¥2980   365 天 labour+contract+tax+finance+legal    200 点/天
//   ANNUAL_5000  ¥4980   365 天 同上 + 量化 + AI案件分析 + 优先客服    500 点/天
//
// 四处关键改动 (2026-12-09 用户拍板):
//   ① 试用开 labour 审核 + 实务库 AI 问答 —— 有钩子, 能出结果
//      (劳动用工实务库 /labour-guide 是公开页, 只有「问一句」走付费墙;
//       只给「看」= 注册即流失)
//   ② 399 保留 labour+contract+tax —— 试用与首档**连续**, 定位仍是体验包
//      (试用到期后想继续用劳动 → 升 399, 能力不倒退)
//   ③ 要素式诉状下移到 2980 —— 与合同审核同属一条争议链
//      (审完合同发现问题 → 要能出诉状; 2980 能审不能写会被质疑)
//   ④ 最高档 4980 —— 与 2980 差 2000, 比例接近现状 3000→5000;
//      差异点收敛为 量化 + AI 案件分析 + 优先客服 + 高配额
//
// ⚠⚠ 命名与金额**故意脱节**(内部 code 沿用, 不改):
//   ANNUAL_3000 实际卖 ¥2980 / ANNUAL_5000 实际卖 ¥4980。
//   沿用旧 code 的理由: 改 code 要做数据迁移 + 改支付对账脚本,
//   风险远大于收益(用户无感知)。env 变量名同理由沿用。
//   → 看到 3000/5000 时先想「2980/4980」。
//
// 差异化核心 (三处独立开关, 与模块清单正交):
//   methodology      行业方法论量化 (营收/利润折算)
//   aiCaseAnalysis   AI 案件分析 (参考案例 + 策略建议)
//   prioritySupport  优先客服
// =====================================================

export type PlanCode = 'TRIAL' | 'TRIAL_99' | 'ANNUAL_3000' | 'ANNUAL_5000';

/**
 * 可按档位开关的功能 slug。
 *
 * ⚠ 这里跟 Module 表的 slug 是**同一套命名**, 但语义不同:
 *   Module 表只有 labour / contract / tax / finance 四行;
 *   'legal' 要素式诉状**不是 Module 行**(它是文书中心), 但同样按档位开关,
 *   所以把五个 slug 放在一起 —— 权限判定只认这份清单。
 */
export type AccessSlug = 'labour' | 'contract' | 'tax' | 'finance' | 'legal';

/**
 * access slug → 中文能力名 (展示用, 单一事实源)
 *
 * ⚠ 2026-12-09 第三十八版: 以前账单页印「{plan.modules.length} 个模块」,
 *   而 modules 清单里混着 Module 表的行和文书中心 —— 数字会虚高,
 *   且用户看不懂。现在直接列出**该档真的开放的能力名**。
 */
export const ACCESS_SLUG_LABELS: Record<AccessSlug, string> = {
  labour: '劳动审核',
  contract: '合同审核',
  tax: '税务审核',
  finance: '财务模型',
  legal: '要素式诉状',
};

export interface Plan {
  code: PlanCode;
  name: string;            // 显示名 (中文)
  tagline: string;         // 一句话定位 (价格表卡片副标题)
  amountCents: number;     // 价格 (分) — 默认值, env 可覆盖
  durationDays: number;    // 有效期 (天)
  description: string;     // 微信支付商品描述
  /**
   * 该档位开放的功能 slug 清单 —— 权限判定的**唯一**依据。
   *
   * ⚠ 2026-12-09 第三十八版: 原字段叫 `modules`, 但它同时装着
   *   「Module 表的行」和「文书中心」两种东西, 语义含混 → 改名 `access`。
   *   改名后所有引用点(订阅落库 includedModulesJson / 注册 / 微信登录 /
   *   seed / 账单页)必须同步改, 否则新订阅会少写或多写模块清单。
   */
  access: AccessSlug[];
  methodology: boolean;    // 是否含行业方法论量化服务
  aiCaseAnalysis: boolean; // 是否含 AI 案件分析
  prioritySupport: boolean;// 是否含优先客服
  highlight?: boolean;     // 价格表是否高亮
  enabled: boolean;        // 是否上线销售
}

/**
 * 免费试用天数: 唯一数据源是 env TRIAL_DAYS, 未配置则 7 天
 *
 * ⚠ 2026-11-19 · 报告 #15: 各注册入口(邮箱注册 / 微信小程序登录)的试用天数
 *   一律走 calcExpiresAt('TRIAL') / getPlan('TRIAL') 从这里取,
 *   **不许再写死数字** —— 写死过一次(微信渠道写了 7 天), 对外口径就对不上了。
 *   同理, 试用订阅的模块列表用 getPlan('TRIAL').access, 不许另抄一份。
 *
 * ⚠ 2026-12-09 第三十八版: 兜底值 3 → 7
 *   (试用档开放 labour + 实务库问答, 7 天够跑完一次完整审核并拿到底稿)。
 *   ⚠ 这个兜底值必须与 scripts/payment-reconcile.cjs 的 DURATION_DAYS.TRIAL 一致,
 *   守卫 tests/unit/payment-claims.test.cjs 会对着 plans.ts 校验 cron 那张表。
 */
function trialDays(): number {
  const v = Number(process.env.TRIAL_DAYS);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 7;
}

const PLAN_CATALOG: Record<PlanCode, Plan> = {
  // 免费试用 (注册时自动创建, 不走微信支付)
  TRIAL: {
    code: 'TRIAL',
    name: '免费试用',
    tagline: '7 天劳动用工合规 + 实务库问答, 零风险上手',
    amountCents: 0,
    durationDays: trialDays(),
    description: `免费试用 ${trialDays()} 天 (劳动用工合规审核 + 实务库 AI 问答)`,
    access: ['labour'],
    methodology: false,
    aiCaseAnalysis: false,
    prioritySupport: false,
    enabled: true,
  },

  // 399 元 / 30 天 深度体验包 (与试用**连续**: labour 不倒退, 另加合同 + 税务)
  TRIAL_99: {
    code: 'TRIAL_99',
    name: '399 元深度体验包',
    tagline: '30 天劳动 + 合同 + 税务, 约 ¥13/天',
    amountCents: 39900,   // 399 元, env PRICE_TRIAL_99_CNY 可覆盖
    durationDays: 30,
    description: '众泉咨询法商宝典 30 天深度体验 (劳动用工 + 合同 + 税务合规审核)',
    access: ['labour', 'contract', 'tax'],
    methodology: false,
    aiCaseAnalysis: false,
    prioritySupport: false,
    highlight: true,
    enabled: true,
  },

  // 2980 元/年 标准版 (全模块 + 要素式诉状, 无行业方法论量化)
  ANNUAL_3000: {
    code: 'ANNUAL_3000',
    name: '标准年包',
    tagline: '合规审核 + 财务模型 + 要素式诉状, 全年无忧',
    amountCents: 298000,  // 2980 元, env PRICE_ANNUAL_3000_CNY 可覆盖
    durationDays: 365,
    description: '众泉咨询法商宝典 标准年包 (全模块合规审核 + 财务模型 + 要素式诉状)',
    access: ['labour', 'contract', 'tax', 'finance', 'legal'],
    methodology: false,      // ← 核心差异: 不含量化
    aiCaseAnalysis: false,
    prioritySupport: false,
    enabled: true,
  },

  // 4980 元/年 专业版 (含行业方法论量化 + AI 案件分析 + 优先客服)
  ANNUAL_5000: {
    code: 'ANNUAL_5000',
    name: '专业年包',
    tagline: '风险折算成营收和利润, 决策有据',
    amountCents: 498000,  // 4980 元, env PRICE_ANNUAL_5000_CNY 可覆盖
    durationDays: 365,
    description: '众泉咨询法商宝典 专业年包 (含量化服务 + AI 案件分析 + 优先客服)',
    access: ['labour', 'contract', 'tax', 'finance', 'legal'],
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

/**
 * 该档位是否开放某个功能 slug —— **权限判定的唯一纯函数**
 *
 * ⚠ 2026-12-09 第三十八版: 分档开放的核心。
 *   以前 hasModuleAccess() 直接 `return true`(有订阅就给全部),
 *   于是「按档位开放」根本不存在 —— 改 plans.ts 完全无效。
 *   现在: 判定 = getPlan(planCode).access.includes(slug)。
 *
 * ⚠ 纯函数、不依赖 prisma → 守卫可以**编译后真跑**,
 *   直接比对「定价页印的勾」与「实际判定的结果」, 两者分叉即报红。
 */
export function planAllowsAccess(plan: Plan, slug: string): boolean {
  return plan.access.includes(slug as AccessSlug);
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
