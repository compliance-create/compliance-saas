// =====================================================
// 统一分类轴 + 双向交叉映射层 (2026-12-01)
//
// ⚠⚠⚠ **这套东西解决什么问题**
//   站上有两套劳动用工内容, 分类法完全不同:
//     ① 「劳动用工实务库」(/labour-guide, 免登录公开)
//        —— 9 篇 37 章, 按**知识点**成章(招聘广告 / 试用期的法定期限表 / 加班流程图…),
//           来自一本书的演示层重述, 有 214 条风险、55 个范本、33 张流程图。
//     ② 「劳动用工合规」审核清单(登录后逐条体检, 可出报告)
//        —— 12 通用章 79 项 + 15 行业专属章 54 项, 按**可勾选的合规判断**成项,
//           每项带 keyPoints / legalBasis / riskLevel / impactKey。
//   两边都不算错, 但**互相看不见**: 用户在实务库读到"加班怎么算", 不知道对应
//   清单里哪一条; 在清单里勾"同工同酬", 也不知道实务库哪一章讲了它。
//
//   本文件就是让两边**共用一套坐标**的派生层:
//     · 12 通用章 + 6 行业轴 = 统一分类轴(章名与清单逐字一致)
//     · 37 实务库章 → 清单章/项 的供证关系 = 双向交叉映射
//
// ⚠ **为什么是"派生层"而不是改写任一来源**
//   · 实务库那一侧是**书派生的展示层**(版权红线: 不得改写原始素材、
//     展示层是唯一入库源、页面文字只能来自它) —— 动不了。
//   · 清单那一侧是**已入库的生产数据**(133 项已进 AuditAnswer 外键链) —— 动不得。
//   所以统一的方式是**在旁边加一层**, 让两边指向同一张表。
//
// ⚠ **项级映射是唯一真相, 章级视图由它派生**
//   `unified-crosswalk.json` 里只有 `items` 是人工判断的(哪条审核项由哪几章实务库供证);
//   `bookChapters` 里的 primarySiteChapter / siteChapters 是**从 items 统计出来的**。
//   这样"章级归属"和"项级对应"不可能互相矛盾 —— 不会留下两份真相互相打架。
//
// ⚠ **不扩大公开面**
//   实务库是免登录公开页, 清单是付费层。所以:
//     · 公开的 /labour-guide/[chapterId] 只显示**章级**对应(章名 + 项数), 不列具体审核项;
//     · 项级对应只在登录后的审核答题页显示, 指向公开的实务库主题。
//   反方向是"越付费墙"，这个方向是"把付费内容往外漏"，必须守住。
//
// 数据文件: src/lib/data/unified-crosswalk.json
// 守卫:     tests/unit/unified-layer.test.cjs
// =====================================================

import crosswalkData from './unified-crosswalk.json';

// ---------- 类型 ----------

/** 供证覆盖度 */
export type Coverage = 'full' | 'partial' | 'gap';

export type UnifiedGeneralChapter = {
  /** 章号 1..12 */
  chapterNo: number;
  /** 章名 —— 与清单种子里的 chapterTitle 逐字一致 */
  chapterTitle: string;
  /** 本章审核项总数 */
  itemCount: number;
  /** 有实务库供证的项数 */
  coveredItemCount: number;
  coverage: Coverage;
  /** 供证本章的实务库章 id */
  bookChapterIds: string[];
};

export type UnifiedIndustryChapter = {
  /** 章号 '13'..'27' */
  chapter: string;
  chapterTitle: string;
  /** 行业代码(catering / retail / …), 见 src/lib/industry-codes.ts */
  industry: string;
  /** 行业中文名 */
  industryLabel: string;
  itemCount: number;
  coveredItemCount: number;
  coverage: Coverage;
  bookChapterIds: string[];
};

export type UnifiedChapter = UnifiedGeneralChapter | UnifiedIndustryChapter;

export type CrosswalkItem = {
  /** 清单章号(字符串, 与 ChecklistItem.chapter 一致) */
  chapter: string;
  /** 章内序号(与 ChecklistItem.orderIndex 一致) */
  orderIndex: number;
  /** 审核项标题 */
  title: string;
  /** 供证这一项的实务库章 id */
  bookChapterIds: string[];
  /** 为什么是这几章 / 缺什么 —— 人工判断的依据 */
  note: string;
};

export type CrosswalkBookChapter = {
  /** 实务库章 id(p1c1 …) */
  bookChapterId: string;
  /** 实务库章名 */
  bookChapterName: string;
  /** 被引用最多的清单章 —— **由 items 统计得出** */
  primarySiteChapter: string | null;
  /** 该实务库章供证了哪些清单章、各多少项 */
  siteChapters: Array<{ chapter: string; itemCount: number }>;
};

// ---------- 原始数据 ----------

type RawCrosswalk = {
  version: string;
  method: string;
  generalChapters: UnifiedGeneralChapter[];
  industryChapters: UnifiedIndustryChapter[];
  items: CrosswalkItem[];
  bookChapters: CrosswalkBookChapter[];
};

const raw = crosswalkData as unknown as RawCrosswalk;

/** 数据版本 —— 页面与守卫都读它, 避免"改了数据忘了说" */
export const CROSSWALK_VERSION = raw.version;

/** 归属规则说明(人工判断的依据) */
export const CROSSWALK_METHOD = raw.method;

// ---------- 读取 ----------

export function listGeneralChapters(): UnifiedGeneralChapter[] {
  return raw.generalChapters;
}

export function listIndustryChapters(): UnifiedIndustryChapter[] {
  return raw.industryChapters;
}

/** 全部 27 章(12 通用 + 15 行业), 按章号排 */
export function listAllChapters(): UnifiedChapter[] {
  return [...raw.generalChapters, ...raw.industryChapters].sort((a, b) =>
    chapterNoOf(a) - chapterNoOf(b),
  );
}

function chapterNoOf(c: UnifiedChapter): number {
  return 'chapterNo' in c ? c.chapterNo : Number(c.chapter);
}

/** 按章号取章(通用章与行业章都收) */
export function getChapter(chapter: string | number): UnifiedChapter | undefined {
  const s = String(chapter);
  return listAllChapters().find((c) => chapterNoOf(c) === Number(s));
}

/** 全部 133 项 */
export function listCrosswalkItems(): CrosswalkItem[] {
  return raw.items;
}

/** 按 (章号, 序号) 取一项 —— 与 ChecklistItem 的稳定键一致 */
export function getCrosswalkItem(
  chapter: string | number,
  orderIndex: number,
): CrosswalkItem | undefined {
  return raw.items.find((i) => i.chapter === String(chapter) && i.orderIndex === orderIndex);
}

/** 37 个实务库章 */
export function listBookChapters(): CrosswalkBookChapter[] {
  return raw.bookChapters;
}

/** 取一个实务库章的归属信息 */
export function getBookChapter(bookChapterId: string): CrosswalkBookChapter | undefined {
  return raw.bookChapters.find((b) => b.bookChapterId === bookChapterId);
}

/**
 * 反查: 某个实务库章供证了哪些清单项。
 * ⚠ 公开页只用**章级**汇总(见 summariseBookChapter),
 *    具体项标题属于付费层内容, 不要往免登录页面上搬。
 */
export function listItemsForBookChapter(bookChapterId: string): CrosswalkItem[] {
  return raw.items.filter((i) => i.bookChapterIds.includes(bookChapterId));
}

/** 反查: 某个清单章由哪些实务库章供证 */
export function listBookChaptersForSiteChapter(chapter: string | number): string[] {
  const s = String(chapter);
  const out = new Set<string>();
  for (const i of raw.items) {
    if (i.chapter !== s) continue;
    for (const b of i.bookChapterIds) out.add(b);
  }
  return [...out].sort();
}

/**
 * 公开页可用的摘要: 某实务库章 → 它落在哪些清单章(章名 + 项数), 不含具体审核项。
 *
 * ⚠ 为什么单独有这个函数:
 *   实务库是免登录公开页, 清单是付费层。章名与项数是公开信息(营销文案里本来就有
 *   "271 项审核点"), 但**逐条审核项标题**不能往外露 —— 那等于把付费清单的结构
 *   白送出去, 付费层就只剩"帮你判定的结果"这一点价值了。
 */
export function summariseBookChapter(bookChapterId: string): {
  primarySiteChapter: string | null;
  siteChapters: Array<{ chapter: string; chapterTitle: string; itemCount: number }>;
} {
  const b = getBookChapter(bookChapterId);
  const map = new Map(
    listAllChapters().map((c) => [String(chapterNoOf(c)), c]),
  );
  return {
    primarySiteChapter: b?.primarySiteChapter ?? null,
    siteChapters: (b?.siteChapters ?? []).map((s) => {
      const c = map.get(s.chapter);
      return {
        chapter: s.chapter,
        chapterTitle: c ? c.chapterTitle : `第${s.chapter}章`,
        itemCount: s.itemCount,
      };
    }),
  };
}

/** 统计: 实务库无对应内容的清单项(真实空白, 页面与报告里要如实说) */
export function listItemsWithoutBookCoverage(): CrosswalkItem[] {
  return raw.items.filter((i) => i.bookChapterIds.length === 0);
}
