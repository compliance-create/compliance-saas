// =====================================================
// 财务模型 · 六行业适配表 (2026-11-15)
// =====================================================
// 数据来源: 《中国移动财务模型逻辑架构与跨行业建模方法论》(2026-11-12)
//   - 6.1 表 6-1「四层输入的替换清单」  → LAYER_REPLACEMENT
//   - 6.2 表 6-2「六类行业的驱动替换方案」→ FINANCE_INDUSTRIES
//   - 6.5「移植时最容易被忽略的五个细节」  → PORTING_NOTES
//
// ⚠ 这份文件是**方法论原文的结构化落地**, 不是平台自己发明的行业规则:
//   - 收入驱动树、关键科目、特别注意 三列都是表 6-2 的原文,
//     只做了「拆句 + 映射到科目字典 key」两件事, 没有加任何平台没写过的规则。
//   - 模板(drivers)只给**量/价口径说明**, 不填任何数字 ——
//     平台不编数, 量价必须用户自己填(和「收入驱动线」面板同一纪律)。
//
// ⚠ 与 src/lib/industries.ts 的区别(两处「行业」不是一回事, 别混):
//   - src/lib/industries.ts = **营销落地页**的行业(餐饮/零售/专业服务/科技/建筑/制造),
//     面向小微企业获客, 内容是获客文案。
//   - 本文件 = **财务建模方法论**的行业(电信/零售快消/制造/房地产/互联网SaaS/公用事业),
//     内容是建模口径与驱动方案。
//   两份清单的行业名有重叠(零售、制造业), 但用途完全不同。
//
// ⚠ 金融业(银行/保险)方法论明确写了「本模型不适用于金融业」,
//   所以**不作为可选项**, 只在 FINANCE_NOTES 里如实告知。
// =====================================================
// 科目条数一律从科目字典本身取(FINANCE_ACCOUNTS.length), 不写死数字 ——
// 2026-12-01 这里原写着「60 余项」, 实测只有 58 项, 写死的数字必然漂。
import { FINANCE_ACCOUNTS } from './accounts';

/** 六个可适配的行业 */
export const FINANCE_INDUSTRY_SLUGS = [
  'telecom',
  'retail',
  'manufacturing',
  'realestate',
  'internet',
  'utility',
] as const;

export type FinanceIndustrySlug = (typeof FINANCE_INDUSTRY_SLUGS)[number];

/** 行业选项 = 六个行业 + 通用(不指定) */
export type FinanceIndustryOption = FinanceIndustrySlug | 'generic';

/** 是否是合法的行业 slug */
export function isIndustrySlug(v: unknown): v is FinanceIndustrySlug {
  return typeof v === 'string' && (FINANCE_INDUSTRY_SLUGS as readonly string[]).includes(v);
}

/** 行业选项(含通用)是否合法 */
export function isIndustryOption(v: unknown): v is FinanceIndustryOption {
  return v === 'generic' || isIndustrySlug(v);
}

/**
 * 行业驱动线建议 → 空的驱动线行
 *
 * ⚠ **只写名称与期间系数, 不写量与价** —— 平台不编数。
 *   量与价必须用户按自己业务填; 没填全的线引擎不参与计算
 *   (见 FinanceRevenueLinesPanel 的口径说明)。
 *
 * @param drivers 该行业的驱动线建议
 * @param existingNames 已有驱动线的名称(同名的不重复加)
 */
export function buildTemplateLines(
  drivers: Array<{ name: string; periodFactor: number }>,
  existingNames: string[],
): Array<{ name: string; periodFactor: number }> {
  const seen = new Set(existingNames);
  const out: Array<{ name: string; periodFactor: number }> = [];
  for (const d of drivers) {
    if (seen.has(d.name)) continue;
    seen.add(d.name);
    out.push({ name: d.name, periodFactor: d.periodFactor });
  }
  return out;
}

// =====================================================
// 哪些科目直接参与预测外推
// =====================================================

/**
 * 引擎外推**直接使用**的资产负债表科目
 *
 * ⚠ 这份名单按引擎代码的实际行为列(不是拍脑袋):
 *   引擎用这些科目做「期末余额 = 驱动基数 × 占用率」「期初 + 资本开支 − 折旧 = 期末」
 *   「期初有息负债 × 利率」这类外推。
 *   行业适配检查靠它区分两种缺失:
 *     - 缺了会**让预测失真**(直接参与外推) → warn
 *     - 缺了只是**资产负债勾稽对不上**(只进合计) → info
 *
 * ⚠ 放在这里而不是 engine.ts, 是为了让**展示层也能用**而不必把整个引擎
 *   (60KB, 客户端组件会打进包里)拖进前端 bundle。
 *
 * ⚠ 这份名单会跟引擎漂移 —— 所以有单测盯着:
 *   tests/unit/finance-industry.test.cjs 会扫引擎源码, 断言名单里的每个 key
 *   确实被引擎引用过。引擎改了科目而这里没改, 单测会红。
 */
export const INDUSTRY_FORECAST_INPUT_KEYS = new Set<string>([
  'accounts_receivable',
  'inventory',
  'accounts_payable',
  'fixed_assets',
  'short_term_debt',
  'long_term_debt',
]);

// =====================================================
// 行业条目
// =====================================================

/**
 * 一条驱动线建议(可一键套用到「收入驱动线」面板)
 *
 * ⚠ 只描述**量与价分别是什么**, 不给数字:
 *   平台不编数 —— 用户按自己业务填量与价, 引擎只负责算。
 */
export interface IndustryDriverTemplate {
  /** 驱动线名称(套用后写在第一列, 用户可改) */
  name: string;
  /** 量的口径(填到「基期量」那一列) */
  qtyHint: string;
  /** 价的口径(填到「基期价」那一列) */
  priceHint: string;
  /** 期间系数建议: 把「量 × 价」换算成年度 */
  periodFactor: number;
  /** 口径说明 / 来源出处 */
  note: string;
}

/** 关键科目(替换): 映射到科目字典的 key, 引擎能据此检查「该录的录了没」 */
export interface IndustryKeyAccount {
  /** 科目字典 key(src/lib/finance/accounts.ts) */
  key: string;
  /** 方法论原文对该科目的说明 */
  note: string;
}

export interface FinanceIndustry {
  slug: FinanceIndustrySlug;
  /** 中文行业名(方法论表 6-2 的「行业」列) */
  name: string;
  /** 方法论表 6-2「收入驱动树(P1 替换)」原文 */
  revenueTree: string;
  /** 拆成可套用的驱动线建议 */
  drivers: IndustryDriverTemplate[];
  /** 方法论表 6-2「关键科目替换」 */
  keyAccounts: IndustryKeyAccount[];
  /** 方法论表 6-2「特别注意」原文 */
  cautions: string[];
}

/**
 * 六个行业(方法论 6.2 表 6-2)
 *
 * ⚠ 原文有 7 行, 其中「银行 / 保险(金融业)」明确标注本模型不适用,
 *   因此这里只保留 6 个可用行业, 金融业的说明见 FINANCE_NOTES。
 */
export const FINANCE_INDUSTRIES: FinanceIndustry[] = [
  {
    slug: 'telecom',
    name: '电信 / 通信',
    revenueTree: 'ARPU × 用户数 × 12；DOU × ARPU；家庭宽带 ARPU × 渗透率',
    drivers: [
      {
        name: '移动用户数 × ARPU',
        qtyHint: '移动用户数(户)',
        priceHint: 'ARPU(元/户/月)',
        periodFactor: 12,
        note: '方法论原文「ARPU × 用户数 × 12」; 期间系数 12 把月度 ARPU 换算成年度。',
      },
      {
        name: '家庭宽带用户数 × ARPU',
        qtyHint: '家庭宽带用户数(户)',
        priceHint: '家庭宽带 ARPU(元/户/月)',
        periodFactor: 12,
        note:
          '方法论原文是「家庭宽带 ARPU × 渗透率」; 这里换成等价的「用户数 × ARPU」口径 —— ' +
          '渗透率 × 可覆盖用户数 = 实际用户数, 与表 6-2 原式同义, 但更贴合平台的「量 × 价」录入方式(属等价换算, 不是原文照抄)。',
      },
    ],
    keyAccounts: [
      { key: 'lease_liability', note: '租赁负债(铁塔)' },
      { key: 'right_of_use_assets', note: '使用权资产占比高' },
      { key: 'fixed_assets', note: '资本开支以固定资产为主' },
      { key: 'construction_in_progress', note: '资本开支以在建工程为主' },
    ],
    cautions: [
      '毛利率受折旧政策主导。',
      '资本开支以固定资产 + 在建工程为主。',
    ],
  },
  {
    slug: 'retail',
    name: '零售 / 快消',
    revenueTree: '门店数 × 坪效 × 同店增速；客单价 × 购买频次',
    drivers: [
      {
        name: '门店数 × 坪效',
        qtyHint: '门店数(家)',
        priceHint: '坪效(元/㎡/年)',
        periodFactor: 1,
        note:
          '方法论原文「门店数 × 坪效 × 同店增速」; 同店增速填在「量年增长」那一列。' +
          '坪效本身已是年度口径, 期间系数填 1。',
      },
      {
        name: '订单数 × 客单价',
        qtyHint: '订单数(笔/年)',
        priceHint: '客单价(元/笔)',
        periodFactor: 1,
        note: '方法论原文「客单价 × 购买频次」; 这里写成等价的「订单数 × 客单价」口径(购买频次 × 客单价 × 客户数 = 订单数 × 客单价)。',
      },
    ],
    keyAccounts: [
      { key: 'inventory', note: '存货(周转率驱动, 成本分母)' },
      { key: 'prepaid', note: '预付账款' },
      { key: 'accounts_payable', note: '应付账款' },
    ],
    cautions: [
      '存货周转率必须以营业成本为分母。',
      '加盟模式下收入与门店数非线性。',
    ],
  },
  {
    slug: 'manufacturing',
    name: '制造业',
    revenueTree: '销量 × 单价 × 产能利用率；分产品线拆解',
    drivers: [
      {
        name: '产品线销量 × 单价',
        qtyHint: '该产品线年销量(件/台/吨)',
        priceHint: '不含税单价(元/件)',
        periodFactor: 1,
        note: '方法论原文「销量 × 单价 × 产能利用率」; 产能利用率不是「量」, 它影响的是销量能到多少 —— 填在「量年增长」那一列作为增长约束。',
      },
    ],
    keyAccounts: [
      { key: 'inventory', note: '存货(原材料 / 在产 / 成品)' },
      { key: 'notes_payable', note: '应付票据(票据贴现)' },
      { key: 'fixed_assets', note: '固定资产周转率' },
    ],
    cautions: [
      '营运资金占比高, ΔWC 对 FCF 冲击大。',
      '票据池操作需单独建模。',
    ],
  },
  {
    slug: 'realestate',
    name: '房地产',
    revenueTree: '签约面积 × 均价 × 交付节奏；结转收入 = 前期销售结转',
    drivers: [
      {
        name: '签约面积 × 均价',
        qtyHint: '当期签约面积(㎡)',
        priceHint: '销售均价(元/㎡)',
        periodFactor: 1,
        note: '方法论原文「签约面积 × 均价 × 交付节奏」; 面积已是年度口径, 期间系数填 1。',
      },
    ],
    keyAccounts: [
      { key: 'contract_liability', note: '合同负债(已售未结)' },
      { key: 'inventory', note: '存货(开发产品)' },
      { key: 'accounts_receivable', note: '预收账款(字典里与合同负债同一科目)' },
    ],
    cautions: [
      '收入确认滞后于销售, 量价拆解需拆为「销售」与「结转」两条线。',
      '周转率含义与常规行业不同。',
    ],
  },
  {
    slug: 'internet',
    name: '互联网 / SaaS',
    revenueTree: '付费客户数 × ARPU；MAU × 变现率；续费率 × 期初 ARR',
    drivers: [
      {
        name: '付费客户数 × ARPU',
        qtyHint: '付费客户数(家)',
        priceHint: 'ARPU(元/家/月)',
        periodFactor: 12,
        note: '方法论原文「付费客户数 × ARPU」; 月度 ARPU 用期间系数 12 换算成年度。',
      },
      {
        name: 'MAU × 变现率',
        qtyHint: 'MAU(万用户)',
        priceHint: '变现率(元/用户/年)',
        periodFactor: 1,
        note: '方法论原文「MAU × 变现率」; 变现率按年口径填, 期间系数填 1。',
      },
    ],
    keyAccounts: [
      { key: 'contract_liability', note: '合同负债(递延收入)' },
      { key: 'intangible_assets', note: '无形资产(资本化研发)' },
      { key: 'deferred_tax_asset', note: '递延所得税资产' },
    ],
    cautions: [
      '研发资本化比例决定无形资产规模与摊销节奏。',
      '递延收入是核心营运资金项。',
    ],
  },
  {
    slug: 'utility',
    name: '公用事业 / 电力',
    revenueTree: '上网电量 × 上网电价；装机容量 × 利用小时 × 容量电价',
    drivers: [
      {
        name: '上网电量 × 上网电价',
        qtyHint: '上网电量(万千瓦时/年)',
        priceHint: '上网电价(元/千瓦时)',
        periodFactor: 1,
        note: '方法论原文「上网电量 × 上网电价」; 电量按年度口径填, 期间系数填 1。',
      },
    ],
    keyAccounts: [
      { key: 'fixed_assets', note: '固定资产(在建工程占比极高)' },
      { key: 'construction_in_progress', note: '在建工程' },
      { key: 'long_term_debt', note: '长期借款(重负债)' },
    ],
    cautions: [
      '需引入「有息负债 + 利息资本化」。',
      '折旧年限长(20-30年), W 窗口应取更长。',
      '财务费用是主要利润驱动。',
    ],
  },
];

/** 取行业条目; 传入 'generic' 或非法值返回 null */
export function getIndustry(slug: unknown): FinanceIndustry | null {
  if (!isIndustrySlug(slug)) return null;
  return FINANCE_INDUSTRIES.find((i) => i.slug === slug) ?? null;
}

/** 行业选项(下拉框用) */
export const FINANCE_INDUSTRY_OPTIONS: Array<{ value: FinanceIndustryOption; label: string }> = [
  { value: 'generic', label: '通用(不指定行业)' },
  ...FINANCE_INDUSTRIES.map((i) => ({ value: i.slug as FinanceIndustryOption, label: i.name })),
];

// =====================================================
// 通用层: 换行业时真正要换的东西 (方法论 6.1 表 6-1)
// =====================================================

export interface LayerReplacement {
  /** 层代号 */
  layer: string;
  /** 源模型里是什么 */
  content: string;
  /** 换行业时的动作 */
  action: string;
  /** 工作量(方法论原文) */
  effort: string;
  /** 平台里对应哪个东西 */
  platform: string;
}

/**
 * 方法论 6.1 表 6-1(四层输入的替换清单)
 *
 * ⚠ 前四列是方法论原文; 「平台对应」这一列是**平台自己的映射** ——
 *   把方法论的「层」对应到平台真实存在的功能上(录入表 / 预测假设 / 收入驱动线 / 科目字典),
 *   方便用户知道自己该在哪操作。不新增任何建模规则。
 */
export const LAYER_REPLACEMENT: LayerReplacement[] = [
  {
    layer: 'L1 数据层',
    content: '表1 原始资产负债表、表2 原始利润表、表3 原始现金流量表',
    action: '换入目标公司的历史财报数据, 按同样的科目顺序录入',
    effort: '高（取决于数据整理量）',
    platform: '录入数据(Excel 导入 / 手动录入)',
  },
  {
    layer: 'L2 假设层',
    content: '表3 基本比率假设表的 48 行比率',
    action: '逐行确认「该科目在目标行业是否存在、比率口径是否适用」; 不存在的行删掉, 新增行业特有比率',
    effort: '中（最关键的智力投入）',
    platform: '预测假设(引擎已按历史倒推, 可手工覆盖)',
  },
  {
    layer: 'L3 驱动层',
    content: '表4 收入预测表的量价拆解',
    action: '按目标行业的业务逻辑重建收入驱动树(这是最具行业特征的部分)',
    effort: '高',
    platform: '收入驱动线(量价拆解)',
  },
  {
    layer: 'L4 科目层',
    content: '表1 营运资金表 16 个块、表2 长期投融资 12 个块、表2（副）5 个块、表5 3 个块、表9 7 个块',
    action: '按目标公司的科目结构增删块; 每个块内部公式完全复用',
    effort: '中（复制粘贴为主）',
    platform: `录入科目(科目字典 ${FINANCE_ACCOUNTS.length} 项, 按五张表分组)`,
  },
  {
    layer: '骨架（不动）',
    content: '表6 预测利润表、表7 预测资产负债表、表8 自由现金流表、表10 估值表',
    action: '仅在符号约定与口径上按第五章建议规范化',
    effort: '低',
    platform: '引擎三表联动(预测利润表 / 预测资产负债表 / 现金流量表)',
  },
];

// =====================================================
// 移植细节 (方法论 6.5)
// =====================================================

export interface PortingNote {
  title: string;
  detail: string;
  /** 平台是否已经处理掉 */
  handled: boolean;
}

/**
 * 方法论 6.5「移植时最容易被忽略的五个细节」
 *
 * ⚠ 「平台是否已处理」是**按平台代码实际行为**判定的, 不是按方法论说的:
 *   - 符号约定: src/lib/finance/accounts.ts 明确写了「收入/收益类正、成本费用类正、财务费用保留原符号」
 *   - 周转率分母: engine.ts 的 invRatioHist 用 cogs 做分母, 其余占用率用 revenue
 *   - 列偏移: 平台的录入表统一「标签列 + 年份列」布局
 *   - 死行: serialize.ts 的 sanitizeValues 挡掉 null/空串; 引擎用 safeDiv 返回 null
 *   - 滚动窗口: 引擎支持 window 假设, 默认 min(5, 历史年数) —— 需人工确认
 */
export const PORTING_NOTES: PortingNote[] = [
  {
    title: '列偏移',
    detail: '源模型表3/表4 的年份列比其余表右移一列, 跨表引用要 +1, 极易出错。平台统一「标签列 + 年份列」布局, 不存在这个问题。',
    handled: true,
  },
  {
    title: '符号约定',
    detail: '源模型里「历史正、预测负」两套并存。平台统一为「收入/收益类填正数、成本费用类填正数金额」, 只有财务费用保留原符号(负数 = 净利息收入)。',
    handled: true,
  },
  {
    title: '滚动窗口长度',
    detail: '源模型 W=5 / 3 / 2 三种并存, 个别行在第二年会冻结窗口。平台的预测假设里可以自己设窗口(默认取 min(5, 历史年数)), 需要按行业确认。',
    handled: false,
  },
  {
    title: '周转率分母',
    detail: '源模型存货用营业成本、其余用营业收入, 批量套用会算错。平台已按这个口径实现: 存货占用率分母是营业成本, 应收/应付占用率分母是营业收入。',
    handled: true,
  },
  {
    title: '比率引用的死行',
    detail: '源模型有多行指向空区间, 会产生 #DIV/0!。平台的清洗层会挡掉空值, 引擎除法一律返回 null 而不是报错。',
    handled: true,
  },
];

/** 方法论原文里的「不适用」说明(金融业) */
export const FINANCE_NOTES: string[] = [
  '银行 / 保险(金融业)不在适配范围内 —— 方法论明确「本模型不适用于金融业」: 三表结构与周转率逻辑完全不同, 需另建模型。',
  '选行业只是给建模口径建议, 不代表平台会替业务做判断; 量、价、增长率都仍然由你自己填。',
  '行业适配表来自《跨行业建模方法论》第六章, 是通用指引; 实际套用时仍需结合你公司自己的披露口径与业务模式逐项确认。',
];
