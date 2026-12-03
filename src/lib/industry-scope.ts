// =====================================================
// 行业专属审核项: 分区与排序 (2026-11-27)
// =====================================================
// 背景:
//   2026-11-27 之前, 6 个行业落地页点进「开始劳动用工合规审核」后,
//   审核清单 **79 项完全一样** —— industryCode 只参与算钱, 从不参与清单筛选。
//   现在通用 79 项一条不删, 另加 54 项行业专属项, 用 industryScope 字段区分,
//   审核页 / 报告页 / PDF / DOCX 统一按「行业专属 + 通用」两段呈现。
//
// ⚠ 为什么把这些逻辑抽成一个纯函数文件:
//   审核页、报告页、PDF 导出、DOCX 导出**四处**都要做同一件事
//   (过滤 → 分区 → 排序)。四处各写一遍, 迟早会出现「页面按行业分了、
//   导出没分」这种对不上的情况。纯函数 → 可以脱离数据库直接跑测试。
//
// ⚠ 排序为什么必须用「数值」比较章节号:
//   AuditRunner 侧边栏按章节分组排序, 报告页按章节排序。
//   章节号是字符串 ('1' ~ '30'), 用字符串比较会得到
//   '1','10','11','12','2','20'... 这种顺序 —— 必须 Number() 之后比。
//
// ⚠ 为什么「行业专属」排在「通用」前面:
//   用户从行业落地页进来, 最想看的就是这个行业特有的风险。
//   把行业专属项顶到最前面, 差异是**第一眼**能看见的, 而不是要翻到最后。
// =====================================================
import { normalizeIndustryCode } from './industry-codes';

/**
 * 行业专属项的 impactKey —— **定性识别项, 不折算金额**。
 *
 * ⚠⚠⚠ 为什么不给行业项挂现成的 impactKey(比如 no_written_contract):
 *   同一笔损失会被**计两次** —— 通用项已经按「未签合同」算过一次,
 *   行业项再挂同一个 key, 金额直接翻倍。这是虚假金额, 违反文案红线。
 *
 * ⚠⚠⚠ 为什么不给行业项留空 impactKey:
 *   兜底公式已于 2026-12-03 删除 —— 留空现在**不再造钱**
 *   (金额恒为 0, 文案写「未配置量化公式, 不计入金额估算」)。
 *   但那句话读起来像**漏配公式**, 而这里要表达的是
 *   「这项本来就是识别项, 不折算金额」—— 挂定性规则才有这个意思。
 *   (旧兜底: 净利 × 0.5% (HIGH) / 0.1% (MID) / 0.02% (LOW),
 *    54 项行业项各走兜底会凭空多出净利的 10% 上下 —— 同样是编造金额。)
 *
 *   所以行业项统一挂这个 key: 它在 impactRegistry 里注册了一条
 *   **恒返回 0** 的规则 (qualitative: true),
 *   金额口径与改造前**完全一致**, 行业项只做风险识别与分区呈现。
 */
export const INDUSTRY_QUALITATIVE_IMPACT_KEY = 'industry_qualitative';

/** 审核项落在哪个分区 */
export type AuditSection = 'industry' | 'general';

/** 判断一个审核项是不是行业专属项 */
export function isIndustryScoped(item: { industryScope?: string | null }): boolean {
  const scope = (item.industryScope ?? '').trim();
  return scope !== '';
}

/** 审核项属于哪个分区 */
export function sectionOf(item: { industryScope?: string | null }): AuditSection {
  return isIndustryScoped(item) ? 'industry' : 'general';
}

/**
 * Prisma 过滤条件: 通用项('') + 该行业的专属项。
 *
 * ⚠ 为什么用 `in` 而不是 `contains`:
 *   contains 是模糊匹配 —— 'retail' 会把 'retailer'、'retail_admin' 之类
 *   的值一起捞进来。用 `in` 是精确匹配, 白名单可控。
 *
 * ⚠ 'general' 时只查通用项 —— 用户没选行业时不该硬塞一个行业进去。
 */
export function industryItemWhere(
  industryCode: string | null | undefined,
): { industryScope: { in: string[] } } {
  const code = normalizeIndustryCode(industryCode);
  const list = [''];
  if (code !== 'general') list.push(code);
  return { industryScope: { in: list } };
}

/** 排序与分区需要的最小字段集 */
export type ScopedItem = {
  chapter: string;
  chapterTitle?: string | null;
  orderIndex: number;
  industryScope?: string | null;
  /**
   * 显式分区(可选) —— **优先于** `industryScope`。
   *
   * ⚠⚠⚠ 为什么必须有这个字段 (2026-11-28 线上实测踩到):
   *   调用方常常把审核项**映射**成另一种形状再交给分组函数 ——
   *   审核页就是: 把 DB 行映射成 `{ id, title, section, ... }` 传给客户端组件。
   *   映射时若漏掉 `industryScope`, 分组函数就只能靠 `industryScope` 判定 →
   *   行业段被误判成通用段 → **侧边栏标题退化成「第 13 章」、行业段也不置顶**,
   *   而且侧边栏顺序与实际答题顺序对不上(用户点「第 1 章」以为在第一题, 实际是行业项)。
   *   ⚠ 那次线上症状: 顶部写着「餐饮门店专属 8 项」, 侧边栏却看不出哪一段是行业专属。
   */
  section?: AuditSection | null;
};

/**
 * 取审核项的分区: **显式 `section` 优先**, 否则回落 `industryScope`。
 *
 * ⚠ 为什么不是「谁有值用谁」而是「显式优先」:
 *   `industryScope` 是**数据库字段**(来源单一, 但要求调用方必须把它带到);
 *   `section` 是**调用方的显式判定**(已经算好了, 直接用最省事)。
 *   两者同时存在时以 `section` 为准 —— 它离调用现场更近, 更不容易与实际加载的清单脱节。
 */
export function sectionOfItem(item: {
  industryScope?: string | null;
  section?: AuditSection | null;
}): AuditSection {
  if (item.section === 'industry' || item.section === 'general') return item.section;
  return sectionOf(item);
}

/**
 * 展示顺序: 行业专属在前 → 章节号数值升序 → orderIndex 升序。
 *
 * ⚠ 返回新数组, 不改原数组 —— 调用方可能还持有原数组。
 */
export function sortAuditItems<T extends ScopedItem>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const sa = sectionOfItem(a) === 'industry' ? 0 : 1;
    const sb = sectionOfItem(b) === 'industry' ? 0 : 1;
    if (sa !== sb) return sa - sb;
    const ca = chapterNumber(a.chapter);
    const cb = chapterNumber(b.chapter);
    if (ca !== cb) return ca - cb;
    return a.orderIndex - b.orderIndex;
  });
}

/** 章节号 → 数值; 非数字的按 0 处理(排在最前, 但不会把排序搞乱) */
export function chapterNumber(chapter: string | number | null | undefined): number {
  const n = Number(chapter);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 按分区切开: { industry, general }
 *
 * ⚠ 返回的两组内部顺序 = 调用方传入的顺序。
 *   想让「行业专属在前」的展示顺序, 请先 sortAuditItems 再 partition。
 */
export function partitionBySection<T extends ScopedItem>(items: T[]): {
  industry: T[];
  general: T[];
} {
  const industry: T[] = [];
  const general: T[] = [];
  for (const it of items) {
    if (sectionOfItem(it) === 'industry') industry.push(it);
    else general.push(it);
  }
  return { industry, general };
}

/**
 * 分组: 同一个分区、同一个章节号归一组(给 AuditRunner 侧边栏用)
 */
export function groupByChapter<T extends ScopedItem>(
  items: T[],
): Array<{ section: AuditSection; chapter: string; chapterTitle: string; items: T[] }> {
  const m = new Map<string, { section: AuditSection; chapter: string; chapterTitle: string; items: T[] }>();
  for (const it of items) {
    const section = sectionOfItem(it);
    const key = `${section}::${it.chapter}`;
    const g = m.get(key);
    if (g) {
      g.items.push(it);
    } else {
      m.set(key, {
        section,
        chapter: it.chapter,
        chapterTitle: it.chapterTitle ?? '',
        items: [it],
      });
    }
  }
  return Array.from(m.values()).sort((a, b) => {
    const ga = a.section === 'industry' ? 0 : 1;
    const gb = b.section === 'industry' ? 0 : 1;
    if (ga !== gb) return ga - gb;
    const ca = chapterNumber(a.chapter);
    const cb = chapterNumber(b.chapter);
    if (ca !== cb) return ca - cb;
    return a.items[0].orderIndex - b.items[0].orderIndex;
  });
}

/** 报告/导出里两个区块的标题 */
export function reportBlockTitle(section: AuditSection, industryLabel: string): string {
  return section === 'industry' ? `${industryLabel} · 本行业专属风险` : '通用合规清单';
}

/**
 * 报告明细行 → 分区后的章节组
 *
 * ⚠ 返回的每一组带 blockTitle 的**只有该区块的第一组** ——
 *   导出渲染器据此插一个区块大标题, 而不是每章都重复一遍。
 *
 * @param rows 报告明细行(必须带 chapter / chapterTitle / orderIndex / industryScope)
 * @param industryLabel 行业中文名, 用于区块标题
 */
export function buildReportSections<T extends ScopedItem>(
  rows: T[],
  industryLabel: string,
): Array<{
  section: AuditSection;
  chapter: string;
  chapterTitle: string;
  blockTitle?: string;
  rows: T[];
}> {
  const sorted = sortAuditItems(rows);
  const out: Array<{
    section: AuditSection;
    chapter: string;
    chapterTitle: string;
    blockTitle?: string;
    rows: T[];
  }> = [];
  let prevSection: AuditSection | null = null;
  for (const row of sorted) {
    const section = sectionOfItem(row);
    const last = out[out.length - 1];
    if (!last || last.chapter !== row.chapter || last.section !== section) {
      out.push({
        section,
        chapter: row.chapter,
        chapterTitle: row.chapterTitle ?? '',
        blockTitle: section === prevSection ? undefined : reportBlockTitle(section, industryLabel),
        rows: [row],
      });
    } else {
      last.rows.push(row);
    }
    prevSection = section;
  }
  return out;
}
