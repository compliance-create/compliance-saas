// =====================================================
// 逐项「计算依据（量化公式）」的类型契约 (quant-basis-types.ts)
// =====================================================
//
// ⚠ 2026-12-03(第二十四版) 新增。背景: 用户发现报告里**每一项**的
//   「量化影响」栏都印着「合同合规风险识别项(定性), 未配置量化公式, 不计入金额估算」
//   (劳动/合同/税务三模块的定性规则文案, 见 impact-engine.ts 的
//   industry_qualitative / labour_qualitative / contract_qualitative / tax_qualitative)。
//   看上去就是**公式漏配了**。
//
// ⚠ 本文件只放**类型**, 不放任何公式文本 ——
//   公式文本按模块分文件登记(见 src/lib/data/quant-basis-<module>.ts):
//     labour  : src/lib/data/quant-basis-labour.ts
//     contract: src/lib/data/quant-basis-contract.ts
//     tax     : src/lib/data/quant-basis-tax.ts
//   引擎在 src/lib/quant-basis.ts。
//
// ⚠ 三类公式(kind) —— 分类的**唯一判据**是「该项引的法条本身有没有可乘的金额标准」:
//   ① 'statutory'     法条直接规定金额倍数/上限 → 公式 = 基数 × 法定系数
//                       (例: 《劳动法》第44条 加班费 150%/200%/300%)
//   ② 'self-reported' 法条只规定义务、**没有**法定倍数, 但敞口能按
//                       「人数 × 金额 × 时长」计量 → 公式 = 基数相乘,
//                       基数由企业自报, 报告须标注「基数来源: 企业自报」
//   ③ 'recognition'   法条既无倍数、敞口也无法按人数×金额×时长计量
//                       (程序性/管理性/禁止性规范) → **不折算金额**,
//                       但公式必须写清「判定式 + 敞口计量路径」, 不许留空
//
// ⚠ 为什么第③类也要写公式:
//   「未配置量化公式」= 看起来像**漏配**(是坑);
//   「不折算金额 —— 依据《X法》第N条, 敞口按实际发生额计量」= 明确的**设计选择**。
//   两者对客户的意义完全不同。守卫会把前者判红。
// =====================================================

/** 公式类型 */
export type QuantKind = 'statutory' | 'self-reported' | 'recognition';

/** 公式里用到的���个基数 */
export type QuantTerm = {
  /** 基数键: from='answer' 时必须是该项 answerSchema 里声明过的键; from='assumption' 时见下方白名单 */
  key: string;
  /** 中文标签 —— 会出现在公式文本里, 也是报告里代入值的前缀 */
  label: string;
  /** 单位: 元 / 人 / 月 / 年 / 小时 / 天 / 比例 */
  unit: string;
  /** 基数来源 */
  from: 'answer' | 'assumption';
  /**
   * 数值缩放: 原值乘以 scale 才是公式里用的值。
   *   - 金额类原值存在**分**, 要换算成**元** → scale = 0.01
   *   - 人数/时长/比例 → scale = 1
   */
  scale?: number;
};

/** 逐项计算依据登记条目 */
export type QuantBasisEntry = {
  /** 模块: labour | contract | tax */
  module: 'labour' | 'contract' | 'tax';
  /** 章节号 —— 必须与该项清单的 chapter 一致 */
  chapter: string;
  /** 章内序号 —— 必须与该项清单的 orderIndex 一致 */
  orderIndex: number;
  /** 公式类型 */
  kind: QuantKind;
  /**
   * 客户可见的**具体量化公式**(不带代入值)。
   *
   * ⚠ 硬性格式要求(守卫机械校验, 不是靠人读):
   *   · kind='statutory' / 'self-reported':
   *       必须含至少一个 `{key}` 占位、至少一个「×」、且必须出现该项 legalBasis 里的**原文**法条。
   *   · kind='recognition':
   *       必须以「不折算金额」开头, 必须含「实际发生额」, 且必须出现该项 legalBasis 里的**原文**法条。
   *   · 三类都**不许**出现「未配置量化公式」/「未挂载量化规则」/「按风险等级粗估」。
   */
  formula: string;
  /** 公式用到的基数; formula 里的 {key} 占位必须与这里的 key 一一对应 */
  terms: QuantTerm[];
  /**
   * 计算式 —— 只允许 `t0`~`tN`(terms 的下标) 与数字 + `+` `-` `*` `(` `)`。
   * ⚠ 引擎用自写的受限解析器求值, **不 eval**。
   *   kind='recognition' 时必须是 null(不折算金额)。
   */
  expr: string | null;
  /** 敞口类别 —— 同一笔敞口的多项共用同一个 key */
  exposureKey: string;
  /**
   * 是否是该项敞口的**单点承载项**(计入报告总额)。
   * ⚠ 纪律: 同一个 exposureKey 下**有且仅有一个** carrier=true。
   *   多项都算一遍 → 同一笔敞口被乘 N 次(合同模块历史上踩过这个坑)。
   */
  carrier: boolean;
  /** 依据法条 —— 必须逐条来自该项清单自身的 legalBasis, **不许新增法条** */
  legalBasis: string[];
  /**
   * 本项**新增**的输入字段(会写进 answerSchema)。
   *
   * ⚠ 为什么公式登记表能带字段:
   *   基数得有个输入口, 用户才填得进去。而清单文件(src/lib/data/*-items.ts)
   *   是**清单内容**的源, 不该被量化口径污染 —— 所以新增字段由登记表自己声明,
   *   seed 合并时**只补不覆盖**(清单里已有的字段一律以清单为准)。
   *   守卫会核对: terms 里 from='answer' 的 key, 要么本来就在 answerSchema 里,
   *   要么出现在本字段表里 —— 不许有「公式要用但没入口」的基数。
   */
  fields?: Record<
    string,
    {
      type: 'number';
      label: string;
      min?: number;
      max?: number;
      step?: number;
      hint?: string;
    }
  >;
  /** 口径说明(可选): 为什么这样算 / 为什么并入别项 */
  note?: string;
};

/**
 * from='assumption' 时允许的基数键白名单。
 * ⚠ 只有这两个 —— 行业假设里确实有的字段(deriveAssumptions 产出的 headcount / avgSalaryCents)。
 *   绝不许从 assumption 里取不存在的字段(那会算出一个空值乘积)。
 */
export const QUANT_ASSUMPTION_TERMS = {
  /** 用工总人数(人) */
  headcount: { label: '用工总人数', unit: '人', scale: 1 },
  /** 人均月工资(元) */
  avgSalaryCents: { label: '人均月工资', unit: '元', scale: 0.01 },
} as const;

/** 引擎求值结果 */
export type QuantEvaluation = {
  kind: QuantKind;
  /** 公式模板(原样) */
  formula: string;
  /** 代入实际值后的式子 —— 缺基数的位置写「未填」 */
  substituted: string;
  /** 算出的金额(分); kind='recognition' 或缺基数时恒为 0 */
  amountCents: number;
  /** 缺失的基数键 */
  missing: string[];
  /** 是否计入报告总额 */
  carrier: boolean;
  /** 敞口类别 */
  exposureKey: string;
  /** 基数来源说明(客户可见) */
  sourceNote: string;
};
