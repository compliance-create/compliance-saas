// =====================================================
// 章节映射: 书里的 9篇/37章  ⇄  站点的 labour 模块
//
// ⚠⚠⚠ 2026-12-01: 本文件**不再手工维护映射表**, 数据全部从统一层派生。
//
//   旧版在这里手写了一张 12 章对照表(含 2 个「书里没有对应章节」的 gap),
//   口径是 12 章 / 79 项 —— 那时清单还没有行业专属章(现在是 27 章 / 133 项),
//   数据也和新的统一分类轴互相矛盾(例如第七章: 旧表说「整章 gap、别硬套」,
//   新的逐项映射是 7 项里 1 项有供证、6 项确实没有对应章节)。
//
//   两份真相并存 = 下一个人照着旧表改, 改出来的东西和页面上显示的对不上。
//
//   现在的真相只有一处: src/lib/data/unified-crosswalk.json
//     · items       = 人工判断的**项级**供证关系(唯一真相)
//     · 章级视图    = 运行时从 items 派生(不可能自相矛盾)
//   逐项的判断依据写在每一项的 note 里。
//
//   本文件保留旧的导出名(CHAPTER_MAPPING / bookChaptersForSite /
//   siteForBookChapter / GAPS), 让既有引用继续可用 —— 但值都来自统一层。
// =====================================================

import {
  listBookChapters,
  listCrosswalkItems,
  listGeneralChapters,
  type Coverage,
} from '../../../src/lib/data/unified-taxonomy';

export type SiteChapterNo = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;

export type MappingRow = {
  /** 站点章序号 */
  site: SiteChapterNo;
  siteTitle: string;
  /** 站点这一章的审核项(取自统一分类轴的项级映射) */
  siteItems: string[];
  /** 供证这一章的实务库章 id */
  bookChapterIds: string[];
  /** 供证这一章的实务库章名 */
  bookChapterNames: string[];
  /** true = 本章**没有任何**实务库供证 */
  gap: boolean;
  /** 供证覆盖度 */
  coverage: Coverage;
  /** 本章没有实务库供证的项数 */
  uncoveredItemCount: number;
  /** 接入建议 */
  note: string;
};

const COVERAGE_LABEL: Record<Coverage, string> = {
  full: '完全覆盖',
  partial: '部分覆盖',
  gap: '无供证',
};

const bookNameById = new Map(listBookChapters().map((b) => [b.bookChapterId, b.bookChapterName]));

export const CHAPTER_MAPPING: MappingRow[] = listGeneralChapters().map((c) => {
  const items = listCrosswalkItems().filter((i) => i.chapter === String(c.chapterNo));
  const uncovered = items.filter((i) => i.bookChapterIds.length === 0).length;
  return {
    site: c.chapterNo as SiteChapterNo,
    siteTitle: c.chapterTitle,
    siteItems: items.map((i) => i.title),
    bookChapterIds: c.bookChapterIds,
    bookChapterNames: c.bookChapterIds.map((id) => bookNameById.get(id) ?? id),
    gap: c.coverage === 'gap',
    coverage: c.coverage,
    uncoveredItemCount: uncovered,
    note:
      `本章 ${c.itemCount} 项审核点, ${c.coveredItemCount} 项有实务库供证(${COVERAGE_LABEL[c.coverage]})` +
      (uncovered > 0
        ? `; 其余 ${uncovered} 项在实务库里没有对应章节, 逐项理由见统一分类轴的 note。`
        : '。'),
  };
});

/** 反查: 站点的某章能拿到书里的哪些章 */
export function bookChaptersForSite(site: SiteChapterNo): MappingRow | undefined {
  return CHAPTER_MAPPING.find((r) => r.site === site);
}

/**
 * 正查: 书里的某章挂在站点的哪一章。
 * ⚠ 一个实务库章可以供证**多个**站点章 —— 这里返回它的**主归属章**
 *   (被引用最多的那章), 与旧版「命中第一个」的口径兼容但更明确。
 */
export function siteForBookChapter(bookChapterId: string): MappingRow | undefined {
  const primary = listBookChapters().find((b) => b.bookChapterId === bookChapterId)?.primarySiteChapter;
  if (primary) {
    const r = CHAPTER_MAPPING.find((x) => x.site === Number(primary));
    if (r) return r;
  }
  return CHAPTER_MAPPING.find((r) => r.bookChapterIds.includes(bookChapterId));
}

/**
 * 完全没有实务库供证的站点章。
 * ⚠ 口径变化: 现在**没有**整章 gap(12 个通用章都有供证), 真实的空白是**项级**的 ——
 *   用 listItemsWithoutBookCoverage()(统一层)看, 不要拿这里当"有没有缺口"的依据。
 */
export const GAPS: MappingRow[] = CHAPTER_MAPPING.filter((r) => r.gap);
