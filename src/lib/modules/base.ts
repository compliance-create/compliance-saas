// =====================================================
// 模块抽象: 所有模块(劳动/合同/未来税法)都实现这个接口
// 加新模块只需: 1) 新建 lib/modules/<slug>.ts
//              2) 在 lib/modules/registry.ts 注册
//              3) 提供内容 JSON (data/<slug>-items.ts)
// =====================================================

export type ModuleDefinition = {
  slug: string;
  name: string;
  category: string;
  description: string;
  iconName: string;
  orderIndex: number;
  enabled: boolean;
};

export type ChecklistItemSeed = {
  chapter: string;
  chapterTitle: string;
  orderIndex: number;
  title: string;
  keyPoints: string;
  legalBasis: string[];
  riskLevel: 'HIGH' | 'MID' | 'LOW';
  impactKey?: string;
  /**
   * 行业归属 (2026-11-27 行业风险类型化改造):
   *   '' / 不填 = 通用项 —— 所有行业都显示(现有 79 项都是通用项, 一条不删)
   *   'catering' 等 = 该行业专属项 —— 只在选了那个行业的审核里出现
   *
   * ⚠ 为什么是**单值**而不是数组:
   *   1) 一条审核项只归一个行业, 文案要针对行业定制
   *      (「餐饮门店的排班」和「制造车间的排班」不是同一回事);
   *   2) 单值可直接走 Prisma 索引 where: { industryScope: { in: ['', code] } },
   *      不会像 contains 那样把 'retail' 误匹配成 'retailer'。
   *
   * ⚠ 合法取值见 src/lib/industry-codes.ts 的 INDUSTRY_CODES,
   *   不在白名单里的值会被守卫判红。
   */
  industryScope?: string;
  answerSchema: Record<string, unknown>;
};
