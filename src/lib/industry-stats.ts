// =====================================================
// 行业口径的清单统计 (2026-12-07 第三十五版)
// =====================================================
//
// 这个文件干什么:
//   把「一份审核清单」按行业拆成 **每个行业各自的统计数字**
//   (通用项数 / 本行业专属项数 / 合计 / 高中低风险分布),
//   供模块页顶部计卡片使用。
//
// ⚠⚠⚠ **为什么必须抽成纯函数**(而不是在页面里现算):
//   2026-12-07 线上真实投诉: 「选不同行业时, 专属审核点数字没有变化」。
//   根因**不是**数据没按行业分 —— 数据库里 6 个行业的专属项数确实不同
//   (餐饮 8 / 商贸零售 9 / 专业服务 8 / 科技 8 / 建筑劳务 10 / 制造加工 11),
//   而是**统计卡片是服务端组件**: 它按 URL query / cookie / 用户资料里的行业算,
//   而页面上的「所属行业」下拉框只是个**客户端 state** —— 改它不会让服务端重算。
//   → 于是「用户选 A、页面显示 B」。
//
//   修法(第三十五版): 服务端**一次**把**所有行业**的统计都算好传下去,
//   客户端下拉框切换时**就地**换数字 —— 不需要刷新页面, 也就不再有两个真相。
//   而「选哪个行业」的决定权收敛到一个纯函数里, 可以脱离数据库直接测。
//
// ⚠⚠⚠ **口径必须与「点开始审核后真正加载的清单」严格一致**:
//   审核清单按 `industryItemWhere(code)` = { industryScope: { in: ['', code] } } 加载;
//   这里的合计 = 通用项 + 该行业专属项 —— 两者必须**逐项相等**, 否则又是
//   「页面写 87 项、审核页只有 86 项」那种坑。
//   → 所以这里**必须用与 industryItemWhere 完全一样的精确匹配**:
//     ⚠ 不能用 normalizeIndustryCode —— 它会把历史别名 'food' 映射成 'catering',
//       于是统计说 8 项、而审核页(in 列表里没有 'food')只加载 7 项 → 数字对不上。
//       (2026-12-07 实测生产库 industryScope 只有 '' 与 6 个合法码, 没有别名;
//        但口径不能靠「现在恰好没有脏数据」来保证。)
//   → 守卫里有专条判据核这个等式(拿真实的 industryItemWhere 逐个行业对账)。
// =====================================================
// ⚠ normalizeIndustryCode 在本文件里只有**一个**用处: `statsForIndustry` 的
//   **选择侧**归一(用户选了旧名 'food' → 按 'catering' 显示)。
//   ⚠ 它**不能**用在 `buildIndustryStats` 的**数据侧** —— 那里必须精确匹配,
//     否则统计会比审核页多报(见上面那段说明)。
// =====================================================
import { INDUSTRY_CODES, normalizeIndustryCode } from './industry-codes';

/** 一个行业口径下的统计数字 */
export type IndustryStats = {
  /** 通用项数(所有行业都一样) */
  general: number;
  /** 该行业的专属项数 */
  industry: number;
  /** 合计 = general + industry(= 该行业真正会加载的清单长度) */
  total: number;
  /** 该行业口径下 HIGH 的项数 */
  high: number;
  /** 该行业口径下 MID 的项数 */
  mid: number;
  /** 该行业口径下 LOW 的项数 */
  low: number;
};

/** 每个行业一份统计 */
export type StatsByIndustry = Record<string, IndustryStats>;

/** 统计需要的最小字段集 */
export type StatsItem = {
  industryScope?: string | null;
  riskLevel?: string | null;
};

const EMPTY: IndustryStats = { general: 0, industry: 0, total: 0, high: 0, mid: 0, low: 0 };

/**
 * 把一份清单拆成**每个行业**的统计。
 *
 * ⚠ 归属规则(与 `industryItemWhere` 的 `{ in: ['', code] }` 精确匹配**逐字一致**):
 * - `industryScope` 为空 → **通用项**, 进所有行业的 general;
 * - `industryScope` **精确等于**某个白名单行业码 → 只进**那个**行业的 industry;
 * - `industryScope` 是**其它任何值**(历史别名 'food' / 'general' / 脏数据) →
 *   **两边都不进**。
 *   因为审核清单按 `{ in: ['', code] }` 加载, 认不出的 scope **本来就不会出现在
 *   任何审核里** —— 把它算进统计, 就会让「页面写的数」大于「审核页的项数」。
 *   ⚠ 这里**不做别名归一**: 归一('food'→'catering')会让统计比审核页多算。
 *   → 认不出的 scope 由守卫单独判红(不许静默丢项, 也不许悄悄多算)。
 *
 * @param items 该模块的**全部**审核项(不是只有当前行业的)
 */
export function buildIndustryStats(items: StatsItem[]): StatsByIndustry {
  const stats: StatsByIndustry = {};
  // 各行业的专属项, 先攒着, 最后再与通用项合并
  const own: Record<string, { total: number; high: number; mid: number; low: number }> = {};
  for (const code of INDUSTRY_CODES) {
    stats[code] = { ...EMPTY };
    own[code] = { total: 0, high: 0, mid: 0, low: 0 };
  }
  let generalTotal = 0;
  let generalHigh = 0;
  let generalMid = 0;
  let generalLow = 0;
  for (const it of items || []) {
    const scope = (it.industryScope ?? '').trim();
    const risk = (it.riskLevel ?? '').trim().toUpperCase();
    if (scope === '') {
      // ---- 通用项: 进**所有**行业的 general ----
      generalTotal++;
      if (risk === 'HIGH') generalHigh++;
      else if (risk === 'MID') generalMid++;
      else if (risk === 'LOW') generalLow++;
      continue;
    }
    // ---- 行业专属项: 只进**它自己**那个行业 ----
    // ⚠⚠ 精确匹配, 不做 normalizeIndustryCode 归一:
    //   industryItemWhere 用的是 `{ in: ['', code] }` —— 'food' 不在 'catering' 的
    //   in 列表里, 所以审核页**不会**加载 'food' 的行。
    //   若这里把 'food' 归一成 'catering' 计入, 页面就比审核页多报一项。
    // ⚠⚠ 'general' 也要排除: industryItemWhere('general') 只返回 { in: [''] }
    //   —— scope 为 'general' 的行**任何行业都不会加载**, 算进专属就是虚增。
    if (scope === 'general') continue;
    if (!Object.prototype.hasOwnProperty.call(own, scope)) continue;
    const g = own[scope];
    g.total++;
    if (risk === 'HIGH') g.high++;
    else if (risk === 'MID') g.mid++;
    else if (risk === 'LOW') g.low++;
  }
  for (const code of INDUSTRY_CODES) {
    const o = own[code];
    stats[code] = {
      general: generalTotal,
      industry: o.total,
      total: generalTotal + o.total,
      high: generalHigh + o.high,
      mid: generalMid + o.mid,
      low: generalLow + o.low,
    };
  }
  return stats;
}

/**
 * 取某个行业该显示的统计。
 *
 * ⚠ 认不出来的行业一律回落到 'general' —— 与 `normalizeIndustryCode` 同一口径。
 * ⚠ 取不到(比如 stats 里没这个 key)时返回一个**全 0**的兜底,
 *   绝不返回**别的行业**的数字(那会让用户看到张冠李戴的数)。
 */
export function statsForIndustry(stats: StatsByIndustry, code: string | null | undefined): IndustryStats {
  const key = normalizeIndustryCode(code);
  return stats[key] ?? { ...EMPTY };
}

/** 这个行业口径下有没有「行业专属项」—— 决定卡片是 4 张还是 5 张 */
export function hasIndustryItems(stats: IndustryStats): boolean {
  return stats.industry > 0;
}
